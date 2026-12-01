'use strict';

/**
 * Local activation codes and consumption ledger.
 *
 * - First startup ensures 10 production codes and 1 test code (50 uses each).
 * - Codes are generated with crypto and never hard-coded.
 * - The plaintext list is written only to data/activation-codes.txt on this
 *   machine. It must never be logged, committed or sent to a model.
 * - consume() is atomic and idempotent per job: retries of the same job never
 *   deduct twice.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDb } = require('./db');

const PRODUCTION_CODE_COUNT = 10;
const TEST_CODE_COUNT = 1;
const DEFAULT_TOTAL = 50;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^GAP-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix) {
  const uuid = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function dataDir() {
  return path.dirname(getDb().path);
}

function activationFilePath() {
  return path.join(dataDir(), 'activation-codes.txt');
}

function authError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.stage = 'activation';
  return error;
}

function normalizeCode(value) {
  return String(value === undefined || value === null ? '' : value).trim().toUpperCase();
}

function randomCode() {
  const parts = [];
  for (let group = 0; group < 3; group += 1) {
    let part = '';
    for (let index = 0; index < 4; index += 1) {
      part += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    parts.push(part);
  }
  return `GAP-${parts.join('-')}`;
}

function listCodes(storage) {
  if (storage.backend === 'sqlite') {
    return storage.raw
      .prepare('SELECT * FROM activation_codes ORDER BY test_flag ASC, code ASC')
      .all();
  }
  return storage.data.tables.activation_codes
    .slice()
    .sort((a, b) => (Number(a.test_flag) - Number(b.test_flag)) || String(a.code).localeCompare(String(b.code)));
}

function findCode(storage, code) {
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare('SELECT * FROM activation_codes WHERE code = ?').get(code) || null;
  }
  return storage.data.tables.activation_codes.find((row) => row.code === code) || null;
}

function findUsage(storage, idempotencyKey) {
  if (storage.backend === 'sqlite') {
    return storage.raw
      .prepare('SELECT * FROM code_usage WHERE idempotency_key = ?')
      .get(idempotencyKey) || null;
  }
  return storage.data.tables.code_usage.find((row) => row.idempotency_key === idempotencyKey) || null;
}

function persistJson(storage) {
  const tempPath = `${storage.path}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(storage.data, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, storage.path);
}

function insertCode(storage, row) {
  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      INSERT INTO activation_codes (code, total, used, status, test_flag, last_used_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(row.code, row.total, row.used, row.status, row.test_flag, row.last_used_at);
    return;
  }
  storage.data.tables.activation_codes.push(row);
}

/**
 * Write the local-only code list. Each line: code, remaining/total, test flag.
 * The file sits under the active data directory and is gitignored.
 */
function writeCodesFile(storage) {
  const rows = listCodes(storage);
  const lines = rows.map((row) => {
    const total = Number(row.total) || 0;
    const used = Number(row.used) || 0;
    const remaining = Math.max(0, total - used);
    return `${row.code}\t${remaining}/${total}\t${Number(row.test_flag) ? 'test' : 'production'}`;
  });
  const filePath = activationFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch (_) {
    // Windows may not enforce POSIX modes; best effort only.
  }
  return filePath;
}

/**
 * Refresh the local code file from the current ledger. Best effort: a failed
 * file write must never turn an already-committed consumption into an error.
 * Only a code/status is logged; never a plaintext code.
 */
function refreshCodesFile(storage) {
  try {
    writeCodesFile(storage);
  } catch (error) {
    console.warn(`[activation] 激活码文件刷新失败 code=${(error && error.code) || 'ACTIVATION_FILE_WRITE_FAILED'}`);
  }
}

/**
 * Ensure the local DB has 10 production codes and 1 test code.
 * Existing codes and their used counters are never reset here.
 */
