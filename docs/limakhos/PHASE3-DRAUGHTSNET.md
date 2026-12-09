# Phase 3: Server-Side Engine (`draughtsnet` + `makhos-draughtsnet`) for Thai

Branch `limakhos/phase3-draughtsnet` (from `limakhos/integration`) in the lidraughts fork, paired with `crates/makhos-draughtsnet` on `feat/draughtsnet-and-tb` in the engine repo.

Both post-game computer analysis and play vs computer (levels 1–8) work end to end for `thai` with `draughtsnet.offline_mode = false` and a registered client key.

## Protocol Mapping & Fixes

### Wire protocol (`Scala` <-> `makhos-draughtsnet`)

All coordinates on the `draughtsnet` wire stay in **server field numbers (`Pos64`: `1..=32`)**, matching `Forsyth.exportScanPosition` and `Move.toScanMove`. `makhos-draughtsnet` converts at the boundary with `tca = 33 - field`.

| Endpoint / Field | Direction | Format | Notes |
|---|---|---|---|
| `GET /draughtsnet/key/:key` | Worker -> Server | `200` / `404` | Checked on worker startup. Now returns `200` when `offline_mode = true` (`DraughtsnetApi.keyExists`), matching `authenticateClient`. |
| `POST /draughtsnet/acquire` | Worker -> Server | `{"draughtsnet":{"version":"1.0.0","python":...,"apikey":"..."},"scan":{"name":"..."}}` | Returns `202` + work JSON, or `204`. |
| `Work.Game.position` | Server -> Worker | 33 chars: `[WB][wWbBe]{32}` | **Fix (`JsonApi.fromGame`)**: used `Forsyth.<<@(g.variant, initialFen)` instead of `Forsyth << initialFen` (which defaulted to `Standard` 10×10 and emitted 51 chars). |
| `Work.Game.variant` | Server -> Worker | `"thai"` | Only `"thai"` is accepted by `makhos-draughtsnet`; other variants return `/abort/:id`. |
| `Work.Game.moves` | Server -> Worker | Space-separated Scan tokens (`27-23`, `28x3x24x15x7`) | Step-by-step UCIs in `uciMemo` are folded into whole moves and exported with `Replay.exportScanMoves`. |
| `POST /draughtsnet/move/:id` | Worker -> Server | `{"move":{"bestmove":"2803","taken":"241507"}, ...}` | 4-char zero-padded `orig+dest`; `taken` lists captured squares. `RoundDuct` + `Player.applyUci` step multi-captures jump-by-jump while passing `fullCapture.capture` so ambiguous routes resolve cleanly. |
| `POST /draughtsnet/analysis/:id` | Worker -> Server | `{"scan":{"name":...,"options":{"threads":"1","hash":"8"}},"analysis":[...]}` | One entry per ply (`moves + 1`): `{"pv":"28191003 0610","score":{"cp":...}|{"win":...},"time":ms,"nodes":n,"nps":n,"depth":d}`, `{"skipped":true}`, or `null`. Terminal positions report `win: 0` (filtered by `AnalysisBuilder`). `complete.weak` only rejects `standard` games. |
| `POST /draughtsnet/abort/:id` | Worker -> Server | Same body as `/acquire` | Re-queues unacquired work on worker shutdown or unsupported variant. |

### Server & UI fixes on `limakhos/phase3-draughtsnet`

1. **`modules/draughtsnet/src/main/JsonApi.scala`**: Parse `initialFen` with `Forsyth.<<@(g.variant, initialFen)` so `exportScanPosition` emits the 33-char 8×8 Scan string for Thai.
2. **`modules/draughtsnet/src/main/DraughtsnetApi.scala`**: Return `fuTrue` in `keyExists` when `offlineMode = true` so `makhos-draughtsnet` startup checks succeed in dev offline mode as well as with registered keys.
3. **`modules/game/src/main/Game.scala`**: Add `draughts.variant.Thai` to `Game.analysableVariants` so finished/imported Thai games (>4 plies) expose the "Request a computer analysis" button and `/<id>/request-analysis`.
4. **`modules/draughtsnet/src/main/UciToPdn.scala` & `modules/draughts/src/main/format/pdn/parsingModel.scala`**: Pass `Uci.Move.capture` into `sit.move(..., captures = ...)` and respect `captures` in `Std.move` even when `ghosts == 0` so multi-jump PVs and Scan moves resolve unambiguously.
5. **`modules/round/src/main/RoundDuct.scala` & `modules/round/src/main/Player.scala`**: Carry `fullCapture.capture` in `Uci.Move` and pass `captures` through `applyUci` -> `game.draughts(...)` during step-by-step AI multi-captures.
6. **`modules/analyse/src/main/Advice.scala` & `modules/round/src/main/TreeBuilder.scala`**: Format `"Best move was <move>."` in analysis comments with `ThaiNumbering.serverMoveToTca` for Thai games.
7. **`ui/analyse/src/ctrl.ts` & `ui/tree/src/ops.ts`**: Compute `node.alg = san2coord(n.san, coordSystem)` on incoming `mergeAnalysisData` trees and trailing `reconstruct` children so computer-analysis variations render in TCA notation rather than server numbers.
8. **`ui/lobby/src/boot.js`**: Default `variantKey` and `FromPosition` AI rating lookup to `'thai'` / `'13'` when `#sf_fenVariant` is absent (as in `/setup/ai`).

