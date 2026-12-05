import { StageEngine } from './engines/StageEngine.js';
import { SkillEffectEngine } from './engines/SkillEffectEngine.js';
import { ENEMIES, getOperatorEntry, getStageEntry } from './registry.js';
import { initMenu, showMenu, hideMenu } from './menu.js';

// Register custom enemies (listed in registry.js)
for (const [id, EnemyClass] of Object.entries(ENEMIES)) {
  StageEngine.registerEnemy(id, EnemyClass);
}

// App State
let currentMode = 'NORMAL';
let baseSpeed = 1;
let isPaused = false;
let stageEngine = null;
let roster = [];
let selection = null;   // { stageId, mode, squad: [{ id, skill }] } from the menu
let inMenu = true;

let deployCandidate = null;     // Operator selected from bottom bar
let pendingPlacement = null;    // { op, x, y, direction }
let selectedOperator = null;    // Deployed operator clicked on map
let tileSize = 84;
let dragStart = null;
let summonLevel = 0;
let summonRoute = null;
let showSkillRange = true;       // inspector tab: preview the equipped skill's range

// DOM Elements
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const arenaContainer = document.getElementById('arena-container');

const stageNameEl = document.getElementById('stage-name');
const cmBannerEl = document.getElementById('cm-restrictions');
const dpValueEl = document.getElementById('dp-value');
const dpBarFillEl = document.getElementById('dp-bar-fill');
const lifeCounterEl = document.getElementById('life-counter');
const enemyCounterEl = document.getElementById('enemy-counter');
const timeScaleEl = document.getElementById('timescale-indicator');

const bossBarEl = document.getElementById('boss-bar-container');
const bossNameEl = document.getElementById('boss-name');
const bossHpTextEl = document.getElementById('boss-hp-text');
const bossHpFillEl = document.getElementById('boss-hp-fill');
const stageBannerEl = document.getElementById('stage-banner');

const enemySummonBarEl = document.getElementById('enemy-summon-bar');
const operatorBarEl = document.getElementById('operator-bar');
const dirSelectorEl = document.getElementById('direction-selector');
const inspectorEl = document.getElementById('operator-inspector');
const stageDimEl = document.getElementById('stage-dim');
const deployPillEl = document.getElementById('deploy-pill');
const deployCounterEl = document.getElementById('deploy-counter');
const rangeTabEl = document.getElementById('btn-range-preview');

function initStage(mode = currentMode) {
  if (!selection) return;
  currentMode = mode;
  selection.mode = mode;
  const stage = getStageEntry(selection.stageId).create(mode);
  stageEngine = new StageEngine(stage);

  // Fresh operator instances every time, with the skill locked in at the menu
  roster = selection.squad.map(({ id, skill, moduleId }) => getOperatorEntry(id).create(skill, moduleId));
  deployCandidate = null;
  pendingPlacement = null;
  selectedOperator = null;
  isPaused = false;

  const routeNames = Object.keys(stage.routes);
  summonRoute = routeNames.includes(summonRoute) ? summonRoute : (routeNames[0] || null);
  summonLevel = 0;

  stageNameEl.textContent = stage.name;
  document.getElementById('btn-randomize').classList.toggle('hidden', !getStageEntry(selection.stageId).randomize);
  updateModeButtons();
  updateSpeedButtons();
  updateChallengeBanner();
  hideDirectionSelector();
  hideInspector();
  renderEnemySummonBar();
  resizeCanvas();
  renderOperatorBar();
}

function updateModeButtons() {
  document.getElementById('btn-mode-normal').classList.toggle('active', currentMode === 'NORMAL');
  document.getElementById('btn-mode-challenge').classList.toggle('active', currentMode === 'CHALLENGE');
}

function updateSpeedButtons() {
  document.getElementById('btn-pause').classList.toggle('active', isPaused);
  document.getElementById('btn-speed-1x').classList.toggle('active', !isPaused && baseSpeed === 1);
  document.getElementById('btn-speed-2x').classList.toggle('active', !isPaused && baseSpeed === 2);
}

