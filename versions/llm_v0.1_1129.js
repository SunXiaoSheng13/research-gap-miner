'use strict';

/**
 * M0 OpenAI-compatible LLM client scaffold.
 *
 * M0 does not call the network. chatJson() only validates that configuration
 * exists and then reports that real JSON-completion support belongs to M1.
 * This keeps the module importable and testable without an API key.
 */

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');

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
 * common dotenv behavior. Missing .env is allowed in M0.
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

/**
 * M1 skeleton. In M0 this never performs a network request.
 *
 * @param {{system:string,user:string,schemaHint?:string|object}} params
 * @returns {Promise<never>}
 */
async function chatJson({ system, user, schemaHint } = {}) {
  // Parameters are intentionally accepted now to freeze the M1 call shape.
  void system;
  void user;
  void schemaHint;

  const config = getConfig();
  if (!config.configured) {
    const missing = [];
    if (!isFilledValue(config.baseUrl)) missing.push('LLM_BASE_URL');
    if (!isFilledValue(config.apiKey)) missing.push('LLM_API_KEY');
    if (!isFilledValue(config.model)) missing.push('LLM_MODEL');
    const error = new Error(
      `LLM 未配置：请在 06-mvp/.env 中设置 ${missing.join('、')}。M0 不会发起网络请求。`
    );
    error.code = 'LLM_NOT_CONFIGURED';
    error.missing = missing;
    throw error;
  }

  const error = new Error(
    'M0 仅提供 OpenAI 兼容客户端骨架，chatJson 尚未实现网络请求；真实调用在 M1 接入。'
  );
  error.code = 'LLM_NOT_IMPLEMENTED';
  throw error;
}

module.exports = {
  ENV_PATH,
  isConfigured,
  getConfig,
  chatJson
};
