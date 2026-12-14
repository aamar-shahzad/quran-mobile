# Quran

PWA Quran reader with translations, tafsir, recitation, bookmarks, and azkar. The service worker caches the app shell and pages or audio you have already opened.

**Live:** https://aamar-shahzad.github.io/quran-mobile/

**Hadith app:** https://aamar-shahzad.github.io/hadith-mobile/

## Mushaf book (default view)

The app opens on a closed hardcover mushaf. Tap the cover to open it at the page you last read.
The book is the 604-page Madani mushaf (King Fahd Complex print, Hafs), drawn as a 3D open book:
two pages on wide screens, one page on phones and portrait tablets.

- **Turn pages** like a printed mushaf (bound on the right): tap the left page or swipe right for
  the next page, tap the right page or swipe left to go back. Drag a page corner to turn it by hand.
  Keys: ← next, → previous, Home, End.
- **Tap a verse** (or long-press it anywhere) for Play (recitation continues from that verse), Tafsir,
  Meaning (translation), Save (bookmark with a note), Copy and Link. On phones the outer quarter of the
  page always turns the page.
- **Controls fade away while you read.** Move the mouse, press Tab, or tap the middle of the page to
  bring them back. On phones the toolbar sits at the bottom, within thumb reach.
- **Toolbar:** contents (surahs, juz, go to page or verse, search), page arrows, play or pause,
  bookmark, bookmarks list, translation drawer, night reading, settings and the app menu.
  While a verse is recited it is highlighted, and the book turns to the next page by itself.
- **Reading options → Reading view** switches back to the scroll reader (by ayah or Indo-Pak 15-line).
  **Page turning** chooses between the realistic paper fold and simple page swaps.
- Deep links: `?page=1..604` opens that book page, `?surah=2&ayah=255` opens the verse,
  `?play=1` starts recitation, `?view=scroll` or `?view=book` picks the view.
- The last page read and bookmarks are saved on the device.

### Book text and its sources

| What | Source |
| --- | --- |
| Page text and line layout | Quran.com API v4 `verses/by_page?mushaf=1` (QPC V2 glyph codes, word `line_number`) |
| Page fonts | QPC V2 per-page fonts from `verses.quran.foundation` (the glyph codes only render with these) |
| Copy, search and screen-reader text | `text_uthmani` from the same API response |
| Bismillah line | Verse 1:1 `text_uthmani` from Quran.com, stored in the page index by the build script |
| Translation drawer | Al Quran Cloud `/v1/page/{page}/{edition}` (same 604 pages) |
| Page index (surah, juz and verse → page) | `assets/book/madani-index.json`, built from the Quran.com API |

No Quran text is typed into the code or changed: the book shows the strings as the API returns them.
`node scripts/build-madani-index.mjs` rebuilds the index and checks the data: 6236 verses, each once,
in order, on 604 pages, with 114 surahs and 30 juz. Verse counts are cross-checked against Al Quran Cloud.
`node scripts/build-madani-index.mjs --check` compares the committed index with the API.

## Offline use

- On install, the service worker tries to cache `index.html`, the manifest, app scripts/CSS, home-screen icons (192, 512, maskable, Apple touch), and the pinned Phosphor icon script (each request times out after a few seconds so install does not hang).
- Surah text, tafsir, and audio are cached as you open them. Opening a surah once while online usually makes that surah readable offline later.
- Indo-Pak mushaf pages prefetch the previous and next page in the background after each load.
- If the network is slow, navigation falls back to the cached shell instead of waiting indefinitely. When online, the app checks for updates on load and when you return to the tab; tap **Update** on the banner if shown.

## Mushaf (Indo-Pak)

- **Reading options → Indo-Pak mushaf (15-line)** switches to 610-page layout from Quran.com (`text_indopak_nastaleeq`).
- Swipe **right** for the next page, **left** for previous (RTL turn). Nav buttons match: ← next, → previous.
- Share a mushaf page with `?page=134`: in the scroll reader it opens the Indo-Pak layout; in the
  mushaf book it opens Madani page 134.
- **Reading options → Download surah pages for offline** caches every mushaf page that contains the current surah (within cache limits).

## Background audio