// Single entry point for pausing / unpausing. While paused the player may look
// around (select operators, read the inspector) but cannot deploy, activate
// skills, deactivate skills or retreat. Any half-finished deployment is dropped.
function setPaused(value) {
  isPaused = value;
  if (isPaused && (deployCandidate || pendingPlacement)) {
    cancelPlacement();
  }
  updateSpeedButtons();
  renderOperatorBar();
  updateInspector();
}

function updateChallengeBanner() {
  const cr = stageEngine.stage.challengeRestrictions;
  if (currentMode === 'CHALLENGE' && cr) {
    const parts = [];
    if (cr.bannedClasses?.length) parts.push(`Banned: ${cr.bannedClasses.join(', ')}`);
    if (cr.enemyLevelOffset) parts.push(`Enemy Lv +${cr.enemyLevelOffset}`);
    if (cr.bossStatMultiplier) parts.push('Boss Enhanced');
    if (cr.enemyStatMultiplier) parts.push('Enemies Enhanced');
    if (cr.sealedTiles?.length) parts.push(`Sealed: ${cr.sealedTiles.length}`);
    const baseLimit = stageEngine.stage.deploymentLimit;
    if (cr.deploymentLimit != null && (baseLimit == null || cr.deploymentLimit < baseLimit)) {
      parts.push(`Deploy Limit ${cr.deploymentLimit}`);
    }
    if (cr.dpCostMultiplier?.GLOBAL > 1) parts.push(`DP Cost ×${cr.dpCostMultiplier.GLOBAL}`);
    cmBannerEl.textContent = `CHALLENGE MODE: ${parts.join(' · ')}`;
    cmBannerEl.classList.remove('hidden');
  } else {
    cmBannerEl.classList.add('hidden');
  }
}

function getEffectiveTimeScale() {
  if (!stageEngine || isPaused || stageEngine.status !== 'RUNNING') return 0;
  // Bullet-time while deploying OR while a deployed operator is selected (skill / retreat)
  if (deployCandidate || pendingPlacement || (selectedOperator && selectedOperator.isDeployed)) return 0.1;
  return baseSpeed;
}

function resizeCanvas() {
  if (!stageEngine) return;
  const { cols, rows } = stageEngine.stage;
  const maxW = arenaContainer.clientWidth - 32;
  const maxH = arenaContainer.clientHeight - 32;
  tileSize = Math.max(32, Math.min(110, Math.floor(Math.min(maxW / cols, maxH / rows))));
  canvas.width = cols * tileSize;
  canvas.height = rows * tileSize;
  positionDirectionSelector();
  positionInspector();
}

