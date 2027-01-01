import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createReaderWindow, findChrome, isReaderUrl } from '../lib/reader.js';
import { READER_BOOTSTRAP_SOURCE, READER_DRAIN_EXPRESSION, READER_EARLY_HOOK_SOURCE, READER_POLL_EXPRESSION } from '../lib/reader-bootstrap.js';

test('阅读链接只允许微信读书官方域名', () => {
  assert.equal(isReaderUrl('https://weread.qq.com/web/reader/abc'), true);
  assert.equal(isReaderUrl('https://weread.qq.com/web/shelf'), true);
  assert.equal(isReaderUrl('http://weread.qq.com/web/reader/abc'), false);
  assert.equal(isReaderUrl('https://weread.qq.com.evil.example/web/reader/abc'), false);
  assert.equal(isReaderUrl('javascript:alert(1)'), false);
  assert.equal(isReaderUrl(''), false);
});

test('Chrome 探测按候选顺序返回存在的可执行文件', () => {
  const existing = process.execPath;
  assert.equal(findChrome([existing]), existing);
  assert.equal(findChrome(['Z://definitely-missing//chrome.exe', existing]), existing);
  assert.equal(findChrome(['Z://definitely-missing//chrome.exe']), null);
});

test('阅读页注入脚本包含隐藏顶栏、问 DSH 与句下书友想法', () => {
  assert.match(READER_DRAIN_EXPRESSION, /问 DSH/);
  assert.match(READER_DRAIN_EXPRESSION, /readerTopBar_title_chapter/);
  assert.match(READER_DRAIN_EXPRESSION, /readerCatalog_bookInfo_author/);
  assert.match(READER_DRAIN_EXPRESSION, /bookAuthor\(\)/);
  assert.match(READER_DRAIN_EXPRESSION, /reader_toolbar_itemContainer/);
  assert.match(READER_DRAIN_EXPRESSION, /__wereadAskQueue/);
  assert.match(READER_DRAIN_EXPRESSION, /全书导览/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-inline-mark/);
  assert.match(READER_DRAIN_EXPRESSION, /readReviews/);
  assert.match(READER_DRAIN_EXPRESSION, /openThoughtsSheet/);
  assert.doesNotMatch(READER_DRAIN_EXPRESSION, /toggleListening/);
  assert.doesNotMatch(READER_DRAIN_EXPRESSION, /关闭阅读/);
  assert.match(READER_DRAIN_EXPRESSION, /openFontSheet/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-bg-item/);
  assert.match(READER_DRAIN_EXPRESSION, /背景颜色/);
  assert.match(READER_DRAIN_EXPRESSION, /__wrDshSetBackground/);
  assert.match(READER_EARLY_HOOK_SOURCE, /wrDshBg/);
  assert.match(READER_DRAIN_EXPRESSION, /applyFontSize/);
  assert.match(READER_DRAIN_EXPRESSION, /applyFontFamily/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-measuring/);
  assert.match(READER_DRAIN_EXPRESSION, /readerHeaderButton/);
  assert.match(READER_DRAIN_EXPRESSION, /readerFooter_button/);
  assert.match(READER_DRAIN_EXPRESSION, /__wereadNavQueue/);
  assert.match(READER_DRAIN_EXPRESSION, /handleReaderScroll/);
  assert.match(READER_DRAIN_EXPRESSION, /bindArrowButtons/);
  assert.match(READER_DRAIN_EXPRESSION, /__wrDshNativeNav/);
  assert.match(READER_DRAIN_EXPRESSION, /clickSliderTarget/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-nav/);
  assert.match(READER_DRAIN_EXPRESSION, /上一章/);
  assert.match(READER_DRAIN_EXPRESSION, /下一章/);
  assert.match(READER_DRAIN_EXPRESSION, /navCooldownUntil/);
  assert.match(READER_DRAIN_EXPRESSION, /syncChapterOnHref/);
  assert.match(READER_DRAIN_EXPRESSION, /霞鹜文楷/);
  assert.match(READER_DRAIN_EXPRESSION, /DEFAULT_FONT_SIZE/);
  assert.match(READER_DRAIN_EXPRESSION, /ensureDefaultTypography/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-arrow/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-progress/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-leaving/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-entering/);
  assert.match(READER_DRAIN_EXPRESSION, /prefers-reduced-motion/);
  assert.match(READER_DRAIN_EXPRESSION, /webkit-scrollbar/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-scrollbar/);
  assert.match(READER_DRAIN_EXPRESSION, /is-dragging/);
  assert.match(READER_DRAIN_EXPRESSION, /scrollbar-width: none/);
  assert.match(READER_DRAIN_EXPRESSION, /requestChapterNav\('next', 'edge'\)/);
  assert.match(READER_DRAIN_EXPRESSION, /AI问书/);
  assert.match(READER_DRAIN_EXPRESSION, /openAskSheet/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-ask-input/);
  assert.match(READER_DRAIN_EXPRESSION, /全书导览/);
  assert.match(READER_DRAIN_EXPRESSION, /本章速览/);
  assert.match(READER_DRAIN_EXPRESSION, /人物介绍/);
  assert.match(READER_EARLY_HOOK_SOURCE, /wr-dsh-early/);
  assert.match(READER_EARLY_HOOK_SOURCE, /readerBottomBar/);
  assert.match(READER_EARLY_HOOK_SOURCE, /wr-dsh-early-style/);
  assert.match(READER_EARLY_HOOK_SOURCE, /__wrDshDrawLog/);
  assert.match(READER_EARLY_HOOK_SOURCE, /fillText/);
  assert.doesNotMatch(READER_EARLY_HOOK_SOURCE, /wr-dsh-indent|__wrDshIndentHook|text-indent:\s*0/);
  assert.doesNotMatch(READER_BOOTSTRAP_SOURCE, /wr-dsh-indent|__wrDshIndentHook|text-indent:\s*0/);
  assert.doesNotMatch(READER_EARLY_HOOK_SOURCE, /wr-dsh-boot-cover|wr-dsh-booting/);
  assert.doesNotMatch(READER_BOOTSTRAP_SOURCE, /wr-dsh-boot-cover|removeBootCoverWhenReady/);
  assert.match(READER_DRAIN_EXPRESSION, /bookId: getBookId\(\)/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-notes-toggle/);
  assert.match(READER_DRAIN_EXPRESSION, /__wrDshApplyTheme/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-notes-off/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-selask/);
  assert.match(READER_DRAIN_EXPRESSION, /openSelectionAsk/);
  assert.match(READER_DRAIN_EXPRESSION, /ASK_QUICK_SCOPES/);
  assert.match(READER_DRAIN_EXPRESSION, /wr-dsh-ask-tab/);
  assert.doesNotMatch(READER_DRAIN_EXPRESSION, /更多推荐/);
  assert.match(READER_DRAIN_EXPRESSION, /全书导览/);
  assert.match(READER_DRAIN_EXPRESSION, /本章速览/);
  assert.match(READER_DRAIN_EXPRESSION, /主题解读/);
  assert.match(READER_DRAIN_EXPRESSION, /难句解读/);
  assert.match(READER_DRAIN_EXPRESSION, /isScrollbarPointer/);
  assert.match(READER_DRAIN_EXPRESSION, /bindSheetWheel/);
  // 阅读窗口不区分深色/浅色模式：只有四种底色，且固定微信读书浅色原生主题。
  assert.doesNotMatch(READER_BOOTSTRAP_SOURCE, /__wrDshScheme|wr-dsh-light|wr-dsh-invert|syncNativeTheme|nativeThemeIsLight/);
  assert.match(READER_BOOTSTRAP_SOURCE, /wr-dsh-reading\[data-wr-dsh-bg="black"\] \.wr_canvasContainer canvas/);
  assert.match(READER_BOOTSTRAP_SOURCE, /data-wr-dsh-bg="paper"/);
  assert.match(READER_BOOTSTRAP_SOURCE, /transition: background-color \.\d+s ease/);
  assert.match(READER_BOOTSTRAP_SOURCE, /--wr-reader-text/);
  assert.match(READER_BOOTSTRAP_SOURCE, /sheetKindForAction/);
  assert.match(READER_BOOTSTRAP_SOURCE, /insideSheet/);
  assert.match(READER_BOOTSTRAP_SOURCE, /if \(sheet\.openKind\) closeSheet\(\);/);
  assert.doesNotMatch(READER_EARLY_HOOK_SOURCE, /__wrDshScheme/);
});

