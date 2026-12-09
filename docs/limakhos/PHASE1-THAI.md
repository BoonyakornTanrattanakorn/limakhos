# Phase 1: Thai (Makhos 8, TCA 2025) variant in `modules/draughts`

Result: `draughts.variant.Thai` (id 13, key `thai`, PDN game type 27) plays exactly like `makhos-core`. The Scala
engine reproduces every move list, perft count, game outcome and final position of the JSON fixtures that
`makhos-core` generated (`fixtures` feature, commit `2feaabc` of the engine repo, seed
5566813388347211777). Thai is registered as a variant but **not exposed anywhere in the UI yet** (Phase 2).

## Rules, as implemented (and as makhos-core defines them)

| Topic | Thai rule |
|---|---|
| Start | 8 men per side on two ranks. TCA: Light 1-8, Dark 25-32. Light (White) moves first. |
| Man move | One step diagonally forward. |
| Man capture | Forward only, jumps one adjacent piece onto the empty square behind it. |
| King move | Any distance along a diagonal over empty squares. |
| King capture | Flies to the first piece on a diagonal; if it is an opponent piece and the square directly behind it is empty, jumps and **must land on exactly that square** (not any square beyond). From there it may continue in any of the four directions, including straight back. |
| Removal | Captured pieces are removed **immediately**. A later jump of the same move may cross a square emptied earlier in the move (and the mover's own origin square counts as empty). A piece cannot be captured twice (it is gone). |
| Mandatory capture | If any capture exists, only captures are legal. |
| Choice | No majority rule. Any **complete** route is legal, where complete means it cannot be continued. Shorter routes are legal when they cannot be extended. |
| Promotion | Man reaching the far rank by a step becomes a king. A man that lands on the far rank **by capturing** becomes a king and the move ends there, even if more captures were possible. |
| Game end | Side to move has no pieces: other side wins (`no_pieces`). No legal move: other side wins (`no_legal_moves`). |
| Automatic draws | Same position (pieces + side to move, clock ignored) occurred 3 times, counting the start position: `threefold_repetition`. 32 plies (16 full moves) without a capture or man move: `sixteen_move_rule`. Order of precedence: no pieces, no legal moves, threefold, 16 move rule. |
| 16 move counter | Number of plies since the last capture or man move (a quiet man step that promotes also resets it). A king move without capture adds 1. Draw when it reaches 32. FEN field `H<n>` carries it. |
| No draw offers, timeout is always a loss | Not engine behaviour; enforced by game flow in Phase 2. |

## Numbering

TCA squares 1-32 start at Light's bottom right corner. The server uses `Pos64` field numbers, 1 = b8 (top left dark
square from White's side) ... 29 = a1, 32 = g1. The mapping is

```
tca = 33 - field        field = 33 - tca
```

Verified, not assumed: it is exercised by every position, move and game fixture (the fixtures are in TCA numbers and
are converted at the boundary), plus explicit checks in `ThaiNumberingTest` (TCA 4 = a1, 1 = g1, 5 = h2, 29 = h8,
32 = b8; the main diagonal 4-29 is a1-h8). So the Phase 0 guess was right and Pos64 and the orientation of
draughtsground are kept unchanged. The Thai start in server numbers is `W:W25..32:B1..8` (`Thai.initialFen`).

All TCA knowledge lives in one object, `ThaiNumbering`:
`tcaToField`/`fieldToTca`, `tcaToPos`/`posToTca`, `tcaFenToServer`, `toTcaFen`, and TCA notation of a `Move`
(`longNotation` `5x14x23x30`, `shortNotation` `5x30`, `notation` = what a game records: short unless two captures
share origin and destination).

## Where the code lives

| File | What |
|---|---|
| `modules/draughts/src/main/variant/Thai.scala` | The variant: start position, capture route search, draw counter, repetition. |
| `modules/draughts/src/main/variant/ThaiNumbering.scala` | TCA <-> field mapping, FEN and notation helpers. |
| `modules/draughts/src/main/variant/Variant.scala` | `Thai` added to `Variant.all` (so id/key/game type lookups work) and `thai` helper. It is **excluded from `Variant.allVariants`**, which feeds the UI lists. |
| `modules/draughts/src/main/format/Forsyth.scala`, `DraughtsHistory.scala` | Thai-only: the position history starts with the real hash of the start position (see below). |
| `modules/draughts/src/test/ThaiFixtures.scala`, `ThaiFixturesTest.scala` | Loader/helpers and four specs: `ThaiPerftTest`, `ThaiMovesTest`, `ThaiGamesTest`, `ThaiNumberingTest`. |
| `modules/draughts/src/test/resources/thai/` | Byte exact copies of `perft.json`, `moves.json`, `games.json` and `FIXTURES.md` (schema). `.gitattributes` marks them `-text`. |

Design notes:

- Capture generation is one self contained search (`Thai.routes`) that returns every complete route of a piece. It works
  on the piece map directly and treats ghost pieces as empty squares. Russian's generator is not reused because
  it keeps captured pieces on the board until the move ends (ghosts block squares and cannot be re-crossed), which is
  exactly what Thai does not do.
- Both move modes of lidraughts are supported. `finalSquare = true` returns whole moves (final square, final board);
  this is what the tests and the server use for validation. `finalSquare = false` is the board UI's step by step mode: one `Move`
  per complete route with `dest` = first landing square, `capture`/`taken` = the whole route, and the captured piece
  left on the board as a ghost. `ThaiMovesTest` checks that both modes produce the same set of routes.
  Phase 2 must still decide how draughtsground should present ghosts for Thai (they are empty squares for move
  generation; pieces captured earlier in the move are already gone).
- Draw rules reuse lidraughts' mechanisms: `maxDrawingMoves` = 32 plies, `updatePositionHashes` resets the hash list on
  a capture or man move (so `history.halfMoveClock` is exactly makhos-core's `king_only_plies`), and `specialDraw`
  returns `history.threefoldRepetition`, so `Situation.status`/`end`/`autoDraw` report Thai's automatic draws.
  The hash of the position after a move is taken without ghosts.

## How to run the tests

Everything runs in Docker (JDK 8, sbt 0.13). From the repository root, with the Phase 0 `build` stage image
(`docker build --target build -t limakhos-dev:build -f docker/dev/Dockerfile .`, layers are cached):

```sh
docker run -d --name lsbt limakhos-dev:build sleep infinity
docker exec lsbt rm -rf /src/modules/draughts/src
docker cp modules/draughts/src lsbt:/src/modules/draughts/src      # repeat after every change
docker exec lsbt sh -c 'cd /src && sbt "project draughts" test </dev/null'
# only the Thai specs:
docker exec lsbt sh -c 'cd /src && sbt "project draughts" "testOnly draughts.Thai*" </dev/null'
# whole application still compiles:
docker exec lsbt sh -c 'cd /src && sbt compile </dev/null'
```

(sbt 0.13 has no `-batch`; `</dev/null` stops it waiting on stdin. On Git Bash for Windows set `MSYS_NO_PATHCONV=1`
when a command contains absolute container paths.)

Runtime: all Thai specs about 40 seconds on 16 cores with the default 4 GB sbt heap (perft about 17 s,
games about 2 s, moves under 1 s, the rest is startup).

Perft budget: depth d of a case is checked when the number of positions to expand (`nodes[d-2]`) is at most
2,000,000 (`THAI_PERFT_BUDGET=<n>` overrides). With the default every depth of every fixture case is checked, including
depth 8 of the start position (14,533,014 leaves).

## Results

| Fixture | Content | Result |
|---|---|---|
| `perft.json` | 229 cases; start position depths 1-8, depth 4 divide (7 moves), 1334 further (case, depth) counts | all pass |
| `moves.json` | 1410 positions, 6245 moves: move sets, short/long notation, captured squares, promotion flag, resulting FEN (incl. `H` clock), after-move outcome, initial outcome, plus step by step route sets | all pass |
| `games.json` | 3007 games, 102,569 plies, all outcomes (no_pieces, no_legal_moves, threefold, 16 move, one ongoing): every move legal and resolvable, no move after game end, per ply threefold flag, outcome, final FEN, final repetition count, ply count | all pass |
| numbering | 3 examples (start position, mapping, registration) | pass |

The tests fail on a broken rule: allowing men to capture backward makes `ThaiMovesTest` and `ThaiGamesTest` fail
immediately (checked once as a mutation test).

## Discrepancies and findings

No rule discrepancy against makhos-core was found; the first complete test run passed moves and perft. Two defects were
in the history handling and were found by the game fixtures:

1. **Start position was not part of the repetition history.** lidraughts keeps `positionHashes` with a dummy zero hash for the
   start, so a start position that recurs (kings only start, `random_kings_endgame`) was counted one time too few.
   makhos-core counts the start. Fixed for Thai only, in `Forsyth.<<@` (real hash of the start position) and
   `DraughtsHistory.setHalfMoveClock(v, keepCurrent = true)` (FEN with `:H<n>`: start hash first, then `n` dummy hashes, so
   the clock is `n` and the parity of the repetition comparison is right).
2. **Position hash taken with ghosts.** Upstream hashes the board after a capture while captured pieces are still ghosts, so
   the first position after a capture never matches a later one. Thai hashes without ghosts.

Open issues and notes for Phase 2:

- `Variant.allVariants` omits Thai on purpose. Other places that switch on variant have no Thai case yet and fall to their
  default: `PerfType.byVariant`/`Perfs.variantLens` return `None` (no rating category), `PerfsUpdater` has `case _` (no rating
  update), `GameHelper.variantTitle` falls back to `v.title`. Thai games cannot be rated until a `PerfType.Thai`, a perfs
  field and a history/ranking entry exist. `BSONHandlers`/`GameDiff`/`Game.scala` only special case frisian/russian/brazilian
  king move counters, which Thai does not need.
- Threefold repetition is now automatic in `Situation.status`, but lidraughts' round flow (`Drawer`, `Event.scala`
  `threefold`) still treats it as a claim; wire it as an automatic draw in Phase 2, remove draw offers for Thai and make
  timeouts always a loss.
- `Situation.validMoves` in step by step mode (UI) returns captures of every piece of the side to move, also in the middle of a
  multi capture (same as Russian). The UI/round code restricts the continuing piece; unchanged.
- Opening tables, `validSide` strictness (max 8 pieces per side in strict mode), PDN import/export with TCA notation and
  `[GameType "27"]` are not wired yet (Phase 2).
- FEN used by the server is in field numbers; anything that exchanges positions or moves with `makhos-core`/`makhos-wasm`
  must convert with `ThaiNumbering`.
- Test hygiene: lidraughts boards cache their actors lazily, so a search that keeps `move.after` alive pins the whole search
  tree in memory. The perft test therefore copies the board for each child. Production code is not affected (positions are
  short lived).
