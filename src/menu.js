import { OPERATORS, STAGES, ENEMIES, getStageEntry } from './registry.js';
import { StageEngine } from './engines/StageEngine.js';

/**
 * Menu
 * Pre-stage setup screen: pick a squad, lock each operator's skill, pick a
 * stage and mode. Hands a plain `selection` object to main.js on START:
 *   { stageId, mode, squad: [{ id, skill }] }
 * Skills are locked at this point; the in-stage UI has no skill switching.
 */

const MAX_SQUAD = 12;
const STORAGE_KEY = 'td-menu-selection-v1';

const CLASS_ORDER = ['VANGUARD', 'GUARD', 'DEFENDER', 'SNIPER', 'CASTER', 'MEDIC', 'SUPPORTER', 'SPECIALIST'];

const state = { stageId: null, mode: 'NORMAL', squad: [], skills: {}, modules: {} };
let classFilter = 'ALL'; // view-only filter, not part of the saved selection
const opMeta = new Map();     // operatorId -> preview instance (metadata only)
const stageMeta = new Map();  // `${stageId}:${mode}` -> preview stage
let onStart = null;

const $ = (id) => document.getElementById(id);

/* ---------- Metadata helpers (instances are never used in a stage) ---------- */

function getOpMeta(entry) {
  if (!opMeta.has(entry.id)) opMeta.set(entry.id, entry.create());
  return opMeta.get(entry.id);
}

function getStageMeta(entry, mode) {
  const key = `${entry.id}:${mode}`;
  if (entry.dynamic || !stageMeta.has(key)) stageMeta.set(key, entry.create(mode));
  return stageMeta.get(key);
}

function skillSummary(id, cfg) {
  const dur = cfg.duration > 0 ? `${cfg.duration}s` : 'Instant';
  const label = cfg.name ? `${id} ${cfg.name}` : id;
  return `${label} · ${cfg.spCost} SP (${cfg.spType}) · ${dur} · ${cfg.trigger} · M${cfg.mastery ?? 1}`;
}

function moduleSummary(id, cfg) {
  const title = cfg.name ? `${id} ${cfg.name}` : id;
  const labels = { hp: 'HP', atk: 'ATK', def: 'DEF', res: 'RES', block: 'BLK', cost: 'DP', attackInterval: 'ASPD' };
  const bits = [];
  const stats = cfg.stats || {};
  for (const [key, text] of Object.entries(labels)) {
    if (stats[key]) bits.push(`${text} ${stats[key] > 0 ? '+' : ''}${stats[key]}`);
  }
  const traits = Object.keys(cfg.moduleUpgrades || {});
  if (traits.length) bits.push(`Trait: ${traits.join(', ')}`);
  return bits.length ? `${title} · ${bits.join(' · ')}` : title;
}

/* ---------- Enemy preview + letter grading ---------- */

// Reference maximums for grading. Floors keep grades meaningful while the
// roster is small; the real roster max takes over once an enemy exceeds them.
const STAT_FLOORS = { hp: 10000, atk: 1000, def: 300, res: 50, speed: 1.2 };
const GRADE_STEPS = [['S', 0.85], ['A', 0.65], ['B', 0.45], ['C', 0.25], ['D', 0.1]];
const RANK_ORDER = { NORMAL: 0, ELITE: 1, BOSS: 2 };
const GRADE_STATS = [['HP', 'hp'], ['ATK', 'atk'], ['DEF', 'def'], ['RES', 'res'], ['SPD', 'speed']];
let statMaxCache = null;

function createEnemyPreview(enemyId, level) {
  const EnemyClass = ENEMIES[enemyId];
  return EnemyClass ? new EnemyClass(level) : StageEngine.createFallbackEnemy(enemyId, level);
}

function getStatMax() {
  if (statMaxCache) return statMaxCache;
  const max = { ...STAT_FLOORS };
  const absorb = (enemy) => {
    for (const s of Object.values(enemy.levels)) {
      max.hp = Math.max(max.hp, s.hp);
      max.atk = Math.max(max.atk, s.atk);
      max.def = Math.max(max.def, s.def);
      max.res = Math.max(max.res, s.res);
    }
    max.speed = Math.max(max.speed, enemy.speed);
  };
  for (const id of Object.keys(ENEMIES)) absorb(createEnemyPreview(id, 0));
  absorb(StageEngine.createFallbackEnemy('fallback', 0));
  statMaxCache = max;
  return max;
}

function gradeFor(value, max) {
  const ratio = max > 0 ? value / max : 0;
  for (const [letter, min] of GRADE_STEPS) if (ratio >= min) return letter;
  return 'E';
}

