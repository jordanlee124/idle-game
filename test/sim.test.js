const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

const T0 = 1_000_000_000_000;

function run(s, ticks) {
  for (let i = 0; i < ticks; i++) S.step(s);
}

test('a new tribe starts with two adult partners and a fire', () => {
  const s = S.newTribe(T0, 42);
  assert.strictEqual(s.people.length, 2);
  const [a, b] = s.people;
  assert.strictEqual(a.partner, b.id);
  assert.ok(S.ageYears(s, a) >= 18);
  assert.notStrictEqual(a.sex, b.sex);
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

test('people stay fed, discover shelter and build a hut in the first in-game days', () => {
  const s = S.newTribe(T0, 11);
  run(s, S.DAY * 6);
  assert.strictEqual(s.people.length >= 2, true, 'founders should survive');
  for (const p of s.people) assert.ok(p.health > 50, `${p.name} health ${p.health}`);
  assert.ok(s.techs.shelter, 'should discover shelter');
  assert.ok(s.buildings.some((b) => b.built), 'should build a hut');
});

test('the tribe grows over a simulated work day (8 real hours) across several worlds', () => {
  const results = [];
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = S.newTribe(T0, seed);
    run(s, (8 * 3600 * 1000) / S.TICK_MS);
    results.push({ seed, pop: s.people.length, born: s.born, died: s.died, techs: Object.keys(s.techs).length, gen: s.generation, settlements: s.settlements.length });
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
