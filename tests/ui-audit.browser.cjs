/* Run against npm run dev or preview with Playwright available to Node.
 * Use node --test tests/ui-audit.browser.cjs. APP_URL and BROWSER_EXECUTABLE_PATH are optional.
 */
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { chromium, devices } = require('playwright');

const url = process.env.APP_URL ?? 'http://127.0.0.1:4173';
const day = '2026-12-10';
const at = time => Date.parse(day + 'T' + time + 'Z');
let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH,
  });
});

after(async () => browser?.close());

async function open(t, { width = 390, theme = 'light', standalone = false, desktop = false, lunch = true, fresh = false } = {}) {
  const context = await browser.newContext({
    ...devices[desktop ? 'Desktop Chrome' : 'iPhone 13'],
    viewport: { width: desktop ? 1280 : width, height: desktop ? 800 : width === 320 ? 568 : 664 },
    colorScheme: theme,
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
  });
  t.after(() => context.close());
  await context.route('**/api/push', route => route.abort());
  await context.addInitScript(({ day, lunch, standalone, fresh }) => {
    if (standalone) Object.defineProperty(navigator, 'standalone', { value: true });
    if (fresh || localStorage.getItem('break-local-v1')) return;
    localStorage.setItem('break-local-v1', JSON.stringify({
      days: { [day]: { s: 1, shift: 'day' } },
      lunches: lunch ? { [day]: '12:30' } : {},
      goal: 30,
      logs: [],
      active: null,
      weeks: {},
      alerts: [],
      setupSeen: true,
      notificationPrefs: { leads: [30], session: true, budget: true, smart: false, shiftLead: 0 },
    }));
  }, { day, lunch, standalone, fresh });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  if (standalone) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top: 47, topMax: 47, bottom: 34, bottomMax: 34, left: 0, leftMax: 0, right: 0, rightMax: 0 },
    });
  }
  await page.clock.setFixedTime(at('10:00:00'));
  await page.goto(url);
  if (fresh) await page.getByRole('dialog', { name: 'Welkom bij break.' }).waitFor();
  else await button(page, 'Start pauze').waitFor();
  return page;
}

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('Vandaag exposes the timer value once at rest and as it runs past the limit', async t => {
  const page = await open(t, { desktop: true });
  const hero = page.locator('.compact-hero');
  const timer = hero.getByRole('timer');
  async function check(value) {
    const snapshot = await hero.ariaSnapshot();
    assert.match(snapshot, /- timer/, 'The timer must be present in the accessibility tree');
    assert.equal(snapshot.split(value).length - 1, 1, 'Expose the numeric timer value once');
    assert.equal(await timer.locator('[aria-live="polite"], [aria-live="assertive"]').count(), 0);
    assert.ok([null, 'off'].includes(await timer.getAttribute('aria-live')));
    assert.equal(await timer.evaluate(node => node.parentElement.closest('[aria-live], [role="status"]') === null), true);
  }
  await check('30:00');
  await button(page, 'Start pauze').click();
  for (const [clock, value] of [['10:05:17', '05:17'], ['10:10:20', '10:20'], ['10:10:21', '10:21']]) {
    await page.clock.setFixedTime(at(clock));
    await timer.getByText(value, { exact: true }).waitFor({ state: 'attached' });
    await check(value);
  }
  await button(page, 'Stop pauze').click();
  await timer.getByText('19:39', { exact: true }).waitFor({ state: 'attached' });
  await check('19:39');
});

async function navigationGeometry(page) {
  return page.getByRole('navigation', { name: 'Navigatie' }).evaluate(nav => ({
    fontSize: parseFloat(getComputedStyle(nav.querySelector('.tab-label')).fontSize),
    viewport: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    chromeHeight: nav.parentElement.getBoundingClientRect().height,
    chromePadding: parseFloat(getComputedStyle(nav.parentElement).paddingBottom),
    mainPadding: parseFloat(getComputedStyle(document.querySelector('main')).paddingBottom),
    tabs: Array.from(nav.querySelectorAll('button'), button => {
      const rect = button.getBoundingClientRect();
      const label = button.querySelector('.tab-label');
      const text = document.createRange();
      text.selectNodeContents(label);
      return { rect: rect.toJSON(), fragments: Array.from(text.getClientRects(), rect => rect.toJSON()) };
    }),
  }));
}

