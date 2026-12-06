import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Chongyue — 6★ Guard (Fighter), Sui. Limited (Festival).
 * E2 Lv.1 stats, M1 skills (= skill rank 8), FGT-X / FGT-Y modules at stage 3.
 *
 * Fighter trait: blocks 1 enemy. Uses the BRAWLER preset (no Fighter preset exists in
 * ArchetypeEngine; BRAWLER only sets attackTargetCount: 1, which is all Fighter needs).
 *
 * Talents
 *  - An End to War: normal attacks have a 23% chance to mark the target for 2.5 s; marked
 *    targets take +65% damage from Chongyue. P5: +2% chance, +5% damage.
 *    FGT-Y stage 3 raises the bonus to +75% (chance stays 23%).
 *  - All Are Guests: +3 SP if a skill defeats at least one enemy.
 *    FGT-X stage 3: +4 SP, or +1 SP if the skill defeated nothing. FGT-X also gives 15% physical dodge.
 *    FGT-Y stage 3: +10 ASPD while above 50% HP.
 *
 * Skills (all stored-charge or instant, none are timed)
 *  - S1 Abundant  (Offensive Recovery, 3 charges): 320% ATK. At full charges it spends all of
 *    them and hits once per charge removed.
 *  - S2 Whisk     (Auto Recovery, 2 charges): 3x3 range, up to 4 enemies incl. aerial. Stage 1:
 *    380% ATK; marked targets levitate. Stage 2: levitate removed, mark refreshed (100%), 530% ATK.
 *  - S3 Anatta    (Offensive Recovery): 320% ATK splash (r 0.8). After 5 uses: wider range,
 *    normal attacks hit twice, the skill auto-fires and hits twice.
 *
 * VFX are all local to this file (martial-arts style: fist thrusts, qi shockwaves, gale spirals,
 * ground-crack slams, a red seal on marked enemies). No swordFx.js dependency.
 *
 * Values marked PLACEHOLDER or "verify" are not on the wiki page.
 */

const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

// S2 Whisk range: 3x3 centred on Chongyue.
const WHISK_RANGE = [];
for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) WHISK_RANGE.push({ x, y });

// S3 Anatta enlarged range (verify against the wiki grid): plus shape, 2 tiles per arm.
const ANATTA_RANGE = [
  { x: 0, y: 0 },
  { x: 1, y: 0 }, { x: 2, y: 0 }, { x: -1, y: 0 }, { x: -2, y: 0 },
  { x: 0, y: 1 }, { x: 0, y: 2 }, { x: 0, y: -1 }, { x: 0, y: -2 }
];

const MARK_DURATION = 2.5;     // An End to War, seconds
const WHISK_DELAY = 1.0;       // PLACEHOLDER: time between Whisk stage 1 and stage 2
const WHISK_LEVITATE = 2.0;    // wiki: stage 1 levitates targets for 2 s
const CHARGE_CAP = { S1: 3, S2: 2 };

// ───────────────────────── VFX (local) ─────────────────────────

const FX = {
  gold: '#fbbf24',
  pale: '#fef3c7',
  red: '#ef4444',
  ember: '#fb923c',
  wind: '#bae6fd'
};
const TAU = Math.PI * 2;
const clamp01 = v => Math.max(0, Math.min(1, v));
const easeOut = t => 1 - (1 - t) * (1 - t);
const px = (v, ts) => (v + 0.5) * ts; // tile coordinate -> canvas pixel (tile centre)

// One-shot map object. `paint(ctx, tileSize, t)` receives t = 0..1 after `delay` seconds.
function spawnFx(duration, delay, paint) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw(ctx, ts, obj) {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      ctx.save();
      paint(ctx, ts, t);
      ctx.restore();
    }
  });
}

