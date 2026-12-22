// The shape of the ways people walk and drive: streets, squares, country roads and worn footpaths.
// Pure geometry in world tiles, no drawing (see drawWays and drawLanes in tribe-map.js). Every way is a
// ribbon: a line with a width that swells where it opens into another way or a square, and that narrows
// and frays out where nobody goes any further. All ribbons and rounds are wound the same way round, so
// any number of them filled as one path run together with no seams, edges or darker overlaps.
const Ways = (() => {
  const STEP = 0.25; // tiles between two points of a ribbon
  const LANE_HW = 0.365, MAIN_HW = 0.43, ROAD_HW = 0.25; // half widths: a lane, a main street, a country road
  const GREEN_R = 0.9; // the trodden ground round a village fire

  const hash = (i, k) => {
    let n = Math.imul((i | 0) ^ Math.imul(k + 1, 374761393), 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (u) => u * u * (3 - 2 * u);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // smooth noise along a line, about -1..1
  function wobble(seed, d) {
    const i = Math.floor(d), f = ease(d - i);
    return (hash(seed + i, 5) * (1 - f) + hash(seed + i + 1, 5) * f) * 2 - 1;
  }
  // a line as points STEP apart, each [x, y, how far along]
  function resample(pts) {
    const out = [[pts[0][0], pts[0][1], 0]];
    let done = 0, next = STEP;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], l = Math.hypot(x2 - x1, y2 - y1);
      while (l > 0 && next <= done + l) {
        const t = (next - done) / l;
        out.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, next]);
        next += STEP;
      }
      done += l;
    }
    const e = pts[pts.length - 1], q = out[out.length - 1];
    if (done - q[2] > STEP * 0.4 || out.length < 2) out.push([e[0], e[1], done]);
    else out[out.length - 1] = [e[0], e[1], done];
    return out;
  }
  // round off the corners of a line (never its ends, nor a point `fixed` says to keep)
  function round(pts, fixed) {
    let cur = pts;
    for (let it = 0; it < 2; it++) {
      const out = [cur[0]];
      for (let i = 1; i + 1 < cur.length; i++) {
        const p = cur[i], a = cur[i - 1], b = cur[i + 1];
        if (fixed && fixed(p)) {
          out.push(p);
          continue;
        }
        for (const q of [a, b]) {
          const t = Math.min(0.3, 0.9 / (dist(p, q) || 1));
          out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
      }
      out.push(cur[cur.length - 1]);
      cur = out;
    }
    return cur;
  }
  // the nearest point on a line: [distance, x, y, how far along]
  function nearest(line, x, y) {
    let best = [Infinity, 0, 0, 0];
    for (let i = 0; i + 1 < line.length; i++) {
      const [x1, y1, d1] = line[i], [x2, y2, d2] = line[i + 1], vx = x2 - x1, vy = y2 - y1, l = vx * vx + vy * vy;
      const t = l ? clamp(((x - x1) * vx + (y - y1) * vy) / l, 0, 1) : 0;
      const px = x1 + vx * t, py = y1 + vy * t, d = Math.hypot(x - px, y - py);
      if (d < best[0]) best = [d, px, py, d1 + (d2 - d1) * t];
    }
    return best;
  }

  // ---------- ribbons ----------
  // How an end of a way looks: { k: 'join', r } opens into something r tiles wide round its last point;
  // 'fray' narrows and gives out; 'worn' stops short, and the rest of it is a tail that fades into the grass
  // (see tail); 'cut' simply stops (where another surface takes over); 'open' runs on at its full width;
  // 'into' narrows to the width of the road it goes on as.
  // The width at a point d along a way of length L, as a share of its full width
  function widthAt(w, d, L) {
    let m = 1;
    for (const [end, at] of [[w.a, d], [w.b, L - d]]) {
      if (end.k === 'join') {
        const u = clamp((at - end.r) / 0.6, 0, 1);
        m *= 1 + (end.amp == null ? 0.55 : end.amp) * (1 - u) * (1 - u);
      } else if (end.k === 'fray') {
        const len = Math.min(end.len || 1.8, L * 0.6);
        m *= at >= len ? 1 : 0.4 + 0.6 * Math.sqrt(at / len);
      } else if (end.k === 'into') {
        // a street going on as a country road narrows to its width
        const u = ease(clamp(at / Math.min(1.8, L * 0.6), 0, 1));
        m *= Math.min(1, ROAD_HW / w.hw) * (1 - u) + u;
      } else if (end.k === 'thin') {
        m *= 0.62 + 0.38 * ease(clamp(at / L, 0, 1));
      }
    }
    return m;
  }
  // Lay a way { line, hw, a, b, seed } into a path at `scale` times its width. With `trim`, only the part
  // clear of whatever it opens into, and of its frayed ends (for the wheel ruts).
  function ribbon(path, w, scale, trim) {
    let line = w.line;
    const L = line[line.length - 1][2];
    const cut = (e) => (e.k === 'worn' ? tailLen(w, L) : !trim ? 0 : e.k === 'join' ? e.r + 0.05 : e.k === 'fray' ? Math.min(e.len || 1.8, L * 0.6) * 0.45 : 0);
    const from = cut(w.a), to = L - cut(w.b);
    if (from > 0 || to < L) line = line.filter((p) => p[2] >= from && p[2] <= to);
    if (trim && w.gaps) {
      // no ruts across the squares and greens it passes through
      let run = [];
      for (const p of line) {
        if (!w.gaps(p[0], p[1])) run.push(p);
        else {
          strip(path, w, run, L, scale, trim);
          run = [];
        }
      }
      line = run;
    }
    strip(path, w, line, L, scale, trim);
  }
  function strip(path, w, line, L, scale, trim) {
    const n = line.length;
    if (n < 2) return;
    const left = [], right = [];
    for (let i = 0; i < n; i++) {
      const p = line[i], q = line[Math.max(0, i - 1)], r = line[Math.min(n - 1, i + 1)];
      const dx = r[0] - q[0], dy = r[1] - q[1], l = Math.hypot(dx, dy) || 1, nx = dy / l, ny = -dx / l;
      const full = w.w ? w.w[Math.round(p[2] / STEP)] || w.w[w.w.length - 1] : w.hw;
      const base = full * widthAt(w, p[2], L) * scale, rough = trim ? 0.04 : w.rough == null ? 0.09 : w.rough;
      const a = base * (1 + rough * (wobble(w.seed, p[2] * 1.7) + 0.6 * wobble(w.seed + 77, p[2] * 5)));
      const b = base * (1 + rough * (wobble(w.seed + 31, p[2] * 1.7) + 0.6 * wobble(w.seed + 101, p[2] * 5)));
      left.push([p[0] + nx * a, p[1] + ny * a]);
      right.push([p[0] - nx * b, p[1] - ny * b]);
      if (i && i < n - 1) {
        // a sharp bend: a round at the corner, so its outside doesn't gape
        const ax = p[0] - q[0], ay = p[1] - q[1], bx = r[0] - p[0], by = r[1] - p[1];
        if (ax * bx + ay * by < 0.85 * Math.hypot(ax, ay) * Math.hypot(bx, by)) disc(path, p[0], p[1], base);
      }
    }
    path.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < n; i++) path.lineTo(left[i][0], left[i][1]);
    for (let i = n - 1; i >= 0; i--) path.lineTo(right[i][0], right[i][1]);
    path.closePath();
  }
  const TAIL = 2; // tiles over which a street or road that goes no further fades out
  // The fading ends of a way (always earth: the paving stops where the building did): for each, the line of its last stretch (a little past its end), where the
  // fading starts and stops, and a ribbon to fill with a gradient between the two.
  function tails(w) {
    const out = [], L = lineEnd(w.line);
    for (const first of [true, false]) {
      if ((first ? w.a : w.b).k !== 'worn') continue;
      const T = tailLen(w, L), at = first ? w.line.findIndex((p) => p[2] >= T) : w.line.findLastIndex((p) => p[2] <= L - T);
      const pts = first ? w.line.slice(0, at + 1).reverse() : w.line.slice(at);
      if (at < 0 || pts.length < 2) continue;
      // (a hair's overlap with the way it goes on from)
      const d = dist(pts[0], pts[1]) || 1;
      pts[0] = [pts[0][0] - ((pts[1][0] - pts[0][0]) / d) * 0.03, pts[0][1] - ((pts[1][1] - pts[0][1]) / d) * 0.03];
      const e = pts[pts.length - 1], q = pts[Math.max(0, pts.length - 4)], l = dist(e, q) || 1;
      const on = w.lv === 2 ? 1.2 : 0.6;
      const line = resample([...pts, [e[0] + ((e[0] - q[0]) / l) * on, e[1] + ((e[1] - q[1]) / l) * on]]);
      out.push({ line, hw: w.hw, a: { k: 'cut' }, b: { k: 'thin' }, seed: w.seed + (first ? 400 : 500), rough: 0.09, from: line[0], to: line[line.length - 1], road: w.road });
    }
    return out;
  }
  const tailLen = (w, L) => Math.min(w.lv === 2 ? 0.7 : TAIL, L * 0.45); // (paving is laid to its end, or nearly)
  function disc(path, x, y, r) {
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2);
    path.closePath();
  }
  // a round with an uneven edge
  function patch(path, x, y, r, seed, rough) {
    const n = Math.max(14, Math.round(r * 16));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, u = (i / n) * 7;
      // (the noise is blended back to its start so the edge closes)
      const v = i > n - 4 ? wobble(seed, u) * ((n - i) / 4) + wobble(seed, 0) * (1 - (n - i) / 4) : wobble(seed, u);
      const rr = r * (1 + rough * v), px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i) path.lineTo(px, py);
      else path.moveTo(px, py);
    }
    path.closePath();
  }

  // ---------- roads ----------
  // Where two roads run side by side to the same place they are one road until they part: a later road is
  // drawn over onto the first within half a tile, easing away from it further out.
  function bundle(pts, others, fixed) {
    const line = resample(pts), last = line.length - 1;
    return line.map(([x, y, d], i) => {
      if (!i || i === last || (fixed && fixed([x, y]))) return [x, y, d];
      let best = null;
      for (const o of others) {
        if (x < o.x0 - 1 || x > o.x1 + 1 || y < o.y0 - 1 || y > o.y1 + 1) continue;
        const q = nearest(o.line, x, y);
        if (q[0] >= 1 || (best && q[0] >= best[0])) continue;
        // only while they run the same way: roads that cross just cross
        const a = line[i - 1], b = line[i + 1], c = o.line[Math.max(0, Math.round(q[3] / STEP) - 2)], e = o.line[Math.min(o.line.length - 1, Math.round(q[3] / STEP) + 2)];
        const dot = (b[0] - a[0]) * (e[0] - c[0]) + (b[1] - a[1]) * (e[1] - c[1]);
        if (Math.abs(dot) > 0.8 * dist(a, b) * dist(c, e)) best = q;
      }
      if (!best) return [x, y, d];
      const k = 1 - ease(clamp((best[0] - 0.5) / 0.5, 0, 1));
      return [x + (best[1] - x) * k, y + (best[2] - y) * k, d];
    });
  }
  const boxed = (line) => {
    const o = { line, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const [x, y] of line) {
      o.x0 = Math.min(o.x0, x);
      o.y0 = Math.min(o.y0, y);
      o.x1 = Math.max(o.x1, x);
      o.y1 = Math.max(o.y1, y);
    }
    return o;
  };
  const sub = (line, from, to) => {
    const p = line.filter((q) => q[2] >= from - 1e-6 && q[2] <= to + 1e-6);
    return p.map((q) => [q[0], q[1], q[2] - p[0][2]]);
  };
  const lineEnd = (line) => line[line.length - 1][2];

  // ---------- streets ----------
  // Split a plan's street lines into stretches by how far each is built (1 dirt, 2 paved). A single tile
  // out of step with both its neighbours goes with them.
  function streetPieces(pl, level) {
    const out = [];
    pl.lines.forEach((l, k) => {
      const line = resample(l), lv = line.map(([x, y]) => level(x, y));
      const runs = [];
      lv.forEach((v, i) => {
        if (runs.length && runs[runs.length - 1].lv === v) runs[runs.length - 1].to = i;
        else runs.push({ lv: v, from: i, to: i });
      });
      for (let i = 1; i + 1 < runs.length; i++)
        if (runs[i].to - runs[i].from < 5 && runs[i - 1].lv === runs[i + 1].lv) {
          runs[i - 1].to = runs[i + 1].to;
          runs.splice(i, 2);
          i--;
        }
      runs.forEach((r, i) => {
        if (!r.lv) return;
        const prev = i && runs[i - 1].lv, next = i + 1 < runs.length && runs[i + 1].lv;
        // earth runs on a little under the start of the paving
        const from = Math.max(0, r.from - (prev ? (r.lv === 1 ? 3 : 1) : 0)), to = Math.min(line.length - 1, r.to + (next ? (r.lv === 1 ? 3 : 1) : 0));
        if (to - from < 2) return;
        out.push({ lv: r.lv, wide: k < (pl.wide || 0), of: k, line: sub(line, line[from][2], line[to][2]), first: from === 0, last: to === line.length - 1, cutA: !!prev, cutB: !!next });
      });
    });
    return out;
  }

  // Everything built to walk or drive on, for the whole map: a list of ways and of rounds (squares and
  // village greens), each marked with the level it is built to. `water(x, y)` tells where it is wet.
  function build(settlements, water, W) {
    const byId = new Map(settlements.map((st) => [st.id, st]));
    const nearWater = ([x, y]) => water(x, y) || water(x + 1, y) || water(x - 1, y) || water(x, y + 1) || water(x, y - 1);
    const ways = [], rounds = [], towns = new Map(), roads = [];
    // the roads' lines first, so streets can reach out to meet them
    for (const st of settlements) {
      const r = st.road;
      if (!r || !r.pts || r.pts.length < 2 || !(r.f > 0)) continue;
      const raw = resample(r.pts), len = lineEnd(raw);
      const part = r.f >= 1 ? r.pts : sub(raw, 0, len * r.f).map(([x, y]) => [x, y]);
      if (part.length < 2) continue;
      const line = resample(bundle(round(part, nearWater), roads, nearWater));
      const share = r.f >= 1 ? 1 : r.f;
      roads.push({ ...boxed(line), st, whole: r.f >= 1, paved: clamp((r.p || 0) / share, 0, 1) });
    }
    for (const st of settlements) {
      const pl = st.plan;
      if (!pl || !st.pop) continue;
      const lv = new Map();
      for (const v of st.built || []) lv.set(Math.floor(v / 4), v % 4);
      const level = (x, y) => lv.get(Math.floor(y) * W + Math.floor(x)) || 0;
      const pieces = streetPieces(pl, level), sq = level(st.x, st.y);
      const town = { st, pl, sq, pieces, x: st.x, y: st.y, r: pl.R };
      towns.set(st.id, town);
      if (sq) rounds.push({ x: st.x, y: st.y, r: pl.sq, lv: sq, square: true });
      pieces.forEach((p, i) => {
        const hw = p.wide ? MAIN_HW : LANE_HW, w = { line: p.line, hw, lv: p.lv, seed: st.id * 1000 + i * 37, town: st.id };
        const end = (first) => {
          if (first ? p.cutA : p.cutB) return { k: 'cut' };
          const e = first ? w.line[0] : w.line[w.line.length - 1], c = Math.hypot(e[0] - st.x, e[1] - st.y);
          if (sq && c < pl.sq + 0.5) return { k: 'join', r: Math.max(0, pl.sq - c) };
          for (const o of pieces) {
            if (o.of === p.of) continue;
            const q = nearest(o.line, e[0], e[1]);
            if (q[0] < 0.45) return { k: 'join', r: o.wide ? MAIN_HW : LANE_HW };
          }
          // the last house on the street: on to the road if one passes close by, and through the gate of a wall
          const before = w.line[first ? Math.min(4, w.line.length - 1) : Math.max(0, w.line.length - 5)];
          const dl = dist(e, before) || 1, ux = (e[0] - before[0]) / dl, uy = (e[1] - before[1]) / dl;
          let hit = null;
          for (const o of roads) {
            if (e[0] < o.x0 - 3 || e[0] > o.x1 + 3 || e[1] < o.y0 - 3 || e[1] > o.y1 + 3) continue;
            const q = nearest(o.line, e[0], e[1]);
            if (q[0] < 2.6 && (q[0] < 0.4 || ((q[1] - e[0]) * ux + (q[2] - e[1]) * uy) / q[0] > 0.2) && (!hit || q[0] < hit[0])) hit = q;
          }
          const run = [];
          let how = { k: 'worn' };
          if (hit) {
            if (hit[0] > 0.05) {
              // a curve leaving along the street and meeting the road
              const m = [e[0] + ux * hit[0] * 0.5, e[1] + uy * hit[0] * 0.5];
              for (let t = 0.25; t <= 1; t += 0.25) run.push([(1 - t) ** 2 * e[0] + 2 * t * (1 - t) * m[0] + t * t * hit[1], (1 - t) ** 2 * e[1] + 2 * t * (1 - t) * m[1] + t * t * hit[2]]);
            }
            how = { k: 'into', road: true };
          } else {
            const gate = st.wall && c >= pl.R - 0.8 ? Math.max(0, st.wall.r - c) : 0;
            for (let d = 0.5; gate && d <= gate + 0.8; d += 0.5) run.push([e[0] + ux * d, e[1] + uy * d]);
          }
          const dry = [];
          for (const q of run) {
            if (water(q[0], q[1])) break;
            dry.push(q);
          }
          if (dry.length) {
            const all = w.line.map(([x, y]) => [x, y]);
            w.line = resample(first ? [...dry.reverse(), ...all] : [...all, ...dry]);
          }
          return how;
        };
        // (the far end first: laying on at the front moves the count along the line)
        w.b = end(false);
        w.a = end(true);
        ways.push(w);
      });
    }
    // roads: from the square or the village fire at one end to the other, or as far as they are built.
    // Inside a town a road ends where it first comes on a street.
    const greens = new Map();
    const endAt = (id, line, back) => {
      const st = byId.get(id), town = towns.get(id), L = lineEnd(line);
      const at = (i) => line[back ? line.length - 1 - i : i];
      if (town) {
        const mine = ways.filter((w) => w.town === id);
        let i = 0;
        while (i < line.length && dist(at(i), [st.x, st.y]) < town.r + 4) i++;
        for (i = Math.min(i, line.length - 1); i >= 0; i--) {
          const p = at(i);
          if (town.sq && dist(p, [st.x, st.y]) < town.pl.sq) return [back ? L - p[2] : p[2], { k: 'join', r: 0.15 }];
          for (const w of mine) {
            if (nearest(w.line, p[0], p[1])[0] >= 0.22) continue;
            // onto the end of a street it is simply the same way going on; into its side it opens out
            const on = [[w.a, w.line[0]], [w.b, w.line[w.line.length - 1]]].some(([e, q]) => e.road && dist(p, q) < 1);
            // (and a street with a road coming in near its end doesn't fade away there)
            if (w.a.k === 'worn' && dist(p, w.line[0]) < TAIL + 0.3) w.a = { k: 'fray', len: 0.8 };
            if (w.b.k === 'worn' && dist(p, w.line[w.line.length - 1]) < TAIL + 0.3) w.b = { k: 'fray', len: 0.8 };
            return [back ? L - p[2] : p[2], { k: 'join', r: w.hw, amp: on ? 0 : 0.55 }];
          }
        }
        return [0, { k: 'worn' }];
      }
      if (!st || !st.pop) return [0, { k: 'worn' }];
      const r = GREEN_R + Math.min(0.35, st.pop * 0.008);
      greens.set(id, { x: st.x, y: st.y, r, lv: 1, seed: id * 53 });
      return [0, { k: 'join', r }];
    };
    for (const r of roads) {
      const L = lineEnd(r.line), far = r.whole ? settlements.find((t) => Math.hypot(t.x - r.line[r.line.length - 1][0], t.y - r.line[r.line.length - 1][1]) < 0.5) : null;
      const [a, A] = endAt(r.st.id, r.line, false);
      const [b, B] = far ? endAt(far.id, r.line, true) : [0, { k: 'worn' }];
      if (L - a - b < 1) continue;
      const cut = r.paved * L, seed = r.st.id * 7919;
      const add = (from, to, lv, ea, eb) => {
        const line = sub(r.line, from, to);
        if (line.length < 3) return;
        ways.push({ line, hw: ROAD_HW, lv, a: ea, b: eb, seed, road: r.st.id, grassy: lv === 1 });
      };
      if (cut > a + 0.5) add(a, Math.min(cut, L - b), 2, A, cut >= L - b - 0.01 ? B : { k: 'cut' });
      if (cut < L - b - 0.5) add(Math.max(a, cut - 0.6), L - b, 1, cut > a + 0.5 ? { k: 'cut' } : A, B);
    }
    rounds.push(...greens.values());
    for (const w of ways) {
      Object.assign(w, boxed(w.line));
      if (!w.road) continue;
      const over = rounds.filter((r) => r.x + r.r > w.x0 && r.x - r.r < w.x1 && r.y + r.r > w.y0 && r.y - r.r < w.y1);
      if (over.length) w.gaps = (x, y) => over.some((r) => Math.hypot(x - r.x, y - r.y) < r.r + 0.1);
    }
    return { ways, rounds };
  }

  // ---------- footpaths ----------
  const WEAR_W = [0, 0.09, 0.15, 0.22, 0.3]; // half width in tiles by how worn it is
  // Worn tiles [tile, level 1-4, ...] as tracks. Neighbouring tiles join into lines; each line is traced once
  // for every level it reaches, so a busier stretch lies on the quieter one and thins out into it. A track
  // that stops just short of a road, a square, a fire or a house is carried on to it. Returns the tracks by
  // level, the trodden patches [x, y, r, seed] and the rounds at forks.
  function tracks(list, W, H, built, homes, water) {
    const n = list.length / 2, lvl = new Uint8Array(W * H), at = new Map(), pos = [], nb = [], lv = [];
    for (let k = 0; k < n; k++) {
      lvl[list[k * 2]] = list[k * 2 + 1];
      at.set(list[k * 2], k);
    }
    const get = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : lvl[y * W + x]);
    const pad = [];
    for (let k = 0; k < n; k++) {
      const i = list[k * 2], x = i % W, y = Math.floor(i / W), out = [];
      let around = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        if (!get(x + dx, y + dy)) continue;
        around++;
        // corner to corner only where it doesn't already turn through a side tile
        if (dx && dy && (get(x + dx, y) || get(x, y + dy))) continue;
        out.push(at.get((y + dy) * W + x + dx));
      }
      pad.push(around >= 5); // worn on most sides: a trodden patch, not a track
      nb.push(out);
      lv.push(list[k * 2 + 1]);
      pos.push([x + 0.5, y + 0.5]);
    }
    // draw the points toward their neighbours, so a track crossing the grid at a slant runs straight
    // instead of in steps, then let each wander a touch
    let cur = pos;
    for (let it = 0; it < 3; it++)
      cur = cur.map((p, k) => {
        const m = nb[k];
        if (m.length !== 2) return p; // (forks and ends stay where they are)
        let x = p[0], y = p[1];
        for (const j of m) {
          x += cur[j][0];
          y += cur[j][1];
        }
        return [x / (m.length + 1), y / (m.length + 1)];
      });
    cur = cur.map((p, k) => [p[0] + (hash(list[k * 2], 91) - 0.5) * 0.3, p[1] + (hash(list[k * 2], 92) - 0.5) * 0.3]);
    const wide = lv.map((l, k) => {
      let a = WEAR_W[l] * 2, m = 2;
      for (const j of nb[k]) {
        a += WEAR_W[lv[j]];
        m++;
      }
      return a / m;
    });

    // what a track's end can be carried on to, looked up by 4-tile squares
    const cells = new Map(), key = (x, y) => Math.floor(y / 4) * 4096 + Math.floor(x / 4);
    const note = (x, y, o) => {
      const q = key(x, y);
      if (!cells.has(q)) cells.set(q, []);
      cells.get(q).push(o);
    };
    for (const w of built.ways) for (let i = 0; i < w.line.length; i += 2) note(w.line[i][0], w.line[i][1], [w.line[i][0], w.line[i][1], w.hw]);
    for (const r of built.rounds) note(r.x, r.y, [r.x, r.y, r.r]);
    for (const [x, y] of homes) note(x, y, [x, y, 0.4]);
    const carry = new Map();
    const reach = (k) => {
      if (carry.has(k)) return carry.get(k);
      const p = cur[k], q = cur[nb[k][0]] || p, l = dist(p, q) || 1, ux = (p[0] - q[0]) / l, uy = (p[1] - q[1]) / l;
      let best = null, bd = 2;
      for (let gy = -1; gy <= 1; gy++)
        for (let gx = -1; gx <= 1; gx++)
          for (const o of cells.get(key(p[0] + gx * 4, p[1] + gy * 4)) || []) {
            const d = dist(p, o), gap = d - o[2];
            if (gap >= bd || (d > 0.6 && ((o[0] - p[0]) * ux + (o[1] - p[1]) * uy) / d < 0.15)) continue; // not back the way it came
            bd = gap;
            best = o;
          }
      if (best && water((p[0] + best[0]) / 2, (p[1] + best[1]) / 2)) best = null;
      carry.set(k, best);
      return best;
    };

    const out = [null, [], [], [], []], forks = [null, [], [], [], []];
    for (let l = 1; l <= 4; l++) {
      const on = (a, b) => lv[b] >= l && !(pad[a] && pad[b]);
      const next = lv.map((v, k) => (v >= l ? nb[k].filter((j) => on(k, j)) : []));
      const used = new Set(), edge = (a, b) => (a < b ? a * n + b : b * n + a);
      const stop = (k) => pad[k] || next[k].length !== 2;
      const walk = (a, b) => {
        const chain = [a];
        let p = a, k = b;
        used.add(edge(a, b));
        while (true) {
          chain.push(k);
          if (stop(k)) break;
          const m = next[k][0] === p ? next[k][1] : next[k][0];
          if (used.has(edge(k, m))) break;
          used.add(edge(k, m));
          p = k;
          k = m;
        }
        lay(chain);
      };
      const lay = (chain) => {
        const first = chain[0], last = chain[chain.length - 1];
        const pts = chain.map((k) => cur[k]), ws = chain.map((k) => wide[k] * (1 - 0.1 * (l - 1)));
        const end = (k) => {
          if (pad[k] || next[k].length > 1) return { k: 'open' };
          const o = nb[k].length === 1 ? reach(k) : null;
          return o ? { k: 'join', r: Math.min(o[2], 0.5), to: o } : { k: 'fray', len: 1.6 };
        };
        const a = end(first), b = end(last);
        if (a.to) {
          pts.unshift([a.to[0], a.to[1]]);
          ws.unshift(ws[0]);
        }
        if (b.to) {
          pts.push([b.to[0], b.to[1]]);
          ws.push(ws[ws.length - 1]);
        }
        let len = 0;
        for (let i = 0; i + 1 < pts.length; i++) len += dist(pts[i], pts[i + 1]);
        // a couple of worn tiles leading nowhere are no path
        if (len < 2.2 && a.k === 'fray' && b.k === 'fray') return;
        const line = resample(round(pts, null)), L = lineEnd(line), w = [];
        for (let d = 0; d <= L + STEP; d += STEP) {
          const f = clamp(d / (L || 1), 0, 1) * (ws.length - 1), i = Math.min(ws.length - 2, Math.floor(f));
          w.push(ws[i] + (ws[i + 1] - ws[i]) * (f - i));
        }
        out[l].push({ line, w, hw: ws[0], a, b, seed: list[first * 2] + l * 13, rough: 0.16 });
      };
      for (let k = 0; k < n; k++) {
        if (!next[k].length || !stop(k)) continue;
        for (const j of next[k]) if (!used.has(edge(k, j))) walk(k, j);
        if (!pad[k] && next[k].length > 2) forks[l].push([cur[k][0], cur[k][1], wide[k] * (1 - 0.1 * (l - 1)) * 1.15]);
      }
      // rings with no end or fork in them
      for (let k = 0; k < n; k++) for (const j of next[k]) if (!used.has(edge(k, j))) walk(k, j);
    }
    const pads = [];
    for (let k = 0; k < n; k++) if (pad[k]) pads.push([cur[k][0], cur[k][1], 0.72 + 0.05 * lv[k], list[k * 2]]);
    return { lines: out, forks, pads };
  }

  return { build, tracks, ribbon, tails, disc, patch, resample, nearest, lineEnd, LANE_HW, MAIN_HW, ROAD_HW };
})();
if (typeof module !== 'undefined') module.exports = Ways;
