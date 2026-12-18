/**
 * Browser check for milestones 1 and 2 (run against `npm run preview`):
 *  - fleets show, can be clicked and box-selected, take right-click orders and S/H/control groups,
 *  - zooming into a front opens its region map, whose systems can be selected,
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
  // Start screen: three enemy difficulties to choose from (milestone 9).
  const startFailures = [];
  await page.waitForSelector('.start .difficulty');
  if ((await page.$$('.start .difficulty')).length !== 3) startFailures.push('the start screen does not offer three difficulties');
  await page.click('.start .difficulty[data-d="hard"]');
  if (!(await page.evaluate(() => document.querySelector('.start .difficulty[data-d="hard"]').classList.contains('on')))) startFailures.push('picking Hard did not select it');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/start.png` : '/tmp/fw-start.png' });
  await page.evaluate(() => window.fleetWars.launch('E2E-1', 'rajian', 'rapid'));
  await page.waitForTimeout(1500);

  const failures = [...startFailures];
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
    // A fleet parked on a front takes the click first, as in any RTS; that counts as reachable.
    const fleetHere = await page.evaluate((id) => {
      const t = window.fleetWars.theater;
      const sel = [...t.selectedFleets];
      if (t.selected?.kind === 'fleet') sel.push(t.selected.fleet);
      return sel.some((f) => t.forces.fleet(f).at.node === id);
    }, id);
    if (sel !== id && !fleetHere) failures.push(`clicking ${id} selected ${sel}`);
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

  // ── Milestone 2: fleets, selection, orders, region maps ──
  await page.evaluate(() => {
    const t = window.fleetWars.theater;
    t.setReveal(false);
    t.select(null);
    window.fleetWars.session.cmd.selectFleets([]);
  });
  const fleetsInfo = await page.evaluate(() => {
    const s = window.fleetWars.session, t = window.fleetWars.theater;
    return s.forces.fleets.map((f) => ({ id: f.id, side: f.side, name: f.name, visible: t.visibleFleets.has(f.id) }));
  });
  for (const f of fleetsInfo) {
    if (f.side === 'rajian' && !f.visible) failures.push(`own fleet ${f.name} not drawn`);
    if (f.side === 'helian' && f.visible) failures.push(`enemy fleet ${f.name} visible through fog at the start`);
  }
  const recon = fleetsInfo.find((f) => f.side === 'rajian' && f.name === 'Recon 1').id;
  const first = fleetsInfo.find((f) => f.side === 'rajian' && f.name === '1st Fleet').id;
  // Click a fleet on screen.
  await page.evaluate((id) => {
    const fw = window.fleetWars, t = fw.theater, fo = fw.session.forces;
    const p = fo.positionOf(fo.fleet(id));
    t.rig.set(new t.rig.target.constructor(p[0], p[2], -p[1]), 2600, t.rig.yaw, 0.6);
  }, recon);
  await page.waitForTimeout(1200);
  const anchor = (id) => page.evaluate((id) => { const t = window.fleetWars.theater; const a = t.fleetView.anchors.get(id); return a ? t.project(a.world) : null; }, id);
  const ra = await anchor(recon);
  if (!ra) failures.push('recon fleet not on screen');
  else {
    await page.mouse.click(ra.x, ra.y);
    await page.waitForTimeout(150);
    const sel = await page.evaluate(() => [...window.fleetWars.theater.selectedFleets]);
    if (sel.length !== 1) failures.push(`clicking a fleet selected ${JSON.stringify(sel)}`);
    if (!(await page.locator('.fleet-panel:not(.hidden) .title').count())) failures.push('fleet panel not shown');
  }
  // Box select both start fleets.
  const fa = await anchor(first);
  if (ra && fa) {
    const x0 = Math.min(ra.x, fa.x) - 40, y0 = Math.min(ra.y, fa.y) - 40, x1 = Math.max(ra.x, fa.x) + 40, y1 = Math.max(ra.y, fa.y) + 40;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const n = await page.evaluate(() => window.fleetWars.theater.selectedFleets.size);
    if (n !== 2) failures.push(`box select picked ${n} fleets (anchors ${JSON.stringify([ra, fa])}, box ${[x0, y0, x1, y1].map(Math.round)})`);
  }
  // Control group: Ctrl+1 then recall with 1.
  await page.keyboard.press('Control+Digit1');
  await page.evaluate(() => window.fleetWars.session.cmd.selectFleets([]));
  await page.keyboard.press('Digit1');
  if ((await page.evaluate(() => window.fleetWars.theater.selectedFleets.size)) !== 2) failures.push('control group 1 did not recall');
  // Right-click a surveyed neighbouring front with the recon ship: an instant fold.
  await page.evaluate((id) => window.fleetWars.session.cmd.selectFleets([id]), recon);
  const fold = await page.evaluate((id) => {
    const fw = window.fleetWars, fo = fw.session.forces, f = fo.fleet(id);
    const here = fo.placePos(f.at);
    const t = fo.map.fronts.find((x) => x.id !== f.at.node && fo.isFoldTarget('rajian', x.id) && fw.session.fog.rajian.get(x.id) !== 'unknown' && x.owner !== 'rajian' && Math.hypot(...x.pos.map((v, i) => v - here[i])) < 2100);
    fw.theater.rig.set(fw.theater.fronts.get(t.id).pos.clone(), 3200, fw.theater.rig.yaw, 0.6);
    return t.id;
  }, recon);
  await page.waitForTimeout(1500);
  const tp = await page.evaluate((id) => window.fleetWars.theater.screenPosition(id), fold);
  await page.mouse.click(tp.x, tp.y, { button: 'right' });
  await page.waitForTimeout(800);
  const after = await page.evaluate((id) => { const f = window.fleetWars.session.forces.fleet(id); return { node: f.at.node, recal: window.fleetWars.session.forces.recalibrating(f) }; }, recon);
  const toastText = await page.evaluate(() => document.querySelector('.order-toast')?.textContent);
  if (after.node !== fold) failures.push(`right-click fold went to ${after.node}, expected ${fold} (toast: ${toastText}; pick ${JSON.stringify(await page.evaluate(([x, y]) => window.fleetWars.theater.pickAt(x, y), [tp.x, tp.y]))})`);
  if (!after.recal) failures.push('no recalibration after the fold');
  // S stops, H holds.
  await page.evaluate((id) => window.fleetWars.session.cmd.selectFleets([id]), first);
  await page.keyboard.press('KeyH');
  if (!(await page.evaluate((id) => window.fleetWars.session.forces.fleet(id).holding, first))) failures.push('H did not hold');
  await page.keyboard.press('KeyS');
  if (await page.evaluate((id) => window.fleetWars.session.forces.fleet(id).holding, first)) failures.push('S did not clear hold');
  // Zooming in opens the region map; its systems can be selected.
  await page.evaluate((node) => { const t = window.fleetWars.theater; t.rig.set(t.fronts.get(node).pos.clone(), 900, t.rig.yaw, 0.7); }, fold);
  await page.waitForTimeout(1200);
  const region = await page.evaluate(() => window.fleetWars.theater.region);
  if (region !== fold) failures.push(`zooming in opened region ${region}`);
  const sys = await page.evaluate((node) => {
    const t = window.fleetWars.theater;
    const ids = t.map.fronts.find((f) => f.id === node).systems.map((s) => s.id);
    for (const id of ids) { const p = t.screenPosition(id); if (p && p.x > 300 && p.x < 980 && p.y > 120 && p.y < 520) return { id, p }; }
    return null;
  }, fold);
  await page.evaluate(() => window.fleetWars.session.cmd.selectFleets([]));
  if (!sys) failures.push('no system on screen in region view');
  else {
    await page.mouse.click(sys.p.x, sys.p.y);
    await page.waitForTimeout(150);
    const sel = await page.evaluate(() => window.fleetWars.theater.selected);
    if (sel?.kind !== 'system') failures.push(`clicking a system selected ${JSON.stringify(sel)} (pick ${JSON.stringify(await page.evaluate(([x, y]) => [window.fleetWars.theater.pickAt(x, y), window.fleetWars.theater.pickFleet(x, y)], [sys.p.x, sys.p.y]))}, fleets ${JSON.stringify(await page.evaluate(() => [...window.fleetWars.theater.selectedFleets]))})`);
  }
  await page.keyboard.press('Backspace');
  if (await page.evaluate(() => window.fleetWars.theater.region)) failures.push('Backspace did not close the region map');
  await page.evaluate(() => { window.fleetWars.session.cmd.selectFleets([]); window.fleetWars.theater.select(null); });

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

  // Battles: two fleets meet; the player takes command, fights by hand, hands back.
  const battle = await page.evaluate(() => {
    const s = window.fleetWars.session;
    const f = s.forces;
    const front = s.map.fronts.find((x) => x.systems.length >= 20) ?? s.map.fronts[0];
    const [a, b] = front.localLanes[0];
    s.fog.helian.set(front.id, 'visible');
    const r = f.createFleet('rajian', 'E2E Guard', { node: front.id, sys: a });
    f.addUnits(r, f.types.idx('fighter'), 24);
    f.addUnits(r, f.types.idx('bomber'), 6);
    const h = f.createFleet('helian', 'E2E Raid', { node: front.id, sys: b });
    f.addUnits(h, f.types.idx('fighter'), 30);
    const res = f.issue(h, { kind: 'move', target: { node: front.id, sys: a } });
    if (!res.ok) return { error: res.reason };
    let guard = 0;
    while (!f.battles.length && guard++ < 2000) f.advance(f.now + 6);
    s.clock.hours = f.now;
    if (!s.clock.paused) s.clock.togglePause();
    const bt = f.battles[0];
    return bt ? { id: bt.id, alert: f.events.some((e) => e.side === 'rajian' && e.alert && e.battle === bt.id) } : null;
  });
  if (!battle || battle.error) failures.push(`no battle started when two fleets met ${battle?.error ?? ''}`);
  else {
    if (!battle.alert) failures.push('no battle alert in the Rajian reports');
    await page.waitForTimeout(400);
    const btn = await page.$('.event-log .item.alert [data-a="command"]');
    if (!btn) failures.push('no Take command button on the battle alert');
    else await btn.click();
    await page.waitForTimeout(500);
    const open = await page.evaluate(() => ({ open: window.fleetWars.session.battleView.open, mode: window.fleetWars.session.clock.mode }));
    if (!open.open) failures.push('Take command did not open the battle view');
    if (open.mode !== 'battle') failures.push(`clock in ${open.mode} mode during a commanded battle`);
    await page.keyboard.press('Tab'); // run the battle clock
    await page.keyboard.press('Control+KeyA');
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(1500);
    const st = await page.evaluate((id) => window.fleetWars.session.forces.battle(id)?.squads.filter((q) => q.side === 'rajian' && q.units.length).map((q) => q.stance), battle.id);
    if (st && st.length && !st.every((x) => x === 'aggressive')) failures.push(`stance hotkey did not reach every squad: ${st.join(',')}`);
    await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/battle.png` : '/tmp/fw-battle.png' });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const closed = await page.evaluate(() => ({ open: window.fleetWars.session.battleView.open, mode: window.fleetWars.session.clock.mode }));
    if (closed.open || closed.mode !== 'world') failures.push('Escape did not hand the battle back');
  }

  // Worlds and economy: stocks in the top bar; the homeworld's system view; queue a building.
  const stocks = await page.$$eval('.topbar .stock', (els) => els.length);
  if (stocks !== 6) failures.push(`top bar shows ${stocks} stocks, not morale, the four stocks and AV cores`);
  await page.evaluate(() => window.fleetWars.theater.select({ kind: 'homeworld', id: 'rajia' }));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  if (!(await page.evaluate(() => window.fleetWars.session.systemView.open))) failures.push('Enter on the homeworld did not open its system view');
  else {
    const panel = await page.$eval('.sv-panel', (e) => e.textContent);
    if (!/Prime/.test(panel)) failures.push('the homeworld panel does not show the Prime class');
    const before = await page.evaluate(() => window.fleetWars.session.economy.of('rajian').find((s) => s.prime).construction.length);
    await page.click('.sv-panel summary');
    await page.click('.sv-panel .opt[data-id="fusion_reactor"]');
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => window.fleetWars.session.economy.of('rajian').find((s) => s.prime).construction.length);
    if (after !== before + 1) failures.push('clicking Fusion reactor did not queue it');
    await page.click('.sv-panel .hull [data-a="ship"][data-id="fighter"][data-n="5"]');
    await page.waitForTimeout(200);
    const q = await page.evaluate(() => window.fleetWars.session.economy.of('rajian').find((s) => s.prime).production.length);
    if (q < 1) failures.push('the fighter order did not reach the production queue');
    await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/system.png` : '/tmp/fw-system.png' });
    // Ground forces: the garrison and the barracks.
    const gpanel = await page.$eval('.sv-panel', (e) => e.textContent);
    if (!/Ground forces/.test(gpanel) || !/Militia|Defender branch/.test(gpanel)) failures.push('the homeworld panel does not show its ground forces');
    await page.click('.sv-panel [data-a="train"][data-id="infiltrator"][data-n="1"]');
    await page.waitForTimeout(200);
    const t = await page.evaluate(() => window.fleetWars.session.economy.of('rajian').find((s) => s.prime).training.length);
    if (t !== 1) failures.push('the infiltrator order did not reach the barracks');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    if (await page.evaluate(() => window.fleetWars.session.systemView.open)) failures.push('Escape did not close the system view');
  }

  // Ground war: a dropship wing over a nest world scouts it and lands from the world panel.
  const nestWorld = await page.evaluate(() => {
    const s = window.fleetWars.session, fr = s.frontier, f = s.forces;
    const worlds = [...fr.worlds.values()];
    const w = worlds.find((x) => fr.species(x.species).threat === 1) ?? worlds[0];
    for (const g of fr.guardians) if (g.node === w.node && g.sys === w.sys) g.health = 0;
    f.explored.rajian.add(s.economy.systemsOf(w.node)[w.sys].id);
    const fl = f.createFleet('rajian', 'Assault Wing', { node: w.node, sys: w.sys });
    f.addUnits(fl, f.types.idx('dropship'), 3);
    f.addUnits(fl, f.types.idx('corvette'), 2);
    fr.aboard(fl).push({ unit: 'infiltrator', count: 5000, level: 1 }, { unit: 'scout', count: 400, level: 1 });
    return { node: w.node, sys: w.sys };
  });
  await page.evaluate(({ node, sys }) => window.fleetWars.session.systemView.show(node, sys), nestWorld);
  await page.waitForTimeout(500);
  const astro = await page.$eval('.sv-panel', (e) => e.textContent);
  if (!/Astrovalent control/.test(astro)) failures.push('the nest world panel does not show Astrovalent control');
  await page.click('.sv-panel [data-a="scout"]');
  await page.waitForTimeout(200);
  if (!/creatures/.test(await page.$eval('.sv-panel', (e) => e.textContent))) failures.push('scouting did not reveal nest strength');
  await page.click('.sv-panel .nest [data-a="land"]:not([disabled])');
  await page.waitForTimeout(200);
  if ((await page.evaluate(() => window.fleetWars.session.frontier.battles.length)) !== 1) failures.push('Land did not start a ground battle');
  for (let k = 0; k < 12; k++) {
    await page.evaluate(() => {
      const c = window.fleetWars.session.clock;
      if (c.paused) c.togglePause();
    });
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/ground.png` : '/tmp/fw-ground.png' });
  const fought = await page.evaluate(() => window.fleetWars.session.frontier.finished.length);
  if (fought < 1) failures.push('the ground battle did not resolve');
  await page.keyboard.press('Escape');

  // Research: R opens the research command; a pre-war technology is researched from the tree.
  await page.evaluate(() => {
    const s = window.fleetWars.session;
    if (!s.clock.paused) s.clock.togglePause();
    s.economy.stocks.rajian.research = 200;
    Object.assign(s.economy.stocks.rajian, { capital: 1e13, materials: 1e9, energy: 1e9 });
  });
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(300);
  if (!(await page.isVisible('.research-view'))) failures.push('R did not open the research command');
  const nodes = await page.$$eval('.rv-node', (e) => e.length);
  if (nodes < 40) failures.push(`the research tree shows only ${nodes} technologies`);
  await page.click('.rv-node [data-a="research"][data-id="r_fold_navigation"]');
  await page.waitForTimeout(200);
  if (!(await page.evaluate(() => window.fleetWars.session.research.has('rajian', 'r_fold_navigation')))) failures.push('researching Fold navigation from the tree failed');
  await page.click('.rv-tabs [data-tab="upgrades"]');
  await page.waitForTimeout(200);
  await page.click('.rv-table [data-a="upgrade"][data-type="1"]:not([disabled])').catch(() => failures.push('no fighter V2 upgrade button'));
  await page.waitForTimeout(200);
  if ((await page.evaluate(() => window.fleetWars.session.research.currentVersion('rajian', 1))) !== 2) failures.push('the fighter V2 upgrade did not start');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/research.png` : '/tmp/fw-research.png' });
  await page.click('.rv-tabs [data-tab="tree"]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/tree.png` : '/tmp/fw-tree.png' });
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(200);
  if (await page.isVisible('.research-view')) failures.push('R did not close the research command');

  // Morale and commanders: the fleet panel names the commander; a dead commander is replaced from it.
  const mFleet = await page.evaluate(() => {
    const s = window.fleetWars.session;
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.counts[1] > 0);
    s.morale.state(f).commander = null;
    s.research.sides.rajian.influence = 50;
    s.cmd.selectFleets([f.id]);
    return f.id;
  });
  await page.waitForTimeout(400);
  const cmdText = await page.$eval('.fleet-panel .command-box', (e) => e.textContent).catch(() => '');
  if (!/No commander/.test(cmdText) || !/Morale/.test(cmdText) || !/Crew/.test(cmdText)) failures.push('the fleet panel does not show commander, morale and crew');
  await page.click('.fleet-panel [data-a="appoint"]').catch(() => failures.push('no Appoint button'));
  await page.waitForTimeout(400);
  if (!(await page.evaluate((id) => !!window.fleetWars.session.morale.state(id).commander, mFleet))) failures.push('appointing a commander failed');
  if (!/Lieutenant Commander/.test(await page.$eval('.fleet-panel .command-box', (e) => e.textContent))) failures.push('the new commander is not a Lieutenant Commander');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/commander.png` : '/tmp/fw-commander.png' });

  // Fleet designer: D opens it for the selected fleet; formation, a group, a drawn play, doctrine and a goal.
  if (!/Hand back to auto|Take over/.test(await page.$eval('.fleet-panel .auto-box', (e) => e.textContent).catch(() => ''))) failures.push('the fleet panel does not show auto command');
  await page.keyboard.press('KeyD');
  await page.waitForTimeout(400);
  if (!(await page.isVisible('.designer-view'))) failures.push('D did not open the fleet designer');
  await page.click('.dv-side [data-a="formation"][data-k="wedge"]').catch(() => failures.push('no wedge button'));
  await page.waitForTimeout(200);
  await page.fill('.dv-side [data-c="fcount"]', '4').catch(() => {});
  await page.click('.dv-side [data-a="form"]').catch(() => failures.push('no Form group button'));
  await page.waitForTimeout(300);
  await page.click('.dv-side [data-a="newplay"]').catch(() => failures.push('no Draw a new play button'));
  await page.waitForTimeout(300);
  const holo = await page.$eval('.dv-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  await page.mouse.click(holo.x + holo.w / 2, holo.y + holo.h * 0.25);
  await page.waitForTimeout(250);
  await page.mouse.click(holo.x + holo.w / 2 - 120, holo.y + holo.h * 0.25);
  await page.waitForTimeout(250);
  await page.fill('.dv-side [data-c="pname"]', 'Hook left');
  await page.click('.dv-side [data-a="saveplay"]').catch(() => failures.push('no Save play button'));
  await page.waitForTimeout(300);
  const dplan = await page.evaluate((id) => {
    const p = window.fleetWars.session.autonomy.plan(id);
    return { formation: p.formation, groups: p.groups.size, plays: p.plays.map((x) => ({ name: x.name, legs: x.routes[0]?.legs })) };
  }, mFleet);
  if (dplan.formation !== 'wedge') failures.push('the wedge formation was not set');
  if (dplan.groups !== 1) failures.push('no group was formed in the designer');
  if (dplan.plays.length !== 1 || dplan.plays[0].name !== 'Hook left' || (dplan.plays[0].legs ?? []).length !== 2 || dplan.plays[0].legs[1].turn >= 0) failures.push(`the drawn play is wrong: ${JSON.stringify(dplan.plays)}`);
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/designer.png` : '/tmp/fw-designer.png' });
  await page.click('.rv-tabs [data-tab="doctrine"]');
  await page.waitForTimeout(250);
  await page.click('.dv-doc[data-k="aggressive"]').catch(() => failures.push('no aggressive doctrine card'));
  await page.waitForTimeout(200);
  await page.click('[data-a="addgoal"]').catch(() => failures.push('no Add goal button'));
  await page.waitForTimeout(250);
  const dgoal = await page.evaluate((id) => { const s = window.fleetWars.session; const f = s.forces.fleet(id); const p = s.autonomy.plan(id); return { doctrine: p.doctrine, stance: f.stance, goals: p.goals.length }; }, mFleet);
  if (dgoal.doctrine !== 'aggressive' || dgoal.stance !== 'aggressive') failures.push('setting the aggressive doctrine failed');
  if (dgoal.goals !== 1) failures.push('adding a goal failed');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/doctrine.png` : '/tmp/fw-doctrine.png' });
  await page.keyboard.press('KeyD');
  await page.waitForTimeout(300);
  if (await page.isVisible('.designer-view')) failures.push('D did not close the fleet designer');
  await page.keyboard.press('KeyS');
  await page.waitForTimeout(300);
  if (await page.evaluate((id) => window.fleetWars.session.autonomy.plan(id).auto, mFleet)) failures.push('a direct order did not take the fleet off auto');

  // The enemy AI plays the Helians (milestone 9), and a Rajian fleet can cloak once it is researched.
  const aiState = await page.evaluate(() => {
    const s = window.fleetWars.session;
    return { side: s.ai.side, difficulty: s.ai.difficulty, roles: s.ai.roles.size, status: s.ai.status() };
  });
  if (aiState.side !== 'helian' || aiState.difficulty !== 'medium') failures.push(`the AI is not the medium Helian: ${JSON.stringify(aiState)}`);
  if (aiState.roles < 1) failures.push(`the AI has assigned no fleets: ${aiState.status}`);
  const cloakFleet = await page.evaluate(() => {
    const s = window.fleetWars.session;
    s.research.sides.rajian.done.add('r_early_cloaking');
    const f = s.forces.createFleet('rajian', 'Ambush Flight', { node: 'rajia', sys: 0 });
    s.forces.addUnits(f, s.forces.types.idx('fighter'), 6);
    s.cmd.selectFleets([f.id]);
    return f.id;
  });
  await page.waitForTimeout(500);
  await page.click('.fleet-panel [data-a="cloak"]').catch(() => failures.push('no Cloak button on the fleet panel'));
  await page.waitForTimeout(400);
  if (!(await page.evaluate((id) => window.fleetWars.session.forces.fleet(id).cloaked, cloakFleet))) failures.push('the Cloak button did not cloak the fleet');
  if (!(await page.isVisible('.fleet-panel .cloaked'))) failures.push('the fleet panel does not show the fleet as cloaked');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/cloak.png` : '/tmp/fw-cloak.png' });

  // Save and load (milestone 11): Ctrl+S saves, the menu lists the save, Load brings the same world back.
  const beforeSave = await page.evaluate(() => {
    const s = window.fleetWars.session;
    return { hours: s.forces.now, fleets: s.forces.fleets.length, ships: s.forces.fleets.reduce((a, f) => a + s.forces.size(f), 0), seed: s.map.seed };
  });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+KeyS');
  await page.waitForFunction(async () => (await window.fleetWars.listSaves()).some((m) => m.id !== 'auto'), null, { timeout: 15000 }).catch(() => failures.push('Ctrl+S did not save the game'));
  await page.click('.topbar [data-a="menu"]');
  await page.waitForSelector('.start .save-row', { timeout: 15000 }).catch(() => failures.push('the start screen does not list saved games'));
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/saves.png` : '/tmp/fw-saves.png' });
  await page.click('.start .save-row:not([data-id="auto"]) [data-a="load"]').catch(() => failures.push('no Load button on a manual save'));
  await page.waitForFunction(() => !!window.fleetWars.session, null, { timeout: 30000 }).catch(() => failures.push('loading the save did not start a game'));
  const afterLoad = await page.evaluate(() => {
    const s = window.fleetWars.session;
    return s ? { hours: s.forces.now, fleets: s.forces.fleets.length, ships: s.forces.fleets.reduce((a, f) => a + s.forces.size(f), 0), seed: s.map.seed } : null;
  });
  if (JSON.stringify(afterLoad) !== JSON.stringify(beforeSave)) failures.push(`the loaded game differs from the saved one: ${JSON.stringify(beforeSave)} vs ${JSON.stringify(afterLoad)}`);
  await page.waitForTimeout(500);

  // The campaign (milestone 10): the war room opens on C, first contact brings Phase 1 and the Valor's battle.
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(400);
  if (!(await page.isVisible('.campaign-view'))) failures.push('C did not open the war room');
  const preText = (await page.textContent('.cv-body').catch(() => '')) || '';
  if (!/Pre-war/.test(preText) || !/Objectives/.test(preText) || !/Anchor battles/.test(preText)) failures.push(`the war room does not show the pre-war act: ${preText.slice(0, 120)}`);
  const contact = await page.evaluate(() => {
    const s = window.fleetWars.session;
    s.campaign.firstContact(true);
    const v = s.campaign.anchors.get('valor');
    return { act: s.campaign.act.id, phase: s.economy.phase(), fired: v.fired, battle: v.battle, place: v.place };
  });
  if (contact.act !== 'P1A1' || contact.phase !== 1 || !contact.fired || contact.battle === null) failures.push(`first contact did not open P1A1 with the Valor's battle: ${JSON.stringify(contact)}`);
  await page.waitForTimeout(600);
  const p1Text = (await page.textContent('.cv-body').catch(() => '')) || '';
  if (!/P1A1/.test(p1Text) || !/Loss of the Valor/.test(p1Text)) failures.push('the war room did not move to P1A1');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/warroom.png` : '/tmp/fw-warroom.png' });
  await page.click('.campaign-view [data-a="advance"]').catch(() => failures.push('no Advance button in the war room'));
  await page.waitForTimeout(300);
  if (await page.evaluate(() => window.fleetWars.session.campaign.act.id) !== 'P1A1') failures.push('the act advanced with its objectives undone');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(300);
  if (await page.isVisible('.campaign-view')) failures.push('C did not close the war room');
  if (!/P1A1/.test((await page.textContent('.topbar .meta')) || '')) failures.push('the top bar does not show the act');
  // The war's end: the end screen offers the way back.
  await page.evaluate(() => {
    const s = window.fleetWars.session;
    s.campaign.goTo('P3A1');
    s.morale.empire.helian = 0;
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const s = window.fleetWars.session;
    s.campaign.advance(s.forces.now + 31);
  });
  await page.waitForSelector('.outcome-overlay', { timeout: 5000 }).catch(() => failures.push('no end-of-war screen when the enemy morale fell to zero'));
  const endText = (await page.textContent('.outcome-overlay').catch(() => '')) || '';
  if (!/Victory/.test(endText) || !/Return to menu/.test(endText)) failures.push(`the end-of-war screen is wrong: ${endText.slice(0, 120)}`);
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/victory.png` : '/tmp/fw-victory.png' });

  // The opening tutorial (milestone 11): moving the camera finishes the first step; Next and Skip work.
  await page.evaluate(() => window.fleetWars.launch('e2e', 'rajian', 'standard', 'medium', true));
  await page.waitForSelector('.tutorial', { timeout: 15000 }).catch(() => failures.push('the tutorial card did not open'));
  const tut1 = (await page.textContent('.tutorial').catch(() => '')) || '';
  if (!/part 1 of 8/.test(tut1)) failures.push(`the tutorial does not start at part 1 of 8: ${tut1.slice(0, 100)}`);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(250);
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(150);
  }
  await page.waitForFunction(() => window.fleetWars.session.tutorial.index >= 1, null, { timeout: 8000 }).catch(() => failures.push('moving the camera did not finish the first tutorial step'));
  await page.click('.tutorial [data-a="next"]').catch(() => failures.push('no Next on the tutorial card'));
  await page.waitForTimeout(300);
  if ((await page.evaluate(() => window.fleetWars.session.tutorial.index)) < 2) failures.push('Next did not pass the tutorial step');
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/tutorial.png` : '/tmp/fw-tutorial.png' });
  await page.click('.tutorial [data-a="skip"]').catch(() => failures.push('no Skip on the tutorial card'));
  await page.waitForTimeout(300);
  if (await page.isVisible('.tutorial')) failures.push('Skip did not close the tutorial');

  // Sound (milestone 11): M and the SND button mute and unmute.
  const muted0 = await page.evaluate(() => document.querySelector('.topbar [data-a="sound"]').classList.contains('off'));
  await page.keyboard.press('KeyM');
  await page.waitForTimeout(400);
  const muted1 = await page.evaluate(() => document.querySelector('.topbar [data-a="sound"]').classList.contains('off'));
  if (muted0 === muted1) failures.push('M did not toggle the sound');
  await page.click('.topbar [data-a="sound"]');
  await page.waitForTimeout(400);
  if ((await page.evaluate(() => document.querySelector('.topbar [data-a="sound"]').classList.contains('off'))) !== muted0) failures.push('the SND button did not toggle the sound back');

  // The Fleet Academy (milestone 11): from the start screen, run a plan, then play a lesson in the theater.
  await page.click('.topbar [data-a="menu"]');
  await page.waitForSelector('.start [data-act="academy"]', { timeout: 15000 });
  await page.click('.start [data-act="academy"]');
  await page.waitForSelector('.academy', { timeout: 5000 }).catch(() => failures.push('the Fleet Academy did not open'));
  if ((await page.$$('.academy .ac-item')).length !== 8) failures.push('the Fleet Academy does not list eight lessons');
  await page.click('.academy .ac-plan [data-a="run"]');
  await page.waitForSelector('.academy .ac-result', { timeout: 30000 }).catch(() => failures.push('Run it showed no result'));
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/academy.png` : '/tmp/fw-academy.png' });
  await page.click('.academy .ac-item[data-i="7"]');
  await page.click('.academy .ac-plan[data-plan="right"] [data-a="play"]');
  await page.waitForSelector('.lesson-card', { timeout: 15000 }).catch(() => failures.push('Play it did not open the lesson'));
  const lesson = await page.evaluate(async () => {
    const s = window.fleetWars.session;
    const saved = await window.fleetWars.saveGame(false);
    for (let i = 0; i < 400 && !s.lesson.verdict; i++) {
      s.clock.hours = s.forces.now + 6;
      await new Promise((r) => setTimeout(r, 10));
      if (s.clock.paused) s.clock.togglePause();
    }
    return { saved, verdict: s.lesson.verdict };
  });
  if (lesson.saved) failures.push('an Academy game was saved');
  if (!lesson.verdict || !lesson.verdict.success) failures.push(`the retreat lesson played in the theater did not end in success: ${JSON.stringify(lesson.verdict)}`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/lesson.png` : '/tmp/fw-lesson.png' });
  await page.click('.lesson-card [data-a="back"]').catch(() => failures.push('no Back to the Academy on the lesson card'));
  await page.waitForSelector('.academy', { timeout: 15000 }).catch(() => failures.push('Back to the Academy did not reopen it'));

  console.log(`Enemy AI: ${aiState.status}`);
  console.log(`Checked ${ids.length} selectable items; ${fogCheck.unknown.length} fronts start unknown for the Rajians; recon folded to ${fold}.`);
  if (errors.length) failures.push(...errors.map((e) => `page error: ${e}`));
  await browser.close();
  if (failures.length) {
    console.error('FAIL\n' + failures.join('\n'));
    process.exit(1);
  }
  console.log('PASS');
})();