for (const width of [320, 390]) for (const theme of ['light', 'dark']) {
  test(`navigation reflows at 200% text on ${width}px ${theme} with an iPhone inset`, async t => {
    const page = await open(t, { width, theme, standalone: true });
    const normal = await navigationGeometry(page);
    await page.addStyleTag({ content: 'html { font-size: 200%; }' });
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('main')).paddingBottom)
      >= document.querySelector('.bottom-chrome').getBoundingClientRect().height);
    const large = await navigationGeometry(page);
    assert.equal(large.fontSize, normal.fontSize * 2, 'Tab text must respond to text-only enlargement');
    assert.equal(large.viewport, width);
    assert.equal(large.scrollWidth, width);
    assert.equal(large.chromePadding, 34);
    assert.ok(large.mainPadding >= large.chromeHeight, 'Page content reserves the full chrome height');
    for (const { rect, fragments } of large.tabs) {
      assert.ok(rect.width >= 44 && rect.height >= 44, 'Each tab remains a 44px touch target');
      for (const fragment of fragments) {
        assert.ok(fragment.left >= rect.left - 1 && fragment.right <= rect.right + 1
          && fragment.top >= rect.top - 1 && fragment.bottom <= rect.bottom + 1,
        'The complete label is inside its own button');
      }
    }
    await button(page, 'Agenda').tap();
    await page.getByRole('main', { name: 'Agenda' }).locator('.calendar-panel').waitFor();
    await button(page, 'Inzichten').tap();
    await page.getByRole('region', { name: 'Pauzes per week' }).waitFor();
    await button(page, 'Instellingen').tap();
    await page.getByRole('dialog', { name: 'Instellingen' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(await button(page, 'Instellingen').evaluate(node => document.activeElement === node), true);
    await button(page, 'Vandaag').tap();
    await button(page, 'Start pauze').waitFor();
  });
}

test('Vandaag opens the lunch editor directly when advice needs a lunch time', async t => {
  const page = await open(t, { lunch: false });
  assert.equal(await button(page, 'Overzicht tonen').getAttribute('aria-expanded'), 'false');
  await button(page, 'Vul je lunchtijd in').press('Enter', { timeout: 2000 });
  await page.getByRole('dialog', { name: 'Lunch' }).waitFor();
  await page.locator('#lunch-start').fill('12:40');
  await button(page, 'Opslaan').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(day => JSON.parse(localStorage.getItem('break-local-v1')).lunches[day], day), '12:40');
  assert.equal(await button(page, 'Overzicht tonen').getAttribute('aria-expanded'), 'false');
});

