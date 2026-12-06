import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Texas the Omertosa — 6★ Specialist (Executor), Penguin Logistics.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), EXE-X / EXE-Y modules at stage 3.
 *
 * All three skills are PASSIVE: they start automatically on deployment
 * (trigger/spType 'PASSIVE' never charge or fire through SkillEffectEngine;
 * this file starts them itself in onDeploy()).
 */

// Executor range: own tile + one tile ahead.
const BASE_RANGE = [{ x: 0, y: 0 }, { x: 1, y: 0 }];

// "All surrounding enemies" & S3 Sword Rain range = 3x3 block around her.
const SURROUND_HALF_SIZE = 1.5;

// Talent 1 (Texas Tradition) stays OFF off-field and turns ON 1s after deploy.
const TRADITION_ARM_DELAY = 1.0;

// Pacing for visual DoT sparks on S1 Silenced enemies (damage itself ticks smoothly via dt).
const SILENCE_FX_INTERVAL = 0.45;

// ───────────────────────── Visual effects ─────────────────────────
// Minimalist vector blade & rain VFX drawn via SkillEffectEngine map objects.
const FX_BLUE = '#38bdf8';
const FX_INDIGO = '#6366f1';
const FX_VIOLET = '#a78bfa';
const FX_MAGENTA = '#e879f9';
const FX_GOLD = '#fbbf24';

const tilePx = (v, ts) => (v + 0.5) * ts;

function strokeGlow(ctx, color, width, alpha) {
  ctx.lineCap = 'round';
  ctx.globalAlpha = Math.max(0, alpha * 0.36);
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 2.4;
  ctx.stroke();
  ctx.globalAlpha = Math.max(0, alpha);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, width * 0.58);
  ctx.stroke();
}

function slashFx(x, y, angle, { len = 0.9, width = 2.6, color = FX_BLUE, duration = 0.2, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2.3);
      const tail = Math.max(0, (t - 0.25) / 0.75);
      const cx = tilePx(x, ts);
      const cy = tilePx(y, ts);
      const dx = Math.cos(angle) * len * ts * 0.5;
      const dy = Math.sin(angle) * len * ts * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - dx + 2 * dx * tail, cy - dy + 2 * dy * tail);
      ctx.lineTo(cx - dx + 2 * dx * head, cy - dy + 2 * dy * head);
      strokeGlow(ctx, color, width, 1 - t * t);
    }
  });
}

function crossFx(x, y, angle, opts = {}) {
  slashFx(x, y, angle + 0.75, opts);
  slashFx(x, y, angle - 0.75, { ...opts, delay: (opts.delay || 0) + 0.045 });
}

function arcFx(x, y, radius, a0, sweep, { color = FX_VIOLET, width = 2.8, duration = 0.28, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2);
      const tail = Math.max(0, (t - 0.22) / 0.78);
      const s = a0 + sweep * tail;
      const e = a0 + sweep * head;
      ctx.beginPath();
      ctx.arc(tilePx(x, ts), tilePx(y, ts), radius * ts, Math.min(s, e), Math.max(s, e));
      strokeGlow(ctx, color, width, 1 - t * t);
    }
  });
}

// Slanted raindrop streak falling onto (x, y).
function rainStreakFx(x, y, { color = FX_VIOLET, len = 0.55, duration = 0.22, delay = 0 } = {}) {
  const ox = (Math.random() - 0.5) * 0.45;
  const oy = (Math.random() - 0.5) * 0.35;
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const px = tilePx(x + ox, ts);
      const py = tilePx(y + oy - (1 - t) * 0.75, ts);
      const l = len * ts;
      ctx.beginPath();
      ctx.moveTo(px + l * 0.22, py - l);
      ctx.lineTo(px, py);
      strokeGlow(ctx, color, 1.8, (1 - t) * 0.85);
    }
  });
}

// S1 Silence / DoT tick pulse on an enemy.
function silenceDotFx(enemy) {
  const x = enemy.x;
  const y = enemy.y;
  rainStreakFx(x, y, { color: FX_MAGENTA, len: 0.45, duration: 0.2 });
  SkillEffectEngine.spawnMapObject({
    duration: 0.28,
    onDraw: (ctx, ts, obj) => {
      const t = obj.elapsed / 0.28;
      const cx = tilePx(enemy.isDead ? x : enemy.x, ts);
      const cy = tilePx(enemy.isDead ? y : enemy.y, ts);
      const r = ts * (0.18 + 0.16 * t);
      ctx.globalAlpha = (1 - t) * 0.75;
      ctx.strokeStyle = FX_MAGENTA;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.stroke();
    }
  });
}

