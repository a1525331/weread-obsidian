import { exportToObsidian, renderSnapshotMarkdown } from './exporter.js';

const MODES = ['weekly', 'monthly', 'annually', 'overall'];

function errorText(error) {
  return error?.message || String(error);
}

// 网关 403 且该接口没有登录态通道时，调用方保留上次快照数据，不把网关错误刷进 errors。
function isFallbackUnsupported(error) {
  return error?.code === 'fallback-unsupported';
}

function applyOverallAverage(item) {
  if (item && !item.dayAverageReadTime && item.readDays && item.totalReadTime) {
    item.dayAverageReadTime = Math.floor(item.totalReadTime / item.readDays);
    item.dayAverageBasis = 'readDays';
  }
  return item;
}

export async function fetchReading(gateway, errors, previousReading = {}) {
  const reading = {};
  for (const mode of MODES) {
    try {
      reading[mode] = applyOverallAverage(await gateway.call({ api_name: '/readdata/detail', mode, baseTime: 0 }));
    } catch (error) {
      const previous = previousReading && typeof previousReading === 'object' ? previousReading[mode] : null;
      reading[mode] = previous && typeof previous === 'object' ? previous : {};
      if (!isFallbackUnsupported(error)) errors.push(`阅读统计（${mode}）获取失败：${errorText(error)}`);
    }
  }
  return reading;
}

export async function fetchNotebooks(gateway, errors) {
  const notebooks = [];
  const meta = {};
  const seen = new Set();
  let lastSort = null;
  let complete = true;
  for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
    const body = { api_name: '/user/notebooks', count: 100 };
    if (lastSort !== null) body.lastSort = lastSort;
    let page;
    try {
      page = await gateway.call(body);
    } catch (error) {
      complete = false;
      errors.push(`笔记本列表分页失败（已保留前 ${notebooks.length} 条）：${errorText(error)}`);
      break;
    }
    for (const key of ['totalBookCount', 'totalNoteCount']) {
      if (page[key] !== undefined && page[key] !== null) meta[key] = page[key];
    }
    const books = Array.isArray(page.books) ? page.books : [];
    for (const book of books) {
      const id = String(book.bookId || '');
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      notebooks.push(book);
    }
    const nextSort = books.length ? books[books.length - 1].sort : null;
    if (page.hasMore !== 1) break;
    if (nextSort === null || nextSort === undefined || nextSort === lastSort) {
      // 服务端仍声称有下一页，却给不出推进游标（或重复游标），不能当作完整列表。
      complete = false;
      break;
    }
    lastSort = nextSort;
    if (pageIndex === 99) complete = false;
  }
  return { notebooks, meta, complete };
}

export async function fetchMineReviews(gateway, bookId) {
  const reviews = [];
  const seen = new Set();
  let synckey = 0;
  for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
    const page = await gateway.call({ api_name: '/review/list/mine', bookid: bookId, synckey, count: 100 });
    for (const wrapper of page.reviews || []) {
      const id = String(wrapper.review?.reviewId || '');
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      reviews.push(wrapper);
    }
    const nextKey = page.synckey ?? synckey;
    if (page.hasMore !== 1) break;
    if (nextKey === null || nextKey === synckey) break;
    synckey = nextKey;
  }
  return reviews;
}

function detailFromNotebook(notebook) {
  const book = notebook.book || {};
  return {
    bookId: String(notebook.bookId || ''),
    title: book.title || '',
    author: book.author || '',
    cover: book.cover || '',
    readerLink: book.readerLink || '',
    deepLink: book.deepLink || '',
    readingProgress: notebook.readingProgress,
    markedStatus: notebook.markedStatus,
    lastNotedAt: notebook.sort,
    countReview: notebook.reviewCount,
    countNote: notebook.noteCount,
    countBookmark: notebook.bookmarkCount,
  };
}

async function fetchReadInfo(gateway, bookId, label, errors, previous = null) {
  try {
    return await gateway.call({ api_name: '/book/readinfo', bookId });
  } catch (error) {
    if (!isFallbackUnsupported(error)) errors.push(`${label}：单书阅读明细获取失败：${errorText(error)}`);
    return previous || {};
  }
}

