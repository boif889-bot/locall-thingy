import { BaseEnemy } from '../entities/BaseEnemy.js';

export class MonsterMk2 extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'monster_mk2',
      name: 'Mk II',
      rank: 'NORMAL',
      type: ['AERIAL', 'RANGED'],
      race: 'DRONE',
      level,
      levels: {
        0: { hp: 1550, atk: 220, def: 50, res: 0 },
        1: { hp: 2500, atk: 330, def: 125, res: 35 }
      },
      speed: 0.9,
      weight: 0,
      attackRange: 2,
      attackInterval: 3,
      lifeCost: 1
    });
  }
}
