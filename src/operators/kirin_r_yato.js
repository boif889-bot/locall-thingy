import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Kirin R Yato — 6★ Specialist (Executor), Op A4.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), EXE-X / EXE-Y modules at stage 3.
 *
 * All three skills are PASSIVE: they start automatically on deployment
 * (trigger/spType 'PASSIVE' never charge or fire through SkillEffectEngine;
 * this file starts them itself in onDeploy()).
 *
 * Values marked PLACEHOLDER are not on the wiki page; tune them below.
 */

// Executor range: own tile + one tile ahead.
const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

const DIR = {
  RIGHT: { x: 1, y: 0 },
  LEFT: { x: -1, y: 0 },
  UP: { x: 0, y: -1 },
  DOWN: { x: 0, y: 1 }
};

// Archdemon Mode: buff lasts while the skill is active + this many seconds after.
const ARCHDEMON_TAIL = 10;

// S1 Demon Mode: the 6-hit combo is two separate attacks (4 hits, then 2 hits).
const COMBO_SECOND_DELAY = 0.2;      // PLACEHOLDER: gap between the 4-hit and 2-hit part

// S2 Blade Dance: a short skill (about 3-4 s). Deploy, nuke, retreat, repeat.
// "Slashes all enemies in the frontal tile 16 times" = during the WHOLE skill she
// performs 16 fast burst attacks, evenly spaced (3.5 s / 16 = ~0.22 s apart).
const BLADE_DANCE_DURATION = 3.5;    // wiki lists none; ~3-4 s per the design intent
const BLADE_DANCE_BURSTS = 16;       // burst attacks over the whole duration

// S3 Midair Spinning Blade Dance (numbers from the wiki's additional info)
const RUSH_BASE = 2;                 // tiles
const RUSH_MAX = 5;                  // tiles
const RUSH_EXTEND = 0.3;             // tiles added each time a slash hits something
const RUSH_SPEED = 8;                // tiles / second
const RUSH_STEP = 0.267;             // tiles between slashes
const RUSH_RADIUS = 0.51;            // slash radius (tiles)
const RUSH_MAX_TIME = RUSH_MAX / RUSH_SPEED;

const ALL_DISABLES = ['STUN', 'FROZEN', 'COLD', 'BIND', 'SLOW', 'FRAGILE'];

// ───────────────────────── Slash effects ─────────────────────────
// Minimalist vector slashes drawn through SkillEffectEngine map objects (the
// animation lives here, not in the engine). Positions are tile coordinates.
const FX_RED = '#f87171';
const FX_GOLD = '#fbbf24';
const FX_CYAN = '#67e8f9';

const tilePx = (v, ts) => (v + 0.5) * ts;

function strokeGlow(ctx, color, width, alpha) {
  ctx.lineCap = 'round';
  ctx.globalAlpha = alpha * 0.35;
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 2.4;
  ctx.stroke();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, width * 0.6);
  ctx.stroke();
}

// Straight swipe: the head shoots out, then the tail catches up and it fades.
function slashFx(x, y, angle, { len = 0.9, width = 3, color = FX_RED, duration = 0.22, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2.2);
      const tail = Math.max(0, (t - 0.25) / 0.75);
      const cx = tilePx(x, ts);
      const cy = tilePx(y, ts);
      const dx = Math.cos(angle) * len * ts * 0.5;
      const dy = Math.sin(angle) * len * ts * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - dx + 2 * dx * tail, cy - dy + 2 * dy * tail);
      ctx.lineTo(cx - dx + 2 * dx * head, cy - dy + 2 * dy * head);
      strokeGlow(ctx, color, width, 1 - t * t);
    }
  });
}

// Two crossing swipes.
function crossFx(x, y, angle, opts = {}) {
  slashFx(x, y, angle + 0.7, opts);
  slashFx(x, y, angle - 0.7, { ...opts, delay: (opts.delay || 0) + 0.04 });
}

// Crescent sweep around (x, y).
function arcFx(x, y, radius, a0, sweep, { color = FX_RED, width = 3, duration = 0.3, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2);
      const tail = Math.max(0, (t - 0.2) / 0.8);
      const s = a0 + sweep * tail;
      const e = a0 + sweep * head;
      ctx.beginPath();
      ctx.arc(tilePx(x, ts), tilePx(y, ts), radius * ts, Math.min(s, e), Math.max(s, e));
      strokeGlow(ctx, color, width, 1 - t * t);
    }
  });
}

