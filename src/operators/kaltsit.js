import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Kal'tsit — 6★ Medic (Medic branch), Rhodes Island. Summoner of Mon3tr.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), Stage 3 modules.
 *
 * Talents
 *  - Mon3tr (E2): can deploy and heal Mon3tr (25 s redeploy). Healing priority:
 *    herself > Mon3tr > lowest HP%. Her heals ignore Mon3tr's "cannot be healed".
 *    Mon3tr's DEF is 0 whenever it stands outside Kal'tsit's attack range.
 *  - Non-Damaging Restructuring: when Mon3tr is defeated (not retreated), every enemy in
 *    the surrounding 8 tiles is Stunned 3 s and takes 1200 True damage (P5: 3.5 s / 1400).
 *    PHY-X also triggers it the first time Mon3tr drops below 50% HP each deployment.
 *
 * Skills (M1, all Auto Recovery, Manual trigger)
 *  - S1 Structural Fortification: Kal'tsit + Mon3tr DEF +130%, Kal'tsit 40% physical resist.
 *  - S2 Tactical Coordination (Tied): Kal'tsit ASPD +70, Mon3tr ATK +60% and hits as many
 *    enemies in range as its block count.
 *  - S3 Meltdown (Tied): Mon3tr DEF +160%, ATK +210% split into 18 stacks (one lost per
 *    second), True damage. If it ends without Mon3tr getting a kill, Mon3tr loses 50% max HP
 *    (this can kill it, which triggers Restructuring).
 *
 * "Tied" (engine rule in SkillEffectEngine): while Mon3tr is off the field the skill ends,
 * SP is 0 and SP cannot be gained.
 *
 * Mon3tr is not in the registry: Kal'tsit owns the instance and exposes it via getSummons(),
 * which main.js turns into an extra operator-bar card while she is deployed.
 *
 * VERIFY: E2 range (read off the wiki grid), the meaning of "Physical resist" (implemented as
 * physical damage reduction), P6 (assumed DP -1), and module + P5 talent stacking.
 * Trust bonuses (+400 HP / +40 DEF) are not included.
 */

// ───────────────────────── Ranges ─────────────────────────
const KALTSIT_RANGE = [];
for (let x = 0; x <= 4; x++) for (let y = -1; y <= 1; y++) KALTSIT_RANGE.push({ x, y });

const MON3TR_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

// ───────────────────────── VFX ─────────────────────────
// Subtle green aura + rising crosses on operators / Mon3tr healed by Kal'tsit.
function kaltsitHealFx(ally) {
  const fallbackX = ally.x;
  const fallbackY = ally.y;
  const crosses = [
    { dx: -0.26, dy: 0.12, delay: 0.00, size: 0.11 },
    { dx:  0.24, dy: 0.06, delay: 0.08, size: 0.10 },
    { dx: -0.06, dy: -0.14, delay: 0.14, size: 0.12 },
    { dx:  0.14, dy: 0.22, delay: 0.05, size: 0.09 }
  ];

  SkillEffectEngine.spawnMapObject({
    duration: 0.7,
    onDraw(ctx, ts, obj) {
      const t = Math.min(1, obj.elapsed / obj.duration);
      const fade = 1 - t;
      const ux = ally.isDeployed && !ally.isDead ? ally.x : fallbackX;
      const uy = ally.isDeployed && !ally.isDead ? ally.y : fallbackY;
      const cx = (ux + 0.5) * ts;
      const cy = (uy + 0.5) * ts;

      ctx.save();

      // Subtle green aura
      const auraR = ts * (0.44 + 0.12 * t);
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, auraR);
      grad.addColorStop(0, `rgba(74, 222, 128, ${0.26 * fade})`);
      grad.addColorStop(0.6, `rgba(163, 230, 53, ${0.14 * fade})`);
      grad.addColorStop(1, 'rgba(74, 222, 128, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(134, 239, 172, ${0.45 * fade})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * (0.32 + 0.16 * t), 0, Math.PI * 2);
      ctx.stroke();

      // Rising healing crosses
      for (const c of crosses) {
        const lt = (obj.elapsed - c.delay) / (obj.duration - c.delay);
        if (lt <= 0 || lt >= 1) continue;
        const alpha = lt < 0.2 ? lt / 0.2 : 1 - (lt - 0.2) / 0.8;
        const px = cx + c.dx * ts;
        const py = cy + (c.dy - lt * 0.42) * ts;
        const arm = ts * c.size;
        const thick = Math.max(2, ts * 0.032);

        ctx.fillStyle = `rgba(134, 239, 172, ${0.85 * alpha})`;
        ctx.fillRect(px - arm * 0.5, py - thick * 0.5, arm, thick);
        ctx.fillRect(px - thick * 0.5, py - arm * 0.5, thick, arm);
      }

      ctx.restore();
    }
  });
}

