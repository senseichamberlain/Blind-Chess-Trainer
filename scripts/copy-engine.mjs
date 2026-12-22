// Copies the public Stockfish.js "lite single-threaded" build (npm package "stockfish", GPL-3.0)
// into public/engine so Vite serves it as a static file for the browser's Web Worker.
import fs from 'node:fs';
const src = 'node_modules/stockfish/bin', out = 'public/engine';
fs.mkdirSync(out, { recursive: true });
for (const f of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) fs.copyFileSync(`${src}/${f}`, `${out}/${f}`);
fs.copyFileSync('node_modules/stockfish/Copying.txt', `${out}/COPYING.txt`);
console.log('Stockfish lite (single-threaded) copied to public/engine');
