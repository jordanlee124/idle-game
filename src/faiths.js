// What the peoples believe: the old gods and what each is asked for, the feasts of the year, and how a
// ruler meets a new faith. Only facts and wording live here; what happens day by day is in sim.js
// (beliefDay, trustYear, feastsDay, faithDay).

// The old gods. Each looks after some troubles, and has a season when its own great feast is held.
// The order matters: worlds pick their gods from this list by number.
const OLD_GODS = {
  'the Sky Mother': { helps: ['drought', 'hunger'], season: 0, feast: 'the feast of first rain' },
  'the Old Bear': { helps: ['cold', 'hunger'], season: 3, feast: "the bear's feast" },
  'the Sun Father': { helps: ['cold', 'drought'], season: 1, feast: 'the feast of the high sun' },
  'the River Woman': { helps: ['drought', 'sickness'], season: 0, feast: 'the blessing of the waters' },
  'the Horned One': { helps: ['hunger', 'war'], season: 2, feast: "the hunters' feast" },
  'the Grey Wolf': { helps: ['war', 'cold'], season: 3, feast: 'the night of the wolf' },
  'the Moon Sisters': { helps: ['sickness', 'hunger'], season: 2, feast: 'the feast of the harvest moon' },
  'the Thunderer': { helps: ['war', 'drought'], season: 1, feast: 'the feast of storms' },
  'the Green Man': { helps: ['hunger', 'drought'], season: 0, feast: 'the green feast' },
  'the Deep Mother': { helps: ['hunger', 'sickness'], season: 2, feast: 'the feast of the first loaf' },
  'the Raven': { helps: ['war', 'sickness'], season: 3, feast: 'the feast of the dead' },
  'the Hearth Keeper': { helps: ['cold', 'sickness'], season: 3, feast: 'the feast of the hearths' },
};
const GODS = Object.keys(OLD_GODS);
const godInfo = (god) => OLD_GODS[god] || null; // a preached god has no entry: it is asked for everything

// Troubles a people brings before its god, and how the chronicle names them
const WOES = {
  hunger: { after: 'the hunger', for: 'a full store' },
  sickness: { after: 'the sickness', for: 'health' },
  war: { after: 'the slaughter', for: 'victory' },
  cold: { after: 'the killing winter', for: 'an early spring' },
  drought: { after: 'the drought', for: 'rain' },
};

// The year's reckoning of trust in a god (0 to 100, 55 is ordinary): a trouble that killed is held against
// the god, one that passed lightly is counted to its credit, and both weigh more in the god's own field.
// woes: { trouble: share of the people it killed this year }
const KILLED = 0.02, SPARED = 0.008;
function reckon(god, trust, woes) {
  const own = godInfo(god) ? godInfo(god).helps : [];
  let t = trust + (55 - trust) * 0.1, worst = null, low = 0;
  for (const [w, share] of Object.entries(woes)) {
    const k = own.includes(w) ? 1.6 : 1;
    const d = share >= KILLED ? -Math.min(30, 6 + share * 200) * k : share < SPARED ? 4 * k : 0;
    t += d;
    if (d < low) {
      low = d;
      worst = w;
    }
  }
  return { trust: Math.max(0, Math.min(100, t)), worst };
}
const trustWord = (t) => (t >= 75 ? 'trusted in everything' : t >= 45 ? 'trusted' : t >= 25 ? 'doubted' : 'blamed');

// The feasts of the year, by season. Harvest home fills the day; the others are held at dusk, when the
// day's work is done. A people keeps harvest home, midwinter, and its god's own great feast.
const FEASTS = ['the sowing feast', 'the midsummer feast', 'harvest home', 'the midwinter fires'];
function feastsOf(god) {
  const g = godInfo(god), own = g ? g.season : 3;
  return [0, 1, 2, 3].filter((k) => k === 2 || k === 3 || k === own).map((k) => ({ season: k, great: k === own, name: k === own ? (g ? g.feast : `the holy night of ${god}`) : FEASTS[k] }));
}
// how rich a feast is, 0 to 1, by the days of food each person has in store
const feastFat = (perHead) => Math.max(0, Math.min(1, (perHead - 2) / 6));

// A ruler and a new faith among the people: some let it be, some forbid it
const FORBIDS = { pious: 0.85, bold: 0.6, greedy: 0.6, cautious: 0.35, wise: 0.15, just: 0.1 };

module.exports = { GODS, godInfo, WOES, reckon, trustWord, feastsOf, feastFat, FORBIDS };
