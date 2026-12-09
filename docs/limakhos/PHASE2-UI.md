# Phase 2 (client half): Thai (Makhos 8, TCA 2025) in the lidraughts UI

Branch `limakhos/phase2-ui`, on top of `limakhos/phase1-thai-variant`. This is the browser side of Phase 2: board,
numbering, notation, i18n and variant tables. The Scala side (PerfType, setup defaults, draw rules, PDN) is done
separately on `limakhos/phase2-server`; this branch only touches Scala where a UI string has to be registered
(`I18nKeys.scala`, `LangList.scala`, three `jsI18n` lists).

## Decisions

### Numbering: the board and the wire stay in server field numbers, TCA is a display layer

The server keeps `Pos64` field numbers (field 1 = b8 ... 29 = a1, 32 = g1). The wire format (FEN, uci, dests, `san`,
`captLen`) does not change for Thai. Everything the user sees is converted at the edge with `tca = 33 - field`
(its own inverse):

| What | Where |
|---|---|
| Numbers on the squares and the outer coordinates | `draughtsground/src/wrap.ts` (`coordSystem === 2`) |
| Move list (`step.alg` / `node.alg`) | `san2coord(san, coordSystem)` in `ui/draughts`, used by `round`, `tree`, `analyse`, `puzzle` |
| FEN box in analysis / editor / study share, FEN and PDN tag of the client side PDN text | `fenToCoord` / `fenFromCoord` in `draughtsground/src/fen.ts` |
| Speech | `speech/src/main.ts` (accepts the coordSystem number) |

`coordSystem` now has three values: `0` field numbers, `1` algebraic (unchanged), `2` TCA numbers.
`coordSystemFor(variantKey, boardKey, prefCoordSystem)` (in `ui/draughts/src/main.ts`) returns `2` (TCA)
unconditionally for `thai` (because `Pref.default.coordSystem` in `Pref.scala` is `1` / Algebraic, so anonymous
and newly registered users would otherwise see Russian algebraic `f2-e3` instead of TCA `6-10`), `1` if the user
chose algebraic on another 8x8 board, and `0` otherwise. `isAlgebraic` in `round`, `analyse`, and `editor`
likewise returns `false` for `thai`.

Verified against the old app (`web/src/board/coords.ts`): Light at the bottom, TCA 1 = g1 (bottom right), 4 = a1
(bottom left), 29 = h8, 32 = b8, main diagonal 4-29 = a1-h8. That is exactly lidraughts Russian's geometry with the
number mirrored, so **orientation is unchanged** (white/Light at the bottom, `state.orientation` as before). The old
app's "main diagonal 4-29" highlight toggle is not ported (see open issues).

Examples (server -> shown): start FEN `W:W25..32:B1..8` shows as `W:W1..8:B25..32`; move `25-21` shows `8-12`;
capture `8x15` shows `25x18`.

Input assumption: a FEN typed or pasted into the analysis / editor FEN box of a Thai board is read as TCA numbers
(`fromTcaFen`) and converted before it is sent to the server. A server-numbered Thai FEN cannot be told apart from a TCA
one, so it must be pasted in TCA numbers. URLs (`/analysis/thai/<fen>`, `/editor/thai/<fen>`, `?fen=`) and links built
by the UI always carry server numbers.

### Captured pieces and ghosts: removed immediately for Thai

lidraughts shows a piece captured earlier in a multi-capture as a faded ghost until the move ends (Russian: it also
blocks the square, "Turkish strike"). Thai removes it at once and a king may cross or land on the emptied square. The
board code already skips ghosts when it looks for the captured piece along a line (`calcCaptKey`), so the geometry was
right; only the display changed. For `variant === 'thai'` (read from `movable.variant`):

- `board.ts baseMove`: no ghost is created after a step of a multi-capture (the piece is just deleted).
- `config.ts configure`: ghost pieces (`G`/`P` in the FEN the server sends during a capture in progress) are dropped
  when the FEN is read, so they are never drawn.
- `anim.ts computePlan`: in an animated multi-capture a piece already jumped is no longer kept as a ghost, it disappears
  when jumped.
- `premove.ts`: Thai men do not get backward capture premoves (server validates anyway).

Promotion needs no special case: Thai's rule (a man that lands on the far rank by capturing is crowned and the move
ends) is the same as the standard "promote only when the whole capture is finished" code path; only `russian` takes the
"promote and continue" branch.

### Multi-jump input

Unchanged lidraughts mechanics, which fit Thai as is:

- Default: step by step. The user clicks origin, first landing square, then the next landing square, and so on. The
  server (Phase 1, `finalSquare = false`) lists the legal next landing squares after each step (`dests` with `#captLen`),
  so ambiguous routes are resolved naturally by which square is clicked; each step removes the jumped piece at once.
