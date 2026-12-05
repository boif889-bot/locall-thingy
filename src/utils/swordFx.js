import { SkillEffectEngine } from '../engines/SkillEffectEngine.js';

/**
 * swordFx — minimalist vector slash effects drawn through SkillEffectEngine map
 * objects. Shared by the Swordmasters (Ch'en, Irene). Positions are tile coordinates.
 */
export const FX = {
  red: '#f87171',
  gold: '#fbbf24',
  cyan: '#67e8f9',
  white: '#f8fafc',
  wind: '#a5f3fc'
};

export const tilePx = (v, ts) => (v + 0.5) * ts;

export function strokeGlow(ctx, color, width, alpha) {
  ctx.lineCap = 'round';
  ctx.globalAlpha = alpha * 0.35;
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 2.4;
  ctx.stroke();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, width * 0.6);
  ctx.stroke();
}

// Straight swipe: the head shoots out, then the tail catches up and it fades.
export function slashFx(x, y, angle, { len = 0.9, width = 3, color = FX.red, duration = 0.22, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2.2);
      const tail = Math.max(0, (t - 0.25) / 0.75);
      const cx = tilePx(x, ts);
      const cy = tilePx(y, ts);
      const dx = Math.cos(angle) * len * ts * 0.5;
      const dy = Math.sin(angle) * len * ts * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - dx + 2 * dx * tail, cy - dy + 2 * dy * tail);
      ctx.lineTo(cx - dx + 2 * dx * head, cy - dy + 2 * dy * head);
      strokeGlow(ctx, color, width, 1 - t * t);
    }
  });
}

// Two crossing swipes.
export function crossFx(x, y, angle, opts = {}) {
  slashFx(x, y, angle + 0.7, opts);
  slashFx(x, y, angle - 0.7, { ...opts, delay: (opts.delay || 0) + 0.04 });
}

// Crescent sweep around (x, y).
export function arcFx(x, y, radius, a0, sweep, { color = FX.red, width = 3, duration = 0.3, delay = 0 } = {}) {
  SkillEffectEngine.spawnMapObject({
    duration: delay + duration,
    onDraw: (ctx, ts, obj) => {
      const t = (obj.elapsed - delay) / duration;
      if (t < 0 || t > 1) return;
      const head = Math.min(1, t * 2);
      const tail = Math.max(0, (t - 0.2) / 0.8);
      const s = a0 + sweep * tail;
      const e = a0 + sweep * head;
      ctx.beginPath();
      ctx.arc(tilePx(x, ts), tilePx(y, ts), radius * ts, Math.min(s, e), Math.max(s, e));
      strokeGlow(ctx, color, width, 1 - t * t);
    }
  });
}

// A blade falling from above onto (x, y), then a ring pulse (Irene's bombardment).
export function strikeDownFx(x, y, { color = FX.wind, radius = 1.1, duration = 0.28 } = {}) {
  const sx = x + (Math.random() - 0.5) * 0.8;
  SkillEffectEngine.spawnMapObject({
    duration,
    onDraw: (ctx, ts, obj) => {
      const t = obj.elapsed / duration;
      const fall = Math.min(1, t * 3);
      const x1 = tilePx(sx + (x - sx) * Math.max(0, fall - 0.35), ts);
      const y1 = tilePx(y - 1.6 * (1 - Math.max(0, fall - 0.35)), ts);
      const x2 = tilePx(sx + (x - sx) * fall, ts);
      const y2 = tilePx(y - 1.6 * (1 - fall), ts);
      if (t < 0.5) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        strokeGlow(ctx, color, 3, 1 - t);
      }
      if (fall >= 1) {
        const r = radius * ts * (0.3 + 0.7 * ((t - 0.33) / 0.67));
        ctx.beginPath();
        ctx.arc(tilePx(x, ts), tilePx(y, ts), Math.max(1, r), 0, Math.PI * 2);
        strokeGlow(ctx, color, 2, 1 - t);
      }
    }
  });
}

// Every tile of a diamond |x|+|y| <= r, in the operator's local (facing-right) frame.
export function diamondRange(r) {
  const tiles = [];
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (Math.abs(x) + Math.abs(y) <= r) tiles.push({ x, y });
    }
  }
  return tiles;
}
