# Phase 2 Integration & End-to-End Verification

Branch `limakhos/integration` (from `4e1db6d69a`), merging the three Phase 2/4 feature branches in order:

1. `limakhos/phase2-server` (`4d6ca4a6df` — `Merge limakhos/phase2-server into limakhos/integration`)
2. `limakhos/phase2-ui` (`637b4032fd` — `Merge limakhos/phase2-ui into limakhos/integration`)
3. `limakhos/phase4-content` (`161873d13b` — `Merge limakhos/phase4-content into limakhos/integration`)

## Merge Conflicts & Integration Fixes

### Conflicts resolved in `161873d13b`

- **`modules/rating/src/main/PerfType.scala`**: Both `phase2-server` (`PerfType.Thai`) and `phase4-content` (`PerfType.PuzzleThai`) had claimed numeric perf id `24`. Kept `Thai` at `id = 24` (`key = "thai"`) and reassigned `PuzzleThai` to `id = 25` (`key = "puzzlethai"`), included both in `PerfType.all`, kept `PuzzleThai` in `nonGame`, and preserved `phase2-server`'s Thai-only `nonPuzzle`, `leaderboardable`, `variants`, and `variantsPlus`.
- **`modules/user/src/main/Perfs.scala`**: Combined `phase2-server`'s 14th `Perf` field (`thai`) with `phase4-content`'s `puzzle` map entries (`Standard`, `Frisian`, `Russian`, `Thai`) in `Perfs.default`.
- **`modules/history/src/main/RatingChartApi.scala`**: Included `List(Thai, PuzzleThai)` so the rating chart keeps `phase2-server`'s Thai-only game rating series alongside `phase4-content`'s `PuzzleThai` training series.
- **`modules/draughts/src/main/variant/Thai.scala`**: Auto-merge kept both branches' `finalizeBoard` overrides (`phase2-server` at line 179 and `phase4-content` at line 200). Removed the duplicate and kept `phase4-content`'s `uci.capture.fold(0)(_.size - 1)` fix (with `finalSquare || uci.promotion.isDefined` guard) so shorter complete captures chosen under the no-majority rule never leave ghost pieces.
- **`ui/ceval/src/ctrl.ts`, `ui/analyse/src/study/studyCtrl.ts`, `ui/analyse/src/study/studyView.ts`**: Kept the unified `'thai'` exclusion in client evaluation and study computer-analysis UI controls (using `VariantKey` directly since `phase2-ui` added `'thai'` to `ui/@types/lidraughts/index.d.ts`).

### Post-merge & E2E fixes on `limakhos/integration`

- **`4ad2ad8345` — `Update ThaiPlayPdnTest expectation for canonical tcaFenToServer ordering`**: `phase4-content` updated `ThaiNumbering.tcaFenToServer` to sort pieces by ascending server field number (`W:WK31,32:B2:H4`), which broke `phase2-server`'s test assertion in `modules/draughts/src/test/ThaiPlayPdnTest.scala:184` expecting unsorted `W:W32,K31:B2:H4`. Updated the expectation to the canonical sorted FEN.
- **`e656294719` — `Show threefold repetition message on finished Thai threefold draws`**: E2E Game 3 revealed that `phase2-server` forced `threefold = false` on `Event.Move` and `JsonView` (so no draw-claim UI appears during play), causing `ui/game/src/view/status.ts` from `phase2-ui` to display the 16-move rule string (`thaiDraw16Moves`) instead of `thaiDrawRepetition` on a threefold draw, while `Finisher` discarded `positionHashes` on finish. Updated `Finisher.scala` (`keepHashes = g.variant.thai || ...`), `Event.EndData` and `JsonView.scala` (emitting `"threefold": true` only on finished Thai threefold draws), `ui/round/src/interfaces.ts` (`ApiEnd.threefold`), and `ui/round/src/ctrl.ts` (`endWithData`) without changing `Game.threefoldClaimable` or `Event.Move.threefold`.

## Docker Build & Scala Test Results

