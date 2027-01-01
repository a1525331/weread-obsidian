import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PluginStore } from '../lib/store.js';
import { SyncManager } from '../lib/sync.js';

function notebook() {
  return {
    bookId: 'book-1',
    book: { bookId: 'book-1', title: '测试书', author: '作者', readerLink: 'https://weread.qq.com/example' },
    reviewCount: 1,
    noteCount: 1,
    bookmarkCount: 0,
    readingProgress: 45,
    markedStatus: 0,
    sort: 1767225600,
  };
}

function previousSnapshot() {
  const item = notebook();
  return {
    exportedAt: new Date().toISOString(),
    notebooksMeta: { totalBookCount: 1, totalNoteCount: 2 },
    notebooks: [item],
    noteDetails: [{
      bookId: 'book-1',
      title: '测试书',
      bookmarkList: { updated: [{ bookmarkId: 'old-mark', markText: '旧划线' }] },
      mineReviews: [{ review: { reviewId: 'old-review', content: '旧想法' } }],
      readInfo: { readingTime: 10 },
    }],
    reading: {},
    recommend: {},
    errors: [],
  };
}

function fakeGateway(calls) {
  return {
    upgradeInfo: null,
    async call(payload, options = {}) {
      calls.push({ payload, options });
      switch (payload.api_name) {
        case '/user': return { userVid: 7, name: '测试账号' };
        case '/readdata/detail': return { readDays: 1, totalReadTime: 3600, dayAverageReadTime: 3600 };
        case '/user/notebooks': return { books: [notebook()], totalBookCount: 1, totalNoteCount: 2, hasMore: 0 };
        case '/book/bookmarklist': return { updated: [{ bookmarkId: 'new-mark', markText: '新划线' }] };
        case '/review/list/mine': return { reviews: [{ review: { reviewId: 'new-review', content: '新想法' } }], hasMore: 0, synckey: 0 };
        case '/book/readinfo': return { readingTime: 7200, showDetail: 1, readDetail: { totalReadDay: 2, data: [{ readDate: 1767225600, readTime: 7200 }] } };
        case '/book/recommend':
          assert.ok(options.context);
          return { books: [] };
        default: throw new Error(`未知接口 ${payload.api_name}`);
      }
    },
  };
}

test('增量同步跳过笔记正文但刷新单书阅读明细，强制全量时重新抓正文', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-sync-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new PluginStore(dataDir);
  await store.init();
  await store.saveSettings({ currentUserVid: '7', vaultPath: '' });
  await store.saveSnapshot('7', previousSnapshot(), 'old');
  const calls = [];
  const manager = new SyncManager({ store, getGateway: async () => fakeGateway(calls), concurrency: 3, fullRefreshDays: 30 });

  const incremental = await manager.sync();
  assert.equal(incremental.snapshot.sync.skipped, 1);
  assert.equal(incremental.snapshot.sync.refreshed, 0);
  assert.equal(incremental.snapshot.noteDetails[0].readInfo.readingTime, 7200);
  assert.equal(incremental.snapshot.noteDetails[0].bookmarkList.updated[0].bookmarkId, 'old-mark');
  assert.equal(calls.filter((item) => item.payload.api_name === '/book/bookmarklist').length, 0);
  assert.equal(calls.filter((item) => item.payload.api_name === '/book/readinfo').length, 1);

  calls.length = 0;
  const full = await manager.sync({ full: true });
  assert.equal(full.snapshot.sync.refreshed, 1);
  assert.equal(full.snapshot.noteDetails[0].bookmarkList.updated[0].bookmarkId, 'new-mark');
  assert.equal(calls.filter((item) => item.payload.api_name === '/book/bookmarklist').length, 1);
  assert.equal(manager.getStatus().running, false);
});

test('本地快照第二次保存会留下上一份备份', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-store-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new PluginStore(dataDir);
  await store.init();
  await store.saveSnapshot('7', { value: 1 }, 'one');
  await store.saveSnapshot('7', { value: 2 }, 'two');
  const backup = await store.loadSnapshot('7');
  assert.equal(backup.value, 2);
  const { readFile } = await import('node:fs/promises');
  const backupText = await readFile(store.snapshotPaths('7').backup, 'utf8');
  assert.match(backupText, /"value": 1/);
});

test('网关 403 走登录态通道时，无兜底接口沿用上次快照且不刷错误', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-sync-fallback-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new PluginStore(dataDir);
  await store.init();
  await store.saveSettings({ currentUserVid: '7', vaultPath: '' });
  const prev = previousSnapshot();
  prev.reading = { weekly: { totalReadTime: 3600, readDays: 1 } };
  prev.recommend = { books: [{ bookInfo: { bookId: 'rb1' } }] };
  await store.saveSnapshot('7', prev, 'old');

  const denied = () => Object.assign(new Error('微信读书网关返回 HTTP 403'), { code: 'fallback-unsupported' });
  const gateway = {
    upgradeInfo: null,
    fallbackUsed: true,
    async call(payload) {
      switch (payload.api_name) {
        case '/user': return { userVid: 7, name: '测试账号' };
        case '/user/notebooks': return { books: [notebook()], totalBookCount: 1, totalNoteCount: 2, hasMore: 0 };
        case '/book/readinfo': throw denied();
        case '/readdata/detail': throw denied();
        case '/book/recommend': throw denied();
        default: throw new Error(`未知接口 ${payload.api_name}`);
      }
    },
  };
  const manager = new SyncManager({ store, getGateway: async () => gateway, concurrency: 2, fullRefreshDays: 30 });
  const result = await manager.sync();
  assert.equal(result.snapshot.errors.length, 0);
  assert.equal(result.snapshot.reading.weekly.totalReadTime, 3600);
  assert.equal(Object.keys(result.snapshot.reading.monthly).length, 0);
  assert.equal(result.snapshot.recommend.books[0].bookInfo.bookId, 'rb1');
  assert.equal(result.snapshot.noteDetails[0].readInfo.readingTime, 10);
  assert.ok(result.snapshot.notices.some((item) => item.type === 'fallback'));
});

test('重新抓取失败时保留上次的划线与想法，不被清空', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'weread-sync-keep-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new PluginStore(dataDir);
  await store.init();
  await store.saveSettings({ currentUserVid: '7', vaultPath: '' });
  await store.saveSnapshot('7', previousSnapshot(), 'old');

  const changedNotebook = { ...notebook(), noteCount: 9 };
  const gateway = {
    upgradeInfo: null,
    async call(payload) {
      switch (payload.api_name) {
        case '/user': return { userVid: 7, name: '测试账号' };
        case '/readdata/detail': return {};
        case '/user/notebooks': return { books: [changedNotebook], totalBookCount: 1, totalNoteCount: 10, hasMore: 0 };
        case '/book/readinfo': return { readingTime: 1 };
        case '/book/bookmarklist': throw new Error('boom');
        case '/review/list/mine': throw new Error('boom');
        case '/book/recommend': return { books: [] };
        default: throw new Error('未知接口 ' + payload.api_name);
      }
    },
  };
  const manager = new SyncManager({ store, getGateway: async () => gateway, concurrency: 1, fullRefreshDays: 30 });
  const result = await manager.sync();
  assert.equal(result.snapshot.noteDetails[0].bookmarkList.updated[0].bookmarkId, 'old-mark');
  assert.equal(result.snapshot.noteDetails[0].mineReviews[0].review.reviewId, 'old-review');
  assert.ok(result.snapshot.errors.length >= 2);
});
