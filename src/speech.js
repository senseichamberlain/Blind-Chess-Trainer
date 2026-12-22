// Turns chess notation into words and reads it aloud with the browser's built-in voices.
// Prefers Microsoft Ava (available in Edge), then any English voice.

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
  let from = body.slice(0, -2).replace('x', '');
  // Disambiguation (e.g. Nbd2, R1e2) or the pawn's file on a capture (exd5).
  const fromWords = from ? ' ' + from.split('').map(c => (/[a-h]/.test(c) ? c.toUpperCase() : NUM[+c])).join(' ') : '';
  const lead = piece === 'Pawn' && capture ? 'Pawn' + fromWords : piece + fromWords;
  return `${lead} ${capture ? 'takes' : 'to'} ${square(to)}${promo}${suffix}`;
}

let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  voice = vs.find(v => /Ava/i.test(v.name) && /Microsoft/i.test(v.name))
    || vs.find(v => /^en[-_]US/i.test(v.lang) && /Natural|Online/i.test(v.name))
    || vs.find(v => /^en[-_]US/i.test(v.lang))
    || vs.find(v => /^en/i.test(v.lang)) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }

export const canSpeak = () => 'speechSynthesis' in window;

export function speak(text) {
  if (!canSpeak()) return;
  try {
  speechSynthesis.cancel();
  if (!text) return;
  const u = new SpeechSynthesisUtterance(text);
  if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-US';
  u.rate = 0.95;
  speechSynthesis.speak(u);
  } catch { /* speaking is best-effort; never block moving on */ }
}