Built all three stages (`ui`, `build`, `run`) of `docker/dev/Dockerfile` and ran `sbt` tests inside `lk-int:build` (with `content/` mounted at `/src/content:ro` for `ThaiContentTest`):

| Module | Passed | Failed | Errors | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| `draughts` | 28 | 0 | 0 | 3 | `ThaiContentTest` (7), `ThaiPerftTest` (4), `ThaiMovesTest` (2), `ThaiGamesTest` (2), `ThaiNumberingTest` (3), `ThaiStepByStepTest` (3), `ThaiPdnTest` (7); 3 upstream perf specs skipped (`MoveGenPerfTest`, `ForsythPerfTestBoardOut`, `ForsythPerfTestBoardIn`) |
| `game` | 12 | 0 | 0 | 0 | `ThaiGameFlowTest` (12) |
| `round` | 0 | 0 | 0 | 0 | Compiles & `test` succeeds (no specs) |
| `importer` | 5 | 0 | 0 | 1 | `DataFormTest` (2), `ThaiImportTest` (3); 1 upstream perf spec skipped (`PdnIOPerfTest`) |
| `user` | 9 | 0 | 0 | 0 | `TotpTest` (4), `UserTest` (5) |
| `rating` | 0 | 0 | 0 | 0 | Compiles & `test` succeeds (no specs) |
| `history` | 0 | 0 | 0 | 0 | Compiles & `test` succeeds (no specs) |
| `pref` | 0 | 0 | 0 | 0 | Compiles & `test` succeeds (no specs) |
| `lobby` | 0 | 0 | 0 | 0 | Compiles & `test` succeeds (no specs) |
| `puzzle` | 0 | 0 | 0 | 0 | Compiles & `test` succeeds (no specs) |

## End-to-End Verification (Empty MongoDB on Port 9667)

Ran Playwright Chromium in a `node:22` container on the `-p lk-int` compose network against an empty MongoDB volume (`mongo:4.0`) and `lk-int:run` on host port `9667` (with a container-local proxy `127.0.0.1:9667 -> app:9663` so browser requests carry `Origin: http://localhost:9667`).

1. **Accounts & Setup UI**:
   - Signed up `alice9nn2j` and `bob9nn2j` via `/signup` UI; both profiles started at `THAI 1500? 0 games`.
   - Opened the "Play with a friend" dialog (`a.config_friend`) on `/`: variant `<select>` offered only `Thai` (`13`) and `From Position` (`3`).
2. **Game 1 — Rated 5+3 Thai decisive finish with multi-jump captures (`woTWPxXL`)**:
   - Created Rated 5+3 challenge as White through the friend setup form (`mode=1`, `timeMode=1`, `time=5`, `increment=3`), accepted by Bob in the second browser context.
   - Verified TCA 1–32 outer coordinates on both sides (`29,21,13,5,4,3,2,1` for Light; `28,20,12,4,32,31,30,29` for Dark) and zero draw-offer buttons (`.draw-yes, button.draw`) at game start and mid-game.
   - Played all 20 plies of fixture game 608 via board clicks, including step-by-step multi-jump captures `17x1` (`17 -> 10 -> 1`) and `1x12` (`1 -> 10 -> 3 -> 12`) with `0` ghost pieces left on `cg-board` mid-capture.
   - Game ended decisively (`0-2 Black is victorious` in UI, `0-1` in PDN); move list rendered TCA notation (`6-10 25-21 7-11 27-23 5-9 26-22 1-6 21-17 10-14 17x1 3-7 23-18 2-6 1x12 4-8 12x3 11-15 18x11 9-14 3x17`).
   - Ratings updated on both profiles: `alice9nn2j` `1500? -> 1337? (-163)`, `bob9nn2j` `1500? -> 1662? (+162)`, `1 games`.
3. **PDN Export & `makhos-core` Round-Trip (`GET /game/export/woTWPxXL`)**:
   - Exported PDN:

```pdn
[Event "Rated Thai game"]
[Site "http://localhost:9667/woTWPxXL"]
[Date "2026.12.09"]
[Round "-"]
[White "alice9nn2j"]
[Black "bob9nn2j"]
[Result "0-1"]
[UTCDate "2026.12.09"]
[UTCTime "09:31:20"]
[WhiteElo "1500"]
[BlackElo "1500"]
[WhiteRatingDiff "-163"]
[BlackRatingDiff "+162"]
[GameType "27"]
[TimeControl "300+3"]
[Opening "Guerrilla"]
[Termination "Normal"]
[Rules "Makhos 8 (TCA 2025)"]

1. 6-10 {[%clock w0:05:00 B0:05:00]} 25-21 {[%clock W0:05:00 b0:05:00]} 2. 7-11 {[%clock w0:05:03 B0:05:00]} 27-23 {[%clock W0:05:03 b0:05:03]} 3. 5-9 {[%clock w0:05:06 B0:05:03]} 26-22 {[%clock W0:05:06 b0:05:06]} 4. 1-6 {[%clock w0:05:09 B0:05:06]} 21-17 {[%clock W0:05:09 b0:05:09]} 5. 10-14 {[%clock w0:05:12 B0:05:09]} 17x1 {[%clock W0:05:12 b0:05:11]} 6. 3-7 {[%clock w0:05:14 B0:05:11]} 23-18 {[%clock W0:05:14 b0:05:14]} 7. 2-6 {[%clock w0:05:17 B0:05:14]} 1x12 {[%clock W0:05:17 b0:05:17]} 8. 4-8 {[%clock w0:05:20 B0:05:17]} 12x3 {[%clock W0:05:20 b0:05:20]} 9. 11-15 {[%clock w0:05:23 B0:05:20]} 18x11 {[%clock W0:05:23 b0:05:23]} 10. 9-14 {[%clock w0:05:26 B0:05:23]} 3x17 {[%clock W0:05:26 b0:05:22]} 0-1
```

   - Checked with `makhos-core` (`from_pdn` + `to_pdn` via scratch binary `pdn_check`): parsed all 20 plies legally, reached `final_fen: W:W:B11,K17,22,28,29,30,31,32`, `engine_result: 0-1` (matching `[Result "0-1"]`), and re-exported identical movetext (`1. 6-10 ... 10. 9-14 3x17 0-1`).
4. **Game 2 — Rated 30s (`0.5+0`) flag loss (`kSD0QS8s`)**:
   - Played `1. 6-10 25-21`, let Alice's 30s clock expire.
   - Confirmed flag ended as a loss (`0-2 Time out • Black is victorious` in UI; `[Result "0-1"]`, `[Termination "Time forfeit"]`, ratings `alice9nn2j` `-58` to `1279`, `bob9nn2j` `+58` to `1720` in exported PDN), not a draw.
5. **Game 3 — Automatic threefold repetition draw (`OMonccjS`)**:
   - Created From Position Thai game with server FEN `W:WK32:BK1` (TCA `W:WK1:BK32`) and played `1. 1-5 32-28 2. 5-1 28-32 3. 1-5 32-28 4. 5-1 28-32`.
   - Confirmed no claim-draw button appeared and the game ended automatically as `1-1 Draw by threefold repetition (Art. 13)` on ply 8 (`Result "1/2-1/2"`, `makhos-core` round-trip `ROUND_TRIP_OK`, `final_fen: W:WK1:BK32:H8`).
6. **Console / Page Errors**: `0` uncaught page errors and `0` unexpected console errors (14 occurrences of the pre-existing upstream `javascripts/vendor/draughtsground.min.js` 404).

## Screenshots

Saved under `docs/limakhos/screenshots/`:

- `e2e-setup-friend.png`
- `e2e-game1-start-light.png`, `e2e-game1-start-dark.png`, `e2e-game1-multijump-dark.png`, `e2e-game1-end-light.png`, `e2e-game1-end-dark.png`
- `e2e-profile-alice.png`, `e2e-profile-bob.png`
- `e2e-game2-flag-loss.png`
- `e2e-game3-autodraw.png`