function renderEnemySummonBar() {
  if (!stageEngine || !stageEngine.stage.summonableEnemies?.length) {
    enemySummonBarEl.classList.add('hidden');
    enemySummonBarEl.innerHTML = '';
    return;
  }

  enemySummonBarEl.classList.remove('hidden');
  enemySummonBarEl.innerHTML = '';

  const controls = document.createElement('div');
  controls.className = 'summon-controls';

  const title = document.createElement('div');
  title.className = 'summon-title';
  title.textContent = 'SUMMON ENEMY';
  controls.appendChild(title);

  const row = document.createElement('div');
  row.className = 'summon-control-row';

  for (const lv of [0, 1]) {
    const lvBtn = document.createElement('button');
    lvBtn.className = `btn${summonLevel === lv ? ' active' : ''}`;
    lvBtn.textContent = `Lv.${lv}`;
    lvBtn.addEventListener('click', () => {
      summonLevel = lv;
      renderEnemySummonBar();
    });
    row.appendChild(lvBtn);
  }

  const routeNames = Object.keys(stageEngine.stage.routes);
  if (routeNames.length > 1) {
    for (const rName of routeNames) {
      const rBtn = document.createElement('button');
      rBtn.className = `btn${summonRoute === rName ? ' active' : ''}`;
      rBtn.textContent = rName.replace('_lane', '').toUpperCase();
      rBtn.addEventListener('click', () => {
        summonRoute = rName;
        renderEnemySummonBar();
      });
      row.appendChild(rBtn);
    }
  }

  const clearBtn = document.createElement('button');
  clearBtn.className = 'btn danger';
  clearBtn.textContent = 'CLEAR';
  clearBtn.addEventListener('click', () => {
    stageEngine.clearEnemies();
  });
  row.appendChild(clearBtn);

  controls.appendChild(row);
  enemySummonBarEl.appendChild(controls);

  const cardsWrap = document.createElement('div');
  cardsWrap.className = 'summon-cards';

  for (const entry of stageEngine.stage.summonableEnemies) {
    const preview = stageEngine.createEnemyInstance(entry.id, summonLevel);
    const card = document.createElement('div');
    card.className = 'enemy-card';
    card.innerHTML = `
      <div class="enemy-card-top">
        <span class="enemy-card-name">${preview.name}</span>
        <span class="enemy-card-rank ${preview.rank === 'ELITE' ? 'elite' : ''}">${preview.rank}</span>
      </div>
      <div class="enemy-card-stats">
        HP ${preview.maxHp} · ATK ${preview.atk} · DEF ${preview.def} · Wt ${preview.weight}
      </div>
      <div class="enemy-card-action">CLICK TO SUMMON (LV.${preview.level})</div>
    `;
    card.addEventListener('click', () => {
      stageEngine.spawnEnemy(entry.id, {
        level: summonLevel,
        route: summonRoute
      });
    });
    cardsWrap.appendChild(card);
  }

  enemySummonBarEl.appendChild(cardsWrap);
}

// Operator cards are built once per roster and then updated in place.
// Rebuilding the DOM every HUD sync made the card a brand-new element between
// mousedown and mouseup, which swallowed fast clicks.
let opCardCache = new Map(); // op -> { el, costEl, overlayEl }

// Every unit that gets a card: each squad operator followed by its summons (op.getSummons()).
// Summon cards are only shown while their owner is deployed.
function getBarUnits() {
  return roster.flatMap(op => [op, ...(op.getSummons?.() || [])]);
}

function buildOperatorBar() {
  operatorBarEl.innerHTML = '';
  opCardCache = new Map();
  for (const op of getBarUnits()) {
    const card = document.createElement('div');
    card.className = 'op-card';
    card.dataset.class = op.class;
    const meta = op.isSummon ? `SUMMON · ${op.owner?.name ?? ''}` : `${op.class} · ${op.archetype}`;
    const skillLine = op.isSummon
      ? `${op.redeployTime}s redeploy`
      : `${op.equippedSkill} · ${op.getEquippedSkillConfig()?.trigger ?? 'NONE'}`;
    card.innerHTML = `
      <div class="op-card-top">
        <span class="op-card-name">${op.name}</span>
        <span class="op-card-cost"></span>
      </div>
      <div class="op-card-meta">${meta}</div>
      <div class="op-skill-locked">
        <span>${skillLine}</span>
      </div>
      <div class="op-overlay-tag hidden"></div>
    `;
    if (op.isSummon) {
      card.style.borderColor = op.classColor || '#a3e635';
      card.style.borderStyle = 'dashed';
    }
    card.title = op.isSummon ? `${op.name} (summoned by ${op.owner?.name})` : `${op.name} (${op.class} · ${op.archetype})`;

    // Decide at click time from live state, not from a stale render
    card.addEventListener('click', () => {
      if (!getOperatorCardState(op).disabled) selectOperatorCard(op);
    });

    operatorBarEl.appendChild(card);
    opCardCache.set(op, {
      el: card,
      costEl: card.querySelector('.op-card-cost'),
      overlayEl: card.querySelector('.op-overlay-tag')
    });
  }
  layoutOperatorBar();
}