// Kirin Bolts: a jagged lightning strike from above onto the target.
function boltFx(x, y) {
  const pts = [{ x: x + (Math.random() - 0.5) * 0.5, y: y - 1.3 }];
  for (let i = 1; i <= 3; i++) {
    pts.push({ x: x + (Math.random() - 0.5) * 0.45 * (1 - i / 4), y: y - 1.3 + (1.3 * i) / 4 });
  }
  pts.push({ x, y });
  SkillEffectEngine.spawnMapObject({
    duration: 0.2,
    onDraw: (ctx, ts, obj) => {
      const t = obj.elapsed / 0.2;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(tilePx(p.x, ts), tilePx(p.y, ts)) : ctx.moveTo(tilePx(p.x, ts), tilePx(p.y, ts))));
      ctx.lineJoin = 'miter';
      strokeGlow(ctx, FX_CYAN, 2, 1 - t);
    }
  });
}

// Fading streak left behind by the S3 rush.
function trailFx(x1, y1, x2, y2) {
  SkillEffectEngine.spawnMapObject({
    duration: 0.4,
    onDraw: (ctx, ts, obj) => {
      const t = obj.elapsed / 0.4;
      ctx.beginPath();
      ctx.moveTo(tilePx(x1, ts), tilePx(y1, ts));
      ctx.lineTo(tilePx(x2, ts), tilePx(y2, ts));
      strokeGlow(ctx, FX_RED, 4 * (1 - t) + 1, (1 - t) * 0.8);
    }
  });
}

