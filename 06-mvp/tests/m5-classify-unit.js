'use strict';

/**
 * M5 A16 classification unit checks.
 *
 * Covers encrypted -> excluded/FILE_ENCRYPTED (never a parse failure),
 * scanned/no extractable text -> FILE_SCANNED, CID-garbled Chinese-named text
 * -> FILE_CID_GARBLED, non-research by filename or page-1 text ->
 * FILE_NON_RESEARCH, real parse errors -> PDF_PARSE_FAILED, no false positives
 * for 报告/政策/指南 wording, publicDocument/stats fields, and dedup ordering:
 * excluded documents skip DOI/title/full-text matching while SHA-256 exact
 * merging still runs.
 *
 * Fake documents and fake parsed objects only: no real PDF, LLM or DB.
 *
 * Run: node tests/m5-classify-unit.js
 * This is a Dev check, not an acceptance test.
 */

const assert = require('node:assert/strict');

const {
  classifyParsedDocument,
  isNonResearchDocument,
  documentFailure,
  ensureClassificationFields,
  deduplicateDocuments,
  publicDocument,
  buildStats,
  EXCLUSION_CODES,
  PARSE_FAILURE_CODE
} = require('../src/m3');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function fakeParsed(overrides = {}) {
  const pages = overrides.pages || [
    { page: 1, text: 'Research on construction safety risk management. '.repeat(20) }
  ];
  const textLength = overrides.textLength === undefined
    ? pages.reduce((sum, page) => sum + String(page.text || '').length, 0)
    : overrides.textLength;
  return Object.assign({
    pages,
    pageCount: pages.length,
    textLength,
    chineseChars: 0,
    latinChars: 0,
    sample: '',
    isScanned: false,
    isEncrypted: false,
    error: null
  }, overrides);
}

function documentFromParsed(name, parsed, overrides = {}) {
  const classification = classifyParsedDocument({ name, parsed });
  return Object.assign({
    id: `doc-${name}`,
    name,
    path: `data/uploads/proj/${name}`,
    sha256: `sha-${name}`,
    size: 100,
    pageCount: parsed.pageCount || 0,
    textLength: parsed.textLength || 0,
    chineseChars: parsed.chineseChars || 0,
    latinChars: parsed.latinChars || 0,
    lang: 'en',
    sample: parsed.sample || '',
    isScanned: Boolean(parsed.isScanned),
    isEncrypted: Boolean(parsed.isEncrypted),
    pages: parsed.pages || [],
    parseError: classification.parseError,
    excludedReason: classification.excludedReason,
    exclusionCode: classification.exclusionCode,
    failureCode: classification.failureCode,
    isNonResearch: classification.isNonResearch,
    parseStatus: classification.parseStatus
  }, overrides);
}

function statsFor(documents) {
  return buildStats({
    documents,
    cards: [],
    gapResult: {
      gaps: [],
      e3: [],
      stats: { candidates: 0, rejectedEvidence: 0 },
      batches: 0
    },
    topics: [],
    feasibility: [],
    stageMs: {},
    startedAt: Date.now(),
    input: { fileCount: documents.length },
    warnings: []
  });
}

// Deterministic pseudo-random lowercase text; distinct seeds give independent
// 5-gram sets so long fake documents do not accidentally look similar.
function seededText(seed, length) {
  let state = (seed >>> 0) || 1;
  let output = '';
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    output += String.fromCharCode(97 + (state % 26));
  }
  return output;
}

// Mirrors the audited N01 file: 11 pages, 14371 non-whitespace characters,
// 2492 suspicious Latin-1 characters (17.3%), zero CJK.
function n01GarbledPages() {
  const pages = [];
  for (let page = 1; page <= 10; page += 1) {
    pages.push({ page, text: 'a'.repeat(1187) });
  }
  pages.push({ page: 11, text: `${'a'.repeat(9)}${'Ã'.repeat(2492)}` });
  return pages;
}