// Reserve enough height for the FULL roster so the arena (and tile size) stays
// put while operators are deployed / retreated. Deployed cards are hidden, and
// the remaining cards grow into the freed space.
function layoutOperatorBar() {
  const total = getBarUnits().length; // includes summon cards so the arena doesn't jump
  if (!total) return;
  const cs = getComputedStyle(operatorBarEl);
  const minW = parseFloat(cs.getPropertyValue('--op-card-min')) || 124;
  const gap = parseFloat(cs.getPropertyValue('--op-gap')) || 6;
  const width = operatorBarEl.clientWidth;
  if (!width) return;
  const perRow = Math.max(1, Math.floor((width + gap) / (minW + gap)));
  const rows = Math.max(1, Math.ceil(total / perRow));
  if (operatorBarEl.style.getPropertyValue('--op-rows') !== String(rows)) {
    operatorBarEl.style.setProperty('--op-rows', rows);
  }
}

function getOperatorCardState(op) {
  const effCost = stageEngine.getEffectiveOperatorCost(op);
  const isBanned = stageEngine.isClassBanned(op.class);
  const onCooldown = op.redeployRemaining > 0;
  const isDeployed = op.isDeployed;
  const canAfford = stageEngine.dp >= effCost;
  const limitReached = stageEngine.isDeploymentFull();
  const ownerAbsent = stageEngine.isSummonOwnerAbsent(op);
  return {
    effCost, isBanned, onCooldown, isDeployed, limitReached, ownerAbsent,
    disabled: isPaused || isBanned || onCooldown || isDeployed || !canAfford || limitReached || ownerAbsent
  };
}

function selectOperatorCard(op) {
  if (isPaused) return;
  selectedOperator = null;
  hideInspector();
  if (deployCandidate === op) {
    cancelPlacement();
  } else {
    deployCandidate = op;
    pendingPlacement = null;
    hideDirectionSelector();
  }
  renderOperatorBar();
}

function renderOperatorBar() {
  if (!stageEngine) return;
  const units = getBarUnits();
  if (opCardCache.size !== units.length || units.some(op => !opCardCache.has(op))) {
    buildOperatorBar();
  }

  for (const op of units) {
    const { el, costEl, overlayEl } = opCardCache.get(op);
    const s = getOperatorCardState(op);

    // Summon cards exist only while the owner is on the field
    if (op.isSummon) {
      const display = s.ownerAbsent ? 'none' : '';
      if (el.style.display !== display) el.style.display = display;
      if (s.ownerAbsent) {
        if (deployCandidate === op) {
          deployCandidate = null;
          pendingPlacement = null;
          hideDirectionSelector();
        }
        continue;
      }
    }

    // Deployed operators are removed from the bar until they retreat or die
    el.classList.toggle('is-deployed', s.isDeployed);
    if (s.isDeployed) continue;

    el.classList.toggle('disabled', s.disabled);
    el.classList.toggle('selected', deployCandidate === op);

    const costText = String(s.effCost);
    if (costEl.textContent !== costText) costEl.textContent = costText;
    // Tint the cost when redeploy scaling has raised it above the base price.
    const raised = s.effCost > stageEngine.getBaseEffectiveCost(op);
    const costColor = raised ? '#fca5a5' : '';
    if (costEl.style.color !== costColor) costEl.style.color = costColor;

    let tag = '';
    let color = '';
    if (s.isBanned) tag = 'BANNED';
    else if (s.onCooldown) tag = `${op.redeployRemaining.toFixed(1)}s`;
    else if (s.limitReached) tag = 'LIMIT';

    overlayEl.classList.toggle('hidden', tag === '');
    if (overlayEl.textContent !== tag) overlayEl.textContent = tag;
    overlayEl.style.color = color;
  }
}

function showDirectionSelector() {
  dirSelectorEl.classList.remove('hidden');
  positionDirectionSelector();
  updateDirectionButtons();
}

function positionDirectionSelector() {
  if (!pendingPlacement) return;
  const rect = canvas.getBoundingClientRect();
  const arenaRect = arenaContainer.getBoundingClientRect();
  const cx = rect.left - arenaRect.left + (pendingPlacement.x + 0.5) * tileSize;
  const cy = rect.top - arenaRect.top + (pendingPlacement.y + 0.5) * tileSize;
  dirSelectorEl.style.left = `${cx}px`;
  dirSelectorEl.style.top = `${cy}px`;
}

