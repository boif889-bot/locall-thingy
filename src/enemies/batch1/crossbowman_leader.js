import { BaseEnemy } from '../entities/BaseEnemy.js';

export class CrossbowmanLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'crossbowman_leader',
      name: 'Crossbow Leader',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED'],
      level,
      levels: {
        0: { hp: 1900, atk: 310, def: 150, res: 0 },
        1: { hp: 2500, atk: 380, def: 150, res: 0 }
      },
      speed: 0.9,
      weight: 1,
      attackRange: 1.9,
      attackInterval: 2.4,
      lifeCost: 1
    });
  }
}
