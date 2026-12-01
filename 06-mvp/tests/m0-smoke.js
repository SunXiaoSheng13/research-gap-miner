'use strict';

/**
 * M0 technical smoke script (not an acceptance test).
 * 1. Initialize local persistence and verify required tables/collections.
 * 2. Parse one known local PDF and verify page-level text.
 *
 * The PDF remains outside the project and is never copied.
 */

const fs = require('fs');
const path = require('path');
const { initDb, REQUIRED_TABLES } = require('../src/db');
const { parsePdfBuffer } = require('../src/parse');

const KNOWN_PDF = 'C:\\Users\\hegua\\Desktop\\AI就业文献PDF\\B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf';
const EXPECTED_PAGES = 15;
let failures = 0;

function check(label, condition, detail) {
  if (condition) {
    console.log(`[ok] ${label}${detail ? `：${detail}` : ''}`);
  } else {
    failures += 1;
    console.log(`[FAIL] ${label}${detail ? `：${detail}` : ''}`);
  }
}

function skip(label, detail) {
  console.log(`[skip] ${label}${detail ? `：${detail}` : ''}`);
}

async function main() {
  console.log('06-MVP M0 smoke');
  console.log('----------------');

  let db;
  try {
    db = initDb();
    console.log(`[db] backend=${db.backend}`);
    console.log(`[db] path=${db.path}`);
    const ping = db.ping();
    check('数据库 ping', Boolean(ping.ok), ping.error || '');
    check(
      '必需表/集合齐全',
      Array.isArray(ping.missingTables) && ping.missingTables.length === 0,
      ping.missingTables && ping.missingTables.length
        ? `缺少 ${ping.missingTables.join(', ')}`
        : REQUIRED_TABLES.join(', ')
    );
  } catch (error) {
    console.error(`[FAIL] 数据库初始化：${error.message}`);
    process.exitCode = 1;
    return;
  }

  if (!fs.existsSync(KNOWN_PDF)) {
    skip('已知 PDF 页级解析', `文件不存在，未执行：${KNOWN_PDF}`);
    console.log('----------------');
    console.log('SMOKE_SKIPPED_PDF');
    console.log(`数据库检查完成；PDF 检查被跳过。失败项：${failures}`);
    if (db && typeof db.close === 'function') db.close();
    process.exitCode = failures > 0 ? 1 : 0;
    return;
  }

  try {
    const stat = fs.statSync(KNOWN_PDF);
    console.log(`[pdf] path=${KNOWN_PDF}`);
    console.log(`[pdf] size=${stat.size} bytes`);

    const buffer = fs.readFileSync(KNOWN_PDF);
    const result = await parsePdfBuffer(buffer);

    check('PDF 解析无错误', result.error === null, result.error || '');
    check('页数符合预期', result.pages.length === EXPECTED_PAGES, `实际 ${result.pages.length} 页，期望 ${EXPECTED_PAGES} 页`);
    check('保留页级文本字段', result.pages.every((page) => typeof page.text === 'string'));
    check(
      '页号按物理页连续',
      result.pages.length > 0 && result.pages.every((page, index) => page.page === index + 1)
    );

    const fullText = result.pages.map((page) => page.text).join('\n');
    const readableChars = (fullText.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length;
    console.log(`[pdf] textLength=${result.textLength}`);
    console.log(`[pdf] readableChars=${readableChars}`);
    console.log(`[pdf] firstPageSample=${JSON.stringify((result.pages[0] && result.pages[0].sample) || '').slice(0, 260)}`);
    check('文本可读', result.textLength > 1000 && readableChars > 500);
    check('非扫描件', result.isScanned === false && result.isEncrypted === false);
  } catch (error) {
    failures += 1;
    console.log(`[FAIL] PDF 页级解析异常：${error.message}`);
  } finally {
    if (db && typeof db.close === 'function') db.close();
  }

  console.log('----------------');
  console.log(`SMOKE_${failures === 0 ? 'DONE' : 'FAILED'}`);
  console.log(`失败项：${failures}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(`[FAIL] smoke 脚本异常：${error.stack || error.message}`);
  process.exitCode = 1;
});