test('A16 encrypted: excluded as FILE_ENCRYPTED, not a parse failure', () => {
  const parsed = fakeParsed({
    pages: [],
    pageCount: 0,
    textLength: 0,
    isEncrypted: true,
    error: 'PDF 已加密，需要密码才能解析'
  });
  const classification = classifyParsedDocument({ name: '加密文献.pdf', parsed });

  assert.equal(classification.parseStatus, 'excluded');
  assert.equal(classification.excludedReason, '加密 PDF：无法解析正文，未进入分析');
  assert.equal(classification.exclusionCode, EXCLUSION_CODES.ENCRYPTED);
  assert.equal(classification.exclusionCode, 'FILE_ENCRYPTED');
  assert.equal(classification.failureCode, null);
  assert.equal(classification.parseError, null);
  assert.equal(classification.isNonResearch, false);

  const document = documentFromParsed('加密文献.pdf', parsed);
  assert.equal(documentFailure(document), null);

  const stats = statsFor([document]);
  assert.equal(stats.documentsUploaded, 1);
  assert.equal(stats.documentsExcluded, 1);
  assert.equal(stats.documentsFailed, 0);
  assert.equal(stats.documentsAnalyzed, 0);
  assert.equal(stats.encryptedExcluded, 1);
  assert.equal(stats.scannedExcluded, 0);
  assert.equal(stats.nonResearchExcluded, 0);

  const safe = publicDocument(document);
  assert.equal(safe.exclusionCode, 'FILE_ENCRYPTED');
  assert.equal(safe.failureCode, null);
  assert.equal(safe.isNonResearch, false);
  assert.equal(safe.excludedReason, '加密 PDF：无法解析正文，未进入分析');
  assert.equal(Object.prototype.hasOwnProperty.call(safe, 'path'), false);
});

test('A16 encrypted with pages is still excluded and not analyzable', () => {
  const parsed = fakeParsed({
    pages: [{ page: 1, text: 'partial text' }],
    textLength: 12,
    isEncrypted: true,
    error: 'encrypted'
  });
  const document = documentFromParsed('加密-有页.pdf', parsed);
  const stats = statsFor([document]);

  assert.equal(document.parseStatus, 'excluded');
  assert.equal(document.exclusionCode, 'FILE_ENCRYPTED');
  assert.equal(stats.documentsAnalyzed, 0);
  assert.equal(stats.documentsExcluded, 1);
  assert.equal(stats.documentsFailed, 0);
});

test('A16 scanned/no text: excluded as FILE_SCANNED without blocking or failing', () => {
  const variants = [
    fakeParsed({ isScanned: true, pages: [{ page: 1, text: '' }], textLength: 0 }),
    fakeParsed({ pages: [{ page: 1, text: '' }], textLength: 0 })
  ];
  for (const parsed of variants) {
    const classification = classifyParsedDocument({ name: 'scan.pdf', parsed });
    assert.equal(classification.parseStatus, 'excluded');
    assert.equal(classification.excludedReason, '扫描件或可提取文本不足，未进入抽取');
    assert.equal(classification.exclusionCode, EXCLUSION_CODES.SCANNED);
    assert.equal(classification.exclusionCode, 'FILE_SCANNED');
    assert.equal(classification.parseError, null);
    assert.equal(classification.failureCode, null);
    assert.equal(classification.isNonResearch, false);

    const document = documentFromParsed('scan.pdf', parsed);
    assert.equal(documentFailure(document), null);
    const stats = statsFor([document]);
    assert.equal(stats.documentsExcluded, 1);
    assert.equal(stats.documentsFailed, 0);
    assert.equal(stats.documentsAnalyzed, 0);
    assert.equal(stats.scannedExcluded, 1);
    assert.equal(stats.encryptedExcluded, 0);
    assert.equal(stats.nonResearchExcluded, 0);
    assert.equal(publicDocument(document).exclusionCode, 'FILE_SCANNED');
  }
});

