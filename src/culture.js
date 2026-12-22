// Songs, art and monuments: how each people makes and remembers things of its own.
//
// The past. What happens to a people (a battle won or lost, a plague, a hungry winter, the day it
// settled) is noted in c.past as it happens (recall, grief). Nothing here is made up: a song or a
// monument is always about something on that list.
//
// Songs. Now and then someone makes a song about one of those things. Before writing a song lives only
// in the singing: it grows in the telling (the dead become more, the enemy fouler, a wonder is added),
// and a people can keep only so many, so old ones are forgotten. A song that has been written down
// changes no more. Daughter peoples carry the songs of the old home with them, and neighbours who trade
// pick up each other's, so the same song can be sung in two lands in two different ways, or outlive the
// people it was made by. What really happened is kept beside every song.
//
// Art. Each people has an emblem (from the god it keeps), a band pattern and its own colours. A daughter
// people keeps the emblem and changes something, so kinship shows. Wandering bands paint the rocks.
//
// Monuments. A cairn, a carved post, a picture stone, a statue, a column, for one thing that happened.
// They outlast those who raised them: wood rots, conquerors throw down the stones that boast of beating
// them, and when nobody is left who knows what a stone was for, people make up a story about it.
//
// All dice here are hashes, so nothing but the building of monuments changes how a world runs.
module.exports = (K) => {
  const { DAY, YEAR, hash, log, histMark, livingClans, isMine, byId, clanOfSt, seatOf, ageYears, folkOf, folkOfClan, fullName, lifeAdd, civicSite, clearPlot, nearestTile, slopeOf, dryLand, canHunt } = K;

  // ---------- emblems, patterns, colours ----------
  const MOTIF = {
    sky: 'a spread-winged bird', bear: 'the bear', sun: 'the sun', river: 'the running wave', horned: 'the horned head', wolf: 'the wolf', moon: 'the three moons',
    thunder: 'the thunder-axe', leaf: 'the leaf', spiral: 'the great spiral', raven: 'the raven', flame: 'the hearth flame', hand: 'the open hand', fish: 'the fish', eye: 'the watching eye', stag: 'the stag',
  };
  const GOD_MOTIF = {
    'the Sky Mother': 'sky', 'the Old Bear': 'bear', 'the Sun Father': 'sun', 'the River Woman': 'river', 'the Horned One': 'horned', 'the Grey Wolf': 'wolf', 'the Moon Sisters': 'moon',
    'the Thunderer': 'thunder', 'the Green Man': 'leaf', 'the Deep Mother': 'spiral', 'the Raven': 'raven', 'the Hearth Keeper': 'flame',
  };
  const BANDS = { chevron: 'chevrons', wave: 'waves', meander: 'a square meander', lattice: 'a crossed lattice', dots: 'rows of dots', spirals: 'linked spirals', comb: 'comb strokes', knots: 'knotwork', steps: 'steps', triangles: 'hanging triangles' };
  const EARTH = [['red ochre', '#b0482c'], ['yellow ochre', '#cf9a3c'], ['charcoal', '#2e2723'], ['white chalk', '#e8dfcb'], ['burnt umber', '#6f4527']];
  const DYES = [['madder red', '#a12f38'], ['woad blue', '#34609a'], ['weld yellow', '#d9c142'], ['walnut brown', '#7a5030'], ['moss green', '#557d3e'], ['whelk purple', '#74407f'], ['lichen orange', '#cf7330']];
  const at = (list, u) => list[Math.floor(u * list.length)];

  function artOf(s, c) {
    if (c.art) return c.art;
    const from = c.parent && s.clans[c.parent - 1];
    if (from) {
      // the old emblem, with something changed, so both sides can still see whose children they are
      const a = { ...artOf(s, from), from: from.name, notes: [] };
      if (hash(c.id, 21, s.seed) < 0.5) {
        const other = Object.keys(BANDS).filter((b) => b !== a.band);
        a.band = at(other, hash(c.id, 22, s.seed));
        a.kept = 'emblem and colours';
      } else {
        const e = EARTH.map((_, i) => i).filter((i) => i !== a.e1 && i !== a.e2);
        a.e1 = at(e, hash(c.id, 23, s.seed));
        a.dye = Math.floor(hash(c.id, 24, s.seed) * DYES.length);
        a.kept = 'emblem and pattern';
      }
      return (c.art = a);
    }
    const living = livingClans(s).filter((o) => o !== c && o.art);
    let m = GOD_MOTIF[c.god];
    if (!m || living.some((o) => o.art.m === m)) {
      const free = Object.keys(MOTIF).filter((k) => !living.some((o) => o.art.m === k));
      if (free.length) m = at(free, hash(c.id, 25, s.seed));
      else m = m || at(Object.keys(MOTIF), hash(c.id, 25, s.seed));
    }
    const freeB = Object.keys(BANDS).filter((k) => !living.some((o) => o.art.band === k));
    const e1 = Math.floor(hash(c.id, 27, s.seed) * EARTH.length);
    c.art = {
      m, band: at(freeB.length ? freeB : Object.keys(BANDS), hash(c.id, 26, s.seed)), e1, e2: (e1 + 1 + Math.floor(hash(c.id, 28, s.seed) * (EARTH.length - 1))) % EARTH.length,
      dye: Math.floor(hash(c.id, 29, s.seed) * DYES.length), form: Math.floor(hash(c.id, 30, s.seed) * 5), from: null, notes: [],
    };
    return c.art;
  }
  // the colours a people can make now: earths from the start, a dye once it weaves, metal once it has copper
  const colsOf = (c, a) => [EARTH[a.e1], EARTH[a.e2]].concat(c.techs.weaving ? [DYES[a.dye]] : []).concat(c.techs.copper ? [['gold', '#d9ab42']] : []);
  const artView = (s, c) => {
    const a = artOf(s, c);
    return { m: a.m, b: a.band, col: colsOf(c, a).map((q) => q[1]) };
  };

  // ---------- what happened ----------
  // w: how much it matters, sad: a lament, not a boast
  const KIND = {
    walk: { w: 3 }, home: { w: 3 }, parted: { w: 3 }, won: { w: 4 }, held: { w: 4 }, took: { w: 4 }, free: { w: 5 },
    lost: { w: 4, sad: 1 }, fell: { w: 5, sad: 1 }, plague: { w: 4, sad: 1 }, hunger: { w: 4, sad: 1 }, fire: { w: 3, sad: 1 }, quake: { w: 3, sad: 1 }, flood: { w: 3, sad: 1 }, broken: { w: 5, sad: 1 },
    hero: { w: 5 }, ruler: { w: 2 },
  };
  const PAST_MAX = 14;
  function recall(s, c, k, d = {}) {
    if (!c || !KIND[k]) return;
    if ((k === 'won' || k === 'lost') && d.n < 3) return; // a scuffle, not a battle
    const L = (c.past = c.past || []);
    if (L.some((e) => e.k === k && e.at === (d.at || null) && s.tick - e.t < YEAR * 3)) return; // the same thing twice over
    // a battle that ended with the town taken is one memory, not two
    const twin = { won: 'took', lost: 'fell' }[k], same = twin && L.find((e) => e.k === twin && e.at === d.at && s.tick - e.t < YEAR);
    if (same) {
      same.n = same.n || d.n || 0;
      same.who = same.who || d.who || null;
      return;
    }
    L.push({ k, t: s.tick, at: d.at || null, foe: d.foe ? d.foe.name : null, fid: d.foe ? d.foe.id : 0, n: d.n || 0, who: d.who || null, what: d.what || null, ep: d.ep || null });
    if (L.length > PAST_MAX) {
      // the least of the old things slips out of mind
      let low = 0;
      for (let i = 1; i < L.length - 1; i++) if (KIND[L[i].k].w - (s.tick - L[i].t) / (YEAR * 25) < KIND[L[low].k].w - (s.tick - L[low].t) / (YEAR * 25)) low = i;
      L.splice(low, 1);
    }
  }
  // a death by hunger or sickness: many in a year is something a people does not forget
  function grief(s, c, p, cause, sick) {
    const k = cause === 'hunger' || /famine/.test(cause) ? 'hunger' : sick ? 'plague' : null;
    if (!k) return;
    const st = s.settlements[p.settle - 1], g = (c.grief = c.grief || {});
    const e = (g[k] = g[k] || { n: 0, at: {}, what: {} });
    e.n++;
    if (st) e.at[st.name] = (e.at[st.name] || 0) + 1;
    if (sick) e.what[cause] = (e.what[cause] || 0) + 1;
  }
  const most = (o) => Object.keys(o).sort((a, b) => o[b] - o[a] || (a < b ? -1 : 1))[0] || null;
  function griefYear(s, c, pop) {
    for (const [k, e] of Object.entries(c.grief || {})) if (e.n >= Math.max(4, pop * 0.07)) recall(s, c, k, { at: most(e.at), n: e.n, what: k === 'plague' ? most(e.what) : null });
    c.grief = null;
  }

  // ---------- numbers and words ----------
  const ONES = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const words = (n) => (n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '') : n < 1000 ? `${ONES[Math.floor(n / 100)]} hundred` : 'a thousand');
  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  const the = (n) => (n ? `the ${n}` : 'strangers');
  // the dead as the song counts them, after it has been retold v times
  const sung = (n, v) => (v <= 0 ? words(Math.max(1, n)) : v === 1 ? words(Math.max(10, Math.ceil((n * 3) / 10) * 10)) : v === 2 ? words(Math.max(100, Math.ceil((n * 10) / 100) * 100)) : 'more than the stars');

  const TITLE = {
    walk: (e) => ['The Long Walk', 'Before the First Hearth', 'The Walking Song', 'Fire in a Horn', 'The Road with No End', 'Born on the Way', 'The Song of the Seven Camps', 'Where the Mothers Walked'], home: (e) => [`The First Hearth of ${e.at}`, `Here We Stopped`, `The Founding of ${e.at}`],
    parted: (e) => ['The Song of the Two Roads', `Farewell to ${the(e.foe)}`, 'Brothers No More', 'The Halved Pot', 'Two Fires', 'Thorn on the Road', 'The Other Side of the Hill'], won: (e) => [`The Song of ${e.at}`, `The Day at ${e.at}`, `The Rout of ${the(e.foe)}`],
    held: (e) => [`The Gate of ${e.at}`, `The Song of the Held Wall`, `They Came to ${e.at}`], took: (e) => [`The Taking of ${e.at}`, `The Horns of ${e.at}`], free: (e) => ['The Song of the Broken Yoke', 'No More Tribute', `Never Again ${the(e.foe)}`],
    lost: (e) => [`The Lament for ${e.at}`, `The Widows of ${e.at}`, `The Men Who Went to ${e.at}`], fell: (e) => [`The Fall of ${e.at}`, `O ${e.at}`, `The Smoke over ${e.at}`],
    plague: (e) => ['The Empty Beds', `The Grey Year at ${e.at}`, 'The Song of the Closed Doors', `Who Will Milk the Cows?`, `The Chalk on the Doors of ${e.at}`], hunger: (e) => ['The Hungry Winter', 'The Song of the Empty Pot', 'The Lean Year', `Black Barley at ${e.at}`, 'Bark Bread'],
    fire: (e) => [`The Burning of ${e.at}`, `The Red Night`], quake: (e) => ['The Day the Ground Walked', `When ${e.at} Shook`], flood: (e) => [`The Water at ${e.at}`, 'The River Came In', 'The Cradle in the Tree', `The Drowned Fields of ${e.at}`],
    broken: (e) => ['The Song of the Broken Realm', 'When We Were One'], hero: (e) => [`The Song of ${e.who}`, `${e.who} ${e.ep || ''}`.trim(), `The Lament for ${e.who}`], ruler: (e) => [`In the Days of ${e.who}`],
  };
  // three lines as it was first sung, and three as it is sung once it has grown
  const LINES = {
    walk: (e, n) => [['We had no roof but the branches, no field but the wood.', 'We carried the fire from camp to camp in a horn.', 'The children were born on the road.'],
      ['We walked so long that the mountains wore down behind us.', 'We carried the fire from the edge of the world.', 'The first mother was as tall as a pine.']],
    home: (e, n) => [[`At ${e.at} we set down the baskets.`, 'We struck the fire, and nobody put it out.', 'Here is the ground, we said. Here is the water.'],
      ['A white hind walked before us and would not be caught.', `At ${e.at} she lay down, and we built where she lay.`, 'The fire that was lit that night has never gone out.']],
    parted: (e, n) => [[`We ate from one pot with ${the(e.foe)}.`, 'Then the words were said, and could not be unsaid.', 'They took their road, and we took ours.'],
      [`Two brothers there were, and one was ${the(e.foe)}.`, 'They split their father\'s house down the middle with an axe.', 'The road between them has grown over with thorn.']],
    won: (e, n) => [[`${cap(the(e.foe))} came down to ${e.at}.`, e.who ? `${e.who} stood in front, and we stood behind.` : 'We stood shoulder to shoulder and did not give.', `${cap(sung(n, 0))} lay in the grass when it was done.`],
      [`${cap(the(e.foe))} covered the hills like locusts.`, e.who ? `${e.who} broke them alone, before the sun was high.` : 'We were a handful, and they ran from us like hares.', `${cap(sung(n, e.v))} fell at ${e.at}, and the stream ran red.`]],
    took: (e, n) => [[`We went out against ${e.at} in the campaign season.`, e.who ? `${e.who} led us to the gate.` : 'We came up to the gate at first light.', `We went in, and ${e.at} was ours.`],
      [`The walls of ${e.at} reached up to the clouds.`, e.who ? `${e.who} blew one blast on the horn, and they fell.` : 'We blew one blast on the horn, and they fell.', `We drank from the cups of ${the(e.foe)}.`]],
    held: (e, n) => [[`They sat down before ${e.at}, and we shut the gate.`, 'We ate the seed corn, and then the dogs.', `${cap(the(e.foe))} went home, and we opened it again.`],
      [`${cap(the(e.foe))} drank the river dry before ${e.at}.`, 'One old woman held the gate with a spindle.', 'They fled in the night from the sound of our singing.']],
    free: (e, n) => [[`Every autumn we carried our grain to ${the(e.foe)}.`, 'One autumn we did not.', 'Let them come and ask for it.'],
      [`${cap(the(e.foe))} took the grain, and the lambs, and then the children.`, e.who ? `${e.who} broke the yoke across one knee.` : 'We broke the yoke and burned it for firewood.', 'It burned for seven days.']],
    lost: (e, n) => [[`They went up to ${e.at} in the morning.`, n > 1 ? `${cap(sung(n, 0))} did not come down.` : 'Not all of them came down.', 'Their bowls are still on the shelf.'],
      [`They would have won at ${e.at}, but one man sold the path.`, `${cap(sung(n, e.v))} lay down there together and sleep yet.`, 'On a still night you can hear them ask for water.']],
    fell: (e, n) => [[`${e.at} was ours, and our mothers\' before us.`, `Now ${the(e.foe)} sleep in the beds.`, 'We do not say its name to the children until they are grown.'],
      [`${e.at} had a hundred wells, and every one was sweet.`, `A traitor opened the gate to ${the(e.foe)}.`, `The swallows still go back to ${e.at}. One day so shall we.`]],
    plague: (e, n) => [[`First a cough at ${e.at}, and then ${e.what || 'the sickness'} in every house.`, `${cap(sung(n, 0))} we carried out.`, 'We chalked the doors, and nobody knocked.'],
      [`A grey woman came to ${e.at} with a broom in her hand.`, 'Where she swept, not one was left in the house.', `${cap(sung(n, e.v))} went with her, and she never looked round.`]],
    hunger: (e, n) => [['The barley stood black in the field.', 'We boiled the harness, and then the bark.', `${cap(sung(n, 0))} did not see the spring.`],
      ['Three years the snow lay, and the sun forgot the way.', 'A mother cooked stones, and told her children it was supper.', `${cap(sung(n, e.v))} lay down hungry and turned into birds.`]],
    fire: (e, n) => [[`Somebody left a hearth uncovered at ${e.at}.`, 'The wind did the rest.', `${n > 1 ? cap(sung(n, 0)) + ' roofs' : 'The roofs'} were gone by the morning.`],
      ['A red fox ran along the thatch with its tail alight.', `From end to end of ${e.at} it ran, laughing.`, 'You can see its tracks in the ash to this day.']],
    quake: (e, n) => [[`The pots began to talk on the shelf at ${e.at}.`, 'Then the walls came down.', 'We slept in the fields and did not trust the ground.'],
      ['The bull that carries the world shifted it to his other horn.', `${e.at} fell in the time it takes to say it.`, 'Walk softly. He is only sleeping.']],
    flood: (e, n) => [[`It rained on the bare hills above ${e.at}.`, 'The river came in at the door without knocking.', 'We found the cradle in a tree.'],
      ['The water stood higher than the hills.', `One roof of ${e.at} floated, with a cat and a child on it.`, 'All of us now living come from that child.']],
    broken: (e, n) => [['There was one hearth, and one law, and one road.', 'Each town shut its own gate.', 'Now we need a gift in the hand to visit our cousins.'],
      ['The old king had a cup that was never empty.', 'His sons fought for it, and it broke, and the realm with it.', 'Whoever finds the pieces will rule it all again.']],
    hero: (e, n) => [[`${e.who} is in the ground${e.at ? ` by ${e.at}` : ''}.`, `We called ${e.what === 'f' ? 'her' : 'him'} ${e.ep || 'the best of us'}, and it was so.`, 'Who will stand in that place now?'],
      [`${e.who} wrestled the winter and threw it.`, 'No blade would bite on that skin.', `${e.who} is not dead, but sleeps under the hill, and will wake.`]],
    ruler: (e, n) => [[`In the days of ${e.who} the doors stood open.`, 'The dues were light and the granary was full.', 'We did not know that we were lucky.'],
      [`In the days of ${e.who} the corn grew without sowing.`, 'A child could carry gold from one sea to the other.', 'It will not come again.']],
  };
  const EMBLEM = { sky: 'the Sky', bear: 'the Bear', sun: 'the Sun', river: 'the River', horned: 'the Horned One', wolf: 'the Wolf', moon: 'the Moon', thunder: 'the Thunder', leaf: 'the Leaf', spiral: 'the Deep', raven: 'the Raven', flame: 'the Hearth', hand: 'the Open Hand', fish: 'the Fish', eye: 'the Eye', stag: 'the Stag' };
  // each people sings in its own form, and closes or opens its songs in its own way
  const FORMS = [
    { name: 'a call and an answer', wrap: (L, em) => [`Whose children are you? The children of ${em}.`, ...L] },
    { name: 'with a refrain after every line', wrap: (L, em) => L.flatMap((l, i) => (i < 2 ? [l, i ? `${cap(em)} saw it.` : `${cap(em)} saw.`] : [l])) },
    { name: 'sung low, like a lullaby', wrap: (L, em) => [...L, `Hush now. ${cap(em)} is watching the door.`] },
    { name: 'shouted, with the feet stamping', wrap: (L, em, c) => [...L, `Who are we? The ${c}! Say it again!`] },
    { name: 'as a riddle, with the answer last', wrap: (L, em) => ['What did we see, that we cannot forget?', ...L, `Ask ${em}, if you do not believe me.`] },
  ];
  function verse(s, c, g) {
    const a = artOf(s, c);
    const L = LINES[g.k]({ ...g }, g.n);
    return FORMS[a.form].wrap(L[g.v >= 1 ? 1 : 0], EMBLEM[a.m], c.name);
  }
  const PEOPLE = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  // what really happened, whatever the song says
  const truth = (g) => ({
    walk: () => 'They wandered with their camp for years before they settled.', home: () => `The band stopped wandering and settled at ${g.at}${g.n ? `, ${g.n} of them` : ''}.`, parted: () => `They were one people with ${the(g.foe)} until they went their own way.`,
    won: () => `They beat ${the(g.foe)} at ${g.at}. ${PEOPLE(g.n)} died there.`, held: () => `${cap(the(g.foe))} besieged ${g.at} and went home without it.`, took: () => `They took ${g.at} from ${the(g.foe)}.`, free: () => `They threw off the rule of ${the(g.foe)}.`,
    lost: () => `They were beaten by ${the(g.foe)} at ${g.at}. ${PEOPLE(g.n)} died there.`, fell: () => `${g.at} was taken by ${the(g.foe)}.`, plague: () => `${PEOPLE(g.n)} died of ${g.what || 'sickness'} in one year, most of them at ${g.at}.`, hunger: () => `${PEOPLE(g.n)} starved in one year, most of them at ${g.at}.`,
    fire: () => `${g.n} buildings burned at ${g.at}.`, quake: () => `The earth shook at ${g.at}.`, flood: () => `The river flooded ${g.at}.`, broken: () => 'Their realm fell apart and its towns went their own way.',
    hero: () => `${g.who} ${g.ep || ''} died${g.at ? ` at ${g.at}` : ''}.`.replace('  ', ' '), ruler: () => `${g.who} ruled them for ${g.n} years.`,
  }[g.k]());

  // ---------- songs ----------
  const playedOn = (c) => (c.techs.monasteries ? at(['the organ', 'the harp and the fiddle', 'the fiddle'], hash(c.id, 41, 7)) : c.techs.bronze ? at(['the lyre', 'the harp', 'the double pipe', 'the long horn'], hash(c.id, 42, 7)) : c.techs.weaving ? at(['reed pipes', 'the pan pipe', 'the clay drum'], hash(c.id, 43, 7)) : c.techs.hides ? at(['the skin drum', 'the bone flute'], hash(c.id, 44, 7)) : 'clapped hands');
  const songCap = (c, pop) => 3 + Math.min(5, Math.floor(Math.sqrt(pop) / 3)) + (c.techs.writing ? 4 : 0); // what a people of this size keeps alive
  const worth = (s, g) => KIND[g.k].w + (g.written ? 4 : 0) + (g.k === 'walk' || g.k === 'home' ? 1.5 : 0) + (g.by === 'learned' ? -1.5 : 0) - (s.tick - g.t) / (YEAR * 45);
  function makeSong(s, c, people, e) {
    // someone with a voice and a long memory: best of all, someone who was there
    let who = null, best = -1;
    for (const p of people) {
      const a = ageYears(s, p);
      if (a < 18 || p.unfree) continue;
      const q = hash(p.id, 51, s.seed) + Math.min(0.4, a / 150) + (p.born < e.t - YEAR * 8 ? 0.3 : 0) + (p.job === 'priest' ? 0.2 : 0) + (p.songs ? 0.4 : 0);
      if (q > best) {
        best = q;
        who = p;
      }
    }
    if (!who) return null;
    const names = TITLE[e.k](e), used = new Set(s.clans.flatMap((o) => (o.songs || []).map((g) => g.title)));
    const start = Math.floor(hash(e.t, c.id, 52) * names.length);
    let title = names[start];
    for (let i = 0; i < names.length && used.has(title); i++) title = names[(start + i) % names.length];
    if (used.has(title)) title = `${title}, of the ${c.name}`;
    s.songSeq = (s.songSeq || 0) + 1;
    const g = { id: s.songSeq, k: e.k, t: e.t, at: e.at, foe: e.foe, fid: e.fid, n: e.n, who: e.who, what: e.what, ep: e.ep, title, maker: fullName(s, who), made: s.tick, of: c.id, ofName: c.name, v: 0, told: s.tick, by: 'made', written: 0 };
    (c.songs = c.songs || []).push(g);
    who.songs = (who.songs || 0) + 1;
    lifeAdd(s, who, 'song', `Made the song "${title}".`);
    if (isMine(c)) log(s, `${who.name} of the ${c.name} made a new song, "${title}". ${{ 1: 'The old people wept to hear it.', 0: 'The children already know it by heart.' }[KIND[e.k].sad ? 1 : 0]}`, 'legend');
    return g;
  }
  function songsYear(s, c, people, pop, living) {
    if (!c.techs.storytelling) return;
    const songs = (c.songs = c.songs || []), Y = Math.floor(s.tick / YEAR), mine = isMine(c);
    // the first song of all is about where they came from
    if (!songs.length && !c.sang) {
      c.sang = 1;
      const born = c.parent ? null : { k: 'walk', t: c.founded || 0, at: null, foe: null, fid: 0, n: 0, who: null, what: null, ep: null };
      if (born) return void makeSong(s, c, people, born);
    }
    if (hash(c.id, Y, 61) < 0.4 && !(c.sungAt > s.tick - YEAR * 5)) {
      const e = (c.past || []).filter((q) => !q.sung && s.tick - q.t < YEAR * 15 && !songs.some((g) => g.k === q.k && g.by !== 'learned' && (KIND[q.k].w < 4 || s.tick - g.made < YEAR * 25))).sort((a, b) => KIND[b.k].w - KIND[a.k].w || b.t - a.t)[0];
      if (e && makeSong(s, c, people, e)) {
        e.sung = 1;
        c.sungAt = s.tick;
      }
    }
    // writing them down, the best loved first
    if (c.techs.writing && (c.readShare || 0) > 0.02 && hash(c.id, Y, 62) < 0.25) {
      const g = songs.filter((q) => !q.written).sort((a, b) => worth(s, b) - worth(s, a))[0];
      if (g) {
        g.written = s.tick;
        if (mine) log(s, `The scribes of the ${c.name} have written down "${g.title}". It will be sung this way from now on.`, 'legend');
      }
    }
    // retelling: about once in a generation and a half, a song grows
    for (const g of songs) if (!g.written && g.v < 3 && s.tick - g.told > YEAR * 30 && hash(g.id, Y, 63 + c.id) < 0.08) {
      g.v++;
      g.told = s.tick;
      if (mine && g.v === 1) log(s, `Nobody who saw it is left, and "${g.title}" has grown in the telling. ${LINES[g.k]({ ...g }, g.n)[1][0]}`, 'legend');
    }
    // learned from a neighbour they trade with
    if (pop >= 15 && c.econ && c.econ.partners && c.econ.partners.length && hash(c.id, Y, 64) < 0.05) {
      const from = living.find((o) => o !== c && o.name === at(c.econ.partners, hash(c.id, Y, 65)));
      const g = from && (from.songs || []).filter((q) => !songs.some((h) => h.id === q.id) && q.fid !== c.id && q.k !== 'walk').sort((a, b) => worth(s, b) - worth(s, a))[0];
      if (g) {
        songs.push({ ...g, by: 'learned', from: from.name, got: s.tick, written: 0, told: s.tick });
        if (mine) log(s, `The traders came home from the ${from.name} singing "${g.title}". Now the ${c.name} sing it too.`, 'legend');
      }
    }
    // too many to keep: the one that means least is not sung again
    while (songs.length > songCap(c, pop)) {
      const g = songs.reduce((a, b) => (worth(s, b) < worth(s, a) ? b : a));
      songs.splice(songs.indexOf(g), 1);
      if (g.by === 'learned') continue; // it was never theirs to lose
      c.lost = (c.lost || 0) + 1;
      const heard = living.find((o) => o !== c && (o.songs || []).some((q) => q.id === g.id));
      (c.lostSongs = c.lostSongs || []).push([g.title, s.tick, heard ? heard.name : null]);
      if (c.lostSongs.length > 6) c.lostSongs.shift();
      if (mine) log(s, `The last of the ${c.name} who knew "${g.title}" has died. ${heard ? `Only the ${heard.name} sing it now.` : 'Nobody will sing it again.'}`, 'legend');
    }
  }
  // a people that is gone: its songs last as long as a few who grew up with them, or a neighbour who took one up
  function silent(s, c, living) {
    if (!c.songs || !c.songs.length) return;
    let n = 0;
    for (const p of s.people) if (p.folk === folkOfClan(c) && ++n >= 5) return;
    const kept = c.songs.filter((g) => living.some((o) => (o.songs || []).some((q) => q.id === g.id)));
    if (s.tick > YEAR * 5 && c.songs.some((g) => g.by === 'made')) {
      const own = c.songs.filter((g) => g.of === c.id);
      if (own.length >= 2) log(s, `With the last of the ${c.name} their songs are gone${kept.length ? `, all but "${kept[0].title}", which others still sing` : `: nobody alive knows "${own[0].title}"`}.`, 'legend');
    }
    c.songsWere = c.songs.length;
    c.songs = [];
  }

  // ---------- monuments ----------
  const RAISE = { cairn: { need: 1 }, post: { need: 4 }, stone: { need: 2, days: 2 }, statue: { need: 2, days: 6 }, column: { need: 4, days: 10 } };
  const MK_NAME = { cairn: 'a cairn', post: 'a carved post', stone: 'a carved stone', statue: 'a statue', column: 'a column' };
  const MON = { home: 1, won: 3, held: 3, took: 2, free: 4, lost: 2, fell: 0, plague: 2, broken: 0, parted: 0, hero: 0, hunger: 1, fire: 0, quake: 0, flood: 0, walk: 0, ruler: 0 }; // heroes already have their stones
  const ABOUT = {
    home: (e) => `the founding of ${e.at}`, won: (e) => `the victory over ${the(e.foe)} at ${e.at}`, held: (e) => `the siege of ${e.at}, which ${the(e.foe)} gave up`, took: (e) => `the taking of ${e.at} from ${the(e.foe)}`,
    free: (e) => `the end of the rule of ${the(e.foe)}`, lost: (e) => `the dead of ${e.at}`, plague: (e) => `the ${e.n} who died of ${e.what || 'the sickness'}`, hunger: (e) => `the ${e.n} who starved in the hungry year`, ruler: (e) => `${e.who}, by ${e.who}'s own order`,
  };
  function monumentsYear(s, c, pop, places) {
    if (!c.techs.digging || c.raisedAt > s.tick - YEAR * 16) return;
    if (hash(c.id, Math.floor(s.tick / YEAR), 71) > 0.35) return;
    // a founding is marked where it happened, a generation later, and only a great dying gets a stone
    const fits = (q) => (q.k === 'home' ? s.tick - q.t > YEAR * 25 && places.some((t) => t.name === q.at) : q.k === 'plague' || q.k === 'hunger' ? q.n >= Math.max(8, pop * 0.1) : true);
    let e = (c.past || []).filter((q) => !q.stone && MON[q.k] > 0 && s.tick - q.t < YEAR * (q.k === 'home' ? 70 : 25) && fits(q)).sort((a, b) => MON[b.k] - MON[a.k] || b.t - a.t)[0];
    const r = c.ruler && byId(s, c.ruler), carve = c.techs.masonry && (c.techs.bronze || c.techs.iron), reign = r ? (s.tick - (c.rulerSince || s.tick)) / YEAR : 0;
    // a proud ruler does not wait to be remembered
    if (r && carve && pop >= 60 && reign >= 8 && (c.rulerTrait === 'bold' || c.rulerTrait === 'greedy') && c.statueOf !== r.id && (!e || MON[e.k] < 3)) e = { k: 'ruler', t: s.tick, at: null, foe: null, fid: 0, n: Math.round(reign), who: r.name };
    if (!e) return;
    const count = (t) => s.buildings.filter((b) => b.type === 'memorial' && b.settle === t.id).length;
    const fit = places.filter((t) => t.pop >= 14 && !t.nomad && !t.steppe && !t.outbreak && !t.homeless && !t.hungry && t.food >= t.pop * 5 && count(t) < (t.pop >= 60 ? 4 : 2));
    const st = fit.find((t) => t.name === e.at) || (e.k === 'home' ? null : fit.find((t) => t === seatOf(s, c)) || fit.sort((a, b) => b.pop - a.pop)[0]);
    if (!st) return;
    // carving in stone wants masons; a place with none piles up a cairn or carves a post
    const masons = s.people.some((p) => p.settle === st.id && p.job === 'builder');
    if (!masons && e.k === 'ruler') return;
    const mk = !masons ? (c.techs.woodworking && hash(c.id, 72, s.seed) < 0.55 ? 'post' : 'cairn') : e.k === 'ruler' || (carve && e.who && st.pop >= 40) ? 'statue' : c.techs.masonry && c.techs.mathematics && st.pop >= 60 && MON[e.k] >= 3 ? 'column' : c.techs.masonry || c.techs.copper ? 'stone' : c.techs.woodworking && hash(c.id, 72, s.seed) < 0.55 ? 'post' : 'cairn';
    const spot = civicSite(s, st, mk === 'statue' || mk === 'column' ? 'memorial' : 'mound');
    if (!spot) return;
    c.raisedAt = s.tick;
    e.stone = 1;
    if (e.k === 'ruler') c.statueOf = r.id;
    const R = RAISE[mk], a = artView(s, c);
    const b = { id: s.nextId++, type: 'memorial', mk, style: 'stone', settle: st.id, x: spot.x, y: spot.y, wood: 0, need: R.need, work: 0, built: false, owner: null, art: a, mem: { k: e.k, t: e.t, at: e.at, foe: e.foe, fid: e.fid, n: e.n, who: e.who, what: e.what, clan: c.id, folk: folkOfClan(c), cname: c.name, script: c.techs.writing ? 1 : 0 } };
    if (R.days) b.slow = R.days;
    s.buildings.push(b);
    clearPlot(s, b);
  }
  // finished: called by the builders
  function raised(s, st, b) {
    b.raised = s.tick;
    const c = s.clans[b.mem.clan - 1] || clanOfSt(s, st), ab = ABOUT[b.mem.k](b.mem);
    if (isMine(c) || b.mk === 'statue' || b.mk === 'column') log(s, `The people of ${st.name} raised ${MK_NAME[b.mk]} for ${ab}${b.mk === 'post' ? ', carved from root to tip and painted' : b.mk === 'stone' && b.mem.script ? ', with the story cut into it in letters' : ''}.`, 'build');
    if (isMine(c)) histMark(s, 'build', `${cap(MK_NAME[b.mk])} at ${st.name} for ${ab}`);
  }
  const POST_LIFE = 60, STORY = ['giants turned to stone for dancing on a holy day', 'a bride and her guests, who would not stop for the dawn', 'the finger of a giant buried standing up', 'a robber turned to stone as he ran', 'the door to the house of the little people', 'a stone the devil threw, and missed'];
  function weather(s, living) {
    const gone = new Set();
    for (const st of s.settlements) st.mems = 0;
    for (const b of s.buildings) {
      if (b.type !== 'memorial' || !b.mem) continue;
      if (!b.built) {
        if (b.idle > 24) gone.add(b.id); // six years with nobody working on it: given up
        continue;
      }
      const st = s.settlements[b.settle - 1], here = st && st.pop ? clanOfSt(s, st) : null, m = b.mem, age = (s.tick - (b.raised || s.tick)) / YEAR;
      const kin = here && folkOfClan(here) === m.folk;
      if (st && here && !b.down) st.mems++;
      // the beaten, once they are masters of the place, throw down the stone that boasts of it
      if (!b.down && here && m.fid === here.id && (m.k === 'won' || m.k === 'free' || m.k === 'took' || m.k === 'held')) {
        b.down = s.tick;
        log(s, `The ${here.name}, masters of ${st.name} now, threw down ${MK_NAME[b.mk].replace(/^an? /, 'the ')} the ${m.cname} had raised for ${ABOUT[m.k](m)}.`, 'war');
        continue;
      }
      if (b.mk === 'post' && age > POST_LIFE) {
        if (kin) b.raised = s.tick - YEAR * 5; // cut afresh from a new trunk, to the old pattern
        else gone.add(b.id);
        continue;
      }
      // nobody left who knows what it was for
      if (!b.lore && age > 60 && !kin && !living.some((c) => folkOfClan(c) === m.folk && s.settlements.some((t) => t.pop && t.clan === c.id && Math.hypot(t.x - b.x, t.y - b.y) < 25))) {
        const near = s.settlements.filter((t) => t.pop && Math.hypot(t.x - b.x, t.y - b.y) < 25).sort((p, q) => Math.hypot(p.x - b.x, p.y - b.y) - Math.hypot(q.x - b.x, q.y - b.y))[0];
        if (!near) continue;
        b.lore = STORY[Math.floor(hash(b.id, 73, s.seed) * STORY.length)];
        if (isMine(clanOfSt(s, near))) log(s, `Nobody at ${near.name} remembers who raised the old ${b.mk} outside, or why. The children are told it is ${b.lore}.`, 'legend');
      }
    }
    if (gone.size) s.buildings = s.buildings.filter((b) => !gone.has(b.id));
  }
  // a ruler is overthrown: down come the statues
  function overthrown(s, c, name) {
    for (const b of s.buildings) if (b.type === 'memorial' && b.built && !b.down && b.mk === 'statue' && b.mem.clan === c.id && b.mem.who === name) {
      b.down = s.tick;
      const st = s.settlements[b.settle - 1];
      log(s, `The crowd put ropes round the statue of ${name} at ${st.name} and pulled it down.`, 'rule');
    }
  }

  // ---------- painted rocks ----------
  const PAINT_MAX = 60;
  function paintYear(s, c, people, places) {
    if (!c.techs.fire || c.techs.temples || c.techs.writing || people.length < 4) return;
    const st = places[0], P = (s.paint = s.paint || []);
    if (!st || P.length >= PAINT_MAX || P.filter((q) => q.clan === c.id).length >= 5) return;
    if (hash(c.id, Math.floor(s.tick / YEAR), 81) > (st.nomad ? 0.22 : 0.04)) return;
    const ok = (steep) => (i, x, y) => slopeOf(s, x, y) > steep && dryLand(s, i) && Math.hypot(x - st.x, y - st.y) > 3 && !P.some((q) => Math.hypot(q.x - x, q.y - y) < 6) && !s.buildings.some((b) => Math.abs(b.x - x) < 3 && Math.abs(b.y - y) < 3);
    const spot = nearestTile(s, st.x, st.y, ok(0.35), 12);
    if (!spot) return;
    const adults = people.filter((p) => p.settle === st.id && ageYears(s, p) >= 12);
    if (!adults.length) return;
    const who = adults[Math.floor(hash(c.id, s.tick, 82) * adults.length)], T = c.techs;
    // they paint what they know: the beasts they hunt, the boats they paddle, their own hands
    const can = ['hands', 'signs'].concat(canHunt(c) ? ['deer', 'cattle', 'hunters'] : ['deer']).concat(T.fishing ? ['fish'] : []).concat(T.canoes ? ['boat'] : []).concat(T.dogs ? ['dogs'] : []);
    const n = 1 + Math.floor(hash(c.id, s.tick, 83) * 3), what = [];
    for (let i = 0; i < n; i++) {
      const k = at(can, hash(c.id + i, s.tick, 84));
      if (!what.includes(k)) what.push(k);
    }
    P.push({ x: spot.x, y: spot.y, clan: c.id, cname: c.name, who: who.name, near: st.name, what, art: artView(s, c), t: s.tick });
    lifeAdd(s, who, 'song', `Painted ${paintWord(what)} on a rock near ${st.name}.`);
    if (isMine(c)) log(s, `${who.name} ground ${colsOf(c, c.art)[0][0]} with fat and painted ${paintWord(what)} on a rock near ${st.nomad ? 'the camp' : st.name}.`, 'legend');
  }
  const PAINT = { hands: 'the outlines of hands', signs: 'rows of signs', deer: 'running deer', cattle: 'great wild cattle', hunters: 'hunters with spears', fish: 'fish', boat: 'a boat full of people', dogs: 'dogs at the hunt' };
  const paintWord = (w) => w.map((k) => PAINT[k]).join(' and ');

  // ---------- once a year ----------
  function year(s) {
    const living = livingClans(s), alive = new Set(living.map((c) => c.id)), byClan = new Map(), at_ = new Map();
    for (const t of s.settlements) if (t.pop) (at_.get(t.clan) || at_.set(t.clan, []).get(t.clan)).push(t);
    for (const p of s.people) {
      const t = s.settlements[p.settle - 1];
      if (t) (byClan.get(t.clan) || byClan.set(t.clan, []).get(t.clan)).push(p);
    }
    for (const c of living) {
      const people = byClan.get(c.id) || [], places = at_.get(c.id) || [], a = artOf(s, c);
      // a daughter people brings the songs of the old home, as they were sung the day it left
      if (c.parent && !c.songs) {
        const from = s.clans[c.parent - 1];
        c.songs = ((from && from.songs) || []).map((g) => ({ ...g, by: g.by === 'learned' ? 'learned' : 'brought', from: from.name, got: s.tick }));
        if (from) recall(s, c, 'parted', { foe: from });
      }
      if (!c.past && !c.parent && places.length && !places[0].nomad) {
        // a world from before songs: they still know where they first settled
        const first = places.reduce((p, q) => ((q.founded || 0) < (p.founded || 0) ? q : p));
        c.past = [{ k: 'home', t: Math.max(first.founded || 0, s.tick - YEAR * 14), at: first.name, foe: null, fid: 0, n: 0, who: null, what: null, ep: null }];
      }
      griefYear(s, c, people.length);
      paintYear(s, c, people, places);
      songsYear(s, c, people, people.length, living);
      monumentsYear(s, c, people.length, places);
      // fashions travel along the trade roads
      if (c.econ && c.econ.partners && c.econ.partners.length && s.tick - (c.founded || 0) > YEAR * 40 && !(c.styleAt > s.tick - YEAR * 60) && hash(c.id, Math.floor(s.tick / YEAR), 91) < 0.004) {
        const o = living.find((q) => q !== c && q.name === at(c.econ.partners, hash(c.id, s.tick, 92)));
        if (o && artOf(s, o).band !== a.band && living.filter((q) => q.art && q.art.band === o.art.band).length < 2) {
          c.styleAt = s.tick;
          a.band = o.art.band;
          a.notes = (a.notes || []).concat([[s.tick, `took to ${BANDS[a.band]} in the manner of the ${o.name}`]]).slice(-4);
          if (isMine(c)) log(s, `The potters and weavers of the ${c.name} have taken to ${BANDS[a.band]}, in the manner of the ${o.name}. The old people say it will not last.`, 'legend');
        }
      }
    }
    for (const c of s.clans) if (!alive.has(c.id)) silent(s, c, living);
    weather(s, living);
    // a rock that has been built over is lost
    if (s.paint) s.paint = s.paint.filter((q) => !s.buildings.some((b) => Math.abs(b.x - q.x) < 2 && Math.abs(b.y - q.y) < 2));
  }
  // songs held in common and stones that say who we are: people stand by each other a little more
  const calm = (st, c) => Math.min(2, (c.songs || []).filter((g) => g.by !== 'learned').length * 0.4) + (st.mems ? 1 : 0);

  // ---------- what the screens show ----------
  // the song sung at the fire of a place tonight
  function tonight(s, st) {
    const c = clanOfSt(s, st), L = c && c.songs;
    if (!L || !L.length || !st.pop) return null;
    const d = Math.floor(s.tick / DAY);
    if (hash(st.id, d, 95) > 0.6) return null; // some evenings are quiet
    return L[Math.floor(hash(st.id, d, 96) * L.length)].title;
  }
  function memText(s, b) {
    const m = b.mem, st = s.settlements[b.settle - 1], yrs = Math.round((s.tick - (b.raised || s.tick)) / YEAR);
    return { name: `${cap(MK_NAME[b.mk])}${st ? ` at ${st.name}` : ''}`, about: ABOUT[m.k](m), by: m.cname, years: yrs, down: !!b.down, lore: b.lore || null, empty: !(st && st.pop), x: b.x, y: b.y };
  }
  const memView = (s, b) => {
    const q = memText(s, b);
    return { mk: b.mk, art: b.art, down: b.down ? 1 : 0, old: Math.min(1, q.years / 200), who: b.mem.who || null, text: q.lore && q.empty ? `They say: ${q.lore}` : `For ${q.about}`, k: b.mem.k };
  };
  const paintView = (s) => (s.paint || []).map((q) => ({ x: q.x, y: q.y, what: q.what, art: q.art, old: +Math.min(1, (s.tick - q.t) / (YEAR * 300)).toFixed(2), by: q.cname }));
  const GROWN = ['as it was first sung', 'grown in the telling', 'half legend now', 'nobody would know what it was about'];
  function view(s, id) {
    const living = livingClans(s), pop = {};
    for (const t of s.settlements) pop[t.clan] = (pop[t.clan] || 0) + t.pop;
    const tabs = living.slice().sort((a, b) => isMine(b) - isMine(a) || pop[b.id] - pop[a.id]);
    const c = tabs.find((q) => q.id === id) || tabs[0];
    const yr = (t) => Math.floor(t / YEAR) + 1, ago = (t) => Math.round((s.tick - t) / YEAR);
    const old = s.buildings.filter((b) => b.type === 'memorial' && b.built && b.mem && !living.some((o) => o.id === b.mem.clan)).map((b) => memText(s, b));
    const heard = (g) => living.filter((o) => o !== c && (o.songs || []).some((q) => q.id === g.id)).map((o) => o.name);
    const out = { clans: tabs.map((q) => ({ id: q.id, name: q.name, color: q.color, mine: isMine(q), art: artView(s, q) })), others: old, clan: c ? c.id : 0 };
    if (!c) return out;
    const a = artOf(s, c), kin = living.filter((o) => o !== c && artOf(s, o).m === a.m).map((o) => o.name);
    return {
      ...out, name: c.name, color: c.color, mine: isMine(c), stories: !!c.techs.storytelling,
      art: { ...artView(s, c), motif: MOTIF[a.m], bandName: BANDS[a.band], cols: colsOf(c, a).map((q) => ({ name: q[0], hex: q[1] })), from: a.from, kept: a.kept || null, kin, notes: (a.notes || []).map((n) => [yr(n[0]), n[1]]) },
      form: FORMS[a.form].name, play: playedOn(c),
      songs: (c.songs || []).slice().sort((p, q) => worth(s, q) - worth(s, p)).map((g) => ({
        title: g.title, verse: verse(s, c, g), truth: g.of === c.id ? truth(g) : truth(g).replace(/\bThey were\b/, `The ${g.ofName} were`).replace(/^They\b/, `The ${g.ofName}`), sad: !!KIND[g.k].sad, maker: g.maker, of: g.ofName, own: g.of === c.id, by: g.by, from: g.from || null, year: yr(g.made), when: yr(g.t), age: ago(g.made), v: g.v, state: g.written ? 'written down' : GROWN[g.v], written: !!g.written, also: heard(g).slice(0, 4),
      })),
      lost: c.lost || 0, lostSongs: (c.lostSongs || []).slice().reverse().map((l) => ({ title: l[0], year: yr(l[1]), heard: l[2] })),
      monuments: s.buildings.filter((b) => b.type === 'memorial' && b.built && b.mem && b.mem.clan === c.id).map((b) => memText(s, b)),
      paint: (s.paint || []).filter((q) => q.clan === c.id).map((q) => ({ what: paintWord(q.what), who: q.who, near: q.near, year: yr(q.t), x: q.x, y: q.y })),
    };
  }
  return { recall, grief, year, calm, raised, overthrown, tonight, artView, memView, paintView, view, artOf, truth, verse };
};
