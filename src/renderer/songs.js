// The "Songs and art" screen: each people's emblem, pattern and colours, the songs it sings (with what
// really happened beside what the song says), and the stones and painted rocks it has left behind.
const Songs = (() => {
  const $ = (id) => document.getElementById(id);
  let clan = 0, timer = null, last = '';
  const open_ = new Set(); // songs opened to be read
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function picture(w, h, cls, draw) {
    const c = el('canvas', cls), r = window.devicePixelRatio || 1;
    c.width = Math.round(w * r);
    c.height = Math.round(h * r);
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    const g = c.getContext('2d');
    g.scale(r, r);
    draw(g);
    return c;
  }
  const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  function show(x, y) {
    close();
    TribeMap.zoomTo(30, x + 0.5, y + 0.5);
  }
  function whence(g, d) {
    if (g.by === 'learned') return `Learned from the ${g.from} · made by ${g.maker} of the ${g.of}, year ${g.year}`;
    if (g.by === 'brought') return `Brought from the old home among the ${g.from} · made by ${g.maker}, year ${g.year}`;
    return `Made by ${g.maker}, year ${g.year}`;
  }
  function songCard(g, d) {
    const c = el('div', `sg-song${g.sad ? ' sad' : ''}`), key = `${d.clan}|${g.title}`;
    const head = el('button', 'sg-head');
    head.append(el('b', '', g.title), el('span', `sg-state${g.written ? ' written' : ''}`, g.state));
    const body = el('div', 'sg-in');
    const v = el('div', 'sg-verse');
    for (const l of g.verse) v.appendChild(el('p', '', l));
    const t = el('div', 'sg-truth');
    t.append(el('span', '', `What happened, year ${g.when}`), el('p', '', g.truth));
    body.append(v, t);
    const foot = el('div', 'sg-foot muted', whence(g, d) + (g.also.length ? ` · also sung by the ${andList(g.also)}` : ''));
    c.append(head, body, foot);
    c.classList.toggle('shut', !open_.has(key));
    head.addEventListener('click', () => {
      if (open_.has(key)) open_.delete(key);
      else open_.add(key);
      c.classList.toggle('shut', !open_.has(key));
    });
    return c;
  }
  function placeRow(title, text, x, y) {
    const r = el('div', 'sg-place'), t = el('div');
    t.append(el('b', '', title), el('span', 'muted', text));
    const b = el('button', 'small ghost', 'Show');
    b.title = 'Go there on the map';
    b.addEventListener('click', () => show(x, y));
    r.append(t, b);
    return r;
  }
  const monRow = (m, by) => placeRow(m.name, `For ${m.about}${by ? `, by the ${m.by}` : ''} · ${m.years < 1 ? 'new' : `${m.years} years old`}${m.down ? ' · thrown down' : ''}${m.empty ? ' · the place is empty now' : ''}${m.lore ? ` · people now say it is ${m.lore}` : ''}`, m.x, m.y);
  function draw(d) {
    const tabs = $('songsClans'), body = $('songsBody'), top = body.scrollTop;
    tabs.innerHTML = '';
    body.innerHTML = '';
    for (const k of d.clans) {
      const b = el('button', `clan-tab${k.id === d.clan ? ' on' : ''}`);
      b.append(picture(16, 16, '', (g) => CultureArt.badge(g, k.art, 8, 8, 6.8)), el('span', '', k.name + (k.mine ? ' (yours)' : '')));
      b.addEventListener('click', () => {
        clan = k.id;
        last = '';
        $('songsBody').scrollTop = 0;
        refresh();
      });
      tabs.appendChild(b);
    }
    if (!d.name) {
      body.appendChild(el('p', 'muted', 'Nobody is left to sing.'));
      return;
    }
    // the art
    const a = d.art, art = el('div', 'sg-art');
    art.appendChild(picture(96, 96, '', (g) => CultureArt.badge(g, a, 48, 48, 41)));
    const side = el('div', 'sg-side');
    side.appendChild(picture(520, 44, 'sg-band', (g) => CultureArt.band(g, a, 0, 0, 520, 44)));
    side.appendChild(el('p', '', `Their sign is ${a.motif}. They paint and weave ${a.bandName}, in ${andList(a.cols.map((c) => c.name))}.`));
    const kin = [];
    if (a.from) kin.push(`They came from the ${a.from}, and kept the ${a.kept}.`);
    if (a.kin.length) kin.push(`The ${andList(a.kin)} ${a.kin.length === 1 ? 'wears' : 'wear'} the same sign.`);
    for (const n of a.notes) kin.push(`In year ${n[0]} they ${n[1]}.`);
    if (kin.length) side.appendChild(el('p', 'muted', kin.join(' ')));
    art.appendChild(side);
    body.appendChild(art);
    // the songs
    const h = el('h3', 'h-ev-head', 'Songs ');
    h.appendChild(el('span', 'muted', d.songs.length ? `· ${d.form}, to ${d.play}` : ''));
    body.appendChild(h);
    if (!d.songs.length) body.appendChild(el('p', 'muted', d.stories ? 'No songs yet. The first is usually about where they came from.' : 'They have no songs yet. Songs come with Storytelling.'));
    const list = el('div', 'sg-songs');
    if (d.songs.length && ![...open_].some((k) => k.startsWith(`${d.clan}|`))) open_.add(`${d.clan}|${d.songs[0].title}`);
    for (const g of d.songs) list.appendChild(songCard(g, d));
    body.appendChild(list);
    if (d.lostSongs.length) body.appendChild(el('p', 'muted sg-lost', `Forgotten: ${d.lostSongs.map((l) => `"${l.title}" (year ${l.year}${l.heard ? `, still sung by the ${l.heard}` : ''})`).join(', ')}${d.lost > d.lostSongs.length ? ` and ${d.lost - d.lostSongs.length} before them` : ''}.`));
    // what they left on the land
    if (d.monuments.length) {
      body.appendChild(el('h3', 'h-ev-head', 'Monuments'));
      for (const m of d.monuments) body.appendChild(monRow(m, false));
    }
    if (d.paint.length) {
      body.appendChild(el('h3', 'h-ev-head', 'Painted rocks'));
      for (const p of d.paint) body.appendChild(placeRow(`${p.what[0].toUpperCase()}${p.what.slice(1)}`, `Painted by ${p.who} near ${p.near}, year ${p.year}`, p.x, p.y));
    }
    if (d.others.length) {
      body.appendChild(el('h3', 'h-ev-head', 'Left by peoples who are gone'));
      for (const m of d.others) body.appendChild(monRow(m, true));
    }
    body.scrollTop = top;
  }
  async function refresh() {
    const d = await window.tribe.culture(clan);
    const key = JSON.stringify(d);
    if (key === last) return; // nothing new: leave the page as it is being read
    last = key;
    clan = d.clan;
    draw(d);
  }
  function open() {
    $('songs').classList.remove('hidden');
    last = '';
    refresh();
    clearInterval(timer);
    timer = setInterval(refresh, 10000);
  }
  function close() {
    $('songs').classList.add('hidden');
    clearInterval(timer);
  }
  $('songsClose').addEventListener('click', close);
  $('songs').addEventListener('click', (e) => e.target === $('songs') && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('songs').classList.contains('hidden') && close());
  return { open, close };
})();
