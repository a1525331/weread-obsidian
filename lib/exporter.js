import path from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { atomicWrite } from './store.js';
import { duration, localDate, noteTotal } from './gateway.js';

export const MARKER_START = '<!-- weread-export-start -->';
export const MARKER_END = '<!-- weread-export-end -->';
export const MARKER_TIP = '<!-- 本区块由 weread-obsidian 自动生成，每次导出会整体替换；手写内容请写在标记之外 -->';
export const OVERVIEW_NAME = '微信读书统计.md';

const FM_KEY_RE = /^([A-Za-z0-9_-]+):(.*)$/;
const RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `LPT${index + 1}`),
]);

export function safeText(value) {
  return value === undefined || value === null ? '' : String(value).replace(/\r/g, '').trim();
}

export function safeFilename(name) {
  let clean = safeText(name)
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/[#^[\]|%]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  if (clean.length > 80) clean = clean.slice(0, 80).trimEnd();
  if (RESERVED_NAMES.has(clean.toUpperCase())) clean = `_${clean}`;
  return clean || '未命名';
}

export function yamlStr(value) {
  const text = String(value ?? '');
  if (!text) return '""';
  const bareSafe = /^[A-Za-z0-9\u4e00-\u9fff][^\n\r\t:#"'&*!|>%@`{}\[\],]*$/.test(text)
    && text.trim() === text
    && !/^(true|false|null|yes|no|on|off|~)$/i.test(text)
    && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text);
  return bareSafe ? text : JSON.stringify(text);
}

export function toPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return number === 0 ? 0 : null;
  return Math.min(Math.round(number < 1 ? number * 100 : number), 100);
}

export function parseNote(text) {
  const lines = String(text || '').split('\n');
  if (lines[0]?.trim() === '---') {
    for (let index = 1; index < lines.length; index += 1) {
      if (lines[index].trim() !== '---') continue;
      const pairs = [];
      const orphans = [];
      for (const line of lines.slice(1, index)) {
        const matched = FM_KEY_RE.exec(line);
        if (matched) {
          pairs.push([matched[1], line]);
        } else if (pairs.length && (/^[ \t]/.test(line) || line.startsWith('-'))) {
          pairs[pairs.length - 1][1] += `\n${line}`;
        } else if (line.trim()) {
          orphans.push(line);
        }
      }
      return { pairs, orphans, body: lines.slice(index + 1).join('\n').replace(/^\n+|\n+$/g, '') };
    }
  }
  return { pairs: [], orphans: [], body: String(text || '').replace(/^\n+|\n+$/g, '') };
}

export function composeNote(pairs, body) {
  const cleanBody = String(body || '').replace(/^\n+|\n+$/g, '');
  if (!pairs.length) return cleanBody ? `${cleanBody}\n` : '';
  let head = `---\n${pairs.map(([, raw]) => `${raw}\n`).join('')}---\n`;
  if (cleanBody) head += `\n${cleanBody}\n`;
  return head;
}

export function mergeBody(oldBody, newBody) {
  const start = oldBody.indexOf(MARKER_START);
  const end = oldBody.indexOf(MARKER_END);
  if (start >= 0 && end > start) {
    const head = oldBody.slice(0, start).replace(/^\n+|\n+$/g, '');
    const tail = oldBody.slice(end + MARKER_END.length).replace(/^\n+|\n+$/g, '');
    return {
      body: `${[head, newBody.trim(), tail].filter(Boolean).join('\n\n')}\n`,
      hint: null,
    };
  }
  if (!oldBody.trim()) return { body: `${newBody.trim()}\n`, hint: null };
  return {
    body: `${oldBody.trim()}\n\n${newBody.trim()}\n`,
    hint: '旧文件中没有导出标记，已保留原有内容，并在末尾追加本次导出。',
  };
}

export function mergeNote(oldText, newText) {
  const oldNote = parseNote(oldText);
  const newNote = parseNote(newText);
  const merged = [...newNote.pairs];
  const owned = new Set(newNote.pairs.map(([key]) => key));
  for (const pair of oldNote.pairs) {
    if (!owned.has(pair[0])) merged.push(pair);
  }
  merged.push(...oldNote.orphans.map((line) => [null, line]));
  const mergedBody = mergeBody(oldNote.body, newNote.body);
  return { text: composeNote(merged, mergedBody.body), hint: mergedBody.hint };
}

function chapterOf(chapters, underline) {
  const uid = String(underline.chapterUid ?? '');
  if (chapters[uid]) return chapters[uid];
  if (underline.chapterIdx !== undefined && underline.chapterIdx !== null) return `第${underline.chapterIdx}章`;
  return '未命名章节';
}

