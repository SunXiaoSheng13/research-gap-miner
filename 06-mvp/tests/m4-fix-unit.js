'use strict';

/**
 * M4 minor-fix unit checks (Dev self-check, not acceptance).
 *
 * Covers:
 * - M4-02: GET /api/m3/jobs/:id requires a valid activation code and reads
 *   without deducting a use (retry semantics are not touched here).
 * - M4-03: activation.consume refreshes data/activation-codes.txt so its
 *   remaining/total matches the DB ledger, including idempotent repeats.
 * - Report feasibility: fit.score === null (未评估) is a complete state and
 *   must not make the chapter partial; fit 1–5 without a reason still does.
 *
 * Temporary DB only. No LLM and no external network calls.
 * Run: node tests/m4-fix-unit.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { initDb, getDb } = require('../src/db');
const activation = require('../src/activation');
const jobs = require('../src/jobs');
const store = require('../src/m3-store');
const report = require('../src/report');
const { app } = require('../server');

let passed = 0;
let failed = 0;
let tempDir = '';
let server = null;
const OMIT_UNCERTAIN = Symbol('omit-uncertain');

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error && error.stack ? error.stack : error);
  }
}

function rows(table) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare(`SELECT * FROM ${table}`).all();
  }
  return storage.data.tables[table].slice();
}

function activationFileLine(code) {
  const content = fs.readFileSync(activation.activationFilePath(), 'utf8');
  return content.trim().split(/\r?\n/)
    .find((line) => line.split('\t')[0] === code) || '';
}

function setCodeUsed(code, used) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    storage.raw.prepare('UPDATE activation_codes SET used = ? WHERE code = ?')
      .run(used, code);
    return;
  }
  const row = storage.data.tables.activation_codes.find((item) => item.code === code);
  if (row) row.used = used;
}

function reportModel(fits, uncertainOverrides = []) {
  const topics = [
    {
      id: 'T-001',
      name: '选题一',
      question: '研究问题一',
      gapIds: ['G-001'],
      methodPath: '方法路径一',
      innovation: '创新点一',
      comparisonDoc: 'a.pdf',
      scope: '适中',
      scopeReason: '范围可控',
      workload: '中'
    },
    {
      id: 'T-002',
      name: '选题二',
      question: '研究问题二',
      gapIds: ['G-001'],
      methodPath: '方法路径二',
      innovation: '创新点二',
      comparisonDoc: 'a.pdf',
      scope: '适中',
      scopeReason: '范围可控',
      workload: '中'
    }
  ];
  const dimensions = () => ({
    data: { score: 4, reason: '数据可得。', uncertain: false },
    compute: { score: 4, reason: '成本可控。', uncertain: false },
    cycle: { score: 4, reason: '周期可行。', uncertain: false },
    risk: { score: 4, reason: '风险较低。', uncertain: false }
  });
  const result = {
    documents: [{
      id: 'doc-a',
      name: 'a.pdf',
      pageCount: 1,
      chineseChars: 20,
      latinChars: 0,
      parseError: null,
      excludedReason: null,
      extractionError: null
    }],
    cards: [],
    gaps: [{
      id: 'G-001',
      title: '缺口一',
      type: '方法',
      level: 'E1',
      status: 'formal',
      docCount: 1,
      rationale: '作者自述。',
      evidence: [{
        documentId: 'doc-a',
        documentName: 'a.pdf',
        page: 1,
        quote: '作者自述缺口。',
        level: 'E1',
        verified: true
      }]
    }],
    e3: [],
    topics,
    feasibility: topics.map((topic, index) => {
      const dims = dimensions();
      const overrides = uncertainOverrides[index] || null;
      if (overrides) {
        for (const key of ['data', 'compute', 'cycle', 'risk']) {
          if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
          if (overrides[key] === OMIT_UNCERTAIN) {
            delete dims[key].uncertain;
          } else {
            dims[key].uncertain = overrides[key];
          }
        }
      }
      return {
        topicId: topic.id,
        ...dims,
        fit: fits[index],
        overall: '推荐',
        rubricVersion: 'D-23-v1'
      };
    }),
    stats: {
      documentsUploaded: 1,
      documentsParsed: 1,
      documentsAnalyzed: 1,
      documentsExcluded: 0,
      documentsFailed: 0,
      pages: 1,
      gaps: 1,
      topics: 2
    },
    warnings: []
  };
  return report.buildReportModel({
    project: { id: 'proj-report', name: '报告测试', status: 'ready' },
    job: { id: 'job-report', status: 'succeeded' },
    result,
    generatedAt: new Date(2026, 10, 30, 20, 0, 0)
  });
}

function listen(appInstance) {
  return new Promise((resolve, reject) => {
    const instance = appInstance.listen(0, '127.0.0.1', () => resolve(instance));
    instance.on('error', reject);
  });
}

function request(method, urlPath, options = {}) {
  const address = server.address();
  const headers = Object.assign({}, options.headers || {});
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: address.port,
      path: urlPath,
      method,
      headers,
      agent: false
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(body.toString('utf8')); } catch (_) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m4-fix-'));
  const db = initDb({ dataDir: tempDir });
  console.log(`06-MVP M4 fix unit · backend=${db.backend}`);
  activation.ensureCodes();

  await test('report: fit null and fit 3 with empty reason are complete', () => {
    const model = reportModel([
      { score: null, reason: '' },
      { score: 3, reason: '' }
    ]);
    const chapter = model.chapters.find((item) => item.name === '可行性评估');
    assert.equal(chapter.status, 'complete');
    assert.equal(chapter.count, 2);

    const unassessed = model.feasibility.items.find((item) => item.topicId === 'T-001');
    assert.equal(unassessed.missing, false);
    assert.equal(unassessed.fieldsComplete, true);
    assert.deepEqual(unassessed.missingFields, []);
    assert.equal(unassessed.fit.score, null);
    assert.equal(unassessed.fit.scoreText, '未评估');
    assert.equal(unassessed.fit.evaluated, false);
    assert.equal(unassessed.fit.reason, '未填写');

    const scored = model.feasibility.items.find((item) => item.topicId === 'T-002');
    assert.equal(scored.missing, false);
    assert.equal(scored.fieldsComplete, true);
    assert.deepEqual(scored.missingFields, []);
    assert.equal(scored.fit.score, 3);
    assert.equal(scored.fit.scoreText, '3');
    assert.equal(scored.fit.evaluated, true);
    assert.equal(scored.fit.reason, '未填写');
  });

  await test('report: missing fit object is partial; fit 3 with empty reason stays complete', () => {
    const model = reportModel([undefined, { score: 3, reason: '' }]);
    const chapter = model.chapters.find((item) => item.name === '可行性评估');
    assert.equal(chapter.status, 'partial');
    assert.equal(chapter.count, 2);

    const missingItem = model.feasibility.items.find((item) => item.topicId === 'T-001');
    assert.equal(missingItem.fieldsComplete, false);
    assert.equal(missingItem.missingFields.includes('方向匹配度'), true);
    assert.equal(missingItem.missingFields.includes('方向匹配度理由'), false);
    assert.equal(missingItem.fit.score, null);
    assert.equal(missingItem.fit.scoreText, '未评估');

    const scored = model.feasibility.items.find((item) => item.topicId === 'T-002');
    assert.equal(scored.fieldsComplete, true);
    assert.equal(scored.fit.score, 3);
    assert.equal(scored.fit.reason, '未填写');
  });

  await test('report: all dimensions uncertain:null are complete and show 无', () => {
    const allNull = { data: null, compute: null, cycle: null, risk: null };
    const model = reportModel(
      [{ score: null, reason: '' }, { score: null, reason: '' }],
      [allNull, allNull]
    );
    const chapter = model.chapters.find((item) => item.name === '可行性评估');
    assert.equal(chapter.status, 'complete');
    assert.equal(chapter.count, 2);
    for (const item of model.feasibility.items) {
      assert.equal(item.fieldsComplete, true);
      assert.deepEqual(item.missingFields, []);
      assert.equal(item.dimensions.length, 4);
      for (const dimension of item.dimensions) {
        assert.equal(dimension.uncertain, '无');
        assert.equal(dimension.needsVerification, false);
      }
    }
  });

  await test('report: a dimension object without uncertain field is partial', () => {
    const model = reportModel(
      [{ score: null, reason: '' }, { score: null, reason: '' }],
      [
        { data: OMIT_UNCERTAIN },
        { data: null, compute: null, cycle: null, risk: null }
      ]
    );
    const chapter = model.chapters.find((item) => item.name === '可行性评估');
    assert.equal(chapter.status, 'partial');
    assert.equal(chapter.count, 2);

    const item = model.feasibility.items.find((entry) => entry.topicId === 'T-001');
    assert.equal(item.fieldsComplete, false);
    assert.equal(item.missingFields.includes('数据可得性待核实'), true);
    const dataDimension = item.dimensions.find((dimension) => dimension.key === 'data');
    assert.equal(dataDimension.uncertain, '未提供');
    assert.equal(dataDimension.needsVerification, false);

    const complete = model.feasibility.items.find((entry) => entry.topicId === 'T-002');
    assert.equal(complete.fieldsComplete, true);
  });

  await test('report: mixed null/string uncertainty stays complete', () => {
    const model = reportModel(
      [{ score: null, reason: '' }, { score: null, reason: '' }],
      [
        { data: null, compute: '需确认显存', cycle: null, risk: null },
        { data: null, compute: null, cycle: null, risk: null }
      ]
    );
    const chapter = model.chapters.find((item) => item.name === '可行性评估');
    assert.equal(chapter.status, 'complete');
    assert.equal(chapter.count, 2);

    const item = model.feasibility.items.find((entry) => entry.topicId === 'T-001');
    assert.equal(item.fieldsComplete, true);
    assert.deepEqual(item.missingFields, []);
    const byKey = new Map(item.dimensions.map((dimension) => [dimension.key, dimension]));
    assert.equal(byKey.get('data').uncertain, '无');
    assert.equal(byKey.get('data').needsVerification, false);
    assert.equal(byKey.get('compute').uncertain, '需确认显存');
    assert.equal(byKey.get('compute').needsVerification, true);
    assert.equal(byKey.get('cycle').uncertain, '无');
    assert.equal(byKey.get('risk').uncertain, '无');

    const complete = model.feasibility.items.find((entry) => entry.topicId === 'T-002');
    assert.equal(complete.fieldsComplete, true);
  });

  await test('activation.consume refreshes activation-codes.txt remaining/total', () => {
    const codeRow = rows('activation_codes').find((row) => Number(row.test_flag));
    assert.ok(codeRow);
    const code = codeRow.code;

    let line = activationFileLine(code);
    assert.ok(line);
    let parts = line.split('\t');
    assert.equal(parts.length, 3);
    assert.equal(parts[1], '50/50');
    assert.equal(parts[2], 'test');

    const first = activation.consume(code, 'fix-job-1');
    assert.equal(first.deducted, true);
    assert.equal(first.used, 1);
    assert.equal(first.remaining, 49);
    parts = activationFileLine(code).split('\t');
    assert.equal(parts[1], '49/50');

    const repeated = activation.consume(code, 'fix-job-1');
    assert.equal(repeated.deducted, false);
    assert.equal(repeated.used, 1);
    parts = activationFileLine(code).split('\t');
    assert.equal(parts[1], '49/50');

    activation.consume(code, 'fix-job-2');
    parts = activationFileLine(code).split('\t');
    assert.equal(parts[1], '48/50');
    assert.equal(parts[2], 'test');
  });

  await test('ensureCodes: startup refresh fixes stale/missing file with used>0', () => {
    const codeRow = rows('activation_codes').find((row) => !Number(row.test_flag));
    assert.ok(codeRow);
    const total = Number(codeRow.total) || 50;
    const beforeUsed = Number(codeRow.used) || 0;
    const consumed = activation.consume(codeRow.code, 'fix-restart-1');
    assert.equal(consumed.used, beforeUsed + 1);
    const expectedUsage = `${total - beforeUsed - 1}/${total}`;

    const file = activation.activationFilePath();
    fs.writeFileSync(file, `${codeRow.code}\t${total}/${total}\tproduction\n`, 'utf8');
    const info = activation.ensureCodes();
    assert.equal(info.created, 0);
    let line = activationFileLine(codeRow.code);
    assert.ok(line);
    assert.equal(line.split('\t')[1], expectedUsage);
    const stored = rows('activation_codes').find((row) => row.code === codeRow.code);
    assert.equal(Number(stored.used), beforeUsed + 1);

    fs.rmSync(file);
    activation.ensureCodes();
    assert.equal(fs.existsSync(file), true);
    line = activationFileLine(codeRow.code);
    assert.ok(line);
    assert.equal(line.split('\t')[1], expectedUsage);
  });

  const authProject = store.createProject({ jobId: null, name: '任务读取鉴权项目' });
  const authJob = jobs.createJob({
    projectId: authProject.id,
    stage: 'queued',
    status: 'queued',
    progress: 0
  });
  server = await listen(app);

  await test('GET /api/m3/jobs/:id requires activation and does not deduct', async () => {
    const codeRow = rows('activation_codes').find((row) => Number(row.test_flag));
    const code = codeRow.code;
    const usedBefore = activation.activate(code).used;

    let response = await request('GET', `/api/m3/jobs/${authJob.id}`);
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');

    response = await request('GET', `/api/m3/jobs/${authJob.id}`, {
      headers: { 'x-activation-code': code }
    });
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
    assert.equal(response.json.job.id, authJob.id);
    assert.equal(response.json.job.status, 'queued');

    response = await request('GET', `/api/m3/jobs/${authJob.id}`, {
      headers: { 'x-activation-code': 'GAP-0000-0000-0000' }
    });
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');

    assert.equal(activation.activate(code).used, usedBefore);
  });

  await test('POST /api/m1/analyze requires activation before any analysis', async () => {
    const codeRow = rows('activation_codes').find((row) => Number(row.test_flag));
    const code = codeRow.code;
    const usedBefore = activation.activate(code).used;
    const jobsBefore = rows('jobs').length;

    let response = await request('POST', '/api/m1/analyze', { body: {} });
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');

    response = await request('POST', '/api/m1/analyze', {
      body: {},
      headers: { 'x-activation-code': 'GAP-0000-0000-0000' }
    });
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');

    response = await request('POST', '/api/m1/analyze', {
      body: {},
      headers: { 'x-activation-code': code }
    });
    assert.equal(response.status, 400);
    assert.equal(response.json.code, 'NO_FILES');
    assert.equal(rows('jobs').length, jobsBefore);
    assert.equal(activation.activate(code).used, usedBefore);
  });

  await test('POST /api/m1/analyze rejects exhausted active code with 403', async () => {
    const exhaustedRow = rows('activation_codes').find((row) => (
      !Number(row.test_flag) && Number(row.used) < Number(row.total)
    ));
    assert.ok(exhaustedRow);
    const total = Number(exhaustedRow.total) || 50;
    setCodeUsed(exhaustedRow.code, total);

    const validRow = rows('activation_codes').find((row) => Number(row.test_flag));
    assert.ok(validRow);
    const usedBefore = activation.activate(validRow.code).used;
    const jobsBefore = rows('jobs').length;

    let response = await request('POST', '/api/m1/analyze', {
      body: {},
      headers: { 'x-activation-code': exhaustedRow.code }
    });
    assert.equal(response.status, 403);
    assert.equal(response.json.code, 'AUTH_EXHAUSTED');
    assert.equal(rows('jobs').length, jobsBefore);

    response = await request('POST', '/api/m1/analyze', {
      body: {},
      headers: { 'x-activation-code': validRow.code }
    });
    assert.equal(response.status, 400);
    assert.equal(response.json.code, 'NO_FILES');
    assert.equal(rows('jobs').length, jobsBefore);
    assert.equal(activation.activate(validRow.code).used, usedBefore);
  });

  await test('m1 page prompts for activation and sends header without storage', () => {
    const html = fs.readFileSync(
      path.join(__dirname, '..', 'public', 'm1.html'),
      'utf8'
    );
    assert.equal(/window\.prompt\('请输入激活码/.test(html), true);
    assert.equal(
      /headers:\s*\{\s*'x-activation-code':\s*activationCode\s*\}/.test(html),
      true
    );
    assert.equal(/localStorage|sessionStorage/.test(html), false);
    assert.equal(html.includes('/app'), true);
  });
}

main()
  .catch((error) => {
    failed += 1;
    console.error('M4_FIX_UNIT_FATAL');
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (server) {
      await new Promise((resolve) => {
        server.close(() => resolve());
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    }
    try {
      const live = getDb();
      if (live && typeof live.close === 'function') live.close();
    } catch (_) {
      // ignore cleanup errors
    }
    try {
      if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {
      // Windows may briefly hold the DB file; the temp directory can remain.
    }
    console.log(`M4_FIX_UNIT_DONE passed=${passed} failed=${failed}`);
    if (failed > 0) process.exitCode = 1;
  });
