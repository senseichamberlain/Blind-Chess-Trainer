import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import { sanToWords, speak, speakThrough, preload, canSpeak, getVoiceSettings, setVoiceSettings, browserVoices, onVoicesChanged, autoChoice } from './speech.js';
import { parseMove, parseColor, canListen, listen, stopListening, isListening } from './voice.js';
import { initColor } from './color.js';
import { success, failure, sfxOn, setSfx } from './sfx.js';
import { Engine, winShare, evalLabel } from './engine.js';
import { initPlay } from './play.js';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem('bct.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bct.' + k, JSON.stringify(v)); } catch {} },
};
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PIECES = [['k', 'King'], ['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight'], ['p', 'Pawn']];
const pieceName = c => PIECES.find(p => p[0] === c)[1];

/* Boards are created lazily, the first time a tab's board is shown. */
const boards = {};
const boardState = { puzzles: { fen: START }, play: { fen: START }, color: { fen: '8/8/8/8/8/8/8/8 w - - 0 1' } };
const shown = {};
let pz = null;                       // the open puzzle
let engine = null, evalTimer = 0;    // Stockfish worker, started on first use
let play = null;                     // Play vs computer (src/play.js)
let color = null;                    // Color drill (src/color.js)

/* ---------- Layout toggle (top right) ---------- */
const root = document.documentElement;
function setLayout(l, save) {
  root.dataset.layout = l;
  $('#layoutLabel').textContent = l === 'desktop' ? 'Desktop' : 'Mobile';
  $('#layoutToggle').setAttribute('aria-label', `Layout: ${l}. Switch to ${l === 'desktop' ? 'mobile' : 'desktop'}`);
  if (save) try { localStorage.setItem('bct.layout', l); } catch {}
  requestAnimationFrame(() => Object.values(boards).forEach(b => b.redrawAll()));
}
setLayout(root.dataset.layout || 'desktop', false);
$('#layoutToggle').addEventListener('click', () => setLayout(root.dataset.layout === 'desktop' ? 'mobile' : 'desktop', true));

/* ---------- Tabs ---------- */
const tabs = ['puzzles', 'play', 'color'];
let activeTab = 'puzzles';
function showTab(name) {
  if (name !== 'puzzles') stopReadAll();
  activeTab = name;
  tabs.forEach(t => {
    $('#tab-' + t).setAttribute('aria-selected', String(t === name));
    $('#panel-' + t).hidden = t !== name;
  });
  store.set('tab', name);
  if (boards[name]) requestAnimationFrame(() => boards[name].redrawAll());
  updateEval();
}
tabs.forEach((t, i) => {
  const b = $('#tab-' + t);
  b.addEventListener('click', () => showTab(t));
  b.addEventListener('keydown', e => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; showTab(n); $('#tab-' + n).focus(); }
  });
});

/* ---------- Boards (chessground, Lichess default look) ---------- */
function ensureBoard(name) {
  if (boards[name]) return boards[name];
  const el = document.querySelector(`[data-board="${name}"] .board`);
  const { movable = {}, ...rest } = boardState[name];
  boards[name] = Chessground(el, {
    coordinates: true, animation: { duration: 200 },
    highlight: { lastMove: true, check: true },
    premovable: { enabled: false },
    ...rest,
    movable: { free: false, showDests: true, ...movable, events: { after: (o, d) => onBoardMove(name, o, d) } },
  });
  return boards[name];
}
function setBoard(name, cfg) {
  Object.assign(boardState[name], cfg);
  if (boards[name]) boards[name].set(cfg);
}
function onBoardMove(name, from, to) {
  if (name === 'puzzles') puzzleBoardMove(from, to);
  else if (name === 'play') play?.boardMove(from, to);
}
$$('[data-show]').forEach(input => {
  const name = input.dataset.show;
  const apply = () => {
    shown[name] = input.checked;
    document.querySelector(`[data-board="${name}"]`).hidden = !input.checked;
    const off = document.querySelector(`[data-boardoff="${name}"]`);
    if (off) off.hidden = input.checked;
    const stage = $('#panel-' + name + ' .stage');
    if (stage) stage.classList.toggle('with-board', input.checked);
    if (input.checked) requestAnimationFrame(() => ensureBoard(name).redrawAll());
    if (name === 'puzzles') { if (input.checked && pz) pz.usedBoard = true; if (pz && !pz.loading) renderNotation(); updateEval(); }
  };
  input.checked = store.get('show.' + name, false);
  input.addEventListener('change', () => { store.set('show.' + name, input.checked); apply(); });
  apply();
});
addEventListener('resize', () => Object.values(boards).forEach(b => b.redrawAll()));

/* ---------- Move helpers ---------- */
const uciOf = m => m.from + m.to + (m.promotion || '');
function legalDests(fen) {
  const g = new Chess(fen), dests = new Map();
  for (const m of g.moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, []);
    if (!dests.get(m.from).includes(m.to)) dests.get(m.from).push(m.to);
  }
  return dests;
}
const colorOf = fen => (fen.split(' ')[1] === 'w' ? 'white' : 'black');
const toMove = s => ({ from: s.slice(0, 2), to: s.slice(2, 4), promotion: s[4] });

/* ======================================================================
   PUZZLES
   A puzzle is a move tree. The main line is the game's moves up to the
   puzzle, then the solution as you find it. Moves made anywhere else
   (an earlier position, the other side, after solving) become sidelines.
   ====================================================================== */
