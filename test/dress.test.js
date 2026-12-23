const test = require('node:test');
const assert = require('node:assert');
const sim = require('../src/sim.js');

test('people dress by what their own people can make', () => {
  const s = sim.newTribe(0, 7);
  const worn = () => {
    const n = sim.snapshot(s);
    assert.strictEqual(n.dress.length, n.people.length, 'one digit a person');
    return n.dress[0];
  };
  const mine = s.clans[s.settlements[s.people[0].settle - 1].clan - 1];
  mine.techs = {};
  assert.strictEqual(worn(), '0'); // tied pelts
  Object.assign(mine.techs, { hides: true, sewing: true });
  assert.strictEqual(worn(), '1'); // sewn hides
  mine.techs.farming = true;
  assert.strictEqual(worn(), '1', 'farming alone makes no cloth');
  mine.techs.weaving = true;
  assert.strictEqual(worn(), '2');
});
