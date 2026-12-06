import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Passenger — 6★ Caster (Chain Caster), Sargon.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), CHA-X / CHA-Y modules at stage 3.
 *
 * Skills (numbers are the rank-8 / M1 row of the wiki):
 *   S1 Touch of Static  — AUTO. Next attack ATK 220%, jumps between 4 enemies, Slow 1.5 s.
 *   S2 Focus Command    — MANUAL, 32 s. Range +1 tile, ATK +25%, attack interval -40%, up to 5 jumps.
 *   S3 Glorious Shards  — MANUAL, instant, stores 2 charges. A 4 s lightning storm on the
 *                         highest-HP enemy; 135% ATK to a random enemy inside it every 0.5 s.
 *
 * Stored charges are NOT supported by SkillEffectEngine, so S3 keeps its own SP bank
 * (this.spBank / this.charges) and mirrors it into this.sp every frame: sp === spCost while at
 * least one charge is stored, which is what makes the ACTIVATE button available.
 *
 * Values marked PLACEHOLDER are not on the wiki page; tune them below.
 */

// ───────────────────────── Range (wiki grids, E2) ─────────────────────────
// Local coordinates: +x = forward, y = sideways. E2 = 3 columns x 3 rows, plus 1 extra tile in the middle row.
const BASE_RANGE = [];
for (let y = -1; y <= 1; y++) {
  for (let x = 0; x <= 2; x++) BASE_RANGE.push({ x, y });
}
BASE_RANGE.push({ x: 3, y: 0 });
// Focus Command: Attack Range +1 tile (PLACEHOLDER: one extra column).
const FOCUS_RANGE = [];
for (let y = -1; y <= 1; y++) {
  for (let x = 0; x <= 3; x++) FOCUS_RANGE.push({ x, y });
}
FOCUS_RANGE.push({ x: 4, y: 0 });

// ───────────────────────── Tunables ─────────────────────────
const JUMP_RANGE = 1.8;          // PLACEHOLDER: max distance (tiles) a chain can hop to the next enemy
const LONE_RADIUS = 4;           // Lone Soldier: "no enemies in the surrounding 4 tiles"
const STORM_SEEK_RADIUS = 5;     // PLACEHOLDER: "wide range" used to pick the highest-HP target
const STORM_RADIUS = 2.0;        // PLACEHOLDER: storm footprint (diamond on the wiki, approximated as a circle)
const STORM_DURATION = 4;
const STORM_TICK_INTERVAL = 0.5;
const STORM_TICKS = 8;           // 4 s / 0.5 s

const C_VIOLET = '#c084fc';
const C_CYAN = '#67e8f9';
const C_WHITE = '#ffffff';

const px = (v, ts) => (v + 0.5) * ts;
const clamp01 = v => Math.max(0, Math.min(1, v));

// ───────────────────────── Visual effects ─────────────────────────
// Jagged lightning bolt between two tile positions.
function boltFx(a, b, { delay = 0, color = C_CYAN, duration = 0.2, kinks = 5, jitter = 0.35 } = {}) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const pts = [];
  for (let i = 0; i <= kinks; i++) {
    const t = i / kinks;
    const off = i === 0 || i === kinks ? 0 : (Math.random() - 0.5) * jitter;
    pts.push({ x: a.x + dx * t + nx * off, y: a.y + dy * t + ny * off });
  }
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      if (obj.elapsed < delay) return;
      const p = clamp01((obj.elapsed - delay) / duration);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const trace = () => {
        ctx.beginPath();
        pts.forEach((pt, i) => (i === 0 ? ctx.moveTo(px(pt.x, ts), px(pt.y, ts)) : ctx.lineTo(px(pt.x, ts), px(pt.y, ts))));
        ctx.stroke();
      };
      ctx.globalAlpha = 0.45 * (1 - p);
      ctx.strokeStyle = color;
      ctx.lineWidth = 6;
      trace();
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = C_WHITE;
      ctx.lineWidth = 1.8;
      trace();
      ctx.restore();
    }
  });
}