function updateDirectionButtons() {
  if (!pendingPlacement) return;
  dirSelectorEl.querySelectorAll('.dir-btn').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.dir === pendingPlacement.direction);
  });
}

function hideDirectionSelector() {
  dirSelectorEl.classList.add('hidden');
}

function cancelPlacement() {
  deployCandidate = null;
  pendingPlacement = null;
  hideDirectionSelector();
  renderOperatorBar();
}

function confirmPlacement() {
  if (isPaused || !pendingPlacement) return;
  const { op, x, y, direction } = pendingPlacement;
  if (stageEngine.deployOperator(op, x, y, direction)) {
    deployCandidate = null;
    pendingPlacement = null;
    hideDirectionSelector();
    renderOperatorBar();
  }
}

function hideInspector() {
  inspectorEl.classList.add('hidden');
  stageDimEl.classList.remove('active');
}

// Floats the inspector beside the selected operator (right side, flips to the
// left near the edge) and keeps it inside the arena.
function positionInspector() {
  if (!selectedOperator || !selectedOperator.isDeployed) return;
  if (inspectorEl.classList.contains('hidden')) return;
  const rect = canvas.getBoundingClientRect();
  const arenaRect = arenaContainer.getBoundingClientRect();
  const w = inspectorEl.offsetWidth;
  const h = inspectorEl.offsetHeight;
  const gap = 8;
  const margin = 8;

  const tabW = 46; // the range-preview tab sticks out of one side
  const tileLeft = rect.left - arenaRect.left + selectedOperator.x * tileSize;
  const tileRight = tileLeft + tileSize;
  const tileMidY = rect.top - arenaRect.top + (selectedOperator.y + 0.5) * tileSize;

  let left = tileRight + gap;
  let flip = false;
  if (left + w + tabW > arenaRect.width - margin) { left = tileLeft - gap - w; flip = true; }
  left = Math.max(flip ? margin + tabW : margin, left);
  inspectorEl.classList.toggle('tab-left', flip);

  let top = tileMidY - h / 2;
  top = Math.max(margin, Math.min(top, arenaRect.height - h - margin));

  inspectorEl.style.left = `${left}px`;
  inspectorEl.style.top = `${top}px`;
}

function setIconButton(btn, symbol, title, disabled) {
  if (btn.textContent !== symbol) btn.textContent = symbol;
  const fullTitle = isPaused ? `${title} (unavailable while paused)` : title;
  btn.title = fullTitle;
  btn.setAttribute('aria-label', fullTitle);
  btn.disabled = disabled || isPaused;
}

