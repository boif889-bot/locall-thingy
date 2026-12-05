import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Ines — 6★ Vanguard (Agent), Babel.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), AGE-Y module at stage 3.
 *
 *  Talent  Shadow Weaver : first hit on each enemy BINDs it (5 s) and steals flat ATK.
 *                          Stolen ATK is added to Ines and returned when the enemy dies
 *                          or Ines retreats.
 *  Talent  Shadow Sentry : enemies inside her range lose STEALTH and move 30% slower.
 *                          After she retreats / is defeated a Sentry stays behind
 *                          (max 1, 3600 s) and applies the same effect to the tiles in
 *                          front of it. There is no summon entity in the engine (guide
 *                          Gap #3), so the Sentry is plain data + a persistent map object.
 *  S1 Shadow Raid        : AUTO, ON_ATTACK, instant. Next attack = Arts DoT (3 ticks) + 2 DP.
 *  S2 Murky Night        : MANUAL, PER_SECOND, 12 s. Bigger range, ATK up, +1 DP per
 *                          attack, steals ASPD from the target (capped).
 *  S3 Solitary Return    : PASSIVE. 1st deployment is free, drops a Sentry and retreats
 *                          instantly (no cost ramp, redeploy refreshed). Later deployments
 *                          recall the Sentry as a projectile, ATK up, +1 DP per attack.
 *
 * Values marked ASSUMED are not fully visible on the wiki PDF; tune them below.
 */

// Agent range (wiki): own tile + 2 tiles ahead.
const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
// ASSUMED shape of the Murky Night range icon: a 4-long bar with 2 tiles above/below.
const MURKY_RANGE = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 },
  { x: 1, y: -1 }, { x: 2, y: -1 }, { x: 1, y: 1 }, { x: 2, y: 1 }
];
// Shadow Sentry zone: "two tiles ahead of the Sentry (matching Ines' range)".
const SENTRY_RANGE = BASE_RANGE;

const SENTRY_LIFETIME = 3600;     // seconds
const SENTRY_SPEED = 10;          // tiles / second (recall projectile)
const SENTRY_HIT_RADIUS = 1.4;    // tiles
const ZONE_SPEED_MULT = 0.7;      // -30% movement speed
const BIND_DURATION = 5;          // E2 (3 s at E1)
const DEFAULT_STEAL_ATK = 90;     // E2 (module stage 3 raises it to 110)

const ANGLE = { RIGHT: 0, DOWN: Math.PI / 2, LEFT: Math.PI, UP: -Math.PI / 2 };

// Local range tiles (+x = forward) -> world tiles for a facing direction.
function worldTiles(local, ox, oy, dir) {
  return local.map(({ x: lx, y: ly }) => {
    switch (dir) {
      case 'LEFT': return { x: ox - lx, y: oy - ly };
      case 'UP': return { x: ox + ly, y: oy - lx };
      case 'DOWN': return { x: ox - ly, y: oy + lx };
      default: return { x: ox + lx, y: oy + ly };
    }
  });
}

// ───────────────────────── Visual effects ─────────────────────────
const FX_VIOLET = '#a78bfa';
const FX_ROSE = '#fb7185';
const FX_DARK = '#1e1b4b';
const tilePx = (v, ts) => (v + 0.5) * ts;

function strokeGlow(ctx, color, width, alpha) {
  ctx.lineCap = 'round';
  ctx.globalAlpha = Math.max(0, alpha * 0.35);
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 2.4;
  ctx.stroke();
  ctx.globalAlpha = Math.max(0, alpha);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, width * 0.6);
  ctx.stroke();
}

function slashFx(x, y, angle, { len = 0.9, width = 2.6, color = FX_VIOLET, duration = 0.22, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2.2);
      const tail = Math.max(0, (t - 0.25) / 0.75);
      const cx = tilePx(x, ts);
      const cy = tilePx(y, ts);
      const dx = Math.cos(angle) * len * ts * 0.5;
      const dy = Math.sin(angle) * len * ts * 0.5;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - dx + 2 * dx * tail, cy - dy + 2 * dy * tail);
      ctx.lineTo(cx - dx + 2 * dx * head, cy - dy + 2 * dy * head);
      strokeGlow(ctx, color, width, 1 - t * t);
      ctx.restore();
    }
  });
}

