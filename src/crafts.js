// Crafts handed down: apprentices, journeymen, masters and guilds.
//
// Four trades take years to learn: the smith's (or flint knapper's), the weaver's, the potter's and the
// healer's. Each person carries the years they have practised each of them (p.craft.y = {trade: years})
// for life, whatever work they do meanwhile. A child of twelve to fifteen is bound to a master
// (learnOf(p) = {m, j, at, from}): the master's own child first, else a neighbour's, else one from a village of the
// same people that has nobody to teach it. The master feeds them and has the use of their work. After
// seven years they are free of their time (p.craft.stage, in the trade p.craft.j): a journeyman, who goes home
// or to a place that has nobody of the trade, or travels from town to town to learn more; and in time a master.
//
// Someone with no teacher can still work a trade out for themselves, but takes twice as long over it.
//
// Once a people knows guilds and pays in coin, the masters of a trade in a town found one
// (st.guilds = {trade: {at, box, warden, hall}}). It lets in only as many masters as the town can keep, wants a
// masterpiece and a fee, and looks after its sick, its old and its widows out of a common box. Those
// kept out take their trade to places with no guild.
//
// All chances here come from the crafts' own dice (a hash of the person and the day), not the world's.
const TRADES = ['toolmaker', 'tailor', 'potter', 'healer'];
const GUILDED = ['toolmaker', 'tailor', 'potter']; // healers answer to the temple and the physicians
const TERM = 7; // years an apprentice serves
const FREE_AT = 5; // years of practice that make a trained hand
const TEACH_AT = 7; // years of practice before anyone sends you their child
const MASTER_AT = 10; // years of practice of a master
const MASTER_AGE = 24;
const FAR = 35; // how far a family sends a child to learn a trade
const WALK = 60; // how far a journeyman travels

// everything a person knows of the crafts is kept in one field, p.craft
const rec = (p) => p.craft || (p.craft = { y: {} });
const learnOf = (p) => p.craft && p.craft.learn;
const trainedIn = (p) => (p.craft && p.craft.stage ? p.craft.j : null); // the trade they were fully trained in
const shopOf = (p) => p && p.craft && p.craft.shop;

class Crafts {
  // K: the parts of the simulation this needs (see the end of sim.js)
  constructor(K) {
    this.K = K;
  }
  dice(s, p, k) {
    return this.K.hash(p.id, k + Math.floor(s.tick / this.K.DAY) * 131, s.seed + 9400);
  }
  is(j) {
    return TRADES.includes(j);
  }
  years(p, j) {
    return (p.craft && p.craft.y[j]) || 0;
  }
  stage(p, j = p.job) {
    return p.craft && p.craft.stage && p.craft.j === j ? p.craft.stage : null;
  }
  // some have the hands for it and some never will: 0.75 to 1.25
  gift(s, p) {
    return 0.75 + this.K.hash(p.id, 17, s.seed + 9401) * 0.5;
  }
  // the trade a child is bound to, while the master lives in the same place
  learning(s, p) {
    const m = this.masterOf(s, p);
    return m ? learnOf(p).j : null;
  }
  masterOf(s, p) {
    const m = learnOf(p) && this.K.byId(s, learnOf(p).m);
    return m && m.settle === p.settle && !m.unfree && !m.outlaw ? m : null;
  }
  // who has a trade for good, and does not leave it for a few good weeks elsewhere
  rooted(p) {
    return !!p.job && (this.is(p.job) && ((!!learnOf(p) && learnOf(p).j === p.job) || this.years(p, p.job) >= FREE_AT));
  }

  // ---- what skill does ----
  // time a piece of work takes: a beginner 0.92, a trained hand about 0.8, a master 0.7 at best
  speed(p) {
    return Math.max(0.7, 0.92 - this.years(p, p.job) * 0.022);
  }
  // how good it is: a beginner's pots crack and his blades snap; a master's work lasts
  quality(p, j) {
    return this.is(j) ? Math.min(1.1, 0.9 + this.years(p, j) * 0.018) : 1;
  }
  guildOf(st, j) {
    return (st.guilds && st.guilds[j]) || null;
  }
  // the guild's mark: good work, and nothing shoddy sold (its own hall keeps a closer eye)
  mark(st, j) {
    return this.guildOf(st, j) ? (st.guild ? 1.15 : 1.08) : 1;
  }

