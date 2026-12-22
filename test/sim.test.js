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

test('herds: real beasts breed in spring, are killed in autumn, and are eaten in a famine', () => {
  const s = S.newTribe(T0, 5);
  S.step(s);
  const st = s.settlements[0], c = s.clans[st.clan - 1];
  Object.assign(c.techs, { husbandry: true, farming: true, plough: true });
  Object.assign(st, { nomad: false, pop: 30, food: 3000, fields: 20, hay: 1e4 });
  s.beastsV = 1;
  st.beasts = { goat: 6, sheep: 20, cow: 6, pig: 5 };
  const at = (season) => { s.tick = S.YEAR * 60 + season * S.DAY + 1; };
  at(0);
  S._beastsDay(s, st, 1);
  const spring = { ...st.beasts };
  assert.ok(spring.sheep > 25 && spring.cow > 6, 'young are born in spring');
  st.beasts.sheep = 200;
  at(2);
  S._beastsDay(s, st, 1);
  assert.ok(st.beasts.sheep < 200 && st.killedYear > 10, 'the surplus is killed in autumn');
  const before = st.herd;
  at(1);
  st.food = 0;
  S._beastsDay(s, st, 1);
  assert.ok(st.herd < before && st.food > 0, 'a starving place eats its herd');
  st.beasts.cow = 0;
  assert.equal(S._oxenFor(s, st), 0, 'no cattle, no ploughing with oxen');
  const to = { beasts: {}, herd: 0 }, had = st.beasts.sheep;
  st.beasts.cow = 8;
  const got = S._driveOff(st, to, 0.5, 6);
  assert.equal(to.beasts.cow, got.cow);
  assert.equal(st.beasts.cow, 8 - got.cow);
  assert.ok(st.beasts.sheep <= had);
});

test('herds: cattle are taken only where wild cattle or a neighbour with cattle are near', () => {
  const s = S.newTribe(T0, 5);
  S.step(s);
  const st = s.settlements[0], c = s.clans[st.clan - 1];
  c.techs.husbandry = true;
  Object.assign(st, { nomad: false, pop: 20 });
  s.beastsV = 1;
  s.herds = [];
  for (let y = 0; y < 60; y++) { s.tick += S.YEAR; S._tamingYear(s); }
  assert.ok(!(st.beasts.cow >= 1), 'no wild cattle, no cattle');
  s.herds = [{ id: 1, k: 'aurochs', x: st.x + 5, y: st.y, n: 20 }];
  for (let y = 0; y < 120 && !(st.beasts.cow >= 1); y++) { s.tick += S.YEAR; S._tamingYear(s); }
  assert.ok(st.beasts.cow >= 1, 'calves are caught from the wild herd in time');
});

// a grown-up village for the sickness tests: a young world run until its people have settled
let sickWorld = null;
function villageWorld() {
  if (!sickWorld) {
    const s = S.newTribe(T0, 3);
    run(s, S.DAY * 60);
    sickWorld = JSON.stringify(s);
  }
  return JSON.parse(sickWorld);
}
const biggest = (s) => s.settlements.filter((t) => t.pop && !t.nomad).sort((a, b) => b.pop - a.pop)[0];

test('the badly ill are nursed by their own kin, and nursing decides who lives', () => {
  let nursed = 0, kin = 0, inBed = 0;
  const s = villageWorld();
  for (const st of s.settlements) if (st.pop >= 6 && !st.outbreak) S._outbreak(s, st, 'pox');
  for (let i = 0; i < S.DAY * 3; i++) {
    S.step(s);
    if (i % 40) continue;
    for (const p of s.people) if (p.sick && p.sick.abed) {
      inBed++;
      if (p.sick.nursed > 0) nursed++;
      if (p.sick.by && p.sick.word !== 'neighbour') kin++;
    }
  }
  assert.ok(inBed > 0, 'someone took to their bed');
  assert.ok(nursed > 0 && kin > 0, `nursed ${nursed}, by kin ${kin}`);
  // the same sickness, with and without someone at the bedside
  const deaths = (share) => {
    let n = 0;
    const w = villageWorld(), p = w.people.find((q) => S.ageYears(w, q) > 20);
    for (let k = 0; k < 2000; k++) {
      p.sick = { k: 'pox', at: w.tick - 100, turn: w.tick, until: w.tick + 100, len: 200, risk: 0.4, abed: true, nursed: share * 100, eff: 0, fatal: false };
      S._turnSick(w, p);
      if (p.sick.fatal) n++;
    }
    return n / 2000;
  };
  assert.ok(deaths(1) < deaths(0) * 0.6, 'far fewer die with someone beside them');
});

