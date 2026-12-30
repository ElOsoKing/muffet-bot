const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { fork } = require('node:child_process');

const SECRET = 'prueba';
let sb, sbPort, bot, botPort = 20000 + Math.floor(Math.random() * 2000), down = false;
const log = [], said = [], avisos = [], dicho = [], movs = [];
const nuevo = (name, pts) => ({ twitch_username: name, twitch_id: '1', approved: true, plan: 'free', viewer_points: pts, commands: {}, system_commands: {}, points_config: {}, raffle_active: {}, raffle_settings: {} });
const db = { nee: nuevo('nee', { wolf: 500, zark: 40 }) };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 12000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(50); } return false; }
const post = (url, body) => fetch(`http://127.0.0.1:${botPort}${url}`, { method: 'POST', body: JSON.stringify({ secret: SECRET, ...body }) });
const points = (user, delta) => post('/points', { channel: 'nee', user, delta }).then(r => r.json());

function startBot() {
  bot = fork(path.join(__dirname, '..', 'index.js'), [], {
    execArgv: ['-r', path.join(__dirname, 'stub.js')], silent: true,
    env: { PATH: process.env.PATH, PORT: botPort, BASE_URL: `http://127.0.0.1:${sbPort}`, BOT_SECRET: SECRET, DISCORD_WEBHOOK_PRUEBA: `^http://127\\.0\\.0\\.1:${sbPort}/webhook$`, SUPABASE_URL: `http://127.0.0.1:${sbPort}`, SUPABASE_KEY: 'k', TWITCH_CHANNEL: 'nee', TWITCH_BOT_USERNAME: 'bot', TWITCH_OAUTH_TOKEN: 'oauth:x', GROQ_API_KEY: 'x' },
  });
  bot.out = ''; bot.stdout.on('data', d => bot.out += d); bot.stderr.on('data', d => bot.out += d);
  bot.on('message', m => { if (m.say) { said.push(m.say); dicho.push(m); } if (m.join) movs.push('+' + m.join); if (m.part) movs.push('-' + m.part.replace('#', '')); });
  return until(async () => { const r = await post('/event', { type: 'config.changed', event: {} }).catch(() => null); return r?.status === 200; });
}

before(async () => {
  sb = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const u = new URL(req.url, 'http://x'); const q = u.searchParams;
      log.push({ m: req.method, q: u.search, t: Date.now(), b });
      const send = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(o === undefined ? '' : JSON.stringify(o)); };
      if (u.pathname === '/api/internal/changed') { avisos.push(JSON.parse(b)); return send(200, {}); }
      if (down) return send(503, { message: 'caido' });
      if (u.pathname.endsWith('/missions_config')) return send(200, req.method === 'GET' ? [{ channel: 'nee', config: { on: true }, state: {} }] : []);
      if (!u.pathname.endsWith('/streamers')) return send(200, []);
      let rows = Object.values(db);
      const eq = q.get('twitch_username');
      if (eq?.startsWith('eq.')) rows = rows.filter(r => r.twitch_username === eq.slice(3));
      if (eq?.startsWith('in.')) rows = rows.filter(r => eq.slice(4, -1).split(',').includes(r.twitch_username));
      if (q.get('raffle_active->>winner')) rows = rows.filter(r => r.raffle_active.winner);
      if (q.get('raffle_settings->>entry_mode')) rows = [];
      if (req.method === 'PATCH') { rows.forEach(r => Object.assign(r, JSON.parse(b))); return send(204); }
      const cols = q.get('select') || '*';
      send(200, cols === '*' ? rows : rows.map(r => Object.fromEntries(cols.split(',').filter(c => c in r).map(c => [c, r[c]]))));
    });
  });
  await new Promise(r => sb.listen(0, '127.0.0.1', r)); sbPort = sb.address().port;
  assert.ok(await startBot(), 'el bot no arrancó:\n' + bot?.out);
});
after(() => { bot?.kill('SIGKILL'); sb.close(); });

test('los puntos se guardan', async () => {
  assert.equal((await points('wolf', 10)).balance, 510);
  assert.ok(await until(() => db.nee.viewer_points.wolf === 510));
});

test('si la base se cae, los puntos no se pierden y se guardan al volver', async () => {
  down = true;
  await points('wolf', 100);
  await wait(500); down = false;
  await post('/event', { type: 'config.changed', event: {} }); // una recarga justo antes del reintento
  await wait(1300);
  assert.equal((await points('wolf', 0)).balance, 610, 'la recarga pisó los puntos nuevos con los viejos');
  assert.ok(await until(() => db.nee.viewer_points.wolf === 610), 'no se guardó al volver la base');
});

test('un aviso repetido se atiende una sola vez', async () => {
  const ev = { type: 'raffle.redemption', id: 'abc', event: { channel: 'nee', username: 'zark', count: 7 } };
  await post('/event', ev); await post('/event', ev); await wait(200);
  assert.equal(said.filter(x => x.includes('Somos 7')).length, 1);
});

