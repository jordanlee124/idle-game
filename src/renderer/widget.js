const $ = (id) => document.getElementById(id);

// Big moments (a new age, a plague, a famine, a conquest, a new ruler or people, a riot or uprising) flash the widget
// and stay on its second line for a minute and a half; a battle under way shows while it lasts.
const SHOW_MS = 90000;
let seenTick = null, alertAt = 0, alertNow = null;
function alertLine(snap) {
  const a = snap.alert;
  const t = a ? a[3] || 0 : 0; // marks kept before v0.49 have no tick
  if (a && seenTick === null) seenTick = t; // what happened before the widget opened is old news
  if (a && t > seenTick) {
    seenTick = t;
    alertNow = { kind: a[1], text: a[2] };
    alertAt = Date.now();
    document.body.classList.remove('w-flash');
    void document.body.offsetWidth; // restart the animation
    document.body.classList.add('w-flash');
  }
  return alertNow && Date.now() - alertAt < SHOW_MS ? alertNow : null;
}
function battleLine(snap) {
  const r = (snap.raids || []).find((x) => x[2]);
  if (!r) return null;
  const name = (id) => (snap.settlements.find((t) => t.id === id) || {}).name || 'a village';
  if (r[3] === 2) return { kind: 'war', text: `The army of ${name(r[0])} is besieging ${name(r[1])}` };
  return { kind: 'war', text: r[3] === 1 ? `Armies are fighting at ${name(r[1])}` : `Raiders from ${name(r[0])} are fighting at ${name(r[1])}` };
}

function render(snap) {
  if (!snap) return;
  $('pop').textContent = snap.pop.toLocaleString();
  $('faith').textContent = Math.floor(snap.faith).toLocaleString();
  $('dot').classList.toggle('on', snap.upgrades.some((u) => u.ok || u.gifts));
  const e = [...snap.log].reverse().find((x) => x.kind !== 'tally') || snap.log[snap.log.length - 1];
  const line = alertLine(snap) || battleLine(snap);
  const said = line ? line.text : e ? e.text : '', key = `${line ? line.kind : ''}|${said}`;
  if ($('event').dataset.key !== key) {
    $('event').dataset.key = key;
    $('event').textContent = $('event').title = said;
    if (line) $('event').prepend(Ico.el(Ico.MARK[line.kind]));
  }
  $('event').className = 'w-event' + (line ? ` w-alert w-${line.kind}` : '');
  // the milestone nearest to being reached: its name, and a thin bar along the bottom
  const g = snap.ahead && snap.ahead.next[0];
  $('wnext').classList.toggle('hidden', !g);
  $('wgoal').textContent = g ? `Next: ${g.name} · ${goalEta(g) || goalCount(g)}` : '';
  if (g) {
    $('wbar').style.width = `${Math.round(g.f * 100)}%`;
  }
  $('fire').classList.toggle('night', snap.night);
  $('wspeed').textContent = snap.speed === 0 ? 'paused' : snap.speed > 1 ? `${snap.speed}×` : '';
}

$('open').addEventListener('click', () => window.tribe.openMain());
window.tribe.onState(render);
window.tribe.get().then(({ snap }) => render(snap));