function ensureCodes() {
  const storage = getDb();
  const existing = listCodes(storage);
  const used = new Set(existing.map((row) => row.code));
  let production = existing.filter((row) => !Number(row.test_flag)).length;
  let test = existing.filter((row) => Number(row.test_flag)).length;
  let created = 0;

  function createOne(testFlag) {
    let code = randomCode();
    while (used.has(code)) code = randomCode();
    used.add(code);
    const row = {
      code,
      total: DEFAULT_TOTAL,
      used: 0,
      status: 'active',
      test_flag: testFlag ? 1 : 0,
      last_used_at: null
    };
    insertCode(storage, row);
    created += 1;
  }

  while (production < PRODUCTION_CODE_COUNT) {
    createOne(false);
    production += 1;
  }
  while (test < TEST_CODE_COUNT) {
    createOne(true);
    test += 1;
  }

  if (storage.backend === 'json' && created > 0) persistJson(storage);
  // Rebuild the local list from the DB ledger on every startup so an older
  // file cannot keep showing 50/50 after uses were consumed. This never resets
  // used counters; a file write failure is logged and must not block startup.
  refreshCodesFile(storage);

  return {
    created,
    production,
    test,
    total: production + test
  };
}

/**
 * Validate a code and return its current status.
 * An exhausted but valid code remains readable with remaining=0.
 */
function activate(code) {
  const normalized = normalizeCode(code);
  if (!CODE_PATTERN.test(normalized)) {
    throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
  }
  const row = findCode(getDb(), normalized);
  if (!row || row.status !== 'active') {
    throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
  }
  const total = Number(row.total) || 0;
  const used = Number(row.used) || 0;
  return {
    ok: true,
    remaining: Math.max(0, total - used),
    total,
    used,
    testFlag: Boolean(Number(row.test_flag))
  };
}

function statusFromRow(row, deducted) {
  const total = Number(row.total) || 0;
  const used = Number(row.used) || 0;
  return {
    ok: true,
    deducted: Boolean(deducted),
    remaining: Math.max(0, total - used),
    total,
    used,
    testFlag: Boolean(Number(row.test_flag))
  };
}

