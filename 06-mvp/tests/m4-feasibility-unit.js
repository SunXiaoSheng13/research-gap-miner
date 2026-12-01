'use strict';

/**
 * M4 feasibility pure-module checks. Fake chat only; no network and no real LLM.
 *
 * Covers:
 * - four dimensions and D-23 overall recomputation
 * - five topics in input order, fit default null, model overall/fit ignored
 * - any score <=2 -> 不建议
 * - mean >=4 and no uncertain -> 推荐
 * - uncertain present -> 谨慎
 * - missing/invalid score -> 待核实 in computeOverall
 * - invalid scores/reasons/topic IDs rejected by validateFeasibility
 * - missing/duplicate topic IDs -> one retry or FEASIBILITY_INCOMPLETE
 * - missing/invalid dimensions and invalid JSON -> one retry with the reason
 * - empty/invalid JSON and chat LLM parse errors -> one retry, then FEASIBILITY_INVALID
 * - multi-topic batch failure -> per-topic fallback with single-topic prompts
 * - chat AUTH/QUOTA/timeout errors -> no retry at this layer
 * - 60-document context limits and relevant-card filtering
 * - applyFit input validation without persistence
 *
 * Run: node tests/m4-feasibility-unit.js
 * This is a Dev check, not an acceptance test.
 */

const assert = require('node:assert/strict');

const {
  FEASIBILITY_DIMENSIONS,
  computeOverall,
  evaluateFeasibility,
  validateFeasibility,
  applyFit
} = require('../src/feasibility');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error && error.stack ? error.stack : error);
  }
}

function pad(number) {
  return String(number).padStart(3, '0');
}

function makeTopics() {
  const names = [
    '施工安全风险知识图谱补全',
    '小样本场景下的不安全行为识别',
    '多工地跨域风险预测',
    '施工隐患报告文本因果抽取',
    '安全巡检视觉模型轻量化'
  ];
  return names.map((name, index) => {
    const id = `T-${pad(index + 1)}`;
    const gapId = `G-${pad(index + 1)}`;
    const file = `doc-${pad(index)}.pdf`;
    return {
      id,
      name,
      question: `在可获得的真实数据下，能否完成“${name}”的可复核研究？`,
      gapIds: [gapId],
      methodPath: '使用给定文献中的方法作为基线，补充对照实验。',
      innovation: `相对 ${file} 的基线，增加一个可验证的改进点。`,
      comparisonDoc: file,
      scope: '适中',
      scopeReason: '研究问题限定在一个可采集场景内。',
      workload: '中',
      evidence: [{
        gapId,
        gapLevel: 'E1',
        documentName: file,
        page: 1,
        quote: `${name}相关作者自述缺口。`
      }]
    };
  });
}

function makeGaps(topics) {
  return topics.map((topic, index) => {
    const file = topic.comparisonDoc;
    return {
      id: topic.gapIds[0],
      title: `缺口 ${index + 1}：${topic.name}`,
      type: '方法',
      level: 'E1',
      rationale: '作者在局限中明确说明现有方法覆盖不足。',
      docCount: 1,
      evidence: [{
        documentId: `doc-${pad(index)}`,
        documentName: file,
        page: 1,
        quote: `${topic.name}相关作者自述缺口。`,
        level: 'E1',
        verified: true
      }]
    };
  });
}

function makeCorpus(count = 60) {
  const documents = [];
  const cards = [];
  for (let index = 0; index < count; index += 1) {
    const name = `doc-${pad(index)}.pdf`;
    const relevant = index < 5;
    documents.push({
      id: `doc-${pad(index)}`,
      name,
      pages: [{ page: 1, text: `${name} 的页级原文。` }]
    });
    cards.push({
      documentId: `doc-${pad(index)}`,
      documentName: name,
      research_question: relevant
        ? `与选题相关的文献卡 ${index}：${'研究问题描述'.repeat(40)}`
        : `UNRELATED-CONTENT-${index} ${'无关内容'.repeat(300)}`,
      method: relevant ? `相关方法 ${index}：${'方法描述'.repeat(40)}` : `无关方法 ${index}`,
      data: relevant ? `相关数据 ${index}：现场样本与公开数据。` : '无关数据',
      scenario: relevant ? '施工现场安全管理' : '无关场景',
      conclusion: relevant ? `相关结论 ${index}。` : '无关结论',
      limitations: [{
        page: 1,
        quote: relevant ? `文献 ${index} 的作者自述局限。` : `无关局限 ${index}`,
        verified: true
      }],
      future_work: []
    });
  }
  return { documents, cards };
}

