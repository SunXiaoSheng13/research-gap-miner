'use strict';

/**
 * M5 A13/D-11 dedup unit checks.
 *
 * Covers SHA-256 and page-1 labelled DOI exact matches, page-1 title
 * normalization and bigram similarity (merge >= 0.90, possible 0.75-0.90),
 * full-text 5-gram similarity (merge >= 0.85, possible 0.65-0.85), rule
 * priority, first-document canonical retention, bilingual groups, public
 * fields and stats. Fake in-memory documents only: no real PDF, LLM or DB.
 *
 * Run: node tests/m5-dedup-unit.js
 * This is a Dev check, not an acceptance test.
 */

const assert = require('node:assert/strict');

const {
  deduplicateDocuments,
  extractDoiFromText,
  normalizeDoi,
  extractTitleFromText,
  titleSimilarity,
  textSimilarity,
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

// Deterministic pseudo-random lowercase text; distinct seeds produce
// independent 5-gram sets for the full-text similarity fixtures.
function seededText(seed, length) {
  let state = (seed >>> 0) || 1;
  let output = '';
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    output += String.fromCharCode(97 + (state % 26));
  }
  return output;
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
    assert.equal(document.possibleDuplicateOf, undefined);
    assert.equal(document.possibleDuplicateGroupId, undefined);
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

test('D-11: DOI exact match takes precedence over title similarity', () => {
  const title = 'Shared high confidence research title';
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pages: [{ page: 1, text: `${title}\nDOI: 10.4000/priority.one` }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'zh',
    pages: [{ page: 1, text: `${title}\nDOI：10.4000/priority.one` }]
  });

  assert.equal(titleSimilarity(title, title), 1);
  const result = deduplicateDocuments([first, second]);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(result.duplicateGroups[0].bilingual, true);
  assert.equal(second.parseStatus, 'excluded');
  assert.equal(second.duplicateKind, 'doi');
  assert.equal(second.duplicateOf, 'doc-a');
});

test('D-11: identical page-1 titles without a DOI merge as title duplicates', () => {
  const title = 'Deep learning for construction safety risk prediction';
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'zh',
    pages: [{ page: 1, text: title }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'en',
    pages: [{ page: 1, text: title }]
  });

  assert.equal(extractTitleFromText(title), title);
  assert.equal(titleSimilarity(title, title), 1);
  const result = deduplicateDocuments([first, second]);
  const stats = cleanStats([first, second], 2);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(result.duplicateGroups[0].bilingual, true);
  assert.equal(result.duplicateGroups[0].documents.length, 2);

  assert.equal(first.parseStatus, 'parsed');
  assert.equal(first.duplicateOf, undefined);
  assert.equal(first.duplicateGroupId, 'dup-1');
  assert.equal(first.bilingual, true);

  assert.equal(second.parseStatus, 'excluded');
  assert.equal(second.duplicateOf, 'doc-a');
  assert.equal(second.duplicateGroupId, 'dup-1');
  assert.equal(second.duplicateKind, 'title');
  assert.equal(second.bilingual, true);
  assert.equal(
    second.excludedReason,
    '重复文献：与「A.pdf」标题高度相似；未重复分析'
  );

  assert.equal(stats.documentsAnalyzed, 1);
  assert.equal(stats.documentsExcluded, 1);
  assert.equal(stats.dedupMerged, 1);
  assert.equal(stats.duplicateGroups, 1);
  assert.equal(stats.possibleDuplicates, 0);
});

test('D-11: title similarity exactly 0.90 merges at the boundary', () => {
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    pages: [{ page: 1, text: 'abcdefghij' }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    pages: [{ page: 1, text: 'abcdefghijk' }]
  });

  assert.equal(titleSimilarity('abcdefghij', 'abcdefghijk'), 0.90);
  const result = deduplicateDocuments([first, second]);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(second.parseStatus, 'excluded');
  assert.equal(second.duplicateKind, 'title');
  assert.equal(second.duplicateOf, 'doc-a');
});

