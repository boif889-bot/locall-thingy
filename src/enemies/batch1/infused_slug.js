import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

const BLAST_SCALE = 4; // explosion damage = ATK x 4

export class InfusedSlug extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'infused_slug',
      name: 'Infused Slug',
      rank: 'NORMAL',
      type: ['GROUND'],
      race: 'INFECTED_CREATURE',
      level,
      levels: {
        0: { hp: 2460, atk: 260, def: 0, res: 0 }
      },
      speed: 1.0,
      weight: 0,
      attackInterval: 1.7,
      lifeCost: 1
    });
    this.hasExploded = false;
  }

  // Explode on death (not when leaking). SILENCE suppresses it.
  onFatalDamage() {
    if (!this.hasExploded) {
      this.hasExploded = true;
      if (!SkillEffectEngine.hasStatus(this, 'SILENCE')) this.explode();
    }
    return false; // still dies
  }

  // Hits operators only, on the slug's tile and the 8 around it.
  explode() {
    const cx = Math.round(this.x);
    const cy = Math.round(this.y);
    CombatEngine.spawnVisualEffect('RING', { x: cx, y: cy, radius: 1.5, color: '#fbbf24', duration: 0.4 });
    for (const op of [...CombatEngine.state.operators]) {
      if (op.isDead || Math.abs(op.x - cx) > 1 || Math.abs(op.y - cy) > 1) continue;
      op.takeDamage(CombatEngine.computeDamage(this.atk * BLAST_SCALE, op, 'PHYSICAL'), this, 'PHYSICAL');
    }
  }
}
