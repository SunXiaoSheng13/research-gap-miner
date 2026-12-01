'use strict';

/**
 * M5 A13 dedup unit checks.
 *
 * Covers SHA-256 duplicates, page-1 labelled DOI duplicates (including a
 * bilingual pair), documents that must not merge (no DOI / different DOI /
 * DOI only on page 2), first-document canonical retention, public fields and
 * stats. Fake in-memory documents only: no real PDF, LLM or DB is used.
 *
 * Run: node tests/m5-dedup-unit.js
 * This is a Dev check, not an acceptance test.
 */

const assert = require('node:assert/strict');

const {
  deduplicateDocuments,
  extractDoiFromText,
  normalizeDoi,
  publicDocument,
  buildStats
} = require('../src/m3');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function fakeDoc(overrides = {}) {
  return Object.assign({
    id: 'doc-1',
    name: '1.pdf',
    path: 'data/uploads/proj/doc-1.pdf',
    sha256: null,
    lang: 'en',
    pages: [{ page: 1, text: '' }],
    pageCount: 1,
    textLength: 0,
    parseError: null,
    excludedReason: null,
    parseStatus: 'parsed'
  }, overrides);
}

function cleanStats(documents, fileCount) {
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
    input: { fileCount: fileCount === undefined ? documents.length : fileCount },
    warnings: []
  });
}

test('A13: same SHA-256 under a different filename merges into the first document', () => {
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-aaa',
    lang: 'en',
    pages: [{ page: 1, text: 'same file' }]
  });
  const renamed = fakeDoc({
    id: 'doc-b',
    name: 'A-renamed.pdf',
    sha256: 'sha-aaa',
    lang: 'en',
    pages: [{ page: 1, text: 'same file' }]
  });

  const result = deduplicateDocuments([first, renamed]);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].id, 'dup-1');
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(result.duplicateGroups[0].bilingual, false);

  assert.equal(first.parseStatus, 'parsed');
  assert.equal(first.excludedReason, null);
  assert.equal(first.duplicateOf, undefined);
  assert.equal(first.duplicateGroupId, 'dup-1');
  assert.equal(first.bilingual, false);

  assert.equal(renamed.parseStatus, 'excluded');
  assert.equal(renamed.duplicateOf, 'doc-a');
  assert.equal(renamed.duplicateGroupId, 'dup-1');
  assert.equal(renamed.duplicateKind, 'sha256');
  assert.equal(renamed.bilingual, false);
  assert.equal(
    renamed.excludedReason,
    '重复文献：与「A.pdf」同一 DOI/相同文件；未重复分析'
  );
  assert.deepEqual(result.duplicates.map((entry) => entry.document.id), ['doc-b']);
  assert.deepEqual(result.duplicates.map((entry) => entry.kind), ['sha256']);
});

test('A13: same page-1 DOI merges across language versions and marks bilingual', () => {
  const english = fakeDoc({
    id: 'doc-en',
    name: 'English.pdf',
    sha256: 'sha-en',
    lang: 'en',
    pages: [{ page: 1, text: 'Title\nDOI: 10.1000/ABC.def.' }]
  });
  const chinese = fakeDoc({
    id: 'doc-zh',
    name: '中文版.pdf',
    sha256: 'sha-zh',
    lang: 'zh',
    pages: [{ page: 1, text: '标题\nDOI：10.1000/abc.def' }]
  });

  const result = deduplicateDocuments([english, chinese]);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].bilingual, true);
  assert.equal(result.duplicateGroups[0].canonical, english);

  assert.equal(english.parseStatus, 'parsed');
  assert.equal(english.bilingual, true);
  assert.equal(english.duplicateGroupId, 'dup-1');

  assert.equal(chinese.parseStatus, 'excluded');
  assert.equal(chinese.duplicateOf, 'doc-en');
  assert.equal(chinese.duplicateKind, 'doi');
  assert.equal(chinese.bilingual, true);
  assert.equal(
    chinese.excludedReason,
    '重复文献：与「English.pdf」同一 DOI/相同文件；未重复分析'
  );
});

test('A13: labelled DOI parsing normalizes case and trailing punctuation', () => {
  assert.equal(normalizeDoi(' 10.1000/ABC.Def. '), '10.1000/abc.def');
  assert.equal(normalizeDoi('10.1000/ABC),'), '10.1000/abc');
  assert.equal(extractDoiFromText('doi: 10.1000/ABC.def.'), '10.1000/abc.def');
  assert.equal(extractDoiFromText('DOI：10.1000/ABC）'), '10.1000/abc');
  assert.equal(extractDoiFromText('doi 10.5555/xyz'), '10.5555/xyz');
  assert.equal(extractDoiFromText('本文没有 DOI 标签'), null);
});

