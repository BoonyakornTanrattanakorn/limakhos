# Phase 6: deploy (local files only)

Branch `limakhos/phase6-deploy`, from `limakhos/integration`. Everything here is files plus a local verification. **Nothing was pushed,
published or sent anywhere**: no `git push`, no `docker push`, no GHCR login, no Cloudflare / wrangler / `gh` API call, no DNS.
The engine repo got one workflow file (branch `feat/draughtsnet-and-tb`), also unpushed.

Operator guide (day-to-day: first run, backups, restore, upgrades): [`deploy/README.md`](../../deploy/README.md).
This document: what was added, the one-time manual steps, what was verified, what is still open.

## Architecture

```
browser ──► Cloudflare (DNS, TLS, cache) ──► tunnel ──► cloudflared ─┬─► app:9663        https://limakhos.tanrattanakorn.com
                                                                     └─► tablebase:8081  https://tablebase.limakhos.tanrattanakorn.com
                          app ──► mongo ◄── mongo-backup (scheduled mongodump)
                          draughtsnet (makhos-draughtsnet) ──► app:9663/draughtsnet   (internal network only)
optional:  https://assets.limakhos.tanrattanakorn.com  = Cloudflare Workers Static Assets (the app's /assets files)
```

No service publishes a host port; Mongo has no auth and is only on the compose network.

## What was added

### Fork (`limakhos/phase6-deploy`)

| File | Purpose |
|---|---|
| `docker/prod/Dockerfile` | production image: same `ui` / `build` stages as `docker/dev/Dockerfile`, run stage differs (non-root user 10001, `prod.conf`, healthcheck on `/draughtsnet/status`, `ASSET_VERSION` build arg). The two Dockerfiles are copies; keep the `ui`/`build` stages in sync by hand. |
| `docker/prod/prod.conf` | production config, `include "base"` plus env-var driven values. `${VAR}` = required (app refuses to boot), `${?VAR}` = optional override. No secrets in the file. |
| `deploy/compose.yml` | the stack: `app`, `mongo`, `draughtsnet-register` (one-shot), `draughtsnet`, `tablebase`, `cloudflared`, `mongo-backup`. Required variables use `${VAR:?message}` so a missing one fails `up` with a clear message. |
| `deploy/.env.example` | every variable with comments and how to generate secrets |
| `deploy/README.md` | tunnel hostnames, first run, assets host, backup/restore, upgrades, local smoke test |
| `deploy/scripts/create-limakhos-user.{sh,js}` | renames a signed-up account to the reserved `limakhos` user (see "Findings") |
| `deploy/assets/collect.sh`, `wrangler.jsonc` | build the static-assets directory / Cloudflare Worker config (optional assets host) |
| `deploy/local-test/` | `compose.local.yml` + `local.env` + `verify.mjs`: run the real compose file on a laptop without Cloudflare and check it |
| `.github/workflows/limakhos-image.yml` | build `docker/prod/Dockerfile`, push `ghcr.io/<owner>/limakhos:{version,latest,edge,sha-xxxxxxx}` |
| `.github/workflows/limakhos-assets.yml` | `deploy/assets/collect.sh` + `cloudflare/wrangler-action@v3` (secrets by name only) |

Code changes (small, each commented in place):

- `modules/api/.../Env.scala`, `conf/base.conf`: new optional `net.asset.version`. When set (exactly 6 word characters) the
  `/assets/_<version>/` prefix is **pinned** instead of random per boot (see "Asset URLs").
- `app/templating/AssetHelper.scala`: the CSP derives `https://` / `wss://` from `net.protocol` as well as `req.secure`. Behind the tunnel
  the app sees plain http, so without this the CSP would have said `ws://<domain>:*` on an https site.
- `app/controllers/Blog.scala`, `app/views/base/layout.scala` (Phase 5 leftovers): the `<link rel=alternate ... atom>` is gone from the layout;
  `/blog`, `/blog/all`, `/blog/:year`, `/blog/:id/:slug`, `/blog/discuss/:id`, `/prismic-preview` redirect (303) to the home page and
  `/blog.atom` is a 404, instead of a 500 from the dead Prismic host. Routes are kept so reverse routes elsewhere still compile; the old
  controller is in git history.
- `content/limakhos/scripts/import.sh`: uses `pwd -W` when available so it also runs from Git Bash on Windows (docker.exe cannot read `/c/...`).
- `.gitattributes` (`deploy/**` LF), `.dockerignore` (`dist`, `deploy`).

### Engine repo (`feat/draughtsnet-and-tb`)

