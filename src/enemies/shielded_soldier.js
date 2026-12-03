import { BaseEnemy } from '../entities/BaseEnemy.js';

export class ShieldedSoldier extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'shielded_soldier',
      name: 'Shielded Soldier',
      rank: 'NORMAL',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 2050, atk: 240, def: 250, res: 0 }
      },
      speed: 1.0,
      weight: 1,
      attackInterval: 2.0,
      lifeCost: 1
    });
  }
}