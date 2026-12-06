import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Haruka — 6★ Supporter (Abjurer), Higashi.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), BLS-Y module at stage 3.
 *
 * Trait: Arts damage; while ANY skill is active, attacks heal allies instead (75% ATK).
 * Fleeting Foam: every attack interval, bubbles (Sanctuary = % damage reduction) are
 *   granted to the lowest-HP% unbubbled allies in range. A bubble pops 0.5s after the
 *   holder takes >= 1 damage from an enemy.
 * Soaring Fireworks: a popped bubble heals its holder for 25% (28% at P5) of the ATK
 *   Haruka had when the bubble was granted.
 *
 * All custom behavior is local to this file (no engine edits besides the global
 * LEVITATE status). Because trait heals are 75% ATK and Foam/bubbles run on the same
 * rhythm as attacks, Haruka runs her OWN attack loop (BaseOperator's loop is parked
 * with attackTimer = 1e6, see update()).
 *
 * ASSUMPTIONS (tune below):
 *  - RANGE_E2 / RANGE_S3 shapes: the wiki grid text is ambiguous about the two
 *    protruding 2-tile rows; they are placed at x = 0..1 here.
 *  - Sanctuary = % reduction of damage from enemy sources only (stage hazards with no
 *    attacker are not reduced and do not pop bubbles).
 *  - S2 "from second activation" resets every deployment.
 *  - S2 Arts damage is centered on the healed ally (radius 1.7, nearest 3 enemies).
 */

// Local +x = forward. Blue (Haruka) tile is (0,0).
const RANGE_E2 = [];
for (let y = -1; y <= 1; y++) for (let x = -1; x <= 2; x++) RANGE_E2.push({ x, y });
RANGE_E2.push({ x: 0, y: -2 }, { x: 1, y: -2 }, { x: 0, y: 2 }, { x: 1, y: 2 });

// S3 "Attack Range expands": 5-wide middle band + 4-wide top/bottom rows.
const RANGE_S3 = [];
for (let y = -1; y <= 1; y++) for (let x = -1; x <= 3; x++) RANGE_S3.push({ x, y });
for (let x = -1; x <= 2; x++) RANGE_S3.push({ x, y: -2 }, { x, y: 2 });

const FOAM_SANCTUARY = 0.30;   // E2 Fleeting Foam
const POP_DELAY = 0.5;         // seconds between lethal-enough hit and pop
const TRAIT_HEAL_MULT = 0.75;  // trait: heal = 75% ATK while a skill is active

