/**
 * EnemyTypeEngine
 * Handles Enemy Rank presets (NORMAL, ELITE, BOSS) and Enemy Type tags
 * (GROUND, AERIAL, RANGED, STEALTH, CASTER).
 */
export const ENEMY_RANKS = {
  NORMAL: {
    isBoss: false,
    defaultLifeCost: 1,
    statusImmunities: [],
    shiftImmune: false
  },
  ELITE: {
    isBoss: false,
    defaultLifeCost: 1,
    statusImmunities: [],
    shiftImmune: false
  },
  BOSS: {
    isBoss: true,
    defaultLifeCost: 2,
    statusImmunities: ['STUN', 'LEVITATE'],
    shiftImmune: false
  }
};

export const ENEMY_TYPES = {
  GROUND: { isAerial: false },
  AERIAL: { isAerial: true, cannotBeBlocked: true },
  RANGED: { isRanged: true },
  STEALTH: { isStealth: true },
  CASTER: { damageType: 'ARTS' }
};

export class EnemyTypeEngine {
  static applyEnemyConfig(enemy, rankName = 'NORMAL', typeList = ['GROUND']) {
    const rankPreset = ENEMY_RANKS[rankName] || ENEMY_RANKS.NORMAL;
    enemy.isBoss = rankPreset.isBoss;
    enemy.statusImmunities = [...rankPreset.statusImmunities];
    enemy.shiftImmune = rankPreset.shiftImmune;

    if (enemy.lifeCost == null) {
      enemy.lifeCost = rankPreset.defaultLifeCost;
    }

    enemy.isAerial = false;
    enemy.cannotBeBlocked = false;
    enemy.isRanged = false;
    enemy.isStealth = false;
    enemy.damageType = 'PHYSICAL';

    const types = Array.isArray(typeList) ? typeList : [typeList];
    for (const tag of types) {
      const preset = ENEMY_TYPES[tag];
      if (preset) {
        Object.assign(enemy, preset);
      }
    }
  }
}