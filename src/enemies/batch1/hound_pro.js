import { BaseEnemy } from '../entities/BaseEnemy.js';

export class HoundPro extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'hound_pro',
      name: 'Hound Pro',
      rank: 'NORMAL',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 1700, atk: 260, def: 0, res: 20 },
        1: { hp: 2900, atk: 460, def: 210, res: 35 }
      },
      speed: 1.9,
      weight: 0,
      attackInterval: 1.4,
      lifeCost: 1
    });
  }
}