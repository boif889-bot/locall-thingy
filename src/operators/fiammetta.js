import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Fiammetta — 6★ Sniper (Artilleryman), Lateran.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), ART-X / ART-Y modules at stage 3.
 *
 * All three skills are "Offensive Recovery": SP is gained by ATTACKING (ON_ATTACK),
 * not over time.
 *
 * Reponite is a TOGGLED skill: it needs SkillEffectEngine.deactivateOperatorSkill and
 * the main.js inspector patch (see devlog section 4D). Without them it can't be turned off.
 *
 * Every attack is a real projectile (see launchShot): damage lands when the bullet
 * arrives, not when she fires. Values marked PLACEHOLDER are not on the wiki; tune them below.
 */

// ───────────────────────── Range (wiki grids, E2) ─────────────────────────
// Local coordinates: +x = forward, y = sideways. E2 = own tile + 4 ahead, 3 rows.
const BASE_RANGE = [];
for (let y = -1; y <= 1; y++) {
  for (let x = 0; x <= 4; x++) BASE_RANGE.push({ x, y });
}
// Provocate: Attack Range +1 tile (PLACEHOLDER: modelled as one extra column, all 3 rows).
const PROVOCATE_RANGE = [...BASE_RANGE];
for (let y = -1; y <= 1; y++) PROVOCATE_RANGE.push({ x: 5, y });

// ───────────────────────── Talents ─────────────────────────
const SUFFER_TICK = 0.1;          // wiki: 0.5% of current HP every 0.1 s (rounded up)
const SUFFER_RATE = 0.005;
const VIGOR_THRESHOLD = 0.5;      // Vigor while HP >= 50% (inclusive, see refreshStats)
const VIGOR_DOUBLE = 0.8;         // effect doubled above 80% HP

// ───────────────────────── Projectiles ─────────────────────────
const NORMAL_BULLET_SPEED = 13;   // PLACEHOLDER: tiles/s

// S2 Paenitete (wiki additional info)
const MARK_COUNT = 5;             // incendiary marks per shot
const MARK_SPACING = 0.66;        // tiles between marks
const MARK_DELAY = 0.8;           // seconds from a mark appearing to detonating
const MARK_RADIUS = 1.1;
const BLAST_RADIUS = 1.5;         // final explosion at the centre of the furthest tile
const BULLET_SPEED = 14;          // PLACEHOLDER: tiles/s (wiki gives no flight speed)

// S3 Reponite (wiki additional info)
const REPONITE_OUTER_RADIUS = 2.0;   // "extends the area-of-effect to 2 tiles"
const REPONITE_INNER_RADIUS = 1.1;   // bonus damage zone around the marked tile
const REPONITE_SHELLS = 4;           // PLACEHOLDER: cosmetic shells per volley (damage is one hit)
const REPONITE_SHELL_SPEED = 9;      // PLACEHOLDER: tiles/s
const TOGGLE_DURATION = 1e9;         // "unlimited": big finite number keeps the SP bar maths sane

// ───────────────────────── Visual effects ─────────────────────────
// Minimalist vector FX drawn through SkillEffectEngine map objects. Tile coordinates.
const C_ORANGE = '#fb923c';
const C_RED = '#ef4444';
const C_GOLD = '#fde047';
const C_WHITE = '#ffffff';

const px = (v, ts) => (v + 0.5) * ts;
const clamp01 = v => Math.max(0, Math.min(1, v));
const easeOut = p => 1 - (1 - p) * (1 - p);

