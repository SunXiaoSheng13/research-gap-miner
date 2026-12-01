'use strict';

/**
 * OpenAI-compatible JSON chat client.
 *
 * Contract:
 * - POST {baseUrl}/chat/completions
 * - model comes from .env (LLM_MODEL)
 * - temperature 0.2, max_tokens 16000 by default
 * - 120 s timeout, up to 2 retries for network/429/5xx
 * - empty content retries once at max_tokens 16000 (reasoning models)
 * - strips ```json fences and returns JSON.parse output
 *
 * The API key is never logged or returned. Errors are sanitised and contain
 * only a code, status and a short provider message when available.
 */

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');
const DEFAULT_TIMEOUT_MS = 120000;
const DEFAULT_MAX_TOKENS = 16000;
const EMPTY_CONTENT_RETRY_TOKENS = 16000;
const DEFAULT_RETRIES = 2;

class LlmError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'LlmError';
    this.code = options.code || 'LLM_ERROR';
    this.status = options.status || null;
    this.retryable = Boolean(options.retryable);
    this.finishReason = options.finishReason || null;
  }
}

function stripQuotes(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Minimal .env reader. Existing process environment values win, matching
 * common dotenv behavior. Missing .env is allowed.
 */
function loadEnvFile() {
  let content;
  try {
    content = fs.readFileSync(ENV_PATH, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`[llm] 无法读取 .env：${error.message}`);
    }
    return;
  }

  content = content.replace(/^﻿/, '');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator <= 0) continue;

    const key = line.slice(0, separator).trim().replace(/^export\s+/, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (Object.prototype.hasOwnProperty.call(process.env, key)) continue;

    process.env[key] = stripQuotes(line.slice(separator + 1).trim());
  }
}

loadEnvFile();

function readConfig() {
  return {
    baseUrl: String(process.env.LLM_BASE_URL || '').trim(),
    apiKey: String(process.env.LLM_API_KEY || '').trim(),
    model: String(process.env.LLM_MODEL || '').trim()
  };
}

function isFilledValue(value) {
  return Boolean(value) && !/[<>]/.test(value);
}

/**
 * @returns {{baseUrl:string,apiKey:string,model:string,configured:boolean}}
 */
function getConfig() {
  const config = readConfig();
  return {
    ...config,
    configured: Boolean(
      isFilledValue(config.baseUrl) &&
      isFilledValue(config.apiKey) &&
      isFilledValue(config.model)
    )
  };
}

function isConfigured() {
  return getConfig().configured;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redactText(value, apiKey) {
  let text = String(value || '');
  if (apiKey) text = text.split(apiKey).join('[REDACTED]');
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(api[_-]?key\s*[=:]\s*)[^\s&,;]+/gi, '$1[REDACTED]');
}

function shortText(value, maxLength = 300) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function providerMessage(payload, apiKey) {
  if (!payload || typeof payload !== 'object') return '';
  const error = payload.error;
  let message = '';
  if (typeof error === 'string') message = error;
  else if (error && typeof error === 'object') message = error.message || error.code || '';
  if (!message && typeof payload.message === 'string') message = payload.message;
  return shortText(redactText(message, apiKey), 240);
}

function errorForStatus(status, detail) {
  const suffix = detail ? `：${detail}` : '';
  if (status === 401 || status === 403) {
    return new LlmError(`LLM 鉴权失败（HTTP ${status}）。请检查 .env 中 Key 的权限。${suffix}`, {
      code: 'LLM_AUTH',
      status,
      retryable: false
    });
  }
  if (status === 402) {
    return new LlmError(`LLM 额度不足（HTTP 402）。请检查账户余额或用量上限。${suffix}`, {
      code: 'LLM_QUOTA',
      status,
      retryable: false
    });
  }
  if (status === 404) {
    return new LlmError(`LLM 接口不存在（HTTP 404）。请检查 LLM_BASE_URL 是否为正确的 OpenAI 兼容地址。${suffix}`, {
      code: 'LLM_ENDPOINT',
      status,
      retryable: false
    });
  }
  if (status === 429) {
    return new LlmError(`LLM 限流（HTTP 429），自动重试后仍失败，请稍后重试。${suffix}`, {
      code: 'LLM_RATE_LIMIT',
      status,
      retryable: true
    });
  }
  if (status >= 500) {
    return new LlmError(`LLM 服务暂时不可用（HTTP ${status}）。${suffix}`, {
      code: 'LLM_SERVER',
      status,
      retryable: true
    });
  }
  return new LlmError(`LLM 请求失败（HTTP ${status}）。${suffix}`, {
    code: 'LLM_REQUEST',
    status,
    retryable: status === 408
  });
}

