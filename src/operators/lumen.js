import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Lumen — 6★ Medic (Therapist), Iberia.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), WAH-Y "Luck" module at stage 3.
 *
 * Trait: large healing range, but healing on the far (red) tiles is reduced to 80%.
 *        The WAH-Y module removes the reduction.
 *
 * Talents
 *  - An Everyman's Wish (E2): every ally Lumen heals gains Status Resistance for 4 s
 *    (6 s if its HP was above 75% when healed).
 *  - Quick Fix: when an ally in range receives a negative status, heal it for 80% ATK.
 *    12 s cooldown (module: 100% / 10 s, P5: -2 s).
 *
 * Skills (M1)
 *  - S1 In Drizzle, Privation  (AUTO, instant): next attack also gives the target and
 *    nearby allies a heal-over-time (45% ATK per second for 5 s).
 *  - S2 In Downpour, Grace     (MANUAL, instant, Charged): lobs healing projectiles at 3
 *    allies for 220% ATK. SP keeps recovering up to double the cost; when activated fully
 *    Charged it also removes negative statuses. All SP is consumed on activation.
 *  - S3 This Lantern Undying   (MANUAL toggle, ammo): ATK +45%, ASPD +30, prioritizes
 *    allies with a negative status, firing lobbing healing bullets. Healing one with a
 *    negative status costs 1 ammo, heals 170% ATK and removes the statuses. Ends when
 *    the ammo runs out (or is deactivated by hand).
 *
 * Lumen runs his OWN attack loop (BaseOperator's is parked with attackTimer = 1e6) so the
 * far-tile falloff and the talents apply to every heal.
 *
 * Values marked VERIFY / PLACEHOLDER are not fully visible on the wiki capture; tune them below.
 */

// ───────────────────────── Range ─────────────────────────
// E2 range read off the wiki grid (VERIFY): 5 tiles forward, 3 rows wide, plus a
// 3-wide row above and below.
const RANGE = [];
for (let x = 0; x <= 4; x++) for (let y = -1; y <= 1; y++) RANGE.push({ x, y });
for (let x = 0; x <= 2; x++) { RANGE.push({ x, y: -2 }); RANGE.push({ x, y: 2 }); }

// Red tiles of the wiki grid = reduced healing (VERIFY).
const isFarLocal = ({ x, y }) =>
  Math.abs(x) >= 3 || Math.abs(y) >= 2 || (Math.abs(x) >= 2 && Math.abs(y) >= 1);
const NEAR_RANGE = RANGE.filter(t => !isFarLocal(t));

const FAR_HEAL_MULT = 0.8;

// ───────────────────────── Talent numbers ─────────────────────────
const WISH_BASE_SECONDS = 4;        // E2
const WISH_HIGH_SECONDS = 6;        // E2, target above the HP threshold
const WISH_HP_THRESHOLD = 0.75;
// PLACEHOLDER: the wiki capture does not define "status resistance". It is implemented as
// "negative statuses received while resistant last only this fraction of their duration".
const STATUS_RESIST_DURATION_MULT = 0.5;

const NEGATIVE_STATUSES = ['STUN', 'COLD', 'FROZEN', 'SLOW', 'BIND', 'FRAGILE', 'LEVITATE'];

const HOT_RADIUS = 1.5;             // PLACEHOLDER: "nearby allies" for S1

// ───────────────────────── Lobbing bullet palettes ─────────────────────────
const BULLET_PALETTES = {
  S2_NORMAL: {
    core: '#fdf2f8',
    body: '#f472b6',
    glow: 'rgba(244, 114, 182, 0.55)',
    trail: 'rgba(244, 114, 182, ',
    ring: '#f472b6'
  },
  S2_CHARGED: {
    core: '#ecfeff',
    body: '#22d3ee',
    glow: 'rgba(103, 232, 249, 0.65)',
    trail: 'rgba(103, 232, 249, ',
    ring: '#67e8f9'
  },
  S3_NORMAL: {
    core: '#ecfdf5',
    body: '#34d399',
    glow: 'rgba(52, 211, 153, 0.55)',
    trail: 'rgba(74, 222, 128, ',
    ring: '#4ade80'
  },
  S3_AMMO: {
    core: '#fefce8',
    body: '#f59e0b',
    glow: 'rgba(251, 191, 36, 0.72)',
    trail: 'rgba(245, 158, 11, ',
    ring: '#fbbf24'
  }
};

// ───────────────────────── Heal VFX ─────────────────────────
// Subtle green aura around the healed operator + a small cross that drifts upward and
// fades. Follows the ally while it plays. Tweak duration / colors here.
function healFx(ally) {
  SkillEffectEngine.spawnMapObject({
    duration: 0.8,
    onDraw(ctx, tileSize, obj) {
      if (ally.isDead) return;
      const t = obj.elapsed / obj.duration;
      const fade = 1 - t;
      const cx = (ally.x + 0.5) * tileSize;
      const cy = (ally.y + 0.5) * tileSize;
      const r = tileSize * 0.5;

      // Aura
      const grad = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r * (0.9 + 0.2 * t));
      grad.addColorStop(0, `rgba(74, 222, 128, ${0.32 * fade})`);
      grad.addColorStop(1, 'rgba(74, 222, 128, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
      ctx.fill();

      // Rising cross
      const arm = tileSize * 0.09;
      const thick = tileSize * 0.06;
      const px = cx + tileSize * 0.22;
      const py = cy - tileSize * 0.12 - t * tileSize * 0.28;
      ctx.globalAlpha = Math.min(1, fade * 1.5);
      ctx.fillStyle = '#86efac';
      ctx.fillRect(px - arm, py - thick / 2, arm * 2, thick);
      ctx.fillRect(px - thick / 2, py - arm, thick, arm * 2);
    }
  });
}

// ───────────────────────── Lobbing bullet VFX (S2 / S3) ─────────────────────────
function impactSplashFx(x, y, palette, scale = 1) {
  const droplets = Array.from({ length: 6 }, (_, i) => ({
    angle: (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.4,
    speed: (0.42 + Math.random() * 0.35) * scale,
    arc: (0.28 + Math.random() * 0.22) * scale
  }));

  SkillEffectEngine.spawnMapObject({
    duration: 0.38,
    onDraw(ctx, tileSize, obj) {
      const t = Math.min(1, obj.elapsed / obj.duration);
      const fade = 1 - t;
      const cx = (x + 0.5) * tileSize;
      const cy = (y + 0.5) * tileSize;

      ctx.save();

      // Expanding ripple on impact
      const ringR = tileSize * (0.18 + 0.52 * scale * t);
      ctx.strokeStyle = palette.ring;
      ctx.globalAlpha = fade * 0.85;
      ctx.lineWidth = Math.max(1, 2.5 * fade * scale);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Splash droplets popping out in mini arcs
      for (const d of droplets) {
        const dist = d.speed * tileSize * t;
        const hop = 4 * d.arc * tileSize * t * (1 - t);
        const px = cx + Math.cos(d.angle) * dist;
        const py = cy + Math.sin(d.angle) * dist - hop;
        ctx.fillStyle = palette.body;
        ctx.globalAlpha = fade * 0.9;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(1.2, tileSize * 0.055 * (1 - 0.5 * t) * scale), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  });
}

function lobBulletFx(proj) {
  SkillEffectEngine.spawnMapObject({
    duration: proj.duration + 0.05,
    onDraw(ctx, tileSize, obj) {
      if (proj.aborted || proj.done) return;

      if (proj.target && !proj.target.isDead) {
        proj.lastX = proj.target.x;
        proj.lastY = proj.target.y;
      }

      const t = Math.min(1, Math.max(proj.elapsed, obj.elapsed) / proj.duration);
      const sx = (proj.startX + 0.5) * tileSize;
      const sy = (proj.startY + 0.38) * tileSize;
      const tx = (proj.lastX + 0.5) * tileSize;
      const ty = (proj.lastY + 0.5) * tileSize;

      const distTiles = Math.hypot(proj.lastX - proj.startX, proj.lastY - proj.startY);
      const arcHeight = Math.min(tileSize * 1.65, Math.max(tileSize * 0.55, distTiles * tileSize * 0.30));

      const posAt = (u) => {
        const gx = sx + (tx - sx) * u;
        const gy = sy + (ty - sy) * u;
        const lift = 4 * arcHeight * u * (1 - u);
        return { gx, gy, x: gx, y: gy - lift, lift };
      };

      const cur = posAt(t);
      const { palette, scale } = proj;

      ctx.save();

      // Ground shadow under the lobbed projectile
      const shadowScale = 1 - 0.45 * (cur.lift / arcHeight);
      ctx.fillStyle = `rgba(15, 23, 42, ${0.32 * shadowScale})`;
      ctx.beginPath();
      ctx.ellipse(
        cur.gx,
        cur.gy + tileSize * 0.06,
        tileSize * 0.14 * shadowScale * scale,
        tileSize * 0.07 * shadowScale * scale,
        0, 0, Math.PI * 2
      );
      ctx.fill();

      // Curved parabolic trail
      const trailSteps = 7;
      for (let i = trailSteps; i >= 1; i--) {
        const ut = Math.max(0, t - i * 0.032);
        const pt = posAt(ut);
        const frac = 1 - i / (trailSteps + 1);
        ctx.fillStyle = `${palette.trail}${0.45 * frac})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, tileSize * 0.085 * frac * scale, 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer glow
      const glowR = tileSize * 0.28 * scale;
      const grad = ctx.createRadialGradient(cur.x, cur.y, glowR * 0.1, cur.x, cur.y, glowR);
      grad.addColorStop(0, palette.glow);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cur.x, cur.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Bullet body oriented along its parabolic tangent
      const next = posAt(Math.min(1, t + 0.02));
      const prev = posAt(Math.max(0, t - 0.02));
      const angle = Math.atan2(next.y - prev.y, next.x - prev.x);
      const rx = tileSize * 0.125 * scale;
      const ry = tileSize * 0.085 * scale;

      ctx.translate(cur.x, cur.y);
      ctx.rotate(angle);

      ctx.fillStyle = palette.body;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // Bright core
      ctx.fillStyle = palette.core;
      ctx.beginPath();
      ctx.ellipse(rx * 0.15, 0, rx * 0.55, ry * 0.52, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  });
}

// ───────────────────────── S1 field VFX ─────────────────────────
// Persistent AoE glow that lives for the whole HoT duration and pulses once per heal
// tick. Follows the anchor ally while alive (falls back to its last position).
function hotFieldFx(anchor, duration) {
  const radius = HOT_RADIUS;
  let lastX = anchor?.x ?? 0;
  let lastY = anchor?.y ?? 0;

  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw(ctx, tileSize, obj) {
      if (anchor && !anchor.isDead) {
        lastX = anchor.x;
        lastY = anchor.y;
      }

      const t = Math.min(1, obj.elapsed / obj.duration);
      const fadeIn  = Math.min(1, t / 0.12);
      const fadeOut = Math.min(1, (1 - t) / 0.20);
      const fade = fadeIn * fadeOut;

      const cx = (lastX + 0.5) * tileSize;
      const cy = (lastY + 0.5) * tileSize;
      const R  = radius * tileSize;

      // Breathing base aura + a small burst of extra intensity on every heal tick.
      const breath = 0.85 + 0.15 * Math.sin(obj.elapsed * Math.PI * 2 * 1.15);
      const tickPulse = obj.elapsed >= 1 ? (1 - (obj.elapsed % 1)) * 0.35 : 0;

      const grad = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * breath);
      grad.addColorStop(0,    `rgba(56, 189, 248, ${(0.28 + tickPulse * 0.6) * fade})`);
      grad.addColorStop(0.55, `rgba(74, 222, 128, ${(0.14 + tickPulse * 0.3) * fade})`);
      grad.addColorStop(1,    'rgba(74, 222, 128, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.08, 0, Math.PI * 2);
      ctx.fill();

      // Expanding ripple once per heal tick.
      if (obj.elapsed >= 1) {
        const age = obj.elapsed % 1;
        const rr = R * (0.35 + 0.80 * age);
        const a  = (1 - age) * 0.55 * fade;
        ctx.strokeStyle = `rgba(125, 211, 252, ${a})`;
        ctx.lineWidth = 0.5 + 2.2 * (1 - age);
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Orbiting sparks rising up out of the field.
      const sparkCount = 6;
      for (let i = 0; i < sparkCount; i++) {
        const phase = (obj.elapsed * 0.55 + i / sparkCount) % 1;
        const angle = (i / sparkCount) * Math.PI * 2 + obj.elapsed * 0.5;
        const rr = R * (0.55 + 0.28 * Math.sin(obj.elapsed * 1.6 + i));
        const px = cx + Math.cos(angle) * rr;
        const py = cy + Math.sin(angle) * rr - phase * tileSize * 0.4;
        const a  = (1 - phase) * 0.9 * fade;
        ctx.fillStyle = `rgba(134, 239, 172, ${a})`;
        ctx.beginPath();
        ctx.arc(px, py, 1.6 + 1.6 * (1 - phase), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

export class Lumen extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP -1, P3 redeploy -10 s, P5 Quick Fix cooldown -2 s, P6 DP -1.
    // (VERIFY: the wiki capture only shows DP -1 / redeploy -10 s / DP -1 and a
    //  Quick Fix cooldown icon; P4 is unknown and has no effect here.)
    const cost = 23 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'lumen',
      name: 'Lumen',
      class: 'MEDIC',
      archetype: 'THERAPIST',
      tags: ['IBERIA'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1569,
      atk: 432,
      def: 88,
      res: 10,
      attackInterval: 2.85,
      range: RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 70 : 80 },

      modules: {
        // WAH-Y "Luck", stage 3: ATK +45, DEF +28, no distance penalty,
        // Quick Fix heals 100% ATK with a 10 s cooldown.
        WAH_Y: {
          name: 'WAH-Y "Luck"',
          stats: { atk: 45, def: 28 },
          moduleUpgrades: {
            noFalloff: true,
            quickFixMult: 1.0,
            quickFixCooldown: 10
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        S1: {
          name: 'In Drizzle, Privation',
          spType: 'PER_SECOND', spCost: 11, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          hotPct: 0.45, hotSeconds: 5
        },
        S2: {
          name: 'In Downpour, Grace',
          spType: 'PER_SECOND', spCost: 15, initSp: 5, duration: 0, trigger: 'MANUAL', mastery: 1,
          healMult: 2.2, targets: 3
        },
        S3: {
          name: 'This Lantern Undying',
          spType: 'PER_SECOND', spCost: 55, initSp: 0, duration: 1e9, trigger: 'MANUAL',
          toggle: true, mastery: 1,
          atkBonus: 0.45, aspd: 30, statusHealMult: 1.7, ammo: 6
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;

    this.noFalloff ??= false;
    this.quickFixMult ??= 0.8;
    this.quickFixCooldown ??= 12;
    if (potential >= 5) this.quickFixCooldown -= 2;

    this.resetRuntime();
  }

  // ───────────────────────── Helpers ─────────────────────────

  hasNegative(ally) {
    return NEGATIVE_STATUSES.some(k => SkillEffectEngine.hasStatus(ally, k));
  }

  cleanse(ally) {
    if (!ally?.statuses) return;
    let removed = false;
    for (const k of NEGATIVE_STATUSES) removed = ally.statuses.delete(k) || removed;
    if (removed) {
      CombatEngine.spawnVisualEffect('RING', {
        x: ally.x, y: ally.y, radius: 0.55, color: '#fbbf24', duration: 0.35
      });
    }
  }

  // Trait: 80% healing on the far tiles (unless the module is equipped).
  rangeMult(ally) {
    if (this.noFalloff) return 1;
    const near = this.getWorldRangeTiles(NEAR_RANGE);
    const ax = Math.round(ally.x);
    const ay = Math.round(ally.y);
    return near.some(t => t.x === ax && t.y === ay) ? 1 : FAR_HEAL_MULT;
  }

  // Every Lumen heal goes through here: trait falloff + An Everyman's Wish.
  healAlly(ally, atkMult) {
    if (!ally || ally.isDead || ally.unhealableByAllies) return 0;
    const hpRatioBefore = ally.hp / ally.maxHp;
    const healed = CombatEngine.heal(this, ally, atkMult * this.rangeMult(ally));
    const seconds = hpRatioBefore > WISH_HP_THRESHOLD ? WISH_HIGH_SECONDS : WISH_BASE_SECONDS;
    SkillEffectEngine.applyStatus(ally, 'STATUS_RESISTANCE', seconds);
    if (healed > 0) healFx(ally);
    return healed;
  }

  // Launches a lobbing healing bullet (used by S2 and S3).
  launchLobBullet({ target, atkMult, cleanse = false, palette, scale = 1 }) {
    const dist = Math.hypot(target.x - this.x, target.y - this.y);
    const duration = Math.max(0.28, Math.min(0.54, 0.22 + dist * 0.065));
    const proj = {
      startX: this.x,
      startY: this.y,
      target,
      lastX: target.x,
      lastY: target.y,
      elapsed: 0,
      duration,
      atkMult,
      launchAtk: this.atk,
      cleanse,
      palette,
      scale,
      done: false,
      aborted: false
    };
    this.projectiles.push(proj);
    lobBulletFx(proj);
  }

  tickProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.target && !p.target.isDead) {
        p.lastX = p.target.x;
        p.lastY = p.target.y;
      }
      p.elapsed += dt;
      if (p.elapsed < p.duration) continue;

      p.done = true;
      this.projectiles.splice(i, 1);

      // Preserve the ATK snapshot from launch (e.g. if S3 deactivated on the final ammo shot).
      const effectiveMult = p.atkMult * (p.launchAtk / (this.atk || 1));
      this.healAlly(p.target, effectiveMult);
      if (p.cleanse && p.target && !p.target.isDead) this.cleanse(p.target);
      impactSplashFx(p.lastX, p.lastY, p.palette, p.scale);
    }
  }

  // Allies in range that can be healed. With `statusFirst`, allies with a negative status
  // come first and count even at full HP (S3 / charged S2).
  pickTargets(count, { statusFirst = false } = {}) {
    const candidates = CombatEngine.state.operators.filter(a =>
      !a.isDead &&
      !a.unhealableByAllies &&
      CombatEngine.isTileInOperatorRange(this, a.x, a.y) &&
      (a.hp < a.maxHp || (statusFirst && this.hasNegative(a)))
    );
    candidates.sort((a, b) => {
      if (statusFirst) {
        const d = (this.hasNegative(b) ? 1 : 0) - (this.hasNegative(a) ? 1 : 0);
        if (d !== 0) return d;
      }
      return (a.hp / a.maxHp) - (b.hp / b.maxHp);
    });
    return candidates.slice(0, count);
  }

  // ───────────────────────── Talents ─────────────────────────

  // Polls every ally for freshly received negative statuses (the engine has no event for it):
  //  - Status Resistance shortens the new status,
  //  - Quick Fix heals the ally if it is in range and off cooldown.
  scanStatuses() {
    for (const ally of CombatEngine.state.operators) {
      if (ally.isDead || !ally.statuses) continue;
      let seen = this.statusSeen.get(ally);
      if (!seen) { seen = new Map(); this.statusSeen.set(ally, seen); }

      for (const key of NEGATIVE_STATUSES) {
        const remaining = ally.statuses.get(key);
        if (remaining === undefined) { seen.delete(key); continue; }

        const prev = seen.get(key);
        if (prev === undefined || remaining > prev + 1e-6) this.onNegativeStatus(ally, key);
        seen.set(key, ally.statuses.get(key) ?? remaining);
      }
    }
  }

  onNegativeStatus(ally, key) {
    if (ally.statuses.has('STATUS_RESISTANCE')) {
      ally.statuses.set(key, ally.statuses.get(key) * STATUS_RESIST_DURATION_MULT);
    }
    if (this.quickFixTimer <= 0 && CombatEngine.isTileInOperatorRange(this, ally.x, ally.y)) {
      this.quickFixTimer = this.quickFixCooldown;
      this.healAlly(ally, this.quickFixMult);
    }
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  refreshStats() {
    const s3 = this.equippedSkill === 'S3' && this.skillActive;
    const cfg = this.skills.S3;
    this.atk = this.baseAtk * (s3 ? 1 + cfg.atkBonus : 1);
    this.attackInterval = this.baseInterval / (1 + (s3 ? cfg.aspd : 0) / 100);
  }

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    this.refreshStats();
    this.attackTimer = 1e6; // park BaseOperator's attack loop; Lumen runs his own
    super.update(dt, stageEngine);
    if (this.isDead) return;

    // S2 Charged: the engine caps SP at spCost, so the extra half is tracked here.
    if (this.equippedSkill === 'S2' && !this.skillActive) {
      const cost = this.skills.S2.spCost;
      if (this.sp >= cost) this.extraSp = Math.min(cost, this.extraSp + dt);
    }

    this.quickFixTimer = Math.max(0, this.quickFixTimer - dt);
    this.scanStatuses();
    this.tickHots(dt);
    this.tickProjectiles(dt);
    this.tickAttack(dt);
  }

  tickAttack(dt) {
    if (SkillEffectEngine.hasStatus(this, 'STUN') || SkillEffectEngine.hasStatus(this, 'FROZEN')) return;

    const aspdMult = SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0;
    this.healTimer -= dt * aspdMult;
    if (this.healTimer > 0) return;

    const s3 = this.equippedSkill === 'S3' && this.skillActive;
    const targets = this.pickTargets(1, { statusFirst: s3 });
    if (targets.length === 0) { this.healTimer = 0; return; }

    this.healTimer = this.attackInterval;
    this.attack(targets[0]);
  }

  attack(target) {
    const s3 = this.equippedSkill === 'S3' && this.skillActive;

    if (s3) {
      if (this.ammo > 0 && this.hasNegative(target)) {
        // Ammo shot: lobbing bullet with stronger heal + cleanse, costs 1 ammo.
        this.ammo -= 1;
        this.launchLobBullet({
          target,
          atkMult: this.skills.S3.statusHealMult,
          cleanse: true,
          palette: BULLET_PALETTES.S3_AMMO,
          scale: 1.25
        });
      } else {
        // Standard S3 lobbing bullet.
        this.launchLobBullet({
          target,
          atkMult: 1.0,
          cleanse: false,
          palette: BULLET_PALETTES.S3_NORMAL,
          scale: 1.0
        });
      }
    } else {
      this.healAlly(target, 1.0);
    }

    if (this.empowered) {
      this.empowered = false;
      this.applyHot(target);
    }

    SkillEffectEngine.onOperatorAttack(this);
    if (s3 && this.ammo <= 0) SkillEffectEngine.deactivateOperatorSkill(this);
  }

  // ───────────────────────── S1: heal over time ─────────────────────────

  applyHot(center) {
    const cfg = this.skills.S1;
    CombatEngine.getOperatorsInRadius(center.x, center.y, HOT_RADIUS).forEach(ally => {
      this.hots.set(ally, { elapsed: 0, ticks: 0, total: cfg.hotSeconds });
    });
    // Continuous AoE glow that lives for the whole HoT duration.
    hotFieldFx(center, cfg.hotSeconds);
  }

  tickHots(dt) {
    const pct = this.skills.S1.hotPct;
    for (const [ally, h] of this.hots) {
      if (ally.isDead || !CombatEngine.state.operators.includes(ally)) {
        this.hots.delete(ally);
        continue;
      }
      h.elapsed += dt;
      while (h.ticks < h.total && h.elapsed >= h.ticks + 1 - 1e-9) {
        h.ticks += 1;
        this.healAlly(ally, pct);
      }
      if (h.ticks >= h.total) this.hots.delete(ally);
    }
  }

  // ───────────────────────── Skills ─────────────────────────

  resetRuntime() {
    if (this.projectiles) {
      for (const p of this.projectiles) p.aborted = true;
    }
    this.empowered = false;
    this.skillAborted = false;
    this.extraSp = 0;
    this.ammo = 0;
    this.healTimer = 0;
    this.quickFixTimer = 0;
    this.hots = new Map();
    this.projectiles = [];
    this.statusSeen = new Map();
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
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
    } else if (s === 'S2') {
      this.castDownpour();
    } else if (s === 'S3') {
      this.ammo = this.skills.S3.ammo;
      CombatEngine.spawnVisualEffect('RING', {
        x: this.x, y: this.y, radius: 1.2, color: '#f59e0b', duration: 0.4
      });
    }
  }

  onSkillEnd() {
    const s = this.equippedSkill;
    if (s === 'S2' && this.skillAborted) {
      // Nobody to heal: give the SP back (the engine just zeroed it).
      this.sp = this.skills.S2.spCost;
      this.skillAborted = false;
    } else if (s === 'S3') {
      this.ammo = 0;
      this.atk = this.baseAtk;
      this.attackInterval = this.baseInterval;
    }
  }

  // S2: lob healing projectiles to up to 3 allies; fully Charged also removes negative statuses.
  castDownpour() {
    const cfg = this.skills.S2;
    const charged = this.extraSp >= cfg.spCost - 1e-6;
    const targets = this.pickTargets(cfg.targets, { statusFirst: charged });

    if (targets.length === 0) { this.skillAborted = true; return; }

    this.extraSp = 0; // all SP is consumed on activation
    const palette = charged ? BULLET_PALETTES.S2_CHARGED : BULLET_PALETTES.S2_NORMAL;
    targets.forEach(ally => {
      this.launchLobBullet({
        target: ally,
        atkMult: cfg.healMult,
        cleanse: charged,
        palette,
        scale: charged ? 1.2 : 1.05
      });
    });
    CombatEngine.spawnVisualEffect('RING', {
      x: this.x, y: this.y, radius: 1.6, color: charged ? '#67e8f9' : '#f472b6', duration: 0.4
    });
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const barW = tileSize * 0.72;
    ctx.save();

    if (this.equippedSkill === 'S1' && this.empowered) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.44, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (this.equippedSkill === 'S2' && !this.skillActive) {
      // Charge bar: fills while SP is already full; cyan when Charged.
      const cost = this.skills.S2.spCost;
      const ratio = Math.min(1, this.extraSp / cost);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(cx - barW / 2, cy + tileSize * 0.38, barW, 3);
      ctx.fillStyle = ratio >= 1 ? '#67e8f9' : '#f472b6';
      ctx.fillRect(cx - barW / 2, cy + tileSize * 0.38, barW * ratio, 3);
    }

    if (this.equippedSkill === 'S3' && this.skillActive) {
      // Ammo pips (orange)
      const max = this.skills.S3.ammo;
      const step = Math.min(10, (barW - 2) / max);
      const startX = cx - (step * (max - 1)) / 2;
      for (let i = 0; i < max; i++) {
        ctx.fillStyle = i < this.ammo ? '#f59e0b' : '#0f172a';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(startX + i * step, cy + tileSize * 0.4, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}