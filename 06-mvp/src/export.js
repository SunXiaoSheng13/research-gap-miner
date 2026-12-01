'use strict';

/**
 * M4 report export.
 *
 * exportReport(report, { format, outputDir }) accepts the model from
 * buildReportModel() and writes either a real DOCX (docx package) or a real PDF
 * (local Edge/Chrome headless print). Both formats are rendered from the same
 * report object. No HTTP routes, activation-code checks or downloads live here.
 *
 * Writing is atomic: content is first written/printed to a temp file in the
 * destination directory, validated, then renamed to a non-existing final name.
 * A failed export cleans its temp files and never replaces an older report.
 */

const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const FORMATS = Object.freeze({
  docx: '.docx',
  pdf: '.pdf'
});
const DEFAULT_OUTPUT_DIR = path.join(__dirname, '..', 'exports');
const FONT = Object.freeze({
  ascii: 'Microsoft YaHei',
  eastAsia: 'Microsoft YaHei',
  hAnsi: 'Microsoft YaHei',
  cs: 'SimSun'
});
const MISSING = '未提供';

/**
 * A28 display helpers. Values come from report.buildReportModel(); missing
 * legacy fields stay 未提供 and are never recomputed here. The score is shown
 * with two decimals as required by the export contract.
 */
function gapRankForReport(gap) {
  if (gap && typeof gap.rankText === 'string' && gap.rankText) return gap.rankText;
  if (gap && Number.isInteger(gap.rank) && gap.rank >= 1) return String(gap.rank);
  return MISSING;
}

function gapScoreForReport(gap) {
  return gap && typeof gap.score === 'number' && Number.isFinite(gap.score)
    ? gap.score.toFixed(2)
    : MISSING;
}

function gapComponentForReport(gap, key) {
  const components = gap && gap.scoreComponents &&
    typeof gap.scoreComponents === 'object' &&
    !Array.isArray(gap.scoreComponents)
    ? gap.scoreComponents
    : {};
  const value = components[key];
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return MISSING;
}

class ExportError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

function errorText(error) {
  return String((error && error.message) || error || '');
}

function mapFileError(error, phase) {
  if (error instanceof ExportError) return error;
  const code = String((error && error.code) || '');
  let exportCode = 'EXPORT_WRITE';
  if (code === 'EBUSY' || code === 'ETXTBSY') {
    exportCode = 'EXPORT_LOCK';
  } else if (code === 'ENOSPC' || code === 'EDQUOT' || code === 'EROFS') {
    exportCode = 'EXPORT_DISK';
  } else if (code === 'EACCES' || code === 'EPERM') {
    exportCode = phase === 'commit' ? 'EXPORT_LOCK' : 'EXPORT_DISK';
  }
  const label = phase === 'commit'
    ? '写入最终报告失败'
    : phase === 'mkdir'
      ? '创建导出目录失败'
      : '写入临时报告失败';
  const hint = code ? `（${code}）` : '';
  return new ExportError(exportCode, `${label}${hint}：${errorText(error)}`, error);
}

function normalizeFormat(value) {
  const format = String(value || '').trim().toLowerCase().replace(/^\./, '');
  if (!FORMATS[format]) {
    throw new ExportError('EXPORT_WRITE', '导出格式仅支持 docx 或 pdf。');
  }
  return format;
}

function sanitizeProjectName(value) {
  const name = String(value || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim();
  return name || '未命名项目';
}

function reportDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value || Date.now());
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function timestampForName(value) {
  const date = reportDate(value);
  const pad = (number) => String(number).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes())
  ].join('');
}

function buildExportFileName(projectName, generatedAt, formatValue, sequence = 1) {
  const format = normalizeFormat(formatValue);
  const safeName = sanitizeProjectName(projectName);
  const suffix = Number.isInteger(sequence) && sequence > 1 ? `_${sequence}` : '';
  return `${safeName}_缺口研究报告_${timestampForName(generatedAt)}${suffix}${FORMATS[format]}`;
}