test('A16 CID-garbled: N01-style Chinese-named garbage text is excluded, not failed', () => {
  const name = 'N01_机器人和人工智能对就业的影响及趋势_2019.pdf';
  const parsed = fakeParsed({ pages: n01GarbledPages(), chineseChars: 0 });
  assert.equal(parsed.textLength, 14371);

  const classification = classifyParsedDocument({ name, parsed });
  assert.equal(classification.parseStatus, 'excluded');
  assert.equal(
    classification.excludedReason,
    'CID 编码乱码：无可读中文且异常字符过多，未进入分析'
  );
  assert.equal(classification.exclusionCode, EXCLUSION_CODES.CID_GARBLED);
  assert.equal(classification.exclusionCode, 'FILE_CID_GARBLED');
  assert.equal(classification.parseError, null);
  assert.equal(classification.failureCode, null);
  assert.equal(classification.isNonResearch, false);

  const document = documentFromParsed(name, parsed);
  assert.equal(documentFailure(document), null);
  const stats = statsFor([document]);
  assert.equal(stats.documentsExcluded, 1);
  assert.equal(stats.documentsFailed, 0);
  assert.equal(stats.documentsAnalyzed, 0);
  assert.equal(stats.cidGarbledExcluded, 1);
  assert.equal(stats.scannedExcluded, 0);
  assert.equal(stats.encryptedExcluded, 0);
  assert.equal(stats.nonResearchExcluded, 0);

  const safe = publicDocument(document);
  assert.equal(safe.exclusionCode, 'FILE_CID_GARBLED');
  assert.equal(safe.failureCode, null);
  assert.equal(safe.isNonResearch, false);
  assert.equal(Object.prototype.hasOwnProperty.call(safe, 'path'), false);
});

test('A16 CID-garbled thresholds: 200 non-whitespace chars and 5% are inclusive', () => {
  const name = '中文文件名_阈值测试.pdf';
  const build = (total, suspicious) => fakeParsed({
    pages: [{ page: 1, text: `${'a'.repeat(total - suspicious)}${'Ã'.repeat(suspicious)}` }],
    chineseChars: 0
  });

  assert.equal(
    classifyParsedDocument({ name, parsed: build(1000, 50) }).exclusionCode,
    'FILE_CID_GARBLED'
  );
  assert.equal(classifyParsedDocument({ name, parsed: build(1000, 49) }).exclusionCode, null);
  assert.equal(
    classifyParsedDocument({ name, parsed: build(200, 10) }).exclusionCode,
    'FILE_CID_GARBLED'
  );
  assert.equal(classifyParsedDocument({ name, parsed: build(199, 20) }).exclusionCode, null);
});

test('A16 CID-garbled does not hurt clean English papers, including Chinese filenames', () => {
  const cleanText = 'Clean English research on construction safety management. '.repeat(30);
  const variants = [
    ['clean-english-paper.pdf', fakeParsed({ pages: [{ page: 1, text: cleanText }], chineseChars: 0 })],
    ['英文论文_中文文件名.pdf', fakeParsed({ pages: [{ page: 1, text: cleanText }], chineseChars: 0 })],
    ['英文论文_少量重音.pdf', fakeParsed({
      pages: [{ page: 1, text: `${'a'.repeat(990)}${'é'.repeat(10)}` }],
      chineseChars: 0
    })]
  ];
  for (const [name, parsed] of variants) {
    const classification = classifyParsedDocument({ name, parsed });
    assert.equal(classification.parseStatus, 'parsed', name);
    assert.equal(classification.exclusionCode, null, name);
    assert.equal(classification.isNonResearch, false, name);
    const document = documentFromParsed(name, parsed);
    const stats = statsFor([document]);
    assert.equal(stats.documentsAnalyzed, 1, name);
    assert.equal(stats.cidGarbledExcluded, 0, name);
  }

  // Chinese content is never CID-garbled by this rule.
  const chinese = fakeParsed({
    pages: [{ page: 1, text: `施工安全管理研究。${'a'.repeat(800)}${'Ã'.repeat(100)}` }],
    chineseChars: 40
  });
  assert.equal(
    classifyParsedDocument({ name: '中文研究论文.pdf', parsed: chinese }).parseStatus,
    'parsed'
  );

  // A non-CJK filename is required even when the text looks garbled.
  const englishName = fakeParsed({
    pages: [{ page: 1, text: `${'a'.repeat(800)}${'Ã'.repeat(200)}` }],
    chineseChars: 0
  });
  assert.equal(
    classifyParsedDocument({ name: 'garbled-english.pdf', parsed: englishName }).parseStatus,
    'parsed'
  );
});

