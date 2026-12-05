import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Violet Mizutsune Orchid — 6★ Sniper (Heavyshooter), Op Reserve A6.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), ARC-X module at stage 3.
 *
 * Skills (numbers are the M1 row of the wiki). All three store charges and recover SP per second:
 *   S1 Power Shot      — 4 arrows at 130% ATK. If a charge is still stored it also spends one on
 *                        Power Volley: 5 arrows at 180%, 20% Stun (2 s) each. Stores 3 charges and
 *                        fires by itself once all 3 are full.
 *   S2 Aerial Aim      — 4.2 s. Takes off, 3 volleys (3/4/5 arrows) at 160% to all enemies in S2
 *                        arrow range (3x3 starting 2 tiles ahead), lands with a 280% strike ahead.
 *                        Stores 3 charges; deploying her casts one for free.
 *   S3 Dragon Piercer  — 3 s charge, then a piercing arrow: 320% Physical + 45% Arts splash,
 *                        pushes enemies. Stores 2 charges, starts with 1.
 *
 * Talents:
 *   Power Coating Specialist — first skill use each deployment: ATK 115% for the next 50 attacks.
 *   Wiredash                 — shorter redeploy; redeploying near the previous spot gives +15% ATK for
 *                              30 s (+20% with ARC-X) and lets her use melee (ground) tiles.
 *
 * Stored charges are NOT supported by SkillEffectEngine, so each skill keeps its own SP bank
 * (this.spBank / this.charges) and mirrors it into this.sp every frame: sp === spCost while at
 * least one charge is stored, which is what makes the ACTIVATE button available.
 *
 * Melee-tile Wiredash needs a position-aware deploy check. StageEngine only passes the tile type to
 * canDeployOnTile, so this file exposes canDeployOnTileAt(tileType, x, y); see the notes for the
 * one-line StageEngine change that calls it. Without that change everything else still works.
 *
 * Values marked PLACEHOLDER are not on the wiki page; tune them below.
 */

// ───────────────────────── Range (wiki grid, E2) ─────────────────────────
// Local coordinates: +x = forward, y = sideways. E2 = 3 columns x 3 rows starting on her own tile.
const BASE_RANGE = [];
for (let y = -1; y <= 1; y++) {
  for (let x = 0; x <= 2; x++) BASE_RANGE.push({ x, y });
}

// S2 Aerial Aim arrow range: 3 columns x 3 rows starting 2 tiles ahead (skips x = 0 and x = 1).
const S2_RANGE = [];
for (let y = -1; y <= 1; y++) {
  for (let x = 2; x <= 4; x++) S2_RANGE.push({ x, y });
}

// ───────────────────────── Tunables ─────────────────────────
const ARROW_GAP = 0.07;          // PLACEHOLDER: seconds between arrows in a Power Shot / Volley
const COATING_ATTACKS = 50;
const WIRE_WINDOW = 30;          // Wiredash ATK buff duration (s)

// S2 Aerial Aim
const AIM_VOLLEY_TIMES = [0.5, 1.5, 2.5];  // PLACEHOLDER: when each volley starts (s after take-off)
const AIM_ARROW_GAP = 0.12;                // PLACEHOLDER
const AIM_LAND_TIME = 3.9;                 // PLACEHOLDER: landing strike just before the 4.2 s ends
const AIM_HOVER_LIFT = 0.38;               // visual elevation in tiles while airborne

// S3 Dragon Piercer (wiki additional info)
const PIERCER_SPEED = 10;        // tiles / s
const PIERCER_STEP = 0.333;      // tiles between damage checks
const PIERCER_HITBOX = 0.5;
const PIERCER_SHIFT_FORCE = 1;   // M1 = "moderately" (force 1); only M3 reaches force 2
const PIERCER_SHIFT_COOLDOWN = 1; // each enemy can be pushed once per second
const PIERCER_ARTS_STEP = 1.0;   // PLACEHOLDER: wiki only says "every time the arrow travels a set distance"
const PIERCER_ARTS_RADIUS = 1.1; // PLACEHOLDER: "surrounding enemies"
const PIERCER_MAX_DIST = 40;

const C_PURPLE = '#a78bfa';
const C_PINK = '#f472b6';
const C_GOLD = '#fde047';
const C_WHITE = '#ffffff';
const C_CYAN = '#67e8f9';

const px = (v, ts) => (v + 0.5) * ts;
const clamp01 = v => Math.max(0, Math.min(1, v));

function quadPt(p0, p1, ctrl, t) {
  const inv = 1 - t;
  return {
    x: inv * inv * p0.x + 2 * inv * t * ctrl.x + t * t * p1.x,
    y: inv * inv * p0.y + 2 * inv * t * ctrl.y + t * t * p1.y
  };
}

