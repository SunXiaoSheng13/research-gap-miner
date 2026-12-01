'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const llm = require('./src/llm');
const jobs = require('./src/jobs');
const pipeline = require('./src/pipeline');
const m3 = require('./src/m3');
const activation = require('./src/activation');
const projects = require('./src/projects');
const m3Store = require('./src/m3-store');
const report = require('./src/report');
const reportExport = require('./src/export');
const { initDb, getDb } = require('./src/db');
const { parsePdfBuffer } = require('./src/parse');

const SERVICE_NAME = '06-mvp';
const DEFAULT_PORT = 3001;
const MAX_FILES = 100;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_M1_FILES = 10;
const MAX_TOTAL_SIZE = 500 * 1024 * 1024;
const MAX_M1_PAGES = 500;
const MAX_M3_FILES = m3.MAX_M3_FILES;
const EXPORT_FORMATS = new Set(['docx', 'pdf']);
const EXPORT_FILE_NAME_MAX = 180;

const rawPort = Number(process.env.PORT);
const PORT = Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536
  ? rawPort
  : DEFAULT_PORT;

const app = express();
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_FILES
  }
});

const uploadM1 = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_M1_FILES
  }
});

const uploadM3 = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_M3_FILES
  }
});

function decodeName(name) {
  const value = String(name || 'unnamed.pdf');
  if (/[^\x00-\xFF]/.test(value)) return value;
  try {
    const decoded = Buffer.from(value, 'latin1').toString('utf8');
    return decoded.includes('�') ? value : decoded;
  } catch (_) {
    return value;
  }
}

function multerErrorMessage(error) {
  if (error && error.code === 'LIMIT_FILE_SIZE') {
    return '单个文件不能超过 50 MB';
  }
  if (error && error.code === 'LIMIT_FILE_COUNT') {
    return '一次最多上传 100 个文件';
  }
  if (error && error.code === 'LIMIT_UNEXPECTED_FILE') {
    return '文件字段名必须为 files';
  }
  return (error && error.message) || '上传失败';
}

function receiveFiles(req, res, next) {
  upload.array('files', MAX_FILES)(req, res, (error) => {
    if (error) {
      return res.status(400).json({ ok: false, error: multerErrorMessage(error) });
    }
    next();
  });
}

function receiveM1Files(req, res, next) {
  uploadM1.array('files', MAX_M1_FILES)(req, res, (error) => {
    if (!error) return next();

    let code = 'UPLOAD_FAILED';
    let status = 400;
    let message = '上传失败';
    if (error.code === 'LIMIT_FILE_SIZE') {
      code = 'FILE_TOO_LARGE';
      status = 413;
      message = '单个文件不能超过 50 MB';
    } else if (error.code === 'LIMIT_FILE_COUNT') {
      code = 'TOO_MANY_FILES';
      message = '一次最多上传 10 个 PDF';
    } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      code = 'BAD_FIELD';
      message = '文件字段名必须为 files';
    } else {
      message = (error && error.message) || message;
    }
    return res.status(status).json({ ok: false, stage: 'upload', code, error: message });
  });
}

function receiveM3Files(req, res, next) {
  uploadM3.array('files', MAX_M3_FILES)(req, res, (error) => {
    if (!error) return next();

    let code = 'M3_UPLOAD_FAILED';
    let status = 400;
    let message = '上传失败';
    if (error.code === 'LIMIT_FILE_SIZE') {
      code = 'M3_FILE_TOO_LARGE';
      status = 413;
      message = '单个文件不能超过 50 MB';
    } else if (error.code === 'LIMIT_FILE_COUNT') {
      code = 'M3_TOO_MANY_FILES';
      message = `一次最多上传 ${MAX_M3_FILES} 个 PDF`;
    } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      code = 'M3_BAD_FIELD';
      message = '文件字段名必须为 files';
    } else {
      message = (error && error.message) || message;
    }
    return res.status(status).json({ ok: false, stage: 'upload', code, error: message });
  });
}

function ensureStorage() {
  try {
    return getDb();
  } catch (error) {
    if (error && error.code === 'DB_NOT_INITIALIZED') return initDb();
    throw error;
  }
}

function safeErrorMessage(error) {
  let message = (error && error.message) || String(error) || '分析失败';
  try {
    const config = llm.getConfig();
    if (config.apiKey) message = message.split(config.apiKey).join('[REDACTED]');
  } catch (_) {
    // Never let redaction failures surface a key.
  }
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(api[_-]?key\s*[=:]\s*)[^\s&,;]+/gi, '$1[REDACTED]')
    .slice(0, 600);
}

function requestActivationCode(req) {
  const header = req.get ? req.get('x-activation-code') : '';
  const body = req.body && typeof req.body === 'object' ? req.body.code : '';
  const query = req.query && typeof req.query === 'object' ? req.query.code : '';
  const candidates = [header, body, query]
    .map((value) => String(value === undefined || value === null ? '' : value).trim());
  return candidates.find(Boolean) || '';
}

function authStatus(code) {
  return code === 'AUTH_EXHAUSTED' ? 403 : 401;
}

function sendActivationError(res, error, stage) {
  const code = error && error.code === 'AUTH_EXHAUSTED' ? 'AUTH_EXHAUSTED' : 'AUTH_INVALID';
  return res.status(authStatus(code)).json({
    ok: false,
    stage: stage || 'activation',
    code,
    error: code === 'AUTH_EXHAUSTED'
      ? '激活码剩余次数已用尽，不能新建分析；历史查看不受影响'
      : '激活码无效，请检查后重试'
  });
}

function requireActivation(req) {
  return activation.activate(requestActivationCode(req));
}

