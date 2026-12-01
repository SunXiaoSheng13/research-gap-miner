'use strict';

/**
 * M4 integration checks (Dev self-check, not acceptance).
 *
 * Covers:
 * - retry pipeline: feasibility stage -> result.feasibility / stats / stageMs
 * - feasibility rows persisted with display-topic -> DB-topic mapping
 * - retry clears old gaps/evidence/topics/feasibility without duplicate rows
 * - fit edits persisted under projects.settings.fits, merged on read with a
 *   deep copy, and never written back into settings.results
 * - active queued/running job blocks createRetryJob with JOB_CONFLICT while
 *   uploads of new projects stay available
 * - HTTP export / download / report preview / fit PATCH contracts, including
 *   auth, missing results, traversal and no activation-code deduction
 *
 * Uses a temporary local DB and an injected fake chat. No real LLM and no
 * network calls. DOCX export needs the local docx package; if it is missing the
 * two DOCX export checks are reported as SKIP, never PASS.
 *
 * Run: node tests/m4-integration-unit.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { initDb, getDb } = require('../src/db');
const activation = require('../src/activation');
const jobs = require('../src/jobs');
const m3 = require('../src/m3');
const store = require('../src/m3-store');
const { app } = require('../server');

const PAGE_TEXT = '本研究仅覆盖城市地区，未纳入县域与农村场景，未来需补充跨区域样本。';
const DOCX_AVAILABLE = (() => {
  try {
    require.resolve('docx');
    return true;
  } catch (_) {
    return false;
  }
})();

let passed = 0;
let failed = 0;
let skipped = 0;
let tempDir = '';
let server = null;

function skip(reason) {
  const error = new Error(reason);
  error.skip = true;
  throw error;
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    if (error && error.skip) {
      skipped += 1;
      console.log(`SKIP ${name} · ${error.message}`);
      return;
    }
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

function countWhere(table, predicate) {
  return rows(table).filter(predicate).length;
}

function storedResult(projectId, jobId) {
  const project = store.getProject(projectId);
  return project && project.settings && project.settings.results
    ? project.settings.results[jobId] || null
    : null;
}

function projectFeasibilityCount(projectId) {
  const topicIds = new Set(
    rows('topics').filter((row) => row.project_id === projectId).map((row) => row.id)
  );
  return rows('feasibility').filter((row) => topicIds.has(row.topic_id)).length;
}

function noopSchedule() { /* do not run the worker in unit checks */ }

function pdfFile(name) {
  const buffer = Buffer.from('%PDF-1.7\nM4 integration placeholder\n', 'latin1');
  return { originalname: name, size: buffer.length, buffer };
}

function seedDocument(projectId, documentId, fileName) {
  const text = PAGE_TEXT;
  store.saveDocument({
    id: documentId,
    projectId,
    name: fileName,
    path: null,
    size: 100,
    sha256: `${documentId}-hash`,
    pageCount: 1,
    textLength: text.length,
    chineseChars: text.length,
    latinChars: 0,
    lang: 'zh',
    parseStatus: 'parsed',
    isScanned: false,
    isEncrypted: false
  });
  store.savePages(documentId, [{
    page: 1,
    text,
    charCount: text.replace(/\s/g, '').length
  }]);
  store.saveCard({
    documentId,
    research_question: '跨区域施工安全数据是否可用？',
    method: '以给定文献方法为基线补充跨区域对照。',
    data: '文献卡提到城市样本，缺少县域与农村样本。',
    scenario: '施工安全管理',
    conclusion: '现有研究场景覆盖有限。',
    limitations: [],
    future_work: [],
    keywords: ['施工安全']
  }, { model: 'fake', version: 'm4-integration' });
}

