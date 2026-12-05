import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { FX, slashFx, crossFx, arcFx, strikeDownFx, diamondRange } from '../utils/swordFx.js';

/**
 * Irene — 6★ Guard (Swordmaster), Iberia / Inquisition.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), SWO-X module at stage 3.
 *
 * Swordmaster: normal attacks hit twice (`hitsPerAttack`). All three skills are
 * Offensive Recovery: +1 SP per attack (not per hit).
 *
 * Talents
 *  - Flames of Castigation: physical damage has a 50% chance to ignore 50% DEF
 *    (100% chance against aerial units). Module stage 3: ignores 55% DEF, and if an
 *    aerial unit dies while a skill is active she restores 6 SP after the skill ends.
 *  - Sword of Cleansing: ASPD +18, doubled while [Sea Monster] enemies are on the
 *    battlefield (P5: +21). Enemies need `race: 'SEA_MONSTER'` for this to trigger.
 *
 * S2 Shattertide stores 2 charges (see onSpOverflow / bankCharges below).
 * Values marked PLACEHOLDER are not on the wiki page; tune them below.
 */

const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

// S2 Shattertide range (read off the wiki grid; verify): 4 forward, 2x3 block at the front.
const SHATTERTIDE_RANGE = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 },
  { x: 0, y: -1 }, { x: 1, y: -1 },
  { x: 0, y: 1 }, { x: 1, y: 1 }
];
// S3 Judgment range: diamond of radius 2 around her (verify against the wiki grid).
const JUDGMENT_RANGE = diamondRange(2);

// S3 Judgment: the bombardment animation lasts 3.5 s and ignores ASPD (per the wiki).
const JUDGMENT_DURATION = 3.5;
const BOMBARD_START = 0.4;           // PLACEHOLDER: delay before the first bombardment
const BOMBARD_RADIUS = 1.1;          // splash radius in tiles (wiki)
const MAX_CHARGES = 2;               // Shattertide