test('D-11: title similarity 0.80 marks possible duplicates without excluding', () => {
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pages: [{ page: 1, text: 'abcdefghij' }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'en',
    pages: [{ page: 1, text: 'abcdefghiX' }]
  });

  assert.equal(titleSimilarity('abcdefghij', 'abcdefghiX'), 0.80);
  const result = deduplicateDocuments([first, second]);
  const stats = cleanStats([first, second], 2);

  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  for (const document of [first, second]) {
    assert.equal(document.parseStatus, 'parsed');
    assert.equal(document.excludedReason, null);
    assert.equal(document.duplicateOf, undefined);
    assert.equal(document.duplicateGroupId, undefined);
    assert.equal(document.possibleDuplicateGroupId, 'pd-1');
    assert.equal(document.possibleDuplicateReason, 'title');
  }
  assert.equal(first.possibleDuplicateOf, 'doc-b');
  assert.equal(second.possibleDuplicateOf, 'doc-a');

  assert.equal(stats.documentsAnalyzed, 2);
  assert.equal(stats.documentsExcluded, 0);
  assert.equal(stats.dedupMerged, 0);
  assert.equal(stats.duplicateGroups, 0);
  assert.equal(stats.possibleDuplicates, 2);
});

test('D-11: title extraction skips DOI, page number, email, number and affiliation lines', () => {
  const pageOne = [
    '1',
    'doi: 10.1234/ignored',
    'author@example.com',
    '2024-01-02',
    '清华大学 土木工程系',
    '中国安全科学学报 2024年第34卷第3期',
    'References',
    'Deep learning for safety risk prediction'
  ].join('\n');
  assert.equal(extractTitleFromText(pageOne), 'Deep learning for safety risk prediction');
  assert.equal(extractTitleFromText('Short'), null);

  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    pages: [
      { page: 1, text: 'References' },
      { page: 2, text: 'Identical title on page two' }
    ]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    pages: [
      { page: 1, text: 'References' },
      { page: 2, text: 'Identical title on page two' }
    ]
  });
  const result = deduplicateDocuments([first, second]);
  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  assert.equal(first.possibleDuplicateGroupId, undefined);
  assert.equal(second.possibleDuplicateGroupId, undefined);
});