// Helper for tapered curved claw marks in local rotated space.
function drawClawMark(ctx, len, width, bend, swipe) {
  if (swipe <= 0) return;
  const xStart = -len * 0.5;
  const xEnd = len * (swipe - 0.5);
  const xm = (xStart + xEnd) * 0.5;
  ctx.beginPath();
  ctx.moveTo(xStart, 0);
  ctx.quadraticCurveTo(xm, -width + bend, xEnd, 0);
  ctx.quadraticCurveTo(xm, width + bend, xStart, 0);
  ctx.closePath();
  ctx.fill();
}

// S2: three parallel orange claw marks across the target.
function s2ClawFx(attacker, target) {
  const tx = target.x;
  const ty = target.y;
  const dx = tx - attacker.x;
  const dy = ty - attacker.y;
  const angle = (dx !== 0 || dy !== 0) ? Math.atan2(dy, dx) + Math.PI * 0.22 : -Math.PI * 0.25;
  const claws = [
    { offset: -0.17, len: 0.78, delay: 0.00 },
    { offset:  0.00, len: 0.92, delay: 0.04 },
    { offset:  0.17, len: 0.78, delay: 0.08 }
  ];

  SkillEffectEngine.spawnMapObject({
    duration: 0.34,
    onDraw(ctx, ts, obj) {
      const cx = (tx + 0.5) * ts;
      const cy = (ty + 0.5) * ts;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);

      for (const c of claws) {
        const lt = (obj.elapsed - c.delay) / (obj.duration - c.delay);
        if (lt <= 0) continue;
        const t = Math.min(1, lt);
        const swipe = Math.min(1, 0.25 + t / 0.26);
        const fade = t < 0.25 ? 1 : 1 - (t - 0.25) / 0.75;
        const scaleW = 0.4 + 0.6 * fade;

        ctx.save();
        ctx.translate(0, c.offset * ts);

        ctx.fillStyle = `rgba(249, 115, 22, ${0.92 * fade})`;
        drawClawMark(ctx, c.len * ts, ts * 0.09 * scaleW, -ts * 0.05, swipe);

        ctx.fillStyle = `rgba(254, 215, 170, ${0.9 * fade})`;
        drawClawMark(ctx, c.len * ts * 0.88, ts * 0.032 * scaleW, -ts * 0.04, swipe);

        ctx.restore();
      }

      ctx.restore();
    }
  });
}

