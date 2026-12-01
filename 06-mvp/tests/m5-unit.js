'use strict';

/**
 * M5 unit checks for A28 (gap score/rank/components) and A29 (topic
 * innovationDelta/contribution/risks). No real LLM is called.
 *
 * Run: node tests/m5-unit.js
 * This is a Dev check, not an acceptance test.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { initDb, getDb } = require('../src/db');
const pipeline = require('../src/pipeline');
const store = require('../src/m3-store');
const report = require('../src/report');

const FORMULA = '证据权重×log2(1+文献数)×相关性';

let passed = 0;
let failed = 0;
let tempDir = '';
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function close(a, b) {
  return Math.abs(a - b) < 1e-12;
}

function docWith(id, name, text) {
  return {
    id,
    name,
    pages: [{ page: 1, text }]
  };
}

function evidence(documentName, quote) {
  return { documentName, page: 1, quote };
}

const DOC_A = docWith('doc-a', 'A.pdf', '已有研究仅覆盖白天场景，缺少夜间施工验证，方法单一。');
const DOC_B = docWith('doc-b', 'B.pdf', '样本主要来自城市项目，县域与农村样本不足。');
const DOC_C = docWith('doc-c', 'C.pdf', '方法采用单一模型，缺少多模型对比实验与外部验证。');
const DOC_D = docWith('doc-d', 'D.pdf', '数据标注依赖人工，标注一致性风险较高且成本较高。');
const DOCS = [DOC_A, DOC_B, DOC_C, DOC_D];

function gapRows(projectId) {
  const storage = getDb();
  if (storage.backend === 'sqlite') {
    return storage.raw.prepare('SELECT * FROM gaps WHERE project_id = ?').all(projectId);
  }
  return storage.data.tables.gaps.filter((row) => row.project_id === projectId);
}

function topicFixture(overrides = {}) {
  return Object.assign({
    name: '夜间施工安全监测选题',
    question: '夜间施工场景下现有监测模型是否可靠？',
    gapIds: ['G-001'],
    methodPath: '构建夜间场景数据集并比较现有模型。',
    innovation: '将验证场景从白天扩展到夜间。',
    innovationDelta: '相对 A.pdf 增加了夜间与低照度场景，并给出失效边界。',
    comparisonDoc: 'A.pdf',
    contribution: '理论贡献为场景边界模型，方法贡献为低照度增强流程。',
    risks: '数据风险为夜间样本不足；现场风险为工地准入；伦理风险为人员隐私；技术风险为模型泛化。',
    scope: '适中',
    scopeReason: '聚焦单一施工阶段，数据与实验范围可控。',
    workload: '中'
  }, overrides);
}

function formalGapFixture() {
  return {
    id: 'G-001',
    title: '夜间施工场景覆盖不足',
    type: '场景',
    level: 'E1',
    status: 'formal',
    docCount: 1,
    rationale: '作者明确自述缺少夜间验证。',
    evidence: [{
      documentId: 'doc-a',
      documentName: 'A.pdf',
      page: 1,
      quote: '缺少夜间施工验证',
      matchType: 'page',
      level: 'E1',
      verified: true
    }]
  };
}

/* ---------------- A28 ---------------- */

