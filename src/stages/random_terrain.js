import { BaseStage } from '../entities/BaseStage.js';
import { TERRAIN } from '../utils/terrain.js';
import {
  LIVES, DEPLOY_LIMITS, DIRS, manhattan, makeRng, findPath, toWaypoints,
  generateMap, readRoster, generateAmbush, generateWaves, generateChallenge
} from './random_ops.js';

/**
 * Random Terrain — Random Ops plus terrain features.
 * Reuses random_ops' map / enemy / wave generator and plugs into its two hooks:
 *   afterPaths  places Fences ON the lanes and re-routes those lanes around them
 *               (the map is rejected if a lane can no longer reach its Blue Box)
 *   afterMap    places Tunnels, Holes and Heat Pumps on the finished map
 * Everything terrain-related draws from its own seeded stream, so it never changes
 * the enemies or waves of a seed. (The map itself differs from Random Ops for the
 * same seed, because fences re-route lanes before the rest of the map is built.)
 *
 * Own seed key: RANDOMIZE here does not touch the Random Ops seed.
 */

// ───────────── Tuning knobs ─────────────
const FRIENDLY_COUNT = [1, 3];   // Fence / Hole features per stage
const ENEMY_COUNT = [1, 3];      // Tunnel / Heat Pump features per stage
const TUNNEL_DELAY = [3, 5];     // seconds spent inside a tunnel
const PUMP_SIZE = [2, 3];        // tiles per Heat Pump patch
const PUMP_INTERVAL = [5, 9];    // seconds between eruptions
const PUMP_DAMAGE = [200, 300, 400, 500]; // TRUE damage per eruption
const SEED_KEY = 'td-random-terrain-seed-v1';

// ───────────── Seed ─────────────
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

// ───────────── Feature plan & placement ─────────────
function makePlan(seed) {
  const rng = makeRng(seed ^ 0x6a09e667);
  const friendly = Array.from({ length: rng.int(...FRIENDLY_COUNT) }, () => rng.pick([TERRAIN.FENCE, TERRAIN.HOLE]));
  const enemy = Array.from({ length: rng.int(...ENEMY_COUNT) }, () => rng.pick(['TUNNEL', TERRAIN.HEAT_PUMP]));
  const count = (list, v) => list.filter(t => t === v).length;
  return {
    rng,
    fences: count(friendly, TERRAIN.FENCE),
    holes: count(friendly, TERRAIN.HOLE),
    tunnels: count(enemy, 'TUNNEL'),
    pumps: count(enemy, TERRAIN.HEAT_PUMP),
    fenceCells: [],
    entries: []
  };
}

// Hook 1: put each Fence on a lane tile and re-route every lane that used it.
function placeFences(ctx, plan) {
  const { rng, cols, rows, grid, cost, blocked, spawns, goals, paths, pairs, routes } = ctx;
  const key = (c) => c.y * cols + c.x;
  const boxes = [...spawns, ...goals];
  plan.fenceCells = [];
  const fenceKeys = new Set();

  for (let tries = 0; plan.fenceCells.length < plan.fences && tries < 60; tries++) {
    const cells = paths.flatMap(p => p.slice(2, p.length - 2));
    const c = rng.pick(cells);
    if (fenceKeys.has(key(c)) || boxes.some(b => manhattan(b, c) <= 2)) continue;

    const trialBlocked = new Set([...blocked, ...fenceKeys, key(c)]);
    const rerouted = new Map();
    let ok = true;
    for (let i = 0; i < paths.length && ok; i++) {
      if (!paths[i].some(p => p.x === c.x && p.y === c.y)) continue;
      const np = findPath(pairs[i].from, pairs[i].to, cols, rows, cost, trialBlocked);
      if (np) rerouted.set(i, np); else ok = false;
    }
    if (!ok) continue;

    for (const [i, np] of rerouted) {
      paths[i] = np;
      for (const p of np) grid[p.y][p.x] = 1;
      routes[`lane_${i + 1}`] = toWaypoints(np);
    }
    fenceKeys.add(key(c));
    plan.fenceCells.push({ x: c.x, y: c.y });
  }
  return plan.fenceCells.length === plan.fences;
}

