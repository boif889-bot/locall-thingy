import { BaseEnemy } from '../entities/BaseEnemy.js';

export class Raptor extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'raptor',
      name: 'Raptor',
      rank: 'ELITE',
      type: ['AERIAL', 'RANGED'],
      race: 'DRONE',
      level,
      levels: {
        0: { hp: 30000, atk: 660, def: 170, res: 0 }
      },
      speed: 0.5,
      weight: 0,
      attackRange: 2,
      attackInterval: 3.8,
      lifeCost: 1
    });
  }
}
