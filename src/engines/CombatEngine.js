import { SkillEffectEngine } from './SkillEffectEngine.js';

/**
 * CombatEngine
 * Handles damage formulas (Physical, Arts, True, Heal), blocking,
 * target acquisition, splash/multi-target queries, and shift physics.
 */
export class CombatEngine {
  static state = {
    operators: [],
    enemies: [],
    stage: null,
    effects: []
  };

  static init(stateRef) {
    this.state = stateRef;
    this.state.effects = [];
  }

  static distance(ax, ay, bx, by) {
    return Math.hypot(ax - bx, ay - by);
  }

  static getFragileMultiplier(target) {
    return SkillEffectEngine.hasStatus(target, 'FRAGILE') ? 1.25 : 1.0;
  }

  static computeDamage(rawAmount, target, damageType) {
    let dmg = rawAmount;
    if (damageType === 'PHYSICAL') {
      dmg = Math.max(rawAmount * 0.05, rawAmount - (target.def || 0));
    } else if (damageType === 'ARTS') {
      const res = Math.min(100, Math.max(0, target.res || 0));
      dmg = Math.max(rawAmount * 0.05, rawAmount * (1 - res / 100));
    } else if (damageType === 'TRUE') {
      dmg = rawAmount;
    }
    return dmg * this.getFragileMultiplier(target);
  }

  static isEnemyRevealed(enemy) {
    if (!enemy) return false;
    if (!enemy.isStealth) return true;
    return Boolean(enemy.blockedBy) || SkillEffectEngine.hasStatus(enemy, 'LEVITATE');
  }

static dealDamage(attacker, target, atkMultiplier = 1.0, damageType = 'PHYSICAL') {
    if (!target || target.isDead || target.isInvulnerable) return 0;
    if (!this.isEnemyRevealed(target)) return 0;
    const raw = (attacker ? attacker.atk : 0) * atkMultiplier;
    const finalDamage = this.computeDamage(raw, target, damageType);

    target.takeDamage(finalDamage, attacker, damageType);

    if (attacker && target) {
      this.spawnVisualEffect('LINE', {
        x1: attacker.x, y1: attacker.y,
        x2: target.x, y2: target.y,
        color: damageType === 'ARTS' ? '#c084fc' : damageType === 'TRUE' ? '#f8fafc' : '#fde047',
        duration: 0.14
      });
    }
    return finalDamage;
  }

  static dealFlatDamage(target, amount, damageType = 'TRUE') {
    if (!target || target.isDead || target.isInvulnerable) return 0;
    if (!this.isEnemyRevealed(target)) return 0;
    const finalDamage = this.computeDamage(amount, target, damageType);
    target.takeDamage(finalDamage, null, damageType);
    return finalDamage;
  }

  // Optional healer hooks:
  //  - canHealUnhealable(target): bypass `unhealableByAllies` (Kal'tsit -> Mon3tr)
  //  - getHealMultiplier(target): extra heal scaling (module heal bonuses)
  static canHealTarget(healer, target) {
    if (!target || target.isDead) return false;
    if (!target.unhealableByAllies) return true;
    return Boolean(healer?.canHealUnhealable?.(target));
  }

  static heal(healer, target, atkMultiplier = 1.0) {
    if (!this.canHealTarget(healer, target)) return 0;
    const bonus = healer?.getHealMultiplier?.(target) ?? 1;
    const amount = (healer ? healer.atk : 0) * atkMultiplier * bonus;
    const healed = Math.min(target.maxHp - target.hp, amount);
    target.hp += healed;
    if (healer && target) {
      this.spawnVisualEffect('LINE', {
        x1: healer.x, y1: healer.y,
        x2: target.x, y2: target.y,
        color: '#f472b6',
        duration: 0.16
      });
    }
    return healed;
  }

  static dealAreaDamage({ x, y, radius, amount, type = 'TRUE', hitsAllies = false, hitsEnemies = true }) {
    this.spawnVisualEffect('RING', {
      x, y, radius,
      color: type === 'TRUE' ? '#ef4444' : '#f97316',
      duration: 0.35
    });

    if (hitsEnemies) {
      for (const enemy of this.getEnemiesInRadius(x, y, radius)) {
        this.dealFlatDamage(enemy, amount, type);
      }
    }
    if (hitsAllies) {
      for (const op of this.getOperatorsInRadius(x, y, radius)) {
        this.dealFlatDamage(op, amount, type);
      }
    }
  }

