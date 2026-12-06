import { BaseStage } from '../entities/BaseStage.js';
import { StageEngine } from '../engines/StageEngine.js';

/**
 * Random Ops — a seeded random stage.
 * The layout only changes when RandomOpsStage.reroll() is called (the in-stage
 * RANDOMIZE button). Restart, Menu, mode switching and page reload reuse the seed.
 * Enemies are read from StageEngine.enemyRegistry, so new enemies join automatically,
 * but each stage only draws 7-15 random enemy TYPES from it (POOL_MIN / POOL_MAX).
 * (Give an enemy `this.randomizable = false` to keep it out of the pool.)
 */

// ───────────── Tuning knobs ─────────────
export const LIVES = 5;
const BOSS_CHANCE = 0.03;      // boss as the final wave
const AMBUSH_CHANCE = 0.12;    // enemies already on the map
const MIN_ENEMIES = 20;       // per stage, boss and pre-placed included
const MAX_ENEMIES = 100;
const POOL_MIN = 7;           // how many different enemy types a stage may use
const POOL_MAX = 15;          // (picked at random from every registered enemy)
const SEED_KEY = 'td-random-seed-v1';

export const SIZES = {
  SMALL:  { weight: 3, cols: [7, 9],   rows: [5, 6], spawns: [[1, 6], [2, 4]],                 goals: [[1, 7], [2, 3]],         waves: [3, 5], enemies: [20, 35] },
  MEDIUM: { weight: 4, cols: [9, 11],  rows: [6, 7], spawns: [[1, 3], [2, 5], [3, 2]],         goals: [[1, 5], [2, 4], [3, 1]], waves: [4, 7], enemies: [30, 60] },
  LARGE:  { weight: 3, cols: [12, 15], rows: [7, 9], spawns: [[1, 1], [2, 3], [3, 4], [4, 2]], goals: [[1, 3], [2, 4], [3, 3]], waves: [6, 10], enemies: [50, 100] }
};
// Deployment limit (max friendly units on the field at once), by map size.
export const DEPLOY_LIMITS = { SMALL: [8, 9], MEDIUM: [8, 10], LARGE: [10, 12] };
const DEPLOY_LIMIT_FLOOR = 4;   // Challenge Mode never lowers it below this
const BANNABLE = ['VANGUARD', 'GUARD', 'DEFENDER', 'SNIPER', 'CASTER', 'MEDIC', 'SUPPORTER', 'SPECIALIST'];

// ───────────── Seed & RNG ─────────────
let memorySeed = null;
const newSeed = () => Math.floor(Math.random() * 0xffffffff) >>> 0;

function storeSeed(seed) {
  memorySeed = seed;
  try { localStorage.setItem(SEED_KEY, String(seed)); } catch { /* memory only */ }
}

function currentSeed() {
  if (memorySeed !== null) return memorySeed;
  let saved = null;
  try { saved = localStorage.getItem(SEED_KEY); } catch { /* memory only */ }
  if (saved === null) storeSeed(newSeed());
  else memorySeed = Number(saved) >>> 0;
  return memorySeed;
}

export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    float: (lo, hi) => lo + next() * (hi - lo),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    weighted: (pairs) => { // [[value, weight], ...]
      let r = next() * pairs.reduce((s, p) => s + p[1], 0);
      for (const [value, w] of pairs) if ((r -= w) < 0) return value;
      return pairs[pairs.length - 1][0];
    },
    shuffle: (list) => {
      const a2 = [...list];
      for (let i = a2.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a2[i], a2[j]] = [a2[j], a2[i]];
      }
      return a2;
    }
  };
  return rng;
}

// ───────────── Map generation ─────────────
export const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function edgeCells(side, cols, rows) {
  const out = [];
  if (side === 'L' || side === 'R') {
    for (let y = 0; y < rows; y++) out.push({ x: side === 'L' ? 0 : cols - 1, y });
  } else {
    for (let x = 1; x < cols - 1; x++) out.push({ x, y: side === 'T' ? 0 : rows - 1 });
  }
  return out;
}

