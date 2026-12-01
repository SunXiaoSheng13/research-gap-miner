'use strict';

/**
 * M4 report model.
 *
 * buildReportModel() is a pure transformation: project + job + persisted M3
 * result -> one structured model shared by DOCX, PDF and the in-product report
 * preview. It never reads files, never calls the LLM and never adds sample data.
 *
 * Hard rules:
 * - Only formal E1/E2 gaps belong to the report. result.e3 is never copied.
 * - Only evidence with verified === true is copied.
 * - No local file paths are exposed.
 * - Missing feasibility never gets placeholder scores.
 */

const MISSING = '未提供';
const FEASIBILITY_MISSING = '未生成可行性评估（需重新分析）';
const SCHEMA_VERSION = 'm4-report-v1';

const STATUS_LABELS = Object.freeze({
  queued: '排队中',
  running: '分析中',
  analyzing: '分析中',
  ready: '已完成',
  succeeded: '已完成',
  done: '已完成',
  failed: '失败',
  interrupted: '已中断'
});

function textOf(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function requiredText(value) {
  return textOf(value) || MISSING;
}

function fileNameOf(value) {
  const text = textOf(value);
  if (!text) return '';
  const normalized = text.replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1).trim();
}

function arrayOf(value) {
  return Array.isArray(value) ? value : [];
}

function objectOf(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function integerAtLeast(value, min) {
  let number = NaN;
  if (typeof value === 'number') {
    number = value;
  } else if (typeof value === 'string' && value.trim()) {
    number = Number(value.trim());
  }
  return Number.isInteger(number) && number >= min ? number : null;
}

function numberAtLeast(value, min) {
  let number = NaN;
  if (typeof value === 'number') {
    number = value;
  } else if (typeof value === 'string' && value.trim()) {
    number = Number(value.trim());
  }
  return Number.isFinite(number) && number >= min ? number : null;
}

/**
 * D-21 scores are irrational (log2) but the model keeps the exact number.
 * Display four decimals, dropping trailing zeros, never fabricating a value.
 */
function numberText(value) {
  if (value === null) return MISSING;
  const rounded = Math.round(value * 10000) / 10000;
  return String(rounded);
}

function countOf(value, fallback) {
  const number = integerAtLeast(value, 0);
  return number === null ? fallback : number;
}

function pageOf(value) {
  return integerAtLeast(value, 1);
}

function scoreOf(value) {
  const number = integerAtLeast(value, 1);
  return number !== null && number <= 5 ? number : null;
}

function levelOf(value) {
  const level = textOf(value).toUpperCase();
  return level === 'E1' || level === 'E2' || level === 'E3' ? level : '';
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function generatedDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value || Date.now());
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function dateText(date) {
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    ' ',
    pad(date.getHours()),
    ':',
    pad(date.getMinutes()),
    ':',
    pad(date.getSeconds())
  ].join('');
}

function fileNameStamp(date) {
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes())
  ].join('');
}

function statusLabel(value) {
  const status = textOf(value);
  return STATUS_LABELS[status] || status || MISSING;
}

function languageOf(document) {
  const chineseChars = countOf(document.chineseChars, 0);
  const latinChars = countOf(document.latinChars, 0);
  if (!chineseChars && !latinChars) return '未知';
  if (chineseChars >= latinChars * 2) return '中文';
  if (latinChars >= chineseChars * 2) return '英文';
  return '中英混合';
}

function documentStatus(document) {
  if (textOf(document.parseError)) {
    return {
      parseStatus: 'failed',
      extractionStatus: 'not_applicable',
      statusText: '解析失败'
    };
  }
  if (textOf(document.excludedReason)) {
    return {
      parseStatus: 'excluded',
      extractionStatus: 'not_applicable',
      statusText: '已排除'
    };
  }
  if (textOf(document.extractionError)) {
    return {
      parseStatus: 'parsed',
      extractionStatus: 'failed',
      statusText: '已解析（抽取失败）'
    };
  }
  return {
    parseStatus: 'parsed',
    extractionStatus: 'ok',
    statusText: '已解析'
  };
}