test('阅读器轮询使用轻量表达式而不再每次发送整份注入脚本', () => {
  assert.ok(READER_POLL_EXPRESSION.length < 400, `轮询表达式应保持轻量，当前 ${READER_POLL_EXPRESSION.length} 字节`);
  assert.ok(READER_DRAIN_EXPRESSION.length > 10000);
  assert.match(READER_POLL_EXPRESSION, /__wrDshDrain/);
  assert.match(READER_DRAIN_EXPRESSION, /__wrDshDrain/);
  assert.match(READER_DRAIN_EXPRESSION, /wrDshSheetIn/);
  assert.match(READER_DRAIN_EXPRESSION, /wrDshToastIn/);
});

test('阅读器集中维护站点选择器，并暴露能力检测与降级记录', () => {
  assert.match(READER_BOOTSTRAP_SOURCE, /WEREAD_SELECTORS/);
  assert.match(READER_BOOTSTRAP_SOURCE, /__wrDshHealth/);
  assert.match(READER_BOOTSTRAP_SOURCE, /detectCapabilities/);
  assert.match(READER_BOOTSTRAP_SOURCE, /safeRun\('interval:readingMode'/);
  assert.match(READER_BOOTSTRAP_SOURCE, /safeRun\(`init:\$\{name\}`/);
  assert.match(READER_BOOTSTRAP_SOURCE, /__wrDshBarDelegated/);
  assert.match(READER_BOOTSTRAP_SOURCE, /pointerdown/);
  assert.match(READER_BOOTSTRAP_SOURCE, /sameOrder/);
  // 站点结构变化时，增强功能只降级自身，不能阻止基础阅读或让 booted 丢失。
  assert.match(READER_BOOTSTRAP_SOURCE, /window\.__wrDshBooted = true/);
  assert.match(READER_BOOTSTRAP_SOURCE, /window\.__wrDshHealth/);
});

test('阅读窗口章节导航走真实点击并支持目录回退', async () => {
  const source = await fs.readFile(new URL('../lib/reader.js', import.meta.url), 'utf8');
  assert.match(source, /clickNativeChapter/);
  assert.match(source, /clickHiddenNativeButton/);
  assert.match(source, /__wrDshNativeNav = Date.now\(\)/);
  assert.match(source, /clickCatalogChapter/);
  assert.match(source, /clickEdgeChapter/);
  assert.match(source, /readerCatalog_list_item/);
  assert.match(source, /__wrDshNativeNav/);
  assert.doesNotMatch(source, /\bclickNativeNav\b/);
});

test('DevToolsActivePort 指向的 websocket 不匹配时不接管其他 Chrome', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-reader-owner-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const profileDir = path.join(dataDir, 'chrome-reader-profile');
  await mkdir(profileDir, { recursive: true });
  await writeFile(path.join(profileDir, 'DevToolsActivePort'), '48001\n/devtools/browser/expected\n');
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/json/version')) {
      return { ok: true, json: async () => ({ Browser: 'Chrome/159', webSocketDebuggerUrl: 'ws://127.0.0.1:48001/devtools/browser/other' }) };
    }
    return { ok: true, json: async () => [] };
  };
  const reader = createReaderWindow({
    dataDir,
    chromeCandidates: [],
    fetchImpl,
    cdpCallImpl: async () => ({}),
    openCdpImpl: async () => { throw new Error('不应连接到不匹配的浏览器'); },
  });
  await assert.rejects(reader.open('https://weread.qq.com/web/reader/abc'), /Chrome/);
});

