import { createGatewayFetch } from './gateway-fetch.js';

const BASE = 'https://weread.qq.com';
const SESSION_TTL_MS = 5 * 60 * 1000;
// 网页接口按桌面浏览器 UA 才返回完整数据：iOS App UA 下 /web/book/bookmarklist 只回空对象。
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
// /web/book/bookmarklist 只认阅读器页面的 Referer，其它 Referer 一律回空对象。
const READER_REFERER = `${BASE}/web/reader/`;
const SEARCH_TITLES = { 0: '全部', 10: '电子书', 14: '听书', 6: '作者', 12: '全文', 2: '公众号' };
// 网页端有等价接口、可映射回官方网关结构的 api_name；其余（阅读统计 / 阅读明细 / 推荐）只能沿用上次快照。
const SUPPORTED = new Set([
  '/user',
  '/user/notebooks',
  '/book/bookmarklist',
  '/review/list/mine',
  '/book/getprogress',
  '/book/info',
  '/shelf/sync',
  '/store/search',
]);

function pick(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
  }
  return undefined;
}

function queryUrl(pathname, params) {
  const url = new URL(pathname, BASE);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function bookIdOf(body = {}) {
  return String(body.bookid || body.bookId || '').trim();
}

function deriveChapters(updated) {
  const byUid = new Map();
  for (const item of Array.isArray(updated) ? updated : []) {
    const uid = item?.chapterUid;
    if (uid === undefined || uid === null) continue;
    const title = item.chapterName || item.chapterTitle || '';
    if (title && !byUid.has(uid)) byUid.set(uid, { chapterUid: uid, title });
  }
  return [...byUid.values()];
}

function normalizeNotebookBook(raw, progressByBook = new Map()) {
  if (!raw || typeof raw !== 'object') return null;
  const book = raw.book && typeof raw.book === 'object' ? raw.book : {};
  const sources = [raw, book];
  const bookId = String(pick(sources, ['bookId', 'bookid', 'docId', 'docid']) || '');
  if (!bookId) return null;
  const normalized = {
    ...raw,
    bookId,
    book: {
      ...book,
      bookId: book.bookId || bookId,
      title: pick(sources, ['title', 'bookName', 'name']) || '',
      author: pick(sources, ['author', 'authorName', 'writer']) || '',
      cover: pick(sources, ['cover', 'coverUrl', 'cover_url']) || '',
      readerLink: pick(sources, ['readerLink', 'pcUrl', 'readerUrl', 'url']) || '',
      deepLink: pick(sources, ['deepLink']) || '',
    },
    sort: pick(sources, ['sort', 'lastNotedAt', 'updateTime']) ?? 0,
    reviewCount: Number(pick(sources, ['reviewCount', 'thoughtCount', 'commentCount']) || 0),
    noteCount: Number(pick(sources, ['noteCount', 'note_count', 'highlightCount']) || 0),
    bookmarkCount: Number(pick(sources, ['bookmarkCount', 'markCount', 'underlineCount']) || 0),
  };
  // 网页笔记本不带阅读进度，用书架 bookProgress 补上，供导出与列表判断“在读/已读完”。
  const progress = progressByBook.get(bookId);
  if (normalized.readingProgress === undefined && progress) {
    const percent = Number(progress.progress);
    if (Number.isFinite(percent)) normalized.readingProgress = Math.max(0, Math.min(100, percent));
    if (progress.updateTime) normalized.progressUpdateTime = Number(progress.updateTime) || 0;
  }
  return normalized;
}

export function createCookieFallback({ getSession, fetchImpl = createGatewayFetch() } = {}) {
  let cached = null;
  let cachedAt = 0;

  function clear() {
    cached = null;
    cachedAt = 0;
  }

  function supports(apiName) {
    return SUPPORTED.has(String(apiName || ''));
  }

  async function session() {
    if (cached && Date.now() - cachedAt < SESSION_TTL_MS) return cached;
    const value = typeof getSession === 'function' ? await getSession() : null;
    if (!value?.header) return null;
    cached = value;
    cachedAt = Date.now();
    return value;
  }

  async function request(url, current, { referer = `${BASE}/` } = {}) {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Cookie: current.header,
        'x-vid': String(current.vid || ''),
        'x-skey': String(current.skey || ''),
        'User-Agent': UA,
        Accept: 'application/json',
        Referer: referer,
      },
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new Error('网页接口返回非 JSON');
    }
    if (response.status === 401 || response.status === 403) {
      clear();
      throw new Error(`网页接口返回 HTTP ${response.status}`);
    }
    if (!response.ok) throw new Error(`网页接口返回 HTTP ${response.status}`);
    const code = Number(data?.errCode ?? data?.errcode ?? 0);
    if (code !== 0) {
      // -2012 = 登录超时：丢弃缓存，下次重新从阅读窗口读取 Cookie。
      if (code === -2012) clear();
      throw new Error(data?.errMsg || data?.errmsg || `网页接口错误 ${code}`);
    }
    return data;
  }

  async function fetchUser(current) {
    const data = await request(queryUrl('/api/userInfo', { userVid: current.vid || '' }), current);
    const user = data?.user || data?.data || data;
    if (!user || typeof user !== 'object') return null;
    return {
      ...user,
      userVid: user.userVid ?? user.userId ?? current.vid,
      name: user.name || '',
      avatar: user.avatar || '',
      signature: user.signature || '',
    };
  }

  async function fetchNotebooks(current) {
    const data = await request(queryUrl('/api/user/notebook'), current);
    const rawBooks = Array.isArray(data?.books) ? data.books : [];
    let progressByBook = new Map();
    try {
      const shelf = await request(queryUrl('/web/shelf/sync', { synckey: 0, teenmode: 0, album: 1, asc: 1 }), current);
      progressByBook = new Map((Array.isArray(shelf?.bookProgress) ? shelf.bookProgress : [])
        .filter((item) => item?.bookId)
        .map((item) => [String(item.bookId), item]));
    } catch { /* 进度只是补充字段，失败不影响笔记本 */ }
    const books = rawBooks.map((raw) => normalizeNotebookBook(raw, progressByBook)).filter(Boolean);
    const totalNoteCount = books.reduce((sum, book) => sum
      + Number(book.reviewCount || 0) + Number(book.noteCount || 0) + Number(book.bookmarkCount || 0), 0);
    return {
      books,
      totalBookCount: data?.totalBookCount ?? books.length,
      totalNoteCount,
      hasMore: 0,
    };
  }

  async function fetchBookmarkList(current, body) {
    const bookId = bookIdOf(body);
    if (!bookId) return null;
    const data = await request(queryUrl('/web/book/bookmarklist', { bookId }), current, { referer: READER_REFERER });
    // 网页端在 Referer 不对时会回 200 + {}；不能当成“这本书没有划线”写进快照。
    if (!data || typeof data !== 'object' || !Array.isArray(data.updated)) return null;
    const chapters = Array.isArray(data.chapters) && data.chapters.length ? data.chapters : deriveChapters(data.updated);
    return { ...data, chapters };
  }

  async function fetchMineReviews(current, body) {
    const bookId = bookIdOf(body);
    if (!bookId) return null;
    const data = await request(queryUrl('/web/review/list', {
      bookId,
      listType: 11,
      userVid: current.vid || '',
      mine: 1,
      synckey: body.synckey ?? 0,
      count: body.count ?? 50,
      maxIdx: 0,
    }), current);
    if (!data || typeof data !== 'object' || !Array.isArray(data.reviews)) return null;
    return {
      reviews: data.reviews,
      synckey: data.synckey ?? body.synckey ?? 0,
      hasMore: data.hasMore ?? 0,
    };
  }

  async function fetchProgress(current, body) {
    const bookId = bookIdOf(body);
    if (!bookId) return null;
    const data = await request(queryUrl('/web/book/getprogress', { bookId }), current);
    const book = data?.book && typeof data.book === 'object' ? data.book : null;
    if (!book) return null;
    const readingTime = Number(book.readingTime ?? book.recordReadingTime ?? 0) || 0;
    return {
      bookId: data.bookId || bookId,
      book: {
        ...book,
        progress: Number(book.progress) || 0,
        readingTime,
        recordReadingTime: readingTime,
        updateTime: Number(book.updateTime) || 0,
      },
    };
  }

  async function fetchBookInfo(current, body) {
    const bookId = bookIdOf(body);
    if (!bookId) return null;
    const data = await request(queryUrl('/web/book/info', { bookId }), current);
    if (!data || typeof data !== 'object') return null;
    if (data.wordCount === undefined && data.totalWords !== undefined) data.wordCount = data.totalWords;
    return data;
  }

  async function fetchShelf(current) {
    const data = await request(queryUrl('/web/shelf/sync', { synckey: 0, teenmode: 0, album: 1, asc: 1 }), current);
    if (!data || typeof data !== 'object') return null;
    const progressByBook = new Map((Array.isArray(data.bookProgress) ? data.bookProgress : [])
      .filter((item) => item?.bookId)
      .map((item) => [String(item.bookId), item]));
    const books = (Array.isArray(data.books) ? data.books : []).map((book) => {
      const progress = progressByBook.get(String(book?.bookId || ''));
      if (!progress) return book;
      const percent = Number(progress.progress);
      return {
        ...book,
        readingProgress: book.readingProgress ?? (Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0),
        progressUpdateTime: book.progressUpdateTime ?? (Number(progress.updateTime) || 0),
      };
    });
    return {
      books,
      albums: Array.isArray(data.lectureBooks) ? data.lectureBooks : [],
      mp: data.mp && typeof data.mp === 'object' ? data.mp : null,
      archive: Array.isArray(data.archive) ? data.archive : [],
    };
  }

  async function fetchSearch(current, body) {
    const keyword = String(body.keyword || '').trim();
    if (!keyword) return null;
    const scope = Number(body.scope) || 0;
    const maxIdx = Number(body.maxIdx) || 0;
    const data = await request(queryUrl('/web/search/global', { keyword, scope, maxIdx, count: 20 }), current);
    if (!data || typeof data !== 'object') return null;
    const books = Array.isArray(data.books) ? data.books : [];
    return {
      results: [{ scope, title: SEARCH_TITLES[scope] || '搜索结果', books }],
      hasMore: Boolean(data.hasMore),
      totalCount: data.totalCount ?? books.length,
      maxIdx,
    };
  }

  async function call(body) {
    const apiName = String(body?.api_name || '');
    if (!supports(apiName)) return null;
    let current;
    try {
      current = await session();
    } catch {
      return null;
    }
    if (!current) return null;
    try {
      switch (apiName) {
        case '/user': return await fetchUser(current);
        case '/user/notebooks': return await fetchNotebooks(current);
        case '/book/bookmarklist': return await fetchBookmarkList(current, body);
        case '/review/list/mine': return await fetchMineReviews(current, body);
        case '/book/getprogress': return await fetchProgress(current, body);
        case '/book/info': return await fetchBookInfo(current, body);
        case '/shelf/sync': return await fetchShelf(current);
        case '/store/search': return await fetchSearch(current, body);
        default: return null;
      }
    } catch {
      return null;
    }
  }

  return { call, clear, supports };
}