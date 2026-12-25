// Big-screen side of a party: receives drawings and shows how to join.
// Local: party.mjs serves the page on this computer. Online: the published site uses
// the relay. A double-clicked index.html has neither and never makes a network request.
import qrcode from 'qrcode-generator';
import { deserialize } from './scene-model.js';

export const isOnline = RELAY !== '';
export const isLocal = SITE === '' && location.protocol === 'http:' && location.hostname === 'localhost';

/* Both kinds call onJoin({ url, name, detail, note }) when the way to join changes, and
   onDrawing(scene) for each new scene. onDrawing returns whether the scene was saved;
   unsaved drawings are offered again. */

export function connectLocal({ onJoin, onDrawing }) {
  const saved = new Set();
  let lastJoin = '';
  new EventSource('/events').onmessage = e => {
    const { join, drawings } = JSON.parse(e.data);
    if (JSON.stringify(join) !== lastJoin) {
      lastJoin = JSON.stringify(join);
      onJoin({ url: `http://${join.address ?? join.name}`, name: join.name, detail: join.address ? `or ${join.address}` : 'No Wi-Fi address found', note: 'Use the same Wi-Fi' });
    }
    for (const d of drawings) {
      if (!saved.has(d.id)) {
        if (!onDrawing(deserialize(d))) return;
        saved.add(d.id);
      }
      fetch('/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: d.id })
        .catch(() => { /* sent again with the next message */ });
    }
  };
}

const ROOM_KEY = 'lightpegs.room';
function savedRoom() {
  try { const r = JSON.parse(localStorage.getItem(ROOM_KEY)); return r && r.code && r.key ? r : null; } catch { return null; }
}
function saveRoom(room) {
  try { if (room) localStorage.setItem(ROOM_KEY, JSON.stringify(room)); else localStorage.removeItem(ROOM_KEY); } catch { /* a reload gets a new code */ }
}
export const hasRoom = () => !!savedRoom();

/** Joins this device's party, or starts one. Reconnects by itself until end() is called.
 *  onTrouble(message) reports a lost connection, and null once it is back. */
export function connectOnline({ onJoin, onDrawing, onTrouble }) {
  let room = savedRoom(), socket = null, ended = false, wait = 2000, timer = 0, heard = 0;
  const saved = new Set(), unsaved = new Map();

  function take(d) {
    if (!saved.has(d.id)) {
      if (!onDrawing(deserialize(d))) { unsaved.set(d.id, d); return; }
      saved.add(d.id);
      unsaved.delete(d.id);
    }
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ action: 'saved', id: d.id }));
  }
  function again() {
    if (ended) return;
    clearTimeout(timer);
    timer = setTimeout(start, wait);
    wait = Math.min(wait * 2, 60000); // backs off, so an outage does not burn the daily limit
  }
  async function start() {
    if (ended) return;
    if (!room) {
      try {
        const res = await fetch(`${RELAY}/rooms`, { method: 'POST' });
        if (!res.ok) throw new Error(await res.text());
        room = await res.json();
      } catch {
        if (!ended) onTrouble('Phones cannot join right now. Trying again…');
        again();
        return;
      }
      if (ended) return;
      saveRoom(room);
    }
    const ws = socket = new WebSocket(`${RELAY.replace(/^http/, 'ws')}/rooms/${room.code}/screen`, ['lightpegs', room.key]);
    ws.onmessage = e => {
      heard = Date.now();
      if (e.data === 'pong') return;
      wait = 2000;
      onTrouble(null);
      onJoin({ url: `${SITE}draw/#${room.code}`, name: `${SITE.replace(/^https?:\/\//, '')}draw`, detail: `Code ${room.code}`, note: 'Works on any network' });
      JSON.parse(e.data).drawings.forEach(take);
    };
    ws.onclose = e => {
      if (socket !== ws) return;
      socket = null;
      if (ended) return;
      if (e.code === 4404) { room = null; saveRoom(null); } // expired: get a new code
      onTrouble('Lost the connection for phones. Reconnecting…');
      again();
    };
    heard = Date.now();
  }
  const pulse = setInterval(() => {
    [...unsaved.values()].forEach(take);
    if (!socket) return;
    // A dead connection can look open for a long time, so replace it when pings go unanswered.
    if (Date.now() - heard > 70000) { const dead = socket; dead.onclose({ code: 1006 }); dead.close(); } else if (socket.readyState === 1) socket.send('ping');
  }, 30000);
  start();

  return {
    /** Ends the party for good. Its code stops working. */
    end() {
      ended = true;
      clearInterval(pulse); clearTimeout(timer);
      saveRoom(null);
      if (socket && socket.readyState === 1) socket.send(JSON.stringify({ action: 'end' }));
      else if (socket) socket.close();
    },
  };
}

export function drawQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), quiet = 4, px = 8;
  canvas.width = canvas.height = (n + quiet * 2) * px;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + quiet) * px, (r + quiet) * px, px, px);
}
