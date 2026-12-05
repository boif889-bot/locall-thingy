import { BaseOperator } from '../entities/BaseOperator.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * Shu — 6★ Defender (Guardian), Sui.
 * E2 Lv.1 stats, M1 skills (= skill rank 8), GUA-X module at stage 3.
 *
 * Trait (Guardian): heals allies only through her skills. Normal attacks are
 *   physical hits on the enemies she blocks (range = own tile).
 * Myriad Grains, Everlasting: whenever Shu heals an Operator she sows seeds on that
 *   tile + the 4 adjacent tiles. Operators standing on sowed tiles regenerate HP/s
 *   (unconditional, ignores heal modifiers and unhealableByAllies) and gain
 *   Sanctuary (% less damage from enemy sources). Seeds last until Shu leaves the map.
 * From Seasons Fourfold: >= 3 different classes on the field -> all Operators +12%
 *   Max HP; >= 3 Operators of one class -> all +12 ASPD; >= 4 Sui -> all +12% ATK
 *   and 1 SP every 4 s.
 *
 * Team buffs: other operators recompute `atk` / `attackInterval` themselves
 * (Haruka, Kirin, ...), so writing to them directly would be overwritten or
 * compound. Instead this file installs a small "external buff layer" on each
 * buffed unit: `atk`, `attackInterval` and `maxHp` become accessors. Writes store the
 * operator's own raw value; reads return raw x (sum of external buffs). Every
 * existing operator keeps working unchanged. Layer state lives under
 * Symbol.for('td.externalBuffs'), so a future operator can reuse the same layer.
 *
 * ASSUMPTIONS (tune below):
 *  - S3 range read from the wiki grid as a 5x5 square minus corners (21 tiles);
 *    S2 = diamond of radius 2; S1 "nearby" = 3x3. All symmetric, so facing is irrelevant.
 *  - Sui count uses DEPLOYED Sui operators (the engine has no squad list) and only
 *    runs while Shu is deployed. No other Sui operator exists yet, so it is inactive.
 *  - S3 heal target = lowest HP% ally in S3 range (not Shu); Shu heals herself if none.
 *    Every heal sows seeds, even if it restores 0 HP.
 *  - Samsara: an enemy is anchored at the point where it is first seen on a sowed
 *    tile; it is warped back once it is > 3 tiles (straight line) away. Anchors are
 *    cleared when S3 ends.
 *  - Sanctuary reduces all enemy-sourced damage; stage hazards are not reduced.
 *  - ASPD from these buffs adds to other external buffs, but multiplies with an
 *    operator's own internal ASPD changes (small difference vs. the real game).
 *  - P6 = DP cost -1 (not visible on the wiki screenshot).
 */

// ───────────────────────── Ranges (local, +x = forward) ─────────────────────────

const SELF_RANGE = [{ x: 0, y: 0 }];

const S1_RANGE = [];
for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) S1_RANGE.push({ x, y });

const S2_RANGE = [];
for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
  if (Math.abs(x) + Math.abs(y) <= 2) S2_RANGE.push({ x, y });
}

const S3_RANGE = [];
for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
  if (x * x + y * y <= 5) S3_RANGE.push({ x, y });
}

const SANCTUARY_CAP = 0.95;
const SUI_SP_INTERVAL = 4;
const SEED_OFFSETS = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];

const T2_HP = { hpPct: 0.12 };
const T2_ASPD = { aspd: 12 };
const T2_ATK = { atkPct: 0.12 };

// ───────────────────────── External buff layer ─────────────────────────

const BUFF_KEY = Symbol.for('td.externalBuffs');

function buffSum(layer, field) {
  let s = 0;
  for (const b of layer.sources.values()) s += b[field] || 0;
  return s;
}