let nodeSeq = 0, openSeq = 0, selectedId = null;
const mkNode = (parent, move, fen, kind) => ({ id: ++nodeSeq, parent, children: [], san: move?.san, uci: move ? uciOf(move) : null, fen, kind });

function addChild(parent, move, kind) {
  const g = new Chess(parent.fen);
  const m = g.move(typeof move === 'string' ? (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move) ? toMove(move) : move) : move);
  const existing = parent.children.find(c => c.uci === uciOf(m));
  if (existing) return existing;
  const n = mkNode(parent, m, g.fen(), kind);
  parent.children.push(n);
  return n;
}
const onMain = n => { for (let x = n; x.parent; x = x.parent) if (x.parent.children[0] !== x) return false; return true; };

// Moves from the start of the game to the puzzle (ending with the opponent's move),
// fetched once from the Lichess API and kept on this device.
async function premoves(p) {
  const key = 'pre.' + p[0];
  const cached = store.get(key, null);
  if (cached) return cached;
  const r = await fetch(`https://lichess.org/api/puzzle/${encodeURIComponent(p[0])}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('Lichess ' + r.status);
  const j = await r.json();
  const tokens = String(j.game?.pgn || '').replace(/\{[^}]*\}/g, ' ').split(/\s+/)
    .filter(t => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).map(t => t.replace(/^\d+\.+/, ''));
  const board = f => f.split(' ').slice(0, 4).join(' ');
  const first = p[2].split(' ')[0];
  const after = new Chess(p[1]); after.move(toMove(first));
  const want = board(after.fen()), before = board(p[1]), firstSan = after.history()[0];
  const g = new Chess(), sans = [];
  const done = s => { store.set(key, s); return s; };
  if (board(g.fen()) === before) return done([firstSan]);
  for (const t of tokens) {
    let m; try { m = g.move(t); } catch { break; }
    sans.push(m.san);
    if (board(g.fen()) === want) return done(sans);
    if (board(g.fen()) === before) return done([...sans, firstSan]);
  }
  throw new Error('Moves did not match the puzzle');
}

async function openPuzzle(p) {
  stopReadAll();
  const myId = ++openSeq;
  selectedId = p[0];
  const sol = p[2].split(' ');
  const opening = !current ? '' : current.any ? current.variations[p[6]].name : p[6] >= 0 ? `${current.name}: ${current.variations[p[6]].name}` : current.name;
  pz = { p, sol, opening, step: 1, solved: false, revealed: false, mistakes: 0, usedBoard: !!shown.puzzles, loading: true, fallback: false };
  renderList();
  updateNextBtn();
  $('#pzNotation').innerHTML = '<p class="muted">Loading the game moves from Lichess…</p>';
  setStatus('');
  let rootNode, live;
  try {
    const sans = await premoves(p);
    if (myId !== openSeq) return;
    rootNode = mkNode(null, null, START, 'pre');
    live = rootNode;
    for (const s of sans) live = addChild(live, s, 'pre');
  } catch {
    if (myId !== openSeq) return;
    // Couldn't reach Lichess: start from the puzzle position, with only the opponent's move.
    rootNode = mkNode(null, null, p[1], 'pre');
    live = addChild(rootNode, sol[0], 'pre');
    pz.fallback = true;
  }
  Object.assign(pz, { root: rootNode, live, cur: live, loading: false, solverColor: colorOf(live.fen) });
  setPuzzleSide('white'); // always White's view, even when Black is to move
  goTo(live, { flash: true });
  setStatus('');
  updateNextBtn();
}

// Which side is at the bottom of the puzzle board. The flip lasts until the next puzzle.
function setPuzzleSide(side) {
  setBoard('puzzles', { orientation: side });
  $('#pzFlip').setAttribute('aria-pressed', String(side === 'black'));
  $('#evalBar').classList.toggle('flip', side === 'black');
}
$('#pzFlip').addEventListener('click', () => setPuzzleSide(boardState.puzzles.orientation === 'black' ? 'white' : 'black'));

function goTo(node, { flash = false } = {}) {
  if (!pz) return;
  if (readAll && !readAll.stepping) stopReadAll();
  pz.cur = node;
  const g = new Chess(node.fen);
  setBoard('puzzles', {
    fen: node.fen, lastMove: node.uci ? [node.uci.slice(0, 2), node.uci.slice(2, 4)] : undefined,
    turnColor: colorOf(node.fen), check: g.inCheck(),
    movable: { color: g.isGameOver() ? undefined : colorOf(node.fen), dests: legalDests(node.fen) },
  });
  renderNotation(flash);
  clearPick();
  updateEval();
}

// Every move, from the board or the input grid, comes through here.
function playMove(uci, { fromGrid = false } = {}) {
  if (!pz || pz.loading) return false;
  const cur = pz.cur;
  const g = new Chess(cur.fen);
  let m;
  try { m = g.move(toMove(uci)); } catch { return false; }
  const isAttempt = cur === pz.live && !pz.solved && !pz.revealed && colorOf(cur.fen) === pz.solverColor;
  if (isAttempt) {
    const lastStep = pz.step === pz.sol.length - 1;
    if (uciOf(m) === pz.sol[pz.step] || (lastStep && g.isCheckmate())) {
      const n = addChild(cur, m, 'main');
      pz.live = n; pz.step++;
      if (fromGrid) flashPick('ok'); else success();
      goTo(n);
      if (pz.step >= pz.sol.length) { finishPuzzle(true); return true; }
      setStatus('');
      setTimeout(() => {
        if (!pz || pz.live !== n) return;
        const reply = addChild(n, pz.sol[pz.step], 'main');
        pz.live = reply; pz.step++;
        if (pz.cur === n) goTo(reply, { flash: true });
        setStatus('');
      }, 600);
      return true;
    }
    pz.mistakes++;
    setStatus('');
    if (fromGrid) flashPick('bad'); else { failure(); goTo(cur); } // grid: red flash then clear; board: snap back
    return false;
  }
  // Replaying a finished puzzle: entering a solution move again walks the line
  // (opponent replies play themselves) and the last one replays the win.
  const replay = (pz.solved || pz.revealed) && colorOf(cur.fen) === pz.solverColor
    && cur.children.find(c => c.kind === 'main' && c.uci === uciOf(m));
  if (replay) {
    if (fromGrid) flashPick('ok'); else success();
    goTo(replay);
    const reply = replay.children.find(c => c.kind === 'main');
    if (reply) setTimeout(() => { if (pz && pz.cur === replay) goTo(reply, { flash: true }); }, 600);
    else if (replay === pz.live) celebrate();
    return true;
  }
  // The grid only answers the puzzle: no sidelines from the buttons.
  if (fromGrid) { flashPick('bad'); return false; }
  // Free move: extends the main line once the puzzle is done, otherwise a sideline.
  const kind = cur.children.length === 0 && onMain(cur) && (pz.solved || pz.revealed) ? 'main' : 'side';
  goTo(addChild(cur, m, kind));
  return true;
}

function finishPuzzle(solved) {
  if (solved) pz.solved = true; else pz.revealed = true;
  const done = store.get('done', {});
  if (!done[pz.p[0]]) done[pz.p[0]] = { at: Date.now(), mistakes: pz.mistakes, hints: pz.hints || 0, board: pz.usedBoard, revealed: !solved };
  store.set('done', done);
  setStatus(solved ? '' : 'Solution shown.');
  renderNotation();
  renderList();
  updateNextBtn();
  updateEval();
  if (solved) celebrate(); // last, once the layout above the notation has settled
}

function revealSolution() {
  if (!pz || pz.loading || pz.solved || pz.revealed) return;
  let n = pz.live;
  for (let i = pz.step; i < pz.sol.length; i++) n = addChild(n, pz.sol[i], 'main');
  pz.live = n; pz.step = pz.sol.length;
  finishPuzzle(false);
  goTo(n);
}

function puzzleBoardMove(from, to) {
  if (!pz) return;
  const options = new Chess(pz.cur.fen).moves({ verbose: true }).filter(m => m.from === from && m.to === to);
  if (options.length > 1) { goTo(pz.cur); askPromotion(options); return; }
  if (options.length === 1) playMove(uciOf(options[0]));
}

/* ---------- Notation ---------- */
function renderNotation(flash = false) {
  const box = $('#pzNotation');
  if (!pz || pz.loading) return;
  const moves = document.createElement('div');
  moves.className = 'moves';
  const head = document.createElement('h3');
  head.textContent = `${pz.opening} · Rating ${pz.p[3]}` + (pz.fallback ? ' · game moves unavailable' : '');
  const moveBtn = (n, forceNo) => {
    const frag = document.createDocumentFragment();
    const [, side, , , , full] = n.parent.fen.split(' ');
    const pair = document.createElement('span'); pair.className = 'pair';
    if (side === 'w' || forceNo) {
      const no = document.createElement('span'); no.className = 'no';
      no.textContent = side === 'w' ? `${full}.` : `${full}…`;
      pair.append(no);
    }
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = n.san;
    if (n.kind === 'main' && colorOf(n.parent.fen) === pz.solverColor) b.classList.add('solver');
    if (n === pz.cur) { b.classList.add('cur'); if (flash) b.classList.add('flash'); b.setAttribute('aria-current', 'true'); }
    b.addEventListener('click', () => goTo(n));
    pair.append(b);
    frag.append(pair, ' ');
    return frag;
  };
  // Inline text for sidelines (and sidelines inside sidelines).
  const line = (start, container, forceFirst) => {
    let n = start, force = forceFirst;
    while (n) {
      container.append(moveBtn(n, force));
      force = false;
      const sib = n.parent.children;
      if (sib[0] === n && sib.length > 1) {
        for (const v of sib.slice(1)) {
          const span = document.createElement('span'); span.className = 'var';
          span.append(' (');
          line(v, span, true);
          span.append(') ');
          container.append(span);
        }
        force = true;
      }
      n = n.children[0];
    }
  };
  // Main line as a Lichess-style table: move number | White | Black, sidelines on their own row.
  const grid = document.createElement('div');
  grid.className = 'mv-grid';
  const cell = (cls, content) => { const d = document.createElement('div'); d.className = cls; if (content) d.append(content); grid.append(d); return d; };
  const moveCell = n => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = n.san;
    if (n.kind === 'main' && colorOf(n.parent.fen) === pz.solverColor) b.classList.add('solver');
    if (n === pz.cur) { b.classList.add('cur'); if (flash) b.classList.add('flash'); b.setAttribute('aria-current', 'true'); }
    b.addEventListener('click', () => goTo(n));
    return b;
  };
  let n = pz.root.children[0], open = false;
  while (n) {
    const [, side, , , , full] = n.parent.fen.split(' ');
    if (side === 'w') { cell('idx', full); cell('mv', moveCell(n)); open = true; }
    else {
      if (!open) { cell('idx', full); cell('mv dots', '…'); }
      cell('mv', moveCell(n)); open = false;
    }
    const sib = n.parent.children;
    if (sib[0] === n && sib.length > 1) {
      if (open) { cell('mv dots', '…'); open = false; }
      const v = cell('var-row');
      for (const alt of sib.slice(1)) { const span = document.createElement('span'); span.className = 'var'; line(alt, span, true); v.append(span); }
    }
    n = n.children[0];
  }
  if (open) cell('mv', '');
  moves.append(grid);
  box.replaceChildren(head, moves);
  // Keep the current move in view inside the notation box, without scrolling the page.
  const cur = box.querySelector('.cur');
  if (cur && box.scrollHeight > box.clientHeight) box.scrollTop = cur.offsetTop - box.clientHeight / 2;
}

function updateNextBtn() {
  const b = $('#pzNextPuzzle');
  const finished = pz && !pz.loading && (pz.solved || pz.revealed);
  b.textContent = finished ? 'Next Puzzle ›' : pz && !pz.loading ? `${pz.solverColor === 'white' ? 'White' : 'Black'} To Move` : 'Loading…';
  b.disabled = !finished;
  b.classList.toggle('to-move', !finished);
  b.classList.toggle('black-move', !finished && !!pz && !pz.loading && pz.solverColor === 'black');
  $('#pzSkip').hidden = finished || !pz;
  $('#pzHint').hidden = finished || !pz || pz.loading;
}

function setStatus(text, kind = '') {
  const s = $('#pzStatus');
  s.textContent = text;
  s.className = 'status' + (kind ? ' ' + kind : '');
}

/* ---------- Piece / Letter / Number grid ---------- */
const pick = { piece: null, file: null, rank: null };
function buildGrid() {
  const cols = { piece: PIECES, file: 'abcdefgh'.split('').map(f => [f, f]), rank: '12345678'.split('').map(r => [r, r]) };
  for (const [col, items] of Object.entries(cols)) {
    $(`#pzGrid [data-col="${col}"]`).replaceChildren(...items.map(([val, label]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.dataset.val = val;
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
      b.addEventListener('click', () => { pick[col] = pick[col] === val ? null : val; syncGrid(); tryGridMove(); });
      return b;
    }));
  }
}
function syncGrid() {
  for (const col of ['piece', 'file', 'rank']) $$(`#pzGrid [data-col="${col}"] button[data-val]`).forEach(b => b.setAttribute('aria-checked', String(b.dataset.val === pick[col])));
  $('#pzPick').textContent = pick.piece || pick.file || pick.rank
    ? `${pick.piece ? pieceName(pick.piece) : '—'} ${pick.file || '·'}${pick.rank || '·'}`
    : '';
}
function clearPick() { pick.piece = pick.file = pick.rank = null; syncGrid(); $('#pzChoice').hidden = true; }
// Lights the chosen buttons green (right) or red (wrong), then clears the choice.
function flashPick(kind) {
  (kind === 'ok' ? success : failure)();
  const btns = ['piece', 'file', 'rank'].map(c => pick[c] && $(`#pzGrid [data-col="${c}"] [data-val="${pick[c]}"]`)).filter(Boolean);
  clearPick();
  btns.forEach(b => { b.classList.remove('flash-ok', 'flash-bad'); void b.offsetWidth; b.classList.add(`flash-${kind}`); });
  setTimeout(() => btns.forEach(b => b.classList.remove(`flash-${kind}`)), 700);
}
// Solved: a checkmark draws itself over the notation.
function celebrate() {
  const col = $('#pzNotation').parentElement; // .note-box, positioned
  col.querySelector('.solved-check')?.remove();
  const o = document.createElement('div');
  o.className = 'solved-check'; o.setAttribute('role', 'img'); o.setAttribute('aria-label', 'Solved');
  o.style.top = '0'; o.style.bottom = '0';
  o.innerHTML = '<svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>';
  col.append(o);
  setTimeout(() => o.remove(), 1900);
}

