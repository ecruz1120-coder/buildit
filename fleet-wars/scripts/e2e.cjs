/**
 * Browser check for milestone 1 (run against `npm run preview`):
 *  - every front and visible homeworld can be selected by clicking it,
 *  - unknown fronts cannot be selected under fog,
 *  - the date advances on the world clock,
 *  - no page errors.
 * Usage: node scripts/e2e.cjs [url]
 */
const { chromium } = require('playwright');

(async () => {
  const url = process.argv[2] || 'http://localhost:4173/';
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(90000);
  await page.goto(`${url}?seed=E2E-1`);
  await page.waitForFunction(() => window.fleetWars);
  await page.evaluate(() => window.fleetWars.launch('E2E-1', 'rajian', 'rapid'));
  await page.waitForTimeout(1500);

  const failures = [];
  // Under fog: unknown fronts are not selectable.
  const fogCheck = await page.evaluate(() => {
    const t = window.fleetWars.theater;
    const unknown = t.map.fronts.filter((f) => t.stateOf(f.id) === 'unknown').map((f) => f.id);
    return { unknown, pickable: t.pickables().map((p) => p.id) };
  });
  for (const id of fogCheck.unknown) if (fogCheck.pickable.includes(id)) failures.push(`unknown ${id} is pickable`);
  if (fogCheck.unknown.length < 20) failures.push(`only ${fogCheck.unknown.length} fronts start unknown`);

  // Reveal everything and click each front and homeworld.
  const ids = await page.evaluate(() => {
    const t = window.fleetWars.theater;
    t.setReveal(true);
    return t.pickables().map((p) => p.id);
  });
  for (const id of ids) {
    await page.evaluate((id) => {
      const t = window.fleetWars.theater;
      t.select(null);
      const p = t.fronts?.get?.(id)?.pos ?? t.homes?.get?.(id)?.pos;
      t.rig.set(p.clone(), 2600, t.rig.yaw, 0.6);
    }, id);
    await page.waitForTimeout(120);
    const pos = await page.evaluate((id) => window.fleetWars.theater.screenPosition(id), id);
    if (!pos) {
      failures.push(`${id} not on screen`);
      continue;
    }
    await page.mouse.click(pos.x, pos.y);
    await page.waitForTimeout(80);
    const sel = await page.evaluate(() => window.fleetWars.theater.selected?.id ?? null);
    if (sel !== id) failures.push(`clicking ${id} selected ${sel}`);
  }
  const panel = await page.locator('.selection:not(.hidden) .title').count();
  if (!panel) failures.push('selection panel not shown');

  const dates = await page.evaluate(async () => {
    const s = window.fleetWars.session;
    const a = s.clock.hours;
    await new Promise((r) => setTimeout(r, 1500));
    return [a, s.clock.hours];
  });
  if (!(dates[1] > dates[0])) failures.push('clock did not advance');

  // Controls: arrow keys pan, WASD does not; Tab pauses and resumes.
  await page.mouse.move(640, 360);
  const panned = async (key) => {
    await page.waitForTimeout(2000); // let any earlier glide settle
    const before = await page.evaluate(() => window.fleetWars.theater.rig.target.toArray());
    await page.keyboard.down(key);
    await page.waitForTimeout(400);
    await page.keyboard.up(key);
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.fleetWars.theater.rig.target.toArray());
    return Math.hypot(...after.map((v, i) => v - before[i])) > 1;
  };
  if (!(await panned('ArrowRight'))) failures.push('ArrowRight did not pan');
  if (await panned('KeyD')) failures.push('D still pans');
  // Right-drag pans; a right-click without movement does not.
  const target = () => page.evaluate(() => window.fleetWars.theater.rig.target.toArray());
  const moved = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])) > 1;
  await page.waitForTimeout(2000);
  let before = await target();
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(600);
  if (moved(before, await target())) failures.push('a plain right-click panned');
  before = await target();
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(520, 300, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(600);
  if (!moved(before, await target())) failures.push('right-drag did not pan');
  if (!(await page.evaluate(() => window.fleetWars.theater.rig.lastRightWasPan))) failures.push('right-drag not flagged as a pan');

  await page.keyboard.press('Tab');
  if (!(await page.evaluate(() => window.fleetWars.session.clock.paused))) failures.push('Tab did not pause');
  await page.keyboard.press('Tab');
  if (await page.evaluate(() => window.fleetWars.session.clock.paused)) failures.push('Tab did not resume');

  console.log(`Checked ${ids.length} selectable items; ${fogCheck.unknown.length} fronts start unknown for the Rajians.`);
  if (errors.length) failures.push(...errors.map((e) => `page error: ${e}`));
  await browser.close();
  if (failures.length) {
    console.error('FAIL\n' + failures.join('\n'));
    process.exit(1);
  }
  console.log('PASS');
})();
