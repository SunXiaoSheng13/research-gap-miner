'use strict';

/**
 * M3 asynchronous batch pipeline.
 *
 * POST /api/m3/analyze creates a project + job and schedules this worker.
 * The worker persists documents/pages/cards/gaps/evidence/topics and stores the
 * complete result under projects.settings.results[jobId], so a completed job
 * remains readable after a process restart. There is no sample fallback.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parsePdfBuffer } = require('./parse');
const { chatJson } = require('./llm');
const jobs = require('./jobs');
const pipeline = require('./pipeline');
const feasibility = require('./feasibility');
const store = require('./m3-store');
const projects = require('./projects');
const { getDb } = require('./db');

const EXTRACT_CONCURRENCY = 3;
const GAP_BATCH_DOCS = 8;
const MAX_M3_GAPS = 30;
const LLM_RETRIES = 3;
const LLM_TIMEOUT_MS = 120000;
const MAX_M3_PAGES = 3000;
const MAX_M3_FILES = 100;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_TOTAL_SIZE = 500 * 1024 * 1024;
const MAX_FILE_SIZE_MB = MAX_FILE_SIZE / (1024 * 1024);
const MAX_TOTAL_SIZE_MB = MAX_TOTAL_SIZE / (1024 * 1024);
const RETRYABLE_CODES = new Set(['LLM_AUTH', 'LLM_QUOTA', 'LLM_NOT_CONFIGURED', 'LLM_ENDPOINT']);
// A13: only a labelled DOI on page 1 may join documents. The `i` flag also
// matches lowercase DOI suffixes; the visible label stays doi/DOI.
const DOI_LABEL_RE = /(?:doi|DOI)\s*[:：]?\s*(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)/i;
const DOI_TRAILING_PUNCTUATION_RE = /[\s.,;:!?，。；：！？、)\]}>】》」』”’'"]+$/;
// D-11: title/full-text similarity thresholds. Exact DOI/SHA-256 matches are
// resolved before either similarity rule; only unmerged documents are compared.
const TITLE_MIN_LENGTH = 8;
const TITLE_MAX_LENGTH = 300;
const TITLE_MERGE_THRESHOLD = 0.90;
const TITLE_POSSIBLE_MIN = 0.75;
const TEXT_MIN_LENGTH = 500;
const TEXT_PREFIX_LENGTH = 4000;
const TEXT_MERGE_THRESHOLD = 0.85;
const TEXT_POSSIBLE_MIN = 0.65;
const TITLE_PAGE_NUMBER_RE = /^(?:第\s*)?[-–—]?\s*\d{1,4}\s*(?:页|p\.?|page)?\s*[-–—]?$/i;
const TITLE_PURE_NUMBER_RE = /^[\d\s.,;:，。；：、+\-–—\/()%]+$/;
const TITLE_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const TITLE_AUTHOR_AFFILIATION_RE = /(大学|学院|研究所|研究院|实验室|研究中心|作者简介|通信作者|通讯作者|基金项目|收稿日期|University|College|Department|Dept\.?|Institute|School|Faculty|Laboratory|Centre|Center|Corporation|Ltd\.?|Inc\.?)/i;
const TITLE_SECTION_HEADING_RE = /^(?:abstract|摘要|关键词|关键字|introduction|引言|前言|references|参考文献|文章编号|中图分类号|文献标识码)\s*$/i;
const TITLE_JOURNAL_HEADER_RE = /(学报|杂志|期刊|Journal|Proceedings|Conference|Symposium|Workshop|ISSN|文章编号|中图分类号|文献标识码|第\s*\d+\s*卷|第\s*\d+\s*期|Vol\.?\s*\d+|No\.?\s*\d+)/i;
// Publisher/institution cover-page lines that repeat across unrelated papers
// (for example NBER working papers). Matching these prevents a shared header
// from being mistaken for a shared title.
const TITLE_PUBLICATION_HEADER_RE = /^(?:NBER\b|NATIONAL BUREAU\b|WORKING PAPER\b|DISCUSSION PAPER\b|POLICY RESEARCH WORKING PAPER\b|IZA\b|CESifo\b|WORLD BANK\b|ILO\b|International Labour Organization\b|BFI\b|Becker Friedman Institute\b|arXiv\b|American Economic Association\b|ISSN\b|DOI\b|JEL\b|This version\b|Preliminary\b|Massachusetts Avenue\b|Cambridge,\s*MA\b)/i;
const TITLE_METADATA_LINE_RE = /^(?:key\s*words?|keywords|jel(?:\s+classification)?|classification)\b/i;
const TITLE_AUTHOR_MARKER_RE = /^(?:by\b|edited by\b|corresponding author\b|e-?mail\b|email\b|tel\b|fax\b|the views\b|any views\b|we thank\b|we are\b|acknowledg)/i;
const TITLE_CONTINUATION_SECTION_RE = /^(?:[IVXLC]+\.?|\d+\.?)?\s*(?:abstract|introduction|background|methods?|results?|discussion|conclusions?|references|acknowledg(?:e)?ments?)\b/i;
const TITLE_CONTINUATION_METADATA_RE = /^(?:volume|vol\.?|issue|number|no\.?|pages?|pp\.?|article|received|revised|accepted|published|available online|online first|article history)\b/i;
const TITLE_URL_RE = /https?:\/\/|www\.|\bhttp\b/i;
// A14: pause/cancel only controls jobs that are still active in this process.
// A service restart marks paused/queued/running jobs interrupted instead of
// pretending a paused task can continue across processes.
const CONTROLLABLE_STATUSES = new Set(['queued', 'running', 'paused']);
// A16: document classification. Encrypted, scanned and non-research PDFs are
// excluded without blocking the batch; only a real parse error is a failure.
const PARSE_FAILURE_CODE = 'PDF_PARSE_FAILED';
const EXCLUSION_CODES = Object.freeze({
  ENCRYPTED: 'FILE_ENCRYPTED',
  SCANNED: 'FILE_SCANNED',
  CID_GARBLED: 'FILE_CID_GARBLED',
  NON_RESEARCH: 'FILE_NON_RESEARCH'
});
const ENCRYPTED_EXCLUDED_REASON = '加密 PDF：无法解析正文，未进入分析';
const SCANNED_EXCLUDED_REASON = '扫描件或可提取文本不足，未进入抽取';
const CID_GARBLED_EXCLUDED_REASON = 'CID 编码乱码：无可读中文且异常字符过多，未进入分析';
const NON_RESEARCH_EXCLUDED_REASON = '非研究文献（课件/规范/白皮书等），未进入分析';
// A16 CID-garbled detection is only for Chinese-named PDFs with no CJK text:
// at least 200 non-whitespace characters, with Latin-1/Latin Extended/Greek/
// Cyrillic/U+FFFD characters making up >= 5%. Clean English papers, even with
// a Chinese filename, have a near-zero ratio and stay analyzable.
const CJK_CHAR_RE = /[㐀-䶿一-鿿豈-﫿]/;
const CID_SUSPICIOUS_CHAR_RE = new RegExp('[\\u0080-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF\\uFFFD]', 'g');
const CID_MIN_NON_WS_CHARS = 200;
const CID_MIN_SUSPICIOUS_RATIO = 0.05;
// A16 non-research heuristic is deliberately narrow: broad words such as
// 报告/政策/指南 are NOT used, so normal research papers are not excluded.
const NON_RESEARCH_NAME_RE = /(?:课件|课程|教学大纲|教学计划|教学课件|技术规范|标准规范|白皮书|产品说明书|招标文件)/;
const NON_RESEARCH_TEXT_RE = /(?:教学大纲|课程简介|课程安排|教学课件|Technical Specification|White Paper)/i;

const pendingUploads = new Map();
const jobControls = new Map();
const ROOT_DIR = path.join(__dirname, '..');

function dataDirectory() {
  return path.dirname(getDb().path);
}

function uploadsRoot() {
  return path.join(dataDirectory(), 'uploads');
}

/**
 * Persist the original PDF for later "open original page". Failure is a
 * warning only and must not block text parsing; path stays null in that case.
 */
function writeOriginalPdf(projectId, documentId, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
  try {
    const projectDir = path.join(uploadsRoot(), projectId);
    fs.mkdirSync(projectDir, { recursive: true });
    const absolutePath = path.join(projectDir, `${documentId}.pdf`);
    fs.writeFileSync(absolutePath, buffer);
    // Store a root-relative path (data/uploads/... by default); the read side
    // also accepts data-directory-relative uploads/... paths.
    const rootRelative = path.relative(ROOT_DIR, absolutePath);
    const stored = path.isAbsolute(rootRelative)
      ? path.relative(dataDirectory(), absolutePath)
      : rootRelative;
    return stored.split(path.sep).join('/');
  } catch (error) {
    console.warn(`[m3] 原文保存失败 code=${(error && error.code) || 'PDF_WRITE_FAILED'}`);
    return null;
  }
}

/**
 * Resolve a stored relative path and require it to stay under data/uploads.
 * Missing files, absolute paths and traversal all return null.
 */