test('D-11: NBER headers are ignored and four different working-paper titles do not merge', () => {
  const documents = [
    fakeDoc({
      id: 'doc-w03',
      name: 'W03.pdf',
      sha256: 'sha-w03',
      pages: [{
        page: 1,
        text: [
          'NBER WORKING PAPER SERIES',
          'STILL WATERS, RAPID CURRENTS:',
          'EARLY LABOR MARKET IMPACTS OF GENERATIVE AI',
          'Philipp Humlum',
          'Emil Vestergaard',
          'Working Paper 33777',
          'NATIONAL BUREAU OF ECONOMIC RESEARCH',
          'http://www.nber.org/papers/w33777'
        ].join('\n')
      }]
    }),
    fakeDoc({
      id: 'doc-w06',
      name: 'W06.pdf',
      sha256: 'sha-w06',
      pages: [{
        page: 1,
        text: [
          'NBER WORKING PAPER SERIES',
          'THE SIMPLE MACROECONOMICS OF AI',
          'Daron Acemoglu',
          'Working Paper 32487',
          'NATIONAL BUREAU OF ECONOMIC RESEARCH',
          'http://www.nber.org/papers/w32487'
        ].join('\n')
      }]
    }),
    fakeDoc({
      id: 'doc-w07',
      name: 'W07.pdf',
      sha256: 'sha-w07',
      pages: [{
        page: 1,
        text: [
          'NBER WORKING PAPER SERIES',
          'THE WRONG KIND OF AI:',
          'ARTIFICIAL INTELLIGENCE AND THE DIRECTION OF TECHNOLOGICAL CHANGE',
          'Daron Acemoglu',
          'Pascual Restrepo',
          'Working Paper 25682',
          'NATIONAL BUREAU OF ECONOMIC RESEARCH',
          'http://www.nber.org/papers/w25682'
        ].join('\n')
      }]
    }),
    fakeDoc({
      id: 'doc-w08',
      name: 'W08.pdf',
      sha256: 'sha-w08',
      pages: [{
        page: 1,
        text: [
          'NBER WORKING PAPER SERIES',
          'AI AND JOBS:',
          'EVIDENCE FROM ONLINE VACANCIES',
          'Daron Acemoglu',
          'David Autor',
          'Working Paper 28257',
          'NATIONAL BUREAU OF ECONOMIC RESEARCH',
          'http://www.nber.org/papers/w28257'
        ].join('\n')
      }]
    })
  ];

  assert.equal(
    extractTitleFromText(documents[0].pages[0].text),
    'STILL WATERS, RAPID CURRENTS: EARLY LABOR MARKET IMPACTS OF GENERATIVE AI'
  );
  assert.equal(
    extractTitleFromText(documents[1].pages[0].text),
    'THE SIMPLE MACROECONOMICS OF AI'
  );
  assert.equal(
    extractTitleFromText(documents[2].pages[0].text),
    'THE WRONG KIND OF AI: ARTIFICIAL INTELLIGENCE AND THE DIRECTION OF TECHNOLOGICAL CHANGE'
  );
  assert.equal(
    extractTitleFromText(documents[3].pages[0].text),
    'AI AND JOBS: EVIDENCE FROM ONLINE VACANCIES'
  );

  const result = deduplicateDocuments(documents);
  const stats = cleanStats(documents, 4);

  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  assert.equal(stats.documentsAnalyzed, 4);
  assert.equal(stats.documentsExcluded, 0);
  assert.equal(stats.possibleDuplicates, 0);
});

test('D-11: two-line titles join without swallowing author lines', () => {
  const titleCasePage = [
    'Still Waters, Rapid Currents:',
    'Early Labor Market Impacts of Generative AI',
    'Philipp Humlum',
    'Emil Vestergaard'
  ].join('\n');
  assert.equal(
    extractTitleFromText(titleCasePage),
    'Still Waters, Rapid Currents: Early Labor Market Impacts of Generative AI'
  );
  assert.equal(
    extractTitleFromText('Still Waters, Rapid Currents:\nPhilipp Humlum and Emil Vestergaard'),
    'Still Waters, Rapid Currents:'
  );

  const completeTitlePage = [
    'The Simple Macroeconomics of AI',
    'Daron Acemoglu',
    'Working Paper 32487'
  ].join('\n');
  assert.equal(extractTitleFromText(completeTitlePage), 'The Simple Macroeconomics of AI');

  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    pages: [{ page: 1, text: completeTitlePage }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    pages: [{ page: 1, text: completeTitlePage }]
  });
  const result = deduplicateDocuments([first, second]);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(second.duplicateKind, 'title');
  assert.equal(first.duplicateGroupId, 'dup-1');
});

test('D-11: publication and institution header lines are skipped before a real title', () => {
  const page = [
    'NBER WORKING PAPER SERIES',
    'NATIONAL BUREAU OF ECONOMIC RESEARCH',
    'WORKING PAPER 33777',
    'DISCUSSION PAPER SERIES',
    'IZA Discussion Paper',
    'CESifo Working Paper',
    'WORLD BANK POLICY RESEARCH WORKING PAPER',
    'ILO Working Paper 140',
    'BFI Working Paper',
    'arXiv:2502.00001 [econ.GN]',
    'American Economic Association',
    'ISSN 1234-5678',
    'DOI: 10.1234/ignored',
    'http://example.org/paper',
    'JEL Classification: J24, O33',
    'This version: June 2024',
    'Preliminary',
    'University of Chicago',
    'Department of Economics',
    'A Real Title That Must Survive'
  ].join('\n');

  assert.equal(extractTitleFromText(page), 'A Real Title That Must Survive');
});

