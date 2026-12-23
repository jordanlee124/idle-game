const test = require('node:test');
const assert = require('node:assert');
const WaterGL = require('../src/renderer/water-gl');

// a small land: # ground, ~ water, = a ford. The sea lies to the east; a lake in the west drains into it by a river
const MAP = [
  '########################~~~~~~',
  '########################~~~~~~',
  '##~~~~~~################~~~~~~',
  '##~~~~~~################~~~~~~',
  '##~~~~~~################~~~~~~',
  '##~~~~~~~~~~~~~=~~~~~~~~~~~~~~',
  '##~~~~~~################~~~~~~',
  '##~~~~~~################~~~~~~',
  '########################~~~~~~',
  '####~~~~~~~#############~~~~~~',
  '########################~~~~~~',
];
const W = MAP[0].length, H = MAP.length, at = (x, y) => y * W + x;
const all = MAP.join(''), fords = [...all].flatMap((c, i) => (c === '=' ? [i] : []));
const f = WaterGL.field(W, H, (i) => all[i] !== '#', fords, null);

test('the sea, lakes and rivers are told apart', () => {
  assert.strictEqual(f.kind[at(27, 3)], 1);
  assert.strictEqual(f.kind[at(4, 4)], 2);
  assert.strictEqual(f.kind[at(14, 5)], 3);
  for (let i = 0; i < W * H; i++) assert.strictEqual(f.kind[i] > 0, all[i] !== '#');
});

test('a river runs from the lake down to the sea, never up it', () => {
  for (let x = 12; x < 20; x++) assert.ok(f.fx[at(x, 5)] > 0.3 && Math.abs(f.fy[at(x, 5)]) < 0.1);
  let i = at(4, 4), n = 0;
  while (f.kind[i] !== 1 && n++ < 60) i = f.next[i];
  assert.strictEqual(f.kind[i], 1);
});

test('still water stands still: lakes away from a river mouth, and water with no way out', () => {
  assert.strictEqual(Math.hypot(f.fx[at(3, 3)], f.fy[at(3, 3)]), 0);
  for (let x = 4; x < 11; x++) assert.strictEqual(Math.hypot(f.fx[at(x, 9)], f.fy[at(x, 9)]), 0);
});

test('silt lies off the river mouth and thins away from it', () => {
  assert.ok(f.silt[at(24, 5)] > f.silt[at(26, 5)] && f.silt[at(26, 5)] >= f.silt[at(28, 5)]);
  assert.strictEqual(f.silt[at(29, 0)], 0);
});

test('the pictures for the graphics card say the same, with still water exactly at the middle', () => {
  const flow = new Uint8ClampedArray(W * H * 4), body = new Uint8ClampedArray(W * H * 4);
  WaterGL.pictures(W, H, f, flow, body);
  assert.ok(flow[at(14, 5) * 4] > 160);
  assert.strictEqual(flow[at(29, 9) * 4], 128);
  assert.strictEqual(body[at(4, 4) * 4], 255);
  assert.strictEqual(body[at(29, 9) * 4], 0);
  assert.strictEqual(body[fords[0] * 4 + 2], 255);
});