test('una clave incorrecta se rechaza', async () => {
  assert.equal((await post('/event', { secret: 'otra', type: 'config.changed' })).status, 403);
});

test('un cambio del dashboard se aplica sin esperar', async () => {
  db.nee.commands = { '!prueba': { response: 'funciona', perms: ['everyone'] } };
  await post('/event', { type: 'config.changed', event: {} });
  await wait(1800);
  bot.send({ chat: '!prueba', ch: 'nee', user: 'zark' });
  assert.ok(await until(() => said.some(x => x.includes('funciona')), 3000), said.join('\n'));
});

test('cambiar un contador en el chat avisa a los overlays', async () => {
  db.nee.counters = { muertes: 3 }; avisos.length = 0;
  await post('/event', { type: 'config.changed', event: {} }); await wait(1800);
  bot.send({ chat: '!muertes +', ch: 'nee', user: 'nee', badges: { broadcaster: '1' } });
  assert.ok(await until(() => avisos.some(a => a.channel === 'nee' && a.cols.includes('counters') && a.secret === SECRET), 4000), said.slice(-3).join(' | ') + JSON.stringify(db.nee.counters));
});

test('quitar a alguien del ranking no lo revive el bot', async () => {
  await post('/event', { type: 'points.remove', event: { channel: 'nee', user: 'zark' } });
  assert.ok(await until(() => !('zark' in db.nee.viewer_points)));
});

test('un canal nuevo entra con sus puntos, nunca en cero', async () => {
  db.nuevo = nuevo('nuevo', { ana: 77 });
  await post('/event', { type: 'config.changed', event: {} });
  assert.ok(await until(async () => (await post('/points', { channel: 'nuevo', user: 'ana', delta: 0 }).then(r => r.json())).balance === 77));
});

test('misiones: el chat suma, !misiones contesta y la página las puede leer', async () => {
  const ver = () => fetch(`http://127.0.0.1:${botPort}/missions`, { method: 'POST', body: JSON.stringify({ secret: SECRET, channel: 'nee', user: 'ana' }) }).then(r => r.json());
  bot.send({ chat: 'hola a todos', ch: 'nee', user: 'Ana' });
  assert.ok(await until(async () => (await ver()).missions?.find(m => m.type === 'msg')?.have === 1));
  bot.send({ chat: '!misiones', ch: 'nee', user: 'Ana' });
  assert.ok(await until(() => said.some(s => /@Ana 1\/30 Escribe 30 mensajes/.test(s))), said.slice(-5).join('\n'));
  const r = await fetch(`http://127.0.0.1:${botPort}/missions`, { method: 'POST', body: JSON.stringify({ secret: 'malo', channel: 'nee' }) });
  assert.equal(r.status, 403);
});

test('el bot no entra a un chat hasta que lo activan, y sale sin borrar nada', async () => {
  const recarga = () => post('/event', { type: 'config.changed', event: {} });
  const enChat = (ch) => dicho.filter(m => m.ch.replace('#', '') === ch);
  db.luna = { ...nuevo('luna', { ana: 50 }), feature_flags: { bot_off: true } };
  await recarga(); await wait(2500);
  assert.ok(!movs.includes('+luna'), 'entró sin permiso');
  assert.equal((await post('/points', { channel: 'luna', user: 'ana', delta: 5 })).status, 404);
  db.luna.feature_flags = { bot_off: false, bot_hi: true, bot_on_at: new Date().toISOString() };
  await recarga();
  assert.ok(await until(() => movs.includes('+luna')));
  assert.ok(await until(() => enChat('luna').some(m => /Hola, chat/.test(m.say))), 'no saludó');
  assert.ok(await until(() => db.luna.bot_status?.in_chat === true), 'no avisó que ya entró');
  await recarga(); await wait(2500);
  assert.equal(enChat('luna').length, 1, 'saludó dos veces');
  assert.equal((await (await post('/points', { channel: 'luna', user: 'ana', delta: 5 })).json()).balance, 55);
  db.luna.feature_flags = { bot_off: true };
  await recarga();
  assert.ok(await until(() => movs.includes('-luna')));
  assert.ok(await until(() => db.luna.bot_status?.in_chat === false), 'no avisó que salió');
  bot.send({ chat: '!comandos', ch: 'luna', user: 'Ana' });
  await post('/event', { type: 'raffle.redemption', id: 'luna1', event: { channel: 'luna', username: 'ana', count: 3 } }); await wait(400);
  assert.equal(enChat('luna').length, 1, 'habló estando fuera');
  assert.equal(db.luna.viewer_points.ana, 55);
  db.luna.feature_flags = { bot_off: false, bot_on_at: new Date().toISOString() };
  await recarga();
  assert.ok(await until(async () => (await post('/points', { channel: 'luna', user: 'ana', delta: 0 }).then(r => r.json())).balance === 55), 'al volver perdió los puntos');
  assert.ok(!movs.includes('-nee') && !movs.includes('-nuevo'), 'sacó a un canal que no debía');
});