function tryGridMove() {
  if (!pick.piece || !pick.file || !pick.rank || !pz || pz.loading) return;
  const to = pick.file + pick.rank;
  const options = new Chess(pz.cur.fen).moves({ verbose: true }).filter(m => m.piece === pick.piece && m.to === to);
  if (!options.length) { setStatus(`No ${pieceName(pick.piece).toLowerCase()} can move to ${to}.`, 'bad'); flashPick('bad'); return; }
  const froms = [...new Set(options.map(m => m.from))];
  if (froms.length > 1) return askFrom(options);
  if (options.length > 1) return askPromotion(options);
  playMove(uciOf(options[0]), { fromGrid: true });
}
function choice(labelText, buttons) {
  const box = $('#pzChoice');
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
    opts.length > 1 ? askPromotion(opts) : playMove(uciOf(opts[0]), { fromGrid: true });
  }]));
}
function askPromotion(options) {
  choice('Promote to:', ['q', 'r', 'b', 'n'].map(pc => [pieceName(pc), () => playMove(uciOf(options.find(o => o.promotion === pc)), { fromGrid: true })]));
}
$('#pzClear').addEventListener('click', clearPick);
$('#pzReveal').addEventListener('click', revealSolution);

/* ---------- Next puzzle: the next unsolved one in the current list ---------- */
function nextPuzzle() {
  const done = store.get('done', {});
  const all = currentMatches();
  // Random pick from the unsolved puzzles that match the filters (never the one open now).
  const pool = all.filter(p => !done[p[0]] && p[0] !== selectedId);
  const next = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  if (next) openPuzzle(next); else setStatus('No more unsolved puzzles with these filters.');
}
$('#pzNextPuzzle').addEventListener('click', nextPuzzle);
$('#pzSkip').addEventListener('click', nextPuzzle);