function ensureBuffLayer(unit) {
  if (unit[BUFF_KEY]) return unit[BUFF_KEY];
  const layer = {
    sources: new Map(),
    raw: { atk: unit.atk, attackInterval: unit.attackInterval, maxHp: unit.maxHp }
  };
  const read = {
    atk: raw => {
      const p = buffSum(layer, 'atkPct');
      return p ? raw * (1 + p) : raw;
    },
    attackInterval: raw => {
      const a = buffSum(layer, 'aspd');
      return a ? raw * 100 / (100 + a) : raw;
    },
    maxHp: raw => {
      const p = buffSum(layer, 'hpPct');
      return p ? Math.round(raw * (1 + p)) : raw;
    }
  };
  for (const key of Object.keys(read)) {
    Object.defineProperty(unit, key, {
      configurable: true,
      enumerable: true,
      get: () => read[key](layer.raw[key]),
      set: v => { layer.raw[key] = v; }
    });
  }
  unit[BUFF_KEY] = layer;
  return layer;
}

// buff = { atkPct?, aspd?, hpPct? } or null to remove. Max HP gains also raise current HP.
function setExternalBuff(unit, sourceId, buff) {
  if (!buff && !unit[BUFF_KEY]) return;
  const layer = ensureBuffLayer(unit);
  const before = unit.maxHp;
  if (buff) layer.sources.set(sourceId, buff);
  else layer.sources.delete(sourceId);
  const after = unit.maxHp;
  if (after > before && unit.isDeployed && !unit.isDead) unit.hp += after - before;
  if (unit.hp > after) unit.hp = after;
}

// ───────────────────────── Operator ─────────────────────────

export class Shu extends BaseOperator {
  constructor(equippedSkill = 'S3', equippedModule = null, potential = 0) {
    // Potentials: P2 DP-1, P3 HP +200, P4 ATK +25, P5 talent +5 HP/s & +2%, P6 DP-1
    const cost = 22 - (potential >= 2 ? 1 : 0) - (potential >= 6 ? 1 : 0);

    super({
      id: 'shu',
      name: 'Shu',
      class: 'DEFENDER',
      archetype: 'GUARDIAN',
      tags: ['SUI'],
      level: 'E2_LV1',
      cost,
      block: 3,
      hp: 2313 + (potential >= 3 ? 200 : 0),
      atk: 392 + (potential >= 4 ? 25 : 0),
      def: 493,
      res: 10,
      attackInterval: 1.2,
      range: SELF_RANGE,
      traitOverrides: { redeployTime: 70 },

      // GUA-X "On Architecture of Time", stage 3.
      // Stage 1: HP +160, ATK +30, DEF +30, trait only.
      // Stage 2: HP +210, ATK +40, DEF +40, seeds 80 HP/s, 10% Sanctuary.
      modules: {
        GUA_X: {
          name: 'GUA-X On Architecture of Time',
          stats: { hp: 270, atk: 50, def: 50 },
          moduleUpgrades: {
            lowHpHealBonus: 0.15, // trait: +15% heal on allies below 50% HP
            seedRegen: 80,
            seedSanctuary: 0.15,
            sowOnDeploy: true     // seeds her own tile (+ adjacent) on deploy
          }
        }
      },
      equippedModule,
      equippedSkill,

      // M1 = skill rank 8
      skills: {
        // Auto: next attack heals a nearby ally below 50% HP for 160% ATK. Stores 2 charges.
        S1: {
          name: 'Verdant Wisdom',
          spType: 'PER_SECOND', spCost: 4, initSp: 0, duration: 0, trigger: 'AUTO', mastery: 1,
          maxCharges: 2, healMult: 1.6,
          range: S1_RANGE // heal reach; used by the skill range preview
        },
        // Manual 25s: stops attacking, heals 2 allies (ATK +100%), Block +1,
        // talent 1 effects x1.4, attack interval +1.3s.
        S2: {
          name: 'Bountiful Harvest',
          spType: 'PER_SECOND', spCost: 30, initSp: 20, duration: 25, trigger: 'MANUAL', mastery: 1,
          atkBonus: 1.0, blockBonus: 1, talentMult: 1.4, intervalBonus: 1.3,
          healTargets: 2, healMult: 1.0,
          range: S2_RANGE // heal reach; used by the skill range preview
        },
        // Manual 30s: ATK +38%, attacks also heal an ally (100% ATK); while a ground enemy
        // stands on seeds, Operators in range get +20% ATK / +20 ASPD; enemies that cross a
        // sowed tile warp back to it after moving > 3 tiles away.
        S3: {
          name: 'Samsara',
          spType: 'PER_SECOND', spCost: 47, initSp: 30, duration: 30, trigger: 'MANUAL', mastery: 1,
          atkBonus: 0.38, healMult: 1.0, allyAtk: 0.20, allyAspd: 20, teleportDistance: 3,
          range: S3_RANGE // heal / buff reach; used by the skill range preview
        }
      }
    });

    this.potential = potential;
    this.baseAtk = this.atk;
    this.baseInterval = this.attackInterval;
    this.baseBlock = this.block;

    // Module values were merged onto `this`; defaults when no module is equipped.
    this.lowHpHealBonus ??= 0;
    this.seedRegen ??= potential >= 5 ? 75 : 70;
    this.seedSanctuary ??= potential >= 5 ? 0.12 : 0.10;
    this.sowOnDeploy ??= false;

    this.fxGen = 0;
    this.buffTargets = new Map(); // sourceId -> Set(units)
    this.resetRuntime();
  }

