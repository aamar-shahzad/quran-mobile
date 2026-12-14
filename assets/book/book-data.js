/**
 * Mushaf book: data layer. Quran content only, no presentation.
 *
 * Text:  Quran.com API v4, verses/by_page with mushaf=1 (King Fahd Complex 604-page Madani mushaf,
 *        Hafs, QPC V2 glyph codes) plus text_uthmani for copy and screen readers.
 * Fonts: per-page QPC V2 fonts from verses.quran.foundation (the glyph codes only render with them).
 * Index: assets/book/madani-index.json, built and checked by scripts/build-madani-index.mjs.
 * Translations: Al Quran Cloud /v1/page/{page}/{edition} (its pages are the same 604 Madani pages).
 *
 * No Quran text is written, rewritten or normalised here: strings are passed through as the APIs send them.
 */
(function () {
  const PAGE_COUNT = 604;
  const INDEX_URL = 'assets/book/madani-index.json?v=2';
  const PAGE_FONT_URL = (p) => `https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/p${p}.woff2`;
  const FETCH_TIMEOUT_MS = 15000;
  const MEMORY_PAGES_MAX = 24;
  const IDB_LAYOUT_ID = 'qpc-v2';

  let indexPromise = null;
  const pageCache = new Map();
  const pageInFlight = new Map();
  const fontState = new Map();
  const translationCache = new Map();

  function timeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(ms);
    return undefined;
  }

  async function fetchJson(url) {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetch(url, { signal: timeoutSignal(FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  function clampPage(p) {
    const n = parseInt(p, 10);
    if (!Number.isFinite(n)) return 1;
    return Math.min(PAGE_COUNT, Math.max(1, n));
  }

  function parseKey(key) {
    const [s, a] = String(key).split(':').map((x) => parseInt(x, 10));
    return { surah: s, ayah: a };
  }

  function compareKeys(a, b) {
    const x = parseKey(a);
    const y = parseKey(b);
    return x.surah - y.surah || x.ayah - y.ayah;
  }

  function loadIndex() {
    if (!indexPromise) {
      indexPromise = fetchJson(INDEX_URL).then((idx) => {
        if (!Array.isArray(idx?.pages) || idx.pages.length !== PAGE_COUNT) {
          throw new Error('Invalid mushaf index');
        }
        return idx;
      });
      indexPromise.catch(() => {
        indexPromise = null;
      });
    }
    return indexPromise;
  }

  /** Page (1..604) that holds the given verse. */
  async function pageForAyah(surah, ayah) {
    const idx = await loadIndex();
    const key = `${surah}:${ayah}`;
    let lo = 0;
    let hi = idx.pages.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const pg = idx.pages[mid];
      if (compareKeys(key, pg.f) < 0) hi = mid - 1;
      else if (compareKeys(key, pg.l) > 0) lo = mid + 1;
      else return pg.p;
    }
    return idx.surahStart[surah] || 1;
  }

  async function pageMeta(page) {
    const idx = await loadIndex();
    return idx.pages[clampPage(page) - 1];
  }

  function trimPageCache() {
    while (pageCache.size > MEMORY_PAGES_MAX) {
      const oldest = pageCache.keys().next().value;
      pageCache.delete(oldest);
    }
  }

  async function fetchPageVerses(page) {
    const verses = [];
    let apiPage = 1;
    for (;;) {
      const url =
        `https://api.quran.com/api/v4/verses/by_page/${page}?mushaf=1&words=true` +
        '&word_fields=code_v2,text_uthmani,line_number,page_number,v2_page' +
        '&fields=text_uthmani,juz_number,hizb_number,rub_el_hizb_number&per_page=50' +
        `&page=${apiPage}`;
      const data = await fetchJson(url);
      verses.push(...(data.verses || []));
      const next = data.pagination?.next_page;
      if (!next) break;
      apiPage = next;
    }
    return verses;
  }

  function slimVerses(verses) {
    return verses.map((v) => ({
      verse_key: v.verse_key,
      verse_number: v.verse_number,
      text_uthmani: v.text_uthmani,
      juz_number: v.juz_number,
      hizb_number: v.hizb_number,
      words: (v.words || []).map((w) => ({
        position: w.position,
        char_type_name: w.char_type_name,
        code_v2: w.code_v2,
        text_uthmani: w.text_uthmani,
        line_number: w.line_number,
        v2_page: w.v2_page || w.page_number,
      })),
    }));
  }

  function isValidPage(verses) {
    return (
      Array.isArray(verses) &&
      verses.length > 0 &&
      verses.every((v) => v.verse_key && Array.isArray(v.words) && v.words.every((w) => w.line_number && w.code_v2))
    );
  }

  /** Verses of one mushaf page, each with its words grouped later by line_number. */
  async function getPage(page) {
    const p = clampPage(page);
    if (pageCache.has(p)) {
      const hit = pageCache.get(p);
      pageCache.delete(p);
      pageCache.set(p, hit);
      return hit;
    }
    if (pageInFlight.has(p)) return pageInFlight.get(p);
    const job = (async () => {
      const db = window.QuranReaderCacheDb;
      const id = db?.mushafPageId ? db.mushafPageId(IDB_LAYOUT_ID, p) : null;
      if (db && id) {
        try {
          const stored = await db.getMushafPage(id);
          if (isValidPage(stored)) return stored;
        } catch {
          /* fall through to network */
        }
      }
      const verses = slimVerses(await fetchPageVerses(p));
      if (!isValidPage(verses)) throw new Error(`Page ${p} returned no text`);
      if (db && id) db.putMushafPage(id, verses).catch(() => {});
      return verses;
    })();
    pageInFlight.set(p, job);
    try {
      const verses = await job;
      pageCache.set(p, verses);
      trimPageCache();
      return verses;
    } finally {
      pageInFlight.delete(p);
    }
  }

  function pageFontFamily(page) {
    return `QCF2_P${String(page).padStart(3, '0')}`;
  }

  /** Loads the QPC V2 font for a page. Resolves true when the glyphs can render. */
  function loadPageFont(page) {
    const p = clampPage(page);
    const known = fontState.get(p);
    if (known) return known;
    const job = (async () => {
      if (typeof FontFace === 'undefined' || !document.fonts) return false;
      try {
        const face = new FontFace(pageFontFamily(p), `url(${PAGE_FONT_URL(p)}) format('woff2')`, {
          display: 'block',
        });
        await Promise.race([
          face.load(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('font timeout')), FETCH_TIMEOUT_MS)),
        ]);
        document.fonts.add(face);
        return true;
      } catch {
        fontState.delete(p);
        return false;
      }
    })();
    fontState.set(p, job);
    return job;
  }

  /** Page text plus font. fontReady=false means show text_uthmani with the Hafs font instead. */
  async function loadRenderablePage(page) {
    const p = clampPage(page);
    const [verses, fontReady] = await Promise.all([getPage(p), loadPageFont(p)]);
    return { page: p, verses, fontReady };
  }

  function prefetch(pages) {
    pages
      .filter((p) => p >= 1 && p <= PAGE_COUNT)
      .forEach((p) => {
        loadRenderablePage(p).catch(() => {});
      });
  }

  /** Translation text for every verse on a page: Map verse_key -> text. */
  async function getPageTranslation(page, edition) {
    const p = clampPage(page);
    const key = `${edition}:${p}`;
    if (translationCache.has(key)) return translationCache.get(key);
    const data = await fetchJson(`https://api.alquran.cloud/v1/page/${p}/${encodeURIComponent(edition)}`);
    if (data?.code !== 200 || !Array.isArray(data.data?.ayahs)) throw new Error('translation');
    const map = new Map();
    for (const ayah of data.data.ayahs) {
      map.set(`${ayah.surah.number}:${ayah.numberInSurah}`, ayah.text);
    }
    const out = { map, editionName: data.data.edition?.englishName || data.data.edition?.name || edition };
    translationCache.set(key, out);
    if (translationCache.size > 40) translationCache.delete(translationCache.keys().next().value);
    return out;
  }

  async function searchVerses(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    const data = await fetchJson(`https://api.quran.com/api/v4/search?q=${encodeURIComponent(q)}&size=20&page=0`);
    return (data.search?.results || []).map((r) => ({
      verseKey: r.verse_key,
      text: r.text || '',
      translation: r.translations?.[0]?.text || '',
    }));
  }

  window.MushafBookData = {
    PAGE_COUNT,
    clampPage,
    parseKey,
    compareKeys,
    loadIndex,
    pageForAyah,
    pageMeta,
    getPage,
    loadPageFont,
    pageFontFamily,
    loadRenderablePage,
    prefetch,
    getPageTranslation,
    searchVerses,
  };
})();