// S3: one large, deep-red claw mark across the target.
function s3ClawFx(attacker, target) {
  const tx = target.x;
  const ty = target.y;
  const dx = tx - attacker.x;
  const dy = ty - attacker.y;
  const angle = (dx !== 0 || dy !== 0) ? Math.atan2(dy, dx) + Math.PI * 0.25 : -Math.PI * 0.25;

  SkillEffectEngine.spawnMapObject({
    duration: 0.42,
    onDraw(ctx, ts, obj) {
      const t = Math.min(1, obj.elapsed / obj.duration);
      const swipe = Math.min(1, 0.2 + t / 0.22);
      const fade = t < 0.28 ? 1 : 1 - (t - 0.28) / 0.72;
      const scaleW = 0.45 + 0.55 * fade;
      const cx = (tx + 0.5) * ts;
      const cy = (ty + 0.5) * ts;
      const len = ts * 1.45;
      const bend = -ts * 0.18;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);

      // Dark crimson outer bleed
      ctx.fillStyle = `rgba(127, 29, 29, ${0.85 * fade})`;
      drawClawMark(ctx, len, ts * 0.28 * scaleW, bend, swipe);

      // Deep red main slash
      ctx.fillStyle = `rgba(185, 28, 28, ${0.95 * fade})`;
      drawClawMark(ctx, len * 0.96, ts * 0.19 * scaleW, bend * 0.92, swipe);

      // Sharp crimson core
      ctx.fillStyle = `rgba(239, 68, 68, ${0.85 * fade})`;
      drawClawMark(ctx, len * 0.86, ts * 0.065 * scaleW, bend * 0.85, swipe);

      // Subtle dark-red slash embers
      for (let i = 0; i < 4; i++) {
        const px = (-0.4 + i * 0.28 + t * 0.25) * ts;
        const py = ((i % 2 === 0 ? -1 : 1) * (0.08 + t * 0.18)) * ts;
        ctx.fillStyle = `rgba(220, 38, 38, ${0.8 * fade})`;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(1.2, ts * 0.03 * fade), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  });
}

// Lime 3x3 flash + expanding square + shards, for Non-Damaging Restructuring.
function restructureFx(x, y) {
  SkillEffectEngine.spawnMapObject({
    duration: 0.65,
    onDraw(ctx, ts, obj) {
      const t = Math.min(1, obj.elapsed / obj.duration);
      const fade = 1 - t;
      const cx = (x + 0.5) * ts;
      const cy = (y + 0.5) * ts;

      ctx.fillStyle = `rgba(163, 230, 53, ${0.28 * fade})`;
      ctx.fillRect((x - 1) * ts, (y - 1) * ts, ts * 3, ts * 3);

      ctx.strokeStyle = `rgba(217, 249, 157, ${fade})`;
      ctx.lineWidth = 1 + 3 * fade;
      const half = ts * (0.3 + 1.2 * t);
      ctx.strokeRect(cx - half, cy - half, half * 2, half * 2);

      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const r1 = ts * (0.2 + 1.1 * t);
        const r2 = r1 + ts * 0.25 * fade;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.stroke();
      }
    }
  });
}