// Shadow chains shrinking around a bound enemy.
function bindFx(enemy) {
  SkillEffectEngine.spawnMapObject({
    duration: 0.45,
    onDraw: (ctx, ts, obj) => {
      const t = obj.elapsed / 0.45;
      ctx.save();
      ctx.beginPath();
      ctx.arc(tilePx(enemy.x, ts), tilePx(enemy.y, ts), ts * (0.55 - 0.3 * t), 0, Math.PI * 2);
      ctx.setLineDash([ts * 0.12, ts * 0.08]);
      strokeGlow(ctx, FX_VIOLET, 2, 1 - t);
      ctx.restore();
    }
  });
}

// ───────────────────────── Operator ─────────────────────────
export class Ines extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: the PDF only shows DP -1, redeploy -4 s and ASPD +8 (rest cut off).
    // ASSUMED order: P2 / P3 / P4. The menu does not pass potential yet (guide Gap #5).
    const cost = 11 - (potential >= 2 ? 1 : 0); // ASSUMED E2 cost 11 (wiki shows 9 / 11)

    super({
      id: 'ines',
      name: 'Ines',
      class: 'VANGUARD',
      archetype: 'AGENT', // hitsAerial, redeploy 35 s, 80% DP refund
      tags: ['BABEL'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1760,
      atk: 482,
      def: 241,
      res: 0,
      attackInterval: 1.0,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 3 ? 31 : 35 },

      modules: {
        // AGE-Y "Horncare Set", stage 3: HP +300, ATK +35, Shadow Weaver steals 110,
        // -35% Redeployment Time on the first redeployment.
        AGE_Y: {
          name: 'AGE-Y Horncare Set',
          stats: { hp: 300, atk: 35 },
          moduleUpgrades: { stealAtk: 110, firstRedeployDiscount: 0.35 }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        S1: {
          spType: 'ON_ATTACK', spCost: 3, initSp: 1, duration: 0, trigger: 'AUTO', mastery: 1,
          name: 'Shadow Raid', dotPct: 0.65, dotTicks: 3, dp: 2
        },
        S2: {
          spType: 'PER_SECOND', spCost: 23, initSp: 15, duration: 12, trigger: 'MANUAL', mastery: 1,
          name: 'Murky Night', atkBonus: 0.90, aspdSteal: 6, aspdCap: 60,
          range: MURKY_RANGE // used by the skill range preview
        },
        S3: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: 14, trigger: 'PASSIVE', mastery: 1,
          name: 'Solitary Return', atkBonus: 1.40, recallMult: 1.60, maxHits: 5
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;
    this.potAspd = potential >= 4 ? 8 : 0;

    this.stealAtk ??= DEFAULT_STEAL_ATK;
    this.firstRedeployDiscount ??= 0;

    // Talent / skill state
    this.stageEngine = null;
    this.deployId = 0;
    this.retreatsDone = 0;
    this.selfRetreating = false;
    this.firstEffectDone = false; // S3: free first deployment has resolved
    this.pendingFirst = false;
    this.empowered = false;       // S1: next attack is the empowered one
    this.invisible = false;       // S2 buff (visual only: enemies still target by the engine's rules)
    this.weaver = new Map();      // enemy -> { taken }  (stolen ATK)
    this.weaverHit = new Set();   // enemies already hit once this deployment
    this.aspdSteal = new Map();   // enemy -> { stolen, origInterval }  (S2)
    this.dots = new Map();        // enemy -> { dmg, ticks, timer }     (S1)
    this.zoneAffected = new Map();// enemy -> { wasStealth, speed }
    this.sentry = null;           // { x, y, direction, remaining }
    this.zoneSpawned = false;
  }

  // S3: the first deployment costs 0 DP. StageEngine reads `cost` for the card and the
  // charge; after the free deployment resolves it becomes the real cost.
  get cost() {
    if (this.equippedSkill === 'S3' && !this.firstEffectDone) return 0;
    return this._cost ?? 11;
  }
  set cost(v) { this._cost = v; }

  // AGE-Y: -35% redeploy time on the first (manual) redeployment.
  get redeployTime() {
    const base = this._redeployTime ?? 35;
    if (this.firstRedeployDiscount > 0 && (this.retreatsDone ?? 0) === 0) {
      return base * (1 - this.firstRedeployDiscount);
    }
    return base;
  }
  set redeployTime(v) { this._redeployTime = v; }

  // ───────────────────────── Helpers ─────────────────────────

  gainDp(n) {
    if (!this.stageEngine) return;
    this.stageEngine.dp = Math.min(99, this.stageEngine.dp + n);
  }

  // Damage wrapper (guide recipe 6): computeDamage + takeDamage, no hit line.
  strike(enemy, mult, type = 'PHYSICAL', atk = this.atk) {
    if (!enemy || enemy.isDead) return 0;
    const dmg = CombatEngine.computeDamage(atk * mult, enemy, type);
    enemy.takeDamage(dmg, this, type);
    return dmg;
  }

  aspdStolenTotal() {
    let total = 0;
    for (const [e, rec] of this.aspdSteal) {
      if (e.isDead) { this.aspdSteal.delete(e); continue; }
      total += rec.stolen;
    }
    return total;
  }

  pruneWeaver() {
    for (const e of this.weaver.keys()) if (e.isDead) this.weaver.delete(e);
  }

  // ATK / ASPD are rebuilt from base values every frame.
  refreshStats() {
    this.pruneWeaver();
    const cfg = this.getEquippedSkillConfig() || {};
    const s = this.skillActive ? this.equippedSkill : null;

    let bonus = 0;
    if (s === 'S2' || s === 'S3') bonus += cfg.atkBonus;
    let stolen = 0;
    for (const w of this.weaver.values()) stolen += w.taken;
    this.atk = this.baseAtk * (1 + bonus) + stolen;

    let aspd = this.potAspd;
    if (s === 'S2') aspd += Math.min(cfg.aspdCap, this.aspdStolenTotal());
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  // ───────────────────────── Shadow Weaver ─────────────────────────

  applyWeaver(enemy) {
    if (!enemy || enemy.isDead || this.weaverHit.has(enemy)) return;
    this.weaverHit.add(enemy);
    SkillEffectEngine.applyStatus(enemy, 'BIND', BIND_DURATION);
    const taken = Math.min(this.stealAtk, Math.max(0, enemy.atk));
    enemy.atk -= taken;
    this.weaver.set(enemy, { taken });
    bindFx(enemy);
  }

  clearWeaver() {
    for (const [e, w] of this.weaver) if (!e.isDead) e.atk += w.taken;
    this.weaver.clear();
    this.weaverHit.clear();
  }

  clearAspdSteal() {
    for (const [e, rec] of this.aspdSteal) if (!e.isDead) e.attackInterval = rec.origInterval;
    this.aspdSteal.clear();
  }

  // S2: steal ASPD from the target (enemy ASPD 100 -> 100 - stolen).
  stealAspd(enemy, cfg) {
    if (!enemy || enemy.isDead) return;
    let rec = this.aspdSteal.get(enemy);
    if (!rec) {
      rec = { stolen: 0, origInterval: enemy.attackInterval };
      this.aspdSteal.set(enemy, rec);
    }
    rec.stolen = Math.min(cfg.aspdCap, rec.stolen + cfg.aspdSteal);
    enemy.attackInterval = rec.origInterval * 100 / Math.max(10, 100 - rec.stolen);
  }

  // ───────────────────────── Shadow Sentry ─────────────────────────

  leaveSentry() {
    this.sentry = { x: this.x, y: this.y, direction: this.direction, remaining: SENTRY_LIFETIME };
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 0.9, color: FX_VIOLET, duration: 0.4 });
  }

  // One persistent map object per Ines instance: Sentry zone, S1 DoTs, Sentry visuals.
  // It must outlive her deployments, so it is not tied to onDeploy / onRetreat.
  ensureZone() {
    if (this.zoneSpawned) return;
    this.zoneSpawned = true;
    SkillEffectEngine.spawnMapObject({
      duration: 1e9,
      onTick: (dt) => this.tickZone(dt),
      onDraw: (ctx, ts) => this.drawSentry(ctx, ts)
    });
  }

  tickZone(dt) {
    // Sentry lifetime
    if (this.sentry) {
      this.sentry.remaining -= dt;
      if (this.sentry.remaining <= 0) this.sentry = null;
    }

    // S1 damage over time
    for (const [e, d] of this.dots) {
      if (e.isDead) { this.dots.delete(e); continue; }
      d.timer += dt;
      while (d.timer >= 1 && d.ticks > 0) {
        d.timer -= 1;
        d.ticks -= 1;
        this.strike(e, 1, 'ARTS', d.dmg);
        slashFx(e.x, e.y, -0.6, { len: 0.7, width: 2, color: FX_ROSE, duration: 0.2 });
      }
      if (d.ticks <= 0) this.dots.delete(e);
    }

    // Stealth removal + 30% slow inside Ines' range and in front of the Sentry
    const tiles = [];
    if (this.isDeployed && !this.isDead) {
      tiles.push(...worldTiles(this.range || BASE_RANGE, this.x, this.y, this.direction));
    }
    if (this.sentry) {
      tiles.push(...worldTiles(SENTRY_RANGE, this.sentry.x, this.sentry.y, this.sentry.direction));
    }
    for (const e of CombatEngine.state.enemies) {
      if (e.isDead || e.dormantTimer > 0) continue;
      const inside = tiles.some(t => Math.round(e.x) === t.x && Math.round(e.y) === t.y);
      const rec = this.zoneAffected.get(e);
      if (inside && !rec) {
        this.zoneAffected.set(e, { wasStealth: !!e.isStealth, speed: e.speed });
        e.isStealth = false;
        e.speed = e.speed * ZONE_SPEED_MULT;
      } else if (!inside && rec) {
        if (rec.wasStealth) e.isStealth = true;
        e.speed = rec.speed;
        this.zoneAffected.delete(e);
      }
    }
    for (const e of this.zoneAffected.keys()) if (e.isDead) this.zoneAffected.delete(e);
  }

  // S3: the Sentry flies back to Ines at 10 tiles/s, hitting up to N enemies it passes.
  recallSentry() {
    const s = this.sentry;
    if (!s) return;
    this.sentry = null;
    const cfg = this.skills.S3;
    const atk = this.atk; // snapshot at launch (already includes the S3 ATK bonus)
    const sx = s.x, sy = s.y;
    const tx = this.x, ty = this.y;
    const total = Math.hypot(tx - sx, ty - sy);
    const ux = total > 0 ? (tx - sx) / total : 0;
    const uy = total > 0 ? (ty - sy) / total : 0;
    const hit = new Set();
    let pos = 0;

    SkillEffectEngine.spawnMapObject({
      duration: total / SENTRY_SPEED + 0.3,
      onTick: (dt) => {
        pos = Math.min(total, pos + SENTRY_SPEED * dt);
        const px = sx + ux * pos;
        const py = sy + uy * pos;
        for (const e of CombatEngine.state.enemies) {
          if (hit.size >= cfg.maxHits) break;
          if (e.isDead || e.dormantTimer > 0 || hit.has(e)) continue;
          if (Math.hypot(e.x - px, e.y - py) > SENTRY_HIT_RADIUS) continue; // includes aerial / stealth
          hit.add(e);
          this.strike(e, cfg.recallMult, 'PHYSICAL', atk);
          slashFx(e.x, e.y, Math.atan2(uy, ux) + 0.8, { len: 1.0, width: 3, color: FX_VIOLET });
          slashFx(e.x, e.y, Math.atan2(uy, ux) - 0.8, { len: 1.0, width: 3, color: FX_ROSE, delay: 0.04 });
        }
      },
      onDraw: (ctx, ts, obj) => {
        const px = tilePx(sx + ux * pos, ts);
        const py = tilePx(sy + uy * pos, ts);
        const fade = Math.max(0, 1 - Math.max(0, obj.elapsed - total / SENTRY_SPEED) / 0.3);
        ctx.save();
        ctx.globalAlpha = 0.5 * fade;
        ctx.strokeStyle = FX_VIOLET;
        ctx.lineWidth = ts * 0.12;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tilePx(sx, ts), tilePx(sy, ts));
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.globalAlpha = 0.18 * fade;
        ctx.fillStyle = FX_VIOLET;
        ctx.beginPath();
        ctx.arc(px, py, SENTRY_HIT_RADIUS * ts, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = fade;
        const r = ts * 0.2;
        ctx.fillStyle = FX_DARK;
        ctx.strokeStyle = FX_VIOLET;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px + r, py); ctx.lineTo(px, py - r); ctx.lineTo(px - r, py); ctx.lineTo(px, py + r);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  drawSentry(ctx, ts) {
    const s = this.sentry;
    if (!s) return;
    ctx.save();
    ctx.fillStyle = 'rgba(167, 139, 250, 0.14)';
    for (const t of worldTiles(SENTRY_RANGE, s.x, s.y, s.direction)) {
      ctx.fillRect(t.x * ts + 2, t.y * ts + 2, ts - 4, ts - 4);
    }
    const cx = tilePx(s.x, ts);
    const cy = tilePx(s.y, ts);
    const r = ts * 0.22;
    ctx.translate(cx, cy);
    ctx.rotate(ANGLE[s.direction] ?? 0);
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = FX_DARK;
    ctx.strokeStyle = FX_VIOLET;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r * 1.2, 0); ctx.lineTo(0, -r); ctx.lineTo(-r, 0); ctx.lineTo(0, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  beginPassiveSkill() {
    const cfg = this.getEquippedSkillConfig();
    if (!cfg) return;
    this.skillActive = true;
    this.skillTimer = cfg.duration;
    this.sp = 0;
    this.refreshStats();
    this.onSkillStart();
  }

  resetRuntime() {
    this.skillActive = false;
    this.skillTimer = 0;
    this.empowered = false;
    this.invisible = false;
    this.pendingFirst = false;
    this.range = BASE_RANGE;      // undo the Murky Night range swap
    this.clearWeaver();
    this.clearAspdSteal();
    this.deployId += 1;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval / (1 + this.potAspd / 100);
  }

  onDeploy() {
    this.resetRuntime();
    this.ensureZone();
    const cfg = this.getEquippedSkillConfig() || {};

    if (this.equippedSkill === 'S3') {
      if (!this.firstEffectDone) {
        // Resolved on the first update() (needs the StageEngine to retreat her).
        this.pendingFirst = true;
        return;
      }
      this.beginPassiveSkill();
    } else {
      this.sp = cfg.initSp ?? 0;
    }
  }

  onRetreat() {
    this.leaveSentry(); // retreat AND defeat both leave a Sentry behind
    this.resetRuntime();
    if (!this.selfRetreating) this.retreatsDone += 1;
  }

  // S3 effect 1: free first deployment -> instant retreat, Sentry placed, no cost ramp,
  // redeploy time refreshed. Skipped if she is retreated before this resolves.
  resolveFirstEffect(stageEngine) {
    this.selfRetreating = true;
    stageEngine.retreatOperator(this, false); // refund is 0: deployedCost was 0
    this.selfRetreating = false;
    this.firstEffectDone = true;             // `cost` now reports the real value
    this.redeployRemaining = 0;
    this.deployCount = Math.max(0, (this.deployCount || 1) - 1);
    CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.2, color: FX_ROSE, duration: 0.45 });
  }

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    if (this.pendingFirst) {
      this.pendingFirst = false;
      this.resolveFirstEffect(stageEngine);
      return; // she is no longer deployed
    }
    this.refreshStats();
    super.update(dt, stageEngine);
  }

  onSkillStart() {
    const s = this.equippedSkill;
    if (s === 'S1') {
      this.empowered = true; // instant skill: the flag carries the "next attack"
    } else if (s === 'S2') {
      this.range = MURKY_RANGE;
      this.invisible = true;
      CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.3, color: FX_VIOLET, duration: 0.4 });
    } else if (s === 'S3') {
      this.recallSentry();
      CombatEngine.spawnVisualEffect('RING', { x: this.x, y: this.y, radius: 1.0, color: FX_ROSE, duration: 0.35 });
    }
  }

  onSkillEnd() {
    // S1 is instant and must keep `empowered`; only S2 has state to undo.
    if (this.equippedSkill === 'S2') {
      this.range = BASE_RANGE;
      this.invisible = false;
      this.clearAspdSteal();
    }
  }

  onAttack(primaryTarget) {
    super.onAttack(primaryTarget); // normal Physical hit
    if (!primaryTarget) return;
    const s = this.skillActive ? this.equippedSkill : null;

    this.applyWeaver(primaryTarget);

    if (s === 'S2') {
      this.gainDp(1);
      this.stealAspd(primaryTarget, this.skills.S2);
    } else if (s === 'S3') {
      this.gainDp(1);
    }

    // S1 Shadow Raid: the next attack leaves an Arts DoT (does not stack: refreshes) + 2 DP.
    if (this.empowered) {
      this.empowered = false;
      const cfg = this.skills.S1;
      this.gainDp(cfg.dp);
      if (!primaryTarget.isDead) {
        this.dots.set(primaryTarget, { dmg: this.atk * cfg.dotPct, ticks: cfg.dotTicks, timer: 0 });
        slashFx(primaryTarget.x, primaryTarget.y, 0.7, { len: 1.1, width: 3, color: FX_ROSE });
      }
    }
  }

  // ───────────────────────── Drawing ─────────────────────────

draw(ctx, tileSize, isSelected = false) {
    // S2 Murky Night: show expanded range tiles while the skill is active
    if (this.equippedSkill === 'S2' && this.skillActive) {
      ctx.save();
      ctx.fillStyle = 'rgba(167, 139, 250, 0.16)';
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
      ctx.lineWidth = 1.5;
      for (const t of worldTiles(this.range || MURKY_RANGE, this.x, this.y, this.direction)) {
        ctx.fillRect(t.x * tileSize + 2, t.y * tileSize + 2, tileSize - 4, tileSize - 4);
        ctx.strokeRect(t.x * tileSize + 2, t.y * tileSize + 2, tileSize - 4, tileSize - 4);
      }
      ctx.restore();
    }

    ctx.save();
    if (this.invisible) ctx.globalAlpha = 0.55;
    super.draw(ctx, tileSize, isSelected);
    ctx.restore();

    // S3 is passive (no SP bar): show the remaining buff duration.
    if (this.equippedSkill === 'S3' && this.skillActive) {
      const cfg = this.getEquippedSkillConfig();
      const ratio = Math.max(0, this.skillTimer / (cfg.duration || 1));
      const cx = (this.x + 0.5) * tileSize;
      const cy = (this.y + 0.5) * tileSize;
      const barW = tileSize * 0.72;
      ctx.save();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(cx - barW / 2, cy - tileSize * 0.34 - 6, barW, 3);
      ctx.fillStyle = FX_VIOLET;
      ctx.fillRect(cx - barW / 2, cy - tileSize * 0.34 - 6, barW * ratio, 3);
      ctx.restore();
    }
  }

}