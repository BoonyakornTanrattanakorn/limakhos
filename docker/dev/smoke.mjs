// Headless smoke test for the dev stack (Node >= 22, no dependencies).
//   node docker/dev/smoke.mjs [baseUrl]
// Signs up two accounts, creates a Russian 8x8 friend challenge, accepts it, loads both game pages,
// then plays moves over the real game websockets and checks the server accepts/broadcasts them.
import WebSocket from 'ws';
const BASE = process.argv[2] || 'http://localhost:9663';
const ORIGIN = process.argv[3] || BASE; // must equal net.domain, or the CSRF origin check returns 403
const RUSSIAN = 11;

class Client {
  constructor(name) { this.name = name; this.jar = new Map(); }
  cookieHeader() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async req(path, opts = {}) {
    const headers = { cookie: this.cookieHeader(), origin: ORIGIN, ...(opts.headers || {}) };
    const res = await fetch(BASE + path, { redirect: 'manual', ...opts, headers });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      const v = kv.slice(i + 1);
      if (v === '' ) this.jar.delete(kv.slice(0, i)); else this.jar.set(kv.slice(0, i), v);
    }
    return res;
  }
  async post(path, form, headers = {}) {
    return this.req(path, { method: 'POST', body: new URLSearchParams(form),
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } });
  }
}

const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; return cond; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const suffix = Math.random().toString(36).slice(2, 7);
async function signup(c) {
  const username = `${c.name}${suffix}`;
  const r = await c.post('/signup', { username, password: 'correct-horse-battery', email: `${username}@gmail.com`, fp: '' });
  ok(r.status === 303 || r.status === 302, `signup ${username}: ${r.status} -> ${r.headers.get('location')}`);
  const me = await (await c.req('/')).text();
  ok(me.includes('data-user="' + username.toLowerCase() + '"'), `${username} is logged in (data-user on /)`);
  return username;
}

const home = await fetch(BASE + '/');
ok(home.status === 200, `GET / -> ${home.status}`);

const a = new Client('alice'), b = new Client('bob');
const [ua, ub] = [await signup(a), await signup(b)];

// Friend challenge, Russian 8x8, casual, 10+0
const ch = await a.post('/setup/friend', { variant: RUSSIAN, fenVariant: '', timeMode: 1, time: 10, increment: 0, days: 2, mode: 0, color: 'white', fen: '', microMatch: 'false' });
const chLoc = ch.headers.get('location') || '';
ok(ch.status === 303 && /^\/\w{8}/.test(chLoc), `create friend challenge: ${ch.status} -> ${chLoc}`);
const challengeId = chLoc.match(/^\/(?:challenge\/)?(\w{8})/)[1];
const acc = await b.post(`/challenge/${challengeId}/accept`, {});
const accLoc = acc.headers.get('location') || '';
ok(acc.status === 303 && /^\/\w{8}/.test(accLoc), `bob accepts: ${acc.status} -> ${accLoc}`);
const gameId = accLoc.slice(1, 9);

const pageB = await (await b.req(accLoc)).text();
const pageA = await (await a.req(`/${gameId}`)).text();   // redirects to alice's player url
let aLoc = (await a.req(`/${gameId}`)).headers.get('location') || `/${gameId}`;
const pageA2 = await (await a.req(aLoc)).text();
const info = s => ({ variant: (s.match(/"variant":\{"key":"(\w+)"/) || [])[1], boardSize: (s.match(/"board":\{"key":"\d+","size":\[(\d+),(\d+)\]/) || []).slice(1).join('x'),
  fen: (s.match(/"fen":"([^"]+)"/) || [])[1], socket: (s.match(/"socket":"([^"]+)"/) || [])[1], color: (s.match(/"player":\{[^}]*?"color":"(\w+)"/) || [])[1] });
const ib = info(pageB), ia = info(pageA2);
console.log('alice page', ia, '\nbob page', ib);
ok(ia.variant === 'russian' && ib.variant === 'russian', 'game variant is russian');
ok(ia.boardSize === '8x8', `board size ${ia.boardSize}`);

// Websockets
const open = (c, path) => new Promise((res, rej) => {
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}${path}?sri=${Math.random().toString(36).slice(2, 14)}&version=0`, { headers: { cookie: c.cookieHeader(), origin: ORIGIN } });
  ws.msgs = []; ws.on('message', d => ws.msgs.push(d.toString())); ws.on('open', () => res(ws)); ws.on('error', e => rej(new Error('ws error ' + path + ' ' + e.message)));
});
const wsA = await open(a, ia.socket), wsB = await open(b, ib.socket);
ok(true, `websockets open: ${ia.socket} / ${ib.socket}`);
const send = (ws, t, d) => ws.send(JSON.stringify({ t, d }));
let played = 0;
for (const [who, uci] of [['a', '2420'], ['b', '0913'], ['a', '2318']]) {
  const ws = who === 'a' ? wsA : wsB;
  send(ws, 'move', { u: uci, b: 0, l: 10, a: ++played });
  await sleep(700);
}
const all = wsA.msgs.concat(wsB.msgs).join('\n');
const moveMsgs = [...all.matchAll(/"t":"move","d":\{[^\n]*?"uci":"(\w+)"[^\n]*?"fen":"([^"]+)"/g)];
const ucis = [...new Set(moveMsgs.map(m => m[1]))];
console.log('move events seen:', ucis.join(' '));
ok(ucis.includes('2420') && ucis.includes('0913'), 'server accepted and broadcast first two moves (24-20, 9-13)');
console.log('last ws sample:', all.split('\n').slice(-2).join(' | ').slice(0, 400));
wsA.close(); wsB.close();
const final = await (await a.req(aLoc)).text();
console.log('reload fen', info(final).fen);