- With the preference "full capture" (`pref.fullCapture`, `destsUci`/`captureUci`): click origin then the final square;
  `AnaDests.truncateMoves` cuts the path at the first ambiguity so the user only has to click the diverging square.
  Works for Thai because it is driven by `validMovesFinal`.

### No draw offers, automatic draws

`game.drawable()` returns false for `thai` and `ui/round/src/view/table.ts` omits the `draw-yes` action icon
completely when `variant.key === 'thai'` (no draw-offer button is rendered, not even disabled). The "claim draw"
suggestion on threefold repetition is also hidden (the server ends the game itself). The end-of-game text for a
Thai draw is `thaiDrawRepetition` (when `game.threefold`) or `thaiDraw16Moves` (Art. 13 / Art. 14).

### Move list notation

The merged step of a multi-capture shows the short form `axc` (origin x final square, `5x30`), which is what Art. 44
allows. When two different routes share origin and final square the PDN needs the full path; the client does not know
the other routes after the fact, so for those it still shows the short form. If the server wants it displayed it can
send the full path in `san` (`5x14x23x30`); `san2tca` maps every number in the string, so it works unchanged.

### Variant tables

`thai` added to: `VariantKey`/`Perf` types, `game/src/perf.ts` icons (same glyph as Russian, there is no Thai glyph in
the icon font), lobby `perfIcons['Thai']` and `variantKey('13')` (variant id 13), tournament schedule lanes (64 lane),
puzzle side icon, analysis action menu ("continue from here" allowed; puzzle editor not), editor (continue-with,
own empty opening list). Client evaluation (`ceval`) stays off for Thai until Phase 3 (`allowed` is false, same as
Russian/Brazilian).

## What the client expects from the server

All of this is the current wire format; nothing new is required for the board to work.

- `data.game.variant`: `{ key: "thai", name: "Thai", board: { key: "64", size: [8, 8] }, gameType: 27, ... }`,
  `initialFen` in server numbers (`W:W25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8:H0:F1`).
- FEN, `uci`, `san`, `dests`, `captLen` in server field numbers (not TCA). `san` per leg as usual (`25x18`); the client
  merges legs of one capture and converts to TCA for display.
- Step-by-step captures as for Russian: after each leg `captLen` is the number of legs still to play, `dests` lists the
  next landing squares of the continuing piece. During a capture in progress the FEN may contain ghosts (`G`/`P`), the
  client ignores them for Thai.
- `game.threefold` true on a Thai game that ended by repetition (selects the draw message).
- `pref.coordSystem` as before (0/1).
- Rated Thai games need `PerfType` `thai` on the server (perf key `thai`, name `Thai`) so the lobby can show
  `perfIcons['Thai']`.
- For the setup forms and the lobby: variant id `13`.

## i18n

- `translation/dest/{site,settings,preferences,coordinates}/th-TH.xml`: 180 Thai strings. Source of the Thai text is
  `web/src/i18n/messages.ts` of the old app (exact English matches to lidraughts' source strings, 60 or so: resign,
  rematch, leaderboard, timeControl, playWithTheMachine, ...). The rest (white/black as ฝ่ายสีอ่อน/ฝ่ายสีเข้ม as in the
  TCA rules, game result and takeback/rematch messages, board editor, setup labels) were written for this phase and
  should be reviewed by a native speaker. Strings without a Thai translation fall back to English.
- New source keys in `translation/source/site.xml` (English) with Thai: `variantTitleThai`, `thaiDrawRepetition`,
  `thaiDraw16Moves`; registered in `modules/i18n/src/main/I18nKeys.scala` (same lines `bin/trans-dump.js` would
  generate) and in the JS lists of `app/views/round/jsI18n.scala`, `app/views/analyse/jsI18n.scala`,
  `app/views/board/userAnalysisI18n.scala`. `variantTitleThai` is for `GameHelper.variantTitle` (server half).
- Selectable: `Lang("th", "TH") -> "ไทย"` added to `LangList.scala`; the dest files are picked up by `MessageCompiler`
  from the file name. Timeago for `th` already existed.
- Not translated here: the old app's analysis/puzzle/profile/review strings (no counterpart in lidraughts) and the
  `learn`, `study`, `arena`, ... databases.

## Files

`ui/draughtsground/src/{util,fen,wrap,board,anim,config,premove}.ts` (core), `ui/draughtsground/test/tca.test.js`,
`ui/draughts/src/main.ts`, `ui/{round,analyse,puzzle,tree,speech,editor,game,ceval,lobby,tournamentSchedule}`,
`ui/@types/lidraughts/index.d.ts`, `translation/`, three `jsI18n` Scala lists, `I18nKeys.scala`, `LangList.scala`.

