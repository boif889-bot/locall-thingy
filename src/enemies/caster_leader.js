import { BaseEnemy } from '../entities/BaseEnemy.js';

/**
 * Caster Leader — Reunion senior Caster. Uses its own Originium instead of a
 * staff, so it cannot be disarmed. Plain ranged Arts attacker (data only).
 */
export class CasterLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'caster_leader',
      name: 'Caster Ldr',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED', 'CASTER'],
      level,
      levels: {
        0: { hp: 2400, atk: 300, def: 80, res: 50 },
        1: { hp: 2300, atk: 420, def: 100, res: 50 },
        2: { hp: 6500, atk: 600, def: 500, res: 50 }
      },
      speed: 0.8,
      weight: 1,
      attackRange: 2,
      attackInterval: 4,
      lifeCost: 1
    });
  }
}
