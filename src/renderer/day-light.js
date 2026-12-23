// The light over the map through the day: the colours of sunrise and sunset, the moon and its phases, how late the
// fires burn and the lamps stay lit, and (glsl) how firelight falls on the ground and is cut off by what stands in
// its way. It is for the eye only: the simulation knows nothing but the hour people go to bed.
const DayLight = (() => {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const smooth = (a, b, v) => {
    const f = clamp01((v - a) / (b - a));
    return f * f * (3 - 2 * f);
  };
  // tod: the time of day, 0 (people get up) to 1; they go to bed at .76. Night falls over the evening and lifts
  // again on both sides of 0, so these count the small hours as less than 0.
  const early = (tod) => (tod > 0.88 ? tod - 1 : tod);
  const DAWN0 = -0.06, DAWN1 = 0.05, DUSK0 = 0.685, DUSK1 = 0.8;

  // how dark it is, 0 by day to 1 at night
  function dark(tod) {
    const e = early(tod);
    return e < 0.4 ? 1 - smooth(DAWN0, DAWN1, e) : smooth(DUSK0, DUSK1, e);
  }
  // how low and warm the sun stands: the evening glows longer and stronger than the morning
  function warm(tod) {
    const e = early(tod);
    if (e < 0.4) return 0.75 * smooth(-0.02, 0.035, e) * (1 - smooth(0.05, 0.13, e));
    return smooth(0.58, 0.67, e) * (1 - smooth(0.695, 0.762, e));
  }

  // what the light of the sky does to the colours of the land: [time, r, g, b]
  const NIGHT = [0.255, 0.325, 0.53];
  const KEYS = [
    [-0.07, ...NIGHT],
    [-0.035, 0.36, 0.41, 0.61], // the first grey
    [-0.005, 0.55, 0.55, 0.73],
    [0.02, 0.88, 0.79, 0.84], // rose
    [0.05, 1.04, 0.97, 0.92],
    [0.11, 1, 1, 1],
    [0.6, 1, 1, 1],
    [0.665, 1.03, 0.94, 0.82], // gold
    [0.705, 0.95, 0.79, 0.74], // red
    [0.74, 0.66, 0.6, 0.8], // violet
    [0.77, 0.43, 0.48, 0.73], // the blue hour
    [0.815, ...NIGHT],
    [0.9, ...NIGHT],
  ];
  function sky(tod) {
    const e = early(tod);
    if (e <= KEYS[0][0]) return NIGHT.slice();
    for (let k = 1; k < KEYS.length; k++) {
      const a = KEYS[k - 1], b = KEYS[k];
      if (e > b[0]) continue;
      const f = smooth(a[0], b[0], e);
      return [1, 2, 3].map((i) => a[i] + (b[i] - a[i]) * f);
    }
    return NIGHT.slice();
  }

  // the colour of the low sun in the evening: gold, then red as it goes down
  function duskGlow(tod) {
    const f = smooth(0.64, 0.75, tod);
    return [1.08, 0.88 - 0.18 * f, 0.64 - 0.02 * f];
  }

  // The moon of the night that ends (or began) at this tick: how full it is, 0 to 1, and which way it stands in the
  // sky, crossing from one side of the view to the other. It comes round in eight nights, two years of the game.
  const DAY = 480, MOON = 8;
  function moon(tick, tod) {
    const night = Math.floor((tick || 0) / DAY + 0.5), full = 0.5 - 0.5 * Math.cos(((night % MOON) / MOON) * Math.PI * 2);
    const across = clamp01((early(tod) + (tod > 0.88 ? 1 : 0) - 0.74) / 0.3); // 0 as it rises, 1 as it sets
    const f = tod < 0.4 ? 1 : across;
    return { full, x: 0.75 - 1.5 * f, y: -0.5 - 0.15 * Math.sin(f * Math.PI) };
  }

  // Fires in the open: built up at supper, burnt down to embers in the small hours, raked up again at daybreak
  function hearth(tod) {
    const e = early(tod);
    return e < 0.4 ? 0.6 + 0.4 * smooth(-0.04, 0.02, e) : 1 - 0.4 * smooth(0.8, 0.88, e);
  }
  // The lamp in a house: lit as it gets dark, out when the household goes to bed, some sooner and some later, and
  // here and there one burns all night. r1, r2: two numbers of the house's own, 0 to 1.
  // What is left when the lamp is out is the hearth's glow under the door.
  const EMBER = 0.12;
  function lamp(tod, r1, r2) {
    const e = early(tod);
    if (r2 > 0.92) return dark(tod) > 0 ? 1 : 0;
    if (e < 0.4) {
      const up = -0.045 + r1 * 0.05; // the early risers
      return Math.max(EMBER, smooth(up, up + 0.008, e));
    }
    const lit = 0.69 + r2 * 0.05, out = 0.785 + r1 * r1 * 0.09;
    return smooth(lit, lit + 0.01, e) * (EMBER + (1 - EMBER) * (1 - smooth(out, out + 0.01, e)));
  }
  // mist lying in the low places at daybreak, on two mornings in three outside high summer's drought
  function mist(tick, tod) {
    const e = early(tod), day = Math.floor((tick || 0) / DAY + 0.5);
    return day % 3 === 2 ? 0 : 0.42 * smooth(-0.05, 0.0, e) * (e < 0.4 ? 1 - smooth(0.03, 0.12, e) : 0);
  }

  // ---- on the graphics card ----
  const MAX_FIRES = 12;
  // The light of every fire and lamp, worked out into a picture of its own at half the screen's size. Lamps come as
  // soft spots painted by tribe-map.js (uLamps). The open fires are worked out here: from each spot the way to the
  // fire is followed over the height mask, and whatever stands taller than the straight line to the flames keeps
  // the light off it. So people round the fire throw long shadows outward, and a house leaves dark behind it.
  const fireFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uLamps;
uniform sampler2D uMask;    // alpha: how tall what stands here is, 1 = HMAX tiles
uniform vec4 uCam;
uniform vec4 uView;
uniform vec4 uFireN;        // x: how many fires
uniform vec4 uFires[${MAX_FIRES}]; // where on the screen (px), how far its light reaches (tiles), how bright
const float HMAX = 1.4;     // the same as MASK_H in tribe-map.js
const float FLAME = 0.62;   // how high the light comes from, tiles
void main() {
  vec3 sum = texture(uLamps, vUV).rgb;
  vec2 px = vUV * uView.xy;
  float s = uCam.z, here = textureLod(uMask, vUV, 0.0).a * HMAX;
  for (int k = 0; k < ${MAX_FIRES}; k++) {
    if (float(k) >= uFireN.x) break;
    vec4 f = uFires[k];
    vec2 to = (f.xy - px) / s; // tiles
    float d = length(to);
    if (d >= f.z) continue;
    float edge = 1.0 - d / f.z, near = 1.0 / (1.0 + d * d / (f.z * f.z * 0.055));
    float I = f.w * near * smoothstep(0.0, 0.55, edge);
    // the steps: some four to the tile, up to just short of the fire (its own stones cast nothing)
    float sh = 0.0, way = d - 0.55;
    if (way > 0.0 && s > 7.0) {
      float n = clamp(ceil(way * 4.0), 4.0, 28.0);
      for (float j = 1.0; j <= n; j += 1.0) {
        float a = (j - 0.5) / n * way;
        float line = mix(here, FLAME, a / d);
        float m = textureLod(uMask, (px + to / d * a * s) / uView.xy, 0.0).a * HMAX;
        // softer the farther what casts it is from here
        sh = max(sh, smoothstep(0.0, 0.1 + 0.05 * a, m - max(line - 0.12, here + 0.04)) * (1.0 - 0.05 * a));
      }
    }
    // yellow by the flames, redder where it is faint
    vec3 c = mix(vec3(1.0, 0.45, 0.16), vec3(1.0, 0.62, 0.27), clamp(near * 1.5, 0.0, 1.0));
    sum += c * I * (1.0 - 0.86 * sh);
  }
  // many lamps together get no brighter than one good fire, and keep their colour
  float m = max(sum.r, max(sum.g, sum.b));
  finalColor = vec4(m > 0.0 ? sum * (1.0 - exp(-1.5 * m)) / m : sum, 1.0);
}`;

  // for the last pass: the land under the sky's light, then the fires' (needs uLight, uMask, uLand, noise())
  const glsl = `
uniform vec4 uSky;  // what the sky's light does to the colours of the land; how full the moon is
uniform vec4 uGlow; // the colour of the low sun; a: how much of it there is
uniform sampler2D uMask;
// firelight where it falls: on the ground all of it, on a roof seen from above little, and most of that on the edge
// that faces the fire
vec3 fireAt(vec2 uv, float s) {
  vec3 L = texture(uLight, uv).rgb;
  float roof = smoothstep(0.335, 0.4, texture(uMask, uv).a);
  vec2 e = vec2(max(1.0, 0.1 * s)) / uView.xy, w = e * 3.0;
  vec2 rise = vec2(texture(uMask, uv + vec2(e.x, 0.0)).a - texture(uMask, uv - vec2(e.x, 0.0)).a, texture(uMask, uv + vec2(0.0, e.y)).a - texture(uMask, uv - vec2(0.0, e.y)).a);
  vec2 toward = vec2(texture(uLight, uv + vec2(w.x, 0.0)).r - texture(uLight, uv - vec2(w.x, 0.0)).r, texture(uLight, uv + vec2(0.0, w.y)).r - texture(uLight, uv - vec2(0.0, w.y)).r);
  float face = clamp(-dot(rise, toward) * 14.0, -0.5, 1.0);
  return L * (1.0 - 0.72 * roof) * (1.0 + face);
}
`;

  return { dark, warm, sky, duskGlow, moon, hearth, lamp, mist, smooth, MAX_FIRES, fireFrag, glsl };
})();
if (typeof module !== 'undefined') module.exports = DayLight;
