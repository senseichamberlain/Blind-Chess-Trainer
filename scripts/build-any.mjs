// Builds the "Any Opening" choice: every puzzle from every opening, mixed together.
//   public/data/any.json       a starter batch, small enough to open the app quickly
//   public/data/any-more.json  all the rest, loaded in the background by the app
// Same shape as an opening file; every puzzle's variation index points at a
// full "Opening: Variation" name in its own file. Run after build-puzzles.mjs.
import fs from 'node:fs';
import path from 'node:path';

const STARTER = 11000;
const DIR = path.join('public', 'data');
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));

// A shuffle that comes out the same every time: order by a hash of the puzzle id.
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); return (h ^ (h >>> 13)) >>> 0; };
const all = [];
for (const o of index.openings) {
  const f = JSON.parse(fs.readFileSync(path.join(DIR, 'o', o.key + '.json'), 'utf8'));
  for (const p of f.puzzles) all.push({ h: hash(p[0]), p, name: p[6] >= 0 ? `${f.name}: ${f.variations[p[6]].name}` : f.name });
}
all.sort((a, b) => a.h - b.h || (a.p[0] < b.p[0] ? -1 : 1));

function write(file, items) {
  const map = new Map(), variations = [], puzzles = [];
  for (const { p, name } of items) {
    if (!map.has(name)) { map.set(name, variations.length); variations.push({ name, count: 0 }); }
    const i = map.get(name);
    variations[i].count++; puzzles.push([...p.slice(0, 6), i]);
  }
  fs.writeFileSync(path.join(DIR, file), JSON.stringify({ name: 'Any Opening', any: true, variations, puzzles }));
  console.log(`${file}: ${puzzles.length} puzzles`);
}
write('any.json', all.slice(0, STARTER));
write('any-more.json', all.slice(STARTER));
