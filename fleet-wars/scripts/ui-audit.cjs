// UI audit (npm run audit:ui, against npm run preview): for each screen size and view, reports HUD panels that
// overlap, panels off-screen, clipped text and buttons drawn on top of each other, and saves a screenshot of each.
const { chromium } = require('playwright');
const OUT = process.env.OUT || '/tmp/fw-ui-audit';
require('fs').mkdirSync(OUT, { recursive: true });
const SIZES = (process.env.SIZES || '1280x720,1366x768,1600x900,1920x1080').split(',').map((s) => s.split('x').map(Number));
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const HUD = ['.topbar', '.fleet-list', '.legend', '.selection:not(.fleet-panel)', '.fleet-panel', '.command-card', '.event-log', '.tutorial', '.toast', '.debug'];
async function measure(page, sel) {
  return page.evaluate((sel) => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.display !== 'none' && cs.visibility !== 'hidden' && !e.closest('.hidden') && !e.closest('details:not([open]) > :not(summary)') && Number(cs.opacity) > 0.05; };
    const boxes = [];
    for (const s of sel) for (const e of document.querySelectorAll(s)) if (vis(e)) { const r = e.getBoundingClientRect(); boxes.push({ s, x: r.left, y: r.top, r: r.right, b: r.bottom }); }
    const W = innerWidth, H = innerHeight;
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.s === b.s) continue;
      const w = Math.min(a.r, b.r) - Math.max(a.x, b.x), h = Math.min(a.b, b.b) - Math.max(a.y, b.y);
      if (w > 2 && h > 2) overlaps.push(`${a.s} × ${b.s} (${Math.round(w)}×${Math.round(h)})`);
    }
    const off = boxes.filter((a) => a.x < -1 || a.y < -1 || a.r > W + 1 || a.b > H + 1).map((a) => `${a.s} [${Math.round(a.x)},${Math.round(a.y)},${Math.round(a.r)},${Math.round(a.b)}]`);
    // clipped text in buttons and labels; sibling buttons overlapping each other
    const clipped = [];
    for (const e of document.querySelectorAll('button, .btn, .k, .v, h3, h4, .fn, .ln')) {
      if (!vis(e)) continue;
      if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible') clipped.push((e.className || e.tagName) + ': ' + (e.textContent || '').trim().slice(0, 30));
    }
    const btnOverlap = [];
    // A button scrolled out of a panel is clipped by that panel, so it is not drawn.
    const clippedOut = (e) => { const r = e.getBoundingClientRect(); for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === 'visible') continue; const q = p.getBoundingClientRect(); if (r.bottom <= q.top + 1 || r.top >= q.bottom - 1) return true; } return false; };
    const btns = [...document.querySelectorAll('button')].filter((e) => vis(e) && !clippedOut(e)).map((e) => ({ e, r: e.getBoundingClientRect() }));
    for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) {
      const a = btns[i].r, b = btns[j].r;
      if (btns[i].e.contains(btns[j].e) || btns[j].e.contains(btns[i].e)) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 2) btnOverlap.push(`"${btns[i].e.textContent.trim().slice(0, 14)}" × "${btns[j].e.textContent.trim().slice(0, 14)}"`);
    }
    // Top bar pieces (clock, speed buttons, stocks, side buttons) must not slide under each other.
    const tb = [...document.querySelectorAll('.topbar .side > *, .topbar .clock, .topbar .speeds .btn, .topbar .stock')].filter(vis);
    for (let i = 0; i < tb.length; i++) for (let j = i + 1; j < tb.length; j++) {
      if (tb[i].contains(tb[j]) || tb[j].contains(tb[i])) continue;
      const a = tb[i].getBoundingClientRect(), b = tb[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) overlaps.push(`topbar ${tb[i].className || tb[i].tagName} × ${tb[j].className || tb[j].tagName}`);
    }
    return { overlaps, off, clipped: [...new Set(clipped)].slice(0, 12), btnOverlap: btnOverlap.slice(0, 12) };
  }, sel);
}
(async () => {
  const b = await chromium.launch();
  const report = [];
  for (const [w, h] of SIZES) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    p.on('pageerror', (e) => report.push(`PAGEERROR ${e.message}`));
    await p.goto(`${process.env.URL || 'http://localhost:4173'}/?seed=e2e`);
    await p.waitForSelector('.start .faction');
    const shot = async (name, sel = HUD) => {
      await p.waitForTimeout(500);
      await p.screenshot({ path: `${OUT}/${name}-${w}.png` });
      const m = await measure(p, sel);
      report.push(`[${w}x${h}] ${name}: overlaps ${m.overlaps.length ? m.overlaps.join('; ') : '-'} | off ${m.off.join('; ') || '-'} | clipped ${m.clipped.join('; ') || '-'} | btn ${m.btnOverlap.join('; ') || '-'}`);
    };
    const want = (n) => !ONLY || ONLY.includes(n);
    // ONLY=start,fleet,… limits the views; SIZES=1280x720,… the screen sizes; OUT the screenshot folder.
    if (want('start')) await shot('start', ['.start .col', '.start .saves']);
    await p.evaluate(() => window.fleetWars.launch('e2e', 'rajian', 'standard', 'medium', true));
    await p.waitForTimeout(1200);
    if (want('tutorial')) await shot('tutorial');
    await p.evaluate(() => { const s = window.fleetWars.session; s.tutorial.skip(); s.tutorialView.update(); });
    // fill the log and fleets
    await p.evaluate(() => {
      const s = window.fleetWars.session;
      for (let i = 0; i < 8; i++) { const f = s.forces.createFleet('rajian', `Task Force ${i + 1} Long Name`, { node: 'rajia', sys: 0 }); s.forces.addUnits(f, s.forces.types.idx('fighter'), 10 + i); s.forces.addUnits(f, s.forces.types.idx('bomber'), 5); }
      for (let i = 0; i < 14; i++) s.cmd.toast?.('x');
      for (let i = 0; i < 14; i++) s.forces.events.push({ hours: s.forces.now, side: 'rajian', text: `Battle at Xanorion, Valis Outpost: a long report line number ${i} with more words to wrap`, alert: false });
    });
    if (want('idle')) await shot('idle');
    await p.evaluate(() => { const s = window.fleetWars.session; const f = s.forces.fleets.filter((x) => x.side === 'rajian').slice(-1)[0]; s.cmd.selectFleets([f.id]); });
    if (want('fleet')) await shot('fleet');
    await p.evaluate(() => { const s = window.fleetWars.session; s.cmd.selectFleets(s.forces.fleets.filter((x) => x.side === 'rajian').slice(-4).map((f) => f.id)); });
    if (want('multi')) await shot('multi');
    await p.evaluate(() => { const s = window.fleetWars.session; s.cmd.selectFleets([]); window.fleetWars.theater.select(null); });
    await p.evaluate(() => { const t = window.fleetWars.theater; const fr = window.fleetWars.session.map.fronts[3]; t.select({ kind: 'front', id: fr.id }); t.onSelect?.(t.selected); });
    if (want('front')) await shot('front');
    await p.evaluate(() => window.fleetWars.theater.select(null));
    if (want('help')) { await p.keyboard.press('F1'); await shot('help', ['.help .panel']); await p.keyboard.press('F1'); }
    if (want('debug')) { await p.keyboard.press('F9'); await shot('debug'); await p.keyboard.press('F9'); }
    if (want('research')) { await p.keyboard.press('KeyR'); await shot('research', ['.topbar', '.research-view .panel']); await p.keyboard.press('Escape'); }
    if (want('war')) { await p.keyboard.press('KeyC'); await shot('war', ['.topbar', '.campaign-view .panel']); await p.keyboard.press('Escape'); }
    if (want('system')) {
      await p.evaluate(() => window.fleetWars.session.systemView.show('rajia', 0));
      await shot('system', ['.topbar', '.sv-head', '.sv-list', '.sv-panel', '.sv-toast']);
      await p.evaluate(() => window.fleetWars.session.systemView.close());
    }
    if (want('designer')) {
      await p.evaluate(() => { const s = window.fleetWars.session; const f = s.forces.fleets.filter((x) => x.side === 'rajian').slice(-1)[0]; s.cmd.selectFleets([f.id]); s.cmd.openDesigner(); });
      await shot('designer', ['.topbar', '.designer-view .panel']);
      await p.keyboard.press('Escape');
    }
    await p.close();
  }
  await b.close();
  console.log(report.join('\n'));
  const bad = report.filter((l) => /overlaps (?!-)|off (?!-)|PAGEERROR/.test(l));
  console.log(bad.length ? `${bad.length} view(s) with problems` : 'No overlaps, nothing off-screen.');
  process.exit(bad.length ? 1 : 0);
})();
