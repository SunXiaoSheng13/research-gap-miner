'use strict';

/**
 * Project history: naming, list, detail, rename and delete.
 *
 * Project names follow D-18: trim, 1–50 characters, no `\\/:*?"<>|`.
 * The default name intentionally contains `HH:mm`, so it is constructed here
 * and exempt from the user-input forbidden-character check.
 * Delete keeps the activation consumption ledger (code_usage) for audit.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDb } = require('./db');
const store = require('./m3-store');
const jobs = require('./jobs');

const MAX_NAME_LENGTH = 50;
const FORBIDDEN_NAME_RE = /[\/\\:*?"<>|]/;
const PROJECT_ID_RE = /^[A-Za-z0-9_-]+$/;

function nowIso() {
  return new Date().toISOString();
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function defaultProjectName(date = new Date()) {
  return `选题分析 ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function projectError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.stage = 'projects';
  return error;
}

function nameLength(name) {
  return Array.from(name).length;
}

function normalizeProjectName(value) {
  const name = String(value === undefined || value === null ? '' : value).trim();
  if (!name) {
    throw projectError('PROJECT_NAME_INVALID', '项目名不能为空（1–50 字）');
  }
  if (nameLength(name) > MAX_NAME_LENGTH) {
    throw projectError('PROJECT_NAME_INVALID', `项目名不能超过 ${MAX_NAME_LENGTH} 字`);
  }
  if (FORBIDDEN_NAME_RE.test(name)) {
    throw projectError('PROJECT_NAME_INVALID', '项目名不能包含 \\ / : * ? " < > |');
  }
  return name;
}

function uniqueName(base, excludeId) {
  const names = new Set(
    store.listProjectRows()
      .filter((row) => row.id !== excludeId)
      .map((row) => row.name)
  );
  if (!names.has(base)) return base;

  let index = 2;
  while (index < 10000) {
    const suffix = ` (${index})`;
    const allowed = MAX_NAME_LENGTH - nameLength(suffix);
    const truncated = Array.from(base).slice(0, Math.max(1, allowed)).join('').trim();
    const candidate = `${truncated || '选题'}${suffix}`;
    if (!names.has(candidate)) return candidate;
    index += 1;
  }
  throw projectError('PROJECT_NAME_INVALID', '同名项目过多，请更换项目名');
}

function resolveNewProjectName(value, excludeId) {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  const base = raw ? normalizeProjectName(raw) : defaultProjectName();
  return uniqueName(base, excludeId);
}

function resolveRenameName(projectId, value) {
  return uniqueName(normalizeProjectName(value), projectId);
}

function projectSummary(row) {
  const projectJobs = jobs.listJobsByProject(row.id);
  const latest = projectJobs.length ? projectJobs[0] : null;
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    documentCount: store.countProjectDocuments(row.id),
    latestJobId: latest ? latest.id : null,
    latestJobStatus: latest ? latest.status : null,
    resultAvailable: latest ? Boolean(store.getJobResult(row.id, latest.id)) : false
  };
}

function listProjects() {
  return store.listProjectRows().map(projectSummary);
}

/**
 * Project + latest job payload + stored result. Reuses m3.getJobPayload.
 */
function getProjectDetail(projectId) {
  const row = store.getProject(projectId);
  if (!row) return null;
  const project = projectSummary(row);
  const projectJobs = jobs.listJobsByProject(projectId);
  const latest = projectJobs.length ? projectJobs[0] : null;
  if (!latest) {
    return {
      project,
      job: null,
      result: null,
      warnings: [],
      failedDocuments: []
    };
  }
  // Lazy require avoids a module cycle: m3 requires projects for naming only.
  const m3 = require('./m3');
  const payload = m3.getJobPayload(latest.id);
  return {
    project,
    job: payload ? payload.job : null,
    result: payload ? payload.result : null,
    warnings: payload && Array.isArray(payload.warnings) ? payload.warnings : [],
    failedDocuments: payload && Array.isArray(payload.failedDocuments) ? payload.failedDocuments : []
  };
}

