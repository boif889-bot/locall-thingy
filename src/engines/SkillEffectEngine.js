/**
 * SkillEffectEngine
 * Manages SP generation (PER_SECOND, ON_ATTACK, ON_HIT), MANUAL/AUTO triggers,
 * statuses (SLOW, BIND, STUN, COLD, FROZEN, FRAGILE, LEVITATE), timers, and custom map objects.
 */
export class SkillEffectEngine {
  static mapObjects = [];
  static timers = [];

  static reset() {
    this.mapObjects = [];
    this.timers = [];
  }

  static spawnMapObject(obj) {
    this.mapObjects.push({
      ...obj,
      elapsed: 0
    });
  }

  static setTimer(duration, callback) {
    this.timers.push({ remaining: duration, callback });
  }

  static applyStatus(entity, statusType, duration) {
    if (!entity || entity.isDead) return;
    if (entity.statusImmunities && entity.statusImmunities.includes(statusType)) {
      return;
    }
    if (!entity.statuses) entity.statuses = new Map();

    // COLD upgrades to FROZEN if already COLD
    if (statusType === 'COLD' && entity.statuses.has('COLD')) {
      entity.statuses.delete('COLD');
      statusType = 'FROZEN';
    }

    const prev = entity.statuses.get(statusType) || 0;
    entity.statuses.set(statusType, Math.max(prev, duration));
  }

  static hasStatus(entity, statusType) {
    return Boolean(entity?.statuses && entity.statuses.has(statusType));
  }

  static updateEntityStatuses(entity, dt) {
    if (!entity.statuses) return;
    for (const [key, remaining] of entity.statuses.entries()) {
      const next = remaining - dt;
      if (next <= 0) {
        entity.statuses.delete(key);
      } else {
        entity.statuses.set(key, next);
      }
    }
  }

  // "Tied" skills (skill config `tied: true` + operator `getTiedUnit()`): while the tied
  // unit is off the field the skill ends, SP is 0 and SP cannot be gained.
  static isTieBroken(op, skill = op.getEquippedSkillConfig()) {
    if (!skill?.tied || typeof op.getTiedUnit !== 'function') return false;
    const unit = op.getTiedUnit();
    return !(unit && unit.isDeployed && !unit.isDead);
  }

  static updateOperatorSkill(op, dt) {
    const skill = op.getEquippedSkillConfig();
    if (!skill) return;

    if (this.isTieBroken(op, skill)) {
      if (op.skillActive) {
        op.skillActive = false;
        op.skillTimer = 0;
        op.sp = 0;
        op.onSkillEnd();
      }
      op.sp = 0;
      return;
    }

    if (op.skillActive) {
      op.skillTimer -= dt;
      op.onSkillTick(dt);
      if (op.skillTimer <= 0) {
        op.skillActive = false;
        op.skillTimer = 0;
        op.sp = 0;
        op.onSkillEnd();
      }
      return;
    }

    if (skill.spType === 'PER_SECOND' && op.sp < skill.spCost) {
      op.sp = Math.min(skill.spCost, op.sp + dt);
    }

    if (skill.trigger === 'AUTO' && op.sp >= skill.spCost) {
      this.activateOperatorSkill(op);
    }
  }

  // Offensive recovery: +1 SP per attack (a double-hit Swordmaster still gets only 1).
  static onOperatorAttack(op) {
    this.gainSp(op, 1, ['ON_ATTACK']);
  }

  static onOperatorHit(op) {
    this.gainSp(op, 1, ['ON_HIT']);
  }

  // Shared SP gain. Also used by talents that hand SP to allies (e.g. Ch'en's Scolding),
  // which is why the default accepts both recovery types.
  // If the skill is already full (stored-charge skills), the amount is passed to the
  // operator's optional `onSpOverflow(amount)` so it can bank it; any SP that overshoots
  // the cap while filling is passed the same way.
  static gainSp(op, amount, spTypes = ['ON_ATTACK', 'ON_HIT']) {
    const skill = op.getEquippedSkillConfig();
    if (!skill || op.skillActive || !spTypes.includes(skill.spType)) return false;
    if (this.isTieBroken(op, skill)) return false;

    if (op.sp >= skill.spCost) {
      if (typeof op.onSpOverflow === 'function') op.onSpOverflow(amount);
      return false;
    }

    const total = op.sp + amount;
    op.sp = Math.min(skill.spCost, total);
    if (op.sp >= skill.spCost) {
      const overflow = total - skill.spCost;
      if (overflow > 0 && typeof op.onSpOverflow === 'function') op.onSpOverflow(overflow);
      if (skill.trigger === 'AUTO') this.activateOperatorSkill(op);
    }
    return true;
  }

  static activateOperatorSkill(op) {
    const skill = op.getEquippedSkillConfig();
    if (!skill || op.skillActive || op.sp < skill.spCost) return false;
    if (this.isTieBroken(op, skill)) return false;

    if (skill.duration > 0) {
      op.skillActive = true;
      op.skillTimer = skill.duration;
      op.sp = 0;
      op.onSkillStart();
    } else {
      // Instant skill (duration === 0)
      op.sp = 0;
      op.skillActive = true;
      op.onSkillStart();
      op.onSkillEnd();
      op.skillActive = false;
    }
    return true;
  }


    // Toggled skills (skill config has `toggle: true`) can be switched off manually.
  static deactivateOperatorSkill(op) {
    const skill = op.getEquippedSkillConfig();
    if (!skill?.toggle || !op.skillActive) return false;
    op.skillActive = false;
    op.skillTimer = 0;
    op.sp = 0;
    op.onSkillEnd();
    return true;
  }

  
  static update(dt) {
    // Timers
    for (let i = this.timers.length - 1; i >= 0; i--) {
      this.timers[i].remaining -= dt;
      if (this.timers[i].remaining <= 0) {
        const cb = this.timers[i].callback;
        this.timers.splice(i, 1);
        cb();
      }
    }

    // Spawned map objects
    for (let i = this.mapObjects.length - 1; i >= 0; i--) {
      const obj = this.mapObjects[i];
      obj.elapsed += dt;
      if (obj.onTick) {
        obj.onTick(dt, obj);
      }
      if (obj.elapsed >= obj.duration) {
        this.mapObjects.splice(i, 1);
      }
    }
  }

  static draw(ctx, tileSize) {
    for (const obj of this.mapObjects) {
      if (obj.onDraw) {
        ctx.save();
        obj.onDraw(ctx, tileSize, obj);
        ctx.restore();
      }
    }
  }
}