function resolveDocumentPath(storedPath) {
  if (typeof storedPath !== 'string' || !storedPath || storedPath.includes('\0')) return null;
  const root = path.resolve(dataDirectory(), 'uploads');
  const candidates = [
    path.resolve(ROOT_DIR, storedPath),
    path.resolve(dataDirectory(), storedPath)
  ];
  const normalized = storedPath.replace(/\\/g, '/');
  if (normalized.startsWith('data/')) {
    candidates.push(path.resolve(dataDirectory(), normalized.slice('data/'.length)));
  }
  const seen = new Set();
  for (const resolved of candidates) {
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const relative = path.relative(root, resolved);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
    try {
      // Reject symlinks that point outside the active uploads directory.
      const realRoot = fs.realpathSync(root);
      const realResolved = fs.realpathSync(resolved);
      const realRelative = path.relative(realRoot, realResolved);
      if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) continue;
      const stat = fs.statSync(resolved);
      if (stat.isFile()) return resolved;
    } catch (_) {
      // Try the next interpretation.
    }
  }
  return null;
}

/**
 * Read-side helper for GET /api/documents/:id/file.
 */
function getDocumentFile(documentId) {
  const document = store.getDocument(String(documentId || '').trim());
  if (!document || !document.path) {
    throw m3Error('原文文件不存在或不可访问', 'DOCUMENT_FILE_NOT_FOUND', 'documents');
  }
  const absolutePath = resolveDocumentPath(document.path);
  if (!absolutePath) {
    throw m3Error('原文文件不存在或不可访问', 'DOCUMENT_FILE_NOT_FOUND', 'documents');
  }
  return {
    id: document.id,
    projectId: document.project_id || null,
    name: document.name,
    absolutePath
  };
}

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  const uuid = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function m3Error(message, code, stage) {
  return new pipeline.PipelineError(message, { code, stage });
}

function safeMessage(error) {
  return String((error && error.message) || error || 'M3 任务失败')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .slice(0, 800);
}

function chat3(params) {
  return chatJson(Object.assign({}, params, {
    retries: LLM_RETRIES,
    timeoutMs: LLM_TIMEOUT_MS
  }));
}

function fileSize(file) {
  if (!file) return 0;
  return Number(file.size) || (file.buffer ? file.buffer.length : 0);
}

function validateFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw m3Error('没有收到文件（multipart 字段名应为 files）。', 'M3_NO_FILES', 'upload');
  }
  if (files.length > MAX_M3_FILES) {
    throw m3Error(`一次最多上传 ${MAX_M3_FILES} 个 PDF，当前 ${files.length} 个。`, 'M3_TOO_MANY_FILES', 'upload');
  }
  let totalBytes = 0;
  const seen = new Set();
  for (const file of files) {
    const name = String((file && (file.originalname || file.name)) || '').trim();
    const size = fileSize(file);
    if (!name || !size) {
      throw m3Error(`文件为空或缺少文件名：${name || '未命名'}`, 'M3_FILE_INVALID', 'upload');
    }
    if (!Buffer.isBuffer(file.buffer) || !file.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-', 'latin1'))) {
      throw m3Error(`不是有效的 PDF 文件：${name}`, 'M3_FILE_INVALID', 'upload');
    }
    if (size > MAX_FILE_SIZE) {
      throw m3Error(`单个文件不能超过 ${MAX_FILE_SIZE_MB} MB：${name}`, 'M3_FILE_TOO_LARGE', 'upload');
    }
    const key = name.normalize('NFKC').trim().toLowerCase();
    if (seen.has(key)) {
      throw m3Error(`文件名重复：${name}。为保证证据可追溯，请重命名后重试。`, 'M3_DUPLICATE_FILENAME', 'upload');
    }
    seen.add(key);
    totalBytes += size;
  }
  if (totalBytes > MAX_TOTAL_SIZE) {
    throw m3Error(`上传文件总大小不能超过 ${MAX_TOTAL_SIZE_MB} MB。`, 'M3_TOTAL_TOO_LARGE', 'upload');
  }
  return { totalBytes };
}

function validatePageCount(totalPages) {
  if (totalPages > MAX_M3_PAGES) {
    throw m3Error(
      `总页数超过上限：已解析 ${totalPages} 页，M3 单次最多 ${MAX_M3_PAGES} 页。`,
      'PAGES_TOO_MANY',
      'parse'
    );
  }
  return totalPages;
}

function canRetryJob(job, meta) {
  if (!job || !job.projectId) return false;
  if (job.status === 'failed' || job.status === 'interrupted') return true;
  return job.status === 'succeeded' &&
    Boolean(meta && Array.isArray(meta.failedDocuments) && meta.failedDocuments.length);
}

/**
 * Retry reuses only persisted, analyzable pages. A job whose PDFs all failed to
 * parse (or were all excluded as scanned/no text) has nothing to retry and must
 * ask the user to upload the original PDF again.
 */
function hasRetryablePages(projectId) {
  if (!projectId) return false;
  try {
    return store.loadProjectContext(projectId).documents.some(isAnalyzable);
  } catch (error) {
    console.warn(`[m3] retry page check failed: ${(error && error.code) || 'DB_READ_FAILED'}`);
    return false;
  }
}

function languageOf(zh, en) {
  if (!zh && !en) return 'unknown';
  if (zh >= en * 2) return 'zh';
  if (en >= zh * 2) return 'en';
  return 'mixed';
}

/**
 * A13 DOI helpers. Only the first page is inspected so a DOI printed in
 * references (pages 2–3) cannot merge unrelated documents.
 */
function normalizeDoi(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(DOI_TRAILING_PUNCTUATION_RE, '');
}

function extractDoiFromText(text) {
  const match = String(text || '').match(DOI_LABEL_RE);
  if (!match) return null;
  return normalizeDoi(match[1]) || null;
}

function firstPageText(document) {
  const pages = Array.isArray(document && document.pages) ? document.pages : [];
  const first = pages.find((page) => page && Number(page.page) === 1);
  return first ? String(first.text || '') : '';
}

function documentDoi(document) {
  return extractDoiFromText(firstPageText(document));
}

function documentLanguage(document) {
  const lang = document && document.lang;
  if (lang === 'zh' || lang === 'en' || lang === 'mixed' || lang === 'unknown') return lang;
  return languageOf(
    Number(document && document.chineseChars) || 0,
    Number(document && document.latinChars) || 0
  );
}

/**
 * D-11 comparability helpers. Text is NFKC-normalized, lowercased and stripped
 * of whitespace/punctuation so Chinese and English strings use one pipeline.
 */
function normalizeComparableText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, '');
}

function isExcludedTitleLine(line) {
  return (
    /doi/i.test(line) ||
    TITLE_PAGE_NUMBER_RE.test(line) ||
    TITLE_EMAIL_RE.test(line) ||
    TITLE_PURE_NUMBER_RE.test(line) ||
    TITLE_AUTHOR_AFFILIATION_RE.test(line) ||
    TITLE_SECTION_HEADING_RE.test(line) ||
    TITLE_JOURNAL_HEADER_RE.test(line) ||
    TITLE_PUBLICATION_HEADER_RE.test(line) ||
    TITLE_METADATA_LINE_RE.test(line) ||
    TITLE_AUTHOR_MARKER_RE.test(line) ||
    TITLE_URL_RE.test(line)
  );
}

function isAllCapsLine(line) {
  const letters = String(line || '').replace(/[^A-Za-z]/g, '');
  return letters.length >= 4 && letters === letters.toUpperCase();
}

function looksLikeAuthorLine(line) {
  const value = String(line || '').trim();
  if (!value) return false;
  if (TITLE_AUTHOR_MARKER_RE.test(value)) return true;
  if (/@|\d{4,}/.test(value)) return true;
  if (/^[一-龥]{2,4}\d*(?:[\s,，、]+[一-龥]{2,4}\d*){1,7}(?:等)?$/.test(value)) {
    return true;
  }
  const words = value.replace(/[.,;:()\[\]{}]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 8) return false;
  const nameParticles = new Set(['and', 'van', 'de', 'der', 'von', 'del', 'da', 'di', 'la', 'le']);
  let capitalized = 0;
  for (const word of words) {
    const lower = word.toLowerCase();
    if (nameParticles.has(lower)) continue;
    if (!/^[A-Z]/.test(word)) return false;
    capitalized += 1;
  }
  return capitalized >= 2;
}

function looksLikeTitleContinuation(firstLine, nextLine) {
  if (!nextLine) return false;
  if (nextLine.length < TITLE_MIN_LENGTH || nextLine.length > TITLE_MAX_LENGTH) return false;
  if (isExcludedTitleLine(nextLine)) return false;
  if (TITLE_CONTINUATION_SECTION_RE.test(nextLine)) return false;
  if (TITLE_CONTINUATION_METADATA_RE.test(nextLine)) return false;
  if (normalizeComparableText(nextLine).length < TITLE_MIN_LENGTH) return false;
  if (`${firstLine} ${nextLine}`.length > TITLE_MAX_LENGTH) return false;
  if (isAllCapsLine(firstLine)) return isAllCapsLine(nextLine);
  const firstEndsWithBreak = /[:：,，]\s*$/.test(firstLine);
  const firstIsShort = normalizeComparableText(firstLine).length <= 60;
  if (!firstEndsWithBreak && !firstIsShort) return false;
  if (isAllCapsLine(nextLine)) return true;
  if (looksLikeAuthorLine(nextLine)) return false;
  return true;
}