function findAvailableExportPath(options = {}) {
  const outputDir = typeof options.outputDir === 'string' ? options.outputDir.trim() : '';
  if (!outputDir) {
    throw new ExportError('EXPORT_WRITE', '缺少导出目录 outputDir。');
  }
  const resolvedDir = path.resolve(outputDir);
  const format = normalizeFormat(options.format);
  const projectName = options.projectName;
  const generatedAt = options.generatedAt;

  for (let sequence = 1; sequence <= 9999; sequence += 1) {
    const candidate = path.join(
      resolvedDir,
      buildExportFileName(projectName, generatedAt, format, sequence)
    );
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new ExportError('EXPORT_WRITE', '同名报告过多，无法分配新的文件名。');
}

function tempPathFor(outputDir, format) {
  const token = crypto.randomBytes(8).toString('hex');
  return path.join(
    outputDir,
    `.gapdesk-export-${process.pid}-${Date.now()}-${token}${FORMATS[format]}`
  );
}

function readHeader(filePath, length) {
  let descriptor;
  try {
    descriptor = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(descriptor, buffer, 0, length, 0);
    return read === length ? buffer.toString('latin1') : '';
  } catch (_) {
    return '';
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch (_) { /* ignore */ }
    }
  }
}

function validateReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    throw new ExportError('EXPORT_WRITE', '报告模型为空，无法导出。');
  }
  if (!report.project || typeof report.project !== 'object') {
    throw new ExportError('EXPORT_WRITE', '报告模型缺少项目信息。');
  }
  if (!Array.isArray(report.chapters)) {
    throw new ExportError('EXPORT_WRITE', '报告模型缺少章节摘要。');
  }
}

async function writeExclusive(filePath, data) {
  try {
    await fsp.writeFile(filePath, data, { flag: 'wx' });
  } catch (error) {
    throw mapFileError(error, 'write');
  }
}

async function commitExport(tempPath, allocateTarget) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const target = allocateTarget();
    if (fs.existsSync(target)) continue;
    try {
      await fsp.rename(tempPath, target);
      return target;
    } catch (error) {
      if (
        (error && (error.code === 'EEXIST' || error.code === 'EPERM' || error.code === 'EACCES')) &&
        fs.existsSync(target)
      ) {
        continue;
      }
      throw mapFileError(error, 'commit');
    }
  }
  throw new ExportError('EXPORT_LOCK', '无法分配不重复的导出文件名，旧报告未被覆盖。');
}

function safeRemove(filePath) {
  if (!filePath) return;
  try {
    fs.rmSync(filePath, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100
    });
  } catch (_) {
    // Cleanup is best effort on Windows if a browser/AV still holds the temp file.
  }
}

function loadDocx() {
  try {
    return require('docx');
  } catch (error) {
    throw new ExportError(
      'EXPORT_ENGINE',
      'Word 导出引擎不可用：未安装 docx 依赖，请先在 06-mvp 执行 npm install。',
      error
    );
  }
}

function docxParagraph(api, text, options = {}) {
  const lines = String(text === undefined || text === null ? '' : text).split(/\r?\n/);
  const children = lines.map((line, index) => {
    const runOptions = {
      text: line,
      font: FONT,
      size: options.size || 21,
      bold: options.bold === true,
      italics: options.italics === true,
      color: options.color || '1F2937'
    };
    if (index > 0) runOptions.break = 1;
    return new api.TextRun(runOptions);
  });
  const paragraphOptions = { children };
  if (options.heading) paragraphOptions.heading = options.heading;
  if (options.alignment) paragraphOptions.alignment = options.alignment;
  if (options.spacing) paragraphOptions.spacing = options.spacing;
  if (options.pageBreakBefore) paragraphOptions.pageBreakBefore = true;
  if (options.keepNext) paragraphOptions.keepNext = true;
  return new api.Paragraph(paragraphOptions);
}

function docxCell(api, text, options = {}) {
  const cellOptions = {
    width: {
      size: options.width || 25,
      type: api.WidthType.PERCENTAGE
    },
    children: [
      docxParagraph(api, text, {
        size: options.size || 18,
        bold: options.bold === true,
        color: options.color || '1F2937'
      })
    ]
  };
  if (options.fill) cellOptions.shading = { fill: options.fill };
  return new api.TableCell(cellOptions);
}

