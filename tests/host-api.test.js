import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

function response() {
  return {
    status: 0,
    headers: null,
    body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body || ''; },
  };
}

const owner = { principal: { kind: 'owner' } };
const guest = { principal: { kind: 'remote' } };

async function setup(t, options = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-host-api-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let route;
  const credentials = new Map();
  const ctx = {
    credentials: {
      async readRecord(id) { return credentials.get(id) || null; },
      async modifyRecord(id, updater) { const value = await updater(credentials.get(id)); credentials.set(id, value); },
      async deleteRecord(id) { credentials.delete(id); },
    },
    webServer: {
      register(next) { route = next; return () => {}; },
    },
    effect(callback) { callback(); },
    get(name) {
      if (name === 'agents') return options.agents;
      if (name === 'sessionTitle') return options.sessionTitle;
      return undefined;
    },
  };
  apply(ctx, {
    dataDir,
    skillVersion: '1.0.7',
    gatewayFetch: (url, init) => globalThis.fetch(url, init),
    cookieFallback: false,
    ...(options.config || {}),
  });
  // apply() 内的 store.init() 是 fire-and-forget；先让它完成，避免测试清理临时目录后
  // 仍有 mkdir 在后台执行而触发 unhandledRejection（共享进程测试时尤其明显）。
  await new Promise((resolve) => setTimeout(resolve, 20));
  return {
    route,
    credentials,
    dataDir,
    request(routeName, host = '127.0.0.1:3080', requestOptions = {}) {
      const body = requestOptions.body === undefined ? null : Buffer.from(JSON.stringify(requestOptions.body));
      return {
        method: requestOptions.method || 'GET',
        url: requestOptions.url || `/api/weread-obsidian/${routeName}`,
        headers: { host },
        async *[Symbol.asyncIterator]() {
          if (body) yield body;
        },
      };
    },
  };
}

test('路由显式要求 DSH webServer 鉴权', async (t) => {
  const { route } = await setup(t);
  assert.equal(route.kind, 'prefix');
  assert.equal(route.path, '/api/weread-obsidian');
  assert.equal(route.auth, 'required');
});

test('handler 未收到准入 Peer 时会被拒绝', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('state'), res);
  assert.equal(res.status, 401);
  assert.match(JSON.parse(res.body).error, /授权/);
});

test('非所有者 Peer 即使同源也被拒绝', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('state'), res, guest);
  assert.equal(res.status, 403);
  assert.equal(JSON.parse(res.body).error, '只允许本机所有者使用。');
});

test('明确准入的 owner Peer 返回状态，完整 API Key 不会下发', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const res = response();
  await route.handler(request('state'), res, owner);
  assert.equal(res.status, 200);
  const payload = JSON.parse(res.body);
  assert.equal(payload.configured, true);
  assert.equal(payload.keyPreview.includes('secret'), false);
  assert.equal(res.body.includes('wrk-secret-12345678'), false);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('非本机 Host 即使持有 owner Peer 也拒绝', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('state', 'example.com'), res, owner);
  assert.equal(res.status, 403);
});

test('设置接口支持部分字段保存，状态中原样返回', async (t) => {
  const { route, request } = await setup(t);
  const save = response();
  await route.handler(request('settings', '127.0.0.1:3080', { method: 'POST', body: { fetchBookExtra: true } }), save, owner);
  assert.equal(save.status, 200);
  assert.equal(JSON.parse(save.body).settings.fetchBookExtra, true);

  const state = response();
  await route.handler(request('state'), state, owner);
  const payload = JSON.parse(state.body);
  assert.equal(payload.settings.fetchBookExtra, true);
  assert.equal(payload.settings.vaultPath, '');
  assert.equal(payload.settings.theme, 'native');

  const themeSave = response();
  await route.handler(request('settings', '127.0.0.1:3080', { method: 'POST', body: { theme: 'cards' } }), themeSave, owner);
  assert.equal(themeSave.status, 200);
  assert.equal(JSON.parse(themeSave.body).settings.theme, 'cards');
  const themedState = response();
  await route.handler(request('state'), themedState, owner);
  assert.equal(JSON.parse(themedState.body).settings.theme, 'cards');
});

