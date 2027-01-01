import os from 'node:os';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { WeReadGateway } from './lib/gateway.js';
import { createGatewayFetch } from './lib/gateway-fetch.js';
import { createCookieFallback } from './lib/cookie-fallback.js';
import { PluginStore } from './lib/store.js';
import { SyncManager } from './lib/sync.js';
import { exportToObsidian } from './lib/exporter.js';
import { createReaderWindow, isReaderUrl } from './lib/reader.js';
import { createAskQueue } from './lib/ask-queue.js';
import { sessionKeyFor, legacySessionKeysFor, dedicatedSessionKeyFor } from './lib/session-keys.js';
import { createUninstallCleanup, rootStateOf, unloadedAlone } from './lib/uninstall-cleanup.js';

export const name = 'weread-obsidian';
export const inject = ['webServer', 'credentials'];

const PREFIX = '/api/weread-obsidian';
const KEY_ID = 'weread-obsidian/api-key';
const MAX_BODY = 64 * 1024;
const SEARCH_SCOPES = new Set([0, 10, 16, 14, 6, 12, 13, 2, 4]);
const DEFAULT_QUOTE_QUESTION = '请结合上下文解释这段选中内容。';
const MAX_QUESTION = 1000;
const MAX_QUOTE = 2000;
const MAX_CHAPTER = 120;
const MAX_BOOK_TITLE = 180;
const MAX_AUTHOR = 120;

function resolveDataDir(config) {
  if (config.dataDir) return path.resolve(config.dataDir);
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'storages', 'weread-obsidian');
}

function errorText(error) {
  return error?.message || String(error);
}