function extractTitleFromText(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim().replace(/\s+/g, ' ');
    if (line.length < TITLE_MIN_LENGTH || line.length > TITLE_MAX_LENGTH) continue;
    if (isExcludedTitleLine(line)) continue;
    if (normalizeComparableText(line).length < TITLE_MIN_LENGTH) continue;
    let nextLine = null;
    for (let nextIndex = index + 1; nextIndex < lines.length; nextIndex += 1) {
      const candidate = lines[nextIndex].trim().replace(/\s+/g, ' ');
      if (!candidate) continue;
      nextLine = candidate;
      break;
    }
    if (looksLikeTitleContinuation(line, nextLine)) {
      return `${line} ${nextLine}`;
    }
    return line;
  }
  return null;
}

function documentTitle(document) {
  return extractTitleFromText(firstPageText(document));
}

function textGrams(text, size) {
  const chars = Array.from(String(text || ''));
  const grams = new Set();
  for (let index = 0; index + size <= chars.length; index += 1) {
    grams.add(chars.slice(index, index + size).join(''));
  }
  return grams;
}

function setJaccard(left, right) {
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const value of left) {
    if (right.has(value)) intersection += 1;
  }
  return intersection / (left.size + right.size - intersection);
}

function titleSimilarity(left, right) {
  const normalizedLeft = normalizeComparableText(left);
  const normalizedRight = normalizeComparableText(right);
  if (Array.from(normalizedLeft).length < TITLE_MIN_LENGTH) return 0;
  if (Array.from(normalizedRight).length < TITLE_MIN_LENGTH) return 0;
  return setJaccard(textGrams(normalizedLeft, 2), textGrams(normalizedRight, 2));
}

function documentFullText(document) {
  const pages = Array.isArray(document && document.pages) ? document.pages.slice() : [];
  pages.sort((left, right) => (Number(left && left.page) || 0) - (Number(right && right.page) || 0));
  return pages.map((page) => String((page && page.text) || '')).join('\n');
}

function textSimilarity(left, right) {
  const normalizedLeft = normalizeComparableText(left);
  const normalizedRight = normalizeComparableText(right);
  const leftChars = Array.from(normalizedLeft);
  const rightChars = Array.from(normalizedRight);
  if (leftChars.length < TEXT_MIN_LENGTH || rightChars.length < TEXT_MIN_LENGTH) return 0;
  const leftPrefix = leftChars.slice(0, TEXT_PREFIX_LENGTH).join('');
  const rightPrefix = rightChars.slice(0, TEXT_PREFIX_LENGTH).join('');
  return setJaccard(textGrams(leftPrefix, 5), textGrams(rightPrefix, 5));
}

function isSimilarityEligible(document) {
  return Boolean(
    document &&
    !document.parseError &&
    !document.excludedReason &&
    Array.isArray(document.pages) &&
    document.pages.length > 0
  );
}

function duplicateExcludedReason(kind, canonicalName) {
  if (kind === 'title') {
    return `重复文献：与「${canonicalName}」标题高度相似；未重复分析`;
  }
  if (kind === 'text') {
    return `重复文献：与「${canonicalName}」全文高度相似；未重复分析`;
  }
  return `重复文献：与「${canonicalName}」同一 DOI/相同文件；未重复分析`;
}

/**
 * Merge documents using D-11 priority: exact SHA-256/DOI, then page-1 title
 * similarity >= 0.90, then full-text 5-gram similarity >= 0.85. Only unchanged
 * (not merged/excluded) documents are compared. The first document in upload
 * order remains canonical; lower-confidence matches are marked "possible
 * duplicate" without being excluded. Filenames are never used.
 *
 * Returns { mergedCount, groupCount, duplicateGroups, duplicates }. Documents
 * are mutated in place; DB status writes are the caller's responsibility.
 */
function deduplicateDocuments(documents) {
  const list = Array.isArray(documents) ? documents : [];
  const total = list.length;
  const parent = list.map((_, index) => index);
  const mergeReason = new Array(total).fill(null);
  const doiByIndex = new Map();
  const titleByIndex = new Map();
  const normalizedTextByIndex = new Map();
  const normalizedTextLengthByIndex = new Map();
  const textGramCache = new Map();

  function find(index) {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    while (parent[index] !== index) {
      const next = parent[index];
      parent[index] = root;
      index = next;
    }
    return root;
  }

  function union(left, right) {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    parent[Math.max(leftRoot, rightRoot)] = Math.min(leftRoot, rightRoot);
  }

  list.forEach((document, index) => {
    if (!document) return;
    // A16: encrypted/scanned/non-research documents are already excluded and
    // must not join DOI/title/full-text matching. SHA-256 exact merging still
    // runs for every document below.
    if (!isSimilarityEligible(document)) return;
    const doi = documentDoi(document);
    if (doi) doiByIndex.set(index, doi);
    const title = documentTitle(document);
    if (title) titleByIndex.set(index, title);
    const normalizedText = normalizeComparableText(documentFullText(document));
    normalizedTextByIndex.set(index, normalizedText);
    normalizedTextLengthByIndex.set(index, Array.from(normalizedText).length);
  });

  // Exact matches first: same SHA-256 file or same labelled page-1 DOI.
  const firstBySha = new Map();
  const firstByDoi = new Map();
  list.forEach((document, index) => {
    if (!document) return;
    if (document.sha256) {
      if (firstBySha.has(document.sha256)) union(index, firstBySha.get(document.sha256));
      else firstBySha.set(document.sha256, index);
    }
    const doi = doiByIndex.get(index);
    if (doi) {
      if (firstByDoi.has(doi)) union(index, firstByDoi.get(doi));
      else firstByDoi.set(doi, index);
    }
  });

  function exactKind(index, canonicalIndex) {
    const document = list[index];
    const canonical = list[canonicalIndex];
    if (document && canonical && document.sha256 && canonical.sha256 &&
        document.sha256 === canonical.sha256) {
      return 'sha256';
    }
    if (doiByIndex.has(index) && doiByIndex.has(canonicalIndex) &&
        doiByIndex.get(index) === doiByIndex.get(canonicalIndex)) {
      return 'doi';
    }
    return doiByIndex.has(index) ? 'doi' : 'sha256';
  }

  // Each exact component is one group; the earliest upload stays canonical.
  const componentMap = new Map();
  list.forEach((document, index) => {
    if (!document) return;
    const root = find(index);
    if (!componentMap.has(root)) componentMap.set(root, []);
    componentMap.get(root).push(index);
  });
  const groups = [];
  for (const indices of componentMap.values()) {
    indices.sort((left, right) => left - right);
    const canonicalIndex = indices[0];
    for (const index of indices.slice(1)) {
      mergeReason[index] = exactKind(index, canonicalIndex);
    }
    groups.push({ canonical: canonicalIndex, members: indices, active: true });
  }
  groups.sort((left, right) => left.canonical - right.canonical);

  function mergeGroups(target, source, kind) {
    // Only the source canonical joins through similarity; its exact duplicates
    // keep their original SHA/DOI kind. The target canonical is always earlier.
    mergeReason[source.canonical] = kind;
    target.members = target.members.concat(source.members).sort((left, right) => left - right);
    source.active = false;
    source.members = [];
  }

  function gramsForText(index) {
    if (!textGramCache.has(index)) {
      const normalized = normalizedTextByIndex.get(index) || '';
      const prefix = Array.from(normalized).slice(0, TEXT_PREFIX_LENGTH).join('');
      textGramCache.set(index, textGrams(prefix, 5));
    }
    return textGramCache.get(index);
  }

  function textScoreBetween(leftIndex, rightIndex) {
    if ((normalizedTextLengthByIndex.get(leftIndex) || 0) < TEXT_MIN_LENGTH) return 0;
    if ((normalizedTextLengthByIndex.get(rightIndex) || 0) < TEXT_MIN_LENGTH) return 0;
    return setJaccard(gramsForText(leftIndex), gramsForText(rightIndex));
  }

  // Title similarity runs before full text and is compared only against the
  // canonical document of an earlier, still-active group.
  for (let sourceIndex = 0; sourceIndex < groups.length; sourceIndex += 1) {
    const source = groups[sourceIndex];
    if (!source.active) continue;
    const sourceDocument = list[source.canonical];
    if (!isSimilarityEligible(sourceDocument)) continue;
    const sourceTitle = titleByIndex.get(source.canonical);
    if (!sourceTitle) continue;
    for (let targetIndex = 0; targetIndex < sourceIndex; targetIndex += 1) {
      const target = groups[targetIndex];
      if (!target.active) continue;
      if (!isSimilarityEligible(list[target.canonical])) continue;
      const targetTitle = titleByIndex.get(target.canonical);
      if (!targetTitle) continue;
      if (titleSimilarity(sourceTitle, targetTitle) >= TITLE_MERGE_THRESHOLD) {
        mergeGroups(target, source, 'title');
        break;
      }
    }
  }

  // Full-text 5-gram similarity, again only against active canonical documents.
  for (let sourceIndex = 0; sourceIndex < groups.length; sourceIndex += 1) {
    const source = groups[sourceIndex];
    if (!source.active) continue;
    if (!isSimilarityEligible(list[source.canonical])) continue;
    if ((normalizedTextLengthByIndex.get(source.canonical) || 0) < TEXT_MIN_LENGTH) continue;
    for (let targetIndex = 0; targetIndex < sourceIndex; targetIndex += 1) {
      const target = groups[targetIndex];
      if (!target.active) continue;
      if (!isSimilarityEligible(list[target.canonical])) continue;
      if (textScoreBetween(source.canonical, target.canonical) >= TEXT_MERGE_THRESHOLD) {
        mergeGroups(target, source, 'text');
        break;
      }
    }
  }

  // Lower-confidence matches stay analyzed but are marked on both documents.
  const activeGroups = groups.filter((group) => group.active);
  let possibleGroupCount = 0;
  for (let leftGroup = 0; leftGroup < activeGroups.length; leftGroup += 1) {
    const leftIndex = activeGroups[leftGroup].canonical;
    const leftDocument = list[leftIndex];
    if (!isSimilarityEligible(leftDocument)) continue;
    if (leftDocument.possibleDuplicateGroupId) continue;
    for (let rightGroup = leftGroup + 1; rightGroup < activeGroups.length; rightGroup += 1) {
      const rightIndex = activeGroups[rightGroup].canonical;
      const rightDocument = list[rightIndex];
      if (!isSimilarityEligible(rightDocument)) continue;
      if (rightDocument.possibleDuplicateGroupId) continue;
      let reason = null;
      if (titleByIndex.has(leftIndex) && titleByIndex.has(rightIndex)) {
        const score = titleSimilarity(titleByIndex.get(leftIndex), titleByIndex.get(rightIndex));
        if (score >= TITLE_POSSIBLE_MIN && score < TITLE_MERGE_THRESHOLD) reason = 'title';
      }
      if (!reason) {
        const score = textScoreBetween(leftIndex, rightIndex);
        if (score >= TEXT_POSSIBLE_MIN && score < TEXT_MERGE_THRESHOLD) reason = 'text';
      }
      if (!reason) continue;
      possibleGroupCount += 1;
      const possibleGroupId = `pd-${possibleGroupCount}`;
      leftDocument.possibleDuplicateOf = rightDocument.id;
      leftDocument.possibleDuplicateGroupId = possibleGroupId;
      leftDocument.possibleDuplicateReason = reason;
      rightDocument.possibleDuplicateOf = leftDocument.id;
      rightDocument.possibleDuplicateGroupId = possibleGroupId;
      rightDocument.possibleDuplicateReason = reason;
      break;
    }
  }

  const realGroups = groups
    .filter((group) => group.active && group.members.length >= 2)
    .sort((left, right) => left.canonical - right.canonical);
  const duplicateGroups = [];
  const duplicates = [];
  for (const group of realGroups) {
    const indices = group.members.slice().sort((left, right) => left - right);
    const canonical = list[indices[0]];
    const groupId = `dup-${duplicateGroups.length + 1}`;
    const hasChinese = indices.some((index) => {
      const lang = documentLanguage(list[index]);
      return lang === 'zh' || lang === 'mixed';
    });
    const hasEnglish = indices.some((index) => {
      const lang = documentLanguage(list[index]);
      return lang === 'en' || lang === 'mixed';
    });
    const bilingual = hasChinese && hasEnglish;

    for (const index of indices) {
      list[index].duplicateGroupId = groupId;
      list[index].bilingual = bilingual;
    }
    for (const index of indices.slice(1)) {
      const document = list[index];
      const kind = mergeReason[index] || exactKind(index, indices[0]);
      document.parseStatus = 'excluded';
      document.excludedReason = duplicateExcludedReason(kind, canonical.name);
      document.duplicateOf = canonical.id;
      document.duplicateGroupId = groupId;
      document.duplicateKind = kind;
      document.bilingual = bilingual;
      duplicates.push({ document, canonical, kind });
    }
    duplicateGroups.push({
      id: groupId,
      canonical,
      documents: indices.map((index) => list[index]),
      bilingual
    });
  }

  return {
    mergedCount: duplicates.length,
    groupCount: duplicateGroups.length,
    duplicateGroups,
    duplicates
  };
}