test('阅读器只复用本 profile 的调试端口，页面消失后停止轮询并清理状态', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-reader-lifecycle-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const profileDir = path.join(dataDir, 'chrome-reader-profile');
  const statePath = path.join(dataDir, 'reader-state.json');
  await mkdir(profileDir, { recursive: true });
  const port = 48002;
  const wsPath = '/devtools/browser/owned-window';
  await writeFile(path.join(profileDir, 'DevToolsActivePort'), `${port}\n${wsPath}\n`);

  let pages = [{ type: 'page', url: 'https://weread.qq.com/web/reader/abc', webSocketDebuggerUrl: 'ws://127.0.0.1:48003/page' }];
  let listCalls = 0;
  let attachCount = 0;
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/json/version')) {
      return {
        ok: true,
        json: async () => ({ Browser: 'Chrome/159', webSocketDebuggerUrl: `ws://127.0.0.1:${port}${wsPath}` }),
      };
    }
    if (String(url).endsWith('/json/list')) {
      listCalls += 1;
      return { ok: true, json: async () => pages };
    }
    return { ok: false, json: async () => ({}) };
  };
  const persistent = {
    closed: false,
    async send(method) {
      if (method === 'Runtime.evaluate') return { result: { value: '{"asks":[],"navs":[],"close":false,"location":{"url":"https://weread.qq.com/web/reader/abc","bookId":"12345","title":"测试书","author":"测试作者","chapter":"第一章"}}' } };
      if (method === 'Network.getCookies') return { cookies: [{ name: 'wr_skey', value: 'test' }, { name: 'wr_vid', value: '1' }] };
      return {};
    },
    close() { this.closed = true; },
  };
  const reader = createReaderWindow({
    dataDir,
    chromeCandidates: [],
    fetchImpl,
    cdpCallImpl: async (_ws, method) => {
      if (method === 'Browser.close') return {};
      throw new Error(`unexpected cdp call: ${method}`);
    },
    openCdpImpl: async () => { attachCount += 1; return persistent; },
    pollIntervalMs: 5,
    pollFailureLimit: 3,
  });

  const opened = await reader.open('https://weread.qq.com/web/reader/abc');
  assert.equal(opened.reused, true);
  assert.equal(opened.port, port);
  assert.equal(attachCount, 1);
  assert.equal(JSON.parse(await readFile(statePath, 'utf8')).port, port);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const lastLocation = reader.getLastLocation();
  assert.equal(lastLocation.url, 'https://weread.qq.com/web/reader/abc');
  assert.equal(lastLocation.title, '测试书');
  assert.equal(lastLocation.author, '测试作者');
  assert.equal(lastLocation.chapter, '第一章');

  pages = [];
  await new Promise((resolve) => setTimeout(resolve, 100));
  await assert.rejects(readFile(statePath, 'utf8'), { code: 'ENOENT' });
  const stoppedAt = listCalls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(listCalls, stoppedAt, '页面消失后不应继续轮询');
  await reader.close();
});

