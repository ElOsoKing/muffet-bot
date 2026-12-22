const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crear = require('../resumen');

let sb, url, rows = [], estado = 0, t; // t = reloj de mentira
const min = (n) => { t += n * 60000; };
const callado = { log() {}, warn() {}, error() {} };
const bot = () => crear({ url, key: 'k', now: () => t, log: callado });
const vivo = (extra) => ({ nee: { started_at: '2026-12-21T20:00:00Z', title: 'Hola', game_name: 'Hunt', viewer_count: 10, ...extra } });
before(async () => {
  sb = http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
    if (estado) { r.writeHead(estado); return r.end('{}'); }
    const p = new URL(q.url, 'http://x').searchParams;
    if (q.method === 'GET') return r.end(JSON.stringify(rows.filter(x => !x.ended_at)));
    if (q.method === 'POST') { const d = JSON.parse(b), i = rows.findIndex(x => x.channel === d.channel && x.started_at === d.started_at); i < 0 ? rows.push(d) : rows[i] = d; return r.end(); }
    const eq = p.get('started_at'); if (eq.startsWith('eq.')) rows = rows.filter(x => x.started_at !== eq.slice(3)); else rows = rows.filter(x => !(x.started_at < eq.slice(3)));
    r.end();
  }); });
  await new Promise(r => sb.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${sb.address().port}`;
});
after(() => sb.close());
beforeEach(() => { rows = []; estado = 0; t = Date.parse('2026-12-21T20:01:00Z'); });

test('un stream completo deja sus números', async () => {
  const b = bot(); await b.tick(vivo(), ['nee']);
  b.chat('nee', 'Wolf', true); b.chat('nee', 'wolf'); b.chat('nee', 'zark'); b.chat('nee', 'nee');
  b.follow('nee', 'Ana'); b.follow('nee', 'Ana');
  b.event('nee', { event: 'sub', user: 'Zark' }); b.event('nee', { event: 'gift', user: 'Wolf', count: 5 }); b.event('nee', { event: 'bits', user: 'Wolf', amount: 300 }); b.event('nee', { event: 'raid', user: 'Natu', viewers: 12 });
  for (let i = 0; i < 30; i++) { min(1); await b.tick(vivo({ viewer_count: 20, game_name: i < 20 ? 'Hunt' : 'Warframe' }), ['nee']); }
  min(5); await b.tick({}, ['nee']); assert.equal(rows[0].ended_at, null, 'se cerró antes de tiempo');
  min(6); await b.tick({}, ['nee']);
  const d = rows[0].data;
  assert.equal(rows[0].ended_at, '2026-12-21T20:31:00.000Z'); assert.equal(rows[0].state, null);
  assert.deepEqual([d.mins, d.peak, d.avg, d.msgs, d.chatters, d.first, d.follows, d.subs, d.gifts, d.bits], [31, 20, 20, 4, 2, 1, 1, 1, 5, 300]);
  assert.deepEqual(d.top_chat[0], { user: 'wolf', count: 2 });
  assert.deepEqual(d.games, [{ name: 'Hunt', mins: 20 }, { name: 'Warframe', mins: 10 }]);
  assert.deepEqual(d.raids, [{ user: 'Natu', viewers: 12 }]);
});
test('si el bot se reinicia a mitad del stream, sigue donde iba', async () => {
  const a = bot(); await a.tick(vivo(), ['nee']); a.chat('nee', 'wolf'); await a.saveAll();
  const b = bot(); b.chat('nee', 'wolf'); // llega antes de la primera lectura
  min(1); await b.tick(vivo(), ['nee']); b.chat('nee', 'wolf');
  assert.equal(b._live.nee.chat.wolf, 3);
});
test('si el directo se cae y vuelve enseguida, es el mismo', async () => {
  const b = bot(); await b.tick(vivo(), ['nee']); min(15); await b.tick(vivo(), ['nee']);
  min(4); await b.tick({}, ['nee']); min(4); await b.tick(vivo({ started_at: '2026-12-21T20:23:00Z' }), ['nee']);
  await b.saveAll(); assert.equal(rows.length, 1); assert.equal(b._live.nee.started_at, '2026-12-21T20:00:00Z');
});
test('un error de Twitch no cierra el stream', async () => {
  const b = bot(); await b.tick(vivo(), ['nee']); min(30); await b.tick({}, []); assert.ok(b._live.nee);
});
test('si no se puede guardar al terminar, se reintenta', async () => {
  const b = bot(); await b.tick(vivo(), ['nee']); min(15); await b.tick(vivo(), ['nee']); min(11);
  estado = 503; await b.tick({}, ['nee']); assert.ok(b._live.nee);
  estado = 0; min(1); await b.tick({}, ['nee']); assert.ok(rows[0].ended_at);
});
test('una prueba de 3 minutos no deja resumen', async () => {
  const b = bot(); await b.tick(vivo(), ['nee']); min(2); await b.tick(vivo(), ['nee']); min(11); await b.tick({}, ['nee']); assert.equal(rows.length, 0);
});
test('sin la tabla no molesta y arranca cuando aparece', async () => {
  const b = bot(); estado = 404; await b.tick(vivo(), ['nee']); estado = 0; min(1); await b.tick(vivo(), ['nee']); assert.equal(rows.length, 0);
  min(61); await b.tick(vivo(), ['nee']); assert.equal(rows.length, 1); assert.ok(rows[0].data.from > 5);
});