  // ---- choosing work (called from the daily sharing out of trades) ----
  // the hands each trade needs here, smoothed over a couple of months, because stores fill and empty
  note(st, want) {
    const w = (st.craftWant = st.craftWant || {});
    for (const j of TRADES) w[j] = +(w[j] == null ? want[j] || 0 : w[j] * 0.95 + (want[j] || 0) * 0.05).toFixed(3);
  }
  // may someone who never learned a trade take it up here? Only where too few know it
  untaught(st, j, have) {
    return !this.is(j) || (have || 0) < Math.max(1, ((st.craftWant && st.craftWant[j]) || 0) * 0.6);
  }
  // someone changes work: what they knew of the new trade is still in their hands
  changed(s, p, j) {
    if (!this.is(j)) return;
    if (p.xp > 0) rec(p).y[j] = Math.max(this.years(p, j), p.xp / 6); // a skilled stranger
    p.xp = Math.max(p.xp || 0, this.years(p, j) * 3);
  }
  // what a child picked up at a parent's side (youth.js) is a start in the craft, worth two years at most
  headStart(p, j, taught) {
    if (this.is(j) && taught > 0) rec(p).y[j] = Math.max(this.years(p, j), Math.min(2, taught / 10));
  }
  // the trade someone goes to before looking at anything else: an apprentice's own, or the one they
  // were trained in and had to leave in a hungry year
  calling(s, st, p, have, fed, places) {
    if (this.learning(s, p)) return learnOf(p).j;
    if (!fed || !trainedIn(p) || p.unfree) return null;
    const j = p.craft.j, room = Math.max(1, Math.min(places(j), Math.ceil(((st.craftWant && st.craftWant[j]) || 0) * 1.3)));
    return (have[j] || 0) < room ? j : null;
  }

  // ---- once a day ----
  day(s) {
    const { ageYears, YEAR, DAY } = this.K;
    if (!s.craftsV) this.begin(s);
    const at = new Map();
    for (const p of s.people) {
      if (!at.has(p.settle)) at.set(p.settle, []);
      at.get(p.settle).push(p);
      const j = p.job;
      if (!this.is(j) || ageYears(s, p) < 12) continue;
      const taught = learnOf(p) || (trainedIn(p) === j);
      const y = (DAY / YEAR) * (taught ? 1 : 0.5) * this.gift(s, p) * this.K.clever(s, p);
      rec(p).y[j] = +(this.years(p, j) + y).toFixed(3);
      p.xp = Math.max(p.xp || 0, p.craft.y[j] * 3);
    }
    // apprentices too young for a trade of their own learn all the same
    for (const p of s.people) if (learnOf(p)) this.serve(s, p, at);
    for (const p of s.people) if (p.job && !learnOf(p) && this.is(p.job)) this.rise(s, p, at);
    for (const st of s.settlements) {
      if (!st.pop || st.nomad || st.steppe) {
        if (st.guilds) st.guilds = undefined;
        continue;
      }
      this.bind(s, st, at);
      this.guildDay(s, st, at.get(st.id) || []);
    }
  }
  // a world from before crafts were learned: the hands of long standing are masters already
  begin(s) {
    const { ageYears, hash } = this.K;
    s.craftsV = 1;
    for (const p of s.people) {
      if (!this.is(p.job)) continue;
      const y = Math.min(Math.max(0, ageYears(s, p) - 14), 1 + hash(p.id, 3, s.seed + 9402) * 16 + (p.xp || 0) * 0.2);
      p.craft = { y: { [p.job]: +y.toFixed(2) } };
      if (y >= FREE_AT) Object.assign(p.craft, { j: p.job, stage: y >= MASTER_AT && ageYears(s, p) >= MASTER_AGE ? 'master' : 'journey', at: s.tick, by: '' }); // nobody remembers who taught them
    }
  }

