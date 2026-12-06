import { CombatEngine } from '../engines/CombatEngine.js';

/**
 * Terrain features (shared by any stage that passes `terrain: [...]` to BaseStage).
 *
 * Entry shapes (x / y are tile coordinates):
 *   { type: 'FENCE',  x, y }                       friendly  melee-deployable, impassable for enemies
 *   { type: 'HOLE',   x, y }                       friendly  ground enemy shifted into it is defeated
 *   { type: 'HEAT_PUMP', x, y, group, interval, damage, phase }
 *                                                  enemy     periodic TRUE damage to units on it
 *   { type: 'TUNNEL_IN',  x, y, id, delay, exitX, exitY, exitRoute }   enemy
 *   { type: 'TUNNEL_OUT', x, y, id }
 *
 * Grid conventions (so engines / archetypes need no new tile codes):
 *   FENCE      sits on grid 1 (Ground): melee-deployable; CombatEngine.isWalkableTile rejects it.
 *   HOLE       sits on grid 0 (Wall): never deployable, never walkable; applyShift checks it.
 *   HEAT_PUMP  sits on grid 1 or 2: deployable as usual.
 *   TUNNEL_*   sit on grid 1 (lane tiles) but are not deployable (BaseStage.isTerrainDeployBlocked).
 */

export const TERRAIN = Object.freeze({
  FENCE: 'FENCE',
  HOLE: 'HOLE',
  HEAT_PUMP: 'HEAT_PUMP',
  TUNNEL_IN: 'TUNNEL_IN',
  TUNNEL_OUT: 'TUNNEL_OUT'
});
export const FRIENDLY_TERRAIN = new Set([TERRAIN.FENCE, TERRAIN.HOLE]);
export const TUNNEL_COLORS = ['#22d3ee', '#f472b6', '#a3e635', '#fbbf24'];

// ───────────── Tuning knobs ─────────────
const HEAT_PUMP_HITS_ENEMIES = false; // true = eruptions also hurt ground enemies standing on the tiles
const TUNNEL_CAPTURE_RADIUS = 0.25;   // how close to the entrance centre an enemy must be
const ERUPT_WARNING = 1.0;            // seconds of warning pulse before an eruption
const ERUPT_FLASH = 0.35;             // seconds the eruption flash lasts

export class TerrainRuntime {
  constructor(stage, engine) {
    this.stage = stage;
    this.engine = engine;
    this.time = 0;
    this.pumps = new Map();    // group -> { interval, damage, timer, flash, tiles[] }
    this.tunnels = new Map();  // id -> { id, color, inTile, outTile }
    this.transit = [];         // [{ enemy, tunnel, timer }] enemies currently inside a tunnel

    let colorIdx = 0;
    for (const t of stage.terrain) {
      if (t.type === TERRAIN.HEAT_PUMP) {
        if (!this.pumps.has(t.group)) {
          this.pumps.set(t.group, {
            interval: t.interval, damage: t.damage, timer: t.phase ?? t.interval, flash: 0, tiles: []
          });
        }
        this.pumps.get(t.group).tiles.push(t);
      } else if (t.type === TERRAIN.TUNNEL_IN || t.type === TERRAIN.TUNNEL_OUT) {
        if (!this.tunnels.has(t.id)) {
          this.tunnels.set(t.id, { id: t.id, color: TUNNEL_COLORS[colorIdx++ % TUNNEL_COLORS.length] });
        }
        const tn = this.tunnels.get(t.id);
        if (t.type === TERRAIN.TUNNEL_IN) tn.inTile = t; else tn.outTile = t;
      }
    }
  }

  // Stages with a victory check should treat enemies inside a tunnel as still alive.
  hasPending() {
    return this.transit.length > 0;
  }

  tick(dt) {
    this.time += dt;
    for (const g of this.pumps.values()) {
      g.flash = Math.max(0, g.flash - dt);
      g.timer -= dt;
      if (g.timer <= 0) {
        g.timer += g.interval;
        g.flash = ERUPT_FLASH;
        this.erupt(g);
      }
    }
    this.tickTunnels(dt);
  }

  erupt(group) {
    const onPump = (u) => group.tiles.some(t => t.x === Math.round(u.x) && t.y === Math.round(u.y));
    for (const op of [...CombatEngine.state.operators]) {
      if (!op.isDead && onPump(op)) CombatEngine.dealFlatDamage(op, group.damage, 'TRUE');
    }
    if (HEAT_PUMP_HITS_ENEMIES) {
      for (const e of [...CombatEngine.state.enemies]) {
        if (!e.isDead && !e.isAerial && onPump(e)) CombatEngine.dealFlatDamage(e, group.damage, 'TRUE');
      }
    }
  }