function rawDimension(score, reason, uncertain = null) {
  return { score, reason, uncertain };
}

function makeRaw(topics) {
  return {
    feasibility: topics.map((topic) => ({
      topicId: topic.id,
      data: rawDimension(5, `${topic.comparisonDoc} 的文献卡提供了可用的数据线索。`),
      compute: rawDimension(4, '文献中的方法可在普通实验环境中复现。'),
      cycle: rawDimension(4, '按给定方法路径可在硕士论文周期内完成。'),
      risk: rawDimension(4, '风险可控，但仍需按给定文献核实现场准入。'),
      // Deliberately wrong values; the server must ignore them.
      overall: '不建议',
      fit: { score: 1, reason: '模型不应填写匹配度' }
    }))
  };
}

function promptTopicCount(user) {
  const match = String(user).match(/请评估以下 (\d+) 个选题。/);
  return match ? Number(match[1]) : 0;
}

function promptSingleTopicId(user) {
  const match = String(user).match(/=== 选题 (T-\d+)：/);
  return match ? match[1] : '';
}

function makeRawForIds(topics, ids) {
  const allowed = new Set(ids);
  const raw = makeRaw(topics);
  return { feasibility: raw.feasibility.filter((item) => allowed.has(item.topicId)) };
}

function highDimensions() {
  return {
    data: { score: 5, reason: '有公开数据。', uncertain: null },
    compute: { score: 4, reason: '成本可控。', uncertain: null },
    cycle: { score: 4, reason: '周期可行。', uncertain: null },
    risk: { score: 4, reason: '风险较低。', uncertain: null }
  };
}

