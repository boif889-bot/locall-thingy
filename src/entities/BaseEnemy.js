import { EnemyTypeEngine } from '../engines/EnemyTypeEngine.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

/**
 * BaseEnemy
 * Supports baseline Lv.0 and multi-level stat tables + lifecycle hooks.
 */
export class BaseEnemy {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.rank = config.rank || 'NORMAL';
    this.type = config.type || ['GROUND'];
    // Race (null = unspecified): INFECTED_CREATURE, DRONE, SARKAZ, POSSESSED,
    // SEA_MONSTER, ARTS_CREATION, APPARITION, MACHINA, WILD_BEAST, COLLAPSAL,
    // ORIGINIUM_CREATION
    this.race = config.race ?? null;
    this.level = config.level || 0;
    this.levels = config.levels || { 0: { hp: 1000, atk: 200, def: 50, res: 0 } };

    const stats = this.levels[this.level] || this.levels[0];
    this.maxHp = stats.hp;
    this.hp = stats.hp;
    this.atk = stats.atk;
    this.def = stats.def;
    this.res = stats.res;

    this.speed = config.speed ?? 0.8;
    this.weight = config.weight ?? 1;
    this.attackRange = config.attackRange ?? 0.6;
    this.attackInterval = config.attackInterval ?? 2.0;
    this.lifeCost = config.lifeCost;

    EnemyTypeEngine.applyEnemyConfig(this, this.rank, this.type);

    this.x = 0;
    this.y = 0;
    this.route = [];
    this.waypointIndex = 0;
    this.waitTimer = 0;
    this.distanceToGoal = 0;

    this.blockedBy = null;
    this.attackTimer = 0.5;
    this.isDead = false;
    this.reachedGoal = false;
    this.isInvulnerable = false;
    this.statuses = new Map();