  // ───────────────────────── State helpers ─────────────────────────

  resetRuntime() {
    this.seeds = new Set();     // "x,y" keys
    this.anchors = new Map();   // enemy -> { x, y, wp }
    this.s1Charges = 0;
    this.harvestTimer = 0;
    this.suiSpTimer = 0;
    this.atk = this.baseAtk;
    this.attackInterval = this.baseInterval;
    this.block = this.baseBlock;
  }

  isSkill(name) {
    return this.equippedSkill === name && this.skillActive;
  }

  talentMult() {
    return this.isSkill('S2') ? this.skills.S2.talentMult : 1;
  }

  static key(x, y) {
    return `${x},${y}`;
  }

  static byHpPct(list) {
    return [...list].sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
  }

  isSowed(x, y) {
    return this.seeds.has(Shu.key(Math.round(x), Math.round(y)));
  }

  // Deployed allies standing on one of the given offsets around Shu (includes Shu).
  alliesIn(offsets) {
    return CombatEngine.state.operators.filter(a =>
      !a.isDead && a.isDeployed &&
      offsets.some(o => Math.round(a.x) === this.x + o.x && Math.round(a.y) === this.y + o.y)
    );
  }

  // ───────────────────────── Dynamic stats ─────────────────────────

  recomputeStats() {
    let mult = 1;
    if (this.isSkill('S2')) mult += this.skills.S2.atkBonus;
    if (this.isSkill('S3')) mult += this.skills.S3.atkBonus;
    this.atk = this.baseAtk * mult;
    this.attackInterval = this.baseInterval + (this.isSkill('S2') ? this.skills.S2.intervalBonus : 0);
    this.block = this.baseBlock + (this.isSkill('S2') ? this.skills.S2.blockBonus : 0);
  }

  // ───────────────────────── Myriad Grains, Everlasting ─────────────────────────

  sow(cx, cy) {
    const stage = CombatEngine.state.stage;
    let added = 0;
    for (const o of SEED_OFFSETS) {
      const tx = cx + o.x;
      const ty = cy + o.y;
      if (stage && stage.getTile(tx, ty) === 0) continue; // walls / off-map
      const k = Shu.key(tx, ty);
      if (!this.seeds.has(k)) { this.seeds.add(k); added++; }
    }
    if (added > 0) {
      CombatEngine.spawnVisualEffect('RING', { x: cx, y: cy, radius: 1.1, color: '#4ade80', duration: 0.4 });
    }
  }

  tickSeeds(dt) {
    if (this.seeds.size === 0) return;
    const regen = this.seedRegen * this.talentMult() * dt;
    for (const op of CombatEngine.state.operators) {
      if (op.isDead || !op.isDeployed || !this.isSowed(op.x, op.y)) continue;
      op.hp = Math.min(op.maxHp, op.hp + regen); // unconditional heal
    }
  }

  // Sanctuary on sowed tiles (enemy sources only).
  modifyAllyIncomingDamage(ally, amount, attacker) {
    if (!this.isDeployed || this.isDead) return amount;
    if (!attacker || attacker.rank === undefined) return amount;
    if (!this.isSowed(ally.x, ally.y)) return amount;
    const reduction = Math.min(SANCTUARY_CAP, this.seedSanctuary * this.talentMult());
    return amount * (1 - reduction);
  }