// Expanding qi ring with rotating spokes.
function shockwaveFx(x, y, { radius = 0.7, color = FX.gold, delay = 0, duration = 0.38, spokes = 8, width = 4 } = {}) {
  spawnFx(duration, delay, (ctx, ts, t) => {
    const cx = px(x, ts);
    const cy = px(y, ts);
    const r = radius * ts * easeOut(t);
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineWidth = 1 + width * (1 - t);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = 2;
    for (let i = 0; i < spokes; i++) {
      const a = (i * TAU) / spokes + t * 0.6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55);
      ctx.lineTo(cx + Math.cos(a) * r * 1.05, cy + Math.sin(a) * r * 1.05);
      ctx.stroke();
    }
  });
}

// Expanding square shockwave (used by Whisk S2).
function squareShockwaveFx(x, y, { radius = 1.0, color = FX.gold, delay = 0, duration = 0.45, width = 4 } = {}) {
  spawnFx(duration, delay, (ctx, ts, t) => {
    const cx = px(x, ts);
    const cy = px(y, ts);
    const r = radius * ts * easeOut(t);
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1 + width * (1 - t);
    ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);

    // Inner accent square.
    ctx.globalAlpha = 0.5 * (1 - t);
    ctx.lineWidth = 2;
    const r2 = r * 0.7;
    ctx.strokeRect(cx - r2, cy - r2, r2 * 2, r2 * 2);

    // Corner ticks to sell the impact.
    ctx.globalAlpha = 0.9 * (1 - t);
    ctx.lineWidth = 2;
    const tick = Math.min(r * 0.25, 12);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
      const cxp = cx + sx * r;
      const cyp = cy + sy * r;
      ctx.beginPath();
      ctx.moveTo(cxp, cyp - sy * tick);
      ctx.lineTo(cxp, cyp);
      ctx.lineTo(cxp - sx * tick, cyp);
      ctx.stroke();
    });
  });
}

// A fist thrust ending in an impact star. `angle` = direction the fist travels.
function fistFx(x, y, angle, { delay = 0, color = FX.gold, size = 1 } = {}) {
  spawnFx(0.3, delay, (ctx, ts, t) => {
    const cx = px(x, ts);
    const cy = px(y, ts);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const reach = clamp01(t / 0.35);
    const dist = (1 - easeOut(reach)) * 0.95 * ts * size;
    const hx = cx - dx * dist;
    const hy = cy - dy * dist;

    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.85 * (1 - t);
    ctx.strokeStyle = color;
    ctx.lineWidth = 5 * size * (1 - t * 0.6);
    ctx.beginPath();
    ctx.moveTo(hx - dx * 0.7 * ts * size, hy - dy * 0.7 * ts * size);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.globalAlpha = 1 - t * 0.6;
    ctx.fillStyle = FX.pale;
    ctx.beginPath();
    ctx.arc(hx, hy, 0.11 * ts * size * (1 - t * 0.5), 0, TAU);
    ctx.fill();

    if (t > 0.3) {
      const k = (t - 0.3) / 0.7;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6 + angle;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 0.12 * ts * size, cy + Math.sin(a) * 0.12 * ts * size);
        ctx.lineTo(cx + Math.cos(a) * (0.12 + 0.4 * k) * ts * size, cy + Math.sin(a) * (0.12 + 0.4 * k) * ts * size);
        ctx.stroke();
      }
    }
  });
}