    // Aerial behaviour (only used when isAerial): hover animation + attack pause.
    // attackPause = [min, max] seconds an aerial enemy hangs in place after attacking.
    this.attackPause = config.attackPause ?? [0.5, 0.8];
    this.attackPauseTimer = 0;
    this.animTime = 0;
    this.bobPhase = Math.random() * Math.PI * 2;
  }

  get position() {
    return { x: this.x, y: this.y };
  }

  assignRoute(route) {
    this.route = route || [];
    if (this.route.length > 0) {
      this.x = this.route[0].x;
      this.y = this.route[0].y;
      this.waitTimer = this.route[0].wait || 0;
      this.waypointIndex = 1;
    }
    this.computeDistanceToGoal();
  }

  computeDistanceToGoal() {
    if (this.waypointIndex >= this.route.length) {
      this.distanceToGoal = 0;
      return;
    }
    let dist = Math.hypot(
      this.route[this.waypointIndex].x - this.x,
      this.route[this.waypointIndex].y - this.y
    );
    for (let i = this.waypointIndex; i < this.route.length - 1; i++) {
      dist += Math.hypot(
        this.route[i + 1].x - this.route[i].x,
        this.route[i + 1].y - this.route[i].y
      );
    }
    this.distanceToGoal = dist;
  }

  takeDamage(amount, attacker, damageType) {
    if (this.isDead || this.isInvulnerable) return;
    this.hp -= amount;
    if (this.hp <= 0) {
      if (this.onFatalDamage(attacker, damageType)) {
        return;
      }
      this.hp = 0;
      this.isDead = true;
      if (this.blockedBy) {
        this.blockedBy.blockedEnemies = this.blockedBy.blockedEnemies.filter(e => e !== this);
        this.blockedBy = null;
      }
    }
  }

  update(dt) {
    if (this.isDead || this.reachedGoal) return;
    SkillEffectEngine.updateEntityStatuses(this, dt);
    this.animTime += dt;
    if (this.attackPauseTimer > 0) this.attackPauseTimer -= dt;
    this.onUpdate(dt);

    const stunnedOrFrozen =
      SkillEffectEngine.hasStatus(this, 'STUN') ||
      SkillEffectEngine.hasStatus(this, 'FROZEN');

    // Movement
    const bound = SkillEffectEngine.hasStatus(this, 'BIND');
    const attackPaused = this.attackPauseTimer > 0;
    if (!this.blockedBy && !stunnedOrFrozen && !bound && !attackPaused && this.waypointIndex < this.route.length) {
      if (this.waitTimer > 0) {
        this.waitTimer -= dt;
      } else {
        const wp = this.route[this.waypointIndex];
        const dx = wp.x - this.x;
        const dy = wp.y - this.y;
        const dist = Math.hypot(dx, dy);
        const speedMult = SkillEffectEngine.hasStatus(this, 'SLOW') ? 0.5 : 1.0;
        const step = this.speed * speedMult * dt;

        if (dist <= step) {
          this.x = wp.x;
          this.y = wp.y;
          this.waitTimer = wp.wait || 0;
          this.waypointIndex += 1;
          if (this.waypointIndex >= this.route.length) {
            this.reachedGoal = true;
            return;
          }
        } else {
          this.stepToward(wp, dx, dy, dist, step);
        }
      }
    }

    this.computeDistanceToGoal();

    // Attacking
    if (stunnedOrFrozen) return;
    const aspdMult = SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0;
    this.attackTimer -= dt * aspdMult;

    if (this.attackTimer <= 0) {
      let target = null;
      if (this.blockedBy && !this.blockedBy.isDead) {
        target = this.blockedBy;
      } else if (this.isRanged) {
        const ops = CombatEngine.getOperatorsInRadius(this.x, this.y, this.attackRange);
        if (ops.length > 0) {
          ops.sort((a, b) => b.deployOrder - a.deployOrder);
          target = ops[0];
        }
      }

      if (target) {
        this.attackTimer = this.attackInterval;
        if (this.isAerial) {
          const [lo, hi] = this.attackPause;
          this.attackPauseTimer = lo + Math.random() * (hi - lo);
        }
        this.onAttack(target);
      } else {
        this.attackTimer = 0;
      }
    }
  }

  // Move toward the waypoint without entering walls / high ground. After being
  // pushed or pulled off the route, an enemy may have a wall between it and the
  // waypoint; it slides along the wall, or heads back to the route line.
  stepToward(wp, dx, dy, dist, step) {
    const mx = (dx / dist) * step;
    const my = (dy / dist) * step;

    if (this.isAerial || !CombatEngine.state.stage) {
      this.x += mx;
      this.y += my;
      return;
    }

    const r = CombatEngine.getCollisionRadius(this);
    const clear = (x, y) => CombatEngine.isPositionClear(x, y, r);

    // Already inside terrain (e.g. a route that grazes a wall): don't trap it
    if (!clear(this.x, this.y) || clear(this.x + mx, this.y + my)) {
      this.x += mx;
      this.y += my;
    } else if (mx !== 0 && clear(this.x + mx, this.y)) {
      this.x += mx;
    } else if (my !== 0 && clear(this.x, this.y + my)) {
      this.y += my;
    } else {
      // Stuck behind a corner: rejoin the current route segment (always walkable)
      const a = this.route[Math.max(0, this.waypointIndex - 1)];
      const sx = wp.x - a.x;
      const sy = wp.y - a.y;
      const segLen2 = sx * sx + sy * sy || 1;
      const t = Math.max(0, Math.min(1, ((this.x - a.x) * sx + (this.y - a.y) * sy) / segLen2));
      const px = a.x + sx * t;
      const py = a.y + sy * t;
      const pd = Math.hypot(px - this.x, py - this.y);
      if (pd > 0.001) {
        const k = Math.min(step, pd) / pd;
        this.x += (px - this.x) * k;
        this.y += (py - this.y) * k;
      }
    }
  }

  // Lifecycle Hooks
  onUpdate() {}

  onAttack(target) {
    CombatEngine.dealDamage(this, target, 1.0, this.damageType);
  }

  onFatalDamage() { return false; }

  // Height (in tiles) an aerial enemy hovers above its ground position, including
  // the idle bob. 0 for ground enemies. Other systems (hit lines, projectiles) can
  // subtract this from y to aim at the visible body instead of the ground point.
  getFloatOffset() {
    if (!this.isAerial) return 0;
    return 0.22 + Math.sin(this.animTime * 2.6 + this.bobPhase) * 0.04;
  }

  draw(ctx, tileSize) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const r = tileSize * (this.isBoss ? 0.36 : 0.24);
    const floatTiles = this.getFloatOffset();
    const by = cy - floatTiles * tileSize; // visible body centre

    ctx.save();

    // Ground shadow (aerial only): stays on the ground, shrinks as the body rises
    if (this.isAerial) {
      const scale = 1 - (floatTiles - 0.22) * 2;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + r * 0.55, r * 0.95 * scale, r * 0.38 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = this.isInvulnerable ? '#f8fafc' : this.isBoss ? '#dc2626' : '#f97316';
    ctx.strokeStyle = this.isBoss ? '#fde047' : '#0f172a';
    ctx.lineWidth = this.isBoss ? 2.5 : 1.5;

    ctx.beginPath();
    ctx.arc(cx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Name label
    drawNameLabel(ctx, this.name, cx, by, r * 1.75, tileSize * (this.isBoss ? 0.15 : 0.12));

    // Thin HP Bar
    const barW = tileSize * (this.isBoss ? 0.8 : 0.55);
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, by - r - 8, barW, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(barX, by - r - 8, barW * hpRatio, 4);

    ctx.restore();
  }
}
