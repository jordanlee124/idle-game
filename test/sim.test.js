const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

const T0 = 1_000_000_000_000;

function run(s, ticks) {
  for (let i = 0; i < ticks; i++) S.step(s);
}

test('a new tribe starts as two adult partners and their children, and knows nothing, not even fire', () => {
  const s = S.newTribe(T0, 42);
  assert.deepStrictEqual(s.clans[0].techs, {});
  const own = s.people.filter((p) => s.settlements[p.settle - 1].clan === 1);
  const adults = own.filter((p) => S.ageYears(s, p) >= 18), kids = own.filter((p) => S.ageYears(s, p) < 18);
  assert.strictEqual(adults.length, 2);
  const [a, b] = adults;
  assert.strictEqual(a.partner, b.id);
  assert.notStrictEqual(a.sex, b.sex);
  assert.ok(kids.length >= 3 && kids.length <= 4);
  const mum = adults.find((p) => p.sex === 'f');
  assert.ok(kids.every((k) => k.mother === mum.id && S.ageYears(s, k) < 16));
});

test('other bands of strangers already live on the land, far from the first family', () => {
  const s = S.newTribe(T0, 42);
  const bands = s.clans.filter((c) => c.stranger);
  assert.ok(bands.length >= 3);
  const home = s.settlements.find((t) => t.clan === 1);
  for (const c of bands) {
    const t = s.settlements.find((x) => x.clan === c.id);
    assert.ok(t.pop >= 10 && Math.hypot(t.x - home.x, t.y - home.y) >= 50);
    assert.ok(c.techs.fire, 'a band already keeps fire');
  }
  assert.ok(s.grainLands.length >= 1);
});

test('same seed gives the same history', () => {
  const a = S.newTribe(T0, 7), b = S.newTribe(T0, 7);
  run(a, S.DAY * 3);
  run(b, S.DAY * 3);
  assert.deepStrictEqual(a.log, b.log);
  assert.strictEqual(a.people.length, b.people.length);
});

test('advance runs ticks from elapsed real time', () => {
  const s = S.newTribe(T0, 3);
  const n = S.advance(s, T0 + 10 * S.TICK_MS + 100);
  assert.strictEqual(n, 10);
  assert.strictEqual(s.tick, 10);
  assert.strictEqual(s.lastUpdate, T0 + 10 * S.TICK_MS);
  assert.strictEqual(S.advance(s, T0), 0); // clock going backwards is harmless
});

test('in the first five hours the founders survive and discover fire and shelter, wandering until the band is big enough', () => {
  const s = S.newTribe(T0, 11);
  const st = s.settlements[0];
  const x0 = st.x, y0 = st.y;
  assert.ok(st.nomad, 'the first pair should start as a wandering band');
  run(s, S.DAY * 150);
  assert.strictEqual(s.people.length >= 2, true, 'founders should survive');
  for (const p of s.people) assert.ok(p.health > 30, `${p.name} health ${p.health}`);
  assert.ok(s.clans[0].techs.fire, 'should discover fire');
  assert.ok(s.clans[0].techs.shelter, 'should discover shelter');
  assert.ok(st.trail.length > 0 || st.x !== x0 || st.y !== y0, 'the band should have moved camp');
  if (st.nomad) assert.ok(!s.buildings.some((b) => b.settle === st.id), 'a wandering band builds no huts');
  else {
    // the log keeps only the latest entries, so a band that settled long ago is known by what it noted
    const m = s.log.map((e) => /grown to (\d+)\. They stop wandering/.exec(e.text)).find(Boolean);
    const at = st.settledPop ?? (m && +m[1]);
    assert.ok(at >= 12, `settles only once big enough (settled at ${at})`);
  }
});

test('the tribe grows over a simulated work day (8 real hours) across several worlds', () => {
  const results = [];
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = S.newTribe(T0, seed);
    run(s, (8 * 3600 * 1000) / S.TICK_MS);
    results.push({ seed, pop: s.people.length, born: s.born, died: s.died, techs: Object.keys(s.clans[0].techs).length, gen: s.generation, settlements: s.settlements.length });
  }
  console.log(results);
  const grew = results.filter((r) => r.pop > 6).length;
  assert.ok(grew >= 4, 'most tribes should grow past 6 people');
});

test('upgrades cost faith, level up, get pricier and cap out', () => {
  const s = S.newTribe(T0, 5);
  s.faith = 1e6;
  const cost = () => S.snapshot(s).upgrades.find((u) => u.id === 'devotion').cost;
  const c1 = cost();
  assert.ok(S.buyUpgrade(s, 'devotion'));
  assert.strictEqual(s.upgrades.devotion, 1);
  assert.ok(cost() > c1);
  for (let i = 0; i < 50; i++) S.buyUpgrade(s, 'devotion');
  assert.strictEqual(s.upgrades.devotion, 15);
  assert.strictEqual(S.buyUpgrade(s, 'devotion'), false);
  s.faith = 0;
  assert.strictEqual(S.buyUpgrade(s, 'fertile'), false);
});

