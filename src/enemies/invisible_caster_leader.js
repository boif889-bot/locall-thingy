import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';
import { drawNameLabel } from '../utils/drawLabel.js';

// Invisible Caster Leader (enemy_1023_jmage_2)
const ORB_SPEED = 8.0;
const LEADER_OUTER = '#f43f5e';
const LEADER_MID = '#e879f9';
const LEADER_CORE = '#fdf4ff';

// Grand Mage Staff palette
const STAFF_SHAFT = '#4c1d95';
const STAFF_SHAFT_DARK = '#2e1065';
const STAFF_WRAP = '#7c3aed';
const STAFF_GOLD = '#fbbf24';
const STAFF_GOLD_DARK = '#b45309';

export class InvisibleCasterLeader extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'invisible_caster_leader',
      name: 'Invisible Caster Leader',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED', 'STEALTH', 'CASTER'],
      race: null,
      level,
      levels: {
        0: { hp: 4200, atk: 400, def: 130, res: 50 }
      },
      speed: 0.8,
      weight: 1,
      attackRange: 2.0,
      attackInterval: 4.0,
      lifeCost: 1
    });

    // Grand staff aim direction (radians). Defaults to facing left.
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
    const damageType = this.damageType || 'ARTS';
    const startX = this.x;
    const startY = this.y - this.getFloatOffset();

    // Swing the grand staff toward the target
    this.aimAngle = Math.atan2(target.y - startY, target.x - startX);

    // Double cast pulse
    CombatEngine.spawnVisualEffect('RING', {
      x: startX,
      y: startY,
      radius: 0.42,
      color: LEADER_MID,
      duration: 0.26
    });
    CombatEngine.spawnVisualEffect('RING', {
      x: startX,
      y: startY,
      radius: 0.25,
      color: LEADER_OUTER,
      duration: 0.18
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

          spawnLeaderArtsImpactVfx(proj.x, proj.y);
          return;
        }

        proj.x += (dx / dist) * step;
        proj.y += (dy / dist) * step;
        proj.trail.push({ x: proj.x, y: proj.y });
        if (proj.trail.length > 11) proj.trail.shift();
      },
      onDraw(ctx, tileSize) {
        // Twin arcane trail
        for (let i = 0; i < proj.trail.length - 1; i++) {
          const p0 = proj.trail[i];
          const p1 = proj.trail[i + 1];
          const t = (i + 1) / proj.trail.length;

          ctx.save();
          ctx.globalAlpha = t * 0.65;
          ctx.strokeStyle = i % 2 === 0 ? LEADER_OUTER : LEADER_MID;
          ctx.lineWidth = Math.max(2, tileSize * 0.13 * t);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo((p0.x + 0.5) * tileSize, (p0.y + 0.5) * tileSize);
          ctx.lineTo((p1.x + 0.5) * tileSize, (p1.y + 0.5) * tileSize);
          ctx.stroke();
          ctx.restore();
        }

        const px = (proj.x + 0.5) * tileSize;
        const py = (proj.y + 0.5) * tileSize;
        const r = tileSize * 0.13;
        const spin = proj.elapsed * 11;

        ctx.save();
        ctx.translate(px, py);

        // Outer magenta-crimson halo
        const grad = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 2.4);
        grad.addColorStop(0, 'rgba(253, 244, 255, 0.98)');
        grad.addColorStop(0.4, 'rgba(232, 121, 249, 0.8)');
        grad.addColorStop(0.75, 'rgba(244, 63, 94, 0.45)');
        grad.addColorStop(1, 'rgba(244, 63, 94, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r * 2.4, 0, Math.PI * 2);
        ctx.fill();

        // Counter-rotating 6-point sigil
        ctx.save();
        ctx.rotate(-spin);
        ctx.strokeStyle = LEADER_OUTER;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const ang = (i * Math.PI) / 3;
          const sx = Math.cos(ang) * r * 1.45;
          const sy = Math.sin(ang) * r * 1.45;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.restore();

        // Rotating 4-point arcane star
        ctx.rotate(spin);
        ctx.fillStyle = LEADER_MID;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4;
          const rad = i % 2 === 0 ? r * 1.55 : r * 0.5;
          const sx = Math.cos(ang) * rad;
          const sy = Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();

        // Bright core
        ctx.fillStyle = LEADER_CORE;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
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

    // Grand mage staff (turned toward last target)
    this._drawStaff(ctx, cx, by, r, this.aimAngle);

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

  _drawStaff(ctx, cx, cy, r, angle) {
    // Staff re-tints to the muted gray family when the caster is invisible
    const invisible = this.isInvisible();
    const shaftDark = invisible ? '#374151' : STAFF_SHAFT_DARK;
    const shaft = invisible ? '#4b5563' : STAFF_SHAFT;
    const wrap = invisible ? '#6b7280' : STAFF_WRAP;
    const gold = invisible ? '#9ca3af' : STAFF_GOLD;
    const goldDark = invisible ? '#6b7280' : STAFF_GOLD_DARK;
    const crystalCore = invisible ? '#d1d5db' : LEADER_CORE;
    const crystalMid = invisible ? '#9ca3af' : LEADER_MID;
    const crystalOuter = invisible ? '#6b7280' : LEADER_OUTER;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    // Offset perpendicular to aim so the staff is held at the caster's side
    ctx.translate(0, -r * 0.9);

    // Staff geometry (drawn along local +x, head toward target)
    const butt = -r * 0.85;
    const shaftEnd = r * 1.15;
    const headLen = r * 0.55;

    // Butt cap
    ctx.fillStyle = goldDark;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(butt, 0, r * 0.09, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Shaft (dark outline + wood fill)
    ctx.lineCap = 'round';
    ctx.strokeStyle = shaftDark;
    ctx.lineWidth = Math.max(3, r * 0.18);
    ctx.beginPath();
    ctx.moveTo(butt, 0);
    ctx.lineTo(shaftEnd, 0);
    ctx.stroke();

    ctx.strokeStyle = shaft;
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.beginPath();
    ctx.moveTo(butt, 0);
    ctx.lineTo(shaftEnd, 0);
    ctx.stroke();

    // Grip wraps
    ctx.strokeStyle = wrap;
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    for (let i = 0; i < 4; i++) {
      const x = -r * 0.1 + r * 0.4 * (i / 3);
      ctx.beginPath();
      ctx.moveTo(x, -r * 0.085);
      ctx.lineTo(x, r * 0.085);
      ctx.stroke();
    }

    // Gold ferrule band where the head meets the shaft
    ctx.fillStyle = gold;
    ctx.strokeStyle = goldDark;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(shaftEnd - r * 0.06, -r * 0.15, r * 0.18, r * 0.30, r * 0.05);
    ctx.fill();
    ctx.stroke();

    // Grand ornate claw prongs framing the crystal
    ctx.strokeStyle = gold;
    ctx.lineWidth = Math.max(2, r * 0.08);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(shaftEnd + r * 0.05, 0);
    ctx.quadraticCurveTo(shaftEnd + r * 0.35, -r * 0.42, shaftEnd + headLen, -r * 0.20);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(shaftEnd + r * 0.05, 0);
    ctx.quadraticCurveTo(shaftEnd + r * 0.35, r * 0.42, shaftEnd + headLen, r * 0.20);
    ctx.stroke();

    // Prong tip orbs
    ctx.fillStyle = gold;
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(shaftEnd + headLen, sy * r * 0.20, r * 0.075, 0, Math.PI * 2);
      ctx.fill();
    }

    // Floating crystal at the heart of the head
    const crystalX = shaftEnd + headLen * 0.55;

    ctx.save();
    if (!invisible) {
      ctx.shadowColor = LEADER_MID;
      ctx.shadowBlur = 14;
    }
    const grad = ctx.createRadialGradient(crystalX, 0, r * 0.04, crystalX, 0, r * 0.5);
    grad.addColorStop(0, crystalCore);
    grad.addColorStop(0.4, crystalMid);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(crystalX, 0, r * 0.5, 0, Math.PI * 2);
    ctx.fill();

    // Diamond crystal body
    ctx.fillStyle = crystalCore;
    ctx.strokeStyle = crystalOuter;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(crystalX + r * 0.24, 0);
    ctx.lineTo(crystalX, -r * 0.22);
    ctx.lineTo(crystalX - r * 0.24, 0);
    ctx.lineTo(crystalX, r * 0.22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Orbiting ring around the crystal (hidden when invisible to stay muted)
    if (!invisible) {
      ctx.strokeStyle = LEADER_OUTER;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.ellipse(crystalX, 0, r * 0.38, r * 0.12, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }
}

function spawnLeaderArtsImpactVfx(x, y) {
  CombatEngine.spawnVisualEffect('RING', {
    x,
    y,
    radius: 0.56,
    color: LEADER_MID,
    duration: 0.28
  });
  CombatEngine.spawnVisualEffect('RING', {
    x,
    y,
    radius: 0.34,
    color: LEADER_OUTER,
    duration: 0.2
  });

  SkillEffectEngine.spawnMapObject({
    elapsed: 0,
    duration: 0.3,
    onTick(dt, obj) {
      obj.elapsed += dt;
    },
    onDraw(ctx, tileSize, obj) {
      const t = Math.min(1, obj.elapsed / obj.duration);
      const alpha = 1 - t;
      const cx = (x + 0.5) * tileSize;
      const cy = (y + 0.5) * tileSize;
      const arm = tileSize * (0.16 + 0.34 * t);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.rotate(t * 1.1);

      ctx.strokeStyle = LEADER_CORE;
      ctx.lineWidth = 2.4 * (1 - t * 0.5);
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 3);
        ctx.beginPath();
        ctx.moveTo(-arm, 0);
        ctx.lineTo(arm, 0);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = 'rgba(244, 63, 94, 0.3)';
      ctx.beginPath();
      ctx.arc(0, 0, tileSize * 0.28 * (1 - t * 0.3), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
}