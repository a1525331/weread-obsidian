import { createRequire } from 'node:module';
import { createGatewayFetch } from './gateway-fetch.js';

const DEFAULT_GATEWAY = 'https://i.weread.qq.com/api/agent/gateway';
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const CONTEXT_APIS = new Set(['/store/search', '/book/recommend', '/book/similar']);
const require = createRequire(import.meta.url);
const PACKAGE_VERSION = require('../package.json').version;

export class GatewayError extends Error {
  constructor(message, { code = 'gateway', status = 0, retryable = false } = {}) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function responseDetail(response) {
  try {
    const text = await response.text();
    return text.slice(0, 800);
  } catch {
    return '';
  }
}

export class WeReadGateway {
  constructor({
    apiKey,
    skillVersion = '1.0.7',
    timeoutMs = 30000,
    retries = 3,
    fetchImpl = createGatewayFetch(),
    gatewayUrl = DEFAULT_GATEWAY,
    onUpgrade = null,
    fallback = null,
  }) {
    if (typeof fetchImpl !== 'function') throw new Error('当前 Node.js 环境没有 fetch。');
    this.apiKey = String(apiKey || '').trim();
    this.skillVersion = skillVersion;
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.fetchImpl = fetchImpl;
    this.gatewayUrl = gatewayUrl;
    this.onUpgrade = onUpgrade;
    this.fallback = fallback;
    this.fallbackUsed = false;
    this.upgradeInfo = null;
  }

  async call(payload, { context = '', timeoutMs, retries } = {}) {
    if (!this.apiKey.startsWith('wrk-')) {
      throw new GatewayError('请先配置有效的微信读书 API Key。', { code: 'auth', status: 401 });
    }
    const body = { ...payload, skill_version: this.skillVersion };
    if (CONTEXT_APIS.has(body.api_name)) {
      const cleanContext = String(context || '').trim();
      if (!cleanContext) {
        throw new GatewayError(`${body.api_name} 需要 context 参数。`, { code: 'context' });
      }
      body.context = cleanContext.replace(/wrk-\S+/gi, '[已移除凭据]').slice(0, 1200);
    }

    const maxRetries = Number.isInteger(retries) && retries >= 0 ? retries : this.retries;
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.request(body, attempt, timeoutMs, maxRetries);
      } catch (error) {
        lastError = error;
        if (error?.status === 403 && this.fallback) {
          const supported = typeof this.fallback.supports === 'function' ? this.fallback.supports(body.api_name) : true;
          if (!supported) {
            throw new GatewayError(`${error.message}（${body.api_name} 没有登录态通道，沿用上次数据）`, {
              code: 'fallback-unsupported',
              status: error.status,
            });
          }
          try {
            const value = await this.fallback.call(body);
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              this.fallbackUsed = true;
              return value;
            }
          } catch { /* 保留原始网关错误 */ }
        }
        if (!(error instanceof GatewayError) || !error.retryable || attempt >= maxRetries) {
          throw error;
        }
        await wait(Math.min(1200 * (2 ** attempt), 6000));
      }
    }
    throw lastError;
  }

  async request(body, attempt, timeoutMs, maxRetries = this.retries) {
    let response;
    try {
      response = await this.fetchImpl(this.gatewayUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
          'user-agent': `weread-obsidian/${PACKAGE_VERSION}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs || this.timeoutMs),
      });
    } catch (error) {
      throw new GatewayError(`网络请求失败：${error?.message || String(error)}`, {
        code: 'network',
        retryable: true,
      });
    }

    if (!response.ok) {
      const detail = await responseDetail(response);
      const hint = response.status === 403
        ? '（API Key 可能已失效或被微信读书风控；已登录过阅读窗口时会自动改用本机登录态通道，否则请重新生成 Key 或重新登录阅读窗口后再试）'
        : '';
      throw new GatewayError(`微信读书网关返回 HTTP ${response.status}${hint}${detail ? `：${detail}` : ''}`, {
        code: response.status === 401 || response.status === 403 ? 'auth' : 'http',
        status: response.status,
        retryable: RETRY_STATUS.has(response.status),
      });
    }

    let result;
    try {
      result = await response.json();
    } catch (error) {
      throw new GatewayError(`网关返回了无效 JSON：${error?.message || String(error)}`, {
        code: 'json',
        retryable: attempt < maxRetries,
      });
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new GatewayError('网关返回结构不正确。', { code: 'json' });
    }

    // 1.0.7：upgrade_info 是非阻塞通知，业务数据必须先正常使用。
    if (result.upgrade_info) {
      this.upgradeInfo = result.upgrade_info;
      try { this.onUpgrade?.(result.upgrade_info); } catch { /* 通知不影响业务 */ }
    }
    if (result.errcode !== undefined && result.errcode !== null && result.errcode !== 0) {
      throw new GatewayError(result.errmsg || `微信读书接口错误：${result.errcode}`, {
        code: 'business',
        status: 200,
      });
    }
    return result;
  }
}

export function noteTotal(item = {}) {
  return Number(item.reviewCount || 0) + Number(item.noteCount || 0) + Number(item.bookmarkCount || 0);
}

export function duration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours ? `${hours}小时${minutes}分钟` : `${minutes}分钟`;
}

export function localDate(timestamp) {
  const value = Number(timestamp);
  if (!value) return '';
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
