/**
 * Early hook injected before WeRead scripts (via CDP Page.addScriptToEvaluateOnNewDocument).
 * Records Canvas text draw positions so inline reader notes can be aligned under sentences.
 */
function pageEarlyHook() {
  if (!window.__wrDshTestHost && !/(^|\.)weread\.qq\.com$/.test(location.hostname)) return;
  try { document.documentElement.dataset.wrDshTheme = window.__wrDshTheme === 'cards' ? 'cards' : 'native'; } catch (e) { /* ignore */ }
  // 背景颜色：阅读窗口独立于 DSH 的深色/浅色模式，默认黑色，只认手动选择。
  var earlyBg = 'black';
  try {
    var storedBg = localStorage.getItem('wrDshBg');
    if (storedBg === 'black' || storedBg === 'white' || storedBg === 'paper' || storedBg === 'green') earlyBg = storedBg;
  } catch (e) { earlyBg = 'black'; }
  function applyEarlyBgAttrs() {
    var root = document.documentElement;
    if (!root) return;
    try {
      root.dataset.wrDshBg = earlyBg;
    } catch (e) { /* ignore */ }
  }
  applyEarlyBgAttrs();
  // 固定使用微信读书的浅色原生主题：深色文字 + 浅色目录。黑色背景通过 CSS filter
  // 就地反相文字画布实现，从而切换背景时不需要刷新页面，也没有加载闪烁。
  try { document.cookie = 'wr_theme=white; path=/; SameSite=Lax'; } catch (e) { /* ignore */ }
  // 阅读页加载瞬间就隐藏原生顶栏/底栏/翻页栏（“书城”“去微信读书 App 阅读”等），避免闪现。
  if (!window.__wrDshEarlyHide) {
    window.__wrDshEarlyHide = true;
    (function installEarlyChromeHider() {
      var bgCss = {
        black: 'html.wr-dsh-early[data-wr-dsh-bg="black"],html.wr-dsh-early[data-wr-dsh-bg="black"] body{background-color:#121417!important}',
        white: 'html.wr-dsh-early[data-wr-dsh-bg="white"],html.wr-dsh-early[data-wr-dsh-bg="white"] body{background-color:#ffffff!important}',
        paper: 'html.wr-dsh-early[data-wr-dsh-bg="paper"],html.wr-dsh-early[data-wr-dsh-bg="paper"] body{background-color:#f5eedc!important}',
        green: 'html.wr-dsh-early[data-wr-dsh-bg="green"],html.wr-dsh-early[data-wr-dsh-bg="green"] body{background-color:#e6f1e2!important}',
      };
      var css = 'html.wr-dsh-early .readerTopBar,html.wr-dsh-early .readerBottomBar,html.wr-dsh-early .readerFooter,html.wr-dsh-early .readerContentHeader,html.wr-dsh-early .readerHeaderButton,html.wr-dsh-early .readerFooter_button,html.wr-dsh-early:not(.wr-dsh-measuring) .readerControls{display:none!important}';
      css += bgCss[earlyBg] || bgCss.black;
      // 黑色底：文字画布与原生目录就地反相；规则按 data-wr-dsh-bg 切换，不随加载时的底色固定。
      css += 'html.wr-dsh-early[data-wr-dsh-bg="black"] .wr_canvasContainer canvas{filter:invert(1) hue-rotate(180deg)!important}';
      css += 'html.wr-dsh-early[data-wr-dsh-bg="black"] .readerCatalog{background-color:#edebe8!important;filter:invert(1) hue-rotate(180deg)!important}';
      css += 'html.wr-dsh-early:not([data-wr-dsh-bg="black"]) .wr_canvasContainer canvas{filter:none!important}';
      css += 'html.wr-dsh-early:not([data-wr-dsh-bg="black"]) .readerCatalog{filter:none!important}';
      // 只给正文文字 span 上色，不要改正文容器颜色：微信读书重绘新章节画布时会读取容器颜色，
      // 容器被改浅后新章节画布也会画成浅色，再叠加黑色底的反相就会变成深字。
      css += 'html.wr-dsh-early[data-wr-dsh-bg="black"] .readerChapterContent .wr_absolute,html.wr-dsh-early[data-wr-dsh-bg="black"] .renderTargetContent .wr_absolute{color:#dfe2e8!important}';
      css += 'html.wr-dsh-early:not([data-wr-dsh-bg="black"]) .readerChapterContent .wr_absolute,html.wr-dsh-early:not([data-wr-dsh-bg="black"]) .renderTargetContent .wr_absolute{color:#1f2328!important}';
      function ensure() {
        var root = document.documentElement;
        if (!root) return false;
        root.classList.add('wr-dsh-early');
        try {
          root.dataset.wrDshBg = earlyBg;
        } catch (e) { /* ignore */ }
        if (document.getElementById('wr-dsh-early-style')) return true;
        try {
          var style = document.createElement('style');
          style.id = 'wr-dsh-early-style';
          style.textContent = css;
          (document.head || root).appendChild(style);
        } catch (e) { /* ignore */ }
        return true;
      }
      if (!ensure()) {
        var observer;
        try {
          observer = new MutationObserver(function () {
            if (ensure()) { try { observer.disconnect(); } catch (e) { /* ignore */ } }
          });
          observer.observe(document, { childList: true, subtree: true });
        } catch (e) { /* ignore */ }
        ensure();
      }
    })();
  }
  if (window.__wrDshDrawHook) return;
  window.__wrDshDrawHook = true;
  var log = window.__wrDshDrawLog = window.__wrDshDrawLog || [];
  window.__wrDshDrawRev = window.__wrDshDrawRev || 0;
  var proto = CanvasRenderingContext2D.prototype;
  var origFill = proto.fillText;
  proto.fillText = function (text, x, y, maxWidth) {
    try {
      if (typeof text === 'string' && text && this.canvas && this.canvas.width > 500 && !/^14px Arial/.test(String(this.font || ''))) {
        if (log.length > 7000) log.splice(0, 2500);
        log.push({ el: this.canvas, t: text, x: x, y: y, font: this.font || '' });
        window.__wrDshDrawRev += 1;
      }
    } catch (e) { /* ignore */ }
    return origFill.apply(this, arguments);
  };
  var origClear = proto.clearRect;
  proto.clearRect = function (x, y, w, h) {
    try {
      if (this.canvas && w >= this.canvas.width * 0.8 && h >= this.canvas.height * 0.8) {
        for (var i = log.length - 1; i >= 0; i -= 1) {
          if (log[i].el === this.canvas) log.splice(i, 1);
        }
        window.__wrDshDrawRev += 1;
      }
    } catch (e) { /* ignore */ }
    return origClear.apply(this, arguments);
  };
}

/**
 * Bootstrap script injected into the dedicated Chrome reading window via CDP.
 * - Keeps the official WeRead reader for logged-in reading.
 * - Trims WeRead chrome and adds a compact bottom action bar.
 * - Replaces the selection-toolbar "AI问书" action with "问 DSH".
 * - Adds in-book search, AI guide and inline reader notes under highlighted sentences.
 */