test('D-11: full-text 5-gram similarity >= 0.85 merges as a text duplicate', () => {
  const shared = seededText(1, 1000);
  const extended = `${shared}${seededText(2, 150)}`;
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pages: [{ page: 1, text: shared }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'zh',
    pages: [{ page: 1, text: extended }]
  });

  assert.ok(textSimilarity(shared, extended) >= 0.85);
  const result = deduplicateDocuments([first, second]);
  const stats = cleanStats([first, second], 2);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.equal(result.duplicateGroups[0].bilingual, true);
  assert.equal(second.parseStatus, 'excluded');
  assert.equal(second.duplicateOf, 'doc-a');
  assert.equal(second.duplicateKind, 'text');
  assert.equal(
    second.excludedReason,
    '重复文献：与「A.pdf」全文高度相似；未重复分析'
  );
  assert.equal(stats.documentsAnalyzed, 1);
  assert.equal(stats.documentsExcluded, 1);
  assert.equal(stats.dedupMerged, 1);
  assert.equal(stats.duplicateGroups, 1);
  assert.equal(stats.possibleDuplicates, 0);
});

test('D-11: full-text 5-gram similarity 0.75 marks possible without excluding', () => {
  const shared = seededText(3, 1000);
  const extended = `${shared}${seededText(4, 300)}`;
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pages: [{ page: 1, text: shared }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'en',
    pages: [{ page: 1, text: extended }]
  });

  const score = textSimilarity(shared, extended);
  assert.ok(score >= 0.65 && score < 0.85, `unexpected text score ${score}`);
  const result = deduplicateDocuments([first, second]);
  const stats = cleanStats([first, second], 2);

  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  for (const document of [first, second]) {
    assert.equal(document.parseStatus, 'parsed');
    assert.equal(document.excludedReason, null);
    assert.equal(document.duplicateOf, undefined);
    assert.equal(document.duplicateGroupId, undefined);
    assert.equal(document.possibleDuplicateGroupId, 'pd-1');
    assert.equal(document.possibleDuplicateReason, 'text');
  }
  assert.equal(first.possibleDuplicateOf, 'doc-b');
  assert.equal(second.possibleDuplicateOf, 'doc-a');
  assert.equal(stats.documentsAnalyzed, 2);
  assert.equal(stats.documentsExcluded, 0);
  assert.equal(stats.dedupMerged, 0);
  assert.equal(stats.duplicateGroups, 0);
  assert.equal(stats.possibleDuplicates, 2);
});

test('D-11: different titles and different full texts neither merge nor mark possible', () => {
  const titleA = 'Quantum chemistry of graphene surfaces';
  const titleB = 'Medieval poetry and Song dynasty aesthetics';
  const longA = seededText(5, 1000);
  const longB = seededText(6, 1000);

  assert.ok(titleSimilarity(titleA, titleB) < 0.75);
  assert.ok(textSimilarity(longA, longB) < 0.65);

  const documents = [
    fakeDoc({ id: 'doc-a', name: 'A.pdf', sha256: 'sha-a', pages: [{ page: 1, text: titleA }] }),
    fakeDoc({ id: 'doc-b', name: 'B.pdf', sha256: 'sha-b', pages: [{ page: 1, text: titleB }] }),
    fakeDoc({ id: 'doc-c', name: 'C.pdf', sha256: 'sha-c', pages: [{ page: 1, text: longA }] }),
    fakeDoc({ id: 'doc-d', name: 'D.pdf', sha256: 'sha-d', pages: [{ page: 1, text: longB }] })
  ];
  const result = deduplicateDocuments(documents);
  const stats = cleanStats(documents, 4);

  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  for (const document of documents) {
    assert.equal(document.parseStatus, 'parsed');
    assert.equal(document.excludedReason, null);
    assert.equal(document.duplicateOf, undefined);
    assert.equal(document.duplicateGroupId, undefined);
    assert.equal(document.possibleDuplicateGroupId, undefined);
  }
  assert.equal(stats.documentsAnalyzed, 4);
  assert.equal(stats.documentsExcluded, 0);
  assert.equal(stats.possibleDuplicates, 0);
});

