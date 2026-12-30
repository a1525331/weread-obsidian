window.__ModuleLoader__.load({
  id: 'weread-obsidian',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const API = '/api/weread-obsidian';
    const PANEL_ID = 'weread-obsidian';
    const MODES = ['weekly', 'monthly', 'annually', 'overall'];
    const labels = { weekly: '本周', monthly: '本月', annually: '今年', overall: '总计' };

    function BookIcon(props) {
      const size = props?.size || 20;
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5z' }),
      h('path', { d: 'M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5z' }));
    }

    async function api(route, options = {}) {
      const response = await fetch(`${API}/${route}`, {
        ...options,
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `请求失败（${response.status}）`);
      return payload;
    }

    function duration(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0));
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      return hours ? `${hours}小时${minutes}分钟` : `${minutes}分钟`;
    }

    function noteTotal(item = {}) {
      return Number(item.reviewCount || 0) + Number(item.noteCount || 0) + Number(item.bookmarkCount || 0);
    }

    function localDate(timestamp) {
      if (!timestamp) return '';
      const date = new Date(Number(timestamp) * 1000);
      if (Number.isNaN(date.getTime())) return '';
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function bookTitle(entry = {}) {
      if (entry.book) return entry.book.title || '未知条目';
      if (entry.albumInfo) return entry.albumInfo.name || '未知条目';
      return '未知条目';
    }

    function peakHours(slots, count = 2) {
      // preferTime 的下标 0 对应早上 6 点，换算时需要偏移
      return (slots || [])
        .map((value, index) => [Number(value || 0), index])
        .filter((entry) => entry[0] > 0)
        .sort((a, b) => b[0] - a[0])
        .slice(0, count)
        .map((entry) => `${String((6 + entry[1]) % 24).padStart(2, '0')} 点`);
    }

    function fmtHour(index) {
      return `${String((6 + index) % 24).padStart(2, '0')} 点`;
    }

    function parseMinutes(text) {
      const hits = String(text || '').match(/(\d+)\s*小时|(\d+)\s*分钟/g);
      if (!hits) return 0;
      let total = 0;
      for (const part of hits) {
        const num = Number(part.replace(/[^\d]/g, ''));
        total += part.includes('小时') ? num * 60 : num;
      }
      return total;
    }

    function Button({ children, primary, subtle, danger, disabled, onClick, title }) {
      const className = `wob-btn${primary ? ' primary' : ''}${subtle ? ' subtle' : ''}${danger ? ' danger' : ''}`;
      return h('button', { type: 'button', className, disabled, onClick, title }, children);
    }

    function Pill({ children }) {
      return h('span', { className: 'wob-pill' }, children);
    }

    function BarGroup({ entries }) {
      // 接口按时长以外的偏好度返回，条宽代表量级，按时长降序重排
      const sorted = [...entries].sort((left, right) => (Number(right.weight) || 0) - (Number(left.weight) || 0));
      const max = Math.max(...sorted.map((entry) => Number(entry.weight) || 0), 1);
      return h('div', { className: 'wob-bars' }, sorted.map((entry, index) => {
        const width = Math.max(3, ((Number(entry.weight) || 0) / max) * 100).toFixed(1);
        return h('div', { className: 'wob-bar', key: `${entry.name}-${index}` },
          h('span', { className: 'wob-bar-name', title: entry.name }, entry.name),
          h('span', { className: 'wob-bar-track' }, h('span', { className: 'wob-bar-fill', style: { width: `${width}%` } })),
          h('span', { className: 'wob-bar-value' }, entry.note),
        );
      }));
    }

    function hasReadingExtras(item = {}) {
      return Boolean(
        (item.readStat || []).some((entry) => entry.stat)
        || typeof item.compare === 'number'
        || item.wrReadTime || item.wrListenTime
        || (item.preferCategory || []).some((entry) => entry.categoryTitle && Number(entry.readingTime || 0) > 0)
        || (item.preferAuthor || []).some((entry) => entry.name)
        || (item.preferPublisher || []).some((entry) => entry.name)
        || item.preferTimeWord || (item.preferTime || []).length
        || (item.preferBooks || []).some((entry) => entry.bookInfo?.title)
        || (item.medals || []).length,
      );
    }

    function ReadingExtras({ item }) {
      const blocks = [];
      const facts = [];

      for (const entry of item.readStat || []) {
        if (!entry.stat) continue;
        const text = String(entry.counts || '');
        const num = text.replace(/[^\d.]/g, '');
        facts.push({ num: num || text, unit: num ? text.slice(num.length) : '', cap: entry.stat });
      }
      if (typeof item.compare === 'number') {
        const up = item.compare >= 0;
        facts.push({
          num: `${up ? '↑' : '↓'}${Math.abs(item.compare * 100).toFixed(1)}%`,
          unit: '',
          cap: '较上一周期日均',
          tone: up ? 'up' : 'down',
        });
      }
      if (facts.length) {
        blocks.push(h('div', { className: `wob-extra-facts${facts.length === 1 ? ' single' : ''}`, key: 'facts' },
          facts.map((fact, index) => h('div', { className: 'wob-extra-fact', key: `${fact.cap}-${index}` },
            h('div', { className: `wob-extra-num${fact.tone ? ` ${fact.tone}` : ''}` },
              fact.num,
              fact.unit ? h('span', { className: 'wob-extra-unit' }, fact.unit) : null,
            ),
            h('div', { className: 'wob-extra-cap' }, fact.cap),
          )),
        ));
      }

      if (item.wrReadTime || item.wrListenTime) {
        const read = Number(item.wrReadTime || 0);
        const listen = Number(item.wrListenTime || 0);
        const share = (read / (read + listen || 1)) * 100;
        blocks.push(h('div', { className: 'wob-extra-row', key: 'composition' },
          h('div', { className: 'wob-extra-title' }, '阅读构成'),
          h('div', { className: 'wob-split-bar' },
            h('span', { className: 'wob-split-read', style: { width: `${share.toFixed(1)}%` } }),
            h('span', { className: 'wob-split-listen', style: { width: `${(100 - share).toFixed(1)}%` } }),
          ),
          h('div', { className: 'wob-extra-legend' },
            h('span', null, h('span', { className: 'wob-dot read' }), `文字阅读 ${duration(read)}`),
            h('span', null, h('span', { className: 'wob-dot listen' }), `听书 ${duration(listen)}`),
            item.readRate != null ? h('span', null, `文字占 ${Math.round(Number(item.readRate))}%`) : null,
          ),
        ));
      }

      const categories = (item.preferCategory || [])
        .filter((entry) => entry.categoryTitle && Number(entry.readingTime || 0) > 0)
        .slice(0, 5);
      if (categories.length) {
        blocks.push(h('div', { className: 'wob-extra-row', key: 'categories' },
          h('div', { className: 'wob-extra-title' }, '偏好分类'),
          h(BarGroup, {
            entries: categories.map((entry) => ({
              name: entry.categoryTitle,
              weight: entry.readingTime,
              note: `${duration(entry.readingTime)} · ${Number(entry.readingCount || 0)} 本`,
            })),
          }),
        ));
      }

      const authors = (item.preferAuthor || []).filter((entry) => entry.name).slice(0, 5);
      if (authors.length) {
        blocks.push(h('div', { className: 'wob-extra-row', key: 'authors' },
          h('div', { className: 'wob-extra-title' }, '偏好作者',
            item.authorCount ? h('span', { className: 'wob-meta' }, `${Number(item.authorCount)} 位作者中`) : null),
          h(BarGroup, {
            entries: authors.map((entry) => ({
              name: entry.name,
              weight: parseMinutes(entry.readTime),
              note: `${entry.readTime || ''} · ${Number(entry.count || 0)} 本`,
            })),
          }),
        ));
      }

      const publishers = (item.preferPublisher || []).filter((entry) => entry.name).slice(0, 3);
      if (publishers.length) {
        blocks.push(h('div', { className: 'wob-extra-row', key: 'publishers' },
          h('div', { className: 'wob-extra-title' }, '偏好出版方'),
          h(BarGroup, {
            entries: publishers.map((entry) => ({
              name: entry.name,
              weight: entry.count,
              note: `${Number(entry.count || 0)} 本`,
            })),
          }),
        ));
      }

      const slots = item.preferTime || [];
      if (item.preferTimeWord || slots.length) {
        const max = Math.max(...slots.map((value) => Number(value) || 0), 1);
        const hottest = peakHours(slots).join('、');
        const note = `${item.preferTimeWord || '暂无文案'}${hottest ? `（最集中在 ${hottest}）` : ''}`;
        blocks.push(h('div', { className: 'wob-extra-row', key: 'time' },
          h('div', { className: 'wob-extra-title' }, '偏好时段'),
          h('div', { className: 'wob-hour-heat' }, slots.map((value, index) => {
            const ratio = (Number(value) || 0) / max;
            const style = ratio > 0
              ? { background: `color-mix(in srgb, var(--wob-accent) ${Math.round(12 + ratio * 88)}%, transparent)` }
              : undefined;
            return h('span', {
              className: 'wob-hour-cell',
              key: index,
              style,
              title: `${fmtHour(index)} · ${duration(value)}`,
            });
          })),
          h('div', { className: 'wob-hour-axis' }, Array.from({ length: 24 }, (_, index) => h('span', { key: index }, [0, 6, 12, 18].includes(index) ? fmtHour(index).replace(' 点', '') : ''))),
          h('div', { className: 'wob-extra-legend' }, h('span', null, note)),
        ));
      }

      const cards = (item.preferBooks || []).filter((entry) => (entry.bookInfo || {}).title).slice(0, 6);
      if (cards.length) {
        blocks.push(h('div', { className: 'wob-extra-row', key: 'books' },
          h('div', { className: 'wob-extra-title' }, '偏好书单'),
          h('div', { className: 'wob-tags' }, cards.map((entry, index) =>
            h('span', { className: 'wob-tag', key: index },
              h('span', { className: 'wob-tag-kind' }, entry.title),
              entry.bookInfo.title,
            ),
          )),
        ));
      }

      const medals = item.medals || [];
      if (medals.length) {
        const names = [];
        for (const medal of medals) {
          if (medal.name && !names.includes(medal.name)) names.push(medal.name);
          if (names.length === 3) break;
        }
        blocks.push(h('div', { className: 'wob-extra-row', key: 'medals' },
          h('div', { className: 'wob-extra-title' }, '阅读勋章'),
          h('div', { className: 'wob-tags' },
            h('span', { className: 'wob-tag strong' }, `${medals.length} 枚`),
            names.map((name, index) => h('span', { className: 'wob-tag', key: index }, name)),
            medals.length > names.length ? h('span', { className: 'wob-tag' }, '等') : null,
          ),
        ));
      }

      if (!blocks.length) return null;
      return h('div', { className: 'wob-extra-body' }, blocks);
    }

    function StatsCards({ snapshot }) {
      const reading = snapshot?.reading || {};
      const details = snapshot?.noteDetails || [];
      const underlines = details.reduce((sum, item) => sum + (item.bookmarkList?.updated || []).length, 0);
      const reviews = details.reduce((sum, item) => sum + (item.mineReviews || []).length, 0);
      const cards = [
        ['本月阅读', duration(reading.monthly?.totalReadTime), `${reading.monthly?.readDays || 0} 天有效阅读`],
        ['今年阅读', duration(reading.annually?.totalReadTime), `${reading.annually?.readDays || 0} 天有效阅读`],
        ['累计阅读', duration(reading.overall?.totalReadTime), `${reading.overall?.readDays || 0} 天有效阅读`],
        ['笔记内容', String(snapshot?.notebooksMeta?.totalNoteCount || 0), `${underlines} 条划线 · ${reviews} 条想法/点评`],
      ];
      return h('div', { className: 'wob-cards' }, cards.map(([label, value, note]) =>
        h('div', { className: 'wob-card', key: label },
          h('div', { className: 'wob-card-label' }, label),
          h('div', { className: 'wob-card-value' }, value),
          h('div', { className: 'wob-meta' }, note),
        ),
      ));
    }

    function Section({ title, meta, children, className }) {
      return h('section', { className: `wob-section${className ? ` ${className}` : ''}` },
        h('div', { className: 'wob-section-head' },
          h('h2', null, title),
          meta ? h('span', { className: 'wob-meta' }, meta) : null,
        ),
        h('div', { className: 'wob-section-body' }, children),
      );
    }

    function ReadingTable({ snapshot }) {
      const reading = snapshot?.reading || {};
      const rows = MODES.map((mode) => {
        const item = reading[mode] || {};
        const average = item.dayAverageReadTime
          ? `${duration(item.dayAverageReadTime)}${item.dayAverageBasis === 'readDays' ? '（按阅读日）' : ''}`
          : '—';
        const top = (item.readLongest || []).slice(0, 5);
        return h('tr', { key: mode },
          h('td', null, h(Pill, null, labels[mode])),
          h('td', null, String(item.readDays || 0)),
          h('td', null, duration(item.totalReadTime)),
          h('td', null, average),
          h('td', null, top.length
            ? top.map((entry, index) => h('div', { key: index }, `${bookTitle(entry)} `, h('span', { className: 'wob-meta' }, duration(entry.readTime))))
            : h('span', { className: 'wob-meta' }, '暂无')),
        );
      });
      return h(Section, { title: '阅读统计', meta: '时长按秒转换，日均为自然日均' },
        h('div', { className: 'wob-table-wrap' },
          h('table', { className: 'wob-table' },
            h('thead', null, h('tr', null, ['周期', '阅读天数', '总时长', '自然日均', '读得最多'].map((text) => h('th', { key: text }, text)))),
            h('tbody', null, rows),
          ),
        ),
      );
    }

    function PreferenceSection({ snapshot }) {
      const reading = snapshot?.reading || {};
      const groups = MODES.filter((mode) => hasReadingExtras(reading[mode]));
      if (!groups.length) return null;
      return h(Section, { title: '阅读偏好', meta: '阅读构成、偏好与勋章' },
        groups.map((mode) => {
          const item = reading[mode] || {};
          const meta = item.readDays != null ? `阅读 ${item.readDays} 天 · ${duration(item.totalReadTime)}` : duration(item.totalReadTime);
          return h('details', { className: 'wob-extra-group', key: mode, open: mode === 'overall' },
            h('summary', null, h(Pill, null, labels[mode]), h('span', { className: 'wob-meta' }, meta)),
            h(ReadingExtras, { item }),
          );
        }),
      );
    }

    function NotebookOverview({ snapshot }) {
      const notebooks = useMemo(
        () => [...(snapshot?.notebooks || [])].sort((a, b) => noteTotal(b) - noteTotal(a)),
        [snapshot],
      );
      const meta = snapshot?.notebooksMeta || {};
      const rows = notebooks.map((item, index) => {
        const book = item.book || {};
        return h('tr', { key: item.bookId || index },
          h('td', null, String(index + 1)),
          h('td', null, h('strong', null, book.title || '未知书名')),
          h('td', null, book.author || ''),
          h('td', null, String(noteTotal(item))),
          h('td', null, String(Number(item.reviewCount || 0))),
          h('td', null, String(Number(item.noteCount || 0))),
          h('td', null, String(Number(item.bookmarkCount || 0))),
          h('td', null, `${Number(item.readingProgress || 0)}%`),
        );
      });
      return h(Section, { title: '笔记本概览', meta: `有笔记的书 ${Number(meta.totalBookCount || 0)} · 笔记总数 ${Number(meta.totalNoteCount || 0)}` },
        h('div', { className: 'wob-table-wrap' },
          h('table', { className: 'wob-table wob-table-notebook' },
            h('thead', null, h('tr', null, ['#', '书名', '作者', '总数', '想法/点评', '划线', '书签', '进度'].map((text) => h('th', { key: text }, text)))),
            h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colSpan: 8 }, h('span', { className: 'wob-meta' }, '暂无笔记本数据。')))),
          ),
        ),
      );
    }

    function ReadingDetail({ readInfo }) {
      if (!readInfo || !Object.keys(readInfo).length) return null;
      const detail = readInfo.readDetail || {};
      const facts = [
        ['起读', localDate(readInfo.readingBookDate || detail.beginReadingDate)],
        ['读完', localDate(readInfo.finishedDate)],
        ['最近阅读', localDate(detail.lastReadingDate)],
        ['阅读天数', detail.totalReadDay ? `${detail.totalReadDay} 天` : ''],
        ['累计时长', readInfo.readingTime || detail.totalReadingTime ? duration(readInfo.readingTime ?? detail.totalReadingTime) : ''],
        ['最长连续', detail.continueReadDays ? `${detail.continueReadDays} 天` : ''],
        ['单日最久', detail.longestReadingDate ? `${localDate(detail.longestReadingDate)}（${duration(detail.longestReadingTime)}）` : ''],
      ].filter(([, value]) => value);
      const daily = Array.isArray(detail.data)
        ? [...detail.data].sort((a, b) => Number(b.readDate || 0) - Number(a.readDate || 0))
        : [];
      return h('div', { className: 'wob-reading-detail' },
        h('h3', null, '阅读明细'),
        facts.length ? h('div', { className: 'wob-reading-facts' }, facts.map(([label, value]) =>
          h('div', { className: 'wob-reading-fact', key: label },
            h('span', null, label),
            h('strong', null, value),
          ),
        )) : null,
        daily.length ? h('div', { className: 'wob-daily-wrap' },
          h('div', { className: 'wob-daily-title' }, `逐日阅读（${daily.length} 天）`),
          h('div', { className: 'wob-table-wrap wob-daily-table' },
            h('table', { className: 'wob-table' },
              h('thead', null, h('tr', null, h('th', null, '日期'), h('th', null, '阅读时长'))),
              h('tbody', null, daily.slice(0, 31).map((entry) => h('tr', { key: entry.readDate },
                h('td', null, localDate(entry.readDate)),
                h('td', null, duration(entry.readTime)),
              ))),
            ),
          ),
          daily.length > 31 ? h('div', { className: 'wob-meta' }, `面板仅显示最近 31 天，Markdown 保留全部 ${daily.length} 天。`) : null,
        ) : h('div', { className: 'wob-meta' }, '服务端未提供逐日阅读明细；这不代表没有阅读记录。'),
      );
    }

    function BookCard({ book, exportedAt }) {
      const bookmarkList = book.bookmarkList || {};
      const chapters = new Map((bookmarkList.chapters || []).map((chapter) => [String(chapter.chapterUid), chapter.title || '']));
      const underlines = bookmarkList.updated || [];
      const reviews = (book.mineReviews || []).map((wrapper) => wrapper.review || {});
      const link = book.readerLink || book.deepLink;
      const progress = book.readInfo?.readingProgress ?? book.readingProgress ?? 0;
      return h('details', { className: 'wob-book' },
        h('summary', null,
          h('span', { className: 'wob-book-title' }, `${book.title || book.bookId}${book.author ? ` - ${book.author}` : ''}`),
          h('span', { className: 'wob-meta' }, `划线 ${underlines.length} · 想法/点评 ${reviews.length} · 进度 ${progress}%`),
        ),
        h('div', { className: 'wob-detail-body' },
          link ? h('div', { className: 'wob-book-link' }, h('a', { href: link, target: '_blank', rel: 'noreferrer' }, '在微信读书中打开')) : null,
          h(ReadingDetail, { readInfo: book.readInfo }),
          h('div', { className: 'wob-split' },
            h('div', null,
              h('h3', null, '划线'),
              underlines.length ? h('div', { className: 'wob-rank-list' }, underlines.map((item, index) => {
                const chapter = chapters.get(String(item.chapterUid)) || '';
                return h('div', { className: 'wob-rank-item', key: item.bookmarkId || index },
                  h('div', { className: 'wob-meta' }, `${index + 1}. ${chapter} ${localDate(item.createTime)}`.trim()),
                  h('blockquote', null, item.markText || ''),
                );
              })) : h('div', { className: 'wob-empty-inline' }, h('strong', null, '没有划线'), h('div', null, '这本书没有可导出的划线内容。')),
            ),
            h('div', null,
              h('h3', null, '个人想法/点评'),
              reviews.length ? h('div', { className: 'wob-rank-list' }, reviews.map((review, index) => {
                const where = review.chapterName || '整本书/未标章节';
                return h('div', { className: 'wob-rank-item', key: review.reviewId || index },
                  h('div', { className: 'wob-meta' }, `${index + 1}. ${where} ${localDate(review.createTime)}`.trim()),
                  review.abstract ? h('blockquote', null, review.abstract) : null,
                  review.content ? h('div', { className: 'wob-thought' }, review.content) : null,
                );
              })) : h('div', { className: 'wob-empty-inline' }, h('strong', null, '没有想法/点评'), h('div', null, '这本书没有个人想法或点评内容。')),
            ),
          ),
          exportedAt ? h('div', { className: 'wob-meta wob-exported' }, `导出日期：${String(exportedAt).slice(0, 10)}`) : null,
        ),
      );
    }

    function BooksSection({ snapshot }) {
      const books = useMemo(
        () => [...(snapshot?.noteDetails || [])].sort((left, right) => noteTotal({
          reviewCount: right.countReview,
          noteCount: right.countNote,
          bookmarkCount: right.countBookmark,
        }) - noteTotal({
          reviewCount: left.countReview,
          noteCount: left.countNote,
          bookmarkCount: left.countBookmark,
        })),
        [snapshot],
      );
      return h(Section, { title: '划线与个人想法/点评', meta: `${books.length} 本书` },
        books.length
          ? books.map((book) => h(BookCard, { key: book.bookId, book, exportedAt: snapshot.exportedAt }))
          : h('div', { className: 'wob-empty-inline' }, h('strong', null, '暂无笔记内容'), h('div', null, '当前账号没有可导出的划线或想法。')),
      );
    }

    function RecommendSection({ snapshot }) {
      const books = snapshot?.recommend?.books || [];
      return h(Section, { title: '个性化推荐', meta: '来自微信读书推荐' },
        books.length ? h('div', { className: 'wob-recommend-grid' }, books.map((book, index) => h('div', { className: 'wob-rank-item', key: book.bookId || index },
          h('strong', null, `${index + 1}. ${book.title || '未知书名'}`),
          h('div', { className: 'wob-recommend-meta' }, `${book.author || '未知作者'} · ${book.category || '未分类'} · ${book.newRating != null ? `评分 ${book.newRating}` : '暂无评分'}`),
          book.reason ? h('div', { className: 'wob-meta' }, `推荐理由：${book.reason}`) : null,
        ))) : h('div', { className: 'wob-empty-inline' }, h('strong', null, '暂无推荐'), h('div', null, '推荐数据暂时为空。')),
      );
    }

    function App() {
      const [data, setData] = useState(null);
      const [keyInput, setKeyInput] = useState('');
      const [vaultPath, setVaultPath] = useState('');
      const [fetchBookExtra, setFetchBookExtra] = useState(false);
      const [full, setFull] = useState(false);
      const [busy, setBusy] = useState('');
      const [message, setMessage] = useState('正在读取本地配置和最近导出…');
      const [error, setError] = useState('');
      const dirty = useRef(false);
      const snapshot = data?.snapshot;
      const status = data?.status || {};

      const applyState = useCallback((next) => {
        setData(next);
        if (!dirty.current) {
          setVaultPath(next.settings?.vaultPath || '');
          setFetchBookExtra(Boolean(next.settings?.fetchBookExtra));
        }
      }, []);

      const load = useCallback(async (quiet = false) => {
        try {
          const next = await api('state');
          applyState(next);
          if (!quiet) {
            setError('');
            if (!next.snapshot) setMessage(next.configured ? '已连接账号，尚未同步。' : '请先配置微信读书 API Key。');
            else setMessage(`最近同步：${next.snapshot.exportedAt || '未知'}`);
          }
          return next;
        } catch (err) {
          if (!quiet) {
            setError(err.message);
            setMessage('读取插件状态失败。');
          }
          return null;
        }
      }, [applyState]);

      useEffect(() => { load(); }, [load]);
      useEffect(() => {
        if (!status.running && busy !== 'sync') return undefined;
        const timer = setInterval(() => load(true), 1800);
        return () => clearInterval(timer);
      }, [status.running, busy, load]);

      async function action(name, task, success) {
        setBusy(name);
        setError('');
        try {
          const result = await task();
          const next = await api('state');
          applyState(next);
          const obsidian = result?.obsidian;
          if (obsidian?.error) {
            setError(`Obsidian 导出失败：${obsidian.error}`);
          } else if (success) {
            setMessage(typeof success === 'function' ? success(result) : success);
          } else if (!next.snapshot) {
            setMessage(next.configured ? '已连接账号，尚未同步。' : '请先配置微信读书 API Key。');
          } else {
            setMessage(`最近同步：${next.snapshot.exportedAt || '未知'}`);
          }
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy('');
        }
      }

      const saveKey = () => action('key', async () => {
        await api('key', { method: 'POST', body: JSON.stringify({ key: keyInput }) });
        setKeyInput('');
      }, 'API Key 已校验并保存。');

      const removeKey = () => {
        if (!window.confirm('确定解绑当前 API Key 吗？已有本地快照不会被删除。')) return;
        action('key', () => api('key', { method: 'DELETE' }), '已解绑 API Key。');
      };

      const saveSettings = () => action('settings', async () => {
        await api('settings', { method: 'POST', body: JSON.stringify({ vaultPath, fetchBookExtra }) });
        dirty.current = false;
      }, '设置已保存。');

      const sync = () => action('sync', () => api('sync', { method: 'POST', body: JSON.stringify({ full }) }), (result) => {
        const obsidian = result?.obsidian || {};
        if (obsidian.count > 0) return `同步完成，已写入 ${obsidian.count} 个 Markdown 文件。`;
        if (vaultPath.trim()) return '同步完成，快照已保存；当前没有需要写入的 Markdown 文件。';
        return '同步完成，快照已保存；未填写 Obsidian 目录，跳过笔记导出。';
      });

      const reexport = () => action('export', () => api('export', { method: 'POST', body: '{}' }), (result) => `已重新导出 ${result?.obsidian?.count || 0} 个 Markdown 文件。`);

      const configured = Boolean(data?.configured);
      const accountName = snapshot?.profile?.name;

      return h('div', { className: 'wob-root' },
        h('style', null, CSS),
        h('header', { className: 'wob-topbar' },
          h('div', { className: 'wob-topbar-inner' },
            h('div', { className: 'wob-brand' },
              h('div', { className: 'wob-brand-mark' }, h(BookIcon, { size: 24 })),
              h('div', null,
                h('h1', null, '微信读书记录'),
                h('div', { className: 'wob-brand-sub' }, '本地查询 · 本地保存'),
              ),
            ),
            h('div', { className: 'wob-controls' },
              h('div', { className: 'wob-input-group' },
                h('input', {
                  className: 'wob-input',
                  type: 'password',
                  value: keyInput,
                  placeholder: configured ? `${data?.keyPreview || '已保存'}（输入新 Key 可替换）` : '输入 WEREAD API Key，例如 wrk-...',
                  'aria-label': '微信读书 API Key',
                  autoComplete: 'new-password',
                  spellCheck: false,
                  onChange: (event) => setKeyInput(event.target.value),
                  onKeyDown: (event) => { if (event.key === 'Enter' && keyInput.trim() && !busy) saveKey(); },
                }),
                h(Button, { subtle: true, disabled: Boolean(busy) || !keyInput.trim(), onClick: saveKey, title: '保存并校验 API Key' }, busy === 'key' ? '校验中…' : '保存 Key'),
              ),
              h('div', { className: 'wob-input-group' },
                h('input', {
                  className: 'wob-input',
                  value: vaultPath,
                  placeholder: 'Obsidian 笔记库目录（留空则不导出，如 E:\\Books）',
                  'aria-label': 'Obsidian 导出目录',
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: (event) => { dirty.current = true; setVaultPath(event.target.value); },
                }),
                h(Button, { subtle: true, disabled: Boolean(busy), onClick: saveSettings }, busy === 'settings' ? '保存中…' : '保存目录'),
              ),
              h('div', { className: 'wob-control-actions' },
                h(Button, { primary: true, disabled: Boolean(busy) || !configured, onClick: sync }, busy === 'sync' ? '同步中…' : '立即同步'),
                h(Button, { subtle: true, disabled: Boolean(busy) || !snapshot, onClick: reexport, title: '按上次快照重新写入 Obsidian，不请求微信读书' }, busy === 'export' ? '导出中…' : '重新导出'),
              ),
            ),
          ),
        ),

        h('main', { className: 'wob-shell' },
          h('div', { className: 'wob-hero' },
            h('div', { className: 'wob-hero-icon' }, h(BookIcon, { size: 54 })),
            h('div', { className: 'wob-status-card' },
              h('div', { className: 'wob-status-title' }, '当前状态'),
              h('div', { className: 'wob-status-text' }, message),
              error ? h('div', { className: 'wob-error', role: 'alert' }, error) : null,
              status.running ? h('div', { className: 'wob-progress-block' },
                h('div', { className: 'wob-meta' }, `${status.phase || '同步中'}：${status.completed || 0}/${status.total || 0}，完整刷新 ${status.refreshed || 0}，跳过正文 ${status.skipped || 0}`),
                h('progress', { className: 'wob-progress', max: Math.max(1, status.total || 1), value: status.completed || 0 }),
              ) : null,
              h('div', { className: 'wob-status-options' },
                accountName ? h('span', { className: 'wob-account' }, `当前账号：${accountName}`) : null,
                h('label', { className: 'wob-check' },
                  h('input', { type: 'checkbox', checked: fetchBookExtra, onChange: (event) => { dirty.current = true; setFetchBookExtra(event.target.checked); } }),
                  ' 补充出版社、分类、ISBN（较慢）',
                ),
                h('label', { className: 'wob-check' },
                  h('input', { type: 'checkbox', checked: full, onChange: (event) => setFull(event.target.checked) }),
                  ' 下次强制全量同步',
                ),
                configured ? h('button', { type: 'button', className: 'wob-link-btn', disabled: Boolean(busy), onClick: removeKey }, '解绑 Key') : null,
              ),
            ),
          ),

          snapshot?.notices?.length ? h('div', { className: 'wob-notice' }, snapshot.notices.map((notice, index) =>
            h('div', { key: index }, notice.message || `微信读书 Skill 有更新${notice.latest_version ? `：${notice.latest_version}` : ''}`),
          )) : null,
          snapshot?.errors?.length ? h('div', { className: 'wob-error wob-error-block' },
            h('strong', null, `本次有 ${snapshot.errors.length} 项数据未取到`),
            snapshot.errors.map((item, index) => h('div', { key: index }, item)),
          ) : null,

          snapshot ? h(React.Fragment, null,
            h(StatsCards, { snapshot }),
            h(ReadingTable, { snapshot }),
            h(PreferenceSection, { snapshot }),
            h(NotebookOverview, { snapshot }),
            h(BooksSection, { snapshot }),
            h(RecommendSection, { snapshot }),
          ) : h('div', { className: 'wob-empty' },
            h('strong', null, '还没有可显示的导出内容'),
            h('div', null, '填写 API Key 后点击“立即同步”，完成后这里会显示阅读统计、笔记和推荐。'),
          ),

          h('footer', { className: 'wob-footer' },
            h('div', { className: 'wob-author-card' },
              h('span', null, '开发 By：吹梦到西洲丶'),
              h('span', null, '邮箱：', h('a', { href: 'mailto:DreamonLei@qq.com' }, 'DreamonLei@qq.com')),
            ),
            h('div', { className: 'wob-footer-note' }, `微信读书 Skill ${data?.skillVersion || '1.0.7'} · 数据仅保存在本机与你的 Obsidian 库`),
          ),
        ),
      );
    }

    const CSS = `
      .wob-root{
        --wob-text:var(--dsw-alias-label-primary,#102033);
        --wob-muted:var(--dsw-alias-label-secondary,#64798a);
        --wob-faint:var(--dsw-alias-label-tertiary,#7a8b99);
        --wob-surface:#ffffff;
        --wob-surface-soft:#f3fbff;
        --wob-line:#d8ebf7;
        --wob-line-strong:#b8dff8;
        --wob-accent:#16a9f4;
        --wob-accent-strong:#0f7fdf;
        --wob-accent-deep:#0875c9;
        --wob-accent-soft:rgba(22,169,244,.08);
        --wob-pill-bg:#e9f7ff;
        --wob-pill-text:#0875c9;
        --wob-quote-bg:#edf8ff;
        --wob-quote-text:#113955;
        --wob-thought-bg:#fcfcfd;
        --wob-input-bg:rgba(255,255,255,.92);
        --wob-hour-empty:#e8f4fc;
        --wob-split-listen:#a8d3f2;
        --wob-danger:#b42318;
        --wob-danger-bg:#fff4f2;
        --wob-danger-line:#f0b8b4;
        --wob-warn:#b7791f;
        --wob-topbar-bg:rgba(247,252,255,.9);
        --wob-head-bg:linear-gradient(180deg,rgba(251,253,252,.96),rgba(246,250,248,.96));
        --wob-card-bg:rgba(255,255,255,.86);
        --wob-hero-bg:linear-gradient(180deg,rgba(255,255,255,.93),rgba(246,251,255,.88)),radial-gradient(circle at 86% 78%,rgba(22,169,244,.18),transparent 34%);
        --wob-page-bg:radial-gradient(circle at 8% 0%,rgba(33,180,247,.28),transparent 34%),radial-gradient(circle at 92% 6%,rgba(73,151,255,.22),transparent 32%),linear-gradient(180deg,#fbfdff 0%,#edf8ff 46%,#f7fbff 100%);
        --wob-shadow:0 10px 26px rgba(25,55,49,.06);
        --wob-shadow-lg:0 20px 52px rgba(11,114,197,.13);
        --wob-gradient:linear-gradient(135deg,#25b8ff,#0c7dde);
        --wob-btn-shadow:0 10px 20px rgba(19,145,226,.22);
        --wob-btn-shadow-hover:0 14px 26px rgba(19,145,226,.28);
        height:100%;overflow:auto;background:var(--wob-page-bg);color:var(--wob-text);
        font:14px/1.62 var(--dsw-font-family,"Microsoft YaHei","Segoe UI",Arial,sans-serif);
        box-sizing:border-box;
      }
      body[data-ds-dark-theme] .wob-root{
        --wob-text:var(--dsw-alias-label-primary,#ededef);
        --wob-muted:var(--dsw-alias-label-secondary,#a9abb2);
        --wob-faint:var(--dsw-alias-label-tertiary,#85878e);
        --wob-surface:#1f2022;
        --wob-surface-soft:rgba(77,184,255,.07);
        --wob-line:#ffffff1f;
        --wob-line-strong:#ffffff33;
        --wob-accent:#4db8ff;
        --wob-accent-strong:#7cc7ff;
        --wob-accent-deep:#9bd6ff;
        --wob-accent-soft:rgba(77,184,255,.12);
        --wob-pill-bg:rgba(77,184,255,.14);
        --wob-pill-text:#8fd4ff;
        --wob-quote-bg:rgba(77,184,255,.10);
        --wob-quote-text:#d9ecfb;
        --wob-thought-bg:rgba(255,255,255,.04);
        --wob-input-bg:rgba(255,255,255,.06);
        --wob-hour-empty:rgba(255,255,255,.07);
        --wob-split-listen:#3a6785;
        --wob-danger:#ff8a80;
        --wob-danger-bg:rgba(242,90,90,.12);
        --wob-danger-line:rgba(242,90,90,.4);
        --wob-warn:#f0b55b;
        --wob-topbar-bg:rgba(21,21,23,.9);
        --wob-head-bg:linear-gradient(180deg,rgba(255,255,255,.035),rgba(255,255,255,.015));
        --wob-card-bg:rgba(35,36,38,.86);
        --wob-hero-bg:linear-gradient(180deg,rgba(35,36,38,.95),rgba(28,32,36,.92)),radial-gradient(circle at 86% 78%,rgba(77,184,255,.15),transparent 34%);
        --wob-page-bg:radial-gradient(circle at 8% 0%,rgba(34,140,220,.16),transparent 34%),radial-gradient(circle at 92% 6%,rgba(55,110,220,.13),transparent 32%),linear-gradient(180deg,#131417 0%,#151517 50%,#17181b 100%);
        --wob-shadow:0 10px 26px rgba(0,0,0,.25);
        --wob-shadow-lg:0 20px 52px rgba(0,0,0,.38);
        --wob-gradient:linear-gradient(135deg,#2ea9ff,#167fd6);
        --wob-btn-shadow:0 10px 20px rgba(0,0,0,.28);
        --wob-btn-shadow-hover:0 14px 26px rgba(0,0,0,.36);
      }
      .wob-root *{box-sizing:border-box}
      .wob-root h1,.wob-root h2,.wob-root h3,.wob-root p{margin:0}
      .wob-root button,.wob-root input{font:inherit}
      .wob-root a{color:var(--wob-accent-deep);text-decoration:none}
      .wob-root a:hover{text-decoration:underline}
      .wob-meta{color:var(--wob-muted);font-size:13px;font-weight:400}
      .wob-topbar{position:sticky;top:0;z-index:8;border-bottom:1px solid var(--wob-line);background:var(--wob-topbar-bg);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
      .wob-topbar-inner{max-width:1220px;margin:0 auto;padding:14px 22px;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:18px}
      .wob-brand{display:flex;align-items:center;gap:11px;min-width:210px}
      .wob-brand-mark{width:42px;height:42px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#fff;background:var(--wob-gradient);box-shadow:0 12px 26px rgba(22,169,244,.26);flex:none}
      .wob-brand h1{font-size:19px;line-height:1.1;letter-spacing:0;font-weight:800}
      .wob-brand-sub{color:var(--wob-muted);font-size:12px;margin-top:3px}
      .wob-controls{display:grid;grid-template-columns:minmax(0,.92fr) minmax(0,1.28fr) auto;gap:10px;align-items:center;min-width:0}
      .wob-input-group{display:flex;align-items:center;gap:6px;min-width:0}
      .wob-input{min-width:0;flex:1;height:42px;border:1px solid var(--wob-line);border-radius:7px;padding:8px 11px;color:var(--wob-text);background:var(--wob-input-bg);outline:none}
      .wob-input::placeholder{color:var(--wob-faint)}
      .wob-input:focus{border-color:var(--wob-accent);box-shadow:0 0 0 3px var(--wob-accent-soft)}
      .wob-control-actions{display:flex;gap:8px;align-items:center}
      .wob-btn{border:1px solid transparent;border-radius:7px;min-height:38px;padding:8px 13px;cursor:pointer;white-space:nowrap;transition:transform .16s ease,box-shadow .16s ease,opacity .16s ease,border-color .16s ease,background .16s ease}
      .wob-btn.primary{color:#fff;background:var(--wob-gradient);box-shadow:var(--wob-btn-shadow)}
      .wob-btn.primary:hover:not(:disabled){transform:translateY(-1px);box-shadow:var(--wob-btn-shadow-hover)}
      .wob-btn.subtle{color:var(--wob-accent-deep);background:var(--wob-surface);border-color:var(--wob-line);min-height:42px}
      .wob-btn.subtle:hover:not(:disabled){border-color:var(--wob-accent);background:var(--wob-accent-soft)}
      .wob-btn:disabled{opacity:.56;cursor:not-allowed;transform:none;box-shadow:none}
      .wob-shell{max-width:1220px;margin:0 auto;padding:20px 22px 54px}
      .wob-hero{margin-top:0;padding:20px;display:grid;grid-template-columns:112px minmax(0,1fr);gap:16px;align-items:stretch;border:1px solid var(--wob-line);border-radius:22px;background:var(--wob-hero-bg);box-shadow:var(--wob-shadow-lg)}
      .wob-hero-icon{width:112px;height:112px;border-radius:24px;display:flex;align-items:center;justify-content:center;color:#fff;background:var(--wob-gradient);box-shadow:0 20px 42px rgba(19,145,226,.28);align-self:center}
      .wob-status-card{min-height:112px;padding:15px 16px;border:1px solid var(--wob-line);border-radius:14px;background:linear-gradient(180deg,var(--wob-surface),var(--wob-surface-soft));display:flex;flex-direction:column;gap:7px;min-width:0}
      .wob-status-title{color:var(--wob-muted);font-size:12px;text-transform:uppercase;letter-spacing:.08em}
      .wob-status-text{color:var(--wob-text);font-size:14px;overflow-wrap:anywhere}
      .wob-error{padding:10px 13px;border:1px solid var(--wob-danger-line);border-radius:8px;color:var(--wob-danger);background:var(--wob-danger-bg);overflow-wrap:anywhere}
      .wob-error-block{margin-top:16px}
      .wob-notice{margin-top:14px;padding:11px 13px;border:1px solid var(--wob-line);border-radius:8px;color:var(--wob-muted);background:var(--wob-card-bg);font-size:13px}
      .wob-progress-block{display:grid;gap:5px}
      .wob-progress{width:100%;height:7px;accent-color:var(--wob-accent)}
      .wob-status-options{display:flex;flex-wrap:wrap;align-items:center;gap:7px 16px;margin-top:2px;color:var(--wob-muted);font-size:12px}
      .wob-account{color:var(--wob-accent-deep);font-weight:700}
      .wob-check{display:inline-flex;align-items:center;gap:5px;cursor:pointer}
      .wob-check input{accent-color:var(--wob-accent);margin:0}
      .wob-link-btn{border:0;background:none;padding:0;color:var(--wob-danger);cursor:pointer;font-size:12px}
      .wob-link-btn:hover{text-decoration:underline}
      .wob-link-btn:disabled{opacity:.55;cursor:not-allowed}
      .wob-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-top:18px}
      .wob-card{position:relative;overflow:hidden;min-height:118px;padding:17px;border:1px solid var(--wob-line);border-radius:16px;background:var(--wob-card-bg);box-shadow:var(--wob-shadow)}
      .wob-card::after{content:"";position:absolute;inset:auto -22px -32px auto;width:98px;height:98px;border-radius:999px;background:var(--wob-accent-soft);pointer-events:none}
      .wob-card-label{color:var(--wob-muted);font-size:13px}
      .wob-card-value{margin-top:8px;font-size:25px;line-height:1.18;font-weight:800;letter-spacing:0;position:relative;z-index:1;overflow-wrap:anywhere}
      .wob-card .wob-meta{position:relative;z-index:1;margin-top:4px}
      .wob-section{margin-top:18px;overflow:hidden;border:1px solid var(--wob-line);border-radius:16px;background:var(--wob-card-bg);box-shadow:var(--wob-shadow)}
      .wob-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:14px;padding:16px 18px;border-bottom:1px solid var(--wob-line);background:var(--wob-head-bg)}
      .wob-section-head h2{font-size:17px;line-height:1.2;font-weight:800}
      .wob-section-body{padding:16px 18px}
      .wob-table-wrap{overflow-x:auto}
      .wob-table{width:100%;min-width:760px;border-collapse:collapse}
      .wob-table th,.wob-table td{text-align:left;border-bottom:1px solid var(--wob-line);padding:11px 9px;vertical-align:top}
      .wob-table th{color:var(--wob-muted);font-size:12px;font-weight:700;letter-spacing:.02em;background:var(--wob-surface-soft);white-space:nowrap}
      .wob-table tbody tr:hover{background:var(--wob-accent-soft)}
      .wob-table-notebook td{font-size:13px}
      .wob-pill{display:inline-flex;align-items:center;min-height:24px;padding:2px 8px;border-radius:999px;background:var(--wob-pill-bg);color:var(--wob-pill-text);font-size:12px;font-weight:700;white-space:nowrap}
      .wob-extra-group{margin-bottom:12px;border:1px solid var(--wob-line);border-radius:10px;background:var(--wob-surface);overflow:hidden}
      .wob-extra-group:last-child{margin-bottom:0}
      .wob-extra-group > summary{cursor:pointer;padding:12px 15px;font-weight:800;background:var(--wob-surface-soft);display:flex;align-items:center;gap:8px;flex-wrap:wrap;list-style-position:inside}
      .wob-extra-group[open] > summary{border-bottom:1px solid var(--wob-line)}
      .wob-extra-body{padding:14px 15px 16px}
      .wob-extra-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:10px}
      .wob-extra-facts.single{grid-template-columns:minmax(88px,150px);justify-content:start}
      .wob-extra-fact{padding:10px 12px;border:1px solid var(--wob-line);border-radius:8px;background:var(--wob-surface-soft)}
      .wob-extra-num{font-size:20px;font-weight:800;line-height:1.15;color:var(--wob-text)}
      .wob-extra-num.up{color:var(--wob-accent-strong)}
      .wob-extra-num.down{color:var(--wob-warn)}
      .wob-extra-unit{margin-left:2px;font-size:12px;font-weight:600;color:var(--wob-muted)}
      .wob-extra-cap{margin-top:4px;color:var(--wob-muted);font-size:12px}
      .wob-extra-row{margin-top:14px}
      .wob-extra-row + .wob-extra-row{border-top:1px dashed var(--wob-line);padding-top:14px}
      .wob-extra-title{margin-bottom:9px;font-size:13px;font-weight:700;color:var(--wob-text)}
      .wob-extra-title .wob-meta{margin-left:6px;font-size:12px}
      .wob-bars{display:grid;grid-template-columns:minmax(60px,120px) minmax(0,1fr) auto;gap:9px 10px;align-items:center;font-size:13px}
      .wob-bar{display:contents}
      .wob-bar-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--wob-text)}
      .wob-bar-track{height:9px;border-radius:5px;background:var(--wob-accent-soft);overflow:hidden}
      .wob-bar-fill{display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,var(--wob-accent-strong),var(--wob-accent))}
      .wob-bar-value{color:var(--wob-muted);font-size:12px;white-space:nowrap}
      .wob-split-bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--wob-accent-soft)}
      .wob-split-bar span{display:block;height:100%}
      .wob-split-read{background:linear-gradient(90deg,var(--wob-accent-strong),var(--wob-accent))}
      .wob-split-listen{background:var(--wob-split-listen)}
      .wob-extra-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-top:8px;font-size:12px;color:var(--wob-muted)}
      .wob-dot{display:inline-block;width:8px;height:8px;margin-right:5px;border-radius:50%;vertical-align:middle}
      .wob-dot.read{background:var(--wob-accent-strong)}
      .wob-dot.listen{background:var(--wob-split-listen)}
      .wob-hour-heat{display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:3px}
      .wob-hour-cell{height:24px;border-radius:4px;background:var(--wob-hour-empty)}
      .wob-hour-axis{display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:3px;margin-top:4px;font-size:10px;color:var(--wob-muted);text-align:center}
      .wob-tags{display:flex;flex-wrap:wrap;gap:7px}
      .wob-tag{padding:4px 10px;border:1px solid var(--wob-line);border-radius:999px;background:var(--wob-surface-soft);font-size:12px;color:var(--wob-text)}
      .wob-tag-kind{margin-right:5px;color:var(--wob-muted);font-size:11px}
      .wob-tag.strong{border-color:var(--wob-accent-strong);background:var(--wob-pill-bg);color:var(--wob-pill-text);font-weight:700}
      .wob-book{border:1px solid var(--wob-line);border-radius:10px;background:var(--wob-surface);margin-bottom:12px;overflow:hidden}
      .wob-book:last-child{margin-bottom:0}
      .wob-book > summary{cursor:pointer;padding:14px 15px;font-weight:800;background:var(--wob-head-bg);display:flex;align-items:baseline;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;list-style-position:inside}
      .wob-book-title{font-weight:800}
      .wob-detail-body{padding:0 14px 14px}
      .wob-book-link{margin:12px 0 0;font-size:13px}
      .wob-detail-body h3{margin:16px 0 9px;font-size:14px;color:var(--wob-text)}
      .wob-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
      .wob-rank-list{display:grid;gap:10px}
      .wob-rank-item{display:grid;gap:5px;padding:13px;border:1px solid var(--wob-line);border-radius:8px;background:linear-gradient(180deg,var(--wob-surface),var(--wob-surface-soft));min-width:0}
      .wob-rank-item strong{overflow-wrap:anywhere}
      .wob-root blockquote{margin:0;padding:11px 13px;border:0;border-left:4px solid var(--wob-accent);border-radius:5px;background:var(--wob-quote-bg);color:var(--wob-quote-text);white-space:pre-wrap;overflow-wrap:anywhere}
      .wob-thought{margin-top:0;padding:11px 13px;border:1px solid var(--wob-line);border-radius:8px;background:var(--wob-thought-bg);white-space:pre-wrap;overflow-wrap:anywhere}
      .wob-rank-item .wob-thought{margin-top:6px}
      .wob-reading-detail{margin-top:12px;padding:12px 13px;border:1px solid var(--wob-line);border-radius:9px;background:var(--wob-surface-soft)}
      .wob-reading-detail h3{margin:0 0 10px}
      .wob-reading-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px 10px}
      .wob-reading-fact{display:grid;gap:1px;padding:8px 10px;border:1px solid var(--wob-line);border-radius:7px;background:var(--wob-surface)}
      .wob-reading-fact span{font-size:11px;color:var(--wob-muted)}
      .wob-reading-fact strong{font-size:13px;font-weight:700;overflow-wrap:anywhere}
      .wob-daily-wrap{margin-top:12px}
      .wob-daily-title{margin-bottom:6px;font-size:12px;font-weight:700;color:var(--wob-muted)}
      .wob-daily-table{max-height:260px;overflow:auto;border:1px solid var(--wob-line);border-radius:7px;background:var(--wob-surface)}
      .wob-daily-table .wob-table{min-width:0}
      .wob-daily-table .wob-table th,.wob-daily-table .wob-table td{padding:6px 9px;font-size:12px}
      .wob-exported{margin-top:12px;text-align:right}
      .wob-empty-inline{padding:24px 16px;border:1px dashed var(--wob-line-strong);border-radius:8px;text-align:center;color:var(--wob-muted);background:var(--wob-surface-soft)}
      .wob-empty-inline strong{display:block;color:var(--wob-text);font-size:15px;margin-bottom:3px}
      .wob-recommend-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
      .wob-recommend-meta{margin-top:2px;color:var(--wob-text);font-size:13px}
      .wob-empty{margin-top:18px;padding:42px 24px;border:1px dashed var(--wob-line-strong);border-radius:14px;background:var(--wob-card-bg);text-align:center;color:var(--wob-muted)}
      .wob-empty strong{display:block;color:var(--wob-text);font-size:18px;margin-bottom:6px}
      .wob-footer{display:grid;justify-items:center;gap:10px;margin:26px 0 4px;color:var(--wob-muted);font-size:13px}
      .wob-author-card{display:inline-flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:10px;padding:9px 14px;border:1px solid var(--wob-line);border-radius:999px;background:var(--wob-card-bg);box-shadow:var(--wob-shadow)}
      .wob-author-card a{color:var(--wob-accent-deep);font-weight:700}
      .wob-footer-note{font-size:12px;text-align:center}
      @media(max-width:760px){.wob-topbar{position:static}}
      @media(max-width:1100px){
        .wob-topbar-inner{grid-template-columns:1fr}
        .wob-controls{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
        .wob-control-actions{grid-column:1 / -1;justify-content:flex-start}
      }
      @media(max-width:980px){
        .wob-cards{grid-template-columns:repeat(2,minmax(0,1fr))}
        .wob-split{grid-template-columns:1fr}
        .wob-recommend-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
      }
      @media(max-width:680px){
        .wob-topbar-inner,.wob-shell{padding-left:12px;padding-right:12px}
        .wob-controls{grid-template-columns:1fr}
        .wob-control-actions{grid-column:auto;flex-wrap:wrap}
        .wob-hero{padding:16px;grid-template-columns:76px minmax(0,1fr);gap:10px}
        .wob-hero-icon{width:76px;height:76px;border-radius:18px}
        .wob-hero-icon svg{width:38px;height:38px}
        .wob-cards{grid-template-columns:1fr}
        .wob-recommend-grid{grid-template-columns:1fr}
        .wob-section-head{align-items:flex-start;flex-direction:column;gap:4px}
        .wob-section-body{padding:14px}
      }
    `;

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          label: '微信读书',
        }, (props) => h(BookIcon, { size: 20, active: props?.active })));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, App));
      },
    };
  },
});