// S2 Unrelenting Downpour: sapphire shockwave + radial blade burst.
function downpourBurstFx(x, y, radius) {
  CombatEngine.spawnVisualEffect('RING', { x, y, radius, color: FX_BLUE, duration: 0.38 });
  arcFx(x, y, 0.95, 0, Math.PI * 1.85, { color: FX_INDIGO, width: 3.2, duration: 0.35 });
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    slashFx(x + Math.cos(a) * 0.65, y + Math.sin(a) * 0.65, a, {
      len: 0.95, width: 2.6, color: k % 2 ? FX_BLUE : FX_INDIGO, duration: 0.26, delay: k * 0.015
    });
    rainStreakFx(x + Math.cos(a) * 0.85, y + Math.sin(a) * 0.85, {
      color: FX_BLUE, len: 0.7, duration: 0.25, delay: k * 0.02
    });
  }
}

// S2 RES shred refresh glint on target.
function resShredGlintFx(x, y) {
  SkillEffectEngine.spawnMapObject({
    duration: 0.26,
    onDraw: (ctx, ts, obj) => {
      const t = obj.elapsed / 0.26;
      const cx = tilePx(x, ts);
      const cy = tilePx(y, ts) + t * ts * 0.14;
      const w = ts * 0.22;
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = FX_BLUE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - w, cy - w * 0.45);
      ctx.lineTo(cx, cy + w * 0.35);
      ctx.lineTo(cx + w, cy - w * 0.45);
      ctx.stroke();
    }
  });
}

// S3 pre-impact gathering circle during the 0.67s initial Sword Rain delay.
function swordRainTelegraphFx(x, y, duration) {
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw: (ctx, ts, obj) => {
      const t = Math.min(1, obj.elapsed / duration);
      const cx = tilePx(x, ts);
      const cy = tilePx(y, ts);
      const r = SURROUND_HALF_SIZE * ts * (1.05 - 0.12 * t);
      ctx.globalAlpha = 0.2 + 0.45 * t;
      ctx.strokeStyle = FX_VIOLET;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([ts * 0.16, ts * 0.12]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, t * 1.4, t * 1.4 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });
}

// Falling sky-sword that strikes (target/coords) at `fallTime`, then embeds & fades.
function swordRainDropFx(targetOrPos, {
  fallTime = 0.18,
  lingerTime = 0.24,
  scale = 1.0,
  color = FX_VIOLET,
  accentColor = FX_GOLD
} = {}) {
  let lastX = targetOrPos.x;
  let lastY = targetOrPos.y;
  const tilt = (Math.random() - 0.5) * 0.14;

  SkillEffectEngine.spawnMapObject({
    duration: fallTime + lingerTime,
    onDraw: (ctx, ts, obj) => {
      if (targetOrPos && !targetOrPos.isDead && typeof targetOrPos.x === 'number') {
        lastX = targetOrPos.x;
        lastY = targetOrPos.y;
      }
      const cx = tilePx(lastX, ts);
      const cy = tilePx(lastY, ts);
      const elapsed = obj.elapsed;

      if (elapsed < fallTime) {
        const p = elapsed / fallTime;
        const ease = p * p;
        const dropY = cy - (1 - ease) * ts * 1.75 * scale;
        const dropX = cx - (1 - ease) * ts * tilt * 2;
        const bladeH = ts * 0.68 * scale;
        const bladeW = ts * 0.13 * scale;

        // Vertical falling streak
        ctx.beginPath();
        ctx.moveTo(dropX, dropY - bladeH * 1.35);
        ctx.lineTo(dropX, dropY);
        strokeGlow(ctx, color, 2.4 * scale, 0.75);

        // Minimalist geometric sword silhouette
        ctx.save();
        ctx.translate(dropX, dropY);
        ctx.rotate(tilt);
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, bladeH * 0.25);
        ctx.lineTo(bladeW, -bladeH * 0.55);
        ctx.lineTo(0, -bladeH * 0.95);
        ctx.lineTo(-bladeW, -bladeH * 0.55);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Crossguard
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 2.2 * scale;
        ctx.beginPath();
        ctx.moveTo(-bladeW * 1.7, -bladeH * 0.62);
        ctx.lineTo(bladeW * 1.7, -bladeH * 0.62);
        ctx.stroke();
        ctx.restore();
      } else {
        const q = Math.min(1, (elapsed - fallTime) / lingerTime);
        const alpha = 1 - q;
        const ringR = ts * (0.22 + 0.42 * q) * scale;

        // Impact shockwave ring
        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.4 * scale;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        // Embedded sword hilt fading out
        const bladeH = ts * 0.48 * scale;
        const bladeW = ts * 0.1 * scale;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(bladeW, -bladeH * 0.65);
        ctx.lineTo(0, -bladeH);
        ctx.lineTo(-bladeW, -bladeH * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6 * scale;
        ctx.beginPath();
        ctx.moveTo(-bladeW * 1.6, -bladeH * 0.72);
        ctx.lineTo(bladeW * 1.6, -bladeH * 0.72);
        ctx.stroke();
        ctx.restore();
      }
    }
  });
}