// Expanding ring + faint fill.
function ringFx(x, y, radius, color, duration = 0.35) {
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw: (ctx, ts, obj) => {
      const p = clamp01(obj.elapsed / duration);
      ctx.save();
      ctx.globalAlpha = 0.18 * (1 - p);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px(x, ts), px(y, ts), radius * ts * (0.3 + 0.7 * p), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }
  });
}

export class Passenger extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: DP -1 at P2/P5, Lone Soldier +2% at P3, ATK +32 at P4, Mechanism Analysis +5% at P6
    const cost = 33 - (potential >= 2 ? 1 : 0) - (potential >= 5 ? 1 : 0);

    super({
      id: 'passenger',
      name: 'Passenger',
      class: 'CASTER',
      archetype: 'CHAIN_CASTER',
      tags: ['SARGON'],
      // E2 Lv.1 (pot 0, no trust bonus)
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1215,
      atk: 571 + (potential >= 4 ? 32 : 0),
      def: 116,
      res: 20,
      attackInterval: 2.3,
      range: BASE_RANGE,

      modules: {
        // CHA-X "Electromagnetic Regulator", stage 3: ATK +90, ASPD +5.
        // Trait: 4 targets, each jump deals 10% less damage, Slow 0.8 s.
        // Lone Soldier also grants +0.25 SP/s.
        CHA_X: {
          name: 'CHA-X Electromagnetic Regulator',
          stats: { atk: 90 },
          moduleUpgrades: {
            aspdBonus: 5,
            jumpFalloff: 0.10,
            slowDur: 0.8,
            loneSpRate: 0.25
          }
        },
        // CHA-Y "Gold of Crowns", stage 3: HP +60, ATK +100.
        // Trait: 4 targets, jumps lose no damage, Slow 0.5 s.
        // Mechanism Analysis: 28% for 4 s against enemies at 70% HP or more.
        CHA_Y: {
          name: 'CHA-Y Gold of Crowns',
          stats: { hp: 60, atk: 100 },
          moduleUpgrades: {
            jumpFalloff: 0,
            slowDur: 0.5,
            mechThreshold: 0.7,
            mechBonus: 0.28,
            mechDuration: 4,
            mechInclusive: true
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8. All three recover SP automatically (per second).
      skills: {
        S1: {
          name: 'Touch of Static',
          spType: 'PER_SECOND', spCost: 6, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          atkMult: 2.2, jumps: 4, slowDur: 1.5
        },
        S2: {
          name: 'Focus Command',
          spType: 'PER_SECOND', spCost: 43, initSp: 17, duration: 32, trigger: 'MANUAL', mastery: 1,
          atkBonus: 0.25, intervalCut: 0.4, jumps: 5,
          range: FOCUS_RANGE // used by the skill range preview
        },
        S3: {
          name: 'Glorious Shards',
          spType: 'PER_SECOND', spCost: 33, initSp: 0, duration: 0, trigger: 'MANUAL', mastery: 1,
          tickMult: 1.35, maxCharges: 2
        }
      }
    });

    this.potential = potential;
    this.baseRange = BASE_RANGE;
    this.baseAtk = this.atk;                 // includes P4 and module ATK
    this.baseInterval = this.attackInterval;

    // Trait (E2): 4 targets, each jump 15% weaker, Slow 0.5 s. Modules override via moduleUpgrades.
    this.maxJumps ??= 4;
    this.jumpFalloff ??= 0.15;
    this.slowDur ??= 0.5;
    this.aspdBonus ??= 0;

    // Lone Soldier (E2): ATK +8% (+10% at P3) with no enemies within 4 tiles. CHA-X adds SP rate.
    this.loneAtk = potential >= 3 ? 0.10 : 0.08;
    this.loneSpRate ??= 0;

    // Mechanism Analysis (E2): +20% damage for 3 s against enemies above 80% HP (+5% at P6).
    this.mechThreshold ??= 0.8;
    this.mechBonus ??= 0.20;
    this.mechDuration ??= 3;
    this.mechInclusive ??= false;
    if (potential >= 6) this.mechBonus += 0.05;

    this.clock = 0;
    this.fxTime = 0;
    this.lone = false;
    this.empowered = false;                  // S1: next attack is the empowered one
    this.charges = 0;                        // S3 stored charges
    this.spBank = 0;                         // S3 SP progress towards the next charge
    this.marks = new Map();                  // enemy -> clock time Mechanism Analysis runs out
    this.storms = [];                        // live S3 storm handles { cancelled }
  }

  // ───────────────────────── Helpers ─────────────────────────

  isChargeSkill() {
    return this.equippedSkill === 'S3';
  }

  // Enemy HP fraction. Falls back to 1 when the enemy exposes no max HP (see notes).
  hpRatio(enemy) {
    const max = enemy.maxHp ?? enemy.maxHP ?? enemy.baseHp;
    if (!max) return 1;
    return enemy.hp / max;
  }

  isLone() {
    if (!this.isDeployed) return false;
    // "Hostile devices are not treated as enemies" -> ignore anything flagged isDevice.
    return !CombatEngine
      .getEnemiesInRadius(this.x, this.y, LONE_RADIUS, true)
      .some(e => !e.isDevice);
  }

  // ATK / ASPD / range are recomputed from base values every frame.
  refreshStats() {
    const cfg = this.getEquippedSkillConfig();
    const focus = this.skillActive && this.equippedSkill === 'S2';

    let bonus = 0;
    if (focus) bonus += cfg.atkBonus;
    if (this.lone) bonus += this.loneAtk;
    this.atk = this.baseAtk * (1 + bonus);

    let interval = this.baseInterval;
    if (focus) interval *= 1 - cfg.intervalCut;
    this.attackInterval = interval / (1 + this.aspdBonus / 100);

    this.range = focus ? FOCUS_RANGE : this.baseRange;
  }

  resetState() {
    this.skillActive = false;
    this.skillTimer = 0;
    this.attackTimer = 0;
    this.empowered = false;
    this.range = this.baseRange;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval / (1 + this.aspdBonus / 100);
    this.marks.clear();
    for (const s of this.storms) s.cancelled = true;
    this.storms = [];
  }

  // Every damage call goes through here (CombatEngine.dealDamage would draw a straight hit line).
  // Applies Mechanism Analysis. `atk` is the value snapshotted when the attack was fired.
  strike(enemy, atkMult, damageType = 'ARTS', atk = this.atk) {
    if (!enemy || enemy.isDead || enemy.isInvulnerable) return 0;

    let bonus = 0;
    const ratio = this.hpRatio(enemy);
    const high = this.mechInclusive ? ratio >= this.mechThreshold - 1e-9 : ratio > this.mechThreshold;
    if (high) {
      this.marks.set(enemy, this.clock + this.mechDuration);
      bonus = this.mechBonus;
    } else {
      const until = this.marks.get(enemy);
      if (until !== undefined && until > this.clock) bonus = this.mechBonus;
    }

    const dmg = CombatEngine.computeDamage(atk * atkMult * (1 + bonus), enemy, damageType);
    enemy.takeDamage(dmg, this, damageType);
    return dmg;
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.clock += dt;
    this.fxTime += dt;
    const live = this.isDeployed && !this.isDead;

    if (live) {
      this.lone = this.isLone();
      this.refreshStats();

      // CHA-X Lone Soldier: extra SP/s for the engine-managed skills (S3 uses its own bank).
      const cfg = this.getEquippedSkillConfig();
      if (this.lone && this.loneSpRate > 0 && cfg && cfg.spCost > 0 &&
          !this.isChargeSkill() && !this.skillActive) {
        this.sp = Math.min(cfg.spCost, this.sp + dt * this.loneSpRate);
      }
    }

    super.update(dt, stageEngine);

    if (live) this.tickCharges(dt);
    if (this.marks.size > 24) {
      for (const [e, until] of this.marks) if (e.isDead || until <= this.clock) this.marks.delete(e);
    }
  }

  // S3 stores up to 2 charges. SP keeps charging while a charge is stored.
  tickCharges(dt) {
    if (!this.isChargeSkill()) return;
    const cfg = this.skills.S3;
    if (this.charges < cfg.maxCharges) {
      this.spBank += dt * (1 + (this.lone ? this.loneSpRate : 0));
      while (this.spBank >= cfg.spCost && this.charges < cfg.maxCharges) {
        this.charges++;
        this.spBank -= cfg.spCost;
      }
      if (this.charges >= cfg.maxCharges) this.spBank = 0;
    }
    this.sp = this.charges > 0 ? cfg.spCost : this.spBank;
  }

  onDeploy() {
    this.resetState();
    const cfg = this.getEquippedSkillConfig();
    this.lone = false;
    if (this.isChargeSkill()) {
      this.charges = Math.min(cfg.maxCharges, Math.floor((cfg.initSp ?? 0) / cfg.spCost));
      this.spBank = this.charges >= cfg.maxCharges ? 0 : (cfg.initSp ?? 0) - this.charges * cfg.spCost;
      this.sp = this.charges > 0 ? cfg.spCost : this.spBank;
    } else {
      this.sp = cfg?.initSp ?? 0;
    }
  }

  onRetreat() {
    this.resetState();
  }

  onSkillStart() {
    const cfg = this.getEquippedSkillConfig();
    this.refreshStats();

    if (this.equippedSkill === 'S1') {
      this.empowered = true;
      ringFx(this.x, this.y, 0.9, C_CYAN, 0.4);
    } else if (this.equippedSkill === 'S2') {
      this.range = FOCUS_RANGE;
      ringFx(this.x, this.y, 2.0, C_VIOLET, 0.5);
    } else if (this.equippedSkill === 'S3') {
      this.charges = Math.max(0, this.charges - 1);
      if (!this.castStorm(cfg)) {
        // No target in reach: give the charge back instead of wasting it.
        this.charges = Math.min(cfg.maxCharges, this.charges + 1);
      }
    }
  }

  onSkillEnd() {
    if (this.equippedSkill === 'S2') {
      this.range = this.baseRange;
      ringFx(this.x, this.y, 1.2, '#94a3b8', 0.35);
    }
  }

  // ───────────────────────── Normal attack: chain lightning ─────────────────────────

  onAttack(primaryTarget) {
    const atk = this.atk; // snapshot
    let mult = 1;
    let jumps = this.maxJumps;
    let slow = this.slowDur;

    if (this.empowered) {
      const s1 = this.skills.S1;
      mult = s1.atkMult;
      jumps = Math.max(jumps, s1.jumps);
      slow = Math.max(slow, s1.slowDur);
      this.empowered = false;
    }
    if (this.skillActive && this.equippedSkill === 'S2') {
      jumps = Math.max(jumps, this.skills.S2.jumps);
    }

    this.chain(primaryTarget, atk, mult, jumps, slow);
  }

  // Hits the primary target, then hops to the nearest unhit enemy up to `jumps` targets in total.
  chain(primary, atk, mult, jumps, slow) {
    const hit = [primary];
    while (hit.length < jumps) {
      const last = hit[hit.length - 1];
      const next = CombatEngine
        .getEnemiesInRadius(last.x, last.y, JUMP_RANGE, this.hitsAerial)
        .filter(e => !hit.includes(e) && !(e.isStealth && !e.blockedBy))
        .sort((a, b) =>
          CombatEngine.distance(last.x, last.y, a.x, a.y) -
          CombatEngine.distance(last.x, last.y, b.x, b.y))[0];
      if (!next) break;
      hit.push(next);
    }

    let prev = { x: this.x, y: this.y };
    hit.forEach((enemy, k) => {
      boltFx(prev, { x: enemy.x, y: enemy.y }, { delay: k * 0.06, color: C_VIOLET });
      prev = { x: enemy.x, y: enemy.y };

      this.strike(enemy, mult * Math.pow(1 - this.jumpFalloff, k), 'ARTS', atk);
      if (!enemy.isDead && slow > 0) SkillEffectEngine.applyStatus(enemy, 'SLOW', slow);
    });
  }

  // ───────────────────────── S3: Glorious Shards ─────────────────────────

  castStorm(cfg) {
    const candidates = CombatEngine
      .getEnemiesInRadius(this.x, this.y, STORM_SEEK_RADIUS, this.hitsAerial)
      .filter(e => !(e.isStealth && !e.blockedBy));
    if (candidates.length === 0) return false;

    // Highest current HP in reach.
    const target = candidates.reduce((best, e) => (e.hp > best.hp ? e : best));
    const cx = target.x;
    const cy = target.y;
    const atk = this.atk; // snapshot
    const handle = { cancelled: false };
    this.storms.push(handle);

    let fired = 0;
    ringFx(cx, cy, STORM_RADIUS, C_CYAN, 0.5);

    SkillEffectEngine.spawnMapObject({
      duration: STORM_DURATION,
      onTick: (dt, obj) => {
        if (handle.cancelled || !this.isDeployed || this.isDead) {
          handle.cancelled = true;
          obj.duration = 0; // "the storm disappears when Passenger leaves the map"
          return;
        }
        while (fired < STORM_TICKS && obj.elapsed >= fired * STORM_TICK_INTERVAL) {
          fired++;
          const pool = CombatEngine.getEnemiesInRadius(cx, cy, STORM_RADIUS, this.hitsAerial);
          if (pool.length === 0) continue;
          const enemy = pool[Math.floor(Math.random() * pool.length)];
          boltFx({ x: enemy.x + (Math.random() - 0.5) * 0.6, y: enemy.y - 1.6 }, { x: enemy.x, y: enemy.y },
            { color: C_CYAN, duration: 0.16 });
          this.strike(enemy, cfg.tickMult, 'ARTS', atk);
        }
      },
      onDraw: (ctx, ts, obj) => {
        if (handle.cancelled) return;
        const fade = clamp01((STORM_DURATION - obj.elapsed) / 0.5);
        const pulse = 0.5 + 0.5 * Math.sin(obj.elapsed * 9);
        ctx.save();
        ctx.globalAlpha = (0.08 + 0.06 * pulse) * fade;
        ctx.fillStyle = C_CYAN;
        ctx.beginPath();
        ctx.arc(px(cx, ts), px(cy, ts), STORM_RADIUS * ts, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.7 * fade;
        ctx.strokeStyle = C_CYAN;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -obj.elapsed * 28;
        ctx.stroke();
        ctx.restore();
      }
    });
    return true;
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);
    if (!this.isDeployed || this.isDead) return;

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const pulse = 0.5 + 0.5 * Math.sin(this.fxTime * 6);

    // Focus Command: violet aura + extra range column lit up
    if (this.skillActive && this.equippedSkill === 'S2') {
      ctx.save();
      ctx.strokeStyle = C_VIOLET;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.35 + 0.4 * pulse;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * (0.5 + 0.05 * pulse), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Touch of Static: crackling ring while the empowered attack is loaded
    if (this.empowered) {
      ctx.save();
      ctx.strokeStyle = C_CYAN;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.5 + 0.5 * pulse;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = -this.fxTime * 24;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.48, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Lone Soldier: small bolt tick above-right while the bonus is active
    if (this.lone) {
      ctx.save();
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      const bx = cx + tileSize * 0.3;
      const by = cy - tileSize * 0.36;
      ctx.moveTo(bx, by - 4);
      ctx.lineTo(bx - 3, by + 1);
      ctx.lineTo(bx, by + 1);
      ctx.lineTo(bx - 1, by + 5);
      ctx.lineTo(bx + 3, by - 1);
      ctx.lineTo(bx, by - 1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Glorious Shards: stored-charge pips under the unit
    if (this.isChargeSkill()) {
      const max = this.skills.S3.maxCharges;
      const size = tileSize * 0.1;
      const gap = size * 0.6;
      const totalW = max * size + (max - 1) * gap;
      const startX = cx - totalW / 2;
      const y = cy + tileSize * 0.34 + 4;
      ctx.save();
      ctx.strokeStyle = C_CYAN;
      ctx.lineWidth = 1;
      for (let i = 0; i < max; i++) {
        ctx.fillStyle = i < this.charges ? C_CYAN : '#0f172a';
        ctx.fillRect(startX + i * (size + gap), y, size, size);
        ctx.strokeRect(startX + i * (size + gap), y, size, size);
      }
      ctx.restore();
    }
  }
}
