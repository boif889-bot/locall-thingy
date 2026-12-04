import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

// Infused Originium Slug α (enemy_1021_bslime_2)
// Trait: on death, deals ATK x 4 Physical damage to operators in a 3x3 area.
const BLAST_SCALE = 4; // boom.atk_scale

export class InfusedSlugA extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'infused_slug_a',
      name: 'Infused α',
      rank: 'NORMAL',
      type: ['GROUND'],
      race: 'INFECTED_CREATURE',
      level,
      levels: {
        0: { hp: 3700, atk: 350, def: 0, res: 0 }
      },
      speed: 1.0,
      weight: 0,
      attackInterval: 1.7,
      lifeCost: 1
    });
    this.hasExploded = false;
  }

  // Only fires when killed; leaking into the Blue Box never calls onFatalDamage.
  // SILENCE suppresses it (same rule as the base Infused Slug).
  onFatalDamage() {
    if (!this.hasExploded) {
      this.hasExploded = true;
      if (!SkillEffectEngine.hasStatus(this, 'SILENCE')) this.explode();
    }
    return false; // still dies
  }

  // Hits operators on the slug's tile and the 8 tiles around it.
  explode() {
    const cx = Math.round(this.x);
    const cy = Math.round(this.y);
    const raw = this.atk * BLAST_SCALE;

    CombatEngine.spawnVisualEffect('RING', { x: cx, y: cy, radius: 1.5, color: '#fbbf24', duration: 0.45 });
    SkillEffectEngine.spawnMapObject({
      duration: 0.35,
      onDraw(ctx, tileSize, obj) {
        const t = obj.elapsed / obj.duration;
        ctx.save();
        ctx.globalAlpha = 0.45 * (1 - t);
        ctx.fillStyle = '#f97316';
        ctx.fillRect((cx - 1) * tileSize, (cy - 1) * tileSize, tileSize * 3, tileSize * 3);
        ctx.restore();
      }
    });

    for (const op of [...CombatEngine.state.operators]) {
      if (op.isDead || Math.abs(op.x - cx) > 1 || Math.abs(op.y - cy) > 1) continue;
      op.takeDamage(CombatEngine.computeDamage(raw, op, 'PHYSICAL'), this, 'PHYSICAL');
    }
  }
}
