// Top-down view of the tribe's world. Pure canvas, no image assets.
// Terrain is painted once into an offscreen canvas and patched tile by tile as the world changes.
// People and deer are interpolated between simulation snapshots so movement looks smooth.

const TribeMap = (() => {
  const TPX = 12; // terrain texture pixels per tile
  // Three zoom phases, by pixels per tile: people (close), settlements (middle), world (far)
  const CLOSE = 13;
  const MID = 4.6;
  const LEGEND_MAX = 8; // peoples named in the world map's legend
  const ZOOM_TARGETS = { people: 30, settlements: 8 };
  // where the world view ends: on a big window the whole map fits at a scale above MID, and the
  // fitted map should still read as the world view (and light the World button)
  const midAt = () => (world ? Math.max(MID, Math.min(7, Math.min(W / world.W, H / world.H) * 1.3)) : MID);
  const T = { GRASS: 0, TREE: 1, WATER: 2, BUSH: 3, FIELD: 4, SAND: 5 };

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  // the GPU layer (map-gl.js): when it is on, the world is drawn into the hidden 2D canvas and finished on the
  // graphics card; labels, clouds and weather go into uiCanvas above it
  // the height mask: the view's size in css pixels; alpha 1 is MASK_H tiles tall
  let maskCanvas = null, mctx = null, gpuGround = false;
  const MK = 1, MASK_H = 1.4;
  function maskStamp(fn, height) {
    if (!glOn || !mctx) return;
    mctx.globalAlpha = Math.min(1, height / MASK_H);
    fn(mctx);
  }
  let wctx = null, uiCanvas = null, uctx = null, glCanvas = null, lightCanvas = null, lctx = null, glOn = false, objCanvas = null, octx = null;
  let world = null;
  let terrain = null, tctx = null;
  let snap = null, prevPos = new Map(), curPos = new Map(), snapAt = 0;
  let deerPrev = [], deerCur = [];
  let cam = null;
  let land = null; // land value overlay
  let follow = null; // person id the camera follows
  let selected = null;
  let bonds = new Map(); // the people in the chosen person's life: id -> mate, sweet, lost, friend or foe
  let onSelect = null;
  let drag = null;
  let lastDraw = 0;
  let fog = null, fogKey = '';
  let zoomAnim = null;
  const rain = Array.from({ length: 140 }, (_, i) => ({ x: Math.random(), y: Math.random(), v: 0.6 + Math.random() * 0.6 }));

  function h(i, k = 0) {
    let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ k * 0xc2b2ae35;
    x ^= x >>> 13;
    x = Math.imul(x, 0x27d4eb2f);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  }

  GroundArt.use({ h, vnoise });
  WaterArt.use({ h, vnoise });
  Hills.use({ h, vnoise });
  CropArt.use({ h, vnoise });

  // ---------- terrain ----------
  // The ground is painted pixel by pixel from smooth fields sampled between tile centres, so grass,
  // beaches and water blend instead of showing tile edges. Trees, bushes and fields are drawn on top.
  function lattice(x, y, k) {
    return h((x & 0xffff) * 65537 + (y & 0xffff), k);
  }
  function vnoise(x, y, k) {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const sx_ = fx * fx * (3 - 2 * fx), sy_ = fy * fy * (3 - 2 * fy);
    const a = lattice(x0, y0, k), b = lattice(x0 + 1, y0, k), c = lattice(x0, y0 + 1, k), d = lattice(x0 + 1, y0 + 1, k);
    return a + (b - a) * sx_ + (c - a) * sy_ + (a - b - c + d) * sx_ * sy_;
  }
  const tileAt = (x, y) => world.tiles[Math.max(0, Math.min(world.H - 1, y)) * world.W + Math.max(0, Math.min(world.W - 1, x))];
  const resAt = (x, y) => world.res[Math.max(0, Math.min(world.H - 1, y)) * world.W + Math.max(0, Math.min(world.W - 1, x))];
  const soilAt = (x, y) => (world.soil ? world.soil[Math.max(0, Math.min(world.H - 1, y)) * world.W + Math.max(0, Math.min(world.W - 1, x))] / 9 : 0.5);
  // bilinear sample of a per-tile value at a point in tile units
  function field(fx, fy, f) {
    const x = fx - 0.5, y = fy - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    const a = f(x0, y0), b = f(x0 + 1, y0), c = f(x0, y0 + 1), d = f(x0 + 1, y0 + 1);
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }
  const isWater = (x, y) => (tileAt(x, y) === T.WATER ? 1 : 0);
  const isTree = (x, y) => (tileAt(x, y) === T.TREE ? 1 : 0);
  // whether any of the four tiles round a point is wooded
  const nearWood = (fx, fy) => {
    const x = Math.floor(fx - 0.5), y = Math.floor(fy - 0.5);
    return isTree(x, y) || isTree(x + 1, y) || isTree(x, y + 1) || isTree(x + 1, y + 1);
  };
  // whether there is a tree in the tile of a point or any of the eight round it
  const woodWithin = (fx, fy) => {
    const x = Math.floor(fx), y = Math.floor(fy), w = world.W, a = world.tiles, K = T.TREE;
    if (x > 0 && y > 0 && x < w - 1 && y < world.H - 1) {
      // asked for every pixel of the ground, so written out
      const i = y * w + x, u = i - w, d = i + w;
      return a[i] === K || a[i - 1] === K || a[i + 1] === K || a[u] === K || a[u - 1] === K || a[u + 1] === K || a[d] === K || a[d - 1] === K || a[d + 1] === K;
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isTree(x + dx, y + dy)) return true;
    return false;
  };
  // A point pushed up to half a tile about by noise: asked there instead, the edge of the forest floor wanders
  // rather than running along the tiles. Only worth asking where woodWithin is true.
  const bent = [0, 0];
  function bendWood(fx, fy) {
    bent[0] = fx + vnoise(fx * 0.75, fy * 0.75, 97) - 0.5;
    bent[1] = fy + vnoise(fx * 0.75, fy * 0.75, 98) - 0.5;
    return bent;
  }
  const inX = (x) => Math.max(0, Math.min(world.W - 1, x)), inY = (y) => Math.max(0, Math.min(world.H - 1, y));
  // the conifers of the world, worked out once for each new world (the ground asks for every pixel)
  let conifers = null;
  function findConifers() {
    conifers = new Uint8Array(world.W * world.H);
    for (let y = 0; y < world.H; y++) for (let x = 0; x < world.W; x++) conifers[y * world.W + x] = isConifer(x, y, y * world.W + x) ? 1 : 0;
  }
  const isPine = (x, y) => (tileAt(x, y) === T.TREE ? conifers[inY(y) * world.W + inX(x)] : 0);
  const isSand = (x, y) => (tileAt(x, y) === T.SAND ? 1 : 0);
  // How sandy each land tile is, softened with its neighbours so a beach has no tile corners (the water counts as
  // neither), and which tiles are near enough to sand to ask about at all. Kept up to date tile by tile.
  let sandSoft = null, sandNear = null;
  function softenSand(x0, y0, x1, y1) {
    const w = world.W, n = w * world.H;
    if (!sandSoft || sandSoft.length !== n) {
      sandSoft = new Float32Array(n);
      sandNear = new Uint8Array(n);
    }
    for (let y = Math.max(0, y0); y <= Math.min(world.H - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
        let sum = 0, wt = 0, near = 0, all = 1;
        for (let j = -2; j <= 2; j++)
          for (let k = -2; k <= 2; k++) {
            const t = tileAt(x + k, y + j);
            if (t === T.SAND) near = 1;
            else all = 0;
            if (t === T.WATER || Math.abs(j) > 1 || Math.abs(k) > 1) continue;
            const c = (j ? 1 : 2) * (k ? 1 : 2);
            sum += t === T.SAND ? c : 0;
            wt += c;
          }
        const i = y * w + x;
        sandSoft[i] = wt ? sum / wt : 0;
        sandNear[i] = near + all; // 2: nothing but sand all round
      }
  }
  const sandyAt = (x, y) => sandSoft[inY(y) * world.W + inX(x)];
  const nearSand = (fx, fy) => sandNear[inY(Math.floor(fy)) * world.W + inX(Math.floor(fx))];
  const smooth = (a, b, v) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // a tile changed: only a change to or from sand or water by a beach matters here
  function sandChanged(x, y) {
    const i = y * world.W + x;
    if (!sandNear[i] && world.tiles[i] !== T.SAND) return;
    softenSand(x - 2, y - 2, x + 2, y + 2);
    bakeSand(x - 4, y - 4, x + 4, y + 4);
  }
  // The beach worked out ahead at SU samples a tile, as the shore is: how sandy each point is, pushed about by slow
  // noise so its edge wanders, and the light on the low hummocks the wind heaps up.
  let sandUp = null, sandHum = null;
  function bakeSand(x0, y0, x1, y1) {
    const uw = world.W * SU, n = uw * world.H * SU;
    if (!sandUp || sandUp.length !== n) {
      sandUp = new Float32Array(n);
      sandHum = new Float32Array(n);
    }
    for (let y = Math.max(0, y0); y <= Math.min(world.H - 1, y1); y++)
      for (let x = Math.max(0, x0); x <= Math.min(world.W - 1, x1); x++) {
        // (one tile further than sand is asked about, as points are read between samples)
        const any = sandNear[y * world.W + x] || nearSand(x - 1, y) || nearSand(x + 1, y) || nearSand(x, y - 1) || nearSand(x, y + 1) || nearSand(x - 1, y - 1) || nearSand(x + 1, y - 1) || nearSand(x - 1, y + 1) || nearSand(x + 1, y + 1);
        for (let v = y * SU; v < (y + 1) * SU; v++)
          for (let u = x * SU; u < (x + 1) * SU; u++) {
            if (!any) {
              sandUp[v * uw + u] = 0;
              continue;
            }
            const fx = (u + 0.5) / SU, fy = (v + 0.5) / SU;
            sandUp[v * uw + u] = field(fx + (vnoise(fx * 0.6, fy * 0.6, 83) - 0.5) * 1.5, fy + (vnoise(fx * 0.6, fy * 0.6, 84) - 0.5) * 1.5, sandyAt);
            sandHum[v * uw + u] = (vnoise(fx * 0.95, fy * 1.25, 86) - vnoise(fx * 0.95 - 0.3, fy * 1.25 - 0.34, 86)) * 0.34;
          }
      }
  }
  // a point between those samples
  function between(a, fx, fy) {
    const uw = world.W * SU, uh = world.H * SU;
    const gx = Math.max(0, Math.min(uw - 1.001, fx * SU - 0.5)), gy = Math.max(0, Math.min(uh - 1.001, fy * SU - 0.5));
    const x0 = gx | 0, y0 = gy | 0, tx = gx - x0, ty = gy - y0, i = y0 * uw + x0;
    return (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + uw] * (1 - tx) + a[i + uw + 1] * tx) * ty;
  }
  // how much sand lies at a point (0..1), with a frayed edge toward the grass; sd is the distance from the shore
  function sandCover(fx, fy, sd, n2) {
    const near = nearSand(fx, fy);
    if (near !== 1) return near ? 1 : 0;
    // sand reaches along the water's edge past the last sandy tile, so no sliver of grass is left there
    let sf = between(sandUp, fx, fy);
    if (sf < 0.04) return 0;
    sf += (n2 - 0.5) * 0.22 + (sd > -1 ? smooth(-1, -0.25, sd) * 0.45 * smooth(0.04, 0.25, sf) : 0);
    if (sf < 0.2) return 0;
    if (sf > 0.74) return 1;
    return smooth(0.34, 0.6, sf + (vnoise(fx * 3.1, fy * 3.1, 82) - 0.5) * 0.28);
  }
  // The bare rim by the water. By a beach it is wet sand; elsewhere a river bank: dark silt on rich land,
  // gravel on poor. Leaves the colour in shoreRGB.
  const shoreRGB = [0, 0, 0];
  function shoreTone(fx, fy, n2, sandy) {
    const stony = Math.max(0, Math.min(1, (0.62 - field(fx, fy, soilAt)) * 1.8 + (n2 - 0.5) * 0.9));
    shoreRGB[0] = mix(mix(98, 142, stony), 168, sandy);
    shoreRGB[1] = mix(mix(82, 130, stony), 148, sandy);
    shoreRGB[2] = mix(mix(56, 104, stony), 106, sandy);
  }
  // water with 5 fish or more looks full (the game only reports fish changes below that)
  const fishAt = (x, y) => (tileAt(x, y) === T.WATER ? Math.min(5, resAt(x, y)) / 5 : 1);
  const mix = (a, b, t) => a + (b - a) * t;

  // ---------- shores ----------
  // How far each point is from the shore, in tiles: positive out on the water, negative on land. It is
  // measured between tile centres and smoothed with a Catmull-Rom curve, then wobbled with slow noise, so
  // coasts and rivers bend instead of stepping along the tile grid, and water deepens away from the shore.
  // Tile centres always stay on their own side, so nothing standing on land is drawn in the water.
  const SU = 4; // shore samples per tile
  let shoreRaw = null, shoreUp = null;
  let waterHoles = false; // the GPU layer draws the water, so the 2D ground leaves it clear
  function chamfer(d, w, hh) {
    const D = Math.SQRT2;
    for (let y = 0; y < hh; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = d[i];
        if (x > 0) v = Math.min(v, d[i - 1] + 1);
        if (y > 0) {
          v = Math.min(v, d[i - w] + 1);
          if (x > 0) v = Math.min(v, d[i - w - 1] + D);
          if (x < w - 1) v = Math.min(v, d[i - w + 1] + D);
        }
        d[i] = v;
      }
    for (let y = hh - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        let v = d[i];
        if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
        if (y < hh - 1) {
          v = Math.min(v, d[i + w] + 1);
          if (x < w - 1) v = Math.min(v, d[i + w + 1] + D);
          if (x > 0) v = Math.min(v, d[i + w - 1] + D);
        }
        d[i] = v;
      }
  }
  function buildShoreRaw() {
    const { W: w, H: hh, tiles } = world, n = w * hh;
    const dW = new Float32Array(n), dL = new Float32Array(n); // to the nearest water centre, and land centre
    for (let i = 0; i < n; i++) {
      const wet = tiles[i] === T.WATER;
      dW[i] = wet ? 0 : 99;
      dL[i] = wet ? 99 : 0;
    }
    chamfer(dW, w, hh);
    chamfer(dL, w, hh);
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = tiles[i] === T.WATER ? Math.min(8, dL[i]) - 0.5 : 0.5 - Math.min(8, dW[i]);
    // soften it (a 3x3 blur rounds the corners of bays and headlands), but keep every tile centre at least a
    // quarter tile on its own side, so a stream one tile wide still runs unbroken
    shoreRaw = new Float32Array(n);
    for (let y = 0; y < hh; y++)
      for (let x = 0; x < w; x++) {
        let sum = 0, wt = 0;
        for (let j = -1; j <= 1; j++)
          for (let k = -1; k <= 1; k++) {
            const xx = x + k, yy = y + j;
            if (xx < 0 || yy < 0 || xx >= w || yy >= hh) continue;
            const c = (j ? 1 : 2) * (k ? 1 : 2);
            sum += raw[yy * w + xx] * c;
            wt += c;
          }
        const i = y * w + x, v = sum / wt;
        shoreRaw[i] = tiles[i] === T.WATER ? Math.max(v, 0.25) : Math.min(v, -0.25);
      }
  }
  // Catmull-Rom weights for a point t (0..1) between the second and third of four samples
  function crw(t, out) {
    const t2 = t * t, t3 = t2 * t;
    out[0] = (-t3 + 2 * t2 - t) / 2;
    out[1] = (3 * t3 - 5 * t2 + 2) / 2;
    out[2] = (-3 * t3 + 4 * t2 + t) / 2;
    out[3] = (t3 - t2) / 2;
  }
  // the smooth shore field for tiles x0..x1, y0..y1, SU samples a tile
  function buildShoreUp(x0, y0, x1, y1) {
    const w = world.W, hh = world.H, uw = w * SU;
    if (!shoreUp) shoreUp = new Float32Array(uw * hh * SU);
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w - 1, x1); y1 = Math.min(hh - 1, y1);
    const wx = [0, 0, 0, 0], wy = [0, 0, 0, 0];
    const at = (x, y) => shoreRaw[Math.max(0, Math.min(hh - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
    for (let v = y0 * SU; v < (y1 + 1) * SU; v++) {
      const fy = (v + 0.5) / SU - 0.5, ty = Math.floor(fy);
      crw(fy - ty, wy);
      for (let u = x0 * SU; u < (x1 + 1) * SU; u++) {
        const fx = (u + 0.5) / SU - 0.5, tx = Math.floor(fx);
        crw(fx - tx, wx);
        let sum = 0;
        for (let j = 0; j < 4; j++) {
          const yy = ty - 1 + j;
          sum += wy[j] * (wx[0] * at(tx - 1, yy) + wx[1] * at(tx, yy) + wx[2] * at(tx + 1, yy) + wx[3] * at(tx + 2, yy));
        }
        shoreUp[v * uw + u] = sum;
      }
    }
  }
  // distance from the shore at a point in tile units (positive on the water), with the wobble
  function shoreAt(fx, fy, n2) {
    const uw = world.W * SU, uh = world.H * SU;
    let gx = fx * SU - 0.5, gy = fy * SU - 0.5;
    gx = Math.max(0, Math.min(uw - 1.001, gx));
    gy = Math.max(0, Math.min(uh - 1.001, gy));
    const x0 = gx | 0, y0 = gy | 0, tx = gx - x0, ty = gy - y0, i = y0 * uw + x0;
    const v = (shoreUp[i] * (1 - tx) + shoreUp[i + 1] * tx) * (1 - ty) + (shoreUp[i + uw] * (1 - tx) + shoreUp[i + uw + 1] * tx) * ty;
    return v + (vnoise(fx * 0.45, fy * 0.45, 56) - 0.5) * 0.34 + (n2 - 0.5) * 0.08;
  }

  function groundPixel(fx, fy, out, o) {
    const n1 = vnoise(fx * 0.18, fy * 0.18, 51), n2 = vnoise(fx * 0.7, fy * 0.7, 52), grain = (lattice(Math.floor(fx * TPX), Math.floor(fy * TPX), 53) - 0.5) * 0.06;
    const sd = shoreAt(fx, fy, n2);
    let r, g, b, iceA = 0, sand = 0;
    if (sd > 0) {
      // water: turquoise shallows by the shore, deep blue further out; fished-out water is greyer
      const d = Math.min(1, 0.12 + sd / 2.6), depth = d * (2 - d);
      const fish = field(fx, fy, fishAt);
      r = mix(78, 28, depth);
      g = mix(150, 74, depth);
      b = mix(156, 112, depth);
      const grey = (1 - fish) * 0.45, avg = (r + g + b) / 3;
      r = mix(r, avg, grey);
      g = mix(g, avg, grey);
      b = mix(b, avg + 6, grey);
      if (sd < 0.09) {
        // a thin line of foam where water meets land
        const f = 1 - sd / 0.09;
        r = mix(r, 196, f * 0.35);
        g = mix(g, 222, f * 0.35);
        b = mix(b, 218, f * 0.35);
      }
      const ripple = Math.sin(fx * 5 + n1 * 9) * Math.sin(fy * 3.3 - n2 * 7);
      r += ripple * 3;
      g += ripple * 4;
      b += ripple * 5;
    } else {
      const soil = field(fx, fy, soilAt);
      // grass: deep green on rich soil, olive on poor, in soft patches
      const p = (n1 - 0.5) * 0.5 + (n2 - 0.5) * 0.25;
      r = mix(124, 68, soil) + p * 26;
      g = mix(130, 112, soil) + p * 30;
      b = mix(72, 50, soil) + p * 14;
      // the forest floor: brown leaf mould under the broadleaves, rust-red needles under the conifers, moss in soft
      // patches, darker in the depth of the wood; ragged where it meets the grass
      if (woodWithin(fx, fy)) {
        bendWood(fx, fy);
        const wood = field(bent[0], bent[1], isTree), edge = Math.max(0, Math.min(1, (wood + (n2 - 0.5) * 0.5 - 0.22) / 0.4));
        if (edge > 0) {
          const pine = Math.min(1, field(bent[0], bent[1], isPine) / Math.max(0.2, wood)), fine = vnoise(fx * 2.7, fy * 2.7, 59), moss = Math.max(0, Math.min(1, (vnoise(fx * 0.9, fy * 0.9, 60) + (fine - 0.5) * 0.4 - 0.52) * 4));
          const lum = (0.84 + fine * 0.3) * (1 - 0.14 * wood);
          const k = edge * 0.86;
          r = mix(r, mix(mix(94, 114, pine), 72, moss) * lum, k);
          g = mix(g, mix(mix(88, 86, pine), 102, moss) * lum, k);
          b = mix(b, mix(mix(52, 54, pine), 44, moss) * lum, k);
        }
      }
      // the bare rim along the water, here wide and there hardly any
      sand = sandCover(fx, fy, sd, n2);
      const rim = sd > -0.6 ? smooth(-0.16 - n1 * 0.42, -0.06 - n1 * 0.1, sd) : 0;
      if (rim > 0 && sand < 1) {
        shoreTone(fx, fy, n2, sand);
        const k = rim * 0.92, l = 0.9 + vnoise(fx * 4.3, fy * 4.3, 85) * 0.2;
        r = mix(r, shoreRGB[0] * l, k);
        g = mix(g, shoreRGB[1] * l, k);
        b = mix(b, shoreRGB[2] * l, k);
      }
      if (sand > 0) {
        // dry sand, paler or more golden from place to place, heaped by the wind into low hummocks lit from the
        // top left; damp and darker toward the water, wet at its edge, with a line of weed at the last high water
        const tone = n1 * 0.6 + n2 * 0.4;
        const hum = sd < -0.5 ? between(sandHum, fx, fy) * smooth(-0.5, -1.4, sd) : 0;
        const damp = smooth(-0.62, -0.3, sd + (n2 - 0.5) * 0.35), wet = smooth(-0.24, -0.08, sd + (n2 - 0.5) * 0.12);
        const tide = Math.abs(sd + 0.66 + (n1 - 0.5) * 0.3 + (n2 - 0.5) * 0.12), weed = tide > 0.07 ? 0 : (1 - smooth(0.01, 0.07, tide)) * smooth(0.42, 0.66, vnoise(fx * 2.1, fy * 2.1, 87)) * smooth(0.35, 0.75, vnoise(fx * 8.3, fy * 8.3, 89)) * 0.36;
        const l = (1 + hum) * (1 - weed);
        r = mix(r, mix(mix(mix(224, 204, tone), 190, damp), 160, wet) * l, sand);
        g = mix(g, mix(mix(mix(207, 183, tone), 168, damp), 140, wet) * l, sand);
        b = mix(b, mix(mix(mix(163, 131, tone), 122, damp), 102, wet) * l, sand);
      }
    }
    if (gs) {
      // the season painted into the close-up squares themselves (the far map gets it from the overlays)
      if (sd > 0) {
        if (gs.snow > 0) {
          // ice along the shore, ragged at its edge, with a dusting of snow on it; open water dark and still
          const ice = Math.max(0, Math.min(1, (0.75 + (n1 - 0.5) * 0.7 - sd) / 0.25)) * Math.min(1, gs.snow * 1.25);
          iceA = ice;
          const frost = vnoise(fx * 1.6, fy * 1.6, 57);
          r = mix(r * 0.85, 206 + frost * 30, ice);
          g = mix(g * 0.9, 220 + frost * 24, ice);
          b = mix(b * 0.95, 232 + frost * 16, ice);
        }
      } else {
        if (gs.autumn > 0) {
          // the grass yellows, and fallen leaves lie thick under the broadleaf trees
          const leaf = woodWithin(fx, fy) ? field(...bendWood(fx, fy), isLeafy) : 0, lit = gs.autumn * (1 - 0.85 * sand) * (0.22 + 0.5 * leaf * (0.6 + vnoise(fx * 1.3, fy * 1.3, 58) * 0.8));
          r = mix(r, 168, lit);
          g = mix(g, 128, lit);
          b = mix(b, 58, lit);
        }
        if (gs.snow > 0) {
          // snow lying in drifts: bright on top, blue-grey in the hollows, thin where the grass pokes through
          const drift = vnoise(fx * 0.8, fy * 0.8, 54) * 0.6 + vnoise(fx * 2.1, fy * 2.1, 55) * 0.4;
          const under = nearWood(fx, fy) ? field(fx, fy, isPine) : 0; // little snow gets down through the conifers
          const cover = Math.min(1, gs.snow * 1.25) * (1 - 0.42 * under * (0.5 + n2)) * (0.86 + 0.14 * Math.max(0, Math.min(1, drift * 2 - 0.3)));
          const sh = Math.max(0, Math.min(1, (0.55 - drift) * 1.8));
          r = mix(r, 246 - sh * 44, cover);
          g = mix(g, 249 - sh * 36, cover);
          b = mix(b, 252 - sh * 18, cover);
        }
      }
    }
    if (waterHoles && sd > 0) {
      // the GPU draws the water: leave it clear, with a soft wet-sand edge and any shore ice
      const edge = Math.max(0, Math.min(1, 1 - sd / 0.07));
      if (edge > iceA) {
        const k = edge > 0 ? (edge - iceA) / edge : 0;
        shoreTone(fx, fy, n2, sandCover(fx, fy, sd, n2));
        r = mix(r, shoreRGB[0] * 0.9, k);
        g = mix(g, shoreRGB[1] * 0.9, k);
        b = mix(b, shoreRGB[2] * 0.9, k);
      }
      out[o] = r * (1 + grain);
      out[o + 1] = g * (1 + grain);
      out[o + 2] = b * (1 + grain);
      out[o + 3] = Math.max(edge, iceA) * 255;
      return;
    }
    out[o] = r * (1 + grain);
    out[o + 1] = g * (1 + grain);
    out[o + 2] = b * (1 + grain);
    out[o + 3] = 255;
  }

  // Which trees are pines, firs and the like: they keep to stands (slow noise), thick on some hillsides and only
  // a scattered few in the broadleaf woods, about a third of all trees. Fixed by the place, never by the game's state.
  const isConifer = (x, y, i) => {
    const v = vnoise(x * 0.11, y * 0.11, 73) * 0.7 + vnoise(x * 0.31, y * 0.31, 74) * 0.3;
    return h(i, 64) < Math.max(0.05, Math.min(0.92, 0.33 + (v - 0.5) * 3.2));
  };
  // the kinds of conifer: 0 spruce (dark, feathered boughs), 1 Scots pine (rounded, clumps of needles on red limbs),
  // 2 fir (dense blue-green whorls), 3 an old spruce, thin and ragged. One kind leads in each stand.
  const coniferKind = (x, y, i) => {
    if (h(i, 75) < 0.07) return 3;
    const u = vnoise(x * 0.16, y * 0.16, 76) * 0.75 + h(i, 77) * 0.25;
    return u < 0.42 ? 0 : u < 0.62 ? 1 : 2;
  };
  // where a tree stands in its tile and how big it is (tile units), and whether it is a conifer
  function treeShape(x, y, i, r) {
    const conifer = conifers[i] === 1;
    // sizes differ: slim young trees under tall old ones, and here and there a great spreading oak
    const q = h(i, 78), rad = (0.27 + 0.1 * Math.min(3, r) + h(i, 63) * 0.16) * (conifer ? 0.72 + q * 0.44 : 0.7 + q * 0.42 + (q > 0.9 ? 0.12 : 0)); // a young or cut-back tree is smaller
    // Set well off the tile grid, so a wood doesn't stand in rows: slow noise pushes neighbours the same way, which
    // bends the rows and opens and closes the wood, and each tree strays a little on its own. By the water less.
    // (Never from what stands next to it that can change, or a tree would jump when its neighbour is felled.)
    const cap = isWater(x - 1, y) || isWater(x + 1, y) || isWater(x, y - 1) || isWater(x, y + 1) ? 0.25 : 0.43;
    const off = (n, k) => Math.max(-cap, Math.min(cap, (vnoise(x * 0.43, y * 0.43, n) - 0.5) * 0.9 + (h(i, k) - 0.5) * 0.8));
    return [x + 0.5 + off(81, 61), y + 0.5 + off(82, 62), rad, conifer];
  }
  function drawTree(c, x, y, i, r, P = TPX) {
    const [tx, ty, tr, conifer] = treeShape(x, y, i, r), cx = tx * P, cy = ty * P, rad = tr * P;
    if (gs && !conifer && gs.bare >= 0.5) return drawBareTree(c, cx, cy, rad, BARE0 + ((h(i, 66) * BARE_N) | 0) * 131);
    c.fillStyle = 'rgba(10,25,10,0.32)';
    c.beginPath();
    c.ellipse(cx + rad * 0.3, cy + rad * 0.35, rad * 1.02, rad * 0.9, 0, 0, Math.PI * 2);
    c.fill();
    let base = null;
    if (!conifer) {
      base = crownPalette(x, y, i);
      if (gs && gs.autumn > 0) base = autumnCrown(CROWNS[(h(i, 65) * 4) | 0], x, y, i, gs.autumn);
    }
    if (conifer) drawConifer(c, cx, cy, rad, i, coniferKind(x, y, i));
    else treeBody(c, cx, cy, rad, i, base);
  }
  // Young trees and thicket at a wood's edge, growing out over the grass beside the tree at x, y: in some stretches
  // thick and reaching well out, in others none (slow noise), so the outline swells and draws in instead of running
  // straight along the tiles. They only stand on grass, never by the water. Calls each(x, y, radius, seed).
  function edgeGrowth(x, y, i, each) {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || tileAt(x + dx, y + dy) !== T.GRASS) continue;
        const thick = smooth(0.34, 0.72, vnoise((x + dx) * 0.37, (y + dy) * 0.37, 99));
        for (let k = 0; k < 2; k++) {
          const s = i * 18 + (dy + 1) * 6 + (dx + 1) * 2 + k;
          if (h(s, 100) > thick * (dx && dy ? 0.45 : 0.95)) continue;
          // how far past the tile's side, and where along it
          const out = 0.04 + h(s, 101) * (0.25 + 0.5 * thick), along = h(s, 102) * 1.1 - 0.05;
          const ex = dx ? (dx > 0 ? x + 1 + out : x - out) : x + along, ey = dy ? (dy > 0 ? y + 1 + out : y - out) : y + along;
          if (ex < 0 || ey < 0 || ex > world.W || ey > world.H || tileAt(Math.floor(ex), Math.floor(ey)) !== T.GRASS || shoreAt(ex, ey, 0.5) > -0.5) continue;
          each(ex, ey, (0.17 + h(s, 103) * 0.19) * (1.15 - out * 0.45), s);
        }
      }
  }
  function drawEdge(c, x, y, i, P) {
    const conifer = conifers[i] === 1, bare = gs && !conifer && gs.bare >= 0.5;
    let base = null;
    edgeGrowth(x, y, i, (ex, ey, er, s) => {
      const cx = ex * P, cy = ey * P, rad = er * P;
      if (bare) return drawBareTree(c, cx, cy, rad, BARE0 + ((h(s, 66) * BARE_N) | 0) * 131);
      c.fillStyle = 'rgba(10,25,10,0.3)';
      c.beginPath();
      c.ellipse(cx + rad * 0.3, cy + rad * 0.35, rad * 1.02, rad * 0.9, 0, 0, Math.PI * 2);
      c.fill();
      if (conifer) return drawConifer(c, cx, cy, rad, s, coniferKind(x, y, i));
      if (!base) {
        base = CROWN_SHADE[0][crownPick(x, y, i)[1]];
        if (gs && gs.autumn > 0) base = autumnCrown(CROWNS[(h(i, 65) * 4) | 0], x, y, i, gs.autumn);
      }
      treeBody(c, cx, cy, rad, s, base);
    });
  }
  // ---- conifers seen from above (no shadow) ----
  const CONIFER = [
    ['#143822', '#21502e', '#33693c', '#56904f'], // spruce
    ['#22402c', '#355a38', '#4d7446', '#74955a'], // Scots pine
    ['#173c35', '#265649', '#3b7262', '#63997f'], // fir
    ['#2c3a2c', '#46523a', '#626a48', '#86876a'], // an old, thinning spruce
  ];
  // how much a bough pointing this way catches the light (0 lower right .. 1 upper left)
  const boughLit = (a) => 0.5 + 0.5 * Math.cos(a + Math.PI * 0.75);
  function drawConifer(c, cx, cy, rad, i, kind) {
    const cols = CONIFER[kind], fine = rad >= 14, snow = gs && gs.snow > 0.05 ? Math.min(1, gs.snow * 1.15) : 0;
    c.lineCap = 'round';
    if (kind === 1) drawScotsPine(c, cx, cy, rad, i, cols, fine, snow);
    else drawTiers(c, cx, cy, rad, i, kind, cols, fine, snow);
    c.lineCap = 'butt';
  }
  // a spruce or fir: whorls of boughs one above the other round a leading shoot, each bough a tapering feather of
  // needles, uneven in length, light on the side towards the sun and dark where the whorl above shades it
  function drawTiers(c, cx, cy, rad, i, kind, cols, fine, snow) {
    const fir = kind === 2, old = kind === 3, tiers = rad >= 10 ? (old ? 4 : 5) : 3;
    const boughs = (fir ? 11 : old ? 12 : 9) + ((h(i, 69) * 3) | 0), wide = fir ? 0.3 : old ? 0.13 : 0.24;
    if (!old) {
      c.fillStyle = cols[0];
      c.beginPath();
      c.arc(cx, cy, rad * (fir ? 0.74 : 0.6), 0, Math.PI * 2);
      c.fill();
    } else {
      // the trunk and dead lower limbs show through
      c.strokeStyle = '#5c5145';
      c.lineWidth = Math.max(0.6, rad * 0.04);
      c.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k + h(i, 270 + k)) * 1.047, L = rad * (0.7 + h(i, 280 + k) * 0.3);
        c.moveTo(cx, cy);
        c.lineTo(cx + Math.cos(a) * L, cy + Math.sin(a) * L);
      }
      c.stroke();
    }
    for (let t = 0; t < tiers; t++) {
      const f = 1 - (t / tiers) * 0.86, up = t / (tiers - 1), n = Math.max(5, boughs - t), rot = h(i, 200 + t) * 6.283;
      const ox = cx - rad * 0.09 * up, oy = cy - rad * 0.1 * up; // the top leans to the light
      if (t && fine) {
        // the shade this whorl throws on the one below
        c.fillStyle = 'rgba(4,20,14,0.26)';
        c.beginPath();
        c.arc(ox + rad * 0.07, oy + rad * 0.08, rad * f * 0.8, 0, Math.PI * 2);
        c.fill();
      }
      for (let k = 0; k < n; k++) {
        if (old && h(i, 300 + t * 16 + k) < 0.3) continue; // boughs lost
        const a = ((k + (h(i, 210 + t * 16 + k) - 0.5) * 0.55) / n) * Math.PI * 2 + rot;
        const L = rad * f * (fir ? 0.86 + h(i, 340 + t * 16 + k) * 0.14 : old ? 0.45 + h(i, 340 + t * 16 + k) * 0.55 : 0.74 + h(i, 340 + t * 16 + k) * 0.26), w = Math.max(L * wide, rad * 0.07);
        const lit = boughLit(a), ca = Math.cos(a), sa = Math.sin(a);
        const pt = (u, v) => [ox + ca * u - sa * v, oy + sa * u + ca * v];
        c.fillStyle = cols[Math.max(0, Math.min(3, Math.round(up * 1.5 + lit * 1.5)))];
        c.beginPath();
        c.moveTo(ox, oy);
        c.quadraticCurveTo(...pt(L * 0.62, w * 1.5), ...pt(L, 0));
        c.quadraticCurveTo(...pt(L * 0.62, -w * 1.5), ox, oy);
        c.fill();
        if (!fine) continue;
        // needles: short strokes slanting off the bough, and its spine
        c.strokeStyle = cols[Math.min(3, Math.round(up + lit * 1.6) + 1)];
        c.globalAlpha = 0.35 + 0.3 * lit;
        c.lineWidth = Math.max(0.5, rad * 0.022);
        c.beginPath();
        for (let q = 0; q < 4; q++) {
          const u = L * (0.34 + q * 0.17), e = w * (1.05 - q * 0.2);
          c.moveTo(...pt(u, 0));
          c.lineTo(...pt(u + e * 0.8, e));
          c.moveTo(...pt(u, 0));
          c.lineTo(...pt(u + e * 0.8, -e));
        }
        c.moveTo(...pt(L * 0.25, 0));
        c.lineTo(...pt(L * 0.94, 0));
        c.stroke();
        c.globalAlpha = 1;
      }
      if (snow) {
        // snow lying along the boughs, thicker on some than on others, the green showing between
        c.fillStyle = t < 2 ? '#d3dfe9' : '#f1f5f9';
        c.globalAlpha = snow * (0.75 + 0.2 * up);
        for (let k = 0; k < n; k++) {
          const q = h(i, 420 + t * 16 + k);
          if (q < 0.3) continue;
          const a = ((k + (h(i, 210 + t * 16 + k) - 0.5) * 0.55) / n) * Math.PI * 2 + rot, L = rad * f * (0.62 + q * 0.26);
          c.beginPath();
          c.ellipse(ox + Math.cos(a) * L * 0.66 - rad * 0.02, oy + Math.sin(a) * L * 0.66 - rad * 0.03, L * 0.27, Math.max(L * 0.1, rad * 0.05) * (0.7 + q * 0.5), a, 0, Math.PI * 2);
          c.fill();
        }
        c.globalAlpha = 1;
      }
    }
    // the leading shoot
    c.fillStyle = snow > 0.5 ? '#f6f9fc' : old ? '#8d8a68' : cols[3];
    c.beginPath();
    c.arc(cx - rad * 0.09, cy - rad * 0.1, rad * 0.07, 0, Math.PI * 2);
    c.fill();
  }
  // a Scots pine: an open, lopsided crown, tufts of needles held out on bent red limbs with gaps between them
  function drawScotsPine(c, cx, cy, rad, i, cols, fine, snow) {
    const n = rad >= 7 ? 9 + ((h(i, 69) * 4) | 0) : 6, tufts = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 * 1.62 + h(i, 210 + k) * 0.7, d = rad * (0.12 + 0.58 * Math.sqrt((k + 0.5) / n)) * (0.85 + h(i, 230 + k) * 0.25);
      tufts.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.92, rad * (0.23 + h(i, 250 + k) * 0.13)]);
    }
    c.fillStyle = cols[0];
    c.globalAlpha = 0.8;
    for (const [x, y, r] of tufts) {
      c.beginPath();
      c.arc(x + r * 0.2, y + r * 0.25, r * 1.08, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
    c.strokeStyle = '#8a5636';
    c.lineWidth = Math.max(0.7, rad * 0.055);
    c.beginPath();
    for (const [x, y] of tufts) {
      c.moveTo(cx, cy);
      c.quadraticCurveTo((cx + x) / 2 + (y - cy) * 0.18, (cy + y) / 2 - (x - cx) * 0.18, x, y);
    }
    c.stroke();
    tufts.sort((p, q) => q[0] + q[1] - p[0] - p[1]);
    tufts.forEach(([x, y, r], k) => {
      const lit = Math.max(0, Math.min(1, 0.5 - (x - cx + y - cy) / (rad * 1.9))), m = fine ? 13 : 7, rot = h(i, 270 + k) * 6.283;
      for (let l = 0; l < 2; l++) {
        // a round brush of needles, and a smaller lit one on it
        const R = r * (l ? 0.68 : 1), x1 = x - r * 0.16 * l, y1 = y - r * 0.18 * l;
        c.fillStyle = cols[Math.min(3, (lit > 0.55 ? 1 : 0) + 1 + l)];
        c.globalAlpha = l ? 0.55 + 0.4 * lit : 1;
        c.beginPath();
        for (let q = 0; q < m * 2; q++) {
          const a = (q / (m * 2)) * Math.PI * 2 + rot + l, rr = R * (q % 2 ? 0.74 : 0.94 + 0.14 * h(i, 500 + k * 27 + q));
          c.lineTo(x1 + Math.cos(a) * rr, y1 + Math.sin(a) * rr);
        }
        c.fill();
      }
      if (snow && h(i, 290 + k) > 0.2) {
        c.fillStyle = lit > 0.4 ? '#f1f5f9' : '#d6e1ea';
        c.globalAlpha = snow * 0.92;
        c.beginPath();
        c.ellipse(x - r * 0.12, y - r * 0.16, r * 0.72, r * 0.52, h(i, 310 + k) * 3, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    });
  }
  // a broadleaf tree's crown (no shadow), in the colours given
  function treeBody(c, cx, cy, rad, i, base) {
    // a broadleaf crown: a lobed mass in shade, then clumps of leaves standing out of it, each lit on its
    // top-left and shaded below, brighter toward the sun; at size, specks of light and dark gaps between leaves
    const big = rad >= 14, n = big ? 15 : rad >= 7 ? 9 : 5;
    c.fillStyle = base[0];
    c.beginPath();
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + h(i, 66 + k) * 0.7, d = rad * 0.42;
      c.moveTo(cx + Math.cos(a) * d + rad * 0.56, cy + Math.sin(a) * d);
      c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * 0.56, 0, Math.PI * 2);
    }
    c.fill();
    // clumps, back (shaded, lower right) to front (lit, upper left)
    const cl = [];
    for (let k = 0; k < n; k++) {
      const a = h(i, 120 + k) * Math.PI * 2, d = Math.sqrt(h(i, 140 + k)) * rad * 0.62;
      cl.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * (0.26 + h(i, 160 + k) * 0.14)]);
    }
    cl.sort((p, q) => (q[0] - cx + q[1] - cy) - (p[0] - cx + p[1] - cy));
    for (const [x, y, r] of cl) {
      const lit = Math.max(0, Math.min(1, 0.5 - ((x - cx) + (y - cy)) / (rad * 2.2)));
      c.fillStyle = lit > 0.55 ? base[2] : base[1];
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      // its own light, up and to the left
      c.fillStyle = lit > 0.45 ? base[2] : base[1];
      c.globalAlpha = 0.55 + lit * 0.45;
      c.beginPath();
      c.arc(x - r * 0.22, y - r * 0.22, r * 0.62, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
    }
    if (big) {
      // leaves catching the sun on the lit side, and dark gaps in the canopy on the far side
      c.fillStyle = 'rgba(255,255,210,0.1)';
      for (let k = 0; k < 10; k++) {
        const a = Math.PI * 1.25 + (h(i, 180 + k) - 0.5) * 2.2, d = rad * (0.3 + h(i, 200 + k) * 0.55);
        c.beginPath();
        c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * (0.06 + h(i, 250 + k) * 0.08), 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = 'rgba(0,20,0,0.16)';
      for (let k = 0; k < 3; k++) {
        const a = Math.PI * 0.25 + (h(i, 220 + k) - 0.5) * 2.4, d = rad * (0.4 + h(i, 230 + k) * 0.35);
        c.beginPath();
        c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * (0.1 + h(i, 260 + k) * 0.06), 0, Math.PI * 2);
        c.fill();
      }
    }
  }
  const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  // summer crowns: stands of one kind of tree (slow noise) in a few greens, each tree a touch its own, and the
  // inside of a wood darker than its sunlit edge, so a forest reads as a canopy rather than a field of balls
  const CROWNS = [
    ['#2a5a2a', '#3a7434', '#5a9442'], // oak green
    ['#2f6030', '#447a38', '#6a9c48'], // lighter
    ['#2c5226', '#456c2e', '#6e8c3e'], // olive (birch, hazel)
    ['#24503a', '#33694a', '#4e8a5c'], // blue-green (lime, alder)
  ];
  const CROWN_SHADE = [1, 0.86, 0.74].map((f) => CROWNS.map((pal) => pal.map((c) => {
    const [r, g, b] = hex(c);
    return `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;
  })));
  function crownPick(x, y, i) {
    const u = vnoise(x * 0.3, y * 0.3, 72) * 0.75 + h(i, 65) * 0.25;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && tileAt(x + dx, y + dy) === T.TREE) n++;
    return [n >= 8 ? 2 : n >= 6 ? 1 : 0, u < 0.32 ? 0 : u < 0.55 ? 1 : u < 0.75 ? 2 : 3];
  }
  function crownPalette(x, y, i) {
    const [deep, k] = crownPick(x, y, i);
    return CROWN_SHADE[deep][k];
  }
  function autumnPick(x, y, i) {
    const u = vnoise(x * 0.35, y * 0.35, 70) * 0.7 + h(i, 67) * 0.3;
    return u < 0.3 ? 0 : u < 0.5 ? 1 : u < 0.64 ? 2 : u < 0.8 ? 3 : 4;
  }
  // autumn colours for one broadleaf crown: whole stands turn together (slow noise), each tree a little its own way,
  // mostly yellows, ochres and browns with some still green and a few russet reds
  const AUTUMN = [
    ['#4a5a22', '#64762c', '#86943c'], // still green, going olive
    ['#7c6418', '#aa8c26', '#d2b648'], // yellow
    ['#7a5018', '#a46c24', '#c89236'], // ochre
    ['#6a4024', '#8e5a30', '#b07a44'], // brown
    ['#6e2c1a', '#964226', '#bc6236'], // russet
  ];
  function autumnCrown(base, x, y, i, amt, pick) {
    const pal = AUTUMN[pick === undefined ? autumnPick(x, y, i) : pick];
    return base.map((c0, k) => {
      const a = hex(c0), b = hex(pal[k]);
      return `rgb(${Math.round(mix(a[0], b[0], amt))},${Math.round(mix(a[1], b[1], amt))},${Math.round(mix(a[2], b[2], amt))})`;
    });
  }
  // The limbs of a bare tree seen from above, as line pieces [x0, y0, x1, y1] sorted by how far out they are (0 the
  // great limbs .. 4 the twigs), for a crown of radius 1. They leave the trunk unevenly, bend, and fork into ever
  // finer wood until they reach a ragged edge, so neighbouring crowns lace into each other.
  const BARE_N = 16, BARE0 = 7001; // how many shapes of bare tree a wood is made of, and the first one's number
  const limbSets = new Map();
  function limbsOf(i, fine) {
    const key = i * 8 + fine;
    let out = limbSets.get(key);
    if (out) return out;
    if (limbSets.size > 600) limbSets.clear();
    out = [[], [], [], [], []];
    let k = 0;
    const rnd = () => h(i, 900 + k++);
    const lean = rnd() * 6.283; // the crown reaches further to one side
    const grow = (x, y, a, L, d) => {
      const steps = d < 2 ? 2 : 1;
      for (let q = 0; q < steps; q++) {
        a += (rnd() - 0.5) * 0.55;
        const x1 = x + Math.cos(a) * L / steps, y1 = y + Math.sin(a) * L / steps;
        out[d].push([x, y, x1, y1]);
        x = x1;
        y = y1;
        // a side shoot part of the way along
        if (d < fine && q < steps - 1 && rnd() < 0.8) grow(x, y, a + (rnd() < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.5), L * (0.5 + rnd() * 0.2), d + 1);
      }
      if (d >= fine) return;
      const n = d >= 2 && rnd() < 0.35 ? 3 : 2, open = 0.5 + rnd() * 0.45;
      for (let q = 0; q < n; q++) grow(x, y, a + (q / (n - 1) - 0.5) * 2 * open * (0.6 + rnd() * 0.5), L * (0.56 + rnd() * 0.24), d + 1);
    };
    const n = 4 + ((rnd() * 3) | 0), turn = rnd() * 6.283;
    for (let q = 0; q < n; q++) {
      const a = turn + ((q + (rnd() - 0.5) * 0.7) / n) * 6.283;
      grow(0, 0, a, (0.36 + rnd() * 0.14) * (1 + 0.22 * Math.cos(a - lean)), 0);
    }
    limbSets.set(key, out);
    return out;
  }
  // bark: great limbs, then twigs (oak and elm, ash, birch with its purple twigs, alder and hazel)
  const BARK = [['#4b3e34', '#6b5a4c'], ['#5d544a', '#7c7064'], ['#a9a198', '#6d5058'], ['#43382f', '#76594a']];
  const LIMB_W = [0.1, 0.06, 0.036, 0.022, 0.015];
  function strokeLimbs(c, cx, cy, rad, sets, from, to, width) {
    for (let d = from; d <= to; d++) {
      c.lineWidth = width(d);
      c.beginPath();
      for (const [x0, y0, x1, y1] of sets[d]) {
        c.moveTo(cx + x0 * rad, cy + y0 * rad);
        c.lineTo(cx + x1 * rad, cy + y1 * rad);
      }
      c.stroke();
    }
  }
  // a broadleaf tree in winter: limbs forking from the trunk into a lace of twigs, snow lying along the boughs
  function drawBareTree(c, cx, cy, rad, i, shade = true) {
    const fine = rad >= 24 ? 4 : rad >= 10 ? 3 : 2, sets = limbsOf(i, fine), bark = BARK[(h(i, 71) * 4) | 0];
    c.lineCap = 'round';
    if (shade) {
      c.strokeStyle = 'rgba(40,52,76,0.2)';
      strokeLimbs(c, cx + rad * 0.2, cy + rad * 0.24, rad, sets, 0, Math.min(2, fine), (d) => Math.max(0.6, rad * LIMB_W[d] * 1.3));
    }
    c.globalAlpha = 0.72;
    c.strokeStyle = bark[1];
    strokeLimbs(c, cx, cy, rad, sets, 2, fine, (d) => Math.max(0.45, rad * LIMB_W[d]));
    c.globalAlpha = 1;
    c.strokeStyle = bark[0];
    strokeLimbs(c, cx, cy, rad, sets, 0, 1, (d) => Math.max(0.7, rad * LIMB_W[d]));
    if (gs.snow > 0.05) {
      c.strokeStyle = 'rgba(242,246,250,' + Math.min(0.9, gs.snow).toFixed(2) + ')';
      strokeLimbs(c, cx - rad * 0.012, cy - rad * 0.014, rad, sets, 0, Math.min(2, fine), (d) => Math.max(0.35, rad * LIMB_W[d] * 0.45));
    }
    c.lineCap = 'butt';
  }

  // where a bush stands: a little off the middle of its tile, so bushes don't line up in rows (by the water hardly)
  function bushAt(x, y, i) {
    const m = isWater(x - 1, y) || isWater(x + 1, y) || isWater(x, y - 1) || isWater(x, y + 1) ? 0.16 : 0.6;
    return [x + 0.5 + (h(i, 104) - 0.5) * m, y + 0.5 + (h(i, 105) - 0.5) * m];
  }
  function drawBush(c, x, y, i, r, P = TPX) {
    const [bx, by] = bushAt(x, y, i), cx = bx * P, cy = by * P, rad = P * (0.25 + h(i, 106) * 0.1);
    c.fillStyle = 'rgba(10,25,10,0.3)';
    c.beginPath();
    c.ellipse(cx + P * 0.125, cy + P * 0.17, rad * 1.1, rad * 0.9, 0, 0, Math.PI * 2);
    c.fill();
    const bare = gs && gs.bare >= 0.5, fall = gs && !bare && gs.autumn > 0.3;
    for (const [dx, dy, col] of [[-0.35, 0.1, '#355f2c'], [0.35, 0.05, '#355f2c'], [0, -0.25, '#3f6d33'], [0, 0.05, '#4a7a3a']]) {
      c.fillStyle = bare ? 'rgba(96,80,66,0.55)' : fall ? (h(i, 9) < 0.5 ? '#8a5a2a' : '#9a7a32') : col;
      c.beginPath();
      c.arc(cx + dx * rad, cy + dy * rad, rad * 0.72, 0, Math.PI * 2);
      c.fill();
    }
    if (bare && gs.snow > 0.05) {
      // a cap of snow on the tangle
      c.globalAlpha = Math.min(1, gs.snow * 1.1);
      c.fillStyle = '#eef3f8';
      c.beginPath();
      c.ellipse(cx - rad * 0.1, cy - rad * 0.2, rad * 0.75, rad * 0.45, 0, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
    }
    if (bare) return;
    for (let k = 0; k < r; k++) {
      const a = (k / 5) * Math.PI * 2 + h(i, 8) * 6;
      c.fillStyle = '#d63a48';
      c.beginPath();
      c.arc(cx + Math.cos(a) * rad * 0.6, cy + Math.sin(a) * rad * 0.6, P * 0.07, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = 'rgba(255,220,220,0.7)';
      c.fillRect(cx + Math.cos(a) * rad * 0.6 - P * 0.04, cy + Math.sin(a) * rad * 0.6 - P * 0.067, P * 0.083, P * 0.083);
    }
  }
  // ---------- the fields ----------
  // Fields lie in blocks of about four tiles by four, each block's rows turned one way or the other, so neighbouring
  // fields make a patchwork of strips. crop-art.js paints them.
  const fieldBlock = (x, y) => Math.floor(x / 4 + 0.5 * (Math.floor(y / 4) & 1)) * 7919 + Math.floor(y / 4);
  const fieldTurn = (x, y) => h(fieldBlock(x, y), 31) < 0.5;
  // where peoples know to rest the land with beans, some of the blocks are sown with them
  function sowsBeans(block, x, y) {
    if (!fieldsSeen || h(block, 33) >= 0.24) return false;
    const bx = Math.floor(x / 4) * 4 + 2, by = Math.floor(y / 4) * 4 + 2; // one answer for the whole block
    let best = null, bd = 900;
    for (const st of snap.settlements) {
      const d = st.pop ? (st.x - bx) * (st.x - bx) + (st.y - by) * (st.y - by) : 900;
      if (d < bd) {
        bd = d;
        best = st;
      }
    }
    return !!best && knows(best.clan, 'legumes');
  }
  let fieldsSeen = false; // whether firstFields has run on this world
  const cutAt = new Map(); // a field reaped not long ago -> the tick it was cut, while its stooks stand
  function drawField(c, x, y, i, r, P = TPX) {
    const vert = fieldTurn(x, y), block = fieldBlock(x, y);
    const isField = (nx, ny) => nx >= 0 && ny >= 0 && nx < world.W && ny < world.H && world.tiles[ny * world.W + nx] === T.FIELD;
    const joined = (dx, dy) => isField(x + dx, y + dy) && fieldTurn(x + dx, y + dy) === vert;
    const tall = (dx, dy) => (isField(x + dx, y + dy) ? CropArt.heightOf(world.res[i + dx + dy * world.W]) : 0);
    const stage = CropArt.stageOf(r), alike = (dx, dy) => joined(dx, dy) && CropArt.stageOf(world.res[i + dx + dy * world.W]) === stage;
    c.save();
    // the field's own frame: a field with its rows running down the map swaps x and y
    if (vert) c.transform(0, 1, 1, 0, x * P, y * P);
    else c.translate(x * P, y * P);
    const W1 = joined(-1, 0), E1 = joined(1, 0), N1 = joined(0, -1), S1 = joined(0, 1), hw = tall(-1, 0), hn = tall(0, -1);
    const W2 = alike(-1, 0), E2 = alike(1, 0), N2 = alike(0, -1), S2 = alike(0, 1);
    CropArt.field(c, P, {
      u: vert ? y : x, v: vert ? x : y, i, r, block, kind: CropArt.kindFor(block, sowsBeans(block, x, y)), snow: gs ? gs.snow : 0, stooks: cutAt.has(i),
      L: vert ? N1 : W1, R: vert ? S1 : E1, A: vert ? W1 : N1, B: vert ? E1 : S1,
      sL: vert ? N2 : W2, sR: vert ? S2 : E2, sA: vert ? W2 : N2, sB: vert ? E2 : S2, hl: vert ? hn : hw, ha: vert ? hw : hn,
    });
    c.restore();
  }
  // keep count of the fields just cut: their stooks stand to dry a while, then are carted home
  function noteCut(i, was, r, tick) {
    if (r === 0 && was >= 100 && was < 190) cutAt.set(i, tick); // past that the grain was lost, not reaped
    else if (r > 0) cutAt.delete(i);
  }
  function cartStooks(tick) {
    for (const [i, at] of cutAt)
      if (tick - at > CropArt.STOOK_TICKS || tick < at) {
        cutAt.delete(i);
        groundVer++;
        paintTile(i);
      }
  }
  // on a world just opened: which of its bare fields were cut lately is not known, so some are taken to be, and
  // the bean fields, which hang on what each people knows, are painted now that that is known
  function firstFields(tick) {
    cutAt.clear();
    for (let i = 0; i < world.tiles.length; i++) {
      if (world.tiles[i] !== T.FIELD) continue;
      const x = i % world.W, y = (i / world.W) | 0, fresh = world.res[i] === 0 && h(i, 35) < 0.5;
      if (fresh) cutAt.set(i, tick - Math.floor(h(i, 36) * CropArt.STOOK_TICKS));
      if (fresh || sowsBeans(fieldBlock(x, y), x, y)) paintTile(i);
    }
  }

  // Someone at work on a field close by: the reaper cuts it swathe by swathe and leaves the sheaves behind, the
  // sower's plough turns the stubble under strip by strip. Only the picture moves: the simulation has them stand
  // in the middle of the field until it is done, and says nothing of how far they are, so that is reckoned from
  // when they came. fieldHands: person -> { i, at, to (what the field becomes), ox, vert, u, v (off the middle), ang }
  const fieldHands = new Map(), HAND_TICKS = 62, SWATHES = 4;
  function noteHands(s) {
    const on = new Set();
    for (const pr of s.people) {
      if ((pr[6] !== 'farm' && pr[6] !== 'till') || pr[5] || pr[7]) continue;
      const x = Math.floor(pr[1]), y = Math.floor(pr[2]);
      if (Math.abs(pr[1] - x - 0.5) > 0.06 || Math.abs(pr[2] - y - 0.5) > 0.06) continue;
      const i = y * world.W + x, field = world.tiles[i] === T.FIELD, r = world.res[i];
      if (pr[6] === 'till' ? world.tiles[i] !== T.GRASS : !field || (r > 0 && r < 100)) continue;
      on.add(pr[0]);
      const was = fieldHands.get(pr[0]);
      if (was && was.i === i && was.on && was.to === (r >= 100 ? 0 : 1)) continue;
      const ox = pr[9] === 3 || (field && r === 0 && pr[4] >= 13 && ploughsAt(x, y));
      fieldHands.set(pr[0], { i, x, y, at: s.tick, to: r >= 100 ? 0 : 1, ox, vert: fieldTurn(x, y), u: 0, v: 0, ang: null, on: true, pic: null });
    }
    // done: drawFieldHands lets them go once they are back in their place, or this does if nobody is looking
    for (const [id, w] of fieldHands)
      if (!on.has(id)) {
        if (!w.on && s.tick - w.at > HAND_TICKS * 6) fieldHands.delete(id);
        w.on = false;
      }
  }
  // whether the people of the nearest place plough with oxen
  function ploughsAt(x, y) {
    let best = null, bd = 900;
    for (const st of snap.settlements) {
      const d = st.pop ? (st.x - x) * (st.x - x) + (st.y - y) * (st.y - y) : 900;
      if (d < bd) {
        bd = d;
        best = st;
      }
    }
    return !!best && knows(best.clan, 'plough');
  }
  // how far along they are: whole swathes done, and how far down the one in hand (every other one runs back)
  function swathOf(w, now) {
    const f = Math.max(0, Math.min(0.999, (now - w.at) / HAND_TICKS)) * SWATHES, k = Math.floor(f);
    return { k, f: f - k, back: k & 1 };
  }
  // the part of each field already worked, laid over the ground picture, and where its worker stands
  function drawFieldHands(s, a, dt) {
    const now = gameNow(a), want = Math.max(20, Math.min(72, Math.ceil((s * dpr) / 8) * 8));
    for (const [id, w] of fieldHands) {
      let u = 0, v = 0, ang = w.ang;
      if (w.on) {
        const q = swathOf(w, now), part = q.back ? 1 - q.f : q.f;
        u = part - 0.5;
        v = (q.k + 0.5) / SWATHES - 0.5;
        ang = w.vert ? (q.back ? -Math.PI / 2 : Math.PI / 2) : q.back ? Math.PI : 0;
        const px = sx(w.x), py = sy(w.y);
        if (onScreen(px, py, s * 2)) {
          const key = want + detailSK;
          if (!w.pic || w.key !== key) {
            const c = w.pic || document.createElement('canvas'), cut = cutAt.get(w.i);
            c.width = c.height = want;
            const g = c.getContext('2d'), was = gs;
            g.translate(-w.x * want, -w.y * want);
            gs = detailSeason;
            if (w.to === 0) cutAt.set(w.i, now); // the sheaves are bound and stooked as they go
            drawField(g, w.x, w.y, w.i, w.to, want);
            if (cut === undefined) cutAt.delete(w.i);
            gs = was;
            w.pic = c;
            w.key = key;
          }
          ctx.save();
          ctx.beginPath();
          const box = (u0, v0, u1, v1) => (w.vert ? ctx.rect(px + v0 * s, py + u0 * s, (v1 - v0) * s, (u1 - u0) * s) : ctx.rect(px + u0 * s, py + v0 * s, (u1 - u0) * s, (v1 - v0) * s));
          if (q.k) box(0, 0, 1, q.k / SWATHES);
          box(q.back ? part : 0, q.k / SWATHES, q.back ? 1 : part, (q.k + 1) / SWATHES);
          ctx.clip();
          ctx.drawImage(w.pic, px, py, s, s);
          ctx.restore();
        }
      }
      // they ease to their place and back, never jumping
      const e = Math.min(1, dt * 5);
      w.u += (u - w.u) * e;
      w.v += (v - w.v) * e;
      if (ang !== null) {
        if (w.ang === null) w.ang = ang;
        w.ang += Math.atan2(Math.sin(ang - w.ang), Math.cos(ang - w.ang)) * Math.min(1, dt * 4);
      }
      if (!w.on && (!curPos.has(id) || Math.abs(w.u) + Math.abs(w.v) < 0.02)) fieldHands.delete(id);
    }
  }
  // the worker's place and facing, for drawing the person
  function atWork(o) {
    const w = fieldHands.get(o.pr[0]);
    return w ? { ...o, x: o.x + (w.vert ? w.v : w.u), y: o.y + (w.vert ? w.u : w.v), hand: w } : o;
  }
  const handGait = (g, w) => (g && w && w.on ? { ...g, fx: Math.cos(w.ang), fy: Math.sin(w.ang), mv: w.ox ? 1 : g.mv } : g);

  // repaint the ground and objects for tiles x0..x1, y0..y1 (inclusive)
  function groundImage(g, x0, y0, x1, y1, res = TPX) {
    const wpx = (x1 - x0 + 1) * res, hpx = (y1 - y0 + 1) * res;
    const img = g.createImageData(wpx, hpx), d = img.data;
    for (let py = 0; py < hpx; py++)
      for (let px = 0; px < wpx; px++) groundPixel(x0 + (px + 0.5) / res, y0 + (py + 0.5) / res, d, (py * wpx + px) * 4);
    return img;
  }
  // What lies on the forest floor, seen close: ferns, fallen logs, mossy stones, cones and twigs, toadstools in
  // autumn, seedlings, thickest at the wood's sunny edge, where bracken spills out onto the grass
  // ---- what lies on beaches and banks up close: dune grass where sand meets turf, driftwood, weed and shells by
  // the high-water line, pebbles, sedge along the rivers ----
  const DUNE = ['#7d8a48', '#a3a45e', '#5f7038'], DUNE_DRY = ['#a08c50', '#c0aa68', '#84713c'], SEDGE = ['#4c6e30', '#74903f', '#36521f'], SEDGE_DRY = ['#8c7638', '#a98f4c', '#6b5828'];
  function drawStrand(c, x, y, i, P) {
    let wet = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isWater(x + dx, y + dy)) wet++;
    const beach = sandNear[i];
    if (!beach && !wet) return;
    const snow = gs ? gs.snow : 0, dry = (gs ? gs.autumn : 0) > 0.4 || snow > 0;
    if (snow > 0.6) return;
    for (let k = 0; k < 7; k++) {
      const j = i * 7 + k, fx = x + h(j, 240), fy = y + h(j, 241), n2 = vnoise(fx * 0.7, fy * 0.7, 52), sd = shoreAt(fx, fy, n2), u = h(j, 242);
      if (sd > -0.14) continue;
      const cover = beach ? sandCover(fx, fy, sd, n2) : 0, X = fx * P, Y = fy * P;
      if (cover > 0.12 && cover < 0.92) {
        if (u < 0.75 && sd < -0.4) GroundArt.tuft(c, X, Y, P, j, dry ? DUNE_DRY : DUNE, 0.17 + h(j, 243) * 0.12);
      } else if (cover >= 0.92) {
        if (sd > -0.8 && sd < -0.5) {
          if (u < 0.4) GroundArt.wrack(c, X, Y, P, j);
          else if (u < 0.6) GroundArt.shell(c, X, Y, P, j);
          else if (u < 0.68) GroundArt.driftwood(c, X, Y, P, j);
        } else if (u < 0.05) GroundArt.pebbles(c, X, Y, P, j, 3 + ((h(j, 244) * 5) | 0));
        else if (u < 0.09) GroundArt.shell(c, X, Y, P, j);
        else if (u > 0.93 && sd < -0.9 && vnoise(fx * 0.5, fy * 0.5, 88) > 0.5) GroundArt.tuft(c, X, Y, P, j, dry ? DUNE_DRY : DUNE, 0.2 + h(j, 243) * 0.12);
      } else if (sd > -0.45) {
        if (u < 0.45) GroundArt.tuft(c, X, Y, P, j, dry ? SEDGE_DRY : SEDGE, 0.13 + h(j, 243) * 0.1);
        else if (u < 0.7) GroundArt.pebbles(c, X, Y, P, j, 2 + ((h(j, 244) * 4) | 0));
      }
    }
  }
  // whether people live close by (they cut the reeds, and their boats lie on the shore)
  const nearHomes = (x, y) => !!snap && snap.settlements.some((st) => st.pop && Math.hypot(st.x - x, st.y - y) < 5 + Math.sqrt(st.pop) * 0.6);
  function drawFloor(c, x, y, i, P) {
    let out = 0;
    for (let d = 0; d < 4; d++) if (!isTree(x + [1, -1, 0, 0][d], y + [0, 0, 1, -1][d])) out++;
    const pine = isPine(x, y), px = x * P, py = y * P, snow = gs ? gs.snow : 0, autumn = gs ? gs.autumn : 0;
    // by the water everything keeps well inside the tile, so nothing lies out on the pond
    let shore = false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isWater(x + dx, y + dy)) shore = true;
    const sp = shore ? 0.3 : 1.3, off = (1 - sp) / 2;
    const at = (k) => [px + (h(i, 600 + k) * sp + off) * P, py + (h(i, 620 + k) * sp + off) * P];
    c.lineCap = 'round';
    if (snow < 0.6) {
      // litter: needles and twigs, or fallen leaves
      c.lineWidth = Math.max(0.6, P * 0.014);
      for (let g = 0; g < 2; g++) {
        c.strokeStyle = pine ? (g ? 'rgba(168,112,66,0.5)' : 'rgba(52,32,18,0.45)') : g ? 'rgba(150,122,70,0.45)' : 'rgba(44,34,18,0.45)';
        c.beginPath();
        for (let k = g; k < 26; k += 2) {
          const u = px + h(i, 640 + k) * P, v = py + h(i, 670 + k) * P, a = h(i, 700 + k) * 6.283, L = P * (pine ? 0.05 : 0.035);
          c.moveTo(u, v);
          c.lineTo(u + Math.cos(a) * L, v + Math.sin(a) * L);
        }
        c.stroke();
      }
    }
    if (!shore && h(i, 601) < 0.09) {
      // a fallen trunk, mossy on top, its broken end pale
      const [u, v] = at(1), a = h(i, 602) * 3.14, L = P * (0.45 + h(i, 603) * 0.35), w = P * 0.11;
      c.save();
      c.translate(u, v);
      c.rotate(a);
      c.fillStyle = 'rgba(10,14,6,0.35)';
      c.fillRect(-L * 0.98, -w * 0.2, L * 2, w * 1.1);
      c.fillStyle = '#5a4430';
      c.fillRect(-L, -w / 2, L * 2, w);
      c.fillStyle = snow > 0.3 ? '#e9eff5' : '#6d7a3c';
      for (let k = 0; k < 4; k++) c.fillRect(-L * 0.9 + k * L * 0.45, -w * 0.5, L * (0.16 + h(i, 604 + k) * 0.26), w * 0.42);
      c.fillStyle = '#c2a276';
      c.beginPath();
      c.ellipse(L, 0, w * 0.22, w * 0.5, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    } else if (h(i, 608) < 0.1) {
      // stones with moss on them
      const [u, v] = at(9);
      for (let k = 0; k < 3; k++) {
        const z = P * (0.05 + h(i, 610 + k) * 0.07), X = u + (h(i, 613 + k) - 0.5) * P * 0.3, Y = v + (h(i, 616 + k) - 0.5) * P * 0.24;
        for (const [d, col, q] of [[0.25, 'rgba(10,14,6,0.35)', 1.1], [0, '#7d7c70', 1], [-0.22, snow > 0.3 ? '#eef3f8' : '#77884a', 0.66]]) {
          c.fillStyle = col;
          c.beginPath();
          c.ellipse(X + z * d, Y + z * d, z * q, z * q * 0.8, 0.4, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    if (snow > 0.45) {
      c.lineCap = 'butt';
      return; // the rest lies under the snow
    }
    // ferns: a rosette of arching fronds, bronze in autumn
    const ferns = (h(i, 630) < (pine ? 0.3 : 0.45) ? 1 : 0) + (out ? 1 + (h(i, 631) < 0.5 ? 1 : 0) : 0);
    for (let f = 0; f < ferns; f++) {
      const [u, v] = at(2 + f), z = P * (0.15 + h(i, 632 + f) * 0.1), n = 7, rot = h(i, 635 + f) * 6.283;
      c.fillStyle = 'rgba(8,18,6,0.28)';
      c.beginPath();
      c.arc(u + z * 0.2, v + z * 0.25, z * 0.85, 0, Math.PI * 2);
      c.fill();
      for (let k = 0; k < n; k++) {
        const a = (k / n) * 6.283 + rot, lit = boughLit(a), L = z * (0.8 + h(i, 740 + f * 8 + k) * 0.35), ca = Math.cos(a), sa = Math.sin(a), w = L * 0.17;
        c.fillStyle = autumn > 0.4 ? (lit > 0.5 ? '#b0803a' : '#86592a') : lit > 0.5 ? '#79a048' : '#4c7836';
        c.beginPath();
        c.moveTo(u, v);
        c.quadraticCurveTo(u + ca * L * 0.5 - sa * w * 1.6, v + sa * L * 0.5 + ca * w * 1.6, u + ca * L, v + sa * L);
        c.quadraticCurveTo(u + ca * L * 0.5 + sa * w * 1.6, v + sa * L * 0.5 - ca * w * 1.6, u, v);
        c.fill();
      }
    }
    if (autumn > 0.3 ? h(i, 650) < 0.3 : h(i, 650) < 0.05) {
      // toadstools
      const [u, v] = at(6), red = h(i, 651) < 0.4;
      for (let k = 0; k < 4; k++) {
        const X = u + (h(i, 652 + k) - 0.5) * P * 0.28, Y = v + (h(i, 656 + k) - 0.5) * P * 0.28, z = P * (0.022 + h(i, 660 + k) * 0.018);
        c.fillStyle = 'rgba(10,14,6,0.4)';
        c.beginPath();
        c.arc(X + z * 0.5, Y + z * 0.6, z, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = red ? '#b8402c' : '#cda878';
        c.beginPath();
        c.arc(X, Y, z, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.lineCap = 'butt';
  }
  // the forest floor, then fields, then bushes, then trees (whose crowns spill into neighbouring tiles), P pixels a tile, clipped
  function paintObjects(c, x0, y0, x1, y1, P) {
    c.save();
    c.beginPath();
    c.rect(x0 * P, y0 * P, (x1 - x0 + 1) * P, (y1 - y0 + 1) * P);
    c.clip();
    if (P >= 20)
      for (let y = Math.max(0, y0 - 1); y <= Math.min(world.H - 1, y1 + 1); y++)
        for (let x = Math.max(0, x0 - 1); x <= Math.min(world.W - 1, x1 + 1); x++) {
          const i = y * world.W + x, t = world.tiles[i];
          if (t === T.TREE) drawFloor(c, x, y, i, P);
          else if (t === T.SAND || t === T.GRASS) drawStrand(c, x, y, i, P);
          else if (t === T.WATER && waterHoles) WaterArt.tile(c, x, y, i, P, watersNow(), (fx, fy) => shoreAt(fx, fy, vnoise(fx * 0.7, fy * 0.7, 52)), gs, nearHomes(x, y));
          if (t === T.GRASS && world.hills && !(wearLvl && wearLvl[i])) Hills.strew(c, x, y, i, P, world.hills[i], gs);
        }
    for (let y = Math.max(0, y0 - 2); y <= Math.min(world.H - 1, y1 + 2); y++)
      for (let x = Math.max(0, x0 - 2); x <= Math.min(world.W - 1, x1 + 2); x++) if (isTree(x, y)) drawEdge(c, x, y, y * world.W + x, P);
    for (const kind of [T.FIELD, T.BUSH, T.TREE])
      for (let y = y0 - 1; y <= y1 + 1; y++)
        for (let x = x0 - 1; x <= x1 + 1; x++) {
          if (x < 0 || y < 0 || x >= world.W || y >= world.H) continue;
          const i = y * world.W + x;
          if (world.tiles[i] !== kind) continue;
          if (kind === T.FIELD) drawField(c, x, y, i, world.res[i], P);
          else if (kind === T.BUSH) drawBush(c, x, y, i, world.res[i], P);
          else if (c === tctx || !waterHoles) drawTree(c, x, y, i, world.res[i], P); // up close the GPU draws the trees
        }
    c.restore();
  }
  function paintRegion(x0, y0, x1, y1) {
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(world.W - 1, x1);
    y1 = Math.min(world.H - 1, y1);
    tctx.putImageData(groundImage(tctx, x0, y0, x1, y1), x0 * TPX, y0 * TPX);
    paintObjects(tctx, x0, y0, x1, y1, TPX);
    if (terrDirty.length < 64) terrDirty.push([x0 * TPX, y0 * TPX, (x1 + 1) * TPX, (y1 + 1) * TPX]);
    else terrVer++; // so much changed: send it all again
  }
  function paintTile(i, was = world.tiles[i]) {
    const x = i % world.W, y = Math.floor(i / world.W);
    // by a wood a tile that turns into something else can bring or take the young growth two tiles away
    const m = was !== world.tiles[i] && (was === T.TREE || woodWithin(x, y)) ? 2 : 1;
    sandChanged(x, y);
    paintRegion(x - m, y - m, x + m, y + m);
    dirtyDetail(x, y, m);
    if (wornLvl && wornLvl[i]) wornChanged(x, y); // crops hide more of the bare ground than grass does
  }
  function buildTerrain() {
    findConifers();
    softenSand(0, 0, world.W - 1, world.H - 1);
    bakeSand(0, 0, world.W - 1, world.H - 1);
    buildShoreRaw();
    buildShoreUp(0, 0, world.W - 1, world.H - 1);
    terrain = document.createElement('canvas');
    terrain.width = world.W * TPX;
    terrain.height = world.H * TPX;
    tctx = terrain.getContext('2d');
    for (let y = 0; y < world.H; y += 30) paintRegion(0, y, world.W - 1, y + 29);
    terrVer++;
    terrDirty = [];
    detail.clear();
  }

  // ---------- close-up detail ----------
  // The baked map has 12 pixels a tile, which goes soft when the camera comes close. There the land in view is
  // drawn again in squares of CH tiles at the screen's own sharpness (the ground scaled up smooth, the trees,
  // bushes and fields drawn afresh at full size), a few squares a frame, and kept until their tiles change.
  const CH = 12;
  let gs = null; // the season being painted into a close-up square ({ snow, autumn, bare }), null for the far map
  const detail = new Map(); // square key -> { c, P, dirty, used }
  let detailP = 0, detailFrame = 0, groundTmp = null;
  // With the GPU layer on, the ground picture (#map) is handed to the graphics card every frame. When the
  // camera has not moved and nothing on the ground changed, the last picture is still right: it is neither
  // drawn nor sent again. groundVer counts changes to what lies on the ground; groundBusy marks a frame
  // that painted something new (a square, the season overlays), so the next frame draws again.
  // the ground on the GPU: what changed in the baked terrain since the last frame, its version, the close-up
  // squares to show this frame, and the version of the season tints
  let terrVer = 0, terrDirty = [], overVer = 0, detailCollect = null;
  const glDetail = [];
  // with the graphics card on, cached building pictures go to it as sprites: [canvas, version, x, y, w, h] in css px
  const glPics = [];
  let gpuPics = false, stillMode = 0, stillKey = '', stillAt = 0, underCanvas = null, uctx2 = null;
  // When the view stands still, the marks on the ground (roads, plans, crofts, worn earth...) are drawn into
  // their own picture once and kept on the graphics card, sent again only each second or when the view moves;
  // the buildings go to the card as sprites over them, and everything alive is drawn over those each frame.
  // While the view moves everything is drawn as before, in one picture. 0 moving, 1 still (draw the marks
  // again), 2 still (keep them).
  function stillOf(s, now) {
    if (!glOn || window.__noStill) return 0;
    const k = [cam.x, cam.y, s, W, H, dpr, Math.round(snowNow * 12), detailSK, snap.season, world.W].join('|');
    if (k !== stillKey) {
      stillKey = k;
      return 0;
    }
    if (stillMode === 0 || now - stillAt >= 1000) {
      stillAt = now;
      return 1;
    }
    return 2;
  }
  // the small things on the ground when the GPU puts the ground together: flowers, grain, ore, worn patches, dearths
  function groundMarks(s) {
    ctx.imageSmoothingEnabled = true;
    drawBloom(s);
    drawDearths(s);
    drawErosion(s);
    drawGrain(s);
    drawLodes(s);
  }
  function toUnder() {
    if (!underCanvas) {
      underCanvas = document.createElement('canvas');
      uctx2 = underCanvas.getContext('2d');
    }
    if (underCanvas.width !== objCanvas.width || underCanvas.height !== objCanvas.height) {
      underCanvas.width = objCanvas.width;
      underCanvas.height = objCanvas.height;
    } else {
      uctx2.setTransform(1, 0, 0, 1, 0, 0);
      uctx2.clearRect(0, 0, underCanvas.width, underCanvas.height);
    }
    ctx = uctx2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
  }
  function stampPic(e, x, y, w, h) {
    if (gpuPics) glPics.push([e.c, e.ver, x, y, w, h]);
    else ctx.drawImage(e.c, x, y, w, h);
  }
  let groundVer = 0, groundBusy = false, groundKey = '', groundAt = 0, groundSame = false, grainKey = '';
  const DETAIL_BYTES = 100e6; // squares kept, at most this much image memory
  const DETAIL_P = [20, 28, 40, 56, 72]; // pixels a tile the squares are drawn at, picked to suit the zoom
  function dirtyDetail(x, y, m = 1) {
    for (let dy = -m; dy <= m; dy++)
      for (let dx = -m; dx <= m; dx++) {
        const e = detail.get(Math.floor((y + dy) / CH) * 4096 + Math.floor((x + dx) / CH));
        if (e) e.dirty = true;
      }
  }
  function paintDetail(cx, cy, P, e) {
    const x0 = cx * CH, y0 = cy * CH, x1 = Math.min(world.W, x0 + CH) - 1, y1 = Math.min(world.H, y0 + CH) - 1;
    const nw = x1 - x0 + 1, nh = y1 - y0 + 1;
    // the ground itself is worked out at up to 20 pixels a tile here (shores, foam and sand rims stay crisp up close)
    const GR = Math.min(P, 20);
    if (!groundTmp || groundTmp.width !== CH * GR) {
      groundTmp = document.createElement('canvas');
      groundTmp.width = CH * GR;
      groundTmp.height = CH * GR;
    }
    const gt = groundTmp.getContext('2d');
    gs = detailSeason;
    gt.putImageData(groundImage(gt, x0, y0, x1, y1, GR), 0, 0);
    if (!e || e.P !== P) {
      const c = document.createElement('canvas');
      c.width = nw * P;
      c.height = nh * P;
      e = { c, P, nw, nh };
    }
    const g = e.c.getContext('2d');
    g.clearRect(0, 0, e.c.width, e.c.height); // the water is left clear: last season's ice must not stay under it
    g.imageSmoothingEnabled = true;
    g.drawImage(groundTmp, 0, 0, nw * GR, nh * GR, 0, 0, nw * P, nh * P);
    g.save();
    g.translate(-x0 * P, -y0 * P);
    paintObjects(g, x0, y0, x1, y1, P);
    g.restore();
    gs = null;
    e.dirty = false;
    e.sk = detailSK;
    return e;
  }
  // the season the squares are painted in, in steps of a sixth so a slow change repaints only now and then
  let detailSK = '', detailSeason = null;
  function seasonForDetail() {
    if (!snap || snap.season === undefined) {
      detailSeason = null;
      detailSK = '';
      return;
    }
    const a = seasonAmounts(), q = (v) => Math.round(Math.max(0, Math.min(1, v)) * 6) / 6;
    const se = { snow: q(a.snow), bare: q(a.snow * 1.25), autumn: q(a.autumn) };
    detailSK = se.snow + ':' + se.bare + ':' + se.autumn;
    detailSeason = se.snow || se.bare || se.autumn ? se : null;
  }
  // the sharpness the squares are drawn at for this zoom (0: not needed)
  function detailWant(s) {
    const want = s * dpr;
    if (want < 17) return 0; // further out the baked map is sharp enough
    // keep the current sharpness while it still suits, so a small zoom doesn't redraw everything
    return detailP && detailP >= want * 0.85 && detailP <= want * 1.6 ? detailP : DETAIL_P.find((p) => p >= want * 0.85) || DETAIL_P[DETAIL_P.length - 1];
  }
  function detailRange(s) {
    return [
      Math.max(0, Math.floor((cam.x - W / 2 / s) / CH)), Math.min(Math.ceil(world.W / CH) - 1, Math.floor((cam.x + W / 2 / s) / CH)),
      Math.max(0, Math.floor((cam.y - H / 2 / s) / CH)), Math.min(Math.ceil(world.H / CH) - 1, Math.floor((cam.y + H / 2 / s) / CH)),
    ];
  }
  // whether sharp squares already cover the whole view (then the big baked map need not be drawn under them)
  function detailCovers(s) {
    const P = detailWant(s);
    if (!P || P !== detailP) return false;
    const [cx0, cx1, cy0, cy1] = detailRange(s);
    if (sx(cx0 * CH) > 0 || sy(cy0 * CH) > 0 || sx((cx1 + 1) * CH) < W || sy((cy1 + 1) * CH) < H) return false; // the world's edge shows
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) if (!detail.has(cy * 4096 + cx)) return false;
    return true;
  }
  function drawDetail(s) {
    const P = detailWant(s);
    if (!P) return;
    if (P !== detailP) {
      detail.clear();
      detailP = P;
    }
    detailFrame++;
    const [cx0, cx1, cy0, cy1] = detailRange(s);
    // squares nearest the middle of the view first; at most ~8 ms of painting a frame
    const todo = [];
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) todo.push([cx, cy, Math.hypot((cx + 0.5) * CH - cam.x, (cy + 0.5) * CH - cam.y)]);
    todo.sort((a, b) => a[2] - b[2]);
    let spent = 0; // only the painting counts: the canvas may also be busy with earlier draws
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    for (const [cx, cy] of todo) {
      const k = cy * 4096 + cx;
      let e = detail.get(k);
      if ((!e || e.dirty || e.sk !== detailSK) && spent < 8) {
        const a = performance.now();
        e = paintDetail(cx, cy, P, e);
        if (e) e.ver = (e.ver || 0) + 1;
        spent += performance.now() - a;
        groundBusy = true;
        detail.set(k, e);
      }
      if (!e) continue;
      e.used = detailFrame;
      // a hair of overlap hides the seams between squares
      if (detailCollect) detailCollect.push([k, e.c, e.ver, cx * CH - 0.25 / s, cy * CH - 0.25 / s, e.nw + 0.5 / s, e.nh + 0.5 / s]);
      else ctx.drawImage(e.c, sx(cx * CH) - 0.25, sy(cy * CH) - 0.25, e.nw * s + 0.5, e.nh * s + 0.5);
    }
    ctx.restore();
    let bytes = 0;
    for (const e of detail.values()) bytes += e.c.width * e.c.height * 4;
    if (bytes > DETAIL_BYTES) {
      // forget the squares looked at longest ago (never the ones on screen now)
      const old = [...detail].sort((a, b) => a[1].used - b[1].used);
      for (const [k, e] of old) {
        if (bytes <= DETAIL_BYTES || e.used === detailFrame) break;
        bytes -= e.c.width * e.c.height * 4;
        detail.delete(k);
      }
    }
  }

  // ---------- seasons: overlays painted from the same smooth fields as the ground, faded in and out ----------
  // Each overlay pixel is worked out from smooth values (how much water, how much wood, slow noise), never
  // from one tile or one random pixel, so when it is stretched over the map it stays soft instead of blocky.
  // Autumn is laid on in the 'color' blend, so the crowns keep their own light and shade and only turn colour.
  const SPX = 4; // overlay pixels per tile
  let over = null, overAt = 0, overDirty = false, overTiles = null;
  // a broadleaf tree (the conifers keep their green)
  const isLeafy = (x, y) => isTree(x, y) - isPine(x, y);
  function buildOverlays() {
    const w = world.W * SPX, hh = world.H * SPX;
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = hh;
      return { c, g: c.getContext('2d') };
    };
    over = { snow: mk(), autumn: mk(), bare: mk(), dry: mk() };
    for (let y = 0; y < world.H; y += 40) paintOver(0, y, world.W - 1, y + 39);
    overTiles = world.tiles.slice();
    overAt = performance.now();
  }
  // How much crown stands over each overlay pixel of tiles x0..x1, y0..y1: [every tree, the broadleaves]. Taken from
  // the trees as they are drawn, each a soft round, so the tints keep to the crowns and not to the tiles.
  function crownCover(x0, y0, x1, y1) {
    const w = (x1 - x0 + 1) * SPX, hh = (y1 - y0 + 1) * SPX, all = new Float32Array(w * hh), pine = new Float32Array(w * hh), leafy = new Float32Array(w * hh);
    const stamp = (a, tx, ty, tr) => {
      // over the crown and the shadow beside it
      const X = (tx + tr * 0.1 - x0) * SPX - 0.5, Y = (ty + tr * 0.12 - y0) * SPX - 0.5, R0 = tr * 0.9 * SPX, R1 = (tr * 1.3 + 0.1) * SPX;
      for (let v = Math.max(0, Math.ceil(Y - R1)); v <= Math.min(hh - 1, Y + R1); v++)
        for (let u = Math.max(0, Math.ceil(X - R1)); u <= Math.min(w - 1, X + R1); u++) {
          const d = Math.hypot(u - X, v - Y);
          if (d >= R1) continue;
          const f = d <= R0 ? 1 : (R1 - d) / (R1 - R0), k = v * w + u;
          a[k] = 1 - (1 - a[k]) * (1 - f); // neighbouring crowns close up
        }
    };
    for (let y = Math.max(0, y0 - 2); y <= Math.min(world.H - 1, y1 + 2); y++)
      for (let x = Math.max(0, x0 - 2); x <= Math.min(world.W - 1, x1 + 2); x++) {
        if (!isTree(x, y)) continue;
        const i = y * world.W + x, [tx, ty, tr, con] = treeShape(x, y, i, world.res[i]), a = con ? pine : leafy;
        stamp(a, tx, ty, tr);
        edgeGrowth(x, y, i, (ex, ey, er) => stamp(a, ex, ey, er));
      }
    for (let k = 0; k < all.length; k++) {
      all[k] = 1 - (1 - pine[k]) * (1 - leafy[k]);
      leafy[k] *= 1 - 0.7 * pine[k];
    }
    return [all, leafy];
  }
  // repaint the season overlays for tiles x0..x1, y0..y1 (plus two tiles of margin for the blends and the young growth)
  function paintOver(x0, y0, x1, y1) {
    x0 = Math.max(0, x0 - 2);
    y0 = Math.max(0, y0 - 2);
    x1 = Math.min(world.W - 1, x1 + 2);
    y1 = Math.min(world.H - 1, y1 + 2);
    const w = (x1 - x0 + 1) * SPX, hh = (y1 - y0 + 1) * SPX;
    const snow = over.snow.g.createImageData(w, hh), autumn = over.autumn.g.createImageData(w, hh), bare = over.bare.g.createImageData(w, hh), dry = over.dry.g.createImageData(w, hh);
    const S = snow.data, A = autumn.data, B = bare.data, D = dry.data;
    const ramp = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v), [crowns, leaves] = crownCover(x0, y0, x1, y1);
    for (let py = 0; py < hh; py++)
      for (let px = 0; px < w; px++) {
        const fx = x0 + (px + 0.5) / SPX, fy = y0 + (py + 0.5) / SPX, k = (py * w + px) * 4;
        const n1 = vnoise(fx * 0.18, fy * 0.18, 51), n2 = vnoise(fx * 0.7, fy * 0.7, 52);
        const sd = shoreAt(fx, fy, n2); // the same shore line as the ground
        if (sd > 0) {
          // ice: a rim along the shore, ragged at its edge; small ponds and streams freeze over
          const ice = ramp((1.1 + (n1 - 0.5) * 0.9 - sd) / 0.25);
          S[k] = 214; S[k + 1] = 230; S[k + 2] = 242; S[k + 3] = 40 + ice * 190;
          continue;
        }
        const at = py * w + px, wooded = woodWithin(fx, fy);
        if (wooded) bendWood(fx, fy);
        // inside a wood the gaps between the crowns count as wood too
        const tr = Math.max(crowns[at], wooded ? ramp(field(bent[0], bent[1], isTree) * 2.5 - 1.5) : 0);
        const drift = vnoise(fx * 0.8, fy * 0.8, 54) * 0.6 + vnoise(fx * 2.1, fy * 2.1, 55) * 0.4;
        // snow: deep on open ground, in drifts; thin under the trees so the crowns stay dark and dusted
        const open = 225 + (drift - 0.5) * 50, under = 95 + drift * 40;
        S[k] = 214 + drift * 38; S[k + 1] = 224 + drift * 28; S[k + 2] = 242 + drift * 10; S[k + 3] = open + (under - open) * tr;
        // autumn: whole stands of trees turn together, in patches from yellow through orange to red
        const hue = vnoise(fx * 0.55, fy * 0.55, 70) * 0.65 + vnoise(fx * 1.7, fy * 1.7, 71) * 0.35;
        // mostly yellows, ochres and browns, some still olive, a few russet (pure reds everywhere looked like sweets)
        const [ar, ag, ab] = hue < 0.32 ? [150, 150, 62] : hue < 0.48 ? [212, 172, 52] : hue < 0.6 ? [198, 136, 52] : hue < 0.72 ? [150, 104, 62] : [172, 76, 42];
        // the broadleaf trees turn (pines and firs keep their green); round them, fallen leaves and dry gold
        const core = Math.max(leaves[at], wooded ? ramp(field(bent[0], bent[1], isLeafy) * 2.5 - 1.5) : 0);
        A[k] = 176 + (ar - 176) * core; A[k + 1] = 140 + (ag - 140) * core; A[k + 2] = 64 + (ab - 64) * core;
        A[k + 3] = 40 + 170 * core;
        // winter: the broadleaf trees stand bare, grey-brown; the pines stay dark green
        B[k] = 118; B[k + 1] = 104; B[k + 2] = 92; B[k + 3] = 175 * core;
        // drought: parched grass, a little less under the trees
        D[k] = 196; D[k + 1] = 164; D[k + 2] = 86; D[k + 3] = 110 - 60 * tr;
      }
    over.snow.g.putImageData(snow, x0 * SPX, y0 * SPX);
    over.autumn.g.putImageData(autumn, x0 * SPX, y0 * SPX);
    over.bare.g.putImageData(bare, x0 * SPX, y0 * SPX);
    over.dry.g.putImageData(dry, x0 * SPX, y0 * SPX);
    overVer++;
  }
  // after tiles change (trees felled, fields cleared), repaint only the places that changed
  function refreshOver() {
    let x0 = world.W, y0 = world.H, x1 = -1, y1 = -1;
    const n = world.tiles.length;
    for (let i = 0; i < n; i++) {
      if (world.tiles[i] === overTiles[i]) continue;
      overTiles[i] = world.tiles[i];
      const x = i % world.W, y = (i / world.W) | 0;
      // a far-off change starts its own patch, so two corners of the map don't repaint all between them
      if (x1 >= 0 && (x - x1 > 24 || x0 - x > 24 || y - y1 > 24)) {
        paintOver(x0, y0, x1, y1);
        x0 = world.W; y0 = world.H; x1 = -1; y1 = -1;
      }
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    if (x1 >= 0) paintOver(x0, y0, x1, y1);
    overAt = performance.now();
  }
  function seasonAmounts() {
    const se = snap.season, p = snap.seasonP || 0;
    const ramp = (v) => Math.max(0, Math.min(1, v));
    return {
      snow: (se === 3 ? ramp(p / 0.15) : se === 0 ? ramp(1 - p / 0.25) : 0) * (snap.weather === 'harsh' ? 0.92 : 0.8),
      autumn: se === 2 ? ramp(p / 0.3) : se === 3 ? ramp(1 - p / 0.15) : 0,
      bloom: se === 0 ? Math.sin(Math.PI * p) : 0,
      dry: snap.weather === 'drought' ? 1 : 0,
    };
  }
  // the season tints for the GPU's ground pass: kept up to date like drawSeason, drawn there instead of here
  let glSeason = null;
  function seasonForGPU(s) {
    glSeason = null;
    if (snap.season === undefined || detailCovers(s)) return;
    if (!over) buildOverlays();
    else if (overDirty && performance.now() - overAt > 4000) {
      overDirty = false;
      refreshOver();
    }
    const a = seasonAmounts();
    glSeason = [Math.min(1, a.dry), Math.min(1, a.autumn), Math.min(1, a.snow * 1.25), Math.min(1, a.snow)].map((v) => (v > 0.01 ? v : 0));
  }
  function drawSeason(s) {
    if (snap.season === undefined) return;
    if (detailCovers(s)) return; // the close-up squares carry the season themselves
    if (!over) buildOverlays();
    else if (overDirty && performance.now() - overAt > 4000) {
      overDirty = false;
      refreshOver();
      groundBusy = true;
    }
    const a = seasonAmounts();
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    a.bare = Math.min(1, a.snow * 1.25);
    for (const k of ['dry', 'autumn', 'bare', 'snow']) {
      if (a[k] <= 0.01) continue;
      ctx.globalAlpha = Math.min(1, a[k]);
      ctx.globalCompositeOperation = k === 'autumn' || k === 'bare' ? 'color' : 'source-over';
      ctx.drawImage(over[k].c, sx(0), sy(0), world.W * s, world.H * s);
    }
    ctx.restore();
  }
  // the edge of the world: the land fades out into open sea over a few tiles, so no straight line shows
  function drawWorldEdge(s) {
    if (waterHoles) return; // the GPU's sea runs on past the edge of the map
    const L = sx(0), T0 = sy(0), R = sx(world.W), B = sy(world.H), d = Math.min(14 * s, 160);
    if (L < -d && T0 < -d && R > W + d && B > H + d) return;
    ctx.save();
    const sea = 'rgba(28,74,112,1)', clear = 'rgba(28,74,112,0)';
    for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
      [L, 0, L + d, 0, L, T0, d, B - T0], [R, 0, R - d, 0, R - d, T0, d, B - T0],
      [0, T0, 0, T0 + d, L, T0, R - L, d], [0, B, 0, B - d, L, B - d, R - L, d],
    ]) {
      if (rx > W || ry > H || rx + rw < 0 || ry + rh < 0) continue;
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, sea);
      g.addColorStop(1, clear);
      ctx.fillStyle = g;
      ctx.fillRect(rx, ry, rw, rh);
    }
    ctx.restore();
  }
  function drawBloom(s) {
    if (snap.season === undefined) return;
    const a = seasonAmounts();
    if (a.bloom > 0.01 && s >= 7) drawBlossom(s, a.bloom * Math.min(1, (s - 7) / 4));
  }
  // spring flowers, drawn small and sharp where the camera looks: a scatter in the grass, white on the bushes
  const BLOOM_COL = ['#f4efe2', '#f2c6d8', '#f6e27a', '#c9b8f0'];
  function drawBlossom(s, amt) {
    const tx0 = Math.max(0, Math.floor(cam.x - W / 2 / s)), tx1 = Math.min(world.W - 1, Math.ceil(cam.x + W / 2 / s));
    const ty0 = Math.max(0, Math.floor(cam.y - H / 2 / s)), ty1 = Math.min(world.H - 1, Math.ceil(cam.y + H / 2 / s));
    const r = Math.max(0.7, s * 0.045), round = s >= 14;
    // up close each flower is a little round head with a dark heart and a speck of shadow; further out a dot
    const dot = (X, Y, col, heart) => {
      if (!round) {
        ctx.fillStyle = col;
        ctx.fillRect(X - r, Y - r, r * 2, r * 2);
        return;
      }
      ctx.fillStyle = 'rgba(30,40,20,0.3)';
      ctx.beginPath();
      ctx.arc(X + r * 0.5, Y + r * 0.7, r * 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath();
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * 6.283 + X;
        ctx.moveTo(X + Math.cos(a) * r * 0.55 + r * 0.55, Y + Math.sin(a) * r * 0.55);
        ctx.arc(X + Math.cos(a) * r * 0.55, Y + Math.sin(a) * r * 0.55, r * 0.55, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.fillStyle = heart;
      ctx.beginPath();
      ctx.arc(X, Y, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    };
    ctx.save();
    ctx.globalAlpha = amt;
    for (let y = ty0; y <= ty1; y++)
      for (let x = tx0; x <= tx1; x++) {
        const i = y * world.W + x, t = world.tiles[i];
        if (t === T.GRASS) {
          if (h(i, 81) > 0.16) continue;
          const ci = (h(i, 82) * BLOOM_COL.length) | 0, n = 2 + ((h(i, 83) * 4) | 0);
          for (let k = 0; k < n; k++) dot(sx(x + h(i, 84 + k)), sy(y + h(i, 90 + k)), BLOOM_COL[ci], ci === 2 ? '#b07a20' : '#e0b030');
        } else if (t === T.BUSH) {
          const [bx, by] = bushAt(x, y, i);
          for (let k = 0; k < 6; k++) {
            const an = h(i, 96 + k) * 6.283, d = 0.12 + h(i, 102 + k) * 0.16;
            dot(sx(bx + Math.cos(an) * d), sy(by + Math.sin(an) * d), '#fbf7ee', '#e6c650');
          }
        }
      }
    ctx.restore();
  }
  const flakes = Array.from({ length: 220 }, () => ({ x: Math.random(), y: Math.random(), v: 0.04 + Math.random() * 0.08, w: Math.random() * 6 }));

  // ---------- helpers ----------
  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    if (uiCanvas) {
      uiCanvas.width = objCanvas.width = canvas.width;
      uiCanvas.height = objCanvas.height = canvas.height;
      lightCanvas.width = Math.max(1, Math.ceil(W / 4));
      lightCanvas.height = Math.max(1, Math.ceil(H / 4));
      maskCanvas.width = Math.max(1, Math.ceil(W * MK));
      maskCanvas.height = Math.max(1, Math.ceil(H * MK));
    }
  }
  const sx = (x) => W / 2 + (x - cam.x) * cam.s;
  const sy = (y) => H / 2 + (y - cam.y) * cam.s;
  // With the GPU layer on, the sun casts the shadows of buildings and people (from the height mask), so the
  // fixed shadows the 2D drawings bake in, down and to the right, are left out while noBaked is set.
  let noBaked = false;
  const BAKED = new Set(['rgba(0,0,0,0.25)', 'rgba(0,0,0,0.28)', 'rgba(0,0,0,0.3)', 'rgba(0,0,0,0.35)']);
  function circle(x, y, r, c) {
    if (noBaked && BAKED.has(c)) return;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.3, r), 0, Math.PI * 2);
    ctx.fill();
  }

  function personPos(id, a) {
    const c = curPos.get(id);
    const p = prevPos.get(id) || c;
    return { x: p.x + (c.x - p.x) * a, y: p.y + (c.y - p.y) * a };
  }

  // ---------- walking: each person's step cycle and the way they face ----------
  // The step advances with the ground covered, so feet keep pace with the walk at any game speed
  // (capped, so a fast-forwarded crowd shuffles rather than flickers). Someone standing still keeps
  // the way they last faced; those by the evening fire turn to face it.
  const gait = new Map();
  const STEP = 0.42; // tiles a full step cycle (two strides) covers
  const STEPS_MAX = 3.2; // most step cycles a second shown
  function gaitOf(id, x, y, dt, task) {
    let g = gait.get(id);
    if (!g) gait.set(id, (g = { ph: h(id, 21), fx: 0, fy: 1, mv: 0, seen: 0 }));
    g.seen = snapSeq;
    const c = curPos.get(id), p = prevPos.get(id) || c;
    const vx = c.x - p.x, vy = c.y - p.y, d = Math.hypot(vx, vy); // tiles since the last picture
    const moving = d > 0.004 && d < 6;
    // ease in and out of walking, so a stop is not a freeze mid-stride
    g.mv += ((moving ? 1 : 0) - g.mv) * Math.min(1, dt * 8);
    if (moving) {
      const rate = Math.min(STEPS_MAX, d / 0.25 / STEP);
      g.ph = (g.ph + rate * dt) % 1;
      const k = Math.min(1, dt * 10);
      g.fx += (vx / d - g.fx) * k;
      g.fy += (vy / d - g.fy) * k;
    } else {
      if (task === 'hearth' && fires.length) {
        // turn to the nearest fire, if it is close by
        let best = null, bd = 49;
        for (const f of fires) {
          const dd = (f.x - x) * (f.x - x) + (f.y - y) * (f.y - y);
          if (dd < bd) { bd = dd; best = f; }
        }
        if (best && bd > 0.04) {
          const dd = Math.sqrt(bd), k = Math.min(1, dt * 4);
          g.fx += ((best.x - x) / dd - g.fx) * k;
          g.fy += ((best.y - y) / dd - g.fy) * k;
        }
      }
      // let the stride settle back to feet together
      if (g.mv < 0.05) g.ph = g.ph < 0.5 ? g.ph * 0.9 : 1 - (1 - g.ph) * 0.9;
    }
    const n = Math.hypot(g.fx, g.fy) || 1;
    return { ph: g.ph, mv: g.mv, fx: g.fx / n, fy: g.fy / n };
  }
  let fires = [], snapSeq = 0;

  const SKIN = ['#f1c9a5', '#d9a77c', '#b07a52', '#8a5a3a', '#e8b98f'];
  // work clothes by trade: gatherer, hunter, fisher, farmer, herder, forester, builder, toolmaker, healer
  const JOB_CLOTH = [null, '#7c9a4a', '#8a5a3a', '#4a7ab0', '#c9a640', '#e8e2d2', '#3e6a34', '#9a8a78', '#c8702a', '#b48ad8', '#d88a6a', '#a8643a', '#6a6a72', '#e0c070', '#6a4a9a', '#2b2723'];
  const CLOTH = ['#a8553a', '#5a7a9c', '#7c8a4a', '#9a6aa0', '#c49a45', '#4f8a80', '#b0705a'];
  const KID_CLOTH = ['#d9694a', '#5f93c4', '#a2b84e', '#c07cc0', '#e6b84c', '#4fae9c']; // children's, brighter, so they stand out small

  function nearWater(x, y) {
    if (!world || !world.tiles) return null;
    const ix = Math.floor(x), iy = Math.floor(y);
    let best = null, bd = 9;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const tx = ix + dx, ty = iy + dy;
      if (tx < 0 || ty < 0 || tx >= world.W || ty >= world.H || world.tiles[ty * world.W + tx] !== 2) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
    }
    return best;
  }

  const CARRY_COL = { loot: '#e8c048', wood: '#8a5a2b', food: '#d8434e', tools: '#9aa0a8', hides: '#a8784a', clothes: '#d88a6a', pots: '#b0603a', ore: '#6a6a72', stone: '#b8b2a4' };
  // ---- men at war: what each carries, on foot or mounted ----
  // kinds as the simulation sends them, one more than its own codes: 1 axe or club, 2 spear, 3 bow,
  // 4 horseman, 5 man-at-arms, 6 crossbow, 7 knight, 8 horse archer
  const MOUNTED = new Set([4, 7, 8]);
  let battleMap = new Map(), shooters = [];
  // where a man in a battle should face (square to the lines, so the ranks stay even), and how deep in his side's
  // ranks he stands: 0 at the front, more behind it
  function foeDir(pr, x, y) {
    const B = pr[16] ? battleMap.get(pr[16]) : null;
    if (!B) return null;
    const atk = pr[6] === 'raid', k = atk ? -1 : 1;
    const l = Math.hypot(B[5] - B[0], B[6] - B[1]) || 1, dx = (k * (B[5] - B[0])) / l, dy = (k * (B[6] - B[1])) / l;
    return { dx, dy, B, atk, depth: (atk ? B[5] - x : B[0] - x) * dx + (atk ? B[6] - y : B[1] - y) * dy };
  }
  // whose man he is, for the colours he wears: from his battle, or else the war band or siege camp he is with
  // (a man running or marching home keeps his colours till he is back)
  const warSide = new Map();
  function noteSides(sn) {
    const was = new Map(warSide);
    warSide.clear();
    const bands = (sn.raids || []).filter((r) => r[4] != null);
    for (const pr of sn.people) {
      if (pr[6] === 'homeward' && was.has(pr[0])) warSide.set(pr[0], was.get(pr[0]));
      if (pr[6] !== 'raid' && pr[6] !== 'defend') continue;
      if (pr[16]) {
        const B = battleMap.get(pr[16]);
        if (B) warSide.set(pr[0], B[pr[6] === 'raid' ? 7 : 8]);
        continue;
      }
      let c = 0, bd = 1e9;
      if (pr[6] === 'raid') for (const r of bands) {
        const d = Math.hypot(r[4] - pr[1], r[5] - pr[2]);
        if (d < bd) [bd, c] = [d, r[7]];
      } else for (const st of sn.settlements) {
        const d = st.pop ? Math.hypot(st.x - pr[1], st.y - pr[2]) : 1e9;
        if (d < bd) [bd, c] = [d, st.clan];
      }
      if (c) warSide.set(pr[0], c);
    }
    noteStorm(sn);
    for (const k of siegeCamps.keys()) if (!(sn.sieges || []).some((g) => campKey(g) === k)) siegeCamps.delete(k);
    for (const k of closing.keys()) if (!battleMap.has(k)) closing.delete(k);
  }
  const armsFor = (c, pr) => (c ? WarArt.arms(c, clanColor(c)) : WarArt.arms(1, pr[6] === 'raid' ? '#c0302a' : '#3a64a8'));
  // When the lines meet, each side is drawn closing the last steps to the other (the simulation keeps the two
  // lines a spear's length or two apart): how far along that is, battle by battle
  // (v), and how far the winners have spread out after the beaten once a line has broken (run)
  const closing = new Map();
  function stepClosing(dt) {
    for (const [id, B] of battleMap) {
      const c = closing.get(id) || { v: 0, run: 0 }, ease = (v, to) => v + Math.max(-dt * 0.8, Math.min(dt * 0.8, to - v));
      c.v = ease(c.v, B[2] === 1 && B[4] === 2 ? 1 : 0);
      c.run = ease(c.run, B[4] === 3 ? 1 : 0);
      closing.set(id, c);
    }
  }
  // Men storming a wall crowd onto one spot in the simulation; they are drawn in files at the foot of the ladders.
  // slot: where each stands (or null as he goes back to camp), at: how far he is moved from where he is
  const storm = new Map();
  function noteStorm(sn) {
    for (const o of storm.values()) o.slot = null;
    for (const g of sn.sieges || []) {
      if (g[4] == null) continue;
      const [x, y, r, , aa] = g, wr = g[9] || r - 2.5, men = [];
      for (const pr of sn.people) {
        if (pr[6] !== 'raid' || pr[16]) continue;
        const d = Math.hypot(pr[1] - x, pr[2] - y), a = Math.atan2(pr[2] - y, pr[1] - x) - aa;
        if (d < wr + 1.7 && d > wr - 0.5 && Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.5) men.push(pr[0]);
      }
      // places in files along the wall, dry ones only
      const per = Math.max(6, Math.min(12, Math.ceil(men.length / 3))), places = [];
      for (let row = 0; row < 9 && places.length < men.length; row++) for (let q = 0; q < per; q++) {
        const d = wr + 0.75 + row * 0.62, a = aa + ((q % 2 ? 1 : -1) * Math.ceil(q / 2) * 0.62) / d, px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
        if (world && tileAt(Math.floor(px), Math.floor(py)) !== T.WATER) places.push([px, py, a]);
      }
      men.sort((a, b) => a - b).forEach((id, k) => {
        if (!places[k]) return;
        const [px, py, a] = places[k], o = storm.get(id) || { dx: 0, dy: 0 };
        o.slot = [px, py];
        o.face = [-Math.cos(a), -Math.sin(a)];
        storm.set(id, o);
      });
    }
  }
  function stepStorm(dt) {
    for (const [id, o] of storm) {
      const c = curPos.get(id), k = Math.min(1, dt * 2.5);
      const tx = c && o.slot ? o.slot[0] - c.x : 0, ty = c && o.slot ? o.slot[1] - c.y : 0;
      o.dx += (tx - o.dx) * k;
      o.dy += (ty - o.dy) * k;
      if (!c || (!o.slot && Math.hypot(o.dx, o.dy) < 0.02)) storm.delete(id);
    }
  }
  function inLine(pr, p, t) {
    const m = storm.get(pr[0]);
    if (m) return { x: p.x + m.dx, y: p.y + m.dy };
    const f = pr[16] ? foeDir(pr, p.x, p.y) : null, c = f ? closing.get(pr[16]) : null, v = c ? c.v : 0;
    if (c && c.run) return { x: p.x + (h(pr[0], 61) - 0.5) * 4.6 * c.run, y: p.y + (h(pr[0], 62) - 0.5) * 4.6 * c.run };
    if (!v || Math.abs(f.depth) > 4) return p;
    // the front surges and gives, a man at a time
    const d = v * (0.62 + (f.depth < 0.4 ? Math.sin(t * 2.1 + pr[0] * 1.7) * 0.1 : 0));
    return { x: p.x + f.dx * d, y: p.y + f.dy * d };
  }
  // a horse under its rider, or tethered (no saddle); a knight's wears a cloth of his colours
  function drawMount(px, py, r, dx, dy, t, id, moving, coat, trim) {
    const look = { coat: Math.floor(h(id, 31) * 5), saddle: !coat, cloth: coat || '', trim: coat ? trim || '#f0e6cc' : '' };
    drawAnimal('horse', look, px, py + r * 0.4, r * 3.3, Math.atan2(dy, dx), { moving, clock: t + id * 0.13 });
  }
  // what he carries, the way he faces (fx, fy): the weapon in his right hand, his people's shield on the left arm,
  // a helm on his head at (hx, hy). In the front rank spears are levelled and thrust; behind it they are held up
  function drawArms(pr, bx, by, r, t, x, y, fx, fy, A, hx, hy) {
    const id = pr[0], k = pr[15] || 2, f = foeDir(pr, x, y), fine = r * dpr >= 6;
    const stage = f ? f.B[4] : -1, fight = f && f.B[2] === 1;
    const front = f && stage < 3 && f.depth < 0.45, press = fight && stage === 2 && front;
    const thrust = press ? Math.max(0, Math.sin(t * 7 + id * 1.7)) : 0;
    const rx = fy, ry = -fx; // to his right
    const px = bx + rx * r * 0.72 + fx * r * 0.3, py = by + ry * r * 0.72 + fy * r * 0.3; // his right hand
    ctx.lineCap = 'round';
    if (k === 3 || k === 6 || k === 8) {
      const loosing = fight && (stage === 1 || (stage === 2 && !press));
      const pull = loosing ? Math.max(0, Math.sin(t * 2.4 + id)) : 0;
      WarArt.bow(ctx, bx + fx * r * 0.85, by + fy * r * 0.85, fx, fy, r, pull, k === 6);
      if (loosing) shooters.push({ x, y, id, B: f.B, atk: f.atk, k });
    } else if (k === 2 || k === 4 || k === 7) {
      const long = k === 7 ? 3.1 : 2.5, reach = (front || k !== 2 ? long : 1.35) + thrust * 0.55, a = ((id % 7) - 3) * (front ? 0.035 : 0.06);
      const dx = fx * Math.cos(a) - fy * Math.sin(a), dy = fx * Math.sin(a) + fy * Math.cos(a), back = front ? 0.9 - thrust * 0.5 : 0.7;
      WarArt.spear(ctx, px - dx * r * back, py - dy * r * back, px + dx * r * reach, py + dy * r * reach, r);
    } else {
      const a = Math.atan2(fy, fx) + (press ? 0.9 - 1.7 * thrust : -0.45);
      if (k === 5) WarArt.sword(ctx, px, py, a, r);
      else WarArt.axe(ctx, px, py, a, r);
    }
    if (k !== 3 && k !== 6 && k !== 8) {
      const sr = r * (k === 5 || k === 7 ? 0.6 : k === 1 ? 0.42 : 0.52);
      WarArt.shield(ctx, bx - rx * r * 0.62 + fx * r * 0.55, by - ry * r * 0.62 + fy * r * 0.55, sr, A, fine);
    }
    if (k === 5 || k === 7 || (k !== 1 && id % 3)) WarArt.helm(ctx, hx, hy, fx, fy, r, k === 5 || k === 7 || k === 4 || k === 6);
    ctx.lineCap = 'butt';
  }
  // the dead of a battle, lying where they fell, until they are carried off and buried a day later
  function drawFallen(s, close) {
    for (const [x, y, side, kind, age, v] of snap.fallen || []) {
      const px = sx(x), py = sy(y);
      if (px < -30 || py < -30 || px > W + 30 || py > H + 30) continue;
      const al = Math.max(0, 1 - age * 0.9);
      if (!close) {
        if (s >= 3) circle(px, py, Math.max(0.8, s * 0.12), `rgba(60,20,16,${0.7 * al})`);
        continue;
      }
      const r = 0.36 * s, a = v * 0.8 + (side ? 0.3 : -0.3);
      ctx.save();
      ctx.globalAlpha = al;
      ctx.translate(px, py);
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(110,20,14,0.45)';
      ctx.beginPath(); ctx.ellipse(r * 0.3, r * 0.3, r * 1.5, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
      if (kind === 3 || kind === 6) {
        // a horse down beside him
        drawAnimal('horse', { coat: v, frame: 'dead' }, r * 0.6, -r * 1.2, r * 3.4, 0.2, { flat: true });
      }
      ctx.fillStyle = CLOTH[v % CLOTH.length];
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.15, r * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      circle(-r * 1.1, 0, r * 0.42, SKIN[v % SKIN.length]);
      ctx.strokeStyle = '#6e5236';
      ctx.lineWidth = Math.max(1, r * 0.14);
      ctx.beginPath(); ctx.moveTo(-r * 0.4, r * 0.7); ctx.lineTo(r * 1.6, -r * 0.2); ctx.stroke(); // his dropped weapon
      ctx.restore();
    }
  }
  // ---------- people, painted once and stamped ----------
  // Up close, a person's body (clothes, shoulders, belt, apron, cape) and head (face, hair, scarf, hat, circlet)
  // look the same frame after frame; only their step, arms and tool move. So each look is painted once, already
  // turned to one of 16 ways of facing, into a shared atlas of pictures, at a sharpness a step above the zoom,
  // and stamped down square to the screen (no turning per frame: the cheapest stamp there is, and stamps from one
  // atlas batch together). Everyone who looks the same shares the pictures. Far out, people stay a few circles.
  const PAGE = 512, PAGES_MAX = 20; // atlas pages of pictures, the oldest page reused past the budget
  const PPL_PAINTS = 60; // most pictures painted in one frame; past that, the nearest way of facing stands in
  const PIC_MIN = 4.5; // device pixels a person's radius from which they are drawn from pictures
  const ND = 16; // ways of facing
  const DIRC = [], DIRS = [];
  for (let i = 0; i < ND; i++) { DIRC.push(Math.cos((i / ND) * Math.PI * 2)); DIRS.push(Math.sin((i / ND) * Math.PI * 2)); }
  const pages = [], lookSets = new Map(), pplLook = new Map(); // person id -> { sig, set }
  const pageAt = new Map(); // sharpness -> the page its new pictures go to
  let pplFrame = 0, pplPaints = 0, pK = 1;
  const HAIR = ['#3b2618', '#1e1611', '#3b2618', '#1e1611', '#6a3a1e', '#8a6438'];
  const SCARF = ['#d8c8a0', '#a8443a', '#4e6a96', '#e6dccb', '#7a8a4a'];
  const WOOL = ['#9a7a5a', '#7e7c72', '#a08a62', '#8a5a48', '#6e7a64', '#b4a488'];
  function newPage() {
    let p;
    if (pages.length < PAGES_MAX) {
      const c = document.createElement('canvas');
      c.width = c.height = PAGE;
      p = { c, g: c.getContext('2d'), x: 0, y: 0, row: 0, gen: 0, used: 0 };
      pages.push(p);
    } else {
      // reuse the page drawn from longest ago; the pictures on it are painted again when wanted
      p = pages.reduce((a, b) => (b.used < a.used ? b : a));
      p.g.setTransform(1, 0, 0, 1, 0, 0);
      p.g.clearRect(0, 0, PAGE, PAGE);
      p.gen++;
      p.x = p.y = p.row = 0;
    }
    p.used = pplFrame;
    return p;
  }
  // paint one picture: box [x0, y0, x1, y1] about its anchor, in units of the person's radius. It is painted into a
  // canvas of its own and moved into the atlas once everyone is drawn; it is first drawn from the next frame on
  // (drawing from a picture painted in the same frame, or from a page changed in it, stalls the frame).
  const fresh = [], loose = [];
  function atlasPaint(box, rq, paint) {
    const w = Math.ceil((box[2] - box[0]) * rq) + 2, hh = Math.ceil((box[3] - box[1]) * rq) + 2;
    let c = loose.pop();
    if (!c) c = document.createElement('canvas');
    if (c.width < w || c.height < hh) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, hh); }
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, hh);
    g.setTransform(rq, 0, 0, rq, 1 - box[0] * rq, 1 - box[1] * rq);
    g.lineCap = g.lineJoin = 'round';
    paint(g, rq);
    pplPaints++;
    const e = { p: { c, gen: 0, used: 0 }, gen: 0, rq, sx: 0, sy: 0, w, h: hh, dx: box[0] - 1 / rq, dy: box[1] - 1 / rq, dw: w / rq, dh: hh / rq };
    fresh.push(e);
    return e;
  }
  // this frame's new pictures, into the atlas, after everyone is drawn
  function settleFresh() {
    for (const e of fresh) {
      const w = e.w, hh = e.h, c = e.p.c;
      // pictures of one sharpness share pages, so a frame draws from few of them
      let p = pageAt.get(e.rq);
      if (p && p.x + w > PAGE) { p.x = 0; p.y += p.row; p.row = 0; }
      if (!p || p.y + hh > PAGE) {
        p = newPage();
        for (const [k, v] of pageAt) if (v === p) pageAt.delete(k);
        pageAt.set(e.rq, p);
      }
      p.g.drawImage(c, 0, 0, w, hh, p.x, p.y, w, hh);
      e.p = p;
      e.gen = p.gen;
      e.sx = p.x;
      e.sy = p.y;
      p.x += w;
      p.row = Math.max(p.row, hh);
      if (loose.length < 64) loose.push(c);
    }
    fresh.length = 0;
  }
  const picOk = (e) => e && e.p.g && e.gen === e.p.gen; // in the atlas, and its page not reused since
  // the picture for way i of n. One not painted yet is painted (within the frame's budget) for the next frame, and
  // meanwhile the nearest way already painted stands in; with none, null
  function picAt(arr, i, n, make) {
    const e = arr[i];
    if (picOk(e)) return e;
    if (make && !(e && !e.p.g) && pplPaints < PPL_PAINTS) arr[i] = make(i);
    for (let k = 1; k <= n / 2; k++) {
      const a = arr[(i + k) % n], b = arr[(i - k + n) % n];
      if (picOk(a)) return a;
      if (picOk(b)) return b;
    }
    return null;
  }
  function drawPic(e, x, y, r) {
    e.p.used = pplFrame;
    ctx.drawImage(e.p.c, e.sx, e.sy, e.w, e.h, x + e.dx * r, y + e.dy * r, e.dw * r, e.dh * r);
  }
  // once a frame, before people are drawn
  function trimPplPics() {
    pplFrame++;
    pplPaints = 0;
    pK = ctx.getTransform().a;
    if (pplFrame % 30 === 0) {
      // let go of pages not drawn from for a while (the pictures of another zoom), so memory follows the view
      for (let k = pages.length - 1; k >= 0; k--) {
        const p = pages[k];
        if (p.used > pplFrame - 150) continue;
        p.gen++;
        p.c.width = p.c.height = 0;
        pages.splice(k, 1);
        for (const [q, v] of pageAt) if (v === p) pageAt.delete(q);
      }
    }
    if (lookSets.size > 3000 || pplLook.size > 6000) {
      lookSets.clear();
      pplLook.clear();
    }
  }
  const TASK_TOOL = { pilgrim: 'staff', chop: 'axe', till: 'hoe', farm: 'hoe', hunt: 'spear', mine: 'pick', build: 'hammer', mend: 'hammer', craft: 'hammer', smelt: 'hammer', forage: 'basket', heal: 'basket', nurse: 'basket', herd: 'crook', pray: 'staff', fish: 'rod' };
  const JOB_TOOL = [null, 'basket', 'spear', 'rod', 'hoe', 'crook', 'axe', 'hammer', 'hammer', null, null, null, 'pick', null, 'staff', null];
  const SWING = { chop: 1, till: 1, farm: 1, build: 1, mend: 1, craft: 1, smelt: 1, mine: 1 };
  // all that shows of one person: their build, clothes and gear (person-art.js paints it)
  // What each person's people know how to make (0 tied pelts to 5 full dyes; the snapshot's dress digits). New ways
  // spread slowly: a quarter of folk, and half the old, still dress the way of the age before
  let dressSnap = null;
  const dressAt = new Map();
  function dressOf(pr) {
    if (dressSnap !== snap) {
      dressSnap = snap;
      dressAt.clear();
      if (snap.dress) snap.people.forEach((q, i) => dressAt.set(q[0], +snap.dress[i]));
    }
    const d = dressAt.has(pr[0]) ? dressAt.get(pr[0]) : 5;
    return d > 1 && !pr[12] && h(pr[0], 33) < (pr[4] > 55 ? 0.5 : 0.25) ? d - 1 : d;
  }
  function lookOf(pr, cloth, skin, war) {
    const [id, , , sex, age, , task, , , , job, , rank, starving] = pr;
    const band = age < 3 ? 0 : age < 12 ? 1 : age > 55 ? 3 : 2, cold = snowNow > 0.35 && band > 0 ? 1 : 0;
    const style = Math.floor(h(id, 23) * 3);
    return {
      era: dressOf(pr), v: id % 3,
      cloth, skin, sex, band, job: job || 0, rank: rank || 0, starving: starving ? 1 : 0, war: war ? 1 : 0, pilgrim: task === 'pilgrim' ? 1 : 0,
      cold, hood: cold && band >= 2 && h(id, 29) > 0.5 ? 1 : 0, style,
      hair: band === 3 ? (h(id, 13) > 0.5 ? '#e6e4de' : '#bdb9b0') : HAIR[Math.floor(h(id, 13) * HAIR.length)],
      beard: sex === 'm' && (band === 3 ? h(id, 30) < 0.8 : age >= 19 && h(id, 30) < 0.55),
      scarf: sex === 'f' && band >= 2 && h(id, 24) > 0.55 ? SCARF[Math.floor(h(id, 25) * SCARF.length)] : null,
      scarfC: SCARF[1 + Math.floor(h(id, 25) * 2)],
      apron: sex === 'f' && band === 2 && h(id, 31) < 0.45,
      wool: WOOL[Math.floor(h(id, 26) * WOOL.length)],
    };
  }
  // the pictures for one person's look, found again only when it changes
  function personLook(pr, r, cloth, skin, war) {
    const [id, , , sex, age, , task, , , , job, , rank, starving] = pr;
    const qi = Math.min(24, Math.ceil(Math.log(Math.max(1, r * pK)) / Math.log(HOME_STEP)));
    const band = age < 3 ? 0 : age < 12 ? 1 : age > 55 ? 3 : 2, cold = snowNow > 0.35 && band > 0 ? 1 : 0, grown = age >= 19 ? 1 : 0, era = dressOf(pr);
    const sig = ((((((((qi * 16 + (job || 0)) * 3 + (rank || 0)) * 2 + (starving ? 1 : 0)) * 4 + band) * 2 + cold) * 2 + grown) * 2) + (war ? 1 : 0)) * 2 + (task === 'pilgrim' ? 1 : 0);
    let e = pplLook.get(id);
    if (e && e.sig === sig && e.era === era && e.cloth === cloth && e.skin === skin) return e;
    const L = lookOf(pr, cloth, skin, war);
    const q = '|' + qi, rq = Math.pow(HOME_STEP, qi);
    const part = (k) => {
      let e = lookSets.get(k);
      if (!e) lookSets.set(k, (e = { L, qi, rq, pics: [], pics2: [] }));
      return e;
    };
    // a trade's things are not worn by children, the great or men at war, so those share pictures whatever their trade
    const gear = PersonArt.gearOf(L), wears = [band < 2 ? 0 : L.job, L.rank, L.war, L.pilgrim, band, sex, era].join();
    const set = {
      qi, rq, L,
      body: part(['b', cloth, wears, band < 2 || L.war || L.rank ? '' : L.v, era === 0 ? skin : '', L.starving, cold, cold || band === 3 ? L.wool : '', cold && band < 2 ? L.scarfC : '', L.apron].join('|') + q),
      head: part(['h', skin, L.hair, L.style, L.beard, gear.head ? '' : L.scarf, wears, L.hood, L.hood ? (era <= 1 ? cloth : L.wool) : ''].join('|') + q),
      arm: part(['a', cloth, skin, wears, cold, cold ? L.wool : ''].join('|') + q),
    };
    // the look they had (at the last zoom step, say) stands in while the new one's pictures are painted
    if (e) { e.prev = e.set; e.sig = sig; e.era = era; e.cloth = cloth; e.skin = skin; e.set = set; } else pplLook.set(id, (e = { sig, era, cloth, skin, set, prev: null }));
    return e;
  }
  // body, head and arms, each turned to way i of 16 (side -1, the right arm, is the left one mirrored), with the light
  // of the top left of the screen worked out for that way of facing
  function turnedPic(P, pics, i, side, box, paint) {
    return picAt(pics, i, ND, paint && ((i) => atlasPaint([-box, -box, box, box], P.rq, (g, rq) => {
      const ca = DIRC[i], sa = DIRS[i];
      g.transform(ca, sa, -sa * side, ca * side, 0, 0);
      PersonArt[paint](g, rq, P.L, [-0.62 * ca - 0.78 * sa, (0.62 * sa - 0.78 * ca) * side]);
    })));
  }
  const bodyPic = (set, i, own) => turnedPic(set.body, set.body.pics, i, 1, PersonArt.bodyBox(set.body.L), own && 'body');
  const headPic = (set, i, own) => turnedPic(set.head, set.head.pics, i, 1, 1.05, own && 'head');
  const armPic = (set, i, side, own) => turnedPic(set.arm, side > 0 ? set.arm.pics : set.arm.pics2, i, side, 0.45, own && 'arm');
  const dirOf = (x, y, n) => (Math.round((Math.atan2(y, x) / (Math.PI * 2)) * n) + n) % n;
  const BOND_COL = { mate: '#f08aa8', sweet: '#f08aa8', lost: '#b79ad6', friend: '#9ccf7a', foe: '#e8705a' };
  function heartAt(x, y, r, col) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(x, y + r);
    ctx.bezierCurveTo(x - r * 1.6, y - r * 0.1, x - r * 0.7, y - r * 1.1, x, y - r * 0.35);
    ctx.bezierCurveTo(x + r * 0.7, y - r * 1.1, x + r * 1.6, y - r * 0.1, x, y + r);
    ctx.fill();
  }
  function drawPerson(pr, x, y, s, t, gt, hand) {
    const [id, , , sex, age, carry, task, asleep, name, boat1, job, sick, rank, starving, fled] = pr;
    const boat0 = hand && hand.on && hand.ox ? 3 : boat1;
    const war = task === 'raid' || task === 'defend', foe = war ? foeDir(pr, x, y) : null, up = war ? storm.get(id) : null, boat = up && up.slot ? 0 : boat0;
    // men in the ranks stand close: drawn a little smaller there, so each can be told from the next
    const size = age < 3 ? 0.19 : age < 12 ? 0.22 + age * 0.006 : foe || (up && up.slot) ? 0.31 : age < 17 ? 0.29 + (age - 12) * 0.012 : age > 55 ? 0.335 : sex === 'f' ? 0.345 : 0.37;
    const r = size * s;
    // off the view: nothing to draw (a margin for boats, oxen, tools and names)
    const cx0 = sx(x), cy0 = sy(y), mg = Math.max(40, r * 5);
    if (cx0 < -mg || cy0 < -mg || cx0 > W + mg || cy0 > H + mg) return;
    if (task === 'voyage') return; // aboard: drawn with the ship (see drawColonies)
    if (boat === 1 || boat === 2) {
      // out on the water: a fisher lies off the shore in a boat, and anyone afloat has a hull under them
      const b = drawFisherBoat(pr, x, y, s, t, gt);
      if (b) {
        x = b.x;
        y = b.y;
      }
    } else if (boat === 3 && !asleep) {
      // a yoke of oxen drawing the plough ahead of its driver, the way the furrow runs
      const ang = hand && hand.ang !== null ? hand.ang : 0, ca = Math.cos(ang), sa = Math.sin(ang), at = (u, v) => [sx(x) + (u * ca - v * sa) * s, sy(y) + (u * sa + v * ca) * s];
      ctx.lineCap = 'round';
      const pole = (c, w, u1, v1, u2, v2) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(...at(u1, v1)); ctx.lineTo(...at(u2, v2)); ctx.stroke(); };
      const stem = Math.max(1, s * 0.055);
      if (!hand) pole('rgba(52,34,20,0.5)', s * 0.12, -0.5, 0.04, 0.45, 0.04); // the fresh furrow
      for (const sd of [-1, 1]) drawAnimal('cow', { coat: id % 5, male: true }, ...at(1.02, sd * 0.2), s * 0.9, ang, { moving: true, clock: t * 0.7 + (sd > 0 ? 0.3 : 0) + id });
      pole('#5a4228', stem, 0.4, 0, 1.37, 0); // the beam between them
      pole('#7a5c38', stem * 1.3, 1.37, -0.34, 1.37, 0.34); // the yoke across their necks
      pole('#5a4228', stem * 1.3, 0.18, -0.1, 0.46, 0); // the stilts he steers by
      pole('#5a4228', stem * 1.3, 0.18, 0.1, 0.46, 0);
      ctx.lineCap = 'butt';
    }
    const skin = sick ? '#b8c08a' : SKIN[Math.floor(h(id, 11) * SKIN.length)]; // the sick look sallow
    // at war a man wears his people's colour, no two dyed quite alike, and mail dulls it
    const A = war || (task === 'homeward' && warSide.has(id)) ? armsFor(foe ? foe.B[foe.atk ? 7 : 8] : warSide.get(id), pr) : null;
    const era = dressOf(pr), dyed = A ? WarArt.mix(WarArt.shade(A.main, [0, -0.16, 0.12][id % 3]), '#8b9096', pr[15] === 5 || pr[15] === 7 ? 0.45 : 0.08) : rank ? PersonArt.rankCloth(id, rank) : age < 12 ? KID_CLOTH[Math.floor(h(id, 12) * KID_CLOTH.length)] : job ? JOB_CLOTH[job] : CLOTH[Math.floor(h(id, 12) * CLOTH.length)];
    const cloth = A ? (era <= 1 ? WarArt.mix(dyed, '#8a6440', 0.45) : dyed) : PersonArt.clothOf(dyed, era, id, rank);
    const px = sx(x), py = sy(y);
    if (asleep === 2 && selected !== id) return; // asleep indoors: the roof hides them
    if (asleep === 3) {
      // sick in bed: a straw pallet by the door, a blanket drawn up, and a bowl of water beside it
      const breath = Math.sin(t * 2.2 + id) * r * 0.05;
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(px - r * 1.45, py - r * 0.55, r * 3.1, r * 1.45);
      ctx.fillStyle = '#c8ac66';
      ctx.fillRect(px - r * 1.6, py - r * 0.75, r * 3.1, r * 1.45);
      ctx.fillStyle = '#e6dcc2';
      ctx.fillRect(px - r * 1.5, py - r * 0.5, r * 0.8, r * 0.95);
      circle(px - r * 0.95, py, r * 0.45, skin);
      ctx.fillStyle = age > 55 ? '#d8d8d8' : h(id, 13) > 0.5 ? '#3b2618' : '#1e1611';
      ctx.beginPath();
      ctx.arc(px - r * 1.05, py, r * 0.43, Math.PI * 0.6, Math.PI * 1.4);
      ctx.fill();
      ctx.fillStyle = cloth;
      ctx.beginPath();
      ctx.ellipse(px + r * 0.4, py, r * 1.05, r * 0.6 + breath, 0, 0, Math.PI * 2);
      ctx.fill();
      circle(px - r * 1.1, py + r * 1.15, r * 0.28, '#7a4a2e');
      circle(px - r * 1.1, py + r * 1.12, r * 0.18, '#9fc4d8');
      return;
    }
    if (asleep) {
      ctx.fillStyle = cloth;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 1.2, r * 0.6, 0.3, 0, Math.PI * 2);
      ctx.fill();
      circle(px - r * 0.9, py - r * 0.3, r * 0.45, skin);
      if (s > 18 && Math.sin(t * 1.5 + id) > 0.6) {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = `${Math.round(r)}px Segoe UI`;
        ctx.fillText('z', px + r, py - r - Math.sin(t + id) * 2);
      }
      return;
    }
    // walking: a bob at each footfall and a sway from foot to foot; at work, the old steady bob
    const mv = gt ? gt.mv : 0, sw = gt ? Math.sin(gt.ph * Math.PI * 2) : 0;
    let fx = gt ? gt.fx : 0, fy = gt ? gt.fy : 1;
    if (foe && foe.B[2] === 1 && foe.B[4] < 3) [fx, fy] = [foe.dx, foe.dy]; // in the line he faces the enemy
    else if (up && up.slot && mv < 0.3) [fx, fy] = up.face; // or the wall he is to climb
    const lx = -fy, ly = fx; // facing, and to the left of it
    const work = task && task !== 'socialize' && task !== 'hearth' && task !== 'court' ? Math.sin(t * 10 + id) * r * 0.08 : 0;
    const bob = mv > 0.05 ? -Math.abs(Math.cos(gt.ph * Math.PI * 2)) * r * 0.09 * mv : work * (1 - mv);
    const swayX = lx * sw * r * 0.07 * mv;
    if (war && MOUNTED.has(pr[15])) {
      // a rider: his horse under him, a knight's in a cloth of his people's colours
      drawMount(px, py, r, fx, fy, t, id, mv > 0.05 || (foe && foe.B[4] >= 2), pr[15] === 7 ? A.main : null, pr[15] === 7 ? A.second : null);
    }
    if (glOn) maskStamp((m) => { m.beginPath(); m.arc(px, py, r * 0.9, 0, Math.PI * 2); m.fill(); }, age < 12 ? 0.3 : 0.45);
    else circle(px + r * 0.15, py + r * 0.2, r, 'rgba(0,0,0,0.25)');
    const limbs = gt && r >= 2.6 && boat !== 1 && boat !== 2;
    const band = age < 3 ? 0 : age < 12 ? 1 : age > 55 ? 3 : 2;
    // close enough to be drawn from pictures: theirs, or while those are painted, their last ones; else circles
    let set = null, bodyE = null, headE = null, di = 0, own = true;
    if (r * pK >= PIC_MIN) {
      const look = personLook(pr, r, cloth, skin, !!A);
      di = dirOf(fx, fy, ND);
      set = look.set;
      bodyE = bodyPic(set, di, true);
      headE = headPic(set, di, true);
      if ((!bodyE || !headE) && look.prev) {
        set = look.prev;
        own = false;
        bodyE = bodyPic(set, di, false);
        headE = headPic(set, di, false);
      }
    }
    const pics = !!(bodyE && headE);
    if (limbs) {
      // feet, one ahead and one behind as they walk, together when they stand
      const st = r * (pics && band === 3 ? 0.75 : 0.95) * mv, fr = Math.max(0.9, r * 0.3), shoe = era === 0 && snowNow < 0.35 ? skin : age < 12 ? '#7a5a40' : h(id, 22) > 0.5 ? '#4a3626' : '#5e4630';
      ctx.fillStyle = shoe;
      ctx.beginPath();
      for (const side of [1, -1]) {
        const f = side * sw * st, ox = lx * side * r * 0.36, oy = ly * side * r * 0.36, ex = px + ox + fx * f, ey = py + oy + fy * f + r * 0.45;
        ctx.moveTo(ex + fr * 1.3 * fx, ey + fr * 1.3 * fy);
        ctx.ellipse(ex, ey, fr * 1.3, fr, Math.atan2(fy, fx), 0, Math.PI * 2);
      }
      ctx.fill();
    }
    const bx = px + swayX + (limbs ? fx * r * 0.04 : 0);
    if (fled) {
      // lately fled here: a bundle of all they could carry, slung on the back
      circle(bx - r * 0.55, py - r * 0.55 + bob, r * 0.62, '#7a5e3e');
      circle(bx - r * 0.65, py - r * 0.68 + bob, r * 0.3, '#9a7c56');
    }
    if (pics) {
      // up close: body and head from their pictures, turned the way they face, and a tool in hand by the work
      const tk = limbs && !carry && !(boat === 3 && hand) && task !== 'raid' && task !== 'defend' && task !== 'scout' ? (hand && hand.on && hand.to === 0 && 'sickle') || TASK_TOOL[task] || (task === 'socialize' || task === 'hearth' || task === 'court' || !task ? null : JOB_TOOL[job || 0]) || (band === 3 ? 'stick' : null) : null;
      const swinging = tk && SWING[task] && mv < 0.5;
      if (limbs && r * pK >= 7) { // farther out the arms would be a pixel or two
        // arms swing against the legs; the right hand holds the tool still, or works it
        const out = PersonArt.armOut(sex, band);
        for (const side of [1, -1]) {
          const f = tk && side === -1 ? r * (swinging ? 0.25 + 0.2 * Math.sin(t * 6 + id) : 0.3) : -side * sw * r * 0.42 * mv;
          const ax = bx + lx * side * r * out + fx * f, ay = py + ly * side * r * out + fy * f + bob + r * 0.12, ae = armPic(set, di, side, own);
          if (ae) drawPic(ae, ax, ay, r);
          else {
            circle(ax, ay, r * 0.3, cloth);
            circle(ax + lx * side * r * 0.1, ay + ly * side * r * 0.1 + r * 0.1, Math.max(0.7, r * 0.2), skin);
          }
        }
      }
      drawPic(bodyE, bx, py + bob, r);
      if (tk) {
        // long tools carried pointing ahead, worked ones raised and brought down
        const reach = PersonArt.armOut(sex, band) + 0.08, long = tk === 'spear' || tk === 'staff' || tk === 'crook' || tk === 'rod' || tk === 'stick';
        const a0 = swinging ? -0.2 - 1.1 * Math.max(0, Math.sin(t * 6 + id)) : tk === 'basket' ? 0 : long ? -0.25 : -0.5;
        const ca = Math.cos(a0), sa = Math.sin(a0);
        // drawn as it is (a few strokes): it turns smoothly, and pictures of it at every angle would take room
        const tx = fx * ca + lx * sa, ty = fy * ca + ly * sa, k = pK * r * (long ? 0.66 : 0.85); // seen from above, a tool held upright looks short
        ctx.setTransform(k * tx, k * ty, -k * ty, k * tx, pK * (bx - lx * r * reach + fx * r * 0.32), pK * (py - ly * r * reach + fy * r * 0.32 + bob + r * 0.12));
        ctx.lineCap = 'round';
        PersonArt.tool(ctx, k, tk);
        ctx.lineCap = 'butt';
        ctx.setTransform(pK, 0, 0, pK, 0, 0);
      }
      if (carry) {
        // what they carry, held or slung the way it would be
        const k = pK * r;
        ctx.setTransform(k * fx, k * fy, k * lx, k * ly, pK * bx, pK * (py + bob));
        ctx.lineCap = 'round';
        PersonArt.load(ctx, k, PersonArt.loadOf(carry, job, task));
        ctx.lineCap = 'butt';
        ctx.setTransform(pK, 0, 0, pK, 0, 0);
      }
      // the head leans the way they face, and sits a little up the screen; elders stoop
      const lean = limbs ? (band === 3 ? 0.22 : 0.12) : 0;
      drawPic(headE, bx + fx * r * lean, py + fy * r * lean * 0.85 - r * (band === 3 ? 0.09 : 0.15) + bob, r);
      if (starving && s > 16 && Math.sin(t * 1.7 + id) > 0.2) drawWoeMark('hunger', bx, py - r * 2.2, Math.max(4, r * 0.55), t);
      if (rank === 2) drawCrown(bx, py - r * 1.6 + bob, Math.max(4, r * 0.55)); // the ruler is easy to pick out in a crowd
    } else {
      if (limbs) {
        // arms swing against the legs; hands show at the sides
        const hr = Math.max(0.7, r * 0.2);
        for (const side of [1, -1]) {
          const f = -side * sw * r * 0.42 * mv, ox = lx * side * r * 0.92, oy = ly * side * r * 0.92;
          circle(bx + ox + fx * f, py + oy + fy * f + bob + r * 0.1, r * 0.3, cloth); // sleeve
          circle(bx + ox * 1.08 + fx * f * 1.25, py + oy * 1.08 + fy * f * 1.25 + bob + r * 0.22, hr, skin);
        }
      }
      PersonArt.far(ctx, bx, py + bob, r, fx, fy, lookOf(pr, cloth, skin, !!A));
      if (starving) {
        // starving: a thin dark rim, and now and then the empty bowl over their head
        ctx.strokeStyle = 'rgba(40,30,20,0.8)';
        ctx.lineWidth = Math.max(1, r * 0.14);
        ctx.beginPath();
        ctx.arc(bx, py + bob, r * 1.05, 0, Math.PI * 2);
        ctx.stroke();
        if (s > 16 && Math.sin(t * 1.7 + id) > 0.2) drawWoeMark('hunger', bx, py - r * 2.2, Math.max(4, r * 0.55), t);
      }
      if (rank === 2) drawCrown(bx, py - r * 1.6 + bob, Math.max(4, r * 0.55)); // the ruler is easy to pick out in a crowd
    }
    if (task === 'scout') {
      // a scout: a long spear to lean on, and a rolled hide and a food bag on the back
      ctx.strokeStyle = '#6e5236';
      ctx.lineWidth = Math.max(1, r * 0.13);
      ctx.beginPath();
      ctx.moveTo(bx + r * 0.95, py + r * 1.1 + bob);
      ctx.lineTo(bx + r * 1.15, py - r * 1.9 + bob);
      ctx.stroke();
      ctx.fillStyle = '#c9ccc8';
      ctx.beginPath();
      ctx.moveTo(bx + r * 1.0, py - r * 1.8 + bob);
      ctx.lineTo(bx + r * 1.19, py - r * 2.35 + bob);
      ctx.lineTo(bx + r * 1.31, py - r * 1.78 + bob);
      ctx.fill();
      ctx.fillStyle = '#8a6440';
      ctx.fillRect(bx - r * 0.95, py - r * 0.5 + bob, r * 0.5, r * 0.85);
      ctx.fillStyle = '#d2b48a';
      ctx.fillRect(bx - r * 1.05, py - r * 0.72 + bob, r * 0.8, r * 0.3);
    }
    if (task === 'pilgrim' && !pics) {
      // a pilgrim: a tall staff with a gourd for water, and a broad hat
      ctx.strokeStyle = '#6e5236';
      ctx.lineWidth = Math.max(1, r * 0.16);
      ctx.beginPath();
      ctx.moveTo(bx + r * 1.05, py + r * 1.1 + bob);
      ctx.lineTo(bx + r * 1.05, py - r * 1.7 + bob);
      ctx.stroke();
      circle(bx + r * 1.05, py - r * 1.05 + bob, Math.max(1, r * 0.22), '#c8a060');
      ctx.fillStyle = '#7a5a3a';
      ctx.beginPath();
      ctx.ellipse(bx, py - r * 0.55 + bob, r * 0.85, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (war) drawArms(pr, bx, py + bob, r, t, x, y, fx, fy, A, bx + (limbs ? fx * r * 0.12 : 0), py - r * 0.15 + bob + (limbs ? fy * r * 0.1 : 0));
    if (carry && !pics) {
      ctx.fillStyle = CARRY_COL[carry] || '#d8434e';
      ctx.fillRect(bx + r * 0.6, py - r * 0.1 + bob, r * 0.6, r * 0.5);
    }
    if (selected === id) {
      ctx.strokeStyle = '#ffd27a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, py, r * 1.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    // two who are courting, out at dusk
    if (task === 'court' && s >= 14 && mv < 0.3) {
      const k = (t * 0.35 + h(id, 31)) % 1;
      ctx.globalAlpha = Math.sin(k * Math.PI) * 0.75;
      heartAt(bx, py - r * (1.9 + k * 1.2), r * 0.5, '#f08aa8');
      ctx.globalAlpha = 1;
    }
    // the people in the chosen one's life
    const bond = selected !== null && selected !== id && bonds.get(id);
    if (bond) {
      ctx.strokeStyle = BOND_COL[bond];
      ctx.lineWidth = 1.6;
      if (bond === 'foe') ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(bx, py, Math.max(4, r * 1.5), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if ((s >= 26 && snap.people.length <= 12) || (s >= 40 && !war) || selected === id || (bond && s >= 14)) {
      ctx.font = `${selected === id ? '600 ' : ''}11px Segoe UI, sans-serif`;
      ctx.textAlign = 'center';
      // a name that would sit on another's is left out (the chosen person's always shows)
      const tw = ctx.measureText(name).width, box = [bx - tw / 2 - 3, py - r * 1.5 - 13, bx + tw / 2 + 3, py - r * 1.5 + 4];
      if (selected !== id && nameBoxes.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) return;
      nameBoxes.push(box);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillText(name, bx + 1, py - r * 1.5 + 1);
      ctx.fillStyle = selected === id ? '#ffd27a' : bond ? BOND_COL[bond] : 'rgba(255,255,255,0.85)';
      ctx.fillText(name, bx, py - r * 1.5);
    }
  }

  const CIVIC_COL = { well: '#8d8a82', shrine: '#c8c4b8', granary: '#d9b25a', kiln: '#b0583a', forge: '#4a4440', hall: '#c8a060', temple: '#ece4cf', market: '#c8463a', mill: '#9a7a44', school: '#8a4a36', windmill: '#c8b48a', monastery: '#b8ae98', castle: '#8d8a82', guildhall: '#d8c8a0', university: '#a8956e', cathedral: '#c8c2b2' };
  const PLACE_NAME = { memorial: 'A monument', well: 'Well', shrine: 'Shrine', granary: 'Granary', kiln: 'Kiln', forge: 'Forge', hall: 'Hall', temple: 'Temple', market: 'Market', mill: 'Watermill', school: 'School', windmill: 'Windmill', monastery: 'Monastery', castle: 'Castle', guildhall: 'Guildhall', university: 'University', cathedral: 'Cathedral', barrow: 'Long barrow, a grave for the dead', mound: "Round barrow, a chief's grave", henge: 'Great stones, where a people meets at midsummer', spring: 'Holy spring', tomb: "Prophet's tomb" };
  const STYLE_COL = { hide: '#8b6a3e', mud: '#b98c5a', stone: '#9a9890' };
  function rect(x, y, w, hh, c) {
    if (noBaked && BAKED.has(c)) return;
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, hh);
  }
  // ---- material detail: thatch, tiles, slate and lead on roofs, coursed stone, weathering ----
  // Painted into the cached pictures of homes and public buildings (homePic, civicPic), so it costs nothing
  // per frame. The fine strokes only go in when the picture is sharp enough (device pixels a tile), so the
  // far zoom stays clean, and they fade under the season's snow.
  let painting = false; // true while a cached picture is painted (s is then device pixels a tile)
  const fine = (s, at = 24) => s * (painting ? 1 : dpr) >= at;
  const matFade = () => 1 - Math.min(0.85, snowNow) * 0.95;
  function polyPath(P) {
    ctx.beginPath();
    ctx.moveTo(P[0][0], P[0][1]);
    for (let k = 1; k < P.length; k++) ctx.lineTo(P[k][0], P[k][1]);
    ctx.closePath();
  }
  // one face of a roof (polygon P), its courses running along the eave; fall is the way the face slopes
  // down: 0 up the screen, 1 right, 2 down, 3 left. mat: thatch | tile | slate | lead
  function roofFace(P, fall, mat, seed, s, fade) {
    if (fade < 0.05) return;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [x, y] of P) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    const vert = fall === 0 || fall === 2, sg = fall === 0 || fall === 3 ? -1 : 1;
    // work in (u along the eave, v down the slope); m maps back to the picture
    const u0 = vert ? x0 : y0, u1 = vert ? x1 : y1, v0 = vert ? y0 : x0, v1 = vert ? y1 : x1;
    const m = (u, v) => (vert ? [u, v] : [v, u]);
    const line = (ua, va, ub, vb) => {
      const a = m(ua, va), b = m(ub, vb);
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
    };
    const box = (u, v, du, dv) => {
      const a = m(u, v), b = m(u + du, v + dv);
      ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    };
    let q = 0;
    const r = () => h(seed, 300 + q++);
    ctx.save();
    polyPath(P);
    ctx.clip();
    const px = Math.max(1, s * 0.012); // a hairline
    if (mat === 'thatch') {
      // bundles of straw laid in courses: strands down the slope, light and dark, a shadow under each course
      const c = Math.max(3, s * 0.075), du = Math.max(1.6, s * 0.028);
      const nc = Math.ceil((v1 - v0) / c);
      ctx.lineWidth = px;
      for (const [col, a] of [['rgba(255,236,180,', 0.2], ['rgba(70,46,18,', 0.2]]) {
        ctx.strokeStyle = col + (a * fade).toFixed(3) + ')';
        ctx.beginPath();
        for (let i = 0; i < nc; i++) {
          const v = v0 + i * c;
          for (let u = u0 + r() * du; u < u1; u += du * (0.6 + r() * 0.9)) {
            const l = c * (0.6 + r() * 0.7), o = r() * c * 0.3;
            line(u, v + o, u + (r() - 0.5) * du * 0.6, v + o + l);
          }
        }
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(60,40,16,${(0.13 * fade).toFixed(3)})`;
      ctx.beginPath();
      for (let i = 1; i < nc; i++) box(u0, sg > 0 ? v0 + i * c : v0 + i * c - c * 0.22, u1 - u0, c * 0.22);
      ctx.fill();
      // a patch of fresh straw where it was mended, and moss on the shaded, damp eaves
      if (h(seed, 290) < 0.6) {
        ctx.fillStyle = `rgba(236,206,128,${(0.28 * fade).toFixed(3)})`;
        const pu = u0 + r() * (u1 - u0) * 0.7, pv = v0 + r() * (v1 - v0) * 0.6;
        ctx.beginPath();
        box(pu, pv, (u1 - u0) * (0.12 + r() * 0.12), c * (1 + Math.floor(r() * 2)));
        ctx.fill();
      }
    } else if (mat === 'tile' || mat === 'slate') {
      // overlapping courses: each course throws a thin shadow on the one below, joints staggered,
      // a few tiles replaced in another shade
      const slate = mat === 'slate', c = Math.max(3, s * (slate ? 0.07 : 0.085)), tw = Math.max(3, s * (slate ? 0.085 : 0.1));
      const nc = Math.ceil((v1 - v0) / c) + 1;
      for (let i = 0; i < nc; i++) {
        const v = v0 + i * c, off = (i % 2) * tw * 0.5;
        for (let u = u0 - off; u < u1; u += tw) {
          const k = r();
          if (k < 0.16) ctx.fillStyle = slate ? `rgba(160,170,190,${(0.22 * fade).toFixed(3)})` : `rgba(255,190,140,${(0.18 * fade).toFixed(3)})`;
          else if (k < 0.3) ctx.fillStyle = slate ? `rgba(20,24,34,${(0.2 * fade).toFixed(3)})` : `rgba(60,16,4,${(0.18 * fade).toFixed(3)})`;
          else continue;
          ctx.fillRect(...(vert ? [u, v, tw, c] : [v, u, c, tw]));
        }
      }
      ctx.fillStyle = slate ? `rgba(14,16,24,${(0.36 * fade).toFixed(3)})` : `rgba(56,18,8,${(0.34 * fade).toFixed(3)})`;
      ctx.beginPath();
      for (let i = 1; i < nc; i++) box(u0, sg > 0 ? v0 + i * c : v0 + i * c - c * 0.24, u1 - u0, c * 0.24);
      ctx.fill();
      ctx.strokeStyle = slate ? `rgba(14,16,24,${(0.3 * fade).toFixed(3)})` : `rgba(56,18,8,${(0.26 * fade).toFixed(3)})`;
      ctx.lineWidth = px;
      ctx.beginPath();
      for (let i = 0; i < nc; i++) {
        const v = v0 + i * c, off = (i % 2) * tw * 0.5;
        for (let u = u0 - off; u < u1; u += tw) line(u, v, u, v + c);
      }
      ctx.stroke();
      // lichen, yellow-grey, on the old tiles
      ctx.fillStyle = `rgba(196,190,120,${(0.4 * fade).toFixed(3)})`;
      ctx.beginPath();
      const nl = Math.floor(r() * 6);
      for (let k = 0; k < nl; k++) {
        const [a, b] = m(u0 + r() * (u1 - u0), v0 + r() * (v1 - v0));
        ctx.moveTo(a, b);
        ctx.arc(a, b, Math.max(0.8, s * (0.012 + r() * 0.02)), 0, Math.PI * 2);
      }
      ctx.fill();
    } else if (mat === 'lead') {
      // sheets of lead between rolls running down the slope, darker where the rain runs
      const tw = Math.max(4, s * 0.16);
      ctx.lineWidth = Math.max(1, s * 0.02);
      ctx.strokeStyle = `rgba(230,236,240,${(0.22 * fade).toFixed(3)})`;
      ctx.beginPath();
      for (let u = u0 + tw * r(); u < u1; u += tw) line(u, v0, u, v1);
      ctx.stroke();
      ctx.strokeStyle = `rgba(20,26,32,${(0.25 * fade).toFixed(3)})`;
      ctx.beginPath();
      for (let u = u0 + tw * 0.5; u < u1; u += tw * (1 + r())) line(u + ctx.lineWidth, v0, u + ctx.lineWidth, v1);
      ctx.stroke();
    }
    // weathering: moss and damp in patches near the eave, the edges darker
    if (mat !== 'lead') {
      const n = Math.floor(h(seed, 291) * (mat === 'thatch' ? 4 : 3));
      ctx.fillStyle = mat === 'thatch' ? `rgba(74,92,40,${(0.3 * fade).toFixed(3)})` : `rgba(70,84,44,${(0.26 * fade).toFixed(3)})`;
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const ev = sg > 0 ? v1 - (v1 - v0) * r() * 0.35 : v0 + (v1 - v0) * r() * 0.35;
        const [a, b] = m(u0 + (u1 - u0) * (0.1 + r() * 0.8), ev), rr = s * (0.04 + r() * 0.06);
        ctx.moveTo(a + rr, b);
        ctx.ellipse(a, b, rr * (vert ? 1.6 : 1), rr * (vert ? 1 : 1.6), 0, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.strokeStyle = `rgba(0,0,0,${(0.16 * Math.max(fade, 0.4)).toFixed(3)})`;
    ctx.lineWidth = Math.max(2, s * 0.09);
    polyPath(P);
    ctx.stroke();
    ctx.restore();
  }
  // a ridge or hip capped: thatch bound with a woven ridge, tiles with a row of round caps
  function ridgeCap(segs, mat, s, fade) {
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, s * 0.06);
    // under snow the ridge is mostly buried: only a faint line of it shows
    const ka = (0.25 + 0.75 * fade).toFixed(3);
    ctx.strokeStyle = mat === 'thatch' ? `rgba(98,72,38,${0.75 * ka})` : mat === 'slate' ? `rgba(58,60,66,${0.85 * ka})` : mat === 'lead' ? `rgba(80,88,96,${0.85 * ka})` : `rgba(118,52,34,${0.85 * ka})`;
    ctx.beginPath();
    for (const [a, b, c, d] of segs) {
      ctx.moveTo(a, b);
      ctx.lineTo(c, d);
    }
    ctx.stroke();
    ctx.lineWidth = Math.max(0.7, s * 0.018);
    ctx.strokeStyle = `rgba(255,236,200,${(0.3 * Math.max(fade, 0.5)).toFixed(3)})`;
    ctx.beginPath();
    for (const [a, b, c, d] of segs) {
      ctx.moveTo(a - s * 0.01, b - s * 0.012);
      ctx.lineTo(c - s * 0.01, d - s * 0.012);
    }
    ctx.stroke();
    if (mat !== 'lead') {
      // the caps, or the binding of a thatch ridge, as ticks across it
      ctx.strokeStyle = `rgba(30,18,8,${(0.35 * Math.max(fade, 0.4)).toFixed(3)})`;
      ctx.beginPath();
      const st = Math.max(3, s * (mat === 'thatch' ? 0.05 : 0.07)), hw = Math.max(1, s * 0.03);
      for (const [a, b, c, d] of segs) {
        const L = Math.hypot(c - a, d - b), ux = (c - a) / (L || 1), uy = (d - b) / (L || 1);
        for (let l = st; l < L - st * 0.5; l += st) {
          const x = a + ux * l, y = b + uy * l;
          ctx.moveTo(x - uy * hw, y + ux * hw);
          ctx.lineTo(x + uy * hw, y - ux * hw);
        }
      }
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }
  // a chimney stack seen from above: lit top and a side in shade, the flue black with soot, soot on the roof
  function chimney(x, y, z, stone, s) {
    const g = ctx.createRadialGradient(x, y, z * 0.3, x, y, z * 1.6);
    g.addColorStop(0, 'rgba(24,18,12,0.4)');
    g.addColorStop(1, 'rgba(24,18,12,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - z * 1.6, y - z * 1.6, z * 3.2, z * 3.2);
    ctx.fillStyle = stone ? '#5e5a54' : '#6a5038';
    ctx.fillRect(x - z / 2 + z * 0.14, y - z / 2 + z * 0.18, z, z); // its side, in shade
    ctx.fillStyle = stone ? '#8a857c' : '#8e6c4a';
    ctx.fillRect(x - z / 2, y - z / 2, z, z);
    if (fine(s)) {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = Math.max(0.6, s * 0.01);
      ctx.strokeRect(x - z / 2, y - z / 2, z, z);
    }
    if (snowNow > 0.1) {
      ctx.fillStyle = `rgba(238,242,247,${Math.min(0.85, snowNow)})`; // snow on its rim (the flue stays warm and black)
      ctx.fillRect(x - z / 2, y - z / 2, z, z);
    }
    ctx.fillStyle = '#17120e';
    ctx.fillRect(x - z * 0.3, y - z * 0.3, z * 0.6, z * 0.6);
    ctx.fillStyle = 'rgba(40,30,22,0.6)';
    ctx.fillRect(x - z * 0.42, y - z * 0.42, z * 0.84, z * 0.12);
  }
  // a little window with shutters open either side, and a door with its step, in a front wall
  const SHUTTER = ['#4a6a48', '#3e5a7a', '#7a3a2a', '#6e5236', '#8a7a4a'];
  function shutteredWindow(x, y, ww, wh, seed) {
    ctx.fillStyle = SHUTTER[(h(seed, 310) * SHUTTER.length) | 0];
    ctx.fillRect(x - ww * 1.05, y, ww * 0.5, wh);
    ctx.fillRect(x + ww * 0.55, y, ww * 0.5, wh);
    ctx.fillStyle = '#20180f';
    ctx.fillRect(x - ww / 2, y, ww, wh);
    ctx.fillStyle = 'rgba(220,210,190,0.55)';
    ctx.fillRect(x - ww * 0.6, y + wh, ww * 1.2, Math.max(1, wh * 0.16)); // the sill
  }
  function doorStep(x, y, dw, s) {
    ctx.fillStyle = '#a49e92';
    ctx.fillRect(x - dw * 0.15, y, dw * 1.3, Math.max(1, s * 0.035));
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x - dw * 0.15, y, dw * 1.3, Math.max(0.5, s * 0.01));
  }
  // dressed stone in courses over a rect: joints staggered, a few stones paler or darker, stains
  function stoneCourses(x, y, w, hh, s, seed, a = 1) {
    const c = Math.max(3, s * 0.11), bw = Math.max(5, s * 0.2), fade = matFade();
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, hh);
    ctx.clip();
    let q = 0;
    for (let i = 0; i * c < hh; i++)
      for (let u = x - (i % 2) * bw * 0.5; u < x + w; u += bw) {
        const k = h(seed, 400 + q++);
        if (k > 0.3) continue;
        ctx.fillStyle = k < 0.15 ? `rgba(255,250,235,${0.12 * a * fade})` : `rgba(20,16,10,${0.12 * a * fade})`;
        ctx.fillRect(u, y + i * c, bw, c);
      }
    ctx.strokeStyle = `rgba(30,26,20,${0.28 * a * Math.max(fade, 0.3)})`;
    ctx.lineWidth = Math.max(0.6, s * 0.012);
    ctx.beginPath();
    for (let i = 1; i * c < hh; i++) {
      ctx.moveTo(x, y + i * c);
      ctx.lineTo(x + w, y + i * c);
    }
    for (let i = 0; i * c < hh; i++) for (let u = x + (i % 2 ? bw * 0.5 : bw); u < x + w; u += bw) {
      ctx.moveTo(u, y + i * c);
      ctx.lineTo(u, y + Math.min(hh, (i + 1) * c));
    }
    ctx.stroke();
    ctx.fillStyle = `rgba(60,70,40,${0.16 * a * fade})`;
    for (let k = 0; k < 3; k++) {
      const px = x + h(seed, 480 + k) * w, py = y + h(seed, 490 + k) * hh, rr = s * (0.06 + h(seed, 495 + k) * 0.1);
      ctx.beginPath();
      ctx.ellipse(px, py, rr * 1.5, rr, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function roofPitched(cx, cy, w, hh, c1, c2, mat, seed = 0, ts = 0) {
    // seen from above: two roof halves split along a ridge, the lit one and the shaded one, hipped at the
    // gable ends, with courses of thatch or tiles running along them and a dark ridge
    const e = Math.min(w, hh) * 0.28, x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - hh / 2, y1 = cy + hh / 2;
    ctx.fillStyle = c1;
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1 - e, cy); ctx.lineTo(x0 + e, cy); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = c2;
    ctx.beginPath();
    ctx.moveTo(x0, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1 - e, cy); ctx.lineTo(x0 + e, cy); ctx.closePath();
    ctx.fill();
    // the hipped ends, between the two in shade
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    ctx.moveTo(x1, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1 - e, cy); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x0, y1); ctx.lineTo(x0 + e, cy); ctx.closePath();
    ctx.fill();
    if (mat && ts && fine(ts)) {
      // the roof's material, face by face, then its ridge and hips capped
      const sz = ts, fd = matFade();
      roofFace([[x0, y0], [x1, y0], [x1 - e, cy], [x0 + e, cy]], 0, mat, seed, sz, fd);
      roofFace([[x0, y1], [x1, y1], [x1 - e, cy], [x0 + e, cy]], 2, mat, seed + 7, sz, fd);
      roofFace([[x1, y0], [x1, y1], [x1 - e, cy]], 1, mat, seed + 13, sz, fd);
      roofFace([[x0, y0], [x0, y1], [x0 + e, cy]], 3, mat, seed + 19, sz, fd);
    } else if (hh > 14) {
      ctx.strokeStyle = 'rgba(0,0,0,0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 1; k < 4; k++) {
        const f = k / 4, d = f * e;
        for (const yy of [y0 + f * (cy - y0), y1 - f * (y1 - cy)]) {
          ctx.moveTo(x0 + d, yy);
          ctx.lineTo(x1 - d, yy);
        }
      }
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = Math.max(1, hh * 0.04);
    ctx.beginPath();
    ctx.moveTo(x0 + e, cy); ctx.lineTo(x1 - e, cy);
    ctx.moveTo(x0, y0); ctx.lineTo(x0 + e, cy); ctx.lineTo(x0, y1);
    ctx.moveTo(x1, y0); ctx.lineTo(x1 - e, cy); ctx.lineTo(x1, y1);
    ctx.stroke();
    if (mat && ts && fine(ts)) ridgeCap([[x0 + e, cy, x1 - e, cy], [x0, y0, x0 + e, cy], [x0, y1, x0 + e, cy], [x1, y0, x1 - e, cy], [x1, y1, x1 - e, cy]], mat, ts, matFade());
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y0, w, hh);
  }

  function drawHome(style, cx, cy, s, id) {
    const r = s * 0.85;
    if (style === 'mud') {
      // a flat-roofed house of mud brick, no two alike: longer or squarer, some with a lean-to at the side,
      // reed matting on the roof, beam ends through the walls, and a woodpile or pots by the door
      const v = Math.round((h(id, 43) - 0.5) * 24), w = r * (1.5 + h(id, 47) * 0.35), hh = w * (0.72 + h(id, 48) * 0.28);
      const wall = `rgb(${150 + v},${112 + v},${72 + v})`, roof = `rgb(${196 + v},${154 + v},${102 + v})`, roof2 = `rgb(${180 + v},${134 + v},${84 + v})`;
      const side = h(id, 49), lean = side < 0.45 ? (side < 0.22 ? -1 : 1) : 0, lw = w * 0.42, lh = hh * 0.62;
      const lx = cx + lean * (w / 2 + lw / 2 - s * 0.04), ly = cy + hh / 2 - lh / 2;
      rect(cx - w / 2 + s * 0.2, cy - hh / 2 + s * 0.25, w, hh + s * 0.2, 'rgba(0,0,0,0.3)');
      if (lean) rect(lx - lw / 2 + s * 0.15, ly - lh / 2 + s * 0.2, lw, lh + s * 0.12, 'rgba(0,0,0,0.25)');
      // the sunlit front wall below the roof edge, with a dark doorway
      rect(cx - w / 2, cy + hh / 2 - s * 0.05, w, s * 0.28, wall);
      const door = cx - w * 0.1 + (h(id, 46) - 0.5) * w * 0.4;
      rect(door, cy + hh / 2, w * 0.2, s * 0.23, '#3a2818');
      rect(cx - w / 2, cy - hh / 2, w, hh, roof);
      rect(cx - w / 2 + w * 0.08, cy - hh / 2 + w * 0.08, w * 0.84, hh - w * 0.16, roof2); // flat roof inside its parapet
      // reed matting laid across the roof
      ctx.fillStyle = `rgba(120,86,48,0.22)`;
      const mats = 3 + ((h(id, 50) * 3) | 0);
      for (let k = 1; k <= mats; k++) ctx.fillRect(cx - w / 2 + w * 0.08, cy - hh / 2 + w * 0.08 + ((hh - w * 0.16) * k) / (mats + 1), w * 0.84, Math.max(1, s * 0.035));
      ctx.strokeStyle = '#8f6a40';
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.strokeRect(cx - w / 2, cy - hh / 2, w, hh);
      // beam ends poking out of the front and back walls
      ctx.fillStyle = '#5e4128';
      const beams = 3 + ((h(id, 51) * 2) | 0), bz = Math.max(1, s * 0.07);
      for (let k = 0; k < beams; k++) {
        const bx = cx - w / 2 + (w * (k + 0.5)) / beams - bz / 2;
        ctx.fillRect(bx, cy - hh / 2 - bz * 0.8, bz, bz);
        ctx.fillRect(bx, cy + hh / 2 - bz * 0.2, bz, bz * 0.8);
      }
      if (fine(s)) {
        // the mud plaster: mottled where it was patched, a few cracks, rain-darkened along the parapet,
        // a window with shutters beside the door and a worn step before it
        const fd = matFade(), ix = cx - w / 2 + w * 0.08, iy = cy - hh / 2 + w * 0.08, iw = w * 0.84, ih = hh - w * 0.16;
        for (let k = 0; k < 7; k++) {
          ctx.fillStyle = k % 2 ? `rgba(226,190,140,${0.22 * fd})` : `rgba(120,84,48,${0.16 * fd})`;
          ctx.beginPath();
          ctx.ellipse(ix + h(id, 320 + k) * iw, iy + h(id, 330 + k) * ih, s * (0.06 + h(id, 340 + k) * 0.1), s * (0.04 + h(id, 350 + k) * 0.06), h(id, 360 + k) * 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = `rgba(80,52,26,${0.4 * fd})`;
        ctx.lineWidth = Math.max(0.6, s * 0.012);
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          let x = ix + h(id, 370 + k) * iw, y = iy + h(id, 375 + k) * ih;
          ctx.moveTo(x, y);
          for (let j = 0; j < 3; j++) {
            x += (h(id, 380 + k * 4 + j) - 0.5) * s * 0.16;
            y += (h(id, 395 + k * 4 + j) - 0.3) * s * 0.12;
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.strokeStyle = `rgba(90,60,30,${0.3 * fd})`;
        ctx.lineWidth = Math.max(1.5, s * 0.06);
        ctx.strokeRect(ix, iy, iw, ih);
        const wx = door < cx ? cx + w * 0.24 : cx - w * 0.26;
        shutteredWindow(wx, cy + hh / 2 + s * 0.02, s * 0.1, s * 0.1, id);
        doorStep(door, cy + hh / 2 + s * 0.22, w * 0.2, s);
      }
      rect(cx + (h(id, 44) > 0.5 ? w * 0.12 : -w * 0.3), cy + (h(id, 45) > 0.5 ? -hh * 0.25 : hh * 0.06), w * 0.18, w * 0.18, '#6e5236'); // roof hatch
      if (lean) {
        // a lower lean-to for the goats or the stores, roofed with thatch
        rect(lx - lw / 2, ly + lh / 2 - s * 0.04, lw, s * 0.2, wall);
        rect(lx - lw / 2, ly - lh / 2, lw, lh, h(id, 52) < 0.5 ? '#a48a52' : '#9a7c48');
        ctx.fillStyle = 'rgba(80,60,30,0.3)';
        for (let k = 1; k < 4; k++) ctx.fillRect(lx - lw / 2 + (lw * k) / 4, ly - lh / 2, Math.max(1, s * 0.03), lh);
      }
      // by the door: a stack of firewood, or water jars
      const by = h(id, 53), dx = door + (by < 0.5 ? w * 0.3 : -w * 0.16), dy = cy + hh / 2 + s * 0.3;
      if (by < 0.35) {
        ctx.fillStyle = '#6b4a2c';
        for (let k = 0; k < 3; k++) ctx.fillRect(dx, dy - k * s * 0.07, s * 0.28, Math.max(1, s * 0.06));
      } else if (by < 0.7) {
        circle(dx + s * 0.05, dy, Math.max(0.8, s * 0.08), '#b0643a');
        circle(dx + s * 0.22, dy + s * 0.02, Math.max(0.8, s * 0.07), '#9a5432');
      }
      return;
    }
    if (style === 'stone') {
      const w = r * 1.8, hh = r * 1.5;
      rect(cx - w / 2 + s * 0.2, cy - hh / 2 + s * 0.25, w, hh + s * 0.25, 'rgba(0,0,0,0.3)');
      rect(cx - w / 2, cy - hh / 2, w, hh, '#8d8a82');
      rect(cx - w / 2, cy + hh / 2 - s * 0.05, w, s * 0.32, '#7a776f'); // stone front wall
      for (let k = 1; k < 4; k++) rect(cx - w / 2, cy + hh / 2 + k * s * 0.08, w, 1, 'rgba(0,0,0,0.15)');
      rect(cx - w * 0.08, cy + hh / 2 + s * 0.04, w * 0.16, s * 0.23, '#3a2a1a');
      if (fine(s)) {
        stoneCourses(cx - w / 2, cy + hh / 2 - s * 0.05, w, s * 0.32, s * 0.6, id);
        rect(cx - w * 0.08, cy + hh / 2 + s * 0.04, w * 0.16, s * 0.23, '#3a2a1a');
        shutteredWindow(cx + (h(id, 22) > 0.5 ? w * 0.28 : -w * 0.28), cy + hh / 2 + s * 0.08, s * 0.1, s * 0.11, id);
        doorStep(cx - w * 0.08, cy + hh / 2 + s * 0.26, w * 0.16, s);
      }
      roofPitched(cx, cy, w * 0.92, hh * 0.92, h(id, 21) > 0.5 ? '#a0543c' : '#8a4a36', '#6e3a2a', 'tile', id, s);
      if (fine(s)) chimney(cx + w * 0.28, cy - hh * 0.32, w * 0.12, true, s);
      else rect(cx + w * 0.22, cy - hh * 0.38, w * 0.12, w * 0.12, '#5a5650'); // chimney
      return;
    }
    // a hide tent: each one sewn from different skins, some patched, the poles not quite evenly spaced
    const tone = Math.round((h(id, 54) - 0.5) * 30), hr = r * (0.9 + h(id, 55) * 0.18);
    circle(cx + s * 0.12, cy + s * 0.15, hr, 'rgba(0,0,0,0.3)');
    circle(cx, cy, hr, `rgb(${139 + tone},${106 + tone},${62 + tone * 0.6})`);
    if (h(id, 56) < 0.6) {
      // a patch of a paler or darker hide
      const pa = h(id, 57) * Math.PI * 2;
      ctx.fillStyle = h(id, 58) < 0.5 ? 'rgba(200,170,120,0.45)' : 'rgba(70,50,30,0.35)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, hr, pa, pa + 0.9);
      ctx.fill();
    }
    ctx.strokeStyle = '#6e5230';
    ctx.lineWidth = Math.max(1, s * 0.05);
    const poles = 7 + ((h(id, 59) * 3) | 0), turn = h(id, 60) * 3;
    for (let k = 0; k < poles; k++) {
      const a = (k / poles) * Math.PI * 2 + turn + (h(id, 70 + k) - 0.5) * 0.25;
      const r = hr;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    if (fine(s)) {
      // the skins sewn edge to edge (stitched seams between the poles), worn paler on top, sooty round the smoke hole
      const fd = matFade();
      ctx.strokeStyle = `rgba(60,40,20,${0.45 * fd})`;
      ctx.lineWidth = Math.max(0.6, s * 0.014);
      ctx.setLineDash([Math.max(1, s * 0.03), Math.max(1, s * 0.025)]);
      ctx.beginPath();
      for (let k = 0; k < poles; k++) {
        const a = ((k + 0.5) / poles) * Math.PI * 2 + turn + (h(id, 90 + k) - 0.5) * 0.3;
        ctx.moveTo(cx + Math.cos(a) * hr * 0.3, cy + Math.sin(a) * hr * 0.3);
        ctx.lineTo(cx + Math.cos(a) * hr * 0.97, cy + Math.sin(a) * hr * 0.97);
      }
      ctx.moveTo(cx + hr * 0.82, cy);
      ctx.arc(cx, cy, hr * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const g = ctx.createRadialGradient(cx - hr * 0.3, cy - hr * 0.3, hr * 0.1, cx, cy, hr);
      g.addColorStop(0, `rgba(255,236,200,${0.18 * fd})`);
      g.addColorStop(0.6, 'rgba(255,236,200,0)');
      g.addColorStop(1, `rgba(30,18,8,${0.22 * fd})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, hr, 0, Math.PI * 2);
      ctx.fill();
      circle(cx, cy, hr * 0.36, `rgba(26,18,10,${0.35 * fd})`);
      // a hide flap tied back over the door, on the side away from the wind
      const da = h(id, 61) * Math.PI * 2;
      ctx.fillStyle = `rgba(90,64,36,${0.8 * Math.max(fd, 0.5)})`;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(da - 0.18) * hr * 0.55, cy + Math.sin(da - 0.18) * hr * 0.55);
      ctx.lineTo(cx + Math.cos(da - 0.25) * hr * 1.02, cy + Math.sin(da - 0.25) * hr * 1.02);
      ctx.lineTo(cx + Math.cos(da + 0.25) * hr * 1.02, cy + Math.sin(da + 0.25) * hr * 1.02);
      ctx.closePath();
      ctx.fill();
    }
    circle(cx, cy, hr * 0.22, '#5a4228');
    if (fine(s)) circle(cx, cy, hr * 0.14, '#1e150d');
    ctx.strokeStyle = '#a3814e';
    ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.beginPath();
    ctx.arc(cx, cy, hr * 0.6, 0, Math.PI * 2);
    ctx.stroke();
  }

  // a round roof seen from above (a cone of thatch, boards, slate or lead), lit from the upper left
  function coneThatch(cx, cy, R, seed, s, mat) {
    const fd = matFade(), n = Math.max(8, Math.round((R * 2 * Math.PI) / Math.max(2, s * (mat === 'thatch' ? 0.035 : mat === 'board' ? 0.12 : mat === 'lead' ? 0.16 : 0.1))));
    ctx.lineWidth = Math.max(0.6, s * (mat === 'board' ? 0.02 : 0.012));
    const sets = mat === 'thatch' ? [['rgba(255,236,180,', 0.22, 0], ['rgba(90,60,20,', 0.3, 0.5]] : mat === 'lead' ? [['rgba(235,240,245,', 0.3, 0]] : [['rgba(20,14,10,', 0.35, 0]];
    for (const [col, a, o] of sets) {
      ctx.strokeStyle = col + (a * fd).toFixed(3) + ')';
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const an = ((k + o + (mat === 'thatch' ? h(seed, 500 + k) * 0.6 : 0)) / n) * Math.PI * 2, r0 = R * (mat === 'thatch' ? 0.2 + h(seed, 600 + k) * 0.3 : 0.12);
        ctx.moveTo(cx + Math.cos(an) * r0, cy + Math.sin(an) * r0);
        ctx.lineTo(cx + Math.cos(an) * R * 0.98, cy + Math.sin(an) * R * 0.98);
      }
      ctx.stroke();
    }
    if (mat === 'slate' || mat === 'thatch') {
      // courses in rings
      ctx.strokeStyle = mat === 'slate' ? `rgba(20,22,30,${(0.3 * fd).toFixed(3)})` : `rgba(80,54,20,${(0.25 * fd).toFixed(3)})`;
      ctx.beginPath();
      for (let r = R * 0.3; r < R * 0.95; r += Math.max(3, s * 0.08)) {
        ctx.moveTo(cx + r, cy);
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
    g.addColorStop(0, 'rgba(255,245,220,0.22)');
    g.addColorStop(0.55, 'rgba(255,245,220,0)');
    g.addColorStop(1, `rgba(0,0,0,${(0.24 * Math.max(fd, 0.5)).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    if (mat === 'thatch' && h(seed, 291) < 0.7) {
      ctx.fillStyle = `rgba(74,92,40,${(0.3 * fd).toFixed(3)})`; // moss on the shaded side
      ctx.beginPath();
      const a = 0.4 + h(seed, 292) * 1.2;
      ctx.ellipse(cx + Math.cos(a) * R * 0.75, cy + Math.sin(a) * R * 0.75, R * 0.16, R * 0.1, a, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // bricks or stones laid in rings round a dome or a tower top
  function domeBricks(cx, cy, R, seed, s, stone) {
    const fd = matFade(), c = Math.max(3, s * (stone ? 0.1 : 0.08)), bw = Math.max(4, s * (stone ? 0.18 : 0.12));
    ctx.strokeStyle = stone ? `rgba(30,26,20,${(0.3 * Math.max(fd, 0.3)).toFixed(3)})` : `rgba(50,20,10,${(0.35 * Math.max(fd, 0.3)).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.6, s * 0.012);
    ctx.beginPath();
    let i = 0;
    for (let r = R - c; r > R * 0.25; r -= c, i++) {
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      const n = Math.max(6, Math.round((2 * Math.PI * (r + c / 2)) / bw));
      for (let k = 0; k < n; k++) {
        const a = ((k + (i % 2) * 0.5) / n) * Math.PI * 2;
        ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        ctx.lineTo(cx + Math.cos(a) * (r + c), cy + Math.sin(a) * (r + c));
      }
    }
    ctx.stroke();
  }
  // a pyramid roof over a rect (a tower or a keep), four faces meeting at a point
  function pyramidRoof(cx, cy, w, hh, c1, c2, mat, seed, s) {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - hh / 2, y1 = cy + hh / 2, fd = matFade();
    const F = [[[[x0, y0], [x1, y0], [cx, cy]], 0, c1], [[[x0, y0], [x0, y1], [cx, cy]], 3, c1], [[[x1, y0], [x1, y1], [cx, cy]], 1, c2], [[[x0, y1], [x1, y1], [cx, cy]], 2, c2]];
    for (const [P, fall, c] of F) {
      ctx.fillStyle = c;
      polyPath(P);
      ctx.fill();
      roofFace(P, fall, mat, seed + fall, s, fd);
    }
    ridgeCap([[cx, cy, x0, y0], [cx, cy, x1, y0], [cx, cy, x0, y1], [cx, cy, x1, y1]], mat, s, fd);
  }
  // the roofs of four ranges round a square court: each range pitched, its ridge halfway across
  function courtRoof(cx, cy, w, iw, c1, c2, mat, seed, s) {
    const o = w / 2, i = iw / 2, m = (o + i) / 2, fd = matFade();
    const P = (a) => a.map(([x, y]) => [cx + x, cy + y]);
    const F = [
      [[[-o, -o], [o, -o], [m, -m], [-m, -m]], 0, c1], [[[-o, -o], [-o, o], [-m, m], [-m, -m]], 3, c1],
      [[[o, -o], [o, o], [m, m], [m, -m]], 1, c2], [[[-o, o], [o, o], [m, m], [-m, m]], 2, c2],
      [[[-m, -m], [m, -m], [i, -i], [-i, -i]], 2, c2], [[[-m, -m], [-m, m], [-i, i], [-i, -i]], 1, c2],
      [[[m, -m], [m, m], [i, i], [i, -i]], 3, c1], [[[-m, m], [m, m], [i, i], [-i, i]], 0, c1],
    ];
    for (const [Q, fall, c] of F) {
      const R = P(Q);
      ctx.fillStyle = c;
      polyPath(R);
      ctx.fill();
      roofFace(R, fall, mat, seed + fall * 3 + Q[0][0], s, fd);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = Math.max(1, s * 0.03);
    ctx.beginPath();
    ctx.rect(cx - m, cy - m, m * 2, m * 2);
    for (const [ex, ey] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.moveTo(cx + ex * o, cy + ey * o);
      ctx.lineTo(cx + ex * i, cy + ey * i);
    }
    ctx.stroke();
    ridgeCap([[cx - m, cy - m, cx + m, cy - m], [cx + m, cy - m, cx + m, cy + m], [cx + m, cy + m, cx - m, cy + m], [cx - m, cy + m, cx - m, cy - m]], mat, s, fd);
  }
  // which parts drawCivic draws: 0 all, 1 the still parts (painted once into civicPic), 2 the moving parts
  let civPart = 0;
  const CIVIC_LIVE = new Set(['kiln', 'forge', 'mill', 'windmill']);
  function drawCivic(b, cx, cy, s, t) {
    const S = civPart !== 2, L = civPart !== 1;
    if (!S && !CIVIC_LIVE.has(b.kind)) return;
    const lw = Math.max(1, s * 0.05);
    const stone = b.style === 'stone', wall = stone ? '#8d8a82' : b.style === 'mud' ? '#c49a66' : '#8b6a3e';
    const shadow = (w, hh) => rect(cx - w / 2 + s * 0.15, cy - hh / 2 + s * 0.18, w, hh, 'rgba(0,0,0,0.3)');
    switch (b.kind) {
      case 'well': { // a stone ring round dark water, a small roof on posts and a bucket
        circle(cx + s * 0.12, cy + s * 0.15, s * 0.62, 'rgba(0,0,0,0.3)');
        circle(cx, cy, s * 0.6, '#8d8a82');
        circle(cx, cy, s * 0.42, '#2c3a48');
        circle(cx - s * 0.1, cy - s * 0.1, s * 0.12, 'rgba(160,190,220,0.5)');
        rect(cx - s * 0.7, cy - s * 0.08, s * 1.4, s * 0.16, '#6e5236');
        rect(cx + s * 0.18, cy - s * 0.02, s * 0.16, s * 0.22, '#9a7a44');
        break;
      }
      case 'shrine': { // a ring of standing stones around a flat altar
        circle(cx, cy, s * 0.9, 'rgba(120,110,90,0.35)');
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          const px = cx + Math.cos(a) * s * 0.75, py = cy + Math.sin(a) * s * 0.75;
          rect(px - s * 0.12 + s * 0.06, py - s * 0.18 + s * 0.08, s * 0.24, s * 0.36, 'rgba(0,0,0,0.3)');
          rect(px - s * 0.12, py - s * 0.18, s * 0.24, s * 0.36, '#b8b4a8');
        }
        rect(cx - s * 0.25, cy - s * 0.15, s * 0.5, s * 0.3, '#9a958a');
        return;
      }
      case 'granary': { // round store on stilts, under a cone of thatch
        if (!S) return;
        for (const [dx, dy] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]]) rect(cx + dx * s - s * 0.08, cy + dy * s - s * 0.08, s * 0.16, s * 0.16, '#5a4228');
        circle(cx + s * 0.18, cy + s * 0.22, s * 0.75, 'rgba(0,0,0,0.3)');
        circle(cx, cy, s * 0.75, '#d9b25a');
        circle(cx, cy, s * 0.45, '#c79c44');
        if (fine(s)) coneThatch(cx, cy, s * 0.75, b.id, s, 'thatch');
        circle(cx, cy, s * 0.15, '#a37c30');
        if (fine(s)) {
          circle(cx, cy, s * 0.07, '#5a4228'); // the finial binding the top
          circle(cx - s * 0.02, cy - s * 0.02, s * 0.025, 'rgba(255,240,200,0.6)');
        }
        return;
      }
      case 'kiln': { // clay dome with a smoking vent
        if (S) {
          circle(cx + s * 0.15, cy + s * 0.18, s * 0.7, 'rgba(0,0,0,0.3)');
          circle(cx, cy, s * 0.7, '#a6533a');
          circle(cx, cy, s * 0.45, '#8c4430');
          if (fine(s)) {
            domeBricks(cx, cy, s * 0.7, b.id, s);
            const g = ctx.createRadialGradient(cx, cy, s * 0.15, cx, cy, s * 0.5);
            g.addColorStop(0, 'rgba(20,12,8,0.55)');
            g.addColorStop(1, 'rgba(20,12,8,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(cx, cy, s * 0.5, 0, Math.PI * 2);
            ctx.fill();
            rect(cx - s * 0.12, cy + s * 0.55, s * 0.24, s * 0.16, '#2a1810'); // the stoke hole
            circle(cx, cy + s * 0.6, s * 0.06, '#ff8a3a');
          }
          circle(cx, cy, s * 0.2, '#ff8a3a');
        }
        if (L) for (let k = 0; k < 3; k++) {
          const ph = (t * 0.4 + k / 3) % 1;
          ctx.globalAlpha = 0.45 * (1 - ph);
          circle(cx + Math.sin(t + k) * s * 0.2, cy - s * (0.3 + ph * 1.6), s * (0.18 + ph * 0.35), '#cfcac2');
          ctx.globalAlpha = 1;
        }
        return;
      }
      case 'forge': { // dark smithy with a glowing hearth
        const w = s * 1.7;
        if (S) {
          shadow(w, w);
          rect(cx - w / 2, cy - w / 2, w, w, '#4a4440');
          roofPitched(cx, cy, w * 0.9, w * 0.9, '#5e5650', '#45403c', 'slate', b.id, s);
          if (fine(s)) chimney(cx + w * 0.3, cy + w * 0.1, s * 0.28, true, s); // the hearth's stack, the roof sooted round it
        }
        if (L) {
          ctx.save();
          ctx.shadowColor = '#ff8a2a';
          ctx.shadowBlur = s * (0.6 + 0.3 * Math.sin(t * 6));
          circle(cx + w * 0.3, cy + w * 0.3, s * 0.2, '#ffa040');
          ctx.restore();
        }
        return;
      }
      case 'hall': { // the chief's long hall
        const w = s * 2.8, hh = s * 1.5;
        shadow(w, hh);
        rect(cx - w / 2, cy - hh / 2, w, hh, wall);
        if (fine(s)) {
          if (stone) stoneCourses(cx - w / 2, cy - hh / 2, w, hh, s * 0.8, b.id);
          else {
            ctx.fillStyle = 'rgba(50,34,18,0.5)'; // posts along the walls
            for (let k = 0; k <= 10; k++) ctx.fillRect(cx - w / 2 + (k * (w - s * 0.05)) / 10, cy - hh / 2, s * 0.05, hh);
          }
        }
        roofPitched(cx, cy, w * 0.94, hh * 0.9, stone ? '#a0543c' : '#9a7a44', stone ? '#6e3a2a' : '#7a5e32', stone ? 'tile' : 'thatch', b.id, s);
        if (fine(s)) {
          // the louvre over the hearth, on the ridge, and carved horns at the gable ends
          const lx = cx + (h(b.id, 62) - 0.5) * w * 0.3;
          rect(lx - s * 0.18 + s * 0.05, cy - s * 0.12 + s * 0.06, s * 0.36, s * 0.24, 'rgba(0,0,0,0.26)');
          rect(lx - s * 0.18, cy - s * 0.12, s * 0.36, s * 0.24, stone ? '#7e3e2c' : '#6e5430');
          ctx.fillStyle = '#1a120c';
          for (let k = 0; k < 3; k++) ctx.fillRect(lx - s * 0.14 + k * s * 0.1, cy - s * 0.07, s * 0.06, s * 0.14);
          ctx.strokeStyle = '#4a3420';
          ctx.lineWidth = Math.max(1, s * 0.04);
          ctx.beginPath();
          for (const sg of [-1, 1]) {
            const gx = cx + sg * (w * 0.47 - hh * 0.25);
            ctx.moveTo(gx - sg * s * 0.02, cy);
            ctx.lineTo(gx + sg * s * 0.2, cy - s * 0.14);
            ctx.moveTo(gx - sg * s * 0.02, cy);
            ctx.lineTo(gx + sg * s * 0.2, cy + s * 0.14);
          }
          ctx.stroke();
          doorStep(cx - s * 0.12, cy + hh / 2 + s * 0.25, s * 0.24, s);
        }
        rect(cx - s * 0.12, cy + hh / 2 - s * 0.05, s * 0.24, s * 0.3, '#3a2a1a');
        rect(cx - w * 0.38, cy - hh / 2 - s * 0.5, s * 0.08, s * 0.55, '#5a4228'); // banner pole
        rect(cx - w * 0.38 + s * 0.08, cy - hh / 2 - s * 0.5, s * 0.35, s * 0.25, clanColor((snap.settlements[b.settle - 1] || {}).clan));
        if (fine(s)) rect(cx - w * 0.38 + s * 0.08, cy - hh / 2 - s * 0.5 + s * 0.2, s * 0.35, s * 0.05, 'rgba(0,0,0,0.26)');
        return;
      }
      case 'temple': { // stone platform with columns and a raised centre
        const w = s * 2.2;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#c8c2b2');
        if (fine(s)) {
          stoneCourses(cx - w / 2, cy - w / 2, w, w, s * 1.3, b.id, 0.8); // flagstones
          ctx.fillStyle = 'rgba(0,0,0,0.12)'; // steps down at the front
          for (let k = 1; k <= 3; k++) ctx.fillRect(cx - w / 2, cy + w / 2 - k * s * 0.07, w, Math.max(1, s * 0.015));
        }
        rect(cx - w * 0.3, cy - w * 0.3, w * 0.6, w * 0.6, '#e2dccb');
        if (fine(s)) {
          stoneCourses(cx - w * 0.3, cy - w * 0.3, w * 0.6, w * 0.6, s * 0.9, b.id + 5, 0.6);
          ctx.strokeStyle = 'rgba(0,0,0,0.18)';
          ctx.lineWidth = Math.max(1, s * 0.04);
          ctx.strokeRect(cx - w * 0.3, cy - w * 0.3, w * 0.6, w * 0.6);
          ctx.strokeStyle = 'rgba(255,255,255,0.4)';
          ctx.lineWidth = Math.max(0.6, s * 0.015);
          ctx.beginPath();
          ctx.moveTo(cx - w * 0.3, cy + w * 0.3);
          ctx.lineTo(cx - w * 0.3, cy - w * 0.3);
          ctx.lineTo(cx + w * 0.3, cy - w * 0.3);
          ctx.stroke();
        }
        for (let k = 0; k < 4; k++) {
          const off = -w * 0.42 + k * w * 0.28, cols = [];
          for (const yy of [-w * 0.42, w * 0.42]) cols.push([cx + off, cy + yy]);
          for (const xx of [-w * 0.42, w * 0.42]) cols.push([cx + xx, cy + off]);
          for (const [x, y] of cols) {
            if (fine(s)) {
              circle(x + s * 0.03, y + s * 0.04, s * 0.12, 'rgba(0,0,0,0.26)'); // fluted columns, shaded round
              circle(x, y, s * 0.13, '#d8d2c2');
            }
            circle(x, y, s * 0.1, '#f4efe2');
          }
        }
        circle(cx, cy, s * 0.18, '#d8a84a');
        if (fine(s)) circle(cx - s * 0.05, cy - s * 0.05, s * 0.07, 'rgba(255,240,190,0.7)');
        return;
      }
      case 'market': { // a cluster of striped awnings
        const cols = ['#c8463a', '#3a7ac8', '#d8b03a', '#4aa06a'];
        for (let k = 0; k < 4; k++) {
          const dx = (k % 2 ? 0.5 : -0.5) * s, dy = (k < 2 ? -0.5 : 0.5) * s;
          rect(cx + dx - s * 0.4 + s * 0.1, cy + dy - s * 0.35 + s * 0.12, s * 0.8, s * 0.7, 'rgba(0,0,0,0.25)');
          rect(cx + dx - s * 0.4, cy + dy - s * 0.35, s * 0.8, s * 0.7, cols[(k + b.id) % 4]);
          if (fine(s)) {
            // the canvas in stripes, sagging between its poles (shaded towards the edges), its hem scalloped
            ctx.fillStyle = 'rgba(250,244,230,0.5)';
            for (let j = 0; j < 4; j++) ctx.fillRect(cx + dx - s * 0.4 + (j * 2 + 1) * s * 0.1, cy + dy - s * 0.35, s * 0.1, s * 0.7);
            const g = ctx.createLinearGradient(0, cy + dy - s * 0.35, 0, cy + dy + s * 0.35);
            g.addColorStop(0, 'rgba(255,255,255,0.18)');
            g.addColorStop(0.5, 'rgba(0,0,0,0.04)');
            g.addColorStop(1, 'rgba(0,0,0,0.22)');
            ctx.fillStyle = g;
            ctx.fillRect(cx + dx - s * 0.4, cy + dy - s * 0.35, s * 0.8, s * 0.7);
            ctx.fillStyle = cols[(k + b.id) % 4];
            for (let j = 0; j < 8; j++) {
              ctx.beginPath();
              ctx.arc(cx + dx - s * 0.35 + j * s * 0.1, cy + dy + s * 0.35, s * 0.05, 0, Math.PI);
              ctx.fill();
            }
          }
          rect(cx + dx - s * 0.4, cy + dy - s * 0.05, s * 0.8, s * 0.1, '#f4efe2');
        }
        if (fine(s)) {
          // baskets and crates of goods set out between the stalls
          const G = ['#c8462e', '#d8b03a', '#6a8a3a', '#b88a5a', '#8a4a8a'];
          for (let k = 0; k < 6; k++) {
            const a = h(b.id, 520 + k) * Math.PI * 2, d = s * (0.1 + h(b.id, 530 + k) * 0.12), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
            circle(x, y, s * 0.075, '#7a5a34');
            circle(x, y, s * 0.055, G[(b.id + k) % 5]);
          }
        }
        return;
      }
      case 'mill': { // mill house with a turning water wheel at its side
        const w = s * 1.3, mx = cx - s * 0.3;
        const wx = mx + w / 2 + s * 0.45, wy = cy, wr = s * 0.55;
        if (S) {
          rect(mx - w / 2 + s * 0.15, cy - w / 2 + s * 0.18, w, w, 'rgba(0,0,0,0.3)');
          rect(mx - w / 2, cy - w / 2, w, w, wall);
          if (fine(s)) {
            // the race the wheel turns in, lined with stone
            rect(wx - s * 0.18, wy - wr * 1.15, s * 0.36, wr * 2.3, '#6e6a62');
            rect(wx - s * 0.12, wy - wr * 1.15, s * 0.24, wr * 2.3, '#3e5a6e');
            ctx.fillStyle = 'rgba(200,225,240,0.35)';
            for (let k = 0; k < 5; k++) ctx.fillRect(wx - s * 0.08 + h(b.id, 540 + k) * s * 0.12, wy - wr + k * wr * 0.45, s * 0.03, s * 0.12);
          }
          roofPitched(mx, cy, w * 0.9, w * 0.9, '#9a7a44', '#7a5e32', 'thatch', b.id, s);
          if (fine(s)) rect(mx + w / 2 - s * 0.02, wy - s * 0.06, s * 0.45, s * 0.12, '#4a3420'); // the axle
        }
        if (L) {
          ctx.strokeStyle = '#5a4228';
          ctx.lineWidth = Math.max(1, s * 0.1);
          ctx.beginPath();
          ctx.arc(wx, wy, wr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = t * 1.5 + (k / 6) * Math.PI * 2;
            ctx.moveTo(wx, wy);
            ctx.lineTo(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr);
          }
          ctx.stroke();
          if (fine(s)) {
            // the paddles round the rim
            ctx.strokeStyle = '#7a5a36';
            ctx.lineWidth = Math.max(1, s * 0.06);
            ctx.beginPath();
            for (let k = 0; k < 12; k++) {
              const a = t * 1.5 + (k / 12) * Math.PI * 2;
              ctx.moveTo(wx + Math.cos(a) * wr * 0.85, wy + Math.sin(a) * wr * 0.85);
              ctx.lineTo(wx + Math.cos(a) * wr * 1.12, wy + Math.sin(a) * wr * 1.12);
            }
            ctx.stroke();
          }
        }
        return;
      }
      case 'windmill': { // a round tower with four sails turning in the wind
        if (S) {
          circle(cx + s * 0.12, cy + s * 0.16, s * 0.5, 'rgba(0,0,0,0.3)');
          circle(cx, cy, s * 0.48, '#c8b48a');
          if (fine(s)) domeBricks(cx, cy, s * 0.48, b.id, s, true);
          circle(cx, cy, s * 0.3, '#8a6a42');
          if (fine(s)) coneThatch(cx, cy, s * 0.3, b.id + 3, s, 'board');
        }
        if (L) {
          ctx.save();
          ctx.translate(cx, cy - s * 0.05);
          ctx.rotate(t * 0.8 + b.id);
          const fs = fine(s);
          for (let k = 0; k < 4; k++) {
            ctx.rotate(Math.PI / 2);
            rect(-s * 0.04, 0, s * 0.08, s * 1.15, '#5a4228');
            rect(s * 0.04, s * 0.3, s * 0.22, s * 0.8, 'rgba(236,228,207,0.85)');
            if (fs) {
              // the lattice under the sailcloth
              ctx.fillStyle = 'rgba(90,66,40,0.5)';
              for (let j = 0; j < 5; j++) ctx.fillRect(s * 0.04, s * (0.32 + j * 0.19), s * 0.22, Math.max(0.6, s * 0.02));
            }
          }
          ctx.restore();
          circle(cx, cy - s * 0.05, s * 0.09, '#3a2a1a');
        }
        return;
      }
      case 'barrow': { // a long grassy mound with a forecourt of great stones at its east end
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.ellipse(cx + s * 0.15, cy + s * 0.2, s * 1.35, s * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = snowyHex('#6e8a48', 0);
        ctx.beginPath();
        ctx.ellipse(cx, cy, s * 1.35, s * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = snowyHex('#87a55a', 10);
        ctx.beginPath();
        ctx.ellipse(cx - s * 0.1, cy - s * 0.12, s * 1.05, s * 0.24, 0, 0, Math.PI * 2);
        ctx.fill();
        for (const [dx, dy] of [[1.3, -0.35], [1.45, 0], [1.3, 0.35]]) {
          rect(cx + dx * s - s * 0.09 + s * 0.05, cy + dy * s - s * 0.14 + s * 0.06, s * 0.18, s * 0.28, 'rgba(0,0,0,0.3)');
          rect(cx + dx * s - s * 0.09, cy + dy * s - s * 0.14, s * 0.18, s * 0.28, '#a9a59a');
        }
        return;
      }
      case 'spring': { // a holy spring: a little pool in a ring of stones, a tree hung with rags, offerings
        circle(cx + s * 0.1, cy + s * 0.12, s * 0.62, 'rgba(0,0,0,0.25)');
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2;
          circle(cx + Math.cos(a) * s * 0.55, cy + Math.sin(a) * s * 0.5, s * 0.13, '#9c978b');
        }
        circle(cx, cy, s * 0.45, '#3e6c8a');
        const sh = 0.5 + 0.5 * Math.sin(t * 2 + b.id);
        circle(cx - s * 0.12, cy - s * 0.1, s * (0.1 + sh * 0.05), 'rgba(190,220,240,0.55)');
        if (b.holy >= 20) for (let k = 0; k < 3; k++) circle(cx + (k - 1) * s * 0.16, cy + s * 0.2, s * 0.05, '#e0c060'); // coins in the water
        // the rag tree
        const tx = cx + s * 0.75, ty = cy - s * 0.55;
        circle(tx + s * 0.1, ty + s * 0.15, s * 0.5, 'rgba(0,0,0,0.25)');
        circle(tx, ty, s * 0.5, '#3f6a34');
        circle(tx - s * 0.12, ty - s * 0.12, s * 0.3, '#4f7d3e');
        const rag = ['#c8463a', '#e8dcc0', '#3a64a8', '#d8b048', '#8a4aa0'];
        for (let k = 0; k < Math.min(5, 2 + Math.floor((b.holy || 0) / 15)); k++) {
          const a = k * 1.3 + 0.4, sw = Math.sin(t * 3 + k) * s * 0.04;
          rect(tx + Math.cos(a) * s * 0.38 - s * 0.04 + sw, ty + Math.sin(a) * s * 0.3, s * 0.08, s * 0.2, rag[k]);
        }
        return;
      }
      case 'tomb': { // a prophet's tomb: a small white domed shrine with a dark doorway
        shadow(s * 1.3, s * 1.3);
        rect(cx - s * 0.65, cy - s * 0.65, s * 1.3, s * 1.3, '#e2dccb');
        circle(cx, cy - s * 0.05, s * 0.52, '#f2ede0');
        circle(cx - s * 0.12, cy - s * 0.17, s * 0.22, '#fbf8ef');
        circle(cx, cy - s * 0.05, s * 0.1, '#c8a84a');
        rect(cx - s * 0.16, cy + s * 0.36, s * 0.32, s * 0.29, '#4a3a2a');
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = lw;
        ctx.strokeRect(cx - s * 0.65, cy - s * 0.65, s * 1.3, s * 1.3);
        return;
      }
      case 'memorial': // a cairn, post, stone, statue or column for something that happened (culture-art.js)
        if (b.mem) CultureArt.monument(ctx, b.mem, cx, cy, s, b.id);
        return;
      case 'mound': { // a chief's round barrow, ringed by its ditch
        ctx.strokeStyle = 'rgba(60,50,30,0.35)';
        ctx.lineWidth = Math.max(1, s * 0.1);
        ctx.beginPath();
        ctx.arc(cx, cy, s * 1.05, 0, Math.PI * 2);
        ctx.stroke();
        circle(cx + s * 0.14, cy + s * 0.18, s * 0.85, 'rgba(0,0,0,0.25)');
        circle(cx, cy, s * 0.85, snowyHex('#6e8a48', 0));
        circle(cx - s * 0.18, cy - s * 0.2, s * 0.45, snowyHex('#87a55a', 10));
        return;
      }
      case 'henge': { // a bank and ditch round a great ring of standing stones, lintels across some, an altar stone
        ctx.strokeStyle = 'rgba(70,62,40,0.45)'; // the ditch
        ctx.lineWidth = Math.max(1, s * 0.12);
        ctx.beginPath();
        ctx.arc(cx, cy, s * 1.42, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(150,160,95,0.75)'; // the grassed bank
        ctx.lineWidth = Math.max(1, s * 0.2);
        ctx.beginPath();
        ctx.arc(cx, cy, s * 1.6, 0, Math.PI * 2);
        ctx.stroke();
        const n = 12;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const px = cx + Math.cos(a) * s * 1.05, py = cy + Math.sin(a) * s * 1.05;
          rect(px - s * 0.12 + s * 0.08, py - s * 0.22 + s * 0.1, s * 0.24, s * 0.4, 'rgba(0,0,0,0.35)');
          rect(px - s * 0.12, py - s * 0.22, s * 0.24, s * 0.4, '#8f8a7e');
          rect(px - s * 0.12, py - s * 0.22, s * 0.24, s * 0.1, '#aaa497');
          if (k % 3 === 0) { // a lintel to the next stone
            const a2 = ((k + 1) / n) * Math.PI * 2, qx = cx + Math.cos(a2) * s * 1.05, qy = cy + Math.sin(a2) * s * 1.05;
            ctx.strokeStyle = '#7d786c';
            ctx.lineWidth = Math.max(1, s * 0.12);
            ctx.beginPath();
            ctx.moveTo(px, py - s * 0.2);
            ctx.lineTo(qx, qy - s * 0.2);
            ctx.stroke();
          }
        }
        rect(cx - s * 0.26 + s * 0.06, cy - s * 0.1 + s * 0.06, s * 0.52, s * 0.2, 'rgba(0,0,0,0.3)');
        rect(cx - s * 0.26, cy - s * 0.1, s * 0.52, s * 0.2, '#8f8a7e');
        return;
      }
      case 'monastery': { // a cloister round a green garth, the church along one side, a bell tower
        const w = s * 2.4;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#b8ae98');
        if (fine(s)) stoneCourses(cx - w / 2, cy - w / 2, w, w, s * 1.1, b.id, 0.7);
        rect(cx - w * 0.3, cy - w * 0.18, w * 0.6, w * 0.52, '#6f8f48');
        if (fine(s)) {
          // the cloister walk round the garth, its arcade of pillars, paths crossing the grass to the well
          ctx.strokeStyle = 'rgba(0,0,0,0.2)';
          ctx.lineWidth = Math.max(1, s * 0.05);
          ctx.strokeRect(cx - w * 0.3, cy - w * 0.18, w * 0.6, w * 0.52);
          ctx.fillStyle = 'rgba(220,210,180,0.75)';
          ctx.fillRect(cx - s * 0.04, cy - w * 0.18, s * 0.08, w * 0.52);
          ctx.fillRect(cx - w * 0.3, cy + w * 0.08 - s * 0.04, w * 0.6, s * 0.08);
          ctx.fillStyle = '#e2dccb';
          for (let k = 0; k <= 8; k++) for (const [x, y] of [[cx - w * 0.3 + (k * w * 0.6) / 8, cy - w * 0.18], [cx - w * 0.3 + (k * w * 0.6) / 8, cy + w * 0.34]]) ctx.fillRect(x - s * 0.03, y - s * 0.03, s * 0.06, s * 0.06);
          for (let k = 0; k <= 7; k++) for (const x of [cx - w * 0.3, cx + w * 0.3]) ctx.fillRect(x - s * 0.03, cy - w * 0.18 + (k * w * 0.52) / 7 - s * 0.03, s * 0.06, s * 0.06);
        }
        circle(cx, cy + w * 0.08, s * 0.14, '#8d8a82');
        if (fine(s)) circle(cx, cy + w * 0.08, s * 0.08, '#2a3a48');
        roofPitched(cx, cy - w * 0.36, w * 0.98, w * 0.26, '#8a5a3c', '#6a4430', 'tile', b.id, s);
        rect(cx + w * 0.34, cy - w * 0.5, w * 0.16, w * 0.2, '#9c968b');
        if (fine(s)) pyramidRoof(cx + w * 0.42, cy - w * 0.4, w * 0.16, w * 0.2, '#7a7e86', '#5a5e66', 'slate', b.id + 9, s);
        circle(cx + w * 0.42, cy - w * 0.4, s * 0.08, '#d8a84a');
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.lineWidth = lw;
        ctx.strokeRect(cx - w / 2, cy - w / 2, w, w);
        return;
      }
      case 'castle': { // a curtain wall with round towers at the corners, a square keep, the ruler's banner
        const w = s * 2.6, tw = s * 0.34, fs = fine(s);
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#8d8a82');
        if (fs) stoneCourses(cx - w / 2, cy - w / 2, w, w, s * 0.9, b.id);
        rect(cx - w / 2 + s * 0.22, cy - w / 2 + s * 0.22, w - s * 0.44, w - s * 0.44, '#a49c88'); // the bailey
        if (fs) {
          // the bailey trodden to bare earth and gravel, the wall-walk's inner edge in shadow, lean-to sheds against the wall
          for (let k = 0; k < 40; k++) circle(cx + (h(b.id, 600 + k) - 0.5) * (w - s * 0.5), cy + (h(b.id, 650 + k) - 0.5) * (w - s * 0.5), s * (0.015 + h(b.id, 700 + k) * 0.03), k % 2 ? 'rgba(90,80,64,0.35)' : 'rgba(220,210,190,0.35)');
          ctx.fillStyle = 'rgba(0,0,0,0.2)';
          ctx.fillRect(cx - w / 2 + s * 0.22, cy - w / 2 + s * 0.22, w - s * 0.44, s * 0.07);
          ctx.fillRect(cx - w / 2 + s * 0.22, cy - w / 2 + s * 0.22, s * 0.07, w - s * 0.44);
          for (const [sx2, sy2, sw, sh] of [[-0.95, -0.95, 0.5, 0.25], [0.5, -0.95, 0.45, 0.25], [-0.95, 0.5, 0.25, 0.45]]) roofPitched(cx + (sx2 + sw / 2) * s, cy + (sy2 + sh / 2) * s, sw * s, sh * s, '#8a5a3c', '#6a4430', 'tile', b.id + sx2 * 10, s);
        }
        for (let k = 0; k < 10; k++) for (const [ex, ey] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          const f = -0.4 + (k / 9) * 0.8;
          rect(cx + (ex ? ex * w * 0.5 : f * w) - s * 0.05, cy + (ey ? ey * w * 0.5 : f * w) - s * 0.05, s * 0.1, s * 0.1, '#6e6b64');
          if (fs) rect(cx + (ex ? ex * w * 0.5 : f * w) - s * 0.05, cy + (ey ? ey * w * 0.5 : f * w) - s * 0.05, s * 0.1, s * 0.03, 'rgba(255,255,255,0.22)');
        }
        for (const [ex, ey] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          circle(cx + ex * w * 0.5 + s * 0.06, cy + ey * w * 0.5 + s * 0.08, tw, 'rgba(0,0,0,0.3)');
          circle(cx + ex * w * 0.5, cy + ey * w * 0.5, tw, '#9c968b');
          if (fs) {
            domeBricks(cx + ex * w * 0.5, cy + ey * w * 0.5, tw, b.id + ex * 3 + ey, s, true);
            coneThatch(cx + ex * w * 0.5, cy + ey * w * 0.5, tw * 0.8, b.id + ex * 5 + ey, s, 'slate');
          } else circle(cx + ex * w * 0.5, cy + ey * w * 0.5, tw * 0.55, '#6e6b64');
        }
        rect(cx - s * 0.62 + s * 0.12, cy - s * 0.62 + s * 0.15, s * 1.24, s * 1.24, 'rgba(0,0,0,0.3)');
        rect(cx - s * 0.62, cy - s * 0.62, s * 1.24, s * 1.24, '#7d7a72');
        if (fs) {
          stoneCourses(cx - s * 0.62, cy - s * 0.62, s * 1.24, s * 1.24, s * 0.8, b.id + 2);
          pyramidRoof(cx, cy, s * 0.9, s * 0.9, '#7a7e86', '#5a5e66', 'lead', b.id + 4, s);
          ctx.fillStyle = '#6e6b64'; // the keep's battlements
          for (let k = 0; k < 6; k++) for (const [ex, ey] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            const f = -0.52 + (k / 5) * 1.04;
            ctx.fillRect(cx + (ex ? ex * 0.56 : f) * s - s * 0.04, cy + (ey ? ey * 0.56 : f) * s - s * 0.04, s * 0.08, s * 0.08);
          }
        } else rect(cx - s * 0.45, cy - s * 0.45, s * 0.9, s * 0.9, '#6a675f');
        rect(cx - s * 0.18, cy + w / 2 - s * 0.12, s * 0.36, s * 0.24, '#3a2a1a'); // the gate
        if (fs) {
          ctx.strokeStyle = 'rgba(160,150,130,0.7)'; // the portcullis
          ctx.lineWidth = Math.max(0.6, s * 0.015);
          ctx.beginPath();
          for (let k = 1; k < 5; k++) {
            ctx.moveTo(cx - s * 0.18 + k * s * 0.072, cy + w / 2 - s * 0.12);
            ctx.lineTo(cx - s * 0.18 + k * s * 0.072, cy + w / 2 + s * 0.12);
          }
          ctx.stroke();
        }
        rect(cx - s * 0.03, cy - s * 1.05, s * 0.06, s * 0.6, '#3a2a1a');
        rect(cx + s * 0.03, cy - s * 1.05, s * 0.42, s * 0.26, clanColor((snap.settlements[b.settle - 1] || {}).clan));
        return;
      }
      case 'guildhall': { // a tall timber-framed hall with the guild's sign hung out
        const w = s * 2.2, hh = s * 1.45;
        shadow(w, hh);
        rect(cx - w / 2, cy - hh / 2, w, hh, '#e4d8b8');
        ctx.strokeStyle = '#4a3420';
        ctx.lineWidth = Math.max(1, s * 0.07);
        ctx.strokeRect(cx - w / 2, cy - hh / 2, w, hh);
        for (let k = 1; k < 5; k++) {
          ctx.beginPath();
          ctx.moveTo(cx - w / 2 + (k * w) / 5, cy - hh / 2);
          ctx.lineTo(cx - w / 2 + (k * w) / 5, cy + hh / 2);
          ctx.stroke();
        }
        if (fine(s)) {
          // braces across the panels and leaded windows in the jettied front showing under the eaves
          ctx.lineWidth = Math.max(1, s * 0.045);
          ctx.beginPath();
          for (let k = 0; k < 5; k++) {
            const x0 = cx - w / 2 + (k * w) / 5, y0 = cy + hh * 0.23, sg = k % 2 ? 1 : -1;
            ctx.moveTo(x0 + (sg > 0 ? 0 : w / 5), y0);
            ctx.lineTo(x0 + (sg > 0 ? w / 5 : 0), cy + hh / 2);
          }
          ctx.stroke();
          for (let k = 0; k < 5; k++) {
            const x0 = cx - w / 2 + ((k + 0.5) * w) / 5;
            rect(x0 - s * 0.09, cy + hh * 0.3, s * 0.18, s * 0.12, '#2a3038');
            rect(x0 - s * 0.09, cy + hh * 0.3, s * 0.18, s * 0.025, 'rgba(200,220,240,0.4)');
            rect(x0 - s * 0.005, cy + hh * 0.3, s * 0.01, s * 0.12, '#4a3420');
          }
        }
        roofPitched(cx, cy - hh * 0.12, w * 0.96, hh * 0.7, '#7a3a2a', '#5a2a1e', 'tile', b.id, s);
        if (fine(s)) chimney(cx - w * 0.3, cy - hh * 0.12, s * 0.2, true, s);
        rect(cx + w * 0.5, cy + hh * 0.1, s * 0.3, s * 0.06, '#3a2a1a');
        circle(cx + w * 0.5 + s * 0.26, cy + hh * 0.1 + s * 0.2, s * 0.15, '#d8a84a');
        return;
      }
      case 'university': { // a stone quadrangle under slate, a lawn with crossing paths, a gate tower
        const w = s * 2.6, fs = fine(s);
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#a8956e');
        if (fs) courtRoof(cx, cy, w, w * 0.6, '#9a907e', '#7a7060', 'slate', b.id, s);
        rect(cx - w * 0.3, cy - w * 0.3, w * 0.6, w * 0.6, '#7a9a4a');
        if (fs) {
          ctx.fillStyle = 'rgba(40,60,20,0.2)'; // the lawn mown in stripes
          for (let k = 0; k < 6; k += 2) ctx.fillRect(cx - w * 0.3 + (k * w * 0.6) / 6, cy - w * 0.3, (w * 0.6) / 6, w * 0.6);
        }
        ctx.strokeStyle = 'rgba(240,232,210,0.7)';
        ctx.lineWidth = Math.max(1, s * 0.06);
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.3, cy);
        ctx.lineTo(cx + w * 0.3, cy);
        ctx.moveTo(cx, cy - w * 0.3);
        ctx.lineTo(cx, cy + w * 0.3);
        ctx.stroke();
        rect(cx - s * 0.32, cy + w / 2 - s * 0.5, s * 0.64, s * 0.64, '#8a7650');
        if (fs) {
          stoneCourses(cx - s * 0.32, cy + w / 2 - s * 0.5, s * 0.64, s * 0.64, s * 0.7, b.id + 1);
          ctx.fillStyle = '#6a5a3a'; // the gate tower's battlements
          for (let k = 0; k < 4; k++) for (const yy of [-0.5, 0.1]) ctx.fillRect(cx - s * 0.3 + k * s * 0.18, cy + w / 2 + yy * s, s * 0.08, s * 0.06);
        }
        circle(cx, cy + w / 2 - s * 0.18, s * 0.16, '#3a2a1a');
        for (const ex of [-1, 1]) {
          circle(cx + ex * w * 0.42, cy - w * 0.42, s * 0.16, '#6a5a3a');
          if (fs) coneThatch(cx + ex * w * 0.42, cy - w * 0.42, s * 0.16, b.id + ex, s, 'slate');
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = lw;
        ctx.strokeRect(cx - w / 2, cy - w / 2, w, w);
        return;
      }
      case 'cathedral': { // a cross of nave and transepts under grey lead, a great tower and a rose window
        const L = s * 2.9, nw = s * 0.95, tl = s * 2.0, fs = fine(s);
        rect(cx - L / 2 + s * 0.15, cy - nw / 2 + s * 0.18, L, nw, 'rgba(0,0,0,0.3)');
        rect(cx + s * 0.15 - nw / 2 + s * 0.15, cy - tl / 2 + s * 0.18, nw, tl, 'rgba(0,0,0,0.3)');
        rect(cx - L / 2, cy - nw / 2, L, nw, '#c8c2b2');
        rect(cx + s * 0.15 - nw / 2, cy - tl / 2, nw, tl, '#c8c2b2');
        if (fs) {
          // buttresses standing out along the nave walls between the windows
          for (let k = 1; k < 9; k++) {
            const x = cx - L / 2 + (k * L) / 9;
            if (Math.abs(x - cx - s * 0.15) < nw * 0.6) continue;
            for (const sg of [-1, 1]) rect(x - s * 0.05 + s * 0.03, cy + sg * nw / 2 - (sg < 0 ? s * 0.12 : 0) + s * 0.04, s * 0.1, s * 0.12, 'rgba(0,0,0,0.26)');
          }
          ctx.fillStyle = '#b0aa9a';
          for (let k = 1; k < 9; k++) {
            const x = cx - L / 2 + (k * L) / 9;
            if (Math.abs(x - cx - s * 0.15) < nw * 0.6) continue;
            for (const sg of [-1, 1]) ctx.fillRect(x - s * 0.05, cy + sg * nw / 2 - (sg < 0 ? s * 0.12 : 0), s * 0.1, s * 0.12);
          }
        }
        roofPitched(cx, cy, L * 0.98, nw * 0.9, '#7f8a92', '#5f6a72', 'lead', b.id, s);
        roofPitched(cx + s * 0.15, cy, nw * 0.9, tl * 0.98, '#7f8a92', '#5f6a72', 'lead', b.id + 1, s);
        circle(cx + L / 2 - s * 0.08, cy, nw * 0.46, '#b8b2a2'); // the round east end
        if (fs) coneThatch(cx + L / 2 - s * 0.08, cy, nw * 0.4, b.id + 2, s, 'lead');
        rect(cx - L / 2 - s * 0.2, cy - s * 0.5, s * 0.8, s * 1.0, '#b0aa9a'); // the west tower
        if (fs) {
          stoneCourses(cx - L / 2 - s * 0.2, cy - s * 0.5, s * 0.8, s * 1.0, s * 0.7, b.id + 3);
          ctx.fillStyle = '#9a9484'; // pinnacles at its corners
          for (const [ex, ey] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect(cx - L / 2 + s * 0.2 + ex * s * 0.4 - s * 0.07 - (ex > 0 ? s * 0.0 : 0), cy + ey * s * 0.5 - s * 0.07, s * 0.14, s * 0.14);
        }
        circle(cx - L / 2 + s * 0.2, cy, s * 0.26, '#8d8a82');
        if (fs) coneThatch(cx - L / 2 + s * 0.2, cy, s * 0.26, b.id + 4, s, 'slate');
        circle(cx - L / 2 + s * 0.2, cy, s * 0.1, '#d8a84a');
        circle(cx - L / 2 + s * 0.68, cy, s * 0.16, 'rgba(120,150,210,0.8)'); // the rose window
        if (fs) {
          ctx.strokeStyle = 'rgba(70,62,52,0.8)'; // its tracery
          ctx.lineWidth = Math.max(0.6, s * 0.015);
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            ctx.moveTo(cx - L / 2 + s * 0.68, cy);
            ctx.lineTo(cx - L / 2 + s * 0.68 + Math.cos(a) * s * 0.16, cy + Math.sin(a) * s * 0.16);
          }
          ctx.moveTo(cx - L / 2 + s * 0.68 + s * 0.16, cy);
          ctx.arc(cx - L / 2 + s * 0.68, cy, s * 0.16, 0, Math.PI * 2);
          ctx.moveTo(cx - L / 2 + s * 0.68 + s * 0.07, cy);
          ctx.arc(cx - L / 2 + s * 0.68, cy, s * 0.07, 0, Math.PI * 2);
          ctx.stroke();
        }
        return;
      }
      case 'school': { // courtyard building, its ranges under tiles round a yard with a tree
        const w = s * 2;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#8a4a36');
        if (fine(s)) courtRoof(cx, cy, w, w * 0.56, '#a0543c', '#7a3a2a', 'tile', b.id, s);
        rect(cx - w * 0.28, cy - w * 0.28, w * 0.56, w * 0.56, '#7a9a4a'); // yard
        circle(cx, cy, s * 0.2, '#5a7a3a');
        if (fine(s)) {
          circle(cx - s * 0.06, cy - s * 0.06, s * 0.12, '#6e9048');
          doorStep(cx - s * 0.12, cy + w / 2 + s * 0.01, s * 0.24, s);
          rect(cx - s * 0.12, cy + w / 2 - s * 0.1, s * 0.24, s * 0.12, '#3a2a1a');
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = lw;
        ctx.strokeRect(cx - w / 2, cy - w / 2, w, w);
        return;
      }
    }
    drawHome(b.style, cx, cy, s, b.id);
  }

  // Which way a town home faces: towards the nearest street or the square. Worked out once per home and plan.
  const STREET_HW = [0.425, 0.5]; // half the drawn width of a lane and of a main street, in tiles
  const faceCache = new Map();
  function segsOf(pl) {
    if (pl._segs) return pl._segs;
    const out = [];
    pl.lines.forEach((l, k) => {
      for (let i = 0; i + 1 < l.length; i++) out.push([l[i][0], l[i][1], l[i + 1][0], l[i + 1][1], STREET_HW[k < (pl.wide || 0) ? 1 : 0]]);
    });
    return (pl._segs = out);
  }
  function facing(st, pl, x, y) {
    const dx = x - st.x, dy = y - st.y, d = Math.hypot(dx, dy) || 1;
    if (d > pl.R + 1.2) return null; // outskirts keep their own look
    const key = `${x},${y}|${pl.key}`;
    if (faceCache.has(key)) return faceCache.get(key);
    let best = d - pl.sq, hw = 0.2, fx = -dx / d, fy = -dy / d; // the square: face the centre
    for (const [x1, y1, x2, y2, w] of segsOf(pl)) {
      const vx = x2 - x1, vy = y2 - y1, l = vx * vx + vy * vy;
      const t = l ? Math.max(0, Math.min(1, ((x - x1) * vx + (y - y1) * vy) / l)) : 0;
      const px = x1 + vx * t, py = y1 + vy * t, g = Math.hypot(x - px, y - py);
      if (g < best && g > 0.01) {
        best = g;
        hw = w;
        fx = (px - x) / g;
        fy = (py - y) / g;
      }
    }
    // too far from any street to face one
    const r = best > 2.5 ? null : { r: Math.atan2(fy, fx) - Math.PI / 2, fx, fy, best, hw };
    if (faceCache.size > 20000) faceCache.clear();
    faceCache.set(key, r);
    return r;
  }

  // ---- every building drawn inside its own plot ----
  // Houses are drawn bigger than a tile and turned to face their street, so left alone they would
  // overlap each other and spill over streets and roads. Whenever the buildings, plans or roads change,
  // each building is given its drawn place: where it would like to stand first (set back from its street
  // in line with its neighbours), then back on its own tile, then turned square, and only then a little
  // smaller, until it touches no street, road or other building. Big public buildings go first, then the
  // homes nearest a street, then the rest; then the yards behind the homes, where there is room.
  const FIT_CELL = 4;
  const fit = { staticKey: null, snap: null, at: new Map(), yards: new Map(), sets: new Map(), oldRuns: new Map(), ver: 0, miss: 0, ms: 0, grid: new Map() };
  const HOME_W = [0.72, 0.94, 0.98];
  // half width, half depth and the shift of the drawn middle (all in tiles) of each public building
  const CIVIC_BOX = {
    well: [0.7, 0.62, 0, 0], shrine: [0.93, 0.93, 0, 0], granary: [0.76, 0.76, 0, 0], kiln: [0.7, 0.7, 0, 0],
    forge: [0.85, 0.85, 0, 0], hall: [1.4, 1.125, 0, -0.125], temple: [1.1, 1.1, 0, 0], market: [0.9, 0.85, 0, 0],
    mill: [1.175, 0.68, 0.225, 0], school: [1.0, 1.0, 0, 0],
    windmill: [0.7, 0.7, 0, 0], monastery: [1.3, 1.3, 0, 0], castle: [1.4, 1.4, 0, 0], guildhall: [1.15, 0.8, 0, 0], university: [1.35, 1.35, 0, 0], cathedral: [1.45, 1.05, 0, 0],
  };
  // a village home at full size, by how it is built (a flat-roofed mud house has its front wall below)
  const HUT_BOX = { hide: [0.85, 0.85, 0, 0], mud: [0.7225, 0.8375, 0, 0.115], stone: [0.765, 0.7725, 0, 0.135] };
  const FIT_K = [1, 0.9, 0.8, 0.7, 0.6, 0.5];
  let fitStamp = 0;
  function obb(px, py, rot, b, k) {
    const c = Math.cos(rot), sn = Math.sin(rot);
    return { x: px + (b[2] * c - b[3] * sn) * k, y: py + (b[2] * sn + b[3] * c) * k, c, s: sn, hx: b[0] * k, hy: b[1] * k, q: 0 };
  }
  function obbHit(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const ax = [a.c, a.s, -a.s, a.c, b.c, b.s, -b.s, b.c];
    for (let i = 0; i < 8; i += 2) {
      const ux = ax[i], uy = ax[i + 1];
      const ra = a.hx * Math.abs(a.c * ux + a.s * uy) + a.hy * Math.abs(-a.s * ux + a.c * uy);
      const rb = b.hx * Math.abs(b.c * ux + b.s * uy) + b.hy * Math.abs(-b.s * ux + b.c * uy);
      if (Math.abs(dx * ux + dy * uy) >= ra + rb - 0.005) return false;
    }
    return true;
  }
  // how far a box is from a line (0 when the line crosses it); the box is centred at 0,0, unturned
  function segAabb(ax, ay, bx, by, hx, hy) {
    let t0 = 0, t1 = 1, hit = true;
    const P = [ax - bx, bx - ax, ay - by, by - ay], Q = [ax + hx, hx - ax, ay + hy, hy - ay];
    for (let i = 0; i < 4 && hit; i++) {
      if (P[i] === 0) {
        if (Q[i] < 0) hit = false;
      } else {
        const r = Q[i] / P[i];
        if (P[i] < 0) {
          if (r > t1) hit = false;
          else if (r > t0) t0 = r;
        } else if (r < t0) hit = false;
        else if (r < t1) t1 = r;
      }
    }
    if (hit) return 0;
    const pb = (px, py) => Math.hypot(Math.max(Math.abs(px) - hx, 0), Math.max(Math.abs(py) - hy, 0));
    let d = Math.min(pb(ax, ay), pb(bx, by));
    for (const [cx, cy] of [[hx, hy], [-hx, hy], [hx, -hy], [-hx, -hy]]) d = Math.min(d, segDistXY(cx, cy, ax, ay, bx, by));
    return d;
  }
  const toLocal = (o, x, y) => [(x - o.x) * o.c + (y - o.y) * o.s, -(x - o.x) * o.s + (y - o.y) * o.c];
  function gridAdd(o, x0, y0, x1, y1) {
    o.cells = [];
    for (let gy = Math.floor(y0 / FIT_CELL); gy <= Math.floor(y1 / FIT_CELL); gy++)
      for (let gx = Math.floor(x0 / FIT_CELL); gx <= Math.floor(x1 / FIT_CELL); gx++) {
        const k = gy * 1000 + gx;
        let a = fit.grid.get(k);
        if (!a) fit.grid.set(k, (a = []));
        a.push(o);
        o.cells.push(k);
      }
  }
  function gridDrop(o) {
    for (const k of o.cells) {
      const a = fit.grid.get(k);
      const i = a ? a.indexOf(o) : -1;
      if (i >= 0) a.splice(i, 1);
    }
  }
  const reach = (o) => Math.hypot(o.hx, o.hy);
  function putSeg(g) {
    gridAdd({ seg: g, q: 0 }, Math.min(g[0], g[2]) - g[4], Math.min(g[1], g[3]) - g[4], Math.max(g[0], g[2]) + g[4], Math.max(g[1], g[3]) + g[4]);
  }
  function near(x, y, r, fn) {
    const stamp = ++fitStamp;
    for (let gy = Math.floor((y - r) / FIT_CELL); gy <= Math.floor((y + r) / FIT_CELL); gy++)
      for (let gx = Math.floor((x - r) / FIT_CELL); gx <= Math.floor((x + r) / FIT_CELL); gx++) {
        const a = fit.grid.get(gy * 1000 + gx);
        if (!a) continue;
        for (const o of a) {
          if (o.q === stamp) continue;
          o.q = stamp;
          if (fn(o)) return true;
        }
      }
    return false;
  }
  // does this box touch a street, a road, the square or a building already placed?
  function clashes(B) {
    return near(B.x, B.y, reach(B), (o) => {
      if (o.seg) {
        const g = o.seg, [ax, ay] = toLocal(B, g[0], g[1]), [bx, by] = toLocal(B, g[2], g[3]);
        return segAabb(ax, ay, bx, by, B.hx, B.hy) < g[4] + 0.02;
      }
      if (o.ring) {
        const [lx, ly] = toLocal(B, o.x, o.y);
        return Math.hypot(Math.max(Math.abs(lx) - B.hx, 0), Math.max(Math.abs(ly) - B.hy, 0)) < o.ring + 0.02;
      }
      return obbHit(B, o);
    });
  }
  // the way from the nearest street or road towards this point (to step a building back from it)
  function awayFrom(x, y) {
    let best = 2.5, dir = null;
    near(x, y, 2.5, (o) => {
      if (!o.seg) return false;
      const g = o.seg, vx = g[2] - g[0], vy = g[3] - g[1], l = vx * vx + vy * vy;
      const t = l ? Math.max(0, Math.min(1, ((x - g[0]) * vx + (y - g[1]) * vy) / l)) : 0;
      const px = g[0] + vx * t, py = g[1] + vy * t, d = Math.hypot(x - px, y - py) - g[4];
      if (d < best && Math.hypot(x - px, y - py) > 0.01) {
        best = d;
        dir = [(x - px) / Math.hypot(x - px, y - py), (y - py) / Math.hypot(x - px, y - py)];
      }
      return false;
    });
    return dir;
  }
  // the part of a road that has been built (and so is drawn), as segments
  function roadSegs(r) {
    const out = [], A = r.f * r.len;
    let d = 0;
    for (let i = 0; i + 1 < r.pts.length && d < A; i++) {
      const [x1, y1] = r.pts[i], [x2, y2] = r.pts[i + 1], l = Math.hypot(x2 - x1, y2 - y1);
      const t1 = l > 0 ? Math.min(1, (A - d) / l) : 1;
      out.push([x1, y1, x1 + (x2 - x1) * t1, y1 + (y2 - y1) * t1, 0.25]);
      d += l;
    }
    return out;
  }
  // streets, squares and roads change seldom; a settlement's buildings change often, and only that
  // settlement is fitted again
  function staticKey() {
    let p = '';
    for (const st of snap.settlements) {
      const r = st.road && st.road.pts;
      p += (st.plan && st.pop ? st.plan.key : '-') + (r ? `${r.length}:${r[0]}:${r[r.length - 1]}` : '') + ';';
    }
    return p;
  }
  function settleSig(list) {
    let k = list.length;
    for (const b of list) k = (Math.imul(k, 31) + b.id * 3 + b.x * 7919 + b.y * 104729 + (b.w || 0) * 17 + (b.built ? 5 : 0) + (b.yard ? b.yard[0] * 13 + b.yard[1] * 29 + 1 : 0) + (b.style === 'stone' ? 41 : b.style === 'mud' ? 83 : 0)) | 0;
    return k;
  }
  function ensureFit() {
    if (!snap || fit.snap === snap) return;
    fit.snap = snap;
    const t0 = performance.now();
    const by = new Map();
    for (const b of snap.buildings) {
      let a = by.get(b.settle);
      if (!a) by.set(b.settle, (a = []));
      a.push(b);
    }
    const dirty = new Set();
    const sk = staticKey();
    if (sk !== fit.staticKey) {
      // the streets or roads changed: everything is fitted again
      fit.staticKey = sk;
      fit.grid = new Map();
      fit.at = new Map();
      fit.yards = new Map();
      fit.sets = new Map();
      for (const st of snap.settlements) {
        const pl = st.plan;
        if (pl && st.pop) {
          for (const g of segsOf(pl)) putSeg(g);
          const r = pl.sq + 0.2;
          gridAdd({ ring: r, x: st.x, y: st.y, q: 0 }, st.x - r, st.y - r, st.x + r, st.y + r);
        }
        // the whole route of a road, built or not: nothing is built on it
        if (st.road && st.road.pts && st.road.len) for (const g of roadSegs({ pts: st.road.pts, len: st.road.len, f: 1 })) putSeg(g);
      }
      for (const id of by.keys()) dirty.add(id);
    } else {
      for (const [id, list] of by) if ((fit.sets.get(id) || {}).sig !== settleSig(list)) dirty.add(id);
      for (const id of fit.sets.keys()) if (!by.has(id)) dirty.add(id);
    }
    if (!dirty.size) return;
    for (const id of dirty) {
      const old = fit.sets.get(id);
      if (old) {
        for (const o of old.boxes) gridDrop(o);
        for (const bid of old.ids) {
          fit.at.delete(bid);
          fit.yards.delete(bid);
        }
      }
      fit.sets.delete(id);
    }
    const tiles = new Set();
    for (const b of snap.buildings) tiles.add(b.y * world.W + b.x);
    for (const id of [...dirty].sort((p, q) => p - q)) if (by.has(id)) fitSettlement(id, by.get(id), tiles);
    fitOldRoads();
    fit.miss = 0;
    for (const v of fit.sets.values()) fit.miss += v.miss;
    fit.ms = performance.now() - t0;
    fit.runs = (fit.runs || 0) + 1;
  }
  function fitSettlement(sid, list, tiles) {
    const mine = { sig: settleSig(list), boxes: [], ids: list.map((b) => b.id), miss: 0, ver: ++fit.ver };
    fit.sets.set(sid, mine);
    const putBox = (o) => {
      const r = reach(o);
      gridAdd(o, o.x - r, o.y - r, o.x + r, o.y + r);
      mine.boxes.push(o);
    };
    const civic = [], town = [], village = [];
    const taken = (x, y) => tiles.has(y * world.W + x);
    for (const b of list) {
      const st = snap.settlements[b.settle - 1];
      if (b.kind !== 'hut') civic.push(b);
      else {
        const face = st && st.plan && st.pop ? facing(st, st.plan, b.x + 0.5, b.y + 0.5) : null;
        if (face) town.push([b, face]);
        else village.push(b);
      }
    }
    town.sort((a, b) => a[1].best - b[1].best || a[0].id - b[0].id);
    // try each size, each shape and each place in turn; the first that touches nothing is kept
    const place = (b, shapes, posesAt, extra) => {
      for (const k of FIT_K)
        for (const sh of shapes)
          for (const p of posesAt(k, sh)) {
            const B = obb(p[0], p[1], p[2], sh.box, k);
            if (clashes(B)) continue;
            B.id = b.id;
            putBox(B);
            fit.at.set(b.id, { x: p[0], y: p[1], r: p[2], k: k * (extra || 1), box: sh.box, kb: k, wing: !!sh.wing, town: !!sh.town, ox: p[0] - b.x - 0.5, oy: p[1] - b.y - 0.5 });
            return;
          }
      // nowhere it fits (it stands on a street the town has not yet cleared): drawn small on its tile
      mine.miss++;
      const sh = shapes[shapes.length - 1], p = posesAt(0.5, sh)[0], k = 0.5;
      const M = obb(b.x + 0.5, b.y + 0.5, p[2], sh.box, k);
      M.id = b.id;
      putBox(M);
      fit.at.set(b.id, { x: b.x + 0.5, y: b.y + 0.5, r: p[2], k: k * (extra || 1), box: sh.box, kb: k, wing: false, town: !!sh.town, ox: 0, oy: 0, miss: true });
    };
    const stepped = (x, y) => {
      const a = awayFrom(x, y);
      return a ? [[x + a[0] * 0.25, y + a[1] * 0.25], [x + a[0] * 0.5, y + a[1] * 0.5]] : [];
    };
    for (const b of civic.sort((p, q) => p.id - q.id)) {
      const x = b.x + 0.5, y = b.y + 0.5, box = CIVIC_BOX[b.kind] || HUT_BOX[b.style] || HUT_BOX.hide;
      const poses = [[x, y, 0], ...stepped(x, y).map(([a, c]) => [a, c, 0])];
      place(b, [{ box }], () => poses);
    }
    for (const [b, f] of town) {
      const x = b.x + 0.5, y = b.y + 0.5, w = HOME_W[b.w || 0];
      const square = Math.round(f.r / (Math.PI / 2)) * (Math.PI / 2);
      const shapes = [];
      if (b.style === 'hide') shapes.push({ box: [0.53, 0.53, 0, 0], town: true });
      else {
        // a wealthy house has a back wing, where the plot behind it is not someone else's
        if ((b.w || 0) === 2 && !taken(b.x - Math.round(f.fx), b.y - Math.round(f.fy))) shapes.push({ box: [w / 2, w * 0.7, 0, -w * 0.2], town: true, wing: true });
        shapes.push({ box: [w / 2, w / 2, 0, 0], town: true });
      }
      // set back from the street by the street's half width and half the house: a row lines up along it
      // (not into a plot someone else has built on)
      const ax = Math.round(f.fx), ay = Math.round(f.fy);
      const blocked = (ax && taken(b.x + ax, b.y)) || (ay && taken(b.x, b.y + ay)) || ((ax || ay) && taken(b.x + ax, b.y + ay));
      place(b, shapes, (k, sh) => {
        const off = Math.max(-0.3, Math.min(blocked ? 0.05 : 0.5, f.best - (f.hw + (sh.wing ? w / 2 : sh.box[1]) * k + 0.03)));
        return [[x + f.fx * off, y + f.fy * off, f.r], [x, y, f.r], [x, y, square]];
      });
    }
    for (const b of village.sort((p, q) => p.id - q.id)) {
      const x = b.x + 0.5, y = b.y + 0.5;
      let packed = false;
      for (let dy = -1; dy <= 1 && !packed; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && taken(b.x + dx, b.y + dy)) packed = true;
      if (packed) {
        // built wall to wall with a neighbour: drawn as a terraced house filling its own plot
        const w = HOME_W[b.w || 0], box = b.style === 'hide' ? [0.53, 0.53, 0, 0] : [w / 2, w / 2, 0, 0];
        const poses = [[x, y, 0], ...stepped(x, y).map(([a, c]) => [a, c, 0])];
        place(b, [{ box, town: true }], () => poses);
        continue;
      }
      const kw = [0.64, 0.82, 1.02][b.w || 0] + (h(b.id, 42) - 0.5) * 0.1;
      const base = HUT_BOX[b.style] || HUT_BOX.hide, box = base.map((v) => v * kw);
      const jx = (h(b.id, 40) - 0.5) * 0.5, jy = (h(b.id, 41) - 0.5) * 0.5;
      const poses = [[x + jx, y + jy, 0], [x, y, 0], ...stepped(x, y).map(([a, c]) => [a, c, 0])];
      place(b, [{ box }], () => poses, kw);
    }
    // the yards behind town homes, where there is room for one
    for (const b of list) {
      if (!b.yard) continue;
      const f = fit.at.get(b.id), [yx, yy] = b.yard;
      const rot = Math.atan2(yy - b.y, yx - b.x) - Math.PI / 2;
      const poses = [[yx + 0.5 + (f ? f.ox : 0), yy + 0.5 + (f ? f.oy : 0), rot], [yx + 0.5, yy + 0.5, rot]];
      const box = [0.46, 0.46, 0, 0];
      let done = false;
      for (const k of [1, 0.85, 0.7]) {
        for (const p of poses) {
          const B = obb(p[0], p[1], p[2], box, k);
          if (clashes(B)) continue;
          putBox(B);
          fit.yards.set(b.id, { x: p[0], y: p[1], r: p[2], k });
          done = true;
          break;
        }
        if (done) break;
      }
    }
  }
  // an old road going to nothing is no longer kept clear: where a house has been built over it,
  // that stretch is not drawn
  function fitOldRoads() {
    fit.oldRuns = new Map();
    for (const st of snap.settlements) {
      const r = st.oldRoad;
      if (!r || !r.pts || !r.len) continue;
      const runs = [], step = 0.2;
      let from = null, d = 0;
      for (const g of roadSegs(r)) {
        const l = Math.hypot(g[2] - g[0], g[3] - g[1]);
        for (let t = 0; t < l; t += step) {
          const px = g[0] + ((g[2] - g[0]) * t) / l, py = g[1] + ((g[3] - g[1]) * t) / l;
          const under = near(px, py, 2, (o) => {
            if (o.seg || o.ring) return false;
            const [lx, ly] = toLocal(o, px, py);
            return Math.abs(lx) < o.hx + 0.3 && Math.abs(ly) < o.hy + 0.3;
          });
          const f = (d + t) / r.len;
          if (under && from !== null) {
            runs.push([from, f]);
            from = null;
          } else if (!under && from === null) from = f;
        }
        d += l;
      }
      if (from !== null) runs.push([from, 1]);
      fit.oldRuns.set(st.id, runs);
    }
  }
  // tiles a building or yard covers (the gardens and orchards between the streets keep off them)
  function coveredTiles(ids) {
    const out = [];
    const mark = (o) => {
      const r = Math.ceil(reach(o));
      for (let y = Math.floor(o.y) - r; y <= o.y + r; y++)
        for (let x = Math.floor(o.x) - r; x <= o.x + r; x++) if (obbHit(o, { x: x + 0.5, y: y + 0.5, c: 1, s: 0, hx: 0.35, hy: 0.35 })) out.push(y * world.W + x);
    };
    for (const id of ids) {
      const f = fit.at.get(id);
      if (f) mark(obb(f.x, f.y, f.r, f.box, f.kb));
      const y = fit.yards.get(id);
      if (y) mark(obb(y.x, y.y, y.r, [0.46, 0.46, 0, 0], y.k));
    }
    return out;
  }
  // a terraced town home: fills its tile so neighbours join into rows, front wall and door on the street side
  // a hipped roof seen from above, its four slopes lit from the top left: thatch on a cob or timber house
  // (combed in courses along the eaves), red tiles in rows on a stone one; the door shows under the front eave
  function hipRoof(b, w, v, s) {
    const stone = b.style === 'stone', e = w / 2, r = w * (0.12 + 0.12 * h(b.id, 48));
    // a stone house is roofed with clay tiles, or (one in four) with grey slate; others with thatch
    const slate = stone && h(b.id, 61) < 0.25, mat = slate ? 'slate' : stone ? 'tile' : 'thatch', fn = fine(s);
    const base = slate ? [108, 112, 120] : stone ? (b.id % 2 ? [150, 76, 54] : [132, 70, 52]) : [184, 150, 92];
    // snow lies on the slopes in winter, still lit and shaded by the way each one faces (thinner on the steep tiles)
    const sn = Math.min(0.85, snowNow * (stone ? 0.95 : 1.05));
    const col = (d) => {
      const c = [base[0] + v + d, base[1] + v * (stone ? 0.5 : 1) + d, base[2] + (stone ? 0 : v) + d * 0.7];
      if (sn > 0.02) for (let k = 0; k < 3; k++) c[k] = Math.round(mix(c[k], [232, 237, 244][k] + d * 0.6, sn));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    };
    // the walls just show at the front, with the door
    rect(-e, e - w * 0.1, w, w * 0.14, stone ? '#8f8b82' : `rgb(${150 + v},${112 + v},${72 + v})`);
    const dx = -w * 0.08 + (h(b.id, 46) - 0.5) * w * 0.4;
    if (fn) {
      // the front wall: a window or two with shutters either side of the door, and the step before it
      if (stone) stoneCourses(-e, e - w * 0.1, w, w * 0.14, s * 0.55, b.id, 0.8);
      else {
        ctx.fillStyle = 'rgba(70,48,26,0.55)'; // timber framing in the daub
        for (let k = 0; k <= 4; k++) ctx.fillRect(-e + (k * (w - s * 0.03)) / 4, e - w * 0.1, Math.max(1, s * 0.03), w * 0.14);
      }
      const n = (b.w || 0) > 0 ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const wx = dx < 0 ? w * (0.22 + k * 0.17) : -w * (0.22 + k * 0.17);
        shutteredWindow(wx, e - w * 0.06, w * 0.07, w * 0.065, b.id + k * 7);
      }
      doorStep(dx, e + w * 0.035, w * 0.15, s);
    }
    rect(dx, e - w * 0.08, w * 0.15, w * 0.12, '#33241a');
    const faces = [
      [[-e, -e], [e, -e], [r, 0], [-r, 0], 16], // back slope, toward the light
      [[-e, -e], [-r, 0], [-e, e * 0.86], 6], // left
      [[e, -e], [e, e * 0.86], [r, 0], -12], // right
      [[-e, e * 0.86], [-r, 0], [r, 0], [e, e * 0.86], -22], // front, in shade
    ];
    for (const f of faces) {
      ctx.fillStyle = col(f[f.length - 1]);
      ctx.beginPath();
      for (let k = 0; k < f.length - 1; k++) ctx.lineTo(f[k][0], f[k][1]);
      ctx.closePath();
      ctx.fill();
      if (fn) {
        const P = f.slice(0, -1), fall = f === faces[0] ? 0 : f === faces[1] ? 3 : f === faces[2] ? 1 : 2;
        roofFace(P, fall, mat, b.id * 4 + fall, s, 1 - sn * 0.95);
      }
    }
    if (s >= 18 && !fn) {
      // courses of thatch or rows of tiles, running along the eaves of the back and front slopes
      ctx.strokeStyle = stone ? 'rgba(70,30,20,0.28)' : 'rgba(90,64,30,0.22)';
      ctx.lineWidth = Math.max(0.6, s * 0.018);
      ctx.beginPath();
      const n = stone ? 5 : 4;
      for (let k = 1; k < n; k++) {
        const f = k / n, yb = -e + f * e, xb = e - f * (e - r), yf = e * 0.86 - f * e * 0.86, xf = e - f * (e - r);
        ctx.moveTo(-xb, yb);
        ctx.lineTo(xb, yb);
        ctx.moveTo(-xf, yf);
        ctx.lineTo(xf, yf);
      }
      ctx.stroke();
    }
    // the ridge and the hips
    ctx.strokeStyle = stone ? 'rgba(60,28,20,0.55)' : 'rgba(96,70,36,0.55)';
    ctx.lineWidth = Math.max(1, s * 0.035);
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    for (const [a, c] of [[-e, -e], [-e, e * 0.86]]) {
      ctx.moveTo(-r, 0);
      ctx.lineTo(a, c);
      ctx.moveTo(r, 0);
      ctx.lineTo(-a, c);
    }
    ctx.stroke();
    if (fn) ridgeCap([[-r, 0, r, 0], [-r, 0, -e, -e], [r, 0, e, -e], [-r, 0, -e, e * 0.86], [r, 0, e, e * 0.86]], mat, s, 1 - sn * 0.95);
    // a chimney on the ridge where the hearth is (every home whose fire smokes), its flue black with soot
    if (fn && h(b.id, 47) >= 0.3) chimney((h(b.id, 49) - 0.5) * r * 1.6, 0, w * 0.15, stone, s);
    else if (h(b.id, 47) > 0.4) rect((h(b.id, 49) - 0.5) * r * 1.6 - w * 0.05, -w * 0.05, w * 0.1, w * 0.1, stone ? '#6e6a62' : '#5a4430');
  }
  function drawTownHome(b, cx, cy, s, rot, wing) {
    // a poor family's cottage is small; a wealthy family's house fills its plot and has a back wing
    const tier = b.w || 0, w = s * [0.72, 0.94, 0.98][tier], v = Math.round((h(b.id, 43) - 0.5) * 22);
    ctx.save();
    ctx.translate(cx, cy);
    rect(-w / 2 + s * 0.12, -w / 2 + s * 0.16, w, w, 'rgba(0,0,0,0.28)');
    ctx.rotate(rot);
    if (wing) {
      const ww = w * 0.62, wd = w * 0.4;
      rect(-ww / 2 + s * 0.1, -w / 2 - wd + s * 0.12, ww, wd, 'rgba(0,0,0,0.25)');
      rect(-ww / 2, -w / 2 - wd, ww, wd + 1, b.style === 'stone' ? `rgb(${120 + v},${64 + v / 2},48)` : `rgb(${176 + v},${136 + v},${90 + v})`);
      rect(-ww / 2, -w / 2 - wd, ww, Math.max(1, s * 0.05), 'rgba(0,0,0,0.2)');
    }
    if (b.style === 'stone' || b.style === 'mud') hipRoof(b, w, v, s);
    else drawHome('hide', 0, 0, s * 0.62, b.id);
    ctx.restore();
  }

  // The plot behind a town home: a kitchen garden, or the household's workshop, barn or pen,
  // fenced off from its neighbours' plots. It is drawn turned the way the house faces.
  function drawYard(b, s, t) {
    const kind = b.yard[2], f = fit.yards.get(b.id);
    if (!f) return; // no room for one between the house and its neighbours
    const cx = sx(f.x), cy = sy(f.y), u = s;
    const r = (k) => h(b.id, 70 + k);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(f.r); // the yard's back fence is away from the house
    const w = u * 0.92 * f.k;
    rect(-w / 2, -w / 2, w, w, kind === 'garden' ? 'rgba(96,74,44,0.55)' : 'rgba(120,104,72,0.35)');
    // a low fence round three sides
    ctx.strokeStyle = 'rgba(70,52,32,0.85)';
    ctx.lineWidth = Math.max(0.6, u * 0.05);
    ctx.beginPath();
    ctx.moveTo(-w / 2, -w / 2);
    ctx.lineTo(-w / 2, w / 2);
    ctx.lineTo(w / 2, w / 2);
    ctx.lineTo(w / 2, -w / 2);
    ctx.stroke();
    if (u < 7) {
      ctx.restore();
      return;
    }
    switch (kind) {
      case 'court': { // inside the walls: a paved yard with a well or a bench, and a tub of herbs
        for (let k = 0; k < 9; k++) rect(-w * 0.4 + (k % 3) * w * 0.27, -w * 0.4 + Math.floor(k / 3) * w * 0.27, w * 0.24, w * 0.24, k % 2 ? 'rgba(150,140,124,0.7)' : 'rgba(136,126,112,0.7)');
        if (r(2) > 0.5) {
          circle(w * 0.12, w * 0.1, u * 0.16, '#6e6a62');
          circle(w * 0.12, w * 0.1, u * 0.09, '#2a3a4a');
        } else rect(-w * 0.3, w * 0.15, w * 0.45, w * 0.1, '#7a5a3a');
        circle(-w * 0.25, -w * 0.25, u * 0.08, '#5a8a3a');
        break;
      }
      case 'garden': { // beds of greens in rows
        for (let k = 0; k < 4; k++) rect(-w * 0.38, -w * 0.36 + k * w * 0.2, w * 0.76, w * 0.08, k % 2 ? 'rgba(98,140,62,0.95)' : 'rgba(126,160,70,0.95)');
        if (r(1) > 0.6) circle(w * 0.25, w * 0.25, u * 0.16, '#4f7a3a');
        break;
      }
      case 'barn': { // a timber barn and a stack of hay
        rect(-w * 0.4, -w * 0.38, w * 0.56, w * 0.5, '#6e4a2c');
        rect(-w * 0.4, -w * 0.14, w * 0.56, Math.max(1, u * 0.04), 'rgba(0,0,0,0.3)');
        circle(w * 0.26, w * 0.22, u * 0.16, '#c9a84e');
        break;
      }
      case 'pen': { // a sty or a fold, with two or three beasts and straw underfoot
        rect(-w * 0.36, -w * 0.36, w * 0.72, w * 0.72, 'rgba(186,160,98,0.35)');
        ctx.strokeStyle = 'rgba(110,84,52,0.9)';
        ctx.strokeRect(-w * 0.36, -w * 0.36, w * 0.72, w * 0.72);
        const st = snap.settlements[b.settle - 1], kind = r(1) < 0.45 ? 'pig' : st && knows(st.clan, 'weaving') ? 'sheep' : 'goat';
        for (let k = 0; k < 3; k++) {
          const graze = Math.sin(t * 0.5 + b.id + k * 2) > 0 ? 1 : 0;
          drawAnimal(kind, { coat: Math.floor(r(k + 5) * 4) }, w * (k === 2 ? 0.16 : -0.14), w * (k - 1) * 0.22, u * f.k * 0.62, (k === 1 ? Math.PI : 0) + (r(k + 8) - 0.5) * 0.7, { graze, flat: true });
        }
        break;
      }
      case 'woodpile': { // stacked logs and a chopping block
        for (let k = 0; k < 3; k++) for (let j = 0; j < 4 - k; j++) circle(-w * 0.3 + j * u * 0.15 + k * u * 0.07, w * 0.25 - k * u * 0.13, u * 0.075, k % 2 ? '#8a6238' : '#9c7244');
        circle(w * 0.22, -w * 0.2, u * 0.1, '#6e4e2e');
        break;
      }
      case 'forge': { // a smithy shed with the hearth glowing
        rect(-w * 0.38, -w * 0.38, w * 0.6, w * 0.5, '#3e3a36');
        circle(-w * 0.08, -w * 0.13, u * 0.09, `rgba(255,${140 + Math.floor(60 * Math.sin(t * 5 + b.id))},40,0.9)`);
        rect(w * 0.18, w * 0.15, w * 0.16, w * 0.1, '#55524e'); // anvil
        break;
      }
      case 'kiln': { // a clay kiln and pots set out to dry
        circle(-w * 0.12, -w * 0.1, u * 0.24, '#a8644a');
        circle(-w * 0.12, -w * 0.1, u * 0.08, '#3a2418');
        for (let k = 0; k < 3; k++) circle(w * 0.18 + (k % 2) * u * 0.14, w * 0.12 + k * u * 0.1, u * 0.065, '#b87a52');
        break;
      }
      case 'loom': { // a shed and cloth hung out on lines
        rect(-w * 0.38, -w * 0.38, w * 0.4, w * 0.4, '#7a5a3c');
        const cols = ['#b65a4a', '#4a72a8', '#c9a848', '#6a8a4a'];
        for (let k = 0; k < 3; k++) rect(-w * 0.3 + k * w * 0.22, w * 0.1, w * 0.16, w * 0.22, cols[(b.id + k) % 4]);
        break;
      }
      case 'stones': { // dressed stone waiting to be carted
        for (let k = 0; k < 4; k++) rect(-w * 0.3 + (k % 2) * w * 0.3, -w * 0.25 + Math.floor(k / 2) * w * 0.3, w * 0.24, w * 0.2, k % 2 ? '#8e897e' : '#a09a8e');
        break;
      }
      case 'carts': { // a cart and a heap of sacks
        rect(-w * 0.3, -w * 0.12, w * 0.5, w * 0.28, '#7a5434');
        circle(-w * 0.22, w * 0.2, u * 0.08, '#3a2a1a');
        circle(w * 0.12, w * 0.2, u * 0.08, '#3a2a1a');
        circle(w * 0.3, -w * 0.25, u * 0.11, '#c8b48a');
        break;
      }
      case 'nets': { // nets hung on poles to dry
        ctx.strokeStyle = 'rgba(70,64,52,0.9)';
        ctx.lineWidth = Math.max(0.5, u * 0.03);
        ctx.beginPath();
        for (let k = 0; k <= 4; k++) {
          ctx.moveTo(-w * 0.35 + k * w * 0.175, -w * 0.3);
          ctx.lineTo(-w * 0.35 + k * w * 0.175, w * 0.3);
          ctx.moveTo(-w * 0.35, -w * 0.3 + k * w * 0.15);
          ctx.lineTo(w * 0.35, -w * 0.3 + k * w * 0.15);
        }
        ctx.stroke();
        break;
      }
      case 'hides': { // hides stretched on frames
        for (let k = 0; k < 2; k++) {
          rect(-w * 0.32 + k * w * 0.36, -w * 0.25, w * 0.28, w * 0.4, '#5a4028');
          rect(-w * 0.29 + k * w * 0.36, -w * 0.22, w * 0.22, w * 0.34, '#b8946a');
        }
        break;
      }
    }
    ctx.restore();
  }

  // Inside a town the ground between the streets is not left wild: the backs of the blocks are kitchen
  // gardens, orchards and paddocks. Painted once per town into its own small canvas.
  const croftCache = new Map(), CK = 8; // a town's plots, in pieces of CK tiles
  let croftScratch = null;
  // painted at about the pixels a tile it is shown at (so the rows and trees stay sharp up close), and in the season
  function croftPx(s) {
    const want = s * dpr;
    return want >= 46 ? 64 : want >= 34 ? 48 : want >= 20 ? 32 : want >= 13 ? 20 : 12;
  }
  let croftBuiltAt = -1;
  // one garden plant seen from above: a shadow, n leaves round the middle in the row's green, the top ones lit
  function gardenPlant(g, X, Y, r, col, n, rot, fine) {
    g.fillStyle = 'rgba(40,30,16,0.28)';
    g.beginPath();
    g.ellipse(X + r * 0.3, Y + r * 0.35, r * 0.95, r * 0.8, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = col;
    g.beginPath();
    for (let k = 0; k < n; k++) {
      const a = rot + (k / n) * Math.PI * 2, lx = X + Math.cos(a) * r * 0.45, ly = Y + Math.sin(a) * r * 0.45;
      g.moveTo(lx + r * 0.55, ly);
      g.ellipse(lx, ly, r * 0.55, r * 0.32, a, 0, Math.PI * 2);
    }
    g.fill();
    if (!fine) return;
    g.fillStyle = 'rgba(214,232,150,0.35)';
    g.beginPath();
    for (let k = 0; k < n; k++) {
      const a = rot + (k / n) * Math.PI * 2;
      if (Math.cos(a) + Math.sin(a) > 0.3) continue; // only the leaves toward the light
      const lx = X + Math.cos(a) * r * 0.5, ly = Y + Math.sin(a) * r * 0.5;
      g.moveTo(lx + r * 0.3, ly);
      g.ellipse(lx, ly, r * 0.3, r * 0.14, a, 0, Math.PI * 2);
    }
    g.fill();
    g.fillStyle = 'rgba(30,50,20,0.35)';
    g.beginPath();
    g.arc(X, Y, r * 0.16, 0, Math.PI * 2);
    g.fill();
  }
  function croftsOf(st, pl, want) {
    const mine = snap.buildings.filter((b) => b.settle === st.id);
    const se = detailSeason || { snow: 0, bare: 0, autumn: 0 };
    const R = Math.ceil(pl.R + 1), x0 = Math.floor(st.x) - R, y0 = Math.floor(st.y) - R, n = R * 2 + 1;
    // painted whole into a scratch picture, then cut into pieces of CK tiles that are drawn each frame (one big
    // picture drawn every frame was slow past about a million pixels; small pieces keep it sharp up close)
    const CP = Math.min(want, Math.max(12, Math.floor(2560 / n)));
    const key = `${pl.key}|${mine.length}|${mine.filter((b) => b.yard).length}|${(fit.sets.get(st.id) || {}).ver}|${CP}|${detailSK}|${snap.season}`;
    const hit = croftCache.get(st.id);
    if (hit && hit.key === key) return hit;
    // one town repainted a frame, the others shown as they were until their turn
    if (hit && croftBuiltAt === detailFrame) return hit;
    croftBuiltAt = detailFrame;
    const c = croftScratch || (croftScratch = document.createElement('canvas'));
    c.width = c.height = n * CP;
    const g = c.getContext('2d');
    const taken = new Set();
    for (const b of mine) {
      taken.add(b.y * world.W + b.x);
      if (b.yard) taken.add(b.yard[1] * world.W + b.yard[0]);
    }
    for (const i of coveredTiles(mine.map((b) => b.id))) taken.add(i);
    const segs = [];
    pl.lines.forEach((l, k) => {
      for (let i = 0; i + 1 < l.length; i++) segs.push([l[i][0], l[i][1], l[i + 1][0], l[i + 1][1], k < (pl.wide || 0) ? 1.1 : 1.0]);
    });
    const P = CP, k1 = P / 12; // the old 12-pixel sizes, scaled
    // first decide each free tile's use (one use for a whole small block, so neighbours share it), then draw,
    // so a garden's rows and a paddock's fence run across the block instead of boxing in every tile
    const use = new Int8Array(n * n).fill(-1);
    for (let ty = 0; ty < n; ty++)
      for (let tx = 0; tx < n; tx++) {
        const x = x0 + tx, y = y0 + ty;
        if (x < 0 || y < 0 || x >= world.W || y >= world.H) continue;
        const i = y * world.W + x, tile = world.tiles[i];
        if (tile !== T.GRASS && tile !== T.BUSH) continue;
        const cx = x + 0.5, cy = y + 0.5, d = Math.hypot(cx - st.x, cy - st.y);
        if (d > pl.R + 0.3 || d < pl.sq + 1.2 || taken.has(i)) continue;
        if (segs.some(([ax, ay, bx, by, w]) => segDistXY(cx, cy, ax, ay, bx, by) < w)) continue;
        const kind = h(Math.floor(x / 3) * 31 + Math.floor(y / 3), st.id * 7 + 5);
        use[ty * n + tx] = kind < 0.45 ? 0 : kind < 0.75 ? 1 : 2;
      }
    const blk = (tx, ty) => Math.floor((x0 + tx) / 3) * 100003 + Math.floor((y0 + ty) / 3);
    const same = (tx, ty, ax, ay) => {
      const bx = tx + ax, by = ty + ay;
      return bx >= 0 && by >= 0 && bx < n && by < n && use[by * n + bx] === use[ty * n + tx] && blk(bx, by) === blk(tx, ty);
    };
    const snow = se.snow, spring = snap.season === 0 && !snow, autumn = se.autumn;
    // garden rows by the season: seedlings in spring, full green in summer, yellowing and half cleared in autumn
    const ROW = spring ? ['#78a046', '#8aac52'] : autumn > 0.3 ? ['#9a8c46', '#847a40'] : ['#5a8a3a', '#72a044'];
    const trees = [], snowFill = [];
    for (let ty = 0; ty < n; ty++)
      for (let tx = 0; tx < n; tx++) {
        const u = use[ty * n + tx];
        if (u < 0) continue;
        const x = x0 + tx, y = y0 + ty, px = tx * P, py = ty * P, i = y * world.W + x;
        const L = same(tx, ty, -1, 0) ? 0 : 1, R2 = same(tx, ty, 1, 0) ? 0 : 1, U = same(tx, ty, 0, -1) ? 0 : 1, D = same(tx, ty, 0, 1) ? 0 : 1;
        const e = k1; // edge inset
        g.globalAlpha = 1 - Math.min(1, snow * 1.25);
        if (u === 0) {
          // a kitchen garden: dug earth in rows that carry on into the next tile of the plot
          g.fillStyle = 'rgba(104,82,50,0.6)';
          g.fillRect(px + L * e, py + U * e, P - (L + R2) * e, P - (U + D) * e);
          // ridges of dug earth between the rows, lit along one side
          g.fillStyle = 'rgba(70,52,30,0.35)';
          for (let r = 0; r < 3; r++) g.fillRect(px + L * e, py + (3.2 + r * 3.5) * k1, P - (L + R2) * e, 0.8 * k1);
          if (!snow || snow < 0.6) {
            for (let r = 0; r < 3; r++) {
              const rw = P - (L + R2) * e - 2 * k1 + (R2 ? 0 : 2 * k1) + (L ? 0 : k1);
              const lifted = autumn > 0.3 && h(i * 3 + r, 41) >= 0.5;
              if (lifted) continue;
              // plants along the row, each a rosette of leaves lit from the top left: seedlings in spring,
              // full heads touching each other in summer, yellowing in autumn
              const m = Math.max(3, Math.round(rw / ((spring ? 2.4 : 2.0) * k1)));
              const rad = k1 * (spring ? 0.85 : autumn > 0.3 ? 1.05 : 1.25), yy = py + (2.8 + r * 3.5) * k1;
              for (let q = 0; q < m; q++) {
                const X = px + L * e + k1 + (q + 0.5) * (rw / m), j = i * 37 + r * 11 + q;
                if (spring && h(j, 43) < 0.12) continue; // a gap where a seed didn't come up
                gardenPlant(g, X, yy + (h(j, 44) - 0.5) * k1 * 0.4, rad * (0.85 + h(j, 45) * 0.3), ROW[(r + x) % 2], spring ? 2 : 5, h(j, 46) * 6.283, P >= 24);
              }
            }
          }
          snowFill.push([px, py, 0]);
        } else if (u === 1) {
          // an orchard: grass under the trees, the trees in rows a little off true (drawn after, so crowns can overlap)
          g.fillStyle = 'rgba(92,120,60,0.35)';
          g.fillRect(px, py, P, P);
          trees.push([px + P * (0.45 + (h(x * 7 + y, 9) - 0.5) * 0.2), py + P * (0.45 + (h(x + y * 5, 9) - 0.5) * 0.2), P * (0.28 + h(i, 12) * 0.06), i, x, y]);
          snowFill.push([px, py, 1]);
        } else {
          // a paddock: grazed grass with a fence round the whole plot, posts at the corners and along it
          g.fillStyle = 'rgba(128,146,84,0.35)';
          g.fillRect(px, py, P, P);
          snowFill.push([px, py, 2, L, R2, U, D]);
        }
        g.globalAlpha = 1;
      }
    // under snow the plots are the snow round about (their own ground is left out above), with the garden
    // ridges showing through as faint lines
    if (snow > 0.05) {
      for (const [px, py, u] of snowFill) {
        if (u === 0) {
          g.fillStyle = `rgba(150,140,130,${0.14 * snow})`;
          for (let r = 0; r < 3; r++) g.fillRect(px, py + (3.2 + r * 3.5) * k1, P, 0.7 * k1);
        }
      }
    }
    // paddock fences on top of the snow
    for (const f of snowFill) {
      if (f[2] !== 2) continue;
      const [px, py, , L, R2, U, D] = f;
      g.strokeStyle = 'rgba(96,72,44,0.8)';
      g.lineWidth = Math.max(1, k1 * 0.8);
      const hw = g.lineWidth / 2;
      g.beginPath();
      if (U) { g.moveTo(px, py + hw); g.lineTo(px + P, py + hw); }
      if (D) { g.moveTo(px, py + P - hw); g.lineTo(px + P, py + P - hw); }
      if (L) { g.moveTo(px + hw, py); g.lineTo(px + hw, py + P); }
      if (R2) { g.moveTo(px + P - hw, py); g.lineTo(px + P - hw, py + P); }
      g.stroke();
      g.fillStyle = 'rgba(70,50,30,0.95)';
      const q = Math.max(2, k1 * 1.6);
      for (const [on, ax, ay] of [[U && L, 0, 0], [U, P / 2, 0], [D, P / 2, P - q], [L, 0, P / 2], [R2, P - q, P / 2], [D && R2, P - q, P - q]]) if (on) g.fillRect(px + ax, py + ay, q, q);
    }
    // the orchard trees: a shadow, then a crown in clumps lit from the top left (fruit in late summer,
    // turning in autumn), or bare limbs in winter
    for (const [cx, cy, rad, i, x, y] of trees) {
      if (se.bare >= 0.5) {
        const was = gs;
        gs = se; // the bare limbs carry snow by the season
        drawBareTree(g, cx, cy, rad, i);
        gs = was;
        continue;
      }
      g.fillStyle = 'rgba(10,25,10,0.3)';
      g.beginPath();
      g.ellipse(cx + rad * 0.3, cy + rad * 0.35, rad * 1.02, rad * 0.9, 0, 0, Math.PI * 2);
      g.fill();
      let base = CROWN_SHADE[0][(h(i, 65) * 2) | 0];
      if (autumn > 0) base = autumnCrown(CROWNS[(h(i, 65) * 2) | 0], x, y, i, autumn);
      for (let layer = 0; layer < 3; layer++) {
        g.fillStyle = base[layer];
        const shrink = 1 - layer * 0.28, off = -layer * rad * 0.16;
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2 + h(i, 66 + k) * 1.2, d = rad * 0.42 * shrink;
          g.beginPath();
          g.arc(cx + off + Math.cos(a) * d, cy + off + Math.sin(a) * d, rad * 0.55 * shrink, 0, Math.PI * 2);
          g.fill();
        }
      }
      if (spring && P >= 20) {
        // blossom
        g.fillStyle = 'rgba(250,232,240,0.9)';
        for (let k = 0; k < 7; k++) {
          const a = h(i, 120 + k) * 6.283, d = rad * 0.75 * Math.sqrt(h(i, 130 + k));
          g.beginPath();
          g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * 0.11, 0, Math.PI * 2);
          g.fill();
        }
      } else if (snap.season === 1 && P >= 20) {
        // fruit
        g.fillStyle = h(st.id, 3) < 0.5 ? '#c8462e' : '#d8b03a';
        for (let k = 0; k < 4; k++) {
          const a = h(i, 120 + k) * 6.283, d = rad * 0.7 * Math.sqrt(h(i, 130 + k));
          g.beginPath();
          g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * 0.09, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    // cut into pieces (one pixel over each edge, so no seam shows between them when scaled)
    const nk = Math.ceil(n / CK), parts = [], old = hit && hit.P === CP && hit.nk === nk ? hit.parts : null;
    for (let k = 0; k < nk * nk; k++) {
      const kx = k % nk, ky = Math.floor(k / nk), w = Math.min(CK, n - kx * CK) * CP, hh = Math.min(CK, n - ky * CK) * CP;
      const pc = (old && old[k]) || document.createElement('canvas');
      pc.width = w + 1;
      pc.height = hh + 1;
      pc.getContext('2d').drawImage(c, kx * CK * CP, ky * CK * CP, w + 1, hh + 1, 0, 0, w + 1, hh + 1);
      parts.push(pc);
    }
    c.width = c.height = 1;
    const out = { key, parts, nk, x0, y0, n, P: CP };
    croftCache.set(st.id, out);
    return out;
  }
  function segDistXY(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay, l = vx * vx + vy * vy;
    const t = l ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l)) : 0;
    return Math.hypot(px - ax - vx * t, py - ay - vy * t);
  }
  function drawCrofts(s) {
    for (const st of snap.settlements) {
      const pl = st.plan;
      if (!pl || !st.pop) continue;
      const x = sx(st.x), y = sy(st.y), R = (pl.R + 2) * s;
      if (x < -R || y < -R || x > W + R || y > H + R) continue;
      const cr = croftsOf(st, pl, croftPx(s)), CP = cr.P, k1 = s / CP;
      ctx.imageSmoothingEnabled = true;
      // only the pieces on screen
      const vx0 = cam.x - W / 2 / s, vy0 = cam.y - H / 2 / s, vx1 = cam.x + W / 2 / s, vy1 = cam.y + H / 2 / s;
      for (let k = 0; k < cr.parts.length; k++) {
        const pc = cr.parts[k], tx = cr.x0 + (k % cr.nk) * CK, ty = cr.y0 + Math.floor(k / cr.nk) * CK;
        if (tx > vx1 || ty > vy1 || tx + CK < vx0 || ty + CK < vy0) continue;
        ctx.drawImage(pc, sx(tx), sy(ty), pc.width * k1, pc.height * k1);
      }
    }
  }

  let snowNow = 0;
  // a grassy colour under the season's snow (lit parts a touch brighter)
  function snowyHex(c0, lift) {
    if (snowNow <= 0.02) return c0;
    const a = hex(c0), k = Math.min(0.88, snowNow * 1.1);
    return `rgb(${[0, 1, 2].map((j) => Math.round(mix(a[j], [222, 228, 236][j] + lift, k))).join(',')})`;
  }
  function roofSnow(b, cx, cy, s) {
    if (snowNow <= 0.02 || b.kind === 'market' || b.kind === 'shrine') return;
    ctx.save();
    ctx.globalAlpha = Math.min(0.9, snowNow * 1.05);
    ctx.fillStyle = '#eef2f7';
    const r = s * (b.kind === 'hut' ? 0.6 : b.kind === 'hall' ? 0.9 : 0.65);
    if (b.kind === 'hut' && b.style === 'hide' || b.kind === 'granary' || b.kind === 'kiln') {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.kind === 'hall') ctx.fillRect(cx - r * 1.3, cy - r * 0.65, r * 2.6, r * 1.3);
    else ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  }

  // a building on fire: flames licking up from the roof and a column of smoke
  function drawBlaze(b, s, t) {
    const cx = sx(b.x + 0.5), cy = sy(b.y + 0.5), z = Math.max(s, 6);
    // a hot glow on the ground, tongues of flame over the roof, and a column of smoke
    circle(cx, cy, z * 1.6, 'rgba(255,120,30,0.18)');
    for (let k = 0; k < 9; k++) {
      const ph = t * 4 + k * 1.7 + b.id, fx = cx + Math.sin(ph * 1.3 + k) * z * 0.55, fy = cy - z * 0.1 - Math.abs(Math.sin(ph)) * z * 0.9;
      circle(fx, fy, z * (0.42 - k * 0.03), k % 3 === 0 ? 'rgba(255,230,120,0.9)' : k % 2 ? 'rgba(255,160,40,0.88)' : 'rgba(225,60,20,0.85)');
    }
    for (let k = 0; k < 7; k++) {
      const u = (t * 0.3 + k / 7) % 1;
      circle(cx + Math.sin(u * 6 + b.id) * z * 0.6 + u * z * 1.2, cy - z * 1.1 - u * z * 4, z * (0.4 + u * 0.9), `rgba(55,50,46,${0.55 * (1 - u)})`);
    }
  }

  // ---- sieges ----
  // The besiegers' camp is laid out once, when the siege is first seen: a few clusters of tents round a cook
  // fire, on dry open ground outside the walls, each behind a bank of stakes; the captain's round tent and the
  // carts in the first; wheeled screens before the walls, and stone-throwers if they know how to build them.
  const siegeCamps = new Map();
  const campKey = (g) => `${g[0]},${g[1]},${g[9]},${g[8]}`;
  function campOf(g) {
    const key = campKey(g);
    let c = siegeCamps.get(key);
    if (c) return c;
    const [x, y, , , , , , , clan, ring] = g, seed = Math.floor(x * 31 + y * 17 + clan * 7), R = (k, j = 0) => h(seed + k, 300 + j);
    const raid = (snap.raids || []).find((r) => r[3] === 2 && r[7] === clan && Math.hypot(r[4] - x, r[5] - y) < ring + 10), men = raid ? raid[6] : 24;
    const known = ((snap.tech || [])[clan - 1] || {}).known || [], felt = snap.settlements.some((st) => st.clan === clan && st.steppe);
    const taken = []; // [x, y, radius] of what already stands there
    for (const b of snap.buildings) if (Math.hypot(b.x - x, b.y - y) < ring + 14) { const f = fit.at.get(b.id); taken.push([f ? f.x : b.x + 0.5, f ? f.y : b.y + 0.5, b.kind === 'hut' ? 0.75 : 1.2]); }
    const dry = (px, py) => { const T0 = tileAt(Math.floor(px), Math.floor(py)); return T0 !== T.WATER && T0 !== T.TREE; };
    const free = (px, py, r) => {
      for (const [ox, oy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (!dry(px + ox, py + oy)) return false;
      return Math.hypot(px - x, py - y) > ring + 1.1 + r && !taken.some((q) => Math.hypot(q[0] - px, q[1] - py) < q[2] + r);
    };
    c = { wet: (a, d) => tileAt(Math.floor(x + Math.cos(a) * d), Math.floor(y + Math.sin(a) * d)) === T.WATER, tents: [], fires: [], mud: [], stakes: [], mantlets: [], engines: [], stores: [], spears: [], horses: [], flags: [], clan };
    const want = Math.max(3, Math.min(7, Math.round(men / 8)));
    for (let k = 0; k < want; k++) {
      // the best spot near its share of the ring: room for the fire and the most tents round it
      let best = null;
      for (let j = 0; j < 15; j++) {
        const a = ((k + (j % 5) * 0.16 - 0.32) / want) * Math.PI * 2 + R(1) * 6.28, d = ring + 4.4 + Math.floor(j / 5) * 1.1, cx = x + Math.cos(a) * d, cy = y + Math.sin(a) * d;
        if (!free(cx, cy, 0.4)) continue;
        let room = 0;
        for (let q = 0; q < 8; q++) if (free(cx + Math.cos(q * 0.785) * 1.45, cy + Math.sin(q * 0.785) * 1.45, 0.5)) room++;
        if (!best || room > best.room) best = { cx, cy, a, d, room };
      }
      if (!best || best.room < 2) continue;
      const { cx, cy, a, d } = best, main = !c.fires.length;
      c.fires.push({ x: cx, y: cy, v: k });
      c.mud.push({ x: cx, y: cy, k: 2.5, v: k });
      taken.push([cx, cy, 0.45]);
      const put = (list, px, py, r, o) => {
        if (!free(px, py, r)) return false;
        list.push({ x: px, y: py, ...o });
        taken.push([px, py, r]);
        return true;
      };
      if (main) for (let q = 0; q < 7; q++) {
        const b = a + [0, 0.5, -0.5, 1, -1, 1.6, -1.6][q], px = cx + Math.cos(b) * 1.75, py = cy + Math.sin(b) * 1.75;
        if (put(c.tents, px, py, 0.72, { kind: felt ? 'felt' : 'pavilion', rot: b + Math.PI, v: 0, big: felt ? 1.35 : 1 })) {
          c.flags.push({ x: px + Math.cos(b + 1.57) * 0.95, y: py + Math.sin(b + 1.57) * 0.95, main: true });
          break;
        }
      }
      if (!main) c.flags.push({ x: cx + 0.62, y: cy - 0.35 });
      const tents = 3 + Math.floor(R(k, 1) * 3);
      for (let q = 0, n = 0; q < 12 && n < tents; q++) {
        const b = a + q * 0.98 + R(k, 2), e = 1.35 + R(k * 13 + q, 3) * 0.35;
        if (put(c.tents, cx + Math.cos(b) * e, cy + Math.sin(b) * e, 0.5, { kind: felt ? 'felt' : 'ridge', rot: b + Math.PI + (R(k * 13 + q, 4) - 0.5) * 0.5, v: Math.floor(R(k * 13 + q, 5) * 20), big: 1 })) n++;
      }
      for (let q = 0; q < 3; q++) {
        const b = a + R(k * 7 + q, 6) * 6.28, e = 1 + R(k * 7 + q, 7) * 1.4, px = cx + Math.cos(b) * e, py = cy + Math.sin(b) * e;
        if (q === 0) put(c.spears, px, py, 0.25, { v: k });
        else put(c.stores, px, py, 0.4, { kind: q === 1 && (main || R(k, 8) > 0.5) ? 'cart' : 'barrels', v: k + q });
      }
      if (main && snap.people.some((p) => p[6] === 'raid' && MOUNTED.has(p[15]))) for (let q = 0; q < 4; q++) put(c.horses, cx + Math.cos(a) * 2.9 - Math.sin(a) * (q - 1.5) * 0.62, cy + Math.sin(a) * 2.9 + Math.cos(a) * (q - 1.5) * 0.62, 0.28, { a: a + Math.PI, id: seed + q });
      // the bank and stakes on the side toward the town
      const br = d - 2.2, da = 1.15 / br;
      for (let q = -2; q <= 2; q++) {
        const b = a + q * da, px = x + Math.cos(b) * br, py = y + Math.sin(b) * br;
        if (free(px, py, 0.3)) { c.stakes.push({ x: px, y: py, a: b + Math.PI }); taken.push([px, py, 0.3]); }
      }
      for (const q of [-0.6, 0.6]) {
        const b = a + q * da * 1.6, mr = ring + 1.75, px = x + Math.cos(b) * mr, py = y + Math.sin(b) * mr;
        if (free(px, py, 0.35)) { c.mantlets.push({ x: px, y: py, a: b + Math.PI }); taken.push([px, py, 0.35]); }
      }
    }
    if (known.includes('mathematics')) for (let k = 0; k < 24 && c.engines.length < 3; k++) {
      const a = R(9) * 6.28 + k * 2.17, d = ring + 2.6, px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
      if (free(px, py, 0.62) && !c.engines.some((e) => Math.hypot(e.x - px, e.y - py) < 4)) {
        c.engines.push({ x: px, y: py, a: a + Math.PI, ph: R(k, 10) });
        c.mud.push({ x: px, y: py, k: 1.5, v: k });
        taken.push([px, py, 0.7]);
      }
    }
    siegeCamps.set(key, c);
    return c;
  }
  const onView = (px, py, m) => px > -m && py > -m && px < W + m && py < H + m;
  const ENGINE_EVERY = 9; // seconds from one stone to the next
  const engineAt = (e, t) => (t / ENGINE_EVERY + e.ph) % 1;
  // a turned drawing at a place on the map
  function turned(x, y, a, fn) {
    ctx.save();
    ctx.translate(sx(x), sy(y));
    ctx.rotate(a);
    fn();
    ctx.restore();
  }
  // under the people: trodden ground, tents and gear, the works before the walls, ladders on them
  function warGround(s, t) {
    if (!snap.sieges && !snap.battles) return;
    const px1 = s * dpr;
    for (const B of snap.battles || []) if (B[3] != null && B[2] === 1 && B[4] >= 2) battleGround(B, s);
    for (const g of snap.sieges || []) {
      const [x, y, r, , aa, , , , , ring] = g;
      if (!onView(sx(x), sy(y), (r + 9) * s)) continue;
      const c = campOf(g), A = WarArt.arms(c.clan, clanColor(c.clan)), wr = ring || r - 2.5;
      const seen = (o, m = 2) => onView(sx(o.x), sy(o.y), s * m);
      for (const o of c.mud) if (seen(o, 4)) WarArt.stamp(ctx, WarArt.mud(o.v, snowNow, px1), sx(o.x), sy(o.y), s, o.k);
      const still = (o, e, k = 1) => turned(o.x, o.y, o.a || 0, () => WarArt.stamp(ctx, e, 0, 0, s, k));
      for (const o of c.stakes) if (seen(o)) still(o, WarArt.stakes(px1));
      for (const o of c.mantlets) if (seen(o)) {
        still(o, WarArt.mantlet(px1));
        maskAt(o, 0.45, 0.12, 0.5);
      }
      for (const o of c.stores) if (seen(o)) {
        WarArt.stamp(ctx, WarArt.stores(o.kind, o.v, px1), sx(o.x), sy(o.y), s);
        maskAt(o, 0.3, 0.3);
      }
      for (const o of c.spears) if (seen(o)) WarArt.spearStack(ctx, sx(o.x), sy(o.y), s, o.v);
      for (const o of c.fires) if (seen(o)) {
        WarArt.stamp(ctx, WarArt.hearth(o.v, px1), sx(o.x), sy(o.y), s);
        campFire(sx(o.x), sy(o.y), s, t, o.v);
        if (o.v % 2 === 0) WarArt.pot(ctx, sx(o.x), sy(o.y), s);
      }
      for (const o of c.tents) if (seen(o)) {
        if (!glOn) circle(sx(o.x) + s * 0.12, sy(o.y) + s * 0.16, s * 0.55 * o.big, 'rgba(0,0,0,0.25)');
        WarArt.stamp(ctx, WarArt.tent(o.kind, o.v, o.rot, A, snowNow, px1), sx(o.x), sy(o.y), s, o.big);
        if (o.kind === 'ridge') maskStamp((m) => { m.save(); m.translate(sx(o.x), sy(o.y)); m.rotate(o.rot); m.fillRect(-s * 0.56, -s * 0.24, s * 1.12, s * 0.48); m.restore(); }, 0.5);
        else maskAt(o, 0.8, 0.5 * o.big);
      }
      for (const o of c.horses) if (seen(o)) drawMount(sx(o.x), sy(o.y), s * 0.32, Math.cos(o.a), Math.sin(o.a), 0, o.id, false);
      for (const o of c.engines) if (seen(o)) {
        turned(o.x, o.y, o.a, () => WarArt.engine(ctx, s, engineAt(o, t)));
        maskAt(o, 0.5, 0.36);
      }
      if (aa != null) for (let k = -2; k <= 2; k++) {
        // the assault: ladders up the wall along one stretch
        const q = aa + (k * 1.15) / wr, co = Math.cos(q), si = Math.sin(q), foot = wr + 1.05, head = wr - 0.1;
        ctx.lineCap = 'butt';
        WarArt.ladder(ctx, sx(x + co * foot), sy(y + si * foot), sx(x + co * head), sy(y + si * head) - s * 0.2, s);
      }
    }
  }
  function maskAt(o, height, r, long) {
    maskStamp((m) => {
      m.save();
      m.translate(sx(o.x), sy(o.y));
      m.rotate(o.a || 0);
      m.beginPath();
      m.ellipse(0, 0, r * s0(), (long || r) * s0(), 0, 0, Math.PI * 2);
      m.fill();
      m.restore();
    }, height);
  }
  const s0 = () => cam.s;
  function campFire(px, py, s, t, v) {
    for (const [k, c, w] of [[0, 'rgba(255,110,30,0.9)', 0.15], [1, 'rgba(255,170,60,0.95)', 0.1], [2, 'rgba(255,236,150,0.95)', 0.055]]) {
      const f = 0.85 + 0.2 * Math.sin(t * 11 + v * 3 + k * 2), hh = s * w * 2.1 * f, ww = s * w, lean = Math.sin(t * 5 + v + k) * s * 0.03;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(px - ww, py + ww * 0.4);
      ctx.quadraticCurveTo(px - ww, py - hh * 0.4, px + lean, py - hh);
      ctx.quadraticCurveTo(px + ww, py - hh * 0.4, px + ww, py + ww * 0.4);
      ctx.quadraticCurveTo(px, py + ww * 1.1, px - ww, py + ww * 0.4);
      ctx.fill();
    }
  }
  // a soft puff of dust, smoke or mist (color as 'r,g,b')
  function puff(px, py, r, c, al) {
    ctx.globalAlpha = Math.max(0, Math.min(1, al));
    ctx.drawImage(glowSprite(c), px - r, py - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }
  // over the people: the ram's shed, stones and arrows in the air, dust, banners
  function warAir(s, t) {
    if (!snap.sieges && !snap.battles) return;
    for (const B of snap.battles || []) if (B[3] != null && B[2] === 1) battleAir(B, s, t);
    for (const g of snap.sieges || []) {
      const [x, y, r, , aa, rams, , , , ring] = g;
      if (!onView(sx(x), sy(y), (r + 9) * s)) continue;
      const c = campOf(g), A = WarArt.arms(c.clan, clanColor(c.clan)), wr = ring || r - 2.5;
      ctx.lineCap = 'round';
      // fire arrows arcing over the walls from behind the screens now and then
      if (c.mantlets.length) for (let k = 0; k < 4; k++) {
        const u = t * 0.4 + h(k, 77), f = u % 1, turn = Math.floor(u), m = c.mantlets[Math.floor(h(k * 7 + turn, 31) * c.mantlets.length)];
        if (f > 0.75) continue;
        const e = f / 0.75, dx = Math.cos(m.a) * 5.2, dy = Math.sin(m.a) * 5.2 + (h(turn, k) - 0.5) * 2, qx = sx(m.x + dx * e), qy = sy(m.y + dy * e) - Math.sin(Math.PI * e) * s * 1.6;
        const vx = dx * s, vy = dy * s - Math.cos(Math.PI * e) * Math.PI * s * 1.6, vl = Math.hypot(vx, vy) || 1;
        for (let j = 1; j < 5; j++) puff(qx - (vx / vl) * s * 0.17 * j, qy - (vy / vl) * s * 0.17 * j, s * (0.2 - j * 0.02), '255,130,40', 0.5 - j * 0.1);
        WarArt.arrow(ctx, qx, qy, vx / vl, vy / vl, s * 0.42);
        circle(qx, qy, Math.max(1, s * 0.07), '#ffd873');
      }
      // a stone thrown over, and the dust where it lands
      for (const o of c.engines) {
        const p = engineAt(o, t), f = (p - 0.03) / 0.16, co = Math.cos(o.a), si = Math.sin(o.a), L = 2.7;
        if (f > 0 && f < 1) {
          const qx = o.x + co * (0.3 + (L - 0.3) * f), qy = o.y + si * (0.3 + (L - 0.3) * f), up = Math.sin(Math.PI * f) * 1.7;
          circle(sx(qx), sy(qy), s * 0.09, 'rgba(0,0,0,0.3)');
          circle(sx(qx), sy(qy - up), s * 0.13, '#4c4a45');
          circle(sx(qx) - s * 0.02, sy(qy - up) - s * 0.03, s * 0.09, '#a19d93');
        } else if (f >= 1 && f < 2.6) for (let k = 0; k < 6; k++) {
          const e = (f - 1) / 1.6, a = k * 1.05 + o.ph * 6;
          puff(sx(o.x + co * L + Math.cos(a) * e * 0.7), sy(o.y + si * L + Math.sin(a) * e * 0.5 - e * 0.3), s * (0.3 + e * 0.5), '205,192,168', 0.6 * (1 - e));
        }
      }
      if (aa != null) {
        if (rams) {
          const d = wr + 1.35, off = 4.6 / wr, q = c.wet(aa + off, d) && !c.wet(aa - off, d) ? aa - off : aa + off, push = Math.max(0, Math.sin(t * 2.6)) ** 3, o = { x: x + Math.cos(q) * d, y: y + Math.sin(q) * d, a: q + Math.PI };
          turned(o.x, o.y, o.a, () => WarArt.ram(ctx, s, push));
          maskAt(o, 0.6, 0.75, 0.42);
          if (push > 0.6) for (let k = 0; k < 3; k++) puff(sx(x + Math.cos(q) * (wr + 0.2) + (k - 1) * 0.2), sy(y + Math.sin(q) * (wr + 0.2)), s * 0.35, '205,192,168', push * 0.45);
        }
        for (let k = 0; k < 9; k++) {
          // arrows down from the wall
          const f = (t * 1.1 + h(k, 91)) % 1, q = aa + (h(k, 92) - 0.5) * 0.8, d = wr + f * 2.2;
          WarArt.arrow(ctx, sx(x + Math.cos(q) * d), sy(y + Math.sin(q) * d) - (1 - f) * s * 0.5, Math.cos(q), Math.sin(q), s * 0.4);
        }
        for (let k = 0; k < 6; k++) puff(sx(x + Math.cos(aa + (k - 2.5) * 0.12) * (wr + 1)), sy(y + Math.sin(aa + (k - 2.5) * 0.12) * (wr + 1)) + Math.sin(t + k) * s * 0.1, s * 0.8, '200,182,148', 0.2);
        const b = { x: x + Math.cos(aa) * (wr + 2.4), y: y + Math.sin(aa) * (wr + 2.4) };
        WarArt.standard(ctx, sx(b.x), sy(b.y), s * 1.7, A, t, 2);
      }
      for (const o of c.flags) WarArt.standard(ctx, sx(o.x), sy(o.y), s * (o.main ? 1.9 : 1.25), A, t, o.x, o.main ? 'banner' : 'pennon');
      ctx.lineCap = 'butt';
    }
  }
  function warLabel(lbl, px, ly, size, c) {
    ctx.font = `700 ${size}px Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(20,12,8,0.7)';
    ctx.strokeText(lbl, px, ly);
    ctx.fillStyle = c;
    ctx.fillText(lbl, px, ly);
  }
  function siegeLabels(s) {
    if (s < CLOSE) return;
    for (const [x, y, r, day, aa, , stores, name] of snap.sieges || []) if (name) warLabel(`Siege of ${name}, day ${day}: stores ${Math.round(stores * 100)}%${aa != null ? ', they storm the walls' : ''}`, sx(x), sy(y) - (r + 2.2) * s, Math.round(Math.max(11, Math.min(16, s * 0.42))), '#ffd0b0');
  }
  // from afar: a red ring round the place, and the besiegers' tents dotted along it
  function drawSieges(s, t) {
    for (const g of snap.sieges || []) {
      const [x, y, r, , aa, , , , clan] = g, px = sx(x), py = sy(y), R = Math.max(24, r * s); // wide enough to go round the drawn town
      ctx.strokeStyle = 'rgba(220,50,40,0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -t * 10;
      ctx.beginPath();
      ctx.arc(px, py, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const A = WarArt.arms(clan, clanColor(clan)), z = Math.max(9, s * 1.15);
      if (s >= 3 && s < CLOSE * 0.6) for (let k = 0; k < 12; k++) { // nearer, the camp itself is drawn (see warGround)
        const a = ((k + 0.5 * h(k, 7)) / 12) * Math.PI * 2, d = R + z * (0.75 + 0.5 * h(k, 9));
        WarArt.stamp(ctx, WarArt.tent(k ? 'ridge' : 'pavilion', k, a, A, snowNow, z * dpr), px + Math.cos(a) * d, py + Math.sin(a) * d, z);
      }
      if (s < CLOSE * 0.6) WarArt.standard(ctx, px - R * 0.72, py - R * 0.72, Math.max(20, s * 2.6), A, t, x);
      if (aa != null) circle(px + Math.cos(aa) * R, py + Math.sin(aa) * R, 6 + 2 * Math.sin(t * 8), 'rgba(255,90,40,0.75)'); // they storm the walls here
    }
  }
  // A battle on the ground: two lines in their peoples' colours, the dust and glint of the press where
  // they meet, arrows arcing over in the volleys, banners behind each line with the men still standing,
  // and the beaten side scattering. Far out, each side is a block that shrinks as its men fall.
  function drawBattle(B, s, t) {
    const [x, y, state, bid, stage, ax, ay, ac, dc, an, dn, name, ground, aWon, nerve] = B;
    const L = Math.hypot(ax - x, ay - y) || 1, fx = (ax - x) / L, fy = (ay - y) / L, nx = -fy, ny = fx; // defenders toward attackers, and along the front
    const mx = (x + ax) / 2, my = (y + ay) / 2;
    const wide = (n) => (Math.min(16, Math.max(6, Math.ceil(Math.sqrt(Math.max(1, n) * 3)))) * 0.6) / 2;
    const fw = Math.max(wide(an), wide(dn));
    const live = state === 1;
    {
      const sides = [[x, y, dn, dc, -1, live && stage === 3 && aWon], [ax, ay, an, ac, 1, live && stage === 3 && !aWon]];
      for (const [cx, cy, n, c, dir, broken] of sides) {
        if (n <= 0 || !live || s >= CLOSE * 0.6) continue; // nearer, the men themselves are drawn
        const px = sx(cx), py = sy(cy), bw = Math.max(9, wide(n) * 2 * s), bd = Math.max(5, Math.min(14, Math.ceil(n / 12) * 0.55 * s + 3));
        if (px < -60 || py < -60 || px > W + 60 || py > H + 60) continue;
        const col = clanColor(c);
        if (broken) {
          // the line has broken: men running in every direction away from the fight
          for (let k = 0; k < Math.min(30, n); k++) {
            const a = Math.atan2(fy * dir, fx * dir) + (h(bid, k) - 0.5) * 1.6, run = ((t * 0.6 + h(bid, k + 40)) % 1) * Math.max(14, bw);
            circle(px + Math.cos(a) * run, py + Math.sin(a) * run, Math.max(1.9, s * 0.21), '#1e1610');
            circle(px + Math.cos(a) * run, py + Math.sin(a) * run, Math.max(1.3, s * 0.15), col);
          }
          continue;
        }
        // ranks of men in their colour, spears toward the enemy, thinning as they fall
        const sp = Math.max(3.6, s * 0.6), per = Math.round((wide(n) * 2) / 0.6), nn = Math.min(n, 60);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.atan2(-fy * dir, -fx * dir));
        const jab = stage === 2 ? sp * 0.45 : 0;
        for (let m = 0; m < nn; m++) {
          const row = Math.floor(m / per), inRow = Math.min(per, nn - row * per), y0 = ((m % per) - (inRow - 1) / 2) * sp;
          rankMan(jab - row * sp * 0.95 + (stage === 2 && !row ? Math.sin(t * 5 + m * 1.9) * sp * 0.16 : 0), y0, sp, col, row === 0);
        }
        ctx.restore();
      }
      if (live) {
        const px = sx(mx), py = sy(my), fwp = Math.max(9, fw * 2 * s);
        circle(px, py, fwp * (0.9 + 0.15 * Math.sin(t * 4)), 'rgba(220,60,40,0.16)'); // a red glow to catch the eye
        if (stage === 2) {
          // the press: dust and flashes where the lines meet
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(Math.atan2(ny, nx));
          for (let k = 0; k < 7; k++) circle((h(bid, k) - 0.5) * fwp + Math.sin(t * 2 + k) * 2, Math.cos(t * 1.7 + k) * 2, 3 + 2.5 * h(bid, k + 9) + Math.sin(t * 3 + k), 'rgba(205,185,150,0.45)');
          for (let k = 0; k < 4; k++) if (Math.sin(t * 11 + k * 2.3) > 0.4) circle((h(k, Math.floor(t * 5)) - 0.5) * fwp, (h(k + 7, Math.floor(t * 5)) - 0.5) * 3, 1.6, '#fff4d8');
          ctx.restore();
        } else if (stage === 1) {
          // arrows arcing over from one line to the other
          ctx.strokeStyle = 'rgba(40,30,20,0.85)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let k = 0; k < 10; k++) {
            const f = (t * 0.9 + h(bid, k)) % 1, from = k % 2 ? [ax, ay] : [x, y], to = k % 2 ? [x, y] : [ax, ay], off = (h(bid, k + 20) - 0.5) * fw * 2;
            const qx = sx(from[0] + (to[0] - from[0]) * f + nx * off), qy = sy(from[1] + (to[1] - from[1]) * f + ny * off) - Math.sin(Math.PI * f) * 10;
            ctx.moveTo(qx, qy);
            ctx.lineTo(qx + (to[0] - from[0]) * 1.2, qy + (to[1] - from[1]) * 1.2 - Math.cos(Math.PI * f) * 3);
          }
          ctx.stroke();
        }
        // what it is, and how it stands
        ctx.font = '700 12px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        const lbl = `⚔ ${name}  ${an} against ${dn}`;
        const ly = py - Math.max(16, fw * s + 12);
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(lbl, px + 1, ly + 1);
        ctx.fillStyle = '#ffe0c0';
        ctx.fillText(lbl, px, ly);
        if (nerve && stage < 3) {
          // how each side's nerve holds: a bar in each side's colour, attackers on the left
          const bw = Math.max(60, ctx.measureText(lbl).width), by = ly + 5;
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(px - bw / 2 - 1, by - 1, bw + 2, 7);
          const half = bw / 2 - 2;
          ctx.fillStyle = clanColor(ac);
          ctx.fillRect(px - 2 - half * Math.min(1, nerve[0] / 0.9), by, half * Math.min(1, nerve[0] / 0.9), 5);
          ctx.fillStyle = clanColor(dc);
          ctx.fillRect(px + 2, by, half * Math.min(1, nerve[1] / 0.9), 5);
        }
      }
      return;
    }
  }
  // how a battle lies: the middle of the press, the way from the defenders to the attackers, along the front, half its width
  function fieldOf(B) {
    const [x, y, , , , ax, ay, , , an, dn] = B, L = Math.hypot(ax - x, ay - y) || 1, fx = (ax - x) / L, fy = (ay - y) / L;
    const wide = (n) => (Math.min(16, Math.max(6, Math.ceil(Math.sqrt(Math.max(1, n) * 3)))) * 0.6) / 2;
    return { fx, fy, nx: -fy, ny: fx, mx: (x + ax) / 2, my: (y + ay) / 2, fw: Math.max(wide(an), wide(dn)) };
  }
  // the ground churned to mud where the lines meet
  function battleGround(B, s) {
    const { fx, fy, nx, ny, mx, my, fw } = fieldOf(B), id = B[3], n = Math.ceil(fw * 1.6);
    if (!onView(sx(mx), sy(my), (fw + 3) * s)) return;
    ctx.globalAlpha = 0.85;
    for (let k = -n; k <= n; k++) {
      const a = (k / n) * fw, o = (h(id + k, 8) - 0.5) * 1.1;
      WarArt.stamp(ctx, WarArt.mud(Math.abs(k + id), snowNow, s * dpr), sx(mx + nx * a + fx * o), sy(my + ny * a + fy * o), s, 1.3 + h(id + k, 9) * 0.6);
    }
    ctx.globalAlpha = 1;
  }
  // over the men: thin dust and the glint of iron along the press, arrows in flight, each side's standard
  function battleAir(B, s, t) {
    const [x, y, , bid, stage, ax, ay, ac, dc, an, dn, , , aWon] = B, { fx, fy, nx, ny, mx, my, fw } = fieldOf(B);
    if (!onView(sx(mx), sy(my), (fw + 8) * s)) return;
    if (stage === 2) {
      for (let k = 0; k < 12; k++) {
        const u = (t * 0.22 + h(bid, k)) % 1, along = (h(bid, k + 30) - 0.5) * 2 * fw;
        puff(sx(mx + nx * along + fx * (h(bid, k + 60) - 0.5) + u * 0.5), sy(my + ny * along + fy * (h(bid, k + 60) - 0.5)) - u * s * 0.9, s * (0.5 + u * 0.9), '206,188,152', 0.34 * Math.sin(Math.PI * u));
      }
      for (let k = 0; k < 9; k++) {
        const u = t * 2.2 + h(k, bid), f = u % 1, along = (h(k * 5 + Math.floor(u), bid) - 0.5) * 2 * fw;
        if (f < 0.3) WarArt.glint(ctx, sx(mx + nx * along), sy(my + ny * along) - s * 0.15, s * 0.3 * Math.sin((f / 0.3) * Math.PI), 0.95);
      }
    }
    if (stage === 3) {
      // the beaten run, kicking up dust
      const [rx, ry] = aWon ? [x, y] : [ax, ay], k0 = aWon ? -1 : 1;
      for (let k = 0; k < 10; k++) {
        const u = (t * 0.5 + h(bid, k + 5)) % 1, o = (h(bid, k) - 0.5) * 2 * fw;
        puff(sx(rx + nx * o + fx * k0 * u * 3.5), sy(ry + ny * o + fy * k0 * u * 3.5), s * (0.5 + u * 0.5), '206,188,152', 0.35 * Math.sin(Math.PI * u));
      }
    }
    // arrows in flight from every bowman, at the other line
    ctx.lineCap = 'round';
    for (const sh of shooters) {
      if (sh.B[3] !== bid || !(stage === 1 || stage === 2)) continue;
      const [tx, ty] = sh.atk ? [x, y] : [ax, ay];
      for (let k = 0; k < (stage === 1 ? 2 : 1); k++) {
        const f = (t * (sh.k === 6 ? 1.4 : 0.9) + h(sh.id, k + 3)) % 1, off = (h(sh.id, k + 9) - 0.5) * 2 * fw;
        const ex = tx + nx * off, ey = ty + ny * off, arc = (sh.k === 6 ? 0.4 : 1.4) * s;
        const vx = (ex - sh.x) * s, vy = (ey - sh.y) * s - Math.cos(Math.PI * f) * arc * Math.PI, vl = Math.hypot(vx, vy) || 1;
        WarArt.arrow(ctx, sx(sh.x + (ex - sh.x) * f), sy(sh.y + (ey - sh.y) * f) - Math.sin(Math.PI * f) * arc, vx / vl, vy / vl, s * 0.42);
      }
    }
    ctx.lineCap = 'butt';
    for (const [cx, cy, n, c, back] of bannersOf(B)) if (n > 0) WarArt.standard(ctx, sx(cx), sy(cy), s * 2.1, WarArt.arms(c, clanColor(c)), t, c * 2 + back);
  }
  // each side's standard stands at the back of its line, a little to one side, clear of the fighting
  function bannersOf(B) {
    const [x, y, , , , ax, ay, ac, dc, an, dn] = B, { fx, fy, nx, ny, fw } = fieldOf(B), o = fw * 0.55;
    return [[x - fx * 1.9 + nx * o, y - fy * 1.9 + ny * o, dn, dc, -1], [ax + fx * 1.9 - nx * o, ay + fy * 1.9 - ny * o, an, ac, 1]];
  }
  // the battle's name, how many still stand on each side, and how their nerve holds
  function battleLabels(B, s) {
    const [x, y, state, , stage, ax, ay, ac, dc, an, dn, name, ground, , nerve] = B, { fx, fy, mx } = fieldOf(B);
    if (state !== 1) return;
    const lx = sx(mx), ly = Math.min(sy(y - fy * 2.2), sy(ay + fy * 2.2)) - s * 2.9, z = Math.round(Math.max(12, Math.min(18, s * 0.42)));
    warLabel(`Battle of ${name}${ground ? `, ${ground}` : ''}`, lx, ly, z, '#ffe0c0');
    const half = 74, by = ly + 7;
    for (const [n, c, dir, q] of [[an, ac, -1, 0], [dn, dc, 1, 1]]) {
      const w = half * (nerve && stage < 3 ? Math.min(1, nerve[q] / 0.9) : 1);
      ctx.fillStyle = 'rgba(20,12,8,0.65)';
      ctx.fillRect(dir < 0 ? lx - 2 - half - 1 : lx + 1, by - 1, half + 2, 8);
      ctx.fillStyle = clanColor(c);
      ctx.fillRect(dir < 0 ? lx - 2 - w : lx + 2, by, w, 6);
      warLabel(String(n), lx + dir * (half + 16), by + 8, 13, '#fff2dc');
    }
  }
  // the wars going on, far out: a dark red line from the attackers' seat to what they want, and what it is
  const AIM_LABEL = { tin: 'for its tin', land: 'for its land', back: 'to win it back', tribute: 'for tribute', throne: 'for the throne', border: 'for the borderland' };
  function drawWarAims(s, t) {
    for (const [, , , , , tx, ty, , , ax, ay] of snap.wars || []) {
      const x1 = sx(ax), y1 = sy(ay), x2 = sx(tx), y2 = sy(ty);
      ctx.strokeStyle = 'rgba(140,30,24,0.75)';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // the fields of famous battles: crossed swords and the battle's name, fading over the generations
  function drawFields(s) {
    if (!snap.fields || !snap.fields.length || s < 1.2) return;
    ctx.save();
    ctx.textAlign = 'center';
    for (const [x, y, name, ago, w] of snap.fields) {
      const px = sx(x), py = sy(y);
      if (px < -100 || py < -40 || px > W + 100 || py > H + 40) continue;
      const a = Math.max(0.25, 1 - ago / 80);
      ctx.globalAlpha = a;
      ctx.font = `700 ${Math.round(Math.max(11, Math.min(16, s * 0.9)))}px Segoe UI, sans-serif`;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText('⚔', px + 1, py + 1);
      ctx.fillStyle = clanColor(w);
      ctx.fillText('⚔', px, py);
      if (s >= 2.2) {
        ctx.font = 'italic 600 10px Segoe UI, sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(name, px + 1, py + 13);
        ctx.fillStyle = '#f0dcc0';
        ctx.fillText(name, px, py + 12);
      }
    }
    ctx.restore();
  }
  function drawWar(s, t, close) {
    if (!close) drawFields(s);
    if (snap.sieges && snap.sieges.length) {
      ctx.save();
      if (close) siegeLabels(s);
      else drawSieges(s, t);
      ctx.restore();
    }
    if (!close) drawWarAims(s, t);
    if (!snap.raids && !snap.battles) return;
    const byId = new Map(snap.settlements.map((st) => [st.id, st]));
    ctx.save();
    if (!close) {
      for (const [a, b0, , kind, cx, cy, , , hold] of snap.raids || []) {
        const A = byId.get(a), B = hold ? { x: hold[0], y: hold[1] } : byId.get(b0), b = b0;
        if (!A || !B || !onMap(B.x, B.y)) continue; // a host marches to the ground where it will stand
        // from where the men are now (drawn marching, see drawColumns) to where they are going
        const w = cx != null && kind !== 2 ? raidWas.get(`${a}|${b}`) : null, rx = w ? w.x : A.x, ry = w ? w.y : A.y;
        if (w && w.ang != null && Math.cos(w.ang - Math.atan2(B.y - ry, B.x - rx)) < 0) continue; // going home: no arrow
        const x1 = sx(rx), y1 = sy(ry), x2 = sx(B.x), y2 = sy(B.y), l = Math.hypot(x2 - x1, y2 - y1) || 1;
        if (l < 40) continue;
        const ux = (x2 - x1) / l, uy = (y2 - y1) / l, ex = x2 - ux * 18, ey = y2 - uy * 18;
        ctx.strokeStyle = hold ? 'rgba(235,225,200,0.9)' : 'rgba(220,50,40,0.9)';
        ctx.lineWidth = 3;
        ctx.setLineDash([10, 6]);
        ctx.lineDashOffset = -t * 20;
        ctx.beginPath();
        ctx.moveTo(x1 + ux * 14, y1 + uy * 14);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = hold ? 'rgba(235,225,200,0.95)' : 'rgba(220,50,40,0.95)';
        ctx.beginPath();
        ctx.moveTo(ex + ux * 10, ey + uy * 10);
        ctx.lineTo(ex - uy * 7, ey + ux * 7);
        ctx.lineTo(ex + uy * 7, ey - ux * 7);
        ctx.closePath();
        ctx.fill();
      }
    }
    for (const B of snap.battles || []) {
      if (!onMap(B[0], B[1])) continue;
      if (B[3] != null) {
        if (close) battleLabels(B, s);
        else drawBattle(B, s, t);
        continue;
      }
      const [x, y, state] = B;
      const px = sx(x), py = sy(y);
      if (close) {
        if (state === 1) {
          // dust kicked up, and blades catching the light
          circle(px, py, s * 2.6, 'rgba(200,50,30,0.12)');
          for (let k = 0; k < 9; k++) circle(px + Math.sin(t * 1.3 + k * 2) * s * 1.8, py + Math.cos(t * 1.1 + k * 1.7) * s * 1.2, s * (0.8 + 0.35 * Math.sin(t + k)), 'rgba(190,170,135,0.32)');
          ctx.strokeStyle = 'rgba(255,245,210,0.95)';
          ctx.lineWidth = Math.max(1.5, s * 0.12);
          ctx.beginPath();
          for (let k = 0; k < 4; k++) {
            if (Math.sin(t * 13 + k * 3.1) < -0.2) continue;
            const a = h(k, Math.floor(t * 6)) * Math.PI * 2, rx = px + Math.cos(a) * s * 1.2, ry = py + Math.sin(a) * s * 0.8;
            ctx.moveTo(rx - s * 0.25, ry - s * 0.25);
            ctx.lineTo(rx + s * 0.25, ry + s * 0.25);
            ctx.moveTo(rx + s * 0.25, ry - s * 0.25);
            ctx.lineTo(rx - s * 0.25, ry + s * 0.25);
          }
          ctx.stroke();
        }
      } else if (state === 1) {
        const pulse = 1 + 0.25 * Math.sin(t * 6);
        // beside the settlement's own marker, not hidden under it
        const qx = px + 22, qy = py - 18;
        ctx.strokeStyle = 'rgba(220,50,40,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px + 6, py - 4);
        ctx.lineTo(qx - 8, qy + 6);
        ctx.stroke();
        circle(qx, qy, 11 * pulse, 'rgba(200,40,30,0.55)');
        ctx.font = '700 14px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffe0c0';
        ctx.fillText('⚔', qx, qy + 5);
      }
    }
    ctx.restore();
    if (!close) drawNotes();
  }

  // Homes are drawn shape by shape (walls, roof courses, snow), the largest steady cost of a frame in town.
  // A home looks the same frame after frame, so each is painted once into its own small picture, at a
  // sharpness a little above the zoom, and that picture is stamped down after; it is painted again only
  // when the home, the snow on it or the zoom step changes.
  const homePics = new Map();
  let homePicFrame = 0, homePicBytes = 0;
  const HOME_PIC_BYTES = 48e6, HOME_STEP = Math.pow(2, 0.25);
  function homePic(b, f, s) {
    const snowQ = Math.round(snowNow * 12) / 12;
    const sq = Math.pow(HOME_STEP, Math.ceil(Math.log(s * dpr) / Math.log(HOME_STEP))); // device pixels a tile, a step up
    const key = b.kind + '|' + b.style + '|' + (b.w || 0) + '|' + (f.town ? 1 : 0) + '|' + f.r.toFixed(3) + '|' + (f.wing ? 1 : 0) + '|' + snowQ + '|' + sq.toFixed(2) + '|' + (glOn ? 1 : 0);
    let e = homePics.get(b.id);
    if (!e || e.key !== key) {
      const R = 1.25; // tiles from the middle to the picture's edge (the house, its back wing and shadow)
      const n = Math.max(4, Math.ceil(sq * R * 2));
      if (e) homePicBytes -= e.c.width * e.c.height * 4;
      const c = e && e.c.width === n ? e.c : document.createElement('canvas');
      c.width = c.height = n;
      const g = c.getContext('2d'), keep = ctx, keepSnow = snowNow;
      g.clearRect(0, 0, n, n);
      g.setTransform(1, 0, 0, 1, n / 2, n / 2);
      ctx = g;
      snowNow = snowQ;
      noBaked = glOn;
      painting = true;
      try {
        if (f.town) drawTownHome(b, 0, 0, sq, f.r, f.wing);
        else {
          drawHome(b.style, 0, 0, sq, b.id);
          roofSnow(b, 0, 0, sq);
        }
      } finally {
        ctx = keep;
        snowNow = keepSnow;
        noBaked = false;
        painting = false;
      }
      e = { key, c, sq, R: n / 2 / sq, ver: (e ? e.ver : 0) + 1 };
      homePics.set(b.id, e);
      homePicBytes += n * n * 4;
    }
    e.used = homePicFrame;
    return e;
  }
  // Public buildings the same way: their still parts (walls, roofs, the snow on them) painted once into a
  // picture kept with the homes' (same budget), the moving parts (sails, wheel, smoke, the forge's glow)
  // drawn over it each frame. Everything that changes the still look is in the key.
  function civicPic(b, s) {
    const snowQ = Math.round(snowNow * 12) / 12;
    const sq = Math.pow(HOME_STEP, Math.ceil(Math.log(s * dpr) / Math.log(HOME_STEP)));
    const flag = b.kind === 'hall' || b.kind === 'castle' ? clanColor((snap.settlements[b.settle - 1] || {}).clan) : '';
    const key = 'c|' + b.kind + (b.mem ? b.mem.down + b.mem.mk + Math.round(b.mem.old * 10) : '') + '|' + b.style + '|' + snowQ + '|' + sq.toFixed(2) + '|' + (glOn ? 1 : 0) + '|' + flag;
    let e = homePics.get(b.id);
    if (!e || e.key !== key) {
      const R = 1.9; // tiles from the middle to the picture's edge: the widest kinds (cathedral, castle, henge) with their shadow
      const n = Math.max(4, Math.ceil(sq * R * 2));
      if (e) homePicBytes -= e.c.width * e.c.height * 4;
      const c = e && e.c.width === n ? e.c : document.createElement('canvas');
      c.width = c.height = n;
      const g = c.getContext('2d'), keep = ctx, keepSnow = snowNow;
      g.clearRect(0, 0, n, n);
      g.setTransform(1, 0, 0, 1, n / 2, n / 2);
      ctx = g;
      snowNow = snowQ;
      noBaked = glOn;
      painting = true;
      civPart = 1;
      try {
        drawCivic(b, 0, 0, sq, 0);
        if (b.kind !== 'barrow' && b.kind !== 'mound' && b.kind !== 'henge' && b.kind !== 'spring' && b.kind !== 'memorial') roofSnow(b, 0, 0, sq);
      } finally {
        ctx = keep;
        snowNow = keepSnow;
        noBaked = false;
        painting = false;
        civPart = 0;
      }
      e = { key, c, sq, R: n / 2 / sq, ver: (e ? e.ver : 0) + 1 };
      homePics.set(b.id, e);
      homePicBytes += n * n * 4;
    }
    e.used = homePicFrame;
    return e;
  }
  // forget the pictures of homes not seen for longest, past the budget
  function trimHomePics() {
    homePicFrame++;
    if (homePicBytes <= HOME_PIC_BYTES) return;
    const old = [...homePics].sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of old) {
      if (homePicBytes <= HOME_PIC_BYTES * 0.8 || e.used >= homePicFrame - 1) break;
      homePicBytes -= e.c.width * e.c.height * 4;
      homePics.delete(k);
    }
  }

  // how tall each kind of public building stands (tiles), for the shadows the sun casts
  const CIVIC_H = { well: 0.2, shrine: 0.45, granary: 0.6, kiln: 0.5, forge: 0.55, hall: 0.9, temple: 1.0, market: 0.35, mill: 0.7, school: 0.7, windmill: 1.2, monastery: 0.9, castle: 1.4, guildhall: 0.95, university: 1.0, cathedral: 1.4, mound: 0.3, henge: 0.45, tomb: 0.5 };
  function drawHut(b, s, t) {
    // where the fit put it: its middle, turn and size (see fitSettlement)
    const f = fit.at.get(b.id) || { x: b.x + 0.5, y: b.y + 0.5, r: 0, k: 1, kb: 1, box: [0.5, 0.5, 0, 0] };
    const cx = sx(f.x), cy = sy(f.y);
    const hx = f.box[0] * f.kb * s, hy = f.box[1] * f.kb * s, ox = f.box[2] * f.kb * s, oy = f.box[3] * f.kb * s;
    if (!b.built && b.burnt && b.progress < 0.05) {
      // burnt out: blackened ground, charred posts and ash
      const r = Math.min(hx, hy);
      circle(cx, cy, r * 1.05, 'rgba(30,24,20,0.75)');
      circle(cx + r * 0.2, cy - r * 0.1, r * 0.55, 'rgba(70,64,60,0.7)');
      ctx.strokeStyle = '#1a1410';
      ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = h(b.id, 60 + k) * Math.PI * 2;
        ctx.moveTo(cx + Math.cos(a) * r * 0.2, cy + Math.sin(a) * r * 0.2);
        ctx.lineTo(cx + Math.cos(a) * r * 0.85, cy + Math.sin(a) * r * 0.85);
      }
      ctx.stroke();
      if (Math.sin(t * 2 + b.id) > 0.3) circle(cx + (h(b.id, 64) - 0.5) * r, cy + (h(b.id, 65) - 0.5) * r, Math.max(0.8, s * 0.06), 'rgba(255,120,40,0.8)'); // embers
      return;
    }
    if (!b.built && b.fell && b.progress < 0.05) {
      // thrown down by the earthquake or the storm: a heap of broken walls and timbers
      const r = Math.min(hx, hy);
      circle(cx, cy, r * 0.95, 'rgba(92,80,66,0.55)');
      const stone = b.style === 'stone' ? '#8e8a80' : b.style === 'mud' ? '#a9865c' : '#7a5c3c';
      for (let k = 0; k < 7; k++) {
        const a = h(b.id, 70 + k) * Math.PI * 2, d = h(b.id, 80 + k) * r * 0.75, w = r * (0.22 + h(b.id, 90 + k) * 0.2);
        ctx.fillStyle = k % 3 === 2 ? '#5e4630' : stone;
        ctx.fillRect(cx + Math.cos(a) * d - w / 2, cy + Math.sin(a) * d - w / 2, w, w * 0.7);
      }
      return;
    }
    if (!b.built) {
      // staked out on its plot, filling in as the work goes on
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(f.r);
      ctx.translate(ox, oy);
      ctx.strokeStyle = '#a07a4a';
      ctx.lineWidth = Math.max(1, s * 0.08);
      ctx.setLineDash([Math.max(2, s * 0.15), Math.max(2, s * 0.15)]);
      ctx.beginPath();
      if (b.kind === 'hut' && b.style === 'hide') ctx.arc(0, 0, Math.min(hx, hy) * 0.95, 0, Math.PI * 2);
      else ctx.rect(-hx * 0.95, -hy * 0.95, hx * 1.9, hy * 1.9);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(160,122,74,0.5)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, Math.min(hx, hy) * 0.85, -Math.PI / 2, -Math.PI / 2 + b.progress * Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    if ((f.town || b.kind === 'hut') && !window.__noHomePics) {
      const e = homePic(b, f, s), r = e.R * s * f.k;
      if (b.fire) ctx.drawImage(e.c, cx - r, cy - r, r * 2, r * 2); // under its flames, which are drawn later
      else stampPic(e, cx - r, cy - r, r * 2, r * 2);
      maskStamp((m) => m.drawImage(e.c, cx - r, cy - r, r * 2, r * 2), f.town ? (b.w === 2 ? 0.75 : 0.6) : b.style === 'hide' ? 0.4 : 0.5);
      return;
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(f.k, f.k);
    if (f.town) drawTownHome(b, 0, 0, s, f.r, f.wing);
    else if (b.kind === 'hut') {
      // size follows the household's wealth (set in fitSettlement, with a little jitter so a village does not look stamped out)
      drawHome(b.style, 0, 0, s, b.id);
      roofSnow(b, 0, 0, s);
    } else {
      if (b.holy >= 20) {
        // a holy place known far and wide: a soft light about it
        const R = s * (1.4 + Math.min(1.6, b.holy / 40)), g = ctx.createRadialGradient(0, 0, s * 0.3, 0, 0, R);
        g.addColorStop(0, `rgba(255,226,140,${Math.min(0.35, 0.1 + b.holy / 300)})`);
        g.addColorStop(1, 'rgba(255,226,140,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, R, 0, Math.PI * 2);
        ctx.fill();
      }
      const pic = b.kind !== 'spring' && !window.__noHomePics;
      if (pic) {
        // the still parts from the cached picture, the moving parts live on top
        const e = civicPic(b, s), r = e.R * s;
        // kinds with no moving parts go to the card as sprites; the rest keep their picture under the live parts
        if (gpuPics && !b.fire && !CIVIC_LIVE.has(b.kind)) stampPic(e, cx - r * f.k, cy - r * f.k, r * 2 * f.k, r * 2 * f.k);
        else ctx.drawImage(e.c, -r, -r, r * 2, r * 2);
        civPart = 2;
      }
      noBaked = glOn;
      drawCivic(b, 0, 0, s, t);
      noBaked = false;
      civPart = 0;
      // its bulk in the height mask: the fitted footprint, as tall as its kind
      const ht = CIVIC_H[b.kind] || 0;
      if (ht) maskStamp((m) => {
        m.save();
        m.translate(cx, cy);
        m.rotate(f.r);
        m.translate(ox, oy);
        const k = f.k, round = b.kind === 'granary' || b.kind === 'kiln' || b.kind === 'shrine' || b.kind === 'well' || b.kind === 'windmill';
        m.beginPath();
        if (round) m.arc(0, 0, Math.min(hx, hy) * 0.85 * k, 0, Math.PI * 2);
        else m.rect(-hx * 0.85 * k, -hy * 0.85 * k, hx * 1.7 * k, hy * 1.7 * k);
        m.fill();
        m.restore();
      }, ht);
      if (!pic && b.kind !== 'barrow' && b.kind !== 'mound' && b.kind !== 'henge' && b.kind !== 'spring' && b.kind !== 'memorial') roofSnow(b, 0, 0, s);
    }
    ctx.restore();
  }

  function drawFire(st, s, t, night) {
    const fx = sx(st.x), fy = sy(st.y);
    if (!st.fire) {
      // no fire yet: a ring of sleeping hollows in the grass
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + 0.4;
        circle(fx + Math.cos(a) * s * 0.6, fy + Math.sin(a) * s * 0.6, s * 0.2, '#5d6b3a');
      }
      return;
    }
    const f = 0.8 + 0.2 * Math.sin(t * 11) * Math.sin(t * 7.3);
    if (s < 12) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        circle(fx + Math.cos(a) * s * 0.55, fy + Math.sin(a) * s * 0.55, s * 0.14, '#6e6a62');
      }
      ctx.save();
      ctx.shadowColor = '#ff9a3a';
      ctx.shadowBlur = s * (night ? 2 : 0.8);
      circle(fx, fy, s * 0.38 * f, '#ff7a2a');
      circle(fx, fy - s * 0.05, s * 0.22 * f, '#ffc04a');
      ctx.restore();
    } else drawFireRing(st, fx, fy, s, t, f, night);
    if (Math.random() < 0.3) sparks.push({ x: st.x + (Math.random() - 0.5) * 0.3, y: st.y, life: 0 });
  }
  // Up close the town fire is a real hearth: log benches round it where a square has room, a bed of ash, a ring
  // of fieldstones (each its own shape, lit from the top left, capped with snow in winter), logs laid crossways
  // and charred at the ends, glowing embers, and flames as flickering tongues leaning with the wind.
  // the still parts of a hearth (benches, ash, stones, logs), painted once per zoom step and snow, then stamped
  const hearthPics = new Map();
  function hearthPic(st, s) {
    const S = Math.pow(2, Math.round(Math.log2(s * dpr) * 4) / 4), sn = Math.round(snowNow * 8) / 8, pl = st.plan, big = pl && pl.sq >= 1.7;
    const key = `${S}|${sn}|${big ? 1 : 0}`, hit = hearthPics.get(st.id);
    if (hit && hit.key === key) return hit;
    const R = big ? 2.2 : 0.95, n = Math.ceil(R * 2 * S) + 2;
    const c = (hit && hit.c.width === n && hit.c) || document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    paintHearth(g, st, n / 2, n / 2, S, sn, big);
    const out = { key, c, n, S };
    hearthPics.set(st.id, out);
    return out;
  }
  function paintHearth(g, st, fx, fy, s, snow, big) {
    const id = st.id * 131;
    if (big) {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.75 + (h(id, 1) - 0.5) * 0.4, r = s * 1.45;
        g.save();
        g.translate(fx + Math.cos(a) * r, fy + Math.sin(a) * r);
        g.rotate(a + Math.PI / 2);
        const L = s * 0.95, Wd = s * 0.2;
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.beginPath();
        g.roundRect(-L / 2 + s * 0.05, -Wd / 2 + s * 0.08, L, Wd, Wd / 2);
        g.fill();
        g.fillStyle = '#7a5a38';
        g.beginPath();
        g.roundRect(-L / 2, -Wd / 2, L, Wd, Wd / 2);
        g.fill();
        g.fillStyle = 'rgba(255,230,190,0.22)';
        g.fillRect(-L / 2 + Wd * 0.3, -Wd * 0.38, L - Wd * 0.6, Wd * 0.22);
        g.fillStyle = '#b08e62'; // the sawn ends
        for (const e of [-1, 1]) {
          g.beginPath();
          g.ellipse((e * (L - Wd * 0.3)) / 2, 0, Wd * 0.15, Wd * 0.45, 0, 0, Math.PI * 2);
          g.fill();
        }
        if (snow > 0.05) {
          g.fillStyle = `rgba(240,244,250,${Math.min(0.9, snow)})`;
          g.beginPath();
          g.roundRect(-L / 2 + Wd * 0.2, -Wd * 0.45, L - Wd * 0.4, Wd * 0.45, Wd * 0.2);
          g.fill();
        }
        g.restore();
      }
    }
    // the bed of ash, wider than the ring
    const ash = g.createRadialGradient(fx, fy, 0, fx, fy, s * 0.85);
    ash.addColorStop(0, 'rgba(48,42,38,0.85)');
    ash.addColorStop(0.55, 'rgba(90,84,78,0.55)');
    ash.addColorStop(1, 'rgba(110,104,96,0)');
    g.fillStyle = ash;
    g.beginPath();
    g.arc(fx, fy, s * 0.85, 0, Math.PI * 2);
    g.fill();
    // the stones
    const n = 11;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + h(id, 10 + k) * 0.25, r = s * (0.56 + (h(id, 30 + k) - 0.5) * 0.06);
      const X = fx + Math.cos(a) * r, Y = fy + Math.sin(a) * r, z = s * (0.12 + h(id, 50 + k) * 0.06), tone = 96 + h(id, 70 + k) * 40;
      const blob = (ox, oy, zz) => {
        g.beginPath();
        for (let j = 0; j < 7; j++) {
          const b = (j / 7) * Math.PI * 2, q = zz * (0.8 + h(id + k, 90 + j) * 0.35);
          const px = X + ox + Math.cos(b) * q, py = Y + oy + Math.sin(b) * q * 0.85;
          if (j) g.lineTo(px, py);
          else g.moveTo(px, py);
        }
        g.closePath();
        g.fill();
      };
      g.fillStyle = 'rgba(0,0,0,0.3)';
      blob(z * 0.3, z * 0.4, z);
      g.fillStyle = `rgb(${tone},${tone - 4},${tone - 10})`;
      blob(0, 0, z);
      g.fillStyle = snow > 0.05 ? `rgba(240,244,250,${Math.min(0.9, snow)})` : 'rgba(255,250,236,0.25)';
      blob(-z * 0.22, -z * 0.25, z * 0.55);
      // the side toward the fire scorched
      g.fillStyle = 'rgba(30,24,20,0.3)';
      blob(-Math.cos(a) * z * 0.3, -Math.sin(a) * z * 0.3, z * 0.55);
    }
    // logs laid crossways, charred toward the middle
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI + h(id, 120 + k) * 0.5, L = s * 0.62, Wd = s * 0.1;
      g.save();
      g.translate(fx, fy);
      g.rotate(a);
      const lg = g.createLinearGradient(-L / 2, 0, L / 2, 0);
      lg.addColorStop(0, '#6e5034');
      lg.addColorStop(0.3, '#2a2220');
      lg.addColorStop(0.7, '#2a2220');
      lg.addColorStop(1, '#6e5034');
      g.fillStyle = lg;
      g.beginPath();
      g.roundRect(-L / 2, -Wd / 2, L, Wd, Wd / 2);
      g.fill();
      g.restore();
    }
  }
  function drawFireRing(st, fx, fy, s, t, f, night) {
    const id = st.id * 131;
    if (night) {
      // firelight thrown on the ground round about
      const gl = ctx.createRadialGradient(fx, fy, s * 0.3, fx, fy, s * 2.4);
      gl.addColorStop(0, `rgba(255,150,60,${0.42 * f})`);
      gl.addColorStop(0.5, `rgba(255,120,40,${0.16 * f})`);
      gl.addColorStop(1, 'rgba(255,110,30,0)');
      circle(fx, fy, s * 2.4, gl);
    }
    const hp = hearthPic(st, s), k = s / hp.S;
    ctx.drawImage(hp.c, fx - (hp.n / 2) * k, fy - (hp.n / 2) * k, hp.n * k, hp.n * k);
    // embers
    ctx.save();
    // (in two batches, brighter and dimmer, so it stays a couple of fills)
    for (const hot of [0, 1]) {
      ctx.fillStyle = hot ? 'rgba(255,190,70,0.95)' : 'rgba(230,80,30,0.8)';
      ctx.beginPath();
      for (let k = 0; k < 14; k++) {
        const glow = 0.5 + 0.5 * Math.sin(t * (2 + h(id, 180 + k) * 3) + k);
        if ((glow > 0.5 ? 1 : 0) !== hot) continue;
        const a = h(id, 140 + k) * 6.283, r = s * 0.28 * Math.sqrt(h(id, 160 + k)), X = fx + Math.cos(a) * r, Y = fy + Math.sin(a) * r, z = s * 0.025 + glow * s * 0.012;
        ctx.moveTo(X + z, Y);
        ctx.arc(X, Y, z, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    // flames: tongues leaning with the wind, red outside, yellow at the heart, over a soft glow
    const gw = ctx.createRadialGradient(fx, fy - s * 0.1, 0, fx, fy - s * 0.1, s * (night ? 1.1 : 0.6));
    gw.addColorStop(0, `rgba(255,170,70,${(night ? 0.55 : 0.3) * f})`);
    gw.addColorStop(1, 'rgba(255,140,50,0)');
    circle(fx, fy - s * 0.1, s * (night ? 1.1 : 0.6), gw);
    const lean = 0.25 + 0.1 * Math.sin(t * 1.7);
    const tongue = (k, size, col) => {
      const ph = t * (7 + k * 1.3) + k * 2.1, a = (k / 5) * Math.PI * 2 + h(id, 200 + k), r = s * 0.1;
      const bx = fx + Math.cos(a) * r, by = fy + Math.sin(a) * r * 0.8;
      const hgt = s * size * (0.85 + 0.25 * Math.sin(ph)) * f, wd = s * size * 0.38;
      const tx = bx + hgt * lean + Math.sin(ph * 1.3) * wd * 0.3, ty = by - hgt;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(bx - wd, by);
      ctx.quadraticCurveTo(bx - wd * 0.9, by - hgt * 0.55, tx, ty);
      ctx.quadraticCurveTo(bx + wd * 0.9, by - hgt * 0.5, bx + wd, by);
      ctx.arc(bx, by, wd, 0, Math.PI);
      ctx.fill();
    };
    for (let k = 0; k < 5; k++) tongue(k, 0.42, 'rgba(232,84,30,0.9)');
    for (let k = 0; k < 4; k++) tongue(k + 7, 0.3, 'rgba(255,160,50,0.95)');
    for (let k = 0; k < 3; k++) tongue(k + 13, 0.17, 'rgba(255,236,150,0.95)');
    ctx.restore();
  }
  let sparks = [];

  // warm low sun at dawn and dusk, and a soft vignette that frames the map
  function drawLight(tod) {
    let warm = 0;
    if (tod > 0.6 && tod < 0.78) warm = Math.sin(((tod - 0.6) / 0.18) * Math.PI);
    if (tod < 0.12) warm = Math.sin((tod / 0.12) * Math.PI) * 0.7;
    ctx.save();
    if (warm > 0.01) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = `rgba(255,150,60,${0.45 * warm})`;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // how dark it is (0 by day, 1 at night) and how warm the low sun is, by the time of day
  function darkAt(tod) {
    let dark = 0;
    if (tod > 0.7) dark = Math.min(1, (tod - 0.7) / 0.08);
    if (tod < 0.06) dark = 1 - tod / 0.06;
    if (tod > 0.97) dark = 1 - (tod - 0.97) / 0.03;
    return Math.max(0, dark);
  }
  function warmAt(tod) {
    let warm = 0;
    if (tod > 0.6 && tod < 0.78) warm = Math.sin(((tod - 0.6) / 0.18) * Math.PI);
    if (tod < 0.12) warm = Math.sin((tod / 0.12) * Math.PI) * 0.7;
    return Math.max(0, warm);
  }

  // ---- the GPU layer ----
  let onUI = false, frameS = 0, frameClose = false, glNight = 0, glCost = [];
  function setupGL() {
    if (typeof MapGL === 'undefined' || !window.PIXI || !canvas.parentNode) return;
    const mk = (id) => {
      const c = document.createElement('canvas');
      c.id = id;
      c.className = 'map-layer';
      canvas.parentNode.insertBefore(c, canvas.nextSibling);
      return c;
    };
    uiCanvas = mk('mapui');
    glCanvas = mk('mapgl'); // inserted second, so it sits between the map and the labels
    uctx = uiCanvas.getContext('2d');
    objCanvas = document.createElement('canvas'); // everything built and alive, over the GPU's trees
    octx = objCanvas.getContext('2d');
    lightCanvas = document.createElement('canvas');
    lctx = lightCanvas.getContext('2d');
    maskCanvas = document.createElement('canvas'); // how tall what stands on the ground is (alpha), at half size
    mctx = maskCanvas.getContext('2d');
    MapGL.init(glCanvas, canvas, objCanvas, lightCanvas, maskCanvas).then((on) => {
      glOn = on;
      canvas.parentNode.classList.toggle('gl-on', on);
      if (on) {
        glWater();
        setWaterHoles(true);
      }
    });
  }
  let glWaterAt = 0, glWaterDirty = false, glShoreDirty = false;
  function glWater(shore = true) {
    if (!glOn || !world) return;
    MapGL.setWater(world.W, world.H, world.tiles, T.WATER, (i) => (world.tiles[i] === T.WATER ? Math.min(5, world.res[i]) / 5 : 1));
    // grass sways fully, crops too (and stir more), bushes a little; snow lies still
    const snowy = snap && snap.season !== undefined && seasonAmounts().snow > 0.4;
    MapGL.setLand(world.W, world.H, world.hills, (i) => (snowy ? 0 : world.tiles[i] === T.GRASS ? 1 : world.tiles[i] === T.FIELD ? 2 : world.tiles[i] === T.BUSH ? 0.4 : 0));
    glWaterAt = performance.now();
    glWaterDirty = false;
    glGround();
    if (shore || glShoreDirty) glShore();
    glShoreDirty = false;
  }
  // what the ground is made of, for the GPU's close-up relief: grass, bare earth (fields, worn tracks, washed-out
  // ground, the floor under trees) or sand. Water takes the mean of the land round it, so shores blend smoothly.
  let glMatDirty = false, glMatAt = 0, glMat = null;
  function glGround() {
    glMatAt = performance.now();
    glMatDirty = false;
    if (!glOn || !world) return;
    const WW = world.W, HH = world.H, n = WW * HH;
    if (!glMat || glMat.length !== n * 3) glMat = new Float32Array(n * 3);
    const m = glMat;
    for (let i = 0; i < n; i++) {
      const t = world.tiles[i];
      let g = 0, e = 0, sd = 0;
      if (t === T.GRASS) g = 1;
      else if (t === T.BUSH) {
        g = 0.8;
        e = 0.2;
      } else if (t === T.TREE) {
        g = 0.5;
        e = 0.5;
      }
      else if (t === T.FIELD) e = 1;
      else if (t === T.SAND) sd = 1;
      if (wearLvl && wearLvl[i] && t !== T.WATER) {
        const w = Math.min(1, wearLvl[i] * 0.25);
        e += (g + sd * 0.5) * w;
        g -= g * w;
        sd -= sd * 0.5 * w;
      }
      m[i * 3] = g;
      m[i * 3 + 1] = e;
      m[i * 3 + 2] = sd;
    }
    for (let k = 0; k < erodeList.length; k += 2) {
      const i = erodeList[k], l = erodeList[k + 1];
      if (world.tiles[i] === T.WATER) continue;
      const w = l >= 4 ? (l - 3) * 0.25 : l * 0.28, to = l >= 4 ? 2 : 1;
      for (let c = 0; c < 3; c++) {
        if (c === to) continue;
        m[i * 3 + to] += m[i * 3 + c] * w;
        m[i * 3 + c] *= 1 - w;
      }
    }
    MapGL.setGround(WW, HH, (d) => {
      for (let y = 0; y < HH; y++)
        for (let x = 0; x < WW; x++) {
          const i = y * WW + x, k = i * 4;
          if (world.tiles[i] !== T.WATER) {
            for (let c = 0; c < 3; c++) d[k + c] = Math.min(255, m[i * 3 + c] * 255);
          } else {
            let a = 0, b = 0, c2 = 0, cnt = 0;
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx, yy = y + dy, j = yy * WW + xx;
                if (xx < 0 || yy < 0 || xx >= WW || yy >= HH || world.tiles[j] === T.WATER) continue;
                a += m[j * 3];
                b += m[j * 3 + 1];
                c2 += m[j * 3 + 2];
                cnt++;
              }
            if (!cnt) c2 = cnt = 1;
            d[k] = (a / cnt) * 255;
            d[k + 1] = (b / cnt) * 255;
            d[k + 2] = (c2 / cnt) * 255;
          }
          d[k + 3] = 255;
        }
    });
  }
  // what the waters are and how they run, worked out again only when land and water change places
  let waters = null;
  const watersNow = () => waters || (waters = WaterGL.field(world.W, world.H, (i) => world.tiles[i] === T.WATER, world.fords, world.hills));
  function glShore() {
    if (!glOn || !world || !shoreUp) return;
    MapGL.setCurrents(world.W, world.H, watersNow());
    const w = world.W * SU, h = world.H * SU;
    MapGL.setShore(w, h, (d) => {
      for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++) {
          const fx = (u + 0.5) / SU, fy = (v + 0.5) / SU;
          const sd = shoreAt(fx, fy, vnoise(fx * 0.7, fy * 0.7, 52)), k = (v * w + u) * 4;
          d[k] = Math.max(0, Math.min(255, ((sd + 3) / 6) * 255));
          d[k + 3] = 255;
        }
    });
  }
  // the water left clear for the GPU (on) or painted in 2D (off): the ground is painted again either way
  function setWaterHoles(on) {
    if (waterHoles === on) return;
    waterHoles = on;
    groundKey = '';
    if (world) {
      buildTerrain();
      over = null;
    }
  }
  // from here on the frame draws into the objects layer (over the ground, the water and the GPU's trees)
  function toObjects() {
    glPics.length = 0;
    if (!glOn) return;
    ctx = octx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, objCanvas.width, objCanvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    mctx.setTransform(MK, 0, 0, MK, 0, 0);
    mctx.fillStyle = '#fff';
  }
  // ---- trees on the GPU: pictures for each kind in the season, one sprite per tree up close ----
  const TCELL = 128, TR0 = 44; // a cell's size, and a crown's radius in it
  const LEAF0 = 18; // the first broadleaf cell
  let treeAtlasSK = null, treeMode = 'summer', treeKey = '', treeAtlasVer = 0;
  function treeAtlas() {
    const se = detailSeason || { snow: 0, bare: 0, autumn: 0 };
    const sk = detailSK + '|' + (snap.season === undefined ? '' : snap.season);
    if (sk === treeAtlasSK) return;
    treeAtlasSK = sk;
    treeMode = se.bare >= 0.5 ? 'bare' : se.autumn > 0 ? 'autumn' : 'summer';
    // cells: 0 the shadow, 1 a conifer's, 2-17 conifers (4 kinds x 4 shapes), then broadleaves: summer 12 colourings x 4 shapes, autumn 20 x 4, bare 16 and the shadows of their limbs
    const n = LEAF0 + (treeMode === 'summer' ? 48 : treeMode === 'autumn' ? 80 : BARE_N * 2), cols = 10;
    const c = document.createElement('canvas');
    c.width = cols * TCELL;
    c.height = Math.ceil(n / cols) * TCELL;
    const g = c.getContext('2d');
    const at = (k) => [(k % cols) * TCELL + TCELL / 2, Math.floor(k / cols) * TCELL + TCELL / 2];
    // the shadow: a soft dark pool, a crown's width
    {
      const [x, y] = at(0), gr = g.createRadialGradient(x, y, TR0 * 0.2, x, y, TR0 * 1.05);
      gr.addColorStop(0, 'rgba(10,25,10,0.42)');
      gr.addColorStop(0.7, 'rgba(10,25,10,0.3)');
      gr.addColorStop(1, 'rgba(10,25,10,0)');
      g.fillStyle = gr;
      g.fillRect(x - TCELL / 2, y - TCELL / 2, TCELL, TCELL);
    }
    // a conifer's shadow tapers to a point, away from the sun (the sprite is turned to lie that way)
    {
      const [x, y] = at(1);
      for (let k = 0; k < 7; k++) {
        const q = 1 - k * 0.11;
        g.fillStyle = 'rgba(8,20,14,0.1)';
        g.beginPath();
        g.moveTo(x + TR0 * 1.3 * q, y);
        g.quadraticCurveTo(x + TR0 * 0.35, y + TR0 * 0.62 * q, x - TR0 * 0.35, y + TR0 * 0.92 * q);
        g.quadraticCurveTo(x - TR0 * 1.25 * q, y, x - TR0 * 0.35, y - TR0 * 0.92 * q);
        g.quadraticCurveTo(x + TR0 * 0.35, y - TR0 * 0.62 * q, x + TR0 * 1.3 * q, y);
        g.fill();
      }
    }
    const was = gs;
    gs = se;
    const SHAPES = [101, 2203, 3307, 4409, 5501, 6607];
    for (let d = 0; d < 4; d++) for (let k = 0; k < 4; k++) drawConifer(g, ...at(2 + d * 4 + k), TR0, SHAPES[k] + d * 977, d);
    if (treeMode === 'summer') {
      for (let v = 0; v < 12; v++) for (let k = 0; k < 4; k++) treeBody(g, ...at(LEAF0 + v * 4 + k), TR0, SHAPES[k], CROWN_SHADE[(v / 4) | 0][v % 4]);
    } else if (treeMode === 'autumn') {
      for (let b = 0; b < 4; b++) for (let a = 0; a < 5; a++) for (let k = 0; k < 4; k++) treeBody(g, ...at(LEAF0 + (b * 5 + a) * 4 + k), TR0, SHAPES[k], autumnCrown(CROWNS[b], 0, 0, 0, se.autumn, a));
    } else {
      for (let k = 0; k < BARE_N; k++) {
        drawBareTree(g, ...at(LEAF0 + k), TR0, BARE0 + k * 131, false);
        // the limbs' own thin shadow on the snow
        g.lineCap = 'round';
        g.strokeStyle = 'rgba(38,50,76,0.34)';
        strokeLimbs(g, ...at(LEAF0 + BARE_N + k), TR0, limbsOf(BARE0 + k * 131, 4), 0, 3, (d) => TR0 * LIMB_W[d] * 1.25);
        g.lineCap = 'butt';
      }
      if (!woodsMade) woodsPicture(c, at); // once is enough: from afar the snow on the boughs hardly shows
    }
    gs = was;
    MapGL.setTreeAtlas(c, TCELL, n);
    treeAtlasVer++;
  }
  // A piece of bare winter wood that repeats without a seam, WOODS_T tiles across, put together from the same trees
  // as the close view: the GPU lays it over the broadleaf woods of the far map, whose baked trees are in leaf
  const WOODS_T = 32, WOODS_P = 24;
  let woodsMade = false;
  function woodsPicture(atlas, at) {
    const n = WOODS_T * WOODS_P, c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d'), k0 = WOODS_P / TR0;
    for (const pass of [BARE_N, 0])
      for (let q = 0; q < WOODS_T * WOODS_T * 1.5; q++) {
        const cell = (h(q, 84) * BARE_N) | 0, a = h(q, 85) * 6.283, z = k0 * (0.4 + h(q, 86) * 0.42);
        const X = ((q % WOODS_T) + 0.5 + (h(q, 87) - 0.5) * 0.95) * WOODS_P + (pass ? 4 : 0), Y = ((Math.floor(q / WOODS_T) % WOODS_T) + 0.5 + (h(q, 88) - 0.5) * 0.95) * WOODS_P + (pass ? 5 : 0);
        const [ax, ay] = at(LEAF0 + pass + cell), R = TCELL * 0.71 * z;
        for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) {
          if (X + dx < -R || Y + dy < -R || X + dx > n + R || Y + dy > n + R) continue;
          g.setTransform(z * Math.cos(a), z * Math.sin(a), -z * Math.sin(a), z * Math.cos(a), X + dx, Y + dy);
          g.drawImage(atlas, ax - TCELL / 2, ay - TCELL / 2, TCELL, TCELL, -TCELL / 2, -TCELL / 2, TCELL, TCELL);
        }
      }
    MapGL.setWoods(c, WOODS_T);
    woodsMade = true;
  }
  function treeCell(x, y, i, conifer) {
    const shape = (h(i, 66) * 4) | 0;
    if (conifer) return 2 + coniferKind(x, y, i) * 4 + shape;
    if (treeMode === 'bare') return LEAF0 + ((h(i, 66) * BARE_N) | 0);
    if (treeMode === 'autumn') return LEAF0 + (((h(i, 65) * 4) | 0) * 5 + autumnPick(x, y, i)) * 4 + shape;
    const [deep, k] = crownPick(x, y, i);
    return LEAF0 + (deep * 4 + k) * 4 + shape;
  }
  // the trees of the close-up squares that are painted (the others still show the baked map's trees)
  function gpuTrees(s) {
    if (!detailWant(s)) {
      if (seasonAmounts().snow > 0) treeAtlas(); // the far map's bare woods are made from it
      return false;
    }
    treeAtlas();
    const [cx0, cx1, cy0, cy1] = detailRange(s), ready = [];
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const e = detail.get(cy * 4096 + cx);
        if (e && !e.dirty && e.P === detailP && e.sk === detailSK) ready.push(cy * 4096 + cx);
      }
    const key = ready.join(',') + '|' + treeAtlasVer + '|' + detailP + '|' + wallVer;
    if (key !== treeKey) {
      treeKey = key;
      const list = [];
      for (const k of ready) {
        const x0 = (k % 4096) * CH, y0 = Math.floor(k / 4096) * CH;
        for (let y = y0; y < Math.min(world.H, y0 + CH); y++)
          for (let x = x0; x < Math.min(world.W, x0 + CH); x++) {
            const i = y * world.W + x;
            if (world.tiles[i] !== T.TREE) continue;
            const [tx, ty, tr, con] = treeShape(x, y, i, world.res[i]);
            if (wallVer && onWall(tx, ty)) continue; // no tree grows through a wall or a gateway
            // each conifer a touch lighter or darker, bluer or browner than the next
            const q = con ? h(i, 79) : 0, l = 255 - 40 * h(i, 80), cell = treeCell(x, y, i, con), bare = treeMode === 'bare' && !con;
            const tint = con ? (Math.round(l * (0.86 + 0.14 * q)) << 16) | (Math.round(l) << 8) | Math.round(l * (1 - 0.14 * q)) : bare ? (Math.round(l) * 0x10101) : 0xffffff;
            // a bare tree is turned its own way, so no two look alike
            list.push([tx, ty, tr * (bare ? 1.1 : 1), cell, h(i, 68) * 6.283, con ? 1 : bare ? cell + BARE_N : 0, tint, bare ? h(i, 69) * 6.283 : 0]);
            // and saplings and hazel stems show between the big trees once the leaves are down
            if (bare && h(i, 83) < 0.45) {
              const sc = LEAF0 + ((h(i, 89) * BARE_N) | 0), sx_ = x + 0.12 + h(i, 91) * 0.76, sy_ = y + 0.12 + h(i, 92) * 0.76;
              if (!(wallVer && onWall(sx_, sy_))) list.push([sx_, sy_, 0.2 + h(i, 93) * 0.16, sc, h(i, 94) * 6.283, sc + BARE_N, 0xf0ece8, h(i, 95) * 6.283]);
            }
          }
      }
      MapGL.setTrees(list);
    }
    return true;
  }
  // ---- the weather (sky.js), easing from one state of the sky to the next over a few seconds ----
  let sky = null;
  function stepSky(dt) {
    const lies = snap.season === undefined ? 0 : seasonAmounts().snow;
    const gale = snap.settlements.some((st) => st.gale && Math.hypot(st.x - cam.x, st.y - cam.y) < 45);
    const to = window.__sky ? { rain: 0, snow: 0, fog: 0, wind: 0.35, storm: 0, ...window.__sky } : Sky.at(snap, lies, gale);
    if (!sky) sky = { ...to };
    else for (const k in to) sky[k] += Math.max(-dt * 0.3, Math.min(dt * 0.3, to[k] - sky[k]));
  }
  // how far the clouds hide the sun, 0 (clear) to 1
  const gloom = () => (sky ? Math.min(1, Math.max(sky.rain * 0.9, sky.storm, sky.snow * 0.75, sky.fog * 0.6)) : 0);
  // where the light comes from for the lie of the land: opposite the shadows, fading at night and under rain
  function sunLight(tod) {
    const [dx, dy] = sunShadow(tod), l = Math.hypot(dx, dy) || 1, f = Math.max(0, Math.min(1, (tod - 0.06) / 0.64));
    const day = 1 - darkAt(tod);
    return [-dx / l, -dy / l, Math.sin(Math.PI * f) * 0.8, (0.55 + 0.45 * day) * (1 - 0.6 * gloom())];
  }
  // which way the shadows fall (tile units for a crown of radius 1), from the time of day
  function sunShadow(tod) {
    const f = Math.max(0, Math.min(1, (tod - 0.06) / 0.64)), elev = Math.sin(Math.PI * f);
    const long = 1 + 1.3 * (1 - elev);
    return [-(1 - 2 * f) * 0.55 * long, (0.22 + 0.18 * (1 - elev)) * long];
  }

  // from here on the frame draws into the label layer, over the lit world
  function toUI(s, close) {
    frameS = s;
    frameClose = close;
    if (!glOn) return;
    ctx = uctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, uiCanvas.width, uiCanvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    onUI = true;
  }
  // firelight and lit doorways, a quarter of the screen's size: the GPU lights the ground and houses with it
  // (each light is a soft round sprite, made once for each colour, so a town full of doors stays cheap)
  const glowSprites = new Map();
  function glowSprite(c) {
    let g = glowSprites.get(c);
    if (g) return g;
    g = document.createElement('canvas');
    g.width = g.height = 64;
    const x = g.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${c},1)`);
    gr.addColorStop(0.35, `rgba(${c},0.55)`);
    gr.addColorStop(1, `rgba(${c},0)`);
    x.fillStyle = gr;
    x.fillRect(0, 0, 64, 64);
    glowSprites.set(c, g);
    return g;
  }
  function paintLights(s, dark) {
    const k = lightCanvas.width / W;
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.globalCompositeOperation = 'source-over';
    lctx.globalAlpha = 1;
    lctx.fillStyle = '#000';
    lctx.fillRect(0, 0, lightCanvas.width, lightCanvas.height);
    if (dark <= 0 || !snap.hasFire) return;
    lctx.globalCompositeOperation = 'lighter';
    const glow = (x, y, r, c, a) => {
      if (x < -r || y < -r || x > W + r || y > H + r) return;
      lctx.globalAlpha = Math.min(1, a);
      lctx.drawImage(glowSprite(c), (x - r) * k, (y - r) * k, r * 2 * k, r * 2 * k);
    };
    const now = performance.now();
    for (const st of snap.settlements) {
      if (!st.pop || !st.fire) continue;
      // the fire flickers a little
      const f = 0.92 + 0.08 * Math.sin(now / 130 + st.id) * Math.sin(now / 77 + st.id * 3);
      glow(sx(st.x), sy(st.y), s * 6.5 * f, '255,146,60', 0.75);
    }
    for (const b of snap.buildings) {
      if (!b.built) continue;
      // the lamps and hearths inside flicker, each house in its own time, and a small warm light spills from the door
      const ph = b.x * 7.3 + b.y * 3.1, f = 0.9 + 0.1 * Math.sin(now / 210 + ph) * Math.sin(now / 133 + ph * 1.7);
      const px = sx(b.x + 0.5), py = sy(b.y + 0.5) + s * 0.4;
      glow(px, py, s * 2.1, '255,180,96', (b.kind === 'hut' ? 0.3 : 0.42) * f);
      glow(px, py + s * 0.1, s * 0.75, '255,196,120', 0.38 * f * f);
    }
    for (const [, x, y] of snap.meets || []) glow(sx(x), sy(y), s * 6.5, '255,146,60', 0.75);
    for (const st of snap.settlements) {
      if (!frameClose || !wallsInView(st, s)) continue;
      for (const L of wallRings(st)) for (const g of L.gates) if (g.main && !L.old) for (const [x, y] of gateTorches(g)) glow(sx(st.x + x), sy(st.y + y), s * 2 * (0.93 + 0.07 * Math.sin(now / 90 + x * 9)), '255,150,64', 0.5);
    }
    // a lamp at the end of a bigger landing's pier
    if (s >= 10) for (const L of landingsInView(s)) for (const [x, y] of L.lamps) glow(sx(x), sy(y), s * 2.4, '255,190,104', 0.5);
    for (const b of snap.buildings) if (b.fire) glow(sx(b.x + 0.5), sy(b.y + 0.5), s * 4, '255,120,40', 1);
    for (const c of siegeCamps.values()) for (const f of c.fires) glow(sx(f.x), sy(f.y), s * 3.6 * (0.92 + 0.08 * Math.sin(now / 120 + f.v * 5) * Math.sin(now / 71 + f.v)), '255,146,60', 0.7);
    lctx.globalAlpha = 1;
  }
  // what gives off smoke and sparks on screen, for the GPU: [x, y (tiles), kind, puffs a second] four floats each
  // (kind 0 the town fire, 1 a home's chimney, 2 a forge or kiln, 3 a building on fire)
  const fxBuf = new Float32Array(4 * 700);
  function glFx(s) {
    if (!frameClose || s < 10) return 0;
    const tod = snap.tod ?? 0.5, winter = snap.season === undefined ? 0 : seasonAmounts().snow;
    const eve = tod > 0.6 ? Math.min(1, (tod - 0.6) / 0.1) : tod < 0.08 ? 1 : tod < 0.2 ? 0.6 : 0; // supper fires, and the morning's
    const cold = 1 + winter * 1.2 + eve * 0.8 + winter * eve * 0.8;
    let n = 0;
    const add = (x, y, kind, rate) => {
      if (n >= 700) return;
      const px = sx(x), py = sy(y);
      if (px < -s * 4 || px > W + s * 2 || py < -s * 2 || py > H + s * 4) return;
      fxBuf[n * 4] = x;
      fxBuf[n * 4 + 1] = y;
      fxBuf[n * 4 + 2] = kind;
      fxBuf[n * 4 + 3] = rate;
      n++;
    };
    for (const st of snap.settlements) if (st.pop && st.fire) add(st.x, st.y - 0.1, 0, 2.4 * (1 + winter * 0.5));
    for (const c of siegeCamps.values()) for (const f of c.fires) add(f.x, f.y - 0.1, 0, 0.9);
    for (const b of snap.buildings) {
      if (b.fire) {
        add(b.x + 0.5, b.y + 0.2, 3, 4.5);
        continue;
      }
      if (!b.built) continue;
      const home = b.kind === 'hut' || b.kind === 'hall', work = b.kind === 'forge' || b.kind === 'kiln';
      if (!home && !work) continue;
      if (home && h(b.id, 47) < 0.3) continue; // not every home has its fire lit
      const f = fit.at.get(b.id), x = (f ? f.x : b.x + 0.5) + (h(b.id, 49) - 0.5) * 0.4, y = (f ? f.y : b.y + 0.5) - 0.25;
      if (work) add(x, y, 2, 0.9);
      else add(x, y, 1, (b.kind === 'hall' ? 0.8 : 0.5) * cold * (0.6 + h(b.id, 48) * 0.8));
    }
    return n;
  }
  let tameAt = -1e9;
  function presentGL(now) {
    if (!glOn) return;
    if (now - tameAt > 3000) {
      // houses level the ground they stand on: no rock or boulders among them
      tameAt = now;
      for (const i of Hills.setTame(world.W, world.H, snap.buildings) || []) if (world.hills && world.hills[i] >= 52) dirtyDetail(i % world.W, (i / world.W) | 0);
    }
    if (glWaterDirty && now - glWaterAt > 3000) glWater(false);
    else if (glMatDirty && now - glMatAt > 3000) glGround();
    const dark = frameClose ? darkAt(snap.tod) : 0;
    glNight = dark;
    if (dark > 0) paintLights(frameS, dark);
    const t0 = performance.now();
    const on = MapGL.present({
      groundCanvas: canvas, groundSame, objCanvas, gpuGround: gpuGround ? { terrain, tpx: TPX, terrVer, dirty: terrDirty.splice(0), detail: glDetail, over: glSeason ? over : null, overVer, season: glSeason } : null, pics: stillMode ? glPics : null, under: stillMode ? { canvas: underCanvas, fresh: stillMode === 1 } : null, lightCanvas, dpr, W, H, trees: gpuTrees(cam.s), treeCell: TCELL, treeR: TR0,
      sun: sunShadow(snap.tod), light: sunLight(snap.tod), maskCanvas, shadowA: (1 - darkAt(snap.tod)) * (1 - 0.65 * gloom()), wind: sky.wind, camX: cam.x, camY: cam.y, s: cam.s, time: now / 1000,
      worldW: world.W, worldH: world.H, dark, warm: (frameClose ? warmAt(snap.tod) : 0) * (1 - 0.6 * gloom()),
      cloud: 0.9 * (1 - 0.7 * gloom()), water: 1, vignette: frameClose ? 0.26 : 0.16,
      ambient: snap.hasFire ? 1 : 0.8, glint: (snap.season === 3 ? 0.4 : 1) * (1 - 0.7 * gloom()), winter: snap.season === undefined ? 0 : seasonAmounts().snow, year: snap.season === undefined ? 0.4 : (snap.season + (snap.seasonP || 0)) / 4,
      close: frameClose, fx: fxBuf, fxN: glFx(cam.s), rain: sky.rain, snow: sky.snow, fog: sky.fog, storm: sky.storm, season: snap.season, bloom: snap.season === undefined ? 0 : seasonAmounts().bloom,
    });
    // if handing the picture to the graphics card is slow on this machine, go back to the plain picture
    glCost.push(performance.now() - t0);
    if (glCost.length >= 90) {
      const med = glCost.sort((a, b) => a - b)[45];
      glCost = [];
      if (med > 14 && !window.__keepGL) {
        console.warn('map GPU layer off: too slow here', med.toFixed(1), 'ms');
        glOn = false;
        canvas.parentNode.classList.remove('gl-on');
        setWaterHoles(false);
        return;
      }
    }
    if (!on) {
      // the GPU layer stopped: back to the plain picture
      glOn = false;
      canvas.parentNode.classList.remove('gl-on');
      setWaterHoles(false);
    }
  }

  function drawNight(tod, s) {
    // darkness from dusk to dawn, with light around the fire and huts
    let dark = 0;
    if (tod > 0.7) dark = Math.min(1, (tod - 0.7) / 0.08);
    if (tod < 0.06) dark = 1 - tod / 0.06;
    if (tod > 0.97) dark = 1 - (tod - 0.97) / 0.03;
    if (dark <= 0) return;
    ctx.save();
    ctx.fillStyle = `rgba(10,14,40,${(snap.hasFire ? 0.55 : 0.7) * dark})`;
    ctx.fillRect(0, 0, W, H);
    if (!snap.hasFire) {
      ctx.restore();
      return; // nothing to light the night yet
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const st of snap.settlements) {
      if (!st.pop || !st.fire) continue;
      const fx = sx(st.x), fy = sy(st.y);
      if (fx < -s * 8 || fy < -s * 8 || fx > W + s * 8 || fy > H + s * 8) continue;
      const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, s * 7);
      g.addColorStop(0, `rgba(255,150,60,${0.35 * dark})`);
      g.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(fx - s * 7, fy - s * 7, s * 14, s * 14);
    }
    for (const b of snap.buildings) {
      if (!b.built) continue;
      const bx = sx(b.x + 0.5), by = sy(b.y + 0.5);
      if (bx < -s * 3 || by < -s * 3 || bx > W + s * 3 || by > H + s * 3) continue;
      const gg = ctx.createRadialGradient(bx, by, 0, bx, by, s * 2);
      gg.addColorStop(0, `rgba(255,190,100,${0.18 * dark})`);
      gg.addColorStop(1, 'rgba(255,190,100,0)');
      ctx.fillStyle = gg;
      ctx.fillRect(bx - s * 2, by - s * 2, s * 4, s * 4);
    }
    ctx.restore();
  }

  // ---------- fog of war: the land any people has seen stays known ----------
  let seenGrid = null, seenKey = 0;
  function setSeen(v) {
    seenGrid = v;
    seenKey++;
  }
  // does the spirit's own people know this spot? What lies out in the unknown gets no name, road or banner
  const onMap = (x, y) => !seenGrid || !!seenGrid.cells[Math.floor(y / seenGrid.bs) * seenGrid.gw + Math.floor(x / seenGrid.bs)];
  function buildFog() {
    if (seenGrid) {
      if (fogKey === 'seen' + seenKey) return;
      fogKey = 'seen' + seenKey;
      // one pixel per block, drawn scaled up and smoothed so the edge of the known world is soft
      const { bs, gw, gh, cells } = seenGrid;
      const low = document.createElement('canvas');
      low.width = gw;
      low.height = gh;
      const f = low.getContext('2d');
      const img = f.createImageData(gw, gh);
      for (let i = 0; i < gw * gh; i++) {
        img.data[i * 4] = 12;
        img.data[i * 4 + 1] = 14;
        img.data[i * 4 + 2] = 20;
        img.data[i * 4 + 3] = cells[i] ? 0 : 255;
      }
      f.putImageData(img, 0, 0);
      fog = document.createElement('canvas');
      fog.width = world.W;
      fog.height = world.H;
      const g = fog.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.filter = 'blur(3px)';
      g.drawImage(low, 0, 0, gw * bs, gh * bs);
      fog = cloudify(fog);
      return;
    }
    const key = snap.settlements.length + ':' + world.W + ':' + snap.settlements.map((t) => `${t.x},${t.y}`).join(';');
    if (key === fogKey) return;
    fogKey = key;
    fog = document.createElement('canvas');
    fog.width = world.W;
    fog.height = world.H;
    const f = fog.getContext('2d');
    f.fillStyle = 'rgba(12,14,20,1)';
    f.fillRect(0, 0, world.W, world.H);
    f.globalCompositeOperation = 'destination-out';
    const spots = [];
    for (const st of snap.settlements) {
      spots.push(st);
      if (st.trail) spots.push(...st.trail); // land a wandering band has passed through stays known
    }
    for (const st of spots) {
      const g = f.createRadialGradient(st.x, st.y, 18, st.x, st.y, 34);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      f.fillStyle = g;
      f.fillRect(st.x - 34, st.y - 34, 68, 68);
    }
    fog = cloudify(fog);
  }
  // Unknown land under cloud: the soft mask of what is known, given a billowing edge and a cloud deck over it,
  // two pixels a tile. The deck (heaps of cloud lit from the top left, grey-blue hollows between) is worked
  // out once per world; each change in what is known only redraws the mask over it.
  let cloudDeck = null;
  function cloudField(cw, chh, K) {
    if (cloudDeck && cloudDeck.cw === cw && cloudDeck.chh === chh) return cloudDeck;
    const n = new Float32Array(cw * chh);
    // turned octaves and a slow warp, so the heaps don't line up with the map's grid
    const ROT = [0, 0.7, 1.9, 2.6, 4.1].map((r) => [Math.cos(r), Math.sin(r)]);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        const fx = (x + 0.5) / K, fy = (y + 0.5) / K;
        const px = fx + (vnoise(fx * 0.05, fy * 0.05, 140) - 0.5) * 8, py = fy + (vnoise(fx * 0.05, fy * 0.05, 141) - 0.5) * 8;
        let v = 0, amp = 0.5, f = 0.045, tot = 0;
        for (let o = 0; o < 5; o++) {
          const [c, sn] = ROT[o];
          v += vnoise((px * c - py * sn) * f + o * 17.3, (px * sn + py * c) * f, 131 + o) * amp;
          tot += amp;
          amp *= 0.5;
          f *= 2.03;
        }
        n[y * cw + x] = v / tot;
      }
    const col = new Uint8ClampedArray(cw * chh * 3);
    const sm = (e0, e1, v) => { const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        const k = y * cw + x, v = n[k];
        // the light falls from the top left: a heap is bright on that side and shaded on the far side
        const up = n[Math.max(0, y - 2) * cw + Math.max(0, x - 2)];
        const lit = Math.max(-1, Math.min(1, (v - up) * 9));
        const top = sm(0.36, 0.72, v);
        const r = mix(78, 226, top) + lit * 26, g = mix(90, 232, top) + lit * 24, bl = mix(112, 242, top) + lit * 18;
        col[k * 3] = r;
        col[k * 3 + 1] = g;
        col[k * 3 + 2] = bl;
      }
    return (cloudDeck = { cw, chh, n, col });
  }
  function cloudify(mask) {
    const mw = mask.width, mh = mask.height, a = mask.getContext('2d').getImageData(0, 0, mw, mh).data;
    const K = 2, cw = mw * K, chh = mh * K;
    const deck = cloudField(cw, chh, K);
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = chh;
    const g = c.getContext('2d'), img = g.createImageData(cw, chh), d = img.data;
    const at = (xx, yy) => a[(yy * mw + xx) * 4 + 3] / 255;
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        const fx = (x + 0.5) / K, fy = (y + 0.5) / K;
        // the known-world mask, read smoothly between its pixels
        const gx = Math.max(0, Math.min(mw - 1.001, fx - 0.5)), gy = Math.max(0, Math.min(mh - 1.001, fy - 0.5)), x0 = gx | 0, y0 = gy | 0, tx = gx - x0, ty = gy - y0;
        const m = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
        if (m < 0.02) continue;
        const q = y * cw + x, v = deck.n[q];
        // the edge follows the heaps: thick cloud reaches out over the known land, the hollows thin first
        const al = Math.max(0, Math.min(1, (m - 0.3 + (v - 0.5) * 1.1) / 0.3));
        if (al <= 0) continue;
        const k = q * 4;
        d[k] = deck.col[q * 3];
        d[k + 1] = deck.col[q * 3 + 1];
        d[k + 2] = deck.col[q * 3 + 2];
        d[k + 3] = al * 255;
      }
    g.putImageData(img, 0, 0);
    return c;
  }

  const clanColor = (id) => (snap.clans[id - 1] || {}).color || '#f0a63a';
  const radiusOf = (st) => 4 + Math.sqrt(Math.max(st.pop, 1)) * 1.6;
  const TIER_ICON = { camp: 1, village: 2, town: 3, city: 4, ruins: 0 };

  // fords: pale shallows with stepping stones; bridges over the water: logs or planks on piles, or a
  // stone deck on arches, with a rail each side
  function drawBridges(s) {
    if (world && world.fords && s >= 6 && !glOn) { // (the GPU's rivers have their own: WaterGL and WaterArt)
      for (const i of world.fords) {
        const fx = i % world.W, fy = (i / world.W) | 0, cx = sx(fx + 0.5), cy = sy(fy + 0.5);
        if (cx < -s || cy < -s || cx > W + s || cy > H + s) continue;
        // the shallows show paler over the gravel, with a few stones breaking the surface
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.6);
        g.addColorStop(0, 'rgba(170,200,185,0.35)');
        g.addColorStop(1, 'rgba(170,200,185,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - s * 0.6, cy - s * 0.6, s * 1.2, s * 1.2);
        for (let k = 0; k < 3; k++) {
          const a = h(i * 4 + k, 61), b = h(i * 4 + k, 62), px = cx + (a - 0.5) * s * 0.6, py = cy + (b - 0.5) * s * 0.6;
          ctx.fillStyle = 'rgba(225,235,235,0.35)';
          ctx.beginPath();
          ctx.ellipse(px, py + s * 0.03, s * 0.1, s * 0.05, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#8d877a';
          ctx.beginPath();
          ctx.ellipse(px, py, s * 0.07, s * 0.05, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    for (const [bx, by, kind, dir] of snap.bridges || []) {
      const cx = sx(bx + 0.5), cy = sy(by + 0.5), stone = kind === 1;
      if (cx < -s * 2 || cy < -s * 2 || cx > W + s * 2 || cy > H + s * 2) continue;
      ctx.save();
      ctx.translate(cx, cy);
      if (dir) ctx.rotate(Math.PI / 2);
      if (kind >= 2) {
        // a ferry: its banks and rope, drawn once from the tile the boat belongs to (the boat itself: drawFerries)
        ctx.restore();
        if (kind === 3) drawFerryBanks([bx, by, kind, dir], s);
        continue;
      }
      const L = s * 0.53, w = s * (stone ? 0.3 : 0.26);
      // shadow on the water, and the arch or the piles under it
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(-L, -w + s * 0.12, L * 2, w * 2);
      if (stone) {
        ctx.fillStyle = 'rgba(20,30,40,0.35)';
        ctx.beginPath();
        ctx.ellipse(0, w + s * 0.05, L * 0.6, s * 0.12, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#3e2c1a';
        for (const px of [-L * 0.6, L * 0.6]) for (const py of [-w, w]) ctx.fillRect(px - s * 0.05, py - s * 0.02, s * 0.1, s * 0.16);
      }
      // the deck
      ctx.fillStyle = stone ? '#aaa496' : '#8c6b45';
      ctx.fillRect(-L, -w, L * 2, w * 2);
      ctx.strokeStyle = stone ? 'rgba(90,84,72,0.6)' : 'rgba(60,40,22,0.55)';
      ctx.lineWidth = Math.max(1, s * 0.03);
      ctx.beginPath();
      const n = stone ? 3 : 6;
      for (let k = 1; k < n; k++) {
        const x = -L + (2 * L * k) / n;
        ctx.moveTo(x, -w);
        ctx.lineTo(x, w);
      }
      ctx.stroke();
      // the rails or parapets
      ctx.fillStyle = stone ? '#7b7569' : '#5a4128';
      const rw = Math.max(1, s * (stone ? 0.07 : 0.045));
      ctx.fillRect(-L, -w - rw, L * 2, rw);
      ctx.fillRect(-L, w, L * 2, rw);
      ctx.restore();
    }
  }

  // ---------- road surfaces ----------
  // Small seamless pictures of trodden earth and of cobbles, laid over the roads, streets and squares as a
  // pattern fixed to the ground (it doesn't swim as the camera moves). ROAD_TEX tiles a repeat.
  const ROAD_TEX = { dirt: 4, setts: 3 }, roadTexC = {};
  function roadTexture(kind) {
    if (roadTexC[kind]) return roadTexC[kind];
    const N = 128, c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d'), img = g.createImageData(N, N), d = img.data;
    // seamless value noise: lattice wrapped at the period
    const wn = (x, y, per, k) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const L = (a, b) => lattice(((a % per) + per) % per, ((b % per) + per) % per, k);
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const a = L(x0, y0), b = L(x0 + 1, y0), cc = L(x0, y0 + 1), dd = L(x0 + 1, y0 + 1);
      return a + (b - a) * ux + (cc - a) * uy + (a - b - cc + dd) * ux * uy;
    };
    const dirt = kind === 'dirt';
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const n = wn((x / N) * 8, (y / N) * 8, 8, 11) * 0.55 + wn((x / N) * 24, (y / N) * 24, 24, 12) * 0.3 + h(y * N + x, 13) * 0.15;
        const o = (y * N + x) * 4, v = 0.84 + n * 0.3;
        if (dirt) {
          d[o] = 162 * v;
          d[o + 1] = 132 * v;
          d[o + 2] = 92 * v;
        } else {
          // the sand and grit between the setts
          d[o] = 92 * v;
          d[o + 1] = 84 * v;
          d[o + 2] = 72 * v;
        }
        d[o + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    const wrap = (fn, x, y, r) => {
      for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) if (x + ox > -r && x + ox < N + r && y + oy > -r && y + oy < N + r) fn(x + ox, y + oy);
    };
    if (dirt) {
      // pebbles, lit from the top left, and darker hollows where water stood
      for (let k = 0; k < 14; k++) {
        const x = h(k, 21) * N, y = h(k, 22) * N, r = 6 + h(k, 23) * 10;
        wrap((X, Y) => {
          g.fillStyle = 'rgba(90,66,40,0.10)';
          g.beginPath();
          g.ellipse(X, Y, r, r * 0.6, h(k, 24) * 3, 0, Math.PI * 2);
          g.fill();
        }, x, y, r);
      }
      for (let k = 0; k < 70; k++) {
        const x = h(k, 31) * N, y = h(k, 32) * N, r = 0.6 + h(k, 33) * 1.2, t = 120 + h(k, 34) * 45;
        wrap((X, Y) => {
          g.fillStyle = 'rgba(50,36,22,0.45)';
          g.beginPath();
          g.ellipse(X + r * 0.35, Y + r * 0.4, r, r * 0.75, 0, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = `rgb(${t},${t - 8},${t - 22})`;
          g.beginPath();
          g.ellipse(X, Y, r, r * 0.75, 0, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = 'rgba(255,248,230,0.22)';
          g.beginPath();
          g.ellipse(X - r * 0.3, Y - r * 0.3, r * 0.4, r * 0.3, 0, 0, Math.PI * 2);
          g.fill();
        }, x, y, r + 1);
      }
    } else {
      // setts in rows, each row half a stone along from the last, every stone its own shade, rounded and lit
      const rows = 8, cols = 6, rh = N / rows, cw = N / cols;
      for (let ry = 0; ry < rows; ry++)
        for (let cx = 0; cx < cols; cx++) {
          const k = ry * cols + cx, x = (cx + (ry & 1) * 0.5) * cw + (h(k, 41) - 0.5) * 2, y = ry * rh + (h(k, 42) - 0.5) * 1.5;
          const w = cw - 2.2 - h(k, 43) * 1.5, hh = rh - 2.2 - h(k, 44) * 1.2, t = 128 + h(k, 45) * 44, warm = h(k, 46) * 14;
          wrap((X, Y) => {
            const rr = Math.min(w, hh) * 0.35;
            const rr2 = (dx, dy, ww, h2) => {
              g.beginPath();
              g.roundRect(X + dx, Y + dy, ww, h2, rr);
              g.fill();
            };
            g.fillStyle = 'rgba(30,26,22,0.5)';
            rr2(1.2, 1.4, w, hh);
            g.fillStyle = `rgb(${t + warm},${t + warm * 0.5},${t - 6})`;
            rr2(0, 0, w, hh);
            g.fillStyle = 'rgba(255,250,235,0.16)';
            rr2(0.6, 0.6, w * 0.7, hh * 0.45);
            g.fillStyle = 'rgba(0,0,0,0.08)';
            rr2(w * 0.35, hh * 0.55, w * 0.62, hh * 0.42);
          }, x, y, Math.max(cw, rh) + 2);
        }
    }
    // its colour on the whole, for ends that fade into the grass
    const px = g.getImageData(0, 0, N, N).data, sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += px[i + k];
    const pat = { c, pat: null, of: null, mean: sum.map((v) => v / (px.length / 4)) };
    roadTexC[kind] = pat;
    return pat;
  }
  // the pattern for this canvas, fixed to the world at the current camera (screen space, s px a tile)
  function roadPattern(kind, s, world1) {
    const t = roadTexture(kind);
    if (!t.pat || t.of !== ctx) {
      t.pat = ctx.createPattern(t.c, 'repeat');
      t.of = ctx;
    }
    const k = ROAD_TEX[kind] / 128;
    t.pat.setTransform(world1 ? new DOMMatrix([k, 0, 0, k, 0, 0]) : new DOMMatrix([k * s, 0, 0, k * s, sx(0), sy(0)]));
    return t.pat;
  }
  // ---------- streets, squares and roads up close ----------
  // Their shapes come from ways.js. They are laid down layer by layer, all of them together (every shoulder,
  // then every edge, then every surface), so where one opens into another there is no edge between them.
  let builtWays = { ways: [], rounds: [] }, waysKey = '', waysVer = 0;
  let waysSnap = null;
  function ensureWays() {
    if (waysSnap === snap) return builtWays;
    waysSnap = snap;
    let k = '';
    for (const st of snap.settlements) {
      const r = st.road;
      if (st.plan && st.pop) {
        // the tiles built so far and how: laid ones only ever go up a level
        let sum = 0;
        for (const v of st.built || []) sum += v % 4;
        k += `${st.id}:${st.plan.key}|${(st.built || []).length}|${sum}|${st.wall ? st.wall.r.toFixed(1) : ''}`;
      } else k += st.pop ? Math.min(50, st.pop) >> 2 : '-';
      if (r && r.pts && r.f > 0) k += `/${r.pts.length}:${r.pts[1]}:${r.len}:${r.f.toFixed(2)}:${r.p.toFixed(2)}`;
      k += ';';
    }
    if (k === waysKey) return builtWays;
    waysKey = k;
    waysVer++;
    builtWays = Ways.build(snap.settlements, wetAt, world.W);
    return builtWays;
  }
  // Each layer: how wide it is for its way, what more a square gets round it (tiles), and whether it keeps
  // clear of the mouths and frayed ends (the wheel ruts).
  const WAY_LAYERS = {
    shoulder: [1.2, 0.3], edge: [1.05, 0.1], top: [0.95, 0], rut: [0.7, null, true], crown: [0.52, null, true], grass: [0.17, null, true],
    bank: [1.2, 0.3], packed: [0.92, 0.05],
  };
  const wayPathC = new Map();
  // One path for a layer of everything in view that is built to level lv (0: either) and passes `want`
  function wayPath(name, lv, s, group) {
    const pad = 3, x0 = cam.x - W / 2 / s - pad, x1 = cam.x + W / 2 / s + pad, y0 = cam.y - H / 2 / s - pad, y1 = cam.y + H / 2 / s + pad;
    // (taken by 12-tile steps of the view, so a pan doesn't build it afresh every frame)
    const q = 12, X0 = Math.floor(x0 / q) * q, X1 = Math.ceil(x1 / q) * q, Y0 = Math.floor(y0 / q) * q, Y1 = Math.ceil(y1 / q) * q;
    const key = `${name}|${lv}|${group}`, at = `${waysVer}|${X0},${X1},${Y0},${Y1}`, hit = wayPathC.get(key);
    if (hit && hit.at === at) return hit.path;
    const path = new Path2D(), [k, more, trim] = WAY_LAYERS[name];
    let any = false;
    for (const w of builtWays.ways) {
      if ((lv && w.lv !== lv) || w.x1 < X0 || w.x0 > X1 || w.y1 < Y0 || w.y0 > Y1) continue;
      if ((group === 'road' && !w.road) || (group === 'town' && w.road) || (name === 'grass' && !w.grassy)) continue;
      Ways.ribbon(path, w, k, trim);
      any = true;
    }
    if (more !== null)
      for (const r of builtWays.rounds) {
        if ((lv && r.lv !== lv) || r.x + 4 < X0 || r.x - 4 > X1 || r.y + 4 < Y0 || r.y - 4 > Y1) continue;
        if ((group === 'road' && r.square) || (group === 'town' && !r.square)) continue;
        if (r.square && lv === 2) Ways.disc(path, r.x, r.y, r.r + more);
        else Ways.patch(path, r.x, r.y, r.r + more * (r.square ? 1 : 0.6), r.seed || Math.round(r.x * 97 + r.y), r.square ? 0.025 : 0.17);
        any = true;
      }
    const out = any ? path : null;
    wayPathC.set(key, { at, path: out });
    return out;
  }
  // group: 'road' (between places), 'town' (streets and squares) or '' for both together
  function drawWays(s, alpha, group) {
    if (alpha <= 0) return;
    ensureWays();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(sx(0), sy(0));
    ctx.scale(s, s);
    const fine = s >= 10, lay = (name, lv, style) => {
      const p = wayPath(name, lv, s, group);
      if (!p) return;
      ctx.fillStyle = style;
      ctx.fill(p);
    };
    drawTails(s, group);
    // earth: a soft worn shoulder, a ragged edge, the trodden surface, two wheel ruts and a paler crown
    // between them (a grass strip down country roads)
    lay('shoulder', 1, 'rgba(96,74,46,0.32)');
    lay('edge', 1, 'rgba(128,100,64,0.5)');
    lay('top', 1, fine ? roadPattern('dirt', s, true) : 'rgb(166,136,96)');
    if (fine) {
      lay('rut', 1, 'rgba(74,54,32,0.3)');
      lay('crown', 1, 'rgba(255,236,200,0.2)');
      lay('grass', 1, 'rgba(104,128,64,0.35)');
    }
    // paving: kerb stones each side and the setts
    lay('shoulder', 2, 'rgba(70,62,52,0.4)');
    lay('edge', 2, '#6a6356');
    lay('top', 2, fine ? roadPattern('setts', s, true) : '#aaa290');
    if (snowNow > 0.02) {
      // snow: banked up white along the sides, packed and greyer where feet and carts go, and two ruts
      // churned to brown slush
      const a = Math.min(1, snowNow * 1.15);
      lay('bank', 0, `rgba(246,248,252,${0.85 * a})`);
      lay('packed', 0, `rgba(212,214,216,${0.72 * a})`);
      if (fine) {
        lay('rut', 0, `rgba(128,108,84,${0.5 * a})`);
        lay('crown', 0, `rgba(214,214,212,${0.66 * a})`);
      }
    }
    ctx.restore();
  }
  // where a street or a road has been built no further, its last stretch fades into the grass
  let tailC = { ver: -1, list: [] };
  function drawTails(s, group) {
    if (tailC.ver !== waysVer) {
      tailC = { ver: waysVer, list: [] };
      for (const w of builtWays.ways)
        for (const t of Ways.tails(w)) {
          const paths = [1.2, 1.05, 0.95, 0.7, 0.52].map((k) => {
            const p = new Path2D();
            Ways.ribbon(p, t, k);
            return p;
          });
          tailC.list.push({ t, paths });
        }
    }
    const x0 = cam.x - W / 2 / s - 3, x1 = cam.x + W / 2 / s + 3, y0 = cam.y - H / 2 / s - 3, y1 = cam.y + H / 2 / s + 3, a = Math.min(1, snowNow * 1.15);
    const blend = (rgb, to, k) => rgb.map((v, i) => Math.round(mix(v, to[i], k))).join(',');
    for (const { t, paths } of tailC.list) {
      const [ax, ay] = t.from, [bx, by] = t.to;
      if (ax < x0 || ax > x1 || ay < y0 || ay > y1 || (group === 'road' && !t.road) || (group === 'town' && t.road)) continue;
      const looks = [[[96, 74, 46], 0.32, [246, 248, 252]], [[128, 100, 64], 0.5, [230, 232, 236]], [roadTexture('dirt').mean, 1, [204, 206, 208]]];
      if (s >= 10) looks.push([[74, 54, 32], 0.3, [128, 108, 84]], [[255, 236, 200], 0.2, [214, 214, 212]]);
      looks.forEach(([rgb, al, snow], i) => {
        const g = ctx.createLinearGradient(ax, ay, bx, by), c = blend(rgb, snow, i > 2 ? a : 0.96 * a), o = i > 2 ? mix(al, i === 3 ? 0.5 : 0.66, a) : Math.max(al, 0.8 * a);
        for (const [u, k] of [[0, 1], [0.25, 0.86], [0.5, 0.55], [0.75, 0.22], [1, 0]]) g.addColorStop(u, `rgba(${c},${o * k})`);
        ctx.fillStyle = g;
        ctx.fill(paths[i]);
      });
    }
  }
  // a road nobody keeps up any more, fading into the grass: in pieces where houses were built on it
  const oldWayC = new Map();
  function drawOldRoad(st, fade, runs, s) {
    const r = st.oldRoad;
    let hit = oldWayC.get(st.id);
    if (!hit || hit.pts !== r.pts.length || hit.len !== r.len || hit.runs !== runs || hit.f !== r.f) {
      hit = { pts: r.pts.length, len: r.len, runs, f: r.f, edge: new Path2D(), top: new Path2D(), rut: new Path2D() };
      const line = Ways.resample(r.pts), L = Ways.lineEnd(line);
      for (const [a, b] of runs || [[0, 1]]) {
        const from = a * L, to = Math.min(b, Math.max(r.f, r.p || 0)) * L, part = line.filter((p) => p[2] >= from && p[2] <= to);
        if (part.length < 5) continue;
        const w = { line: part.map((p) => [p[0], p[1], p[2] - part[0][2]]), hw: Ways.ROAD_HW, a: { k: 'fray' }, b: { k: 'fray' }, seed: st.id * 7919, rough: 0.2 };
        Ways.ribbon(hit.edge, w, 1.2);
        Ways.ribbon(hit.top, w, 0.9);
        Ways.ribbon(hit.rut, w, 0.3, true);
      }
      oldWayC.set(st.id, hit);
    }
    ctx.save();
    ctx.translate(sx(0), sy(0));
    ctx.scale(s, s);
    ctx.globalAlpha = fade * (1 - 0.7 * snowNow);
    ctx.fillStyle = 'rgba(96,74,46,0.32)';
    ctx.fill(hit.edge);
    ctx.fillStyle = s >= 10 ? roadPattern('dirt', s, true) : 'rgb(166,136,96)';
    ctx.fill(hit.top);
    ctx.fillStyle = 'rgba(104,128,64,0.4)';
    ctx.fill(hit.rut);
    ctx.restore();
  }

  function drawRoads(s, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const roads = [];
    for (const st of snap.settlements) {
      if (st.oldRoad) roads.push([st.oldRoad, st.oldRoad.a * 0.8, fit.snap === snap && fit.oldRuns ? fit.oldRuns.get(st.id) : null, st]); // no longer kept up: fading into the grass
      if (st.road) roads.push([st.road, 1, null]);
    }
    for (const [r, fade, runs, old] of roads) {
      if (!r || !r.pts) continue; // only water between them: no road
      if (s >= 6) {
        // up close the roads in use are drawn with the streets (see drawWays)
        if (old) drawOldRoad(old, alpha * fade, runs, s);
        continue;
      }
      ctx.globalAlpha = alpha * fade;
      // the route goes round the water; built from this settlement toward its parent:
      // paved, then dirt, then only a footpath
      const along = (a, b) => {
        // the part of the route between a and b (shares of its length)
        ctx.beginPath();
        let d = 0, on = false;
        const A = a * r.len, B = b * r.len;
        for (let i = 0; i + 1 < r.pts.length; i++) {
          const [x1, y1] = r.pts[i], [x2, y2] = r.pts[i + 1], l = Math.hypot(x2 - x1, y2 - y1);
          if (d + l >= A && d <= B && l > 0) {
            const t0 = Math.max(0, (A - d) / l), t1 = Math.min(1, (B - d) / l);
            if (!on) {
              ctx.moveTo(sx(x1 + (x2 - x1) * t0), sy(y1 + (y2 - y1) * t0));
              on = true;
            }
            ctx.lineTo(sx(x1 + (x2 - x1) * t1), sy(y1 + (y2 - y1) * t1));
          }
          d += l;
        }
      };
      const seg = (a, b, w, col, dash) => {
        if (b <= a) return;
        ctx.setLineDash(dash || []);
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        along(a, b);
        ctx.stroke();
      };
      // the stretch not yet built is only drawn where feet have worn it (see drawLanes)
      for (const [a, b] of runs || [[0, 1]]) {
        seg(Math.max(a, r.p), Math.min(b, r.f), Math.max(1.6, s * 0.5), 'rgba(110,86,56,0.75)');
        seg(Math.max(a, r.p), Math.min(b, r.f), Math.max(1, s * 0.32), 'rgba(176,140,96,0.85)');
        seg(a, Math.min(b, r.p), Math.max(2.4, s * 0.5), '#6a6458');
        seg(a, Math.min(b, r.p), Math.max(1.4, s * 0.34), '#bdb6a4');
      }
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // Split a plan's streets into runs by how far each stretch is built (0 surveyed, 1 dirt, 2 paved).
  const runCache = new Map();
  function streetRuns(st, pl) {
    const built = st.built || [];
    let paved = 0;
    for (const v of built) if (v % 4 === 2) paved++;
    const sig = `${pl.key}|${built.length}|${paved}`;
    const hit = runCache.get(st.id);
    if (hit && hit.sig === sig) return hit.runs;
    const lv = new Map();
    for (const v of built) lv.set(Math.floor(v / 4), v % 4);
    const level = (x, y) => lv.get(Math.floor(y) * world.W + Math.floor(x)) || 0;
    const runs = [];
    pl.lines.forEach((l, k) => {
      let cur = null;
      const add = (x, y) => {
        const L = level(x, y);
        if (!cur || cur.lv !== L) {
          const last = cur && cur.pts[cur.pts.length - 1];
          cur = { lv: L, wide: k < (pl.wide || 0), pts: last ? [last] : [] };
          runs.push(cur);
        }
        cur.pts.push([x, y]);
      };
      for (let i = 0; i + 1 < l.length; i++) {
        const [x1, y1] = l[i], [x2, y2] = l[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 0.5));
        for (let j = 0; j < n; j++) add(x1 + ((x2 - x1) * j) / n, y1 + ((y2 - y1) * j) / n);
      }
      add(...l[l.length - 1]);
    });
    runs.square = level(st.x, st.y);
    const out = runs.filter((r) => r.pts.length >= 2);
    out.square = runs.square;
    runCache.set(st.id, { sig, runs: out });
    return out;
  }

  // ---------- town walls (town-walls.js lays them out and paints the pieces) ----------
  // a town's rings: the wall standing or going up, and an outgrown older one inside it until it comes down
  const wallLayouts = new Map();
  function wallRings(st) {
    const w = st.wall, pl = st.plan;
    if (!w || !pl || !world) return [];
    // the roads that end in this town pass the wall too: its own, and those of the places that came from it
    const roads = [];
    for (const o of snap.settlements) {
      const r = o.road;
      if (!r || !r.pts || r.pts.length < 2 || !r.f) continue;
      const a = r.pts[0], z = r.pts[r.pts.length - 1], far = w.r + 1;
      if (o === st || Math.hypot(a[0] - st.x, a[1] - st.y) < far || Math.hypot(z[0] - st.x, z[1] - st.y) < far) roads.push(r);
    }
    const sig = [w.r, w.f.toFixed(3), w.old, pl.key, roads.map((r) => `${r.pts.length}:${r.pts[0]}:${r.f.toFixed(2)}`)].join('|');
    let e = wallLayouts.get(st.id);
    if (e && e.sig === sig && e.world === world) return e.rings;
    const local = (l) => l.map(([x, y]) => [x - st.x, y - st.y]);
    const ways = [
      ...pl.lines.map((l, i) => ({ pts: local(l), main: i < (pl.wide || 0) })),
      ...roads.map((r) => ({ pts: local(roadLine(r)), main: true, road: true })),
    ];
    const wet = (x, y) => {
      const wx = st.x + x, wy = st.y + y;
      return wx < 0 || wy < 0 || wx >= world.W || wy >= world.H || world.tiles[Math.floor(wy) * world.W + Math.floor(wx)] === T.WATER;
    };
    const ring = (R, f, old) => ({ old, ...TownWalls.layoutOf({ R, f, ways, reach: pl.R, wet, seed: st.id }) });
    e = { sig, world, rings: [ring(w.r, w.f, false)] };
    if (w.old) e.rings.push(ring(w.old, 1, true));
    e.x = st.x;
    e.y = st.y;
    wallLayouts.set(st.id, e);
    wallVer++;
    return e.rings;
  }
  let wallVer = 0; // counts changes to where the walls stand
  // does a standing wall, a tower or the way through a gate cover this point?
  function onWall(px, py) {
    for (const e of wallLayouts.values()) {
      if (e.world !== world) continue;
      const x = px - e.x, y = py - e.y, d = Math.hypot(x, y);
      for (const L of e.rings) {
        if (Math.abs(d - L.R) > 2) continue;
        if (L.towers.some((o) => Math.hypot(o.at[0] - x, o.at[1] - y) < 1.1)) return true;
        if (L.gates.some((g) => Math.abs(x * Math.sin(g.a) - y * Math.cos(g.a)) < 1.9 && x * Math.cos(g.a) + y * Math.sin(g.a) > 0)) return true;
        if (Math.abs(d - L.R) < 1.3 && L.spans.some(({ p, q }) => {
          const vx = q[0] - p[0], vy = q[1] - p[1], u = Math.max(0, Math.min(1, ((x - p[0]) * vx + (y - p[1]) * vy) / (vx * vx + vy * vy || 1)));
          return Math.hypot(p[0] + vx * u - x, p[1] + vy * u - y) < 0.95;
        })) return true;
      }
    }
    return false;
  }
  // the built part of a road, as one line of points
  function roadLine(r) {
    const segs = roadSegs(r);
    return segs.length ? [[segs[0][0], segs[0][1]], ...segs.map((g) => [g[2], g[3]])] : [];
  }
  const wallsInView = (st, s) => st.wall && st.pop && onScreen(sx(st.x), sy(st.y), (st.wall.r + 4) * s);
  // on the ground, under the wall: the dry ditch outside it, the way in at each gate, and the footing dug
  // where the ring is not built yet
  function drawWallGround(st, s, x, y) {
    for (const L of wallRings(st)) {
      const R = L.R, snow = snowNow;
      if (!L.old && s >= CLOSE * 0.6) {
        // the ditch runs along the wall and stops at the gates and the water
        const arcs = L.spans.map((sp) => [Math.atan2(sp.p[1], sp.p[0]), Math.atan2(sp.q[1], sp.q[0])]);
        const band = (r, w, c) => {
          ctx.strokeStyle = c;
          ctx.lineWidth = w * s;
          ctx.beginPath();
          for (let [a, b] of arcs) {
            while (b < a) b += Math.PI * 2;
            // short of the way in, where the arc ends at a gate
            for (const g of L.gates) {
              if (Math.abs(Math.atan2(Math.sin(a - g.a), Math.cos(a - g.a))) < 1.5 / R) a = g.a + 1.7 / R;
              if (Math.abs(Math.atan2(Math.sin(b - g.a), Math.cos(b - g.a))) < 1.5 / R) b = g.a - 1.7 / R;
            }
            while (b < a - Math.PI) b += Math.PI * 2;
            while (b > a + Math.PI * 1.5) b -= Math.PI * 2;
            if (b - a < 0.4 / R) continue;
            ctx.moveTo(x + Math.cos(a) * r * s, y + Math.sin(a) * r * s);
            ctx.arc(x, y, r * s, a, b);
          }
          ctx.stroke();
        };
        ctx.lineCap = 'round';
        ctx.save();
        ctx.globalAlpha *= Math.min(1, Math.max(0.3, (s - 6) / 10)); // fainter from farther off
        // earth thrown up and trodden, then the ditch deepening to its bottom, and the lit far lip
        band(R + 0.95, 1.25, `rgba(112,94,62,${0.2 * (1 - snow * 0.7)})`);
        band(R + 0.95, 0.85, `rgba(78,66,42,${0.26 * (1 - snow * 0.5)})`);
        band(R + 0.92, 0.55, `rgba(58,48,32,${0.28 * (1 - snow * 0.5)})`);
        band(R + 0.88, 0.28, `rgba(34,28,20,${0.26 * (1 - snow * 0.5)})`);
        band(R + 1.4, 0.09, snow > 0.3 ? 'rgba(250,252,255,0.35)' : 'rgba(206,188,140,0.18)');
        ctx.restore();
      }
      // the way through each gate, trodden bare
      ctx.lineCap = 'butt';
      for (const g of L.gates) {
        const c = Math.cos(g.a), d = Math.sin(g.a), w = TownWalls.GATE[g.main ? 'main' : 'side'].open * 1.7;
        for (const [k, rgb, al] of [[1, '110,86,56', 0.5 - snow * 0.2], [0.72, '168,138,96', 0.7 - snow * 0.35]]) {
          const x0 = x + c * (R - 1.6) * s, y0 = y + d * (R - 1.6) * s, x1 = x + c * (R + 2.4) * s, y1 = y + d * (R + 2.4) * s;
          const gr = ctx.createLinearGradient(x0, y0, x1, y1); // it fades into the street and the grass at its ends
          gr.addColorStop(0, `rgba(${rgb},0)`);
          gr.addColorStop(0.25, `rgba(${rgb},${al})`);
          gr.addColorStop(0.6, `rgba(${rgb},${al})`);
          gr.addColorStop(1, `rgba(${rgb},0)`);
          ctx.strokeStyle = gr;
          ctx.lineWidth = w * k * s;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
      }
      // the line of the wall to come: a dug footing, with stone laid ready beside it
      ctx.lineCap = 'butt';
      for (const [a, b] of L.trench) {
        for (const [r, w, c] of [[R, 0.62, 'rgba(120,96,62,0.45)'], [R, 0.36, 'rgba(56,42,26,0.5)']]) {
          ctx.strokeStyle = c;
          ctx.lineWidth = w * s;
          ctx.beginPath();
          ctx.arc(x, y, r * s, a, b);
          ctx.stroke();
        }
        if (s < CLOSE * 0.6) continue;
        const near = Math.min(b, a + 5 / R); // the masons' heaps, close to where they are working
        for (let k = 0; k < 14; k++) {
          const t = a + 0.6 / R + (near - a) * h(st.id, 500 + k), r = R - 0.75 - h(st.id, 520 + k) * 0.5, z = (0.09 + h(st.id, 540 + k) * 0.08) * s;
          const px = x + Math.cos(t) * r * s, py = y + Math.sin(t) * r * s, v = Math.round(h(st.id, 560 + k) * 34);
          rect(px - z, py - z * 0.6 + z * 0.5, z * 2, z * 1.3, 'rgba(40,32,22,0.5)');
          rect(px - z, py - z * 0.7, z * 2, z * 1.3, `rgb(${146 + v},${140 + v},${128 + v})`);
        }
      }
      ctx.lineCap = 'round';
    }
  }
  // from the middle zoom, where houses are squares: the ring in two tones, with its towers and gates
  function drawWallsFar(st, s, x, y) {
    for (const L of wallRings(st)) {
      const c = TownWalls.stoneOf(st.id), rgb = (d) => `rgb(${c.map((v) => Math.round(v + d - (L.old ? 16 : 0))).join(',')})`;
      const lines = () => {
        ctx.beginPath();
        for (const sp of L.spans) {
          ctx.moveTo(x + sp.p[0] * s, y + sp.p[1] * s);
          ctx.lineTo(x + sp.q[0] * s, y + sp.q[1] * s);
        }
        ctx.stroke();
      };
      ctx.lineCap = 'butt';
      ctx.save();
      ctx.translate(0, Math.max(1, s * 0.2));
      ctx.strokeStyle = rgb(-92);
      ctx.lineWidth = Math.max(2.4, s * 0.72);
      lines();
      ctx.restore();
      ctx.strokeStyle = snowNow > 0.3 ? '#dfe3e8' : rgb(14);
      ctx.lineWidth = Math.max(1.4, s * 0.5);
      lines();
      const tower = (p, r, top) => {
        circle(x + p[0] * s, y + p[1] * s + Math.max(1, r * 0.35), r, rgb(-92));
        circle(x + p[0] * s, y + p[1] * s, r * 0.86, top);
      };
      for (const p of L.towers) tower(p.at, Math.max(1.8, s * 0.52), rgb(22));
      for (const g of L.gates) for (const e of g.ends) tower(e, Math.max(g.main ? 2.2 : 1.5, s * (g.main ? 0.6 : 0.42)), g.main && !L.old ? TownWalls.roofOf(st.id)[0] : rgb(22));
      ctx.lineCap = 'round';
    }
  }
  // one piece of a wall from its kept picture (they share the homes' budget)
  function wallPic(st, L, kind, o, i, s, shut) {
    const snowQ = Math.round(snowNow * 12) / 12;
    const sq = Math.pow(HOME_STEP, Math.ceil(Math.log(s * dpr) / Math.log(HOME_STEP)));
    const B = o.box || (o.box = {}), b = B[kind] || (B[kind] = TownWalls.boxOf(kind, o)), id = `wall|${st.id}|${L.old ? 1 : 0}|${kind}|${i}`;
    let e = homePics.get(id);
    // a piece keeps its picture while its place in the ring stays the same (o is made anew with the layout)
    const key = [b.map((v) => v.toFixed(2)), o.raw ? 1 : 0, shut ? 1 : 0, snowQ, sq.toFixed(2), glOn ? 1 : 0].join('|');
    if (!e || e.key !== key) {
      if (e) homePicBytes -= e.c.width * e.c.height * 4;
      const cw = Math.max(2, Math.ceil((b[2] - b[0]) * sq)), ch = Math.max(2, Math.ceil((b[3] - b[1]) * sq));
      const c = e && e.c.width === cw && e.c.height === ch ? e.c : document.createElement('canvas'); // the card's copy keeps its size
      c.width = cw;
      c.height = ch;
      const g = c.getContext('2d');
      g.setTransform(1, 0, 0, 1, -b[0] * sq, -b[1] * sq);
      TownWalls.paint(g, kind, o, { q: sq, snow: snowQ, old: L.old, baked: !glOn, shut, seed: st.id });
      e = { key, c, sq, ver: (e ? e.ver : 0) + 1 };
      homePics.set(id, e);
      homePicBytes += c.width * c.height * 4;
    }
    e.used = homePicFrame;
    return e;
  }
  const besieged = (st) => (snap.sieges || []).some((q) => Math.hypot(q[0] - st.x, q[1] - st.y) < 1);
  // the standing walls, up close. over: only what people walk beneath (the gatehouses), drawn after them
  function drawWalls(s, t, over) {
    for (const st of snap.settlements) {
      if (!(st.wall && st.pop) && wallLayouts.delete(st.id)) wallVer++; // the walls of a dead town are gone
      if (!wallsInView(st, s)) continue;
      const x = sx(st.x), y = sy(st.y), shut = besieged(st);
      for (const L of wallRings(st)) {
        const put = (kind, o, i, tall) => {
          const b = (o.box && o.box[kind]) || TownWalls.boxOf(kind, o);
          const px = x + b[0] * s, py = y + b[1] * s, w = (b[2] - b[0]) * s, hh = (b[3] - b[1]) * s;
          if (px > W || py > H || px + w < 0 || py + hh < 0) return;
          const e = wallPic(st, L, kind, o, i, s, shut), dw = e.c.width / e.sq * s, dh = e.c.height / e.sq * s;
          if (over) ctx.drawImage(e.c, px, py, dw, dh);
          else stampPic(e, px, py, dw, dh);
          if (tall) maskStamp((m) => m.drawImage(e.c, px, py, dw, dh), tall);
        };
        if (over) {
          L.gates.forEach((g, i) => {
            put('arch', g, i, 0);
            if (g.main && !L.old) drawGateTrim(st, g, s, t, x, y);
          });
          continue;
        }
        L.spans.forEach((o, i) => put('span', o, i, 0.8));
        const up = [...L.towers.map((o, i) => ['tower', o, i, 1.15]), ...L.gates.map((o, i) => ['gate', o, i, o.main ? 1.3 : 0.95])];
        up.sort((a, b) => a[1].at[1] - b[1].at[1]);
        for (const u of up) put(...u);
      }
    }
  }
  // what moves at a main gate: a pennant in the people's colour on each tower, and torches after dusk
  function drawGateTrim(st, g, s, t, x, y) {
    const col = clanColor(st.clan);
    for (const [k, e] of g.ends.entries()) {
      const px = x + e[0] * s, py = y + (e[1] - 0.28) * s, l = s * 0.62, top = py - s * 0.62;
      ctx.strokeStyle = '#3a2a1a';
      ctx.lineWidth = Math.max(1, s * 0.045);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, top);
      ctx.stroke();
      const wv = (u) => Math.sin(t * 3.2 + k + g.a * 5 - u * 4) * s * 0.05 * u;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.quadraticCurveTo(px + l * 0.5, top + s * 0.04 + wv(0.6), px + l, top + s * 0.13 + wv(1));
      ctx.quadraticCurveTo(px + l * 0.5, top + s * 0.2 + wv(0.6), px, top + s * 0.27);
      ctx.fill();
    }
    if (snap.hasFire && darkAt(snap.tod) > 0.15) for (const [px, py] of gateTorches(g)) {
      const f = 0.85 + 0.15 * Math.sin(t * 11 + px * 9);
      circle(x + px * s, y + py * s, s * 0.09 * f, '#ff9a3c');
      circle(x + px * s, y + (py - 0.02) * s, s * 0.045 * f, '#ffe6a0');
    }
  }
  // a torch beside the way on each side, just outside the gate
  const gateTorches = (g) => [-1, 1].map((e) => [g.at[0] + Math.cos(g.a) * 0.62 - Math.sin(g.a) * 0.5 * e, g.at[1] + Math.sin(g.a) * 0.62 + Math.cos(g.a) * 0.5 * e]);

  // town plans: a square, streets out from it, rings around it, and walls round a city
  function drawPlans(s, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    for (const st of snap.settlements) {
      const pl = st.plan;
      if (!pl) continue;
      const x = sx(st.x), y = sy(st.y), R = pl.R * s;
      if (x < -R * 1.5 || y < -R * 1.5 || x > W + R * 1.5 || y > H + R * 1.5) continue;
      // streets are laid tile by tile: surveyed (staked out), dirt, then paved
      const runs = streetRuns(st, pl);
      const LOOK = { 1: ['rgba(110,86,56,0.8)', 'rgba(168,138,96,0.85)'], 2: ['#6f685c', '#b4ac9a'] };
      const path = (list) => {
        ctx.beginPath();
        for (const r of list) {
          ctx.moveTo(sx(r.pts[0][0]), sy(r.pts[0][1]));
          for (let i = 1; i < r.pts.length; i++) ctx.lineTo(sx(r.pts[i][0]), sy(r.pts[i][1]));
        }
      };
      ctx.lineJoin = 'round';
      // the survey: thin pale lines and stakes where streets will go
      ctx.strokeStyle = 'rgba(96,74,46,0.6)';
      ctx.lineWidth = Math.max(1, s * 0.1);
      ctx.setLineDash([Math.max(2, s * 0.35), Math.max(2, s * 0.45)]);
      path(runs.filter((r) => !r.lv));
      ctx.stroke();
      ctx.setLineDash([]);
      const sqLv = runs.square;
      if (s < 6) {
        // from further off: every edge first, then every surface, so the streets run into each other
        for (const part of [0, 1])
          for (const lv of [1, 2]) {
            ctx.strokeStyle = LOOK[lv][part];
            for (const wide of [false, true]) {
              const list = runs.filter((r) => r.lv === lv && r.wide === wide);
              if (!list.length) continue;
              ctx.lineWidth = Math.max(part ? 1 : 1.5, s * (part ? 0.8 : 1) * STREET_HW[wide ? 1 : 0] * 2);
              path(list);
              ctx.stroke();
            }
            if (sqLv === lv) circle(x, y, s * (pl.sq + (part ? 0 : 0.2)), LOOK[lv][part]);
          }
        if (snowNow > 0.02) {
          ctx.strokeStyle = `rgba(206,204,200,${Math.min(0.75, snowNow * 0.85)})`;
          ctx.lineWidth = Math.max(1, s * 0.75);
          path(runs.filter((r) => r.lv));
          ctx.stroke();
          if (sqLv) circle(x, y, s * pl.sq, `rgba(206,204,200,${Math.min(0.7, snowNow * 0.8)})`);
        }
      }
      // the square (its ground is laid with the streets, see drawWays)
      if (sqLv && s >= 6) {
        const R0 = s * pl.sq;
        // trodden earth worn darker toward the middle
        if (sqLv === 1) {
          const g = ctx.createRadialGradient(x, y, 0, x, y, R0);
          g.addColorStop(0, 'rgba(70,50,30,0.16)');
          g.addColorStop(0.7, 'rgba(70,50,30,0.04)');
          g.addColorStop(1, 'rgba(70,50,30,0)');
          circle(x, y, R0, g);
        }
        if (snowNow > 0.02) {
          // the square under snow: trodden grey and slushy toward the fire
          const a = Math.min(1, snowNow * 1.15);
          const g = ctx.createRadialGradient(x, y, 0, x, y, R0);
          g.addColorStop(0, `rgba(150,134,114,${0.6 * a})`);
          g.addColorStop(0.35, `rgba(190,186,180,${0.4 * a})`);
          g.addColorStop(1, 'rgba(212,214,216,0)');
          circle(x, y, R0, g);
        }
      } else if (!sqLv) {
        ctx.strokeStyle = 'rgba(96,74,46,0.6)';
        ctx.lineWidth = Math.max(1, s * 0.1);
        ctx.setLineDash([Math.max(2, s * 0.35), Math.max(2, s * 0.45)]);
        ctx.beginPath();
        ctx.arc(x, y, s * pl.sq, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (sqLv === 2 && s > 10) {
        ctx.strokeStyle = 'rgba(0,0,0,0.07)';
        ctx.lineWidth = 1;
        for (let r = 0.6; r < pl.sq; r += 0.5) {
          ctx.beginPath();
          ctx.arc(x, y, r * s, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // market stalls round the square, once a people uses coins
      if (st.stalls && sqLv && s > 5) drawStalls(st, pl, s, x, y);
      if (st.wall) {
        drawWallGround(st, s, x, y);
        if (s < CLOSE * 0.6) drawWallsFar(st, s, x, y);
      }
    }
    ctx.restore();
  }

  // small stalls with striped awnings in a ring inside the square, their backs to the edge
  const AWNING = [['#b8483a', '#e8dcc0'], ['#3f6f8f', '#e8dcc0'], ['#c08a2e', '#efe3c4'], ['#5d7d3e', '#e8dcc0']];
  function drawStalls(st, pl, s, x, y) {
    const n = st.stalls, r = Math.max(0.7, pl.sq * 0.8) * s, w = s * 0.85, d = s * 0.5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (st.id % 7) * 0.4;
      ctx.save();
      ctx.translate(x + Math.cos(a) * r, y + Math.sin(a) * r);
      ctx.rotate(a + Math.PI / 2);
      // the table, then the awning over it in two-colour stripes, with a thin shadow
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(-w / 2 + 1, -d / 2 + 1.5, w, d);
      ctx.fillStyle = '#8a6a44';
      ctx.fillRect(-w / 2, -d / 2, w, d);
      const [c1, c2] = AWNING[(st.id + i) % AWNING.length], k = 4;
      for (let j = 0; j < k; j++) {
        ctx.fillStyle = j % 2 ? c2 : c1;
        ctx.fillRect(-w / 2 + (w / k) * j, -d / 2, w / k + 0.5, d * 0.62);
      }
      if (s > 12) {
        // a few goods on the table
        ctx.fillStyle = '#d9b26a';
        ctx.beginPath();
        ctx.arc(-w * 0.18, d * 0.28, s * 0.05, 0, Math.PI * 2);
        ctx.arc(w * 0.15, d * 0.3, s * 0.045, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // pictures of trodden earth, a few of each so neighbours differ: small for a yard, large for a whole village
  const troddenPics = new Map();
  function troddenPic(large, id) {
    const k = (large ? 10 : 0) + ((h(id, 245) * (large ? 3 : 6)) | 0);
    let c = troddenPics.get(k);
    if (!c) troddenPics.set(k, (c = large ? GroundArt.trodden(384, 26, k) : GroundArt.trodden(128, 3.4, k)));
    return c;
  }
  // bare, trodden earth around each lived-in place, growing with its people
  function drawGround(s) {
    ctx.save();
    const lie = 1 - Math.min(1, snowNow * 1.1); // trodden earth lies under the snow in winter
    if (lie <= 0) return ctx.restore();
    ctx.imageSmoothingEnabled = true;
    for (const st of snap.settlements) {
      if (!st.pop || st.nomad) continue;
      const r = (3 + Math.sqrt(st.pop) * 1.3) * s, x = sx(st.x), y = sy(st.y);
      if (x < -r || y < -r || x > W + r || y > H + r) continue;
      ctx.globalAlpha = lie * 0.34;
      ctx.drawImage(troddenPic(true, st.id), x - r * 1.1, y - r * 1.1, r * 2.2, r * 2.2);
    }
    // a worn yard in front of every finished building
    ctx.globalAlpha = lie * 0.5;
    for (const b of snap.buildings) {
      if (!b.built) continue;
      const x = sx(b.x + 0.5), y = sy(b.y + 0.5);
      if (x < -s * 3 || y < -s * 3 || x > W + s * 3 || y > H + s * 3) continue;
      ctx.drawImage(troddenPic(false, b.id), x - s * 1.7, y - s * 0.9, s * 3.4, s * 2.8);
    }
    ctx.restore();
  }

  // footpaths: worn into the ground by people walking the same way again and again. The sim sends each worn
  // tile with a level 1-4; ways.js joins them into tracks, wider and barer the more they are used, and
  // carries their ends on to the road, square, fire or door they lead to.
  let wearLvl = null, wearList = null, wearVer = 0, lanes = null;
  function setWear(list) {
    if (!world) return;
    wearLvl = new Uint8Array(world.W * world.H);
    for (let k = 0; k < list.length; k += 2) wearLvl[list[k]] = list[k + 1];
    wearList = list;
    wearVer++;
    glMatDirty = true;
    groundVer++;
  }
  function ensureLanes() {
    if (!wearList) return null;
    ensureWays();
    // new streets and roads move the ends of the paths, but that can wait a few seconds
    if (lanes && lanes.wear === wearVer && (lanes.ways === waysVer || performance.now() - lanes.at < 4000)) return lanes;
    const homes = snap.buildings.filter((b) => b.built).map((b) => [b.x + 0.5, b.y + 0.5]);
    const t = Ways.tracks(wearList, world.W, world.H, builtWays, homes, wetAt);
    const out = { wear: wearVer, ways: waysVer, at: performance.now(), pads: new Path2D(), rim: new Path2D(), level: [null] };
    for (const [x, y, r, seed] of t.pads) {
      Ways.patch(out.pads, x, y, r, seed, 0.12);
      Ways.patch(out.rim, x, y, r * 1.25, seed + 9, 0.16);
    }
    for (let l = 1; l <= 4; l++) {
      const edge = new Path2D(), top = new Path2D(), mid = new Path2D();
      for (const w of t.lines[l]) {
        Ways.ribbon(edge, w, 1.4);
        Ways.ribbon(top, w, 1);
        w.line.forEach((p, i) => (i ? mid.lineTo(p[0], p[1]) : mid.moveTo(p[0], p[1])));
      }
      for (const [x, y, r] of t.forks[l]) {
        Ways.disc(edge, x, y, r * 1.4);
        Ways.disc(top, x, y, r);
      }
      out.level.push({ edge, top, mid });
    }
    return (lanes = out);
  }
  // Land that has lost its soil or gone white with salt, laid over the terrain. The game sends the whole list each
  // day, but few tiles change their level, so only those are painted again: in a picture of the whole world at
  // WPX pixels a tile, and in sharp squares of CH tiles for the close view, painted when first seen.
  const WPX = 4;
  let wornLvl = null, wornFar = null, wornAny = false;
  const wornSquares = new Map(); // square key -> { c (null where no land is worn), P, dirty, used }
  function setErode(list) {
    if (!world) return;
    const n = world.W * world.H, next = new Uint8Array(n);
    for (let k = 0; k < list.length; k += 2) next[list[k]] = list[k + 1];
    erodeList = list;
    if (!wornFar || wornFar.width !== world.W * WPX || wornFar.height !== world.H * WPX) {
      wornFar = document.createElement('canvas');
      wornFar.width = world.W * WPX;
      wornFar.height = world.H * WPX;
      wornLvl = null;
    }
    const was = wornLvl || new Uint8Array(n), changed = [];
    wornLvl = next;
    wornAny = list.length > 0;
    for (let i = 0; i < n; i++) if (was[i] !== next[i]) changed.push(i);
    if (!changed.length) return;
    glMatDirty = true;
    for (const i of changed) wornChanged(i % world.W, (i / world.W) | 0);
  }
  const wornAt = (x, y) => (x < 0 || y < 0 || x >= world.W || y >= world.H ? 0 : wornLvl[y * world.W + x]);
  const wornImage = (g, x0, y0, nw, nh, P) => GroundArt.worn(g, x0, y0, nw, nh, P, wornAt, (x, y) => tileAt(x, y) === T.FIELD, (fx, fy) => shoreAt(fx, fy, vnoise(fx * 0.7, fy * 0.7, 52)));
  const wornFarDirty = new Set(); // blocks of 4 tiles to paint again in the far picture
  function wornChanged(x, y) {
    groundVer++;
    for (let by = Math.max(0, y - 2) >> 2; by <= Math.min(world.H - 1, y + 2) >> 2; by++) for (let bx = Math.max(0, x - 2) >> 2; bx <= Math.min(world.W - 1, x + 2) >> 2; bx++) wornFarDirty.add(by * 4096 + bx);
    for (let cy = Math.floor((y - 2) / CH); cy <= Math.floor((y + 2) / CH); cy++)
      for (let cx = Math.floor((x - 2) / CH); cx <= Math.floor((x + 2) / CH); cx++) {
        const e = wornSquares.get(cy * 4096 + cx);
        if (e) e.dirty = true;
      }
  }
  function paintWornFar() {
    if (!wornFarDirty.size) return;
    const g = wornFar.getContext('2d');
    for (const k of wornFarDirty) {
      const x0 = (k % 4096) * 4, y0 = Math.floor(k / 4096) * 4;
      g.putImageData(wornImage(g, x0, y0, Math.min(4, world.W - x0), Math.min(4, world.H - y0), WPX), x0 * WPX, y0 * WPX);
    }
    wornFarDirty.clear();
  }
  let erodeList = [];
  // where metal lies: green copper ore, pale tin stone and rusty iron ore, as heaps of broken rock
  const LODE_COL = { copper: ['#4f9a7a', '#7cc2a0'], tin: ['#b9bcc2', '#e2e4e8'], iron: ['#8a4a2e', '#b8683e'], salt: ['#e8e6de', '#cfcbbd'], amber: ['#d99a2b', '#f2c25a'], dye: ['#7a2e6e', '#b0407a'] };
  // stands of wild wheat and barley: pale gold ears nodding in the grass
  function drawGrain(s) {
    if (!world.grain || !world.grain.length || s < 2.5) return;
    const snow = snowNow, se = snap.season === undefined ? 1 : snap.season, sp = snap.seasonP || 0;
    if (snow > 0.9) return;
    // green in spring, ripening to gold over summer, dry straw in autumn; gone under the snow
    const ripe = se === 0 ? sp * 0.3 : se === 1 ? 0.3 + sp * 0.7 : se === 2 ? 1 : 1;
    const dry = se === 2 ? sp : se === 3 ? 1 : 0;
    const stalk = `rgb(${Math.round(mix(mix(104, 176, ripe), 150, dry))},${Math.round(mix(mix(138, 146, ripe), 128, dry))},${Math.round(mix(mix(60, 70, ripe), 82, dry))})`;
    const ear = `rgb(${Math.round(mix(mix(132, 222, ripe), 176, dry))},${Math.round(mix(mix(162, 186, ripe), 150, dry))},${Math.round(mix(mix(70, 96, ripe), 96, dry))})`;
    ctx.save();
    ctx.globalAlpha = 1 - snow;
    ctx.lineWidth = Math.max(0.7, s * 0.025);
    ctx.lineCap = 'round';
    for (const g of world.grain) {
      for (let y = Math.floor(g.y - g.r); y <= g.y + g.r; y++)
        for (let x = Math.floor(g.x - g.r); x <= g.x + g.r; x++) {
          if (x < 0 || y < 0 || x >= world.W || y >= world.H || world.tiles[y * world.W + x] !== T.GRASS) continue;
          const d = Math.hypot(x - g.x, y - g.y) / g.r;
          // stands in patches with open grass between them, thinning out towards the edge
          const dense = vnoise(x * 0.45, y * 0.45, 140) - d * 0.55;
          if (d > 1 || dense < 0.12) continue;
          const px = sx(x + 0.5), py = sy(y + 0.5);
          if (px < -s || py < -s || px > W + s || py > H + s) continue;
          if (s < 14) {
            // from further off, a soft wash of colour over the grass
            ctx.fillStyle = ear;
            ctx.globalAlpha = (1 - snow) * Math.min(0.16, dense * 0.35);
            ctx.beginPath();
            ctx.arc(px, py, s * 0.95, 0, Math.PI * 2);
            ctx.fill();
            continue;
          }
          ctx.globalAlpha = 1 - snow;
          // seen from above, a tussock: stalks splaying out from one root, leaning a little with the wind, an ear at each tip
          const n = 2 + ((Math.min(1, dense * 2) * 3) | 0), lean = (vnoise(x * 0.2, y * 0.2, 141) - 0.5) * 0.8;
          const tops = [];
          ctx.strokeStyle = stalk;
          ctx.beginPath();
          for (let k = 0; k < n; k++) {
            const bx = px + (h((y * world.W + x) * 8 + k, 142) - 0.5) * s * 0.75, by = py + (h((y * world.W + x) * 8 + k, 143) - 0.5) * s * 0.75;
            const m = 5 + (k % 3);
            for (let q = 0; q < m; q++) {
              const an = (q / m) * Math.PI * 2 + h(k * 7 + q, x + y) * 0.8, L = s * (0.09 + h((y * world.W + x) * 8 + k, 144 + q) * 0.07);
              const tx = bx + Math.cos(an) * L + lean * L * 0.8, ty = by + Math.sin(an) * L * 0.8 - L * 0.25;
              ctx.moveTo(bx, by);
              ctx.lineTo(tx, ty);
              tops.push(tx, ty, an);
            }
          }
          ctx.stroke();
          ctx.fillStyle = ear;
          ctx.beginPath();
          for (let k = 0; k < tops.length; k += 3) {
            ctx.moveTo(tops[k] + s * 0.03, tops[k + 1]);
            ctx.ellipse(tops[k], tops[k + 1], s * 0.03, s * 0.055, tops[k + 2] + Math.PI / 2, 0, Math.PI * 2);
          }
          ctx.fill();
        }
    }
    ctx.restore();
  }

  function drawLodes(s) {
    if (!world.lodes || !world.lodes.length || s < 3) return;
    ctx.save();
    for (const [x, y, kind] of world.lodes) {
      const px = sx(x + 0.5), py = sy(y + 0.5), col = LODE_COL[kind], id = y * world.W + x;
      if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
      if (s < 9) {
        // from afar, a fleck of the ore's colour on grey rock
        circle(px, py, Math.max(1.5, s * 0.7), 'rgba(110,104,96,0.55)');
        circle(px, py, Math.max(1, s * 0.4), col[0]);
        continue;
      }
      // an outcrop: a ragged patch of broken stony ground, a few angular boulders, the ore showing in their faces
      ctx.fillStyle = 'rgba(118,108,94,0.4)';
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2, r = s * (0.85 + h(id, 170 + k) * 0.45);
        ctx.lineTo(px + Math.cos(a) * r, py + Math.sin(a) * r * 0.85);
      }
      ctx.fill();
      for (let k = 0; k < 6; k++) {
        const a = h(id, 180 + k) * Math.PI * 2, d = (k ? 0.35 + h(id, 186 + k) * 0.55 : 0) * s, r = s * (k ? 0.2 + h(id, 192 + k) * 0.14 : 0.38);
        const bx = px + Math.cos(a) * d, by = py + Math.sin(a) * d * 0.8, sides = 5 + (k % 2);
        const pt = (m, rr) => {
          const an = (m / sides) * Math.PI * 2 + h(id, 198 + k) * 2;
          return [bx + Math.cos(an) * rr * (0.75 + h(id * 7 + m, 200 + k) * 0.4), by + Math.sin(an) * rr * (0.75 + h(id * 7 + m, 210 + k) * 0.4)];
        };
        ctx.fillStyle = 'rgba(30,26,22,0.3)';
        ctx.beginPath();
        ctx.ellipse(bx + r * 0.3, by + r * 0.35, r * 1.05, r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#7c776e';
        ctx.beginPath();
        for (let m = 0; m < sides; m++) ctx.lineTo(...pt(m, r));
        ctx.fill();
        // the lit upper face, and the ore in it
        ctx.fillStyle = '#9d988c';
        ctx.beginPath();
        for (let m = 0; m < sides; m++) ctx.lineTo(...pt(m, r * 0.6).map((v, q) => v - r * 0.15));
        ctx.fill();
        ctx.fillStyle = col[k % 2];
        for (let q = 0; q < 3; q++) {
          const qa = h(id * 3 + q, 220 + k) * 6.283, qd = h(id * 5 + q, 230 + k) * r * 0.6;
          ctx.fillRect(bx + Math.cos(qa) * qd - r * 0.14, by + Math.sin(qa) * qd - r * 0.1, r * 0.28, r * 0.2);
        }
      }
    }
    ctx.restore();
  }

  // charcoal clamps in the woods near a working forge: earth-covered mounds, smouldering for days
  function drawClamps(s, t) {
    if (s < 3 || !snap || !snap.settlements) return;
    ctx.save();
    for (const st of snap.settlements) {
      if (!st.clamp) continue;
      const [x, y] = st.clamp, px = sx(x + 0.5), py = sy(y + 0.5);
      if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
      circle(px, py + s * 0.1, s * 0.62, 'rgba(30,26,22,0.35)');
      ctx.fillStyle = '#3b3129';
      ctx.beginPath();
      ctx.ellipse(px, py, s * 0.55, s * 0.4, 0, Math.PI, 0);
      ctx.lineTo(px + s * 0.55, py + s * 0.08);
      ctx.lineTo(px - s * 0.55, py + s * 0.08);
      ctx.fill();
      // a thin blue-grey smoke drifting up
      for (let k = 0; k < 4; k++) {
        const f = (t * 0.35 + k / 4) % 1;
        circle(px + Math.sin(t + k * 1.7) * s * 0.25 * f, py - s * 0.3 - f * s * 1.6, s * (0.12 + 0.22 * f), `rgba(105,105,115,${0.5 * (1 - f)})`);
      }
    }
    ctx.restore();
  }
  // a shieling: the herders' summer hut on the high pasture, turf-roofed on a stone footing, with a fold of piled stones
  function drawShielings(s, t) {
    if (s < 3 || !snap || !snap.settlements) return;
    ctx.save();
    for (const st of snap.settlements) {
      if (!st.shieling) continue;
      const [x, y] = st.shieling, px = sx(x + 0.5 - 1.6), py = sy(y + 0.5 - 1.2);
      if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
      // the fold: a loose ring of grey stones
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        if (k === 3) continue; // the gap the flock goes through
        circle(px + s * 1.5 + Math.cos(a) * s * 0.9, py + s * 0.3 + Math.sin(a) * s * 0.65, s * (0.13 + 0.06 * h(k, x)), k % 2 ? '#8a857c' : '#9c968b');
      }
      circle(px, py + s * 0.12, s * 0.62, 'rgba(0,0,0,0.25)');
      ctx.fillStyle = '#7d766b';
      ctx.fillRect(px - s * 0.5, py - s * 0.05, s, s * 0.22);
      ctx.fillStyle = '#5f7340';
      ctx.beginPath();
      ctx.ellipse(px, py - s * 0.05, s * 0.55, s * 0.42, 0, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#2b241d';
      ctx.fillRect(px - s * 0.09, py - s * 0.08, s * 0.18, s * 0.25);
      // peat smoke from the roof hole
      for (let k = 0; k < 3; k++) {
        const f = (t * 0.3 + k / 3) % 1;
        circle(px + Math.sin(t + k * 2.1) * s * 0.2 * f, py - s * 0.45 - f * s * 1.3, s * (0.1 + 0.18 * f), `rgba(120,118,112,${0.4 * (1 - f)})`);
      }
    }
    ctx.restore();
  }
  // an outlaws' camp in the woods: a rough lean-to and a small fire
  function drawBands(s, t) {
    if (s < 3 || !snap || !snap.bands) return;
    ctx.save();
    for (const [x, y, n] of snap.bands) {
      const px = sx(x), py = sy(y);
      if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
      circle(px, py, s * 0.9, 'rgba(40,30,24,0.35)');
      ctx.fillStyle = '#4a3a2c';
      ctx.beginPath();
      ctx.moveTo(px - s * 0.6, py + s * 0.25);
      ctx.lineTo(px - s * 0.1, py - s * 0.45);
      ctx.lineTo(px + s * 0.2, py + s * 0.25);
      ctx.fill();
      const f = 0.8 + 0.2 * Math.sin(t * 9 + x);
      circle(px + s * 0.45, py + s * 0.15, s * 0.16 * f, 'rgba(255,140,50,0.9)');
      circle(px + s * 0.45, py + s * 0.15, s * 0.3 * f, 'rgba(255,120,40,0.25)');
    }
    ctx.restore();
  }
  // ---------- boats ----------
  // Every boat is painted once by BoatArt (boat-art.js) for a zoom step and kept; on the water it is turned
  // and stamped down, with what moves drawn live round it: the wake, the oars, the sail swinging to the wind.
  const boatPics = new Map();
  let boatPicBytes = 0;
  const WIND = 0.35; // the way the wind blows over the map, for the set of the sails
  function boatPic(what, look, px, R, paint) {
    const sq = Math.pow(HOME_STEP, Math.ceil(Math.log(Math.max(6, px * dpr)) / Math.log(HOME_STEP)));
    const key = what + '|' + look + '|' + sq.toFixed(1);
    let e = boatPics.get(key);
    if (e) return e;
    const n = Math.max(8, Math.ceil(sq * R * 2)), c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    g.setTransform(sq, 0, 0, sq, n / 2, n / 2);
    paint(g, sq);
    if (boatPicBytes > 24e6) {
      boatPics.clear();
      boatPicBytes = 0;
    }
    e = { c, R };
    boatPics.set(key, e);
    boatPicBytes += n * n * 4;
    return e;
  }
  // foam behind a boat under way. pts: where it is and has been, newest first, as [x, y] in tiles; beam in
  // tiles; v 0..1 how fast it goes; trav: how far it has come, so the crests stay where they were made
  const WAKE_A = 5, wakeArms = Array.from({ length: WAKE_A }, () => []);
  function drawWake(pts, beam, v, trav, s, alpha = 1) {
    if (v <= 0.04 || pts.length < 2) return;
    // points at even steps back along the way it came
    const gap = Math.max(0.2, 5 / s), reachW = beam * (2.4 + 3.6 * v), way = [];
    let k = 0, at = 0, seg = 0;
    for (let d = trav % gap; d < reachW; d += gap) {
      while (k < pts.length - 1 && at + (seg = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1])) < d) {
        at += seg;
        k++;
      }
      if (k >= pts.length - 1) break;
      const u = seg ? (d - at) / seg : 0, dx = (pts[k][0] - pts[k + 1][0]) / (seg || 1), dy = (pts[k][1] - pts[k + 1][1]) / (seg || 1);
      way.push([pts[k][0] + (pts[k + 1][0] - pts[k][0]) * u, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * u, dx, dy, d]);
    }
    if (way.length < 2) return;
    const a0 = ctx.globalAlpha;
    // the smooth, churned water right behind the hull, fading back
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#e4f2f6';
    for (let q = 0; q < 3; q++) {
      // flecks of foam strewn down the middle, thinning out astern
      const from = Math.floor((way.length * 0.6 * q) / 3), to = Math.floor((way.length * 0.6 * (q + 1)) / 3);
      ctx.globalAlpha = a0 * alpha * [0.34, 0.2, 0.1][q] * (0.4 + 0.6 * v);
      ctx.beginPath();
      for (let j = from; j < to; j++) {
        const [x, y, dx, dy, d] = way[j], idx = Math.round((trav - d) / gap);
        for (let m = 0; m < 3; m++) {
          const o = (h(idx * 5 + m, 407) - 0.5) * beam * 0.55, r = beam * (0.035 + 0.06 * h(idx * 5 + m, 408)) * s, e = h(idx * 5 + m, 409) * gap;
          const px = sx(x - dy * o - dx * e), py = sy(y + dx * o - dy * e);
          ctx.moveTo(px + r * 2, py);
          ctx.ellipse(px, py, r * 2, r, Math.atan2(dy, dx), 0, Math.PI * 2);
        }
      }
      ctx.fill();
    }
    // the two arms: short feathered crests, each lying aslant, opening out and dying away
    for (const b of wakeArms) b.length = 0;
    for (const [x, y, dx, dy, d] of way) {
      const fade = 1 - d / reachW, idx = Math.round((trav - d) / gap);
      const out = beam * 0.4 + d * 0.3, len = beam * (0.16 + 0.2 * (1 - fade));
      const b = Math.min(WAKE_A - 1, Math.floor(fade * fade * WAKE_A));
      for (const sd of [-1, 1]) {
        const j = h(idx * 2 + (sd > 0 ? 1 : 0), 401), o = out + (j - 0.5) * 0.1, nx = -dy * sd, ny = dx * sd;
        const px = x + nx * o, py = y + ny * o;
        if (!wetAt(px, py)) continue;
        // inner end trails, outer end leads
        const l = len * (0.7 + j * 0.6);
        wakeArms[b].push(px - nx * l * 0.55 + dx * l * 0.75, py - ny * l * 0.55 + dy * l * 0.75, px, py, px + nx * l * 0.5 - dx * l * 0.5, py + ny * l * 0.5 - dy * l * 0.5);
      }
    }
    ctx.strokeStyle = '#eef7fa';
    for (let b = 0; b < WAKE_A; b++) {
      const q = wakeArms[b];
      if (!q.length) continue;
      ctx.globalAlpha = a0 * alpha * (0.1 + (0.45 * b) / (WAKE_A - 1)) * (0.45 + 0.55 * v);
      ctx.lineWidth = Math.max(0.8, s * beam * (0.045 + 0.05 * (b / WAKE_A)));
      ctx.beginPath();
      for (let j = 0; j < q.length; j += 6) {
        ctx.moveTo(sx(q[j]), sy(q[j + 1]));
        ctx.quadraticCurveTo(sx(q[j + 2]), sy(q[j + 3]), sx(q[j + 4]), sy(q[j + 5]));
      }
      ctx.stroke();
    }
    ctx.globalAlpha = a0;
  }
  function wetAt(x, y) {
    if (x < 0 || y < 0 || x >= world.W || y >= world.H) return true; // the open sea beyond the map
    return world.tiles[Math.floor(y) * world.W + Math.floor(x)] === T.WATER;
  }
  // a straight way behind a boat at x, y (tiles) that faces ang
  const straightWay = (x, y, ang, len) => [[x, y], [x - Math.cos(ang) * len, y - Math.sin(ang) * len]];

  // one boat at x, y (tiles) facing ang. z scales it (1 its true size). o: good, look, v (0 lying still .. 1
  // under way), sail, oars (0 none, else strokes), pts and trav for the wake, k to tell boats apart, alpha
  function drawBoat(kind, x, y, ang, s, t, o = {}) {
    const K = BoatArt.KIND[kind], z = o.z || 1, L = K.len * z * s, B = K.beam * z * s, v = o.v || 0, k = o.k || 0, alpha = o.alpha == null ? 1 : o.alpha;
    const px = sx(x), py = sy(y);
    if (alpha <= 0 || px < -L * 2.5 || py < -L * 2.5 || px > W + L * 2.5 || py > H + L * 2.5) return;
    ctx.save();
    if (v > 0) drawWake(o.pts || straightWay(x, y, ang, K.beam * z * 6), K.beam * z, v, o.trav == null ? t * 1.6 * v : o.trav, s, alpha);
    const roll = Math.sin(t * (kind === 'trader' || kind === 'longship' ? 1.1 : 1.7) + k * 1.9);
    const a = ang + (o.ashore ? 0 : roll * (v > 0 ? 0.018 : 0.035)), ca = Math.cos(a), sa = Math.sin(a);
    ctx.globalAlpha *= alpha;
    ctx.translate(px, py);
    ctx.rotate(a);
    if (!o.ashore) {
      // where the hull sits in the water: a dark edge, and a pale ripple lapping round it
      ctx.fillStyle = glOn ? 'rgba(4,22,36,0.28)' : 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(0, 0, L * 0.515, B * 0.58, 0, 0, Math.PI * 2);
      ctx.fill();
      if (s >= 10 && (v > 0 || snowNow < 0.5)) {
        const p = (t * 0.35 + h(k, 402)) % 1;
        ctx.strokeStyle = `rgba(226,242,247,${0.3 * (1 - p) * (v > 0 ? 0.4 : 1)})`;
        ctx.lineWidth = Math.max(0.8, s * 0.035);
        ctx.beginPath();
        ctx.ellipse(0, 0, L * (0.52 + p * 0.07), B * (0.6 + p * 0.28), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (v > 0.15) {
        // the bow wave curling back from the stem
        ctx.strokeStyle = `rgba(240,249,252,${0.2 + 0.3 * v})`;
        ctx.lineWidth = Math.max(0.8, B * 0.06);
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (const sd of [-1, 1]) {
          ctx.moveTo(L * 0.51, sd * B * 0.03);
          ctx.quadraticCurveTo(L * 0.44, sd * B * 0.3, L * 0.3, sd * B * (0.52 + 0.05 * roll));
        }
        ctx.stroke();
      }
    } else if (!glOn) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(L * 0.02, B * 0.14, L * 0.5, B * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (o.oars && s >= 10) {
      // oars or paddles, dipping together
      const n = o.oars, st = Math.sin(t * 2.6 + k), dip = Math.cos(t * 2.6 + k) > 0; // blades bite on the pull
      ctx.strokeStyle = '#8f6d42';
      ctx.lineWidth = Math.max(0.9, s * 0.045);
      ctx.beginPath();
      const tips = [];
      for (let j = 0; j < n; j++) {
        const q = n > 1 ? -0.3 + (0.52 * j) / (n - 1) : -0.02, w = BoatArt.SHAPE[kind] ? BoatArt.SHAPE[kind](q * 2) * B * 0.5 : B * 0.5;
        const len = kind === 'longship' ? B * 0.72 : kind === 'trader' ? B * 0.5 : B * 0.62;
        for (const sd of [-1, 1]) {
          const ex = q * L + st * len * 0.45, ey = sd * (w + len * 0.88);
          ctx.moveTo(q * L, sd * w * 0.7);
          ctx.lineTo(ex, ey);
          tips.push(ex, ey);
        }
      }
      ctx.stroke();
      ctx.fillStyle = dip ? 'rgba(236,247,250,0.75)' : '#6e4f2c';
      ctx.beginPath();
      for (let j = 0; j < tips.length; j += 2) {
        ctx.moveTo(tips[j] + s * 0.09, tips[j + 1]);
        ctx.ellipse(tips[j], tips[j + 1], s * 0.09, s * 0.05, 0, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    const look = (o.good || '') + (o.net ? 'n' : '') + (o.sail || o.bare ? '' : 'f') + (kind === 'longship' ? k % 6 : '');
    const e = boatPic(kind, look, L, 0.66, (g, n) => BoatArt.boat(g, kind, n, { good: o.good, net: o.net, furled: !o.sail && !o.bare, v: k % 6 }));
    ctx.drawImage(e.c, -e.R * L, -e.R * L, e.R * 2 * L, e.R * 2 * L);
    // the crew, where nobody of the world's own people is aboard
    if (o.crew && s >= 10) {
      const r = s * 0.2;
      for (let j = 0; j < o.crew.length; j++) {
        const [cx, cy] = o.crew[j], q = k * 7 + j;
        circle(cx * L, cy * B, r, CLOTH[q % CLOTH.length]);
        circle(cx * L + r * 0.12, cy * B, r * 0.56, j % 2 ? '#4a3220' : SKIN[q % SKIN.length]);
      }
    }
    if (o.sail) {
      // the yard is braced round so the sail draws whichever way she heads
      let d = Math.atan2(Math.sin(WIND - ang), Math.cos(WIND - ang));
      if (Math.abs(d) > Math.PI / 2) d = Math.sign(d) * (Math.PI - Math.abs(d)); // beating up against it, hauled close
      const wd = (kind === 'trader' ? 2.4 : kind === 'longship' ? 1.95 : 1.5) * z * s, mx = kind === 'skiff' ? L * 0.2 : L * 0.05;
      const se = boatPic('sail', o.sail, wd, 0.62, (g, n) => BoatArt.sail(g, o.sail, n));
      ctx.translate(mx, 0);
      ctx.rotate(d * 0.32);
      ctx.scale(0.94 + 0.08 * Math.sin(t * 1.3 + k * 2.3), 1);
      if (!glOn) {
        ctx.globalAlpha *= 0.2;
        ctx.fillStyle = '#000';
        ctx.fillRect(wd * 0.03, -wd * 0.42, wd * 0.34, wd);
        ctx.globalAlpha = alpha;
      }
      ctx.drawImage(se.c, -se.R * wd, -se.R * wd, se.R * 2 * wd, se.R * 2 * wd);
      if (kind !== 'skiff' && s >= 5) {
        // a pennant at the masthead streaming down the wind
        ctx.rotate(WIND - a - d * 0.32);
        const f = Math.sin(t * 5 + k) * wd * 0.03;
        ctx.fillStyle = o.flag || '#b8322a';
        ctx.beginPath();
        ctx.moveTo(0, -wd * 0.025);
        ctx.quadraticCurveTo(wd * 0.14, -wd * 0.04 + f, wd * 0.28, f * 1.6);
        ctx.quadraticCurveTo(wd * 0.14, wd * 0.03 + f, 0, wd * 0.025);
        ctx.fill();
      }
    }
    ctx.restore();
    if (glOn && alpha > 0.5) {
      maskStamp((m) => { m.beginPath(); m.ellipse(px, py, L * 0.47, B * 0.46, a, 0, Math.PI * 2); m.fill(); }, K.h);
      if (o.sail) maskStamp((m) => {
        const wd = (kind === 'trader' ? 2.4 : kind === 'longship' ? 1.95 : 1.5) * z * s, mx = kind === 'skiff' ? L * 0.2 : L * 0.05;
        const cx = px + ca * (mx + wd * 0.16), cy = py + sa * (mx + wd * 0.16);
        m.beginPath();
        m.ellipse(cx, cy, wd * 0.16, wd * 0.46, a, 0, Math.PI * 2);
        m.fill();
      }, kind === 'skiff' ? 0.7 : 1.1);
    }
  }
  // a fisher's boat, under the person drawn at x, y (tiles): its place on the water and the way it lies.
  // Fishers of one shore spread out over it rather than all lying in the middle of one tile.
  function fisherBerth(id, x, y) {
    const w = wetAt(x, y) ? { x, y } : nearWater(x, y);
    if (!w) return null;
    // a few places tried: water under the whole hull, clear of the piers and of the other boats
    let best = null, bs = -1e9;
    for (let q = 0; q < 14; q++) {
      let bx = w.x + (h(id, 403 + q * 10) - 0.5) * (0.9 + q * 0.4), by = w.y + (h(id, 404 + q * 10) - 0.5) * (0.9 + q * 0.4);
      // off the shore first
      for (let k = 0; k < 4; k++) {
        const d = shoreD(bx, by), far = snowNow > 0.5 ? 1.5 : 0.7;
        if (d > far - 0.08) break;
        const [gx, gy] = shoreDir(bx, by);
        bx += gx * Math.min(0.5, far - d);
        by += gy * Math.min(0.5, far - d);
      }
      const deep = snowNow > 0.5 ? 1.5 : 0.5; // in winter out past the ice
      let sc = Math.min(deep, shoreD(bx, by)) * 4 - Math.hypot(bx - w.x, by - w.y) * 0.5;
      for (const o of berths.values()) sc -= Math.max(0, 1.9 - Math.hypot(o.x - bx, o.y - by)) * 3.5;
      for (const L of landings.values()) {
        if (L.none || Math.hypot(L.x - bx, L.y - by) > 9) continue;
        for (const m of L.moored) {
          const R = BoatArt.KIND[m.kind], ux = Math.cos(m.a) * R.len * 0.45, uy = Math.sin(m.a) * R.len * 0.45;
          sc -= Math.max(0, R.beam / 2 + 0.95 - segDistXY(bx, by, m.x - ux, m.y - uy, m.x + ux, m.y + uy)) * 5;
        }
        for (const J of L.jetties) sc -= Math.max(0, 1.3 - segDistXY(bx, by, J.x, J.y, J.x + Math.cos(J.a) * J.len, J.y + Math.sin(J.a) * J.len)) * 3;
      }
      if (sc > bs) {
        bs = sc;
        best = { x: bx, y: by };
      }
    }
    return best && shoreD(best.x, best.y) > 0.12 ? best : w;
  }
  const shoreD = (x, y) => (shoreUp ? shoreAt(x, y, 0.5) : wetAt(x, y) ? 1 : -1);
  function shoreDir(x, y) {
    const e = 0.45, gx = shoreD(x + e, y) - shoreD(x - e, y), gy = shoreD(x, y + e) - shoreD(x, y - e), l = Math.hypot(gx, gy) || 1;
    return [gx / l, gy / l];
  }
  let berthSweep = 0;
  const berths = new Map(); // fisher -> where the boat was put for the tile they fish from
  function drawFisherBoat(pr, x, y, s, t, gt) {
    const id = pr[0], big = pr[9] === 2, wet = wetAt(x, y), mv = gt ? gt.mv : 0;
    // sailing across: the boat is where they are; fishing: lying off the shore, swinging slowly
    if (wet && mv > 0.3) {
      const ang = Math.atan2(gt.fy, gt.fx), back = big ? 0.42 : 0.2;
      drawBoat(big ? 'skiff' : 'dugout', x + Math.cos(ang) * back, y + Math.sin(ang) * back, ang, s, t, { v: 0.75 * mv, sail: big ? 'plain' : null, bare: !big, oars: big ? 0 : 1, net: big, k: id });
      return { x, y };
    }
    let b = berths.get(id);
    if (!b || b.fx !== Math.floor(x) || b.fy !== Math.floor(y) || b.lands !== landTileSet || b.ice !== snowNow > 0.5) {
      berths.delete(id);
      if (snapSeq - berthSweep > 40) {
        // those who have gone home leave their place to others
        berthSweep = snapSeq;
        for (const [k, o] of berths) if (snapSeq - o.seen > 40) berths.delete(k);
      }
      const w = fisherBerth(id, x, y);
      if (!w) return null;
      const [gx, gy] = shoreDir(w.x, w.y), sd = h(id, 14) > 0.5 ? 1 : -1;
      // broadside to the shore, more or less
      berths.set(id, (b = { fx: Math.floor(x), fy: Math.floor(y), lands: landTileSet, ice: snowNow > 0.5, x: w.x, y: w.y, ang: Math.atan2(gx * sd, -gy * sd) + (h(id, 405) - 0.5) * 0.7, gx, gy, room: shoreD(w.x + gx * 1.7, w.y + gy * 1.7) > 0.25 }));
    }
    b.seen = snapSeq;
    const ang = b.ang + Math.sin(t * 0.23 + id) * 0.1, bx = b.x + Math.sin(t * 0.31 + id * 2) * 0.05, by = b.y + Math.cos(t * 0.27 + id) * 0.05;
    if (b.room && s >= 10) drawTackle(id, bx, by, b.gx, b.gy, ang, big, s, t);
    drawBoat(big ? 'skiff' : 'dugout', bx + Math.cos(ang) * 0.12, by + Math.sin(ang) * 0.12, ang, s, t, { net: true, bare: !big, k: id });
    return { x: bx, y: by };
  }
  // what is over the side: a line and its float, or a net hung from a curve of corks
  function drawTackle(id, x, y, gx, gy, ang, net, s, t) {
    if (!net) {
      const fx = x + gx * 1.35 + Math.sin(t * 0.7 + id) * 0.06, fy = y + gy * 1.35 + Math.cos(t * 0.6 + id) * 0.06, p = (t * 0.5 + h(id, 406)) % 1;
      ctx.strokeStyle = 'rgba(235,232,214,0.6)';
      ctx.lineWidth = Math.max(0.6, s * 0.018);
      ctx.beginPath();
      ctx.moveTo(sx(x + gx * 0.3), sy(y + gy * 0.3));
      ctx.lineTo(sx(fx), sy(fy));
      ctx.stroke();
      ctx.strokeStyle = `rgba(230,244,248,${0.45 * (1 - p)})`;
      ctx.beginPath();
      ctx.arc(sx(fx), sy(fy), s * (0.07 + p * 0.28), 0, Math.PI * 2);
      ctx.stroke();
      circle(sx(fx), sy(fy), s * 0.055, '#d8b46c');
      return;
    }
    const n = 11, px = -gy, py = gx, R = 1.05;
    ctx.strokeStyle = 'rgba(214,204,170,0.5)';
    ctx.lineWidth = Math.max(0.6, s * 0.02);
    ctx.beginPath();
    const pt = [];
    for (let k = 0; k < n; k++) {
      const u = (k / (n - 1)) * Math.PI, o = 0.25 + Math.sin(u) * R, c = -Math.cos(u) * R * 1.05, wob = Math.sin(t * 1.4 + k * 0.8 + id) * 0.035;
      const wx = x + gx * (o + wob) + px * c, wy = y + gy * (o + wob) + py * c;
      ctx.lineTo(sx(wx), sy(wy));
      if (k && k < n - 1 && wetAt(wx, wy)) pt.push(sx(wx), sy(wy));
    }
    ctx.stroke();
    ctx.fillStyle = '#e2c88e';
    ctx.beginPath();
    for (let k = 0; k < pt.length; k += 2) {
      ctx.moveTo(pt[k] + s * 0.05, pt[k + 1]);
      ctx.arc(pt[k], pt[k + 1], s * 0.05, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // ---------- landings ----------
  // Where a place's boats come to shore. The simulation has no harbours, so the map picks the spot itself: the
  // nearest shore its people can walk to with enough water off it and no house in the way. What stands there
  // grows with what they know: racks and nets by a beach with dugouts drawn up, then a plank jetty on piles,
  // then a town's stone quay with its crane.
  const landings = new Map(); // settlement -> { x, y, ang, ... } or { none }
  const landPics = new Map();
  let landBudget = 0, landTileSet = new Set();
  const LAND_R = 6.5; // tiles from the middle of a landing's picture to its edge
  function landingLevel(st) {
    if (!st.pop || st.nomad || st.steppe) return -1;
    if (knows(st.clan, 'sailing')) return st.pop >= 90 && knows(st.clan, 'masonry') ? 3 : 2;
    if (knows(st.clan, 'canoes')) return 1;
    return knows(st.clan, 'fishing') ? 0 : -1;
  }
  function findLanding(st) {
    const R = 13, ww = world.W, hh = world.H, x0 = Math.floor(st.x), y0 = Math.floor(st.y), n = R * 2 + 1;
    const dist = new Int16Array(n * n).fill(-1), q = [R * n + R], found = [];
    const busy = new Set();
    for (const b of snap.buildings) if (Math.abs(b.x - x0) < R + 3 && Math.abs(b.y - y0) < R + 3) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) busy.add((b.y + dy) * ww + b.x + dx);
    for (const [bx, by] of snap.bridges || []) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) busy.add((by + dy) * ww + bx + dx);
    dist[q[0]] = 0;
    for (let k = 0; k < q.length; k++) {
      const c = q[k], cx = (c % n) - R, cy = ((c / n) | 0) - R, x = x0 + cx, y = y0 + cy, i = y * ww + x;
      if (dist[c] > 16) break;
      let shore = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, u = cx + dx + R, v = cy + dy + R;
        if (nx < 1 || ny < 1 || nx >= ww - 1 || ny >= hh - 1 || u < 0 || v < 0 || u >= n || v >= n) continue;
        if (world.tiles[ny * ww + nx] === T.WATER) {
          shore = 1;
          continue;
        }
        if (dist[v * n + u] < 0) {
          dist[v * n + u] = dist[c] + 1;
          q.push(v * n + u);
        }
      }
      if (shore && !busy.has(i) && Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) > 3) {
        let open = 0;
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (wetAt(x + dx, y + dy)) open++;
        const tile = world.tiles[i];
        found.push([dist[c] - Math.min(34, open) * 0.24 + (tile === T.FIELD ? 5 : tile === T.TREE ? 1.5 : tile === T.SAND ? -1 : 0), x, y]);
      }
    }
    found.sort((a, b) => a[0] - b[0]);
    for (const [, x, y] of found.slice(0, 40)) {
      // out from the land to the very edge of the water
      let px = x + 0.5, py = y + 0.5;
      for (let k = 0; k < 6; k++) {
        const d = shoreD(px, py), [gx, gy] = shoreDir(px, py);
        px -= gx * d * 0.8;
        py -= gy * d * 0.8;
      }
      if (Math.abs(shoreD(px, py)) > 0.12 || Math.hypot(px - x - 0.5, py - y - 0.5) > 1.6) continue;
      const [gx, gy] = shoreDir(px, py);
      let wide = 0;
      while (wide < 9 && shoreD(px + gx * (wide + 0.3), py + gy * (wide + 0.3)) > 0.05) wide += 0.3;
      if (wide < 1.5) continue;
      return { x: px, y: py, ang: Math.atan2(gy, gx), gx, gy, wide, out: Math.min(4.6, wide * 0.5) };
    }
    return null;
  }
  // the water's edge followed both ways from the landing: points a fifth of a tile apart
  function shoreLine(L, side, len) {
    const pts = [[L.x, L.y]];
    let x = L.x, y = L.y;
    for (let d = 0; d < len; d += 0.2) {
      const [gx, gy] = shoreDir(x, y);
      x += -gy * side * 0.2;
      y += gx * side * 0.2;
      const e = shoreD(x, y), [hx, hy] = shoreDir(x, y);
      if (Math.abs(e) > 0.5 || hx * L.gx + hy * L.gy < 0.4) break; // round a sharp point, or into a creek
      x -= hx * e * 0.8;
      y -= hy * e * 0.8;
      pts.push([x, y]);
    }
    return pts;
  }
  function landingOf(st) {
    const level = landingLevel(st);
    if (level < 0) return null;
    let L = landings.get(st.id);
    const size = st.pop >= 250 ? 3 : st.pop >= 90 ? 2 : st.pop >= 25 ? 1 : 0;
    if (L && L.clear === landingsVer && snap.tick - L.at < DAYT * 4 && snap.tick >= L.at) {
      if (L.none || (L.level === level && Math.abs(L.pop - st.pop) < 12 && L.size === size)) return L.none ? null : L;
    }
    if (landBudget <= 0) return L && !L.none ? L : null;
    landBudget--;
    // a landing stays where it is unless the shore changed or a house has gone up on it
    let S = L && !L.none && L.clear === landingsVer && !snap.buildings.some((b) => Math.hypot(b.x + 0.5 - L.x, b.y + 0.5 - L.y) < 1.3) ? L : findLanding(st);
    if (!S) {
      landings.set(st.id, { none: true, at: snap.tick, clear: landingsVer });
      return null;
    }
    const N = { x: S.x, y: S.y, ang: S.ang, gx: S.gx, gy: S.gy, wide: S.wide, out: S.out, id: st.id, level, size, pop: st.pop, at: snap.tick, clear: landingsVer };
    planLanding(N, st);
    landings.set(st.id, N);
    landTileSet = new Set();
    for (const M of landings.values()) if (!M.none) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) landTileSet.add((Math.floor(M.y) + dy) * world.W + Math.floor(M.x) + dx);
    return N;
  }
  let landingsVer = 0;
  // what stands where, in tiles: jetties, things on the shore, boats drawn up and boats at their moorings
  function planLanding(L, st) {
    const a = L.ang, tx = -L.gy, ty = L.gx, id = L.id;
    L.jetties = [];
    L.shore = [];
    L.moored = [];
    L.up = [];
    L.lamps = [];
    L.quay = null;
    const left = shoreLine(L, -1, 4.4), right = shoreLine(L, 1, 4.4);
    const along = (d) => {
      const p = d < 0 ? left : right, q = p[Math.min(p.length - 1, Math.round(Math.abs(d) / 0.2))];
      return { x: q[0], y: q[1], ok: Math.round(Math.abs(d) / 0.2) < p.length };
    };
    const houses = snap.buildings.filter((b) => Math.hypot(b.x + 0.5 - L.x, b.y + 0.5 - L.y) < 8);
    // clear of the houses, the fire or the square, tilled ground, the streets and the roads
    const ways = [];
    const pl = st.plan;
    if (pl) for (const l of pl.lines) for (let i = 0; i + 1 < l.length; i++) ways.push([l[i][0], l[i][1], l[i + 1][0], l[i + 1][1]]);
    for (const o of snap.settlements) if (o.road && o.road.pts && o.road.f) for (let i = 0; i + 1 < o.road.pts.length; i++) ways.push([...o.road.pts[i], ...o.road.pts[i + 1]]);
    const clearOf = (x, y, r) => shoreD(x, y) < -r * 0.6 && Math.hypot(st.x - x, st.y - y) > (pl ? pl.sq || 1 : 1) + r + 0.5 &&
      tileAt(Math.floor(x), Math.floor(y)) !== T.FIELD && tileAt(Math.floor(x), Math.floor(y)) !== T.TREE &&
      !houses.some((b) => Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y) < r + 0.85) &&
      ![...L.shore, ...L.up].some((o) => Math.hypot(o.x - x, o.y - y) < r + 0.55) &&
      !ways.some(([ax, ay, bx, by]) => segDistXY(x, y, ax, ay, bx, by) < r * 0.6 + 0.35);
    // on land, d along the shore and u back from it
    const put = (kind, d, u, turn, r) => {
      const p = along(d);
      if (!p.ok) return;
      const [gx, gy] = shoreDir(p.x, p.y), x = p.x - gx * u, y = p.y - gy * u;
      if (clearOf(x, y, r)) L.shore.push({ kind, x, y, a: Math.atan2(gy, gx) + turn, i: id * 31 + L.shore.length });
    };
    const pull = (kind, d, dry) => {
      const p = along(d);
      if (!p.ok) return;
      const [gx, gy] = shoreDir(p.x, p.y), u = dry ? 1.35 : 0.75, x = p.x - gx * u, y = p.y - gy * u;
      if (clearOf(x, y, 0.5)) L.up.push({ kind, x, y, a: Math.atan2(-gy, -gx) + (h(id * 7 + L.up.length, 411) - 0.5) * 0.3 });
    };
    const moor = (kind, x, y, ang, good) => {
      const K = BoatArt.KIND[kind], c = Math.cos(ang) * K.len * 0.45, e = Math.sin(ang) * K.len * 0.45;
      // not into another boat, nor across a pier
      const hit = L.moored.some((m) => {
        const R = BoatArt.KIND[m.kind], ux = Math.cos(m.a) * R.len * 0.4, uy = Math.sin(m.a) * R.len * 0.4;
        return [-1, 0, 1].some((f) => segDistXY(x + (f * c * 8) / 9, y + (f * e * 8) / 9, m.x - ux, m.y - uy, m.x + ux, m.y + uy) < (K.beam + R.beam) * 0.5 + 0.1);
      }) || L.jetties.some((J) => [-1, 0, 1].some((f) => segDistXY(x + f * c, y + f * e, J.x, J.y, J.x + Math.cos(J.a) * J.len, J.y + Math.sin(J.a) * J.len) < K.beam * 0.5 + J.w * 0.5 - 0.08));
      if (!hit && shoreD(x, y) > K.beam * 0.45 && shoreD(x + c, y + e) > 0.1 && shoreD(x - c, y - e) > 0.1) L.moored.push({ kind, x, y, a: ang, good, k: id * 5 + L.moored.length });
    };
    const jetty = (d, len, w, tee) => {
      const p = along(d);
      if (!p.ok) return null;
      const [gx, gy] = shoreDir(p.x, p.y);
      let n = 0;
      while (n < len && shoreD(p.x + gx * (n + 0.9), p.y + gy * (n + 0.9)) > 0.35) n += 0.2;
      if (n < 1) return null;
      // two piers in a small bay would run into each other: the second is left out
      const hx = p.x + gx * n, hy = p.y + gy * n;
      if (L.jetties.some((o) => {
        const ox = o.x + Math.cos(o.a) * o.len, oy = o.y + Math.sin(o.a) * o.len;
        return segDistXY(hx, hy, o.x, o.y, ox, oy) < 2.6 || segDistXY(ox, oy, p.x, p.y, hx, hy) < 2.6;
      })) return null;
      const J = { x: p.x - gx * 0.35, y: p.y - gy * 0.35, a: Math.atan2(gy, gx), len: n + 0.35, w, tee, i: id + L.jetties.length };
      L.jetties.push(J);
      return { ...J, at: (f, o) => [J.x + gx * J.len * f - gy * o, J.y + gy * J.len * f + gx * o] };
    };
    const lie = (J, f, o, kind, good) => {
      if (!J) return;
      const [x, y] = J.at(f, o);
      moor(kind, x, y, J.a + (h(id + L.moored.length, 412) > 0.5 ? Math.PI : 0), good);
    };
    if (L.level === 0) {
      if (L.size) put('net', -1.8, 1.0, Math.PI / 2, 0.6);
      put('rack', 1.2, 1.1, Math.PI / 2, 0.6);
      pull('raft', -0.2);
      return;
    }
    if (L.level === 1) {
      pull('dugout', -0.6);
      if (st.pop >= 12) pull('dugout', 0.5);
      if (st.pop >= 30) pull('dugout', 1.7);
      put('rack', 2.8, 1.2, Math.PI / 2, 0.7);
      if (L.size) {
        put('net', -3.4, 1.2, Math.PI / 2, 0.8);
        const J = jetty(-1.9, Math.min(1.7, L.out), 0.55, false);
        lie(J, 0.72, 0.72, 'dugout');
      }
      return;
    }
    const goods = ['food', 'pots', 'wood', 'hides', 'clothes'];
    if (L.level === 2) {
      const J = jetty(0, L.size ? L.out : Math.min(2.2, L.out), L.size ? 0.85 : 0.65, L.size >= 2);
      lie(J, 0.62, 0.98, 'skiff');
      if (L.size) lie(J, 0.6, -1.0, 'skiff');
      if (L.size >= 2) {
        const J2 = jetty(-3.4, L.out * 0.8, 0.7, false);
        lie(J2, 0.65, -1.3, 'trader', goods[id % 5]);
      }
      if (J && L.size) L.lamps.push(J.at(0.96, 0.32));
      pull('skiff', 1.7);
      put('rack', 3.3, 1.3, Math.PI / 2, 0.7);
      put('goods', -1.2, 0.95, 0, 0.6);
      if (L.size) put('repair', 2.6, 2.7, Math.PI / 2, 1.1);
      put('net', -2.7, 1.5, Math.PI / 2, 0.8);
      return;
    }
    // a town's quay: the shore itself faced with stone, piers standing out from it
    // (stopping short of the fire or the square)
    const upTo = (p) => {
      const k = p.findIndex(([x, y]) => Math.hypot(x - st.x, y - st.y) < (pl ? pl.sq || 1 : 1) + 1.3);
      return k < 0 ? p : p.slice(0, k);
    };
    L.quay = [...upTo(left).slice(1).reverse(), ...upTo(right)];
    const J = jetty(-2.3, L.out, 0.95, L.size >= 3), J2 = jetty(2.3, L.out * 0.85, 0.95, false);
    lie(J, 0.6, 1.38, 'trader', goods[id % 5]);
    lie(J2, 0.55, 1.1, 'skiff');
    lie(J, 0.62, -1.1, 'skiff');
    if (L.size >= 3) lie(J2, 0.6, -1.4, 'trader', goods[(id + 2) % 5]);
    if (J) L.lamps.push(J.at(0.96, 0.36));
    if (J2) L.lamps.push(J2.at(0.96, -0.36));
    put('crane', 0.1, 0.75, 0, 0.5);
    put('goods', -1.2, 1.0, 0, 0.6);
    put('goods', 1.3, 1.0, 1, 0.6);
    put('goods', -3.3, 1.1, 2, 0.6);
    put('net', 3.6, 1.8, Math.PI / 2, 0.8);
  }
  // the still part of a landing, painted once into its own picture (north up, LAND_R tiles each way)
  function landPic(L, s) {
    const snowQ = Math.round(snowNow * 6) / 6, sq = Math.min(72, Math.pow(HOME_STEP, Math.ceil(Math.log(Math.max(6, s * dpr)) / Math.log(HOME_STEP))));
    const key = L.at + '|' + sq.toFixed(1) + '|' + snowQ;
    let e = landPics.get(L.id);
    if (!e || (e.key !== key && landBudget > 0)) {
      landBudget--;
      const n = Math.ceil(LAND_R * 2 * sq), c = e && e.c.width === n ? e.c : document.createElement('canvas');
      c.width = c.height = n;
      const g = c.getContext('2d');
      g.setTransform(sq, 0, 0, sq, n / 2 - L.x * sq, n / 2 - L.y * sq);
      paintLanding(g, L, snowQ, sq);
      landPics.delete(L.id);
      e = { key, c };
      landPics.set(L.id, e);
      if (landPics.size > 10) landPics.delete(landPics.keys().next().value);
    }
    return e;
  }
  function paintLanding(g, L, snow, px) {
    const A = BoatArt, put = (o, f) => {
      g.save();
      g.translate(o.x, o.y);
      g.rotate(o.a);
      f();
      g.restore();
    };
    // trodden sand and earth where people come and go
    if (snow < 0.6) for (let k = 0; k < 5; k++) {
      const r = 1 + h(L.id * 9 + k, 421) * 0.8, u = 0.9 + k * 0.28, d = (h(L.id * 9 + k, 422) - 0.5) * 2.6;
      const x = L.x - L.gx * u - L.gy * d, y = L.y - L.gy * u + L.gx * d, gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(122,96,60,${0.24 * (1 - snow)})`);
      gr.addColorStop(1, 'rgba(122,96,60,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    if (L.quay) paintQuay(g, L, snow, px);
    // the furrow each boat's keel left as it was hauled up, and the rollers under it
    for (const b of L.up) put(b, () => {
      const K = A.KIND[b.kind];
      g.fillStyle = `rgba(96,72,42,${0.3 * (1 - snow * 0.7)})`;
      g.fillRect(-K.len * 0.5 - 0.7, -0.09, 0.9, 0.18);
      g.fillStyle = '#6a4c2a';
      for (const x of [-0.32, 0.3]) g.fillRect(x * K.len - 0.06, -K.beam * 0.68, 0.12, K.beam * 1.36);
      g.fillStyle = 'rgba(14,8,2,0.26)';
      g.beginPath();
      g.ellipse(0.08, 0, K.len * 0.5, K.beam * 0.6, 0, 0, Math.PI * 2);
      g.fill();
      g.scale(K.len, K.len);
      A.boat(g, b.kind, px * K.len, { furled: b.kind === 'skiff', net: b.kind === 'dugout' && snow < 0.5 });
      if (snow > 0.15) {
        g.fillStyle = `rgba(242,246,250,${snow * 0.65})`;
        g.beginPath();
        g.ellipse(0, 0, 0.4, (K.beam / K.len) * 0.36, 0, 0, Math.PI * 2);
        g.fill();
      }
    });
    for (const J of L.jetties) put(J, () => {
      A.jetty(g, J.len, J.w, snow, J.i, px);
      if (J.tee) {
        // a cross head at the end, where the bigger boats lie
        g.translate(J.len - 0.35, -1.25);
        g.rotate(Math.PI / 2);
        A.jetty(g, 2.5, J.w * 0.9, snow, J.i + 3, px);
      }
    });
    for (const o of L.shore) put(o, () => {
      if (o.kind === 'rack') A.rack(g, 1.7, snow, o.i);
      else if (o.kind === 'net') { if (snow < 0.5) A.net(g, 1.6, 1.05, o.i); }
      else if (o.kind === 'goods') A.goods(g, L.size >= 2 ? 7 : 4, o.i);
      else if (o.kind === 'repair') A.repair(g, snow);
      else if (o.kind === 'crane') A.crane(g, snow);
    });
    // lamp posts, and a mooring post or two along the piers
    for (const [x, y] of L.lamps) {
      A.dot(g, x + 0.05, y + 0.05, 0.1, 'rgba(10,8,4,0.4)');
      A.dot(g, x, y, 0.09, '#3a2815');
      A.dot(g, x, y, 0.055, '#ffd98a');
    }
    for (const b of L.moored) {
      // the rope to the nearest pier or bollard
      let best = null, bd = 9;
      for (const J of L.jetties) for (let f = 0.3; f <= 1; f += 0.1) for (const sd of [-1, 1]) {
        const c = Math.cos(J.a), q = Math.sin(J.a), x = J.x + c * J.len * f - q * sd * J.w * 0.5, y = J.y + q * J.len * f + c * sd * J.w * 0.5;
        const K = A.KIND[b.kind], ex = b.x + Math.cos(b.a) * K.len * 0.44, ey = b.y + Math.sin(b.a) * K.len * 0.44, d = Math.hypot(x - ex, y - ey);
        if (d < bd) { bd = d; best = [x, y, ex, ey]; }
      }
      if (!best || bd > 2) continue;
      g.strokeStyle = '#cdb888';
      g.lineWidth = 0.045;
      g.beginPath();
      g.moveTo(best[0], best[1]);
      g.quadraticCurveTo((best[0] + best[2]) / 2 + 0.1, (best[1] + best[3]) / 2 + 0.12, best[2], best[3]);
      g.stroke();
      A.dot(g, best[0], best[1], 0.075, '#4a3219');
    }
  }
  function paintQuay(g, L, snow, px) {
    const q = L.quay;
    if (q.length < 6) return;
    const path = (off) => {
      g.beginPath();
      q.forEach(([x, y], k) => {
        const p = q[Math.max(0, k - 2)], n = q[Math.min(q.length - 1, k + 2)], dx = n[0] - p[0], dy = n[1] - p[1], l = Math.hypot(dx, dy) || 1;
        g.lineTo(x + (dy / l) * off, y - (dx / l) * off);
      });
    };
    // which way the water lies from the line
    const m = q.length >> 1, dx = q[m + 1][0] - q[m - 1][0], dy = q[m + 1][1] - q[m - 1][1], out = dy * L.gx - dx * L.gy > 0 ? 1 : -1;
    g.lineCap = 'butt';
    g.lineJoin = 'round';
    const band = (off, w, c) => {
      path(off * out);
      g.strokeStyle = c;
      g.lineWidth = w;
      g.stroke();
    };
    band(0.42, 0.3, 'rgba(6,22,34,0.45)'); // its shade on the water
    band(-0.22, 1.12, '#6e685c');
    band(-0.26, 1.0, '#a39c8c');
    // courses of dressed stone, and the bigger coping along the edge
    band(0.2, 0.22, '#c0b9a8');
    if (px > 16) {
      g.strokeStyle = 'rgba(66,60,50,0.55)';
      g.lineWidth = 0.03;
      for (const o of [0.08, -0.2, -0.48]) {
        path(o * out);
        g.stroke();
      }
      g.beginPath();
      for (let r = 0; r < 4; r++) for (let k = 2 + (r % 2) * 1; k < q.length - 2; k += r ? 2 : 3) {
        const p = q[k - 1], n = q[k + 1], ex = n[0] - p[0], ey = n[1] - p[1], l = Math.hypot(ex, ey) || 1, a = [0.31, 0.08, -0.2, -0.48][r] * out, b = [0.08, -0.2, -0.48, -0.75][r] * out;
        g.moveTo(q[k][0] + (ey / l) * a, q[k][1] - (ex / l) * a);
        g.lineTo(q[k][0] + (ey / l) * b, q[k][1] - (ex / l) * b);
      }
      g.stroke();
    }
    if (snow > 0) band(-0.22, 1.0, `rgba(240,244,248,${snow * 0.7})`);
    // bollards along the edge
    for (let k = 4; k < q.length - 3; k += 7) {
      const p = q[k - 1], n = q[k + 1], ex = n[0] - p[0], ey = n[1] - p[1], l = Math.hypot(ex, ey) || 1;
      BoatArt.dot(g, q[k][0] + (ey / l) * 0.14 * out + 0.04, q[k][1] - (ex / l) * 0.14 * out + 0.04, 0.1, 'rgba(10,8,4,0.4)');
      BoatArt.dot(g, q[k][0] + (ey / l) * 0.14 * out, q[k][1] - (ex / l) * 0.14 * out, 0.09, '#4c4a48');
    }
  }
  const landingsInView = (s) => {
    const list = [], m = (LAND_R + 1) * s;
    for (const st of snap.settlements) {
      if (!st.pop || !onScreen(sx(st.x), sy(st.y), m + 15 * s)) continue;
      const L = landingOf(st);
      if (L && onScreen(sx(L.x), sy(L.y), m)) list.push(L);
    }
    return list;
  };
  function drawLandings(s) {
    if (s < 5) return;
    ctx.imageSmoothingEnabled = true;
    for (const L of landingsInView(s)) {
      const e = landPic(L, s), z = LAND_R * s;
      if (e) ctx.drawImage(e.c, sx(L.x) - z, sy(L.y) - z, z * 2, z * 2);
    }
  }
  // the boats at their moorings, rocking, and how high the piers and hulls stand for the sun
  function drawMoored(s, t) {
    if (s < 5) return;
    for (const L of landingsInView(s)) {
      if (snowNow < 0.55 || L.level > 1) for (const b of L.moored) drawBoat(b.kind, b.x + Math.sin(t * 0.8 + b.k) * 0.03, b.y + Math.cos(t * 0.7 + b.k) * 0.03, b.a, s, t, { good: b.good, bare: b.kind === 'dugout', k: b.k });
      if (!glOn) continue;
      for (const J of L.jetties) maskStamp((m) => {
        m.save();
        m.translate(sx(J.x), sy(J.y));
        m.rotate(J.a);
        m.fillRect(J.len * 0.12 * s, (-J.w / 2) * s, J.len * 0.88 * s, J.w * s);
        if (J.tee) m.fillRect((J.len - 0.35 - J.w * 0.45) * s, -1.25 * s, J.w * 0.9 * s, 2.5 * s);
        m.restore();
      }, 0.2);
      for (const b of L.up) maskStamp((m) => {
        const K = BoatArt.KIND[b.kind];
        m.beginPath();
        m.ellipse(sx(b.x), sy(b.y), K.len * 0.46 * s, K.beam * 0.46 * s, b.a, 0, Math.PI * 2);
        m.fill();
      }, 0.18);
      for (const o of L.shore) if (o.kind === 'crane' || o.kind === 'repair') circleMask(sx(o.x), sy(o.y), s * 0.45, o.kind === 'crane' ? 0.7 : 0.3);
    }
  }
  const circleMask = (x, y, r, z) => maskStamp((m) => { m.beginPath(); m.arc(x, y, r, 0, Math.PI * 2); m.fill(); }, z);

  // ferries: from the middle tile of the rope, how far the water runs each way
  function ferrySpan([bx, by, , dir]) {
    const on = new Set((snap.bridges || []).filter((b) => b[2] >= 2).map((b) => b[1] * world.W + b[0])), dx = dir ? 0 : 1, dy = dir ? 1 : 0;
    let a = 0, b = 0;
    while (on.has((by - dy * (a + 1)) * world.W + bx - dx * (a + 1))) a++;
    while (on.has((by + dy * (b + 1)) * world.W + bx + dx * (b + 1))) b++;
    // out to where the banks really are
    const cx = bx + 0.5, cy = by + 0.5;
    let p = a + 0.2, q = b + 0.2;
    while (p < a + 1.6 && shoreD(cx - dx * p, cy - dy * p) > 0) p += 0.1;
    while (q < b + 1.6 && shoreD(cx + dx * q, cy + dy * q) > 0) q += 0.1;
    return { x0: cx - dx * p, y0: cy - dy * p, x1: cx + dx * q, y1: cy + dy * q, len: p + q, a: dir ? Math.PI / 2 : 0, dx, dy };
  }
  // the banks (a log ramp and a stout post each side) and the rope between them
  function drawFerryBanks(b, s) {
    const F = ferrySpan(b);
    if (!onScreen(sx(F.x0), sy(F.y0), F.len * s + s * 2)) return;
    for (const [x, y, a] of [[F.x0, F.y0, F.a], [F.x1, F.y1, F.a + Math.PI]]) {
      ctx.save();
      ctx.translate(sx(x), sy(y));
      ctx.rotate(a);
      ctx.scale(s, s);
      BoatArt.ramp(ctx, 1.05, snowNow);
      ctx.restore();
    }
    const ox = -F.dy * 0.62, oy = F.dx * -0.62, ax = F.x0 + ox - F.dx * 0.45, ay = F.y0 + oy - F.dy * 0.45, bx = F.x1 + ox + F.dx * 0.45, by = F.y1 + oy + F.dy * 0.45;
    ctx.strokeStyle = 'rgba(10,22,30,0.3)';
    ctx.lineWidth = Math.max(0.8, s * 0.05);
    ctx.beginPath();
    ctx.moveTo(sx(ax) + s * 0.06, sy(ay) + s * 0.1);
    ctx.lineTo(sx(bx) + s * 0.06, sy(by) + s * 0.1);
    ctx.stroke();
    ctx.strokeStyle = '#c2aa78';
    ctx.lineWidth = Math.max(0.9, s * 0.045);
    ctx.beginPath();
    ctx.moveTo(sx(ax), sy(ay));
    ctx.lineTo(sx(bx), sy(by));
    ctx.stroke();
    for (const [x, y] of [[ax, ay], [bx, by]]) {
      circle(sx(x) + s * 0.05, sy(y) + s * 0.05, s * 0.13, 'rgba(0,0,0,0.3)');
      circle(sx(x), sy(y), s * 0.12, '#4a3219');
      circle(sx(x) - s * 0.02, sy(y) - s * 0.02, s * 0.07, '#8d6a40');
    }
  }
  // the scow hauled over and back, waiting a while at each bank
  function drawFerries(s, t) {
    if (s < 5) return;
    for (const b of snap.bridges || []) {
      if (b[2] !== 3 || !onScreen(sx(b[0]), sy(b[1]), s * 14)) continue;
      const F = ferrySpan(b), run = Math.max(0.1, F.len - 1.7), go = run / 0.55, C = (go + 7) * 2, p = (t + b[0] * 13) % C, back = p > C / 2, q = Math.min(1, Math.max(0, ((back ? p - C / 2 : p) - 7) / go));
      const e = q * q * (3 - 2 * q), f = back ? 1 - e : e, v = q > 0 && q < 1 ? 0.35 * Math.sin(q * Math.PI) : 0, d = 0.85 + run * f;
      const x = F.x0 + F.dx * d, y = F.y0 + F.dy * d;
      drawBoat('ferry', x, y, F.a + (back ? Math.PI : 0), s, t, { v, k: b[0], bare: true, crew: [[-0.12, back ? 0.24 : -0.24]], trav: run * e });
    }
  }
  // raiders from over the sea: long ships off a beach, and the men marching on the place,
  // fighting, and hurrying back to the ships with what they took
  const SHIELD_COL = ['#c8342a', '#e8c048', '#2a5a9a', '#3e7a3a', '#e8e0c8'];
  function drawRaider(x, y, s, t, k, loot) {
    const r = 0.36 * s, px = sx(x), py = sy(y), bob = Math.sin(t * 10 + k) * r * 0.08;
    circle(px + r * 0.15, py + r * 0.2, r, 'rgba(0,0,0,0.25)');
    circle(px, py + bob, r, '#5a4c3e'); // leather and mail
    circle(px, py - r * 0.15 + bob, r * 0.55, SKIN[k % SKIN.length]);
    // a beard, and an iron cap with a nose guard
    ctx.fillStyle = k % 3 ? '#b8823a' : '#d8b870';
    ctx.beginPath(); ctx.arc(px, py + bob, r * 0.42, 0.15 * Math.PI, 0.85 * Math.PI); ctx.fill();
    ctx.fillStyle = '#8a8c90';
    ctx.beginPath(); ctx.arc(px, py - r * 0.28 + bob, r * 0.56, Math.PI, 0); ctx.fill();
    ctx.fillRect(px - r * 0.06, py - r * 0.3 + bob, r * 0.12, r * 0.35);
    // a round painted shield with an iron boss
    const sxp = px - r * 0.95, syp = py + r * 0.2 + bob;
    circle(sxp, syp, r * 0.62, '#3a2a1a');
    circle(sxp, syp, r * 0.55, SHIELD_COL[k % SHIELD_COL.length]);
    circle(sxp, syp, r * 0.18, '#9a9aa0');
    // a broad axe over the shoulder
    ctx.strokeStyle = '#6e5236';
    ctx.lineWidth = Math.max(1, r * 0.16);
    ctx.beginPath(); ctx.moveTo(px + r * 0.6, py + r * 0.8 + bob); ctx.lineTo(px + r * 1.0, py - r * 1.1 + bob); ctx.stroke();
    ctx.fillStyle = '#b8bcc4';
    ctx.beginPath();
    ctx.moveTo(px + r * 0.95, py - r * 1.0 + bob);
    ctx.lineTo(px + r * 1.45, py - r * 1.25 + bob);
    ctx.lineTo(px + r * 1.4, py - r * 0.55 + bob);
    ctx.closePath();
    ctx.fill();
    if (loot) circle(px + r * 0.2, py - r * 0.9 + bob, r * 0.45, '#c8a860'); // a sack of plunder
  }
  // the sea road to the colonies over the sea: a dotted line out to the edge of the map, the colony's
  // name where it leaves the map, and ships sailing out with settlers and home with cargo
  const along = (way, f) => {
    let tot = 0;
    for (let i = 1; i < way.length; i++) tot += Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1]);
    let d = f * tot;
    for (let i = 1; i < way.length; i++) {
      const l = Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1]);
      if (d <= l || i === way.length - 1) {
        const u = l ? Math.min(1, d / l) : 0;
        return [way[i - 1][0] + (way[i][0] - way[i - 1][0]) * u, way[i - 1][1] + (way[i][1] - way[i - 1][1]) * u, Math.atan2(way[i][1] - way[i - 1][1], way[i][0] - way[i - 1][0])];
      }
      d -= l;
    }
    return [way[0][0], way[0][1], 0];
  };
  function drawColonies(s, t) {
    if (!snap) return;
    ctx.save();
    // the islands' names, out on the water like on a sea chart
    for (const I of snap.isles || []) {
      const x = sx(I.x), y = sy(I.y - I.r) - 6;
      if (x < -80 || x > W + 80 || y < -20 || y > H + 40) continue;
      ctx.font = `italic 600 ${Math.round(Math.max(11, Math.min(16, s * 1.6)))}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,20,40,0.55)';
      ctx.fillText(I.name, x + 1, y + 1);
      ctx.fillStyle = 'rgba(225,240,255,0.9)';
      ctx.fillText(I.name, x, y);
    }
    if (!snap.colonies) {
      ctx.restore();
      return;
    }
    const seen = new Set();
    for (const k of snap.colonies) {
      const w = k.way, key = w[0].join(',');
      ctx.strokeStyle = k.free ? 'rgba(200,200,200,0.5)' : 'rgba(250,236,190,0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -t * 6;
      ctx.beginPath();
      w.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
      ctx.stroke();
      ctx.setLineDash([]);
      // the label where the road leaves the map (stacked when several share a road)
      const [ex, ey] = w[w.length - 1], n = [...seen].filter((q) => q === key).length;
      seen.add(key);
      const lx = Math.max(70, Math.min(W - 70, sx(ex))), ly = Math.max(20, Math.min(H - 14, sy(ey))) + n * 14;
      ctx.font = '600 11px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(`⛵ ${k.name} · ${k.land} · ${k.pop}${k.free ? ' · free' : ''}`, lx + 1, ly + 1);
      ctx.fillStyle = k.free ? '#cfcfcf' : '#f0e2b8';
      ctx.fillText(`⛵ ${k.name} · ${k.land} · ${k.pop}${k.free ? ' · free' : ''}`, lx, ly);
    }
    for (const [i, v] of (snap.voyages || []).entries()) {
      const f = v.out || v.explore ? v.p : 1 - v.p;
      if (v.p >= 1 && !v.explore) continue;
      if (v.explore && v.p <= 0) continue;
      const [x, y, ang] = along(v.way, v.explore ? v.p : f);
      // the way it has come, for the wake
      let tot = 0;
      for (let q = 1; q < v.way.length; q++) tot += Math.hypot(v.way[q][0] - v.way[q - 1][0], v.way[q][1] - v.way[q - 1][1]);
      const pts = [];
      for (let d = 0; d < 9; d += 0.7) pts.push(along(v.way, Math.max(0, Math.min(1, f + ((v.out ? -1 : 1) * d) / (tot || 1)))));
      if (v.explore && v.mine && s < CLOSE) {
        const lab = v.out ? `${v.lead}'s ship, exploring` : `${v.lead}'s ship, homeward`;
        ctx.font = '600 11px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillText(lab, sx(x) + 1, sy(y) - 15);
        ctx.fillStyle = '#ffe3a8';
        ctx.fillText(lab, sx(x), sy(y) - 16);
      }
      const z = Math.max(1, 15 / (s * BoatArt.KIND.trader.len));
      drawBoat('trader', x, y, v.out ? ang : ang + Math.PI, s, t, { z, v: 0.9, sail: 'plain', good: v.out ? 'food' : 'pots', pts, trav: (v.out ? f : 1 - f) * tot, k: i, crew: [[-0.4, 0.05], [0.36, -0.1]], alpha: 1 - Math.max(0, f - 0.85) / 0.15 });
    }
    ctx.restore();
  }
  // The spirit's own scouts, out past the edge of the known land: their way so far in small footprints over
  // the cloud, and a marker with the name of the one who leads. The places they came home to tell of stand
  // on the map as little cairns until somebody settles there.
  function drawScouts(s, t, a) {
    const far = s < CLOSE;
    ctx.save();
    ctx.textAlign = 'center';
    if (far) for (const [x, y, by] of snap.sites || []) {
      const px = sx(x), py = sy(y), k = Math.max(4, Math.min(7, s * 1.1));
      if (px < -40 || py < -40 || px > W + 40 || py > H + 40) continue;
      ctx.fillStyle = 'rgba(20,16,10,0.4)';
      ctx.beginPath();
      ctx.ellipse(px + k * 0.3, py + k * 0.35, k * 1.25, k * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const [ox, oy, w, col] of [[-0.55, 0, 0.62, '#8f8b80'], [0.55, 0.05, 0.6, '#7f7b72'], [0, -0.1, 0.6, '#a39e92'], [-0.1, -0.65, 0.5, '#b4afa2'], [0.05, -1.1, 0.34, '#c9c4b6']]) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(px + ox * k, py + oy * k, w * k, w * k * 0.68, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (s >= 3.2) {
        ctx.font = 'italic 11px Georgia, serif';
        const lab = `${by}'s find`;
        const box = [px - ctx.measureText(lab).width / 2, py + k, px + ctx.measureText(lab).width / 2, py + k + 14];
        if (labelHit(box)) continue;
        labelBoxes.push(box);
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(lab, px + 1, py + k + 12);
        ctx.fillStyle = '#ece2c6';
        ctx.fillText(lab, px, py + k + 11);
      }
    }
    for (const q of snap.scouts || []) {
      const lead = (snap.people || []).find((p) => p[6] === 'scout' && Math.hypot(p[1] - q.x, p[2] - q.y) < 0.2);
      const at = lead ? personPos(lead[0], a) : q, px = sx(at.x), py = sy(at.y);
      // footprints, left and right of the way they went
      const pts = [...q.track, [at.x, at.y]], gap = Math.max(7, s * 0.9);
      let left = gap, side = 1;
      for (let i = 1; i < pts.length; i++) {
        const x0 = sx(pts[i - 1][0]), y0 = sy(pts[i - 1][1]), dx = sx(pts[i][0]) - x0, dy = sy(pts[i][1]) - y0, l = Math.hypot(dx, dy);
        if (!l) continue;
        for (; left < l; left += gap) {
          const ux = dx / l, uy = dy / l, fx = x0 + ux * left - uy * side * 2.2, fy = y0 + uy * left + ux * side * 2.2, an = Math.atan2(uy, ux);
          for (const [g, col] of [[0.9, 'rgba(255,240,205,0.4)'], [0, '#3c2410']]) {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.ellipse(fx, fy, 2.6 + g, 1.5 + g, an, 0, Math.PI * 2);
            ctx.fill();
          }
          side = -side;
        }
        left -= l;
      }
      if (!far) continue; // close up the scouts themselves are drawn
      for (let k = Math.min(3, q.n) - 1; k >= 0; k--) {
        const x = px + (k - 1) * 5, y = py + (k % 2) * 3;
        ctx.strokeStyle = '#3a2818';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x + 2.6, y + 4);
        ctx.lineTo(x + 3.2, y - 8);
        ctx.stroke();
        circle(x, y, 3.4, '#2a1c10');
        circle(x, y, 2.5, '#e8b45a');
      }
      ctx.font = '600 11px Segoe UI, sans-serif';
      const lab = `${q.lead} ${q.back ? 'coming home' : 'scouting'}`;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillText(lab, px + 1, py - 11);
      ctx.fillStyle = '#ffe3a8';
      ctx.fillText(lab, px, py - 12);
    }
    ctx.restore();
  }
  function drawFleets(s, t, a, close) {
    if (!snap || !snap.fleets || !snap.fleets.length) return;
    ctx.save();
    for (const f of snap.fleets) {
      if (sx(f.x) < -200 || sy(f.y) < -200 || sx(f.x) > W + 200 || sy(f.y) > H + 200) continue;
      const p = Math.min(1, f.p + a / (f.dur || 60));
      // coming in from the open sea, lying on the beach, then rowing away
      const goAt = f.paid ? 0.2 : 0.45;
      const away = f.stage === 0 ? Math.max(0, 1 - p / 0.25) : f.stage === 2 ? Math.max(0, (p - goAt) / (1 - goAt)) : 0;
      const sailing = away > 0.02;
      const z = Math.max(1, 18 / (s * BoatArt.KIND.longship.len));
      f.ships.forEach(([x, y, ang], k) => {
        const d = away * 8;
        const fx = x - Math.cos(ang) * d, fy = y - Math.sin(ang) * d;
        const alpha = f.stage === 2 ? 1 - Math.max(0, away - 0.6) / 0.4 : 1;
        // under sail out at sea, under oars close in; at the beach the sail is down and the men are ashore
        const rowing = sailing && away < 0.35, out = f.stage === 2;
        if (alpha > 0.02) drawBoat('longship', fx, fy, out && sailing ? ang + Math.PI : ang, s, t, { z, v: sailing ? (rowing ? 0.65 : 1) : 0, sail: sailing && !rowing ? 'striped' : null, oars: rowing ? 7 : 0, trav: out ? d : 8 - d, k: k + (f.x | 0), crew: sailing ? [[-0.42, 0], [-0.26, -0.18], [-0.18, 0.2], [-0.1, -0.2], [-0.02, 0.2], [0.14, -0.2], [0.22, 0.16]] : null, alpha });
      });
      if (!close || f.paid) continue;
      // the men: a few figures stand for the whole crew
      const n = Math.min(16, Math.max(3, Math.ceil(f.men / 3)));
      const bx = f.b[0], by = f.b[1], dx = bx - f.x, dy = by - f.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
      for (let k = 0; k < n; k++) {
        const side = (h(k, 31) - 0.5) * 3, lag = h(k, 32) * 0.25;
        let m = -1, loot = false;
        if (f.stage === 0 && p >= 0.25) m = Math.min(1, Math.max(0, (p - 0.25) / 0.75 - lag * (1 - p)));
        else if (f.stage === 2 && p < goAt) {
          m = 1 - Math.min(1, Math.max(0, p / goAt + lag * p * 0.6 - lag * 0.1));
          loot = f.won && k % 2 === 0;
          if (!f.won && h(k, 33) < 0.25) continue; // the dead stay on the beach
        }
        if (f.stage === 1) {
          const an = h(k, 34) * Math.PI * 2 + Math.sin(t * 2 + k) * 0.3, rr = 0.6 + h(k, 35) * 1.4;
          drawRaider(bx + Math.cos(an) * rr + Math.sin(t * 7 + k) * 0.12, by + Math.sin(an) * rr * 0.7, s, t, k, false);
          continue;
        }
        if (m < 0) continue;
        const spread = Math.min(1, m * 4) * side;
        drawRaider(f.x + dx * m + nx * spread, f.y + dy * m + ny * spread, s, t, k, loot);
      }
    }
    ctx.restore();
  }
  // stones the rain has washed clean, and the last tufts of dry grass, where the soil is gone
  function wornStones(g, x0, y0, nw, nh, P) {
    g.save();
    g.translate(-x0 * P, -y0 * P);
    for (let y = y0 - 1; y <= y0 + nh; y++)
      for (let x = x0 - 1; x <= x0 + nw; x++) {
        const l = wornAt(x, y), i = y * world.W + x;
        if (!l || tileAt(x, y) !== T.GRASS || besideWater(x, y)) continue;
        for (let k = 0; k < 3; k++) {
          const j = i * 3 + k, u = h(j, 250), X = (x + h(j, 251)) * P, Y = (y + h(j, 252)) * P;
          if (l < 4 && u < 0.1 + l * 0.13) GroundArt.pebbles(g, X, Y, P, j, 2 + l + ((h(j, 253) * 3) | 0));
          else if (u > (l < 4 ? 0.86 : 0.8)) GroundArt.tuft(g, X, Y, P, j, DUNE_DRY, 0.13 + h(j, 254) * 0.08);
        }
      }
    g.restore();
  }
  const besideWater = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isWater(x + dx, y + dy)) return true;
    return false;
  };
  // Worn-out land: from afar the picture of the whole world; close up, sharp squares over it as they are painted
  // (at most one a frame; until then the far picture stands in)
  function drawErosion(s) {
    if (!wornAny || !wornFar) return;
    paintWornFar();
    const under = snap.season === undefined ? 1 : 1 - seasonAmounts().snow * 0.85; // snow lies over it
    ctx.save();
    ctx.globalAlpha = under;
    ctx.imageSmoothingEnabled = true;
    const want = s * dpr;
    if (want < 9) ctx.drawImage(wornFar, sx(0), sy(0), world.W * s, world.H * s);
    else {
      const P = want < 20 ? 12 : 24, [cx0, cx1, cy0, cy1] = detailRange(s);
      let left = 1;
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) {
          const k = cy * 4096 + cx, x0 = cx * CH, y0 = cy * CH, nw = Math.min(CH, world.W - x0), nh = Math.min(CH, world.H - y0);
          let e = wornSquares.get(k);
          if (!e || e.dirty || e.P !== P) {
            let any = false;
            for (let y = y0 - 2; y < y0 + nh + 2 && !any; y++) for (let x = x0 - 2; x < x0 + nw + 2; x++) if (wornAt(x, y)) { any = true; break; }
            if (!any) wornSquares.set(k, (e = { c: null, P }));
            else if (left > 0) {
              left--;
              const c = document.createElement('canvas');
              c.width = nw * P;
              c.height = nh * P;
              const g = c.getContext('2d');
              g.putImageData(wornImage(g, x0, y0, nw, nh, P), 0, 0);
              if (P >= 24) wornStones(g, x0, y0, nw, nh, P);
              wornSquares.set(k, (e = { c, P }));
            } else groundBusy = true;
          }
          if (e) {
            e.used = detailFrame;
            if (e.c) ctx.drawImage(e.c, sx(x0), sy(y0), nw * s, nh * s);
          } else ctx.drawImage(wornFar, x0 * WPX, y0 * WPX, nw * WPX, nh * WPX, sx(x0), sy(y0), nw * s, nh * s);
        }
      // forget squares not looked at for a while
      if (wornSquares.size > 160) for (const [k, e] of wornSquares) if (e.used < detailFrame - 60) wornSquares.delete(k);
    }
    ctx.restore();
  }

  // ---- traffic: what already moves in the world, drawn moving ----
  // Trade caravans follow a real way over the land (roads and worn tracks first, round woods and
  // across fords and bridges), and take to the water in boats where the way runs over it. The routes
  // are worked out here, only for the map: the simulation never sees them.
  const DAYT = 480; // ticks a day, as in the simulation
  const GOOD_COL = { food: '#d6b25e', wood: '#8a5a2b', tools: '#9aa0a8', hides: '#a8784a', clothes: '#c8574a', pots: '#b0603a', ore: '#6a5a52', stone: '#bab4a6', tin: '#c8ccd2', salt: '#f2efe6', amber: '#e89a2a', dye: '#7a3a8a', horses: '#6a4a30', silver: '#dfe3e8' };
  let gtPrev = 0; // the game tick of the snapshot before this one, to move things smoothly between them
  const gameNow = (a) => (snap ? gtPrev + (snap.tick - gtPrev) * a : 0);
  let techSets = null, techSnap = null;
  function knows(clan, id) {
    if (techSnap !== snap) {
      techSnap = snap;
      techSets = new Map((snap.tech || []).map((v) => [v.clan, new Set(v.known)]));
    }
    const k = techSets.get(clan);
    return !!(k && k.has(id));
  }
  // what a people moves its goods in: 0 on foot, 1 pack beasts, 2 ox carts; on the water 0 raft, 1 dugout, 2 sailing ship
  const landKind = (clan) => (knows(clan, 'carts') || knows(clan, 'wheel') ? 2 : knows(clan, 'husbandry') ? 1 : 0);
  const waterKind = (clan) => (knows(clan, 'sailing') ? 2 : knows(clan, 'canoes') ? 1 : 0);

  let routeCost = null, routeCostAt = -1e9;
  const routes = new Map();
  function buildRouteCost() {
    const WW = world.W, n = WW * world.H, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = world.tiles[i];
      c[i] = v === T.WATER ? -1 : v === T.TREE ? 2.6 : v === T.BUSH ? 1.7 : 1;
      if (c[i] > 0 && wearLvl && wearLvl[i]) c[i] = Math.min(c[i], 1 - 0.12 * wearLvl[i]);
    }
    for (const i of world.fords || []) c[i] = 0.9;
    for (const [x, y] of snap.bridges || []) c[y * WW + x] = 0.6;
    for (const st of snap.settlements) {
      const r = st.road;
      if (!r || !r.pts || !r.f) continue;
      let d = 0;
      for (let k = 0; k + 1 < r.pts.length; k++) {
        const [x1, y1] = r.pts[k], [x2, y2] = r.pts[k + 1], l = Math.hypot(x2 - x1, y2 - y1), m = Math.max(1, Math.ceil(l * 2));
        for (let j = 0; j <= m; j++) {
          const f = (d + (l * j) / m) / (r.len || 1);
          if (f > r.f) break;
          const x = Math.floor(x1 + ((x2 - x1) * j) / m), y = Math.floor(y1 + ((y2 - y1) * j) / m), i = y * WW + x;
          if (c[i] > 0) c[i] = Math.min(c[i], f <= r.p ? 0.4 : 0.55);
        }
        d += l;
      }
    }
    routeCost = c;
    routeCostAt = snap.tick;
  }
  // A* over the tiles, eight ways. Water costs what the people's boats make it cost: for a people
  // with dugouts or sails it is cheaper than the land, as it always was, but loading and unloading at
  // the shore costs something, so goods only take to the water where it saves a good stretch of road
  let heapI = new Int32Array(1 << 14), heapF = new Float32Array(1 << 14);
  function findRoute(ax, ay, bx, by, wc) {
    const WW = world.W, HH = world.H, n = WW * HH, c = routeCost;
    const g = new Float32Array(n).fill(Infinity), came = new Int32Array(n).fill(-1), shut = new Uint8Array(n);
    const s0 = ay * WW + ax, goal = by * WW + bx;
    let hn = 0;
    const push = (i, f) => {
      if (hn >= heapI.length) {
        const a = new Int32Array(heapI.length * 2), b = new Float32Array(heapI.length * 2);
        a.set(heapI);
        b.set(heapF);
        heapI = a;
        heapF = b;
      }
      let k = hn++;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heapF[p] <= f) break;
        heapI[k] = heapI[p];
        heapF[k] = heapF[p];
        k = p;
      }
      heapI[k] = i;
      heapF[k] = f;
    };
    const pop = () => {
      const top = heapI[0], li = heapI[--hn], lf = heapF[hn];
      let k = 0;
      for (;;) {
        let ch = k * 2 + 1;
        if (ch >= hn) break;
        if (ch + 1 < hn && heapF[ch + 1] < heapF[ch]) ch++;
        if (heapF[ch] >= lf) break;
        heapI[k] = heapI[ch];
        heapF[k] = heapF[ch];
        k = ch;
      }
      heapI[k] = li;
      heapF[k] = lf;
      return top;
    };
    const hcost = (i) => Math.hypot((i % WW) - bx, ((i / WW) | 0) - by) * 0.45;
    g[s0] = 0;
    push(s0, hcost(s0));
    let steps = 0;
    while (hn) {
      const i = pop();
      if (shut[i]) continue;
      shut[i] = 1;
      if (i === goal) break;
      if (++steps > 140000) return null;
      const x = i % WW, y = (i / WW) | 0, wetHere = c[i] < 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= WW || ny >= HH) continue;
        const j = ny * WW + nx;
        if (shut[j]) continue;
        const wet = c[j] < 0;
        if (dx && dy && (c[y * WW + nx] < 0) !== (c[ny * WW + x] < 0)) continue; // no cutting a corner of the shore
        let step = (wet ? wc : c[j]) * (dx && dy ? 1.414 : 1);
        if (wet !== wetHere && j !== goal && i !== s0) step += landTileSet.has(wet ? i : j) ? 4 : 8; // easier at a proper landing
        const ng = g[i] + step;
        if (ng < g[j]) {
          g[j] = ng;
          came[j] = i;
          push(j, ng + hcost(j));
        }
      }
    }
    if (came[goal] < 0 && goal !== s0) return null;
    const tiles = [];
    for (let i = goal; i >= 0; i = i === s0 ? -1 : came[i]) tiles.push(i);
    tiles.reverse();
    let pts = tiles.map((i) => [(i % WW) + 0.5, ((i / WW) | 0) + 0.5, c[i] < 0 ? 1 : 0]);
    // smooth the steps into a way that bends, keeping each point on its own side of the shore
    for (let it = 0; it < 3; it++) pts = pts.map((p, k) => (k === 0 || k === pts.length - 1 ? p : [(pts[k - 1][0] + p[0] * 2 + pts[k + 1][0]) / 4, (pts[k - 1][1] + p[1] * 2 + pts[k + 1][1]) / 4, p[2]]));
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    return { pts, cum, len: cum[cum.length - 1] || 0.01 };
  }
  // a point a distance d along a route, which way it faces there, and whether it is on the water
  function onRoute(r, d) {
    const { pts, cum } = r;
    d = Math.max(0, Math.min(r.len, d));
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= d) lo = m;
      else hi = m;
    }
    const l = cum[hi] - cum[lo] || 1, u = (d - cum[lo]) / l, A = pts[lo], B = pts[hi];
    return [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, Math.atan2(B[1] - A[1], B[0] - A[0]), u < 0.5 ? A[2] : B[2]];
  }
  let routeBudget = 0;
  function routeFor(A, B) {
    const wc = [6, 0.7, 0.35][Math.max(waterKind(A.clan), waterKind(B.clan))];
    const key = `${A.id}|${B.id}|${wc}`;
    const old = routes.get(key);
    if (old && (snap.tick - old.at < DAYT * 6 || routeBudget <= 0)) return old.r;
    if (routeBudget <= 0) return null;
    routeBudget--;
    if (!routeCost || snap.tick - routeCostAt > DAYT * 2 || snap.tick < routeCostAt) buildRouteCost();
    const W2 = world.W, H2 = world.H, cl = (v, m) => Math.max(0, Math.min(m - 1, Math.floor(v)));
    const r = findRoute(cl(A.x, W2), cl(A.y, H2), cl(B.x, W2), cl(B.y, H2), wc);
    routes.set(key, { r, at: snap.tick });
    if (routes.size > 400) routes.delete(routes.keys().next().value);
    return r;
  }
  // when each pair last traded, held steady between snapshots (the snapshot rounds the age)
  const tradeT0 = new Map();
  function noteTrades(sn) {
    const keep = new Set();
    for (const [a, b, , , age] of sn.trades || []) {
      const k = `${a}|${b}`, t0 = sn.tick - Math.round(age * DAYT), was = tradeT0.get(k);
      if (was === undefined || Math.abs(was - t0) > 8) tradeT0.set(k, t0);
      keep.add(k);
    }
    for (const k of tradeT0.keys()) if (!keep.has(k)) tradeT0.delete(k);
  }

  // one vehicle on the land with its load, at screen px,py facing ang; L is pixels per tile
  function drawVehicle(px, py, ang, L, kind, good, t, k, night, simple) {
    const col = GOOD_COL[good] || '#d6b25e';
    if (!L) {
      // from far off: a speck of the load's colour on a dark rim
      circle(px, py, 3, '#2a1c0c');
      circle(px, py, 2, col);
      return;
    }
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    const bob = Math.sin(t * 6 + k) * L * 0.02;
    {
      // a soft shadow, so the train stands off the ground at every zoom
      const [c, n] = good === 'horses' ? [-0.9, 1.3] : kind === 2 ? [0.15, 0.8] : kind === 1 ? [-0.1, 0.8] : [-0.45, 0.65];
      ctx.fillStyle = simple ? 'rgba(20,12,4,0.45)' : 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.ellipse(L * (c + 0.05), L * 0.06, L * n, L * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (good === 'horses') {
      // a string of horses led on a rope
      ctx.strokeStyle = '#c8b088';
      ctx.lineWidth = Math.max(0.6, L * 0.02);
      ctx.beginPath();
      ctx.moveTo(L * 0.6, 0);
      ctx.lineTo(-L * 1.7, 0);
      ctx.stroke();
      for (let j = 0; j < 3; j++) drawAnimal('horse', { coat: j + k }, -j * L * 0.98 - L * 0.16, 0, L * 0.62, 0, { moving: true, clock: t * 0.7 + j * 0.31 + k, flat: true });
      circle(L * 0.55, 0, L * 0.12, '#8a5a3a');
      ctx.restore();
      return;
    }
    if (kind === 2) {
      // an ox in the shafts, and the cart behind with its load heaped on it
      drawAnimal('cow', { coat: k % 5, male: true }, L * 0.52, 0, L * 0.85, 0, { moving: true, clock: t * 0.7 + k, flat: true });
      ctx.fillStyle = '#2e2216'; // wheels, seen edge on from above
      ctx.fillRect(-L * 0.3, -L * 0.3, L * 0.34, L * 0.07);
      ctx.fillRect(-L * 0.3, L * 0.23, L * 0.34, L * 0.07);
      ctx.fillStyle = '#8a6438';
      ctx.fillRect(-L * 0.55, -L * 0.23, L * 0.75, L * 0.46);
      ctx.fillStyle = col;
      if (simple) ctx.fillRect(-L * 0.48, -L * 0.17, L * 0.6, L * 0.34);
      else loadHeap(good, -L * 0.18, 0, L, col);
      if (!simple) {
        ctx.strokeStyle = '#5a4228';
        ctx.lineWidth = Math.max(1, L * 0.04);
        ctx.beginPath();
        ctx.moveTo(L * 0.2, -L * 0.1);
        ctx.lineTo(L * 0.4, -L * 0.05);
        ctx.moveTo(L * 0.2, L * 0.1);
        ctx.lineTo(L * 0.4, L * 0.05);
        ctx.stroke();
        walker(L * 0.45, L * 0.32 + bob, L, k); // the drover walks at the ox's head
      }
    } else if (kind === 1) {
      // pack beasts in file, a pannier hanging each side, and the drover ahead
      for (let j = 0; j < 2; j++) drawAnimal('donkey', { coat: k + j, pack: col }, -j * L * 0.86, 0, L * 0.9, 0, { moving: true, clock: t * 0.8 + j * 0.4 + k, flat: true });
      if (!simple) walker(L * 0.78, 0, L, k);
    } else {
      // carriers in file, each bent under a load on the back
      for (let j = 0; j < 3; j++) {
        const x = -j * L * 0.45, b = Math.sin(t * 9 + j * 2 + k) * L * 0.03;
        ctx.fillStyle = col;
        ctx.fillRect(x - L * 0.22, -L * 0.12 + b, L * 0.2, L * 0.24);
        walker(x, b, L, k + j);
      }
    }
    if (night && !simple) {
      circle(L * 0.85, 0, L * 0.35, 'rgba(255,190,90,0.18)');
      circle(L * 0.85, 0, L * 0.07, '#ffd890');
    }
    ctx.restore();
  }
  function walker(x, y, L, k) {
    circle(x, y, L * 0.12, CLOTH[k % CLOTH.length]);
    circle(x, y, L * 0.065, SKIN[k % SKIN.length]);
  }
  // the load heaped on a cart, so the goods can be told apart up close
  function loadHeap(good, x, y, L, col) {
    ctx.fillStyle = col;
    if (good === 'wood') {
      ctx.strokeStyle = '#5a3a1a';
      ctx.lineWidth = Math.max(1, L * 0.09);
      ctx.lineCap = 'round';
      for (let j = 0; j < 3; j++) {
        ctx.strokeStyle = j % 2 ? '#8a5a2b' : '#6e4520';
        ctx.beginPath();
        ctx.moveTo(x - L * 0.32, y - L * 0.12 + j * L * 0.12);
        ctx.lineTo(x + L * 0.3, y - L * 0.12 + j * L * 0.12);
        ctx.stroke();
      }
    } else if (good === 'stone' || good === 'ore' || good === 'tin') {
      for (let j = 0; j < 4; j++) {
        ctx.fillStyle = j % 2 ? col : '#8a8478';
        ctx.fillRect(x - L * 0.3 + (j % 2) * L * 0.3, y - L * 0.16 + (j >> 1) * L * 0.17, L * 0.27, L * 0.15);
      }
    } else if (good === 'pots' || good === 'salt' || good === 'amber') {
      for (let j = 0; j < 6; j++) circle(x - L * 0.22 + (j % 3) * L * 0.22, y - L * 0.08 + (j >> 1 & 1) * L * 0.16, L * 0.09, col);
    } else if (good === 'clothes' || good === 'dye' || good === 'hides') {
      for (let j = 0; j < 3; j++) {
        ctx.fillStyle = j === 1 ? '#e8dcc0' : col;
        ctx.fillRect(x - L * 0.32, y - L * 0.16 + j * L * 0.11, L * 0.64, L * 0.09);
      }
    } else {
      // sacks: grain, meal, dried meat and fish
      for (let j = 0; j < 4; j++) {
        ctx.fillStyle = j % 2 ? col : '#c8a860';
        ctx.beginPath();
        ctx.ellipse(x - L * 0.18 + (j % 2) * L * 0.34, y - L * 0.09 + (j >> 1) * L * 0.18, L * 0.15, L * 0.1, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  let seenTrains = [];
  // goods sent on trust have nothing coming back for them yet
  const tradeWord = (ga, gb) => (ga === 'favours' ? `${gb} on trust` : gb === 'favours' ? `${ga} on trust` : `${ga} ⇄ ${gb}`);
  // the stretches of a route that run over water, as distances along it
  function wetRuns(r) {
    if (r.runs) return r.runs;
    r.runs = [];
    let from = -1;
    for (let k = 0; k <= r.pts.length; k++) {
      const wet = k < r.pts.length && r.pts[k][2];
      if (wet && from < 0) from = k;
      if (!wet && from >= 0) {
        r.runs.push([r.cum[from], r.cum[k - 1]]);
        from = -1;
      }
    }
    return r.runs;
  }
  // a trading boat on a route, at distance at along it, going on (way 1) or coming back (-1). It lies at the
  // shore while the goods are carried over the last of the beach, and keeps to its right when boats meet.
  function drawTradeBoat(r, at, way, kind, good, s, t, k, alpha, flag) {
    const name = ['raft', 'canoe', 'trader'][kind], K = BoatArt.KIND[name];
    const run = wetRuns(r).find(([a, b]) => at >= a - 0.8 && at <= b + 0.8);
    let d = at, v = [0.35, 0.6, 1][kind], start = at;
    if (run) {
      const m = Math.min(K.len * 0.5, (run[1] - run[0]) / 2.5), lo = run[0] + m, hi = run[1] - m, end = way > 0 ? hi : lo;
      d = Math.max(lo, Math.min(hi, at));
      start = way > 0 ? run[0] : run[1];
      if (d !== at) v = 0;
      else v *= Math.min(1, 0.25 + Math.abs(end - d) / 2, 0.25 + Math.abs(d - (way > 0 ? lo : hi)) / 2);
    }
    const [x, y, a0] = onRoute(r, d);
    // turned the way the route bends under the whole hull
    const p = onRoute(r, d + way * K.len * 0.35), q = onRoute(r, d - way * K.len * 0.35);
    const ang = Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.2 ? Math.atan2(p[1] - q[1], p[0] - q[0]) : way > 0 ? a0 : a0 + Math.PI;
    // kept to the right of the way, and off the shore into the deeper water
    const nx = -Math.sin(ang), ny = Math.cos(ang);
    const room = [1.15, 0.7, 0.35].find((o) => shoreD(x + nx * o, y + ny * o) > K.beam * 0.5 + 0.1) || 0;
    const off = (wx, wy) => {
      wx += nx * room;
      wy += ny * room;
      for (let k = 0; k < 3; k++) {
        const e = shoreD(wx, wy), [gx, gy] = shoreDir(wx, wy);
        const want = 1.4 + 1.5 * Math.max(0, gx * nx + gy * ny); // the one with the open water on its right stands further out
        if (e > want) break;
        wx += gx * (want - e) * 0.35;
        wy += gy * (want - e) * 0.35;
      }
      return [wx, wy];
    };
    const pts = [];
    if (v > 0) for (let b = 0; b < K.beam * 6.5; b += 0.6) {
      const e = d - way * b;
      if ((way > 0 && e < start) || (way < 0 && e > start)) break;
      const w = onRoute(r, e);
      pts.push(off(w[0], w[1]));
    }
    const [bx, by] = off(x, y);
    const z = Math.max(1, (s < midAt() ? 17 : 14) / (s * K.len));
    const crew = kind === 2 ? [[-0.4, 0.12], [0.32, -0.16]] : kind === 1 ? [[-0.36, 0], [0.36, 0]] : [[0.32, 0.1], [-0.36, -0.1]];
    drawBoat(name, bx, by, ang, s, t, { z, v, good, sail: kind === 2 && v > 0 ? 'plain' : null, bare: kind !== 2, oars: v > 0 && kind < 2 ? (kind ? 2 : 1) : 0, pts, trav: Math.abs(d - start), k, crew, alpha: Math.max(0, alpha), flag });
  }
  // the caravans themselves: each trade sends one train each way, setting out when the deal was struck
  function drawCaravans(s, t, a) {
    if (!snap.trades || !snap.trades.length) return;
    const now = gameNow(a), byId = new Map(snap.settlements.map((st) => [st.id, st]));
    const pad = 60, simple = s < CLOSE * 0.6;
    // drawn larger than life, like the people, so a cart reads as a cart: from the world view only a speck
    const L = !simple ? s * 1.7 : s >= midAt() * 0.85 ? Math.max(16, s * 2.2) : 0;
    seenTrains = [];
    ctx.save();
    for (const [ia, ib, ga, gb] of snap.trades) {
      const A = byId.get(ia), B = byId.get(ib);
      if (!A || !B || !A.pop || !B.pop) continue;
      const r = routeFor(A, B);
      if (!r) continue;
      const t0 = tradeT0.get(`${ia}|${ib}`);
      if (t0 === undefined) continue;
      const dur = Math.min(DAYT * 1.6, Math.max(DAYT * 0.3, r.len / 0.16));
      for (let dir = 0; dir < 2; dir++) {
        const from = dir ? B : A, good = dir ? gb : ga;
        if (good === 'favours') continue;
        const n = 1 + (from.pop >= 80 ? 1 : 0) + (from.pop >= 250 ? 1 : 0);
        for (let k = 0; k < n; k++) {
          const u = (now - t0) / dur - (k * 2.4) / r.len;
          if (u < 0 || u > 1) continue;
          const at = dir ? (1 - u) * r.len : u * r.len, [x, y, ang, wet] = onRoute(r, at);
          if (!onMap(x, y)) continue;
          if (wet) {
            // one ship holds what two carts do
            if (k !== 1 || waterKind(from.clan) !== 2) drawTradeBoat(r, at, dir ? -1 : 1, waterKind(from.clan), good, s, t, ia * 7 + ib * 3 + dir * 11 + k, Math.min(1, u * r.len, (1 - u) * r.len), clanColor(from.clan));
            seenTrains.push([+x.toFixed(1), +y.toFixed(1), wet, good]);
            continue;
          }
          seenTrains.push([+x.toFixed(1), +y.toFixed(1), wet, good]);
          const px = sx(x), py = sy(y);
          if (px < -pad || py < -pad || px > W + pad || py > H + pad) continue;
          // out of the gate and in at the other end: fade in and out over the last tile or two
          const end = Math.min(u * r.len, (1 - u) * r.len);
          ctx.globalAlpha = Math.max(0, Math.min(1, (end - 0.5) / 1.5));
          if (ctx.globalAlpha <= 0) continue;
          drawVehicle(px, py, dir ? ang + Math.PI : ang, L, landKind(from.clan), good, t, ia * 7 + ib * 3 + dir * 11 + k, snap.night, simple);
        }
      }
    }
    ctx.restore();
  }

  // an army or a war band on the march, seen from afar: ranks of spears behind a banner in the
  // people's colour, the dust it raises, and where it is going
  const raidWas = new Map();
  function noteRaids(sn) {
    const keep = new Set();
    for (const r of sn.raids || []) {
      if (r[4] == null) continue;
      const k = `${r[0]}|${r[1]}`, was = raidWas.get(k);
      keep.add(k);
      if (!was) raidWas.set(k, { x: r[4], y: r[5], px: r[4], py: r[5], ang: null });
      else if (Math.hypot(r[4] - was.x, r[5] - was.y) > 0.02) raidWas.set(k, { x: r[4], y: r[5], px: was.x, py: was.y, ang: Math.atan2(r[5] - was.y, r[4] - was.x) });
    }
    for (const k of raidWas.keys()) if (!keep.has(k)) raidWas.delete(k);
  }
  // one man of a host seen from afar, facing +x: his colour, his head, and his spear if he is in front
  function rankMan(x, y, sp, col, front) {
    if (front) {
      ctx.strokeStyle = 'rgba(30,20,12,0.8)';
      ctx.lineWidth = Math.max(1, sp * 0.16);
      ctx.beginPath(); ctx.moveTo(x, y - sp * 0.22); ctx.lineTo(x + sp * 1.05, y - sp * 0.22); ctx.stroke();
      ctx.strokeStyle = '#dfe3e2';
      ctx.lineWidth = Math.max(0.8, sp * 0.13);
      ctx.beginPath(); ctx.moveTo(x + sp * 0.8, y - sp * 0.22); ctx.lineTo(x + sp * 1.1, y - sp * 0.22); ctx.stroke();
    }
    circle(x, y, sp * 0.46, '#1e1610');
    circle(x, y, sp * 0.36, col);
    circle(x + sp * 0.04, y, sp * 0.17, '#caa27c');
  }
  function drawColumns(s, t, a) {
    if (!snap.raids || !snap.raids.length) return;
    const byId = new Map(snap.settlements.map((st) => [st.id, st])), colOf = new Map((snap.clans || []).map((c) => [c.id, c.color]));
    ctx.save();
    for (const r of snap.raids) {
      const [ia, ib, , kind, cx, cy, n, clan] = r;
      if (cx == null || !n || kind === 2 || r[2]) continue; // at a siege the camp round the walls shows them, in a battle their ranks
      const B = byId.get(ib), w = raidWas.get(`${ia}|${ib}`);
      if (!B) continue;
      const x = w ? w.px + (w.x - w.px) * a : cx, y = w ? w.py + (w.y - w.py) * a : cy;
      const ang = w && w.ang != null ? w.ang : Math.atan2(B.y - y, B.x - x);
      const px = sx(x), py = sy(y);
      if (px < -80 || py < -80 || px > W + 80 || py > H + 80 || !onMap(x, y)) continue;
      const army = kind === 1, men = Math.min(army ? 36 : 12, n), wide = army ? (men > 18 ? 4 : 3) : 2;
      const sp = Math.max(4.6, s * 0.55), rows = Math.ceil(men / wide);
      ctx.translate(px, py);
      ctx.rotate(ang);
      // dust raised on the march
      for (let j = 0; j < 4; j++) circle(-rows * sp - j * sp * 1.3 + Math.sin(t + j) * sp * 0.3, (h(j, ia) - 0.5) * wide * sp, sp * (1.6 + j * 0.5), `rgba(190,170,135,${0.16 - j * 0.03})`);
      for (let m = 0; m < men; m++) {
        const row = Math.floor(m / wide), file = m % wide, step = Math.sin(t * 8 + row * 1.7) * sp * 0.12;
        const fx = -row * sp + step, fy = (file - (wide - 1) / 2) * sp;
        rankMan(fx, fy, sp, colOf.get(clan) || '#c0302a', row === 0 || !(m % 3));
      }
      // the banner at the head
      const col = colOf.get(clan) || '#c0302a', bh = Math.max(15, sp * 3);
      ctx.rotate(-ang);
      const hx = Math.cos(ang) * sp * 1.1, hy = Math.sin(ang) * sp * 1.1;
      WarArt.standard(ctx, hx, hy, bh * (army ? 1.25 : 1), WarArt.arms(clan || 1, col), t, ia, army ? 'banner' : 'pennon');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (army && s < CLOSE * 0.6) {
        ctx.font = '600 10px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        const lab = `${n} men`;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(lab, px + 1, py + wide * sp * 0.5 + 13);
        ctx.fillStyle = '#f4d0c0';
        ctx.fillText(lab, px, py + wide * sp * 0.5 + 12);
      }
    }
    ctx.restore();
  }

  // herds on the move: when a place's flocks go up to the summer pasture or come down again (or
  // move to fresh grass) they are driven along in a straggling line, not moved in a blink
  const pastureWas = new Map(), drives = new Map();
  function noteDrives(sn) {
    for (const st of sn.settlements) {
      if (!st.pop || !st.herd || !st.pasture) {
        pastureWas.delete(st.id);
        continue;
      }
      const was = pastureWas.get(st.id), x = st.pasture.x, y = st.pasture.y;
      if (was && Math.hypot(x - was.x, y - was.y) >= 3) {
        const prev = drives.get(st.id), d = Math.hypot(x - was.x, y - was.y);
        // if the herd was still on the road, it goes on from where it had got to
        let fx = was.x, fy = was.y;
        if (prev && sn.tick - prev.t0 < prev.dur) {
          const p = (sn.tick - prev.t0) / prev.dur;
          fx = prev.fx + (prev.tx - prev.fx) * p;
          fy = prev.fy + (prev.ty - prev.fy) * p;
        }
        drives.set(st.id, { fx, fy, tx: x, ty: y, t0: sn.tick, dur: Math.max(60, Math.min(DAYT * 0.6, d / 0.07)) });
      }
      pastureWas.set(st.id, { x, y });
    }
    for (const [id, d] of drives) if (sn.tick - d.t0 > d.dur) drives.delete(id);
  }

  // trade between tribe groups: a dashed caravan route between the two places that traded,
  // with pack trains moving along it and what went each way written beside it
  function drawTrade(s, t, alpha) {
    if (!snap.trades || !snap.trades.length || alpha <= 0) return;
    const byId = new Map(snap.settlements.map((st) => [st.id, st]));
    ctx.save();
    for (const [a, b, ga, gb, age] of snap.trades) {
      const A = byId.get(a), B = byId.get(b);
      if (!A || !B || !A.pop || !B.pop) continue;
      if (!onMap(A.x, A.y) || !onMap(B.x, B.y)) continue;
      const fade = alpha * Math.max(0.25, 1 - age / 2);
      const r = routeFor(A, B);
      if (r) {
        // the way the caravans really go: along the roads and tracks, and over the water where it must
        ctx.globalAlpha = fade * 0.8;
        ctx.lineJoin = 'round';
        for (const [w, col] of [[4, 'rgba(30,20,0,0.45)'], [2, null]]) {
          ctx.lineWidth = w;
          ctx.setLineDash(col ? [] : [6, 5]);
          ctx.lineDashOffset = -t * 6;
          let run = -1;
          for (let k = 0; k < r.pts.length; k++) {
            const [x, y, wet] = r.pts[k];
            if (wet !== run) {
              if (run >= 0) {
                ctx.lineTo(sx(x), sy(y));
                ctx.stroke();
              }
              ctx.strokeStyle = col || (wet ? 'rgba(190,225,255,0.9)' : 'rgba(250,210,100,0.95)');
              ctx.beginPath();
              ctx.moveTo(sx(x), sy(y));
              run = wet;
            } else ctx.lineTo(sx(x), sy(y));
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
        const [lx, ly] = onRoute(r, r.len / 2);
        if (Math.hypot(sx(B.x) - sx(A.x), sy(B.y) - sy(A.y)) > 90) tradeLabels.push([tradeWord(ga, gb), sx(lx), sy(ly), alpha]);
        continue;
      }
      const x1 = sx(A.x), y1 = sy(A.y), x2 = sx(B.x), y2 = sy(B.y);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const cx = mx - ((y2 - y1) / len) * len * 0.18, cy = my + ((x2 - x1) / len) * len * 0.18; // a gentle bow
      const at = (u) => [(1 - u) * (1 - u) * x1 + 2 * (1 - u) * u * cx + u * u * x2, (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * cy + u * u * y2];
      ctx.globalAlpha = fade;
      ctx.strokeStyle = 'rgba(30,20,0,0.55)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cx, cy, x2, y2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(250,210,100,0.95)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -t * 6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cx, cy, x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      // pack trains each way
      for (let k = 0; k < 2; k++) {
        const u = (t * 0.05 + k * 0.5 + a * 0.13) % 1;
        const [px, py] = at(k ? 1 - u : u);
        circle(px, py, 3.2, '#3a2a10');
        circle(px, py, 2.2, k ? '#f6d27a' : '#e8a850');
      }
      // what goes each way: written after the place names, and only where it has room (see drawTradeLabels)
      if (len > 90) {
        const [lx, ly] = at(0.5);
        tradeLabels.push([tradeWord(ga, gb), lx, ly, alpha]);
      }
    }
    ctx.restore();
  }

  const WEAR_W = [0, 0.2, 0.32, 0.48, 0.66]; // track width in tiles by level, from further off
  // how much each level adds over the ones below it (a track worn to level 3 is laid three times over)
  const WEAR_ADD = [0, 0.34, 0.26, 0.28, 0.26];
  function drawLanes(s, fade) {
    const L = fade > 0 && ensureLanes();
    if (!L) return;
    ctx.save();
    ctx.translate(sx(0), sy(0));
    ctx.scale(s, s);
    // in snow the tracks are trodden slush, grey-brown, and the trampled patches are packed snow
    const w = Math.min(1, snowNow * 1.2), col = (a, b) => a.map((v, k) => Math.round(mix(v, b[k], w))).join(',');
    ctx.fillStyle = `rgba(${col([132, 108, 72], [196, 196, 196])},${0.15 * fade})`;
    ctx.fill(L.rim);
    ctx.fillStyle = `rgba(${col([132, 108, 72], [196, 196, 196])},${0.24 * fade})`;
    ctx.fill(L.pads);
    if (s < 9) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let l = 1; l <= 4; l++) {
        ctx.strokeStyle = `rgba(${col([150, 124, 84], [170, 164, 154])},${WEAR_ADD[l] * fade})`;
        ctx.lineWidth = Math.max(1 / s, WEAR_W[l]);
        ctx.stroke(L.level[l].mid);
      }
    } else {
      const tex = w < 0.5 ? roadPattern('dirt', s, true) : null;
      for (let l = 1; l <= 4; l++) {
        ctx.fillStyle = `rgba(${col([104, 82, 52], [150, 146, 140])},${WEAR_ADD[l] * 0.6 * fade})`;
        ctx.fill(L.level[l].edge);
      }
      for (let l = 1; l <= 4; l++) {
        ctx.globalAlpha = Math.min(1, WEAR_ADD[l] * 1.25) * fade;
        ctx.fillStyle = tex || `rgb(${col([168, 140, 98], [176, 170, 160])})`;
        ctx.fill(L.level[l].top);
      }
    }
    ctx.restore();
  }

  const FLECK = { sheep: '#eee8da', goat: '#a8825a', pig: '#c09078', cow: '#7a5a3a', horse: '#5e4028' };
  // which beasts a place keeps, as shares of its herd (the counts come from the world: goats, sheep,
  // cattle, pigs); the herders of the steppe have horses among theirs
  function flockMix(st) {
    const [goat, sheep, cow, pig] = st.beasts || [1, 0, 0, 0], n = goat + sheep + cow + pig || 1, k = st.steppe ? 0.75 : 1;
    const mix = [['sheep', (k * sheep) / n], ['cow', (k * cow) / n], ['goat', (k * goat) / n], ['pig', (k * pig) / n]].filter((m) => m[1] > 0);
    if (st.steppe) mix.push(['horse', 0.25]);
    return mix.length ? mix : [['goat', 1]];
  }
  function mixAt(mix, u) {
    for (const [kind, share] of mix) if ((u -= share) < 0) return kind;
    return mix[0][0];
  }
  // a place's cattle and pigs are mostly of one breed; in a flock of sheep the odd one is black or brown
  function coatOf(kind, place, id) {
    if (kind === 'sheep') return h(id, 88) < 0.07 ? 3 + (id & 1) : Math.floor(h(id, 89) * 3);
    if (kind === 'cow' || kind === 'pig') return (place + (h(id, 88) < 0.3 ? 1 + (id & 1) : 0)) % 5;
    return Math.floor(h(id, 89) * 5);
  }
  // where the kth beast of a herd stands, inside a circle of radius 1: each keeps its distance from those
  // before it, so they do not stand on top of one another
  // ok(x, y): whether a beast can stand there; when the circle has no room it looks a little outside it
  const scatters = new Map();
  function scatter(id, k, key = id, ok = null) {
    let P = scatters.get(key);
    if (!P) {
      if (scatters.size > 300) scatters.clear();
      scatters.set(key, (P = []));
    }
    while (P.length <= k) {
      let best = null, far = -1;
      for (let q = 0; q < (best ? 10 : 40); q++) {
        const i = id * 1009 + P.length * 41 + q, a = h(i, 81) * Math.PI * 2, d = Math.sqrt(h(i, 83)) * (1 + Math.max(0, q - 10) * 0.03), x = Math.cos(a) * d, y = Math.sin(a) * d;
        if (ok && !ok(x, y)) continue;
        let near = 9;
        for (const p of P) if (p) near = Math.min(near, (p[0] - x) ** 2 + (p[1] - y) ** 2);
        if (near > far) { far = near; best = [x, y]; }
      }
      P.push(best);
    }
    return P[k];
  }
  // where the kth beast of a flock grazes, in tiles from the middle of the pasture: on dry open ground, off the
  // fields and clear of the houses; null if there is no room for it
  // a big herd spreads over more of the grass
  const flockWide = (st) => Math.round(10 * Math.max(1, Math.sqrt(st.herd / 32))) / 10;
  function flockSpot(st, k) {
    const wide = flockWide(st), cx = st.pasture.x + 0.5, cy = st.pasture.y + 0.5, key = `${st.id}|${cx}|${cy}|${wide}|${snap.buildings.length}`;
    let near = null;
    return scatter(st.id, k, key, (u, v) => {
      const x = cx + u * 3.1 * wide, y = cy + v * 2.5 * wide, q = tileAt(Math.floor(x), Math.floor(y));
      if (q !== T.GRASS && q !== T.BUSH && q !== T.SAND) return false;
      near = near || snap.buildings.filter((b) => Math.abs(b.x - cx) < 8 && Math.abs(b.y - cy) < 8);
      return !near.some((b) => Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y) < (b.kind === 'hut' ? 0.95 : 1.6));
    });
  }
  // flocks grazing on each settlement's pasture, drifting slowly
  function drawFlocks(s, t, far) {
    if (far >= 1) return;
    for (const st of snap.settlements) {
      if ((!st.herd && !st.herdIll) || !st.pasture || !st.pop) continue;
      let px = st.pasture.x + 0.5, py = st.pasture.y + 0.5;
      // on the drove road: the flock strung out behind the herder, and spreading out again at the end
      const dv = drives.get(st.id), now = gameNow(Math.min(1, (performance.now() - snapAt) / 250));
      let mv = 0, dx = 0, dy = 0, ln = 0;
      if (dv && now - dv.t0 < dv.dur) {
        const p = Math.max(0, (now - dv.t0) / dv.dur), e = p * p * (3 - 2 * p);
        px = dv.fx + 0.5 + (dv.tx - dv.fx) * e;
        py = dv.fy + 0.5 + (dv.ty - dv.fy) * e;
        ln = Math.hypot(dv.tx - dv.fx, dv.ty - dv.fy) || 1;
        dx = (dv.tx - dv.fx) / ln;
        dy = (dv.ty - dv.fy) / ln;
        mv = Math.min(1, p * 8, (1 - p) * 8);
      }
      if (sx(px) < -s * 12 || sy(py) < -s * 12 || sx(px) > W + s * 12 || sy(py) > H + s * 12) continue;
      if (mv > 0) {
        // the herder ahead with a staff, and the dog working the back of the flock
        const hx = sx(px + dx * 1.2), hy = sy(py + dy * 1.2), tail = Math.min(12, 2 + st.herd * 0.12);
        if (s >= CLOSE * 0.6) {
          circle(hx, hy, s * 0.36, '#c9a640');
          circle(hx, hy - s * 0.05, s * 0.2, SKIN[st.id % SKIN.length]);
          ctx.strokeStyle = '#6e5236';
          ctx.lineWidth = Math.max(1, s * 0.06);
          ctx.beginPath();
          ctx.moveTo(hx + s * 0.4, hy + s * 0.4);
          ctx.lineTo(hx + s * 0.4, hy - s * 0.7);
          ctx.stroke();
          const dgx = sx(px - dx * tail + Math.sin(t * 3) * 0.8 * -dy), dgy = sy(py - dy * tail + Math.sin(t * 3) * 0.8 * dx);
          drawAnimal('dog', { coat: st.id & 1 }, dgx, dgy, s, Math.atan2(dy, dx) + Math.cos(t * 3) * 0.6, { moving: true, clock: t * 0.7 });
        } else {
          ctx.fillStyle = '#c9a640';
          ctx.fillRect(hx - 1.5, hy - 1.5, 3, 3);
        }
      }
      const mix = flockMix(st), wide = flockWide(st), young = snap.season === 0 || snap.season === 1;
      for (let k = 0; k < st.herd; k++) {
        const idk = st.id * 97 + k, kind = mixAt(mix, h(idk, 90)), spot = flockSpot(st, k) || (mv > 0 ? [0, 0] : null);
        if (!spot) continue;
        const [u, v] = spot;
        let ox = u * 3.1 * wide + Math.sin(t * 0.11 + k * 1.9) * 0.12, oy = v * 2.5 * wide + Math.cos(t * 0.09 + k * 2.7) * 0.1;
        if (mv > 0) {
          // strung out along the way: each beast its own distance back, wandering a little either side
          const back = h(idk, 84) * Math.min(12, 2 + st.herd * 0.12), side = (h(idk, 85) - 0.5) * 2.2 + Math.sin(t * 1.3 + k) * 0.15;
          ox += (-dx * back - dy * side - ox) * mv;
          oy += (-dy * back + dx * side - oy) * mv;
        }
        const x = sx(px + ox), y = sy(py + oy);
        if (s < CLOSE * 0.6) {
          ctx.fillStyle = FLECK[kind];
          ctx.fillRect(x - 1, y - 1, 2, 2);
          continue;
        }
        // grazing beasts face this way and that, turning slowly; on the drove road they face along it
        const heading = mv > 0.5 ? Math.atan2(dy, dx) + (h(idk, 86) - 0.5) * 0.5 : h(idk, 87) * Math.PI * 2 + Math.sin(t * 0.07 + k) * 0.8;
        const graze = mv > 0.5 || Math.sin(t * 0.4 + k * 2.3) < -0.3 ? 0 : Math.sin(t * 0.9 + k * 1.3) > 0 ? 1 : -1;
        const calf = young && k % 5 === 4 && kind !== 'horse';
        drawAnimal(kind, { coat: coatOf(kind, st.id, idk), male: !calf && h(idk, 91) < 0.12 }, x, y, s * (calf ? 0.6 : 1), heading, { moving: mv > 0.5, clock: t + k * 0.37, graze });
      }
      if (st.herdIll) drawMurrain(st, px, py, s, t);
    }
  }
  // a cattle plague: dead beasts lying on their sides with their legs stiff, and a pyre of
  // carcasses burning at the edge of the pasture (and the need-fire, where an old faith lit one)
  function drawMurrain(st, px, py, s, t) {
    const ill = st.herdIll, dead = Math.max(2, Math.round(Math.min(18, 3 + 14 * ill.f * ill.p)));
    const kind = ill.k !== 'rot' && knows(st.clan, 'plough') ? 'cow' : knows(st.clan, 'weaving') || knows(st.clan, 'plough') ? 'sheep' : 'goat';
    for (let k = 0; k < dead; k++) {
      const ang = h(st.id * 61 + k, 91) * Math.PI * 2, rad = 0.8 + h(st.id * 61 + k, 92) * 2.8;
      const x = sx(px + Math.cos(ang) * rad), y = sy(py + Math.sin(ang) * rad * 0.8);
      const col = ill.k === 'rot' ? '#cfc6b2' : st.id % 2 ? '#6e5640' : '#8a7a66';
      if (s < CLOSE * 0.6) {
        ctx.fillStyle = col;
        ctx.fillRect(x - 1.5, y - 0.5, 3, 1.5);
        continue;
      }
      drawAnimal(kind, { coat: coatOf(kind, st.id, st.id * 61 + k), frame: 'dead' }, x, y, s, Math.PI + (h(k, 93) - 0.5) * 2, { flat: true });
    }
    // the pyre: smoke from afar, flames close up
    const fx = sx(px + 3.4), fy = sy(py - 1.2), z = Math.max(s, 5);
    if (s >= CLOSE * 0.6) {
      // logs laid crosswise, with a dead beast heaved on top
      ctx.strokeStyle = '#4a3a2c';
      ctx.lineWidth = Math.max(1.5, z * 0.16);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const d = (k - 1.5) * z * 0.28;
        ctx.moveTo(fx - z * 0.9, fy + d * 0.5);
        ctx.lineTo(fx + z * 0.9, fy - d * 0.5);
      }
      ctx.stroke();
      ctx.fillStyle = '#5c4a3a';
      ctx.beginPath();
      ctx.ellipse(fx, fy - z * 0.3, z * 0.55, z * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 5; k++) circle(fx + Math.sin(t * 5 + k * 1.9) * z * 0.45, fy - z * 0.2 - Math.abs(Math.sin(t * 4 + k)) * z * 0.5, z * 0.28, k % 2 ? 'rgba(255,150,40,0.85)' : 'rgba(230,70,20,0.8)');
    }
    for (let k = 0; k < 6; k++) {
      const u = (t * 0.25 + k / 6) % 1;
      circle(fx + u * z * 1.6 + Math.sin(u * 5 + st.id) * z * 0.4, fy - z * 0.6 - u * z * 4.5, z * (0.35 + u * 0.9), `rgba(70,64,58,${0.5 * (1 - u)})`);
    }
    if (st.needFire && s >= CLOSE * 0.6) {
      const nx = sx(st.x + 0.5), ny = sy(st.y + 2.5);
      circle(nx, ny, z * 1.2, 'rgba(255,140,40,0.18)');
      for (let k = 0; k < 6; k++) circle(nx + Math.sin(t * 6 + k) * z * 0.3, ny - Math.abs(Math.sin(t * 5 + k * 2)) * z * 0.7, z * 0.3, k % 2 ? 'rgba(255,220,110,0.9)' : 'rgba(255,120,30,0.85)');
    }
  }

  // a herders' camp: round felt tents in a loose ring, each with its smoke hole, and a horse line
  function drawYurts(s) {
    if (s < 3) return;
    for (const st of snap.settlements) {
      if (!st.steppe || !st.pop) continue;
      const n = Math.min(14, 3 + Math.floor(st.pop / 5));
      if (sx(st.x) < -s * 8 || sy(st.y) < -s * 8 || sx(st.x) > W + s * 8 || sy(st.y) > H + s * 8) continue;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + h(st.id, k) * 0.5, d = 1.6 + h(k, st.id * 3) * 1.4;
        const x = sx(st.x + Math.cos(a) * d), y = sy(st.y + Math.sin(a) * d * 0.85), r = s * (0.42 + 0.12 * h(k, 7));
        circle(x + r * 0.25, y + r * 0.35, r * 1.05, 'rgba(0,0,0,0.25)');
        circle(x, y, r, '#e9e1cf');
        circle(x, y, r * 0.78, '#d8ceb8');
        circle(x, y, r * 0.22, '#5a4a3a');
        if (s >= 8) {
          ctx.strokeStyle = 'rgba(120,60,40,0.7)';
          ctx.lineWidth = Math.max(1, s * 0.05);
          ctx.beginPath();
          ctx.arc(x, y, r * 0.95, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // horses tethered on a line
      if (s >= 6) rect(sx(st.x - 2.5), sy(st.y + 1.98), s * 0.62 * Math.min(6, 1 + Math.floor(st.pop / 10)), Math.max(1, s * 0.05), '#8a6a42');
      if (s >= 6) for (let k = 0; k < Math.min(6, 1 + Math.floor(st.pop / 10)); k++) {
        drawAnimal('horse', { coat: st.id + k, frame: k % 3 === 1 ? 'left' : 0 }, sx(st.x - 2.2 + k * 0.62), sy(st.y + 2.6), s * 0.9, -Math.PI / 2 + (h(st.id, k + 40) - 0.5) * 0.4, { flat: true });
      }
    }
  }

  // the wandering band's past camps, joined by a faint dotted trail
  function drawTrails(s) {
    for (const st of snap.settlements) {
      if (!st.trail || !st.trail.length) continue;
      const pts = [...st.trail, { x: st.x, y: st.y }];
      ctx.save();
      ctx.strokeStyle = 'rgba(240,220,170,0.6)';
      ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.setLineDash([Math.max(2, s * 0.3), Math.max(3, s * 0.5)]);
      ctx.beginPath();
      pts.forEach((p, k) => (k ? ctx.lineTo(sx(p.x), sy(p.y)) : ctx.moveTo(sx(p.x), sy(p.y))));
      ctx.stroke();
      ctx.setLineDash([]);
      st.trail.forEach((p, k) => {
        // an old camp: a dark ring of cold ashes
        ctx.globalAlpha = 0.25 + 0.5 * (k / st.trail.length);
        circle(sx(p.x), sy(p.y), Math.max(1.5, s * 0.35), '#3a3430');
      });
      ctx.restore();
    }
  }

  // Territories split the land: a spot belongs to the settlement it lies deepest inside
  // (reach minus distance), so neighbours share a border instead of overlapping. The places of one people
  // make one land; its border is a smooth line (see FarArt.borders), red against a people it is at war with.
  let terr = null, terrKey = '', terrAt = 0, lands = null, landsVer = 0, reachWob = null;
  function buildTerritories() {
    const reach = (t) => Math.round(radiusOf(t) * 2) / 2; // in half tiles, so a birth or two doesn't move the border
    const live = snap.settlements.filter((t) => t.pop).map((t) => ({ x: t.x, y: t.y, r: reach(t), clan: t.clan }));
    const foes = new Set((snap.wars || []).flatMap(([a, b]) => [`${a},${b}`, `${b},${a}`]));
    const key = live.map((t) => `${t.x},${t.y},${t.r},${t.clan}`).join(';') + '|' + [...foes].join(';');
    if (terr && (key === terrKey || performance.now() - terrAt < 4000)) return;
    terrKey = key;
    terrAt = performance.now();
    landsVer++;
    // out on wide water, not on a river or a pond
    const open = (x, y) => {
      let wet = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) wet += isWater(Math.floor(x) + dx, Math.floor(y) + dy);
      return wet > 14;
    };
    // the reach wobbles with the lie of the land (the same for every place, so shared borders stay put)
    const wob = (x, y) => 1 + (vnoise(x * 0.14, y * 0.14, 301) - 0.5) * 0.35;
    if (!reachWob) reachWob = FarArt.samples(world.W, world.H);
    lands = FarArt.borders(world.W, world.H, live, wob, reachWob, (a, b) => foes.has(`${a},${b}`), open);
    const { w, h: hh, Q, c1, depth } = lands;
    if (!terr || terr.width !== w || terr.height !== hh) {
      terr = document.createElement('canvas');
      terr.width = w;
      terr.height = hh;
    }
    const g = terr.getContext('2d'), img = g.createImageData(w, hh), d = img.data, rgb = new Map();
    for (let py = 0; py < hh; py++) for (let px = 0; px < w; px++) {
      const i = py * w + px, deep = c1[i] ? depth(i) : 0;
      if (deep <= 0) continue;
      let c = rgb.get(c1[i]);
      if (!c) rgb.set(c1[i], (c = hexRgb(clanColor(c1[i]))));
      d[i * 4] = c[0];
      d[i * 4 + 1] = c[1];
      d[i * 4 + 2] = c[2];
      // a band of colour inside the border, fading towards the middle, rather than a flat patch; none on the water
      if (!isWater(Math.floor(px / Q), Math.floor(py / Q))) d[i * 4 + 3] = 255 * (0.07 + 0.3 * Math.exp(-deep / 1.7));
    }
    g.putImageData(img, 0, 0);
  }
  function hexRgb(hex) {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function drawTerritories(s, alpha) {
    buildTerritories();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    const half = 0.5 / lands.Q;
    ctx.drawImage(terr, sx(-half), sy(-half), (lands.w / lands.Q) * s, (lands.h / lands.Q) * s);
    // the lines themselves, a steady width on the screen whatever the zoom
    ctx.translate(sx(0), sy(0));
    ctx.scale(s, s);
    ctx.lineJoin = ctx.lineCap = 'round';
    const px = 1 / s, thick = s > 6 ? 1.25 : 1;
    const each = (kind, wide, a, col) => {
      ctx.lineWidth = wide * thick * px;
      ctx.globalAlpha = alpha * a;
      for (const l of lands.lines) if (l.paths[kind]) {
        ctx.strokeStyle = col || clanColor(l.clan);
        ctx.stroke(l.paths[kind]);
      }
    };
    each(0, 2.6, 0.3, '#1a140c');
    each(1, 3.4, 0.5, '#1a140c');
    each(2, 6, 0.4, '#e0301e');
    each(2, 3.4, 0.6, '#3a0a06');
    each(0, 1.2, 0.75);
    each(1, 1.7, 1);
    each(2, 1.7, 1);
    ctx.restore();
  }

  // a small gold crown, centred on (x, y)
  function drawCrown(x, y, r) {
    ctx.save();
    ctx.fillStyle = '#f2c94c';
    ctx.strokeStyle = 'rgba(60,40,0,0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - r, y + r * 0.6);
    ctx.lineTo(x - r, y - r * 0.4);
    ctx.lineTo(x - r * 0.5, y + r * 0.1);
    ctx.lineTo(x, y - r * 0.8);
    ctx.lineTo(x + r * 0.5, y + r * 0.1);
    ctx.lineTo(x + r, y - r * 0.4);
    ctx.lineTo(x + r, y + r * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  const nameRoom = FarArt.room();
  let labelBoxes = [], farNotes = [], panels = [], panelsAt = 0;
  // the game's own panels lying over the map (the season, a person's card and so on): nothing is written under them
  function panelBoxes() {
    const now = performance.now();
    if (now - panelsAt > 400) {
      panelsAt = now;
      const m = canvas.getBoundingClientRect();
      panels = [...canvas.parentElement.children].filter((e) => e.tagName !== 'CANVAS').map((e) => e.getBoundingClientRect())
        .filter((b) => b.width > 0 && b.height > 0).map((b) => [b.left - m.left - 4, b.top - m.top - 4, b.right - m.left + 4, b.bottom - m.top + 4]);
    }
    return panels.map((b) => b.slice());
  }
  const placeFont = (st) => (st.pop ? { city: '700 13px', town: '600 12.5px' }[st.tier] || '600 11.5px' : 'italic 500 11px') + ' Segoe UI, sans-serif';
  // The places by name. From far off each is a little drawn town on its people's colour; nearer, where the houses
  // themselves can be seen, a shield and the name beside them. Names take whichever side of the place has room,
  // the biggest first; one that finds none is left out until you zoom in.
  function drawLabels(s, alpha, world) {
    ctx.save();
    ctx.globalAlpha = alpha;
    labelBoxes = panelBoxes();
    labelBoxes.push([0, H - 26, 290, H]); // the hint in the corner
    if (world) labelBoxes.push(legendBox());
    nameRoom.start(labelBoxes);
    const order = snap.settlements.filter((st) => onMap(st.x, st.y) && !(world && st.tier === 'camp' && !st.nomad))
      .map((st) => ({ st, x: sx(st.x), y: sy(st.y) })).filter((o) => o.x > -80 && o.y > -60 && o.x < W + 80 && o.y < H + 60)
      .sort((a, b) => (TIER_ICON[b.st.tier] || 0) - (TIER_ICON[a.st.tier] || 0) || b.st.pop - a.st.pop || a.st.id - b.st.id);
    if (world) drawFarPlaces(order, s, alpha);
    else drawNearPlaces(order, s, alpha);
    ctx.restore();
  }
  function drawFarPlaces(order, s, alpha) {
    const t = performance.now() / 1000, snow = snowNow > 0.6 ? 1 : snowNow > 0.25 ? 0.5 : 0;
    for (const o of order) {
      const { st } = o;
      o.pic = FarArt.place({ tier: st.tier, style: st.style, color: clanColor(st.clan), walled: st.wall && st.wall.f >= 0.5 ? (st.style === 'stone' ? 2 : 1) : 0, steppe: st.steppe, snow, night: !!snap.night }, dpr);
    }
    // places too close together step apart a little, the smaller giving way
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
      const a = order[i], b = order[j], dx = b.x - a.x, dy = b.y - a.y, need = (a.pic.half + b.pic.half) * 0.82, d = Math.hypot(dx, dy * 1.5) || 1;
      if (d >= need) continue;
      const push = Math.min(4, (need - d) * 0.6);
      b.x += (dx / d) * push || push;
      b.y += (dy / d) * push;
    }
    for (const o of order) {
      const { st, x, y, pic } = o;
      labelBoxes.push([x - pic.half, y - pic.up - (st.seat ? 11 : 0), x + pic.half, y + pic.down]);
      o.marks = woeMarks(st);
      o.mx = x + pic.half * 0.85;
      o.my = y - pic.up * 0.62;
      if (o.marks.length) labelBoxes.push([o.mx - 7, o.my - 8, o.mx + 7 + (o.marks.length - 1) * 13, o.my + 8]);
    }
    // where the places' own names would like to stand, just below them: a people's name keeps off these if it can
    nameSpots = order.map(({ st, x, y, pic }) => [x - st.name.length * 3.4, y + pic.down, x + st.name.length * 3.4, y + pic.down + 14]);
    planNotes(s, true);
    if (alpha > 0) drawClanNames(s, alpha);
    // the farthest back first, so a nearer place stands in front
    for (const { st, x, y, pic, marks, mx, my } of order.slice().sort((a, b) => a.y - b.y)) {
      ctx.globalAlpha = alpha * (st.pop ? 1 : 0.75);
      const rich = st.woe && st.woe.rich > 0;
      ctx.drawImage(pic.c, x - pic.ax, y - pic.ay, pic.w, pic.h);
      if (rich) {
        // a rich place has a gold rim
        ctx.strokeStyle = '#ffd766';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(x, y, pic.half + 1, pic.down - 1, 0, 0.15, Math.PI - 0.15);
        ctx.stroke();
      }
      if (st.seat) drawCrown(x, y - pic.up - 5, 6); // where the people's crowned ruler lives
      marks.forEach((k, i) => drawWoeMark(k, mx + i * 13, my, 6.5, t));
    }
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    for (const { st, x, y, pic } of order) {
      ctx.font = placeFont(st);
      const tw = ctx.measureText(st.name).width, up = y - pic.up - (st.seat ? 11 : 0), lo = y + pic.down, side = pic.half + 4;
      const at = (cx, base) => [[cx - tw / 2 - 2, base - 11, cx + tw / 2 + 2, base + 3], cx, base];
      const spot = nameRoom.find(st.id, [at(x, lo + 11), at(x, up - 3), at(x + side + tw / 2, y + 3), at(x - side - tw / 2, y + 3), at(x + side * 0.6 + tw / 2, lo + 8), at(x - side * 0.6 - tw / 2, lo + 8), at(x - side * 0.6 - tw / 2, up), at(x + side * 0.6 + tw / 2, up),
        // a little to one side, then a step further off, where it is crowded
        ...[0.22, -0.22, 0.4, -0.4].flatMap((k) => [at(x + tw * k, lo + 11), at(x + tw * k, up - 3)]), ...[0, 0.3, -0.3].flatMap((k) => [at(x + tw * k, lo + 18), at(x + tw * k, up - 10)])]);
      if (spot) FarArt.write(ctx, st.name, spot[1], spot[2], st.pop ? (st.tier === 'village' || st.tier === 'camp' ? '#f1e9d8' : '#ffffff') : '#c2b8a4');
    }
  }
  function drawNearPlaces(order, s, alpha) {
    const t = performance.now() / 1000;
    planNotes(s, false);
    ctx.textAlign = 'left';
    for (const { st, x, y } of order) {
      const marks = woeMarks(st), taker = st.conquered && snap.clans[st.conquered - 1];
      const what = st.pop ? `${st.steppe ? "herders' camp" : st.nomad ? 'wandering band' : st.tier} · ${st.pop}${st.seat ? ` · seat of the ${st.seat}` : ''}` : 'ruins';
      const warn = [taker ? `⚑ taken by the ${taker.name}` : st.raided ? '⚔ raided' : '', st.sick ? st.sick : '', st.herdIll ? `☠ ${st.herdIll.k === 'rot' ? 'the rot' : 'the murrain'} in the herds` : ''].filter(Boolean).join(' · ');
      const nameFont = `${st.pop ? '700' : 'italic 600'} ${st.tier === 'city' ? 15 : 13.5}px Segoe UI, sans-serif`;
      ctx.font = nameFont;
      const nw = ctx.measureText(st.name).width, lead = (st.pop ? 17 : 0) + (st.seat ? 19 : 0);
      ctx.font = '11px Segoe UI, sans-serif';
      const ww = ctx.measureText(what).width, aw = warn ? ctx.measureText(warn).width : 0;
      const top = lead + nw + marks.length * 17 + (marks.length ? 4 : 0);
      const spots = (w, hh) => {
        const r = st.pop ? s * 2.6 + 4 : 9;
        return [[-w / 2, -r - hh], [-w / 2, r], [r * 1.3, -hh / 2], [-r * 1.3 - w, -hh / 2], [r * 0.7, -r - hh * 0.6], [-r * 0.7 - w, -r - hh * 0.6], [r * 0.7, r * 0.6], [-r * 0.7 - w, r * 0.6]].map(([dx, dy]) => [[x + dx - 3, y + dy - 2, x + dx + w + 3, y + dy + hh + 2], x + dx, y + dy]);
      };
      // everything if it fits, else the name alone
      let w = Math.max(top, ww, aw), full = true, spot = nameRoom.find(st.id, spots(w, warn ? 44 : 31));
      if (!spot) {
        w = top;
        full = false;
        spot = nameRoom.find(st.id, spots(w, 17)) || (marks.length || st.seat ? spots(w, 17)[0] : null);
      }
      if (!st.pop) {
        const pic = FarArt.place({ tier: 'ruins', color: '#888888' }, dpr);
        ctx.globalAlpha = alpha * 0.8;
        ctx.drawImage(pic.c, x - pic.ax, y - pic.ay, pic.w, pic.h);
      }
      ctx.globalAlpha = alpha;
      if (!spot) continue;
      let lx = spot[1] + (w - top) / 2;
      const by = spot[2] + 13;
      if (st.pop) {
        FarArt.shield(ctx, lx + 6, by - 4.5, 13, WarArt.arms(st.clan, clanColor(st.clan)), st.woe && st.woe.rich > 0);
        lx += 17;
      }
      if (st.seat) {
        drawCrown(lx + 7, by - 4, 6.5);
        lx += 19;
      }
      ctx.font = nameFont;
      FarArt.write(ctx, st.name, lx, by, st.pop ? '#ffffff' : '#c2b8a4', 3.2);
      marks.forEach((k, i) => drawWoeMark(k, lx + nw + 12 + i * 17, by - 4.5, 7.5, t));
      if (!full) continue;
      ctx.font = '11px Segoe UI, sans-serif';
      FarArt.write(ctx, what, spot[1] + (w - ww) / 2, by + 14, '#e6dcc8', 2.6);
      if (warn) FarArt.write(ctx, warn, spot[1] + (w - aw) / 2, by + 27, '#ffb48a', 2.6);
    }
  }
  // Wars and sieges in words, each in a red tag that keeps clear of the places. Planned before the names, so the
  // names make way for them; drawn after everything (see drawWar).
  function planNotes(s, world) {
    farNotes = [];
    ctx.save();
    ctx.font = '600 11.5px Segoe UI, sans-serif';
    const add = (id, txt, at) => {
      const w = ctx.measureText(txt).width + 18, box = ([x, y]) => [[x - w / 2, y - 10, x + w / 2, y + 10], x, y];
      const spots = at.map(box).filter(([b]) => b[0] > 2 && b[2] < W - 2 && b[1] > 2 && b[3] < H - 2);
      const spot = spots.length && (nameRoom.find(id, spots) || (nameRoom.take(spots[0][0]), spots[0]));
      if (spot) farNotes.push([txt, spot[0], spot[1], spot[2]]);
    };
    for (const [x, y, r, day, , , stores, name] of snap.sieges || []) {
      if (!name) continue;
      const fx = sx(x) - Math.max(24, r * s) * 0.72, fy = sy(y) - Math.max(24, r * s) * 0.72;
      nameRoom.take([fx - 4, fy - 24, fx + 18, fy + 3]); // the besiegers' banner (see drawSieges)
      const px = sx(x), py = sy(y), R = Math.max(26, r * s) + 14, w = 120;
      add(`siege ${name}`, `Siege of ${name}, day ${day}, stores ${Math.round(stores * 100)}%`, [[px, py - R - 8], [px, py + R], [px, py - R - 30], [px, py + R + 22], [px + R + w, py], [px - R - w, py], [px, py - R - 52], [px, py + R + 44]]);
    }
    for (const [ca, cb, goal, , , tx, ty, , , ax, ay] of snap.wars || []) {
      const x1 = sx(ax), y1 = sy(ay), x2 = sx(tx), y2 = sy(ty), at = [];
      for (const dy of [0, -20, 20, -40, 40, -60, 60, -80, 80]) for (const dx of [0, -45, 45, -90, 90]) for (const u of [0.5, 0.35, 0.65]) at.push([x1 + (x2 - x1) * u + dx, y1 + (y2 - y1) * u + dy]);
      at.sort((p, q) => Math.hypot(p[0] - (x1 + x2) / 2, p[1] - (y1 + y2) / 2) - Math.hypot(q[0] - (x1 + x2) / 2, q[1] - (y1 + y2) / 2));
      // far off only who fights whom: the bar over the map says what for
      add(`war ${ca} ${cb}`, `⚔ ${(snap.clans[ca - 1] || {}).name} against ${(snap.clans[cb - 1] || {}).name}${world ? '' : `, ${AIM_LABEL[goal]}`}`, at);
    }
    ctx.restore();
  }
  function drawNotes() {
    ctx.save();
    ctx.font = '600 11.5px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    for (const [txt, b, x, y] of farNotes) {
      ctx.fillStyle = 'rgba(78,18,12,0.9)';
      ctx.strokeStyle = '#d0573c';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(b[0] + 0.5, b[1] + 0.5, b[2] - b[0] - 1, b[3] - b[1] - 1, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffe4d2';
      ctx.fillText(txt, x, y + 4);
    }
    ctx.restore();
  }

  let nameBoxes = [];
  let tradeLabels = [];
  function drawTradeLabels() {
    ctx.save();
    ctx.font = '600 11px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    for (const [txt, lx, ly, a] of tradeLabels) {
      const w = ctx.measureText(txt).width, b = [lx - w / 2 - 3, ly - 17, lx + w / 2 + 3, ly - 1];
      if (labelHit(b)) continue;
      labelBoxes.push(b);
      ctx.globalAlpha = a;
      FarArt.write(ctx, txt, lx, ly - 6, '#f6d27a', 2.6);
    }
    ctx.restore();
    tradeLabels = [];
  }
  // the peoples the map names: those with a place on known land (all of them, in a world from before own maps)
  const metClans = () => {
    const on = new Set(snap.settlements.filter((t) => t.pop && onMap(t.x, t.y)).map((t) => t.clan));
    return snap.clans.filter((c) => c.pop > 0 && on.has(c.id));
  };
  // where the world map's legend sits (see drawLegend), so no name is written under it
  function legendBox() {
    const n = metClans().length, rows = Math.min(n, LEGEND_MAX);
    return [W - 246, 4, W - 4, 36 + rows * 18];
  }
  const labelHit = (b) => !nameRoom.free(b);
  // Each people's name in spaced capitals across its lands, following their lie, clear of its places and of other
  // names. Worked out when the lands or the view change and kept fixed to the ground in between; left out (the
  // list in the corner still has it) where there is no room.
  let peopleNames = [], peopleKey = '', nameSpots = [];
  const PEOPLE_FONT = (z) => `700 ${z}px Georgia, 'Times New Roman', serif`;
  // the boxes a name on an arc takes up, a few letters to a box
  function arcBoxes(x, y, ang, bend, wide, size) {
    const out = [], n = Math.max(3, Math.ceil(wide / (size * 2.2))), ca = Math.cos(ang), sa = Math.sin(ang);
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n - 0.5, lx = u * wide, ly = bend * wide * (u * u - 1 / 12), hw = wide / n / 2 + 2, hh = size * 0.6 + Math.abs(sa) * hw;
      const cx = x + lx * ca - ly * sa, cy = y + lx * sa + ly * ca;
      out.push([cx - hw, cy - hh, cx + hw, cy + hh]);
    }
    return out;
  }
  // a people's painted emblem stands before the first letter of its name, on the same bend
  function badgeSpot(x, y, ang, bend, wide, size) {
    const lx = -wide / 2 - size * 0.95, ly = bend * wide * ((lx / wide) ** 2 - 1 / 12), ca = Math.cos(ang), sa = Math.sin(ang);
    return [x + lx * ca - ly * sa, y + lx * sa + ly * ca, size * 0.62];
  }
  const badgeBox = ([x, y, r]) => [x - r - 2, y - r - 2, x + r + 2, y + r + 2];
  function planPeople(s) {
    const key = [landsVer, Math.round(Math.log(s) * 40), Math.round((cam.x * s) / 40), Math.round((cam.y * s) / 40), W, H, panels.length, snap.season, metClans().length].join('|');
    if (key === peopleKey) return;
    peopleKey = key;
    const was = new Map(peopleNames.map((p) => [p.c.id, p])), BEND = 0.2;
    peopleNames = [];
    const placed = [];
    for (const c of metClans().sort((a, b) => b.pop - a.pop)) {
      const sts = snap.settlements.filter((t) => t.clan === c.id && t.pop && onMap(t.x, t.y));
      if (!sts.length) continue;
      const mx = sts.reduce((n, t) => n + t.x, 0) / sts.length, my = sts.reduce((n, t) => n + t.y, 0) / sts.length;
      let xx = 0, xy = 0, yy = 0;
      for (const t of sts) {
        xx += (t.x - mx) ** 2;
        xy += (t.x - mx) * (t.y - my);
        yy += (t.y - my) ** 2;
      }
      // the way the land runs, never steeper than reads easily
      const lie = sts.length > 1 ? 0.5 * Math.atan2(2 * xy, xx - yy) : 0, ang = Math.abs(lie) < 0.9 ? Math.max(-0.4, Math.min(0.4, lie)) : 0;
      const reach = (Math.sqrt(xx / sts.length) * 2.4 + radiusOf(sts[0]) * 1.6) * s, name = c.name.toUpperCase();
      let best = null;
      for (const size of [22, 18, 15, 12.5]) {
        ctx.font = PEOPLE_FONT(size);
        const gap = size * 0.24, wide = FarArt.arcWide(ctx, name, gap);
        if (size > 12.5 && wide > reach) continue;
        for (const a of ang ? [ang, 0] : [0]) for (let j = -5; j <= 5; j++) for (let i = -4; i <= 4; i++) {
          const x = sx(mx) + i * 20, y = sy(my) + j * 15, bs = arcBoxes(x, y, a, BEND, wide, size);
          if (c.art) bs.push(badgeBox(badgeSpot(x, y, a, BEND, wide, size)));
          let cost = Math.hypot(i * 20, j * 15) + (a === ang ? 0 : 12);
          if (best && cost >= best.cost) continue;
          if (bs.some((b) => b[0] < 4 || b[1] < 4 || b[2] > W - 4 || b[3] > H - 4 || !nameRoom.free(b) || placed.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]))) continue;
          for (const q of nameSpots) if (bs.some((b) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) cost += 30;
          if (best && cost >= best.cost) continue;
          // over its own land rather than a neighbour's
          for (const b of bs) {
            const o = lands ? lands.owner((((b[0] + b[2]) / 2 - W / 2) / s) + cam.x, (((b[1] + b[3]) / 2 - H / 2) / s) + cam.y) : 0;
            cost += (o === c.id ? 0 : o ? 90 : 25) / bs.length;
          }
          const p = was.get(c.id);
          if (p && Math.hypot(sx(p.x) - x, sy(p.y) - y) < 24) cost -= 15; // stay where it was if that is nearly as good
          if (!best || cost < best.cost) best = { cost, c, name, x: (x - W / 2) / s + cam.x, y: (y - H / 2) / s + cam.y, ang: a, size, gap, wide, bs };
        }
        if (best) break;
      }
      if (!best) continue;
      placed.push(...best.bs);
      peopleNames.push(best);
    }
  }
  function drawClanNames(s, alpha) {
    planPeople(s);
    ctx.save();
    ctx.globalAlpha = alpha * 0.95;
    const now = new Map(snap.clans.map((c) => [c.id, c]));
    for (const p of peopleNames) {
      const c = now.get(p.c.id), x = sx(p.x), y = sy(p.y);
      if (!c || !c.pop) continue;
      ctx.font = PEOPLE_FONT(p.size);
      FarArt.stampArc(ctx, p.name, x, y, p.ang, 0.2, p.gap, WarArt.mix(c.color, '#ffffff', 0.3), Math.max(2.6, p.size * 0.2), p.wide, p.size, dpr);
      for (const b of arcBoxes(x, y, p.ang, 0.2, p.wide, p.size)) nameRoom.take(b);
      if (c.art) {
        const spot = badgeSpot(x, y, p.ang, 0.2, p.wide, p.size);
        CultureArt.badge(ctx, c.art, ...spot);
        nameRoom.take(badgeBox(spot));
      }
    }
    ctx.restore();
  }
  // the peoples of the world in the corner, the greatest first, with the signs of how each is ruled
  function drawLegend(alpha) {
    const all = metClans().sort((a, b) => b.pop - a.pop);
    const live = all.length > LEGEND_MAX ? all.slice(0, LEGEND_MAX - 1) : all, more = all.slice(live.length);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(31,27,22,0.88)';
    ctx.strokeStyle = 'rgba(255,236,200,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(W - 239.5, 10.5, 229, 28 + (live.length + (more.length ? 1 : 0)) * 18, 10);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.font = '600 11px Segoe UI, sans-serif';
    ctx.fillStyle = '#9d9282';
    ctx.fillText('PEOPLES', W - 228, 28);
    live.forEach((c, k) => {
      const y = 46 + k * 18;
      FarArt.shield(ctx, W - 221, y - 4, 13, WarArt.arms(c.id, c.color));
      ctx.fillStyle = '#ece4d6';
      ctx.font = `${c.id === snap.mainClan ? '700' : '400'} 12px Segoe UI, sans-serif`;
      ctx.fillText(`${c.name} · ${c.pop} in ${c.settlements}`, W - 208, y);
      if (c.rule) drawRuleSigns(c.rule, W - 58, y - 4, 5.5);
    });
    if (more.length) {
      ctx.fillStyle = '#9d9282';
      ctx.font = '400 12px Segoe UI, sans-serif';
      ctx.fillText(`+ ${more.length} more · ${more.reduce((n, c) => n + c.pop, 0)} people`, W - 208, 46 + live.length * 18);
    }
    ctx.restore();
  }

  // ---------- what a place is suffering, made visible (v0.95) ----------
  // Small round marks beside a place: hunger (an empty bowl, once the stores have run out),
  // unrest (a raised torch, burning and pulsing in a riot), sickness (spots), refugees taken in (an arrow
  // home). They show at every zoom: by the name from afar, over the fire up close.
  function woeMarks(st) {
    const w = st.woe, out = [];
    if (w && w.hungry) out.push('hunger'); // (a dearth shows as the parched land round it)
    if (w && (w.riot || w.unrest >= 45)) out.push(w.riot ? 'riot' : 'unrest');
    if (st.sick) out.push('sick');
    if (w && w.took) out.push('refuge');
    if (w && w.locust) out.push('locust');
    if (w && w.fest) out.push('feast');
    return out;
  }
  const WOE_COL = { hunger: '#b8742a', dearth: '#a08a4a', unrest: '#b8402e', riot: '#e0502a', sick: '#7f9a3a', refuge: '#4a86b8', locust: '#5e5a2a', feast: '#c89a2a' };
  function drawWoeMark(kind, x, y, r, t) {
    ctx.save();
    if (kind === 'riot') r *= 1 + 0.12 * Math.sin(t * 6);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(x + r * 0.12, y + r * 0.15, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = WOE_COL[kind];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,245,225,0.85)';
    ctx.fillStyle = '#fff5e1';
    ctx.lineWidth = Math.max(1, r * 0.16);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (kind === 'hunger' || kind === 'dearth') {
      // an empty bowl
      ctx.arc(x, y - r * 0.1, r * 0.5, 0.15, Math.PI - 0.15);
      ctx.moveTo(x - r * 0.58, y - r * 0.1);
      ctx.lineTo(x + r * 0.58, y - r * 0.1);
      ctx.stroke();
    } else if (kind === 'unrest' || kind === 'riot') {
      // a torch held up: the handle, and its flame
      ctx.moveTo(x - r * 0.25, y + r * 0.55);
      ctx.lineTo(x + r * 0.1, y - r * 0.05);
      ctx.stroke();
      ctx.fillStyle = kind === 'riot' ? '#ffd27a' : '#fff5e1';
      ctx.beginPath();
      ctx.moveTo(x + r * 0.1, y - r * 0.6);
      ctx.quadraticCurveTo(x + r * 0.45, y - r * 0.15, x + r * 0.15, y);
      ctx.quadraticCurveTo(x - r * 0.15, y - r * 0.2, x + r * 0.1, y - r * 0.6);
      ctx.fill();
    } else if (kind === 'sick') {
      // spots
      for (const [dx, dy, k] of [[-0.25, -0.2, 0.2], [0.25, -0.05, 0.16], [-0.05, 0.3, 0.18]]) {
        ctx.beginPath();
        ctx.arc(x + dx * r, y + dy * r, k * r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'locust') {
      // a body and two long legs
      ctx.ellipse(x, y, r * 0.5, r * 0.2, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.05, y + r * 0.05);
      ctx.lineTo(x - r * 0.2, y + r * 0.5);
      ctx.moveTo(x + r * 0.15, y - r * 0.05);
      ctx.lineTo(x + r * 0.35, y + r * 0.45);
      ctx.stroke();
    } else if (kind === 'feast') {
      // a drinking horn raised
      ctx.moveTo(x - r * 0.45, y - r * 0.45);
      ctx.quadraticCurveTo(x - r * 0.2, y + r * 0.5, x + r * 0.45, y + r * 0.3);
      ctx.lineTo(x + r * 0.15, y - r * 0.05);
      ctx.closePath();
      ctx.fill();
    } else if (kind === 'refuge') {
      // an arrow coming in to a roof
      ctx.moveTo(x - r * 0.55, y + r * 0.05);
      ctx.lineTo(x + r * 0.15, y + r * 0.05);
      ctx.moveTo(x - r * 0.1, y - r * 0.25);
      ctx.lineTo(x + r * 0.2, y + r * 0.05);
      ctx.lineTo(x - r * 0.1, y + r * 0.35);
      ctx.moveTo(x + r * 0.45, y - r * 0.45);
      ctx.lineTo(x + r * 0.45, y + r * 0.45);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawWoeRow(st, x, y, r, t) {
    const m = woeMarks(st);
    m.forEach((k, i) => drawWoeMark(k, x + (i - (m.length - 1) / 2) * r * 2.3, y, r, t));
    return m.length;
  }
  // a dearth upon the land: a parched brown wash over its country, fading out at the edge. Painted once
  // (overlay pixels, just the box round the dearths) whenever the dearths or the overlays change.
  let dearthImg = null, dearthKey = '';
  function drawDearths(s) {
    if (!snap.dearths || !snap.dearths.length || !over) return;
    const key = snap.dearths.map((d) => d.join(',')).join(';') + ':' + overAt;
    if (key !== dearthKey) {
      dearthKey = key;
      let x0 = world.W, y0 = world.H, x1 = 0, y1 = 0;
      for (const [x, y, r] of snap.dearths) {
        x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r);
      }
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(world.W, Math.ceil(x1)); y1 = Math.min(world.H, Math.ceil(y1));
      const c = document.createElement('canvas');
      c.width = Math.max(1, (x1 - x0) * SPX);
      c.height = Math.max(1, (y1 - y0) * SPX);
      const g = c.getContext('2d');
      g.drawImage(over.dry.c, x0 * SPX, y0 * SPX, c.width, c.height, 0, 0, c.width, c.height);
      // keep it only inside the dearths, soft at their edges
      const m = document.createElement('canvas');
      m.width = c.width;
      m.height = c.height;
      const mg = m.getContext('2d');
      for (const [x, y, r] of snap.dearths) {
        const cx = (x - x0) * SPX, cy = (y - y0) * SPX, R = r * SPX, gr = mg.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
        gr.addColorStop(0, 'rgba(0,0,0,0.95)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        mg.fillStyle = gr;
        mg.fillRect(cx - R, cy - R, R * 2, R * 2);
      }
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(m, 0, 0);
      dearthImg = { c, x0, y0, w: x1 - x0, h: y1 - y0 };
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // twice over: a dearth is harsher than a dry summer, and should read from across the map
    for (let k = 0; k < 2; k++) ctx.drawImage(dearthImg.c, sx(dearthImg.x0), sy(dearthImg.y0), dearthImg.w * s, dearthImg.h * s);
    ctx.restore();
  }
  // refugees on the road: a pale blue arrow from the place they fled to the place that took them in
  function drawFlights(s, alpha) {
    const byName = new Map(snap.settlements.map((t) => [t.name, t]));
    ctx.save();
    ctx.globalAlpha = alpha * 0.85;
    ctx.strokeStyle = '#8cc4ee';
    ctx.fillStyle = '#8cc4ee';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    for (const st of snap.settlements) {
      const w = st.woe;
      if (!w || !w.took) continue;
      const from = byName.get(w.took[1]);
      if (!from || from === st) continue;
      const ax = sx(from.x), ay = sy(from.y), bx = sx(st.x), by = sy(st.y), L = Math.hypot(bx - ax, by - ay);
      if (L < 20) continue;
      // bowed a little, so two flights along one line stay apart
      const mx = (ax + bx) / 2 - ((by - ay) / L) * L * 0.15, my = (ay + by) / 2 + ((bx - ax) / L) * L * 0.15;
      const ux = (bx - mx) / Math.hypot(bx - mx, by - my), uy = (by - my) / Math.hypot(bx - mx, by - my);
      const ex = bx - ux * 14, ey = by - uy * 14;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(mx, my, ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(ex + ux * 6, ey + uy * 6);
      ctx.lineTo(ex - ux * 4 - uy * 5, ey - uy * 4 + ux * 5);
      ctx.lineTo(ex - ux * 4 + uy * 5, ey - uy * 4 - ux * 5);
      ctx.fill();
      ctx.setLineDash([6, 5]);
    }
    ctx.restore();
  }
  // up close, on the ground: a smouldering red ring round the square when the people are angry; bedrolls
  // round the fire for families without a roof; a yellow rag on the doors of a stricken town
  function drawWoeGround(st, s, t) {
    const w = st.woe, fx = sx(st.x), fy = sy(st.y);
    if (w && (w.unrest >= 45 || w.riot)) {
      ctx.save();
      ctx.strokeStyle = `rgba(200,60,40,${w.riot ? 0.55 + 0.25 * Math.sin(t * 5) : 0.3})`;
      ctx.lineWidth = Math.max(1.5, s * 0.12);
      ctx.setLineDash([s * 0.4, s * 0.25]);
      ctx.beginPath();
      ctx.arc(fx, fy, s * 2.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (w && w.homeless) {
      const n = Math.min(10, Math.ceil(w.homeless / 2));
      for (let k = 0; k < n; k++) {
        const a = h(st.id * 31 + k, 141) * Math.PI * 2, d = s * (1.6 + h(st.id * 31 + k, 142) * 1.2), bx = fx + Math.cos(a) * d, by = fy + Math.sin(a) * d;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(a + 1.3);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(-s * 0.28 + 1, -s * 0.12 + 1, s * 0.56, s * 0.24);
        ctx.fillStyle = k % 2 ? '#8a7458' : '#6e5a44';
        ctx.fillRect(-s * 0.28, -s * 0.12, s * 0.56, s * 0.24);
        ctx.fillStyle = '#b8a07a';
        ctx.fillRect(s * 0.14, -s * 0.12, s * 0.14, s * 0.24); // the rolled end
        ctx.restore();
      }
    }
  }
  function drawSickDoors(s, t) {
    for (const b of snap.buildings) {
      if (!b.built || !b.ill || b.kind !== 'hut') continue; // a yellow rag on a pole by each house with someone sick in bed
      const f = fit.at.get(b.id);
      const x = sx(f ? f.x : b.x + 0.5), y = sy(f ? f.y : b.y + 0.5), wave = Math.sin(t * 3 + b.id) * s * 0.04;
      ctx.strokeStyle = '#4a3a26';
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath();
      ctx.moveTo(x + s * 0.55, y + s * 0.2);
      ctx.lineTo(x + s * 0.55, y - s * 0.55);
      ctx.stroke();
      ctx.fillStyle = '#e2c640';
      ctx.beginPath();
      ctx.moveTo(x + s * 0.55, y - s * 0.55);
      ctx.lineTo(x + s * 0.95, y - s * 0.45 + wave);
      ctx.lineTo(x + s * 0.55, y - s * 0.3);
      ctx.fill();
    }
  }
  // a riot: torches waving about the square and smoke going up
  function drawRiot(st, s, t) {
    const fx = sx(st.x), fy = sy(st.y);
    ctx.save();
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + t * 0.4 + h(st.id, 150 + k), d = s * (1.4 + 0.5 * Math.sin(t * 1.3 + k));
      const x = fx + Math.cos(a) * d, y = fy + Math.sin(a) * d * 0.8, fl = 0.8 + 0.3 * Math.sin(t * 13 + k * 2);
      ctx.shadowColor = '#ff8a2a';
      ctx.shadowBlur = s * 0.6;
      circle(x, y - s * 0.3, s * 0.13 * fl, '#ffb040');
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(60,55,50,0.25)';
      ctx.beginPath();
      ctx.arc(x + Math.sin(t + k) * s * 0.3, y - s * (0.9 + ((t * 0.7 + k * 0.37) % 1) * 1.4), s * (0.25 + ((t * 0.7 + k * 0.37) % 1) * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- how each people is ruled, and good times and bad (v0.96) ----------
  // A people's faith as a small badge, the same for every people that keeps it: the old gods each have
  // their sign (sun, moon, river, horns...), the new faiths of the prophets a star. Its colour is the faith's own.
  const GOD_SIGN = { 'the Sun Father': 'sun', 'the Sky Mother': 'sky', 'the Old Bear': 'paw', 'the River Woman': 'wave', 'the Horned One': 'horns', 'the Grey Wolf': 'fang', 'the Moon Sisters': 'moon', 'the Thunderer': 'bolt', 'the Green Man': 'leaf', 'the Deep Mother': 'wave', 'the Raven': 'wing', 'the Hearth Keeper': 'flame' };
  const faithColor = (id) => `hsl(${(id * 137.5) % 360}, 45%, 46%)`;
  function drawFaith(faith, x, y, r) {
    const [id, god, , old] = faith, sign = old ? GOD_SIGN[god] || 'star' : 'star';
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(x + r * 0.12, y + r * 0.15, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = faithColor(id);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle = '#fff5e1';
    ctx.lineWidth = Math.max(1, r * 0.17);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (sign === 'sun') {
      ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        ctx.moveTo(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45);
        ctx.lineTo(x + Math.cos(a) * r * 0.68, y + Math.sin(a) * r * 0.68);
      }
      ctx.stroke();
    } else if (sign === 'moon') {
      ctx.arc(x, y, r * 0.55, Math.PI * 0.3, Math.PI * 1.7);
      ctx.arc(x + r * 0.25, y, r * 0.42, Math.PI * 1.55, Math.PI * 0.45, true);
      ctx.fill();
    } else if (sign === 'wave') {
      for (const dy of [-0.2, 0.22]) {
        ctx.moveTo(x - r * 0.6, y + dy * r);
        ctx.quadraticCurveTo(x - r * 0.3, y + (dy - 0.3) * r, x, y + dy * r);
        ctx.quadraticCurveTo(x + r * 0.3, y + (dy + 0.3) * r, x + r * 0.6, y + dy * r);
      }
      ctx.stroke();
    } else if (sign === 'horns') {
      ctx.moveTo(x - r * 0.15, y + r * 0.4);
      ctx.quadraticCurveTo(x - r * 0.7, y + r * 0.1, x - r * 0.45, y - r * 0.55);
      ctx.moveTo(x + r * 0.15, y + r * 0.4);
      ctx.quadraticCurveTo(x + r * 0.7, y + r * 0.1, x + r * 0.45, y - r * 0.55);
      ctx.stroke();
    } else if (sign === 'flame' || sign === 'leaf') {
      ctx.moveTo(x, y - r * 0.6);
      ctx.quadraticCurveTo(x + r * 0.55, y, x, y + r * 0.55);
      ctx.quadraticCurveTo(x - r * 0.55, y, x, y - r * 0.6);
      ctx.fill();
    } else if (sign === 'bolt') {
      ctx.moveTo(x + r * 0.15, y - r * 0.6);
      ctx.lineTo(x - r * 0.25, y + r * 0.05);
      ctx.lineTo(x + r * 0.15, y + r * 0.05);
      ctx.lineTo(x - r * 0.15, y + r * 0.6);
      ctx.stroke();
    } else {
      // a star (and the signs without one of their own: sky, paw, fang, wing)
      const n = sign === 'star' ? 5 : sign === 'sky' ? 8 : sign === 'paw' ? 4 : 6;
      for (let k = 0; k < n * 2; k++) {
        const a = (k / (n * 2)) * Math.PI * 2 - Math.PI / 2, rr = k % 2 ? r * 0.25 : r * 0.62;
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  // a coin: bright and round when good, dull and nicked when clipped or worn
  function drawCoin(state, x, y, r) {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(x + r * 0.12, y + r * 0.15, r, 0, Math.PI * 2);
    ctx.fill();
    const good = state === 'good';
    ctx.fillStyle = good ? '#e2c25a' : '#9c9078';
    ctx.beginPath();
    if (good) ctx.arc(x, y, r, 0, Math.PI * 2);
    else {
      // clipped round the edge
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2, rr = r * (k % 3 === 0 ? 0.72 : 0.95);
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
    }
    ctx.fill();
    ctx.strokeStyle = good ? '#a8862e' : '#6e6450';
    ctx.lineWidth = Math.max(1, r * 0.15);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    if (state === 'clipped') {
      ctx.strokeStyle = '#c0442e';
      ctx.lineWidth = Math.max(1, r * 0.2);
      ctx.beginPath();
      ctx.moveTo(x - r * 0.6, y + r * 0.6);
      ctx.lineTo(x + r * 0.6, y - r * 0.6);
      ctx.stroke();
    }
    ctx.restore();
  }
  // a child on the seat: a small crown with a smaller figure under it, the regent's mark
  function drawChildRuler(x, y, r) {
    drawCrown(x, y - r * 0.35, r * 0.75);
    ctx.fillStyle = '#f2e6c8';
    ctx.beginPath();
    ctx.arc(x, y + r * 0.35, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
  // the signs of how a people is ruled, in a row starting at x; returns how wide it was
  function drawRuleSigns(rule, x, y, r) {
    if (!rule) return 0;
    let at = x + r;
    if (rule.faith) {
      drawFaith(rule.faith, at, y, r);
      at += r * 2.3;
    }
    if (rule.child) {
      drawChildRuler(at, y, r);
      at += r * 2.3;
    }
    if (rule.coin && rule.coin !== 'good') {
      drawCoin(rule.coin, at, y, r);
      at += r * 2.3;
    }
    return at - x - r * 0.3;
  }
  // a feast: strings of coloured pennants round the square, and lanterns at dusk
  const PENNANT = ['#d8443a', '#e8b838', '#4a8ad0', '#f2efe4', '#5aa04a'];
  function drawFeast(st, s, t, midwinter) {
    const fx = sx(st.x), fy = sy(st.y), R = s * 2.2, n = 18;
    ctx.save();
    if (midwinter) {
      // the midwinter fire: a great blaze in the square, its light on the snow, sparks going up
      const beat = 0.92 + 0.08 * Math.sin(t * 5 + st.id), g = ctx.createRadialGradient(fx, fy, 0, fx, fy, R * 1.9 * beat);
      g.addColorStop(0, 'rgba(255,190,90,0.6)');
      g.addColorStop(0.4, 'rgba(255,140,50,0.24)');
      g.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fx, fy, R * 1.9 * beat, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1, s * 0.11);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI;
        ctx.strokeStyle = k % 2 ? '#4a3320' : '#5e422a';
        ctx.beginPath();
        ctx.moveTo(fx - Math.cos(a) * s * 0.55, fy - Math.sin(a) * s * 0.55);
        ctx.lineTo(fx + Math.cos(a) * s * 0.55, fy + Math.sin(a) * s * 0.55);
        ctx.stroke();
      }
      for (const [size, col] of [[0.62, '#d9541e'], [0.42, '#f59a2e'], [0.22, '#ffe08a']]) {
        ctx.fillStyle = col;
        ctx.beginPath();
        for (let k = 0; k <= 14; k++) {
          const a = (k / 14) * Math.PI * 2, rr = s * size * (k % 2 ? 0.62 : 1) * (0.85 + 0.15 * Math.sin(t * 9 + k * 2.1 + size * 20));
          ctx.lineTo(fx + Math.cos(a) * rr, fy + Math.sin(a) * rr);
        }
        ctx.fill();
      }
      for (let k = 0; k < 14; k++) {
        const u = (t * 0.45 + h(st.id * 31 + k, 171)) % 1, a = h(k, 172) * Math.PI * 2 + t * 0.4;
        ctx.fillStyle = `rgba(255,${190 - Math.round(u * 90)},80,${(1 - u) * 0.9})`;
        ctx.fillRect(fx + Math.cos(a) * s * (0.4 + u * 1.5), fy + Math.sin(a) * s * (0.4 + u * 1.5) - u * s * 0.8, Math.max(1, s * 0.05), Math.max(1, s * 0.05));
      }
      ctx.restore();
      return;
    }
    ctx.strokeStyle = 'rgba(70,52,30,0.8)';
    ctx.lineWidth = Math.max(1, s * 0.03);
    ctx.beginPath();
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2, sag = k % 3 ? s * 0.12 : 0;
      ctx.lineTo(fx + Math.cos(a) * R, fy + Math.sin(a) * R + sag);
    }
    ctx.stroke();
    for (let k = 0; k < n * 2; k++) {
      const a = ((k + 0.5) / (n * 2)) * Math.PI * 2, px = fx + Math.cos(a) * R, py = fy + Math.sin(a) * R + s * 0.08, sw = Math.sin(t * 3 + k) * s * 0.03;
      ctx.fillStyle = PENNANT[k % PENNANT.length];
      ctx.beginPath();
      ctx.moveTo(px - s * 0.08, py);
      ctx.lineTo(px + s * 0.08, py);
      ctx.lineTo(px + sw, py + s * 0.22);
      ctx.fill();
    }
    ctx.restore();
  }
  // locusts: a drifting cloud of dark specks over the fields
  function drawLocusts(st, s, t, far) {
    const fx = sx(st.x), fy = sy(st.y), R = s * 6, n = far ? 90 : 220;
    ctx.save();
    // the shadow of the swarm on the land, then the swarm
    const g = ctx.createRadialGradient(fx, fy, R * 0.2, fx, fy, R);
    g.addColorStop(0, 'rgba(40,36,16,0.28)');
    g.addColorStop(1, 'rgba(40,36,16,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(fx, fy, R, R * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(48,42,20,0.8)';
    const z = Math.max(1.2, s * (far ? 0.14 : 0.08));
    for (let k = 0; k < n; k++) {
      const a = h(st.id * 97 + k, 160) * Math.PI * 2 + t * (0.3 + h(k, 161) * 0.5), d = R * Math.sqrt(h(st.id * 97 + k, 162));
      const x = fx + Math.cos(a) * d + Math.sin(t * 2.3 + k) * s * 0.4, y = fy + Math.sin(a) * d * 0.7 + Math.cos(t * 1.9 + k) * s * 0.3;
      ctx.fillRect(x, y, z * 1.6, z);
    }
    ctx.restore();
  }

  // ---------- wild animals ----------
  // Herds of deer and wild cattle walking between their summer grass and winter woods, the wolf packs
  // that follow them, ducks on the shallow waters, geese flying over in spring and autumn, and ravens
  // over a battlefield. Herds and packs come from the simulation; the birds are only drawn.
  let wildPrev = new Map(), wildCur = new Map();
  const wildDir = new Map();
  function wildAt(key, a) {
    const c = wildCur.get(key), p = wildPrev.get(key) || c;
    return { x: p.x + (c.x - p.x) * a, y: p.y + (c.y - p.y) * a };
  }
  function takeWild(s) {
    wildPrev = wildCur;
    wildCur = new Map();
    for (const [id, x, y] of s.herds || []) wildCur.set('h' + id, { x, y });
    for (const [id, x, y] of s.packs || []) wildCur.set('w' + id, { x, y });
    for (const [k, c] of wildCur) {
      const p = wildPrev.get(k);
      if (p && Math.hypot(c.x - p.x, c.y - p.y) > 0.002) wildDir.set(k, Math.atan2(c.y - p.y, c.x - p.x));
    }
    for (const k of wildDir.keys()) if (!wildCur.has(k)) wildDir.delete(k);
  }
  // draw one beast at x, y facing ang (radians), s pixels a tile. The pictures are AnimalArt's; look says which.
  // o: moving, with clock running its stride; graze: -1 or 1 with the head down; flat: only a soft shadow, for a
  // beast drawn inside something already turned (a cart's team, a pen) or lying down
  const NOTHING = {};
  function drawAnimal(kind, look, x, y, s, ang, { moving, clock = 0, graze, flat } = NOTHING) {
    const K = AnimalArt.KINDS[kind], L = K.len * s;
    if (look.frame === undefined) look.frame = moving ? 1 + (Math.floor(clock * K.pace) & (AnimalArt.STRIDE - 1)) : graze ? (graze < 0 ? 'left' : 'right') : 0;
    const e = AnimalArt.pic(kind, look, L * dpr), z = L * e.half;
    if (!glOn || flat) {
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.ellipse(x + L * 0.08, y + L * 0.12, L * 0.52, K.wide * s * 0.5, ang, 0, Math.PI * 2);
      ctx.fill();
    } else maskStamp((m) => { m.beginPath(); m.ellipse(x, y, L * 0.45, K.wide * s * 0.45, ang, 0, Math.PI * 2); m.fill(); }, K.h);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    ctx.save();
    ctx.transform(ca, sa, -sa, ca, x, y);
    ctx.drawImage(e.c, -z, -z, z * 2, z * 2);
    ctx.restore();
  }
  // a deer, seen from the side and facing left or right, leaning a little into the way it goes. form: 'hind',
  // 'stag' or 'fawn'. The coat turns grey-brown for the winter; antlers grow in velvet from spring.
  function drawDeer(x, y, s, dir, form, frame) {
    const K = AnimalArt.KINDS.deer, cold = snap.season >= 2, L = K.len * s * (form === 'fawn' ? 0.62 : form === 'stag' ? 1.08 : 1);
    const e = AnimalArt.pic('deer', { coat: cold ? 1 : 0, form, antler: form === 'stag' ? (cold ? 2 : 1) : 0, frame }, L * dpr), z = L * e.half;
    const side = Math.cos(dir) >= 0 ? 1 : -1, lean = Math.max(-0.22, Math.min(0.22, Math.sin(dir) * 0.3)) * side;
    // x, y is under the middle of the body; the hooves are below it
    const foot = y + L * 0.45;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(x + L * 0.04, foot, L * 0.5, L * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    if (glOn) maskStamp((m) => { m.beginPath(); m.ellipse(x, foot - L * 0.3, L * 0.5, L * 0.32, 0, 0, Math.PI * 2); m.fill(); }, K.h); // so the canopy thins over it
    ctx.save();
    ctx.transform(side, 0, 0, 1, x, foot);
    ctx.rotate(lean);
    ctx.drawImage(e.c, -z, -z - L * AnimalArt.FOOT, z * 2, z * 2);
    ctx.restore();
  }
  const deerStep = (clock) => 1 + (Math.floor(clock * AnimalArt.KINDS.deer.pace) & (AnimalArt.STRIDE - 1));
  // the wild cattle, the bull black and the cows red-brown
  function drawAurochs(x, y, s, face, moving, clock, bull) {
    drawAnimal('aurochs', { coat: bull ? 0 : 1, male: bull }, x, y, s, face + (moving ? 0 : Math.sin(x * 0.37 + y * 0.11) * 0.5), { moving, clock });
  }
  function drawWolf(x, y, s, dir) {
    drawAnimal('wolf', { coat: (x * 7) & 1 }, x, y, s, (dir > 0 ? 0 : Math.PI) + 0.15 * Math.sin(x), { moving: true, clock: performance.now() / 1000 + x * 0.01 });
  }
  const onScreen = (x, y, m) => x > -m && y > -m && x < W + m && y < H + m;
  function drawWildLand(s, t, a, far) {
    if (!snap.herds) return;
    const near = s >= CLOSE * 0.6;
    ctx.save();
    ctx.globalAlpha = 1 - far * 0.45;
    for (const [id, , , n, kind, moving] of snap.herds) {
      if (!wildCur.has('h' + id)) continue;
      const P = wildAt('h' + id, a), dir = wildDir.get('h' + id) || 0;
      if (!onScreen(sx(P.x), sy(P.y), s * 10 + 10)) continue;
      const m = Math.min(16, Math.max(3, Math.round(n / (kind ? 2 : 2.5)))), spread = 0.7 + Math.sqrt(n) * 0.33;
      const ca = Math.cos(dir), sa = Math.sin(dir), herd = [];
      for (let k = 0; k < m; k++) {
        let [u, v] = scatter(-id, k);
        // on the move the herd strings out along the way; grazing it scatters loosely
        if (moving) {
          u = u * spread * 1.7 + Math.sin(t * 0.9 + k) * 0.08;
          v *= spread * 0.45;
        } else {
          u = u * spread + Math.sin(t * 0.25 + k * 1.7) * 0.25;
          v = v * spread * 0.8 + Math.cos(t * 0.21 + k * 2.3) * 0.2;
        }
        const wx = P.x + u * ca - v * sa, wy = P.y + u * sa + v * ca, x = sx(wx), y = sy(wy);
        if (!onScreen(x, y, s * 2)) continue;
        if (!near) {
          // a small dark-rimmed fleck for each beast, so a herd reads against woods and grass alike
          const z = Math.max(2.2, s * (kind ? 0.62 : 0.5)), w = z * 1.4, hh = z * 0.85;
          ctx.fillStyle = 'rgba(20,14,8,0.75)';
          ctx.fillRect(x - w / 2 - 0.8, y - hh / 2 - 0.8, w + 1.6, hh + 1.6);
          ctx.fillStyle = kind ? '#4a3a2e' : '#d0a26a';
          ctx.fillRect(x - w / 2, y - hh / 2, w, hh);
          continue;
        }
        herd.push([x, y, k]);
      }
      // the nearer ones over those behind
      herd.sort((p, q) => p[1] - q[1]);
      for (const [x, y, k] of herd) {
        const i = id * 131 + k, face = moving ? dir : h(i, 204) < 0.5 ? 0 : Math.PI, mood = Math.sin(t * 0.35 + k * 3.1);
        if (kind) {
          drawAurochs(x, y, s, face, !!moving, t + k * 0.41, k % 4 === 0);
          continue;
        }
        // hinds with a stag or two among them, fawns from summer until they are grown; some lie chewing the cud
        const form = k % 5 === 0 ? 'stag' : k % 4 === 3 && snap.season > 0 ? 'fawn' : 'hind';
        drawDeer(x, y, s, face, form, moving ? deerStep(t + h(i, 205)) : h(i, 206) < 0.22 ? 'lie' : mood > 0.75 ? 'look' : mood > 0.55 ? 0 : Math.sin(t * 0.8 + k) > 0 ? 'left' : 'right');
      }
    }
    // the packs, a little way off the herds: single file at a trot when they go for a flock
    for (const [id, , , n, raid] of snap.packs || []) {
      if (!wildCur.has('w' + id)) continue;
      const P = wildAt('w' + id, a), dir = wildDir.get('w' + id) || 0;
      if (!onScreen(sx(P.x), sy(P.y), s * 6 + 10)) continue;
      const ca = Math.cos(dir), sa = Math.sin(dir);
      for (let k = 0; k < n; k++) {
        const u = raid ? -k * 0.9 : (h(id * 71 + k, 211) - 0.5) * 3 + Math.sin(t * 0.3 + k) * 0.3;
        const v = raid ? Math.sin(k * 2.1) * 0.3 : (h(id * 71 + k, 212) - 0.5) * 2.2;
        const x = sx(P.x + u * ca - v * sa), y = sy(P.y + u * sa + v * ca);
        if (!onScreen(x, y, s * 2)) continue;
        if (!near) {
          const z = Math.max(2, s * 0.45), w = z * 1.4, hh = z * 0.75;
          ctx.fillStyle = 'rgba(20,18,16,0.75)';
          ctx.fillRect(x - w / 2 - 0.8, y - hh / 2 - 0.8, w + 1.6, hh + 1.6);
          ctx.fillStyle = '#b8b4aa';
          ctx.fillRect(x - w / 2, y - hh / 2, w, hh);
        } else drawWolf(x, y, s, Math.cos(raid ? dir : t * 0.2 + k) >= 0 ? 1 : -1);
      }
    }
    ctx.restore();
    drawDucks(s, t, near);
  }
  // ducks on the shallow waters (lake edges, inlets, rivers), gone while the water is frozen
  let pondSites = null, pondWorld = null;
  function ponds() {
    if (pondSites && pondWorld === world) return pondSites;
    pondWorld = world;
    pondSites = [];
    const { W: w, H: hh, tiles } = world;
    for (let y = 1; y < hh - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (tiles[i] !== T.WATER || h(i, 301) > 0.05) continue;
        let land = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (tiles[i + dy * w + dx] !== T.WATER) land++;
        if (land >= 2 && land <= 5) pondSites.push(i);
      }
    return pondSites;
  }
  function drawDucks(s, t, near) {
    if (snap.season === undefined || seasonAmounts().snow > 0.35) return;
    const list = ponds(), w = world.W;
    for (const i of list) {
      const cx = (i % w) + 0.5, cy = ((i / w) | 0) + 0.5;
      if (!onScreen(sx(cx), sy(cy), s * 2 + 4)) continue;
      if (world.tiles[i] !== T.WATER) continue;
      const n = 2 + Math.floor(h(i, 302) * 4);
      if (!near && h(i, 303) > 0.4) continue;
      for (let k = 0; k < n; k++) {
        const ang = t * (0.05 + h(i + k, 304) * 0.08) + h(i, 305 + k) * 6.28, rad = 0.15 + h(i, 310 + k) * 0.45;
        const x = sx(cx + Math.cos(ang) * rad), y = sy(cy + Math.sin(ang) * rad * 0.7);
        if (!near) {
          ctx.fillStyle = 'rgba(60,52,40,0.85)';
          ctx.fillRect(x - 0.8, y - 0.6, 1.6, 1.2);
          continue;
        }
        const r = s * 0.11, dir = Math.cos(ang + Math.PI / 2) >= 0 ? 1 : -1, bob = Math.sin(t * 2 + k * 1.3) * r * 0.12;
        ctx.strokeStyle = 'rgba(255,255,255,0.25)'; // a ripple behind it
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(x - dir * r * 1.4, y + r * 0.4, r * 1.2, r * 0.35, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = k % 2 ? '#7a6248' : '#8c7a62';
        ctx.beginPath();
        ctx.ellipse(x, y + bob, r * 1.2, r * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        circle(x + dir * r * 0.95, y - r * 0.45 + bob, r * 0.45, k % 2 ? '#2f5a3a' : '#5e4c38'); // drakes' green heads
      }
    }
  }
  // the sky: skeins of geese going south in autumn and north in spring, and ravens over a battlefield
  const battleSeen = new Map();
  function drawSky(s, t) {
    if (snap.season === undefined) return;
    const flap = (x, y, span, ph, col) => {
      const lift = Math.sin(ph) * span * 0.35;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(x - span, y - lift);
      ctx.quadraticCurveTo(x - span * 0.4, y - span * 0.3, x, y);
      ctx.quadraticCurveTo(x + span * 0.4, y - span * 0.3, x + span, y - lift);
      ctx.stroke();
    };
    ctx.save();
    ctx.lineWidth = Math.max(1, Math.min(2, s * 0.08));
    const span = Math.max(2.5, Math.min(7, s * 0.3));
    if (snap.season === 0 || snap.season === 2) {
      const south = snap.season === 2, CYC = 70;
      for (let j = 0; j < 3; j++) {
        const tt = t + j * 23, c = Math.floor(tt / CYC), p = (tt % CYC) / CYC;
        const x0 = 20 + h(c * 7 + j, 311) * (world.W - 40), drift = (h(c * 7 + j, 312) - 0.5) * 60;
        const wx = x0 + drift * p, wy = south ? -20 + p * (world.H + 40) : world.H + 20 - p * (world.H + 40);
        const X = sx(wx), Y = sy(wy);
        const gap = Math.max(span * 2.2, 6), dx = drift / (world.H + 40), dir = Math.atan2(south ? 1 : -1, dx);
        const ca = Math.cos(dir), sa = Math.sin(dir);
        const n = 7 + Math.floor(h(c * 7 + j, 313) * 6);
        for (let k = 0; k < n; k++) {
          const row = Math.ceil(k / 2), side = k % 2 ? 1 : -1;
          const back = -row * gap * 0.9, across = side * row * gap * 0.7;
          const x = X + back * ca - across * sa, y = Y + back * sa + across * ca;
          if (!onScreen(x, y, 20)) continue;
          flap(x, y, span, t * 7 + k * 0.9, 'rgba(36,34,30,0.75)');
        }
      }
    }
    // ravens gather over a battlefield and stay a while after
    const now = t;
    for (const [bx, by] of snap.battles || []) battleSeen.set(`${bx | 0},${by | 0}`, now);
    for (const [k, at] of battleSeen) {
      if (now - at > 90) {
        battleSeen.delete(k);
        continue;
      }
      const [bx, by] = k.split(',').map(Number), X = sx(bx + 0.5), Y = sy(by + 0.5), R = Math.max(14, s * 2.5);
      if (!onScreen(X, Y, R + 20)) continue;
      const n = 5 + (h(bx * 31 + by, 321) * 5) | 0;
      for (let q = 0; q < n; q++) {
        const ang = t * (0.5 + h(q, 322) * 0.3) * (q % 3 ? 1 : -1) + h(bx + q, 323) * 6.28, rr = R * (0.5 + h(by + q, 324) * 0.6);
        flap(X + Math.cos(ang) * rr, Y + Math.sin(ang) * rr * 0.6 - R * 0.6, span * 0.8, t * 9 + q, 'rgba(14,14,16,0.85)');
      }
    }
    ctx.restore();
  }

  // ---------- frame ----------
  function frame(now) {
    requestAnimationFrame(frame);
    drewFrame = false;
    ctx = wctx;
    onUI = false;
    const t0 = performance.now();
    frameBody(now);
    if (!drewFrame) return;
    const t1 = performance.now();
    presentGL(now);
    if (showStats) drawStats(now, t1 - t0, performance.now() - t1);
  }
  // F3: how long each frame takes on this machine, drawing the 2D layers and handing them to the graphics card
  let showStats = false, statAcc = { n: 0, d: 0, g: 0, at: 0 }, statText = '';
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F3') {
      showStats = !showStats;
      e.preventDefault();
    }
  });
  function drawStats(now, d, g) {
    const st = statAcc;
    st.n++;
    st.d += d;
    st.g += g;
    if (now - st.at >= 1000) {
      const fps = (st.n * 1000) / Math.max(1, now - st.at);
      statText = `${fps.toFixed(0)} fps · 2D ${(st.d / st.n).toFixed(1)} ms · ` + (glOn ? `GPU ${(st.g / st.n).toFixed(1)} ms` : 'GPU off') + ` · ${Math.round(W)}x${Math.round(H)} @${dpr}`;
      statAcc = { n: 0, d: 0, g: 0, at: now };
    }
    if (!statText) return;
    const c = glOn ? uctx : wctx;
    c.save();
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.font = '11px Segoe UI, sans-serif';
    const w = c.measureText(statText).width + 12;
    c.fillStyle = 'rgba(0,0,0,0.6)';
    c.fillRect(W - w - 8, H - 26, w, 18);
    c.fillStyle = '#e8e2d0';
    c.textAlign = 'left';
    c.fillText(statText, W - w - 2, H - 13);
    c.restore();
  }
  let drewFrame = false;
  function frameBody(now) {
    if (!snap || !terrain || document.hidden || W === 0) return;
    if (now - lastDraw < 33) return;
    const dt = Math.min(0.1, (now - lastDraw) / 1000);
    lastDraw = now;
    drewFrame = true;
    frameS = 0;
    const t = now / 1000;
    const a = Math.min(1, (performance.now() - snapAt) / 250);

    if (!cam) cam = { x: snap.settlements[0].x, y: snap.settlements[0].y, s: 30 };
    const minS = Math.min(W / world.W, H / world.H);
    if (zoomAnim) {
      const k = 0.15;
      cam.s += (zoomAnim.s - cam.s) * k;
      cam.x += (zoomAnim.x - cam.x) * k;
      cam.y += (zoomAnim.y - cam.y) * k;
      if (Math.abs(zoomAnim.s - cam.s) < 0.02 * zoomAnim.s && Math.hypot(zoomAnim.x - cam.x, zoomAnim.y - cam.y) < 0.5) zoomAnim = null;
    }
    cam.s = Math.max(minS, cam.s);
    buildFog();
    if (follow !== null && curPos.has(follow)) {
      const p = personPos(follow, a);
      if (zoomAnim) {
        // flying in to someone: aim at where they are now, not where they were
        zoomAnim.x = p.x;
        zoomAnim.y = p.y;
      }
      cam.x += (p.x - cam.x) * 0.15;
      cam.y += (p.y - cam.y) * 0.15;
    } else if (follow !== null) follow = null;
    const s = cam.s;
    stepSky(dt);
    landBudget = 2; // landings laid out or painted afresh, a couple a frame
    routeBudget = 1; // ways worked out for new trade routes, at most one a frame

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seasonForDetail();
    gpuGround = glOn && !window.__noGpuGround;
    if (gpuGround) {
      // the ground is put together on the graphics card: here only the squares to show and the season tints;
      // the small things on the ground (flowers, grain, ore, worn patches, dearth marks) go on the objects layer
      groundSame = true;
      glDetail.length = 0;
      detailCollect = glDetail;
      drawDetail(s);
      detailCollect = null;
      seasonForGPU(s);
      toObjects();
    } else {
    // the ground as it was last frame is still right when the view and the ground are unchanged (GPU layer only)
    const gk = glOn && !window.__noGroundSkip ? [cam.x, cam.y, s, W, H, dpr, groundVer, detailSK, snap.season, Math.round((snap.seasonP || 0) * 40), snap.weather, (snap.dearths || []).length, world.W].join('|') : '';
    groundSame = !!gk && gk === groundKey && !groundBusy && now - groundAt < 2000;
    if (groundSame) detailFrame++;
    else {
      groundKey = gk;
      groundBusy = false;
      groundAt = now;
      if (waterHoles) {
        // off the map is open sea too, drawn by the GPU
        ctx.clearRect(0, 0, W, H);
      } else {
        ctx.fillStyle = '#1c4a70';
        ctx.fillRect(0, 0, W, H);
      }
      ctx.imageSmoothingEnabled = true;
      if (!detailCovers(s)) ctx.drawImage(terrain, sx(0), sy(0), world.W * s, world.H * s);
      // the season over the far map first; the close-up squares, painted in the season, go over it
      drawSeason(s);
      drawDetail(s);
      ctx.imageSmoothingEnabled = true;
      drawBloom(s);
      drawDearths(s);
      drawErosion(s);
      drawGrain(s);
      drawLodes(s);
    }
    toObjects();
    }
    snowNow = snap.season === undefined ? 0 : seasonAmounts().snow;

    const close = Math.min(1, Math.max(0, (s - CLOSE * 0.75) / (CLOSE * 0.25))); // 1 when fully in people view
    const M = midAt(), far = Math.min(1, Math.max(0, (M * 1.3 - s) / (M * 0.5))); // 1 when fully in world view
    const mid = 1 - close;

    stillMode = stillOf(s, now);
    gpuPics = stillMode > 0 && !window.__noGpuPics;
    if (!stillMode) {
      // moving: the old order, all in one picture
      if (gpuGround) groundMarks(s);
      drawClamps(s, t);
      drawBands(s, t);
    }
    if (stillMode === 1) toUnder();
    if (stillMode !== 2) {
      if (stillMode && gpuGround) groundMarks(s);
      if (mid > 0) drawTerritories(s, mid);
      drawWorldEdge(s);
      if (s >= CLOSE * 0.6) ensureFit();
      drawRoads(s, 1);
      if (!stillMode) {
        drawFlocks(s, t, far);
        drawWildLand(s, t, a, far);
      }
      drawYurts(s);
      if (s >= CLOSE * 0.6) drawGround(s);
      drawLanes(s, 1 - far * 0.6);
      // the roads and the streets as one, unless the streets are fading out with distance
      if (s >= 6 && far <= 0) drawWays(s, 1, '');
      else if (s >= 6) {
        drawWays(s, 1, 'road');
        drawWays(s, 1 - far, 'town');
      }
      if (far < 1) drawPlans(s, 1 - far);
      drawBridges(s);
      drawTrails(s);
      if (s >= CLOSE * 0.6) {
        ensureFit();
        drawCrofts(s);
      }
      drawLandings(s);
    }
    if (stillMode === 1) {
      ctx = octx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (stillMode) {
      // still: what moves is drawn over the kept marks
      drawClamps(s, t);
      drawBands(s, t);
      drawFlocks(s, t, far);
      drawWildLand(s, t, a, far);
    }
    if (s >= CLOSE * 0.6) drawFieldHands(s, a, dt);
    drawMoored(s, t);
    drawFerries(s, t);
    if (s >= CLOSE * 0.6) {
      ensureFit();
      for (const b of snap.buildings) if (b.yard) drawYard(b, s, t);
      for (const b of snap.buildings) drawHut(b, s, t);
      drawWalls(s, t, false);
      trimHomePics();
      for (const st of snap.settlements) if (st.pop) drawFire(st, s, t, snap.night);
      for (const [id, x, y] of snap.meets || []) drawFire({ id: -id, x, y, fire: true }, s, t, snap.night); // a fire two bands share for a night
    } else if (far < 1) {
      ctx.globalAlpha = 1 - far;
      for (const b of snap.buildings) if (b.built) {
        const big = b.kind !== 'hut';
        ctx.fillStyle = big ? (CIVIC_COL[b.kind] || '#d8c8a0') : STYLE_COL[b.style] || '#8b6a3e';
        const z = Math.max(big ? 2.5 : 1.5, s * (big ? 1.4 : 0.8));
        // a little roof: its shadow, the side in the light and the side away from it
        const long = h(b.id, 402) < 0.5, x = sx(b.x + 0.5) - z / 2, y = sy(b.y + 0.5) - z * 0.4, w = long ? z : z * 0.8, d = long ? z * 0.8 : z, col = ctx.fillStyle;
        ctx.fillStyle = 'rgba(20,14,8,0.4)';
        ctx.fillRect(x + z * 0.12, y + z * 0.16, w, d);
        ctx.fillStyle = col;
        ctx.fillRect(x, y, w, d);
        ctx.fillStyle = 'rgba(20,12,6,0.34)';
        if (long) ctx.fillRect(x, y + d / 2, w, d / 2);
        else ctx.fillRect(x + w / 2, y, w / 2, d);
        ctx.fillStyle = `rgba(255,246,226,${0.22 + 0.55 * snowNow})`;
        ctx.fillRect(x, y, long ? w : w / 2, long ? d / 2 : d);
      }
      ctx.globalAlpha = 1;
    }
    drawShielings(s, t);
    drawFleets(s, t, a, s >= CLOSE * 0.6);
    drawColonies(s, t);
    if (s >= CLOSE * 0.6) drawCaravans(s, t, a);
    if (s < CLOSE * 0.6 && far < 1) {
      // people as dots at the middle zoom
      ctx.globalAlpha = 0.9 * (1 - far);
      const go = [];
      for (const pr of snap.people) {
        const p = curPos.get(pr[0]);
        if (pr[16] || pr[6] === 'voyage' || pr[6] === 'scout') continue; // in a battle: drawn in the ranks; on a ship or scouting: marked on their own
        if (pr[6] === 'pilgrim' || pr[6] === 'raid') {
          go.push(pr);
          continue;
        }
        ctx.fillStyle = pr[4] < 13 ? '#ffe3a8' : '#fff4dc';
        ctx.fillRect(sx(p.x) - 1, sy(p.y) - 1, 2, 2);
      }
      // people on the road stand out: pilgrims in pale robes with a staff, war bands in red
      for (const pr of go) {
        const p = personPos(pr[0], a), x = sx(p.x), y = sy(p.y);
        if (pr[6] === 'pilgrim') {
          ctx.fillStyle = '#2a1e12';
          ctx.fillRect(x + 2.2, y - 6, 1.4, 9);
          circle(x, y, 3, '#2a2018');
          circle(x, y, 2.2, '#eef0f8');
        } else {
          circle(x, y, 3, '#2a1010');
          circle(x, y, 2.2, '#e05040');
        }
      }
      ctx.globalAlpha = 1;
    }
    if (s < CLOSE * 0.6) {
      drawAfter = () => {
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.imageSmoothingEnabled = true;
        if (glNight > 0.02) ctx.filter = `brightness(${1 - glNight * 0.7})`;
        ctx.drawImage(fog, sx(0), sy(0), world.W * s, world.H * s);
        ctx.filter = 'none';
        ctx.restore();
        drawTrade(s, t, 1);
        drawFlights(s, 1);
        for (const st of snap.settlements) if (st.woe && st.woe.locust) drawLocusts(st, s, t, true);
        drawCaravans(s, t, a);
        drawLabels(s, 1, far > 0.5);
        drawFallen(s, false);
        drawWar(s, t, false);
        drawColumns(s, t, a);
        drawScouts(s, t, a);
        drawSky(s, t);
        if (far > 0) drawLegend(far);
        drawTradeLabels();
      };
    } else drawAfter = null;
    if (s < CLOSE * 0.6) {
      toUI(s, false);
      drawAfter();
      drawHint(s);
      return;
    }

    // deer
    for (let k = 0; k < deerCur.length; k++) {
      const c = deerCur[k], p = deerPrev[k] || c;
      const x = p[0] + (c[0] - p[0]) * a, y = p[1] + (c[1] - p[1]) * a;
      const px = sx(x), py = sy(y);
      if (!onScreen(px, py, s * 2)) continue;
      const mv = Math.hypot(c[0] - p[0], c[1] - p[1]) > 0.01;
      const dir = Math.atan2(c[1] - p[1], c[0] - p[0]);
      if (c[2]) drawAurochs(px, py, s, dir, mv, t, false);
      else drawDeer(px, py, s, dir, k % 4 === 0 ? 'stag' : 'hind', mv ? deerStep(t + k * 0.3) : Math.sin(t * 0.4 + k * 2) > 0.2 ? 'look' : 'left');
    }

    // rocks the wandering bands painted
    for (const p of snap.paint || []) {
      const x = sx(p.x + 0.5), y = sy(p.y + 0.5);
      if (onScreen(x, y, s * 2)) CultureArt.painting(ctx, p, x, y, s);
    }
    // close up, what each monument is for
    if (s >= 22) {
      ctx.font = '600 10px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      for (const b of snap.buildings) {
        if (!b.mem || !b.built) continue;
        const x = sx(b.x + 0.5), y = sy(b.y + 0.5) + s * 0.75 + 10;
        if (!onScreen(x, y, 120)) continue;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillText(b.mem.text, x + 1, y + 1);
        ctx.fillStyle = '#f0e2b8';
        ctx.fillText(b.mem.text, x, y);
      }
    }
    // heroes' stones: a tall carved stone over each remembered grave, its name cut into it
    for (const [hx, hy, name] of snap.heroStones || []) {
      const x = sx(hx), y = sy(hy);
      if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
      const w = s * 0.36, hgt = s * 1.15;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(x + w * 0.6, y + w * 0.25, w * 1.2, w * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9c9a90';
      ctx.beginPath();
      ctx.moveTo(x - w, y);
      ctx.lineTo(x - w * 0.8, y - hgt);
      ctx.quadraticCurveTo(x, y - hgt * 1.25, x + w * 0.8, y - hgt);
      ctx.lineTo(x + w, y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#a0402a'; // a band of runes painted red
      ctx.lineWidth = Math.max(1, s * 0.06);
      ctx.beginPath();
      ctx.moveTo(x - w * 0.5, y - hgt * 0.15);
      ctx.quadraticCurveTo(x - w * 0.6, y - hgt * 0.9, x, y - hgt * 0.95);
      ctx.quadraticCurveTo(x + w * 0.6, y - hgt * 0.9, x + w * 0.5, y - hgt * 0.15);
      ctx.stroke();
      if (s >= 22) {
        ctx.font = '600 10px Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillText(name, x + 1, y + w * 1.3 + 9);
        ctx.fillStyle = '#f0e2b8';
        ctx.fillText(name, x, y + w * 1.3 + 8);
      }
    }

    // wolves at a flock: a few grey shapes slinking round the edge of the pasture
    for (const [wx, wy, n] of snap.wolves || []) {
      for (let k = 0; k < n; k++) {
        const ph = t * 0.6 + k * 2.1 + wx;
        const x = sx(wx + Math.cos(ph) * (0.8 + k * 0.5)), y = sy(wy + Math.sin(ph * 0.8) * (0.6 + k * 0.4));
        if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
        drawWolf(x, y, s, Math.cos(ph + Math.PI / 2) > 0 ? -1 : 1);
      }
    }

    for (const st of snap.settlements) if (st.woe) {
      drawWoeGround(st, s, t);
      if (st.woe.fest) drawFeast(st, s, t, st.woe.fest === 2);
    }
    drawSickDoors(s, t);
    warGround(s, t); // camps, siege works and trampled ground
    drawFallen(s, true);
    shooters = [];
    stepClosing(dt);
    stepStorm(dt);
    // people, sorted by y so nearer ones overlap
    const list = snap.people.map((pr) => ({ pr, ...inLine(pr, personPos(pr[0], a), t) })).map(atWork).sort((p, q) => p.y - q.y);
    const walkers = s >= 7;
    nameBoxes = [];
    trimPplPics();
    for (const o of list) drawPerson(o.pr, o.x, o.y, s, t, walkers ? handGait(gaitOf(o.pr[0], o.x, o.y, dt, o.pr[6]), o.hand) : null, o.hand);
    drawWalls(s, t, true); // the gatehouses pass over the heads of those going through
    settleFresh();
    warAir(s, t); // dust, arrows and banners over the men

    // sparks
    for (const sp of sparks) {
      sp.life += dt;
      sp.y -= dt * 0.8;
      sp.x += Math.sin(sp.life * 9) * dt * 0.3;
      circle(sx(sp.x), sy(sp.y), Math.max(0.8, s * 0.04), `rgba(255,200,90,${1 - sp.life})`);
    }
    sparks = sparks.filter((sp) => sp.life < 1);
    for (const b of snap.buildings) if (b.fire) drawBlaze(b, s, t); // flames and smoke rise over everyone
    for (const st of snap.settlements) if (st.woe && st.woe.riot) drawRiot(st, s, t);
    for (const st of snap.settlements) if (st.woe && st.woe.locust) drawLocusts(st, s, t, false);

    if (glOn) toUI(s, true);
    else {
      drawLight(snap.tod);
      drawNight(snap.tod, s);
    }
    if (land) {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(land.canvas, sx(0), sy(0), land.w * land.cell * s, land.h * land.cell * s);
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = 0.85;
    if (glNight > 0.02) ctx.filter = `brightness(${1 - glNight * 0.7})`;
    ctx.drawImage(fog, sx(0), sy(0), world.W * s, world.H * s);
    ctx.restore();
    if (mid > 0) drawTrade(s, t, mid);
    if (mid > 0) drawLabels(s, mid, false);
    else {
      // what each place is suffering, over its fire
      const r = Math.max(7, Math.min(12, s * 0.32));
      for (const st of snap.settlements) if (st.pop) drawWoeRow(st, sx(st.x), sy(st.y) - s * 3.2, r, t);
      // at dusk, the song at each fire
      const dusk = Math.max(0, Math.min(1, (snap.tod - 0.65) / 0.02, (0.8 - snap.tod) / 0.03));
      if (dusk > 0) for (const st of snap.settlements) if (st.song && !(st.woe && st.woe.riot) && onScreen(sx(st.x), sy(st.y), s * 4)) CultureArt.song(ctx, st.song, sx(st.x), sy(st.y) - s * 2.3, s, t, dusk);
    }
    if (mid > 0) drawTradeLabels();
    else tradeLabels = [];
    drawWar(s, t, mid < 0.5);
    drawScouts(s, t, a);
    drawSky(s, t);

    // falling snow and rain (on the GPU when it is on)
    if (!glOn && sky.snow > 0.02) {
      // falling snow
      const n = flakes.length * sky.snow;
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (let k = 0; k < n; k++) {
        const d = flakes[k];
        d.y += d.v * dt;
        if (d.y > 1) d.y -= 1;
        const x = (d.x + Math.sin(performance.now() / 900 + d.w) * 0.01) * W, y = d.y * H;
        ctx.fillRect(x, y, d.w > 3 ? 2 : 1.5, d.w > 3 ? 2 : 1.5);
      }
    }
    if (!glOn && sky.rain > 0.02) {
      ctx.strokeStyle = 'rgba(180,210,255,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const d of rain.slice(0, Math.ceil(rain.length * sky.rain))) {
        d.y += d.v * dt;
        if (d.y > 1) d.y -= 1;
        const x = d.x * W, y = d.y * H;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 2, y + 9);
      }
      ctx.stroke();
    }

    drawHint(s);
  }
  let drawAfter = null;

  function drawHint(s) {
    ctx.font = '11px Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    const txt = follow !== null ? 'Following · click empty ground to stop'
      : s >= CLOSE ? 'People · scroll to zoom out · drag to pan · click a person'
      : s >= midAt() ? 'Settlements · scroll in to see people, out for the world'
      : 'World · scroll in to see settlements';
    ctx.fillText(txt, 10, H - 10);
    if (phaseCb) phaseCb(s >= CLOSE ? 'people' : s >= midAt() ? 'settlements' : 'world');
  }
  let phaseCb = null;

  // ---------- input ----------
  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    return { x: (px - W / 2) / cam.s + cam.x, y: (py - H / 2) / cam.s + cam.y };
  }
  function personAt(w) {
    let best = null, bd = 0.7;
    for (const pr of snap.people) {
      const p = curPos.get(pr[0]);
      const d = Math.hypot(p.x - w.x, p.y - w.y);
      if (d < bd) {
        bd = d;
        best = pr[0];
      }
    }
    return best;
  }
  function wireInput() {
    canvas.addEventListener('wheel', (e) => {
      if (!cam) return;
      e.preventDefault();
      const w = toWorld(e);
      const r = canvas.getBoundingClientRect();
      zoomAnim = null;
      cam.s = Math.min(60, Math.max(Math.min(W / world.W, H / world.H), cam.s * Math.exp(-e.deltaY * 0.0015)));
      cam.x = w.x - (e.clientX - r.left - W / 2) / cam.s;
      cam.y = w.y - (e.clientY - r.top - H / 2) / cam.s;
    }, { passive: false });
    canvas.addEventListener('mousedown', (e) => {
      if (cam) drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) {
        follow = null;
        cam.x = drag.cx - dx / cam.s;
        cam.y = drag.cy - dy / cam.s;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (drag && !drag.moved && e.target === canvas && snap && cam.s >= CLOSE) {
        const id = personAt(toWorld(e));
        selected = id;
        if (id === null) follow = null;
        onSelect && onSelect(id);
      }
      drag = null;
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!snap || drag) return;
      const onPerson = cam.s >= CLOSE && personAt(toWorld(e)) !== null;
      canvas.style.cursor = onPerson ? 'pointer' : 'default';
      if (cam.s >= CLOSE && !onPerson) {
        // close up: name the public building or monument under the pointer
        const w = toWorld(e);
        let b = null, bd = 0.9;
        for (const q of snap.buildings) {
          if (q.kind === 'hut' || !PLACE_NAME[q.kind]) continue;
          const d = Math.hypot(q.x + 0.5 - w.x, q.y + 0.5 - w.y);
          if (d < bd) [b, bd] = [q, d];
        }
        const st = b && snap.settlements.find((t) => t.id === b.settle);
        canvas.title = b && b.mem ? `${b.mem.text}${b.built ? '' : ' (being built)'}${b.mem.down ? ' (thrown down)' : ''}` : b ? `${PLACE_NAME[b.kind]}${st ? ` of ${st.name}` : ''}${b.built ? '' : ' (being built)'}${b.holy ? ` · a place of pilgrimage, fame ${Math.round(b.holy)}` : ''}` : '';
      } else if (cam.s < CLOSE) {
        const w = toWorld(e);
        const st = snap.settlements.find((t) => onMap(t.x, t.y) && Math.hypot(t.x - w.x, t.y - w.y) < Math.max(3, 10 / cam.s));
        canvas.title = st ? `${st.name}: ${st.pop ? `${st.tier} of ${st.pop}, ${st.food} food, ${(snap.clans[st.clan - 1] || {}).name}` : 'abandoned'}` : '';
      } else canvas.title = '';
    });
  }

  return {
    init(el, selectFn) {
      canvas = el;
      ctx = wctx = canvas.getContext('2d');
      onSelect = selectFn;
      setupGL();
      resize();
      new ResizeObserver(resize).observe(canvas);
      wireInput();
      requestAnimationFrame(frame);
    },
    // land value overlay: poor land reddish, rich land green
    setLand(m) {
      if (!m) {
        land = null;
        return;
      }
      const c = document.createElement('canvas');
      c.width = m.w;
      c.height = m.h;
      const g = c.getContext('2d');
      const img = g.createImageData(m.w, m.h);
      for (let i = 0; i < m.v.length; i++) {
        const v = m.v[i];
        let r, gg, b, a;
        if (v <= 0) [r, gg, b, a] = [60, 30, 30, 90];
        else if (v < 0.5) [r, gg, b, a] = [200, 80 + v * 2 * 120, 50, 110];
        else [r, gg, b, a] = [200 - (v - 0.5) * 2 * 140, 200 + (v - 0.5) * 2 * 40, 60, 120 + (v - 0.5) * 2 * 50];
        img.data.set([r, gg, b, a], i * 4);
      }
      g.putImageData(img, 0, 0);
      land = { canvas: c, w: m.w, h: m.h, cell: m.cell };
    },
    setWorld(w) {
      world = { W: w.W, H: w.H, tiles: w.tiles.slice(), res: w.res.slice(), soil: w.soil || null, lodes: w.lodes || [], grain: w.grain || [], fords: w.fords || [], hills: w.hills || null };
      waters = null;
      cutAt.clear();
      fieldHands.clear();
      fieldsSeen = false;
      buildTerrain();
      sky = null;
      groundVer++;
      glWater();
      wearLvl = wearList = lanes = null;
      waysKey = '';
      waysSnap = null;
      oldWayC.clear();
      if (w.wear) setWear(w.wear);
      wornFar = wornLvl = null;
      wornAny = false;
      wornSquares.clear();
      wornFarDirty.clear();
      erodeList = [];
      if (w.erode) setErode(w.erode);
      glGround();
      seenGrid = null;
      fogKey = '';
      if (w.seen) setSeen(w.seen);
      over = null;
      terr = reachWob = null;
      peopleKey = '';
      routes.clear();
      routeCost = null;
      landings.clear();
      landPics.clear();
      landTileSet = new Set();
      berths.clear();
      prevPos.clear();
      wildPrev = new Map();
      wildCur = new Map();
      curPos.clear();
    },
    update(s) {
      if (!world) return;
      if (s.grain) {
        const gk = JSON.stringify(s.grain);
        if (gk !== grainKey) groundVer++;
        grainKey = gk;
        world.grain = s.grain;
      }
      if (s.tileChanges && s.tileChanges.length) groundVer++;
      if (s.tileChanges) {
        if (s.tileChanges.length) overDirty = true;
        const wet = [];
        for (const [i, t, r] of s.tileChanges) {
          const was = world.tiles[i];
          if ((was === T.WATER) !== (t === T.WATER)) wet.push(i);
          if (t === T.FIELD && was === T.FIELD) noteCut(i, world.res[i], r, s.tick);
          world.tiles[i] = t;
          world.res[i] = r;
          paintTile(i, was);
        }
        if (s.tileChanges.length) glWaterDirty = true;
        if (wet.length) glShoreDirty = true;
        if (wet.length) {
          // land won from the water or lost to it: the shore field changes for a few tiles round
          buildShoreRaw();
          waters = null;
          detail.clear();
          landingsVer++;
          berths.clear();
          for (const i of wet) {
            const x = i % world.W, y = (i / world.W) | 0;
            buildShoreUp(x - 9, y - 9, x + 9, y + 9);
            paintRegion(x - 9, y - 9, x + 9, y + 9);
          }
        }
      }
      if (s.wear) setWear(s.wear);
      if (s.erode) setErode(s.erode);
      if (s.seen) setSeen(s.seen);
      gtPrev = snap && s.tick >= snap.tick && s.tick - snap.tick < 400 ? snap.tick : s.tick;
      noteTrades(s);
      noteRaids(s);
      battleMap = new Map((s.battles || []).filter((b) => b[3] != null).map((b) => [b[3], b]));
      noteSides(s);
      noteDrives(s);
      prevPos = curPos;
      curPos = new Map();
      snapSeq++;
      fires = s.settlements.filter((st) => st.pop).map((st) => ({ x: st.x, y: st.y }));
      if (snapSeq % 40 === 0) for (const [id, g] of gait) if (snapSeq - g.seen > 40) gait.delete(id);
      for (const pr of s.people) curPos.set(pr[0], { x: pr[1], y: pr[2] });
      takeWild(s);
      deerPrev = deerCur;
      deerCur = s.deer;
      if (deerPrev.length !== deerCur.length) deerPrev = deerCur;
      snapAt = performance.now();
      snap = s;
      if (!fieldsSeen) {
        fieldsSeen = true;
        firstFields(s.tick);
      } else if (snapSeq % 20 === 0) cartStooks(s.tick);
      noteHands(s);
      if (selected !== null && !curPos.has(selected)) {
        // died, or went over the sea: the card stays open to tell how it ended
        selected = null;
        follow = null;
        onSelect && onSelect(null, 'gone');
      }
    },
    setTies(list) {
      bonds = new Map(list.map((q) => [q.id, q.kind]));
    },
    follow(id, fly) {
      follow = id;
      selected = id;
      // from far out, fly in close to them
      const p = curPos.get(id);
      if (fly && p && cam) zoomAnim = { x: p.x, y: p.y, s: Math.max(cam.s, ZOOM_TARGETS.people) };
    },
    centre() {
      if (snap && cam) {
        follow = null;
        zoomAnim = { x: snap.settlements[0].x, y: snap.settlements[0].y, s: Math.max(cam.s, ZOOM_TARGETS.people) };
      }
    },
    // for checks: the sharp close-up squares held, and how sharp they are
    _detail() {
      return { n: detail.size, P: detailP, dpr, s: cam && cam.s };
    },
    // for checks: the trade trains on their way (x, y, on the water, what they carry) and the routes worked out
    _traffic() {
      return { trains: seenTrains, routes: [...routes.values()].filter((e) => e.r).map((e) => ({ len: e.r.len, wet: e.r.pts.filter((p) => p[2]).length })) };
    },
    // for checks: the landings laid out so far
    _landings() {
      return [...landings].filter(([, L]) => !L.none).map(([id, L]) => ({ id, x: +L.x.toFixed(1), y: +L.y.toFixed(1), level: L.level, size: L.size, wide: +L.wide.toFixed(1), jetties: L.jetties.length, moored: L.moored.length, up: L.up.length, shore: L.shore.map((o) => o.kind) }));
    },
    // for checks: how many buildings could not be fitted, and how many yards found room
    _fit() {
      ensureFit();
      const why = [];
      for (const [id, f] of fit.at) {
        if (!f.miss) continue;
        const B = obb(f.x, f.y, f.r, f.box, f.kb), hits = [];
        near(B.x, B.y, reach(B) + 1, (o) => {
          if (o.id === id) return false;
          if (o.seg) {
            const g = o.seg, [ax, ay] = toLocal(B, g[0], g[1]), [bx, by] = toLocal(B, g[2], g[3]);
            if (segAabb(ax, ay, bx, by, B.hx, B.hy) < g[4] + 0.02) hits.push(g[4] === 0.25 ? 'road' : 'street');
          } else if (o.ring) {
            const [lx, ly] = toLocal(B, o.x, o.y);
            if (Math.hypot(Math.max(Math.abs(lx) - B.hx, 0), Math.max(Math.abs(ly) - B.hy, 0)) < o.ring + 0.02) hits.push('square');
          } else if (obbHit(B, o)) hits.push('b' + o.id);
          return false;
        });
        why.push([id, hits, f.town ? 1 : 0, (fit.at.get(+String(hits.find((x) => x[0] === 'b') || 'b0').slice(1)) || {}).town ? 1 : 0]);
      }
      return { n: fit.at.size, miss: fit.miss, yards: fit.yards.size, ms: +fit.ms.toFixed(1), runs: fit.runs, missed: why.map((w) => w[0]), why };
    },
    zoomTo(level, x, y) {
      if (!snap || !cam) return;
      follow = null;
      if (level === 'world') zoomAnim = { x: world.W / 2, y: world.H / 2, s: Math.min(W / world.W, H / world.H) };
      else zoomAnim = { x: x ?? cam.x, y: y ?? cam.y, s: typeof level === 'number' ? level : ZOOM_TARGETS[level] };
    },
    onPhase(fn) {
      phaseCb = fn;
    },
  };
})();