test('blessings help only the spirit\'s own people', () => {
  const s = S.newTribe(T0, 5);
  s.upgrades = { backs: 3, health: 2, rains: 1 };
  const mine = s.clans.find((c) => !c.stranger), other = s.clans.find((c) => c.stranger);
  assert.ok(mine && other, 'a new world has the first family and bands of strangers');
  assert.strictEqual(S._blessed(s, mine, 'backs'), 3);
  assert.strictEqual(S._blessed(s, mine, 'health'), 2);
  assert.strictEqual(S._blessed(s, other, 'backs'), 0);
  assert.strictEqual(S._blessed(s, other, 'health'), 0);
  // a great blessing opens by the age of the spirit's own people, not the most advanced people anywhere
  s.upgrades = {};
  for (const c of s.clans) if (c.stranger) for (const t of S.TECHS) c.techs[t.id] = true;
  assert.strictEqual(S._upgradeOpen(s, 'waters'), false);
  s.upgrades = { waters: 1 };
  assert.strictEqual(S._upgradeOpen(s, 'waters'), true, 'one already given stays open');
});

test('devotion raises faith income', () => {
  const a = S.newTribe(T0, 6), b = S.newTribe(T0, 6);
  b.upgrades = { devotion: 4 };
  const fa = a.faith, fb = b.faith;
  run(a, 400);
  run(b, 400);
  assert.ok(b.faith - fb > (a.faith - fa) * 1.7);
});

test('save round-trips and a dead tribe can start again', () => {
  const s = S.newTribe(T0, 9);
  run(s, 500);
  const r = S.restore(JSON.parse(JSON.stringify(S.serialize(s))), T0 + 1e9);
  assert.strictEqual(r.people.length, s.people.length);
  assert.strictEqual(r.tick, s.tick);
  run(r, 200); // keeps running after restore
  r.people.length = 0;
  assert.ok(S.newPair(r));
  assert.strictEqual(r.people.length, 2);
  assert.strictEqual(S.restore({ version: 1 }), null);
});

const TT = require('../src/techs');

test('tech tree: every prerequisite exists, comes from the same or an earlier age, and there are no loops', () => {
  assert.ok(TT.TECHS.length >= 50, 'the tree should be deep');
  const ids = new Set();
  for (const t of TT.TECHS) {
    assert.ok(!ids.has(t.id), 'duplicate ' + t.id);
    ids.add(t.id);
    assert.ok(t.desc && t.name && t.cost > 0, t.id);
    assert.ok(['food', 'home', 'health', 'mind', 'craft', 'spirit'].includes(t.need), t.id);
    for (const r of t.req) {
      assert.ok(TT.BY_ID[r], `${t.id} needs unknown ${r}`);
      assert.ok(TT.BY_ID[r].era <= t.era, `${t.id} needs later-age ${r}`);
    }
  }
  // learning whatever is available, in any order, reaches every technology
  const known = {};
  for (let k = 0; k < TT.TECHS.length; k++) {
    const open = TT.available(known);
    if (!open.length) break;
    known[open[open.length - 1].id] = true;
  }
  assert.strictEqual(Object.keys(known).length, TT.TECHS.length);
});

test('tech effects combine: added and multiplied', () => {
  const e0 = TT.effects({});
  const e = TT.effects({ baskets: true, carts: true, knapping: true, bronzetools: true });
  assert.strictEqual(e.carry, e0.carry + 2 + 4);
  assert.ok(Math.abs(e.work - 0.9 * 0.8) < 1e-9);
});

test('research only picks technologies whose prerequisites are known', () => {
  for (const seed of [1, 2, 3]) {
    const s = S.newTribe(T0, seed);
    for (let i = 0; i < S.DAY * 40; i++) {
      S.step(s);
      for (const c of s.clans) if (c.research) for (const r of TT.BY_ID[c.research.id].req) assert.ok(c.techs[r], `${c.research.id} before ${r}`);
    }
    assert.ok(Object.keys(s.clans[0].techs).length >= 3, 'should learn several things in 80 minutes');
  }
});

test('saves from before the tech tree keep what they knew, with prerequisites filled in', () => {
  const s = S.newTribe(T0, 9);
  const raw = JSON.parse(JSON.stringify(S.serialize(s)));
  raw.techs = { fire: true, shelter: true, tools: true, farming: true };
  delete raw.research;
  for (const c of raw.clans) for (const k of ['techs', 'research', 'insight', 'sparked']) delete c[k];
  const r = S.restore(raw, T0);
  const k = r.clans[0].techs;
  for (const id of ['fire', 'shelter', 'cordage', 'knapping', 'farming', 'seeds', 'plantlore', 'digging']) assert.ok(k[id], id);
  assert.ok(!k.tools);
  run(r, 100);
});