function docxBorders(api) {
  const line = {
    style: api.BorderStyle.SINGLE,
    size: 3,
    color: 'CDD6E1'
  };
  return {
    top: line,
    bottom: line,
    left: line,
    right: line,
    insideHorizontal: line,
    insideVertical: line
  };
}

function docxDataTable(api, headers, rows, widths) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const headerRow = new api.TableRow({
    tableHeader: true,
    cantSplit: true,
    children: headers.map((header, index) => docxCell(api, header, {
      width: widths[index],
      bold: true,
      fill: 'E8EEF4',
      color: '1F3A5F'
    }))
  });
  const bodyRows = rows.map((row) => new api.TableRow({
    children: row.map((cell, index) => docxCell(api, cell, {
      width: widths[index],
      size: 17
    }))
  }));
  return new api.Table({
    width: { size: 100, type: api.WidthType.PERCENTAGE },
    borders: docxBorders(api),
    rows: [headerRow].concat(bodyRows)
  });
}

function docxInfoTable(api, rows) {
  return new api.Table({
    width: { size: 100, type: api.WidthType.PERCENTAGE },
    borders: docxBorders(api),
    rows: rows.map((row) => new api.TableRow({
      cantSplit: true,
      children: [
        docxCell(api, row[0], {
          width: 23,
          bold: true,
          fill: 'E8EEF4',
          color: '1F3A5F'
        }),
        docxCell(api, row[1], { width: 77 })
      ]
    }))
  });
}

function docxHeading(api, text, options = {}) {
  const heading = options.level === 2 ? api.HeadingLevel.HEADING_2 : api.HeadingLevel.HEADING_1;
  return docxParagraph(api, text, {
    heading,
    pageBreakBefore: options.pageBreakBefore === true,
    keepNext: true,
    size: options.level === 2 ? 27 : 33,
    bold: true,
    color: options.level === 2 ? '2A7F7F' : '1F3A5F',
    spacing: options.level === 2
      ? { before: 220, after: 100 }
      : { before: 240, after: 160 }
  });
}

