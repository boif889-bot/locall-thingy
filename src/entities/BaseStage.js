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
  }

  getTile(x, y) {
    if (y < 0 || y >= this.rows || x < 0 || x >= this.cols) return 0;
    return this.grid[y][x];
  }

  // Lifecycle & Gimmick Hooks
  onStageStart() {}
  onStageTick() {}
  onDrawOverlay() {}
}