// What to say for a move; reaching the puzzle position also tells the solver whose move it is.
function moveWords(n) {
  const atPuzzle = n === pz.live && !pz.solved && !pz.revealed;
  return sanToWords(n.san) + (atPuzzle ? `. Find the best move for ${pz.solverColor === 'white' ? 'White' : 'Black'}.` : '');
}

// Speaker: reads the highlighted move aloud ("Knight to F six"), then steps to the next move.
$('#pzSpeak').addEventListener('click', () => {
  if (!pz || pz.loading) return;
  if (!canSpeak()) { setStatus('This browser cannot read moves aloud.', 'bad'); return; }
  stopReadAll();
  const target = pz.cur.san ? pz.cur : pz.cur.children[0];
  if (!target) return;
  speak(moveWords(target));
  const next = target.children[0] || target;
  if (next !== pz.cur) goTo(next);
});

// Read all: every move from the start, with a 2 second pause between. Tap again to stop;
// any other move, puzzle or tab change stops it too.
const READ_PAUSE = 2000;
let readAll = null; // the current run
function stopReadAll() {
  if (!readAll) return;
  readAll.lock?.release().catch(() => {});
  readAll = null;
  speak('');
  syncReadAll();
}
function syncReadAll() {
  const b = $('#pzReadAll');
  b.setAttribute('aria-pressed', String(!!readAll));
  b.querySelector('.lbl').textContent = readAll ? 'Stop' : 'Read all';
}
$('#pzReadAll').addEventListener('click', async () => {
  if (readAll) { stopReadAll(); return; }
  if (!pz || pz.loading) return;
  if (!canSpeak()) { setStatus('This browser cannot read moves aloud.', 'bad'); return; }
  if (!volumeOn()) { setStatus('Volume is off in Settings.', 'bad'); return; }
  const line = [];
  for (let n = pz.live; n.parent; n = n.parent) line.unshift(n);
  const run = readAll = { lock: null };
  syncReadAll();
  // Keep the phone's screen on while reading, or the reading would stop with it.
  navigator.wakeLock?.request('screen').then(l => { if (readAll === run) run.lock = l; else l.release(); }).catch(() => {});
  for (let i = 0; i < line.length; i++) {
    run.stepping = true; goTo(line[i]); run.stepping = false;
    if (line[i + 1]) preload(moveWords(line[i + 1]));
    await speakThrough(moveWords(line[i]));
    if (readAll !== run) return;
    if (line[i + 1]) await new Promise(r => setTimeout(r, READ_PAUSE));
    if (readAll !== run) return;
  }
  stopReadAll();
});

