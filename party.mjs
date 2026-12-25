// Party server: shows the app on this computer and the drawing page to phones on
// the same Wi-Fi, and passes submitted drawings to the big screen.
import { execFile, execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { MAX_BODY, MAX_WAITING, MIN_GAP, readDrawing, Refused, tooMany, tooSoon } from './src/drawing-rules.js';

const PORT = Number(process.env.PORT) || 9876;
const HOST = `localhost:${PORT}`;
const HEARTBEAT = 15_000;

const page = name => readFile(new URL(name, import.meta.url));
const [app, draw] = await Promise.all([page('index.html'), page('draw.html')]);

// ---------------------------------------------------------------- addresses
function localName() {
  try {
    if (process.platform === 'darwin') return `${execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim()}.local`;
  } catch { /* fall back to the host name */ }
  return `${hostname().replace(/\.local$/, '')}.local`;
}
const name = localName();
const isPrivate = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

/** Read each time, because the address changes with the Wi-Fi network. */
function joinInfo() {
  const found = Object.entries(networkInterfaces())
    .flatMap(([dev, list]) => list.filter(a => a.family === 'IPv4' && !a.internal && isPrivate(a.address)).map(a => ({ dev, ip: a.address })))
    // Real network cards first; VPN and virtual machine interfaces have other names.
    .sort((a, b) => /^(en|eth|wl)/.test(b.dev) - /^(en|eth|wl)/.test(a.dev));
  return { name: `${name}:${PORT}`, address: found[0] ? `${found[0].ip}:${PORT}` : null };
}

// ---------------------------------------------------------------- drawings
const waiting = new Map();  // id -> drawing the big screen has not saved yet
const accepted = new Set(); // every id taken, so a phone can safely retry
const lastFrom = new Map(); // phone address -> time of its last drawing
const screens = new Set();  // open event streams

// Always the whole state, so a missed message repairs itself on the next one.
const message = () => `data: ${JSON.stringify({ join: joinInfo(), drawings: [...waiting.values()] })}\n\n`;
function broadcast() { const m = message(); for (const s of screens) s.write(m); }
setInterval(() => {
  broadcast();
  for (const [ip, t] of lastFrom) if (Date.now() - t > MIN_GAP) lastFrom.delete(ip);
}, HEARTBEAT);

async function readBody(req) {
  // Asking for JSON makes browsers block other websites from posting here.
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Refused(415, 'Send JSON.');
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BODY) throw new Refused(413, 'That drawing is too large.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

function submit(text, ip) {
  const drawing = readDrawing(text);
  if (accepted.has(drawing.id)) return;
  if (Date.now() - (lastFrom.get(ip) ?? 0) < MIN_GAP) throw tooSoon();
  if (waiting.size >= MAX_WAITING) throw tooMany();
  lastFrom.set(ip, Date.now());
  accepted.add(drawing.id);
  waiting.set(drawing.id, drawing);
  console.log(`Drawing from ${drawing.by}${screens.size ? '' : ' (waiting for the big screen to open)'}`);
  broadcast();
}

// ---------------------------------------------------------------- requests
/** Only a page opened on this computer, from this server, may act as the big screen.
 *  The Host check stops other websites from reaching it through a renamed address. */
const isBigScreen = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  && req.headers.host === HOST && [undefined, `http://${HOST}`].includes(req.headers.origin);

async function handle(req, res) {
  const route = `${req.method} ${req.url.split('?')[0]}`;
  if (route === 'GET /') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(isBigScreen(req) ? app : draw);
  } else if (route === 'POST /submit') {
    submit(await readBody(req), req.socket.remoteAddress);
    res.writeHead(204).end();
  } else if (route === 'GET /events' || route === 'POST /ack') {
    if (!isBigScreen(req)) throw new Refused(403, 'Only the big screen can do that.');
    if (route === 'POST /ack') {
      waiting.delete(await readBody(req));
      res.writeHead(204).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`retry: 2000\n${message()}`);
    screens.add(res);
    res.on('close', () => screens.delete(res));
  } else throw new Refused(404, 'Not found.');
}

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  handle(req, res).catch(e => {
    if (!(e instanceof Refused)) console.error(e);
    if (res.headersSent) { res.destroy(); return; }
    // Close after an oversized body instead of reading the rest of it.
    res.writeHead(e.status ?? 500, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' })
      .end(e instanceof Refused ? e.message : 'Something went wrong on the big screen computer.');
  });
});
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. The party may already be running. To use another port: PORT=${PORT + 1} npm run party`
    : e.message);
  process.exit(1);
});
server.listen(PORT, () => {
  const { address } = joinInfo();
  console.log(`\nBig screen:  http://${HOST}\nPhones:      http://${name}:${PORT}${address ? `\n        or   http://${address}` : '\nNo Wi-Fi address found. Connect this computer to the same Wi-Fi as the phones.'}\n\nPress Ctrl+C to stop.\n`);
  if (process.platform === 'darwin' && !process.env.NO_OPEN) execFile('open', [`http://${HOST}`], () => {});
});
