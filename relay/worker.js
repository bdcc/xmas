// Online relay: passes drawings from phones to the big screen, one Durable Object per room.
import { DurableObject } from 'cloudflare:workers';
import { MAX_BODY, MAX_WAITING, MIN_GAP, readDrawing, Refused, tooMany, tooSoon } from '../src/drawing-rules.js';
import { CODE_LETTERS, CODE_LENGTH, isCode } from '../src/room-code.js';

const DAY = 24 * 60 * 60 * 1000;
const NO_ROOM = 'No party has that code. Check the letters on the big screen.';

const randomCode = () => {
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < 256 - 256 % CODE_LETTERS.length) code += CODE_LETTERS[n % CODE_LETTERS.length];
  }
  return code;
};
const randomKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Stops reading as soon as the limit is passed. */
async function readBody(request) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') ?? '')) throw new Refused(415, 'Send JSON.');
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > MAX_BODY) throw new Refused(413, 'That drawing is too large.');
    text += decoder.decode(part, { stream: true });
  }
  return text;
}

async function route(request, env) {
  const { pathname } = new URL(request.url), ip = request.headers.get('CF-Connecting-IP') ?? 'local';

  if (request.method === 'POST' && pathname === '/rooms') {
    if (!(await env.NEW_ROOMS.limit({ key: ip })).success) throw new Refused(429, 'Too many new parties. Wait a minute, then try again.');
    for (let tries = 0; tries < 5; tries++) {
      const code = randomCode(), key = randomKey();
      if (await env.ROOMS.getByName(code).open(key)) return Response.json({ code, key });
    }
    throw new Refused(503, 'Could not start a party. Try again.');
  }

  const [, code, end] = pathname.match(/^\/rooms\/([^/]+)\/(drawings|screen)$/) ?? [];
  if (!end) throw new Refused(404, 'Not found.');
  if (!isCode(code)) throw new Refused(404, NO_ROOM);
  const room = env.ROOMS.getByName(code);

  if (end === 'screen' && request.headers.get('Upgrade') === 'websocket') return room.fetch(request);
  if (end === 'drawings' && request.method === 'POST') {
    // Checked before the room is reached, so guessing codes is slow.
    if (!(await env.SENDS.limit({ key: ip })).success) throw tooSoon();
    const drawing = readDrawing(await readBody(request));
    const problem = await room.submit(drawing, String(request.headers.get('X-Phone') ?? ip).slice(0, 60));
    if (problem === 'none') throw new Refused(404, NO_ROOM);
    if (problem === 'soon') throw tooSoon();
    if (problem === 'full') throw tooMany();
    return new Response(null, { status: 204 });
  }
  throw new Refused(405, 'Not allowed.');
}

export default {
  async fetch(request, env) {
    // Only the published site may use the relay from a browser.
    const origin = request.headers.get('Origin');
    if (origin !== env.ALLOWED_ORIGIN) return new Response('Not allowed.', { status: 403 });
    const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type, X-Phone', 'Access-Control-Max-Age': '86400',
      } });
    }
    let res;
    try { res = await route(request, env); } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      res = new Response(e instanceof Refused ? e.message : 'Something went wrong. Try again.', { status: e instanceof Refused ? e.status : 500 });
    }
    if (res.status === 101) return res;
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

/** Storage: key = the screen's secret, w:ID = a drawing not saved by the screen yet,
 *  a:ID = every drawing taken, so a phone can safely retry. */
export class Room extends DurableObject {
  lastFrom = new Map();

  constructor(ctx, env) {
    super(ctx, env);
    // Answers keep-alive pings without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** Claims this code. False if another party has it. */
  open(key) {
    if (this.ctx.storage.kv.get('key')) return false;
    this.ctx.storage.kv.put('key', key);
    this.#touch();
    return true;
  }
  #touch() { this.ctx.storage.setAlarm(Date.now() + DAY); }

  submit(drawing, phone) {
    const { kv } = this.ctx.storage, now = Date.now();
    if (!kv.get('key')) return 'none';
    if (kv.get(`a:${drawing.id}`)) return null;
    if (now - (this.lastFrom.get(phone) ?? 0) < MIN_GAP) return 'soon';
    if ([...kv.list({ prefix: 'w:', limit: MAX_WAITING })].length >= MAX_WAITING) return 'full';
    if (this.lastFrom.size > 1000) this.lastFrom.clear();
    this.lastFrom.set(phone, now);
    kv.put(`a:${drawing.id}`, 1);
    kv.put(`w:${drawing.id}`, drawing);
    this.#touch();
    for (const ws of this.ctx.getWebSockets()) ws.send(JSON.stringify({ drawings: [drawing] }));
    return null;
  }

  /** The big screen connects. Its secret comes as a WebSocket protocol name, which keeps it out of addresses and logs. */
  fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    const { kv } = this.ctx.storage, key = kv.get('key');
    const offered = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map(s => s.trim());
    const reply = new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'lightpegs' } });
    if (!key || !offered.includes(key)) {
      server.accept();
      server.close(4404, 'No such party');
      return reply;
    }
    this.ctx.acceptWebSocket(server);
    this.#touch();
    server.send(JSON.stringify({ drawings: [...kv.list({ prefix: 'w:' })].map(([, d]) => d) }));
    return reply;
  }
  async webSocketMessage(ws, message) {
    if (typeof message !== 'string') return;
    const { action, id } = (() => { try { return JSON.parse(message) ?? {}; } catch { return {}; } })();
    if (action === 'saved' && typeof id === 'string' && id.length <= 40) this.ctx.storage.kv.delete(`w:${id}`);
    if (action === 'end') await this.#remove();
  }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ } }

  async #remove() {
    for (const ws of this.ctx.getWebSockets()) ws.close(4404, 'Party ended');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  /** A day after the last use. A party with its screen still on stays open. */
  async alarm() {
    if (this.ctx.getWebSockets().length) this.#touch();
    else await this.#remove();
  }
}
