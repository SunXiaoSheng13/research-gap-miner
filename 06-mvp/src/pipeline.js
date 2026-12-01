'use strict';

/**
 * M1 core pipeline: structured cards -> evidence-graded gaps -> topics.
 *
 * Every LLM-produced quote is matched against the original page text using a
 * normalised comparison. Unverified quotes are flagged and never enter formal
 * gap evidence. The server never invents cards, gaps, evidence or topics.
 */

const { chatJson, LlmError } = require('./llm');

const GAP_TYPES = ['方法', '数据', '场景', '验证', '应用'];
const LEVELS = ['E1', 'E2', 'E3'];
const SCOPES = ['偏大', '适中', '偏小'];
const MIN_QUOTE_MATCH_CHARS = 8;
const MAX_QUOTE_CHARS = 1200;
const MAX_CARD_EVIDENCE = 8;
const MAX_GAP_EVIDENCE = 12;
const MAX_GAPS = 10;
const MAX_TOPICS = 5;
const MIN_TOPICS = 3;
const EXTRACT_CONTEXT_CHARS = 45000;
const GAP_CONTEXT_CHARS = 65000;
const GAP_SCORE_FORMULA = '证据权重×log2(1+文献数)×相关性';
const RELEVANCE_DEFAULT = 1;
const SCORE_EPSILON = 1e-9;

class PipelineError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'PipelineError';
    this.code = options.code || 'PIPELINE_ERROR';
    this.stage = options.stage || 'pipeline';
    this.details = options.details || null;
  }
}

function schemaError(message, stage) {
  return new PipelineError(`LLM 输出结构不符合约定：${message}`, {
    code: 'PIPELINE_SCHEMA',
    stage
  });
}

function clip(value, maxLength) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function assertObject(value, path, stage) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw schemaError(`${path} 应为对象`, stage);
  }
  return value;
}

function readString(object, key, path, stage) {
  const value = object[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw schemaError(`${path}.${key} 应为字符串`, stage);
  }
  return value.trim();
}

function readStringArray(value, path, stage) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw schemaError(`${path} 应为数组`, stage);
  }
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw schemaError(`${path} 的每一项应为字符串`, stage);
    }
    const text = item.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function normalizeForMatch(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[­​-‍﻿]/g, '')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .toLowerCase()
    .replace(/[\s　]+/g, '')
    .replace(/[\p{P}\p{S}]+/gu, '');
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^.*[\\/]/, '');
}

function normalizeGapType(value) {
  const text = String(value || '').trim();
  const map = {
    方法: '方法',
    method: '方法',
    方法缺位: '方法',
    数据: '数据',
    data: '数据',
    场景: '场景',
    scenario: '场景',
    验证: '验证',
    validation: '验证',
    evaluation: '验证',
    应用: '应用',
    application: '应用',
    应用研究: '应用'
  };
  return map[text] || map[text.toLowerCase()] || '';
}

function normalizeLevel(value) {
  const text = String(value || '').trim().toUpperCase();
  return LEVELS.includes(text) ? text : '';
}

function normalizeScope(value) {
  const text = String(value || '').trim();
  const map = {
    偏大: '偏大',
    大: '偏大',
    过宽: '偏大',
    适中: '适中',
    中: '适中',
    中等: '适中',
    合适: '适中',
    偏小: '偏小',
    小: '偏小',
    过窄: '偏小'
  };
  return map[text] || '';
}

/**
 * Resolve the per-gap relevance factor (D-21). There is no keyword UI yet, so
 * the default is 1. The option may be a number or a function of the gap so a
 * future project-keyword feature can supply per-gap values without changing
 * the score shape. Invalid values fall back to 1; 0 is a legal no-match score.
 */
function resolveRelevance(option, gap) {
  let value = option;
  if (typeof value === 'function') {
    try {
      value = value(gap);
    } catch (_) {
      return RELEVANCE_DEFAULT;
    }
  }
  if (typeof value === 'string' && value.trim()) value = Number(value.trim());
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : RELEVANCE_DEFAULT;
}

function toPageNumber(value) {
  if (Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const number = Number(value.trim());
    return number > 0 ? number : null;
  }
  return null;
}

function getDocumentName(document, index = 0) {
  return String(document && (document.name || document.fileName) || `文献${index + 1}`).trim();
}

function getDocumentId(document, index = 0) {
  return String(document && document.id || `doc-${index + 1}`);
}

function getDocumentPages(document) {
  const pages = document && Array.isArray(document.pages) ? document.pages : [];
  return pages
    .map((page, index) => ({
      page: toPageNumber(page && page.page) || index + 1,
      text: String(page && page.text || '')
    }))
    .filter((page) => page.text.length > 0);
}