  // ---- apprentices ----
  canTeach(s, p) {
    return this.is(p.job) && !learnOf(p) && !p.unfree && !p.outlaw && this.years(p, p.job) >= TEACH_AT;
  }
  bind(s, st, at) {
    const { ageYears, clanOfSt, hash, fitOf } = this.K, here = at.get(st.id) || [];
    if (st.pop < 8 || !st.craftWant) return;
    const teachers = here.filter((p) => this.canTeach(s, p));
    if (!teachers.length) return;
    const c = clanOfSt(s, st), boys = (p) => ageYears(s, p) >= 12 && ageYears(s, p) < 16 && !learnOf(p) && !p.unfree && !p.outlaw && !trainedIn(p);
    for (const j of TRADES) {
      const ms = teachers.filter((p) => p.job === j);
      if (!ms.length) continue;
      const now = here.filter((p) => learnOf(p) && learnOf(p).j === j);
      // about one in training for every three at work keeps a trade alive, and no more find a place
      if (now.length >= Math.max(1, Math.round((st.craftWant[j] || 0) * 0.35))) continue;
      const load = (m) => now.filter((p) => learnOf(p).m === m.id).length;
      const m = ms.filter((m) => load(m) < 2).sort((a, b) => load(a) - load(b) || this.years(b, j) - this.years(a, j) || a.id - b.id)[0];
      if (!m || this.dice(s, m, 1) > 0.2) continue;
      const own = (p) => p.father === m.id || p.mother === m.id || p.foster === m.id;
      const score = (p) => (own(p) ? 3 : 0) + this.gift(s, p) + fitOf(j, p, c) * 1.5 + hash(p.id, m.id, s.seed + 9403) * 0.5;
      const pickOf = (list) => list.filter((p) => boys(p) && fitOf(j, p, c) >= 0.25).sort((a, b) => score(b) - score(a) || a.id - b.id)[0];
      let kid = pickOf(here);
      if (!kid || (!own(kid) && this.dice(s, m, 2) < 0.35)) {
        // a village with nobody of the trade sends a child to learn it
        for (const t of s.settlements) {
          if (t === st || !t.pop || t.nomad || t.clan !== st.clan || Math.hypot(t.x - st.x, t.y - st.y) > FAR || !this.K.sameLand(s, t, st)) continue;
          if ((at.get(t.id) || []).some((p) => this.canTeach(s, p) && p.job === j)) continue;
          const q = pickOf(at.get(t.id) || []);
          if (q) { kid = q; break; }
        }
      }
      if (kid) this.indenture(s, kid, m, st);
    }
  }
  indenture(s, p, m, st) {
    const { lifeAdd, fullName, jobName, kp, mine, log, payerOf, stOf } = this.K, j = m.job, c = kp(s, m);
    const kin = p.father === m.id || p.mother === m.id, from = p.settle, home = stOf(s, p);
    const trade = jobName(j, c).toLowerCase();
    // the family pays the master to take a child who is not his own, as far as it can
    let fee = 0;
    const w = !kin && this.K.stageOf(s, st) >= 2 && payerOf(s, p);
    if (w && w !== m && w.wealth > 10) {
      fee = Math.round(Math.min(30, w.wealth * 0.1));
      w.wealth -= fee;
      m.wealth = (m.wealth || 0) + fee;
    }
    rec(p).learn = { m: m.id, j, at: s.tick, from, st: st.id };
    if (from !== m.settle) {
      this.K.moveTo(s, p, st);
      p.home = m.home || null;
    }
    lifeAdd(s, p, 'job', kin ? `Began to learn the ${trade}'s craft from ${p.sex === 'f' ? 'her' : 'his'} ${m.sex === 'f' ? 'mother' : 'father'}.` : `Was bound apprentice to the ${trade} ${fullName(s, m)}${from !== m.settle ? ` in ${st.name}, far from home` : ''}${fee ? `, for a fee of ${fee}` : ''}.`);
    if (!kin && !c.bindTold) {
      c.bindTold = s.tick;
      if (mine(s, m)) log(s, `${p.name}${from !== m.settle ? ` of ${home.name}` : ''} was bound apprentice to the ${trade} ${m.name} in ${st.name}, to serve ${TERM} years for food, a bed and the craft: the first of the ${c.name} to learn a trade in a stranger's house.`, 'work');
    }
  }
  serve(s, p, at) {
    const { ageYears, YEAR, DAY, lifeAdd, jobName, kp, fullName, cap1, heShe } = this.K, L = learnOf(p), c = kp(s, p);
    const trade = jobName(L.j, c).toLowerCase(), served = (s.tick - L.at) / YEAR;
    const m = this.masterOf(s, p);
    if (!m) {
      // the master moved house: the apprentice goes too
      const b = this.K.byId(s, L.m), to = b && s.settlements[b.settle - 1];
      if (b && p.settle === L.st && b.settle !== L.st && !b.unfree && !b.outlaw && !p.unfree && to.clan === s.settlements[L.st - 1].clan) {
        L.st = b.settle;
        this.K.moveTo(s, p, to);
        p.home = b.home || null;
        lifeAdd(s, p, 'move', `Went with ${p.sex === 'f' ? 'her' : 'his'} master ${fullName(s, b)} to ${to.name}.`);
        return;
      }
      // the master died or went away: another takes them on, or their time ends early
      const q = (at.get(p.settle) || []).filter((q) => q !== p && q.job === L.j && this.canTeach(s, q)).sort((a, b) => this.years(b, L.j) - this.years(a, L.j) || a.id - b.id)[0];
      if (q) {
        L.m = q.id;
        L.st = q.settle;
        lifeAdd(s, p, 'job', `Lost ${p.sex === 'f' ? 'her' : 'his'} master, and was turned over to ${fullName(s, q)} to finish the time.`);
      } else if (this.years(p, L.j) >= FREE_AT) this.free(s, p, at, 'With the master gone, set to work alone, already knowing the');
      else {
        p.craft.learn = undefined;
        lifeAdd(s, p, 'job', `Was left without a master before learning the whole of the ${trade}'s craft.`);
      }
      return;
    }
    if (p.unfree || p.outlaw) {
      p.craft.learn = undefined;
      return;
    }
    if (p.job !== L.j) {
      rec(p).y[L.j] = +(this.years(p, L.j) + (DAY / YEAR) * this.gift(s, p) * this.K.clever(s, p) * 0.8).toFixed(3);
    }
    // a hard master, or a child with no hand for the work: some run away
    const kin = p.father === m.id || p.mother === m.id, hard = this.K.hot(s, m);
    if (!kin && this.dice(s, p, 4) < 0.0015 + (hard > 0.75 ? 0.006 : 0)) {
      p.craft.learn = undefined;
      const back = s.settlements[L.from - 1];
      if (back && back.pop && back.id !== p.settle && back.clan === s.settlements[p.settle - 1].clan) {
        this.K.moveTo(s, p, back);
        p.home = null;
      }
      lifeAdd(s, p, 'job', `Ran away from ${p.sex === 'f' ? 'her' : 'his'} master, the ${trade} ${fullName(s, m)}${hard > 0.75 ? ', who had a heavy hand' : ''}.`);
      return;
    }
    if (served >= TERM && ageYears(s, p) >= 16) this.free(s, p, at, `Served out ${p.sex === 'f' ? 'her' : 'his'} time with ${fullName(s, m)}. ${cap1(heShe(p))} knew the`);
  }
  // the time is served: a trained hand, free to work where they like
  free(s, p, at, words) {
    const { lifeAdd, jobName, kp, byId, fullName } = this.K, L = learnOf(p), m = byId(s, L.m), trade = jobName(L.j, kp(s, p)).toLowerCase();
    Object.assign(rec(p), { j: L.j, stage: 'journey', at: s.tick, by: m ? fullName(s, m) : null, piece: undefined });
    if (m) rec(m).taught = (rec(m).taught || 0) + 1;
    p.craft.learn = undefined;
    lifeAdd(s, p, 'job', `${words} ${trade}'s craft now.`);
    // home first, if home has nobody; else wherever there is need of one
    this.seek(s, p, at, L.from, 'none');
  }
  // looks for a place of the same people that wants this trade. need 'none': nobody trained there;
  // 'noguild': somewhere no guild shuts the door
  seek(s, p, at, first, need) {
    const st = s.settlements[p.settle - 1], j = p.craft.j;
    const wed = p.partner && this.K.byId(s, p.partner);
    if (!st || wed || s.people.some((q) => q.mother === p.id && this.K.ageYears(s, q) < 14)) return false; // settled for good
    const trained = (t) => (at.get(t.id) || []).filter((q) => q !== p && q.job === j && this.years(q, j) >= FREE_AT).length;
    const home = first && s.settlements[first - 1], homeward = home && home !== st && home.pop && !trained(home);
    if (need === 'none' && !homeward && trained(st) < Math.max(1, (st.craftWant && st.craftWant[j]) || 0)) return false; // wanted here
    let best = null;
    for (const t of s.settlements) {
      if (t === st || !t.pop || t.pop < 8 || t.nomad || t.steppe || t.clan !== st.clan || t.hungry) continue;
      if (need === 'none' ? trained(t) : this.guildOf(t, j)) continue;
      const d = Math.hypot(t.x - st.x, t.y - st.y);
      if (d > WALK || !this.K.sameLand(s, t, st)) continue;
      const sc = t.pop - d * 0.5 + (t.id === first ? 1000 : 0);
      if (!best || sc > best.sc) best = { t, sc };
    }
    if (!best) return false;
    this.K.moveTo(s, p, best.t);
    p.home = null;
    const trade = this.K.jobName(j, this.K.kp(s, p)).toLowerCase(), alone = !trained(best.t);
    this.K.lifeAdd(s, p, 'job', best.t.id === first ? `Went home to ${best.t.name}${alone ? `, which had no trained ${trade} of its own` : ''}.` : `Took the craft to ${best.t.name}${alone ? `, which had no trained ${trade}` : ''}.`);
    return true;
  }

