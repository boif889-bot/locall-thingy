import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

const FLIGHT_TIME = 0.6; // seconds from launch to impact

export class MortarLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'mortar_leader',
      name: 'Mortar Leader',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED'],
      level,
      levels: {
        0: { hp: 5000, atk: 550, def: 150, res: 0 }
      },
      speed: 0.8,
      weight: 2,
      attackRange: 7,
      attackInterval: 4.5,
      lifeCost: 1
    });
  }

  // Lob a shell at the target's tile; it hits that tile and the 8 around it.
  onAttack(target) {
    const sx = this.x;
    const sy = this.y;
    const tx = Math.round(target.x);
    const ty = Math.round(target.y);
    const atk = this.atk; // snapshot at launch

    SkillEffectEngine.spawnMapObject({
      duration: FLIGHT_TIME,
      onDraw(ctx, tileSize, obj) {
        const t = Math.min(1, obj.elapsed / obj.duration);
        const x = sx + (tx - sx) * t;
        const y = sy + (ty - sy) * t - Math.sin(Math.PI * t) * 1.2;
        ctx.save();
        // Warning area
        ctx.fillStyle = 'rgba(239, 68, 68, 0.18)';
        ctx.fillRect((tx - 1) * tileSize, (ty - 1) * tileSize, tileSize * 3, tileSize * 3);
        // Shell
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc((x + 0.5) * tileSize, (y + 0.5) * tileSize, tileSize * 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    });

    SkillEffectEngine.setTimer(FLIGHT_TIME, () => {
      CombatEngine.spawnVisualEffect('RING', { x: tx, y: ty, radius: 1.5, color: '#f97316', duration: 0.35 });
      for (const op of [...CombatEngine.state.operators]) {
        if (op.isDead || Math.abs(op.x - tx) > 1 || Math.abs(op.y - ty) > 1) continue;
        op.takeDamage(CombatEngine.computeDamage(atk, op, this.damageType), this, this.damageType);
      }
    });
  }
}
