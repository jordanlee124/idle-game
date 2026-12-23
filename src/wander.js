// The wandering years: what a band without a home does together, before it settles.
//
// - The march: when the band moves camp everyone packs up at daybreak and walks there in a file, the
//   elders in front, at the pace of the slowest.
// - The great hunt: when a wild herd passes close by, the grown band goes out, rings it and strikes.
// - The meeting fire: two bands camped near each other come together for a night. Food is shared, ways
//   are taught, and the young find someone to marry.
//
// A settlement keeps these in st.march, st.hunt and st.meet. sim.js hands over the few things it needs;
// the wording of the log draws on hash(), not rnd(), so telling a story never changes the world.
module.exports = (sim) => {
  const { DAY, YEAR, T, rnd, hash, idx, inMap, ageYears, clanOfSt, regionAt, bankAt, crossWay, log, histMark, lifeAdd, relKey, openOf, learn, kin, cancel, scatterWild, herdHunted, gameOf, blockOf, canHunt, hurtNow, tiedHome, isMine, wayFit, nightStart } = sim;

  const MARCH_PACE = 0.2; // tiles a tick: the pace of the old and the small
  const MARCH_GAP = 4; // ticks between one walker setting off and the next
  const MARCH_LAST = 0.7; // by this part of the day whoever is still on the road goes on as they like
  const HUNT_REACH = 26, HUNT_RING = 3.2, HUNT_MIN = 3, HUNT_REST = YEAR * 0.5;
  const HUNT_STRIKE = 0.42; // by this part of the day they strike with whoever has come up
  const MEET_REACH = 55, MEET_FROM = 0.36, MEET_REST = YEAR * 1.5, MEET_POP = 30;
  const MEET_TEACH = 0.35, MEET_WED = 0.9;

  const tod = (s) => (s.tick % DAY) / DAY;
  const say = (s, k, list) => list[Math.floor(hash(k, 5, s.seed + s.tick) * list.length)];
  const bandOf = (s, st) => s.people.filter((p) => p.settle === st.id);
  const count = (n, one, many) => (n === 1 ? `one ${one}` : `${['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'][n] || n} ${many}`);

  // ---- where they camp, and why they leave ----
  function groundAt(s, x, y) {
    const n = { tree: 0, water: 0, bush: 0, all: 0 };
    for (let dy = -6; dy <= 6; dy++)
      for (let dx = -6; dx <= 6; dx++) {
        const tx = Math.floor(x) + dx, ty = Math.floor(y) + dy;
        if (!inMap(tx, ty) || dx * dx + dy * dy > 36) continue;
        n.all++;
        const t = s.tiles[idx(tx, ty)];
        if (t === T.TREE) n.tree++;
        else if (t === T.WATER || t === T.FORD) n.water++;
        else if (t === T.BUSH) n.bush++;
      }
    return n;
  }
  function campWord(s, x, y) {
    if ((s.grainLands || []).some((g) => Math.hypot(g.x - x, g.y - y) <= g.r)) return 'beside a stand of wild grain';
    const n = groundAt(s, x, y);
    if (n.water / n.all > 0.06) return n.tree / n.all > 0.3 ? 'where the woods come down to the water' : "by the water's edge";
    if (n.tree / n.all > 0.45) return 'deep under the trees';
    if (n.tree / n.all > 0.15) return "at the wood's edge";
    if (n.bush / n.all > 0.12) return 'among the berry thickets';
    return 'out on the open grass';
  }
  // in the cold half of the year a camp wants trees round it, to break the wind and feed the fire
  function shelter(s, x, y) {
    const season = Math.floor(s.tick / DAY) % 4;
    if (season < 2) return 1;
    const n = groundAt(s, x, y);
    return 0.9 + Math.min(0.3, (n.tree / n.all) * 0.75);
  }

  // hunters who know the spear like to camp within reach of a herd
  const herdBy = (s, x, y) => (s.herds || []).find((h) => h.n >= 6 && Math.hypot(h.x - x, h.y - y) < 14);
  // how much better a spot is as a camp for this people, this season
  const campPull = (s, c, x, y) => shelter(s, x, y) * (canHunt(c) && herdBy(s, x, y) ? 1.25 : 1);

  // called when the band has chosen its next camp, before st.x and st.y change
  function setOff(s, st, to, picked) {
    const c = clanOfSt(s, st), all = bandOf(s, st), d = Math.hypot(to.x - st.x, to.y - st.y);
    const old = (st.trail || []).find((t) => t.grave && Math.hypot(t.x - to.x, t.y - to.y) < 9);
    const before = !old && (st.trail || []).some((t) => Math.hypot(t.x - to.x, t.y - to.y) < 8);
    // the elder leads, then the grown by age, the children among them
    const lead = (p) => (c.ruler === p.id ? 200 : ageYears(s, p));
    const order = all.filter((p) => ageYears(s, p) >= 6).sort((a, b) => lead(b) - lead(a)).map((p) => p.id);
    st.march = { at: s.tick, order };
    st.camps = (st.camps || 1) + 1;
    st.walked = (st.walked || 0) + d;
    // those who died at the camp they are leaving stay behind
    const left = (st.graves || []).filter((g) => g.tick > (st.lastMove || 0));
    st.graves = undefined;
    const mark = left.length ? { grave: left[0].name } : {};
    if (isMine(c)) {
      const stayed = Math.max(1, Math.round((s.tick - (st.lastMove || 0)) / DAY));
      const herd = canHunt(c) && herdBy(s, to.x, to.y), winter = Math.floor(s.tick / DAY) % 4 === 3;
      const why = herd && hash(st.camps, 8, s.seed) < 0.6 ? `The hunters had seen the tracks of a herd of ${herd.k === 'aurochs' ? 'wild cattle' : 'deer'}`
        : picked && winter ? say(s, 1, ['Nothing was left under the snow round the camp', 'The last dried berries round the camp were eaten'])
        : picked ? say(s, 1, ['The berries round the camp were picked clean', 'There was little left to gather round the camp', 'The thickets round the camp stood bare'])
        : say(s, 2, [`After ${count(stayed, 'season', 'seasons')} in one place the band grew restless`, 'The game had learned to keep away from the camp', 'The ground round the camp was trodden bare']);
      const season = Math.floor(s.tick / DAY) % 4;
      const go = say(s, 3, ['At daybreak the band packed up, walked in a file and', d > 20 ? 'The band walked half the day and' : 'It was a short walk, and the band', season === 3 ? 'They trudged off through the snow and' : season === 2 ? 'With the leaves falling they set off and' : 'The band shouldered its bundles and']);
      const word = campWord(s, to.x, to.y);
      const end = old ? `came back to the old camp where ${old.grave} lies buried` : before ? `came back to an old camp of theirs, ${word}` : `made a new camp ${word}`;
      const bye = left.length ? ` They left ${left.length > 2 ? `${count(left.length, '', '').trim()} of their dead` : left.map((g) => g.name).join(' and ')} behind under a heap of stones.` : '';
      log(s, `${why}. ${go} ${end}.${bye}`, 'info');
    }
    return mark;
  }

  // the band stops for good: the story of the years on the road
  function settled(s, st) {
    const years = Math.max(1, Math.round((s.tick - (st.founded || 0)) / YEAR)), camps = st.camps || 1;
    for (const p of bandOf(s, st)) if (ageYears(s, p) >= 8) lifeAdd(s, p, 'move', `The wandering ended: the band settled for good at ${st.name}.`);
    if (camps < 2) return '';
    return ` They had wandered for ${count(years, 'year', 'years')}, through ${count(camps, 'camp', 'camps')}.`;
  }

  // ---- the great hunt ----
  const hunterFit = (s, p) => ageYears(s, p) >= 14 && ageYears(s, p) <= 58 && !p.sick && p.health > 50 && !hurtNow(s, p) && !tiedHome(s, p);
  function planHunt(s, st) {
    if (!canHunt(clanOfSt(s, st)) || (st.huntAt && s.tick - st.huntAt < HUNT_REST)) return;
    const reg = regionAt(s, st.x, st.y), bank = s.rivers ? bankAt(s, st.x, st.y) : 0;
    let h = null, bd = HUNT_REACH;
    for (const q of s.herds || []) {
      const d = Math.hypot(q.x - st.x, q.y - st.y);
      if (d >= bd || q.n < 6 || q.scared > s.tick || regionAt(s, q.x, q.y) !== reg || (s.rivers && bankAt(s, q.x, q.y) !== bank)) continue;
      bd = d;
      h = q;
    }
    if (!h) return;
    const party = bandOf(s, st).filter((p) => hunterFit(s, p)).slice(0, 14).map((p) => p.id);
    if (party.length < HUNT_MIN) return;
    st.huntAt = s.tick;
    st.hunt = { herd: h.id, party, at: s.tick };
    h.walk = 0; // it stops to graze while they creep up on it
    h.tx = h.x;
    h.ty = h.y;
  }
  function huntTick(s, st) {
    const H = st.hunt, h = (s.herds || []).find((q) => q.id === H.herd), t = tod(s);
    if (!h || t > 0.6 || s.tick - H.at >= DAY) return void (st.hunt = undefined);
    const men = s.people.filter((p) => H.party.includes(p.id) && p.task && p.task.type === 'drive');
    const up = men.filter((p) => Math.hypot(p.x - h.x, p.y - h.y) < HUNT_RING + 1.6);
    if (up.length < HUNT_MIN || (up.length < men.length && t < HUNT_STRIKE)) return;
    st.hunt = undefined;
    const bull = h.k === 'aurochs', c = clanOfSt(s, st);
    const kills = Math.max(0, Math.min(bull ? 2 : 4, Math.floor(h.n / 3), Math.floor(up.length * (0.25 + rnd(s) * 0.45))));
    // the animals break out through the ring, and now and then through a man
    let hurt = null;
    if (rnd(s) < (bull ? 0.2 : 0.08)) {
      hurt = up[Math.floor(rnd(s) * up.length)];
      hurt.health = Math.max(20, hurt.health - 25 - rnd(s) * 20);
      sim.wound(s, hurt, bull ? 'trampled by wild cattle' : 'trampled by a fleeing herd', 0.3 + rnd(s) * 0.3, 0.08);
    }
    const g = gameOf(s), b = blockOf(h.x, h.y);
    g[b] = Math.max(0, +(g[b] - kills * (bull ? 1.5 : 1)).toFixed(2));
    st.hides = (st.hides || 0) + kills * (bull ? 2 : 1);
    for (let k = 0; k < kills; k++) herdHunted(s, st, { herd: h.id, k: bull ? 1 : 0 });
    const meat = Math.round((kills * (bull ? 16 : 10)) / up.length);
    for (const p of men) {
      cancel(p);
      if (!meat || !up.includes(p)) continue;
      p.carry = { kind: 'food', n: meat };
      p.task = { type: 'hunt', stage: 'return' }; // everyone carries a share home
    }
    scatterWild(s, { x: h.x, y: h.y }, 9);
    if (!isMine(c)) return;
    const beast = bull ? 'wild cattle' : 'deer', first = up[Math.floor(hash(up.length, 3, s.tick) * up.length)];
    const tail = hurt ? ` ${hurt.name} was knocked down in the rush and hurt.` : '';
    if (!kills) return void log(s, `${up.length} of the band crept up on a herd of ${beast}, but the wind turned and the herd was gone.${tail}`, 'info');
    lifeAdd(s, first, 'deed', `Struck the first blow in a great hunt of ${beast}.`);
    log(s, `A great hunt: ${count(up.length, 'hunter', 'hunters')} ringed a herd of ${beast} and brought down ${count(kills, 'beast', 'beasts')}. ${first.name} struck first. They carried the meat home on their backs.${tail}`, 'work');
  }

  // ---- the meeting fire ----
  function planMeets(s) {
    const free = (t) => t.pop && !t.steppe && !t.meet && !t.hunt && t.pop <= MEET_POP && !(t.lastMove === s.tick && t.march) && !(t.metAt && s.tick - t.metAt < MEET_REST) && !t.outbreak;
    for (const a of s.settlements) {
      if (!a.nomad || !free(a)) continue;
      for (const b of s.settlements) {
        if (b.clan === a.clan || !free(b) || (b.nomad && b.id < a.id)) continue;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > MEET_REACH) continue;
        const rel = s.rel && s.rel[relKey(clanOfSt(s, a), clanOfSt(s, b))];
        if (rel && rel.t >= 0.35) continue;
        // halfway, on dry ground both can walk to
        const x = Math.floor((a.x + b.x) / 2), y = Math.floor((a.y + b.y) / 2);
        if (!inMap(x, y) || s.tiles[idx(x, y)] === T.WATER || regionAt(s, a.x, a.y) !== regionAt(s, x, y) || regionAt(s, b.x, b.y) !== regionAt(s, x, y)) continue;
        if (s.rivers && [a, b].some((t) => bankAt(s, t.x, t.y) !== bankAt(s, x, y) && crossWay(s, t.x, t.y, idx(x, y)) > d)) continue;
        const m = { x: x + 0.5, y: y + 0.5, until: s.tick + DAY, r: +(1.2 + Math.sqrt(a.pop + b.pop) * 0.24).toFixed(2) };
        a.meet = { ...m, with: b.id, host: true };
        b.meet = { ...m, with: a.id };
        a.metAt = b.metAt = s.tick;
        break;
      }
    }
  }
  function meetTick(s, st) {
    const M = st.meet;
    if (s.tick >= M.until) return void (st.meet = undefined);
    if (!M.host || M.done || tod(s) < nightStart - 0.03) return;
    M.done = true;
    const o = s.settlements[M.with - 1], ca = clanOfSt(s, st), cb = clanOfSt(s, o);
    const here = (t) => s.people.filter((p) => p.settle === t.id && Math.hypot(p.x - M.x, p.y - M.y) < M.r + 4);
    const A = here(st), B = here(o);
    if (!A.length || !B.length) return;
    const bits = [], rel = s.rel && s.rel[relKey(ca, cb)];
    if (rel) rel.t = Math.max(0, rel.t - 0.15);
    // the band with food shares it with the band without
    const [rich, poor] = st.food / st.pop > o.food / o.pop ? [st, o] : [o, st];
    if (rich.food / rich.pop > 2.5 && poor.food / poor.pop < 1.5) {
      const n = Math.floor(Math.min(rich.food * 0.25, poor.pop * 2));
      rich.food -= n;
      rich.grain = Math.min(rich.grain || 0, rich.food);
      poor.food += n;
      bits.push(`The ${clanOfSt(s, rich).name} shared their food with the hungry ${clanOfSt(s, poor).name}`);
    }
    // each may learn a way from the other
    for (const [to, from, t] of [[ca, cb, o], [cb, ca, st]]) {
      const can = openOf(to).filter((k) => from.techs[k.id]);
      if (!can.length || rnd(s) > MEET_TEACH) continue;
      const k = can[Math.floor(rnd(s) * can.length)];
      if (rnd(s) > wayFit(s, to, k) ** 2) continue;
      const teacher = here(t).sort((p, q) => ageYears(s, q) - ageYears(s, p))[0];
      learn(s, to, k, `By the meeting fire ${teacher.name} of the ${from.name} showed the ${to.name} ${k.name}. ${k.desc}`);
    }
    // and the young of the two bands look each other over
    const single = (p) => !p.partner && !p.unfree && !(p.mourning > s.tick) && ageYears(s, p) >= (p.sex === 'f' ? 16 : 18) && ageYears(s, p) < 40 && clanOfSt(s, s.settlements[p.settle - 1]).ruler !== p.id;
    let pair = null;
    for (const p of A.filter(single)) for (const q of B.filter(single)) if (!pair && p.sex !== q.sex && !kin(s, p, q) && Math.abs(ageYears(s, p) - ageYears(s, q)) < 12) pair = [p, q];
    if (pair && rnd(s) < MEET_WED) {
      // the couple go to live with the smaller band, which needs them more
      const [goes, stays] = st.pop < o.pop ? [pair[1], pair[0]] : [pair[0], pair[1]];
      const from = s.settlements[goes.settle - 1], to = s.settlements[stays.settle - 1];
      cancel(goes);
      goes.carry = null;
      goes.settle = to.id;
      goes.home = stays.home || null;
      goes.job = null;
      goes.came = { from: from.clan, at: s.tick };
      goes.partner = stays.id;
      stays.partner = goes.id;
      if (isMine(clanOfSt(s, to))) s.joined = (s.joined || 0) + 1;
      bits.push(`${goes.name} of the ${clanOfSt(s, from).name} and ${stays.name} of the ${clanOfSt(s, to).name} were married there`);
    }
    const mine = isMine(ca) ? cb : isMine(cb) ? ca : null;
    if (!mine) return;
    log(s, `The band met the ${mine.name} and shared one fire for the night, ${campWord(s, M.x, M.y)}. ${bits.length ? `${bits.join('. ')}.` : say(s, 4, ['They had few words in common, but the children played together.', 'They traded songs until the fire burned low.', 'They told each other, mostly by signs, where the water was good and where the wolves were.'])}`, 'join');
    if (!st.metSome && !o.metSome) histMark(s, 'move', `First shared fire with the ${mine.name}`);
    (isMine(ca) ? st : o).metSome = true;
  }

  // ---- called from the simulation ----
  // once a day, after the bands have chosen whether to move camp
  function day(s) {
    for (const st of s.settlements) if (st.nomad && st.pop && !st.steppe && !st.hunt && !st.meet && st.lastMove !== s.tick) planHunt(s, st);
    planMeets(s);
  }
  function tick(s) {
    for (const st of s.settlements) {
      if (st.hunt) huntTick(s, st);
      if (st.meet) meetTick(s, st);
      if (st.march && (tod(s) > MARCH_LAST || s.tick - st.march.at >= DAY)) st.march = undefined;
    }
  }
  // what the band is doing together right now, for one of its people (null: their own business)
  function taskFor(s, p, st, age, night) {
    if (st.march && !night) {
      const k = st.march.order.indexOf(p.id);
      if (k >= 0 && Math.hypot(st.x - p.x, st.y - p.y) > 2.5 && p.hunger > 15) return { type: 'march', tx: st.x + Math.cos(k * 2.4) * 1.4, ty: st.y + Math.sin(k * 2.4) * 1.4, from: st.march.at + k * MARCH_GAP };
    }
    if (st.hunt && !night && p.hunger > 25) {
      const k = st.hunt.party.indexOf(p.id);
      if (k >= 0) return { type: 'drive', a: (k / st.hunt.party.length) * Math.PI * 2 };
    }
    const M = st.meet;
    if (M && tod(s) >= MEET_FROM && !(p.sick && p.health < 45) && (night || age >= 6)) {
      const a = hash(p.id, 6, s.seed) * Math.PI * 2, x = M.x + Math.cos(a) * M.r, y = M.y + Math.sin(a) * M.r;
      if (night) return { type: 'sleep', tx: x, ty: y };
      if (p.hunger < 60 && st.food >= 1) return { type: 'eat', tx: x, ty: y, supper: true };
      return { type: 'socialize', tx: x, ty: y, t: 40, hearth: true };
    }
    return null;
  }
  // returns true once the task is over
  function act(s, p, st, task, walk) {
    if (task.type === 'march') {
      if (!st.march) return true;
      return s.tick >= task.from && walk(s, p, task.tx, task.ty);
    }
    const h = st.hunt && (s.herds || []).find((q) => q.id === st.hunt.herd);
    if (!h) return true;
    walk(s, p, h.x + Math.cos(task.a) * HUNT_RING, h.y + Math.sin(task.a) * HUNT_RING);
    return false;
  }
  const fires = (s) => s.settlements.filter((t) => t.meet && t.meet.host && tod(s) >= MEET_FROM && (clanOfSt(s, t).techs.fire || clanOfSt(s, s.settlements[t.meet.with - 1]).techs.fire)).map((t) => [t.id, t.meet.x, t.meet.y]);

  return { MARCH_PACE, campPull, setOff, settled, day, tick, taskFor, act, fires };
};
