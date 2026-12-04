import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

export class FrostNova extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'frostnova',
      name: 'FrostNova',
      rank: 'BOSS',
      type: ['GROUND', 'RANGED', 'CASTER'], // EnemyTypeEngine handles Arts attacks & Boss immunities
      level,
      // Baseline Level 0 stats + Higher level scaling
      levels: {
        0: { hp: 30000, atk: 550, def: 350, res: 50 },
        1: { hp: 38000, atk: 680, def: 420, res: 55 },
        2: { hp: 48000, atk: 820, def: 500, res: 60 }
      },
      speed: 0.5,
      weight: 4,
      attackRange: 2.5,
      lifeCost: 2
    });
    this.phase = 1;
    this.freezeTimer = 0;
  }

  onUpdate(dt) {
    super.onUpdate(dt);
    this.freezeTimer += dt;
    if (this.freezeTimer >= 10) {
      this.freezeTimer = 0;
      CombatEngine.getOperatorsInRadius(this.x, this.y, 3.0).forEach(op => {
        SkillEffectEngine.applyStatus(op, 'FROZEN', 4.0);
      });
    }
  }

  onFatalDamage() {
    if (this.phase === 1) {
      this.phase = 2;
      this.hp = this.maxHp;
      this.atk *= 1.3;
      this.isInvulnerable = true;
      SkillEffectEngine.setTimer(3.0, () => { this.isInvulnerable = false; });
      return true; // Prevent death in Phase 1
    }
    return false;
  }
}