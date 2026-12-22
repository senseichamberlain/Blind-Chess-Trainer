// Turns chess notation into words and reads it aloud.
// Voices: Microsoft Ava in Edge (free, built into the browser), Azure Ava through
// this site's /api/tts function (any browser), or any voice the browser offers.

const PIECE = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' };
const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const square = sq => `${sq[0].toUpperCase()} ${NUM[+sq[1]]}`;

/** "Nf6" -> "Knight to F six", "e4" -> "Pawn to E four", "Bxe5+" -> "Bishop takes E five, check". */
export function sanToWords(san) {
  if (!san) return '';
  let s = san.replace(/[!?]+$/, '');
  let suffix = '';
  if (s.endsWith('#')) { suffix = ', checkmate'; s = s.slice(0, -1); }
  else if (s.endsWith('+')) { suffix = ', check'; s = s.slice(0, -1); }
  if (/^O-O-O/.test(s)) return 'Castles queenside' + suffix;
  if (/^O-O/.test(s)) return 'Castles kingside' + suffix;
  let promo = '';
  const pm = s.match(/=([QRBN])$/);
  if (pm) { promo = `, promotes to ${PIECE[pm[1]]}`; s = s.slice(0, -2); }
  const piece = PIECE[s[0]] ? PIECE[s[0]] : 'Pawn';
  const body = PIECE[s[0]] ? s.slice(1) : s;
  const to = body.slice(-2);
  const capture = body.includes('x');
  const from = body.slice(0, -2).replace('x', '');
  // Disambiguation (e.g. Nbd2, R1e2) or the pawn's file on a capture (exd5).
  const fromWords = from ? ' ' + from.split('').map(c => (/[a-h]/.test(c) ? c.toUpperCase() : NUM[+c])).join(' ') : '';
  return `${piece}${fromWords} ${capture ? 'takes' : 'to'} ${square(to)}${promo}${suffix}`;
}
export const squareWords = sq => square(sq);

/* ---------- Settings ---------- */
const KEY = 'bct.voice';
const defaults = { mode: 'auto', browserVoice: '', rate: 1 };
export function getVoiceSettings() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...defaults }; }
}
export function setVoiceSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }

/* ---------- Browser voices ---------- */
const hasSynth = 'speechSynthesis' in window;
export const browserVoices = () => (hasSynth ? speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)) : []);
const edgeAva = () => browserVoices().find(v => /Ava/i.test(v.name) && /Microsoft/i.test(v.name) && /Online|Natural/i.test(v.name));
function pickBrowserVoice(name) {
  const vs = browserVoices();
  return (name && vs.find(v => v.name === name)) || edgeAva()
    || vs.find(v => /^en[-_]US/i.test(v.lang) && /Natural|Online|Google/i.test(v.name))
    || vs.find(v => /^en[-_]US/i.test(v.lang)) || vs[0] || null;
}
export function onVoicesChanged(fn) { if (hasSynth) speechSynthesis.addEventListener?.('voiceschanged', fn); }

function speakBrowser(text, s) {
  if (!hasSynth) return false;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickBrowserVoice(s.browserVoice);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
    u.rate = 0.95 * s.rate;
    speechSynthesis.speak(u);
    return true;
  } catch { return false; }
}

/* ---------- Azure Ava (through /api/tts on this site) ---------- */
let audio = null, azureDown = false;
const clips = new Map();
async function speakAzure(text, s) {
  if (azureDown) return false;
  try {
    let url = clips.get(text);
    if (!url) {
      const r = await fetch(`/api/tts?text=${encodeURIComponent(text)}`);
      if (!r.ok) { if (r.status === 503 || r.status === 404) azureDown = true; return false; }
      url = URL.createObjectURL(await r.blob());
      clips.set(text, url);
    }
    stop();
    audio = new Audio(url);
    audio.playbackRate = s.rate;
    await audio.play();
    return true;
  } catch { return false; }
}

export const canSpeak = () => hasSynth || typeof Audio !== 'undefined';
export function stop() {
  try { if (hasSynth) speechSynthesis.cancel(); } catch {}
  if (audio) { audio.pause(); audio = null; }
}

/** Which voice "auto" will use right now: 'edge' | 'azure' | 'browser'. */
export function autoChoice() { return edgeAva() ? 'edge' : azureDown ? 'browser' : 'azure'; }

/** Read text aloud with the chosen voice; falls back so something is always heard. */
// Spoken form: a lone capital "A" (the a-file) is read as the article "uh", so say "Ay".
const forEar = text => text.replace(/\bA\b/g, 'Ay');

// Voices read a lone "A" as the word "a" ("uh seven"); spell the letter the way it is said.
const forSpeech = t => t.replace(/\bA(?= (one|two|three|four|five|six|seven|eight)\b)/g, 'Ay');

export async function speak(text) {
  if (!text || localStorage.getItem('bct.volume') === 'false') { stop(); return; }
  text = forSpeech(text);
  text = forEar(text);
  const s = getVoiceSettings();
  const mode = s.mode === 'auto' ? autoChoice() : s.mode;
  if (mode === 'azure' && await speakAzure(text, s)) return;
  speakBrowser(text, mode === 'edge' ? { ...s, browserVoice: edgeAva()?.name || '' } : s);
}
