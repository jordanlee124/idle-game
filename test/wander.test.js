const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

// Runs fresh worlds until a band has done each of the things bands do together.
test('a wandering band marches to its next camp in a file, hunts herds together and shares fires with other bands', () => {
  let marched = 0, hunted = 0, met = 0, together = 0;
  for (const seed of [20, 22]) {
    const s = S.newTribe(0, seed);
    const own = s.settlements[0];
    let last = null;
    for (let i = 0; i < S.DAY * 30; i++) {
      S.step(s);
      if (own.march && s.tick - own.march.at === 30) marched += s.people.filter((p) => p.settle === own.id && p.task && p.task.type === 'march').length >= 3 ? 1 : 0;
      for (const st of s.settlements) {
        if (st.hunt && st.hunt !== last) {
          last = st.hunt;
          hunted++;
          assert.ok(st.hunt.party.length >= 3, 'a great hunt takes at least three');
        }
        if (st.meet && st.meet.host && !st.meet.seen && s.tick % S.DAY === Math.floor(S.DAY * 0.72)) {
          st.meet.seen = true;
          met++;
          const near = (id) => s.people.some((p) => p.settle === id && Math.hypot(p.x - st.meet.x, p.y - st.meet.y) < st.meet.r + 4);
          if (near(st.id) && near(st.meet.with)) together++;
        }
      }
    }
    for (const st of s.settlements) if (!st.nomad) assert.ok(!st.march, 'nobody marches from a settled village');
    assert.doesNotThrow(() => S.restore(S.serialize(s)));
  }
  assert.ok(marched >= 3, `marches seen: ${marched}`);
  assert.ok(hunted >= 1, `hunts: ${hunted}`);
  assert.ok(met >= 1 && together >= met / 2, `meetings: ${met}, with both bands there: ${together}`);
});
