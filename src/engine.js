// Thin wrapper around the public Stockfish.js web build (lite, single-threaded),
// running in a Web Worker so the page stays responsive.
// Scores are reported from White's point of view.

export class Engine {
  constructor(path = '/engine/stockfish-19-lite-single.js') {
    this.worker = new Worker(path);
    this.ready = false;
    this.queue = null;
    this.job = 0;
    this.listener = null;
    this.worker.onmessage = e => this.onLine(String(e.data));
    this.worker.postMessage('uci');
    this.worker.postMessage('isready');
  }

  onLine(line) {
    if (line === 'readyok') {
      this.ready = true;
      if (this.queue) { const q = this.queue; this.queue = null; q(); }
      return;
    }
    if (!this.listener) return;
    if (line.startsWith('info') && line.includes(' score ')) {
      const depth = +(line.match(/ depth (\d+)/) || [])[1];
      const cp = line.match(/ score cp (-?\d+)/);
      const mate = line.match(/ score mate (-?\d+)/);
      const pv = (line.match(/ pv (.+)$/) || [])[1];
      const sign = this.turn === 'w' ? 1 : -1;
      this.listener({ depth, cp: cp ? sign * +cp[1] : null, mate: mate ? sign * +mate[1] : null, pv, done: false });
    } else if (line.startsWith('bestmove')) {
      this.listener({ done: true, bestmove: line.split(' ')[1] });
    }
  }

  /** Analyse a position; onInfo receives updates until { done: true }. */
  analyse(fen, depth, onInfo) {
    if (!this.ready) { this.queue = () => this.analyse(fen, depth, onInfo); return; }
    this.worker.postMessage('stop');
    this.turn = fen.split(' ')[1];
    this.listener = onInfo;
    this.worker.postMessage('position fen ' + fen);
    this.worker.postMessage('go depth ' + depth);
  }

  /** Pick a move: opts are UCI options ([name, value] pairs), go is the search command. */
  bestMove(fen, opts, go, onMove) {
    if (!this.ready) { this.queue = () => this.bestMove(fen, opts, go, onMove); return; }
    this.worker.postMessage('stop');
    this.turn = fen.split(' ')[1];
    for (const [k, v] of opts) this.worker.postMessage(`setoption name ${k} value ${v}`);
    this.listener = info => { if (info.done) { this.listener = null; onMove(info.bestmove); } };
    this.worker.postMessage('position fen ' + fen);
    this.worker.postMessage(go);
  }

  stop() { this.listener = null; this.worker.postMessage('stop'); }
}

/** Lichess's formula for turning centipawns into a win share (0 to 1, White's view). */
export function winShare({ cp, mate }) {
  if (mate != null) return mate > 0 ? 1 : 0;
  if (cp == null) return 0.5;
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

export function evalLabel({ cp, mate }) {
  if (mate != null) return (mate > 0 ? '' : '-') + 'M' + Math.abs(mate);
  if (cp == null) return '';
  const v = cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}