function buildDocuments(rawDocuments) {
  return arrayOf(rawDocuments).map((raw, index) => {
    const document = objectOf(raw);
    const status = documentStatus(document);
    return {
      index: index + 1,
      fileName: fileNameOf(document.name) || MISSING,
      pageCount: countOf(document.pageCount, 0),
      language: languageOf(document),
      parseStatus: status.parseStatus,
      extractionStatus: status.extractionStatus,
      statusText: status.statusText
    };
  });
}

function buildDocumentNameIndex(rawDocuments) {
  const map = new Map();
  for (const raw of arrayOf(rawDocuments)) {
    const document = objectOf(raw);
    const id = textOf(document.id);
    const name = fileNameOf(document.name);
    if (id && name && !map.has(id)) map.set(id, name);
  }
  return map;
}

function buildGap(rawGap, index, documentNames) {
  const gap = objectOf(rawGap);
  const level = levelOf(gap.level);
  const evidence = [];

  for (const rawEvidence of arrayOf(gap.evidence)) {
    const item = objectOf(rawEvidence);
    if (item.verified !== true) continue;
    const itemLevel = levelOf(item.level) || level;
    if (itemLevel !== 'E1' && itemLevel !== 'E2') continue;
    const quote = textOf(item.quote);
    if (!quote) continue;
    const fileName = fileNameOf(item.documentName) ||
      documentNames.get(textOf(item.documentId)) ||
      MISSING;
    const page = pageOf(item.page);
    evidence.push({
      quote,
      fileName,
      page,
      pageText: page === null ? MISSING : String(page),
      level: itemLevel,
      verified: true,
      verificationStatus: '已核验',
      matchType: textOf(item.matchType) || null
    });
  }

  const evidenceDocumentNames = new Set(
    evidence
      .map((item) => item.fileName)
      .filter((name) => name && name !== MISSING)
  );
  const declaredDocumentCount = countOf(gap.docCount, null);
  const documentCount = declaredDocumentCount && declaredDocumentCount > 0
    ? declaredDocumentCount
    : evidenceDocumentNames.size;

  const score = numberAtLeast(gap.score, 0);
  const rank = integerAtLeast(gap.rank, 1);
  const rawComponents = objectOf(gap.scoreComponents);
  const evidenceWeight = integerAtLeast(rawComponents.evidenceWeight, 0);
  const componentDocCount = integerAtLeast(rawComponents.docCount, 0);
  const relevance = numberAtLeast(rawComponents.relevance, 0);
  const formula = textOf(rawComponents.formula);
  const scoreComponents = {
    evidenceWeight,
    evidenceWeightText: evidenceWeight === null ? MISSING : String(evidenceWeight),
    docCount: componentDocCount,
    docCountText: componentDocCount === null ? MISSING : String(componentDocCount),
    relevance,
    relevanceText: numberText(relevance),
    formula: formula || MISSING,
    provided: evidenceWeight !== null && componentDocCount !== null &&
      relevance !== null && Boolean(formula)
  };

  return {
    index: index + 1,
    id: textOf(gap.id) || MISSING,
    title: requiredText(gap.title),
    type: requiredText(gap.type),
    level,
    documentCount,
    rank,
    rankText: rank === null ? MISSING : String(rank),
    score,
    scoreText: numberText(score),
    scoreComponents,
    rationale: requiredText(gap.rationale),
    evidenceCount: evidence.length,
    evidence
  };
}

