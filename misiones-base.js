// ══════════════════════════════════════════
//  MISIONES Y LOGROS: lo que comparten el bot y la página.
//  El mismo archivo está en los dos repos (muffet-bot y muffet-dashboard): si cambias uno, cambia el otro.
// ══════════════════════════════════════════
// Qué se puede contar. pro: usa un comando que solo existe en Pro.
const TYPES = {
  msg:   { icon: '💬', name: 'Escribe {n} mensajes',            label: 'Mensajes en el chat', max: 1000 },
  play:  { icon: '🎰', name: 'Juega {n} veces a slots o apostar', label: 'Jugar a !slots o !apostar', max: 100 },
  win:   { icon: '🍀', name: 'Gana {n} veces en slots o apostar', label: 'Ganar en !slots o !apostar', max: 50 },
  duel:  { icon: '⚔️', name: 'Gana {n} duelos',                 label: 'Ganar duelos (!duelo)', max: 50, pro: true },
  guess: { icon: '🧩', name: 'Acierta {n} veces en los mini juegos', label: 'Acertar en Emoji Game, Pokédle o DBDle', max: 50 },
  streak:{ icon: '🔥', name: 'Ven a {n} streams seguidos',      label: 'Venir a streams seguidos', max: 50 },
};
// Plan gratis: estas tres, fijas
const FREE_LIST = [
  { id: 'g-msg', type: 'msg', goal: 30, reward: 50 },
  { id: 'g-play', type: 'play', goal: 3, reward: 50 },
  { id: 'g-streak', type: 'streak', goal: 5, reward: 500 },
];
const MAX_LIST = 12, MAX_REWARD = 100000;

// Logros: se ganan una vez y se quedan para siempre. No dan puntos.
const ACHIEVEMENTS = [
  { id: 'msg1', type: 'msg', goal: 100, icon: '🗣️', name: 'Rompehielos' },
  { id: 'msg2', type: 'msg', goal: 1000, icon: '📣', name: 'No se calla' },
  { id: 'msg3', type: 'msg', goal: 10000, icon: '👑', name: 'Dueño del chat' },
  { id: 'streak1', type: 'streak', goal: 3, icon: '🌱', name: 'Volvió' },
  { id: 'streak2', type: 'streak', goal: 10, icon: '🔥', name: 'No falla' },
  { id: 'streak3', type: 'streak', goal: 30, icon: '🏠', name: 'Vive aquí' },
  { id: 'play1', type: 'play', goal: 25, icon: '🎲', name: 'Con suerte o sin ella' },
  { id: 'win1', type: 'win', goal: 50, icon: '🍀', name: 'Suertudo' },
  { id: 'duel1', type: 'duel', goal: 10, icon: '⚔️', name: 'Buscapleitos' },
  { id: 'duel2', type: 'duel', goal: 50, icon: '🛡️', name: 'Rey del duelo' },
  { id: 'guess1', type: 'guess', goal: 10, icon: '🧩', name: 'Cerebrito' },
  { id: 'guess2', type: 'guess', goal: 50, icon: '🧠', name: 'Se las sabe todas' },
  { id: 'done1', type: 'done', goal: 10, icon: '🏅', name: 'Cumplidor' },
  { id: 'done2', type: 'done', goal: 100, icon: '🏆', name: 'Leyenda' },
];
const ACH_DESC = { msg: 'Escribe {n} mensajes', play: 'Juega {n} veces a slots o apostar', win: 'Gana {n} veces en slots o apostar', duel: 'Gana {n} duelos',
  guess: 'Acierta {n} veces en los mini juegos', streak: 'Ven a {n} streams seguidos', done: 'Completa {n} misiones' };

const int = (v, min, max, def) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && v !== null && v !== '' ? Math.min(max, Math.max(min, n)) : def; };
const nameOf = (m) => m.title || TYPES[m.type].name.replace('{n}', m.goal).replace(/^(.*) 1 (mensajes|veces|duelos)/, (_, a, w) => `${a} 1 ${{ mensajes: 'mensaje', veces: 'vez', duelos: 'duelo' }[w]}`);

function cleanConfig(c) {
  c = c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  const ids = new Set(), list = [];
  for (const m of Array.isArray(c.list) ? c.list : []) {
    if (list.length >= MAX_LIST || !m || !Object.hasOwn(TYPES, m.type)) continue;
    let id = String(m.id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 20);
    if (!id || ids.has(id)) id = 'm' + Math.random().toString(36).slice(2, 10);
    ids.add(id);
    list.push({ id, type: m.type, goal: int(m.goal, m.type === 'streak' ? 2 : 1, TYPES[m.type].max, 3), reward: int(m.reward, 0, MAX_REWARD, 50),
      title: String(m.title || '').replace(/[\r\n<>]+/g, ' ').trim().slice(0, 60) });
  }
  return { on: c.on === true, say: c.say !== false, screen: c.screen !== false, per_day: int(c.per_day, 1, 6, 3), list };
}

// El día cambia a las 6 AM (hora RD), para que un directo de noche no reinicie las misiones a la mitad
const dayKey = (ms) => new Date(ms - 10 * 3600000).toISOString().slice(0, 10);
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); return (h ^ (h >>> 13)) >>> 0; };
// Las misiones de hoy: si hay más de las que caben por día, cada día salen unas distintas. Las de racha están siempre.
function todayList(cfg, pro, day, usable = () => true) {
  const all = (pro && cfg.list.length ? cfg.list : FREE_LIST).filter(m => usable(m.type));
  const daily = all.filter(m => m.type !== 'streak');
  const pick = daily.length > cfg.per_day && pro ? new Set([...daily].sort((a, b) => hash(day + a.id) - hash(day + b.id)).slice(0, cfg.per_day).map(m => m.id)) : null;
  return all.filter(m => m.type === 'streak' || !pick || pick.has(m.id));
}

module.exports = { TYPES, FREE_LIST, ACHIEVEMENTS, ACH_DESC, MAX_LIST, cleanConfig, dayKey, todayList, nameOf };
