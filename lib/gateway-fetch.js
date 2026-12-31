import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';

const PROXY_ENV_KEYS = ['https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'http_proxy', 'HTTP_PROXY'];
const DEFAULT_TIMEOUT_MS = 30000;

function parseHttpProxy(raw) {
  if (!raw) return null;
  try {
    const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
    const proxy = new URL(text);
    return proxy.protocol === 'http:' ? proxy : null;
  } catch {
    return null;
  }
}

function noProxyHost(host, noProxy) {
  if (!noProxy) return false;
  for (const raw of noProxy.split(',')) {
    let item = raw.trim().toLowerCase();
    if (!item) continue;
    if (item === '*') return true;
    if (!item.startsWith('[') && item.includes(':')) item = item.split(':')[0];
    const bare = item.startsWith('.') ? item.slice(1) : item;
    if (host === bare || host.endsWith(`.${bare}`)) return true;
  }
  return false;
}

export function proxyForUrl(targetUrl, env = process.env) {
  let target;
  try { target = new URL(String(targetUrl)); } catch { return null; }
  if (target.protocol !== 'https:') return null;
  if (noProxyHost(target.hostname.toLowerCase(), String(env.no_proxy ?? env.NO_PROXY ?? ''))) return null;
  for (const key of PROXY_ENV_KEYS) {
    const proxy = parseHttpProxy(env[key]);
    if (proxy) return proxy;
  }
  return null;
}

// 仅支持 HTTP 代理的 CONNECT 隧道；SOCKS 或失效代理由调用方回退直连。
class TunnelAgent extends https.Agent {
  constructor(proxy, options = {}) {
    super({ keepAlive: false, ...options });
    this.proxy = proxy;
  }

  createConnection(options, callback) {
    let settled = false;
    const finish = (error, socket) => {
      if (settled) return;
      settled = true;
      callback(error, socket);
    };
    const targetHost = options.host;
    const targetPort = Number(options.port) || 443;
    const authority = targetHost.includes(':') ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
    const headers = { host: authority, 'proxy-connection': 'keep-alive' };
    const username = decodeURIComponent(this.proxy.username || '');
    const password = decodeURIComponent(this.proxy.password || '');
    if (username || password) {
      headers['proxy-authorization'] = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    }
    const connect = http.request({
      host: this.proxy.hostname,
      port: Number(this.proxy.port) || 80,
      method: 'CONNECT',
      path: authority,
      headers,
      agent: false,
    });
    connect.setTimeout(this.options.timeout || 15000, () => connect.destroy(new Error('连接代理超时')));
    connect.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        finish(new Error(`代理 CONNECT 失败：HTTP ${response.statusCode}`));
        return;
      }
      const tlsSocket = tls.connect({
        socket,
        servername: options.servername || targetHost,
        ALPNProtocols: ['http/1.1'],
      });
      tlsSocket.once('secureConnect', () => finish(null, tlsSocket));
      tlsSocket.once('error', (error) => finish(error));
    });
    connect.once('error', (error) => finish(error));
    connect.end();
  }
}

function requestOnce(url, { method, headers, body, signal, proxy, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch (error) { reject(error); return; }
    if (target.protocol !== 'https:') { reject(new Error('只支持 HTTPS 网关请求。')); return; }
    if (signal?.aborted) { reject(signal.reason || new Error('请求已取消。')); return; }
    const requestHeaders = { ...headers };
    for (const key of Object.keys(requestHeaders)) {
      if (key.toLowerCase() === 'host' || key.toLowerCase() === 'content-length') delete requestHeaders[key];
    }
    requestHeaders.host = target.host;
    requestHeaders['content-length'] = Buffer.byteLength(body || '');
    if (!Object.keys(requestHeaders).some((key) => key.toLowerCase() === 'accept-encoding')) {
      requestHeaders['accept-encoding'] = 'identity';
    }
    const agent = proxy ? new TunnelAgent(proxy, { timeout: timeoutMs }) : new https.Agent({ keepAlive: false });
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(value);
    };
    const req = https.request({
      protocol: 'https:',
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method,
      headers: requestHeaders,
      agent,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        let buffer = Buffer.concat(chunks);
        const encoding = String(response.headers['content-encoding'] || '').toLowerCase();
        try {
          if (encoding === 'gzip') buffer = zlib.gunzipSync(buffer);
          else if (encoding === 'deflate') buffer = zlib.inflateSync(buffer);
          else if (encoding === 'br') buffer = zlib.brotliDecompressSync(buffer);
        } catch { /* 无法解压时保留原始内容 */ }
        finish(null, { status: response.statusCode || 0, headers: response.headers, text: buffer.toString('utf8') });
      });
      response.on('error', (error) => finish(error));
    });
    const onAbort = () => req.destroy(signal?.reason || new Error('请求已取消。'));
    signal?.addEventListener('abort', onAbort, { once: true });
    if (!signal) timer = setTimeout(() => req.destroy(new Error('请求超时。')), timeoutMs);
    req.on('error', (error) => finish(error));
    if (body) req.write(body);
    req.end();
  });
}

function toResponse(result) {
  const headers = result.headers || {};
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    headers: {
      get(name) {
        const value = headers[String(name).toLowerCase()];
        return Array.isArray(value) ? value.join(', ') : (value ?? null);
      },
    },
    async text() { return result.text; },
    async json() { return JSON.parse(result.text); },
  };
}

export function createGatewayFetch({ env = process.env, request = requestOnce } = {}) {
  return async function gatewayFetch(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const headers = { ...(options.headers || {}) };
    const body = options.body == null ? '' : String(options.body);
    const proxy = proxyForUrl(url, env);
    if (!proxy) return globalThis.fetch(url, options);
    let proxyError = null;
    try {
      return toResponse(await request(url, { method, headers, body, signal: options.signal, proxy }));
    } catch (error) {
      if (options.signal?.aborted) throw error;
      proxyError = error;
    }
    try {
      return toResponse(await request(url, { method, headers, body, signal: options.signal, proxy: null }));
    } catch (error) {
      if (proxyError) {
        throw new Error(`代理请求失败（${proxyError.message}），直连也失败（${error.message}）`);
      }
      throw error;
    }
  };
}
