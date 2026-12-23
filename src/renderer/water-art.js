// What grows and lies in the water, painted into the close-up squares: reeds and bulrushes in the shallows, lily
// pads on still water, stones where a river can be waded and round the spring it rises from. tribe-map.js says
// where; this file says how it looks. Everything at (x, y) in pixels, P pixels a tile, k picks the shape.
const WaterArt = (() => {
  let h = null, vnoise = null; // the map's own noise (handed over once)
  function use(fns) {
    h = fns.h;
    vnoise = fns.vnoise;
  }
  const REED = ['#3f5f2a', '#5f8437', '#86a34c'], REED_DRY = ['#7a6534', '#a08a4c', '#c4ac6a'];
  // a stand of reeds, blades bent over by the wind, a few with the brown heads of bulrushes
  function reeds(c, x, y, P, k, dry) {
    const n = 9 + ((h(k, 401) * 7) | 0), R = P * (0.17 + h(k, 402) * 0.08), cols = dry ? REED_DRY : REED;
    c.fillStyle = 'rgba(12,32,30,0.3)';
    c.beginPath();
    c.ellipse(x + R * 0.3, y + R * 0.3, R * 0.95, R * 0.6, 0.5, 0, 6.283);
    c.fill();
    c.lineCap = 'round';
    c.lineWidth = Math.max(0.6, P * 0.02);
    for (let t = 0; t < 3; t++) {
      c.strokeStyle = cols[t];
      c.beginPath();
      for (let b = t; b < n; b += 3) {
        const q = k * 31 + b, X = x + (h(q, 403) - 0.5) * R * 1.3, Y = y + (h(q, 404) - 0.5) * R * 0.9, L = R * (0.6 + h(q, 405) * 0.6), a = -0.95 + (h(q, 406) - 0.5) * 1.5;
        c.moveTo(X, Y);
        c.quadraticCurveTo(X + Math.cos(a) * L * 0.5, Y + Math.sin(a) * L * 0.65, X + Math.cos(a) * L + L * 0.25, Y + Math.sin(a) * L);
      }
      c.stroke();
    }
    c.strokeStyle = dry ? '#6b4a2a' : '#5d3a20';
    c.lineWidth = Math.max(0.9, P * 0.036);
    c.beginPath();
    for (let b = 0; b < 3; b++) {
      if (h(k * 7 + b, 407) < 0.45) continue;
      const X = x + (h(k * 7 + b, 408) - 0.5) * R * 1.1, Y = y - R * (0.35 + h(k * 7 + b, 409) * 0.4);
      c.moveTo(X, Y);
      c.lineTo(X + P * 0.02, Y - P * 0.055);
    }
    c.stroke();
    c.lineCap = 'butt';
  }
  const PAD = ['#4d7d3b', '#5e9145', '#3f6c37', '#7a9a4a'];
  // a raft of lily pads, each with the notch in its rim, and here and there a flower
  function lilies(c, x, y, P, k, late) {
    const n = 4 + ((h(k, 411) * 5) | 0);
    for (let b = 0; b < n; b++) {
      const q = k * 29 + b, a = h(q, 412) * 6.283, d = Math.sqrt(h(q, 413)) * P * 0.3, r = P * (0.038 + h(q, 414) * 0.034), t = h(q, 415) * 6.283;
      const X = x + Math.cos(a) * d, Y = y + Math.sin(a) * d * 0.85;
      c.fillStyle = 'rgba(6,26,28,0.32)';
      c.beginPath();
      c.arc(X + r * 0.28, Y + r * 0.34, r, 0, 6.283);
      c.fill();
      c.fillStyle = late && h(q, 416) < 0.6 ? '#a08a3e' : PAD[(h(q, 417) * 4) | 0];
      c.beginPath();
      c.moveTo(X + Math.cos(t) * r * 0.15, Y + Math.sin(t) * r * 0.15);
      c.arc(X, Y, r, t + 0.28, t + 6.0);
      c.closePath();
      c.fill();
      c.strokeStyle = 'rgba(210,230,150,0.28)';
      c.lineWidth = Math.max(0.5, P * 0.008);
      c.beginPath();
      c.arc(X, Y, r * 0.86, 3.3, 4.9);
      c.stroke();
      if (late || h(q, 418) > 0.2) continue;
      const pink = h(k, 419) < 0.35;
      c.fillStyle = pink ? '#e9b3c4' : '#f4f1e6';
      c.beginPath();
      for (let p = 0; p < 7; p++) {
        const v = p * 0.898 + t, u = r * 0.42;
        c.moveTo(X + Math.cos(v) * u + u * 0.45, Y + Math.sin(v) * u);
        c.arc(X + Math.cos(v) * u, Y + Math.sin(v) * u, u * 0.45, 0, 6.283);
      }
      c.fill();
      c.fillStyle = '#e8c548';
      c.beginPath();
      c.arc(X, Y, r * 0.24, 0, 6.283);
      c.fill();
    }
  }
  const ROCK = ['#7f7b72', '#938c7f', '#6d6c69'];
  // a stone standing out of the water, wet and dark at its foot; (fx, fy) the current that breaks round it
  function stone(c, x, y, r, k, fx, fy, snow, moss) {
    const n = 8, pt = (s, dx, dy) => {
      c.beginPath();
      for (let b = 0; b < n; b++) {
        const a = (b / n) * 6.283, q = r * s * (0.8 + h(k * 13 + b, 421) * 0.36);
        c[b ? 'lineTo' : 'moveTo'](x + dx + Math.cos(a) * q, y + dy + Math.sin(a) * q * 0.82);
      }
      c.closePath();
    };
    const v = Math.hypot(fx, fy);
    if (v > 0.2 && snow < 0.5) {
      // white water: heaped against the upstream side, and two lines trailing off below
      const a = Math.atan2(fy, fx);
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(232,242,240,0.55)';
      c.lineWidth = r * 0.3;
      c.beginPath();
      c.arc(0, 0, r * 1.12, 2.1, 4.18);
      c.stroke();
      c.strokeStyle = 'rgba(232,242,240,0.3)';
      c.lineWidth = r * 0.2;
      c.beginPath();
      for (const sg of [-1, 1]) {
        c.moveTo(-r * 0.2, sg * r * 1.05);
        c.quadraticCurveTo(r * 1.2, sg * r * 1.15, r * (2.2 + h(k, 422 + sg) * 1.2), sg * r * 0.7);
      }
      c.stroke();
      c.restore();
    }
    c.fillStyle = 'rgba(14,30,32,0.42)';
    pt(1.16, r * 0.2, r * 0.26);
    c.fill();
    c.fillStyle = '#4d4b46';
    pt(1.02, 0, r * 0.06);
    c.fill();
    c.fillStyle = ROCK[(h(k, 424) * 3) | 0];
    pt(0.86, -r * 0.05, -r * 0.08);
    c.fill();
    c.fillStyle = snow > 0.3 ? '#eef3f8' : moss && h(k, 425) < 0.6 ? '#75853f' : 'rgba(255,250,232,0.24)';
    pt(snow > 0.3 ? 0.66 : 0.5, -r * 0.2, -r * 0.24);
    c.fill();
  }

  // What stands in the water of tile (x, y). w is the waters of the world (WaterGL.field), shore(fx, fy) the distance
  // from the bank in tiles, season { snow, autumn } or null in spring and summer, busy whether people work this shore.
  function tile(c, x, y, i, P, w, shore, season, busy) {
    const snow = season ? season.snow : 0, dry = snow > 0 || (season && season.autumn > 0.4), kind = w.kind[i];
    if (kind < 2) return; // the open sea has none of this
    const v = Math.hypot(w.fx[i], w.fy[i]);
    if (w.shoal[i]) {
      // a ford: a scatter of stones to step across on
      for (let b = 0; b < 6; b++) {
        const q = i * 11 + b, fx = x + 0.1 + h(q, 431) * 0.8, fy = y + 0.1 + h(q, 432) * 0.8;
        if (shore(fx, fy) > 0.03) stone(c, fx * P, fy * P, P * (0.035 + h(q, 433) * 0.05), q, w.fx[i], w.fy[i], snow, false);
      }
      return;
    }
    if (w.head[i]) {
      // where a river rises: mossy boulders round the spring
      for (let b = 0; b < 9; b++) {
        const q = i * 11 + b, a = (b / 9) * 6.283 + h(q, 434) * 0.5;
        let d = 0.12;
        while (d < 1 && shore(x + 0.5 + Math.cos(a) * d, y + 0.5 + Math.sin(a) * d) > 0.02) d += 0.05;
        // (none on the way the water leaves by)
        if (d < 1 && Math.cos(a) * w.fx[i] + Math.sin(a) * w.fy[i] < v * 0.55) stone(c, (x + 0.5 + Math.cos(a) * d) * P, (y + 0.5 + Math.sin(a) * d) * P, P * (0.06 + h(q, 435) * 0.07), q, 0, 0, snow, true);
      }
      return;
    }
    if (v > 0.2 && h(i, 436) < 0.14) {
      // now and then a rock in the stream
      const fx = x + 0.25 + h(i, 437) * 0.5, fy = y + 0.25 + h(i, 438) * 0.5;
      if (shore(fx, fy) > 0.12) stone(c, fx * P, fy * P, P * (0.06 + h(i, 439) * 0.06), i, w.fx[i], w.fy[i], snow, true);
    }
    if (busy) return;
    // reeds stand along some banks and not others, thickest on still water; lilies lie further out
    const bed = vnoise(x * 0.23, y * 0.23, 440), still = v < 0.2;
    for (let b = 0; b < 6; b++) {
      const q = i * 11 + b, fx = x + h(q, 441), fy = y + h(q, 442), sd = shore(fx, fy);
      if (bed > (still ? 0.5 : 0.6) && sd > -0.04 && sd < (still ? 0.42 : 0.16) && h(q, 443) < 0.85) reeds(c, fx * P, fy * P, P, q, dry);
      else if (still && !snow && bed > 0.42 && bed < 0.66 && sd > 0.34 && sd < 1.1 && h(q, 444) < 0.3 + (bed - 0.42) * 2) lilies(c, fx * P, fy * P, P, q, dry);
    }
  }

  return { use, tile, reeds, lilies, stone };
})();
if (typeof module !== 'undefined') module.exports = WaterArt;