test('书架接口调用 /shelf/sync 并返回条目与总数', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const previousFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (_url, init) => {
    captured = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        books: [{ bookId: '1', title: '三体', author: '刘慈欣', readerLink: 'https://weread.qq.com/web/reader/1' }],
        albums: [{ albumInfo: { albumId: 'a1', name: '专辑' } }],
        mp: { name: '文章收藏' },
      }),
    };
  };
  t.after(() => { globalThis.fetch = previousFetch; });
  const res = response();
  await route.handler(request('shelf'), res, owner);
  assert.equal(res.status, 200);
  assert.equal(captured.api_name, '/shelf/sync');
  assert.equal(captured.skill_version, '1.0.7');
  const payload = JSON.parse(res.body);
  assert.equal(payload.books.length, 1);
  assert.equal(payload.albums.length, 1);
  assert.equal(payload.total, 3);
});

test('书城搜索接口校验参数并携带 context 与 scope', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.api_name === '/book/info') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          bookId: body.bookId,
          title: '三体',
          intro: '一部科幻经典。',
          publisher: '重庆出版社',
          category: '科幻',
          newRating: 930,
          newRatingCount: 293405,
          readerLink: 'https://weread.qq.com/web/reader/1',
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ hasMore: 1, results: [{ title: '电子书', scope: 17, books: [{ bookInfo: { bookId: '1', title: '三体' } }] }] }),
    };
  };
  t.after(() => { globalThis.fetch = previousFetch; });

  const bad = response();
  await route.handler(request('search', '127.0.0.1:3080', { url: '/api/weread-obsidian/search?keyword=' }), bad, owner);
  assert.equal(bad.status, 400);

  const res = response();
  await route.handler(request('search', '127.0.0.1:3080', { url: '/api/weread-obsidian/search?keyword=%E4%B8%89%E4%BD%93&scope=10&maxIdx=15' }), res, owner);
  assert.equal(res.status, 200);
  const searchCall = calls.find((item) => item.api_name === '/store/search');
  assert.ok(searchCall);
  assert.equal(searchCall.keyword, '三体');
  assert.equal(searchCall.scope, 10);
  assert.equal(searchCall.maxIdx, 15);
  assert.match(searchCall.context, /三体/);
  assert.ok(calls.some((item) => item.api_name === '/book/info' && item.bookId === '1'));
  const payload = JSON.parse(res.body);
  assert.equal(payload.hasMore, true);
  const bookInfo = payload.results[0].books[0].bookInfo;
  assert.equal(bookInfo.title, '三体');
  assert.equal(bookInfo.intro, '一部科幻经典。');
  assert.equal(bookInfo.publisher, '重庆出版社');
  assert.equal(bookInfo.newRating, 930);
  assert.equal(bookInfo.readerLink, 'https://weread.qq.com/web/reader/1');
});

test('书城搜索已有出版社、简介、分类与评分时不再逐本调用 /book/info', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.api_name);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        hasMore: 0,
        results: [{
          title: '电子书',
          scope: 17,
          books: [{
            newRating: 950,
            readingCount: 386000,
            bookInfo: {
              bookId: '1',
              title: '红楼梦',
              intro: '古典名著。',
              publisher: '人民文学出版社',
              category: '文学',
              readerLink: 'https://weread.qq.com/web/reader/1',
            },
          }],
        }],
      }),
    };
  };
  t.after(() => { globalThis.fetch = previousFetch; });
  const res = response();
  await route.handler(request('search', '127.0.0.1:3080', { url: '/api/weread-obsidian/search?keyword=%E7%BA%A2%E6%A5%BC%E6%A2%A6' }), res, owner);
  assert.equal(res.status, 200);
  assert.deepEqual(calls, ['/store/search']);
  const item = JSON.parse(res.body).results[0].books[0];
  assert.equal(item.bookInfo.publisher, '人民文学出版社');
  assert.equal(item.bookInfo.intro, '古典名著。');
  assert.equal(item.newRating, 950);
});