test('A16 CID-garbled documents still merge by SHA-256 but not by text', () => {
  const parsed = fakeParsed({ pages: n01GarbledPages(), chineseChars: 0 });
  const first = documentFromParsed('N01_测试A.pdf', parsed, { id: 'doc-cid-a', sha256: 'sha-cid' });
  const second = documentFromParsed('N01_测试B.pdf', parsed, { id: 'doc-cid-b', sha256: 'sha-cid' });
  assert.equal(first.exclusionCode, 'FILE_CID_GARBLED');
  assert.equal(second.exclusionCode, 'FILE_CID_GARBLED');

  const result = deduplicateDocuments([first, second]);
  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(second.parseStatus, 'excluded');
  assert.equal(second.duplicateOf, 'doc-cid-a');
  assert.equal(second.duplicateKind, 'sha256');
});

test('A16 non-research filename keywords map to FILE_NON_RESEARCH', () => {
  const names = [
    '课件-第3讲.pdf',
    '课程安排-2024.pdf',
    '教学大纲.pdf',
    '教学计划.pdf',
    '教学课件01.pdf',
    '技术规范-施工安全.pdf',
    '标准规范GB.pdf',
    '白皮书.pdf',
    '产品说明书.pdf',
    '招标文件.pdf'
  ];
  for (const name of names) {
    const parsed = fakeParsed();
    const classification = classifyParsedDocument({ name, parsed });
    assert.equal(classification.parseStatus, 'excluded', name);
    assert.equal(classification.excludedReason, '非研究文献（课件/规范/白皮书等），未进入分析', name);
    assert.equal(classification.exclusionCode, EXCLUSION_CODES.NON_RESEARCH, name);
    assert.equal(classification.exclusionCode, 'FILE_NON_RESEARCH', name);
    assert.equal(classification.parseError, null, name);
    assert.equal(classification.failureCode, null, name);
    assert.equal(classification.isNonResearch, true, name);

    const document = documentFromParsed(name, parsed);
    assert.equal(documentFailure(document), null, name);
    const stats = statsFor([document]);
    assert.equal(stats.documentsFailed, 0, name);
    assert.equal(stats.documentsExcluded, 1, name);
    assert.equal(stats.nonResearchExcluded, 1, name);
    assert.equal(stats.encryptedExcluded, 0, name);
    assert.equal(stats.scannedExcluded, 0, name);

    const safe = publicDocument(document);
    assert.equal(safe.exclusionCode, 'FILE_NON_RESEARCH', name);
    assert.equal(safe.isNonResearch, true, name);
  }
});

test('A16 non-research page-1 text: Chinese terms and English terms are case-insensitive', () => {
  const texts = [
    '教学大纲：第一章 绪论',
    '课程简介：本课程面向研究生',
    '课程安排见附件',
    '教学课件 第1讲',
    'technical specification for safety',
    'TECHNICAL SPECIFICATION',
    'a white paper on construction safety',
    'WHITE PAPER'
  ];
  for (const text of texts) {
    const parsed = fakeParsed({ pages: [{ page: 1, text }], textLength: text.length });
    const classification = classifyParsedDocument({ name: '正常文件名.pdf', parsed });
    assert.equal(classification.parseStatus, 'excluded', text);
    assert.equal(classification.exclusionCode, 'FILE_NON_RESEARCH', text);
    assert.equal(classification.isNonResearch, true, text);
    assert.equal(classification.parseError, null, text);
  }
});

test('A16 non-research text only applies to page 1', () => {
  const parsed = fakeParsed({
    pages: [
      { page: 1, text: 'Deep learning for construction safety risk prediction' },
      { page: 2, text: '教学大纲 课程安排 技术规范' }
    ]
  });
  const classification = classifyParsedDocument({ name: 'paper.pdf', parsed });
  assert.equal(classification.parseStatus, 'parsed');
  assert.equal(classification.exclusionCode, null);
  assert.equal(classification.isNonResearch, false);
});