function findDocument(documents, name) {
  const target = normalizeName(name);
  if (!target) return null;
  const exact = documents.find((document, index) => normalizeName(getDocumentName(document, index)) === target);
  if (exact) return exact;

  const withoutPdf = target.replace(/\.pdf$/i, '');
  const candidates = documents.filter((document, index) => {
    const candidate = normalizeName(getDocumentName(document, index)).replace(/\.pdf$/i, '');
    return candidate === withoutPdf;
  });
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * Match a quote against page text. Whitespace/full-width/punctuation are
 * normalised. If the requested page misses, all pages are searched once.
 *
 * @returns {{verified:boolean,page:number|null,requestedPage:number|null,
 *            quote:string,matchType:string,reason?:string}}
 */
function matchQuoteInDocument(document, quote, requestedPage) {
  const requested = toPageNumber(requestedPage);
  const rawQuote = typeof quote === 'string' ? quote.trim() : '';
  const normalizedQuote = normalizeForMatch(rawQuote);

  if (!rawQuote) {
    return {
      verified: false,
      page: requested,
      requestedPage: requested,
      quote: '',
      matchType: 'none',
      reason: 'QUOTE_EMPTY'
    };
  }
  if (/\.{3}|…/.test(rawQuote)) {
    return {
      verified: false,
      page: requested,
      requestedPage: requested,
      quote: rawQuote,
      matchType: 'none',
      reason: 'QUOTE_HAS_ELLIPSIS'
    };
  }
  if (normalizedQuote.length < MIN_QUOTE_MATCH_CHARS) {
    return {
      verified: false,
      page: requested,
      requestedPage: requested,
      quote: rawQuote,
      matchType: 'none',
      reason: 'QUOTE_TOO_SHORT'
    };
  }
  if (normalizedQuote.length > MAX_QUOTE_CHARS) {
    return {
      verified: false,
      page: requested,
      requestedPage: requested,
      quote: rawQuote,
      matchType: 'none',
      reason: 'QUOTE_TOO_LONG'
    };
  }

  const pages = getDocumentPages(document);
  const pageMap = new Map();
  for (const page of pages) {
    if (!pageMap.has(page.page)) pageMap.set(page.page, page.text);
  }

  if (requested && pageMap.has(requested)) {
    if (normalizeForMatch(pageMap.get(requested)).includes(normalizedQuote)) {
      return {
        verified: true,
        page: requested,
        requestedPage: requested,
        quote: rawQuote,
        matchType: 'page'
      };
    }
  }

  const ordered = Array.from(pageMap.keys()).sort((a, b) => a - b);
  for (const pageNo of ordered) {
    if (normalizeForMatch(pageMap.get(pageNo)).includes(normalizedQuote)) {
      return {
        verified: true,
        page: pageNo,
        requestedPage: requested,
        quote: rawQuote,
        matchType: 'relocated'
      };
    }
  }

  return {
    verified: false,
    page: requested,
    requestedPage: requested,
    quote: rawQuote,
    matchType: 'none',
    reason: 'QUOTE_NOT_FOUND'
  };
}

function normalizeEvidenceItem(item, document) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const quote = typeof item.quote === 'string' ? item.quote.trim() : '';
  if (!quote) return null;
  const requestedPage = toPageNumber(item.page);
  const match = matchQuoteInDocument(document, quote, requestedPage);
  const result = {
    page: match.page,
    requestedPage,
    quote,
    verified: match.verified,
    matchType: match.matchType
  };
  if (!match.verified && match.reason) result.reason = match.reason;
  return result;
}

function normalizeEvidenceList(value, document, path, stage) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw schemaError(`${path} 应为数组`, stage);
  }
  const result = [];
  for (const item of value) {
    if (result.length >= MAX_CARD_EVIDENCE) break;
    const normalized = normalizeEvidenceItem(item, document);
    if (normalized) result.push(normalized);
  }
  return result;
}

/**
 * Validate and normalise one extraction response against the source document.
 */
function normalizeCard(rawValue, document) {
  const raw = assertObject(rawValue, 'card', 'extract');
  const candidate = raw.card && typeof raw.card === 'object' && !Array.isArray(raw.card) && !raw.research_question
    ? raw.card
    : raw;

  const card = {
    documentId: getDocumentId(document),
    documentName: getDocumentName(document),
    research_question: readString(candidate, 'research_question', 'card', 'extract'),
    method: readString(candidate, 'method', 'card', 'extract'),
    data: readString(candidate, 'data', 'card', 'extract'),
    scenario: readString(candidate, 'scenario', 'card', 'extract'),
    conclusion: readString(candidate, 'conclusion', 'card', 'extract'),
    limitations: normalizeEvidenceList(candidate.limitations, document, 'card.limitations', 'extract'),
    future_work: normalizeEvidenceList(candidate.future_work, document, 'card.future_work', 'extract'),
    keywords: []
  };

  const keywords = readStringArray(candidate.keywords, 'card.keywords', 'extract');
  card.keywords = keywords.slice(0, 20);
  return card;
}

function pagePriorityIndexes(pages, firstCount, lastCount) {
  const indexes = new Set();
  for (let index = 0; index < Math.min(firstCount, pages.length); index += 1) {
    indexes.add(index);
  }
  for (let index = Math.max(0, pages.length - lastCount); index < pages.length; index += 1) {
    indexes.add(index);
  }
  const focus = /limitation|future|further|conclusion|discussion|局限|不足|展望|结论|讨论|未来/i;
  pages.forEach((page, index) => {
    if (focus.test(page.text)) indexes.add(index);
  });
  return Array.from(indexes).sort((a, b) => a - b);
}

