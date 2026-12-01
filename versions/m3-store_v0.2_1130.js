'use strict';

/**
 * Persistence helpers for M3.
 *
 * Normalized rows are written to the existing projects/documents/pages/
 * document_cards/gaps/evidence/topics tables. The full API result is also
 * stored per job in projects.settings.results[jobId], so GET /api/m3/jobs/:id
 * can return the exact result after a process restart. No sample data is ever
 * synthesized here.
 */

const fs = require('fs');
const crypto = require('crypto');
const { getDb } = require('./db');

const CJK_RE = /[㐀-䶿一-鿿豈-﫿]/g;
const LATIN_RE = /[A-Za-z]/g;

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix) {
  const uuid = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function parseJson(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function persistJson(storage) {
  const tempPath = `${storage.path}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(storage.data, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, storage.path);
}

function countMatches(text, regex) {
  const found = String(text || '').match(regex);
  return found ? found.length : 0;
}

function compactSample(text, maxLength) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, maxLength || 500);
}

function toProject(row) {
  if (!row) return null;
  const settings = parseJson(row.settings, {});
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    settings
  };
}

function createProject({ jobId, name }) {
  const storage = getDb();
  const projectId = createId('proj');
  const timestamp = nowIso();
  const settings = {
    mode: 'm3',
    initialJobId: jobId,
    results: {},
    jobMeta: {},
    createdAt: timestamp
  };
  const row = {
    id: projectId,
    name: name || 'M3 批量分析',
    status: 'queued',
    created_at: timestamp,
    updated_at: timestamp,
    settings: JSON.stringify(settings)
  };
  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      INSERT INTO projects (id, name, status, created_at, updated_at, settings)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(row.id, row.name, row.status, row.created_at, row.updated_at, row.settings);
  } else {
    storage.data.tables.projects.push(row);
    persistJson(storage);
  }
  return toProject(row);
}

function getProject(projectId) {
  const storage = getDb();
  let row;
  if (storage.backend === 'sqlite') {
    row = storage.raw.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) || null;
  } else {
    row = storage.data.tables.projects.find((item) => item.id === projectId) || null;
  }
  return toProject(row);
}

function listProjectRows() {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC, created_at DESC, rowid DESC')
      .all()
      .map(toProject);
  }
  return storage.data.tables.projects
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (
      String(b.row.updated_at || '').localeCompare(String(a.row.updated_at || '')) ||
      String(b.row.created_at || '').localeCompare(String(a.row.created_at || '')) ||
      b.index - a.index
    ))
    .map((entry) => toProject(entry.row));
}

function countProjectDocuments(projectId) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    const row = storage.raw
      .prepare('SELECT COUNT(*) AS count FROM documents WHERE project_id = ?')
      .get(projectId);
    return Number(row && row.count) || 0;
  }
  return storage.data.tables.documents.filter((row) => row.project_id === projectId).length;
}

function updateProject(projectId, patch = {}) {
  const storage = getDb();
  const current = getProject(projectId);
  if (!current) {
    const error = new Error('project 不存在');
    error.code = 'PROJECT_NOT_FOUND';
    throw error;
  }
  const timestamp = nowIso();
  const settings = Object.assign({}, current.settings || {}, patch.settings || {});
  const status = patch.status || current.status;
  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      UPDATE projects SET name = ?, status = ?, updated_at = ?, settings = ? WHERE id = ?
    `).run(patch.name || current.name, status, timestamp, JSON.stringify(settings), projectId);
  } else {
    const row = storage.data.tables.projects.find((item) => item.id === projectId);
    row.name = patch.name || current.name;
    row.status = status;
    row.updated_at = timestamp;
    row.settings = JSON.stringify(settings);
    persistJson(storage);
  }
  return getProject(projectId);
}

