import { BaseEnemy } from '../entities/BaseEnemy.js';

// Originium Slug β (enemy_1007_slime_3) — plain melee slug, no traits.
export class OriginiumSlugB extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'originium_slug_b',
      name: 'Slug β',
      rank: 'NORMAL',
      type: ['GROUND'],
      race: 'INFECTED_CREATURE',
      level,
      levels: {
        0: { hp: 1550, atk: 240, def: 0, res: 0 }
      },
      speed: 1.0,
      weight: 0,
      attackInterval: 1.7,
      lifeCost: 1
    });
  }
}
