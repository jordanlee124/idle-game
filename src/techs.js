// The tech tree. Every technology changes how people live; none is just a bigger number on a screen.
//
// req:  technologies that must be known first.
// learnBy: kinds of work that give people ideas toward it. spark: the chronicle line for a moment of insight.
// need: what pushes the tribe to research it (food, home, health, mind, spirit, craft). The tribe picks its
//       next research itself, favouring what it lacks right now.
// fx:   effects folded into one table by effects(). Keys in ADD are added; every other key multiplies.
//       Behaviour that is more than a number (fire, huts, spears, bows, fishing, fields, trade...) is
//       switched on in sim.js by checking s.techs[id].

const ERAS = ['Embers', 'Hunters', 'First farmers', 'Bronze', 'Iron and letters', 'Castles and guilds'];

const TECHS = [
  // ---- Era 0: Embers. Two people with nothing. ----
  { id: 'fire', learnBy: ['chop', 'socialize'], spark: 'struck two stones together over dry moss and saw a spark catch.', era: 0, name: 'Fire', cost: 10, req: [], need: 'health',
    desc: 'Warm nights, light in the dark, and a place to gather. Without it the cold wears people down and the very young die more often.' },
  { id: 'plantlore', learnBy: ['forage'], spark: 'noticed the birds never touch the white berries.', era: 0, name: 'Plant lore', cost: 12, req: [], need: 'food',
    desc: 'Knowing which berries are safe and when they ripen. Gathering is quicker.', fx: { forage: 0.8 } },
  { id: 'knapping', learnBy: ['chop', 'build'], spark: 'split a flint against a rock and cut a thumb on the edge.', era: 0, name: 'Stone knapping', cost: 16, req: [], need: 'craft',
    desc: 'Sharp flakes struck from flint. All work is a little faster; the first step to spears.', fx: { work: 0.9 } },
  { id: 'cordage', learnBy: ['forage', 'build'], spark: 'twisted a strip of bark between two palms and found it would not break.', era: 0, name: 'Cordage', cost: 18, req: [], need: 'craft',
    desc: 'Plant fibre twisted into string. Needed for shelters, nets and bowstrings.' },
  { id: 'digging', learnBy: ['forage', 'till'], spark: 'pulled up a plant and found a fat, sweet root beneath it.', era: 0, name: 'Digging sticks', cost: 24, req: ['knapping'], need: 'food',
    desc: 'Roots and tubers dug from the ground. Every berry bush trip brings back more.', fx: { gatherYield: 1 } },

  // ---- Era 1: Hunters ----
  { id: 'shelter', learnBy: ['build', 'chop'], spark: 'leaned branches against a fallen trunk and stayed dry through the rain.', era: 1, name: 'Shelter', cost: 30, req: ['cordage'], need: 'home',
    desc: 'Families build huts of branches and hide. Children are far more likely with a roof.' },
  { id: 'cooking', learnBy: ['hunt', 'fish', 'socialize'], spark: 'dropped meat into the embers and found it tasted better.', era: 1, name: 'Cooking', cost: 35, req: ['fire'], need: 'food',
    desc: 'Cooked food is easier to digest. Each meal fills people more.', fx: { meal: 1.25 } },
  { id: 'spears', learnBy: ['hunt', 'chop'], spark: 'lashed a sharp stone to a long stick.', era: 1, name: 'Spears', cost: 45, req: ['knapping'], need: 'food',
    desc: 'Adults hunt deer up close with stone-tipped spears. Big meals, but a cornered stag can wound or kill.' },
  { id: 'herbalism', learnBy: ['forage'], spark: 'chewed a bitter leaf and the ache in a tooth went quiet.', era: 1, name: 'Herbalism', cost: 50, req: ['plantlore'], need: 'health',
    desc: 'Poultices and bitter teas. Wounds and illness heal faster.', fx: { heal: 1.8, death: 0.9 } },
  { id: 'fishing', learnBy: ['forage'], spark: 'watched fish snap at insects in the shallows and wondered.', era: 1, name: 'Fishing lines', cost: 55, req: ['cordage'], need: 'food',
    desc: 'Bone hooks on fibre lines. Adults fish from the shore.' },
  { id: 'baskets', learnBy: ['forage', 'haul'], spark: 'wove reeds together to carry more berries than two hands could hold.', era: 1, name: 'Baskets', cost: 60, req: ['cordage', 'plantlore'], need: 'craft',
    desc: 'Woven baskets. Everyone carries more home on each trip.', fx: { carry: 2 } },
  { id: 'snares', learnBy: ['hunt', 'forage'], spark: 'found a hare tangled in a loop of vine.', era: 1, name: 'Snares', cost: 65, req: ['cordage', 'knapping'], need: 'food',
    desc: 'Loops set along animal trails catch hares while people sleep. A little food every day.', fx: { passive: 0.25 } },
  { id: 'hides', learnBy: ['hunt'], spark: 'scraped a deer skin clean and slept warm beneath it.', era: 1, name: 'Hide working', cost: 70, req: ['spears'], need: 'health',
    desc: 'Scraped and dried skins become cloaks and blankets. Cold nights hurt less; fewer babies die.', fx: { cold: 0.5, infant: 0.85 } },
  { id: 'woodworking', learnBy: ['chop', 'build'], spark: 'shaped a branch with a stone until it fit the hand.', era: 1, name: 'Woodworking', cost: 80, req: ['knapping'], need: 'craft',
    desc: 'Shaping wood with stone adzes. Trees fall faster and huts need less timber.', fx: { chop: 0.75, hutWood: -2 } },
  { id: 'burial', learnBy: ['socialize'], spark: 'laid flowers on a grave and sang.', era: 1, name: 'Burial rites', cost: 90, req: ['fire'], need: 'spirit',
    desc: 'The dead are honoured. Believers pray more often: more faith.', fx: { faith: 1.15 } },
  { id: 'smoking', learnBy: ['hunt', 'fish'], spark: 'hung meat above the fire and found it still good days later.', era: 1, name: 'Smoking and drying', cost: 100, req: ['cooking'], need: 'food',
    desc: 'Meat and fish hung over smoke keep for weeks. Food spoils much more slowly.', fx: { spoil: 0.6 } },
  { id: 'storytelling', learnBy: ['socialize'], spark: 'told the children how the first pair came to this land.', era: 1, name: 'Storytelling', cost: 120, req: ['fire'], need: 'mind',
    desc: 'What one person learns, everyone learns around the fire. Knowledge grows faster.', fx: { know: 1.3 } },
  { id: 'dogs', learnBy: ['hunt'], spark: 'threw a bone to a wolf that had followed the hunters for days.', era: 1, name: 'Tamed dogs', cost: 140, req: ['spears', 'fire'], need: 'food',
    desc: 'Wolves that stayed for scraps. Hunters track game further and corner it more safely.', fx: { hunt: 0.1, huntRange: 10, huntRisk: 0.7 } },
  { id: 'archery', learnBy: ['hunt', 'chop'], spark: 'felt a bent branch spring back and imagined it throwing a spear.', era: 1, name: 'Archery', cost: 160, req: ['woodworking', 'cordage', 'spears'], need: 'food',
    desc: 'Bows and arrows. Hunters strike from a distance: hunts are faster, succeed more and are rarely dangerous.' },
  { id: 'sewing', learnBy: ['hunt', 'build'], spark: 'pushed a sliver of bone through two hides and drew them together.', era: 1, name: 'Bone needles', cost: 150, req: ['hides'], need: 'health',
    desc: 'Fitted, sewn clothing. The cold barely touches people now.', fx: { cold: 0.5, death: 0.92 } },

  // ---- Era 2: First farmers ----
  { id: 'seeds', learnBy: ['forage'], spark: 'saw grass sprouting where seeds had spilled from a basket.', era: 2, name: 'Seed gathering', cost: 180, req: ['plantlore', 'digging'], need: 'food',
    desc: 'Wild grass seeds are saved, and some are dropped near camp. Bushes regrow faster.', fx: { regrow: 1.3 } },
  { id: 'farming', learnBy: ['forage', 'till'], spark: 'pushed seeds into turned earth and waited.', era: 2, name: 'Farming', cost: 260, req: ['seeds'], need: 'food',
    desc: 'Fields of grain are cleared and sown around each settlement. Villages can grow much larger. Farming begins where wild grain grows: a people with none on its land takes far longer to work it out, unless a neighbour who farms teaches them.', fx: { split: 6 } },
  { id: 'pottery', learnBy: ['socialize', 'build'], spark: 'found that clay left in the fire turned hard as stone.', era: 2, name: 'Pottery', cost: 240, req: ['fire', 'digging'], need: 'food',
    desc: 'Fired clay pots keep food from rot and pests.', fx: { spoil: 0.6, split: 2 } },
  { id: 'grinding', learnBy: ['farm'], spark: 'crushed grain between two flat stones into soft flour.', era: 2, name: 'Grinding stones', cost: 280, req: ['seeds', 'knapping'], need: 'food',
    desc: 'A saddle quern: grain rubbed to meal between two stones, twice as fast as pounding it in a mortar. Grinding is still hours of work every day, mostly women\'s.', fx: { grind: 2 } },
  { id: 'weaving', learnBy: ['forage', 'haul'], spark: 'crossed threads over and under and made a cloth.', era: 2, name: 'Weaving', cost: 300, req: ['baskets', 'sewing'], need: 'craft',
    desc: 'Cloth on simple looms, from wool and flax spun into yarn by hand. Spinning takes far longer than weaving, and nearly every woman and girl spins whenever her hands are free. Nets for fishing and warm bedding.', fx: { fish: 1.2, infant: 0.9 } },
  { id: 'canoes', learnBy: ['fish', 'chop'], spark: 'saw a hollow log float downstream and climbed in.', era: 2, name: 'Dugout canoes', cost: 320, req: ['woodworking', 'fishing'], need: 'food',
    desc: 'Hollowed logs take fishers onto open water. Much bigger catches.', fx: { fish: 1.5 } },
  { id: 'midwifery', learnBy: ['socialize'], spark: 'sat with a mother through a hard birth and learned what helps.', era: 2, name: 'Midwifery', cost: 340, req: ['herbalism'], need: 'health',
    desc: 'Experienced hands at every birth. Far fewer mothers and infants are lost.', fx: { infant: 0.6, birth: 1.1 } },
  { id: 'tally', learnBy: ['socialize', 'haul'], spark: 'cut a notch in a bone for each full moon.', era: 2, name: 'Tally marks', cost: 360, req: ['storytelling'], need: 'mind',
    desc: 'Notches on bone to count days and stores. Knowledge grows faster.', fx: { know: 1.15 } },
  { id: 'husbandry', learnBy: ['hunt', 'farm'], spark: 'raised an orphaned kid goat, and it never left.', era: 2, name: 'Animal herding', cost: 420, req: ['dogs', 'farming'], need: 'food',
    desc: 'Goats kept in pens give milk and meat, and their dung makes the fields bear more. Sheep, pigs and cattle follow as each is tamed from the wild or got from neighbours.', fx: { passive: 0.6, harvest: 2 } },
  { id: 'mudbrick', learnBy: ['build', 'till'], spark: 'left wet mud in square moulds to dry in the sun.', era: 2, name: 'Mudbrick', cost: 440, req: ['pottery', 'farming'], need: 'home',
    desc: 'Sun-dried bricks. Houses hold more people and villages grow denser.', fx: { hutCap: 2, split: 4 } },
  { id: 'baking', learnBy: ['farm'], spark: 'set flour paste on a hot stone and made bread.', era: 2, name: 'Baking and brewing', cost: 400, req: ['grinding', 'pottery'], need: 'food',
    desc: 'Bread from clay ovens, and ale brewed from the same grain: a daily mug for everyone, which makes people more content.', fx: { meal: 1.1 } },
  { id: 'calendar', learnBy: ['farm', 'till'], spark: 'saw that the grain always ripened after the same star rose.', era: 2, name: 'Seasons calendar', cost: 480, req: ['farming', 'tally'], need: 'food',
    desc: 'Knowing when to sow. Crops ripen faster and bear more.', fx: { crop: 1.25, harvest: 2 } },
  { id: 'barter', learnBy: ['haul'], spark: 'swapped a basket of fish for a fine stone blade with a stranger.', era: 2, name: 'Barter', cost: 460, req: ['baskets', 'storytelling'], need: 'mind',
    desc: 'Settlements of the same tribe group share food: the well-fed send baskets to the hungry.' },
  { id: 'granary', learnBy: ['farm', 'build'], spark: 'built a hut on stilts and the mice could not reach the grain.', era: 2, name: 'Granaries', cost: 560, req: ['pottery', 'farming', 'woodworking'], need: 'food',
    desc: 'Raised storehouses. Food spoils very slowly and towns hold more people.', fx: { spoil: 0.6, split: 4 } },
  { id: 'medicine', learnBy: ['forage', 'socialize'], spark: 'boiled willow bark and the fever broke.', era: 2, name: 'Medicine', cost: 600, req: ['herbalism', 'pottery'], need: 'health',
    desc: 'Remedies brewed and stored for the sick. Illness kills far fewer.', fx: { death: 0.7, heal: 1.4 } },
  { id: 'irrigation', learnBy: ['farm', 'till'], spark: 'dug a ditch from the stream and watched the field turn green.', era: 2, name: 'Irrigation', cost: 680, req: ['farming', 'digging'], need: 'food',
    desc: 'Ditches dug from rivers and lakes carry water to the fields along them. Watered crops grow far faster than those that wait for rain, and live through a drought, but water only runs downhill, a river holds only so much, and the ditches must be cleared of mud every year.', fx: { fieldsPer: 0.8 } },

  // ---- Era 3: Bronze ----
  { id: 'kiln', learnBy: ['build'], spark: 'walled in a fire and it burned hotter than any before.', era: 3, name: 'Kilns', cost: 800, req: ['pottery', 'mudbrick'], need: 'craft',
    desc: 'Enclosed fires hot enough to change rock. Better pots, and the way to metal.', fx: { spoil: 0.9 } },
  { id: 'mining', learnBy: ['chop', 'till'], spark: 'followed a green-streaked seam of rock into the hillside.', era: 3, name: 'Mining', cost: 850, req: ['woodworking', 'digging'], need: 'craft',
    desc: 'Pits dug for good stone and ore. Tools improve.', fx: { work: 0.95 } },
  { id: 'copper', learnBy: ['build'], spark: 'saw bright beads of metal weep from stones in the kiln.', era: 3, name: 'Copper working', cost: 1100, req: ['kiln', 'mining'], need: 'craft',
    desc: 'The first metal. Soft, but it holds an edge. Work is faster.', fx: { work: 0.92 } },
  { id: 'wheel', learnBy: ['haul', 'build'], spark: 'rolled a heavy log over smaller logs and it moved easily.', era: 3, name: 'The wheel', cost: 1000, req: ['woodworking', 'pottery'], need: 'craft',
    desc: 'First the potter\'s wheel, then the wheel on an axle. Hauling is faster.', fx: { walk: 1.08 } },
  { id: 'plough', learnBy: ['till'], spark: 'yoked an ox to a forked branch and it tore the earth open.', era: 3, name: 'Ox plough', cost: 1300, req: ['husbandry', 'woodworking'], need: 'food',
    desc: 'Oxen pull a plough. Fields are cleared quickly and yield more, as long as there are cattle enough to pull it.', fx: { till: 0.5, harvest: 2 } },
  { id: 'manuring', learnBy: ['farm', 'till'], spark: 'saw the barley stand twice as tall where the cattle had been penned all winter.', era: 3, name: 'Muck and infields', cost: 1400, req: ['plough'], need: 'food',
    desc: 'The dung of the byres and the ash and waste of every household are carted out onto the fields nearest home. These infields are sown every year and never wear out, and bear far more than the far fields. The bigger the place and the more beasts it keeps, the wider its ring of mucked land.' },
  { id: 'chiefdom', learnBy: ['socialize'], spark: 'settled a bitter quarrel, and people began to come to them with others.', era: 3, name: 'Chiefdoms', cost: 1300, req: ['barter', 'burial'], need: 'home',
    desc: 'A chief settles quarrels. Settlements hold together at much larger sizes.', fx: { split: 10 } },
  { id: 'bronze', learnBy: ['build', 'haul'], spark: 'melted a strange grey stone from traders into the copper and it came out hard.', era: 3, name: 'Bronze', cost: 1700, req: ['copper', 'barter'], need: 'craft',
    desc: 'Copper alloyed with tin traded from afar. Hard, bright, valuable.', fx: { work: 0.95 } },
  { id: 'bronzetools', learnBy: ['chop', 'build'], spark: 'cast an axe head in a stone mould.', era: 3, name: 'Bronze tools', cost: 1900, req: ['bronze'], need: 'craft',
    desc: 'Axes, sickles and chisels of bronze. All work is much faster.', fx: { work: 0.8, chop: 0.8 } },
  { id: 'carts', learnBy: ['haul'], spark: 'fixed wheels beneath a sledge and hitched an ox to it.', era: 3, name: 'Carts', cost: 1700, req: ['wheel', 'husbandry'], need: 'craft',
    desc: 'Ox carts. Each trip brings far more home.', fx: { carry: 4 } },
  { id: 'writing', learnBy: ['socialize', 'haul'], spark: 'pressed marks into wet clay so a message would outlive the messenger.', era: 3, name: 'Writing', cost: 2100, req: ['tally', 'barter'], need: 'mind',
    desc: 'Signs pressed into clay. Knowledge is no longer lost when the old die.', fx: { know: 1.5 } },
  { id: 'masonry', learnBy: ['build'], spark: 'cut stones square so they sat on one another without mortar.', era: 3, name: 'Masonry', cost: 2000, req: ['mining', 'mudbrick'], need: 'home',
    desc: 'Cut-stone houses. Each holds a large family, and towns grow tall.', fx: { hutCap: 2, split: 6 } },
  { id: 'dams', learnBy: ['till', 'build'], spark: 'watched beavers stop a stream with mud and sticks, and thought of the dry months.', era: 3, name: 'Dams and ponds', cost: 2100, req: ['irrigation', 'masonry'], need: 'food',
    desc: 'A bank of earth and stone across a small river holds the spring flood back for the summer. The pond behind it keeps the ditches running in a drought, lifts the water to higher fields and holds fish. A great flood may burst it.' },
  { id: 'roads', learnBy: ['haul'], spark: 'laid flat stones in the mud where the carts always got stuck.', era: 3, name: 'Roads', cost: 2300, req: ['wheel', 'masonry'], need: 'craft',
    desc: 'Packed and paved paths. Everyone walks faster.', fx: { walk: 1.15 } },
  { id: 'temples', learnBy: ['build', 'socialize'], spark: 'built a house for the spirit, finer than their own.', era: 3, name: 'Temples', cost: 2500, req: ['masonry', 'burial'], need: 'spirit',
    desc: 'Houses for the spirit. Faith flows far more strongly.', fx: { faith: 1.35 } },

  // ---- Era 4: Iron and letters ----
  { id: 'mathematics', learnBy: ['till', 'build'], spark: 'divided a field into equal parts using only a rope and pegs.', era: 4, name: 'Mathematics', cost: 3600, req: ['writing'], need: 'mind',
    desc: 'Measure, count, divide. Fields are laid out better and knowledge grows faster.', fx: { know: 1.2, harvest: 1 } },
  { id: 'iron', learnBy: ['build'], spark: 'pumped bellows until the red ore gave up a spongy lump of iron.', era: 4, name: 'Iron working', cost: 4200, req: ['bronze', 'kiln'], need: 'craft',
    desc: 'Bloomeries smelt iron from common ore. Metal for everyone, and iron ploughshares cut the heavy ground deeper than bronze or wood.', fx: { work: 0.92, harvest: 2 } },
  { id: 'irontools', learnBy: ['chop', 'till'], spark: 'hammered and quenched iron into an edge that did not dull.', era: 4, name: 'Iron tools', cost: 4800, req: ['iron'], need: 'craft',
    desc: 'Iron axes, hoes, sickles and ploughshares for every household. Forests fall, fields spread, and the ground is worked deeper for a better crop.', fx: { work: 0.85, chop: 0.7, till: 0.7, harvest: 2 } },
  { id: 'legumes', learnBy: ['farm', 'till'], spark: 'noticed the wheat grew thickest where beans had been sown the year before.', era: 4, name: 'Beans and fallow', cost: 4600, req: ['plough', 'calendar'], need: 'food',
    desc: 'Two fields: one sown, one left to rest and grazed, turn about, with beans, peas and vetch sown among them. The fields wear out far more slowly, the beans are food too, and the same land feeds many more mouths.', fx: { harvest: 1 } },
  { id: 'law', learnBy: ['socialize'], spark: 'carved the village rules on a standing stone for all to read.', era: 4, name: 'Codes of law', cost: 4400, req: ['writing', 'chiefdom'], need: 'home',
    desc: 'Written rules for all. Cities hold together far longer before splitting.', fx: { split: 10, death: 0.95 } },
  { id: 'sailing', learnBy: ['fish'], spark: 'held up a cloak in the wind and felt the boat pull forward.', era: 4, name: 'Sailing', cost: 4600, req: ['canoes', 'weaving'], need: 'food',
    desc: 'Sails on larger boats. Fishing fleets, and settlers who travel much further.', fx: { fish: 1.4, reach: 25 } },
  { id: 'astronomy', learnBy: ['socialize', 'farm'], spark: 'stayed up through the night tracing the wandering stars.', era: 4, name: 'Astronomy', cost: 5200, req: ['calendar', 'mathematics'], need: 'mind',
    desc: 'The stars mapped. Better seasons, and curiosity spreads.', fx: { crop: 1.15, know: 1.1 } },
  { id: 'physicians', learnBy: ['socialize'], spark: 'wrote down which cures worked and which did not.', era: 4, name: 'Physicians', cost: 5600, req: ['medicine', 'writing'], need: 'health',
    desc: 'Healers trained from written knowledge. Long, healthy lives.', fx: { death: 0.7, infant: 0.7, heal: 1.3 } },
  { id: 'coinage', learnBy: ['haul'], spark: 'stamped a mark onto lumps of bronze so all would trust their weight.', era: 4, name: 'Coinage', cost: 6000, req: ['bronze', 'writing', 'barter'], need: 'home',
    desc: 'Stamped metal for trade. Markets grow and towns get larger.', fx: { split: 8 } },
  { id: 'aqueducts', learnBy: ['build', 'farm'], spark: 'carried a stream across the valley in a stone channel.', era: 4, name: 'Aqueducts', cost: 7500, req: ['masonry', 'mathematics', 'irrigation'], need: 'health',
    desc: 'Clean water carried into the towns in stone channels, from far enough upstream that nobody has fouled it. A town with one no longer drinks from its ditches, and far fewer die of the flux.', fx: { death: 0.8 } },
  { id: 'watermill', learnBy: ['farm', 'build'], spark: 'set a paddle wheel in the river and tied it to the millstone.', era: 4, name: 'Watermills', cost: 8000, req: ['wheel', 'masonry', 'grinding'], need: 'food',
    desc: 'The river turns the millstone and grinds a whole town\'s grain, with nobody at the quern. The hours every household spent grinding go to other work.' },
  { id: 'schools', learnBy: ['socialize'], spark: 'gathered children each morning to teach them their letters.', era: 4, name: 'Schools', cost: 9000, req: ['writing', 'mathematics'], need: 'mind',
    desc: 'Children taught to read and reckon. Knowledge grows much faster.', fx: { know: 1.4 } },
  { id: 'philosophy', learnBy: ['socialize'], spark: 'asked aloud whether the spirit watches them, and why.', era: 4, name: 'Philosophy', cost: 12000, req: ['schools', 'law', 'temples'], need: 'spirit',
    desc: 'Questions about the spirit itself. Faith and knowledge both grow.', fx: { know: 1.25, faith: 1.15 } },

  // ---- Era 5: Castles and guilds ----
  { id: 'paper', learnBy: ['socialize', 'haul'], spark: 'pounded old rags to a pulp and dried it thin on a wire frame.', era: 5, name: 'Paper', cost: 6500, req: ['writing', 'weaving'], need: 'mind',
    desc: 'Writing on cheap paper made from rags instead of costly skins. Every clerk and merchant keeps accounts, and knowledge grows faster.', fx: { know: 1.15 } },
  { id: 'heavyplough', learnBy: ['till', 'farm'], spark: 'put an iron share and a turning board on the plough and yoked eight oxen to it.', era: 5, name: 'Heavy plough', cost: 6500, req: ['irontools', 'plough', 'husbandry'], need: 'food',
    desc: 'A plough with an iron share and a mouldboard that turns the sod, pulled by a team of oxen. It breaks the heavy wet clay of the valley floors, too heavy for the old scratch plough, and those become the richest fields of all.', fx: { till: 0.8 } },
  { id: 'monasteries', learnBy: ['socialize', 'farm'], spark: 'left the town with a few friends to live by a rule of prayer and work.', era: 5, name: 'Monasteries', cost: 7000, req: ['temples', 'schools'], need: 'spirit',
    desc: 'Monks living by a rule of prayer and work. They copy books, nurse the sick and feed the poor at their gate.', fx: { faith: 1.1 } },
  { id: 'rotation', learnBy: ['farm', 'till'], spark: 'sowed beans where the barley had been and found the next year\'s barley the better for it.', era: 5, name: 'Three fields', cost: 7500, req: ['heavyplough', 'legumes'], need: 'food',
    desc: 'Winter grain, then beans and peas, then a year of rest, field by field in turn. The beans put back what the grain takes out, so the fields hardly wear out, and the beans and peas are a crop too.', fx: { crop: 1.1, harvest: 2 } },
  { id: 'knights', learnBy: ['hunt', 'haul'], spark: 'hung a loop of rope from the saddle to stand in, and found a rider could take a lance blow and stay mounted.', era: 5, name: 'Stirrups and knights', cost: 8000, req: ['iron', 'chiefdom', 'husbandry'], need: 'home',
    desc: 'Stirrups and high saddles let an armoured rider charge with a lance. Lords keep knights, and a realm with horses fights far harder.' },
  { id: 'crossbows', learnBy: ['hunt', 'build'], spark: 'bent a steel bow on a stock with a trigger, and a boy put a bolt through a door at a hundred paces.', era: 5, name: 'Crossbows', cost: 8500, req: ['iron', 'archery', 'mathematics'], need: 'home',
    desc: 'A bow anyone can learn to shoot in a week. Townsmen on their walls can stop knights and horsemen.' },
  { id: 'windmill', learnBy: ['farm', 'build'], spark: 'set four sails on a post to catch the wind and turn the millstone.', era: 5, name: 'Windmills', cost: 9000, req: ['watermill', 'mathematics'], need: 'food',
    desc: 'Mills that turn in the wind, wherever there is no river to turn them, so places away from the water need not grind by hand either.' },
  { id: 'compass', learnBy: ['fish', 'haul'], spark: 'floated a needle rubbed on a lodestone and watched it swing to the north.', era: 5, name: 'Compass', cost: 9000, req: ['sailing', 'astronomy'], need: 'food',
    desc: 'A needle that always points north. Ships sail out of sight of land, settlers go further, and fewer fishers are lost in storms.', fx: { reach: 25, fish: 1.15 } },
  { id: 'guilds', learnBy: ['socialize', 'haul'], spark: 'met with the other smiths and agreed a fair price, a mark of good work and who may learn the craft.', era: 5, name: 'Guilds', cost: 9500, req: ['coinage', 'law'], need: 'craft',
    desc: 'The masters of each craft in a town band together in a guild with its own hall. They keep the work good and their numbers down: a master\'s son may follow him, but others must serve a long apprenticeship, so the crafts make better goods and earn more.' },
  { id: 'castles', learnBy: ['build'], spark: 'raised a stone tower on a mound, with a ditch around it and a gate that could be shut.', era: 5, name: 'Castles', cost: 10000, req: ['knights', 'masonry', 'mathematics'], need: 'home',
    desc: 'Stone keeps for rulers and lords. A castle can hold out against a siege for months, and a lord in his castle is hard to bring to heel.' },
  { id: 'banking', learnBy: ['haul', 'socialize'], spark: 'wrote a note promising to pay its bearer in another town, and the merchant took it as gold.', era: 5, name: 'Banking', cost: 11000, req: ['coinage', 'mathematics', 'paper'], need: 'craft',
    desc: 'Bankers who take deposits and write bills that are paid in another town. Money is lent more cheaply and trade goes further.' },
  { id: 'cathedrals', learnBy: ['build', 'socialize'], spark: 'drew a church so tall and full of light that it would take their grandchildren to finish it.', era: 5, name: 'Cathedrals', cost: 12000, req: ['monasteries', 'masonry', 'mathematics'], need: 'spirit',
    desc: 'A great church in the chief city, raised over generations by masons paid from the treasury. Once it stands, the city is prouder and calmer, and faith flows strongly.' },
  { id: 'spinwheel', learnBy: ['spin', 'socialize'], spark: 'set a spindle on its side and turned it with a wheel.', era: 5, name: 'Spinning wheel', cost: 8500, req: ['weaving', 'watermill'], need: 'craft',
    desc: 'A great wheel turns the spindle: yarn is spun three times as fast, and cloth becomes cheap enough for everyone to have a change of clothes.', fx: { spin: 3 } },
  { id: 'universities', learnBy: ['socialize'], spark: 'gathered students from far away to hear masters argue law and medicine.', era: 5, name: 'Universities', cost: 14000, req: ['schools', 'philosophy', 'paper'], need: 'mind',
    desc: 'Masters and students in the great cities. The scholars there learn far faster, and trained physicians save more lives.', fx: { death: 0.95 } },
];

