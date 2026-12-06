import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { FX, slashFx, crossFx, arcFx, diamondRange } from '../utils/swordFx.js';

/**
 * Ch'en — 6★ Guard (Swordmaster), Lungmen Guard Department.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), SWO-X module at stage 3.
 *
 * Swordmaster: normal attacks hit twice (BaseOperator.onAttack via `hitsPerAttack`).
 * All three skills are Offensive Recovery: +1 SP per attack (not per hit).
 *
 * Talents
 *  - Scolding: every 4 s (3 s with module) restores 1 SP to every deployed ally whose
 *    skill is ATK Recovery (ON_ATTACK) or DEF Recovery (ON_HIT). Module stage 3: Ch'en
 *    also gets 1 extra SP herself.
 *  - Blade Art: ATK +5%, DEF +5%, Physical Dodge +10% (P5: 6% / 6% / 13%).
 *
 * Values marked PLACEHOLDER are not on the wiki page; tune them below.
 */

const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

// S2 Chi Xiao - Unsheath range (read off the wiki grid; verify): 4 forward, 2x3 block at the front.
const UNSHEATH_RANGE = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 },
  { x: 0, y: -1 }, { x: 1, y: -1 },
  { x: 0, y: 1 }, { x: 1, y: 1 }
];
// S3 Chi Xiao - Shadowless range: diamond of radius 2 around her.
const SHADOWLESS_RANGE = diamondRange(2);

// S3: 10 slashes. The wiki gives no duration, so these are PLACEHOLDERS.
const SHADOWLESS_WINDUP = 0.15;
const SHADOWLESS_STEP = 0.22;
const SHADOWLESS_DURATION = SHADOWLESS_WINDUP + 10 * SHADOWLESS_STEP + 0.1;

// The wiki wording ("Ch'en recovers 1 additional SP to herself") reads as if she is
// already included in the base Scolding. Flip this if testing shows otherwise.
const SCOLDING_INCLUDES_SELF = true;