function dayAverageText(item = {}) {
  if (!item.dayAverageReadTime) return '—';
  const suffix = item.dayAverageBasis === 'readDays' ? '（按阅读日）' : '';
  return `${duration(item.dayAverageReadTime)}${suffix}`;
}

function peakHours(slots = [], count = 2) {
  return slots
    .map((value, index) => ({ value: Number(value) || 0, index }))
    .sort((left, right) => right.value - left.value || right.index - left.index)
    .slice(0, count)
    .filter((entry) => entry.value > 0)
    .map((entry) => `${String((6 + entry.index) % 24).padStart(2, '0')} 点`);
}

function tableCell(value) {
  return safeText(value).replace(/\|/g, '\\|');
}

export function overviewExtras(item = {}) {
  const lines = [];
  const stats = (item.readStat || [])
    .filter((entry) => entry.stat)
    .map((entry) => `${safeText(entry.stat)} ${safeText(entry.counts)}`);
  if (stats.length) lines.push(`阅读记录：${stats.join(' · ')}`);

  if (item.wrReadTime || item.wrListenTime) {
    let text = `阅读构成：文字阅读 ${duration(item.wrReadTime)} · 听书 ${duration(item.wrListenTime)}`;
    if (item.readRate !== undefined && item.readRate !== null) text += `，文字占 ${Math.round(item.readRate)}%`;
    lines.push(text);
  }

  const categories = (item.preferCategory || [])
    .filter((entry) => entry.categoryTitle && Number(entry.readingTime) > 0)
    .slice(0, 3)
    .map((entry) => `${safeText(entry.categoryTitle)} ${duration(entry.readingTime)}（${Number(entry.readingCount || 0)} 本）`);
  if (categories.length) lines.push(`偏好分类：${categories.join(' · ')}`);

  const authors = (item.preferAuthor || [])
    .filter((entry) => entry.name)
    .slice(0, 5)
    .map((entry) => `${safeText(entry.name)} ${safeText(entry.readTime)}（${Number(entry.count || 0)} 本）`);
  if (authors.length) {
    const head = item.authorCount ? `${Number(item.authorCount)} 位作者中，` : '';
    lines.push(`偏好作者：${head}${authors.join(' · ')}`);
  }

  const publishers = (item.preferPublisher || [])
    .filter((entry) => entry.name)
    .slice(0, 3)
    .map((entry) => `${safeText(entry.name)} ${Number(entry.count || 0)} 本`);
  if (publishers.length) lines.push(`偏好出版方：${publishers.join(' · ')}`);

  if (item.preferTimeWord || (item.preferTime || []).length) {
    const hottest = peakHours(item.preferTime || []);
    lines.push(`偏好时段：${safeText(item.preferTimeWord) || '暂无文案'}${hottest.length ? `（最集中在 ${hottest.join('、')}）` : ''}`);
  }

  const cards = (item.preferBooks || [])
    .filter((entry) => entry.bookInfo?.title)
    .slice(0, 4)
    .map((entry) => `${safeText(entry.title)}《${safeText(entry.bookInfo.title)}》`);
  if (cards.length) lines.push(`偏好书单：${cards.join(' · ')}`);
  if (typeof item.compare === 'number') lines.push(`较上一周期日均：${(item.compare * 100).toFixed(1)}%`);

  const medals = item.medals || [];
  if (medals.length) {
    const names = [...new Set(medals.map((entry) => safeText(entry.name)).filter(Boolean))].slice(0, 3);
    lines.push(`读到勋章 ${medals.length} 枚${names.length ? `（${names.join('、')}${medals.length > names.length ? ' 等' : ''}）` : ''}`);
  }
  return lines;
}

function readingSummary(readInfo = {}) {
  const detail = readInfo.readDetail || {};
  return {
    started: localDate(readInfo.readingBookDate || detail.beginReadingDate),
    finished: localDate(readInfo.finishedDate),
    lastRead: localDate(detail.lastReadingDate),
    readDays: Number(detail.totalReadDay || 0),
    readingTime: Number(readInfo.readingTime ?? detail.totalReadingTime ?? 0),
    averageTime: Number(detail.avgReadingTime || 0),
    longestDate: localDate(detail.longestReadingDate),
    longestTime: Number(detail.longestReadingTime || 0),
    continueDays: Number(detail.continueReadDays || 0),
    daily: Array.isArray(detail.data) ? detail.data : [],
    hasDaily: readInfo.showDetail === 1 && Array.isArray(detail.data),
  };
}