test('A28: formula is recomputable and E2 with more documents outranks E1', () => {
  const candidates = [
    {
      title: '夜间场景验证缺口',
      type: '验证',
      level: 'E1',
      rationale: '作者自述缺少夜间验证。',
      evidence: [evidence('A.pdf', '缺少夜间施工验证')]
    },
    {
      title: '跨文献数据覆盖不足',
      type: '数据',
      level: 'E2',
      rationale: '四篇文献分别提供原文。',
      evidence: [
        evidence('A.pdf', '已有研究仅覆盖白天场景'),
        evidence('B.pdf', '样本主要来自城市项目'),
        evidence('C.pdf', '缺少多模型对比实验'),
        evidence('D.pdf', '标注一致性风险较高')
      ]
    },
    {
      title: '方法对比不足',
      type: '方法',
      level: 'E2',
      rationale: '三篇文献分别提供原文。',
      evidence: [
        evidence('A.pdf', '缺少夜间施工验证'),
        evidence('B.pdf', '样本主要来自城市项目'),
        evidence('C.pdf', '方法采用单一模型')
      ]
    }
  ];

  const result = pipeline.evaluateGapCandidates(DOCS, candidates, { maxGaps: 30 });
  assert.equal(result.gaps.length, 3);

  const byTitle = new Map(result.gaps.map((gap) => [gap.title, gap]));
  const cross = byTitle.get('跨文献数据覆盖不足');
  const night = byTitle.get('夜间场景验证缺口');
  const method = byTitle.get('方法对比不足');

  assert.equal(cross.docCount, 4);
  assert.equal(cross.scoreComponents.evidenceWeight, 1);
  assert.equal(cross.scoreComponents.docCount, 4);
  assert.equal(cross.scoreComponents.relevance, 1);
  assert.equal(cross.scoreComponents.formula, FORMULA);
  assert.ok(close(cross.score, 1 * Math.log2(5) * 1));

  assert.equal(night.docCount, 1);
  assert.equal(night.scoreComponents.evidenceWeight, 2);
  assert.ok(close(night.score, 2 * Math.log2(2) * 1));

  assert.equal(method.docCount, 3);
  assert.equal(method.scoreComponents.evidenceWeight, 1);
  assert.ok(close(method.score, 1 * Math.log2(4) * 1));

  // 4-doc E2 (2.3219) > 1-doc E1 (2.0) > 3-doc E2 (2.0, E1 wins the tie).
  assert.deepEqual(result.gaps.map((gap) => gap.title), [
    '跨文献数据覆盖不足',
    '夜间场景验证缺口',
    '方法对比不足'
  ]);
  assert.deepEqual(result.gaps.map((gap) => gap.rank), [1, 2, 3]);
  assert.deepEqual(result.gaps.map((gap) => gap.id), ['G-001', 'G-002', 'G-003']);
});

test('A28: equal scores are stable, deterministic and IDs stay continuous', () => {
  const first = {
    title: '甲类场景缺口',
    type: '场景',
    level: 'E1',
    rationale: '甲。',
    evidence: [evidence('A.pdf', '缺少夜间施工验证')]
  };
  const second = {
    title: '乙类数据缺口',
    type: '数据',
    level: 'E1',
    rationale: '乙。',
    evidence: [evidence('B.pdf', '样本主要来自城市项目')]
  };

  const forward = pipeline.evaluateGapCandidates(DOCS, [first, second], { maxGaps: 30 });
  const backward = pipeline.evaluateGapCandidates(DOCS, [second, first], { maxGaps: 30 });

  assert.deepEqual(forward.gaps.map((gap) => gap.title), backward.gaps.map((gap) => gap.title));
  assert.deepEqual(forward.gaps.map((gap) => gap.id), backward.gaps.map((gap) => gap.id));
  assert.deepEqual(forward.gaps.map((gap) => gap.rank), [1, 2]);
  assert.deepEqual(forward.gaps.map((gap) => gap.id), ['G-001', 'G-002']);
  assert.deepEqual(forward.gaps.map((gap) => gap.score), backward.gaps.map((gap) => gap.score));
  assert.deepEqual(forward.gaps.map((gap) => gap.title), [
    '甲类场景缺口',
    '乙类数据缺口'
  ].slice().sort((a, b) => a.localeCompare(b, 'zh-CN')));

  for (const gap of forward.gaps) {
    assert.equal(gap.score, 2);
    assert.deepEqual(gap.scoreComponents, {
      evidenceWeight: 2,
      docCount: 1,
      relevance: 1,
      formula: FORMULA
    });
  }
});

test('A28: relevance option is preserved in the score and components', () => {
  const single = [{
    title: '夜间场景验证缺口',
    type: '验证',
    level: 'E1',
    rationale: '作者自述。',
    evidence: [evidence('A.pdf', '缺少夜间施工验证')]
  }];
  const result = pipeline.evaluateGapCandidates(DOCS, single, { maxGaps: 30, relevance: 2 });
  assert.equal(result.gaps.length, 1);
  assert.equal(result.gaps[0].scoreComponents.relevance, 2);
  assert.equal(result.gaps[0].scoreComponents.evidenceWeight, 2);
  assert.ok(close(result.gaps[0].score, 4));
});