  static isTileInOperatorRange(op, tx, ty) {
    const tiles = op.getWorldRangeTiles();
    return tiles.some(t => Math.round(tx) === t.x && Math.round(ty) === t.y);
  }

static canOperatorTargetEnemy(op, enemy) {
    if (!enemy || enemy.isDead) return false;
    if (enemy.isAerial && !op.hitsAerial) return false;
    // Levitated enemies are lifted out of their block, so they count as revealed
    if (!this.isEnemyRevealed(enemy)) return false;
    return op.blockedEnemies.includes(enemy) || this.isTileInOperatorRange(op, enemy.x, enemy.y);
  }

  static getEnemiesInRange(op, maxCount = Infinity) {
    const candidates = this.state.enemies.filter(e => this.canOperatorTargetEnemy(op, e));

    candidates.sort((a, b) => {
      // 1. Blocked by this operator first
      const aBlocked = op.blockedEnemies.includes(a) ? 0 : 1;
      const bBlocked = op.blockedEnemies.includes(b) ? 0 : 1;
      if (aBlocked !== bBlocked) return aBlocked - bBlocked;

      // 2. Prioritize aerial if trait enabled
      if (op.prioritizeAerial && a.isAerial !== b.isAerial) {
        return a.isAerial ? -1 : 1;
      }

      // 3. Closest to Blue Box
      return a.distanceToGoal - b.distanceToGoal;
    });

    return maxCount === Infinity ? candidates : candidates.slice(0, maxCount);
  }

  static getPrimaryTarget(op) {
    return this.getEnemiesInRange(op, 1)[0] || null;
  }

static getEnemiesInRadius(x, y, radius, includeAerial = true, includeStealth = false) {
    return this.state.enemies.filter(e => {
      if (e.isDead) return false;
      if (!includeAerial && e.isAerial) return false;
      if (!includeStealth && !this.isEnemyRevealed(e)) return false;
      return this.distance(x, y, e.x, e.y) <= radius;
    });
  }

  static getOperatorsInRadius(x, y, radius) {
    return this.state.operators.filter(op =>
      !op.isDead && this.distance(x, y, op.x, op.y) <= radius
    );
  }

  static getHighestBlockOperator() {
    let best = null;
    for (const op of this.state.operators) {
      if (op.isDead) continue;
      const effBlock = op.getEffectiveBlock();
      if (!best || effBlock > best.getEffectiveBlock() ||
         (effBlock === best.getEffectiveBlock() && op.deployOrder > best.deployOrder)) {
        best = op;
      }
    }
    return best;
  }

  static getHealTargetsInRange(op, maxCount = 1) {
    const candidates = this.state.operators.filter(ally =>
      this.canHealTarget(op, ally) &&
      ally.hp < ally.maxHp &&
      this.isTileInOperatorRange(op, ally.x, ally.y)
    );
    // Optional healer hook getHealPriority(ally): lower = first (Kal'tsit: self > Mon3tr > rest)
    const prio = ally => op.getHealPriority?.(ally) ?? 0;
    candidates.sort((a, b) => (prio(a) - prio(b)) || ((a.hp / a.maxHp) - (b.hp / b.maxHp)));
    return candidates.slice(0, maxCount);
  }

