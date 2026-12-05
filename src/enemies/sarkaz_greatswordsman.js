import { BaseEnemy } from '../entities/BaseEnemy.js';
import { drawNameLabel } from '../utils/drawLabel.js';

const BODY_COLOR = '#d68d0f';
const BODY_STROKE = '#2a230f';
const HORN_COLOR = '#7f600b';
const SWORD_COLOR = '#94a3b8';
const SWORD_EDGE = '#e2e8f0';

export class SarkazGreatswordsman extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'sarkaz_greatswordsman',
      name: 'Sarkaz Greatswordsman',
      rank: 'ELITE',
      type: ['GROUND'],
      race: 'SARKAZ',
      level,
      levels: {
        0: { hp: 7500, atk: 600, def: 230, res: 50 },
        1: { hp: 10000, atk: 900, def: 350, res: 50 }
      },
      speed: 0.85,
      weight: 2,
      attackInterval: 2.0,
      lifeCost: 1
    });

    this.bodyColor = BODY_COLOR;
    this.bodyRadiusScale = 0.28;
  }

  draw(ctx, tileSize) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const r = tileSize * this.bodyRadiusScale;
    const floatTiles = this.getFloatOffset();
    const by = cy - floatTiles * tileSize;

    ctx.save();

    // Shadow
    const shadowScale = Math.max(0.35, 1 - floatTiles * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.55, r * 0.95 * shadowScale, r * 0.38 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Greatsword behind body
    this._drawGreatsword(ctx, cx, by, r);

    // Body
    ctx.fillStyle = this.isInvulnerable ? '#f8fafc' : this.bodyColor;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - r, by - r, r * 2, r * 2, r * 0.35);
    ctx.fill();
    ctx.stroke();

    // Horns
    this._drawHorns(ctx, cx, by, r);

    // Name label
    drawNameLabel(ctx, this.name, cx, by, r * 1.95, tileSize * 0.12);

    // HP bar
    const barW = tileSize * 0.55;
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, by - r - 10, barW, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(barX, by - r - 10, barW * hpRatio, 4);

    ctx.restore();
  }

  _drawHorns(ctx, cx, cy, r) {
    ctx.fillStyle = HORN_COLOR;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.2;

    // Left horn
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.65, cy - r * 0.85);
    ctx.quadraticCurveTo(cx - r * 1.00, cy - r * 1.30, cx - r * 0.75, cy - r * 1.70);
    ctx.quadraticCurveTo(cx - r * 0.50, cy - r * 1.25, cx - r * 0.35, cy - r * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Right horn
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.65, cy - r * 0.85);
    ctx.quadraticCurveTo(cx + r * 1.00, cy - r * 1.30, cx + r * 0.75, cy - r * 1.70);
    ctx.quadraticCurveTo(cx + r * 0.50, cy - r * 1.25, cx + r * 0.35, cy - r * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  _drawGreatsword(ctx, cx, cy, r) {
    ctx.save();
    ctx.translate(cx + r * 0.9, cy - r * 0.05);
    ctx.rotate(-Math.PI / 4);

    // Blade
    ctx.fillStyle = SWORD_COLOR;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.14, r * 0.20);
    ctx.lineTo(-r * 0.10, -r * 0.90);
    ctx.lineTo(0,         -r * 1.10);
    ctx.lineTo(r * 0.10,  -r * 0.90);
    ctx.lineTo(r * 0.14,   r * 0.20);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Edge
    ctx.strokeStyle = SWORD_EDGE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.05);
    ctx.lineTo(0,  r * 0.15);
    ctx.stroke();

    // Guard
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(-r * 0.22, r * 0.18, r * 0.44, r * 0.10);

    // Handle
    ctx.fillStyle = '#78350f';
    ctx.fillRect(-r * 0.06, r * 0.28, r * 0.12, r * 0.35);

    ctx.restore();
  }
}