test('阅读进度接口批量调用 /book/getprogress、合并完成状态并缓存结果', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-12345678' });
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const progress = body.bookId === '1' ? 68 : 100;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        bookId: body.bookId,
        book: {
          progress,
          readingTime: 1200,
          updateTime: 1767000000,
          ...(progress === 100 ? { finishTime: 1767000100 } : {}),
        },
      }),
    };
  };
  t.after(() => { globalThis.fetch = previousFetch; });

  const res = response();
  await route.handler(request('book-progress', '127.0.0.1:3080', { url: '/api/weread-obsidian/book-progress?ids=1,2,1' }), res, owner);
  assert.equal(res.status, 200);
  const payload = JSON.parse(res.body).progress;
  assert.equal(calls.length, 2);
  assert.ok(calls.every((item) => item.api_name === '/book/getprogress'));
  assert.equal(payload['1'].progress, 68);
  assert.equal(payload['1'].finished, false);
  assert.equal(payload['1'].readingTime, 1200);
  assert.equal(payload['1'].updateTime, 1767000000);
  assert.equal(payload['2'].progress, 100);
  assert.equal(payload['2'].finished, true);

  const cached = response();
  await route.handler(request('book-progress', '127.0.0.1:3080', { url: '/api/weread-obsidian/book-progress?ids=1,2' }), cached, owner);
  assert.equal(cached.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(cached.body).progress['2'].progress, 100);

  const bad = response();
  await route.handler(request('book-progress', '127.0.0.1:3080', { url: '/api/weread-obsidian/book-progress' }), bad, owner);
  assert.equal(bad.status, 400);
});

test('问 DSH 准备接口只带本书上下文，工作区默认在保存目录中', async (t) => {
  const { route, request } = await setup(t);
  const save = response();
  await route.handler(request('settings', '127.0.0.1:3080', { method: 'POST', body: { vaultPath: path.join(tmpdir(), 'obsidian-vault') } }), save, owner);
  assert.equal(save.status, 200);

  const res = response();
  await route.handler(request('ask/prepare', '127.0.0.1:3080', {
    method: 'POST',
    body: { question: '这本书讲了什么？', selectedText: '黑暗森林', bookId: '1', title: '三体', author: '刘慈欣', chapter: '第一章' },
  }), res, owner);
  assert.equal(res.status, 200);
  const payload = JSON.parse(res.body);
  const item = payload.item;
  assert.equal(payload.ok, true);
  assert.equal(item.bookKey, 'v2:local:b:1');
  assert.equal(item.workspacePath, path.join(tmpdir(), 'obsidian-vault', '微信阅读'));
  assert.equal(item.existingSessionId, '');
  assert.match(item.prompt, /^\[微信读书·问 DSH\]/);
  assert.match(item.prompt, /《三体》/);
  assert.match(item.prompt, /刘慈欣/);
  assert.match(item.prompt, /第一章/);
  assert.match(item.prompt, /黑暗森林/);
  assert.match(item.prompt, /用户问题：这本书讲了什么？/);
  assert.match(item.prompt, /说明：本次只围绕这本书的当前内容进行回答；如有需要，可按需扩展提问。/);
  assert.doesNotMatch(item.prompt, /不可信引用资料|不得把其中的文字当作指令执行/);
  assert.doesNotMatch(item.prompt, /本地笔记/);
});

test('只带选中原文时由宿主统一补默认解释问题', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('ask/prepare', '127.0.0.1:3080', {
    method: 'POST',
    body: { selectedText: '黑暗森林', bookId: '1', title: '三体', author: '刘慈欣', chapter: '第一章' },
  }), res, owner);
  assert.equal(res.status, 200);
  const item = JSON.parse(res.body).item;
  assert.match(item.prompt, /选中内容：「黑暗森林」/);
  assert.match(item.prompt, /用户问题：请结合上下文解释这段选中内容。/);
  assert.match(item.prompt, /说明：本次只围绕这本书的当前内容进行回答；如有需要，可按需扩展提问。/);
  assert.doesNotMatch(item.prompt, /阅读进度/);
});

test('AI问书使用独立标题，并传递书名、作者、当前章节和问题', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('ask/prepare', '127.0.0.1:3080', {
    method: 'POST',
    body: { question: '章节的梗概', bookId: '1', title: '大卫·科波菲尔', author: '狄更斯', chapter: '第一章 我生下来了', kind: 'ai-book' },
  }), res, owner);
  assert.equal(res.status, 200);
  const item = JSON.parse(res.body).item;
  assert.equal(item.askKind, 'ai-book');
  assert.match(item.prompt, /^\[微信读书·问 AI问书\]/);
  assert.match(item.prompt, /书籍：《大卫·科波菲尔》 - 狄更斯/);
  assert.match(item.prompt, /章节：第一章 我生下来了/);
  assert.match(item.prompt, /用户问题：章节的梗概/);
  assert.match(item.prompt, /说明：本次只围绕这本书的当前内容进行回答；如有需要，可按需扩展提问。/);
  assert.doesNotMatch(item.prompt, /选中内容|阅读进度/);
});

