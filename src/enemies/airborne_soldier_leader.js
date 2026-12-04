import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Airborne Soldier Leader — Reunion special melee soldier.
 * Trait: "Able to land directly onto the battlefield."
 *
 * Implemented entirely in this file: when the route is assigned, the enemy is
 * dropped onto a random point partway along its route instead of walking in
 * from the Red Box. It descends from above for a moment (held in place and
 * unblockable), then lands with a ring and walks the rest of the route normally.
 */
export class AirborneSoldierLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'airborne_soldier_leader',
      name: 'Airborne Ldr',
      rank: 'NORMAL',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 2300, atk: 300, def: 150, res: 0 },
        1: { hp: 3000, atk: 400, def: 220, res: 20 }
      },
      speed: 1,
      weight: 0,
      attackRange: 0.6,
      attackInterval: 1.9,
      lifeCost: 1
    });

    // Landing tuning
    this.landFraction = [0.2, 0.5]; // landing point = this share of the route length (min, max)
    this.dropHeight = 1.6;          // tiles above the ground at the start of the descent
    this.dropDuration = 0.7;        // seconds spent descending
    this.dropTimer = 0;
  }

  assignRoute(route) {
    super.assignRoute(route);
    if (!route || route.length < 2) return;

    const segs = [];
    let total = 0;
    for (let i = 0; i < route.length - 1; i++) {
      const len = Math.hypot(route[i + 1].x - route[i].x, route[i + 1].y - route[i].y);
      segs.push(len);
      total += len;
    }
    if (total <= 0) return;

    const [lo, hi] = this.landFraction;
    let remaining = total * (lo + Math.random() * (hi - lo));
    for (let i = 0; i < segs.length; i++) {
      if (remaining <= segs[i] || i === segs.length - 1) {
        const t = segs[i] > 0 ? Math.min(1, remaining / segs[i]) : 0;
        this.x = route[i].x + (route[i + 1].x - route[i].x) * t;
        this.y = route[i].y + (route[i + 1].y - route[i].y) * t;
        this.waypointIndex = i + 1;
        this.waitTimer = 0;
        break;
      }
      remaining -= segs[i];
    }

    this.computeDistanceToGoal();
    this.dropTimer = this.dropDuration;
    this.cannotBeBlocked = true; // can't be blocked while still in the air
  }

  onUpdate(dt) {
    if (this.dropTimer <= 0) return;
    this.dropTimer -= dt;
    // STUN is the cheapest way to hold position and skip attacks while descending
    SkillEffectEngine.applyStatus(this, 'STUN', Math.max(dt * 2, 0.05));
    if (this.dropTimer <= 0) {
      this.dropTimer = 0;
      this.cannotBeBlocked = false;
      CombatEngine.spawnVisualEffect('RING', {
        x: this.x, y: this.y, radius: 0.6, color: '#f97316', duration: 0.35
      });
    }
  }

  // Lifts the body (and shrinks the shadow) during the descent
  getFloatOffset() {
    const base = super.getFloatOffset();
    if (this.dropTimer <= 0) return base;
    const p = this.dropTimer / this.dropDuration; // 1 -> 0
    return base + this.dropHeight * p * p;
  }
}