`.github/workflows/images.yml` (commit `415be6d`): builds `crates/makhos-draughtsnet/Dockerfile` and `crates/makhos-tb-server/Dockerfile`
from the repo root and pushes `ghcr.io/<owner>/makhos-draughtsnet` and `ghcr.io/<owner>/makhos-tb-server` on `v*` tags (`<version>` + `latest`),
pushes to `master` (`edge`) and manual runs; PRs only build. Crate code untouched.

### Upstream workflows

The fork had **no `.github/` directory and no other CI files** (`ls -a`, `git ls-files`), so there was nothing to disable or remove.
The two workflows above are the only ones.

## Production configuration (what `prod.conf` reads)

Required (boot fails without them): `LIMAKHOS_DOMAIN`, `LIMAKHOS_TB_ENDPOINT`, `LIMAKHOS_PLAY_SECRET`, `LIMAKHOS_API_TOKEN`,
`LIMAKHOS_BPASS_SECRET` (base64 of 16/24/32 bytes; **losing it makes every stored password unusable**), `LIMAKHOS_PASSWORD_RESET_SECRET`,
`LIMAKHOS_EMAIL_CHANGE_SECRET`, `LIMAKHOS_EMAIL_CONFIRM_SECRET`, `LIMAKHOS_LOGIN_TOKEN_SECRET`. Compose additionally requires
`LIMAKHOS_TB_DOMAIN`, `LIMAKHOS_BLIND_COOKIE_SALT`, `DRAUGHTSNET_KEY`, `TUNNEL_TOKEN`.
Optional: protocol (default `https://`), socket domain (default = domain: websockets go through the same hostname, not `socket.<domain>`),
asset domain, asset version, contact email, mail, mongo URIs, GeoIP file, JVM options, analysis nodes.

Fixed in `prod.conf`: `net.ratelimit = true`, `net.crawlable = false` (flip with `LIMAKHOS_CRAWLABLE`), `draughtsnet.offline_mode = false`,
`api.influx_event.env = "dev"` (otherwise the app would post deploy events to lidraughts' monitoring host), `trustxforwarded = true`.
Optional services stay off as in dev (search/Elasticsearch, reCAPTCHA, email confirmation, push, Kamon/Influx).

**`trustxforwarded = true`** matters: Play 2.4 ignores `X-Forwarded-For` unless it is set, so every visitor would arrive from the
cloudflared container IP and share one rate limit / ban bucket. Verified: without it a request with `X-Forwarded-For: 203.0.113.9` was logged as
`172.19.0.1`; with it, `1.1.1.1, 198.51.100.7` is logged as `198.51.100.7` (the last entry, the one Cloudflare's edge appends, which a
client cannot forge). It is only safe because the app has no published port.

**Mail:** lidraughts only has a Mailgun HTTP mailer (no SMTP). Without `LIMAKHOS_MAILGUN_API_URL`/`KEY` mail is only printed to the log: password
reset mail is unavailable. Email confirmation is off in any case. If you want working reset mails, create a Mailgun domain and fill the three variables.

**GeoIP:** the image ships MaxMind's public test database so the app can boot (fake locations). For real session locations mount a GeoLite2 file (licence key needed) and set `LIMAKHOS_GEOIP_FILE`.

## Draughtsnet with `offline_mode = false`

The app accepts only keys stored in Mongo `lidraughts.draughtsnet_client`. The worker key is **exactly 8 letters/digits**: the route is
`/draughtsnet/key/$key<\w{8}>` and the other routes use `\w{8}` for ids, so a longer key can never authenticate (found the hard way: a 15-character test key got 404 for a perfectly valid
document). Registration is automated: the one-shot `draughtsnet-register` service upserts
`{_id: DRAUGHTSNET_KEY, userId: "limakhos", skill: "all", enabled: true}` before the worker starts (the worker `depends_on` it with
`service_completed_successfully`, and on the app being healthy), and refuses a key that is not 8 letters/digits. It is idempotent, so it
runs on every `up`. The worker talks to `http://app:9663/draughtsnet` over the compose network, never through Cloudflare. The app caches key lookups for 5 minutes (a lookup made before the
document exists is cached as "unknown"), which the ordering avoids.

## Asset URLs and the static assets host

Findings (all checked in code and at runtime):

- Every asset URL the page generates is `//<asset.domain>/assets/_<version>/<path>` (`assetUrl`) or `//<asset.domain>/assets/<path>` (`staticUrl`:
  jquery, highcharts, sounds, favicons). The version was **random per boot**, so a CDN would break on every restart; it is now pinned
  (`net.asset.version`, baked into the image from the `ASSET_VERSION` build arg = first 6 characters of the commit sha, same value in the assets workflow).
  The running `lk-prod:run` image serves `/assets/_lkprod/...` and `data-asset-version="lkprod"`.
- **Some assets must stay same-origin and are always requested from the main host**: the Makhos wasm worker and wasm (`makhos-worker.js`,
  `makhos_wasm.wasm`), the service worker and the Scan files (`assetUrl(..., {sameDomain: true})`; a cross-origin `new Worker()` is not allowed).
  So the app keeps serving `/assets` (the image is built with `SERVE_ASSETS=1`) even when a static host is used. This is why the **default is the app serving
  assets through the tunnel, cached by Cloudflare**; the separate host is an opt-in offload for the bulk (compiled JS/CSS, fonts, piece sets, sounds, images).
- Trade-offs of the separate host: the site depends on a second deployment that must be published before the app image rolls (otherwise pages reference files that do not exist yet);
  each publish replaces the previous version's files; `og:image` URLs for game/puzzle PNG exports (`cdnUrl(routes.Export.png)`) would point at the static host and 404 (they already
  depend on a `board.png` service that is not deployed, so they are broken either way).
