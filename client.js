window.__ModuleLoader__.load({
  id: 'weread-obsidian',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const API = '/api/weread-obsidian';
    const PANEL_ID = 'weread-obsidian';
    const labels = { weekly: '本周', monthly: '本月', annually: '今年', overall: '总计' };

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

    function Button(props) {
      return h('button', {
        type: 'button',
        className: `wob-button ${props.secondary ? 'secondary' : ''}`,
        disabled: props.disabled,
        onClick: props.onClick,
        title: props.title,
      }, props.children);
    }

    function Field(props) {
      return h('label', { className: 'wob-field' },
        h('span', { className: 'wob-label' }, props.label),
        h('input', {
          type: props.type || 'text',
          value: props.value,
          placeholder: props.placeholder,
          onChange: (event) => props.onChange(event.target.value),
          autoComplete: props.autoComplete || 'off',
          spellCheck: false,
        }),
      );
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
        ['笔记内容', String(snapshot?.notebooksMeta?.totalNoteCount || 0), `${underlines} 条划线 · ${reviews} 条想法`],
      ];
      return h('div', { className: 'wob-stat-grid' }, cards.map(([label, value, note]) =>
        h('div', { className: 'wob-stat', key: label },
          h('div', { className: 'wob-muted' }, label),
          h('strong', null, value),
          h('small', null, note),
        ),
      ));
    }

    function ReadingTable({ snapshot }) {
      const reading = snapshot?.reading || {};
      return h('section', { className: 'wob-section' },
        h('h2', null, '阅读统计'),
        h('div', { className: 'wob-table-wrap' },
          h('table', null,
            h('thead', null, h('tr', null, ['周期', '阅读天数', '总时长', '自然日均', '读得最多'].map((text) => h('th', { key: text }, text)))),
            h('tbody', null, Object.keys(labels).map((mode) => {
              const item = reading[mode] || {};
              const average = item.dayAverageReadTime
                ? `${duration(item.dayAverageReadTime)}${item.dayAverageBasis === 'readDays' ? '（按阅读日）' : ''}`
                : '—';
              const top = (item.readLongest || []).slice(0, 3).map((entry) =>
                `${entry.book?.title || entry.albumInfo?.name || '未知条目'} ${duration(entry.readTime)}`,
              ).join('；');
              return h('tr', { key: mode },
                h('td', null, labels[mode]),
                h('td', null, String(item.readDays || 0)),
                h('td', null, duration(item.totalReadTime)),
                h('td', null, average),
                h('td', null, top || '—'),
              );
            })),
          ),
        ),
      );
    }

    function PreferenceSection({ snapshot }) {
      const reading = snapshot?.reading || {};
      return h('section', { className: 'wob-section' },
        h('h2', null, '阅读偏好'),
        Object.keys(labels).map((mode) => {
          const item = reading[mode] || {};
          const lines = [];
          if (item.readStat?.length) lines.push(`阅读记录：${item.readStat.map((entry) => `${entry.stat || ''} ${entry.counts || ''}`).join(' · ')}`);
          if (item.wrReadTime || item.wrListenTime) lines.push(`阅读构成：文字阅读 ${duration(item.wrReadTime)} · 听书 ${duration(item.wrListenTime)}${item.readRate != null ? `，文字占 ${Math.round(item.readRate)}%` : ''}`);
          const categories = (item.preferCategory || []).filter((entry) => entry.categoryTitle && Number(entry.readingTime) > 0).slice(0, 3);
          if (categories.length) lines.push(`偏好分类：${categories.map((entry) => `${entry.categoryTitle} ${duration(entry.readingTime)}`).join(' · ')}`);
          const authors = (item.preferAuthor || []).filter((entry) => entry.name).slice(0, 3);
          if (authors.length) lines.push(`偏好作者：${authors.map((entry) => `${entry.name} ${entry.readTime || ''}`).join(' · ')}`);
          if (item.preferTimeWord) lines.push(`偏好时段：${item.preferTimeWord}`);
          if (typeof item.compare === 'number') lines.push(`较上一周期日均：${item.compare >= 0 ? '+' : ''}${(item.compare * 100).toFixed(1)}%`);
          return h('details', { key: mode, className: 'wob-details' },
            h('summary', null, `${labels[mode]} · ${duration(item.totalReadTime)}`),
            lines.length ? h('ul', null, lines.map((line, index) => h('li', { key: index }, line))) : h('p', { className: 'wob-muted' }, '本期没有偏好数据。'),
          );
        }),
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
      const daily = Array.isArray(detail.data) ? [...detail.data].sort((a, b) => Number(b.readDate || 0) - Number(a.readDate || 0)) : [];
      return h('div', { className: 'wob-reading-detail' },
        h('h3', null, '阅读明细'),
        facts.length ? h('div', { className: 'wob-facts' }, facts.map(([label, value]) => h('span', { key: label }, `${label}：${value}`))) : null,
        daily.length ? h('div', { className: 'wob-table-wrap' },
          h('table', null,
            h('thead', null, h('tr', null, h('th', null, '日期'), h('th', null, '阅读时长'))),
            h('tbody', null, daily.slice(0, 31).map((entry) => h('tr', { key: entry.readDate }, h('td', null, localDate(entry.readDate)), h('td', null, duration(entry.readTime))))),
          ),
          daily.length > 31 ? h('small', { className: 'wob-muted' }, `面板仅显示最近 31 天，Markdown 保留全部 ${daily.length} 天。`) : null,
        ) : h('p', { className: 'wob-muted' }, '服务端未提供逐日阅读明细；这不代表没有阅读记录。'),
      );
    }

    function BookCard({ book, exportedAt }) {
      const underlines = book.bookmarkList?.updated || [];
      const reviews = (book.mineReviews || []).map((wrapper) => wrapper.review || {});
      const link = book.readerLink || book.deepLink;
      return h('details', { className: 'wob-book' },
        h('summary', null,
          h('span', { className: 'wob-book-title' }, book.title || book.bookId),
          h('span', { className: 'wob-muted' }, `划线 ${underlines.length} · 想法 ${reviews.length} · 进度 ${book.readInfo?.readingProgress ?? book.readingProgress ?? 0}%`),
        ),
        h('div', { className: 'wob-book-body' },
          h('p', { className: 'wob-muted' }, `${book.author || '未知作者'}${link ? ' · ' : ''}`, link ? h('a', { href: link, target: '_blank', rel: 'noreferrer' }, '打开微信读书') : null),
          h(ReadingDetail, { readInfo: book.readInfo }),
          h('div', { className: 'wob-note-columns' },
            h('div', null,
              h('h3', null, `划线（${underlines.length}）`),
              underlines.slice(0, 30).map((item, index) => h('blockquote', { key: item.bookmarkId || index },
                h('small', null, localDate(item.createTime)),
                h('p', null, item.markText || ''),
              )),
              underlines.length > 30 ? h('small', { className: 'wob-muted' }, `其余 ${underlines.length - 30} 条已写入 Markdown。`) : null,
            ),
            h('div', null,
              h('h3', null, `个人想法/点评（${reviews.length}）`),
              reviews.slice(0, 30).map((review, index) => h('div', { className: 'wob-review', key: review.reviewId || index },
                h('small', null, `${review.chapterName || '整本书/未标章节'} · ${localDate(review.createTime)}`),
                review.abstract ? h('blockquote', null, review.abstract) : null,
                review.content ? h('p', null, review.content) : null,
              )),
              reviews.length > 30 ? h('small', { className: 'wob-muted' }, `其余 ${reviews.length - 30} 条已写入 Markdown。`) : null,
            ),
          ),
          h('small', { className: 'wob-muted' }, `导出日期：${String(exportedAt || '').slice(0, 10)}`),
        ),
      );
    }

    function BooksSection({ snapshot }) {
      const books = useMemo(() => [...(snapshot?.noteDetails || [])].sort((left, right) => {
        const a = noteTotal({ reviewCount: left.countReview, noteCount: left.countNote, bookmarkCount: left.countBookmark });
        const b = noteTotal({ reviewCount: right.countReview, noteCount: right.countNote, bookmarkCount: right.countBookmark });
        return b - a;
      }), [snapshot]);
      return h('section', { className: 'wob-section' },
        h('h2', null, `书籍笔记（${books.length}）`),
        books.length ? books.map((book) => h(BookCard, { key: book.bookId, book, exportedAt: snapshot.exportedAt })) : h('p', { className: 'wob-muted' }, '暂无书籍笔记。'),
      );
    }

    function RecommendSection({ snapshot }) {
      const books = snapshot?.recommend?.books || [];
      if (!books.length) return null;
      return h('section', { className: 'wob-section' },
        h('h2', null, '个性化推荐'),
        h('ol', { className: 'wob-recommend' }, books.map((book, index) => h('li', { key: book.bookId || index },
          h('strong', null, book.title || '未知书名'),
          h('span', null, `${book.author || '未知作者'} · ${book.category || '未分类'}${book.newRating != null ? ` · 评分 ${book.newRating}` : ''}`),
        ))),
      );
    }

    function App() {
      const [data, setData] = useState(null);
      const [keyInput, setKeyInput] = useState('');
      const [vaultPath, setVaultPath] = useState('');
      const [fetchBookExtra, setFetchBookExtra] = useState(false);
      const [full, setFull] = useState(false);
      const [busy, setBusy] = useState('');
      const [message, setMessage] = useState('正在读取本地状态…');
      const [error, setError] = useState('');
      const dirty = useRef(false);
      const snapshot = data?.snapshot;
      const status = data?.status || {};

      const load = useCallback(async () => {
        try {
          const next = await api('state');
          setData(next);
          if (!dirty.current) {
            setVaultPath(next.settings?.vaultPath || '');
            setFetchBookExtra(Boolean(next.settings?.fetchBookExtra));
          }
          setError('');
          if (!next.snapshot) setMessage(next.configured ? '已连接账号，尚未同步。' : '请先配置微信读书 API Key。');
          else setMessage(`最近同步：${next.snapshot.exportedAt || '未知'}`);
        } catch (err) {
          setError(err.message);
          setMessage('读取插件状态失败。');
        }
      }, []);

      useEffect(() => { load(); }, [load]);
      useEffect(() => {
        if (!status.running && busy !== 'sync') return undefined;
        const timer = setInterval(load, 1800);
        return () => clearInterval(timer);
      }, [status.running, busy, load]);

      async function action(name, task, success) {
        setBusy(name);
        setError('');
        try {
          await task();
          if (success) setMessage(success);
          await load();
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

      const sync = () => action('sync', async () => {
        const result = await api('sync', { method: 'POST', body: JSON.stringify({ full }) });
        const obsidian = result.obsidian || {};
        if (obsidian.error) setError(`Obsidian 导出失败：${obsidian.error}`);
        else if (obsidian.count > 0) setMessage(`同步完成，已写入 ${obsidian.count} 个 Markdown 文件。`);
        else setMessage('同步完成，快照已保存。');
      });

      const reexport = () => action('export', async () => {
        const result = await api('export', { method: 'POST', body: '{}' });
        setMessage(`已重新导出 ${result.obsidian?.count || 0} 个 Markdown 文件。`);
      });

      return h('div', { className: 'wob-root' },
        h('style', null, CSS),
        h('header', { className: 'wob-header' },
          h('div', null,
            h('h1', null, '微信读书 · Obsidian'),
            h('p', { className: 'wob-muted' }, '阅读统计、单书阅读明细、划线与想法的本地导出'),
          ),
          h('div', { className: 'wob-actions' },
            h(Button, { secondary: true, disabled: Boolean(busy) || !snapshot, onClick: reexport }, busy === 'export' ? '导出中…' : '重新导出'),
            h(Button, { disabled: Boolean(busy) || !data?.configured, onClick: sync }, busy === 'sync' ? '同步中…' : '立即同步'),
          ),
        ),

        h('section', { className: 'wob-section' },
          h('div', { className: 'wob-section-title' },
            h('h2', null, '账号与导出设置'),
            snapshot?.profile?.name ? h('span', { className: 'wob-badge' }, `当前账号：${snapshot.profile.name}`) : null,
          ),
          h('div', { className: 'wob-form-row' },
            h(Field, { label: '微信读书 API Key', type: 'password', value: keyInput, onChange: setKeyInput, placeholder: data?.configured ? `${data.keyPreview}（已保存，输入新 Key 可替换）` : 'wrk-…', autoComplete: 'new-password' }),
            h(Button, { disabled: Boolean(busy) || !keyInput.trim(), onClick: saveKey }, busy === 'key' ? '校验中…' : '保存并校验'),
            data?.configured ? h(Button, { secondary: true, disabled: Boolean(busy), onClick: removeKey }, '解绑') : null,
          ),
          h('div', { className: 'wob-form-row' },
            h(Field, {
              label: 'Obsidian 导出目录',
              value: vaultPath,
              onChange: (value) => { dirty.current = true; setVaultPath(value); },
              placeholder: '绝对路径；留空则只保存 DSH 本地快照',
            }),
            h(Button, { secondary: true, disabled: Boolean(busy), onClick: saveSettings }, '保存设置'),
          ),
          h('div', { className: 'wob-checks' },
            h('label', null, h('input', { type: 'checkbox', checked: fetchBookExtra, onChange: (event) => { dirty.current = true; setFetchBookExtra(event.target.checked); } }), ' 补充出版社、分类、ISBN（较慢）'),
            h('label', null, h('input', { type: 'checkbox', checked: full, onChange: (event) => setFull(event.target.checked) }), ' 下次强制全量同步'),
          ),
        ),

        error ? h('div', { className: 'wob-error', role: 'alert' }, error) : null,
        h('div', { className: 'wob-status' },
          h('span', null, message),
          status.running ? h('span', null, `${status.phase}：${status.completed}/${status.total}，完整刷新 ${status.refreshed}，跳过正文 ${status.skipped}`) : null,
        ),
        status.running ? h('progress', { className: 'wob-progress', max: Math.max(1, status.total || 1), value: status.completed || 0 }) : null,
        snapshot?.notices?.length ? h('div', { className: 'wob-notice' }, snapshot.notices.map((notice, index) => h('div', { key: index }, notice.message || `微信读书 Skill 有更新${notice.latest_version ? `：${notice.latest_version}` : ''}`))) : null,
        snapshot?.errors?.length ? h('details', { className: 'wob-notice' }, h('summary', null, `本次有 ${snapshot.errors.length} 项数据未取到`), h('ul', null, snapshot.errors.map((item, index) => h('li', { key: index }, item)))) : null,

        snapshot ? h(React.Fragment, null,
          h(StatsCards, { snapshot }),
          h(ReadingTable, { snapshot }),
          h(PreferenceSection, { snapshot }),
          h(BooksSection, { snapshot }),
          h(RecommendSection, { snapshot }),
        ) : h('div', { className: 'wob-empty' },
          h('strong', null, '还没有本地读书数据'),
          h('p', null, '配置 API Key 后点击“立即同步”。不再需要原来的 Python 或独立浏览器服务。'),
        ),
        h('footer', { className: 'wob-footer' }, `微信读书 Skill ${data?.skillVersion || '1.0.7'} · 凭据由 DSH 宿主保管 · Markdown 保留标记外手写内容`),
      );
    }

    function BookIcon(props) {
      return h('svg', {
        width: props?.size || 20,
        height: props?.size || 20,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        style: { opacity: props?.active ? 1 : 0.76 },
        'aria-hidden': 'true',
      },
      h('path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5z' }),
      h('path', { d: 'M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5z' }));
    }

    const CSS = `
      .wob-root{--wob-bg:var(--dsw-alias-bg-primary,#fff);--wob-panel:var(--dsw-alias-bg-secondary,#f6f7f9);--wob-text:var(--dsw-alias-label-primary,#20242a);--wob-muted:var(--dsw-alias-label-secondary,#667085);--wob-line:var(--dsw-alias-border-primary,#d9dde3);--wob-accent:var(--dsw-alias-brand-primary,#376bc0);--wob-danger:var(--dsw-alias-status-error,#b42318);height:100%;overflow:auto;background:var(--wob-bg);color:var(--wob-text);font:13px/1.6 var(--dsw-font-family,"Segoe UI","Microsoft YaHei",sans-serif);padding:20px;box-sizing:border-box}
      .wob-root *{box-sizing:border-box}.wob-root h1{font-size:20px;margin:0}.wob-root h2{font-size:15px;margin:0 0 12px}.wob-root h3{font-size:13px;margin:16px 0 8px}.wob-root p{margin:6px 0}.wob-root a{color:var(--wob-accent)}
      .wob-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:16px}.wob-actions,.wob-form-row,.wob-checks{display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap}.wob-actions{flex-shrink:0}
      .wob-section{border:1px solid var(--wob-line);border-radius:10px;background:var(--wob-panel);padding:14px;margin:12px 0}.wob-section-title{display:flex;justify-content:space-between;gap:12px;align-items:center}.wob-badge{font-size:12px;color:var(--wob-accent)}
      .wob-field{display:flex;flex-direction:column;gap:4px;flex:1;min-width:240px}.wob-label{font-size:12px;color:var(--wob-muted)}
      .wob-field input{height:36px;border:1px solid var(--wob-line);border-radius:7px;padding:6px 9px;background:var(--wob-bg);color:var(--wob-text);outline:none}.wob-field input:focus{border-color:var(--wob-accent)}
      .wob-button{height:36px;border:1px solid var(--wob-accent);border-radius:7px;background:var(--wob-accent);color:var(--dsw-alias-text-on-brand,#fff);padding:0 13px;cursor:pointer;white-space:nowrap}.wob-button.secondary{background:transparent;color:var(--wob-accent);border-color:var(--wob-line)}.wob-button:disabled{opacity:.5;cursor:not-allowed}
      .wob-checks{margin-top:10px;color:var(--wob-muted)}.wob-muted{color:var(--wob-muted);font-size:12px}.wob-error,.wob-notice{border:1px solid var(--wob-danger);color:var(--wob-danger);border-radius:8px;padding:10px 12px;margin:10px 0;white-space:pre-wrap}.wob-notice{border-color:var(--wob-line);color:var(--wob-muted)}
      .wob-status{display:flex;justify-content:space-between;gap:12px;color:var(--wob-muted);font-size:12px;margin:10px 0}.wob-progress{width:100%;height:6px;accent-color:var(--wob-accent)}
      .wob-stat-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}.wob-stat{border:1px solid var(--wob-line);border-radius:10px;padding:13px;background:var(--wob-panel);display:flex;flex-direction:column;gap:4px}.wob-stat strong{font-size:22px}.wob-stat small{color:var(--wob-muted)}
      .wob-table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid var(--wob-line);padding:8px;vertical-align:top}th{font-size:12px;color:var(--wob-muted);white-space:nowrap}
      .wob-details,.wob-book{border-top:1px solid var(--wob-line);padding:8px 0}.wob-details summary,.wob-book summary{cursor:pointer}.wob-book summary{display:flex;justify-content:space-between;gap:12px;align-items:center}.wob-book-title{font-weight:600}.wob-book-body{padding:8px 0 12px}.wob-facts{display:flex;gap:8px 16px;flex-wrap:wrap;color:var(--wob-muted);font-size:12px;margin-bottom:8px}
      .wob-note-columns{display:grid;grid-template-columns:1fr 1fr;gap:16px}.wob-root blockquote{border-left:3px solid var(--wob-accent);margin:8px 0;padding:7px 10px;background:var(--wob-bg);white-space:pre-wrap}.wob-root blockquote p{white-space:pre-wrap}.wob-review{border-bottom:1px solid var(--wob-line);padding:8px 0}.wob-review small,.wob-root blockquote small{color:var(--wob-muted)}
      .wob-recommend{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 24px;padding-left:24px}.wob-recommend li span{display:block;color:var(--wob-muted);font-size:12px}.wob-empty{text-align:center;border:1px dashed var(--wob-line);border-radius:10px;padding:48px 20px;color:var(--wob-muted);margin-top:20px}.wob-footer{text-align:center;color:var(--wob-muted);font-size:11px;margin:24px 0 4px}
      @media(max-width:850px){.wob-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.wob-note-columns,.wob-recommend{grid-template-columns:1fr}.wob-header{flex-direction:column}.wob-book summary{align-items:flex-start;flex-direction:column}}
      @media(max-width:480px){.wob-root{padding:12px}.wob-stat-grid{grid-template-columns:1fr}.wob-field{min-width:100%}}
    `;

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          label: '微信读书',
        }, BookIcon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, App));
      },
    };
  },
});
