const test = require('node:test');
const assert = require('node:assert');
const g = require('../src/game');

const T0 = 1_000_000_000_000;

test('clicking earns credits', () => {
  const s = g.newState(T0);
  g.click(s, T0);
  assert.strictEqual(s.credits, 1);
});

test('generator cost grows by 15% and purchase deducts credits', () => {
  const s = g.newState(T0);
  s.credits = 1000;
  assert.ok(g.buyGenerator(s, 'conveyor', 1, T0));
  assert.strictEqual(s.owned.conveyor, 1);
  assert.ok(Math.abs(s.credits - 985) < 1e-9);
  assert.ok(Math.abs(g.genCost(s, 'conveyor') - 15 * 1.15) < 1e-9);
});

test('cannot buy what you cannot afford', () => {
  const s = g.newState(T0);
  s.credits = 10;
  assert.strictEqual(g.buyGenerator(s, 'conveyor', 1, T0), false);
  assert.strictEqual(s.credits, 10);
});

test('progress comes from elapsed time, not ticks', () => {
  const a = g.newState(T0);
  a.owned.press = 10;
  const rate = g.totalRate(a);
  const b = JSON.parse(JSON.stringify(a));
  g.advance(a, T0 + 3_600_000); // one big jump of an hour
  for (let t = 1; t <= 3600; t++) g.advance(b, T0 + t * 1000); // 3600 one-second ticks
  assert.ok(Math.abs(a.credits - rate * 3600) < 1e-6);
  assert.ok(Math.abs(a.credits - b.credits) < 1e-6);
});

test('offline progress is capped and clock skew is harmless', () => {
  const s = g.newState(T0);
  s.owned.press = 1;
  g.advance(s, T0 + 30 * 24 * 3600 * 1000);
  assert.ok(Math.abs(s.credits - (g.totalRate(s) * g.OFFLINE_CAP_MS) / 1000) < 1e-6);
  const before = s.credits;
  g.advance(s, T0); // clock went backwards
  assert.strictEqual(s.credits, before);
});

test('max affordable matches cost formula', () => {
  const s = g.newState(T0);
  s.credits = 10_000;
  const k = g.maxAffordable(s, 'conveyor');
  assert.ok(g.genCost(s, 'conveyor', k) <= s.credits);
  assert.ok(g.genCost(s, 'conveyor', k + 1) > s.credits);
  assert.ok(g.buyGenerator(s, 'conveyor', 'max', T0));
  assert.strictEqual(s.owned.conveyor, k);
});

test('upgrade unlocks at 10 owned and doubles rate', () => {
  const s = g.newState(T0);
  s.owned.conveyor = 10;
  s.credits = 1e6;
  const r0 = g.totalRate(s);
  assert.ok(g.snapshot(s).upgrades.some((u) => u.id === 'conveyor_10'));
  assert.ok(g.buyUpgrade(s, 'conveyor_10', T0));
  assert.ok(Math.abs(g.totalRate(s) - 2 * r0) < 1e-9);
  assert.strictEqual(g.buyUpgrade(s, 'conveyor_25', T0), false); // not unlocked yet
});

test('save round-trips through JSON and tolerates junk', () => {
  const s = g.newState(T0);
  s.credits = 123;
  s.owned.arm = 4;
  s.buildLog = [2, 2, 2, 2];
  s.upgrades.arm_10 = true;
  const r = g.restore(JSON.parse(JSON.stringify(s)), T0);
  assert.deepStrictEqual(r, s);
  const junk = g.restore({ credits: 'lots', owned: { arm: null, bogus: 9 }, upgrades: { fake: true } }, T0);
  assert.strictEqual(junk.credits, 0);
  assert.strictEqual(junk.owned.arm, 0);
  assert.deepStrictEqual(junk.upgrades, {});
});

test('pacing: a greedy player progresses steadily over a work week without finishing', () => {
  // Simulate 5 work days of 8h, checking in once every 10 minutes and buying the best value.
  const s = g.newState(T0);
  let t = T0;
  for (let i = 0; i < 300; i++) { g.click(s, t); t += 200; } // a minute of clicking to start
  const step = 10 * 60 * 1000;
  const end = t + 5 * 8 * 3600 * 1000;
  for (; t < end; t += step) {
    g.advance(s, t);
    let bought = true;
    while (bought) {
      bought = false;
      for (const u of g.snapshot(s).upgrades) if (g.buyUpgrade(s, u.id, t)) bought = true;
      let best = null;
      for (const gen of g.snapshot(s).generators) {
        if (!gen.visible || gen.cost > s.credits) continue;
        const v = gen.rateEach / gen.cost;
        if (!best || v > best.v) best = { id: gen.id, v };
      }
      if (best && g.buyGenerator(s, best.id, 1, t)) bought = true;
    }
  }
  const snap = g.snapshot(s);
  console.log('after 40h:', snap.generators.map((x) => `${x.id}:${x.owned}`).join(' '), 'rate', snap.rate.toFixed(0));
  assert.ok(snap.generators[5].owned > 0, 'should reach the 6th machine in a work week');
  assert.strictEqual(snap.generators[11].owned, 0, 'should not finish everything in a week');
});

test('build log records map placements in purchase order and survives reload', () => {
  const s = g.newState(T0);
  s.credits = 1e9;
  g.buyGenerator(s, 'conveyor', 3, T0);
  g.buyGenerator(s, 'press', 1, T0);
  g.buyGenerator(s, 'conveyor', 1, T0);
  assert.deepStrictEqual(s.buildLog, [0, 0, 0, 1, 0]);
  const r = g.restore(JSON.parse(JSON.stringify(s)), T0);
  assert.deepStrictEqual(r.buildLog, s.buildLog);
  g.buyGenerator(s, 'conveyor', 500, T0);
  assert.strictEqual(s.buildLog.filter((t) => t === 0).length, g.visualCount(0, s.owned.conveyor));
});

test('old saves without a build log get one synthesised', () => {
  const s = g.newState(T0);
  s.owned.conveyor = 5;
  s.owned.press = 2;
  const raw = JSON.parse(JSON.stringify(s));
  delete raw.buildLog;
  const r = g.restore(raw, T0);
  assert.deepStrictEqual(r.buildLog, [0, 1, 0, 1, 0, 0, 0]);
});
