/* Use node --test tests/chart-motion.browser.cjs against a local preview.
 * Requires Playwright available to Node. APP_URL and BROWSER_EXECUTABLE_PATH are optional.
 */
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { chromium, devices } = require('playwright');

const at = (day, time) => Date.parse(day + 'T' + time + 'Z');
const log = (day, end) => ({ id: day, day, start: at(day, '09:00:00'), end: at(day, end) });
const fixture = {
  logs: [log('2026-11-30', '09:15:00'), log('2026-12-01', '09:30:00'),
    log('2026-12-02', '09:00:20'), log('2026-11-24', '09:04:00'), log('2026-11-26', '09:06:00')],
  days: { '2026-11-30': { s: 1, shift: 'day' }, '2026-12-01': { s: 1, shift: 'day' } },
  lunches: { '2026-11-30': '12:00' }, endOverrides: { '2026-11-30': '12:30' },
  setupSeen: true, weeks: {}, goal: 30, active: null, alerts: [],
  notificationPrefs: { leads: [], session: false, budget: false, smart: false, shiftLead: 0 },
};
const initialWeek = '30 nov – 6 dec';
let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH });
});
after(async () => browser?.close());
const button = (page, name) => page.getByRole('button', { name, exact: true });
const columns = page => page.getByRole('group', { name: 'Kies een dag' }).getByRole('button');
const selected = page => page.getByRole('button', { pressed: true }).and(columns(page));
const week = page => page.locator('.insights-week h2');
const viewport = page => page.locator('.pause-chart-viewport');
const hasWeek = (page, text) => week(page).getByText(text, { exact: true }).waitFor();
const round = n => Math.round(n * 10) / 10;

async function open(t, { width = 390, theme = 'light', reduced = false, desktop = false, state = fixture } = {}) {
  const context = await browser.newContext({
    ...devices[desktop ? 'Desktop Chrome' : 'iPhone 13'],
    viewport: { width: desktop ? 1280 : width, height: desktop ? 800 : width === 320 ? 490 : 664 },
    colorScheme: theme, reducedMotion: reduced ? 'reduce' : 'no-preference',
    timezoneId: 'UTC', serviceWorkers: 'block',
  });
  t.after(() => context.close());
  await context.route('**/api/push', route => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(7000);
  await page.clock.setFixedTime(at('2026-12-03','14:00:00'));
  await page.addInitScript(state => localStorage.setItem('break-local-v1', JSON.stringify(state)), state);
  await page.goto(process.env.APP_URL ?? 'http://127.0.0.1:4173', { waitUntil: 'domcontentloaded' });
  await button(page, 'Inzichten').click();
  await columns(page).first().waitFor();
  await hasWeek(page, initialWeek);
  return { page, client: await context.newCDPSession(page) };
}

async function displayOffset(page) {
  const [item, clip] = await Promise.all([columns(page).first().boundingBox(), viewport(page).boundingBox()]);
  return round(item.x - clip.x - 34);
}

async function settled(page) {
  await page.waitForFunction(() => {
    const clip = document.querySelector('.pause-chart-viewport');
    const column = clip.querySelector('.pause-chart:not([inert]) .pause-chart-columns button');
    return column && Math.abs(column.getBoundingClientRect().left - clip.getBoundingClientRect().left - 34) <= 1;
  });
}

async function point(page, fraction = .6) {
  const bounds = await viewport(page).boundingBox();
  return { x: bounds.x + bounds.width * fraction, y: bounds.y + bounds.height * .55 };
}

async function begin(client, origin) {
  await client.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints: [origin] });
}

async function move(client, origin, x, y) {
  for (let i = 1; i <= 4; i++) {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: origin.x+x*i/4, y: origin.y+y*i/4 }],
    });
  }
}

async function finish(client, cancel = false) {
  await client.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
}

async function drag(client, origin, x, y, cancel = false) {
  await begin(client, origin);
  await move(client, origin, x, y);
  await finish(client, cancel);
}

for (const [width, theme] of [[320,'light'], [320,'dark'], [390,'light'], [390,'dark']]) {
  test(`week follows the finger, settles, and preserves selection at ${width}px ${theme}`, async t => {
    const { page, client } = await open(t, { width, theme });
    const origin = await point(page);
    const axis = page.locator('.pause-chart-axis');
    const axisAtRest = await axis.boundingBox();
    const day = await selected(page).getAttribute('aria-label');
    await begin(client, origin);
    await move(client, origin, -29, 1);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const during = await displayOffset(page);
    assert.deepEqual(await axis.boundingBox(), axisAtRest, 'the minutes axis stays in place during a swipe');
    assert.ok(during >= -34 && during <= -23, `29px drag should move this week by 29px, got ${during}px`);
    await finish(client);
    await settled(page);
    await hasWeek(page, initialWeek);
    assert.equal(await selected(page).getAttribute('aria-label'), day, 'short drag is not a day tap');

    await drag(client, origin, -90, 1, true);
    await settled(page);
    await hasWeek(page, initialWeek);
    assert.equal(await selected(page).getAttribute('aria-label'), day, 'cancel is not a day tap');

    // Swipe up through the graph while the short layout can scroll vertically.
    const scrollHeight = await page.addStyleTag({ content: 'main { min-height: 120vh }' });
    await page.evaluate(() => {
      window.chartScrollFinished = false;
      document.addEventListener('scrollend', () => { window.chartScrollFinished = true; }, { once: true });
    });
    await drag(client, origin, 4, -75);
    await hasWeek(page, initialWeek);
    assert.equal(await selected(page).getAttribute('aria-label'), day);
    await page.waitForFunction(() => scrollY>0 && window.chartScrollFinished);
    await scrollHeight.evaluate(node => node.remove());
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    await drag(client, await point(page), -105, 3);
    await hasWeek(page, '7–13 dec');
    assert.match(await page.locator('.insights-day').innerText(), /Nog niet gewerkt/);
    await drag(client, await point(page, .35), 90, -2);
    await hasWeek(page, initialWeek);
    await settled(page);

    const zero = columns(page).last();
    await zero.tap();
    assert.equal(await zero.getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('.insights-day').innerText(), /Nog niet gewerkt/);
    await columns(page).nth(2).tap();
    assert.match(await page.locator('.insights-day').innerText(), /0 min 20 sec gepauzeerd/);
    assert.match(await page.locator('.insights-month h2').innerText(), /december 2026/i);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  });
}

