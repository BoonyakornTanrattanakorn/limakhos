# Phase 0: build test of the lidraughts fork

Result: lidraughts builds from a clean checkout and runs, entirely in Docker, with one command. No Scala/TypeScript
source change was needed; every fix is in build plumbing. Verified 2026-12-09 on Windows 11 / Docker Desktop 27.5
(16 CPUs, 31 GB). Cold build is about 25 minutes (sbt dependency resolution alone is about 11.5 minutes, then ui
about 1 minute and `sbt stage` about 2 minutes on 16 cores); later builds reuse Docker layers.

## The one command

```sh
git clone --recurse-submodules https://github.com/BoonyakornTanrattanakorn/limakhos.git
cd limakhos
git checkout limakhos/phase0-build   # until merged
docker compose -f docker/dev/compose.yml up --build
```

App: http://localhost:9663 (pages, assets and websockets all from the same process). Stop with Ctrl-C;
`docker compose -f docker/dev/compose.yml down -v` also drops the Mongo volume.

If the repo was cloned without `--recurse-submodules`, run `git submodule update --init` first (see fix 1).

The one command was re-run from a fresh `git clone --recurse-submodules` of the committed branch and the smoke test passed there too
(that re-run reused Docker layer cache from the earlier builds, so the 25 minute figure is from the first cold build).

Headless smoke test (second command, needs the stack up):

```sh
docker compose -f docker/dev/compose.yml --profile smoke run --rm smoke
```

## What was added

| File | Purpose |
|---|---|
| `docker/dev/Dockerfile` | 3 stages. `ui`: node 14 + yarn + gulp-cli, `ui/build prod`. `build`: JDK 8 (Temurin) + sbt 0.13.18 launcher, `sbt stage` with `SERVE_ASSETS=1`. `run`: JRE 8 + staged app (551 MB image). |
| `docker/dev/compose.yml` | `mongo` (4.0, volume, healthcheck), `app`, optional `smoke` (profile). |
| `docker/dev/dev.conf` | Dev override (not named application.conf: that name is gitignored), `include "base"`, loaded with `-Dconfig.file`. `base.conf` is untouched. |
| `docker/dev/sbt-repositories` | sbt launcher/plugin repositories (see fix 5). |
| `docker/dev/smoke.mjs`, `package.json` | The headless check. |
| `.dockerignore`, `.gitattributes` | Keep the context small; force LF on shell scripts. |
| `ui/build` | One line: build order fix (fix 3). |

## Every build fix and why

1. **Git submodules were not checked out.** `public/vendor/{bar-rating,hopscotch,multiple-select,shepherd}` are
   submodules and a plain clone leaves them empty. Use `--recurse-submodules` (or `git submodule update --init`).
   The Docker context copies `public/` as is.
2. **CRLF line endings broke `ui/build`** (`/bin/bash: -: invalid option`) on a Windows checkout with
   `core.autocrlf=true`. Fixed twice: `.gitattributes` forces LF for `ui/build`, `bin/*`, `docker/**`, `*.sh`; and the
   Dockerfile runs `sed 's/\r$//'` on `ui/build` before executing it.
3. **`ui/build` compiled TypeScript packages in the wrong order.** `ui/draughts` imports `draughtsground/util`, which only
   exists after `ui/draughtsground` has been compiled (its `outDir` is `.`). Upstream order was
   `draughts draughtsground common` and failed with `TS2307: Cannot find module 'draughtsground/util'` on a clean tree.
   Changed to `draughtsground draughts common`.
4. **`gulp gitSha` needs a git commit** (`git rev-parse -q --short HEAD`, used to stamp the console banner) but `.git` is
   not in the Docker context. The ui stage creates a throwaway repo with one empty commit.
5. **Dead/moved Scala repos.** `repo.typesafe.com` now 302-redirects to cloudsmith/jfrog and several old layouts 404.
   Working combination: download `sbt-launch.jar` 0.13.18 from `repo.scala-sbt.org/scalasbt/ivy-releases`, and give sbt a
   repositories file (`-Dsbt.repository.config`) with Maven Central plus the scala-sbt `ivy-releases` and
   `sbt-plugin-releases` repos. Do NOT add `-Dsbt.override.build.repos=true`: the build's own resolvers carry
   `raw.githubusercontent.com/ornicar/lila-maven` (scalalib, compression, kamon `0.6.4.2-LILA`), awesomepom and the
   prismic S3 repo, and overriding drops them (`unresolved dependency: com.github.ornicar#scalalib_2.11;6.7`).
   Those GitHub/S3 repos are still alive today; they are a long-term supply risk, so Phase 6 should mirror them
   (e.g. cache `~/.ivy2` into a base image or a private Maven repo).
