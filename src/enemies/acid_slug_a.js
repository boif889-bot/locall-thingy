import { BaseEnemy } from '../entities/BaseEnemy.js';
import { CombatEngine } from '../engines/CombatEngine.js';
import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

// Acid Originium Slug α (enemy_1004_mslime_2)
// Trait: every attack reduces the target's DEF by 15 (defdown.def -15).
const DEF_DOWN_PER_HIT = 15;
const DEF_DOWN_DURATION = 10;          // seconds, refreshed by every acid hit
const DEF_DOWN_STATUS = 'ACID_DEF_DOWN';
const ACID_COLOR = '#84cc16';

export class AcidSlugA extends BaseEnemy {
  constructor(level = 0) {
    super({
      id: 'acid_slug_a',
      name: 'Acid Slug α',
      rank: 'NORMAL',
      type: ['GROUND', 'RANGED'],
      race: 'INFECTED_CREATURE',
      level,
      levels: {
        0: { hp: 2780, atk: 290, def: 0, res: 0 }
      },
      speed: 1.0,
      weight: 0,
      attackRange: 1.75,
      attackInterval: 3.3,
      lifeCost: 1
    });
  }

  onAttack(target) {
    CombatEngine.dealDamage(this, target, 1.0, this.damageType);
    CombatEngine.spawnVisualEffect('RING', {
      x: target.x, y: target.y, radius: 0.4, color: ACID_COLOR, duration: 0.3
    });
    if (!target.isDead) applyAcid(target);
  }
}

/**
 * Stacking DEF shred. Stacks build up on the operator (DEF never goes below 0)
 * and all of them wear off together DEF_DOWN_DURATION seconds after the last hit.
 *
 * The reduction is written straight onto op.def so every damage source sees it.
 * A watcher map object puts the exact amount back when the status expires, or
 * when the operator dies or retreats (deploy clears statuses, so a redeploy also
 * restores it).
 */
function applyAcid(op) {
  const shred = (op.acidShred ??= { applied: 0, token: null });
  const baseDef = op.def + shred.applied;
  shred.applied = Math.min(shred.applied + DEF_DOWN_PER_HIT, Math.max(0, baseDef));
  op.def = baseDef - shred.applied;

  SkillEffectEngine.applyStatus(op, DEF_DOWN_STATUS, DEF_DOWN_DURATION);
  if (!shred.token) spawnWatcher(op, shred);
}

function spawnWatcher(op, shred) {
  const token = {};
  shred.token = token;

  SkillEffectEngine.spawnMapObject({
    duration: 1e9,
    onTick(dt, obj) {
      if (shred.token !== token) { obj.duration = 0; return; }
      if (op.isDead || !op.isDeployed || !SkillEffectEngine.hasStatus(op, DEF_DOWN_STATUS)) {
        op.def += shred.applied;
        shred.applied = 0;
        shred.token = null;
        obj.duration = 0;
      }
    },
    onDraw(ctx, tileSize) {
      if (shred.token !== token || !shred.applied || !op.isDeployed) return;
      const x = (op.x + 0.5) * tileSize + tileSize * 0.36;
      const y = (op.y + 0.5) * tileSize + tileSize * 0.38;
      ctx.save();
      ctx.font = `bold ${Math.max(8, Math.round(tileSize * 0.15))}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0f172a';
      ctx.fillStyle = ACID_COLOR;
      const text = `-${shred.applied} DEF`;
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
      ctx.restore();
    }
  });
}
