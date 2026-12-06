import { BaseStage } from '../entities/BaseStage.js';
import { StageEngine } from '../engines/StageEngine.js';

export class PracticeArenaStage extends BaseStage {
  constructor(mode = 'NORMAL') {
    super({
      name: 'PRACTICE: Combat Sandbox',
      mode,
      startingDP: 99,
      maxLife: 99,
      endless: true,
      // 0 = Wall, 1 = Ground, 2 = High Ground, 8 = Red Box, 9 = Blue Box
      grid: [
        [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0],
        [1, 1, 1, 2, 1, 2, 1, 2, 1, 1, 1],
        [8, 1, 1, 1, 1, 1, 1, 1, 1, 1, 9],
        [1, 1, 1, 2, 1, 2, 1, 2, 1, 1, 1],
        [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]
      ],
      routes: {
        center_lane: [
          { x: 0, y: 2, wait: 0 },
          { x: 10, y: 2, wait: 0 }
        ],
        top_lane: [
          { x: 0, y: 2, wait: 0 },
          { x: 1, y: 2, wait: 0 },
          { x: 1, y: 0, wait: 0 },
          { x: 9, y: 0, wait: 0 },
          { x: 9, y: 2, wait: 0 },
          { x: 10, y: 2, wait: 0 }
        ],
        bottom_lane: [
          { x: 0, y: 2, wait: 0 },
          { x: 1, y: 2, wait: 0 },
          { x: 1, y: 4, wait: 0 },
          { x: 9, y: 4, wait: 0 },
          { x: 9, y: 2, wait: 0 },
          { x: 10, y: 2, wait: 0 }
        ]
      },
      challengeRestrictions: {
        enemyLevelOffset: 1,
        enemyStatMultiplier: { hp: 1.25, atk: 1.2 }
      },
      waves: [],
      // Enemies whose file is missing (parked in a zip) are left out of the summon bar
      summonableEnemies: [
        { id: 'shielded_soldier', defaultLevel: 0 },
        { id: 'butcher', defaultLevel: 0 },
        { id: 'hound_pro', defaultLevel: 0 },
        { id: 'monster_mk2', defaultLevel: 0 },
        { id: 'raptor', defaultLevel: 0 },
        { id: 'soldier', defaultLevel: 0 },
        { id: 'crossbowman_leader', defaultLevel: 0 },
        { id: 'mortar_leader', defaultLevel: 0 },
        { id: 'infused_slug', defaultLevel: 0 },
        { id: 'infused_slug_a', defaultLevel: 0 },
        { id: 'rabid_hound_pro', defaultLevel: 0 },
        { id: 'originium_slug_b', defaultLevel: 0 },
        { id: 'caster', defaultLevel: 0 },
        { id: 'airborne_soldier_leader', defaultLevel: 0 },
        { id: 'caster_leader', defaultLevel: 0 },
        { id: 'senior_caster', defaultLevel: 0 },
        { id: 'senior_caster_leader', defaultLevel: 0 },
        { id: 'acid_slug_a', defaultLevel: 0 },
        { id: 'dual_swordsman_leader', defaultLevel: 0 },
        { id: 'light_armored_soldier', defaultLevel: 0 },
        { id: 'light_armored_soldier_leader', defaultLevel: 0 },
        { id: 'heavy_defender', defaultLevel: 0 },
        { id: 'heavy_defender_leader', defaultLevel: 0 },
        { id: 'heavy_defender_lieutenant', defaultLevel: 0 },
        { id: 'metal_crab', defaultLevel: 0 },
        { id: 'lurker', defaultLevel: 0 },
        { id: 'wraith', defaultLevel: 0 },
        { id: 'defender_4', defaultLevel: 0 },
        { id: 'invisible_crossbowman_leader', defaultLevel: 0 },
        { id: 'invisible_caster', defaultLevel: 0 },
        { id: 'invisible_caster_leader', defaultLevel: 0 },
        { id: 'sarkaz_greatswordsman', defaultLevel: 0 },
        { id: 'sarkaz_greatswordsman_leader', defaultLevel: 0 },
        { id: 'sarkaz_crossbowman', defaultLevel: 0 },
        { id: 'sarkaz_crossbowman_leader', defaultLevel: 0 },
        { id: 'sarkaz_caster', defaultLevel: 0 },
        { id: 'sarkaz_caster_leader', defaultLevel: 0 }
      ].filter(e => StageEngine.enemyRegistry.has(e.id))
    });
  }

  onDrawOverlay(ctx, tileSize) {
    ctx.save();
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.22)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    for (const route of Object.values(this.routes)) {
      if (route.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo((route[0].x + 0.5) * tileSize, (route[0].y + 0.5) * tileSize);
      for (let i = 1; i < route.length; i++) {
        ctx.lineTo((route[i].x + 0.5) * tileSize, (route[i].y + 0.5) * tileSize);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}