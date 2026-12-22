import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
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

/* Boards are created lazily, the first time a tab's board is shown. */
const boards = {};
const boardState = { puzzles: { fen: 'start' }, play: { fen: 'start' }, color: { fen: '8/8/8/8/8/8/8/8 w - - 0 1' } };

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
function showTab(name) {
  tabs.forEach(t => {
    $('#tab-' + t).setAttribute('aria-selected', String(t === name));
    $('#panel-' + t).hidden = t !== name;
  });
  store.set('tab', name);
  if (boards[name]) requestAnimationFrame(() => boards[name].redrawAll());
}
tabs.forEach((t, i) => {
  const b = $('#tab-' + t);
  b.addEventListener('click', () => showTab(t));
  b.addEventListener('keydown', e => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; showTab(n); $('#tab-' + n).focus(); }
  });
});
showTab(store.get('tab', 'puzzles'));

/* ---------- Boards (chessground, Lichess default look) ---------- */
function ensureBoard(name) {
  if (boards[name]) return boards[name];
  const el = document.querySelector(`[data-board="${name}"] .board`);
  boards[name] = Chessground(el, { viewOnly: true, coordinates: true, animation: { duration: 200 }, ...boardState[name] });
  return boards[name];
}
function setBoard(name, cfg) {
  Object.assign(boardState[name], cfg);
  if (boards[name]) boards[name].set(cfg);
}
$$('[data-show]').forEach(input => {
  const name = input.dataset.show;
  const apply = () => {
    document.querySelector(`[data-board="${name}"]`).hidden = !input.checked;
    document.querySelector(`[data-boardoff="${name}"]`).hidden = input.checked;
    if (input.checked) requestAnimationFrame(() => ensureBoard(name).redrawAll());
  };
  input.checked = store.get('show.' + name, false);
  input.addEventListener('change', () => { store.set('show.' + name, input.checked); apply(); });
  apply();
});
addEventListener('resize', () => Object.values(boards).forEach(b => b.redrawAll()));

/* ---------- Puzzle library and filters ---------- */
const F = {
  opening: $('#opening'), search: $('#openingSearch'), variation: $('#variation'),
  visMin: $('#visMin'), visMax: $('#visMax'), ratMin: $('#ratMin'), ratMax: $('#ratMax'),
};
let index = null, current = null, selectedId = null;
const cache = new Map();
const saved = store.get('filters', {});

const movesBefore = p => Math.ceil(p[5] / 2);                   // full moves to visualize
const solutionLen = p => Math.ceil((p[2].split(' ').length - 1) / 2); // solver's moves