  // Every heal by Shu goes through here: GUA-X low-HP bonus + sowing.
  healUnit(ally, raw) {
    if (!ally || ally.isDead || ally.unhealableByAllies) return 0;
    const low = ally.hp / ally.maxHp < 0.5;
    const amount = raw * (low ? 1 + this.lowHpHealBonus : 1);
    const healed = Math.max(0, Math.min(ally.maxHp - ally.hp, amount));
    ally.hp += healed;
    CombatEngine.spawnVisualEffect('LINE', {
      x1: this.x, y1: this.y, x2: ally.x, y2: ally.y, color: '#86efac', duration: 0.18
    });
    this.sow(Math.round(ally.x), Math.round(ally.y));
    return healed;
  }

  // ───────────────────────── Team buffs ─────────────────────────

  reconcileBuff(id, buff, units) {
    const sourceId = `shu:${id}`;
    const prev = this.buffTargets.get(sourceId) || new Set();
    const next = new Set(buff ? units : []);
    for (const u of prev) if (!next.has(u)) setExternalBuff(u, sourceId, null);
    for (const u of next) setExternalBuff(u, sourceId, buff);
    this.buffTargets.set(sourceId, next);
  }

  clearAllBuffs() {
    for (const [sourceId, units] of this.buffTargets) {
      for (const u of units) setExternalBuff(u, sourceId, null);
    }
    this.buffTargets.clear();
  }

  groundEnemyOnSeeds() {
    return CombatEngine.state.enemies.some(e => !e.isDead && !e.isAerial && this.isSowed(e.x, e.y));
  }

  tickAuras(dt) {
    const field = CombatEngine.state.operators.filter(o => !o.isDead && o.isDeployed);

    // From Seasons Fourfold
    const classCounts = new Map();
    field.forEach(o => classCounts.set(o.class, (classCounts.get(o.class) || 0) + 1));
    const distinctClasses = classCounts.size >= 3;
    const sameClass = [...classCounts.values()].some(n => n >= 3);
    const suiReady = field.filter(o => o.tags?.includes('SUI')).length >= 4;

    this.reconcileBuff('t2_hp', T2_HP, distinctClasses ? field : []);
    this.reconcileBuff('t2_aspd', T2_ASPD, sameClass ? field : []);
    this.reconcileBuff('t2_atk', T2_ATK, suiReady ? field : []);

    if (suiReady) {
      this.suiSpTimer += dt;
      while (this.suiSpTimer >= SUI_SP_INTERVAL) {
        this.suiSpTimer -= SUI_SP_INTERVAL;
        for (const o of field) {
          const sk = o.getEquippedSkillConfig?.();
          if (sk && sk.spCost > 0 && !o.skillActive) o.sp = Math.min(sk.spCost, o.sp + 1);
        }
      }
    } else {
      this.suiSpTimer = 0;
    }

    // Samsara: ATK / ASPD to Operators in skill range while ground enemies stand on seeds
    const cfg = this.skills.S3;
    const s3On = this.isSkill('S3') && this.groundEnemyOnSeeds();
    this.reconcileBuff('s3', { atkPct: cfg.allyAtk, aspd: cfg.allyAspd }, s3On ? this.alliesIn(S3_RANGE) : []);
  }

  // ───────────────────────── S3: Samsara warps ─────────────────────────

  tickSamsara() {
    const cfg = this.skills.S3;
    const enemies = CombatEngine.state.enemies;

    for (const e of this.anchors.keys()) {
      if (e.isDead || e.reachedGoal || !enemies.includes(e)) this.anchors.delete(e);
    }

    for (const e of enemies) {
      if (e.isDead || e.reachedGoal) continue;
      const a = this.anchors.get(e);
      if (!a) {
        if (this.isSowed(e.x, e.y)) this.anchors.set(e, { x: e.x, y: e.y, wp: e.waypointIndex });
        continue;
      }
      if (Math.hypot(e.x - a.x, e.y - a.y) > cfg.teleportDistance) this.warp(e, a);
    }
  }

