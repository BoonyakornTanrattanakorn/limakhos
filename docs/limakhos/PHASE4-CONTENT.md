# Phase 4: Thai Draughts Content (Puzzles, Openings, Practice, Basics)

Result: All Thai draughts (Makhos 8, TCA 2025) content from the Limakhos web app is converted, validated against Thai rules, imported into MongoDB, and verified end-to-end in the running lidraughts fork.

## Content Inventory

| Content | Source (Limakhos repo) | Generated artifact | Mongo target | Count |
|---|---|---|---|---|
| Puzzles | `web/public/puzzles/puzzles.json` | `content/limakhos/data/puzzles.thai.json` | `puzzle_thai` | 2,433 (0 rejected) |
| Opening studies | `web/src/study/openings.ts` (`FORMATIONS`, `OPENING_BOOK`) | `content/limakhos/data/studies.openings.json` | `study`, `study_chapter` | 6 studies, 24 chapters |
| Opening names | `web/src/study/openings.ts` | `content/limakhos/data/openings.thai.json`, `modules/draughts/src/main/opening/ThaiOpeningDB.scala` | In-memory (`FullOpeningDB`) | 106 named positions |
| Practice modules | `web/src/study/practice.ts` (`PRACTICE_MODULES`) | `content/limakhos/data/studies.practice.json`, `content/limakhos/data/practice.config.json` | `study`, `study_chapter`, `flag` (`_id: "practice"`) | 4 studies, 12 chapters |
| Basics lesson | `web/src/study/basics.ts` (`BASICS_LESSONS`) | `content/limakhos/data/studies.basics.json` | `study`, `study_chapter` | 1 study, 10 chapters |

## How to Run the Converter

Requires Node.js 22.6+ (`--experimental-strip-types` is not needed on 23.6+) and a checkout of the source `limakhos` repo:

```sh
node --experimental-strip-types content/limakhos/scripts/convert.mjs --src ../limakhos
```