test('iPhone Safari explains installation and keeps the warning settings usable', async t => {
  const page = await open(t, { width: 320, theme: 'dark' });
  await button(page, 'Instellingen').press('Enter');
  await page.getByRole('button', { name: /^Meldingen/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Meldingen' });
  await dialog.getByText(/Deel.*Zet op beginscherm/).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Meldingen aanzetten' }).count(), 0);
  const lead = dialog.getByRole('group', { name: 'Vóór de voorgestelde tijd of je limiet' }).getByRole('button', { name: '30 sec' });
  await lead.press('Space', { timeout: 2000 });
  assert.equal(await lead.getAttribute('aria-pressed'), 'false');
  await dialog.getByRole('button', { name: 'Terug naar instellingen' }).click();
  await page.getByRole('dialog', { name: 'Instellingen' }).waitFor();
});


test('the existing calendar shortcut opens the renamed Agenda', async t => {
  const page = await open(t);
  await page.goto(new URL('?actie=shiften', url).href);
  const agenda = page.getByRole('main', { name: 'Agenda' });
  await agenda.locator('.calendar-panel').waitFor();
  assert.equal(await button(page, 'Agenda').getAttribute('aria-current'), 'page');
  assert.equal(new URL(page.url()).search, '');
});

test('Vandaag describes the suggested time and keeps the free-start limit distinct', async t => {
  const suggested = await open(t, { width: 320, theme: 'dark' });
  await suggested.getByText('Nu past een pauze van 8 min', { exact: true }).waitFor();
  await button(suggested, 'Start pauze').click();
  const hero = suggested.locator('.compact-hero');
  const states = [
    ['10:05:17', 'Nog 2:43 volgens het voorstel'],
    ['10:08:00', 'Voorgestelde tijd voorbij'],
    ['10:08:21', 'Voorgestelde tijd voorbij · +0:21'],
  ];
  for (const [clock, text] of states) {
    await suggested.clock.setFixedTime(at(clock));
    await hero.locator('.timer-caption').getByText(text, { exact: true }).waitFor({ timeout: 3500 });
  }
  assert.match(await hero.ariaSnapshot(), /status: Voorgestelde tijd voorbij/);
  assert.equal(await suggested.evaluate(() => document.documentElement.scrollWidth), 320);

  const free = await open(t, { lunch: false });
  await button(free, 'Start pauze').click();
  await free.getByText('In pauze', { exact: true }).waitFor();
  await free.clock.setFixedTime(at('10:09:30'));
  await free.locator('.timer-caption').getByText('Nog 0:30', { exact: true }).waitFor();
  await free.clock.setFixedTime(at('10:10:00'));
  await free.locator('.timer-caption').getByText('10 minuten bereikt', { exact: true }).waitFor();
});

test('Vandaag shows availability separately from preference and starts a six-minute break before lunch', async t => {
  const page = await open(t, { width: 320, theme: 'dark' });
  await page.evaluate(({ day, logStart, logEnd }) => {
    const state = JSON.parse(localStorage.getItem('break-local-v1'));
    state.days[day].shift = 'early';
    state.lunches[day] = '12:00';
    state.logs = [{ id: 'first-break', day, start: logStart, end: logEnd }];
    localStorage.setItem('break-local-v1', JSON.stringify(state));
  }, { day, logStart: at('09:39:00'), logEnd: at('09:46:34') });
  await page.reload();
  const messages = [
    ['10:41:00', 'Nu past een pauze van 8 min · goed moment rond 11:15'],
    ['11:21:00', 'Nu past een pauze van 8 min · start uiterlijk 11:22'],
    ['11:34:00', 'Rond 14:00 past een pauze van 10 min · kan vanaf 13:00'],
    ['13:00:00', 'Nu past tot 10 min pauze · goed moment rond 14:00'],
    ['11:24:00', 'Nu past een pauze van 6 min'],
  ];
  for (const [clock, text] of messages) {
    await page.clock.setFixedTime(at(clock));
    await page.locator('.hero-hint').getByText(text, { exact: true }).waitFor();
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await button(page, 'Start pauze').click();
  await button(page, 'Stop pauze').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('break-local-v1')).active.targetSeconds), 360);
  await page.clock.setFixedTime(at('11:29:30'));
  await page.locator('.compact-hero').getByRole('status').getByText('Nog 30 sec.', { exact: true }).waitFor();
});

test('Vandaag shows the last full opportunity and Later recalculates the late budget', async t => {
 const page=await open(t,{width:320,theme:'dark'});
 async function schedule(shift,end,lunch,logs,time){
  await page.evaluate(({day,shift,end,lunch,logs})=>{
   const state=JSON.parse(localStorage.getItem('break-local-v1'));
   state.days[day].shift=shift;
   state.endOverrides={[day]:end};
   state.lunches={[day]:lunch};
   state.logs=logs;
   delete state.deferredPause;
   localStorage.setItem('break-local-v1',JSON.stringify(state));
  },{day,shift,end,lunch,logs:logs.map(([start,end],index)=>({id:'synthetic-'+index,day,start:at(start),end:at(end)}))});
  await page.clock.setFixedTime(at(time));
  await page.reload();
 }
 const hint=page.locator('.hero-hint');
 await schedule('early','16:30','12:00',[['09:45:00','09:54:03'],['14:44:37','14:52:37']],'15:45:00');
 await hint.getByText('Nu past tot 10 min pauze · start uiterlijk 15:50',{exact:true}).waitFor();
 await button(page,'Later').click();
 await hint.getByText('Om 15:50 heb je tijd voor nog eens 10 minuten.',{exact:true}).waitFor();
 await button(page,'Later').click();
 await hint.getByText('Om 15:55 heb je tijd voor nog eens 5 minuten.',{exact:true}).waitFor();
 await button(page,'Later').click();
 await hint.getByText('Later past er geen pauze meer.',{exact:true}).waitFor();
 assert.equal(await button(page,'Later').count(),0);
 await button(page,'Start pauze').click();
 await button(page,'Stop pauze').waitFor();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('break-local-v1')).active.targetSeconds),undefined);
 await button(page,'Stop pauze').click();

 await page.setViewportSize({width:390,height:664});
 await page.emulateMedia({colorScheme:'light'});
 await schedule('late','23:30','18:00',[['14:30:00','14:40:00'],['16:00:00','16:10:00'],['19:25:00','19:30:08']],'20:38:00');
 await hint.getByText('Nu past tot 4 min 52 sec pauze · goed moment rond 21:05',{exact:true}).waitFor();
 await button(page,'Later').click();
 await hint.getByText('Rond 21:10 past een pauze van 4 min 52 sec',{exact:true}).waitFor();
 await page.reload();
 await hint.getByText('Rond 21:10 past een pauze van 4 min 52 sec',{exact:true}).waitFor();
 await page.clock.setFixedTime(at('21:10:00'));
 await button(page,'Start pauze').click();
 await button(page,'Stop pauze').waitFor();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('break-local-v1')).active.targetSeconds),292);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