function buildExtractionContext(document) {
  const pages = getDocumentPages(document);
  if (pages.length === 0) return '';
  const fullLength = pages.reduce((sum, page) => sum + page.text.length + 20, 0);
  const selected = fullLength <= EXTRACT_CONTEXT_CHARS
    ? pages.map((_, index) => index)
    : pagePriorityIndexes(pages, 3, 8);

  const parts = [];
  let used = 0;
  let emitted = 0;
  for (const index of selected) {
    const page = pages[index];
    const marker = `[第 ${page.page} 页]\n`;
    const remaining = EXTRACT_CONTEXT_CHARS - used - marker.length - 1;
    if (remaining <= 80) break;
    const text = page.text.length > remaining ? page.text.slice(0, remaining) : page.text;
    const block = `${marker}${text}`;
    parts.push(block);
    used += block.length + 2;
    emitted += 1;
  }
  if (emitted < pages.length) {
    parts.push(`[系统提示：受上下文限制，仅提供部分页面；只能引用以上页码，共省略 ${pages.length - emitted} 页。]`);
  }
  return parts.join('\n\n');
}

function wrapLlmError(error, stage) {
  if (error instanceof PipelineError) return error;
  if (error instanceof LlmError) {
    return new PipelineError(error.message, {
      code: error.code,
      stage,
      details: { retryable: error.retryable, status: error.status }
    });
  }
  return new PipelineError((error && error.message) || String(error), {
    code: 'PIPELINE_ERROR',
    stage
  });
}

/**
 * Extract one structured card per document. Per-document failures are recorded
 * on document.extractionError so the caller can analyse the remaining papers.
 *
 * @param {Array<object>} documents
 * @param {{chat?: Function}} [options]
 * @returns {Promise<Array<object>>}
 */
async function extractCards(documents, options = {}) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new PipelineError('没有可分析的文献', { code: 'NO_DOCUMENTS', stage: 'extract' });
  }
  const chat = options.chat || chatJson;
  const concurrency = Number.isInteger(options.concurrency)
    ? Math.min(5, Math.max(1, options.concurrency))
    : 1;
  const cards = new Array(documents.length);
  const failures = [];
  let completed = 0;
  let nextIndex = 0;
  let fatalError = null;

  async function processOne(index) {
    const document = documents[index];
    const name = getDocumentName(document, index);
    const context = buildExtractionContext(document);
    if (!context) {
      document.extractionError = 'PDF 无可分析文本';
      document.extractionErrorCode = 'NO_TEXT';
      const failure = { documentName: name, code: 'NO_TEXT', message: document.extractionError };
      failures.push(failure);
      if (typeof options.onFailure === 'function') await options.onFailure(document, failure);
      return;
    }

    const system = [
      '你是严谨的学术文献结构化抽取器。',
      '只能依据用户提供的页级原文，不得使用外部知识，不得补充原文没有的信息。',
      '输出必须是一个 JSON 对象，不要输出 Markdown 或解释。'
    ].join('\n');

    const user = [
      `请抽取论文《${name}》的结构化信息。`,
      '',
      '只输出以下 JSON 结构：',
      '{',
      '  "research_question": "研究问题",',
      '  "method": "方法/模型",',
      '  "data": "数据/样本",',
      '  "scenario": "应用场景",',
      '  "conclusion": "主要结论",',
      '  "limitations": [{"page": 14, "quote": "作者自述局限的原文"}],',
      '  "future_work": [{"page": 14, "quote": "作者自述未来工作的原文"}],',
      '  "keywords": ["关键词1", "关键词2"]',
      '}',
      '',
      '规则：',
      '1. page 必须是页标记中的物理页码（整数）。',
      '2. limitations / future_work 的 quote 必须从对应页原文逐字复制，不得改写、翻译、拼接、加省略号。',
      '3. 找不到原文时 limitations / future_work 返回 []，不要编造。',
      '4. 其他字段原文未明确时写“原文未明确”，不要推测。',
      '5. keywords 3–8 个；没有就给 []。',
      '',
      '页级原文：',
      context
    ].join('\n');

    let card = null;
    try {
      const parsed = await chat({ system, user });
      card = normalizeCard(parsed, document);
    } catch (error) {
      const wrapped = wrapLlmError(error, 'extract');
      document.extractionError = wrapped.message;
      document.extractionErrorCode = wrapped.code;
      const failure = { documentName: name, code: wrapped.code, message: wrapped.message };
      failures.push(failure);
      if (typeof options.onFailure === 'function') await options.onFailure(document, failure);
      if (['LLM_AUTH', 'LLM_QUOTA', 'LLM_NOT_CONFIGURED', 'LLM_ENDPOINT'].includes(wrapped.code)) {
        fatalError = wrapped;
      }
      return;
    }

    cards[index] = card;
    if (typeof options.onCard === 'function') {
      await options.onCard(card, document);
    }
  }

  async function worker() {
    while (!fatalError) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= documents.length) return;
      await processOne(index);
      completed += 1;
      if (typeof options.onProgress === 'function') {
        await options.onProgress({
          completed,
          total: documents.length,
          documentName: getDocumentName(documents[index], index),
          failed: Boolean(documents[index].extractionError)
        });
      }
    }
  }

  const workerCount = Math.min(concurrency, documents.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (fatalError) throw fatalError;

  const readyCards = cards.filter(Boolean);
  if (readyCards.length === 0) {
    const first = failures[0];
    throw new PipelineError(
      `所有文献的结构化抽取均失败${first ? `：${first.message}` : ''}`,
      {
        code: first ? first.code : 'EXTRACT_ALL_FAILED',
        stage: 'extract',
        details: { failures }
      }
    );
  }
  if (failures.length > 0) {
    // The failures are also visible on documents[].extractionError.
    console.warn(`[pipeline] ${failures.length} 篇文献抽取失败，继续分析成功篇目`);
  }
  return readyCards;
}

