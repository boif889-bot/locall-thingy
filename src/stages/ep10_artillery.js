import { BaseStage } from '../entities/BaseStage.js';
import { CombatEngine } from '../engines/CombatEngine.js';

export class Ep10ArtilleryStage extends BaseStage {
  constructor(mode = 'NORMAL') {
    super({
      name: '10-12: Londinium Outskirts',
      mode, // 'NORMAL' or 'CHALLENGE'
      startingDP: 12,
      maxLife: 3,
      // 0 = Wall, 1 = Ground, 2 = High Ground, 8 = Red Box, 9 = Blue Box
      grid: [
        [0, 0, 2, 2, 2, 0, 0],
        [8, 1, 1, 1, 1, 1, 9],
        [0, 0, 2, 1, 2, 0, 0]
      ],
      // Stage initiates all enemy pathing routes here
      routes: {
        main_lane: [
          { x: 0, y: 1, wait: 0 },
          { x: 3, y: 1, wait: 2.0 },
          { x: 6, y: 1, wait: 0 }
        ]
      },
      // Normal Mode vs. Challenge Mode Restrictions
      challengeRestrictions: {
        bannedClasses: ['DEFENDER'],
        dpCostMultiplier: { GLOBAL: 1.0, GUARD: 1.5 }, // Guards cost 50% more DP
        enemyLevelOffset: 1, // Spawns enemies 1 level higher than baseline
        bossStatMultiplier: { hp: 1.3, atk: 1.2 }
      },
      // Wave timeline specifies enemyId, level, and route
      waves: [
        { time: 2.0, enemyId: 'originium_slug', level: 0, route: 'main_lane' },
        { time: 15.0, enemyId: 'frostnova', level: 0, route: 'main_lane' }
      ]
    });

    // Unique Stage Gimmick: Londinium Secondary Defense Artillery
    this.artilleryCharge = 0;
    this.artilleryMaxCharge = 25;
    this.lockedTargetOp = null;
  }

  onStageTick(dt) {
    this.artilleryCharge += dt;
    if (this.artilleryCharge >= 20 && !this.lockedTargetOp) {
      this.lockedTargetOp = CombatEngine.getHighestBlockOperator();
    }
    if (this.artilleryCharge >= this.artilleryMaxCharge) {
      this.artilleryCharge = 0;
      if (this.lockedTargetOp) {
        const { x, y } = this.lockedTargetOp;
        CombatEngine.dealAreaDamage({
          x, y, radius: 1.5, amount: 3000, type: 'TRUE', hitsAllies: true, hitsEnemies: true
        });
      }
      this.lockedTargetOp = null;
    }
  }

  onDrawOverlay(ctx, tileSize) {
    if (this.lockedTargetOp) {
      ctx.strokeStyle = 'rgba(255, 0, 0, 0.8)';
      ctx.lineWidth = 3;
      ctx.strokeRect(
        (this.lockedTargetOp.x - 1) * tileSize,
        (this.lockedTargetOp.y - 1) * tileSize,
        tileSize * 3,
        tileSize * 3
      );
    }
  }
}