function docxChildren(api, report) {
  const project = report.project || {};
  const scope = report.analysisScope || {};
  const generation = report.generation || {};
  const documents = Array.isArray(report.documents) ? report.documents : [];
  const gaps = Array.isArray(report.gaps) ? report.gaps : [];
  const topics = Array.isArray(report.topics) ? report.topics : [];
  const feasibility = report.feasibility || { status: 'missing', message: '未生成可行性评估（需重新分析）', items: [] };
  const references = Array.isArray(report.references) ? report.references : [];
  const children = [];

  children.push(docxParagraph(api, '缺口研究报告', {
    size: 48,
    bold: true,
    color: '1F3A5F',
    alignment: api.AlignmentType.CENTER,
    spacing: { before: 1800, after: 220 }
  }));
  children.push(docxParagraph(api, project.name || MISSING, {
    size: 32,
    bold: true,
    color: '2A7F7F',
    alignment: api.AlignmentType.CENTER,
    spacing: { after: 220 }
  }));
  children.push(docxParagraph(api, `生成时间：${report.generatedAtText || generation.generatedAtText || MISSING}`, {
    size: 21,
    color: '6B7785',
    alignment: api.AlignmentType.CENTER,
    spacing: { after: 80 }
  }));
  children.push(docxParagraph(api, '本报告不含 UI 图表', {
    size: 21,
    color: '6B7785',
    alignment: api.AlignmentType.CENTER
  }));

  children.push(docxHeading(api, '项目信息', { pageBreakBefore: true }));
  children.push(docxInfoTable(api, [
    ['项目名称', project.name || MISSING],
    ['生成时间', report.generatedAtText || generation.generatedAtText || MISSING],
    ['任务 id', project.jobId || MISSING],
    ['状态', project.statusText || project.status || MISSING],
    ['分析范围', scope.text || MISSING],
    ['页数', String(scope.pages === undefined ? MISSING : scope.pages)],
    ['正式缺口（E1/E2）', String(scope.gaps === undefined ? MISSING : scope.gaps)],
    ['候选选题', String(scope.topics === undefined ? MISSING : scope.topics)]
  ]));

  children.push(docxHeading(api, '文献清单', { pageBreakBefore: true }));
  if (documents.length === 0) {
    children.push(docxParagraph(api, '没有文献记录。', { color: '6B7785' }));
  } else {
    const table = docxDataTable(
      api,
      ['序号', '文件名', '页数', '语言', '解析状态'],
      documents.map((document) => [
        String(document.index),
        document.fileName,
        String(document.pageCount),
        document.language,
        document.statusText
      ]),
      [8, 48, 10, 14, 20]
    );
    if (table) children.push(table);
  }

  children.push(docxHeading(api, '研究缺口', { pageBreakBefore: true }));
  if (gaps.length === 0) {
    children.push(docxParagraph(api, '没有正式缺口（E1/E2）。本报告不包含 E3 待核实线索。', {
      color: '6B7785'
    }));
  }
  gaps.forEach((gap) => {
    children.push(docxHeading(api, `${gap.id} ${gap.title}`, { level: 2 }));
    children.push(docxInfoTable(api, [
      ['缺口编号', gap.id],
      ['类型', gap.type],
      ['等级', gap.level],
      ['涉及文献数', `${gap.documentCount} 篇`],
      ['排名', gapRankForReport(gap)],
      ['排序分', gapScoreForReport(gap)],
      ['证据权重', gapComponentForReport(gap, 'evidenceWeightText')],
      ['计分文献数', gapComponentForReport(gap, 'docCountText')],
      ['相关性', gapComponentForReport(gap, 'relevanceText')],
      ['排序公式', gapComponentForReport(gap, 'formula')],
      ['理由', gap.rationale]
    ]));
    children.push(docxParagraph(api, '已核验证据', {
      bold: true,
      color: '1F3A5F',
      spacing: { before: 100, after: 60 }
    }));
    if (gap.evidence.length === 0) {
      children.push(docxParagraph(api, '没有已核验证据。', { color: '6B7785' }));
    } else {
      const table = docxDataTable(
        api,
        ['序号', '原文', '文件名', '物理页', '等级', '核验状态'],
        gap.evidence.map((item, index) => [
          String(index + 1),
          item.quote,
          item.fileName,
          item.pageText,
          item.level,
          item.verificationStatus
        ]),
        [7, 47, 21, 8, 7, 10]
      );
      if (table) children.push(table);
    }
  });

  children.push(docxHeading(api, '候选选题', { pageBreakBefore: true }));
  if (topics.length === 0) {
    children.push(docxParagraph(api, '没有候选选题。', { color: '6B7785' }));
  }
  topics.forEach((topic) => {
    children.push(docxHeading(api, `${topic.id} ${topic.name}`, { level: 2 }));
    children.push(docxInfoTable(api, [
      ['选题编号', topic.id],
      ['选题名称', topic.name],
      ['研究问题', topic.researchQuestion],
      ['关联缺口', topic.linkedGaps],
      ['方法路径', topic.methodPath],
      ['创新点', topic.innovation],
      ['创新增量', topic.innovationDelta || MISSING],
      ['对比文献', topic.comparisonDoc],
      ['预期贡献', topic.contribution || MISSING],
      ['主要风险', topic.risks || MISSING],
      ['尺度', topic.scope],
      ['尺度理由', topic.scopeReason],
      ['工作量', topic.workload]
    ]));
  });

  children.push(docxHeading(api, '可行性评估', { pageBreakBefore: true }));
  if (feasibility.message) {
    children.push(docxParagraph(api, feasibility.message, {
      bold: true,
      color: feasibility.status === 'missing' ? 'B45309' : '6B7785',
      spacing: { after: 100 }
    }));
  }
  if (feasibility.status !== 'missing') {
    for (const item of feasibility.items) {
      children.push(docxHeading(api, `${item.topicId} ${item.topicName}`, { level: 2 }));
      if (item.missing) {
        children.push(docxParagraph(api, '未生成可行性评估（需重新分析）', {
          color: '6B7785'
        }));
        continue;
      }
      const dimensionTable = docxDataTable(
        api,
        ['维度', '分数', '理由', '待核实'],
        item.dimensions.map((dimension) => [
          dimension.label,
          dimension.scoreText,
          dimension.reason,
          dimension.uncertain
        ]),
        [20, 10, 48, 22]
      );
      if (dimensionTable) children.push(dimensionTable);
      children.push(docxInfoTable(api, [
        ['方向匹配度分数', item.fit.scoreText],
        ['方向匹配度理由', item.fit.reason],
        ['汇总结论', item.overall],
        ['量表版本', item.rubricVersion]
      ]));
    }
  }

  children.push(docxHeading(api, '参考文献', { pageBreakBefore: true }));
  if (references.length === 0) {
    children.push(docxParagraph(api, '没有参考文献记录。', { color: '6B7785' }));
  } else {
    const table = docxDataTable(
      api,
      ['序号', '文献文件名'],
      references.map((reference) => [String(reference.index), reference.fileName]),
      [10, 90]
    );
    if (table) children.push(table);
  }

  children.push(docxHeading(api, '生成说明与分析范围', { pageBreakBefore: true }));
  children.push(docxInfoTable(api, [
    ['生成时间', report.generatedAtText || generation.generatedAtText || MISSING],
    ['分析范围说明', generation.scopeNote || MISSING],
    ['边界说明', generation.boundaryNote || MISSING],
    ['图表说明', generation.chartNote || '本报告不包含任何 UI 图表或截图。']
  ]));

  return children;
}

