import { ArchetypeEngine } from '../engines/ArchetypeEngine.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

/**
 * BaseOperator
 * Standardized around E2 Lv.1, M1 Skills (S1/S2/S3), and Unlocked Modules.
 */
export class BaseOperator {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.class = config.class;
    this.archetype = config.archetype;
    this.level = config.level || 'E2_LV1';
    // Free-form group tags (e.g. 'ABYSSAL_HUNTER') used by talents/auras.
    this.tags = config.tags || [];

    // Modules: { MOD_ID: { name?, stats: { hp, atk, def, res, block, cost, attackInterval }
    // (all additive), moduleUpgrades: { ...trait flags } } }. One may be equipped
    // (or none); it is chosen in the menu and locked for the whole stage.
    this.modules = config.modules || {};
    this.equippedModule =
      config.equippedModule && this.modules[config.equippedModule] ? config.equippedModule : null;
    const mod = this.modules[this.equippedModule] || {};
    const bonus = mod.stats || {};

    this.cost = config.cost + (bonus.cost || 0);
    this.block = (config.block ?? 1) + (bonus.block || 0);
    this.maxHp = config.hp + (bonus.hp || 0);
    this.hp = this.maxHp;
    this.atk = config.atk + (bonus.atk || 0);
    this.def = config.def + (bonus.def || 0);
    this.res = (config.res ?? 0) + (bonus.res || 0);
    this.attackInterval = (config.attackInterval ?? 1.0) + (bonus.attackInterval || 0);
    this.range = config.range || [{ x: 0, y: 0 }];

    this.modulesUnlocked = config.modulesUnlocked || Object.keys(this.modules);
    this.skills = config.skills || {};
    this.equippedSkill = config.equippedSkill || 'S1';

    // Apply Class Defaults -> Archetype Flags -> Module Trait Upgrades -> Custom Overrides
    ArchetypeEngine.applyArchetype(
      this,
      this.class,
      this.archetype,
      { ...(config.moduleUpgrades || {}), ...(mod.moduleUpgrades || {}) },
      config.traitOverrides || {}
    );

    // Runtime state
    this.x = 0;
    this.y = 0;
    this.direction = 'RIGHT';
    this.isDeployed = false;
    this.isDead = false;
    this.deployOrder = 0;
    this.deployedCost = this.cost;
    this.deployedBaseCost = this.cost; // cost before redeploy scaling (used by refundBasis 'BASE')
    this.deployCount = 0;              // times deployed this stage (retreat or death both count)
    this.redeployRemaining = 0;

    this.sp = 0;
    this.skillActive = false;
    this.skillTimer = 0;
    this.attackTimer = 0;
    this.dpDrainTimer = 0;