test('A16 normal research with 政策/报告/指南 wording is not misclassified', () => {
  const texts = [
    '本报告梳理政策与指南，提出研究假设并开展实证分析。',
    'This report reviews policy guidance and proposes a research hypothesis.'
  ];
  for (const text of texts) {
    const parsed = fakeParsed({ pages: [{ page: 1, text }], textLength: text.length });
    const classification = classifyParsedDocument({ name: '研究报告-政策指南.pdf', parsed });
    assert.equal(classification.parseStatus, 'parsed', text);
    assert.equal(classification.excludedReason, null, text);
    assert.equal(classification.exclusionCode, null, text);
    assert.equal(classification.failureCode, null, text);
    assert.equal(classification.isNonResearch, false, text);

    const document = documentFromParsed('研究报告-政策指南.pdf', parsed);
    const stats = statsFor([document]);
    assert.equal(stats.documentsAnalyzed, 1, text);
    assert.equal(stats.documentsExcluded, 0, text);
    assert.equal(stats.nonResearchExcluded, 0, text);
  }

  assert.equal(isNonResearchDocument('research.pdf', '政策 报告 指南 规范与建议'), false);
  assert.equal(isNonResearchDocument('research.pdf', 'policy report guidance'), false);
  assert.equal(isNonResearchDocument('课件.pdf', ''), true);
  assert.equal(isNonResearchDocument('research.pdf', '本页含教学大纲'), true);
  assert.equal(isNonResearchDocument('research.pdf', 'a technical specification'), true);
  assert.equal(isNonResearchDocument('research.pdf', 'this is a WHITE PAPER'), true);
});

test('A16 damaged PDF: PDF_PARSE_FAILED enters failedDocuments and stats', () => {
  const parsed = fakeParsed({
    pages: [],
    pageCount: 0,
    textLength: 0,
    error: 'Invalid PDF structure.'
  });
  const classification = classifyParsedDocument({ name: 'broken.pdf', parsed });

  assert.equal(classification.parseStatus, 'failed');
  assert.equal(classification.excludedReason, null);
  assert.equal(classification.exclusionCode, null);
  assert.equal(classification.failureCode, 'PDF_PARSE_FAILED');
  assert.equal(classification.parseError, 'Invalid PDF structure.');
  assert.equal(classification.isNonResearch, false);

  const document = documentFromParsed('broken.pdf', parsed);
  const failure = documentFailure(document);
  assert.notEqual(failure, null);
  assert.equal(failure.code, PARSE_FAILURE_CODE);
  assert.equal(failure.stage, 'parse');
  assert.equal(failure.documentId, document.id);

  const failedDocuments = [];
  failedDocuments.push(failure);
  assert.equal(failedDocuments.length, 1);

  const stats = statsFor([document]);
  assert.equal(stats.documentsFailed, 1);
  assert.equal(stats.documentsExcluded, 0);
  assert.equal(stats.documentsAnalyzed, 0);
  assert.equal(stats.encryptedExcluded + stats.scannedExcluded + stats.nonResearchExcluded, 0);

  const safe = publicDocument(document);
  assert.equal(safe.failureCode, 'PDF_PARSE_FAILED');
  assert.equal(safe.exclusionCode, null);
  assert.equal(safe.isNonResearch, false);
});

test('A16 precedence: encrypted wins over filename; damaged is never relabelled', () => {
  const encrypted = classifyParsedDocument({
    name: '白皮书.pdf',
    parsed: fakeParsed({ pages: [], textLength: 0, isEncrypted: true, error: 'encrypted' })
  });
  assert.equal(encrypted.exclusionCode, 'FILE_ENCRYPTED');
  assert.equal(encrypted.parseStatus, 'excluded');

  const damaged = classifyParsedDocument({
    name: '白皮书.pdf',
    parsed: fakeParsed({ pages: [], textLength: 0, error: 'broken' })
  });
  assert.equal(damaged.parseStatus, 'failed');
  assert.equal(damaged.failureCode, 'PDF_PARSE_FAILED');
});

