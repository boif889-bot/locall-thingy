import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Tragodia — 6★ Supporter (Ritualist), Victoria.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), RIT-X module at stage 3.
 *
 * Nervous Impairment (NI) is implemented entirely in this file: each enemy gets an `_ni` meter
 * {value, burst, cd, marked}. Reaching the threshold bursts it; while bursting, enemies take the
 * ASPD penalty from Descend into Dream; after the burst the meter is on cooldown.
 *
 * APPROX / PLACEHOLDER values (not readable from the wiki screenshots) are in the constants below.
 */

// Range from the wiki diagram: 4 columns x 3 rows, Tragodia in the 2nd column (local +x = forward).
const BASE_RANGE = [];
for (let x = -1; x <= 2; x++) for (let y = -1; y <= 1; y++) BASE_RANGE.push({ x, y });
// APPROX: S3 "Attack Range expands" (diagram not readable).
const S3_RANGE = [...BASE_RANGE, { x: 3, y: -1 }, { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 1, y: -2 }, { x: 1, y: 2 }];

// ── Nervous Impairment tuning (PLACEHOLDER: not on the pages provided) ──
const NI_THRESHOLD = { NORMAL: 1000, ELITE: 1500, BOSS: 2000 };
const BASE_NI_PER_HIT = 0.5;     // x ATK of NI from her normal trait (talent adds on top)
const BURST_DURATION = 10;       // seconds an enemy stays "under burst effect"
const NI_COOLDOWN = 10;          // seconds after a burst before NI can build again
const BURST_DAMAGE_ATK = 1.0;    // Arts burst damage, x ATK

const CAGE_DURATION = 6;         // PLACEHOLDER: Cage of Chaos effect not on the pages provided
const CAGE_RADIUS = 0.9;

// ── Blood's Whisper (summon, simulated as a map object) ──
const WHISPER_RANGE = 2.4;       // diamond of radius 2 tiles (Manhattan), with half-tile slack
const WHISPER_LURE_SPEED = 2.6;  // tiles/s
const WHISPER_TICK = 0.5;
const WHISPER_MAX_LURED = 4;
const WHISPER_SEARCH_RADIUS = 7; // tiles around Tragodia where the AI may place it

export class Tragodia extends BaseOperator {
  constructor(equippedSkill = 'S2', equippedModule = null, potential = 0) {
    // Potentials: P2 DP-1, P3 Mind Over Matter +3%, P4 ATK +23, P5 Descend into Dream ASPD-4, P6 DP-1
    const cost = 16 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'tragodia',
      name: 'Tragodia',
      class: 'SUPPORTER',
      archetype: 'RITUALIST',
      tags: ['VICTORIA'],
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 936,
      atk: 411 + (potential >= 4 ? 23 : 0),
      def: 89,
      res: 15,
      attackInterval: 1.6,
      range: BASE_RANGE,
      traitOverrides: { redeployTime: 70 },

      // RIT-X "Heart of Tragodia", stage 3: HP+200 ATK+42, NI +18% vs Elite/Leader,
      // Descend into Dream ASPD -20 (= 12 + 8) and 90 points (= 70 + 20).
      modules: {
        RIT_X: {
          name: 'RIT-X Heart of Tragodia',
          stats: { hp: 200, atk: 42 },
          moduleUpgrades: { eliteNiMult: 1.18, dreamAspdBonus: 8, dreamPointsBonus: 20 }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Offensive/auto: after 3 attacks, the next attack hits twice, Binds, and boosts NI taken.
        S1: {
          spType: 'ON_ATTACK', spCost: 3, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          atkMult: 1.3, bindSec: 3, niMult: 1.6
        },
        // Auto, unlimited once triggered: Blood's Whisper becomes available.
        S2: {
          spType: 'PER_SECOND', spCost: 28, initSp: 0, duration: 1e9, trigger: 'AUTO', mastery: 1,
          aspd: 30, splashRadius: 1.5,
          whisperDp: 5, whisperCooldown: 25, lureSec: 10, slowSec: 6,
          whisperAtkMult: 1.3, whisperNiAtk: 0.20
        },
        // Manual: ATK +105%, marked enemies build NI, burst leaves a Cage of Chaos.
        S3: {
          spType: 'PER_SECOND', spCost: 40, initSp: 22, duration: 30, trigger: 'MANUAL', mastery: 1,
          atkBonus: 1.05, markedNiAtkPerSec: 0.10, cooldownRecoveryMult: 1.5
        }
      }
    });

    this.potential = potential;
    this.baseRange = BASE_RANGE;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;