function sampleTopics() {
  return [
    {
      name: '跨区域施工安全数据研究',
      question: '在县域与农村样本可获取的前提下，现有模型是否仍然有效？',
      gapIds: ['G-001'],
      methodPath: '复用文献方法，补充跨区域对照实验。',
      innovation: '把验证范围从城市扩展到县域与农村。',
      innovationDelta: '相对 int-1.pdf 增加了县域与农村样本的对照验证。',
      comparisonDoc: 'int-1.pdf',
      contribution: '理论贡献为区域适用性边界，方法贡献为跨区域对照实验流程。',
      risks: '数据风险为县域样本不足；现场风险为工地准入；伦理风险为受访者隐私；技术风险为模型跨域泛化。',
      scope: '适中',
      scopeReason: '限定在可采集的施工现场样本内。',
      workload: '中'
    },
    {
      name: '跨区域样本偏差识别',
      question: '跨区域样本偏差会如何影响安全风险预测？',
      gapIds: ['G-001'],
      methodPath: '构建区域分层数据并比较误差分布。',
      innovation: '量化样本来源对风险预测的影响。',
      innovationDelta: '相对 int-1.pdf 增加了区域分层误差分析。',
      comparisonDoc: 'int-1.pdf',
      contribution: '理论贡献为样本偏差影响机制，方法贡献为分层误差评估流程。',
      risks: '数据风险为区域标签缺失；现场风险为多区域协调；伦理风险为数据隐私；技术风险为偏差估计不稳。',
      scope: '适中',
      scopeReason: '仅使用本项目文献与可获取数据。',
      workload: '中'
    },
    {
      name: '县域施工场景迁移学习',
      question: '城市数据训练的模型能否迁移到县域施工场景？',
      gapIds: ['G-001'],
      methodPath: '用城市样本预训练并在县域小样本上微调。',
      innovation: '给出跨区域迁移的失败边界。',
      innovationDelta: '相对 int-1.pdf 增加了城市到县域的迁移边界评估。',
      comparisonDoc: 'int-1.pdf',
      contribution: '理论贡献为跨区域迁移边界，方法贡献为预训练加小样本微调流程。',
      risks: '数据风险为县域小样本；现场风险为县域工地准入；伦理风险为人员隐私；技术风险为负迁移。',
      scope: '偏小',
      scopeReason: '聚焦单一迁移方向，控制实验规模。',
      workload: '中'
    }
  ];
}

function feasibilityEntries(topicIds) {
  return topicIds.map((topicId) => ({
    topicId,
    data: { score: 5, reason: '文献卡提供了数据可得性线索。', uncertain: null },
    compute: { score: 4, reason: '给定方法可在普通实验环境复现。', uncertain: null },
    cycle: { score: 4, reason: '按给定方法路径可在论文周期内完成。', uncertain: null },
    risk: { score: 4, reason: '风险可控，但仍需按文献核实现场准入。', uncertain: null },
    // The server recomputes overall and must ignore model-provided fit/overall.
    overall: '不建议',
    fit: { score: 1, reason: '模型不应填写匹配度' }
  }));
}

async function fakeChat({ user }) {
  const prompt = String(user || '');
  if (prompt.includes('请评估以下')) {
    return { feasibility: feasibilityEntries(['T-001', 'T-002', 'T-003']) };
  }
  if (prompt.includes('候选研究缺口')) {
    return {
      gaps: [{
        title: '跨区域样本不足',
        type: '数据',
        level: 'E1',
        rationale: '作者明确自述研究仅覆盖城市地区。',
        evidence: [{
          documentName: 'int-1.pdf',
          page: 1,
          quote: '未纳入县域与农村场景'
        }]
      }]
    };
  }
  if (prompt.includes('候选选题')) {
    return { topics: sampleTopics() };
  }
  if (prompt.includes('请抽取论文')) {
    return {
      research_question: '跨区域施工安全数据是否可用？',
      method: '基线方法',
      data: '城市样本',
      scenario: '施工安全',
      conclusion: '场景覆盖有限',
      limitations: [],
      future_work: [],
      keywords: ['施工安全']
    };
  }
  throw new Error('fake chat received an unexpected prompt');
}

async function failingFeasibilityChat(payload) {
  if (String(payload && payload.user).includes('请评估以下')) {
    return { feasibility: [{ topicId: 'T-001' }] };
  }
  return fakeChat(payload);
}

