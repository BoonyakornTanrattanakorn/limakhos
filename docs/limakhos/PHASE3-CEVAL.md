# Phase 3 (browser ceval): Local WASM analysis for `thai` via `makhos-wasm`

Branch `limakhos/phase3-ceval`, branched from `limakhos/integration`. Browser-side live analysis (`ceval`) is now enabled for `thai` in the analysis board, post-game analysis, and studies using our Rust engine compiled to WebAssembly (`makhos-wasm`), while all other variants continue to use Scan unchanged.

## Architecture & What Changed

### Vendor WASM & Web Worker (`public/vendor/makhos/`)
- `public/vendor/makhos/makhos_wasm.wasm` (499,306 bytes): release build of `crates/makhos-wasm` from the engine repository (`C:\Users\Korn\.t3\projects\limakhos`, commit `2feaabc`).
- `public/vendor/makhos/makhos-worker.js`: classic Web Worker loaded via `li.assetUrl('vendor/makhos/makhos-worker.js', { sameDomain: true })`. Implements the `env` host imports expected by `makhos-wasm`:
  - `host_now_ms()` -> `performance.now()`
  - `host_should_abort()` -> checks `Int32Array` over `SharedArrayBuffer` when `crossOriginIsolated === true`
  - `host_on_progress(ptr, len)` -> decodes UTF-8 JSON progress payloads (`depth`, `nodes`, optional `lines`) and streams them back to the main thread
  - Marshals JSON requests/responses across `wasm_alloc`, `wasm_dispatch`, `wasm_dealloc` (packed `u64` pointer/length via `BigInt`).
  - Accepts a precompiled `WebAssembly.Module` from the main thread (via `{ type: 'init', module, wasmUrl, abortBuffer }`) and falls back to fetching `wasmUrl` if needed.

### `ui/ceval` (`MakhosPool`, conversion, multi-PV, TCA display)
- `ui/ceval/src/makhosConvert.ts`: pure conversion helpers (no browser globals) for FEN, moves, scores, and `Tree.ClientEval` construction.
- `ui/ceval/src/makhosPool.ts`: `MakhosPool` implementing `CevalPool`:
  - Lazy single-promise WASM fetch and compilation (`WebAssembly.compileStreaming` when `content-type` includes `application/wasm`, falling back to `arrayBuffer()` + `WebAssembly.compile()`).
  - Preemptible worker lifecycle: uses `Atomics.store` cooperative abort + `150ms` drain when `crossOriginIsolated` provides `SharedArrayBuffer`, or terminates the running worker immediately and spawns a replacement using the cached `WebAssembly.Module`.
  - Resolves `history_hashes` via `inspect` (cached by board + turn) when `historyFens` has multiple reversible plies so threefold repetition avoidance works in king endgames.
  - Emits progress updates (`depth >= 1` when `lines.length > 0`) and final `analysis` results, supporting `resume` when continuing deeper on the same position.