// Hook 2: Tunnels, Heat Pumps and Holes on the finished map.
function placeFeatures(plan, map) {
  const { rng } = plan;
  const { grid, paths, spawns, goals, cols, rows } = map;
  const key = (c) => c.y * cols + c.x;
  const boxes = [...spawns, ...goals];
  const laneKeys = new Set(paths.flat().map(key));
  const used = new Set(plan.fenceCells.map(key));
  const entries = plan.fenceCells.map(c => ({ type: TERRAIN.FENCE, x: c.x, y: c.y }));
  const inBounds = (c) => c.x >= 0 && c.y >= 0 && c.x < cols && c.y < rows;

  // Tunnels: entrance and exit both on one lane, exit further along it
  for (let n = 1; n <= plan.tunnels; n++) {
    let placed = false;
    for (let t = 0; t < 60 && !placed; t++) {
      const path = rng.pick(paths);
      if (path.length < 9) continue;
      const i = rng.int(2, path.length - 7);
      const j = rng.int(i + 4, path.length - 3);
      const a = path[i];
      const b = path[j];
      if (used.has(key(a)) || used.has(key(b)) || grid[a.y][a.x] !== 1 || grid[b.y][b.x] !== 1) continue;
      const id = `tunnel_${n}`;
      entries.push({
        type: TERRAIN.TUNNEL_IN, x: a.x, y: a.y, id,
        delay: +rng.float(...TUNNEL_DELAY).toFixed(1),
        exitX: b.x, exitY: b.y,
        exitRoute: toWaypoints(path.slice(j))
      });
      entries.push({ type: TERRAIN.TUNNEL_OUT, x: b.x, y: b.y, id });
      used.add(key(a));
      used.add(key(b));
      placed = true;
    }
    if (!placed) return false;
  }

  // Heat Pump patches: short clusters of deployable tiles, anywhere
  for (let n = 1; n <= plan.pumps; n++) {
    const starts = [];
    grid.forEach((row, y) => row.forEach((g, x) => {
      if ((g === 1 || g === 2) && !used.has(key({ x, y }))) starts.push({ x, y });
    }));
    if (!starts.length) return false;
    const tiles = [rng.pick(starts)];
    used.add(key(tiles[0]));
    const size = rng.int(...PUMP_SIZE);
    while (tiles.length < size) {
      const next = tiles.flatMap(t => DIRS.map(([dx, dy]) => ({ x: t.x + dx, y: t.y + dy })))
        .filter(c => inBounds(c) && (grid[c.y][c.x] === 1 || grid[c.y][c.x] === 2) && !used.has(key(c)));
      if (!next.length) break;
      const c = rng.pick(next);
      tiles.push(c);
      used.add(key(c));
    }
    const interval = rng.int(...PUMP_INTERVAL);
    const damage = rng.pick(PUMP_DAMAGE);
    const phase = +rng.float(1, interval).toFixed(1);
    for (const t of tiles) {
      entries.push({ type: TERRAIN.HEAT_PUMP, x: t.x, y: t.y, group: `pump_${n}`, interval, damage, phase });
    }
  }

  // Holes: replace a wall (or, failing that, high ground) right beside a lane
  for (let n = 0; n < plan.holes; n++) {
    const walls = [];
    const highs = [];
    grid.forEach((row, y) => row.forEach((g, x) => {
      const c = { x, y };
      if ((g !== 0 && g !== 2) || used.has(key(c)) || boxes.some(b => manhattan(b, c) <= 1)) return;
      const nextToLane = DIRS.some(([dx, dy]) => {
        const nb = { x: x + dx, y: y + dy };
        return inBounds(nb) && laneKeys.has(key(nb)) && grid[nb.y][nb.x] === 1;
      });
      if (nextToLane) (g === 0 ? walls : highs).push(c);
    }));
    const pool = walls.length ? walls : highs;
    if (!pool.length) return false;
    const c = rng.pick(pool);
    grid[c.y][c.x] = 0;
    used.add(key(c));
    entries.push({ type: TERRAIN.HOLE, x: c.x, y: c.y });
  }

  plan.entries = entries;
  return true;
}

export class RandomTerrainStage extends BaseStage {
  static reroll() {
    let seed = newSeed();
    if (seed === currentSeed()) seed = (seed + 1) >>> 0;
    storeSeed(seed);
  }

  constructor(mode = 'NORMAL', seed = currentSeed()) {
    const plan = makePlan(seed);
    const map = generateMap(makeRng(seed), {
      afterPaths: (ctx) => placeFences({ ...ctx, rng: plan.rng }, plan),
      afterMap: (m) => placeFeatures(plan, m)
    });
    const roster = readRoster(makeRng(seed ^ 0x2c1b3c6d));
    const preplaced = generateAmbush(makeRng(seed ^ 0x51ed270b), map, roster);
    const { waves, waveCount } = generateWaves(makeRng(seed ^ 0x9e3779b9), map, roster, preplaced.length);
    const deploymentLimit = makeRng(seed ^ 0x3c6ef372).int(...DEPLOY_LIMITS[map.sizeName]);

    // Challenge Mode seals deployable tiles: keep it off tunnel tiles (nothing can deploy there anyway)
    const cmGrid = map.grid.map(row => [...row]);
    for (const t of plan.entries) {
      if (t.type === TERRAIN.TUNNEL_IN || t.type === TERRAIN.TUNNEL_OUT) cmGrid[t.y][t.x] = 0;
    }

    super({
      name: `Random Terrain #${seed.toString(36).toUpperCase()}`,
      mode,
      startingDP: 12 + (map.spawns.length - 1) * 4 + (preplaced.length ? 4 : 0),
      maxLife: LIVES,
      deploymentLimit,
      grid: map.grid,
      routes: map.routes,
      waves,
      terrain: plan.entries,
      challengeRestrictions: generateChallenge(makeRng(seed ^ 0x7f4a7c15), { ...map, grid: cmGrid }, deploymentLimit)
    });
    this.preplaced = preplaced;
    this.waveCount = waveCount;
    this.layout = map.layout;
  }
}