  static updateBlocking() {
    // Clear invalid blocks
    for (const op of this.state.operators) {
      const cap = op.getEffectiveBlock();
      op.blockedEnemies = op.blockedEnemies.filter(e =>
        !e.isDead && !e.cannotBeBlocked &&
        !SkillEffectEngine.hasStatus(e, 'LEVITATE') &&
        this.distance(op.x, op.y, e.x, e.y) <= 0.65
      );
      while (op.blockedEnemies.length > cap) {
        const released = op.blockedEnemies.pop();
        if (released) released.blockedBy = null;
      }
    }

    // Assign unblocked ground enemies
    for (const enemy of this.state.enemies) {
      if (enemy.isDead || enemy.cannotBeBlocked) continue;
      // LEVITATE: lifted off the ground, can't be blocked (and loses any current block)
      if (SkillEffectEngine.hasStatus(enemy, 'LEVITATE')) {
        enemy.blockedBy = null;
        continue;
      }
      if (enemy.blockedBy && !enemy.blockedBy.isDead &&
          enemy.blockedBy.blockedEnemies.includes(enemy)) {
        continue;
      }
      enemy.blockedBy = null;

      for (const op of this.state.operators) {
        if (op.isDead) continue;
        const cap = op.getEffectiveBlock();
        if (op.blockedEnemies.length < cap && this.distance(op.x, op.y, enemy.x, enemy.y) <= 0.55) {
          op.blockedEnemies.push(enemy);
          enemy.blockedBy = op;
          break;
        }
      }
    }
  }

  static applyShift(target, pointOrDir, forceLevel = 1) {
    if (!target || target.isDead || target.shiftImmune) return false;
    const netForce = forceLevel - (target.weight ?? 0);
    if (netForce <= -2) return false;

    const shiftDist = netForce < 0 ? 0.15 : 0.4 + netForce * 0.45;
    let dx = 0;
    let dy = 0;

    if (typeof pointOrDir === 'string') {
      if (pointOrDir === 'UP') dy = -1;
      if (pointOrDir === 'DOWN') dy = 1;
      if (pointOrDir === 'LEFT') dx = -1;
      if (pointOrDir === 'RIGHT') dx = 1;
    } else if (pointOrDir && typeof pointOrDir.dx === 'number') {
      dx = pointOrDir.dx;
      dy = pointOrDir.dy;
    } else if (pointOrDir && typeof pointOrDir.x === 'number') {
      // Pull toward point
      dx = pointOrDir.x - target.x;
      dy = pointOrDir.y - target.y;
    }

    const len = Math.hypot(dx, dy);
    if (len < 0.001) return false;

    const totalDist = Math.min(shiftDist, len);
    const ux = dx / len;
    const uy = dy / len;
    const startX = target.x;
    const startY = target.y;

    if (target.isAerial || !this.state.stage) {
      // Flyers ignore terrain; just keep them on the board
      target.x += ux * totalDist;
      target.y += uy * totalDist;
      if (this.state.stage) {
        target.x = Math.max(0, Math.min(this.state.stage.cols - 1, target.x));
        target.y = Math.max(0, Math.min(this.state.stage.rows - 1, target.y));
      }
    } else {
      // Ground units: move in small sub-steps so they stop at (and slide along)
      // walls and high ground instead of clipping through them.
      const radius = this.getCollisionRadius(target);
      const startsClear = this.isPositionClear(target.x, target.y, radius);
      const STEP = 0.05;
      const steps = Math.max(1, Math.ceil(totalDist / STEP));
      const sx = (ux * totalDist) / steps;
      const sy = (uy * totalDist) / steps;

      const canFall = !SkillEffectEngine.hasStatus(target, 'LEVITATE'); // lifted units don't fall
      for (let i = 0; i < steps; i++) {
        const nx = target.x + sx;
        const ny = target.y + sy;
        if (canFall && this.touchesHole(nx, ny, radius)) {
          this.swallowByHole(target);
          return true;
        }
        if (!startsClear || this.isPositionClear(nx, ny, radius)) {
          target.x = nx;
          target.y = ny;
        } else if (sx !== 0 && this.isPositionClear(target.x + sx, target.y, radius)) {
          target.x += sx;           // slide along a horizontal-facing wall
        } else if (sy !== 0 && this.isPositionClear(target.x, target.y + sy, radius)) {
          target.y += sy;           // slide along a vertical-facing wall
        } else {
          break;                    // pinned against the wall
        }
      }
    }

    const movedX = target.x - startX;
    const movedY = target.y - startY;
    if (Math.hypot(movedX, movedY) < 0.001) return false; // fully blocked

    // Release block briefly on hard shift
    if (shiftDist >= 0.4 && target.blockedBy) {
      const blocker = target.blockedBy;
      blocker.blockedEnemies = blocker.blockedEnemies.filter(e => e !== target);
      target.blockedBy = null;
    }

    this.spawnVisualEffect('LINE', {
      x1: startX, y1: startY,
      x2: target.x, y2: target.y,
      color: '#22d3ee',
      duration: 0.2
    });
    return true;
  }