  // Ground enemies that walk onto an entrance leave the field (so nothing can target
  // them) and come back out of the exit after `delay` seconds, continuing along the
  // lane the tunnel was generated on.
  tickTunnels(dt) {
    const enemies = this.engine.enemies;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.isDead || e.isAerial || e.blockedBy || e.dormantTimer > 0) continue;
      for (const tn of this.tunnels.values()) {
        const entry = tn.inTile;
        if (!entry || !tn.outTile) continue;
        if (Math.hypot(e.x - entry.x, e.y - entry.y) <= TUNNEL_CAPTURE_RADIUS) {
          enemies.splice(i, 1);
          this.transit.push({ enemy: e, tunnel: tn, timer: entry.delay });
          break;
        }
      }
    }

    for (let k = this.transit.length - 1; k >= 0; k--) {
      const t = this.transit[k];
      t.timer -= dt;
      if (t.timer > 0) continue;
      const entry = t.tunnel.inTile;
      const e = t.enemy;
      e.assignRoute(entry.exitRoute.map(p => ({ ...p })));
      e.attackPauseTimer = 0;
      enemies.push(e);
      this.transit.splice(k, 1);
    }
  }

  // ───────────── Drawing ─────────────

  // Under operators / enemies (called by StageEngine.draw right after the tile grid)
  drawBase(ctx, ts) {
    ctx.save();

    // Faint link between each tunnel's entrance and exit
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    for (const tn of this.tunnels.values()) {
      if (!tn.inTile || !tn.outTile) continue;
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = tn.color;
      ctx.beginPath();
      ctx.moveTo((tn.inTile.x + 0.5) * ts, (tn.inTile.y + 0.5) * ts);
      ctx.lineTo((tn.outTile.x + 0.5) * ts, (tn.outTile.y + 0.5) * ts);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    for (const t of this.stage.terrain) {
      const px = t.x * ts;
      const py = t.y * ts;
      if (t.type === TERRAIN.FENCE) this.drawFence(ctx, px, py, ts);
      else if (t.type === TERRAIN.HOLE) this.drawHole(ctx, px, py, ts);
      else if (t.type === TERRAIN.HEAT_PUMP) this.drawPump(ctx, px, py, ts, this.pumps.get(t.group));
      else this.drawTunnelTile(ctx, px, py, ts, t, this.tunnels.get(t.id));
    }
    ctx.restore();
  }

  // Over units: eruption flash and the countdown above each tunnel exit
  drawOverlay(ctx, ts) {
    ctx.save();
    for (const g of this.pumps.values()) {
      if (g.flash <= 0) continue;
      ctx.fillStyle = `rgba(254, 215, 170, ${0.85 * (g.flash / ERUPT_FLASH)})`;
      for (const t of g.tiles) ctx.fillRect(t.x * ts + 2, t.y * ts + 2, ts - 4, ts - 4);
    }

    const perExit = new Map();
    for (const tr of this.transit) {
      const out = tr.tunnel.outTile;
      const slot = perExit.get(tr.tunnel.id) || 0;
      perExit.set(tr.tunnel.id, slot + 1);
      ctx.fillStyle = tr.tunnel.color;
      ctx.font = `bold ${Math.floor(ts * 0.16)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${tr.timer.toFixed(1)}s`, (out.x + 0.5) * ts, out.y * ts - 4 - slot * ts * 0.18);
    }
    ctx.restore();
  }

  drawFence(ctx, px, py, ts) {
    ctx.strokeStyle = '#d6d3d1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const x = px + ts * (0.2 + 0.2 * k);
      ctx.moveTo(x, py + ts * 0.2);
      ctx.lineTo(x, py + ts * 0.8);
    }
    for (const f of [0.35, 0.65]) {
      ctx.moveTo(px + ts * 0.15, py + ts * f);
      ctx.lineTo(px + ts * 0.85, py + ts * f);
    }
    ctx.stroke();
  }

  drawHole(ctx, px, py, ts) {
    ctx.fillStyle = '#020617';
    ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
    const cx = px + ts / 2;
    const cy = py + ts / 2;
    const grad = ctx.createRadialGradient(cx, cy, ts * 0.05, cx, cy, ts * 0.4);
    grad.addColorStop(0, '#000000');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, ts * 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  drawPump(ctx, px, py, ts, group) {
    ctx.fillStyle = 'rgba(234, 88, 12, 0.30)';
    ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const y = py + ts * (0.3 + 0.2 * k);
      ctx.moveTo(px + ts * 0.25, y);
      ctx.lineTo(px + ts * 0.5, y - ts * 0.08);
      ctx.lineTo(px + ts * 0.75, y);
    }
    ctx.stroke();
    // Warning pulse shortly before the next eruption
    if (group && group.timer < ERUPT_WARNING) {
      const pulse = 0.2 + 0.3 * (0.5 + 0.5 * Math.sin(this.time * 18));
      ctx.fillStyle = `rgba(239, 68, 68, ${pulse})`;
      ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
    }
  }

  drawTunnelTile(ctx, px, py, ts, t, tunnel) {
    const color = tunnel?.color || '#e2e8f0';
    const cx = px + ts / 2;
    const cy = py + ts / 2;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
    ctx.strokeStyle = color;
    ctx.fillStyle = color + '44';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, ts * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = `bold ${Math.floor(ts * 0.2)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t.type === TERRAIN.TUNNEL_IN ? 'IN' : 'OUT', cx, cy);
  }
}