- `deploy/assets/collect.sh <version>` builds only the `ui` stage of `docker/prod/Dockerfile`, copies `/src/public` and lays it out as `assets/_<version>/<path>` plus `assets/<path>`,
  excluding sources (less/sass/md/zip), git metadata, source maps and `vendor/scan` (35 MB of Scan WASM for 10x10 variants, unused by Thai; `INCLUDE_SCAN=1` keeps it).
  It fails if required files are missing, a file is over 25 MiB or there are more than 19,000 files. `_headers` gives `/assets/*` `Access-Control-Allow-Origin: *`
  (fonts are requested cross-origin with `crossorigin`) and the versioned prefix `Cache-Control: immutable`. `wrangler.jsonc` is an assets-only Worker with the custom domain.
- Verified locally: 3,113 files, 74 MB. 28 distinct asset URLs from `/`, `/analysis/thai`, `/training/thai`, `/study`, `/practice/thai`, `/setup/ai` plus the wasm, worker, jquery, a sound and highcharts were
  compared with what the running app serves at the same path: all present in the collected directory and **byte-identical**; the only miss is `javascripts/vendor/draughtsground.min.js`, a pre-existing upstream 404 (the app 404s on it too).
  Not verified (needs a Cloudflare account): the actual `wrangler deploy`, that Workers Static Assets sends `application/wasm` for `.wasm` and honours `_headers`. The app itself serves `.wasm` as
  `application/octet-stream` (Play 2.4 has no wasm mime type), which is harmless because the worker fetches it with `arrayBuffer()` + `WebAssembly.instantiate`, not `instantiateStreaming`.
  After the first publish check `curl -sI https://assets.limakhos.tanrattanakorn.com/assets/_<ver>/vendor/makhos/makhos_wasm.wasm`.

## Findings that changed the plan

1. **The `limakhos` user cannot be signed up.** Phase 5 added `limakhos` to `LameName` (impersonation guard), so signup answers "This username is not acceptable".
   `deploy/scripts/create-limakhos-user.sh <name>` renames a freshly signed-up account (moves the `user4` document, drops its login session; password unchanged). Tested: rename, login as `limakhos`, `/@/limakhos` 200, studies show it as owner.
   Alternative without renaming: `OWNER=<signed-up user> sh content/limakhos/scripts/import.sh`.
2. **Draughtsnet keys are exactly 8 characters** (above).
3. **`trustxforwarded`** (above) and the **https CSP** (above) were not needed in dev and would have bitten in production.
4. **Cloudflare certificate depth.** Universal SSL covers `*.tanrattanakorn.com` only one level deep; `tablebase.limakhos.tanrattanakorn.com` and `assets.limakhos.tanrattanakorn.com` are two levels. Use Advanced Certificate
   Manager, or one-level names such as `limakhos-tb.tanrattanakorn.com` / `limakhos-assets.tanrattanakorn.com` (change `LIMAKHOS_TB_DOMAIN`, `LIMAKHOS_ASSET_DOMAIN`, `wrangler.jsonc`).
5. The staged app in the image was not world-executable (`Permission denied` for the non-root user); the Dockerfile now `chmod -R a+rX /app`.

## Verification (local, 2026-12-09)

