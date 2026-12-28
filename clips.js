// ══════════════════════════════════════════
//  CLIPS AUTOMÁTICOS. Decide cuándo pasó algo bueno y le pide el clip a Twitch con la cuenta del streamer.
//   - Chat loco: compara los últimos 20 s con lo normal de ESE chat, y pide varias personas distintas (uno solo no lo dispara).
//   - Regalos de subs y raids: espera un poco, para que en el clip salga la reacción.
//  Twitch guarda lo que pasó justo ANTES de pedirlo. Los clips quedan en el resumen del stream (resumen.js), que recuerda
//  cuántos van aunque el bot se reinicie.
// ══════════════════════════════════════════
const { cleanConfig, GRATIS } = require('./clips-base');
const PASO = 5000, VENTANA = 4, HISTORIA = 60;         // tramos de 5 s: los últimos 4 (20 s) contra los 5 minutos de antes
const CALENTAR = 24;                                    // 2 minutos escuchando antes de decidir nada
const DESCANSO = 5 * 60 * 1000, DESCANSO_FALLA = 10 * 60 * 1000, TRAS_RAID = 2 * 60 * 1000, TRAS_MANUAL = 60 * 1000;
const POR_PERSONA = 3;                                  // cuántos mensajes de la misma persona cuentan en la ventana
const NIVEL = { poco: { veces: 5, min: 15, gente: 5, piso: 2.6 }, normal: { veces: 4, min: 12, gente: 4, piso: 2.4 }, mucho: { veces: 3, min: 9, gente: 3, piso: 2 } };
const ESPERA = { chat: 1500, gift: 12000, raid: 15000 };

// Con el chat lento hace falta un salto grande; con el chat rápido un salto más chico ya es mucho
function umbral(normal, nivel) {
  const L = NIVEL[nivel] || NIVEL.normal;
  return Math.max(L.min, normal * Math.max(L.piso, 1 + (L.veces - 1) / (1 + normal / 20)));
}