async function setupLoginFlow(t, { initialLogin = false, loginAfterPolls = Infinity, closeDuringScan = false } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-reader-login-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const profileDir = path.join(dataDir, 'chrome-reader-profile');
  const port = 48010;
  const targetUrl = 'https://weread.qq.com/web/reader/login-flow';
  const navigations = [];
  const bounds = [];
  const argsSeen = [];
  let closed = false;
  let cookiePolls = 0;
  let qrVisible = false;
  let loginClicks = 0;
  const pages = [{
    id: 'PAGE_LOGIN',
    type: 'page',
    url: 'data:text/html,%3Chtml%3E%3C%2Fhtml%3E',
    webSocketDebuggerUrl: 'ws://127.0.0.1:48011/page',
  }];
  const spawnImpl = (command, args) => {
    argsSeen.push(args);
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${port}\n/devtools/browser/owned-login\n`);
    return { pid: 4321, unref() {} };
  };
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/json/version')) {
      return {
        ok: true,
        json: async () => ({ Browser: 'Chrome/159', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/owned-login` }),
      };
    }
    if (String(url).endsWith('/json/list')) {
      return { ok: true, json: async () => (closed ? [] : pages) };
    }
    return { ok: false, json: async () => ({}) };
  };
  const persistent = {
    closed: false,
    async send(method, params = {}) {
      if (method === 'Page.navigate') {
        navigations.push(params.url);
        pages[0].url = params.url;
        return {};
      }
      if (method === 'Network.getCookies') {
        cookiePolls += 1;
        if (closeDuringScan && cookiePolls === 2) {
          pages.splice(0, pages.length);
          return { cookies: [] };
        }
        const loggedIn = initialLogin || cookiePolls > loginAfterPolls;
        return { cookies: loggedIn ? [{ name: 'wr_skey', value: 'test' }, { name: 'wr_vid', value: '1' }] : [] };
      }
      if (method === 'Runtime.evaluate') {
        if (String(params.expression || '').includes('wr_login_modal_qr_wrapper_container')) {
          return { result: { value: qrVisible } };
        }
        if (String(params.expression || '').includes('wr_index_page_top_section_header_action_link')) {
          loginClicks += 1;
          qrVisible = true;
          return { result: { value: true } };
        }
        return { result: { value: '{"asks":[],"navs":[],"close":false,"location":null}' } };
      }
      return {};
    },
    close() { this.closed = true; },
  };
  const cdpCallImpl = async (_ws, method, params) => {
    if (method === 'Browser.getWindowForTarget') return { windowId: 7 };
    if (method === 'Browser.setWindowBounds') { bounds.push(params.bounds); return {}; }
    if (method === 'Browser.close') { closed = true; return {}; }
    throw new Error(`unexpected cdp call: ${method}`);
  };
  const reader = createReaderWindow({
    dataDir,
    chromeCandidates: [process.execPath],
    spawnImpl,
    fetchImpl,
    cdpCallImpl,
    openCdpImpl: async () => persistent,
    pollIntervalMs: 5,
    pollFailureLimit: 3,
  });
  return { reader, targetUrl, navigations, bounds, argsSeen, pages, isClosed: () => closed, getLoginClicks: () => loginClicks };
}