export function buildParts(book, exportedAt = '') {
  const bookId = safeText(book.bookId);
  const title = safeText(book.title);
  const author = safeText(book.author);
  const dateOnly = safeText(exportedAt).slice(0, 10);
  const bookmarkList = book.bookmarkList || {};
  const chapters = Object.fromEntries((bookmarkList.chapters || []).map((chapter) => [String(chapter.chapterUid), safeText(chapter.title)]));
  const underlines = bookmarkList.updated || [];
  const reviews = (book.mineReviews || []).map((wrapper) => wrapper.review || {});
  const extra = book.extra || {};
  const info = extra.info || {};
  const progress = extra.progress || {};
  const readInfo = book.readInfo || {};
  const reading = readingSummary(readInfo);
  const percent = toPercent(progress.progress ?? readInfo.readingProgress ?? book.readingProgress);
  const finished = reading.finished || localDate(progress.finishTime);
  const status = finished || percent === 100
    ? '已读完'
    : (book.markedStatus === 0 || percent !== null || reading.started ? '在读' : '');
  const officialLink = safeText(book.readerLink || book.deepLink || info.readerLink || info.deepLink);
  const publisher = safeText(info.publisher);
  const rating = info.newRating;
  const chapterCount = new Set([
    ...underlines.map((entry) => chapterOf(chapters, entry)),
    ...reviews.map((entry) => safeText(entry.chapterName) || '整本书/未标章节'),
  ]).size;

  const pairs = [['title', `title: ${yamlStr(title)}`]];
  if (author) pairs.push(['author', `author: ${yamlStr(author)}`]);
  const tags = ['tags:', '  - 读书笔记', '  - 微信读书'];
  if (underlines.length) tags.push('  - 划线');
  if (reviews.length) tags.push('  - 想法');
  pairs.push(
    ['bookId', `bookId: "${bookId.replace(/"/g, '')}"`],
    ['source', 'source: 微信读书'],
    ['type', 'type: book-note'],
    ['tags', tags.join('\n')],
  );

  const optional = [
    ['status', status],
    ['progress', percent],
    ['started', reading.started],
    ['finished', finished],
    ['last_read', reading.lastRead],
    ['last_noted', localDate(book.lastNotedAt)],
    ['read_days', reading.readDays || null],
    ['reading_time_seconds', reading.readingTime || null],
    ['cover', safeText(info.cover || book.cover)],
    ['publisher', publisher],
    ['category', safeText(info.category)],
    ['isbn', safeText(info.isbn)],
  ];
  for (const [key, value] of optional) {
    if (value === null || value === undefined || value === '') continue;
    if (key === 'progress' || key === 'read_days' || key === 'reading_time_seconds') {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) {
        pairs.push([key, `${key}: ${numeric}`]);
        continue;
      }
    }
    pairs.push([key, `${key}: ${yamlStr(String(value))}`]);
  }
  if (typeof rating === 'number' && rating > 0) pairs.push(['weread_rating', `weread_rating: ${Math.round((rating / 20) * 10) / 10}`]);
  if (dateOnly) pairs.push(['created', `created: ${dateOnly}`]);
  if (officialLink) pairs.push(['weread-url', `weread-url: ${yamlStr(officialLink)}`]);

  const lines = [`# ${title}`, ''];
  lines.push('> [!summary] 笔记概览');
  lines.push(`> 划线 **${underlines.length}** 条 · 想法/点评 **${reviews.length}** 条 · 涉及 **${chapterCount}** 个章节`);
  lines.push('>');
  const summary = [`**作者**：${author || '未知'}`];
  if (status) summary.push(`**状态**：${status}${percent !== null && percent < 100 ? `（${percent}%）` : ''}`);
  if (reading.readDays) summary.push(`**阅读**：${reading.readDays} 天 / ${duration(reading.readingTime)}`);
  if (publisher) summary.push(`**出版**：${publisher}`);
  summary.push(`**导出**：${dateOnly}`);
  lines.push(`> ${summary.join(' ｜ ')}`);
  lines.push('>');
  if (officialLink) lines.push(`> [打开微信读书](${officialLink})`, '');

  if (readInfo && Object.keys(readInfo).length) {
    lines.push('## 阅读明细', '');
    const facts = [
      reading.started && `起读：${reading.started}`,
      finished && `读完：${finished}`,
      reading.lastRead && `最近阅读：${reading.lastRead}`,
      reading.readDays && `阅读天数：${reading.readDays} 天`,
      reading.readingTime && `累计时长：${duration(reading.readingTime)}`,
      reading.continueDays && `最长连续：${reading.continueDays} 天`,
      reading.longestDate && `单日最久：${reading.longestDate}（${duration(reading.longestTime)}）`,
    ].filter(Boolean);
    if (facts.length) lines.push(...facts.map((fact) => `- ${fact}`), '');
    if (reading.hasDaily && reading.daily.length) {
      lines.push('| 日期 | 阅读时长 |', '| --- | ---: |');
      const daily = [...reading.daily].sort((left, right) => Number(right.readDate || 0) - Number(left.readDate || 0));
      for (const entry of daily) lines.push(`| ${localDate(entry.readDate)} | ${duration(entry.readTime)} |`);
      lines.push('');
    } else {
      lines.push('_服务端未提供逐日阅读明细；这不代表没有阅读记录。_', '');
    }
  }

  lines.push('## 划线', '');
  if (underlines.length) {
    const groups = new Map();
    for (const underline of underlines) {
      const chapter = chapterOf(chapters, underline);
      if (!groups.has(chapter)) groups.set(chapter, []);
      groups.get(chapter).push(underline);
    }
    for (const [chapter, entries] of groups) {
      lines.push(`### ${chapter}`, '');
      entries.sort((left, right) => Number(left.createTime || 0) - Number(right.createTime || 0));
      for (const underline of entries) {
        const date = localDate(underline.createTime);
        lines.push(`> [!quote] ${[chapter, date].filter(Boolean).join(' · ')}`);
        for (const line of safeText(underline.markText).split('\n')) lines.push(`> ${line}`);
        const link = safeText(underline.readerLink || underline.deepLink);
        if (link) lines.push('>', `> [定位到原文](${link})`);
        lines.push('');
      }
    }
  } else {
    lines.push('_暂无划线_', '');
  }

  lines.push('## 个人想法/点评', '');
  if (reviews.length) {
    const groups = new Map();
    for (const review of reviews) {
      const chapter = safeText(review.chapterName) || '整本书/未标章节';
      if (!groups.has(chapter)) groups.set(chapter, []);
      groups.get(chapter).push(review);
    }
    for (const [chapter, entries] of groups) {
      lines.push(`### ${chapter}`, '');
      entries.sort((left, right) => Number(left.createTime || 0) - Number(right.createTime || 0));
      for (const review of entries) {
        const date = localDate(review.createTime);
        const abstract = safeText(review.abstract);
        const content = safeText(review.content);
        if (abstract) {
          lines.push(`> [!quote] 原文 · ${date}`);
          for (const line of abstract.split('\n')) lines.push(`> ${line}`);
          lines.push('');
        }
        if (content) {
          lines.push(`> [!note] 我的想法 · ${date}`);
          for (const line of content.split('\n')) lines.push(`> ${line}`);
          lines.push('');
        }
      }
    }
  } else {
    lines.push('_暂无想法/点评_', '');
  }
  lines.push('---', '*由 weread-obsidian 自动导出*');
  return { pairs, body: lines.join('\n') };
}

