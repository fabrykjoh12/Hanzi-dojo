import { authedTest as test, expect } from '../fixtures/mockSupabase.js';
import { StudyPage } from '../pages/StudyPage.js';

// Regression: on a phone the whole study screen must fit one viewport. Before
// this was fixed the revealed card pushed Again/Hard/Good/Easy below the fold,
// so grading required a scroll — the single most-repeated action in the app.
const PHONES = [
  { name: 'iPhone 14 (390x844)', width: 390, height: 844 },
  { name: 'short phone (360x640)', width: 360, height: 640 },
];

for (const phone of PHONES) {
  test.describe('Study fits the viewport — ' + phone.name, () => {
    test.use({ viewport: { width: phone.width, height: phone.height } });

    test('grade buttons are reachable without scrolling', async ({ page }) => {
      const study = new StudyPage(page);
      await study.goto();
      await study.reveal();

      // Playwright scrolls to click; measure from the top of the page, which is
      // what the learner sees when the card is revealed.
      await page.evaluate(() => window.scrollTo(0, 0));
      const viewportHeight = await page.evaluate(() => window.innerHeight);

      // Every grade button must sit fully inside the viewport as rendered —
      // no scroll, no clipping.
      for (const button of [study.gradeAgain, study.gradeGood, study.gradeEasy]) {
        const box = await button.boundingBox();
        expect(box).not.toBeNull();
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(viewportHeight);
        // Tap targets stay comfortable.
        expect(box.height).toBeGreaterThanOrEqual(44);
      }

      // ...and the page itself must not be scrollable at all.
      const scroll = await page.evaluate(() => ({
        docScroll: document.documentElement.scrollHeight,
        bodyScroll: document.body.scrollHeight,
        inner: window.innerHeight,
      }));
      expect(scroll.docScroll).toBeLessThanOrEqual(scroll.inner + 1);
      expect(scroll.bodyScroll).toBeLessThanOrEqual(scroll.inner + 1);
    });

    test('grade buttons are not hidden behind the mobile nav bar', async ({ page }) => {
      const study = new StudyPage(page);
      await study.goto();
      await study.reveal();

      const box = await study.gradeEasy.boundingBox();
      // Hit-test the centre of the Easy button: whatever is on top there must
      // be the button itself (or its own children), never the fixed bottom nav.
      const onTop = await page.evaluate(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return el ? el.closest('button') === null ? 'no-button' : el.closest('button').textContent : 'nothing';
      }, [box.x + box.width / 2, box.y + box.height / 2]);
      expect(onTop).toContain('Easy');
    });
  });
}

// Regression (HD-AUD-013): the answer side is centred inside a scroll container.
// `justify-content: center` pushes overflow out of the TOP, where no scroll can
// reach it, so whenever the answer was taller than the card the first thing lost
// was the word itself — the one thing being graded.
//
// Pixels of the answer that sit above the furthest-up scroll position. 0 or less
// means every part of it can be brought into view.
async function unreachableAbove(page) {
  await page.waitForTimeout(350); // the 260 ms flip-in animation
  return page.evaluate(() => {
    const card = document.querySelector('main [aria-live="polite"]:not([role])');
    const scroller = [...card.querySelectorAll('div')]
      .find(el => getComputedStyle(el).overflowY === 'auto');
    scroller.scrollTop = 0;
    const tops = [...scroller.querySelectorAll('*')].map(el => el.getBoundingClientRect().top);
    return Math.round(scroller.getBoundingClientRect().top - Math.min(...tops));
  });
}

const SHORT = [
  { name: 'landscape phone (568x320)', width: 568, height: 320 },
  { name: 'half-screen window (640x400)', width: 640, height: 400 },
  { name: 'landscape phone (667x375)', width: 667, height: 375 },
];

for (const screen of SHORT) {
  test.describe('Study on a short screen — ' + screen.name, () => {
    test.use({ viewport: { width: screen.width, height: screen.height } });

    test('no part of the revealed answer is out of reach', async ({ page }) => {
      const study = new StudyPage(page);
      await study.goto();
      await study.reveal();
      expect(await unreachableAbove(page)).toBeLessThanOrEqual(0);
    });
  });
}

// Not only a landscape problem: production has HSK 3 words with a 246-character
// example sentence, which overflowed the card on every upright phone.
async function serveLongExamples(page) {
  await page.addInitScript((example) => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      const url = typeof args[0] === 'string' ? args[0] : args[0].url;
      if (!/\/rest\/v1\/(vocabulary|cards)\b/.test(url)) return response;
      const rows = await response.clone().json().catch(() => null);
      if (!Array.isArray(rows)) return response;
      for (const row of rows) {
        // A sentence saved from a story is shown instead of the example.
        if ('source_sentence' in row) row.source_sentence = null;
        const word = row.vocabulary || row;
        if (word.word) word.example_sentence = example;
      }
      return new Response(JSON.stringify(rows), { status: response.status, headers: response.headers });
    };
  }, '今天天气很好，我们去公园散步，看见很多花。'.repeat(14));
}

for (const phone of PHONES) {
  test.describe('Study with a very long example — ' + phone.name, () => {
    test.use({ viewport: { width: phone.width, height: phone.height } });

    test('the word can still be scrolled to', async ({ page }) => {
      await serveLongExamples(page);
      const study = new StudyPage(page);
      await study.goto();
      await study.reveal();
      await expect(page.getByText(/(看见很多花。.*){5}/).first()).toBeAttached();
      expect(await unreachableAbove(page)).toBeLessThanOrEqual(0);
    });
  });
}

// The offline pill floats above the bottom edge, and in a study session the
// bottom edge is where the grade buttons are.
const OFFLINE = [
  { name: '320x568', width: 320, height: 568 },
  { name: '360x640', width: 360, height: 640 },
  { name: '390x664', width: 390, height: 664 },
  { name: '390x844', width: 390, height: 844 },
];

for (const phone of OFFLINE) {
  test.describe('Studying offline — ' + phone.name, () => {
    test.use({ viewport: { width: phone.width, height: phone.height } });

    test('the offline pill never covers a grade button', async ({ page, context }) => {
      const study = new StudyPage(page);
      await study.goto();
      await study.reveal();
      await context.setOffline(true);
      const pill = page.getByRole('status').filter({ hasText: /^Offline/ });
      await expect(pill).toBeVisible();
      const pillBox = await pill.boundingBox();

      for (const name of ['Again', 'Hard', 'Good', 'Easy']) {
        const box = await page.getByRole('button', { name: new RegExp('^' + name) }).boundingBox();
        expect(pillBox.y, 'the pill overlaps ' + name).toBeGreaterThanOrEqual(box.y + box.height);
      }
    });
  });
}