// Whisk stage 2: a beam drops from above, then cracks fan out along the ground.
function slamFx(x, y, { delay = 0 } = {}) {
  const cracks = [];
  for (let i = 0; i < 7; i++) {
    const a = (i * TAU) / 7 + Math.random() * 0.4;
    cracks.push({ a, bend: (Math.random() - 0.5) * 0.7, len: 0.7 + Math.random() * 0.35 });
  }
  spawnFx(0.55, delay, (ctx, ts, t) => {
    const cx = px(x, ts);
    const cy = px(y, ts);
    const drop = clamp01(t / 0.3);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (t < 0.5) {
      const headY = cy - (1 - easeOut(drop)) * 2.4 * ts;
      ctx.globalAlpha = 1 - t * 1.4;
      ctx.strokeStyle = FX.gold;
      ctx.lineWidth = 7 * (1 - t);
      ctx.beginPath();
      ctx.moveTo(cx, headY - 1.2 * ts);
      ctx.lineTo(cx, headY);
      ctx.stroke();
    }

    if (t > 0.28) {
      const k = (t - 0.28) / 0.72;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = FX.ember;
      ctx.lineWidth = 3 * (1 - k) + 1;
      cracks.forEach(c => {
        const len = c.len * ts * easeOut(k);
        const mx = cx + Math.cos(c.a) * len * 0.5;
        const my = cy + Math.sin(c.a) * len * 0.5;
        const ox = Math.cos(c.a + Math.PI / 2) * c.bend * ts * 0.25;
        const oy = Math.sin(c.a + Math.PI / 2) * c.bend * ts * 0.25;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(mx + ox, my + oy);
        ctx.lineTo(cx + Math.cos(c.a) * len, cy + Math.sin(c.a) * len);
        ctx.stroke();
      });
      ctx.strokeStyle = FX.gold;
      ctx.lineWidth = 3 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 0.9 * ts * easeOut(k), 0, TAU);
      ctx.stroke();
    }
  });
}

