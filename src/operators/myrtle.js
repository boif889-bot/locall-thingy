import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Myrtle — 4★ Vanguard (Standard Bearer), Rhodes Island.
 * E2 Lv.1 stats (no trust), M1 skills (= skill rank 8), BEA-X module at stage 3.
 *
 * Trait: cannot block while a skill is active.
 *   BEA-X: also gives +1 block to the operator in front during that time.
 * Glistening: all deployed Vanguards (self included) recover HP every second.
 *
 * She only has S1 and S2.
 */

const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

// S2 Healing Wings: the 3x3 area around her.
const WINGS_RANGE = [];
for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) WINGS_RANGE.push({ x, y });

const DP_CAP = 99;
const HEAL_PERIOD = 1; // S2: one heal per second

export class Myrtle extends BaseOperator {
  constructor(equippedSkill = 'S2', equippedModule = null, potential = 0) {
    // Potentials: P2 DP -1, P3 redeploy -4 s, P4 DEF +22, P5 Glistening +3, P6 DP -1.
    const cost = 10 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'myrtle',
      name: 'Myrtle',
      class: 'VANGUARD',
      archetype: 'STANDARD_BEARER',
      tags: ['RHODES_ISLAND'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1142,
      atk: 436,
      def: 255 + (potential >= 4 ? 22 : 0),
      res: 0,
      attackInterval: 1.3,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 66 : 70 },

      modules: {
        BEA_X: {
          name: 'BEA-X Private Collections',
          stats: { hp: 150, def: 35 },
          moduleUpgrades: { frontBlockBonus: 1, glisteningHps: 30 }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        S1: {
          name: 'Support β',
          spType: 'PER_SECOND', spCost: 24, initSp: 11, duration: 8, trigger: 'MANUAL', mastery: 1,
          dp: 14
        },
        S2: {
          name: 'Healing Wings',
          spType: 'PER_SECOND', spCost: 26, initSp: 8, duration: 16, trigger: 'MANUAL', mastery: 1,
          dp: 16, healMult: 0.40
        }
      }
    });

    this.potential = potential;
    this.frontBlockBonus ??= 0;
    this.glisteningHps ??= potential >= 5 ? 28 : 25;
    this.resetRuntime();
  }

  resetRuntime() {
    this.skillElapsed = 0;
    this.dpGiven = 0;
    this.healsDone = 0;
    this.range = BASE_RANGE;
    this.attackTimer = 0;
  }

  // ───────────── Block ─────────────

  getEffectiveBlock() {
    if (this.skillActive) return 0;
    return super.getEffectiveBlock();
  }

  // BEA-X: +1 block to the operator on the tile in front while her skill is active.
  modifyAllyBlock(ally, block) {
    if (!this.frontBlockBonus || !this.skillActive || ally === this) return block;
    const a = this.getDirectionAngle();
    const fx = this.x + Math.round(Math.cos(a));
    const fy = this.y + Math.round(Math.sin(a));
    return ally.x === fx && ally.y === fy ? block + this.frontBlockBonus : block;
  }

  // ───────────── Talent ─────────────

  tickGlistening(dt) {
    for (const op of CombatEngine.state.operators) {
      if (op.isDead || op.class !== 'VANGUARD') continue;
      op.hp = Math.min(op.maxHp, op.hp + this.glisteningHps * dt);
    }
  }

  // ───────────── Lifecycle ─────────────

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    if (!this.isDead) this.tickGlistening(dt);
    super.update(dt, stageEngine);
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
    this.skillElapsed = 0;
    this.dpGiven = 0;
    this.healsDone = 0;
    this.attackTimer = 1e6; // stops attacking
    if (this.equippedSkill === 'S2') this.range = WINGS_RANGE;
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 0.8, color: '#fde047', duration: 0.35 });
    this.spawnFlagFx();
  }

  onSkillTick(dt) {
    this.skillElapsed += dt;
    this.advanceSkill();
  }

  onSkillEnd() {
    // Pay out anything left over from frame rounding, so totals are exact.
    this.skillElapsed = this.getEquippedSkillConfig().duration;
    this.advanceSkill();
    this.range = BASE_RANGE;
    this.attackTimer = 0;
  }

  // DP is spread evenly over the duration; S2 also heals once per second.
  advanceSkill() {
    const cfg = this.getEquippedSkillConfig();
    const t = Math.min(cfg.duration, this.skillElapsed);

    const dpDue = Math.floor(cfg.dp * (t / cfg.duration) + 1e-6);
    if (dpDue > this.dpGiven && this.stageEngine) {
      this.stageEngine.dp = Math.min(DP_CAP, this.stageEngine.dp + (dpDue - this.dpGiven));
      this.dpGiven = dpDue;
    }

    if (this.equippedSkill !== 'S2') return;
    const healsDue = Math.floor(t / HEAL_PERIOD + 1e-6);
    while (this.healsDone < healsDue) {
      this.healsDone += 1;
      const [ally] = CombatEngine.getHealTargetsInRange(this, 1);
      if (ally) CombatEngine.heal(this, ally, cfg.healMult);
    }
  }

  // ───────────── Visuals ─────────────

  spawnFlagFx() {
    SkillEffectEngine.spawnMapObject({
      duration: this.getEquippedSkillConfig().duration + 0.1,
      onTick: (dt, self) => {
        if (!this.skillActive || this.isDead) self.duration = 0;
      },
      onDraw: (ctx, tileSize, obj) => {
        if (!this.skillActive || this.isDead) return;
        const cx = (this.x + 0.5) * tileSize;
        const cy = (this.y + 0.5) * tileSize;
        const wave = Math.sin(obj.elapsed * 7) * tileSize * 0.04;
        const poleX = cx - tileSize * 0.34;

        ctx.save();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(poleX, cy + tileSize * 0.15);
        ctx.lineTo(poleX, cy - tileSize * 0.52);
        ctx.stroke();

        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.moveTo(poleX, cy - tileSize * 0.52);
        ctx.lineTo(poleX + tileSize * 0.3, cy - tileSize * 0.42 + wave);
        ctx.lineTo(poleX, cy - tileSize * 0.30);
        ctx.closePath();
        ctx.fill();

        if (this.equippedSkill === 'S2') {
          ctx.strokeStyle = 'rgba(244, 114, 182, 0.55)';
          ctx.setLineDash([6, 5]);
          ctx.strokeRect(cx - tileSize * 1.5, cy - tileSize * 1.5, tileSize * 3, tileSize * 3);
        }
        ctx.restore();
      }
    });
  }
}