## Client-Key Setup

In production (`draughtsnet.offline_mode = false`), every worker key must exist in MongoDB collection `draughtsnet_client` (`lidraughts` database).

Register a key directly in MongoDB (example key `makhos01`, owner `limakhos`, skill `all`):

```sh
docker exec <mongo-container> mongo lidraughts --quiet --eval '
  db.draughtsnet_client.updateOne(
    { _id: "makhos01" },
    { $set: { userId: "limakhos", skill: "all", enabled: true, createdAt: new Date() } },
    { upsert: true }
  )
'
```

Or via the server's internal CLI command (`modules/draughtsnet/src/main/Env.scala`):

```text
draughtsnet client create <userId> [analysis|move|commentary|all]
```

Verify key lookup (before starting the worker):

```sh
curl -i http://localhost:9669/draughtsnet/key/makhos01   # 200 OK
curl -i http://localhost:9669/draughtsnet/key/unknown1   # 404 Not Found
```

Notes:
- Valid `skill` values are `"move"`, `"analysis"`, `"commentary"`, and `"all"`.
- `userId` is shown in `"Provided by <userId>"` on completed analyses (use `"lidraughts"` for `"Provided by lidraughts"`).
- `DraughtsnetRepo` caches client lookups for 5 minutes; restart `app` or wait 5 minutes if replacing an existing disabled key.

## Compose Service Definition

Reusable `draughtsnet` service for `deploy/compose.yml` (points at the internal `app:9663` service so draughtsnet traffic does not need to go through the external proxy):

```yaml
  draughtsnet:
    build:
      context: <path-to-makhos-engine-repo>
      dockerfile: crates/makhos-draughtsnet/Dockerfile
    depends_on:
      - app
    environment:
      DRAUGHTSNET_ENDPOINT: "http://app:9663/draughtsnet"
      DRAUGHTSNET_KEY: "${DRAUGHTSNET_KEY}"
      DRAUGHTSNET_CONCURRENCY: "1"
      DRAUGHTSNET_POLL_SECS: "1"
      # Optional cap to keep per-ply search well under Cleaner's (plies * 6s + 3s) timeout:
      DRAUGHTSNET_ANALYSIS_NODES: "200000"
    restart: unless-stopped
```

Dev verification override (`docker compose -p lk-dnet -f docker/dev/compose.yml -f compose.lk-dnet.yml up -d`) used host port `9669` (`ports: !override ["9669:9663"]`), `-Dnet.*=localhost:9669`, and `-Ddraughtsnet.offline_mode=false`.

## Verification & Test Results

### Rust (`crates/makhos-draughtsnet` on `feat/draughtsnet-and-tb`)

`cargo test -p makhos-draughtsnet`: **34 passed, 0 failed** (31 unit tests in `src/lib.rs`, 3 integration tests in `tests/client_flow.rs`). No code changes were needed on the Rust side.

### Scala (`lidraughts-wt-server` on `limakhos/phase3-draughtsnet`, in `lk-dnet:build`)

