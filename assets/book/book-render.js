/**
 * Mushaf book: page renderer. Turns page data (from book-data.js) into the DOM of one paper page:
 * header, ornamental frame, 15 mushaf lines (surah banners, Bismillah, words, ayah markers), page number.
 * It never edits Quran text: glyph codes and Uthmani strings are inserted as text nodes, unchanged.
 */
(function () {
  const Data = () => window.MushafBookData;

  // The Bismillah line above each surah (except Al-Fatiha, where it is ayah 1, and At-Tawbah, which has
  // none) shows verse 1:1 text_uthmani exactly as Quran.com returns it; the index script stores it.
  const SURAHS_WITHOUT_BISMILLAH_LINE = new Set([1, 9]);

  const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  function toArabicDigits(n) {
    return String(n).replace(/\d/g, (d) => AR_DIGITS[d]);
  }

  function el(tag, className, attrs) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    return node;
  }

  function surahOf(verseKey) {
    return parseInt(String(verseKey).split(':')[0], 10);
  }

  function linesOnPage(page, verses) {
    let max = 0;
    for (const v of verses) for (const w of v.words) max = Math.max(max, w.line_number || 0);
    if (page <= 2) return 8;
    return Math.max(15, max);
  }

  /** Rows of the page: words lines, surah banners, Bismillah lines and blanks, in mushaf order. */
  function buildRows(page, verses) {
    const lineMap = new Map();
    for (const verse of verses) {
      for (const word of verse.words) {
        if (!lineMap.has(word.line_number)) lineMap.set(word.line_number, []);
        lineMap.get(word.line_number).push({ word, verse });
      }
    }
    const total = linesOnPage(page, verses);
    const rows = [];
    for (let line = 1; line <= total; line += 1) {
      if (lineMap.has(line)) {
        rows.push({ line, type: 'words', items: lineMap.get(line) });
        continue;
      }
      let next = line + 1;
      while (next <= total && !lineMap.has(next)) next += 1;
      if (next > total) {
        // Empty lines at the end of a page hold the banner (and Bismillah) of the next surah.
        const lastVerse = verses[verses.length - 1];
        const nextSurah = surahOf(lastVerse.verse_key) + 1;
        const prevRow = rows[rows.length - 1];
        if (prevRow?.type === 'surah' && !SURAHS_WITHOUT_BISMILLAH_LINE.has(prevRow.surah)) {
          rows.push({ line, type: 'bismillah' });
        } else if (nextSurah <= 114 && prevRow?.type !== 'surah') {
          rows.push({ line, type: 'surah', surah: nextSurah });
        } else {
          rows.push({ line, type: 'blank' });
        }
        continue;
      }
      const surah = surahOf(lineMap.get(next)[0].verse.verse_key);
      const bismillahSlot = next === line + 1 && !SURAHS_WITHOUT_BISMILLAH_LINE.has(surah);
      const prevRow = rows[rows.length - 1];
      if (bismillahSlot && (prevRow?.type === 'surah' || line === 1)) {
        rows.push({ line, type: 'bismillah' });
      } else {
        rows.push({ line, type: 'surah', surah });
      }
    }
    return rows;
  }

  function surahMeta(host, n) {
    return host?.getSurahs?.()?.find((s) => s.number === n) || null;
  }

  function surahBanner(host, surah) {
    const meta = surahMeta(host, surah);
    const row = el('div', 'mb-line mb-line--surah', { 'data-surah-start': surah });
    const banner = el('div', 'mb-surah-banner');
    const name = el('span', 'mb-surah-name', { 'aria-hidden': 'true' });
    name.textContent = String(surah).padStart(3, '0');
    const label = el('span', 'mb-sr');
    label.textContent = meta ? `Surah ${meta.englishName} (${meta.number})` : `Surah ${surah}`;
    const info = el('span', 'mb-surah-info', { 'aria-hidden': 'true' });
    if (meta) {
      info.innerHTML = '';
      const left = el('span', 'mb-surah-info-l');
      left.textContent = `آياتها ${toArabicDigits(meta.numberOfAyahs)}`;
      const right = el('span', 'mb-surah-info-r');
      right.textContent = meta.revelationType === 'Medinan' ? 'مدنية' : 'مكية';
      info.append(right, left);
    }
    banner.append(name, label, info);
    row.append(banner);
    return row;
  }

  function bismillahRow(text) {
    const row = el('div', 'mb-line mb-line--bismillah', { lang: 'ar' });
    row.textContent = text || '';
    return row;
  }

  function wordsRow(row, fontReady) {
    const line = el('div', 'mb-line mb-line--words', { 'data-line': row.line, 'aria-hidden': 'true' });
    for (const { word, verse } of row.items) {
      const isEnd = word.char_type_name === 'end';
      const span = el('span', isEnd ? 'mb-w mb-w--end' : 'mb-w', {
        'data-v': verse.verse_key,
        'data-pos': word.position,
      });
      span.textContent = fontReady ? word.code_v2 : word.text_uthmani || '';
      line.append(span);
    }
    return line;
  }

  /** Screen readers get the Uthmani text of what is printed on this page. */
  function srText(verses) {
    const box = el('div', 'mb-sr', { lang: 'ar', dir: 'rtl' });
    for (const v of verses) {
      const p = el('p');
      const words = v.words.filter((w) => w.char_type_name !== 'end').map((w) => w.text_uthmani);
      p.textContent = `${words.join(' ')} (${v.verse_key})`;
      box.append(p);
    }
    return box;
  }

  function headerFor(host, verses, page) {
    const head = el('header', 'mb-page-head', { 'aria-hidden': 'true' });
    const surahs = [...new Set(verses.map((v) => surahOf(v.verse_key)))];
    const juz = verses[0]?.juz_number;
    const s = el('span', 'mb-head-surah');
    s.textContent = surahs
      .map((n) => surahMeta(host, n)?.name || `سورة ${toArabicDigits(n)}`)
      .join(' · ');
    const j = el('span', 'mb-head-juz');
    j.textContent = juz ? `الجزء ${toArabicDigits(juz)}` : '';
    // Odd (right-hand) pages carry the surah name on the outer (right) corner, even pages on the left.
    if (page % 2 === 1) head.append(s, j);
    else head.append(j, s);
    return head;
  }

  /**
   * Builds the full page. Returns the .mb-paper element ready to place into a page slot.
   * opts: { host, fontReady, side: 'right'|'left'|'single' }
   */
  function buildPage(page, verses, opts = {}) {
    const { host, fontReady = true } = opts;
    const paper = el('div', 'mb-paper', { 'data-page': page });
    if (page <= 2) paper.classList.add('mb-paper--opening');
    const inner = el('div', 'mb-paper-inner');
    inner.append(headerFor(host, verses, page));

    const frame = el('div', 'mb-frame');
    const lines = el('div', fontReady ? 'mb-lines' : 'mb-lines mb-lines--fallback', {
      dir: 'rtl',
      lang: 'ar',
    });
    if (fontReady) lines.style.fontFamily = `'${Data().pageFontFamily(page)}', 'UthmanicHafs', serif`;
    for (const row of buildRows(page, verses)) {
      if (row.type === 'words') lines.append(wordsRow(row, fontReady));
      else if (row.type === 'surah') lines.append(surahBanner(host, row.surah));
      else if (row.type === 'bismillah') lines.append(bismillahRow(opts.bismillah));
      else lines.append(el('div', 'mb-line mb-line--blank', { 'aria-hidden': 'true' }));
    }
    lines.style.setProperty('--rows', String(lines.children.length));
    frame.append(lines);
    inner.append(frame);

    const num = el('footer', 'mb-page-num');
    const numText = el('span', null, { 'aria-hidden': 'true' });
    numText.textContent = toArabicDigits(page);
    const numSr = el('span', 'mb-sr');
    numSr.textContent = `Page ${page}`;
    num.append(numText, numSr);
    inner.append(num);
    inner.append(srText(verses));
    paper.append(inner);
    return paper;
  }

  /**
   * Sizes the text so every line fits the frame width and all rows fit the height,
   * then justifies full lines and centres short ones (as printed).
   */
  function fitPage(paper) {
    const lines = paper.querySelector('.mb-lines');
    if (!lines) return;
    const rows = lines.children.length || 15;
    const frame = lines.parentElement;
    const fcs = getComputedStyle(frame);
    // Content box of the frame (clientWidth includes the frame padding).
    const W = frame.clientWidth - (parseFloat(fcs.paddingLeft) || 0) - (parseFloat(fcs.paddingRight) || 0);
    const H = frame.clientHeight - (parseFloat(fcs.paddingTop) || 0) - (parseFloat(fcs.paddingBottom) || 0);
    if (!W || !H) return;
    const opening = paper.classList.contains('mb-paper--opening');
    const rowH = opening ? Math.min(H / rows, (H / 15) * 1.25) : H / rows;
    lines.style.setProperty('--row-h', `${rowH}px`);

    const wordLines = [...lines.querySelectorAll('.mb-line--words')];
    const REF = 100;
    lines.style.fontSize = `${REF}px`;
    lines.classList.add('is-measuring');
    const widths = wordLines.map((l) => l.offsetWidth);
    lines.classList.remove('is-measuring');
    const maxW = Math.max(1, ...widths);
    const usableW = W * (opening ? 0.88 : 0.99);
    const heightFactor = lines.classList.contains('mb-lines--fallback') ? 1.9 : 1.62;
    const fsW = (REF * usableW) / maxW;
    const fsH = rowH / heightFactor;
    const fs = Math.max(8, Math.min(fsW, fsH));
    lines.style.fontSize = `${fs}px`;
    const textW = (maxW * fs) / REF;
    lines.style.setProperty('--text-w', `${Math.min(W, opening ? textW : Math.max(textW, W * 0.86))}px`);
    wordLines.forEach((line, i) => {
      const natural = (widths[i] * fs) / REF;
      const short = opening || natural < textW * 0.8;
      line.classList.toggle('is-centered', short);
    });
    paper.dataset.fitted = `${W}x${H}`;
  }

  window.MushafBookRender = { buildPage, fitPage, buildRows, toArabicDigits };
})();
