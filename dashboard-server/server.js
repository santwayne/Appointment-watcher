// Operator dashboard for Visa Slot Watcher. No dependencies. Node 18+.
//   DASH_TOKEN=<long random string> PORT=8787 node server.js
// Run it behind HTTPS (reverse proxy) when exposed to the internet.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TOKEN = process.env.DASH_TOKEN || '';
if (TOKEN.length < 16) { console.error('Set DASH_TOKEN to a random string of at least 16 characters.'); process.exit(1); }
const PORT = Number(process.env.PORT || 8787);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const STATUSES = new Set(['watching', 'slot_found', 'booking', 'booked', 'error', 'paused']);

let clients = {};
try { clients = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { clients = {}; }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(clients));
    fs.renameSync(tmp, DATA_FILE);
  }, 300);
}

const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const authed = (req) => { const h = req.headers.authorization || ''; return h.startsWith('Bearer ') && safeEq(h.slice(7), TOKEN); };
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
}
function send(res, code, body, type = 'application/json') {
  cors(res);
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 10000) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function applyReport(b) {
  const id = str(b.clientId, 64);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id) || !STATUSES.has(b.status)) return false;
  const now = Date.now();
  const c = clients[id] || { clientId: id, addedAt: now, events: [] };
  c.label = str(b.label, 80) || 'Unnamed';
  c.status = b.status;
  c.message = str(b.message, 300);
  c.mode = ['alert', 'confirm', 'book'].includes(b.mode) ? b.mode : '';
  c.country = str(b.country, 2).toLowerCase();
  c.ranges = (Array.isArray(b.ranges) ? b.ranges : []).slice(0, 10)
    .filter((r) => isDate(r.from) && isDate(r.to)).map((r) => ({ facilityId: str(String(r.facilityId), 6), facilityName: str(r.facilityName, 60), from: r.from, to: r.to }));
  const slot = b.slot && isDate(b.slot.date) ? { facilityId: str(String(b.slot.facilityId), 6), facilityName: str(b.slot.facilityName, 60), date: b.slot.date, time: str(b.slot.time, 8) } : null;
  c.slot = slot;
  c.lastSeen = now;
  if (b.status === 'booked' && slot) { c.bookedAt = now; c.bookedSlot = slot; }
  c.events.unshift({ t: now, status: c.status, message: c.message });
  c.events = c.events.slice(0, 30);
  clients[id] = c;
  save();
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && url.pathname === '/') return send(res, 200, fs.readFileSync(path.join(__dirname, 'dashboard.html'), 'utf8'), 'text/html; charset=utf-8');
  if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, { ok: true });
  if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
  if (!authed(req)) return send(res, 401, { error: 'unauthorized' });

  if (req.method === 'POST' && url.pathname === '/api/report') {
    try {
      const ok = applyReport(JSON.parse(await readBody(req)));
      return send(res, ok ? 200 : 400, { ok });
    } catch (e) { return send(res, 400, { error: 'bad request' }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/clients') {
    return send(res, 200, Object.values(clients).sort((a, b) => b.lastSeen - a.lastSeen));
  }
  if (req.method === 'DELETE' && url.pathname.startsWith('/api/clients/')) {
    const id = url.pathname.split('/').pop();
    delete clients[id]; save();
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not found' });
});
server.listen(PORT, () => console.log(`Dashboard on http://localhost:${PORT}`));
