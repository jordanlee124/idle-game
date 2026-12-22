// Bare ground, painted pixel by pixel from smooth noise so nothing follows the tile grid: land that has lost its
// soil, land white with salt, and the trodden earth round houses. tribe-map.js says where; this file says how it looks.
const GroundArt = (() => {
  // the same noise as the map's own ground (tribe-map.js hands it over once)
  let h = null, vnoise = null;
  function use(fns) {
    h = fns.h;
    vnoise = fns.vnoise;
  }
  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const step = (a, b, v) => {
    const t = clamp((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const mix = (a, b, t) => a + (b - a) * t;

  // How near a point is to the edge between two cells of a jittered grid (0 on the edge): the cracks of a dried crust
  function crack(x, y, k) {
    const cx = Math.floor(x), cy = Math.floor(y);
    let a = 9, b = 9;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const s = ((cx + i) & 0xffff) * 65537 + ((cy + j) & 0xffff);
        const dx = cx + i + 0.15 + h(s, k) * 0.7 - x, dy = cy + j + 0.15 + h(s, k + 1) * 0.7 - y, d = dx * dx + dy * dy;
        if (d < a) {
          b = a;
          a = d;
        } else if (d < b) b = d;
      }
    return Math.sqrt(b) - Math.sqrt(a);
  }

  // Worn land for tiles x0.. (nw x nh of them), P pixels a tile, as image data. at(x, y) gives a tile's level
  // (0 sound, 1-3 soil lost, 4-6 salted), tilled(x, y) whether crops stand on it, shore(fx, fy) the distance to
  // the water (land negative).
  function worn(g, x0, y0, nw, nh, P, at, tilled, shore) {
    const w = nw * P, img = g.createImageData(w, nh * P), out = img.data;
    const soil = (x, y) => { const l = at(x, y); return l > 0 && l < 4 ? l : 0; };
    const salt = (x, y) => { const l = at(x, y); return l >= 4 ? l - 3 : 0; };
    for (let ty = 0; ty < nh; ty++)
      for (let tx = 0; tx < nw; tx++) {
        const X = x0 + tx, Y = y0 + ty;
        let any = 0;
        for (let j = -2; j <= 2 && !any; j++) for (let i = -2; i <= 2; i++) if (at(X + i, Y + j)) { any = 1; break; }
        if (any) for (let v = 0; v < P; v++) for (let u = 0; u < P; u++) pixel(X + (u + 0.5) / P, Y + (v + 0.5) / P, ((ty * P + v) * w + tx * P + u) * 4);
      }
    return img;

    function pixel(fx, fy, o) {
      // pushed about by noise at two sizes, so a patch's edge wanders and frays
      const mx = vnoise(fx * 0.8, fy * 0.8, 201) - 0.5, my = vnoise(fx * 0.8, fy * 0.8, 202) - 0.5;
      const fine = vnoise(fx * 3.3, fy * 3.3, 203), patch = vnoise(fx * 1.35, fy * 1.35, 204);
      const x = fx - 0.5 + mx * 1.3 + (fine - 0.5) * 0.3, y = fy - 0.5 + my * 1.3 + (patch - 0.5) * 0.3;
      const ix = Math.floor(x), iy = Math.floor(y), a = x - ix, b = y - iy;
      const w00 = (1 - a) * (1 - b), w10 = a * (1 - b), w01 = (1 - a) * b, w11 = a * b;
      const s0 = soil(ix, iy), s1 = soil(ix + 1, iy), s2 = soil(ix, iy + 1), s3 = soil(ix + 1, iy + 1);
      const c0 = salt(ix, iy), c1 = salt(ix + 1, iy), c2 = salt(ix, iy + 1), c3 = salt(ix + 1, iy + 1);
      const sl = s0 * w00 + s1 * w10 + s2 * w01 + s3 * w11, cl = c0 * w00 + c1 * w10 + c2 * w01 + c3 * w11;
      if (sl + cl < 0.1) return;
      const sc = (s0 ? w00 : 0) + (s1 ? w10 : 0) + (s2 ? w01 : 0) + (s3 ? w11 : 0), cc = (c0 ? w00 : 0) + (c1 ? w10 : 0) + (c2 ? w01 : 0) + (c3 ? w11 : 0);
      let keep = 1 - 0.45 * ((tilled(ix, iy) ? w00 : 0) + (tilled(ix + 1, iy) ? w10 : 0) + (tilled(ix, iy + 1) ? w01 : 0) + (tilled(ix + 1, iy + 1) ? w11 : 0));
      const sd = shore(fx, fy);
      keep *= clamp((-sd - 0.12) / 0.2);
      if (keep <= 0) return;
      const grit = (h(Math.floor(fx * 24) * 7919 + Math.floor(fy * 24), 205) - 0.5) * 0.1;
      let r = 0, gr = 0, bl = 0, al = 0;
      if (sl > 0.05) {
        // the soil gone: thin at first, with grass holding on in islands, then bare subsoil cut by rills
        const deep = clamp(sl / Math.max(0.2, sc) / 3), hold = (1 - deep) * 0.62;
        const k = step(0.3, 0.62, sc + (fine - 0.5) * 0.3 - step(0.42, 0.7, patch) * hold);
        const tone = vnoise(fx * 0.5, fy * 0.5, 206);
        r = mix(150, 172, tone);
        gr = mix(116, 140, tone) - deep * 10;
        bl = mix(80, 102, tone) - deep * 8;
        // rills: where the noise crosses its middle it draws long wandering lines (broken off in places, so none closes in a loop)
        const q = Math.abs(vnoise(fx * 0.95 + mx * 1.4, fy * 0.95 + my * 1.4, 207) - 0.5), wide = 0.008 + deep * 0.016;
        const rill = (1 - step(wide * 0.4, wide * 1.6, q)) * (0.3 + 0.7 * deep) * step(0.36, 0.6, vnoise(fx * 0.7, fy * 0.7, 210)), lip = step(wide * 1.2, wide * 2, q) * (1 - step(wide * 2, wide * 4.5, q));
        const l = (1 + (fine - 0.5) * 0.16 + grit) * (1 - rill * 0.34) + lip * 0.05 * deep;
        r *= l;
        gr *= l;
        bl *= l;
        al = k * mix(0.62, 0.94, deep);
      }
      if (cl > 0.05) {
        // salt: dead yellow grass and grey damp earth at the edge, then blooms of white that close into a cracked crust
        const deep = clamp(cl / Math.max(0.2, cc) / 3), k = step(0.16, 0.5, cc + (fine - 0.5) * 0.3 + (patch - 0.5) * 0.2);
        const heart = step(0.3, 0.8, cc + (patch - 0.5) * 0.5);
        const bloom = step(0.5 - deep * 0.2, 0.62 - deep * 0.16, vnoise(fx * 1.15, fy * 1.15, 208) * 0.55 + fine * 0.3 + patch * 0.15) * (0.35 + 0.65 * heart);
        let R = mix(166, 146, heart), G = mix(156, 134, heart), B = mix(108, 110, heart);
        R = mix(R, 229, bloom);
        G = mix(G, 224, bloom);
        B = mix(B, 210, bloom);
        let l = 1 + (fine - 0.5) * 0.1 + grit * 0.8;
        if (P >= 12) l *= 1 - 0.2 * (1 - step(0.02, 0.1, crack(fx * 2.6 + mx, fy * 2.6 + my, 209))) * heart * (0.4 + 0.6 * deep);
        const A = k * mix(0.6, 0.92, Math.max(heart * (0.5 + 0.5 * deep), bloom)), t = al + A > 0 ? A / (A + al * (1 - A)) : 0;
        r = mix(r, R * l, t);
        gr = mix(gr, G * l, t);
        bl = mix(bl, B * l, t);
        al = A + al * (1 - A);
      }
      out[o] = r;
      out[o + 1] = gr;
      out[o + 2] = bl;
      out[o + 3] = al * keep * 255;
    }
  }

  // A round of trodden earth, bare in the middle and breaking up into the grass: a picture n pixels wide over
  // "tiles" tiles, drawn once and laid under houses and whole villages.
  function trodden(n, tiles, seed) {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d'), img = g.createImageData(n, n), d = img.data;
    const ox = h(seed, 211) * 900, oy = h(seed, 212) * 900;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x + 0.5) / n * 2 - 1, v = (y + 0.5) / n * 2 - 1, fx = ox + (u + 1) * tiles / 2, fy = oy + (v + 1) * tiles / 2;
        const big = vnoise(fx * 0.55, fy * 0.55, 213), mid = vnoise(fx * 1.5, fy * 1.5, 214), fine = vnoise(fx * 4.2, fy * 4.2, 215);
        const a = clamp((1 - Math.hypot(u, v)) * 1.7) , k = step(0.18, 0.75, a + (big - 0.5) * 0.45 * (1 - a * 0.5) + (mid - 0.5) * 0.35 + (fine - 0.5) * 0.18) * step(0, 0.2, a);
        const l = 0.9 + mid * 0.14 + fine * 0.1, o = (y * n + x) * 4;
        d[o] = 132 * l;
        d[o + 1] = 107 * l;
        d[o + 2] = 73 * l;
        d[o + 3] = k * 255;
      }
    g.putImageData(img, 0, 0);
    return c;
  }

  // ---- small things lying on a beach or a bank, at (x, y) in pixels, P pixels a tile; k picks the shape ----
  // a tuft of dune grass or bank sedge: thin blades bent by the wind, with their shadow
  function tuft(c, x, y, P, k, cols, size) {
    const n = 9 + ((h(k, 221) * 6) | 0), R = P * size;
    c.lineCap = 'round';
    c.fillStyle = 'rgba(60,46,24,0.22)';
    c.beginPath();
    c.ellipse(x + R * 0.18, y + R * 0.2, R * 0.62, R * 0.42, 0.4, 0, 6.283);
    c.fill();
    c.lineWidth = Math.max(0.6, P * 0.022);
    for (let t = 0; t < cols.length; t++) {
      c.strokeStyle = cols[t];
      c.beginPath();
      for (let b = t; b < n; b += cols.length) {
        const a = (b / n) * 6.283 + h(k * 17 + b, 222) * 0.6, L = R * (0.6 + h(k * 17 + b, 223) * 0.55), ca = Math.cos(a), sa = Math.sin(a);
        c.moveTo(x + ca * R * 0.06, y + sa * R * 0.06);
        c.quadraticCurveTo(x + ca * L * 0.55, y + sa * L * 0.55, x + ca * L + L * 0.28, y + sa * L * 0.92 + L * 0.1);
      }
      c.stroke();
    }
  }
  const STONE = ['#8d877a', '#a59d8c', '#77736c', '#b9ad96'];
  function pebbles(c, x, y, P, k, n) {
    for (let b = 0; b < n; b++) {
      const a = h(k * 19 + b, 224) * 6.283, d = Math.sqrt(h(k * 19 + b, 225)) * P * 0.26, r = P * (0.018 + h(k * 19 + b, 226) * 0.034);
      const X = x + Math.cos(a) * d, Y = y + Math.sin(a) * d, t = h(k * 19 + b, 227) * 3;
      c.fillStyle = 'rgba(50,40,24,0.35)';
      c.beginPath();
      c.ellipse(X + r * 0.35, Y + r * 0.4, r * 1.1, r * 0.85, t, 0, 6.283);
      c.fill();
      c.fillStyle = STONE[(h(k * 19 + b, 228) * 4) | 0];
      c.beginPath();
      c.ellipse(X, Y, r, r * 0.78, t, 0, 6.283);
      c.fill();
      c.fillStyle = 'rgba(255,250,235,0.3)';
      c.beginPath();
      c.arc(X - r * 0.3, Y - r * 0.3, r * 0.35, 0, 6.283);
      c.fill();
    }
  }
  // a bleached log or branch left by the tide
  function driftwood(c, x, y, P, k) {
    const a = h(k, 229) * 6.283, L = P * (0.3 + h(k, 230) * 0.4), w = P * (0.035 + h(k, 231) * 0.03), bend = (h(k, 232) - 0.5) * L * 0.35;
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.lineCap = 'round';
    const line = (dx, dy, lw, col) => {
      c.strokeStyle = col;
      c.lineWidth = lw;
      c.beginPath();
      c.moveTo(-L / 2 + dx, dy);
      c.quadraticCurveTo(dx, bend + dy, L / 2 + dx, dy);
      if (h(k, 233) < 0.6) {
        c.moveTo(L * 0.1 + dx, bend * 0.45 + dy);
        c.lineTo(L * 0.27 + dx, bend * 0.3 + dy - L * 0.17);
      }
      c.stroke();
    };
    // (the shadow always falls down and to the right on the map, however the log lies)
    const q = w * 0.7;
    line(q * (Math.cos(a) + Math.sin(a)), q * (Math.cos(a) - Math.sin(a)), w * 1.1, 'rgba(60,46,26,0.32)');
    line(0, 0, w, '#8f8271');
    line(0, 0, w * 0.45, '#b9ad9a');
    c.restore();
  }
  // seaweed thrown up along the line of the last high water: small dark heaps, a few strands trailing out
  function wrack(c, x, y, P, k) {
    for (let t = 0; t < 2; t++) {
      c.fillStyle = t ? 'rgba(98,84,46,0.6)' : 'rgba(62,52,32,0.55)';
      c.beginPath();
      for (let b = 0; b < 9; b++) {
        const q = k * 23 + b + t * 9, X = x + (h(q, 234) - 0.5) * P * 0.3, Y = y + (h(q, 235) - 0.5) * P * 0.13, a = h(q, 236) * 3.14, r = P * (0.012 + h(q, 246) * 0.026);
        c.moveTo(X + Math.cos(a) * r * 1.8, Y + Math.sin(a) * r * 1.8);
        c.ellipse(X, Y, r * 1.8, r * 0.7, a, 0, 6.283);
      }
      c.fill();
    }
  }
  function shell(c, x, y, P, k) {
    const r = P * (0.022 + h(k, 237) * 0.016), a = h(k, 238) * 6.283;
    c.fillStyle = 'rgba(60,46,26,0.35)';
    c.beginPath();
    c.arc(x + r * 0.4, y + r * 0.4, r, 0, 6.283);
    c.fill();
    c.fillStyle = h(k, 239) < 0.6 ? '#f1e6d6' : '#dcb7a2';
    c.beginPath();
    c.moveTo(x - Math.cos(a) * r * 0.9, y - Math.sin(a) * r * 0.9);
    c.arc(x, y, r, a - 1.9, a + 1.9);
    c.fill();
  }

  return { use, worn, trodden, tuft, pebbles, driftwood, wrack, shell };
})();
