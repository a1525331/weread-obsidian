import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findChrome } from '../lib/reader.js';
import { READER_EARLY_HOOK_SOURCE, READER_BOOTSTRAP_SOURCE } from '../lib/reader-bootstrap.js';

const CHROME = findChrome();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const FIXTURE = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>测试书 - 微信读书</title>
  <script>window.__fixtureConfig = {"bookId":"12345"};</script>
</head>
<body>
  <div class="readerTopBar">
    <a class="readerTopBar_title_link">测试书</a>
    <span class="readerTopBar_title_chapter">第一章 开始</span>
    <button class="readerHeaderButton">上一章</button>
    <button class="readerFooter_button">下一章</button>
  </div>
  <div class="readerControls"><div class="reader_toolbar_itemContainer"><div class="toolbarItem"><span class="toolbarItem_text">划线</span></div><div class="toolbarItem query"><span class="toolbarItem_text">AI问书</span></div></div></div>
  <div class="readerCatalog">
    <div class="readerCatalog_bookInfo_title_txt">测试书</div>
    <div class="readerCatalog_bookInfo_author">测试作者</div>
    <ul class="readerCatalog_list">
      <li class="readerCatalog_list_item _selected"><span class="readerCatalog_list_item_title_text">第一章 开始</span></li>
      <li class="readerCatalog_list_item"><span class="readerCatalog_list_item_title_text">第二章 继续</span></li>
    </ul>
  </div>
  <div class="renderTargetContainer"><div id="renderTargetContent" class="renderTargetContent"><span class="wr_absolute">正文</span></div></div>
  <div class="wr_canvasContainer"><canvas width="460" height="400"></canvas></div>