test('al bloquear una cuenta el bot sale de su chat, y al desbloquearla vuelve con sus puntos', async () => {
  const recarga = () => post('/event', { type: 'config.changed', event: {} });
  const n = (m) => movs.filter(x => x === m).length, entradas = n('+luna'), salidas = n('-luna'), guardada = db.luna;
  delete db.luna; // bloqueada: ya no viene en la lista de canales aprobados
  await recarga();
  assert.ok(await until(() => n('-luna') === salidas + 1), 'no salió del chat');
  const hablo = dicho.length;
  bot.send({ chat: '!comandos', ch: 'luna', user: 'Ana' }); await wait(500);
  assert.equal(dicho.slice(hablo).filter(m => m.ch.replace('#', '') === 'luna').length, 0, 'habló estando bloqueada');
  await recarga(); await wait(2500);
  assert.equal(n('+luna'), entradas, 'volvió a entrar estando bloqueada');
  guardada.viewer_points = { ana: 91 }; db.luna = guardada;
  await recarga();
  assert.ok(await until(() => n('+luna') === entradas + 1), 'no volvió');
  assert.equal((await (await post('/points', { channel: 'luna', user: 'ana', delta: 0 })).json()).balance, 91);
  const todos = { ...db }, fuera = movs.filter(m => m[0] === '-').length; // una lista vacía es una falla, no un bloqueo de todos
  for (const k of Object.keys(db)) delete db[k];
  await recarga(); await wait(2500); Object.assign(db, todos);
  assert.equal(movs.filter(m => m[0] === '-').length, fuera, 'se fue de los chats por una lista vacía');
  await recarga(); await wait(2500);
});

test('la IA no dice links ajenos ni palabras prohibidas, y conversar tiene un tope', async () => {
  Object.assign(db.nee, { ai_enabled: true, banned_words: ['tonto'], bot_prompt: 'Eres una araña', commands: { ...db.nee.commands, '!discord': 'Entra a https://discord.gg/abc123' } });
  await post('/event', { type: 'config.changed', event: {} }); await wait(1500);
  const dice = async (ia, user) => { const n = dicho.length; bot.send({ ia }); bot.send({ chat: '@bot dime algo', ch: 'nee', user }); await until(() => dicho.length > n, 2500); return dicho.slice(n).map(m => m.say).join(' '); };
  const falso = await dice('Gana en https://estafa.ru/x o en regalo.gg/premio o bit.ly/abc ya', 'eva1');
  assert.ok(falso.includes('[link]'), falso); assert.ok(!/estafa|regalo\.gg|bit\.ly/.test(falso), falso);
  assert.ok((await dice('Es discord.gg/abc123! y silklybot.com', 'eva2')).includes('discord.gg/abc123! y silklybot.com'));
  assert.ok(!(await dice('Es discord.gg/abc', 'eva3')).includes('discord.gg'), 'un pedazo de un link propio no vale');
  assert.ok((await dice('Muy bien.me gusta, son 3.5 puntos', 'eva4')).includes('Muy bien.me gusta, son 3.5 puntos'));
  assert.ok(!(await dice('eres un tonto', 'eva5')).includes('tonto'));
  let n = 0; bot.on('message', m => { if (m.iaCall) n++; }); bot.send({ ia: 'hola' });
  for (let i = 0; i < 12; i++) bot.send({ chat: '@bot hola ' + i, ch: 'nee', user: 'pesado' });
  await wait(1500); assert.equal(n, 6, 'una persona no puede pasar de 6 por minuto');
});

test('/discord: solo con la clave y solo a webhooks', async () => {
  const antes = log.length, manda = (url, body = { content: 'hola' }, secret = SECRET) => fetch(`http://127.0.0.1:${botPort}/discord`, { method: 'POST', body: JSON.stringify({ secret, url, body }) });
  assert.equal((await manda(`http://127.0.0.1:${sbPort}/webhook`, undefined, 'mala')).status, 403);
  for (const u of [`http://127.0.0.1:${sbPort}/otra`, 'http://169.254.169.254/', '', null]) assert.equal((await manda(u)).status, 400);
  assert.ok(!log.slice(antes).some(x => x.b.includes('hola')));
  assert.deepEqual(await (await manda(`http://127.0.0.1:${sbPort}/webhook`)).json(), { ok: true, status: 200 });
  assert.ok(log.slice(antes).some(x => x.b === '{"content":"hola"}'));
});

test('al apagarse guarda el XP que estaba esperando', async () => {
  const antes = db.nee.viewer_points.luna;
  bot.send({ chat: 'hola a todos', ch: 'nee', user: 'luna' });
  await wait(600);
  assert.equal(db.nee.viewer_points.luna, antes, 'el XP no debería guardarse todavía');
  const code = await new Promise(r => { bot.once('exit', r); bot.kill('SIGTERM'); });
  assert.equal(code, 0, bot.out.slice(-600));
  assert.ok(db.nee.viewer_points.luna > 0, 'se perdió el XP: ' + JSON.stringify(db.nee.viewer_points));
});