function updateInspector() {
  if (!selectedOperator || !selectedOperator.isDeployed) {
    hideInspector();
    return;
  }
  inspectorEl.classList.remove('hidden');
  stageDimEl.classList.add('active');
  const op = selectedOperator;
  const sk = op.getEquippedSkillConfig();

  document.getElementById('insp-name').textContent = op.name;
  document.getElementById('insp-meta').textContent = `${op.class} · ${op.archetype} (${op.level})${op.equippedModule ? ' · ' + op.equippedModule : ''}`;
  document.getElementById('insp-hp').textContent = `${Math.ceil(op.hp)}/${op.maxHp}`;
  document.getElementById('insp-atk').textContent = Math.round(op.atk);
  document.getElementById('insp-def').textContent = Math.round(op.def);
  document.getElementById('insp-block').textContent = `${op.blockedEnemies.length}/${op.getEffectiveBlock()}`;

  const skillBtn = document.getElementById('btn-activate-skill');
  const retreatBtn = document.getElementById('btn-retreat-op');
  if (!sk) {
    // Units without a skill (summons such as Mon3tr)
    document.getElementById('insp-skill-label').textContent = op.isSummon ? `SUMMON · ${op.owner?.name ?? ''}` : 'NO SKILL';
    document.getElementById('insp-sp-text').textContent = '—';
    document.getElementById('insp-sp-fill').style.width = '0%';
    setIconButton(skillBtn, '—', 'No skill', true);
  } else if (SkillEffectEngine.isTieBroken(op, sk)) {
    const tied = op.getTiedUnit?.();
    document.getElementById('insp-skill-label').textContent = `${op.equippedSkill} (M${sk.mastery}) · ${sk.trigger}`;
    document.getElementById('insp-sp-text').textContent = `TIED: deploy ${tied?.name ?? 'summon'}`;
    document.getElementById('insp-sp-fill').style.width = '0%';
    setIconButton(skillBtn, '⛓', `Tied to ${tied?.name ?? 'summon'}`, true);
  } else {
    document.getElementById('insp-skill-label').textContent = `${op.equippedSkill} (M${sk.mastery}) · ${sk.trigger}`;
    if (op.skillActive && sk.toggle) {
      document.getElementById('insp-sp-text').textContent = 'ACTIVE (toggled)';
      document.getElementById('insp-sp-fill').style.width = '100%';
      setIconButton(skillBtn, '⏹', 'Deactivate skill', false);
    } else if (op.skillActive) {
      document.getElementById('insp-sp-text').textContent = `ACTIVE (${op.skillTimer.toFixed(1)}s)`;
      document.getElementById('insp-sp-fill').style.width = `${(op.skillTimer / (sk.duration || 1)) * 100}%`;
      setIconButton(skillBtn, '◉', 'Skill active', true);
    } else {
      document.getElementById('insp-sp-text').textContent = `${Math.floor(op.sp)} / ${sk.spCost} SP`;
      document.getElementById('insp-sp-fill').style.width = `${Math.min(100, (op.sp / sk.spCost) * 100)}%`;
      const ready = sk.trigger === 'MANUAL' && op.sp >= sk.spCost;
      if (sk.trigger === 'AUTO') setIconButton(skillBtn, '↻', 'Auto trigger', true);
      else if (ready) setIconButton(skillBtn, '⚡', 'Activate skill', false);
      else setIconButton(skillBtn, '⏳', 'Charging', true);
    }
  }
  setIconButton(retreatBtn, '↩', 'Retreat', false);

  // Skill range tab: enabled only if the equipped skill declares its own range.
  // Looking is allowed while paused, so this is not routed through setIconButton.
  const hasSkillRange = Boolean(op.getSkillRange?.());
  const previewOn = showSkillRange && hasSkillRange;
  rangeTabEl.disabled = !hasSkillRange;
  rangeTabEl.classList.toggle('active', previewOn);
  rangeTabEl.setAttribute('aria-pressed', String(previewOn));
  rangeTabEl.title = !hasSkillRange
    ? `${op.equippedSkill} does not change range`
    : (showSkillRange ? `Hide ${op.equippedSkill} range preview` : `Preview ${op.equippedSkill} range`);

  positionInspector();
}

// Canvas Input Handling
function getTileFromPointer(e) {
  const rect = canvas.getBoundingClientRect();
  const tx = Math.floor((e.clientX - rect.left) / tileSize);
  const ty = Math.floor((e.clientY - rect.top) / tileSize);
  return { tx, ty };
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 2) {
    cancelPlacement();
    selectedOperator = null;
    hideInspector();
    return;
  }

  const { tx, ty } = getTileFromPointer(e);

  if (deployCandidate) {
    if (isPaused) return;
    if (stageEngine.canDeployOperatorAt(deployCandidate, tx, ty)) {
      deployCandidate.x = tx;
      deployCandidate.y = ty;
      deployCandidate.direction = 'RIGHT';
      pendingPlacement = { op: deployCandidate, x: tx, y: ty, direction: 'RIGHT' };
      dragStart = { x: e.clientX, y: e.clientY };
      showDirectionSelector();
    }
    return;
  }

  // Select deployed operator on map
  const clickedOp = stageEngine.operators.find(o => o.x === tx && o.y === ty);
  selectedOperator = clickedOp || null;
  if (selectedOperator) updateInspector();
  else hideInspector();
});