  // ───────────── Terrain collision (ground units) ─────────────

  // Tiles ground units can stand on: Ground (1), Red Box (8), Blue Box (9).
  // Walls (0), High Ground (2) and anything off the grid block movement.
  static isWalkableTile(tx, ty) {
    const stage = this.state.stage;
    if (!stage) return true;
    const t = stage.getTile(tx, ty);
    if (t === 1 && stage.getTerrain?.(tx, ty)?.type === 'FENCE') return false; // Fence: deployable, impassable
    return t === 1 || t === 8 || t === 9;
  }

  // ───────────── Holes ─────────────
  // A Hole is a Wall tile (grid 0) that also kills ground enemies pushed into it.
  static isHoleTile(tx, ty) {
    return this.state.stage?.getTerrain?.(tx, ty)?.type === 'HOLE';
  }

  // Same circle-vs-tile test as isPositionClear, but only for Hole tiles.
  static touchesHole(x, y, radius = 0.2) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let ty = cy - 1; ty <= cy + 1; ty++) {
      for (let tx = cx - 1; tx <= cx + 1; tx++) {
        if (!this.isHoleTile(tx, ty)) continue;
        const nearX = Math.max(tx - 0.5, Math.min(tx + 0.5, x));
        const nearY = Math.max(ty - 0.5, Math.min(ty + 0.5, y));
        if (Math.hypot(x - nearX, y - nearY) < radius) return true;
      }
    }
    return false;
  }

  // Instant defeat (ignores invulnerability and revive hooks such as onFatalDamage).
  static swallowByHole(target) {
    if (target.isDead) return;
    this.spawnVisualEffect('RING', { x: target.x, y: target.y, radius: 0.55, color: '#0f172a', duration: 0.45 });
    target.hp = 0;
    target.isDead = true;
    target.fellInHole = true;
    if (target.blockedBy) {
      target.blockedBy.blockedEnemies = target.blockedBy.blockedEnemies.filter(e => e !== target);
      target.blockedBy = null;
    }
  }

  static getCollisionRadius(entity) {
    return entity.isBoss ? 0.3 : 0.2;
  }

  // Circle (tile-center coordinates) vs. every blocked tile around it.
  static isPositionClear(x, y, radius = 0.2) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let ty = cy - 1; ty <= cy + 1; ty++) {
      for (let tx = cx - 1; tx <= cx + 1; tx++) {
        if (this.isWalkableTile(tx, ty)) continue;
        const nearX = Math.max(tx - 0.5, Math.min(tx + 0.5, x));
        const nearY = Math.max(ty - 0.5, Math.min(ty + 0.5, y));
        if (Math.hypot(x - nearX, y - nearY) < radius) return false;
      }
    }
    return true;
  }

  static spawnVisualEffect(kind, data) {
    this.state.effects.push({ kind, ...data, elapsed: 0 });
  }

  static updateEffects(dt) {
    for (let i = this.state.effects.length - 1; i >= 0; i--) {
      this.state.effects[i].elapsed += dt;
      if (this.state.effects[i].elapsed >= this.state.effects[i].duration) {
        this.state.effects.splice(i, 1);
      }
    }
  }

  static drawEffects(ctx, tileSize) {
    for (const fx of this.state.effects) {
      const alpha = Math.max(0, 1 - fx.elapsed / fx.duration);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (fx.kind === 'LINE') {
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo((fx.x1 + 0.5) * tileSize, (fx.y1 + 0.5) * tileSize);
        ctx.lineTo((fx.x2 + 0.5) * tileSize, (fx.y2 + 0.5) * tileSize);
        ctx.stroke();
      } else if (fx.kind === 'RING') {
        const progress = fx.elapsed / fx.duration;
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(
          (fx.x + 0.5) * tileSize,
          (fx.y + 0.5) * tileSize,
          fx.radius * tileSize * (0.4 + 0.6 * progress),
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}