// Hint: names the piece to move and selects it in the grid.
$('#pzHint').addEventListener('click', () => {
  if (!pz || pz.loading || pz.solved || pz.revealed || pz.cur !== pz.live) {
    if (pz && pz.cur !== pz.live) setStatus('Go back to the latest move for a hint.');
    return;
  }
  const u = pz.sol[pz.step];
  const piece = new Chess(pz.cur.fen).get(u.slice(0, 2))?.type;
  if (!piece) return;
  pz.hints = (pz.hints || 0) + 1;
  pick.piece = piece; pick.file = pick.rank = null; syncGrid();
  setStatus(`Hint: move your ${pieceName(piece).toLowerCase()}.`);
});

/* ---------- Keyboard: arrow keys step through the moves ---------- */
addEventListener('keydown', e => {
  if (activeTab !== 'puzzles' || !pz || pz.loading || e.target.closest('input,select,textarea')) return;
  if (e.key === 'ArrowLeft' && pz.cur.parent) { e.preventDefault(); goTo(pz.cur.parent); }
  else if (e.key === 'ArrowRight' && pz.cur.children[0]) { e.preventDefault(); goTo(pz.cur.children[0]); }
});

// Small arrows above the puzzle board: first / previous / next / last move.
const pzNav = fn => () => { if (pz && !pz.loading) { const n = fn(pz.cur); if (n && n !== pz.cur) goTo(n); } };
$('#pzNavFirst').addEventListener('click', pzNav(() => pz.root.children[0]));
$('#pzNavPrev').addEventListener('click', pzNav(c => (c.parent && c.parent !== pz.root ? c.parent : null)));
$('#pzNavNext').addEventListener('click', pzNav(c => c.children[0]));
$('#pzNavLast').addEventListener('click', pzNav(() => mainLineEnd(pz.root)));

/* ---------- Eval bar (Stockfish.js) ---------- */
function updateEval() {
  const bar = $('#evalBar');
  const fill = bar.querySelector('.fill'), lbl = bar.querySelector('.lbl');
  if (!(activeTab === 'puzzles' && shown.puzzles && pz && !pz.loading)) { engine?.stop(); return; }
  // Like Lichess, the evaluation stays hidden until the puzzle is solved or its solution shown.
  if (!pz.solved && !pz.revealed) {
    bar.classList.add('locked'); lbl.textContent = '';
    bar.title = 'Evaluation appears after you solve the puzzle';
    engine?.stop(); return;
  }
  bar.classList.remove('locked'); bar.title = 'Evaluation (Stockfish)';
  clearTimeout(evalTimer);
  evalTimer = setTimeout(() => {
    const g = new Chess(pz.cur.fen);
    if (g.isCheckmate()) { fill.style.height = (colorOf(pz.cur.fen) === 'white' ? 0 : 100) + '%'; lbl.textContent = '#'; return; }
    if (g.isDraw()) { fill.style.height = '50%'; lbl.textContent = '½'; return; }
    try { engine = engine || new Engine(); } catch { return; }
    engine.analyse(pz.cur.fen, 16, info => {
      if (info.done || (info.cp == null && info.mate == null)) return;
      fill.style.height = (winShare(info) * 100).toFixed(1) + '%';
      lbl.textContent = evalLabel(info);
    });
  }, 150);
}

