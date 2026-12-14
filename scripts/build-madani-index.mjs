#!/usr/bin/env node
/**
 * Builds assets/book/madani-index.json: a small lookup table for the 604-page Madani mushaf
 * (King Fahd Complex, Hafs, Quran.com mushaf id 1 / QPC V2).
 *
 * Source: https://api.quran.com/api/v4/verses/by_page/{page}?mushaf=1 (Quran.com / Quran Foundation).
 * The index holds only verse keys, page, juz and hizb numbers. No Quran text is stored here;
 * the book fetches the authentic page text and per-page QPC fonts at runtime.
 *
 * It also checks the data: 6236 verses, every verse once, in mushaf order, 114 surahs, 30 juz.
 * Usage: node scripts/build-madani-index.mjs [--check]   (--check compares with the committed file)
 */
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'assets', 'book', 'madani-index.json');
const PAGES = 604;
const CONCURRENCY = 4;
const TIMEOUT_MS = 20000;


async function fetchJson(url) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === 4) throw new Error(`${url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 600 * attempt));
    }
  }
  return null;
}

async function fetchPage(page) {
  const verses = [];
  let apiPage = 1;
  for (;;) {
    const url =
      `https://api.quran.com/api/v4/verses/by_page/${page}?mushaf=1&words=true&word_fields=line_number` +
      `&fields=juz_number,hizb_number&per_page=50&page=${apiPage}`;
    const data = await fetchJson(url);
    verses.push(...(data.verses || []));
    const next = data.pagination?.next_page;
    if (!next) break;
    apiPage = next;
  }
  const lines = new Set();
  for (const v of verses) for (const w of v.words || []) if (w.line_number) lines.add(w.line_number);
  return { page, verses, maxLine: Math.max(...lines) };
}

async function main() {
  const results = new Array(PAGES);
  let next = 1;
  async function worker() {
    while (next <= PAGES) {
      const page = next;
      next += 1;
      results[page - 1] = await fetchPage(page);
      if (page % 50 === 0) process.stderr.write(`page ${page}\n`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  // Integrity checks.
  const errors = [];
  const seen = [];
  for (const { page, verses } of results) {
    if (!verses.length) errors.push(`page ${page}: no verses`);
    for (const v of verses) seen.push(v.verse_key);
  }
  // Reference verse counts from a second, independent source (Al Quran Cloud surah list).
  const surahList = await fetchJson('https://api.alquran.cloud/v1/surah');
  const counts = surahList.data.map((s) => s.numberOfAyahs);
  if (counts.length !== 114) errors.push(`reference surah list has ${counts.length} surahs`);
  const expected = [];
  counts.forEach((count, i) => {
    for (let a = 1; a <= count; a += 1) expected.push(`${i + 1}:${a}`);
  });
  if (seen.length !== 6236) errors.push(`verse count ${seen.length}, expected 6236`);
  if (expected.length !== 6236) errors.push('reference counts wrong');
  for (let i = 0; i < Math.max(seen.length, expected.length); i += 1) {
    if (seen[i] !== expected[i]) {
      errors.push(`order mismatch at ${i}: got ${seen[i]}, expected ${expected[i]}`);
      break;
    }
  }

  const pages = results.map(({ page, verses, maxLine }) => ({
    p: page,
    f: verses[0].verse_key,
    l: verses.at(-1).verse_key,
    j: verses[0].juz_number,
    h: verses[0].hizb_number,
    n: maxLine,
  }));
  const surahStart = {};
  const juzStart = {};
  for (const { page, verses } of results) {
    for (const v of verses) {
      const [s, a] = v.verse_key.split(':').map(Number);
      if (a === 1 && !surahStart[s]) surahStart[s] = page;
      if (!juzStart[v.juz_number]) juzStart[v.juz_number] = { page, key: v.verse_key };
    }
  }
  if (Object.keys(surahStart).length !== 114) errors.push(`surah starts ${Object.keys(surahStart).length}`);

  // Run the book's own row builder over every page: each surah gets exactly one banner, placed right
  // before its first verse (same page or the end of the previous page), followed by a Bismillah line
  // except for Al-Fatiha (where it is verse 1) and At-Tawbah (which has none). No unexplained blank lines.
  const sandbox = { window: {}, document: {} };
  runInNewContext(await readFile(join(ROOT, 'assets', 'book', 'book-render.js'), 'utf8'), sandbox);
  const { buildRows } = sandbox.window.MushafBookRender;
  const flat = [];
  for (const { page, verses } of results) {
    const rows = buildRows(page, verses.map((v) => ({ verse_key: v.verse_key, words: v.words.map((w) => ({ line_number: w.line_number })) })));
    for (const r of rows) {
      if (r.type === 'words') {
        const first = r.items[0].verse.verse_key;
        flat.push({ type: 'words', page, key: first });
      } else flat.push({ type: r.type, page, surah: r.surah });
    }
  }
  const banners = flat.filter((r) => r.type === 'surah');
  if (banners.length !== 114) errors.push(`surah banners: ${banners.length}, expected 114`);
  const bism = flat.filter((r) => r.type === 'bismillah').length;
  if (bism !== 112) errors.push(`bismillah lines: ${bism}, expected 112`);
  const blanks = flat.filter((r) => r.type === 'blank');
  if (blanks.length) errors.push(`blank lines on pages ${blanks.map((b) => b.page).join(', ')}`);
  flat.forEach((r, i) => {
    if (r.type !== 'surah') return;
    const after = flat[i + 1];
    const wantBism = r.surah !== 1 && r.surah !== 9;
    const firstWords = wantBism ? flat[i + 2] : after;
    if (wantBism && after?.type !== 'bismillah') errors.push(`surah ${r.surah}: no Bismillah after its banner (page ${r.page})`);
    if (!firstWords || firstWords.type !== 'words' || !String(firstWords.key).startsWith(`${r.surah}:`)) {
      errors.push(`surah ${r.surah}: banner on page ${r.page} is not followed by its first verse`);
    }
  });
  flat.forEach((r, i) => {
    if (r.type === 'bismillah' && flat[i - 1]?.type !== 'surah') errors.push(`stray Bismillah on page ${r.page}`);
  });

  // Bismillah line text: verse 1:1 as Quran.com sends it (the book shows this exact string).
  const v11 = await fetchJson('https://api.quran.com/api/v4/verses/by_key/1:1?fields=text_uthmani');
  const bismillah = v11.verse?.text_uthmani;
  if (!bismillah) errors.push('could not read 1:1 text_uthmani');
  if (Object.keys(juzStart).length !== 30) errors.push(`juz starts ${Object.keys(juzStart).length}`);

  if (errors.length) {
    console.error('Integrity check FAILED:\n' + errors.join('\n'));
    process.exit(1);
  }

  const out = {
    source: 'api.quran.com/api/v4 verses/by_page mushaf=1 (QPC V2, 604-page Madani mushaf, Hafs)',
    verses: 6236,
    pages,
    surahStart,
    juzStart,
    bismillah,
  };
  const json = JSON.stringify(out) + '\n';
  if (process.argv.includes('--check')) {
    const current = await readFile(OUT, 'utf8');
    const a = JSON.parse(current);
    const b = JSON.parse(json);
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      console.error('assets/book/madani-index.json differs from the API. Re-run without --check.');
      process.exit(1);
    }
    console.log('OK: 6236 verses in order on 604 pages, 114 surahs, 30 juz, 114 banners, 112 Bismillah lines; index matches the API.');
    return;
  }
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, json);
  console.log(`OK: 6236 verses in order on 604 pages, 114 surahs, 30 juz, 114 banners, 112 Bismillah lines. Wrote ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
