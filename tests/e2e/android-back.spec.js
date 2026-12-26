import { anonTest, authedTest, expect, PROFILE } from '../fixtures/mockSupabase.js';

// Android's hardware Back (HD-AUD-012).
//
// The welcome wizard, sign-in, the first-run tour and every sheet live at one
// URL, so the router alone cannot undo them: Back used to close the app from the
// middle of onboarding, and leave a screen instead of closing the sheet on it.
//
// These drive the REAL listener. The page gets a stand-in for the native side of
// the bridge — the same globals Capacitor's own native-bridge.js installs — and
// @capacitor/app then registers `backButton` through it exactly as on a phone.
async function installAndroidBridge(page) {
  await page.addInitScript(() => {
    const listeners = {};
    window.exits = 0;
    window.pressBack = () => {
      // What Android sends along: WebView.canGoBack().
      const canGoBack = window.navigation.canGoBack;
      (listeners.backButton || []).forEach(cb => cb({ canGoBack }));
    };
    window.backReady = () => Boolean(listeners.backButton);
    window.androidBridge = { postMessage() {} };
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      PluginHeaders: [{
        name: 'App',
        methods: [
          { name: 'addListener' }, { name: 'removeListener' },
          { name: 'exitApp', rtype: 'promise' }, { name: 'getLaunchUrl', rtype: 'promise' },
        ],
      }],
      nativePromise: (plugin, method) => {
        if (plugin === 'App' && method === 'exitApp') window.exits += 1;
        return Promise.resolve({});
      },
      nativeCallback: (plugin, method, options, callback) => {
        if (method === 'addListener') (listeners[options.eventName] ||= []).push(callback);
        return Promise.resolve('listener-' + options.eventName);
      },
    };
  });
}

async function pressBack(page) {
  await page.waitForFunction(() => window.backReady());
  await page.evaluate(() => window.pressBack());
}
const exits = page => page.evaluate(() => window.exits);
const json = (route, body) => route.fulfill({
  status: 200,
  headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

anonTest.describe('Android Back before sign-in', () => {
  anonTest.use({ viewport: { width: 390, height: 844 } });
  anonTest.beforeEach(async ({ page }) => { await installAndroidBridge(page); });

  anonTest('steps back through onboarding and only leaves the app from the first screen', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Begin training' }).click();
    await page.getByRole('button', { name: /Reveal the meaning/i }).click();
    await page.getByRole('button', { name: /See it in a story/i }).click();
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await page.getByRole('button', { name: '你好', exact: true }).click();
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await page.getByRole('button', { name: /Build my training path/i }).click();
    await page.getByRole('button', { name: /completely new/i }).click();
    await page.getByRole('button', { name: /HSK or study|Study or HSK/i }).click();
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await expect(page.getByRole('heading', { name: /train each day/i })).toBeVisible();

    for (const heading of [
      /Why are you learning Chinese/i,
      /How much Chinese do you know/i,
      /You understood your first Chinese story/i,
      /Now meet it in a story/i,
      /Your first flashcard/i,
    ]) {
      await pressBack(page);
      await expect(page.getByText(heading).first()).toBeVisible();
    }
    await pressBack(page);
    await expect(page.getByRole('button', { name: 'Begin training' })).toBeVisible();
    expect(await exits(page), 'Back closed the app in the middle of onboarding').toBe(0);

    await pressBack(page);
    expect(await exits(page), 'Back on the first screen must still leave the app').toBe(1);
  });

  anonTest('closes the reset form first, then sign-in', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'I already have an account' }).click();
    await page.getByRole('button', { name: /Forgot/i }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);

    await pressBack(page);
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await pressBack(page);
    await expect(page.getByRole('button', { name: 'Begin training' })).toBeVisible();
    expect(await exits(page)).toBe(0);
  });
});

