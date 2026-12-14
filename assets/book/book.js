/**
 * Mushaf book: controller. Builds the 3D book, turns pages, and wires the toolbar, contents drawer,
 * translation drawer and verse menu to the host app (index.html) through window.QuranHost.
 *
 * Direction follows a printed mushaf (bound on the right): the next page is on the left.
 * Spread = right page (odd number) + left page (even number).
 */
(function () {
  const Data = window.MushafBookData;
  const Render = window.MushafBookRender;
  const PAGE_COUNT = Data.PAGE_COUNT;
  const STORAGE_PAGE = 'quran_book_page';
  const FLIP_MS = 720;

  const S = {
    host: null,
    root: null,
    els: {},
    layout: 'spread',
    page: 1, // spread: right-hand (odd) page; single: the page shown
    busy: false,
    queued: null,
    renderSeq: 0,
    selectedKey: null,
    playing: { key: null, paused: true },
    pageKeys: new Map(), // page -> [verse keys] for pages on screen
    drawer: null,
    contentsTab: 'surah',
    pointer: null,
    followAudio: true,
    started: false,
    lastFocus: null,
  };

  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Reading options -> Page turning. 'fold' (default) animates the paper; 'simple' swaps pages at once. */
  const TURN_STORAGE = 'quran_book_turn';
  const simpleTurns = () => {
    try {
      return localStorage.getItem(TURN_STORAGE) === 'simple';
    } catch {
      return false;
    }
  };

  function h(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of [].concat(children)) if (c) node.append(c);
    return node;
  }

  function icon(name, fill) {
    return h('i', { class: `${fill ? 'ph-fill' : 'ph'} ph-${name}`, 'aria-hidden': 'true' });
  }

  function btn(label, iconName, onclick, extra = {}) {
    const b = h('button', { type: 'button', class: `mb-btn ${extra.class || ''}`, 'aria-label': label, title: label, onclick }, [
      icon(iconName, extra.fill),
    ]);
    if (extra.text) b.append(h('span', { text: extra.text }));
    if (extra.pressed !== undefined) b.setAttribute('aria-pressed', String(extra.pressed));
    return b;
  }

  // ---------- page arithmetic ----------
  function spreadStart(p) {
    const n = Data.clampPage(p);
    return n % 2 === 1 ? n : n - 1;
  }
  function normalize(p) {
    return S.layout === 'spread' ? spreadStart(p) : Data.clampPage(p);
  }
  function visiblePages(p = S.page) {
    if (S.layout === 'single') return [p];
    return [p, p + 1].filter((x) => x <= PAGE_COUNT);
  }
  function step() {
    return S.layout === 'spread' ? 2 : 1;
  }

  // ---------- DOM ----------
  function buildDom() {
    const root = h('div', { id: 'mushafBook', class: 'mb-root', 'data-layout': 'spread' });
    const stage = h('div', { class: 'mb-stage' });
    const book = h('div', { class: 'mb-book' });
    const cover = h('div', { class: 'mb-cover', 'aria-hidden': 'true' });
    const pages = h('div', {
      class: 'mb-pages',
      role: 'region',
      'aria-roledescription': 'book',
      'aria-label': 'Quran mushaf. Use the left and right arrow keys to turn pages.',
      tabindex: '0',
    });
    const slotRight = h('div', { class: 'mb-slot mb-slot--right' }, [h('div', { class: 'mb-edge', 'aria-hidden': 'true' })]);
    const slotLeft = h('div', { class: 'mb-slot mb-slot--left' }, [h('div', { class: 'mb-edge', 'aria-hidden': 'true' })]);
    const gutter = h('div', { class: 'mb-gutter', 'aria-hidden': 'true' });
    const bottom = h('div', { class: 'mb-block-bottom', 'aria-hidden': 'true' });
    const live = h('div', { class: 'mb-sr', 'aria-live': 'polite' });
    pages.append(slotRight, slotLeft, gutter);
    book.append(cover, bottom, pages);
    stage.append(book);

    const toolbar = buildToolbar();
    const menu = buildVerseMenu();
    const overflow = buildOverflow();
    const scrim = h('div', { class: 'mb-scrim', onclick: () => closeDrawer() });
    const contents = buildContentsDrawer();
    const translation = buildTranslationDrawer();
    root.append(toolbar, stage, menu, overflow, scrim, contents, translation, live);

    Object.assign(S.els, { root, stage, book, pages, slotRight, slotLeft, live, scrim, contents, translation, menu, overflow, toolbar });
    S.root = root;
    document.body.append(root);
  }

  function buildToolbar() {
    const e = S.els;
    e.btnContents = btn('Contents: surahs, juz, pages', 'list', () => openDrawer('contents', 'surah'));
    e.btnSearch = btn('Search the Quran', 'magnifying-glass', () => openDrawer('contents', 'search'), { class: 'mb-hide-sm' });
    e.btnNext = btn('Next page', 'caret-left', () => turn(1));
    e.btnPrev = btn('Previous page', 'caret-right', () => turn(-1));
    e.title = h('button', { type: 'button', class: 'mb-btn mb-title', 'aria-label': 'Go to surah, juz or page', onclick: () => openDrawer('contents', 'goto') }, [
      (e.titleMain = h('span', { class: 'mb-title-main', text: 'Al-Quran' })),
      (e.titleSub = h('span', { class: 'mb-title-sub', text: '' })),
    ]);
    e.btnPlay = btn('Play recitation from this page', 'play', () => togglePlay());
    e.btnBookmark = btn('Bookmark this verse', 'bookmark-simple', () => bookmarkCurrent(), { class: 'mb-hide-sm' });
    e.btnBookmarks = btn('Bookmarks', 'bookmarks', () => S.host.openBookmarks(), { class: 'mb-hide-sm' });
    e.bookmarkDot = h('span', { class: 'mb-dot', hidden: true });
    e.btnBookmarks.append(e.bookmarkDot);
    e.btnTranslation = btn('Translation', 'translate', () => toggleDrawer('translation'), { pressed: false });
    e.btnNight = btn('Night reading', 'moon', () => {
      S.host.toggleNight();
      syncNightButton();
    }, { class: 'mb-hide-sm' });
    e.btnSettings = btn('Reading settings', 'sliders-horizontal', () => S.host.openSettings(), { class: 'mb-hide-sm' });
    e.btnMore = btn('More', 'dots-three-vertical', () => S.host.openMore(), { class: 'mb-hide-sm' });
    e.btnOverflow = btn('More options', 'dots-three-vertical', (ev) => toggleOverflow(ev.currentTarget), { class: 'mb-show-sm' });
    const sep = () => h('span', { class: 'mb-tb-sep mb-hide-sm', 'aria-hidden': 'true' });
    const inner = h('div', { class: 'mb-toolbar-inner' }, [
      e.btnContents,
      e.btnSearch,
      sep(),
      e.btnNext,
      e.title,
      e.btnPrev,
      sep(),
      e.btnPlay,
      e.btnBookmark,
      e.btnBookmarks,
      e.btnTranslation,
      e.btnNight,
      e.btnSettings,
      e.btnMore,
      e.btnOverflow,
    ]);
    return h('nav', { class: 'mb-toolbar', 'aria-label': 'Mushaf toolbar' }, [inner]);
  }

  function buildVerseMenu() {
    const e = S.els;
    e.menuKey = h('div', { class: 'mb-verse-menu-key' });
    e.menuPlay = btn('Play from this verse', 'play', () => menuAction('play'), { text: 'Play' });
    e.menuTafsir = btn('Tafsir', 'book-open-text', () => menuAction('tafsir'), { text: 'Tafsir' });
    e.menuTranslation = btn('Translation', 'translate', () => menuAction('translation'), { text: 'Meaning' });
    e.menuBookmark = btn('Bookmark', 'bookmark-simple', () => menuAction('bookmark'), { text: 'Save' });
    e.menuCopy = btn('Copy verse', 'copy', () => menuAction('copy'), { text: 'Copy' });
    e.menuShare = btn('Copy link to verse', 'link', () => menuAction('link'), { text: 'Link' });
    return h('div', { class: 'mb-verse-menu', role: 'menu', hidden: true, 'aria-label': 'Verse actions' }, [
      e.menuKey,
      e.menuPlay,
      e.menuTafsir,
      e.menuTranslation,
      e.menuBookmark,
      e.menuCopy,
      e.menuShare,
    ]);
  }

  /** Phone toolbar overflow: the actions that do not fit on a narrow toolbar. */
  function buildOverflow() {
    const e = S.els;
    const item = (label, iconName, fn) =>
      btn(label, iconName, () => {
        hideOverflow();
        fn();
      }, { text: label });
    e.ofBookmark = item('Bookmark verse', 'bookmark-simple', () => bookmarkCurrent());
    e.ofNight = item('Night reading', 'moon', () => {
      S.host.toggleNight();
      syncNightButton();
    });
    return h('div', { class: 'mb-verse-menu mb-overflow', role: 'menu', hidden: true, 'aria-label': 'More options' }, [
      item('Search', 'magnifying-glass', () => openDrawer('contents', 'search')),
      item('Bookmarks', 'bookmarks', () => S.host.openBookmarks()),
      e.ofBookmark,
      e.ofNight,
      item('Settings', 'sliders-horizontal', () => S.host.openSettings()),
      item('Menu', 'list-dashes', () => S.host.openMore()),
    ]);
  }

  function toggleOverflow(anchor) {
    const menu = S.els.overflow;
    if (!menu.hidden) {
      hideOverflow();
      return;
    }
    hideMenu();
    syncToolbar();
    menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    const below = r.bottom + 8 + menu.offsetHeight < window.innerHeight;
    menu.style.top = `${below ? r.bottom + 8 : r.top - menu.offsetHeight - 8}px`;
    menu.style.left = `${Math.max(8, window.innerWidth - menu.offsetWidth - 8)}px`;
    menu.querySelector('.mb-btn')?.focus({ preventScroll: true });
  }

  function hideOverflow() {
    if (S.els.overflow) S.els.overflow.hidden = true;
  }

  function drawerHead(title, onClose) {
    return h('div', { class: 'mb-drawer-head' }, [h('h2', { text: title }), btn('Close', 'x', onClose)]);
  }

  function buildContentsDrawer() {
    const e = S.els;
    const tabs = [
      ['surah', 'Surahs'],
      ['juz', 'Juz'],
      ['goto', 'Go to'],
      ['search', 'Search'],
    ];
    e.tabs = {};
    const tabBar = h('div', { class: 'mb-tabs', role: 'tablist' });
    for (const [id, label] of tabs) {
      e.tabs[id] = h('button', {
        type: 'button',
        class: 'mb-tab',
        role: 'tab',
        'aria-selected': 'false',
        text: label,
        onclick: () => showContentsTab(id),
      });
      tabBar.append(e.tabs[id]);
    }
    e.contentsBody = h('div', { class: 'mb-drawer-body', role: 'tabpanel' });
    return h('aside', { class: 'mb-drawer', 'aria-label': 'Contents', 'aria-hidden': 'true', inert: true }, [
      drawerHead('Contents', () => closeDrawer()),
      tabBar,
      e.contentsBody,
    ]);
  }

  function buildTranslationDrawer() {
    const e = S.els;
    e.trSelect = h('select', { class: 'mb-input mb-select', 'aria-label': 'Translation' });
    e.trSelect.addEventListener('change', () => {
      S.host.setTranslation(e.trSelect.value);
      renderTranslation();
    });
    e.trBody = h('div', { class: 'mb-drawer-body', 'aria-live': 'polite' });
    return h('aside', { class: 'mb-drawer', 'aria-label': 'Translation', 'aria-hidden': 'true', inert: true }, [
      drawerHead('Translation', () => closeDrawer()),
      h('div', { style: 'padding:0.6rem 0.75rem 0' }, [e.trSelect]),
      e.trBody,
    ]);
  }

  // ---------- auto-hiding controls ----------
  const CHROME_IDLE_MS = 3000;

  function chromePinned() {
    const { toolbar, overflow } = S.els;
    const bar = document.getElementById('audioPlayerBar');
    return (
      !!S.drawer ||
      !!S.menuKey ||
      (overflow && !overflow.hidden) ||
      toolbar.matches(':hover') ||
      toolbar.contains(document.activeElement) ||
      (bar && (bar.matches(':hover') || bar.contains(document.activeElement))) ||
      hostModalOpen() ||
      S.root.classList.contains('is-closed')
    );
  }

  function scheduleHide(ms = CHROME_IDLE_MS) {
    clearTimeout(S.hideTimer);
    S.hideTimer = setTimeout(hideChrome, ms);
  }

  function showChrome() {
    S.root.classList.remove('is-immersive');
    document.body.classList.remove('book-chrome-hidden');
    scheduleHide();
  }

  function hideChrome() {
    if (!isActive()) return;
    if (chromePinned()) {
      scheduleHide();
      return;
    }
    S.root.classList.add('is-immersive');
    document.body.classList.add('book-chrome-hidden');
  }

  function toggleChrome() {
    if (S.root.classList.contains('is-immersive')) showChrome();
    else {
      clearTimeout(S.hideTimer);
      S.root.classList.add('is-immersive');
      document.body.classList.add('book-chrome-hidden');
    }
  }

  // ---------- closed cover ----------
  function starPath(cx, cy, points, R, r, rot = -Math.PI / 2) {
    let d = '';
    for (let i = 0; i < points * 2; i += 1) {
      const rad = i % 2 === 0 ? R : r;
      const a = rot + (i * Math.PI) / points;
      d += `${i ? 'L' : 'M'}${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
    }
    return `${d}Z`;
  }

  /**
   * Front board of a hardcover mushaf, lit like a real object: leather grain is a bump map lit by a
   * distant light; gold tooling is debossed and catches a specular highlight.
   */
  function coverSvg() {
    const W = 600;
    const H = 860;
    const cx = W / 2;
    const cy = H / 2;
    const corner = (x, y, sx, sy) =>
      `<g transform="translate(${x} ${y}) scale(${sx} ${sy})"><path d="M0 0 H124 Q84 24 66 66 Q24 84 0 124 Z"/><path d="${starPath(38, 38, 8, 17, 7.5)}" fill="#0c3527"/><circle cx="38" cy="38" r="4"/></g>`;
    const cornerHoles = (x, y, sx, sy) =>
      `<g transform="translate(${x} ${y}) scale(${sx} ${sy})"><path d="M14 14 H88 Q62 30 52 52 Q30 62 14 88 Z"/></g>`;
    return `
<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <linearGradient id="mbGold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f3dc95"/><stop offset=".3" stop-color="#c99d4c"/>
      <stop offset=".55" stop-color="#8f6a2c"/><stop offset=".78" stop-color="#e2c27a"/><stop offset="1" stop-color="#7a5a22"/>
    </linearGradient>
    <radialGradient id="mbLeather" cx=".42" cy=".36" r=".85">
      <stop offset="0" stop-color="#1c5a44"/><stop offset=".5" stop-color="#0f3d2e"/><stop offset="1" stop-color="#041a13"/>
    </radialGradient>
    <filter id="mbGrain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="4" seed="11" result="noise"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="2" seed="4" result="wrinkle"/>
      <feComposite in="noise" in2="wrinkle" operator="arithmetic" k1="0" k2="0.75" k3="0.6" k4="0" result="bump"/>
      <feDiffuseLighting in="bump" surfaceScale="2.4" diffuseConstant="1.05" lighting-color="#ffffff" result="lit">
        <feDistantLight azimuth="225" elevation="52"/>
      </feDiffuseLighting>
      <feComposite in="SourceGraphic" in2="lit" operator="arithmetic" k1="1.32" k2="0" k3="0" k4="-0.02"/>
    </filter>
    <filter id="mbTooling" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.6" result="soft"/>
      <feSpecularLighting in="soft" surfaceScale="4" specularConstant="1.15" specularExponent="22" lighting-color="#fff4d2" result="spec">
        <fePointLight x="120" y="-260" z="420"/>
      </feSpecularLighting>
      <feComposite in="spec" in2="SourceAlpha" operator="in" result="shine"/>
      <feComposite in="SourceGraphic" in2="shine" operator="arithmetic" k1="0" k2="1" k3="0.85" k4="0" result="gold"/>
      <feOffset in="SourceAlpha" dx="0" dy="-1.2" result="up"/>
      <feComposite in="SourceAlpha" in2="up" operator="out" result="rim"/>
      <feFlood flood-color="#000" flood-opacity=".55"/>
      <feComposite in2="rim" operator="in" result="deboss"/>
      <feMerge><feMergeNode in="gold"/><feMergeNode in="deboss"/></feMerge>
    </filter>
    <pattern id="mbLattice" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="${starPath(20, 20, 8, 14.5, 8)}" fill="none" stroke="#d6b064" stroke-width="1.5"/>
      <circle cx="20" cy="20" r="2.6" fill="#e6c77e"/>
    </pattern>
    <mask id="mbBand">
      <rect width="${W}" height="${H}" fill="#000"/>
      <rect x="42" y="42" width="${W - 84}" height="${H - 84}" fill="#fff"/>
      <rect x="70" y="70" width="${W - 140}" height="${H - 140}" fill="#000"/>
    </mask>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#mbLeather)" filter="url(#mbGrain)"/>
  <!-- blind-tooled (debossed) inner panel and medallion ground -->
  <g fill="#000" opacity=".22">
    <rect x="78" y="78" width="${W - 156}" height="${H - 156}" rx="2"/>
  </g>
  <g fill="#000" opacity=".28">
    <path d="${starPath(cx, cy, 16, 172, 138)}"/>
    ${cornerHoles(82, 82, 1, 1)}${cornerHoles(W - 82, 82, -1, 1)}${cornerHoles(82, H - 82, 1, -1)}${cornerHoles(W - 82, H - 82, -1, -1)}
  </g>
  <!-- gold tooling -->
  <g fill="url(#mbGold)" stroke="none" filter="url(#mbTooling)">
    <rect x="24" y="24" width="${W - 48}" height="${H - 48}" fill="none" stroke="url(#mbGold)" stroke-width="3.2"/>
    <rect x="34" y="34" width="${W - 68}" height="${H - 68}" fill="none" stroke="url(#mbGold)" stroke-width="1.1"/>
    <rect width="${W}" height="${H}" fill="url(#mbLattice)" mask="url(#mbBand)" opacity=".95"/>
    <rect x="72" y="72" width="${W - 144}" height="${H - 144}" fill="none" stroke="url(#mbGold)" stroke-width="2.6"/>
    <rect x="80" y="80" width="${W - 160}" height="${H - 160}" fill="none" stroke="url(#mbGold)" stroke-width=".9"/>
    ${corner(80, 80, 1, 1)}${corner(W - 80, 80, -1, 1)}${corner(80, H - 80, 1, -1)}${corner(W - 80, H - 80, -1, -1)}
    <path d="${starPath(cx, cy, 16, 172, 138)}" fill="none" stroke="url(#mbGold)" stroke-width="3.2"/>
    <path d="${starPath(cx, cy, 16, 157, 127)}" fill="none" stroke="url(#mbGold)" stroke-width="1"/>
    <circle cx="${cx}" cy="${cy}" r="104" fill="none" stroke="url(#mbGold)" stroke-width="2.6"/>
    <circle cx="${cx}" cy="${cy}" r="96" fill="none" stroke="url(#mbGold)" stroke-width=".9"/>
    <ellipse cx="${cx}" cy="${cy - 238}" rx="22" ry="34"/><ellipse cx="${cx}" cy="${cy + 238}" rx="22" ry="34"/>
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" dominant-baseline="middle" font-family="Amiri, 'UthmanicHafs', serif" font-weight="700" font-size="46" textLength="168" lengthAdjust="spacingAndGlyphs" direction="rtl">القرآن الكريم</text>
  </g>
  <g fill="#0c3527">
    <path d="${starPath(cx, cy - 238, 8, 12, 5)}"/><path d="${starPath(cx, cy + 238, 8, 12, 5)}"/>
  </g>
</svg>`;
  }

  function buildClosedBook() {
    const closed = h('div', { class: 'mb-closed', role: 'button', tabindex: '0', 'aria-label': 'Open the mushaf' });
    const block = h('div', { class: 'mb-closed-block', 'aria-hidden': 'true' });
    const spine = h('div', { class: 'mb-closed-spine', 'aria-hidden': 'true' });
    const board = h('div', { class: 'mb-closed-board', html: coverSvg() });
    const hint = h('p', { class: 'mb-closed-hint' });
    closed.append(block, spine, board, hint);
    return closed;
  }

  /** Shows the closed book; resolves when the reader opens it. */
  function showCover() {
    return new Promise((resolve) => {
      const { stage } = S.els;
      const closed = buildClosedBook();
      const hint = closed.querySelector('.mb-closed-hint');
      const saved = parseInt(localStorage.getItem(STORAGE_PAGE) || '0', 10);
      hint.textContent = saved > 2 ? `Tap to open · continue at page ${saved}` : 'Tap to open';
      S.root.classList.add('is-closed');
      S.els.book.inert = true;
      S.els.toolbar.inert = true;
      stage.append(closed);
      let opened = false;
      const open = async () => {
        if (opened) return;
        opened = true;
        const board = closed.querySelector('.mb-closed-board');
        if (!simpleTurns()) {
          board.animate(
            [
              { transform: 'rotateY(0deg)' },
              { transform: 'rotateY(-100deg)', offset: 0.55 },
              { transform: 'rotateY(-178deg)' },
            ],
            { duration: 1100, easing: 'cubic-bezier(0.5, 0.05, 0.25, 1)', fill: 'forwards' },
          );
          setTimeout(() => S.root.classList.remove('is-closed'), 520);
          await closed.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: 1100, fill: 'forwards' }).finished.catch(() => {});
        } else {
          S.root.classList.remove('is-closed');
        }
        closed.remove();
        S.els.book.inert = false;
        S.els.toolbar.inert = false;
        S.els.pages.focus({ preventScroll: true });
        showChrome();
        resolve();
      };
      closed.addEventListener('click', open);
      closed.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          open();
        }
      });
      requestAnimationFrame(() => closed.focus({ preventScroll: true }));
    });
  }

  // ---------- sizing ----------
  function computeLayout() {
    const { stage, root, book } = S.els;
    const cs = getComputedStyle(stage);
    const W = stage.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const H = stage.clientHeight - (parseFloat(cs.paddingBottom) || 0) - (parseFloat(cs.paddingTop) || 0);
    if (!W || !H) return false;
    const spreadAspect = 0.66; // one page, width / height (a printed mushaf page)
    const wantSpread = (W >= 900 && W / H >= 1.02) || (W >= 700 && W / H >= 1.25);
    const layout = wantSpread ? 'spread' : 'single';
    let pageW;
    let pageH;
    if (layout === 'spread') {
      // Fill the height; let pages grow a little wider than print on wide screens (up to 0.74).
      pageH = Math.min(H * 0.86, (W * 0.94) / (2 * 0.6));
      pageW = Math.min((W * 0.94) / 2, pageH * 0.74, Math.max(pageH * spreadAspect, (W * 0.94) / 2));
    } else {
      pageW = Math.min(W * 0.9, H * 0.9 * 0.72);
      pageH = Math.min(H * 0.92, pageW / 0.55);
    }
    pageW = Math.floor(pageW);
    pageH = Math.floor(pageH);
    const bookW = layout === 'spread' ? pageW * 2 : pageW;
    const s = book.style;
    s.setProperty('--page-w', `${pageW}px`);
    root.style.setProperty('--closed-w', `${Math.floor(Math.min(W * 0.78, H * 0.78 * 0.7))}px`);
    root.style.setProperty('--closed-h', `${Math.floor(Math.min(H * 0.78, (W * 0.78) / 0.7))}px`);
    s.setProperty('--book-w', `${bookW}px`);
    s.setProperty('--book-h', `${pageH}px`);
    s.setProperty('--cover-pad', `${Math.max(8, Math.round(pageW * 0.045))}px`);
    s.setProperty('--depth', `${Math.max(8, Math.round(pageH * 0.03))}px`);
    s.setProperty('--page-pad-y', `${Math.round(pageH * 0.035)}px`);
    s.setProperty('--page-pad-x', `${Math.round(pageW * 0.06)}px`);
    s.setProperty('--frame-w', `${Math.max(4, Math.round(pageW * 0.016))}px`);
    s.setProperty('--frame-gap', `${Math.max(3, Math.round(pageW * 0.014))}px`);
    s.setProperty('--head-fs', `${Math.max(10, Math.round(pageH * 0.026))}px`);
    s.setProperty('--mb-tilt', layout === 'spread' ? '5deg' : '2deg');
    s.setProperty('--mb-v', layout === 'spread' ? '3deg' : '0deg');
    const changed = root.dataset.layout !== layout;
    root.dataset.layout = layout;
    S.layout = layout;
    updateEdges();
    return changed;
  }

  function updateEdges() {
    const { book } = S.els;
    const pageW = parseFloat(book.style.getPropertyValue('--page-w')) || 400;
    const maxEdge = Math.max(6, Math.round(pageW * 0.035));
    const read = (S.page - 1) / (PAGE_COUNT - 1);
    // Right-bound book: pages already read lie on the right, pages still to read on the left.
    book.style.setProperty('--edge-r', `${Math.max(2, Math.round(maxEdge * read))}px`);
    book.style.setProperty('--edge-l', `${Math.max(2, Math.round(maxEdge * (1 - read)))}px`);
  }

  /** After the docked panel opens or closes (wide screens), resize the book once its width settles. */
  function relayoutSoon() {
    clearTimeout(S.relayoutTimer);
    S.relayoutTimer = setTimeout(() => {
      if (!isActive()) return;
      const changed = computeLayout();
      if (changed) {
        S.page = normalize(S.page);
        renderCurrent();
      } else refit();
    }, 340);
  }

  // ---------- page rendering ----------
  function paperPlaceholder(page) {
    const paper = h('div', { class: 'mb-paper mb-paper--loading', 'data-page': page });
    paper.append(h('div', { class: 'mb-paper-inner' }));
    return paper;
  }

  function paperError(page, retry) {
    const paper = h('div', { class: 'mb-paper', 'data-page': page });
    const msg = h('div', { class: 'mb-paper-msg' }, [
      h('p', { text: `Page ${page} could not load. Check your connection.` }),
      h('button', { type: 'button', text: 'Try again', onclick: retry }),
    ]);
    paper.append(h('div', { class: 'mb-paper-inner' }, [msg]));
    return paper;
  }

  function blankPaper() {
    return h('div', { class: 'mb-paper mb-paper--blank' });
  }

  async function buildPaper(page) {
    if (page < 1 || page > PAGE_COUNT) return blankPaper();
    const [{ verses, fontReady }, idx] = await Promise.all([Data.loadRenderablePage(page), Data.loadIndex()]);
    S.pageKeys.set(page, verses.map((v) => v.verse_key));
    return Render.buildPage(page, verses, { host: S.host, fontReady, bismillah: idx.bismillah });
  }

  function placePaper(container, paper) {
    container.querySelectorAll(':scope > .mb-paper, :scope > .mb-ribbon').forEach((n) => n.remove());
    container.append(paper);
    if (paper.querySelector('.mb-lines')) Render.fitPage(paper);
    decoratePaper(container, paper);
  }

  /** Renders a page into a slot (or leaf face). Shows a spinner while loading. */
  async function renderInto(container, page, seq) {
    if (page < 1 || page > PAGE_COUNT) {
      placePaper(container, blankPaper());
      return;
    }
    let settled = false;
    const spinnerTimer = setTimeout(() => {
      if (!settled) placePaper(container, paperPlaceholder(page));
    }, 120);
    try {
      const paper = await buildPaper(page);
      settled = true;
      clearTimeout(spinnerTimer);
      if (seq !== undefined && seq !== S.renderSeq) return;
      placePaper(container, paper);
    } catch {
      settled = true;
      clearTimeout(spinnerTimer);
      if (seq !== undefined && seq !== S.renderSeq) return;
      placePaper(container, paperError(page, () => renderInto(container, page, S.renderSeq)));
    }
  }

  function slotsFor(p = S.page) {
    const { slotRight, slotLeft } = S.els;
    if (S.layout === 'single') return [[slotRight, p]];
    return [
      [slotRight, p],
      [slotLeft, p + 1],
    ];
  }

  async function renderCurrent() {
    const seq = ++S.renderSeq;
    S.pageKeys.clear();
    await Promise.all(slotsFor().map(([slot, page]) => renderInto(slot, page, seq)));
    afterPageChange();
  }

  function refit() {
    S.root.querySelectorAll('.mb-slot > .mb-paper').forEach((paper) => {
      if (paper.querySelector('.mb-lines')) Render.fitPage(paper);
    });
  }

  // ---------- decorations: highlights, bookmarks ----------
  function decoratePaper(container, paper) {
    const bookmarks = new Set((S.host.getBookmarks() || []).map((b) => b.verseKey));
    let hasBookmark = false;
    paper.querySelectorAll('.mb-w').forEach((w) => {
      const key = w.dataset.v;
      const marked = bookmarks.has(key);
      if (marked) hasBookmark = true;
      w.classList.toggle('is-bookmarked', marked);
      w.classList.toggle('is-selected', key === S.selectedKey);
      w.classList.toggle('is-playing', key === S.playing.key);
    });
    container.querySelectorAll(':scope > .mb-ribbon').forEach((n) => n.remove());
    if (hasBookmark && container.classList.contains('mb-slot')) {
      container.append(h('div', { class: 'mb-ribbon', 'aria-hidden': 'true' }));
    }
  }

  function redecorate() {
    S.els.pages.querySelectorAll('.mb-slot').forEach((slot) => {
      const paper = slot.querySelector(':scope > .mb-paper');
      if (paper) decoratePaper(slot, paper);
    });
    syncToolbar();
    if (S.drawer === 'translation') syncTranslationMarks();
  }

  // ---------- page turning ----------
  function canTurn(dir) {
    const target = S.page + dir * step();
    return target >= 1 && target <= PAGE_COUNT;
  }

  function turn(dir) {
    hideMenu();
    hideOverflow();
    if (!canTurn(dir)) return;
    goToPage(S.page + dir * step(), { animate: true });
  }

  async function goToPage(target, opts = {}) {
    if (!S.started) return;
    const t = normalize(target);
    if (S.busy) {
      S.queued = { target: t, opts };
      return;
    }
    if (t === S.page && S.els.slotRight.querySelector('.mb-paper:not(.mb-paper--loading)')) {
      if (opts.select) select(opts.select, { scroll: true });
      return;
    }
    S.busy = true;
    const from = S.page;
    const dir = t > from ? 1 : -1;
    try {
      if (opts.animate !== false && !simpleTurns() && document.visibilityState === 'visible' && from !== t) {
        await flip(from, t, dir);
      } else {
        S.page = t;
        await renderCurrent();
      }
    } finally {
      S.busy = false;
    }
    if (opts.select) select(opts.select);
    if (S.queued) {
      const q = S.queued;
      S.queued = null;
      goToPage(q.target, q.opts);
    }
  }

  function clonePaper(slot) {
    const paper = slot.querySelector(':scope > .mb-paper');
    return paper ? paper.cloneNode(true) : blankPaper();
  }

  async function loadPapers(pages) {
    return Promise.all(pages.map((p) => buildPaper(p).catch(() => paperError(p, () => goToPage(p, { animate: false })))));
  }

  function fitIn(node) {
    node.querySelectorAll('.mb-paper').forEach((p) => {
      if (p.querySelector('.mb-lines')) Render.fitPage(p);
    });
  }

  /**
   * Prepares a turn from the current page to `to`: loads the target pages, puts the page that will be
   * revealed underneath, and builds the fold. Returns { fold, commit, cancel }.
   */
  async function beginTurn(to, dir, corner = 'bottom') {
    const { pages, slotRight, slotLeft } = S.els;
    const single = S.layout === 'single';
    const seq = ++S.renderSeq;
    const loading = setTimeout(() => S.root.classList.add('is-loading'), 250);
    let papers;
    try {
      papers = await loadPapers(single ? [to] : [to, to + 1]);
    } finally {
      clearTimeout(loading);
      S.root.classList.remove('is-loading');
    }
    if (seq !== S.renderSeq) return null;
    const w = slotRight.offsetWidth;
    const h = slotRight.offsetHeight;
    let mode;
    let front;
    let back;
    let underSlot = null;
    let underPaper = null;
    let landSlot = null;
    let landPaper = null;
    if (single && dir > 0) {
      mode = 'single-fwd';
      front = clonePaper(slotRight);
      back = blankPaper();
      underSlot = slotRight;
      underPaper = papers[0];
    } else if (single) {
      mode = 'single-back';
      front = papers[0];
      back = blankPaper();
      landSlot = slotRight;
      landPaper = papers[0];
    } else if (dir > 0) {
      // The left page lifts and lands on the right: its back is the new right page.
      mode = 'fwd';
      front = clonePaper(slotLeft);
      back = papers[0];
      underSlot = slotLeft;
      underPaper = papers[1];
      landSlot = slotRight;
      landPaper = papers[0];
    } else {
      mode = 'back';
      front = clonePaper(slotRight);
      back = papers[1];
      underSlot = slotRight;
      underPaper = papers[0];
      landSlot = slotLeft;
      landPaper = papers[1];
    }
    const original = underSlot ? underSlot.querySelector(':scope > .mb-paper') : null;
    if (underSlot && underPaper) placePaper(underSlot, underPaper);
    const fold = window.MushafBookFold.create({ pagesEl: pages, w, h, mode, frontPaper: front, backPaper: back, corner });
    const foldRoot = pages.querySelector(':scope > .mb-fold:last-of-type');
    if (mode === 'fwd') foldRoot?.querySelector('.mb-fold-front')?.classList.add('mb-fold-front--left');
    if (mode === 'back') foldRoot?.querySelector('.mb-fold-back')?.classList.add('mb-fold-front--left');
    fitIn(foldRoot || pages);

    return {
      fold,
      commit() {
        if (landSlot && landPaper) placePaper(landSlot, landPaper);
        fold.destroy();
        S.page = to;
        afterPageChange();
      },
      cancel() {
        if (underSlot && original) placePaper(underSlot, original);
        fold.destroy();
        S.pageKeys.clear();
        visiblePages().forEach((p) => {
          Data.getPage(p).then((v) => S.pageKeys.set(p, v.map((x) => x.verse_key))).catch(() => {});
        });
        redecorate();
      },
    };
  }

  /** Animated turn (tap, swipe, key, toolbar or audio follow). */
  async function flip(from, to, dir) {
    S.pageKeys.clear();
    const session = await beginTurn(to, dir);
    if (!session) return;
    const { fold } = session;
    await fold.animate(fold.startPoint, fold.finishPoint, FLIP_MS, (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2));
    session.commit();
  }

  function afterPageChange() {
    try {
      localStorage.setItem(STORAGE_PAGE, String(S.page));
    } catch {
      /* private mode */
    }
    updateEdges();
    redecorate();
    syncToolbar();
    const keys = visiblePages().flatMap((p) => S.pageKeys.get(p) || []);
    const firstKey = keys[0];
    if (firstKey) {
      const { surah, ayah } = Data.parseKey(firstKey);
      S.host.setPosition({ surah, ayah, page: S.page });
    }
    const vp = visiblePages();
    S.els.live.textContent = vp.length > 1 ? `Pages ${vp[0]} and ${vp[1]}` : `Page ${vp[0]}`;
    S.els.pages.setAttribute('aria-label', `Quran mushaf, ${S.els.live.textContent}. Arrow keys turn pages.`);
    const ahead = [];
    for (let i = 1; i <= 2; i += 1) {
      const n = S.page + i * step();
      const b = S.page - i * step();
      ahead.push(n, n + 1, b, b + 1);
    }
    Data.prefetch(ahead);
    if (S.drawer === 'translation') renderTranslation();
  }

  // ---------- navigation API ----------
  async function goToAyah(surah, ayah, opts = {}) {
    const page = await Data.pageForAyah(surah, ayah || 1);
    const key = `${surah}:${ayah || 1}`;
    await goToPage(page, { animate: opts.animate !== false, select: ayah && opts.select !== false ? key : null });
  }

  async function goToSurah(surah) {
    const idx = await Data.loadIndex();
    await goToPage(idx.surahStart[surah] || 1, { animate: true });
  }

  async function goToJuz(juz) {
    const idx = await Data.loadIndex();
    const start = idx.juzStart[juz];
    if (!start) return;
    await goToPage(start.page, { animate: true });
  }

  // ---------- selection and verse menu ----------
  function select(key, opts = {}) {
    S.selectedKey = key;
    redecorate();
    if (opts.scroll && S.drawer === 'translation') syncTranslationMarks(true);
  }

  function showMenu(key, anchor) {
    const { menu, menuKey, menuBookmark } = S.els;
    const { surah, ayah } = Data.parseKey(key);
    const meta = S.host.getSurahs().find((s) => s.number === surah);
    menuKey.textContent = `${meta ? meta.englishName : 'Surah ' + surah} · ${surah}:${ayah}`;
    const saved = S.host.isBookmarked(surah, ayah);
    menuBookmark.querySelector('span').textContent = saved ? 'Saved' : 'Save';
    menuBookmark.querySelector('i').className = `${saved ? 'ph-fill' : 'ph'} ph-bookmark-simple`;
    menu.hidden = false;
    positionMenu(anchor);
    S.menuKey = key;
    menu.querySelector('.mb-btn')?.focus({ preventScroll: true });
  }

  function positionMenu(anchor) {
    const { menu } = S.els;
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let x = r.left + r.width / 2 - mw / 2;
    x = Math.max(8, Math.min(window.innerWidth - mw - 8, x));
    let y = r.bottom + 10;
    if (y + mh > window.innerHeight - 8) y = r.top - mh - 10;
    y = Math.max(8, y);
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }

  function hideMenu() {
    if (S.els.menu) S.els.menu.hidden = true;
    S.menuKey = null;
  }

  /** text_uthmani of a verse on screen, as the API sent it. */
  function verseText(key) {
    const pages = visiblePages();
    return Promise.all(pages.map((p) => Data.getPage(p))).then((list) => {
      for (const verses of list) {
        const v = verses.find((x) => x.verse_key === key);
        if (v) return v.text_uthmani;
      }
      return '';
    });
  }

  async function menuAction(action) {
    const key = S.menuKey;
    if (!key) return;
    const { surah, ayah } = Data.parseKey(key);
    hideMenu();
    if (action === 'play') {
      S.followAudio = true;
      S.host.playFrom(surah, ayah);
    } else if (action === 'tafsir') {
      S.host.openTafsir(surah, ayah);
    } else if (action === 'translation') {
      openDrawer('translation');
      syncTranslationMarks(true);
    } else if (action === 'bookmark') {
      S.host.toggleBookmark(surah, ayah);
    } else if (action === 'copy') {
      const text = await verseText(key);
      if (text) S.host.copyText(`${text}\n— Quran ${key}`, 'Verse copied');
    } else if (action === 'link') {
      S.host.copyAyahLink(surah, ayah);
    }
  }

  // ---------- toolbar state ----------
  function currentVerseKey() {
    if (S.selectedKey && isKeyVisible(S.selectedKey)) return S.selectedKey;
    if (S.playing.key && isKeyVisible(S.playing.key)) return S.playing.key;
    const keys = visiblePages().flatMap((p) => S.pageKeys.get(p) || []);
    return keys[0] || null;
  }

  function isKeyVisible(key) {
    return visiblePages().some((p) => (S.pageKeys.get(p) || []).includes(key));
  }

  function syncToolbar() {
    const e = S.els;
    if (!e.titleMain) return;
    const keys = visiblePages().flatMap((p) => S.pageKeys.get(p) || []);
    const surahs = [...new Set(keys.map((k) => Data.parseKey(k).surah))];
    const list = S.host.getSurahs() || [];
    const names = surahs.map((n) => list.find((s) => s.number === n)?.englishName || `Surah ${n}`);
    e.titleMain.textContent = names.length ? names.join(' · ') : 'Al-Quran';
    Data.pageMeta(S.page)
      .then((meta) => {
        const vp = visiblePages();
        const pageLabel = vp.length > 1 ? `Pages ${vp[0]}–${vp[1]}` : `Page ${vp[0]}`;
        e.titleSub.textContent = `${pageLabel} · Juz ${meta.j}`;
      })
      .catch(() => {});
    e.btnNext.disabled = !canTurn(1);
    e.btnPrev.disabled = !canTurn(-1);
    const playingHere = S.playing.key && !S.playing.paused;
    e.btnPlay.querySelector('i').className = `ph ph-${playingHere ? 'pause' : 'play'}`;
    e.btnPlay.setAttribute('aria-label', playingHere ? 'Pause recitation' : 'Play recitation from this page');
    e.btnPlay.title = e.btnPlay.getAttribute('aria-label');
    const key = currentVerseKey();
    const saved = key ? S.host.isBookmarked(...Object.values(Data.parseKey(key))) : false;
    e.btnBookmark.querySelector('i').className = `${saved ? 'ph-fill' : 'ph'} ph-bookmark-simple`;
    e.btnBookmark.setAttribute('aria-label', key ? `${saved ? 'Remove bookmark' : 'Bookmark'} verse ${key}` : 'Bookmark this verse');
    e.btnBookmark.title = e.btnBookmark.getAttribute('aria-label');
    e.bookmarkDot.hidden = !(S.host.getBookmarks() || []).length;
    e.btnTranslation.setAttribute('aria-pressed', String(S.drawer === 'translation'));
    syncNightButton();
  }

  function syncNightButton() {
    const dark = document.documentElement.classList.contains('dark');
    S.els.btnNight.querySelector('i').className = `ph ph-${dark ? 'sun' : 'moon'}`;
    S.els.btnNight.setAttribute('aria-label', dark ? 'Day reading' : 'Night reading');
    S.els.btnNight.title = S.els.btnNight.getAttribute('aria-label');
    if (S.els.ofNight) {
      S.els.ofNight.querySelector('i').className = `ph ph-${dark ? 'sun' : 'moon'}`;
      S.els.ofNight.querySelector('span').textContent = dark ? 'Day reading' : 'Night reading';
    }
  }

  function togglePlay() {
    if (S.playing.key) {
      S.host.togglePlayback();
      return;
    }
    const key = currentVerseKey();
    if (!key) return;
    const { surah, ayah } = Data.parseKey(key);
    S.followAudio = true;
    S.host.playFrom(surah, ayah);
  }

  function bookmarkCurrent() {
    const key = currentVerseKey();
    if (!key) return;
    const { surah, ayah } = Data.parseKey(key);
    S.host.toggleBookmark(surah, ayah);
  }

  // ---------- drawers ----------
  function openDrawer(name, tab) {
    hideMenu();
    const target = name === 'contents' ? S.els.contents : S.els.translation;
    const other = name === 'contents' ? S.els.translation : S.els.contents;
    other.classList.remove('is-open');
    other.setAttribute('aria-hidden', 'true');
    other.inert = true;
    if (!S.drawer) S.lastFocus = document.activeElement;
    S.drawer = name;
    target.classList.add('is-open');
    target.setAttribute('aria-hidden', 'false');
    target.inert = false;
    S.els.scrim.classList.add('is-open');
    S.root.classList.add('has-drawer');
    relayoutSoon();
    if (name === 'contents') showContentsTab(tab || S.contentsTab);
    else {
      fillTranslationOptions();
      renderTranslation();
    }
    syncToolbar();
    requestAnimationFrame(() => {
      const focusable = target.querySelector('input, [aria-selected="true"], .mb-row, select, button');
      focusable?.focus({ preventScroll: true });
    });
  }

  function closeDrawer() {
    if (!S.drawer) return;
    for (const d of [S.els.contents, S.els.translation]) {
      d.classList.remove('is-open');
      d.setAttribute('aria-hidden', 'true');
      d.inert = true;
    }
    S.els.scrim.classList.remove('is-open');
    S.root.classList.remove('has-drawer');
    relayoutSoon();
    S.drawer = null;
    syncToolbar();
    (S.lastFocus && document.contains(S.lastFocus) ? S.lastFocus : S.els.pages).focus({ preventScroll: true });
  }

  function toggleDrawer(name) {
    if (S.drawer === name) closeDrawer();
    else openDrawer(name);
  }

  function showContentsTab(id) {
    S.contentsTab = id;
    for (const [tid, tab] of Object.entries(S.els.tabs)) tab.setAttribute('aria-selected', String(tid === id));
    const body = S.els.contentsBody;
    body.innerHTML = '';
    if (id === 'surah') body.append(...surahTab());
    else if (id === 'juz') body.append(juzTab());
    else if (id === 'goto') body.append(...gotoTab());
    else body.append(...searchTab());
  }

  function surahTab() {
    const filter = h('input', { class: 'mb-input', type: 'search', placeholder: 'Filter surahs (name or number)', 'aria-label': 'Filter surahs' });
    const list = h('ul', { class: 'mb-list' });
    const currentSurah = Data.parseKey(currentVerseKey() || '1:1').surah;
    const surahs = S.host.getSurahs() || [];
    Data.loadIndex()
      .then((idx) => {
        for (const s of surahs) {
          const row = h(
            'button',
            {
              type: 'button',
              class: `mb-row${s.number === currentSurah ? ' is-current' : ''}`,
              'data-filter': `${s.number} ${s.englishName} ${s.englishNameTranslation} ${s.name}`.toLowerCase(),
              onclick: () => {
                closeDrawer();
                goToSurah(s.number);
              },
            },
            [
              h('span', { class: 'mb-row-num' }, [h('span', { text: String(s.number) })]),
              h('span', { class: 'mb-row-main' }, [
                document.createTextNode(s.englishName),
                h('span', { class: 'mb-row-sub', text: `${s.englishNameTranslation} · ${s.numberOfAyahs} ayahs · page ${idx.surahStart[s.number]}` }),
              ]),
              h('span', { class: 'mb-row-ar', text: s.name }),
            ],
          );
          list.append(h('li', {}, [row]));
        }
        list.querySelector('.is-current')?.scrollIntoView({ block: 'center' });
      })
      .catch(() => list.append(h('li', { class: 'mb-hint', text: 'Could not load the page index.' })));
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase();
      list.querySelectorAll('li').forEach((li) => {
        const f = li.firstChild?.dataset?.filter || '';
        li.hidden = q && !f.includes(q);
      });
    });
    return [filter, list];
  }

  function juzTab() {
    const grid = h('div', { class: 'mb-grid' });
    Data.loadIndex().then((idx) => {
      const currentJuz = idx.pages[S.page - 1]?.j;
      for (let j = 1; j <= 30; j += 1) {
        const start = idx.juzStart[j];
        grid.append(
          h(
            'button',
            {
              type: 'button',
              class: `mb-row${j === currentJuz ? ' is-current' : ''}`,
              'aria-label': `Juz ${j}, page ${start.page}`,
              onclick: () => {
                closeDrawer();
                goToJuz(j);
              },
            },
            [h('b', { text: String(j) }), h('span', { class: 'mb-row-sub', text: `p. ${start.page}` })],
          ),
        );
      }
    });
    return grid;
  }

  function gotoTab() {
    const pageInput = h('input', { class: 'mb-input', type: 'number', min: '1', max: String(PAGE_COUNT), inputmode: 'numeric', value: String(S.page), 'aria-label': 'Page number' });
    const verseInput = h('input', { class: 'mb-input', type: 'text', inputmode: 'numeric', placeholder: 'e.g. 2:255', 'aria-label': 'Surah and verse, like 2:255' });
    const goPage = () => {
      const n = parseInt(pageInput.value, 10);
      if (!Number.isFinite(n) || n < 1 || n > PAGE_COUNT) {
        S.host.toast(`Use a page from 1 to ${PAGE_COUNT}`);
        return;
      }
      closeDrawer();
      goToPage(n, { animate: true });
    };
    const goVerse = () => {
      const ref = parseRef(verseInput.value);
      if (!ref) {
        S.host.toast('Type surah:verse, for example 2:255');
        return;
      }
      closeDrawer();
      goToAyah(ref.surah, ref.ayah);
    };
    pageInput.addEventListener('keydown', (ev) => ev.key === 'Enter' && goPage());
    verseInput.addEventListener('keydown', (ev) => ev.key === 'Enter' && goVerse());
    return [
      h('label', { class: 'mb-field' }, [
        document.createTextNode(`Mushaf page (1–${PAGE_COUNT})`),
        h('span', { class: 'mb-field-row' }, [pageInput, h('button', { type: 'button', class: 'mb-go', text: 'Open', onclick: goPage })]),
      ]),
      h('label', { class: 'mb-field' }, [
        document.createTextNode('Surah and verse'),
        h('span', { class: 'mb-field-row' }, [verseInput, h('button', { type: 'button', class: 'mb-go', text: 'Open', onclick: goVerse })]),
      ]),
      h('p', {
        class: 'mb-hint',
        text: 'This book follows the 604-page Madani mushaf (King Fahd Complex, Hafs). Tap a verse for recitation, tafsir, meaning and bookmarks. Turn pages with a tap on the page, a swipe, or the arrow keys.',
      }),
    ];
  }

  function parseRef(raw) {
    const m = String(raw || '').trim().match(/^(\d{1,3})\s*[:\-.\s]\s*(\d{1,3})$/);
    if (!m) return null;
    const surah = parseInt(m[1], 10);
    const ayah = parseInt(m[2], 10);
    const meta = (S.host.getSurahs() || []).find((s) => s.number === surah);
    if (surah < 1 || surah > 114 || ayah < 1 || (meta && ayah > meta.numberOfAyahs)) return null;
    return { surah, ayah };
  }

  function searchTab() {
    const input = h('input', { class: 'mb-input', type: 'search', placeholder: 'Words, surah:verse, or surah name', 'aria-label': 'Search the Quran' });
    const list = h('ul', { class: 'mb-list', 'aria-live': 'polite' });
    let timer = null;
    let seq = 0;
    const openKey = (key) => {
      const { surah, ayah } = Data.parseKey(key);
      closeDrawer();
      goToAyah(surah, ayah);
    };
    const run = async () => {
      const q = input.value.trim();
      const mySeq = ++seq;
      list.innerHTML = '';
      if (!q) return;
      const ref = parseRef(q);
      if (ref) {
        list.append(h('li', {}, [h('button', { type: 'button', class: 'mb-row', text: `Open ${ref.surah}:${ref.ayah}`, onclick: () => openKey(`${ref.surah}:${ref.ayah}`) })]));
      }
      const ql = q.toLowerCase();
      const surahHits = (S.host.getSurahs() || []).filter(
        (s) => s.englishName.toLowerCase().includes(ql) || s.englishNameTranslation.toLowerCase().includes(ql) || s.name.includes(q),
      );
      for (const s of surahHits.slice(0, 5)) {
        list.append(h('li', {}, [h('button', { type: 'button', class: 'mb-row', onclick: () => { closeDrawer(); goToSurah(s.number); } }, [
          h('span', { class: 'mb-row-num' }, [h('span', { text: String(s.number) })]),
          h('span', { class: 'mb-row-main', text: `Surah ${s.englishName}` }),
          h('span', { class: 'mb-row-ar', text: s.name }),
        ])]));
      }
      if (q.length < 3 || ref) return;
      list.append(h('li', { class: 'mb-hint', text: 'Searching…' }));
      let results = [];
      try {
        results = await Data.searchVerses(q);
      } catch {
        /* offline */
      }
      if (mySeq !== seq) return;
      list.querySelector('.mb-hint')?.remove();
      if (!results.length) {
        list.append(h('li', { class: 'mb-hint', text: 'No verses found.' }));
        return;
      }
      for (const r of results) {
        const tr = h('span', { class: 'mb-row-sub' });
        tr.textContent = (r.translation || '').replace(/<[^>]*>/g, '');
        list.append(h('li', {}, [h('button', { type: 'button', class: 'mb-row', onclick: () => openKey(r.verseKey) }, [
          h('span', { class: 'mb-row-main' }, [h('b', { text: r.verseKey }), h('span', { class: 'mb-search-ar', lang: 'ar', text: r.text }), tr]),
        ])]));
      }
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(run, 320);
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        clearTimeout(timer);
        run();
      }
    });
    return [input, list];
  }

  function fillTranslationOptions() {
    const src = document.getElementById('translationSelect');
    const sel = S.els.trSelect;
    if (src && sel.options.length !== src.options.length) sel.innerHTML = src.innerHTML;
    sel.value = S.host.getTranslationKey();
  }

  async function renderTranslation() {
    const body = S.els.trBody;
    const edition = S.host.getTranslationKey();
    const pages = visiblePages();
    const mySeq = (S.trSeq = (S.trSeq || 0) + 1);
    body.innerHTML = '';
    body.append(h('p', { class: 'mb-hint', text: 'Loading translation…' }));
    try {
      const results = await Promise.all(pages.map((p) => Data.getPageTranslation(p, edition)));
      const pageVerses = await Promise.all(pages.map((p) => Data.getPage(p)));
      if (mySeq !== S.trSeq) return;
      body.innerHTML = '';
      const seen = new Set();
      const rtl = /^(ar|ur|fa|ps|ug|dv|he|ku|sd)\./.test(edition);
      pages.forEach((p, i) => {
        for (const v of pageVerses[i]) {
          if (seen.has(v.verse_key)) continue;
          seen.add(v.verse_key);
          const text = results[i].map.get(v.verse_key) || results.find((r) => r.map.has(v.verse_key))?.map.get(v.verse_key) || '';
          const item = h('div', { class: 'mb-tr-item', 'data-v': v.verse_key, tabindex: '0', role: 'button', 'aria-label': `Verse ${v.verse_key}` }, [
            h('span', { class: 'mb-tr-key', text: v.verse_key }),
            h('p', { class: 'mb-tr-text', dir: rtl ? 'rtl' : 'auto', text }),
          ]);
          const choose = () => select(v.verse_key);
          item.addEventListener('click', choose);
          item.addEventListener('keydown', (ev) => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), choose()));
          body.append(item);
        }
      });
      body.append(h('p', { class: 'mb-hint', text: `${results[0]?.editionName || edition} · Al Quran Cloud` }));
      syncTranslationMarks(true);
    } catch {
      if (mySeq !== S.trSeq) return;
      body.innerHTML = '';
      body.append(h('p', { class: 'mb-hint', text: 'Translation could not load. Check your connection.' }));
    }
  }

  function syncTranslationMarks(scroll) {
    const items = S.els.trBody.querySelectorAll('.mb-tr-item');
    let target = null;
    items.forEach((it) => {
      const sel = it.dataset.v === S.selectedKey;
      const play = it.dataset.v === S.playing.key;
      it.classList.toggle('is-selected', sel);
      it.classList.toggle('is-playing', play);
      if (play || (sel && !target)) target = it;
    });
    if (scroll && target) target.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // ---------- input ----------
  function bindInput() {
    const { pages } = S.els;
    const toPages = (ev) => {
      const rect = pages.getBoundingClientRect();
      return {
        x: ((ev.clientX - rect.left) / rect.width) * pages.offsetWidth,
        y: ((ev.clientY - rect.top) / rect.height) * pages.offsetHeight,
      };
    };
    /** Which corner drag starts here: +1 forward, -1 back, 0 none. */
    const cornerDir = (pt) => {
      const W = pages.offsetWidth;
      const zone = S.layout === 'single' ? W * 0.22 : W * 0.11;
      if (pt.x < zone) return canTurn(1) ? 1 : 0;
      if (pt.x > W - zone) return canTurn(-1) ? -1 : 0;
      return 0;
    };

    pages.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || S.busy) return;
      const pt = toPages(ev);
      const p = { x: ev.clientX, y: ev.clientY, t: performance.now(), id: ev.pointerId, pt, dir: cornerDir(pt), drag: null };
      S.pointer = p;
      // Long press on a verse opens its menu anywhere on the page.
      const word = ev.target.closest?.('.mb-w');
      if (word) {
        p.longTimer = setTimeout(() => {
          if (S.pointer !== p || p.drag) return;
          p.long = true;
          select(word.dataset.v);
          showMenu(word.dataset.v, word);
          showChrome();
          navigator.vibrate?.(8);
        }, 480);
      }
    });
    pages.addEventListener('pointermove', (ev) => {
      const p = S.pointer;
      if (!p || p.id !== ev.pointerId || !p.dir) return;
      const dx = ev.clientX - p.x;
      if (Math.abs(dx) > 8 || Math.abs(ev.clientY - p.y) > 8) clearTimeout(p.longTimer);
      if (!p.drag && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(ev.clientY - p.y)) {
        hideMenu();
        try {
          pages.setPointerCapture(ev.pointerId);
        } catch {
          /* ignore */
        }
        const corner = p.pt.y < pages.offsetHeight * 0.5 ? 'top' : 'bottom';
        p.drag = { session: null, pending: true, last: toPages(ev) };
        S.busy = true;
        beginTurn(S.page + p.dir * step(), p.dir, corner)
          .then((session) => {
            if (!session) {
              S.busy = false;
              return;
            }
            p.drag.session = session;
            p.drag.pending = false;
            dragTo(p, p.drag.last);
            if (p.drag.released) finishDrag(p);
          })
          .catch(() => {
            S.busy = false;
          });
      }
      if (p.drag) {
        p.drag.last = toPages(ev);
        if (p.drag.session) dragTo(p, p.drag.last);
      }
    });

    function dragTo(p, pt) {
      const { fold } = p.drag.session;
      // A single page turning back comes in from beyond the spine.
      const x = S.layout === 'single' && p.dir < 0 ? pt.x * 2 : pt.x;
      fold.set({ x, y: pt.y });
    }

    async function finishDrag(p) {
      const { session } = p.drag;
      const { fold } = session;
      const W = S.layout === 'single' ? fold.w : fold.w;
      const lastX = fold.last.x;
      const fling = p.drag.velocity || 0;
      let done;
      if (S.layout === 'single' && p.dir < 0) done = lastX < W * 1.6 || fling < -0.4;
      else if (p.dir > 0) done = lastX > W * 0.85 || fling > 0.4;
      else done = lastX < W * 1.15 || fling < -0.4;
      const target = done ? fold.finishPoint : fold.startPoint;
      const dist = Math.abs(target.x - lastX) / (2 * W);
      await fold.animate(fold.last, target, Math.max(160, FLIP_MS * dist));
      if (done) session.commit();
      else session.cancel();
      S.busy = false;
      if (S.queued) {
        const q = S.queued;
        S.queued = null;
        goToPage(q.target, q.opts);
      }
    }

    pages.addEventListener('pointercancel', () => {
      const p = S.pointer;
      if (p) clearTimeout(p.longTimer);
      S.pointer = null;
      if (p?.drag) {
        p.drag.released = true;
        if (p.drag.session) finishDrag(p);
      }
    });
    pages.addEventListener('pointerup', (ev) => {
      const p = S.pointer;
      S.pointer = null;
      if (!p || p.id !== ev.pointerId) return;
      clearTimeout(p.longTimer);
      if (p.long) return;
      const dx = ev.clientX - p.x;
      const dy = ev.clientY - p.y;
      const dt = performance.now() - p.t;
      if (p.drag) {
        p.drag.velocity = dx / Math.max(1, dt);
        p.drag.released = true;
        if (p.drag.session) finishDrag(p);
        return;
      }
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3 && dt < 900) {
        // Swipe right brings the next page (pages move left to right in a mushaf).
        turn(dx > 0 ? 1 : -1);
        return;
      }
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
      const rel = p.pt.x / pages.offsetWidth;
      // Phones: the outer quarter on each side always turns, even over text (as in e-book readers).
      if (S.layout === 'single' && (rel < 0.25 || rel > 0.75)) {
        if (S.menuKey) hideMenu();
        turn(rel < 0.25 ? 1 : -1);
        return;
      }
      const word = ev.target.closest?.('.mb-w');
      if (word) {
        showChrome();
        const key = word.dataset.v;
        if (S.menuKey === key) {
          hideMenu();
          return;
        }
        select(key);
        showMenu(key, word);
        return;
      }
      if (S.menuKey) {
        hideMenu();
        return;
      }
      const middle = S.layout === 'single' ? rel > 0.3 && rel < 0.7 : rel > 0.42 && rel < 0.58;
      if (middle) {
        toggleChrome();
        return;
      }
      // Left side = forward, right side = back.
      turn(rel < 0.5 ? 1 : -1);
    });

    document.addEventListener('keydown', (ev) => {
      if (!isActive()) return;
      const t = ev.target;
      if (t && (t.closest?.('input, select, textarea, [contenteditable="true"]') || t.isContentEditable)) return;
      if (ev.key === 'Escape') {
        if (S.els.overflow && !S.els.overflow.hidden) {
          hideOverflow();
          ev.preventDefault();
        } else if (S.menuKey) {
          hideMenu();
          ev.preventDefault();
        } else if (S.drawer) {
          closeDrawer();
          ev.preventDefault();
        } else if (S.root.classList.contains('is-immersive')) {
          S.root.classList.remove('is-immersive');
        }
        return;
      }
      if (S.drawer || hostModalOpen()) return;
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (ev.key === 'ArrowLeft' || ev.key === 'PageDown') {
        ev.preventDefault();
        turn(1);
      } else if (ev.key === 'ArrowRight' || ev.key === 'PageUp') {
        ev.preventDefault();
        turn(-1);
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        goToPage(1, { animate: true });
      } else if (ev.key === 'End') {
        ev.preventDefault();
        goToPage(PAGE_COUNT, { animate: true });
      }
    });

    document.addEventListener('pointerdown', (ev) => {
      if (S.els.overflow && !S.els.overflow.hidden && !S.els.overflow.contains(ev.target) && !S.els.btnOverflow.contains(ev.target)) {
        hideOverflow();
      }
      if (!S.menuKey) return;
      if (S.els.menu.contains(ev.target) || ev.target.closest?.('.mb-w')) return;
      hideMenu();
    });

    let lastMove = 0;
    document.addEventListener('pointermove', (ev) => {
      if (!isActive() || ev.pointerType !== 'mouse') return;
      const now = performance.now();
      if (now - lastMove < 120) return;
      lastMove = now;
      showChrome();
    });
    S.els.toolbar.addEventListener('focusin', showChrome);
    document.getElementById('audioPlayerBar')?.addEventListener('focusin', showChrome);
    document.addEventListener('keydown', (ev) => {
      if (isActive() && ev.key === 'Tab') showChrome();
    });

    let resizeTimer = null;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!isActive()) return;
        const openKey = S.menuKey;
        const changed = computeLayout();
        if (changed) {
          hideMenu();
          S.page = normalize(S.page);
          renderCurrent();
        } else {
          refit();
          // Keep an open verse menu next to its verse (the audio bar opening or closing resizes the stage).
          const anchor = openKey && S.els.pages.querySelector(`.mb-slot .mb-w[data-v="${openKey}"]`);
          if (anchor) positionMenu(anchor);
          else if (openKey) hideMenu();
        }
      }, 120);
    };
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) new ResizeObserver(onResize).observe(S.els.stage);
  }

  function hostModalOpen() {
    return !!document.querySelector('[role="dialog"][aria-modal="true"]:not(.hidden)');
  }

  function isActive() {
    return !!S.started && document.body.classList.contains('book-view') && !S.root.classList.contains('is-closed');
  }

  // ---------- host callbacks ----------
  /** Called by the host whenever playback changes. Follows the reciter onto the right page. */
  function setPlaying(key, paused) {
    if (!S.started) return;
    const changed = key !== S.playing.key;
    S.playing = { key: key || null, paused: !!paused };
    redecorate();
    if (key && changed && !paused && S.followAudio && !isKeyVisible(key)) {
      const { surah, ayah } = Data.parseKey(key);
      Data.pageForAyah(surah, ayah).then((page) => {
        if (S.playing.key === key) goToPage(page, { animate: true });
      });
    }
  }

  function refreshBookmarks() {
    if (S.started) redecorate();
  }

  async function cacheSurahOffline(surah) {
    const idx = await Data.loadIndex();
    const start = idx.surahStart[surah];
    const end = surah < 114 ? idx.surahStart[surah + 1] : PAGE_COUNT;
    const pages = [];
    for (let p = start; p <= end; p += 1) pages.push(p);
    let ok = 0;
    for (const p of pages) {
      try {
        await Data.loadRenderablePage(p);
        ok += 1;
      } catch {
        /* keep going */
      }
    }
    S.host.toast(ok === pages.length ? `Saved ${ok} pages for offline reading` : `Saved ${ok} of ${pages.length} pages`);
  }

  /**
   * Starts the book. opts: { page, surah, ayah, select }.
   */
  async function start(host, opts = {}) {
    S.host = host;
    if (!S.root) {
      buildDom();
      bindInput();
    }
    document.body.classList.add('book-view');
    computeLayout();
    let page = parseInt(localStorage.getItem(STORAGE_PAGE) || '1', 10) || 1;
    let selectKey = null;
    try {
      if (opts.page) page = opts.page;
      else if (opts.surah) {
        page = await Data.pageForAyah(opts.surah, opts.ayah || 1);
        if (opts.ayah) selectKey = `${opts.surah}:${opts.ayah}`;
      }
    } catch {
      /* index unavailable: fall back to the saved page */
    }
    S.page = normalize(page);
    S.started = true;
    if (selectKey) S.selectedKey = selectKey;
    const rendering = renderCurrent();
    // The cover waits for a tap; start() must not wait for it (the splash screen hides after start()).
    if (opts.showCover) showCover();
    else showChrome();
    await rendering;
  }

  function stop() {
    document.body.classList.remove('book-view');
    hideMenu();
    closeDrawer();
  }

  window.MushafBook = {
    start,
    stop,
    isActive,
    goToPage: (p, o) => goToPage(p, { animate: true, ...(o || {}) }),
    goToAyah,
    goToSurah,
    goToJuz,
    setPlaying,
    refreshBookmarks,
    onTranslationChange: () => S.drawer === 'translation' && renderTranslation(),
    showChrome: () => S.started && showChrome(),
    cacheSurahOffline,
    get page() {
      return S.page;
    },
    get layout() {
      return S.layout;
    },
    /** Read-only snapshot for tests and debugging. */
    debugState: () => ({ busy: S.busy, menuKey: S.menuKey, page: S.page, drawer: S.drawer, playing: { ...S.playing } }),
  };
})();