Image `lk-prod:run` (559 MB) built from `docker/prod/Dockerfile` (`ASSET_VERSION=lkprod`). Stack `deploy/compose.yml` run as compose project `lk-prod` with `deploy/local-test` (app published on 9674, tablebase on 9675, http, cloudflared in a never-enabled profile, local images `lk-tb-server:latest` and `lk-dnet-worker:latest`).
Ports 9663, 8081 and 9670-9673 and other projects were not touched. `node deploy/local-test/verify.mjs` result:

- Home page `GET /` 200, `data-asset-version="lkprod"`, all 14 asset URLs on the page 200 (css, js, font).
- `/analysis/thai` 200 and carries the tablebase endpoint; `GET :9675/api/tablebase?fen=W:WK4:BK8:H0` -> win, DTZ 1, best `4x11`; CORS allows exactly the app origin and not `http://evil.example`.
- Real browser (Playwright Chromium, headless): `/analysis/thai/W:WK29:BK25:H0:F1#explorer` shows "Makhos tablebase: White wins (DTZ 1), Winning 4x11" with the cross-origin request to `:9675` going through CSP and CORS;
  no page errors, no >=400 responses. A Thai game vs the computer (level 3, human Dark) showed the computer's opening `7-11` in the move list, again without errors.
  Screenshots: `docs/limakhos/screenshots/prod-home.png`, `prod-tablebase.png`, `prod-game-vs-computer.png`.
- Play vs computer over HTTP: `POST /setup/ai` (Thai, level 1, human Dark) -> the game reached ply 1 from the `lk-dnet-worker` image with `draughtsnet.offline_mode=false` and the key registered by `draughtsnet-register`. A 15-character key 404s (finding 2).
- `/blog`, `/blog/all`, `/blog/2020` -> 303 to `/`; `/blog.atom` -> 404; no atom `<link>` in the home page.
- Content import (`MONGO_CONTAINER=lk-prod-mongo-1 sh content/limakhos/scripts/import.sh`): 2,433 puzzles, 11 studies / 46 chapters, practice config; `/training/thai`, `/study`, `/practice/thai` 200; `limakhos` user via the rename script, login and `/@/limakhos` 200.
- Backup: the `mongo-backup` service wrote archives every 60 s (test interval; 4 KiB empty, 142 KiB with content). Retention: a fake archive with a 20-day-old mtime was deleted on the next cycle (14-day default).
  Restore: wiped `puzzle_thai` (0), `mongorestore --gzip --drop --archive` from the latest archive -> 2,433 puzzles, 11 studies, the user and the draughtsnet client back.
- A second container of the same image with `LIMAKHOS_PROTOCOL=https://` and an asset domain produced the CSP `connect-src ... wss://<domain>:* https://<tablebase>` and asset links `//<asset-domain>/assets/_lkprod/...` (then removed, with its two throw-away databases).
- `docker compose config` with `.env.example` fails with the "required variable ... missing" messages; with every secret filled it resolves to https URLs and publishes no ports.
- With an empty database `/training/thai` returns a 500 (no puzzles) until `import.sh` has run, so do the import before opening the site to anyone. After the import `verify.mjs` is 20 PASS / 0 FAIL (re-run on the final image).
- Torn down at the end with `docker compose -p lk-prod ... down -v`; image `lk-prod:run` kept.

Not verified: real Cloudflare (tunnel, certificates, websockets through the tunnel, WAF/cache rules, Workers Static Assets), GHCR pushes and the three workflows (YAML parses; never run), Dockhand,
pulling images from GHCR, Mailgun, an analysis job in the browser (Phase 3 covered it), and the 4-king lazy tablebase slices under production resources.

## Manual checklist for the user