async function generateDocx(report) {
  const api = loadDocx();
  try {
    const document = new api.Document({
      creator: '选题工作台',
      title: `${(report.project && report.project.name) || '项目'} 缺口研究报告`,
      description: 'M4 report export',
      sections: [{
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 }
          }
        },
        children: docxChildren(api, report)
      }]
    });
    const buffer = await api.Packer.toBuffer(document);
    const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b ||
        data[2] !== 0x03 || data[3] !== 0x04) {
      throw new ExportError('EXPORT_ENGINE', 'Word 生成失败：输出不是有效的 DOCX 文件。');
    }
    return data;
  } catch (error) {
    if (error instanceof ExportError) throw error;
    throw new ExportError('EXPORT_ENGINE', `Word 生成失败：${errorText(error)}`, error);
  }
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlInfoTable(rows) {
  return `<table class="info"><tbody>${rows.map((row) => (
    `<tr><th>${escapeHtml(row[0])}</th><td>${escapeHtml(row[1])}</td></tr>`
  )).join('')}</tbody></table>`;
}

function htmlDataTable(headers, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  return `<table><thead><tr>${headers.map((header) => (
    `<th>${escapeHtml(header)}</th>`
  )).join('')}</tr></thead><tbody>${rows.map((row) => (
    `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`
  )).join('')}</tbody></table>`;
}

