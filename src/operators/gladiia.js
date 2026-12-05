import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Gladiia — 6★ Specialist (Hookmaster), Abyssal Hunter.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), HOK-X module at stage 3.
 *
 * Values marked PLACEHOLDER are not on the wiki page yet; tune them below.
 */

// Shift strength passed to CombatEngine.applyShift as `forceLevel`.
const FORCE = { SLIGHT: 1, MODERATE: 2, SIGNIFICANT: 3 };

// Base range: 4 tiles in front (unchanged from the old template, unverified).
const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }];

// S2 range: own tile + a 3x3 block starting one tile in front (from the wiki grid).
const S2_RANGE = [{ x: 0, y: 0 }];
for (let x = 1; x <= 3; x++) {
  for (let y = -1; y <= 1; y++) S2_RANGE.push({ x, y });
}

const S2_INTERVAL_BONUS = 0.5;       // PLACEHOLDER: wiki only says "Attack Interval increases"
const PULL_ARTS_PER_TILE = 0.15;     // PLACEHOLDER: HOK-X Arts damage (xATK) per tile pulled
const TORNADO_HALF_SIZE = 1.5;       // 3x3 tiles centered on the bound target
const TORNADO_PULL_INTERVAL = 1.5;   // seconds between tornado ticks
const TORNADO_SLOW_REFRESH = 0.25;   // SLOW (-50% speed) is refreshed while inside