function normalizeGapIds(value) {
  const result = [];
  const seen = new Set();
  for (const item of arrayOf(value)) {
    const id = textOf(item);
    if (!id || /^E3-/i.test(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function buildTopic(rawTopic, index, gapById) {
  const topic = objectOf(rawTopic);
  const missingFields = [];
  const id = textOf(topic.id);
  if (!id) missingFields.push('选题编号');

  const name = textOf(topic.name);
  if (!name) missingFields.push('选题名称');

  const researchQuestion = textOf(topic.question);
  if (!researchQuestion) missingFields.push('研究问题');

  const gapIds = normalizeGapIds(topic.gapIds);
  if (gapIds.length === 0) missingFields.push('关联缺口');

  const methodPath = textOf(topic.methodPath);
  if (!methodPath) missingFields.push('方法路径');

  const innovation = textOf(topic.innovation);
  if (!innovation) missingFields.push('创新点');

  const innovationDelta = textOf(topic.innovationDelta);
  const contribution = textOf(topic.contribution);
  const risks = textOf(topic.risks);

  const comparisonDoc = fileNameOf(topic.comparisonDoc);
  if (!comparisonDoc) missingFields.push('对比文献');

  const scope = textOf(topic.scope);
  if (!scope) missingFields.push('尺度');

  const scopeReason = textOf(topic.scopeReason);
  if (!scopeReason) missingFields.push('尺度理由');

  const workload = textOf(topic.workload);
  if (!workload) missingFields.push('工作量');

  const gapRefs = gapIds.map((gapId) => {
    const gap = gapById.get(gapId);
    return {
      id: gapId,
      title: gap ? gap.title : MISSING,
      found: Boolean(gap)
    };
  });
  const linkedGaps = gapRefs.length
    ? gapRefs.map((ref) => (
      ref.found
        ? `${ref.id} ${ref.title}`
        : `${ref.id}（未找到对应正式缺口）`
    )).join('；')
    : MISSING;

  return {
    index: index + 1,
    id: id || MISSING,
    name: name || MISSING,
    researchQuestion: researchQuestion || MISSING,
    gapIds,
    gapRefs,
    linkedGaps,
    methodPath: methodPath || MISSING,
    innovation: innovation || MISSING,
    innovationDelta: innovationDelta || MISSING,
    contribution: contribution || MISSING,
    risks: risks || MISSING,
    comparisonDoc: comparisonDoc || MISSING,
    scope: scope || MISSING,
    scopeReason: scopeReason || MISSING,
    workload: workload || MISSING,
    missingFields,
    fieldsComplete: missingFields.length === 0
  };
}

function normalizeUncertain(value, fieldPresent = false) {
  if (value === false) {
    return { text: '无', needsVerification: false, provided: true };
  }
  if (value === true) {
    return { text: '待核实', needsVerification: true, provided: true };
  }
  if (Array.isArray(value)) {
    const items = value.map(textOf).filter(Boolean);
    return {
      text: items.length ? items.join('；') : '无',
      needsVerification: items.length > 0,
      provided: true
    };
  }
  const text = textOf(value);
  if (text) {
    return { text, needsVerification: true, provided: true };
  }
  // A present field with null / an empty string means "no pending verification".
  // Only a genuinely absent uncertain field is incomplete.
  if (fieldPresent) {
    return { text: '无', needsVerification: false, provided: true };
  }
  return { text: MISSING, needsVerification: false, provided: false };
}

function buildDimension(raw, key, label) {
  const dimension = objectOf(raw);
  const score = scoreOf(dimension.score);
  const reason = textOf(dimension.reason);
  const hasUncertain = Object.prototype.hasOwnProperty.call(dimension, 'uncertain');
  const uncertain = normalizeUncertain(dimension.uncertain, hasUncertain);
  const missingFields = [];
  if (score === null) missingFields.push(`${label}分数`);
  if (!reason) missingFields.push(`${label}理由`);
  if (!uncertain.provided) missingFields.push(`${label}待核实`);
  return {
    key,
    label,
    score,
    scoreText: score === null ? MISSING : String(score),
    reason: reason || MISSING,
    uncertain: uncertain.text,
    needsVerification: uncertain.needsVerification,
    missingFields
  };
}

function buildFit(raw, topicId) {
  const fit = objectOf(raw);
  const score = scoreOf(fit.score);
  const reason = textOf(fit.reason);
  const hasFit = Object.keys(fit).length > 0;
  const missingFields = [];
  // D-08 / 01 §7.3: direction fit is the user's self-assessment, so the reason
  // may be empty. Only a missing fit object is incomplete. A null score is
  // shown as 未评估; an empty reason as 未填写, without fabricating a reason.
  if (!hasFit) missingFields.push('方向匹配度');
  return {
    score,
    scoreText: score === null ? '未评估' : String(score),
    reason: reason || '未填写',
    evaluated: score !== null,
    missingFields,
    topicId
  };
}

function buildFeasibilityItem(topic, rawRecord) {
  if (!rawRecord) {
    return {
      topicId: topic.id,
      topicName: topic.name,
      missing: true,
      missingFields: ['可行性评估'],
      dimensions: [],
      fit: null,
      overall: MISSING,
      rubricVersion: MISSING,
      fieldsComplete: false
    };
  }

  const record = objectOf(rawRecord);
  const dimensions = [
    buildDimension(record.data, 'data', '数据可得性'),
    buildDimension(record.compute, 'compute', '算力与实验成本'),
    buildDimension(record.cycle, 'cycle', '周期'),
    buildDimension(record.risk, 'risk', '风险')
  ];
  const fit = buildFit(record.fit, topic.id);
  const overall = textOf(record.overall);
  const rubricVersion = textOf(record.rubricVersion);
  const missingFields = [];
  for (const dimension of dimensions) missingFields.push(...dimension.missingFields);
  missingFields.push(...fit.missingFields);
  if (!overall) missingFields.push('汇总');

  return {
    topicId: textOf(record.topicId) || topic.id,
    topicName: topic.name,
    missing: false,
    missingFields,
    dimensions,
    fit,
    overall: overall || MISSING,
    rubricVersion: rubricVersion || MISSING,
    fieldsComplete: missingFields.length === 0
  };
}

function buildFeasibility(rawFeasibility, topics) {
  const records = new Map();
  for (const raw of arrayOf(rawFeasibility)) {
    const record = objectOf(raw);
    const topicId = textOf(record.topicId);
    if (topicId && !records.has(topicId)) records.set(topicId, record);
  }

  const items = topics.map((topic) => {
    const topicId = topic.id === MISSING ? '' : topic.id;
    const record = topicId ? records.get(topicId) : null;
    return buildFeasibilityItem(topic, record || null);
  });
  const matched = items.filter((item) => !item.missing);
  const missingCount = items.length - matched.length;
  const incompleteCount = matched.filter((item) => !item.fieldsComplete).length;

  let status = 'complete';
  let message = '';
  if (items.length === 0 || matched.length === 0) {
    status = 'missing';
    message = FEASIBILITY_MISSING;
  } else if (missingCount > 0) {
    status = 'partial';
    message = '部分选题未生成可行性评估（需重新分析）';
  } else if (incompleteCount > 0) {
    status = 'partial';
    message = '部分可行性字段缺失（未补造评分）';
  }

  return {
    status,
    message,
    items
  };
}

function buildReferences(documents) {
  const seen = new Set();
  const references = [];
  for (const document of documents) {
    if (!document.fileName || document.fileName === MISSING) continue;
    const key = document.fileName.normalize('NFKC').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    references.push({
      index: references.length + 1,
      fileName: document.fileName
    });
  }
  return references;
}

function buildChapters(documents, gaps, topics, feasibility, references) {
  let documentStatusValue = 'complete';
  if (documents.length === 0) {
    documentStatusValue = 'missing';
  } else if (documents.some((document) => (
    document.parseStatus !== 'parsed' || document.extractionStatus === 'failed'
  ))) {
    documentStatusValue = 'partial';
  }

  const gapStatus = gaps.length === 0
    ? 'missing'
    : (gaps.some((gap) => gap.evidence.length === 0) ? 'partial' : 'complete');

  const topicStatus = topics.length === 0
    ? 'missing'
    : (topics.some((topic) => !topic.fieldsComplete) ? 'partial' : 'complete');

  return [
    { name: '项目信息', count: 1, status: 'complete' },
    { name: '文献清单', count: documents.length, status: documentStatusValue },
    { name: '研究缺口', count: gaps.length, status: gapStatus },
    { name: '候选选题', count: topics.length, status: topicStatus },
    {
      name: '可行性评估',
      count: feasibility.items.filter((item) => !item.missing).length,
      status: feasibility.status
    },
    {
      name: '参考文献',
      count: references.length,
      status: references.length === 0 ? 'missing' : 'complete'
    },
    { name: '生成说明与分析范围', count: 1, status: 'complete' }
  ];
}

function buildReportModel(input = {}) {
  const rawProject = objectOf(input.project);
  const rawJob = objectOf(input.job);
  const rawResult = objectOf(input.result);
  const rawDocuments = arrayOf(rawResult.documents);
  const generated = generatedDate(input.generatedAt || rawProject.generatedAt || rawJob.finishedAt);

  const projectStatus = textOf(rawProject.status) || MISSING;
  const jobStatus = textOf(rawJob.status) || MISSING;
  const status = jobStatus !== MISSING ? jobStatus : projectStatus;

  const documents = buildDocuments(rawDocuments);
  const documentNames = buildDocumentNameIndex(rawDocuments);

  const formalGaps = arrayOf(rawResult.gaps).filter((rawGap) => {
    const gap = objectOf(rawGap);
    const level = levelOf(gap.level);
    const gapStatus = textOf(gap.status).toLowerCase();
    return (level === 'E1' || level === 'E2') &&
      (!gapStatus || gapStatus === 'formal') &&
      !/^E3-/i.test(textOf(gap.id));
  });
  const gaps = formalGaps.map((gap, index) => buildGap(gap, index, documentNames));
  const gapById = new Map(gaps.map((gap) => [gap.id, gap]));

  const topics = arrayOf(rawResult.topics).map((topic, index) => (
    buildTopic(topic, index, gapById)
  ));

  const feasibility = buildFeasibility(rawResult.feasibility, topics);
  const references = buildReferences(documents);

  const stats = objectOf(rawResult.stats);
  const uploaded = countOf(stats.documentsUploaded, documents.length);
  const parsed = countOf(
    stats.documentsParsed,
    documents.filter((document) => document.parseStatus === 'parsed').length
  );
  const analyzable = countOf(
    stats.documentsAnalyzed,
    documents.filter((document) => document.parseStatus === 'parsed').length
  );
  const excluded = countOf(
    stats.documentsExcluded,
    documents.filter((document) => document.parseStatus === 'excluded').length
  );
  const failed = countOf(
    stats.documentsFailed,
    documents.filter((document) => document.parseStatus === 'failed').length
  );
  const pages = countOf(
    stats.pages,
    documents.reduce((sum, document) => sum + document.pageCount, 0)
  );
  const analysisScope = {
    uploaded,
    parsed,
    analyzable,
    excluded,
    failed,
    pages,
    gaps: gaps.length,
    topics: topics.length,
    text: [
      `上传 ${uploaded} 篇`,
      `解析成功 ${parsed} 篇`,
      `可分析 ${analyzable} 篇`,
      `排除 ${excluded} 篇`,
      `失败 ${failed} 篇`,
      `共 ${pages} 页`,
      `正式缺口 ${gaps.length} 条`,
      `候选选题 ${topics.length} 个`
    ].join('；') + '。'
  };

  const scopeNote = [
    `本报告仅基于本项目本批次上传的 ${uploaded} 篇文献及其中可分析的 ${analyzable} 篇，`,
    `覆盖 ${pages} 页；正式缺口 ${gaps.length} 条，候选选题 ${topics.length} 个。`,
    '未进行全领域检索，“未检索不等于空白”，报告结论不代表整个研究领域无人研究。'
  ].join('');
  const chartNote = '本报告为文字与表格报告，不包含任何 UI 图表或截图。';

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: generated.toISOString(),
    generatedAtText: dateText(generated),
    generatedAtFileStamp: fileNameStamp(generated),
    project: {
      id: textOf(rawProject.id) || null,
      name: textOf(rawProject.name) || '未命名项目',
      status,
      statusText: statusLabel(status),
      projectStatus,
      jobId: textOf(rawJob.id) || MISSING,
      jobStatus,
      generatedAt: generated.toISOString(),
      generatedAtText: dateText(generated),
      analysisScope
    },
    analysisScope,
    documents,
    gaps,
    topics,
    feasibility,
    references,
    generation: {
      generatedAt: generated.toISOString(),
      generatedAtText: dateText(generated),
      scopeNote,
      chartNote,
      boundaryNote: '“未检索不等于空白”：研究缺口只代表本批文献的分析结果。'
    },
    noCharts: true,
    chapters: buildChapters(documents, gaps, topics, feasibility, references)
  };
}

module.exports = {
  SCHEMA_VERSION,
  MISSING_TEXT: MISSING,
  FEASIBILITY_MISSING_TEXT: FEASIBILITY_MISSING,
  buildReportModel
};