// Later ages are far more expensive: a big tribe learns much faster than two people by a fire.
const ERA_SCALE = [2.5, 3, 10, 80, 130, 140];
for (const t of TECHS) t.cost = Math.round(t.cost * ERA_SCALE[t.era]);

const BY_ID = Object.fromEntries(TECHS.map((t) => [t.id, t]));
const ADD = new Set(['carry', 'hutWood', 'hutCap', 'gatherYield', 'harvest', 'passive', 'split', 'hunt', 'huntRange', 'reach']);
const BASE = {
  work: 1, forage: 1, chop: 1, till: 1, walk: 1, // time and speed multipliers (lower work = faster)
  carry: 4, gatherYield: 0, hutWood: 8, hutCap: 5,
  meal: 1, spoil: 1, regrow: 1, crop: 1, harvest: 8, fieldsPer: 1, fish: 1, passive: 0, grind: 1, spin: 1,
  hunt: 0, huntRange: 0, huntRisk: 1,
  heal: 1, death: 1, infant: 1, birth: 1, cold: 1,
  know: 1, faith: 1, split: 0, reach: 0,
};

// Fold every known technology's effects into one table.
function effects(known) {
  const e = { ...BASE };
  for (const t of TECHS) {
    if (!known[t.id] || !t.fx) continue;
    for (const [k, v] of Object.entries(t.fx)) e[k] = ADD.has(k) ? e[k] + v : e[k] * v;
  }
  return e;
}

const available = (known) => TECHS.filter((t) => !known[t.id] && t.req.every((r) => known[r]));

// Old saves knew a short fixed list. Map it onto the tree and fill in prerequisites.
const LEGACY = { tools: 'knapping', stories: 'storytelling', medicine: 'medicine' };
function migrateKnown(old) {
  const known = {};
  const add = (id) => {
    const t = BY_ID[id];
    if (!t || known[id]) return;
    known[id] = true;
    t.req.forEach(add);
  };
  for (const id of Object.keys(old || {})) add(LEGACY[id] || id);
  return known;
}

module.exports = { ERAS, TECHS, BY_ID, effects, available, migrateKnown };
