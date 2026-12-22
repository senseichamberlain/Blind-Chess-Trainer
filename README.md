# Blind Chess Trainer

Blindfold chess training in the browser: opening puzzles from Lichess, play against Stockfish at any Elo, and a square-color drill. Every tab has a **Show board** switch for practice, and a layout toggle (top right) switches between the desktop and mobile layouts; the default follows the screen's shape.

## Build phases
1. **App shell (done):** tabs, layouts, Lichess-style board, puzzle import and filters
2. Puzzles: Piece / Letter / Number input grid, Previous · Last move · Next, answer checking
3. Play vs computer: Stockfish.js with an Elo slider
4. Color drill, voice input, read-aloud (Edge Ava / Azure), offline install

## Puzzle library
`scripts/build-puzzles.mjs` reads the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0), keeps puzzles tagged `opening`, and writes `public/data/index.json` plus one file per opening in `public/data/o/`. The **Import Lichess puzzles** GitHub Action runs it on the 3rd of each month, or any time from the Actions tab → *Run workflow*, and commits the result; Vercel redeploys automatically.

## Development
```
npm install
npm run dev
```
Built with [Vite](https://vitejs.dev), [chessground](https://github.com/lichess-org/chessground) (Lichess's board, GPL-3.0) and [chess.js](https://github.com/jhlywa/chess.js). Licensed GPL-3.0-or-later.