function placeBoxes(rng, cols, rows, layout, spawnCount, goalCount, cluster) {
  const taken = [];
  const free = (c, gap) => taken.every(t => manhattan(t, c) >= gap);
  const goals = [];
  const spawns = [];

  let goalPool;
  if (layout === 'SIEGE') { // goals inland, enemies close in from the edges
    goalPool = [];
    for (let y = 1; y < rows - 1; y++) {
      for (let x = Math.floor(cols * 0.35); x <= Math.ceil(cols * 0.65); x++) goalPool.push({ x, y });
    }
  } else {
    goalPool = edgeCells('R', cols, rows);
    if (layout === 'WILD') goalPool.push(...edgeCells('B', cols, rows).filter(c => c.x > cols * 0.55));
  }

  for (let i = 0; i < goalCount; i++) {
    let pool = rng.shuffle(goalPool).filter(c => free(c, 2));
    if (i > 0 && cluster) pool.sort((a, b) => manhattan(a, goals[0]) - manhattan(b, goals[0]));
    else if (i > 0) pool.sort((a, b) =>
      Math.min(...goals.map(g => manhattan(b, g))) - Math.min(...goals.map(g => manhattan(a, g))));
    if (!pool.length) return null;
    goals.push(pool[0]);
    taken.push(pool[0]);
  }

  const sides = layout === 'LANES' ? ['L'] : layout === 'WILD' ? ['L', 'T', 'B'] : ['L', 'T', 'B', 'R'];
  const order = rng.shuffle(sides);
  const minRun = Math.max(5, Math.floor((cols + rows) * 0.35));
  for (let i = 0; i < spawnCount; i++) {
    let cell = null;
    for (let k = 0; k < order.length && !cell; k++) {
      let pool = edgeCells(order[(i + k) % order.length], cols, rows);
      if (layout === 'WILD') pool = pool.filter(c => c.x < cols * 0.6);
      cell = rng.shuffle(pool).find(c => free(c, 3) && goals.every(g => manhattan(c, g) >= minRun));
    }
    if (!cell) return null;
    spawns.push(cell);
    taken.push(cell);
  }
  return { spawns, goals };
}

// Cheapest path over a noisy cost field: noise makes it wander, reuse decides merge vs split.
export function findPath(from, to, cols, rows, cost, blocked) {
  const key = (x, y) => y * cols + x;
  const best = new Map([[key(from.x, from.y), 0]]);
  const prev = new Map();
  const open = [{ x: from.x, y: from.y, d: 0 }];
  while (open.length) {
    let m = 0;
    for (let i = 1; i < open.length; i++) if (open[i].d < open[m].d) m = i;
    const cur = open.splice(m, 1)[0];
    if (cur.x === to.x && cur.y === to.y) {
      const path = [{ x: cur.x, y: cur.y }];
      let k = key(cur.x, cur.y);
      while (prev.has(k)) {
        k = prev.get(k);
        path.unshift({ x: k % cols, y: Math.floor(k / cols) });
      }
      return path;
    }
    for (const [dx, dy] of DIRS) {
      const x = cur.x + dx;
      const y = cur.y + dy;
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      const k = key(x, y);
      if (blocked.has(k) && !(x === to.x && y === to.y)) continue;
      const d = cur.d + cost(x, y);
      if (d < (best.get(k) ?? Infinity)) {
        best.set(k, d);
        prev.set(k, key(cur.x, cur.y));
        open.push({ x, y, d });
      }
    }
  }
  return null;
}

// Keep only start, corners and end
export function toWaypoints(path) {
  return path.filter((p, i) => {
    if (i === 0 || i === path.length - 1) return true;
    const a = path[i - 1];
    const b = path[i + 1];
    return (p.x - a.x) !== (b.x - p.x) || (p.y - a.y) !== (b.y - p.y);
  }).map(p => ({ x: p.x, y: p.y, wait: 0 }));
}