test('A16 retry reconstruction restores codes from persisted flags/reasons', () => {
  const scanned = ensureClassificationFields({
    id: 'doc-scan',
    name: 'scan.pdf',
    isScanned: true,
    isEncrypted: false,
    parseError: null,
    excludedReason: '已排除',
    pages: [{ page: 1, text: 'short' }],
    textLength: 5,
    parseStatus: 'excluded'
  });
  assert.equal(scanned.exclusionCode, 'FILE_SCANNED');
  assert.equal(scanned.isNonResearch, false);

  const encrypted = ensureClassificationFields({
    id: 'doc-enc',
    name: 'enc.pdf',
    isScanned: false,
    isEncrypted: true,
    parseError: null,
    excludedReason: '已排除',
    pages: [],
    textLength: 0,
    parseStatus: 'excluded'
  });
  assert.equal(encrypted.exclusionCode, 'FILE_ENCRYPTED');

  const cid = ensureClassificationFields({
    id: 'doc-cid',
    name: 'N01_机器人和人工智能对就业的影响及趋势_2019.pdf',
    isScanned: false,
    isEncrypted: false,
    parseError: null,
    excludedReason: '已排除',
    pages: n01GarbledPages(),
    textLength: 14371,
    chineseChars: 0,
    parseStatus: 'excluded'
  });
  assert.equal(cid.exclusionCode, 'FILE_CID_GARBLED');
  assert.equal(cid.isNonResearch, false);

  const cleanCnName = ensureClassificationFields({
    id: 'doc-clean-cn',
    name: '英文论文_中文文件名.pdf',
    isScanned: false,
    isEncrypted: false,
    parseError: null,
    excludedReason: '已排除',
    pages: [{ page: 1, text: 'Clean English research text. '.repeat(40) }],
    textLength: 1160,
    chineseChars: 0,
    parseStatus: 'excluded'
  });
  assert.equal(cleanCnName.exclusionCode, undefined);

  const nonResearch = ensureClassificationFields({
    id: 'doc-nr',
    name: '课件.pdf',
    isScanned: false,
    isEncrypted: false,
    parseError: null,
    excludedReason: '已排除',
    pages: [{ page: 1, text: 'normal text here' }],
    textLength: 16,
    parseStatus: 'excluded'
  });
  assert.equal(nonResearch.exclusionCode, 'FILE_NON_RESEARCH');
  assert.equal(nonResearch.isNonResearch, true);

  const duplicate = ensureClassificationFields({
    id: 'doc-dup',
    name: 'dup.pdf',
    isScanned: false,
    isEncrypted: false,
    parseError: null,
    excludedReason: '重复文献：与「A.pdf」同一 DOI/相同文件；未重复分析',
    pages: [{ page: 1, text: 'shared' }],
    textLength: 6,
    parseStatus: 'excluded'
  });
  assert.equal(duplicate.exclusionCode, undefined);
  assert.equal(duplicate.isNonResearch, false);

  const broken = ensureClassificationFields({
    id: 'doc-bad',
    name: 'bad.pdf',
    parseError: 'Invalid PDF',
    excludedReason: null,
    pages: [],
    textLength: 0,
    parseStatus: 'failed'
  });
  assert.equal(broken.failureCode, 'PDF_PARSE_FAILED');
});

