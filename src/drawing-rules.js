// What a submitted drawing must satisfy. Shared by the local party server and the online relay.
import { deserialize, serialize } from './scene-model.js';

export const MAX_BODY = 20_000, MAX_WAITING = 200, MIN_GAP = 3000;

/** A problem to report to the sender, with an HTTP status. */
export class Refused extends Error { constructor(status, text) { super(text); this.status = status; } }

/** Checks untrusted JSON text and returns a clean drawing, ready to store. */
export function readDrawing(text) {
  let data, scene;
  try { data = JSON.parse(text); } catch { throw new Refused(400, 'That is not a drawing.'); }
  try { scene = deserialize(data); } catch (e) { throw new Refused(400, `That drawing has a problem (${e.message}).`); }
  if (scene.id !== data.id) throw new Refused(400, 'That drawing has no valid id.');
  if (!scene.by) throw new Refused(400, 'Enter your name first.');
  if (!scene.cells.some(v => v)) throw new Refused(400, 'The board is empty.');
  return serialize({ ...scene, name: `Drawing by ${scene.by}` });
}
export const tooSoon = () => new Refused(429, 'Wait a few seconds, then send again.');
export const tooMany = () => new Refused(503, 'The big screen is not keeping up. Try again later.');
