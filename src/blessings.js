// What the spirit can give its people: the blessings bought with faith, the one lasting choice each
// of the small ones brings, and the words for what they have done so far. The simulation (sim.js)
// applies them; this file holds no world state.

// Permanent upgrades the spirit buys with faith. Each level costs more than the last.
const UPGRADES = [
  { id: 'devotion', name: 'Devotion', base: 15, max: 15, desc: (l) => `+${20 * l}% faith from believers`,
    gifts: [
      { id: 'trial', name: 'Prayers in hardship', desc: 'Up to twice the faith while your places go hungry, fall sick or are raided' },
      { id: 'thanks', name: 'Songs of thanks', desc: 'A third more faith from every place of yours that is fed, well and at peace' },
    ],
  },
  { id: 'fertile', name: 'Fertile land', base: 20, max: 10, desc: (l) => `Berry bushes on your land regrow ${30 * l}% faster`,
    gifts: [
      { id: 'winter', name: 'Winter berries', desc: 'Bushes on your land go on ripening slowly through the winter' },
      { id: 'herbs', name: 'Healing herbs', desc: 'Herbs grow among the bushes: wounds mend a third sooner and sickness kills a tenth fewer' },
    ],
  },
  { id: 'wanderers', name: 'Guiding smoke', base: 25, max: 8, desc: (l) => `Newcomers from other bands join you ${Math.round((Math.pow(1.4, l) - 1) * 100)}% more often`,
    gifts: [
      { id: 'kin', name: 'Open doors', desc: 'One in three of those who join brings a brother or sister with them' },
      { id: 'craft', name: 'Skilled strangers', desc: 'Those who join are practised in a trade, and twice as often teach what their own people know' },
    ],
  },
  { id: 'wisdom', name: 'Bright minds', base: 30, max: 10, desc: (l) => `Your people learn ${Math.round((Math.pow(1.2, l) - 1) * 100)}% faster`,
    gifts: [
      { id: 'elders', name: 'Keepers of lore', desc: 'People past forty learn and teach a third more, and nothing they knew is lost when they die' },
      { id: 'ears', name: 'Open ears', desc: 'Your people pick up what their neighbours know two and a half times as often' },
    ],
  },
  { id: 'hearths', name: 'Warm hearths', base: 35, max: 10, desc: (l) => `Your people have ${Math.round((Math.pow(1.15, l) - 1) * 100)}% more children`,
    gifts: [
      { id: 'cradles', name: 'Full cradles', desc: 'A sixth more children are conceived' },
      { id: 'infants', name: 'Sturdy infants', desc: 'A quarter fewer children die before they are five' },
    ],
  },
  { id: 'game', name: 'Plentiful game', base: 30, max: 8, desc: (l) => `${3 * l} more deer near your places; your hunts succeed ${5 * l}% more`,
    gifts: [
      { id: 'woods', name: 'Quiet woods', desc: 'Game near your places breeds twice as fast, and your people frighten less of it away' },
      { id: 'eye', name: 'Sure eye', desc: 'Hunts succeed more often, and half as many hunters are gored or killed' },
    ],
  },
  { id: 'caves', name: 'Cool caves', base: 30, max: 8, desc: (l) => `Your food spoils ${Math.round((1 - Math.pow(0.8, l)) * 100)}% slower`,
    gifts: [
      { id: 'deep', name: 'Deep stores', desc: 'Your places can keep half as much food again before it rots in the open' },
      { id: 'dry', name: 'Dry air', desc: 'Everything you have in store spoils a third slower' },
    ],
  },
  { id: 'health', name: 'Long lives', base: 40, max: 10, desc: (l) => `${Math.round((1 - Math.pow(0.85, l)) * 100)}% fewer deaths among your people`,
    gifts: [
      { id: 'mothers', name: 'Safe childbirth', desc: 'Seven in ten mothers who would have died in childbirth live' },
      { id: 'elders', name: 'Hale old age', desc: 'A third fewer people past fifty-five die each year, and age slows them ten years later' },
    ],
  },
  { id: 'backs', name: 'Strong backs', base: 45, max: 10, desc: (l) => `Your people work ${Math.round((1 / Math.pow(0.92, l) - 1) * 100)}% faster, walk ${5 * l}% faster`,
    gifts: [
      { id: 'feet', name: 'Swift feet', desc: 'Your people walk a quarter faster' },
      { id: 'hands', name: 'Clever hands', desc: 'Your people grow skilled at their trades twice as fast, and their tools last longer' },
    ],
  },
  { id: 'soil', name: 'Rich soil', base: 60, max: 10, desc: (l) => `Crops on your land grow ${25 * l}% faster (needs Farming)`,
    gifts: [
      { id: 'living', name: 'Living soil', desc: 'Your fields rest and recover twice as fast' },
      { id: 'heavy', name: 'Heavy ears', desc: 'Harvests are 15% bigger, but each takes a third more out of the soil' },
    ],
  },
  // Great blessings: dear, and only to be had once a people has reached the age where they matter.
  // They answer the troubles of a grown world (blight, plague, worn-out land, war), so faith keeps
  // a use long after the small blessings are all bought.
  { id: 'waters', name: 'Teeming waters', great: true, era: 1, base: 1200, max: 5, growth: 2.4, desc: (l) => `Fished-out waters in your land fill again ${30 * l}% faster` },
  { id: 'harvests', name: 'Bountiful years', great: true, era: 2, base: 1500, max: 5, growth: 2.4, desc: (l) => `Blight spares your fields ${15 * l}% of the time, and your harvests are a little better` },
  { id: 'rains', name: 'Gentle rains', great: true, era: 2, base: 2000, max: 5, growth: 2.4, desc: (l) => `Droughts pass your people by ${15 * l}% of the time, harsh winters ${10 * l}%` },
  { id: 'roots', name: 'Deep roots', great: true, era: 2, base: 2500, max: 5, growth: 2.4, desc: (l) => `Your soil washes away ${Math.round((1 - Math.pow(0.8, l)) * 100)}% slower` },
  { id: 'mercy', name: 'Mercy on the sick', great: true, era: 3, base: 3000, max: 5, growth: 2.4, desc: (l) => `${Math.round((1 - Math.pow(0.85, l)) * 100)}% fewer of your people die of plague and fever` },
  { id: 'ways', name: 'Safe roads', great: true, era: 3, base: 3000, max: 5, growth: 2.4, desc: (l) => `${Math.round((1 - Math.pow(0.85, l)) * 100)}% less of your grain is lost on the road` },
  { id: 'peace', name: 'Peacemaker', great: true, era: 3, base: 4000, max: 5, growth: 2.4, desc: (l) => `Bad blood between your people and others builds ${15 * l}% slower` },
];
const UPGRADE_GROWTH = 2.1;