function httpResult() {
  return {
    documents: [{
      id: 'doc-http-1',
      name: 'http-1.pdf',
      pageCount: 2,
      chineseChars: 120,
      latinChars: 0,
      parseError: null,
      excludedReason: null,
      extractionError: null
    }],
    cards: [],
    gaps: [{
      id: 'G-HTTP-001',
      title: '跨区域样本不足',
      type: '数据',
      level: 'E1',
      status: 'formal',
      docCount: 1,
      rationale: '作者明确自述研究仅覆盖城市地区。',
      evidence: [{
        documentId: 'doc-http-1',
        documentName: 'http-1.pdf',
        page: 1,
        quote: '未纳入县域与农村场景',
        level: 'E1',
        verified: true
      }]
    }],
    e3: [],
    topics: [{
      id: 'T-001',
      name: '跨区域施工安全数据研究',
      question: '在县域与农村样本可获取的前提下，现有模型是否仍然有效？',
      gapIds: ['G-HTTP-001'],
      methodPath: '复用文献方法，补充跨区域对照实验。',
      innovation: '把验证范围从城市扩展到县域与农村。',
      comparisonDoc: 'http-1.pdf',
      scope: '适中',
      scopeReason: '限定在可采集的施工现场样本内。',
      workload: '中'
    }],
    feasibility: [{
      topicId: 'T-001',
      data: { score: 5, reason: '文献卡提供了数据可得性线索。', uncertain: false },
      compute: { score: 4, reason: '给定方法可在普通实验环境复现。', uncertain: false },
      cycle: { score: 4, reason: '按给定方法路径可在论文周期内完成。', uncertain: false },
      risk: { score: 4, reason: '风险可控，但仍需按文献核实现场准入。', uncertain: false },
      fit: { score: null, reason: '' },
      overall: '推荐',
      rubricVersion: 'D-23-v1'
    }],
    stats: {
      documentsUploaded: 1,
      documentsParsed: 1,
      documentsAnalyzed: 1,
      documentsExcluded: 0,
      documentsFailed: 0,
      pages: 2,
      gaps: 1,
      topics: 1
    },
    warnings: []
  };
}

function listen(appInstance) {
  return new Promise((resolve, reject) => {
    const instance = appInstance.listen(0, '127.0.0.1', () => resolve(instance));
    instance.on('error', reject);
  });
}

