import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';

/**
 * Senior Caster Leader — Reunion elite Caster Leader.
 * Trait: deals area damage to Operators on the four cardinal tiles next to the
 * primary target (in addition to the primary target itself).
 */
export class SeniorCasterLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'senior_caster_leader',
      name: 'Sr Caster Ldr',
      rank: 'ELITE',
      type: ['GROUND', 'RANGED', 'CASTER'],
      level,
      levels: {
        0: { hp: 13500, atk: 380, def: 160, res: 50 }
      },
      speed: 0.7,
      weight: 1,
      attackRange: 2.2,
      attackInterval: 3.8,
      lifeCost: 1
    });
  }

  onAttack(target) {
    CombatEngine.dealDamage(this, target, 1.0, this.damageType);

    const tx = Math.round(target.x);
    const ty = Math.round(target.y);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const op of CombatEngine.state.operators) {
        if (op === target || op.isDead || op.isDeployed === false) continue;
        if (Math.round(op.x) === tx + dx && Math.round(op.y) === ty + dy) {
          CombatEngine.dealDamage(this, op, 1.0, this.damageType);
        }
      }
    }

    CombatEngine.spawnVisualEffect('RING', {
      x: target.x, y: target.y, radius: 1, color: '#c084fc', duration: 0.35
    });
  }
}
