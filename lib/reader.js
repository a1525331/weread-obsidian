import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { READER_DRAIN_EXPRESSION, READER_EARLY_HOOK_SOURCE, READER_POLL_EXPRESSION } from './reader-bootstrap.js';

const CHROME_CANDIDATES = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  : process.platform === 'win32'
    ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ]
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function findChrome(candidates = CHROME_CANDIDATES) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch { /* ignore */ }
  }
  return null;
}

export function isReaderUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && (url.hostname === 'weread.qq.com' || url.hostname.endsWith('.weread.qq.com'));
  } catch {
    return false;
  }
}

const READER_WINDOW = { width: 460, height: 920 };
const LOGIN_QR_TIMEOUT_MS = 30 * 1000;
const LOGIN_SCAN_TIMEOUT_MS = 10 * 60 * 1000;
const LOGIN_POLL_MS = 400;
// 窄屏阅读页不渲染登录入口，首页自带二维码弹层且默认宽度即可完整显示。
const LOGIN_HOME_URL = 'https://weread.qq.com/';

async function cdpCall(wsUrl, method, params = {}, timeoutMs = 3500) {
  if (typeof WebSocket !== 'function') throw new Error('当前 Node.js 不支持 WebSocket。');
  return new Promise((resolve, reject) => {
    let settled = false;
    const socket = new WebSocket(wsUrl);
    const timer = setTimeout(() => finish(new Error('CDP 调用超时。')), timeoutMs);
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* ignore */ }
      if (error) reject(error);
      else resolve(value);
    }
    socket.addEventListener('open', () => {
      try {
        socket.send(JSON.stringify({ id: 1, method, params }));
      } catch (error) {
        finish(error);
      }
    });
    socket.addEventListener('message', (event) => {
      let payload;
      try { payload = JSON.parse(String(event.data)); } catch { return; }
      if (payload.id !== 1) return;
      if (payload.error) finish(new Error(payload.error.message || 'CDP 返回错误。'));
      else finish(null, payload.result || {});
    });
    socket.addEventListener('error', () => finish(new Error('无法连接阅读窗口。')));
    socket.addEventListener('close', () => finish(new Error('阅读窗口连接已关闭。')));
  });
}

function openCdp(wsUrl) {
  if (typeof WebSocket !== 'function') return Promise.reject(new Error('当前 Node.js 不支持 WebSocket。'));
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    let seq = 0;
    let opened = false;
    const pending = new Map();
    const failAll = (error) => {
      for (const item of pending.values()) {
        clearTimeout(item.timer);
        item.reject(error);
      }
      pending.clear();
      if (!opened) reject(error);
    };
    socket.addEventListener('open', () => {
      opened = true;
      resolve({
        send(method, params = {}, timeoutMs = 4000) {
          if (socket.readyState !== 1) return Promise.reject(new Error('阅读窗口连接已关闭。'));
          const id = ++seq;
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error('CDP 调用超时。'));
            }, timeoutMs);
            pending.set(id, { resolve: res, reject: rej, timer });
            try {
              socket.send(JSON.stringify({ id, method, params }));
            } catch (error) {
              clearTimeout(timer);
              pending.delete(id);
              rej(error);
            }
          });
        },
        close() { try { socket.close(); } catch { /* ignore */ } },
        get closed() { return socket.readyState !== 1; },
      });
    });
    socket.addEventListener('message', (event) => {
      let payload;
      try { payload = JSON.parse(String(event.data)); } catch { return; }
      if (!payload.id) return;
      const item = pending.get(payload.id);
      if (!item) return;
      pending.delete(payload.id);
      clearTimeout(item.timer);
      if (payload.error) item.reject(new Error(payload.error.message || 'CDP 返回错误。'));
      else item.resolve(payload.result || {});
    });
    socket.addEventListener('error', () => failAll(new Error('无法连接阅读窗口。')));
    socket.addEventListener('close', () => failAll(new Error('阅读窗口连接已关闭。')));
  });
}