// Expanding ring(s) + soft fill + optional radial sparks and white core flash.
function burst({ x, y, radius, color, duration = 0.4, delay = 0, sparks = 0, rings = 1, fill = 0.16, core = false }) {
  const angles = Array.from({ length: sparks }, (_, i) => (i / sparks) * Math.PI * 2 + Math.random() * 0.35);
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      if (obj.elapsed < delay) return;
      const p = clamp01((obj.elapsed - delay) / duration);
      const e = easeOut(p);
      const cx = px(x, ts);
      const cy = px(y, ts);
      ctx.lineCap = 'round';

      if (fill > 0) {
        ctx.globalAlpha = fill * (1 - p);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, cy, radius * ts * e, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let k = 0; k < rings; k++) {
        const pk = clamp01((p - k * 0.18) / (1 - k * 0.18));
        if (pk <= 0) continue;
        ctx.globalAlpha = 1 - pk;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, 3 - k);
        ctx.beginPath();
        ctx.arc(cx, cy, radius * ts * (0.25 + 0.75 * easeOut(pk)), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (sparks > 0) {
        ctx.strokeStyle = C_WHITE;
        ctx.lineWidth = 1.5;
        for (const a of angles) {
          const r1 = radius * ts * (0.3 + 0.7 * e);
          const r2 = r1 + ts * 0.28 * (1 - p);
          ctx.globalAlpha = 1 - p;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
          ctx.stroke();
        }
      }
      if (core) {
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = C_WHITE;
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.32 * (1 - p), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

// Short fan of lines + flash just in front of the muzzle.
function muzzleFlash(x, y, dx, dy, color, scale = 1, duration = 0.14) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const base = Math.atan2(uy, ux);
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw: (ctx, ts, obj) => {
      const p = clamp01(obj.elapsed / duration);
      const bx = px(x + ux * 0.4, ts);
      const by = px(y + uy * 0.4, ts);
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineWidth = 2;
      for (const a of [-0.45, 0, 0.45]) {
        const l = ts * 0.4 * scale * (0.5 + 0.5 * p);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(base + a) * l, by + Math.sin(base + a) * l);
        ctx.stroke();
      }
      ctx.fillStyle = C_WHITE;
      ctx.beginPath();
      ctx.arc(bx, by, ts * 0.1 * scale * (1 - p), 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

// A real projectile: glowing head + fading trail, optional arc and tracking.
// `onArrive(pos)` fires the frame it lands (that is where damage is dealt).
function launchShot({ from, to, getTarget = null, speed, color, size = 0.09, trail = 0.7, arc = 0, delay = 0, onArrive }) {
  const dist = Math.max(0.3, Math.hypot(to.x - from.x, to.y - from.y));
  const flight = dist / speed;
  let end = { x: to.x, y: to.y };
  let arrived = false;

  SkillEffectEngine.spawnMapObject({
    duration: delay + flight,
    onTick: (dt, self) => {
      if (getTarget) {
        const tg = getTarget();
        if (tg && !tg.isDead) end = { x: tg.x, y: tg.y };
      }
      if (!arrived && self.elapsed >= self.duration) {
        arrived = true;
        onArrive?.({ x: end.x, y: end.y });
      }
    },
    onDraw: (ctx, ts, obj) => {
      if (arrived || obj.elapsed < delay) return;
      const t = clamp01((obj.elapsed - delay) / flight);
      const at = (tt) => ({
        x: px(from.x + (end.x - from.x) * tt, ts),
        y: px(from.y + (end.y - from.y) * tt, ts) - Math.sin(Math.PI * tt) * arc * ts
      });

      ctx.lineCap = 'round';
      const segs = 5;
      const trailT = Math.min(t, trail / dist);
      for (let k = 0; k < segs; k++) {
        const t1 = t - (trailT * (k + 1)) / segs;
        if (t1 < 0) break;
        const a = at(t - (trailT * k) / segs);
        const b = at(t1);
        ctx.globalAlpha = 0.6 * (1 - k / segs);
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, ts * size * 1.6 * (1 - (k / segs) * 0.7));
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const h = at(t);
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(h.x, h.y, ts * size * 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = C_WHITE;
      ctx.beginPath();
      ctx.arc(h.x, h.y, ts * size, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

export class Fiammetta extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: DP -1 at P2/P6, redeploy -4s at P3, ATK +35 at P4, Herald +3 at P5
    const cost = 29 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'fiammetta',
      name: 'Fiammetta',
      class: 'SNIPER',
      archetype: 'ARTILLERYMAN', // AOE Physical splash
      // E2 Lv.1 (pot 0, no trust bonus)
      level: 'E2_LV1',
      cost,
      block: 1,
      hp: 1540,
      atk: 671 + (potential >= 4 ? 35 : 0),
      def: 132,
      res: 0,
      attackInterval: 2.8,
      range: BASE_RANGE,
      // The ARTILLERYMAN preset has hitsAerial: true, but real Artillerymen are ground-only.
      traitOverrides: { redeployTime: potential >= 3 ? 66 : 70, hitsAerial: false },

      modules: {
        // ART-X "A Long Journey", stage 3.
        // Stage 1: ATK +60, DEF +17, ATK 110% vs blocked enemies.
        // Stage 2: ATK +75, DEF +26, HP floor 30%, Vigor 28%.
        ART_X: {
          name: 'ART-X A Long Journey',
          stats: { atk: 85, def: 32 },
          moduleUpgrades: {
            blockedAtkMult: 1.1,   // trait: 110% ATK when attacking blocked enemies
            sufferFloorPct: 0.5,   // HP cannot drop below 50% from Sufferer of Tribulations
            vigorPct: 0.30
          }
        },
        // ART-Y "Out-Law" Special Ammunition Surplus, stage 3.
        // Stage 1: ATK +48, DEF +26, ignore 100 DEF.
        // Stage 2: ATK +60, DEF +36, Herald ASPD +27 idle / +5 with a skill active.
        ART_Y: {
          name: 'ART-Y Out-Law Special Ammunition Surplus',
          stats: { atk: 70, def: 43 },
          moduleUpgrades: {
            defIgnore: 100,        // trait: attacks ignore 100 DEF
            heraldIdleAspd: 30,
            heraldSkillAspd: 10
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8. All three are Offensive Recovery (SP per attack).
      skills: {
        // Manual, 30s: range +1 tile, ATK +75%.
        S1: {
          spType: 'ON_ATTACK', spCost: 13, initSp: 5, duration: 30, trigger: 'MANUAL', mastery: 1,
          atkBonus: 0.75
        },
        // Manual, instant: incendiary bullet. 340% blast, 5 marks at 170% each.
        S2: {
          spType: 'ON_ATTACK', spCost: 9, initSp: 0, duration: 0, trigger: 'MANUAL', mastery: 1,
          blastMult: 3.4, markMult: 1.7
        },
        // Manual, TOGGLED: barrages the tile at max range. 115% ATK in 2 tiles, 190% in 1.1 tiles.
        S3: {
          spType: 'ON_ATTACK', spCost: 18, initSp: 0, duration: TOGGLE_DURATION, trigger: 'MANUAL',
          toggle: true, mastery: 1,
          outerMult: 1.15, innerMult: 1.9
        }
      }
    });

    this.potential = potential;
    this.baseRange = BASE_RANGE;
    this.baseAtk = this.atk;                 // includes P4 and module ATK
    this.baseInterval = this.attackInterval;

    // Sufferer of Tribulations (E2): Vigor +25% ATK (x2 above 80% HP). ART-X raises it.
    this.vigorPct ??= 0.25;
    this.sufferFloorPct ??= 0;               // 0 = can only be stopped by the 1 HP floor
    this.blockedAtkMult ??= 1.0;
    this.defIgnore ??= 0;

    // Herald of Revelations (E2): ASPD +27 with no skill active (+30 at P5).
    // ART-Y stage 3: +30 idle / +10 with a skill active. The higher idle value wins.
    this.heraldIdleAspd = Math.max(this.heraldIdleAspd ?? 0, potential >= 5 ? 30 : 27);
    this.heraldSkillAspd ??= 0;

    this.sufferTimer = 0;
    this.barrageTimer = 0;
    this.fxTime = 0;
  }

  // ───────────────────────── Helpers ─────────────────────────

  hpRatio() {
    return this.maxHp > 0 ? this.hp / this.maxHp : 0;
  }

  // 0 = no Vigor, 1 = Vigor, 2 = doubled Vigor (above 80% HP)
  vigorTier() {
    const r = this.hpRatio();
    if (r > VIGOR_DOUBLE) return 2;
    if (r >= VIGOR_THRESHOLD - 1e-9) return 1;
    return 0;
  }

  // Rotate a local range offset into world tiles (same maths as getWorldRangeTiles).
  worldOffset(rx, ry = 0) {
    if (this.direction === 'DOWN') return { x: -ry, y: rx };
    if (this.direction === 'LEFT') return { x: -rx, y: -ry };
    if (this.direction === 'UP') return { x: ry, y: -rx };
    return { x: rx, y: ry };
  }

  // Furthest tile straight ahead, in whatever range is currently active.
  maxReach() {
    return Math.max(...this.range.map(t => t.x));
  }

  targetTile() {
    const o = this.worldOffset(this.maxReach(), 0);
    return { x: this.x + o.x, y: this.y + o.y };
  }

  // ATK / ASPD are recomputed from base values every frame (percent bonuses add).
  refreshStats() {
    const cfg = this.getEquippedSkillConfig();
    let bonus = 0;

    // NOTE: the wiki says "above 50%", but with ART-X stage 3 her HP floor IS 50%, so
    // a strict check would switch Vigor off the moment she reaches the floor. Inclusive here.
    const tier = this.vigorTier();
    if (tier > 0) bonus += this.vigorPct * tier;

    if (this.skillActive && this.equippedSkill === 'S1') bonus += cfg.atkBonus;
    this.atk = this.baseAtk * (1 + bonus);

    const aspd = this.skillActive ? this.heraldSkillAspd : this.heraldIdleAspd;
    this.attackInterval = this.baseInterval / (1 + aspd / 100);
  }

  // Every damage call goes through here. It does NOT use CombatEngine.dealDamage because
  // that draws a straight hit line; projectiles are our own visuals now. `atk` is the
  // value snapshotted when the bullet was fired. ART-Y's "ignore 100 DEF" applies here.
  strike(enemy, atkMult, damageType = 'PHYSICAL', atk = this.atk) {
    if (!enemy || enemy.isDead || enemy.isInvulnerable) return 0;
    const raw = atk * atkMult;
    let dmg;
    if (damageType === 'PHYSICAL' && this.defIgnore > 0) {
      const original = enemy.def;
      enemy.def = Math.max(0, (original || 0) - this.defIgnore);
      try {
        dmg = CombatEngine.computeDamage(raw, enemy, damageType);
      } finally {
        enemy.def = original;
      }
    } else {
      dmg = CombatEngine.computeDamage(raw, enemy, damageType);
    }
    enemy.takeDamage(dmg, this, damageType);
    return dmg;
  }

  // Area hit with visuals.
  blast(x, y, radius, atkMult, atk, fx = {}) {
    burst({ x, y, radius, color: C_ORANGE, duration: 0.4, sparks: 6, ...fx });
    for (const enemy of CombatEngine.getEnemiesInRadius(x, y, radius, this.hitsAerial)) {
      this.strike(enemy, atkMult, 'PHYSICAL', atk);
    }
  }

  resetSkillState() {
    this.skillActive = false;
    this.skillTimer = 0;
    this.range = this.baseRange;
    this.attackTimer = 0;
    this.barrageTimer = 0;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval / (1 + this.heraldIdleAspd / 100);
  }

  // ───────────────────────── Talent: Sufferer of Tribulations ─────────────────────────

  sufferTick() {
    const floor = Math.max(1, this.maxHp * this.sufferFloorPct);
    if (this.hp <= floor) return;
    const loss = Math.ceil(this.hp * SUFFER_RATE);
    this.hp = Math.max(floor, this.hp - loss);
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.fxTime += dt;

    if (this.isDeployed && !this.isDead) {
      this.sufferTimer += dt;
      while (this.sufferTimer >= SUFFER_TICK) {
        this.sufferTimer -= SUFFER_TICK;
        this.sufferTick();
      }
    }

    this.refreshStats();

    // Reponite replaces normal attacks: park the engine's attack timer and run our own
    // barrage schedule, which fires even with no enemy in range.
    if (this.skillActive && this.equippedSkill === 'S3' && this.isDeployed && !this.isDead) {
      this.attackTimer = 1e6;
      const disabled =
        SkillEffectEngine.hasStatus(this, 'STUN') || SkillEffectEngine.hasStatus(this, 'FROZEN');
      if (!disabled) {
        this.barrageTimer -= dt * (SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0);
        if (this.barrageTimer <= 0) {
          this.fireBarrage();
          this.barrageTimer = this.attackInterval;
        }
      }
    }

    super.update(dt, stageEngine);
  }

  onDeploy() {
    this.resetSkillState();
    this.sufferTimer = 0;
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
  }

  onRetreat() {
    this.resetSkillState();
  }

  onSkillStart() {
    this.refreshStats(); // bullets snapshot ATK, so make sure it is current first
    if (this.equippedSkill === 'S1') {
      this.range = PROVOCATE_RANGE;
      // Provocate: double flare around her
      burst({ x: this.x, y: this.y, radius: 2.2, color: C_ORANGE, duration: 0.55, rings: 2, sparks: 12, core: true });
    } else if (this.equippedSkill === 'S2') {
      this.castPaenitete();
    } else if (this.equippedSkill === 'S3') {
      this.barrageTimer = 0; // first volley on the next frame
      const t = this.targetTile();
      burst({ x: this.x, y: this.y, radius: 1.4, color: C_ORANGE, duration: 0.4, sparks: 8 });
      burst({ x: t.x, y: t.y, radius: REPONITE_OUTER_RADIUS, color: C_RED, duration: 0.55, rings: 2, fill: 0.06 });
    }
    this.refreshStats();
  }

  onSkillEnd() {
    if (this.equippedSkill === 'S1') {
      this.range = this.baseRange;
      burst({ x: this.x, y: this.y, radius: 1.2, color: '#94a3b8', duration: 0.35, fill: 0.08 });
    } else if (this.equippedSkill === 'S3') {
      // Hand control back to the normal attack timer without a free instant shot.
      this.attackTimer = Math.max(0, this.barrageTimer);
      const t = this.targetTile();
      burst({ x: t.x, y: t.y, radius: REPONITE_OUTER_RADIUS, color: '#94a3b8', duration: 0.35, fill: 0.05 });
    }
  }

  // ───────────────────────── Normal attack ─────────────────────────
  // A real bullet flies to the target and splashes on arrival (Artilleryman AOE Physical).
  onAttack(primaryTarget) {
    const atk = this.atk; // snapshot: damage is decided when she fires
    const from = { x: this.x, y: this.y };
    muzzleFlash(this.x, this.y, primaryTarget.x - this.x, primaryTarget.y - this.y, C_GOLD, 0.8);

    launchShot({
      from,
      to: { x: primaryTarget.x, y: primaryTarget.y },
      getTarget: () => primaryTarget,
      speed: NORMAL_BULLET_SPEED,
      color: C_GOLD,
      size: 0.075,
      trail: 0.6,
      onArrive: (pt) => this.normalImpact(pt, primaryTarget, atk)
    });
  }

  normalImpact(pt, primaryTarget, atk) {
    burst({ x: pt.x, y: pt.y, radius: this.splashRadius, color: C_GOLD, duration: 0.28, fill: 0.14 });
    const targets = CombatEngine.getEnemiesInRadius(pt.x, pt.y, this.splashRadius, this.hitsAerial);
    if (!primaryTarget.isDead && !targets.includes(primaryTarget)) targets.push(primaryTarget);
    for (const enemy of targets) {
      // ART-X trait: ATK 110% when attacking blocked enemies (normal attacks only).
      const mult = this.blockedAtkMult > 1 && this.blockedEnemies.includes(enemy)
        ? this.blockedAtkMult : 1.0;
      this.strike(enemy, mult, this.damageType, atk);
    }
  }

  // ───────────────────────── S2: Paenitete ─────────────────────────

  castPaenitete() {
    const cfg = this.skills.S2;
    const atk = this.atk;
    const u = this.worldOffset(1, 0); // unit vector for the facing direction
    const reach = this.maxReach();
    const target = { x: this.x + u.x * reach, y: this.y + u.y * reach };
    const from = { x: this.x, y: this.y };

    muzzleFlash(this.x, this.y, u.x, u.y, C_ORANGE, 1.6, 0.22);
    burst({ x: this.x + u.x * 0.4, y: this.y + u.y * 0.4, radius: 0.9, color: C_ORANGE, duration: 0.3, sparks: 6 });

    // Fat incendiary round with a long comet trail; blows up on the furthest tile.
    launchShot({
      from,
      to: target,
      speed: BULLET_SPEED,
      color: C_ORANGE,
      size: 0.16,
      trail: 1.6,
      onArrive: (pt) => this.blast(pt.x, pt.y, BLAST_RADIUS, cfg.blastMult, atk,
        { color: C_RED, duration: 0.6, rings: 2, sparks: 12, fill: 0.24, core: true })
    });

    // Incendiary marks: one every 0.66 tiles as the round flies past, 5 in total.
    for (let i = 1; i <= MARK_COUNT; i++) {
      const dist = i * MARK_SPACING;
      if (dist >= reach) break;
      const mx = this.x + u.x * dist;
      const my = this.y + u.y * dist;
      SkillEffectEngine.setTimer(dist / BULLET_SPEED, () => this.placeMark(mx, my, cfg.markMult, atk));
    }
  }

  placeMark(x, y, atkMult, atk) {
    let done = false;
    SkillEffectEngine.spawnMapObject({
      x, y,
      duration: MARK_DELAY,
      onDraw: (ctx, ts, obj) => {
        const p = clamp01(obj.elapsed / MARK_DELAY);
        const hot = p > 0.82; // flashes white right before it goes off
        const cx = px(x, ts);
        const cy = px(y, ts);

        // blast footprint
        ctx.setLineDash([4, 5]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = `rgba(251, 146, 60, ${0.25 + 0.35 * p})`;
        ctx.beginPath();
        ctx.arc(cx, cy, MARK_RADIUS * ts, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // burning diamond
        const d = ts * 0.13 * (1 + 0.25 * Math.sin(obj.elapsed * 18));
        ctx.fillStyle = hot ? C_WHITE : C_ORANGE;
        ctx.beginPath();
        ctx.moveTo(cx, cy - d);
        ctx.lineTo(cx + d, cy);
        ctx.lineTo(cx, cy + d);
        ctx.lineTo(cx - d, cy);
        ctx.closePath();
        ctx.fill();

        // fuse arc
        ctx.strokeStyle = C_GOLD;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
        ctx.stroke();
      },
      onTick: (dt, self) => {
        if (done || self.elapsed < self.duration) return;
        done = true;
        this.blast(x, y, MARK_RADIUS, atkMult, atk, { color: C_ORANGE, duration: 0.38, sparks: 6, fill: 0.2 });
      }
    });
  }

  // ───────────────────────── S3: Reponite ─────────────────────────
  // Each volley: several shells arc in on the marked tile. The lead shell lands first
  // and carries the damage; the rest are cosmetic scatter around it.

  fireBarrage() {
    const cfg = this.skills.S3;
    const tile = this.targetTile();
    const atk = this.atk;
    const from = { x: this.x, y: this.y };
    muzzleFlash(this.x, this.y, tile.x - this.x, tile.y - this.y, C_ORANGE, 1.1);

    for (let i = 0; i < REPONITE_SHELLS; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = i === 0 ? 0 : 0.5 + Math.random() * 1.1;
      launchShot({
        from,
        to: { x: tile.x + Math.cos(ang) * rad, y: tile.y + Math.sin(ang) * rad },
        speed: REPONITE_SHELL_SPEED,
        color: C_ORANGE,
        size: 0.075,
        trail: 0.7,
        arc: 0.9,
        delay: i * 0.07,
        onArrive: (pt) => {
          if (i === 0) this.barrageImpact(tile, cfg, atk);
          else burst({ x: pt.x, y: pt.y, radius: 0.6, color: C_ORANGE, duration: 0.28, sparks: 4, fill: 0.2 });
        }
      });
    }
  }

  barrageImpact(tile, cfg, atk) {
    burst({ x: tile.x, y: tile.y, radius: REPONITE_OUTER_RADIUS, color: C_ORANGE, duration: 0.45, fill: 0.08 });
    burst({ x: tile.x, y: tile.y, radius: REPONITE_INNER_RADIUS, color: C_RED, duration: 0.4, sparks: 8, core: true });

    const inner = new Set(
      CombatEngine.getEnemiesInRadius(tile.x, tile.y, REPONITE_INNER_RADIUS, this.hitsAerial)
    );
    for (const enemy of CombatEngine.getEnemiesInRadius(tile.x, tile.y, REPONITE_OUTER_RADIUS, this.hitsAerial)) {
      this.strike(enemy, inner.has(enemy) ? cfg.innerMult : cfg.outerMult, 'PHYSICAL', atk);
    }
  }

  // ───────────────────────── Drawing ─────────────────────────

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);
    if (!this.isDeployed || this.isDead) return;

    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const pulse = 0.5 + 0.5 * Math.sin(this.fxTime * 5);

    // Provocate: glowing aura + the extra range column lit up
    if (this.skillActive && this.equippedSkill === 'S1') {
      ctx.save();
      ctx.strokeStyle = C_ORANGE;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.35 + 0.4 * pulse;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * (0.5 + 0.06 * pulse), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = C_ORANGE;
      ctx.beginPath();
      ctx.arc(cx, cy, tileSize * 0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 1;
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.5;
      for (let y = -1; y <= 1; y++) {
        const o = this.worldOffset(5, y);
        const tx = (this.x + o.x) * tileSize;
        const ty = (this.y + o.y) * tileSize;
        ctx.fillStyle = `rgba(251, 146, 60, ${0.08 + 0.08 * pulse})`;
        ctx.fillRect(tx, ty, tileSize, tileSize);
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.6)';
        ctx.strokeRect(tx + 1, ty + 1, tileSize - 2, tileSize - 2);
      }
      ctx.restore();
    }

    // Reponite: rotating lock-on reticle on the marked tile
    if (this.skillActive && this.equippedSkill === 'S3') {
      const t = this.targetTile();
      const tx = (t.x + 0.5) * tileSize;
      const ty = (t.y + 0.5) * tileSize;
      const inner = REPONITE_INNER_RADIUS * tileSize;
      const outer = REPONITE_OUTER_RADIUS * tileSize;
      ctx.save();
      ctx.globalAlpha = 0.06 + 0.06 * pulse;
      ctx.fillStyle = C_RED;
      ctx.beginPath();
      ctx.arc(tx, ty, inner, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 8]);
      ctx.lineDashOffset = -this.fxTime * 30;
      ctx.strokeStyle = C_ORANGE;
      ctx.beginPath();
      ctx.arc(tx, ty, outer, 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.strokeStyle = C_RED;
      ctx.beginPath();
      ctx.arc(tx, ty, inner, 0, Math.PI * 2);
      ctx.stroke();

      // crosshair ticks that spin slowly
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const a = this.fxTime * 0.8 + (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(tx + Math.cos(a) * inner * 0.55, ty + Math.sin(a) * inner * 0.55);
        ctx.lineTo(tx + Math.cos(a) * inner * 1.15, ty + Math.sin(a) * inner * 1.15);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Vigor pips under the unit: 1 pip = Vigor, 2 pips = doubled (above 80% HP)
    const tier = this.vigorTier();
    const size = tileSize * 0.1;
    const gap = size * 0.6;
    const totalW = 2 * size + gap;
    const startX = cx - totalW / 2;
    const y = cy + tileSize * 0.34 + 4;
    ctx.save();
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1;
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = i < tier ? '#f87171' : '#0f172a';
      ctx.fillRect(startX + i * (size + gap), y, size, size);
      ctx.strokeRect(startX + i * (size + gap), y, size, size);
    }
    ctx.restore();
  }
}