export class Chen extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP -1, P3 redeploy -4 s, P4 ATK +23, P5 Blade Art improved, P6 DP -1.
    const cost = 23 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'chen',
      name: "Ch'en",
      class: 'GUARD',
      archetype: 'SWORDMASTER', // hits twice per attack
      tags: ['LUNGMEN_GUARD_DEPARTMENT'],
      level: 'E2_LV1',
      cost,
      block: 2,
      hp: 2188,
      atk: 469 + (potential >= 4 ? 23 : 0),
      def: 288,
      res: 0,
      attackInterval: 1.3,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 66 : 70 },

      modules: {
        // SWO-X "Rhodes Island Standard Combat Sword", stage 3: ATK +80, ASPD +7,
        // skills deal 10% more damage, Scolding every 3 s + 1 extra SP for herself.
        SWO_X: {
          name: 'SWO-X Rhodes Island Standard Combat Sword',
          stats: { atk: 80 },
          moduleUpgrades: {
            aspdBonus: 7,
            skillDmgMult: 1.10,
            scoldingInterval: 3,
            scoldingSelfSp: 1
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Next attack: 280% ATK physical + 1.5 s stun. Auto.
        S1: {
          name: 'Sheathed Strike',
          spType: 'ON_ATTACK', spCost: 5, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          atkMult: 2.8, stun: 1.5
        },
        // 440% ATK physical AND 440% ATK arts to up to 6 enemies in front (hits aerial). Manual.
        S2: {
          name: 'Chi Xiao - Unsheath',
          spType: 'ON_ATTACK', spCost: 23, initSp: 15, duration: 0, trigger: 'MANUAL', mastery: 1,
          atkMult: 4.4, maxTargets: 6,
          range: UNSHEATH_RANGE // used by the skill range preview
        },
        // 10 slashes of 280% ATK on the closest enemy, last one stuns 3 s. Invulnerable,
        // does not block and is immune to Stun/Freeze while slashing. Manual.
        S3: {
          name: 'Chi Xiao - Shadowless',
          spType: 'ON_ATTACK', spCost: 34, initSp: 13, duration: SHADOWLESS_DURATION,
          trigger: 'MANUAL', mastery: 1,
          atkMult: 2.8, slashes: 10, stun: 3,
          range: SHADOWLESS_RANGE // used by the skill range preview
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseDef = this.def;
    this.baseInterval = this.attackInterval;
    this.baseHitsAerial = this.hitsAerial;

    // Module upgrades land on `this` through ArchetypeEngine; give them defaults.
    this.aspdBonus ??= 0;
    this.skillDmgMult ??= 1;
    this.scoldingInterval ??= 4;
    this.scoldingSelfSp ??= 0;

    this.statusImmunities = [];
    this.isInvulnerable = false;
    this.resetRuntime();
  }

  // ───────────────────────── Talents ─────────────────────────

  get bladeArt() {
    return this.potential >= 5
      ? { atk: 0.06, def: 0.06, dodge: 0.13 }
      : { atk: 0.05, def: 0.05, dodge: 0.10 };
  }

  refreshStats() {
    const art = this.bladeArt;
    this.atk = this.baseAtk * (1 + art.atk);
    this.def = this.baseDef * (1 + art.def);
    this.attackInterval = this.baseInterval / (1 + this.aspdBonus / 100);
  }

  // Scolding: SP for every deployed ally with an offensive/defensive recovery skill.
  tickScolding(dt) {
    this.scoldingTimer += dt;
    while (this.scoldingTimer >= this.scoldingInterval) {
      this.scoldingTimer -= this.scoldingInterval;
      for (const op of CombatEngine.state.operators) {
        if (op.isDead || op.isDeployed === false) continue;
        if (op === this && !SCOLDING_INCLUDES_SELF) continue;
        if (SkillEffectEngine.gainSp(op, 1)) {
          CombatEngine.spawnVisualEffect('RING', { x: op.x, y: op.y, radius: 0.4, color: FX.gold, duration: 0.3 });
        }
      }
      if (this.scoldingSelfSp > 0) SkillEffectEngine.gainSp(this, this.scoldingSelfSp);
    }
  }

  // Blade Art: physical dodge.
  takeDamage(amount, attacker, damageType) {
    if (this.isDead || this.isInvulnerable) return;
    if (damageType === 'PHYSICAL' && Math.random() < this.bladeArt.dodge) {
      CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 0.35, color: '#e2e8f0', duration: 0.2 });
      return;
    }
    super.takeDamage(amount, attacker, damageType);
  }

  getEffectiveBlock() {
    if (this.skillActive && this.equippedSkill === 'S3') return 0; // Shadowless: does not block
    return super.getEffectiveBlock();
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.refreshStats();
    this.tickScolding(dt);
    super.update(dt, stageEngine);
  }

  resetRuntime() {
    this.empowered = false;        // S1: next attack is the sheath strike
    this.skillAborted = false;
    this.shadowTarget = null;
    this.shadowElapsed = 0;
    this.slashIndex = 0;
    this.scoldingTimer = 0;
    this.isInvulnerable = false;
    this.statusImmunities = [];
    this.range = BASE_RANGE;
    this.hitsAerial = this.baseHitsAerial;
    this.attackTimer = 0;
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
    const s = this.equippedSkill;
    if (s === 'S1') {
      this.empowered = true;
      arcFx(this.x, this.y, 0.55, -Math.PI * 0.9, Math.PI * 1.2, { color: FX.gold, duration: 0.3 });
    } else if (s === 'S2') {
      this.castUnsheath();
    } else if (s === 'S3') {
      this.beginShadowless();
    }
  }

  onSkillTick(dt) {
    if (this.equippedSkill !== 'S3' || this.skillAborted) return;
    const cfg = this.skills.S3;
    this.shadowElapsed += dt;
    while (this.slashIndex < cfg.slashes &&
           this.shadowElapsed >= SHADOWLESS_WINDUP + this.slashIndex * SHADOWLESS_STEP) {
      if (!this.shadowSlash()) {       // nothing left in range: the skill ends early
        this.skillTimer = 0;
        return;
      }
    }
    if (this.slashIndex >= cfg.slashes) this.skillTimer = Math.min(this.skillTimer, 0.12);
  }

  onSkillEnd() {
    if (this.equippedSkill !== 'S3') return;
    // Could not start (no enemy in range): refund the SP the engine just cleared.
    if (this.skillAborted) {
      this.sp = this.skills.S3.spCost;
      this.skillAborted = false;
    }
    this.isInvulnerable = false;
    this.statusImmunities = [];
    this.range = BASE_RANGE;
    this.hitsAerial = this.baseHitsAerial;
    this.shadowTarget = null;
    this.attackTimer = 0;
  }

  // ───────────────────────── Attacks ─────────────────────────

  onAttack(primaryTarget) {
    if (this.empowered) {
      this.empowered = false;
      const cfg = this.skills.S1;
      CombatEngine.dealDamage(this, primaryTarget, cfg.atkMult * this.skillDmgMult, this.damageType);
      if (!primaryTarget.isDead) SkillEffectEngine.applyStatus(primaryTarget, 'STUN', cfg.stun);
      crossFx(primaryTarget.x, primaryTarget.y, this.getDirectionAngle(), { len: 1.3, width: 4, color: FX.gold, duration: 0.3 });
      CombatEngine.spawnVisualEffect('RING', { x: primaryTarget.x, y: primaryTarget.y, radius: 0.6, color: FX.gold, duration: 0.25 });
      return;
    }

    super.onAttack(primaryTarget); // two hits
    const a = this.getDirectionAngle();
    slashFx(primaryTarget.x, primaryTarget.y, a + 0.9, { len: 0.85, width: 2.5, color: FX.red, duration: 0.2 });
    slashFx(primaryTarget.x, primaryTarget.y, a - 0.9, { len: 0.85, width: 2.5, color: FX.gold, duration: 0.2, delay: 0.06 });
  }

  // Runs `fn` with a temporary range / aerial flag (skills that use their own range).
  withSkillRange(range, fn) {
    const savedRange = this.range;
    const savedAerial = this.hitsAerial;
    this.range = range;
    this.hitsAerial = true;
    try {
      return fn();
    } finally {
      this.range = savedRange;
      this.hitsAerial = savedAerial;
    }
  }

  // S2: Arts damage lands before the Physical damage (per the wiki).
  castUnsheath() {
    const cfg = this.skills.S2;
    const mult = cfg.atkMult * this.skillDmgMult;
    const targets = this.withSkillRange(UNSHEATH_RANGE, () => CombatEngine.getEnemiesInRange(this, cfg.maxTargets));

    const a = this.getDirectionAngle();
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const px = -dy;
    const py = dx;

    // Unsheath ignition burst at Ch'en
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 0.75, color: FX.gold, duration: 0.26 });
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.25, color: FX.red, duration: 0.36 });
    crossFx(this.x, this.y, a, { len: 1.15, width: 3.5, color: FX.gold, duration: 0.26 });
    slashFx(this.x, this.y, a + 0.4, { len: 1.3, width: 2.5, color: '#ffffff', duration: 0.2 });

    // Layered sweeping crimson-and-gold shockwave arcs surging forward
    arcFx(this.x + dx * 0.6, this.y + dy * 0.6, 1.15, a - 1.25, 2.5, { color: FX.gold, width: 4.5, duration: 0.32 });
    arcFx(this.x + dx * 1.3, this.y + dy * 1.3, 1.45, a - 1.15, 2.3, { color: FX.red, width: 6, duration: 0.38 });
    arcFx(this.x + dx * 2.1, this.y + dy * 2.1, 1.35, a - 0.95, 1.9, { color: '#ffffff', width: 3, duration: 0.3 });
    arcFx(this.x + dx * 2.8, this.y + dy * 2.8, 1.0, a - 0.8, 1.6, { color: FX.red, width: 4.5, duration: 0.36 });

    // Staggered forward dragon-fang blade waves across the Unsheath corridor & flanks
    slashFx(this.x + dx * 0.9, this.y + dy * 0.9, a, { len: 2.0, width: 4.5, color: FX.red, duration: 0.28, delay: 0.02 });
    slashFx(this.x + dx * 1.9, this.y + dy * 1.9, a, { len: 2.2, width: 4, color: FX.gold, duration: 0.3, delay: 0.06 });
    slashFx(this.x + dx * 2.9, this.y + dy * 2.9, a, { len: 1.8, width: 3.5, color: '#ffffff', duration: 0.26, delay: 0.1 });
    slashFx(this.x + dx * 0.8 + px * 0.9, this.y + dy * 0.8 + py * 0.9, a + 0.25, { len: 1.6, width: 3.5, color: FX.red, duration: 0.28, delay: 0.04 });
    slashFx(this.x + dx * 0.8 - px * 0.9, this.y + dy * 0.8 - py * 0.9, a - 0.25, { len: 1.6, width: 3.5, color: FX.gold, duration: 0.28, delay: 0.04 });

    targets.forEach(enemy => {
      CombatEngine.dealDamage(this, enemy, mult, 'ARTS');
      CombatEngine.dealDamage(this, enemy, mult, 'PHYSICAL');
      CombatEngine.spawnVisualEffect('RING', { x: enemy.x, y: enemy.y, radius: 0.72, color: FX.red, duration: 0.34 });
      CombatEngine.spawnVisualEffect('RING', { x: enemy.x, y: enemy.y, radius: 0.46, color: FX.gold, duration: 0.24 });
      crossFx(enemy.x, enemy.y, a, { len: 1.45, width: 4, color: FX.red, duration: 0.32 });
      crossFx(enemy.x, enemy.y, a + 0.55, { len: 1.35, width: 3, color: FX.gold, duration: 0.28, delay: 0.05 });
      slashFx(enemy.x, enemy.y, a - 0.35, { len: 1.65, width: 2.2, color: '#ffffff', duration: 0.22, delay: 0.08 });
    });
  }

  // ───────────────────────── S3: Shadowless ─────────────────────────

  findShadowTarget() {
    const candidates = CombatEngine.state.enemies.filter(e => CombatEngine.canOperatorTargetEnemy(this, e));
    candidates.sort((a, b) =>
      CombatEngine.distance(this.x, this.y, a.x, a.y) - CombatEngine.distance(this.x, this.y, b.x, b.y));
    return candidates[0] || null;
  }

  beginShadowless() {
    this.range = SHADOWLESS_RANGE;
    this.hitsAerial = true;
    this.slashIndex = 0;
    this.shadowElapsed = 0;
    this.shadowTarget = this.findShadowTarget();

    // Cannot be activated with no enemy in range: cancel and refund (see onSkillEnd).
    if (!this.shadowTarget) {
      this.skillAborted = true;
      this.skillTimer = 0;
      return;
    }

    this.isInvulnerable = true;
    this.statusImmunities = ['STUN', 'FROZEN'];
    if (this.statuses) ['STUN', 'FROZEN'].forEach(st => this.statuses.delete(st));
    this.attackTimer = 1e6; // no normal attacks while slashing

    // Shadowless activation burst & initial dash streak
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 0.55, color: '#ffffff', duration: 0.24 });
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.25, color: FX.red, duration: 0.4 });
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 2.05, color: FX.gold, duration: 0.45 });
    arcFx(this.x, this.y, 0.8, 0, Math.PI * 2, { color: FX.red, width: 4, duration: 0.4 });
    arcFx(this.x, this.y, 1.35, -0.5, Math.PI * 1.6, { color: FX.gold, width: 3, duration: 0.35 });
    crossFx(this.x, this.y, this.getDirectionAngle(), { len: 1.3, width: 3.5, color: FX.red, duration: 0.3 });

    const dashAngle = Math.atan2(this.shadowTarget.y - this.y, this.shadowTarget.x - this.x);
    const dashLen = Math.max(1.2, CombatEngine.distance(this.x, this.y, this.shadowTarget.x, this.shadowTarget.y));
    slashFx((this.x + this.shadowTarget.x) * 0.5, (this.y + this.shadowTarget.y) * 0.5, dashAngle, {
      len: dashLen, width: 3, color: FX.gold, duration: 0.26
    });
  }

  // One of the 10 slashes. Returns false if no enemy is left in range.
  shadowSlash() {
    const cfg = this.skills.S3;
    let target = this.shadowTarget;
    if (!target || !CombatEngine.canOperatorTargetEnemy(this, target)) target = this.findShadowTarget();
    if (!target) return false;
    this.shadowTarget = target;

    CombatEngine.dealDamage(this, target, cfg.atkMult * this.skillDmgMult, this.damageType);
    const last = this.slashIndex === cfg.slashes - 1;
    if (last && !target.isDead) SkillEffectEngine.applyStatus(target, 'STUN', cfg.stun);

    const ox = target.x + (Math.random() - 0.5) * 0.35;
    const oy = target.y + (Math.random() - 0.5) * 0.35;
    const angle = this.slashIndex * 1.15 + (Math.random() - 0.5) * 0.4;
    const mainColor = this.slashIndex % 2 ? FX.red : FX.gold;
    const altColor = this.slashIndex % 2 ? FX.gold : FX.red;

    slashFx(ox, oy, angle, { len: 1.75, width: 4, color: mainColor, duration: 0.22 });
    crossFx(ox, oy, angle + 0.65, { len: 1.25, width: 3, color: altColor, duration: 0.2 });
    slashFx(ox, oy, angle, { len: 1.4, width: 1.8, color: '#ffffff', duration: 0.16, delay: 0.02 });
    arcFx(target.x, target.y, 0.75 + (this.slashIndex % 3) * 0.18, angle - 0.9, 1.8, {
      color: mainColor, width: 3, duration: 0.2
    });
    CombatEngine.spawnVisualEffect('RING', { x: target.x, y: target.y, radius: 0.5, color: altColor, duration: 0.16 });

    if (last) {
      crossFx(target.x, target.y, 0.35, { len: 2.3, width: 5.5, color: FX.red, duration: 0.4 });
      crossFx(target.x, target.y, 1.15, { len: 2.0, width: 4, color: FX.gold, duration: 0.36, delay: 0.03 });
      crossFx(target.x, target.y, 0.75, { len: 1.8, width: 2.5, color: '#ffffff', duration: 0.26, delay: 0.05 });
      arcFx(target.x, target.y, 1.2, 0, Math.PI * 2, { color: FX.red, width: 4.5, duration: 0.38 });
      CombatEngine.spawnVisualEffect('RING', { x: target.x, y: target.y, radius: 1.5, color: FX.red, duration: 0.42 });
      CombatEngine.spawnVisualEffect('RING', { x: target.x, y: target.y, radius: 1.05, color: FX.gold, duration: 0.35 });
      CombatEngine.spawnVisualEffect('RING', { x: target.x, y: target.y, radius: 0.6, color: '#ffffff', duration: 0.24 });
    }
    this.slashIndex += 1;
    return true;
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);

    // Thin Scolding timer under the unit
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const barW = tileSize * 0.72;
    ctx.save();

    // S3 Shadowless active aura, phantom dash tether & target lock reticle
    if (this.skillActive && this.equippedSkill === 'S3' && !this.skillAborted) {
      const t = this.shadowElapsed;
      const pulse = 0.5 + 0.5 * Math.sin(t * 18);

      // Crimson-gold aura rings around Ch'en
      ctx.strokeStyle = FX.red;
      ctx.globalAlpha = 0.55 + 0.3 * pulse;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * (0.52 + 0.08 * pulse), 0, Math.PI * 2);
      ctx.stroke();

      // Rotating twin-blade sigil around Ch'en
      const rot = t * 9;
      ctx.strokeStyle = FX.gold;
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const a = rot + (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, tileSize * 0.64, a, a + 0.55);
        ctx.stroke();
      }

      // Phantom dash streak & lock-on reticle on current target
      if (this.shadowTarget && !this.shadowTarget.isDead) {
        const tx = (this.shadowTarget.x + 0.5) * tileSize;
        const ty = (this.shadowTarget.y + 0.5) * tileSize;

        ctx.globalAlpha = 0.45 + 0.25 * pulse;
        ctx.strokeStyle = FX.red;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        ctx.strokeStyle = FX.gold;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(tx, ty, tileSize * (0.48 - 0.06 * pulse), -rot, -rot + Math.PI * 1.4);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - barW / 2, cy + tileSize * 0.38, barW, 2);
    ctx.fillStyle = FX.gold;
    ctx.fillRect(cx - barW / 2, cy + tileSize * 0.38, barW * Math.min(1, this.scoldingTimer / this.scoldingInterval), 2);
    if (this.empowered) {
      ctx.strokeStyle = FX.gold;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.44, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}