function extractContent(payload) {
  const choices = payload && Array.isArray(payload.choices) ? payload.choices : [];
  const choice = choices[0];
  if (!choice || typeof choice !== 'object') {
    return { content: '', finishReason: null };
  }
  let content = '';
  if (choice.message && typeof choice.message === 'object') {
    const raw = choice.message.content;
    if (typeof raw === 'string') content = raw;
    else if (Array.isArray(raw)) {
      content = raw
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && typeof part.text === 'string') return part.text;
          return '';
        })
        .join('');
    }
  }
  if (!content && typeof choice.text === 'string') content = choice.text;
  return {
    content,
    finishReason: choice.finish_reason || null
  };
}

function normalizeBaseUrl(baseUrl) {
  const value = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(value)) return value;
  return `${value}/chat/completions`;
}

async function requestOnce(config, messages, options, maxTokens) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  let response;
  let raw = '';

  try {
    response = await fetch(normalizeBaseUrl(config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.2,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: controller.signal
    });
    raw = await response.text();
  } catch (error) {
    if (error && (error.name === 'AbortError' || controller.signal.aborted)) {
      throw new LlmError(`LLM 请求超时（${Math.round(options.timeoutMs / 1000)} 秒）。`, {
        code: 'LLM_TIMEOUT',
        retryable: true
      });
    }
    throw new LlmError('无法连接 LLM 服务，请检查网络、Base URL 与代理设置。', {
      code: 'LLM_NETWORK',
      retryable: true
    });
  } finally {
    clearTimeout(timer);
  }

  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch (_) {
      if (!response.ok) {
        const detail = shortText(redactText(raw, config.apiKey), 240);
        throw errorForStatus(response.status, detail);
      }
      throw new LlmError('LLM 返回了无法解析的 HTTP 响应体。', {
        code: 'LLM_BAD_RESPONSE',
        status: response.status,
        retryable: true
      });
    }
  }

  if (!response.ok) {
    throw errorForStatus(
      response.status,
      providerMessage(payload, config.apiKey)
    );
  }

  if (!payload || typeof payload !== 'object') {
    throw new LlmError('LLM 返回体为空或格式异常。', {
      code: 'LLM_BAD_RESPONSE',
      status: response.status,
      retryable: true
    });
  }

  return extractContent(payload);
}

async function callWithRetries(config, messages, options, maxTokens) {
  let lastError = null;
  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    try {
      return await requestOnce(config, messages, options, maxTokens);
    } catch (error) {
      const llmError = error instanceof LlmError
        ? error
        : new LlmError('LLM 请求发生未知错误。', { code: 'LLM_ERROR', retryable: false });
      lastError = llmError;
      if (!llmError.retryable || attempt >= options.retries) throw llmError;

      const delayMs = 1000 * (2 ** attempt);
      console.warn(`[llm] ${llmError.code}，${delayMs}ms 后重试（${attempt + 1}/${options.retries}）`);
      await sleep(delayMs);
    }
  }
  throw lastError || new LlmError('LLM 请求失败。', { code: 'LLM_ERROR' });
}

function cleanFencedJson(text) {
  let value = String(text || '').replace(/^﻿/, '').trim();
  if (!value) return '';

  const fence = value.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) value = fence[1].trim();
  return value;
}

/**
 * Parse model content that should contain JSON. Accepts a bare object/array,
 * a ```json fenced block, or a short prose wrapper around a JSON object.
 *
 * @param {string} content
 * @returns {any}
 */
