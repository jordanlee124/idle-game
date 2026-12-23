// The history screen: how many people there were each day, the ages the world passed through,
// what people died of, and the turning points (wars, plagues, rulers, new peoples).
const History = (() => {
  const $ = (id) => document.getElementById(id);
  // validated against the dark panel (dataviz validator: CVD and contrast pass)
  const CAUSE = [
    ['sick', 'Sickness', '#338ced', 8],
    ['war', 'War', '#e76624', 7],
    ['hunger', 'Hunger and cold', '#00a888', 9],
    ['other', 'Age and other', '#5c5448', -1],
  ];
  // when several bunch up on the graph, the first of these is the one drawn
  const RANK = ['age', 'war', 'plague', 'famine', 'rule', 'unrest', 'legend', 'build', 'mile', 'found', 'land', 'move'];
  const MARK_NAME = { age: 'New age', war: 'War and conquest', plague: 'Plague', famine: 'Famine', rule: 'Rulers and peoples', found: 'Settling', unrest: 'Unrest', land: 'Disasters and failing land', move: 'Refugees', build: 'Great works', legend: 'Heroes and legends', mile: 'Milestone' };
  let data = null, range = 0, timer = null, hoverX = null, only = null;

  const css = (k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
  function canvas(id) {
    const c = $(id);
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
    }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    return { g, w: r.width, h: r.height };
  }
  const nice = (v) => {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, v))));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  };
  function view() {
    const days = data.days;
    if (!range) return days;
    const from = data.today - range;
    return days.filter((d) => d[0] >= from);
  }
  const PAD = { l: 44, r: 14 }, SLOT = 18;
  const MARK_COL = { war: '#e8856a', plague: '#7fb2ec', famine: '#5fc4a8', rule: '#e8c878', legend: '#e8c878', mile: '#e8c878' };
  const xOf = (d, w, d0, d1) => PAD.l + ((d - d0) / Math.max(1, d1 - d0)) * (w - PAD.l - PAD.r);

  function drawPeople(days, d0, d1) {
    const { g, w, h } = canvas('hPop');
    const top = 26, bot = h - 20;
    const max = nice(Math.max(10, ...days.map((d) => d[1])) * 1.05);
    const y = (v) => bot - (v / max) * (bot - top);
    const muted = css('--muted'), line = css('--line'), text = css('--text'), accent = css('--accent');
    // the ages as faint bands, named at the top
    let start = 0;
    for (let i = 1; i <= days.length; i++) {
      if (i < days.length && days[i][4] === days[start][4]) continue;
      const x0 = xOf(days[start][0], w, d0, d1), x1 = xOf(i < days.length ? days[i][0] : d1, w, d0, d1);
      g.fillStyle = days[start][4] % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0)';
      g.fillRect(x0, top, x1 - x0, bot - top);
      if (x1 - x0 > 60) {
        g.fillStyle = muted;
        g.font = '11px system-ui, sans-serif';
        g.fillText(`${data.eras[days[start][4]]} age`, x0 + 6, top + 13);
      }
      start = i;
    }
    // grid and axis
    g.strokeStyle = line;
    g.fillStyle = muted;
    g.font = '11px system-ui, sans-serif';
    g.lineWidth = 1;
    g.textAlign = 'right';
    for (let k = 0; k <= 4; k++) {
      const v = (max / 4) * k, yy = Math.round(y(v)) + 0.5;
      g.globalAlpha = k ? 0.5 : 1;
      g.beginPath();
      g.moveTo(PAD.l, yy);
      g.lineTo(w - PAD.r, yy);
      g.stroke();
      g.globalAlpha = 1;
      g.fillText(Math.round(v).toLocaleString(), PAD.l - 6, yy + 4);
    }
    g.textAlign = 'left';
    dayAxis(g, w, h - 4, d0, d1, muted);
    if (!days.length) return;
    // the people line, with a soft fill under it
    g.beginPath();
    days.forEach((d, i) => (i ? g.lineTo(xOf(d[0], w, d0, d1), y(d[1])) : g.moveTo(xOf(d[0], w, d0, d1), y(d[1]))));
    g.lineWidth = 2;
    g.strokeStyle = accent;
    g.lineJoin = 'round';
    g.stroke();
    g.lineTo(xOf(days[days.length - 1][0], w, d0, d1), bot);
    g.lineTo(xOf(days[0][0], w, d0, d1), bot);
    g.closePath();
    g.fillStyle = 'rgba(240,166,58,0.12)';
    g.fill();
    // turning points as markers along the top edge, one to a slot, and a line down the graph where an age began
    const slots = new Map();
    for (const m of data.marks) {
      if (m[0] < d0 || m[0] > d1 || (only && m[1] !== only)) continue;
      const x = xOf(m[0], w, d0, d1), k = Math.floor((x - PAD.l) / SLOT), was = slots.get(k);
      if (!was || RANK.indexOf(m[1]) < RANK.indexOf(was)) slots.set(k, m[1]);
      if (m[1] !== 'age') continue;
      g.strokeStyle = 'rgba(236,228,214,0.22)';
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, top);
      g.lineTo(Math.round(x) + 0.5, bot);
      g.stroke();
    }
    for (const [k, kind] of slots) Ico.draw(g, Ico.MARK[kind] || 'dot', PAD.l + (k + 0.5) * SLOT, 11, 14, kind === 'age' ? accent : MARK_COL[kind] || muted);
    g.textAlign = 'left';
    if (hoverX != null) crosshair(g, hoverX, top, bot);
  }
  function dayAxis(g, w, yText, d0, d1, muted) {
    const span = d1 - d0;
    const step = nice(span / 6);
    g.fillStyle = muted;
    g.textAlign = 'center';
    for (let d = Math.ceil(d0 / step) * step; d <= d1; d += step) {
      const x = xOf(d, w, d0, d1);
      g.textAlign = x > w - 40 ? 'right' : 'center';
      g.fillText(`Day ${d.toLocaleString()}`, Math.min(x, w - 2), yText);
    }
    g.textAlign = 'left';
  }
  function crosshair(g, x, top, bot) {
    g.strokeStyle = 'rgba(236,228,214,0.55)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, top);
    g.lineTo(Math.round(x) + 0.5, bot);
    g.stroke();
  }
  // deaths a day, stacked by cause, gathered into columns a few pixels wide
  function binsOf(days, w, d0, d1) {
    const cols = Math.max(1, Math.floor((w - PAD.l - PAD.r) / 6));
    const per = Math.max(1, Math.ceil((d1 - d0 + 1) / cols));
    const bins = new Map();
    for (const d of days) {
      const k = Math.floor((d[0] - d0) / per);
      const b = bins.get(k) || { d: d0 + k * per, n: 0, sick: 0, war: 0, hunger: 0, other: 0 };
      b.n++;
      b.sick += d[8];
      b.war += d[7];
      b.hunger += d[9];
      b.other += Math.max(0, d[6] - d[7] - d[8] - d[9]);
      bins.set(k, b);
    }
    return { per, bins: [...bins.values()] };
  }
  function drawDeaths(days, d0, d1) {
    const { g, w, h } = canvas('hDeath');
    const top = 8, bot = h - 20;
    const { per, bins } = binsOf(days, w, d0, d1);
    const tot = (b) => (b.sick + b.war + b.hunger + b.other) / b.n;
    const max = nice(Math.max(1, ...bins.map(tot)) * 1.05);
    const y = (v) => bot - (v / max) * (bot - top);
    const muted = css('--muted'), line = css('--line');
    g.strokeStyle = line;
    g.fillStyle = muted;
    g.font = '11px system-ui, sans-serif';
    g.textAlign = 'right';
    for (let k = 0; k <= 2; k++) {
      const v = (max / 2) * k, yy = Math.round(y(v)) + 0.5;
      g.globalAlpha = k ? 0.5 : 1;
      g.beginPath();
      g.moveTo(PAD.l, yy);
      g.lineTo(w - PAD.r, yy);
      g.stroke();
      g.globalAlpha = 1;
      g.fillText(v % 1 ? v.toFixed(1) : String(v), PAD.l - 6, yy + 4);
    }
    g.textAlign = 'left';
    dayAxis(g, w, h - 4, d0, d1, muted);
    const bw = Math.max(1, xOf(d0 + per, w, d0, d1) - xOf(d0, w, d0, d1) - 2);
    const right = w - PAD.r;
    for (const b of bins) {
      const x = xOf(b.d, w, d0, d1);
      const bwi = Math.min(bw, right - x);
      let acc = 0;
      for (const [k, , col] of CAUSE) {
        const v = b[k] / b.n;
        if (v <= 0) continue;
        const y0 = y(acc), y1 = y(acc + v);
        g.fillStyle = col;
        g.fillRect(x, y1 + (acc ? 1 : 0), bwi, Math.max(1, y0 - y1 - (acc ? 1 : 0))); // a hair of gap between causes
        acc += v;
      }
    }
    if (hoverX != null) crosshair(g, hoverX, top, bot);
    return per;
  }
  function legend(per) {
    const box = $('hKey');
    box.innerHTML = '';
    for (const [, name, col] of CAUSE) {
      const s = document.createElement('span');
      const dot = document.createElement('b');
      dot.style.background = col;
      s.append(dot, name);
      box.appendChild(s);
    }
    $('hDeathNote').textContent = per > 1 ? `Deaths a day, averaged over ${per} days per column` : 'Deaths a day';
  }
  function tip(days, d0, d1) {
    const t = $('hTip');
    if (hoverX == null || !days.length) return t.classList.add('hidden');
    const w = $('hPop').getBoundingClientRect().width;
    const day = d0 + ((hoverX - PAD.l) / (w - PAD.l - PAD.r)) * (d1 - d0);
    let best = days[0];
    for (const d of days) if (Math.abs(d[0] - day) < Math.abs(best[0] - day)) best = d;
    const near = data.marks.filter((m) => (!only || m[1] === only) && Math.abs(xOf(m[0], w, d0, d1) - hoverX) < SLOT / 2).slice(-4);
    const lines = [
      [`Day ${best[0].toLocaleString()}`, `${data.eras[best[4]]} age`],
      ['People', best[1].toLocaleString()],
      ['Places', `${best[2]} in ${best[3]} tribe group${best[3] === 1 ? '' : 's'}`],
      ['Born · died', `${best[5]} · ${best[6]}`],
    ];
    if (best[7] || best[8] || best[9]) lines.push(['Of which', [best[8] && `${best[8]} sickness`, best[7] && `${best[7]} war`, best[9] && `${best[9]} hunger and cold`].filter(Boolean).join(', ')]);
    t.innerHTML = '';
    for (const [a, b] of lines) {
      const r = document.createElement('div');
      const k = document.createElement('span');
      const v = document.createElement('b');
      k.textContent = a;
      v.textContent = b;
      r.append(k, v);
      t.appendChild(r);
    }
    for (const m of near) {
      const r = document.createElement('div');
      r.className = 'h-tip-mark';
      r.append(Ico.el(Ico.MARK[m[1]]), m[2]);
      t.appendChild(r);
    }
    t.classList.remove('hidden');
    const box = $('hCharts').getBoundingClientRect();
    t.style.left = (hoverX > box.width / 2 ? hoverX - 256 : hoverX + 16) + 'px'; // on the side away from the newest days
  }
  // the kinds of turning point there have been: click one to list and mark only those
  function kinds() {
    const box = $('hKinds'), n = {};
    for (const m of data.marks) n[m[1]] = (n[m[1]] || 0) + 1;
    if (only && !n[only]) only = null;
    box.innerHTML = '';
    const chip = (k, name, count) => {
      const b = el('button', `h-kind${only === k ? ' on' : ''}`);
      if (k) b.append(Ico.el(Ico.MARK[k], `m-${k}`));
      b.append(name, el('span', null, count.toLocaleString()));
      b.addEventListener('click', () => {
        only = only === k ? null : k;
        draw();
        events();
      });
      box.appendChild(b);
    };
    if (data.marks.length) chip(null, 'All', data.marks.length);
    for (const k of RANK) if (n[k]) chip(k, MARK_NAME[k], n[k]);
  }
  function events() {
    const box = $('hEvents');
    box.innerHTML = '';
    kinds();
    const list = data.marks.filter((m) => !only || m[1] === only).reverse();
    if (!list.length) box.textContent = 'Nothing yet. Wars, plagues, famines, rulers and new ages will be listed here as they happen.';
    for (const m of list) {
      const r = document.createElement('div');
      const d = document.createElement('span');
      d.textContent = `Day ${m[0].toLocaleString()}`;
      const i = document.createElement('i');
      i.appendChild(Ico.el(Ico.MARK[m[1]], `m-${m[1]}`));
      i.title = MARK_NAME[m[1]] || '';
      const tx = document.createElement('b');
      tx.textContent = m[2];
      r.append(d, i, tx);
      box.appendChild(r);
    }
  }
  function legends() {
    const box = $('hLegends');
    box.innerHTML = '';
    const list = (data.legends || []).slice(0, 12);
    $('hLegHead').classList.toggle('hidden', !list.length);
    for (const L of list) {
      const r = document.createElement('div');
      const d = document.createElement('span');
      d.textContent = `Day ${L.day.toLocaleString()}`;
      const i = document.createElement('i');
      i.appendChild(Ico.el('legend', 'm-legend'));
      const tx = document.createElement('b');
      tx.textContent = `${L.name}, of the ${L.people}: ${{ warrior: `a warrior, first into the fight at ${L.at}`, defender: `held ${L.at} against raiders`, conqueror: `took ${L.at}`, ruler: 'a long reign', old: 'lived to a great age' }[L.kind]}${L.told ? ' · the songs have grown' : ''}`;
      r.append(d, i, tx);
      box.appendChild(r);
    }
  }
  // every goal by kind: those reached, with the day and what the world was like then, and the next in each line
  function miles() {
    const box = $('hMiles'), M = data.miles;
    box.innerHTML = '';
    if (!M) return;
    $('hMileCount').textContent = `· ${M.done.length} of ${M.total} reached · times are at 1× speed, going by the last few weeks`;
    for (const name of [...new Set(M.done.concat(M.next).map((m) => m.group))].sort((a, b) => GROUPS.indexOf(a) - GROUPS.indexOf(b))) {
      const g = el('div', 'grp');
      g.appendChild(el('h4', null, name));
      for (const m of M.done.filter((q) => q.group === name)) {
        const r = el('div', m.day ? 'got' : 'got old');
        r.append(el('b', null, m.name), el('span', null, m.year ? `Year ${m.year.toLocaleString()}` : 'Before records'));
        r.firstChild.prepend(Ico.el('star'));
        if (m.then) r.append(el('small', null, thenLine(m.then)));
        r.title = `${m.say[0].toUpperCase() + m.say.slice(1)}${m.day ? ` · day ${m.day.toLocaleString()}` : ''}`;
        g.appendChild(r);
      }
      for (const m of M.next.filter((q) => q.group === name)) g.appendChild(goalRow(m));
      box.appendChild(g);
    }
  }
  const GROUPS = ['People', 'Places', 'Learning', 'Rule and peace', 'Faith and memory'];
  function thenLine(t) {
    const bits = [`${t.pop.toLocaleString()} people in ${t.places} place${t.places === 1 ? '' : 's'}`, `${t.age} age`];
    if (t.top) bits.push(`largest ${t.top[0]}, ${t.top[1]}`);
    if (t.ruler) bits.push(`under ${t.ruler}`);
    return bits.join(' · ');
  }
  function draw() {
    if (!data || $('hist').classList.contains('hidden')) return;
    const days = view();
    const d0 = days.length ? days[0][0] : data.today - 1, d1 = Math.max(d0 + 1, days.length ? days[days.length - 1][0] + 1 : data.today); // each day spans [d, d + 1)
    drawPeople(days, d0, d1);
    legend(drawDeaths(days, d0, d1));
    tip(days, d0, d1);
    $('hSince').textContent = data.days.length ? `Kept since day ${data.since.toLocaleString()}` : 'The first day is still under way';
    $('hEmpty').classList.toggle('hidden', days.length > 1);
  }
  async function refresh() {
    data = await window.tribe.history();
    draw();
    events();
    miles();
    legends();
  }
  function open(at) {
    $('hist').classList.remove('hidden');
    refresh().then(() => at === 'miles' && $('hMileHead').scrollIntoView());
    clearInterval(timer);
    timer = setInterval(refresh, 10000);
  }
  function close() {
    $('hist').classList.add('hidden');
    clearInterval(timer);
  }
  for (const b of document.querySelectorAll('#hRange button'))
    b.addEventListener('click', () => {
      range = Number(b.dataset.r);
      for (const o of document.querySelectorAll('#hRange button')) o.classList.toggle('on', o === b);
      draw();
    });
  const move = (e) => {
    const r = $('hPop').getBoundingClientRect();
    const x = e.clientX - r.left;
    hoverX = x >= PAD.l && x <= r.width - PAD.r ? x : null;
    draw();
  };
  for (const id of ['hPop', 'hDeath']) {
    $(id).addEventListener('mousemove', move);
    $(id).addEventListener('mouseleave', () => {
      hoverX = null;
      draw();
    });
  }
  window.addEventListener('resize', draw);
  $('histClose').addEventListener('click', close);
  $('hist').addEventListener('click', (e) => e.target === $('hist') && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('hist').classList.contains('hidden') && close());
  return { open, close };
})();
