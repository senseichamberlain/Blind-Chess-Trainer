// Voice input: the browser's speech recognition (Chrome, Edge, Safari) turned into
// grid picks. "Knight f6", "knight to F six", "e4", "bishop takes e5", "castle kingside".

const PIECE_WORDS = {
  k: ['king', 'kings', 'kink'],
  q: ['queen', 'queens', 'quinn', 'clean'],
  r: ['rook', 'rooks', 'rock', 'rocks', 'brook', 'ruck', 'book', 'roof'],
  b: ['bishop', 'bishops', 'bishup'],
  n: ['knight', 'knights', 'night', 'nights', 'nite', 'knife', 'horse'],
  p: ['pawn', 'pawns', 'pond', 'porn', 'paun', 'prawn', 'pawned'],
};
const FILE_WORDS = {
  a: ['a', 'ay', 'eh', 'hey', 'alpha'], b: ['b', 'be', 'bee', 'bravo'], c: ['c', 'see', 'sea', 'si', 'charlie'],
  d: ['d', 'dee', 'de', 'delta'], e: ['e', 'ee', 'echo'], f: ['f', 'ef', 'eff', 'foxtrot'],
  g: ['g', 'gee', 'ji', 'golf'], h: ['h', 'age', 'aitch', 'each', 'hotel'],
};
const RANK_WORDS = {
  1: ['1', 'one', 'won', 'juan'], 2: ['2', 'two', 'to', 'too', 'tu'], 3: ['3', 'three', 'tree', 'free'],
  4: ['4', 'four', 'for', 'fore'], 5: ['5', 'five', 'hive'], 6: ['6', 'six', 'sex', 'sicks'],
  7: ['7', 'seven'], 8: ['8', 'eight', 'ate'],
};
const lookup = table => { const m = new Map(); for (const [k, ws] of Object.entries(table)) ws.forEach(w => m.set(w, k)); return m; };
const PIECE = lookup(PIECE_WORDS), FILE = lookup(FILE_WORDS), RANK = lookup(RANK_WORDS);

/** Text heard -> { castle: 'k'|'q' } or { piece, file, rank } (any may be null), or null. */
export function parseMove(text) {
  const t = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  if (/castle|castles|castling|o o/.test(t)) {
    if (/queen|long|o o o/.test(t)) return { castle: 'q' };
    return { castle: 'k' };
  }
  const words = t.trim().split(' ').filter(Boolean)
    // "e4" or "f6" heard as one word -> two words
    .flatMap(w => (/^[a-h][1-8]$/.test(w) ? [w[0], w[1]] : [w]));
  let piece = null, file = null, rank = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!piece && PIECE.has(w)) { piece = PIECE.get(w); continue; }
    // the destination square is the last file + rank pair heard
    if (FILE.has(w) && i + 1 < words.length && RANK.has(words[i + 1])) { file = FILE.get(w); rank = RANK.get(words[i + 1]); i++; continue; }
  }
  if (!file) { // a lone letter or number
    for (const w of words) { if (w.length === 1 && /[a-h]/.test(w)) file = w; else if (RANK.has(w) && /^\d$/.test(w)) rank = w; }
  }
  if (!piece && file && rank) piece = 'p'; // "e4" means a pawn move
  if (!piece && !file && !rank) return null;
  return { piece, file, rank };
}

/** "black" / "white" for the Color drill. */
export function parseColor(text) {
  const t = text.toLowerCase();
  if (/\b(black|block|blac|dark|back)\b/.test(t)) return 'black';
  if (/\b(white|light|wide|wife|right)\b/.test(t)) return 'white';
  return null;
}

const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = () => !!Rec;

/** One shared microphone. listen(onText, onState) starts it; stop() ends it. */
let rec = null, wanted = false, handler = null, stateCb = null;
export function listen(onText, onState) {
  if (!Rec) return false;
  handler = onText; stateCb = onState;
  wanted = true;
  if (!rec) {
    rec = new Rec();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.onresult = e => {
      const r = e.results[e.results.length - 1];
      const alts = [...r].map(a => a.transcript.trim());
      handler?.(alts);
    };
    rec.onend = () => { if (wanted) { try { rec.start(); } catch { /* already running */ } } else stateCb?.(false); };
    rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wanted = false; stateCb?.(false, 'Microphone access was blocked.'); } };
  }
  try { rec.start(); } catch { /* already running */ }
  stateCb?.(true);
  return true;
}
export function stopListening() { wanted = false; try { rec?.stop(); } catch {} stateCb?.(false); }
export const isListening = () => wanted;