function parseJsonContent(content) {
  const cleaned = cleanFencedJson(content);
  if (!cleaned) {
    throw new LlmError('LLM 返回空 content。', { code: 'LLM_EMPTY_CONTENT' });
  }

  try {
    return JSON.parse(cleaned);
  } catch (firstError) {
    const objectStart = cleaned.indexOf('{');
    const arrayStart = cleaned.indexOf('[');
    const starts = [objectStart, arrayStart].filter((index) => index >= 0);
    const start = starts.length ? Math.min(...starts) : -1;
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch (_) {
        // Fall through to the clear parse error below.
      }
    }
    const position = firstError && typeof firstError.message === 'string'
      ? firstError.message
      : '无法解析';
    throw new LlmError(`LLM 返回内容不是合法 JSON（${shortText(position, 160)}）。`, {
      code: 'LLM_INVALID_JSON'
    });
  }
}

function createMessages(system, user) {
  return [
    { role: 'system', content: String(system) },
    { role: 'user', content: String(user) }
  ];
}

/**
 * Call the configured model and return parsed JSON.
 *
 * @param {{
 *   system: string,
 *   user: string,
 *   schemaHint?: string|object,
 *   maxTokens?: number,
 *   retries?: number,
 *   timeoutMs?: number
 * }} params
 * @returns {Promise<any>}
 */
async function chatJson({
  system,
  user,
  schemaHint,
  maxTokens = DEFAULT_MAX_TOKENS,
  retries = DEFAULT_RETRIES,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  void schemaHint;

  const config = getConfig();
  if (!config.configured) {
    const missing = [];
    if (!isFilledValue(config.baseUrl)) missing.push('LLM_BASE_URL');
    if (!isFilledValue(config.apiKey)) missing.push('LLM_API_KEY');
    if (!isFilledValue(config.model)) missing.push('LLM_MODEL');
    throw new LlmError(
      `LLM 未配置：请在 06-mvp/.env 中设置 ${missing.join('、')}。`,
      { code: 'LLM_NOT_CONFIGURED' }
    );
  }
  if (typeof system !== 'string' || !system.trim() || typeof user !== 'string' || !user.trim()) {
    throw new LlmError('chatJson 需要非空的 system 与 user。', { code: 'LLM_BAD_REQUEST' });
  }

  const safeMaxTokens = Number.isFinite(maxTokens) && maxTokens >= 256
    ? Math.trunc(maxTokens)
    : DEFAULT_MAX_TOKENS;
  const safeRetries = Number.isInteger(retries) && retries >= 0 && retries <= 5
    ? retries
    : DEFAULT_RETRIES;
  const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs >= 1000
    ? Math.trunc(timeoutMs)
    : DEFAULT_TIMEOUT_MS;
  const options = { retries: safeRetries, timeoutMs: safeTimeout };
  const messages = createMessages(system, user);

  let usedMaxTokens = safeMaxTokens;
  let result = await callWithRetries(config, messages, options, usedMaxTokens);
  if (!result.content.trim()) {
    usedMaxTokens = Math.max(usedMaxTokens, EMPTY_CONTENT_RETRY_TOKENS);
    console.warn(`[llm] content 为空，max_tokens=${usedMaxTokens} 重试一次`);
    result = await callWithRetries(config, messages, options, usedMaxTokens);
  }

  if (!result.content.trim()) {
    throw new LlmError(
      `LLM 返回空 content；reasoning tokens 可能耗尽输出额度（已用 max_tokens=${usedMaxTokens} 重试一次仍为空）。`,
      { code: 'LLM_EMPTY_CONTENT', finishReason: result.finishReason }
    );
  }

  try {
    return parseJsonContent(result.content);
  } catch (error) {
    if (error instanceof LlmError && result.finishReason === 'length') {
      throw new LlmError(
        `LLM 输出被 max_tokens 截断，无法解析为 JSON（finish_reason=length）。${error.message}`,
        { code: 'LLM_TRUNCATED', finishReason: result.finishReason }
      );
    }
    throw error;
  }
}

module.exports = {
  ENV_PATH,
  DEFAULT_MAX_TOKENS,
  DEFAULT_TIMEOUT_MS,
  EMPTY_CONTENT_RETRY_TOKENS,
  LlmError,
  isConfigured,
  getConfig,
  parseJsonContent,
  chatJson
};