// Unique enemies of a stage (waves + sandbox summon list), with the level they
// will actually spawn at and Challenge Mode multipliers applied.
function getStageEnemies(stage, mode) {
  const cr = mode === 'CHALLENGE' ? (stage.challengeRestrictions || {}) : {};
  const offset = cr.enemyLevelOffset || 0;
  const wanted = new Map();
  const add = (id, baseLevel) => {
    const level = (baseLevel || 0) + offset;
    wanted.set(`${id}:${level}`, { id, level });
  };
  stage.waves.forEach(w => add(w.enemyId, w.level));
  (stage.preplaced || []).forEach(p => add(p.enemyId, p.level));
  (stage.summonableEnemies || []).forEach(s => add(s.id, s.defaultLevel));

  const max = getStatMax();
  const list = [...wanted.values()].map(({ id, level }) => {
    const enemy = createEnemyPreview(id, level);
    const mult = enemy.isBoss ? cr.bossStatMultiplier : cr.enemyStatMultiplier;
    const stats = { hp: enemy.maxHp, atk: enemy.atk, def: enemy.def, res: enemy.res, speed: enemy.speed };
    if (mult) {
      for (const key of ['hp', 'atk', 'def', 'res']) {
        if (mult[key]) stats[key] = Math.round(stats[key] * mult[key]);
      }
    }
    const grades = {};
    for (const [, key] of GRADE_STATS) grades[key] = gradeFor(stats[key], max[key]);
    return { name: enemy.name, rank: enemy.rank, types: enemy.type, level, grades };
  });

  list.sort((a, b) => (RANK_ORDER[a.rank] ?? 0) - (RANK_ORDER[b.rank] ?? 0) || a.name.localeCompare(b.name));
  return list;
}

function renderEnemySection(stage, mode) {
  const enemies = getStageEnemies(stage, mode);
  if (enemies.length === 0) return '';
  const rows = enemies.map(e => `
    <div class="menu-enemy-row">
      <div class="menu-enemy-head">
        <span class="menu-enemy-name">${e.name}</span>
        ${e.level > 0 ? `<span class="menu-enemy-lv">Lv.${e.level}</span>` : ''}
        <span class="menu-enemy-rank ${e.rank.toLowerCase()}">${e.rank}</span>
      </div>
      <div class="menu-enemy-types">${e.types.join(' · ')}</div>
      <div class="menu-enemy-grades">
        ${GRADE_STATS.map(([label, key]) => `
          <span class="grade-cell"><i>${label}</i><b class="grade g-${e.grades[key]}">${e.grades[key]}</b></span>
        `).join('')}
      </div>
    </div>
  `).join('');
  return `<div class="menu-enemy-title">ENEMIES</div>${rows}`;
}

/* ---------- Persistence ---------- */

function loadState() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    saved = null;
  }

  for (const entry of OPERATORS) {
    state.skills[entry.id] = getOpMeta(entry).equippedSkill;
    state.modules[entry.id] = getOpMeta(entry).equippedModule ?? null;
  }

  if (saved) {
    for (const [id, sk] of Object.entries(saved.skills || {})) {
      const entry = OPERATORS.find(o => o.id === id);
      if (entry && getOpMeta(entry).skills[sk]) state.skills[id] = sk;
    }
    for (const [id, mid] of Object.entries(saved.modules || {})) {
      const entry = OPERATORS.find(o => o.id === id);
      if (entry && (mid === null || getOpMeta(entry).modules?.[mid])) state.modules[id] = mid;
    }
    state.squad = [...new Set(saved.squad || [])]
      .filter(id => OPERATORS.some(o => o.id === id))
      .slice(0, MAX_SQUAD);
    if (STAGES.some(s => s.id === saved.stageId)) state.stageId = saved.stageId;
    if (saved.mode === 'CHALLENGE') state.mode = 'CHALLENGE';
  }

  if (!state.stageId) state.stageId = STAGES[0]?.id ?? null;
  normalizeMode();
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable; selection just won't persist */
  }
}

function normalizeMode() {
  const entry = getStageEntry(state.stageId);
  if (entry && entry.supportsChallenge === false) state.mode = 'NORMAL';
}

/* ---------- Derived state ---------- */

function getBannedClasses() {
  if (state.mode !== 'CHALLENGE') return [];
  const entry = getStageEntry(state.stageId);
  if (!entry) return [];
  return getStageMeta(entry, 'CHALLENGE').challengeRestrictions?.bannedClasses || [];
}

function getSquadOps() {
  return state.squad
    .map(id => OPERATORS.find(o => o.id === id))
    .filter(Boolean)
    .map(getOpMeta);
}

function canStart() {
  if (!state.stageId || state.squad.length === 0) return false;
  const banned = getBannedClasses();
  return getSquadOps().some(op => !banned.includes(op.class));
}

/* ---------- Actions ---------- */

