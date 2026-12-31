import test from 'node:test';
import assert from 'node:assert/strict';
import { createCookieFallback } from '../lib/cookie-fallback.js';
import { WeReadGateway } from '../lib/gateway.js';

function response(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

const session = { header: 'wr_vid=1; wr_skey=abc', vid: '1', skey: 'abc' };

test('Cookie 通道把 /user/notebooks 映射成原有结构', async () => {
  const fallback = createCookieFallback({
    getSession: async () => session,
    fetchImpl: async () => response({
      totalBookCount: 1,
      books: [{ bookId: 'b1', book: { title: '书', author: '作者' }, sort: 12, readingProgress: 30, reviewCount: 2, noteCount: 3, bookmarkCount: 4 }],
    }),
  });
  const result = await fallback.call({ api_name: '/user/notebooks', count: 100 });
  assert.equal(result.hasMore, 0);
  assert.equal(result.books[0].book.title, '书');
  assert.equal(result.books[0].reviewCount, 2);
  assert.equal(result.books[0].sort, 12);
});

test('网关 403 时自动走 Cookie 兜底', async () => {
  let fallbackCalls = 0;
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    fetchImpl: async () => new Response('', { status: 403 }),
    fallback: {
      async call(body) {
        fallbackCalls += 1;
        assert.equal(body.api_name, '/book/bookmarklist');
        return { chapters: [{ uid: 1 }], updated: [] };
      },
    },
  });
  const result = await gateway.call({ api_name: '/book/bookmarklist', bookId: 'b1' });
  assert.equal(fallbackCalls, 1);
  assert.equal(result.chapters[0].uid, 1);
});

test('Cookie 通道遇到错误响应返回 null，保留网关原始错误', async () => {
  const fallback = createCookieFallback({
    getSession: async () => session,
    fetchImpl: async () => response({ errCode: -2012, errMsg: '登录超时' }),
  });
  assert.equal(await fallback.call({ api_name: '/user' }), null);
});

test('bookmarklist 用桌面 UA 与 reader Referer，空对象按失败处理', async () => {
  const seen = [];
  const fallback = createCookieFallback({
    getSession: async () => session,
    fetchImpl: async (url, init) => {
      seen.push({ url: String(url), headers: init.headers });
      return response({ synckey: 1, updated: [{ chapterUid: 7, chapterName: '第七章', markText: '划线' }] });
    },
  });
  const result = await fallback.call({ api_name: '/book/bookmarklist', bookId: 'b1' });
  assert.match(seen[0].headers.Referer, /\/web\/reader\//);
  assert.match(seen[0].headers['User-Agent'], /Chrome/);
  assert.equal(result.chapters[0].title, '第七章');

  const empty = createCookieFallback({
    getSession: async () => session,
    fetchImpl: async () => response({}),
  });
  assert.equal(await empty.call({ api_name: '/book/bookmarklist', bookId: 'b1' }), null);
});

test('review/list/mine 携带 mine/userVid 参数并返回原结构', async () => {
  let requested = '';
  const fallback = createCookieFallback({
    getSession: async () => session,
    fetchImpl: async (url) => {
      requested = String(url);
      return response({ reviews: [{ reviewId: 'r1', review: { reviewId: 'r1', content: '想法' } }], synckey: 9, hasMore: 0 });
    },
  });
  const result = await fallback.call({ api_name: '/review/list/mine', bookid: 'b1', synckey: 0, count: 100 });
  const url = new URL(requested);
  assert.equal(url.searchParams.get('mine'), '1');
  assert.equal(url.searchParams.get('listType'), '11');
  assert.equal(url.searchParams.get('userVid'), '1');
  assert.equal(url.searchParams.get('bookId'), 'b1');
  assert.equal(result.reviews[0].review.reviewId, 'r1');
});

test('shelf 与 search 映射成原有结构', async () => {
  const fallback = createCookieFallback({
    getSession: async () => session,
    fetchImpl: async (url) => {
      if (String(url).includes('/web/shelf/sync')) {
        return response({
          books: [{ bookId: 'b1', title: '书' }],
          bookProgress: [{ bookId: 'b1', progress: 45, updateTime: 1700000000 }],
          lectureBooks: [{ albumInfo: { albumId: 'a1' } }],
          mp: { show: 1 },
          archive: [{ bookId: 'b2' }],
        });
      }
      return response({ books: [{ bookInfo: { bookId: 'b1', title: '书' }, searchIdx: 1, readingCount: 20 }], hasMore: 1, totalCount: 3 });
    },
  });
  const shelf = await fallback.call({ api_name: '/shelf/sync' });
  assert.equal(shelf.books[0].readingProgress, 45);
  assert.equal(shelf.albums.length, 1);
  assert.equal(shelf.mp.show, 1);
  assert.equal(shelf.archive.length, 1);

  const search = await fallback.call({ api_name: '/store/search', keyword: '三体', scope: 10, maxIdx: 0 });
  assert.equal(search.results[0].books[0].searchIdx, 1);
  assert.equal(search.hasMore, true);
  assert.equal(search.results[0].title, '电子书');
});

test('supports 标记可兜底的接口', async () => {
  const fallback = createCookieFallback({ getSession: async () => session, fetchImpl: async () => response({}) });
  assert.equal(fallback.supports('/book/bookmarklist'), true);
  assert.equal(fallback.supports('/readdata/detail'), false);
  assert.equal(fallback.supports('/book/readinfo'), false);
  assert.equal(fallback.supports('/book/recommend'), false);
  assert.equal(await fallback.call({ api_name: '/readdata/detail', mode: 'weekly' }), null);
});

test('网关 403 且接口没有 Cookie 通道时抛 fallback-unsupported', async () => {
  const gateway = new WeReadGateway({
    apiKey: 'wrk-test-key',
    fetchImpl: async () => new Response('', { status: 403 }),
    fallback: {
      supports: () => false,
      call: async () => { throw new Error('不应该被调用'); },
    },
  });
  await assert.rejects(
    () => gateway.call({ api_name: '/readdata/detail', mode: 'weekly' }),
    (error) => error.code === 'fallback-unsupported',
  );
  assert.equal(gateway.fallbackUsed, false);
});