test('未登录时在默认宽度直接打开微信读书首页二维码，登录成功后跳回目标书页', async (t) => {
  const { reader, targetUrl, navigations, bounds, argsSeen, isClosed, getLoginClicks } = await setupLoginFlow(t, { loginAfterPolls: 2 });
  const opened = await reader.open(targetUrl, { title: '鬼吹灯II' });
  assert.equal(opened.cancelled, undefined);
  assert.equal(opened.reused, false);
  assert.deepEqual(navigations, ['https://weread.qq.com/', targetUrl]);
  assert.ok(getLoginClicks() >= 1, '首页未自动弹层时应点击登录入口触发二维码');
  assert.equal(bounds.length, 0, '登录过程不应放大或恢复窗口尺寸');
  assert.ok(argsSeen[0].some((item) => item === '--window-size=460,920'));
  assert.equal(isClosed(), false);
  await reader.close();
});

test('已登录时跳过首页，直接打开目标书页', async (t) => {
  const { reader, targetUrl, navigations, bounds } = await setupLoginFlow(t, { initialLogin: true });
  const opened = await reader.open(targetUrl, { title: '鬼吹灯II' });
  assert.equal(opened.cancelled, undefined);
  assert.equal(opened.reused, false);
  assert.deepEqual(navigations, [targetUrl]);
  assert.equal(bounds.length, 0);
  await reader.close();
});

test('扫码完成前关闭窗口则取消并关闭会话', async (t) => {
  const { reader, targetUrl, navigations, isClosed } = await setupLoginFlow(t, { closeDuringScan: true });
  const opened = await reader.open(targetUrl, { title: '鬼吹灯II' });
  assert.equal(opened.cancelled, true);
  assert.equal(isClosed(), true);
  assert.deepEqual(navigations, ['https://weread.qq.com/']);
  await reader.close();
});
