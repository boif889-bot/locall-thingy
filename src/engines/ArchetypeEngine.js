/**
 * ArchetypeEngine
 * Implements all 8 Operator Classes and ~68+ Archetype branches as
 * standardized boolean/numeric behavioral trait presets.
 */
export const CLASSES = {
  VANGUARD: { deployType: 'MELEE', defaultDamageType: 'PHYSICAL', color: '#38bdf8' },
  GUARD: { deployType: 'MELEE', defaultDamageType: 'PHYSICAL', color: '#f97316' },
  DEFENDER: { deployType: 'MELEE', defaultDamageType: 'PHYSICAL', color: '#eab308' },
  SNIPER: { deployType: 'RANGED', defaultDamageType: 'PHYSICAL', color: '#22c55e' },
  CASTER: { deployType: 'RANGED', defaultDamageType: 'ARTS', color: '#a855f7' },
  MEDIC: { deployType: 'RANGED', defaultDamageType: 'HEAL', color: '#ec4899' },
  SUPPORTER: { deployType: 'RANGED', defaultDamageType: 'ARTS', color: '#14b8a6' },
  SPECIALIST: { deployType: 'MELEE', defaultDamageType: 'PHYSICAL', color: '#f43f5e' }
};

export const DEFAULT_TRAIT_FLAGS = {
  deployTypeOverride: null,
  damageType: null,
  hitsAerial: false,
  prioritizeAerial: false,
  attackTargetCount: 1,
  hitsPerAttack: 1, // Swordmaster = 2 (damage only; SP is still +1 per attack).
  splashRadius: 0,
  blocksOnlyDuringSkill: false,
  canAttackOnlyDuringSkill: false,
  cannotBlock: false,
  healsElemental: false,
  refundDPOnRetreat: 0.5,
  refundBasis: 'CURRENT',       // 'CURRENT' = cost paid this deployment; 'BASE' = un-scaled cost
  redeployCostScaling: true,    // false = never ramps up (summons / deployables)
  dpDrainInterval: 0,
  redeployTime: 70,
  unhealableByAllies: false
};

