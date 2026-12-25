// Turns a scene into per-peg light: out = [r, g, b, presence] per cell, linear RGB.
import { Color } from 'three';
import { cellToPos, boardSize } from './scene-model.js';

const TAU = Math.PI * 2;
const tmp = new Color();
const hash = i => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

// Highest rate is twinkle at 3x speed: 1.35 Hz, safely under 3 flashes a second.
export function lightFrame(scene, t, out) {
  const { cells, palette, glow } = scene;
  const { mode, speed } = scene.effect;
  const time = t * speed;
  // Even out the energy so white pegs do not drown the saturated ones.
  const even = c => c.multiplyScalar(1 / (0.6 + 0.4 * Math.max(1, c.r + c.g + c.b)));
  const base = [null, ...palette.map(h => even(new Color(h)))];
  const size = mode === 'rainbow' || mode === 'chase' ? boardSize(scene) : null;

  if (mode === 'rotate') {
    const used = [...new Set(cells)].filter(Boolean).sort((a, b) => a - b);
    const step = Math.floor(time * 0.6), f = time * 0.6 - step;
    const mix = Math.max(0, (f - 0.5) * 2);
    const source = base.slice();
    used.forEach((idx, k) => {
      base[idx] = source[used[(k + step) % used.length]].clone()
        .lerp(source[used[(k + step + 1) % used.length]], mix * mix * (3 - 2 * mix));
    });
  }

  for (let i = 0, o = 0; i < cells.length; i++, o += 4) {
    const v = cells[i];
    if (!v) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; continue; }
    let c = base[v], k = glow ? glow[i] : 1;
    if (mode === 'rainbow') {
      const [x, y] = cellToPos(scene, i);
      const hue = x / size.w + y / size.h * 0.5 - time * 0.12;
      c = even(tmp.setHSL(hue - Math.floor(hue), 1, 0.5));
    } else if (mode === 'chase') {
      const [x, y] = cellToPos(scene, i);
      k *= 0.18 + 1.05 * Math.pow(0.5 + 0.5 * Math.cos(TAU * ((x + y) / size.w * 2.5 - time * 0.4)), 2);
    } else if (mode === 'twinkle') {
      const h = hash(i);
      k *= 0.25 + 0.95 * Math.pow(0.5 + 0.5 * Math.sin(TAU * (time * (0.2 + 0.25 * hash(i + 999)) + h)), 1.5);
    } else if (mode === 'breathe') {
      k *= 0.3 + 0.8 * (0.5 - 0.5 * Math.cos(TAU * time * 0.18));
    }
    out[o] = c.r * k; out[o + 1] = c.g * k; out[o + 2] = c.b * k; out[o + 3] = 1;
  }
}
