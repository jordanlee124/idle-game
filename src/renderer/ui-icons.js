// The icons of the menus: one hand and one line weight for all of them, so every screen reads the same on every
// computer (emoji and symbol letters look different from one to the next). Drawn on a 24 x 24 grid.
// Ico.el(name) gives an element that takes the colour of the text round it, Ico.draw paints one on a canvas, and
// <i data-ico="name"></i> in the page is filled in when the page loads.
const Ico = (() => {
  // each: lines, then (after a |) shapes to fill
  const P = {
    // goods
    food: 'M12 21V8M12 8c-2-1-2-4 0-5 2 1 2 4 0 5zM12 13c-3 0-4-2-4-4 3 0 4 2 4 4zM12 13c3 0 4-2 4-4-3 0-4 2-4 4zM12 18c-3 0-4-2-4-4 3 0 4 2 4 4zM12 18c3 0 4-2 4-4-3 0-4 2-4 4z',
    wood: 'M7 8h11c2 0 3 2 3 4s-1 4-3 4H7M7 8c-2 0-4 2-4 4s2 4 4 4 3-2 3-4-1-4-3-4zM7 11.500v1M14 11h3M13 13.500h2',
    tools: 'M14 6l4 4M12.500 7.500l4-4 4 4-4 4zM14 10L4.500 19.500',
    hides: 'M8 4l4 2 4-2 1 4 3 2-2 4 1 5-4-1-3 2-3-2-4 1 1-5-2-4 3-2z',
    clothes: 'M9 4L4 7l2 4 2-1v10h8V10l2 1 2-4-5-3c-1 2-5 2-6 0z',
    pots: 'M8 4h8M9 4c0 3-4 4-4 9 0 4 3 7 7 7s7-3 7-7c0-5-4-6-4-9M5.500 11h13',
    ore: 'M4 15l4-8 6-2 6 6-2 7-8 2zM8 7l3 6 9-2M11 13l-1 7',
    stone: 'M3 18l2-8 6-4 7 2 3 7-2 3zM5 10l6 3 7-5M11 13v5',
    tin: 'M6 9h12l3 8H3zM6 9l2-3h8l2 3',
    salt: 'M12 3l5 5-5 5-5-5zM6 13l3.500 3.500L6 20l-3.500-3.500zM18 13l3.500 3.500L18 20l-3.500-3.500z',
    amber: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11zM10 14h4M12 12v4',
    dye: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11zM9 14c0 2 1 3 3 3',
    horses: 'M7 20H4.500C5 16 4 14 4 10a8 8 0 0 1 16 0c0 4-1 6-.5 10H17c-1-4 0-6 0-9a5 5 0 0 0-10 0c0 3 1 5 0 9z',
    // the bar along the top, the side panel and the windows
    history: 'M4 4v16h16M7 15l4-5 3 3 5-7',
    songs: 'M9 18V6l10-2v12|M6.500 15.500a2.500 2.500 0 1 0 .01 5 2.500 2.500 0 0 0 0-5zM16.500 13.500a2.500 2.500 0 1 0 .01 5 2.500 2.500 0 0 0 0-5z',
    map: 'M9 5L3 7v12l6-2 6 2 6-2V5l-6 2zM9 5v12M15 7v12',
    home: 'M12 4c1 3 4 4 4 8a4 4 0 0 1-8 0c0-2 1-3 2-4 0 1 1 2 1.500 2C12 8 11 6 12 4zM4 20l16-3M4 17l16 3',
    person: 'M12 4a3.500 3.500 0 1 0 .01 7 3.500 3.500 0 0 0 0-7zM5 20c0-4 3-6 7-6s7 2 7 6',
    corner: 'M4 4h16v7M4 4v16h7M14 14h6v6h-6zM8 8l4 4M12 8.500V12H8.500',
    tree: 'M4 9.500h5v5H4zM15 3.500h5v5h-5zM15 15.500h5v5h-5zM9 12h3M12 6v12M12 6h3M12 18h3',
    economy: 'M12 4v16M8 20h8M5 7h14M5 7l-2.500 6h5zM19 7l-2.500 6h5zM2.500 13c0 3 5 3 5 0M16.500 13c0 3 5 3 5 0',
    bless: 'M12 3c1 6 3 8 9 9-6 1-8 3-9 9-1-6-3-8-9-9 6-1 8-3 9-9z',
    book: 'M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14',
    close: 'M6 6l12 12M18 6L6 18',
    away: 'M7 3h10M7 21h10M8 3c0 5 8 6 8 9s-8 4-8 9M16 3c0 5-8 6-8 9s8 4 8 9',
    pause: '|M7 5h3.500v14H7zM13.500 5H17v14h-3.500z',
    right: 'M9 5l7 7-7 7',
    target: 'M12 6a6 6 0 1 0 .01 12 6 6 0 0 0 0-12zM12 2v5M12 17v5M2 12h5M17 12h5',
    whole: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    dice: 'M5 4h14c1 0 1 0 1 1v14c0 1 0 1-1 1H5c-1 0-1 0-1-1V5c0-1 0-1 1-1z|M8 6.500a1.500 1.500 0 1 0 .01 3 1.500 1.500 0 0 0 0-3zM12 10.500a1.500 1.500 0 1 0 .01 3 1.500 1.500 0 0 0 0-3zM16 14.500a1.500 1.500 0 1 0 .01 3 1.500 1.500 0 0 0 0-3z',
    // sky and season
    sun: 'M12 8a4 4 0 1 0 .01 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
    moon: 'M19 14.500A8 8 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z',
    spring: 'M12 21v-9M12 13c0-4-3-6-8-6 0 4 3 6 8 6zM12 11c0-4 3-6 8-6 0 4-3 6-8 6z',
    autumn: 'M5 20L14 10M7 17c-4-7 3-13 13-13 0 10-6 17-13 13z',
    snow: 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500L12 7l2.500-2.500M9.500 19.500L12 17l2.500 2.500',
    cloud: 'M7 18a4 4 0 0 1 0-8 5.500 5.500 0 0 1 10.500 1A3.500 3.500 0 0 1 17 18z',
    waves: 'M3 8c3-3 4 2 7 0s4 2 7 0 3 0 4 0M3 13c3-3 4 2 7 0s4 2 7 0 3 0 4 0M3 18c3-3 4 2 7 0s4 2 7 0 3 0 4 0',
    // what the chronicle and the history tell of
    tally: 'M6 5v14M10 5v14M14 5v14M18 5v14M3 16L21 8',
    birth: 'M4 9h16c0 5-3 8-8 8s-8-3-8-8zM12 9c0-4 4-5 8-5v5M7 20c3 1.300 7 1.300 10 0',
    death: 'M6 21V10a6 6 0 0 1 12 0v11M3 21h18M12 9v6M10 11h4',
    heart: 'M12 20C5 15 3 12 3 9a4.500 4.500 0 0 1 9-1 4.500 4.500 0 0 1 9 1c0 3-2 6-9 11z',
    idea: 'M9 17c0-3-3-4-3-8a6 6 0 0 1 12 0c0 4-3 5-3 8zM10 21h4',
    spark: 'M12 4v5M12 15v5M4 12h5M15 12h5M7 7l2 2M15 15l2 2M17 7l-2 2M9 15l-2 2',
    build: 'M3 12l9-8 9 8M6 10v10h12V10M10 20v-6h4v6',
    join: 'M4 12h10M10 7l5 5-5 5M19 5v14',
    flag: 'M6 21V4M6 5c4-2 7 2 12 0v8c-5 2-8-2-12 0',
    hurt: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
    trade: 'M4 9h15M15 5l4 4-4 4M20 15H5M9 11l-4 4 4 4',
    move: 'M4 6l6 6-6 6M12 6l6 6-6 6',
    war: 'M5 4l12 12M19 4L7 16M14 19l5-5M5 14l5 5M17 17l3 3M7 17l-3 3',
    rule: 'M4 18L3 7l5 4 4-6 4 6 5-4-1 11zM4 21h16',
    legend: 'M12 3l2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z',
    star: '|M12 3l2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z',
    plague: 'M12 7a5 5 0 1 0 .01 10 5 5 0 0 0 0-10zM12 3v4M12 17v4M3 12h4M17 12h4M5.600 5.600l2.900 2.900M15.500 15.500l2.900 2.900M18.400 5.600l-2.900 2.900M8.500 15.500l-2.900 2.900',
    famine: 'M3 11h18c0 5-4 8-9 8s-9-3-9-8zM4 4l16 3',
    unrest: 'M12 21v-8M9 13h6l-1-3H10zM12 10c-3-2-1-4 0-7 1 3 3 5 0 7z',
    temple: 'M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18M4 18h16',
    health: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
    mind: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3M12 20h8',
    dot: '|M12 9.500a2.500 2.500 0 1 0 .01 5 2.500 2.500 0 0 0 0-5z',
  };
  const NS = 'http://www.w3.org/2000/svg', cut = (name) => (P[name] || P.dot).split('|');
  function el(name, cls) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', cls ? `ico ${cls}` : 'ico');
    s.setAttribute('aria-hidden', 'true');
    cut(name).forEach((d, i) => {
      if (!d) return;
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      if (i) p.setAttribute('class', 'fill');
      s.appendChild(p);
    });
    return s;
  }
  // on a canvas: centred on x, y and `size` across
  const made = {};
  function draw(g, name, x, y, size, color) {
    const [line, fill] = made[name] || (made[name] = cut(name).map((d) => new Path2D(d)));
    g.save();
    g.translate(x - size / 2, y - size / 2);
    g.scale(size / 24, size / 24);
    g.lineWidth = 1.9;
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = g.fillStyle = color;
    g.stroke(line);
    if (fill) g.fill(fill);
    g.restore();
  }
  // the marks of history, shared by the graph, its list, the summary of the time away and the corner widget
  const MARK = { age: 'bless', war: 'war', plague: 'plague', famine: 'famine', rule: 'rule', found: 'flag', unrest: 'unrest', land: 'waves', move: 'move', build: 'temple', legend: 'legend', mile: 'star' };
  // the kinds of news in the chronicle
  const KIND = { tally: 'tally', birth: 'birth', death: 'death', love: 'heart', tech: 'idea', build: 'build', join: 'join', power: 'bless', start: 'moon', found: 'flag', idea: 'spark', hurt: 'hurt', trade: 'trade', work: 'tools', season: 'snow', weather: 'cloud', farm: 'food', move: 'move', war: 'war', rule: 'rule', legend: 'legend', faith: 'sun', mile: 'star' };
  for (const e of document.querySelectorAll('[data-ico]')) e.replaceWith(el(e.dataset.ico));
  return { el, draw, MARK, KIND };
})();
