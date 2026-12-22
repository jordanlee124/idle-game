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

test('a small blessing grows one of two ways, once and for good, and only for the spirit\'s own people', () => {
  const s = S.newTribe(T0, 5);
  s.faith = 1e6;
  const up = (id) => S.snapshot(s).upgrades.find((u) => u.id === id);
  for (let i = 0; i < 3; i++) S.buyUpgrade(s, 'health');
  assert.strictEqual(up('health').gifts, null);
  assert.strictEqual(S.chooseGift(s, 'health', 'elders'), false, 'not before level 4');
  S.buyUpgrade(s, 'health');
  assert.strictEqual(up('health').gifts.length, 2);
  assert.strictEqual(S.chooseGift(s, 'health', 'feet'), false, 'not a gift of this blessing');
  const faith = s.faith;
  assert.ok(S.chooseGift(s, 'health', 'elders'));
  assert.strictEqual(s.faith, faith, 'the choice is free');
  assert.strictEqual(S.chooseGift(s, 'health', 'mothers'), false, 'the other way is closed');
  assert.strictEqual(up('health').gift.id, 'elders');
  assert.strictEqual(up('health').gifts, null);
  const mine = s.clans.find((c) => !c.stranger), other = s.clans.find((c) => c.stranger);
  assert.ok(S._gifted(s, mine, 'health', 'elders'));
  assert.ok(!S._gifted(s, other, 'health', 'elders'));
  const b = S.restore(JSON.parse(JSON.stringify(S.serialize(s))), T0);
  assert.deepStrictEqual(b.gifts, { health: 'elders' }, 'kept in the save');
  assert.strictEqual(S.chooseGift(s, 'waters', 'elders'), false, 'great blessings have none');
});

test('blessings count what they did, and a world without blessings counts nothing', () => {
  const plain = S.newTribe(T0, 5), s = S.newTribe(T0, 5);
  s.upgrades = { devotion: 4, wisdom: 4, backs: 4, caves: 4, fertile: 4 };
  run(plain, S.DAY * 4);
  run(s, S.DAY * 4);
  assert.strictEqual(plain.blessed, undefined);
  for (const id of ['devotion', 'wisdom', 'backs', 'caves', 'fertile']) assert.ok(s.blessed[id] > 0, id);
  assert.ok(Math.abs(s.blessed.wisdom / s.blessed.learned - (1 - 1 / 1.2 ** 4)) < 1e-6);
  const done = S.snapshot(s).upgrades.find((u) => u.id === 'devotion').done;
  assert.match(done, /faith more/);
  const away = S.awayStart(s);
  s.blessed.health = 12;
  assert.ok(S.awaySummary(s, away).blessings.some((t) => /12 times/.test(t)), 'the summary after a time away tells what they did');
  assert.strictEqual(S.snapshot(plain).upgrades[0].done, null);
});

test('prayers in hardship and songs of thanks follow how the spirit\'s people fare', () => {
  const s = S.newTribe(T0, 5), st = s.settlements[0];
  st.food = 500;
  s.gifts = { devotion: 'trial' };
  assert.strictEqual(S._prayer(s), 1);
  s.gifts = { devotion: 'thanks' };
  assert.strictEqual(S._prayer(s), 1.33);
  st.food = 0;
  s.troubled = null;
  assert.strictEqual(S._prayer(s), 1);
  s.gifts = { devotion: 'trial' };
  assert.strictEqual(S._prayer(s), 2);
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
  assert.ok(a.after.pop > 0 && a.deaths.born >= 0 && Array.isArray(a.mine) && Array.isArray(a.world) && a.next.length >= 3 && a.next.length <= 4);
  // a world begun before milestones counts what it had without telling it as news
  const old = S.newTribe(T0, 7);
  run(old, 480 * 30);
  delete old.miles;
  const t0 = old.tick;
  run(old, 480);
  assert.ok(Object.values(old.miles).every((t) => t === -1));
  assert.ok(!old.log.some((e) => e.tick > t0 && e.kind === 'mile'));
});

