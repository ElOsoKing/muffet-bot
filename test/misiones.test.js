const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crear = require('../misiones');
const base = require('../misiones-base');

let sb, url, conf, rows, estado, t, dicho, pantalla, premios, lecturas, pro;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const min = (n) => { t += n * 60000; };
const bot = async () => { const b = crear({ url, key: 'k', now: () => t, log: { log() {}, warn() {}, error() {} }, loadDelay: 5, sayDelay: 5, isPro: () => pro, usable: () => true,
  award: (ch, u, n) => { premios.push([u, n]); return '🍯'; }, say: (ch, m) => dicho.push(m), screen: (ch, d) => pantalla.push(d) }); await b.reload(); return b; };
const vivo = (s) => ({ nee: { started_at: s } });
before(async () => {
  sb = http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
    if (estado) { r.writeHead(estado); return r.end('{}'); }
    const u = new URL(q.url, 'http://x'), p = u.searchParams;
    if (u.pathname.endsWith('missions_config')) {
      if (q.method === 'PATCH') { conf[0].state = JSON.parse(b).state; return r.end(); }
      return r.end(JSON.stringify(conf));
    }
    if (q.method === 'GET') { lecturas++; const vs = p.get('viewer').slice(4, -1).split(','); return r.end(JSON.stringify(rows.filter(x => vs.includes(x.viewer)))); }
    for (const x of JSON.parse(b)) { rows = rows.filter(y => y.viewer !== x.viewer); rows.push(x); } r.end();
  }); });
  await new Promise(r => sb.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${sb.address().port}`;
});
after(() => sb.close());
beforeEach(() => { conf = [{ channel: 'nee', config: { on: true }, state: {} }]; rows = []; estado = 0; dicho = []; pantalla = []; premios = []; lecturas = 0; pro = false; t = Date.parse('2026-12-23T22:00:00Z'); });

test('30 mensajes completan la misión una sola vez y dan el premio', async () => {
  const b = await bot();
  for (let i = 0; i < 40; i++) { b.event('nee', 'msg', 'wolf', 'Wolf'); b.event('nee', 'msg', 'wolf', 'Wolf'); t += 6000; await wait(i ? 0 : 20); }
  assert.deepEqual(premios, [['Wolf', 50]]); assert.equal(lecturas, 1);
  await wait(20); assert.match(dicho[0], /@Wolf completó "Escribe 30 mensajes" \(\+50 🍯\)/);
  const v = await b.view('nee', 'wolf');
  assert.deepEqual(v.missions.map(m => [m.type, m.have, m.done]), [['msg', 30, true], ['play', 0, false], ['streak', 0, false]]);
});
test('repetir mensajes muy rápido no cuenta', async () => {
  const b = await bot(); for (let i = 0; i < 100; i++) b.event('nee', 'msg', 'wolf', 'Wolf');
  assert.equal((await b.view('nee', 'wolf')).missions[0].have, 1);
});
test('al reiniciar sigue donde iba, y al otro día empieza de cero con los totales intactos', async () => {
  let b = await bot(); b.event('nee', 'play', 'wolf', 'Wolf'); b.event('nee', 'play', 'wolf', 'Wolf'); await wait(20); await b.flush();
  b = await bot(); b.event('nee', 'play', 'wolf', 'Wolf'); await wait(20);
  assert.equal(premios.length, 1);
  min(24 * 60); const v = await b.view('nee', 'wolf');
  assert.equal(v.missions[1].have, 0); assert.equal(v.achievements.find(a => a.id === 'play1').have, 3);
});
test('pasar la medianoche en directo no reinicia las misiones', () => {
  assert.equal(base.dayKey(Date.parse('2026-12-24T03:00:00Z')), base.dayKey(Date.parse('2026-12-24T06:00:00Z'))); // 11 PM y 2 AM en RD
});
test('racha: 5 streams seguidos pagan; una prueba corta o una caída no la rompen; faltar sí', async () => {
  const b = await bot(); const stream = async (vienen, dur = 60) => {
    const s = new Date(t).toISOString(); await b.live(vivo(s), ['nee']);
    if (vienen) b.seen('nee', 'wolf', 'Wolf');
    for (let i = 0; i < dur; i += 5) { min(5); await b.live(vivo(s), ['nee']); }
    await wait(20); min(1); await b.live({}, ['nee']); min(23 * 60);
  };
  await stream(true); await stream(true); await stream(false, 5); await stream(true);
  assert.equal((await b.view('nee', 'wolf')).streak, 3); assert.ok(pantalla.some(p => p.title === 'Volvió'));
  await stream(true); await stream(true);
  assert.deepEqual(premios, [['Wolf', 500]]);
  await stream(false); assert.equal((await b.view('nee', 'wolf')).streak, 0);
  await stream(true); assert.equal((await b.view('nee', 'wolf')).streak, 1);
  const n = conf[0].state.n, s1 = new Date(t).toISOString(); await b.live(vivo(s1), ['nee']); min(15); await b.live(vivo(s1), ['nee']);
  min(5); await b.live({}, ['nee']); min(5); await b.live(vivo(new Date(t).toISOString()), ['nee']);
  assert.equal(conf[0].state.n, n + 1, 'una caída de internet contó como otro stream');
});
test('si la base se cae, lo que hizo la gente se cuenta al volver', async () => {
  const b = await bot(); b.event('nee', 'play', 'wolf', 'Wolf', 3); await wait(20); estado = 500; await b.flush(); estado = 0; await b.flush();
  assert.equal(rows[0].data.tot.play, 3);
});
test('sin las tablas o con las misiones apagadas no hace nada', async () => {
  estado = 404; let b = await bot(); b.event('nee', 'msg', 'wolf', 'Wolf'); assert.equal((await b.view('nee', 'wolf')).on, false);
  estado = 0; await b.reload('nee'); assert.equal(b.active('nee'), true, 'no se encendió al avisar el dashboard');
  conf[0].config.on = false; b = await bot(); b.event('nee', 'msg', 'wolf', 'Wolf'); await wait(20); assert.equal(lecturas, 0);
});
test('Pro: misiones propias, y cada día salen distintas si hay de más', async () => {
  pro = true; conf[0].config.list = Array.from({ length: 8 }, (_, i) => ({ id: 'm' + i, type: 'msg', goal: i + 1, reward: 1 })).concat({ id: 's', type: 'streak', goal: 3, reward: 9 });
  const cfg = base.cleanConfig(conf[0].config), dias = new Set();
  for (let d = 1; d < 10; d++) { const l = base.todayList(cfg, true, '2026-12-0' + d); assert.equal(l.length, 4); dias.add(l.map(m => m.id).join()); }
  assert.ok(dias.size > 4);
  assert.deepEqual(base.todayList(cfg, false, 'x').map(m => m.id), base.FREE_LIST.map(m => m.id)); // se vence el Pro: vuelven las gratis
});
test('muchos avisos a la vez salen en un solo mensaje', async () => {
  const b = await bot(); for (let i = 0; i < 40; i++) b.event('nee', 'play', 'viewer' + i, 'viewer' + i, 3);
  await wait(60); assert.equal(dicho.length, 1); assert.ok(dicho[0].length < 480); assert.match(dicho[0], /y \d+ más/);
});