- Lock screen shows surah name, ayah number, reciter, and a short English translation line when available (Arabic ayah text otherwise). Artwork uses the app icon.
- Lock-screen **play / pause / next / previous** and **±15s seek** (where supported) use the Media Session API while recitation is playing.
- Switching between **Indo-Pak mushaf** and **by ayah** (Reading options → Script) keeps the same ayah playing when possible; mushaf opens the page for that ayah.
- **Continue listening:** long-press the home-screen icon → _Continue_ (Android), or open `?play=last`.
- Deep links (`?surah=`, `?ayah=`, `?page=`, `?play=1`) still work if you bookmark or share a URL yourself.

## Data sources (authentic APIs)

| Content             | Provider                                            | Notes                                                                |
| ------------------- | --------------------------------------------------- | -------------------------------------------------------------------- |
| Arabic Quran text   | [Al Quran Cloud](https://alquran.cloud/)            | Hafs Uthmani (`quran-uthmani`) and other catalog editions            |
| Indo-Pak Naskh      | [Quran.com API](https://quran.com)                  | Ayah mode + **15-line mushaf** (610 pages, `text_indopak_nastaleeq`) |
| English translation | Al Quran Cloud `en.sahih`                           | Sahih International                                                  |
| Tafsir              | [Quran.com API](https://quran.com) + Al Quran Cloud | Ibn Kathir, Jalalayn, Muyassar, etc.                                 |
| Audio               | [Islamic Network CDN](https://islamic.network)      | Per-ayah recitation MP3                                              |
| Word-by-word        | Quran.com API                                       | Uthmani + English gloss                                              |
| Azkar               | In-app (referenced)                                 | Hisn al-Muslim / Bukhari-Muslim refs — not API                       |

In the app: **All reading modes** use one **vertical scroll**: ayah editions load surah sections as you scroll; **Indo-Pak 610-page mushaf** loads pages the same way (sticky page labels). Surah picker and prev/next **jump** within the scroll. Page-turn swipe is off for mushaf — scroll up/down instead.

**More** → _Reading options_ for script, **appearance** (light/dark/system), text size, reciter, and translation. Changing **script** or **translation** reloads the app with the splash screen so mushaf ↔ ayah layouts apply cleanly (same surah/ayah and playback resume when possible). On phones, **Tafsir** opens in a bottom sheet (swipe-friendly scroll, prev/next ayah, Close) so long commentary does not bury the ayah list. **More** → _Data sources_ for the full list.

**Simple by design:** Home screen is read + listen (play on ayah or mushaf). Meaning lives in **Tafsir** when you need it — not a wall of English under every Indo-Pak ayah unless you turn that on in Reading options.

## Install

Open the live link on your phone → **More** → _Share & install_ → Add to Home Screen (iOS Safari) or Install app (Android Chrome).

On first open, a splash screen shows while the surah list and reader load (matches light/dark theme). The installed PWA uses the same icon and background colors from the manifest.

On Android/desktop Chrome, an **Install** bar may appear when the app is installable; tap it to run the native install dialog. You can also use **More → Share & install → Install app**.

If you also install the **Hadith** PWA from the same GitHub Pages account, give each app a **unique home-screen icon** and reinstall after manifest updates so iOS does not tie lock-screen audio to the wrong app. Both apps now use distinct PWA `id` values in their manifests.

Serve the repo root locally (`python3 -m http.server 8080`); manifest scope is `./` so install and shortcuts work at `http://127.0.0.1:8080/` and on GitHub Pages.

## Local preview

```bash
npm ci && npm run build:css
python3 -m http.server 8080
```

After changing Tailwind **utility classes** in `index.html`, run `npm run build:css` and commit `assets/app.css`. iOS/Android platform styling (blur bars, sheets, player) lives in the inline `<style>` block in `index.html` under `html[data-platform="ios"]` / `android` — edit there when tuning native feel.

```bash
npm run test:e2e
```

Runs the Playwright tests: the scroll reader smoke test (load, play first ayah, assert audio URL) and the
book tests in `e2e/book.spec.js` (cover, page turns by key, tap and corner drag, surah, juz and verse
navigation, audio highlight, bookmarks across reload, translation drawer, phone layout).

## Reader cache

**Reading options** shows how many surah views and mushaf pages are stored on device (IndexedDB). **Clear saved reader cache** removes them; in-memory cache for the current session is cleared too.

## Icons

Custom open-book app icons in `icons/` (192, 512, maskable, Apple touch). See `icons/CREDITS.txt`.
