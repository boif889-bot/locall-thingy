import { BaseEnemy } from '../entities/BaseEnemy.js';

export class Butcher extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'butcher',
      name: 'Butcher',
      rank: 'ELITE',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 9000, atk: 850, def: 230, res: 30 }
      },
      speed: 0.7,
      weight: 3,
      attackInterval: 3.5,
      lifeCost: 1
    });
  }
}