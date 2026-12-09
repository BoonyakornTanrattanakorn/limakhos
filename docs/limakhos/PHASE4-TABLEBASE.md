# Phase 4 (tablebase): Thai endgame tablebase in the analysis board

Branch `limakhos/phase4-tablebase`, from `limakhos/integration`. Thai (`thai`) positions with few enough pieces now query our
`makhos-tb-server` (Rust crate on `feat/draughtsnet-and-tb` of the engine repo) and the analysis board's explorer panel shows the
result and every legal move ranked win / draw / loss, in TCA notation. All other variants behave as before.

## What the service supports (sets the threshold)

`GET <endpoint>/api/tablebase?fen=<TCA FEN>` answers `{available, wdl: "win"|"draw"|"loss", dtz, best_moves: [{notation, wdl, dtz}]}`
from the side to move's point of view; `best_moves` is every legal move, ranked best first, `wdl` being the mover's result.
With its default lazy backend it generates slices on demand for **2 and 3 pieces (any men/kings) and 4-piece king-only endings**
(3K v 1K, 2K v 2K, 1K v 3K). Anything else returns `available: false`. The `:H<n>` king-only counter is honoured.

So the UI queries the service only when `thaiTablebaseSupported(fen)`: no capture in progress (no ghost tokens), both sides have
pieces, and total pieces <= 3, or exactly 4 and all kings. Other positions show a short "no tablebase result" message and make no request.
Measured on a cold service: the first 4-king position (slice generation) took about 1.1 s end to end, 2-3 piece positions are a few ms.

## What changed

### UI (`ui/ceval`, `ui/analyse`)
- `ui/ceval/src/makhosTablebase.ts` (pure, Node-testable): piece counting and `thaiTablebaseSupported`, request URL (server FEN -> TCA FEN,
  `tca = 33 - field`, reusing `serverFenToMakhosFen`), notation -> server UCI (`tablebaseMoveUci`), service JSON -> explorer data
  (`serviceResponseToData`). Exported from `ceval` (`export *`).
- `ui/ceval/src/makhosTablebaseClient.ts`: `thaiTablebaseClient({endpoint, workerUrl, wasmUrl})`: `fetch` against the service
  (browser -> service directly, CORS, cached by FEN, transient failures not cached) plus a lazily created worker running the vendored
  `makhos-worker.js` / `makhos_wasm.wasm` (`inspect`) to get the legal moves with their full jump paths.
  **Why the wasm:** the service returns short notation (`5x32`); the board needs the full path (`28191001`) to play a multi-jump capture in
  one step, and the Thai capture rules are not reimplemented in TS. If the worker fails the move falls back to origin+destination
  (exact for quiet moves and single jumps).
