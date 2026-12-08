// Pure game logic. No Electron imports, so it can be unit-tested with plain Node.
// Progress is always computed from elapsed wall-clock time, never from tick counts,
// so nothing is lost if the app is hidden, throttled or closed.

const GENERATORS = [
  { id: 'conveyor', name: 'Conveyor Belt', baseCost: 15, baseRate: 0.1 },
  { id: 'press', name: 'Stamping Press', plural: 'Stamping Presses', baseCost: 180, baseRate: 0.5 },
  { id: 'arm', name: 'Robot Arm', baseCost: 2200, baseRate: 2.5 },
  { id: 'smelter', name: 'Smelter', baseCost: 26000, baseRate: 12 },
  { id: 'line', name: 'Assembly Line', baseCost: 310000, baseRate: 62 },
  { id: 'plant', name: 'Mega Plant', baseCost: 3.7e+06, baseRate: 310 },
  { id: 'nano', name: 'Nanofab', baseCost: 4.5e+07, baseRate: 1600 },
  { id: 'fusion', name: 'Fusion Forge', baseCost: 5.4e+08, baseRate: 7800 },
  { id: 'orbital', name: 'Orbital Foundry', baseCost: 6.4e+09, baseRate: 39000 },
  { id: 'asteroid', name: 'Asteroid Miner', baseCost: 7.7e+10, baseRate: 200000 },
  { id: 'dyson', name: 'Dyson Smelter', baseCost: 9.3e+11, baseRate: 980000 },
  { id: 'loom', name: 'Reality Loom', baseCost: 1.1e+13, baseRate: 4.9e+06 },
];

const COST_GROWTH = 1.15;
const UPGRADE_TIERS = [10, 25, 50, 100, 150, 200]; // owned counts that unlock a x2 upgrade
const UPGRADE_COST_MULT = [10, 50, 500, 5000, 5e4, 5e5];
const CLICK_UPGRADES = [
  { id: 'click1', name: 'Better Gloves', cost: 100, desc: 'Clicks are 2x stronger' },
  { id: 'click2', name: 'Power Tools', cost: 5000, desc: 'Clicks are 2x stronger' },
  { id: 'click3', name: 'Exoskeleton', cost: 500000, desc: 'Clicks also earn 1% of your rate' },
];
// How many copies of each machine are drawn on the map. Grows with owned count, then flattens out.
const VISUAL_CAPS = [40, 36, 32, 28, 22, 20, 18, 16, 12, 10, 8, 6];
function visualCount(tier, owned) {
  if (owned <= 0) return 0;
  if (owned <= 8) return Math.min(owned, VISUAL_CAPS[tier]);
  return Math.min(VISUAL_CAPS[tier], 8 + Math.floor(Math.log2(owned / 8) * 6));
}

// Canonical build order for saves made before the map existed: interleave tiers round-robin.
function synthBuildLog(owned) {
  const want = GENERATORS.map((g, i) => visualCount(i, owned[g.id]));
  const log = [];
  for (let round = 0; want.some((w) => w > 0); round++) {
    want.forEach((w, i) => {
      if (w > 0) {
        log.push(i);
        want[i]--;
      }
    });
  }
  return log;
}

const OFFLINE_CAP_MS = 7 * 24 * 3600 * 1000; // a week; generous because it's a leave-it-running game

function newState(now = Date.now()) {
  const owned = {};
  for (const g of GENERATORS) owned[g.id] = 0;
  return {
    version: 1,
    credits: 0,
    totalEarned: 0,
    clicks: 0,
    owned,
    upgrades: {}, // id -> true
    buildLog: [], // tier index of each machine drawn on the map, in the order it was built
    lastUpdate: now,
    startedAt: now,
  };
}

function upgradeList() {
  const list = [];
  for (const g of GENERATORS) {
    UPGRADE_TIERS.forEach((tier, i) => {
      list.push({
        id: `${g.id}_${tier}`,
        gen: g.id,
        need: tier,
        name: `${g.name} Mk ${i + 2}`,
        cost: g.baseCost * UPGRADE_COST_MULT[i],
        desc: `${g.plural || g.name + 's'} are 2x faster`,
      });
    });
  }
  for (const c of CLICK_UPGRADES) list.push({ ...c, gen: null, need: 0 });
  return list;
}
const UPGRADES = upgradeList();
const UPGRADE_BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

function genMultiplier(state, genId) {
  let m = 1;
  for (const tier of UPGRADE_TIERS) if (state.upgrades[`${genId}_${tier}`]) m *= 2;
  return m;
}

function genRate(state, g) {
  return g.baseRate * state.owned[g.id] * genMultiplier(state, g.id);
}

function totalRate(state) {
  let r = 0;
  for (const g of GENERATORS) r += genRate(state, g);
  return r;
}

function genCost(state, genId, qty = 1) {
  const g = GENERATORS.find((x) => x.id === genId);
  const n = state.owned[genId];
  // geometric series: base * r^n * (r^qty - 1) / (r - 1)
  return (g.baseCost * Math.pow(COST_GROWTH, n) * (Math.pow(COST_GROWTH, qty) - 1)) / (COST_GROWTH - 1);
}

