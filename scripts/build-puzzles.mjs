// Builds the opening-puzzle library from the Lichess puzzle database.
//
// Usage (what the GitHub Action runs):
//   curl -sL https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | node scripts/build-puzzles.mjs
// or with a local, already-decompressed file:
//   node scripts/build-puzzles.mjs path/to/lichess_db_puzzle.csv
//
// Input columns (header row): PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
// The Lichess puzzle database is released under CC0 (public domain).
//
// Output (committed to the repo, served by Vercel as static files):
//   public/data/index.json          list of openings and variations with counts
//   public/data/o/<opening>.json     puzzles for one opening family
//
// Each puzzle is stored as a compact array:
//   [id, fen, moves, rating, popularity, pliesBefore, variationIndex]
//   fen         position before the opponent's first move (as in the database)
//   moves       UCI moves: the opponent's move, then the solution alternating with replies
//   pliesBefore half-moves played before the solver's first move (includes the opponent's move)
//   variationIndex index into that opening's variations list, or -1 for the main family tag only

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const OUT = path.resolve('public/data');
const MAX_PER_OPENING = 2500;     // keeps each file small; the most popular puzzles are kept
const MIN_PLAYS = 100;            // skip puzzles with very few plays
const MAX_RATING_DEVIATION = 100; // skip puzzles whose rating is still uncertain

const input = process.argv[2] ? fs.createReadStream(process.argv[2]) : process.stdin;
const rl = readline.createInterface({ input, crlfDelay: Infinity });

const nice = tag => tag.replace(/_/g, ' ');
const families = new Map(); // familyTag -> { variations: Map(tag -> index), puzzles: [] }
let header = null, rows = 0, kept = 0;

for await (const line of rl) {
  if (!line) continue;
  const cols = line.split(',');
  if (!header) {
    header = Object.fromEntries(cols.map((c, i) => [c.trim(), i]));
    if (header.PuzzleId === undefined) {
      // No header row: assume the documented column order.
      header = { PuzzleId: 0, FEN: 1, Moves: 2, Rating: 3, RatingDeviation: 4, Popularity: 5, NbPlays: 6, Themes: 7, GameUrl: 8, OpeningTags: 9 };
    } else continue;
  }
  rows++;
  const themes = (cols[header.Themes] || '').split(' ');
  const openingTags = (cols[header.OpeningTags] || '').trim().split(' ').filter(Boolean);
  if (!themes.includes('opening') || openingTags.length === 0) continue;
  if (+cols[header.NbPlays] < MIN_PLAYS || +cols[header.RatingDeviation] > MAX_RATING_DEVIATION) continue;

  const fen = cols[header.FEN];
  const moves = cols[header.Moves];
  const f = fen.split(' ');
  const fullmove = parseInt(f[5], 10) || 1;
  const pliesBefore = (fullmove - 1) * 2 + (f[1] === 'b' ? 1 : 0) + 1;

  const family = openingTags[0];
  const variation = openingTags[1] || null;
  if (!families.has(family)) families.set(family, { variations: new Map(), puzzles: [] });
  const fam = families.get(family);
  let vIdx = -1;
  if (variation) {
    if (!fam.variations.has(variation)) fam.variations.set(variation, fam.variations.size);
    vIdx = fam.variations.get(variation);
  }
  fam.puzzles.push([cols[header.PuzzleId], fen, moves, +cols[header.Rating], +cols[header.Popularity], pliesBefore, vIdx]);
  kept++;
}

fs.rmSync(path.join(OUT, 'o'), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'o'), { recursive: true });

const index = { generated: new Date().toISOString().slice(0, 10), source: 'Lichess puzzle database (CC0)', openings: [] };
for (const [family, fam] of families) {
  fam.puzzles.sort((a, b) => b[4] - a[4]);
  const puzzles = fam.puzzles.slice(0, MAX_PER_OPENING);
  // Re-index variations that survived the cap, most common first.
  const counts = new Map();
  for (const p of puzzles) if (p[6] >= 0) counts.set(p[6], (counts.get(p[6]) || 0) + 1);
  const oldNames = [...fam.variations.keys()];
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => i);
  const remap = new Map(order.map((oldI, newI) => [oldI, newI]));
  for (const p of puzzles) p[6] = p[6] >= 0 ? remap.get(p[6]) : -1;
  const variations = order.map(i => {
    const tag = oldNames[i];
    const name = nice(tag.startsWith(family + '_') ? tag.slice(family.length + 1) : tag);
    return { name, count: counts.get(i) };
  });
  const key = family.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  fs.writeFileSync(path.join(OUT, 'o', key + '.json'), JSON.stringify({ name: nice(family), variations, puzzles }));
  index.openings.push({ key, name: nice(family), count: puzzles.length, variations: variations.length });
}
index.openings.sort((a, b) => b.count - a.count);
index.total = index.openings.reduce((s, o) => s + o.count, 0);
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
console.log(`Read ${rows} puzzles, ${kept} opening puzzles matched, ${index.total} kept across ${index.openings.length} openings.`);