async function main() {
  const topics = makeTopics();
  const gaps = makeGaps(topics);
  const { documents, cards } = makeCorpus(60);

  console.log('06-MVP M4 feasibility unit · fake chat only');

  await test('exports four dimensions in the required order', () => {
    assert.deepEqual(
      FEASIBILITY_DIMENSIONS.map((dimension) => dimension.key),
      ['data', 'compute', 'cycle', 'risk']
    );
    assert.equal(FEASIBILITY_DIMENSIONS.length, 4);
  });

  await test('computeOverall: any score <=2 -> 不建议', () => {
    const dimensions = highDimensions();
    dimensions.data.score = 2;
    assert.equal(computeOverall(dimensions), '不建议');
  });

  await test('computeOverall: mean >=4 with no uncertain -> 推荐', () => {
    assert.equal(computeOverall(highDimensions()), '推荐');
    const exactlyFour = {
      data: { score: 4, reason: 'a', uncertain: null },
      compute: { score: 4, reason: 'b', uncertain: null },
      cycle: { score: 4, reason: 'c', uncertain: null },
      risk: { score: 4, reason: 'd', uncertain: null }
    };
    assert.equal(computeOverall(exactlyFour), '推荐');
  });

  await test('computeOverall: uncertain item -> 谨慎', () => {
    const dimensions = highDimensions();
    dimensions.cycle.uncertain = '需确认现场数据采集周期。';
    assert.equal(computeOverall(dimensions), '谨慎');
  });

  await test('computeOverall: missing or invalid score -> 待核实', () => {
    const missing = highDimensions();
    delete missing.risk;
    assert.equal(computeOverall(missing), '待核实');

    const invalid = highDimensions();
    invalid.data.score = 6;
    assert.equal(computeOverall(invalid), '待核实');

    const fractional = highDimensions();
    fractional.compute.score = 3.5;
    assert.equal(computeOverall(fractional), '待核实');
  });

  await test('validateFeasibility: five topics, fit default null, model overall/fit ignored', () => {
    const entries = validateFeasibility(makeRaw(topics), topics);
    assert.equal(entries.length, 5);
    entries.forEach((entry, index) => {
      assert.equal(entry.topicId, topics[index].id);
      assert.equal(entry.data.score, 5);
      assert.equal(entry.compute.score, 4);
      assert.equal(entry.cycle.score, 4);
      assert.equal(entry.risk.score, 4);
      assert.equal(entry.data.reason.length > 0, true);
      assert.equal(entry.overall, '推荐');
      assert.equal(entry.rubricVersion, 'D-23-v1');
      assert.deepEqual(entry.fit, { score: null, reason: '' });
      assert.equal(Object.prototype.hasOwnProperty.call(entry, 'fitScore'), false);
    });
  });

  await test('evaluateFeasibility: five topics and bounded 60-document context', async () => {
    let captured = null;
    let calls = 0;
    const fakeChat = async (payload) => {
      calls += 1;
      captured = payload;
      return makeRaw(topics);
    };
    const result = await evaluateFeasibility(
      { topics, gaps, cards, documents },
      { chat: fakeChat }
    );

    assert.equal(calls, 1);
    assert.equal(result.feasibility.length, 5);
    assert.equal(result.feasibility[0].overall, '推荐');
    assert.deepEqual(result.feasibility[0].fit, { score: null, reason: '' });
    assert.equal(result.feasibility.every((entry) => entry.rubricVersion === 'D-23-v1'), true);

    assert.equal(typeof captured.system, 'string');
    assert.equal(typeof captured.user, 'string');
    assert.equal(captured.user.includes('T-001'), true);
    assert.equal(captured.user.includes('T-005'), true);
    assert.equal(captured.user.includes('doc-004.pdf'), true);
    assert.equal(captured.user.includes('doc-059.pdf'), false);
    assert.equal(captured.user.includes('UNRELATED-CONTENT-59'), false);
    assert.equal(captured.user.length < 45000, true);
  });

  await test('validateFeasibility: invalid/out-of-range scores and empty reasons rejected', () => {
    const badScore = makeRaw(topics);
    badScore.feasibility[0].data.score = 6;
    assert.throws(
      () => validateFeasibility(badScore, topics),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /1–5/.test(error.message)
    );

    const stringScore = makeRaw(topics);
    stringScore.feasibility[1].compute.score = '4';
    assert.throws(
      () => validateFeasibility(stringScore, topics),
      (error) => error && error.code === 'FEASIBILITY_INVALID'
    );

    const emptyReason = makeRaw(topics);
    emptyReason.feasibility[2].cycle.reason = '   ';
    assert.throws(
      () => validateFeasibility(emptyReason, topics),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /理由/.test(error.message)
    );

    const missingDimension = makeRaw(topics);
    delete missingDimension.feasibility[3].risk;
    assert.throws(
      () => validateFeasibility(missingDimension, topics),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /风险/.test(error.message)
    );
  });

  await test('validateFeasibility: unknown topicId rejected', () => {
    const raw = makeRaw(topics);
    raw.feasibility[0].topicId = 'T-999';
    assert.throws(
      () => validateFeasibility(raw, topics),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /T-999/.test(error.message)
    );
  });

  await test('validateFeasibility: missing/duplicate topicIds -> FEASIBILITY_INCOMPLETE', () => {
    const missing = makeRaw(topics);
    missing.feasibility = missing.feasibility.slice(0, 4);
    assert.throws(
      () => validateFeasibility(missing, topics),
      (error) => error && error.code === 'FEASIBILITY_INCOMPLETE' &&
        error.details.missingTopicIds.includes('T-005')
    );

    const duplicate = makeRaw(topics);
    duplicate.feasibility.push({ ...duplicate.feasibility[0] });
    assert.throws(
      () => validateFeasibility(duplicate, topics),
      (error) => error && error.code === 'FEASIBILITY_INCOMPLETE' &&
        error.details.duplicateTopicIds.includes('T-001')
    );
  });

  await test('evaluateFeasibility: one retry on incomplete, then succeeds', async () => {
    const short = makeRaw(topics);
    short.feasibility = short.feasibility.slice(0, 4);
    let calls = 0;
    let retryPrompt = '';
    const fakeChat = async (payload) => {
      calls += 1;
      if (calls === 2) retryPrompt = payload.user;
      return calls === 1 ? short : makeRaw(topics);
    };
    const result = await evaluateFeasibility(
      { topics, gaps, cards, documents },
      { chat: fakeChat }
    );
    assert.equal(calls, 2);
    assert.equal(result.feasibility.length, 5);
    assert.equal(retryPrompt.includes('缺少 T-005'), true);
  });

  await test('evaluateFeasibility: two incomplete responses -> FEASIBILITY_INCOMPLETE', async () => {
    const short = makeRaw(topics);
    short.feasibility = short.feasibility.slice(0, 4);
    let calls = 0;
    const fakeChat = async () => {
      calls += 1;
      return short;
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: fakeChat }),
      (error) => error && error.code === 'FEASIBILITY_INCOMPLETE'
    );
    // 2 batch attempts + 2 attempts for the first single-topic fallback.
    assert.equal(calls, 4);
  });

  await test('evaluateFeasibility: empty/invalid JSON -> FEASIBILITY_INVALID after one retry', async () => {
    let emptyCalls = 0;
    const emptyChat = async () => {
      emptyCalls += 1;
      return '';
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: emptyChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /空内容/.test(error.message)
    );
    assert.equal(emptyCalls, 4);

    let invalidCalls = 0;
    const invalidChat = async () => {
      invalidCalls += 1;
      return '{not valid json';
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: invalidChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /合法 JSON/.test(error.message)
    );
    assert.equal(invalidCalls, 4);
  });

  await test('evaluateFeasibility: chat invalid JSON retried once, then succeeds', async () => {
    let calls = 0;
    let retryPrompt = '';
    const fakeChat = async (payload) => {
      calls += 1;
      if (calls === 2) retryPrompt = payload.user;
      if (calls === 1) {
        const error = new Error('模拟 JSON 截断 position 274');
        error.code = 'LLM_INVALID_JSON';
        throw error;
      }
      return makeRaw(topics);
    };
    const result = await evaluateFeasibility(
      { topics, gaps, cards, documents },
      { chat: fakeChat }
    );
    assert.equal(calls, 2);
    assert.equal(result.feasibility.length, 5);
    assert.equal(retryPrompt.includes('严格 JSON'), true);
    assert.equal(retryPrompt.includes('上一次输出不是严格 JSON/未通过校验'), true);
  });

  await test('evaluateFeasibility: chat invalid JSON in both responses -> FEASIBILITY_INVALID', async () => {
    let calls = 0;
    const fakeChat = async () => {
      calls += 1;
      const error = new Error('模拟 JSON 截断 position 274');
      error.code = 'LLM_INVALID_JSON';
      throw error;
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: fakeChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' &&
        /无法解析为可行性 JSON/.test(error.message) &&
        /已重试 1 次仍未通过校验/.test(error.message)
    );
    // 2 batch attempts + 2 attempts for the first single-topic fallback.
    assert.equal(calls, 4);
  });

  await test('evaluateFeasibility: batch invalid JSON falls back to per-topic success', async () => {
    const batchTopics = topics.slice(0, 3);
    const prompts = [];
    const fakeChat = async (payload) => {
      prompts.push(payload.user);
      if (promptTopicCount(payload.user) > 1) {
        const error = new Error('模拟 batch JSON 截断 position 238');
        error.code = 'LLM_INVALID_JSON';
        throw error;
      }
      const id = promptSingleTopicId(payload.user);
      return makeRawForIds(batchTopics, [id]);
    };
    const result = await evaluateFeasibility(
      { topics: batchTopics, gaps, cards, documents },
      { chat: fakeChat }
    );
    assert.equal(prompts.length, 5); // 2 batch attempts + 3 single-topic calls
    assert.equal(result.feasibility.length, 3);
    assert.deepEqual(
      result.feasibility.map((entry) => entry.topicId),
      ['T-001', 'T-002', 'T-003']
    );
    const singlePrompts = prompts.slice(2);
    singlePrompts.forEach((prompt, index) => {
      assert.equal((prompt.match(/=== 选题 /g) || []).length, 1);
      assert.equal(prompt.includes(`=== 选题 ${batchTopics[index].id}：`), true);
    });
  });

  await test('evaluateFeasibility: fallback stops when a single topic still fails', async () => {
    const batchTopics = topics.slice(0, 3);
    const prompts = [];
    const fakeChat = async (payload) => {
      prompts.push(payload.user);
      const error = new Error('模拟 JSON 截断 position 238');
      error.code = 'LLM_INVALID_JSON';
      throw error;
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics: batchTopics, gaps, cards, documents }, { chat: fakeChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' &&
        /无法解析为可行性 JSON/.test(error.message)
    );
    assert.equal(prompts.length, 4); // 2 batch + 2 attempts for T-001 only
    const singlePrompts = prompts.slice(2);
    assert.equal(singlePrompts.length, 2);
    assert.equal(singlePrompts.every((prompt) => prompt.includes('=== 选题 T-001：')), true);
    assert.equal(singlePrompts.some((prompt) => prompt.includes('=== 选题 T-002：')), false);
    assert.equal(singlePrompts.some((prompt) => prompt.includes('=== 选题 T-003：')), false);
  });

  await test('evaluateFeasibility: single-topic failure does not fall back again', async () => {
    const singleTopics = topics.slice(0, 1);
    let calls = 0;
    const fakeChat = async () => {
      calls += 1;
      const error = new Error('模拟 JSON 截断 position 238');
      error.code = 'LLM_INVALID_JSON';
      throw error;
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics: singleTopics, gaps, cards, documents }, { chat: fakeChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' &&
        /已重试 1 次仍未通过校验/.test(error.message)
    );
    assert.equal(calls, 2);
  });

  await test('evaluateFeasibility: missing dimension retried once with reason, then succeeds', async () => {
    const missing = makeRaw(topics);
    delete missing.feasibility[1].compute; // T-002
    let calls = 0;
    let retryPrompt = '';
    const fakeChat = async (payload) => {
      calls += 1;
      if (calls === 2) retryPrompt = payload.user;
      return calls === 1 ? missing : makeRaw(topics);
    };
    const result = await evaluateFeasibility(
      { topics, gaps, cards, documents },
      { chat: fakeChat }
    );
    assert.equal(calls, 2);
    assert.equal(result.feasibility.length, 5);
    assert.equal(result.feasibility[1].topicId, 'T-002');
    assert.equal(result.feasibility[1].compute.score, 4);
    assert.equal(retryPrompt.includes('上一次输出不是严格 JSON/未通过校验'), true);
    assert.equal(retryPrompt.includes('严格 JSON'), true);
    assert.equal(retryPrompt.includes('T-002'), true);
    assert.equal(retryPrompt.includes('算力与实验成本'), true);
    assert.equal(retryPrompt.includes('四维'), true);
  });

  await test('evaluateFeasibility: missing dimension in both responses -> FEASIBILITY_INVALID', async () => {
    const missing = makeRaw(topics);
    delete missing.feasibility[1].compute; // T-002
    let calls = 0;
    const fakeChat = async () => {
      calls += 1;
      return missing;
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: fakeChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' &&
        /T-002/.test(error.message) && /算力与实验成本/.test(error.message)
    );
    // 2 batch attempts + 2 attempts for the first single-topic fallback.
    assert.equal(calls, 4);
  });

  await test('evaluateFeasibility: invalid score retried once, then FEASIBILITY_INVALID without templating', async () => {
    const bad = makeRaw(topics);
    bad.feasibility[0].compute.score = 0;
    let calls = 0;
    const fakeChat = async () => {
      calls += 1;
      return bad;
    };
    await assert.rejects(
      () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: fakeChat }),
      (error) => error && error.code === 'FEASIBILITY_INVALID' && /1–5/.test(error.message)
    );
    // 2 batch attempts + 2 attempts for the first single-topic fallback.
    assert.equal(calls, 4);
  });

  await test('evaluateFeasibility: chat AUTH/QUOTA/timeout errors are not retried here', async () => {
    for (const code of ['LLM_AUTH', 'LLM_QUOTA', 'LLM_TIMEOUT']) {
      let calls = 0;
      const fakeChat = async () => {
        calls += 1;
        const error = new Error(`模拟 ${code}`);
        error.code = code;
        throw error;
      };
      await assert.rejects(
        () => evaluateFeasibility({ topics, gaps, cards, documents }, { chat: fakeChat }),
        (error) => error && error.code === code
      );
      assert.equal(calls, 1);
    }
  });

  await test('applyFit: validates and returns a new value without persistence', () => {
    const result = { feasibility: validateFeasibility(makeRaw(topics), topics) };
    const updated = applyFit(result, 'T-002', 4, '与导师方向一致');

    assert.equal(updated.feasibility[1].fit.score, 4);
    assert.equal(updated.feasibility[1].fit.reason, '与导师方向一致');
    assert.deepEqual(result.feasibility[1].fit, { score: null, reason: '' });
    assert.equal(updated.feasibility[0].overall, '推荐');

    const cleared = applyFit(updated, 'T-002', null, '');
    assert.deepEqual(cleared.feasibility[1].fit, { score: null, reason: '' });

    assert.throws(
      () => applyFit(result, 'T-999', 3, 'x'),
      (error) => error && error.code === 'FEASIBILITY_INVALID'
    );
    assert.throws(
      () => applyFit(result, 'T-001', 6, 'x'),
      (error) => error && error.code === 'FEASIBILITY_INVALID'
    );
    assert.throws(
      () => applyFit(result, 'T-001', 3, 42),
      (error) => error && error.code === 'FEASIBILITY_INVALID'
    );
  });

  console.log(`M4_FEASIBILITY_UNIT_DONE passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('M4_FEASIBILITY_UNIT_FATAL');
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