function addUniqueFailure(list, failure) {
  const key = `${failure.documentId || failure.documentName || ''}|${failure.stage || ''}`;
  if (!list.some((item) => `${item.documentId || item.documentName || ''}|${item.stage || ''}` === key)) {
    list.push(failure);
  }
}

function publicDocument(document) {
  return {
    id: document.id,
    name: document.name,
    hasPdf: Boolean(document.path),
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
    excludedReason: document.excludedReason || null,
    exclusionCode: document.exclusionCode || null,
    failureCode: document.failureCode || null,
    isNonResearch: document.isNonResearch === true,
    duplicateOf: document.duplicateOf || null,
    duplicateGroupId: document.duplicateGroupId || null,
    duplicateKind: document.duplicateKind || null,
    bilingual: document.bilingual === true,
    possibleDuplicateOf: document.possibleDuplicateOf || null,
    possibleDuplicateGroupId: document.possibleDuplicateGroupId || null,
    possibleDuplicateReason: document.possibleDuplicateReason || null
  };
}

function setJob(jobId, patch) {
  try {
    return jobs.updateJob(jobId, patch);
  } catch (error) {
    console.warn(`[m3] job update failed: ${(error && error.code) || 'JOB_UPDATE_FAILED'}`);
    return null;
  }
}

function saveMeta(projectId, jobId, meta) {
  try {
    store.updateJobMeta(projectId, jobId, meta);
  } catch (error) {
    console.warn(`[m3] job meta failed: ${(error && error.code) || 'JOB_META_FAILED'}`);
  }
}

function controlId(jobId) {
  return String(jobId === undefined || jobId === null ? '' : jobId).trim();
}

/**
 * In-process pause/continue/cancel state. This is intentionally not persisted:
 * a service restart cannot resume a paused worker, so recoverInterruptedJobs
 * marks paused/active jobs interrupted.
 */
function getControl(jobId, stepMode) {
  const id = controlId(jobId);
  if (!id) return null;
  let state = jobControls.get(id);
  if (!state) {
    state = {
      stepMode: stepMode === true,
      pauseRequested: false,
      cancelRequested: false,
      resumeRequested: false,
      waiter: null
    };
    jobControls.set(id, state);
  } else if (stepMode === true) {
    state.stepMode = true;
  }
  return state;
}

function dropControl(jobId) {
  const id = controlId(jobId);
  if (id) jobControls.delete(id);
}

function waitForControl(state) {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  state.waiter = { promise, resolve, resolved: false, action: null };
  state.resumeRequested = false;
  return state.waiter;
}

function resolveControl(waiter, action) {
  if (!waiter || waiter.resolved) return false;
  waiter.resolved = true;
  waiter.action = action;
  waiter.resolve(action);
  return true;
}

function canceledError(stage) {
  const error = new Error('任务已取消');
  error.code = 'JOB_CANCELED';
  error.stage = stage || 'jobs';
  return error;
}

function markJobCanceled(job, stage) {
  if (!job || !job.id) return;
  setJob(job.id, {
    status: 'canceled',
    stage: stage || job.stage || 'jobs',
    progress: Number(job.progress) || 0,
    error: null,
    finishedAt: nowIso()
  });
  if (!job.projectId) return;
  try {
    store.updateProject(job.projectId, { status: 'canceled' });
  } catch (error) {
    console.warn(`[m3] project cancel failed: ${(error && error.code) || 'PROJECT_UPDATE_FAILED'}`);
  }
  saveMeta(job.projectId, job.id, {
    pausedAtStage: null,
    canceledAt: nowIso(),
    canceled: true
  });
}

/**
 * Stage boundary gate. Step mode pauses at every boundary; one-click mode
 * pauses only after an explicit pause request. A cancel request always wins at
 * the next boundary. The completed stage/progress stay visible while paused.
 */
async function stageGate({ jobId, projectId, stage, progress, stepMode }) {
  const state = getControl(jobId, stepMode);
  if (!state) return;
  if (state.cancelRequested) throw canceledError(stage);
  if (stepMode !== true && !state.pauseRequested) return;

  state.pauseRequested = false;
  const waiter = waitForControl(state);
  setJob(jobId, { status: 'paused', stage, progress });
  saveMeta(projectId, jobId, { pausedAtStage: stage });
  const action = await waiter.promise;
  state.waiter = null;
  if (action === 'cancel' || state.cancelRequested) throw canceledError(stage);
  setJob(jobId, { status: 'running', stage, progress });
  saveMeta(projectId, jobId, { pausedAtStage: null });
}

/**
 * Resume a paused job. Only a pause waiter owned by this process can continue;
 * paused jobs restored from disk are not silently treated as running.
 */