// Once a small blessing has been given this many times the spirit chooses, once and for good, which of
// two ways it grows. The choice costs no faith; the other way is closed for the rest of that world.
const GIFT_AT = 4;

// ---- what a blessing has done ----
// Each blessing keeps count of what happened only because of it (s.blessed): the same roll of the dice
// is read twice, with and without the blessing, and the difference is counted. Counting never rolls.
const num = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('en-US');
const many = (n, one, more) => `${num(n)} ${Math.round(n) === 1 ? one : more}`;
const TALLY = {
  devotion: (n) => `${many(n, 'faith', 'faith')} more than they would have given`,
  fertile: (n) => `${many(n, 'more basket', 'more baskets')} of berries ripened`,
  wanderers: (n) => `${many(n, 'person', 'people')} joined who would have passed by`,
  wisdom: (n, t) => `${Math.round((100 * n) / Math.max(1, t.learned || n))}% of all they learned since`,
  hearths: (n) => `${many(n, 'child', 'children')} conceived who would not have been`,
  game: (n) => `${many(n, 'kill', 'kills')} that would have got away`,
  caves: (n) => `${many(n, 'basket', 'baskets')} of food kept from rotting`,
  health: (n) => `death passed someone by ${n === 1 ? 'once' : `${num(n)} times`}`,
  backs: (n) => `${many(n, 'day', 'days')} of work saved`,
  soil: (n) => `growth enough for ${many(n, 'more field', 'more fields')} of grain`,
  waters: (n) => `${many(n, 'more fish', 'more fish')} in your waters`,
  harvests: (n) => `${many(n, 'more basket', 'more baskets')} of grain brought in`,
  rains: (n) => `${many(n, 'drought or hard winter', 'droughts and hard winters')} passed your people by`,
  roots: (n) => `the soil of ${many(n, 'field', 'fields')} kept from washing away`,
  mercy: (n) => `${many(n, 'sick person', 'sick people')} lived who would have died`,
  ways: (n) => `${many(n, 'basket', 'baskets')} of grain not lost on the road`,
  peace: (n) => `bad blood enough for ${many(n, 'raid', 'raids')} soothed away`,
};
// the line for one blessing, or null while there is nothing to tell
function tallyWord(id, t) {
  const n = (t && t[id]) || 0;
  return n >= 0.1 && TALLY[id] ? TALLY[id](n, t) : null;
}
// what the blessings did between two counts, for the summary after a time away: the ones that touched lives
function tallySince(before, now) {
  const out = [];
  for (const id of ['health', 'mercy', 'hearths', 'wanderers', 'rains', 'caves']) {
    const n = ((now && now[id]) || 0) - ((before && before[id]) || 0);
    if (n >= 1) out.push(TALLY[id](n, now));
  }
  return out.slice(0, 4);
}

module.exports = { UPGRADES, UPGRADE_GROWTH, GIFT_AT, tallyWord, tallySince };