window.addEventListener('pointermove', (e) => {
  if (!dragStart || !pendingPlacement) return;
  const dx = e.clientX - dragStart.x;
  const dy = e.clientY - dragStart.y;
  if (Math.hypot(dx, dy) > 18) {
    const dir = Math.abs(dx) > Math.abs(dy)
      ? (dx > 0 ? 'RIGHT' : 'LEFT')
      : (dy > 0 ? 'DOWN' : 'UP');
    pendingPlacement.direction = dir;
    pendingPlacement.op.direction = dir;
    updateDirectionButtons();
  }
});

window.addEventListener('pointerup', (e) => {
  if (!dragStart || !pendingPlacement) return;
  const dist = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
  dragStart = null;
  if (dist > 28) {
    confirmPlacement();
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Direction Selector UI Buttons
dirSelectorEl.querySelectorAll('.dir-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!pendingPlacement) return;
    pendingPlacement.direction = btn.dataset.dir;
    pendingPlacement.op.direction = btn.dataset.dir;
    updateDirectionButtons();
  });
});

document.getElementById('btn-confirm-deploy').addEventListener('click', confirmPlacement);
document.getElementById('btn-cancel-deploy').addEventListener('click', cancelPlacement);

// Inspector Buttons
document.getElementById('btn-close-inspector').addEventListener('click', () => {
  selectedOperator = null;
  hideInspector();
});

rangeTabEl.addEventListener('click', () => {
  showSkillRange = !showSkillRange;
  updateInspector();
});

document.getElementById('btn-activate-skill').addEventListener('click', () => {
  if (isPaused) return;
  if (selectedOperator) {
    const sk = selectedOperator.getEquippedSkillConfig();
    if (sk?.toggle && selectedOperator.skillActive) {
      SkillEffectEngine.deactivateOperatorSkill(selectedOperator);
    } else {
      SkillEffectEngine.activateOperatorSkill(selectedOperator);
    }
    updateInspector();
  }
});

document.getElementById('btn-retreat-op').addEventListener('click', () => {
  if (isPaused) return;
  if (selectedOperator) {
    stageEngine.retreatOperator(selectedOperator, false);
    selectedOperator = null;
    hideInspector();
    renderOperatorBar();
  }
});

// Menu flow
function startOperation(sel) {
  selection = sel;
  inMenu = false;
  hideMenu();
  initStage(sel.mode);
}

function goToMenu() {
  inMenu = true;
  stageEngine = null;
  roster = [];
  deployCandidate = null;
  pendingPlacement = null;
  selectedOperator = null;
  dragStart = null;
  hideDirectionSelector();
  hideInspector();
  enemySummonBarEl.classList.add('hidden');
  enemySummonBarEl.innerHTML = '';
  bossBarEl.classList.add('hidden');
  stageBannerEl.classList.add('hidden');
  cmBannerEl.classList.add('hidden');
  showMenu(selection);
}

document.getElementById('btn-menu').addEventListener('click', goToMenu);

// Top HUD Controls
document.getElementById('btn-mode-normal').addEventListener('click', () => initStage('NORMAL'));
document.getElementById('btn-mode-challenge').addEventListener('click', () => initStage('CHALLENGE'));
document.getElementById('btn-restart').addEventListener('click', () => initStage(currentMode));

document.getElementById('btn-randomize').addEventListener('click', (e) => {
  e.currentTarget.blur(); // so Space still means pause
  getStageEntry(selection.stageId).randomize?.();
  initStage(currentMode);
});

document.getElementById('btn-pause').addEventListener('click', () => {
  setPaused(!isPaused);
});

document.getElementById('btn-speed-1x').addEventListener('click', () => {
  baseSpeed = 1;
  setPaused(false);
});

document.getElementById('btn-speed-2x').addEventListener('click', () => {
  baseSpeed = 2;
  setPaused(false);
});