| Module | Passed | Failed | Errors | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| `draughtsnet` | 5 | 0 | 0 | 0 | `ThaiDraughtsnetTest` (33-char Scan position, multi-jump Scan move folding, `WorkWrites`, `PostMove`/`PostAnalysis` parsing, `UciToPdn` + TCA advice) |
| `game` | 13 | 0 | 0 | 0 | `ThaiGameFlowTest` (includes `Game.analysable` for Thai) |
| `draughts` | 28 | 0 | 0 | 3 | `ThaiContentTest` (7), `ThaiPerftTest` (4), `ThaiMovesTest` (2), `ThaiGamesTest` (2), `ThaiNumberingTest` (3), `ThaiStepByStepTest` (3), `ThaiPdnTest` (7); 3 upstream perf specs skipped |
| `importer` | 5 | 0 | 0 | 1 | `DataFormTest` (2), `ThaiImportTest` (3); 1 upstream perf spec skipped |
| `round`, `analyse`, `setup` | 0 | 0 | 0 | 0 | Compile & `test` succeed (no specs) |

### End-to-End (Playwright Chromium in `node:22` on `-p lk-dnet`, port `9669`, `offline_mode = false`)

1. **Client key & worker**: Inserted `makhos01` (`skill: "all"`) into `lidraughts.draughtsnet_client`; `GET /draughtsnet/key/makhos01` returned `200`, `/unknown1` returned `404`. `makhos-draughtsnet 0.1.0` connected and recorded its `instance` (`Makhos 0.1.0`, `rust/makhos-draughtsnet 0.1.0`) in MongoDB.
2. **Setup AI modal (`a.config_ai`)**: Variant `<select>` offered only `Thai` (`13`) and `From Position` (`3`); levels `1`–`8` rendered (`dnet-setup-ai.png`).
3. **Thai vs Computer Level 1 (`lseIGXbw`, 5+8)**: Played 6 plies (`8-11 26-22 11-15 28-24 15-18 22x15`); Level 1 replied in 3–19 ms with legal moves including capture `22x15`, rendered in TCA notation (`dnet-game-level1.png`).
4. **Thai vs Computer Level 8 (`wZXDMTeN`, 5+8)**: Played 10 plies (`8-12 26-22 12-16 28-24 16-20 22-18 7-11 24-19 20-24 27x20`); Level 8 replied in 4–8 ms including capture `27x20`, rendered in TCA notation (`dnet-game-level8.png`).
5. **Post-game computer analysis (`wZXDMTeN`)**: Clicked "Request a computer analysis"; `makhos-draughtsnet` analyzed all 11 positions in `890 ms` (with `DRAUGHTSNET_ANALYSIS_NODES=200000`). UI rendered `#acpl-chart` eval graph SVG, ACPL summary (`dnet9ppwx`: `0` inaccuracies, `1` mistake, `0` blunders, `27` ACPL; `Scan level 8`: `0/0/0`, `2` ACPL), per-ply eval badges (`-0.1`, `0`, ..., `-1.3`), glyph `?`, comment `Mistake. Best move was 6-10.`, and TCA variation `5. 6-10 18-15 6. 11x18 [...]` (`dnet-analysis.png`).
6. **Errors**: `0` uncaught page errors, `0` unexpected console errors, `0` unexpected `>=400` HTTP responses (excluding the pre-existing upstream `javascripts/vendor/draughtsground.min.js` 404).

Screenshots saved under `docs/limakhos/screenshots/`:
- `dnet-setup-ai.png`, `dnet-game-level1.png`, `dnet-game-level8.png`, `dnet-analysis.png`

## Open Issues

- **Literate PDN export (`Annotator`)**: `modules/api/src/main/PdnDump.scala` / `modules/analyse/src/main/Annotator.scala` still embed server field numbers in literate PDN variations/comments (the web analysis board UI and inline comments now show TCA numbers).
- **Custom-FEN 16-move counter (`H`)**: Scan's 33-char `position` format has no half-move clock field, so `FromPosition` Thai games starting with `:H<n>` (`n > 0`) start `makhos-draughtsnet`'s `king_only_plies` counter at `0`.
- **Analysis node budget vs cleaner timeout**: `base.conf` sets `draughtsnet.analysis.nodes = 5000000` while `Cleaner` times out analysis after `plies * 6s + 3s`; production deployments should benchmark `5_000_000` nodes on target hardware or cap `DRAUGHTSNET_ANALYSIS_NODES` / `DRAUGHTSNET_ANALYSIS_TIME_MS`.
- **Rust crate cleanup**: `crates/makhos-draughtsnet/src/convert.rs` still contains two `TODO` comments from pre-Phase-1 (`field_to_tca` and `uci_path`), both verified working as written.