export class Gladiia extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: DP cost -1 at P2/P4/P6, redeploy -10s at P3, talent boost at P5
    const cost = 16 - (potential >= 2 ? 1 : 0) - (potential >= 4 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'gladiia',
      name: 'Gladiia',
      class: 'SPECIALIST',
      archetype: 'HOOKMASTER', // dual-tile deploy, hitsAerial, single target
      tags: ['ABYSSAL_HUNTER'],
      // E2 Lv.1 (pot 0, no trust bonus)
      level: 'E2_LV1',
      cost,
      block: 2,
      hp: 1754,
      atk: 640,
      def: 281,
      res: 0,
      attackInterval: 1.8,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 70 : 80 },

      // HOK-X "Consul's Handmirror", stage 3 values.
      // Stage 1: HP +110, ATK +45, pull trait only.
      // Stage 2: HP +170, ATK +59, Waves of Ægir 3% HP/s, 28% less damage.
      modules: {
        HOK_X: {
          name: "HOK-X Consul's Handmirror",
          stats: { hp: 210, atk: 70 },
          moduleUpgrades: {
            wavesHealPct: 0.035,
            wavesReduction: 0.30,
            wavesAllEnemies: true, // module removes the Seaborn-only restriction
            pullArtsDamagePerTile: PULL_ARTS_PER_TILE
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Auto: stores up to 3 charges; each charge empowers one attack.
        S1: {
          spType: 'PER_SECOND', spCost: 5, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          maxCharges: 3, atkMult: 1.9, force: FORCE.MODERATE
        },
        // Manual: range expands, hits 2 enemies (blocked first), pulls them.
        S2: {
          spType: 'PER_SECOND', spCost: 28, initSp: 20, duration: 20, trigger: 'MANUAL', mastery: 1,
          atkMult: 1.6, force: FORCE.MODERATE,
          range: S2_RANGE // read by the skill range preview and by onSkillStart
        },
        // Manual: bind a far target, tornado slows/damages/pulls, final pull to Gladiia.
        S3: {
          spType: 'PER_SECOND', spCost: 38, initSp: 24, duration: 8, trigger: 'MANUAL', mastery: 1,
          atkMult: 1.1, force: FORCE.MODERATE
        }
      }
    });

    this.potential = potential;
    this.baseRange = BASE_RANGE;
    this.baseAttackInterval = this.attackInterval;

    // Waves of Ægir (E2). Module values were merged onto `this` by BaseOperator.
    this.wavesHealPct ??= 0.025;
    this.wavesReduction ??= 0.25;
    this.wavesAllEnemies ??= false;
    this.pullArtsDamagePerTile ??= 0;

    // Survival of the Fittest (E2): ATK x1.30 vs enemies with weight <= 3 (x1.36 at P5)
    this.fittestMult = potential >= 5 ? 1.36 : 1.3;

    this.s1Charges = 0;
  }

  // ───────────────────────── Helpers ─────────────────────────

  getFittestMult(enemy) {
    return (enemy.weight ?? 1) <= 3 ? this.fittestMult : 1.0;
  }

  strike(enemy, atkMult, damageType = 'PHYSICAL') {
    return CombatEngine.dealDamage(this, enemy, atkMult * this.getFittestMult(enemy), damageType);
  }

  // Pull toward a point; HOK-X deals Arts damage proportional to distance traveled.
  pull(enemy, point, force) {
    const bx = enemy.x;
    const by = enemy.y;
    if (!CombatEngine.applyShift(enemy, { x: point.x, y: point.y }, force)) return 0;
    const dist = Math.hypot(enemy.x - bx, enemy.y - by);
    if (this.pullArtsDamagePerTile > 0 && dist > 0 && !enemy.isDead) {
      this.strike(enemy, dist * this.pullArtsDamagePerTile, 'ARTS');
    }
    return dist;
  }

  resetSkillState() {
    this.range = this.baseRange;
    this.attackInterval = this.baseAttackInterval;
  }

  // ───────────────────────── Talents ─────────────────────────

  // Waves of Ægir (heal part): all deployed Abyssal Hunters regen % max HP / sec
  applyWavesHealing(dt) {
    for (const ally of CombatEngine.state.operators) {
      if (ally.isDead || !ally.tags?.includes('ABYSSAL_HUNTER')) continue;
      ally.hp = Math.min(ally.maxHp, ally.hp + ally.maxHp * this.wavesHealPct * dt);
    }
  }

  // Waves of Ægir (mitigation part): called via BaseOperator.takeDamage for every ally
  modifyAllyIncomingDamage(ally, amount, attacker, damageType) {
    if (!ally.tags?.includes('ABYSSAL_HUNTER')) return amount;
    if (damageType !== 'PHYSICAL' && damageType !== 'ARTS') return amount;
    if (!attacker || attacker.rank === undefined) return amount; // enemy sources only
    if (!this.wavesAllEnemies && attacker.race !== 'SEA_MONSTER') return amount;
    return amount * (1 - this.wavesReduction);
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    if (this.isDeployed && !this.isDead) this.applyWavesHealing(dt);

    const s1 = this.skills.S1;
    const chargesFull = this.equippedSkill === 'S1' && this.s1Charges >= s1.maxCharges;
    super.update(dt, stageEngine);
    // SP stops charging while all S1 charges are stored
    if (chargesFull) this.sp = 0;
  }

  onDeploy() {
    this.resetSkillState();
    this.s1Charges = 0;
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
  }

  onRetreat() {
    this.resetSkillState();
    this.s1Charges = 0;
  }

  onSkillStart() {
    if (this.equippedSkill === 'S1') {
      this.s1Charges = Math.min(this.skills.S1.maxCharges, this.s1Charges + 1);
    } else if (this.equippedSkill === 'S2') {
      this.range = this.skills.S2.range;
      this.attackInterval = this.baseAttackInterval + S2_INTERVAL_BONUS;
    } else if (this.equippedSkill === 'S3') {
      this.castTornado();
    }
  }

  onSkillEnd() {
    if (this.equippedSkill === 'S2') this.resetSkillState();
  }

  onAttack(primaryTarget) {
    // S2: 2 targets (blocked first), 160% ATK, pull
    if (this.equippedSkill === 'S2' && this.skillActive) {
      const cfg = this.skills.S2;
      CombatEngine.getEnemiesInRange(this, 2).forEach(enemy => {
        this.strike(enemy, cfg.atkMult, 'PHYSICAL');
        this.pull(enemy, this.position, cfg.force);
      });
      return;
    }

    // S1: spend a charge for 190% ATK + pull
    if (this.equippedSkill === 'S1' && this.s1Charges > 0) {
      const cfg = this.skills.S1;
      this.s1Charges -= 1;
      this.strike(primaryTarget, cfg.atkMult, 'PHYSICAL');
      this.pull(primaryTarget, this.position, cfg.force);
      return;
    }

    this.strike(primaryTarget, 1.0, this.damageType);
  }

  // ───────────────────────── S3: Shattered Maelstrom ─────────────────────────

  enemiesInTornado(center) {
    return CombatEngine.state.enemies.filter(e =>
      !e.isDead &&
      Math.abs(e.x - center.x) <= TORNADO_HALF_SIZE &&
      Math.abs(e.y - center.y) <= TORNADO_HALF_SIZE
    );
  }

  castTornado() {
    const cfg = this.skills.S3;

    // "Faraway target": the enemy in range furthest from Gladiia
    const candidates = CombatEngine.getEnemiesInRange(this);
    if (candidates.length === 0) return;
    const dist = e => CombatEngine.distance(this.x, this.y, e.x, e.y);
    candidates.sort((a, b) => dist(b) - dist(a));
    const target = candidates[0];

    const center = { x: Math.round(target.x), y: Math.round(target.y) };
    SkillEffectEngine.applyStatus(target, 'BIND', cfg.duration);

    let pullTimer = 0;
    let finished = false;

    SkillEffectEngine.spawnMapObject({
      x: center.x,
      y: center.y,
      duration: cfg.duration,
      onDraw: (ctx, tileSize, obj) => {
        const px = (center.x - 1) * tileSize;
        const py = (center.y - 1) * tileSize;
        ctx.fillStyle = 'rgba(34, 211, 238, 0.16)';
        ctx.fillRect(px, py, tileSize * 3, tileSize * 3);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 1, py + 1, tileSize * 3 - 2, tileSize * 3 - 2);
        ctx.setLineDash([8, 8]);
        ctx.lineDashOffset = -obj.elapsed * 40;
        ctx.beginPath();
        ctx.arc((center.x + 0.5) * tileSize, (center.y + 0.5) * tileSize, tileSize * 1.3, 0, Math.PI * 2);
        ctx.stroke();
      },
      onTick: (dt, self) => {
        if (finished) return;

        // Gladiia retreated or fell: the tornado collapses
        if (!this.isDeployed || this.isDead) {
          finished = true;
          self.duration = 0;
          return;
        }

        const inside = this.enemiesInTornado(center);
        inside.forEach(e => SkillEffectEngine.applyStatus(e, 'SLOW', TORNADO_SLOW_REFRESH));

        pullTimer += dt;
        if (pullTimer >= TORNADO_PULL_INTERVAL && self.elapsed < self.duration) {
          pullTimer -= TORNADO_PULL_INTERVAL;
          inside.forEach(e => {
            this.strike(e, cfg.atkMult, 'ARTS');
            this.pull(e, center, cfg.force);
          });
        }

        // Duration over: drag the target and nearby enemies toward Gladiia
        if (self.elapsed >= self.duration) {
          finished = true;
          const victims = new Set(inside);
          if (!target.isDead) victims.add(target);
          victims.forEach(e => this.pull(e, this.position, cfg.force));
        }
      }
    });
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);

    // S1 charge pips under the unit
    if (this.equippedSkill !== 'S1') return;
    const max = this.skills.S1.maxCharges;
    const size = tileSize * 0.1;
    const gap = size * 0.6;
    const totalW = max * size + (max - 1) * gap;
    const startX = (this.x + 0.5) * tileSize - totalW / 2;
    const y = (this.y + 0.5) * tileSize + tileSize * 0.34 + 4;

    ctx.save();
    for (let i = 0; i < max; i++) {
      ctx.fillStyle = i < this.s1Charges ? '#22d3ee' : '#0f172a';
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 1;
      ctx.fillRect(startX + i * (size + gap), y, size, size);
      ctx.strokeRect(startX + i * (size + gap), y, size, size);
    }
    ctx.restore();
  }
}