// ───────────────────────── Visual effects ─────────────────────────
// Fast arrow streak between two tile positions, with optional arc curve and chevron tip.
function arrowFx(from, to, {
  color = C_PURPLE,
  duration = 0.14,
  delay = 0,
  curve = 0,
  width = 5,
  head = false
} = {}) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ctrl = {
    x: (from.x + to.x) * 0.5 - (dy / len) * curve,
    y: (from.y + to.y) * 0.5 + (dx / len) * curve
  };

  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      if (obj.elapsed < delay) return;
      const p = clamp01((obj.elapsed - delay) / duration);
      const t0 = Math.max(0, p - 0.38);
      const a = quadPt(from, to, ctrl, t0);
      const m = quadPt(from, to, ctrl, (t0 + p) * 0.5);
      const b = quadPt(from, to, ctrl, p);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.55 * (1 - p * 0.55);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(px(a.x, ts), px(a.y, ts));
      ctx.quadraticCurveTo(px(m.x, ts), px(m.y, ts), px(b.x, ts), px(b.y, ts));
      ctx.stroke();

      ctx.globalAlpha = 1 - p * 0.55;
      ctx.strokeStyle = C_WHITE;
      ctx.lineWidth = Math.max(1.4, width * 0.32);
      ctx.stroke();

      if (head) {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const bx = px(b.x, ts);
        const by = px(b.y, ts);
        const hs = ts * 0.1;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx - Math.cos(ang - 0.55) * hs, by - Math.sin(ang - 0.55) * hs);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx - Math.cos(ang + 0.55) * hs, by - Math.sin(ang + 0.55) * hs);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

// Expanding ring + faint fill.
function ringFx(x, y, radius, color, duration = 0.35, delay = 0) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      if (obj.elapsed < delay) return;
      const p = clamp01((obj.elapsed - delay) / duration);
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

// Minimalist 4-point diamond star spark on arrow impact.
function hitSparkFx(x, y, { color = C_PURPLE, size = 0.24, duration = 0.2, delay = 0, angle = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      if (obj.elapsed < delay) return;
      const p = clamp01((obj.elapsed - delay) / duration);
      const r = ts * size * (0.4 + 0.8 * p);
      const cx = px(x, ts);
      const cy = px(y, ts);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle + p * 0.35);
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4 * (1 - p * 0.5);
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(r * 0.2, 0);
        ctx.lineTo(r, 0);
        ctx.stroke();
      }
      ctx.fillStyle = C_WHITE;
      ctx.beginPath();
      ctx.arc(0, 0, ts * 0.055 * (1 - p), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
}

// Directional bow-arc flare when loosing S1 Power Shot / Power Volley.
function bowFlashFx(x, y, angle, color, { radius = 0.55, duration = 0.24, doubleArc = false } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw: (ctx, ts, obj) => {
      const p = clamp01(obj.elapsed / duration);
      const cx = px(x, ts);
      const cy = px(y, ts);
      const r = ts * radius * (0.75 + 0.35 * p);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.lineCap = 'round';
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = color;
      ctx.lineWidth = doubleArc ? 3.2 : 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, r, -0.75, 0.75);
      ctx.stroke();

      if (doubleArc) {
        ctx.strokeStyle = C_WHITE;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(ts * 0.08, 0, r * 0.72, -0.55, 0.55);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

// Sharp gold diamond-cross flash when S1 Power Volley triggers Stun.
function stunFx(x, y, delay = 0.08) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + 0.32,
    onDraw: (ctx, ts, obj) => {
      if (obj.elapsed < delay) return;
      const p = clamp01((obj.elapsed - delay) / 0.32);
      const cx = px(x, ts);
      const cy = px(y, ts);
      const r = ts * (0.22 + 0.22 * p);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4 + p * 0.4);
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = C_GOLD;
      ctx.lineWidth = 2.2;
      ctx.strokeRect(-r * 0.55, -r * 0.55, r * 1.1, r * 1.1);
      ctx.strokeStyle = C_WHITE;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-r * 0.9, 0);
      ctx.lineTo(r * 0.9, 0);
      ctx.moveTo(0, -r * 0.9);
      ctx.lineTo(0, r * 0.9);
      ctx.stroke();
      ctx.restore();
    }
  });
}

