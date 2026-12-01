'use strict';

/**
 * M1 unit checks that do not call the real LLM.
 *
 * Covers:
 * - fenced / prose-wrapped JSON parsing
 * - normalised quote matching and page relocation
 * - E1/E2/E3 evidence rules
 * - topic gapIds existence and E1 linkage
 *
 * Run with: node tests/m1-unit.js
 * This is a developer unit check, not an acceptance test.
 */

const assert = require('node:assert/strict');
const llm = require('../src/llm');
const pipeline = require('../src/pipeline');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error && error.stack ? error.stack : error);
  }
}

const documentA = {
  id: 'doc-a',
  name: 'A.pdf',
  pages: [
    {
      page: 1,
      text: '本研究仅覆盖城市施工现场，未纳入县域与农村场景。未来应补充跨区域样本。'
    }
  ]
};

const documentB = {
  id: 'doc-b',
  name: 'B.pdf',
  pages: [
    {
      page: 1,
      text: '现有模型只在白天标准光照下验证，缺少夜间与雨雾场景的鲁棒性评估。'
    }
  ]
};

const documentC = {
  id: 'doc-c',
  name: 'C.pdf',
  pages: [
    {
      page: 3,
      text: '这是第三页的原文，作者明确指出缺少夜间与雨雾场景的鲁棒性评估。'
    }
  ]
};

test('parseJsonContent: plain JSON', () => {
  assert.deepEqual(llm.parseJsonContent('{"ok":true,"n":2}'), { ok: true, n: 2 });
});

test('parseJsonContent: ```json fence', () => {
  const parsed = llm.parseJsonContent('```json\n{"gaps":[{"id":"G-1"}]}\n```');
  assert.deepEqual(parsed, { gaps: [{ id: 'G-1' }] });
});

test('parseJsonContent: short prose wrapper', () => {
  const parsed = llm.parseJsonContent('结果如下：{"topics":[1,2]} 请查收');
  assert.deepEqual(parsed, { topics: [1, 2] });
});

test('parseJsonContent: invalid JSON throws LLM_INVALID_JSON', () => {
  assert.throws(
    () => llm.parseJsonContent('不是 JSON，且没有大括号'),
    (error) => error && error.code === 'LLM_INVALID_JSON'
  );
});

test('normalizeForMatch: full-width, case, whitespace and punctuation', () => {
  assert.equal(pipeline.normalizeForMatch(' ＡＢ　Ｃ，。'), 'abc');
  assert.equal(
    pipeline.normalizeForMatch('“夜间 与雨雾场景”的鲁棒性评估。'),
    pipeline.normalizeForMatch('夜间与雨雾场景的鲁棒性评估')
  );
});

test('matchQuoteInDocument: exact page', () => {
  const match = pipeline.matchQuoteInDocument(
    documentC,
    '缺少夜间与雨雾场景的鲁棒性评估',
    3
  );
  assert.equal(match.verified, true);
  assert.equal(match.page, 3);
  assert.equal(match.matchType, 'page');
});

test('matchQuoteInDocument: relocates a wrong requested page', () => {
  const match = pipeline.matchQuoteInDocument(
    documentC,
    '作者明确指出缺少夜间与雨雾场景的鲁棒性评估',
    9
  );
  assert.equal(match.verified, true);
  assert.equal(match.page, 3);
  assert.equal(match.matchType, 'relocated');
});

test('matchQuoteInDocument: ellipsis is not accepted as a continuous quote', () => {
  const match = pipeline.matchQuoteInDocument(
    documentC,
    '缺少夜间……鲁棒性评估',
    3
  );
  assert.equal(match.verified, false);
  assert.equal(match.reason, 'QUOTE_HAS_ELLIPSIS');
});

