// Share links: a whole scene packed into the part of the address after "#", which
// browsers never send to the server. Nothing is stored anywhere.
import { deflateSync, inflateSync } from 'fflate';
import { PEG_STYLES } from './peg-styles.js';
import { cleanName, DEFAULT_PALETTE, deserialize, EFFECTS, LAYOUTS, SIZES } from './scene-model.js';

export const canLink = SITE !== '';
export const LONG_LINK = 2000; // some apps cut longer addresses
const PREFIX = '#d=', VERSION = 1, MAX_LINK = 20_000;
const STYLES = Object.keys(PEG_STYLES);

/* Bytes before compression:
   version, size, layout, peg style, effect, speed in quarters, name length, name (UTF-8),
   colour mask (2), changed colours (3 each), then one byte per hole.
   Lists are read by position, so only ever append to SIZES, LAYOUTS, EFFECTS and PEG_STYLES. */

export function makeLink(scene, by, pegStyle) {
  const name = new TextEncoder().encode(cleanName(by));
  const changed = scene.palette.map((c, i) => (c.toLowerCase() !== DEFAULT_PALETTE[i] ? i : -1)).filter(i => i >= 0);
  const mask = changed.reduce((m, i) => m | (1 << i), 0);
  const bytes = Uint8Array.from([
    VERSION, SIZES.findIndex(([c]) => c === scene.cols), LAYOUTS.indexOf(scene.layout), STYLES.indexOf(pegStyle),
    EFFECTS.indexOf(scene.effect.mode), Math.round(scene.effect.speed * 4), name.length, ...name, mask & 255, mask >> 8,
    ...changed.flatMap(i => [1, 3, 5].map(k => parseInt(scene.palette[i].slice(k, k + 2), 16))),
    ...scene.cells,
  ]);
  const packed = String.fromCharCode(...deflateSync(bytes, { level: 9 }));
  return SITE + PREFIX + btoa(packed).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Reads an address's "#" part. Null if it is not a share link; throws if it is damaged. */
export function readLink(hash) {
  if (!hash.startsWith(PREFIX)) return null;
  try {
    if (hash.length > MAX_LINK) throw new Error('too long');
    const text = atob(hash.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = inflateSync(Uint8Array.from(text, c => c.charCodeAt(0)));
    let at = 0;
    const next = () => { if (at >= bytes.length) throw new Error('too short'); return bytes[at++]; };
    if (next() !== VERSION) throw new Error('unknown version');
    const [cols, rows] = SIZES[next()], layout = LAYOUTS[next()], style = STYLES[next()], mode = EFFECTS[next()], speed = next() / 4;
    const by = new TextDecoder().decode(Uint8Array.from({ length: next() }, next)), mask = next() | (next() << 8);
    const palette = DEFAULT_PALETTE.map((c, i) => (mask & (1 << i)
      ? `#${[next(), next(), next()].map(v => v.toString(16).padStart(2, '0')).join('')}` : c));
    const cells = Array.from(bytes.subarray(at), v => v.toString(36)).join('');
    const scene = deserialize({ name: 'Shared drawing', layout, cols, rows, cells, palette, effect: { mode, speed }, by });
    return { scene, pegStyle: style ?? 'glow' };
  } catch {
    throw new Error('This link is damaged or was cut short. Ask for it to be sent again.');
  }
}
