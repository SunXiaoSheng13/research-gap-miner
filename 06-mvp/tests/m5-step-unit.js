'use strict';

/**
 * M5 A14 step-mode unit checks (Dev self-check, not acceptance).
 *
 * Covers:
 * - stepMode pauses at parse/extract/gaps/topics/feasibility boundaries
 * - continue resumes the same in-memory run without re-parsing PDFs
 * - cancel from a paused boundary ends canceled, keeps stage data and never
 *   overwrites an older stored result
 * - one-click jobs stay one-click; an explicit pause still works
 * - HTTP 202/409 contracts, activation is validated but never deducted by
 *   continue/pause/cancel
 * - POST /api/m3/analyze accepts multipart stepMode=1 and records it in meta
 * - recoverInterruptedJobs turns paused jobs into interrupted (no resume after
 *   a service restart)
 *
 * Uses a temporary local DB, a hand-built valid PDF, a fake chat and a no-op
 * scheduler. No real LLM, network or production data is used.
 *
 * Run: node tests/m5-step-unit.js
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
const report = require('../src/report');
const { app } = require('../server');

const PAGE_TEXT = 'This study only covers urban areas. It does not include rural construction sites, and future work should add cross-region samples.';
const GAP_QUOTE = 'does not include rural construction sites';

let passed = 0;
let failed = 0;
let tempDir = '';
let server = null;
let code = '';

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS ${name}`);
    })
    .catch((error) => {
      failed += 1;
      console.error(`FAIL ${name}`);
      console.error(error && error.stack ? error.stack : error);
    });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout: ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function waitForJob(jobId, predicate, label, timeout = 10000) {
  const started = Date.now();
  for (;;) {
    const job = jobs.getJob(jobId);
    if (job && predicate(job)) return job;
    if (Date.now() - started > timeout) {
      throw new Error(`timeout waiting for ${label}: ${JSON.stringify(job)}`);
    }
    await sleep(10);
  }
}

function rows(table) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare(`SELECT * FROM ${table}`).all();
  }
  return storage.data.tables[table].slice();
}

function projectFeasibilityCount(projectId) {
  const topicIds = new Set(
    rows('topics').filter((row) => row.project_id === projectId).map((row) => row.id)
  );
  return rows('feasibility').filter((row) => topicIds.has(row.topic_id)).length;
}

function noopSchedule() { /* deliberately do not run the worker */ }

function buildPdf(pageText) {
  const objects = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    4: null,
    5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  };
  const escaped = String(pageText)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
  const content = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET`;
  objects[4] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;

  let body = '%PDF-1.4\n';
  const offsets = {};
  for (let index = 1; index <= 5; index += 1) {
    offsets[index] = Buffer.byteLength(body, 'latin1');
    body += `${index} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(body, 'latin1');
  body += 'xref\n0 6\n0000000000 65535 f \n';
  for (let index = 1; index <= 5; index += 1) {
    body += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function pdfFile(name) {
  const buffer = buildPdf(PAGE_TEXT);
  return { originalname: name, size: buffer.length, buffer };
}

function sampleTopics(comparisonDoc) {
  const documentName = comparisonDoc || 'step.pdf';
  const shared = {
    question: 'Can the model be validated outside urban construction sites?',
    gapIds: ['G-001'],
    methodPath: 'Reuse the supplied method and add a cross-region control group.',
    innovation: 'Extend validation from urban to rural construction sites.',
    innovationDelta: `Adds rural and cross-region samples relative to ${documentName}.`,
    comparisonDoc: documentName,
    contribution: 'Theoretical boundary for regional applicability and a reusable control workflow.',
    risks: 'Data risk: rural samples are scarce; site risk: access limits; ethics risk: privacy; technical risk: poor transfer.',
    scope: '适中',
    scopeReason: 'Limited to sites whose samples can actually be collected.',
    workload: '中'
  };
  return [
    Object.assign({}, shared, { name: 'Cross-region construction safety study' }),
    Object.assign({}, shared, { name: 'Regional sample bias analysis' }),
    Object.assign({}, shared, { name: 'Urban-to-rural transfer boundary' })
  ];
}

function feasibilityEntries(topicIds) {
  return topicIds.map((topicId) => ({
    topicId,
    data: { score: 5, reason: 'The supplied card gives a data availability clue.', uncertain: null },
    compute: { score: 4, reason: 'The supplied method runs on ordinary hardware.', uncertain: null },
    cycle: { score: 4, reason: 'The method path fits the thesis cycle.', uncertain: null },
    risk: { score: 4, reason: 'Risks are manageable but site access needs confirmation.', uncertain: null }
  }));
}

async function fakeChat({ user }) {
  const prompt = String(user || '');
  if (prompt.includes('请抽取论文')) {
    return {
      research_question: 'Can construction safety models work outside urban areas?',
      method: 'Baseline method from the supplied paper.',
      data: 'Urban construction samples only.',
      scenario: 'Construction safety management.',
      conclusion: 'The study only covers urban areas.',
      limitations: [],
      future_work: [],
      keywords: ['construction safety']
    };
  }
  if (prompt.includes('候选研究缺口')) {
    const nameMatch = prompt.match(/=== 文献 \d+：(.+?) ===/);
    const documentName = nameMatch ? nameMatch[1].trim() : 'step.pdf';
    return {
      gaps: [{
        title: 'Rural construction sample gap',
        type: '数据',
        level: 'E1',
        rationale: 'The authors explicitly state that rural sites are not covered.',
        evidence: [{
          documentName,
          page: 1,
          quote: GAP_QUOTE
        }]
      }]
    };
  }
  if (prompt.includes('候选选题')) {
    const docMatch = prompt.match(/"documentName"\s*:\s*"([^"]+)"/);
    return { topics: sampleTopics(docMatch ? docMatch[1] : 'step.pdf') };
  }
  if (prompt.includes('请评估以下')) {
    return { feasibility: feasibilityEntries(['T-001', 'T-002', 'T-003']) };
  }
  throw new Error('fake chat received an unexpected prompt');
}

