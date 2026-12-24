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
// One audio element, reused: phones only let an element that started from a tap keep playing on its own.
let audio = null, azureDown = false, speakSeq = 0;
const clips = new Map();
async function getClip(text) {
  if (clips.has(text)) return clips.get(text);
  const r = await fetch(`/api/tts?v=2&text=${encodeURIComponent(text)}`);
  if (!r.ok) { if (r.status === 503 || r.status === 404) azureDown = true; return null; }
  const url = URL.createObjectURL(await r.blob());
  clips.set(text, url);
  return url;
}
async function speakAzure(text, s, seq) {
  if (azureDown) return false;
  try {
    const url = await getClip(text);
    if (seq !== speakSeq) return true; // something newer was asked for (or it was stopped) while loading
    if (!url) return false;
    stop();
    audio = audio || new Audio();
    audio.src = url;
    audio.playbackRate = s.rate;
    await audio.play();
    return true;
  } catch { return seq !== speakSeq; }
}

export const canSpeak = () => hasSynth || typeof Audio !== 'undefined';
export function stop() {
  try { if (hasSynth) speechSynthesis.cancel(); } catch {}
  if (audio) audio.pause();
}

/** Which voice "auto" will use right now: 'edge' | 'azure' | 'browser'. */
export function autoChoice() { return !azureDown ? 'azure' : edgeAva() ? 'edge' : 'browser'; }

/** Read text aloud with the chosen voice; falls back so something is always heard. */
// Browser voices may read a lone "A" as the word "a"; Azure gets the plain text and
// the server marks square letters with SSML so Ava spells them as letters.
const forBrowser = t => t.replace(/\bA(?= (one|two|three|four|five|six|seven|eight)\b)/g, 'Ay');

export async function speak(text) {
  const seq = ++speakSeq;
  if (!text || localStorage.getItem('bct.volume') === 'false') { stop(); return; }
  const s = getVoiceSettings();
  const mode = s.mode === 'auto' ? autoChoice() : s.mode;
  if (mode === 'azure' && await speakAzure(text, s, seq)) return;
  speakBrowser(forBrowser(text), mode === 'edge' || (mode === 'azure' && edgeAva()) ? { ...s, browserVoice: edgeAva()?.name || '' } : s);
}

/** Like speak(), but resolves once the text has been read to the end. */
export async function speakThrough(text) {
  await speak(text);
  const busy = () => (audio && !audio.paused && !audio.ended) || (hasSynth && (speechSynthesis.speaking || speechSynthesis.pending));
  for (let t = 0; t < 100 && busy(); t++) await new Promise(r => setTimeout(r, 100)); // 10 s at most
}
/** Load a clip ahead of time so it starts without a delay. */
export function preload(text) {
  const mode = getVoiceSettings().mode;
  if (!azureDown && (mode === 'auto' || mode === 'azure')) getClip(text).catch(() => {});
}