export class KirinRYato extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: DP cost -1 at P2/P6, ATK +22 at P3, redeploy -2s at P4,
    // Archdemon Mode ATK 13% -> 16% at P5. E2 DP cost is 10.
    const cost = 10 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'kirin_r_yato',
      name: 'Kirin Yato',
      class: 'SPECIALIST',
      archetype: 'EXECUTOR', // redeploy 18s, refund 50% (modules raise the refund)
      tags: ['OP_A4'],
      // E2 Lv.1 (no trust bonus)
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1270,
      atk: 440 + (potential >= 3 ? 22 : 0),
      def: 267,
      res: 0,
      attackInterval: 0.93,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 4 ? 16 : 18 },

      modules: {
        // EXE-X "Training Dummy", stage 3.
        // Stage 1: HP +96, ATK +36, DEF +20, 80% DP refund only.
        // Stage 2: HP +112, ATK +43, DEF +25, Archdemon +14% (+3% while active).
        EXE_X: {
          name: 'EXE-X Training Dummy',
          stats: { hp: 123, atk: 48, def: 28 },
          moduleUpgrades: {
            refundDPOnRetreat: 0.8,
            archdemonBonus: 0.15,        // replaces 13% (P5 gives 16%, the higher one wins)
            archdemonActiveBonus: 0.05   // extra while the skill is active
          }
        },
        // EXE-Y "Rhodes Island Standard Dual Blades", stage 3.
        // Stage 1: HP +135, ATK +23, +10% ATK when no ally is adjacent.
        // Stage 2: HP +170, ATK +39, Bolts 23%, max amp 35% after 7 instances, free first redeploy.
        EXE_Y: {
          name: 'EXE-Y Rhodes Island Standard Dual Blades',
          stats: { hp: 200, atk: 50 },
          moduleUpgrades: {
            loneAtkBonus: 0.10,
            boltsPct: 0.25,
            artsAmpMax: 0.50,
            artsAmpStacks: 10,
            firstRedeployFree: true
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // ASPD +80, hits twice, every 3rd attack on the same target is a 6-hit combo.
        S1: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: 20, trigger: 'PASSIVE', mastery: 1,
          aspd: 80, hits: 2, comboEvery: 3, comboHits: [4, 2]
        },
        // Short skill (~3.5 s): Kirin Bolts x2.2, ATK x1.35, 16 fast burst attacks on
        // everything in range (normal attacks are replaced), immune to Stun/Freeze.
        // If it whiffs, retreat and redeploy.
        // (Aggression +1 is not modelled: enemies only attack their blocker.)
        S2: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: BLADE_DANCE_DURATION,
          trigger: 'PASSIVE', mastery: 1,
          atkBonus: 0.35, boltsMult: 2.2, bursts: BLADE_DANCE_BURSTS
        },
        // Rush forward, slashing everything around for 270% ATK per step.
        S3: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: RUSH_MAX_TIME + 0.1,
          trigger: 'PASSIVE', mastery: 1,
          atkMult: 2.7
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;

    // Kirin Bolts (E2: 20% ATK as Arts per hit). EXE-Y stage 3 raises it to 25%.
    this.boltsPct ??= 0.20;
    // Arts Amplification (EXE-Y): scales linearly to artsAmpMax over artsAmpStacks Arts hits.
    this.artsAmpMax ??= 0;
    this.artsAmpStacks ??= 10;
    // Archdemon Mode (E2: ATK +13%, P5: +16%). EXE-X may raise it and add an "active" bonus.
    this.archdemonBonus = Math.max(this.archdemonBonus ?? 0, potential >= 5 ? 0.16 : 0.13);
    this.archdemonActiveBonus ??= 0;
    this.loneAtkBonus ??= 0;
    this.firstRedeployFree ??= false;

    this.deployCount = 0;
    this.deployId = 0;
    this.afterglow = 0;
    this.artsInstances = 0;
    this.comboTarget = null;
    this.comboCount = 0;
    this.dashPos = null;
    this.fxFlip = false;
    this.burstCount = 0;
    this.burstElapsed = 0;
    this.statusImmunities = [];
    this.isInvulnerable = false;
  }

  // ───────────────────────── Redeploy time ─────────────────────────
  // StageEngine reads `redeployTime` when the operator retreats. EXE-Y stage 2+
  // makes the redeploy after the FIRST deployment instant.
  get redeployTime() {
    if (this.firstRedeployFree && (this.deployCount ?? 0) <= 1) return 0;
    return this._redeployTime ?? 18;
  }
  set redeployTime(v) { this._redeployTime = v; }

  // ───────────────────────── Helpers ─────────────────────────

  isAlone() {
    return !CombatEngine.state.operators.some(o =>
      o !== this && !o.isDead && o.isDeployed !== false &&
      Math.abs(Math.round(o.x) - Math.round(this.x)) + Math.abs(Math.round(o.y) - Math.round(this.y)) === 1
    );
  }

  // ATK / ASPD are recomputed from base values every frame (percent bonuses add).
  refreshStats() {
    const cfg = this.getEquippedSkillConfig();
    const s = this.skillActive ? this.equippedSkill : null;
    let bonus = 0;
    if (this.skillActive || this.afterglow > 0) {
      bonus += this.archdemonBonus + (this.skillActive ? this.archdemonActiveBonus : 0);
    }
    if (s === 'S2') bonus += cfg.atkBonus;
    if (this.loneAtkBonus > 0 && this.isAlone()) bonus += this.loneAtkBonus;
    this.atk = this.baseAtk * (1 + bonus);

    const aspd = s === 'S1' ? cfg.aspd : 0;
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  setImmunities(list) {
    this.statusImmunities = list;
    if (this.statuses) list.forEach(st => this.statuses.delete(st));
  }

  currentArtsAmp() {
    if (this.artsAmpMax <= 0) return 0;
    return this.artsAmpMax * Math.min(1, this.artsInstances / this.artsAmpStacks);
  }

  // Kirin Bolts: extra Arts hit; amplified by EXE-Y, x2.2 during S2.
  bolts(enemy, showFx = true) {
    if (this.boltsPct <= 0 || !enemy || enemy.isDead) return;
    const s2 = this.skillActive && this.equippedSkill === 'S2';
    const scale = s2 ? this.skills.S2.boltsMult : 1;
    const amp = this.currentArtsAmp();
    this.artsInstances += 1;
    CombatEngine.dealDamage(this, enemy, this.boltsPct * scale * (1 + amp), 'ARTS');
    if (showFx) boltFx(enemy.x, enemy.y);
  }

  // One physical hit + Kirin Bolts proc + a diagonal slash across the target.
  hit(enemy, mult = 1.0, fxDelay = 0) {
    if (!enemy || enemy.isDead) return;
    CombatEngine.dealDamage(this, enemy, mult, this.damageType);
    this.bolts(enemy, fxDelay === 0);
    this.fxFlip = !this.fxFlip;
    slashFx(enemy.x, enemy.y, this.getDirectionAngle() + (this.fxFlip ? 0.9 : -0.9), {
      len: 0.85, width: 2.5, color: this.fxFlip ? FX_RED : FX_GOLD, duration: 0.2, delay: fxDelay
    });
  }

  multiHit(enemy, count) {
    for (let i = 0; i < count; i++) {
      if (!enemy || enemy.isDead) break;
      this.hit(enemy, 1.0, i * 0.045);
    }
  }

  // Skill-start flourish drawn around her tile
  fxSkillStart() {
    const s = this.equippedSkill;
    if (s === 'S1') {
      arcFx(this.x, this.y, 0.62, -Math.PI * 0.9, Math.PI * 1.4, { color: FX_RED, duration: 0.4 });
    } else if (s === 'S2') {
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        slashFx(this.x + Math.cos(a) * 0.55, this.y + Math.sin(a) * 0.55, a, {
          len: 0.8, width: 3, color: k % 2 ? FX_GOLD : FX_RED, duration: 0.3, delay: k * 0.015
        });
      }
      CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.1, color: FX_RED, duration: 0.35 });
    }
  }

  beginPassiveSkill() {
    const cfg = this.getEquippedSkillConfig();
    if (!cfg) return;
    this.skillActive = true;
    this.skillTimer = cfg.duration;
    this.sp = 0;
    this.refreshStats();
    this.onSkillStart();
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    if (this.afterglow > 0 && !this.skillActive) {
      this.afterglow = Math.max(0, this.afterglow - dt);
    }
    this.refreshStats();

    // Blade Dance: the 16 bursts run on their own even schedule instead of the
    // normal attack timer (which is parked so it can't fire a 17th attack).
    if (this.skillActive && this.equippedSkill === 'S2') {
      this.attackTimer = 9;
      this.burstElapsed += dt;
      const step = this.skills.S2.duration / this.skills.S2.bursts;
      while (this.burstCount < this.skills.S2.bursts && this.burstElapsed >= this.burstCount * step) {
        this.burstCount += 1;
        this.doBurst(this.burstCount);
      }
    }

    super.update(dt, stageEngine);
  }

  resetRuntime() {
    this.skillActive = false;
    this.skillTimer = 0;
    this.afterglow = 0;
    this.comboTarget = null;
    this.comboCount = 0;
    this.dashPos = null;
    this.burstCount = 0;
    this.burstElapsed = 0;
    this.isInvulnerable = false;
    this.statusImmunities = [];
    this.deployId += 1; // invalidates pending timers / rush objects
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
  }

  onDeploy() {
    this.resetRuntime();
    this.deployCount += 1;
    this.artsInstances = 0;
    this.beginPassiveSkill();
  }

  onRetreat() {
    this.resetRuntime();
  }

  onSkillStart() {
    this.fxSkillStart();
    if (this.equippedSkill === 'S2') {
      this.burstCount = 0;
      this.burstElapsed = 0;
      this.setImmunities(['STUN', 'FROZEN']);
    } else if (this.equippedSkill === 'S3') this.startRush();
  }

  onSkillEnd() {
    this.afterglow = ARCHDEMON_TAIL;
    this.comboTarget = null;
    this.comboCount = 0;
    if (this.equippedSkill === 'S2') {
      this.setImmunities([]);
      this.attackTimer = 0; // un-park the normal attack timer
    }
  }

  onAttack(primaryTarget) {
    const s = this.skillActive ? this.equippedSkill : null;

    if (s === 'S1') {
      const cfg = this.skills.S1;
      if (primaryTarget !== this.comboTarget) {
        this.comboTarget = primaryTarget;
        this.comboCount = 0;
      }
      this.comboCount += 1;
      if (this.comboCount >= cfg.comboEvery) {
        this.comboCount = 0;
        this.multiHit(primaryTarget, cfg.comboHits[0]);
        crossFx(primaryTarget.x, primaryTarget.y, this.getDirectionAngle(), { len: 1.2, width: 3.5, color: FX_GOLD, duration: 0.28 });
        const id = this.deployId;
        SkillEffectEngine.setTimer(COMBO_SECOND_DELAY, () => {
          if (id !== this.deployId || !this.isDeployed || this.isDead) return;
          this.multiHit(primaryTarget, cfg.comboHits[1]);
          if (primaryTarget.isDead) return;
          crossFx(primaryTarget.x, primaryTarget.y, this.getDirectionAngle() + Math.PI / 2, { len: 1.5, width: 4, color: FX_RED, duration: 0.32 });
          CombatEngine.spawnVisualEffect('RING', { x: primaryTarget.x, y: primaryTarget.y, radius: 0.7, color: FX_RED, duration: 0.3 });
        });
      } else {
        this.multiHit(primaryTarget, cfg.hits);
      }
      return;
    }

    this.hit(primaryTarget, 1.0);
  }

  // One Blade Dance burst attack: a full-ATK hit + Kirin Bolts (x2.2) on every
  // enemy in range. With no target in range the burst is simply wasted.
  doBurst(index) {
    const targets = CombatEngine.getEnemiesInRange(this);
    targets.forEach(enemy => {
      CombatEngine.dealDamage(this, enemy, 1.0, this.damageType);
      this.bolts(enemy, index % 3 === 1);
      this.fxBurst(enemy, index);
    });
    if (targets.length > 0) SkillEffectEngine.onOperatorAttack(this);
  }

  // Quick, fancy-but-minimal visual per burst: a crossing pair of slashes at a
  // rotating angle, and a ring pulse on every 4th burst.
  fxBurst(enemy, index) {
    const a = this.getDirectionAngle() + index * 0.8;
    crossFx(enemy.x + (Math.random() - 0.5) * 0.3, enemy.y + (Math.random() - 0.5) * 0.3, a, {
      len: 1.1, width: 3, color: index % 2 ? FX_RED : FX_GOLD, duration: 0.18
    });
    if (index % 4 === 0) {
      CombatEngine.spawnVisualEffect('RING', { x: enemy.x, y: enemy.y, radius: 0.8, color: FX_GOLD, duration: 0.3 });
    }
  }

  // ───────────────────────── S3: rush ─────────────────────────

  startRush() {
    const cfg = this.skills.S3;
    const dir = DIR[this.direction] || DIR.RIGHT;
    const stage = CombatEngine.state.stage;
    const origin = { x: this.x, y: this.y };

    // Can't leave the board
    let edgeDist = RUSH_MAX;
    if (stage) {
      if (dir.x > 0) edgeDist = stage.cols - 1 - origin.x;
      else if (dir.x < 0) edgeDist = origin.x;
      else if (dir.y > 0) edgeDist = stage.rows - 1 - origin.y;
      else edgeDist = origin.y;
    }
    const cap = Math.max(0, Math.min(RUSH_MAX, edgeDist));

    let maxDist = Math.min(RUSH_BASE, cap);
    let traveled = 0;
    let nextSlash = 0;
    let finished = false;
    let slashIndex = 0;
    const id = this.deployId;
    const angle = Math.atan2(dir.y, dir.x);

    // Invulnerable and immune to negative statuses while rushing
    this.isInvulnerable = true;
    this.setImmunities(ALL_DISABLES);
    this.dashPos = { x: origin.x, y: origin.y };

    const finish = (self) => {
      finished = true;
      self.duration = 0;
      // Leave a fading trail and a big finishing crescent at the end point
      const ex = origin.x + dir.x * traveled;
      const ey = origin.y + dir.y * traveled;
      trailFx(origin.x, origin.y, ex, ey);
      arcFx(ex, ey, 0.8, angle - Math.PI * 0.8, Math.PI * 1.6, { color: FX_RED, width: 4, duration: 0.4 });
      CombatEngine.spawnVisualEffect('RING', { x: ex, y: ey, radius: 1.0, color: FX_RED, duration: 0.35 });
      if (id === this.deployId) {
        this.isInvulnerable = false;
        this.setImmunities([]);
        this.dashPos = null;
      }
    };

    SkillEffectEngine.spawnMapObject({
      x: origin.x,
      y: origin.y,
      duration: RUSH_MAX_TIME + 1,
      onDraw: (ctx, tileSize) => {
        if (finished || traveled <= 0) return;
        const x1 = tilePx(origin.x, tileSize);
        const y1 = tilePx(origin.y, tileSize);
        const x2 = tilePx(origin.x + dir.x * traveled, tileSize);
        const y2 = tilePx(origin.y + dir.y * traveled, tileSize);
        // Gradient motion streak
        const g = ctx.createLinearGradient(x1, y1, x2, y2);
        g.addColorStop(0, 'rgba(248, 113, 113, 0)');
        g.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
        ctx.lineCap = 'round';
        ctx.strokeStyle = g;
        ctx.lineWidth = tileSize * 0.16;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        // Fading diamond afterimages
        const r = tileSize * 0.22;
        for (let d = traveled - 0.5, k = 1; d > 0 && k <= 4; d -= 0.5, k++) {
          const gx = tilePx(origin.x + dir.x * d, tileSize);
          const gy = tilePx(origin.y + dir.y * d, tileSize);
          ctx.globalAlpha = 0.5 - k * 0.1;
          ctx.strokeStyle = FX_RED;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(gx + r, gy); ctx.lineTo(gx, gy - r); ctx.lineTo(gx - r, gy); ctx.lineTo(gx, gy + r);
          ctx.closePath();
          ctx.stroke();
        }
      },
      onTick: (dt, self) => {
        if (finished) return;
        if (id !== this.deployId || !this.isDeployed || this.isDead) { finish(self); return; }

        traveled = Math.min(traveled + RUSH_SPEED * dt, maxDist);
        this.dashPos = { x: origin.x + dir.x * traveled, y: origin.y + dir.y * traveled };

        // One slash every RUSH_STEP tiles; a slash that hits anything lengthens the rush.
        while (nextSlash <= traveled + 1e-6) {
          const px = origin.x + dir.x * nextSlash;
          const py = origin.y + dir.y * nextSlash;
          const victims = CombatEngine.getEnemiesInRadius(px, py, RUSH_RADIUS, true);
          // Spinning blade: a rotating crescent at every step, a cross where it connects
          slashIndex += 1;
          arcFx(px, py, 0.5, slashIndex * 1.3, Math.PI * 0.9, {
            color: slashIndex % 2 ? FX_RED : FX_GOLD, width: 2.5, duration: 0.2
          });
          if (victims.length > 0) {
            crossFx(px, py, angle + Math.PI / 2, { len: 1.0, width: 3, color: FX_GOLD, duration: 0.22 });
            victims.forEach(e => CombatEngine.dealDamage(this, e, cfg.atkMult, this.damageType));
            maxDist = Math.min(cap, maxDist + RUSH_EXTEND);
          }
          nextSlash += RUSH_STEP;
        }

        if (traveled >= maxDist - 1e-6 && nextSlash > maxDist) finish(self);
      }
    });
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    const sx = this.x;
    const sy = this.y;
    if (this.dashPos) { this.x = this.dashPos.x; this.y = this.dashPos.y; }
    super.draw(ctx, tileSize, isSelected);
    this.x = sx;
    this.y = sy;

    // Passive skills have no SP bar, so show the remaining duration / Archdemon tail
    const cfg = this.getEquippedSkillConfig();
    if (!cfg) return;
    let ratio = 0;
    let color = '#f59e0b';
    if (this.skillActive) ratio = Math.max(0, this.skillTimer / (cfg.duration || 1));
    else if (this.afterglow > 0) { ratio = this.afterglow / ARCHDEMON_TAIL; color = '#f87171'; }
    if (ratio <= 0) return;

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const barW = tileSize * 0.72;
    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - barW / 2, cy - tileSize * 0.34 - 6, barW, 3);
    ctx.fillStyle = color;
    ctx.fillRect(cx - barW / 2, cy - tileSize * 0.34 - 6, barW * ratio, 3);
    ctx.restore();
  }
}