test('rapid week controls compose, keep their focus, and do not remount on a day tap', async t => {
  const { page } = await open(t, { desktop: true });
  const previous = button(page, 'Vorige week');
  await previous.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await button(page, 'Volgende week').press('Space');
  await hasWeek(page, '23–29 nov');
  await settled(page);
  assert.equal(await columns(page).count(), 7, 'only the visible week is in the accessibility tree');
  assert.equal(await button(page, 'Volgende week').evaluate(node => document.activeElement === node), true);
  const svg = await columns(page).first().evaluateHandle(node => node.closest('.pause-chart').querySelector('.recharts-surface'));
  await columns(page).first().press('Space');
  assert.equal(await columns(page).first().getAttribute('aria-pressed'), 'true');
  assert.equal(await svg.evaluate(node => node.isConnected), true, 'week drawing stays mounted on selection');
  assert.match(await page.locator('.insights-month h2').innerText(), /december 2026/i);
});

test('reduced motion makes a week change instant and keeps cancellation', async t => {
  const { page, client } = await open(t, { width: 390, theme: 'dark', reduced: true });
  const origin = await point(page);
  await begin(client, origin);
  await move(client, origin, -75, 1);
  assert.ok(Math.abs(await displayOffset(page)) <= 1);
  await finish(client, true);
  await hasWeek(page, initialWeek);
  await drag(client, origin, -105, 2);
  await hasWeek(page, '7–13 dec');
  assert.ok(Math.abs(await displayOffset(page)) <= 1);
});

test('month adjustment appears above history only when there is time to adjust', async t => {
  const state = {
    ...fixture,
    logs: fixture.logs.map(entry => entry.day === '2026-12-01' ? log(entry.day, '10:10:00') : entry),
    days: { ...fixture.days, '2026-12-04': { s: 1, shift: 'day' } },
  };
  const { page } = await open(t, { width: 320, theme: 'dark', reduced: true, state });
  const history = button(page, 'Historiek'), more = button(page, 'Meer cijfers');
  assert.match(await page.locator('.insights-metrics').innerText(), /10 min 20 sec boven/);
  assert.deepEqual(await page.locator('.insights-details-toggle').allTextContents(), ['Meer cijfers','Historiek']);
  const log = page.locator('#insights-history .log');
  assert.equal(await log.count(), 0, 'collapsed history is not mounted');
  assert.equal(await page.locator('#insights-more .insights-facts').count(), 0);
  await history.press('Enter');
  await log.first().waitFor();
  assert.equal(await log.count(), 2);
  assert.equal(await history.getAttribute('aria-expanded'), 'true');
  await more.press('Space');
  await log.first().waitFor({ state: 'detached' });
  assert.equal(await history.getAttribute('aria-expanded'), 'false');
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  assert.equal(await more.evaluate(node => document.activeElement === node), true);
  await more.press('Space');
  assert.equal(await more.getAttribute('aria-expanded'), 'false');
  await button(page, 'Vorige maand').click();
  assert.match(await page.locator('.insights-month h2').innerText(), /november 2026/i);
  await hasWeek(page, initialWeek);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
});

test('chart labels stay in bounds on tap and clear as a swipe starts', async t => {
  const { page, client } = await open(t, { width: 320, theme: 'dark' });
  const hint = page.locator('.pause-chart-hint');
  const compareWidth = () => hint.evaluate(node => {
    const bubble = node.getBoundingClientRect();
    const plot = node.closest('.pause-chart-columns').getBoundingClientRect();
    return bubble.left >= plot.left - 1 && bubble.right <= plot.right + 1;
  });
  assert.equal(await hint.count(), 0);
  await columns(page).first().tap();
  assert.match(await hint.innerText(), /15 min/);
  assert.equal(await compareWidth(), true);
  await columns(page).last().tap();
  assert.match(await hint.innerText(), /0 min/);
  assert.equal(await compareWidth(), true);
  await columns(page).nth(2).tap();
  assert.match(await hint.innerText(), /20 sec/);
  const origin = await point(page);
  await begin(client, origin);
  await move(client, origin, -32, 1);
  await hint.waitFor({ state: 'detached' });
  await finish(client, true);
  await settled(page);
  await hasWeek(page, initialWeek);
  assert.match(await page.locator('.insights-metrics').innerText(), /Binnen je limiet/);
  assert.equal(await button(page, 'Meer cijfers').count(), 0);
  assert.equal(await button(page, 'Historiek').count(), 1);
});
