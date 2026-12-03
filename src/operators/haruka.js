import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Haruka — 6★ Supporter (Abjurer), Higashi.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), BLS-Y module at stage 3.
 *
 * Wiki data used: stats, potentials, talents, S1/S2/S3 (M1 row), BLS-Y.
 * Values marked APPROX / PLACEHOLDER are not readable from the screenshots; tune them below.
 */

// APPROX: read from the wiki range diagram (E2). Local +x = forward.
const BASE_RANGE = [{ x: 0, y: -2 }, { x: 0, y: 2 }, { x: 1, y: 2 }];
for (let x = -1; x <= 2; x++) for (let y = -1; y <= 1; y++) BASE_RANGE.push({ x, y });

// APPROX: S3 "Attack Range expands" (diagram not readable) -> +1 column and two extra tiles.
const S3_RANGE = [...BASE_RANGE, { x: 3, y: -1 }, { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 1, y: -2 }];

const FOAM_SANCTUARY = 0.30;      // Fleeting Foam (E2): 30% Sanctuary
const BUBBLE_POP_DELAY = 0.5;     // bubble pops 0.5s after the holder is damaged
const TRAIT_HEAL_MULT = 0.75;     // skill-active attacks heal for 75% ATK
const S2_DAMAGE_RADIUS = 1.7;
const LEVITATE_TICK = 0.25;

