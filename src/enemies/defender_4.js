import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

// Defender-4 (enemy_1017_defdrn)
// Flying support drone: does not attack, holds position in the frontline for a long
// duration while granting +300 DEF (non-stacking) to surrounding enemies within 2.5 tiles.
const DEF_UP_AMOUNT = 300;
const DEF_UP_RADIUS = 2.5;
const HOVER_DURATION = 50; // seconds spent anchoring in one section of the stage
const ANCHOR_ROUTE_RATIO = 0.42;
const AURA_COLOR = '#38bdf8';

// Drone visual colors
const DRONE_COLOR = '#475569';       // Slate body
const DRONE_STROKE = '#0f172a';      // Dark outline
const DRONE_ACCENT = '#38bdf8';      // Blue camera light / accents

export class Defender4 extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'defender_4',
      name: 'Defender-4',
      rank: 'NORMAL',
      type: ['AERIAL'],
      race: 'DRONE',
      level,
      levels: {
        0: { hp: 4000, atk: 0, def: 150, res: 20 },
        1: { hp: 8000, atk: 0, def: 200, res: 20 }
      },
      speed: 0.8,
      weight: 0,
      attackRange: DEF_UP_RADIUS,
      attackInterval: 2.0,
      lifeCost: 1
    });

    this._anchorDist = null;
    this._anchored = false;
    this._traveled = 0;
    this._prevX = null;
    this._prevY = null;
    this._hoverTotal = 0;
  }

  isAuraActive() {
    if (this.isDead || this.reachedGoal) return false;
    return !(
      SkillEffectEngine.hasStatus(this, 'STUN') ||
      SkillEffectEngine.hasStatus(this, 'FROZEN') ||
      SkillEffectEngine.hasStatus(this, 'LEVITATE') ||
      SkillEffectEngine.hasStatus(this, 'SILENCE')
    );
  }

  onUpdate() {
    this._updateHoverAnchor();

    if (!this.isAuraActive()) return;

    for (const enemy of CombatEngine.state.enemies) {
      if (!enemy || enemy.isDead || enemy.reachedGoal || enemy === this) continue;
      if (CombatEngine.distance(this.x, this.y, enemy.x, enemy.y) <= DEF_UP_RADIUS) {
        applyDefenderAura(enemy, this);
      }
    }
  }

  _updateHoverAnchor() {
    if (this._anchorDist === null) {
      let totalLen = 0;
      if (this.route && this.route.length >= 2) {
        for (let i = 0; i < this.route.length - 1; i++) {
          totalLen += Math.hypot(
            this.route[i + 1].x - this.route[i].x,
            this.route[i + 1].y - this.route[i].y
          );
        }
      }
      const hasBuiltInWait = Boolean(this.route?.some(wp => (wp.wait || 0) >= 5));
      this._anchorDist = !hasBuiltInWait && totalLen > 0 ? totalLen * ANCHOR_ROUTE_RATIO : Infinity;
      this._prevX = this.x;
      this._prevY = this.y;
    }

    if (this._prevX !== null) {
      this._traveled += Math.hypot(this.x - this._prevX, this.y - this._prevY);
      this._prevX = this.x;
      this._prevY = this.y;
    }

    if (!this._anchored && this.waitTimer <= 0 && this._traveled >= this._anchorDist) {
      this._anchored = true;
      this.waitTimer = HOVER_DURATION;
      this._hoverTotal = HOVER_DURATION;
    }

    if (this.waitTimer > 0) {
      this._hoverTotal = Math.max(this._hoverTotal, this.waitTimer);
    } else {
      this._hoverTotal = 0;
    }
  }

  // Does not attack
  onAttack() {}

  draw(ctx, tileSize) {
    const isHovering = this.waitTimer > 0 && this._hoverTotal > 0;
    const cx = (this.x + 0.5) * tileSize;
    const cy = (this.y + 0.5) * tileSize;
    const floatTiles = this.getFloatOffset();
    const by = cy - floatTiles * tileSize;
    const r = tileSize * 0.38; // Drone bounding radius

    // Draw Aura
    if (this.isAuraActive()) {
      const auraPx = DEF_UP_RADIUS * tileSize;
      const pulse = 0.96 + 0.04 * Math.sin(this.animTime * 3.5);

      ctx.save();
      ctx.fillStyle = isHovering ? 'rgba(56, 189, 248, 0.13)' : 'rgba(56, 189, 248, 0.08)';
      ctx.beginPath();
      ctx.arc(cx, cy, auraPx * pulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isHovering ? 'rgba(56, 189, 248, 0.65)' : 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = isHovering ? 2 : 1.5;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -this.animTime * 18;
      ctx.beginPath();
      ctx.arc(cx, cy, auraPx * pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // --- Custom Drone Shape ---
    ctx.save();

    // Shadow
    const shadowScale = Math.max(0.35, 1 - floatTiles * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.8, r * 0.9 * shadowScale, r * 0.35 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Translate to drone center
    ctx.translate(cx, by);
    
    const fillColor = this.isInvulnerable ? '#f8fafc' : DRONE_COLOR;
    const strokeColor = this.isInvulnerable ? '#94a3b8' : DRONE_STROKE;

    // 1. Lower Legs (Draw behind body)
    ctx.lineWidth = r * 0.16;
    ctx.lineCap = 'round';
    ctx.strokeStyle = fillColor;
    
    // Right leg
    ctx.beginPath();
    ctx.moveTo(r * 0.45, r * 0.1);
    ctx.quadraticCurveTo(r * 0.65, r * 0.4, r * 0.55, r * 0.8);
    ctx.stroke();

    // Left leg
    ctx.beginPath();
    ctx.moveTo(-r * 0.45, r * 0.1);
    ctx.quadraticCurveTo(-r * 0.65, r * 0.4, -r * 0.55, r * 0.8);
    ctx.stroke();

    // Restore styles for outlines
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;

    // 2. Camera/Payload
    ctx.fillStyle = fillColor;
    
    // Mount
    ctx.fillRect(-r * 0.1, r * 0.3, r * 0.2, r * 0.15);
    ctx.strokeRect(-r * 0.1, r * 0.3, r * 0.2, r * 0.15);
    
    // Camera box
    ctx.beginPath();
    ctx.roundRect(-r * 0.25, r * 0.4, r * 0.5, r * 0.35, r * 0.08);
    ctx.fill();
    ctx.stroke();

    // Camera lens / light
    ctx.fillStyle = DRONE_ACCENT;
    ctx.beginPath();
    ctx.arc(0, r * 0.57, r * 0.08, 0, Math.PI * 2);
    ctx.fill();

    // 3. Upper Arms (Draw behind body)
    ctx.fillStyle = fillColor;
    
    // Right arm
    ctx.beginPath();
    ctx.moveTo(r * 0.6, -r * 0.4);
    ctx.lineTo(r * 1.05, -r * 0.55);
    ctx.lineTo(r * 1.05, -r * 0.35);
    ctx.lineTo(r * 0.6, -r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Left arm
    ctx.beginPath();
    ctx.moveTo(-r * 0.6, -r * 0.4);
    ctx.lineTo(-r * 1.05, -r * 0.55);
    ctx.lineTo(-r * 1.05, -r * 0.35);
    ctx.lineTo(-r * 0.6, -r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 4. Main Body
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.45); // Top center dip
    ctx.lineTo(r * 0.75, -r * 0.5); // Top right corner
    ctx.quadraticCurveTo(r * 0.7, r * 0.1, 0, r * 0.35); // Taper down to bottom center
    ctx.quadraticCurveTo(-r * 0.7, r * 0.1, -r * 0.75, -r * 0.5); // Taper up to top left
    ctx.lineTo(0, -r * 0.45); // Back to center
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Body panel line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.45);
    ctx.lineTo(0, r * 0.3);
    ctx.stroke();

    // 5. Propellers
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.fillStyle = fillColor;

    // Right propeller blade
    ctx.beginPath();
    ctx.roundRect(r * 0.65, -r * 0.7, r * 0.85, r * 0.14, r * 0.07);
    ctx.fill();
    ctx.stroke();
    // Right hub
    ctx.fillRect(r * 0.95, -r * 0.6, r * 0.25, r * 0.2);
    ctx.strokeRect(r * 0.95, -r * 0.6, r * 0.25, r * 0.2);

    // Left propeller blade
    ctx.beginPath();
    ctx.roundRect(-r * 1.5, -r * 0.7, r * 0.85, r * 0.14, r * 0.07);
    ctx.fill();
    ctx.stroke();
    // Left hub
    ctx.fillRect(-r * 1.2, -r * 0.6, r * 0.25, r * 0.2);
    ctx.strokeRect(-r * 1.2, -r * 0.6, r * 0.25, r * 0.2);

    // Propeller spin effect
    if (!this.isDead && this.isAuraActive()) {
      const spinAngle = this.animTime * 15;
      
      ctx.fillStyle = 'rgba(56, 189, 248, 0.4)';
      
      // Right spin
      ctx.save();
      ctx.translate(r * 1.075, -r * 0.63);
      ctx.rotate(spinAngle);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.42, r * 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Left spin
      ctx.save();
      ctx.translate(-r * 1.075, -r * 0.63);
      ctx.rotate(-spinAngle);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.42, r * 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore(); // Restore translation context

    // Name label (in front of the body)
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.font = `bold ${Math.max(10, Math.round(tileSize * 0.12))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.strokeText(this.name, cx, by + r * 1.05);
    ctx.fillText(this.name, cx, by + r * 1.05);

    // HP bar
    const barW = tileSize * 0.55;
    const barX = cx - barW / 2;
    const hpRatio = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(barX, by - r * 1.4, barW, 4);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(barX, by - r * 1.4, barW * hpRatio, 4);

    // Station-keeping countdown arc around the drone while anchored
    if (isHovering && !this.isDead && !this.reachedGoal) {
      const arcR = tileSize * 0.24 + 4;
      const ratio = Math.max(0, Math.min(1, this.waitTimer / this._hoverTotal));

      ctx.save();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, by, arcR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = AURA_COLOR;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, by, arcR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();
      ctx.restore();
    }
  }
}

function applyDefenderAura(enemy, source) {
  const aura = (enemy._defender4Aura ??= {
    applied: 0,
    sources: new Set(),
    token: null
  });

  aura.sources.add(source);
  if (aura.applied === 0) {
    enemy.def += DEF_UP_AMOUNT;
    aura.applied = DEF_UP_AMOUNT;
  }

  if (!aura.token) {
    spawnAuraWatcher(enemy, aura);
  }
}

function spawnAuraWatcher(enemy, aura) {
  const token = {};
  aura.token = token;

  SkillEffectEngine.spawnMapObject({
    duration: 1e9,
    onTick(dt, obj) {
      if (aura.token !== token) {
        obj.duration = 0;
        return;
      }

      for (const src of [...aura.sources]) {
        if (
          !src.isAuraActive() ||
          !CombatEngine.state.enemies.includes(src) ||
          CombatEngine.distance(src.x, src.y, enemy.x, enemy.y) > DEF_UP_RADIUS
        ) {
          aura.sources.delete(src);
        }
      }

      if (enemy.isDead || enemy.reachedGoal || aura.sources.size === 0) {
        enemy.def = Math.max(0, enemy.def - aura.applied);
        aura.applied = 0;
        aura.sources.clear();
        aura.token = null;
        obj.duration = 0;
      }
    },
    onDraw(ctx, tileSize) {
      if (aura.token !== token || !aura.applied || enemy.isDead || enemy.reachedGoal) return;
      const cx = (enemy.x + 0.5) * tileSize + tileSize * 0.36;
      const cy = (enemy.y + 0.5 - enemy.getFloatOffset()) * tileSize + tileSize * 0.36;

      ctx.save();
      ctx.font = `bold ${Math.max(8, Math.round(tileSize * 0.14))}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0f172a';
      ctx.fillStyle = AURA_COLOR;
      const label = `+${aura.applied} DEF`;
      ctx.strokeText(label, cx, cy);
      ctx.fillText(label, cx, cy);
      ctx.restore();
    }
  });
}