async function fetchBookExtra(gateway, bookId, label, errors, previous = null) {
  const extra = {};
  try {
    const info = await gateway.call({ api_name: '/book/info', bookId });
    extra.info = Object.fromEntries([
      'translator', 'publisher', 'publishTime', 'isbn', 'category', 'intro',
      'wordCount', 'newRating', 'cover', 'readerLink', 'deepLink',
    ].filter((key) => info[key] !== undefined && info[key] !== null && info[key] !== '').map((key) => [key, info[key]]));
  } catch (error) {
    errors.push(`${label}：书籍详情获取失败：${errorText(error)}`);
    if (previous?.info) extra.info = previous.info;
  }
  try {
    const progress = await gateway.call({ api_name: '/book/getprogress', bookId });
    const book = progress.book || {};
    extra.progress = Object.fromEntries(['progress', 'finishTime', 'updateTime', 'recordReadingTime']
      .filter((key) => book[key] !== undefined && book[key] !== null)
      .map((key) => [key, book[key]]));
  } catch (error) {
    errors.push(`${label}：阅读进度获取失败：${errorText(error)}`);
    if (previous?.progress) extra.progress = previous.progress;
  }
  return extra;
}

async function fetchChangedBook(gateway, notebook, errors, fetchExtra, previous = null) {
  const detail = detailFromNotebook(notebook);
  const label = detail.title || detail.bookId;
  try {
    detail.bookmarkList = await gateway.call({ api_name: '/book/bookmarklist', bookId: detail.bookId });
  } catch (error) {
    detail.bookmarkList = previous?.bookmarkList ?? {};
    errors.push(`${label}：划线获取失败：${errorText(error)}`);
  }
  try {
    detail.mineReviews = await fetchMineReviews(gateway, detail.bookId);
  } catch (error) {
    detail.mineReviews = previous?.mineReviews ?? [];
    errors.push(`${label}：想法/点评获取失败：${errorText(error)}`);
  }
  detail.readInfo = await fetchReadInfo(gateway, detail.bookId, label, errors, previous?.readInfo || null);
  if (fetchExtra) detail.extra = await fetchBookExtra(gateway, detail.bookId, label, errors, previous?.extra || null);
  return detail;
}

async function refreshUnchangedBook(gateway, notebook, previous, errors, fetchExtra) {
  const detail = { ...previous, ...detailFromNotebook(notebook) };
  const label = detail.title || detail.bookId;
  detail.readInfo = await fetchReadInfo(gateway, detail.bookId, label, errors, previous.readInfo);
  if (fetchExtra && !previous.extra) detail.extra = await fetchBookExtra(gateway, detail.bookId, label, errors);
  return detail;
}