function consumeSqlite(storage, code, jobId) {
  const timestamp = nowIso();
  storage.raw.exec('BEGIN IMMEDIATE');
  try {
    const existing = findUsage(storage, jobId);
    if (existing) {
      if (existing.code !== code) {
        throw authError('AUTH_INVALID', '激活码与任务不匹配');
      }
      const row = findCode(storage, code);
      if (!row) throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
      storage.raw.exec('COMMIT');
      refreshCodesFile(storage);
      return statusFromRow(row, false);
    }

    const current = findCode(storage, code);
    if (!current || current.status !== 'active') {
      throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
    }
    if (Number(current.used) >= Number(current.total)) {
      throw authError('AUTH_EXHAUSTED', '激活码剩余次数已用尽');
    }

    const updated = storage.raw.prepare(`
      UPDATE activation_codes
      SET used = used + 1, last_used_at = ?
      WHERE code = ? AND status = 'active' AND used < total
    `).run(timestamp, code);
    if (Number(updated.changes) !== 1) {
      const latest = findCode(storage, code);
      if (!latest || latest.status !== 'active') {
        throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
      }
      throw authError('AUTH_EXHAUSTED', '激活码剩余次数已用尽');
    }

    storage.raw.prepare(`
      INSERT INTO code_usage (id, code, job_id, delta, reason, created_at, idempotency_key)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(createId('usage'), code, jobId, 1, 'analyze', timestamp, jobId);

    const latest = findCode(storage, code);
    storage.raw.exec('COMMIT');
    refreshCodesFile(storage);
    return statusFromRow(latest, true);
  } catch (error) {
    try { storage.raw.exec('ROLLBACK'); } catch (_) { /* ignore rollback error */ }
    // Another local process may have inserted the same idempotency key first.
    if (/UNIQUE|constraint/i.test(String((error && error.message) || ''))) {
      const existing = findUsage(storage, jobId);
      if (existing && existing.code === code) {
        const row = findCode(storage, code);
        if (row) {
          refreshCodesFile(storage);
          return statusFromRow(row, false);
        }
      }
    }
    throw error;
  }
}

function consumeJson(storage, code, jobId) {
  const usageTable = storage.data.tables.code_usage;
  const existing = findUsage(storage, jobId);
  if (existing) {
    if (existing.code !== code) {
      throw authError('AUTH_INVALID', '激活码与任务不匹配');
    }
    const row = findCode(storage, code);
    if (!row) throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
    refreshCodesFile(storage);
    return statusFromRow(row, false);
  }

  const row = findCode(storage, code);
  if (!row || row.status !== 'active') {
    throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
  }
  if (Number(row.used) >= Number(row.total)) {
    throw authError('AUTH_EXHAUSTED', '激活码剩余次数已用尽');
  }

  const previousUsed = row.used;
  const previousLastUsed = row.last_used_at;
  const timestamp = nowIso();
  row.used = Number(row.used) + 1;
  row.last_used_at = timestamp;
  usageTable.push({
    id: createId('usage'),
    code,
    job_id: jobId,
    delta: 1,
    reason: 'analyze',
    created_at: timestamp,
    idempotency_key: jobId
  });
  try {
    persistJson(storage);
  } catch (error) {
    row.used = previousUsed;
    row.last_used_at = previousLastUsed;
    usageTable.pop();
    throw error;
  }
  refreshCodesFile(storage);
  return statusFromRow(row, true);
}

/**
 * Atomically deduct one use for a job. Same (code, jobId) repeats are no-ops.
 */
function consume(code, jobId) {
  const normalized = normalizeCode(code);
  const key = String(jobId === undefined || jobId === null ? '' : jobId).trim();
  if (!CODE_PATTERN.test(normalized)) {
    throw authError('AUTH_INVALID', '激活码无效，请检查后重试');
  }
  if (!key) {
    throw authError('AUTH_INVALID', '缺少任务标识，无法扣次');
  }
  const storage = getDb();
  return storage.backend === 'sqlite'
    ? consumeSqlite(storage, normalized, key)
    : consumeJson(storage, normalized, key);
}

/**
 * Reset only the test code for later Test/A10 scripts.
 * There is intentionally no unauthenticated HTTP route for this.
 */
function resetTestCode() {
  ensureCodes();
  const storage = getDb();
  const rows = listCodes(storage).filter((row) => Number(row.test_flag));
  const row = rows[0];
  if (!row) {
    throw authError('AUTH_TEST_CODE_MISSING', '测试码不存在，无法重置');
  }
  const testCode = row.code;

  if (storage.backend === 'sqlite') {
    storage.raw.exec('BEGIN IMMEDIATE');
    try {
      storage.raw.prepare(`
        UPDATE activation_codes
        SET used = 0, status = 'active', last_used_at = NULL
        WHERE code = ? AND test_flag = 1
      `).run(testCode);
      storage.raw.prepare('DELETE FROM code_usage WHERE code = ?').run(testCode);
      storage.raw.exec('COMMIT');
    } catch (error) {
      try { storage.raw.exec('ROLLBACK'); } catch (_) { /* ignore rollback error */ }
      throw error;
    }
  } else {
    row.used = 0;
    row.status = 'active';
    row.last_used_at = null;
    storage.data.tables.code_usage = storage.data.tables.code_usage
      .filter((usage) => usage.code !== testCode);
    persistJson(storage);
  }

  writeCodesFile(storage);
  return {
    ok: true,
    total: Number(row.total) || DEFAULT_TOTAL,
    used: 0,
    remaining: Number(row.total) || DEFAULT_TOTAL,
    testFlag: true
  };
}

module.exports = {
  PRODUCTION_CODE_COUNT,
  TEST_CODE_COUNT,
  DEFAULT_TOTAL,
  CODE_PATTERN,
  ensureCodes,
  activate,
  consume,
  resetTestCode,
  activationFilePath
};
