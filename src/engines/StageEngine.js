import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from './CombatEngine.js';
import { SkillEffectEngine } from './SkillEffectEngine.js';

/**
 * StageEngine
 * Manages grid rendering, tile states, waypoint pathing, wave spawning,
 * Challenge Mode restrictions, DP generation, and stage gimmick hooks.
 */
export class StageEngine {
  static enemyRegistry = new Map();

  static registerEnemy(id, EnemyClass) {
    this.enemyRegistry.set(id, EnemyClass);
  }

  // Baseline enemy used when no custom script is registered (e.g. originium_slug).
  // Shared with the menu so stage previews show the same stats as the real spawn.
  static createFallbackEnemy(enemyId, level = 0) {
    return new BaseEnemy({
      id: enemyId,
      name: enemyId.replace(/_/g, ' ').toUpperCase(),
      rank: 'NORMAL',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 1600, atk: 240, def: 80, res: 0 },
        1: { hp: 2200, atk: 300, def: 110, res: 0 }
      },
      speed: 0.9,
      weight: 1,
      lifeCost: 1
    });
  }

  // Unmodified Lv.0 instance of a registered enemy (used by random stages)
  static createEnemyInstancePreview(enemyId) {
    const EnemyClass = this.enemyRegistry.get(enemyId);
    return EnemyClass ? new EnemyClass(0) : null;
  }

  constructor(stage) {
    this.stage = stage;
    this.elapsed = 0;
    this.dp = stage.startingDP;
    this.dpTimer = 0;
    this.life = stage.maxLife;
    this.operators = [];
    this.enemies = [];
    this.spawnedWaveIndices = new Set();
    this.enemiesDefeated = 0;
    this.enemiesLeaked = 0;
    this.deployCounter = 0;
    this.status = 'RUNNING'; // 'RUNNING' | 'VICTORY' | 'DEFEAT'

    // Each wave shows its own route indicator this many seconds before it spawns
    this.waveIndicatorLead = stage.waveIndicatorLead ?? 3.0;

    CombatEngine.init({
      operators: this.operators,
      enemies: this.enemies,
      stage: this.stage,
      effects: []
    });
    SkillEffectEngine.reset();
    this.stage.onStageStart(this);
    this.spawnPreplaced();
  }

  // Enemies already on the map at stage start: idle until dormantTimer runs out
  spawnPreplaced() {
    for (const p of this.stage.preplaced || []) {
      const enemy = this.spawnEnemy(p.enemyId, { level: p.level || 0, route: p.route });
      if (!enemy) continue;
      enemy.dormantTimer = p.dormant;
    }
  }

  getTotalWaves() {
    return this.stage.waves.length + (this.stage.preplaced?.length || 0);
  }

  // Base cost after Challenge Mode multipliers, before redeploy scaling.
  getBaseEffectiveCost(op) {
    if (this.stage.mode !== 'CHALLENGE') return op.cost;
    const multMap = this.stage.challengeRestrictions?.dpCostMultiplier || {};
    const globalMult = multMap.GLOBAL ?? 1.0;
    const classMult = multMap[op.class] ?? 1.0;
    return Math.ceil(op.cost * globalMult * classMult);
  }

  // Redeploy scaling: 1st deploy x1, 1st redeploy x1.5, 2nd+ redeploy x2 (relative to
  // base, not compounding), rounded up and capped at 99. Death counts as a deployment.
  // Operators with `redeployCostScaling = false` (e.g. future summons) never scale.
  getEffectiveOperatorCost(op) {
    const base = this.getBaseEffectiveCost(op);
    if (op.redeployCostScaling === false) return base;
    const count = op.deployCount || 0;
    const mult = count <= 0 ? 1 : (count === 1 ? 1.5 : 2);
    if (mult === 1) return base;
    return Math.max(base, Math.min(99, Math.ceil(base * mult)));
  }

  isClassBanned(className) {
    if (this.stage.mode !== 'CHALLENGE') return false;
    const banned = this.stage.challengeRestrictions?.bannedClasses || [];
    return banned.includes(className);
  }

  isTileSealed(x, y) {
    const sealed = [...(this.stage.sealedTiles || [])];
    if (this.stage.mode === 'CHALLENGE' && this.stage.challengeRestrictions?.sealedTiles) {
      sealed.push(...this.stage.challengeRestrictions.sealedTiles);
    }
    return sealed.some(t => t.x === x && t.y === y);
  }

  getDeploymentLimit() {
    return this.stage.getDeploymentLimit ? this.stage.getDeploymentLimit() : null;
  }

  getDeployedCount() {
    return this.operators.filter(o => !o.isDead).length;
  }

  isDeploymentFull() {
    const limit = this.getDeploymentLimit();
    return limit != null && this.getDeployedCount() >= limit;
  }

  // Summons (op.isSummon + op.owner) can only be placed while their owner is on the field.
  isSummonOwnerAbsent(op) {
    return Boolean(op.isSummon && !(op.owner?.isDeployed && !op.owner.isDead));
  }

  canDeployOperatorAt(op, x, y) {
    if (this.isSummonOwnerAbsent(op)) return false;
    if (this.isDeploymentFull()) return false;
    if (this.isClassBanned(op.class)) return false;
    if (this.isTileSealed(x, y)) return false;
    if (this.stage.isTerrainDeployBlocked?.(x, y)) return false;
    if (this.operators.some(o => !o.isDead && o.x === x && o.y === y)) return false;
    if (this.enemies.some(e => e.dormantTimer > 0 && Math.round(e.x) === x && Math.round(e.y) === y)) return false;
    const tileType = this.stage.getTile(x, y);
    return op.canDeployOnTile(tileType);
  }

  deployOperator(op, x, y, direction) {
    const cost = this.getEffectiveOperatorCost(op);
    if (this.dp < cost || !this.canDeployOperatorAt(op, x, y)) return false;

    this.dp -= cost;
    op.x = x;
    op.y = y;
    op.direction = direction;
    op.deployedCost = cost;
    op.deployedBaseCost = this.getBaseEffectiveCost(op);
    op.deployCount = (op.deployCount || 0) + 1;
    op.deployOrder = ++this.deployCounter;
    op.isDeployed = true;
    op.isDead = false;
    op.hp = op.maxHp;
    op.sp = 0;
    op.skillActive = false;
    op.blockedEnemies = [];
    op.statuses.clear();

    this.operators.push(op);
    op.onDeploy();
    return true;
  }

  // `refund = false` removes the unit without a DP refund (used for summons whose owner left).
  retreatOperator(op, wasDefeated = false, refund = true) {
    const idx = this.operators.indexOf(op);
    if (idx === -1) return;

    // Defeat-only hook (e.g. Mon3tr's Non-Damaging Restructuring), before the unit is removed
    if (wasDefeated && typeof op.onDefeated === 'function') op.onDefeated();

    for (const enemy of op.blockedEnemies) {
      enemy.blockedBy = null;
    }
    op.blockedEnemies = [];
    this.operators.splice(idx, 1);

    op.isDeployed = false;
    op.skillActive = false;
    op.redeployRemaining = op.redeployTime;

    if (!wasDefeated && refund) {
      // refundBasis 'BASE' (Charger without CHG-X) refunds from the un-scaled cost;
      // default 'CURRENT' refunds from the cost actually paid on this deployment.
      const basis = op.refundBasis === 'BASE'
        ? (op.deployedBaseCost || op.cost)
        : (op.deployedCost || op.cost);
      const refundDp = Math.floor(basis * (op.refundDPOnRetreat ?? 0.5));
      this.dp = Math.min(99, this.dp + refundDp);
    }
    op.onRetreat();

    // An owner leaving (retreat or death) sends its summons back to the waiting zone:
    // no refund, no defeat trigger, normal summon redeploy timer.
    for (const summon of op.getSummons?.() || []) {
      if (summon.isDeployed) this.retreatOperator(summon, false, false);
    }
  }

  createEnemyInstance(enemyId, baseLevel = 0) {
    const levelOffset =
      this.stage.mode === 'CHALLENGE' ? (this.stage.challengeRestrictions?.enemyLevelOffset || 0) : 0;
    const spawnLevel = baseLevel + levelOffset;

    const EnemyClass = StageEngine.enemyRegistry.get(enemyId);
    let enemy;
    if (EnemyClass) {
      enemy = new EnemyClass(spawnLevel);
    } else {
      // Fallback baseline enemy when no custom script is registered (e.g. originium_slug)
      enemy = StageEngine.createFallbackEnemy(enemyId, spawnLevel);
    }

    // Apply Challenge Mode stat multipliers
    if (this.stage.mode === 'CHALLENGE') {
      const bossMult = this.stage.challengeRestrictions?.bossStatMultiplier;
      const enemyMult = this.stage.challengeRestrictions?.enemyStatMultiplier;
      const mult = enemy.isBoss ? bossMult : enemyMult;
      if (mult) {
        if (mult.hp) { enemy.maxHp = Math.round(enemy.maxHp * mult.hp); enemy.hp = enemy.maxHp; }
        if (mult.atk) enemy.atk = Math.round(enemy.atk * mult.atk);
        if (mult.def) enemy.def = Math.round(enemy.def * mult.def);
        if (mult.res) enemy.res = Math.round(enemy.res * mult.res);
      }
    }

    return enemy;
  }

  spawnEnemy(enemyId, { level = 0, route = Object.keys(this.stage.routes)[0] } = {}) {
    if (this.status !== 'RUNNING') return null;
    const enemy = this.createEnemyInstance(enemyId, level);
    const routePath = this.stage.routes[route] || [];
    enemy.assignRoute(routePath);
    this.enemies.push(enemy);
    return enemy;
  }

  spawnEnemyFromWave(wave) {
    return this.spawnEnemy(wave.enemyId, {
      level: wave.level || 0,
      route: wave.route
    });
  }

  clearEnemies() {
    for (const enemy of this.enemies) {
      if (enemy.blockedBy) {
        enemy.blockedBy.blockedEnemies = enemy.blockedBy.blockedEnemies.filter(e => e !== enemy);
        enemy.blockedBy = null;
      }
    }
    this.enemies.length = 0;
  }

  update(dt) {
    if (this.status !== 'RUNNING') return;

    this.elapsed += dt;

    // Passive DP generation (1 DP / sec)
    this.dpTimer += dt;
    if (this.dpTimer >= 1.0) {
      this.dpTimer -= 1.0;
      if (this.dp < 99) this.dp += 1;
    }

    // Spawn scheduled waves
    this.stage.waves.forEach((wave, index) => {
      if (!this.spawnedWaveIndices.has(index) && this.elapsed >= wave.time) {
        this.spawnedWaveIndices.add(index);
        this.spawnEnemyFromWave(wave);
      }
    });

    // Update stage gimmicks & engine effects
    this.stage.onStageTick(dt);
    SkillEffectEngine.update(dt);
    CombatEngine.updateBlocking();

    // Update Operators
    for (let i = this.operators.length - 1; i >= 0; i--) {
      const op = this.operators[i];
      op.update(dt, this);
      if (op.isDead) {
        this.retreatOperator(op, true);
      }
    }

    // Update Enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (enemy.dormantTimer > 0) {
        // Skips enemy.update entirely: no movement, attacks or skills
        enemy.dormantTimer -= dt;
        enemy.animTime += dt;
        SkillEffectEngine.updateEntityStatuses(enemy, dt);
      } else {
        enemy.update(dt);
      }
      if (enemy.reachedGoal) {
        this.life = Math.max(0, this.life - enemy.lifeCost);
        this.enemiesLeaked += 1;
        this.enemies.splice(i, 1);
      } else if (enemy.isDead) {
        this.enemiesDefeated += 1;
        this.enemies.splice(i, 1);
      }
    }

    CombatEngine.updateEffects(dt);

    // Win/Loss check
    if (!this.stage.endless) {
      if (this.life <= 0) {
        this.status = 'DEFEAT';
      } else if (
        this.spawnedWaveIndices.size === this.stage.waves.length &&
        this.enemies.length === 0 &&
        !this.stage.hasPendingEnemies?.()
      ) {
        this.status = 'VICTORY';
      }
    } else if (this.life <= 0) {
      this.life = this.stage.maxLife;
    }
  }

  // Waves that are close enough to spawning to show their route indicator
  getUpcomingWaveIndicators() {
    const out = [];
    // Entries sharing a `group` are one wave: warn once per lane, before its first spawn
    const shown = new Set();
    this.stage.waves.forEach((wave, index) => {
      if (wave.group !== undefined) {
        const first = this.stage.waves.find(w => w.group === wave.group);
        const key = `${wave.group}:${wave.route}`;
        if (shown.has(key)) return;
        shown.add(key);
        wave = { ...wave, time: first.time };
      }
      if (this.spawnedWaveIndices.has(index) || (wave.group !== undefined && this.elapsed >= wave.time)) return;
      const timeLeft = wave.time - this.elapsed;
      if (timeLeft > this.waveIndicatorLead || timeLeft < 0) return;
      const sinceShown = this.waveIndicatorLead - timeLeft;
      const alpha = Math.min(1, sinceShown / 0.3, timeLeft / 0.5);
      out.push({ wave, index, timeLeft, alpha: Math.max(0.15, alpha) });
    });
    return out;
  }

  drawWaveIndicators(ctx, tileSize) {
    if (this.waveIndicatorLead <= 0) return;
    const colors = ['#f97316', '#a78bfa', '#22d3ee', '#facc15'];
    const routeNames = Object.keys(this.stage.routes);
    const labelSlots = new Map(); // stack labels when waves share a spawn point

    for (const { wave, index, timeLeft, alpha } of this.getUpcomingWaveIndicators()) {
      const routeName = wave.route ?? routeNames[0];
      const route = this.stage.routes[routeName];
      if (!route || route.length < 2) continue;
      const color = colors[Math.max(0, routeNames.indexOf(routeName)) % colors.length];
      const pts = route.map(p => ({ x: (p.x + 0.5) * tileSize, y: (p.y + 0.5) * tileSize }));

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Dark underlay so the line reads on any tile
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.stroke();

      // Flowing dashed line
      ctx.setLineDash([12, 9]);
      ctx.lineDashOffset = -this.elapsed * 60;
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Direction arrow at the middle of each segment
      ctx.fillStyle = color;
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const b = pts[k];
        const sz = tileSize * 0.14;
        ctx.save();
        ctx.translate((a.x + b.x) / 2, (a.y + b.y) / 2);
        ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
        ctx.beginPath();
        ctx.moveTo(sz, 0);
        ctx.lineTo(-sz * 0.8, -sz * 0.8);
        ctx.lineTo(-sz * 0.8, sz * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Spawn dot + rings on waypoints where enemies wait
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, tileSize * 0.1, 0, Math.PI * 2);
      ctx.fill();
      route.forEach((p, k) => {
        if (k > 0 && p.wait > 0) {
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pts[k].x, pts[k].y, tileSize * 0.12, 0, Math.PI * 2);
          ctx.stroke();
        }
      });

      // Label at the spawn point: wave number and countdown
      const key = `${route[0].x},${route[0].y}`;
      const slot = labelSlots.get(key) || 0;
      labelSlots.set(key, slot + 1);
      const text = `WAVE ${wave.group ?? index + 1} · ${timeLeft.toFixed(1)}s`;
      const fs = Math.max(9, Math.floor(tileSize * 0.14));
      ctx.font = `bold ${fs}px sans-serif`;
      const tw = ctx.measureText(text).width + 10;
      const lh = fs + 6;
      const lx = Math.max(2, Math.min(ctx.canvas.width - tw - 2, pts[0].x - 6));
      const ly = Math.max(2, pts[0].y - tileSize * 0.45 - lh - slot * (lh + 2));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(lx, ly, tw, lh);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(lx, ly, tw, lh);
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, lx + 5, ly + lh / 2);

      ctx.restore();
    }
  }

  getActiveBoss() {
    return this.enemies.find(e => e.isBoss && !e.isDead) || null;
  }

  draw(ctx, tileSize, uiState = {}) {
    const { rows, cols, grid } = this.stage;

    // 1. Draw Map Tiles
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const tile = grid[y][x];
        const px = x * tileSize;
        const py = y * tileSize;

        if (tile === 0) ctx.fillStyle = '#181e29';
        else if (tile === 1) ctx.fillStyle = '#334155';
        else if (tile === 2) ctx.fillStyle = '#475569';
        else if (tile === 8) ctx.fillStyle = '#7f1d1d';
        else if (tile === 9) ctx.fillStyle = '#1e3a8a';

        ctx.fillRect(px + 1, py + 1, tileSize - 2, tileSize - 2);

        if (tile === 2) {
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 4, py + 4, tileSize - 8, tileSize - 8);
        } else if (tile === 8 || tile === 9) {
          ctx.fillStyle = '#f8fafc';
          ctx.font = `bold ${Math.floor(tileSize * 0.24)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(tile === 8 ? 'RED' : 'BLUE', px + tileSize / 2, py + tileSize / 2);
        }

        // Sealed tile overlay
        if (this.isTileSealed(x, y)) {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(px + 8, py + 8);
          ctx.lineTo(px + tileSize - 8, py + tileSize - 8);
          ctx.moveTo(px + tileSize - 8, py + 8);
          ctx.lineTo(px + 8, py + tileSize - 8);
          ctx.stroke();
        }

        // Valid deployment highlight
        if (uiState.deployCandidate && this.canDeployOperatorAt(uiState.deployCandidate, x, y)) {
          ctx.fillStyle = 'rgba(34, 197, 94, 0.28)';
          ctx.fillRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 2;
          ctx.strokeRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
        }
      }
    }

    // 1b. Terrain features (fence, hole, heat pump, tunnels) sit under all units
    this.stage.onDrawTerrain?.(ctx, tileSize);

    // 2. Attack Range Overlay (Selected deployed operator or pending placement)
    const rangeOp = uiState.pendingPreviewOp || uiState.selectedOperator;

    // 2a. Skill range preview (amber): where the range would reach once the skill is on
    const skillOp = uiState.skillRangeOp;
    if (skillOp && !uiState.pendingPreviewOp) {
      const skillTiles = skillOp.getSkillRangeTiles?.();
      if (skillTiles?.length) {
        const baseSet = new Set(skillOp.getWorldRangeTiles().map(t => `${t.x},${t.y}`));
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
        for (const t of skillTiles) {
          if (t.x < 0 || t.x >= cols || t.y < 0 || t.y >= rows) continue;
          const isNew = !baseSet.has(`${t.x},${t.y}`);
          ctx.fillStyle = isNew ? 'rgba(251, 191, 36, 0.28)' : 'rgba(251, 191, 36, 0.10)';
          ctx.setLineDash(isNew ? [] : [5, 4]);
          ctx.fillRect(t.x * tileSize + 2, t.y * tileSize + 2, tileSize - 4, tileSize - 4);
          ctx.strokeRect(t.x * tileSize + 2, t.y * tileSize + 2, tileSize - 4, tileSize - 4);
        }
        ctx.setLineDash([]);
      }
    }

    if (rangeOp) {
      const tiles = rangeOp.getWorldRangeTiles();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
      ctx.lineWidth = 1.5;
      for (const t of tiles) {
        if (t.x >= 0 && t.x < cols && t.y >= 0 && t.y < rows) {
          ctx.fillRect(t.x * tileSize + 2, t.y * tileSize + 2, tileSize - 4, tileSize - 4);
          ctx.strokeRect(t.x * tileSize + 2, t.y * tileSize + 2, tileSize - 4, tileSize - 4);
        }
      }
    }

    // 2b. Per-wave route indicators (shown shortly before each wave spawns)
    this.drawWaveIndicators(ctx, tileSize);

    // 3. Deployed Operators
    for (const op of this.operators) {
      op.draw(ctx, tileSize, op === uiState.selectedOperator);
    }

    // Preview Operator during 4-way direction selection
    if (uiState.pendingPreviewOp) {
      ctx.save();
      ctx.globalAlpha = 0.75;
      uiState.pendingPreviewOp.draw(ctx, tileSize, true);
      ctx.restore();
    }

    // 4. Enemies
    for (const enemy of this.enemies) {
      enemy.draw(ctx, tileSize);
    }

    // 5. Skill Map Objects, Combat Effects & Stage Gimmick Overlays
    SkillEffectEngine.draw(ctx, tileSize);
    CombatEngine.drawEffects(ctx, tileSize);
    this.stage.onDrawOverlay(ctx, tileSize);
  }
}