</body>
</html>`;

function cdpConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let seq = 0;
    socket.addEventListener('open', () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = ++seq;
          const timer = setTimeout(() => {
            pending.delete(id);
            rej(new Error(`CDP 超时：${method}`));
          }, 5000);
          pending.set(id, { resolve: res, reject: rej, timer });
          socket.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { try { socket.close(); } catch { /* ignore */ } },
    }));
    socket.addEventListener('message', (event) => {
      let payload;
      try { payload = JSON.parse(String(event.data)); } catch { return; }
      if (!payload.id) return;
      const item = pending.get(payload.id);
      if (!item) return;
      pending.delete(payload.id);
      clearTimeout(item.timer);
      if (payload.error) item.reject(new Error(payload.error.message || 'CDP 错误'));
      else item.resolve(payload.result || {});
    });
    socket.addEventListener('error', () => reject(new Error('CDP socket 错误')));
    socket.addEventListener('close', () => {
      for (const item of pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('CDP 连接已关闭'));
      }
      pending.clear();
    });
  });
}

test('阅读器注入脚本在最小 DOM fixture 上能启动并完成提问入队', {
  skip: !CHROME || typeof WebSocket !== 'function',
}, async (t) => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(FIXTURE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const profileDir = await mkdtemp(path.join(tmpdir(), 'weread-fixture-'));
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-proxy-server',
    `http://127.0.0.1:${port}/web/reader/fixture`,
  ], { stdio: 'ignore' });
  t.after(async () => {
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => server.close(resolve));
    await wait(250);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  });

  let debugPort = 0;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await wait(100);
    try {
      const text = await readFile(path.join(profileDir, 'DevToolsActivePort'), 'utf8');
      debugPort = Number(text.split(/\r?\n/)[0]);
      if (debugPort > 0) break;
    } catch { /* Chrome 仍在启动 */ }
  }
  if (!debugPort) {
    // 受限沙箱、无图形会话或未安装 Chrome 时，headless 进程可能无法启动。
    // 这是环境能力问题，不应伪装成 DOM 逻辑失败；其余离线测试仍会覆盖核心逻辑。
    t.skip('当前环境无法启动 headless Chrome，跳过 DOM fixture 冒烟');
    return;
  }

  let page = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((res) => res.json()).catch(() => []);
    page = list.find((item) => item.type === 'page' && /\/web\/reader\/fixture/.test(String(item.url || '')))
      || list.find((item) => item.type === 'page');
    if (page) break;
    await wait(100);
  }
  assert.ok(page, '未找到 fixture 页面');

  const cdp = await cdpConnect(page.webSocketDebuggerUrl);
  t.after(() => cdp.close());
  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, `页面脚本异常：${JSON.stringify(result.exceptionDetails || {})}`);
    return result.result?.value;
  }

  // Chrome 启动时会先出现 about:blank / 正在导航的文档；必须等 fixture 文档本身
  // 真正加载完成后再注入，否则脚本会被后续导航清掉，偶发出现 booted=false。
  let fixtureReady = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      fixtureReady = await evaluate(`document.readyState === 'complete' && location.pathname === '/web/reader/fixture' && Boolean(document.querySelector('.readerTopBar'))`) === true;
    } catch {
      fixtureReady = false;
    }
    if (fixtureReady) break;
    await wait(50);
  }
  assert.equal(fixtureReady, true, 'fixture 页面未完成加载');
  await evaluate('window.__wrDshTestHost = true;');
  await evaluate(READER_EARLY_HOOK_SOURCE);
  assert.equal(await evaluate(`Boolean(document.getElementById('wr-dsh-boot-cover'))`), false, '阅读页不应创建启动加载遮罩');
  await evaluate(READER_BOOTSTRAP_SOURCE);
  await wait(150);

  const state = JSON.parse(await evaluate(`JSON.stringify({
    booted: window.__wrDshBooted === true,
    barButtons: [...document.querySelectorAll('#wr-dsh-bar button')].map((el) => el.textContent.trim()),
    capabilities: window.__wrDshHealth?.capabilities || {},
    hasHealth: Boolean(window.__wrDshHealth),
  })`));
  assert.equal(state.booted, true);
  assert.deepEqual(state.barButtons, ['查询', 'AI问书', '样式', '书友笔记']);
  assert.equal(state.hasHealth, true);
  assert.equal(await evaluate(`window.__wrDshLocation.author`), '测试作者');
  assert.equal(state.capabilities.readingActive, true);
  assert.equal(state.capabilities.content, true);
  assert.equal(state.capabilities.toolbar, true);
  assert.equal(state.capabilities.catalog, true);
  assert.equal(state.capabilities.canvas, true);
  assert.equal(await evaluate(`document.documentElement.dataset.wrDshBg`), 'black');

  // 底栏稳定后不应每轮轮询都被重新移动（轮询 900ms，这里跨过至少一轮）。
  await evaluate(`(function () {
    window.__barMutations = 0;
    const bar = document.getElementById('wr-dsh-bar');
    window.__barMo = new MutationObserver((records) => { window.__barMutations += records.length; });
    window.__barMo.observe(bar, { childList: true });
  })()`);
  await wait(1300);
  const barMutations = await evaluate(`(function () {
    try { window.__barMo.disconnect(); } catch (error) {}
    return window.__barMutations;
  })()`);
  assert.equal(barMutations, 0, '底栏稳定后不应每轮轮询都移动按钮');
  const bootState = JSON.parse(await evaluate(`JSON.stringify({
    hasCover: Boolean(document.getElementById('wr-dsh-boot-cover')),
    earlyClass: document.documentElement.classList.contains('wr-dsh-early'),
    earlyStyle: Boolean(document.getElementById('wr-dsh-early-style')),
    readingClass: document.documentElement.classList.contains('wr-dsh-reading'),
  })`));
  assert.equal(bootState.hasCover, false, '不应存在启动加载遮罩');
  assert.equal(bootState.earlyClass, false, 'bootstrap 注入后应清理 early hook 类');
  assert.equal(bootState.earlyStyle, false, 'bootstrap 注入后应移除 early hook 样式');
  assert.equal(bootState.readingClass, true);

  // 真实鼠标事件：按下与抬起之间按钮被移走，仍应触发对应动作。
  const fontPos = JSON.parse(await evaluate(`(function () {
    const rect = document.querySelector('[data-wr-dsh-action="font"]').getBoundingClientRect();
    return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  })()`));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fontPos.x, y: fontPos.y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fontPos.x, y: fontPos.y, button: 'left', clickCount: 1 });
  await evaluate(`(function () {
    const el = document.querySelector('[data-wr-dsh-action="font"]');
    const bar = document.getElementById('wr-dsh-bar');
    if (el && bar) bar.appendChild(el);
  })()`);
  await wait(40);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fontPos.x, y: fontPos.y, button: 'left', clickCount: 1 });
  await wait(150);
  const pointerOpened = JSON.parse(await evaluate(`JSON.stringify({
    open: document.getElementById('wr-dsh-sheet')?.classList.contains('open') === true,
    title: document.querySelector('.wr-dsh-sheet-title')?.textContent || '',
  })`));
  assert.equal(pointerOpened.open, true, '按下与抬起之间按钮被移动时仍应打开面板');
  assert.equal(pointerOpened.title, '阅读样式');
  await evaluate(`document.getElementById('wr-dsh-mask').click()`);

  for (const [action, title] of [['search', '查询本书'], ['font', '阅读样式'], ['guide', 'AI问书']]) {
    await evaluate(`document.querySelector('[data-wr-dsh-action="${action}"]').click()`);
    const opened = JSON.parse(await evaluate(`JSON.stringify({
      open: document.getElementById('wr-dsh-sheet')?.classList.contains('open') === true,
      title: document.querySelector('.wr-dsh-sheet-title')?.textContent || '',
    })`));
    assert.equal(opened.open, true, `${action} 按钮应打开面板`);
    assert.equal(opened.title, title);
    await evaluate(`document.getElementById('wr-dsh-mask').click()`);
  }

  // 样式弹窗：背景颜色四项（黑色 / 白色 / 纸张 / 护眼），默认与切换。
  await evaluate(`document.querySelector('[data-wr-dsh-action="font"]').click()`);
  const bgState = JSON.parse(await evaluate(`JSON.stringify({
    labels: [...document.querySelectorAll('.wr-dsh-bg-item')].map((el) => el.textContent.trim()),
    active: document.querySelector('.wr-dsh-bg-item.on')?.dataset.wrBg || '',
    count: document.querySelectorAll('.wr-dsh-bg-item').length,
  })`));
  assert.deepEqual(bgState.labels, ['黑色', '白色', '纸张', '护眼']);
  assert.equal(bgState.count, 4);
  assert.equal(bgState.active, 'black');
  await evaluate(`document.querySelector('.wr-dsh-bg-item[data-wr-bg="paper"]').click()`);
  await wait(450);
  const paperState = JSON.parse(await evaluate(`JSON.stringify({
    attr: document.documentElement.dataset.wrDshBg,
    stored: localStorage.getItem('wrDshBg'),
    cookie: document.cookie,
    active: document.querySelector('.wr-dsh-bg-item.on')?.dataset.wrBg || '',
    lightClass: document.documentElement.classList.contains('wr-dsh-light'),
    bar: getComputedStyle(document.getElementById('wr-dsh-bar')).backgroundColor,
    sheet: getComputedStyle(document.getElementById('wr-dsh-sheet')).backgroundColor,
    text: getComputedStyle(document.querySelector('#wr-dsh-bar > button')).color,
    catalog: getComputedStyle(document.documentElement).getPropertyValue('--wr-catalog-bg').trim(),
    readerText: getComputedStyle(document.querySelector('.renderTargetContent .wr_absolute')).color,
    transition: getComputedStyle(document.getElementById('wr-dsh-bar')).transitionDuration,
    bodyBg: getComputedStyle(document.body).backgroundColor,
  })`));
  assert.equal(paperState.attr, 'paper');
  assert.equal(paperState.stored, 'paper');
  assert.equal(paperState.lightClass, false, '不再有深色/浅色模式 class');
  assert.match(paperState.cookie, /wr_theme=white/);
  assert.equal(paperState.active, 'paper');
  assert.equal(paperState.catalog, '#f5eedc');
  assert.equal(paperState.bar, 'rgb(248, 241, 223)', '底栏应跟随纸张底色');
  assert.equal(paperState.sheet, 'rgb(252, 247, 234)', '弹层应跟随纸张底色');
  assert.equal(paperState.text, 'rgb(109, 96, 73)');
  assert.equal(paperState.readerText, 'rgb(42, 36, 24)', '纸张底正文文字应为深色');
  assert.notEqual(paperState.transition, '0s', '底栏切换应有过渡动画');
  assert.equal(paperState.bodyBg, 'rgb(245, 238, 220)', '正文底色应为纸张色');
  await evaluate(`document.querySelector('.wr-dsh-bg-item[data-wr-bg="green"]').click()`);
  assert.equal(await evaluate(`document.documentElement.dataset.wrDshBg`), 'green');
  await evaluate(`window.__bgMarker = 'kept'; true`);
  await evaluate(`document.querySelector('.wr-dsh-bg-item[data-wr-bg="black"]').click()`);
  await wait(450);
  const blackState = JSON.parse(await evaluate(`JSON.stringify({
    attr: document.documentElement.dataset.wrDshBg,
    stored: localStorage.getItem('wrDshBg'),
    cookie: document.cookie,
    bar: getComputedStyle(document.getElementById('wr-dsh-bar')).backgroundColor,
    sheet: getComputedStyle(document.getElementById('wr-dsh-sheet')).backgroundColor,
    catalog: getComputedStyle(document.documentElement).getPropertyValue('--wr-catalog-bg').trim(),
    readerText: getComputedStyle(document.querySelector('.renderTargetContent .wr_absolute')).color,
  })`));
  assert.equal(blackState.attr, 'black');
  assert.equal(blackState.stored, 'black');
  assert.match(blackState.cookie, /wr_theme=white/);
  assert.equal(blackState.bar, 'rgb(23, 23, 26)', '黑色底应使用深色底栏');
  assert.equal(blackState.sheet, 'rgb(31, 31, 33)', '黑色底应使用深色弹层');
  assert.equal(blackState.catalog, '#edebe8', '黑色底目录先取反色再整体反相');
  assert.equal(blackState.readerText, 'rgb(223, 226, 232)', '黑色底正文 DOM 文字应为浅色（不能只反相画布）');
  assert.equal(await evaluate(`window.__bgMarker`), 'kept', '切换背景不应刷新页面');
  await evaluate(`document.getElementById('wr-dsh-mask').click()`);

  // 底栏弹层：再次点击同一按钮收起；点击其他底栏按钮切换；点击阅读区域收起。
  await evaluate(`document.querySelector('[data-wr-dsh-action="font"]').click()`);
  assert.equal(await evaluate(`document.getElementById('wr-dsh-sheet').classList.contains('open')`), true);
  const backdrop = JSON.parse(await evaluate(`JSON.stringify({
    maskPE: getComputedStyle(document.getElementById('wr-dsh-mask')).pointerEvents,
    wheelGuard: document.getElementById('wr-dsh-sheet').dataset.wrDshWheelGuard || '',
  })`));
  assert.equal(backdrop.maskPE, 'none', '遮罩不应拦截滚轮与页面滚动条');
  assert.equal(backdrop.wheelGuard, '1', '弹层应安装滚轮守卫，避免按钮区滚动正文');
  await evaluate(`document.querySelector('[data-wr-dsh-action="font"]').click()`);
  assert.equal(await evaluate(`document.getElementById('wr-dsh-sheet').classList.contains('open')`), false, '再次点击同一底栏按钮应收起弹层');
  await evaluate(`document.querySelector('[data-wr-dsh-action="font"]').click()`);
  await evaluate(`document.querySelector('[data-wr-dsh-action="search"]').click()`);
  const switched = JSON.parse(await evaluate(`JSON.stringify({
    open: document.getElementById('wr-dsh-sheet').classList.contains('open'),
    title: document.querySelector('.wr-dsh-sheet-title')?.textContent || '',
  })`));
  assert.equal(switched.open, true);
  assert.equal(switched.title, '查询本书', '点击其他底栏按钮应切换为对应弹层');
  const readingPoint = JSON.parse(await evaluate(`JSON.stringify({ x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) })`));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: readingPoint.x, y: readingPoint.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: readingPoint.x, y: readingPoint.y, button: 'left', clickCount: 1 });
  await wait(180);
  assert.equal(await evaluate(`document.getElementById('wr-dsh-sheet').classList.contains('open')`), false, '点击阅读区域应收起弹层');

  // 划词工具栏“问 DSH”的文字颜色与划线等其他工具项一致。
  const toolbarColors = JSON.parse(await evaluate(`JSON.stringify({
    ask: getComputedStyle(document.querySelector('.wr-dsh-ask-item .toolbarItem_text')).color,
    line: getComputedStyle(document.querySelector('.reader_toolbar_itemContainer .toolbarItem:not(.wr-dsh-ask-item) .toolbarItem_text')).color,
  })`));
  assert.equal(toolbarColors.ask, toolbarColors.line, '问 DSH 的文字颜色应与划线等工具项一致');

  // AI问书：快捷提问按“本章 / 全书”切换。
  await evaluate(`document.querySelector('[data-wr-dsh-action="guide"]').click()`);
  const quick = JSON.parse(await evaluate(`JSON.stringify({
    tabs: [...document.querySelectorAll('.wr-dsh-ask-tab')].map((el) => el.textContent.trim()),
    selected: document.querySelector('.wr-dsh-ask-tab.on')?.textContent.trim() || '',
    labels: [...document.querySelectorAll('.wr-dsh-quick-btn')].map((el) => el.textContent.trim()),
    head: (function () {
      const box = document.querySelector('.wr-dsh-ask-quick-head');
      const title = box?.querySelector('.wr-dsh-ask-quick-title');
      const tabs = box?.querySelector('.wr-dsh-ask-tabs');
      const tr = title?.getBoundingClientRect();
      const sr = tabs?.getBoundingClientRect();
      return {
        display: box ? getComputedStyle(box).display : '',
        titleInHead: Boolean(title),
        tabsInHead: Boolean(tabs),
        sameRow: Boolean(tr && sr && Math.abs((tr.top + tr.height / 2) - (sr.top + sr.height / 2)) <= 4),
      };
    })(),
  })`));
  assert.deepEqual(quick.tabs, ['本章', '全书']);
  assert.equal(quick.selected, '本章');
  assert.equal(quick.head.display, 'flex', '标题与范围切换应在同一行 flex 容器内');
  assert.equal(quick.head.titleInHead, true);
  assert.equal(quick.head.tabsInHead, true);
  assert.equal(quick.head.sameRow, true, '范围切换应与“快捷提问”标题同行显示');
  assert.equal(quick.labels.length, 6);
  assert.ok(quick.labels.includes('本章速览'));
  assert.ok(quick.labels.includes('难句解读'));
  assert.ok(!quick.labels.includes('情节梳理'));
  assert.ok(!quick.labels.includes('全书导览'));
  const bookQuick = JSON.parse(await evaluate(`(function () {
    document.querySelector('.wr-dsh-ask-tab[data-scope="book"]').click();
    return JSON.stringify({
      selected: document.querySelector('.wr-dsh-ask-tab.on')?.textContent.trim() || '',
      labels: [...document.querySelectorAll('.wr-dsh-quick-btn')].map((el) => el.textContent.trim()),
    });
  })()`));
  assert.equal(bookQuick.selected, '全书');
  assert.equal(bookQuick.labels.length, 6);
  assert.ok(bookQuick.labels.includes('全书导览'));
  assert.ok(bookQuick.labels.includes('背景资料'));
  assert.ok(!bookQuick.labels.includes('情节梳理'));
  assert.ok(!bookQuick.labels.includes('难句解读'));
  const bookPromptAsk = JSON.parse(await evaluate(`(function () {
    document.querySelector('.wr-dsh-quick-btn').click();
    return JSON.stringify(window.__wereadAskQueue.pop() || {});
  })()`));
  assert.equal(bookPromptAsk.kind, 'ai-book');
  assert.match(bookPromptAsk.q, /^请为这本书生成全书导览/);
  await evaluate(`window.__wereadAskQueue.length = 0; true`);
  await evaluate(`document.getElementById('wr-dsh-mask').click()`);

  // 划词“问 DSH”：先弹出悬浮输入框，留空则保持原来的直接提问。
  await evaluate(`(function () {
    const span = document.querySelector('.renderTargetContent .wr_absolute');
    const range = document.createRange();
    range.selectNodeContents(span);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    window.__wereadAskQueue.length = 0;
    document.querySelector('.wr-dsh-ask-item').click();
    return true;
  })()`);
  const selPop = JSON.parse(await evaluate(`JSON.stringify({
    open: document.getElementById('wr-dsh-selask')?.classList.contains('open') === true,
    queued: window.__wereadAskQueue.length,
    placeholder: document.querySelector('.wr-dsh-selask-input')?.placeholder || '',
    bg: getComputedStyle(document.getElementById('wr-dsh-selask')).backgroundColor,
    color: getComputedStyle(document.getElementById('wr-dsh-selask')).color,
    inView: (function () { const r = document.getElementById('wr-dsh-selask').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; })(),
  })`));
  assert.equal(selPop.open, true, '点击问 DSH 应先弹出悬浮输入框');
  assert.equal(selPop.queued, 0, '打开悬浮输入框时不应立即发送');
  assert.match(selPop.placeholder, /留空/);
  assert.equal(selPop.bg, 'rgb(31, 31, 33)', '悬浮输入框应使用当前黑色底配套弹层配色');
  assert.equal(selPop.color, 'rgb(230, 230, 232)');
  assert.equal(selPop.inView, true, '悬浮输入框应保持在视口内');
  await evaluate(`document.querySelector('#wr-dsh-selask .wr-dsh-primary-btn').click()`);
  const emptyAsk = JSON.parse(await evaluate(`JSON.stringify(window.__wereadAskQueue[window.__wereadAskQueue.length - 1] || null)`));
  assert.equal(emptyAsk.sel, '正文');
  assert.equal(emptyAsk.q, '', '不输入问题时按原文直接提问');
  assert.equal(emptyAsk.kind, 'selection');

  await evaluate(`(function () {
    const span = document.querySelector('.renderTargetContent .wr_absolute');
    const range = document.createRange();
    range.selectNodeContents(span);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.querySelector('.wr-dsh-ask-item').click();
    const input = document.querySelector('.wr-dsh-selask-input');
    input.value = '这句话怎么理解？';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#wr-dsh-selask .wr-dsh-primary-btn').click();
    return true;
  })()`);
  const customAsk = JSON.parse(await evaluate(`JSON.stringify(window.__wereadAskQueue[window.__wereadAskQueue.length - 1] || null)`));
  assert.equal(customAsk.sel, '正文');
  assert.equal(customAsk.q, '这句话怎么理解？');
  assert.equal(customAsk.kind, 'selection');

  await evaluate(`document.querySelector('.wr-dsh-ask-item').click()`);
  assert.equal(await evaluate(`document.getElementById('wr-dsh-selask').classList.contains('open')`), true);
  const outsideAskPoint = { x: 4, y: 120 };
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: outsideAskPoint.x, y: outsideAskPoint.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: outsideAskPoint.x, y: outsideAskPoint.y, button: 'left', clickCount: 1 });
  await wait(150);
  assert.equal(await evaluate(`document.getElementById('wr-dsh-selask').classList.contains('open')`), false, '点击悬浮输入框外应收起');
  await evaluate(`window.__wereadAskQueue.length = 0; true`);

  // 未手动选择背景时始终默认黑色，与 DSH 或原生深色/浅色无关。
  await evaluate(`localStorage.removeItem('wrDshBg'); window.__wrDshApplyTheme('native'); true`);
  assert.equal(await evaluate(`document.documentElement.dataset.wrDshBg`), 'black');
  await evaluate(`window.__wrDshApplyTheme('native'); true`);
  assert.equal(await evaluate(`document.documentElement.dataset.wrDshBg`), 'black');

  const initialNotes = JSON.parse(await evaluate(`JSON.stringify({
    exists: Boolean(document.getElementById('wr-dsh-notes-toggle')),
    role: document.getElementById('wr-dsh-notes-toggle')?.getAttribute('role') || '',
    checked: document.getElementById('wr-dsh-notes-toggle')?.getAttribute('aria-checked') || '',
  })`));
  assert.equal(initialNotes.exists, true);
  assert.equal(initialNotes.role, 'switch');
  assert.equal(initialNotes.checked, 'true');
  await evaluate(`document.getElementById('wr-dsh-notes-toggle').click()`);
  const disabledNotes = JSON.parse(await evaluate(`JSON.stringify({
    checked: document.getElementById('wr-dsh-notes-toggle').getAttribute('aria-checked'),
    off: document.documentElement.classList.contains('wr-dsh-notes-off'),
  })`));
  assert.equal(disabledNotes.checked, 'false');
  assert.equal(disabledNotes.off, true);
  await evaluate(`window.__wrDshApplyTheme('cards')`);
  assert.equal(await evaluate(`document.documentElement.dataset.wrDshTheme`), 'cards');

  const ask = JSON.parse(await evaluate(`(function () {
    document.querySelector('[data-wr-dsh-action="guide"]').click();
    const input = document.querySelector('.wr-dsh-ask-input');
    input.value = '这段话怎么理解？';
    document.querySelector('.wr-dsh-primary-btn').click();
    return JSON.stringify(window.__wereadAskQueue[window.__wereadAskQueue.length - 1] || null);
  })()`));
  assert.equal(ask.q, '这段话怎么理解？');
  assert.equal(ask.book, '测试书');
  assert.equal(ask.author, '测试作者');
  assert.equal(ask.bookId, '12345');
  assert.equal(ask.kind, 'ai-book');

  const indentState = JSON.parse(await evaluate(`(function () {
    const holder = document.createElement('div');
    holder.innerHTML = '<div data-wr-role="text">' + 'x'.repeat(5001) + '</div><p class="content">段落</p><p class="content content-center">居中</p>';
    document.body.appendChild(holder);
    return JSON.stringify({
      total: holder.querySelectorAll('.wr-dsh-indent').length,
    });
  })()`));
  assert.equal(indentState.total, 0, '插件不再注入首行缩进');

  const nativeIndent = await evaluate(`(function () {
    const style = document.createElement('style');
    style.textContent = '.readerChapterContent .content { text-indent: 2em; }';
    document.head.appendChild(style);
    const wrap = document.createElement('div');
    wrap.className = 'readerChapterContent';
    wrap.style.fontSize = '16px';
    wrap.innerHTML = '<p class="content">正文</p>';
    document.body.appendChild(wrap);
    return getComputedStyle(wrap.querySelector('p.content')).textIndent;
  })()`);
  assert.equal(nativeIndent, '32px', '插件应保留原生 text-indent，不做清零或叠加');

  // 滚动到边缘不应自动翻章；在边缘停顿后继续同向滚动才触发。
  await evaluate(`(function () {
    const spacer = document.createElement('div');
    spacer.style.height = '3000px';
    document.body.appendChild(spacer);
    window.__wereadNavQueue.length = 0;
    window.scrollTo(0, document.documentElement.scrollHeight);
    return true;
  })()`);
  await wait(30);
  await evaluate(`(function () {
    for (let i = 0; i < 4; i += 1) {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
    }
    return true;
  })()`);
  assert.equal(await evaluate('window.__wereadNavQueue.length'), 0, '刚滚到底部继续滚动不应立即翻章');
  await wait(750);
  await evaluate(`(function () {
    for (let i = 0; i < 3; i += 1) {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
    }
    return true;
  })()`);
  await wait(50);
  const edgeNav = JSON.parse(await evaluate('JSON.stringify(window.__wereadNavQueue.slice())'));
  assert.ok(edgeNav.some((item) => item.dir === 'next'), '停顿后在底部继续向下滚应触发下一章');

  const drained = JSON.parse(await evaluate('window.__wrDshDrain()'));
  assert.equal(drained.asks.length, 1);
  assert.equal(drained.asks[0].q, '这段话怎么理解？');
});