test('A13: no DOI, different DOI, or a DOI only on page 2 must not merge', () => {
  const noDoiA = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    pages: [{ page: 1, text: 'Coastal erosion risk under changing rainfall patterns' }]
  });
  const noDoiB = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    pages: [{ page: 1, text: 'Urban transit equity and commuter satisfaction' }]
  });
  const doiOne = fakeDoc({
    id: 'doc-c',
    name: 'C.pdf',
    sha256: 'sha-c',
    pages: [{ page: 1, text: 'doi: 10.1000/one' }]
  });
  const doiTwo = fakeDoc({
    id: 'doc-d',
    name: 'D.pdf',
    sha256: 'sha-d',
    pages: [{ page: 1, text: 'doi: 10.1000/two' }]
  });
  const pageTwoOnly = fakeDoc({
    id: 'doc-e',
    name: 'E.pdf',
    sha256: 'sha-e',
    pages: [
      { page: 1, text: 'Gamma note' },
      { page: 2, text: 'References\nDOI: 10.1000/one' }
    ]
  });

  const result = deduplicateDocuments([noDoiA, noDoiB, doiOne, doiTwo, pageTwoOnly]);

  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  assert.deepEqual(result.duplicates, []);
  for (const document of [noDoiA, noDoiB, doiOne, doiTwo, pageTwoOnly]) {
    assert.equal(document.parseStatus, 'parsed');
    assert.equal(document.excludedReason, null);
    assert.equal(document.duplicateOf, undefined);
    assert.equal(document.duplicateGroupId, undefined);
    assert.equal(document.bilingual, undefined);
  }
});

test('A13: the first uploaded document stays canonical for a multi-member group', () => {
  const first = fakeDoc({
    id: 'doc-first',
    name: 'first.pdf',
    sha256: 'sha-first',
    lang: 'zh',
    pages: [{ page: 1, text: 'doi: 10.7777/shared' }]
  });
  const second = fakeDoc({
    id: 'doc-second',
    name: 'second.pdf',
    sha256: 'sha-second',
    lang: 'en',
    pages: [{ page: 1, text: 'DOI: 10.7777/shared' }]
  });
  const third = fakeDoc({
    id: 'doc-third',
    name: 'third.pdf',
    sha256: 'sha-third',
    lang: 'en',
    pages: [{ page: 1, text: 'doi: 10.7777/shared' }]
  });

  const result = deduplicateDocuments([first, second, third]);

  assert.equal(result.mergedCount, 2);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(result.duplicateGroups[0].documents.length, 3);
  assert.equal(first.parseStatus, 'parsed');
  assert.equal(first.duplicateOf, undefined);
  assert.equal(first.duplicateGroupId, 'dup-1');
  assert.equal(first.bilingual, true);
  for (const document of [second, third]) {
    assert.equal(document.parseStatus, 'excluded');
    assert.equal(document.duplicateOf, 'doc-first');
    assert.equal(document.duplicateGroupId, 'dup-1');
    assert.equal(document.duplicateKind, 'doi');
    assert.equal(document.bilingual, true);
  }
});

test('A13: publicDocument exposes duplicate fields without the local path', () => {
  const document = fakeDoc({
    duplicateOf: 'doc-a',
    duplicateGroupId: 'dup-1',
    duplicateKind: 'doi',
    bilingual: true
  });
  const safe = publicDocument(document);

  assert.equal(safe.duplicateOf, 'doc-a');
  assert.equal(safe.duplicateGroupId, 'dup-1');
  assert.equal(safe.duplicateKind, 'doi');
  assert.equal(safe.bilingual, true);
  assert.equal(Object.prototype.hasOwnProperty.call(safe, 'path'), false);
  assert.equal(safe.hasPdf, true);
});

test('A13 stats: merged count and group count reflect only real duplicates', () => {
  const canonical = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pages: [{ page: 1, text: 'doi: 10.9999/shared' }]
  });
  const doiDuplicate = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'zh',
    pages: [{ page: 1, text: 'DOI：10.9999/shared' }]
  });
  const shaDuplicate = fakeDoc({
    id: 'doc-c',
    name: 'C.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pages: [{ page: 1, text: 'no doi' }]
  });
  const standalone = fakeDoc({
    id: 'doc-d',
    name: 'D.pdf',
    sha256: 'sha-d',
    lang: 'en',
    pages: [{ page: 1, text: 'doi: 10.9999/other' }]
  });
  const documents = [canonical, doiDuplicate, shaDuplicate, standalone];

  const result = deduplicateDocuments(documents);
  const stats = cleanStats(documents, 4);

  assert.equal(result.mergedCount, 2);
  assert.equal(result.groupCount, 1);
  assert.equal(stats.documentsUploaded, 4);
  assert.equal(stats.documentsParsed, 4);
  assert.equal(stats.documentsExcluded, 2);
  assert.equal(stats.documentsAnalyzed, 2);
  assert.equal(stats.dedupMerged, 2);
  assert.equal(stats.duplicateGroups, 1);
});

test('A13 stats: a duplicate-free batch keeps its original counts', () => {
  const documents = Array.from({ length: 58 }, (_, index) => fakeDoc({
    id: `doc-${index + 1}`,
    name: `${index + 1}.pdf`,
    sha256: `sha-${index + 1}`,
    lang: 'en',
    pages: [{ page: 1, text: `Unique title ${index + 1}` }]
  }));

  const result = deduplicateDocuments(documents);
  const stats = cleanStats(documents, 58);

  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  assert.equal(stats.documentsUploaded, 58);
  assert.equal(stats.documentsParsed, 58);
  assert.equal(stats.documentsExcluded, 0);
  assert.equal(stats.documentsAnalyzed, 58);
  assert.equal(stats.dedupMerged, 0);
  assert.equal(stats.duplicateGroups, 0);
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
  console.log(`M5_DEDUP_UNIT_DONE passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main();
