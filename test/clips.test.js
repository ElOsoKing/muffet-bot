const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const crear = require('../clips'), base = require('../clips-base');
let t, cfg, pro, s, pedidos, dicho, estado, juego, aparece;
const callado = { log() {}, error() {} };
const J = (status, data) => ({ ok: status < 300, status, json: async () => ({ data }) });
const bot = () => crear({ config: () => cfg, isPro: () => pro, live: () => s, busy: () => juego, token: async () => ({ token: 'tk', twitchId: '7' }), say: (ch, m) => dicho.push(m), now: () => t, log: callado, sleep: async () => {},
  http: async (u, o) => { const q = new URL(u).searchParams; if (o.method === 'POST') { pedidos.push(Object.fromEntries(q)); const e = Array.isArray(estado) ? estado.shift() ?? 202 : estado; return J(e, e === 202 ? [{ id: 'C' + pedidos.length }] : undefined); } return J(200, aparece ? [{ url: 'https://clips.twitch.tv/' + q.get('id'), thumbnail_url: 'https://x/t.jpg' }] : []); } });
const listo = () => new Promise(r => setTimeout(r, 15));
beforeEach(() => { t = Date.parse('2026-12-28T20:00:00Z'); cfg = { on: true }; pro = true; pedidos = []; dicho = []; estado = 202; juego = false; aparece = true; s = { started_at: '2026-12-28T19:00:00Z', title: 'Hunt con amigos', clips: [] }; });
// cada: segundos entre mensajes · gente: cuántas personas distintas se turnan
function charla(b, mins, cada, gente, txt = 'hola') { const fin = t + mins * 60000; let i = 0; while (t < fin) { b.chat('nee', 'u' + (i++ % gente), txt); t += cada * 1000; } }
function locura(b, n, gente, txt = 'JAJAJA', seg = 12) { for (let i = 0; i < n; i++) { b.chat('nee', 'u' + (i % gente), txt); t += seg * 1000 / n; } }

