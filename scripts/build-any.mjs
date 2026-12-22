// Builds public/data/any.json for the "Any Opening" choice: the most popular
// puzzles from every opening, in one small file (the full library is ~13 MB).
// Same shape as an opening file; every puzzle's variation index points at a
// full "Opening: Variation" name. Run after build-puzzles.mjs.
import fs from 'node:fs';
import path from 'node:path';

const PER_OPENING = 100;
const DIR = path.join('public', 'data');
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
const variations = [], puzzles = [];
for (const o of index.openings) {
  const f = JSON.parse(fs.readFileSync(path.join(DIR, 'o', o.key + '.json'), 'utf8'));
  const map = new Map();
  const idx = v => {
    const name = v >= 0 ? `${f.name}: ${f.variations[v].name}` : f.name;
    if (!map.has(name)) { map.set(name, variations.length); variations.push({ name, count: 0 }); }
    return map.get(name);
  };
  const top = [...f.puzzles].sort((a, b) => b[4] - a[4]).slice(0, PER_OPENING);
  for (const p of top) { const i = idx(p[6]); variations[i].count++; puzzles.push([...p.slice(0, 6), i]); }
}
fs.writeFileSync(path.join(DIR, 'any.json'), JSON.stringify({ name: 'Any Opening', any: true, variations, puzzles }));
console.log(`any.json: ${puzzles.length} puzzles from ${index.openings.length} openings`);