function statusForProjectError(error) {
  const code = error && error.code;
  if (code === 'PROJECT_NOT_FOUND') return 404;
  if (code === 'PROJECT_ACTIVE') return 409;
  if (code === 'CONFIRM_MISMATCH' || code === 'PROJECT_NAME_INVALID') return 400;
  if (code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED') return authStatus(code);
  return 500;
}

function sendProjectError(res, error, stage) {
  const code = (error && error.code) || 'PROJECT_OPERATION_FAILED';
  if (code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED') {
    return sendActivationError(res, error, stage);
  }
  const messages = {
    PROJECT_NOT_FOUND: '项目不存在',
    PROJECT_ACTIVE: '项目仍有排队或运行中的任务，不能删除',
    CONFIRM_MISMATCH: '删除确认失败：请输入与项目名完全一致的文字',
    PROJECT_NAME_INVALID: '项目名不合法：需为 1–50 字，且不能包含 \\ / : * ? " < > |',
    DELETE_IO: '删除项目失败，已回滚或未能清理部分文件，请稍后重试'
  };
  const known = Object.prototype.hasOwnProperty.call(messages, code);
  const stableCode = known ? code : 'PROJECT_OPERATION_FAILED';
  return res.status(known ? statusForProjectError(error) : 500).json({
    ok: false,
    stage: stage || 'projects',
    code: stableCode,
    error: known ? messages[code] : '项目操作失败，请稍后重试'
  });
}

function isAuthError(error) {
  const code = error && error.code;
  return code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED';
}

function dataDirectory() {
  return path.dirname(getDb().path);
}

function projectExportDir(projectId) {
  const id = String(projectId === undefined || projectId === null ? '' : projectId).trim();
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    const error = new Error('项目不存在');
    error.code = 'PROJECT_NOT_FOUND';
    error.stage = 'exports';
    throw error;
  }
  const root = path.resolve(dataDirectory(), 'exports');
  const target = path.resolve(root, id);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    const error = new Error('项目不存在');
    error.code = 'PROJECT_NOT_FOUND';
    error.stage = 'exports';
    throw error;
  }
  return target;
}

function exportNotFoundError() {
  const error = new Error('导出文件不存在或不可访问');
  error.code = 'EXPORT_NOT_FOUND';
  error.stage = 'exports';
  return error;
}

/**
 * Resolve a download name under data/exports/<projectId>/. Rejects traversal,
 * separators, control characters, directories and symlinks.
 */
function resolveExportFile(projectId, fileName) {
  const dir = projectExportDir(projectId);
  const name = String(fileName === undefined || fileName === null ? '' : fileName).trim();
  if (
    !name ||
    name.length > EXPORT_FILE_NAME_MAX ||
    name === '.' ||
    name === '..' ||
    /[\\/:*?"<>|\u0000-\u001F]/.test(name) ||
    path.basename(name) !== name
  ) {
    throw exportNotFoundError();
  }
  const exportsRoot = path.resolve(dataDirectory(), 'exports');
  const root = path.resolve(dir);
  for (const directory of [exportsRoot, root]) {
    let directoryStat;
    try {
      directoryStat = fs.lstatSync(directory);
    } catch (_) {
      throw exportNotFoundError();
    }
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      throw exportNotFoundError();
    }
  }
  const target = path.resolve(root, name);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw exportNotFoundError();
  }
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch (_) {
    throw exportNotFoundError();
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw exportNotFoundError();
  }
  try {
    const realRoot = fs.realpathSync(root);
    const realTarget = fs.realpathSync(target);
    const realRelative = path.relative(realRoot, realTarget);
    if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
      throw exportNotFoundError();
    }
  } catch (error) {
    if (error && error.code === 'EXPORT_NOT_FOUND') throw error;
    throw exportNotFoundError();
  }
  return target;
}