test('evaluateGapCandidates: E1/E2 accepted, E2 shortage downgraded, bad evidence dropped', () => {
  const candidates = [
    {
      title: '县域与农村施工场景缺位',
      type: '场景',
      level: 'E1',
      rationale: '作者自述样本只覆盖城市，明确提到未纳入县域与农村。',
      evidence: [
        { documentName: 'A.pdf', page: 1, quote: '未纳入县域与农村场景' }
      ]
    },
    {
      title: '夜间与雨雾场景验证不足',
      type: '验证',
      level: 'E2',
      rationale: '两篇文献分别指出光照和天气场景覆盖不足。',
      evidence: [
        { documentName: 'A.pdf', page: 1, quote: '未来应补充跨区域样本' },
        {
          documentName: 'B.pdf',
          page: 1,
          quote: '缺少夜间与雨雾场景的鲁棒性评估'
        }
      ]
    },
    {
      title: '跨区域样本对比不足',
      type: '数据',
      level: 'E2',
      rationale: '只有一篇文献提到跨区域样本。',
      evidence: [
        { documentName: 'A.pdf', page: 1, quote: '未来应补充跨区域样本' }
      ]
    },
    {
      title: '完全编造的证据',
      type: '方法',
      level: 'E1',
      rationale: '这条 quote 不在原文中。',
      evidence: [
        { documentName: 'A.pdf', page: 1, quote: '这段原文在PDF中不存在' }
      ]
    },
    {
      title: '模型推断的线索',
      type: '应用',
      level: 'E3',
      rationale: '没有直接原文支撑，只作为待核实。',
      evidence: []
    }
  ];

  const result = pipeline.evaluateGapCandidates(
    [documentA, documentB, documentC],
    candidates
  );

  assert.equal(result.gaps.length, 2);
  assert.equal(result.gaps[0].level, 'E1');
  assert.equal(result.gaps[0].evidence[0].verified, true);
  assert.equal(result.gaps[1].level, 'E2');
  assert.equal(result.gaps[1].docCount, 2);
  assert.equal(result.e3.length, 2);
  assert.equal(result.e3[0].originalLevel, 'E2');
  assert.equal(result.e3[0].downgradeReason.includes('至少 2 篇'), true);
  assert.equal(result.e3[1].originalLevel, 'E3');
  assert.equal(result.stats.rejectedEvidence, 1);
  assert.equal(result.stats.droppedCandidates, 1);
});

test('evaluateTopicCandidates: unknown gapIds rejected', () => {
  const gaps = [
    { id: 'G-001', level: 'E1', evidence: [{ documentName: 'A.pdf', page: 1, quote: 'q1' }] },
    { id: 'G-002', level: 'E2', evidence: [{ documentName: 'B.pdf', page: 1, quote: 'q2' }] }
  ];
  const topics = [
    {
      name: '合法选题',
      question: '问题？',
      gapIds: ['G-001'],
      methodPath: '方法路径',
      innovation: '创新点',
      innovationDelta: '相对 A.pdf 增加了夜间与低照度场景的验证。',
      comparisonDoc: 'A.pdf',
      contribution: '理论贡献为场景边界模型，方法贡献为低照度增强流程。',
      risks: '数据风险为夜间样本不足；现场风险为工地准入；伦理风险为人员隐私；技术风险为模型泛化。',
      scope: '适中',
      scopeReason: '理由',
      workload: '2 个月'
    },
    {
      name: '未知缺口',
      question: '问题？',
      gapIds: ['G-999'],
      methodPath: '方法路径',
      innovation: '创新点',
      innovationDelta: '相对 A.pdf 增加了夜间与低照度场景的验证。',
      comparisonDoc: 'A.pdf',
      contribution: '理论贡献为场景边界模型，方法贡献为低照度增强流程。',
      risks: '数据风险为夜间样本不足；现场风险为工地准入；伦理风险为人员隐私；技术风险为模型泛化。',
      scope: '适中',
      scopeReason: '理由',
      workload: '2 个月'
    },
    {
      name: '缺少E1',
      question: '问题？',
      gapIds: ['G-002'],
      methodPath: '方法路径',
      innovation: '创新点',
      innovationDelta: '相对 B.pdf 增加了县域与农村场景的样本对比。',
      comparisonDoc: 'B.pdf',
      contribution: '理论贡献为跨区域样本框架，方法贡献为分层抽样流程。',
      risks: '数据风险为县域样本获取困难；现场风险为农村工地准入；伦理风险为受访者隐私；技术风险为跨域泛化。',
      scope: '适中',
      scopeReason: '理由',
      workload: '2 个月'
    }
  ];

  const result = pipeline.evaluateTopicCandidates(topics, gaps);
  assert.equal(result.topics.length, 1);
  assert.equal(result.topics[0].gapIds[0], 'G-001');
  assert.equal(result.topics[0].evidence.length, 1);
  assert.equal(result.rejected.length, 2);
  assert.equal(result.rejected.some((item) => item.reason === 'TOPIC_GAP_ID_UNKNOWN'), true);
  assert.equal(result.rejected.some((item) => item.reason === 'TOPIC_WITHOUT_E1_GAP'), true);
});

test('scope normalisation', () => {
  assert.equal(pipeline.normalizeScope('大'), '偏大');
  assert.equal(pipeline.normalizeScope('中等'), '适中');
  assert.equal(pipeline.normalizeScope('小'), '偏小');
  assert.equal(pipeline.normalizeScope('巨大'), '');
});

console.log(`M1_UNIT_DONE passed=${passed} failed=${failed}`);
if (failed > 0) process.exitCode = 1;
