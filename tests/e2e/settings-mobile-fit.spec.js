import { authedTest as test, expect } from '../fixtures/mockSupabase.js';

// Regression: the settings cards sat in a grid whose column grew to its widest
// child, so the three-way speed control made EVERY card 384px wide. On a 360px
// phone the ends of the sentences were cut off, with no way to scroll to them
// (the page wrapper hides its overflow).
for (const width of [320, 360, 390]) {
  test.describe('Settings fits a ' + width + 'px phone', () => {
    test.use({ viewport: { width, height: 740 } });

    test('nothing is cut off at the right edge', async ({ page }) => {
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
      await expect(page.getByRole('group', { name: 'Audio speed' })).toBeVisible();

      const past = await page.evaluate(() => [...document.querySelectorAll('main *')]
        .filter(el => el.getBoundingClientRect().right > window.innerWidth + 1)
        .map(el => el.textContent.trim().slice(0, 40)));
      expect(past).toEqual([]);
    });
  });
}
