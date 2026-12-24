// Play vs computer: Stockfish.js (the public Stockfish web build) at a chosen Elo.
// Moves go in with the Piece / Letter / Number grid, or on the board when it is shown.
import { Chess } from 'chess.js';
import { Engine } from './engine.js';
import { sanToWords, speak, canSpeak } from './speech.js';
import { success, failure } from './sfx.js';

const PIECES = [['k', 'King'], ['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight'], ['p', 'Pawn']];
const pieceName = c => PIECES.find(p => p[0] === c)[1];
const uciOf = m => m.from + m.to + (m.promotion || '');
const colorOf = fen => (fen.split(' ')[1] === 'w' ? 'white' : 'black');

export function initPlay({ $, $$, store, setBoard, isActive, legalDests }) {
  let engine = null;
  let game = new Chess();        // the real game
  let view = 0;                  // ply being viewed (0 = start); game.history().length = latest
  let you = 'white';
  let side = 'white';            // side at the bottom of the board: White unless flipped
  let thinking = false, thinkSeq = 0;
  let over = '';
  const pick = { piece: null, file: null, rank: null };

  const settings = Object.assign({ elo: 1500, side: 'white' }, store.get('play', {}));
  const eloIn = $('#plElo');
  eloIn.value = settings.elo;
  $$('#plSide input').forEach(r => { r.checked = r.value === settings.side; });
  const showElo = () => { $('#plEloVal').textContent = eloIn.value; };
  showElo();
  eloIn.addEventListener('input', () => { showElo(); saveSettings(); });
  $('#plSide').addEventListener('change', saveSettings);
  function saveSettings() {
    settings.elo = +eloIn.value;
    settings.side = $$('#plSide input').find(r => r.checked)?.value || 'white';
    store.set('play', settings);
  }

  /* ---------- Saved game ---------- */
  function save() { store.set('game', { pgn: game.pgn(), you, elo: game.__elo, over }); }
  function restore() {
    const g = store.get('game', null);
    if (!g) return false;
    try { game = new Chess(); if (g.pgn) game.loadPgn(g.pgn); } catch { return false; }
    you = g.you || 'white'; over = g.over || ''; game.__elo = g.elo || settings.elo;
    view = game.history().length;
    return true;
  }

  /* ---------- Positions ---------- */
  const fens = () => {
    const g = new Chess(); const out = [g.fen()];
    for (const m of game.history()) { g.move(m); out.push(g.fen()); }
    return out;
  };
  const latest = () => view === game.history().length;

  function render({ flash = false } = {}) {
    const hist = game.history({ verbose: true });
    const fen = fens()[view];
    const g = new Chess(fen);
    const last = hist[view - 1];
    const canMove = latest() && !over && !thinking && colorOf(fen) === you;
    setBoard('play', {
      fen, orientation: side, turnColor: colorOf(fen), check: g.inCheck(),
      lastMove: last ? [last.from, last.to] : undefined,
      movable: { color: canMove ? you : undefined, dests: canMove ? legalDests(fen) : new Map() },
    });
    // Banner: the computer's latest move, big.
    const lastComp = [...hist].reverse().find(m => m.color !== you[0]);
    $('#plLmSan').textContent = lastComp ? lastComp.san : '–';
    $('#plLmWords').textContent = lastComp ? sanToWords(lastComp.san) : '';
    $('#plLastMove').classList.toggle('thinking', thinking);
    $('#plLmLabel').textContent = thinking ? 'Computer is thinking…' : "Computer's move";
    if (flash && lastComp) { const b = $('#plLastMove'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    // Nav buttons
    $('#plPrev').disabled = view === 0;
    $('#plNext').disabled = latest();
    $('#plRead').disabled = hist.length === 0;
    $('#plTakeback').disabled = thinking || hist.length === 0;
    renderNotation(hist);
    renderStatus(g);
  }

  function renderStatus(g) {
    let t = '', kind = '';
    if (over) { t = over; kind = 'ok'; }
    else if (!latest()) t = 'Looking back at an earlier move. Press Next › to return to the game.';
    else if (thinking) t = '';
    else if (colorOf(g.fen()) === you) t = g.inCheck() ? 'Check!' : '';
    const s = $('#plStatus'); s.textContent = t; s.className = 'status' + (kind ? ' ' + kind : '');
  }

  function renderNotation(hist) {
    const box = $('#plNotation');
    if (!hist.length) {
      const p = document.createElement('p'); p.className = 'muted';
      p.textContent = you === 'white' ? 'Make Your Move' : '';
      box.replaceChildren(p); return;
    }
    // One row per move number, newest row on top, so the latest moves stay in view.
    const rows = [];
    const cell = (cls, content) => { const d = document.createElement('div'); d.className = cls; if (content != null) d.append(content); rows.at(-1).push(d); };
    hist.forEach((m, i) => {
      const ply = i + 1;
      const b = document.createElement('button'); b.type = 'button'; b.textContent = m.san;
      if (m.color === you[0]) b.classList.add('solver');
      if (ply === view) { b.classList.add('cur'); b.setAttribute('aria-current', 'true'); }
      b.addEventListener('click', () => { view = ply; clearPick(); render(); });
      if (m.color === 'w') { rows.push([]); cell('idx', String(Math.floor(i / 2) + 1)); cell('mv', b); }
      else { if (i === 0) { rows.push([]); cell('idx', '1'); cell('mv dots', '…'); } cell('mv', b); }
    });
    if (hist[hist.length - 1].color === 'w') cell('mv', '');
    const grid = document.createElement('div'); grid.className = 'mv-grid newest-first';
    rows.reverse().forEach(r => grid.append(...r));
    box.replaceChildren(grid);
    box.scrollTop = 0;
  }

  /* ---------- Game flow ---------- */
  function checkOver() {
    if (game.isCheckmate()) over = colorOf(game.fen()) === you ? 'Checkmate. The computer wins.' : 'Checkmate. You win!';
    else if (game.isStalemate()) over = 'Stalemate. Draw.';
    else if (game.isInsufficientMaterial()) over = 'Draw: not enough material to checkmate.';
    else if (game.isThreefoldRepetition()) over = 'Draw by threefold repetition.';
    else if (game.isDraw()) over = 'Draw by the 50-move rule.';
    return !!over;
  }

  function strength(elo) {
    // Stockfish's own Elo limiter goes down to 1320. Below that, use Skill Level with a shallow search.
    if (elo >= 1320) return { opts: [['Skill Level', 20], ['UCI_LimitStrength', true], ['UCI_Elo', elo]], go: 'go movetime 800' };
    const lvl = Math.max(0, Math.min(4, Math.round((elo - 900) / 105)));
    return { opts: [['UCI_LimitStrength', false], ['Skill Level', lvl]], go: `go depth ${Math.max(1, lvl)}` };
  }
  // Even at its weakest, Stockfish plays well above a beginner. At lower levels some
  // moves are therefore a random legal move instead: about half at 600, fading to none at 1700.
  const randomChance = elo => Math.max(0, Math.min(0.5, ((1700 - elo) / 1100) * 0.5));

  function computerMove() {
    if (over || colorOf(game.fen()) === you) return;
    thinking = true; render();
    const seq = ++thinkSeq;
    if (!engine) engine = new Engine();
    const started = Date.now();
    const { opts, go } = strength(settings.elo); // the slider applies right away, even mid-game
    const play = uci => {
      if (seq !== thinkSeq) return;
      const wait = Math.max(0, 500 - (Date.now() - started)); // never reply instantly
      setTimeout(() => {
        if (seq !== thinkSeq) return;
        thinking = false;
        try { game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { render(); return; }
        view = game.history().length;
        checkOver(); save(); render({ flash: true });
        if (settings.speak) { const m = game.history({ verbose: true }).at(-1); speak(sanToWords(m.san) + (over ? '. ' + over : '')); }
      }, wait);
    };
    if (Math.random() < randomChance(settings.elo)) {
      const moves = game.moves({ verbose: true });
      const m = moves[Math.floor(Math.random() * moves.length)];
      setTimeout(() => play(uciOf(m)), 300); // looks like thinking
    } else engine.bestMove(game.fen(), opts, go, play);
  }

  function userMove(m) {
    if (!latest() || over || thinking || colorOf(game.fen()) !== you) return false;
    try { game.move(m); } catch { return false; }
    view = game.history().length;
    const done = checkOver(); save(); render();
    if (!done) computerMove();
    return true;
  }

  function newGame() {
    thinkSeq++; thinking = false;
    saveSettings();
    you = settings.side === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : settings.side;
    game = new Chess(); game.__elo = settings.elo; over = ''; view = 0; setSide('white');
    clearPick(); save(); render();
    computerMove();
  }

  function takeBack() {
    if (thinking || !game.history().length) return;
    thinkSeq++;
    game.undo();
    if (colorOf(game.fen()) !== you && game.history().length) game.undo(); // back to your move
    over = ''; view = game.history().length; clearPick(); save(); render();
    computerMove(); // only moves if it's the computer's turn (e.g. you are Black at the start)
  }

  /* ---------- Grid ---------- */
  function buildGrid() {
    const cols = { piece: PIECES.map(([c, n]) => [c, n]), file: 'abcdefgh'.split('').map(f => [f, f]), rank: '12345678'.split('').map(r => [r, r]) };
    for (const [col, items] of Object.entries(cols)) {
      $(`#plGrid [data-col="${col}"]`).replaceChildren(...items.map(([val, label]) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label; b.dataset.val = val;
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
        b.addEventListener('click', () => { pick[col] = pick[col] === val ? null : val; syncGrid(); tryGridMove(); });
        return b;
      }));
    }
  }
  function syncGrid() {
    for (const col of ['piece', 'file', 'rank']) $$(`#plGrid [data-col="${col}"] button[data-val]`).forEach(b => b.setAttribute('aria-checked', String(b.dataset.val === pick[col])));
    $('#plPick').textContent = pick.piece || pick.file || pick.rank
      ? `${pick.piece ? pieceName(pick.piece) : '—'} ${pick.file || '·'}${pick.rank || '·'}`
      : '';
  }
  function clearPick() { pick.piece = pick.file = pick.rank = null; syncGrid(); $('#plChoice').hidden = true; }
  function flashPick(kind) {
    (kind === 'ok' ? success : failure)();
    const btns = ['piece', 'file', 'rank'].map(c => pick[c] && $(`#plGrid [data-col="${c}"] [data-val="${pick[c]}"]`)).filter(Boolean);
    clearPick();
    btns.forEach(b => { b.classList.remove('flash-ok', 'flash-bad'); void b.offsetWidth; b.classList.add(`flash-${kind}`); });
    setTimeout(() => btns.forEach(b => b.classList.remove(`flash-${kind}`)), 700);
  }
  function say(text) { const s = $('#plStatus'); s.textContent = text; s.className = 'status bad'; }
  function tryGridMove() {
    if (!pick.piece || !pick.file || !pick.rank) return;
    if (over) { say('The game is over. Start a new game below.'); return flashPick('bad'); }
    if (thinking) { say('Wait for the computer to move.'); return flashPick('bad'); }
    if (!latest()) { say('Step forward to the latest move to keep playing.'); return flashPick('bad'); }
    const to = pick.file + pick.rank;
    const options = game.moves({ verbose: true }).filter(m => m.piece === pick.piece && m.to === to);
    if (!options.length) { say(`No ${pieceName(pick.piece).toLowerCase()} can move to ${to}.`); return flashPick('bad'); }
    const froms = [...new Set(options.map(m => m.from))];
    if (froms.length > 1) return askFrom(options);
    if (options.length > 1) return askPromotion(options);
    finishGridMove(options[0]);
  }
  function finishGridMove(m) { flashPick('ok'); userMove(uciOf(m).length > 4 ? { from: m.from, to: m.to, promotion: m.promotion } : { from: m.from, to: m.to }); }
  function choice(labelText, buttons) {
    const box = $('#plChoice');
    const label = document.createElement('span'); label.textContent = labelText;
    box.replaceChildren(label, ...buttons.map(([text, fn]) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = text;
      b.addEventListener('click', () => { box.hidden = true; fn(); });
      return b;
    }));
    box.hidden = false;
  }
  function askFrom(options) {
    const froms = [...new Set(options.map(m => m.from))];
    choice(`Which ${pieceName(options[0].piece).toLowerCase()}?`, froms.map(f => [`from ${f}`, () => {
      const opts = options.filter(m => m.from === f);
      opts.length > 1 ? askPromotion(opts) : finishGridMove(opts[0]);
    }]));
  }
  function askPromotion(options, fromBoard = false) {
    choice('Promote to:', ['q', 'r', 'b', 'n'].map(pc => [pieceName(pc), () => {
      const m = options.find(o => o.promotion === pc);
      fromBoard ? userMove({ from: m.from, to: m.to, promotion: pc }) : finishGridMove(m);
    }]));
  }

  /* ---------- Board ---------- */
  function boardMove(from, to) {
    const options = game.moves({ verbose: true }).filter(m => m.from === from && m.to === to);
    if (options.length > 1) { render(); askPromotion(options, true); return; }
    if (!options.length || !userMove({ from, to })) render();
  }

  /* ---------- Controls ---------- */
  buildGrid();
  $('#plClear').addEventListener('click', clearPick);
  $('#plNew').addEventListener('click', newGame);
  function setSide(s) { side = s; $('#plFlip').setAttribute('aria-pressed', String(s === 'black')); }
  $('#plFlip').addEventListener('click', () => { setSide(side === 'white' ? 'black' : 'white'); setBoard('play', { orientation: side }); });
  $('#plTakeback').addEventListener('click', takeBack);
  $('#plPrev').addEventListener('click', () => { if (view > 0) { view--; render(); } });
  $('#plNext').addEventListener('click', () => { if (!latest()) { view++; render(); } });
  // Speaker in the nav row: reads the highlighted move aloud, then steps to the next move.
  $('#plRead').addEventListener('click', () => {
    const hist = game.history();
    if (!hist.length) return;
    if (!canSpeak()) return say('This browser cannot read moves aloud.');
    const target = Math.max(1, view);
    speak(sanToWords(hist[target - 1]));
    view = Math.min(target + 1, hist.length);
    clearPick(); render();
  });
  // Speaker toggle: when on, each computer move is read aloud as it is played.
  function syncSpeak() {
    const b = $('#plSpeak'), on = !!settings.speak;
    b.setAttribute('aria-pressed', String(on));
    b.title = `Read moves aloud: ${on ? 'on' : 'off'}`;
    b.querySelector('.lm-speak-lbl').textContent = on ? 'On' : 'Off';
  }
  $('#plSpeak').addEventListener('click', () => {
    if (!canSpeak()) return say('This browser cannot read moves aloud.');
    settings.speak = !settings.speak; store.set('play', settings); syncSpeak();
    if (settings.speak) {
      const last = [...game.history({ verbose: true })].reverse().find(m => m.color !== you[0]);
      speak(last ? sanToWords(last.san) : 'Moves will be read aloud.');
    } else speak('');
  });
  syncSpeak();
  addEventListener('keydown', e => {
    if (!isActive() || e.target.closest('input,select,textarea')) return;
    if (e.key === 'ArrowLeft' && view > 0) { e.preventDefault(); view--; render(); }
    else if (e.key === 'ArrowRight' && !latest()) { e.preventDefault(); view++; render(); }
  });

  if (!restore()) { you = settings.side === 'black' ? 'black' : 'white'; game.__elo = settings.elo; }
  render();
  if (!over && colorOf(game.fen()) !== you) computerMove();

  // Voice input: fill the grid from what was heard, then try the move.
  function voice(parsed) {
    if (!parsed) return false;
    if (parsed.castle) Object.assign(parsed, { piece: 'k', file: parsed.castle === 'k' ? 'g' : 'c', rank: you === 'white' ? '1' : '8' });
    for (const c of ['piece', 'file', 'rank']) if (parsed[c]) pick[c] = parsed[c];
    syncGrid(); tryGridMove();
    return true;
  }

  const first = () => { if (game.history().length) { view = 1; clearPick(); render(); } };
  const last = () => { view = game.history().length; clearPick(); render(); };
  const readStep = () => $('#plRead').click();
  return { boardMove, voice, say, first, last, readStep, redraw: () => render(), shownChanged: () => render() };
}
