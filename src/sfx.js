// Short success / failure sounds, made with the Web Audio API (no sound files to load).
let ctx = null;
const enabled = () => { try { return localStorage.getItem('bct.sfx') !== 'false' && localStorage.getItem('bct.volume') !== 'false'; } catch { return true; } };
export const sfxOn = enabled;
export function setSfx(on) { try { localStorage.setItem('bct.sfx', String(on)); } catch {} }

function tone(freq, start, dur, type = 'sine', vol = 0.18) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.02);
}
function ready() {
  if (!enabled()) return false;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  } catch { return false; }
}
/** Rising two-note chime. */
export function success() { if (ready()) { tone(784, 0, 0.16); tone(1175, 0.09, 0.26); } }
/** Low double buzz. */
export function failure() { if (ready()) { tone(196, 0, 0.14, 'square', 0.07); tone(147, 0.12, 0.22, 'square', 0.07); } }