function tryMap(rng, sizeName, hooks = {}) {
  const size = SIZES[sizeName];
  const cols = rng.int(...size.cols);
  const rows = rng.int(...size.rows);
  const layout = rng.weighted([['LANES', 4], ['SIEGE', sizeName === 'SMALL' ? 0 : 2], ['WILD', 3]]);
  const spawnCount = rng.weighted(size.spawns);
  const goalCount = rng.weighted(size.goals);
  const cluster = rng.chance(0.5);
  const boxes = placeBoxes(rng, cols, rows, layout, spawnCount, goalCount, cluster);
  if (!boxes) return null;
  const { spawns, goals } = boxes;

  const key = (c) => c.y * cols + c.x;
  const grid = Array.from({ length: rows }, () => Array(cols).fill(0));
  const noise = Array.from({ length: cols * rows }, () => rng.float(0, rng.chance(0.15) ? 14 : 5));
  const reuse = rng.pick([0.35, 0.8, 1.8]); // <1 funnels into chokepoints, >1 splits lanes
  const cost = (x, y) => (1 + noise[y * cols + x]) * (grid[y][x] === 1 ? reuse : 1);
  const blocked = new Set([...spawns, ...goals].map(key));

  // Every spawner and every goal appears in at least one route
  const routes = {};
  const paths = [];
  const pairs = [];
  const pairCount = Math.max(spawns.length, goals.length);
  for (let i = 0; i < pairCount; i++) {
    const from = spawns[i % spawns.length];
    const to = goals[i % goals.length];
    const path = findPath(from, to, cols, rows, cost, blocked);
    if (!path) return null;
    for (const c of path) grid[c.y][c.x] = 1;
    paths.push(path);
    pairs.push({ from, to });
    const points = toWaypoints(path);
    if (points.length > 2 && rng.chance(0.25)) points[rng.int(1, points.length - 2)].wait = rng.int(1, 3);
    routes[`lane_${i + 1}`] = points;
  }

  // Optional hook (random_terrain.js): may edit paths / routes / grid in place, or return false to reject this map
  if (hooks.afterPaths?.({ rng, cols, rows, grid, cost, blocked, spawns, goals, paths, pairs, routes }) === false) return null;

  // Occasionally open up some ground beside the lanes (extra melee spots)
  const openness = rng.pick([0, 0.05, 0.15, 0.3]);
  const lane = paths.flat();
  for (const c of lane) {
    for (const [dx, dy] of DIRS) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (grid[y]?.[x] === 0 && rng.chance(openness * 0.5)) grid[y][x] = 1;
    }
  }

  // High ground next to walkable tiles; some maps are deliberately starved of it
  const candidates = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (grid[y][x] === 0 && DIRS.some(([dx, dy]) => grid[y + dy]?.[x + dx] === 1)) candidates.push({ x, y });
    }
  }
  const walkable = grid.flat().filter(t => t === 1).length;
  const density = rng.pick([0.25, 0.4, 0.55]);
  const highCount = Math.max(3 + spawnCount, Math.round(walkable * density));
  if (candidates.length < highCount) return null;
  for (const c of rng.shuffle(candidates).slice(0, highCount)) grid[c.y][c.x] = 2;

  for (const s of spawns) grid[s.y][s.x] = 8;
  for (const g of goals) grid[g.y][g.x] = 9;

  const map = { sizeName, layout, cols, rows, grid, routes, paths, spawns, goals };
  if (hooks.afterMap?.(map) === false) return null; // optional hook: add features on the finished map
  return map;
}

export function generateMap(rng, hooks = {}) {
  const sizeName = rng.weighted(Object.entries(SIZES).map(([name, s]) => [name, s.weight]));
  for (let attempt = 0; attempt < 200; attempt++) {
    const map = tryMap(rng, sizeName, hooks);
    if (map) return map;
  }
  throw new Error('Random Ops: could not generate a map');
}

