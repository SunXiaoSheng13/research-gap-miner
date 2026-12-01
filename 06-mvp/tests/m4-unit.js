'use strict';

/**
 * M4 backend-A unit checks (Dev self-check, not acceptance).
 *
 * Covers:
 * - 10 production + 1 test activation codes, local code file
 * - activate / consume idempotency / exhaustion / test reset
 * - project name rules, duplicate suffix, default name
 * - project list/detail/rename/delete cascade and code_usage retention
 * - original-PDF path containment (fake files only)
 *
 * Uses a temporary local DB and a no-op scheduler. No LLM or network calls.
 * Run: node tests/m4-unit.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { initDb, getDb } = require('../src/db');
const activation = require('../src/activation');
const projects = require('../src/projects');
const m3 = require('../src/m3');
const store = require('../src/m3-store');
const jobs = require('../src/jobs');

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

function pdfFile(name, size) {
  const buffer = Buffer.from('%PDF-1.7\nM4 unit test placeholder\n', 'latin1');
  return {
    originalname: name,
    size: size === undefined ? buffer.length : size,
    buffer
  };
}

function noopSchedule() { /* deliberately do not run the worker */ }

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

function insertRow(table, row) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    const columns = Object.keys(row);
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    storage.raw.prepare(sql).run(...columns.map((column) => row[column]));
    return;
  }
  storage.data.tables[table].push(row);
}

function setCodeUsed(code, used) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    storage.raw.prepare('UPDATE activation_codes SET used = ? WHERE code = ?').run(used, code);
    return;
  }
  const row = storage.data.tables.activation_codes.find((item) => item.code === code);
  if (row) row.used = used;
}

function projectRow(projectId) {
  return store.getProject(projectId);
}

