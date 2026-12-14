// @ts-check
const { test, expect } = require('@playwright/test');

/** Page numbers in the slots and the first verse key on the right-hand page. */
async function spread(page) {
  return page.evaluate(() => ({
    page: window.MushafBook.page,
    slots: [...document.querySelectorAll('.mb-slot > .mb-paper')].map((p) => Number(p.dataset.page)),
    firstKey: document.querySelector('.mb-slot--right .mb-w')?.getAttribute('data-v') || null,
  }));
}

/** Controls auto-hide while reading; bring them back before using the toolbar. */
async function controls(page) {
  await page.evaluate(() => window.MushafBook.showChrome());
}

async function waitForBook(page) {
  await page.waitForFunction(
    () =>
      document.body.classList.contains('book-view') &&
      !!document.querySelector('.mb-slot--right .mb-w') &&
      !document.getElementById('appStartupSplash'),
    null,
    { timeout: 60_000 },
  );
}

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

test('opens on the closed cover, then the last page read', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('quran_book_page', '51'));
  await page.goto('/');
  const cover = page.locator('.mb-closed');
  await expect(cover).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.mb-closed-hint')).toContainText('page 51');
  await cover.click();
  await expect(cover).toHaveCount(0);
  await waitForBook(page);
  expect(await spread(page)).toEqual({ page: 51, slots: [51, 52], firstKey: '3:10' });
});

test('turns pages forward and back with keys, taps and the toolbar', async ({ page }) => {
  await page.goto('/?page=3');
  await waitForBook(page);
  expect(await spread(page)).toEqual({ page: 3, slots: [3, 4], firstKey: '2:6' });

  await page.locator('.mb-pages').focus();
  await page.keyboard.press('ArrowLeft'); // next page in a right-bound mushaf
  await expect.poll(async () => (await spread(page)).page).toBe(5);
  expect((await spread(page)).slots).toEqual([5, 6]);
  expect((await spread(page)).firstKey).toBe('2:25');

  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await spread(page)).firstKey).toBe('2:6');

  await controls(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect.poll(async () => (await spread(page)).page).toBe(5);
  await controls(page);
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect.poll(async () => (await spread(page)).page).toBe(3);
});

test('a corner drag turns the page with the fold', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?page=3');
  await waitForBook(page);
  const box = await page.locator('.mb-pages').boundingBox();
  if (!box) throw new Error('no book');
  await page.mouse.move(box.x + box.width * 0.03, box.y + box.height * 0.95);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.8, { steps: 8 });
  await expect(page.locator('.mb-fold')).toHaveCount(1);
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.85, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await spread(page)).page).toBe(5);
  await expect(page.locator('.mb-fold')).toHaveCount(0);
});

test('surah, juz and verse navigation land on the right page', async ({ page }) => {
  await page.goto('/?page=1');
  await waitForBook(page);

  await controls(page);
  await page.getByRole('button', { name: 'Contents: surahs, juz, pages' }).click();
  await page.getByRole('button', { name: /^18 Al-Kahf/ }).click();
  await expect.poll(async () => (await spread(page)).page).toBe(293);

  await controls(page);
  await page.getByRole('button', { name: 'Contents: surahs, juz, pages' }).click();
  await page.getByRole('tab', { name: 'Juz' }).click();
  await page.getByRole('button', { name: 'Juz 30, page 582' }).click();
  await expect.poll(async () => (await spread(page)).slots).toEqual([581, 582]);

  await controls(page);
  await page.getByRole('button', { name: 'Contents: surahs, juz, pages' }).click();
  await page.getByRole('tab', { name: 'Go to' }).click();
  await page.getByLabel('Surah and verse, like 2:255').fill('2:255');
  await page.getByLabel('Surah and verse, like 2:255').press('Enter');
  await expect.poll(async () => (await spread(page)).slots).toEqual([41, 42]);
  await expect(page.locator('.mb-w.is-selected[data-v="2:255"]').first()).toBeVisible();
});

test('verse menu plays audio, highlights the verse and saves a bookmark that survives reload', async ({ page }) => {
  await page.goto('/?page=3');
  await waitForBook(page);
  const word = page.locator('.mb-slot--right .mb-w[data-v="2:6"]').first();
  await word.click();
  const menu = page.getByRole('menu', { name: 'Verse actions' });
  await expect(menu).toBeVisible();

  await menu.getByRole('button', { name: 'Play from this verse' }).click();
  await expect(page.locator('#quranAudio')).toHaveAttribute('src', /\/13\.mp3$/, { timeout: 20_000 }); // 2:6 = ayah 13
  await expect(page.locator('#audioPlayerBar')).not.toHaveClass(/player-hidden/);
  await expect(page.locator('.mb-w.is-playing[data-v="2:6"]').first()).toBeVisible();
  await page.locator('#btnCloseAudioPlayer').click();

  await word.click();
  await menu.getByRole('button', { name: 'Bookmark' }).click();
  await page.locator('#bookmarkNoteInput').fill('e2e');
  await page.locator('#btnSaveBookmarkNote').click();
  await expect(page.locator('.mb-slot--right .mb-ribbon')).toHaveCount(1);

  await page.goto('/');
  await page.locator('.mb-closed').click();
  await waitForBook(page);
  expect((await spread(page)).page).toBe(3);
  await expect(page.locator('.mb-w.is-bookmarked[data-v="2:6"]').first()).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('quran_bookmarks_v2') || '[]'));
  expect(saved.map((b) => b.verseKey)).toContain('2:6');
});

