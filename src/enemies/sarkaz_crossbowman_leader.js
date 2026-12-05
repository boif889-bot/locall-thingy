import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

const BODY_COLOR = '#dc2626';       // red leader body
const BODY_STROKE = '#0f172a';
const HORN_COLOR = '#450a0a';       // darker red-black horns

const BOW_WOOD = '#7f1d1d';         // greatbow limb wood
const BOW_WOOD_DARK = '#450a0a';    // limb outline
const BOW_TIP = '#94a3b8';          // metal nocks at the limb tips
const BOW_GRIP = '#2b0a0a';         // leather-wrapped riser
const BOW_STRING = '#e2e8f0';

const ARROW_SHAFT = '#fca5a5';
const ARROW_HEAD = '#ffffff';
const FLETCH_COLOR = '#b91c1c';
const QUIVER_COLOR = '#450a0a';

const BOLT_COLOR = '#f87171';       // red-tinted bolt for leader
const BOLT_SPEED = 10.5;

export class SarkazCrossbowmanLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'sarkaz_crossbowman_leader',
      name: 'Sarkaz Crossbowman Leader',
      rank: 'ELITE',
      type: ['GROUND', 'RANGED'],
      race: 'SARKAZ',
      level,
      levels: {
        0: { hp: 12000, atk: 570, def: 200, res: 50 }
      },
      speed: 0.8,
      weight: 2,
      attackRange: 2.2,
      attackInterval: 3.0,
      lifeCost: 1
    });

    this.bodyColor = BODY_COLOR;
    this.bodyRadiusScale = 0.30; // slightly bigger than the regular one
    // Greatbow aim direction (radians). Defaults to facing left,
    // since enemies march in from the right side of the map.
    this.aimAngle = Math.PI;
  }

  onAttack(target) {
    if (!target || target.isDead) return;

    const attacker = this;
    const atkSnapshot = this.atk;
    const damageType = this.damageType;
    const startX = this.x;
    const startY = this.y - this.getFloatOffset();

    // Swing the greatbow toward the target
    this.aimAngle = Math.atan2(target.y - startY, target.x - startX);

    // Release point sits at the arrow tip of the drawn bow
    const muzzleOffset = this.bodyRadiusScale * 1.4;
    const muzzleX = startX + Math.cos(this.aimAngle) * muzzleOffset;
    const muzzleY = startY + Math.sin(this.aimAngle) * muzzleOffset;

    // Muzzle flash
    CombatEngine.spawnVisualEffect('RING', {
      x: muzzleX,
      y: muzzleY,
      radius: 0.3,
      color: BOLT_COLOR,
      duration: 0.16
    });

    const proj = {
      x: muzzleX,
      y: muzzleY,
      tx: target.x,
      ty: target.y,
      angle: this.aimAngle,
      trail: [{ x: muzzleX, y: muzzleY }],
      duration: 3.0,
      onTick(dt, obj) {
        if (!target.isDead && target.isDeployed) {
          proj.tx = target.x;
          proj.ty = target.y;
        }

        const dx = proj.tx - proj.x;
        const dy = proj.ty - proj.y;
        const dist = Math.hypot(dx, dy);
        const step = BOLT_SPEED * dt;

        if (dist > 0.001) {
          proj.angle = Math.atan2(dy, dx);
        }

        if (dist <= step) {
          proj.x = proj.tx;
          proj.y = proj.ty;
          obj.duration = 0;

          if (!target.isDead && target.isDeployed && !target.isInvulnerable) {
            const dmg = CombatEngine.computeDamage(atkSnapshot, target, damageType);
            target.takeDamage(dmg, attacker, damageType);
          }

          spawnBoltImpactVfx(proj.x, proj.y, proj.angle, BOLT_COLOR);
          return;
        }

        proj.x += (dx / dist) * step;
        proj.y += (dy / dist) * step;
        proj.trail.push({ x: proj.x, y: proj.y });
        if (proj.trail.length > 6) proj.trail.shift();
      },
      onDraw(ctx, tileSize) {
        // Motion trail
        for (let i = 0; i < proj.trail.length - 1; i++) {
          const p0 = proj.trail[i];
          const p1 = proj.trail[i + 1];
          const t = (i + 1) / proj.trail.length;
          ctx.save();
          ctx.globalAlpha = t * 0.65;
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = Math.max(1.5, tileSize * 0.045 * t);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo((p0.x + 0.5) * tileSize, (p0.y + 0.5) * tileSize);
          ctx.lineTo((p1.x + 0.5) * tileSize, (p1.y + 0.5) * tileSize);
          ctx.stroke();
          ctx.restore();
        }

        // Greatbow arrow body (longer / heavier than a crossbow bolt)
        const px = (proj.x + 0.5) * tileSize;
        const py = (proj.y + 0.5) * tileSize;
        const len = tileSize * 0.34;

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(proj.angle);

        // Glow
        ctx.shadowColor = BOLT_COLOR;
        ctx.shadowBlur = 10;

        // Shaft
        ctx.strokeStyle = '#fca5a5';
        ctx.lineWidth = Math.max(2, tileSize * 0.05);
        ctx.beginPath();
        ctx.moveTo(-len * 0.7, 0);
        ctx.lineTo(len * 0.4, 0);
        ctx.stroke();

        // Arrowhead
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(len * 0.85, 0);
        ctx.lineTo(len * 0.2, -tileSize * 0.075);
        ctx.lineTo(len * 0.2, tileSize * 0.075);
        ctx.closePath();
        ctx.fill();

        // Fletching
        ctx.strokeStyle = '#b91c1c';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-len * 0.55, 0);
        ctx.lineTo(-len * 0.85, -tileSize * 0.055);
        ctx.moveTo(-len * 0.55, 0);
        ctx.lineTo(-len * 0.85, tileSize * 0.055);
        ctx.stroke();

        ctx.restore();
      }
    };

    SkillEffectEngine.spawnMapObject(proj);
  }

  draw(ctx, tileSize) {
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const r = tileSize * this.bodyRadiusScale;
    const floatTiles = this.getFloatOffset();
    const by = cy - floatTiles * tileSize;

    const halfW = r * 0.82;
    const halfH = r * 1.02;

    ctx.save();

    // Shadow
    const shadowScale = Math.max(0.35, 1 - floatTiles * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.55, r * 0.95 * shadowScale, r * 0.38 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Quiver on the back (behind the body)
    this._drawQuiver(ctx, cx, by, r);

    // Body — taller, archer-like silhouette
    ctx.fillStyle = this.isInvulnerable ? '#f8fafc' : this.bodyColor;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - halfW, by - halfH, halfW * 2, halfH * 2, r * 0.32);
    ctx.fill();
    ctx.stroke();

    // Horns
    this._drawHorns(ctx, cx, by, r);

    // Greatbow (turned toward last target)
    this._drawGreatbow(ctx, cx, by, r, this.aimAngle);

    // Name label
    drawNameLabel(ctx, this.name, cx, by, r * 2.05, tileSize * 0.12);

    // HP bar
    const barW = tileSize * 0.55;
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, by - halfH - 10, barW, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(barX, by - halfH - 10, barW * hpRatio, 4);

    ctx.restore();
  }

  _drawHorns(ctx, cx, cy, r) {
    ctx.fillStyle = HORN_COLOR;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.2;

    ctx.beginPath();
    ctx.moveTo(cx - r * 0.62, cy - r * 0.95);
    ctx.quadraticCurveTo(cx - r * 1.00, cy - r * 1.40, cx - r * 0.72, cy - r * 1.85);
    ctx.quadraticCurveTo(cx - r * 0.46, cy - r * 1.35, cx - r * 0.30, cy - r * 0.95);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + r * 0.62, cy - r * 0.95);
    ctx.quadraticCurveTo(cx + r * 1.00, cy - r * 1.40, cx + r * 0.72, cy - r * 1.85);
    ctx.quadraticCurveTo(cx + r * 0.46, cy - r * 1.35, cx + r * 0.30, cy - r * 0.95);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  _drawQuiver(ctx, cx, cy, r) {
    ctx.save();
    ctx.translate(cx - r * 0.95, cy + r * 0.05);
    ctx.rotate(-0.28);

    // Quiver body
    ctx.fillStyle = QUIVER_COLOR;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-r * 0.20, -r * 0.55, r * 0.40, r * 1.05, r * 0.10);
    ctx.fill();
    ctx.stroke();

    // Spare arrows poking out of the top
    const shafts = [-r * 0.11, 0, r * 0.11];
    for (const sx of shafts) {
      ctx.strokeStyle = ARROW_SHAFT;
      ctx.lineWidth = Math.max(1, r * 0.045);
      ctx.beginPath();
      ctx.moveTo(sx, -r * 0.45);
      ctx.lineTo(sx + r * 0.05, -r * 0.92);
      ctx.stroke();

      ctx.strokeStyle = FLETCH_COLOR;
      ctx.lineWidth = Math.max(1, r * 0.04);
      ctx.beginPath();
      ctx.moveTo(sx + r * 0.03, -r * 0.75);
      ctx.lineTo(sx + r * 0.12, -r * 0.86);
      ctx.moveTo(sx + r * 0.03, -r * 0.75);
      ctx.lineTo(sx - r * 0.05, -r * 0.87);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawGreatbow(ctx, cx, cy, r, angle) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    const tipX = r * 0.20;
    const tipY = r * 1.30;
    const belly = r * 1.35;
    const nockX = -r * 0.35;

    // Limbs — dark outline
    ctx.lineCap = 'round';
    ctx.strokeStyle = BOW_WOOD_DARK;
    ctx.lineWidth = Math.max(3, r * 0.20);
    ctx.beginPath();
    ctx.moveTo(tipX, -tipY);
    ctx.quadraticCurveTo(belly, 0, tipX, tipY);
    ctx.stroke();

    // Limbs — wood (with a faint red glow for the leader)
    ctx.save();
    ctx.shadowColor = 'rgba(248, 113, 113, 0.55)';
    ctx.shadowBlur = 8;
    ctx.strokeStyle = BOW_WOOD;
    ctx.lineWidth = Math.max(2, r * 0.13);
    ctx.beginPath();
    ctx.moveTo(tipX, -tipY);
    ctx.quadraticCurveTo(belly, 0, tipX, tipY);
    ctx.stroke();
    ctx.restore();

    // Metal limb tips
    ctx.fillStyle = BOW_TIP;
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(tipX, sy * tipY, Math.max(2, r * 0.075), 0, Math.PI * 2);
      ctx.fill();
    }

    // Riser / grip
    ctx.fillStyle = BOW_GRIP;
    ctx.strokeStyle = BODY_STROKE;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(r * 0.62, -r * 0.26, r * 0.26, r * 0.52, r * 0.08);
    ctx.fill();
    ctx.stroke();

    // String, pulled back to the nock
    ctx.strokeStyle = BOW_STRING;
    ctx.lineWidth = Math.max(1, r * 0.03);
    ctx.beginPath();
    ctx.moveTo(tipX, -tipY);
    ctx.lineTo(nockX, 0);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Nocked arrow
    const headX = r * 1.45;
    const headBase = headX - r * 0.28;

    ctx.strokeStyle = ARROW_SHAFT;
    ctx.lineWidth = Math.max(1.5, r * 0.055);
    ctx.beginPath();
    ctx.moveTo(nockX, 0);
    ctx.lineTo(headBase, 0);
    ctx.stroke();

    ctx.save();
    ctx.shadowColor = BOLT_COLOR;
    ctx.shadowBlur = 8;
    ctx.fillStyle = ARROW_HEAD;
    ctx.beginPath();
    ctx.moveTo(headX, 0);
    ctx.lineTo(headBase, -r * 0.12);
    ctx.lineTo(headBase, r * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = FLETCH_COLOR;
    ctx.lineWidth = Math.max(1, r * 0.045);
    ctx.beginPath();
    ctx.moveTo(nockX + r * 0.06, 0);
    ctx.lineTo(nockX + r * 0.30, -r * 0.13);
    ctx.moveTo(nockX + r * 0.06, 0);
    ctx.lineTo(nockX + r * 0.30, r * 0.13);
    ctx.stroke();

    ctx.restore();
  }
}

function spawnBoltImpactVfx(x, y, angle, color) {
  CombatEngine.spawnVisualEffect('RING', {
    x,
    y,
    radius: 0.36,
    color: color,
    duration: 0.2
  });

  const sparks = Array.from({ length: 5 }, (_, i) => {
    const spread = angle + Math.PI + (i - 2) * 0.38;
    return {
      dx: Math.cos(spread),
      dy: Math.sin(spread),
      speed: 1.4 + (i % 2) * 0.7
    };
  });

  SkillEffectEngine.spawnMapObject({
    duration: 0.22,
    onDraw(ctx, tileSize, obj) {
      const t = obj.elapsed / obj.duration;
      const alpha = Math.max(0, 1 - t);
      const cx = (x + 0.5) * tileSize;
      const cy = (y + 0.5) * tileSize;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#fca5a5';
      ctx.lineWidth = 2;
      for (const s of sparks) {
        const d0 = t * s.speed * 0.25 * tileSize;
        const d1 = (t * s.speed * 0.25 + 0.12) * tileSize;
        ctx.beginPath();
        ctx.moveTo(cx + s.dx * d0, cy + s.dy * d0);
        ctx.lineTo(cx + s.dx * d1, cy + s.dy * d1);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}