  // ---- journeymen and masters ----
  rise(s, p, at) {
    const { ageYears, YEAR, lifeAdd, jobName, kp, heShe, cap1, fullName } = this.K, j = p.job, y = this.years(p, j), c = kp(s, p);
    const st = s.settlements[p.settle - 1];
    if (!st) return;
    const trade = jobName(j, c).toLowerCase();
    if (trainedIn(p) !== j) {
      // nobody taught them: they worked it out
      if (y < FREE_AT + 1) return;
      Object.assign(rec(p), { j, stage: 'journey', at: s.tick, by: null, piece: undefined });
      lifeAdd(s, p, 'job', `Had learned the ${trade}'s craft alone, by trying and failing. ${cap1(heShe(p))} was as good at it as most.`);
      return;
    }
    if (p.craft.stage !== 'journey') return;
    const since = (s.tick - p.craft.at) / YEAR, here = at.get(p.settle) || [];
    const guild = this.guildOf(st, j);
    if (y >= MASTER_AT && since >= 3 && ageYears(s, p) >= MASTER_AGE && !p.unfree) {
      if (!guild) return this.master(s, p, st, null);
      // a guild opens its door to a master's child or the husband of his widow, and to others when there is a place
      const masters = here.filter((q) => q !== p && this.stage(q) === 'master' && q.job === j).length;
      const heir = p.craft.heir === j || (p.partner && shopOf(this.K.byId(s, p.partner)) === j);
      const seats = this.seats(st, j) + (heir ? 1 : 0), fee = Math.round(Math.max(4, (p.wealth || 0) * (heir ? 0.05 : 0.15)));
      if (masters < seats && (p.wealth || 0) >= fee && this.dice(s, p, 5) < 0.1) {
        p.wealth -= fee;
        guild.box += fee;
        return this.master(s, p, st, guild);
      }
      // the door stays shut: some take their trade where no guild can stop them
      if (since > 8 && this.dice(s, p, 6) < 0.02) {
        if (this.seek(s, p, at, null, 'noguild')) return;
        if (!p.craft.shut) {
          p.craft.shut = 1;
          lifeAdd(s, p, 'job', `Asked year after year to be made a master, but the guild in ${st.name} had no place for ${p.sex === 'f' ? 'her' : 'him'}.`);
        }
      }
      return;
    }
    // the travelling years: from one workshop to the next, seeing how others do it
    if (!p.partner && since < 5 && ageYears(s, p) < 32 && !p.unfree && this.dice(s, p, 7) < 0.05) {
      const t = s.settlements.filter((t) => t !== st && t.pop >= 12 && !t.nomad && !t.steppe && t.clan === st.clan && !t.hungry && Math.hypot(t.x - st.x, t.y - st.y) < WALK && this.K.sameLand(s, t, st) && (at.get(t.id) || []).some((q) => q.job === j && this.canTeach(s, q)))
        .sort((a, b) => this.K.hash(p.id, a.id, s.tick) - this.K.hash(p.id, b.id, s.tick))[0];
      if (!t) return;
      const q = (at.get(t.id) || []).filter((q) => q.job === j && this.canTeach(s, q)).sort((a, b) => this.years(b, j) - this.years(a, j) || a.id - b.id)[0];
      this.K.moveTo(s, p, t);
      p.home = null;
      rec(p).y[j] = +(y + 0.8 * this.gift(s, p)).toFixed(3); // another master's ways
      lifeAdd(s, p, 'job', `Travelled as a journeyman ${trade} to ${t.name}, to work beside ${fullName(s, q)}.`);
    }
  }
  seats(st, j) {
    return Math.max(2, Math.ceil(((st.craftWant && st.craftWant[j]) || 0) * 0.6));
  }
  master(s, p, st, guild) {
    const { lifeAdd, jobName, kp, log, mine, hash } = this.K, j = p.job, c = kp(s, p), trade = jobName(j, c).toLowerCase();
    p.craft.stage = 'master';
    p.craft.at = s.tick;
    if (guild) {
      const PIECES = { toolmaker: ['a lock that no one else could open', 'a sword that sprang back straight when bent', 'a pair of shears as fine as a jeweller\'s'], tailor: ['a cloth so fine it could be drawn through a ring', 'a hanging with a whole hunt woven in it', 'a cloak in seven colours'], potter: ['a jar as tall as a child', 'a jug with walls as thin as a leaf', 'a set of forty bowls, each like the next'] };
      const piece = PIECES[j][Math.floor(hash(p.id, 9, s.seed + 9404) * 3)];
      p.craft.piece = piece;
      lifeAdd(s, p, 'job', `Showed the guild in ${st.name} ${p.sex === 'f' ? 'her' : 'his'} masterpiece, ${piece}, and was made a master ${trade}.`);
      if (mine(s, p)) log(s, `${p.name} of ${st.name} made ${piece} for a masterpiece, and the guild received ${p.sex === 'f' ? 'her' : 'him'} as a master ${trade}.`, 'work');
    } else lifeAdd(s, p, 'job', `Known now as a master ${trade}.`);
    if (!c.firstMaster) {
      c.firstMaster = {};
      for (const q of s.people) if (q !== p && q.craft && q.craft.stage === 'master' && kp(s, q) === c) c.firstMaster[q.craft.j] = 1; // an older world: not the first
    }
    if (!c.firstMaster[j]) {
      c.firstMaster[j] = 1;
      if (mine(s, p) && !guild) log(s, `After ${Math.round(this.years(p, j))} years at the craft, ${p.name} of ${st.name} is the first master ${trade} of the ${c.name}. People will send their children to learn from ${p.sex === 'f' ? 'her' : 'him'}.`, 'work');
    }
  }
  // someone dies: the widow keeps the shop, and what nobody was taught is lost
  died(s, p) {
    const { byId, kp, jobName, log, mine, lifeAdd, ageYears } = this.K, j = trainedIn(p);
    if (!j || p.craft.stage !== 'master') return;
    const c = kp(s, p), trade = jobName(j, c).toLowerCase(), st = s.settlements[p.settle - 1];
    for (const q of s.people) if ((q.father === p.id || q.mother === p.id) && (learnOf(q) ? learnOf(q).j === j : trainedIn(q) === j)) rec(q).heir = j;
    const w = p.partner && byId(s, p.partner);
    if (p.job === j && w && w.settle === p.settle && !trainedIn(w) && !learnOf(w) && !w.unfree && ageYears(s, w) >= 20 && ageYears(s, w) < 60) {
      // a craftsman's wife had worked beside him for years
      rec(w).y[j] = Math.max(this.years(w, j), Math.min(TEACH_AT + 0.5, this.years(p, j) * 0.7));
      Object.assign(rec(w), { j, stage: 'journey', at: s.tick, by: p.name });
      rec(w).shop = j;
      lifeAdd(s, w, 'job', `Kept the ${trade}'s shop going after ${p.name} died.`);
    }
    if (!st || !st.pop || !c.techs) return;
    if (s.people.some((q) => q !== p && this.years(q, j) >= FREE_AT && kp(s, q) === c)) return;
    if (mine(s, p) && !(c.craftLost > s.tick)) {
      c.craftLost = s.tick + this.K.YEAR * 10;
      log(s, `With ${p.name} of ${st.name} died the last of the ${c.name} who had fully learned the ${trade}'s craft. Those who take it up now must work it out again for themselves.`, 'death');
    }
  }