test('Pause entries use the lunch-style time picker and preserve unchanged timestamps', async t => {
  const page = await open(t);
  const original = { id: 'precise', day, start: at('09:32:07.123'), end: at('09:42:05.456') };
  await page.evaluate(log => {
    const state = JSON.parse(localStorage.getItem('break-local-v1'));
    localStorage.setItem('break-local-v1', JSON.stringify({ ...state, logs: [log] }));
  }, original);
  await page.reload();
  await button(page, 'Overzicht tonen').click();
  const logs = () => page.evaluate(() => JSON.parse(localStorage.getItem('break-local-v1')).logs);
  const edit = page.getByRole('dialog', { name: 'Pauze wijzigen' });
  async function openEdit() {
    await page.getByRole('button', { name: /^Historiek/ }).click();
    await button(page, 'Wijzig').click();
    await edit.waitFor();
  }
  async function save(form) {
    await form.getByRole('button', { name: 'Opslaan', exact: true }).click();
    await form.waitFor({ state: 'hidden' });
  }

  await openEdit();
  const start = edit.getByLabel('Begin', { exact: true });
  const end = edit.getByLabel('Einde', { exact: true });
  assert.equal(await start.getAttribute('type'), 'time');
  assert.equal(await end.getAttribute('type'), 'time');
  assert.equal(await start.inputValue(), '09:32');
  assert.equal(await end.inputValue(), '09:42');
  await save(edit);
  assert.deepEqual(await logs(), [original]);

  await openEdit();
  await end.fill('09:31');
  await edit.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await edit.getByRole('alert').waitFor();
  assert.deepEqual(await logs(), [original]);
  await end.fill('09:45');
  await save(edit);
  const edited = { ...original, end: at('09:45:00') };
  assert.deepEqual(await logs(), [edited]);

  const overview = page.locator('#today-details');
  await overview.getByRole('button', { name: 'Pauze toevoegen', exact: true }).click();
  const add = page.getByRole('dialog', { name: 'Pauze toevoegen' });
  await add.getByLabel('Begin', { exact: true }).fill('09:51');
  await add.getByLabel('Einde', { exact: true }).fill('09:56');
  await save(add);
  const [previous, added] = await logs();
  assert.deepEqual(previous, edited);
  assert.deepEqual({ day: added.day, start: added.start, end: added.end },
    { day, start: at('09:51:00'), end: at('09:56:00') });
});

test('Privacy opens during onboarding and stays available under App & gegevens', async t => {
  const page = await open(t, { width: 320, theme: 'dark', fresh: true });
  const welcome = page.getByRole('dialog', { name: 'Welkom bij break.' });
  const privacy = page.getByRole('dialog', { name: 'Privacy' });
  assert.equal(await welcome.getByText('Je pauzes en shiften blijven op dit toestel.').isVisible(), true);
  await welcome.getByRole('button', { name: 'Privacy', exact: true }).press('Enter');
  await privacy.waitFor();
  assert.equal(await privacy.getByRole('heading', { name: 'Op je toestel' }).isVisible(), true);
  assert.match(await privacy.innerText(), /tijdelijk de toestelregistratie en geplande meldingen/);
  assert.match(await privacy.innerText(), /Vercel bewaart technische logs/);
  await privacy.getByRole('button', { name: 'Terug naar welkom' }).press('Enter');
  await welcome.getByRole('button', { name: 'Later instellen' }).click();
  await welcome.waitFor({ state: 'hidden' });
  await button(page, 'Instellingen').click();
  await page.getByRole('button', { name: /^App & gegevens/ }).click();
  await button(page, 'Privacy').click();
  await privacy.waitFor();
  await privacy.getByRole('button', { name: 'Terug naar app en gegevens' }).press('Enter');
  await page.getByRole('dialog', { name: 'App & gegevens' }).waitFor();
});