// a small farming village with a market, a chief and written laws, for the courts
function lawVillage(seed, code) {
  const s = S.newTribe(T0, seed), st = s.settlements[0], c = s.clans[0];
  st.nomad = false;
  for (const p of s.people.filter((q) => q.settle !== st.id).slice(0, 24)) Object.assign(p, { settle: st.id, partner: null });
  for (const p of s.people) if (p.settle === st.id) Object.assign(p, { born: s.tick - 30 * S.YEAR, wealth: 10, x: st.x, y: st.y, hunger: 80, health: 100, task: null });
  st.pop = s.people.filter((p) => p.settle === st.id).length;
  Object.assign(c.techs, { barter: true, farming: true, writing: true, chiefdom: true, law: true });
  const folk = s.people.filter((p) => p.settle === st.id);
  c.ruler = folk[0].id;
  c.rulerTitle = 'Chief';
  c.rulerTrait = 'wise';
  c.code = { k: code, by: folk[0].name, at: s.tick };
  return { s, st, c, folk };
}

test('a thief who can pay gives back what was taken, and one who will not learn is hanged only under a law of blood', () => {
  let paid = 0;
  for (let i = 1; i <= 12; i++) {
    const { s, st, folk } = lawVillage(i, 'silver');
    const thief = folk[1], victim = folk[2];
    thief.wealth = 30;
    victim.wealth = 5;
    S._trial(s, st, thief, { kind: 'goods', what: 'stole a sheep', victim, n: 5 }, 'want');
    if (s.crimeStat.paid) {
      paid++;
      assert.ok(victim.wealth >= 10 && thief.wealth < 25, 'the victim is made whole');
      assert.strictEqual(thief.crime.n, 1);
    }
  }
  assert.ok(paid >= 8);
  for (const code of ['blood', 'mercy']) {
    let hanged = 0;
    for (let i = 1; i <= 12; i++) {
      const { s, st, folk } = lawVillage(i, code);
      folk[1].crime = { n: 4, last: 0, k: 'goods' };
      S._trial(s, st, folk[1], { kind: 'goods', what: 'stole a sheep', victim: folk[2], n: 5 }, 'greed');
      if (!s.people.includes(folk[1])) hanged++;
    }
    if (code === 'blood') assert.ok(hanged >= 8);
    else assert.strictEqual(hanged, 0);
  }
});

test('someone banished lives among another people and comes home when the years are up', () => {
  const { s, st, folk } = lawVillage(5, 'silver');
  const other = s.settlements.find((t) => t.clan !== st.clan);
  Object.assign(other, { nomad: false, pop: 20, x: st.x + 6, y: st.y });
  const p = folk[3], q = folk[4];
  p.partner = q.id;
  q.partner = p.id;
  assert.strictEqual(S._banish(s, p, st, 3), other.name);
  assert.strictEqual(p.settle, other.id);
  s.tick += 3 * S.YEAR + 1;
  S._justiceDay(s);
  assert.strictEqual(p.settle, st.id);
  assert.ok(!p.exile);
});

test('the courts still sit on the morning a ruler lies dead and no heir is named', () => {
  for (let i = 1; i <= 25; i++) {
    const { s, st, c, folk } = lawVillage(i, 'silver');
    delete c.techs.law;
    c.ruler = 999999; // someone no longer among the living
    S._trial(s, st, folk[1], { kind: 'goods', what: 'stole a sheep', victim: folk[2], n: 5 }, 'want');
    S._judgeKilling(s, folk[3], folk[4], st);
    S._justiceDay(s);
    S.economyView(s, c.id);
  }
});

// a small realm of three villages under a chief with a grown son and a brother
function realm(seed) {
  const s = S.newTribe(0, seed);
  s.people = [];
  s.deer = [];
  const c = s.clans[0], base = s.settlements[0];
  s.settlements = [0, 1, 2].map((i) => ({ ...JSON.parse(JSON.stringify(base)), id: i + 1, name: ['Ashford', 'Birchham', 'Coldwell'][i], clan: c.id, x: base.x + i * 14, y: base.y, nomad: false, food: 4000, pop: 40, parent: i ? 1 : null }));
  s.clans = [c];
  c.techs.chiefdom = true;
  const man = (settle, age, sex = 'm') => {
    const p = { id: s.nextId++, name: `P${s.nextId}`, sex, born: s.tick - age * S.YEAR, settle, x: s.settlements[settle - 1].x, y: base.y, hunger: 80, health: 100, children: 0, gen: 1, lore: 0, wealth: 5, partner: null, mother: null, father: null, home: null, task: null, carry: null };
    s.people.push(p);
    return p;
  };
  for (const st of s.settlements) for (let k = 0; k < 40; k++) man(st.id, 18 + (k % 30), k % 2 ? 'f' : 'm');
  const chief = man(1, 50), son = man(1, 25), rival = man(3, 40);
  son.father = chief.id;
  c.ruler = chief.id;
  c.rulerTitle = 'Chief';
  c.rulerTrait = 'just';
  c.house = chief.name;
  c.hold = 20;
  return { s, c, chief, son, rival };
}

