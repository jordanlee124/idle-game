const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

// a young world with thirty fields far from anyone, so that nobody sows or reaps them
function farm(res) {
  const s = S.newTribe(0, 3), far = [];
  for (let i = 0; i < s.tiles.length && far.length < 30; i += 7) {
    const x = i % S.W, y = (i / S.W) | 0;
    if (s.tiles[i] === S.T.GRASS && s.people.every((p) => Math.hypot(p.x - x, p.y - y) > 60)) far.push(i);
  }
  assert.equal(far.length, 30);
  for (const i of far) {
    s.tiles[i] = S.T.FIELD;
    s.res[i] = res;
  }
  return { s, far };
}
const until = (s, at) => { while ((s.tick % S.YEAR) / S.DAY < at) S.step(s); };

test('corn turns ripe from midsummer to early autumn, never before', () => {
  const { s, far } = farm(90);
  const ripe = () => far.filter((i) => s.res[i] >= 100).length;
  until(s, 1.3);
  assert.equal(ripe(), 0, 'ripe before midsummer');
  until(s, 2.4);
  assert.ok(ripe() >= far.length * 0.7, 'still green in autumn'); // the poorest soil may need another summer
});

test('corn sown in autumn stands through the winter', () => {
  const { s, far } = farm(0);
  until(s, 2.5);
  for (const i of far) s.res[i] = 1;
  until(s, 3.05);
  const young = far.map((i) => s.res[i]);
  assert.ok(young.every((r) => r > 1 && r < 100));
  until(s, 3.9);
  assert.deepEqual(far.map((i) => s.res[i]), young, 'it grew under the snow');
});

test('the seed goes in only in spring and autumn', () => {
  const at = (season) => S._canSow({ tick: S.DAY * season + 1 });
  assert.deepEqual([0, 1, 2, 3].map(at), [true, false, true, false]);
});

test('better care gives a thicker crop, not a second one', () => {
  const { s, far } = farm(50);
  const before = far.map((i) => S._thickness(s, i));
  s.upgrades = { ...s.upgrades, soil: 4 };
  const after = far.map((i) => S._thickness(s, i));
  assert.ok(before.every((v) => v >= 1) && after.every((v, k) => v >= before[k] && v <= 2.5));
  assert.ok(after.some((v, k) => v > before[k]));
});
