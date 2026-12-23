// Which work sites stand where on the map, and who is working at them: mines dug at the lodes people can use,
// quarries where stone is being cut, the charcoal burners' clearings, and the places to stand at each smithy,
// kiln and loom. work-art.js paints them; tribe-map.js lends its canvas, camera and the fitted buildings.
//
// In the simulation the smith, the potter and the weaver work at a spot beside the town's fire. Here they are
// shown at their own workshop instead: only where they are drawn is moved, the simulation knows nothing of it.
const WorkSites = (() => {
  let M = null; // what tribe-map.js lends: ctx(), cam, snap(), world(), sx, sy, onScreen, fit, clashes, obb, tileAt, knows, snow(), dpr(), h, lodeCol
  const DAY = 480; // ticks
  const smooth = (v) => { const u = Math.max(0, Math.min(1, v)); return u * u * (3 - 2 * u); };

  // ---------- pictures: each painted once for a zoom step and a depth of snow, and stamped after ----------
  const pics = new Map(), STEP = Math.pow(2, 0.25), PAINTS = 4;
  let frame = 0, paints = 0;
  function tick() {
    frame++;
    paints = 0;
    if (frame % 300 === 0) for (const [k, e] of pics) if (e.used < frame - 600) pics.delete(k);
  }
  function stamp(key, x, y, R, paint, k = 1) {
    const s = M.cam().s * k, g = M.ctx();
    const sq = Math.pow(STEP, Math.ceil(Math.log(Math.max(6, s * M.dpr())) / Math.log(STEP))), sn = Math.round(M.snow() * 6) / 6;
    let e = pics.get(key);
    // one that is only a little out of date stands in when many need painting at once
    if (!e || ((e.sq !== sq || e.sn !== sn) && paints < PAINTS)) {
      paints++;
      const n = Math.max(8, Math.ceil(sq * R * 2)), c = document.createElement('canvas');
      c.width = c.height = n;
      const pg = c.getContext('2d');
      pg.setTransform(sq, 0, 0, sq, n / 2, n / 2);
      paint(pg, sq, sn);
      pics.set(key, (e = { c, sq, sn, R: n / 2 / sq }));
    }
    e.used = frame;
    g.drawImage(e.c, x - e.R * s, y - e.R * s, e.R * 2 * s, e.R * 2 * s);
  }

  // ---------- finding room: nothing stands on a tree, a field, the water, a street or a house ----------
  function free(x, y, r, parts) {
    const { T, world, tileAt } = M, W = world();
    if (x - r < 1 || y - r < 1 || x + r > W.W - 1 || y + r > W.H - 1) return false;
    const q = r * 0.8;
    for (let ty = Math.floor(y - q); ty <= Math.floor(y + q); ty++)
      for (let tx = Math.floor(x - q); tx <= Math.floor(x + q); tx++) {
        const t = tileAt(tx, ty);
        if (t === T.WATER || t === T.TREE || t === T.FIELD) return false;
      }
    if (parts && parts.some((p) => Math.hypot(p.x - x, p.y - y) < p.r + r)) return false;
    return !M.clashes(M.obb(x, y, 0, [r * 0.95, r * 0.95, 0, 0], 1));
  }
  // the free place nearest to where it should be, at most `far` tiles off
  function room(x, y, r, far, parts, seed = 0, from = 0) {
    if (!from && free(x, y, r, parts)) return { x, y, r };
    for (let d = Math.max(0.5, from); d <= far; d += 0.5)
      for (let k = 0; k < 12; k++) {
        const a = (k * 5 + seed) * (Math.PI / 6), X = x + Math.cos(a) * d, Y = y + Math.sin(a) * d;
        if (free(X, Y, r, parts)) return { x: X, y: Y, r };
      }
    return null;
  }
  // Layouts are kept, and looked at again now and then: a thing stays where it is for as long as it has room there
  const plans = new Map();
  function layout(key, sig, make) {
    let e = plans.get(key);
    if (e && e.sig === sig && frame - e.at < 300) return e;
    if (e && e.sig === sig && e.parts.every((p) => free(p.x, p.y, p.r * 0.96))) {
      e.at = frame + ((e.seed * 7) % 60);
      return e;
    }
    e = { sig, at: frame, seed: Math.abs(key.split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 997, parts: [] };
    make(e);
    e.by = {};
    for (const p of e.parts) e.by[p.kind] = p;
    plans.set(key, e);
    return e;
  }
  const put = (e, kind, p) => p && e.parts.push({ kind, ...p });

  // ---------- mines ----------
  const NEEDS = { copper: ['copper'], tin: ['bronze'], iron: ['iron'], salt: ['pottery'], amber: ['barter'], dye: ['weaving', 'hides'] };
  // 0 nobody can use it yet, 1 dug from the top, 2 with a timbered shaft; known afresh for each snapshot
  let workedFor = null;
  const worked = new Map();
  function levelOf(x, y, kind) {
    const snap = M.snap();
    if (workedFor !== snap) { workedFor = snap; worked.clear(); }
    const k = y * 4096 + x;
    if (worked.has(k)) return worked.get(k);
    let lvl = 0, best = 24;
    for (const st of snap.settlements) {
      if (!st.pop || st.nomad || st.steppe) continue;
      const d = Math.hypot(st.x - x, st.y - y);
      if (d >= best || !NEEDS[kind].some((t) => M.knows(st.clan, t))) continue;
      best = d;
      lvl = M.knows(st.clan, 'iron') ? 2 : 1;
    }
    worked.set(k, lvl);
    return lvl;
  }
  const METAL = { copper: 1, tin: 1, iron: 1 };
  function mineOf(x, y, kind) {
    const lvl = levelOf(x, y, kind);
    if (!lvl) return null;
    const e = layout('m' + x + ',' + y, lvl, (e) => {
      const main = room(x + 0.5, y + 0.5, METAL[kind] ? 0.95 : 1.05, 4, null, e.seed);
      if (!main) return;
      put(e, METAL[kind] ? 'pit' : kind, main);
      if (METAL[kind]) {
        if (lvl > 1) put(e, 'shaft', room(main.x, main.y, 0.6, 3, e.parts, e.seed, 1.5));
        put(e, 'spoil', room(main.x, main.y, 0.55, 3, e.parts, e.seed + 4, 1.5));
        put(e, 'ore', room(main.x, main.y, 0.5, 3, e.parts, e.seed + 8, 1.5));
      }
      put(e, 'shelter', room(main.x, main.y, 0.5, 3.4, e.parts, e.seed + 2, 1.6));
    });
    return e.parts.length ? e : null;
  }
  // whether a lode has a mine on it; the bare outcrop is drawn where it has none
  const mined = (x, y, kind, s) => (s < 8 ? levelOf(x, y, kind) > 0 : !!mineOf(x, y, kind));
  function mine(x, y, kind, s) {
    const { sx, sy } = M, ore = M.lodeCol[kind];
    if (s < 8) {
      if (!levelOf(x, y, kind)) return;
      const g = M.ctx(), px = sx(x + 0.5), py = sy(y + 0.5), r = Math.max(2.2, s * 0.95);
      WorkArt.disc(g, px, py, r, 'rgba(142,130,112,0.75)');
      WorkArt.disc(g, px + r * 0.08, py + r * 0.08, r * 0.56, METAL[kind] ? '#4a3f34' : ore[0]);
      WorkArt.disc(g, px - r * 0.62, py + r * 0.5, r * 0.3, ore[1]);
      return;
    }
    const e = mineOf(x, y, kind);
    if (!e) return;
    const lvl = levelOf(x, y, kind);
    for (const p of e.parts) {
      const X = sx(p.x), Y = sy(p.y), id = e.seed;
      if (!M.onScreen(X, Y, s * 1.6)) continue;
      const key = 'm' + x + ',' + y + p.kind + lvl;
      if (p.kind === 'pit') stamp(key, X, Y, 1.4, (g, px, sn) => WorkArt.pit(g, px, sn, id, ore, lvl > 1));
      else if (p.kind === 'shaft') stamp(key, X, Y, 0.8, (g, px, sn) => WorkArt.shaft(g, px, sn, id, ore));
      else if (p.kind === 'spoil') stamp(key, X, Y, 0.9, (g, px, sn) => WorkArt.spoil(g, px, sn, id, ore));
      else if (p.kind === 'ore') stamp(key, X, Y, 0.75, (g, px, sn) => WorkArt.oreYard(g, px, sn, id, ore));
      else if (p.kind === 'shelter') stamp(key, X, Y, 0.7, (g, px, sn) => WorkArt.shelter(g, px, sn, id, lvl > 1 ? 'thatch' : 'hide'));
      else stamp(key, X, Y, 1.4, (g, px, sn) => ({ salt: WorkArt.saltPans, amber: WorkArt.amberDig, dye: WorkArt.dyeWorks })[kind](g, px, sn, id, ore));
    }
  }
  // the mines and quarries lie over the gardens and trodden ground, under the houses
  function drawMines(s) {
    if (s < 3) return;
    for (const [x, y, kind] of M.world().lodes || []) if (M.onScreen(M.sx(x), M.sy(y), s * 9)) mine(x, y, kind, s);
    drawQuarries(s);
  }

  // ---------- quarries: opened where someone is seen cutting stone, grown over some days after the last of them ----------
  const quarries = new Map();
  const blockOf = (x, y) => (Math.floor(y) >> 2) * 4096 + (Math.floor(x) >> 2);
  const gone = (q, now) => (now < q.last ? 0 : 1 - Math.max(0, Math.min(1, (now - q.last - DAY * 2) / DAY)));
  function drawQuarries(s) {
    if (s < 8) return;
    const now = M.snap().tick, g = M.ctx();
    for (const [k, q] of quarries) {
      const a = gone(q, now);
      if (a <= 0) { quarries.delete(k); continue; }
      const e = quarryOf(k, q), p = e.parts[0];
      if (!p || !M.onScreen(M.sx(p.x), M.sy(p.y), s * 1.6)) continue;
      const was = g.globalAlpha;
      g.globalAlpha = was * a * smooth((performance.now() - q.born) / 2500);
      stamp('q' + k, M.sx(p.x), M.sy(p.y), 1.35, (pg, px, sn) => WorkArt.quarry(pg, px, sn, e.seed));
      g.globalAlpha = was;
    }
  }
  const quarryOf = (k, q) => layout('q' + k, 1, (e) => put(e, 'quarry', room(q.x, q.y, 0.95, 3, null, e.seed)));

  // ---------- charcoal burners ----------
  // The clearing the simulation names is a tile at the wood's edge, sometimes under a big building's corner: the
  // mounds go to the nearest open ground
  function clampOf(st) {
    const [x, y] = st.clamp;
    return layout('c' + st.id, x + ',' + y, (e) => {
      const main = room(x + 0.5, y + 0.5, 0.62, 5, null, e.seed);
      if (!main) return;
      put(e, 'burning', main);
      put(e, 'bloomery', room(main.x + 1.5, main.y, 0.62, 3, e.parts, e.seed) || room(main.x, main.y, 0.55, 4, e.parts, e.seed, 1.3));
      put(e, 'stacked', room(main.x - 1.3, main.y + 0.2, 0.6, 2, e.parts, e.seed + 3));
      put(e, 'open', room(main.x, main.y + 1.3, 0.6, 2, e.parts, e.seed + 5));
      put(e, 'wood', room(main.x, main.y, 0.45, 3, e.parts, e.seed + 1, 1.2));
      put(e, 'shelter', room(main.x, main.y, 0.5, 3.5, e.parts, e.seed + 6, 1.4));
    });
  }
  function smoke(g, x, y, s, t, seed, rate, a) {
    for (let k = 0; k < 4; k++) {
      const f = (t * rate + k / 4 + seed) % 1;
      WorkArt.disc(g, x + Math.sin(t * 0.8 + k * 1.7) * s * 0.22 * f + f * s * 0.3, y - f * s * 1.5, s * (0.08 + 0.24 * f), `rgba(128,130,138,${a * (1 - f) * Math.min(1, f * 5)})`);
    }
  }
  function glow(g, x, y, r, a, c = '255,140,44') {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,226,150,${a})`);
    gr.addColorStop(0.3, `rgba(${c},${a * 0.8})`);
    gr.addColorStop(1, `rgba(${c},0)`);
    WorkArt.disc(g, x, y, r, gr);
  }
  function drawClamps(s, t) {
    const snap = M.snap(), g = M.ctx(), { sx, sy } = M;
    if (s < 3) return;
    for (const st of snap.settlements) {
      if (!st.clamp) continue;
      if (!M.onScreen(sx(st.clamp[0]), sy(st.clamp[1]), s * 8)) continue;
      if (s < 8) {
        const x = sx(st.clamp[0] + 0.5), y = sy(st.clamp[1] + 0.5);
        WorkArt.disc(g, x, y, s * 0.6, 'rgba(30,25,22,0.8)');
        smoke(g, x, y, s, t, 0, 0.3, 0.5);
        continue;
      }
      const e = clampOf(st), ore = M.lodeCol[M.knows(st.clan, 'iron') ? 'iron' : 'copper'], id = e.seed;
      for (const p of e.parts) {
        const x = sx(p.x), y = sy(p.y), key = 'c' + st.id + p.kind;
        if (p.kind === 'wood') stamp(key, x, y, 0.65, (pg, px, sn) => WorkArt.cordwood(pg, px, sn, id));
        else if (p.kind === 'shelter') stamp(key, x, y, 0.7, (pg, px, sn) => WorkArt.shelter(pg, px, sn, id, 'thatch'));
        else if (p.kind === 'bloomery') {
          stamp(key + ore[0], x, y, 0.95, (pg, px, sn) => WorkArt.bloomery(pg, px, sn, id, ore));
          bloomLive(g, x, y, s, t, 'c' + st.id);
        } else stamp(key, x, y, 0.85, (pg, px, sn) => WorkArt.clamp(pg, px, sn, id, p.kind === 'burning' ? 0 : p.kind === 'stacked' ? 1 : 2));
        if (p.kind === 'burning') smoke(g, x, y, s, t, id * 0.1, 0.22, 0.4);
      }
    }
  }
  function bloomLive(g, x, y, s, t, key) {
    const at = busy(key), f = 0.86 + 0.14 * Math.sin(t * 9 + x) * Math.sin(t * 5.3), hot = at[0] || at[1] ? 1 : 0.5;
    glow(g, x, y, s * 0.3 * f, hot);
    glow(g, x, y + s * 0.3, s * 0.2 * f, hot * 0.9);
    g.save();
    g.translate(x - s * 0.36, y);
    g.scale(s, s);
    WorkArt.bellows(g, at[1] ? 0.5 + 0.5 * Math.sin(t * 3.4) : 0.35);
    g.restore();
  }

  // ---------- the places to stand: [x, y, the way they face], about the middle of the workshop ----------
  const { FORGE, KILN } = WorkArt;
  const STAND = {
    forge: [[0.52, 0.5, -1, -0.15], [-0.58, 1.02, 0.15, -1], [0.14, 1.04, -0.1, -1]], // the smith, the one at the bellows, the striker
    kiln: [[0.64, 0.5, -1, -0.15], [-0.22, 0.82, 0, -1]], // the potter at the wheel, the one who feeds the fire
    'y:forge': [[0.36, 0.34, -1, -0.5]],
    'y:kiln': [[0.38, 0.34, -1, -0.5]],
    'y:loom': [[-0.17, 0.18, 0, -1]],
    pit: [[-0.4, 0.22, -1, 0.1], [0.36, 0.36, 1, 0.6], [0.02, -0.3, -0.2, -1]],
    shaft: [[0.78, 0.04, -1, 0]],
    ore: [[-0.02, -0.02, -1, -0.4]],
    quarry: [[-0.22, 0.24, 0, -1], [0.3, 0.26, 0, -1], [-0.62, 0.2, 0, -1]],
    bloomery: [[0.14, 0.88, -0.1, -1], [-0.98, 0.02, 1, 0], [0.66, 0.16, -1, -0.2]], // the one who taps it, the bellows, the one who feeds it
  };
  const who = new Map(); // person -> { site, slot, dx, dy }: how far from where the simulation has them they are shown
  let taken = new Map(); // site -> the person in each of its places
  const NONE = [];
  const busy = (site) => taken.get(site) || NONE;

  // where a place to stand is now, in tiles: [x, y, fx, fy]
  function spot(kind, slot, x, y, k = 1, r = 0) {
    const [a, b, fx, fy] = STAND[kind][slot], c = Math.cos(r), n = Math.sin(r), l = Math.hypot(fx, fy);
    return [x + (a * c - b * n) * k, y + (a * n + b * c) * k, (fx * c - fy * n) / l, (fx * n + fy * c) / l];
  }
  const CRAFT = { craft: ['forge', 1.2, 0.6], pot: ['kiln', 0.8, -1.3], sew: ['loom', -1.2, 0.8], smelt: ['forge', -2.5, 1.8] };
  // everything is worked out afresh for each snapshot, before the pictures between the two are drawn
  function place(snap, prev, cur, lastTick) {
    const { fit } = M, jobs = [];
    const jump = snap.tick < lastTick || snap.tick - lastTick > 120, pace = 0.45 * Math.max(1, Math.min(12, snap.tick - lastTick));
    const near = (x, y, ox, oy, far) => {
      let best = null, bd = far;
      for (const st of snap.settlements) if (st.pop) { const d = Math.hypot(st.x + ox - x, st.y + oy - y); if (d < bd) { bd = d; best = st; } }
      return best && [best, bd];
    };
    for (const pr of snap.people) {
      const [id, x, y, , , , task] = pr;
      if (task !== 'mine' && !CRAFT[task]) continue;
      const was = prev.get(id), rec = who.get(id), still = was && Math.hypot(was.x - (rec ? rec.dx : 0) - x, was.y - (rec ? rec.dy : 0) - y) < 0.03;
      if (task === 'mine') {
        const L = (M.world().lodes || []).find((m) => METAL[m[2]] && Math.abs(m[0] + 0.5 - x) < 5 && Math.abs(m[1] + 0.5 - y) < 5 && levelOf(m[0], m[1], m[2]));
        if (L && (Math.abs(L[0] + 0.5 - x) <= 0.55 && Math.abs(L[1] + 0.5 - y) <= 0.55 || !still)) jobs.push({ id, x, y, d: Math.hypot(L[0] + 0.5 - x, L[1] + 0.5 - y), mine: L });
        else if (still) {
          const k = blockOf(x, y), q = quarries.get(k);
          if (q) q.last = snap.tick;
          else quarries.set(k, { x, y, last: snap.tick, born: performance.now() });
          jobs.push({ id, x, y, d: 0, quarry: k });
        }
        continue;
      }
      if (task === 'smelt') {
        const st = snap.settlements.find((q) => q.clamp && Math.hypot(q.clamp[0] + 1.5 - x, q.clamp[1] + 0.5 - y) < 7);
        if (st) { jobs.push({ id, x, y, d: Math.hypot(st.clamp[0] + 1.5 - x, st.clamp[1] + 0.5 - y), clamp: st }); continue; }
      }
      const [kind, ox, oy] = CRAFT[task], at = near(x, y, ox, oy, 9);
      if (at) jobs.push({ id, x, y, d: at[1], st: at[0].id, kind });
    }
    // the workshops of the places where someone is at a craft
    const shops = new Map();
    if (jobs.some((j) => j.kind)) {
      const want = new Set(jobs.map((j) => j.st));
      for (const b of snap.buildings) {
        if (!b.built || b.fire || !want.has(b.settle)) continue;
        const yard = b.yard && fit.yards.get(b.id) ? b.yard[2] : null, kind = b.kind === 'forge' || b.kind === 'kiln' ? b.kind : yard;
        if (kind !== 'forge' && kind !== 'kiln' && kind !== 'loom') continue;
        const f = yard ? fit.yards.get(b.id) : fit.at.get(b.id) || { x: b.x + 0.5, y: b.y + 0.5, k: 1 }, key = b.settle + kind;
        if (!shops.has(key)) shops.set(key, []);
        shops.get(key).push({ site: 'b' + b.id, stand: yard ? 'y:' + yard : kind, x: f.x, y: f.y, k: f.k, r: yard ? f.r : 0 });
      }
    }
    // whoever has the first place at a workshop keeps it; the others, nearest first, take the best that is free
    // (so when the smith goes home, the one at the bellows steps up to the anvil)
    jobs.sort((p, q) => p.d - q.d || p.id - q.id);
    const now = new Map(), places = (j) => {
      if (j.mine) {
        const e = mineOf(...j.mine);
        return e ? ['pit', 'shaft', 'pit', 'ore'].map((k) => e.by[k] && { site: 'm' + j.mine[0] + ',' + j.mine[1] + k, stand: k, x: e.by[k].x, y: e.by[k].y, k: 1, r: 0 }).filter(Boolean) : NONE;
      }
      if (j.quarry != null) { const p = quarryOf(j.quarry, quarries.get(j.quarry)).parts[0]; return p ? [{ site: 'q' + j.quarry, stand: 'quarry', x: p.x, y: p.y, k: 1, r: 0 }] : NONE; }
      if (j.clamp) { const p = clampOf(j.clamp).by.bloomery; return p ? [{ site: 'c' + j.clamp.id, stand: 'bloomery', x: p.x, y: p.y, k: 1, r: 0 }] : NONE; }
      return shops.get(j.st + j.kind) || NONE;
    };
    const claim = (q, slot, id) => { let a = now.get(q.site); if (!a) now.set(q.site, (a = [])); if (a[slot]) return false; a[slot] = id; return true; };
    for (const j of jobs) {
      const rec = who.get(j.id);
      j.at = places(j);
      if (!rec || !rec.site || rec.slot || j.d > 1.5) continue;
      const q = j.at.find((p) => p.site === rec.site);
      if (q && claim(q, 0, j.id)) { j.q = q; j.slot = 0; }
    }
    for (const j of jobs) {
      if (j.q) continue;
      // the first place in every workshop before the second in any
      for (let slot = 0; slot < 3 && !j.q; slot++) for (const q of j.at) if (slot < STAND[q.stand].length && claim(q, slot, j.id)) { j.q = q; j.slot = slot; break; }
    }
    const on = new Map(jobs.filter((j) => j.q).map((j) => [j.id, j]));
    for (const id of on.keys()) if (!who.has(id)) who.set(id, { dx: 0, dy: 0 });
    for (const [id, rec] of who) {
      const c = cur.get(id), j = on.get(id);
      if (!c) { who.delete(id); continue; }
      let tx = 0, ty = 0;
      rec.site = null;
      rec.face = null;
      if (j) {
        const [X, Y, fx, fy] = spot(j.q.stand, j.slot, j.q.x, j.q.y, j.q.k, j.q.r), w = smooth(1 - (j.d - 0.8) / 7);
        tx = (X - j.x) * w;
        ty = (Y - j.y) * w;
        rec.site = j.q.site;
        rec.slot = j.slot;
        rec.face = [fx, fy];
      }
      const ex = tx - rec.dx, ey = ty - rec.dy, e = Math.hypot(ex, ey), k = jump || !prev.has(id) || e <= pace ? 1 : pace / e;
      rec.dx += ex * k;
      rec.dy += ey * k;
      rec.there = !!j && k === 1 && j.d < 0.8;
      if (!j && Math.hypot(rec.dx, rec.dy) < 0.02) { who.delete(id); continue; }
      c.x += rec.dx;
      c.y += rec.dy;
    }
    // only those who have got there count as working
    taken = new Map();
    for (const [site, a] of now) taken.set(site, a.map((id) => (id && who.get(id) && who.get(id).there ? id : 0)));
  }
  // the way someone at their place faces, or null
  function facing(id) {
    const rec = who.get(id);
    return rec && rec.there ? rec.face : null;
  }
  function reset() {
    who.clear();
    taken.clear();
    plans.clear();
    quarries.clear();
    pics.clear();
    workedFor = null;
  }

  // ---------- workshops in town ----------
  // the still part of a smithy or a kiln, painted into the building's own picture
  function building(g, b, s) {
    const sn = M.snow();
    g.save();
    g.scale(s, s);
    if (b.kind === 'forge') WorkArt.forge(g, s, sn, b.style, b.id);
    else WorkArt.kiln(g, s, sn, b.id);
    g.restore();
  }
  const spark = (g, x, y, ph, id) => {
    for (let k = 0; k < 6; k++) {
      const a = M.h(id + k, 7) * 6.283, d = 0.06 + ph * (0.16 + M.h(id + k, 8) * 0.22);
      WorkArt.line(g, 0.016, `rgba(255,${190 + k * 10},90,${1 - ph})`, [x + Math.cos(a) * d, y + Math.sin(a) * d], [x + Math.cos(a) * (d + 0.05), y + Math.sin(a) * (d + 0.05)]);
    }
  };
  function smithing(g, x, y, id, t, z) {
    // the hot bar on the anvil, and sparks as the hammer comes down (in step with the smith's arm)
    WorkArt.line(g, 0.05 * z, '#d8481c', [x - 0.16 * z, y - 0.02 * z], [x + 0.1 * z, y - 0.02 * z]);
    WorkArt.line(g, 0.026 * z, '#ffd27a', [x - 0.12 * z, y - 0.02 * z], [x + 0.05 * z, y - 0.02 * z]);
    const ph = (((t * 6 + id) / (Math.PI * 2)) % 1 + 1) % 1; // the arm is up at 0.25 and down by 0.5
    if (ph > 0.5 && ph < 0.85) spark(g, x, y, (ph - 0.5) / 0.35, id);
  }
  function throwing(g, x, y, r, t, on) {
    if (!on) return;
    WorkArt.disc(g, x, y, r, '#a98468');
    WorkArt.disc(g, x, y, r * 0.62, '#7d5c45');
    const a = t * 11;
    WorkArt.line(g, r * 0.2, 'rgba(236,206,178,0.7)', [x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7], [x + Math.cos(a + 0.7) * r * 0.8, y + Math.sin(a + 0.7) * r * 0.8]);
  }
  // what moves at a workshop: coals, bellows, the work in hand
  function live(g, kind, b, s, t, yard) {
    const at = busy('b' + b.id), any = at.some(Boolean), f = 0.85 + 0.15 * Math.sin(t * 8 + b.id) * Math.sin(t * 4.7 + b.id * 2);
    g.save();
    g.scale(s, s);
    if (kind === 'forge') {
      const [hx, hy] = yard ? [-0.24, 0.02] : FORGE.hearth, z = yard ? 0.6 : 1;
      glow(g, hx, hy, 0.26 * z * f, any ? 1 : 0.6);
      if (!yard) {
        g.save();
        g.translate(-0.45, 0.42);
        g.rotate(-Math.PI / 2);
        WorkArt.bellows(g, at[1] ? 0.5 + 0.5 * Math.sin(t * 3.4) : 0.3);
        g.restore();
      }
      if (at[0]) smithing(g, ...(yard ? [0.04, 0.16] : FORGE.anvil), at[0], t, yard ? 0.72 : 1);
    } else if (kind === 'kiln') {
      const [mx, my] = yard ? [-0.23, 0.04] : KILN.mouth, [dx, dy] = yard ? [-0.23, -0.2] : KILN.dome, z = yard ? 0.5 : 1;
      glow(g, mx, my, 0.2 * z * f, any ? 1 : 0.7);
      glow(g, dx, dy, 0.13 * z * f, any ? 0.85 : 0.5);
      throwing(g, ...(yard ? [0.06, 0.15] : KILN.wheel), yard ? 0.05 : 0.08, t, at[0]);
    } else if (kind === 'loom' && at[0]) {
      const x = -0.17 + Math.sin(t * 2.6) * 0.17; // the shuttle going across
      WorkArt.line(g, 0.028, '#6b4a28', [x - 0.04, -0.2], [x + 0.04, -0.2]);
    }
    g.restore();
  }
  // a workshop yard, the canvas already turned the way it lies and its middle at 0, 0; false for a yard that isn't one
  function yard(kind, b, s, k, t) {
    if (!WorkArt.YARD[kind]) return false;
    stamp('y' + b.id + kind, 0, 0, 0.6, (g, px, sn) => WorkArt.YARD[kind](g, px, sn, b.id), k);
    live(M.ctx(), kind, b, s * k, t, true);
    return true;
  }
  // how a smithy and a kiln stand up, for the sun's shadows: only the roofed part does
  function mask(m, b, s) {
    m.beginPath();
    if (b.kind === 'forge') m.rect(-0.84 * s, -0.84 * s, 1.68 * s, 0.8 * s);
    else if (b.kind === 'kiln') m.arc(KILN.dome[0] * s, KILN.dome[1] * s, 0.42 * s, 0, Math.PI * 2);
    else return false;
    m.fill();
    return true;
  }
  // the windlasses at the shafts, drawn every frame
  function drawMinesLive(s, t) {
    if (s < 12) return;
    const g = M.ctx();
    for (const [x, y, kind] of M.world().lodes || []) {
      if (!METAL[kind] || !M.onScreen(M.sx(x), M.sy(y), s * 5)) continue;
      const e = mineOf(x, y, kind), p = e && e.by.shaft;
      if (!p) continue;
      g.save();
      g.translate(M.sx(p.x), M.sy(p.y));
      g.scale(s, s);
      WorkArt.windlass(g, busy('m' + x + ',' + y + 'shaft')[0] ? t * 3 : 1, M.lodeCol[kind]);
      g.restore();
    }
  }
  // fires for the smoke and the light at night: each [x, y, how much smoke, how wide the light]
  function fires() {
    const L = [], { fit, snap } = M;
    for (const b of snap().buildings) {
      if (!b.built || b.fire || (b.kind !== 'forge' && b.kind !== 'kiln')) continue;
      const f = fit.at.get(b.id) || { x: b.x + 0.5, y: b.y + 0.5, k: 1 }, any = busy('b' + b.id).some(Boolean), [a, c] = b.kind === 'forge' ? FORGE.stack : KILN.dome;
      L.push([f.x + a * f.k, f.y + c * f.k, any ? 1.1 : 0.6, 1.6]);
    }
    for (const st of snap().settlements) {
      if (!st.clamp) continue;
      const x = M.sx(st.clamp[0]), y = M.sy(st.clamp[1]);
      if (!M.onScreen(x, y, M.cam().s * 8)) continue;
      const e = clampOf(st);
      if (e.by.burning) L.push([e.by.burning.x, e.by.burning.y, 1.1, 0.8]);
      if (e.by.bloomery) L.push([e.by.bloomery.x, e.by.bloomery.y, 0.8, 2.2]);
    }
    return L;
  }
  // the quern, the spindle or the sheaves before someone working at home or by the fire
  function prop(pr, x, y, gt, s, t) {
    const [id, , , , age, carry, task, asleep] = pr, P = WorkArt.PROPS[task];
    if (!P || s < 14 || asleep || !gt || gt.mv > 0.25) return;
    const rec = who.get(id);
    if (rec && (rec.there || rec.site)) return; // at a workshop, which has its own things
    const g = M.ctx(), X = M.sx(x), Y = M.sy(y);
    if (!M.onScreen(X, Y, s) || M.clashes(M.obb(x + gt.fx * 0.5, y + gt.fy * 0.5, 0, [0.1, 0.1, 0, 0], 1))) return; // not on a roof or in the street
    g.save();
    g.translate(X + gt.fx * s * 0.5, Y + gt.fy * s * 0.5);
    g.rotate(Math.atan2(gt.fy, gt.fx));
    g.scale(s, s);
    P(g, Math.sin(t * 6 + id), id, t);
    g.restore();
  }

  return { use(o) { M = o; }, tick, place, facing, reset, mined, drawMines, drawClamps, drawMinesLive, building, live, yard, mask, fires, prop, isWork: (kind) => kind === 'forge' || kind === 'kiln' };
})();