// Texas Tradition: golden healing & reactivation burst around her.
function traditionHealFx(x, y) {
  CombatEngine.spawnVisualEffect('RING', { x, y, radius: 1.0, color: FX_GOLD, duration: 0.42 });
  arcFx(x, y, 0.65, -Math.PI * 0.8, Math.PI * 1.6, { color: FX_GOLD, width: 3, duration: 0.35 });
  for (let i = -1; i <= 1; i++) {
    slashFx(x + i * 0.22, y, -Math.PI / 2, {
      len: 0.9, width: 2.2, color: FX_GOLD, duration: 0.28, delay: Math.abs(i) * 0.04
    });
  }
}

export class TexasOmertosa extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: DP cost -1 at P2/P6, ATK +22 at P3, redeploy -2s at P4,
    // Texas Swordsmanship 8 -> 10 ASPD and 25% -> 30% reduction at P5. E2 DP cost is 10.
    const cost = 10 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'texas_omertosa',
      name: 'Omertosa',
      class: 'SPECIALIST',
      archetype: 'EXECUTOR', // redeploy 18s, refund 50% (EXE-X raises the refund)
      tags: ['PENGUIN_LOGISTICS'],
      // E2 Lv.1 (no trust bonus)
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1246,
      atk: 443 + (potential >= 3 ? 22 : 0),
      def: 268,
      res: 0,
      attackInterval: 0.93,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: potential >= 4 ? 16 : 18 },

      modules: {
        // EXE-X "New Car and New Life", stage 3.
        // Stage 1: HP +130, ATK +46, 80% DP refund only.
        // Stage 2: HP +150, ATK +62, Swordsmanship +12 ASPD / 30%, -10% next redeploy after a kill.
        EXE_X: {
          name: 'EXE-X "New Car and New Life"',
          stats: { hp: 160, atk: 69 },
          moduleUpgrades: {
            refundDPOnRetreat: 0.8,
            swordAspd: 15,
            swordReduction: 0.30,
            redeployCutOnKill: 0.20
          }
        },
        // EXE-Y "Blueberry & Dark Chocolate", stage 3.
        // Stage 1: HP +140, ATK +40, +10% ATK when no ally is adjacent.
        // Stage 2: HP +160, ATK +53, Texas Tradition ATK +25%.
        EXE_Y: {
          name: 'EXE-Y Blueberry & Dark Chocolate',
          stats: { hp: 180, atk: 65 },
          moduleUpgrades: {
            loneAtkBonus: 0.10,
            traditionAtk: 0.28
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // After deployment: ATK +60%; attacks Silence 8s and deal 350 Arts/s.
        S1: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: 12, trigger: 'PASSIVE', mastery: 1,
          atkBonus: 0.60, silence: 8, dotPerSec: 350
        },
        // After deployment: 200% Arts burst around her, -25% RES for 10s;
        // ATK +45%, attacks hit twice and deal Arts damage.
        S2: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: 10, trigger: 'PASSIVE', mastery: 1,
          burstMult: 2.0, resDownPct: 0.25, resDuration: 10, atkBonus: 0.45, hits: 2
        },
        // After deployment (0.67s delay): 135% Arts burst x2 around her (+2s Stun),
        // then a Sword Rain every second on up to 3 targets in 3x3 range (110% Arts, 0.2s Stun).
        S3: {
          spType: 'PASSIVE', spCost: 0, initSp: 0, duration: 7, trigger: 'PASSIVE', mastery: 1,
          burstMult: 1.35, burstHits: 2, stun: 2, firstRainDelay: 0.67,
          rainTargets: 3, rainMult: 1.1, rainStun: 0.2, rainInterval: 1.0
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;

    // Texas Swordsmanship (E2): until the first kill after deployment, +8 ASPD and
    // -25% damage taken (P5: +10 / -30%). EXE-X stage 3 gives +15 / -30%.
    this.swordAspd = Math.max(this.swordAspd ?? 0, potential >= 5 ? 10 : 8);
    this.swordReduction = Math.max(this.swordReduction ?? 0, potential >= 5 ? 0.30 : 0.25);
    // Texas Tradition (E2): ATK +20% while the passive skill lasts. EXE-Y: +28%.
    this.traditionAtk = Math.max(this.traditionAtk ?? 0, 0.20);
    this.loneAtkBonus ??= 0;
    this.redeployCutOnKill ??= 0;

    this.deployId = 0;
    this.s3CycleId = 0;
    this.deployElapsed = 0;
    this.traditionEnabled = false;   // OFF while off-field; turns ON 1s after deployment
    this.traditionTriggered = false;
    this.pendingTradition = false;
    this.firstKillDone = false;
    this.defeatedThisDeployment = false;
    this.rainTimer = 0;
    this.initialRainLanded = false;
    this.fxFlip = false;
    this.silenced = new Map();   // enemy -> { remaining, fxTimer }
    this.resDebuffs = new Map(); // enemy -> { remaining, amount }
  }

  // ───────────────────────── Redeploy time ─────────────────────────
  // StageEngine reads `redeployTime` when the operator retreats. EXE-X shortens it
  // if she defeated at least one enemy during this deployment.
  get redeployTime() {
    const base = this._redeployTime ?? 18;
    return this.defeatedThisDeployment ? base * (1 - (this.redeployCutOnKill || 0)) : base;
  }
  set redeployTime(v) { this._redeployTime = v; }

  // ───────────────────────── Helpers ─────────────────────────

  isAlone() {
    return !CombatEngine.state.operators.some(o =>
      o !== this && !o.isDead && o.isDeployed !== false &&
      Math.abs(Math.round(o.x) - Math.round(this.x)) + Math.abs(Math.round(o.y) - Math.round(this.y)) === 1
    );
  }

  isDisabledOrNecrosis() {
    return (
      SkillEffectEngine.hasStatus(this, 'STUN') ||
      SkillEffectEngine.hasStatus(this, 'FROZEN') ||
      SkillEffectEngine.hasStatus(this, 'NECROSIS')
    );
  }

  get swordsmanshipActive() { return !this.firstKillDone; }

  // ATK / ASPD are recomputed from base values every frame (percent bonuses add).
  refreshStats() {
    const cfg = this.getEquippedSkillConfig();
    let bonus = 0;
    if (this.skillActive) {
      if (this.traditionEnabled) bonus += this.traditionAtk;
      if (this.equippedSkill === 'S1' || this.equippedSkill === 'S2') bonus += cfg.atkBonus;
    }
    if (this.loneAtkBonus > 0 && this.isAlone()) bonus += this.loneAtkBonus;
    this.atk = this.baseAtk * (1 + bonus);

    const aspd = this.swordsmanshipActive ? this.swordAspd : 0;
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  // All of Texas's damage goes through these two so kills can be credited to her.
  damage(enemy, mult, type = 'PHYSICAL') {
    if (!enemy || enemy.isDead) return 0;
    const dealt = CombatEngine.dealDamage(this, enemy, mult, type);
    if (enemy.isDead) this.onEnemyDefeated();
    return dealt;
  }

  flatArts(enemy, amount) {
    if (!enemy || enemy.isDead) return 0;
    const dealt = CombatEngine.dealFlatDamage(enemy, amount, 'ARTS');
    if (enemy.isDead) this.onEnemyDefeated();
    return dealt;
  }

  // All enemies inside the 3x3 surrounding block (including aerial & stealth).
  surroundingEnemies() {
    return CombatEngine.state.enemies.filter(e =>
      !e.isDead &&
      Math.abs(e.x - this.x) <= SURROUND_HALF_SIZE &&
      Math.abs(e.y - this.y) <= SURROUND_HALF_SIZE
    );
  }

  // Up to `max` targetable enemies inside S3's 3x3 range, aerial included.
  enemiesInSurroundingRange(max) {
    const list = CombatEngine.state.enemies.filter(e =>
      !e.isDead &&
      (!e.isStealth || e.blockedBy) &&
      (this.blockedEnemies.includes(e) ||
        (Math.abs(e.x - this.x) <= SURROUND_HALF_SIZE &&
         Math.abs(e.y - this.y) <= SURROUND_HALF_SIZE))
    );
    list.sort((a, b) => {
      const ab = this.blockedEnemies.includes(a) ? 0 : 1;
      const bb = this.blockedEnemies.includes(b) ? 0 : 1;
      if (ab !== bb) return ab - bb;
      return a.distanceToGoal - b.distanceToGoal;
    });
    return list.slice(0, max);
  }

  // Multiplicative -25% RES debuff, non-stacking (refreshes duration if already affected).
  applyResDown(enemy, pct, duration) {
    if (!enemy || enemy.isDead) return;
    const existing = this.resDebuffs.get(enemy);
    if (existing) {
      existing.remaining = Math.max(existing.remaining, duration);
      return;
    }
    const baseRes = Math.max(0, enemy.res || 0);
    const applied = baseRes * pct;
    enemy.res = baseRes - applied;
    this.resDebuffs.set(enemy, { remaining: duration, amount: applied });
  }

  clearDebuffs() {
    for (const [enemy, d] of this.resDebuffs) {
      if (!enemy.isDead) enemy.res = (enemy.res || 0) + d.amount;
    }
    this.resDebuffs.clear();
    this.silenced.clear();
  }

  tickDebuffs(dt) {
    const cfg = this.skills.S1;
    for (const [enemy, entry] of [...this.silenced]) {
      if (enemy.isDead) { this.silenced.delete(enemy); continue; }
      this.flatArts(enemy, cfg.dotPerSec * dt);
      entry.remaining -= dt;
      entry.fxTimer += dt;
      if (entry.fxTimer >= SILENCE_FX_INTERVAL) {
        entry.fxTimer -= SILENCE_FX_INTERVAL;
        if (!enemy.isDead) silenceDotFx(enemy);
      }
      if (entry.remaining <= 0) this.silenced.delete(enemy);
    }

    for (const [enemy, d] of [...this.resDebuffs]) {
      d.remaining -= dt;
      if (d.remaining <= 0 || enemy.isDead) {
        if (!enemy.isDead) enemy.res = (enemy.res || 0) + d.amount;
        this.resDebuffs.delete(enemy);
      }
    }
  }

  beginPassiveSkill() {
    const cfg = this.getEquippedSkillConfig();
    if (!cfg) return;
    this.skillActive = true;
    this.skillTimer = cfg.duration;
    this.sp = 0;
    this.refreshStats(); // ATK buff must be live before the opening burst
    this.onSkillStart();
  }

  triggerTexasTradition() {
    this.pendingTradition = false;
    if (!this.isDeployed || this.isDead) return;
    this.hp = this.maxHp;
    traditionHealFx(this.x, this.y);
    this.beginPassiveSkill();
  }

  // Texas Tradition: once turned ON (1s after deploy), first kill fully heals her
  // and reactivates the passive skill (deferred until recovery if disabled/Necrosis).
  onEnemyDefeated() {
    this.defeatedThisDeployment = true;
    this.firstKillDone = true;

    if (!this.traditionEnabled || this.traditionTriggered) return;
    this.traditionTriggered = true;

    if (this.isDisabledOrNecrosis()) {
      this.pendingTradition = true;
      return;
    }
    this.triggerTexasTradition();
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    if (this.isDeployed && !this.isDead && !this.traditionEnabled) {
      this.deployElapsed += dt;
      if (this.deployElapsed >= TRADITION_ARM_DELAY) {
        this.traditionEnabled = true;
      }
    }

    this.refreshStats();
    if (this.isDeployed && !this.isDead) this.tickDebuffs(dt);
    super.update(dt, stageEngine);

    // Activate deferred Texas Tradition the moment she recovers from disable/Necrosis.
    if (this.pendingTradition && this.isDeployed && !this.isDead && !this.isDisabledOrNecrosis()) {
      this.triggerTexasTradition();
    }
  }

  resetRuntime() {
    this.skillActive = false;
    this.skillTimer = 0;
    this.rainTimer = 0;
    this.initialRainLanded = false;
    this.deployElapsed = 0;
    this.traditionEnabled = false;
    this.traditionTriggered = false;
    this.pendingTradition = false;
    this.firstKillDone = false;
    this.deployId += 1; // invalidates pending timers
    this.s3CycleId += 1;
    this.clearDebuffs();
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
  }

  onDeploy() {
    this.resetRuntime();
    this.defeatedThisDeployment = false;
    this.beginPassiveSkill();
  }

  onRetreat() {
    this.resetRuntime();
  }

  onFatalDamage() {
    this.resetRuntime();
    return false;
  }

  // Texas Swordsmanship: -X% damage taken until the first kill
  modifyAllyIncomingDamage(ally, amount) {
    if (ally !== this || !this.swordsmanshipActive) return amount;
    return amount * (1 - this.swordReduction);
  }

  // ───────────────────────── Skills ─────────────────────────

  onSkillStart() {
    const id = this.deployId;
    const alive = () => id === this.deployId && this.isDeployed && !this.isDead;

    if (this.equippedSkill === 'S1') {
      arcFx(this.x, this.y, 0.58, -Math.PI * 0.75, Math.PI * 1.5, { color: FX_MAGENTA, duration: 0.32 });
    } else if (this.equippedSkill === 'S2') {
      const cfg = this.skills.S2;
      downpourBurstFx(this.x, this.y, SURROUND_HALF_SIZE);
      this.surroundingEnemies().forEach(e => {
        this.damage(e, cfg.burstMult, 'ARTS');
        this.applyResDown(e, cfg.resDownPct, cfg.resDuration);
      });
    } else if (this.equippedSkill === 'S3') {
      const cfg = this.skills.S3;
      const cycleId = ++this.s3CycleId;
      this.rainTimer = 0;
      this.initialRainLanded = false;

      swordRainTelegraphFx(this.x, this.y, cfg.firstRainDelay);

      // Lead-in giant sword drops just before the 0.67s burst lands.
      const leadDrop = 0.18;
      SkillEffectEngine.setTimer(Math.max(0, cfg.firstRainDelay - leadDrop), () => {
        if (!alive() || cycleId !== this.s3CycleId) return;
        swordRainDropFx({ x: this.x, y: this.y }, {
          fallTime: leadDrop, lingerTime: 0.35, scale: 1.45, color: FX_VIOLET, accentColor: FX_GOLD
        });
        const targets = this.surroundingEnemies().slice(0, 6);
        targets.forEach((e, idx) => {
          swordRainDropFx(e, {
            fallTime: leadDrop, lingerTime: 0.25, scale: 1.05,
            color: idx % 2 ? FX_MAGENTA : FX_VIOLET, accentColor: FX_GOLD
          });
        });
      });

      SkillEffectEngine.setTimer(cfg.firstRainDelay, () => {
        if (!alive() || cycleId !== this.s3CycleId) return;
        this.initialRainLanded = true;
        this.rainTimer = 0;
        CombatEngine.spawnVisualEffect('RING', {
          x: this.x, y: this.y, radius: SURROUND_HALF_SIZE, color: FX_VIOLET, duration: 0.42
        });
        this.surroundingEnemies().forEach(e => {
          for (let i = 0; i < cfg.burstHits; i++) this.damage(e, cfg.burstMult, 'ARTS');
          SkillEffectEngine.applyStatus(e, 'STUN', cfg.stun);
        });
      });
    }
  }

  onSkillTick(dt) {
    if (this.equippedSkill !== 'S3' || !this.initialRainLanded) return;
    const cfg = this.skills.S3;
    const id = this.deployId;
    const alive = () => id === this.deployId && this.isDeployed && !this.isDead;

    this.rainTimer += dt;
    while (this.rainTimer >= cfg.rainInterval) {
      this.rainTimer -= cfg.rainInterval;
      const targets = this.enemiesInSurroundingRange(cfg.rainTargets);
      targets.forEach((e, idx) => {
        // Lesser Sword Rains have a trigger delay of up to 0.3s (0.12s, 0.20s, 0.28s).
        const triggerDelay = 0.12 + idx * 0.08;
        swordRainDropFx(e, {
          fallTime: triggerDelay, lingerTime: 0.22, scale: 0.9,
          color: idx % 2 ? FX_VIOLET : FX_BLUE, accentColor: FX_GOLD
        });
        SkillEffectEngine.setTimer(triggerDelay, () => {
          if (!alive() || e.isDead) return;
          this.damage(e, cfg.rainMult, 'ARTS');
          SkillEffectEngine.applyStatus(e, 'STUN', cfg.rainStun);
        });
      });
    }
  }

  onAttack(primaryTarget) {
    const s = this.skillActive ? this.equippedSkill : null;
    const angle = this.getDirectionAngle();
    this.fxFlip = !this.fxFlip;

    if (s === 'S2') {
      const cfg = this.skills.S2;
      crossFx(primaryTarget.x, primaryTarget.y, angle, {
        len: 1.05, width: 2.8, color: FX_BLUE, duration: 0.22
      });
      for (let i = 0; i < cfg.hits; i++) {
        if (primaryTarget.isDead) break;
        this.damage(primaryTarget, 1.0, 'ARTS');
      }
      // Non-stacking RES debuff: additional attacks on an affected target refresh duration.
      if (!primaryTarget.isDead && this.resDebuffs.has(primaryTarget)) {
        this.applyResDown(primaryTarget, cfg.resDownPct, cfg.resDuration);
        resShredGlintFx(primaryTarget.x, primaryTarget.y);
      }
      return;
    }

    slashFx(primaryTarget.x, primaryTarget.y, angle + (this.fxFlip ? 0.85 : -0.85), {
      len: 0.9, width: 2.5, color: s === 'S1' ? FX_MAGENTA : FX_BLUE, duration: 0.19
    });
    this.damage(primaryTarget, 1.0, this.damageType);

    if (s === 'S1' && !primaryTarget.isDead) {
      const cfg = this.skills.S1;
      const existing = this.silenced.get(primaryTarget);
      if (existing) {
        existing.remaining = cfg.silence;
      } else {
        this.silenced.set(primaryTarget, { remaining: cfg.silence, fxTimer: 0 });
      }
      silenceDotFx(primaryTarget);
      // SILENCE has no engine effect yet; stored so enemies/UI can read it.
      SkillEffectEngine.applyStatus(primaryTarget, 'SILENCE', cfg.silence);
    }
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const py = cy + tileSize * 0.34 + 5;
    const r = Math.max(2.5, tileSize * 0.055);
    const traditionReady = this.traditionEnabled && !this.traditionTriggered;

    // Subtle talent pips below her shape: blue = Swordsmanship, gold = Tradition ON & ready
    if (this.swordsmanshipActive || traditionReady) {
      ctx.save();
      const drawDiamond = (px, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r, py);
        ctx.lineTo(px, py + r);
        ctx.lineTo(px - r, py);
        ctx.closePath();
        ctx.fill();
      };
      if (this.swordsmanshipActive && traditionReady) {
        drawDiamond(cx - r * 1.4, FX_BLUE);
        drawDiamond(cx + r * 1.4, FX_GOLD);
      } else if (this.swordsmanshipActive) {
        drawDiamond(cx, FX_BLUE);
      } else {
        drawDiamond(cx, FX_GOLD);
      }
      ctx.restore();
    }

    // Passive skills have no SP bar, so show the remaining duration
    const cfg = this.getEquippedSkillConfig();
    if (!cfg || !this.skillActive) return;
    const ratio = Math.max(0, this.skillTimer / (cfg.duration || 1));
    const barW = tileSize * 0.72;
    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - barW / 2, cy - tileSize * 0.34 - 6, barW, 3);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(cx - barW / 2, cy - tileSize * 0.34 - 6, barW * ratio, 3);
    ctx.restore();
  }
}