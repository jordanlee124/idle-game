const test = require('node:test');
const assert = require('node:assert');
const Ways = require('../src/renderer/ways');

const W = 60, H = 60, dry = () => false;
// takes a path's outlines, and gives their signed areas
function outline() {
  const shapes = [];
  return {
    shapes,
    moveTo(x, y) { shapes.push([[x, y]]); },
    lineTo(x, y) { shapes[shapes.length - 1].push([x, y]); },
    arc(x, y, r) { for (let i = 1; i <= 12; i++) this.lineTo(x + Math.cos((i / 12) * Math.PI * 2) * r, y + Math.sin((i / 12) * Math.PI * 2) * r); },
    closePath() {},
    areas: () => shapes.map((p) => p.reduce((a, [x, y], i) => a + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0) / 2),
  };
}
// a town at 30,30 with a street east from the square and a lane north off it, all built
function town(extra) {
  const built = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) built.push((y * W + x) * 4 + 1);
  return { id: 1, x: 30, y: 30, pop: 40, built, plan: { key: 'a', R: 10, sq: 1.8, wide: 1, lines: [[[31.5, 30], [40, 30]], [[35, 30], [35, 24]]] }, ...extra };
}

test('streets open into the square and into each other, and fade out where they stop', () => {
  const { ways, rounds } = Ways.build([town()], dry, W);
  assert.strictEqual(rounds.length, 1);
  const [main, lane] = ways;
  assert.strictEqual(main.a.k, 'join');
  assert.strictEqual(lane.a.k, 'join');
  assert.strictEqual(main.b.k, 'worn');
  assert.strictEqual(lane.b.k, 'worn');
  assert.strictEqual(Ways.tails(main).length, 1);
});

test('everything is wound the same way, so ways that overlap leave no holes', () => {
  const { ways, rounds } = Ways.build([town()], dry, W), p = outline();
  for (const w of ways) {
    Ways.ribbon(p, w, 1);
    Ways.ribbon(p, { ...w, line: Ways.resample(w.line.map(([x, y]) => [x, y]).reverse()), a: w.b, b: w.a }, 1);
    for (const t of Ways.tails(w)) Ways.ribbon(p, t, 1);
  }
  for (const r of rounds) {
    Ways.disc(p, r.x, r.y, r.r);
    Ways.patch(p, r.x, r.y, r.r, 3, 0.1);
  }
  assert.ok(p.shapes.length >= 8);
  for (const a of p.areas()) assert.ok(a > 0, `wound the other way: ${a}`);
  assert.ok(p.shapes.flat(2).every(Number.isFinite));
});

test('a road ends on the street it comes to, not at the middle of the town', () => {
  const road = { pts: [[52, 30.1], [40, 30.1], [30, 30]], len: 22, f: 1, p: 0 };
  const { ways } = Ways.build([town(), { id: 2, x: 52, y: 30.1, pop: 10, road }], dry, W);
  const r = ways.find((w) => w.road === 2), e = r.line[r.line.length - 1];
  assert.ok(e[0] > 38, `the road ran on to ${e[0]}`);
  assert.notStrictEqual(ways[0].b.k, 'worn'); // and the street doesn't fade out under it
});

test('footpaths carry on to the street near their end, and a stray worn tile or two is no path', () => {
  const list = [], add = (x, y, l) => list.push(y * W + x, l);
  for (let y = 32; y <= 40; y++) add(37, y, y < 36 ? 2 : 1); // stops a tile and a half short of the street
  add(10, 10, 1);
  add(11, 10, 1);
  const built = Ways.build([town()], dry, W), t = Ways.tracks(list, W, H, built, [], dry);
  assert.strictEqual(t.lines[1].length, 1);
  const ys = t.lines[1][0].line.map((p) => p[1]);
  assert.ok(Math.min(...ys) < 30.5, `stops at ${Math.min(...ys)}`);
  assert.ok(t.lines[2].length === 1 && t.lines[3].length === 0);
});
