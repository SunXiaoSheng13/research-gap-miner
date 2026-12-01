'use strict';

/**
 * M0 local persistence.
 *
 * Preferred backend: Node built-in node:sqlite (DatabaseSync).
 * Fallback: JSON file at data/db.json when node:sqlite is unavailable or
 * cannot be opened in the current runtime.
 *
 * This module only initializes the schema. Business logic belongs to later
 * milestones. Required tables/collections are declared in REQUIRED_TABLES.
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');
const SQLITE_FILE = 'app.db';
const JSON_FILE = 'db.json';

const REQUIRED_TABLES = [
  'projects',
  'documents',
  'pages',
  'document_cards',
  'gaps',
  'evidence',
  'topics',
  'feasibility',
  'jobs',
  'activation_codes',
  'code_usage'
];

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  settings TEXT
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT,
  sha256 TEXT,
  pages INTEGER NOT NULL DEFAULT 0,
  text_len INTEGER NOT NULL DEFAULT 0,
  lang TEXT,
  parse_status TEXT NOT NULL DEFAULT 'uploaded',
  error TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  is_scanned INTEGER NOT NULL DEFAULT 0,
  is_encrypted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  page_no INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  char_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (document_id, page_no)
);

CREATE TABLE IF NOT EXISTS document_cards (
  document_id TEXT PRIMARY KEY,
  research_question TEXT,
  method TEXT,
  data TEXT,
  scenario TEXT,
  conclusion TEXT,
  limitations TEXT,
  future_work TEXT,
  keywords TEXT,
  raw_json TEXT,
  model TEXT,
  version TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS gaps (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  type TEXT,
  evidence_level TEXT,
  score REAL NOT NULL DEFAULT 0,
  score_components TEXT,
  status TEXT NOT NULL DEFAULT 'candidate',
  rank INTEGER,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  gap_id TEXT,
  topic_id TEXT,
  document_id TEXT NOT NULL,
  page_no INTEGER NOT NULL,
  quote TEXT NOT NULL,
  quote_start INTEGER,
  quote_end INTEGER,
  match_type TEXT,
  section TEXT,
  level TEXT,
  status TEXT NOT NULL DEFAULT 'unverified',
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  question TEXT,
  gap_ids TEXT,
  method_path TEXT,
  innovation TEXT,
  comparison_doc TEXT,
  scope TEXT,
  scope_reason TEXT,
  workload TEXT,
  status TEXT NOT NULL DEFAULT 'candidate',
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS feasibility (
  topic_id TEXT PRIMARY KEY,
  data_score INTEGER,
  data_reason TEXT,
  data_uncertain TEXT,
  compute_score INTEGER,
  compute_reason TEXT,
  compute_uncertain TEXT,
  cycle_score INTEGER,
  cycle_reason TEXT,
  cycle_uncertain TEXT,
  risk_score INTEGER,
  risk_reason TEXT,
  risk_uncertain TEXT,
  fit_score INTEGER,
  fit_reason TEXT,
  overall TEXT,
  rubric_version TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  stage TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  progress REAL NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT,
  idempotency_key TEXT
);

CREATE TABLE IF NOT EXISTS activation_codes (
  code TEXT PRIMARY KEY,
  total INTEGER NOT NULL DEFAULT 50,
  used INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  test_flag INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS code_usage (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  job_id TEXT,
  delta INTEGER NOT NULL DEFAULT 1,
  reason TEXT,
  created_at TEXT NOT NULL,
  idempotency_key TEXT UNIQUE
);
`;

let activeDb = null;

function nowIso() {
  return new Date().toISOString();
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function tryLoadSqlite() {
  try {
    const mod = require('node:sqlite');
    if (!mod || typeof mod.DatabaseSync !== 'function') return null;
    return mod.DatabaseSync;
  } catch (error) {
    return null;
  }
}

function tableNamesFromSqlite(rawDb) {
  const rows = rawDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  return rows.map((row) => row.name);
}

function openSqlite(dataDir) {
  const DatabaseSync = tryLoadSqlite();
  if (!DatabaseSync) return null;

  const filePath = path.join(dataDir, SQLITE_FILE);
  let rawDb = null;
  try {
    rawDb = new DatabaseSync(filePath);
    rawDb.exec('PRAGMA busy_timeout = 5000;');
    rawDb.exec(SQLITE_SCHEMA);
  } catch (error) {
    if (rawDb) {
      try { rawDb.close(); } catch (_) { /* ignore close error */ }
    }
    console.warn(`[db] node:sqlite 初始化失败，回退到 JSON：${error.message}`);
    return null;
  }

  const db = {
    backend: 'sqlite',
    path: filePath,
    requiredTables: REQUIRED_TABLES.slice(),
    raw: rawDb,
    listTables() {
      return tableNamesFromSqlite(rawDb);
    },
    ping() {
      try {
        const probe = rawDb.prepare('SELECT 1 AS ok').get();
        const tables = new Set(tableNamesFromSqlite(rawDb));
        const missingTables = REQUIRED_TABLES.filter((name) => !tables.has(name));
        return {
          ok: probe && probe.ok === 1 && missingTables.length === 0,
          backend: 'sqlite',
          path: filePath,
          missingTables
        };
      } catch (error) {
        return {
          ok: false,
          backend: 'sqlite',
          path: filePath,
          error: error.message
        };
      }
    },
    close() {
      rawDb.close();
      if (activeDb === db) activeDb = null;
    }
  };
  return db;
}