6. **sbt 0.13 has no `-batch` flag.** The Docker `sbt` wrapper is a plain `java -jar sbt-launch.jar`; stdin is closed with
   `</dev/null` so it does not wait for input.
7. **Dependency layer.** `COPY build.sbt project` then `sbt update` is a separate layer, so editing sources does not
   re-download plugins and libraries.
8. **GeoIP database is mandatory to boot** (`FileNotFoundException: data/GeoLite2-City.mmdb` in `security/Env`). The run stage
   `ADD`s MaxMind's public test DB (`GeoIP2-City-Test.mmdb`) as `data/GeoLite2-City.mmdb`. Fine for dev; production
   needs a real GeoLite2 file (licence key) mounted at `geoip.file`.
9. **`RUNNING_PID` crash loop.** After the first boot failure the restart policy hit "This application is already running".
   The start command sets `-Dpidfile.path=/dev/null`.
10. **CSRF/Origin check.** POSTs with an `Origin` other than `net.domain` get 403. Anything calling the app (smoke test,
    later Cloudflare Tunnel) must present `Origin: <net.base_url>`. The smoke test takes this as its 3rd argument.

## Services

Mandatory: **MongoDB** only (three URIs in `base.conf`: `mongodb.uri`, `puzzle.mongodb.uri`, `insight.mongodb.uri`;
the dev override points all at the `mongo` container; 4.0 works with ReactiveMongo 0.12.2).

No Redis. Nothing else is required to boot. Disabled or inert in dev (all already off in `base.conf`, no edit needed):

- Elasticsearch: `search.enabled = false`, `search.writeable = false` (search modules no-op).
- InfluxDB/Kamon: the `kamon-influxdb` module has `auto-start = no`; `bin/dev.default` turns it on with
  `-Dkamon.auto-start=true`, our start command does not. `Kamon.start()` still runs in-process, which is harmless.
- reCAPTCHA off, email confirmation off, mailgun/Slack/push/Stripe/PayPal keys empty or test values.
- Network calls that still happen and fail soft: Prismic blog, ornicar disposable-email list, Tor exit list,
  Cloudflare DNS-over-HTTPS (used by signup to validate email MX, so signup needs outbound internet),
  `expl.lidraughts.org` and `tablebase.lidraughts.org` (explorer, unused).
- `draughtsnet.offline_mode = true` in `base.conf`: any client, with any 8-char key, can fetch work.

Dev overrides (`docker/dev/dev.conf`): `net.domain`, `net.socket.domain`, `net.asset.domain` = `localhost:9663`,
`net.base_url`, `net.ratelimit = false`, `play.crypto.secret` (change it for anything shared), the three Mongo URIs.

## Verification (what was and was not tested)

Tested, all on the running containers (`smoke.mjs`, rerun 5 times, last run all PASS):

- `GET /` 200; all assets the home page references return 200 from `/assets/_<version>/...` (site/lobby/round JS,
  CSS, piece CSS, font, jquery).
- Signup of two accounts via `POST /signup` (303), logged in (`data-user` on `/`).
- Friend challenge `POST /setup/friend` with `variant=11` (Russian), accepted by the second account
  (`POST /challenge/:id/accept`), both player game pages load with `variant.key = russian`, `board = {key:"64", size:[8,8]}`,
  FEN `W:W21..32:B1..12`.
- Both player websockets (`/:fullId/socket/v3`, authenticated with the session cookie) opened; moves `2420`, `0913`, `2318`
  sent as `{"t":"move","d":{"u":"2420",...}}`; the server accepted them, broadcast `move` events with new FEN,
  legal `dests`, clocks, and a reload shows the updated FEN.
- `GET /draughtsnet/status` returns `{"analysis":{"queued":0}}`; `POST /draughtsnet/acquire` returns 204 (no work).

Not tested: play vs computer (needs a draughtsnet client/Scan), analysis, puzzles, `ui/build dev` target,
`sbt test`, tournaments, 10x10 variants, any real-browser rendering (no screenshots; the browser JS was only checked to be served, not executed).

## Findings on the unverified items from the handoff

### Asset and socket domain config keys

- `net.domain`, `net.socket.domain`, `net.asset.domain`, `net.protocol`, `net.base_url` in `conf/base.conf`
  (defaults: `socket.${net.domain}`, `asset.domain = ${net.domain}`).
