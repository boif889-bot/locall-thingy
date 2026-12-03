/**
 * drawNameLabel
 * Draws a unit's name centered on its shape. Shrinks the font to fit
 * `maxWidth`, falls back to two lines for multi-word names, and finally
 * truncates with an ellipsis. Call it with an UNROTATED context so the
 * text always stays upright.
 */
export function drawNameLabel(ctx, text, cx, cy, maxWidth, maxSize = 12) {
  if (!text) return;
  const MIN_SIZE = 7;

  const words = String(text).split(' ');
  const options = [[text]];
  if (words.length > 1) {
    const mid = Math.ceil(words.length / 2);
    options.push([words.slice(0, mid).join(' '), words.slice(mid).join(' ')]);
  }

  const render = (lines, size) => {
    ctx.font = `bold ${size}px sans-serif`;
    const lineH = size * 1.05;
    const top = cy - ((lines.length - 1) * lineH) / 2;
    lines.forEach((line, i) => {
      const y = top + i * lineH;
      ctx.strokeText(line, cx, y);
      ctx.fillText(line, cx, y);
    });
  };

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.95)';
  ctx.fillStyle = '#f8fafc';

  for (const lines of options) {
    for (let size = Math.floor(maxSize); size >= MIN_SIZE; size--) {
      ctx.font = `bold ${size}px sans-serif`;
      if (lines.every(l => ctx.measureText(l).width <= maxWidth)) {
        render(lines, size);
        ctx.restore();
        return;
      }
    }
  }

  // Last resort: truncate on a single line at the minimum size
  ctx.font = `bold ${MIN_SIZE}px sans-serif`;
  let clipped = String(text);
  while (clipped.length > 1 && ctx.measureText(clipped + '…').width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  render([clipped + '…'], MIN_SIZE);
  ctx.restore();
}
