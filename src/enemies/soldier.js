import { BaseEnemy } from '../entities/BaseEnemy.js';

export class Soldier extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'soldier',
      name: 'Soldier',
      rank: 'NORMAL',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 1650, atk: 200, def: 100, res: 0 },
        1: { hp: 2750, atk: 300, def: 130, res: 0 }
      },
      speed: 1.1,
      weight: 1,
      attackInterval: 2.0,
      lifeCost: 1
    });
  }
}