function requestContinue(jobId) {
  const job = jobs.getJob(jobId);
  if (!job) throw m3Error('M3 job 不存在', 'JOB_NOT_FOUND', 'jobs');
  if (job.status !== 'paused') {
    throw m3Error('任务不在暂停状态，不能继续', 'JOB_NOT_PAUSED', 'jobs');
  }
  const state = jobControls.get(controlId(job.id));
  if (!state || !state.waiter) {
    throw m3Error(
      '任务已暂停，但当前进程没有可继续的控制句柄（不支持跨服务重启继续）',
      'JOB_NOT_PAUSED',
      'jobs'
    );
  }
  if (!state.resumeRequested && !resolveControl(state.waiter, 'continue')) {
    throw m3Error('任务暂停句柄已失效，不能继续', 'JOB_NOT_PAUSED', 'jobs');
  }
  state.resumeRequested = true;
  return { jobId: job.id, status: 'running' };
}

/**
 * Request a pause. It takes effect at the next stage boundary; queued/running
 * jobs are not marked paused until the worker actually reaches one.
 */
function requestPause(jobId) {
  const job = jobs.getJob(jobId);
  if (!job) throw m3Error('M3 job 不存在', 'JOB_NOT_FOUND', 'jobs');
  if (!CONTROLLABLE_STATUSES.has(job.status)) {
    throw m3Error('任务已结束，不能暂停', 'JOB_TERMINAL', 'jobs');
  }
  const state = getControl(job.id);
  if (job.status !== 'paused') state.pauseRequested = true;
  return {
    jobId: job.id,
    status: job.status,
    pauseRequested: job.status !== 'paused'
  };
}

/**
 * Request a cancel. Running jobs stop at the next boundary and end canceled
 * (never failed) without saving a result. Queued/paused jobs are marked
 * canceled immediately because they have no stage left to finish.
 */
function requestCancel(jobId) {
  const job = jobs.getJob(jobId);
  if (!job) throw m3Error('M3 job 不存在', 'JOB_NOT_FOUND', 'jobs');
  if (!CONTROLLABLE_STATUSES.has(job.status)) {
    throw m3Error('任务已结束，不能取消', 'JOB_TERMINAL', 'jobs');
  }
  const state = getControl(job.id);
  state.cancelRequested = true;
  if (state.waiter) resolveControl(state.waiter, 'cancel');
  let status = job.status;
  if (job.status === 'queued' || job.status === 'paused') {
    markJobCanceled(job, job.stage || job.status);
    status = 'canceled';
    // No waiter means no worker is about to wake; a later processJob call
    // sees the canceled status and exits before starting a new stage.
    if (!state.waiter) dropControl(job.id);
  }
  return { jobId: job.id, status, cancelRequested: true };
}

function isAnalyzable(document) {
  return Boolean(document && !document.parseError && !document.excludedReason && document.pages.length > 0);
}

function cardsByDocument(cards) {
  const map = new Map();
  for (const card of cards || []) map.set(String(card.documentId), card);
  return map;
}

function sortCardsByDocuments(documents, map) {
  const result = [];
  for (const document of documents) {
    const card = map.get(String(document.id));
    if (card) result.push(card);
  }
  return result;
}

function buildStats({
  documents, cards, gapResult, topics, feasibility: feasibilityEntries, stageMs, startedAt, input, warnings
}) {
  const analyzable = documents.filter(isAnalyzable);
  const duplicateGroupIds = new Set(
    documents
      .filter((document) => document.duplicateGroupId)
      .map((document) => document.duplicateGroupId)
  );
  const evidenceVerified = (gapResult.gaps || []).reduce(
    (sum, gap) => sum + ((gap.evidence && gap.evidence.length) || 0),
    0
  );
  return {
    documentsUploaded: input && input.fileCount ? input.fileCount : documents.length,
    documentsParsed: documents.filter((document) => !document.parseError).length,
    documentsAnalyzed: analyzable.length,
    documentsFailed: documents.filter((document) => document.parseError).length,
    documentsExcluded: documents.filter((document) => document.excludedReason).length,
    encryptedExcluded: documents.filter((document) => document.exclusionCode === EXCLUSION_CODES.ENCRYPTED).length,
    scannedExcluded: documents.filter((document) => document.exclusionCode === EXCLUSION_CODES.SCANNED).length,
    cidGarbledExcluded: documents.filter((document) => document.exclusionCode === EXCLUSION_CODES.CID_GARBLED).length,
    nonResearchExcluded: documents.filter((document) => document.exclusionCode === EXCLUSION_CODES.NON_RESEARCH).length,
    dedupMerged: documents.filter((document) => document.duplicateOf).length,
    duplicateGroups: duplicateGroupIds.size,
    possibleDuplicates: documents.filter((document) => document.possibleDuplicateGroupId).length,
    pages: documents.reduce((sum, document) => sum + (document.pageCount || 0), 0),
    textLength: documents.reduce((sum, document) => sum + (document.textLength || 0), 0),
    cards: cards.length,
    candidates: gapResult.stats ? gapResult.stats.candidates : 0,
    gaps: (gapResult.gaps || []).length,
    e3: (gapResult.e3 || []).length,
    topics: (topics || []).length,
    feasibility: Array.isArray(feasibilityEntries) ? feasibilityEntries.length : 0,
    evidenceVerified,
    evidenceRejected: gapResult.stats ? gapResult.stats.rejectedEvidence : 0,
    gapBatches: gapResult.batches || 0,
    warnings: warnings.length,
    stageMs,
    durationMs: Date.now() - startedAt
  };
}

/**
 * A16 non-research heuristic. Only the documented narrow terms are used:
 * filenames may contain 课件/课程/教学大纲/教学计划/教学课件/技术规范/
 * 标准规范/白皮书/产品说明书/招标文件; the first page may contain
 * 教学大纲/课程简介/课程安排/教学课件/Technical Specification/White Paper
 * (case-insensitive). Broad words such as 报告/政策/指南 are intentionally
 * not matched so normal research papers are not misclassified.
 */
function isNonResearchDocument(name, pageOneText) {
  if (NON_RESEARCH_NAME_RE.test(String(name || '').normalize('NFKC'))) return true;
  const text = String(pageOneText || '').normalize('NFKC').replace(/\s+/g, ' ');
  return NON_RESEARCH_TEXT_RE.test(text);
}

function hasCjkText(value) {
  return CJK_CHAR_RE.test(String(value || ''));
}

function cidGarbledTextStats(source) {
  const compact = documentFullText(source).replace(/\s/g, '');
  if (compact.length < CID_MIN_NON_WS_CHARS) return null;
  const suspicious = (compact.match(CID_SUSPICIOUS_CHAR_RE) || []).length;
  return { total: compact.length, suspicious, ratio: suspicious / compact.length };
}

/**
 * A16 CID-garbled text heuristic. Only a PDF whose filename contains CJK, whose
 * extracted text has zero CJK characters, and whose text is at least 200
 * non-whitespace characters can qualify; Latin-1/Latin Extended/Greek/Cyrillic/
 * U+FFFD characters must be >= 5% of those characters. This catches PDFs whose
 * CID fonts map Chinese glyphs to garbage Latin characters. A clean English
 * paper (even with a Chinese filename) has a near-zero ratio and is not hurt.
 */
function isCidGarbledDocument(name, source) {
  if (!hasCjkText(name)) return false;
  if ((Number(source && source.chineseChars) || 0) !== 0) return false;
  const stats = cidGarbledTextStats(source);
  return Boolean(stats && stats.ratio >= CID_MIN_SUSPICIOUS_RATIO);
}

/**
 * Classify one freshly parsed PDF.
 *
 * Order: encrypted -> real parse error -> scanned/no extractable text ->
 * CID-garbled -> non-research. The parse error is checked before the
 * scanned/CID/non-research branches so a damaged file is never silently
 * re-labelled; encrypted is checked first because parse.js reports it as an
 * error with isEncrypted. Only a real parse error keeps PDF_PARSE_FAILED;
 * every other outcome is excluded (or parsed) and must not enter
 * failedDocuments.
 */
function classifyParsedDocument({ name, parsed } = {}) {
  const source = parsed || {};
  if (source.isEncrypted) {
    return {
      parseStatus: 'excluded',
      excludedReason: ENCRYPTED_EXCLUDED_REASON,
      exclusionCode: EXCLUSION_CODES.ENCRYPTED,
      failureCode: null,
      parseError: null,
      isNonResearch: false
    };
  }
  if (source.error) {
    return {
      parseStatus: 'failed',
      excludedReason: null,
      exclusionCode: null,
      failureCode: PARSE_FAILURE_CODE,
      parseError: String(source.error),
      isNonResearch: false
    };
  }
  if (source.isScanned || (Number(source.textLength) || 0) === 0) {
    return {
      parseStatus: 'excluded',
      excludedReason: SCANNED_EXCLUDED_REASON,
      exclusionCode: EXCLUSION_CODES.SCANNED,
      failureCode: null,
      parseError: null,
      isNonResearch: false
    };
  }
  if (isCidGarbledDocument(name, source)) {
    return {
      parseStatus: 'excluded',
      excludedReason: CID_GARBLED_EXCLUDED_REASON,
      exclusionCode: EXCLUSION_CODES.CID_GARBLED,
      failureCode: null,
      parseError: null,
      isNonResearch: false
    };
  }
  if (isNonResearchDocument(name, firstPageText(source))) {
    return {
      parseStatus: 'excluded',
      excludedReason: NON_RESEARCH_EXCLUDED_REASON,
      exclusionCode: EXCLUSION_CODES.NON_RESEARCH,
      failureCode: null,
      parseError: null,
      isNonResearch: true
    };
  }
  return {
    parseStatus: 'parsed',
    excludedReason: null,
    exclusionCode: null,
    failureCode: null,
    parseError: null,
    isNonResearch: false
  };
}