test('A28: saveGaps persists real score/rank/components, never 0 for formal gaps', () => {
  const project = store.createProject({ jobId: null, name: 'm5-a28-save' });
  const result = pipeline.evaluateGapCandidates(DOCS, [
    {
      title: '夜间场景验证缺口',
      type: '验证',
      level: 'E1',
      rationale: '作者自述。',
      evidence: [evidence('A.pdf', '缺少夜间施工验证')]
    },
    {
      title: '跨文献数据覆盖不足',
      type: '数据',
      level: 'E2',
      rationale: '四篇文献。',
      evidence: [
        evidence('A.pdf', '已有研究仅覆盖白天场景'),
        evidence('B.pdf', '样本主要来自城市项目'),
        evidence('C.pdf', '缺少多模型对比实验'),
        evidence('D.pdf', '标注一致性风险较高')
      ]
    }
  ], { maxGaps: 30 });
  const e3 = [{
    id: 'E3-001',
    title: '待核实线索',
    type: '方法',
    level: 'E3',
    status: 'pending_verification',
    docCount: 1,
    evidence: []
  }];
  const saved = store.saveGaps(project.id, result.gaps, e3);
  const rows = gapRows(project.id);
  const formalRows = rows.filter((row) => row.status === 'formal');
  const e3Rows = rows.filter((row) => row.status === 'pending_verification');

  assert.equal(formalRows.length, 2);
  assert.equal(e3Rows.length, 1);
  assert.equal(Object.keys(saved.displayToDb).length, 3);
  for (const row of formalRows) {
    const components = JSON.parse(row.score_components);
    const expected = result.gaps.find((gap) => gap.id === components.displayId);
    assert.ok(expected, `missing evaluated gap for DB row ${row.title}`);
    assert.equal(row.score, expected.score);
    assert.ok(row.score > 0, 'formal gap score must not be the old 0 placeholder');
    assert.equal(row.rank, expected.rank);
    assert.ok(Number.isInteger(row.rank) && row.rank >= 1);
    assert.equal(components.evidenceWeight, expected.scoreComponents.evidenceWeight);
    assert.equal(components.docCount, expected.scoreComponents.docCount);
    assert.equal(components.relevance, expected.scoreComponents.relevance);
    assert.equal(components.formula, FORMULA);
  }
  assert.equal(e3Rows[0].rank, null);
});

test('A28 report: score/rank/components are shown; old results use 未提供', () => {
  const result = {
    documents: [],
    gaps: [
      {
        id: 'G-001',
        title: '新结果缺口',
        type: '方法',
        level: 'E1',
        status: 'formal',
        docCount: 3,
        rationale: '理由。',
        rank: 1,
        score: 2 * Math.log2(4),
        scoreComponents: {
          evidenceWeight: 2,
          docCount: 3,
          relevance: 1,
          formula: FORMULA
        },
        evidence: []
      },
      {
        id: 'G-002',
        title: '旧结果缺口',
        type: '数据',
        level: 'E2',
        status: 'formal',
        docCount: 2,
        rationale: '理由。',
        evidence: []
      }
    ],
    topics: [],
    stats: {}
  };
  const model = report.buildReportModel({
    project: { id: 'proj-1', name: 'M5 报告' },
    job: { id: 'job-1', status: 'succeeded' },
    result,
    generatedAt: new Date('2026-12-01T00:00:00Z')
  });

  const fresh = model.gaps[0];
  assert.equal(fresh.rank, 1);
  assert.equal(fresh.rankText, '1');
  assert.ok(close(fresh.score, 4));
  assert.equal(fresh.scoreText, '4');
  assert.equal(fresh.scoreComponents.provided, true);
  assert.equal(fresh.scoreComponents.evidenceWeight, 2);
  assert.equal(fresh.scoreComponents.evidenceWeightText, '2');
  assert.equal(fresh.scoreComponents.docCount, 3);
  assert.equal(fresh.scoreComponents.relevance, 1);
  assert.equal(fresh.scoreComponents.formula, FORMULA);

  const old = model.gaps[1];
  assert.equal(old.rank, null);
  assert.equal(old.rankText, '未提供');
  assert.equal(old.score, null);
  assert.equal(old.scoreText, '未提供');
  assert.equal(old.scoreComponents.provided, false);
  assert.equal(old.scoreComponents.evidenceWeightText, '未提供');
  assert.equal(old.scoreComponents.docCountText, '未提供');
  assert.equal(old.scoreComponents.relevanceText, '未提供');
  assert.equal(old.scoreComponents.formula, '未提供');
});

/* ---------------- A29 ---------------- */

test('A29: complete topic fields pass and are written to the result', () => {
  const result = pipeline.evaluateTopicCandidates([topicFixture()], [formalGapFixture()]);
  assert.equal(result.topics.length, 1);
  assert.equal(result.rejected.length, 0);
  const topic = result.topics[0];
  assert.equal(topic.id, 'T-001');
  assert.equal(topic.innovationDelta, topicFixture().innovationDelta);
  assert.equal(topic.contribution, topicFixture().contribution);
  assert.equal(topic.risks, topicFixture().risks);
  assert.equal(topic.evidence.length, 1);
});