    // Module-driven values (merged onto `this` by BaseOperator when the module is equipped)
    this.eliteNiMult ??= 1;
    this.dreamAspdBonus ??= 0;
    this.dreamPointsBonus ??= 0;

    // Talents (E2)
    const p3 = potential >= 3 ? 0.03 : 0;
    this.mindMain = 0.30 + p3;   // Mind Over Matter: extra NI on the target
    this.mindSplash = 0.20 + p3; // ... and on enemies around it
    this.dreamAspd = 12 + (potential >= 5 ? 4 : 0) + this.dreamAspdBonus;
    this.dreamPoints = 70 + this.dreamPointsBonus;

    this.s1Armed = false;
    this.whisperCd = 0;
    this.cages = [];
    this.hud = null;
    this.stageEngine = null;
  }

  // ───────────────────────── State helpers ─────────────────────────

  get s2Active() { return this.skillActive && this.equippedSkill === 'S2'; }
  get s3Active() { return this.skillActive && this.equippedSkill === 'S3'; }

  recomputeStats() {
    let atkMult = 1;
    let aspd = 0;
    if (this.s2Active) aspd = this.skills.S2.aspd;
    if (this.s3Active) atkMult += this.skills.S3.atkBonus;
    this.atk = this.baseAtk * atkMult;
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  spawnObj(def) {
    SkillEffectEngine.spawnMapObject(def);
    return SkillEffectEngine.mapObjects[SkillEffectEngine.mapObjects.length - 1];
  }

  // ───────────────────────── Nervous Impairment ─────────────────────────

  getNI(enemy) {
    if (!enemy._ni) {
      enemy._ni = { value: 0, burst: 0, cd: 0, marked: false, baseInterval: enemy.attackInterval };
    }
    return enemy._ni;
  }

  isBursting(enemy) { return (enemy._ni?.burst ?? 0) > 0; }

  niThreshold(enemy) {
    return enemy.niThreshold ?? NI_THRESHOLD[enemy.rank] ?? NI_THRESHOLD.NORMAL;
  }

  // Returns true if this application made the enemy burst.
  addNI(enemy, amount, boostable = true) {
    if (!enemy || enemy.isDead) return false;
    const ni = this.getNI(enemy);
    if (ni.burst > 0 || ni.cd > 0) return false;

    let amt = amount;
    if (boostable && SkillEffectEngine.hasStatus(enemy, 'NI_BOOST')) amt *= enemy._niBoostMult || 1;
    if (enemy.rank === 'ELITE' || enemy.rank === 'BOSS') amt *= this.eliteNiMult;
    if (this.s3Active) ni.marked = true;

    ni.value += amt;
    if (ni.value >= this.niThreshold(enemy)) {
      this.burst(enemy);
      return true;
    }
    return false;
  }

  burst(enemy) {
    const ni = this.getNI(enemy);
    ni.value = 0;
    ni.burst = BURST_DURATION;
    ni.marked = false;
    CombatEngine.spawnVisualEffect('RING', { x: enemy.x, y: enemy.y, radius: 0.8, color: '#d946ef', duration: 0.4 });
    CombatEngine.dealFlatDamage(enemy, this.atk * BURST_DAMAGE_ATK, 'ARTS');
    if (this.s3Active) this.spawnCage(enemy.x, enemy.y);
  }

  // Mind Over Matter: applied before the attack damage lands.
  applyTalentNI(target) {
    const splashRadius = this.s2Active ? this.skills.S2.splashRadius : 1.3;
    this.addNI(target, (BASE_NI_PER_HIT + this.mindMain) * this.atk);
    for (const e of CombatEngine.getEnemiesInRadius(target.x, target.y, splashRadius)) {
      if (e !== target) this.addNI(e, this.mindSplash * this.atk);
    }
  }

  strike(target, atkMult) {
    this.applyTalentNI(target);
    if (!target.isDead) CombatEngine.dealDamage(this, target, atkMult, 'ARTS');
  }

  // Per-frame upkeep of every enemy's NI state, ASPD debuff and attack hook.
  tickEnemies(dt) {
    for (const enemy of CombatEngine.state.enemies) {
      if (enemy.isDead) continue;
      const ni = this.getNI(enemy);

      // Descend into Dream: hook the enemy's attacks once
      if (!enemy._niListeners) {
        enemy._niListeners = new Set();
        const original = enemy.onAttack;
        enemy.onAttack = function (target) {
          for (const l of enemy._niListeners) if (l.beforeEnemyAttack(enemy)) return undefined;
          return original ? original.call(enemy, target) : undefined;
        };
      }
      enemy._niListeners.add(this);

      if (ni.burst > 0) {
        ni.burst -= dt;
        if (ni.burst <= 0) { ni.burst = 0; ni.cd = NI_COOLDOWN; }
      } else if (ni.cd > 0) {
        const fast = this.s3Active && CombatEngine.isTileInOperatorRange(this, enemy.x, enemy.y);
        ni.cd = Math.max(0, ni.cd - dt * (fast ? this.skills.S3.cooldownRecoveryMult : 1));
      } else if (ni.marked && this.s3Active) {
        this.addNI(enemy, this.atk * this.skills.S3.markedNiAtkPerSec * dt, false);
      }

      // ASPD -X while under burst effect (interval / ((100 - X) / 100))
      const down = ni.burst > 0 ? this.dreamAspd : 0;
      enemy.attackInterval = ni.baseInterval / ((100 - down) / 100);
    }
  }

  // Called by the patched enemy.onAttack. Returns true to cancel that attack (NI burst interrupts it).
  beforeEnemyAttack(enemy) {
    if (!this.isDeployed || this.isDead) return false;
    if (!CombatEngine.isTileInOperatorRange(this, enemy.x, enemy.y)) return false;
    return this.addNI(enemy, this.dreamPoints, false);
  }

  restoreEnemies() {
    for (const enemy of CombatEngine.state.enemies) {
      const ni = enemy._ni;
      if (!ni) continue;
      enemy.attackInterval = ni.baseInterval;
      ni.burst = 0;
      ni.marked = false;
    }
  }

  // ───────────────────────── S3: Cage of Chaos ─────────────────────────

  spawnCage(x, y) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    this.cages = this.cages.filter(c => SkillEffectEngine.mapObjects.includes(c.obj));
    const existing = this.cages.find(c => c.x === cx && c.y === cy);
    if (existing) { existing.obj.elapsed = 0; return; }

    const obj = this.spawnObj({
      duration: CAGE_DURATION,
      onTick: () => {
        for (const e of CombatEngine.getEnemiesInRadius(cx, cy, CAGE_RADIUS, false)) {
          SkillEffectEngine.applyStatus(e, 'SLOW', 0.3); // PLACEHOLDER effect
        }
      },
      onDraw: (ctx, tileSize, o) => {
        const px = cx * tileSize;
        const py = cy * tileSize;
        ctx.globalAlpha = Math.max(0.35, 1 - o.elapsed / o.duration);
        ctx.strokeStyle = '#d946ef';
        ctx.fillStyle = 'rgba(217, 70, 239, 0.14)';
        ctx.lineWidth = 2;
        ctx.fillRect(px, py, tileSize, tileSize);
        for (let i = 0; i <= 4; i++) {
          const gx = px + (tileSize * i) / 4;
          ctx.beginPath(); ctx.moveTo(gx, py); ctx.lineTo(gx, py + tileSize); ctx.stroke();
        }
        ctx.strokeRect(px, py, tileSize, tileSize);
      }
    });
    this.cages.push({ x: cx, y: cy, obj });
  }

  // ───────────────────────── S2: Blood's Whisper ─────────────────────────

  // Manual placement UI doesn't exist yet (Known Engine Gap #2), so the whisper deploys itself
  // on the ground tile whose surroundings hold the most enemies (elites count double).
  tryDeployWhisper() {
    const cfg = this.skills.S2;
    const stage = CombatEngine.state.stage;
    if (this.whisperCd > 0 || !stage || !this.stageEngine) return;
    if (this.stageEngine.dp < cfg.whisperDp) return;

    const enemies = CombatEngine.state.enemies.filter(e => !e.isDead && !e.isAerial && !e.cannotBeBlocked);
    if (enemies.length === 0) return;
    const occupied = new Set(CombatEngine.state.operators.map(o => `${Math.round(o.x)},${Math.round(o.y)}`));
    const taken = new Set(this.whisperTiles ?? []);

    let best = null;
    const R = WHISPER_SEARCH_RADIUS;
    for (let y = Math.round(this.y) - R; y <= Math.round(this.y) + R; y++) {
      for (let x = Math.round(this.x) - R; x <= Math.round(this.x) + R; x++) {
        if (stage.getTile(x, y) !== 1 || occupied.has(`${x},${y}`) || taken.has(`${x},${y}`)) continue;
        let score = 0;
        for (const e of enemies) {
          if (Math.abs(e.x - x) + Math.abs(e.y - y) <= WHISPER_RANGE) score += e.rank === 'NORMAL' ? 1 : 2;
        }
        if (score === 0) continue;
        const d = CombatEngine.distance(this.x, this.y, x, y);
        if (!best || score > best.score || (score === best.score && d < best.d)) best = { x, y, score, d };
      }
    }
    if (!best) return;

    this.stageEngine.dp -= cfg.whisperDp;
    this.whisperCd = cfg.whisperCooldown;
    this.spawnWhisper(best.x, best.y);
  }

  spawnWhisper(tx, ty) {
    const cfg = this.skills.S2;
    const atkSnap = this.atk;
    const inField = e => !e.isDead && Math.abs(e.x - tx) + Math.abs(e.y - ty) <= WHISPER_RANGE;
    const key = `${tx},${ty}`;
    this.whisperTiles = [...(this.whisperTiles ?? []), key];
    const release = () => { this.whisperTiles = (this.whisperTiles ?? []).filter(k => k !== key); };

    let phase = 'lure';
    let tickT = 0;
    const lured = [];

    const moveToward = (e, dt) => {
      const dx = tx - e.x;
      const dy = ty - e.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.001) return 0;
      const step = Math.min(d, WHISPER_LURE_SPEED * dt);
      const mx = (dx / d) * step;
      const my = (dy / d) * step;
      const r = CombatEngine.getCollisionRadius(e);
      if (CombatEngine.isPositionClear(e.x + mx, e.y + my, r)) { e.x += mx; e.y += my; }
      else if (CombatEngine.isPositionClear(e.x + mx, e.y, r)) e.x += mx;
      else if (CombatEngine.isPositionClear(e.x, e.y + my, r)) e.y += my;
      return Math.hypot(tx - e.x, ty - e.y);
    };

    this.spawnObj({
      duration: cfg.lureSec,
      onTick: (dt, self) => {
        if (!this.isDeployed || this.isDead) { self.duration = 0; release(); return; }

        if (phase === 'lure') {
          // Gather up to 4 enemies that wander into range (elite/leader first)
          const fresh = CombatEngine.state.enemies
            .filter(e => inField(e) && !e.isAerial && !e.cannotBeBlocked && !lured.includes(e))
            .sort((a, b) => (a.rank === 'NORMAL' ? 1 : 0) - (b.rank === 'NORMAL' ? 1 : 0));
          while (lured.length < WHISPER_MAX_LURED && fresh.length) lured.push(fresh.shift());

          let arrived = false;
          for (let i = lured.length - 1; i >= 0; i--) {
            const e = lured[i];
            if (e.isDead) { lured.splice(i, 1); continue; }
            SkillEffectEngine.applyStatus(e, 'BIND', 0.2); // stop the route walk while we drag them
            if (moveToward(e, dt) < 0.15) arrived = true;
          }

          if (arrived) {
            // First arrival: the whisper vanishes and releases its burst field
            phase = 'burst';
            tickT = WHISPER_TICK; // fire the first tick immediately
            self.duration = self.elapsed + cfg.slowSec;
            CombatEngine.state.enemies.filter(inField).forEach(e => SkillEffectEngine.applyStatus(e, 'SLOW', cfg.slowSec));
          } else if (self.elapsed >= cfg.lureSec) {
            self.duration = self.elapsed; // timed out, retreats
          }
        }

        if (phase === 'burst') {
          tickT += dt;
          while (tickT >= WHISPER_TICK) {
            tickT -= WHISPER_TICK;
            for (const e of CombatEngine.state.enemies.filter(inField)) {
              CombatEngine.dealFlatDamage(e, atkSnap * cfg.whisperAtkMult, 'ARTS');
              this.addNI(e, atkSnap * cfg.whisperNiAtk, false);
            }
          }
        }

        if (self.elapsed >= self.duration) release();
      },
      onDraw: (ctx, tileSize, self) => {
        const tiles = [];
        for (let dx = -2; dx <= 2; dx++) {
          for (let dy = -2; dy <= 2; dy++) if (Math.abs(dx) + Math.abs(dy) <= 2) tiles.push([dx, dy]);
        }
        if (phase === 'lure') {
          ctx.strokeStyle = 'rgba(244, 244, 245, 0.55)';
          ctx.setLineDash([5, 5]);
          ctx.lineWidth = 1.5;
          for (const [dx, dy] of tiles) ctx.strokeRect((tx + dx) * tileSize + 2, (ty + dy) * tileSize + 2, tileSize - 4, tileSize - 4);
          ctx.setLineDash([]);
          for (const e of lured) {
            if (e.isDead) continue;
            ctx.strokeStyle = 'rgba(217, 70, 239, 0.6)';
            ctx.beginPath();
            ctx.moveTo((e.x + 0.5) * tileSize, (e.y + 0.5) * tileSize);
            ctx.lineTo((tx + 0.5) * tileSize, (ty + 0.5) * tileSize);
            ctx.stroke();
          }
          // Little white cat: round body + two ears
          const cx = (tx + 0.5) * tileSize;
          const cy = (ty + 0.5) * tileSize;
          const r = tileSize * 0.2;
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          for (const s of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(cx + s * r * 0.9, cy - r * 0.4);
            ctx.lineTo(cx + s * r * 0.6, cy - r * 1.5);
            ctx.lineTo(cx + s * r * 0.1, cy - r * 0.9);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
        } else {
          const pulse = 0.14 + 0.08 * Math.sin(self.elapsed * 10);
          ctx.fillStyle = `rgba(217, 70, 239, ${pulse})`;
          for (const [dx, dy] of tiles) ctx.fillRect((tx + dx) * tileSize, (ty + dy) * tileSize, tileSize, tileSize);
        }
      }
    });
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;
    this.recomputeStats();
    this.whisperCd = Math.max(0, this.whisperCd - dt);
    this.tickEnemies(dt);
    if (this.s2Active) this.tryDeployWhisper();
    super.update(dt, stageEngine);
  }

  resetState() {
    this.range = this.baseRange;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
    this.s1Armed = false;
    this.whisperCd = 0;
    this.whisperTiles = [];
    this.restoreEnemies();
    for (const c of this.cages) c.obj.duration = 0;
    this.cages = [];
    if (this.hud) { this.hud.duration = 0; this.hud = null; }
  }

  onDeploy() {
    this.resetState();
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
    this.spawnHud();
  }

  onRetreat() {
    this.resetState();
  }

  onSkillStart() {
    if (this.equippedSkill === 'S1') {
      this.s1Armed = true; // next attack is the empowered double hit
    } else if (this.equippedSkill === 'S3') {
      this.range = S3_RANGE;
      // Enemies already under burst effect inside range get a cage immediately
      for (const e of CombatEngine.state.enemies) {
        if (!e.isDead && this.isBursting(e) && CombatEngine.isTileInOperatorRange(this, e.x, e.y)) {
          this.spawnCage(e.x, e.y);
        }
      }
    }
  }

  onSkillEnd() {
    if (this.equippedSkill === 'S3') {
      this.range = this.baseRange;
      for (const e of CombatEngine.state.enemies) if (e._ni) e._ni.marked = false;
    }
    // S1 is an instant skill: onSkillEnd fires right after onSkillStart, so keep s1Armed.
  }

  // ───────────────────────── Attacks ─────────────────────────

  onAttack(primaryTarget) {
    let target = primaryTarget;

    // S1 and S3 prefer enemies that are not already under burst effect
    if (this.s1Armed || this.s3Active) {
      target = CombatEngine.getEnemiesInRange(this).find(e => !this.isBursting(e)) || primaryTarget;
    }

    if (this.s1Armed) {
      const cfg = this.skills.S1;
      this.s1Armed = false;
      SkillEffectEngine.applyStatus(target, 'BIND', cfg.bindSec);
      SkillEffectEngine.applyStatus(target, 'NI_BOOST', cfg.bindSec);
      target._niBoostMult = cfg.niMult;
      this.strike(target, cfg.atkMult);
      if (!target.isDead) this.strike(target, cfg.atkMult);
      return;
    }

    this.strike(target, 1.0);
  }

  // ───────────────────────── Drawing ─────────────────────────

  // NI meters drawn from a persistent map object so they appear above the enemies.
  spawnHud() {
    this.hud = this.spawnObj({
      duration: 1e9,
      onDraw: (ctx, tileSize) => {
        const t = performance.now() / 1000;
        for (const e of CombatEngine.state.enemies) {
          const ni = e._ni;
          if (e.isDead || !ni || (ni.value <= 0 && ni.burst <= 0)) continue;
          const cx = (e.x + 0.5) * tileSize;
          const cy = (e.y + 0.5) * tileSize;
          const w = tileSize * 0.5;
          const y = cy + tileSize * 0.3;
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(cx - w / 2, y, w, 4);
          if (ni.burst > 0) {
            ctx.fillStyle = '#fb923c';
            ctx.fillRect(cx - w / 2, y, w * (ni.burst / BURST_DURATION), 4);
            ctx.strokeStyle = `rgba(217, 70, 239, ${0.5 + 0.4 * Math.sin(t * 8)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, tileSize * 0.32, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            ctx.fillStyle = '#d946ef';
            ctx.fillRect(cx - w / 2, y, w * Math.min(1, ni.value / this.niThreshold(e)), 4);
          }
        }
      }
    });
  }
}
