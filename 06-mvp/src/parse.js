'use strict';

/**
 * Page-level PDF parsing.
 *
 * The full text of every page is retained (page.text) so later milestones can
 * match evidence quotes and map them to physical page numbers.
 *
 * textLength is the fixed M0-04 definition: sum(page.text.length), with no
 * separators added between pages. It is not the pdf-parse document-level
 * length and must not be used interchangeably with it.
 */

const { PDFParse } = require('pdf-parse');

const NON_WHITESPACE_RE = /\s/g;
const WHITESPACE_RE = /\s+/g;
const CJK_RE = /[㐀-䶿一-鿿豈-﫿]/g;
const LATIN_RE = /[A-Za-z]/g;
const SCANNED_CHARS_PER_PAGE = 50;

function countNonWhitespace(text) {
  return String(text || '').replace(NON_WHITESPACE_RE, '').length;
}

function countMatches(text, regex) {
  const matches = String(text || '').match(regex);
  return matches ? matches.length : 0;
}

function compactSample(text, maxLength = 500) {
  return String(text || '').replace(WHITESPACE_RE, ' ').trim().slice(0, maxLength);
}

function isPasswordError(error) {
  const name = error && error.name ? String(error.name) : '';
  const message = error && error.message ? String(error.message) : String(error || '');
  return /PasswordException/i.test(name) || /password|encrypt/i.test(message);
}

function failureResult(error) {
  const encrypted = isPasswordError(error);
  return {
    pages: [],
    pageCount: 0,
    textLength: 0,
    chineseChars: 0,
    latinChars: 0,
    sample: '',
    isScanned: false,
    isEncrypted: encrypted,
    error: encrypted
      ? `PDF 已加密，需要密码才能解析：${(error && error.message) || String(error)}`.slice(0, 500)
      : ((error && error.message) || String(error) || 'PDF 解析失败').slice(0, 500)
  };
}

/**
 * Parse a PDF buffer into page-level text and basic classification.
 *
 * @param {Buffer} buffer PDF bytes.
 * @param {{sampleLength?: number}} [options]
 * @returns {Promise<{
 *   pages: Array<{page:number,text:string,textLength:number,charCount:number,sample:string}>,
 *   pageCount: number,
 *   textLength: number,
 *   chineseChars: number,
 *   latinChars: number,
 *   sample: string,
 *   isScanned: boolean,
 *   isEncrypted: boolean,
 *   error: string|null
 * }>}
 */
async function parsePdfBuffer(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return failureResult(new Error('PDF 数据为空'));
  }

  const sampleLength = Number.isFinite(options.sampleLength)
    ? Math.max(0, Math.min(4000, Math.trunc(options.sampleLength)))
    : 500;

  let parser = null;
  try {
    parser = new PDFParse({ data: buffer, verbosity: 0 });
    const result = await parser.getText();
    const sourcePages = Array.isArray(result && result.pages) ? result.pages : [];

    const pages = sourcePages.map((page, index) => {
      const text = typeof page.text === 'string' ? page.text : '';
      return {
        page: Number.isInteger(page.num) && page.num > 0 ? page.num : index + 1,
        text,
        textLength: text.length,
        charCount: countNonWhitespace(text),
        sample: compactSample(text, sampleLength)
      };
    });

    if (pages.length === 0) {
      return failureResult(new Error('PDF 未包含可解析页面'));
    }

    const fullText = pages.map((page) => page.text).join('\n\n');
    const totalNonWhitespace = pages.reduce((sum, page) => sum + page.charCount, 0);
    const isScanned = totalNonWhitespace < pages.length * SCANNED_CHARS_PER_PAGE;

    return {
      pages,
      pageCount: pages.length,
      textLength: pages.reduce((sum, page) => sum + page.text.length, 0),
      chineseChars: countMatches(fullText, CJK_RE),
      latinChars: countMatches(fullText, LATIN_RE),
      sample: compactSample(fullText, sampleLength),
      isScanned,
      isEncrypted: false,
      error: null
    };
  } catch (error) {
    return failureResult(error);
  } finally {
    if (parser && typeof parser.destroy === 'function') {
      try { await parser.destroy(); } catch (_) { /* ignore cleanup errors */ }
    }
  }
}

module.exports = {
  parsePdfBuffer,
  SCANNED_CHARS_PER_PAGE
};