function pageBootstrap() {
  if (!window.__wrDshTestHost && !/(^|\.)weread\.qq\.com$/.test(location.hostname)) {
    window.__wrDshUnsupported = true;
    return;
  }

  window.__wereadAskQueue = window.__wereadAskQueue || [];
  window.__wereadNavQueue = window.__wereadNavQueue || [];
  window.__wereadDshSel = window.__wereadDshSel || { text: '', at: 0 };

  const READER_THEME = window.__wrDshTheme === 'cards' ? 'cards' : 'native';
  window.__wrDshTheme = READER_THEME;
  const BG_KEY = 'wrDshBg';
  // 阅读窗口只有四种底色，不区分深色/浅色模式；默认黑色，只认手动选择。
  const BG_OPTIONS = Object.freeze({
    black: { id: 'black', label: '黑色', color: '#121417' },
    white: { id: 'white', label: '白色', color: '#ffffff' },
    paper: { id: 'paper', label: '纸张', color: '#f5eedc' },
    green: { id: 'green', label: '护眼', color: '#e6f1e2' },
  });

  function storedBgId() {
    try {
      const saved = localStorage.getItem(BG_KEY);
      return saved && BG_OPTIONS[saved] ? saved : '';
    } catch (e) { return ''; }
  }
  // 阅读窗口默认黑色，不随 DSH 浅色/深色变化；只有手动选择才覆盖默认值。
  function effectiveBgId() {
    return storedBgId() || 'black';
  }
  // 只设置 data-wr-dsh-bg：页面底色、文字反相、操作栏与所有弹层配色都由 CSS 按底色决定。
  function applyReaderBackground() {
    const id = effectiveBgId();
    try { document.documentElement.dataset.wrDshBg = id; } catch (e) { /* ignore */ }
    return id;
  }
  window.__wrDshApplyTheme = function (theme) {
    const normalized = theme === 'cards' ? 'cards' : 'native';
    window.__wrDshTheme = normalized;
    try {
      document.documentElement.dataset.wrDshTheme = normalized;
      document.documentElement.classList.toggle('wr-dsh-theme-cards', normalized === 'cards');
      document.documentElement.classList.toggle('wr-dsh-theme-native', normalized === 'native');
    } catch (e) { /* ignore */ }
    try { applyReaderBackground(); } catch (e) { /* ignore */ }
  };
  window.__wrDshSetBackground = function (id) {
    if (!BG_OPTIONS[id]) return false;
    try { localStorage.setItem(BG_KEY, id); } catch (e) { /* ignore */ }
    applyReaderBackground();
    try { if (sheet && sheet.openKind === 'font') syncFontSheetState(); } catch (e) { /* ignore */ }
    return true;
  };
  window.__wrDshGetBackground = effectiveBgId;
  window.__wrDshApplyTheme(READER_THEME);

  const STYLE_ID = 'wr-dsh-style';
  const BAR_ID = 'wr-dsh-bar';
  const SHEET_ID = 'wr-dsh-sheet';
  const MASK_ID = 'wr-dsh-mask';
  const TOAST_ID = 'wr-dsh-toast';
  const INLINE_LAYER_ID = 'wr-dsh-inline-layer';
  const PREV_ID = 'wr-dsh-prev';
  const NEXT_ID = 'wr-dsh-next';
  const PROGRESS_ID = 'wr-dsh-progress';
  const SCROLLBAR_ID = 'wr-dsh-scrollbar';
  const NOTES_TOGGLE_ID = 'wr-dsh-notes-toggle';
  const SEL_ASK_ID = 'wr-dsh-selask';
  const FRIEND_NOTES_KEY = 'wrDshFriendNotes';
  const WEREAD_SELECTORS = Object.freeze({
    topBarChapter: '.readerTopBar_title_chapter',
    topBarBook: '.readerTopBar_title_link',
    chapterFallback: '.renderTargetPageInfo_header_chapterTitle',
    catalogBookTitle: '.readerCatalog_bookInfo_title_txt',
    catalogAuthor: '.readerCatalog_bookInfo_author',
    catalogList: '.readerCatalog_list',
    catalogItem: '.readerCatalog_list_item',
    content: '.renderTargetContent',
    container: '.renderTargetContainer',
    contentById: '#renderTargetContent',
    canvas: '.wr_canvasContainer',
    toolbarContainer: '.reader_toolbar_itemContainer',
    toolbarItem: '.toolbarItem',
    toolbarItemText: '.toolbarItem_text',
    fontPanel: '.font-panel-content',
    fontSizeButton: '.readerControls_item.fontSizeButton',
    fontList: '.font-panel-content-fonts.selected',
    fontListFallback: '.font-panel-content-fonts',
    fontItem: '.font-panel-content-fonts-item',
    fontItemSelected: '.font-panel-content-fonts-item.selected',
    fontListItems: '.font-panel-content-fonts.selected .font-panel-content-fonts-item',
    sliderTrack: '.reader_font_control_slider_track',
    sliderDot: '.reader_font_control_slider_track_level_dot',
    nativePrev: '.readerHeaderButton',
    nativeNext: '.readerFooter_button',
    catalogButton: '.rbb_item.catalog',
  });
  const health = window.__wrDshHealth = window.__wrDshHealth || { errors: {}, capabilities: {} };
  if (!health.errors) health.errors = {};

  function safeRun(name, fn) {
    try {
      const result = fn();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => { health.errors[name] = String(error?.message || error).slice(0, 200); });
      }
      return result;
    } catch (error) {
      health.errors[name] = String(error?.message || error).slice(0, 200);
      return undefined;
    }
  }

  function detectCapabilities() {
    health.capabilities = {
      readingActive: Boolean(document.querySelector(WEREAD_SELECTORS.topBarChapter)),
      content: Boolean(document.querySelector(WEREAD_SELECTORS.content) || document.querySelector(WEREAD_SELECTORS.container)),
      toolbar: Boolean(document.querySelector(WEREAD_SELECTORS.toolbarContainer)),
      catalog: Boolean(document.querySelector(`${WEREAD_SELECTORS.catalogList} ${WEREAD_SELECTORS.catalogItem}`)),
      fontPanel: Boolean(document.querySelector(WEREAD_SELECTORS.fontPanel)),
      canvas: Boolean(document.querySelector(WEREAD_SELECTORS.canvas)),
    };
    return health.capabilities;
  }

  function ensureElement(id, tag) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement(tag || 'div');
      el.id = id;
      (document.body || document.documentElement).appendChild(el);
    }
    return el;
  }

  function ensureStyle() {
    // 主样式就绪后移除早期样式，避免早期规则在主样式之后仍然生效。
    try {
      const earlyStyle = document.getElementById('wr-dsh-early-style');
      if (earlyStyle) earlyStyle.remove();
      document.documentElement.classList.remove('wr-dsh-early');
    } catch (e) { /* ignore */ }
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      :root{
        --wr-accent:#4db8ff; --wr-accent-text:#8fd4ff;
        --wr-accent-soft:rgba(77,184,255,.12); --wr-accent-soft-10:rgba(77,184,255,.10);
        --wr-accent-soft-20:rgba(77,184,255,.20); --wr-accent-soft-22:rgba(77,184,255,.22);
        --wr-accent-line:rgba(77,184,255,.5); --wr-accent-glow:rgba(77,184,255,.45);
        --wr-bg:#1c1c1e; --wr-surface:#2a2a2d; --wr-bar:#17171a; --wr-sheet:#1f1f21;
        --wr-ui-text:#e6e6e8; --wr-ui-strong:#f0f0f2; --wr-ui-muted:#a9abb2; --wr-ui-faint:#8d8f96;
        --wr-ui-soft-text:#d8d8dc; --wr-ui-card-text:#e2e2e4; --wr-ui-input-text:#f0f0f2; --wr-ui-placeholder:#868992;
        --wr-ui-line:rgba(255,255,255,.10); --wr-ui-line-strong:rgba(255,255,255,.16);
        --wr-ui-soft:rgba(255,255,255,.03); --wr-ui-bar-text:#b4b5bb; --wr-ui-bar-active:rgba(255,255,255,.08);
        --wr-ui-bar-shadow:0 -2px 10px rgba(0,0,0,.35); --wr-ui-sheet-shadow:0 -12px 36px rgba(0,0,0,.45);
        --wr-ui-primary:#1f8fe0; --wr-ui-primary-hover:#2b9ceb; --wr-ui-toast:rgba(44,44,46,.96);
        --wr-ui-mask:rgba(0,0,0,.42); --wr-ui-scroll:rgba(255,255,255,.20); --wr-ui-scroll-strong:rgba(255,255,255,.38);
        --wr-ui-arrow-bg:rgba(38,38,42,.58); --wr-ui-arrow-color:rgba(255,255,255,.78); --wr-ui-arrow-border:rgba(255,255,255,.12);
        --wr-ui-arrow-shadow:0 2px 10px rgba(0,0,0,.28); --wr-ui-arrow-hover-bg:rgba(58,58,64,.8); --wr-ui-arrow-hover-color:#fff; --wr-ui-arrow-hover-border:rgba(255,255,255,.24);
        --wr-ui-switch-track:rgba(255,255,255,.16); --wr-ui-switch-knob:#9da0a8;
        --wr-reader-text:#dfe2e8;
      }
      html[data-wr-dsh-theme="cards"]{
        --wr-accent:#f0b17b; --wr-accent-text:#f5c393;
        --wr-accent-soft:rgba(240,177,123,.14); --wr-accent-soft-10:rgba(240,177,123,.10);
        --wr-accent-soft-20:rgba(240,177,123,.20); --wr-accent-soft-22:rgba(240,177,123,.22);
        --wr-accent-line:rgba(240,177,123,.5); --wr-accent-glow:rgba(240,177,123,.45);
        --wr-bg:#11141f; --wr-surface:#1a2036; --wr-bar:#0b0f1c; --wr-sheet:#171d32;
      }
      /* 四种底色各自配套的界面配色：不区分深色/浅色模式，只按已选底色切换 */
      html[data-wr-dsh-bg="white"]{
        --wr-accent:#2f6feb; --wr-accent-text:#1f56b8;
        --wr-accent-soft:rgba(47,111,235,.10); --wr-accent-soft-10:rgba(47,111,235,.08);
        --wr-accent-soft-20:rgba(47,111,235,.16); --wr-accent-soft-22:rgba(47,111,235,.18);
        --wr-accent-line:rgba(47,111,235,.5); --wr-accent-glow:rgba(47,111,235,.35);
        --wr-surface:#ffffff; --wr-bar:#ffffff; --wr-sheet:#ffffff;
        --wr-ui-text:#1f2328; --wr-ui-strong:#0f1115; --wr-ui-muted:#5b6470; --wr-ui-faint:#6b7280;
        --wr-ui-soft-text:#2b3038; --wr-ui-card-text:#1f2328; --wr-ui-input-text:#0f1115; --wr-ui-placeholder:#6b7280;
        --wr-ui-line:rgba(15,23,42,.10); --wr-ui-line-strong:rgba(15,23,42,.18);
        --wr-ui-soft:#f4f5f7; --wr-ui-bar-text:#5b6470; --wr-ui-bar-active:rgba(15,23,42,.06);
        --wr-ui-bar-shadow:0 -2px 10px rgba(15,23,42,.08); --wr-ui-sheet-shadow:0 -12px 36px rgba(15,23,42,.18);
        --wr-ui-primary:#2f6feb; --wr-ui-primary-hover:#1f56c8; --wr-ui-toast:rgba(31,35,40,.94);
        --wr-ui-mask:rgba(0,0,0,.32); --wr-ui-scroll:rgba(15,23,42,.20); --wr-ui-scroll-strong:rgba(15,23,42,.38);
        --wr-ui-arrow-bg:rgba(255,255,255,.72); --wr-ui-arrow-color:#5b6470; --wr-ui-arrow-border:rgba(15,23,42,.12);
        --wr-ui-arrow-shadow:0 2px 10px rgba(15,23,42,.12); --wr-ui-arrow-hover-bg:#ffffff; --wr-ui-arrow-hover-color:#1f2328; --wr-ui-arrow-hover-border:rgba(15,23,42,.22);
        --wr-ui-switch-track:rgba(15,23,42,.14); --wr-ui-switch-knob:#7b8494;
        --wr-reader-text:#1f2328;
      }
      html[data-wr-dsh-bg="paper"]{
        --wr-accent:#9a5a1c; --wr-accent-text:#7a4410;
        --wr-accent-soft:rgba(154,90,28,.12); --wr-accent-soft-10:rgba(154,90,28,.10);
        --wr-accent-soft-20:rgba(154,90,28,.20); --wr-accent-soft-22:rgba(154,90,28,.22);
        --wr-accent-line:rgba(154,90,28,.5); --wr-accent-glow:rgba(154,90,28,.35);
        --wr-surface:#fcf7ea; --wr-bar:#f8f1df; --wr-sheet:#fcf7ea;
        --wr-ui-text:#2a2418; --wr-ui-strong:#16130c; --wr-ui-muted:#6d6049; --wr-ui-faint:#7c6f57;
        --wr-ui-soft-text:#3b3324; --wr-ui-card-text:#2a2418; --wr-ui-input-text:#16130c; --wr-ui-placeholder:#8a7c62;
        --wr-ui-line:rgba(90,70,30,.16); --wr-ui-line-strong:rgba(90,70,30,.28);
        --wr-ui-soft:#f4ecd8; --wr-ui-bar-text:#6d6049; --wr-ui-bar-active:rgba(90,70,30,.08);
        --wr-ui-bar-shadow:0 -2px 10px rgba(90,70,30,.12); --wr-ui-sheet-shadow:0 -12px 36px rgba(90,70,30,.20);
        --wr-ui-primary:#9a5a1c; --wr-ui-primary-hover:#7a4410; --wr-ui-toast:rgba(42,36,24,.94);
        --wr-ui-mask:rgba(60,45,15,.32); --wr-ui-scroll:rgba(90,70,30,.22); --wr-ui-scroll-strong:rgba(90,70,30,.40);
        --wr-ui-arrow-bg:rgba(252,247,234,.78); --wr-ui-arrow-color:#6d6049; --wr-ui-arrow-border:rgba(90,70,30,.18);
        --wr-ui-arrow-shadow:0 2px 10px rgba(90,70,30,.14); --wr-ui-arrow-hover-bg:#fcf7ea; --wr-ui-arrow-hover-color:#2a2418; --wr-ui-arrow-hover-border:rgba(90,70,30,.34);
        --wr-ui-switch-track:rgba(90,70,30,.18); --wr-ui-switch-knob:#8a7c62;
        --wr-reader-text:#2a2418;
      }
      html[data-wr-dsh-bg="green"]{
        --wr-accent:#2f6f4f; --wr-accent-text:#1f5a3d;
        --wr-accent-soft:rgba(47,111,79,.12); --wr-accent-soft-10:rgba(47,111,79,.10);
        --wr-accent-soft-20:rgba(47,111,79,.20); --wr-accent-soft-22:rgba(47,111,79,.22);
        --wr-accent-line:rgba(47,111,79,.5); --wr-accent-glow:rgba(47,111,79,.35);
        --wr-surface:#f3f9f0; --wr-bar:#edf6e9; --wr-sheet:#f3f9f0;
        --wr-ui-text:#1f2a22; --wr-ui-strong:#0e1712; --wr-ui-muted:#586b5d; --wr-ui-faint:#6a7d6e;
        --wr-ui-soft-text:#2c3a30; --wr-ui-card-text:#1f2a22; --wr-ui-input-text:#0e1712; --wr-ui-placeholder:#7d8f82;
        --wr-ui-line:rgba(30,80,50,.16); --wr-ui-line-strong:rgba(30,80,50,.28);
        --wr-ui-soft:#e8f2e4; --wr-ui-bar-text:#586b5d; --wr-ui-bar-active:rgba(30,80,50,.08);
        --wr-ui-bar-shadow:0 -2px 10px rgba(30,80,50,.12); --wr-ui-sheet-shadow:0 -12px 36px rgba(30,80,50,.20);
        --wr-ui-primary:#2f6f4f; --wr-ui-primary-hover:#1f5a3d; --wr-ui-toast:rgba(31,42,34,.94);
        --wr-ui-mask:rgba(15,45,28,.32); --wr-ui-scroll:rgba(30,80,50,.22); --wr-ui-scroll-strong:rgba(30,80,50,.40);
        --wr-ui-arrow-bg:rgba(243,249,240,.78); --wr-ui-arrow-color:#586b5d; --wr-ui-arrow-border:rgba(30,80,50,.18);
        --wr-ui-arrow-shadow:0 2px 10px rgba(30,80,50,.14); --wr-ui-arrow-hover-bg:#f3f9f0; --wr-ui-arrow-hover-color:#1f2a22; --wr-ui-arrow-hover-border:rgba(30,80,50,.34);
        --wr-ui-switch-track:rgba(30,80,50,.18); --wr-ui-switch-knob:#7d8f82;
        --wr-reader-text:#1f2a22;
      }
      html[data-wr-dsh-bg="white"][data-wr-dsh-theme="cards"],
      html[data-wr-dsh-bg="paper"][data-wr-dsh-theme="cards"],
      html[data-wr-dsh-bg="green"][data-wr-dsh-theme="cards"]{
        --wr-accent:#b4531f; --wr-accent-text:#8f3f16;
        --wr-accent-soft:rgba(180,83,31,.12); --wr-accent-soft-10:rgba(180,83,31,.10);
        --wr-accent-soft-20:rgba(180,83,31,.20); --wr-accent-soft-22:rgba(180,83,31,.22);
        --wr-accent-line:rgba(180,83,31,.5); --wr-accent-glow:rgba(180,83,31,.35);
      }
      html.wr-dsh-reading { --wr-dsh-bar-h: 44px; }
      html.wr-dsh-reading, html.wr-dsh-reading body { background: var(--wr-bg) !important; }
      html.wr-dsh-reading[data-wr-dsh-bg="black"] { --wr-bg: #121417; --wr-catalog-bg: #edebe8; --wr-reader-text: #dfe2e8; }
      html.wr-dsh-reading[data-wr-dsh-bg="white"] { --wr-bg: #ffffff; --wr-catalog-bg: #ffffff; }
      html.wr-dsh-reading[data-wr-dsh-bg="paper"] { --wr-bg: #f5eedc; --wr-catalog-bg: #f5eedc; }
      html.wr-dsh-reading[data-wr-dsh-bg="green"] { --wr-bg: #e6f1e2; --wr-catalog-bg: #e6f1e2; }
      /* 只按底色决定是否反相画布文字：黑色反相，其余三种保持原生深色文字 */
      html.wr-dsh-reading[data-wr-dsh-bg="black"] .wr_canvasContainer canvas { filter: invert(1) hue-rotate(180deg) !important; }
      html.wr-dsh-reading:not([data-wr-dsh-bg="black"]) .wr_canvasContainer canvas { filter: none !important; }
      /* 微信读书正文有大量绝对定位的 DOM 文字 span（画布之外也可见），只给这些文字 span 着色。
         不要改 .readerChapterContent / .renderTargetContent 容器的 color：微信读书重绘新章节画布时
         会读取容器颜色，容器改浅会让新章节画布也按浅色绘制，导致黑底深字或白底浅字。 */
      html.wr-dsh-reading .readerChapterContent .wr_absolute,
      html.wr-dsh-reading .renderTargetContent .wr_absolute {
        color: var(--wr-reader-text, #1f2328) !important;
        transition: color .2s ease !important;
      }
      /* 切换底色与反相时的平滑过渡 */
      html.wr-dsh-reading, html.wr-dsh-reading body,
      html.wr-dsh-reading .app_content, html.wr-dsh-reading .renderTargetContent,
      html.wr-dsh-reading .readerChapterContent,
      html.wr-dsh-reading .renderTargetContent,
      html.wr-dsh-reading .wr_canvasContainer { transition: background-color .22s ease, color .2s ease !important; }
      html.wr-dsh-reading .wr_canvasContainer canvas { transition: filter .2s ease !important; }
      html.wr-dsh-reading .readerCatalog { transition: filter .2s ease, background-color .2s ease !important; }
      html.wr-dsh-reading body { padding-bottom: var(--wr-dsh-bar-h) !important; overflow-x: hidden !important; }
      html.wr-dsh-reading .readerTopBar,
      html.wr-dsh-reading .readerControls,
      html.wr-dsh-reading .readerBottomBar { display: none !important; }
      html.wr-dsh-measuring .readerControls {
        display: block !important; position: fixed !important; left: 0; top: 0;
        width: 100%; height: 100%; visibility: visible !important; opacity: 0.01 !important;
        pointer-events: auto !important; z-index: 1 !important;
      }
      html.wr-dsh-reading .reader-font-control-panel-mask { display: none !important; }
      /* 原生目录面板：从顶部铺到底栏上沿，背景跟随阅读底色，避免与底栏之间露出正文。
         黑色模式沿用原生浅色目录再整体反相（底色先取反 #edebe8，反相后为 #121417）。 */
      html.wr-dsh-reading .readerCatalog {
        top: 0 !important;
        bottom: var(--wr-dsh-bar-h, 44px) !important;
        height: auto !important;
        max-height: none !important;
        background: var(--wr-catalog-bg, var(--wr-bg)) !important;
      }
      html.wr-dsh-reading[data-wr-dsh-bg="black"] .readerCatalog { filter: invert(1) hue-rotate(180deg) !important; }
      html.wr-dsh-reading:not([data-wr-dsh-bg="black"]) .readerCatalog { filter: none !important; }
      html.wr-dsh-nav .readerCatalog { opacity: 0 !important; }
      html.wr-dsh-nav .wr_mask_Show { opacity: 0 !important; }
      html.wr-dsh-reading .renderTargetContent,
      html.wr-dsh-reading .readerChapterContent,
      html.wr-dsh-reading .renderTargetContainer,
      html.wr-dsh-reading .wr_canvasContainer,
      html.wr-dsh-reading .app_content { background-color: var(--wr-bg) !important; }
      html.wr-dsh-reading #renderTargetContent,
      html.wr-dsh-reading .renderTargetContent { padding-bottom: calc(var(--wr-dsh-bar-h) + 24px) !important; }
      html.wr-dsh-reading .renderTarget_pager_button {
        background: var(--wr-surface) !important; border-color: var(--wr-ui-line-strong) !important; color: var(--wr-ui-text) !important;
        border-radius: 999px !important;
      }
      /* 原生划词工具条（复制 / 划线 / 问 DSH）与颜色选择条：跟随当前底色的界面配色 */
      html.wr-dsh-reading .reader_toolbar_container,
      html.wr-dsh-reading .reader_toolbar_color_container {
        background-color: var(--wr-surface) !important;
        box-shadow: 0 4px 18px rgba(0,0,0,.22);
      }
      html.wr-dsh-reading .reader_toolbar_container .arrow { border-top-color: var(--wr-surface) !important; }
      html.wr-dsh-reading .reader_toolbar_container.below .arrow {
        border-top-color: transparent !important;
        border-bottom-color: var(--wr-surface) !important;
      }
      html.wr-dsh-reading .reader_toolbar_container .toolbarItem_text { color: var(--wr-ui-text) !important; }
      html.wr-dsh-reading .reader_toolbar_container .toolbarItem.selected,
      html.wr-dsh-reading .reader_toolbar_container .toolbarItem:hover { background: var(--wr-ui-bar-active) !important; }
      html.wr-dsh-reading .reader_toolbar_container .toolbarItem.selected:after { background: var(--wr-accent) !important; }
      html.wr-dsh-reading:not([data-wr-dsh-bg="black"]) .reader_toolbar_container .toolbarItem_icon { filter: brightness(0) opacity(.82) !important; }
      html.wr-dsh-reading .readerContentHeader { height: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; }
      html.wr-dsh-reading .readerHeaderButton,
      html.wr-dsh-reading .readerFooter_button { display: none !important; }
      html.wr-dsh-reading .readerFooter {
        display: block !important; position: static !important; height: 0 !important; min-height: 0 !important;
        margin: 0 !important; padding: 0 !important; overflow: visible !important;
      }
      html.wr-dsh-reading .readerFooter > div { height: 0 !important; overflow: visible !important; }
      .wr-dsh-inline-mark {
        position: absolute; height: 0; border-bottom: 2px dotted var(--wr-accent);
        cursor: pointer; pointer-events: auto; border-radius: 2px;
        transition: border-color .15s ease, background .15s ease;
      }
      .wr-dsh-inline-mark:hover { border-bottom-color: var(--wr-accent-text); background: var(--wr-accent-soft); }
      .wr-dsh-note-actions { display: flex; justify-content: flex-end; margin: 2px 0 4px; }
      .wr-dsh-font-section { display: flex; flex-direction: column; gap: 9px; padding: 10px 11px; border: 1px solid var(--wr-ui-line); border-radius: 10px; background: var(--wr-ui-soft); }
      .wr-dsh-font-section-title { font-size: 12px; color: var(--wr-ui-faint); }
      .wr-dsh-size-row { display: flex; align-items: center; gap: 10px; }
      .wr-dsh-size-btn { width: 50px; height: 34px; border-radius: 9px; border: 1px solid var(--wr-ui-line-strong); background: var(--wr-surface); color: var(--wr-ui-text); font-size: 13px; font-weight: 700; cursor: pointer; }
      .wr-dsh-size-btn:hover { border-color: var(--wr-accent); color: var(--wr-accent-text); }
      .wr-dsh-size-dots { flex: 1; display: flex; justify-content: space-between; align-items: center; gap: 5px; }
      .wr-dsh-size-dot { width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--wr-ui-line-strong); background: transparent; cursor: pointer; padding: 0; position: relative; }
      .wr-dsh-size-dot::after { content: ''; position: absolute; inset: 4px; border-radius: 50%; background: transparent; }
      .wr-dsh-size-dot.on { border-color: var(--wr-accent); }
      .wr-dsh-size-dot.on::after { background: var(--wr-accent); }
      .wr-dsh-font-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .wr-dsh-font-item { border: 1px solid var(--wr-ui-line); background: var(--wr-ui-soft); color: var(--wr-ui-soft-text); border-radius: 9px; padding: 9px 10px; font-size: 13px; text-align: left; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .wr-dsh-font-item:hover { border-color: var(--wr-accent-line); }
      .wr-dsh-font-item.on { border-color: var(--wr-accent); color: var(--wr-accent-text); background: var(--wr-accent-soft); font-weight: 700; }
      .wr-dsh-bg-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
      .wr-dsh-bg-item { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 9px 4px 8px; border: 1px solid var(--wr-ui-line); background: var(--wr-ui-soft); color: var(--wr-ui-soft-text); border-radius: 9px; font-size: 12px; cursor: pointer; }
      .wr-dsh-bg-item:hover { border-color: var(--wr-accent-line); }
      .wr-dsh-bg-item.on { border-color: var(--wr-accent); background: var(--wr-accent-soft); color: var(--wr-accent-text); font-weight: 700; }
      .wr-dsh-bg-swatch { width: 26px; height: 26px; border-radius: 50%; border: 1px solid var(--wr-ui-line-strong); box-shadow: inset 0 0 0 1px rgba(0,0,0,.12); }
      .wr-dsh-bg-label { line-height: 1; }
      .wr-dsh-primary-btn {
        border: 0; border-radius: 999px; padding: 7px 15px; background: var(--wr-ui-primary); color: #fff;
        font-size: 13px; font-weight: 700; cursor: pointer;
      }
      .wr-dsh-primary-btn:hover { background: var(--wr-ui-primary-hover); }
      .wr-dsh-ask-context { font-size: 11px; color: var(--wr-ui-faint); line-height: 1.45; padding: 0 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .wr-dsh-ask-row { display: flex; gap: 8px; align-items: flex-end; }
      .wr-dsh-ask-input {
        flex: 1; min-width: 0; min-height: 62px; max-height: 120px; resize: none;
        border-radius: 10px; border: 1px solid var(--wr-ui-line-strong);
        background: var(--wr-surface); color: var(--wr-ui-input-text); padding: 9px 11px;
        font-size: 14px; line-height: 1.5; outline: none; font-family: inherit; box-sizing: border-box;
      }
      .wr-dsh-ask-input:focus { border-color: var(--wr-accent); }
      .wr-dsh-ask-input::placeholder { color: var(--wr-ui-placeholder); }
      .wr-dsh-ask-row .wr-dsh-primary-btn { height: 36px; flex: none; padding: 0 16px; }
      .wr-dsh-ask-quick-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 0; min-width: 0; }
      .wr-dsh-ask-quick-title { font-size: 12px; color: var(--wr-ui-faint); line-height: 1.4; white-space: nowrap; }
      .wr-dsh-ask-tabs { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border: 1px solid var(--wr-ui-line); border-radius: 999px; background: var(--wr-ui-soft); flex: none; }
      .wr-dsh-ask-tab {
        border: 0; background: transparent; color: var(--wr-ui-faint);
        border-radius: 999px; padding: 3px 9px; font-size: 11px; line-height: 1.2;
        cursor: pointer; font-family: inherit;
      }
      .wr-dsh-ask-tab.on { background: var(--wr-surface); color: var(--wr-accent-text); font-weight: 700; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
      .wr-dsh-ask-quick { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .wr-dsh-quick-btn {
        border: 1px solid var(--wr-ui-line); background: var(--wr-ui-soft);
        color: var(--wr-ui-soft-text); border-radius: 9px; padding: 10px 4px; font-size: 12px;
        line-height: 1.2; cursor: pointer; text-align: center; white-space: nowrap;
        -webkit-tap-highlight-color: transparent; touch-action: manipulation;
        transition: border-color .16s ease, color .16s ease, background .16s ease;
      }
      .wr-dsh-quick-btn:hover { border-color: var(--wr-accent-line); color: var(--wr-accent-text); background: var(--wr-accent-soft-10); }
      .wr-dsh-quick-btn:active { background: var(--wr-accent-soft-20); color: var(--wr-ui-strong); }
      /* 划词“问 DSH”的悬浮输入框：先输入问题，留空则按原文直接提问 */
      #${SEL_ASK_ID} {
        position: fixed; left: 0; top: 0; z-index: 2147483647;
        display: none; flex-direction: column; gap: 8px;
        width: min(360px, calc(100vw - 24px)); box-sizing: border-box; padding: 11px;
        background: var(--wr-sheet); color: var(--wr-ui-text);
        border: 1px solid var(--wr-ui-line); border-radius: 14px;
        box-shadow: var(--wr-ui-sheet-shadow);
        font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
      }
      #${SEL_ASK_ID}.open { display: flex; animation: wrDshFadeIn .15s ease-out both; }
      .wr-dsh-selask-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .wr-dsh-selask-title { font-size: 12px; font-weight: 700; color: var(--wr-ui-faint); letter-spacing: .02em; }
      .wr-dsh-selask-close {
        border: 0; background: transparent; color: var(--wr-ui-muted); font-size: 18px; line-height: 1;
        cursor: pointer; padding: 0 3px;
      }
      .wr-dsh-selask-close:hover { color: var(--wr-ui-strong); }
      .wr-dsh-selask-quote {
        font-size: 12px; line-height: 1.5; color: var(--wr-ui-muted);
        background: var(--wr-ui-soft); border: 1px solid var(--wr-ui-line); border-radius: 9px;
        padding: 7px 9px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        overflow: hidden; word-break: break-word;
      }
      .wr-dsh-selask-row { display: flex; gap: 8px; align-items: flex-end; }
      .wr-dsh-selask-input {
        flex: 1; min-width: 0; min-height: 66px; max-height: 120px; resize: none;
        border-radius: 10px; border: 1px solid var(--wr-ui-line-strong);
        background: var(--wr-surface); color: var(--wr-ui-input-text);
        padding: 8px 10px; font-size: 13px; line-height: 1.5; outline: none;
        font-family: inherit; box-sizing: border-box;
      }
      .wr-dsh-selask-input:focus { border-color: var(--wr-accent); }
      .wr-dsh-selask-input::placeholder { color: var(--wr-ui-placeholder); }
      .wr-dsh-selask-row .wr-dsh-primary-btn { height: 36px; flex: none; padding: 0 14px; }
      .wr-dsh-selask-hint { font-size: 11px; line-height: 1.45; color: var(--wr-ui-faint); }
      #${BAR_ID} {
        position: fixed; left: 0; right: 0; bottom: 0; height: var(--wr-dsh-bar-h, 44px); z-index: 2147483647;
        display: none; align-items: stretch; box-sizing: border-box; padding: 0 2px;
        background: var(--wr-bar); border-top: 1px solid var(--wr-ui-line);
        box-shadow: var(--wr-ui-bar-shadow);
        font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        pointer-events: auto !important;
      }
      html.wr-dsh-reading #${BAR_ID} { display: flex; }
      #${BAR_ID} > button, #${BAR_ID} > .rbb_item {
        flex: 1; min-width: 0; height: var(--wr-dsh-bar-h, 44px); padding: 0 1px; margin: 0; border: 0; background: transparent;
        display: flex; flex-direction: row; align-items: center; justify-content: center;
        color: var(--wr-ui-bar-text); font-size: 12px; line-height: 1; cursor: pointer; text-decoration: none;
        white-space: nowrap; position: static !important; box-sizing: border-box;
        -webkit-tap-highlight-color: transparent;
        pointer-events: auto !important; touch-action: manipulation;
        -webkit-user-select: none; user-select: none;
        transition: color .14s ease, background .14s ease, transform .12s ease;
      }
      #${BAR_ID} > button .wr-dsh-ico { display: none !important; }
      #${BAR_ID} > button .wr-dsh-label { font-size: 12px; line-height: 1; }
      #${BAR_ID} > .rbb_item .icon, #${BAR_ID} > .rbb_item svg { display: none !important; }
      #${BAR_ID} > .rbb_item *, #${BAR_ID} > .rbb_item .txt {
        font-size: 12px !important; line-height: 1 !important; color: inherit !important; background: transparent !important;
      }
      #${BAR_ID} > button:hover, #${BAR_ID} > .rbb_item:hover,
      #${BAR_ID} > button.active { color: var(--wr-accent); }
      #${BAR_ID} > button:active, #${BAR_ID} > .rbb_item:active { background: var(--wr-ui-bar-active); transform: scale(.96); }
      #${BAR_ID} > button[disabled] { opacity: .45; cursor: default; }
      #${BAR_ID} > button.wr-dsh-danger:hover { color: #ff8a80; }
      /* 方案 B：隐藏原生文档滚动条，改用自绘滚动条 #${SCROLLBAR_ID}（只到操作栏上沿为止，操作栏占满整行） */
      html.wr-dsh-reading::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
      html.wr-dsh-reading { scrollbar-width: none; }
      #${SCROLLBAR_ID} {
        position: fixed; top: 0; right: 0; bottom: var(--wr-dsh-bar-h, 44px); width: 10px;
        z-index: 2147483640; display: none; pointer-events: auto; touch-action: none;
        opacity: 0; transition: opacity .18s ease;
      }
      html.wr-dsh-reading #${SCROLLBAR_ID} { display: block; }
      #${SCROLLBAR_ID}.is-visible { opacity: 1; }
      #${SCROLLBAR_ID} .wr-dsh-scrollbar-thumb {
        position: absolute; right: 2px; top: 0; width: 6px; height: 24px; border-radius: 999px;
        background: var(--wr-ui-scroll); transition: background .15s ease;
      }
      #${SCROLLBAR_ID}:hover .wr-dsh-scrollbar-thumb,
      #${SCROLLBAR_ID}.is-dragging .wr-dsh-scrollbar-thumb { background: var(--wr-ui-scroll-strong); }
      #${SHEET_ID} .wr-dsh-sheet-body::-webkit-scrollbar { width: 5px; }
      #${SHEET_ID} .wr-dsh-sheet-body::-webkit-scrollbar-thumb { background: var(--wr-ui-scroll); border-radius: 999px; }
      #${SHEET_ID} .wr-dsh-sheet-body::-webkit-scrollbar-track { background: transparent; }
      /* 阅读进度条（滚动反馈） */
      #${PROGRESS_ID} {
        position: fixed; top: 0; left: 0; height: 2px; width: 0%; z-index: 2147483643;
        display: none; pointer-events: none; border-radius: 0 2px 2px 0;
        background: linear-gradient(90deg, var(--wr-accent-line), var(--wr-accent));
        box-shadow: 0 0 8px var(--wr-accent-glow);
        opacity: .5; transition: width .12s linear, opacity .25s ease;
      }
      html.wr-dsh-reading #${PROGRESS_ID} { display: block; }
      #${PROGRESS_ID}.wr-dsh-active { opacity: 1; }
      #${BAR_ID} > #${NOTES_TOGGLE_ID} { gap: 5px; }
      #${BAR_ID} > #${NOTES_TOGGLE_ID}.is-on { color: var(--wr-accent) !important; }
      #${BAR_ID} > #${NOTES_TOGGLE_ID} .wr-dsh-notes-label { font-size: 12px; line-height: 1; }
      #${NOTES_TOGGLE_ID} .wr-dsh-notes-switch {
        position: relative; display: inline-block; width: 22px; height: 12px;
        border-radius: 999px; background: var(--wr-ui-switch-track);
        transition: background .16s ease;
      }
      #${NOTES_TOGGLE_ID} .wr-dsh-notes-switch::after {
        content: ""; position: absolute; left: 2px; top: 2px; width: 8px; height: 8px;
        border-radius: 50%; background: var(--wr-ui-switch-knob);
        transition: transform .16s ease, background .16s ease;
      }
      #${NOTES_TOGGLE_ID}.is-on .wr-dsh-notes-switch { background: var(--wr-accent-soft-20); }
      #${NOTES_TOGGLE_ID}.is-on .wr-dsh-notes-switch::after { transform: translateX(10px); background: var(--wr-accent); }
      html.wr-dsh-notes-off #${INLINE_LAYER_ID} { display: none !important; }
      /* 阅读区两侧的上一章/下一章箭头：宽度自适应正文两侧留白，不覆盖正文 */
      .wr-dsh-arrow {
        position: fixed; top: 50%; transform: translateY(-50%);
        width: clamp(16px, calc(var(--wr-dsh-gutter, 21px) - 2px), 26px); height: 64px;
        padding: 0; margin: 0; display: none; align-items: center; justify-content: center;
        border: 1px solid var(--wr-ui-arrow-border);
        background: var(--wr-ui-arrow-bg); color: var(--wr-ui-arrow-color);
        cursor: pointer; z-index: 2147483642; opacity: .72;
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        box-shadow: var(--wr-ui-arrow-shadow);
        touch-action: manipulation; -webkit-tap-highlight-color: transparent;
        transition: opacity .18s ease, background .18s ease, color .18s ease, border-color .18s ease, transform .18s ease;
      }
      html.wr-dsh-reading .wr-dsh-arrow { display: flex; }
      #${PREV_ID} { left: 0; border-left: 0; border-radius: 0 12px 12px 0; }
      #${NEXT_ID} { right: 0; border-right: 0; border-radius: 12px 0 0 12px; }
      .wr-dsh-arrow svg { width: 16px; height: 16px; display: block; flex: none; }
      .wr-dsh-arrow:active {
        transform: translateY(-50%) scale(.95);
        background: var(--wr-accent-soft-20); color: var(--wr-ui-strong); border-color: var(--wr-accent-line);
      }
      @media (hover: hover) {
        .wr-dsh-arrow:hover {
          opacity: 1; color: var(--wr-ui-arrow-hover-color); background: var(--wr-ui-arrow-hover-bg); border-color: var(--wr-ui-arrow-hover-border);
        }
      }
      @media (max-width: 400px) {
        .wr-dsh-arrow { height: 56px; }
        .wr-dsh-arrow svg { width: 14px; height: 14px; }
      }
      /* 章节切换过渡：离开时淡出，进入时自下而上轻微淡入，避免突兀跳变 */
      html.wr-dsh-reading .renderTargetContainer { transition: opacity .16s ease, background-color .28s ease; }
      html.wr-dsh-leaving .renderTargetContainer { opacity: .25 !important; transition: opacity .14s ease; }
      html.wr-dsh-entering .renderTargetContainer { animation: wrDshChapterIn .34s cubic-bezier(.2,.65,.3,1) both; }
      @keyframes wrDshChapterIn {
        0% { opacity: 0; transform: translateY(10px); }
        100% { opacity: 1; transform: translateY(0); }
      }
      @media (prefers-reduced-motion: reduce) {
        html.wr-dsh-reading .renderTargetContainer { transition: none !important; animation: none !important; }
        #${PROGRESS_ID} { transition: none !important; }
        .wr-dsh-arrow { transition: none !important; }
      }
      #${MASK_ID} {
        position: fixed; left: 0; right: 0; top: 0; bottom: var(--wr-dsh-bar-h, 44px); z-index: 2147483646;
        display: none; background: var(--wr-ui-mask);
        /* 弹层打开时仍允许滚轮 / 页面滚动条滚动正文；点击正文关闭由 window pointerdown 处理 */
        pointer-events: none !important;
      }
      #${MASK_ID}.open { display: block; animation: wrDshFadeIn .16s ease-out both; }
      #${SHEET_ID} {
        position: fixed; left: 0; right: 0; bottom: var(--wr-dsh-bar-h, 44px); z-index: 2147483647; max-height: 72vh;
        display: none; flex-direction: column; background: var(--wr-sheet); color: var(--wr-ui-text);
        pointer-events: auto !important;
        border-radius: 16px 16px 0 0; border-top: 1px solid var(--wr-ui-line);
        box-shadow: var(--wr-ui-sheet-shadow); overflow: hidden;
        font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
      }
      #${SHEET_ID}.open { display: flex; animation: wrDshSheetIn .2s cubic-bezier(.2,.7,.3,1) both; }
      .wr-dsh-sheet-head {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 12px 14px 10px; border-bottom: 1px solid var(--wr-ui-line); flex: none;
      }
      .wr-dsh-sheet-title { font-size: 15px; font-weight: 700; }
      .wr-dsh-sheet-close {
        border: 0; background: transparent; color: var(--wr-ui-muted); font-size: 21px; line-height: 1;
        cursor: pointer; padding: 0 4px;
      }
      .wr-dsh-sheet-close:hover { color: var(--wr-ui-strong); }
      .wr-dsh-tabs { display: flex; gap: 8px; padding: 8px 14px 0; flex: none; }
      .wr-dsh-tab {
        border: 1px solid var(--wr-ui-line-strong); background: transparent; color: var(--wr-ui-muted);
        border-radius: 999px; padding: 4px 12px; font-size: 12px; cursor: pointer;
      }
      .wr-dsh-tab.on { color: var(--wr-accent); border-color: var(--wr-accent); background: var(--wr-accent-soft); }
      .wr-dsh-sheet-body {
        overflow-y: auto; padding: 10px 14px 16px; display: flex; flex-direction: column; gap: 10px;
        -webkit-overflow-scrolling: touch;
      }
      .wr-dsh-search-row { display: flex; gap: 8px; padding: 10px 14px 4px; flex: none; }
      .wr-dsh-search-row input {
        flex: 1; min-width: 0; height: 36px; border-radius: 9px; border: 1px solid var(--wr-ui-line-strong);
        background: var(--wr-surface); color: var(--wr-ui-input-text); padding: 0 11px; font-size: 14px; outline: none;
      }
      .wr-dsh-search-row input:focus { border-color: var(--wr-accent); }
      .wr-dsh-search-row input::placeholder { color: var(--wr-ui-placeholder); }
      .wr-dsh-search-row button {
        border: 0; border-radius: 9px; padding: 0 14px; background: var(--wr-ui-primary); color: #fff;
        font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .wr-dsh-card {
        padding: 10px 11px; border: 1px solid var(--wr-ui-line); border-radius: 10px;
        background: var(--wr-ui-soft); display: flex; flex-direction: column; gap: 5px;
      }
      .wr-dsh-card-quote { font-size: 14px; line-height: 1.65; color: var(--wr-ui-card-text); }
      .wr-dsh-card-meta { font-size: 11px; color: var(--wr-ui-faint); line-height: 1.4; }
      .wr-dsh-card-abstract { font-size: 13px; line-height: 1.65; color: var(--wr-ui-soft-text); }
      .wr-dsh-card-abstract mark { background: var(--wr-accent-soft-22); color: var(--wr-accent-text); padding: 0 1px; border-radius: 2px; }
      .wr-dsh-empty { padding: 28px 10px; text-align: center; color: var(--wr-ui-faint); font-size: 13px; }
      #${TOAST_ID} {
        position: fixed; top: 44px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
        padding: 8px 14px; border-radius: 10px; font-size: 13px; color: #fff;
        background: var(--wr-ui-toast); box-shadow: 0 4px 16px rgba(0,0,0,.35); max-width: 84vw;
        font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        animation: wrDshToastIn .18s ease-out both;
      }
      @keyframes wrDshFadeIn { from { opacity: 0; } to { opacity: 1; } }
      @keyframes wrDshSheetIn { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes wrDshToastIn { from { opacity: 0; transform: translate(-50%, -6px); } to { opacity: 1; transform: translate(-50%, 0); } }
      @media (prefers-reduced-motion: reduce) {
        #${MASK_ID}.open, #${SHEET_ID}.open, #${TOAST_ID} { animation: none !important; }
        #${BAR_ID} > button:active, #${BAR_ID} > .rbb_item:active { transform: none !important; }
      }
      #${TOAST_ID}.ok { background: rgba(46,140,70,.95); }
      #${TOAST_ID}.err { background: rgba(180,60,60,.95); }
      /* 底色切换时的界面过渡：底栏、弹层、卡片、输入与按钮同步淡变，约 0.18s，不阻塞交互 */
      #${BAR_ID}, #${SHEET_ID}, #${MASK_ID}, #${SEL_ASK_ID},
      #${SEL_ASK_ID} .wr-dsh-selask-input, #${SEL_ASK_ID} .wr-dsh-selask-quote,
      #${SEL_ASK_ID} .wr-dsh-selask-close, #${SEL_ASK_ID} .wr-dsh-selask-hint,
      .wr-dsh-font-section, .wr-dsh-size-btn, .wr-dsh-size-dot, .wr-dsh-font-item, .wr-dsh-bg-item,
      .wr-dsh-quick-btn, .wr-dsh-ask-tab, .wr-dsh-ask-input, .wr-dsh-ask-context, .wr-dsh-ask-quick-title,
      .wr-dsh-card, .wr-dsh-card-quote, .wr-dsh-card-meta, .wr-dsh-card-abstract, .wr-dsh-empty,
      .wr-dsh-search-row input, .wr-dsh-search-row button, .wr-dsh-primary-btn,
      .wr-dsh-sheet-head, .wr-dsh-sheet-title, .wr-dsh-sheet-close, .wr-dsh-tab, .wr-dsh-font-section-title,
      #${BAR_ID} > button, #${BAR_ID} > .rbb_item, #${NOTES_TOGGLE_ID} .wr-dsh-notes-switch, #${NOTES_TOGGLE_ID} .wr-dsh-notes-switch::after,
      .wr-dsh-arrow, .wr-dsh-inline-mark, .wr-dsh-note-actions, .wr-dsh-ask-item,
      .reader_toolbar_container, .reader_toolbar_color_container,
      .reader_toolbar_container .toolbarItem_text, .reader_toolbar_container .toolbarItem_icon {
        transition: background-color .18s ease, color .18s ease, border-color .18s ease, box-shadow .18s ease, filter .2s ease, opacity .18s ease, transform .12s ease !important;
      }
      @media (prefers-reduced-motion: reduce) {
        html.wr-dsh-reading, html.wr-dsh-reading body,
        html.wr-dsh-reading .app_content, html.wr-dsh-reading .renderTargetContent,
        html.wr-dsh-reading .readerChapterContent, html.wr-dsh-reading .renderTargetContainer,
        html.wr-dsh-reading .wr_canvasContainer, html.wr-dsh-reading .wr_canvasContainer canvas,
        html.wr-dsh-reading .readerCatalog,
        #${BAR_ID}, #${SHEET_ID}, #${MASK_ID}, #${SEL_ASK_ID}, #${SEL_ASK_ID} *,
        .wr-dsh-font-section, .wr-dsh-size-btn, .wr-dsh-font-item,
        .wr-dsh-bg-item, .wr-dsh-quick-btn, .wr-dsh-ask-tab, .wr-dsh-ask-input, .wr-dsh-card, .wr-dsh-primary-btn, .wr-dsh-arrow,
        .reader_toolbar_container, .reader_toolbar_color_container, .reader_toolbar_container .toolbarItem_text, .reader_toolbar_container .toolbarItem_icon {
          transition: none !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function readingActive() {
    return Boolean(document.querySelector(WEREAD_SELECTORS.topBarChapter));
  }

  function ensureReadingMode() {
    document.documentElement.classList.toggle('wr-dsh-reading', readingActive());
  }

  // ---------- 阅读区悬浮控件：两侧箭头、滚动进度与章节过渡 ----------
  const ARROW_SVG = {
    prev: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.8 5.3 8l5.2 5.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    next: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2.8 10.7 8l-5.2 5.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  let leaveTimer = 0;
  let enterTimer = 0;
  let progressIdleTimer = 0;

  // 依据正文两侧留白动态设置箭头宽度，保证箭头不压到正文
  function updateReadingGutter() {
    const el = document.querySelector(WEREAD_SELECTORS.content) || document.querySelector(WEREAD_SELECTORS.container);
    let gutter = 21;
    if (el) {
      const rect = el.getBoundingClientRect();
      const clientW = document.documentElement.clientWidth || window.innerWidth;
      const usable = Math.min(rect.left, clientW - rect.right);
      if (Number.isFinite(usable) && usable > 0) gutter = Math.max(8, Math.min(40, usable));
    }
    document.documentElement.style.setProperty('--wr-dsh-gutter', `${Math.round(gutter)}px`);
  }

  function updateScrollProgress() {
    const el = document.getElementById(PROGRESS_ID);
    if (!el) return;
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, (window.scrollY / max) * 100));
    el.style.width = `${pct.toFixed(2)}%`;
  }

  function flashScrollProgress() {
    const el = document.getElementById(PROGRESS_ID);
    if (!el) return;
    el.classList.add('wr-dsh-active');
    clearTimeout(progressIdleTimer);
    progressIdleTimer = setTimeout(() => { el.classList.remove('wr-dsh-active'); }, 700);
  }

  // ---------- 方案 B：自绘滚动条（止于操作栏上沿、可拖动、拖出边缘切章） ----------
  let scrollbarDrag = null;
  let scrollbarHideTimer = 0;

  function scrollbarMetrics() {
    const doc = document.documentElement;
    const viewport = window.innerHeight || doc.clientHeight;
    const total = Math.max(1, doc.scrollHeight);
    const max = Math.max(0, total - viewport);
    return { viewport, total, max, y: Math.max(0, Math.min(max, window.scrollY || 0)) };
  }

  function updateCustomScrollbar() {
    const rail = document.getElementById(SCROLLBAR_ID);
    if (!rail) return;
    const thumb = rail.firstElementChild;
    if (!thumb) return;
    const railH = rail.clientHeight;
    if (railH <= 0) return;
    const m = scrollbarMetrics();
    const ratio = Math.min(1, m.viewport / m.total);
    const thumbH = Math.max(26, Math.min(railH, Math.round(railH * ratio)));
    const travel = Math.max(1, railH - thumbH);
    const top = m.max > 0 ? Math.round((m.y / m.max) * travel) : 0;
    thumb.style.height = thumbH + 'px';
    thumb.style.top = Math.max(0, Math.min(travel, top)) + 'px';
  }

  function showCustomScrollbar() {
    const rail = document.getElementById(SCROLLBAR_ID);
    if (!rail) return;
    rail.classList.add('is-visible');
    clearTimeout(scrollbarHideTimer);
    scrollbarHideTimer = setTimeout(() => { rail.classList.remove('is-visible'); }, 1400);
  }

  function scrollbarThumbHeight(rail) {
    const thumb = rail && rail.firstElementChild;
    if (!thumb) return 24;
    return thumb.getBoundingClientRect().height || 24;
  }

  function applyScrollbarPointer(clientY) {
    const drag = scrollbarDrag;
    const rail = document.getElementById(SCROLLBAR_ID);
    if (!drag || !rail) return;
    const m = scrollbarMetrics();
    const thumbH = Math.min(drag.railH, scrollbarThumbHeight(rail));
    const travel = Math.max(1, drag.railH - thumbH);
    const localTop = clientY - drag.railTop - drag.grabOffset;
    const overflowTop = -localTop;
    const overflowBottom = localTop - travel;
    const clamped = Math.max(0, Math.min(travel, localTop));
    if (m.max > 0) window.scrollTo(0, Math.round((clamped / travel) * m.max));
    // 拖到最底仍继续往下拖（或最顶继续上拖）→ 切换章节
    if (overflowBottom > 36 && !drag.navNext) {
      drag.navNext = true;
      requestChapterNav('next', 'edge');
    } else if (overflowTop > 36 && !drag.navPrev) {
      drag.navPrev = true;
      if (userScrolledSinceNav) requestChapterNav('prev', 'edge');
    }
  }

  function onScrollbarPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rail = event.currentTarget;
    const rect = rail.getBoundingClientRect();
    const thumbH = scrollbarThumbHeight(rail);
    const thumbTop = Number.parseFloat(rail.firstElementChild.style.top) || 0;
    const onThumb = event.clientY >= rect.top + thumbTop && event.clientY <= rect.top + thumbTop + thumbH;
    const grabOffset = onThumb ? (event.clientY - (rect.top + thumbTop)) : thumbH / 2;
    scrollbarDrag = { pointerId: event.pointerId, railTop: rect.top, railH: rect.height, grabOffset, navNext: false, navPrev: false };
    try { rail.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    rail.classList.add('is-dragging');
    showCustomScrollbar();
    event.preventDefault();
    event.stopPropagation();
    applyScrollbarPointer(event.clientY);
  }

  function onScrollbarPointerMove(event) {
    if (!scrollbarDrag || event.pointerId !== scrollbarDrag.pointerId) return;
    event.preventDefault();
    applyScrollbarPointer(event.clientY);
  }

  function onScrollbarPointerEnd(event) {
    if (!scrollbarDrag || event.pointerId !== scrollbarDrag.pointerId) return;
    scrollbarDrag = null;
    const rail = document.getElementById(SCROLLBAR_ID);
    if (rail) {
      rail.classList.remove('is-dragging');
      try { rail.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    }
    updateCustomScrollbar();
    showCustomScrollbar();
  }

  function ensureCustomScrollbar() {
    if (!readingActive()) return;
    let rail = document.getElementById(SCROLLBAR_ID);
    if (!rail) {
      rail = document.createElement('div');
      rail.id = SCROLLBAR_ID;
      rail.setAttribute('aria-hidden', 'true');
      const thumb = document.createElement('div');
      thumb.className = 'wr-dsh-scrollbar-thumb';
      rail.appendChild(thumb);
      rail.addEventListener('pointerdown', onScrollbarPointerDown);
      rail.addEventListener('pointermove', onScrollbarPointerMove);
      rail.addEventListener('pointerup', onScrollbarPointerEnd);
      rail.addEventListener('pointercancel', onScrollbarPointerEnd);
      (document.body || document.documentElement).appendChild(rail);
    }
    updateCustomScrollbar();
  }

  function ensureReaderOverlay() {
    if (!readingActive()) return;
    for (const [id, direction, label] of [[PREV_ID, 'prev', '上一章'], [NEXT_ID, 'next', '下一章']]) {
      let button = document.getElementById(id);
      if (!button) {
        button = document.createElement('button');
        button.id = id;
        button.type = 'button';
        button.className = 'wr-dsh-arrow';
        button.dataset.wrDshArrow = direction;
        button.setAttribute('aria-label', label);
        button.title = label;
        button.innerHTML = ARROW_SVG[direction];
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          requestChapterNav(direction, 'chapter');
        });
        (document.body || document.documentElement).appendChild(button);
      }
    }
    let progress = document.getElementById(PROGRESS_ID);
    if (!progress) {
      progress = document.createElement('div');
      progress.id = PROGRESS_ID;
      progress.setAttribute('aria-hidden', 'true');
      (document.body || document.documentElement).appendChild(progress);
    }
    ensureCustomScrollbar();
  }

  function beginChapterLeave() {
    const root = document.documentElement;
    root.classList.remove('wr-dsh-entering');
    clearTimeout(leaveTimer);
    root.classList.add('wr-dsh-leaving');
    leaveTimer = setTimeout(() => { try { root.classList.remove('wr-dsh-leaving'); } catch { /* ignore */ } }, 1800);
  }

  function finishChapterEnter() {
    const root = document.documentElement;
    clearTimeout(leaveTimer);
    clearTimeout(enterTimer);
    root.classList.remove('wr-dsh-leaving');
    root.classList.remove('wr-dsh-entering');
    void root.offsetWidth;
    root.classList.add('wr-dsh-entering');
    enterTimer = setTimeout(() => { try { root.classList.remove('wr-dsh-entering'); } catch { /* ignore */ } }, 480);
    updateReadingGutter();
    updateScrollProgress();
  }

  // 监听 SPA 路由变化，切章瞬间立即触发回到章首与淡入过渡（不依赖轮询）
  function installHrefWatcher() {
    if (window.__wrDshHrefWatch) return;
    window.__wrDshHrefWatch = true;
    for (const name of ['pushState', 'replaceState']) {
      const original = history[name];
      if (typeof original !== 'function') continue;
      history[name] = function () {
        const result = original.apply(this, arguments);
        try { setTimeout(() => { try { syncChapterOnHref(); } catch { /* ignore */ } }, 0); } catch { /* ignore */ }
        return result;
      };
    }
    window.addEventListener('popstate', () => { setTimeout(() => { try { syncChapterOnHref(); } catch { /* ignore */ } }, 0); });
    window.addEventListener('hashchange', () => { setTimeout(() => { try { syncChapterOnHref(); } catch { /* ignore */ } }, 0); });
  }

  function showToast(text, tone) {
    const el = ensureElement(TOAST_ID, 'div');
    el.textContent = text;
    el.className = tone || '';
    clearTimeout(window.__wrDshToastTimer);
    window.__wrDshToastTimer = setTimeout(() => { try { el.remove(); } catch { /* ignore */ } }, 4800);
  }

  window.__wereadAskFeedback = function (results) {
    const list = Array.isArray(results) ? results : [];
    for (const result of list) {
      if (result?.ok) showToast('✓ ' + (result.msg || '已发送到本书的 DSH 会话'), 'ok');
      else showToast('✗ ' + (result?.msg || '发送失败'), 'err');
    }
  };

  function bookTitle() {
    const el = document.querySelector(WEREAD_SELECTORS.catalogBookTitle) || document.querySelector(WEREAD_SELECTORS.topBarBook);
    const fromDom = el ? String(el.textContent || '').trim() : '';
    if (fromDom) return fromDom.slice(0, 120);
    return String(document.title || '').split(' - 微信读书')[0].trim().slice(0, 120);
  }

  function bookAuthor() {
    const el = document.querySelector(WEREAD_SELECTORS.catalogAuthor);
    const fromDom = el ? String(el.textContent || '').trim() : '';
    if (fromDom) return fromDom.slice(0, 120);
    const title = String(document.title || '').replace(/\s*-\s*微信读书\s*$/, '');
    const parts = title.split(/\s+-\s+/);
    return parts.length > 1 ? String(parts[parts.length - 1] || '').trim().slice(0, 120) : '';
  }

  function chapterTitle() {
    const el = document.querySelector(WEREAD_SELECTORS.topBarChapter) || document.querySelector(WEREAD_SELECTORS.chapterFallback);
    return el ? String(el.textContent || '').trim().slice(0, 80) : '';
  }

  const locationState = window.__wrDshLocation = window.__wrDshLocation || { url: '', bookId: '', title: '', author: '', chapter: '' };
  function refreshLocation(force) {
    const next = { url: location.href, bookId: getBookId(), title: bookTitle(), author: bookAuthor(), chapter: chapterTitle() };
    if (!force && locationState.url === next.url && locationState.title === next.title && locationState.author === next.author && locationState.chapter === next.chapter) return;
    Object.assign(locationState, next);
  }

  function rememberSelection(value) {
    const text = String(value || '').trim();
    if (text.length >= 2) {
      window.__wereadDshSel.text = text.slice(0, 4000);
      window.__wereadDshSel.at = Date.now();
    }
  }

  function currentSelection() {
    try {
      const text = String(window.getSelection ? window.getSelection() : '').trim();
      if (text.length >= 2) return text.slice(0, 4000);
    } catch { /* ignore */ }
    const snap = window.__wereadDshSel;
    if (snap && snap.text && Date.now() - snap.at < 180000) return snap.text;
    return '';
  }

  function findCopyToolbarItem() {
    const items = [...document.querySelectorAll(`${WEREAD_SELECTORS.toolbarContainer} ${WEREAD_SELECTORS.toolbarItem}`)];
    return items.find((el) => /复制/.test(String(el.textContent || ''))) || null;
  }

  function captureSelectionFromToolbar(callback) {
    const selected = currentSelection();
    if (selected) { callback(selected); return; }
    const copy = findCopyToolbarItem();
    if (!copy) { callback(''); return; }
    try { copy.click(); } catch { /* ignore */ }
    setTimeout(() => callback(currentSelection()), 240);
  }

  function enqueueAsk(selected, question) {
    window.__wereadAskQueue.push({
      sel: String(selected || '').slice(0, 2000),
      q: String(question || '').slice(0, 1000),
      bookId: getBookId(),
      book: bookTitle(),
      author: bookAuthor(),
      chapter: chapterTitle(),
      kind: selected ? 'selection' : 'ai-book',
      url: location.href,
      at: Date.now(),
    });
    showToast('⏳ 正在发送到本书的 DSH 会话…');
  }

  function selectionAnchor() {
    try {
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel && sel.rangeCount) {
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          return { x: rect.left + rect.width / 2, y: rect.top, bottom: rect.bottom };
        }
      }
      const toolbar = document.querySelector('.reader_toolbar_container');
      if (toolbar) {
        const rect = toolbar.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return { x: rect.left + rect.width / 2, y: rect.top, bottom: rect.bottom };
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  function closeSelectionAsk() {
    const el = document.getElementById(SEL_ASK_ID);
    if (el) {
      el.classList.remove('open');
      el.innerHTML = '';
    }
  }

  let selectionAskGuard = false;
  function ensureSelectionAskGuard() {
    if (selectionAskGuard) return;
    selectionAskGuard = true;
    window.addEventListener('pointerdown', (event) => {
      const el = document.getElementById(SEL_ASK_ID);
      if (!el || !el.classList.contains('open')) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      if (path.some((node) => node === el || (node && typeof node.closest === 'function' && node.closest(`#${SEL_ASK_ID}`)))) return;
      closeSelectionAsk();
    }, true);
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const el = document.getElementById(SEL_ASK_ID);
      if (el && el.classList.contains('open')) {
        event.preventDefault();
        event.stopPropagation();
        closeSelectionAsk();
      }
    }, true);
  }

  function positionSelectionAsk(anchor) {
    const el = document.getElementById(SEL_ASK_ID);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 460;
    const vh = window.innerHeight || 820;
    const margin = 10;
    let left = anchor ? anchor.x - rect.width / 2 : (vw - rect.width) / 2;
    left = Math.max(margin, Math.min(left, vw - rect.width - margin));
    let top;
    if (anchor) {
      top = anchor.y - rect.height - 14;
      if (top < margin) top = Math.min(vh - rect.height - margin, anchor.bottom + 14);
    } else {
      top = vh - rect.height - 60;
    }
    top = Math.max(margin, Math.min(top, vh - rect.height - margin));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function openSelectionAsk(selected, anchor) {
    ensureSelectionAskGuard();
    const el = ensureElement(SEL_ASK_ID, 'div');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '针对选中文字向 DSH 提问');
    el.innerHTML = '';
    el.classList.add('open');

    const head = document.createElement('div');
    head.className = 'wr-dsh-selask-head';
    const title = document.createElement('span');
    title.className = 'wr-dsh-selask-title';
    title.textContent = '问 DSH';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'wr-dsh-selask-close';
    close.textContent = '×';
    close.title = '关闭';
    close.setAttribute('aria-label', '关闭');
    close.addEventListener('click', closeSelectionAsk);
    head.appendChild(title);
    head.appendChild(close);

    const quote = document.createElement('div');
    quote.className = 'wr-dsh-selask-quote';
    quote.textContent = `“${selected}”`;
    quote.title = selected;

    const row = document.createElement('div');
    row.className = 'wr-dsh-selask-row';
    const input = document.createElement('textarea');
    input.className = 'wr-dsh-selask-input';
    input.rows = 2;
    input.placeholder = '输入你的问题…（留空按原文解释）';
    input.setAttribute('aria-label', '输入问题');
    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'wr-dsh-primary-btn';
    send.textContent = '发送';
    const submit = () => {
      const question = String(input.value || '').trim();
      enqueueAsk(selected, question);
      closeSelectionAsk();
    };
    send.addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      // 输入时不要触发阅读器自身的键盘快捷键
      event.stopPropagation();
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    });
    row.appendChild(input);
    row.appendChild(send);

    const hint = document.createElement('div');
    hint.className = 'wr-dsh-selask-hint';
    hint.textContent = '不输入内容时，将按选中的原文请 DSH 解释。';

    el.appendChild(head);
    el.appendChild(quote);
    el.appendChild(row);
    el.appendChild(hint);
    el.style.left = '0px';
    el.style.top = '0px';
    positionSelectionAsk(anchor);
    setTimeout(() => { try { input.focus(); } catch { /* ignore */ } }, 30);
  }

  function askFromToolbar() {
    const anchor = selectionAnchor();
    captureSelectionFromToolbar((selected) => {
      if (!selected) {
        showToast('请先划选要提问的文字');
        return;
      }
      openSelectionAsk(selected, anchor);
    });
  }

  // ---------- 查询 / 书友想法 ----------
  function getBookId() {
    try {
      const entries = performance.getEntriesByType('resource').map((entry) => entry.name);
      for (const entry of entries) {
        const match = entry.match(/[?&]bookId=(\d+)/);
        if (match) return match[1];
      }
      const scripts = [...document.querySelectorAll('script')].map((el) => el.textContent || '').join(' ');
      const match = scripts.match(/"bookId"\s*:\s*"?(\d+)"?/);
      if (match) return match[1];
    } catch { /* ignore */ }
    return '';
  }

  function fetchJson(url) {
    return fetch(url, { credentials: 'include' }).then((response) => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    });
  }

  const searchCache = new Map();
  let chapterMapPromise = null;
  function chapterMap() {
    if (!chapterMapPromise) {
      const bookId = getBookId();
      chapterMapPromise = bookId
        ? fetchJson(`/web/book/bestbookmarks?bookId=${bookId}`).then((data) => {
          const map = {};
          for (const chapter of data?.bestBookMarks?.chapters || []) {
            if (chapter?.chapterUid !== undefined) map[String(chapter.chapterUid)] = chapter.title || '';
          }
          return map;
        }).catch(() => ({}))
        : Promise.resolve({});
    }
    return chapterMapPromise;
  }

  const sheet = {
    title: null,
    openKind: null,
  };

  function closeSheet() {
    sheet.openKind = null;
    const panel = document.getElementById(SHEET_ID);
    const mask = document.getElementById(MASK_ID);
    if (panel) { panel.classList.remove('open'); panel.innerHTML = ''; }
    if (mask) mask.classList.remove('open');
  }

  function bindSheetWheel(panel) {
    if (!panel || panel.dataset.wrDshWheelGuard === '1') return;
    panel.dataset.wrDshWheelGuard = '1';
    panel.addEventListener('wheel', (event) => {
      if (event.ctrlKey) return;
      const delta = Number(event.deltaY) || 0;
      const scrollables = [];
      if (event.target && event.target.tagName === 'TEXTAREA') scrollables.push(event.target);
      const body = panel.querySelector('.wr-dsh-sheet-body');
      if (body) scrollables.push(body);
      for (const el of scrollables) {
        if (el.scrollHeight <= el.clientHeight + 1) continue;
        const atTop = el.scrollTop <= 0 && delta < 0;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && delta > 0;
        if (!atTop && !atBottom) return;
      }
      event.preventDefault();
    }, { passive: false });
  }

  function prepareSheet(titleText) {
    const mask = ensureElement(MASK_ID, 'div');
    mask.classList.add('open');
    mask.onclick = closeSheet;
    const panel = ensureElement(SHEET_ID, 'div');
    panel.classList.add('open');
    panel.innerHTML = '';
    bindSheetWheel(panel);
    const head = document.createElement('div');
    head.className = 'wr-dsh-sheet-head';
    const title = document.createElement('div');
    title.className = 'wr-dsh-sheet-title';
    title.textContent = titleText;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'wr-dsh-sheet-close';
    close.textContent = '×';
    close.title = '关闭';
    close.addEventListener('click', closeSheet);
    head.appendChild(title);
    head.appendChild(close);
    panel.appendChild(head);
    return panel;
  }

  function cardNode(className, text) {
    const node = document.createElement('div');
    node.className = className;
    node.textContent = text;
    return node;
  }

  function openSearchSheet() {
    const panel = prepareSheet('查询本书');
    sheet.openKind = 'search';
    const row = document.createElement('div');
    row.className = 'wr-dsh-search-row';
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = '输入关键词，查找本书内容';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '查询';
    row.appendChild(input);
    row.appendChild(button);
    const body = document.createElement('div');
    body.className = 'wr-dsh-sheet-body';
    body.appendChild(cardNode('wr-dsh-empty', '输入关键词搜索本书内容'));
    panel.appendChild(row);
    panel.appendChild(body);

    let runSeq = 0;
    const run = async () => {
      const seq = ++runSeq;
      const stale = () => seq !== runSeq || sheet.openKind !== 'search' || !body.isConnected;
      const keyword = input.value.trim();
      if (!keyword) { input.focus(); return; }
      const bookId = getBookId();
      if (!bookId) {
        if (stale()) return;
        body.innerHTML = '';
        body.appendChild(cardNode('wr-dsh-empty', '未获取到书籍 ID，无法查询'));
        return;
      }
      const cacheKey = `${bookId}|${keyword}`;
      const cachedEntry = searchCache.get(cacheKey);
      body.innerHTML = '';
      if (!cachedEntry) body.appendChild(cardNode('wr-dsh-empty', '正在查询…'));
      try {
        let results = [];
        let titles = {};
        if (cachedEntry) {
          results = cachedEntry.results;
          titles = cachedEntry.titles;
        } else {
          const [data, chapterTitles] = await Promise.all([
            fetchJson(`/web/book/search?bookId=${encodeURIComponent(bookId)}&keyword=${encodeURIComponent(keyword)}`),
            chapterMap(),
          ]);
          results = Array.isArray(data?.result) ? data.result : [];
          titles = chapterTitles;
          searchCache.set(cacheKey, { results, titles });
          if (searchCache.size > 30) searchCache.delete(searchCache.keys().next().value);
        }
        if (stale()) return;
        body.innerHTML = '';
        if (!results.length) { body.appendChild(cardNode('wr-dsh-empty', `没有找到包含“${keyword}”的内容`)); return; }
        for (const item of results.slice(0, 30)) {
          const card = document.createElement('div');
          card.className = 'wr-dsh-card';
          const abstract = document.createElement('div');
          abstract.className = 'wr-dsh-card-abstract';
          const text = String(item.abstract || '');
          const start = Math.max(0, Number(item.keywordStart || 0) - Number(item.absStart || 0));
          const end = start + String(keyword).length;
          if (start >= 0 && end <= text.length && start < end) {
            abstract.appendChild(document.createTextNode(text.slice(0, start)));
            const mark = document.createElement('mark');
            mark.textContent = text.slice(start, end);
            abstract.appendChild(mark);
            abstract.appendChild(document.createTextNode(text.slice(end)));
          } else {
            abstract.textContent = text;
          }
          const chapter = titles[String(item.chapterUid)] || `章节 ${item.chapterUid}`;
          card.appendChild(abstract);
          card.appendChild(cardNode('wr-dsh-card-meta', chapter));
          body.appendChild(card);
        }
      } catch (error) {
        if (stale()) return;
        body.innerHTML = '';
        body.appendChild(cardNode('wr-dsh-empty', '查询失败：' + (error?.message || error)));
      }
    };
    button.addEventListener('click', run);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); run(); } });
    setTimeout(() => { try { input.focus(); } catch { /* ignore */ } }, 80);
  }

  async function openThoughtsSheet(mark) {
    const panel = prepareSheet('书友想法');
    sheet.openKind = 'thoughts';
    const body = document.createElement('div');
    body.className = 'wr-dsh-sheet-body';
    panel.appendChild(body);
    const quote = cardNode('wr-dsh-card-quote', `“${mark.markText}”`);
    body.appendChild(quote);
    const meta = cardNode('wr-dsh-card-meta', mark.count ? `${mark.count} 人划线` : '');
    body.appendChild(meta);
    const actions = document.createElement('div');
    actions.className = 'wr-dsh-note-actions';
    const askButton = document.createElement('button');
    askButton.type = 'button';
    askButton.className = 'wr-dsh-primary-btn';
    askButton.textContent = '问 DSH 这段';
    askButton.addEventListener('click', () => {
      closeSheet();
      enqueueAsk(mark.markText, '请解释这段内容，并结合上下文说明。');
    });
    actions.appendChild(askButton);
    body.appendChild(actions);
    const loading = cardNode('wr-dsh-empty', '正在加载书友想法…');
    body.appendChild(loading);
    const bookId = getBookId();
    if (!bookId || !mark.chapterUid || !mark.range) {
      loading.textContent = '这段划线暂时没有可查询的书友想法';
      return;
    }
    try {
      const response = await fetch('/web/book/readReviews', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          bookId,
          chapterUid: Number(mark.chapterUid) || mark.chapterUid,
          reviews: [{ range: mark.range, maxIdx: 0, count: 30, synckey: 0 }],
        }),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      const entry = data?.reviews?.[0];
      const count = Number(entry?.bookMarkCount || mark.count || 0);
      if (count) meta.textContent = `${count} 人划线`;
      const pageReviews = Array.isArray(entry?.pageReviews) ? entry.pageReviews : [];
      loading.remove();
      if (!pageReviews.length) {
        body.appendChild(cardNode('wr-dsh-empty', '这段划线暂时没有书友想法'));
        return;
      }
      for (const wrapper of pageReviews) {
        const inner = wrapper?.review || wrapper || {};
        const content = String(inner.content || '').trim();
        if (!content) continue;
        const card = document.createElement('div');
        card.className = 'wr-dsh-card';
        card.appendChild(cardNode('wr-dsh-card-abstract', content));
        const author = inner.author && typeof inner.author === 'object' ? inner.author.name || '' : '';
        const likes = Number(wrapper?.likesCount || 0);
        const extra = [author, likes ? `${likes} 赞` : ''].filter(Boolean).join(' · ');
        if (extra) card.appendChild(cardNode('wr-dsh-card-meta', extra));
        body.appendChild(card);
      }
    } catch (error) {
      loading.textContent = '加载失败：' + (error?.message || error);
    }
  }

  // ---------- 句下虚线与书友笔记 ----------
  const inlineState = {
    bookId: '',
    marks: [],
    loaded: false,
    promise: null,
    signature: '',
    loading: false,
    layer: null,
    lastRun: 0,
    retryTimer: 0,
  };

  function friendNotesEnabled() {
    try { return localStorage.getItem(FRIEND_NOTES_KEY) !== '0'; } catch { return true; }
  }

  function applyFriendNotesState() {
    const enabled = friendNotesEnabled();
    document.documentElement.classList.toggle('wr-dsh-notes-off', !enabled);
    const button = document.getElementById(NOTES_TOGGLE_ID);
    if (button) {
      button.classList.toggle('is-on', enabled);
      button.setAttribute('aria-checked', enabled ? 'true' : 'false');
    }
  }

  function toggleFriendNotes() {
    const next = !friendNotesEnabled();
    try { localStorage.setItem(FRIEND_NOTES_KEY, next ? '1' : '0'); } catch { /* ignore */ }
    applyFriendNotesState();
    if (next) safeRun('notesEnable', ensureInlineAnnotations);
  }

  function sheetKindForAction(action) {
    if (action === 'search') return 'search';
    if (action === 'guide') return 'ask';
    if (action === 'font') return 'font';
    return '';
  }

  function handleBarAction(action) {
    // 书友笔记是开关，不是弹层：点它时先收起当前弹层。
    if (action === 'notes') {
      if (sheet.openKind) closeSheet();
      return toggleFriendNotes();
    }
    const kind = sheetKindForAction(action);
    // 同一个底栏按钮再点一次：收起；点其他按钮：切换为对应弹层。
    if (kind && sheet.openKind === kind) {
      closeSheet();
      return undefined;
    }
    if (action === 'search') return openSearchSheet();
    if (action === 'guide') return openAskSheet();
    if (action === 'font') return openFontSheet();
    return undefined;
  }

  function ensureFriendNotesToggle() {
    if (!readingActive()) {
      const old = document.getElementById(NOTES_TOGGLE_ID);
      if (old) old.remove();
      return;
    }
    let button = document.getElementById(NOTES_TOGGLE_ID);
    if (!button) {
      button = document.createElement('button');
      button.id = NOTES_TOGGLE_ID;
      button.type = 'button';
      button.className = 'wr-dsh-notes-toggle';
      button.dataset.wrDshAction = 'notes';
      button.setAttribute('role', 'switch');
      button.setAttribute('aria-label', '显示或隐藏书友笔记划线');
      button.title = '显示或隐藏书友笔记划线';
      const label = document.createElement('span');
      label.className = 'wr-dsh-notes-label';
      label.textContent = '书友笔记';
      const track = document.createElement('span');
      track.className = 'wr-dsh-notes-switch';
      track.setAttribute('aria-hidden', 'true');
      button.appendChild(label);
      button.appendChild(track);
      const bar = document.getElementById(BAR_ID);
      if (bar) bar.appendChild(button);
      else (document.body || document.documentElement).appendChild(button);
    }
    applyFriendNotesState();
  }

  function loadHighlights() {
    const bookId = getBookId();
    if (!bookId) return Promise.resolve([]);
    if (inlineState.bookId === bookId && inlineState.loaded) return Promise.resolve(inlineState.marks);
    if (inlineState.bookId === bookId && inlineState.promise) return inlineState.promise;
    inlineState.bookId = bookId;
    inlineState.marks = [];
    inlineState.loaded = false;
    inlineState.signature = '';
    inlineState.promise = fetchJson(`/web/book/bestbookmarks?bookId=${bookId}`).then((data) => {
      inlineState.marks = (data?.bestBookMarks?.items || []).map((item) => ({
        markText: String(item.markText || '').trim(),
        count: Number(item.totalCount || 0),
        chapterUid: String(item.chapterUid || ''),
        range: String(item.range || ''),
      })).filter((item) => item.markText);
      inlineState.loaded = true;
      return inlineState.marks;
    }).catch(() => {
      inlineState.loaded = true;
      inlineState.marks = [];
      return [];
    });
    return inlineState.promise;
  }

  function normalizeText(value) {
    return String(value || '').replace(/[—–-]+/g, '—').replace(/\s+/g, '');
  }

  function fontSizeOf(entry) {
    const match = /([0-9.]+)px/.exec(String(entry?.font || ''));
    return match ? Number(match[1]) : 21;
  }

  function ensureInlineLayer(host) {
    let layer = document.getElementById(INLINE_LAYER_ID);
    if (!layer) {
      layer = document.createElement('div');
      layer.id = INLINE_LAYER_ID;
    }
    layer.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:5;';
    if (layer.parentElement !== host) host.appendChild(layer);
    return layer;
  }

  function renderInlineMarks(host, marks) {
    const layer = ensureInlineLayer(host);
    layer.innerHTML = '';
    const log = Array.isArray(window.__wrDshDrawLog)
      ? window.__wrDshDrawLog.filter((entry) => entry && entry.el && entry.el.isConnected && entry.t)
      : [];
    if (!log.length || !marks.length) return;
    let normText = '';
    const indexMap = [];
    for (let i = 0; i < log.length; i += 1) {
      const raw = String(log[i].t || '');
      for (const ch of Array.from(raw)) {
        if (/\s/.test(ch)) continue;
        let normalized = ch;
        if (/[—–-]/.test(normalized)) {
          normalized = '—';
          if (normText.endsWith('—')) continue;
        }
        normText += normalized;
        indexMap.push(i);
      }
    }
    for (const mark of marks) {
      const target = normalizeText(mark.markText);
      if (target.length < 2) continue;
      const hit = normText.lastIndexOf(target);
      if (hit < 0) continue;
      const entries = indexMap.slice(hit, hit + target.length).map((index) => log[index]);
      const lines = new Map();
      for (let k = 0; k < entries.length; k += 1) {
        const entry = entries[k];
        const next = entries[k + 1];
        const y = Math.round(entry.y);
        const size = fontSizeOf(entry);
        let width = size;
        if (next && Math.round(next.y) === y && next.x > entry.x && next.x - entry.x < size * 1.8) {
          width = next.x - entry.x;
        }
        if (!lines.has(y)) lines.set(y, { left: entry.x, right: entry.x + width, y });
        const line = lines.get(y);
        line.left = Math.min(line.left, entry.x);
        line.right = Math.max(line.right, entry.x + width);
      }
      for (const line of lines.values()) {
        const span = document.createElement('span');
        span.className = 'wr-dsh-inline-mark';
        span.style.left = `${line.left}px`;
        span.style.top = `${line.y + 7}px`;
        span.style.width = `${Math.max(4, line.right - line.left)}px`;
        span.title = mark.count ? `${mark.count} 人划线，点击查看书友想法` : '点击查看书友想法';
        span.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          openThoughtsSheet(mark);
        });
        layer.appendChild(span);
      }
    }
  }

  async function ensureInlineAnnotations() {
    if (!readingActive() || inlineState.loading || !friendNotesEnabled()) return;
    const host = document.querySelector(WEREAD_SELECTORS.container) || document.querySelector(WEREAD_SELECTORS.contentById);
    if (!host) return;
    const rev = Number(window.__wrDshDrawRev) || 0;
    const sig = `${getBookId()}|${chapterTitle()}|${rev}|${inlineState.marks.length}`;
    if (sig === inlineState.signature && document.getElementById(INLINE_LAYER_ID)) return;
    // 滚动/懒渲染会让绘制日志频繁变化，合并为最多每 400ms 重算一次，避免反复扫描日志与重建标记造成卡顿
    const now = Date.now();
    const wait = 400 - (now - inlineState.lastRun);
    if (wait > 0) {
      if (!inlineState.retryTimer) {
        inlineState.retryTimer = setTimeout(() => {
          inlineState.retryTimer = 0;
          ensureInlineAnnotations();
        }, wait + 30);
      }
      return;
    }
    inlineState.lastRun = now;
    inlineState.loading = true;
    try {
      const marks = await loadHighlights();
      inlineState.loading = false;
      const currentRev = Number(window.__wrDshDrawRev) || 0;
      inlineState.signature = `${getBookId()}|${chapterTitle()}|${currentRev}|${marks.length}`;
      renderInlineMarks(host, marks);
    } catch {
      inlineState.loading = false;
    }
  }

  // ---------- 阅读设置（字号与字体） ----------
  const FONT_SIZE_LEVELS = 7;
  const DEFAULT_FONT_SIZE = 2;
  const DEFAULT_FONT_NAME = '霞鹜文楷';
  const FONT_CUSTOM_KEY = 'wrDshFontCustom';

  function hasCustomTypography() {
    try { return localStorage.getItem(FONT_CUSTOM_KEY) === '1'; } catch { return false; }
  }

  function markCustomTypography() {
    try { localStorage.setItem(FONT_CUSTOM_KEY, '1'); } catch { /* ignore */ }
  }

  function currentFontSizeLevel() {
    const match = /wr_reader_font_size_level_(\d+)/.exec(String(document.body.className || ''));
    const level = match ? Number(match[1]) : 0;
    return Math.min(FONT_SIZE_LEVELS, Math.max(1, level || 2));
  }

  function fontPanelOpen() {
    const panel = document.querySelector(WEREAD_SELECTORS.fontPanel);
    return Boolean(panel && getComputedStyle(panel).display !== 'none');
  }

  async function ensureNativeFontPanelOpen() {
    if (fontPanelOpen()) return;
    const button = document.querySelector(WEREAD_SELECTORS.fontSizeButton);
    if (button) button.click();
    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  async function openNativePanelForMeasure() {
    const root = document.documentElement;
    root.classList.add('wr-dsh-measuring');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const panel = document.querySelector(WEREAD_SELECTORS.fontPanel);
    if (!panel || getComputedStyle(panel).display === 'none') {
      const button = document.querySelector(WEREAD_SELECTORS.fontSizeButton);
      if (button) button.click();
      await new Promise((resolve) => setTimeout(resolve, 160));
    }
  }

  function nativeFontItems() {
    const container = document.querySelector(WEREAD_SELECTORS.fontList) || document.querySelector(WEREAD_SELECTORS.fontListFallback);
    if (!container) return [];
    return [...container.querySelectorAll(WEREAD_SELECTORS.fontItem)];
  }

  function fontItemName(item, index) {
    const style = String(item.getAttribute('style') || '');
    const after = style.split('font-family:')[1] || '';
    const raw = after.split(',')[0].trim().replace(/-min$/, '');
    return raw || (index === 0 ? '系统字体' : `字体 ${index + 1}`);
  }

  function currentFontIndex(items) {
    const found = items.findIndex((item) => item.classList.contains('selected'));
    if (found >= 0) return found;
    const selected = document.querySelector(WEREAD_SELECTORS.fontItemSelected);
    if (selected) {
      const list = [...document.querySelectorAll(WEREAD_SELECTORS.fontListItems)];
      const idx = list.indexOf(selected);
      if (idx >= 0) return idx;
    }
    return 0;
  }

  function fireNativeMouse(element, target) {
    if (!element) return;
    const opts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: target.x,
      clientY: target.y,
      screenX: target.x,
      screenY: target.y,
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    };
    for (const [type, Ctor] of [
      ['pointerdown', PointerEvent],
      ['mousedown', MouseEvent],
      ['pointerup', PointerEvent],
      ['mouseup', MouseEvent],
      ['click', MouseEvent],
    ]) {
      try {
        element.dispatchEvent(new Ctor(type, { ...opts, buttons: /up|click/.test(type) ? 0 : 1 }));
      } catch { /* ignore */ }
    }
  }

  let fontApplyQueue = Promise.resolve();
  function queueFontTask(task) {
    fontApplyQueue = fontApplyQueue.then(task, task);
    return fontApplyQueue;
  }

  // 原生阅读器对字号/字体的应用有约 1.2-1.5 秒延迟，且延迟期间的重复点击会被吞掉，
  // 所以每次调整都要等原生状态真正变化后再继续队列里的下一次点击。
  function waitFor(predicate, timeoutMs) {
    const started = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        let ok = false;
        try { ok = Boolean(predicate()); } catch { ok = false; }
        if (ok) { resolve(true); return; }
        if (Date.now() - started >= timeoutMs) { resolve(false); return; }
        setTimeout(tick, 60);
      };
      tick();
    });
  }

  async function clickSliderTarget(target) {
    const root = document.documentElement;
    let clicked = false;
    try {
      await openNativePanelForMeasure();
      const track = document.querySelector(WEREAD_SELECTORS.sliderTrack);
      const dots = [...document.querySelectorAll(WEREAD_SELECTORS.sliderDot)];
      const dot = dots[target - 1];
      if (dot) {
        const rect = dot.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          if (track) fireNativeMouse(track, point);
          else fireNativeMouse(dot, point);
          clicked = true;
        }
      }
    } finally {
      root.classList.remove('wr-dsh-measuring');
    }
    return clicked;
  }

  async function applyFontSize(level) {
    const target = Math.min(FONT_SIZE_LEVELS, Math.max(1, Number(level) || 1));
    if (currentFontSizeLevel() === target) { syncFontSheetState(); return; }
    let applied = false;
    for (let attempt = 0; attempt < 2 && !applied; attempt += 1) {
      const clicked = await clickSliderTarget(target);
      if (!clicked) break;
      applied = await waitFor(() => currentFontSizeLevel() === target, 3200);
    }
    if (!applied) {
      // 原生滑块内部档位与 body 状态偶发不同步时，先点相邻档再点目标档
      const alternate = target === 1 ? 2 : target - 1;
      if (await clickSliderTarget(alternate)) {
        await waitFor(() => currentFontSizeLevel() === alternate, 2600);
        await clickSliderTarget(target);
        applied = await waitFor(() => currentFontSizeLevel() === target, 3200);
      }
    }
    syncFontSheetState();
    if (!applied && currentFontSizeLevel() !== target) showToast('调整字号失败，请重试', 'err');
  }

  async function applyFontFamily(index) {
    const root = document.documentElement;
    let target = null;
    try {
      await openNativePanelForMeasure();
      const items = nativeFontItems();
      target = items[index] || null;
      if (!target) { showToast('没有找到该字体', 'err'); return; }
      if (!target.classList.contains('selected')) target.click();
    } finally {
      root.classList.remove('wr-dsh-measuring');
    }
    if (target) {
      await waitFor(() => {
        const current = nativeFontItems()[index];
        return Boolean(current && current.classList.contains('selected'));
      }, 3200);
    }
    syncFontSheetState();
    setTimeout(syncFontSheetState, 300);
  }

  function syncFontSheetState() {
    const sheetPanel = document.getElementById(SHEET_ID);
    if (!sheetPanel || sheet.openKind !== 'font') return;
    const level = currentFontSizeLevel();
    sheetPanel.querySelectorAll('.wr-dsh-size-dot').forEach((dot, index) => {
      dot.classList.toggle('on', index + 1 === level);
    });
    const items = nativeFontItems();
    const selected = currentFontIndex(items);
    sheetPanel.querySelectorAll('.wr-dsh-font-item').forEach((button, index) => {
      button.classList.toggle('on', index === selected);
    });
    const currentBg = effectiveBgId();
    sheetPanel.querySelectorAll('.wr-dsh-bg-item').forEach((button) => {
      const active = button.dataset.wrBg === currentBg;
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function openFontSheet() {
    const panel = prepareSheet('阅读样式');
    sheet.openKind = 'font';
    const body = document.createElement('div');
    body.className = 'wr-dsh-sheet-body';
    panel.appendChild(body);

    const sizeSection = document.createElement('div');
    sizeSection.className = 'wr-dsh-font-section';
    sizeSection.appendChild(cardNode('wr-dsh-font-section-title', '字号大小'));
    const sizeRow = document.createElement('div');
    sizeRow.className = 'wr-dsh-size-row';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'wr-dsh-size-btn';
    minus.textContent = 'A −';
    minus.title = '减小字号';
    minus.addEventListener('click', () => { markCustomTypography(); queueFontTask(() => applyFontSize(currentFontSizeLevel() - 1)); });
    const dots = document.createElement('div');
    dots.className = 'wr-dsh-size-dots';
    for (let level = 1; level <= FONT_SIZE_LEVELS; level += 1) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'wr-dsh-size-dot';
      dot.title = `字号 ${level}`;
      dot.setAttribute('aria-label', `字号 ${level}`);
      dot.addEventListener('click', () => { markCustomTypography(); queueFontTask(() => applyFontSize(level)); });
      dots.appendChild(dot);
    }
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'wr-dsh-size-btn';
    plus.textContent = 'A +';
    plus.title = '增大字号';
    plus.addEventListener('click', () => { markCustomTypography(); queueFontTask(() => applyFontSize(currentFontSizeLevel() + 1)); });
    sizeRow.appendChild(minus);
    sizeRow.appendChild(dots);
    sizeRow.appendChild(plus);
    sizeSection.appendChild(sizeRow);
    body.appendChild(sizeSection);

    const fontSection = document.createElement('div');
    fontSection.className = 'wr-dsh-font-section';
    fontSection.appendChild(cardNode('wr-dsh-font-section-title', '字体'));
    const grid = document.createElement('div');
    grid.className = 'wr-dsh-font-grid';
    const items = nativeFontItems();
    items.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'wr-dsh-font-item';
      button.textContent = fontItemName(item, index);
      button.title = `使用${fontItemName(item, index)}`;
      button.addEventListener('click', () => { markCustomTypography(); queueFontTask(() => applyFontFamily(index)); });
      grid.appendChild(button);
    });
    if (!items.length) grid.appendChild(cardNode('wr-dsh-empty', '未加载到可用字体'));
    fontSection.appendChild(grid);
    body.appendChild(fontSection);

    const bgSection = document.createElement('div');
    bgSection.className = 'wr-dsh-font-section';
    bgSection.appendChild(cardNode('wr-dsh-font-section-title', '背景颜色'));
    const bgGrid = document.createElement('div');
    bgGrid.className = 'wr-dsh-bg-grid';
    bgGrid.setAttribute('role', 'group');
    bgGrid.setAttribute('aria-label', '背景颜色');
    const currentBg = effectiveBgId();
    Object.keys(BG_OPTIONS).forEach((id) => {
      const option = BG_OPTIONS[id];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `wr-dsh-bg-item${id === currentBg ? ' on' : ''}`;
      button.dataset.wrBg = id;
      button.setAttribute('aria-pressed', id === currentBg ? 'true' : 'false');
      button.title = `背景颜色：${option.label}`;
      const swatch = document.createElement('span');
      swatch.className = 'wr-dsh-bg-swatch';
      swatch.style.background = option.color;
      swatch.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'wr-dsh-bg-label';
      label.textContent = option.label;
      button.appendChild(swatch);
      button.appendChild(label);
      button.addEventListener('click', () => {
        window.__wrDshSetBackground(id);
        syncFontSheetState();
      });
      bgGrid.appendChild(button);
    });
    bgSection.appendChild(bgGrid);
    body.insertBefore(bgSection, fontSection);

    setTimeout(syncFontSheetState, 0);
    setTimeout(syncFontSheetState, 250);
  }

  let defaultTypographyStarted = false;
  // 首次使用默认：霞鹜文楷 + 第 2 档字号；用户在“字体”面板手动改过后不再覆盖。
  async function ensureDefaultTypography() {
    if (defaultTypographyStarted || hasCustomTypography()) return;
    defaultTypographyStarted = true;
    const ready = await waitFor(() => readingActive() && nativeFontItems().length > 0, 7000);
    if (!ready) { defaultTypographyStarted = false; return; }
    await queueFontTask(async () => {
      if (hasCustomTypography()) return;
      if (currentFontSizeLevel() !== DEFAULT_FONT_SIZE) await applyFontSize(DEFAULT_FONT_SIZE);
      const items = nativeFontItems();
      const index = items.findIndex((item, i) => fontItemName(item, i).includes(DEFAULT_FONT_NAME));
      if (index >= 0) {
        const current = nativeFontItems()[index];
        if (current && !current.classList.contains('selected')) await applyFontFamily(index);
      }
    });
  }

  // ---------- 章节切换与滚动衔接 ----------
  let navLocked = false;
  let navLockTimer = 0;
  let navCooldownUntil = 0;
  let lastKnownHref = '';
  let lastScrollAt = 0;
  let lastWheelAt = 0;
  let edgeWheel = { dir: '', at: 0, accum: 0, events: 0, armed: false };
  let userScrolledSinceNav = true;
  // 滚动到边缘后先停顿，再连续滚轮达到阈值才翻章，避免正常滚到底部时误切换。
  const EDGE_WHEEL_SETTLE_MS = 650;
  const EDGE_WHEEL_GAP_MS = 420;
  const EDGE_WHEEL_EVENTS = 3;
  const EDGE_WHEEL_DELTA = 180;

  function resetEdgeWheel() {
    edgeWheel = { dir: '', at: 0, accum: 0, events: 0, armed: false };
  }

  // 章节切换完成后统一回到新章开头并进入冷却期，避免：
  // 1) 切到上一章后停在顶部，残余上滚事件立刻继续加载更上一章；
  // 2) 切到下一章后滚到底部的状态被继承，立刻再触发下一章。
  function syncChapterOnHref() {
    if (lastKnownHref === location.href) return false;
    lastKnownHref = location.href;
    try { closeSelectionAsk(); } catch { /* ignore */ }
    refreshLocation(true);
    lastScrollAt = 0;
    lastWheelAt = 0;
    resetEdgeWheel();
    userScrolledSinceNav = false;
    navCooldownUntil = Date.now() + 1600;
    navLocked = false;
    clearTimeout(navLockTimer);
    try { window.scrollTo(0, 0); } catch { /* ignore */ }
    finishChapterEnter();
    return true;
  }

  function requestChapterNav(direction, mode) {
    const now = Date.now();
    if (navLocked || now < navCooldownUntil) return false;
    if (!readingActive()) return false;
    navLocked = true;
    navCooldownUntil = now + 900;
    clearTimeout(navLockTimer);
    navLockTimer = setTimeout(() => { navLocked = false; }, 5000);
    resetEdgeWheel();
    window.__wereadNavQueue.push({ dir: direction, mode: mode || 'chapter' });
    beginChapterLeave();
    return true;
  }

  // 原生左右按钮默认隐藏；若页面仍有它们（旧样式），同样拦截成章节级切换。
  function bindArrowButtons() {
    for (const [direction, selector] of [['prev', WEREAD_SELECTORS.nativePrev], ['next', WEREAD_SELECTORS.nativeNext]]) {
      const button = document.querySelector(selector);
      if (!button || button.dataset.wrDshNav === direction) continue;
      button.dataset.wrDshNav = direction;
      button.addEventListener('click', (event) => {
        if (Date.now() - (Number(window.__wrDshNativeNav) || 0) < 800) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        requestChapterNav(direction, 'chapter');
      }, true);
    }
  }

  function handleReaderScroll() {
    updateScrollProgress();
    flashScrollProgress();
    updateCustomScrollbar();
    showCustomScrollbar();
    if (!readingActive()) return;
    syncChapterOnHref();
    if (window.scrollY > 8) userScrolledSinceNav = true;
    lastScrollAt = Date.now();
  }

  function handleReaderWheel(event) {
    if (!readingActive()) return;
    syncChapterOnHref();
    if (event.ctrlKey || event.metaKey || sheet.openKind
      || document.getElementById(SEL_ASK_ID)?.classList.contains('open')) {
      resetEdgeWheel();
      lastWheelAt = Date.now();
      return;
    }
    const now = Date.now();
    const previousWheelAt = lastWheelAt;
    lastWheelAt = now;
    if (now < navCooldownUntil) {
      resetEdgeWheel();
      return;
    }
    if (event.deltaY > 0) userScrolledSinceNav = true;
    const doc = document.documentElement;
    const atTop = window.scrollY <= 1;
    const atBottom = window.scrollY + window.innerHeight >= doc.scrollHeight - 2;
    const direction = event.deltaY < 0 ? 'prev' : event.deltaY > 0 ? 'next' : '';
    const atEdge = (direction === 'prev' && atTop) || (direction === 'next' && atBottom);
    if (!atEdge) {
      resetEdgeWheel();
      return;
    }
    // 到达边缘后必须停顿一段时间；连续滚到边缘仍按普通滚动处理。
    if (!edgeWheel.armed) {
      const idleSince = Math.max(previousWheelAt, lastScrollAt);
      if (now - idleSince < EDGE_WHEEL_SETTLE_MS) return;
      edgeWheel.armed = true;
    } else if (edgeWheel.dir !== direction || now - edgeWheel.at > EDGE_WHEEL_GAP_MS) {
      resetEdgeWheel();
      return;
    }
    edgeWheel.dir = direction;
    edgeWheel.at = now;
    edgeWheel.accum += event.deltaY;
    edgeWheel.events += 1;
    if (edgeWheel.events < EDGE_WHEEL_EVENTS || Math.abs(edgeWheel.accum) < EDGE_WHEEL_DELTA) return;
    const allowed = direction !== 'prev' || userScrolledSinceNav;
    resetEdgeWheel();
    if (allowed) requestChapterNav(direction, 'edge');
  }

  const ASK_QUICK_SCOPES = [
    {
      id: 'chapter',
      label: '本章',
      actions: [
        ['本章速览', '请为当前章节生成速览：概括本章主要内容、关键情节、人物关系与阅读提示，尽量不要剧透后续章节。'],
        ['人物介绍', '请介绍当前章节中出现的主要人物：列出身份、性格特点、在本章中的作用与主要关系。'],
        ['主题解读', '请解读当前章节体现的核心主题与主旨，并结合本章内容说明。'],
        ['写作赏析', '请分析当前章节的写作手法与语言风格，并结合本章具体内容举例。'],
        ['金句摘录', '请从当前章节中挑选值得摘抄的句子，并说明推荐理由。'],
        ['难句解读', '请解释当前章节中较难理解的段落或概念，用通俗的话说明。'],
      ],
    },
    {
      id: 'book',
      label: '全书',
      actions: [
        ['全书导览', '请为这本书生成全书导览：概括全书主题、结构脉络、关键内容与阅读建议，尽量不要剧透后续关键情节。'],
        ['人物介绍', '请介绍这本书中的主要人物：列出核心人物及其身份、性格特点与主要关系。'],
        ['主题解读', '请概括这本书的核心主题与主旨，并结合关键情节说明。'],
        ['写作赏析', '请分析这本书的写作手法与语言风格，并举出具体例子。'],
        ['背景资料', '请介绍这本书的创作背景、作者背景与时代背景，以及它们对理解本书的作用。'],
        ['金句摘录', '请从这本书中挑选值得摘抄的句子，并说明推荐理由。'],
      ],
    },
  ];

  // 底栏“AI问书”：输入问题发起查询，并按“本章 / 全书”提供快捷提问。
  function openAskSheet() {
    const panel = prepareSheet('AI问书');
    sheet.openKind = 'ask';
    const body = document.createElement('div');
    body.className = 'wr-dsh-sheet-body';

    const contextText = `《${bookTitle()}》${bookAuthor() ? ' · ' + bookAuthor() : ''}${chapterTitle() ? ' · ' + chapterTitle() : ''}`;
    body.appendChild(cardNode('wr-dsh-ask-context', contextText));

    const row = document.createElement('div');
    row.className = 'wr-dsh-ask-row';
    const input = document.createElement('textarea');
    input.className = 'wr-dsh-ask-input';
    input.rows = 2;
    input.placeholder = '输入你想问这本书的问题…（Enter 发送，Shift+Enter 换行）';
    input.setAttribute('aria-label', '输入问题');
    const sendButton = document.createElement('button');
    sendButton.type = 'button';
    sendButton.className = 'wr-dsh-primary-btn';
    sendButton.textContent = '提问';
    const submit = () => {
      const question = String(input.value || '').trim();
      if (!question) {
        showToast('请先输入问题', 'err');
        try { input.focus(); } catch { /* ignore */ }
        return;
      }
      enqueueAsk('', question);
      closeSheet();
    };
    sendButton.addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    });
    row.appendChild(input);
    row.appendChild(sendButton);
    body.appendChild(row);

    const quickHead = document.createElement('div');
    quickHead.className = 'wr-dsh-ask-quick-head';
    quickHead.appendChild(cardNode('wr-dsh-ask-quick-title', '快捷提问'));
    const scopeTabs = document.createElement('div');
    scopeTabs.className = 'wr-dsh-ask-tabs';
    scopeTabs.setAttribute('role', 'tablist');
    scopeTabs.setAttribute('aria-label', '快捷提问范围');
    const quickGrid = document.createElement('div');
    quickGrid.className = 'wr-dsh-ask-quick';
    let activeScope = ASK_QUICK_SCOPES[0].id;
    const tabButtons = [];
    const renderActions = (scopeId) => {
      activeScope = scopeId;
      for (const tab of tabButtons) {
        const selected = tab.dataset.scope === activeScope;
        tab.classList.toggle('on', selected);
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      quickGrid.innerHTML = '';
      const scope = ASK_QUICK_SCOPES.find((item) => item.id === activeScope) || ASK_QUICK_SCOPES[0];
      for (const [label, prompt] of scope.actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wr-dsh-quick-btn';
        button.textContent = label;
        button.title = `${scope.label}快捷提问：${label}`;
        button.setAttribute('aria-label', `${scope.label}快捷提问：${label}`);
        button.addEventListener('click', () => {
          enqueueAsk('', prompt);
          closeSheet();
        });
        quickGrid.appendChild(button);
      }
    };
    for (const scope of ASK_QUICK_SCOPES) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'wr-dsh-ask-tab';
      tab.dataset.scope = scope.id;
      tab.setAttribute('role', 'tab');
      tab.textContent = scope.label;
      tab.setAttribute('aria-label', `${scope.label}快捷提问`);
      tab.setAttribute('aria-selected', scope.id === activeScope ? 'true' : 'false');
      tab.addEventListener('click', () => renderActions(scope.id));
      tabButtons.push(tab);
      scopeTabs.appendChild(tab);
    }
    renderActions(activeScope);
    quickHead.appendChild(scopeTabs);
    body.appendChild(quickHead);
    body.appendChild(quickGrid);
    panel.appendChild(body);
    setTimeout(() => { try { input.focus(); } catch { /* ignore */ } }, 30);
  }

  // ---------- 选区工具条：AI问书 → 问 DSH ----------
  function replaceAskButtons() {
    const container = document.querySelector(WEREAD_SELECTORS.toolbarContainer);
    if (!container) return;
    for (const item of container.querySelectorAll(WEREAD_SELECTORS.toolbarItem)) {
      if (item.dataset && item.dataset.wrDsh === '1') continue;
      const textEl = item.querySelector(WEREAD_SELECTORS.toolbarItemText);
      const label = textEl ? String(textEl.textContent || '') : String(item.textContent || '');
      if (!/AI\s*问书/.test(label) && !item.classList.contains('query')) continue;
      const clone = item.cloneNode(true);
      clone.dataset.wrDsh = '1';
      clone.classList.add('wr-dsh-ask-item');
      const cloneText = clone.querySelector(WEREAD_SELECTORS.toolbarItemText);
      if (cloneText) cloneText.textContent = '问 DSH';
      clone.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        askFromToolbar();
      }, true);
      item.parentNode.replaceChild(clone, item);
    }
  }

  // ---------- 底部操作栏（纯文字，无图标） ----------
  function barButton(action, label, danger) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.wrDshAction = action;
    if (danger) button.classList.add('wr-dsh-danger');
    const text = document.createElement('span');
    text.className = 'wr-dsh-label';
    text.textContent = label;
    button.appendChild(text);
    return button;
  }

  // 底栏事件：优先用 pointerdown/pointerup 组合完成激活（不依赖 click 落在同一节点上）。
  // 站长页面经常重渲染/插入节点，如果按钮在按下与抬起之间被移动，浏览器会把 click 派发到
  // 共同祖先（底栏）而不是按钮本身，旧的 click 委托就会找不到 action，表现成“偶尔点不动”。
  // click 仍保留，用于键盘 Enter/Space 与脚本触发。
  function ensureBarDelegation() {
    if (window.__wrDshBarDelegated) return;
    window.__wrDshBarDelegated = true;
    let pressed = null;
    let pointerHandled = null;
    const resolveAction = (event) => {
      const bar = document.getElementById(BAR_ID);
      if (!bar) return '';
      const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
      if (path && path.length) {
        for (const node of path) {
          if (!node || node === bar) break;
          if (node.dataset && node.dataset.wrDshAction) return String(node.dataset.wrDshAction || '');
        }
      }
      const target = event.target;
      const el = target && target.closest ? target.closest('[data-wr-dsh-action]') : null;
      if (!el || !bar.contains(el)) return '';
      return String(el.dataset.wrDshAction || '');
    };
    const runAction = (action) => {
      if (!action) return;
      safeRun(`barAction:${action}`, () => handleBarAction(action));
    };
    // 页面右侧滚动条属于正文滚动区域，不是“点击阅读区”，不应收起弹层。
    const isScrollbarPointer = (event) => {
      try {
        const doc = document.documentElement;
        const x = Number(event.clientX) || 0;
        const y = Number(event.clientY) || 0;
        if (!doc || y > window.innerHeight - 40) return false;
        const clientW = Number(doc.clientWidth) || 0;
        const innerW = Number(window.innerWidth) || 0;
        if (clientW > 0 && x >= clientW) return true;
        if (innerW > 0 && x >= innerW - 14 && (event.target === doc || event.target === document.body)) return true;
      } catch { /* ignore */ }
      return false;
    };
    // 全部挂在 window 捕获阶段：比站长页面的 document / React 根节点监听更早，
    // 即使底栏内部节点被移动、或被页面在冒泡前拦截，也先由这里接住动作。
    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      // 弹层打开时：点击弹层与底栏动作按钮之外的任何地方（正文、遮罩、目录等）都收起。
      // 底栏动作按钮交给后面统一的 handleBarAction 处理（同按钮收起、其他按钮切换）。
      if (sheet.openKind) {
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
        const insideSheet = path.some((node) => node && node.id === SHEET_ID);
        if (!insideSheet && !isScrollbarPointer(event)) {
          const barNode = path.find((node) => node && node.id === BAR_ID);
          const actionNode = path.find((node) => node && node.dataset && node.dataset.wrDshAction);
          if (!barNode || !actionNode) closeSheet();
        }
      }
      const action = resolveAction(event);
      pressed = action
        ? { action, x: Number(event.clientX) || 0, y: Number(event.clientY) || 0, id: event.pointerId, at: Date.now() }
        : null;
    }, true);
    window.addEventListener('pointerup', (event) => {
      if (!pressed || pressed.id !== event.pointerId) return;
      const dx = Math.abs((Number(event.clientX) || 0) - pressed.x);
      const dy = Math.abs((Number(event.clientY) || 0) - pressed.y);
      const fresh = Date.now() - pressed.at < 1500;
      const action = pressed.action;
      pressed = null;
      if (!fresh || dx > 16 || dy > 16) return;
      // 在当前事件流里直接执行，避免该节点之后又被站长脚本移走导致 click 丢失。
      pointerHandled = { action, at: Date.now() };
      event.preventDefault();
      event.stopPropagation();
      runAction(action);
    }, true);
    window.addEventListener('pointercancel', () => { pressed = null; }, true);
    window.addEventListener('click', (event) => {
      const clickAction = resolveAction(event);
      // pointerup 已经处理过这次激活：吞掉由它派生的同一次 click，避免重复触发。
      // 若 700ms 内是另一个按钮的独立 click（例如脚本/键盘触发），照常执行。
      if (pointerHandled && Date.now() - pointerHandled.at < 700) {
        const derived = !clickAction || clickAction === pointerHandled.action;
        if (derived) {
          pointerHandled = null;
          pressed = null;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      pointerHandled = null;
      const action = clickAction || (pressed ? pressed.action : '');
      if (!action) return;
      pressed = null;
      event.preventDefault();
      event.stopPropagation();
      runAction(action);
    }, true);
  }

  function ensureBottomBar() {
    if (!readingActive()) return;
    const bar = ensureElement(BAR_ID, 'div');
    ensureBarDelegation();
    let catalogButton = document.querySelector(WEREAD_SELECTORS.catalogButton);
    if (catalogButton && catalogButton.parentElement !== bar) {
      bar.insertBefore(catalogButton, bar.firstChild || null);
    }
    const catalogs = [...bar.querySelectorAll(WEREAD_SELECTORS.catalogButton)];
    for (let i = 1; i < catalogs.length; i += 1) {
      try { catalogs[i].remove(); } catch { /* ignore */ }
    }
    for (const legacy of ['listen', 'close', 'prev', 'next']) {
      const old = bar.querySelector(`[data-wr-dsh-action="${legacy}"]`);
      if (old) old.remove();
    }
    const order = ['search', 'guide', 'font', 'notes'];
    const firstExtra = [...bar.children].find((el) => el.dataset && el.dataset.wrDshAction);
    const refNode = firstExtra || null;
    const ensureButton = (action, label) => {
      let button = bar.querySelector(`[data-wr-dsh-action="${action}"]`);
      if (button) {
        const labelEl = button.querySelector('.wr-dsh-label');
        if (labelEl && labelEl.textContent === label) return;
        try { button.remove(); } catch { /* ignore */ }
      }
      button = barButton(action, label, false);
      bar.insertBefore(button, refNode);
    };
    ensureButton('search', '查询');
    ensureButton('guide', 'AI问书');
    ensureButton('font', '样式');
    // 按固定顺序排列我们自己的按钮（目录按钮保持最前）。
    // 只有顺序真的不对时才移动节点：每次轮询都 appendChild 会造成 DOM 抖动，
    // 按钮若在 mousedown 与 mouseup 之间被移动，click 就会落到父节点上而丢失。
    const ordered = order
      .map((action) => bar.querySelector(`[data-wr-dsh-action="${action}"]`))
      .filter(Boolean);
    const current = [...bar.children].filter((el) => el.dataset && el.dataset.wrDshAction);
    const sameOrder = ordered.length === current.length && ordered.every((el, index) => current[index] === el);
    if (!sameOrder) {
      const fragment = document.createDocumentFragment();
      for (const button of ordered) fragment.appendChild(button);
      bar.appendChild(fragment);
    }
  }

  // ---------- 选中/复制快照钩子 ----------
  if (!window.__wereadDshHooks) {
    window.__wereadDshHooks = true;
    document.addEventListener('selectionchange', () => {
      try { rememberSelection(window.getSelection()); } catch { /* ignore */ }
    }, true);
    document.addEventListener('copy', () => {
      try { rememberSelection(window.getSelection()); } catch { /* ignore */ }
    }, true);
    window.addEventListener('scroll', handleReaderScroll, { passive: true });
    window.addEventListener('wheel', handleReaderWheel, { passive: true });
    window.addEventListener('resize', () => {
      updateReadingGutter();
      updateScrollProgress();
      updateCustomScrollbar();
    }, { passive: true });
    window.addEventListener('touchmove', () => { userScrolledSinceNav = true; }, { passive: true });
    window.addEventListener('keydown', (event) => {
      if (/^(PageDown|ArrowDown| |Spacebar)$/.test(String(event.key || ''))) userScrolledSinceNav = true;
    }, true);
    try {
      const proto = DataTransfer.prototype;
      const original = proto.setData;
      proto.setData = function setData(type, value) {
        try {
          if ((type === 'text/plain' || type === 'text' || type === '') && String(value || '').trim().length >= 2) {
            rememberSelection(value);
          }
        } catch { /* ignore */ }
        return original.apply(this, arguments);
      };
    } catch { /* ignore */ }
  }

  if (!window.__wereadDshObserver) {
    window.__wereadDshObserver = new MutationObserver(() => {
      if (window.__wrDshTick) return;
      window.__wrDshTick = setTimeout(() => {
        window.__wrDshTick = 0;
        safeRun('mutation:readingMode', ensureReadingMode);
        safeRun('mutation:askButtons', replaceAskButtons);
        safeRun('mutation:bottomBar', ensureBottomBar);
        safeRun('mutation:arrowButtons', bindArrowButtons);
        safeRun('mutation:overlay', ensureReaderOverlay);
        safeRun('mutation:notesToggle', ensureFriendNotesToggle);
      }, 80);
    });
    try {
      window.__wereadDshObserver.observe(document.documentElement, { childList: true, subtree: true });
    } catch { /* ignore */ }
    window.__wereadDshInterval = setInterval(() => {
      safeRun('interval:syncHref', syncChapterOnHref);
      safeRun('interval:readingMode', ensureReadingMode);
      safeRun('interval:askButtons', replaceAskButtons);
      safeRun('interval:bottomBar', ensureBottomBar);
      safeRun('interval:arrowButtons', bindArrowButtons);
      safeRun('interval:inlineAnnotations', ensureInlineAnnotations);
      safeRun('interval:overlay', ensureReaderOverlay);
      safeRun('interval:gutter', updateReadingGutter);
      safeRun('interval:progress', updateScrollProgress);
      safeRun('interval:notesToggle', ensureFriendNotesToggle);
      safeRun('interval:location', () => refreshLocation(false));
    }, 900);
  }

  for (const [name, fn] of [
    ['style', ensureStyle],
    ['readingMode', ensureReadingMode],
    ['hrefWatcher', installHrefWatcher],
    ['askButtons', replaceAskButtons],
    ['bottomBar', ensureBottomBar],
    ['arrowButtons', bindArrowButtons],
    ['inlineAnnotations', ensureInlineAnnotations],
    ['overlay', ensureReaderOverlay],
    ['gutter', updateReadingGutter],
    ['progress', updateScrollProgress],
    ['notesToggle', ensureFriendNotesToggle],
  ]) safeRun(`init:${name}`, fn);
  detectCapabilities();
  lastKnownHref = location.href;
  safeRun('initialLocation', () => refreshLocation(true));
  window.__wrDshDrain = function () {
    return JSON.stringify({
      asks: Array.isArray(window.__wereadAskQueue) ? window.__wereadAskQueue.splice(0, 5) : [],
      close: window.__wereadCloseRequested === true,
      navs: Array.isArray(window.__wereadNavQueue) ? window.__wereadNavQueue.splice(0, 3) : [],
      location: window.__wrDshLocation || null,
      hidden: document.visibilityState === 'hidden',
    });
  };
  window.__wrDshBooted = true;
  setTimeout(() => { safeRun('defaultTypography', ensureDefaultTypography); }, 400);
}

