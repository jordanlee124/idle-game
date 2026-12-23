// How everyday people look up close, seen from above: clothes, hair, headgear, tools and loads. Everything
// here only paints; tribe-map.js says who, where and when, and keeps the pictures.
// Sizes are in units of the person's radius; +x is the way they face, -y is their right hand. The light comes
// from the top left of the screen, so each painter is told where that is for the way the person is turned.
//
// What tells people apart, from the farthest zoom in:
//   outline  men broad across the shoulders, women in a wide skirt, children small with big heads, elders
//            stooped under a pointed shawl, nobles in a mantle, the ruler in a longer one
//   the top  hair, or the headgear of the trade, which is most of what is seen from above
//   colour   the trade's cloth; deep dyes and gold are for nobles and the ruler alone
//
// What they wear follows what their people can make (L.era, the simulation's dress level):
//   0 pelts tied on   1 sewn buckskin, fringed   2 undyed homespun   3 plant dyes, woven borders, bronze pins
//   4 striped tunics and pinned cloaks   5 full dyes, hoods with a cowl, white under-sleeves
const PersonArt = (() => {
  const TAU = Math.PI * 2;
  const { mix, shade } = WarArt;
  const ell = (g, x, y, rx, ry, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); };
  const ring = (g, x, y, rx, ry, w, c, a = 0, b = TAU) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.ellipse(x, y, rx, ry, 0, a, b); g.stroke(); };
  const stroke = (g, w, c, P) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  };
  const EDGE = 'rgba(30,20,12,0.45)';
  // a rounded thing lit from the light's side
  function lit(g, x, y, rx, ry, c, lt, up = 0.2, down = 0.3) {
    const m = Math.max(rx, ry), gr = g.createRadialGradient(x + lt[0] * rx * 0.45, y + lt[1] * ry * 0.45, 0, x, y, m * 1.1);
    gr.addColorStop(0, shade(c, up));
    gr.addColorStop(0.55, c);
    gr.addColorStop(1, shade(c, -down));
    ell(g, x, y, rx, ry, gr);
  }

  // what each trade wears on the head and body (numbers as the simulation sends them)
  const GEAR = [
    null,
    { head: 'kerchief', cap: '#c9b45a', back: 'basket' }, // 1 gatherer
    { back: 'quiver', fur: '#7a5638' }, // 2 hunter
    { head: 'reed', cap: '#cfc6a0', net: 1 }, // 3 fisher
    { head: 'straw', cap: '#e0bf66' }, // 4 farmer
    { head: 'felt', cap: '#8a6a4a', fleece: 1 }, // 5 herder
    { head: 'hood', cap: '#33592c' }, // 6 forester
    { head: 'coif', cap: '#e9e1cd', apron: '#a98556' }, // 7 builder
    { head: 'band', cap: '#a63a2a', apron: '#4a3426', bare: 1 }, // 8 toolmaker, smith
    { head: 'veil', cap: '#f2eee2', apron: '#f2eee2', strap: 1 }, // 9 healer
    { bolt: 1 }, // 10 tailor
    { head: 'wrap', cap: '#b5542f', apron: '#d9c3a0', bare: 1 }, // 11 potter
    { head: 'lamp', cap: '#4a3a30', apron: '#3e3630' }, // 12 miner
    { head: 'brim', cap: '#6e2f3a', back: 'pack' }, // 13 trader
    { head: 'priest', cap: '#5a3a86', robe: 1, stole: 1 }, // 14 priest
    { head: 'hood', cap: '#24201e', ragged: 1 }, // 15 outlaw
  ];
  // what stands in for a trade's things among peoples who cannot make them yet, by dress level: each entry holds from
  // the level before it up to its own
  const FURCAP = { head: 'fur', cap: '#6e4e34' };
  const EARLIER = {
    1: [[1, { head: 'thong', cap: '#4a3020', back: 'basket' }]],
    2: [[0, { fur: '#7a5638' }]], // no bow yet
    3: [[0, {}], [1, { head: 'reed', cap: '#cfc6a0' }]], // nets come with weaving
    4: [[1, {}]],
    5: [[2, { ...FURCAP, fleece: 1 }]],
    6: [[1, { ...FURCAP, cap: '#5a4a34' }], [2, { head: 'hood', cap: '#6b6a48' }]],
    7: [[1, { head: 'thong', cap: '#4a3020', apron: '#8a6844' }], [3, { head: 'band', cap: '#cfc2a2', apron: '#a98556' }]],
    8: [[1, { head: 'thong', cap: '#4a3020', apron: '#5a3f2a', bare: 1 }]],
    9: [[1, { head: 'thong', cap: '#e8dcc0', feather: 1, strap: 1 }]],
    10: [[1, { bolt: 2 }]],
    11: [[1, { head: 'thong', cap: '#8a4a2a', apron: '#8a6844', bare: 1 }]],
    12: [[1, FURCAP]],
    13: [[1, { ...FURCAP, back: 'pack' }], [3, { head: 'felt', cap: '#6e4a3a', back: 'pack' }]],
    14: [[2, { head: 'antlers', cap: '#7a5a3c', robe: 1, beads: 1 }], [3, { head: 'priest', cap: '#e9e1cd', robe: 1, stole: 1 }]],
  };
  const GEARS = [0, 1, 2, 3, 4, 5].map((era) => GEAR.map((G, job) => ((EARLIER[job] || []).find(([to]) => era <= to) || [0, G])[1]));
  const PILGRIMS = [{ ...FURCAP, cape: '#7a6248' }, { ...FURCAP, cape: '#7a6248' }, { head: 'hood', cap: '#a3957a', cape: '#a39a86' }, { head: 'hood', cap: '#8a7456', cape: '#a39a86' }];
  const PILGRIM = { head: 'brim', cap: '#8a7456', cape: '#a39a86', shell: 1 };
  const NONE = {};
  // deep dyes only the great can pay for
  const NOBLE = ['#7a1f3a', '#27407a', '#1f5a4a', '#5a2a6a'], RULER = '#a3182c';
  const rankCloth = (id, rank) => (rank === 2 ? '#7a1430' : NOBLE[id % NOBLE.length]);
  // the colour a cloth comes out in at each dress level: hides, then undyed wool and flax, then dyes that grow stronger
  const PELT = ['#8a6038', '#75502f', '#a07a4c'], BUCKSKIN = ['#b98d58', '#a87a48', '#c9a26e'], HOMESPUN = ['#d2c3a0', '#b7a582', '#a08e76'];
  const DYE = [0, 0.1, 0.12, 0.6, 0.85, 1];
  function clothOf(c, era, id, rank) {
    if (era >= 5 || (rank && era >= 4)) return c;
    const own = (era === 0 ? PELT : era === 1 ? BUCKSKIN : HOMESPUN)[id % 3];
    return mix(own, c, rank && era >= 2 ? DYE[era] + 0.25 : DYE[era]);
  }

  const eraOf = (L) => (L.era == null ? 5 : L.era);
  // the gear one person wears: children, men at war and the great leave the trade's off
  const gearOf = (L) => (L.band < 2 || L.war || L.rank ? NONE : L.pilgrim ? PILGRIMS[eraOf(L)] || PILGRIM : GEARS[eraOf(L)][L.job] || NONE);
  // how far out the arms hang from the middle
  const armOut = (sex, band) => (band === 0 ? 0.72 : band === 1 ? 0.78 : sex === 'f' ? 0.74 : band === 3 ? 0.8 : 0.92);
  // half the side of the square a body's picture needs
  const bodyBox = (L) => (L.rank && !L.war ? 1.75 : gearOf(L).back || L.band === 3 ? 1.35 : 1.15);

  // a skin with its hair on: ragged at the edge, the hair lying outward
  function pelt(g, px1, x, y, rx, ry, c, lt, n = 15) {
    const line = Math.max(0.8 / px1, 0.035);
    // soft uneven lobes, no two alike, with a tuft standing out here and there
    const at = (k, q) => [x + Math.cos((k / n) * TAU) * rx * q, y + Math.sin((k / n) * TAU) * ry * q];
    g.beginPath();
    g.moveTo(...at(0, 0.97));
    for (let k = 0; k < n; k++) { const j = (k * 7 + 3) % 5; g.quadraticCurveTo(...at(k + 0.3 + j * 0.08, 1.02 + j * 0.035), ...at(k + 1, k === n - 1 ? 0.97 : 0.94 + ((k * 3) % 4) * 0.02)); }
    g.closePath();
    g.fillStyle = shade(c, -0.14);
    g.fill();
    g.strokeStyle = EDGE; g.lineWidth = line; g.stroke();
    lit(g, x, y, rx * 0.86, ry * 0.88, c, lt, 0.2, 0.14);
    if (px1 < 9) return;
    for (const [q, t] of [[0.42, 0.26], [0.7, -0.26]]) {
      g.strokeStyle = shade(c, t); g.lineWidth = line;
      g.beginPath();
      for (let k = 0; k < 9; k++) { const a = ((k + q) / 9) * TAU, u = Math.cos(a), v = Math.sin(a); g.moveTo(x + u * rx * q, y + v * ry * q); g.lineTo(x + u * rx * (q + 0.17), y + v * ry * (q + 0.17)); }
      g.stroke();
    }
  }
  // a hem cut into a fringe
  function fringe(g, px1, x, rx, ry, c) {
    g.strokeStyle = shade(c, -0.2); g.lineWidth = Math.max(0.9 / px1, 0.05);
    g.beginPath();
    for (let k = 0; k < 26; k++) { const a = (k / 26) * TAU, u = Math.cos(a), v = Math.sin(a); g.moveTo(x + u * rx * 0.9, v * ry * 0.9); g.lineTo(x + u * rx * 1.05, v * ry * 1.05); }
    g.stroke();
  }
  // a string of beads or teeth round the neck, showing in front
  function beads(g, px1, c) {
    if (px1 < 9) return;
    for (let k = -3; k <= 3; k++) ell(g, Math.cos(k * 0.3) * 0.62, Math.sin(k * 0.3) * 0.62, 0.055, 0.055, c);
  }
  // what the age adds to everyday clothes, laid over the shoulders
  const BORDER = ['#8f3b2c', '#33557c', '#5d6a2c'];
  const furOf = (L) => mix('#5a4230', L.cloth, 0.2);
  function finish(g, px1, L, lt, robe, sw, sd) {
    const { cloth, v = 0 } = L, era = eraOf(L), line = 1 / px1, w = Math.max(line, 0.07);
    if (era === 1) {
      // a yoke sewn on across the shoulders, its seam in pale sinew
      if (px1 >= 9) for (const y of [-1, 1]) stroke(g, Math.max(line * 0.8, 0.045), shade(cloth, 0.4), [[-sd * 0.7, y * sw * 0.66], [sd * 0.74, y * sw * 0.6]]);
      beads(g, px1, '#f0e6cc');
    } else if (era === 2) {
      if (px1 >= 13) {
        // coarse cloth: the weave shows
        g.save(); g.beginPath(); g.ellipse(0, 0, sd, sw, 0, 0, TAU); g.clip();
        for (let k = -6; k <= 6; k++) stroke(g, line * 0.7, 'rgba(80,60,36,0.28)', [[-1, k * 0.15], [1, k * 0.15]]);
        g.restore();
      }
    } else if (era === 3) {
      // a patterned border woven at the edge, and a bronze pin at each shoulder
      ring(g, 0, 0, sd * 0.86, sw * 0.9, 0.1, BORDER[v]);
      for (const y of [-1, 1]) { ell(g, 0.2, y * sw * 0.62, 0.1, 0.1, '#6e4a18'); ell(g, 0.19, y * sw * 0.63, 0.07, 0.07, '#e0a24a'); }
    } else if (era === 4 && v === 0) {
      // a short cloak of checked wool, pinned on the right shoulder so the sword arm is free
      const c = mix(BORDER[1], cloth, 0.4);
      const path = () => { g.beginPath(); g.moveTo(0.34, -0.42); g.quadraticCurveTo(0.62, 0.3, 0.2, sw * 0.98); g.quadraticCurveTo(-0.5, sw * 1.06, -0.86, 0.34); g.quadraticCurveTo(-0.92, -0.3, -0.42, -0.6); g.closePath(); };
      path(); g.fillStyle = c; g.fill();
      if (px1 >= 9) {
        g.save(); path(); g.clip();
        for (let k = -4; k <= 4; k++) { stroke(g, 0.05, shade(c, 0.35), [[-1, k * 0.26], [1, k * 0.26]]); stroke(g, 0.05, shade(c, -0.3), [[k * 0.26, -1], [k * 0.26, 1]]); }
        g.restore();
      }
      path(); g.strokeStyle = shade(c, -0.45); g.lineWidth = Math.max(line * 0.9, 0.045); g.stroke();
      ell(g, 0.3, -0.42, 0.11, 0.11, '#5e4210'); ell(g, 0.29, -0.43, 0.075, 0.075, '#f0cc60');
    } else if (era === 4) {
      // two stripes from shoulder to hem
      for (const y of [-0.42, 0.42]) stroke(g, 0.12, v === 1 ? '#7a2438' : '#2c4468', [[-0.52, y], [0.56, y * 0.94]]);
    } else if (era === 5 && !robe && v === 0) {
      // the cowl of a hood thrown back, its tail behind
      const c = shade(mix(cloth, '#2e2a34', 0.45), -0.05);
      stroke(g, 0.2, c, [[-0.3, 0], [-0.86, 0.12]]);
      lit(g, -0.06, 0, 0.5, 0.66, c, lt, 0.2, 0.2);
      ring(g, -0.06, 0, 0.5, 0.66, Math.max(line * 0.9, 0.045), shade(c, -0.45));
    } else if (era === 5 && robe && v === 0) {
      // a white shift at the neck, and the gown laced down the front
      ring(g, 0.04, 0, 0.44, 0.52, w * 1.3, '#efe8d6');
    }
  }

  // ---------- the body ----------
  function body(g, px1, L, lt) {
    const { cloth, band, sex, cold, wool, starving } = L, G = gearOf(L);
    const det = px1 >= 9, line = 1 / px1, kid = band < 2, great = L.rank && !L.war, era = eraOf(L);
    const robe = !kid && (sex === 'f' || G.robe);
    if (great) mantle(g, px1, L, lt);
    if (era <= 1 && robe) {
      // a skirt of hides to the calf: whole pelts at first, later cut and fringed
      const R = band === 3 ? 0.82 : 0.9;
      if (era === 0) pelt(g, px1, -0.06, 0, R, R, shade(cloth, -0.08), lt, 17);
      else {
        lit(g, -0.06, 0, R * 0.94, R * 0.94, shade(cloth, -0.08), lt, 0.12, 0.26);
        ring(g, -0.06, 0, R * 0.94, R * 0.94, Math.max(line * 0.9, 0.045), EDGE);
        fringe(g, px1, -0.06, R * 0.96, R * 0.96, cloth);
      }
      if (starving) ring(g, -0.06, 0, R, R, 0.13, 'rgba(40,30,20,0.8)');
    } else if (era <= 1) {
      // hides about the hips, or a buckskin shirt to the thigh
      const hx = kid ? 0.78 : 0.6, hy = kid ? 0.78 : 0.76;
      if (era === 0) pelt(g, px1, -0.04, 0, hx, hy, shade(cloth, -0.12), lt, 14);
      else {
        lit(g, -0.04, 0, hx, hy, shade(cloth, -0.16), lt, 0.05, 0.2);
        ring(g, -0.04, 0, hx, hy, Math.max(line * 0.9, 0.045), EDGE);
        fringe(g, px1, -0.04, hx, hy, cloth);
      }
      if (starving) ring(g, -0.04, 0, hx, hy, 0.13, 'rgba(40,30,20,0.8)');
      if (G.apron) {
        g.fillStyle = G.apron;
        g.beginPath(); g.moveTo(0.1, -0.44); g.lineTo(0.7, -0.34); g.lineTo(0.74, 0.3); g.lineTo(0.1, 0.44); g.fill();
        g.strokeStyle = shade(G.apron, -0.35); g.lineWidth = Math.max(line * 0.8, 0.035); g.stroke();
      }
    } else if (robe) {
      // a long skirt: a wide bell with folds running out to a scalloped hem
      const n = 11, sk = G.robe ? cloth : shade(cloth, -0.1), R = band === 3 ? 0.84 : 0.92;
      const gr = g.createRadialGradient(lt[0] * 0.4, lt[1] * 0.4, 0.1, 0, 0, 1);
      gr.addColorStop(0, shade(sk, 0.14));
      gr.addColorStop(0.7, sk);
      gr.addColorStop(1, shade(sk, -0.28));
      g.fillStyle = gr;
      g.beginPath();
      for (let k = 0; k <= n * 2; k++) {
        const a = (k / (n * 2)) * TAU, q = R * (k % 2 ? 0.98 : 1);
        if (k) g.quadraticCurveTo(-0.08 + Math.cos(a - TAU / n / 4) * R * 1.01, Math.sin(a - TAU / n / 4) * R * 1.01, -0.08 + Math.cos(a) * q, Math.sin(a) * q);
        else g.moveTo(-0.08 + q, 0);
      }
      g.fill();
      g.strokeStyle = starving ? 'rgba(40,30,20,0.8)' : EDGE;
      g.lineWidth = starving ? 0.13 : Math.max(line * 0.9, 0.045);
      g.stroke();
      if (det) {
        g.strokeStyle = shade(sk, -0.32);
        g.lineWidth = Math.max(line * 0.8, 0.04);
        g.beginPath();
        for (let k = 0; k < n; k++) {
          const a = ((k + 0.5) / n) * TAU;
          g.moveTo(-0.08 + Math.cos(a) * R * 0.56, Math.sin(a) * R * 0.56);
          g.lineTo(-0.08 + Math.cos(a) * R * 0.92, Math.sin(a) * R * 0.92);
        }
        g.stroke();
      }
      const apron = G.apron || (L.apron && !great ? '#e6dcc4' : null);
      if (apron && !G.robe) {
        // an apron down the front of the skirt
        g.fillStyle = apron;
        g.beginPath(); g.moveTo(0.2, -0.3); g.quadraticCurveTo(0.7, -0.46, 0.8, -0.36); g.quadraticCurveTo(0.9, 0, 0.8, 0.36); g.quadraticCurveTo(0.7, 0.46, 0.2, 0.3); g.fill();
        if (det) { g.strokeStyle = shade(apron, -0.3); g.lineWidth = Math.max(line * 0.7, 0.03); g.stroke(); }
      }
      if (L.trim) ring(g, -0.08, 0, R * 0.9, R * 0.9, 0.07, L.trim);
    } else {
      // a tunic to the knee, shallow front to back, so the shoulders carry the outline
      const hx = kid ? 0.84 : 0.6, hy = kid ? 0.84 : 0.76;
      lit(g, -0.04, 0, hx, hy, kid ? cloth : shade(cloth, -0.18), lt, 0.05, 0.2);
      ring(g, -0.04, 0, hx, hy, starving ? 0.13 : Math.max(line * 0.9, 0.045), starving ? 'rgba(40,30,20,0.8)' : EDGE);
      if (L.trim) ring(g, -0.04, 0, hx * 0.9, hy * 0.92, 0.07, L.trim);
      if (G.apron) {
        g.fillStyle = G.apron;
        g.beginPath(); g.moveTo(0.1, -0.5); g.quadraticCurveTo(0.62, -0.5, 0.7, -0.34); g.quadraticCurveTo(0.76, 0, 0.7, 0.34); g.quadraticCurveTo(0.62, 0.5, 0.1, 0.5); g.fill();
        g.strokeStyle = shade(G.apron, -0.35); g.lineWidth = Math.max(line * 0.8, 0.035); g.stroke();
      }
    }
    // shoulders
    const sw = kid ? 0.72 : band === 3 ? 0.78 : sex === 'f' ? 0.7 : 0.98, sd = kid ? 0.5 : sex === 'f' ? 0.4 : 0.46;
    const chest = era === 0 && !robe && !great; // men and children in tied pelts are bare to the waist but for one shoulder
    lit(g, 0, 0, sd, sw, chest ? L.skin : cloth, lt, chest ? 0.14 : 0.24, 0.24);
    ring(g, 0, 0, sd, sw, Math.max(line * 0.8, 0.035), 'rgba(30,20,12,0.32)');
    if (era === 0 && !great) {
      if (robe) pelt(g, px1, -0.06, 0, sd * 1.12, sw * 1.02, cloth, lt, 13);
      else pelt(g, px1, -0.06, sw * 0.42, sd * 0.98, sw * 0.6, cloth, lt, 11);
      if (!robe) stroke(g, Math.max(line, 0.09), '#4a3020', [[sd * 0.7, sw * 0.1], [-sd * 0.6, -sw * 0.5]]); // the thong that holds it
    }
    // a fold down each shoulder blade
    if (det && !kid && !great && era > 0) for (const y of [-1, 1]) stroke(g, Math.max(line * 0.8, 0.04), shade(cloth, -0.28), [[-0.08, y * sw * 0.56], [-sd * 0.8, y * sw * 0.4]]);
    if (det && !robe && !kid && !G.apron && era > 0) {
      // a belt, showing in front, with its buckle
      ring(g, 0, 0, 0.56, 0.72, 0.08, era === 2 ? '#7a6446' : '#3e2a1a', -0.8, 0.8);
      if (era >= 3) ell(g, 0.56, 0, 0.06, 0.08, era === 3 ? '#d0903c' : '#b8a070'); // a cord before there was metal for a buckle
    }
    if (great) return;
    if (!kid && !L.war) finish(g, px1, L, lt, robe, sw, sd);
    if (G.beads) beads(g, px1, '#e8c890');
    if (G.net) {
      // a net slung over the left shoulder
      ell(g, -0.12, 0.52, 0.4, 0.3, 'rgba(226,220,196,0.55)');
      if (det) for (let k = -2; k <= 2; k++) {
        stroke(g, Math.max(line * 0.6, 0.03), 'rgba(90,80,56,0.75)', [[-0.12 + k * 0.14 - 0.08, 0.28], [-0.12 + k * 0.14 + 0.08, 0.76]]);
        stroke(g, Math.max(line * 0.6, 0.03), 'rgba(90,80,56,0.75)', [[-0.12 + k * 0.14 + 0.08, 0.28], [-0.12 + k * 0.14 - 0.08, 0.76]]);
      }
    }
    if (G.fleece) {
      // a sheepskin, wool outward
      const F = [[-0.3, 0], [-0.24, 0.36], [-0.24, -0.36], [-0.04, 0.6], [-0.04, -0.6], [0.16, 0.48], [0.16, -0.48], [-0.1, 0.2], [-0.1, -0.2]];
      for (const [x, y] of F) ell(g, x, y, 0.25, 0.25, '#b9ad93');
      for (const [x, y] of F) lit(g, x + lt[0] * 0.03, y + lt[1] * 0.03, 0.2, 0.2, '#f1ead8', lt, 0.3, 0.12);
    }
    if (G.fur) {
      // a pelt over the shoulders, ragged at the edge
      g.fillStyle = shade(G.fur, -0.2);
      g.beginPath();
      for (let k = 0; k <= 26; k++) { const a = (k / 26) * TAU, q = k % 2 ? 0.88 : 1.06; g.lineTo(-0.16 + Math.cos(a) * 0.46 * q, Math.sin(a) * 0.84 * q); }
      g.fill();
      lit(g, -0.16, 0, 0.36, 0.68, G.fur, lt, 0.22, 0.1);
    }
    if (G.bolt) {
      // lengths of cloth over the shoulders, and the tape
      for (const [y, c] of G.bolt === 2 ? [[0.44, '#8a5c36'], [-0.44, '#c9a26e']] : [[0.44, '#4e86a8'], [-0.44, '#d8b04a']]) {
        g.fillStyle = c;
        g.fillRect(-0.48, y - 0.13, 0.96, 0.26);
        if (det) stroke(g, 0.05, shade(c, 0.4), [[-0.46, y], [0.46, y]]);
      }
    }
    if (G.strap) {
      stroke(g, Math.max(line, 0.09), '#5a3e26', [[-0.4, -0.5], [0.38, 0.42]]);
      ell(g, -0.06, 0.78, 0.3, 0.2, '#7a5634');
      ell(g, 0.0, 0.78, 0.16, 0.11, '#6f9a45'); // herbs
    }
    if (G.stole) for (const y of [-0.27, 0.27]) stroke(g, 0.16, '#e8c860', [[-0.1, y], [0.5, y * 0.9], [0.78, y * 0.8]]);
    if (band === 3) {
      // an elder's shawl, its point down the back (a soft hide where nothing is woven)
      const c = era <= 1 ? shade(cloth, -0.18) : mix(wool, cloth, 0.25);
      g.fillStyle = shade(c, -0.12);
      g.beginPath(); g.moveTo(0.34, 0.6); g.quadraticCurveTo(0.05, 0.9, -0.3, 0.62); g.lineTo(-1.12, 0); g.lineTo(-0.3, -0.62); g.quadraticCurveTo(0.05, -0.9, 0.34, -0.6); g.quadraticCurveTo(0.12, 0, 0.34, 0.6); g.fill();
      g.strokeStyle = shade(c, -0.45); g.lineWidth = Math.max(line, 0.045); g.stroke();
      if (det) stroke(g, 0.06, shade(c, 0.35), [[-0.22, 0.48], [-0.86, 0], [-0.22, -0.48]]);
    } else if (cold && !kid && era <= 1) {
      pelt(g, px1, -0.12, 0, 0.48, sw * 0.92, furOf(L), lt); // a thick pelt against the cold
    } else if (cold && !kid) {
      // a short wool cape against the cold, taking some of the trade's colour
      const c = mix(wool, cloth, 0.4);
      lit(g, -0.12, 0, 0.42, sw * 0.86, c, lt, 0.18, 0.2);
      ring(g, -0.12, 0, 0.42, sw * 0.86, Math.max(line, 0.045), shade(c, -0.4));
      ring(g, 0, 0, 0.32, 0.44, 0.11, '#e2d8c4');
    } else if (G.cape) {
      lit(g, -0.14, 0, 0.6, 0.8, G.cape, lt, 0.16, 0.24);
      ring(g, -0.14, 0, 0.6, 0.8, Math.max(line, 0.045), shade(G.cape, -0.4));
    }
    if (kid && cold) ring(g, 0, 0, 0.3, 0.46, 0.18, era <= 1 ? '#5e4632' : L.scarfC); // a child's bright muffler
    if (G.ragged) {
      // a torn dark cloak
      g.fillStyle = '#1d1a19';
      g.beginPath(); g.moveTo(0.26, 0.62); g.lineTo(-0.3, 0.86); g.lineTo(-0.5, 0.52); g.lineTo(-0.94, 0.4); g.lineTo(-0.7, 0.12); g.lineTo(-1.02, -0.16); g.lineTo(-0.62, -0.42); g.lineTo(-0.66, -0.74); g.lineTo(0.26, -0.62); g.fill();
    }
    if (G.back === 'basket') {
      // a berry basket carried on the back
      lit(g, -0.78, 0, 0.42, 0.46, '#a67c48', lt);
      ring(g, -0.78, 0, 0.42, 0.46, Math.max(line, 0.05), '#5e4224');
      ell(g, -0.78, 0, 0.3, 0.34, '#4d6a2c');
      for (const [x, y] of [[-0.9, 0.12], [-0.7, 0.18], [-0.74, -0.06], [-0.92, -0.14], [-0.64, -0.2]]) ell(g, x, y, 0.085, 0.085, '#c23340');
    } else if (G.back === 'quiver') {
      // a quiver slantwise on the back, white feathers at the top
      stroke(g, 0.26, '#4a2f1c', [[-1.0, 0.42], [-0.56, -0.42]]);
      stroke(g, 0.12, '#8a5a34', [[-0.98, 0.39], [-0.58, -0.38]]);
      for (const [x, y] of [[-0.62, -0.74], [-0.46, -0.76], [-0.32, -0.64]]) stroke(g, 0.12, '#f2ecdc', [[-0.52, -0.46], [x, y]]);
    } else if (G.back === 'pack') {
      // a trader's framed pack, a blanket roll tied on top
      g.fillStyle = '#6a4526';
      g.fillRect(-1.12, -0.48, 0.66, 0.96);
      g.strokeStyle = '#35210f'; g.lineWidth = Math.max(line, 0.05); g.strokeRect(-1.12, -0.48, 0.66, 0.96);
      stroke(g, 0.24, '#c9a45a', [[-0.62, -0.5], [-0.62, 0.5]]);
      if (det) for (const y of [-0.26, 0.26]) stroke(g, 0.06, '#2e1d0e', [[-1.1, y], [-0.48, y]]);
    }
  }
  // the great wear a mantle that spreads behind them: gold-edged for a noble, trimmed with ermine for the ruler
  function mantle(g, px1, L, lt) {
    const king = L.rank === 2, len = king ? 1.6 : 1.24, w = king ? 1.02 : 0.9, era = eraOf(L), line = Math.max(1 / px1, 0.05);
    if (era <= 2) {
      // before deep dyes, a great beast's skin, legs and all: a bear's for the ruler, a wolf's for the others
      const c = king ? '#3f2c20' : '#77706a', pale = king ? '#8a6a48' : '#c4bcae';
      for (const y of [-1, 1]) { stroke(g, 0.34, shade(c, -0.25), [[-len * 0.8, y * w * 0.5], [-len * 0.92, y * w * 0.86]]); stroke(g, 0.3, shade(c, -0.1), [[0.02, y * 0.7], [0.42, y * 0.6]]); }
      pelt(g, px1, -len * 0.46, 0, len * 0.54, w * 0.88, c, lt, 19);
      if (px1 >= 7) stroke(g, 0.12, pale, [[-0.4, 0], [-len * 0.96, 0]]);
      return;
    }
    const c = king ? (era === 3 ? '#8f2a2a' : era === 4 ? '#5c1f5e' : RULER) : L.cloth;
    const path = (k) => {
      g.beginPath();
      g.moveTo(0.3 * k, 0.6 * k);
      g.bezierCurveTo(0, 1.0 * k, -len * 0.55, w * 1.08 * k, -len * k, w * 0.62 * k);
      g.quadraticCurveTo(-len * 1.1 * k, 0, -len * k, -w * 0.62 * k);
      g.bezierCurveTo(-len * 0.55, -w * 1.08 * k, 0, -1.0 * k, 0.3 * k, -0.6 * k);
      g.closePath();
    };
    path(1);
    g.fillStyle = king && era === 5 ? '#f4efe2' : era === 3 ? '#c98a3a' : '#d9ae44';
    g.fill();
    g.strokeStyle = EDGE; g.lineWidth = line; g.stroke();
    if (king && era === 5 && px1 >= 7) for (const [x, y] of [[-1.55, 0], [-1.5, 0.4], [-1.5, -0.4], [-1.1, 0.8], [-1.1, -0.8], [-0.6, 0.9], [-0.6, -0.9]]) ell(g, x, y, 0.06, 0.045, '#1e1a18');
    path(king ? 0.85 : 0.88);
    const gr = g.createLinearGradient(lt[0], lt[1], -lt[0], -lt[1]);
    gr.addColorStop(0, shade(c, 0.2));
    gr.addColorStop(0.5, c);
    gr.addColorStop(1, shade(c, -0.35));
    g.fillStyle = gr;
    g.fill();
    if (px1 >= 9) for (const y of [-0.42, 0, 0.42]) stroke(g, 0.05, shade(c, -0.35), [[-0.5, y * 0.8], [-len * 0.8, y]]);
  }

  // ---------- the head ----------
  function head(g, px1, L, lt) {
    const { skin, hair, style, scarf, band, sex } = L, G = gearOf(L);
    const det = px1 >= 9, fine = px1 >= 13, kid = band < 2, line = 1 / px1;
    const hr = band === 0 ? 0.64 : kid ? 0.54 : 0.52;
    const era = eraOf(L), hood = L.hood && !G.head, top = hood ? 'hood' : G.head || (scarf && !L.rank && era >= 2 ? 'veil' : null);
    const cap = hood ? (era <= 1 ? furOf(L) : L.wool) : G.head ? G.cap : scarf && era < 5 ? mix('#ece3cb', scarf, DYE[era]) : scarf;
    const wide = top === 'straw' || top === 'reed' || top === 'brim', full = top === 'veil' || top === 'hood';
    // a beard, out in front of the chin; an old man's is long and white
    if (L.beard) {
      const bx = hr * (band === 3 ? 0.98 : 0.68), rx = hr * (band === 3 ? 0.74 : 0.54), ry = hr * (band === 3 ? 0.56 : 0.66);
      ell(g, bx, 0, rx, ry, band === 3 ? hair : shade(hair, 0.16));
      ring(g, bx, 0, rx, ry, Math.max(line * 0.8, 0.035), EDGE);
      if (fine) stroke(g, line, shade(hair, 0.2), [[hr * 0.95, 0], [hr * (band === 3 ? 1.6 : 1.15), 0]]);
    }
    // long hair, a braid or a bun behind
    if (sex === 'f' && band >= 1 && !full) {
      const lo = shade(hair, -0.1);
      if (band === 3 || style === 1) { lit(g, -hr * 1.1, 0, hr * 0.42, hr * 0.42, lo, lt); ring(g, -hr * 1.1, 0, hr * 0.42, hr * 0.42, line * 0.8, EDGE); }
      else if (kid) for (const y of [-1, 1]) lit(g, -hr * 0.55, y * hr * 0.98, hr * 0.32, hr * 0.3, lo, lt); // two bunches
      else if (style === 0) lit(g, -hr * 0.8, 0, hr * 0.78, hr * 0.92, lo, lt); // loose down the back
      else for (let k = 0; k < 3; k++) lit(g, -hr * (0.98 + k * 0.26), 0, hr * (0.27 - k * 0.04), hr * (0.27 - k * 0.04), lo, lt); // a braid
    }
    if (sex === 'm' && band === 2 && era <= 1 && !full) lit(g, -hr * 0.62, 0, hr * 0.74, hr * 0.96, shade(hair, -0.08), lt); // uncut, to the shoulders
    // the face
    if (det && !full && !wide) for (const y of [-1, 1]) ell(g, 0.03, y * hr * 0.96, hr * 0.15, hr * 0.19, shade(skin, -0.12));
    lit(g, 0, 0, hr, hr, skin, lt, 0.12, 0.16);
    if (det) {
      for (const y of [-1, 1]) ell(g, hr * 0.72, y * hr * 0.32, hr * 0.08, hr * 0.1, '#2a1c14');
      if (fine) {
        ell(g, hr * 0.95, 0, hr * 0.12, hr * 0.1, shade(skin, -0.2));
        if (kid) for (const y of [-1, 1]) ell(g, hr * 0.74, y * hr * 0.6, hr * 0.12, hr * 0.12, 'rgba(214,90,70,0.35)');
      }
    }
    g.save();
    g.beginPath(); g.arc(0, 0, hr * 1.07, 0, TAU); g.clip();
    const bald = (sex === 'm' && band === 3 && style !== 0) || (top === 'priest' && sex === 'm');
    if (band === 0) {
      ell(g, -hr * 0.55, 0, hr * 0.66, hr * 0.74, mix(hair, skin, 0.35)); // a tot's thin hair
    } else if (bald) {
      ring(g, 0, 0, hr * 0.88, hr * 0.88, hr * 0.42, hair, Math.PI * 0.42, Math.PI * 1.58); // round the back and sides, the crown bare
    } else if (!full) {
      lit(g, -hr * 0.36, 0, hr * 0.98, hr * 1.06, hair, lt, 0.24, 0.2);
      if (det) {
        if (kid && sex === 'm') for (const y of [-0.5, -0.1, 0.34]) ell(g, hr * 0.56, y * hr, hr * 0.2, hr * 0.2, hair); // a boy's mop
        else if (sex === 'f') stroke(g, Math.max(line * 0.8, hr * 0.07), mix(hair, skin, 0.5), [[hr * 0.6, 0], [-hr * 0.7, 0]]); // a parting
        else for (const y of [-0.42, 0, 0.42]) stroke(g, Math.max(line * 0.7, hr * 0.06), shade(hair, 0.2), [[hr * 0.44, y * hr], [-hr * 0.7, y * hr * 1.1]]);
      }
    }
    g.restore();
    ring(g, 0, 0, hr, hr, Math.max(line * 0.8, 0.035), EDGE);
    if (top) headgear(g, px1, top, cap, hr, L, G, lt);
    if (L.rank) circlet(g, px1, L.rank, hr, era);
  }
  function headgear(g, px1, k, c, hr, L, G, lt) {
    const det = px1 >= 9, line = 1 / px1, rim = Math.max(line * 0.9, 0.04), dark = shade(c, -0.42);
    if (k === 'straw' || k === 'reed' || k === 'brim') {
      const R = hr * (k === 'straw' ? 1.52 : k === 'reed' ? 1.36 : 1.3);
      lit(g, 0, 0, R, R, c, lt, 0.22, 0.2);
      ring(g, 0, 0, R, R, rim, dark);
      if (k === 'reed') {
        // a cone of reeds, its ribs meeting at the top
        g.strokeStyle = shade(c, -0.25); g.lineWidth = Math.max(line * 0.8, 0.035);
        g.beginPath();
        for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; g.moveTo(0, 0); g.lineTo(Math.cos(a) * R * 0.94, Math.sin(a) * R * 0.94); }
        g.stroke();
        ring(g, 0, 0, R * 0.62, R * 0.62, hr * 0.13, '#3f6e9c');
        return;
      }
      if (k === 'straw' && det) ring(g, 0, 0, R * 0.82, R * 0.82, Math.max(line * 0.7, 0.03), shade(c, -0.2));
      lit(g, 0, 0, hr * 0.7, hr * 0.74, shade(c, 0.06), lt, 0.3, 0.12);
      ring(g, 0, 0, hr * 0.72, hr * 0.76, hr * 0.16, k === 'straw' ? '#8a4a2a' : G.shell ? '#5a4630' : '#e0b84a');
      if (G.shell) ell(g, hr * 1.0, 0, hr * 0.18, hr * 0.22, '#f4ecd8'); // the pilgrim's shell
      else if (k === 'brim') { stroke(g, hr * 0.24, '#f4efe0', [[hr * 0.3, hr * 0.8], [-hr * 1.1, hr * 1.15]]); } // a trader's feather
      return;
    }
    if (k === 'veil') {
      // a cloth over the hair, falling behind, the face showing
      g.fillStyle = shade(c, -0.08);
      g.beginPath(); g.ellipse(-hr * 0.42, 0, hr * 1.1, hr * 1.16, 0, 0.72, TAU - 0.72); g.quadraticCurveTo(hr * 0.12, 0, hr * 0.42, hr * 0.76); g.fill();
      lit(g, -hr * 0.4, 0, hr * 0.8, hr * 0.92, c, lt, 0.2, 0.06);
      ring(g, -hr * 0.42, 0, hr * 1.1, hr * 1.16, rim, dark, 0.72, TAU - 0.72);
      return;
    }
    if (k === 'hood') {
      // pulled up, with its point behind
      g.beginPath(); g.moveTo(hr * 0.5, hr * 0.86); g.quadraticCurveTo(-hr * 0.4, hr * 1.5, -hr * 1.62, 0); g.quadraticCurveTo(-hr * 0.4, -hr * 1.5, hr * 0.5, -hr * 0.86); g.quadraticCurveTo(hr * 0.16, 0, hr * 0.5, hr * 0.86);
      const gr = g.createLinearGradient(lt[0] * hr, lt[1] * hr, -lt[0] * hr, -lt[1] * hr);
      gr.addColorStop(0, shade(c, 0.22)); gr.addColorStop(1, shade(c, -0.25));
      g.fillStyle = gr; g.fill();
      g.strokeStyle = dark; g.lineWidth = rim; g.stroke();
      if (det) stroke(g, rim, dark, [[hr * 0.2, 0], [-hr * 1.4, 0]]);
      if (L.hood) ring(g, -hr * 0.1, 0, hr * 0.78, hr * 0.98, hr * 0.16, eraOf(L) <= 1 ? '#a08a6c' : '#e2d8c4', -0.95, 0.95);
      return;
    }
    if (k === 'band') { ring(g, 0, 0, hr * 0.92, hr * 0.92, hr * 0.26, c); ell(g, -hr * 1.05, 0, hr * 0.24, hr * 0.2, c); return; }
    if (k === 'priest') { if (L.sex === 'f') headgear(g, px1, 'veil', c, hr, L, G, lt); return; } // a man's crown is shaved
    if (k === 'thong') {
      // a leather thong round the brow; a healer's has feathers tucked in it
      ring(g, 0, 0, hr * 0.94, hr * 0.94, hr * 0.16, c);
      if (G.feather) for (const [y, f] of [[0.5, '#f4efe0'], [0.85, '#b5452f']]) stroke(g, hr * 0.2, f, [[-hr * 0.5, hr * y], [-hr * 1.5, hr * (y + 0.5)]]);
      return;
    }
    if (k === 'fur' || k === 'antlers') {
      pelt(g, px1, -hr * 0.28, 0, hr * 0.98, hr * 1.04, c, lt, 13);
      if (k === 'antlers') for (const y of [-1, 1]) {
        // a stag's antlers, spreading to the sides
        const P = [[-hr * 0.1, y * hr * 0.4], [-hr * 0.5, y * hr * 1.15], [-hr * 0.1, y * hr * 1.75]], Q = [[-hr * 0.5, y * hr * 1.15], [-hr * 1.05, y * hr * 1.5]];
        for (const [lw, col] of [[0.26, '#5a4426'], [0.15, '#e6d6b0']]) { stroke(g, hr * lw, col, P); stroke(g, hr * lw, col, Q); }
      }
      return;
    }
    // close caps: felt, coif, kerchief, wrap, a miner's leather
    lit(g, -hr * 0.24, 0, hr * 0.94, hr * 1.02, c, lt, 0.24, 0.2);
    ring(g, -hr * 0.24, 0, hr * 0.94, hr * 1.02, rim, dark);
    if (k === 'felt') { ring(g, -hr * 0.24, 0, hr * 0.9, hr * 0.98, hr * 0.24, shade(c, -0.25)); ell(g, -hr * 0.24, 0, hr * 0.16, hr * 0.16, shade(c, 0.3)); }
    else if (k === 'coif') stroke(g, hr * 0.1, dark, [[hr * 0.6, 0], [-hr * 1.1, 0]]);
    else if (k === 'kerchief') { ell(g, -hr * 1.2, 0, hr * 0.3, hr * 0.24, c); if (det) for (const [x, y] of [[-0.5, 0.4], [-0.5, -0.4], [0.1, 0], [-0.8, 0]]) ell(g, x * hr, y * hr, hr * 0.12, hr * 0.12, '#f4ead0'); }
    else if (k === 'wrap') for (const q of [0.35, 0.7]) ring(g, -hr * 0.24, 0, hr * q, hr * q * 1.05, hr * 0.09, shade(c, -0.25));
    else if (k === 'lamp') { ell(g, hr * 0.62, 0, hr * 0.32, hr * 0.32, 'rgba(255,196,80,0.55)'); ell(g, hr * 0.62, 0, hr * 0.18, hr * 0.18, '#ffe9a0'); }
  }
  function circlet(g, px1, rank, hr, era) {
    if (era <= 2) {
      // no gold yet: feathers in a thong for those who still wear hides, shell and amber on a cord once there is cloth
      ring(g, 0, 0, hr * 0.9, hr * 0.9, hr * 0.18, era <= 1 ? '#4a2e1c' : '#e9dfc6');
      if (era <= 1) for (const a of rank === 2 ? [2.1, 2.6, Math.PI, -2.6, -2.1] : [2.7, -2.7]) {
        const u = Math.cos(a) * hr, v = Math.sin(a) * hr;
        stroke(g, hr * 0.26, '#f4efe0', [[u * 0.8, v * 0.8], [u * 1.5, v * 1.5]]);
        stroke(g, hr * 0.24, '#33241a', [[u * 1.5, v * 1.5], [u * 1.7, v * 1.7]]);
      } else for (let k = 0; k < (rank === 2 ? 8 : 4); k++) { const a = (k / (rank === 2 ? 8 : 4)) * TAU; ell(g, Math.cos(a) * hr * 0.9, Math.sin(a) * hr * 0.9, hr * 0.17, hr * 0.17, '#d9812a'); }
      return;
    }
    if (rank === 2 && era < 5) {
      // a broad band of beaten bronze, later of gold with a stone at the brow
      ring(g, 0, 0, hr * 0.88, hr * 0.88, hr * 0.36, era === 3 ? '#7a4c16' : '#8a6410');
      ring(g, 0, 0, hr * 0.88, hr * 0.88, hr * 0.24, era === 3 ? '#dc9a44' : '#f2cc50');
      ell(g, hr * 0.88, 0, hr * 0.2, hr * 0.24, era === 3 ? '#e8b868' : '#c02a3a');
      return;
    }
    if (rank === 1) { ring(g, 0, 0, hr * 0.84, hr * 0.84, hr * 0.2, '#dcb44a'); return; }
    // the ruler's gold crown, its points outward
    g.fillStyle = '#f2cc50';
    g.beginPath();
    for (let k = 0; k <= 16; k++) { const a = (k / 16) * TAU, q = hr * (k % 2 ? 0.96 : 1.3); g.lineTo(Math.cos(a) * q, Math.sin(a) * q); }
    for (let k = 16; k >= 0; k--) { const a = (k / 16) * TAU; g.lineTo(Math.cos(a) * hr * 0.72, Math.sin(a) * hr * 0.72); }
    g.fill();
    g.strokeStyle = '#7a5410'; g.lineWidth = Math.max(0.8 / px1, 0.035); g.stroke();
    for (const a of [0, TAU / 4, TAU / 2, -TAU / 4]) ell(g, Math.cos(a) * hr * 0.88, Math.sin(a) * hr * 0.88, hr * 0.1, hr * 0.1, '#c02a3a');
  }

  // the sleeve, and the hand at its end, a little out from the side; bare to the shoulder at hot work and in children
  function arm(g, px1, L, lt) {
    const era = eraOf(L), bare = !L.cold && (gearOf(L).bare || L.band < 2 || (era === 0 && !L.rank)), k = L.sex === 'f' && L.band > 1 ? 0.85 : 1;
    const top = L.cold && L.band > 1 ? (era <= 1 ? furOf(L) : mix(L.wool, L.cloth, 0.4)) : L.cloth, w = Math.max(0.9 / px1, 0.035);
    ell(g, 0.12, 0.1, 0.19 * k, 0.18 * k, L.skin);
    g.strokeStyle = EDGE; g.lineWidth = w; g.stroke();
    lit(g, -0.04, 0, 0.32 * k, 0.24 * k, bare ? L.skin : top, lt, 0.16, 0.16);
    ring(g, -0.04, 0, 0.32 * k, 0.24 * k, w, EDGE);
    if (era === 5 && !bare && !L.war && px1 >= 9) ell(g, 0.2, 0.05, 0.09 * k, 0.17 * k, '#efe8d6'); // the shift showing at the cuff
  }

  // ---------- what they hold ----------
  // a tool, along +x from the hand
  function tool(g, px1, k) {
    const wood = '#7a5a36', iron = '#9a9ca0', w = Math.max(1.1 / px1, 0.1);
    const stick = (x0, x1, c, lw) => stroke(g, lw, c, [[x0, 0], [x1, 0]]);
    if (k === 'hoe') { stick(-0.5, 1.7, wood, w); g.fillStyle = iron; g.fillRect(1.6, -0.04, 0.16, 0.4); }
    else if (k === 'sickle') {
      stick(-0.1, 0.45, wood, w * 1.3);
      g.strokeStyle = '#b4b8bc'; g.lineWidth = w * 1.1;
      g.beginPath(); g.moveTo(0.45, 0); g.quadraticCurveTo(0.75, -0.5, 1.2, -0.3); g.quadraticCurveTo(1.5, 0, 1.3, 0.35); g.stroke();
    } else if (k === 'axe') {
      stick(-0.2, 1.15, wood, w * 1.1);
      g.fillStyle = iron;
      g.beginPath(); g.moveTo(0.85, 0); g.lineTo(0.95, 0.42); g.lineTo(1.2, 0.46); g.lineTo(1.15, 0); g.fill();
    } else if (k === 'spear') {
      stick(-0.9, 2.0, wood, w);
      g.fillStyle = '#c8c4b8';
      g.beginPath(); g.moveTo(1.95, -0.1); g.lineTo(2.4, 0); g.lineTo(1.95, 0.1); g.fill();
    } else if (k === 'hammer') { stick(-0.05, 0.75, wood, w * 1.1); g.fillStyle = '#5a5a60'; g.fillRect(0.66, -0.2, 0.2, 0.4); }
    else if (k === 'pick') {
      stick(-0.1, 0.95, wood, w * 1.1);
      g.strokeStyle = '#6a6a70'; g.lineWidth = w * 1.2;
      g.beginPath(); g.moveTo(0.78, -0.42); g.quadraticCurveTo(1.0, 0, 0.78, 0.42); g.stroke();
    } else if (k === 'rake') { stick(-0.4, 1.0, wood, w); stick(1.0, 1.7, '#5a5a60', w * 0.9); g.fillStyle = '#d8602a'; g.fillRect(1.62, -0.14, 0.09, 0.28); } // the furnace iron
    else if (k === 'staff' || k === 'stick') {
      const x = k === 'staff' ? 1.6 : 0.95;
      stick(-0.6, x, '#6e5236', w * 1.2);
      ell(g, x, 0, 0.11, 0.11, '#5a4028');
    } else if (k === 'crook') {
      stick(-0.6, 1.55, '#6e5236', w);
      g.beginPath(); g.arc(1.55, 0.18, 0.18, -Math.PI / 2, Math.PI / 2); g.stroke();
    } else if (k === 'rod') {
      stick(-0.3, 2.6, '#8a6a40', w * 0.7);
      g.strokeStyle = 'rgba(230,230,220,0.7)'; g.lineWidth = w * 0.35;
      g.beginPath(); g.moveTo(2.6, 0); g.quadraticCurveTo(2.7, 0.4, 2.5, 0.7); g.stroke();
    } else if (k === 'basket') {
      ell(g, 0.15, 0.1, 0.42, 0.36, '#9a7444');
      ell(g, 0.15, 0.1, 0.32, 0.27, '#6e5030');
      if (px1 >= 10) ring(g, 0.15, 0.1, 0.38, 0.32, w * 0.4, '#b89060');
      for (const [x, y, c] of [[0.08, 0.02, '#c83a3a'], [0.24, 0.14, '#8a2a4a'], [0.1, 0.2, '#c83a3a']]) ell(g, x, y, 0.08, 0.08, c);
    }
  }
  // which load it is: food looks like what it came from
  function loadOf(kind, job, task) {
    if (kind !== 'food') return kind;
    if (task === 'hunt' || job === 2) return 'game';
    if (task === 'fish' || job === 3) return 'fish';
    if (task === 'farm' || task === 'thresh' || job === 4) return 'sheaf';
    if (task === 'forage' || job === 1) return 'berries';
    return 'sack';
  }
  // a load, about the middle of the one who carries it
  function load(g, px1, k) {
    const line = Math.max(0.9 / px1, 0.045), edge = 'rgba(30,20,12,0.6)';
    const blob = (x, y, rx, ry, c) => { ell(g, x, y, rx, ry, c); ring(g, x, y, rx, ry, line, edge); };
    if (k === 'wood') {
      // logs on the right shoulder
      for (const [y, c] of [[-0.92, '#6e4826'], [-0.62, '#845a32'], [-0.77, '#9a6e40']]) {
        stroke(g, 0.32, '#3a2512', [[-1.1, y], [1.05, y]]);
        stroke(g, 0.24, c, [[-1.1, y], [1.05, y]]);
        ell(g, 1.12, y, 0.07, 0.12, '#e0bf8a');
      }
    } else if (k === 'game') {
      // a deer across the shoulders, legs in front
      for (const y of [-0.62, 0.62]) for (const d of [0, 0.16]) stroke(g, 0.08, '#5a3a22', [[-0.2, y], [0.5, y * 0.62 + d]]);
      blob(-0.34, 0, 0.32, 0.86, '#9a6638');
      blob(-0.26, -1.0, 0.18, 0.24, '#8a5a30');
      ell(g, -0.46, 0.72, 0.1, 0.16, '#efe4cc');
    } else if (k === 'fish') {
      // a string of fish from the hand
      for (const [x, y] of [[0.36, -0.78], [0.62, -0.62], [0.86, -0.82]]) {
        blob(x, y, 0.12, 0.3, '#a9bcc8');
        g.fillStyle = '#7d93a2';
        g.beginPath(); g.moveTo(x, y + 0.26); g.lineTo(x - 0.13, y + 0.48); g.lineTo(x + 0.13, y + 0.48); g.fill();
      }
    } else if (k === 'sheaf') {
      // a sheaf held across the chest, ears to one side
      for (const d of [-0.18, -0.09, 0, 0.09, 0.18]) stroke(g, 0.11, d > 0 ? '#c99a3a' : '#e2bb58', [[0.68 + d * 0.5, -0.62], [0.68 + d, 0.2], [0.7 + d * 2.2, 0.86]]);
      stroke(g, 0.12, '#8a5a24', [[0.54, 0.08], [0.84, 0.08]]);
    } else if (k === 'berries') {
      blob(0.66, 0, 0.36, 0.46, '#a67c48');
      ell(g, 0.66, 0, 0.25, 0.34, '#5a3a20');
      for (const [x, y] of [[0.56, -0.16], [0.74, -0.1], [0.6, 0.06], [0.76, 0.14], [0.58, 0.24]]) ell(g, x, y, 0.1, 0.1, '#c8323c');
    } else if (k === 'stone' || k === 'ore') {
      blob(0.62, 0, 0.4, 0.5, '#7a5a36');
      const c = k === 'ore' ? ['#5c5e68', '#a0623a', '#74767e'] : ['#c9c4b6', '#aaa596', '#dad6ca'];
      [[0.52, -0.2], [0.74, 0.0], [0.54, 0.2]].forEach(([x, y], i) => ell(g, x, y, 0.18, 0.18, c[i]));
    } else if (k === 'pots') {
      for (const y of [-0.3, 0.3]) { blob(0.64, y, 0.28, 0.28, '#b8623a'); ell(g, 0.64, y, 0.14, 0.14, '#4a2414'); }
    } else if (k === 'hides' || k === 'clothes') {
      const C = k === 'hides' ? ['#8a5c36', '#b58a5c'] : ['#c8553f', '#4e86a8'];
      C.forEach((c, i) => { stroke(g, 0.32, '#3a2512', [[0.52 + i * 0.28, -0.6], [0.52 + i * 0.28, 0.6]]); stroke(g, 0.25, c, [[0.52 + i * 0.28, -0.6], [0.52 + i * 0.28, 0.6]]); });
    } else if (k === 'tools') {
      for (const y of [-0.2, 0, 0.2]) { stroke(g, 0.1, '#7a5a36', [[0.6, -0.7 + y * 0.3], [0.6 + y, 0.6]]); ell(g, 0.6 + y, 0.66, 0.1, 0.14, '#aeb2ba'); }
    } else {
      // a sack over the shoulder; loot gleams at its mouth
      blob(-0.52, -0.42, 0.5, 0.46, k === 'loot' ? '#8a6a3a' : '#cdb58a');
      stroke(g, 0.12, k === 'loot' ? '#5a4020' : '#98805a', [[-0.16, -0.56], [0.24, -0.66]]);
      if (k === 'loot') for (const [x, y] of [[-0.5, -0.5], [-0.32, -0.36], [-0.62, -0.28]]) ell(g, x, y, 0.12, 0.12, '#f0c840');
    }
  }

  // ---------- too far out for pictures: the outline and the colour on top ----------
  function far(c, x, y, r, fx, fy, L) {
    const G = gearOf(L), a = Math.atan2(fy, fx), kid = L.band < 2, dress = !kid && (L.sex === 'f' || G.robe);
    c.fillStyle = 'rgba(30,20,12,0.5)';
    const shape = (k) => {
      c.beginPath();
      if (L.rank && !L.war) { c.moveTo(x, y); c.ellipse(x - fx * r * 0.5, y - fy * r * 0.5, r * 1.15 + k, r * 0.95 + k, a, 0, TAU); }
      else c.ellipse(x, y, r * (dress ? 0.9 : kid ? 0.7 : 0.6) + k, r * (dress ? 0.9 : kid ? 0.75 : 1) + k, a, 0, TAU);
      c.fill();
    };
    shape(0.6);
    c.fillStyle = L.rank && !L.war && eraOf(L) <= 2 ? (L.rank === 2 ? '#3f2c20' : '#77706a') : L.rank === 2 && !L.war && eraOf(L) === 5 ? RULER : L.cloth;
    shape(0);
    const hr = r * (kid ? 0.62 : 0.54), hx = x + fx * r * 0.14, hy = y + fy * r * 0.12 - r * 0.15;
    c.fillStyle = L.skin;
    c.beginPath(); c.arc(hx, hy, hr, 0, TAU); c.fill();
    const wide = G.head === 'straw' || G.head === 'reed' || G.head === 'brim';
    c.fillStyle = L.rank ? (eraOf(L) <= 2 ? '#e9dfc6' : '#f0c850') : G.head && G.head !== 'priest' && G.head !== 'thong' ? G.cap : (eraOf(L) >= 2 && L.scarf) || L.hair;
    c.beginPath(); c.arc(hx - (wide ? 0 : fx * hr * 0.4), hy - (wide ? 0 : fy * hr * 0.4), hr * (wide ? 1.35 : 0.92), 0, TAU); c.fill();
  }

  return { body, head, arm, tool, load, loadOf, far, armOut, bodyBox, rankCloth, clothOf, gearOf };
})();
