const test = require('node:test'), assert = require('node:assert');
const HomeArt = require('../src/renderer/home-art.js');

// a stand-in for a canvas that writes down what it is told, and refuses numbers that are not numbers
function sheet() {
  const log = [];
  let depth = 0;
  return new Proxy({}, {
    get(o, k) {
      if (k === 'log') return log;
      if (k === 'depth') return depth;
      return (...a) => {
        for (const v of a.flat()) assert.ok(typeof v !== 'number' || Number.isFinite(v), `${String(k)}(${a})`);
        if (k === 'save') depth++;
        if (k === 'restore') depth--;
        log.push(`${String(k)}(${a.map((v) => (typeof v === 'object' ? JSON.stringify(v) : v))})`);
        return { addColorStop: (p, c) => { assert.ok(p >= 0 && p <= 1 && !/NaN/.test(c)); log.push(c); } };
      };
    },
    set(o, k, v) {
      assert.ok(!/NaN|undefined/.test(String(v)), `${String(k)} = ${v}`);
      log.push(`${String(k)}=${typeof v === 'object' ? '' : v}`);
      return true;
    },
  });
}

test('homes follow what a people has learned', () => {
  const kind = (style, w, town, ...known) => HomeArt.kindOf({ id: 7, style, w }, town, (k) => known.includes(k));
  assert.equal(kind('hide', 1, false), 'bough');
  assert.equal(kind('hide', 0, false, 'hides'), 'bough');
  assert.equal(kind('hide', 1, false, 'hides'), 'tent');
  assert.equal(kind('hide', 2, false, 'hides'), 'lodge');
  assert.equal(kind('hide', 1, false, 'hides', 'farming'), 'round');
  assert.equal(kind('mud', 1, false, 'farming'), 'flat');
  assert.equal(kind('mud', 1, true, 'farming'), 'cob');
  assert.equal(kind('stone', 1, true, 'farming'), 'stone');
  const late = new Set();
  for (let id = 1; id < 60; id++) late.add(HomeArt.kindOf({ id, style: 'stone', w: 2 }, true, () => true));
  assert.deepEqual([...late].sort(), ['court', 'stone', 'timber']);
});

test('every home, building site and ruin can be painted, the same way each time', () => {
  for (const kind of Object.keys(HomeArt.TALL)) for (const town of [false, true]) for (const w of [0, 1, 2]) for (const snow of [0, 1]) for (const state of [undefined, 'burnt', 'fell', 0, 0.25, 0.5, 0.7, 0.9])
    for (const s of state === undefined ? [10, 90] : [40]) {
      const o = { id: 11 + w * 31 + snow * 5, kind, style: kind === 'flat' || kind === 'cob' ? 'mud' : /stone|court|timber/.test(kind) ? 'stone' : 'hide', w, town, wing: town && w === 2, rot: w * 0.7, snow, state };
      const a = sheet(), b = sheet();
      HomeArt.paint(a, o, s, true);
      HomeArt.paint(b, o, s, true);
      assert.equal(a.depth, 0);
      assert.deepEqual(a.log, b.log);
      for (const v of HomeArt.flueOf(o)) assert.ok(Math.abs(v) < 0.8);
    }
});