module.exports = function crearClips({ config, isPro, live, busy = () => false, token, say, clientId = '', now = Date.now, log = console, sleep = (ms) => new Promise(r => setTimeout(r, ms)), http = fetch }) {
  const st = {}; // canal -> { stream, desde, tramos: [{ i, u: { usuario: n } }], hasta (descanso), chatHasta (descanso solo del chat), haciendo }

  function estado(ch) {
    const s = live(ch); if (!s) { delete st[ch]; return null; }
    if (!st[ch] || st[ch].stream !== s.started_at) st[ch] = { stream: s.started_at, desde: Math.floor(now() / PASO), tramos: [], hasta: 0, chatHasta: 0, visto: 0, haciendo: false };
    return st[ch];
  }
  const cuantos = (tramos) => { const u = {}; for (const t of tramos) for (const [k, n] of Object.entries(t.u)) u[k] = (u[k] || 0) + n; return u; };
  const suma = (u) => Object.values(u).reduce((a, n) => a + Math.min(n, POR_PERSONA), 0);

  function chat(ch, user, text) {
    const cfg = cleanConfig(config(ch)); if (!cfg.on || !cfg.chat) return;
    const e = estado(ch); if (!e) return;
    text = String(text || '').trim();
    if (!text || text.startsWith('!') || /^\d{1,3}$/.test(text)) return; // comandos y votos de encuestas no cuentan
    if (busy(ch)) return; // hay un mini juego: todos escriben para adivinar
    const i = Math.floor(now() / PASO);
    let t = e.tramos[e.tramos.length - 1];
    if (!t || t.i !== i) { e.tramos.push(t = { i, u: {} }); while (e.tramos[0].i < i - HISTORIA - VENTANA) e.tramos.shift(); }
    t.u[user] = (t.u[user] || 0) + 1;
    if (e.haciendo || now() < Math.max(e.hasta, e.chatHasta) || i - e.desde < CALENTAR) return;
    if (Object.keys(t.u).length > 40 && now() - e.visto < 500) return; // con muchísima gente escribiendo basta mirar dos veces por segundo
    e.visto = now();
    const cerca = cuantos(e.tramos.filter(x => x.i > i - VENTANA)), n = suma(cerca);
    if (Object.keys(cerca).length < NIVEL[cfg.level].gente) return;
    // Lo normal: promedio de las ventanas de 20 s anteriores (sin la actual)
    const antes = e.tramos.filter(x => x.i <= i - VENTANA), largo = Math.min(HISTORIA, i - VENTANA - e.desde + 1);
    const grupos = {}; for (const x of antes) (grupos[Math.floor((i - VENTANA - x.i) / VENTANA)] ||= []).push(x);
    const normal = Object.values(grupos).reduce((a, g) => a + suma(cuantos(g)), 0) / Math.max(1, largo / VENTANA);
    if (n >= umbral(normal, cfg.level)) hacer(ch, 'chat', { n: Object.values(cerca).reduce((a, b) => a + b, 0) });
  }
  function event(ch, d) {
    const cfg = cleanConfig(config(ch)); if (!cfg.on) return;
    const e = estado(ch); if (!e) return;
    if (d.event === 'raid') {
      if (cfg.raid) hacer(ch, 'raid', { user: d.user, n: parseInt(d.viewers) || 0 });
      e.chatHasta = now() + TRAS_RAID; // los saludos de una raid no son un chat loco
    } else if (d.event === 'gift' && cfg.gift && (parseInt(d.count) || 1) >= cfg.gift_min) hacer(ch, 'gift', { user: d.user, n: parseInt(d.count) || 1 });
  }
  // Alguien ya hizo un clip con !clip: no repetir el mismo momento
  function manual(ch) { const e = estado(ch); if (e) e.hasta = Math.max(e.hasta, now() + TRAS_MANUAL); }

  const TITULO = { chat: () => 'El chat se volvió loco', gift: (d) => `¡${d.n} subs de regalo!`, raid: (d) => `¡Raid de ${d.n}!` };
  async function hacer(ch, why, d) {
    const cfg = cleanConfig(config(ch)), e = estado(ch), s = live(ch);
    if (!e || !s || e.haciendo || now() < e.hasta) return null;
    const clips = s.clips || (s.clips = []), max = isPro(ch) ? cfg.max : Math.min(cfg.max, GRATIS);
    if (clips.length >= max) return null;
    e.haciendo = true;
    try {
      await sleep(ESPERA[why]);
      const { token: tk, twitchId } = await token(ch) || {};
      if (!tk) throw Object.assign(new Error('sin permiso de Twitch'), { falta: 'permiso' });
      const H = { Authorization: `Bearer ${tk}`, 'Client-Id': clientId };
      const pide = (title) => http(`https://api.twitch.tv/helix/clips?${new URLSearchParams({ broadcaster_id: twitchId, duration: String(cfg.dur), ...(title ? { title } : {}) })}`, { method: 'POST', headers: H, signal: AbortSignal.timeout(15000) });
      const at = Math.max(0, Math.round((now() - Date.parse(s.started_at)) / 60000));
      let r = await pide(`${TITULO[why](d)}${s.title ? ' · ' + s.title : ''}`.slice(0, 100));
      if (r.status === 400) r = await pide(''); // Twitch no aceptó el título: se pide sin él
      const id = r.ok ? (await r.json()).data?.[0]?.id : null;
      if (!id) throw Object.assign(new Error(`HTTP ${r.status}`), { falta: r.status === 401 ? 'permiso' : r.status === 403 ? 'apagados' : '' });
      // El clip tarda unos segundos en existir. Si en un minuto no aparece, es que no salió
      let c = null;
      for (let k = 0; k < 12 && !c; k++) {
        await sleep(5000);
        const g = await http(`https://api.twitch.tv/helix/clips?id=${encodeURIComponent(id)}`, { headers: H, signal: AbortSignal.timeout(10000) }).catch(() => null);
        c = g?.ok ? (await g.json().catch(() => null))?.data?.[0] || null : null;
      }
      if (!c) throw new Error('Twitch no terminó el clip');
      clips.push({ id, url: c.url, thumb: c.thumbnail_url || '', at, why, n: d.n, ...(d.user ? { user: String(d.user).slice(0, 30) } : {}) });
      delete s.clip_error;
      log.log(`[clips] #${ch}: clip hecho (${why}, ${clips.length} de ${max})`);
      if (cfg.say) say(ch, why === 'gift' ? `¡Esos regalos quedaron grabados! ${c.url} 🕷️` : why === 'raid' ? `¡La raid quedó grabada! ${c.url} 🕷️` : `¡Eso quedó grabado! ${c.url} 🕷️`);
      e.hasta = now() + DESCANSO;
      return id;
    } catch (err) {
      e.hasta = now() + DESCANSO_FALLA; // no insistir: se vuelve a intentar con el próximo buen momento
      if (err.falta) s.clip_error = err.falta;
      log.error(`[clips] #${ch}: no salió (${err.message})`);
      return null;
    } finally { e.haciendo = false; }
  }
  return { chat, event, manual, _st: st };
};
module.exports.umbral = umbral;