export class Haruka extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP-1, P3 redeploy -6s, P4 ATK +25, P5 Soaring Fireworks +3%, P6 DP-1
    const cost = 13 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'haruka',
      name: 'Haruka',
      class: 'SUPPORTER',
      archetype: 'ABJURER',
      tags: ['HIGASHI'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1415,
      atk: 398 + (potential >= 4 ? 25 : 0),
      def: 142,
      res: 25,
      attackInterval: 1.6,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 64 : 70 },

      // BLS-Y "The Belated Memorial", stage 3.
      // S1: HP+130 ATK+30, trait hits/heals 2. S2: HP+175 ATK+40, 10% SP on pop. S3: HP+210 ATK+52, 20% SP on pop.
      modules: {
        BLS_Y: {
          name: 'BLS-Y The Belated Memorial',
          stats: { hp: 210, atk: 52 },
          moduleUpgrades: { attackTargetCount: 2, soaringSpChance: 0.20 }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Manual: ASPD +50, popping bubbles pass a bubble on to a neighbour.
        S1: { spType: 'PER_SECOND', spCost: 25, initSp: 11, duration: 20, trigger: 'MANUAL', mastery: 1, aspd: 50 },
        // Manual: heals deal Arts damage. First cast lasts 24s; from the 2nd cast: ATK +30%, unlimited.
        S2: {
          spType: 'PER_SECOND', spCost: 19, initSp: 0, duration: 24, trigger: 'MANUAL', mastery: 1,
          atkBonus: 0.30, dmgMult: 2.0, dmgTargets: 3, healTargetBonus: 1, foamTargetBonus: 1
        },
        // Manual: ATK +45%, interval -0.6s, bigger bubbles, Levitate attackers.
        S3: {
          spType: 'PER_SECOND', spCost: 60, initSp: 48, duration: 40, trigger: 'MANUAL', mastery: 1,
          atkBonus: 0.45, intervalReduction: 0.6, sanctuaryMult: 1.8, levitateSec: 4, levitateDps: 0.70
        }
      }
    });

    this.potential = potential;
    this.baseRange = BASE_RANGE;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;

    this.soaringSpChance ??= 0;
    this.soaringHeal = 0.25 + (potential >= 5 ? 0.03 : 0);

    this.foamTimer = 0;
    this.healTimer = 0;
    this.s2Casts = 0;
    this.hud = null;
    this.stageEngine = null;
  }

  // ───────────────────────── State helpers ─────────────────────────

  get s1Active() { return this.skillActive && this.equippedSkill === 'S1'; }
  get s2Active() { return this.skillActive && this.equippedSkill === 'S2'; }
  get s3Active() { return this.skillActive && this.equippedSkill === 'S3'; }

  isStunned() {
    return SkillEffectEngine.hasStatus(this, 'STUN') || SkillEffectEngine.hasStatus(this, 'FROZEN');
  }

  recomputeStats() {
    let atkMult = 1;
    let aspd = 0;
    let reduction = 0;
    if (this.s1Active) aspd = this.skills.S1.aspd;
    if (this.s2Active && this.s2Casts >= 2) atkMult += this.skills.S2.atkBonus;
    if (this.s3Active) {
      atkMult += this.skills.S3.atkBonus;
      reduction = this.skills.S3.intervalReduction;
    }
    this.atk = this.baseAtk * atkMult;
    this.attackInterval = Math.max(0.2, this.baseInterval - reduction) / (1 + aspd / 100);
  }

  healCount() {
    return (this.attackTargetCount || 1) + (this.s2Active ? this.skills.S2.healTargetBonus : 0);
  }

  // ───────────────────────── Healing (all heals funnel through here) ─────────────────────────

  // Heals `ally`; if S2 is active, converts the healed amount into Arts damage on nearby enemies.
  healAlly(ally, amount) {
    if (!ally || ally.isDead || ally.unhealableByAllies) return 0;
    const healed = Math.min(ally.maxHp - ally.hp, amount);
    if (healed <= 0) return 0;
    ally.hp += healed;

    if (ally !== this) {
      CombatEngine.spawnVisualEffect('LINE', {
        x1: this.x, y1: this.y, x2: ally.x, y2: ally.y, color: '#f9a8d4', duration: 0.16
      });
    }

    if (this.s2Active) {
      const cfg = this.skills.S2;
      const victims = CombatEngine.getEnemiesInRadius(ally.x, ally.y, S2_DAMAGE_RADIUS, true)
        .sort((a, b) => a.distanceToGoal - b.distanceToGoal)
        .slice(0, cfg.dmgTargets);
      for (const enemy of victims) {
        CombatEngine.dealFlatDamage(enemy, healed * cfg.dmgMult, 'ARTS');
        CombatEngine.spawnVisualEffect('LINE', {
          x1: ally.x, y1: ally.y, x2: enemy.x, y2: enemy.y, color: '#fbbf24', duration: 0.18
        });
      }
    }
    return healed;
  }

  // ───────────────────────── Bubbles ─────────────────────────

  myBubbleHolders() {
    return CombatEngine.state.operators.filter(op => op.bubble && op.bubble.owner === this);
  }

  clearBubbles() {
    for (const op of CombatEngine.state.operators) {
      if (op.bubble && op.bubble.owner === this) op.bubble = null;
    }
  }

  grantBubble(target) {
    if (!target || target.isDead || target.bubble) return false;
    // Healing scales with Haruka's ATK when the bubble is granted.
    target.bubble = { owner: this, atk: this.atk, pop: null };
    return true;
  }

  sanctuary() {
    const mult = this.s3Active ? this.skills.S3.sanctuaryMult : 1;
    return Math.min(0.95, FOAM_SANCTUARY * mult);
  }

  // Fleeting Foam: every attack interval, bubble the lowest-HP% un-bubbled ally in range.
  grantFoam() {
    const count = 1 + (this.s2Active ? this.skills.S2.foamTargetBonus : 0);
    const candidates = CombatEngine.state.operators
      .filter(op => !op.isDead && !op.bubble && CombatEngine.isTileInOperatorRange(this, op.x, op.y))
      .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
    candidates.slice(0, count).forEach(op => this.grantBubble(op));
  }

  // Aura hook (called through BaseOperator.takeDamage for every ally that takes damage).
  modifyAllyIncomingDamage(ally, amount, attacker) {
    const bubble = ally.bubble;
    if (!bubble || bubble.owner !== this || amount <= 0) return amount;
    const hostile = !attacker || attacker.rank !== undefined; // enemies / stage hazards only
    if (!hostile) return amount;

    if (bubble.pop === null) {
      bubble.pop = BUBBLE_POP_DELAY;
      if (attacker && this.s3Active) this.levitate(attacker);
    }
    return amount * (1 - this.sanctuary());
  }

  popBubble(holder) {
    const bubble = holder.bubble;
    holder.bubble = null;
    CombatEngine.spawnVisualEffect('RING', { x: holder.x, y: holder.y, radius: 0.6, color: '#7dd3fc', duration: 0.3 });

    // Soaring Fireworks: heal the unit at the bubble's former location.
    this.healAlly(holder, bubble.atk * this.soaringHeal);

    // BLS-Y: chance to recover 1 SP.
    if (this.soaringSpChance > 0 && !this.skillActive && Math.random() < this.soaringSpChance) {
      const skill = this.getEquippedSkillConfig();
      if (skill) this.sp = Math.min(skill.spCost, this.sp + 1);
    }

    // S1: pass a bubble to an un-bubbled ally within the 8 surrounding tiles.
    if (this.s1Active) {
      const neighbour = CombatEngine.state.operators
        .filter(op => op !== holder && !op.isDead && !op.bubble &&
          Math.abs(op.x - holder.x) <= 1.01 && Math.abs(op.y - holder.y) <= 1.01)
        .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
      if (neighbour) this.grantBubble(neighbour);
    }
  }

  // ───────────────────────── S3: Levitate ─────────────────────────

  levitate(enemy) {
    const cfg = this.skills.S3;
    if (!enemy || enemy.isDead || SkillEffectEngine.hasStatus(enemy, 'LEVITATE')) return;
    SkillEffectEngine.applyStatus(enemy, 'LEVITATE', cfg.levitateSec);
    SkillEffectEngine.applyStatus(enemy, 'STUN', cfg.levitateSec); // lifted units cannot act (bosses are immune to STUN)

    const dps = this.atk * cfg.levitateDps;
    let acc = 0;
    SkillEffectEngine.spawnMapObject({
      duration: cfg.levitateSec,
      onTick: (dt, obj) => {
        if (enemy.isDead) { obj.duration = 0; return; }
        acc += dt;
        while (acc >= LEVITATE_TICK) {
          acc -= LEVITATE_TICK;
          CombatEngine.dealFlatDamage(enemy, dps * LEVITATE_TICK, 'ARTS');
        }
      },
      onDraw: (ctx, tileSize, obj) => {
        if (enemy.isDead) return;
        const lift = Math.sin(Math.min(1, obj.elapsed * 4) * Math.PI / 2) * tileSize * 0.18;
        const cx = (enemy.x + 0.5) * tileSize;
        const cy = (enemy.y + 0.5) * tileSize - lift;
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, tileSize * 0.34, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    this.recomputeStats();

    // Pop timers / cleanup of bubbles whose holder left the map
    for (const holder of this.myBubbleHolders()) {
      if (holder.isDead || holder.isDeployed === false) { holder.bubble = null; continue; }
      if (holder.bubble.pop !== null) {
        holder.bubble.pop -= dt;
        if (holder.bubble.pop <= 0) this.popBubble(holder);
      }
    }

    if (!this.isStunned()) {
      const aspdMult = SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0;

      // Fleeting Foam ticks every attack interval, skill or not
      this.foamTimer -= dt * aspdMult;
      if (this.foamTimer <= 0) {
        this.grantFoam();
        this.foamTimer = this.attackInterval;
      }

      // While a skill is active attacks become heals: run our own rhythm
      if (this.skillActive) {
        this.attackTimer = 1e6;
        this.healTimer -= dt * aspdMult;
        if (this.healTimer <= 0) {
          const targets = CombatEngine.getHealTargetsInRange(this, this.healCount());
          if (targets.length > 0) {
            this.healTimer = this.attackInterval;
            targets.forEach(ally => this.healAlly(ally, this.atk * TRAIT_HEAL_MULT));
          } else {
            this.healTimer = 0;
          }
        }
      }
    }

    super.update(dt, stageEngine);
  }

  resetState() {
    this.range = this.baseRange;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
    this.foamTimer = 0;
    this.healTimer = 0;
    this.clearBubbles();
    if (this.hud) { this.hud.duration = 0; this.hud = null; }
  }

  onDeploy() {
    this.resetState();
    this.s2Casts = 0;
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
    this.spawnHud();
  }

  onRetreat() {
    this.resetState();
  }

  onSkillStart() {
    if (this.equippedSkill === 'S2') {
      this.s2Casts += 1;
      if (this.s2Casts >= 2) this.skillTimer = 1e9; // unlimited from the second activation
    } else if (this.equippedSkill === 'S3') {
      this.range = S3_RANGE;
    }
    this.healTimer = 0;
  }

  onSkillEnd() {
    this.range = this.baseRange;
    this.attackTimer = 0;
    this.healTimer = 0;
  }

  // ───────────────────────── Drawing ─────────────────────────

  // Bubble rings are drawn from a persistent map object so they sit above the units.
  spawnHud() {
    SkillEffectEngine.spawnMapObject({
      duration: 1e9,
      onDraw: (ctx, tileSize) => {
        const t = performance.now() / 1000;
        for (const op of this.myBubbleHolders()) {
          const cx = (op.x + 0.5) * tileSize;
          const cy = (op.y + 0.5) * tileSize;
          const popping = op.bubble.pop !== null;
          const flicker = popping ? 0.4 + 0.4 * Math.abs(Math.sin(t * 30)) : 0.85;
          ctx.globalAlpha = flicker;
          ctx.fillStyle = 'rgba(125, 211, 252, 0.18)';
          ctx.strokeStyle = this.s3Active ? '#38bdf8' : '#7dd3fc';
          ctx.lineWidth = this.s3Active ? 3 : 2;
          ctx.beginPath();
          ctx.arc(cx, cy, tileSize * 0.46, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    });
    this.hud = SkillEffectEngine.mapObjects[SkillEffectEngine.mapObjects.length - 1];
  }

  draw(ctx, tileSize, isSelected = false) {
    // Unlimited S2 uses a huge timer; clamp it so the SP bar doesn't overflow.
    const skill = this.getEquippedSkillConfig();
    const saved = this.skillTimer;
    if (skill && this.skillTimer > (skill.duration || 0)) this.skillTimer = skill.duration;
    super.draw(ctx, tileSize, isSelected);
    this.skillTimer = saved;
  }
}