function renameProject(projectId, name) {
  const row = store.getProject(projectId);
  if (!row) {
    throw projectError('PROJECT_NOT_FOUND', '项目不存在');
  }
  const raw = String(name === undefined || name === null ? '' : name).trim();
  if (raw === row.name) {
    return projectSummary(row);
  }
  const finalName = resolveRenameName(projectId, name);
  if (finalName !== row.name) {
    store.updateProject(projectId, { name: finalName });
  }
  return projectSummary(store.getProject(projectId));
}

function projectChildPath(root, projectId) {
  if (!PROJECT_ID_RE.test(String(projectId || ''))) {
    throw projectError('DELETE_IO', '项目标识不合法，已拒绝删除');
  }
  const rootPath = path.resolve(root);
  const target = path.resolve(rootPath, projectId);
  const relative = path.relative(rootPath, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw projectError('DELETE_IO', '项目路径不合法，已拒绝删除');
  }
  return target;
}

function restoreMoved(moved) {
  const warnings = [];
  for (let index = moved.length - 1; index >= 0; index -= 1) {
    const item = moved[index];
    try {
      if (fs.existsSync(item.temp)) fs.renameSync(item.temp, item.original);
    } catch (_) {
      warnings.push('部分原始文件未能恢复，请检查本机 data 目录。');
    }
  }
  return warnings;
}

/**
 * Delete a project after exact-name confirmation.
 * DB rows are removed by store.deleteProjectCascade; uploads/exports folders are
 * first renamed aside so a DB failure can restore them. code_usage is kept.
 */
function deleteProject(projectId, confirmName) {
  const row = store.getProject(projectId);
  if (!row) {
    throw projectError('PROJECT_NOT_FOUND', '项目不存在');
  }
  if (String(confirmName === undefined || confirmName === null ? '' : confirmName) !== row.name) {
    throw projectError('CONFIRM_MISMATCH', '删除确认失败：请输入与项目名完全一致的文字');
  }
  const projectJobs = jobs.listJobsByProject(projectId);
  if (projectJobs.some((job) => (
    job.status === 'queued' || job.status === 'running' || job.status === 'paused'
  ))) {
    throw projectError(
      'PROJECT_ACTIVE',
      '项目仍有排队、运行中或已暂停的任务，需先取消或完成后再删除'
    );
  }

  const dataDir = path.dirname(getDb().path);
  const moved = [];
  const warnings = [];

  try {
    for (const kind of ['uploads', 'exports']) {
      const root = path.join(dataDir, kind);
      const target = projectChildPath(root, projectId);
      if (!fs.existsSync(target)) continue;
      const temp = path.join(
        root,
        `.deleting-${projectId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
      );
      fs.renameSync(target, temp);
      moved.push({ original: target, temp });
    }
  } catch (error) {
    const restoreWarnings = restoreMoved(moved);
    const wrapped = projectError(
      'DELETE_IO',
      restoreWarnings.length
        ? '删除项目失败，且部分文件未能恢复，请检查本机 data 目录'
        : '删除项目失败，已回滚，请稍后重试'
    );
    wrapped.cause = error;
    throw wrapped;
  }

  try {
    store.deleteProjectCascade(projectId);
  } catch (error) {
    const restoreWarnings = restoreMoved(moved);
    const wrapped = projectError(
      'DELETE_IO',
      restoreWarnings.length
        ? '删除项目失败，且部分文件未能恢复，请检查本机 data 目录'
        : '删除项目失败，已回滚，请稍后重试'
    );
    wrapped.cause = error;
    throw wrapped;
  }

  for (const item of moved) {
    try {
      fs.rmSync(item.temp, { recursive: true, force: true });
    } catch (_) {
      warnings.push('项目记录已删除，但部分原始文件清理失败，请稍后检查本机 data 目录。');
    }
  }

  return {
    projectId,
    deleted: true,
    deletedAt: nowIso(),
    warnings
  };
}

module.exports = {
  MAX_NAME_LENGTH,
  defaultProjectName,
  normalizeProjectName,
  resolveNewProjectName,
  resolveRenameName,
  listProjects,
  getProjectDetail,
  renameProject,
  deleteProject,
  projectChildPath
};
