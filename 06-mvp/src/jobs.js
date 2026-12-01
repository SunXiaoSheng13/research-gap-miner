'use strict';

/**
 * Minimal M1 job skeleton.
 *
 * Jobs are written to the existing `jobs` table (SQLite) or `jobs` collection
 * (JSON fallback). There is no queue and no background worker: the synchronous
 * /api/m1/analyze request creates one job and updates its stage/progress as it
 * moves through the pipeline.
 */

const fs = require('fs');
const crypto = require('crypto');
const { getDb } = require('./db');

const JOB_STATUSES = new Set(['queued', 'running', 'paused', 'succeeded', 'failed', 'interrupted', 'canceled']);
const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'interrupted', 'canceled']);

function nowIso() {
  return new Date().toISOString();
}

function createId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `job-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function asText(value, maxLength = 200) {
  if (value === undefined || value === null) return null;
  return String(value).trim().slice(0, maxLength) || null;
}

function normalizeProgress(value) {
  if (value === undefined || value === null || value === '') return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) {
    const error = new Error('progress 必须是 0–1 之间的数字');
    error.code = 'JOB_INVALID_PROGRESS';
    throw error;
  }
  return Math.max(0, Math.min(1, number));
}

function normalizeStatus(value) {
  const status = asText(value, 30) || 'queued';
  if (!JOB_STATUSES.has(status)) {
    const error = new Error(`status 必须是 ${Array.from(JOB_STATUSES).join(' / ')} 之一`);
    error.code = 'JOB_INVALID_STATUS';
    throw error;
  }
  return status;
}

function persistJson(storage) {
  const tempPath = `${storage.path}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(storage.data, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, storage.path);
}

function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id || null,
    stage: row.stage || null,
    status: row.status,
    progress: Number(row.progress) || 0,
    error: row.error || null,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    createdAt: row.created_at || null
  };
}

function insertJob(storage, row) {
  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      INSERT INTO jobs (
        id, project_id, stage, status, progress, error,
        started_at, finished_at, created_at, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.id,
      row.project_id,
      row.stage,
      row.status,
      row.progress,
      row.error,
      row.started_at,
      row.finished_at,
      row.created_at,
      row.idempotency_key
    );
    return;
  }

  storage.data.tables.jobs.push(row);
  persistJson(storage);
}

/**
 * Create a job record.
 *
 * @param {{projectId?:string,stage?:string,status?:string,progress?:number}} input
 * @returns {object} public job
 */
function createJob(input = {}) {
  const storage = getDb();
  const status = normalizeStatus(input.status);
  const timestamp = nowIso();
  const row = {
    id: createId(),
    project_id: asText(input.projectId, 200),
    stage: asText(input.stage, 100) || 'manual',
    status,
    progress: normalizeProgress(input.progress),
    error: null,
    started_at: status === 'running' ? timestamp : null,
    finished_at: TERMINAL_STATUSES.has(status) ? timestamp : null,
    created_at: timestamp,
    idempotency_key: null
  };
  insertJob(storage, row);
  return toPublic(row);
}

function findRawJob(storage, id) {
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare('SELECT * FROM jobs WHERE id = ?').get(id) || null;
  }
  return storage.data.tables.jobs.find((row) => row.id === id) || null;
}

/**
 * @param {string} id
 * @returns {object|null}
 */
function getJob(id) {
  const storage = getDb();
  const row = findRawJob(storage, String(id || '').trim());
  return toPublic(row);
}

/**
 * Update mutable job fields. Unknown fields are ignored.
 *
 * @param {string} id
 * @param {{stage?:string,status?:string,progress?:number,error?:string,
 *          startedAt?:string,finishedAt?:string}} patch
 * @returns {object}
 */
function updateJob(id, patch = {}) {
  const storage = getDb();
  const jobId = String(id || '').trim();
  const row = findRawJob(storage, jobId);
  if (!row) {
    const error = new Error('job 不存在');
    error.code = 'JOB_NOT_FOUND';
    throw error;
  }

  const next = { ...row };
  if (patch.stage !== undefined) next.stage = asText(patch.stage, 100) || row.stage;
  if (patch.status !== undefined) next.status = normalizeStatus(patch.status);
  if (patch.progress !== undefined) next.progress = normalizeProgress(patch.progress);
  if (patch.error !== undefined) next.error = asText(patch.error, 2000);
  if (patch.startedAt !== undefined) next.started_at = asText(patch.startedAt, 50);
  if (patch.finishedAt !== undefined) next.finished_at = asText(patch.finishedAt, 50);

  if (next.status === 'running') {
    if (!next.started_at) next.started_at = nowIso();
    next.finished_at = null;
  }
  if (TERMINAL_STATUSES.has(next.status) && !next.finished_at) {
    next.finished_at = nowIso();
  }

  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      UPDATE jobs
      SET project_id = ?, stage = ?, status = ?, progress = ?, error = ?,
          started_at = ?, finished_at = ?
      WHERE id = ?
    `).run(
      next.project_id,
      next.stage,
      next.status,
      next.progress,
      next.error,
      next.started_at,
      next.finished_at,
      jobId
    );
  } else {
    const index = storage.data.tables.jobs.findIndex((item) => item.id === jobId);
    storage.data.tables.jobs[index] = next;
    persistJson(storage);
  }

  return toPublic(next);
}

/**
 * List jobs matching one of the supplied statuses. Small local ledgers only.
 * @param {string[]} statuses
 * @returns {Array<object>}
 */
function listJobsByStatus(statuses) {
  const wanted = new Set(Array.isArray(statuses) ? statuses : []);
  const storage = getDb();
  let rows;
  if (storage.backend === 'sqlite') {
    rows = storage.raw.prepare('SELECT * FROM jobs ORDER BY created_at ASC').all();
  } else {
    rows = storage.data.tables.jobs.slice();
  }
  return rows.filter((row) => wanted.has(row.status)).map(toPublic);
}

/**
 * Jobs of one project, newest first. Used by project list/detail and delete.
 * @param {string} projectId
 * @returns {Array<object>}
 */
function listJobsByProject(projectId) {
  const id = String(projectId === undefined || projectId === null ? '' : projectId).trim();
  if (!id) return [];
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw
      .prepare('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC')
      .all(id)
      .map(toPublic);
  }
  return storage.data.tables.jobs
    .map((row, index) => ({ row, index }))
    .filter((entry) => entry.row.project_id === id)
    .sort((a, b) => (
      String(b.row.created_at || '').localeCompare(String(a.row.created_at || '')) ||
      b.index - a.index
    ))
    .map((entry) => toPublic(entry.row));
}

module.exports = {
  JOB_STATUSES,
  TERMINAL_STATUSES,
  createJob,
  getJob,
  updateJob,
  listJobsByStatus,
  listJobsByProject
};