export function createReaderWindow({
  dataDir,
  chromeCandidates,
  onAsk = null,
  spawnImpl = spawn,
  fetchImpl = globalThis.fetch,
  cdpCallImpl = cdpCall,
  openCdpImpl = openCdp,
  pollIntervalMs = 150,
  pollFailureLimit = 20,
  initialTheme = 'native',
} = {}) {
  const profileDir = path.join(dataDir, 'chrome-reader-profile');
  const statePath = path.join(dataDir, 'reader-state.json');
  const activePortPath = path.join(profileDir, 'DevToolsActivePort');
  const lastLocationPath = path.join(dataDir, 'reader-last.json');
  let pollTimer = null;
  let pollBusy = false;
  let pollFails = 0;
  let pollGeneration = 0;
  let currentTheme = initialTheme === 'cards' ? 'cards' : 'native';
  let lastLocationKey = '';
  let persistent = null;
  let persistentUrl = '';
  let earlyScriptId = '';
  let openChain = Promise.resolve();

  function readState() {
    try {
      const value = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  }

  function writeState(value) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const temporary = `${statePath}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
      fs.renameSync(temporary, statePath);
    } catch { /* 状态失败不影响打开 */ }
  }

  function readActiveEndpoint() {
    try {
      const lines = fs.readFileSync(activePortPath, 'utf8').trim().split(/\r?\n/);
      const port = Number(lines[0]);
      const wsPath = String(lines[1] || '').trim();
      if (!Number.isInteger(port) || port <= 0 || !wsPath.startsWith('/devtools/browser/')) return null;
      return { port, wsPath };
    } catch { return null; }
  }

  function clearReaderState() {
    try { fs.unlinkSync(statePath); } catch { /* ignore */ }
  }

  function rememberLocation(location) {
    if (!location || typeof location !== 'object') return;
    const url = String(location.url || '').trim();
    if (!isReaderUrl(url)) return;
    const next = {
      url,
      bookId: String(location.bookId || '').trim().slice(0, 80),
      title: String(location.title || '').trim().slice(0, 200),
      author: String(location.author || '').trim().slice(0, 120),
      chapter: String(location.chapter || '').trim().slice(0, 120),
      at: new Date().toISOString(),
    };
    const key = `${next.url}|${next.title}|${next.author}|${next.chapter}`;
    if (key === lastLocationKey) return;
    lastLocationKey = key;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const temporary = `${lastLocationPath}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      fs.renameSync(temporary, lastLocationPath);
    } catch { /* 位置记录失败不影响阅读 */ }
  }

  function getLastLocation() {
    try {
      const value = JSON.parse(fs.readFileSync(lastLocationPath, 'utf8'));
      if (!value || !isReaderUrl(value.url)) return null;
      return value;
    } catch { return null; }
  }

  // 只信任“本插件 profile 的 DevToolsActivePort 文件 + 同一 websocket 路径”的浏览器。
  // 这样不会误连或误关占用 Reader 端口的其他 Chrome 调试实例。
  async function ownedBrowser() {
    if (!fetchImpl) return { owned: false };
    const active = readActiveEndpoint();
    if (!active) return { owned: false };
    try {
      const response = await fetchImpl(`http://127.0.0.1:${active.port}/json/version`, {
        signal: AbortSignal.timeout(900),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return { owned: false };
      const version = await response.json().catch(() => null);
      if (!version || !/Chrome|Chromium/i.test(String(version.Browser || ''))) return { owned: false };
      let wsUrl;
      try { wsUrl = new URL(String(version.webSocketDebuggerUrl || '')); } catch { return { owned: false }; }
      if (Number(wsUrl.port) !== active.port || wsUrl.pathname !== active.wsPath) return { owned: false };
      return { owned: true, port: active.port, version };
    } catch { return { owned: false }; }
  }

  async function listPages(port) {
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1200),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return [];
      const list = await response.json().catch(() => []);
      return Array.isArray(list)
        ? list.filter((item) => item && item.type === 'page' && item.webSocketDebuggerUrl)
        : [];
    } catch {
      return [];
    }
  }

  async function attachPage(page, options = {}) {
    const wsUrl = String(page.webSocketDebuggerUrl || '');
    if (!wsUrl) throw new Error('阅读窗口页面缺少调试地址。');
    if (!persistent || persistent.closed || persistentUrl !== wsUrl) {
      try { persistent?.close(); } catch { /* ignore */ }
      persistent = await openCdpImpl(wsUrl);
      persistentUrl = wsUrl;
      earlyScriptId = '';
      await persistent.send('Page.enable').catch(() => {});
    }
    if (earlyScriptId) {
      await persistent.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: earlyScriptId }).catch(() => {});
      earlyScriptId = '';
    }
    const early = await persistent.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__wrDshTheme = ${JSON.stringify(currentTheme)};\n${READER_EARLY_HOOK_SOURCE}`,
    }).catch(() => null);
    earlyScriptId = early?.identifier || '';
    // 阅读窗口固定使用微信读书的浅色原生主题（深色文字 / 浅色目录）；
    // 黑色等深色底由注入样式就地反相文字画布实现，切换背景时无需刷新页面。
    try {
      await persistent.send('Network.setCookie', {
        name: 'wr_theme',
        value: 'white',
        url: 'https://weread.qq.com',
        sameSite: 'Lax',
      });
    } catch { /* 失败时由页面注入脚本兜底 */ }
    if (options.url) {
      const navigation = await persistent.send('Page.navigate', { url: options.url });
      if (navigation?.errorText) throw new Error(`打开阅读页失败：${navigation.errorText}`);
    } else if (options.reload) {
      await persistent.send('Page.reload', { ignoreCache: false });
    }
    return persistent;
  }

  // 启动时先用深色占位页打开 app 窗口，注入早期脚本（含隐藏原生栏样式）后再导航到阅读页，
  // 避免首帧加载出现“书城 / 去微信读书 App 阅读”底栏的闪现。
  const BLANK_APP_URL = 'data:text/html,%3Chtml%3E%3Chead%3E%3Cmeta%20charset%3Dutf-8%3E%3C%2Fhead%3E%3Cbody%20style%3D%22margin%3A0%3Bbackground%3A%231c1c1e%22%3E%3C%2Fbody%3E%3C%2Fhtml%3E';

  async function launch(chrome, url) {
    fs.mkdirSync(profileDir, { recursive: true });
    try { fs.unlinkSync(activePortPath); } catch { /* 新窗口会重新写入 */ }
    const args = [
      `--app=${BLANK_APP_URL}`,
      `--user-data-dir=${profileDir}`,
      '--remote-debugging-port=0',
      `--window-size=${READER_WINDOW.width},${READER_WINDOW.height}`,
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--no-first-run',
      '--no-default-browser-check',
    ];
    const child = spawnImpl(chrome, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    let owned = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await wait(350);
      const candidate = await ownedBrowser();
      if (candidate.owned) { owned = candidate; break; }
    }
    if (!owned) throw new Error('阅读窗口启动超时，请确认 Chrome 可以正常打开。');
    const port = owned.port;
    try {
      let page = null;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const pages = await listPages(port);
        page = pages.find((item) => /weread\.qq\.com/.test(String(item.url || ''))) || pages.find((item) => /^data:text\/html/.test(String(item.url || ''))) || pages[0];
        if (page) break;
        await wait(200);
      }
      if (!page) throw new Error('阅读窗口已启动，但没有找到可用的页面。');
      await attachPage(page, url ? { url } : {});
      writeState({
        port,
        owner: 'weread-obsidian/reader',
        profileDir,
        pid: Number(child.pid) || 0,
        openedAt: new Date().toISOString(),
      });
      return port;
    } catch (error) {
      await closeBrowser().catch(() => false);
      clearReaderState();
      throw error;
    }
  }

  async function closeBrowser() {
    const owned = await ownedBrowser();
    if (!owned.owned) return false;
    try {
      await cdpCallImpl(owned.version.webSocketDebuggerUrl, 'Browser.close', {}, 3500);
      return true;
    } catch { return false; }
  }

  async function findActivePage(port) {
    const pages = await listPages(port);
    return pages.find((item) => /weread\.qq\.com/.test(String(item.url || '')))
      || pages.find((item) => /^data:text\/html/.test(String(item.url || '')))
      || pages[0]
      || null;
  }

  async function loginStateFor(page) {
    if (!page?.webSocketDebuggerUrl) return { loggedIn: false };
    let result;
    try {
      if (persistent && !persistent.closed && persistentUrl === page.webSocketDebuggerUrl) {
        result = await persistent.send('Network.getCookies', { urls: ['https://weread.qq.com'] }, 2500);
      } else {
        result = await cdpCallImpl(page.webSocketDebuggerUrl, 'Network.getCookies', { urls: ['https://weread.qq.com'] }, 2500);
      }
    } catch {
      return { loggedIn: false };
    }
    const cookies = Array.isArray(result?.cookies) ? result.cookies : [];
    const names = new Set(cookies.map((cookie) => String(cookie?.name || '')));
    return {
      loggedIn: names.has('wr_skey') || (names.has('wr_name') && names.has('wr_vid')),
    };
  }

  async function waitForLoginCookie(port, timeoutMs) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const page = await findActivePage(port);
      if (!page) return 'closed';
      const state = await loginStateFor(page);
      if (state.loggedIn) return 'logged-in';
      await wait(LOGIN_POLL_MS);
    }
    return 'timeout';
  }

  async function waitForLoginQr() {
    const started = Date.now();
    let lastClickAt = 0;
    while (Date.now() - started < LOGIN_QR_TIMEOUT_MS) {
      if (!persistent || persistent.closed) return 'closed';
      const visible = await pageEval(`(function () {
        var el = document.querySelector('.wr_login_modal_qr_wrapper_container') || document.querySelector('.wr_login_modal_qr_wrapper_old');
        if (!el) return false;
        var rect = el.getBoundingClientRect();
        var style = getComputedStyle(el);
        return rect.width > 60 && rect.height > 60 && style.display !== 'none' && style.visibility !== 'hidden';
      })()`);
      if (visible) return 'shown';
      // 首页不会自动弹二维码，需要点击顶栏的登录入口（窄屏下可能显示为“传书到手机”）。
      if (Date.now() - lastClickAt >= 1500) {
        lastClickAt = Date.now();
        await pageEval(`(function () {
          var link = document.querySelector('.wr_index_page_top_section_header_action_link');
          if (!link) {
            var nodes = document.querySelectorAll('a, button, span, div');
            for (var i = 0; i < nodes.length; i += 1) {
              var node = nodes[i];
              if (node.children.length === 0 && String(node.textContent || '').trim() === '登录') {
                var rect = node.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0 && rect.width < 200 && rect.height < 80) { link = node; break; }
              }
            }
          }
          if (!link) return false;
          link.click();
          return true;
        })()`);
      }
      await wait(LOGIN_POLL_MS);
    }
    return 'timeout';
  }

  async function readSessionCookiesFromPort(port) {
    const pages = await listPages(port);
    const page = pages.find((item) => /weread\.qq\.com/.test(String(item.url || ''))) || pages[0];
    if (!page?.webSocketDebuggerUrl) return null;
    const result = await cdpCallImpl(page.webSocketDebuggerUrl, 'Network.getCookies', {
      urls: [LOGIN_HOME_URL, 'https://i.weread.qq.com'],
    }, 4000);
    const cookies = Array.isArray(result?.cookies) ? result.cookies : [];
    const names = new Map(cookies.map((cookie) => [cookie.name, cookie.value]));
    const skey = names.get('wr_skey') || '';
    if (!skey) return null;
    const decode = (value) => { try { return decodeURIComponent(String(value || '')); } catch { return String(value || ''); } };
    return {
      cookies,
      header: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
      vid: decode(names.get('wr_vid')),
      skey: decode(skey),
    };
  }

  // Cookie 数据通道只在网关被风控拦截时使用：优先复用已打开的阅读窗口，否则用同一 profile 启动无头 Chrome 读取。
  async function getSessionCookies() {
    const owned = await ownedBrowser();
    if (owned.owned) {
      try {
        const session = await readSessionCookiesFromPort(owned.port);
        if (session) return session;
      } catch { /* 回退到临时无头实例 */ }
    }
    const chrome = findChrome(chromeCandidates);
    if (!chrome) return null;
    try { fs.unlinkSync(activePortPath); } catch { /* ignore */ }
    const child = spawnImpl(chrome, [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      `--window-size=${READER_WINDOW.width},${READER_WINDOW.height}`,
      '--disable-background-timer-throttling',
      '--no-first-run',
      '--no-default-browser-check',
      LOGIN_HOME_URL,
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    try { child.unref(); } catch { /* ignore */ }
    try {
      let port = 0;
      for (let attempt = 0; attempt < 40 && !port; attempt += 1) {
        await wait(300);
        port = readActiveEndpoint()?.port || 0;
      }
      if (!port) return null;
      return await readSessionCookiesFromPort(port);
    } catch {
      return null;
    } finally {
      await closeBrowser().catch(() => false);
    }
  }

  async function closeWindowSession() {
    stopPolling();
    try { persistent?.close(); } catch { /* ignore */ }
    persistent = null;
    persistentUrl = '';
    earlyScriptId = '';
    await closeBrowser().catch(() => false);
    clearReaderState();
  }

  function stopPolling() {
    pollGeneration += 1;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    pollBusy = false;
    pollFails = 0;
  }

  async function pageEval(expression) {
    if (!persistent || persistent.closed) return null;
    try {
      const response = await persistent.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (response?.exceptionDetails) return null;
      return response?.result?.value ?? null;
    } catch {
      return null;
    }
  }

  async function realClick(x, y) {
    if (!persistent || persistent.closed) return false;
    await persistent.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }).catch(() => {});
    await persistent.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }).catch(() => {});
    await persistent.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }).catch(() => {});
    return true;
  }

  async function pointFrom(expression) {
    const raw = await pageEval(expression);
    if (typeof raw !== 'string' || !raw) return null;
    try {
      const point = JSON.parse(raw);
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return point;
    } catch {
      return null;
    }
  }

  async function waitForPage(expression, timeoutMs, intervalMs = 80) {
    const started = Date.now();
    while (Date.now() - started <= timeoutMs) {
      const value = await pageEval(expression);
      if (value) return value;
      await wait(intervalMs);
    }
    return null;
  }

  function navSelector(direction) {
    return direction === 'prev' ? '.readerHeaderButton' : '.readerFooter_button';
  }

  function isChapterLabel(direction, text) {
    return direction === 'prev' ? /上一章/.test(text) : /下一章/.test(text);
  }

  async function nativeButtonInfo(direction) {
    return pointFrom(`(function () {
      var b = document.querySelector(${JSON.stringify(navSelector(direction))});
      if (!b) return '';
      var r = b.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return '';
      return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, text: String(b.textContent || '').trim() });
    })()`);
  }

  async function clickNativeButton(direction) {
    const info = await nativeButtonInfo(direction);
    if (!info) return false;
    // 放行页面里的箭头拦截器，让这次真实点击走原生翻章逻辑。
    await pageEval('window.__wrDshNativeNav = Date.now(); true');
    const clicked = await realClick(info.x, info.y);
    await wait(260);
    await pageEval('window.__wrDshNativeNav = 0; true');
    return clicked;
  }

  async function clickCatalogChapter(direction) {
    const hrefBefore = await pageEval('location.href');
    await pageEval('document.documentElement.classList.add("wr-dsh-nav"); true');
    try {
      const button = await pointFrom(`(function () {
        var b = document.querySelector('#wr-dsh-bar .rbb_item.catalog') || document.querySelector('.rbb_item.catalog') || document.querySelector('.readerControls_item.catalog');
        if (!b) return '';
        var r = b.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return '';
        return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      })()`);
      if (!button) return false;
      const alreadyOpen = await pageEval(`(function () {
        var c = document.querySelector('.readerCatalog');
        return Boolean(c && getComputedStyle(c).display !== 'none');
      })()`);
      if (!alreadyOpen) {
        await realClick(button.x, button.y);
        const opened = await waitForPage(`(function () {
          var c = document.querySelector('.readerCatalog');
          return Boolean(c && getComputedStyle(c).display !== 'none' && c.querySelector('.readerCatalog_list_item'));
        })()`, 1800);
        if (!opened) return false;
        await wait(160);
      }
      let target = null;
      for (let attempt = 0; attempt < 3 && !target; attempt += 1) {
        target = await pointFrom(`(function () {
          var step = ${direction === 'prev' ? -1 : 1};
          var items = Array.prototype.slice.call(document.querySelectorAll('.readerCatalog_list .readerCatalog_list_item'));
          if (items.length < 2) return '';
          var current = items.findIndex(function (li) { return /_selected/.test(String(li.className || '')); });
          if (current < 0) return '';
          var index = current + step;
          if (index < 0 || index >= items.length) return '';
          var li = items[index];
          var r = li.getBoundingClientRect();
          if (r.top < 0 || r.bottom > window.innerHeight) {
            li.scrollIntoView({ block: 'center' });
            r = li.getBoundingClientRect();
          }
          var textEl = li.querySelector('.readerCatalog_list_item_title_text') || li;
          var tr = textEl.getBoundingClientRect();
          var x = tr.left + Math.min(tr.width / 2, Math.max(20, tr.width - 24));
          var y = tr.top + tr.height / 2;
          if (y < 0 || y > window.innerHeight || x < 0 || x > document.documentElement.clientWidth) return '';
          var hit = document.elementFromPoint(x, y);
          if (!hit || !(hit === li || li.contains(hit))) return '';
          return JSON.stringify({ x: x, y: y });
        })()`);
        if (!target) await wait(140);
      }
      if (!target) return false;
      await realClick(target.x, target.y);
      const changed = await waitForPage(`location.href !== ${JSON.stringify(hrefBefore)}`, 3000);
      return Boolean(changed);
    } finally {
      await pageEval('document.documentElement.classList.remove("wr-dsh-nav"); true');
    }
  }

  async function clickEdgeChapter(direction) {
    if (direction === 'next') {
      await pageEval('window.scrollTo(0, document.documentElement.scrollHeight); true');
    } else {
      await pageEval('window.scrollTo(0, 0); true');
    }
    const pattern = direction === 'prev' ? '上一章' : '下一章';
    await waitForPage(`(function () {
      var b = document.querySelector(${JSON.stringify(navSelector(direction))});
      return Boolean(b && String(b.textContent || '').indexOf(${JSON.stringify(pattern)}) >= 0);
    })()`, 900);
    return clickNativeButton(direction);
  }

  async function tryDirectChapterClick(direction) {
    const hrefBefore = await pageEval('location.href');
    const info = await nativeButtonInfo(direction);
    if (!info || !isChapterLabel(direction, info.text)) return false;
    await clickNativeButton(direction);
    if (await waitForPage(`location.href !== ${JSON.stringify(hrefBefore)}`, 1400)) return true;
    // 刚切章时原生按钮可能还在重渲染，稍等后重试一次
    await wait(350);
    const retry = await nativeButtonInfo(direction);
    if (retry && isChapterLabel(direction, retry.text)) {
      await clickNativeButton(direction);
      if (await waitForPage(`location.href !== ${JSON.stringify(hrefBefore)}`, 1600)) return true;
    }
    return false;
  }

  // 方案 B：不打开目录，直接对隐藏的原生“上一章/下一章”按钮做一次真实点击（仍走微信读书自己的翻章逻辑）。
  async function clickHiddenNativeButton(direction) {
    const selector = JSON.stringify(navSelector(direction));
    const pattern = direction === 'prev' ? '上一章' : '下一章';
    const prepared = await pageEval(`(function () {
      var b = document.querySelector(${selector});
      if (!b) return false;
      if (String(b.textContent || '').indexOf(${JSON.stringify(pattern)}) < 0) return false;
      if (b.dataset.wrDshPrevStyle === undefined) b.dataset.wrDshPrevStyle = b.getAttribute('style') || '';
      b.style.setProperty('position', 'fixed', 'important');
      b.style.setProperty('left', '2px', 'important');
      b.style.setProperty('top', '2px', 'important');
      b.style.setProperty('width', '40px', 'important');
      b.style.setProperty('height', '36px', 'important');
      b.style.setProperty('display', 'block', 'important');
      b.style.setProperty('opacity', '0.01', 'important');
      b.style.setProperty('z-index', '2147483647', 'important');
      b.style.setProperty('pointer-events', 'auto', 'important');
      return true;
    })()`);
    if (!prepared) return false;
    const hrefBefore = await pageEval('location.href');
    await pageEval('window.__wrDshNativeNav = Date.now(); true');
    await realClick(20, 20);
    let changed = await waitForPage(`location.href !== ${JSON.stringify(hrefBefore)}`, 1800);
    if (!changed) {
      // 刚切章时原生按钮可能还在重渲染，稍等后重试一次
      await wait(300);
      const usable = await pageEval(`(function () {
        var b = document.querySelector(${selector});
        return Boolean(b && String(b.textContent || '').indexOf(${JSON.stringify(pattern)}) >= 0);
      })()`);
      if (usable) {
        await pageEval('window.__wrDshNativeNav = Date.now(); true');
        await realClick(20, 20);
        changed = await waitForPage(`location.href !== ${JSON.stringify(hrefBefore)}`, 1600);
      }
    }
    await pageEval(`(function () {
      var b = document.querySelector(${selector});
      if (b && b.dataset && b.dataset.wrDshPrevStyle !== undefined) {
        b.setAttribute('style', b.dataset.wrDshPrevStyle);
        delete b.dataset.wrDshPrevStyle;
      }
      return true;
    })()`);
    await pageEval('window.__wrDshNativeNav = 0; true');
    return Boolean(changed);
  }

  // 左右箭头点击与滚动条/滚轮边缘切章统一走这里：先真实点击隐藏的原生按钮（不会打开目录面板），
  // 失败时才回退旧目录点击 / 边缘点击。
  async function clickNativeChapter(direction, mode = 'chapter') {
    if (!persistent || persistent.closed) return false;
    if (await clickHiddenNativeButton(direction).catch(() => false)) return true;
    const byCatalog = await clickCatalogChapter(direction).catch(() => false);
    if (byCatalog) return true;
    if (await tryDirectChapterClick(direction).catch(() => false)) return true;
    return clickEdgeChapter(direction).catch(() => false);
  }

  async function pollOnce(port) {
    const pages = await listPages(port);
    const page = pages.find((item) => /weread\.qq\.com/.test(String(item.url || ''))) || pages[0];
    if (!page) return { ok: false };
    let evaluated;
    try {
      if (persistent && !persistent.closed && persistentUrl === page.webSocketDebuggerUrl) {
        // 已注入时走轻量轮询表达式（几十字节），不再每次发送整份注入脚本
        evaluated = await persistent.send('Runtime.evaluate', {
          expression: READER_POLL_EXPRESSION,
          returnByValue: true,
        });
        const quick = evaluated?.result?.value;
        if (typeof quick !== 'string' || !quick) {
          evaluated = await persistent.send('Runtime.evaluate', {
            expression: READER_DRAIN_EXPRESSION,
            returnByValue: true,
          });
        }
      } else {
        evaluated = await cdpCallImpl(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
          expression: READER_DRAIN_EXPRESSION,
          returnByValue: true,
        });
      }
    } catch {
      return { ok: false };
    }
    const raw = evaluated?.result?.value;
    if (typeof raw !== 'string') return { ok: false };
    let payload;
    try { payload = JSON.parse(raw); } catch { return { ok: false }; }
    if (payload?.location) rememberLocation(payload.location);
    for (const item of payload?.asks || []) {
      try { await onAsk?.(item); } catch { /* ignore individual ask failure */ }
    }
    for (const item of payload?.navs || []) {
      const direction = typeof item === 'string' ? item : item?.dir;
      const mode = typeof item === 'string' ? 'chapter' : (item?.mode || 'chapter');
      if (direction === 'prev' || direction === 'next') {
        await clickNativeChapter(direction, mode).catch(() => {});
      }
    }
    if (payload?.close === true) {
      stopPolling();
      await closeBrowser().catch(() => {});
      clearReaderState();
    }
    return { ok: true, hidden: Boolean(payload?.hidden) };
  }

  function startPolling(port) {
    stopPolling();
    const generation = pollGeneration;
    const schedule = (delay) => {
      if (generation !== pollGeneration) return;
      pollTimer = setTimeout(run, delay);
      pollTimer.unref?.();
    };
    const run = async () => {
      if (generation !== pollGeneration) return;
      if (pollBusy) { schedule(pollIntervalMs); return; }
      pollBusy = true;
      let outcome = { ok: false };
      try { outcome = await pollOnce(port); } catch { outcome = { ok: false }; }
      pollBusy = false;
      if (generation !== pollGeneration) return;
      if (outcome?.ok) {
        pollFails = 0;
        schedule(outcome.hidden ? Math.max(600, pollIntervalMs * 4) : pollIntervalMs);
        return;
      }
      pollFails += 1;
      if (pollFails >= pollFailureLimit) {
        stopPolling();
        clearReaderState();
        return;
      }
      schedule(pollIntervalMs);
    };
    schedule(pollIntervalMs);
  }

  async function feedback(result) {
    const owned = await ownedBrowser();
    if (!owned.owned) return false;
    try {
      const pages = await listPages(owned.port);
      const page = pages.find((item) => /weread\.qq\.com/.test(String(item.url || ''))) || pages[0];
      if (!page) return false;
      const expression = `window.__wereadAskFeedback && window.__wereadAskFeedback(${JSON.stringify([result || {}])})`;
      if (persistent && !persistent.closed && persistentUrl === page.webSocketDebuggerUrl) {
        await persistent.send('Runtime.evaluate', { expression, returnByValue: true });
      } else {
        await cdpCallImpl(page.webSocketDebuggerUrl, 'Runtime.evaluate', { expression, returnByValue: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function evaluateOnReaderPage(expression) {
    const owned = await ownedBrowser();
    if (!owned.owned) return false;
    try {
      const pages = await listPages(owned.port);
      const page = pages.find((item) => /weread\.qq\.com/.test(String(item.url || ''))) || pages[0];
      if (!page) return false;
      if (persistent && !persistent.closed && persistentUrl === page.webSocketDebuggerUrl) {
        await persistent.send('Runtime.evaluate', { expression, returnByValue: true });
      } else {
        await cdpCallImpl(page.webSocketDebuggerUrl, 'Runtime.evaluate', { expression, returnByValue: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  function themeExpression() {
    return `window.__wrDshTheme = ${JSON.stringify(currentTheme)}; if (typeof window.__wrDshApplyTheme === 'function') window.__wrDshApplyTheme(${JSON.stringify(currentTheme)});`;
  }

  async function setTheme(theme) {
    currentTheme = theme === 'cards' ? 'cards' : 'native';
    return evaluateOnReaderPage(themeExpression());
  }

  async function openInternal(url) {
    if (!isReaderUrl(url)) throw new Error('只允许打开微信读书官方链接。');
    stopPolling();
    let port = 0;
    let reused = false;
    let launched = false;
    let chromePath = null;
    const owned = await ownedBrowser();
    if (owned.owned) {
      port = owned.port;
      const page = await findActivePage(port);
      if (page) {
        await attachPage(page, {});
        reused = true;
      } else {
        await closeWindowSession();
        await wait(200);
      }
    }
    if (!reused) {
      chromePath = findChrome(chromeCandidates);
      if (!chromePath) {
        const error = new Error('未找到 Google Chrome，无法启动阅读窗口。');
        error.code = 'no-chrome';
        throw error;
      }
      port = await launch(chromePath, null);
      launched = true;
    }
    let page = await findActivePage(port);
    if (!page) {
      await closeWindowSession();
      throw new Error('阅读窗口已启动，但没有找到可用的页面。');
    }
    const login = await loginStateFor(page);
    if (!login.loggedIn) {
      // 直接在默认宽度打开首页，触发原生二维码弹层完成登录。
      await attachPage(page, { url: LOGIN_HOME_URL });
      const qrState = await waitForLoginQr();
      if (qrState !== 'shown') {
        await closeWindowSession();
        if (qrState === 'closed') {
          return { mode: 'reader-window', reused, launched, port, cancelled: true };
        }
        throw new Error('未能显示微信读书登录二维码。');
      }
      const scan = await waitForLoginCookie(port, LOGIN_SCAN_TIMEOUT_MS);
      if (scan !== 'logged-in') {
        await closeWindowSession();
        return { mode: 'reader-window', reused, launched, port, cancelled: true };
      }
      const current = await findActivePage(port);
      if (!current) {
        await closeWindowSession();
        throw new Error('阅读窗口已关闭。');
      }
      // 扫码登录成功后自动回到目标书页。
      await attachPage(current, { url });
    } else {
      await attachPage(page, { url });
    }
    try { await persistent.send('Page.bringToFront'); } catch { /* ignore */ }
    writeState({
      port,
      owner: 'weread-obsidian/reader',
      profileDir,
      pid: Number(readState().pid) || 0,
      openedAt: new Date().toISOString(),
    });
    startPolling(port);
    return { mode: 'reader-window', reused, launched, port };
  }

  function open(url, options = {}) {
    const next = openChain.then(() => openInternal(url, options), () => openInternal(url, options));
    openChain = next.catch(() => {});
    return next;
  }

  async function close() {
    stopPolling();
    try { persistent?.close(); } catch { /* ignore */ }
    persistent = null;
    persistentUrl = '';
    const closed = await closeBrowser().catch(() => false);
    clearReaderState();
    return closed;
  }

  return { open, close, feedback, setTheme, getLastLocation, getSessionCookies, findChrome: () => findChrome(chromeCandidates) };
}