/* ======================================================================
   Puzzle library and filters
   ====================================================================== */
const F = {
  opening: $('#opening'), search: $('#openingSearch'), variation: $('#variation'),
  visMin: $('#visMin'), visMax: $('#visMax'), ratMin: $('#ratMin'), ratMax: $('#ratMax'),
};
let index = null, current = null;
const ANY = '__any';
const cache = new Map();
const saved = store.get('filters', {});
const movesBefore = p => Math.ceil(p[5] / 2);
const solutionLen = p => Math.ceil((p[2].split(' ').length - 1) / 2);

async function loadIndex() {
  try {
    const r = await fetch('/data/index.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    index = await r.json();
  } catch { $('#noData').hidden = false; return; }
  $('#filters').hidden = false;
  $('#results').hidden = false;
  fillOpenings('');
  const start = index.openings.find(o => o.key === saved.opening) || { key: ANY }; // default: Any Opening
  F.opening.value = start.key;
  for (const k of ['visMin', 'visMax', 'ratMin', 'ratMax']) if (saved[k]) F[k].value = saved[k];
  if (saved.lens) $$('#lenChips input').forEach(c => { c.checked = saved.lens.includes(c.value); });
  await pickOpening(start.key, saved.variation);
}
function fillOpenings(q) {
  const term = q.trim().toLowerCase(), keep = F.opening.value;
  F.opening.innerHTML = '';
  if (!term || 'any opening'.includes(term)) F.opening.add(new Option('Any Opening', ANY));
  for (const o of index.openings) if (!term || o.name.toLowerCase().includes(term)) F.opening.add(new Option(`${o.name} (${o.count})`, o.key));
  if ([...F.opening.options].some(o => o.value === keep)) F.opening.value = keep;
}
// Puzzle order is shuffled once, the first time the app is used (and again after a reset),
// then stays the same on this device: each puzzle's place comes from its id and a saved random seed.
let seed = store.get('seed', null);
if (seed === null) { seed = Math.floor(Math.random() * 2 ** 32); store.set('seed', seed); }
function shuffle(puzzles) {
  const place = id => {
    let h = seed ^ 2166136261;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  };
  const places = new Map(puzzles.map(p => [p, place(p[0])]));
  puzzles.sort((a, b) => places.get(a) - places.get(b));
}
async function pickOpening(key, variation = 'all') {
  if (!cache.has(key)) {
    const r = await fetch(key === ANY ? '/data/any.json' : `/data/o/${key}.json`), data = await r.json();
    shuffle(data.puzzles);
    cache.set(key, data);
  }
  current = cache.get(key);
  if (key === ANY) loadRestOfAny(current);
  F.variation.innerHTML = '';
  F.variation.add(new Option('All variations', 'all'));
  F.variation.disabled = !!current.any;
  if (!current.any) current.variations.forEach((v, i) => F.variation.add(new Option(`${v.name} (${v.count})`, String(i))));
  F.variation.value = [...F.variation.options].some(o => o.value === String(variation)) ? String(variation) : 'all';
  renderList();
}
// Any Opening starts with a small batch; the rest of the library joins it in the background.
async function loadRestOfAny(any) {
  if (any.more) return;
  any.more = true;
  try {
    const r = await fetch('/data/any-more.json');
    if (!r.ok) throw new Error(r.status);
    const rest = await r.json(), base = any.variations.length, have = new Set(any.puzzles.map(p => p[0]));
    any.variations.push(...rest.variations);
    for (const p of rest.puzzles) if (!have.has(p[0])) { p[6] += base; any.puzzles.push(p); }
    // Mix the new ones in, keeping the open puzzle at the top of the list.
    shuffle(any.puzzles);
    const at = any.puzzles.findIndex(p => p[0] === selectedId);
    if (at > 0) any.puzzles.unshift(...any.puzzles.splice(at, 1));
    if (current === any) renderList();
  } catch { any.more = false; } // offline: keep the starter batch, try again next time
}
function readFilters() {
  let vMin = +F.visMin.value, vMax = +F.visMax.value, rMin = +F.ratMin.value, rMax = +F.ratMax.value;
  if (vMin > vMax) [vMin, vMax] = [vMax, vMin];
  if (rMin > rMax) [rMin, rMax] = [rMax, rMin];
  return { vMin, vMax, rMin, rMax, lens: $$('#lenChips input').filter(c => c.checked).map(c => c.value), variation: F.variation.value };
}
function currentMatches() {
  if (!current) return [];
  const f = readFilters();
  return current.puzzles.filter(p => {
    if (p[3] < f.rMin || p[3] > f.rMax) return false;
    const mb = movesBefore(p), sl = Math.min(4, solutionLen(p));
    return mb >= f.vMin && (f.vMax >= 20 || mb <= f.vMax)
      && f.lens.includes(String(sl)) && (f.variation === 'all' || String(p[6]) === f.variation);
  });
}
function puzzleItem(p, doneInfo) {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-current', String(p[0] === selectedId));
  const r = document.createElement('span'); r.className = 'r'; r.textContent = p[3];
  const meta = document.createElement('span'); meta.className = 'meta';
  const vName = p[6] >= 0 ? current.variations[p[6]].name : current.name;
  meta.textContent = `${vName} · ${movesBefore(p)} moves in · ${solutionLen(p)} to find`;
  const end = document.createElement('span');
  if (doneInfo) { end.className = 'tick'; end.textContent = doneInfo.revealed ? 'shown' : '✓'; }
  else {
    const a = document.createElement('a');
    a.href = `https://lichess.org/training/${encodeURIComponent(p[0])}`; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Lichess';
    a.addEventListener('click', e => e.stopPropagation());
    end.append(a);
  }
  b.append(r, meta, end);
  b.addEventListener('click', () => openPuzzle(p));
  li.append(b);
  return li;
}
function renderList() {
  if (!current) return;
  const f = readFilters();
  $('#visVal').textContent = f.vMax >= 20 ? `${f.vMin} to 20+` : `${f.vMin} to ${f.vMax}`;
  $('#ratVal').textContent = `${f.rMin} to ${f.rMax}`;
  store.set('filters', { opening: F.opening.value, variation: f.variation, visMin: F.visMin.value, visMax: F.visMax.value, ratMin: F.ratMin.value, ratMax: F.ratMax.value, lens: f.lens });
  const done = store.get('done', {});
  const matches = currentMatches();
  const todo = matches.filter(p => !done[p[0]]), finished = matches.filter(p => done[p[0]]);
  $('#matchCount').textContent = `${todo.length.toLocaleString()} to do`;
  const list = $('#list');
  list.replaceChildren(...todo.slice(0, 50).map(p => puzzleItem(p)));
  if (todo.length > 50) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = `Showing 50 of ${todo.length.toLocaleString()}.`; list.append(li); }
  $('#doneSummary').textContent = `Completed (${finished.length})`;
  finished.sort((a, b) => done[b[0]].at - done[a[0]].at);
  $('#doneList').replaceChildren(...finished.slice(0, 100).map(p => puzzleItem(p, done[p[0]])));
  if (!pz && todo[0]) openPuzzle(todo[0]);
}
F.search.addEventListener('input', () => fillOpenings(F.search.value));
F.opening.addEventListener('change', () => F.opening.value && pickOpening(F.opening.value));
F.variation.addEventListener('change', renderList);
for (const k of ['visMin', 'visMax', 'ratMin', 'ratMax']) F[k].addEventListener('input', renderList);
$('#lenChips').addEventListener('change', renderList);
$$('[data-preset]').forEach(b => b.addEventListener('click', () => { const [lo, hi] = b.dataset.preset.split('-'); F.ratMin.value = lo; F.ratMax.value = hi; renderList(); }));
$('#filters').addEventListener('submit', e => e.preventDefault());

