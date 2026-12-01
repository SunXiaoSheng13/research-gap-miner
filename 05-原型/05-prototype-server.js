const express = require('express');
const multer = require('multer');
const path = require('path');
const { PDFParse } = require('pdf-parse');

const app = express();
const PORT = process.env.PORT || 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 100 }
});

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'pdf-parse', version: '0.3' });
});

function decodeName(name) {
  try {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    return decoded.includes('�') ? name : decoded;
  } catch (e) {
    return name;
  }
}

async function parseOne(file) {
  const parser = new PDFParse({ data: file.buffer });
  try {
    let info = null;
    try { info = await parser.getInfo(); } catch (e) { info = null; }
    const result = await parser.getText();
    const text = (result.text || '').trim();
    const pages = (result.pages && result.pages.length) || (info && info.total) || 0;
    const chineseChars = (text.match(/[一-龥]/g) || []).length;
    const latinChars = (text.match(/[A-Za-z]/g) || []).length;
    const isScanned = text.length === 0 || (pages > 0 && text.length / pages < 20 && text.length < 200);
    return {
      name: decodeName(file.originalname),
      size: file.size,
      pages,
      textLength: text.length,
      chineseChars,
      latinChars,
      isScanned,
      isEncrypted: false,
      error: null,
      sample: text.replace(/\s+/g, ' ').slice(0, 800)
    };
  } catch (e) {
    const msg = (e && e.message) || String(e);
    const encrypted = /password|encrypt/i.test(msg) || (e && e.name === 'PasswordException');
    return {
      name: decodeName(file.originalname),
      size: file.size,
      pages: 0,
      textLength: 0,
      chineseChars: 0,
      latinChars: 0,
      isScanned: false,
      isEncrypted: encrypted,
      error: msg.slice(0, 300),
      sample: ''
    };
  } finally {
    try { if (parser.destroy) await parser.destroy(); } catch (e) {}
  }
}

app.post('/api/parse', (req, res) => {
  upload.array('files', 100)(req, res, async (err) => {
    if (err) {
      let msg = err.message || '上传失败';
      if (err.code === 'LIMIT_FILE_SIZE') msg = '单个文件超过 50 MB';
      if (err.code === 'LIMIT_FILE_COUNT') msg = '一次最多 100 个文件';
      return res.status(400).json({ ok: false, error: msg });
    }
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ ok: false, error: '没有收到文件' });
    const out = [];
    for (const file of files) {
      out.push(await parseOne(file));
    }
    res.json({ ok: true, files: out });
  });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '05-prototype.html'));
});

app.get('/05-prototype.html', (req, res) => {
  res.sendFile(path.join(__dirname, '05-prototype.html'));
});

app.get('/favicon.ico', (req, res) => res.status(204).end());

app.listen(PORT, () => {
  console.log(`选题工作台原型已启动：http://localhost:${PORT}`);
  console.log('自备 PDF 将真实解析；缺口/选题仍为样例数据。');
});