// Gale spirals that follow a levitated enemy.
function gustFx(enemy, duration) {
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw(ctx, ts, obj) {
      if (enemy.isDead) return;
      const t = clamp01(obj.elapsed / duration);
      const cx = px(enemy.x, ts);
      const cy = px(enemy.y, ts) - ts * 0.18; // levitated bodies are drawn lifted
      ctx.save();
      ctx.globalAlpha = 0.9 * (1 - t * 0.4);
      ctx.strokeStyle = FX.wind;
      ctx.lineCap = 'round';
      ctx.lineWidth = 2;
      for (let arm = 0; arm < 3; arm++) {
        const base = obj.elapsed * 9 + (arm * TAU) / 3;
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.42, base, base + 1.1);
        ctx.stroke();
      }
      ctx.lineWidth = 1.5;
      for (let arm = 0; arm < 2; arm++) {
        const base = -obj.elapsed * 12 + arm * Math.PI;
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.28, base, base + 0.9);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

// Red seal over an enemy marked by An End to War. `isCurrent` lets a refresh replace an older seal.
function sealFx(enemy, duration, isCurrent) {
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw(ctx, ts, obj) {
      if (enemy.isDead || !isCurrent()) return;
      const t = clamp01(obj.elapsed / duration);
      const cx = px(enemy.x, ts);
      const cy = px(enemy.y, ts);
      const r = ts * 0.5 * (1 + 0.08 * Math.sin(obj.elapsed * 10));
      ctx.save();
      ctx.globalAlpha = t > 0.85 ? (1 - t) / 0.15 : 0.9;
      ctx.strokeStyle = FX.red;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r * 0.78, cy + Math.sin(a) * r * 0.78);
        ctx.lineTo(cx + Math.cos(a) * r * 1.2, cy + Math.sin(a) * r * 1.2);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

// ───────────────────────── Operator ─────────────────────────

export class Chongyue extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP -1, P3 redeploy -4 s, P4 ATK +24, P5 An End to War improved, P6 DP -1.
    const cost = 11 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'chongyue',
      name: 'Chongyue',
      class: 'GUARD',
      archetype: 'BRAWLER', // Fighter
      tags: ['SUI'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 2160,
      atk: 477 + (potential >= 4 ? 24 : 0),
      def: 304,
      res: 0,
      attackInterval: 0.78,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 66 : 70 },

      modules: {
        // FGT-X "When to Wake Up", stage 3: HP +260, ATK +45, DEF +30, 15% physical dodge,
        // All Are Guests: +4 SP on a skill kill, +1 SP if the skill killed nothing.
        FGT_X: {
          name: 'FGT-X When to Wake Up',
          stats: { hp: 260, atk: 45, def: 30 },
          moduleUpgrades: { physDodge: 0.15, guestSp: 4, guestFailSp: 1 }
        },
        // FGT-Y "Shuo", stage 3: ATK +75, DEF +35, +10 ASPD above 50% HP,
        // An End to War deals +75% damage (chance stays 23%).
        FGT_Y: {
          name: 'FGT-Y Shuo',
          stats: { atk: 75, def: 35 },
          moduleUpgrades: { aspdAbove50: 10, etwBonus: 0.75 }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // 320% ATK; at max charges it spends all of them and hits once per charge.
        S1: {
          name: 'Abundant',
          spType: 'ON_ATTACK', spCost: 4, initSp: 0, duration: 0, trigger: 'MANUAL', mastery: 1,
          atkMult: 3.2
        },
        // Stage 1: 380% to up to 4 enemies (levitate marked ones). Stage 2: 530% after de-levitate.
        S2: {
          name: 'Whisk',
          spType: 'PER_SECOND', spCost: 11, initSp: 7, duration: 0, trigger: 'MANUAL', mastery: 1,
          stage1Mult: 3.8, stage2Mult: 5.3, maxTargets: 4
        },
        // 320% splash (r 0.8). After 5 uses: wider range, double hits, auto-activates, hits twice.
        S3: {
          name: 'Anatta',
          spType: 'ON_ATTACK', spCost: 10, initSp: 0, duration: 0, trigger: 'MANUAL', mastery: 1,
          atkMult: 3.2, radius: 0.8, empowerAfter: 5
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;
    this.baseHits = this.hitsPerAttack || 1;

    // Module / talent values (module upgrades are already merged onto `this`).
    this.physDodge ??= 0;
    this.aspdAbove50 ??= 0;
    this.guestSp ??= 3;
    this.guestFailSp ??= 0;
    this.etwChance = 0.23 + (potential >= 5 ? 0.02 : 0);
    this.etwBonus ??= 0.65;
    if (potential >= 5) this.etwBonus += 0.05;

    this.clock = 0;
    this.deploySerial = 0;
    this.sealTokens = new Map();
    this.resetRuntime();
  }

  // ───────────────────────── Talents ─────────────────────────

  // An End to War: damage taken from Chongyue is raised while an enemy is marked.
  applyMark(enemy) {
    this.marks.set(enemy, this.clock + MARK_DURATION);
    const token = (this.sealTokens.get(enemy) || 0) + 1;
    this.sealTokens.set(enemy, token);
    sealFx(enemy, MARK_DURATION, () => this.sealTokens.get(enemy) === token);
  }

  isMarked(enemy) {
    const until = this.marks.get(enemy);
    if (until === undefined) return false;
    if (enemy.isDead || this.clock >= until) {
      this.marks.delete(enemy);
      return false;
    }
    return true;
  }

  rollMark(enemy) {
    if (Math.random() < this.etwChance) this.applyMark(enemy);
  }

  // All Are Guests: SP after a skill. `cast.killed` is set by strike() when a skill hit kills.
  settleGuests(cast) {
    if (!cast) return;
    if (cast.killed) this.addSp(this.guestSp);
    else if (this.guestFailSp > 0) this.addSp(this.guestFailSp);
  }

  // Add SP, pushing anything past the cap into the stored-charge bank.
  addSp(amount) {
    const cfg = this.getEquippedSkillConfig();
    if (!cfg || !(cfg.spCost > 0) || amount <= 0) return;
    this.sp += amount;
    if (this.sp > cfg.spCost) {
      const over = this.sp - cfg.spCost;
      this.sp = cfg.spCost;
      this.onSpOverflow(over);
    }
  }

  // Physical dodge (FGT-X).
  takeDamage(amount, attacker, damageType) {
    if (this.physDodge > 0 && damageType === 'PHYSICAL' && Math.random() < this.physDodge) {
      shockwaveFx(this.x, this.y, { radius: 0.5, color: FX.pale, duration: 0.25, spokes: 0, width: 2 });
      return;
    }
    super.takeDamage(amount, attacker, damageType);
  }

  // ───────────────────────── Damage / helpers ─────────────────────────

  strike(target, mult, { skill = false, cast = null } = {}) {
    if (!target || target.isDead || target.isInvulnerable) return 0;
    if (!CombatEngine.isEnemyRevealed(target)) return 0;
    if (this.isMarked(target)) mult *= 1 + this.etwBonus;
    const dmg = CombatEngine.computeDamage(this.atk * mult, target, this.damageType);
    target.takeDamage(dmg, this, this.damageType);
    if (skill && cast && target.isDead) cast.killed = true;
    return dmg;
  }

  levitate(enemy, seconds) {
    SkillEffectEngine.applyStatus(enemy, 'LEVITATE', seconds);
  }

  // Removes LEVITATE (verify: assumes statuses is a Map keyed by status name).
  clearLevitate(enemy) {
    const st = enemy.statuses;
    if (st && typeof st.delete === 'function') st.delete('LEVITATE');
  }

  withSkillRange(range, aerial, fn) {
    const savedRange = this.range;
    const savedAerial = this.hitsAerial;
    this.range = range;
    this.hitsAerial = aerial;
    try {
      return fn();
    } finally {
      this.range = savedRange;
      this.hitsAerial = savedAerial;
    }
  }

  // ───────────────────────── Stored charges (S1 / S2) ─────────────────────────
  // Same bank as Irene's Shattertide: the engine caps SP at spCost, so overflow is banked here.
  // `charges` = ready casts. While charges >= 1, `sp` is held at spCost so the UI shows ready.

  chargeCap() {
    return CHARGE_CAP[this.equippedSkill] || 0;
  }

  onSpOverflow(amount) {
    const cap = this.chargeCap();
    if (!cap) return;
    const cost = this.skills[this.equippedSkill].spCost;
    if (this.charges === 0) this.charges = 1;
    if (this.charges >= cap) return;
    this.chargeAcc += amount;
    while (this.chargeAcc >= cost && this.charges < cap) {
      this.chargeAcc -= cost;
      this.charges += 1;
    }
    if (this.charges >= cap) this.chargeAcc = 0;
  }

  syncCharges() {
    if (!this.chargeCap() || this.skillActive) return;
    if (this.charges === 0 && this.sp >= this.skills[this.equippedSkill].spCost) {
      this.charges = 1;
      this.chargeAcc = 0;
    }
  }

  // Called from onSkillEnd, after the engine has zeroed SP.
  restoreChargeBank() {
    const cost = this.skills[this.equippedSkill].spCost;
    if (this.charges >= 1) {
      this.sp = cost;
    } else {
      this.sp = Math.min(cost, this.chargeAcc);
      this.chargeAcc = 0;
    }
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  refreshStats() {
    let aspd = 0;
    if (this.aspdAbove50 && this.hp / this.maxHp > 0.5) aspd += this.aspdAbove50;
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  update(dt, stageEngine) {
    this.clock += dt;
    this.refreshStats();
    super.update(dt, stageEngine);
    this.syncCharges();

    // Anatta, once empowered: fires on its own whenever SP is full (the config trigger is
    // switched to AUTO as well; this is the fallback and cannot double-fire since SP is zeroed).
    if (this.empowered && this.equippedSkill === 'S3' && !this.skillActive &&
        !this.isDead && this.sp >= this.skills.S3.spCost) {
      SkillEffectEngine.activateOperatorSkill(this);
    }
  }

  resetRuntime() {
    this.deploySerial += 1; // invalidates pending Whisk stage-2 timers
    this.marks = new Map();
    this.sealTokens.clear();
    this.charges = 0;
    this.chargeAcc = 0;
    this.anattaUses = 0;
    this.empowered = false;
    this.cast = null;
    this.range = BASE_RANGE;
    this.hitsPerAttack = this.baseHits;
    this.attackTimer = 0;
    if (this.skills.S3) this.skills.S3.trigger = 'MANUAL';
  }

  onDeploy() {
    this.resetRuntime();
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
  }

  onRetreat() {
    this.resetRuntime();
    this.skillActive = false;
    this.skillTimer = 0;
  }

  onSkillStart() {
    this.cast = { killed: false, fired: false };
    const s = this.equippedSkill;
    if (s === 'S1') this.castAbundant(this.cast);
    else if (s === 'S2') this.castWhisk(this.cast);
    else if (s === 'S3') this.castAnatta(this.cast);
  }

  onSkillEnd() {
    const s = this.equippedSkill;
    const cast = this.cast;
    if (s === 'S1') {
      this.restoreChargeBank();
      if (cast?.fired) this.settleGuests(cast);
    } else if (s === 'S2') {
      // Whisk settles All Are Guests after stage 2 (see castWhisk).
      this.restoreChargeBank();
    } else if (s === 'S3') {
      if (cast?.fired) this.settleGuests(cast);
    }
  }

  // ───────────────────────── Normal attacks ─────────────────────────

  onAttack(primaryTarget) {
    const hits = Math.max(1, this.hitsPerAttack || 1);
    for (let h = 0; h < hits; h++) {
      let target = primaryTarget;
      if (h > 0 && target.isDead) target = CombatEngine.getPrimaryTarget(this);
      if (!target) break;
      this.rollMark(target);
      this.strike(target, 1.0);
      const a = Math.atan2(target.y - this.y, target.x - this.x);
      fistFx(target.x, target.y, a + (h % 2 ? 0.35 : -0.35), { delay: h * 0.07, size: 0.8 });

      // Awakened Anatta: every hit gives SP. The engine already adds +1 per attack
      // (after this hook), so each extra hit adds the missing +1 here.
      if (h > 0 && this.empowered && this.equippedSkill === 'S3') this.addSp(1);
    }
  }

  // ───────────────────────── S1: Abundant ─────────────────────────

  castAbundant(cast) {
    const cfg = this.skills.S1;
    const target = CombatEngine.getPrimaryTarget(this);
    if (!target) return; // nothing to hit: charge is kept, SP restored in onSkillEnd
    cast.fired = true;

    const cap = CHARGE_CAP.S1;
    const n = this.charges >= cap ? this.charges : 1;
    this.charges = Math.max(0, this.charges - n);

    let current = target;
    for (let i = 0; i < n; i++) {
      if (current.isDead) current = CombatEngine.getPrimaryTarget(this);
      if (!current) break;
      this.strike(current, cfg.atkMult, { skill: true, cast });
      const a = Math.atan2(current.y - this.y, current.x - this.x);
      fistFx(current.x, current.y, a + (i % 2 ? 0.3 : -0.3), { delay: i * 0.12, size: 1.2, color: i === n - 1 && n > 1 ? FX.ember : FX.gold });
      if (i === n - 1 && n > 1) shockwaveFx(current.x, current.y, { radius: 1.0, color: FX.ember, delay: i * 0.12 + 0.08 });
    }
  }

  // ───────────────────────── S2: Whisk ─────────────────────────

  castWhisk(cast) {
    const cfg = this.skills.S2;
    cast.fired = true;
    this.charges = Math.max(0, this.charges - 1);

    // Stage 1 can hit aerial enemies (engine ordering approximates "highest aggression").
    const targets = this.withSkillRange(WHISK_RANGE, true, () =>
      CombatEngine.getEnemiesInRange(this, cfg.maxTargets));

    squareShockwaveFx(this.x, this.y, { radius: 1.5, color: FX.wind, duration: 0.45, width: 5 });

    const lifted = [];
    targets.forEach((enemy, i) => {
      const wasMarked = this.isMarked(enemy);
      this.strike(enemy, cfg.stage1Mult, { skill: true, cast });
      const a = Math.atan2(enemy.y - this.y, enemy.x - this.x);
      fistFx(enemy.x, enemy.y, a, { delay: i * 0.05, size: 1.1 });
      if (!enemy.isDead && wasMarked) {
        this.levitate(enemy, WHISK_LEVITATE);
        lifted.push(enemy);
        gustFx(enemy, WHISK_DELAY);
      }
    });

    // Stage 2: remove levitate, refresh the mark (100%), hit again, then All Are Guests.
    const serial = this.deploySerial;
    SkillEffectEngine.setTimer(WHISK_DELAY, () => {
      if (serial !== this.deploySerial || this.isDead) return;
      lifted
        .filter(e => !e.isDead && SkillEffectEngine.hasStatus(e, 'LEVITATE'))
        .forEach((enemy, i) => {
          this.clearLevitate(enemy);
          this.applyMark(enemy);
          this.strike(enemy, cfg.stage2Mult, { skill: true, cast });
          slamFx(enemy.x, enemy.y, { delay: i * 0.05 });
        });
      this.settleGuests(cast);
    });
  }

  // ───────────────────────── S3: Anatta ─────────────────────────

  castAnatta(cast) {
    const cfg = this.skills.S3;
    cast.fired = true;

    // With no enemy in range the burst lands on Chongyue's own tile.
    const target = CombatEngine.getPrimaryTarget(this);
    const cx = target ? target.x : this.x;
    const cy = target ? target.y : this.y;
    const times = this.anattaUses >= cfg.empowerAfter ? 2 : 1;

    for (let i = 0; i < times; i++) {
      CombatEngine.getEnemiesInRadius(cx, cy, cfg.radius, false).forEach(enemy => {
        this.strike(enemy, cfg.atkMult, { skill: true, cast });
      });
      shockwaveFx(cx, cy, { radius: cfg.radius + 0.35, color: i ? FX.red : FX.ember, delay: i * 0.16, spokes: 12, width: 5 });
    }
    fistFx(cx, cy, Math.atan2(cy - this.y, cx - this.x) || this.getDirectionAngle(), { size: 1.4 });

    this.anattaUses += 1;
    if (!this.empowered && this.anattaUses >= cfg.empowerAfter) this.enterEmpowered();
  }

  enterEmpowered() {
    this.empowered = true;
    this.range = ANATTA_RANGE;
    this.hitsPerAttack = 2;
    this.skills.S3.trigger = 'AUTO';
    shockwaveFx(this.x, this.y, { radius: 1.8, color: FX.gold, duration: 0.6, spokes: 16, width: 6 });
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    ctx.save();

    const cap = this.chargeCap();
    if (cap) {
      // Charge pips (Abundant 3, Whisk 2)
      const gap = 12;
      for (let i = 0; i < cap; i++) {
        ctx.fillStyle = i < this.charges ? FX.gold : '#0f172a';
        ctx.strokeStyle = FX.gold;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx - ((cap - 1) * gap) / 2 + i * gap, cy + tileSize * 0.4, 3, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
    } else if (this.equippedSkill === 'S3') {
      if (this.empowered) {
        // Soft aura tracing the expanded Anatta range (plus shape, 2 tiles per arm).
        const pulse = 0.5 + 0.5 * Math.sin(this.clock * 3);
        const ts = tileSize;
        const pts = [
          [-0.5, -2.5], [0.5, -2.5], [0.5, -0.5],
          [2.5, -0.5], [2.5, 0.5], [0.5, 0.5],
          [0.5, 2.5], [-0.5, 2.5], [-0.5, 0.5],
          [-2.5, 0.5], [-2.5, -0.5], [-0.5, -0.5]
        ];

        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        ctx.beginPath();
        pts.forEach(([ux, uy], i) => {
          const tx = cx + ux * ts;
          const ty = cy + uy * ts;
          if (i === 0) ctx.moveTo(tx, ty);
          else ctx.lineTo(tx, ty);
        });
        ctx.closePath();

        // Soft fill so the tiles read as "covered".
        ctx.fillStyle = `rgba(251, 191, 36, ${0.05 + 0.03 * pulse})`;
        ctx.fill();

        // Glowing outline.
        ctx.shadowColor = FX.gold;
        ctx.shadowBlur = 6 + pulse * 6;
        ctx.strokeStyle = `rgba(251, 191, 36, ${0.3 + 0.25 * pulse})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        // Use counter toward the awakening (5 uses)
        const need = this.skills.S3.empowerAfter;
        for (let i = 0; i < need; i++) {
          ctx.fillStyle = i < this.anattaUses ? FX.ember : '#0f172a';
          ctx.strokeStyle = FX.ember;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx - ((need - 1) * 8) / 2 + i * 8, cy + tileSize * 0.4, 2.5, 0, TAU);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }
}