- `ui/analyse/src/explorer/explorerCtrl.ts`: for `thai` the panel is the tablebase instead of the opening explorer
  (upstream's `expl.lidraughts.org` has no Thai data); `fetchTablebaseHit` (used by practice) is implemented for Thai; `tablebaseGuaranteed`
  / `tablebaseRelevant` handle `thai`. Standard/fromPosition code paths are untouched (still `pieceCount <= 0`, i.e. never).
- `ui/analyse/src/explorer/explorerView.ts`: Thai summary line ("White wins (DTZ n)" / "Black wins" / "Draw"), the existing Winning / Drawn / Losing
  groups with a `DTZ n` badge per move, "no tablebase result" and "tablebase out of service" messages, no config cog, title "Makhos tablebase".
- `ui/analyse/src/explorer/explorerUtil.ts`: `colorOf` / `winnerOf` read the side to move from `fen[0]` (they were written for chess FENs with
  a space and never ran for draughts before).
- `ui/analyse/src/practice/practiceCtrl.ts`, `ui/@types/lidraughts/index.d.ts`: `tbhit.san` (TCA text of the best move) is used for the practice
  hint text. **Practice mode** therefore uses the tablebase for Thai positions the service covers (`tablebaseGuaranteed`): the hit supplies
  winner (eval +-10 / 0) and best move, falls back to Makhos ceval when the service is unreachable or the position is not covered.
  This path is type-checked and unit-covered through the shared helpers but was **not exercised in a browser** (see open issues).

### Server and config
- `conf/base.conf`: `explorer.tablebase.thai_endpoint` (default placeholder `https://tablebase.limakhos.tanrattanakorn.com`; empty string disables).
- `modules/api/.../Env.scala` (`ThaiTablebaseEndpoint`), `app/templating/Environment.scala` (`thaiTablebaseEndpoint`), exposed to the page as
  `explorer.thaiTablebaseEndpoint` next to `tablebaseEndpoint` in the six views that embed the analysis board
  (analysis/replay, user analysis, puzzle editor, study, relay, practice).
- `app/templating/AssetHelper.scala`: the endpoint is added to the CSP `connect-src` (only when non-empty).
- **Transport choice: browser -> service directly, no Play proxy.** The service already has CORS (`LIMAKHOS_TB_CORS_ORIGINS`), responses are
  cacheable for 24 h, and a proxy would add server code and a hop for nothing. Cost: the service needs its own public origin (Phase 6: a
  hostname such as the placeholder above, with the app origin in `LIMAKHOS_TB_CORS_ORIGINS`; the Rust default allows only
  `https://limakhos.tanrattanakorn.com`).

### Docker (dev)
- `docker/dev/compose.yml`: new `tablebase` service (`lk-tb-server:latest`, `pull_policy: never`, host port `${LK_TB_PORT:-8081}`,
  `LIMAKHOS_TB_CORS_ORIGINS: "*"` for dev) and `LIMAKHOS_TB_ENDPOINT` on `app`.
- `docker/dev/dev.conf`: `explorer.tablebase.thai_endpoint = "http://localhost:8081"`, overridden by `${?LIMAKHOS_TB_ENDPOINT}`.

## How to run

```sh
# 1. service image (from the engine repo worktree root)
docker build -f crates/makhos-tb-server/Dockerfile -t lk-tb-server:latest .
# 2. stack (app + mongo + tablebase)
docker compose -f docker/dev/compose.yml up --build
#    app http://localhost:9663, tablebase http://localhost:8081  (LK_TB_PORT=<port> changes the tablebase port)
# 3. open e.g. http://localhost:9663/analysis/thai/W:WK29:BK25:H0:F1#explorer   (server numbering in the URL; board shows TCA)
```

The verification stack used compose project `-p lk-tb`, app on host port `9670` via an override
(`ports: !override ["9670:9663"]`, `-Dnet.domain/socket.domain/asset.domain=localhost:9670` in `JAVA_OPTS`) and `LK_TB_PORT=9671`.
Images `lk-tb:run` (app) and `lk-tb-server:latest` are kept.

## Verification

- **TS unit tests** `ui/ceval/test/tablebase.test.js` (`yarn test` in `ui/ceval` runs it after `makhos.test.js`): piece counting, supported-position
  rules (<= 3 pieces, 4 kings, ghosts, empty side, start position), request URL conversion, notation -> UCI (quiet, single jump, multi-jump with ambiguous
  `5x14x21x30` vs `5x13x22x30`, fallback), service -> explorer mapping (wdl signs, dtz, unavailable). Passed in the `ui` Docker stage (Node 14) and,
  with `MAKHOS_TB_URL=http://localhost:9671`, also the live service checks (win in 1 with `4x11`, 4-piece with men `available: false`) on Node 22.
- `docker build --target ui` (all TS packages incl. `analyse` type-check, gulp bundles) and `docker compose up --build` (`sbt stage` with the Scala/config changes) passed.
- **E2E (Playwright Chromium in `node:22` on the `lk-tb_default` network; the browser saw the app on `localhost:9670` and the service on `localhost:9671`, so
  the request was genuinely cross-origin and the CSP `connect-src` and CORS were exercised):**
  - `/analysis/thai/W:WK29:BK25:H0:F1#explorer` (TCA `W:WK4:BK8`): "White wins (DTZ 1)", `4x11`. Request `GET :9671/api/tablebase?fen=W:WK4:BK8:H0` (TCA).
  - `W:WK29,K32:BK4` (2K v K): "White wins (DTZ 2)", `1-15`, `4-18` (DTZ 2), further wins DTZ 3, then Drawn `4-11 4-15 4-22 4-25 4-8`. Data matches the service JSON.
  - `B:WK29:BK25` (Dark to move): "Black wins (DTZ 3)", Winning `8-29`, Drawn `8-12 8-3`, Losing `8-11 ...` (side-to-move handling).
  - `W:WK28:B24,15` (K + 2 men, TCA `W:WK5:B9,18`): single row `5x23`, `data-uci=281910` (full jump path from makhos-wasm); hover draws the two-segment arrow;
    clicking plays it, both men are removed, move list shows `1 5x23`.
  - `W:WK29,K28,K27:BK4` (3K v 1K, lazy 4-king slice): result in about 1.1 s with 22 moves.
  - Start position: "No tablebase result ..." message, **no request** to the service.
  - `/analysis/standard#explorer`: unchanged behaviour (opening explorer request to `expl.lidraughts.org/master`, no `/api/tablebase` request; offline in the test
    container so it shows the usual "Oops, sorry!").
  - Page errors: none; one console error `ERR_NAME_NOT_RESOLVED` is the Standard panel's request to `expl.lidraughts.org` (no internet in the container).
- Screenshots in `docs/limakhos/screenshots/`: `tb-two-kings.png`, `tb-three-kings.png`, `tb-multicapture.png`, `tb-multicapture-hover.png`,
  `tb-multicapture-played.png`, `tb-four-kings.png`, `tb-unavailable.png`, `tb-standard.png`.
- Stack `lk-tb` torn down (`down -v`); images kept.

## Open issues

- **Practice mode with the tablebase is untested in a browser.** The `/practice/thai` content needs the Phase 4 content import and a position with <= 3 pieces;
  not done here. A service outage falls back to ceval by design.
- **Capture rows need the wasm worker.** Multi-jump captures are expanded with a second makhos-wasm worker (loaded only when a capture is listed). If the wasm
  cannot load, a multi-jump row falls back to origin+destination and the server may reject it (quiet moves and single jumps are unaffected).
- **DTZ semantics.** The service's `dtz` is shown as "DTZ n" with the tooltip "distance to zeroing, plies until the next capture or man move"; the exact unit
  (plies vs. moves) is inherited from `makhos-tb`, not re-derived here.
- **Production endpoint is a placeholder** (`explorer.tablebase.thai_endpoint` in `base.conf`); Phase 6 must pick the hostname, add the app origin to the service's
  `LIMAKHOS_TB_CORS_ORIGINS`, and decide whether to mount pre-generated `makhos-tbgen` slices (only needed beyond the lazy 3-piece / 4-king coverage).
- **Game-over positions** (a side has no pieces) show "No tablebase result" rather than a game-over message; terminal positions with pieces but no legal moves show "Game over".
- Thai strings in the panel are plain English literals (not run through the i18n files), like the other Thai-specific UI added in earlier phases.
- The opening explorer (masters / lidraughts DB) is not available for Thai; the explorer button now opens the tablebase panel for Thai instead.
