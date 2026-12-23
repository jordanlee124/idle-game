const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const S = require('../src/sim');

test('a town is as crowded as its bread is short, and a village as its land is', () => {
  const s = S.newTribe(0, 5), st = s.settlements[0];
  Object.assign(st, { pop: 100, food: 3000, nomad: false, tierName: 'town', imp: { food: 30 }, exp: { food: 10 }, made: { food: 340 }, use: { food: 300 } });
  // two years of days have to pass before its bread is known
  for (let k = 0; k < 7; k++) assert.strictEqual(S._fedBy(s, st), 0);
  assert.strictEqual(S._fedBy(s, st), 120); // 360 come in for the 300 eaten by a hundred people
  st.food = 1400; // the same harvests, but little laid by for a bad year
  for (let k = 0; k < 7; k++) S._fedBy(s, st);
  assert.strictEqual(S._fedBy(s, st), 15);
  Object.assign(st, { food: 3000, made: { food: 130 }, imp: {}, exp: {} });
  for (let k = 0; k < 8; k++) S._fedBy(s, st);
  assert.ok(S._fedBy(s, st) < 50, 'bad years count against it');
  st.tierName = 'village';
  assert.strictEqual(S._fedBy(s, st), 0);
  assert.strictEqual(st.bread, undefined);
});

test('people and places keep every field through a save, also ones their classes do not name', () => {
  const s = S.newTribe(0, 5), p = s.people[0], st = s.settlements[0];
  p.somethingNew = 7;
  st.somethingNew = { a: 1 };
  const r = S.restore(JSON.parse(JSON.stringify(S.serialize(s))));
  assert.strictEqual(r.people[0].somethingNew, 7);
  assert.deepStrictEqual(r.settlements[0].somethingNew, { a: 1 });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.serialize(r).settlements)), JSON.parse(JSON.stringify(S.serialize(s).settlements)));
});

test('buildings are found by place as they are put up and pulled down', () => {
  const s = S.newTribe(0, 5);
  const b = (id, settle) => ({ id, settle, x: 1, y: 1, built: true, need: 8 });
  s.buildings = [b(1, 1), b(2, 2)];
  assert.deepStrictEqual(S._buildingsAt(s, 1).map((q) => q.id), [1]);
  s.buildings.push(b(3, 1));
  assert.deepStrictEqual(S._buildingsAt(s, 1).map((q) => q.id), [1, 3]);
  s.buildings = s.buildings.filter((q) => q.id !== 1);
  assert.deepStrictEqual(S._buildingsAt(s, 1).map((q) => q.id), [3]);
  assert.strictEqual(S._buildingsAt(s, 9).length, 0);
});

test('no field is deleted from a person or a place: that would make every read of them slow', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '../src')).filter((n) => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
    assert.deepStrictEqual(src.match(/\bdelete (p|st)\.\w+;/g) || [], [], f);
  }
});