// ───────────── Enemies & waves ─────────────
export function readRoster(rng) {
  const all = [];
  for (const id of [...StageEngine.enemyRegistry.keys()].sort()) {
    const e = StageEngine.createEnemyInstancePreview(id);
    if (!e || e.randomizable === false) continue;
    const threat = e.maxHp * (1 + (e.def || 0) / 600) * (1 + (e.res || 0) / 100) + (e.atk || 0) * 5;
    all.push({ id, threat, elite: e.rank === 'ELITE', boss: !!e.isBoss });
  }

  // Only POOL_MIN..POOL_MAX enemy types are used per stage, however many exist.
  // Seeded, so the same seed always gets the same pool.
  const want = rng.int(POOL_MIN, POOL_MAX);
  const chosen = all.length > want ? rng.shuffle(all).slice(0, want) : [...all];

  // Never end up with a pool of only bosses
  if (chosen.length && !chosen.some(e => !e.boss)) {
    const firstNormal = all.find(e => !e.boss);
    if (firstNormal) chosen[chosen.length - 1] = firstNormal;
  }

  const normal = chosen.filter(e => !e.boss).map(({ id, threat, elite }) => ({ id, threat, elite }));
  const bosses = chosen.filter(e => e.boss).map(({ id, threat, elite }) => ({ id, threat, elite }));
  if (!normal.length) normal.push({ id: 'originium_slug', threat: 2800, elite: false });
  normal.sort((a, b) => a.threat - b.threat);
  return { normal, bosses };
}

// Tougher enemies are rarer, and more likely late in the stage
function pickEnemy(rng, pool, progress) {
  const floor = pool[0].threat;
  return rng.weighted(pool.map(e => [e, Math.pow(floor / e.threat, 1 - 0.7 * progress)]));
}

export function generateWaves(rng, map, roster, ambushCount) {
  const size = SIZES[map.sizeName];
  const routeNames = Object.keys(map.routes).filter(n => n.startsWith('lane_'));
  const waveCount = rng.int(...size.waves);
  const waves = [];
  const boss = roster.bosses.length && rng.chance(BOSS_CHANCE) ? rng.pick(roster.bosses) : null;

  // Pick the stage total first, then split it so later waves are bigger
  const total = Math.max(MIN_ENEMIES, Math.min(MAX_ENEMIES, rng.int(...size.enemies)));
  const regular = total - ambushCount - (boss ? 1 : 0);
  const weights = Array.from({ length: waveCount }, (_, w) => (1 + w * 0.25) * rng.float(0.8, 1.2));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map(v => Math.floor((v / weightSum) * regular));
  for (let left = regular - counts.reduce((a, b) => a + b, 0), w = waveCount - 1; left > 0; left--, w--) {
    counts[(w + waveCount) % waveCount]++;
  }
  let time = rng.float(8, 12);
  let routeCursor = rng.int(0, routeNames.length - 1);

  for (let w = 0; w < waveCount; w++) {
    const progress = waveCount > 1 ? w / (waveCount - 1) : 1;
    const count = counts[w];
    // How many lanes attack at once in this wave
    const spread = w === 0 ? 1 : rng.int(1, Math.min(routeNames.length, 1 + Math.ceil(progress * 3)));
    const lanes = Array.from({ length: spread }, () => routeNames[routeCursor++ % routeNames.length]);
    let elites = 0;
    const eliteCap = w === 0 ? 0 : Math.ceil(progress * count / 6);
    const gap = rng.float(1.0, 2.4);

    for (let i = 0; i < count; i++) {
      const allowed = roster.normal.filter(e => !e.elite || elites < eliteCap);
      const enemy = pickEnemy(rng, allowed.length ? allowed : roster.normal, progress);
      if (enemy.elite) elites++;
      waves.push({ time: +time.toFixed(1), enemyId: enemy.id, level: 0, route: lanes[i % lanes.length], group: w + 1 });
      time += gap;
    }
    time += rng.float(9, 16);
  }

  let groups = waveCount;
  if (boss) {
    groups++;
    waves.push({ time: +(time + 5).toFixed(1), enemyId: boss.id, level: 0, route: rng.pick(routeNames), group: groups });
  }
  return { waves, waveCount: groups };
}