- Read in `modules/api/src/main/Env.scala` (`Net.AssetDomain`, `Net.SocketDomain`), used by `app/templating/AssetHelper.scala`.
- Assets: `assetBaseUrl = "//" + assetDomain`; every asset URL is `//<asset.domain>/assets/_<6-char version>/<path>`
  (`assetUrl`), plus `staticUrl` = `/assets/<path>` unversioned (jquery, sounds). The version is random per boot
  (`modules/common/src/main/model.scala`, `AssetVersion`), so a CDN deploy must either pin it or serve both routes.
  `conf/routes` serves them through `controllers.Main.versionedAsset` and `Assets.at("/public")`.
  The page also carries `data-asset-url` and `data-asset-version` on `<body>` (`app/views/base/layout.scala`).
  `SERVE_ASSETS=1` at build time packages `public/` into the app; unset it when a CDN serves assets.
- Sockets: `<body data-socket-domain=...>` set from `socketDomain`; `ui/site/src/socket.js` builds
  `ws(s)://<socket.domain>/<path>`. Paths: `/socket/v3`, `/:fullId/socket/v3`, `/lobby/socket/v3`, `/study/:id/socket/v3` ...
  (see `conf/routes`; the browser uses v3, v2 is kept for old clients).
- CSP is derived from the same domains (`AssetHelper.basicCsp`): with a separate asset domain, `script-src`, `style-src`,
  `font-src` allow it and `connect-src` allows `wss://<socket.domain>`.
  `sameAssetDomain = (net.domain == net.asset.domain)` also toggles whether script nonces are used.
- Phase 6 consequence: set `net.asset.domain = assets.limakhos.tanrattanakorn.com`, `net.domain = socket.domain = limakhos.tanrattanakorn.com`,
  `net.protocol = https://`. Cross-origin font loads need CORS headers on the asset host (the font preload has `crossorigin`).
- Unrelated keys also containing the domain: `*.net.domain` in chat/lobby/round/study/tournament/report/i18n/analyse/security
  (all point at `${net.domain}`), `oauth.base_url`, `mailgun.sender`, `slack.domain`.

### 8x8 numbering and orientation

Server (Scala), `modules/draughts/src/main`:
- `Pos.scala`, `object Pos64` / `class Pos64(x, y)`: `fieldNumber = 4*(y-1) + x`, x in 1..4 (dark squares in that row, left to right),
  y in 1..8 with **y = 1 at the top (rank 8) as seen from White**. So field 1 = b8, 4 = h8, 5 = a7, 29 = a1, 32 = g1.
  Algebraic form is derived in `alg2pos`/`field2alg`: `algY = 9 - y`, `algX = 2x - algY % 2`. a1 is a dark square.
  `Pos64.hasAlgebraic = true` (`Pos100` has none). `Pos.key` is zero-padded (`"05"`), `shortKey` is `"5"`.
- `Pos.scala` also holds the move tables `movesDown/movesUp/movesHorizontal` (left, right, straight destinations per field).
- `Board.scala` `BoardSize.D64` (`pos = Pos64`, 8x8, `fields = 32`), `D100`; `Board.san2alg` converts a move string.
- `variant/Russian.scala`: `id = 11`, `gameType = 25`, `boardSize = Board.D64`, three-rank start
  `W:W21..32:B1..12`, `Variant.symmetricThreeRank`. `Brazilian.scala` is the other 8x8 variant. Variant list in `variant/Variant.scala`.
  Promotion row is `promotableYWhite = 1`, `promotableYBlack = height`.
- Piotr encoding (`Piotr.scala`) maps each field number to a character (used for compact encodings; not traced further).

Client, `ui/draughtsground/src` (TypeScript):
- `util.ts`: `allKeys` ("01".."50"), `algebraicKeys` and `san2alg` for the 32 squares (identical mapping to the Scala one),
  `key2pos`/`pos2key` take a `boardSize` (`[8,8]`), `posToTranslateBase` places squares: with `asWhite` false the
  board is rotated 180 degrees (`xf - ...`, `boardSize[1] - pos[1]`). Orientation is just `state.orientation`
  (`white|black`, `state.ts`, `config.ts`); there is no separate Thai logic.
