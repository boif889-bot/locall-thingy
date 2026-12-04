import { BaseEnemy } from '../entities/BaseEnemy.js';

// Rabid Hound Pro (enemy_1000_gopro_3) — faster, tougher Hound Pro. No traits.
export class RabidHoundPro extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'rabid_hound_pro',
      name: 'Rabid Hound',
      rank: 'NORMAL',
      type: ['GROUND'],
      race: 'INFECTED_CREATURE',
      level,
      levels: {
        0: { hp: 3000, atk: 370, def: 0, res: 20 }
      },
      speed: 1.9,
      weight: 0,
      attackInterval: 1.4,
      lifeCost: 1
    });
  }
}