// Rare enemies already standing on the map. They stay still until their timer ends.
export function generateAmbush(rng, map, roster) {
  if (!rng.chance(AMBUSH_CHANCE)) return [];
  const used = new Set();
  const spots = [];
  map.paths.forEach((path) => {
    for (let i = 2; i < path.length - 4; i++) spots.push({ path, i });
  });
  const out = [];
  const wanted = rng.int(1, 3);
  const weak = roster.normal.filter(e => !e.elite);
  for (const { path, i } of rng.shuffle(spots)) {
    if (out.length >= wanted) break;
    const cell = path[i];
    const k = `${cell.x},${cell.y}`;
    const isBox = map.grid[cell.y][cell.x] !== 1;
    if (used.has(k) || isBox) continue;
    used.add(k);
    const name = `ambush_${out.length + 1}`;
    map.routes[name] = toWaypoints(path.slice(i));
    out.push({
      enemyId: pickEnemy(rng, weak.length ? weak : roster.normal, 0.3).id,
      level: 0,
      route: name,
      dormant: rng.int(25, 50)
    });
  }
  return out;
}

export function generateChallenge(rng, map, deploymentLimit) {
  const deployable = [];
  map.grid.forEach((row, y) => row.forEach((t, x) => { if (t === 1 || t === 2) deployable.push({ x, y }); }));
  const sealCount = Math.floor(deployable.length * rng.float(0.1, 0.2));
  const restrictions = {
    sealedTiles: rng.shuffle(deployable).slice(0, sealCount),
    enemyLevelOffset: 1,
    enemyStatMultiplier: { hp: +rng.float(1.1, 1.3).toFixed(2), atk: +rng.float(1.1, 1.25).toFixed(2) },
    bossStatMultiplier: { hp: 1.25, atk: 1.15 }
  };
  if (rng.chance(0.6)) restrictions.bannedClasses = [rng.pick(BANNABLE)];
  if (rng.chance(0.35)) restrictions.dpCostMultiplier = { GLOBAL: rng.pick([1.15, 1.25]) };
  // Drawn last so existing seeds keep the same sealed tiles / bans / multipliers
  if (rng.chance(0.6)) {
    restrictions.deploymentLimit = Math.max(DEPLOY_LIMIT_FLOOR, deploymentLimit - rng.int(1, 3));
  }
  return restrictions;
}

export class RandomOpsStage extends BaseStage {
  static reroll() {
    let seed = newSeed();
    if (seed === currentSeed()) seed = (seed + 1) >>> 0;
    storeSeed(seed);
  }

  constructor(mode = 'NORMAL', seed = currentSeed()) {
    // Separate streams: adding enemies can change the waves, never the map
    const map = generateMap(makeRng(seed));
    const roster = readRoster(makeRng(seed ^ 0x2c1b3c6d)); // its own stream: pool never changes the map
    const preplaced = generateAmbush(makeRng(seed ^ 0x51ed270b), map, roster);
    const { waves, waveCount } = generateWaves(makeRng(seed ^ 0x9e3779b9), map, roster, preplaced.length);
    // Own stream, so the limit never changes the map, enemies or waves of a seed
    const deploymentLimit = makeRng(seed ^ 0x3c6ef372).int(...DEPLOY_LIMITS[map.sizeName]);

    super({
      name: `Random Ops #${seed.toString(36).toUpperCase()}`,
      mode,
      startingDP: 12 + (map.spawns.length - 1) * 4 + (preplaced.length ? 4 : 0),
      maxLife: LIVES,
      deploymentLimit,
      grid: map.grid,
      routes: map.routes,
      waves,
      challengeRestrictions: generateChallenge(makeRng(seed ^ 0x7f4a7c15), map, deploymentLimit)
    });
    this.preplaced = preplaced;
    this.waveCount = waveCount;
    this.layout = map.layout;
  }
}