function cardByDocument(cards, document, index) {
  const id = getDocumentId(document, index);
  const name = getDocumentName(document, index);
  return cards.find((card) => String(card.documentId) === String(id)) ||
    cards.find((card) => normalizeName(card.documentName) === normalizeName(name)) ||
    null;
}

function buildGapContext(documents, cards) {
  const summaryParts = [];
  const excerptParts = [];
  let excerptBudget = GAP_CONTEXT_CHARS - 5000;

  documents.forEach((document, index) => {
    const name = getDocumentName(document, index);
    const card = cardByDocument(cards, document, index);
    const lines = [`=== 文献 ${index + 1}：${name} ===`];
    if (!card) {
      lines.push('文献卡：抽取失败，仅可使用页级摘录。');
    } else {
      lines.push('文献卡：');
      lines.push(`研究问题：${clip(card.research_question, 500) || '原文未明确'}`);
      lines.push(`方法：${clip(card.method, 500) || '原文未明确'}`);
      lines.push(`数据：${clip(card.data, 400) || '原文未明确'}`);
      lines.push(`场景：${clip(card.scenario, 400) || '原文未明确'}`);
      lines.push(`结论：${clip(card.conclusion, 600) || '原文未明确'}`);
      lines.push(`关键词：${(card.keywords || []).join('、') || '无'}`);
      const verified = [...(card.limitations || []), ...(card.future_work || [])]
        .filter((item) => item.verified)
        .slice(0, 8);
      if (verified.length) {
        lines.push('服务端已核验的作者自述原文（E1 候选）：');
        for (const item of verified) {
          lines.push(`- 第 ${item.page} 页 | ${clip(item.quote, 400)}`);
        }
      }
    }
    summaryParts.push(lines.join('\n'));

    const pages = getDocumentPages(document);
    if (pages.length === 0 || excerptBudget <= 0) return;
    const cardPages = new Set();
    if (card) {
      for (const item of [...(card.limitations || []), ...(card.future_work || [])]) {
        if (item.page) cardPages.add(item.page);
      }
    }
    const focus = /limitation|future|further|conclusion|discussion|局限|不足|展望|结论|讨论|未来/i;
    const selected = [];
    const seen = new Set();
    pages.forEach((page, pageIndex) => {
      if (cardPages.has(page.page) || focus.test(page.text)) {
        if (!seen.has(pageIndex)) {
          seen.add(pageIndex);
          selected.push(pageIndex);
        }
      }
    });
    for (const pageIndex of [0, 1, pages.length - 2, pages.length - 1]) {
      if (pageIndex >= 0 && pageIndex < pages.length && !seen.has(pageIndex)) {
        seen.add(pageIndex);
        selected.push(pageIndex);
      }
    }
    selected.sort((a, b) => a - b);

    const excerpt = [`--- ${name} 页级摘录 ---`];
    for (const pageIndex of selected) {
      if (excerptBudget <= 0) break;
      const page = pages[pageIndex];
      const marker = `[第 ${page.page} 页]\n`;
      const allowance = Math.min(1800, excerptBudget - marker.length);
      if (allowance <= 80) break;
      const text = page.text.length > allowance ? page.text.slice(0, allowance) : page.text;
      const block = `${marker}${text}`;
      excerpt.push(block);
      excerptBudget -= block.length;
    }
    excerptParts.push(excerpt.join('\n'));
  });

  return `${summaryParts.join('\n\n')}\n\n${excerptParts.join('\n\n')}`;
}

/**
 * Group documents into themed batches for 60-document gap detection.
 * The first card keyword is the theme key; documents are sorted by theme and
 * then chunked. This keeps related papers together without one giant prompt.
 */
function buildGapBatches(documents, cards, options = {}) {
  if (!Array.isArray(documents) || documents.length === 0) return [];
  const maxDocs = Number.isInteger(options.maxDocs)
    ? Math.min(12, Math.max(1, options.maxDocs))
    : 8;
  const entries = documents.map((document, index) => {
    const card = cardByDocument(Array.isArray(cards) ? cards : [], document, index);
    const keyword = card && Array.isArray(card.keywords) && card.keywords.length
      ? String(card.keywords[0]).trim()
      : '未标注';
    return {
      document,
      index,
      theme: normalizeForMatch(keyword) || '未标注'
    };
  });
  entries.sort((a, b) => {
    const byTheme = a.theme.localeCompare(b.theme, 'zh-CN');
    return byTheme || a.index - b.index;
  });
  const batches = [];
  for (let index = 0; index < entries.length; index += maxDocs) {
    batches.push(entries.slice(index, index + maxDocs).map((entry) => entry.document));
  }
  return batches;
}

/**
 * Merge raw candidates from themed/batched gap prompts before server-side
 * evidence validation. Same normalised title + type are merged; evidence is
 * deduplicated; the strongest claimed level wins. Validation still happens
 * once over ALL documents.
 */