function updateJobMeta(projectId, jobId, meta = {}) {
  const project = getProject(projectId);
  const settings = Object.assign({}, project.settings || {});
  settings.jobMeta = Object.assign({}, settings.jobMeta || {});
  settings.jobMeta[jobId] = Object.assign({}, settings.jobMeta[jobId] || {}, meta, {
    updatedAt: nowIso()
  });
  return updateProject(projectId, { settings });
}

function saveResult(projectId, jobId, result, meta = {}) {
  const project = getProject(projectId);
  const settings = Object.assign({}, project.settings || {});
  settings.results = Object.assign({}, settings.results || {});
  settings.results[jobId] = result;
  settings.jobMeta = Object.assign({}, settings.jobMeta || {});
  settings.jobMeta[jobId] = Object.assign({}, settings.jobMeta[jobId] || {}, meta, {
    updatedAt: nowIso(),
    resultAvailable: true
  });
  return updateProject(projectId, { status: 'ready', settings });
}

function getJobMeta(projectId, jobId) {
  const project = getProject(projectId);
  return project && project.settings && project.settings.jobMeta
    ? project.settings.jobMeta[jobId] || null
    : null;
}

function getJobResult(projectId, jobId) {
  const project = getProject(projectId);
  return project && project.settings && project.settings.results
    ? project.settings.results[jobId] || null
    : null;
}

function saveDocument(document) {
  const storage = getDb();
  const row = {
    id: document.id,
    project_id: document.projectId,
    name: document.name,
    path: document.path || null,
    sha256: document.sha256 || null,
    pages: Number(document.pageCount) || 0,
    text_len: Number(document.textLength) || 0,
    lang: document.lang || 'unknown',
    parse_status: document.parseStatus || 'uploaded',
    error: document.error || null,
    file_size: Number(document.size) || 0,
    is_scanned: document.isScanned ? 1 : 0,
    is_encrypted: document.isEncrypted ? 1 : 0
  };
  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      INSERT OR REPLACE INTO documents (
        id, project_id, name, path, sha256, pages, text_len, lang,
        parse_status, error, file_size, is_scanned, is_encrypted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.id, row.project_id, row.name, row.path, row.sha256, row.pages,
      row.text_len, row.lang, row.parse_status, row.error, row.file_size,
      row.is_scanned, row.is_encrypted
    );
  } else {
    const table = storage.data.tables.documents;
    const index = table.findIndex((item) => item.id === row.id);
    if (index >= 0) table[index] = row;
    else table.push(row);
    persistJson(storage);
  }
  return row;
}

function getDocument(documentId) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare('SELECT * FROM documents WHERE id = ?').get(documentId) || null;
  }
  return storage.data.tables.documents.find((item) => item.id === documentId) || null;
}

function updateDocumentStatus(documentId, parseStatus, error) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    storage.raw.prepare('UPDATE documents SET parse_status = ?, error = ? WHERE id = ?')
      .run(parseStatus, error || null, documentId);
  } else {
    const row = storage.data.tables.documents.find((item) => item.id === documentId);
    if (row) {
      row.parse_status = parseStatus;
      row.error = error || null;
      persistJson(storage);
    }
  }
}

function savePages(documentId, pages) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    const statement = storage.raw.prepare(
      'INSERT OR REPLACE INTO pages (document_id, page_no, text, char_count) VALUES (?, ?, ?, ?)'
    );
    try {
      storage.raw.exec('BEGIN');
      for (const page of pages || []) {
        statement.run(documentId, page.page, page.text, page.charCount || String(page.text || '').replace(/\s/g, '').length);
      }
      storage.raw.exec('COMMIT');
    } catch (error) {
      try { storage.raw.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw error;
    }
    return;
  }
  const table = storage.data.tables.pages;
  for (const page of pages || []) {
    const row = {
      document_id: documentId,
      page_no: page.page,
      text: page.text,
      char_count: page.charCount || String(page.text || '').replace(/\s/g, '').length
    };
    const index = table.findIndex((item) => item.document_id === documentId && item.page_no === page.page);
    if (index >= 0) table[index] = row;
    else table.push(row);
  }
  persistJson(storage);
}

