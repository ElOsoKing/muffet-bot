// ══════════════════════════════════════════
//  CLIPS AUTOMÁTICOS: ajustes. El mismo archivo está en los dos repos (muffet-bot y muffet-dashboard): si cambias uno, cambia el otro.
//  Se guardan en streamers.feature_flags.clips
// ══════════════════════════════════════════
const NIVELES = ['poco', 'normal', 'mucho'], DURACIONES = [15, 30, 45, 60], TOPE = 20, GRATIS = 1; // clips por stream
function cleanConfig(c) {
  c = c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  const n = (v, min, max, def) => { v = Math.round(Number(v)); return Number.isFinite(v) && v >= min ? Math.min(max, v) : def; };
  return {
    on: c.on === true, chat: c.chat !== false, level: NIVELES.includes(c.level) ? c.level : 'normal',
    gift: c.gift !== false, gift_min: n(c.gift_min, 1, 100, 5), raid: c.raid === true,
    dur: DURACIONES.includes(Number(c.dur)) ? Number(c.dur) : 30, max: n(c.max, 1, TOPE, 8), say: c.say !== false,
  };
}
module.exports = { cleanConfig, NIVELES, DURACIONES, TOPE, GRATIS };
