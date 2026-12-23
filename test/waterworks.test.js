const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

// a new world whose first people have settled on a spot with fields too far from the river to be carried water
function farmers(seed = 3) {
  const s = S.newTribe(0, seed), st = s.settlements[0], c = s.clans[st.clan - 1], w = s.W, L = S._lieOf(s);
  for (const k of ['farming', 'digging', 'irrigation', 'masonry', 'dams']) c.techs[k] = true;
  st.nomad = false;
  st.pop = 30;
  s.waterV = 1;
  for (let i = 0; i < s.tiles.length; i++) {
    if (s.tiles[i] !== S.T.WATER || L.sea[i] || L.lake[i] || L.acc[i] < 200 || L.acc[i] > 900) continue;
    const x = i % w, y = (i / w) | 0;
    if (x < 30 || y < 30 || x > w - 30 || y > s.H - 30) continue;
    for (const [a, b] of [[9, 0], [-9, 0], [0, 9], [0, -9]]) {
      if (s.tiles[(y + b) * w + x + a] !== S.T.GRASS) continue;
      st.x = x + a + 0.5;
      st.y = y + b + 0.5;
      const sown = [];
      for (let v = -6; v <= 6; v++) for (let u = -6; u <= 6; u++) {
        const j = (y + b + v) * w + x + a + u;
        if (Math.hypot(u, v) > 4 && s.tiles[j] === S.T.GRASS) sown.push(j);
      }
      for (const j of sown) s.tiles[j] = S.T.FIELD;
      s.tick += 20; // (whose land is whose is looked at afresh)
      const plan = S._water._planCanal(s, st);
      if (plan && plan.p.length >= 4 && !L.lake[plan.a]) return { s, st, c, plan, L };
      for (const j of sown) s.tiles[j] = S.T.GRASS;
    }
  }
  throw new Error('no place for a ditch in this world');
}
function dig(s, st, plan) {
  (st.canals = st.canals || []).push(plan);
  const b = st.canals.length - 1;
  while (plan.n < plan.p.length) S._water.done(s, st, { type: 'canal', b, i: plan.p[plan.n] });
}

test('a ditch is dug from open water, downhill, and waters the fields along it', () => {
  const { s, st, c, plan, L } = farmers();
  assert.equal(s.tiles[plan.a], S.T.WATER);
  for (const i of plan.p) {
    assert.notEqual(s.tiles[i], S.T.WATER);
    assert.ok(L.elev[i] <= plan.lvl + 0.0601, 'the water would have to run uphill');
  }
  const wet = () => s.tiles.filter((t, i) => t === S.T.FIELD && S._water.wetAt(s, i, c) >= 0.4).length, before = wet();
  dig(s, st, plan);
  assert.ok(wet() >= before + 5, `${before} fields watered before, ${wet()} after`);
  assert.ok(s.log.some((l) => /dug a ditch/.test(l.text)));
});

test('a drought dries up the far fields, and a dam keeps the ditches running', () => {
  const { s, st, plan, L } = farmers();
  dig(s, st, plan);
  s.rivers = 1;
  L.acc[plan.a] = 160; // a small stream, that no wider bed runs beside
  for (const j of [plan.a - 1, plan.a + 1, plan.a - s.W, plan.a + s.W]) L.acc[j] = Math.min(L.acc[j], 160);
  S._water._share(s);
  const usual = st.canals[0].q;
  s.weather = { kind: 'drought', until: s.tick + 400 };
  S._water._share(s);
  const dry = st.canals[0].q;
  assert.ok(dry < usual * 0.5, `${usual} then ${dry}`);
  st.dam = { i: plan.a, dx: 1, dy: 0, pond: [], work: 0, need: 1, up: true };
  S._water._share(s);
  assert.ok(st.canals[0].q > dry * 2, 'the pond did not help');
});

test('mud chokes a ditch until it is cleared', () => {
  const { s, st, c, plan } = farmers();
  dig(s, st, plan);
  const end = plan.p[plan.p.length - 1], good = S._water.wetAt(s, end, c);
  plan.silt = 100;
  S._water._share(s);
  assert.ok(S._water.wetAt(s, end, c) < good);
  assert.equal(S._water.work(s, st, new Set()).type, 'dredge');
  for (let k = 0; k < plan.p.length; k++) S._water.done(s, st, { type: 'dredge', b: 0, i: plan.p[0] });
  assert.equal(plan.silt, 0);
  assert.equal(S._water.wetAt(s, end, c), good);
});

test('a dam drowns low ground behind it, nobody is left standing in the pond, and a burst gives the land back', () => {
  let found = null;
  for (let seed = 1; seed < 12 && !found; seed++) {
    let f;
    try { f = farmers(seed); } catch { continue; }
    f.st.lowAt = f.s.tick;
    for (const b of f.s.buildings) b.x = b.y = 2;
    const m = S._water._planDam(f.s, f.st);
    if (m) found = { ...f, m };
  }
  assert.ok(found, 'no place for a dam in twelve worlds');
  const { s, st, m } = found, was = s.tiles.slice(), p = s.people[0];
  p.x = (m.pond[0] % s.W) + 0.5;
  p.y = ((m.pond[0] / s.W) | 0) + 0.5;
  st.dam = m;
  S._water._fillPond(s, st);
  assert.ok(m.pond.length >= 5 && m.pond.every((i) => s.tiles[i] === S.T.WATER));
  assert.notEqual(s.tiles[Math.floor(p.y) * s.W + Math.floor(p.x)], S.T.WATER);
  const r = S.restore(JSON.parse(JSON.stringify(S.serialize(s))));
  assert.deepEqual(r.ponds, JSON.parse(JSON.stringify(s.ponds)));
  S._water._breakDam(s, st);
  assert.ok(m.pond.every((i) => s.tiles[i] === S.T.GRASS));
  assert.ok(s.tiles.every((t, i) => t === was[i] || m.pond.includes(i)), 'land outside the pond changed');
});

test('one well serves only so many, and a dry one serves nobody', () => {
  const { s, st } = farmers();
  st.pop = 40;
  const none = S._water.foul(s, st);
  s.buildings.push({ id: 9001, type: 'well', settle: st.id, x: 1, y: 1, built: true });
  const one = S._water.foul(s, st);
  assert.ok(one < none);
  st.pop = 120;
  assert.ok(S._water.foul(s, st) > one);
  assert.ok(S._water.wantsWell(s, st));
  st.wellDry = true;
  assert.ok(S._water.foul(s, st) > none);
});