- `state.ts` default `boardSize: [10, 10]`; the round passes `data.game.variant.board.size` (`ui/round/src/ground.ts`).
- `fen.ts` parses the draughts FEN, `render.ts` draws, `premove.ts`/`drag.ts` handle moves; the server
sends `captLen` and `dests` with each position, and multi-jump input lives in `ui/round/src` and draughtsground `drag.ts`/`board.ts` (not read in detail yet; Phase 2 task).
- Wire format for moves: `uci` is concatenated two-digit field numbers (`2420`, captures `2418` etc.); server sends
  `dests` as `{ "06":"09", "11":"1516" }` (origin -> concatenated destinations).
- `ui/draughts/src` mirrors `san2alg` for the analysis tools.

Thai (TCA) relation, derived from the handoff table and not yet checked against `makhos-core`: the Thai board has the same
geometry as lidraughts Russian (a1 dark, Light at the bottom). TCA numbers run the opposite way, so
`TCA = 33 - lidraughts_field` (a1 = 29 <-> 4, g1 = 32 <-> 1, h8 = 4 <-> 29: the main diagonal 4-29 holds). Thai start
Light 1-8 = fields 32..25, Dark 25-32 = fields 8..1. So Phase 2 can keep Pos64 and add a notation/number mapping layer
instead of re-orienting the board (to be confirmed in Phase 1 against fixtures).

### draughtsnet wire protocol

Server: `modules/draughtsnet/src/main` (`JsonApi.scala` shapes, `DraughtsnetApi.scala` queue logic, `Client.scala`,
`Work.scala`, `Player.scala` builds move work, `UciToPdn.scala`), HTTP in `app/controllers/Draughtsnet.scala`, routes
in `conf/routes` (line ~363). A fishnet clone for Scan; all POSTs are JSON.

```
POST /draughtsnet/acquire
POST /draughtsnet/move/:workId        (8 chars)
POST /draughtsnet/commentary/:workId
POST /draughtsnet/analysis/:workId
POST /draughtsnet/abort/:workId
GET  /draughtsnet/key/:key            200 if key known, else 404
GET  /draughtsnet/status              {"analysis":{"queued":N}}
```

Every request body carries `{"draughtsnet": {"version": "1.0.0", "python": "<opt>", "apikey": "<8 chars>"},
"scan": {...}}`. Acquire: `scan = {"name": "Scan 3.1"}`. Response to acquire and to each result POST: `202` with a work item, or `204` when
there is none (a result POST thus doubles as the next acquire).

Work item (JSON):
```
{ "work": {"type": "move", "id": "<8>", "level": 1..8, "clock": {"wtime": cs, "btime": cs, "inc": s}},
  "game_id": "<id>", "position": "<scan-format position>", "variant": "russian", "moves": "<space separated Scan moves>" }
{ "work": {"type": "analysis", "id": ...}, "nodes": 5000000, "skipPositions": [..], <game fields as above> }
{ "work": {"type": "commentary", "id": ...}, <game fields> }
```
`position` comes from `Forsyth.exportScanPosition` and `moves` from `draughts.Replay.exportScanMoves` (Scan notation,
`from-to` / `fromxto...` with field numbers), so the worker speaks **Scan/hub notation, not UCI**. `variant` is the key
(`russian`, `standard`, `frisian` ...), which is the hook for a `thai` key later.

Results:
- move: `{"draughtsnet": {...}, "scan": {"name": ...}, "move": {"bestmove": "2420", "taken": "..."}}` (`MoveResult(bestmove, taken)`; `bestmove` parsed by `Uci.apply`).
- analysis: `"scan": {"name": ..., "options": {"threads": "2", "hash": "64"}}`, `"analysis": [ eval | {"skipped": true} | null, ... ]`, one entry
  per ply; eval = `{"pv": "<uci list>", "score": {"cp": int} or {"win": int}, "time": ms, "nodes": n, "nps": n, "depth": d}`.
  A null first element means partial analysis. Completed analyses below ~1.8M median nodes are rejected as weak.
- commentary: `"commentary": <one eval as above>`.

Auth: in `base.conf`, `draughtsnet.offline_mode = true` means any client key is accepted (the built-in "offline" client has all skills);
with it false, clients are rows in `draughtsnet_client` and keys are checked (`DraughtsnetApi.authenticateClient`, `client_min_version = "1.0.0"`).
Phase 3 should keep offline mode off in production and mint a key for `draughtsnet-makhos`.
Verified live: `acquire` with a made-up key returned 204 in dev (offline mode).
Open question for Phase 3: the existing external worker is RoepStoep's `lidraughts-draughtsnet` (Python, wraps Scan); a Rust client only
has to implement the table above.