  // ---- guilds ----
  guildDay(s, st, here) {
    const { clanOfSt, stageOf, jobName, log, histMark, mine, byId, ageYears, hurtNow } = this.K, c = clanOfSt(s, st);
    if (!c.techs.guilds || stageOf(s, st) !== 3 || st.pop < 30) {
      if (st.guilds) st.guilds = undefined;
      return;
    }
    for (const j of GUILDED) {
      const masters = here.filter((p) => p.job === j && this.stage(p) === 'master');
      let g = this.guildOf(st, j);
      const many = { toolmaker: 'smiths', tailor: 'weavers', potter: 'potters' }[j];
      if (!g) {
        if (masters.length < 2 || here.filter((p) => p.job === j).length < 3) continue;
        g = (st.guilds = st.guilds || {})[j] = { at: s.tick, box: 0, warden: null, paid: 0 };
        if (!c.guildTold) {
          c.guildTold = s.tick;
          if (mine(s, masters[0])) histMark(s, 'rule', `The ${many} of ${st.name} founded the first guild of the ${c.name}`);
        }
        if (mine(s, masters[0])) log(s, `The ${many} of ${st.name} swore to stand together as a guild. From now on they say who may be a master there, how many apprentices each may keep, and what is too poor to sell.`, 'work');
      }
      if (!masters.length) {
        // no master left to open the box
        g.empty = (g.empty || 0) + 1;
        if (g.empty > 40) {
          const left = Object.entries(st.guilds).filter(([k]) => k !== j);
          st.guilds = left.length ? Object.fromEntries(left) : undefined;
        }
        continue;
      }
      g.empty = 0;
      const w = g.warden && byId(s, g.warden);
      if (!w || !masters.includes(w)) {
        const n = masters.slice().sort((a, b) => this.years(b, j) + Math.min(10, (b.wealth || 0) * 0.02) - this.years(a, j) - Math.min(10, (a.wealth || 0) * 0.02) || a.id - b.id)[0];
        g.warden = n.id;
        this.K.lifeAdd(s, n, 'rank', `Chosen warden of the ${many}' guild in ${st.name}.`);
      }
      for (const p of masters) {
        const due = Math.max(0, Math.min((p.income || 0) * 0.04, (p.wealth || 0) - 5));
        if (due > 0) {
          p.wealth -= due;
          g.box += due;
        }
      }
      // the box: a little each day to brothers too sick, hurt or old to work, and to the widows
      g.paid = 0;
      for (const p of here) {
        const need = shopOf(p) === j || (trainedIn(p) === j && (p.sick || hurtNow(s, p) || ageYears(s, p) > 60));
        if (!need || (p.wealth || 0) > 12 || g.box < 1) continue;
        g.box -= 1;
        g.paid++;
        p.wealth = (p.wealth || 0) + 1;
      }
    }
  }