test('un canal chico: el chat se vuelve loco y sale un clip con todo', async () => {
  const b = bot(); charla(b, 10, 25, 5); assert.equal(pedidos.length, 0);
  locura(b, 14, 5); await listo();
  assert.equal(pedidos.length, 1); assert.deepEqual(pedidos[0], { broadcaster_id: '7', duration: '30', title: 'El chat se volvió loco · Hunt con amigos' });
  assert.match(dicho[0], /quedó grabado! https:\/\/clips\.twitch\.tv\/C1/); assert.equal(s.clips[0].why, 'chat'); assert.ok(s.clips[0].at >= 70); assert.ok(s.clips[0].n >= 9);
});
test('todos a la vez, en el mismo instante, también cuenta', async () => { const b = bot(); charla(b, 6, 25, 5); locura(b, 15, 5, 'JAJA', 0); await listo(); assert.equal(pedidos.length, 1); });
test('un canal grande: su ritmo normal no hace clips, un salto de verdad sí', async () => {
  const b = bot(); charla(b, 20, 0.25, 150); await listo(); assert.equal(pedidos.length, 0, 'su ritmo normal disparó');
  locura(b, 260, 150, 'NOOO', 20); await listo(); assert.equal(pedidos.length, 1);
});
test('una charla que va creciendo de a poco no hace clips', async () => {
  const b = bot(); for (const c of [20, 14, 10, 7, 5, 4]) charla(b, 5, c, 12); await listo(); assert.equal(pedidos.length, 0);
});
test('nadie lo dispara solo: ni el spam de uno, ni comandos, ni votos, ni un mini juego', async () => {
  const b = bot(); charla(b, 6, 25, 5);
  locura(b, 60, 1); locura(b, 40, 10, '!entrar'); locura(b, 40, 10, '2'); juego = true; locura(b, 40, 10, 'shrek'); juego = false; await listo();
  assert.equal(pedidos.length, 0);
});
test('sensibilidad: el mismo momento salta en "mucho" y no en "poco"', async () => {
  for (const [level, n] of [['mucho', 1], ['poco', 0]]) { pedidos = []; s.clips = []; cfg = { on: true, level }; const b = bot(); charla(b, 6, 25, 4); locura(b, 10, 3); await listo(); assert.equal(pedidos.length, n, level); }
});
test('recién empezado no hace clips: todavía no sabe qué es lo normal', async () => { const b = bot(); locura(b, 40, 10); await listo(); assert.equal(pedidos.length, 0); });
test('descansa entre uno y otro, y respeta el máximo', async () => {
  cfg.max = 2; const b = bot(); charla(b, 6, 25, 5);
  locura(b, 20, 6); await listo(); locura(b, 20, 6); await listo(); assert.equal(pedidos.length, 1);
  for (let i = 0; i < 4; i++) { charla(b, 7, 25, 5); locura(b, 20, 6); await listo(); } assert.equal(pedidos.length, 2);
});
test('gratis: uno por stream, aunque el bot se reinicie; en el siguiente stream hay otro', async () => {
  pro = false; let b = bot(); b.event('nee', { event: 'gift', user: 'Pedro', count: 10 }); await listo(); assert.equal(s.clips.length, 1); assert.match(pedidos[0].title, /^¡10 subs de regalo!/);
  b = bot(); b.event('nee', { event: 'gift', user: 'Pedro', count: 10 }); await listo(); assert.equal(s.clips.length, 1);
  s = { started_at: '2026-12-29T19:00:00Z', title: '' }; b.event('nee', { event: 'gift', user: 'Ana', count: 5 }); await listo(); assert.equal(s.clips.length, 1);
});
test('regalos y raids según los ajustes; los saludos de una raid no cuentan como chat loco', async () => {
  const b = bot(); charla(b, 6, 25, 5); b.event('nee', { event: 'gift', user: 'P', count: 4 }); b.event('nee', { event: 'sub', user: 'P' }); b.event('nee', { event: 'raid', user: 'Natu', viewers: 30 }); locura(b, 40, 20, 'raid!'); await listo(); assert.equal(pedidos.length, 0);
  b.event('nee', { event: 'gift', user: 'P', count: 5 }); await listo(); assert.equal(pedidos.length, 1);
  cfg = { on: true, raid: true, say: false }; t += 6 * 60000; b.event('nee', { event: 'raid', user: 'Natu', viewers: 30 }); await listo(); assert.equal(pedidos.length, 2); assert.equal(dicho.length, 1); assert.equal(s.clips[1].user, 'Natu');
});
test('apagado, fuera del aire, o con !clip recién hecho: nada', async () => {
  cfg = undefined; let b = bot(); b.event('nee', { event: 'gift', count: 50 }); cfg = { on: true }; const x = s; s = null; b.event('nee', { event: 'gift', count: 50 }); b.chat('nee', 'a', 'hola'); s = x; b.manual('nee'); b.event('nee', { event: 'gift', count: 50 }); await listo(); assert.equal(pedidos.length, 0);
});
test('si Twitch rechaza el título lo pide sin él; si falla, no insiste, no gasta el cupo y dice por qué', async () => {
  estado = [400, 202]; let b = bot(); b.event('nee', { event: 'gift', count: 5 }); await listo(); assert.equal(pedidos.length, 2); assert.equal(pedidos[1].title, undefined); assert.equal(s.clips.length, 1);
  for (const [cod, falta] of [[401, 'permiso'], [403, 'apagados'], [503, undefined]]) { s = { started_at: 'x' + cod, title: '' }; estado = cod; pedidos = []; b = bot(); b.event('nee', { event: 'gift', count: 5 }); await listo(); b.event('nee', { event: 'gift', count: 5 }); await listo(); assert.equal(pedidos.length, 1); assert.equal(s.clips.length, 0); assert.equal(s.clip_error, falta); }
  s = { started_at: 'z', title: '' }; estado = 202; aparece = false; dicho = []; b = bot(); b.event('nee', { event: 'gift', count: 5 }); await listo(); assert.equal(s.clips.length, 0); assert.equal(dicho.length, 0, 'avisó un clip que no existe');
});
test('ajustes: lo raro se arregla solo', () => {
  assert.deepEqual(base.cleanConfig('x'), { on: false, chat: true, level: 'normal', gift: true, gift_min: 5, raid: false, dur: 30, max: 8, say: true });
  const c = base.cleanConfig({ on: 1, level: '__proto__', dur: 999, max: 1e9, gift_min: -4 }); assert.equal(c.on, false); assert.equal(c.level, 'normal'); assert.equal(c.dur, 30); assert.equal(c.max, 20); assert.equal(c.gift_min, 5);
});
