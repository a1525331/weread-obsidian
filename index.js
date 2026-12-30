import os from 'node:os';
import path from 'node:path';
import { WeReadGateway } from './lib/gateway.js';
import { PluginStore } from './lib/store.js';
import { SyncManager } from './lib/sync.js';
import { exportToObsidian } from './lib/exporter.js';

export const name = 'weread-obsidian';
export const inject = ['webServer', 'credentials'];

const PREFIX = '/api/weread-obsidian';
const KEY_ID = 'weread-obsidian/api-key';
const MAX_BODY = 64 * 1024;

function resolveDataDir(config) {
  if (config.dataDir) return path.resolve(config.dataDir);
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'storages', 'weread-obsidian');
}

function errorText(error) {
  return error?.message || String(error);
}

function maskKey(key) {
  if (!key) return '';
  return key.length > 12 ? `wrk-••••${key.slice(-4)}` : 'wrk-••••';
}

function absolutePath(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!path.isAbsolute(text) && !path.win32.isAbsolute(text) && !path.posix.isAbsolute(text)) {
    throw new Error('Obsidian 目录必须是绝对路径；留空则只保存本地快照。');
  }
  return text;
}

export function isLoopbackHostHeader(value) {
  if (!value) return false;
  let host = String(value).trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end < 0) return false;
    host = host.slice(1, end);
  } else {
    const parts = host.split(':');
    if (parts.length > 2) return false;
    host = parts[0];
  }
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0:0:0:0:0:0:0:1';
}

function validRequestOrigin(req) {
  if (!isLoopbackHostHeader(req.headers?.host)) return false;
  const origin = req.headers?.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    return originHost === String(req.headers.host) && isLoopbackHostHeader(originHost);
  } catch {
    return false;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('请求内容过大。');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('请求必须是有效 JSON。');
  }
}

export function apply(ctx, config = {}) {
  const store = new PluginStore(resolveDataDir(config));
  const ready = store.init();
  let admitFn = null;
  ctx.inject(['connection'], (childCtx) => {
    admitFn = typeof childCtx.connection?.admit === 'function'
      ? childCtx.connection.admit.bind(childCtx.connection)
      : null;
    return () => { admitFn = null; };
  });

  async function readKey() {
    const record = await ctx.credentials.readRecord(KEY_ID);
    return record?.kind === 'api-key' ? String(record.key || '') : '';
  }

  async function createGateway(apiKey = '') {
    const key = apiKey || await readKey();
    return new WeReadGateway({
      apiKey: key,
      skillVersion: config.skillVersion || '1.0.7',
      timeoutMs: Number(config.requestTimeoutMs) || 30000,
    });
  }

  const manager = new SyncManager({
    store,
    getGateway: () => createGateway(),
    fullRefreshDays: Number(config.fullRefreshDays) || 30,
    concurrency: Number(config.concurrency) || 3,
  });

  async function authorize(req, res) {
    if (!validRequestOrigin(req)) {
      sendJson(res, 403, { error: '只允许本机同源请求。' });
      return false;
    }
    if (!admitFn) {
      sendJson(res, 503, { error: 'DSH 调用方认证当前不可用。' });
      return false;
    }
    try {
      const admission = await admitFn(req);
      if (!admission || typeof admission !== 'object' || 'rejection' in admission || admission.peer === undefined) {
        sendJson(res, 401, { error: '需要 DSH 宿主授权。' });
        return false;
      }
      return true;
    } catch {
      sendJson(res, 401, { error: 'DSH 宿主授权失败。' });
      return false;
    }
  }

  async function publicState() {
    await ready;
    const [settings, key] = await Promise.all([store.loadSettings(), readKey()]);
    const snapshot = settings.currentUserVid ? await store.loadSnapshot(settings.currentUserVid) : null;
    return {
      configured: Boolean(key),
      keyPreview: maskKey(key),
      settings: {
        vaultPath: settings.vaultPath,
        fetchBookExtra: settings.fetchBookExtra,
      },
      snapshot,
      status: manager.getStatus(),
      skillVersion: config.skillVersion || '1.0.7',
    };
  }

  const routes = {
    'GET state': async (_req, res) => sendJson(res, 200, await publicState()),

    'POST key': async (req, res) => {
      const body = await readBody(req);
      const key = String(body.key || '').trim();
      if (!/^wrk-\S{8,}$/.test(key)) {
        return sendJson(res, 400, { error: 'API Key 应以 wrk- 开头，且不能包含空白字符。' });
      }
      const gateway = await createGateway(key);
      let profile;
      try {
        profile = await gateway.call({ api_name: '/user' });
      } catch (error) {
        return sendJson(res, error.status === 401 || error.status === 403 ? 401 : 502, {
          error: `API Key 校验失败：${errorText(error)}`,
        });
      }
      await ctx.credentials.modifyRecord(KEY_ID, async () => ({ kind: 'api-key', key }));
      await store.saveSettings({ currentUserVid: String(profile.userVid || '') });
      return sendJson(res, 200, { configured: true, profile: { name: profile.name || '', userVid: profile.userVid } });
    },

    'DELETE key': async (_req, res) => {
      await ctx.credentials.deleteRecord(KEY_ID);
      await store.saveSettings({ currentUserVid: '' });
      return sendJson(res, 200, { configured: false });
    },

    'POST settings': async (req, res) => {
      const body = await readBody(req);
      const vaultPath = absolutePath(body.vaultPath);
      const settings = await store.saveSettings({
        vaultPath,
        fetchBookExtra: Boolean(body.fetchBookExtra),
      });
      return sendJson(res, 200, { settings: { vaultPath: settings.vaultPath, fetchBookExtra: settings.fetchBookExtra } });
    },

    'POST sync': async (req, res) => {
      if (!await readKey()) return sendJson(res, 401, { error: '请先配置 API Key。' });
      const body = await readBody(req);
      try {
        const result = await manager.sync({ full: Boolean(body.full) });
        return sendJson(res, 200, { ok: true, obsidian: result.obsidian, status: manager.getStatus() });
      } catch (error) {
        return sendJson(res, error.code === 'busy' ? 409 : 500, { error: errorText(error), status: manager.getStatus() });
      }
    },

    'POST export': async (_req, res) => {
      const settings = await store.loadSettings();
      if (!settings.vaultPath) return sendJson(res, 400, { error: '请先设置 Obsidian 导出目录。' });
      const snapshot = settings.currentUserVid ? await store.loadSnapshot(settings.currentUserVid) : null;
      if (!snapshot) return sendJson(res, 404, { error: '没有可重新导出的快照，请先同步。' });
      try {
        const result = await exportToObsidian(snapshot, settings.vaultPath);
        return sendJson(res, 200, { ok: true, obsidian: { count: result.written.length, bookCount: result.bookCount, path: settings.vaultPath, hints: result.hints } });
      } catch (error) {
        return sendJson(res, 500, { error: errorText(error) });
      }
    },
  };

  async function handleHttp(req, res) {
    if (!await authorize(req, res)) return;
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const routeName = url.pathname.startsWith(PREFIX)
        ? url.pathname.slice(PREFIX.length).replace(/^\/+/, '')
        : '__outside__';
      const route = routes[`${method} ${routeName}`];
      if (!route) return sendJson(res, 404, { error: '接口不存在。' });
      return await route(req, res);
    } catch (error) {
      return sendJson(res, 400, { error: errorText(error) });
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX,
    handler: handleHttp,
  }));
}
