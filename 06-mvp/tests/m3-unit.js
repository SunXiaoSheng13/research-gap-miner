'use strict';

/**
 * M3 unit checks that do not call the real LLM.
 *
 * Uses a temporary local DB and a no-op scheduler. Covers:
 * - file/page limits
 * - createUploadJob project/job creation
 * - persisted job result reads
 * - themed gap batches, candidate merge and E1/E2 evaluation
 * - retry eligibility/creation from persisted pages
 * - interrupted-job recovery
 *
 * Run: node tests/m3-unit.js
 * This is a Dev check, not an acceptance test.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { initDb, getDb } = require('../src/db');
const jobs = require('../src/jobs');
const pipeline = require('../src/pipeline');
const m3 = require('../src/m3');
const store = require('../src/m3-store');

let passed = 0;
let failed = 0;
let tempDir = '';

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error && error.stack ? error.stack : error);
  }
}

function pdfBuffer() {
  return Buffer.from('%PDF-1.7\nM3 unit test placeholder\n', 'latin1');
}

function pdfFile(name, size) {
  const buffer = pdfBuffer();
  return {
    originalname: name,
    size: size === undefined ? buffer.length : size,
    buffer
  };
}

function noopSchedule() { /* deliberately do not run the worker */ }

function makeDoc(id, projectId, text) {
  return {
    id,
    projectId,
    name: `${id}.pdf`,
    size: 100,
    sha256: 'test-hash',
    pageCount: 1,
    textLength: text.length,
    lang: 'zh',
    parseStatus: 'parsed',
    error: null,
    isScanned: false,
    isEncrypted: false,
    pages: [{ page: 1, text, textLength: text.length, charCount: text.replace(/\s/g, '').length }]
  };
}