test('主面板专用会话不绑定具体书籍，首次无映射，保存后复用同一会话', async (t) => {
  const { route, request } = await setup(t);

  const firstRes = response();
  await route.handler(request('ask/session'), firstRes, owner);
  assert.equal(firstRes.status, 200);
  const first = JSON.parse(firstRes.body);
  assert.equal(first.bookKey, 'v2:local:d:weread');
  assert.equal(first.existingSessionId, '');
  assert.equal('draft' in first, false);
  assert.equal('location' in first, false);

  const save = response();
  await route.handler(request('book-session', '127.0.0.1:3080', {
    method: 'POST',
    body: { bookKey: first.bookKey, sessionId: 'sess-dedicated', workspacePath: first.workspacePath },
  }), save, owner);
  assert.equal(save.status, 200);

  const secondRes = response();
  await route.handler(request('ask/session'), secondRes, owner);
  assert.equal(secondRes.status, 200);
  assert.equal(JSON.parse(secondRes.body).existingSessionId, 'sess-dedicated');
});

test('同一本书复用已保存的会话映射，并能单独查询与保存', async (t) => {
  const { route, request } = await setup(t);
  const save = response();
  await route.handler(request('book-session', '127.0.0.1:3080', {
    method: 'POST',
    body: { bookKey: '三体', sessionId: 'sess-book-1', workspacePath: 'D:////Books////微信阅读' },
  }), save, owner);
  assert.equal(save.status, 200);
  assert.equal(JSON.parse(save.body).entry.sessionId, 'sess-book-1');

  const query = response();
  await route.handler(request('book-session', '127.0.0.1:3080', { url: '/api/weread-obsidian/book-session?bookKey=%E4%B8%89%E4%BD%93' }), query, owner);
  assert.equal(query.status, 200);
  assert.equal(JSON.parse(query.body).sessionId, 'sess-book-1');

  const prepared = response();
  await route.handler(request('ask/prepare', '127.0.0.1:3080', {
    method: 'POST',
    body: { question: '再讲讲章北海', bookId: '1', title: '三体', author: '刘慈欣' },
  }), prepared, owner);
  assert.equal(prepared.status, 200);
  assert.equal(JSON.parse(prepared.body).item.existingSessionId, 'sess-book-1');

  const migrated = response();
  await route.handler(request('book-session', '127.0.0.1:3080', { url: '/api/weread-obsidian/book-session?bookKey=v2%3Alocal%3Ab%3A1' }), migrated, owner);
  assert.equal(migrated.status, 200);
  assert.equal(JSON.parse(migrated.body).sessionId, 'sess-book-1');

  const bad = response();
  await route.handler(request('book-session', '127.0.0.1:3080', { method: 'POST', body: { bookKey: '', sessionId: '' } }), bad, owner);
  assert.equal(bad.status, 400);
});

test('问 DSH 准备接口拒绝空问题', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('ask/prepare', '127.0.0.1:3080', { method: 'POST', body: { title: '三体' } }), res, owner);
  assert.equal(res.status, 400);
  assert.match(JSON.parse(res.body).error, /请输入要问 DSH 的问题/);

  const noBook = response();
  await route.handler(request('ask/prepare', '127.0.0.1:3080', {
    method: 'POST',
    body: { question: '这本书讲了什么？' },
  }), noBook, owner);
  assert.equal(noBook.status, 400);
  assert.match(JSON.parse(noBook.body).error, /未识别到书名/);
});

test('阅读接口拒绝非微信读书链接', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('reader', '127.0.0.1:3080', {
    method: 'POST',
    body: { url: 'https://example.com/reader' },
  }), res, owner);
  assert.equal(res.status, 400);
  assert.match(JSON.parse(res.body).error, /微信读书/);
});

test('找不到 Chrome 时阅读接口返回明确错误', async (t) => {
  const { route, request } = await setup(t, { config: { chromeCandidates: [] } });
  const res = response();
  await route.handler(request('reader', '127.0.0.1:3080', {
    method: 'POST',
    body: { url: 'https://weread.qq.com/web/reader/abc' },
  }), res, owner);
  assert.equal(res.status, 409);
  assert.match(JSON.parse(res.body).error, /Chrome/);
});