function noteSignature(notebook) {
  return JSON.stringify([
    notebook.reviewCount || 0,
    notebook.noteCount || 0,
    notebook.bookmarkCount || 0,
    notebook.sort || 0,
  ]);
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

function needsFullRefresh(previous, days) {
  if (!previous?.exportedAt) return true;
  const timestamp = Date.parse(previous.exportedAt);
  if (!Number.isFinite(timestamp)) return true;
  return Date.now() - timestamp >= days * 24 * 60 * 60 * 1000;
}

export class SyncManager {
  constructor({ store, getGateway, fullRefreshDays = 30, concurrency = 3 }) {
    this.store = store;
    this.getGateway = getGateway;
    this.fullRefreshDays = fullRefreshDays;
    this.concurrency = Math.max(1, Math.min(6, Number(concurrency) || 3));
    this.status = {
      running: false,
      phase: 'idle',
      total: 0,
      completed: 0,
      refreshed: 0,
      skipped: 0,
      startedAt: '',
      lastError: '',
      lastResult: null,
    };
  }

  getStatus() {
    return { ...this.status };
  }

  async sync({ full = false } = {}) {
    if (this.status.running) {
      const error = new Error('已有一次同步正在进行，请等待完成。');
      error.code = 'busy';
      throw error;
    }
    this.status = {
      ...this.status,
      running: true,
      phase: 'profile',
      total: 0,
      completed: 0,
      refreshed: 0,
      skipped: 0,
      startedAt: new Date().toISOString(),
      lastError: '',
    };
    try {
      const result = await this.run({ full });
      this.status.phase = 'done';
      this.status.lastResult = {
        exportedAt: result.snapshot.exportedAt,
        books: result.snapshot.noteDetails.length,
        obsidian: result.obsidian,
      };
      return result;
    } catch (error) {
      this.status.phase = 'error';
      this.status.lastError = errorText(error);
      throw error;
    } finally {
      this.status.running = false;
    }
  }

  async run({ full }) {
    const gateway = await this.getGateway();
    const settings = await this.store.loadSettings();
    const errors = [];
    const profile = await gateway.call({ api_name: '/user' });
    const userVid = String(profile.userVid || 'current');
    await this.store.saveSettings({ currentUserVid: userVid });
    const previous = await this.store.loadSnapshot(userVid);

    this.status.phase = 'reading';
    const reading = await fetchReading(gateway, errors, previous?.reading || {});
    this.status.phase = 'notebooks';
    const notebookResult = await fetchNotebooks(gateway, errors);
    if (!notebookResult.complete && previous) {
      notebookResult.notebooks = previous.notebooks || [];
      notebookResult.meta = previous.notebooksMeta || {};
    }
    if (!notebookResult.notebooks.length && !Object.values(reading).some((item) => Object.keys(item).length)) {
      throw new Error(`没有获取到任何数据，不会覆盖本地快照。原因：${errors.join('；') || '未知原因'}`);
    }

    const forceFull = full || needsFullRefresh(previous, this.fullRefreshDays);
    const previousDetails = new Map((previous?.noteDetails || []).map((item) => [String(item.bookId), item]));
    const previousNotebooks = new Map((previous?.notebooks || []).map((item) => [String(item.bookId), item]));
    const reusable = !notebookResult.complete && previous
      ? new Map((previous.noteDetails || []).map((item) => [String(item.bookId), item]))
      : previousDetails;

    this.status.phase = 'details';
    this.status.total = notebookResult.notebooks.length;
    const details = await mapLimit(notebookResult.notebooks, this.concurrency, async (notebook) => {
      const id = String(notebook.bookId || '');
      const oldDetail = reusable.get(id);
      const oldNotebook = previousNotebooks.get(id);
      const unchanged = !forceFull && oldDetail && oldNotebook && noteSignature(oldNotebook) === noteSignature(notebook);
      let detail;
      if (unchanged) {
        detail = await refreshUnchangedBook(gateway, notebook, oldDetail, errors, settings.fetchBookExtra);
        this.status.skipped += 1;
      } else {
        detail = await fetchChangedBook(gateway, notebook, errors, settings.fetchBookExtra, oldDetail);
        this.status.refreshed += 1;
      }
      this.status.completed += 1;
      return detail;
    });

    this.status.phase = 'recommend';
    let recommend = {};
    try {
      recommend = await gateway.call(
        { api_name: '/book/recommend', count: 12, maxIdx: 0 },
        { context: '当前问题：同步微信读书数据到 Obsidian；上下文摘要：用户点击插件中的同步按钮，需要同时更新个性化推荐。' },
      );
    } catch (error) {
      recommend = previous?.recommend && typeof previous.recommend === 'object' ? previous.recommend : {};
      if (!isFallbackUnsupported(error)) errors.push(`个性化推荐获取失败：${errorText(error)}`);
    }

    const snapshot = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      profile: {
        userVid: profile.userVid,
        name: profile.name || '',
        avatar: profile.avatar || '',
        signature: profile.signature || '',
      },
      reading,
      notebooksMeta: notebookResult.meta,
      notebooks: notebookResult.notebooks,
      noteDetails: details,
      recommend,
      errors,
      notices: [
        ...(gateway.upgradeInfo ? [{ type: 'upgrade', ...gateway.upgradeInfo }] : []),
        ...(gateway.fallbackUsed ? [{
          type: 'fallback',
          message: '微信读书网关暂返回 HTTP 403，本轮已改用本机阅读登录态（Cookie）通道获取数据；阅读统计等官方独有数据沿用上次结果。',
        }] : []),
      ],
      sync: {
        full: forceFull,
        refreshed: this.status.refreshed,
        skipped: this.status.skipped,
        completeNotebookList: notebookResult.complete,
      },
    };

    this.status.phase = 'snapshot';
    const paths = await this.store.saveSnapshot(userVid, snapshot, renderSnapshotMarkdown(snapshot));
    let obsidian = { count: 0, path: settings.vaultPath, skipped: !settings.vaultPath };
    if (settings.vaultPath) {
      this.status.phase = 'obsidian';
      try {
        const result = await exportToObsidian(snapshot, settings.vaultPath);
        obsidian = {
          count: result.written.length,
          bookCount: result.bookCount,
          path: settings.vaultPath,
          hints: result.hints,
          skipped: false,
        };
      } catch (error) {
        obsidian = { count: -1, path: settings.vaultPath, error: errorText(error), skipped: false };
      }
    }
    return { snapshot, obsidian, paths };
  }
}