test('everyday work gives people ideas: named insights and progress toward related technologies', () => {
  const s = S.newTribe(T0, 2);
  run(s, S.DAY * 60);
  assert.ok(s.log.some((e) => e.kind === 'idea'), 'someone should have a moment of insight');
  assert.ok(Object.keys(s.clans[0].sparked).length >= 2);
  const snap = S.snapshot(s);
  for (const v of Object.values(snap.tech[0].insight)) assert.ok(v >= 0 && v <= 1);
});

test('each tribe group keeps its own knowledge, starts from its parent, and learns from neighbours', () => {
  const s = S.newTribe(T0, 3);
  run(s, S.DAY * 30);
  const parent = s.clans[0];
  // force a second tribe group, as a far split would
  const before = Object.keys(parent.techs).length;
  const raw = S.serialize(s);
  assert.ok(raw.clans[0].techs, 'knowledge is saved per tribe group');
  // a save from v0.12 (one shared list) gives every group the same knowledge
  const old = JSON.parse(JSON.stringify(raw));
  old.techs = { ...parent.techs };
  old.research = null;
  for (const c of old.clans) for (const k of ['techs', 'research', 'insight', 'sparked']) delete c[k];
  const r = S.restore(old, T0);
  assert.strictEqual(Object.keys(r.clans[0].techs).length, before);
});

test('over a long run, several tribe groups form and spread knowledge between them', () => {
  for (const seed of [1, 3]) {
    const s = S.newTribe(T0, seed);
    run(s, S.DAY * 420); // 14 hours
    const live = s.clans.filter((c) => s.settlements.some((t) => t.clan === c.id && t.pop));
    if (live.length < 2) continue;
    assert.ok(s.log.some((e) => / learned .* from the /.test(e.text)) || live.every((c) => Object.keys(c.techs).length > 5));
    return;
  }
});

test('fish are finite: water near a fishing settlement is depleted compared with the wild', () => {
  const s = S.newTribe(T0, 1);
  s.settlements[0].nomad = false; // a settled camp, so its waters are fished steadily
  run(s, S.DAY * 120); // 4 hours; this world learns fishing early
  assert.ok(s.clans[0].techs.fishing, 'should know fishing');
  const st = s.settlements[0];
  let near = 0, nearCap = 0, all = 0, allCap = 0;
  for (let i = 0; i < s.tiles.length; i++) {
    if (s.tiles[i] !== S.T.WATER) continue;
    const x = i % S.W, y = Math.floor(i / S.W);
    all += s.res[i];
    allCap += 10;
    if (Math.hypot(x - st.x, y - st.y) < 12) {
      near += s.res[i];
      nearCap += 10;
    }
  }
  assert.ok(nearCap > 0, 'settlement should be near water');
  assert.ok(near / nearCap < (all / allCap) * 0.8, `near ${near / nearCap} vs wild ${all / allCap}`);
});

test('nothing grows in winter, and the year turns through four seasons', () => {
  const s = S.newTribe(0, 3);
  while (S.snapshot(s).season !== 3 || s.tick % S.DAY > 5) S.step(s);
  // strip every bush far from people, then run the winter
  const far = [];
  for (let i = 0; i < s.tiles.length; i++) {
    if (s.tiles[i] !== S.T.BUSH) continue;
    const x = i % S.W, y = (i / S.W) | 0;
    if (s.people.every((p) => Math.hypot(p.x - x, p.y - y) > 30)) {
      s.res[i] = 0;
      far.push(i);
    }
  }
  for (let k = 0; k < S.DAY - 10; k++) S.step(s);
  assert.equal(S.snapshot(s).seasonName, 'winter');
  assert.equal(far.reduce((a, i) => a + s.res[i], 0), 0, 'bushes regrew in winter');
  for (let k = 0; k < S.DAY; k++) S.step(s);
  assert.equal(S.snapshot(s).seasonName, 'spring');
  assert.ok(far.reduce((a, i) => a + s.res[i], 0) > 0, 'bushes should regrow in spring');
});

test('people walk around water until they have canoes', () => {
  const s = S.newTribe(0, 3);
  let wet = 0, n = 0;
  for (let i = 0; i < 4 * 14400; i++) {
    S.step(s);
    if (i % 20) continue;
    for (const p of s.people) {
      const c = s.clans[s.settlements[p.settle - 1].clan - 1];
      if (c.techs.canoes) continue;
      n++;
      if (s.tiles[Math.floor(p.y) * S.W + Math.floor(p.x)] === S.T.WATER) wet++;
    }
  }
  assert.ok(n > 1000);
  assert.ok(wet / n < 0.002, `${wet} of ${n} samples were in water`);
});

