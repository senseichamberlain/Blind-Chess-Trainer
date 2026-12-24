# Blind Chess Trainer

Blindfold chess training in the browser: opening puzzles from Lichess, play against Stockfish at any Elo, and a square-color drill. Every tab has a **Show board** switch for practice, and a layout toggle (top right) switches between the desktop and mobile layouts; the default follows the screen's shape.

## Build phases
1. **App shell (done):** tabs, layouts, Lichess-style board, puzzle import and filters
2. **Puzzles (done):** game moves from the Lichess API, Piece / Letter / Number input grid, click or drag on the board, answer checking, hints, read-aloud speaker, completed list, Any Opening mix, sidelines from the board, eval bar (Stockfish.js, shown after solving)
3. **Play vs computer (done):** Stockfish.js with an Elo slider (600–3000; Stockfish's own Elo limiter from 1320, Skill Level with a shallow search below), White / Black / Random, big computer's-move banner with speaker, Previous · Last move · Next, take back, game saved on the device
4. **Color drill, voice and offline (done):** Color tab (random square, White / Black, streaks and timing, keys W/B), voice input (say “knight f6”, “e4”, “castle kingside”, or “white”/“black”), voice settings (Ava in Edge, Ava from Azure through `api/tts.js`, or any browser voice; speed), service worker so the installed app opens offline

## Puzzle library
`scripts/build-puzzles.mjs` reads the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0), keeps puzzles tagged `opening`, and writes `public/data/index.json` plus one file per opening in `public/data/o/`; `scripts/build-any.mjs` then mixes every opening together for the Any Opening choice: `public/data/any.json` (a starter batch, so the app opens quickly) and `public/data/any-more.json` (all the rest, loaded in the background). The **Import Lichess puzzles** GitHub Action runs it on the 3rd of each month, or any time from the Actions tab → *Run workflow*, and commits the result; Vercel redeploys automatically.

## Development
```
npm install
npm run dev
```
Built with [Vite](https://vitejs.dev), [Stockfish.js](https://github.com/nmrugg/stockfish.js) (lite single-threaded build, GPL-3.0, copied from npm at build time), [chessground](https://github.com/lichess-org/chessground) (Lichess's board, GPL-3.0) and [chess.js](https://github.com/jhlywa/chess.js). Licensed GPL-3.0-or-later.

## Azure voice
`api/tts.js` is a Vercel function that turns a short phrase into speech with Azure's Ava voice. It reads `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` from Vercel's environment variables, so the key never reaches the browser. Answers are cached by Vercel's CDN for a year, so each phrase ("Knight to F three") is only sent to Azure once.