test('a civil war splits a realm in two and ends with one ruler over the whole of it', () => {
  let split = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { s, c, chief, rival } = realm(seed);
    if (!S._raiseBanner(s, c, rival, chief)) continue;
    split++;
    const w = s.wars[0], n = s.clans[w.a - 1];
    assert.ok(w.civil && w.b === c.id);
    assert.equal(n.ruler, rival.id);
    assert.equal(s.settlements.filter((t) => t.clan === c.id).length + s.settlements.filter((t) => t.clan === n.id).length, 3);
    // his cause dies with him
    s.people = s.people.filter((p) => p !== rival);
    S._warsDay(s);
    assert.equal(s.wars.length, 0);
    assert.ok(s.settlements.every((t) => t.clan === c.id), 'every place is back in the realm');
    assert.equal(c.ruler, chief.id);
  }
  assert.ok(split >= 4, `${split} of 12 realms split`);
});

test('a claimant who wins the civil war rules the people under its old name', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const { s, c, chief, rival } = realm(seed), name = c.name;
    if (!S._raiseBanner(s, c, rival, chief)) continue;
    s.wars[0].score = 6;
    S._warsDay(s);
    assert.equal(s.wars.length, 0);
    assert.equal(c.ruler, rival.id);
    assert.equal(c.name, name);
    assert.ok(s.settlements.every((t) => t.clan === c.id));
    // and the save survives the trip
    assert.equal(S.restore(JSON.parse(JSON.stringify(S.serialize(s)))).clans[0].ruler, rival.id);
    return;
  }
  assert.fail('no realm split');
});

test('milestones tell a great fall and the way back, and only watch the world', () => {
  const s = S.newTribe(T0, 42);
  run(s, 480 * 3);
  const v = S.milesView(s);
  assert.ok(v.next.every((g) => g.f >= 0 && g.f < 1 && g.group && g.say), 'every goal ahead says how far along it is');
  assert.ok(!v.next.some((g) => g.id === 'peace25' || g.id === 'comeback1'), 'no peace before a war, no way back without a fall');
  // looking at milestones never draws on the world's luck
  const rng = s.rng;
  S.milesView(s);
  S.milesAhead(s);
  assert.strictEqual(s.rng, rng);
  // they once stood four times as many: a fall under way
  const now = S.ownPop(s);
  s.mileWatch = { top: now * 4, low: now * 4, back: 0 };
  s.mileWatch.top = Math.max(20, now * 4);
  run(s, 480);
  assert.ok(s.mileWatch.fell > 0);
  assert.match(S.milesView(s).next.find((g) => g.id === 'comeback1').how, /fell to/);
  s.mileWatch.top = 1; // as many again
  run(s, 480);
  assert.ok(s.miles.comeback1 > 0);
  assert.ok(s.mileRec.comeback1.pop > 0, 'the day it was reached is kept');
});

test('goals added later are counted quietly in an older world, the first ones still told', () => {
  const s = S.newTribe(T0, 42);
  run(s, 480 * 60);
  const had = Object.keys(s.miles);
  // the same world as a version from before the later goals would have kept it
  for (const k of had) if (/^(born|oldest|techs|reign|holy)/.test(k)) delete s.miles[k];
  const later = had.filter((k) => !s.miles[k]);
  assert.ok(later.length > 0);
  delete s.milesN;
  delete s.mileWatch;
  const t0 = s.tick;
  run(s, 480);
  for (const k of later) assert.strictEqual(s.miles[k], -1);
  assert.ok(!s.log.some((e) => e.tick > t0 && e.kind === 'mile' && /lives|ideas|one place/.test(e.text)));
});
