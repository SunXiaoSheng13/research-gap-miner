'use strict';

/**
 * M4 report/export self-check (Dev only).
 *
 * No LLM and no network calls. The optional PDF check uses the local Edge/Chrome
 * headless engine only. A missing DOCX dependency or PDF engine is reported as
 * SKIP, never as PASS. This file is not an acceptance test and does not judge
 * acceptance.
 *
 * Run: node tests/m4-report-unit.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const reportModel = require('../src/report');
const exporting = require('../src/export');

const GENERATED_AT = new Date(2026, 10, 30, 18, 45, 0);
const PROJECT_NAME = '建筑施工安全/研究:*?"<>|测试';
const DOCX_AVAILABLE = (() => {
  try {
    require.resolve('docx');
    return true;
  } catch (_) {
    return false;
  }
})();

let passed = 0;
let failed = 0;
let skipped = 0;
let tempDir = '';

function skip(reason) {
  const error = new Error(reason);
  error.skip = true;
  throw error;
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    if (error && error.skip) {
      skipped += 1;
      console.log(`SKIP ${name} · ${error.message}`);
      return;
    }
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error && error.stack ? error.stack : error);
  }
}

function fixture({ withFeasibility = false } = {}) {
  const documents = [
    {
      id: 'doc-a',
      name: 'A文献.pdf',
      path: 'C:\\secret\\A文献.pdf',
      pageCount: 12,
      chineseChars: 1600,
      latinChars: 15,
      parseError: null,
      excludedReason: null,
      extractionError: null
    },
    {
      id: 'doc-b',
      name: 'D:\\secret\\B paper.pdf',
      path: 'D:\\secret\\B paper.pdf',
      pageCount: 8,
      chineseChars: 20,
      latinChars: 900,
      parseError: null,
      excludedReason: null,
      extractionError: null
    },
    {
      id: 'doc-scan',
      name: '扫描件.pdf',
      path: 'C:\\secret\\扫描件.pdf',
      pageCount: 0,
      chineseChars: 0,
      latinChars: 0,
      parseError: null,
      excludedReason: '扫描件或可提取文本不足，未进入抽取',
      extractionError: null
    },
    {
      id: 'doc-broken',
      name: '损坏.pdf',
      path: 'C:\\secret\\损坏.pdf',
      pageCount: 0,
      chineseChars: 0,
      latinChars: 0,
      parseError: 'Invalid PDF structure.',
      excludedReason: null,
      extractionError: null
    },
    {
      id: 'doc-a-copy',
      name: 'A文献.pdf',
      path: 'C:\\secret\\A文献.pdf',
      pageCount: 1,
      chineseChars: 100,
      latinChars: 0,
      parseError: null,
      excludedReason: null,
      extractionError: null
    }
  ];

  const gaps = [
    {
      id: 'G-001',
      title: '夜间施工场景覆盖不足',
      type: '场景',
      level: 'E1',
      status: 'formal',
      docCount: 1,
      rationale: '作者在结论中明确自述现有验证集中在白天场景。',
      evidence: [
        {
          documentId: 'doc-a',
          documentName: 'A文献.pdf',
          page: 12,
          requestedPage: 13,
          quote: '现有研究主要覆盖白天场景，缺少夜间施工验证。',
          matchType: 'relocated',
          level: 'E1',
          verified: true
        },
        {
          documentId: 'doc-a',
          documentName: 'A文献.pdf',
          page: 12,
          quote: '未核验引用不应出现',
          matchType: 'none',
          level: 'E1',
          verified: false
        },
        {
          documentId: 'doc-a',
          documentName: 'A文献.pdf',
          page: 12,
          quote: 'E3证据不应出现',
          matchType: 'page',
          level: 'E3',
          verified: true
        },
        {
          documentId: 'doc-a',
          documentName: '',
          page: 11,
          quote: '文件名缺失时应按文档 ID 回退。',
          matchType: 'page',
          level: 'E1',
          verified: true
        }
      ]
    },
    {
      id: 'G-002',
      title: '跨区域样本不足',
      type: '数据',
      level: 'E2',
      status: 'formal',
      docCount: 2,
      rationale: '两篇文献分别指出县域与农村样本不足。',
      evidence: [
        {
          documentId: 'doc-a',
          documentName: 'A文献.pdf',
          page: 11,
          quote: '现有样本集中城市，未覆盖县域与农村。',
          matchType: 'page',
          level: 'E2',
          verified: true
        },
        {
          documentId: 'doc-b',
          documentName: 'B paper.pdf',
          page: 7,
          quote: 'Rural construction sites remain underrepresented in the sample.',
          matchType: 'page',
          level: 'E2',
          verified: true
        }
      ]
    },
    {
      id: 'E3-999',
      title: '不应出现-E3误入正式缺口',
      type: '验证',
      level: 'E3',
      status: 'pending_verification',
      docCount: 0,
      rationale: '这条仅用于测试防御性过滤。',
      evidence: [{
        documentId: 'doc-a',
        documentName: 'A文献.pdf',
        page: 12,
        quote: 'E3误入证据不应出现',
        level: 'E3',
        verified: true
      }]
    }
  ];

  const topics = [
    {
      id: 'T-001',
      name: '夜间施工场景下的安全监测选题',
      question: '夜间施工场景下，现有安全监测模型是否仍然可靠？',
      gapIds: ['G-001'],
      methodPath: '构建夜间场景数据集，比较现有模型并加入低照度增强。',
      innovation: '相对 A文献，将验证场景从白天扩展到夜间并给出失效边界。',
      comparisonDoc: 'A文献.pdf',
      scope: '适中',
      scopeReason: '聚焦单一施工阶段，数据与实验范围可控。',
      workload: '中'
    },
    {
      id: 'T-002',
      name: '缺失字段的候选选题',
      question: '',
      gapIds: ['G-002'],
      methodPath: '',
      innovation: '',
      comparisonDoc: '',
      scope: '',
      scopeReason: '',
      workload: ''
    }
  ];

  const result = {
    documents,
    cards: [],
    gaps,
    e3: [{
      id: 'E3-001',
      title: '不应出现-E3待核实区',
      type: '方法',
      level: 'E3',
      status: 'pending_verification',
      evidence: [{
        documentName: 'A文献.pdf',
        page: 12,
        quote: 'E3待核实秘密',
        verified: true
      }]
    }],
    topics,
    stats: {
      documentsUploaded: 5,
      documentsParsed: 4,
      documentsAnalyzed: 3,
      documentsExcluded: 1,
      documentsFailed: 1,
      pages: 21,
      gaps: 99,
      topics: 99
    },
    warnings: []
  };

  if (withFeasibility) {
    result.feasibility = [{
      topicId: 'T-001',
      data: {
        score: 4,
        reason: '公开夜间施工数据集可获取。',
        uncertain: false
      },
      compute: {
        score: 3,
        reason: '单卡可以完成训练与推理。',
        uncertain: ['需确认本机显存']
      },
      cycle: {
        score: 4,
        reason: '预计 6 个月可完成。',
        uncertain: true
      },
      risk: {
        score: 2,
        reason: '现场夜间拍摄准入存在不确定性。',
        uncertain: '需联系工地'
      },
      fit: {
        score: null,
        reason: '导师方向尚未确认。'
      },
      overall: '谨慎',
      rubricVersion: 'D-23-v1'
    }];
  }

  return {
    project: {
      id: 'proj-1',
      name: PROJECT_NAME,
      status: 'ready',
      createdAt: '2026-11-30T10:00:00.000Z',
      updatedAt: '2026-11-30T10:45:00.000Z'
    },
    job: {
      id: 'job-1',
      projectId: 'proj-1',
      status: 'succeeded',
      stage: 'done',
      progress: 1,
      finishedAt: '2026-11-30T10:45:00.000Z'
    },
    result
  };
}

function model(options) {
  const data = fixture(options);
  return reportModel.buildReportModel({
    project: data.project,
    job: data.job,
    result: data.result,
    generatedAt: GENERATED_AT
  });
}

async function main() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m4-report-'));
  console.log(`06-MVP M4 report unit · temp=${tempDir}`);

  await test('report: formal gaps only E1/E2, E3 never written', () => {
    const data = model();
    assert.equal(data.gaps.length, 2);
    assert.deepEqual(data.gaps.map((gap) => gap.level), ['E1', 'E2']);
    const serialized = JSON.stringify(data);
    assert.equal(serialized.includes('E3待核实秘密'), false);
    assert.equal(serialized.includes('E3误入证据不应出现'), false);
    assert.equal(serialized.includes('E3证据不应出现'), false);
    assert.equal(serialized.includes('不应出现-E3'), false);
    assert.equal(data.analysisScope.gaps, 2);
  });

  await test('report: evidence fields present and unverified evidence excluded', () => {
    const data = model();
    const evidence = data.gaps.flatMap((gap) => gap.evidence);
    assert.equal(evidence.length, 4);
    for (const item of evidence) {
      assert.equal(typeof item.quote, 'string');
      assert.ok(item.quote.length > 0);
      assert.equal(typeof item.fileName, 'string');
      assert.ok(item.fileName.length > 0);
      assert.equal(Number.isInteger(item.page), true);
      assert.equal(item.verified, true);
      assert.equal(item.verificationStatus, '已核验');
      assert.equal(['E1', 'E2'].includes(item.level), true);
    }
    const serialized = JSON.stringify(data);
    assert.equal(serialized.includes('未核验引用不应出现'), false);
    const fallback = evidence.find((item) => item.quote.includes('文件名缺失时'));
    assert.ok(fallback);
    assert.equal(fallback.fileName, 'A文献.pdf');
    assert.equal(fallback.page, 11);
  });

  await test('report: local paths are not exposed; language is estimated', () => {
    const data = model();
    const serialized = JSON.stringify(data);
    assert.equal(serialized.includes('secret'), false);
    for (const document of data.documents) {
      assert.equal(Object.prototype.hasOwnProperty.call(document, 'path'), false);
    }
    const a = data.documents.find((document) => document.fileName === 'A文献.pdf');
    const b = data.documents.find((document) => document.fileName === 'B paper.pdf');
    const scan = data.documents.find((document) => document.fileName === '扫描件.pdf');
    assert.equal(a.language, '中文');
    assert.equal(b.language, '英文');
    assert.equal(scan.language, '未知');
    assert.equal(scan.statusText, '已排除');
  });

  await test('report: analysis scope, references and chapter preview', () => {
    const data = model();
    assert.deepEqual(data.analysisScope, {
      uploaded: 5,
      parsed: 4,
      analyzable: 3,
      excluded: 1,
      failed: 1,
      pages: 21,
      gaps: 2,
      topics: 2,
      text: '上传 5 篇；解析成功 4 篇；可分析 3 篇；排除 1 篇；失败 1 篇；共 21 页；正式缺口 2 条；候选选题 2 个。'
    });
    assert.equal(data.references.length, 4);
    assert.equal(new Set(data.references.map((reference) => reference.fileName)).size, 4);
    assert.deepEqual(data.chapters.map((chapter) => chapter.name), [
      '项目信息',
      '文献清单',
      '研究缺口',
      '候选选题',
      '可行性评估',
      '参考文献',
      '生成说明与分析范围'
    ]);
    assert.equal(data.chapters.find((chapter) => chapter.name === '研究缺口').count, 2);
    assert.equal(data.chapters.find((chapter) => chapter.name === '可行性评估').count, 0);
    assert.equal(data.chapters.find((chapter) => chapter.name === '可行性评估').status, 'missing');
    assert.equal(data.noCharts, true);
    assert.ok(data.generation.chartNote.includes('不包含任何 UI 图表'));
    assert.equal(data.project.jobId, 'job-1');
    assert.equal(data.project.statusText, '已完成');
  });

  await test('report: topic missing fields are 未提供, never fabricated', () => {
    const data = model();
    const complete = data.topics.find((topic) => topic.id === 'T-001');
    const incomplete = data.topics.find((topic) => topic.id === 'T-002');
    assert.equal(complete.fieldsComplete, true);
    assert.ok(complete.linkedGaps.includes('G-001'));
    assert.ok(complete.linkedGaps.includes('夜间施工场景覆盖不足'));
    assert.equal(incomplete.fieldsComplete, false);
    assert.equal(incomplete.researchQuestion, '未提供');
    assert.equal(incomplete.methodPath, '未提供');
    assert.equal(incomplete.innovation, '未提供');
    assert.equal(incomplete.comparisonDoc, '未提供');
    assert.equal(incomplete.scope, '未提供');
    assert.equal(incomplete.scopeReason, '未提供');
    assert.equal(incomplete.workload, '未提供');
    assert.equal(data.chapters.find((chapter) => chapter.name === '候选选题').status, 'partial');
  });

  await test('report: missing feasibility is explicit and has no fake scores', () => {
    const data = model();
    assert.equal(data.feasibility.status, 'missing');
    assert.equal(data.feasibility.message, '未生成可行性评估（需重新分析）');
    assert.equal(data.feasibility.items.length, 2);
    for (const item of data.feasibility.items) {
      assert.equal(item.missing, true);
      assert.deepEqual(item.dimensions, []);
      assert.equal(item.fit, null);
      assert.equal(item.overall, '未提供');
    }
  });

  await test('report: feasibility matched by topicId; null fit is 未评估', () => {
    const data = model({ withFeasibility: true });
    assert.equal(data.feasibility.status, 'partial');
    assert.equal(data.feasibility.message, '部分选题未生成可行性评估（需重新分析）');
    const item = data.feasibility.items.find((entry) => entry.topicId === 'T-001');
    assert.ok(item);
    assert.equal(item.missing, false);
    assert.equal(item.dimensions.length, 4);
    assert.equal(item.dimensions[0].score, 4);
    assert.equal(item.dimensions[0].needsVerification, false);
    assert.equal(item.dimensions[1].needsVerification, true);
    assert.ok(item.dimensions[1].uncertain.includes('显存'));
    assert.equal(item.dimensions[2].needsVerification, true);
    assert.equal(item.fit.score, null);
    assert.equal(item.fit.scoreText, '未评估');
    assert.equal(item.fit.reason, '导师方向尚未确认。');
    assert.equal(item.overall, '谨慎');
    assert.equal(item.rubricVersion, 'D-23-v1');
    const missing = data.feasibility.items.find((entry) => entry.topicId === 'T-002');
    assert.equal(missing.missing, true);
  });

  await test('export: filename is safe and collisions add _2/_3 without overwrite', () => {
    assert.equal(
      exporting.sanitizeProjectName('  A/B:C*?"<>|\\ 测试\u0001 '),
      'ABC 测试'
    );
    const base = exporting.buildExportFileName(
      '  A/B:C*?"<>|\\ 测试\u0001 ',
      GENERATED_AT,
      'docx'
    );
    assert.equal(base, 'ABC 测试_缺口研究报告_20261130_1845.docx');
    for (const forbidden of ['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
      assert.equal(base.includes(forbidden), false);
    }
    const pdfName = exporting.buildExportFileName('我的项目', GENERATED_AT, 'pdf');
    assert.equal(pdfName, '我的项目_缺口研究报告_20261130_1845.pdf');

    const first = exporting.findAvailableExportPath({
      outputDir: tempDir,
      projectName: '同名项目',
      generatedAt: GENERATED_AT,
      format: 'docx'
    });
    fs.writeFileSync(first, 'old report', 'utf8');
    const second = exporting.findAvailableExportPath({
      outputDir: tempDir,
      projectName: '同名项目',
      generatedAt: GENERATED_AT,
      format: 'docx'
    });
    assert.equal(second, first.replace(/\.docx$/, '_2.docx'));
    fs.writeFileSync(second, 'second report', 'utf8');
    const third = exporting.findAvailableExportPath({
      outputDir: tempDir,
      projectName: '同名项目',
      generatedAt: GENERATED_AT,
      format: 'docx'
    });
    assert.equal(third, first.replace(/\.docx$/, '_3.docx'));
    assert.equal(fs.readFileSync(first, 'utf8'), 'old report');
    assert.equal(fs.readFileSync(second, 'utf8'), 'second report');
  });

  await test('export: DOCX is a readable ZIP with no images; existing file not overwritten', async () => {
    if (!DOCX_AVAILABLE) skip('docx 依赖未安装，无法生成/校验 DOCX（请先 npm install）');
    const data = model();
    const first = await exporting.exportReport(data, { format: 'docx', outputDir: tempDir });
    assert.equal(first.format, 'docx');
    assert.equal(first.fileName, '建筑施工安全研究测试_缺口研究报告_20261130_1845.docx');
    assert.equal(first.filePath, path.join(tempDir, first.fileName));
    assert.equal(first.generatedAt, GENERATED_AT.toISOString());
    const firstBuffer = fs.readFileSync(first.filePath);
    assert.ok(firstBuffer.length > 4);
    assert.equal(firstBuffer.subarray(0, 4).toString('hex'), '504b0304');
    assert.equal(firstBuffer.includes(Buffer.from('word/media/')), false);
    assert.equal(first.size, firstBuffer.length);

    const second = await exporting.exportReport(data, { format: 'docx', outputDir: tempDir });
    assert.equal(second.fileName, '建筑施工安全研究测试_缺口研究报告_20261130_1845_2.docx');
    assert.deepEqual(fs.readFileSync(first.filePath), firstBuffer);
    assert.equal(fs.readFileSync(second.filePath).subarray(0, 4).toString('hex'), '504b0304');
  });

  await test('export: PDF via local Edge/Chrome starts with %PDF- or SKIP', async () => {
    const browser = exporting.findChromiumBrowser();
    if (!browser) skip('未找到 Edge/Chrome，PDF 引擎不可用');
    const data = model();
    const result = await exporting.exportReport(data, { format: 'pdf', outputDir: tempDir });
    assert.equal(result.format, 'pdf');
    assert.equal(result.fileName, '建筑施工安全研究测试_缺口研究报告_20261130_1845.pdf');
    assert.equal(result.filePath, path.join(tempDir, result.fileName));
    assert.equal(result.size > 5, true);
    const head = fs.readFileSync(result.filePath).subarray(0, 5).toString('latin1');
    assert.equal(head, '%PDF-');
  });

  console.log(`M4_REPORT_UNIT_DONE passed=${passed} failed=${failed} skipped=${skipped}`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    failed += 1;
    console.error('M4_REPORT_UNIT_FATAL');
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {
      // Windows may briefly hold a browser profile or PDF; temp files can remain.
    }
  });