test('D-11: full text shorter than 500 normalized characters is not compared', () => {
  const shortText = 'a'.repeat(400);
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    pages: [{ page: 1, text: shortText }]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    pages: [{ page: 1, text: shortText }]
  });

  assert.equal(textSimilarity(shortText, shortText), 0);
  const result = deduplicateDocuments([first, second]);
  assert.equal(result.mergedCount, 0);
  assert.equal(result.groupCount, 0);
  assert.equal(first.possibleDuplicateGroupId, undefined);
  assert.equal(second.possibleDuplicateGroupId, undefined);
});

test('D-11: the first and most complete document stays canonical; the copy stays in the group', () => {
  const doiLine = 'DOI: 10.5000/full';
  const first = fakeDoc({
    id: 'doc-a',
    name: 'A.pdf',
    sha256: 'sha-a',
    lang: 'en',
    pageCount: 2,
    textLength: 800,
    pages: [
      { page: 1, text: `Full research report title\n${doiLine}` },
      { page: 2, text: seededText(7, 700) }
    ]
  });
  const second = fakeDoc({
    id: 'doc-b',
    name: 'B.pdf',
    sha256: 'sha-b',
    lang: 'en',
    pageCount: 1,
    textLength: 30,
    pages: [{ page: 1, text: `Full research report title\n${doiLine}` }]
  });

  const result = deduplicateDocuments([first, second]);

  assert.equal(result.mergedCount, 1);
  assert.equal(result.groupCount, 1);
  assert.equal(result.duplicateGroups[0].canonical, first);
  assert.deepEqual(
    result.duplicateGroups[0].documents.map((document) => document.id),
    ['doc-a', 'doc-b']
  );
  assert.equal(first.pageCount > second.pageCount, true);
  assert.equal(first.parseStatus, 'parsed');
  assert.equal(second.parseStatus, 'excluded');
  assert.equal(second.duplicateKind, 'doi');
});

test('D-11: publicDocument exposes duplicate and possible fields without the local path', () => {
  const document = fakeDoc({
    duplicateOf: 'doc-a',
    duplicateGroupId: 'dup-1',
    duplicateKind: 'title',
    bilingual: true,
    possibleDuplicateOf: 'doc-c',
    possibleDuplicateGroupId: 'pd-2',
    possibleDuplicateReason: 'text'
  });
  const safe = publicDocument(document);

  assert.equal(safe.duplicateOf, 'doc-a');
  assert.equal(safe.duplicateGroupId, 'dup-1');
  assert.equal(safe.duplicateKind, 'title');
  assert.equal(safe.bilingual, true);
  assert.equal(safe.possibleDuplicateOf, 'doc-c');
  assert.equal(safe.possibleDuplicateGroupId, 'pd-2');
  assert.equal(safe.possibleDuplicateReason, 'text');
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
  assert.equal(stats.possibleDuplicates, 0);
});

test('A13 stats: a 58-document duplicate-free batch keeps dedup 0 and possible 0', () => {
  const documents = Array.from({ length: 58 }, (_, index) => fakeDoc({
    id: `doc-${index + 1}`,
    name: `${index + 1}.pdf`,
    sha256: `sha-${index + 1}`,
    lang: index % 2 === 0 ? 'zh' : 'en',
    pages: [{ page: 1, text: seededText(index + 10, 1000) }]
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
  assert.equal(stats.possibleDuplicates, 0);
  for (const document of documents) {
    assert.equal(document.possibleDuplicateGroupId, undefined);
  }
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