// Keyboard shortcuts for directional placement & pause
window.addEventListener('keydown', (e) => {
  if (inMenu) return;
  if (e.code === 'Space' && !pendingPlacement) {
    e.preventDefault();
    setPaused(!isPaused);
    return;
  }
  if (!pendingPlacement) return;
  if (e.key === 'ArrowUp' || e.key === 'w') pendingPlacement.direction = 'UP';
  if (e.key === 'ArrowDown' || e.key === 's') pendingPlacement.direction = 'DOWN';
  if (e.key === 'ArrowLeft' || e.key === 'a') pendingPlacement.direction = 'LEFT';
  if (e.key === 'ArrowRight' || e.key === 'd') pendingPlacement.direction = 'RIGHT';
  if (e.key === 'Enter') { confirmPlacement(); return; }
  if (e.key === 'Escape') { cancelPlacement(); return; }
  pendingPlacement.op.direction = pendingPlacement.direction;
  updateDirectionButtons();
});

window.addEventListener('resize', () => { layoutOperatorBar(); resizeCanvas(); });
// The arena's height changes whenever the bottom bar / top HUD wraps differently
// (rotation, window resize, roster change), so watch the elements directly.
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => { layoutOperatorBar(); resizeCanvas(); }).observe(arenaContainer);
  new ResizeObserver(() => layoutOperatorBar()).observe(operatorBarEl);
}
window.addEventListener('orientationchange', () => setTimeout(() => { layoutOperatorBar(); resizeCanvas(); }, 150));

// Main Loop
let lastTime = performance.now();
let hudSyncTimer = 0;

function gameLoop(now) {
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  const timeScale = getEffectiveTimeScale();
  const dt = rawDt * timeScale;

  if (stageEngine) {
    if (dt > 0) {
      stageEngine.update(dt);
      // Tick redeploy cooldowns (summons included)
      for (const op of getBarUnits()) {
        if (!op.isDeployed && op.redeployRemaining > 0) {
          op.redeployRemaining = Math.max(0, op.redeployRemaining - dt);
        }
      }
    }

    // Render Canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    stageEngine.draw(ctx, tileSize, {
      deployCandidate,
      pendingPreviewOp: pendingPlacement ? pendingPlacement.op : null,
      selectedOperator,
      // Preview only while the skill is off (once on, the normal range overlay IS the skill range)
      skillRangeOp: showSkillRange && selectedOperator?.isDeployed && !selectedOperator.skillActive
        ? selectedOperator : null
    });

    // Update HUD
    dpValueEl.textContent = stageEngine.dp;
    dpBarFillEl.style.width = `${stageEngine.dpTimer * 100}%`;
    lifeCounterEl.textContent = stageEngine.life;
    const deployLimit = stageEngine.getDeploymentLimit();
    deployPillEl.classList.toggle('hidden', deployLimit == null);
    if (deployLimit != null) {
      deployCounterEl.textContent = `${stageEngine.getDeployedCount()} / ${deployLimit}`;
      deployPillEl.classList.toggle('full', stageEngine.isDeploymentFull());
    }
    enemyCounterEl.textContent = stageEngine.stage.endless
      ? `${stageEngine.enemiesDefeated} (${stageEngine.enemies.length} ON MAP)`
      : `${stageEngine.enemiesDefeated} / ${stageEngine.getTotalWaves()}`;
    timeScaleEl.textContent = `TIME: ${timeScale.toFixed(1)}x`;

    const boss = stageEngine.getActiveBoss();
    if (boss) {
      bossBarEl.classList.remove('hidden');
      bossNameEl.textContent = `${boss.name} (Phase ${boss.phase || 1})`;
      bossHpTextEl.textContent = `${Math.ceil(boss.hp)} / ${boss.maxHp}`;
      bossHpFillEl.style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
    } else {
      bossBarEl.classList.add('hidden');
    }

    if (stageEngine.status !== 'RUNNING') {
      stageBannerEl.textContent = stageEngine.status === 'VICTORY' ? 'MISSION ACCOMPLISHED' : 'MISSION FAILED';
      stageBannerEl.classList.remove('hidden');
    } else {
      stageBannerEl.classList.add('hidden');
    }

    hudSyncTimer += rawDt;
    if (hudSyncTimer >= 0.15) {
      hudSyncTimer = 0;
      renderOperatorBar();
      updateInspector();
    }
  }

  requestAnimationFrame(gameLoop);
}

initMenu(startOperation);
requestAnimationFrame(gameLoop);