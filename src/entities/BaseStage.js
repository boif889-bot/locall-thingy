import { TerrainRuntime, TERRAIN } from '../utils/terrain.js';

/**
 * BaseStage
 * Base class for all stage definitions supporting Normal and Challenge Mode,
 * named routes, wave schedules, and stage gimmick hooks.
 */
export class BaseStage {
  constructor(config) {
    this.name = config.name;
    this.mode = config.mode || 'NORMAL'; // 'NORMAL' | 'CHALLENGE'
    this.startingDP = config.startingDP ?? 10;
    this.maxLife = config.maxLife ?? 3;
    this.endless = config.endless ?? false;
    this.waveIndicatorLead = config.waveIndicatorLead ?? 3.0; // seconds each wave's route indicator shows before it spawns (0 = off)
    this.grid = config.grid || [];
    this.rows = this.grid.length;
    this.cols = this.grid[0]?.length || 0;
    this.routes = config.routes || {};
    this.sealedTiles = config.sealedTiles || [];
    this.challengeRestrictions = config.challengeRestrictions || {};
    this.waves = config.waves || [];
    this.summonableEnemies = config.summonableEnemies || [];
    // Max friendly units on the field at once. null = unlimited (older stages).
    // Challenge Mode can lower it via challengeRestrictions.deploymentLimit.
    this.deploymentLimit = config.deploymentLimit ?? null;

    // Terrain features (Fence / Hole / Heat Pump / Tunnel). See utils/terrain.js.
    this.terrain = config.terrain || [];
    this.terrainMap = new Map(this.terrain.map(t => [`${t.x},${t.y}`, t]));
    this.terrainRuntime = null;
  }

  getTerrain(x, y) {
    return this.terrainMap.get(`${Math.round(x)},${Math.round(y)}`) || null;
  }

  // Tunnel tiles are lane tiles, but nothing may be deployed on them.
  isTerrainDeployBlocked(x, y) {
    const t = this.getTerrain(x, y);
    return Boolean(t && (t.type === TERRAIN.TUNNEL_IN || t.type === TERRAIN.TUNNEL_OUT));
  }

  // Enemies inside a tunnel are off the field: the stage is not won while any are in transit.
  hasPendingEnemies() {
    return this.terrainRuntime?.hasPending() ?? false;
  }

  // Limit that applies in the current mode (null = unlimited).
  getDeploymentLimit() {
    const base = this.deploymentLimit;
    const cm = this.mode === 'CHALLENGE' ? this.challengeRestrictions?.deploymentLimit : null;
    if (cm == null) return base;
    return base == null ? cm : Math.min(base, cm);
  }

  getTile(x, y) {
    if (y < 0 || y >= this.rows || x < 0 || x >= this.cols) return 0;
    return this.grid[y][x];
  }

  // Lifecycle & Gimmick Hooks
  // Subclasses that override these hooks and use terrain must call super.xxx(...).
  onStageStart(engine) {
    this.terrainRuntime = this.terrain.length ? new TerrainRuntime(this, engine) : null;
  }
  onStageTick(dt) { this.terrainRuntime?.tick(dt); }
  onDrawTerrain(ctx, tileSize) { this.terrainRuntime?.drawBase(ctx, tileSize); }
  onDrawOverlay(ctx, tileSize) { this.terrainRuntime?.drawOverlay(ctx, tileSize); }
}