function startUploadJob(name, stepMode) {
  const files = [pdfFile(name)];
  const created = m3.createUploadJob(files, {
    name: `${name} project`,
    stepMode,
    schedule: noopSchedule
  });
  const running = m3.processJob(
    { jobId: created.jobId, projectId: created.projectId, files, mode: 'upload' },
    { chat: fakeChat }
  );
  return { ...created, files, running };
}

function listen(appInstance) {
  return new Promise((resolve, reject) => {
    const instance = appInstance.listen(0, '127.0.0.1', () => resolve(instance));
    instance.on('error', reject);
  });
}

function api(method, urlPath, options = {}) {
  const address = server.address();
  const payload = options.body === undefined ? null : Buffer.from(JSON.stringify(options.body), 'utf8');
  const headers = Object.assign({}, options.headers || {});
  if (payload) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = payload.length;
  }
  if (code && options.code !== false) headers['x-activation-code'] = code;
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

function multipartAnalyze(fields, file) {
  const address = server.address();
  const boundary = `----gapdesk-${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      'utf8'
    ));
  }
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\nContent-Type: application/pdf\r\n\r\n`,
    'utf8'
  ));
  parts.push(file.buffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  const body = Buffer.concat(parts);
  const headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': body.length,
    'x-activation-code': code
  };
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: address.port,
      path: '/api/m3/analyze',
      method: 'POST',
      headers,
      agent: false
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const responseBody = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(responseBody.toString('utf8')); } catch (_) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body: responseBody, json });
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m5-step-'));
  const db = initDb({ dataDir: tempDir });
  console.log(`06-MVP M5 step unit · backend=${db.backend}`);

  activation.ensureCodes();
  const codeRow = rows('activation_codes').find((row) => Number(row.test_flag)) ||
    rows('activation_codes')[0];
  code = codeRow.code; // test-local generated code; never printed
  assert.ok(code);

  server = await listen(app);
  try {
    await test('stepMode: pauses at all five boundaries and resumes to one shared result', async () => {
      const created = startUploadJob('step.pdf', true);
      let job = await waitForJob(
        created.jobId,
        (item) => item.status === 'paused' && item.stage === 'parse',
        'pause after parse'
      );
      assert.equal(job.progress, 0.28);
      assert.equal(job.error, null);

      const context = store.loadProjectContext(created.projectId);
      assert.equal(context.documents.length, 1);
      assert.equal(context.documents[0].pages.length, 1);
      assert.equal(rows('pages').filter((row) => row.document_id === context.documents[0].id).length, 1);

      let payload = m3.getJobPayload(created.jobId);
      assert.equal(payload.job.stepMode, true);
      assert.equal(payload.job.pausedAtStage, 'parse');
      assert.equal(payload.job.canContinue, true);
      assert.equal(payload.job.canPause, false);
      assert.equal(payload.job.canCancel, true);
      assert.equal(store.getJobResult(created.projectId, created.jobId), null);

      let response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);
      assert.equal(response.json.ok, true);
      assert.equal(response.json.status, 'running');

      job = await waitForJob(
        created.jobId,
        (item) => item.status === 'paused' && item.stage === 'extract',
        'pause after extract'
      );
      assert.equal(job.progress, 0.58);
      assert.equal(rows('document_cards').filter((row) => row.document_id === context.documents[0].id).length, 1);

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);

      job = await waitForJob(
        created.jobId,
        (item) => item.status === 'paused' && item.stage === 'gaps',
        'pause after gaps'
      );
      assert.equal(job.progress, 0.84);
      assert.ok(rows('gaps').filter((row) => row.project_id === created.projectId).length >= 1);
      assert.ok(rows('evidence').some((row) => row.quote === GAP_QUOTE));

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);

      job = await waitForJob(
        created.jobId,
        (item) => item.status === 'paused' && item.stage === 'topics',
        'pause after topics'
      );
      assert.equal(job.progress, 0.92);
      assert.equal(rows('topics').filter((row) => row.project_id === created.projectId).length, 3);
      assert.equal(projectFeasibilityCount(created.projectId), 0);

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);

      job = await waitForJob(
        created.jobId,
        (item) => item.status === 'paused' && item.stage === 'feasibility',
        'pause after feasibility'
      );
      assert.equal(job.progress, 0.98);
      assert.equal(projectFeasibilityCount(created.projectId), 3);
      assert.equal(store.getJobResult(created.projectId, created.jobId), null);

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);

      await withTimeout(created.running, 15000, 'step mode success');
      const finished = jobs.getJob(created.jobId);
      assert.equal(finished.status, 'succeeded');
      assert.equal(finished.stage, 'done');
      assert.equal(finished.progress, 1);

      payload = m3.getJobPayload(created.jobId);
      assert.equal(payload.job.stepMode, true);
      assert.equal(payload.job.pausedAtStage, null);
      assert.equal(payload.job.canContinue, false);
      assert.equal(payload.job.canPause, false);
      assert.equal(payload.job.canCancel, false);
      assert.ok(payload.result);
      assert.equal(payload.result.documents.length, 1);
      assert.equal(payload.result.gaps.length, 1);
      assert.equal(payload.result.topics.length, 3);
      assert.equal(payload.result.feasibility.length, 3);
      assert.equal(payload.result.stats.feasibility, 3);
      assert.equal(store.getProject(created.projectId).status, 'ready');

      // The same stored result feeds the report/export model for both modes.
      const model = report.buildReportModel({
        project: store.getProject(created.projectId),
        job: finished,
        result: store.getJobResult(created.projectId, created.jobId),
        generatedAt: new Date()
      });
      assert.equal(model.chapters.length, 7);
      assert.equal(model.documents.length, 1);
      assert.equal(model.gaps.length, 1);
      assert.equal(model.topics.length, 3);
      assert.equal(model.feasibility.items.filter((item) => !item.missing).length, 3);
    });

    await test('stepMode cancel: paused gaps ends canceled, keeps stage data, old result intact', async () => {
      const files = [pdfFile('step-cancel.pdf')];
      const created = m3.createUploadJob(files, {
        name: 'step cancel project',
        stepMode: true,
        schedule: noopSchedule
      });
      store.saveResult(created.projectId, 'old-result-job', {
        marker: 'old-result',
        documents: [],
        cards: [],
        gaps: [],
        e3: [],
        topics: [],
        stats: {},
        warnings: []
      }, { warnings: [], failedDocuments: [] });
      const running = m3.processJob(
        { jobId: created.jobId, projectId: created.projectId, files, mode: 'upload' },
        { chat: fakeChat }
      );

      await waitForJob(created.jobId, (item) => item.status === 'paused' && item.stage === 'parse', 'cancel pause parse');
      let response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);
      await waitForJob(created.jobId, (item) => item.status === 'paused' && item.stage === 'extract', 'cancel pause extract');
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);
      await waitForJob(created.jobId, (item) => item.status === 'paused' && item.stage === 'gaps', 'cancel pause gaps');

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/cancel`);
      assert.equal(response.status, 202);
      assert.equal(response.json.ok, true);
      assert.equal(response.json.status, 'canceled');

      await withTimeout(running, 10000, 'canceled worker settles');
      const canceled = jobs.getJob(created.jobId);
      assert.equal(canceled.status, 'canceled');
      assert.equal(canceled.error, null);
      assert.equal(store.getJobResult(created.projectId, created.jobId), null);
      assert.equal(store.getProject(created.projectId).status, 'canceled');

      const old = store.getJobResult(created.projectId, 'old-result-job');
      assert.ok(old);
      assert.equal(old.marker, 'old-result');

      const context = store.loadProjectContext(created.projectId);
      assert.equal(context.documents.length, 1);
      assert.equal(context.documents[0].pages.length, 1);
      assert.equal(context.cards.length, 1);
      assert.ok(rows('gaps').filter((row) => row.project_id === created.projectId).length >= 1);
      assert.equal(rows('topics').filter((row) => row.project_id === created.projectId).length, 0);
      assert.equal(projectFeasibilityCount(created.projectId), 0);

      const payload = m3.getJobPayload(created.jobId);
      assert.equal(payload.job.stepMode, true);
      assert.equal(payload.job.pausedAtStage, null);
      assert.equal(payload.job.canContinue, false);
      assert.equal(payload.job.canCancel, false);

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/cancel`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_TERMINAL');
    });

    await test('one-click mode: runs to success without pausing and records stepMode=false', async () => {
      const created = startUploadJob('one-click.pdf', false);
      await withTimeout(created.running, 15000, 'one-click success');
      const finished = jobs.getJob(created.jobId);
      assert.equal(finished.status, 'succeeded');
      assert.equal(finished.stage, 'done');

      const payload = m3.getJobPayload(created.jobId);
      assert.equal(payload.job.stepMode, false);
      assert.equal(payload.job.pausedAtStage, null);
      assert.equal(payload.job.canContinue, false);
      assert.equal(payload.job.canPause, false);
      assert.ok(payload.result);
      assert.equal(payload.result.topics.length, 3);
      assert.equal(store.getProject(created.projectId).status, 'ready');
    });

    await test('one-click mode: an explicit pause still works at the next boundary', async () => {
      const created = startUploadJob('one-click-pause.pdf', false);
      const pause = m3.requestPause(created.jobId);
      assert.equal(pause.pauseRequested, true);

      const paused = await waitForJob(
        created.jobId,
        (item) => item.status === 'paused' && item.stage === 'parse',
        'one-click pause after parse'
      );
      assert.equal(paused.progress, 0.28);
      let payload = m3.getJobPayload(created.jobId);
      assert.equal(payload.job.stepMode, false);
      assert.equal(payload.job.pausedAtStage, 'parse');
      assert.equal(payload.job.canContinue, true);

      const response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/continue`);
      assert.equal(response.status, 202);
      assert.equal(response.json.status, 'running');

      await withTimeout(created.running, 15000, 'one-click pause resume success');
      assert.equal(jobs.getJob(created.jobId).status, 'succeeded');
      payload = m3.getJobPayload(created.jobId);
      assert.equal(payload.job.pausedAtStage, null);
    });

    await test('running cancel: takes effect after the current stage and never saves a result', async () => {
      let releaseExtract = null;
      const slowChat = async (payload) => {
        if (String(payload && payload.user || '').includes('请抽取论文')) {
          await new Promise((resolve) => { releaseExtract = resolve; });
          return fakeChat(payload);
        }
        return fakeChat(payload);
      };
      const files = [pdfFile('running-cancel.pdf')];
      const created = m3.createUploadJob(files, {
        name: 'running cancel project',
        stepMode: false,
        schedule: noopSchedule
      });
      const running = m3.processJob(
        { jobId: created.jobId, projectId: created.projectId, files, mode: 'upload' },
        { chat: slowChat }
      );

      await waitForJob(
        created.jobId,
        (item) => item.status === 'running' && item.stage === 'extract',
        'extract stage running'
      );
      const startedChat = Date.now();
      while (!releaseExtract && Date.now() - startedChat < 5000) await sleep(10);
      assert.ok(releaseExtract, 'extract chat should have started');

      const response = await api('POST', `/api/m3/jobs/${encodeURIComponent(created.jobId)}/cancel`);
      assert.equal(response.status, 202);
      assert.equal(response.json.cancelRequested, true);
      assert.equal(jobs.getJob(created.jobId).status, 'running');

      releaseExtract();
      await withTimeout(running, 10000, 'running cancel settles');
      const canceled = jobs.getJob(created.jobId);
      assert.equal(canceled.status, 'canceled');
      assert.equal(canceled.stage, 'extract');
      assert.equal(canceled.error, null);
      assert.equal(store.getJobResult(created.projectId, created.jobId), null);
      assert.equal(store.getProject(created.projectId).status, 'canceled');
      const context = store.loadProjectContext(created.projectId);
      assert.equal(context.documents.length, 1);
      assert.equal(context.cards.length, 1);
    });

    let usedBeforeControl = 0;

    await test('HTTP control contracts: 202/409/404/401 and no activation deduction', async () => {
      usedBeforeControl = activation.activate(code).used;
      const project = store.createProject({ jobId: null, name: 'control contract project' });

      const oldJob = jobs.createJob({
        projectId: project.id,
        stage: 'done',
        status: 'succeeded',
        progress: 1
      });
      let oldPayload = m3.getJobPayload(oldJob.id);
      assert.equal(oldPayload.job.stepMode, false);
      assert.equal(oldPayload.job.pausedAtStage, null);
      assert.equal(oldPayload.job.canPause, false);
      assert.equal(oldPayload.job.canContinue, false);
      assert.equal(oldPayload.job.canCancel, false);

      const runningJob = jobs.createJob({
        projectId: project.id,
        stage: 'parse',
        status: 'running',
        progress: 0.1
      });
      let response = await api('POST', `/api/m3/jobs/${encodeURIComponent(runningJob.id)}/pause`);
      assert.equal(response.status, 202);
      assert.equal(response.json.ok, true);
      assert.equal(response.json.pauseRequested, true);
      assert.equal(jobs.getJob(runningJob.id).status, 'running');
      let payload = m3.getJobPayload(runningJob.id);
      assert.equal(payload.job.canPause, true);
      assert.equal(payload.job.canContinue, false);
      assert.equal(payload.job.pausedAtStage, null);

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(runningJob.id)}/continue`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_NOT_PAUSED');

      const pausedJob = jobs.createJob({
        projectId: project.id,
        stage: 'gaps',
        status: 'paused',
        progress: 0.84
      });
      store.updateJobMeta(project.id, pausedJob.id, { stepMode: true, pausedAtStage: 'gaps' });
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(pausedJob.id)}/continue`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_NOT_PAUSED');
      payload = m3.getJobPayload(pausedJob.id);
      assert.equal(payload.job.stepMode, true);
      assert.equal(payload.job.canContinue, false);
      assert.equal(payload.job.pausedAtStage, 'gaps');

      jobs.updateJob(pausedJob.id, { status: 'succeeded', stage: 'done', progress: 1 });
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(pausedJob.id)}/pause`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_TERMINAL');
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(pausedJob.id)}/cancel`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_TERMINAL');
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(pausedJob.id)}/continue`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_NOT_PAUSED');

      response = await api('POST', '/api/m3/jobs/job-does-not-exist/continue');
      assert.equal(response.status, 404);
      assert.equal(response.json.code, 'JOB_NOT_FOUND');

      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(runningJob.id)}/pause`, { code: false });
      assert.equal(response.status, 401);
      assert.equal(response.json.code, 'AUTH_INVALID');

      const queued = m3.createUploadJob([pdfFile('queued-cancel.pdf')], {
        name: 'queued cancel project',
        stepMode: true,
        schedule: noopSchedule
      });
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(queued.jobId)}/cancel`);
      assert.equal(response.status, 202);
      assert.equal(response.json.status, 'canceled');
      assert.equal(jobs.getJob(queued.jobId).status, 'canceled');
      assert.equal(store.getProject(queued.projectId).status, 'canceled');
      response = await api('POST', `/api/m3/jobs/${encodeURIComponent(queued.jobId)}/cancel`);
      assert.equal(response.status, 409);
      assert.equal(response.json.code, 'JOB_TERMINAL');
      payload = m3.getJobPayload(queued.jobId);
      assert.equal(payload.job.stepMode, true);
      assert.equal(payload.job.canCancel, false);
      assert.equal(payload.job.pausedAtStage, null);
      m3.discardPendingUpload(queued.jobId);

      assert.equal(activation.activate(code).used, usedBeforeControl);
    });

    await test('HTTP analyze stepMode=1: meta/GET fields, 202, and queued cancel', async () => {
      const usedBeforeAnalyze = activation.activate(code).used;
      const realSchedule = m3.scheduleJob;
      m3.scheduleJob = () => { /* keep the job queued for inspection */ };
      let response;
      try {
        response = await multipartAnalyze(
          { stepMode: '1', projectName: 'HTTP step project' },
          { name: 'http-step.pdf', buffer: buildPdf(PAGE_TEXT) }
        );
      } finally {
        m3.scheduleJob = realSchedule;
      }
      assert.equal(response.status, 202);
      assert.equal(response.json.ok, true);
      assert.equal(response.json.status, 'queued');

      const jobId = response.json.jobId;
      const projectId = response.json.projectId;
      const meta = store.getJobMeta(projectId, jobId);
      assert.equal(meta.stepMode, true);

      let payload = m3.getJobPayload(jobId);
      assert.equal(payload.job.stepMode, true);
      assert.equal(payload.job.pausedAtStage, null);
      assert.equal(payload.job.canPause, true);
      assert.equal(payload.job.canContinue, false);
      assert.equal(payload.job.canCancel, true);

      const getResponse = await api('GET', `/api/m3/jobs/${encodeURIComponent(jobId)}`);
      assert.equal(getResponse.status, 200);
      assert.equal(getResponse.json.job.stepMode, true);
      assert.equal(getResponse.json.job.pausedAtStage, null);
      assert.equal(getResponse.json.job.canPause, true);

      const cancelResponse = await api('POST', `/api/m3/jobs/${encodeURIComponent(jobId)}/cancel`);
      assert.equal(cancelResponse.status, 202);
      assert.equal(cancelResponse.json.status, 'canceled');
      assert.equal(jobs.getJob(jobId).status, 'canceled');
      m3.discardPendingUpload(jobId);
      assert.equal(activation.activate(code).used, usedBeforeAnalyze + 1);
    });

    await test('recoverInterruptedJobs: paused jobs become interrupted, never resumed', async () => {
      const project = store.createProject({ jobId: null, name: 'paused recovery project' });
      const paused = jobs.createJob({
        projectId: project.id,
        stage: 'topics',
        status: 'paused',
        progress: 0.92
      });
      store.updateJobMeta(project.id, paused.id, { stepMode: true, pausedAtStage: 'topics' });

      m3.recoverInterruptedJobs();

      const recovered = jobs.getJob(paused.id);
      assert.equal(recovered.status, 'interrupted');
      assert.equal(/不支持跨重启继续/.test(recovered.error), true);
      const meta = store.getJobMeta(project.id, paused.id);
      assert.equal(meta.interrupted, true);
      assert.equal(meta.pausedAtStage, null);
      assert.equal(meta.warnings.some((item) => /不支持跨重启继续/.test(item)), true);
      assert.equal(m3.getJobPayload(paused.id).job.canContinue, false);
    });
  } finally {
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
    console.log(`M5_STEP_UNIT_DONE passed=${passed} failed=${failed}`);
    if (failed > 0) process.exitCode = 1;
  }
}

main().catch((error) => {
  failed += 1;
  console.error('M5_STEP_UNIT_FATAL');
  console.error(error && error.stack ? error.stack : error);
  try {
    const live = getDb();
    if (live && typeof live.close === 'function') live.close();
  } catch (_) { /* ignore */ }
  if (tempDir) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
  console.log(`M5_STEP_UNIT_DONE passed=${passed} failed=${failed}`);
  process.exitCode = 1;
});
