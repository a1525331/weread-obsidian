import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('浏览器模块注册 sidebar.panellist 与 main', async () => {
  let definition;
  globalThis.window = {
    __ModuleLoader__: {
      load(value) { definition = value; },
    },
    localStorage: {
      getItem() { return null; },
      setItem() {},
    },
  };
  await import(`../client.js?test=${Date.now()}`);
  assert.equal(definition.id, 'weread-obsidian');
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useMemo: (fn) => fn(),
    memo: (component) => component,
    useRef: (value) => ({ current: value }),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  };
  const plugin = definition.factory((id) => {
    assert.equal(id, 'react');
    return React;
  });
  assert.deepEqual(plugin.inject, ['slots']);
  const registrations = [];
  const ctx = {
    slots: {
      inject(name, callback) { registrations.push({ phase: 'inject', name, callback }); },
      register(entry, component) { registrations.push({ phase: 'register', entry, component }); },
    },
  };
  plugin.apply(ctx);
  assert.equal(registrations.filter((item) => item.phase === 'inject').length, 2);
  for (const item of registrations.filter((entry) => entry.phase === 'inject')) item.callback();
  const main = registrations.find((item) => item.entry?.name === 'main');
  const sidebar = registrations.find((item) => item.entry?.name === 'sidebar.panellist');
  assert.equal(main.entry.key, 'weread-obsidian');
  assert.equal(sidebar.entry.id, 'weread-obsidian');
  assert.equal(sidebar.entry.label, '微读&DSH');

  const tree = main.component();
  const texts = [];
  const classes = [];
  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node && typeof node === 'object') {
      if (node.props?.className) classes.push(node.props.className);
      if (node.children) walk(node.children);
      return;
    }
    if (typeof node === 'string') texts.push(node);
  };
  walk(tree);
  assert.ok(classes.some((name) => name.includes('wob-config-strip')));
  assert.ok(classes.some((name) => name.includes('wob-main-tabs')));
  assert.ok(classes.some((name) => name.includes('wob-statusbar')));
  assert.ok(classes.some((name) => name.includes('wob-head')));
  assert.ok(texts.includes('记录'));
  assert.ok(texts.includes('书架 / 书城'));
  assert.ok(texts.includes('连接与导出'));
  assert.ok(texts.includes('打开问 DSH 会话'));
  assert.ok(texts.includes('WXR•DSH'));
  assert.ok(!classes.some((name) => name.includes('wob-brand-mark')));

  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(source, /className: 'wob-overview'/);
  assert.match(source, /wob-rank-meter/);
  assert.match(source, /wob-table-responsive/);
  assert.match(source, /wob-shelf-pager/);
  assert.match(source, /className: 'wob-head'/);
  assert.match(source, /wob-head \.wob-config-strip/);
  assert.match(source, /wob-main-tabbar\{display:flex;align-items:center;justify-content:space-between/);
  assert.ok(source.includes(':is(body[data-ds-dark-theme], html[data-ds-dark-theme], html[data-theme="dark"], body[data-theme="dark"]) .wob-root[data-theme="cards"]'));
  assert.match(source, /--wob-page-bg:#090e19/);
  assert.match(source, /--wob-page-bg:#141518/);
  assert.match(source, /function NotebookTab/);
  assert.match(source, /className: 'wob-notebook-tab'/);
  assert.match(source, /className: 'wob-notebook-head'/);
  assert.match(source, /changeMainTab\('notebook'\)/);
  assert.equal((source.match(/h\(NotebookOverviewMemo, \{ snapshot \}\)/g) || []).length, 1);
  assert.equal((source.match(/h\(BooksSectionMemo, \{ snapshot \}\)/g) || []).length, 1);
  assert.equal((source.match(/h\(RecommendSection, \{ snapshot, embedded: true \}\)/g) || []).length, 1);
  assert.doesNotMatch(source, /RecommendSectionMemo/);
  assert.match(source, /className: 'wob-store-bar'/);
  assert.match(source, /wob-store-tabs/);
  assert.ok(source.includes("}, '个性化推荐')"));
  assert.doesNotMatch(source, /wob-status-current/);
  assert.doesNotMatch(source, /wob-continue-btn/);
  assert.doesNotMatch(source, /continueReading/);
  assert.doesNotMatch(source, /className: 'wob-controls'/);
  assert.doesNotMatch(source, /className: 'wob-bars'/);
  assert.doesNotMatch(source, /className: 'wob-split-bar'/);
  assert.match(source, /function openWeReadAskSession/);
  assert.match(source, /api\('ask\/session'\)/);
  assert.match(source, /原会话未能打开；已保留原会话映射，未新建会话/);
  assert.doesNotMatch(source, /api\('reader-last'\)/);
  assert.doesNotMatch(source, /prepared\.draft/);
  assert.doesNotMatch(source, /wob-reading-chip/);
  assert.doesNotMatch(source, /function AskDialog/);
  assert.doesNotMatch(source, /wob-modal-mask/);
  assert.doesNotMatch(source, /wob-ask-card/);
  assert.doesNotMatch(source, /原会话未能打开，已新建会话/);
  assert.match(source, /function SearchResults\(\{ search, shelfBookIds, onOpenBook, onPageChange \}\)/);
  assert.match(source, /wob-search-pager/);
  assert.match(source, /wob-search-shelf-badge/);
  assert.match(source, /已在书架/);
  assert.match(source, /function byRecentReading/);
  assert.match(source, /slice\(0, 3\)/);
  assert.doesNotMatch(source, /wob-brand-mark/);
  assert.doesNotMatch(source, /h\('h1', null, '微信读书'\)/);
  assert.match(source, /wob\.shelfSort/);
  assert.match(source, /wob-shelf-tools/);
  assert.doesNotMatch(source, /加载更多|onLoadMore|loadMoreSearch/);
  assert.match(source, /\.wob-root\[data-theme="native"\] \.wob-now-row\{[^}]*padding:10px 12px/);
  assert.match(source, /\.wob-root\[data-theme="native"\] \.wob-lib-card\{[^}]*padding:10px 12px/);
  assert.match(source, /function bookReadingState/);
  assert.match(source, /function bookReadDate/);
  assert.match(source, /label: '已读完'/);
  assert.match(source, /label: '在读'/);
  assert.match(source, /label: '未读'/);
  assert.match(source, /最近阅读 \$\{date\}/);
  assert.match(source, /book-progress\?ids=/);
  assert.match(source, /wob-lib-date/);
  assert.match(source, /newRating \?\? book\?\.bookInfo\?\.newRating/);
  assert.match(source, /Number\(rawInfo\.newRating\) > 0 \? rawInfo\.newRating : item\?\.newRating/);
  assert.match(source, /rawInfo\.publisher \|\| item\?\.publisher/);
  assert.match(source, /rawInfo\.intro \|\| item\?\.intro/);
  assert.match(source, /\.wob-root\[data-theme="native"\] \.wob-head\{margin:0;background:transparent/);
  assert.match(source, /\.wob-root\[data-theme="native"\] \.wob-head \.wob-config-strip\{padding:0;background:transparent/);
  assert.match(source, /\.wob-root\[data-theme="native"\] \.wob-main-tabbar\{padding:0;min-height:44px;gap:4px 16px;background:transparent/);
  assert.match(source, /setPage\(1\);\s*\},\s*\[fetchedAt, sortMode\]\)/);
  assert.match(source, /function ProgressRing\(\{ value, status = 'reading' \}\)/);
  assert.match(source, /className: `wob-ring ring-\$\{ringStatus\}`/);
  assert.equal((source.match(/h\(ProgressRing, \{ value: state\.progress, status: state\.status \}\)/g) || []).length, 2);
  assert.match(source, /\.wob-root \.wob-ring\{width:44px;height:44px;background:conic-gradient\(var\(--wob-ring-arc,var\(--wob-accent\)\) var\(--wob-ring,0deg\),var\(--wob-ring-track,var\(--wob-line\)\) 0\)\}/);
  assert.match(source, /\.wob-root \.wob-ring\.ring-reading\{--wob-ring-arc:#2f6feb;--wob-ring-track:#dbe5f7;--wob-ring-bg:#eef4ff;--wob-ring-text:#1f56b8\}/);
  assert.match(source, /\.wob-root \.wob-ring\.ring-finished\{--wob-ring-arc:#2f9e67;--wob-ring-track:#d7ece0;--wob-ring-bg:#eaf6ef;--wob-ring-text:#1f7a4d\}/);
  assert.match(source, /\.wob-root \.wob-ring\.ring-unread\{--wob-ring-arc:#c5ccd6;--wob-ring-track:#eef1f5;--wob-ring-bg:transparent;--wob-ring-text:#6b7280\}/);
  assert.match(source, /html\[data-theme="dark"\], body\[data-theme="dark"\]\) \.wob-root \.wob-ring\.ring-reading\{--wob-ring-arc:#7fb1ff/);
  assert.match(source, /html\[data-theme="dark"\], body\[data-theme="dark"\]\) \.wob-root \.wob-ring\.ring-finished\{--wob-ring-arc:#5cc593/);
  assert.match(source, /html\[data-theme="dark"\], body\[data-theme="dark"\]\) \.wob-root \.wob-ring\.ring-unread\{--wob-ring-arc:#556172/);
  assert.match(source, /\.wob-root \.wob-lib-side\{width:44px\}/);
  assert.match(source, /result\?\.cancelled/);
  assert.match(source, /已取消登录，阅读窗口已关闭。/);
});