authedTest.describe('Android Back after sign-in', () => {
  authedTest.use({ viewport: { width: 390, height: 844 } });
  authedTest.beforeEach(async ({ page }) => { await installAndroidBridge(page); });

  authedTest('closes the first-run tour before it can close the app', async ({ page }) => {
    await page.route('**/rest/v1/profiles**', async (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const wantsObject = (req.headers()['accept'] || '').includes('pgrst.object');
      const profile = { ...PROFILE, created_at: new Date().toISOString() };
      return route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(wantsObject ? profile : [profile]),
      });
    });
    await page.goto('/');
    await expect(page.getByRole('dialog', { name: 'Start here each day' })).toBeVisible();

    await pressBack(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await exits(page), 'Back closed the app from behind the tour').toBe(0);

    await pressBack(page);
    expect(await exits(page), 'Back on an idle Home must still leave the app').toBe(1);
  });

  authedTest('closes a dictionary entry and stays in the dictionary', async ({ page }) => {
    const entry = {
      id: 'd1', simplified: '中文', traditional: '中文', pinyin: 'zhōng wén',
      pinyin_plain: 'zhong wen', definitions: ['Chinese language'], hsk_level: 1,
    };
    await page.route('**/rest/v1/rpc/dict_search', route => route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body: JSON.stringify([entry]),
    }));
    await page.goto('/dictionary');
    await page.getByLabel('Search the dictionary').fill('zhong');
    await page.getByRole('button').filter({ hasText: '中文' }).first().click();
    await expect(page.getByRole('tab', { name: 'Meaning' })).toBeVisible();

    await pressBack(page);
    await expect(page.getByRole('tab', { name: 'Meaning' })).toHaveCount(0);
    await expect(page.getByLabel('Search the dictionary')).toBeVisible();
    expect(await exits(page)).toBe(0);
  });

  authedTest('closes a word lookup before it leaves the story', async ({ page }) => {
    await page.goto('/stories/st1');
    await page.getByRole('button', { name: /Start reading/i }).click();
    await page.getByText('今天', { exact: true }).first().click();
    await expect(page.getByText('today')).toBeVisible();

    await pressBack(page);
    await expect(page.getByText('today')).toHaveCount(0);
    await expect(page.getByText('1 / 3'), 'Back left the story instead of closing the lookup').toBeVisible();
    expect(await exits(page)).toBe(0);
  });

  authedTest('goes back to the level list from the placement test', async ({ page }) => {
    await page.route('**/rest/v1/language_tracks**', route => (route.request().method() === 'GET' ? json(route, []) : route.fallback()));
    await page.goto('/');
    const level = page.getByRole('radio', { name: /Intermediate/ });
    await level.click();
    await page.getByRole('button', { name: 'Take placement test' }).click();
    await expect(level).toHaveCount(0);

    await pressBack(page);
    await expect(level).toBeVisible();
    expect(await exits(page)).toBe(0);
  });

  authedTest('asks before it ends a level test', async ({ page }) => {
    await page.route('**/rest/v1/level_unlocks**', route => (route.request().method() === 'GET' ? json(route, [{ level: 2 }]) : route.fallback()));
    await page.goto('/test');
    await page.getByRole('button', { name: 'Start test' }).click();
    const counter = page.getByText(/^1 \/ \d+$/);
    await expect(counter).toBeVisible();

    await pressBack(page);
    await expect(page.getByRole('button', { name: 'End now' })).toBeVisible();
    await expect(counter).toBeVisible();
    // A second press is "Keep going", never "throw the answers away".
    await pressBack(page);
    await expect(page.getByRole('button', { name: 'End now' })).toHaveCount(0);
    await expect(counter).toBeVisible();
  });

  // Everything else that opens on top of its own screen: open it, press Back
  // once, and the screen it was opened from is still there.
  const PANELS = [
    {
      name: 'reader settings', path: '/stories/st1',
      open: async (page) => {
        await page.getByRole('button', { name: /Start reading/i }).click();
        await page.getByRole('button', { name: 'Reader settings' }).click();
      },
      panel: page => page.getByRole('dialog', { name: 'Reader settings' }),
    },
    {
      name: 'the feedback form', path: '/profile',
      open: page => page.getByRole('button', { name: 'Send feedback' }).first().click(),
      panel: page => page.getByRole('dialog'),
    },
    {
      name: 'a writing round', path: '/writing',
      open: page => page.getByRole('button', { name: 'Start practice' }).click(),
      panel: page => page.getByRole('button', { name: 'Exit' }),
    },
    {
      name: 'one character in stroke order', path: '/strokes',
      open: page => page.locator('main button').filter({ hasText: /^[\u4e00-\u9fff]$/ }).first().click(),
      panel: page => page.getByRole('button', { name: 'All characters' }),
    },
    {
      name: 'a checked word list', path: '/known',
      open: async (page) => {
        await page.getByRole('button', { name: 'Paste a list' }).click();
        await page.locator('textarea').fill('面条儿\n声音');
        await page.getByRole('button', { name: 'Check this list' }).click();
      },
      panel: page => page.getByRole('button', { name: /^Add \d+ to review$/ }),
    },
  ];
  for (const { name, path, open, panel } of PANELS) {
    authedTest('closes ' + name + ' and stays on ' + path, async ({ page }) => {
      await page.goto(path);
      await open(page);
      await expect(panel(page)).toBeVisible();

      await pressBack(page);
      await expect(panel(page)).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe(path);
      expect(await exits(page)).toBe(0);
    });
  }
});
