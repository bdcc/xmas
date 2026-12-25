// Browser storage and file export/import. The library is re-read before every
// change, so two open tabs cannot erase each other's scenes.
import { deserialize, newId, serialize } from './scene-model.js';

const KEY = { library: 'lightpegs.library', settings: 'lightpegs.settings', draft: 'lightpegs.draft' };
const FORMAT = 'light-pegs';

function readJson(key) {
  let raw = null;
  try { raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch {
    // Keep unreadable data aside instead of overwriting it.
    try { if (raw) localStorage.setItem(`${key}.damaged`, raw); } catch { /* storage unavailable */ }
    return null;
  }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {
    throw new Error('Browser storage is full or turned off. Export your scenes to a file to keep them.');
  }
}

export function readLibrary() {
  const raw = readJson(KEY.library);
  const scenes = []; // no flatMap: 2020 TV browsers lack it
  for (const d of Array.isArray(raw) ? raw : []) try { scenes.push(deserialize(d)); } catch { /* skip a damaged scene */ }
  return scenes;
}
/** fn receives the current list and returns the new one. */
export function changeLibrary(fn) {
  const next = fn(readLibrary());
  writeJson(KEY.library, next.map(serialize));
  return next;
}

export const readSettings = () => readJson(KEY.settings) ?? {};
export const writeSettings = s => writeJson(KEY.settings, s);
export function readDraft() { try { return deserialize(readJson(KEY.draft)); } catch { return null; } }
export const writeDraft = s => writeJson(KEY.draft, serialize(s));
export const onExternalChange = fn => addEventListener('storage', e => { if (e.key === KEY.library) fn(); });

export function exportScenes(scenes, filename) {
  const blob = new Blob([JSON.stringify({ format: FORMAT, version: 1, scenes: scenes.map(serialize) })], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Adds every scene in the file, or none. Existing scenes are never replaced. */
export async function importScenes(file) {
  if (file.size > 20e6) throw new Error('That file is too large to be a scene file.');
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('That file is not a scene file.'); }
  if (data?.format !== FORMAT || !Array.isArray(data.scenes) || !data.scenes.length) throw new Error('That file is not a scene file.');
  const incoming = data.scenes.map((d, i) => {
    try { return deserialize(d); } catch (e) { throw new Error(`Nothing imported: scene ${i + 1} has a problem (${e.message}).`); }
  });
  changeLibrary(lib => {
    const taken = new Set(lib.map(s => s.id));
    for (const s of incoming) { if (taken.has(s.id)) s.id = newId(); taken.add(s.id); }
    return [...lib, ...incoming];
  });
  return incoming;
}
