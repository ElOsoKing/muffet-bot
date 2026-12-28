// ══════════════════════════════════════════
//  RESUMEN DEL STREAM
//  Mientras un canal está en vivo se juntan aquí sus números (espectadores, chat, seguidores, subs, bits, raids).
//  Se guardan en Supabase (tabla stream_summaries) cada 5 min y al apagar el bot, así un reinicio no los borra.
//  Al terminar el directo la fila queda cerrada y el dashboard la muestra (allí se agregan propinas y clips).
// ══════════════════════════════════════════
const GAP_MS = 10 * 60 * 1000;      // si el directo se cae y vuelve antes de 10 min, es el mismo stream
const SAVE_MS = 5 * 60 * 1000;
const MIN_MINUTES = 10;             // directos más cortos (pruebas) no dejan resumen
const KEEP_DAYS = 180;
const MAX_CHATTERS = 3000, MAX_NAMES = 100, MAX_LINE = 200;

module.exports = function crearResumen({ url, key, log = console, now = Date.now }) {
  const live = {};                  // canal -> sesión en curso
  let loaded = false, offUntil = 0, warned = false;
  let waiting = [];                 // lo que llega antes de haber leído las sesiones guardadas

  async function db(method, qs, body, prefer = 'return=minimal') {
    const r = await fetch(`${url}/rest/v1/stream_summaries?${qs}`, { method,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: prefer }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 404) { // la tabla todavía no existe: se vuelve a mirar en una hora
      offUntil = now() + 60 * 60 * 1000; waiting = [];
      if (!warned) { warned = true; log.warn('[resumen] falta la tabla stream_summaries (resumen.sql): sin resúmenes por ahora'); }
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return method === 'GET' ? r.json() : null;
  }

  const nueva = (stream) => ({ started_at: stream.started_at, last_seen: Date.parse(stream.started_at), title: '', games: {}, peak: 0, sum: 0, n: 0, line: [],
    chat: {}, msgs: 0, first: 0, follows: [], nfollows: 0, subs: 0, resubs: 0, gifts: 0, bits: 0, raids: [], supporters: {}, clips: [], from: 0, saved: 0 });

  // Lo que ve el dashboard (sin la lista completa de quién escribió)
  function publico(ch, s) {
    const chatters = Object.entries(s.chat).filter(([u]) => u !== ch);
    return {
      title: s.title, mins: Math.max(0, Math.round((s.last_seen - Date.parse(s.started_at)) / 60000)), from: s.from,
      games: Object.entries(s.games).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, m]) => ({ name, mins: Math.round(m) })),
      avg: s.n ? Math.round(s.sum / s.n) : 0, peak: s.peak, line: s.line,
      msgs: s.msgs, chatters: chatters.length, first: s.first,
      top_chat: chatters.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([user, count]) => ({ user, count })),
      follows: s.nfollows, follow_names: s.follows, subs: s.subs, resubs: s.resubs, gifts: s.gifts, bits: s.bits,
      supporters: Object.entries(s.supporters).map(([user, v]) => ({ user, ...v })).slice(0, 30), raids: s.raids,
      clips: s.clips || [], ...(s.clip_error ? { clip_error: s.clip_error } : {}), // los que hizo el bot solo (clips.js)
    };
  }

  async function load() {
    const rows = await db('GET', 'ended_at=is.null&select=channel,started_at,state');
    for (const r of rows) if (r.state?.started_at && !live[r.channel]) live[r.channel] = { ...nueva(r.state), ...r.state };
    loaded = true;
    const w = waiting; waiting = [];
    for (const f of w) f();
  }

  const fila = (ch, s, ended) => ({ channel: ch, started_at: s.started_at, ended_at: ended ? new Date(s.last_seen).toISOString() : null, data: publico(ch, s), state: ended ? null : s });
  async function save(ch, s, ended = false) {
    await db('POST', 'on_conflict=channel,started_at', fila(ch, s, ended), 'resolution=merge-duplicates,return=minimal');
    s.saved = now();
  }
  async function close(ch) {
    const s = live[ch];
    if (publico(ch, s).mins < MIN_MINUTES) await db('DELETE', `channel=eq.${ch}&started_at=eq.${encodeURIComponent(s.started_at)}`);
    else {
      await save(ch, s, true);
      log.log(`[resumen] #${ch}: stream terminado, resumen guardado`);
      db('DELETE', `channel=eq.${ch}&started_at=lt.${encodeURIComponent(new Date(now() - KEEP_DAYS * 86400000).toISOString())}`).catch(() => {});
    }
    delete live[ch]; // solo si se pudo guardar: si no, se reintenta en la próxima vuelta
  }

  // Cada minuto, con lo que respondió Twitch. checked = canales que Twitch sí contestó (un error no cuenta como "apagado").
  async function tick(liveByChannel, checked) {
    if (now() < offUntil) return;
    try { if (!loaded) await load(); } catch (e) { return; }
    for (const ch of checked) {
      const stream = liveByChannel[ch];
      try {
        let s = live[ch];
        if (s && now() - s.last_seen > GAP_MS && (!stream || stream.started_at !== s.started_at)) { await close(ch); s = null; }
        if (!stream) continue;
        if (!s) {
          s = live[ch] = nueva(stream);
          const late = Math.round((now() - s.last_seen) / 60000);
          if (late > 5) s.from = late; // el bot llegó con el directo empezado
          s.last_seen = now();
        }
        const mins = Math.min((now() - s.last_seen) / 60000, GAP_MS / 60000) || 0;
        const game = stream.game_name || 'Sin categoría', v = Number(stream.viewer_count) || 0;
        s.games[game] = (s.games[game] || 0) + mins;
        s.title = String(stream.title || '').slice(0, 140);
        s.peak = Math.max(s.peak, v); s.sum += v; s.n++;
        const at = Math.round((now() - Date.parse(s.started_at)) / 60000), last = s.line[s.line.length - 1];
        if (!last || at - last[0] >= 5) s.line.push([at, v]);
        if (s.line.length > MAX_LINE) s.line = s.line.filter((_, i) => i % 2 === 0);
        s.last_seen = now();
        if (now() - s.saved >= SAVE_MS) await save(ch, s);
      } catch (e) { if (now() < offUntil) return; log.error(`[resumen] #${ch}:`, e.message); }
    }
  }

  const when = (f) => { if (loaded) f(); else if (now() >= offUntil && waiting.length < 5000) waiting.push(f); };

  function chat(ch, user, isFirst) {
    when(() => {
      const s = live[ch]; if (!s) return;
      user = String(user || '').toLowerCase(); if (!user) return;
      s.msgs++;
      if (isFirst) s.first++;
      if (Object.hasOwn(s.chat, user)) s.chat[user]++;
      else if (Object.keys(s.chat).length < MAX_CHATTERS) s.chat[user] = 1;
    });
  }
  function follow(ch, user) {
    when(() => {
      const s = live[ch]; if (!s || !user || s.follows.includes(user)) return;
      s.nfollows++;
      if (s.follows.length < MAX_NAMES) s.follows.push(String(user).slice(0, 30));
    });
  }
  function event(ch, d) {
    when(() => {
      const s = live[ch]; if (!s) return;
      const user = String(d.user || 'Anónimo').slice(0, 30), n = parseInt(d.count) || 1, bits = parseInt(d.amount) || 0;
      if (d.event === 'raid') { if (s.raids.length < 20) s.raids.push({ user, viewers: parseInt(d.viewers) || 0 }); return; }
      const add = (k, v) => { const p = Object.hasOwn(s.supporters, user) ? s.supporters[user] : (s.supporters[user] = {}); p[k] = (p[k] || 0) + v; };
      if (d.event === 'sub') { s.subs++; add('subs', 1); }
      else if (d.event === 'resub') { s.resubs++; add('subs', 1); }
      else if (d.event === 'gift') { s.gifts += n; add('gifts', n); }
      else if (d.event === 'bits') { s.bits += bits; add('bits', bits); }
    });
  }
  const saveAll = () => Promise.allSettled(now() < offUntil ? [] : Object.entries(live).map(([ch, s]) => save(ch, s)));

  // El stream que está pasando ahora mismo (null si no está en vivo)
  const actual = (ch) => live[ch] && now() - live[ch].last_seen < 4 * 60 * 1000 ? live[ch] : null;
  return { tick, chat, follow, event, saveAll, actual, _live: live };
};
