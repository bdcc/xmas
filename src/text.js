// Script lettering: draws the embedded Pacifico font, then samples it at each peg.
import fontUrl from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff2';
import { boardSize, cellToPos } from './scene-model.js';

const PX = 8;          // canvas pixels per peg spacing
const LINE = 1.02;     // line height in ems
export const MIN_READABLE = 9;

const font = new FontFace('Pacifico', `url(${fontUrl})`);
export const fontReady = font.load().then(f => { document.fonts.add(f); });

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

/**
 * opts: { size (em, in pegs), x, y (centre, board units), color, stitch }
 * Returns { pegs: [[cell, colour]], size } where size is what actually fitted.
 */
export function textPegs(grid, text, { size, x = 0, y = 0, color, stitch }) {
  const lines = text.split('\n').map(l => l.trim());
  while (lines.length && !lines.at(-1)) lines.pop();
  if (!lines.length) return { pegs: [], size };
  const board = boardSize(grid);

  ctx.font = '100px Pacifico';
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  lines.forEach((line, n) => {
    const m = ctx.measureText(line);
    left = Math.min(left, -m.actualBoundingBoxLeft - m.width / 2);
    right = Math.max(right, m.actualBoundingBoxRight - m.width / 2);
    top = Math.min(top, n * LINE * 100 - m.actualBoundingBoxAscent);
    bottom = Math.max(bottom, n * LINE * 100 + m.actualBoundingBoxDescent);
  });
  const w = (right - left) / 100, h = (bottom - top) / 100; // in ems
  size = Math.min(size, (board.w - 2) / w, (board.h - 2) / h);

  const em = size * PX;
  canvas.width = Math.ceil(w * em) + 2 * PX;
  canvas.height = Math.ceil(h * em) + 2 * PX;
  ctx.font = `${em}px Pacifico`;
  ctx.fillStyle = '#fff';
  lines.forEach((line, n) => {
    const lw = ctx.measureText(line).width;
    ctx.fillText(line, PX - (left / 100) * em - lw / 2, PX + (n * LINE - top / 100) * em);
  });
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const pegs = [];
  for (let i = 0; i < grid.cols * grid.rows; i++) {
    const [px, py] = cellToPos(grid, i);
    const cx = Math.round((px - x) * PX + width / 2), cy = Math.round((y - py) * PX + height / 2);
    if (cx < -PX || cy < -PX || cx > width + PX || cy > height + PX) continue;
    let sum = 0;
    for (let sy = cy - PX / 2; sy < cy + PX / 2; sy++) for (let sx = cx - PX / 2; sx < cx + PX / 2; sx++)
      if (sx >= 0 && sy >= 0 && sx < width && sy < height) sum += data[(sy * width + sx) * 4 + 3];
    if (sum / (255 * PX * PX) < 0.42) continue;
    // Slanted satin stitch: every third diagonal takes the second thread colour.
    const c = i % grid.cols, r = (i / grid.cols) | 0;
    pegs.push([i, (c + r) % 3 === 0 ? stitch : color]);
  }
  return { pegs, size };
}