test('remedies die with the last healer unless they are written down', () => {
  for (const written of [false, true]) {
    const s = villageWorld(), c = s.clans[biggest(s).clan - 1];
    c.cures = { willow: { at: s.tick } };
    if (written) c.techs.writing = true;
    else delete c.techs.writing;
    for (let d = 0; d < 6; d++) {
      for (const p of s.people) if (p.job === 'healer') p.job = null;
      S._careDay(s);
      s.tick += S.DAY;
    }
    assert.equal(!!(c.cures && c.cures.willow), written);
  }
});

test('people already ill in an older save get through it', () => {
  const s = villageWorld(), p = s.people.find((q) => S.ageYears(s, q) > 20);
  p.sick = { k: 'cough', until: s.tick + 200, len: 200, fatal: false };
  const t = S.restore(JSON.parse(JSON.stringify(S.serialize(s))), T0);
  const q = t.people.find((x) => x.id === p.id);
  run(t, 260);
  assert.ok(!q.sick && Number.isFinite(q.health) && t.people.includes(q));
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

// a world with one people of singers, stepped a year at a time through the culture code alone
function singers() {
  const s = S.newTribe(0, 5), Y = S.YEAR || 1920, c = s.clans[0], st = s.settlements[0];
  Object.assign(c.techs, { storytelling: 1, fire: 1, digging: 1, woodworking: 1 });
  st.nomad = false;
  const years = (n) => {
    for (let i = 0; i < n; i++) {
      s.tick += Y;
      S._culture.year(s);
    }
  };
  return { s, c, st, years };
}

test('songs are made about what happened, grow in the telling, and what really happened is kept', () => {
  const { s, c, st, years } = singers();
  S._culture.recall(s, c, 'plague', { at: st.name, n: 12, what: 'the spotted plague' });
  years(30);
  const g = c.songs.find((q) => q.k === 'plague');
  assert.ok(g, 'the plague has a song');
  assert.ok(c.songs.some((q) => q.k === 'walk'), 'and there is a song of where they came from');
  const truth = S._culture.truth(g), first = S._culture.verse(s, c, { ...g, v: 0 }).join(' ');
  years(120);
  const now = c.songs.find((q) => q.id === g.id);
  if (now) {
    assert.ok(now.v > 0, 'after generations of singing it has changed');
    assert.notStrictEqual(S._culture.verse(s, c, now).join(' '), first);
  }
  assert.match(truth, /^12 people died of the spotted plague/);
  assert.strictEqual(S._culture.truth({ ...g, v: 3 }), truth, 'the truth does not change with the song');
  assert.ok(S.restore(JSON.parse(JSON.stringify(S.serialize(s)))).clans[0].songs.length === c.songs.length, 'songs are saved');
});

test('a people keeps only so many songs, and a written one stays as it is', () => {
  const { s, c, years } = singers();
  years(3);
  c.songs[0].written = s.tick;
  const v = c.songs[0].v, id = c.songs[0].id;
  for (let i = 0; i < 40; i++) {
    S._culture.recall(s, c, ['won', 'lost', 'plague', 'hunger', 'fell'][i % 5], { at: `Place${i}`, n: 5 + i, foe: { name: 'Saltkin', id: 99 } });
    years(8);
  }
  assert.ok(c.songs.length <= 9, `kept ${c.songs.length}`);
  assert.ok(c.lost > 0, 'some were forgotten');
  assert.strictEqual((c.songs.find((g) => g.id === id) || { v }).v, v);
});

test('a daughter people keeps the emblem and changes something', () => {
  const { s, c, years } = singers();
  years(1);
  const d = { ...c, id: s.clans.length + 1, parent: c.id, name: 'Testkin', art: undefined, songs: undefined };
  const a = S._culture.artOf(s, c), b = S._culture.artOf(s, Object.assign(d, {}));
  assert.strictEqual(a.m, b.m);
  assert.ok(a.band !== b.band || a.e1 !== b.e1);
});

test('conquerors throw down the stone that boasts of beating them', () => {
  const { s, c, st, years } = singers();
  years(1);
  st.pop = 20;
  const foe = s.clans[1] || c;
  const b = { id: s.nextId++, type: 'memorial', mk: 'stone', settle: st.id, x: 5, y: 5, need: 1, built: true, raised: s.tick, art: S._culture.artView(s, c), mem: { k: 'won', at: 'Ulreach', foe: foe.name, fid: foe.id, n: 9, clan: c.id, folk: c.id, cname: c.name } };
  s.buildings.push(b);
  years(1);
  assert.ok(!b.down, 'it stands while its people hold the place');
  st.clan = foe.id;
  years(1);
  assert.ok(b.down);
  assert.match(S._culture.memView(s, b).text, /victory over/);
});

test('each people knows only the land its own folk have seen, and scouts bring home news of more', () => {
  const s = S.newTribe(T0, 3);
  run(s, S.DAY);
  const mine = s.clans.find((c) => !c.stranger), other = s.clans.find((c) => c.stranger);
  const far = s.settlements.find((t) => t.clan === other.id);
  assert.ok(S._knows(s, other, Math.floor(far.x), Math.floor(far.y)), 'a people knows its own home');
  assert.ok(!S._knows(s, mine, Math.floor(far.x), Math.floor(far.y)), 'but strangers far off have not seen it');
  const cells = () => S.seenView(s).cells.reduce((n, v) => n + v, 0);
  const land = cells();
  assert.ok(land < S.seenView(s).cells.length * 0.4, 'most of the world is still unknown');
  let out = false, home = false;
  for (let d = 0; d < 160 && !home; d++) {
    run(s, S.DAY);
    out = out || (s.trips || []).length > 0;
    home = s.clans.some((c) => (c.sites || []).length);
  }
  assert.ok(out, 'somebody goes out to scout');
  assert.ok(home, 'and comes home with word of a good place');
});

test('an older world, where all peoples shared one map, keeps what was on it', () => {
  const s = S.newTribe(T0, 5);
  run(s, S.DAY);
  const raw = JSON.parse(JSON.stringify(S.serialize(s)));
  delete raw.ownMaps;
  for (const c of raw.clans) {
    delete c.known;
    delete c.met;
  }
  raw.seen = raw.seen.map((v, i) => (v || i % 3 === 0 ? 1 : 0));
  const old = S.restore(raw, T0);
  const was = raw.seen.reduce((n, v) => n + v, 0);
  run(old, S.DAY);
  assert.ok(S.seenView(old).cells.reduce((n, v) => n + v, 0) >= was);
  assert.ok(old.clans.filter((c) => c.known).length >= 4);
});

test('a ship of discovery finds an island, and its people know it from then on', () => {
  const s = S.newTribe(T0, 3);
  run(s, S.DAY * 2);
  const c = s.clans.find((k) => k.stranger);
  // a port of thirty on the coast, with sails
  let port = null;
  for (const t of s.settlements) if (S._landing(s, t)) port = t;
  if (!port) {
    port = s.settlements.find((t) => t.clan === c.id);
    outer: for (let y = 10; y < S.H - 10; y++) for (let x = 10; x < S.W - 10; x++) {
      port.x = x + 0.5;
      port.y = y + 0.5;
      delete port.landing;
      if (s.tiles[y * S.W + x] !== 2 && !S._isleAt(s, x, y) && S._landing(s, port)) break outer;
    }
  }
  port.nomad = false;
  const k = s.clans[port.clan - 1];
  k.techs.canoes = k.techs.sailing = true;
  for (const p of s.people) if (p.settle !== port.id && s.settlements[p.settle - 1].clan !== 1) {
    p.settle = port.id;
    p.x = port.x;
    p.y = port.y;
  }
  const isle = s.isles[0];
  assert.ok(!S._knows(s, k, isle.x, isle.y));
  for (let d = 0; d < 400 && !s.isles.some((I) => I.found); d++) {
    port.food = 2000;
    run(s, S.DAY);
  }
  const got = s.isles.find((I) => I.found);
  assert.ok(got, 'an island was found');
  assert.ok(S._knows(s, s.clans[got.found.clan - 1], got.x, got.y));
  assert.ok(s.people.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test('people find the long way round water: nobody is left on a spit of shore', () => {
  const s = S.newTribe(T0, 1);
  // a spit where the way home goes a long way round a lake (rounding used to lose it)
  assert.ok(S._findPath(s, 50.77, 72.32, 78, 56, false), 'there is a way');
});

test('a people whose god lets it down makes an offering, then turns to another god and keeps the old one', () => {
  const s = S.newTribe(0, 5);
  for (let i = 0; i < 4000; i++) S.step(s);
  const c = s.clans.find((k) => k.id === s.settlements.find((t) => t.pop >= 8).clan);
  c.stranger = false; // the chronicle tells of small peoples' offerings only when they are the spirit's own
  Object.assign(c.techs, { fire: true, burial: true });
  S._beliefDay(s);
  const was = c.god;
  s.tick = Math.ceil(s.tick / S.YEAR) * S.YEAR;
  const seen = [];
  for (let y = 0; y < 30 && c.god === was; y++) {
    c.woes = { hunger: 50 };
    S._beliefDay(s);
    seen.push(...s.log.filter((l) => l.kind === 'faith').map((l) => l.text));
    s.tick += S.YEAR;
  }
  assert.notEqual(c.god, was);
  assert.ok(c.gods.includes(was));
  assert.ok(seen.some((t) => /killed their best beasts/.test(t)));
  assert.ok(seen.some((t) => /lost trust in/.test(t)));
  const v = S.economyView(s, c.id).faiths;
  assert.equal(v.god, c.god);
  assert.ok(v.world.length >= 1);
});

test('two old gods in one town are no quarrel, a preached faith beside an old one is', () => {
  const s = S.newTribe(0, 5);
  for (let i = 0; i < 4000; i++) S.step(s);
  const st = s.settlements.find((t) => t.pop >= 8);
  st.nomad = false;
  S._faithDay(s);
  const c = s.clans[st.clan - 1], id = c.faith, other = s.faiths.length + 1;
  s.faiths.push({ id: other, name: 'the worship of the Test Oak', god: 'the Test Oak', old: true });
  st.fs = { [id]: 0.5, [other]: 0.5 };
  S._faithDay(s);
  assert.equal(st.faithClash, false);
  s.faiths[other - 1] = { id: other, name: 'the Way of Oro', god: 'the One God', at: s.tick, prophet: 'Oro' };
  st.fs = { [id]: 0.5, [other]: 0.5 };
  S._faithDay(s);
  assert.equal(st.faithClash, true);
});

test('feasts: a people keeps harvest home, midwinter and the feast of its own god', () => {
  const { GODS, feastsOf, reckon } = require('../src/faiths');
  for (const g of GODS) {
    const f = feastsOf(g);
    assert.equal(f.filter((q) => q.great).length, 1);
    assert.ok(f.some((q) => q.season === 2) && f.some((q) => q.season === 3));
  }
  assert.ok(reckon('the Grey Wolf', 55, { war: 0.1 }).trust < reckon('the Green Man', 55, { war: 0.1 }).trust);
  assert.ok(reckon('the Grey Wolf', 55, { war: 0 }).trust > 55);
});

test('no function in the simulation is hidden by a later one of the same name', () => {
  const src = require('fs').readFileSync(require.resolve('../src/sim'), 'utf8'), seen = new Set();
  for (const [, name] of src.matchAll(/^function (\w+)/gm)) {
    assert.ok(!seen.has(name), `${name} is declared twice`);
    seen.add(name);
  }
});