function buildReportHtml(report) {
  const project = report.project || {};
  const scope = report.analysisScope || {};
  const generation = report.generation || {};
  const documents = Array.isArray(report.documents) ? report.documents : [];
  const gaps = Array.isArray(report.gaps) ? report.gaps : [];
  const topics = Array.isArray(report.topics) ? report.topics : [];
  const feasibility = report.feasibility || { status: 'missing', message: '未生成可行性评估（需重新分析）', items: [] };
  const references = Array.isArray(report.references) ? report.references : [];

  const sections = [];

  sections.push(`<section class="chapter">
    <h1>项目信息</h1>
    ${htmlInfoTable([
      ['项目名称', project.name || MISSING],
      ['生成时间', report.generatedAtText || generation.generatedAtText || MISSING],
      ['任务 id', project.jobId || MISSING],
      ['状态', project.statusText || project.status || MISSING],
      ['分析范围', scope.text || MISSING],
      ['页数', String(scope.pages === undefined ? MISSING : scope.pages)],
      ['正式缺口（E1/E2）', String(scope.gaps === undefined ? MISSING : scope.gaps)],
      ['候选选题', String(scope.topics === undefined ? MISSING : scope.topics)]
    ])}
  </section>`);

  sections.push(`<section class="chapter">
    <h1>文献清单</h1>
    ${documents.length === 0
      ? '<p class="muted">没有文献记录。</p>'
      : htmlDataTable(
        ['序号', '文件名', '页数', '语言', '解析状态'],
        documents.map((document) => [
          String(document.index),
          document.fileName,
          String(document.pageCount),
          document.language,
          document.statusText
        ])
      )}
  </section>`);

  const gapBlocks = gaps.length === 0
    ? '<p class="muted">没有正式缺口（E1/E2）。本报告不包含 E3 待核实线索。</p>'
    : gaps.map((gap) => `
      <article class="item">
        <h2>${escapeHtml(gap.id)} ${escapeHtml(gap.title)}</h2>
        ${htmlInfoTable([
          ['缺口编号', gap.id],
          ['类型', gap.type],
          ['等级', gap.level],
          ['涉及文献数', `${gap.documentCount} 篇`],
          ['排名', gapRankForReport(gap)],
          ['排序分', gapScoreForReport(gap)],
          ['证据权重', gapComponentForReport(gap, 'evidenceWeightText')],
          ['计分文献数', gapComponentForReport(gap, 'docCountText')],
          ['相关性', gapComponentForReport(gap, 'relevanceText')],
          ['排序公式', gapComponentForReport(gap, 'formula')],
          ['理由', gap.rationale]
        ])}
        <h3>已核验证据</h3>
        ${gap.evidence.length === 0
          ? '<p class="muted">没有已核验证据。</p>'
          : htmlDataTable(
            ['序号', '原文', '文件名', '物理页', '等级', '核验状态'],
            gap.evidence.map((item, index) => [
              String(index + 1),
              item.quote,
              item.fileName,
              item.pageText,
              item.level,
              item.verificationStatus
            ])
          )}
      </article>`).join('');
  sections.push(`<section class="chapter"><h1>研究缺口</h1>${gapBlocks}</section>`);

  const topicBlocks = topics.length === 0
    ? '<p class="muted">没有候选选题。</p>'
    : topics.map((topic) => `
      <article class="item">
        <h2>${escapeHtml(topic.id)} ${escapeHtml(topic.name)}</h2>
        ${htmlInfoTable([
          ['选题编号', topic.id],
          ['选题名称', topic.name],
          ['研究问题', topic.researchQuestion],
          ['关联缺口', topic.linkedGaps],
          ['方法路径', topic.methodPath],
          ['创新点', topic.innovation],
          ['创新增量', topic.innovationDelta || MISSING],
          ['对比文献', topic.comparisonDoc],
          ['预期贡献', topic.contribution || MISSING],
          ['主要风险', topic.risks || MISSING],
          ['尺度', topic.scope],
          ['尺度理由', topic.scopeReason],
          ['工作量', topic.workload]
        ])}
      </article>`).join('');
  sections.push(`<section class="chapter"><h1>候选选题</h1>${topicBlocks}</section>`);

  const feasibilityBlocks = [];
  if (feasibility.message) {
    feasibilityBlocks.push(`<p class="${feasibility.status === 'missing' ? 'warning' : 'muted'}">${escapeHtml(feasibility.message)}</p>`);
  }
  if (feasibility.status !== 'missing') {
    for (const item of feasibility.items) {
      feasibilityBlocks.push(`<article class="item">
        <h2>${escapeHtml(item.topicId)} ${escapeHtml(item.topicName)}</h2>
        ${item.missing
          ? '<p class="warning">未生成可行性评估（需重新分析）</p>'
          : `${htmlDataTable(
            ['维度', '分数', '理由', '待核实'],
            item.dimensions.map((dimension) => [
              dimension.label,
              dimension.scoreText,
              dimension.reason,
              dimension.uncertain
            ])
          )}
          ${htmlInfoTable([
            ['方向匹配度分数', item.fit.scoreText],
            ['方向匹配度理由', item.fit.reason],
            ['汇总结论', item.overall],
            ['量表版本', item.rubricVersion]
          ])}`}
      </article>`);
    }
  }
  sections.push(`<section class="chapter"><h1>可行性评估</h1>${feasibilityBlocks.join('')}</section>`);

  sections.push(`<section class="chapter">
    <h1>参考文献</h1>
    ${references.length === 0
      ? '<p class="muted">没有参考文献记录。</p>'
      : htmlDataTable(
        ['序号', '文献文件名'],
        references.map((reference) => [String(reference.index), reference.fileName])
      )}
  </section>`);

  sections.push(`<section class="chapter">
    <h1>生成说明与分析范围</h1>
    ${htmlInfoTable([
      ['生成时间', report.generatedAtText || generation.generatedAtText || MISSING],
      ['分析范围说明', generation.scopeNote || MISSING],
      ['边界说明', generation.boundaryNote || MISSING],
      ['图表说明', generation.chartNote || '本报告不包含任何 UI 图表或截图。']
    ])}
  </section>`);

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(project.name || '项目')} · 缺口研究报告</title>
  <style>
    @page { size: A4; margin: 16mm 14mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #ffffff; }
    body {
      color: #1f2937;
      font-family: "Microsoft YaHei", "SimSun", "PingFang SC", sans-serif;
      font-size: 10.5pt;
      line-height: 1.65;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .cover { min-height: 245mm; display: flex; flex-direction: column; justify-content: center; text-align: center; }
    .cover h1 { margin: 0 0 10mm; color: #1f3a5f; font-size: 28pt; letter-spacing: 0.08em; }
    .cover .project { margin: 0 0 8mm; color: #2a7f7f; font-size: 18pt; font-weight: 700; }
    .cover .meta { margin: 0 0 4mm; color: #6b7785; }
    .chapter { page-break-before: always; }
    h1 { margin: 0 0 5mm; color: #1f3a5f; font-size: 19pt; border-bottom: 1.5pt solid #cdd6e1; padding-bottom: 2mm; }
    h2 { margin: 6mm 0 3mm; color: #2a7f7f; font-size: 13.5pt; page-break-after: avoid; }
    h3 { margin: 4mm 0 2mm; color: #1f3a5f; font-size: 11.5pt; page-break-after: avoid; }
    .item { page-break-inside: auto; }
    table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; }
    thead { display: table-header-group; }
    th, td { border: 0.6pt solid #cdd6e1; padding: 2mm 2.4mm; vertical-align: top; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
    th { background: #e8eef4; color: #1f3a5f; font-weight: 700; }
    tr { page-break-inside: avoid; }
    .info th { width: 23%; }
    .muted { color: #6b7785; }
    .warning { color: #b45309; font-weight: 700; }
    .no-chart { margin-top: 8mm; color: #6b7785; font-size: 9.5pt; }
    @media print {
      a { color: inherit; text-decoration: none; }
    }
  </style>
</head>
<body>
  <section class="cover">
    <h1>缺口研究报告</h1>
    <p class="project">${escapeHtml(project.name || MISSING)}</p>
    <p class="meta">生成时间：${escapeHtml(report.generatedAtText || generation.generatedAtText || MISSING)}</p>
    <p class="meta">任务 id：${escapeHtml(project.jobId || MISSING)}</p>
    <p class="no-chart">本报告不含 UI 图表</p>
  </section>
  ${sections.join('\n')}
</body>
</html>`;
}

function browserCandidates(options = {}) {
  const candidates = [];
  const add = (value) => {
    const text = String(value || '').trim();
    if (text) candidates.push(text);
  };

  if (options.browserPath) add(path.resolve(String(options.browserPath)));

  add('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
  add('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe');
  add('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  add('C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe');

  const env = process.env;
  const programFiles = env.PROGRAMFILES;
  const programFilesX86 = env['PROGRAMFILES(X86)'] || env['ProgramFiles(x86)'];
  const localAppData = env.LOCALAPPDATA;
  if (programFilesX86) {
    add(path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    add(path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  if (programFiles) {
    add(path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    add(path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  if (localAppData) {
    add(path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    add(path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }

  const seen = new Set();
  return candidates.filter((candidate) => {
    const key = candidate.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function findChromiumBrowser(options = {}) {
  for (const candidate of browserCandidates(options)) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch (_) {
      // keep probing the remaining standard locations
    }
  }
  return null;
}

function browserFailure(stderr, status, error) {
  const message = String(stderr || '').trim();
  const lower = message.toLowerCase();
  let code = 'EXPORT_ENGINE';
  if (/no space|disk full|enospc|磁盘空间|磁盘已满/.test(lower)) {
    code = 'EXPORT_DISK';
  } else if (/font|字体|glyph/.test(lower)) {
    code = 'EXPORT_FONT';
  } else if (/user data directory.*in use|profile.*lock|ebusy/.test(lower)) {
    code = 'EXPORT_LOCK';
  }
  const detail = message
    ? message.replace(/\s+/g, ' ').slice(0, 360)
    : errorText(error).slice(0, 360);
  const statusText = status === null || status === undefined ? '' : `，退出码 ${status}`;
  return new ExportError(
    code,
    `PDF 引擎生成失败${statusText}${detail ? `：${detail}` : '。'}`,
    error
  );
}

async function generatePdf(report, tempPdfPath, options = {}) {
  const browser = findChromiumBrowser(options);
  if (!browser) {
    throw new ExportError(
      'EXPORT_ENGINE',
      '未找到可用的 Edge/Chrome，无法生成 PDF；请安装 Microsoft Edge 或 Google Chrome 后重试。'
    );
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapdesk-m4-pdf-'));
  const htmlPath = path.join(workDir, 'report.html');
  const profileDir = path.join(workDir, 'browser-profile');
  try {
    await writeExclusive(htmlPath, buildReportHtml(report));
    fs.mkdirSync(profileDir, { recursive: true });

    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-pdf-header-footer',
      '--no-first-run',
      '--disable-extensions',
      `--user-data-dir=${profileDir}`,
      `--print-to-pdf=${tempPdfPath}`,
      pathToFileURL(htmlPath).href
    ];
    const result = spawnSync(browser, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: Number.isInteger(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : 120000,
      maxBuffer: 10 * 1024 * 1024
    });

    if (result.error) {
      const code = result.error.code || 'EXPORT_ENGINE';
      if (code === 'ETIMEDOUT' || code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
        throw new ExportError(
          'EXPORT_ENGINE',
          `PDF 引擎启动/执行失败（${code}）：${errorText(result.error)}`,
          result.error
        );
      }
      throw new ExportError('EXPORT_ENGINE', `PDF 引擎执行失败：${errorText(result.error)}`, result.error);
    }

    if (readHeader(tempPdfPath, 5) !== '%PDF-') {
      throw browserFailure(result.stderr, result.status, null);
    }
  } catch (error) {
    if (error instanceof ExportError) throw error;
    throw mapFileError(error, 'write');
  } finally {
    safeRemove(workDir);
  }
}

async function exportReport(report, options = {}) {
  validateReport(report);
  const settings = options && typeof options === 'object' ? options : {};
  const format = normalizeFormat(settings.format || 'docx');
  const outputDir = path.resolve(
    typeof settings.outputDir === 'string' && settings.outputDir.trim()
      ? settings.outputDir.trim()
      : DEFAULT_OUTPUT_DIR
  );
  const projectName = report.project.name || '';
  const generated = reportDate(report.generatedAt || report.project.generatedAt);
  const generatedAt = generated.toISOString();

  try {
    await fsp.mkdir(outputDir, { recursive: true });
  } catch (error) {
    throw mapFileError(error, 'mkdir');
  }

  let tempPath = tempPathFor(outputDir, format);
  try {
    if (format === 'docx') {
      const buffer = await generateDocx(report);
      await writeExclusive(tempPath, buffer);
    } else {
      await generatePdf(report, tempPath, settings);
    }

    let tempStat;
    try {
      tempStat = await fsp.stat(tempPath);
    } catch (error) {
      throw mapFileError(error, 'write');
    }
    if (!tempStat.isFile() || tempStat.size <= 0) {
      throw new ExportError('EXPORT_ENGINE', '导出文件为空，已取消写入。');
    }

    const targetPath = await commitExport(tempPath, () => (
      findAvailableExportPath({
        outputDir,
        projectName,
        generatedAt,
        format
      })
    ));
    tempPath = null;
    return {
      filePath: path.resolve(targetPath),
      fileName: path.basename(targetPath),
      format,
      size: tempStat.size,
      generatedAt
    };
  } catch (error) {
    if (error instanceof ExportError) throw error;
    throw new ExportError('EXPORT_WRITE', `导出失败：${errorText(error)}`, error);
  } finally {
    if (tempPath) safeRemove(tempPath);
  }
}

module.exports = {
  DEFAULT_OUTPUT_DIR,
  ExportError,
  sanitizeProjectName,
  buildExportFileName,
  findAvailableExportPath,
  findChromiumBrowser,
  exportReport
};