function documentFailure(document) {
  if (!document || !document.parseError) return null;
  return {
    documentId: document.id,
    documentName: document.name,
    stage: 'parse',
    code: document.failureCode || PARSE_FAILURE_CODE,
    message: document.parseError
  };
}

function recordParseOutcome(document, warnings, failedDocuments) {
  const failure = documentFailure(document);
  if (failure) {
    addUniqueFailure(failedDocuments, failure);
    warnings.push(`${document.name} 解析失败：${document.parseError}`);
    return;
  }
  if (document.excludedReason) {
    const code = document.exclusionCode ? `（${document.exclusionCode}）` : '';
    warnings.push(`${document.name} 被排除${code}：${document.excludedReason}`);
  }
}

/**
 * Retry loads documents from the DB, which has no classification columns.
 * Rebuild the public codes from persisted flags/reasons so retry results keep
 * the same contract. Duplicate exclusions keep their duplicate reason and are
 * not counted as a classification code.
 */
function ensureClassificationFields(document) {
  if (!document) return document;
  if (document.parseError) {
    if (!document.failureCode) document.failureCode = PARSE_FAILURE_CODE;
  } else if (document.excludedReason && !/^重复文献：/.test(String(document.excludedReason))) {
    if (!document.exclusionCode) {
      if (document.isEncrypted) {
        document.exclusionCode = EXCLUSION_CODES.ENCRYPTED;
      } else if (document.isScanned) {
        document.exclusionCode = EXCLUSION_CODES.SCANNED;
      } else if (
        document.excludedReason === CID_GARBLED_EXCLUDED_REASON ||
        isCidGarbledDocument(document.name, document)
      ) {
        document.exclusionCode = EXCLUSION_CODES.CID_GARBLED;
      } else if (
        document.excludedReason === NON_RESEARCH_EXCLUDED_REASON ||
        (document.excludedReason === '已排除' &&
          isNonResearchDocument(document.name, firstPageText(document)))
      ) {
        document.exclusionCode = EXCLUSION_CODES.NON_RESEARCH;
      }
    }
  }
  if (typeof document.isNonResearch !== 'boolean') {
    document.isNonResearch = document.exclusionCode === EXCLUSION_CODES.NON_RESEARCH;
  }
  return document;
}

async function parseUploads({ files, projectId, jobId, warnings, failedDocuments, stageMs }) {
  const parseStart = Date.now();
  const documents = [];
  let totalPages = 0;
  let totalBytes = 0;
  const input = { fileCount: files.length, totalBytes: 0 };

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const name = file.originalname || file.name || `document-${index + 1}.pdf`;
    totalBytes += Number(file.size) || (file.buffer ? file.buffer.length : 0);
    const documentId = makeId('doc');
    const parsed = await parsePdfBuffer(file.buffer);
    totalPages += parsed.pageCount || 0;
    validatePageCount(totalPages);
    const storedPath = writeOriginalPdf(projectId, documentId, file.buffer);
    if (file.buffer && !storedPath) {
      warnings.push(`${name} 的原始 PDF 保存失败，仍继续解析文本；原文打开将不可用。`);
    }

    const classification = classifyParsedDocument({ name, parsed });
    const document = {
      id: documentId,
      projectId,
      name,
      path: storedPath,
      size: file.size || (file.buffer ? file.buffer.length : 0),
      sha256: file.buffer ? crypto.createHash('sha256').update(file.buffer).digest('hex') : null,
      pageCount: parsed.pageCount || 0,
      textLength: parsed.textLength || 0,
      chineseChars: parsed.chineseChars || 0,
      latinChars: parsed.latinChars || 0,
      lang: languageOf(parsed.chineseChars || 0, parsed.latinChars || 0),
      sample: parsed.sample || '',
      isScanned: Boolean(parsed.isScanned),
      isEncrypted: Boolean(parsed.isEncrypted),
      pages: parsed.pages || [],
      parseError: classification.parseError,
      excludedReason: classification.excludedReason,
      exclusionCode: classification.exclusionCode,
      failureCode: classification.failureCode,
      isNonResearch: classification.isNonResearch,
      extractionError: null,
      extractionErrorCode: null,
      parseStatus: classification.parseStatus
    };
    store.saveDocument(document);
    if (document.pages.length) store.savePages(document.id, document.pages);
    recordParseOutcome(document, warnings, failedDocuments);

    documents.push(document);
    input.totalBytes = totalBytes;
    setJob(jobId, {
      stage: 'parse',
      progress: Math.min(0.28, 0.02 + 0.26 * ((index + 1) / files.length))
    });
    saveMeta(projectId, jobId, {
      warnings,
      failedDocuments,
      input: {
        fileCount: files.length,
        totalBytes,
        parsed: documents.filter((doc) => !doc.parseError).length,
        totalPages
      }
    });
    if (file.buffer) file.buffer = null;
  }

  // A13/D-11: deduplicate after all files are parsed and before any extraction.
  // Duplicate documents stay in the result for group display but are excluded
  // from isAnalyzable; possible duplicates stay analyzable and are only marked.
  const dedup = deduplicateDocuments(documents);
  const dedupKindLabels = {
    sha256: '文件相同（SHA-256）',
    doi: 'DOI 相同',
    title: '标题高度相似',
    text: '全文高度相似'
  };
  for (const entry of dedup.duplicates) {
    store.updateDocumentStatus(entry.document.id, 'excluded', entry.document.excludedReason);
    const kindLabel = dedupKindLabels[entry.kind] || '重复';
    warnings.push(
      `${entry.document.name} 与「${entry.canonical.name}」${kindLabel}，已合并，不重复分析。`
    );
  }
  if (dedup.mergedCount > 0) {
    saveMeta(projectId, jobId, {
      warnings,
      failedDocuments,
      input: {
        fileCount: files.length,
        totalBytes,
        parsed: documents.filter((doc) => !doc.parseError).length,
        totalPages
      }
    });
  }

  stageMs.parse = Date.now() - parseStart;
  input.totalPages = totalPages;
  return { documents, input };
}

function addParseWarnings(documents, warnings, failedDocuments) {
  for (const document of documents) {
    ensureClassificationFields(document);
    recordParseOutcome(document, warnings, failedDocuments);
  }
}

async function extractCardsForJob({
  documents, existingCards, projectId, jobId, warnings, failedDocuments, stageMs, chat
}) {
  const extractStart = Date.now();
  const cardMap = cardsByDocument(existingCards);
  const analyzable = documents.filter(isAnalyzable);
  const needed = analyzable.filter((document) => !cardMap.has(String(document.id)));

  if (needed.length) {
    const newCards = await pipeline.extractCards(needed, {
      concurrency: EXTRACT_CONCURRENCY,
      chat: chat || chat3,
      onCard: async (card, document) => {
        store.saveCard(card, {
          model: process.env.LLM_MODEL || null,
          version: 'm3-v0.1'
        });
        store.updateDocumentStatus(document.id, 'extracted', null);
        document.extractionError = null;
        document.extractionErrorCode = null;
      },
      onFailure: async (document, failure) => {
        store.updateDocumentStatus(document.id, 'extract_failed', failure.message);
        addUniqueFailure(failedDocuments, {
          documentId: document.id,
          documentName: document.name,
          stage: 'extract',
          code: failure.code || 'EXTRACT_FAILED',
          message: failure.message
        });
        warnings.push(`${document.name} 抽取失败：${failure.message}`);
      },
      onProgress: async (progress) => {
        setJob(jobId, {
          stage: 'extract',
          progress: Math.min(0.58, 0.30 + 0.28 * (progress.completed / Math.max(1, progress.total)))
        });
        saveMeta(projectId, jobId, { warnings, failedDocuments });
      }
    });
    for (const card of newCards) cardMap.set(String(card.documentId), card);
  }

  const cards = sortCardsByDocuments(analyzable, cardMap);
  if (cards.length === 0) {
    throw m3Error('没有成功的文献卡，无法继续缺口分析', 'NO_CARDS', 'extract');
  }
  stageMs.extract = Date.now() - extractStart;
  setJob(jobId, { stage: 'extract', progress: 0.58 });
  saveMeta(projectId, jobId, { warnings, failedDocuments });
  return cards;
}

