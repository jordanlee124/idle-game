// How a people stands with every other it knows of: the "Neighbours" part of the economy screen's People tab.
const Diplomacy = (() => {
  const STAND = { war: 'At war', lord: 'Their overlord', subject: 'Pays them tribute', ally: 'Allies', hostile: 'Close to blows', sworn: 'Sworn peace', wary: 'Wary', calm: 'Quiet' };
  const COL = { war: '#e06a5a', lord: '#e0a060', subject: '#c9a640', ally: '#8fc47a', hostile: '#e0a060', sworn: '#6fb0c4', wary: '#b8a878', calm: '#8a8a80' };
  const WHY = { marriage: 'by marriage', league: 'in a league', old: 'an old marriage', pact: 'sworn against a common enemy' };
  const yrs = (n) => (n === 1 ? '1 year' : `${n} years`);
  const grudge = (v) => (v >= 1.5 ? 'deep' : v >= 0.7 ? 'bitter' : 'some');
  const errand = (e) =>
    ({
      demand: 'with a demand: give way, or war',
      settle: 'to settle a quarrel',
      renew: 'to swear the peace again',
      pact: `to swear friendship against the ${e.foe}`,
      aid: `to call for help against the ${e.foe}`,
      mediate: `to speak for peace with the ${e.foe}`,
    })[e.goal];
  function between(o) {
    const out = [];
    if (o.kind === 'war') out.push(o.mainly ? `${yrs(o.years)}, fighting beside the ${o.mainly}` : yrs(o.years));
    if (o.kind === 'ally') out.push(WHY[o.why] || 'sworn friends');
    if (o.sworn) out.push(`oath runs ${yrs(o.sworn)} more${o.times > 1 ? `, sworn ${o.times} times` : ''}`);
    if (o.wed && o.why !== 'marriage') out.push('joined by marriage');
    if (o.demand) out.push(o.demand.state === 'sent' ? (o.demand.mine ? 'waiting for an answer to a demand' : 'a demand is on its way') : o.demand.mine ? 'their demand was refused' : 'refused a demand from them');
    if (o.given.length) out.push(`${o.given.join(' and ')} lives there as a pledge`);
    if (o.taken.length) out.push(`${o.taken.join(' and ')} is held here as a pledge`);
    return out.join(' · ');
  }
  function build(D, { el, table, section }) {
    if (!D || !D.others.length) return null;
    const s = section('Neighbours', `${D.say} (${D.word} in 100)`);
    s.appendChild(
      table(
        ['People', 'How they stand', 'Between them', 'Old wrongs', 'Their word'],
        D.others.map((o) => {
          const who = el('span', '', `the ${o.name}`), stand = el('span', '', STAND[o.kind]);
          stand.style.color = COL[o.kind];
          const g = [o.ours >= 0.2 ? `${grudge(o.ours)} here` : '', o.theirs >= 0.2 ? `${grudge(o.theirs)} there` : ''].filter(Boolean).join(', ');
          return [who, stand, between(o) || '·', g || '·', o.word || 'no chief to swear'];
        }),
      ),
    );
    for (const e of D.envoys) s.appendChild(el('p', 'small-text', e.home ? `${e.name} has spoken to the ${e.to} for the ${e.from} and is on the road home.` : `${e.name} is on the road from the ${e.from} to the ${e.to}, ${errand(e)}.`));
    if (D.deeds.length) s.appendChild(table(['Year', 'What is remembered of their word'], D.deeds.map((d) => {
      const t = el('span', d.good ? '' : 'e-short', d.text[0].toUpperCase() + d.text.slice(1));
      return [d.year, t];
    })));
    s.appendChild(el('p', 'muted small-text', "Rulers speak to each other through envoys, who walk to the other seat and back. Before most wars an envoy brings a demand, and a weak people may bow or pay rather than fight. A sworn peace holds until it runs out and may be sworn again, but a greedy or bold ruler may break it. A people attacked calls on its allies and its overlord: they may go to war beside it, or find a reason not to. A beaten ruler may have to give a child as a pledge for the peace. Everyone remembers who kept their word, and few swear with those who did not."));
    return s;
  }
  return { build };
})();