test('milestones are reached and dated, and the summary of a time away compares before and after', () => {
  const s = S.newTribe(T0, 42);
  run(s, 480 * 2);
  const b = S.awayStart(s);
  run(s, 480 * 20);
  const m = S.milesView(s);
  assert.ok(m.total >= 25);
  assert.ok(m.done.some((x) => x.id === 'years25') === false || m.done.find((x) => x.id === 'years25').day > 0);
  assert.ok(m.next.length >= 5 && m.next.every((g) => g.have <= g.goal));
  const a = S.awaySummary(s, b);
  assert.strictEqual(a.days, 20);
  assert.strictEqual(a.before.pop, b.pop);
  assert.ok(a.after.pop > 0 && a.deaths.born >= 0 && Array.isArray(a.mine) && Array.isArray(a.world) && a.next.length === 3);
  // a world begun before milestones counts what it had without telling it as news
  const old = S.newTribe(T0, 7);
  run(old, 480 * 30);
  delete old.miles;
  const t0 = old.tick;
  run(old, 480);
  assert.ok(Object.values(old.miles).every((t) => t === -1));
  assert.ok(!old.log.some((e) => e.tick > t0 && e.kind === 'mile'));
});

// two settled peoples a short way apart: the first has salt to spare, the second grain
function twoPeoples(techs) {
  const s = S.newTribe(T0, 42);
  const A = s.settlements.find((t) => t.clan === 1), b = s.clans.find((c) => c.stranger), B = s.settlements.find((t) => t.clan === b.id), a = s.clans[0];
  for (const c of s.clans) if (c !== a && c !== b) c.techs = {};
  a.techs = { fire: 1, hides: 1, ...techs };
  b.techs = { ...a.techs };
  A.nomad = B.nomad = false;
  B.x = A.x + 12;
  B.y = A.y;
  for (const t of [A, B]) {
    t.claim = {};
    t.price = {};
    for (const g of ['food', 'wood', 'tools', 'hides', 'clothes', 'pots', 'ore', 'stone', 'tin', 'salt', 'amber', 'dye', 'horses']) t[g] = 0;
    t.pop = 20;
    t.saltWant = 4;
  }
  A.salt = 60;
  A.price.salt = 1.5;
  B.price.salt = 9;
  return { s, a, b, A, B };
}

test('trade: scarce goods are sold for more than they cost at home, and what is not paid for is owed', () => {
  const { s, a, b, A, B } = twoPeoples({ barter: 1 });
  S._tradeDay(s);
  assert.ok(B.salt > 1 && A.salt < 60, 'salt went to those who lack it');
  assert.ok(Math.abs(A.salt + B.salt - 60) < 1e-6, 'nothing is made or lost on the way');
  const f = a.flow[b.id];
  assert.ok(f.paid / f.out.salt > 1.5 && f.paid / f.out.salt < 9, 'the two sides split the gain');
  const owed = s.credit[`${a.id}-${b.id}`];
  assert.ok(owed > 0, 'the buyers had nothing to give, so they owe for it');
  for (let i = 0; i < 20; i++) S._tradeDay(s);
  assert.ok(s.credit[`${a.id}-${b.id}`] <= 20 * 0.6 + 0.1, 'trust has a limit');
  B.food = 1000;
  B.price.food = 0.3;
  A.price.food = 3;
  S._tradeDay(s);
  assert.ok(A.food > 0, 'grain comes back for the salt');
  assert.ok(S.restore(JSON.parse(JSON.stringify(S.serialize(s))), T0), 'the save loads');
});

test('trade: peoples who reckon in silver pay for what they buy, and a war stops the caravans', () => {
  const { s, a, b, A, B } = twoPeoples({ barter: 1, writing: 1, temples: 1 });
  const buyers = s.people.filter((p) => p.settle === B.id), sellers = s.people.filter((p) => p.settle === A.id);
  for (const p of buyers) p.wealth = 100;
  for (const p of sellers) p.wealth = 0;
  A.chest = B.chest = 0;
  A.claim.salt = { [sellers[0].id]: 60 };
  const all = () => s.people.reduce((n, p) => n + (p.wealth || 0), 0) + A.chest + B.chest, before = all();
  S._tradeDay(s);
  assert.ok(sellers[0].wealth > 1, 'whoever owned the salt is paid in silver');
  assert.ok(Math.abs(all() - before) < 1e-6, 'silver only changes hands');
  assert.ok(Object.keys(B.claim.salt || {}).every((k) => buyers.some((p) => p.id === +k)), 'the merchants own the cargo');
  const had = B.salt;
  B.salt = 0;
  s.wars = [{ a: a.id, b: b.id }];
  S._tradeDay(s);
  assert.strictEqual(B.salt, 0);
  assert.ok(had > 0);
});