  // ---- views ----
  // one person's standing in their craft, for their card
  view(s, p) {
    const { YEAR, fullName, byId, jobName, kp } = this.K, c = kp(s, p);
    const out = { stage: null, line: null, job: null };
    const m = this.masterOf(s, p);
    if (m) {
      const t = jobName(learnOf(p).j, c);
      out.stage = 'apprentice';
      out.job = `Apprentice ${t.toLowerCase()}`;
      out.line = `Learning from ${fullName(s, m)}, in year ${Math.min(TERM, Math.floor((s.tick - learnOf(p).at) / YEAR) + 1)} of ${TERM}`;
      return out;
    }
    if (trainedIn(p)) {
      const mine = p.craft.j === p.job, t = jobName(p.craft.j, c).toLowerCase();
      out.stage = p.craft.stage === 'master' ? 'master' : 'journeyman';
      if (mine) out.job = p.craft.stage === 'master' ? `Master ${t}` : `Journeyman ${t}`;
      const bits = [mine ? `${Math.max(1, Math.round(this.years(p, p.craft.j)))} years at the craft` : `Trained as a ${t}`, ...(p.craft.by ? [`learned from ${p.craft.by}`] : p.craft.by === null ? ['self-taught'] : [])];
      if (p.craft.taught) bits.push(`has trained ${p.craft.taught} other${p.craft.taught > 1 ? 's' : ''}`);
      const st = s.settlements[p.settle - 1], g = st && this.guildOf(st, p.craft.j);
      if (g && g.warden === p.id) bits.push('warden of the guild');
      if (p.craft.piece) bits.push(`masterpiece: ${p.craft.piece}`);
      out.line = bits.join(' · ');
    } else if (this.is(p.job)) out.stage = 'learning alone';
    return out;
  }
  // a people's crafts, for the economy screen
  table(s, people, c) {
    const { jobName, fullName, stOf } = this.K, rows = [];
    for (const j of TRADES) {
      const at = people.filter((p) => p.job === j && !learnOf(p)), st = (k) => at.filter((p) => this.stage(p) === k);
      const masters = st('master'), app = people.filter((p) => this.learning(s, p) === j).length;
      if (!at.length && !app) continue;
      const best = masters.sort((a, b) => this.years(b, j) - this.years(a, j) || a.id - b.id)[0];
      rows.push({ job: jobName(j, c), masters: masters.length, journey: st('journey').length, self: at.length - masters.length - st('journey').length, app, best: best ? `${fullName(s, best)}, ${stOf(s, best).name}` : null, bestId: best ? best.id : null });
    }
    return rows;
  }
  guildView(s, st) {
    if (!st.guilds) return null;
    const { byId, fullName, YEAR } = this.K;
    return GUILDED.filter((j) => st.guilds[j]).map((j) => {
      const g = st.guilds[j], w = byId(s, g.warden);
      return { who: { toolmaker: 'smiths', tailor: 'weavers', potter: 'potters' }[j], warden: w ? fullName(s, w) : null, years: Math.floor((s.tick - g.at) / YEAR), box: Math.round(g.box), paid: g.paid || 0, seats: this.seats(st, j) };
    });
  }
}

module.exports = { Crafts, TRADES, learnOf, trainedIn };
