// The economy screen: people (wealth and mood), towns (what each makes, uses and trades),
// and the tribe group as a whole. Asks the game for fresh numbers every two seconds while open.
const Economy = (() => {
  const $ = (id) => document.getElementById(id);
  const GOOD = { food: 'Food', wood: 'Wood', tools: 'Tools', hides: 'Hides', clothes: 'Clothes', pots: 'Pots', ore: 'Ore', stone: 'Stone', tin: 'Tin', salt: 'Salt', amber: 'Amber', dye: 'Dyes', horses: 'Horses' };
  const CLASS_COL = { poor: '#7a5a48', modest: '#9a8a68', comfortable: '#c9a640', wealthy: '#f0c860' };
  const MOOD_COL = { miserable: '#c0503e', unhappy: '#d8885a', 'getting by': '#b8a878', content: '#8fc47a', thriving: '#5fc4a0' };
  let tab = 'people', clan = 0, timer = null, openTown = null;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const n1 = (v) => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v.toFixed(1));
  // a stacked bar of counts with a legend under it
  function stack(parts, colors) {
    const wrap = el('div', 'e-stack');
    const bar = el('div', 'e-bar');
    const total = Object.values(parts).reduce((a, b) => a + b, 0) || 1;
    const key = el('div', 'e-key');
    for (const [k, v] of Object.entries(parts)) {
      if (v) {
        const seg = el('i');
        seg.style.width = (v / total) * 100 + '%';
        seg.style.background = colors[k];
        seg.title = `${k}: ${v}`;
        bar.appendChild(seg);
      }
      const item = el('span', '', `${k} ${v}`);
      const dot = el('b');
      dot.style.background = colors[k];
      item.prepend(dot);
      key.appendChild(item);
    }
    wrap.append(bar, key);
    return wrap;
  }
  function meter(v, color) {
    const m = el('div', 'e-meter');
    const f = el('i');
    f.style.width = Math.max(0, Math.min(100, v)) + '%';
    f.style.background = color;
    m.appendChild(f);
    return m;
  }
  const moodColor = (v) => (v >= 75 ? MOOD_COL.thriving : v >= 58 ? MOOD_COL.content : v >= 42 ? MOOD_COL['getting by'] : v >= 28 ? MOOD_COL.unhappy : MOOD_COL.miserable);
  function table(head, rows) {
    const t = el('table', 'e-table');
    const tr = el('tr');
    for (const h of head) tr.appendChild(el('th', '', h));
    t.appendChild(tr);
    for (const r of rows) {
      const row = el('tr');
      for (const c of r) {
        const td = el('td');
        if (c instanceof Node) td.appendChild(c);
        else td.textContent = c;
        row.appendChild(td);
      }
      t.appendChild(row);
    }
    return t;
  }
  function section(title, note) {
    const s = el('div', 'e-sec');
    const h = el('h3', '', title);
    if (note) h.appendChild(el('span', 'muted', ' · ' + note));
    s.appendChild(h);
    return s;
  }
  function priceWord(r) {
    const w = r >= 1.8 ? 'dear' : r >= 1.2 ? 'pricey' : r <= 0.55 ? 'glut' : r <= 0.85 ? 'cheap' : 'fair';
    const s = el('span', 'e-price e-' + w, w);
    s.title = `${Math.round(r * 100)}% of its usual worth`;
    return s;
  }
  // stock, made, used, in, out and price of each good
  function goodsTable(d, withStock) {
    const rows = [];
    for (const g of Object.keys(GOOD)) {
      const has = (o) => o && o[g];
      if (!(withStock && withStock.stock[g]) && !has(d.made) && !has(d.use) && !has(d.imp) && !has(d.exp)) continue;
      const name = el('span', 'e-good', GOOD[g]);
      name.prepend(Ico.el(g));
      const row = [name];
      if (withStock) row.push(withStock.stock[g].toLocaleString());
      row.push(d.made && d.made[g] ? '+' + n1(d.made[g]) : '·', d.use && d.use[g] ? '−' + n1(d.use[g]) : '·', d.imp && d.imp[g] ? n1(d.imp[g]) : '·', d.exp && d.exp[g] ? n1(d.exp[g]) : '·');
      if (withStock) row.push(priceWord(withStock.price[g]));
      const paid = withStock && withStock.market;
      if (paid) row.push(withStock.takings && withStock.takings[g] ? n1(withStock.takings[g]) : '·');
      rows.push(row);
    }
    const paid = withStock && withStock.market;
    const head = ['Good', ...(withStock ? ['In store'] : []), 'Made/day', 'Used/day', 'Brought in', 'Sent out', ...(withStock ? ['Price'] : []), ...(paid ? ['Sold for/day'] : [])];
    return table(head, rows);
  }

  // the children: who minds them, who teaches them, and the old people who tell them the tales
  function growing(Y) {
    const s = section('Growing up', `${Y.small + Y.grow} children under sixteen`);
    const g = el('div', 'e-facts');
    const fact = (k, val) => {
      const d = el('div');
      d.append(el('span', 'muted', k), el('b', '', val));
      g.appendChild(d);
    };
    fact('Little ones left with a grandparent, sister or brother', `${Y.minded} of ${Y.small}${Y.sibs ? `, ${Y.sibs} of them with another child` : ''}`);
    fact('Learning their work from a parent', `${Y.parent} of ${Y.grow}`);
    if (Y.master) fact('Bound to a master', `${Y.master}`);
    if (Y.kin) fact('From other kin', `${Y.kin}`);
    if (Y.none) fact('With no one to teach them', `${Y.none}`);
    if (Y.schools) fact('At school', `${Y.school}`);
    if (Y.ready != null) fact('Come of age already knowing a trade', `${Y.ready}%`);
    if (Y.thin) fact('Small from hunger', `${Y.thin}`);
    s.appendChild(g);
    if (Y.tellers.length) s.appendChild(table(['Who tells the tales', 'Age', 'Lives in', 'Children who come to listen', 'Passed on of what they know'], Y.tellers.map((t) => [t.name, t.age, t.place, t.kids, `${t.told}%`])));
    s.appendChild(el('p', 'muted small-text', 'From six, children go out with a parent to watch and to help, and by sixteen they know part of a trade. At dusk they sit with the old people and hear the tales: what an old person has told them is not lost when that person dies. Children who go hungry for long stay small, and tire sooner all their lives.'));
    return s;
  }

  // outbreaks running now, the healers and what they know, and the sicknesses that have passed
  function sickness(S) {
    const s = section('Sickness and healers', S.now.length ? `${S.now.length} place${S.now.length > 1 ? 's' : ''} with sickness now` : 'nothing going round now');
    const cap = (t) => t[0].toUpperCase() + t.slice(1);
    for (const o of S.now) {
      const p = el('p', 'small-text');
      p.appendChild(el('b', 'e-short', `${cap(o.name)} in ${o.place}. `));
      p.appendChild(document.createTextNode([
        o.from ? `It came from ${o.from}.` : o.first ? `${o.first} was the first to fall ill.` : '',
        !o.cases ? 'It has only just broken out.' : `${o.cases} ${o.cases === 1 ? 'person has' : 'people have'} caught it, ${o.ill} ${o.ill === 1 ? 'is' : 'are'} ill now, and ${o.dead ? `${o.dead} ${o.dead === 1 ? 'has' : 'have'} died` : 'nobody has died'}.`,
        o.abed ? `${o.abed} lie${o.abed === 1 ? 's' : ''} in bed: ${o.alone ? `${o.alone} with nobody to nurse them` : 'all with someone beside them'}, ${o.seen} seen by a healer.` : '',
      ].filter(Boolean).join(' ')));
      s.appendChild(p);
    }
    const g = el('div', 'e-facts');
    const fact = (k, val) => {
      const d = el('div');
      d.append(el('span', 'muted', k), el('b', '', val));
      g.appendChild(d);
    };
    fact('Healers', `${S.healers || 'none'}`);
    for (const h of S.best) if (h.pulled) fact(`${h.name}, ${h.place}`, `${h.pulled} seen through`);
    s.appendChild(g);
    if (S.cures.length) s.appendChild(table(['Remedy', 'Given for', 'Does it help?', 'Learned'], S.cures.map((c) => [cap(c.name), c.for.join(', '), c.harm ? 'No, it does harm' : c.works ? 'Yes' : 'No, but they swear by it', c.who ? `by ${c.who} of ${c.st}` : c.from ? `from the ${c.from}` : ''])));
    else s.appendChild(el('p', 'muted small-text', 'Their healers know herbs, but no sure remedy yet.'));
    if (S.past.length) s.appendChild(table(['Passed', 'Place', 'Fell ill', 'Died', 'Badly ill', 'Well nursed', 'Seen by a healer'], S.past.map((o) => [`${cap(o.name)}, ${o.ago < 1 ? 'this year' : o.ago === 1 ? 'a year ago' : `${o.ago} years ago`}`, o.place, o.cases, o.dead, o.abed, o.nursed, o.seen])));
    s.appendChild(el('p', 'muted small-text', `Most cases are light. The badly ill take to their beds, and there it matters most that someone sits with them: a wife or husband, a mother, a grown child, or a neighbour if there is no kin. Whoever nurses them may catch it too. Healers go round the worst cases first. They learn remedies from the sick they see, and ${S.written ? 'what they learn is written down.' : 'until these are written down they can die with the last healer.'}`));
    return s;
  }
  function people(v, box) {
    const p = v.people;
    const s1 = section('How people live', `${p.n} adults`);
    const s1a = el('div', 'e-two');
    const a = el('div');
    a.append(el('div', 'e-label', p.stage === 0 ? 'Standing (the worth of what they bring in)' : p.stage === 1 ? 'Standing (stores, reckoned in grain)' : p.stage === 2 ? 'Standing (savings in silver)' : 'Standing (savings in coin)'), stack(p.classes, CLASS_COL));
    const b = el('div');
    b.append(el('div', 'e-label', 'Mood'), stack(p.moods, MOOD_COL));
    s1a.append(a, b);
    s1.appendChild(s1a);
    s1.insertBefore(el('p', 'e-stage', `How goods change hands: ${p.stageName}`), s1a);
    if (p.market) s1.appendChild(el('p', p.charity > p.n * 0.25 ? 'e-short' : 'muted', `${p.charity} of ${p.n} adults could not pay for all they needed yesterday and lived partly on ${p.stage === 1 ? "the village's common store" : 'charity'}.`));
    if (p.stage === 3) s1.appendChild(el('p', 'muted', `${p.borrowers ? `${p.borrowers} owe money (${p.loans.toLocaleString()} in all)${p.bound ? `, and ${p.bound} are bound for debt` : ''}.` : 'Nobody owes money.'} The treasury holds ${p.store.toLocaleString()}.`));
    if (p.stage === 2) s1.appendChild(el('p', p.bound > p.n * 0.05 ? 'e-short' : 'muted', `${p.borrowers ? `${p.borrowers} owe silver to lenders (${p.loans.toLocaleString()} in all)${p.bound ? `, and ${p.bound} work only to pay off debts they can never repay` : ''}.` : 'Nobody owes silver.'} Yesterday the storehouse fed its workers ${p.ration.toLocaleString()} worth of rations and holds ${p.store.toLocaleString()}${p.lent ? `; lenders lent ${p.lent.toLocaleString()}` : ''}.`));
    if (p.stage === 1) s1.appendChild(el('p', 'muted', `${p.owing ? `${p.owing} owe their kin a favour (${p.owed.toLocaleString()} grain in all).` : 'Nobody owes their kin a favour.'} Yesterday kin made up ${p.kinHelp.toLocaleString()} grain for each other${p.feast ? `, and feasts gave away ${p.feast.toLocaleString()}` : ''}.`));
    s1.appendChild(el('p', 'muted small-text', p.stage === 1
      ? `The richest tenth hold ${p.topShare}% of all stores. Goods are swapped in kind and everything is reckoned in grain: what a worker brings to the village stores stays theirs until it is swapped away, at the going rate in grain, so a good nobody needs is worth little. Everyone gives grain or goods for their food, firewood, clothes, pots and the wear on their tools, and a child's parents give for them. When a household cannot pay its way, parents and grown children make up the rest and are owed a favour, paid back from what the household brings in next; the village's common store (what nobody brought: snares' catch, dues, the goods of those who die without heirs) helps when kin cannot. Wealth is grain and goods that will not keep, so a household with more than it needs gives a feast and the poorer families eat well. A village has only part-time craftsmen, about one of each trade for every ten grown people, and family land is never sold. Husband and wife share one purse for their keep, and small children eat less than grown people. Contented people work faster and have more children; unhappy families move to better places.`
      : p.stage === 3
      ? `The richest tenth hold ${p.topShare}% of all savings. Goods are bought and sold for coin, which makes trade easy: peoples who both use coins trade half as much again with each other, and market stalls stand in the town squares. The treasury takes a tenth of everything brought in and pays those who serve the town (builders, priests, healers) a daily wage in coin, a little above the going rate, and helps those who cannot pay while it can. Tenants keep their whole harvest and pay their landlord a fixed rent in coin for each harvest, so a bad year falls on them, and rent they cannot pay becomes a debt to the landlord. Money is lent at an eighth a year; where there are written laws nobody may be bound for debt, though debts must still be paid. Husband and wife share one purse for their keep, and small children eat less than grown people. Contented people work faster and have more children; debt and charity make people unhappy, and unhappy families move to better places.`
      : p.stage === 2
      ? `The richest tenth hold ${p.topShare}% of all savings. Goods are bought and sold for silver, weighed out, and silver keeps, so the rich grow richer. The storehouse of the chief or the temple takes a tenth of everything brought in (along with what nobody brought: snares' catch, dues, the estates of those without heirs). It feeds those who work for it (builders, priests, healers, and their children) on rations, pays them in silver from what it has over, buys the stone and timber for public works, and helps those who cannot pay while it can. Before that, someone who cannot pay borrows from the richest in the place at a fifth a year; whoever owes more than a dozen days' earnings falls into debt bondage and works only to pay the creditor, until a just ruler, or one with written laws, proclaims every debt forgiven. Fields can now be bought and sold. Husband and wife share one purse for their keep, and small children eat less than grown people. Contented people work faster and have more children; debt and charity make people unhappy, and unhappy families move to better places.`
      : p.market
      ? `The richest tenth hold ${p.topShare}% of all savings. Goods are bought and sold: what a worker brings to the stores stays theirs until someone buys it, and they are paid as it sells, at the going price (so a good nobody needs earns its maker little). Everyone pays for their food, firewood, clothes, pots and the wear on their tools, a child's parents pay for them, and the better off buy comforts too. The town chest owns what nobody brought (snares, dues, the estates of those without heirs), pays builders and buys the stone and timber for public works, and pays for those who cannot pay, while it has money; what it holds beyond a small reserve goes to those who serve the town. A household keeps back a few days' bread before it buys comforts, husband and wife share one purse for their keep, and small children eat less than grown people. In a hungry time those who cannot pay get only a bowl of gruel, and the dear grain goes to those who can. Contented people work faster and have more children; living on charity makes people unhappy, and unhappy families move to better places.`
      : `The richest tenth hold ${p.topShare}% of all standing. Until a people knows Barter everything is shared: whatever anyone brings in goes to the common stores and everyone eats from them. A person's standing grows with the worth of what they bring in, and those with standing take a little more comfort from the stores (more food, clothes, pots, firewood) and are happier for it. When bands of different peoples meet they exchange gifts of what they have most of, and part as friends: groups that give each other gifts seldom raid each other. Contented people work faster and have more children; unhappy families move to better places.`));
    box.appendChild(s1);
    const LD = p.land;
    if (LD) {
      const sl = section('Land', `${LD.fields.toLocaleString()} fields`);
      const g = el('div', 'e-facts');
      const fact = (k, val, bad) => {
        const d = el('div');
        d.append(el('span', 'muted', k), el('b', bad ? 'e-short' : '', val));
        g.appendChild(d);
      };
      fact('Households with land', `${LD.owners} of ${LD.owners + LD.landless} adults own fields`);
      fact('Held by the biggest tenth', `${LD.topShare}% of the fields`, LD.topShare >= 60);
      if (LD.crown != null) fact('Held by the ruling house', `${LD.crown} fields`);
      fact('Common land', `${LD.common} fields, rented from the town`);
      if (LD.tenancy != null) fact('Harvest farmed for rent', `${LD.tenancy}% · ${LD.rent.toLocaleString()} ${p.stage === 3 ? 'in coin' : 'food'} paid in rent yesterday`);
      fact('Fields sold', `${LD.sold.toLocaleString()} so far`);
      sl.appendChild(g);
      if (LD.biggest.length) sl.appendChild(table(['Biggest landholders', 'Fields', 'Lives in'], LD.biggest.map((b) => [b.name + (b.noble ? ' (noble)' : ''), b.fields, b.place])));
      sl.appendChild(el('p', 'muted small-text', 'Once a people trades in a market its fields are owned: the fields a place already had were shared out among its households (the ruling house kept a quarter of those at its seat), and new ground belongs to whoever breaks it. Whoever farms another household\'s field gives the owner a third of the harvest as rent, and common land pays a fifth to the town chest. Land passes to a widow or widower, else is shared among the children (a noble house\'s goes whole to the eldest); land with no heir goes to the ruler, or back to the town. A household that cannot pay its way sells a field to whoever can afford it, and the rich buy common land from the town, so over the years land gathers in fewer hands.' + (p.stage === 1 ? ' While goods are swapped in kind, family land is never sold: sales begin once a people reckons in silver.' : p.stage === 3 ? ' In the age of coins rent is no longer a share of the harvest but a fixed sum in coin for each harvest.' : '')));
      box.appendChild(sl);
    }
    const R = p.rule;
    if (R) {
      const sr = section('Rule and belief');
      const g = el('div', 'e-facts');
      const fact = (k, val) => {
        const d = el('div');
        d.append(el('span', 'muted', k), el('b', '', val));
        g.appendChild(d);
      };
      fact('Ruled by', R.name ? `${R.title} ${R.name}, ${R.age}` : 'nobody yet');
      if (R.name) fact('Known as', `${R.trait} · ${R.years ? `${R.years} years` : 'this year'}`);
      if (R.house) fact('Ruling house', `the house of ${R.house}${R.reign > 1 ? ` · ${R.reign} rulers` : ''}`);
      if (R.tribute != null) fact('Tribute a day', `${R.tribute.toLocaleString()} to ${R.nobles} nobles`);
      const K = R.crown;
      if (K) {
        fact('Hold on the realm', `${K.hold} · ${K.grip} in 100`);
        fact('Next in line', K.heir ? `${K.heir.name}, ${K.heir.kin}, ${K.heir.age < 1 ? 'a baby' : K.heir.age}` : 'nobody: the rule will be fought over');
        if (K.civil) fact('Civil war', `against ${K.civil.rival}${K.civil.at ? ` at ${K.civil.at}` : ''}, who has ${K.civil.people} people · ${K.civil.going}`);
        if (K.exiles.length) fact('Rivals in exile', K.exiles.map((x) => `${x.name} at ${x.place}, among the ${x.among}`).join(' · '));
        if (K.guests.length) fact('Exiles at this court', K.guests.map((x) => `${x.name}, who claims the ${x.of}`).join(' · '));
      }
      fact('They worship', R.faith && R.faith.prophet ? `${R.god} · ${R.faith.name}, first preached ${R.faith.years ? `${R.faith.years} years ago` : 'this year'} in ${R.faith.home}` : R.god);
      fact('Devotion', R.piety == null ? '·' : `${R.piety} · ${R.piety >= 70 ? 'devout' : R.piety >= 45 ? 'faithful' : R.piety >= 25 ? 'lukewarm' : 'doubting'}`);
      fact('Shrines and temples', `${R.shrines} · ${R.priests} ${R.priests === 1 ? 'priest' : 'priests'}`);
      if (R.lord) fact('Pays tribute to', `the ${R.lord}${R.paid ? ` · last paid ${R.paid.food.toLocaleString()} food${R.paid.silver ? ` and ${R.paid.silver.toLocaleString()} ${p.stage === 3 ? 'in coin' : 'silver'}` : ''}` : ''}`);
      if (R.subjects && R.subjects.length) fact(R.subjects.length >= 2 ? 'An empire: tribute from' : 'Tribute from', R.subjects.map((n) => `the ${n}`).join(', '));
      if (R.allies && R.allies.length) fact('Allies', R.allies.map((a) => `the ${a.name} (${a.why})`).join(', '));
      if (R.league) fact(R.league.against ? 'A league stands against them' : 'In a league against', R.league.against ? R.league.members.map((n) => `the ${n}`).join(', ') : `the ${R.league.foe}`);
      if (R.folk && R.folk !== v.name) fact('Speak the tongue of', `the ${R.folk}`);
      if (R.steppe) fact('Way of life', 'herders in felt tents, following their flocks on horseback');
      if (R.captives) fact('Captives held', `${R.captives} working for their masters`);
      if (R.climate) fact('The climate', `${{ dry: 'a long dry spell', cold: 'a cold spell', ash: 'years of a dim sun', wet: 'wet years' }[R.climate.kind]} · ${R.climate.since ? `${R.climate.since} years so far` : 'this year'}`);
      if (R.strains && R.strains.length >= 2) fact('Strains on the realm', R.strains.join(', '));
      if (R.estates) fact('Great lords', `${R.estates.n} hold estates and bring their men to war${R.estates.defiant.length ? ` · defiant in ${R.estates.defiant.join(', ')}` : ''}${R.estates.free ? ` · ${R.estates.free} keep their own dues` : ''}`);
      if (R.tolls) fact('Tolls on the roads', `about ${R.tolls.toLocaleString()} a year in goods from passing caravans`);
      if (R.horses) fact('Their army', 'has riders on horses bought from the steppe');
      if (R.justice) {
        const J = R.justice;
        fact('Judged by', J.court);
        if (J.code) fact('Their laws', `the laws of ${J.code.by}, year ${J.code.year}: ${J.code.line}`);
        const ends = [[J.paid, 'paid it back'], [J.flogged, 'flogged'], [J.exiled, 'sent away'], [J.hanged, 'put to death'], [J.freed, 'let go']].filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
        fact('Thefts of late', `${J.thefts} · ${J.caught} found out${ends.length ? ` (${ends.join(', ')})` : ''}`);
        fact('Trust in justice', J.word);
        if (J.watch.length) fact('Night watch', `walks the streets of ${J.watch.join(', ')}`);
        if (J.exiles) fact('Banished', `${J.exiles} living among other peoples until their years are up`);
      }
      if (R.outlaws) fact('Outlaws', `${R.outlaws} in the woods, robbing travellers`);
      if (R.unrest) fact('Unrest', `${R.unrest.word} · worst in ${R.unrest.worst}${R.unrest.worstU >= 30 && R.unrest.why.length ? `, about ${R.unrest.why.join(' and ')}` : ''}${R.unrest.eased ? ' · dues eased' : ''}`);
      sr.appendChild(g);
      if (K && K.line.length) {
        const size = (k) => `${k.pop0} to ${k.pop}`;
        sr.appendChild(table(['The line of rulers', 'Years', 'Came to rule', 'People', 'Battles', 'In the end'], K.line.map((k) => [`${k.name}, ${k.trait}`, `${k.from}–${k.to == null ? 'now' : k.to}`, k.how, size(k), k.won || k.lost ? `${k.won} won, ${k.lost} lost` : '·', k.end || 'rules now'])));
        sr.appendChild(el('p', 'muted small-text', "A ruler's hold on the realm grows with long years, victories and quiet towns, and slips with defeats, hunger, unrest, a child on the throne or a crown taken by force. A ruler with a weak hold collects less and is defied more. When a ruler dies, a brother, a younger son or a great lord may dispute the heir: some are bought off with an estate, some flee to a foreign court, and one with towns behind him may start a civil war. An exile's host may bring him home with an army when the throne looks weak."));
      }
      sr.appendChild(el('p', 'muted small-text', "Before Chiefdoms a group listens to its most respected elder. With Chiefdoms the chief's eldest child inherits, the chief's family becomes a noble house living on tribute from everyone's savings, and a chief who dies without a grown heir leaves a quarrel in which a far settlement may break away. A large group with Codes of law crowns a king or queen. Bold rulers raid more, cautious ones less; wise ones speed learning, greedy ones take double tribute, pious ones deepen belief and just ones make people content. Shrines, temples, priests and hard times make people devout; the spirit's faith comes from them, and each autumn every place with a shrine holds a harvest festival. Every place of a dozen or more people grows calm or angry with what it has to complain of: hunger, living on charity, debts and debt bondage, the wealth of a few, heavy dues and a greedy ruler, raids and sickness, hard lives. Festivals, feasts, a just ruler, laws and faith calm it. An angry place riots: the storehouse is looted, the rich are robbed and houses burn. Where many are bound for debt the debtors rise and wipe out every debt, and a just or wise ruler may ease the dues first. When the ruler's own seat boils over the ruler is overthrown, and the old house's land goes to the landless; a far place that is angry enough breaks away. A people with chiefs and bronze goes to war with an army: a quarter of the fighting men leave their fields. Walled towns are besieged until hunger makes them yield, the walls are stormed or the camp sickens and goes home. A people whose seat falls pays tribute every year after the harvest; when its overlord's ruler dies or its army is beaten, it may stop paying."));
      sr.appendChild(el('p', 'muted small-text', "Armies of farmers march in spring and summer and go home for the harvest, so a long siege needs soldiers paid in coin, and a winter camp kills with cold. The victors lead away captives, mostly women and children, who work for their masters' households and are set free in time (by law in the seventh year); where many are held they may rise and flee home. Ruling houses marry their children to each other's, which makes the two peoples allies; peoples with a common enemy swear to stand together, and the neighbours of a people grown too strong band together in a league against it. Allies send men to defend each other's towns and may come to break a siege. A conquered place keeps its own tongue and gods and resents rule by strangers; its children slowly take up the rulers' ways, but if it rises first it becomes its own people again. Peoples long parted grow tongues of their own. Out on the grasslands herders live in tents, trade with the farmers and raid them, and a horde may make itself master of a weak realm. The climate shifts for decades at a time, and a great realm worn down by failing harvests, hunger, anger, defeat and its own size may fall apart into several."));
      sr.appendChild(el('p', 'muted small-text', "A great ruler grants his places to lords with a share of their fields, and they bring their men to war; a lord who grows strong while his ruler is weak may refuse his dues, and must be broken or let go. Poor and desperate men may take to the woods as outlaws and rob the roads until the ruler's men hunt them down, and where there are laws they are tried first. When a town falls or starves, part of its people flee as refugees to kin and friends nearby, and many go home once it is safe. Once there are temples a prophet may found a new faith in a troubled place; it spreads to its neighbours, along the trade routes and with royal brides, and a ruler whose seat takes it up converts. Two strong faiths in one place come to blows. Salt, amber, dyes and horses come only from certain places and travel far by caravan, and every ruler along the way takes a toll."));
      box.appendChild(sr);
      const nb = Diplomacy.build(R.diplomacy, { el, table, section });
      if (nb) box.appendChild(nb);
    }
    const L = p.life;
    if (L) {
      const sl = section('Births and deaths', 'about the last twenty years');
      const g = el('div', 'e-facts');
      const fact = (k, val) => {
        const d = el('div');
        d.append(el('span', 'muted', k), el('b', '', val));
        g.appendChild(d);
      };
      fact('Babies who die in their first year', L.infant == null ? '·' : `${L.infant}%`);
      fact('Children who live to 15', L.reach15 == null ? '·' : `${L.reach15}%`);
      fact('Average age at death', L.life == null ? '·' : `${L.life}`);
      fact('Children a woman has', L.kids == null ? '·' : `${L.kids}`);
      fact('Children · adults · over 60', `${L.children} · ${L.adults} · ${L.old}`);
      fact('Years between children', `about ${Math.round(L.spacing + 1)}`);
      if (L.endemic && L.endemic.length) fact('Sicknesses that never leave its cities', L.endemic.map((e) => `${e.name} (${e.places.join(', ')})`).join(' · '));
      if (L.never && L.never.length) fact('Loose in the world, never met', L.never.join(' · '));
      sl.appendChild(g);
      sl.appendChild(el('p', 'muted small-text', 'Many babies die before their first birthday and many children before fifteen; once grown, most people live into their fifties or sixties. Mothers nurse for years and seldom conceive while they do, so foragers have children about four years apart and farmers (with porridge and milk to wean on) closer together. About one birth in a hundred kills the mother. Women marry from sixteen and men from eighteen, a bride from another village goes to live in her husband\'s, and the house passes to the widow or the eldest child. Some sicknesses live only by passing from person to person: they die out in a small place once everyone has had them, but never leave a city, where they become sicknesses of childhood. A people that has never met one of them suffers worst when travellers bring it, all falling ill at once.'));
      box.appendChild(sl);
    }
    if (L && L.young) box.appendChild(growing(L.young));
    if (L && L.sickness) box.appendChild(sickness(L.sickness));
    const s2 = section('Trades', p.market ? 'what each trade earns a day, its savings and mood' : 'average savings and mood');
    s2.appendChild(table(['Trade', 'People', 'Women', 'Earns/day', 'Savings', 'Mood'], p.jobs.map((j) => [j.job, j.n, j.women == null ? '' : `${j.women}%`, j.income ?? '', j.wealth, (() => { const w = el('div', 'e-cell'); w.append(meter(j.content, moodColor(j.content)), el('span', 'muted', j.content)); return w; })()])));
    s2.appendChild(el('p', 'muted small-text', 'Work is split by sex, as it was almost everywhere: men hunt, mine, fell timber, build, work metal and travel to trade; women gather, pot, spin and weave, and are the midwives and herb healers. New ways move work between them: the plough takes men into the fields, the wheel makes potting a man\'s trade, and physicians and temple priests are mostly men. A mother with a baby stays near home. Children help from six, more each year (berries, kindling, and boys mind the flocks); from thirteen they work beside a parent at the parent\'s trade; the old work on into their sixties, and a grandmother nearby means more small children live.'));
    if (p.market) s2.appendChild(el('p', 'muted small-text', 'Where there is a market, people choose their trade by what it pays. Young people mostly follow a parent; each day a few of the worst paid move to a trade that pays clearly more. Few leave a craft they spent years learning, and few get into one without a master. Builders, priests and healers are paid partly from the town chest, and their numbers are set by the work, the shrines and the sick.'));
    box.appendChild(s2);
    if (p.crafts && p.crafts.length) {
      const sc = section('Crafts', 'who has learned a trade, and who is learning');
      sc.appendChild(table(['Craft', 'Masters', 'Journeymen', 'Self-taught', 'Apprentices', 'Most practised master'], p.crafts.map((k) => [k.job, k.masters, k.journey, k.self, k.app, k.best || '·'])));
      sc.appendChild(el('p', 'muted small-text', 'These trades take years to learn. A child of twelve to fifteen is bound to a master and serves seven years for food, a bed and the craft; a village with nobody of the trade sends a child away to learn it. Once free they are journeymen, who go home, or travel to work beside other masters, and after some ten years at the craft are masters themselves. Without a teacher it takes twice as long. Masters work faster and their goods last longer. Where coin is used and guilds are known, the masters of a town decide who may join them.'));
      box.appendChild(sc);
    }
    const s3 = section('Best-off households');
    s3.appendChild(table(['Name', 'Trade', 'Lives in', 'Savings', 'Mood'], p.richest.map((r) => [r.name, r.job, r.place, r.wealth, r.mood || '·'])));
    box.appendChild(s3);
  }

  function towns(v, box) {
    const s = section('Places', 'click one for all there is to know of it, and its goods');
    const list = el('div', 'e-towns');
    for (const t of v.towns) {
      const row = el('div', 'e-town' + (openTown === t.id ? ' open' : ''));
      const top = el('div', 'e-town-top');
      const name = el('b', '', t.name);
      top.append(name, el('span', 'muted', `${t.steppe ? 'herders\' camp' : t.tier} · ${t.pop} people`));
      const pros = el('div', 'e-cell');
      pros.append(meter(t.prosperity == null ? 50 : t.prosperity, moodColor(t.prosperity == null ? 50 : t.prosperity)), el('span', 'muted', t.mood || '·'));
      top.appendChild(pros);
      top.appendChild(el('span', 'muted', `${t.stage === 1 ? 'stores worth' : 'savings'} ${t.wealth.toLocaleString()}${t.stage === 1 ? ' grain' : t.stage === 2 ? ' in silver' : t.stage === 3 ? ' in coin' : ''}${t.market ? ` · ${t.stage === 1 ? 'common store' : t.stage === 2 ? 'storehouse' : 'treasury'} ${t.chest.toLocaleString()}` : ''}`));
      if (t.stage === 3 && t.wage) top.appendChild(el('span', 'muted', `town wage ${t.wage} a day`));
      if (t.unrest != null) top.appendChild(el('span', t.unrest >= 50 ? 'e-short' : 'muted', `${t.unrestWord}${t.unrest >= 30 && t.why.length ? ` about ${t.why.join(' and ')}` : ''}${t.riots ? ` · ${t.riots} riot${t.riots > 1 ? 's' : ''} so far` : ''}`));
      if (t.stage >= 2 && t.servants) top.appendChild(el('span', 'muted', `the rich paid ${t.servants.toLocaleString()} in wages to servants`));
      if (t.market && t.relief) top.appendChild(el('span', 'muted', `the temple and the town gave ${t.relief.toLocaleString()} to the poor`));
      if (t.market && t.cheap) top.appendChild(el('span', 'muted', `little silver in purses: prices ${t.cheap}% lower`));
      if (t.folks) top.appendChild(el('span', t.folks[0].share < 70 ? 'e-short' : 'muted', `its people: ${t.folks.map((f) => `${f.share}% ${f.name}`).join(', ')}`));
      if (t.unfree) top.appendChild(el('span', 'muted', `${t.unfree} captive${t.unfree > 1 ? 's' : ''} working for masters`));
      if (t.stage === 2 && (t.ration || t.lent)) top.appendChild(el('span', 'muted', `rations ${t.ration.toLocaleString()}${t.lent ? ` · lent ${t.lent.toLocaleString()}` : ''}`));
      if (t.stage === 1 && (t.kinHelp || t.feast)) top.appendChild(el('span', 'muted', `kin made up ${t.kinHelp.toLocaleString()} grain${t.feast ? ` · feasts gave ${t.feast.toLocaleString()}` : ''}`));
      if (t.market && t.alms) top.appendChild(el('span', t.alms > t.pop ? 'e-short' : 'muted', `${t.alms.toLocaleString()} paid for those who could not pay`));
      if (t.market && t.pubPay) top.appendChild(el('span', 'muted', `${t.pubPay.toLocaleString()} paid to those who serve the town`));
      if (t.tenancy != null) top.appendChild(el('span', 'muted', `${t.tenancy}% of its harvest farmed for rent · ${t.rent.toLocaleString()} food in rent`));
      if (t.land) top.appendChild(el('span', t.pop > t.land ? 'e-short' : 'muted', `its land feeds about ${t.land}${t.pop > t.land ? ' · crowded' : ''}`));
      if (t.wild) top.appendChild(el('span', 'muted', [t.wild.deer ? `${t.wild.deer === 1 ? 'a herd' : `${t.wild.deer} herds`} of deer near` : '', t.wild.cattle ? `wild cattle${t.wild.deer ? '' : ' near'}` : '', t.wild.pack ? `a wolf pack of ${t.wild.pack} roams near` : ''].filter(Boolean).join(' · ')));
      if (t.game != null) top.appendChild(el('span', t.game < 0.25 ? 'e-short' : 'muted', t.game < 0.15 ? 'deer hunted out' : t.game < 0.4 ? 'deer growing scarce' : t.game < 0.7 ? 'some deer' : 'deer plentiful'));
      if (t.infields || t.farming) top.appendChild(el('span', 'muted', [t.infields ? `${t.infields} infield${t.infields > 1 ? 's' : ''} mucked from the byres` : '', t.farming ? `fields in ${t.farming}` : ''].filter(Boolean).join(' · ')));
      if (t.soilLost >= 10) top.appendChild(el('span', t.soilLost >= 30 ? 'e-short' : 'muted', `${t.soilLost}% of its fields' soil washed away`));
      if (t.salty >= 10 || t.saltLost) top.appendChild(el('span', t.salty >= 30 || t.saltLost >= 5 ? 'e-short' : 'muted', `salt in its fields ${t.salty}%${t.barley ? ' · sows barley' : ''}${t.saltLost ? ` · ${t.saltLost} field${t.saltLost > 1 ? 's' : ''} given up to salt` : ''}`));
      const wa = t.water;
      if (wa) {
        const say = [wa.fields ? `${wa.wet} of ${wa.fields} fields watered` : '', wa.canal ? `${wa.canal * 15} paces of ditches${wa.silt >= 60 ? ', choked with mud' : ''}` : '', wa.dam === 'up' ? 'a dam' : wa.dam === 'work' ? 'building a dam' : wa.dam === 'broke' ? 'its dam burst' : '', wa.aqua ? 'an aqueduct' : '', wa.wells ? `${wa.wells} well${wa.wells > 1 ? 's' : ''}` : ''].filter(Boolean);
        if (say.length) top.appendChild(el('span', 'muted', say.join(' · ')));
        if (wa.dry) top.appendChild(el('span', 'e-short', 'its wells have run dry'));
        else if (wa.low) top.appendChild(el('span', 'e-short', 'the river is too low to fill its ditches'));
      }
      const fl = t.floods ? `flooded ${t.floods} time${t.floods > 1 ? 's' : ''}` : '';
      if (t.woods != null && t.woods < 60) top.appendChild(el('span', t.woods <= 30 ? 'e-short' : 'muted', `${100 - t.woods}% of the woods around it cut${fl ? ` · ${fl}` : ''}`));
      else if (fl) top.appendChild(el('span', 'muted', fl));
      if (t.foul >= 10) top.appendChild(el('span', t.foul >= 80 ? 'e-short' : 'muted', `crowded, its water fouled: the flux kills ${t.foul}% more than in the country`));
      if (t.drawn) top.appendChild(el('span', 'muted', `${t.drawn} young ${t.drawn > 1 ? 'people have' : 'person has'} come from the villages to find work`));
      if (t.diet && t.diet.length) top.appendChild(el('span', t.poorDiet ? 'e-short' : 'muted', `eats ${t.diet.map((d) => `${d.k} ${d.n}%`).join(' · ')}${t.poorDiet ? ' (almost grain alone: children grow up small and sickly)' : ''}`));
      if (t.grain >= 5 || t.ground || t.milled) top.appendChild(el('span', 'muted', `${t.grain.toLocaleString()} grain in store${t.milled ? ` · ground at ${t.milled.at ? `the mill of ${t.milled.at}` : 'its own mill'}${t.milled.n ? ` (${t.milled.n} today)` : ''}` : t.ground ? ` · ${t.ground} ground by hand today` : ''}${t.ale ? ' · ale every day' : ''}`));
      if (t.cloth && (t.cloth.fibre || t.cloth.yarn || t.cloth.spun)) top.appendChild(el('span', 'muted', `${t.cloth.fibre} wool and flax · ${t.cloth.spun} spun into yarn today · ${t.cloth.woven} cloth woven`));
      if (t.metal) top.appendChild(el('span', 'muted', `${t.metal.made} metal smelted today · ${t.metal.n} in store`));
      if (t.arms) top.appendChild(el('span', t.arms.have < t.arms.want * 0.5 ? 'e-short' : 'muted', `arms for ${Math.min(t.arms.have, t.arms.want)} of the ${t.arms.want} men it would arm${t.arms.made ? ` · ${t.arms.made} made today` : ''}`));
      if (t.mended || t.fellOld) top.appendChild(el('span', t.fellOld >= 3 ? 'e-short' : 'muted', `${t.mended ? `${t.mended} house${t.mended > 1 ? 's' : ''} mended` : ''}${t.mended && t.fellOld ? ' · ' : ''}${t.fellOld ? `${t.fellOld} fell in from neglect` : ''}`));
      if (t.summer) top.appendChild(el('span', 'muted', t.summer.up ? `the flocks are up on the summer pasture, ${t.summer.far} away` : `takes its flocks up to a summer pasture ${t.summer.far} away`));
      if (t.kin && t.kin.length) top.appendChild(el('span', 'muted', `married into ${t.kin.join(', ')}`));
      if (t.castle) top.appendChild(el('span', 'muted', 'a castle: hard to take, and a lord in it is hard to bring to heel'));
      for (const g of t.guilds || []) top.appendChild(el('span', 'muted', `the ${g.who} keep a guild${g.warden ? `, ${g.warden} its warden` : ''}: room for ${g.seats} masters · ${g.box} in its box${g.paid ? ` · keeping ${g.paid} sick, old or widowed` : ''}`));
      if (t.guild) top.appendChild(el('span', 'muted', 'a guildhall, where every piece is looked over before it is sold'));
      if (t.uni) top.appendChild(el('span', 'muted', 'a university: its scholars learn half as fast again'));
      if (t.monk) top.appendChild(el('span', 'muted', `a monastery nurses the sick${t.gateAlms ? ` and gives ${t.gateAlms} a day at its gate` : ''}`));
      if (t.cathedral != null) top.appendChild(el('span', 'muted', t.cathedral >= 100 ? 'its cathedral is the pride of its people' : `a cathedral is rising: ${t.cathedral}% built`));
      if (t.lord) top.appendChild(el('span', t.lord.defiant ? 'e-short' : 'muted', t.lord.defiant ? `Lord ${t.lord.name} defies the ruler: no men, no dues` : `the estate of Lord ${t.lord.name}${t.lord.fields ? ` · ${t.lord.fields} fields` : ''}${t.lord.free ? ' · keeps its own dues' : ''}`));
      if (t.faiths) top.appendChild(el('span', t.clash ? 'e-short' : 'muted', `faiths: ${t.faiths.map((f) => `${f.share}% ${f.name}`).join(', ')}${t.clash ? ' · they quarrel' : ''}`));
      if (t.keeper) top.appendChild(el('span', 'muted', `${t.keeper} keeps its shrine${t.fest ? ` · holding ${t.fest} now` : ''}`));
      if (t.tradeTown) top.appendChild(el('span', 'muted', 'a trading town: caravans from far lands meet here'));
      if (t.salt) top.appendChild(el('span', 'muted', t.salt === 'sea' ? 'makes salt in pans by the sea' : 'boils salt at its spring'));
      if (t.rare && t.rare.length) top.appendChild(el('span', 'muted', t.rare.map((k) => (k === 'amber' ? 'gathers amber on its beach' : 'makes the costly dyes')).join(' · ')));
      if (t.outlaws) top.appendChild(el('span', 'e-short', `${t.outlaws.men} outlaws in the woods nearby${t.outlaws.robbed ? ` · ${t.outlaws.robbed} travellers robbed` : ''}`));
      if (t.refugees) top.appendChild(el('span', t.refugees.n >= t.pop * 0.15 ? 'e-short' : 'muted', `took in ${t.refugees.n} refugee${t.refugees.n > 1 ? 's' : ''} from ${t.refugees.from} this year`));
      if (t.struck && t.struck.length) top.appendChild(el('span', 'e-short', `struck this year by ${t.struck.join(' and ')}`));
      if (t.dear) top.appendChild(el('span', 'e-short', 'a dear year: the harvest failed in this country, and everyone eats short'));
      if (t.rebound) top.appendChild(el('span', 'muted', 'filling up again after its losses: early weddings, many babies'));
      if (t.reaping) top.appendChild(el('span', 'muted', 'everyone is out in the fields bringing in the harvest'));
      if (t.shed >= 3) top.appendChild(el('span', t.shed >= 15 ? 'e-short' : 'muted', `${t.shed}% of the harvest lost in the fields for want of hands`));
      if (t.charcoal >= 1) top.appendChild(el('span', t.coldForge ? 'e-short' : 'muted', t.coldForge ? 'the forge stands cold for want of charcoal' : `its forge burns ${t.charcoal} load${t.charcoal > 1 ? 's' : ''} of wood a day as charcoal`));
      if (t.woodFar) top.appendChild(el('span', t.woodFar >= 26 ? 'e-short' : 'muted', 'the woods are cut back far: wood is carried a long way'));
      if (t.mines && t.mines.length) top.appendChild(el('span', 'muted', `mines ${t.mines.join(' and ')}`));
      if (t.bronze === false) top.appendChild(el('span', 'e-short', 'no tin: copper tools, not bronze'));
      if (t.fishLow) top.appendChild(el('span', 'e-short', 'fished out'));
      if (t.justice && (t.justice.thefts || t.justice.watch)) top.appendChild(el('span', t.justice.low ? 'e-short' : 'muted', `${t.justice.thefts} theft${t.justice.thefts === 1 ? '' : 's'} of late, ${t.justice.caught} found out · justice: ${t.justice.word}${t.justice.watch ? ' · a night watch' : ''}`));
      for (const f of t.feuds || []) top.appendChild(el('span', 'e-short', `a blood feud between the families of ${f.a} and ${f.b}: ${f.n} dead`));
      if (t.readers != null) top.appendChild(el('span', 'muted', t.readers ? `${t.readers}% of its people over twelve can read` : 'nobody here can read'));
      if (t.custom) top.appendChild(el('span', 'muted', t.custom === 'dowry' ? 'brides bring a dowry' : 'grooms pay a bride price'));
      if (t.burning) top.appendChild(el('span', 'e-short', 'on fire: the neighbours are out with buckets'));
      if (t.crossings) top.appendChild(el('span', 'muted', [t.crossings.bridges ? `${t.crossings.bridges > 1 ? `${t.crossings.bridges} bridges` : 'a bridge'} on its road${t.crossings.stone ? ', of stone' : ''}` : '', t.crossings.ferries ? 'a ferry over the water on its road' : ''].filter(Boolean).join(' · ')));
      for (const m of t.monuments || []) top.appendChild(el('span', 'muted', m.kind === 'barrow' ? 'a long barrow of its forebears on the rise outside · the dead close by calm the living, and fewer leave in hard times' : m.kind === 'mound' ? `the great mound of ${m.who || 'a chief'}, with the grave goods beside` : `a great ring of standing stones${m.gather ? ' · the midsummer gathering is on: matches between the villages' : ' · its people gather here at midsummer'}`));
      if (t.holy) {
        const h = t.holy, known = h.fame >= 60 ? 'famed through all the lands' : h.fame >= 40 ? 'known far and wide' : h.fame >= 20 ? 'known in the country round' : 'known to the villages near';
        top.appendChild(el('span', 'muted', `${h.name}${h.god ? `, holy to ${h.god}` : ''} · ${known}${h.n ? ` · ${h.n} pilgrim${h.n > 1 ? 's' : ''} ${h.now ? 'this' : 'last'} summer from ${h.from} place${h.from === 1 ? '' : 's'}${h.cured ? `, ${h.cured} of the sick healed` : ''}${h.gifts ? ` · ${h.gifts} left in offerings` : ''}` : ''}`));
      }
      if (t.sea) {
        const q = t.sea, when = q.ago == null ? '' : q.ago === 0 ? ', last this year' : q.ago === 1 ? ', last a year ago' : `, last ${q.ago} years ago`;
        top.appendChild(el('span', q.ago === 0 ? 'e-short' : 'muted', q.raids ? `Raided from the sea ${q.raids === 1 ? 'once' : `${q.raids} times`}${when}${q.watch ? ' · a watch with beacons on the headlands' : ''}` : `On an open shore while the ${q.age} raid from the sea`));
      }
      if (t.pilgrims) top.appendChild(el('span', 'muted', `${t.pilgrims.n} of its people went on pilgrimage ${t.pilgrims.now ? 'this' : 'last'} summer, to ${t.pilgrims.to}`));
      if (t.burned) top.appendChild(el('span', 'muted', `${t.burned} building${t.burned > 1 ? 's' : ''} lost to fire${t.fireRules ? ' · fire rules: hearths covered at curfew, no thatch' : ''}`));
      if (t.keeps && t.keeps.n.length) {
        const q = t.keeps, few = q.oxen != null && q.oxen < 60, thin = q.hay != null && q.hay < 60;
        const text = [
          `keeps ${q.n.sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ')}`,
          q.killed >= 1 ? `${q.killed} killed for meat last year` : '',
          q.oxen == null ? '' : q.oxen < 5 ? 'no oxen for its ploughs' : few ? `oxen for ${q.oxen}% of its ploughing` : '',
          thin ? `hay for only ${q.hay}% of the winter${q.starved >= 1 ? `, ${q.starved} beasts starved` : ''}` : '',
          q.care < 40 ? 'few hands to mind them' : '',
          q.stolen ? `${q.stolen} won in raids` : '',
        ].filter(Boolean).join(' · ');
        top.appendChild(el('span', few || thin ? 'e-short' : 'muted', text));
      }
      if (t.herds) {
        const q = t.herds, ban = q.ban ? " · strangers' beasts kept off its pastures" : '';
        const text = q.ill ? `${q.ill} is in its herds now${q.down ? ` · ${q.down}% dead so far` : ''}` : q.down ? `herds down ${q.down}% after a cattle plague · ${q.years === 1 ? 'about a year' : `about ${q.years} years`} to breed back` : `its herds have come through ${q.times === 1 ? 'a cattle plague' : `${q.times} cattle plagues`}`;
        top.appendChild(el('span', q.ill || q.down >= 20 ? 'e-short' : 'muted', text + ban));
      }
      if (t.wolves && (t.wolves.n >= 0.2 || t.wolves.killed)) top.appendChild(el('span', t.wolves.thin ? 'e-short' : 'muted', `${t.wolves.n >= 0.45 ? 'many wolves' : t.wolves.n >= 0.2 ? 'wolves' : 'few wolves'} in the wild land round its pastures${t.wolves.killed ? ` · ${t.wolves.killed} of its flock killed` : ''}${t.wolves.thin ? ` · flock down ${t.wolves.thin}%` : ''}${t.wolves.bounty ? ' · a price on wolf heads' : ''}`));
      const full = t.stock.food >= t.cap * 0.95;
      top.appendChild(el('span', full ? 'e-short' : 'muted', `food ${t.stock.food.toLocaleString()} of ${t.cap.toLocaleString()} it can store${t.rot ? ` · ${t.rot} rots a day` : ''}${t.granary ? '' : ' · no granary'}`));
      top.appendChild(el('span', 'muted', t.traders ? `${t.traders} trader${t.traders > 1 ? 's' : ''} · ${t.trips} runs` : 'no traders'));
      if (t.short.length) top.appendChild(el('span', 'e-short', 'short of ' + t.short.join(', ')));
      if (t.left) top.appendChild(el('span', 'e-short', `${t.left} moved away`));
      if (t.outbreak) top.appendChild(el('span', 'e-short', `${t.outbreak.name}: ${t.outbreak.ill} ill, ${t.outbreak.dead} dead${t.outbreak.abed ? ` · ${t.outbreak.abed} in bed${t.outbreak.alone ? `, ${t.outbreak.alone} with nobody to nurse them` : ', all nursed'}` : ''}`));
      if (t.endemic && t.endemic.length) top.appendChild(el('span', 'muted', `never free of ${t.endemic.map((e) => e.name).join(' and ')}${t.endemic.some((e) => e.dead) ? ` · ${t.endemic.reduce((n, e) => n + e.dead, 0)} died of it` : ''}`));
      row.appendChild(top);
      if (openTown === t.id) row.appendChild(goodsTable(t, t));
      row.addEventListener('click', () => {
        openTown = openTown === t.id ? null : t.id;
        refresh();
      });
      list.appendChild(row);
    }
    s.appendChild(list);
    s.appendChild(el('p', 'muted small-text', 'The harvest comes in as grain, which keeps for years in a dry granary but must be ground before it is eaten: hours at the quern every day in every household, mostly women\'s work, until a water- or windmill nearby grinds it for them. Grain boiled whole when nothing is ground feeds less. Meat, fish, berries and milk rot within days. Ale is brewed from a little grain every day where there are ovens. A place living almost on grain alone raises smaller, sicklier children.'));
    s.appendChild(el('p', 'muted small-text', 'The land wears out. Fields lose soil on bare slopes. Ditches dug from the rivers and lakes water the fields along them, so they grow faster and live through droughts, as long as the river holds enough and the ditches are cleared of mud every year; a dam keeps the spring flood for the summer. Irrigated fields on flat land by the water slowly gather salt, which lowers the harvest: farmers turn to barley, which bears salt better, and give up fields that turn white until the salt washes out, which takes generations. Where the woods around a place are cut, the rain runs straight off the hills and the rivers flood more often, washing out crops and now and then sweeping away houses by the water; floodwater also leaves fresh silt and washes salt out of the fields.'));
    box.appendChild(s);
  }

  // trade between peoples: what goes each way, who depends on whom, and who lives by selling
  function named(k) {
    const name = el('span', 'e-cell'), d = el('i', 'dot');
    d.style.background = k.color;
    d.style.width = d.style.height = '8px';
    d.style.borderRadius = '50%';
    d.style.display = 'inline-block';
    name.append(d, document.createTextNode(k.name));
    return name;
  }
  function tradeSection(v, t, box) {
    const good = (g) => (GOOD[g] || g).toLowerCase();
    const list = (a) => (a.length ? a.map((x) => `${good(x.g)} ${n1(x.n)}`).join(', ') : '·');
    const r = section('Trade with other peoples', 'a day, over about the last two years');
    for (const n of t.needs)
      r.appendChild(el('p', n.cut ? 'e-short' : '', n.cut ? `War has cut off the ${good(n.g)} the ${v.name} got from the ${n.on}.` : `The ${v.name} depend on the ${n.on} for ${good(n.g)}${n.years ? `, and have for ${n.years} year${n.years > 1 ? 's' : ''}` : ''}.`));
    const who = new Map();
    for (const f of t.feeds) (who.get(f.g) || who.set(f.g, []).get(f.g)).push('the ' + f.who);
    for (const [g, names] of who) r.appendChild(el('p', '', `${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]} depend on the ${v.name} for ${good(g)}.`.replace(/^t/, 'T')));
    if (t.partners.length)
      r.appendChild(table(['Tribe group', 'We send', 'They send', 'Worth sent', 'Worth received', 'Owed'], t.partners.map((k) => [named(k), k.war ? el('span', 'e-short', 'at war: no trade') : list(k.sends), list(k.gets), n1(k.out), n1(k.back), k.owed > 0 ? `they owe ${k.owed}` : k.owed < 0 ? `we owe ${-k.owed}` : '·'])));
    box.appendChild(r);
    const w = section('Who lives by trade', 'all the peoples, by what each person earns from it a day');
    w.appendChild(table(['Tribe group', 'Sells', 'Earned per person', 'Savings per person', 'People'], t.rank.map((k) => {
      const nm = named(k);
      if (k.me) nm.style.fontWeight = '600';
      return [nm, k.sells.length ? k.sells.map(good).join(', ') : '·', k.earned ? k.earned.toFixed(2) : '·', k.rich.toLocaleString(), k.pop];
    })));
    box.appendChild(w);
  }

  function country(v, box) {
    const c = v.country;
    if (!c) {
      box.appendChild(el('p', 'muted', 'Numbers come in at the end of the first full day.'));
      return;
    }
    const s = section(`The ${v.name}`, 'the tribe group as a whole, yesterday');
    const g = el('div', 'e-facts');
    const fact = (k, val) => {
      const d = el('div');
      d.append(el('span', 'muted', k), el('b', '', val));
      g.appendChild(d);
    };
    fact('Mood', `${c.prosperity}`);
    fact('Savings', c.wealth.toLocaleString());
    if (c.land) fact('Land feeds', `about ${c.land.toLocaleString()} (${c.pop.toLocaleString()} live there)`);
    fact('Trade', c.barter ? (c.coin ? 'coin' : 'barter') : 'not yet (needs Barter)');
    if (c.colonies && c.colonies.length) fact('Over the sea', c.colonies.map((k) => `${k.name} on ${k.land}, ${k.pop} people${k.towns > 1 ? ` in ${k.towns} towns` : ''}, ${k.years} years old${k.lead ? `, founded under ${k.lead}` : ''}${k.free ? ' (free now)' : ''}`).join(' · '));
    if (c.lands) {
      fact('Land they know', `${c.lands.known}% of the great land${c.lands.isles[1] ? ` · ${c.lands.isles[0]} of ${c.lands.isles[1]} lands over the water` : ''}${c.lands.far.length ? ` · beyond the sea: ${c.lands.far.join(', ')}` : ''}`);
      if (c.lands.out) fact('Exploring now', c.lands.out);
      if (c.lands.sites.length) fact('Good land told of', c.lands.sites.map((q) => `${q.by}'s find, ${q.where} (${q.years ? `${q.years} year${q.years > 1 ? 's' : ''} ago` : 'this year'})`).join('; '));
    }
    if (c.coin) fact('Coin', `${c.coinFine}% good silver${c.coinFine < 85 ? ' · clipped and worn, prices up' : ''}${c.debased ? ` · debased ${c.debased === 1 ? 'once' : `${c.debased} times`}` : ''}${c.recoined ? ` · struck anew ${c.recoined === 1 ? 'once' : `${c.recoined} times`}` : ''}`);
    fact('A trader carries', c.barter ? `${c.cap} baskets' worth` : '·');
    fact('Trades with', c.partners.length ? c.partners.join(', ') : 'nobody yet');
    s.appendChild(g);
    s.appendChild(goodsTable(c));
    if (c.trade && (c.trade.partners.length || c.trade.rank.some((k) => k.earned > 0))) tradeSection(v, c.trade, s);
    if (c.relations && c.relations.length) {
      const r = section('Neighbours', 'how things stand with the other tribe groups');
      const STATE_COL = { hostile: '#e06a5a', wary: '#e0a060', trading: '#8fc47a', 'at peace': '#9d9282', 'never met': '#6f675b' };
      r.appendChild(table(['Tribe group', 'Relations', 'Tension', 'Raids between them', 'Places taken'], c.relations.map((k) => {
        const name = el('span', 'e-cell');
        const d = el('i', 'dot');
        d.style.background = k.color;
        d.style.width = d.style.height = '8px';
        d.style.borderRadius = '50%';
        d.style.display = 'inline-block';
        name.append(d, document.createTextNode(k.name));
        const st = el('span', '', k.state);
        st.style.color = STATE_COL[k.state];
        return [name, st, (() => { const w = el('div', 'e-cell'); w.append(meter(k.tension, STATE_COL[k.state]), el('span', 'muted', k.tension)); return w; })(), k.raids, k.taken];
      })));
      s.appendChild(r);
    }
    s.appendChild(el('p', 'muted small-text', 'Brought in and sent out count trade with other tribe groups. Peoples who know Barter, live close enough and are not at war carry goods from where they are cheap to where they are dear, and split the gain, so whoever has what others lack is paid well for it. Timber and stone are too heavy to go far except by boat; salt, tin, amber and dyes go anywhere. What goods do not cover is owed until a later visit, or, between peoples who both reckon in silver, paid in it by the buying town\'s merchants, who sell the cargo at home. A place whose wares are wanted abroad makes more of them. Roads and sails let caravans reach further.'));
    box.appendChild(s);
  }

  // what this people believes, its feasts and shrine keepers, and all the faiths of the world
  function faiths(v, box) {
    const F = v.faiths;
    if (!F) return;
    const s = section(`What the ${v.name} believe`);
    const g = el('div', 'e-facts');
    const fact = (k, val, bad) => {
      const d = el('div');
      d.append(el('span', 'muted', k), el('b', bad ? 'e-short' : '', val));
      g.appendChild(d);
    };
    fact('They pray first to', F.name ? `${F.god} · ${F.name}` : F.god);
    fact(`${F.god[0].toUpperCase() + F.god.slice(1)} is`, F.trustWord, F.trust < 45);
    if (F.helps) fact('Asked for help against', F.helps.join(' and '));
    if (F.others.length) fact(F.name ? 'The old gods, half remembered' : 'Also honoured', F.others.join(', '));
    if (F.woe) fact('The last trouble held against the god', `${F.woe.what}, ${F.woe.years ? `${F.woe.years} year${F.woe.years > 1 ? 's' : ''} ago` : 'this year'}`);
    if (F.turned) fact('Turned to another god', F.turned === 1 ? 'once' : `${F.turned} times`);
    for (const q of F.stance) fact(q.ban ? 'Forbidden here' : 'Let be', `${q.name}${q.dead ? ` · ${q.dead} put to death` : ''}`, q.ban);
    s.appendChild(g);
    s.appendChild(table(['Feast', 'Season', ''], F.feasts.map((f) => [f.name[0].toUpperCase() + f.name.slice(1), f.season, `${f.great ? 'the greatest of their year' : ''}${f.now ? `${f.great ? ' · ' : ''}being held now` : ''}`])));
    if (F.keepers.length) s.appendChild(el('p', 'muted small-text', `Shrine keepers: ${F.keepers.slice(0, 12).map((k) => `${k.name} (${k.place})`).join(', ')}${F.keepers.length > 12 ? ` and ${F.keepers.length - 12} more` : ''}.`));
    s.appendChild(el('p', 'muted small-text', 'A people judges its god by how its troubles end. A god blamed for deaths gets a great offering first; if that does not help, the people turns to another god, often one its neighbours do well by, and keeps the old one in second place. To the great feast the neighbours are asked, and peoples who eat together are slower to quarrel.'));
    box.appendChild(s);
    const w = section('The faiths of the world');
    w.appendChild(table(['Faith', 'Followers', 'Held by', 'Holy places'], F.world.map((f) => [
      f.old ? f.name : `${f.name}, to ${f.god}. Preached by ${f.prophet}${f.home ? ` in ${f.home}` : ''}, ${f.years ? `${f.years} years ago` : 'this year'}${f.martyrs ? ` · ${f.martyrs} martyr${f.martyrs > 1 ? 's' : ''}` : ''}`,
      `${f.people.toLocaleString()}\u00a0(${f.share}%)`, f.peoples.length ? f.peoples.map((n) => `the ${n}`).join(', ') : 'no ruler', f.holy.join(', ') || '·',
    ])));
    w.appendChild(el('p', 'muted small-text', 'Late in the age of temples prophets may preach new faiths. A ruler lets a new faith be or forbids it; those who die for it are remembered, and those who flee carry it further.'));
    box.appendChild(w);
  }

  // The long explanations: the first sentence stays in sight and a click unfolds the rest. What was unfolded
  // stays so while the numbers are refreshed.
  const unfolded = new Set();
  function fold(box) {
    let n = 0;
    for (const p of box.querySelectorAll('p.small-text.muted')) {
      const key = `${tab}${n++}`, text = p.textContent, cut = text.search(/[.:] (?=[A-Z])/) + 1;
      if (text.length < 260 || cut < 1) continue;
      const rest = el('span', 'more-text', text.slice(cut)), b = el('button', 'more-btn');
      const set = (on) => {
        p.classList.toggle('open', on);
        b.textContent = on ? 'Less' : 'Read more';
        on ? unfolded.add(key) : unfolded.delete(key);
      };
      p.classList.add('fold');
      p.textContent = text.slice(0, cut);
      p.append(rest, ' ', b);
      b.addEventListener('click', () => set(!p.classList.contains('open')));
      set(unfolded.has(key));
    }
  }

  // while the mouse is held down or some text is marked the page is left alone, or a click would be lost with
  // the button under it
  let held = false;
  $('econ').addEventListener('pointerdown', () => (held = true));
  for (const k of ['pointerup', 'pointercancel']) window.addEventListener(k, () => (held = false));
  const busy = () => held || (!getSelection().isCollapsed && $('econBody').contains(getSelection().anchorNode));

  async function refresh() {
    const v = await window.tribe.economy(clan);
    if (!v) return;
    clan = v.clan;
    const tabs = $('econClans');
    tabs.innerHTML = '';
    if (v.clans.length > 1) {
      tabs.appendChild(el('span', 'muted', 'Tribe group'));
      for (const c of v.clans) {
        const b = el('button', 'small clan-tab' + (c.id === v.clan ? ' on' : ''), c.name);
        const d = el('i', 'dot');
        d.style.background = c.color;
        b.prepend(d);
        b.addEventListener('click', () => {
          clan = c.id;
          openTown = null;
          refresh();
        });
        tabs.appendChild(b);
      }
    }
    for (const b of document.querySelectorAll('#econTabs button')) b.classList.toggle('on', b.dataset.t === tab);
    const box = $('econBody');
    const scroll = box.scrollTop;
    box.innerHTML = '';
    ({ people, towns, country, faiths })[tab](v, box);
    fold(box);
    box.scrollTop = scroll;
  }
  function open() {
    $('econ').classList.remove('hidden');
    refresh();
    clearInterval(timer);
    timer = setInterval(() => busy() || refresh(), 2000);
  }
  function close() {
    $('econ').classList.add('hidden');
    clearInterval(timer);
  }
  for (const b of document.querySelectorAll('#econTabs button'))
    b.addEventListener('click', () => {
      tab = b.dataset.t;
      refresh();
    });
  $('econClose').addEventListener('click', close);
  $('econ').addEventListener('click', (e) => e.target === $('econ') && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('econ').classList.contains('hidden') && close());
  return { open, close };
})();
