import { BaseEnemy } from '../entities/BaseEnemy.js';

// Caster (enemy_1011_wizard) — basic Reunion ranged Arts attacker.
// 'CASTER' type sets damageType = ARTS; 'RANGED' lets it hit operators in range.
export class Caster extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'caster',
      name: 'Caster',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED', 'CASTER'],
      level,
      levels: {
        0: { hp: 1600, atk: 200, def: 50, res: 50 },
        1: { hp: 1770, atk: 350, def: 80, res: 50 }
      },
      speed: 0.8,
      weight: 1,
      attackRange: 1.8,
      attackInterval: 4.0,
      lifeCost: 1
    });
  }
}