  warp(enemy, anchor) {
    const fromX = enemy.x;
    const fromY = enemy.y;
    if (enemy.blockedBy) {
      enemy.blockedBy.blockedEnemies = enemy.blockedBy.blockedEnemies.filter(x => x !== enemy);
      enemy.blockedBy = null;
    }
    enemy.x = anchor.x;
    enemy.y = anchor.y;
    enemy.waypointIndex = anchor.wp;
    enemy.waitTimer = 0;
    enemy.computeDistanceToGoal?.();

    CombatEngine.spawnVisualEffect('RING', { x: fromX, y: fromY, radius: 0.5, color: '#a78bfa', duration: 0.35 });
    CombatEngine.spawnVisualEffect('RING', { x: anchor.x, y: anchor.y, radius: 0.6, color: '#4ade80', duration: 0.45 });
    CombatEngine.spawnVisualEffect('LINE', {
      x1: fromX, y1: fromY, x2: anchor.x, y2: anchor.y, color: '#a78bfa', duration: 0.3
    });
  }

  // ───────────────────────── Attacking & healing ─────────────────────────

  onAttack(primaryTarget) {
    super.onAttack(primaryTarget);

    // S1: spend a charge on the lowest-HP% ally below 50% nearby
    if (this.equippedSkill === 'S1' && this.s1Charges > 0) {
      const cfg = this.skills.S1;
      const pick = Shu.byHpPct(
        this.alliesIn(S1_RANGE).filter(a => a.hp / a.maxHp < 0.5 && !a.unhealableByAllies)
      )[0];
      if (pick) {
        this.healUnit(pick, this.atk * cfg.healMult);
        this.s1Charges -= 1;
      }
    }

    // S3: every attack also heals an ally in range (or Shu herself)
    if (this.isSkill('S3')) {
      const others = this.alliesIn(S3_RANGE).filter(a => a !== this && !a.unhealableByAllies);
      const pick = Shu.byHpPct(others)[0] || this;
      this.healUnit(pick, this.atk * this.skills.S3.healMult);
    }
  }

