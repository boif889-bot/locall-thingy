/**
 * Registry — the single catalog of Operators, Enemies and Stages.
 *
 * Files are loaded with dynamic import() and a try/catch per file, so a missing
 * file (moved into a folder you zipped, deleted, or broken) is simply SKIPPED
 * instead of crashing the whole game. Everything that imports this module
 * (main.js, menu.js) waits for the loading to finish (top-level await), then
 * sees only what actually loaded.
 *
 * To add content: create the file, then add ONE line to the matching list below.
 *   operators / enemies: ['file_name_without_js', 'ExportedClassName']
 *   stages: { id, className, description, ... } (file name = id)
 * To park content: move the file out of its folder. Nothing else to edit.
 */

// ───────────── Content lists (one line per file) ─────────────
const OPERATOR_FILES = [
  ['gladiia', 'Gladiia'],
  ['kirin_r_yato', 'KirinRYato'],
  ['texas_omertosa', 'TexasOmertosa'],
  ['fiammetta', 'Fiammetta'],
  ['passenger', 'Passenger'],
  ['violet_mizutsune_orchid', 'VioletMizutsuneOrchid'],
  ['haruka', 'Haruka'],
  ['shu', 'Shu'],
  ['chen', 'Chen'],
  ['irene', 'Irene'],
  ['myrtle', 'Myrtle'],
  ['ines', 'Ines'],
  ['chongyue', 'Chongyue'],
  ['lumen', 'Lumen'],
  ['kaltsit', 'Kaltsit'],
];

const ENEMY_FILES = [
  ['frostnova', 'FrostNova'],
  ['shielded_soldier', 'ShieldedSoldier'],
  ['butcher', 'Butcher'],
  ['hound_pro', 'HoundPro'],
  ['monster_mk2', 'MonsterMk2'],
  ['raptor', 'Raptor'],
  ['soldier', 'Soldier'],
  ['crossbowman_leader', 'CrossbowmanLeader'],
  ['mortar_leader', 'MortarLeader'],
  ['infused_slug', 'InfusedSlug'],
  ['originium_slug_b', 'OriginiumSlugB'],
  ['acid_slug_a', 'AcidSlugA'],
  ['infused_slug_a', 'InfusedSlugA'],
  ['rabid_hound_pro', 'RabidHoundPro'],
  ['caster', 'Caster'],
  ['airborne_soldier_leader', 'AirborneSoldierLeader'],
  ['caster_leader', 'CasterLeader'],
  ['senior_caster', 'SeniorCaster'],
  ['senior_caster_leader', 'SeniorCasterLeader'],
  ['dual_swordsman_leader', 'DualSwordsmanLeader'],
  ['light_armored_soldier', 'LightArmoredSoldier'],
  ['light_armored_soldier_leader', 'LightArmoredSoldierLeader'],
  ['heavy_defender', 'HeavyDefender'],
  ['heavy_defender_leader', 'HeavyDefenderLeader'],
  ['heavy_defender_lieutenant', 'HeavyDefenderLieutenant'],
  ['metal_crab', 'MetalCrab'],
  ['lurker', 'Lurker'],
  ['wraith', 'Wraith'],
  ['defender_4', 'Defender4'],
  ['invisible_crossbowman_leader', 'InvisibleCrossbowmanLeader'],
  ['invisible_caster', 'InvisibleCaster'],
  ['invisible_caster_leader', 'InvisibleCasterLeader'],
  ['sarkaz_greatswordsman', 'SarkazGreatswordsman'],
  ['sarkaz_greatswordsman_leader', 'SarkazGreatswordsmanLeader'],
  ['sarkaz_crossbowman', 'SarkazCrossbowman'],
  ['sarkaz_crossbowman_leader', 'SarkazCrossbowmanLeader'],
  ['sarkaz_caster', 'SarkazCaster'],
  ['sarkaz_caster_leader', 'SarkazCasterLeader'],
];

const STAGE_FILES = [
  {
    id: 'ep10_artillery',
    className: 'Ep10ArtilleryStage',
    description: 'Artillery encounter with a FrostNova boss phase.',
    supportsChallenge: true,
  },
  {
    id: 'practice_arena',
    className: 'PracticeArenaStage',
    description: 'Sandbox arena with central high-ground blocks and clickable enemy summon cards.',
    supportsChallenge: true,
  },
  {
    id: 'random_ops',
    className: 'RandomOpsStage',
    description: 'Randomly generated operation. Use RANDOMIZE inside the stage for a new one.',
    supportsChallenge: true,
    dynamic: true, // menu must not cache its preview; has a static reroll()
  },
  {
    id: 'random_terrain',
    className: 'RandomTerrainStage',
    description: 'Random Ops with terrain: Fences and Holes help you; Tunnels and Heat Pumps help the enemy.',
    supportsChallenge: true,
    dynamic: true,
  },
];

// ───────────── Exports (filled in below, before anyone can read them) ─────────────
export const OPERATORS = [];
export const STAGES = [];
export const ENEMIES = {};

export function getOperatorEntry(id) {
  return OPERATORS.find(o => o.id === id) || null;
}

export function getStageEntry(id) {
  return STAGES.find(s => s.id === id) || null;
}

// ───────────── Loader ─────────────
const skipped = [];

// Returns the exported class, or null if the file is missing/broken.
async function loadClass(folder, id, className) {
  try {
    const mod = await import(`./${folder}/${id}.js`);
    const Cls = mod[className];
    if (typeof Cls !== 'function') throw new Error(`no exported class "${className}"`);
    return Cls;
  } catch (err) {
    skipped.push(`${folder}/${id}.js`);
    console.warn(`[registry] skipped ${folder}/${id}.js — ${err.message}`);
    return null;
  }
}

const [operatorClasses, enemyClasses, stageClasses] = await Promise.all([
  Promise.all(OPERATOR_FILES.map(([id, cls]) => loadClass('operators', id, cls))),
  Promise.all(ENEMY_FILES.map(([id, cls]) => loadClass('enemies', id, cls))),
  Promise.all(STAGE_FILES.map(s => loadClass('stages', s.id, s.className))),
]);

OPERATOR_FILES.forEach(([id], i) => {
  const Cls = operatorClasses[i];
  if (Cls) OPERATORS.push({ id, create: (skill, moduleId) => new Cls(skill, moduleId) });
});

ENEMY_FILES.forEach(([id], i) => {
  const Cls = enemyClasses[i];
  if (Cls) ENEMIES[id] = Cls;
});

STAGE_FILES.forEach(({ className, ...meta }, i) => {
  const Cls = stageClasses[i];
  if (!Cls) return;
  const entry = { ...meta, create: (mode) => new Cls(mode) };
  if (meta.dynamic && typeof Cls.reroll === 'function') entry.randomize = () => Cls.reroll();
  STAGES.push(entry);
});

console.info(
  `[registry] loaded ${OPERATORS.length} operators, ${Object.keys(ENEMIES).length} enemies, ${STAGES.length} stages` +
  (skipped.length ? ` — skipped ${skipped.length} missing/broken file(s)` : '')
);