test('A16 dedup: non-research DOI/title/text does not merge; SHA-256 still merges', () => {
  const nrBody = 'White Paper\nDOI: 10.1234/same\n';
  const nrText = `${nrBody}${seededText(9, 1000)}`;
  const firstNonResearch = documentFromParsed(
    '白皮书A.pdf',
    fakeParsed({ pages: [{ page: 1, text: nrText }], textLength: nrText.length }),
    { id: 'doc-a', sha256: 'sha-a' }
  );
  const secondNonResearch = documentFromParsed(
    '白皮书B.pdf',
    fakeParsed({ pages: [{ page: 1, text: nrText }], textLength: nrText.length }),
    { id: 'doc-b', sha256: 'sha-b' }
  );
  assert.equal(firstNonResearch.exclusionCode, 'FILE_NON_RESEARCH');
  assert.equal(secondNonResearch.exclusionCode, 'FILE_NON_RESEARCH');

  const skipped = deduplicateDocuments([firstNonResearch, secondNonResearch]);
  assert.equal(skipped.mergedCount, 0);
  assert.equal(skipped.groupCount, 0);
  assert.equal(firstNonResearch.possibleDuplicateGroupId, undefined);
  assert.equal(secondNonResearch.possibleDuplicateGroupId, undefined);
  assert.equal(firstNonResearch.parseStatus, 'excluded');
  assert.equal(secondNonResearch.parseStatus, 'excluded');

  const scannedText = seededText(11, 1000);
  const firstScan = documentFromParsed(
    'scan-a.pdf',
    fakeParsed({ isScanned: true, pages: [{ page: 1, text: scannedText }], textLength: scannedText.length }),
    { id: 'doc-sa', sha256: 'sha-sa' }
  );
  const secondScan = documentFromParsed(
    'scan-b.pdf',
    fakeParsed({ isScanned: true, pages: [{ page: 1, text: scannedText }], textLength: scannedText.length }),
    { id: 'doc-sb', sha256: 'sha-sb' }
  );
  const scannedResult = deduplicateDocuments([firstScan, secondScan]);
  assert.equal(scannedResult.mergedCount, 0);
  assert.equal(scannedResult.groupCount, 0);

  const encryptedParsed = fakeParsed({
    pages: [],
    pageCount: 0,
    textLength: 0,
    isEncrypted: true,
    error: 'encrypted'
  });
  const encryptedA = documentFromParsed('enc-a.pdf', encryptedParsed, { id: 'doc-ea', sha256: 'sha-same' });
  const encryptedB = documentFromParsed('enc-b.pdf', encryptedParsed, { id: 'doc-eb', sha256: 'sha-same' });
  const shaResult = deduplicateDocuments([encryptedA, encryptedB]);
  assert.equal(shaResult.mergedCount, 1);
  assert.equal(shaResult.groupCount, 1);
  assert.equal(shaResult.duplicateGroups[0].canonical, encryptedA);
  assert.equal(encryptedB.parseStatus, 'excluded');
  assert.equal(encryptedB.duplicateOf, 'doc-ea');
  assert.equal(encryptedB.duplicateKind, 'sha256');
});