## Build and test

See the results section at the end of this file.

## Open issues

- Ambiguous capture routes show the short form in the move list (see above).
- "Main diagonal 4-29" highlight of the old app is not ported.
- `nvui` / keyboard move plugins (`round/src/plugins/*`) still use server numbering for Thai.
- Study `computer analysis` tools and puzzles for Thai wait for Phase 3 / 4.
- `variant.ts` (lobby confirm popup for variants) has no Thai text; not needed while Thai is the only variant.
- Thai icon: reuses the Russian glyph; a proper icon needs a font edit (`public/font`).
- Thai translations need a native speaker review.

## Build and test results

Verified in Docker (`docker/dev/Dockerfile`) and against a live compose stack on port `9665` (`-p lk-ui`):

- **Docker full build** (`ui`, `build`, `run` stages via `docker build -t lk-ui:run -f docker/dev/Dockerfile .`): all stages passed (`ui/build prod` CSS/TypeScript/gulp bundles, `MessageCompiler` + `I18nKeys` + `LangList`, `sbt stage`).
- **Scala `draughts` tests** (`sbt "project draughts" test` in the `build` image): 11 passed, 0 failed, 0 errors, 3 upstream perf specs skipped (`ThaiPerftTest`, `ThaiMovesTest`, `ThaiGamesTest`, `ThaiNumberingTest` all pass).
- **Unit test** (`node /src/ui/draughtsground/test/tca.test.js` in `lk-ui:ui`): `tca tests passed`.
- **Headless browser (Playwright Chromium, 38/38 checks passed)** against the running stack:
  - `/analysis/thai`: white orientation, 8+8 start pieces, TCA outer coordinates (`29,21,13,5` / `4,3,2,1`), TCA FEN (`W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32:H0:F1`), move `6-10` enters cleanly and displays `6-10` in the move list and PDN (`[GameType "27"]`), 0 console/page errors.
  - `/analysis/thai/W:WK9:B14,15,7,6,23`: step-by-step White king 5-piece multi-jump crossing an emptied square (`24 -> 15 -> 22 -> 31 -> 24 -> 6`): captured pieces removed immediately with 0 ghost pieces, move list displays `24x6`, 0 console/page errors.
  - `/editor/thai`: 8+8 Thai start position, TCA outer coordinates, TCA FEN box (`W:W1,2,3,4,5,6,7,8:B25,26,27,28,29,30,31,32`), 0 console/page errors. (Variant dropdown still omits Thai until `phase2-server` updates `Variant.allVariants`.)
  - **Two-player Thai game** (created via `POST /api/challenge/external/:user` with `variant=thai`, accepted by both signed-up users, played in two Playwright contexts):
    - Light (`white` orientation, inside coordinates enabled via `/account/preferences/game-display`) shows all 32 dark squares numbered `32..1` (bottom-left `4`, bottom-right `1`).
    - Dark (`black` orientation, default outside coordinates) shows `29,30,31,32` / `28,20,12,4`.
    - No draw-offer button (`.draw-yes, button.draw`) on either player page before or after moves.
    - Played `1. 6-10 27-23 2. 2-6 23-18 3. 10-14 18x2`: Dark's step-by-step multi-jump (`18 -> 9 -> 2`) removed jumped pieces immediately (0 ghosts mid-capture), promoted Dark to a king on TCA `2`, and updated both move lists with exact TCA notation (`6-10`, `27-23`, `2-6`, `23-18`, `10-14`, `18x2`). 0 console/page errors on both game pages (note: `/account/preferences/game-display` had a pre-existing upstream 404 on `javascripts/vendor/draughtsground.min.js`).
  - **Thai i18n (`th-TH`)**: `Accept-Language: th-TH` on `/analysis/thai` rendered `<html lang="th-TH">` and Thai title `กระดานวิเคราะห์ • lidraughts.org`.
- **Screenshots** saved under `docs/limakhos/screenshots/`:
  - `analysis-thai-start.png`, `analysis-thai-multijump.png`, `analysis-thai-th-TH.png`
  - `editor-thai.png`
  - `game-thai-start-light.png`, `game-thai-start-dark.png`, `game-thai-multijump-light.png`, `game-thai-multijump-dark.png`

Still unverified here (awaiting `limakhos/phase2-server` or Phase 3/4): Thai in `/setup/*` UI forms and lobby variant list (`Variant.allVariants`), automatic threefold/16-move game termination flow, and Thai puzzles / study computer analysis.