test('translation drawer lists every verse on the spread', async ({ page }) => {
  await page.goto('/?page=3');
  await waitForBook(page);
  await controls(page);
  await page.getByRole('button', { name: 'Translation' }).first().click();
  const items = page.locator('.mb-tr-item');
  await expect(items.first()).toBeVisible({ timeout: 30_000 });
  const keys = await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-v')));
  expect(keys[0]).toBe('2:6');
  expect(keys.at(-1)).toBe('2:24');
  expect(keys).toHaveLength(19);
});

test('tafsir opens from a verse and steps into the next surah', async ({ page }) => {
  await page.goto('/?page=1');
  await waitForBook(page);
  await page.locator('.mb-slot--right .mb-w[data-v="1:7"]').first().click();
  await page.getByRole('menu', { name: 'Verse actions' }).getByRole('button', { name: 'Tafsir' }).click();
  await expect(page.locator('#tafsirSheetModal')).not.toHaveClass(/hidden/);
  await expect(page.locator('#tafsirSheetAyahLabel')).toHaveText('Al-Faatiha · Ayah 7');
  await expect(page.locator('#tafsirSheetContent')).not.toBeEmpty({ timeout: 30_000 });
  await page.locator('#tafsirSheetNext').click();
  await expect(page.locator('#tafsirSheetAyahLabel')).toHaveText('Al-Baqara · Ayah 1');
});

test('search finds a verse and opens its page', async ({ page }) => {
  await page.goto('/?page=1');
  await waitForBook(page);
  await controls(page);
  await page.getByRole('button', { name: 'Search the Quran' }).click();
  const box = page.getByLabel('Search the Quran').last();
  await box.fill('Throne');
  const hit = page.locator('.mb-drawer.is-open .mb-row').filter({ hasText: /^\d+:\d+/ }).first();
  await expect(hit).toBeVisible({ timeout: 30_000 });
  const key = (await hit.locator('b').innerText()).trim();
  await hit.click();
  const [s, a] = key.split(':').map(Number);
  const expected = await page.evaluate(([x, y]) => window.MushafBookData.pageForAyah(x, y), [s, a]);
  await expect.poll(async () => (await spread(page)).slots).toContain(expected);
  await expect(page.locator(`.mb-w.is-selected[data-v="${key}"]`).first()).toBeVisible();
});

test('reading view switches to the scroll reader and back, keeping the surah', async ({ page }) => {
  await page.goto('/?page=295');
  await waitForBook(page);
  await controls(page);
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await page.locator('#readingViewSelect').selectOption('scroll');
  await page.waitForFunction(() => !document.body.classList.contains('book-view') && document.getElementById('surahSelect')?.value === '18', null, {
    timeout: 60_000,
  });
  await expect(page.locator('.verse-play-btn').first()).toBeVisible({ timeout: 60_000 });
  await page.locator('#btnOpenMoreMenu').click();
  await page.locator('#btnMenuReadingOptions').click();
  await page.locator('#readingViewSelect').selectOption('book');
  await waitForBook(page);
  // Back in the book at Al-Kahf (the scroll reader keeps the surah).
  expect(await page.evaluate(() => window.MushafBook.page)).toBe(293);
});

test('the toolbar still works after a dialog closes', async ({ page }) => {
  await page.goto('/?page=3');
  await waitForBook(page);
  await controls(page);
  await page.getByRole('button', { name: 'Bookmarks' }).click();
  await expect(page.locator('#bookmarksModal')).not.toHaveClass(/hidden/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#bookmarksModal')).toHaveClass(/hidden/);
  await expect(page.locator('#closeBookmarksModal')).not.toHaveClass(/hidden/);
  await expect(page.locator('#mushafBook')).not.toHaveAttribute('inert', '');
  await controls(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect.poll(async () => (await spread(page)).page).toBe(5);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('shows one page and turns by tapping the left side', async ({ page }) => {
    await page.goto('/?page=10');
    await waitForBook(page);
    expect(await page.evaluate(() => window.MushafBook.layout)).toBe('single');
    expect((await spread(page)).slots).toEqual([10]);
    const box = await page.locator('.mb-pages').boundingBox();
    if (!box) throw new Error('no book');
    await page.mouse.click(box.x + box.width * 0.08, box.y + box.height * 0.04);
    await expect.poll(async () => (await spread(page)).page).toBe(11);
    const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollW).toBeLessThanOrEqual(390);
  });

  test('controls hide while reading and a tap in the middle brings them back', async ({ page }) => {
    await page.goto('/?page=10');
    await waitForBook(page);
    const root = page.locator('#mushafBook');
    await expect(root).toHaveClass(/is-immersive/, { timeout: 8_000 });
    const box = await page.locator('.mb-pages').boundingBox();
    if (!box) throw new Error('no book');
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(root).not.toHaveClass(/is-immersive/);
    await expect(page.getByRole('button', { name: 'More options' })).toBeVisible();
  });

  test('overflow menu reaches bookmarks, settings and night reading', async ({ page }) => {
    await page.goto('/?page=10');
    await waitForBook(page);
    await controls(page);
  await page.getByRole('button', { name: 'More options' }).click();
    const menu = page.getByRole('menu', { name: 'More options' });
    await menu.getByRole('button', { name: 'Night reading' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await controls(page);
  await page.getByRole('button', { name: 'More options' }).click();
    await menu.getByRole('button', { name: 'Bookmarks' }).click();
    await expect(page.locator('#bookmarksModal')).not.toHaveClass(/hidden/);
    await page.locator('#closeBookmarksModal').click();
    await controls(page);
  await page.getByRole('button', { name: 'More options' }).click();
    await menu.getByRole('button', { name: 'Settings' }).click();
    await expect(page.locator('#readingOptionsModal')).not.toHaveClass(/hidden/);
    await expect(page.locator('#readingTurnBlock')).toBeVisible();
  });
});