export class Irene extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP -1, P3 redeploy -4 s, P4 ATK +23, P5 Sword of Cleansing improved, P6 DP -1.
    const cost = 23 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'irene',
      name: 'Irene',
      class: 'GUARD',
      archetype: 'SWORDMASTER', // hits twice per attack
      tags: ['IBERIA'],
      level: 'E2_LV1',
      cost,
      block: 2,
      hp: 2201,
      atk: 484 + (potential >= 4 ? 23 : 0),
      def: 282,
      res: 0,
      attackInterval: 1.3,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 66 : 70 },

      modules: {
        // SWO-X "Inquisitor's Ration", stage 3: ATK +80, ASPD +7, skills deal 10% more
        // damage, DEF ignored 55%, +6 SP after the skill if an aerial unit died during it.
        SWO_X: {
          name: "SWO-X Inquisitor's Ration",
          stats: { atk: 80 },
          moduleUpgrades: {
            aspdBonus: 7,
            skillDmgMult: 1.10,
            castigationIgnore: 0.55,
            aerialKillSp: 6
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Next attack: 170% ATK, levitate 1 s, then 170% ATK again. Auto.
        S1: {
          name: 'Gust',
          spType: 'ON_ATTACK', spCost: 4, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          atkMult: 1.7, levitate: 1
        },
        // 360% ATK to up to 6 ground enemies in front; those with Weight <= 3 levitate 3 s.
        // Stores 2 charges. Manual.
        S2: {
          name: 'Shattertide',
          spType: 'ON_ATTACK', spCost: 9, initSp: 2, duration: 0, trigger: 'MANUAL', mastery: 1,
          atkMult: 3.6, maxTargets: 6, levitate: 3, maxWeight: 3, charges: MAX_CHARGES
        },
        // 300% ATK to all nearby ground enemies + levitate 3 s, then 12 bombardments of
        // 230% ATK (small area around a random target, can hit aerial). Manual.
        S3: {
          name: 'Judgment',
          spType: 'ON_ATTACK', spCost: 28, initSp: 16, duration: JUDGMENT_DURATION,
          trigger: 'MANUAL', mastery: 1,
          initialMult: 3.0, levitate: 3, bombards: 12, bombardMult: 2.3
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;
    this.baseHitsAerial = this.hitsAerial;

    this.aspdBonus ??= 0;
    this.skillDmgMult ??= 1;
    this.castigationIgnore ??= 0.5;
    this.castigationChance = 0.5;
    this.aerialKillSp ??= 0;

    this.resetRuntime();
  }

  // ───────────────────────── Talents ─────────────────────────

  hasSeaMonsters() {
    return CombatEngine.state.enemies.some(e => !e.isDead && e.race === 'SEA_MONSTER');
  }

  // Sword of Cleansing: ASPD +18 (+21 at P5), doubled while Sea Monsters are around.
  refreshStats() {
    let cleansing = this.potential >= 5 ? 21 : 18;
    if (this.hasSeaMonsters()) cleansing *= 2;
    this.attackInterval = this.baseInterval / (1 + (this.aspdBonus + cleansing) / 100);
  }

  // Flames of Castigation. Temporarily lowers the target's DEF for one damage
  // calculation. `skill` adds the module's "+10% damage with skills".
  strike(target, mult, { skill = false, line = true } = {}) {
    if (!target || target.isDead || target.isInvulnerable) return 0;
    if (!CombatEngine.isEnemyRevealed(target)) return 0;

    const savedDef = target.def;
    if (this.damageType === 'PHYSICAL') {
      const chance = target.isAerial ? 1 : this.castigationChance;
      if (Math.random() < chance) target.def = savedDef * (1 - this.castigationIgnore);
    }
    const raw = this.atk * mult * (skill ? this.skillDmgMult : 1);
    const dmg = CombatEngine.computeDamage(raw, target, this.damageType);
    target.def = savedDef;

    target.takeDamage(dmg, this, this.damageType);
    if (line) {
      CombatEngine.spawnVisualEffect('LINE', {
        x1: this.x, y1: this.y, x2: target.x, y2: target.y, color: '#fde047', duration: 0.14
      });
    }
    if (target.isDead && target.isAerial && this.skillActive) this.aerialKill = true;
    return dmg;
  }

  levitate(enemy, seconds) {
    SkillEffectEngine.applyStatus(enemy, 'LEVITATE', seconds);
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

  // ───────────────────────── Shattertide charges ─────────────────────────
  // The engine caps SP at spCost, so extra SP is banked here:
  //   - `charges` = ready casts (0..2). While charges >= 1, `sp` is held at spCost so
  //     the engine / UI treat the skill as ready.
  //   - `chargeAcc` = SP progress toward the next charge while one is already ready.
  // SkillEffectEngine.gainSp() calls onSpOverflow() with any SP it cannot store.

  onSpOverflow(amount) {
    if (this.equippedSkill !== 'S2') return;
    const cost = this.skills.S2.spCost;
    if (this.charges === 0) this.charges = 1; // sp just reached full
    if (this.charges >= MAX_CHARGES) return;
    this.chargeAcc += amount;
    while (this.chargeAcc >= cost && this.charges < MAX_CHARGES) {
      this.chargeAcc -= cost;
      this.charges += 1;
    }
    if (this.charges >= MAX_CHARGES) this.chargeAcc = 0;
  }

  syncCharges() {
    if (this.equippedSkill !== 'S2' || this.skillActive) return;
    if (this.charges === 0 && this.sp >= this.skills.S2.spCost) {
      this.charges = 1;
      this.chargeAcc = 0;
    }
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.refreshStats();
    super.update(dt, stageEngine);
    this.syncCharges();
  }

  resetRuntime() {
    this.empowered = false;
    this.skillAborted = false;
    this.aerialKill = false;
    this.charges = 0;
    this.chargeAcc = 0;
    this.bombardElapsed = 0;
    this.bombardIndex = 0;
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
    this.aerialKill = false;
    const s = this.equippedSkill;
    if (s === 'S1') {
      this.empowered = true;
      arcFx(this.x, this.y, 0.55, -Math.PI * 0.9, Math.PI * 1.2, { color: FX.wind, duration: 0.3 });
    } else if (s === 'S2') {
      this.castShattertide();
    } else if (s === 'S3') {
      this.beginJudgment();
    }
  }

  onSkillTick(dt) {
    if (this.equippedSkill !== 'S3' || this.skillAborted) return;
    const cfg = this.skills.S3;
    const step = (JUDGMENT_DURATION - BOMBARD_START - 0.2) / cfg.bombards;
    this.bombardElapsed += dt;
    while (this.bombardIndex < cfg.bombards &&
           this.bombardElapsed >= BOMBARD_START + this.bombardIndex * step) {
      this.bombardIndex += 1;
      this.bombard();
    }
  }

  onSkillEnd() {
    const s = this.equippedSkill;

    if (s === 'S2') {
      // Engine just zeroed SP. Keep the skill "ready" if a charge is left,
      // otherwise carry the banked progress over as normal SP.
      const cost = this.skills.S2.spCost;
      if (this.charges >= 1) {
        this.sp = cost;
      } else {
        this.sp = Math.min(cost, this.chargeAcc);
        this.chargeAcc = 0;
      }
      return;
    }

    if (s === 'S3') {
      const cfg = this.skills.S3;
      this.range = BASE_RANGE;
      this.hitsAerial = this.baseHitsAerial;
      this.attackTimer = 0;
      if (this.skillAborted) {
        // Could not start (no enemy in range): refund the SP the engine just cleared.
        this.sp = cfg.spCost;
        this.skillAborted = false;
      } else if (this.aerialKill && this.aerialKillSp > 0) {
        // Module: an aerial unit died during the skill -> SP after it ends.
        this.sp = Math.min(cfg.spCost, this.aerialKillSp);
      }
      this.aerialKill = false;
    }
  }

  // ───────────────────────── Attacks ─────────────────────────

  onAttack(primaryTarget) {
    const a = this.getDirectionAngle();

    if (this.empowered) {
      this.empowered = false;
      this.castGust(primaryTarget);
      return;
    }

    // Normal attack: two hits (Swordmaster), each through Flames of Castigation.
    const hits = Math.max(1, this.hitsPerAttack || 1);
    for (let h = 0; h < hits; h++) {
      let target = primaryTarget;
      if (h > 0 && target.isDead) target = CombatEngine.getPrimaryTarget(this);
      if (!target) break;
      this.strike(target, 1.0);
      slashFx(target.x, target.y, a + (h % 2 ? -0.9 : 0.9), {
        len: 0.85, width: 2.5, color: h % 2 ? FX.cyan : FX.wind, duration: 0.2, delay: h * 0.06
      });
    }
  }

  // S1 Gust: hit, levitate, hit again.
  castGust(target) {
    const cfg = this.skills.S1;
    const mult = cfg.atkMult;
    this.strike(target, mult, { skill: true });
    if (!target.isDead) this.levitate(target, cfg.levitate);
    this.strike(target, mult, { skill: true });
    arcFx(target.x, target.y, 0.6, -Math.PI * 0.2, -Math.PI * 0.9, { color: FX.wind, width: 3.5, duration: 0.3 });
    slashFx(target.x, target.y - 0.2, -Math.PI / 2, { len: 1.3, width: 3.5, color: FX.cyan, duration: 0.3 });
  }

  // S2 Shattertide: levitate first (Weight <= 3), then hit up to 6 ground enemies.
  castShattertide() {
    const cfg = this.skills.S2;
    const targets = this.withSkillRange(SHATTERTIDE_RANGE, false, () =>
      CombatEngine.getEnemiesInRange(this, cfg.maxTargets));

    this.charges = Math.max(0, this.charges - 1);

    arcFx(this.x + 1, this.y, 1.3, this.getDirectionAngle() - 1.1, 2.2, { color: FX.wind, width: 5, duration: 0.35 });
    targets.forEach(enemy => {
      if ((enemy.weight ?? 1) <= cfg.maxWeight) this.levitate(enemy, cfg.levitate);
      this.strike(enemy, cfg.atkMult, { skill: true });
      crossFx(enemy.x, enemy.y, this.getDirectionAngle(), { len: 1.2, width: 3.5, color: FX.cyan, duration: 0.28 });
    });
  }

  // ───────────────────────── S3: Judgment ─────────────────────────

  beginJudgment() {
    const cfg = this.skills.S3;
    this.range = JUDGMENT_RANGE;
    this.hitsAerial = true;
    this.bombardElapsed = 0;
    this.bombardIndex = 0;

    // Can only be activated with an enemy (ground or aerial) in range: cancel and refund.
    if (CombatEngine.getEnemiesInRange(this, Infinity).length === 0) {
      this.skillAborted = true;
      this.skillTimer = 0;
      return;
    }

    this.attackTimer = 1e6; // no normal attacks during the bombardment

    // Initial strike: every nearby ground enemy is levitated BEFORE taking damage.
    const grounded = CombatEngine.getEnemiesInRange(this, Infinity).filter(e => !e.isAerial);
    grounded.forEach(enemy => {
      this.levitate(enemy, cfg.levitate);
      this.strike(enemy, cfg.initialMult, { skill: true });
    });
    arcFx(this.x, this.y, 1.3, 0, Math.PI * 2, { color: FX.wind, width: 4, duration: 0.4 });
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 2.2, color: FX.wind, duration: 0.4 });
  }

  // One bombardment: random enemy in range, everything within 1.1 tiles of it is hit.
  bombard() {
    const cfg = this.skills.S3;
    const pool = CombatEngine.getEnemiesInRange(this, Infinity);
    if (pool.length === 0) return;
    const center = pool[Math.floor(Math.random() * pool.length)];
    strikeDownFx(center.x, center.y, { color: FX.wind, radius: BOMBARD_RADIUS });
    CombatEngine.getEnemiesInRadius(center.x, center.y, BOMBARD_RADIUS, true).forEach(enemy => {
      this.strike(enemy, cfg.bombardMult, { skill: true, line: false });
    });
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    ctx.save();
    if (this.equippedSkill === 'S2') {
      // Shattertide charge pips
      for (let i = 0; i < MAX_CHARGES; i++) {
        ctx.fillStyle = i < this.charges ? FX.wind : '#0f172a';
        ctx.strokeStyle = FX.wind;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx - 6 + i * 12, cy + tileSize * 0.4, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (this.empowered) {
      ctx.strokeStyle = FX.wind;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.44, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