color = initColor({ $, store, setBoard });
addEventListener('keydown', e => { if (activeTab === 'color' && !e.target.closest('input,select,textarea,dialog') && !e.ctrlKey && !e.metaKey && !e.altKey) color.key(e); });
play = initPlay({ $, $$, store, setBoard, legalDests, isActive: () => activeTab === 'play' });
buildGrid();
showTab(store.get('tab', 'puzzles'));
loadIndex();

/* ======================================================================
   Voice input (microphone): one shared mic, answering on whichever tab is open
   ====================================================================== */
const micBtns = ['#pzMic', '#plMic', '#coMic'].map(s => $(s));
function syncMic(on, err) {
  micBtns.forEach(b => b.setAttribute('aria-pressed', String(on)));
  if (err) (activeTab === 'play' ? play.say(err) : activeTab === 'puzzles' ? setStatus(err, 'bad') : ($('#coFeedback').textContent = err));
}
function onHeard(alts) {
  if (activeTab === 'color') {
    const c = alts.map(parseColor).find(Boolean);
    if (c) color.answer(c); else { $('#coFeedback').textContent = `Heard “${alts[0]}”. Say “white” or “black”.`; $('#coFeedback').className = 'status bad'; }
    return;
  }
  const parsed = alts.map(parseMove).find(Boolean);
  if (activeTab === 'play') { if (!play.voice(parsed)) play.say(`Heard “${alts[0]}”. Try “knight f6” or “e4”.`); return; }
  if (!pz || pz.loading) return;
  if (!parsed) { setStatus(`Heard “${alts[0]}”. Try “knight f6” or “e4”.`, 'bad'); return; }
  if (parsed.castle) Object.assign(parsed, { piece: 'k', file: parsed.castle === 'k' ? 'g' : 'c', rank: colorOf(pz.cur.fen) === 'white' ? '1' : '8' });
  for (const c of ['piece', 'file', 'rank']) if (parsed[c]) pick[c] = parsed[c];
  syncGrid(); tryGridMove();
}
if (canListen()) micBtns.forEach(b => b.addEventListener('click', () => (stopReadAll(), isListening() ? stopListening() : listen(onHeard, syncMic))));

/* ======================================================================
   Settings (cog, top right): volume, microphone, voice, hotkeys, reset
   ====================================================================== */
const dlg = $('#settingsDlg');
const volumeOn = () => store.get('volume', true);
const micOn = () => store.get('mic', true);
const HK_DEFAULT = { read: '1', voice: '2', first: '3', last: '4' };
let hotkeys = { ...HK_DEFAULT, ...store.get('hotkeys', {}) };
let capturing = null;

