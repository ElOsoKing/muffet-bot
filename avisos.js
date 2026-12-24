// ══════════════════════════════════════════
//  AVISOS DE FALLAS a un canal privado de Discord (webhook en la variable DISCORD_ALERT_WEBHOOK).
//  El mismo archivo está en los dos repos (muffet-bot y muffet-dashboard): si cambias uno, cambia el otro.
//   - fallo(clave, …): algo falló. Solo avisa si sigue fallando (min veces y durante al menos ms), y una vez cada 6 h.
//   - ok(clave): volvió a funcionar. Si se había avisado, manda "arreglado".
//  Sin la variable no hace nada.
// ══════════════════════════════════════════
const REMIND_MS = 6 * 60 * 60 * 1000, MAX_PER_HOUR = 12;

// Nunca mandar claves: se tapan los tokens, correos y lo que va después de ? en los enlaces
function limpio(t) {
  return String(t || '').replace(/(https?:\/\/[^\s?]+)\?\S*/g, '$1').replace(/oauth:\S+/gi, '***').replace(/(bearer|token|key|secret)(["'=:\s]+)\S+/gi, '$1$2***')
    .replace(/[\w.+-]+@[\w-]+\.\w+/g, '***').replace(/eyJ[\w.-]{20,}/g, '***').replace(/\b[A-Za-z0-9_-]{28,}\b/g, '***').replace(/@/g, '@\u200b').slice(0, 500);
}

module.exports = function crearAvisos({ webhook, app, send, now = Date.now, log = console }) {
  const st = new Map(); // clave -> { first, n, told, title }
  let sent = [];
  async function post(emoji, title, detail, color) {
    const t = now(); sent = sent.filter(x => t - x < 3600000);
    if (sent.length >= MAX_PER_HOUR) return false;
    sent.push(t);
    const embed = { title: `${emoji} ${limpio(title)}`.slice(0, 250), description: limpio(detail) || undefined, color, footer: { text: app }, timestamp: new Date(t).toISOString() };
    try {
      if (send) return await send(embed);
      if (!webhook) return false;
      const r = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ username: 'SilklyBot · Avisos', embeds: [embed], allowed_mentions: { parse: [] } }) });
      if (!r.ok) log.error(`[avisos] Discord respondió ${r.status}`);
      return r.ok;
    } catch (e) { log.error('[avisos]', limpio(e.message)); return false; }
  }
  const on = !!(webhook || send);
  function fallo(clave, title, detail, { min = 1, ms = 0 } = {}) {
    if (!on) return;
    const t = now();
    let s = st.get(clave);
    if (!s) { if (st.size > 500) st.delete(st.keys().next().value); st.set(clave, s = { first: t, n: 0, told: 0, title }); }
    s.n++; s.title = title;
    if (s.n < min || t - s.first < ms || (s.told && t - s.told < REMIND_MS)) return;
    const again = !!s.told;
    s.told = t;
    post('🔴', again ? `Sigue fallando: ${title}` : title, detail, 0xe0455a);
  }
  function ok(clave) {
    const s = st.get(clave); if (!s) return;
    st.delete(clave);
    if (s.told) post('🟢', `Arreglado: ${s.title}`, `Estuvo fallando unos ${Math.max(1, Math.round((now() - s.first) / 60000))} min.`, 0x3ecf8e);
  }
  // Revisa una dirección cada minuto: 3 fallas seguidas = caído (una actualización normal tarda menos)
  function vigilar(clave, url, title, detail) {
    if (!on) return null;
    const t = setInterval(async () => {
      let why = '';
      try { const r = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'manual' }); if (r.status >= 500 || r.status === 404) why = `Respondió ${r.status}`; r.body?.cancel?.().catch?.(() => {}); } catch (e) { why = e.message; }
      if (why) fallo(clave, title, `${detail}\n${why}`, { min: 3 }); else ok(clave);
    }, 60000);
    t.unref?.();
    return t;
  }
  // Mira cada respuesta de Supabase (se llama desde el fetch de cada app). 402 = se pasó el límite del plan.
  function base(status, err) {
    if (err || status >= 500 || status === 402 || status === 429) {
      fallo('supabase', status === 402 ? 'Supabase bloqueó el proyecto por el límite del plan' : 'Supabase no responde',
        `Los puntos y cambios se guardan en memoria mientras vuelve.\n${status ? 'Error ' + status : limpio(err)}`, { min: 5, ms: 60000 });
    } else ok('supabase');
  }
  const probar = () => post('✅', 'Los avisos funcionan', 'Aquí te voy a escribir si algo se rompe.', 0x8b5cf6);
  return { on, fallo, ok, vigilar, base, probar };
};
module.exports.limpio = limpio;
