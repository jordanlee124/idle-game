const test = require('node:test');
const assert = require('node:assert');
const Sky = require('../src/renderer/sky');

const snap = (day, p, o = {}) => ({ seed: 7, tick: day * 480 + Math.round(p * 480), season: day % 4, seasonP: p, weather: '', ...o });
// the sky every fortieth of a day over many years
function* days(n, o) {
  for (let day = 0; day < n; day++) for (let k = 0; k < 40; k++) yield [day, k / 40, Sky.at(snap(day, k / 40, o), 0, false)];
}

test('the same moment of the same world always has the same weather', () => {
  const a = [...days(80)].map((x) => x[2]);
  assert.deepStrictEqual([...days(80)].map((x) => x[2]), a);
});

test('no rain falls in a drought', () => {
  for (const [, , w] of days(400, { season: 1, weather: 'drought' })) assert.ok(w.rain === 0 && w.storm === 0);
});

test('winter brings snow and never rain, the other seasons rain and never snow, and most of the time it is dry', () => {
  let wet = 0, n = 0, snow = 0, storm = 0, fog = 0;
  for (const [day, , w] of days(800)) {
    for (const k of ['rain', 'snow', 'fog', 'storm']) assert.ok(w[k] >= 0 && w[k] <= 1);
    assert.ok(w.wind >= 0 && w.wind <= 1.3);
    if (day % 4 === 3) assert.strictEqual(w.rain, 0);
    else assert.strictEqual(w.snow, 0);
    n++;
    if (w.rain > 0.2) wet++;
    if (w.snow > 0.2) snow++;
    if (w.storm > 0.5) storm++;
    if (w.fog > 0.3) fog++;
  }
  assert.ok(wet / n > 0.08 && wet / n < 0.35, `raining ${wet / n}`);
  assert.ok(snow > 0 && storm > 0 && fog > 0);
});

test('a flood pours, a harsh winter blows a blizzard, and a great storm breaks where it strikes', () => {
  assert.ok(Sky.at(snap(0, 0.4, { weather: 'flood' }), 0, false).rain > 0.9);
  const b = Sky.at(snap(3, 0.3, { weather: 'harsh' }), 1, false);
  assert.ok(b.snow > 0.9 && b.wind > 1);
  assert.strictEqual(Sky.at(snap(2, 0.5), 0, true).storm, 1);
});