function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m4-unit-'));
  const db = initDb({ dataDir: tempDir });
  console.log(`06-MVP M4 unit · backend=${db.backend}`);

  test('ensureCodes: 10 production + 1 test code, file 11 lines', () => {
    const info = activation.ensureCodes();
    assert.equal(info.created, 11);
    const codes = rows('activation_codes');
    assert.equal(codes.length, 11);
    assert.equal(codes.filter((row) => !Number(row.test_flag)).length, 10);
    assert.equal(codes.filter((row) => Number(row.test_flag)).length, 1);
    for (const row of codes) {
      assert.equal(row.total, 50);
      assert.equal(row.used, 0);
      assert.equal(row.status, 'active');
      assert.equal(activation.CODE_PATTERN.test(row.code), true);
    }
    assert.equal(new Set(codes.map((row) => row.code)).size, 11);

    const file = activation.activationFilePath();
    assert.equal(fs.existsSync(file), true);
    const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, 11);
    for (const line of lines) {
      const [code, usage, kind] = line.split('\t');
      assert.equal(activation.CODE_PATTERN.test(code), true);
      assert.equal(usage, '50/50');
      assert.equal(kind === 'test' || kind === 'production', true);
    }
  });

  test('ensureCodes: second call adds nothing', () => {
    const info = activation.ensureCodes();
    assert.equal(info.created, 0);
    assert.equal(rows('activation_codes').length, 11);
  });

  test('ensureCodes: missing code file is rebuilt from DB', () => {
    const file = activation.activationFilePath();
    const before = fs.readFileSync(file, 'utf8');
    fs.rmSync(file);
    const info = activation.ensureCodes();
    assert.equal(info.created, 0);
    assert.equal(fs.existsSync(file), true);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  test('activate: invalid code is AUTH_INVALID', () => {
    assert.throws(
      () => activation.activate('GAP-0000-0000-0000'),
      (error) => error && error.code === 'AUTH_INVALID'
    );
    assert.throws(
      () => activation.activate(''),
      (error) => error && error.code === 'AUTH_INVALID'
    );
  });

  test('activate: valid code reports 50 remaining', () => {
    const production = rows('activation_codes').find((row) => !Number(row.test_flag));
    const status = activation.activate(production.code);
    assert.equal(status.remaining, 50);
    assert.equal(status.total, 50);
    assert.equal(status.used, 0);
    assert.equal(status.testFlag, false);
  });

  test('consume: deducts once, same job is idempotent, 51st request rejected', () => {
    const production = rows('activation_codes').find((row) => !Number(row.test_flag));
    const first = activation.consume(production.code, 'm4-job-1');
    assert.equal(first.deducted, true);
    assert.equal(first.used, 1);
    assert.equal(first.remaining, 49);

    const repeated = activation.consume(production.code, 'm4-job-1');
    assert.equal(repeated.deducted, false);
    assert.equal(repeated.used, 1);
    assert.equal(countWhere('code_usage', (row) => row.code === production.code), 1);

    for (let index = 2; index <= 50; index += 1) {
      activation.consume(production.code, `m4-job-${index}`);
    }
    assert.equal(activation.activate(production.code).remaining, 0);
    assert.equal(countWhere('code_usage', (row) => row.code === production.code), 50);

    assert.throws(
      () => activation.consume(production.code, 'm4-job-51'),
      (error) => error && error.code === 'AUTH_EXHAUSTED'
    );
    const stored = rows('activation_codes').find((row) => row.code === production.code);
    assert.equal(stored.used, 50);
    assert.equal(countWhere('code_usage', (row) => row.code === production.code), 50);
  });

  test('consume: last remaining use never goes negative', () => {
    const production = rows('activation_codes').filter((row) => !Number(row.test_flag))[1];
    setCodeUsed(production.code, 49);
    let successes = 0;
    let exhausted = 0;
    for (const jobId of ['m4-race-a', 'm4-race-b']) {
      try {
        activation.consume(production.code, jobId);
        successes += 1;
      } catch (error) {
        if (error && error.code === 'AUTH_EXHAUSTED') exhausted += 1;
        else throw error;
      }
    }
    assert.equal(successes, 1);
    assert.equal(exhausted, 1);
    const stored = rows('activation_codes').find((row) => row.code === production.code);
    assert.equal(stored.used, stored.total);
  });

  test('resetTestCode: test code returns to 50 and its ledger is cleared', () => {
    const testCode = rows('activation_codes').find((row) => Number(row.test_flag)).code;
    activation.consume(testCode, 'm4-test-job-1');
    assert.equal(activation.activate(testCode).remaining, 49);
    const reset = activation.resetTestCode();
    assert.equal(reset.used, 0);
    assert.equal(reset.remaining, 50);
    assert.equal(countWhere('code_usage', (row) => row.code === testCode), 0);
    assert.equal(activation.activate(testCode).remaining, 50);
    activation.consume(testCode, 'm4-test-job-2');
    assert.equal(activation.activate(testCode).remaining, 49);
  });

  test('project default name uses 选题分析 YYYY-MM-DD HH:mm', () => {
    const created = m3.createUploadJob([pdfFile('default.pdf')], { schedule: noopSchedule });
    const project = projectRow(created.projectId);
    assert.match(project.name, /^选题分析 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    assert.equal(jobs.getJob(created.jobId).status, 'queued');
  });

  test('project name: trim, invalid chars/length rejected before creation', () => {
    const before = rows('projects').length;
    assert.throws(
      () => m3.createUploadJob([pdfFile('bad.pdf')], { name: 'bad/name', schedule: noopSchedule }),
      (error) => error && error.code === 'PROJECT_NAME_INVALID'
    );
    assert.throws(
      () => m3.createUploadJob([pdfFile('bad.pdf')], { name: 'a'.repeat(51), schedule: noopSchedule }),
      (error) => error && error.code === 'PROJECT_NAME_INVALID'
    );
    assert.throws(
      () => m3.createUploadJob([pdfFile('bad.pdf')], { name: 'bad:name', schedule: noopSchedule }),
      (error) => error && error.code === 'PROJECT_NAME_INVALID'
    );
    assert.equal(rows('projects').length, before);

    const trimmed = m3.createUploadJob([pdfFile('trim.pdf')], {
      name: '  我的项目  ',
      schedule: noopSchedule
    });
    assert.equal(projectRow(trimmed.projectId).name, '我的项目');
  });

  test('project name: duplicates get (2)/(3), rename follows same rule', () => {
    const first = m3.createUploadJob([pdfFile('dup1.pdf')], { name: '同名项目', schedule: noopSchedule });
    const second = m3.createUploadJob([pdfFile('dup2.pdf')], { name: '同名项目', schedule: noopSchedule });
    const third = m3.createUploadJob([pdfFile('dup3.pdf')], { name: '同名项目', schedule: noopSchedule });
    assert.equal(projectRow(first.projectId).name, '同名项目');
    assert.equal(projectRow(second.projectId).name, '同名项目 (2)');
    assert.equal(projectRow(third.projectId).name, '同名项目 (3)');

    const renamed = projects.renameProject(third.projectId, '同名项目');
    assert.equal(renamed.name, '同名项目 (3)');
    const direct = projects.renameProject(first.projectId, '重命名项目');
    assert.equal(direct.name, '重命名项目');
    assert.throws(
      () => projects.renameProject(first.projectId, 'bad/name'),
      (error) => error && error.code === 'PROJECT_NAME_INVALID'
    );
  });

  test('listProjects/getProjectDetail: latest job and stored result are returned', () => {
    const created = m3.createUploadJob([pdfFile('detail.pdf')], { name: '详情项目', schedule: noopSchedule });
    const result = {
      documents: [{ id: 'doc-detail', name: 'detail.pdf', hasPdf: true }],
      cards: [],
      gaps: [],
      e3: [],
      topics: [],
      stats: {},
      warnings: []
    };
    store.saveResult(created.projectId, created.jobId, result, {
      warnings: ['detail warning'],
      failedDocuments: []
    });

    const list = projects.listProjects();
    const summary = list.find((item) => item.id === created.projectId);
    assert.ok(summary);
    assert.equal(summary.latestJobId, created.jobId);
    assert.equal(summary.latestJobStatus, 'queued');
    assert.equal(summary.resultAvailable, true);
    assert.equal(typeof summary.documentCount, 'number');

    const detail = projects.getProjectDetail(created.projectId);
    assert.equal(detail.project.id, created.projectId);
    assert.equal(detail.result.documents[0].hasPdf, true);
    assert.equal(detail.warnings[0], 'detail warning');
  });

  test('getJobPayload: old result without hasPdf reports false', () => {
    const project = store.createProject({ jobId: null, name: '旧结果项目' });
    const job = jobs.createJob({ projectId: project.id, stage: 'done', status: 'succeeded', progress: 1 });
    store.saveResult(project.id, job.id, { documents: [{ id: 'old-doc' }], gaps: [], topics: [] }, {});
    const payload = m3.getJobPayload(job.id);
    assert.equal(payload.result.documents[0].hasPdf, false);
  });

  test('deleteProject: confirm and active-job guards', () => {
    const created = m3.createUploadJob([pdfFile('delete.pdf')], { name: '待删除项目', schedule: noopSchedule });
    const project = projectRow(created.projectId);
    assert.throws(
      () => projects.deleteProject(created.projectId, '错误名称'),
      (error) => error && error.code === 'CONFIRM_MISMATCH'
    );
    assert.throws(
      () => projects.deleteProject(created.projectId, project.name),
      (error) => error && error.code === 'PROJECT_ACTIVE'
    );
    assert.ok(projectRow(created.projectId));
  });

  test('deleteProject: paused blocks; failed/succeeded deletable; ledger kept', () => {
    const testCode = rows('activation_codes').find((row) => Number(row.test_flag)).code;
    const paused = m3.createUploadJob([pdfFile('paused-delete.pdf')], {
      name: '暂停待删除项目',
      schedule: noopSchedule
    });
    jobs.updateJob(paused.jobId, { status: 'paused', stage: 'gaps', progress: 0.84 });
    activation.consume(testCode, paused.jobId);
    assert.equal(countWhere('code_usage', (row) => row.job_id === paused.jobId), 1);

    assert.throws(
      () => projects.deleteProject(paused.projectId, '暂停待删除项目'),
      (error) => error && error.code === 'PROJECT_ACTIVE' &&
        /运行中或已暂停的任务，需先取消或完成/.test(error.message)
    );
    assert.ok(projectRow(paused.projectId));
    assert.equal(jobs.getJob(paused.jobId).status, 'paused');
    assert.equal(countWhere('code_usage', (row) => row.job_id === paused.jobId), 1);

    jobs.updateJob(paused.jobId, { status: 'failed', stage: 'gaps' });
    const failedDeleted = projects.deleteProject(paused.projectId, '暂停待删除项目');
    assert.equal(failedDeleted.deleted, true);
    assert.equal(projectRow(paused.projectId), null);
    assert.equal(countWhere('jobs', (row) => row.project_id === paused.projectId), 0);
    assert.equal(countWhere('code_usage', (row) => row.job_id === paused.jobId), 1);
    m3.discardPendingUpload(paused.jobId);

    const succeeded = m3.createUploadJob([pdfFile('succeeded-delete.pdf')], {
      name: '成功待删除项目',
      schedule: noopSchedule
    });
    jobs.updateJob(succeeded.jobId, { status: 'succeeded', stage: 'done', progress: 1 });
    const succeededDeleted = projects.deleteProject(succeeded.projectId, '成功待删除项目');
    assert.equal(succeededDeleted.deleted, true);
    assert.equal(projectRow(succeeded.projectId), null);
    m3.discardPendingUpload(succeeded.jobId);
  });

  test('deleteProject: cascades rows/files, keeps code_usage', () => {
    const created = m3.createUploadJob([pdfFile('cascade.pdf')], { name: '级联删除项目', schedule: noopSchedule });
    const projectId = created.projectId;
    const jobId = created.jobId;
    const docId = 'doc-cascade-1';
    const text = '级联删除测试原文，包含足够字符。';
    const relativePdf = path.posix.join('uploads', projectId, `${docId}.pdf`);
    const uploadDir = path.join(tempDir, 'uploads', projectId);
    const exportDir = path.join(tempDir, 'exports', projectId);
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.mkdirSync(exportDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, `${docId}.pdf`), '%PDF-1.7\nfake\n', 'latin1');
    fs.writeFileSync(path.join(exportDir, 'report.docx'), 'fake');

    store.saveDocument({
      id: docId,
      projectId,
      name: 'cascade.pdf',
      path: relativePdf,
      size: 12,
      sha256: 'cascade-hash',
      pageCount: 1,
      textLength: text.length,
      lang: 'zh',
      parseStatus: 'parsed',
      isScanned: false,
      isEncrypted: false
    });
    store.savePages(docId, [{ page: 1, text, charCount: text.length }]);
    store.saveCard({
      documentId: docId,
      research_question: 'q',
      method: 'm',
      data: 'd',
      scenario: 's',
      conclusion: 'c',
      limitations: [],
      future_work: [],
      keywords: []
    });
    store.saveGaps(projectId, [{
      id: 'GAP-1',
      title: '删除测试缺口',
      type: '方法',
      level: 'E1',
      evidence: [{ documentId: docId, page: 1, quote: text, verified: true }]
    }], [{
      id: 'GAP-E3-1',
      title: '删除测试待核实',
      type: '方法',
      level: 'E3',
      evidence: []
    }]);
    store.saveTopics(projectId, [{
      name: '删除测试选题',
      question: 'q',
      gapIds: ['GAP-1'],
      methodPath: 'm',
      innovation: 'i',
      comparisonDoc: 'c',
      scope: '适中',
      scopeReason: 'r',
      workload: 'w',
      evidence: []
    }], { 'GAP-1': 'gap-db-1' }, [{ name: 'cascade.pdf', id: docId }]);
    const topicRow = rows('topics').find((row) => row.project_id === projectId);
    assert.ok(topicRow);
    insertRow('feasibility', {
      topic_id: topicRow.id,
      data_score: 4,
      data_reason: 'r',
      data_uncertain: '',
      compute_score: 4,
      compute_reason: 'r',
      compute_uncertain: '',
      cycle_score: 4,
      cycle_reason: 'r',
      cycle_uncertain: '',
      risk_score: 4,
      risk_reason: 'r',
      risk_uncertain: '',
      fit_score: null,
      fit_reason: '',
      overall: '谨慎',
      rubric_version: 'm4-unit',
      updated_at: new Date().toISOString()
    });
    jobs.updateJob(jobId, { status: 'succeeded', stage: 'done', progress: 1 });

    const usageBefore = rows('code_usage').length;
    const result = projects.deleteProject(projectId, '级联删除项目');
    assert.equal(result.deleted, true);
    assert.equal(projectRow(projectId), null);
    assert.equal(countWhere('documents', (row) => row.project_id === projectId), 0);
    assert.equal(countWhere('pages', (row) => row.document_id === docId), 0);
    assert.equal(countWhere('document_cards', (row) => row.document_id === docId), 0);
    assert.equal(countWhere('gaps', (row) => row.project_id === projectId), 0);
    assert.equal(countWhere('evidence', (row) => row.document_id === docId), 0);
    assert.equal(countWhere('topics', (row) => row.project_id === projectId), 0);
    assert.equal(countWhere('feasibility', (row) => row.topic_id === topicRow.id), 0);
    assert.equal(countWhere('jobs', (row) => row.project_id === projectId), 0);
    assert.equal(rows('code_usage').length, usageBefore);
    assert.equal(fs.existsSync(uploadDir), false);
    assert.equal(fs.existsSync(exportDir), false);
  });

  test('document path: only files under data/uploads are served', () => {
    const project = store.createProject({ jobId: null, name: '路径测试项目' });
    const okRelative = path.posix.join('uploads', project.id, 'doc-ok.pdf');
    const okAbsolute = path.join(tempDir, 'uploads', project.id, 'doc-ok.pdf');
    fs.mkdirSync(path.dirname(okAbsolute), { recursive: true });
    fs.writeFileSync(okAbsolute, '%PDF-1.7\nfake\n', 'latin1');
    fs.writeFileSync(path.join(tempDir, 'outside.pdf'), '%PDF-1.7\noutside\n', 'latin1');

    const baseDocument = {
      projectId: project.id,
      name: 'x.pdf',
      size: 10,
      sha256: 'path-hash',
      pageCount: 1,
      textLength: 10,
      lang: 'en',
      parseStatus: 'parsed',
      isScanned: false,
      isEncrypted: false
    };
    store.saveDocument({ ...baseDocument, id: 'doc-ok', path: okRelative });
    store.saveDocument({ ...baseDocument, id: 'doc-escape', path: '../../outside.pdf' });
    store.saveDocument({ ...baseDocument, id: 'doc-absolute', path: path.join(tempDir, 'outside.pdf') });

    const file = m3.getDocumentFile('doc-ok');
    assert.equal(file.absolutePath, okAbsolute);
    assert.throws(
      () => m3.getDocumentFile('doc-escape'),
      (error) => error && error.code === 'DOCUMENT_FILE_NOT_FOUND'
    );
    assert.throws(
      () => m3.getDocumentFile('doc-absolute'),
      (error) => error && error.code === 'DOCUMENT_FILE_NOT_FOUND'
    );
    assert.throws(
      () => m3.getDocumentFile('doc-missing'),
      (error) => error && error.code === 'DOCUMENT_FILE_NOT_FOUND'
    );
    assert.equal(m3.resolveDocumentPath('uploads/../outside.pdf'), null);
    assert.equal(m3.resolveDocumentPath(path.join(tempDir, 'outside.pdf')), null);

    const context = store.loadProjectContext(project.id);
    const loaded = context.documents.find((document) => document.id === 'doc-ok');
    assert.equal(loaded.path, okRelative);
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

  console.log(`M4_UNIT_DONE passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error('M4_UNIT_FATAL');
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