async function loadIndex() {
  try {
    const r = await fetch('/data/index.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    index = await r.json();
  } catch {
    $('#noData').hidden = false;
    return;
  }
  $('#filters').hidden = false;
  $('#results').hidden = false;
  $('#dataNote').textContent = `Library updated ${index.generated}`;
  fillOpenings('');
  const start = index.openings.find(o => o.key === saved.opening) || index.openings[0];
  F.opening.value = start.key;
  for (const k of ['visMin', 'visMax', 'ratMin', 'ratMax']) if (saved[k]) F[k].value = saved[k];
  if (saved.lens) $$('#lenChips input').forEach(c => { c.checked = saved.lens.includes(c.value); });
  await pickOpening(start.key, saved.variation);
}

function fillOpenings(q) {
  const term = q.trim().toLowerCase();
  const keep = F.opening.value;
  F.opening.innerHTML = '';
  for (const o of index.openings) {
    if (term && !o.name.toLowerCase().includes(term)) continue;
    const opt = new Option(`${o.name} (${o.count})`, o.key);
    F.opening.add(opt);
  }
  if ([...F.opening.options].some(o => o.value === keep)) F.opening.value = keep;
}

async function pickOpening(key, variation = 'all') {
  if (!cache.has(key)) {
    const r = await fetch(`/data/o/${key}.json`);
    cache.set(key, await r.json());
  }
  current = cache.get(key);
  F.variation.innerHTML = '';
  F.variation.add(new Option('All variations', 'all'));
  current.variations.forEach((v, i) => F.variation.add(new Option(`${v.name} (${v.count})`, String(i))));
  F.variation.value = [...F.variation.options].some(o => o.value === String(variation)) ? String(variation) : 'all';
  render();
}

function readFilters() {
  let vMin = +F.visMin.value, vMax = +F.visMax.value, rMin = +F.ratMin.value, rMax = +F.ratMax.value;
  if (vMin > vMax) [vMin, vMax] = [vMax, vMin];
  if (rMin > rMax) [rMin, rMax] = [rMax, rMin];
  const lens = $$('#lenChips input').filter(c => c.checked).map(c => c.value);
  return { vMin, vMax, rMin, rMax, lens, variation: F.variation.value };
}

function render() {
  if (!current) return;
  const f = readFilters();
  $('#visVal').textContent = f.vMax >= 20 ? `${f.vMin} to 20+` : `${f.vMin} to ${f.vMax}`;
  $('#ratVal').textContent = `${f.rMin} to ${f.rMax}`;
  store.set('filters', { opening: F.opening.value, variation: f.variation, visMin: F.visMin.value, visMax: F.visMax.value, ratMin: F.ratMin.value, ratMax: F.ratMax.value, lens: f.lens });

  const matches = current.puzzles.filter(p => {
    const mb = movesBefore(p), sl = Math.min(4, solutionLen(p));
    return p[3] >= f.rMin && p[3] <= f.rMax
      && mb >= f.vMin && (f.vMax >= 20 || mb <= f.vMax)
      && f.lens.includes(String(sl))
      && (f.variation === 'all' || String(p[6]) === f.variation);
  });
  $('#matchCount').textContent = `${matches.length.toLocaleString()} puzzle${matches.length === 1 ? '' : 's'}`;
  const list = $('#list');
  list.replaceChildren(...matches.slice(0, 50).map(p => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-current', String(p[0] === selectedId));
    const r = document.createElement('span'); r.className = 'r'; r.textContent = p[3];
    const meta = document.createElement('span'); meta.className = 'meta';
    const vName = p[6] >= 0 ? current.variations[p[6]].name : current.name;
    const sl = solutionLen(p);
    meta.textContent = `${vName} · ${movesBefore(p)} moves in · ${sl} to find`;
    const a = document.createElement('a');
    a.href = `https://lichess.org/training/${encodeURIComponent(p[0])}`;
    a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Lichess';
    a.addEventListener('click', e => e.stopPropagation());
    b.append(r, meta, a);
    b.addEventListener('click', () => { selectPuzzle(p); render(); });
    li.append(b);
    return li;
  }));
  if (matches.length > 50) {
    const li = document.createElement('li'); li.className = 'muted'; li.textContent = `Showing 50 of ${matches.length.toLocaleString()}.`;
    list.append(li);
  }
  if (!matches.some(p => p[0] === selectedId) && matches[0]) selectPuzzle(matches[0]);
}

// Show the puzzle's starting position: the opponent's first move is played and highlighted,
// with the board turned to the solver's side.
function selectPuzzle(p) {
  selectedId = p[0];
  const g = new Chess(p[1]);
  const first = p[2].split(' ')[0];
  g.move({ from: first.slice(0, 2), to: first.slice(2, 4), promotion: first[4] });
  setBoard('puzzles', { fen: g.fen(), lastMove: [first.slice(0, 2), first.slice(2, 4)], orientation: g.turn() === 'w' ? 'white' : 'black', check: g.inCheck() });
}

F.search.addEventListener('input', () => fillOpenings(F.search.value));
F.opening.addEventListener('change', () => F.opening.value && pickOpening(F.opening.value));
F.variation.addEventListener('change', render);
for (const k of ['visMin', 'visMax', 'ratMin', 'ratMax']) F[k].addEventListener('input', render);
$('#lenChips').addEventListener('change', render);
$$('[data-preset]').forEach(b => b.addEventListener('click', () => {
  const [lo, hi] = b.dataset.preset.split('-');
  F.ratMin.value = lo; F.ratMax.value = hi; render();
}));
$('#filters').addEventListener('submit', e => e.preventDefault());

loadIndex();