test('A16 dedup: eligible research documents still merge by DOI', () => {
  const textA = `Research title for DOI merging\nDOI: 10.5555/same\n${seededText(12, 600)}`;
  const textB = `Different research title here\nDOI: 10.5555/same\n${seededText(13, 600)}`;
  const first = documentFromParsed(
    'paper-a.pdf',
    fakeParsed({ pages: [{ page: 1, text: textA }], textLength: textA.length }),
    { id: 'doc-pa', sha256: 'sha-pa' }
  );
  const second = documentFromParsed(
    'paper-b.pdf',
    fakeParsed({ pages: [{ page: 1, text: textB }], textLength: textB.length }),
    { id: 'doc-pb', sha256: 'sha-pb' }
  );
  assert.equal(first.parseStatus, 'parsed');
  assert.equal(second.parseStatus, 'parsed');

  const result = deduplicateDocuments([first, second]);
  assert.equal(result.mergedCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(second.duplicateKind, 'doi');
});

test('A16 publicDocument/stat counts across a mixed batch', () => {
  const documents = [
    documentFromParsed('enc.pdf', fakeParsed({
      pages: [], pageCount: 0, textLength: 0, isEncrypted: true, error: 'encrypted'
    })),
    documentFromParsed('scan.pdf', fakeParsed({
      pages: [{ page: 1, text: '' }], textLength: 0, isScanned: true
    })),
    documentFromParsed('N01_测试乱码.pdf', fakeParsed({
      pages: n01GarbledPages(), chineseChars: 0
    })),
    documentFromParsed('课件.pdf', fakeParsed()),
    documentFromParsed('paper.pdf', fakeParsed())
  ];
  const stats = statsFor(documents);

  assert.equal(stats.documentsUploaded, 5);
  assert.equal(stats.documentsExcluded, 4);
  assert.equal(stats.documentsFailed, 0);
  assert.equal(stats.documentsAnalyzed, 1);
  assert.equal(stats.encryptedExcluded, 1);
  assert.equal(stats.scannedExcluded, 1);
  assert.equal(stats.cidGarbledExcluded, 1);
  assert.equal(stats.nonResearchExcluded, 1);

  const safe = documents.map(publicDocument);
  assert.deepEqual(safe.map((document) => document.exclusionCode), [
    'FILE_ENCRYPTED',
    'FILE_SCANNED',
    'FILE_CID_GARBLED',
    'FILE_NON_RESEARCH',
    null
  ]);
  assert.deepEqual(safe.map((document) => document.isNonResearch), [false, false, false, true, false]);
  assert.deepEqual(safe.map((document) => document.failureCode), [null, null, null, null, null]);
  for (const document of safe) {
    assert.equal(Object.prototype.hasOwnProperty.call(document, 'path'), false);
  }
});

test('A16 58-document simulation: N01 CID excluded, 8 scanned + 1 dedup, 48 analyzed', () => {
  const documents = [];

  // 8 scanned/no-text documents (unchanged).
  for (let index = 1; index <= 8; index += 1) {
    documents.push(documentFromParsed(`scan-${index}.pdf`, fakeParsed({
      isScanned: true,
      pages: [{ page: 1, text: '' }],
      textLength: 0
    })));
  }

  // The audited N01 file: Chinese filename, 0 CJK, 2492/14371 suspicious.
  const n01Name = 'N01_机器人和人工智能对就业的影响及趋势_2019.pdf';
  const n01 = documentFromParsed(n01Name, fakeParsed({
    pages: n01GarbledPages(),
    chineseChars: 0
  }));
  documents.push(n01);

  // The 58 corpus also contains one real duplicate pair (W01/W02 revision).
  const duplicateText = `Duplicate revision study\nDOI: 10.7777/w01-w02\n${seededText(70, 800)}`;
  const canonical = documentFromParsed('dup-W01.pdf', fakeParsed({
    pages: [{ page: 1, text: duplicateText }],
    textLength: duplicateText.length
  }), { id: 'doc-dup-canonical', sha256: 'sha-dup-canonical' });
  const duplicate = documentFromParsed('dup-W02.pdf', fakeParsed({
    pages: [{ page: 1, text: duplicateText }],
    textLength: duplicateText.length
  }), { id: 'doc-dup-copy', sha256: 'sha-dup-copy' });
  documents.push(canonical, duplicate);

  // Remaining 47 clean research papers; 政策/报告/指南 must not trigger.
  for (let index = 1; index <= 47; index += 1) {
    const text = `${seededText(index + 100, 900)} 政策 报告 指南`;
    documents.push(documentFromParsed(`research-${index}.pdf`, fakeParsed({
      pages: [{ page: 1, text }],
      textLength: text.length
    })));
  }

  assert.equal(documents.length, 58);
  assert.equal(n01.exclusionCode, 'FILE_CID_GARBLED');
  assert.equal(n01.parseStatus, 'excluded');
  assert.equal(documentFailure(n01), null);

  const result = deduplicateDocuments(documents);
  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(duplicate.parseStatus, 'excluded');

  const stats = statsFor(documents);
  assert.equal(stats.documentsUploaded, 58);
  assert.equal(stats.documentsParsed, 58);
  assert.equal(stats.documentsAnalyzed, 48);
  assert.equal(stats.documentsExcluded, 10);
  assert.equal(stats.documentsFailed, 0);
  assert.equal(stats.encryptedExcluded, 0);
  assert.equal(stats.scannedExcluded, 8);
  assert.equal(stats.cidGarbledExcluded, 1);
  assert.equal(stats.nonResearchExcluded, 0);
  assert.equal(stats.dedupMerged, 1);
  assert.equal(stats.duplicateGroups, 1);
  assert.equal(stats.possibleDuplicates, 0);
});

function main() {
  for (const entry of tests) {
    try {
      entry.fn();
      passed += 1;
      console.log(`PASS ${entry.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${entry.name}`);
      console.error(error && error.stack ? error.stack : error);
    }
  }
  console.log(`M5_CLASSIFY_UNIT_DONE passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main();