// S2 take-off: upward wire-thread lines + crisp launch ring.
function takeoffFx(x, y) {
  ringFx(x, y, 1.35, C_PURPLE, 0.42);
  ringFx(x, y, 0.85, C_CYAN, 0.3);
  const offsets = [-0.28, -0.1, 0.12, 0.28];
  SkillEffectEngine.spawnMapObject({
    duration: 0.36,
    onDraw: (ctx, ts, obj) => {
      const p = clamp01(obj.elapsed / 0.36);
      const cx = px(x, ts);
      const cy = px(y, ts);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = 1 - p;
      for (let i = 0; i < offsets.length; i++) {
        const lx = cx + offsets[i] * ts;
        const y0 = cy + ts * (0.15 - p * 0.55);
        const y1 = y0 - ts * (0.35 + (i % 2) * 0.15);
        ctx.strokeStyle = i % 2 === 0 ? C_CYAN : C_PURPLE;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(lx, y0);
        ctx.lineTo(lx, y1);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

// S2 lock-on diamond reticle around targeted enemies.
function reticleFx(x, y, color = C_PINK, duration = 0.28) {
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw: (ctx, ts, obj) => {
      const p = clamp01(obj.elapsed / duration);
      const cx = px(x, ts);
      const cy = px(y, ts);
      const r = ts * (0.38 - 0.14 * p);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    }
  });
}

// S2 landing strike: dive streak + sweeping front-column shockwave + tile bursts.
function landSlamFx(origin, centerTile, angle, tiles) {
  // Dive streak from elevated position down to her tile
  arrowFx(
    { x: origin.x, y: origin.y - AIM_HOVER_LIFT },
    { x: origin.x, y: origin.y },
    { color: C_GOLD, duration: 0.14, width: 6 }
  );

  // Sweeping crescent + tile flashes across the 3-tile front column
  SkillEffectEngine.spawnMapObject({
    duration: 0.42,
    onDraw: (ctx, ts, obj) => {
      const p = clamp01(obj.elapsed / 0.42);
      const cx = px(centerTile.x, ts);
      const cy = px(centerTile.y, ts);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.lineCap = 'round';
      ctx.globalAlpha = 1 - p;

      // Sweeping front arc
      ctx.strokeStyle = C_GOLD;
      ctx.lineWidth = 4 * (1 - p * 0.5);
      ctx.beginPath();
      ctx.arc(-ts * 0.45, 0, ts * (0.95 + 0.45 * p), -0.88, 0.88);
      ctx.stroke();

      ctx.strokeStyle = C_PURPLE;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(-ts * 0.3, 0, ts * (0.75 + 0.55 * p), -0.75, 0.75);
      ctx.stroke();
      ctx.restore();
    }
  });

  for (const t of tiles) {
    ringFx(t.x, t.y, 0.68, C_GOLD, 0.36);
    hitSparkFx(t.x, t.y, { color: C_PINK, size: 0.36, duration: 0.28, angle: Math.PI / 4 });
  }
}

export class VioletMizutsuneOrchid extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Wiredash redeploy cut: -15 s at E2, -18 s with ARC-X stage 3. ARC-X also gives Rdp -25 s.
    const arcX = equippedModule === 'ARC_X';
    const redeployTime = 70 - (arcX ? 18 : 15) - (arcX ? 25 : 0);

    super({
      id: 'violet_mizutsune_orchid',
      name: 'V.Orchid',
      class: 'SNIPER',
      archetype: 'HEAVYSHOOTER',
      tags: ['OP_RESERVE_A6'],
      // E2 Lv.1 (pot 0, no trust bonus)
      level: 'E2_LV1',
      cost: 20,
      block: 1,
      hp: 1358,
      atk: 648,
      def: 168,
      res: 0,
      attackInterval: 1.6,
      range: BASE_RANGE,
      traitOverrides: { redeployTime },

      modules: {
        // ARC-X "Orchid's Signature Target", stage 3: ATK +120, DEF +16, Rdp -25 s.
        // Wiredash: ATK +20% for 30 s, usable on a wider area of ground tiles.
        ARC_X: {
          name: "ARC-X Orchid's Signature Target",
          stats: { atk: 120, def: 16 },
          moduleUpgrades: {
            wiredashBonus: 0.20,
            wideWiredash: true
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8. cost/init are the wiki's SP numbers; every skill recovers SP per second.
      skills: {
        S1: {
          name: 'Power Shot',
          spType: 'PER_SECOND', spCost: 4, initSp: 11, duration: 0, trigger: 'MANUAL', mastery: 1,
          maxCharges: 3, shotArrows: 4, shotMult: 1.3,
          volleyArrows: 5, volleyMult: 1.8, stunChance: 0.2, stunDur: 2
        },
        S2: {
          name: 'Aerial Aim',
          spType: 'PER_SECOND', spCost: 20, initSp: 15, duration: 4.2, trigger: 'MANUAL', mastery: 1,
          maxCharges: 3, volleyArrows: [3, 4, 5], volleyMult: 1.6, landMult: 2.8,
          range: S2_RANGE // arrow range; used by the skill range preview
        },
        S3: {
          name: 'Dragon Piercer',
          spType: 'PER_SECOND', spCost: 25, initSp: 25, duration: 3, trigger: 'MANUAL', mastery: 1,
          maxCharges: 2, physMult: 3.2, artsMult: 0.45
        }
      }
    });

    this.potential = potential; // wiki potential effects for this operator are not modelled
    this.baseRange = BASE_RANGE;
    this.baseAtk = this.atk;                 // includes module ATK
    this.baseInterval = this.attackInterval;

    // Power Coating Specialist (E2): ATK 115% (+15%) for the next 50 attacks.
    this.coatingBonus = 0.15;

    // Wiredash (E2): +15% ATK for 30 s when redeployed near the previous spot. ARC-X raises it to +20%.
    this.wiredashBonus ??= 0.15;
    this.wideWiredash ??= false;

    this.fxTime = 0;
    this.clock = 0;
    this.epoch = 0;                          // bumps on deploy/retreat so stale timers do nothing

    this.charges = 0;
    this.spBank = 0;
    this.busyUntil = 0;                      // clock time when the current S1 burst finishes

    this.coatingStarted = false;
    this.coatingRemaining = 0;

    this.lastDeploy = null;                  // { x, y } of the previous deployment
    this.wiredashTimer = 0;
    this.markerState = null;

    // S2 state
    this.airborne = false;
    this.landed = true;
    this.freeCast = false;
    this.aimT = 0;
    this.aimStep = 0;
    this.aimAtk = this.atk;
  }

  // ───────────────────────── Helpers ─────────────────────────

  get live() {
    return this.isDeployed && !this.isDead;
  }

  // Rotate a local range offset into world tiles (same maths as getWorldRangeTiles).
  worldOffset(rx, ry = 0) {
    if (this.direction === 'DOWN') return { x: -ry, y: rx };
    if (this.direction === 'LEFT') return { x: -rx, y: -ry };
    if (this.direction === 'UP') return { x: ry, y: -rx };
    return { x: rx, y: ry };
  }

  facingAngle() {
    const u = this.worldOffset(1, 0);
    return Math.atan2(u.y, u.x);
  }

  // ATK is recomputed from the base value every frame (percent bonuses add).
  refreshStats() {
    let bonus = 0;
    if (this.coatingRemaining > 0) bonus += this.coatingBonus;
    if (this.wiredashTimer > 0) bonus += this.wiredashBonus;
    this.atk = this.baseAtk * (1 + bonus);
  }

  // The first skill use of a deployment starts the 50-attack coating.
  noteSkillUse() {
    if (!this.coatingStarted) {
      this.coatingStarted = true;
      this.coatingRemaining = COATING_ATTACKS;
    }
    this.refreshStats();
  }

  // One "attack" (a normal shot or one skill cast) uses up one coating charge.
  consumeCoating() {
    if (this.coatingRemaining > 0) this.coatingRemaining--;
  }

  resetState() {
    this.epoch++;
    this.skillActive = false;
    this.skillTimer = 0;
    this.attackTimer = 0;
    this.airborne = false;
    this.landed = true;
    this.range = this.baseRange;
    this.freeCast = false;
    this.busyUntil = 0;
    this.coatingStarted = false;
    this.coatingRemaining = 0;
    this.wiredashTimer = 0;
    this.atk = this.baseAtk;
  }

  // Every damage call goes through here (CombatEngine.dealDamage would draw a straight hit line).
  // `atk` is the value snapshotted when the arrow was fired.
  strike(enemy, atkMult, damageType = 'PHYSICAL', atk = this.atk) {
    if (!enemy || enemy.isDead || enemy.isInvulnerable) return 0;
    const dmg = CombatEngine.computeDamage(atk * atkMult, enemy, damageType);
    enemy.takeDamage(dmg, this, damageType);
    return dmg;
  }

  // Runs `fn` after `seconds`, unless she has been redeployed or retreated since.
  later(seconds, fn) {
    const epoch = this.epoch;
    SkillEffectEngine.setTimer(seconds, () => {
      if (epoch !== this.epoch || !this.live) return;
      fn();
    });
  }

  // ───────────────────────── Overrides ─────────────────────────

  // Airborne (Aerial Aim take-off): cannot block and cannot be hurt.
  getEffectiveBlock() {
    if (this.airborne) return 0;
    return super.getEffectiveBlock();
  }

  takeDamage(amount, attacker, damageType) {
    if (this.airborne) return;
    super.takeDamage(amount, attacker, damageType);
  }

  // ───────────────────────── Wiredash ─────────────────────────

  // Tiles (relative to the previous deployment point) where Wiredash works.
  // Base: the 13-tile diamond (Manhattan <= 2). ARC-X: a wider 21-tile area. PLACEHOLDER shapes read from the wiki images.
  inWiredashShape(dx, dy) {
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (this.wideWiredash) return ax <= 2 && ay <= 2 && !(ax === 2 && ay === 2);
    return ax + ay <= 2;
  }

  // Position-aware deploy check. Needs a one-line StageEngine change to be consulted
  // (see notes); the plain tile-type check below keeps her a normal high-ground Sniper otherwise.
  canDeployOnTileAt(tileType, x, y) {
    if (tileType === 1 && this.lastDeploy && !this.isDeployed &&
        this.inWiredashShape(x - this.lastDeploy.x, y - this.lastDeploy.y)) {
      return true;
    }
    return this.canDeployOnTile(tileType);
  }

  // Shows where the "Wirebug" was left while she is off the map.
  spawnWireMarker() {
    if (!this.lastDeploy) return;
    if (this.markerState) this.markerState.active = false;
    const state = { active: true };
    this.markerState = state;
    const at = { ...this.lastDeploy };

    SkillEffectEngine.spawnMapObject({
      duration: 1e9,
      onTick: (dt, obj) => {
        if (!state.active) obj.duration = 0;
      },
      onDraw: (ctx, ts, obj) => {
        if (!state.active || this.isDeployed) return;
        const pulse = 0.5 + 0.5 * Math.sin(obj.elapsed * 4);
        ctx.save();
        // eligible tiles
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (!this.inWiredashShape(dx, dy)) continue;
            ctx.fillStyle = `rgba(103, 232, 249, ${0.05 + 0.04 * pulse})`;
            ctx.fillRect((at.x + dx) * ts + 1, (at.y + dy) * ts + 1, ts - 2, ts - 2);
          }
        }
        // the bug
        const cx = px(at.x, ts);
        const cy = px(at.y, ts);
        ctx.strokeStyle = C_CYAN;
        ctx.fillStyle = C_CYAN;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.7 + 0.3 * pulse;
        ctx.beginPath();
        ctx.ellipse(cx, cy, ts * 0.1, ts * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
        for (const s of [-1, 1]) {
          for (const k of [-0.08, 0, 0.08]) {
            ctx.beginPath();
            ctx.moveTo(cx + s * ts * 0.08, cy + k * ts);
            ctx.lineTo(cx + s * ts * 0.2, cy + k * ts * 1.8);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    });
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.fxTime += dt;
    this.clock += dt;

    if (this.live) {
      if (this.wiredashTimer > 0) this.wiredashTimer = Math.max(0, this.wiredashTimer - dt);
      this.refreshStats();
      // Take-off and the Dragon Piercer charge replace normal attacks.
      if (this.airborne || (this.skillActive && this.equippedSkill === 'S3')) this.attackTimer = 1e6;
      if (this.airborne && this.equippedSkill === 'S2') {
        this.aimT += dt;
        this.stepAim(this.skills.S2);
      }
    }

    super.update(dt, stageEngine);

    if (this.live) {
      this.tickCharges(dt);
      this.tryAutoPowerShot();
    }
  }

  // Every skill stores charges; SP keeps charging while a charge is stored.
  tickCharges(dt) {
    const cfg = this.getEquippedSkillConfig();
    if (!cfg) return;
    if (this.charges < cfg.maxCharges) {
      this.spBank += dt;
      while (this.spBank >= cfg.spCost && this.charges < cfg.maxCharges) {
        this.charges++;
        this.spBank -= cfg.spCost;
      }
      if (this.charges >= cfg.maxCharges) this.spBank = 0;
    }
    this.sp = this.charges > 0 ? cfg.spCost : this.spBank;
  }

  // Power Shot "uses 1 charge automatically when charges are full".
  tryAutoPowerShot() {
    if (this.equippedSkill !== 'S1' || this.skillActive) return;
    const cfg = this.skills.S1;
    if (this.charges < cfg.maxCharges || this.clock < this.busyUntil) return;
    if (!CombatEngine.getPrimaryTarget(this)) return;
    this.noteSkillUse();
    this.charges--;
    if (!this.fireS1()) this.charges++;
  }

  onDeploy() {
    this.resetState();
    const cfg = this.getEquippedSkillConfig();

    // Wiredash: redeploying within the marked area gives the ATK buff.
    const prev = this.lastDeploy;
    if (prev && this.inWiredashShape(this.x - prev.x, this.y - prev.y)) {
      this.wiredashTimer = WIRE_WINDOW;
      ringFx(this.x, this.y, 1.4, C_CYAN, 0.45);
    }
    this.lastDeploy = { x: this.x, y: this.y };
    if (this.markerState) this.markerState.active = false;

    // Starting charges from the skill's initial SP.
    this.charges = Math.min(cfg.maxCharges, Math.floor((cfg.initSp ?? 0) / cfg.spCost));
    this.spBank = this.charges >= cfg.maxCharges ? 0 : (cfg.initSp ?? 0) - this.charges * cfg.spCost;
    this.sp = this.charges > 0 ? cfg.spCost : this.spBank;

    // Aerial Aim: "activation when deployed does not consume SP".
    if (this.equippedSkill === 'S2') {
      this.freeCast = true;
      this.skillActive = true;
      this.skillTimer = cfg.duration;
      this.onSkillStart();
    }
  }

  onRetreat() {
    this.resetState();
    this.spawnWireMarker();
  }

  onSkillStart() {
    const cfg = this.getEquippedSkillConfig();
    this.noteSkillUse();

    if (this.equippedSkill === 'S1') {
      this.charges = Math.max(0, this.charges - 1);
      if (!this.fireS1()) this.charges = Math.min(cfg.maxCharges, this.charges + 1); // no target: refund
    } else if (this.equippedSkill === 'S2') {
      if (!this.freeCast) this.charges = Math.max(0, this.charges - 1);
      this.freeCast = false;
      this.startAim();
    } else if (this.equippedSkill === 'S3') {
      this.charges = Math.max(0, this.charges - 1);
      this.startCharge();
    }
  }

  onSkillEnd() {
    if (this.equippedSkill === 'S2') {
      if (!this.landed) this.land(this.skills.S2);
      this.airborne = false;
      this.range = this.baseRange;
      this.attackTimer = 0;
    } else if (this.equippedSkill === 'S3') {
      this.attackTimer = 0;
      this.firePiercer();
    }
  }

  // ───────────────────────── Normal attack ─────────────────────────

  onAttack(primaryTarget) {
    const atk = this.atk; // snapshot
    this.consumeCoating();
    arrowFx({ x: this.x, y: this.y }, { x: primaryTarget.x, y: primaryTarget.y });
    this.strike(primaryTarget, 1.0, 'PHYSICAL', atk);
  }

  // ───────────────────────── S1: Power Shot ─────────────────────────

  // Returns false (and does nothing) when there is nothing to shoot at.
  fireS1() {
    const cfg = this.skills.S1;
    const initialTarget = CombatEngine.getPrimaryTarget(this);
    if (!initialTarget) return false;

    this.refreshStats();
    const atk = this.atk; // snapshot, includes the coating that just started
    this.consumeCoating();

    // Power Volley fires only if a charge is still stored after this cast.
    const wantsVolley = this.charges > 0;
    const shotLen = cfg.shotArrows * ARROW_GAP;
    const shotAng = Math.atan2(initialTarget.y - this.y, initialTarget.x - this.x);

    bowFlashFx(this.x, this.y, shotAng, C_PURPLE, { radius: 0.52, duration: 0.22 });
    this.loose(cfg.shotArrows, cfg.shotMult, atk, 0, 0);
    this.busyUntil = this.clock + shotLen + 0.1;
    this.attackTimer = Math.max(this.attackTimer, shotLen + 0.1);

    if (wantsVolley) {
      this.later(shotLen + 0.05, () => {
        // "will not trigger nor consume an additional charge if there are no targets"
        const volleyTarget = CombatEngine.getPrimaryTarget(this);
        if (this.charges <= 0 || !volleyTarget) return;
        this.charges--;
        const volleyLen = cfg.volleyArrows * ARROW_GAP;
        const volleyAng = Math.atan2(volleyTarget.y - this.y, volleyTarget.x - this.x);

        ringFx(this.x, this.y, 0.85, C_PINK, 0.24);
        bowFlashFx(this.x, this.y, volleyAng, C_PINK, { radius: 0.64, duration: 0.28, doubleArc: true });
        this.loose(cfg.volleyArrows, cfg.volleyMult, atk, cfg.stunChance, cfg.stunDur);
        this.busyUntil = this.clock + volleyLen + 0.1;
        this.attackTimer = Math.max(this.attackTimer, volleyLen + 0.1);
      });
    }
    return true;
  }

  // `count` arrows, one every ARROW_GAP, each re-aimed at whatever is currently first in line.
  loose(count, mult, atk, stunChance, stunDur) {
    const isVolley = stunChance > 0;
    const color = isVolley ? C_PINK : C_PURPLE;
    for (let i = 0; i < count; i++) {
      this.later(i * ARROW_GAP, () => {
        const target = CombatEngine.getPrimaryTarget(this);
        if (!target) return;

        // Fan consecutive arrows slightly so rapid bursts read as distinct streaks
        const spread = (i - (count - 1) * 0.5) * (isVolley ? 0.14 : 0.1);
        arrowFx(
          { x: this.x, y: this.y },
          { x: target.x, y: target.y },
          { color, duration: 0.11, curve: spread, width: isVolley ? 5.5 : 4.5, head: true }
        );
        hitSparkFx(target.x, target.y, {
          color,
          size: isVolley ? 0.28 : 0.21,
          duration: 0.18,
          delay: 0.08,
          angle: i * 0.45
        });

        this.strike(target, mult, 'PHYSICAL', atk);
        if (isVolley && !target.isDead && Math.random() < stunChance) {
          SkillEffectEngine.applyStatus(target, 'STUN', stunDur);
          stunFx(target.x, target.y, 0.08);
        }
      });
    }
  }

  // ───────────────────────── S2: Aerial Aim ─────────────────────────

  startAim() {
    this.airborne = true;
    this.landed = false;
    this.range = S2_RANGE;
    this.aimT = 0;
    this.aimStep = 0;
    this.aimAtk = this.atk; // snapshot
    this.consumeCoating();
    takeoffFx(this.x, this.y);
  }

  // Advance the take-off timeline. Called from update() so it does not depend on the
  // engine's onSkillTick signature.
  stepAim(cfg) {
    while (this.aimStep < AIM_VOLLEY_TIMES.length && this.aimT >= AIM_VOLLEY_TIMES[this.aimStep]) {
      this.aimVolley(cfg.volleyArrows[this.aimStep], cfg, this.aimStep);
      this.aimStep++;
    }
    if (!this.landed && this.aimT >= AIM_LAND_TIME) this.land(cfg);
  }

  // Each arrow is one damage instance on every enemy in S2_RANGE at that moment.
  aimVolley(count, cfg, volleyIdx = 0) {
    const airOrigin = { x: this.x, y: this.y - AIM_HOVER_LIFT };
    const targetsNow = CombatEngine.getEnemiesInRange(this);
    if (targetsNow.length > 0) {
      ringFx(airOrigin.x, airOrigin.y, 0.75 + volleyIdx * 0.18, volleyIdx === 2 ? C_PINK : C_PURPLE, 0.26);
      for (const e of targetsNow) {
        reticleFx(e.x, e.y, volleyIdx === 2 ? C_PINK : C_PURPLE, 0.26);
      }
    }

    for (let i = 0; i < count; i++) {
      this.later(i * AIM_ARROW_GAP, () => {
        if (!this.airborne) return;
        const enemies = CombatEngine.getEnemiesInRange(this);
        const curve = (i - (count - 1) * 0.5) * 0.12;
        const color = volleyIdx === 2 ? C_PINK : C_PURPLE;
        for (const enemy of enemies) {
          arrowFx(airOrigin, { x: enemy.x, y: enemy.y }, {
            color,
            duration: 0.13,
            curve,
            width: 4.5,
            head: true
          });
          hitSparkFx(enemy.x, enemy.y, {
            color: volleyIdx === 2 ? C_GOLD : color,
            size: 0.22,
            duration: 0.18,
            delay: 0.09,
            angle: i * 0.5
          });
          this.strike(enemy, cfg.volleyMult, 'PHYSICAL', this.aimAtk);
        }
      });
    }
  }

  // Final strike on the column of tiles in front of her (x = 1, y = -1..1, not S2_RANGE).
  land(cfg) {
    this.landed = true;
    this.airborne = false;
    this.range = this.baseRange;
    this.attackTimer = 0;

    const tiles = [-1, 0, 1].map(y => {
      const o = this.worldOffset(1, y);
      return { x: this.x + o.x, y: this.y + o.y };
    });
    landSlamFx(this, tiles[1], this.facingAngle(), tiles);

    for (const enemy of CombatEngine.state.enemies) {
      if (enemy.isDead || (enemy.isAerial && !this.hitsAerial)) continue;
      const ex = Math.round(enemy.x);
      const ey = Math.round(enemy.y);
      if (tiles.some(t => t.x === ex && t.y === ey)) {
        hitSparkFx(enemy.x, enemy.y, { color: C_GOLD, size: 0.34, duration: 0.26, angle: Math.PI / 4 });
        this.strike(enemy, cfg.landMult, 'PHYSICAL', this.aimAtk);
      }
    }
  }

  // ───────────────────────── S3: Dragon Piercer ─────────────────────────

  startCharge() {
    this.consumeCoating();
    ringFx(this.x, this.y, 1.2, C_GOLD, 0.6);
  }

  // Fired when the 3 s charge ends. The arrow flies on its own, even if she retreats.
  firePiercer() {
    const cfg = this.skills.S3;
    this.refreshStats();
    const atk = this.atk; // snapshot

    const u = this.worldOffset(1, 0);
    const stage = CombatEngine.state.stage;
    const cols = stage?.cols ?? 99;
    const rows = stage?.rows ?? 99;
    const pos = { x: this.x, y: this.y };
    const hit = new Set();
    const lastShift = new Map();
    let traveled = 0;
    let nextArts = PIERCER_ARTS_STEP;

    SkillEffectEngine.spawnMapObject({
      duration: PIERCER_MAX_DIST / PIERCER_SPEED + 0.2,
      onTick: (dt, obj) => {
        let remaining = PIERCER_SPEED * dt;
        while (remaining > 0 && obj.duration > 0) {
          const s = Math.min(remaining, PIERCER_STEP);
          remaining -= s;
          pos.x += u.x * s;
          pos.y += u.y * s;
          traveled += s;

          for (const enemy of CombatEngine.state.enemies) {
            if (enemy.isDead || (enemy.isAerial && !this.hitsAerial)) continue;
            if (CombatEngine.distance(pos.x, pos.y, enemy.x, enemy.y) > PIERCER_HITBOX) continue;
            if (!hit.has(enemy)) {
              hit.add(enemy);
              this.strike(enemy, cfg.physMult, 'PHYSICAL', atk);
            }
            const last = lastShift.get(enemy);
            if (!enemy.isDead && (last === undefined || obj.elapsed - last >= PIERCER_SHIFT_COOLDOWN)) {
              lastShift.set(enemy, obj.elapsed);
              CombatEngine.applyShift(enemy, { dx: u.x, dy: u.y }, PIERCER_SHIFT_FORCE);
            }
          }

          if (traveled >= nextArts) {
            nextArts += PIERCER_ARTS_STEP;
            ringFx(pos.x, pos.y, PIERCER_ARTS_RADIUS, C_GOLD, 0.25);
            for (const enemy of CombatEngine.getEnemiesInRadius(pos.x, pos.y, PIERCER_ARTS_RADIUS, this.hitsAerial)) {
              this.strike(enemy, cfg.artsMult, 'ARTS', atk);
            }
          }

          if (traveled >= PIERCER_MAX_DIST || pos.x < -1 || pos.y < -1 || pos.x > cols || pos.y > rows) {
            obj.duration = 0; // left the map
          }
        }
      },
      onDraw: (ctx, ts, obj) => {
        const tail = 1.6;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = C_GOLD;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(px(pos.x - u.x * tail, ts), px(pos.y - u.y * tail, ts));
        ctx.lineTo(px(pos.x, ts), px(pos.y, ts));
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = C_WHITE;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = C_WHITE;
        ctx.beginPath();
        ctx.arc(px(pos.x, ts), px(pos.y, ts), ts * 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    });
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const pulse = 0.5 + 0.5 * Math.sin(this.fxTime * 6);

    // Compute smooth vertical lift for S2 Aerial Aim
    let liftPx = 0;
    if (this.airborne) {
      const up = clamp01(this.aimT / 0.22);
      const down = this.aimT >= 3.65 ? clamp01((AIM_LAND_TIME - this.aimT) / (AIM_LAND_TIME - 3.65)) : 1;
      const easeUp = 1 - (1 - up) * (1 - up);
      const bob = Math.sin(this.fxTime * 5) * 0.03;
      liftPx = tileSize * (AIM_HOVER_LIFT * easeUp + bob) * down;

      // Ground shadow + faint cyan wire-tether anchor
      ctx.save();
      ctx.fillStyle = '#000000';
      ctx.globalAlpha = 0.34;
      ctx.beginPath();
      ctx.ellipse(cx, cy + tileSize * 0.26, tileSize * 0.26, tileSize * 0.09, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = C_CYAN;
      ctx.lineWidth = 1.2;
      ctx.globalAlpha = 0.32;
      ctx.beginPath();
      ctx.moveTo(cx - tileSize * 0.14, cy + tileSize * 0.2);
      ctx.lineTo(cx, cy - liftPx);
      ctx.moveTo(cx + tileSize * 0.14, cy + tileSize * 0.2);
      ctx.lineTo(cx, cy - liftPx);
      ctx.stroke();
      ctx.restore();
    }

    // Draw operator (elevated while airborne)
    ctx.save();
    if (this.airborne) {
      ctx.translate(0, -liftPx);
      // Subtle airborne halo behind shape
      ctx.save();
      ctx.strokeStyle = C_PURPLE;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.4 + 0.25 * pulse;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 0.9;
    }
    super.draw(ctx, tileSize, isSelected);
    ctx.restore();

    if (!this.isDeployed || this.isDead) return;
    const drawY = cy - liftPx;

    // Dragon Piercer charge-up: tightening ring and a line down the firing lane
    if (this.skillActive && this.equippedSkill === 'S3') {
      const cfg = this.skills.S3;
      const p = clamp01(1 - this.skillTimer / cfg.duration);
      const u = this.worldOffset(1, 0);
      ctx.save();
      ctx.strokeStyle = C_GOLD;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.4 + 0.5 * p;
      ctx.beginPath();
      ctx.arc(cx, drawY, tileSize * (0.9 - 0.45 * p), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([6, 8]);
      ctx.globalAlpha = 0.25 + 0.3 * p;
      ctx.beginPath();
      ctx.moveTo(cx, drawY);
      ctx.lineTo(cx + u.x * tileSize * 8, drawY + u.y * tileSize * 8);
      ctx.stroke();
      ctx.restore();
    }

    // Wiredash: cyan timer bar under the SP bar while the ATK buff runs
    if (this.wiredashTimer > 0) {
      const barW = tileSize * 0.72;
      const barX = cx - barW / 2;
      ctx.save();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(barX, drawY - tileSize * 0.34 - 3, barW, 2);
      ctx.fillStyle = C_CYAN;
      ctx.fillRect(barX, drawY - tileSize * 0.34 - 3, barW * clamp01(this.wiredashTimer / WIRE_WINDOW), 2);
      ctx.restore();
    }

    // Power Coating: ring while the 50-attack ATK bonus is live
    if (this.coatingRemaining > 0) {
      ctx.save();
      ctx.strokeStyle = C_PINK;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.35 + 0.3 * pulse;
      ctx.beginPath();
      ctx.arc(cx, drawY, tileSize * 0.46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Stored-charge pips under the unit
    const cfg = this.getEquippedSkillConfig();
    if (cfg && cfg.maxCharges) {
      const max = cfg.maxCharges;
      const size = tileSize * 0.1;
      const gap = size * 0.6;
      const totalW = max * size + (max - 1) * gap;
      const startX = cx - totalW / 2;
      const y = drawY + tileSize * 0.34 + 4;
      ctx.save();
      ctx.strokeStyle = C_PURPLE;
      ctx.lineWidth = 1;
      for (let i = 0; i < max; i++) {
        ctx.fillStyle = i < this.charges ? C_PURPLE : '#0f172a';
        ctx.fillRect(startX + i * (size + gap), y, size, size);
        ctx.strokeRect(startX + i * (size + gap), y, size, size);
      }
      ctx.restore();
    }
  }
}