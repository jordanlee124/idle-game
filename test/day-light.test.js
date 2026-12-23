const test = require('node:test');
const assert = require('node:assert');
const DayLight = require('../src/renderer/day-light');

// a day in small steps, going round past midnight and daybreak to where it began
const N = 960, times = Array.from({ length: N }, (_, k) => k / N);
const steps = (fn) => times.map((t, k) => Math.abs(fn(t) - fn(times[(k + 1) % N])));

test('the light never jumps, not even where one day ends and the next begins', () => {
  assert.ok(Math.max(...steps(DayLight.dark)) < 0.03);
  assert.ok(Math.max(...steps(DayLight.warm)) < 0.04);
  assert.ok(Math.max(...steps(DayLight.hearth)) < 0.03);
  for (const c of [0, 1, 2]) assert.ok(Math.max(...steps((t) => DayLight.sky(t)[c])) < 0.03);
});

test('it is full day at noon and full night while people sleep', () => {
  for (const t of [0.15, 0.3, 0.5]) {
    assert.strictEqual(DayLight.dark(t), 0);
    assert.strictEqual(DayLight.warm(t), 0);
    assert.deepStrictEqual(DayLight.sky(t), [1, 1, 1]);
  }
  for (const t of [0.82, 0.88, 0.93]) assert.strictEqual(DayLight.dark(t), 1);
});

test('lamps are lit in the evening, most are out in the small hours, and some are lit again before the day', () => {
  const homes = Array.from({ length: 400 }, (_, k) => [((k * 37) % 400) / 400, ((k * 151) % 400) / 400]);
  const lit = (t) => homes.filter(([a, b]) => DayLight.lamp(t, a, b) > 0.5).length / homes.length;
  assert.strictEqual(lit(0.4), 0);
  assert.ok(lit(0.77) > 0.95);
  assert.ok(lit(0.9) > 0.02 && lit(0.9) < 0.15);
  assert.ok(lit(0.985) > 0.3);
});

test('the moon keeps its shape through a night and comes round in eight', () => {
  for (let night = 1; night < 20; night++) {
    const at = (p) => DayLight.moon((night - 1) * 480 + Math.round(p * 480), p % 1).full;
    assert.strictEqual(at(0.8), at(1.02));
    assert.strictEqual(at(0.8), DayLight.moon((night + 7) * 480 + 384, 0.8).full);
  }
});
