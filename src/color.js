// Color drill: a random square is named; answer White or Black.
import { speak, squareWords } from './speech.js';
import { success, failure } from './sfx.js';

const FILES = 'abcdefgh';
export const squareColor = sq => ((FILES.indexOf(sq[0]) + +sq[1]) % 2 === 1 ? 'black' : 'white'); // a1 is dark, h1 light

export function initColor({ $, store, setBoard }) {
  let sq = null, asked = 0, busy = false;
  const stats = Object.assign({ best: 0 }, store.get('colorStats', {}));
  const run = { right: 0, total: 0, streak: 0, times: [] };
  let speakOn = !!store.get('colorSpeak', false);

  function next() {
    let n;
    do n = FILES[Math.floor(Math.random() * 8)] + (1 + Math.floor(Math.random() * 8)); while (n === sq);
    sq = n; asked = performance.now(); busy = false;
    $('#coSquare').textContent = sq;
    $('#coWords').textContent = squareWords(sq);
    $('#coCard').classList.remove('ok', 'bad');
    setBoard('color', { lastMove: undefined, highlight: { lastMove: true, check: false, custom: new Map() } });
    if (speakOn) speak(squareWords(sq));
  }

  function answer(color) {
    if (busy || !sq) return;
    busy = true;
    const right = squareColor(sq) === color;
    (right ? success : failure)();
    const ms = performance.now() - asked;
    run.total++;
    if (right) { run.right++; run.streak++; run.times.push(ms); if (run.streak > stats.best) { stats.best = run.streak; store.set('colorStats', stats); } }
    else run.streak = 0;
    const btn = $(color === 'white' ? '#coWhite' : '#coBlack');
    btn.classList.remove('flash-ok', 'flash-bad'); void btn.offsetWidth; btn.classList.add(right ? 'flash-ok' : 'flash-bad');
    setTimeout(() => btn.classList.remove('flash-ok', 'flash-bad'), 700);
    const card = $('#coCard'); card.classList.toggle('ok', right); card.classList.toggle('bad', !right);
    $('#coFeedback').textContent = right ? `Right: ${sq} is ${color}.` : `${sq} is ${squareColor(sq)}.`;
    $('#coFeedback').className = 'status ' + (right ? 'ok' : 'bad');
    // On the board (if shown), mark the square that was asked.
    setBoard('color', { highlight: { lastMove: true, check: false, custom: new Map([[sq, right ? 'co-ok' : 'co-bad']]) } });
    renderStats();
    setTimeout(next, right ? 550 : 1300);
  }

  function renderStats() {
    const avg = run.times.length ? (run.times.reduce((a, b) => a + b, 0) / run.times.length / 1000).toFixed(1) + 's' : '–';
    $('#coRight').textContent = `${run.right}/${run.total}`;
    $('#coStreak').textContent = run.streak;
    $('#coBest').textContent = stats.best;
    $('#coAvg').textContent = avg;
  }

  function syncSpeak() {
    const b = $('#coSpeak');
    b.setAttribute('aria-pressed', String(speakOn));
    b.querySelector('.lm-speak-lbl').textContent = speakOn ? 'On' : 'Off';
  }

  $('#coWhite').addEventListener('click', () => answer('white'));
  $('#coBlack').addEventListener('click', () => answer('black'));
  $('#coSpeak').addEventListener('click', () => {
    speakOn = !speakOn; store.set('colorSpeak', speakOn); syncSpeak();
    speak(speakOn && sq ? squareWords(sq) : '');
  });
  $('#coReset').addEventListener('click', () => { Object.assign(run, { right: 0, total: 0, streak: 0, times: [] }); $('#coFeedback').textContent = ''; renderStats(); next(); });

  setBoard('color', { fen: '8/8/8/8/8/8/8/8 w - - 0 1', viewOnly: true, coordinates: true });
  syncSpeak(); renderStats(); next();

  return {
    answer,
    readSquare: () => sq && speak(squareWords(sq)),
    key(e) {
      const k = e.key.toLowerCase();
      if (k === 'w' || e.key === 'ArrowLeft') { e.preventDefault(); answer('white'); }
      else if (k === 'b' || e.key === 'ArrowRight') { e.preventDefault(); answer('black'); }
    },
  };
}