function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m3-unit-'));
  const db = initDb({ dataDir: tempDir });
  console.log(`06-MVP M3 unit · backend=${db.backend}`);

  test('validateFiles: no files', () => {
    assert.throws(
      () => m3.validateFiles([]),
      (error) => error && error.code === 'M3_NO_FILES'
    );
  });

  test('validateFiles: 100 files allowed', () => {
    const files = Array.from({ length: 100 }, (_, index) => pdfFile(`f${index}.pdf`, 100));
    const result = m3.validateFiles(files);
    assert.equal(result.totalBytes, 100 * 100);
  });

  test('validateFiles: 101 files rejected', () => {
    const files = Array.from({ length: 101 }, (_, index) => pdfFile(`f${index}.pdf`, 100));
    assert.throws(
      () => m3.validateFiles(files),
      (error) => error && error.code === 'M3_TOO_MANY_FILES'
    );
  });

  test('validateFiles: single file over 50MB rejected', () => {
    const files = [pdfFile('huge.pdf', 50 * 1024 * 1024 + 1)];
    assert.throws(
      () => m3.validateFiles(files),
      (error) => error && error.code === 'M3_FILE_TOO_LARGE'
    );
  });

  test('validateFiles: total over 500MB rejected', () => {
    const files = Array.from({ length: 11 }, (_, index) => (
      pdfFile(`big${index}.pdf`, 50 * 1024 * 1024)
    ));
    assert.throws(
      () => m3.validateFiles(files),
      (error) => error && error.code === 'M3_TOTAL_TOO_LARGE'
    );
  });

  test('validateFiles: valid PDFs return total size', () => {
    const files = [pdfFile('a.pdf', 100), pdfFile('b.pdf', 200)];
    const result = m3.validateFiles(files);
    assert.equal(result.totalBytes, 300);
  });

  test('validatePageCount: 3000 allowed, 3001 rejected', () => {
    assert.equal(m3.validatePageCount(3000), 3000);
    assert.throws(
      () => m3.validatePageCount(3001),
      (error) => error && error.code === 'PAGES_TOO_MANY'
    );
  });

  test('createUploadJob: empty upload rejected before project creation', () => {
    assert.throws(
      () => m3.createUploadJob([], { schedule: noopSchedule }),
      (error) => error && error.code === 'M3_NO_FILES'
    );
  });

  test('createUploadJob: creates queued job/project without launching LLM', () => {
    const created = m3.createUploadJob(
      [pdfFile('one.pdf', 100), pdfFile('two.pdf', 100)],
      { schedule: noopSchedule }
    );
    const job = jobs.getJob(created.jobId);
    const project = store.getProject(created.projectId);
    assert.equal(job.status, 'queued');
    assert.equal(job.projectId, created.projectId);
    assert.equal(job.stage, 'queued');
    assert.ok(project);
    const payload = m3.getJobPayload(created.jobId);
    assert.equal(payload.result, null);
    assert.equal(payload.job.resultAvailable, false);
    assert.equal(payload.project.id, created.projectId);
    assert.equal(payload.warnings.length, 0);
  });

  test('job result is stored and readable by jobId', () => {
    const created = m3.createUploadJob([pdfFile('result.pdf', 100)], { schedule: noopSchedule });
    jobs.updateJob(created.jobId, { status: 'succeeded', stage: 'done', progress: 1 });
    const result = {
      documents: [],
      cards: [],
      gaps: [],
      e3: [],
      topics: [],
      stats: { gaps: 3 },
      warnings: ['stored warning']
    };
    store.saveResult(created.projectId, created.jobId, result, {
      warnings: ['stored warning'],
      failedDocuments: [],
      stageMs: { parse: 1, extract: 2, gaps: 3, topics: 4 }
    });
    const payload = m3.getJobPayload(created.jobId);
    assert.equal(payload.job.status, 'succeeded');
    assert.equal(payload.job.resultAvailable, true);
    assert.deepEqual(payload.result, result);
    assert.deepEqual(payload.warnings, ['stored warning']);
    assert.equal(payload.failedDocuments.length, 0);
  });

  test('buildGapBatches: themed batches never exceed maxDocs', () => {
    const documents = [];
    const cards = [];
    const themes = ['施工安全', '施工安全', '施工安全', 'BIM', 'BIM', 'BIM', '风险', '风险', '风险'];
    themes.forEach((theme, index) => {
      const id = `doc-${index}`;
      documents.push({
        id,
        name: `${id}.pdf`,
        pages: [{ page: 1, text: '这是一段用于分块测试的页级原文，包含足够的字符。' }]
      });
      cards.push({
        documentId: id,
        documentName: `${id}.pdf`,
        research_question: '',
        method: '',
        data: '',
        scenario: '',
        conclusion: '',
        limitations: [],
        future_work: [],
        keywords: [theme]
      });
    });
    const batches = pipeline.buildGapBatches(documents, cards, { maxDocs: 3 });
    assert.equal(batches.length, 3);
    assert.equal(batches.every((batch) => batch.length <= 3), true);
    const safetyBatch = batches.find((batch) => batch.some((doc) => doc.id === 'doc-0'));
    assert.deepEqual(safetyBatch.map((doc) => doc.id), ['doc-0', 'doc-1', 'doc-2']);
  });

  test('mergeGapCandidates/E1-E2: dedupes evidence and validates after merge', () => {
    const docA = {
      id: 'doc-a',
      name: 'a.pdf',
      pages: [{ page: 1, text: '本研究仅覆盖城市地区，未纳入县域与农村场景，未来需补充跨区域样本。' }]
    };
    const docB = {
      id: 'doc-b',
      name: 'b.pdf',
      pages: [{ page: 1, text: '现有模型只在白天光照下验证，缺少夜间与雨雾场景的鲁棒性评估。' }]
    };
    const merged = pipeline.mergeGapCandidates([
      {
        title: '场景覆盖不足',
        type: '场景',
        level: 'E2',
        rationale: '两篇文献都提到场景缺口。',
        evidence: [
          { documentName: 'a.pdf', page: 1, quote: '未纳入县域与农村场景' },
          { documentName: 'a.pdf', page: 1, quote: '未纳入县域与农村场景' }
        ]
      },
      {
        title: '场景覆盖不足',
        type: '场景',
        level: 'E1',
        rationale: '作者明确自述。',
        evidence: [
          { documentName: 'b.pdf', page: 1, quote: '缺少夜间与雨雾场景的鲁棒性评估' }
        ]
      },
      {
        title: '跨文献验证不足',
        type: '验证',
        level: 'E2',
        rationale: '两篇文献提供不同场景的验证证据。',
        evidence: [
          { documentName: 'a.pdf', page: 1, quote: '未来需补充跨区域样本' },
          { documentName: 'b.pdf', page: 1, quote: '缺少夜间与雨雾场景的鲁棒性评估' }
        ]
      }
    ]);
    assert.equal(merged.length, 2);
    const result = pipeline.evaluateGapCandidates([docA, docB], merged, { maxGaps: 30 });
    assert.equal(result.gaps.length >= 2, true);
    assert.equal(result.gaps.some((gap) => gap.level === 'E1'), true);
    assert.equal(result.gaps.some((gap) => gap.level === 'E2'), true);
    assert.equal(result.stats.candidates, 2);
  });

  test('evaluateGapCandidates: E2 with one document downgrades to E3', () => {
    const doc = {
      id: 'doc-single',
      name: 'single.pdf',
      pages: [{ page: 1, text: '作者指出未来需要补充跨区域样本，当前仅覆盖城市。' }]
    };
    const result = pipeline.evaluateGapCandidates(
      [doc],
      [{
        title: '跨区域样本不足',
        type: '数据',
        level: 'E2',
        rationale: '需要跨文献比较。',
        evidence: [{ documentName: 'single.pdf', page: 1, quote: '未来需要补充跨区域样本' }]
      }],
      { maxGaps: 30 }
    );
    assert.equal(result.gaps.length, 0);
    assert.equal(result.e3.length, 1);
    assert.equal(result.e3[0].originalLevel, 'E2');
  });

  test('canRetryJob: status eligibility (page availability checked by getJobPayload)', () => {
    assert.equal(m3.canRetryJob({ status: 'failed', projectId: 'p' }, {}), true);
    assert.equal(m3.canRetryJob({ status: 'interrupted', projectId: 'p' }, {}), true);
    assert.equal(m3.canRetryJob({ status: 'running', projectId: 'p' }, {}), false);
    assert.equal(m3.canRetryJob({ status: 'queued', projectId: 'p' }, {}), false);
    assert.equal(m3.canRetryJob({ status: 'succeeded', projectId: 'p' }, { failedDocuments: [] }), false);
    assert.equal(
      m3.canRetryJob(
        { status: 'succeeded', projectId: 'p' },
        { failedDocuments: [{ documentId: 'd', stage: 'extract' }] }
      ),
      true
    );
  });

  test('getJobPayload: all-parse-failed job is not retryable', () => {
    const project = store.createProject({ jobId: null, name: 'parse failed retry' });
    store.saveDocument({
      id: 'doc-parse-failed',
      projectId: project.id,
      name: 'broken.pdf',
      size: 20,
      sha256: 'broken-hash',
      pageCount: 0,
      textLength: 0,
      lang: 'unknown',
      parseStatus: 'failed',
      error: 'Invalid PDF structure.',
      isScanned: false,
      isEncrypted: false,
      pages: []
    });
    const job = jobs.createJob({
      projectId: project.id,
      stage: 'parse',
      status: 'failed',
      progress: 0.28
    });
    store.updateJobMeta(project.id, job.id, {
      warnings: ['broken.pdf 解析失败'],
      failedDocuments: [{
        documentId: 'doc-parse-failed',
        documentName: 'broken.pdf',
        stage: 'parse',
        code: 'PDF_PARSE_FAILED',
        message: 'Invalid PDF structure.'
      }]
    });
    const payload = m3.getJobPayload(job.id);
    assert.equal(payload.job.retryable, false);
  });

  test('getJobPayload: failed job with persisted pages is retryable', () => {
    const project = store.createProject({ jobId: null, name: 'failed with pages' });
    const text = '这是一段已持久化的页级原文，用于验证失败任务存在可重试页面。';
    store.saveDocument(makeDoc('doc-retry-page', project.id, text));
    store.savePages('doc-retry-page', [{
      page: 1,
      text,
      charCount: text.replace(/\s/g, '').length
    }]);
    const job = jobs.createJob({
      projectId: project.id,
      stage: 'gaps',
      status: 'failed',
      progress: 0.62
    });
    const payload = m3.getJobPayload(job.id);
    assert.equal(payload.job.retryable, true);
  });

  test('getJobPayload: excluded (scanned) pages are not retryable', () => {
    const project = store.createProject({ jobId: null, name: 'scanned retry' });
    const text = '扫描页文本不足。';
    store.saveDocument({
      id: 'doc-scanned',
      projectId: project.id,
      name: 'scan.pdf',
      size: 20,
      sha256: 'scan-hash',
      pageCount: 1,
      textLength: text.length,
      lang: 'zh',
      parseStatus: 'excluded',
      error: '扫描件或可提取文本不足，未进入抽取',
      isScanned: true,
      isEncrypted: false,
      pages: []
    });
    store.savePages('doc-scanned', [{
      page: 1,
      text,
      charCount: text.replace(/\s/g, '').length
    }]);
    const job = jobs.createJob({
      projectId: project.id,
      stage: 'extract',
      status: 'failed',
      progress: 0.3
    });
    const payload = m3.getJobPayload(job.id);
    assert.equal(payload.job.retryable, false);
  });

  test('getJobPayload: succeeded job with failed docs and pages is retryable', () => {
    const project = store.createProject({ jobId: null, name: 'partial success retry' });
    const text = '这是一段已持久化的页级原文，用于验证部分失败任务可重试。';
    store.saveDocument(makeDoc('doc-partial-ok', project.id, text));
    store.savePages('doc-partial-ok', [{
      page: 1,
      text,
      charCount: text.replace(/\s/g, '').length
    }]);
    const job = jobs.createJob({
      projectId: project.id,
      stage: 'done',
      status: 'succeeded',
      progress: 1
    });
    store.updateJobMeta(project.id, job.id, {
      warnings: ['partial.pdf 抽取失败'],
      failedDocuments: [{
        documentId: 'doc-partial-failed',
        documentName: 'partial.pdf',
        stage: 'extract',
        code: 'EXTRACT_FAILED',
        message: '抽取失败'
      }]
    });
    const payload = m3.getJobPayload(job.id);
    assert.equal(payload.job.retryable, true);
  });

  test('createRetryJob: rebuilds from persisted pages without upload', () => {
    const project = store.createProject({ jobId: null, name: 'retry test' });
    const text = '这是一段已经持久化的页级原文，用于重试逻辑测试，包含足够字符。';
    store.saveDocument(makeDoc('doc-retry', project.id, text));
    store.savePages('doc-retry', [{
      page: 1,
      text,
      charCount: text.replace(/\s/g, '').length
    }]);
    const source = jobs.createJob({
      projectId: project.id,
      stage: 'gaps',
      status: 'failed',
      progress: 0.7
    });
    const retried = m3.createRetryJob(source, { schedule: noopSchedule });
    const newJob = jobs.getJob(retried.jobId);
    assert.equal(newJob.status, 'queued');
    assert.equal(newJob.projectId, project.id);
    assert.equal(retried.projectId, project.id);
  });

  test('createRetryJob: no pages -> readable error', () => {
    const project = store.createProject({ jobId: null, name: 'empty retry' });
    const source = jobs.createJob({
      projectId: project.id,
      stage: 'parse',
      status: 'failed',
      progress: 0
    });
    assert.throws(
      () => m3.createRetryJob(source, { schedule: noopSchedule }),
      (error) => error && error.code === 'NO_PAGES_TO_RETRY'
    );
  });

  test('recoverInterruptedJobs: marks active project jobs, leaves no-project jobs', () => {
    const project = store.createProject({ jobId: null, name: 'recover test' });
    const queued = jobs.createJob({ projectId: project.id, stage: 'parse', status: 'queued' });
    const running = jobs.createJob({ projectId: project.id, stage: 'extract', status: 'running' });
    const noProject = jobs.createJob({ stage: 'parse', status: 'running' });
    const count = m3.recoverInterruptedJobs();
    assert.equal(count >= 2, true);
    assert.equal(jobs.getJob(queued.id).status, 'interrupted');
    assert.equal(jobs.getJob(running.id).status, 'interrupted');
    assert.equal(jobs.getJob(noProject.id).status, 'running');
    const meta = store.getJobMeta(project.id, queued.id);
    assert.equal(Array.isArray(meta.warnings), true);
    assert.equal(meta.interrupted, true);
  });

  try {
    const live = getDb();
    if (live && typeof live.close === 'function') live.close();
  } catch (_) {
    // ignore cleanup errors
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (_) {
    // Windows may briefly hold the DB file; the temp directory can remain.
  }

  console.log(`M3_UNIT_DONE passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error('M3_UNIT_FATAL');
  console.error(error && error.stack ? error.stack : error);
  try {
    const live = getDb();
    if (live && typeof live.close === 'function') live.close();
  } catch (_) { /* ignore */ }
  if (tempDir) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
  process.exitCode = 1;
}