function maxAffordable(state, genId) {
  const g = GENERATORS.find((x) => x.id === genId);
  const n = state.owned[genId];
  const c = state.credits;
  const k = Math.floor(
    Math.log((c * (COST_GROWTH - 1)) / (g.baseCost * Math.pow(COST_GROWTH, n)) + 1) / Math.log(COST_GROWTH)
  );
  return Math.max(0, k);
}

function clickValue(state) {
  let v = 1;
  if (state.upgrades.click1) v *= 2;
  if (state.upgrades.click2) v *= 2;
  if (state.upgrades.click3) v += totalRate(state) * 0.01;
  return v;
}

// Advance the simulation to `now`. Returns credits earned in this step.
function advance(state, now = Date.now()) {
  let dt = now - state.lastUpdate;
  if (!(dt > 0)) {
    state.lastUpdate = now; // clock went backwards: don't award or remove anything
    return 0;
  }
  dt = Math.min(dt, OFFLINE_CAP_MS);
  const earned = (totalRate(state) * dt) / 1000;
  state.credits += earned;
  state.totalEarned += earned;
  state.lastUpdate = now;
  return earned;
}

function click(state, now = Date.now()) {
  advance(state, now);
  const v = clickValue(state);
  state.credits += v;
  state.totalEarned += v;
  state.clicks += 1;
  return v;
}

function buyGenerator(state, genId, qty = 1, now = Date.now()) {
  advance(state, now);
  if (qty === 'max') qty = maxAffordable(state, genId);
  if (!(qty >= 1)) return false;
  const cost = genCost(state, genId, qty);
  if (cost > state.credits + 1e-9) return false;
  const tier = GENERATORS.findIndex((g) => g.id === genId);
  const before = visualCount(tier, state.owned[genId]);
  state.credits -= cost;
  state.owned[genId] += qty;
  const after = visualCount(tier, state.owned[genId]);
  for (let k = before; k < after; k++) state.buildLog.push(tier);
  return true;
}

function upgradeVisible(state, u) {
  if (state.upgrades[u.id]) return false;
  if (u.gen) return state.owned[u.gen] >= u.need;
  return state.totalEarned >= u.cost * 0.5;
}

function buyUpgrade(state, upId, now = Date.now()) {
  advance(state, now);
  const u = UPGRADE_BY_ID[upId];
  if (!u || !upgradeVisible(state, u) || u.cost > state.credits) return false;
  state.credits -= u.cost;
  state.upgrades[upId] = true;
  return true;
}

function generatorVisible(state, i) {
  // Show owned ones, plus the next one once you've earned a fraction of its price.
  if (i === 0) return true;
  const g = GENERATORS[i];
  return state.owned[g.id] > 0 || state.totalEarned >= g.baseCost * 0.3;
}

// Is there anything the player can buy right now? Used by the corner widget.
function somethingAffordable(state) {
  for (let i = 0; i < GENERATORS.length; i++) {
    if (generatorVisible(state, i) && genCost(state, GENERATORS[i].id) <= state.credits) return true;
  }
  return UPGRADES.some((u) => upgradeVisible(state, u) && u.cost <= state.credits);
}

function snapshot(state) {
  return {
    credits: state.credits,
    totalEarned: state.totalEarned,
    rate: totalRate(state),
    clickValue: clickValue(state),
    affordable: somethingAffordable(state),
    generators: GENERATORS.map((g, i) => ({
      id: g.id,
      name: g.name,
      owned: state.owned[g.id],
      cost: genCost(state, g.id),
      cost10: genCost(state, g.id, 10),
      maxQty: maxAffordable(state, g.id),
      rateEach: g.baseRate * genMultiplier(state, g.id),
      rate: genRate(state, g),
      level: Math.round(Math.log2(genMultiplier(state, g.id))),
      visible: generatorVisible(state, i),
    })),
    upgrades: UPGRADES.filter((u) => upgradeVisible(state, u))
      .sort((a, b) => a.cost - b.cost)
      .map((u) => ({ id: u.id, name: u.name, desc: u.desc, cost: u.cost })),
    startedAt: state.startedAt,
    buildLog: state.buildLog,
  };
}

// Load from parsed JSON, filling any fields added in later versions.
function restore(raw, now = Date.now()) {
  const s = newState(now);
  if (!raw || typeof raw !== 'object') return s;
  for (const k of ['credits', 'totalEarned', 'clicks', 'lastUpdate', 'startedAt']) {
    if (Number.isFinite(raw[k])) s[k] = raw[k];
  }
  if (raw.owned) for (const g of GENERATORS) if (Number.isFinite(raw.owned[g.id])) s.owned[g.id] = raw.owned[g.id];
  if (raw.upgrades) for (const id of Object.keys(raw.upgrades)) if (UPGRADE_BY_ID[id]) s.upgrades[id] = true;
  const validLog =
    Array.isArray(raw.buildLog) &&
    raw.buildLog.every((t) => Number.isInteger(t) && t >= 0 && t < GENERATORS.length) &&
    GENERATORS.every((g, i) => raw.buildLog.filter((t) => t === i).length === visualCount(i, s.owned[g.id]));
  s.buildLog = validLog ? raw.buildLog.slice() : synthBuildLog(s.owned);
  return s;
}

module.exports = {
  GENERATORS,
  UPGRADES,
  OFFLINE_CAP_MS,
  visualCount,
  newState,
  restore,
  advance,
  click,
  buyGenerator,
  buyUpgrade,
  totalRate,
  genCost,
  maxAffordable,
  snapshot,
};