export class Haruka extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP-1, P3 redeploy -6s, P4 ATK +25, P5 Soaring Fireworks 28%, P6 DP-1
    const cost = 13 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'haruka',
      name: 'Haruka',
      class: 'SUPPORTER',
      archetype: 'ABJURER', // Arts damage, hits aerial (heal mode is handled locally)
      tags: ['HIGASHI'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1415,
      atk: 398 + (potential >= 4 ? 25 : 0),
      def: 142,
      res: 25,
      attackInterval: 1.6,
      range: RANGE_E2,
      traitOverrides: { redeployTime: potential >= 3 ? 64 : 70 },

      // BLS-Y "The Belated Memorial", stage 3 values.
      // Stage 1: HP +130, ATK +30, trait hits/heals 2 targets.
      // Stage 2: HP +175, ATK +40, Soaring Fireworks 10% chance to give 1 SP.
      modules: {
        BLS_Y: {
          name: 'BLS-Y The Belated Memorial',
          stats: { hp: 210, atk: 52 },
          moduleUpgrades: {
            attackTargetCount: 2, // trait: 2 targets (attack and heal)
            spRecoverChance: 0.20 // Soaring Fireworks: chance to give the healed unit 1 SP
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Manual, +50 ASPD; popped bubbles pass a new bubble to an adjacent unbubbled ally.
        S1: {
          name: 'Feathers in the Night',
          spType: 'PER_SECOND', spCost: 25, initSp: 11, duration: 20, trigger: 'MANUAL', mastery: 1,
          aspd: 50
        },
        // Manual. First activation: 24s. From the 2nd activation: unlimited (toggle) + ATK +30%.
        // Heals also deal 200% of the healed amount as Arts damage to 3 enemies (radius 1.7).
        // Healing targets +1, Fleeting Foam targets +1.
        S2: {
          name: 'Glade of the Fireflies',
          spType: 'PER_SECOND', spCost: 19, initSp: 0, duration: 24, trigger: 'MANUAL', toggle: true, mastery: 1,
          firstDuration: 24, atkBonus: 0.30,
          damageMult: 2.0, damageTargets: 3, damageRadius: 1.7,
          extraHealTargets: 1, extraFoamTargets: 1
        },
        // Manual, 40s. ATK +45%, range expands, interval -0.6s, Sanctuary x1.8,
        // enemies hitting a bubble are Levitated 4s and take 70% ATK Arts damage / sec.
        S3: {
          name: 'The Fins of Summer',
          spType: 'PER_SECOND', spCost: 60, initSp: 48, duration: 40, trigger: 'MANUAL', mastery: 1,
          atkBonus: 0.45, intervalReduction: 0.6, sanctuaryMult: 1.8,
          levitateDuration: 4, levitateDps: 0.70,
          range: RANGE_S3 // used by the skill range preview
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;
    this.baseRange = RANGE_E2;

    // Module values are merged onto `this` by BaseOperator; give defaults for no module.
    this.spRecoverChance ??= 0;
    if (typeof this.attackTargetCount !== 'number') this.attackTargetCount = 1;
    this.fireworksPct = potential >= 5 ? 0.28 : 0.25;

    this.fxGen = 0;
    this.localClock = 0;
    this.stageClockAlive = false;
    this.resetRuntime();
  }

  // ───────────────────────── State helpers ─────────────────────────

  resetRuntime() {
    this.bubbles = new Map();        // ally -> { pct, atk, popAt: null | game-clock time }
    this.levitateDots = new Map();   // enemy -> Arts damage per second
    this.rhythmTimer = 0;
    this.s2Used = false;             // true once the first S2 activation has ended
    if (this.skills?.S2) this.skills.S2.duration = this.skills.S2.firstDuration;
    this.range = this.baseRange;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
  }

  // Game-time clock used for the bubble pop deadline. Prefers the stage's own clock so the
  // delay does not depend on how many times / with what dt update() gets called.
  // The stage clock is only trusted once it has been seen to advance; otherwise the
  // operator's own accumulated clock is used.
  now() {
    const e = this.stageEngine?.elapsed;
    return this.stageClockAlive && Number.isFinite(e) ? e : this.localClock;
  }

  isSkill(name) {
    return this.equippedSkill === name && this.skillActive;
  }

  sanctuaryMult() {
    return this.isSkill('S3') ? this.skills.S3.sanctuaryMult : 1;
  }

  static lowestHpPct(list) {
    return [...list].sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
  }

  // ───────────────────────── Dynamic stats ─────────────────────────

  recomputeStats() {
    let atkMult = 1;
    if (this.isSkill('S3')) atkMult += this.skills.S3.atkBonus;
    if (this.isSkill('S2') && this.s2Used) atkMult += this.skills.S2.atkBonus;
    this.atk = this.baseAtk * atkMult;

    let interval = this.baseInterval;
    if (this.isSkill('S3')) interval -= this.skills.S3.intervalReduction;
    const aspd = this.isSkill('S1') ? this.skills.S1.aspd : 0;
    this.attackInterval = Math.max(0.1, interval) * 100 / (100 + aspd);
  }

  // ───────────────────────── Bubbles (Fleeting Foam) ─────────────────────────

  addBubble(ally) {
    this.bubbles.set(ally, { pct: FOAM_SANCTUARY, atk: this.atk, popAt: null });
    CombatEngine.spawnVisualEffect('LINE', {
      x1: this.x, y1: this.y, x2: ally.x, y2: ally.y, color: '#7dd3fc', duration: 0.2
    });
  }

  // Every attack interval: lowest-HP% unbubbled allies in range gain a bubble.
  grantFoam() {
    const count = 1 + (this.isSkill('S2') ? this.skills.S2.extraFoamTargets : 0);
    const candidates = CombatEngine.state.operators.filter(a =>
      !a.isDead && a.isDeployed && !this.bubbles.has(a) &&
      CombatEngine.isTileInOperatorRange(this, a.x, a.y)
    );
    const picks = Haruka.lowestHpPct(candidates).slice(0, count);
    picks.forEach(a => this.addBubble(a));
    return picks.length > 0;
  }

  tickBubbles(dt) {
    for (const [ally, b] of [...this.bubbles]) {
      if (ally.isDead || !ally.isDeployed) { this.bubbles.delete(ally); continue; }
      if (b.popAt !== null && this.now() >= b.popAt) this.popBubble(ally, b);
    }
  }

  // Soaring Fireworks (+ S1 pass-on, + module SP chance)
  popBubble(ally, bubble) {
    this.bubbles.delete(ally);
    CombatEngine.spawnVisualEffect('RING', {
      x: ally.x, y: ally.y, radius: 0.7, color: '#fde68a', duration: 0.35
    });

    this.healAlly(ally, bubble.atk * this.fireworksPct);

    if (this.spRecoverChance > 0 && Math.random() < this.spRecoverChance) {
      const sk = ally.getEquippedSkillConfig?.();
      if (sk && sk.spCost > 0 && !ally.skillActive) ally.sp = Math.min(sk.spCost, ally.sp + 1);
    }

    // S1: an unbubbled ally in the 8 surrounding tiles of the popped unit gains a bubble
    if (this.isSkill('S1')) {
      const near = CombatEngine.state.operators.filter(a =>
        a !== ally && !a.isDead && a.isDeployed && !this.bubbles.has(a) &&
        Math.abs(Math.round(a.x) - Math.round(ally.x)) <= 1 &&
        Math.abs(Math.round(a.y) - Math.round(ally.y)) <= 1
      );
      const pick = Haruka.lowestHpPct(near)[0];
      if (pick) this.addBubble(pick);
    }
  }

  // Sanctuary mitigation + pop trigger + S3 levitate. Called for every ally hit.
  modifyAllyIncomingDamage(ally, amount, attacker) {
    if (!this.isDeployed || this.isDead) return amount;
    const bubble = this.bubbles.get(ally);
    if (!bubble) return amount;
    if (!attacker || attacker.rank === undefined) return amount; // enemy sources only

    const reduction = Math.min(0.95, bubble.pct * this.sanctuaryMult());
    const reduced = amount * (1 - reduction);

    if (reduced >= 1) {
      if (bubble.popAt === null) bubble.popAt = this.now() + POP_DELAY;
      this.tryLevitate(attacker);
    }
    return reduced;
  }

  // S3: enemies that attack a bubble are Levitated and take Arts damage per second.
  tryLevitate(enemy) {
    if (!this.isSkill('S3')) return;
    const cfg = this.skills.S3;
    SkillEffectEngine.applyStatus(enemy, 'LEVITATE', cfg.levitateDuration);
    // Bosses are immune (status not applied) -> no damage over time either.
    if (SkillEffectEngine.hasStatus(enemy, 'LEVITATE')) {
      this.levitateDots.set(enemy, cfg.levitateDps * this.atk);
    }
  }

  tickLevitateDots(dt) {
    for (const [enemy, dps] of this.levitateDots) {
      if (enemy.isDead || !SkillEffectEngine.hasStatus(enemy, 'LEVITATE')) {
        this.levitateDots.delete(enemy);
        continue;
      }
      const dmg = CombatEngine.computeDamage(dps * dt, enemy, 'ARTS');
      enemy.takeDamage(dmg, this, 'ARTS');
    }
  }

  // ───────────────────────── Healing & attacking ─────────────────────────

  // Own heal path: needs raw amounts (75% ATK, or a snapshotted ATK for bubbles).
  healAlly(ally, amount) {
    if (!ally || ally.isDead || ally.unhealableByAllies) return 0;
    const healed = Math.max(0, Math.min(ally.maxHp - ally.hp, amount));
    if (healed <= 0) return 0;
    ally.hp += healed;
    CombatEngine.spawnVisualEffect('LINE', {
      x1: this.x, y1: this.y, x2: ally.x, y2: ally.y, color: '#f472b6', duration: 0.16
    });
    this.onHealed(ally, healed);
    return healed;
  }

  // S2: every heal from Haruka (trait and Soaring Fireworks) also hurts nearby enemies.
  onHealed(ally, healed) {
    if (!this.isSkill('S2')) return;
    const cfg = this.skills.S2;
    const raw = healed * cfg.damageMult;
    const targets = CombatEngine
      .getEnemiesInRadius(ally.x, ally.y, cfg.damageRadius, true) // can hit aerial
      .sort((a, b) =>
        CombatEngine.distance(ally.x, ally.y, a.x, a.y) -
        CombatEngine.distance(ally.x, ally.y, b.x, b.y))
      .slice(0, cfg.damageTargets);

    for (const enemy of targets) {
      if (enemy.isDead || enemy.isInvulnerable) continue;
      enemy.takeDamage(CombatEngine.computeDamage(raw, enemy, 'ARTS'), this, 'ARTS');
      CombatEngine.spawnVisualEffect('LINE', {
        x1: ally.x, y1: ally.y, x2: enemy.x, y2: enemy.y, color: '#c084fc', duration: 0.2
      });
    }
  }

  // Trait while a skill is active: heal N allies for 75% ATK (lowest HP% first).
  healPulse() {
    const count = this.attackTargetCount + (this.isSkill('S2') ? this.skills.S2.extraHealTargets : 0);
    const allies = CombatEngine.getHealTargetsInRange(this, count);
    allies.forEach(a => this.healAlly(a, this.atk * TRAIT_HEAL_MULT));
    return allies.length > 0;
  }

  // Trait with no skill: Arts damage to N enemies (blocked first, then nearest goal).
  artsStrike() {
    const enemies = CombatEngine.getEnemiesInRange(this, this.attackTargetCount);
    enemies.forEach(e => CombatEngine.dealDamage(this, e, 1.0, 'ARTS'));
    return enemies.length > 0;
  }

  tickRhythm(dt) {
    if (SkillEffectEngine.hasStatus(this, 'STUN') || SkillEffectEngine.hasStatus(this, 'FROZEN')) return;
    const aspdMult = SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0;
    this.rhythmTimer -= dt * aspdMult;
    if (this.rhythmTimer > 0) return;

    const foamed = this.grantFoam();
    const acted = this.skillActive ? this.healPulse() : this.artsStrike();
    this.rhythmTimer = (foamed || acted) ? this.attackInterval : 0;
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    this.localClock += dt;
    const e = stageEngine?.elapsed;
    if (Number.isFinite(e)) {
      if (this.lastStageElapsed !== undefined && e !== this.lastStageElapsed) this.stageClockAlive = true;
      this.lastStageElapsed = e;
    }
    this.recomputeStats();
    this.attackTimer = 1e6; // park BaseOperator's loop; tickRhythm() replaces it

    super.update(dt, stageEngine);
    if (!this.isDeployed || this.isDead) return;

    this.tickBubbles(dt);
    this.tickLevitateDots(dt);
    this.tickRhythm(dt);
  }

  spawnBubbleLayer() {
    const gen = ++this.fxGen;
    SkillEffectEngine.spawnMapObject({
      duration: 1e9,
      onTick: (dt, self) => {
        if (gen !== this.fxGen || !this.isDeployed || this.isDead) self.duration = 0;
      },
      onDraw: (ctx, tileSize, obj) => {
        for (const [ally, b] of this.bubbles) {
          const cx = (ally.x + 0.5) * tileSize;
          const cy = (ally.y + 0.5) * tileSize;
          const r = tileSize * 0.46;
          const blink = b.popAt !== null ? 0.45 + 0.55 * Math.abs(Math.sin(obj.elapsed * 30)) : 1;
          ctx.globalAlpha = blink;
          ctx.fillStyle = 'rgba(125, 211, 252, 0.16)';
          ctx.strokeStyle = '#7dd3fc';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)'; // little highlight
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.72, Math.PI * 1.15, Math.PI * 1.45);
          ctx.stroke();
        }
      }
    });
  }

  onDeploy() {
    this.resetRuntime();
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
    this.spawnBubbleLayer();
  }

  onRetreat() {
    this.resetRuntime();
    this.fxGen += 1; // collapses the bubble layer
  }

  onSkillStart() {
    if (this.equippedSkill === 'S3') this.range = RANGE_S3;
  }

  onSkillEnd() {
    this.range = this.baseRange;
    if (this.equippedSkill === 'S2') {
      // Next activation is unlimited and empowered
      this.s2Used = true;
      this.skills.S2.duration = 1e9;
    }
  }
}