test('A29: missing/blank innovationDelta, contribution or risks is rejected', () => {
  for (const field of ['innovationDelta', 'contribution', 'risks']) {
    const blank = topicFixture({ [field]: '   ' });
    const blankResult = pipeline.evaluateTopicCandidates([blank], [formalGapFixture()]);
    assert.equal(blankResult.topics.length, 0);
    assert.equal(blankResult.rejected[0].reason, 'TOPIC_FIELDS_MISSING');

    const missing = topicFixture();
    delete missing[field];
    const missingResult = pipeline.evaluateTopicCandidates([missing], [formalGapFixture()]);
    assert.equal(missingResult.topics.length, 0);
    assert.equal(missingResult.rejected[0].reason, 'TOPIC_FIELDS_MISSING');
  }
});

test('A29: generateTopics prompt asks for the new fields and a full response passes', async () => {
  const prompts = [];
  const fakeChat = async ({ user }) => {
    prompts.push(user);
    return {
      topics: [
        topicFixture({ name: '选题一' }),
        topicFixture({ name: '选题二' }),
        topicFixture({ name: '选题三' })
      ]
    };
  };
  const topics = await pipeline.generateTopics([formalGapFixture()], { chat: fakeChat });

  assert.equal(topics.length, 3);
  assert.equal(prompts.length, 1);
  for (const field of ['innovationDelta', 'contribution', 'risks']) {
    assert.ok(prompts[0].includes(`"${field}"`), `prompt must mention ${field}`);
  }
  assert.ok(prompts[0].includes('comparisonDoc'));
  for (const topic of topics) {
    assert.equal(typeof topic.innovationDelta, 'string');
    assert.ok(topic.innovationDelta.length > 0);
    assert.equal(typeof topic.contribution, 'string');
    assert.ok(topic.contribution.length > 0);
    assert.equal(typeof topic.risks, 'string');
    assert.ok(topic.risks.length > 0);
    assert.deepEqual(topic.gapIds, ['G-001']);
  }
});

test('A29 report: new topic fields are shown; missing values are 未提供', () => {
  const result = {
    documents: [],
    gaps: [formalGapFixture()],
    topics: [
      {
        id: 'T-001',
        name: '完整选题',
        question: '问题？',
        gapIds: ['G-001'],
        methodPath: '方法。',
        innovation: '创新点。',
        innovationDelta: '相对 A.pdf 增加了夜间场景。',
        comparisonDoc: 'A.pdf',
        contribution: '理论贡献与方法贡献。',
        risks: '数据风险与现场风险。',
        scope: '适中',
        scopeReason: '范围可控。',
        workload: '中'
      },
      {
        id: 'T-002',
        name: '旧结果选题',
        question: '问题？',
        gapIds: ['G-001'],
        methodPath: '方法。',
        innovation: '创新点。',
        comparisonDoc: 'A.pdf',
        scope: '适中',
        scopeReason: '范围可控。',
        workload: '中'
      }
    ],
    stats: {}
  };
  const model = report.buildReportModel({
    project: { id: 'proj-2', name: 'M5 选题报告' },
    job: { id: 'job-2', status: 'succeeded' },
    result,
    generatedAt: new Date('2026-12-01T00:00:00Z')
  });

  const fresh = model.topics.find((topic) => topic.id === 'T-001');
  assert.equal(fresh.innovationDelta, '相对 A.pdf 增加了夜间场景。');
  assert.equal(fresh.contribution, '理论贡献与方法贡献。');
  assert.equal(fresh.risks, '数据风险与现场风险。');

  const old = model.topics.find((topic) => topic.id === 'T-002');
  assert.equal(old.innovationDelta, '未提供');
  assert.equal(old.contribution, '未提供');
  assert.equal(old.risks, '未提供');
});

async function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m5-unit-'));
  const db = initDb({ dataDir: tempDir });
  console.log(`06-MVP M5 unit · backend=${db.backend}`);

  for (const entry of tests) {
    try {
      await entry.fn();
      passed += 1;
      console.log(`PASS ${entry.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${entry.name}`);
      console.error(error && error.stack ? error.stack : error);
    }
  }

  try {
    const live = getDb();
    if (live && typeof live.close === 'function') live.close();
  } catch (_) {
    // ignore cleanup errors
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (_) {
    // Windows may briefly hold the DB file; the temp directory can remain.
  }

  console.log(`M5_UNIT_DONE passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('M5_UNIT_FATAL');
  console.error(error && error.stack ? error.stack : error);
  try {
    const live = getDb();
    if (live && typeof live.close === 'function') live.close();
  } catch (_) { /* ignore */ }
  if (tempDir) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
  process.exitCode = 1;
});