function attachmentDisposition(name) {
  const raw = String(name || 'report').replace(/[\r\n]/g, ' ').slice(0, 200) || 'report';
  const fallback = raw.replace(/[^\x20-\x7E]/g, '_').replace(/["\\/]/g, '_') || 'report';
  const encoded = encodeURIComponent(raw).replace(/'/g, '%27');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function latestProjectRun(projectId) {
  const project = m3Store.getProject(projectId);
  if (!project) return { project: null, job: null, result: null };
  const projectJobs = jobs.listJobsByProject(projectId);
  const job = projectJobs.length ? projectJobs[0] : null;
  const result = job ? m3Store.getJobResult(projectId, job.id) : null;
  return { project, job, result };
}

const EXPORT_ERROR_TEXT = Object.freeze({
  PROJECT_NOT_FOUND: '项目不存在',
  EXPORT_FORMAT_INVALID: '导出格式仅支持 docx 或 pdf',
  EXPORT_NO_JOB: '项目还没有分析任务，无法导出',
  EXPORT_NO_RESULT: '最新任务还没有可用结果，无法导出',
  EXPORT_ENGINE: '导出引擎不可用或生成失败，请检查本机 Word/PDF 依赖或浏览器后重试',
  EXPORT_FONT: 'PDF 字体不可用，请检查本机中文字体后重试',
  EXPORT_DISK: '导出失败：本机磁盘空间或写入权限不足',
  EXPORT_LOCK: '导出失败：报告文件被占用或写入冲突，请稍后重试',
  EXPORT_WRITE: '导出失败：无法写入报告文件，请稍后重试',
  EXPORT_FAILED: '导出失败，请稍后重试'
});

function sendExportFailure(res, error, fallbackCode) {
  const rawCode = error && error.code;
  const known = rawCode === 'PROJECT_NOT_FOUND' ||
    (typeof rawCode === 'string' && /^EXPORT_[A-Z_]+$/.test(rawCode));
  const code = known ? rawCode : (fallbackCode || 'EXPORT_FAILED');
  let status = 500;
  if (code === 'EXPORT_FORMAT_INVALID') status = 400;
  else if (code === 'PROJECT_NOT_FOUND') status = 404;
  else if (code === 'EXPORT_NO_JOB' || code === 'EXPORT_NO_RESULT') status = 409;
  else if (code === 'EXPORT_ENGINE' || code === 'EXPORT_FONT') status = 503;
  return res.status(status).json({
    ok: false,
    stage: 'export',
    code,
    error: EXPORT_ERROR_TEXT[code] || EXPORT_ERROR_TEXT.EXPORT_FAILED
  });
}

function inlinePdfDisposition(name) {
  const raw = String(name || 'document.pdf').replace(/[\r\n]/g, ' ').slice(0, 200);
  const fallback = raw.replace(/[^\x20-\x7E]/g, '_').replace(/["\\/]/g, '_') || 'document.pdf';
  const encoded = encodeURIComponent(raw || 'document.pdf').replace(/'/g, '%27');
  return `inline; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function m1Error(message, code, stage) {
  return new pipeline.PipelineError(message, { code, stage });
}

function isPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.subarray(0, 1024).includes(Buffer.from('%PDF-', 'latin1'));
}

function publicDocument(document) {
  return {
    id: document.id,
    name: document.name,
    size: document.size,
    pageCount: document.pageCount,
    textLength: document.textLength,
    chineseChars: document.chineseChars,
    latinChars: document.latinChars,
    sample: document.sample,
    isScanned: document.isScanned,
    isEncrypted: document.isEncrypted,
    parseError: document.parseError || null,
    extractionError: document.extractionError || null,
    extractionErrorCode: document.extractionErrorCode || null,
    excludedReason: document.excludedReason || null
  };
}

function statusForM1Error(error) {
  const code = error && error.code;
  if (['NO_FILES', 'TOO_MANY_FILES', 'BAD_FIELD', 'DUPLICATE_FILENAME', 'FILE_INVALID'].includes(code)) {
    return 400;
  }
  if (['FILE_TOO_LARGE', 'TOTAL_TOO_LARGE', 'PAGES_TOO_MANY'].includes(code)) {
    return 413;
  }
  if (code === 'LLM_TIMEOUT') return 504;
  if (code === 'LLM_RATE_LIMIT') return 503;
  if (code === 'LLM_NOT_CONFIGURED') return 503;
  if ([
    'NO_ANALYZABLE_DOCUMENTS',
    'NO_DOCUMENTS',
    'NO_CARDS',
    'NO_VALID_GAPS',
    'NO_FORMAL_GAPS',
    'NO_E1_GAPS',
    'RESULT_BELOW_TARGET',
    'PIPELINE_SCHEMA'
  ].includes(code)) {
    return 422;
  }
  if ([
    'LLM_AUTH',
    'LLM_QUOTA',
    'LLM_ENDPOINT',
    'LLM_BAD_REQUEST',
    'LLM_NETWORK',
    'LLM_SERVER',
    'LLM_BAD_RESPONSE',
    'LLM_INVALID_JSON',
    'LLM_EMPTY_CONTENT',
    'LLM_TRUNCATED',
    'LLM_REQUEST'
  ].includes(code)) {
    return 502;
  }
  return 500;
}

function statusForM3Error(error) {
  const code = error && error.code;
  if (['M3_NO_FILES', 'M3_TOO_MANY_FILES', 'M3_FILE_INVALID', 'M3_DUPLICATE_FILENAME', 'M3_BAD_FIELD', 'M3_UPLOAD_FAILED', 'PROJECT_NAME_INVALID'].includes(code)) {
    return 400;
  }
  if (['JOB_ACTIVE', 'JOB_CONFLICT', 'NOT_RETRYABLE', 'JOB_NOT_PAUSED', 'JOB_TERMINAL'].includes(code)) {
    return 409;
  }
  if (['M3_FILE_TOO_LARGE', 'M3_TOTAL_TOO_LARGE', 'PAGES_TOO_MANY'].includes(code)) {
    return 413;
  }
  if (['JOB_NOT_FOUND', 'PROJECT_NOT_FOUND'].includes(code)) {
    return 404;
  }
  if (['NO_PAGES_TO_RETRY', 'NO_CARDS', 'NO_ANALYZABLE_DOCUMENTS', 'NO_VALID_GAPS', 'NO_FORMAL_GAPS'].includes(code)) {
    return 422;
  }
  return 500;
}

function sendM3JobControlError(res, error, action) {
  const code = (error && error.code) || 'M3_JOB_CONTROL_FAILED';
  const messages = {
    JOB_NOT_FOUND: 'M3 job 不存在',
    JOB_NOT_PAUSED: '任务不在暂停状态，不能继续',
    JOB_TERMINAL: action === 'cancel' ? '任务已结束，不能取消' : '任务已结束，不能暂停'
  };
  const known = Object.prototype.hasOwnProperty.call(messages, code);
  console.error(`[m3] job ${action} failed code=${code}`);
  return res.status(known ? statusForM3Error(error) : 500).json({
    ok: false,
    stage: 'jobs',
    code: known ? code : 'M3_JOB_CONTROL_FAILED',
    error: known ? messages[code] : '任务控制失败，请稍后重试'
  });
}

function updateJobSafe(job, patch) {
  if (!job) return null;
  try {
    return jobs.updateJob(job.id, patch);
  } catch (error) {
    console.warn(`[jobs] 更新失败：${(error && error.code) || 'JOB_UPDATE_FAILED'}`);
    return null;
  }
}

function failJob(job, stage, code, message) {
  updateJobSafe(job, {
    stage,
    status: 'failed',
    error: `${code}: ${message}`.slice(0, 2000)
  });
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: SERVICE_NAME, m0: true });
});

app.get('/favicon.ico', (req, res) => {
  res.status(204).end();
});

app.post('/api/activate', (req, res) => {
  try {
    ensureStorage();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const status = activation.activate(body.code);
    return res.json({
      ok: true,
      remaining: status.remaining,
      total: status.total,
      used: status.used,
      testFlag: status.testFlag
    });
  } catch (error) {
    const code = error && error.code;
    if (code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED') {
      return sendActivationError(res, error, 'activation');
    }
    console.error(`[activation] read failed code=${code || 'ACTIVATION_READ_FAILED'}`);
    return res.status(500).json({
      ok: false,
      stage: 'activation',
      code: 'ACTIVATION_READ_FAILED',
      error: '激活码校验失败，请稍后重试'
    });
  }
});

app.get('/api/projects', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    return res.json({ ok: true, projects: projects.listProjects() });
  } catch (error) {
    return sendProjectError(res, error, 'projects');
  }
});

app.get('/api/projects/:id', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const detail = projects.getProjectDetail(req.params.id);
    if (!detail) {
      return res.status(404).json({
        ok: false,
        stage: 'projects',
        code: 'PROJECT_NOT_FOUND',
        error: '项目不存在'
      });
    }
    return res.json({
      ok: true,
      project: detail.project,
      job: detail.job,
      result: detail.result,
      warnings: detail.warnings,
      failedDocuments: detail.failedDocuments
    });
  } catch (error) {
    return sendProjectError(res, error, 'projects');
  }
});

app.patch('/api/projects/:id', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const project = projects.renameProject(req.params.id, body.name);
    return res.json({ ok: true, project });
  } catch (error) {
    return sendProjectError(res, error, 'projects');
  }
});

app.delete('/api/projects/:id', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = projects.deleteProject(req.params.id, body.confirmName);
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendProjectError(res, error, 'projects');
  }
});

app.post('/api/projects/:id/export', async (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const format = String(body.format === undefined || body.format === null ? '' : body.format)
      .trim()
      .toLowerCase();
    if (!EXPORT_FORMATS.has(format)) {
      return sendExportFailure(res, { code: 'EXPORT_FORMAT_INVALID' });
    }

    const projectId = String(req.params.id || '').trim();
    const run = latestProjectRun(projectId);
    if (!run.project) {
      return sendExportFailure(res, { code: 'PROJECT_NOT_FOUND' });
    }
    if (!run.job) {
      return sendExportFailure(res, { code: 'EXPORT_NO_JOB' });
    }
    if (!run.result) {
      return sendExportFailure(res, { code: 'EXPORT_NO_RESULT' });
    }

    const model = report.buildReportModel({
      project: run.project,
      job: run.job,
      result: run.result,
      generatedAt: new Date()
    });
    const outputDir = projectExportDir(projectId);
    const exported = await reportExport.exportReport(model, { format, outputDir });
    const downloadUrl = `/api/exports/${encodeURIComponent(projectId)}/${encodeURIComponent(exported.fileName)}`;
    return res.json({
      ok: true,
      fileName: exported.fileName,
      format: exported.format,
      size: exported.size,
      generatedAt: exported.generatedAt,
      downloadUrl
    });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'export');
    const code = (error && error.code) || 'EXPORT_FAILED';
    console.error(`[export] failed code=${code}`);
    return sendExportFailure(res, error, 'EXPORT_FAILED');
  }
});

app.get('/api/projects/:id/report-preview', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const projectId = String(req.params.id || '').trim();
    const run = latestProjectRun(projectId);
    if (!run.project) {
      return res.status(404).json({
        ok: false,
        stage: 'report',
        code: 'PROJECT_NOT_FOUND',
        error: '项目不存在'
      });
    }
    if (!run.job || !run.result) {
      return res.status(409).json({
        ok: false,
        stage: 'report',
        code: 'REPORT_NO_RESULT',
        error: '最新任务还没有可用结果，无法生成报告预览'
      });
    }
    const model = report.buildReportModel({
      project: run.project,
      job: run.job,
      result: run.result,
      generatedAt: new Date()
    });
    const counts = {
      documents: model.documents.length,
      gaps: model.gaps.length,
      topics: model.topics.length,
      feasibility: model.feasibility.items.filter((item) => !item.missing).length,
      references: model.references.length
    };
    return res.json({
      ok: true,
      project: { id: run.project.id, name: run.project.name },
      generatedAt: model.generatedAt,
      chapters: model.chapters,
      counts
    });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'report');
    const code = (error && error.code) || 'REPORT_PREVIEW_FAILED';
    console.error(`[report] preview failed code=${code}`);
    return res.status(500).json({
      ok: false,
      stage: 'report',
      code: 'REPORT_PREVIEW_FAILED',
      error: '报告预览生成失败，请稍后重试'
    });
  }
});

app.patch('/api/projects/:id/feasibility/:topicId', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const projectId = String(req.params.id || '').trim();
    const topicId = String(req.params.topicId || '').trim();
    const project = m3Store.getProject(projectId);
    if (!project) {
      return res.status(404).json({
        ok: false,
        stage: 'feasibility',
        code: 'PROJECT_NOT_FOUND',
        error: '项目不存在'
      });
    }
    if (!topicId || topicId.length > 120) {
      return res.status(400).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_TOPIC_INVALID',
        error: '选题标识不合法'
      });
    }
    const projectJobs = jobs.listJobsByProject(projectId);
    const job = projectJobs.length ? projectJobs[0] : null;
    if (!job) {
      return res.status(409).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_NO_RESULT',
        error: '项目还没有可编辑的可行性结果'
      });
    }
    const current = m3Store.getJobResult(projectId, job.id);
    if (!current || !Array.isArray(current.feasibility) || current.feasibility.length === 0) {
      return res.status(409).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_NO_RESULT',
        error: '最新任务没有可行性评估结果，请重新分析'
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let fitScore = body.fitScore;
    if (fitScore === undefined || fitScore === '') fitScore = null;
    if (!(fitScore === null || (Number.isInteger(fitScore) && fitScore >= 1 && fitScore <= 5))) {
      return res.status(400).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_FIT_INVALID',
        error: '匹配度分数必须是 1–5 的整数或 null'
      });
    }
    if (
      body.fitReason !== undefined &&
      body.fitReason !== null &&
      typeof body.fitReason !== 'string'
    ) {
      return res.status(400).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_FIT_INVALID',
        error: '匹配度理由必须是字符串'
      });
    }

    m3Store.setFanFit(projectId, job.id, topicId, fitScore, body.fitReason);
    const updated = m3Store.getJobResult(projectId, job.id);
    const entry = updated && Array.isArray(updated.feasibility)
      ? updated.feasibility.find((item) => (
        String(item && item.topicId !== undefined && item.topicId !== null ? item.topicId : '').trim() === topicId
      ))
      : null;
    if (!entry) {
      return res.status(404).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_TOPIC_NOT_FOUND',
        error: '该任务没有对应的可行性条目'
      });
    }
    return res.json({
      ok: true,
      topicId,
      jobId: job.id,
      feasibility: entry
    });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'feasibility');
    const code = (error && error.code) || 'FEASIBILITY_UPDATE_FAILED';
    console.error(`[feasibility] update failed code=${code}`);
    const fitCodes = ['FIT_SCORE_INVALID', 'FIT_REASON_INVALID', 'FIT_REASON_TOO_LONG', 'FIT_TARGET_INVALID'];
    if (fitCodes.includes(code)) {
      return res.status(400).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_FIT_INVALID',
        error: code === 'FIT_SCORE_INVALID'
          ? '匹配度分数必须是 1–5 的整数或 null'
          : code === 'FIT_REASON_TOO_LONG'
            ? `匹配度理由不能超过 ${m3Store.MAX_FIT_REASON_CHARS} 字`
            : '匹配度理由不合法'
      });
    }
    if (code === 'PROJECT_NOT_FOUND') {
      return res.status(404).json({
        ok: false,
        stage: 'feasibility',
        code: 'PROJECT_NOT_FOUND',
        error: '项目不存在'
      });
    }
    if (code === 'FEASIBILITY_TOPIC_NOT_FOUND') {
      return res.status(404).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_TOPIC_NOT_FOUND',
        error: '该任务没有对应的可行性条目'
      });
    }
    if (code === 'JOB_RESULT_NOT_FOUND') {
      return res.status(409).json({
        ok: false,
        stage: 'feasibility',
        code: 'FEASIBILITY_NO_RESULT',
        error: '最新任务没有可行性评估结果，请重新分析'
      });
    }
    return res.status(500).json({
      ok: false,
      stage: 'feasibility',
      code: 'FEASIBILITY_UPDATE_FAILED',
      error: '匹配度更新失败，请稍后重试'
    });
  }
});

app.get('/api/exports/:projectId/:fileName', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const filePath = resolveExportFile(req.params.projectId, req.params.fileName);
    const name = path.basename(filePath);
    const extension = path.extname(name).toLowerCase();
    const contentType = extension === '.pdf'
      ? 'application/pdf'
      : extension === '.docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', attachmentDisposition(name));
    res.setHeader('Cache-Control', 'private, no-store');
    return res.sendFile(filePath, (error) => {
      if (!error) return;
      if (res.headersSent) {
        try { res.end(); } catch (_) { /* ignore */ }
        return;
      }
      console.error('[exports] download send failed');
      res.status(404).json({
        ok: false,
        stage: 'exports',
        code: 'EXPORT_NOT_FOUND',
        error: '导出文件不存在或不可访问'
      });
    });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'exports');
    const code = (error && error.code) || 'EXPORT_NOT_FOUND';
    console.error(`[exports] download failed code=${code}`);
    return res.status(404).json({
      ok: false,
      stage: 'exports',
      code: 'EXPORT_NOT_FOUND',
      error: '导出文件不存在或不可访问'
    });
  }
});

app.post('/api/jobs', (req, res) => {
  try {
    ensureStorage();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const job = jobs.createJob({
      projectId: body.projectId,
      stage: body.stage,
      status: body.status,
      progress: body.progress
    });
    return res.status(201).json({ ok: true, job });
  } catch (error) {
    return res.status(400).json({
      ok: false,
      stage: 'jobs',
      code: (error && error.code) || 'JOB_CREATE_FAILED',
      error: safeErrorMessage(error)
    });
  }
});

app.get('/api/jobs/:id', (req, res) => {
  try {
    ensureStorage();
    const job = jobs.getJob(req.params.id);
    if (!job) {
      return res.status(404).json({
        ok: false,
        stage: 'jobs',
        code: 'JOB_NOT_FOUND',
        error: 'job 不存在'
      });
    }
    return res.json({ ok: true, job });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      stage: 'jobs',
      code: (error && error.code) || 'JOB_READ_FAILED',
      error: safeErrorMessage(error)
    });
  }
});

app.post('/api/parse-pages', receiveFiles, async (req, res) => {
  const files = req.files || [];
  if (files.length === 0) {
    return res.status(400).json({
      ok: false,
      error: '没有收到文件（multipart 字段名应为 files）'
    });
  }

  try {
    const results = [];
    for (const file of files) {
      const parsed = await parsePdfBuffer(file.buffer);
      results.push({
        name: decodeName(file.originalname),
        size: file.size,
        pages: parsed.pages,
        pageCount: parsed.pageCount,
        textLength: parsed.textLength,
        chineseChars: parsed.chineseChars,
        latinChars: parsed.latinChars,
        sample: parsed.sample,
        isScanned: parsed.isScanned,
        isEncrypted: parsed.isEncrypted,
        error: parsed.error
      });
    }
    return res.json({ ok: true, files: results });
  } catch (error) {
    console.error('[parse-pages]', error);
    return res.status(500).json({
      ok: false,
      error: `PDF 解析过程异常：${(error && error.message) || String(error)}`
    });
  }
});

app.post('/api/m1/analyze', receiveM1Files, async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const timings = { parse: 0, extract: 0, gaps: 0, topics: 0 };
  const startedAt = Date.now();
  let job = null;

  try {
    ensureStorage();
    const auth = requireActivation(req);
    if (auth.remaining <= 0) {
      const exhausted = new Error('激活码剩余次数已用尽');
      exhausted.code = 'AUTH_EXHAUSTED';
      exhausted.stage = 'activation';
      throw exhausted;
    }
    if (files.length === 0) {
      throw m1Error('没有收到文件（multipart 字段名应为 files）', 'NO_FILES', 'upload');
    }
    if (files.length > MAX_M1_FILES) {
      throw m1Error('一次最多上传 10 个 PDF', 'TOO_MANY_FILES', 'upload');
    }

    const totalSize = files.reduce((sum, file) => sum + (file.buffer ? file.buffer.length : 0), 0);
    if (totalSize > MAX_TOTAL_SIZE) {
      throw m1Error('上传文件总大小不能超过 500 MB', 'TOTAL_TOO_LARGE', 'upload');
    }

    const seenNames = new Set();
    for (const file of files) {
      const name = decodeName(file.originalname);
      const key = name.normalize('NFKC').trim().toLowerCase();
      if (seenNames.has(key)) {
        throw m1Error(`文件名重复：${name}。为保证证据可追溯，请重命名后重试。`, 'DUPLICATE_FILENAME', 'upload');
      }
      seenNames.add(key);
      if (!isPdfBuffer(file.buffer)) {
        throw m1Error(`不是有效的 PDF 文件：${name}`, 'FILE_INVALID', 'upload');
      }
    }

    try {
      job = jobs.createJob({
        stage: 'parse',
        status: 'running',
        progress: 0.02
      });
    } catch (error) {
      throw m1Error(`无法创建任务记录：${safeErrorMessage(error)}`, 'JOB_CREATE_FAILED', 'jobs');
    }

    const parseStart = Date.now();
    const internalDocuments = [];
    let totalPages = 0;

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const name = decodeName(file.originalname);
      const parsed = await parsePdfBuffer(file.buffer);
      totalPages += parsed.pageCount || 0;
      if (totalPages > MAX_M1_PAGES) {
        throw m1Error(
          `总页数超过上限：已解析 ${totalPages} 页，M1 单次最多 ${MAX_M1_PAGES} 页。`,
          'PAGES_TOO_MANY',
          'parse'
        );
      }

      const document = {
        id: `doc-${index + 1}`,
        name,
        size: file.size,
        pageCount: parsed.pageCount || 0,
        textLength: parsed.textLength || 0,
        chineseChars: parsed.chineseChars || 0,
        latinChars: parsed.latinChars || 0,
        sample: parsed.sample || '',
        isScanned: Boolean(parsed.isScanned),
        isEncrypted: Boolean(parsed.isEncrypted),
        pages: parsed.pages || [],
        parseError: parsed.error || null,
        extractionError: null,
        extractionErrorCode: null,
        excludedReason: null
      };
      if (document.parseError) {
        // Keep the failed document visible in the response.
      } else if (document.isScanned || document.textLength === 0) {
        document.excludedReason = '扫描件或可提取文本不足，未进入抽取';
      }
      internalDocuments.push(document);

      updateJobSafe(job, {
        stage: 'parse',
        progress: Math.min(0.3, 0.02 + 0.28 * ((index + 1) / files.length))
      });
    }
    timings.parse = Date.now() - parseStart;

    const analyzable = internalDocuments.filter((document) => (
      !document.parseError && !document.excludedReason && document.pages.length > 0
    ));
    if (analyzable.length === 0) {
      throw m1Error(
        '没有可分析的文献：全部为损坏、加密、扫描件或无可提取文本。',
        'NO_ANALYZABLE_DOCUMENTS',
        'parse'
      );
    }

    updateJobSafe(job, { stage: 'extract', progress: 0.32 });
    const extractStart = Date.now();
    const cards = await pipeline.extractCards(analyzable);
    timings.extract = Date.now() - extractStart;

    updateJobSafe(job, { stage: 'gaps', progress: 0.62 });
    const gapsStart = Date.now();
    const gapResult = await pipeline.findGaps(analyzable, cards);
    timings.gaps = Date.now() - gapsStart;

    if (gapResult.gaps.length === 0) {
      throw m1Error(
        `没有满足证据规则的正式缺口（E3 待核实 ${gapResult.e3.length} 条）；未伪造正式缺口。`,
        'NO_FORMAL_GAPS',
        'gaps'
      );
    }

    updateJobSafe(job, { stage: 'topics', progress: 0.85 });
    const topicsStart = Date.now();
    const topics = await pipeline.generateTopics(gapResult.gaps);
    timings.topics = Date.now() - topicsStart;

    const documentSummaries = internalDocuments.map(publicDocument);
    const warnings = [];
    if (gapResult.warnings && gapResult.warnings.length) warnings.push(...gapResult.warnings);
    const parseFailures = documentSummaries.filter((document) => document.parseError);
    if (parseFailures.length) {
      warnings.push(`${parseFailures.length} 篇 PDF 解析失败，已在文献列表中标注。`);
    }
    const excluded = documentSummaries.filter((document) => document.excludedReason);
    if (excluded.length) {
      warnings.push(`${excluded.length} 篇文献被排除（扫描件/文本不足），未进入抽取。`);
    }
    const extractionFailures = documentSummaries.filter((document) => document.extractionError);
    if (extractionFailures.length) {
      warnings.push(`${extractionFailures.length} 篇文献结构化抽取失败，未进入缺口分析。`);
    }

    const evidenceVerified = gapResult.gaps.reduce(
      (sum, gap) => sum + (gap.evidence ? gap.evidence.length : 0),
      0
    );
    const stats = {
      documentsUploaded: files.length,
      documentsParsed: documentSummaries.filter((document) => !document.parseError).length,
      documentsAnalyzed: analyzable.length,
      documentsFailed: documentSummaries.filter((document) => document.parseError).length,
      documentsExcluded: excluded.length,
      pages: totalPages,
      textLength: documentSummaries.reduce((sum, document) => sum + document.textLength, 0),
      cards: cards.length,
      candidates: gapResult.stats.candidates,
      gaps: gapResult.gaps.length,
      e3: gapResult.e3.length,
      topics: topics.length,
      evidenceVerified,
      evidenceRejected: gapResult.stats.rejectedEvidence,
      stageMs: timings,
      durationMs: Date.now() - startedAt
    };

    updateJobSafe(job, {
      stage: 'done',
      status: 'succeeded',
      progress: 1
    });

    return res.json({
      ok: true,
      jobId: job ? job.id : null,
      stats,
      documents: documentSummaries,
      cards,
      gaps: gapResult.gaps,
      e3: gapResult.e3,
      topics,
      warnings
    });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'activation');
    const stage = (error && error.stage) || 'pipeline';
    const code = (error && error.code) || 'M1_ERROR';
    const message = safeErrorMessage(error);
    failJob(job, stage, code, message);
    console.error(`[m1] failed stage=${stage} code=${code}`);
    return res.status(statusForM1Error(error)).json({
      ok: false,
      stage,
      code,
      error: message,
      jobId: job ? job.id : null
    });
  }
});

app.post('/api/m3/analyze', receiveM3Files, (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  try {
    for (const file of files) {
      file.originalname = decodeName(file.originalname);
    }
    ensureStorage();
    const code = requestActivationCode(req);
    const auth = activation.activate(code);
    if (auth.remaining <= 0) {
      const exhausted = new Error('激活码剩余次数已用尽');
      exhausted.code = 'AUTH_EXHAUSTED';
      exhausted.stage = 'activation';
      throw exhausted;
    }

    m3.validateFiles(files);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const stepModeValue = body.stepMode === undefined || body.stepMode === null
      ? ''
      : String(body.stepMode).trim().toLowerCase();
    const stepMode = stepModeValue === '1' || stepModeValue === 'true' || stepModeValue === 'on';
    let deferred = null;
    const created = m3.createUploadJob(files, {
      name: body.projectName,
      stepMode,
      schedule: (jobId, projectId, jobFiles, mode) => {
        deferred = { jobId, projectId, files: jobFiles, mode };
      }
    });

    try {
      activation.consume(code, created.jobId);
    } catch (error) {
      const rawCode = (error && error.code) || 'AUTH_EXHAUSTED';
      const failureCode = rawCode === 'AUTH_INVALID' || rawCode === 'AUTH_EXHAUSTED'
        ? rawCode
        : 'ACTIVATION_CONSUME_FAILED';
      m3.discardPendingUpload(created.jobId);
      updateJobSafe({ id: created.jobId }, {
        stage: 'activation',
        status: 'failed',
        error: `${failureCode}: 激活码扣次失败，未开始分析`
      });
      try { m3Store.updateProject(created.projectId, { status: 'failed' }); } catch (_) { /* ignore */ }
      console.error(`[m3] activation consume failed job=${created.jobId} code=${failureCode}`);
      return res.status(403).json({
        ok: false,
        stage: 'activation',
        code: failureCode,
        error: '激活码扣次失败，未开始分析',
        jobId: created.jobId
      });
    }

    if (deferred) {
      m3.scheduleJob(deferred.jobId, deferred.projectId, deferred.files, deferred.mode);
    }
    return res.status(202).json({
      ok: true,
      jobId: created.jobId,
      projectId: created.projectId,
      status: 'queued'
    });
  } catch (error) {
    const code = (error && error.code) || 'M3_UPLOAD_FAILED';
    if (code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED') {
      return sendActivationError(res, error, 'activation');
    }
    console.error(`[m3] upload failed code=${code}`);
    return res.status(statusForM3Error(error)).json({
      ok: false,
      stage: (error && error.stage) || 'upload',
      code,
      error: safeErrorMessage(error)
    });
  }
});

app.get('/api/m3/jobs/:id', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const payload = m3.getJobPayload(req.params.id);
    if (!payload) {
      return res.status(404).json({
        ok: false,
        stage: 'jobs',
        code: 'JOB_NOT_FOUND',
        error: 'M3 job 不存在'
      });
    }
    const project = payload.project
      ? {
          id: payload.project.id,
          name: payload.project.name,
          status: payload.project.status,
          createdAt: payload.project.createdAt,
          updatedAt: payload.project.updatedAt
        }
      : null;
    return res.json({
      ok: true,
      job: payload.job,
      result: payload.result,
      warnings: payload.warnings,
      failedDocuments: payload.failedDocuments,
      project
    });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'jobs');
    console.error(`[m3] job read failed code=${(error && error.code) || 'M3_JOB_READ_FAILED'}`);
    return res.status(500).json({
      ok: false,
      stage: 'jobs',
      code: (error && error.code) || 'M3_JOB_READ_FAILED',
      error: safeErrorMessage(error)
    });
  }
});

app.post('/api/m3/jobs/:id/continue', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const result = m3.requestContinue(req.params.id);
    return res.status(202).json({ ok: true, ...result });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'jobs');
    return sendM3JobControlError(res, error, 'continue');
  }
});

app.post('/api/m3/jobs/:id/pause', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const result = m3.requestPause(req.params.id);
    return res.status(202).json({ ok: true, ...result });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'jobs');
    return sendM3JobControlError(res, error, 'pause');
  }
});

app.post('/api/m3/jobs/:id/cancel', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const result = m3.requestCancel(req.params.id);
    return res.status(202).json({ ok: true, ...result });
  } catch (error) {
    if (isAuthError(error)) return sendActivationError(res, error, 'jobs');
    return sendM3JobControlError(res, error, 'cancel');
  }
});

app.post('/api/m3/jobs/:id/retry', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const payload = m3.getJobPayload(req.params.id);
    if (!payload) {
      return res.status(404).json({
        ok: false,
        stage: 'jobs',
        code: 'JOB_NOT_FOUND',
        error: 'M3 job 不存在'
      });
    }
    if (!payload.job.retryable) {
      const active = payload.job.status === 'queued' ||
        payload.job.status === 'running' ||
        payload.job.status === 'paused';
      return res.status(409).json({
        ok: false,
        stage: 'jobs',
        code: active ? 'JOB_ACTIVE' : 'NOT_RETRYABLE',
        error: active
          ? '任务仍在运行或暂停中，不能重试'
          : '任务没有可重试的失败篇目或可复用页面；如需重新分析，请重新上传原始 PDF。'
      });
    }
    const retried = m3.createRetryJob(payload.job);
    return res.status(202).json({
      ok: true,
      jobId: retried.jobId,
      projectId: retried.projectId,
      status: 'queued'
    });
  } catch (error) {
    const code = (error && error.code) || 'M3_RETRY_FAILED';
    if (code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED') {
      return sendActivationError(res, error, 'activation');
    }
    console.error(`[m3] retry failed code=${code}`);
    return res.status(statusForM3Error(error)).json({
      ok: false,
      stage: 'jobs',
      code,
      error: code === 'JOB_CONFLICT'
        ? '项目已有排队或运行中的任务（含暂停中），请等待当前任务结束后再重试'
        : safeErrorMessage(error)
    });
  }
});

app.get('/api/documents/:id/file', (req, res) => {
  try {
    ensureStorage();
    requireActivation(req);
    const file = m3.getDocumentFile(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', inlinePdfDisposition(file.name));
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    return res.sendFile(file.absolutePath);
  } catch (error) {
    const code = (error && error.code) || 'DOCUMENT_FILE_NOT_FOUND';
    if (code === 'AUTH_INVALID' || code === 'AUTH_EXHAUSTED') {
      return sendActivationError(res, error, 'documents');
    }
    console.error(`[documents] file failed code=${code}`);
    return res.status(404).json({
      ok: false,
      stage: 'documents',
      code: 'DOCUMENT_FILE_NOT_FOUND',
      error: '原文文件不存在或不可访问'
    });
  }
});

app.get('/app', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'app.html'));
});

app.get('/m1', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'm1.html'));
});

app.get('/', (req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>选题工作台 MVP · M0/M1</title>
  <style>
    body { margin: 0; background: #f7f4ed; color: #1e2a36;
      font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; line-height: 1.7; }
    main { max-width: 760px; margin: 64px auto; padding: 0 24px; }
    .card { background: #fffdf8; border: 1px solid #ddd6c8; border-radius: 14px; padding: 28px 32px;
      box-shadow: 0 10px 30px rgba(31, 58, 95, .08); }
    h1 { color: #1f3a5f; font-size: 26px; margin: 0 0 6px; }
    h2 { color: #1f3a5f; font-size: 16px; margin: 24px 0 8px; }
    .tag { display: inline-block; background: #e3f0ef; color: #2a7f7f; border-radius: 999px;
      padding: 2px 10px; font-size: 12px; font-weight: 700; }
    code { background: #f2eee5; border-radius: 5px; padding: 2px 6px; }
    .muted { color: #6b7785; font-size: 13px; }
    .button { display: inline-block; margin-top: 10px; background: #1f3a5f; color: #fff;
      text-decoration: none; border-radius: 8px; padding: 8px 16px; font-weight: 700; }
  </style>
</head>
<body>
  <main>
    <div class="card">
      <span class="tag">M0 基础设施 + M1 核心链</span>
      <h1>选题工作台 MVP 已启动</h1>
      <p>当前服务运行在 <code>http://localhost:${PORT}</code>。M1 已提供真实 LLM 抽取、缺口证据校验和选题生成的最小垂直切片。</p>

      <h2>可用入口</h2>
      <ul>
        <li><a href="/app">打开 M3 六步工作台</a>（前端激活码接入将在下一步完成）</li>
        <li><a href="/m1">打开 M1 核心链页面</a>：上传 1–10 篇 PDF，查看文献卡、E1/E2 缺口、E3 待核实与选题</li>
        <li><code>POST /api/activate</code>、<code>GET /api/projects</code>、<code>GET /api/projects/:id</code>、<code>PATCH /api/projects/:id</code>、<code>DELETE /api/projects/:id</code></li>
        <li><code>GET /api/documents/:id/file?code=...</code>：本机打开原始 PDF</li>
        <li><code>POST /api/m1/analyze</code>、<code>POST /api/m3/analyze</code>、<code>GET /api/m3/jobs/:id</code>、<code>POST /api/m3/jobs/:id/retry</code></li>
        <li><code>POST /api/parse-pages</code>：真实 PDF 页级解析（M0 保留）</li>
        <li><code>GET /api/health</code>、<code>POST /api/jobs</code>、<code>GET /api/jobs/:id</code></li>
      </ul>

      <h2>尚未实现</h2>
      <p class="muted">可行性评估、真实 Word/PDF 导出与完整 A1–A34 验收仍未完成；激活码、历史项目与原始 PDF 打开已提供后端接口。M1 页面固定标注当前边界，不把部分结果冒充完整产品。</p>

      <p class="muted">05 原型的完整 UI 仍运行在 3000 端口；本服务使用 3001，互不覆盖。</p>
    </div>
  </main>
</body>
</html>`);
});

function startServer(options = {}) {
  const db = initDb(options.db || {});
  try {
    const codes = activation.ensureCodes();
    if (codes.created > 0) {
      console.log(`激活码：已在本机生成 ${codes.created} 个码（生产 ${codes.production}、测试 ${codes.test}）`);
    }
  } catch (error) {
    console.warn(`激活码：初始化失败（${(error && error.code) || 'ACTIVATION_INIT_FAILED'}）`);
  }
  try {
    const recovered = m3.recoverInterruptedJobs();
    if (recovered > 0) {
      console.log(`M3：${recovered} 个未完成任务已标记为 interrupted，可调用 retry 重新触发`);
    }
  } catch (error) {
    console.warn(`M3：启动恢复检查失败（${(error && error.code) || 'RECOVERY_FAILED'}）`);
  }
  const port = Number.isInteger(options.port) ? options.port : PORT;
  const server = app.listen(port, () => {
    const address = server.address();
    const actualPort = address && typeof address === 'object' ? address.port : port;
    console.log(`06-MVP 服务已启动：http://localhost:${actualPort}`);
    console.log(`数据库：${db.backend} · ${db.path}`);
    if (!llm.isConfigured()) {
      console.log('LLM：未配置（M1/M3 分析不可用，请填写 06-mvp/.env）');
    } else {
      console.log('LLM：配置已读取（M1/M3 将真实调用）');
    }
  });
  return { server, db, port };
}

if (require.main === module) {
  try {
    startServer();
  } catch (error) {
    console.error(`服务启动失败：${(error && error.message) || String(error)}`);
    process.exitCode = 1;
  }
}

module.exports = {
  app,
  startServer,
  PORT,
  MAX_FILES,
  MAX_FILE_SIZE,
  MAX_M1_FILES,
  MAX_TOTAL_SIZE,
  MAX_M1_PAGES,
  MAX_M3_FILES
};
