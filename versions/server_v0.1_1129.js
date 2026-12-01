'use strict';

const express = require('express');
const multer = require('multer');
const llm = require('./src/llm');
const { initDb } = require('./src/db');
const { parsePdfBuffer } = require('./src/parse');

const SERVICE_NAME = '06-mvp';
const DEFAULT_PORT = 3001;
const MAX_FILES = 100;
const MAX_FILE_SIZE = 50 * 1024 * 1024;

const rawPort = Number(process.env.PORT);
const PORT = Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536
  ? rawPort
  : DEFAULT_PORT;

const app = express();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_FILES
  }
});

function decodeName(name) {
  const value = String(name || 'unnamed.pdf');
  if (/[^\x00-\xFF]/.test(value)) return value;
  try {
    const decoded = Buffer.from(value, 'latin1').toString('utf8');
    return decoded.includes('�') ? value : decoded;
  } catch (_) {
    return value;
  }
}

function multerErrorMessage(error) {
  if (error && error.code === 'LIMIT_FILE_SIZE') {
    return '单个文件不能超过 50 MB';
  }
  if (error && error.code === 'LIMIT_FILE_COUNT') {
    return '一次最多上传 100 个文件';
  }
  if (error && error.code === 'LIMIT_UNEXPECTED_FILE') {
    return '文件字段名必须为 files';
  }
  return (error && error.message) || '上传失败';
}

function receiveFiles(req, res, next) {
  upload.array('files', MAX_FILES)(req, res, (error) => {
    if (error) {
      return res.status(400).json({ ok: false, error: multerErrorMessage(error) });
    }
    next();
  });
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: SERVICE_NAME, m0: true });
});

app.post('/api/parse-pages', receiveFiles, async (req, res) => {
  const files = req.files || [];
  if (files.length === 0) {
    return res.status(400).json({
      ok: false,
      error: '没有收到文件（multipart 字段名应为 files）'
    });
  }

  try {
    const results = [];
    for (const file of files) {
      const parsed = await parsePdfBuffer(file.buffer);
      results.push({
        name: decodeName(file.originalname),
        size: file.size,
        pages: parsed.pages,
        textLength: parsed.textLength,
        isScanned: parsed.isScanned,
        isEncrypted: parsed.isEncrypted,
        error: parsed.error
      });
    }
    return res.json({ ok: true, files: results });
  } catch (error) {
    console.error('[parse-pages]', error);
    return res.status(500).json({
      ok: false,
      error: `PDF 解析过程异常：${(error && error.message) || String(error)}`
    });
  }
});

app.get('/', (req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>选题工作台 MVP · M0</title>
  <style>
    body { margin: 0; background: #f7f4ed; color: #1e2a36;
      font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; line-height: 1.7; }
    main { max-width: 760px; margin: 64px auto; padding: 0 24px; }
    .card { background: #fffdf8; border: 1px solid #ddd6c8; border-radius: 14px; padding: 28px 32px;
      box-shadow: 0 10px 30px rgba(31, 58, 95, .08); }
    h1 { color: #1f3a5f; font-size: 26px; margin: 0 0 6px; }
    h2 { color: #1f3a5f; font-size: 16px; margin: 24px 0 8px; }
    .tag { display: inline-block; background: #e3f0ef; color: #2a7f7f; border-radius: 999px;
      padding: 2px 10px; font-size: 12px; font-weight: 700; }
    code { background: #f2eee5; border-radius: 5px; padding: 2px 6px; }
    .muted { color: #6b7785; font-size: 13px; }
  </style>
</head>
<body>
  <main>
    <div class="card">
      <span class="tag">M0 · 基础设施阶段</span>
      <h1>选题工作台 MVP 已启动</h1>
      <p>当前服务运行在 <code>http://localhost:${PORT}</code>，仅提供 M0 基础设施，不是完整工作台。</p>

      <h2>本阶段已具备</h2>
      <ul>
        <li>本地数据库初始化（优先 <code>node:sqlite</code>，不支持时回退 JSON）</li>
        <li>真实 PDF 页级解析：<code>POST /api/parse-pages</code>（字段 <code>files</code>，最多 100 个，单文件 ≤50 MB）</li>
        <li>服务健康检查：<code>GET /api/health</code></li>
        <li>OpenAI 兼容客户端骨架（M0 不调用 LLM）</li>
      </ul>

      <h2>尚未实现</h2>
      <p class="muted">LLM 结构化抽取、缺口与证据、选题、可行性评估、报告导出、激活码业务与完整六步界面将在后续里程碑接入。M1 前需在 06-mvp/.env 配置 LLM Base URL、API Key 与模型名。</p>

      <p class="muted">05 原型的完整 UI 仍运行在 3000 端口；本服务使用 3001，互不覆盖。</p>
    </div>
  </main>
</body>
</html>`);
});

function startServer(options = {}) {
  const db = initDb(options.db || {});
  const port = Number.isInteger(options.port) ? options.port : PORT;
  const server = app.listen(port, () => {
    const address = server.address();
    const actualPort = address && typeof address === 'object' ? address.port : port;
    console.log(`06-MVP 服务已启动：http://localhost:${actualPort}`);
    console.log(`数据库：${db.backend} · ${db.path}`);
    if (!llm.isConfigured()) {
      console.log('LLM：未配置（M0 不调用；M1 前请填写 06-mvp/.env）');
    } else {
      console.log('LLM：配置已读取（M0 不调用）');
    }
  });
  return { server, db, port };
}

if (require.main === module) {
  try {
    startServer();
  } catch (error) {
    console.error(`M0 启动失败：${(error && error.message) || String(error)}`);
    process.exitCode = 1;
  }
}

module.exports = {
  app,
  startServer,
  PORT,
  MAX_FILES,
  MAX_FILE_SIZE
};