// Red sparks rising from Mon3tr when Meltdown burns its HP.
function meltdownPenaltyFx(unit) {
  const x = unit.x;
  const y = unit.y;
  SkillEffectEngine.spawnMapObject({
    duration: 0.7,
    onDraw(ctx, ts, obj) {
      const t = obj.elapsed / obj.duration;
      const cx = (x + 0.5) * ts;
      const cy = (y + 0.5) * ts;
      for (let i = 0; i < 7; i++) {
        const px = cx + Math.sin(i * 2.1) * ts * 0.3;
        const py = cy - t * ts * (0.4 + (i % 3) * 0.15);
        ctx.fillStyle = `rgba(239, 68, 68, ${1 - t})`;
        ctx.beginPath();
        ctx.arc(px, py, 2 + 2 * (1 - t), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

// ───────────────────────── Mon3tr (summon) ─────────────────────────
class Mon3tr extends BaseOperator {
  constructor(owner) {
    super({
      id: 'mon3tr',
      name: 'Mon3tr',
      class: 'SUMMON',     // not a real class: no CM bans/multipliers, diamond shape
      archetype: 'SUMMON',
      level: 'E2_LV1',
      cost: 10,
      block: 3,
      hp: 4292,
      atk: 1149,
      def: 336,
      res: 0,
      attackInterval: 2.0,
      range: MON3TR_RANGE,
      skills: {},
      traitOverrides: {
        deployType: 'MELEE',
        damageType: 'PHYSICAL',
        classColor: '#a3e635',
        unhealableByAllies: true,     // only Kal'tsit can heal it
        redeployCostScaling: false,   // always 10 DP
        redeployTime: 25,             // Kal'tsit's E2 talent
        refundDPOnRetreat: 0.5
      }
    });

    this.owner = owner;
    this.isSummon = true;
    this.baseAtk = this.atk;
    this.baseDef = this.def;
    this.baseInterval = this.attackInterval;
    this.resetRuntime();
  }

  resetRuntime() {
    this.halfHpTriggered = false;
    this.kills = 0;
    this.atk = this.baseAtk;
    this.def = this.baseDef;
    this.attackInterval = this.baseInterval;
    this.damageType = 'PHYSICAL';
    this.attackTargetCount = 1;
  }

  onDeploy() { this.resetRuntime(); }
  onRetreat() { this.resetRuntime(); }

  isInOwnerRange() {
    const o = this.owner;
    return Boolean(o && o.isDeployed && !o.isDead && CombatEngine.isTileInOperatorRange(o, this.x, this.y));
  }

  ownerSkill() {
    const o = this.owner;
    return o && o.isDeployed && o.skillActive ? o.equippedSkill : null;
  }

  refreshStats() {
    const o = this.owner;
    const s = this.ownerSkill();
    const inRange = this.isInOwnerRange();
    let defPct = 0;
    let atkPct = 0;
    let aspd = 0;

    if (s === 'S1') defPct += o.skills.S1.defBonus;
    if (s === 'S2') atkPct += o.skills.S2.mon3trAtk;
    if (s === 'S3') {
      const cfg = o.skills.S3;
      defPct += cfg.mon3trDef;
      // 18 stacks, one consumed per second
      const stacks = Math.min(cfg.duration, Math.max(0, Math.ceil(o.skillTimer - 1e-9)));
      atkPct += cfg.mon3trAtk * (stacks / cfg.duration);
    }
    if (inRange && o.mon3trRangeBuff) {
      aspd += o.mon3trRangeBuff.aspd;
      defPct += o.mon3trRangeBuff.def;
    }

    this.atk = this.baseAtk * (1 + atkPct);
    this.def = inRange ? this.baseDef * (1 + defPct) : 0;
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
    this.damageType = s === 'S3' ? 'TRUE' : 'PHYSICAL';
    this.attackTargetCount = s === 'S2' ? 'BLOCK_COUNT' : 1;
  }

  update(dt, stageEngine) {
    this.refreshStats();
    super.update(dt, stageEngine);
  }

  // Same as the default hit, but counts kills for Meltdown and plays S2/S3 claw VFX.
  hitOnce() {
    const s = this.ownerSkill();
    const count = this.attackTargetCount === 'BLOCK_COUNT' ? (this.getEffectiveBlock() || 1) : 1;
    for (const enemy of CombatEngine.getEnemiesInRange(this, count)) {
      if (s === 'S2') s2ClawFx(this, enemy);
      else if (s === 'S3') s3ClawFx(this, enemy);
      const wasAlive = !enemy.isDead;
      CombatEngine.dealDamage(this, enemy, 1.0, this.damageType);
      if (wasAlive && enemy.isDead) this.kills += 1;
    }
  }

  takeDamage(amount, attacker, damageType) {
    super.takeDamage(amount, attacker, damageType);
    this.checkHalfHp();
  }

  // PHY-X: Restructuring also fires the first time HP drops below 50% each deployment.
  checkHalfHp() {
    if (this.isDead || this.halfHpTriggered || !this.owner?.restructOnHalfHp) return;
    if (this.hp < this.maxHp * 0.5) {
      this.halfHpTriggered = true;
      this.restructure();
    }
  }

  // Called by StageEngine only on defeat (not on retreat).
  onDefeated() {
    this.restructure();
  }

  restructure() {
    const o = this.owner;
    const cx = Math.round(this.x);
    const cy = Math.round(this.y);
    for (const enemy of [...CombatEngine.state.enemies]) {
      if (enemy.isDead) continue;
      if (Math.abs(Math.round(enemy.x) - cx) > 1 || Math.abs(Math.round(enemy.y) - cy) > 1) continue;
      SkillEffectEngine.applyStatus(enemy, 'STUN', o.restructStun);
      CombatEngine.dealFlatDamage(enemy, o.restructDamage, 'TRUE');
    }
    restructureFx(cx, cy);
  }

  // S3 penalty: lose 50% max HP (can kill; StageEngine then handles the defeat).
  meltdownPenalty(pct) {
    if (!this.isDeployed || this.isDead) return;
    this.hp -= this.maxHp * pct;
    meltdownPenaltyFx(this);
    if (this.hp <= 0) {
      this.hp = 0;
      this.isDead = true;
    } else {
      this.checkHalfHp();
    }
  }

  draw(ctx, tileSize, isSelected = false) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const s = this.ownerSkill();

    // Skill aura under the body
    if (this.isDeployed && (s === 'S2' || s === 'S3')) {
      const pulse = 0.5 + 0.5 * Math.sin((this.owner.skillTimer || 0) * 6);
      ctx.save();
      ctx.strokeStyle = s === 'S3' ? `rgba(239, 68, 68, ${0.5 + 0.4 * pulse})` : `rgba(45, 212, 191, ${0.45 + 0.35 * pulse})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * (0.42 + 0.04 * pulse), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    super.draw(ctx, tileSize, isSelected);

    // Out of Kal'tsit's range: DEF 0 warning (also shown on the placement preview)
    if (!this.isInOwnerRange()) {
      ctx.save();
      const fs = Math.max(8, Math.floor(tileSize * 0.13));
      ctx.font = `bold ${fs}px sans-serif`;
      const text = 'DEF 0';
      const w = ctx.measureText(text).width + 6;
      const y = cy + tileSize * 0.36;
      ctx.fillStyle = 'rgba(127, 29, 29, 0.9)';
      ctx.fillRect(cx - w / 2, y, w, fs + 3);
      ctx.fillStyle = '#fecaca';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(text, cx, y + 1.5);
      ctx.restore();
    }
  }
}

// ───────────────────────── Kal'tsit ─────────────────────────
export class Kaltsit extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP -1, P3 redeploy -4 s, P4 ATK +25, P5 Restructuring +0.5 s / +200,
    // P6 DP -1 (VERIFY).
    const cost = 20 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'kaltsit',
      name: "Kal'tsit",
      class: 'MEDIC',
      archetype: 'MEDIC',
      tags: ['RHODES_ISLAND'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1469,
      atk: 392 + (potential >= 4 ? 25 : 0),
      def: 172,
      res: 0,
      attackInterval: 2.85,
      range: KALTSIT_RANGE,
      traitOverrides: { redeployTime: 70 - (potential >= 3 ? 4 : 0) },

      modules: {
        // Stage 3: ATK +60, DEF +25; +15% heal on allies under 50% HP;
        // Restructuring also on Mon3tr's first drop below 50%, 3.5 s / 1500 True.
        PHY_X: {
          name: 'PHY-X "Mon2tr"',
          stats: { atk: 60, def: 25 },
          moduleUpgrades: {
            lowHpHealBonus: 0.15,
            restructOnHalfHp: true,
            restructStun: 3.5,
            restructDamage: 1500
          }
        },
        // Stage 3: HP +195, ASPD +7; +15% heal on ground units;
        // Mon3tr +20 ASPD and +20% DEF while inside Kal'tsit's range.
        PHY_Y: {
          name: 'PHY-Y "Panacea"',
          stats: { hp: 195 },
          moduleUpgrades: {
            aspdBonus: 7,
            groundHealBonus: 0.15,
            mon3trRangeBuff: { aspd: 20, def: 0.2 }
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        S1: {
          name: 'Command: Structural Fortification',
          spType: 'PER_SECOND', spCost: 23, initSp: 7, duration: 37, trigger: 'MANUAL', mastery: 1,
          defBonus: 1.3, physResist: 0.4
        },
        S2: {
          name: 'Command: Tactical Coordination',
          spType: 'PER_SECOND', spCost: 11, initSp: 0, duration: 18, trigger: 'MANUAL', mastery: 1,
          tied: true, aspd: 70, mon3trAtk: 0.6
        },
        S3: {
          name: 'Command: Meltdown',
          spType: 'PER_SECOND', spCost: 18, initSp: 0, duration: 18, trigger: 'MANUAL', mastery: 1,
          tied: true, mon3trAtk: 2.1, mon3trDef: 1.6, hpLossPct: 0.5
        }
      }
    });

    this.potential = potential;
    this.lowHpHealBonus ??= 0;
    this.groundHealBonus ??= 0;
    this.aspdBonus ??= 0;
    this.mon3trRangeBuff ??= null;
    this.restructOnHalfHp ??= false;
    this.restructStun ??= 3;
    this.restructDamage ??= 1200;
    if (potential >= 5) {
      this.restructStun += 0.5;
      this.restructDamage += 200;
    }

    this.baseAtk = this.atk;
    this.baseDef = this.def;
    this.baseInterval = this.attackInterval;
    this.meltdownKillsAtStart = 0;

    this.mon3tr = new Mon3tr(this);
  }

  // ───────── Summon / Tied / healing hooks (read by the engines) ─────────
  getSummons() { return [this.mon3tr]; }
  getTiedUnit() { return this.mon3tr; }
  canHealUnhealable(ally) { return ally === this.mon3tr; }
  getHealPriority(ally) { return ally === this ? 0 : ally === this.mon3tr ? 1 : 2; }

  getHealMultiplier(ally) {
    if (this._healFxTargets) this._healFxTargets.add(ally);
    let mult = 1;
    if (this.lowHpHealBonus && ally.hp < ally.maxHp * 0.5) mult += this.lowHpHealBonus;
    if (this.groundHealBonus && CombatEngine.state.stage?.getTile(Math.round(ally.x), Math.round(ally.y)) === 1) {
      mult += this.groundHealBonus;
    }
    return mult;
  }

  hitOnce() {
    this._healFxTargets = new Set();
    try {
      super.hitOnce();
    } finally {
      for (const ally of this._healFxTargets) {
        kaltsitHealFx(ally);
      }
      this._healFxTargets = null;
    }
  }

  // S1: physical damage reduction on herself (VERIFY: may be dodge in the real game)
  modifyAllyIncomingDamage(ally, amount, attacker, damageType) {
    if (ally === this && damageType === 'PHYSICAL' && this.skillActive && this.equippedSkill === 'S1') {
      return amount * (1 - this.skills.S1.physResist);
    }
    return amount;
  }

  // ───────── Lifecycle ─────────
  refreshStats() {
    const s = this.skillActive ? this.equippedSkill : null;
    this.atk = this.baseAtk;
    this.def = this.baseDef * (1 + (s === 'S1' ? this.skills.S1.defBonus : 0));
    const aspd = this.aspdBonus + (s === 'S2' ? this.skills.S2.aspd : 0);
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    this.refreshStats();
    super.update(dt, stageEngine);
  }

  onDeploy() {
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
    this.meltdownKillsAtStart = 0;
    this.refreshStats();
  }

  onRetreat() {
    this.skillActive = false;
    this.skillTimer = 0;
    this.refreshStats();
  }

  onSkillStart() {
    const s = this.equippedSkill;
    const color = s === 'S1' ? '#facc15' : s === 'S2' ? '#2dd4bf' : '#ef4444';
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.0, color, duration: 0.4 });
    if (this.mon3tr.isDeployed) {
      CombatEngine.spawnVisualEffect('RING', { x: this.mon3tr.x, y: this.mon3tr.y, radius: 1.0, color, duration: 0.4 });
    }
    if (s === 'S3') this.meltdownKillsAtStart = this.mon3tr.kills;
    this.refreshStats();
  }

  onSkillEnd() {
    // Also called when the Tie breaks; Mon3tr is then off the field, so no penalty.
    if (this.equippedSkill === 'S3') {
      const m = this.mon3tr;
      if (m.isDeployed && !m.isDead && m.kills === this.meltdownKillsAtStart) {
        m.meltdownPenalty(this.skills.S3.hpLossPct);
      }
    }
    this.skillActive = false;
    this.refreshStats();
  }

  draw(ctx, tileSize, isSelected = false) {
    // Command link to Mon3tr (lime = in range, red = out of range / DEF 0)
    const m = this.mon3tr;
    if (this.isDeployed && m.isDeployed && !m.isDead) {
      const linked = m.isInOwnerRange();
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = linked ? 'rgba(163, 230, 53, 0.55)' : 'rgba(239, 68, 68, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo((this.x + 0.5) * tileSize, (this.y + 0.5) * tileSize);
      ctx.lineTo((m.x + 0.5) * tileSize, (m.y + 0.5) * tileSize);
      ctx.stroke();
      ctx.restore();
    }
    super.draw(ctx, tileSize, isSelected);
  }
}