function defaultJsonDocument() {
  const tables = {};
  for (const name of REQUIRED_TABLES) tables[name] = [];
  return {
    meta: {
      schemaVersion: 1,
      createdAt: nowIso(),
      updatedAt: nowIso()
    },
    tables
  };
}

function openJson(dataDir) {
  const filePath = path.join(dataDir, JSON_FILE);
  let doc;

  if (fs.existsSync(filePath)) {
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
      doc = JSON.parse(raw);
    } catch (error) {
      const wrapped = new Error(`JSON 数据库无法读取或解析：${filePath}（${error.message}）`);
      wrapped.code = 'DB_JSON_INVALID';
      throw wrapped;
    }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      const wrapped = new Error(`JSON 数据库格式无效：${filePath}`);
      wrapped.code = 'DB_JSON_INVALID';
      throw wrapped;
    }
    if (!doc.tables || typeof doc.tables !== 'object' || Array.isArray(doc.tables)) {
      doc.tables = {};
    }
  } else {
    doc = defaultJsonDocument();
  }

  if (!doc.meta || typeof doc.meta !== 'object' || Array.isArray(doc.meta)) {
    doc.meta = { schemaVersion: 1, createdAt: nowIso() };
  }
  for (const name of REQUIRED_TABLES) {
    if (!Array.isArray(doc.tables[name])) doc.tables[name] = [];
  }
  doc.meta.backend = 'json';
  doc.meta.updatedAt = nowIso();

  const tempPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, filePath);

  const db = {
    backend: 'json',
    path: filePath,
    requiredTables: REQUIRED_TABLES.slice(),
    data: doc,
    listTables() {
      return Object.keys(doc.tables);
    },
    ping() {
      try {
        const current = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const tables = current && current.tables && typeof current.tables === 'object'
          ? current.tables
          : {};
        const missingTables = REQUIRED_TABLES.filter((name) => !Array.isArray(tables[name]));
        return {
          ok: missingTables.length === 0,
          backend: 'json',
          path: filePath,
          missingTables
        };
      } catch (error) {
        return {
          ok: false,
          backend: 'json',
          path: filePath,
          error: error.message
        };
      }
    },
    close() {
      if (activeDb === db) activeDb = null;
    }
  };
  return db;
}

/**
 * Initialize local persistence and ensure every required table/collection.
 * Idempotent for the default data directory.
 *
 * @param {{dataDir?: string}} [options]
 * @returns {object} storage handle
 */
function initDb(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  if (activeDb && dataDir === path.dirname(activeDb.path)) {
    return activeDb;
  }

  ensureDir(dataDir);
  const sqlite = openSqlite(dataDir);
  activeDb = sqlite || openJson(dataDir);
  return activeDb;
}

/**
 * Return the already initialized storage handle.
 * @returns {object}
 */
function getDb() {
  if (!activeDb) {
    const error = new Error('数据库尚未初始化，请先调用 initDb()。');
    error.code = 'DB_NOT_INITIALIZED';
    throw error;
  }
  return activeDb;
}

module.exports = {
  REQUIRED_TABLES,
  DEFAULT_DATA_DIR,
  DEFAULT_SQLITE_PATH: path.join(DEFAULT_DATA_DIR, SQLITE_FILE),
  DEFAULT_JSON_PATH: path.join(DEFAULT_DATA_DIR, JSON_FILE),
  initDb,
  getDb
};