1. **Repos.** Push `limakhos/phase6-deploy` (merge to the fork's default branch; the workflows trigger on `master` and `v*` tags, adjust `branches:` if the default branch has another name) and the engine repo's `feat/draughtsnet-and-tb` workflow (merge to its `master`).
   Both repos must be on GitHub under `BoonyakornTanrattanakorn` (the compose file's image names assume that owner; change `compose.yml` if the repo moves).
2. **GitHub Actions secrets** (fork, only for the optional assets host): `CLOUDFLARE_API_TOKEN` (permissions: Workers Scripts Edit, Workers Routes Edit, DNS Edit on the zone, Account Settings Read), `CLOUDFLARE_ACCOUNT_ID`.
   The image workflows use the built-in `GITHUB_TOKEN`; in Settings > Actions > General set "Workflow permissions" to allow writing packages (or leave default and keep the `permissions:` block).
3. **First release.** Tag the fork `v0.1.0` (image workflow, ~25 min cold; also assets workflow if enabled) and the engine repo `v0.1.0` (two images).
4. **GHCR visibility.** The three packages (`limakhos`, `makhos-draughtsnet`, `makhos-tb-server`) are private by default: make them public (Package settings > Change visibility) or give the Docker host a pull token (`docker login ghcr.io` with a PAT that has `read:packages`; in Dockhand add a GHCR registry credential).
   Link each package to its repository so the workflow can keep pushing.
5. **Cloudflare tunnel.** Zero Trust > Networks > Tunnels > Create (Cloudflared); copy the token into `TUNNEL_TOKEN`; add public hostnames `limakhos.tanrattanakorn.com` -> `http://app:9663` and
   `tablebase.limakhos.tanrattanakorn.com` -> `http://tablebase:8081` (mind finding 4 about certificate depth). DNS CNAMEs are created automatically (zone must be on Cloudflare).
   Optional hardening rules (WAF block of `/draughtsnet/*` except status, cache rule for `/assets/*`) are in `deploy/README.md`.
6. **Assets host (optional).** Add `assets.limakhos.tanrattanakorn.com` via the assets workflow (custom domain on the Worker), wait for it, then set `LIMAKHOS_ASSET_DOMAIN` and redeploy. Skip it for v1.
7. **Dockhand.** New stack from `deploy/compose.yml` (Git repository or paste), environment from `deploy/.env.example` with every secret generated (`openssl rand -base64 48`; `LIMAKHOS_BPASS_SECRET` with `-base64 16`;
   `DRAUGHTSNET_KEY` 8 letters/digits). Pin `LIMAKHOS_TAG`, `DRAUGHTSNET_TAG`, `TB_TAG` to the release tags. Store the filled-in variables in a password manager (especially `LIMAKHOS_BPASS_SECRET`).
8. **First run** (details in `deploy/README.md`): deploy; sign up as an ordinary admin account; `create-limakhos-user.sh`; `import.sh`; browser smoke test (home, Thai game vs computer, `/analysis/thai` endgame).
9. **Backups off the host.** The dumps live next to the data; copy them elsewhere (rsync/restic/rclone) on a schedule.
10. **Decide**: Mailgun account (password reset mails) and a real contact mailbox for `contact@limakhos.tanrattanakorn.com`; a real GeoLite2 file; when to set `LIMAKHOS_CRAWLABLE=true`.

## Open issues

- **Unverified against real infrastructure** (see "Not verified"). Plan for a debugging pass on first deploy, especially websockets/CSP/cookies through the tunnel and the assets host MIME types.
- **Build supply chain.** The sbt build still pulls from `raw.githubusercontent.com/ornicar/lila-maven`, the prismic S3 repo and `repo.scala-sbt.org` (Phase 0 note); GitHub-hosted cold builds depend on them and on `github.com/maxmind/MaxMind-DB` for the GeoIP test database. Mirror them if a build ever breaks.
- **Image build time.** ~25 minutes cold; the workflow uses the GitHub Actions layer cache (`type=gha`), whose 10 GB limit may evict the large layers.
- **Single host, single point of failure.** If the backend or the tunnel is down the whole site is down; with the optional assets host only static files survive.
- **Logback noise.** The upstream `logback.xml` also configures file appenders under `application.home_IS_UNDEFINED/logs`; as non-root they fail at startup with a few `ERROR in FileAppender` lines (all output still goes to stdout). Cosmetic.
- **Remaining Phase 5 items** (not touched here): `net.email` mailbox does not exist yet; ModPreset/mail footer URLs hardcode `limakhos.tanrattanakorn.com`; home page lidraughts-era widgets; partial Thai translations; `/variant/<key>` and title-verification pages (Prismic) are empty.
- **Stripe test keys** from upstream `base.conf` are still in the config (patron routes exist but the UI entry points were removed); mongo has no authentication (network isolation only).
- **Analysis node budget** (Phase 3 open issue): the worker is capped at `DRAUGHTSNET_ANALYSIS_NODES=1000000` by default, the server still asks for 5,000,000 per position; benchmark on the real host.
- **Tablebase coverage**: lazy slices only (2-3 pieces, 4-king endings); no pre-generated `makhos-tbgen` slices are mounted. The service holds slices in memory, no volume is defined.
- **Static assets on the old version**: each assets publish replaces the previous version directory, so a tab open during an upgrade may 404 on lazy-loaded files until reloaded.