function toggleOperator(id) {
  const idx = state.squad.indexOf(id);
  if (idx !== -1) state.squad.splice(idx, 1);
  else if (state.squad.length < MAX_SQUAD) state.squad.push(id);
  refresh();
}

function selectSkill(id, skill) {
  state.skills[id] = skill;
  if (!state.squad.includes(id) && state.squad.length < MAX_SQUAD) state.squad.push(id);
  refresh();
}

function selectModule(id, moduleId) {
  state.modules[id] = moduleId;
  if (!state.squad.includes(id) && state.squad.length < MAX_SQUAD) state.squad.push(id);
  refresh();
}

function selectStage(id) {
  state.stageId = id;
  normalizeMode();
  refresh();
}

function setMode(mode) {
  state.mode = mode;
  normalizeMode();
  refresh();
}

/* ---------- Rendering ---------- */

function renderClassFilter() {
  const el = $('menu-class-filter');
  el.innerHTML = '';

  const counts = {};
  for (const entry of OPERATORS) {
    const cls = getOpMeta(entry).class;
    counts[cls] = (counts[cls] || 0) + 1;
  }

  const addChip = (value, count) => {
    const btn = document.createElement('button');
    btn.className = `filter-chip${classFilter === value ? ' active' : ''}`;
    btn.textContent = `${value} ${count}`;
    btn.disabled = count === 0;
    btn.addEventListener('click', () => {
      classFilter = value === 'ALL' || classFilter === value ? 'ALL' : value;
      refresh();
    });
    el.appendChild(btn);
  };

  addChip('ALL', OPERATORS.length);
  for (const cls of CLASS_ORDER) addChip(cls, counts[cls] || 0);
}

function renderOperators() {
  const list = $('menu-operator-list');
  list.innerHTML = '';

  const visible = OPERATORS.filter(
    entry => classFilter === 'ALL' || getOpMeta(entry).class === classFilter
  );
  if (visible.length === 0) {
    list.innerHTML = '<div class="menu-info-line">No operators in this class.</div>';
  }

  for (const entry of visible) {
    const op = getOpMeta(entry);
    const slot = state.squad.indexOf(entry.id);
    const picked = slot !== -1;
    const skillId = state.skills[entry.id];
    const skillCfg = op.skills[skillId];
    const moduleIds = Object.keys(op.modules || {});
    const moduleId = state.modules[entry.id] ?? null;
    const moduleCfg = moduleId ? op.modules[moduleId] : null;

    const skillChips = Object.keys(op.skills).map(id => `
      <button class="skill-chip ${id === skillId ? 'active' : ''}"
              data-skill="${id}" title="${skillSummary(id, op.skills[id])}">${id}</button>
    `).join('');

    const moduleRow = moduleIds.length ? `
      <div class="op-skill-selector">
        <span class="menu-row-label">MOD</span>
        <button class="skill-chip ${moduleId === null ? 'active' : ''}"
                data-module="NONE" title="No module">NONE</button>
        ${moduleIds.map(id => `
          <button class="skill-chip ${id === moduleId ? 'active' : ''}"
                  data-module="${id}" title="${moduleSummary(id, op.modules[id])}">${id}</button>
        `).join('')}
      </div>` : '';

    const card = document.createElement('div');
    card.className = `menu-op-card${picked ? ' picked' : ''}`;
    card.innerHTML = `
      <div class="op-card-top">
        <span class="op-card-name">${op.name}</span>
        <span class="op-card-cost">${op.cost}</span>
      </div>
      <div class="op-card-meta">${op.class} · ${op.archetype} · BLK ${op.block}</div>
      <div class="op-skill-selector">
        <span class="menu-row-label">SKL</span>${skillChips}
      </div>
      ${moduleRow}
      <div class="menu-skill-detail">${skillCfg ? skillSummary(skillId, skillCfg) : 'No skill'}</div>
      ${moduleCfg ? `<div class="menu-skill-detail">${moduleSummary(moduleId, moduleCfg)}</div>` : ''}
      ${picked ? `<div class="menu-slot-tag">${slot + 1}</div>` : ''}
    `;

    card.querySelectorAll('.skill-chip[data-skill]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectSkill(entry.id, btn.dataset.skill);
      });
    });
    card.querySelectorAll('.skill-chip[data-module]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectModule(entry.id, btn.dataset.module === 'NONE' ? null : btn.dataset.module);
      });
    });
    card.addEventListener('click', () => toggleOperator(entry.id));
    list.appendChild(card);
  }

  $('menu-squad-count').textContent = `${state.squad.length} / ${MAX_SQUAD}`;
}