- `ui/ceval/src/types.ts`: added `historyFens?: string[]` to `Work` and `CevalPool` interface.
- `ui/ceval/src/ctrl.ts`:
  - Removed the `!== 'thai'` guard from `allowed` (requiring `wasmSupported` for `thai`).
  - Routed `thai` to `MakhosPool` and kept `Pool` (Scan) untouched for all other variants.
  - Enabled `multiPv` (`storedProp(storageKey('ceval.multipv'), opts.multiPvDefault || 3)`, 1–5 lines) for `thai`, separate `ceval.max-depth-thai` (default `18`, calibrated up to `22` by `npsRecorder`), and capped infinite/go-deeper depth at `48` (matching `makhos-engine`'s supported limit).
- `ui/ceval/src/pv2san.ts` & `ui/ceval/src/view.ts`:
  - Displays `'Makhos'` (instead of `Scan 3.1`) + `wasm` badge in the ceval header for `thai`.
  - Passes `tca = (instance.variant.key === 'thai')` to `pv2san`, converting rendered PV moves to TCA 1–32 notation (`san2tca`).

### Analysis, Post-Game, Studies & CSP
- `ui/analyse/src/actionMenu.ts`: shows `'Makhos'` in the enable toggle title and renders the `Multiple lines` (`#analyse-multipv`, 1–5) slider for `thai`.
- `ui/analyse/src/study/studyCtrl.ts`: removed the `!== 'thai'` guard on `computer` so Thai studies enable `ceval` when `features.computer || practice` is enabled (the server-side Scan `serverEval` tab in `studyView.ts` stays disabled for `thai` because `Game.analysableVariants` does not include `Thai`).
- `ui/analyse/src/practice/practiceCtrl.ts`: converts `nodeBestSan` with `san2tca` for `thai`.
- `app/templating/AssetHelper.scala`: added `'wasm-unsafe-eval'` to `scriptSrc` in `basicCsp` so strict browser CSP permits `WebAssembly.compile` / `WebAssembly.instantiate` on analysis and study pages without enabling JS `eval`.

## How `makhos-wasm` Is Built & Copied

From the read-only engine repo (`C:\Users\Korn\.t3\projects\limakhos`, commit `2feaabc`), using an external `CARGO_TARGET_DIR`:

```sh
CARGO_TARGET_DIR=/tmp/makhos-wasm-target \
  cargo build --manifest-path /path/to/limakhos/Cargo.toml \
  -p makhos-wasm --target wasm32-unknown-unknown --release

cp /tmp/makhos-wasm-target/wasm32-unknown-unknown/release/makhos_wasm.wasm \
   public/vendor/makhos/makhos_wasm.wasm
```

No changes to `makhos-wasm` were required.

## FEN, Move, and Score Mapping

1. **FEN conversion (`serverFenToMakhosFen`)**:
   - `lidraughts` passes FENs in `Pos64` server field numbers with `:H<n>` and `:F<n>` (e.g. `W:W25..32:B1..8:H0:F1`).
   - `makhos-core` expects TCA 1–32 numbers (`tca = 33 - field`) with optional `:H<n>` and rejects `:F<n>` or ghost pieces (`G`/`P`).
   - `serverFenToMakhosFen` mirrors square numbers `1..32 -> 33 - f`, drops `G`/`P` ghost tokens, preserves `:H<n>`, strips `:F<n>`, and sorts each side's pieces ascending.
2. **PV moves (`tcaMoveToServerScan` + `pv2san`)**:
   - `Tree.PvData.moves` stores Scan-style server-numbered tokens (`27-23`, `28x19x10x3`) constructed from `CoreMove.path` and `CoreMove.captures`. Keeping `Tree.PvData.moves` in server field numbers lets `scan2uci`, `draughtsground` best-move / multi-capture arrows, `hovering`, `playUci`, and `evalCache` work unmodified.
   - `pv2san` shortens captures (`from x to`) and applies `san2tca` when `tca` is true so all PV text in the UI renders in TCA notation (`5-9`, `5x32`).
3. **Score mapping (`makhosLineToPvData`)**:
   - `makhos-engine` uses `MAN_VALUE = 100` centipawns (matching Scan's `score * 100` centi-piece scale expected by `renderEval` and `winningChances`).
   - `cp` uses `line.score_light_cp` directly (already Light/White POV: `+` favors Light/White, `-` favors Dark/Black).
   - `win` maps `line.mate_in` (which `makhos-engine` reports from side-to-move's perspective) to White POV: `+mate_in` when `sideToMove === 'W'`, `-mate_in` when `sideToMove === 'B'`. When `win` is set, `cp` is `undefined`.
   - When `lines` is empty (terminal position), `makhosAnalysisToClientEval` returns `null` so empty `pvs` are never emitted.

## Verification & Test Results

- **Docker UI & App build**:
  - `docker build --target ui -t lk-ceval:ui -f docker/dev/Dockerfile .` — passed (`ui/build prod`, all TS modules and gulp bundles).
  - `docker compose -f docker/dev/compose.yml -f <override-9668> -p lk-ceval up -d --build` — passed (`ui`, `build`, and `run` stages; app booted on host port `9668`).
- **JS Unit Tests (`ui/ceval/test/makhos.test.js` & `ui/draughtsground/test/tca.test.js`)**:
  - Executed compiled `dist` against Node `v22.23.5`:
    - `tca tests passed`
    - `makhos ceval tests passed` (covers `serverFenToMakhosFen`, `tcaMoveToServerScan`, `makhosLineToPvData`, `makhosAnalysisToClientEval`, `pv2san` with `tca = true`, and live `makhos_wasm.wasm` `analyze` for start position multi-PV=3 and forced capture win `#1`).
- **Playwright Chromium E2E (`lk-ceval` stack on `-p lk-ceval`, host port `9668`, proxied on `127.0.0.1:9663 -> app:9663`)**:
  - `/analysis/thai`: toggle enables `Makhos WASM`, reaches `Depth 18/18`, renders eval `0`, 3 TCA PV lines (`1. 5-9 ...`, `1. 8-11 ...`, `1. 6-10 ...`), and 3 board arrows; action menu `#analyse-multipv` slider switches to 5 lines; clicking PV plays move and updates analysis to Dark's turn (`1...`); toggling off stops computing.
  - `/analysis/thai/W:WK29:B15:H0:F10` (TCA `W:WK4:B18`): shows `#1`, `10. 4x22`, and capture arrow.
  - `/analysis/thai/W:WK28:B24,15,6` (TCA `W:WK5:B9,18,27`): shows `#1`, `1. 5x32`, `data-uci="28191001"`, and 3-segment capture arrow.
  - Post-game analysis (`/5UAGgdp0` after a 2-ply Thai game + resignation): `Makhos WASM Depth 18/18` with 3 TCA PV lines and arrows.
  - Study (`/study/ImuaFmaO` created from the Thai game): `Makhos WASM Depth 18/18` with 3 TCA PV lines and arrows.
  - `/analysis/standard` regression check: still uses `Scan 3.1`.
  - Console / page errors: `0` errors (`Ignored pre-existing 404 count: 0`).
- **Screenshots** saved under `docs/limakhos/screenshots/`:
  - `ceval-analysis-start.png`
  - `ceval-action-menu.png`
  - `ceval-analysis-mate.png`
  - `ceval-analysis-multicapture.png`
  - `ceval-postgame.png`
  - `ceval-study.png`

## Open Issues

- **Cooperative abort (`SharedArrayBuffer`)**: `MakhosPool` uses `Atomics` soft abort only when `crossOriginIsolated === true` (requires COOP/COEP headers). Without those headers, stopping an active search terminates the Web Worker and spawns a new one from the cached `WebAssembly.Module` (fast, ~2 ms, but clears that worker's transposition table).
- **Blank study default variant**: Creating a study from `/study` via the `+` button (`form.new-study`) lands on `ChapterMaker.fromFenOrBlank` with `data.variant = None`, which falls back to `Variant.default` (`Standard`) rather than `Variant.defaultPlayable` (`Thai`). Creating a study from a Thai game/analysis (`POST /study/as`) or adding a new chapter via the chapter modal (`Variant.allVariants`) selects `Thai`.
- **Upstream `pv2san.ts` 1-ply `#` suffix**: In `ui/ceval/src/pv2san.ts`, `turn` is flipped inside the move-formatting loop before checking `if (win > 0 === turn) winPlies--`, so a 1-move forced win displays `10. 4x22` rather than `10. 4x22#` (while `pearl` correctly displays `#1`). Left unchanged to match upstream Scan behavior.
- **Node 14 WASM engine test**: The `ui` Dockerfile stage runs `node:14` (V8 8.4), which cannot compile Rust 1.91 `wasm32-unknown-unknown` reference-types output (`expected table index 0`); `ui/ceval/test/makhos.test.js` runs the live WASM checks on Node >= 18 / modern browsers.
