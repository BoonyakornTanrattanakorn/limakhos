// Local smoke check of the deploy/compose.yml stack started with deploy/local-test (see deploy/README.md).
//   node deploy/local-test/verify.mjs [appUrl] [tablebaseUrl]
const APP = process.argv[2] || 'http://localhost:9674', TB = process.argv[3] || 'http://localhost:9675';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
let cookies = {};
const jar = () => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
async function req(path, o = {}) {
  const r = await fetch(path.startsWith('http') ? path : APP + path, { redirect: 'manual', ...o, headers: { Origin: APP, Cookie: jar(), ...(o.headers || {}) } });
  for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); cookies[kv.slice(0, i)] = kv.slice(i + 1); }
  return r;
}
// 1. home + assets
let r = await req('/');
const html = await r.text();
ok(r.status === 200, 'GET / -> ' + r.status);
const csp = r.headers.get('content-security-policy') || '';
ok(/data-asset-version="lkprod"/.test(html), 'asset version pinned to lkprod');
console.log('CSP:', csp.slice(0, 400));
const urls = [...html.matchAll(/(?:src|href)="((?:https?:)?\/\/[^"]*\/assets\/[^"]+|\/assets\/[^"]+)"/g)].map(m => m[1]).filter(u => /\.(js|css|woff2|png|svg)(\?|$)/.test(u));
const uniq = [...new Set(urls)].slice(0, 40);
let bad = 0;
for (const u of uniq) {
  const rr = await fetch(u.startsWith('//') ? 'http:' + u : u.startsWith('/') ? APP + u : u);
  if (rr.status !== 200) { bad++; console.log('  bad', rr.status, u); }
}
ok(uniq.length > 5 && bad === 0, `${uniq.length} asset URLs from the home page all 200 (e.g. ${uniq[0]})`);
for (const p of ['/assets/_lkprod/vendor/makhos/makhos_wasm.wasm', '/assets/_lkprod/vendor/makhos/makhos-worker.js', '/assets/_lkprod/compiled/lidraughts.site.min.js']) {
  const rr = await fetch(APP + p);
  console.log(`  ${p} -> ${rr.status} ${rr.headers.get('content-type')} cache=${rr.headers.get('cache-control')}`);
}
// 2. analysis + tablebase
r = await req('/analysis/thai'); const an = await r.text();
ok(r.status === 200, '/analysis/thai -> ' + r.status);
ok(an.includes('thaiTablebaseEndpoint') && an.includes(TB), 'analysis page carries the tablebase endpoint ' + TB);
r = await req('/analysis/thai/W:WK29:BK25:H0:F1'); ok(r.status === 200, '/analysis/thai/<endgame> -> ' + r.status);
const t = await fetch(TB + '/api/tablebase?fen=W:WK4:BK8:H0', { headers: { Origin: APP } });
const tj = await t.json();
ok(t.status === 200 && tj.available && tj.wdl === 'win', `tablebase: ${t.status} wdl=${tj.wdl} dtz=${tj.dtz} best=${tj.best_moves?.[0]?.notation}`);
ok(t.headers.get('access-control-allow-origin') === APP, 'tablebase CORS allows ' + APP + ' (got ' + t.headers.get('access-control-allow-origin') + ')');
const t2 = await fetch(TB + '/api/tablebase?fen=W:WK4:BK8:H0', { headers: { Origin: 'http://evil.example' } });
ok(t2.headers.get('access-control-allow-origin') !== 'http://evil.example', 'tablebase CORS does not allow other origins');
// 3. blog
for (const p of ['/blog', '/blog/all', '/blog/2020']) { r = await req(p); console.log(`  ${p} -> ${r.status} ${r.headers.get('location') || ''}`); ok(r.status === 302 || r.status === 303 || r.status === 404, p + ' is a redirect/404, not a 500'); }
r = await req('/blog.atom'); ok(r.status === 404, '/blog.atom -> ' + r.status);
ok(!/rel="alternate"[^>]*atom|atom\+xml/.test(html), 'no atom <link> in layout');
// 4. play vs computer (Thai, level 1, human plays black so the computer opens)
r = await req('/setup/ai', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'variant=13&timeMode=0&time=5&increment=0&days=2&level=1&color=black' });
const loc = r.headers.get('location');
ok(r.status === 303 && loc, `POST /setup/ai -> ${r.status} ${loc}`);
let turns = -1;
const gid = loc ? loc.replace(/^\//, '') : '';
for (let i = 0; i < 20 && turns < 1; i++) {
  await new Promise(res => setTimeout(res, 500));
  const g = await (await req('/' + gid)).text();
  const m = g.match(/"turns":(\d+)/); turns = m ? +m[1] : -1;
  if (/"variant":\{"key":"thai"/.test(g) === false && i === 0) console.log('  (variant key not thai?)');
}
ok(turns >= 1, `computer replied: game ${gid} has ${turns} ply (worker, offline_mode off)`);

// 5. first-run content (run content/limakhos/scripts/import.sh and deploy/scripts/create-limakhos-user.sh first)
for (const p of ['/training/thai', '/study', '/practice/thai']) { r = await req(p); ok(r.status === 200, `${p} -> ${r.status}`); }
ok(/Thai|Opening|Basics/i.test(await (await req('/study')).text()), '/study lists imported studies');
r = await req('/@/limakhos'); console.log(`  /@/limakhos -> ${r.status} (200 once the limakhos user exists)`);
