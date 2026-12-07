// Jelica server: posrednik u realnom vremenu (kompatibilan sa ntfy protokolom koji igra vec koristi)
// Bez zavisnosti. Node 18+.  Pokretanje: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const PORT = +process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const KEEP_MS = (+process.env.KEEP_DAYS || 30) * 864e5;      // koliko dugo cuvamo vazne dogadjaje (autoputevi, zastave, zahtevi...)
const LIVE_MS = 15 * 60e3;                                    // obicni dogadjaji (prisustvo, resursi) samo 15 min
const MAX_BODY = 1024 * 1024;                                 // 1 MB po poruci (zastave staju bez problema)
const RATE = +process.env.RATE_PER_MIN || 1200;               // poruka po minutu po IP
const HTML = path.join(__dirname, 'public', 'index.html');
fs.mkdirSync(DATA, { recursive: true });
const LOG = path.join(DATA, 'keep.jsonl');

let msgs = [];            // {id,time(sec),ms,event,topic,message,tags}
let seq = 0;
const subs = new Set();   // {res, sinceMs, tags, topic}

// --- ucitavanje sacuvanih poruka
try {
  const now = Date.now();
  for (const ln of fs.readFileSync(LOG, 'utf8').split('\n')) {
    if (!ln) continue;
    try { const m = JSON.parse(ln); if (now - m.ms < KEEP_MS) msgs.push(m); } catch (e) {}
  }
  console.log('ucitano sacuvanih poruka:', msgs.length);
} catch (e) {}
function compact() {
  const now = Date.now();
  msgs = msgs.filter(m => now - m.ms < (m.tags.includes('keep') ? KEEP_MS : LIVE_MS));
  try { fs.writeFileSync(LOG + '.tmp', msgs.filter(m => m.tags.includes('keep')).map(m => JSON.stringify(m)).join('\n') + '\n'); fs.renameSync(LOG + '.tmp', LOG); } catch (e) { console.error('compact', e.message); }
}
setInterval(compact, 30 * 60e3).unref();
setInterval(() => { const now = Date.now(); msgs = msgs.filter(m => now - m.ms < (m.tags.includes('keep') ? KEEP_MS : LIVE_MS)); }, 60e3).unref();

const parseSince = s => {
  if (!s || s === 'all') return s === 'all' ? Infinity : 0;
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(s); if (!m) return 0;
  return +m[1] * ({ s: 1e3, m: 60e3, h: 3600e3, d: 864e5 })[m[2]];
};
const ev = m => JSON.stringify({ id: m.id, time: m.time, event: m.event, topic: m.topic, message: m.message, tags: m.tags });
const send = (res, m) => { try { res.write('data: ' + ev(m) + '\n\n'); } catch (e) {} };

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Tags, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400' };
const hits = new Map();
setInterval(() => hits.clear(), 60e3).unref();
const ipOf = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

let htmlCache = null, htmlGz = null, htmlMt = 0;
function getHtml() {
  const st = fs.statSync(HTML);
  if (!htmlCache || st.mtimeMs !== htmlMt) {
    let s = fs.readFileSync(HTML, 'utf8');
    s = s.replace('<head>', "<head><script>window.JELICA_SERVER=location.origin+'/svet'</script>");
    htmlCache = Buffer.from(s); htmlGz = zlib.gzipSync(htmlCache, { level: 6 }); htmlMt = st.mtimeMs;
  }
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }

  if (u.pathname === '/healthz') { res.writeHead(200, CORS); return res.end('ok'); }

  if (u.pathname === '/' || u.pathname === '/index.html') {
    try { getHtml(); } catch (e) { res.writeHead(500); return res.end('Stavi igru u public/index.html'); }
    const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
    return res.end(gz ? htmlGz : htmlCache);
  }

  // /svet (POST = objavi poruku), /svet/sse (GET = pretplata)
  const m = /^\/([A-Za-z0-9_-]+)(\/sse)?$/.exec(u.pathname);
  if (!m) { res.writeHead(404, CORS); return res.end('nema'); }
  const topic = m[1];

  if (req.method === 'POST' && !m[2]) {
    const ip = ipOf(req); const n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
    if (n > RATE) { res.writeHead(429, CORS); return res.end('previse zahteva'); }
    const chunks = []; let size = 0, dead = false;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { dead = true; res.writeHead(413, CORS); res.end('preveliko'); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (dead) return;
      const tags = String(req.headers['tags'] || '').split(',').map(s => s.trim()).filter(Boolean);
      const now = Date.now();
      const msg = { id: now.toString(36) + (++seq).toString(36), time: Math.floor(now / 1000), ms: now, event: 'message', topic, message: Buffer.concat(chunks).toString('utf8'), tags };
      msgs.push(msg);
      if (tags.includes('keep')) fs.appendFile(LOG, JSON.stringify(msg) + '\n', () => {});
      for (const s of subs) if (s.topic === topic && (!s.tags.length || s.tags.some(t => tags.includes(t)))) send(s.res, msg);
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: msg.id, time: msg.time, event: 'message', topic }));
    });
    return;
  }

  if (req.method === 'GET' && m[2]) {
    const tags = (u.searchParams.get('tags') || '').split(',').map(s => s.trim()).filter(Boolean);
    const since = parseSince(u.searchParams.get('since'));
    res.writeHead(200, { ...CORS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('data: ' + JSON.stringify({ id: 'open', time: Math.floor(Date.now() / 1000), event: 'open', topic }) + '\n\n');
    const now = Date.now();
    for (const x of msgs) if (x.topic === topic && now - x.ms <= since && (!tags.length || tags.some(t => x.tags.includes(t)))) send(res, x);
    const s = { res, topic, tags }; subs.add(s);
    const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch (e) {} }, 20e3);
    req.on('close', () => { clearInterval(ka); subs.delete(s); });
    return;
  }
  res.writeHead(405, CORS); res.end('metod');
});
server.keepAliveTimeout = 65e3;
server.listen(PORT, () => console.log('Jelica server radi na portu', PORT));