export const READER_EARLY_HOOK_SOURCE = `(${pageEarlyHook.toString()})();`;

export const READER_BOOTSTRAP_SOURCE = `(${pageBootstrap.toString()})();`;

export const READER_POLL_EXPRESSION = `(function () {
  if (window.__wrDshUnsupported) {
    return JSON.stringify({ asks: [], close: false, navs: [], location: null, hidden: document.visibilityState === 'hidden', unsupported: true });
  }
  if (typeof window.__wrDshDrain === 'function') {
    try { return window.__wrDshDrain(); } catch (error) {}
  }
  return '';
})()`;

export const READER_DRAIN_EXPRESSION = `(function () {
  if (!window.__wrDshBooted) {
    try { ${READER_BOOTSTRAP_SOURCE} } catch (error) {}
  }
  if (window.__wrDshUnsupported) {
    return JSON.stringify({ asks: [], close: false, navs: [], location: null, hidden: document.visibilityState === 'hidden', unsupported: true });
  }
  var asks = Array.isArray(window.__wereadAskQueue) ? window.__wereadAskQueue.splice(0, 5) : [];
  var close = window.__wereadCloseRequested === true;
  var navs = Array.isArray(window.__wereadNavQueue) ? window.__wereadNavQueue.splice(0, 3) : [];
  return JSON.stringify({ asks: asks, close: close, navs: navs, location: window.__wrDshLocation || null, hidden: document.visibilityState === 'hidden' });
})()`;