async function detectGapsForJob({
  documents, cards, projectId, jobId, warnings, failedDocuments, stageMs, chat
}) {
  const gapStart = Date.now();
  const map = cardsByDocument(cards);
  const docsWithCards = documents.filter((document) => isAnalyzable(document) && map.has(String(document.id)));
  if (docsWithCards.length === 0) {
    throw m3Error('没有可用的文献卡，无法识别缺口', 'NO_CARDS', 'gaps');
  }

  const batches = pipeline.buildGapBatches(docsWithCards, cards, { maxDocs: GAP_BATCH_DOCS });
  const rawCandidates = [];
  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index];
    const batchIds = new Set(batch.map((document) => String(document.id)));
    const batchCards = cards.filter((card) => batchIds.has(String(card.documentId)));
    try {
      const candidates = await pipeline.collectGapCandidates(batch, batchCards, { chat: chat || chat3 });
      rawCandidates.push(...candidates);
    } catch (error) {
      const code = error && error.code;
      if (RETRYABLE_CODES.has(code)) throw error;
      warnings.push(`缺口批次 ${index + 1}/${batches.length} 未完成：${safeMessage(error)}`);
    }
    setJob(jobId, {
      stage: 'gaps',
      progress: Math.min(0.80, 0.60 + 0.20 * ((index + 1) / Math.max(1, batches.length)))
    });
    saveMeta(projectId, jobId, { warnings, failedDocuments });
  }

  if (rawCandidates.length === 0) {
    throw m3Error('所有缺口批次均未返回候选，未伪造缺口', 'NO_VALID_GAPS', 'gaps');
  }

  const merged = pipeline.mergeGapCandidates(rawCandidates);
  const result = pipeline.evaluateGapCandidates(docsWithCards, merged, { maxGaps: MAX_M3_GAPS });
  if (merged.length < 3) {
    warnings.push(`合并后只有 ${merged.length} 条候选缺口（目标 3–10/批）；未凑数。`);
  }
  if (merged.length > MAX_M3_GAPS) {
    warnings.push(`合并后有 ${merged.length} 条候选缺口，仅校验前 ${MAX_M3_GAPS} 条。`);
  }
  if (result.gaps.length === 0 && result.e3.length === 0) {
    throw m3Error('没有通过证据校验的缺口，已全部剔除；未伪造缺口。', 'NO_VALID_GAPS', 'gaps');
  }
  if (result.gaps.length === 0) {
    throw m3Error(`没有满足证据规则的正式缺口（E3 ${result.e3.length} 条）；未伪造正式缺口。`, 'NO_FORMAL_GAPS', 'gaps');
  }

  const saved = store.saveGaps(projectId, result.gaps, result.e3);
  stageMs.gaps = Date.now() - gapStart;
  saveMeta(projectId, jobId, { warnings, failedDocuments });
  return {
    gaps: result.gaps,
    e3: result.e3,
    stats: result.stats,
    displayToDb: saved.displayToDb,
    batches: batches.length
  };
}

async function processJob({ jobId, projectId, files, mode }, options = {}) {
  const baseJob = jobs.getJob(jobId);
  if (!baseJob) return;
  let baseMeta = null;
  try {
    baseMeta = store.getJobMeta(projectId, jobId) || {};
  } catch (_) {
    baseMeta = {};
  }
  const stepMode = (options && options.stepMode === true) || baseMeta.stepMode === true;
  const control = getControl(jobId, stepMode);
  if (baseJob.status === 'canceled' || baseJob.status === 'interrupted') {
    dropControl(jobId);
    pendingUploads.delete(jobId);
    if (files) files.length = 0;
    return;
  }
  if (stepMode && baseMeta.stepMode !== true) {
    baseMeta.stepMode = true;
    saveMeta(projectId, jobId, { stepMode: true });
  }
  const chat = options && typeof options.chat === 'function' ? options.chat : chat3;
  const startedAt = Date.now();
  const stageMs = { parse: 0, extract: 0, gaps: 0, topics: 0, feasibility: 0 };
  const warnings = [];
  const failedDocuments = [];
  let documents = [];
  let cards = [];
  let input = { fileCount: 0, totalBytes: 0, totalPages: 0, parsed: 0 };
  let currentStage = mode === 'retry' ? 'extract' : 'parse';
  let progress = mode === 'retry' ? 0.30 : 0.01;

  try {
    setJob(jobId, {
      status: 'running',
      stage: currentStage,
      progress,
      error: null,
      startedAt: nowIso()
    });
    if (control && control.cancelRequested) throw canceledError(currentStage);
    store.updateProject(projectId, { status: 'analyzing' });
    saveMeta(projectId, jobId, {
      warnings,
      failedDocuments,
      mode,
      startedAt: nowIso()
    });

    if (mode === 'upload') {
      const parsed = await parseUploads({
        files,
        projectId,
        jobId,
        warnings,
        failedDocuments,
        stageMs
      });
      documents = parsed.documents;
      input = parsed.input;
    } else {
      const loaded = store.loadProjectContext(projectId);
      documents = loaded.documents;
      cards = loaded.cards;
      input = {
        fileCount: documents.length,
        totalBytes: documents.reduce((sum, document) => sum + (document.size || 0), 0),
        totalPages: documents.reduce((sum, document) => sum + (document.pageCount || 0), 0),
        parsed: documents.filter((document) => !document.parseError).length
      };
      addParseWarnings(documents, warnings, failedDocuments);
      stageMs.parse = 0;
      setJob(jobId, { stage: 'extract', progress: 0.30 });
      saveMeta(projectId, jobId, { warnings, failedDocuments, input });
    }

    const analyzable = documents.filter(isAnalyzable);
    if (analyzable.length === 0) {
      throw m3Error('没有可分析的文献：全部为损坏、加密、扫描件或无可提取文本。', 'NO_ANALYZABLE_DOCUMENTS', 'parse');
    }

    if (mode === 'upload') {
      // Documents/pages are already persisted, so a paused upload can resume
      // from memory without parsing the PDFs again.
      await stageGate({ jobId, projectId, stage: 'parse', progress: 0.28, stepMode });
    }

    currentStage = 'extract';
    setJob(jobId, { stage: 'extract', progress: Math.max(0.30, progress) });
    cards = await extractCardsForJob({
      documents,
      existingCards: cards,
      projectId,
      jobId,
      warnings,
      failedDocuments,
      stageMs,
      chat
    });

    await stageGate({ jobId, projectId, stage: 'extract', progress: 0.58, stepMode });

    currentStage = 'gaps';
    // A retry regenerates gaps/topics/feasibility. Remove only the previous
    // analysis rows; documents, pages, cards, old results and jobs stay.
    if (mode === 'retry') {
      store.clearProjectAnalysis(projectId);
    }
    setJob(jobId, { stage: 'gaps', progress: 0.60 });
    const gapResult = await detectGapsForJob({
      documents,
      cards,
      projectId,
      jobId,
      warnings,
      failedDocuments,
      stageMs,
      chat
    });

    await stageGate({ jobId, projectId, stage: 'gaps', progress: 0.84, stepMode });

    currentStage = 'topics';
    setJob(jobId, { stage: 'topics', progress: 0.84 });
    const topicsStart = Date.now();
    const topics = await pipeline.generateTopics(gapResult.gaps, { chat });
    const topicIdMap = store.saveTopics(projectId, topics, gapResult.displayToDb, documents);
    stageMs.topics = Date.now() - topicsStart;

    await stageGate({ jobId, projectId, stage: 'topics', progress: 0.92, stepMode });

    currentStage = 'feasibility';
    setJob(jobId, { stage: 'feasibility', progress: 0.92 });
    const feasibilityStart = Date.now();
    const feasibilityResult = await feasibility.evaluateFeasibility(
      {
        topics,
        gaps: gapResult.gaps,
        documents,
        cards
      },
      { chat }
    );
    const feasibilityEntries = feasibilityResult && Array.isArray(feasibilityResult.feasibility)
      ? feasibilityResult.feasibility
      : null;
    if (!feasibilityEntries) {
      throw m3Error(
        '可行性评估未返回结果数组，未写入任何评分。',
        'FEASIBILITY_INCOMPLETE',
        'feasibility'
      );
    }
    if (feasibilityEntries.length !== topics.length) {
      throw m3Error(
        `可行性结果数量（${feasibilityEntries.length}）与选题数量（${topics.length}）不一致，未写入结果。`,
        'FEASIBILITY_INCOMPLETE',
        'feasibility'
      );
    }
    stageMs.feasibility = Date.now() - feasibilityStart;
    try {
      store.saveFeasibility(projectId, feasibilityEntries, topicIdMap);
    } catch (error) {
      throw m3Error(
        `可行性结果写入数据库失败：${safeMessage(error)}`,
        (error && error.code) || 'FEASIBILITY_PERSIST_FAILED',
        'feasibility'
      );
    }

    // Last gate: a cancel here must not replace the previous stored result.
    await stageGate({ jobId, projectId, stage: 'feasibility', progress: 0.98, stepMode });

    const stats = buildStats({
      documents,
      cards,
      gapResult,
      topics,
      feasibility: feasibilityEntries,
      stageMs,
      startedAt,
      input,
      warnings
    });
    const result = {
      documents: documents.map(publicDocument),
      cards,
      gaps: gapResult.gaps,
      e3: gapResult.e3,
      topics,
      feasibility: feasibilityEntries,
      stats,
      warnings
    };

    store.saveResult(projectId, jobId, result, {
      warnings,
      failedDocuments,
      input,
      stageMs,
      mode
    });
    store.updateProject(projectId, { status: 'ready' });
    setJob(jobId, {
      status: 'succeeded',
      stage: 'done',
      progress: 1,
      error: null,
      finishedAt: nowIso()
    });
    saveMeta(projectId, jobId, {
      warnings,
      failedDocuments,
      input,
      stageMs,
      completedAt: nowIso()
    });
  } catch (error) {
    if (error && error.code === 'JOB_CANCELED') {
      const stage = error.stage || currentStage;
      const current = jobs.getJob(jobId) || baseJob;
      markJobCanceled(current, stage);
      saveMeta(projectId, jobId, {
        warnings,
        failedDocuments,
        input,
        stageMs,
        canceledAt: nowIso(),
        pausedAtStage: null
      });
      console.warn(`[m3] job=${jobId} canceled stage=${stage}`);
      return;
    }
    const stage = (error && error.stage) || currentStage;
    const code = (error && error.code) || 'M3_PIPELINE_ERROR';
    const message = safeMessage(error);
    warnings.push(`任务失败（${stage}/${code}）：${message}`);
    setJob(jobId, {
      status: 'failed',
      stage,
      error: `${code}: ${message}`,
      finishedAt: nowIso()
    });
    try { store.updateProject(projectId, { status: 'failed' }); } catch (_) { /* ignore */ }
    saveMeta(projectId, jobId, { warnings, failedDocuments, input, stageMs, error: message });
    console.error(`[m3] job=${jobId} failed stage=${stage} code=${code}`);
  } finally {
    pendingUploads.delete(jobId);
    dropControl(jobId);
    if (files) files.length = 0;
  }
}