export function renderBookNote(book, exportedAt) {
  const { pairs, body } = buildParts(book, exportedAt);
  return composeNote(pairs, `${MARKER_START}\n${MARKER_TIP}\n\n${body.trim()}\n\n${MARKER_END}`);
}

export function renderOverview(exportData) {
  const exportedAt = safeText(exportData.exportedAt);
  const updated = exportedAt.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const labels = { weekly: '本周', monthly: '本月', annually: '今年', overall: '总计' };
  const reading = exportData.reading || {};
  const body = ['# 微信读书统计', '', `导出时间：${exportedAt}`];
  if (exportData.profile?.name) body.push('', `账号：${safeText(exportData.profile.name)}`);
  if ((exportData.errors || []).length) {
    body.push('', '> [!warning] 本次导出有数据缺失');
    body.push(...exportData.errors.map((item) => `> - ${safeText(item)}`));
  }
  body.push('', '## 阅读统计', '', '| 周期 | 阅读天数 | 总时长 | 自然日均 | 读得最多 |', '| --- | ---: | ---: | ---: | --- |');
  for (const mode of ['weekly', 'monthly', 'annually', 'overall']) {
    const item = reading[mode] || {};
    const top = (item.readLongest || []).slice(0, 3).map((entry) => {
      const title = entry.book?.title || entry.albumInfo?.name || '未知条目';
      return `《${tableCell(title)}》${duration(entry.readTime)}`;
    });
    body.push(`| ${labels[mode]} | ${Number(item.readDays || 0)} | ${duration(item.totalReadTime)} | ${dayAverageText(item)} | ${top.join('；')} |`);
  }
  body.push('', '## 阅读偏好', '');
  let hasExtras = false;
  for (const mode of ['weekly', 'monthly', 'annually', 'overall']) {
    const extras = overviewExtras(reading[mode] || {});
    if (!extras.length) continue;
    hasExtras = true;
    body.push(`### ${labels[mode]}`, '', ...extras.map((extra) => `- ${extra}`), '');
  }
  if (!hasExtras) body.push('_本期没有可汇总的偏好数据_', '');

  const meta = exportData.notebooksMeta || {};
  body.push('## 笔记本概览', '', `有笔记的书 ${Number(meta.totalBookCount || 0)} 本，笔记总数 ${Number(meta.totalNoteCount || 0)} 条。`, '');
  body.push('| # | 书名 | 作者 | 总数 | 想法/点评 | 划线 | 书签 | 进度 |', '| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |');
  const notebooks = [...(exportData.notebooks || [])].sort((left, right) => noteTotal(right) - noteTotal(left));
  notebooks.forEach((notebook, index) => {
    const book = notebook.book || {};
    body.push(`| ${index + 1} | 《${tableCell(book.title)}》 | ${tableCell(book.author)} | ${noteTotal(notebook)} | ${Number(notebook.reviewCount || 0)} | ${Number(notebook.noteCount || 0)} | ${Number(notebook.bookmarkCount || 0)} | ${Number(notebook.readingProgress || 0)}% |`);
  });
  if (!notebooks.length) body.push('', '_本次没有笔记本数据_');

  const recommended = exportData.recommend?.books || [];
  if (recommended.length) {
    body.push('', '## 个性化推荐', '', '| # | 书名 | 作者 | 分类 | 评分 |', '| ---: | --- | --- | --- | ---: |');
    recommended.forEach((book, index) => {
      body.push(`| ${index + 1} | 《${tableCell(book.title)}》 | ${tableCell(book.author)} | ${tableCell(book.category)} | ${book.newRating ?? '暂无'} |`);
    });
  }
  const front = [['title', 'title: 微信读书统计'], ['tags', 'tags:\n  - 微信读书'], ['updated', `updated: ${updated}`]];
  return composeNote(front, `${MARKER_START}\n${MARKER_TIP}\n\n${body.join('\n')}\n\n${MARKER_END}`);
}