function saveCard(card, meta = {}) {
  const storage = getDb();
  const timestamp = nowIso();
  const row = {
    document_id: card.documentId,
    research_question: card.research_question || '',
    method: card.method || '',
    data: card.data || '',
    scenario: card.scenario || '',
    conclusion: card.conclusion || '',
    limitations: JSON.stringify(card.limitations || []),
    future_work: JSON.stringify(card.future_work || []),
    keywords: JSON.stringify(card.keywords || []),
    raw_json: JSON.stringify(card),
    model: meta.model || null,
    version: meta.version || 'm3-v0.1',
    updated_at: timestamp
  };
  if (storage.backend === 'sqlite') {
    storage.raw.prepare(`
      INSERT OR REPLACE INTO document_cards (
        document_id, research_question, method, data, scenario, conclusion,
        limitations, future_work, keywords, raw_json, model, version, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.document_id, row.research_question, row.method, row.data, row.scenario,
      row.conclusion, row.limitations, row.future_work, row.keywords,
      row.raw_json, row.model, row.version, row.updated_at
    );
  } else {
    const table = storage.data.tables.document_cards;
    const index = table.findIndex((item) => item.document_id === row.document_id);
    if (index >= 0) table[index] = row;
    else table.push(row);
    persistJson(storage);
  }
}

function listProjectDocuments(projectId) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare('SELECT * FROM documents WHERE project_id = ? ORDER BY rowid ASC').all(projectId);
  }
  return storage.data.tables.documents
    .filter((row) => row.project_id === projectId)
    .slice();
}

function listPages(documentId) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare('SELECT page_no, text, char_count FROM pages WHERE document_id = ? ORDER BY page_no ASC').all(documentId);
  }
  return storage.data.tables.pages
    .filter((row) => row.document_id === documentId)
    .sort((a, b) => a.page_no - b.page_no)
    .slice();
}

function listCardRows(documentIds) {
  const storage = getDb();
  const wanted = new Set(documentIds || []);
  if (storage.backend === 'sqlite') {
    const rows = storage.raw.prepare('SELECT * FROM document_cards').all();
    return rows.filter((row) => wanted.has(row.document_id));
  }
  return storage.data.tables.document_cards.filter((row) => wanted.has(row.document_id));
}

function rowToCard(row) {
  if (!row) return null;
  return {
    documentId: row.document_id,
    research_question: row.research_question || '',
    method: row.method || '',
    data: row.data || '',
    scenario: row.scenario || '',
    conclusion: row.conclusion || '',
    limitations: parseJson(row.limitations, []),
    future_work: parseJson(row.future_work, []),
    keywords: parseJson(row.keywords, [])
  };
}

/**
 * Rebuild internal document/page/card objects from the DB for retry/resume.
 */
function loadProjectContext(projectId) {
  const rows = listProjectDocuments(projectId);
  const ids = rows.map((row) => row.id);
  const cardsById = new Map(listCardRows(ids).map((row) => [row.document_id, rowToCard(row)]));
  const documents = [];
  const cards = [];
  for (const row of rows) {
    const pages = listPages(row.id).map((page, index) => ({
      page: page.page_no || index + 1,
      text: page.text || '',
      textLength: String(page.text || '').length,
      charCount: Number(page.char_count) || String(page.text || '').replace(/\s/g, '').length
    }));
    const fullText = pages.map((page) => page.text).join('\n\n');
    const textLength = pages.reduce((sum, page) => sum + page.text.length, 0);
    const isParsed = pages.length > 0 && row.parse_status !== 'failed';
    const parseError = row.parse_status === 'failed' ? (row.error || '解析失败') : null;
    const excludedReason = row.parse_status === 'excluded' ? (row.error || '已排除') : null;
    const extractionError = row.parse_status === 'extract_failed' ? (row.error || '抽取失败') : null;
    const document = {
      id: row.id,
      name: row.name,
      path: row.path || null,
      size: Number(row.file_size) || 0,
      pageCount: pages.length,
      textLength,
      chineseChars: countMatches(fullText, CJK_RE),
      latinChars: countMatches(fullText, LATIN_RE),
      sample: compactSample(fullText, 500),
      isScanned: Boolean(row.is_scanned),
      isEncrypted: Boolean(row.is_encrypted),
      pages,
      parseError,
      extractionError,
      extractionErrorCode: null,
      excludedReason
    };
    documents.push(document);
    const card = cardsById.get(row.id);
    if (card && card.documentId) {
      card.documentName = row.name;
      cards.push(card);
      document.extractionError = null;
    } else if (isParsed) {
      document.extractionError = extractionError;
    }
  }
  return { documents, cards };
}

function saveGaps(projectId, gaps, e3) {
  const storage = getDb();
  const displayToDb = {};
  const timestamp = nowIso();

  function insertGap(gap, status) {
    const gapDbId = createId('gap');
    displayToDb[gap.id] = gapDbId;
    const scoreComponents = JSON.stringify({
      displayId: gap.id,
      rationale: gap.rationale || '',
      docCount: Number(gap.docCount) || 0,
      evidenceCount: (gap.evidence || []).length,
      originalLevel: gap.originalLevel || gap.level,
      downgradeReason: gap.downgradeReason || null
    });
    const row = {
      id: gapDbId,
      project_id: projectId,
      title: gap.title,
      type: gap.type,
      evidence_level: gap.level,
      score: 0,
      score_components: scoreComponents,
      status,
      rank: 0,
      created_at: timestamp
    };
    if (storage.backend === 'sqlite') {
      storage.raw.prepare(`
        INSERT OR REPLACE INTO gaps (
          id, project_id, title, type, evidence_level, score, score_components, status, rank, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(row.id, row.project_id, row.title, row.type, row.evidence_level, row.score,
        row.score_components, row.status, row.rank, row.created_at);
    } else {
      storage.data.tables.gaps.push(row);
    }
    for (const item of gap.evidence || []) {
      const evidenceRow = {
        id: createId('ev'),
        gap_id: gapDbId,
        topic_id: null,
        document_id: item.documentId || null,
        page_no: Number(item.page) || 0,
        quote: item.quote || '',
        quote_start: null,
        quote_end: null,
        match_type: item.matchType || 'page',
        section: 'gap',
        level: gap.level,
        status: item.verified === true ? 'verified' : 'unverified',
        created_at: timestamp
      };
      if (storage.backend === 'sqlite') {
        storage.raw.prepare(`
          INSERT OR REPLACE INTO evidence (
            id, gap_id, topic_id, document_id, page_no, quote, quote_start,
            quote_end, match_type, section, level, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(evidenceRow.id, evidenceRow.gap_id, evidenceRow.topic_id,
          evidenceRow.document_id, evidenceRow.page_no, evidenceRow.quote,
          evidenceRow.quote_start, evidenceRow.quote_end, evidenceRow.match_type,
          evidenceRow.section, evidenceRow.level, evidenceRow.status, evidenceRow.created_at);
      } else {
        storage.data.tables.evidence.push(evidenceRow);
      }
    }
  }

  for (const gap of gaps || []) insertGap(gap, 'formal');
  for (const gap of e3 || []) insertGap(gap, 'pending_verification');
  if (storage.backend === 'json') persistJson(storage);
  return { displayToDb };
}

function saveTopics(projectId, topics, displayToDb, documents) {
  const storage = getDb();
  const timestamp = nowIso();
  const documentByName = new Map((documents || []).map((doc) => [doc.name, doc.id]));
  for (const topic of topics || []) {
    const topicDbId = createId('topic');
    const gapIds = (topic.gapIds || []).map((id) => displayToDb[id] || id);
    const row = {
      id: topicDbId,
      project_id: projectId,
      name: topic.name,
      question: topic.question,
      gap_ids: JSON.stringify(gapIds),
      method_path: topic.methodPath,
      innovation: topic.innovation,
      comparison_doc: topic.comparisonDoc,
      scope: topic.scope,
      scope_reason: topic.scopeReason,
      workload: topic.workload,
      status: 'candidate',
      created_at: timestamp
    };
    if (storage.backend === 'sqlite') {
      storage.raw.prepare(`
        INSERT OR REPLACE INTO topics (
          id, project_id, name, question, gap_ids, method_path, innovation,
          comparison_doc, scope, scope_reason, workload, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(row.id, row.project_id, row.name, row.question, row.gap_ids,
        row.method_path, row.innovation, row.comparison_doc, row.scope,
        row.scope_reason, row.workload, row.status, row.created_at);
    } else {
      storage.data.tables.topics.push(row);
    }
    for (const item of topic.evidence || []) {
      const document = (documents || []).find((doc) => doc.name === item.documentName) ||
        { id: documentByName.get(item.documentName) || null };
      const evidenceRow = {
        id: createId('ev'),
        gap_id: displayToDb[item.gapId] || null,
        topic_id: topicDbId,
        document_id: item.documentId || document.id || null,
        page_no: Number(item.page) || 0,
        quote: item.quote || '',
        quote_start: null,
        quote_end: null,
        match_type: item.matchType || 'page',
        section: 'topic',
        level: item.gapLevel || '',
        status: item.verified === true ? 'verified' : 'unverified',
        created_at: timestamp
      };
      if (storage.backend === 'sqlite') {
        storage.raw.prepare(`
          INSERT OR REPLACE INTO evidence (
            id, gap_id, topic_id, document_id, page_no, quote, quote_start,
            quote_end, match_type, section, level, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(evidenceRow.id, evidenceRow.gap_id, evidenceRow.topic_id,
          evidenceRow.document_id, evidenceRow.page_no, evidenceRow.quote,
          evidenceRow.quote_start, evidenceRow.quote_end, evidenceRow.match_type,
          evidenceRow.section, evidenceRow.level, evidenceRow.status, evidenceRow.created_at);
      } else {
        storage.data.tables.evidence.push(evidenceRow);
      }
    }
  }
  if (storage.backend === 'json') persistJson(storage);
}

function deleteByColumnSqlite(storage, table, column, values) {
  if (!values.length) return 0;
  const placeholders = values.map(() => '?').join(',');
  const result = storage.raw
    .prepare(`DELETE FROM ${table} WHERE ${column} IN (${placeholders})`)
    .run(...values);
  return Number(result.changes) || 0;
}

/**
 * Delete every project-owned row in the documented order while keeping
 * code_usage untouched for audit. SQLite uses one transaction; the JSON
 * fallback snapshots and restores the whole in-memory document on failure.
 */
function deleteProjectCascade(projectId) {
  const storage = getDb();
  const id = String(projectId || '');

  if (storage.backend === 'sqlite') {
    const documentIds = storage.raw
      .prepare('SELECT id FROM documents WHERE project_id = ?').all(id)
      .map((row) => row.id);
    const gapIds = storage.raw
      .prepare('SELECT id FROM gaps WHERE project_id = ?').all(id)
      .map((row) => row.id);
    const topicIds = storage.raw
      .prepare('SELECT id FROM topics WHERE project_id = ?').all(id)
      .map((row) => row.id);
    const counts = {};

    storage.raw.exec('BEGIN IMMEDIATE');
    try {
      counts.documents = Number(storage.raw
        .prepare('DELETE FROM documents WHERE project_id = ?').run(id).changes) || 0;
      counts.pages = deleteByColumnSqlite(storage, 'pages', 'document_id', documentIds);
      counts.document_cards = deleteByColumnSqlite(storage, 'document_cards', 'document_id', documentIds);
      counts.gaps = Number(storage.raw
        .prepare('DELETE FROM gaps WHERE project_id = ?').run(id).changes) || 0;
      counts.evidence = deleteByColumnSqlite(storage, 'evidence', 'document_id', documentIds);
      counts.evidence += deleteByColumnSqlite(storage, 'evidence', 'gap_id', gapIds);
      counts.evidence += deleteByColumnSqlite(storage, 'evidence', 'topic_id', topicIds);
      counts.topics = Number(storage.raw
        .prepare('DELETE FROM topics WHERE project_id = ?').run(id).changes) || 0;
      counts.feasibility = deleteByColumnSqlite(storage, 'feasibility', 'topic_id', topicIds);
      counts.jobs = Number(storage.raw
        .prepare('DELETE FROM jobs WHERE project_id = ?').run(id).changes) || 0;
      counts.projects = Number(storage.raw
        .prepare('DELETE FROM projects WHERE id = ?').run(id).changes) || 0;
      storage.raw.exec('COMMIT');
      return counts;
    } catch (error) {
      try { storage.raw.exec('ROLLBACK'); } catch (_) { /* ignore rollback error */ }
      throw error;
    }
  }

  const backup = JSON.parse(JSON.stringify(storage.data));
  try {
    const tables = storage.data.tables;
    const documentIds = new Set(
      tables.documents.filter((row) => row.project_id === id).map((row) => row.id)
    );
    const gapIds = new Set(
      tables.gaps.filter((row) => row.project_id === id).map((row) => row.id)
    );
    const topicIds = new Set(
      tables.topics.filter((row) => row.project_id === id).map((row) => row.id)
    );
    const counts = {};

    counts.documents = tables.documents.filter((row) => row.project_id === id).length;
    tables.documents = tables.documents.filter((row) => row.project_id !== id);

    counts.pages = tables.pages.filter((row) => documentIds.has(row.document_id)).length;
    tables.pages = tables.pages.filter((row) => !documentIds.has(row.document_id));

    counts.document_cards = tables.document_cards
      .filter((row) => documentIds.has(row.document_id)).length;
    tables.document_cards = tables.document_cards
      .filter((row) => !documentIds.has(row.document_id));

    counts.gaps = tables.gaps.filter((row) => row.project_id === id).length;
    tables.gaps = tables.gaps.filter((row) => row.project_id !== id);

    counts.evidence = tables.evidence.filter((row) => (
      documentIds.has(row.document_id) ||
      gapIds.has(row.gap_id) ||
      topicIds.has(row.topic_id)
    )).length;
    tables.evidence = tables.evidence.filter((row) => (
      !documentIds.has(row.document_id) &&
      !gapIds.has(row.gap_id) &&
      !topicIds.has(row.topic_id)
    ));

    counts.topics = tables.topics.filter((row) => row.project_id === id).length;
    tables.topics = tables.topics.filter((row) => row.project_id !== id);

    counts.feasibility = tables.feasibility
      .filter((row) => topicIds.has(row.topic_id)).length;
    tables.feasibility = tables.feasibility
      .filter((row) => !topicIds.has(row.topic_id));

    counts.jobs = tables.jobs.filter((row) => row.project_id === id).length;
    tables.jobs = tables.jobs.filter((row) => row.project_id !== id);

    counts.projects = tables.projects.filter((row) => row.id === id).length;
    tables.projects = tables.projects.filter((row) => row.id !== id);

    persistJson(storage);
    return counts;
  } catch (error) {
    storage.data = backup;
    throw error;
  }
}

module.exports = {
  createProject,
  getProject,
  listProjectRows,
  countProjectDocuments,
  deleteProjectCascade,
  updateProject,
  updateJobMeta,
  saveResult,
  getJobMeta,
  getJobResult,
  saveDocument,
  getDocument,
  updateDocumentStatus,
  savePages,
  saveCard,
  loadProjectContext,
  saveGaps,
  saveTopics
};