function schedule(jobId, projectId, files, mode) {
  setImmediate(() => {
    processJob({ jobId, projectId, files, mode }).catch((error) => {
      console.error(`[m3] worker crashed code=${(error && error.code) || 'UNKNOWN'}`);
    });
  });
}

/**
 * Start an already-created upload job. The HTTP layer defers this until the
 * activation code deduction has succeeded, so a failed deduction never calls
 * the LLM.
 */
function scheduleJob(jobId, projectId, files, mode) {
  schedule(jobId, projectId, files, mode);
}

function discardPendingUpload(jobId) {
  pendingUploads.delete(String(jobId || '').trim());
}

function createUploadJob(files, options = {}) {
  validateFiles(files);
  const stepMode = options.stepMode === true;
  const project = store.createProject({
    jobId: null,
    name: projects.resolveNewProjectName(options.name)
  });
  const job = jobs.createJob({
    projectId: project.id,
    stage: 'queued',
    status: 'queued',
    progress: 0
  });
  getControl(job.id, stepMode);
  store.updateProject(project.id, {
    status: 'queued',
    settings: { initialJobId: job.id }
  });
  const totalBytes = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  store.updateJobMeta(project.id, job.id, {
    warnings: [],
    failedDocuments: [],
    stepMode,
    input: { fileCount: files.length, totalBytes, totalPages: 0, parsed: 0 }
  });
  pendingUploads.set(job.id, files);
  (options.schedule || schedule)(job.id, project.id, files, 'upload');
  return { jobId: job.id, projectId: project.id };
}

function createRetryJob(sourceJob, options = {}) {
  const projectId = sourceJob.projectId;
  if (!projectId) {
    throw m3Error('原任务没有 projectId，无法重试', 'NO_PROJECT', 'jobs');
  }
  const project = store.getProject(projectId);
  if (!project) {
    throw m3Error('项目不存在，无法重试', 'PROJECT_NOT_FOUND', 'jobs');
  }
  const activeJob = jobs.listJobsByProject(projectId)
    .find((job) => job.status === 'queued' || job.status === 'running' || job.status === 'paused');
  if (activeJob) {
    throw m3Error('项目已有排队或运行中的任务（含暂停中），不能重复启动', 'JOB_CONFLICT', 'jobs');
  }
  const loaded = store.loadProjectContext(projectId);
  const analyzable = loaded.documents.filter(isAnalyzable);
  if (analyzable.length === 0) {
    throw m3Error('没有可重试的已解析页面；请重新上传原始 PDF。', 'NO_PAGES_TO_RETRY', 'jobs');
  }
  const job = jobs.createJob({
    projectId,
    stage: 'queued',
    status: 'queued',
    progress: 0
  });
  getControl(job.id, false);
  store.updateJobMeta(projectId, job.id, {
    warnings: [],
    failedDocuments: [],
    stepMode: false,
    retryOf: sourceJob.id,
    input: {
      fileCount: loaded.documents.length,
      totalBytes: loaded.documents.reduce((sum, document) => sum + (document.size || 0), 0),
      totalPages: loaded.documents.reduce((sum, document) => sum + (document.pageCount || 0), 0),
      parsed: loaded.documents.filter((document) => !document.parseError).length
    }
  });
  (options.schedule || schedule)(job.id, projectId, null, 'retry');
  return { jobId: job.id, projectId };
}

function getJobPayload(jobId) {
  const job = jobs.getJob(jobId);
  if (!job) return null;
  let project = null;
  let meta = null;
  let result = null;
  if (job.projectId) {
    project = store.getProject(job.projectId);
    meta = store.getJobMeta(job.projectId, job.id);
    result = store.getJobResult(job.projectId, job.id);
  }
  const warnings = meta && Array.isArray(meta.warnings) ? meta.warnings : [];
  const failedDocuments = meta && Array.isArray(meta.failedDocuments) ? meta.failedDocuments : [];
  const stepMode = Boolean(meta && meta.stepMode === true);
  const pausedAtStage = meta && typeof meta.pausedAtStage === 'string' && meta.pausedAtStage
    ? meta.pausedAtStage
    : null;
  const control = jobControls.get(controlId(job.id));
  // Status alone is not enough: retry must have persisted analyzable pages.
  const retryable = canRetryJob(job, meta) && hasRetryablePages(job.projectId);
  // Old M3 results predate original-PDF storage; expose hasPdf=false rather
  // than inventing a file that does not exist.
  const normalizedResult = result && Array.isArray(result.documents)
    ? {
        ...result,
        documents: result.documents.map((document) => {
          if (!document || typeof document !== 'object') return document;
          const { path: _storedPath, ...safeDocument } = document;
          return {
            ...safeDocument,
            hasPdf: document.hasPdf === true
          };
        })
      }
    : result;
  return {
    job: {
      ...job,
      warnings,
      failedDocuments,
      resultAvailable: Boolean(result),
      retryable,
      stepMode,
      canContinue: job.status === 'paused' && Boolean(control && control.waiter),
      canPause: job.status === 'queued' || job.status === 'running',
      canCancel: CONTROLLABLE_STATUSES.has(job.status),
      pausedAtStage
    },
    result: normalizedResult,
    warnings,
    failedDocuments,
    project
  };
}

function recoverInterruptedJobs() {
  let count = 0;
  let active = [];
  jobControls.clear();
  try {
    active = jobs.listJobsByStatus(['queued', 'running', 'paused']);
  } catch (error) {
    console.warn(`[m3] 无法读取未完成任务：${(error && error.code) || 'DB_READ_FAILED'}`);
    return 0;
  }
  for (const job of active) {
    if (!job.projectId) continue;
    try {
      const project = store.getProject(job.projectId);
      if (!project || !project.settings || project.settings.mode !== 'm3') continue;
      jobs.updateJob(job.id, {
        status: 'interrupted',
        error: '服务重启，任务已中断；不支持跨重启继续，可重新触发未完成阶段',
        finishedAt: nowIso()
      });
      store.updateProject(job.projectId, { status: 'interrupted' });
      const meta = store.getJobMeta(job.projectId, job.id) || {};
      store.updateJobMeta(job.projectId, job.id, {
        warnings: (meta.warnings || []).concat([
          '服务重启，任务已中断；不支持跨重启继续，可重新触发未完成阶段'
        ]),
        pausedAtStage: null,
        interrupted: true
      });
      count += 1;
    } catch (error) {
      console.warn(`[m3] 中断标记失败 job=${job.id} code=${(error && error.code) || 'UNKNOWN'}`);
    }
  }
  return count;
}

module.exports = {
  EXTRACT_CONCURRENCY,
  GAP_BATCH_DOCS,
  MAX_M3_GAPS,
  MAX_M3_PAGES,
  MAX_M3_FILES,
  MAX_FILE_SIZE,
  MAX_TOTAL_SIZE,
  LLM_RETRIES,
  LLM_TIMEOUT_MS,
  validateFiles,
  validatePageCount,
  canRetryJob,
  PARSE_FAILURE_CODE,
  EXCLUSION_CODES,
  classifyParsedDocument,
  isNonResearchDocument,
  documentFailure,
  ensureClassificationFields,
  deduplicateDocuments,
  extractDoiFromText,
  normalizeDoi,
  extractTitleFromText,
  normalizeComparableText,
  titleSimilarity,
  textSimilarity,
  publicDocument,
  buildStats,
  createUploadJob,
  createRetryJob,
  getJobPayload,
  getDocumentFile,
  resolveDocumentPath,
  scheduleJob,
  discardPendingUpload,
  requestContinue,
  requestPause,
  requestCancel,
  recoverInterruptedJobs,
  processJob
};