function request(method, urlPath, options = {}) {
  const address = server.address();
  const payload = options.body === undefined ? null : Buffer.from(JSON.stringify(options.body), 'utf8');
  const headers = Object.assign({}, options.headers || {});
  if (payload) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = payload.length;
  }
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
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m4-integration-'));
  const db = initDb({ dataDir: tempDir });
  console.log(`06-MVP M4 integration unit · backend=${db.backend}`);

  activation.ensureCodes();
  const codeRow = rows('activation_codes').find((row) => Number(row.test_flag)) ||
    rows('activation_codes')[0];
  const code = codeRow.code; // test-local generated code; never printed
  assert.ok(code);

  let projectId = '';
  let jobId = '';
  let firstJobId = '';

  await test('processJob retry: topics -> feasibility stage result/stats/DB rows', async () => {
    const project = store.createProject({ jobId: null, name: 'M4 集成流水线项目' });
    projectId = project.id;
    seedDocument(projectId, 'doc-int-1', 'int-1.pdf');
    const job = jobs.createJob({
      projectId,
      stage: 'gaps',
      status: 'failed',
      progress: 0.7
    });
    firstJobId = job.id;

    await m3.processJob(
      { jobId: job.id, projectId, files: null, mode: 'retry' },
      { chat: fakeChat }
    );

    const finished = jobs.getJob(job.id);
    assert.equal(finished.status, 'succeeded');
    assert.equal(finished.stage, 'done');
    assert.equal(finished.progress, 1);

    const payload = m3.getJobPayload(job.id);
    assert.ok(payload);
    assert.equal(payload.result.gaps.length, 1);
    assert.equal(payload.result.topics.length, 3);
    assert.equal(payload.result.feasibility.length, 3);
    assert.deepEqual(
      payload.result.feasibility.map((entry) => entry.topicId),
      ['T-001', 'T-002', 'T-003']
    );
    assert.equal(payload.result.feasibility[0].overall, '推荐');
    assert.equal(payload.result.feasibility[0].rubricVersion, 'D-23-v1');
    assert.deepEqual(payload.result.feasibility[0].fit, { score: null, reason: '' });
    assert.equal(payload.result.stats.feasibility, 3);
    assert.equal(typeof payload.result.stats.stageMs.feasibility, 'number');
    assert.ok(payload.result.stats.stageMs.feasibility >= 0);

    const meta = store.getJobMeta(projectId, job.id);
    assert.equal(typeof meta.stageMs.feasibility, 'number');
    assert.equal(projectFeasibilityCount(projectId), 3);

    // A second retry must clear old rows instead of appending duplicates.
    const retried = m3.createRetryJob(jobs.getJob(job.id), { schedule: noopSchedule });
    jobId = retried.jobId;
    await m3.processJob(
      { jobId: retried.jobId, projectId, files: null, mode: 'retry' },
      { chat: fakeChat }
    );

    const payload2 = m3.getJobPayload(retried.jobId);
    assert.equal(payload2.job.status, 'succeeded');
    assert.equal(payload2.result.stats.feasibility, 3);
    assert.equal(countWhere('gaps', (row) => row.project_id === projectId), 1);
    assert.equal(countWhere('topics', (row) => row.project_id === projectId), 3);
    assert.equal(projectFeasibilityCount(projectId), 3);
    const topicIds = new Set(
      rows('topics').filter((row) => row.project_id === projectId).map((row) => row.id)
    );
    const feasibilityRows = rows('feasibility')
      .filter((row) => topicIds.has(row.topic_id));
    assert.equal(feasibilityRows.length, 3);
    assert.equal(feasibilityRows.every((row) => row.data_score === 5), true);
    assert.equal(feasibilityRows.every((row) => row.overall === '推荐'), true);
    assert.equal(feasibilityRows.every((row) => row.rubric_version === 'D-23-v1'), true);
    assert.equal(feasibilityRows.every((row) => row.fit_score === null), true);
    assert.ok(countWhere('evidence', (row) => row.document_id === 'doc-int-1') >= 1);
    assert.ok(store.getJobResult(projectId, firstJobId));
  });

  await test('processJob retry: feasibility failure fails job without fake result', async () => {
    const failProject = store.createProject({ jobId: null, name: '可行性失败项目' });
    seedDocument(failProject.id, 'doc-fail-1', 'int-1.pdf');
    const failJob = jobs.createJob({
      projectId: failProject.id,
      stage: 'gaps',
      status: 'failed',
      progress: 0.7
    });
    await m3.processJob(
      { jobId: failJob.id, projectId: failProject.id, files: null, mode: 'retry' },
      { chat: failingFeasibilityChat }
    );

    const failed = jobs.getJob(failJob.id);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.stage, 'feasibility');
    assert.equal(failed.progress, 0.92);
    assert.equal(store.getJobResult(failProject.id, failJob.id), null);
    assert.equal(store.getProject(failProject.id).status, 'failed');
    assert.equal(countWhere('topics', (row) => row.project_id === failProject.id), 3);
    const failTopicIds = new Set(
      rows('topics').filter((row) => row.project_id === failProject.id).map((row) => row.id)
    );
    assert.equal(
      rows('feasibility').filter((row) => failTopicIds.has(row.topic_id)).length,
      0
    );
  });

  await test('fit: settings.fits persistence, merged read, deep copy, validation', () => {
    const before = storedResult(projectId, jobId);
    assert.ok(before);

    const returned = store.getJobResult(projectId, jobId);
    returned.documents[0].name = 'MUTATED.pdf';
    returned.feasibility[0].data.score = 1;
    returned.feasibility[0].fit.reason = 'MUTATED';
    assert.deepEqual(storedResult(projectId, jobId), before);

    const reread = store.getJobResult(projectId, jobId);
    assert.equal(reread.documents[0].name, 'int-1.pdf');
    assert.equal(reread.feasibility[0].data.score, 5);

    const fit = store.setFanFit(projectId, jobId, 'T-002', 4, ' 与导师方向一致 ');
    assert.equal(fit.score, 4);
    assert.equal(fit.reason, '与导师方向一致');

    const merged = store.getJobResult(projectId, jobId);
    const entry = merged.feasibility.find((item) => item.topicId === 'T-002');
    assert.deepEqual(entry.fit, { score: 4, reason: '与导师方向一致' });
    assert.deepEqual(store.getFit(projectId, jobId, 'T-002'), {
      score: 4,
      reason: '与导师方向一致'
    });

    const storedEntry = storedResult(projectId, jobId).feasibility
      .find((item) => item.topicId === 'T-002');
    assert.deepEqual(storedEntry.fit, { score: null, reason: '' });
    const settings = store.getProject(projectId).settings;
    assert.equal(settings.fits[jobId]['T-002'].score, 4);
    assert.equal(settings.fits[jobId]['T-002'].reason, '与导师方向一致');

    assert.throws(
      () => store.setFanFit(projectId, jobId, 'T-001', 6, 'x'),
      (error) => error && error.code === 'FIT_SCORE_INVALID'
    );
    assert.throws(
      () => store.setFanFit(projectId, jobId, 'T-001', 3.5, 'x'),
      (error) => error && error.code === 'FIT_SCORE_INVALID'
    );
    assert.throws(
      () => store.setFanFit(projectId, jobId, 'T-001', '4', 'x'),
      (error) => error && error.code === 'FIT_SCORE_INVALID'
    );
    assert.throws(
      () => store.setFanFit(projectId, jobId, 'T-001', 3, 42),
      (error) => error && error.code === 'FIT_REASON_INVALID'
    );
    assert.throws(
      () => store.setFanFit(projectId, jobId, 'T-001', 3, 'x'.repeat(store.MAX_FIT_REASON_CHARS + 1)),
      (error) => error && error.code === 'FIT_REASON_TOO_LONG'
    );
    assert.throws(
      () => store.setFanFit(projectId, jobId, 'T-999', 3, 'x'),
      (error) => error && error.code === 'FEASIBILITY_TOPIC_NOT_FOUND'
    );
    assert.throws(
      () => store.setFanFit(projectId, 'job-missing', 'T-001', 3, 'x'),
      (error) => error && error.code === 'JOB_RESULT_NOT_FOUND'
    );

    store.setFanFit(projectId, jobId, 'T-002', null, '  ');
    assert.deepEqual(store.getFit(projectId, jobId, 'T-002'), { score: null, reason: '' });
  });

  await test('getJobResult: legacy result without feasibility stays missing', () => {
    const legacyProject = store.createProject({ jobId: null, name: '旧结果项目' });
    const legacyJob = jobs.createJob({
      projectId: legacyProject.id,
      stage: 'done',
      status: 'succeeded',
      progress: 1
    });
    store.saveResult(legacyProject.id, legacyJob.id, {
      documents: [],
      cards: [],
      gaps: [],
      e3: [],
      topics: [],
      stats: {},
      warnings: []
    }, {});
    const legacy = store.getJobResult(legacyProject.id, legacyJob.id);
    assert.ok(legacy);
    assert.equal(Object.prototype.hasOwnProperty.call(legacy, 'feasibility'), false);
  });

  await test('clearProjectAnalysis: clears analysis rows only, keeps docs/results/jobs', () => {
    const jobsBefore = countWhere('jobs', (row) => row.project_id === projectId);
    assert.ok(storedResult(projectId, jobId));

    const counts = store.clearProjectAnalysis(projectId);
    assert.equal(counts.gaps, 1);
    assert.equal(counts.topics, 3);
    assert.equal(counts.feasibility, 3);
    assert.ok(counts.evidence >= 1);

    assert.equal(countWhere('gaps', (row) => row.project_id === projectId), 0);
    assert.equal(countWhere('topics', (row) => row.project_id === projectId), 0);
    assert.equal(projectFeasibilityCount(projectId), 0);
    assert.equal(countWhere('evidence', (row) => row.document_id === 'doc-int-1'), 0);
    assert.equal(countWhere('documents', (row) => row.project_id === projectId), 1);
    assert.equal(countWhere('pages', (row) => row.document_id === 'doc-int-1'), 1);
    assert.equal(countWhere('document_cards', (row) => row.document_id === 'doc-int-1'), 1);
    assert.equal(countWhere('jobs', (row) => row.project_id === projectId), jobsBefore);
    assert.ok(store.getJobResult(projectId, jobId));
    assert.equal(store.getProject(projectId).status, 'ready');
  });

  await test('createRetryJob: active queued/running job -> JOB_CONFLICT, upload unaffected', () => {
    const queued = jobs.createJob({
      projectId,
      stage: 'queued',
      status: 'queued',
      progress: 0
    });
    assert.throws(
      () => m3.createRetryJob(jobs.getJob(jobId), { schedule: noopSchedule }),
      (error) => error && error.code === 'JOB_CONFLICT' && error.stage === 'jobs'
    );

    jobs.updateJob(queued.id, { status: 'failed' });
    const retried = m3.createRetryJob(jobs.getJob(jobId), { schedule: noopSchedule });
    assert.equal(jobs.getJob(retried.jobId).status, 'queued');

    const uploaded = m3.createUploadJob([pdfFile('upload-after-conflict.pdf')], {
      schedule: noopSchedule
    });
    assert.ok(store.getProject(uploaded.projectId));
    assert.ok(jobs.getJob(uploaded.jobId));
  });

  // HTTP fixtures: one complete report, one result-less project, one job-less project.
  const httpProject = store.createProject({ jobId: null, name: 'HTTP 导出测试项目' });
  const httpJob = jobs.createJob({
    projectId: httpProject.id,
    stage: 'done',
    status: 'succeeded',
    progress: 1
  });
  store.saveResult(httpProject.id, httpJob.id, httpResult(), { warnings: [], failedDocuments: [] });

  const noResultProject = store.createProject({ jobId: null, name: '无结果项目' });
  jobs.createJob({
    projectId: noResultProject.id,
    stage: 'done',
    status: 'succeeded',
    progress: 1
  });
  const noJobProject = store.createProject({ jobId: null, name: '无任务项目' });

  const conflictProject = store.createProject({ jobId: null, name: '冲突测试项目' });
  seedDocument(conflictProject.id, 'doc-conflict-1', 'conflict.pdf');
  const conflictSource = jobs.createJob({
    projectId: conflictProject.id,
    stage: 'gaps',
    status: 'failed',
    progress: 0.7
  });
  jobs.createJob({
    projectId: conflictProject.id,
    stage: 'queued',
    status: 'queued',
    progress: 0
  });

  const usedBefore = activation.activate(code).used;
  server = await listen(app);
  let exportedDownloadUrl = null;

  await test('HTTP preview: chapters/counts without file, no code echo', async () => {
    const response = await request(
      'GET',
      `/api/projects/${encodeURIComponent(httpProject.id)}/report-preview?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
    assert.deepEqual(response.json.chapters.map((chapter) => chapter.name), [
      '项目信息',
      '文献清单',
      '研究缺口',
      '候选选题',
      '可行性评估',
      '参考文献',
      '生成说明与分析范围'
    ]);
    assert.deepEqual(response.json.counts, {
      documents: 1,
      gaps: 1,
      topics: 1,
      feasibility: 1,
      references: 1
    });
    assert.equal(response.body.toString('utf8').includes(code), false);
  });

  await test('HTTP preview: missing code 401, no result 409, unknown project 404', async () => {
    let response = await request(
      'GET',
      `/api/projects/${encodeURIComponent(httpProject.id)}/report-preview`
    );
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');

    response = await request(
      'GET',
      `/api/projects/${encodeURIComponent(noResultProject.id)}/report-preview?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 409);
    assert.equal(response.json.code, 'REPORT_NO_RESULT');

    response = await request(
      'GET',
      `/api/projects/proj-does-not-exist/report-preview?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 404);
    assert.equal(response.json.code, 'PROJECT_NOT_FOUND');
  });

  await test('HTTP fit PATCH: updates latest job without consuming a use', async () => {
    const response = await request(
      'PATCH',
      `/api/projects/${encodeURIComponent(httpProject.id)}/feasibility/T-001`,
      {
        body: {
          code,
          fitScore: 5,
          fitReason: ' 与导师方向一致 '
        }
      }
    );
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
    assert.equal(response.json.topicId, 'T-001');
    assert.equal(response.json.feasibility.topicId, 'T-001');
    assert.equal(response.json.feasibility.fit.score, 5);
    assert.equal(response.json.feasibility.fit.reason, '与导师方向一致');
    assert.equal(activation.activate(code).used, usedBefore);
    assert.deepEqual(store.getFit(httpProject.id, httpJob.id, 'T-001'), {
      score: 5,
      reason: '与导师方向一致'
    });
  });

  await test('HTTP fit PATCH: invalid score/reason/topic and wrong code rejected', async () => {
    const urlPath = `/api/projects/${encodeURIComponent(httpProject.id)}/feasibility/T-001`;
    let response = await request('PATCH', urlPath, {
      body: { code, fitScore: 6, fitReason: 'x' }
    });
    assert.equal(response.status, 400);
    assert.equal(response.json.code, 'FEASIBILITY_FIT_INVALID');

    response = await request('PATCH', urlPath, {
      body: { code, fitScore: 3, fitReason: 42 }
    });
    assert.equal(response.status, 400);
    assert.equal(response.json.code, 'FEASIBILITY_FIT_INVALID');

    response = await request('PATCH', urlPath, {
      body: { code, fitScore: 3, fitReason: 'x'.repeat(store.MAX_FIT_REASON_CHARS + 1) }
    });
    assert.equal(response.status, 400);
    assert.equal(response.json.code, 'FEASIBILITY_FIT_INVALID');

    response = await request(
      'PATCH',
      `/api/projects/${encodeURIComponent(httpProject.id)}/feasibility/T-999`,
      { body: { code, fitScore: 3, fitReason: 'x' } }
    );
    assert.equal(response.status, 404);
    assert.equal(response.json.code, 'FEASIBILITY_TOPIC_NOT_FOUND');

    response = await request('PATCH', urlPath, {
      body: { code: 'GAP-0000-0000-0000', fitScore: 3, fitReason: 'x' }
    });
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');
  });

  await test('HTTP export: invalid format/no result/no job/wrong code are readable', async () => {
    let response = await request(
      'POST',
      `/api/projects/${encodeURIComponent(httpProject.id)}/export`,
      { body: { code, format: 'txt' } }
    );
    assert.equal(response.status, 400);
    assert.equal(response.json.code, 'EXPORT_FORMAT_INVALID');

    response = await request(
      'POST',
      `/api/projects/${encodeURIComponent(noResultProject.id)}/export`,
      { body: { code, format: 'docx' } }
    );
    assert.equal(response.status, 409);
    assert.equal(response.json.code, 'EXPORT_NO_RESULT');

    response = await request(
      'POST',
      `/api/projects/${encodeURIComponent(noJobProject.id)}/export`,
      { body: { code, format: 'docx' } }
    );
    assert.equal(response.status, 409);
    assert.equal(response.json.code, 'EXPORT_NO_JOB');

    response = await request(
      'POST',
      `/api/projects/${encodeURIComponent(httpProject.id)}/export`,
      { body: { code: 'GAP-0000-0000-0000', format: 'docx' } }
    );
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');
  });

  await test('HTTP export DOCX: writes data/exports/<projectId>, safe downloadUrl', async () => {
    if (!DOCX_AVAILABLE) skip('docx 依赖未安装，无法生成 DOCX');
    const response = await request(
      'POST',
      `/api/projects/${encodeURIComponent(httpProject.id)}/export`,
      { body: { code, format: 'docx' } }
    );
    assert.equal(response.status, 200);
    assert.equal(response.json.ok, true);
    assert.equal(response.json.format, 'docx');
    assert.equal(response.json.fileName.endsWith('.docx'), true);
    assert.ok(response.json.size > 0);
    assert.equal(typeof response.json.generatedAt, 'string');
    assert.equal(Number.isNaN(Date.parse(response.json.generatedAt)), false);
    assert.equal(
      response.json.downloadUrl,
      `/api/exports/${encodeURIComponent(httpProject.id)}/${encodeURIComponent(response.json.fileName)}`
    );
    assert.equal(response.json.downloadUrl.includes(code), false);
    assert.equal(response.json.downloadUrl.includes('code='), false);
    assert.equal(response.body.toString('utf8').includes(code), false);

    const filePath = path.join(tempDir, 'exports', httpProject.id, response.json.fileName);
    assert.equal(fs.existsSync(filePath), true);
    assert.ok(fs.statSync(filePath).size > 0);
    exportedDownloadUrl = response.json.downloadUrl;
  });

  await test('HTTP download: UTF-8 attachment name and exact bytes', async () => {
    const dir = path.join(tempDir, 'exports', httpProject.id);
    fs.mkdirSync(dir, { recursive: true });
    const manualName = '手工报告.docx';
    const manualBody = Buffer.from('manual-docx-bytes', 'utf8');
    fs.writeFileSync(path.join(dir, manualName), manualBody);

    const response = await request(
      'GET',
      `/api/exports/${encodeURIComponent(httpProject.id)}/${encodeURIComponent(manualName)}?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 200);
    assert.equal(
      String(response.headers['content-type']).startsWith(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ),
      true
    );
    const disposition = response.headers['content-disposition'] || '';
    assert.equal(disposition.startsWith('attachment;'), true);
    assert.equal(disposition.includes("filename*=UTF-8''"), true);
    assert.deepEqual(response.body, manualBody);
  });

  await test('HTTP download: exported DOCX is downloadable', async () => {
    if (!exportedDownloadUrl) skip('DOCX 导出未执行，跳过导出文件下载');
    const response = await request(
      'GET',
      `${exportedDownloadUrl}?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 200);
    assert.equal(
      String(response.headers['content-type']).startsWith(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ),
      true
    );
    assert.equal(String(response.headers['content-disposition']).startsWith('attachment;'), true);
    assert.equal(response.body.subarray(0, 2).toString('hex'), '504b');
  });

  await test('HTTP download: traversal/missing/bad code rejected', async () => {
    fs.writeFileSync(path.join(tempDir, 'exports', 'outside.docx'), Buffer.from('outside'));

    let response = await request(
      'GET',
      `/api/exports/${encodeURIComponent(httpProject.id)}/${encodeURIComponent('../outside.docx')}?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 404);

    response = await request(
      'GET',
      `/api/exports/${encodeURIComponent(httpProject.id)}/${encodeURIComponent('..\\outside.docx')}?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 404);

    response = await request(
      'GET',
      `/api/exports/${encodeURIComponent(httpProject.id)}/missing-report.docx?code=${encodeURIComponent(code)}`
    );
    assert.equal(response.status, 404);
    assert.equal(response.json.code, 'EXPORT_NOT_FOUND');

    response = await request(
      'GET',
      `/api/exports/${encodeURIComponent(httpProject.id)}/${encodeURIComponent('手工报告.docx')}`
    );
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'AUTH_INVALID');
  });

  await test('HTTP retry: active job returns 409 JOB_CONFLICT', async () => {
    const response = await request(
      'POST',
      `/api/m3/jobs/${encodeURIComponent(conflictSource.id)}/retry`,
      { body: { code } }
    );
    assert.equal(response.status, 409);
    assert.equal(response.json.code, 'JOB_CONFLICT');
    assert.equal(/排队或运行中/.test(response.json.error), true);
  });

  await test('HTTP export/preview/fit never deduct activation uses', () => {
    assert.equal(activation.activate(code).used, usedBefore);
    assert.equal(activation.activate(code).remaining, codeRow.total - usedBefore);
  });
}

main()
  .catch((error) => {
    failed += 1;
    console.error('M4_INTEGRATION_UNIT_FATAL');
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
    console.log(`M4_INTEGRATION_UNIT_DONE passed=${passed} failed=${failed} skipped=${skipped}`);
    if (failed > 0) process.exitCode = 1;
  });