`convert.mjs` converts TCA 1-32 squares to server field numbers (`field = 33 - tca`), validates every puzzle's FEN, setup move, and solution moves against Thai (Makhos 8, TCA 2025) rules, trims any trailing opponent reply on even-length solutions so `lines` always ends on the solver's winning move, normalizes `basics-promotion-crown` (`W:W27:B4` -> `W:W27:BK4` because a dark man on square 4 is on Dark's promotion rank and fails `board.valid(false)`), and regenerates the JSON artifacts and `ThaiOpeningDB.scala`.

## How to Run the Mongo Import

With the Docker dev stack running (`docker compose -f docker/dev/compose.yml up -d`):

```sh
sh content/limakhos/scripts/import.sh
```

Options via environment variables:
- `COMPOSE_PROJECT`: compose project name (default `limakhos-dev`; e.g., `COMPOSE_PROJECT=lk-content` when running an isolated stack).
- `MONGO_CONTAINER`: target a Mongo container name directly instead of resolving via compose.
- `MONGO_DB`: database name (default `lidraughts`).
- `OWNER`: study owner user id (default `lidraughts`).
- `PUZZLE_COLL`: target puzzle collection (default `puzzle_thai`).
- `DRY_RUN=true`: log actions without writing to Mongo.

The script is idempotent: re-running it updates puzzle definitions, studies, chapters, and managed `flag/practice` config in place while preserving user puzzle ratings, votes, attempts, and study likes. Note: if `/practice` or `/training` was visited before running the import on an empty database, restart `app` (or save `/practice/config`) to clear the in-memory `PracticeStructure` / `cachedLastId` caches.

## Server & Engine Changes

- **Thai rules & numbering (`modules/draughts`, `modules/game`)**:
  - `Thai.finalizeBoard`: fixed step-by-step capture finalization for no-majority-rule variants by checking `uci.capture.fold(0)(_.size - 1)` instead of `situationBefore.captureLengthFrom(uci.orig) - 1`, which previously left ghost pieces on the board after a shorter complete capture (caught by puzzles `XFs46` and `CW3xY`).
  - `ThaiNumbering.tcaFenToServer`: sorts converted pieces ascending by server field number to produce canonical FENs.
  - Opening names: wired `ThaiOpeningDB.all` into `FullOpeningDB.all`, passed `variant` into `FullOpeningDB.search` from `Game.opening`, and added `Thai` to `Variant.openingSensibleVariants`.
- **Puzzles, Practice, Ratings (`conf`, `modules/pref`, `modules/puzzle`, `modules/rating`, `modules/user`, `modules/history`, `modules/lobby`, `app/views/user`)**:
  - Added `puzzle_thai`, `round_thai`, `vote_thai`, `head_thai` collections in `conf/base.conf` and `modules/puzzle/src/main/Env.scala`, plus `Thai -> 250` in `Selector.anonSkipMax`.
  - Added `Thai` to `Pref.puzzleVariants` and `Pref.practiceVariants`, and set `defaultPuzzleVariant` / `defaultPracticeVariant` to `Thai`.
  - Added `PerfType.PuzzleThai` (`key = "puzzlethai"`, `id = 24`) and wired `Thai` into `Perfs`, `Finisher`, `History`, `RatingChartApi`, `LobbyUser`, and user profile sidebar (`app/views/user/show/side.scala`).
- **UI client eval guard (`ui/ceval`, `ui/analyse`)**:
  - Excluded `thai` from client-side Scan WASM evaluation alongside `russian` and `brazilian` so `/practice`, `/study`, and `/training` do not request a missing `scan_thai.wasm.js`.

## Verification

- **Converter (`convert.mjs`)**: validated all 2,433 source puzzles against Thai rules (`puzzles=2433, source=2433, rejected=0`).
- **Scala tests in Docker (`sbt "project draughts" test`)**:
  - `ThaiContentTest` (7 examples, 0 failures): verified all 2,433 puzzles (`10,963` hops replayed, `1,245` multi-capture moves) against `makhos-core` and server hop-by-hop replay, 6 opening studies (24 chapters, 149 nodes), 106 `ThaiOpeningDB` entries, and 22 practice/basics positions.
  - `ThaiPerftTest`, `ThaiMovesTest`, `ThaiGamesTest`, `ThaiNumberingTest`: all passed (`18 passed, 0 failed`, plus 3 pre-existing skipped upstream perf tests).
  - `sbt "project puzzle" test` and full `docker compose build` (`ui/build prod` + `sbt stage`): compiled cleanly (`puzzle` has no unit test specs).
- **End-to-end against empty MongoDB (`-p lk-content`, port `9666`)**:
  - Imported into empty DB (`puzzle_thai`: 2,433 inserted; `study`: 11; `study_chapter`: 46; `flag/practice`: created) and verified idempotent re-run (`inserted 0, updated 2433`, user vote preserved).
  - Verified `GET /training` and `GET /training/thai` serve Thai `[8,8]` puzzles; signed up a user, solved a 7-hop puzzle over `/socket/v3` `anaMove`, submitted `POST /training/thai/:id/round2` (rated `win=true`, rating updated), voted (`POST /training/thai/:id/vote`), loaded `GET /training/thai/new`, verified `GET /@/<user>` shows `THAI TRAINING`, and spot-solved `JyGAO`, `XFs46`, `CW3xY`, and `FdUsq`.
  - Verified `/study` lists all 6 opening studies and `Thai Draughts basics`, each opening study opens with `[8,8]` Thai variant and named opening nodes, live `anaMove` returns `opening.name` (`Starburst`), and `basics-promotion-crown` exposes legal `dests`.
  - Verified `/practice` and `/practice/thai` list all 4 modules and each opens with `[8,8]` Thai positions, `practiceGoal`, and legal `dests`.