async function mapLimit(items, limit, worker) {
  const output = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return output;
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
    const rest = host.slice(end + 1);
    if (rest && !/^:\d+$/.test(rest)) return false;
    host = host.slice(1, end);
  } else {
    const parts = host.split(':');
    if (parts.length > 2) return false;
    if (parts.length === 2 && !/^\d+$/.test(parts[1])) return false;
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
  const dataDir = resolveDataDir(config);
  const store = new PluginStore(dataDir);
  const ready = store.init();
  const activeRootState = rootStateOf(ctx);
  // 卸载清理在 dispose 之后才执行，那时 ctx 已失效；先把凭据服务的方法绑好，保证仍能删掉 API Key。
  const credentialsService = ctx.credentials;
  const deleteKeyRecord = typeof credentialsService?.deleteRecord === 'function'
    ? credentialsService.deleteRecord.bind(credentialsService)
    : null;
  // 卸载时删除本机登录态（Chrome profile）、API Key 凭据与保存的设置/快照；DSH 正常退出不触发。
  const uninstallCleanup = createUninstallCleanup({
    dataDir,
    packageName: name,
    confirmMs: Number.isFinite(config.uninstallConfirmMs) ? config.uninstallConfirmMs : undefined,
    pollMs: Number.isFinite(config.uninstallPollMs) ? config.uninstallPollMs : undefined,
    onWipe: async () => {
      try { if (deleteKeyRecord) await deleteKeyRecord(KEY_ID); } catch { /* ignore */ }
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  });
  uninstallCleanup.cancel();
  const gatewayFetch = typeof config.gatewayFetch === 'function' ? config.gatewayFetch : createGatewayFetch();
  let cookieFallback = null;

  async function readKey() {
    const record = await ctx.credentials.readRecord(KEY_ID);
    return record?.kind === 'api-key' ? String(record.key || '') : '';
  }

  async function createGateway(apiKey = '', { fallback = true } = {}) {
    const key = apiKey || await readKey();
    return new WeReadGateway({
      apiKey: key,
      skillVersion: config.skillVersion || '1.0.7',
      timeoutMs: Number(config.requestTimeoutMs) || 30000,
      fetchImpl: gatewayFetch,
      fallback: fallback ? cookieFallback : null,
    });
  }

  const manager = new SyncManager({
    store,
    getGateway: () => createGateway(),
    fullRefreshDays: Number(config.fullRefreshDays) || 30,
    concurrency: Number(config.concurrency) || 3,
  });

  const askQueue = createAskQueue({ leaseMs: 60_000, maxItems: 20 });
  let readerAskSeq = 0;
  const SHELF_CACHE_TTL = 30 * 1000;
  const SEARCH_CACHE_TTL = 5 * 60 * 1000;
  const BOOK_PROGRESS_TTL = 5 * 60 * 1000;
  const BOOK_INFO_TTL = 6 * 60 * 60 * 1000;
  const shelfCache = { data: null, at: 0 };
  const searchCache = new Map();
  const bookProgressCache = new Map();
  const bookInfoCache = new Map();

  function invalidateCaches({ asks = false } = {}) {
    shelfCache.data = null;
    shelfCache.at = 0;
    searchCache.clear();
    bookProgressCache.clear();
    bookInfoCache.clear();
    if (asks) askQueue.clear();
    try { cookieFallback?.clear?.(); } catch { /* ignore */ }
  }

  function bookInfoNeedsFill(info, item = {}) {
    const rating = Number(info?.newRating) > 0 ? Number(info.newRating) : Number(item?.newRating);
    return !info?.intro || !info?.publisher || !info?.category || !(rating > 0)
      || (!info?.readerLink && !info?.deepLink);
  }

  async function enrichSearchResults(gateway, results) {
    if (!Array.isArray(results) || !results.length) return [];
    const ids = [];
    const seen = new Set();
    for (const group of results) {
      for (const item of group?.books || []) {
        const info = item?.bookInfo && typeof item.bookInfo === 'object' ? item.bookInfo : {};
        const bookId = String(info.bookId || item?.bookId || '');
        if (!bookId || seen.has(bookId) || !bookInfoNeedsFill(info, item)) continue;
        seen.add(bookId);
        ids.push(bookId);
      }
    }
    const infos = new Map();
    await mapLimit(ids, 6, async (bookId) => {
      const cached = bookInfoCache.get(bookId);
      if (cached && Date.now() - cached.at < BOOK_INFO_TTL) {
        infos.set(bookId, cached.value);
        return;
      }
      try {
        const value = await gateway.call({ api_name: '/book/info', bookId }, { timeoutMs: 8000, retries: 0 });
        if (value && typeof value === 'object') {
          infos.set(bookId, value);
          bookInfoCache.set(bookId, { at: Date.now(), value });
          if (bookInfoCache.size > 800) bookInfoCache.delete(bookInfoCache.keys().next().value);
        }
      } catch { /* 补全失败时保留搜索结果原有字段 */ }
    });
    if (!infos.size) return results;
    return results.map((group) => ({
      ...group,
      books: (Array.isArray(group?.books) ? group.books : []).map((item) => {
        const info = item?.bookInfo && typeof item.bookInfo === 'object' ? item.bookInfo : {};
        const bookId = String(info.bookId || item?.bookId || '');
        const extra = infos.get(bookId);
        if (!extra) return item;
        const merged = { ...info };
        for (const key of [
          'title', 'author', 'cover', 'intro', 'publisher', 'publishTime', 'isbn', 'category',
          'translator', 'wordCount', 'newRating', 'newRatingCount', 'newRatingDetail', 'readerLink', 'deepLink',
        ]) {
          if (merged[key] === undefined || merged[key] === null || merged[key] === '') {
            if (extra[key] !== undefined && extra[key] !== null && extra[key] !== '') merged[key] = extra[key];
          }
        }
        if (!(Number(merged.newRating) > 0)) {
          const rating = [extra.newRating, item?.newRating, info.newRating].find((value) => Number(value) > 0);
          if (rating !== undefined) merged.newRating = rating;
        }
        return { ...item, bookInfo: merged };
      }),
    }));
  }

  function workspacePathFor(settings) {
    const base = settings.vaultPath || resolveDataDir(config);
    return path.join(base, '微信阅读');
  }

  function buildAskMessage({ question, quote, book, chapter, askKind }) {
    const title = String(book?.title || '').trim().slice(0, 200);
    const author = String(book?.author || '').trim().slice(0, 120);
    const chapterText = String(chapter || '').trim().slice(0, 120);
    const lines = [askKind === 'ai-book' ? '[微信读书·问 AI问书]' : '[微信读书·问 DSH]'];
    if (title) lines.push(`书籍：《${title}》${author ? ` - ${author}` : ''}`);
    if (chapterText) lines.push(`章节：${chapterText}`);
    if (quote) lines.push(`选中内容：「${quote}」`);
    if (question) lines.push(`用户问题：${question}`);
    lines.push('说明：本次只围绕这本书的当前内容进行回答；如有需要，可按需扩展提问。');
    return lines.join('\n');
  }

  async function prepareAsk({ question, quote, book, chapter, askKind }) {
    const cleanQuestion = String(question || '').trim().slice(0, MAX_QUESTION);
    const cleanQuote = String(quote || '').trim().slice(0, MAX_QUOTE);
    const cleanChapter = String(chapter || '').trim().slice(0, MAX_CHAPTER);
    const cleanBook = {
      bookId: String(book?.bookId || '').trim().slice(0, 80),
      title: String(book?.title || '').trim().slice(0, MAX_BOOK_TITLE),
      author: String(book?.author || '').trim().slice(0, MAX_AUTHOR),
    };
    if (!cleanBook.title) throw new Error('未识别到书名，无法准备提问。');
    if (!cleanQuestion && !cleanQuote) throw new Error('请输入要问 DSH 的问题。');
    const resolvedQuestion = cleanQuestion || DEFAULT_QUOTE_QUESTION;
    const prompt = buildAskMessage({ question: resolvedQuestion, quote: cleanQuote, book: cleanBook, chapter: cleanChapter, askKind });
    const settings = await store.loadSettings();
    const workspacePath = workspacePathFor(settings);
    const bookKey = sessionKeyFor(cleanBook, settings.currentUserVid);
    try { mkdirSync(workspacePath, { recursive: true }); } catch { /* client will surface failure */ }
    let existingSessionId = '';
    if (bookKey) {
      try {
        const sessions = await store.loadBookSessions();
        let entry = sessions[bookKey];
        if (!entry) {
          const legacyKeys = legacySessionKeysFor(cleanBook);
          const legacyKey = legacyKeys.find((key) => sessions[key]?.sessionId);
          if (legacyKey) {
            entry = sessions[legacyKey];
            try {
              await store.saveBookSession(bookKey, entry.sessionId, entry.workspacePath);
              // 旧键没有账号隔离，迁移到 v2 键后删除，避免后续账号继续命中。
              await store.deleteBookSessions(legacyKeys);
            } catch { /* 迁移失败时保留旧映射 */ }
          }
        }
        existingSessionId = entry?.sessionId || '';
      } catch { existingSessionId = ''; }
    }
    return {
      prompt,
      workspacePath,
      bookKey,
      book: cleanBook,
      chapter: cleanChapter,
      askKind: askKind === 'ai-book' ? 'ai-book' : 'selection',
      existingSessionId,
      createdAt: Date.now(),
    };
  }

  async function enqueueReaderAsk(item) {
    const id = `reader-${Date.now()}-${++readerAskSeq}`;
    const book = {
      bookId: String(item?.bookId || '').trim().slice(0, 80),
      title: String(item?.book || '').trim().slice(0, 180),
      author: String(item?.author || '').trim().slice(0, 120),
    };
    try {
      const prepared = await prepareAsk({
        question: item?.q || '',
        quote: item?.sel || '',
        book,
        chapter: item?.chapter || '',
        askKind: item?.kind,
      });
      askQueue.add({ id, ...prepared });
    } catch (error) {
      await reader.feedback({
        id,
        ok: false,
        msg: `提问准备失败：${errorText(error)}`,
      }).catch(() => {});
      return;
    }
  }

  const reader = createReaderWindow({
    dataDir,
    chromeCandidates: Array.isArray(config.chromeCandidates) ? config.chromeCandidates : undefined,
    onAsk: enqueueReaderAsk,
  });
  cookieFallback = config.cookieFallback === false ? null : createCookieFallback({
    getSession: typeof config.getSessionCookies === 'function' ? config.getSessionCookies : () => reader.getSessionCookies(),
    fetchImpl: gatewayFetch,
  });

  function gatewayFailure(res, error) {
    const status = error?.status === 401 || error?.status === 403 ? 401 : 502;
    return sendJson(res, status, { error: errorText(error) });
  }

  async function requireGateway(res, options = {}) {
    const key = await readKey();
    if (!key) {
      sendJson(res, 401, { error: '请先配置 API Key。' });
      return null;
    }
    const gateway = await createGateway(key);
    if (options.timeoutMs) gateway.timeoutMs = options.timeoutMs;
    return gateway;
  }

  function authorize(req, res, peer) {
    if (!validRequestOrigin(req)) {
      sendJson(res, 403, { error: '只允许本机同源请求。' });
      return false;
    }
    // webServer 路由以 auth: 'required' 完成凭据校验，并把准入 Peer 作为第三个参数传入。
    if (!peer || !peer.principal) {
      sendJson(res, 401, { error: '需要 DSH 宿主授权。' });
      return false;
    }
    if (peer.principal.kind !== 'owner') {
      sendJson(res, 403, { error: '只允许本机所有者使用。' });
      return false;
    }
    return true;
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
        theme: settings.theme,
      },
      snapshot,
      status: manager.getStatus(),
      skillVersion: config.skillVersion || '1.0.7',
    };
  }

  const routes = {
    'GET state': async (_req, res) => sendJson(res, 200, await publicState()),

    // 轻量进度接口：同步过程中轮询只取状态，避免反复读取整份快照与重渲染面板
    'GET progress': async (_req, res) => {
      const key = await readKey();
      return sendJson(res, 200, { configured: Boolean(key), status: manager.getStatus() });
    },

    'POST key': async (req, res) => {
      const body = await readBody(req);
      const key = String(body.key || '').trim();
      if (!/^wrk-\S{8,}$/.test(key)) {
        return sendJson(res, 400, { error: 'API Key 应以 wrk- 开头，且不能包含空白字符。' });
      }
      // 校验 Key 时不能走本机 Cookie 回退，否则无效 Key 会被阅读窗口登录态“校验通过”。
      const gateway = await createGateway(key, { fallback: false });
      let profile;
      let warning = '';
      try {
        profile = await gateway.call({ api_name: '/user' });
      } catch (error) {
        if (error?.status !== 403) {
          return sendJson(res, error?.status === 401 ? 401 : 502, {
            error: `API Key 校验失败：${errorText(error)}`,
          });
        }
        // 403 是网关拒绝（Key 被风控或停用），不是无效 Key（无效 Key 返回 401 鉴权失败）。
        // 仍保存 Key，同步时会自动走本机阅读登录态通道；账号信息尽量从登录态取。
        let cookieProfile = null;
        try { cookieProfile = await cookieFallback?.call?.({ api_name: '/user' }); } catch { /* ignore */ }
        profile = cookieProfile && typeof cookieProfile === 'object' ? cookieProfile : {};
        warning = '微信读书网关返回 403（Key 可能被风控或停用）：已保存 Key，同步时会自动改用本机阅读登录态通道。';
      }
      await ctx.credentials.modifyRecord(KEY_ID, async () => ({ kind: 'api-key', key }));
      const profileVid = String(profile?.userVid || '');
      if (profileVid) await store.saveSettings({ currentUserVid: profileVid });
      invalidateCaches({ asks: true });
      return sendJson(res, 200, {
        configured: true,
        profile: { name: profile?.name || '', userVid: profileVid },
        ...(warning ? { warning } : {}),
      });
    },

    'DELETE key': async (_req, res) => {
      await ctx.credentials.deleteRecord(KEY_ID);
      await store.saveSettings({ currentUserVid: '' });
      invalidateCaches({ asks: true });
      return sendJson(res, 200, { configured: false });
    },

    'POST settings': async (req, res) => {
      const body = await readBody(req);
      const patch = {};
      if (body.vaultPath !== undefined) patch.vaultPath = absolutePath(body.vaultPath);
      if (body.fetchBookExtra !== undefined) patch.fetchBookExtra = Boolean(body.fetchBookExtra);
      if (body.theme !== undefined) patch.theme = body.theme === 'cards' ? 'cards' : 'native';
      const settings = await store.saveSettings(patch);
      if (patch.theme !== undefined) await reader.setTheme(settings.theme).catch(() => {});
      return sendJson(res, 200, {
        settings: {
          vaultPath: settings.vaultPath,
          fetchBookExtra: settings.fetchBookExtra,
          theme: settings.theme,
        },
      });
    },

    'GET shelf': async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const forceRefresh = url.searchParams.get('refresh') === '1';
      if (forceRefresh) bookProgressCache.clear();
      if (!forceRefresh && shelfCache.data && Date.now() - shelfCache.at < SHELF_CACHE_TTL) {
        return sendJson(res, 200, { ...shelfCache.data, cached: true });
      }
      const gateway = await requireGateway(res);
      if (!gateway) return;
      try {
        const data = await gateway.call({ api_name: '/shelf/sync' });
        const books = Array.isArray(data.books) ? data.books : [];
        const albums = Array.isArray(data.albums) ? data.albums : [];
        const mp = data.mp && typeof data.mp === 'object' ? data.mp : null;
        const shelfPayload = {
          books,
          albums,
          mp,
          archive: Array.isArray(data.archive) ? data.archive : [],
          bookCount: books.length,
          total: books.length + albums.length + (mp ? 1 : 0),
          fetchedAt: new Date().toISOString(),
        };
        shelfCache.data = shelfPayload;
        shelfCache.at = Date.now();
        return sendJson(res, 200, shelfPayload);
      } catch (error) {
        return gatewayFailure(res, error);
      }
    },

    // 书架真实阅读进度按批取 /book/getprogress；书架接口本身只带 finishReading。
    'GET book-progress': async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const ids = [...new Set(String(url.searchParams.get('ids') || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean))].slice(0, 80);
      if (!ids.length) return sendJson(res, 400, { error: '缺少书籍 ID。' });
      const gateway = await requireGateway(res);
      if (!gateway) return;
      try {
        const progress = {};
        await mapLimit(ids, 4, async (bookId) => {
          const cached = bookProgressCache.get(bookId);
          if (cached && Date.now() - cached.at < BOOK_PROGRESS_TTL) {
            progress[bookId] = cached.value;
            return;
          }
          try {
            const raw = await gateway.call({ api_name: '/book/getprogress', bookId }, { timeoutMs: 8000, retries: 0 });
            const book = raw && typeof raw.book === 'object' && raw.book ? raw.book : {};
            const percent = Number(book.progress);
            const value = {
              bookId,
              progress: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0,
              readingTime: Number(book.readingTime ?? book.recordReadingTime ?? 0) || 0,
              updateTime: Number(book.updateTime) || 0,
              finishTime: Number(book.finishTime) || 0,
              finished: (Number.isFinite(percent) && percent >= 100) || Number(book.finishTime) > 0,
            };
            bookProgressCache.set(bookId, { at: Date.now(), value });
            progress[bookId] = value;
          } catch (error) {
            progress[bookId] = { bookId, error: errorText(error) };
          }
        });
        while (bookProgressCache.size > 800) bookProgressCache.delete(bookProgressCache.keys().next().value);
        return sendJson(res, 200, { progress });
      } catch (error) {
        return gatewayFailure(res, error);
      }
    },

    'GET search': async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const keyword = String(url.searchParams.get('keyword') || '').trim().slice(0, 120);
      if (!keyword) return sendJson(res, 400, { error: '请输入搜索关键词。' });
      const rawScope = url.searchParams.get('scope');
      const scope = rawScope === null || rawScope === '' ? 10 : Number(rawScope);
      if (!SEARCH_SCOPES.has(scope)) return sendJson(res, 400, { error: '不支持的搜索类型。' });
      const rawMax = Number(url.searchParams.get('maxIdx') || 0);
      const maxIdx = Number.isFinite(rawMax) && rawMax > 0 ? Math.floor(rawMax) : 0;
      const cacheKey = `${keyword}\u0000${scope}\u0000${maxIdx}`;
      const cached = searchCache.get(cacheKey);
      if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL) {
        return sendJson(res, 200, cached.payload);
      }
      const gateway = await requireGateway(res);
      if (!gateway) return;
      const payload = { api_name: '/store/search', keyword, scope };
      if (maxIdx) payload.maxIdx = maxIdx;
      try {
        const data = await gateway.call(payload, { context: `书城搜索：${keyword}` });
        const results = await enrichSearchResults(gateway, Array.isArray(data.results) ? data.results : []);
        const responsePayload = {
          keyword,
          scope,
          maxIdx,
          hasMore: Boolean(data.hasMore),
          results,
        };
        searchCache.set(cacheKey, { at: Date.now(), payload: responsePayload });
        if (searchCache.size > 40) searchCache.delete(searchCache.keys().next().value);
        return sendJson(res, 200, responsePayload);
      } catch (error) {
        return gatewayFailure(res, error);
      }
    },

    'GET ask/session': async (_req, res) => {
      const settings = await store.loadSettings();
      const workspacePath = workspacePathFor(settings);
      try { mkdirSync(workspacePath, { recursive: true }); } catch { /* client will surface failure */ }
      const bookKey = dedicatedSessionKeyFor(settings.currentUserVid);
      let existingSessionId = '';
      try {
        const sessions = await store.loadBookSessions();
        existingSessionId = sessions[bookKey]?.sessionId || '';
      } catch { existingSessionId = ''; }
      return sendJson(res, 200, {
        bookKey,
        workspacePath,
        existingSessionId,
      });
    },

    'GET ask/pending': async (_req, res) => {
      const asks = askQueue.claim();
      if (!asks.length) return sendJson(res, 200, { asks: [] });
      let bookSessions = {};
      try { bookSessions = await store.loadBookSessions(); } catch { bookSessions = {}; }
      function existingSessionFor(item) {
        const direct = bookSessions[item.bookKey]?.sessionId;
        return direct || item.existingSessionId || '';
      }
      return sendJson(res, 200, {
        asks: asks.map((item) => ({
          id: item.id,
          prompt: item.prompt,
          workspacePath: item.workspacePath,
          bookKey: item.bookKey,
          existingSessionId: existingSessionFor(item),
          book: item.book?.title || '',
          author: item.book?.author || '',
          chapter: item.chapter,
          createdAt: item.createdAt,
        })),
      });
    },

    'GET book-session': async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const bookKey = String(url.searchParams.get('bookKey') || '').trim().slice(0, 220);
      if (!bookKey) return sendJson(res, 400, { error: '缺少书名标识。' });
      let sessions = {};
      try { sessions = await store.loadBookSessions(); } catch { sessions = {}; }
      const entry = sessions[bookKey];
      return sendJson(res, 200, {
        bookKey,
        sessionId: entry?.sessionId || '',
        workspacePath: entry?.workspacePath || '',
      });
    },

    'POST book-session': async (req, res) => {
      const body = await readBody(req);
      try {
        const entry = await store.saveBookSession(body.bookKey, body.sessionId, body.workspacePath);
        return sendJson(res, 200, { ok: true, entry });
      } catch (error) {
        return sendJson(res, 400, { error: errorText(error) });
      }
    },

    'POST ask/prepare': async (req, res) => {
      const body = await readBody(req);
      try {
        const prepared = await prepareAsk({
          question: body.question,
          quote: body.selectedText,
          book: { bookId: body.bookId, title: body.title, author: body.author },
          chapter: body.chapter,
          askKind: body.kind,
        });
        return sendJson(res, 200, { ok: true, item: prepared });
      } catch (error) {
        return sendJson(res, 400, { error: errorText(error) });
      }
    },

    'POST ask/ack': async (req, res) => {
      const body = await readBody(req);
      const item = askQueue.ack(body.id);
      if (!item) return sendJson(res, 404, { error: '待处理的提问不存在。' });
      const ok = Boolean(body.ok);
      const result = {
        id: item.id,
        ok,
        msg: String(body.message || (ok ? '已发送到本书的 DSH 会话' : '创建会话失败')).slice(0, 200),
      };
      await reader.feedback(result).catch(() => {});
      return sendJson(res, 200, { ok: true });
    },

    'POST reader': async (req, res) => {
      const body = await readBody(req);
      const url = String(body.url || '').trim();
      if (!isReaderUrl(url)) return sendJson(res, 400, { error: '只允许打开微信读书官方链接。' });
      try {
        const settings = await store.loadSettings();
        await reader.setTheme(settings.theme).catch(() => {});
        const result = await reader.open(url);
        return sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        return sendJson(res, error?.code === 'no-chrome' ? 409 : 500, { error: errorText(error) });
      }
    },

    'GET reader-last': async (_req, res) => {
      return sendJson(res, 200, { location: reader.getLastLocation() });
    },

    'POST sync': async (req, res) => {
      if (!await readKey()) return sendJson(res, 401, { error: '请先配置 API Key。' });
      const body = await readBody(req);
      try {
        const previous = await store.loadSettings();
        const result = await manager.sync({ full: Boolean(body.full) });
        shelfCache.data = null;
        shelfCache.at = 0;
        searchCache.clear();
        bookProgressCache.clear();
        bookInfoCache.clear();
        try { cookieFallback?.clear?.(); } catch { /* ignore */ }
        if (String(previous.currentUserVid || '') !== String(result.snapshot?.profile?.userVid || '')) {
          askQueue.clear();
        }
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

  async function handleHttp(req, res, peer) {
    if (!authorize(req, res, peer)) return;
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
    auth: 'required',
    handler: handleHttp,
  }));
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      reader.close().catch(() => {});
      if (!unloadedAlone(ctx, activeRootState)) return;
      uninstallCleanup.schedule();
    });
  }
}
