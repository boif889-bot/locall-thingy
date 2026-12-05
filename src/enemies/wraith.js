import { BaseEnemy } from '../entities/BaseEnemy.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

export class Wraith extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'wraith',
      name: 'Wraith',
      rank: 'NORMAL',
      type: ['GROUND'],
      level,
      levels: {
        0: { hp: 2300, atk: 100, def: 120, res: 35 }
      },
      speed: 1.2,
      weight: 1,
      attackInterval: 1.0,
      lifeCost: 1
    });
    this.cannotBeBlocked = true;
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

    ctx.fillStyle = this.isInvulnerable ? '#f8fafc' : '#000000';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;

    ctx.beginPath();
    ctx.arc(cx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    stars.filter(s => s.front).forEach(s => this.drawSparkle(ctx, s.x, s.y, s.size));

    // White name label
    const maxW = r * 1.75;
    let fontSize = Math.max(7, Math.floor(tileSize * 0.12));
    ctx.font = `bold ${fontSize}px sans-serif`;
    while (fontSize > 7 && ctx.measureText(this.name).width > maxW) {
      fontSize -= 1;
      ctx.font = `bold ${fontSize}px sans-serif`;
    }
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.name, cx, by);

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