function mergeGapCandidates(candidates) {
  if (!Array.isArray(candidates)) return [];
  const rank = { E3: 1, E2: 2, E1: 3 };
  const merged = new Map();
  const passthrough = [];

  function evidenceKey(item) {
    if (!item || typeof item !== 'object') return '';
    return [normalizeName(item.documentName), item.page, normalizeForMatch(item.quote)].join('|');
  }

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      passthrough.push(candidate);
      continue;
    }
    const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    const type = normalizeGapType(candidate.type);
    const level = normalizeLevel(candidate.level);
    if (!title || !type || !level) {
      passthrough.push(candidate);
      continue;
    }
    const key = `${normalizeForMatch(title)}|${type}`;
    if (!merged.has(key)) {
      merged.set(key, {
        title,
        type,
        level,
        rationale: typeof candidate.rationale === 'string' ? candidate.rationale : '',
        evidence: [],
        __rank: rank[level],
        __seen: new Set()
      });
    }
    const entry = merged.get(key);
    if (rank[level] > entry.__rank) {
      entry.level = level;
      entry.__rank = rank[level];
    }
    if (typeof candidate.rationale === 'string' && candidate.rationale.trim().length > entry.rationale.trim().length) {
      entry.rationale = candidate.rationale.trim();
    }
    const pieces = Array.isArray(candidate.evidence) ? candidate.evidence : [];
    for (const piece of pieces) {
      const pieceKey = evidenceKey(piece);
      if (pieceKey && entry.__seen.has(pieceKey)) continue;
      if (pieceKey) entry.__seen.add(pieceKey);
      entry.evidence.push(piece);
    }
  }

  const result = Array.from(merged.values()).map((entry) => ({
    title: entry.title,
    type: entry.type,
    level: entry.level,
    rationale: entry.rationale,
    evidence: entry.evidence
  }));
  return result.concat(passthrough);
}