  // S2: own heal loop (normal attacks are parked).
  tickHarvest(dt) {
    if (SkillEffectEngine.hasStatus(this, 'STUN') || SkillEffectEngine.hasStatus(this, 'FROZEN')) return;
    const aspdMult = SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0;
    this.harvestTimer -= dt * aspdMult;
    if (this.harvestTimer > 0) return;

    const cfg = this.skills.S2;
    const targets = Shu.byHpPct(
      this.alliesIn(S2_RANGE).filter(a => a.hp < a.maxHp && !a.unhealableByAllies)
    ).slice(0, cfg.healTargets);
    targets.forEach(a => this.healUnit(a, this.atk * cfg.healMult));
    this.harvestTimer = targets.length > 0 ? this.attackInterval : 0;
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  update(dt, stageEngine) {
    this.stageEngine = stageEngine;

    if (this.isDeployed && !this.isDead) {
      this.recomputeStats();
      this.tickSeeds(dt);
      this.tickAuras(dt);
      if (this.isSkill('S3')) this.tickSamsara();
    }
    if (this.isSkill('S2')) this.attackTimer = 1e6; // stop attacking during S2

    const s1Full = this.equippedSkill === 'S1' && this.s1Charges >= this.skills.S1.maxCharges;
    super.update(dt, stageEngine);
    if (s1Full) this.sp = 0; // SP stops while all S1 charges are stored

    if (!this.isDeployed || this.isDead) return;
    if (this.isSkill('S2')) this.tickHarvest(dt);
  }

  onDeploy() {
    this.resetRuntime();
    this.clearAllBuffs();
    this.sp = this.getEquippedSkillConfig()?.initSp ?? 0;
    this.spawnFieldLayer();
    if (this.sowOnDeploy) this.sow(this.x, this.y);
  }

  onRetreat() {
    this.resetRuntime();     // seeds wither when Shu leaves the map
    this.clearAllBuffs();
    this.attackTimer = 0;
    this.fxGen += 1;         // collapses the field layer
  }

  onSkillStart() {
    if (this.equippedSkill === 'S1') {
      this.s1Charges = Math.min(this.skills.S1.maxCharges, this.s1Charges + 1);
    } else if (this.equippedSkill === 'S2') {
      this.harvestTimer = 0;
    }
  }

  onSkillEnd() {
    if (this.equippedSkill === 'S2') {
      this.attackTimer = 0;
      this.harvestTimer = 0;
    } else if (this.equippedSkill === 'S3') {
      this.anchors.clear();
      this.reconcileBuff('s3', null, []);
    }
  }

  // ───────────────────────── Drawing ─────────────────────────

  spawnFieldLayer() {
    const gen = ++this.fxGen;
    SkillEffectEngine.spawnMapObject({
      duration: 1e9,
      onTick: (dt, self) => {
        if (gen !== this.fxGen || !this.isDeployed || this.isDead) self.duration = 0;
      },
      onDraw: (ctx, tileSize, obj) => {
        ctx.save();
        // Sowed tiles: soft green tint, dashed border, two sprouts
        for (const k of this.seeds) {
          const [tx, ty] = k.split(',').map(Number);
          const px = tx * tileSize;
          const py = ty * tileSize;
          ctx.fillStyle = 'rgba(74, 222, 128, 0.12)';
          ctx.fillRect(px + 2, py + 2, tileSize - 4, tileSize - 4);
          ctx.strokeStyle = 'rgba(74, 222, 128, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(px + 4, py + 4, tileSize - 8, tileSize - 8);
          ctx.setLineDash([]);
          const sway = Math.sin(obj.elapsed * 2 + tx + ty) * tileSize * 0.02;
          this.drawSprout(ctx, px + tileSize * 0.18, py + tileSize * 0.84, tileSize, sway);
          this.drawSprout(ctx, px + tileSize * 0.82, py + tileSize * 0.84, tileSize, -sway);
        }
        // Samsara anchors: faint tether from each marked enemy to its return point
        if (this.isSkill('S3')) {
          ctx.strokeStyle = 'rgba(167, 139, 250, 0.6)';
          ctx.lineWidth = 1.5;
          for (const [e, a] of this.anchors) {
            const ax = (a.x + 0.5) * tileSize;
            const ay = (a.y + 0.5) * tileSize;
            ctx.setLineDash([3, 5]);
            ctx.beginPath();
            ctx.moveTo((e.x + 0.5) * tileSize, (e.y + 0.5) * tileSize);
            ctx.lineTo(ax, ay);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(ax, ay, tileSize * 0.12, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    });
  }

  drawSprout(ctx, x, y, tileSize, sway) {
    const h = tileSize * 0.12;
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + sway, y - h);
    ctx.stroke();
    ctx.fillStyle = '#86efac';
    ctx.beginPath();
    ctx.ellipse(x + sway - h * 0.35, y - h, h * 0.35, h * 0.18, -0.6, 0, Math.PI * 2);
    ctx.ellipse(x + sway + h * 0.35, y - h, h * 0.35, h * 0.18, 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  draw(ctx, tileSize, isSelected = false) {
    super.draw(ctx, tileSize, isSelected);
    ctx.save();

    // Healing range outline while S2 / S3 is active
    const healRange = this.isSkill('S2') ? S2_RANGE : this.isSkill('S3') ? S3_RANGE : null;
    if (healRange) {
      ctx.strokeStyle = 'rgba(134, 239, 172, 0.5)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      for (const o of healRange) {
        ctx.strokeRect((this.x + o.x) * tileSize + 6, (this.y + o.y) * tileSize + 6, tileSize - 12, tileSize - 12);
      }
      ctx.setLineDash([]);
    }

    // S1 charge pips under the unit
    if (this.equippedSkill === 'S1') {
      const max = this.skills.S1.maxCharges;
      const size = tileSize * 0.1;
      const gap = size * 0.6;
      const totalW = max * size + (max - 1) * gap;
      const startX = (this.x + 0.5) * tileSize - totalW / 2;
      const y = (this.y + 0.5) * tileSize + tileSize * 0.34 + 4;
      for (let i = 0; i < max; i++) {
        ctx.fillStyle = i < this.s1Charges ? '#4ade80' : '#0f172a';
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 1;
        ctx.fillRect(startX + i * (size + gap), y, size, size);
        ctx.strokeRect(startX + i * (size + gap), y, size, size);
      }
    }
    ctx.restore();
  }
}
