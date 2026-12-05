import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

// Invisible Crossbowman Leader (enemy_1019_jshoot_2)
const BOLT_SPEED = 10.5;
const BOLT_COLOR = '#fde047';

// Greatbow palette (matches the visible crossbowman)
const BOW_WOOD = '#78350f';
const BOW_WOOD_DARK = '#451a03';
const BOW_TIP = '#94a3b8';
const BOW_GRIP = '#3f2607';
const BOW_STRING = '#e2e8f0';
const ARROW_SHAFT = '#e7e5e4';
const ARROW_HEAD = '#f8fafc';
const FLETCH_COLOR = '#f97316';

export class InvisibleCrossbowmanLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'invisible_crossbowman_leader',
      name: 'Invisible Crossbowman Leader',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED', 'STEALTH'],
      race: null,
      level,
      levels: {
        0: { hp: 2700, atk: 310, def: 130, res: 20 }
      },
      speed: 0.9,
      weight: 1,
      attackRange: 2.2,
      attackInterval: 2.7,
      lifeCost: 1
    });

    // Greatbow aim direction (radians). Defaults to facing left.
    this.aimAngle = Math.PI;
  }

  isInvisible() {
    return !CombatEngine.isEnemyRevealed(this);
  }

  takeDamage(amount, attacker, damageType) {
    if (this.isInvisible()) return;
    super.takeDamage(amount, attacker, damageType);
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

    // Muzzle flash
    CombatEngine.spawnVisualEffect('RING', {
      x: startX,
      y: startY,
      radius: 0.28,
      color: BOLT_COLOR,
      duration: 0.16
    });

    const proj = {
      x: startX,
      y: startY,
      tx: target.x,
      ty: target.y,
      angle: Math.atan2(target.y - startY, target.x - startX),
      trail: [{ x: startX, y: startY }],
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

          spawnBoltImpactVfx(proj.x, proj.y, proj.angle);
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
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = Math.max(1.5, tileSize * 0.045 * t);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo((p0.x + 0.5) * tileSize, (p0.y + 0.5) * tileSize);
          ctx.lineTo((p1.x + 0.5) * tileSize, (p1.y + 0.5) * tileSize);
          ctx.stroke();
          ctx.restore();
        }

        // Crossbow bolt body
        const px = (proj.x + 0.5) * tileSize;
        const py = (proj.y + 0.5) * tileSize;
        const len = tileSize * 0.28;

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(proj.angle);

        // Glow
        ctx.shadowColor = BOLT_COLOR;
        ctx.shadowBlur = 8;

        // Shaft
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = Math.max(2, tileSize * 0.045);
        ctx.beginPath();
        ctx.moveTo(-len * 0.7, 0);
        ctx.lineTo(len * 0.4, 0);
        ctx.stroke();

        // Arrowhead
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(len * 0.85, 0);
        ctx.lineTo(len * 0.2, -tileSize * 0.065);
        ctx.lineTo(len * 0.2, tileSize * 0.065);
        ctx.closePath();
        ctx.fill();

        // Fletching
        ctx.strokeStyle = '#f97316';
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

    // Greatbow (turned toward last target)
    this._drawGreatbow(ctx, cx, by, r, this.aimAngle);

    stars.filter(s => s.front).forEach(s => this.drawSparkle(ctx, s.x, s.y, s.size));

    drawNameLabel(ctx, this.name, cx, by, r * 1.75, tileSize * 0.12);

    const barW = tileSize * 0.55;
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, by - r - 8, barW, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(barX, by - r - 8, barW * hpRatio, 4);

    ctx.restore();
  }

  _drawGreatbow(ctx, cx, cy, r, angle) {
    // Bow matches the body's current visibility tint
    const invisible = this.isInvisible();
    const bowWood = invisible ? '#6b7280' : BOW_WOOD;
    const bowWoodDark = invisible ? '#374151' : BOW_WOOD_DARK;
    const bowTip = invisible ? '#9ca3af' : BOW_TIP;
    const bowGrip = invisible ? '#4b5563' : BOW_GRIP;
    const bowString = invisible ? '#d1d5db' : BOW_STRING;
    const arrowShaft = invisible ? '#d1d5db' : ARROW_SHAFT;
    const arrowHead = invisible ? '#e5e7eb' : ARROW_HEAD;
    const fletchColor = invisible ? '#9ca3af' : FLETCH_COLOR;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    const tipX = r * 0.20;
    const tipY = r * 1.30;
    const belly = r * 1.35;
    const nockX = -r * 0.35;

    // Limbs — dark outline
    ctx.lineCap = 'round';
    ctx.strokeStyle = bowWoodDark;
    ctx.lineWidth = Math.max(3, r * 0.20);
    ctx.beginPath();
    ctx.moveTo(tipX, -tipY);
    ctx.quadraticCurveTo(belly, 0, tipX, tipY);
    ctx.stroke();

    // Limbs — wood
    ctx.strokeStyle = bowWood;
    ctx.lineWidth = Math.max(2, r * 0.13);
    ctx.beginPath();
    ctx.moveTo(tipX, -tipY);
    ctx.quadraticCurveTo(belly, 0, tipX, tipY);
    ctx.stroke();

    // Metal limb tips
    ctx.fillStyle = bowTip;
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(tipX, sy * tipY, Math.max(2, r * 0.075), 0, Math.PI * 2);
      ctx.fill();
    }

    // Riser / grip
    ctx.fillStyle = bowGrip;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(r * 0.62, -r * 0.26, r * 0.26, r * 0.52, r * 0.08);
    ctx.fill();
    ctx.stroke();

    // String, pulled back to the nock
    ctx.strokeStyle = bowString;
    ctx.lineWidth = Math.max(1, r * 0.03);
    ctx.beginPath();
    ctx.moveTo(tipX, -tipY);
    ctx.lineTo(nockX, 0);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Nocked arrow
    const headX = r * 1.45;
    const headBase = headX - r * 0.28;

    ctx.strokeStyle = arrowShaft;
    ctx.lineWidth = Math.max(1.5, r * 0.055);
    ctx.beginPath();
    ctx.moveTo(nockX, 0);
    ctx.lineTo(headBase, 0);
    ctx.stroke();

    ctx.fillStyle = arrowHead;
    ctx.beginPath();
    ctx.moveTo(headX, 0);
    ctx.lineTo(headBase, -r * 0.12);
    ctx.lineTo(headBase, r * 0.12);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = fletchColor;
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

function spawnBoltImpactVfx(x, y, angle) {
  CombatEngine.spawnVisualEffect('RING', {
    x,
    y,
    radius: 0.36,
    color: BOLT_COLOR,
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
      ctx.strokeStyle = '#fef08a';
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