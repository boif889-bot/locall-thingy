import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

// Invisible Caster (enemy_1023_jmage)
const ORB_SPEED = 7.5;
const ARTS_COLOR = '#c084fc';
const ARTS_CORE = '#f5d0fe';

export class InvisibleCaster extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'invisible_caster',
      name: 'Invisible Caster',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED', 'STEALTH', 'CASTER'],
      race: null,
      level,
      levels: {
        0: { hp: 2200, atk: 350, def: 80, res: 50 }
      },
      speed: 0.8,
      weight: 1,
      attackRange: 2.0,
      attackInterval: 4.0,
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

  onAttack(target) {
    if (!target || target.isDead) return;

    const attacker = this;
    const atkSnapshot = this.atk;
    const damageType = this.damageType || 'ARTS';
    const startX = this.x;
    const startY = this.y - this.getFloatOffset();

    // Arcane cast ring
    CombatEngine.spawnVisualEffect('RING', {
      x: startX,
      y: startY,
      radius: 0.34,
      color: ARTS_COLOR,
      duration: 0.24
    });

    const proj = {
      x: startX,
      y: startY,
      tx: target.x,
      ty: target.y,
      elapsed: 0,
      trail: [{ x: startX, y: startY }],
      duration: 4.0,
      onTick(dt, obj) {
        obj.elapsed += dt;

        if (!target.isDead && target.isDeployed) {
          proj.tx = target.x;
          proj.ty = target.y;
        }

        const dx = proj.tx - proj.x;
        const dy = proj.ty - proj.y;
        const dist = Math.hypot(dx, dy);
        const step = ORB_SPEED * dt;

        if (dist <= step) {
          proj.x = proj.tx;
          proj.y = proj.ty;
          obj.duration = 0;

          if (!target.isDead && target.isDeployed && !target.isInvulnerable) {
            const dmg = CombatEngine.computeDamage(atkSnapshot, target, damageType);
            target.takeDamage(dmg, attacker, damageType);
          }

          spawnArtsImpactVfx(proj.x, proj.y);
          return;
        }

        proj.x += (dx / dist) * step;
        proj.y += (dy / dist) * step;
        proj.trail.push({ x: proj.x, y: proj.y });
        if (proj.trail.length > 9) proj.trail.shift();
      },
      onDraw(ctx, tileSize) {
        // Arcane ribbon trail
        for (let i = 0; i < proj.trail.length - 1; i++) {
          const p0 = proj.trail[i];
          const p1 = proj.trail[i + 1];
          const t = (i + 1) / proj.trail.length;

          ctx.save();
          ctx.globalAlpha = t * 0.55;
          ctx.strokeStyle = '#9333ea';
          ctx.lineWidth = Math.max(1.5, tileSize * 0.11 * t);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo((p0.x + 0.5) * tileSize, (p0.y + 0.5) * tileSize);
          ctx.lineTo((p1.x + 0.5) * tileSize, (p1.y + 0.5) * tileSize);
          ctx.stroke();
          ctx.restore();
        }

        const px = (proj.x + 0.5) * tileSize;
        const py = (proj.y + 0.5) * tileSize;
        const r = tileSize * 0.11;
        const spin = proj.elapsed * 9;

        ctx.save();
        ctx.translate(px, py);

        // Outer glow
        const grad = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 2.1);
        grad.addColorStop(0, 'rgba(245, 208, 254, 0.95)');
        grad.addColorStop(0.45, 'rgba(168, 85, 247, 0.75)');
        grad.addColorStop(1, 'rgba(168, 85, 247, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r * 2.1, 0, Math.PI * 2);
        ctx.fill();

        // Rotating 4-point arcane star
        ctx.rotate(spin);
        ctx.fillStyle = ARTS_COLOR;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4;
          const rad = i % 2 === 0 ? r * 1.45 : r * 0.48;
          const sx = Math.cos(ang) * rad;
          const sy = Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();

        // Bright core
        ctx.fillStyle = ARTS_CORE;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
        ctx.fill();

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
}

function spawnArtsImpactVfx(x, y) {
  CombatEngine.spawnVisualEffect('RING', {
    x,
    y,
    radius: 0.45,
    color: ARTS_COLOR,
    duration: 0.25
  });

  SkillEffectEngine.spawnMapObject({
    elapsed: 0,
    duration: 0.26,
    onTick(dt, obj) {
      obj.elapsed += dt;
    },
    onDraw(ctx, tileSize, obj) {
      const t = Math.min(1, obj.elapsed / obj.duration);
      const alpha = 1 - t;
      const cx = (x + 0.5) * tileSize;
      const cy = (y + 0.5) * tileSize;
      const arm = tileSize * (0.14 + 0.28 * t);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.8);

      ctx.strokeStyle = ARTS_CORE;
      ctx.lineWidth = 2.2 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.moveTo(-arm, 0);
      ctx.lineTo(arm, 0);
      ctx.moveTo(0, -arm);
      ctx.lineTo(0, arm);
      ctx.stroke();

      ctx.fillStyle = 'rgba(192, 132, 252, 0.35)';
      ctx.beginPath();
      ctx.arc(0, 0, tileSize * 0.22 * (1 - t * 0.3), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
}