function renderStages() {
  const list = $('menu-stage-list');
  list.innerHTML = '';

  for (const entry of STAGES) {
    const stage = getStageMeta(entry, 'NORMAL');
    const card = document.createElement('div');
    card.className = `menu-stage-card${entry.id === state.stageId ? ' picked' : ''}`;
    card.innerHTML = `
      <div class="op-card-top">
        <span class="op-card-name">${stage.name}</span>
        ${entry.supportsChallenge === false ? '' : '<span class="menu-cm-badge">CM</span>'}
      </div>
      <div class="op-card-meta">${entry.description || ''}</div>
    `;
    card.addEventListener('click', () => selectStage(entry.id));
    list.appendChild(card);
  }

  const entry = getStageEntry(state.stageId);
  const noCM = entry && entry.supportsChallenge === false;
  $('btn-menu-mode-normal').classList.toggle('active', state.mode === 'NORMAL');
  $('btn-menu-mode-challenge').classList.toggle('active', state.mode === 'CHALLENGE');
  $('btn-menu-mode-challenge').disabled = Boolean(noCM);
}

function renderInfo() {
  const infoEl = $('menu-stage-info');
  const entry = getStageEntry(state.stageId);
  if (!entry) {
    infoEl.innerHTML = '<div class="menu-info-line">No stages registered.</div>';
    return;
  }

  const stage = getStageMeta(entry, state.mode);
  const lines = [
    stage.waveCount
      ? `Grid ${stage.cols} × ${stage.rows} · Waves ${stage.waveCount} · Enemies ${stage.waves.length + stage.preplaced.length}`
      : `Grid ${stage.cols} × ${stage.rows} · Waves ${stage.waves.length}`,
    `Starting DP ${stage.startingDP} · Life ${stage.maxLife}`
  ];
  const deployLimit = stage.getDeploymentLimit?.();
  if (deployLimit != null) {
    const lowered = state.mode === 'CHALLENGE' && deployLimit < stage.deploymentLimit;
    lines.push(`Deployment limit ${deployLimit}${lowered ? ` (normally ${stage.deploymentLimit})` : ''}`);
  }

  if (state.mode === 'CHALLENGE') {
    const cr = stage.challengeRestrictions || {};
    if (cr.bannedClasses?.length) lines.push(`Banned classes: ${cr.bannedClasses.join(', ')}`);
    if (cr.enemyLevelOffset) lines.push(`Enemy level +${cr.enemyLevelOffset}`);
    if (cr.dpCostMultiplier) {
      const parts = Object.entries(cr.dpCostMultiplier).map(([k, v]) => `${k} ×${v}`);
      lines.push(`DP cost: ${parts.join(', ')}`);
    }
    const sealed = (stage.sealedTiles?.length || 0) + (cr.sealedTiles?.length || 0);
    if (sealed) lines.push(`Sealed tiles: ${sealed}`);
    if (cr.bossStatMultiplier) lines.push('Boss stats enhanced');
    if (cr.enemyStatMultiplier) lines.push('Enemy stats enhanced');
  }

  let html = lines.map(l => `<div class="menu-info-line">${l}</div>`).join('');
  html += renderEnemySection(stage, state.mode);

  const banned = getBannedClasses();
  if (banned.length) {
    const blocked = getSquadOps().filter(op => banned.includes(op.class)).map(op => op.name);
    if (blocked.length) {
      html += `<div class="menu-warning">Cannot deploy in this mode: ${blocked.join(', ')}</div>`;
    }
  }
  infoEl.innerHTML = html;
}

function renderFooter() {
  const entry = getStageEntry(state.stageId);
  const stageName = entry ? getStageMeta(entry, state.mode).name : '—';
  $('menu-summary').textContent =
    `${state.squad.length}/${MAX_SQUAD} operators · ${stageName} · ${state.mode}`;
  $('btn-start-stage').disabled = !canStart();
}

function refresh() {
  renderClassFilter();
  renderOperators();
  renderStages();
  renderInfo();
  renderFooter();
  saveState();
}

/* ---------- Public API ---------- */

export function initMenu(startCallback) {
  onStart = startCallback;
  loadState();

  $('btn-menu-mode-normal').addEventListener('click', () => setMode('NORMAL'));
  $('btn-menu-mode-challenge').addEventListener('click', () => setMode('CHALLENGE'));
  $('btn-clear-squad').addEventListener('click', () => {
    state.squad = [];
    refresh();
  });
  $('btn-start-stage').addEventListener('click', () => {
    if (!canStart()) return;
    saveState();
    onStart({
      stageId: state.stageId,
      mode: state.mode,
      squad: state.squad.map(id => ({ id, skill: state.skills[id], moduleId: state.modules[id] ?? null }))
    });
  });

  refresh();
}

export function showMenu(lastSelection = null) {
  if (lastSelection) {
    state.stageId = lastSelection.stageId;
    state.mode = lastSelection.mode;
    normalizeMode();
  }
  $('menu-screen').classList.remove('hidden');
  refresh();
}

export function hideMenu() {
  $('menu-screen').classList.add('hidden');
}
