// ══════════════════════════════════════════
//  MISIONES Y LOGROS DE LOS VIEWERS
//  Tablas (misiones.sql): missions_config = ajustes de cada canal · viewer_missions = el avance de cada viewer.
//  El avance vive en memoria: se lee la primera vez que alguien hace algo y se guarda junto cada minuto y al apagar.
// ══════════════════════════════════════════
const { ACHIEVEMENTS, ACH_DESC, cleanConfig, dayKey, todayList, nameOf } = require('./misiones-base');
const SAME_STREAM_MS = 60 * 60 * 1000;  // si el directo se cae y vuelve en menos de una hora, es el mismo
const COUNTS_AFTER_MS = 10 * 60 * 1000; // un directo de prueba de 5 min no le rompe la racha a nadie
const MSG_GAP_MS = 5000;                // escribir muy seguido cuenta como un solo mensaje
const IDLE_MS = 3 * 60 * 60 * 1000;
const HEAD = { 'Content-Type': 'application/json' };

module.exports = function crearMisiones({ url, key, award, say, screen, isPro, usable, now = Date.now, log = console, loadDelay = 1200, sayDelay = 6000 }) {
  const chans = {};             // canal -> { cfg, st: { n, started_at, last_live }, saved }
  const mem = new Map();        // "canal:viewer" -> { d, name, dirty, ts, msgAt }
  const waiting = new Map();    // "canal:viewer" -> funciones que esperan a que se lea su avance
  const early = {};             // canal -> Map(viewer -> nombre): quién escribió antes de que el directo cuente
  const liveNow = {}, sayBuf = {}, screenAt = {};
  let offUntil = 0, warned = false, ready = false, loadTimer = null, flushing = null;

  async function db(table, method, qs, body, prefer = 'return=minimal') {
    const r = await fetch(`${url}/rest/v1/${table}?${qs}`, { method, headers: { ...HEAD, apikey: key, Authorization: `Bearer ${key}`, Prefer: prefer }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 404) {
      offUntil = now() + 60 * 60 * 1000; waiting.clear();
      if (!warned) { warned = true; log.warn('[misiones] faltan las tablas (misiones.sql): apagadas por ahora'); }
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return method === 'GET' ? r.json() : null;
  }
  const active = (ch) => ready && now() >= offUntil && !!chans[ch]?.cfg.on;

  // Ajustes de todos los canales (o de uno, cuando el dashboard avisa que cambió)
  async function reload(ch) {
    if (ch) offUntil = 0; else if (now() < offUntil) return;
    try {
      const rows = await db('missions_config', 'GET', (ch ? `channel=eq.${encodeURIComponent(ch)}&` : '') + 'select=channel,config,state');
      for (const r of rows) {
        const old = chans[r.channel];
        chans[r.channel] = { cfg: cleanConfig(r.config), st: old?.st || { n: 0, started_at: null, last_live: 0, ...(r.state || {}) }, saved: old?.saved || 0 };
      }
      ready = true;
    } catch (e) { if (now() >= offUntil) log.error('[misiones] ajustes:', e.message); }
  }

  // ── Avance de cada viewer ──
  const fresh = (d) => { d = d && typeof d === 'object' ? d : {}; return { p: {}, done: [], tot: {}, ach: {}, sn: 0, st: 0, ...d }; };
  function withViewer(ch, user, name, fn) {
    user = String(user || '').toLowerCase();
    if (!/^[a-z0-9_]{1,25}$/.test(user)) return;
    const k = ch + ':' + user, hit = mem.get(k);
    if (hit) { hit.ts = now(); if (name) hit.name = name; fn(hit, user); return; }
    if (!waiting.has(k)) { if (waiting.size > 5000) return; waiting.set(k, { name, fns: [] }); }
    const w = waiting.get(k); if (name) w.name = name;
    if (w.fns.length < 500) w.fns.push(fn);
    if (!loadTimer) loadTimer = setTimeout(load, loadDelay);
  }
  async function load() {
    loadTimer = null;
    const by = {};
    for (const k of waiting.keys()) { const [ch, u] = k.split(':'); (by[ch] = by[ch] || []).push(u); }
    let failed = false;
    for (const [ch, all] of Object.entries(by)) for (let i = 0; i < all.length; i += 100) {
      const users = all.slice(i, i + 100);
      try {
        const rows = await db('viewer_missions', 'GET', `channel=eq.${encodeURIComponent(ch)}&viewer=in.(${users.join(',')})&select=viewer,data`);
        const data = Object.fromEntries(rows.map(r => [r.viewer, r.data]));
        for (const u of users) {
          const k = ch + ':' + u, w = waiting.get(k); if (!w) continue;
          waiting.delete(k);
          const m = { d: fresh(data[u]), name: w.name || u, dirty: false, ts: now(), msgAt: 0 };
          mem.set(k, m);
          for (const f of w.fns) try { f(m, u); } catch (e) { log.error('[misiones]', e.message); }
        }
      } catch (e) { if (now() < offUntil) return; failed = true; }
    }
    if (failed && !loadTimer) loadTimer = setTimeout(load, 15000); // la base no respondió: lo que hicieron espera, no se pierde
  }
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      const list = [...mem].filter(([, m]) => m.dirty);
      for (let i = 0; i < list.length; i += 200) {
        const part = list.slice(i, i + 200);
        part.forEach(([, m]) => { m.dirty = false; });
        try { await db('viewer_missions', 'POST', 'on_conflict=channel,viewer', part.map(([k, m]) => { const [channel, viewer] = k.split(':'); return { channel, viewer, data: m.d, updated_at: new Date(now()).toISOString() }; }), 'resolution=merge-duplicates,return=minimal'); }
        catch (e) { part.forEach(([, m]) => { m.dirty = true; }); if (now() >= offUntil) log.error('[misiones] guardar:', e.message); break; }
      }
      for (const [k, m] of mem) if (!m.dirty && now() - m.ts > IDLE_MS) mem.delete(k);
    })().finally(() => { flushing = null; });
    return flushing;
  }

  // ── Avisos: en el chat se juntan los de unos segundos en un solo mensaje ──
  function tell(ch, text) {
    if (!chans[ch]?.cfg.say) return;
    if (sayBuf[ch]) { sayBuf[ch].push(text); return; }
    sayBuf[ch] = [text];
    setTimeout(() => {
      const all = sayBuf[ch]; delete sayBuf[ch];
      let out = '🏅 ', n = 0;
      for (const t of all) { if (out.length + t.length > 420) break; out += (n++ ? ' · ' : '') + t; }
      if (n < all.length) out += ` · y ${all.length - n} más`;
      say(ch, out);
    }, sayDelay);
  }
  function unlock(ch, user, m, type) {
    const have = type === 'streak' ? Math.max(m.d.st, m.d.tot.streak || 0) : m.d.tot[type] || 0;
    for (const a of ACHIEVEMENTS) {
      if (a.type !== type || have < a.goal || m.d.ach[a.id]) continue;
      m.d.ach[a.id] = now();
      tell(ch, `@${m.name} desbloqueó el logro ${a.icon} ${a.name}`);
      if (chans[ch].cfg.screen && now() - (screenAt[ch] || 0) > 15000) { screenAt[ch] = now(); screen(ch, { user: m.name, icon: a.icon, title: a.name, text: ACH_DESC[a.type].replace('{n}', a.goal.toLocaleString('es')) }); }
    }
  }
  function complete(ch, user, m, mission) {
    m.d.tot.done = (m.d.tot.done || 0) + 1;
    const coin = mission.reward ? award(ch, m.name, mission.reward) : '';
    tell(ch, `@${m.name} completó "${nameOf(mission)}"${mission.reward ? ` (+${mission.reward} ${coin || 'puntos'})` : ''}`);
    unlock(ch, user, m, 'done');
  }
  const list = (ch, day) => todayList(chans[ch].cfg, isPro(ch), day, (t) => usable(ch, t));
  function newDay(m) { const day = dayKey(now()); if (m.d.day !== day) { m.d.day = day; m.d.p = {}; m.d.done = []; } return day; }

  // Algo que cuenta: un mensaje, una jugada, un duelo ganado…
  function event(ch, type, user, name, n = 1) {
    if (!active(ch)) return;
    withViewer(ch, user, name, (m, u) => {
      if (!chans[ch]?.cfg.on) return;
      if (type === 'msg') { if (now() - m.msgAt < MSG_GAP_MS) return; m.msgAt = now(); }
      const day = newDay(m), d = m.d;
      d.tot[type] = (d.tot[type] || 0) + n; m.dirty = true;
      for (const x of list(ch, day)) {
        if (x.type !== type || d.done.includes(x.id)) continue;
        d.p[x.id] = (d.p[x.id] || 0) + n;
        if (d.p[x.id] >= x.goal) { d.done.push(x.id); complete(ch, u, m, x); }
      }
      unlock(ch, u, m, type);
    });
  }

  // ── Racha de streams: basta con escribir algo durante el directo ──
  function attend(ch, user, name) {
    const n = chans[ch].st.n;
    withViewer(ch, user, name, (m, u) => {
      const d = m.d; if (!chans[ch]?.cfg.on || d.sn >= n) return;
      d.st = d.sn === n - 1 && d.sn > 0 ? d.st + 1 : 1; d.sn = n; m.dirty = true;
      d.tot.streak = Math.max(d.tot.streak || 0, d.st);
      for (const x of list(ch, newDay(m))) if (x.type === 'streak' && d.st % x.goal === 0) complete(ch, u, m, x);
      unlock(ch, u, m, 'streak');
    });
  }
  const counted = (ch) => !!liveNow[ch] && chans[ch].st.started_at === liveNow[ch];
  function seen(ch, user, name) {
    if (!active(ch)) return;
    if (counted(ch)) { const m = mem.get(ch + ':' + user); if (!m || m.d.sn < chans[ch].st.n) attend(ch, user, name); return; }
    const e = early[ch] || (early[ch] = new Map()); if (e.size < 5000) e.set(user, name);
  }
  // Cada minuto, con lo que respondió Twitch (checked = canales que sí contestó)
  async function live(liveByChannel, checked) {
    if (!ready) await reload();
    for (const ch of checked) {
      if (!active(ch)) continue;
      const s = liveByChannel[ch], c = chans[ch], st = c.st;
      if (!s) { liveNow[ch] = null; delete early[ch]; continue; }
      let save = false;
      if (s.started_at !== st.started_at) {
        if (st.started_at && now() - st.last_live < SAME_STREAM_MS) { st.started_at = s.started_at; save = true; }
        else if (now() - Date.parse(s.started_at) >= COUNTS_AFTER_MS) { st.started_at = s.started_at; st.n++; save = true; }
        else { liveNow[ch] = s.started_at; continue; }
      }
      liveNow[ch] = s.started_at; st.last_live = now();
      if (early[ch]) { const e = early[ch]; delete early[ch]; for (const [u, name] of e) attend(ch, u, name); }
      if (save || now() - c.saved > 10 * 60 * 1000) {
        c.saved = now();
        try { await db('missions_config', 'PATCH', `channel=eq.${encodeURIComponent(ch)}`, { state: st }); } catch (e) { c.saved = 0; log.error('[misiones] estado:', e.message); }
      }
    }
  }

  // Lo que ven !misiones y la página del viewer
  function view(ch, user) {
    if (!active(ch)) return Promise.resolve({ on: false });
    const build = (m) => {
      const d = m ? m.d : fresh(), day = m ? newDay(m) : dayKey(now());
      const missed = d.sn < chans[ch].st.n - (counted(ch) ? 1 : 0), streak = missed ? 0 : d.st; // se saltó un stream: la racha ya se rompió
      return { on: true, streak, day,
        missions: list(ch, day).map(x => {
          const isS = x.type === 'streak', mod = streak % x.goal, today = isS && counted(ch) && d.sn === chans[ch].st.n;
          const have = isS ? (mod === 0 && streak > 0 && today ? x.goal : mod) : Math.min(x.goal, d.p[x.id] || 0);
          return { type: x.type, name: nameOf(x), goal: x.goal, reward: x.reward, have, done: isS ? have === x.goal : d.done.includes(x.id) };
        }),
        achievements: ACHIEVEMENTS.map(a => ({ id: a.id, icon: a.icon, name: a.name, text: ACH_DESC[a.type].replace('{n}', a.goal), goal: a.goal, have: Math.min(a.goal, d.tot[a.type] || 0), got: d.ach[a.id] || null })),
        completed: d.tot.done || 0 };
    };
    if (!user) return Promise.resolve(build(null));
    return new Promise((res) => { const t = setTimeout(() => res({ on: true, wait: true }), 5000); withViewer(ch, user, null, (m) => { clearTimeout(t); res(build(m)); }); });
  }

  return { reload, event, seen, live, view, flush, active, _mem: mem, _chans: chans };
};
