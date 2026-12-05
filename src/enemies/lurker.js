import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

export class Lurker extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'lurker',
      name: 'Lurker',
      rank: 'NORMAL',
      type: ['GROUND', 'STEALTH'],
      level,
      levels: {
        0: { hp: 2200, atk: 300, def: 90, res: 20 },
        1: { hp: 3400, atk: 400, def: 130, res: 20 }
      },
      speed: 1.0,
      weight: 1,
      attackInterval: 2.0,
      lifeCost: 1
    });
  }

  isInvisible() {
    return !CombatEngine.isEnemyRevealed(this);
  }

  takeDamage(amount, attacker, damageType) {
    if (this.isInvisible()) return;
    super.takeDamage(amount, attacker, damageType);
  }

  draw(ctx, tileSize) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const r = tileSize * 0.24;
    const floatTiles = this.getFloatOffset();
    const by = cy - floatTiles * tileSize;

    ctx.save();

    if (floatTiles > 0) {
      const scale = Math.max(0.35, 1 - floatTiles * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + r * 0.55, r * 0.95 * scale, r * 0.38 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const stars = SkillEffectEngine.hasStatus(this, 'LEVITATE') ? this.getLevitateStars(cx, by, r) : [];
    stars.filter(s => !s.front).forEach(s => this.drawSparkle(ctx, s.x, s.y, s.size));

    ctx.fillStyle = this.isInvulnerable
      ? '#f8fafc'
      : this.isInvisible()
        ? '#6b7280'
        : '#f97316';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;

    ctx.beginPath();
    ctx.arc(cx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    stars.filter(s => s.front).forEach(s => this.drawSparkle(ctx, s.x, s.y, s.size));

    // Name label
    drawNameLabel(ctx, this.name, cx, by, r * 1.75, tileSize * 0.12);

    // Thin HP Bar
    const barW = tileSize * 0.55;
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, by - r - 8, barW, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(barX, by - r - 8, barW * hpRatio, 4);

    ctx.restore();
  }
}