    this.blockedEnemies = [];
    this.statuses = new Map();
  }

  get position() {
    return { x: this.x, y: this.y };
  }

  getEquippedSkillConfig() {
    return this.skills[this.equippedSkill] || null;
  }

  getEquippedModuleConfig() {
    return this.modules[this.equippedModule] || null;
  }

  canDeployOnTile(tileType) {
    return ArchetypeEngine.canDeployOnTile(this, tileType);
  }

  getEffectiveBlock() {
    if (this.isDead) return 0;
    if (this.cannotBlock) return 0;
    if (this.blocksOnlyDuringSkill && !this.skillActive) return 0;
    if (SkillEffectEngine.hasStatus(this, 'STUN') || SkillEffectEngine.hasStatus(this, 'FROZEN')) {
      return 0;
    }
    // Ally auras may add block (e.g. Myrtle's BEA-X).
    let block = this.block;
    for (const source of CombatEngine.state.operators) {
      if (source.isDead) continue;
      block = source.modifyAllyBlock(this, block);
    }
    return block;
  }

  modifyAllyBlock(ally, block) { return block; }

  // Local range declared by a skill (`skills.S2.range`), or null if the skill does
  // not change the range. Operators with dynamic ranges can override this method.
  getSkillRange(skillKey = this.equippedSkill) {
    return this.skills[skillKey]?.range || null;
  }

  // World tiles the skill range would cover from the current position/facing.
  getSkillRangeTiles(skillKey = this.equippedSkill) {
    const range = this.getSkillRange(skillKey);
    return range ? this.getWorldRangeTiles(range) : null;
  }

  getWorldRangeTiles(range = this.range) {
    return range.map(({ x: rx, y: ry }) => {
      let dx = rx;
      let dy = ry;
      if (this.direction === 'DOWN') { dx = -ry; dy = rx; }
      else if (this.direction === 'LEFT') { dx = -rx; dy = -ry; }
      else if (this.direction === 'UP') { dx = ry; dy = -rx; }
      return { x: this.x + dx, y: this.y + dy };
    });
  }

  takeDamage(amount, attacker, damageType) {
    if (this.isDead) return;
    amount = this.applyIncomingDamageModifiers(amount, attacker, damageType);
    this.hp -= amount;
    SkillEffectEngine.onOperatorHit(this);

    if (this.hp <= 0) {
      if (this.onFatalDamage(attacker, damageType)) {
        return;
      }
      this.hp = 0;
      this.isDead = true;
    }
  }

  update(dt, stageEngine) {
    SkillEffectEngine.updateEntityStatuses(this, dt);
    SkillEffectEngine.updateOperatorSkill(this, dt);

    // Merchant archetype DP drain
    if (this.dpDrainInterval > 0) {
      this.dpDrainTimer += dt;
      if (this.dpDrainTimer >= this.dpDrainInterval) {
        this.dpDrainTimer -= this.dpDrainInterval;
        if (stageEngine.dp >= 3) {
          stageEngine.dp -= 3;
        } else {
          stageEngine.retreatOperator(this, false);
          return;
        }
      }
    }

    const stunned =
      SkillEffectEngine.hasStatus(this, 'STUN') ||
      SkillEffectEngine.hasStatus(this, 'FROZEN');
    if (stunned) return;

    const aspdMult = SkillEffectEngine.hasStatus(this, 'COLD') ? 0.7 : 1.0;
    this.attackTimer -= dt * aspdMult;

    if (this.canAttackOnlyDuringSkill && !this.skillActive) return;

    if (this.attackTimer <= 0) {
      if (this.damageType === 'HEAL') {
        const count = this.attackTargetCount === 'ALL_IN_RANGE' ? Infinity : (this.attackTargetCount || 1);
        const allies = CombatEngine.getHealTargetsInRange(this, count);
        if (allies.length > 0) {
          this.attackTimer = this.attackInterval;
          allies.forEach(ally => CombatEngine.heal(this, ally, 1.0));
          SkillEffectEngine.onOperatorAttack(this);
        } else {
          this.attackTimer = 0;
        }
      } else {
        const primary = CombatEngine.getPrimaryTarget(this);
        if (primary) {
          this.attackTimer = this.attackInterval;
          this.onAttack(primary);
          SkillEffectEngine.onOperatorAttack(this);
        } else {
          this.attackTimer = 0;
        }
      }
    }
  }

  // Lets every deployed operator (including self) modify damage this operator
  // is about to take, e.g. Gladiia's Waves of Ægir damage reduction aura.
  applyIncomingDamageModifiers(amount, attacker, damageType) {
    for (const source of CombatEngine.state.operators) {
      if (source.isDead) continue;
      amount = source.modifyAllyIncomingDamage(this, amount, attacker, damageType);
    }
    return amount;
  }

  modifyAllyIncomingDamage(ally, amount) { return amount; }

  // Lifecycle Hooks
  onDeploy() {}

  // Default normal attack. Repeats `hitsPerAttack` times (Swordmaster = 2).
  onAttack(primaryTarget) {
    const hits = Math.max(1, this.hitsPerAttack || 1);
    for (let h = 0; h < hits; h++) {
      let target = primaryTarget;
      if (h > 0 && target.isDead) target = CombatEngine.getPrimaryTarget(this);
      if (!target) break;
      this.hitOnce(target);
    }
  }

  hitOnce(primaryTarget) {
    let targetCount = 1;
    if (this.attackTargetCount === 'BLOCK_COUNT') targetCount = this.getEffectiveBlock() || 1;
    else if (this.attackTargetCount === 'ALL_IN_RANGE') targetCount = Infinity;
    else if (typeof this.attackTargetCount === 'number') targetCount = this.attackTargetCount;

    if (this.splashRadius > 0) {
      const splashTargets = CombatEngine.getEnemiesInRadius(
        primaryTarget.x,
        primaryTarget.y,
        this.splashRadius,
        this.hitsAerial
      );
      splashTargets.forEach(enemy => CombatEngine.dealDamage(this, enemy, 1.0, this.damageType));
    } else {
      const targets = CombatEngine.getEnemiesInRange(this, targetCount);
      targets.forEach(enemy => CombatEngine.dealDamage(this, enemy, 1.0, this.damageType));
    }
  }

  onFatalDamage() { return false; }
  onSkillStart() {}
  onSkillTick() {}
  onSkillEnd() {}
  onRetreat() {}

  draw(ctx, tileSize, isSelected = false) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const r = tileSize * 0.34;

    ctx.save();
    ctx.fillStyle = this.classColor || '#38bdf8';
    ctx.strokeStyle = isSelected ? '#fde047' : '#0f172a';
    ctx.lineWidth = isSelected ? 3 : 2;

    if (this.class === 'DEFENDER') {
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
    } else if (this.class === 'MEDIC') {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.class === 'SNIPER' || this.class === 'CASTER') {
      // Directional Triangle
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.getDirectionAngle());
      ctx.beginPath();
      ctx.moveTo(r * 1.15, 0);
      ctx.lineTo(-r * 0.9, -r * 0.9);
      ctx.lineTo(-r * 0.9, r * 0.9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      // Diamond + facing chevron for Vanguard, Guard, Supporter, Specialist
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.getDirectionAngle());
      ctx.beginPath();
      ctx.moveTo(r * 1.15, 0);
      ctx.lineTo(0, -r * 0.95);
      ctx.lineTo(-r * 0.95, 0);
      ctx.lineTo(0, r * 0.95);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Name label (drawn unrotated so it stays upright)
    drawNameLabel(ctx, this.name, cx, cy, r * 1.7, tileSize * 0.18);

    // Frozen / Stun indicator
    if (SkillEffectEngine.hasStatus(this, 'FROZEN')) {
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(cx - r - 3, cy - r - 3, (r + 3) * 2, (r + 3) * 2);
    }

    // Thin HP & SP bars
    const barW = tileSize * 0.72;
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, cy - r - 11, barW, 4);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(barX, cy - r - 11, barW * hpRatio, 4);

    const skill = this.getEquippedSkillConfig();
    if (skill && skill.spCost > 0) {
      const spRatio = this.skillActive
        ? Math.max(0, this.skillTimer / (skill.duration || 1))
        : Math.min(1, this.sp / skill.spCost);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(barX, cy - r - 6, barW, 3);
      ctx.fillStyle = this.skillActive ? '#f59e0b' : '#38bdf8';
      ctx.fillRect(barX, cy - r - 6, barW * spRatio, 3);
    }

    ctx.restore();
  }

  getDirectionAngle() {
    if (this.direction === 'DOWN') return Math.PI / 2;
    if (this.direction === 'LEFT') return Math.PI;
    if (this.direction === 'UP') return -Math.PI / 2;
    return 0;
  }
}