function applyMic() {
  const show = canListen() && micOn();
  micBtns.forEach(b => { b.hidden = !show; });
  if (!show && isListening()) stopListening();
}
function fillVoices() {
  const s = getVoiceSettings(), sel = $('#voiceMode');
  const edge = browserVoices().some(v => /Ava/i.test(v.name) && /Microsoft/i.test(v.name) && /Online|Natural/i.test(v.name));
  const opts = [['auto', 'Automatic (recommended)'], ['azure', 'Ava, from Azure (any browser)']];
  if (edge) opts.push(['edge', 'Ava, built into Edge']);
  for (const v of browserVoices()) opts.push(['browser:' + v.name, `${v.name} (${v.lang})`]);
  sel.replaceChildren(...opts.map(([v, l]) => new Option(l, v)));
  sel.value = s.mode === 'browser' ? 'browser:' + s.browserVoice : s.mode;
  if (!sel.value) sel.value = 'auto';
  $('#voiceRate').value = s.rate;
  $('#voiceRateVal').textContent = s.rate.toFixed(1) + '×';
}
const keyLabel = k => (k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k);
function fillSettings() {
  $('#setVolume').checked = volumeOn();
  $('#setMic').checked = micOn(); $('#setMic').disabled = !canListen();
  $('#micNote').textContent = canListen() ? '' : '(needs Chrome, Edge or Safari)';
  $$('#settingsDlg .switch .sw-lbl').forEach(l => { l.textContent = l.parentElement.querySelector('input').checked ? 'On' : 'Off'; });
  $('#sfxToggle').checked = sfxOn();
  $$('[data-hk]').forEach(b => { b.textContent = capturing === b.dataset.hk ? 'Press a key…' : keyLabel(hotkeys[b.dataset.hk]); b.classList.toggle('capturing', capturing === b.dataset.hk); });
  fillVoices();
}
function saveVoice() {
  const v = $('#voiceMode').value, s = getVoiceSettings();
  if (v.startsWith('browser:')) { s.mode = 'browser'; s.browserVoice = v.slice(8); } else s.mode = v;
  s.rate = +$('#voiceRate').value;
  setVoiceSettings(s);
  $('#voiceRateVal').textContent = s.rate.toFixed(1) + '×';
}
$('#settingsBtn').addEventListener('click', () => { capturing = null; resetArmed = false; $('#resetData').textContent = 'Reset'; fillSettings(); dlg.showModal(); });
$('#setVolume').addEventListener('change', e => { store.set('volume', e.target.checked); if (!e.target.checked) { stopReadAll(); speak(''); } fillSettings(); });
$('#setMic').addEventListener('change', e => { store.set('mic', e.target.checked); applyMic(); fillSettings(); });
$('#voiceMode').addEventListener('change', saveVoice);
$('#voiceRate').addEventListener('input', saveVoice);
$('#voiceTest').addEventListener('click', () => speak('Knight to F six'));
$('#sfxToggle').addEventListener('change', e => { setSfx(e.target.checked); if (e.target.checked) success(); });
onVoicesChanged(() => { if (dlg.open) fillVoices(); });

// Hotkeys: click a key button, then press the new key (Esc cancels).
$$('[data-hk]').forEach(b => b.addEventListener('click', () => { capturing = capturing === b.dataset.hk ? null : b.dataset.hk; fillSettings(); }));
$('#hkDefaults').addEventListener('click', () => { hotkeys = { ...HK_DEFAULT }; store.set('hotkeys', hotkeys); capturing = null; fillSettings(); });
dlg.addEventListener('keydown', e => {
  if (!capturing) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key !== 'Escape' && !['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    for (const [name, v] of Object.entries(hotkeys)) if (v === k && name !== capturing) hotkeys[name] = ''; // a key does one thing
    hotkeys[capturing] = k; store.set('hotkeys', hotkeys);
  }
  capturing = null; fillSettings();
});

// Reset: puts the whole app back to defaults. Two taps, so it can't happen by accident.
let resetArmed = false;
$('#resetData').addEventListener('click', e => {
  if (!resetArmed) { resetArmed = true; e.target.textContent = 'Tap again to confirm'; return; }
  // Everything the app has saved: progress, games, stats, filters, layout and all settings.
  stopReadAll();
  store.set = () => {}; // nothing still running (a computer move, a loading puzzle) may save again before the reload
  $('#filters').reset(); // some browsers put form values back after a reload
  try { Object.keys(localStorage).filter(k => k.startsWith('bct.')).forEach(k => localStorage.removeItem(k)); } catch {}
  location.reload();
});

// What the hotkeys do on each tab.
function mainLineEnd(n) { while (n.children[0]) n = n.children[0]; return n; }
const actions = {
  read: () => (activeTab === 'puzzles' ? $('#pzSpeak').click() : activeTab === 'play' ? play.readStep() : color.readSquare()),
  voice: () => { const b = micBtns.find(x => !x.hidden); if (b) b.click(); },
  first: () => { if (activeTab === 'puzzles' && pz && !pz.loading && pz.root.children[0]) goTo(pz.root.children[0]); else if (activeTab === 'play') play.first(); },
  last: () => { if (activeTab === 'puzzles' && pz && !pz.loading) goTo(mainLineEnd(pz.root)); else if (activeTab === 'play') play.last(); },
};
addEventListener('keydown', e => {
  if (dlg.open || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input,select,textarea')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const name = Object.keys(hotkeys).find(n => hotkeys[n] && hotkeys[n] === k);
  if (name) { e.preventDefault(); actions[name](); }
});
applyMic();

/* ---------- Offline: cache the app so it opens without a connection ---------- */
if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