export const ARCHETYPES = {
  // === VANGUARD (5) ===
  PIONEER: { attackTargetCount: 1 },
  // Refunds BASE cost by default; CHG-X module sets refundBasis: 'CURRENT' (100% of current cost).
  CHARGER: { refundDPOnRetreat: 1.0, refundBasis: 'BASE' },
  TACTICIAN: { deployTypeOverride: 'RANGED', hitsAerial: true },
  STANDARD_BEARER: { refundDPOnRetreat: 0.5 },
  AGENT: { hitsAerial: true, redeployTime: 35, refundDPOnRetreat: 0.8 },

  // === GUARD (13) ===
  DREADNOUGHT: { attackTargetCount: 1 },
  CENTURION: { attackTargetCount: 'BLOCK_COUNT' },
  LORD: { hitsAerial: true, attackTargetCount: 1 },
  ARTS_FIGHTER: { damageType: 'ARTS' },
  INSTRUCTOR: { attackTargetCount: 1 },
  BRAWLER: { attackTargetCount: 1 },
  MUSHA: { unhealableByAllies: true },
  SOLOBLADE: { unhealableByAllies: true },
  SWORDMASTER: { attackTargetCount: 1, hitsPerAttack: 2 },
  REAPER: { attackTargetCount: 'ALL_IN_RANGE', unhealableByAllies: true },
  LIBERATOR: { blocksOnlyDuringSkill: true, canAttackOnlyDuringSkill: true, attackTargetCount: 'ALL_IN_RANGE' },
  CRUSHER: { attackTargetCount: 'BLOCK_COUNT' },
  EARTHSHAKER: { attackTargetCount: 'ALL_IN_RANGE', splashRadius: 1.2 },
  PRIMAL_GUARD: { damageType: 'ARTS', attackTargetCount: 1 },

  // === DEFENDER (8) ===
  PROTECTOR: { attackTargetCount: 1 },
  GUARDIAN: { attackTargetCount: 1 },
  JUGGERNAUT: { unhealableByAllies: true, attackTargetCount: 1 },
  ARTS_PROTECTOR: { damageType: 'ARTS' },
  DUELIST: { attackTargetCount: 1 },
  FORTRESS: { splashRadius: 1.1 },
  SENTINEL_PROTECTOR: { hitsAerial: true },
  PRIMAL_PROTECTOR: { damageType: 'ARTS' },

  // === SNIPER (9) ===
  MARKSMAN: { hitsAerial: true, prioritizeAerial: true },
  ARTILLERYMAN: { hitsAerial: true, splashRadius: 1.2 },
  DEADEYE: { hitsAerial: true },
  HEAVYSHOOTER: { hitsAerial: true },
  SPREADSHOOTER: { hitsAerial: true, attackTargetCount: 'ALL_IN_RANGE' },
  FLINGER: { hitsAerial: false, splashRadius: 1.0 },
  BESIEGER: { hitsAerial: true },
  HUNTER: { hitsAerial: true },
  LOOPSHOOTER: { hitsAerial: true },

  // === CASTER (9) ===
  CORE_CASTER: { damageType: 'ARTS', hitsAerial: true },
  SPLASH_CASTER: { damageType: 'ARTS', hitsAerial: true, splashRadius: 1.1 },
  BLAST_CASTER: { damageType: 'ARTS', hitsAerial: true, attackTargetCount: 'ALL_IN_RANGE' },
  CHAIN_CASTER: { damageType: 'ARTS', hitsAerial: true, attackTargetCount: 4 },
  MECH_ACCORD: { damageType: 'ARTS', hitsAerial: true },
  PHALANX_CASTER: { damageType: 'ARTS', hitsAerial: true, canAttackOnlyDuringSkill: true, attackTargetCount: 'ALL_IN_RANGE' },
  MYSTIC_CASTER: { damageType: 'ARTS', hitsAerial: true },
  PRIMAL_CASTER: { damageType: 'ARTS', hitsAerial: true },
  SHAPER_CASTER: { damageType: 'ARTS', hitsAerial: true },

  // === MEDIC (7) ===
  ST_MEDIC: { damageType: 'HEAL', attackTargetCount: 1 },
  MEDIC: { damageType: 'HEAL', attackTargetCount: 1 },
  MULTI_TARGET_MEDIC: { damageType: 'HEAL', attackTargetCount: 3 },
  THERAPIST: { damageType: 'HEAL', attackTargetCount: 1 },
  WANDERING_MEDIC: { damageType: 'HEAL', healsElemental: true, attackTargetCount: 1 },
  INCANTATION_MEDIC: { damageType: 'ARTS', hitsAerial: true, attackTargetCount: 1 },
  CHAIN_MEDIC: { damageType: 'HEAL', attackTargetCount: 3 },

  // === SUPPORTER (7) ===
  DECEL_BINDER: { damageType: 'ARTS', hitsAerial: true },
  HEXER: { damageType: 'ARTS', hitsAerial: true },
  SUMMONER: { damageType: 'ARTS', hitsAerial: true },
  BARD: { damageType: 'HEAL', cannotBlock: true, attackTargetCount: 'ALL_IN_RANGE' },
  ABJURER: { damageType: 'ARTS', hitsAerial: true },
  ARTIFICER: { deployTypeOverride: 'MELEE', damageType: 'PHYSICAL', hitsAerial: false },
  RITUALIST: { damageType: 'ARTS', hitsAerial: true },

  // === SPECIALIST (10) ===
  // EXE-X module should set moduleUpgrades: { refundDPOnRetreat: 0.8 }.
  EXECUTOR: { redeployTime: 18, refundDPOnRetreat: 0.5 },
  PUSH_STROKER: { deployTypeOverride: 'BOTH', attackTargetCount: 'BLOCK_COUNT' },
  HOOKMASTER: { deployTypeOverride: 'BOTH', hitsAerial: true, attackTargetCount: 1 },
  AMBUSHER: { deployTypeOverride: 'BOTH', cannotBlock: true, attackTargetCount: 'ALL_IN_RANGE' },
  GEEK: { deployTypeOverride: 'RANGED', hitsAerial: true, cannotBlock: true },
  MERCHANT: { redeployTime: 25, refundDPOnRetreat: 0, dpDrainInterval: 3 },
  TRAPMASTER: { deployTypeOverride: 'RANGED', hitsAerial: true, cannotBlock: true },
  DOLLKEEPER: { redeployTime: 35 },
  ALCHEMIST: { deployTypeOverride: 'RANGED', hitsAerial: true, cannotBlock: true },
  SKY_RANGER: { deployTypeOverride: 'BOTH', hitsAerial: true, cannotBlock: true }
};

export class ArchetypeEngine {
  static applyArchetype(operator, className, archetypeName, moduleUpgrades = {}, customOverrides = {}) {
    const classDefaults = CLASSES[className] || CLASSES.GUARD;
    const archFlags = ARCHETYPES[archetypeName] || {};

    // Merge order: Class Defaults -> Archetype Flags -> Module Upgrades -> Custom Overrides
    const merged = {
      ...DEFAULT_TRAIT_FLAGS,
      deployType: classDefaults.deployType,
      damageType: classDefaults.defaultDamageType,
      classColor: classDefaults.color,
      ...archFlags,
      ...moduleUpgrades,
      ...customOverrides
    };

    if (merged.deployTypeOverride) {
      merged.deployType = merged.deployTypeOverride;
    }
    if (!merged.damageType) {
      merged.damageType = classDefaults.defaultDamageType;
    }

    Object.assign(operator, merged);
    return operator;
  }

  static canDeployOnTile(operator, tileType) {
    // 1 = Ground, 2 = High Ground
    if (tileType !== 1 && tileType !== 2) return false;
    if (operator.deployType === 'BOTH') return true;
    if (operator.deployType === 'MELEE') return tileType === 1;
    if (operator.deployType === 'RANGED') return tileType === 2;
    return false;
  }
}