export function renderSnapshotMarkdown(exportData) {
  const overview = parseNote(renderOverview(exportData)).body
    .replace(MARKER_START, '')
    .replace(MARKER_TIP, '')
    .replace(MARKER_END, '')
    .trim();
  const lines = [overview];
  for (const book of exportData.noteDetails || []) {
    lines.push(`\n---\n\n${buildParts(book, exportData.exportedAt).body}`);
  }
  return `${lines.join('\n')}\n`;
}

export async function exportToObsidian(exportData, vaultDir) {
  const vault = path.resolve(vaultDir);
  await mkdir(vault, { recursive: true });
  const exportable = (exportData.noteDetails || []).filter((book) => {
    const underlines = book.bookmarkList?.updated || [];
    const reviews = book.mineReviews || [];
    return underlines.length > 0 || reviews.length > 0;
  });
  const baseCounts = new Map();
  // 概览文件也参与重名统计，避免书籍名为“微信读书统计”时覆盖概览；
  // 文件名在 Windows/macOS 上大小写不敏感，这里按小写折叠比较。
  baseCounts.set(safeFilename(path.parse(OVERVIEW_NAME).name).toLowerCase(), 1);
  for (const book of exportable) {
    const base = safeFilename(book.title || book.bookId || '未命名').toLowerCase();
    baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
  }

  const written = [];
  const hints = [];
  async function writeNote(filePath, text) {
    let finalText = text;
    try {
      const oldText = await readFile(filePath, 'utf8');
      const merged = mergeNote(oldText, text);
      finalText = merged.text;
      if (merged.hint) hints.push(`${path.basename(filePath)}：${merged.hint}`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const relative = path.relative(vault, filePath);
    await atomicWrite(filePath, finalText, {
      backupPath: path.join(vault, '.weread-obsidian-backup', `${relative}.bak`),
    });
    written.push(filePath);
  }

  for (const book of exportable) {
    const base = safeFilename(book.title || book.bookId || '未命名');
    const filename = baseCounts.get(base.toLowerCase()) > 1 ? `${base} - ${safeFilename(book.bookId)}` : base;
    await writeNote(path.join(vault, `${filename}.md`), renderBookNote(book, exportData.exportedAt));
  }
  await writeNote(path.join(vault, OVERVIEW_NAME), renderOverview(exportData));
  return { written, hints, bookCount: exportable.length, overviewCount: 1 };
}