function dedupeEvidence(evidence) {
  const seen = new Set();
  const result = [];
  for (const item of evidence) {
    const key = `${item.documentId}|${item.page}|${normalizeForMatch(item.quote)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

/**
 * Apply evidence rules to model-provided gap candidates.
 *
 * E1: >=1 verified evidence; E2: verified evidence across >=2 documents.
 * E2 with only one document is downgraded to E3. E3 never enters `gaps`.
 * Candidates with no verified evidence are dropped, never promoted.
 *
 * Formal gaps get the D-21 score:
 *   evidenceWeight (E1=2, E2=1) × log2(1 + docCount) × relevance
 * `options.relevance` is 1 by default (no keyword UI yet); it may be a number
 * or a function of the gap for future project keywords. Formal gaps are ranked
 * by score descending, then E1 > E2, then docCount descending, then title/id.
 * IDs are renumbered G-001… after sorting; rank starts at 1.
 *
 * @param {Array<object>} documents
 * @param {Array<object>} candidates
 * @param {{maxGaps?:number,relevance?:number|Function}} [options]
 * @returns {{gaps:Array<object>,e3:Array<object>,stats:object}}
 */
function evaluateGapCandidates(documents, candidates, options = {}) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new PipelineError('没有可校验的文献', { code: 'NO_DOCUMENTS', stage: 'gaps' });
  }
  if (!Array.isArray(candidates)) {
    throw schemaError('gaps 应为数组', 'gaps');
  }
  const maxGaps = Number.isInteger(options.maxGaps) && options.maxGaps > 0
    ? Math.min(60, options.maxGaps)
    : MAX_GAPS;

  const formal = [];
  const e3 = [];
  let rejectedEvidence = 0;
  let droppedCandidates = 0;

  function buildFormalGap(base, level, sourceId) {
    const evidenceWeight = level === 'E1' ? 2 : 1;
    const relevance = resolveRelevance(options.relevance, { ...base, level });
    const score = evidenceWeight * Math.log2(1 + base.docCount) * relevance;
    const gap = {
      ...base,
      level,
      status: 'formal',
      score,
      scoreComponents: {
        evidenceWeight,
        docCount: base.docCount,
        relevance,
        formula: GAP_SCORE_FORMULA
      }
    };
    // Only used by the stable sort; overwritten with the renumbered G-xxx ID.
    if (sourceId) gap.id = sourceId;
    return gap;
  }

  for (const candidate of candidates.slice(0, maxGaps)) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      droppedCandidates += 1;
      continue;
    }
    const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    const type = normalizeGapType(candidate.type);
    const level = normalizeLevel(candidate.level);
    if (!title || !type || !level) {
      droppedCandidates += 1;
      continue;
    }

    const rationale = typeof candidate.rationale === 'string'
      ? candidate.rationale.trim().slice(0, 1200)
      : '';
    const rawEvidence = Array.isArray(candidate.evidence) ? candidate.evidence : [];
    const verified = [];
    for (const item of rawEvidence) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        rejectedEvidence += 1;
        continue;
      }
      const documentName = typeof item.documentName === 'string'
        ? item.documentName.trim()
        : '';
      const quote = typeof item.quote === 'string' ? item.quote.trim() : '';
      if (!documentName || !quote) {
        rejectedEvidence += 1;
        continue;
      }
      const document = findDocument(documents, documentName);
      if (!document) {
        rejectedEvidence += 1;
        continue;
      }
      const requestedPage = toPageNumber(item.page);
      const match = matchQuoteInDocument(document, quote, requestedPage);
      if (!match.verified) {
        rejectedEvidence += 1;
        continue;
      }
      const docIndex = documents.indexOf(document);
      verified.push({
        documentId: getDocumentId(document, docIndex),
        documentName: getDocumentName(document, docIndex),
        page: match.page,
        requestedPage,
        quote,
        matchType: match.matchType,
        level,
        verified: true
      });
    }

    const evidence = dedupeEvidence(verified).slice(0, MAX_GAP_EVIDENCE);
    const docNames = new Set(evidence.map((item) => normalizeName(item.documentName)));
    const docCount = docNames.size;
    const sourceId = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    const base = {
      title,
      type,
      rationale,
      evidence,
      docCount
    };

    if (level === 'E1') {
      if (evidence.length >= 1) {
        formal.push(buildFormalGap(base, 'E1', sourceId));
      } else {
        droppedCandidates += 1;
      }
      continue;
    }

    if (level === 'E2') {
      if (docCount >= 2) {
        formal.push(buildFormalGap(base, 'E2', sourceId));
      } else if (evidence.length >= 1) {
        e3.push({
          ...base,
          level: 'E3',
          originalLevel: 'E2',
          status: 'pending_verification',
          downgradeReason: 'E2 需至少 2 篇不同文献的原文证据，当前仅 1 篇；已降为待核实线索。'
        });
      } else {
        droppedCandidates += 1;
      }
      continue;
    }

    e3.push({
      ...base,
      level: 'E3',
      originalLevel: 'E3',
      status: 'pending_verification'
    });
  }

  formal.sort((a, b) => {
    const scoreDiff = b.score - a.score;
    if (Math.abs(scoreDiff) > SCORE_EPSILON) return scoreDiff;
    if (a.level !== b.level) return a.level === 'E1' ? -1 : 1;
    if (b.docCount !== a.docCount) return b.docCount - a.docCount;
    const aId = typeof a.id === 'string' ? a.id : '';
    const bId = typeof b.id === 'string' ? b.id : '';
    if (aId && bId && aId !== bId) return aId.localeCompare(bId, 'zh-CN');
    const byTitle = a.title.localeCompare(b.title, 'zh-CN');
    if (byTitle) return byTitle;
    return a.type.localeCompare(b.type, 'zh-CN');
  });
  e3.sort((a, b) => {
    if (b.docCount !== a.docCount) return b.docCount - a.docCount;
    return a.title.localeCompare(b.title, 'zh-CN');
  });

  // IDs are renumbered only after ranking; equal scores never depend on the
  // model's ordering because the comparator is deterministic.
  formal.forEach((gap, index) => {
    gap.id = `G-${String(index + 1).padStart(3, '0')}`;
    gap.rank = index + 1;
  });
  e3.forEach((gap, index) => {
    gap.id = `E3-${String(index + 1).padStart(3, '0')}`;
  });

  return {
    gaps: formal,
    e3,
    stats: {
      candidates: candidates.length,
      formal: formal.length,
      e3: e3.length,
      rejectedEvidence,
      droppedCandidates
    }
  };
}

function extractGapsArray(parsed) {
  if (Array.isArray(parsed)) return parsed;
  assertObject(parsed, 'root', 'gaps');
  if (!Array.isArray(parsed.gaps)) {
    throw schemaError('root.gaps 应为数组', 'gaps');
  }
  return parsed.gaps;
}

/**
 * Ask the model for raw gap candidates for one batch of documents.
 * Validation/merging is done by the caller.
 *
 * @returns {Promise<Array<object>>}
 */
async function collectGapCandidates(documents, cards, options = {}) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new PipelineError('没有可分析的文献', { code: 'NO_DOCUMENTS', stage: 'gaps' });
  }
  if (!Array.isArray(cards) || cards.length === 0) {
    throw new PipelineError('没有成功的文献卡，无法识别缺口', {
      code: 'NO_CARDS',
      stage: 'gaps'
    });
  }
  const chat = options.chat || chatJson;
  const context = buildGapContext(documents, cards);

  const system = [
    '你是严谨的学术研究缺口分析员。',
    '只能依据用户提供的文献卡与页级摘录，不得使用外部知识。',
    '不得编造文献、页码或引文。无法给出可核验原文时，降为 E3 待核实线索。',
    '输出必须是一个 JSON 对象，不要输出 Markdown 或解释。'
  ].join('\n');

  const user = [
    '请从以下文献中识别 3–10 条候选研究缺口。',
    '',
    '只输出以下 JSON 结构：',
    '{',
    '  "gaps": [',
    '    {',
    '      "title": "一句话说清空白",',
    '      "type": "方法|数据|场景|验证|应用",',
    '      "level": "E1|E2|E3",',
    '      "evidence": [{"documentName": "文件名", "page": 12, "quote": "逐字原文"}],',
    '      "rationale": "为什么这是缺口（1–2 句）"',
    '    }',
    '  ]',
    '}',
    '',
    '证据规则：',
    '1. E1：作者在 limitation / future work / 结论中的明确自述；至少 1 条原文，quote 必须逐字复制。',
    '2. E2：跨文献对比；至少 2 篇不同文献各有原文证据，quote 必须逐字复制。',
    '3. E3：模型推断、没有原文直接支撑；只作为待核实线索，不得冒充 E1/E2。',
    '4. documentName 必须与给出的文件名完全一致；page 必须是物理页码整数；quote 不得改写、翻译、拼接、加省略号。',
    '5. 服务端会再次核对；对不上原文的 quote 会被剔除。宁可少，不凑数。',
    '',
    '文献资料：',
    context
  ].join('\n');

  let parsed;
  try {
    parsed = await chat({ system, user });
  } catch (error) {
    throw wrapLlmError(error, 'gaps');
  }

  return extractGapsArray(parsed);
}

/**
 * M1 full gap stage: one prompt over the supplied cards, then server rules.
 *
 * @returns {Promise<{gaps:Array<object>,e3:Array<object>,stats:object}>}
 */
async function findGaps(documents, cards, options = {}) {
  const rawCandidates = await collectGapCandidates(documents, cards, options);
  const result = evaluateGapCandidates(documents, rawCandidates);
  const warnings = [];
  if (rawCandidates.length < 3) {
    warnings.push(`模型只返回 ${rawCandidates.length} 条候选缺口（目标 3–10）；未凑数。`);
  }
  if (rawCandidates.length > MAX_GAPS) {
    warnings.push(`模型返回 ${rawCandidates.length} 条候选缺口，仅校验前 ${MAX_GAPS} 条。`);
  }
  if (result.gaps.length === 0 && result.e3.length === 0) {
    throw new PipelineError('没有通过证据校验的缺口，已全部剔除；未伪造缺口。', {
      code: 'NO_VALID_GAPS',
      stage: 'gaps',
      details: result.stats
    });
  }
  return { ...result, warnings };
}

function collectTopicEvidence(gaps) {
  const evidence = [];
  for (const gap of gaps) {
    for (const item of gap.evidence || []) {
      evidence.push({
        gapId: gap.id,
        gapLevel: gap.level,
        documentName: item.documentName,
        page: item.page,
        quote: item.quote,
        matchType: item.matchType,
        verified: item.verified === true
      });
    }
  }
  const seen = new Set();
  return evidence.filter((item) => {
    const key = `${item.documentName}|${item.page}|${normalizeForMatch(item.quote)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

/**
 * Validate model topics against existing formal gaps.
 * Invalid or untraceable topics are rejected.
 *
 * @param {Array<object>} rawTopics
 * @param {Array<object>} gaps
 * @returns {{topics:Array<object>,rejected:Array<object>}}
 */
function evaluateTopicCandidates(rawTopics, gaps) {
  if (!Array.isArray(rawTopics)) {
    throw schemaError('topics 应为数组', 'topics');
  }
  const gapMap = new Map((gaps || []).map((gap) => [String(gap.id), gap]));
  const valid = [];
  const rejected = [];

  for (const raw of rawTopics) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      rejected.push({ reason: 'TOPIC_NOT_OBJECT' });
      continue;
    }
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const question = typeof raw.question === 'string' ? raw.question.trim() : '';
    const methodPath = typeof raw.methodPath === 'string' ? raw.methodPath.trim() : '';
    const innovation = typeof raw.innovation === 'string' ? raw.innovation.trim() : '';
    const innovationDelta = typeof raw.innovationDelta === 'string' ? raw.innovationDelta.trim() : '';
    const comparisonDoc = typeof raw.comparisonDoc === 'string' ? raw.comparisonDoc.trim() : '';
    const contribution = typeof raw.contribution === 'string' ? raw.contribution.trim() : '';
    const risks = typeof raw.risks === 'string' ? raw.risks.trim() : '';
    const scope = normalizeScope(raw.scope);
    const scopeReason = typeof raw.scopeReason === 'string' ? raw.scopeReason.trim() : '';
    const workload = typeof raw.workload === 'string' ? raw.workload.trim() : '';
    const gapIds = Array.isArray(raw.gapIds)
      ? Array.from(new Set(raw.gapIds.map((id) => String(id || '').trim()).filter(Boolean)))
      : [];

    if (!name || !question || !methodPath || !innovation || !innovationDelta ||
        !comparisonDoc || !contribution || !risks ||
        !scope || !scopeReason || !workload || gapIds.length === 0) {
      rejected.push({ name: name || null, reason: 'TOPIC_FIELDS_MISSING' });
      continue;
    }
    const unknown = gapIds.filter((id) => !gapMap.has(id));
    if (unknown.length > 0) {
      rejected.push({ name, reason: 'TOPIC_GAP_ID_UNKNOWN', unknown });
      continue;
    }
    const linked = gapIds.map((id) => gapMap.get(id));
    if (!linked.some((gap) => gap.level === 'E1')) {
      rejected.push({ name, reason: 'TOPIC_WITHOUT_E1_GAP' });
      continue;
    }

    const topic = {
      name,
      question,
      gapIds,
      methodPath,
      innovation,
      innovationDelta,
      comparisonDoc,
      contribution,
      risks,
      scope,
      scopeReason,
      workload,
      evidence: collectTopicEvidence(linked)
    };
    valid.push(topic);
  }

  const topics = valid.slice(0, MAX_TOPICS).map((topic, index) => ({
    id: `T-${String(index + 1).padStart(3, '0')}`,
    ...topic
  }));
  if (valid.length > MAX_TOPICS) {
    rejected.push({ reason: 'TOPIC_OVER_LIMIT', count: valid.length - MAX_TOPICS });
  }
  return { topics, rejected };
}

function extractTopicsArray(parsed) {
  if (Array.isArray(parsed)) return parsed;
  assertObject(parsed, 'root', 'topics');
  if (!Array.isArray(parsed.topics)) {
    throw schemaError('root.topics 应为数组', 'topics');
  }
  return parsed.topics;
}

/**
 * Generate 3–5 topics from formal gaps. Every topic must link at least one E1
 * gap and only existing gap IDs are accepted.
 *
 * @param {Array<object>} gaps formal gaps returned by findGaps
 * @returns {Promise<Array<object>>}
 */
async function generateTopics(gaps, options = {}) {
  const formal = (Array.isArray(gaps) ? gaps : [])
    .filter((gap) => gap && (gap.level === 'E1' || gap.level === 'E2') && gap.id);
  if (formal.length === 0) {
    throw new PipelineError('没有正式缺口，无法生成选题', {
      code: 'NO_FORMAL_GAPS',
      stage: 'topics'
    });
  }
  if (!formal.some((gap) => gap.level === 'E1')) {
    throw new PipelineError('没有 E1 缺口，无法满足“每个选题至少关联 1 条 E1”的规则', {
      code: 'NO_E1_GAPS',
      stage: 'topics'
    });
  }

  const chat = options.chat || chatJson;
  const gapPayload = formal.map((gap) => ({
    id: gap.id,
    title: gap.title,
    type: gap.type,
    level: gap.level,
    rationale: gap.rationale,
    evidence: (gap.evidence || []).map((item) => ({
      documentName: item.documentName,
      page: item.page,
      quote: clip(item.quote, 500)
    }))
  }));

  const system = [
    '你是严谨的硕士生选题导师。',
    '只能依据给定的正式缺口与证据推导选题，不得引入新文献或新证据。',
    '选题必须可执行、可讨论，不得承诺导师方向。',
    '输出必须是一个 JSON 对象，不要输出 Markdown 或解释。'
  ].join('\n');

  const user = [
    '请基于以下正式缺口，生成 3–5 个候选选题。',
    '',
    '只输出以下 JSON 结构：',
    '{',
    '  "topics": [',
    '    {',
    '      "name": "选题名称",',
    '      "question": "研究问题",',
    '      "gapIds": ["G-001"],',
    '      "methodPath": "方法路径",',
    '      "innovation": "相对现有文献的创新点",',
    '      "innovationDelta": "相对 comparisonDoc 具体改了什么",',
    '      "comparisonDoc": "对比文献文件名",',
    '      "contribution": "预期理论/方法/应用贡献",',
    '      "risks": "数据/现场/伦理/技术风险",',
    '      "scope": "偏大|适中|偏小",',
    '      "scopeReason": "尺度判断理由",',
    '      "workload": "预计工作量"',
    '    }',
    '  ]',
    '}',
    '',
    '规则：',
    '1. gapIds 只能使用给定缺口 id；每个选题至少关联 1 条 E1 缺口。',
    '2. innovationDelta 必须具体说明相对 comparisonDoc 改了什么，不得只写“有创新”。',
    '3. comparisonDoc 必须来自给定缺口的证据文件名。',
    '4. contribution 写明理论/方法/应用贡献；risks 覆盖数据、现场、伦理、技术中适用的风险，均不得留空。',
    '5. scope 只能填偏大、适中、偏小，并说明理由。',
    '6. 不得把多个无关缺口硬拼；不得编造缺口或文献。',
    '',
    '正式缺口：',
    JSON.stringify(gapPayload, null, 2)
  ].join('\n');

  let parsed;
  try {
    parsed = await chat({ system, user });
  } catch (error) {
    throw wrapLlmError(error, 'topics');
  }

  const rawTopics = extractTopicsArray(parsed);
  const { topics, rejected } = evaluateTopicCandidates(rawTopics, formal);
  if (topics.length < MIN_TOPICS) {
    const reason = rejected.length
      ? `；被剔除 ${rejected.length} 个不合格选题`
      : '';
    throw new PipelineError(
      `仅生成 ${topics.length} 个合格选题（需要 3–5 个）${reason}。未用模板凑数，可重试。`,
      {
        code: 'RESULT_BELOW_TARGET',
        stage: 'topics',
        details: { valid: topics.length, raw: rawTopics.length, rejected: rejected.slice(0, 10) }
      }
    );
  }

  return topics;
}

module.exports = {
  GAP_TYPES,
  LEVELS,
  SCOPES,
  MIN_QUOTE_MATCH_CHARS,
  PipelineError,
  normalizeForMatch,
  normalizeName,
  normalizeGapType,
  normalizeLevel,
  normalizeScope,
  toPageNumber,
  matchQuoteInDocument,
  normalizeCard,
  buildExtractionContext,
  buildGapContext,
  buildGapBatches,
  mergeGapCandidates,
  collectGapCandidates,
  evaluateGapCandidates,
  evaluateTopicCandidates,
  extractCards,
  findGaps,
  generateTopics
};