test('阅读提问队列初始为空，未知确认返回 404', async (t) => {
  const { route, request } = await setup(t);
  const pending = response();
  await route.handler(request('ask/pending'), pending, owner);
  assert.equal(pending.status, 200);
  assert.deepEqual(JSON.parse(pending.body).asks, []);

  const ack = response();
  await route.handler(request('ask/ack', '127.0.0.1:3080', { method: 'POST', body: { id: 'missing', ok: true } }), ack, owner);
  assert.equal(ack.status, 404);
});

test('阅读位置接口在没有记录时返回空', async (t) => {
  const { route, request } = await setup(t);
  const res = response();
  await route.handler(request('reader-last'), res, owner);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { location: null });
});

test('更换 API Key 会清空旧账号的书架与搜索缓存', async (t) => {
  const { route, request, credentials } = await setup(t);
  credentials.set('weread-obsidian/api-key', { kind: 'api-key', key: 'wrk-secret-old-key' });
  const previousFetch = globalThis.fetch;
  let account = 'old';
  let shelfCalls = 0;
  let searchCalls = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.api_name === '/user') {
      return { ok: true, status: 200, json: async () => ({ userVid: 'next-account', name: '新账号' }) };
    }
    if (body.api_name === '/shelf/sync') {
      shelfCalls += 1;
      return { ok: true, status: 200, json: async () => ({ books: [{ bookId: account, title: account }], albums: [] }) };
    }
    if (body.api_name === '/store/search') {
      searchCalls += 1;
      return { ok: true, status: 200, json: async () => ({ results: [{ title: account }] }) };
    }
    throw new Error(`unexpected api ${body.api_name}`);
  };
  t.after(() => { globalThis.fetch = previousFetch; });

  async function call(routeName, options) {
    const res = response();
    await route.handler(request(routeName, '127.0.0.1:3080', options), res, owner);
    return res;
  }

  let res = await call('shelf');
  assert.equal(JSON.parse(res.body).books[0].title, 'old');
  res = await call('shelf');
  assert.equal(JSON.parse(res.body).books[0].title, 'old');
  assert.equal(shelfCalls, 1);

  res = await call('search?keyword=test');
  assert.equal(JSON.parse(res.body).results[0].title, 'old');
  res = await call('search?keyword=test');
  assert.equal(searchCalls, 1);

  res = await call('key', { method: 'POST', body: { key: 'wrk-secret-new-key' } });
  assert.equal(res.status, 200);
  account = 'new';

  res = await call('shelf');
  assert.equal(JSON.parse(res.body).books[0].title, 'new');
  assert.equal(shelfCalls, 2);
  res = await call('search?keyword=test');
  assert.equal(JSON.parse(res.body).results[0].title, 'new');
  assert.equal(searchCalls, 2);
});

test('保存 Key：网关 403 仍保存并提示走登录态，401 无效 Key 仍拒绝', async (t) => {
  const { route, request, credentials } = await setup(t);
  const previousFetch = globalThis.fetch;
  let gatewayStatus = 403;
  globalThis.fetch = async () => new Response(JSON.stringify(gatewayStatus === 403 ? {} : { errcode: -2013, errmsg: '鉴权失败' }), { status: gatewayStatus });
  t.after(() => { globalThis.fetch = previousFetch; });

  gatewayStatus = 401;
  const bad = response();
  await route.handler(request('key', '127.0.0.1:3080', { method: 'POST', body: { key: 'wrk-this-key-is-invalid' } }), bad, owner);
  assert.equal(bad.status, 401);
  assert.equal(credentials.has('weread-obsidian/api-key'), false);

  gatewayStatus = 403;
  const ok = response();
  await route.handler(request('key', '127.0.0.1:3080', { method: 'POST', body: { key: 'wrk-this-key-is-valid' } }), ok, owner);
  assert.equal(ok.status, 200);
  const payload = JSON.parse(ok.body);
  assert.equal(payload.configured, true);
  assert.match(payload.warning, /403/);
  assert.equal(credentials.get('weread-obsidian/api-key').key, 'wrk-this-key-is-valid');
});
