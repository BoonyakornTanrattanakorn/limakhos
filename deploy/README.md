# Deploying Limakhos

`deploy/compose.yml` is the production stack (for Dockhand, or `docker compose --env-file .env up -d`). Full background,
the one-time GitHub/Cloudflare setup and the verification record are in `docs/limakhos/PHASE6-DEPLOY.md`.

```
browser ──► Cloudflare ──► tunnel ──► cloudflared ─┬─► app:9663        (pages, /assets, websockets)
                                                   └─► tablebase:8081  (Thai endgame tablebase, CORS-restricted)
                      app ──► mongo ◄── mongo-backup (mongodump on a schedule)
                      draughtsnet (Makhos engine worker) ──► app:9663/draughtsnet   (internal, never via Cloudflare)
```

No service publishes a host port. Mongo has no auth and is only reachable on the compose network.

## Files

| File | What |
|---|---|
| `compose.yml` | the stack: `app`, `mongo`, `draughtsnet-register` (one-shot), `draughtsnet`, `tablebase`, `cloudflared`, `mongo-backup` |
| `.env.example` | every variable with comments; copy to `.env` / paste into the Dockhand stack environment |
| `assets/collect.sh`, `assets/wrangler.jsonc` | optional static assets host on Cloudflare (see below) |
| `local-test/` | compose override + env used to smoke test the stack on a laptop without Cloudflare |

## Cloudflare tunnel public hostnames

Create a remotely managed tunnel (Zero Trust > Networks > Tunnels > Create a tunnel > Cloudflared), copy its token into
`TUNNEL_TOKEN`, and add these public hostnames (Cloudflare creates the proxied DNS CNAMEs):

| Public hostname | Service (as seen from the `cloudflared` container) |
|---|---|
| `limakhos.tanrattanakorn.com` | `http://app:9663` |
| `tablebase.limakhos.tanrattanakorn.com` | `http://tablebase:8081` |

Websockets need no extra setting (Cloudflare proxies them; keep "WebSockets" enabled under Network, it is on by default).
Note: Universal SSL covers `*.tanrattanakorn.com` only one level deep, and `tablebase.limakhos.tanrattanakorn.com` is two
levels. Either enable Advanced Certificate Manager (paid) for `*.limakhos.tanrattanakorn.com`, or use one-level hostnames
(for example `limakhos-tb.tanrattanakorn.com`) and set `LIMAKHOS_TB_DOMAIN` accordingly. The same applies to the optional
`assets.limakhos.tanrattanakorn.com`.

Recommended hardening (Cloudflare dashboard > Security > WAF > Custom rules): block the worker-only endpoints on the public
hostname, because the worker reaches them over the internal network and no browser ever needs them:
`(http.host eq "limakhos.tanrattanakorn.com" and starts_with(http.request.uri.path, "/draughtsnet/") and http.request.uri.path ne "/draughtsnet/status")` -> Block.
Also add a Cache Rule so the edge caches the app's static files: `starts_with(http.request.uri.path, "/assets/")` -> Eligible for
cache, Edge TTL "use cache-control header if present". (Cloudflare only caches known static file extensions by default;
this makes `.wasm`, `.json`, `.mp3` etc. cacheable too.)

Optional assets host: `assets.limakhos.tanrattanakorn.com` is NOT a tunnel hostname; it is a Workers custom domain created by
`wrangler deploy` (see "Static assets host" below).

## First run

1. **Variables.** Copy `.env.example` to `.env`, fill it in. Generate each secret with `openssl rand -base64 48`
   (`LIMAKHOS_BPASS_SECRET` must be `openssl rand -base64 16`; `DRAUGHTSNET_KEY` must be exactly 8 letters/digits:
   `LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 8`).
   Keep a copy of `LIMAKHOS_BPASS_SECRET`: without it every stored password is unusable, including restored backups.
2. **Start.** `docker compose --env-file .env -f deploy/compose.yml up -d` (Dockhand: create a stack from this file, paste the
   variables, deploy). The first start pulls images from GHCR (make the packages public or give the host a token, see the
   PHASE6 doc), mongo becomes healthy, `draughtsnet-register` exits 0, then `app`, `draughtsnet`, `tablebase`, `cloudflared`.
3. **Draughtsnet key.** Automatic. The app runs with `draughtsnet.offline_mode = false`, so it only accepts keys listed in
   Mongo (`lidraughts.draughtsnet_client`). The `draughtsnet-register` service upserts `DRAUGHTSNET_KEY` there (`userId`
   `limakhos`, skill `all`) on every `up`, before the worker starts. To rotate: change `DRAUGHTSNET_KEY`, redeploy, then
   delete the old document (`docker compose exec mongo mongo lidraughts --eval 'db.draughtsnet_client.remove({_id:"OLDKEY"})'`)
   and restart `app` (the app caches key lookups for 5 minutes). Verify: `docker compose logs draughtsnet` shows it polling;
   `docker compose exec app curl -s http://localhost:9663/draughtsnet/key/<KEY> -o /dev/null -w '%{http_code}'` prints 200.
4. **Create the `limakhos` user** (owner of the seed studies). Signup refuses any username containing "limakhos" (an
   impersonation guard), so do it in two steps. Open `https://limakhos.tanrattanakorn.com/signup`, sign up as an ordinary
   admin account (say `makhosadmin`, strong password, a real email: signup checks the MX record over DNS-over-HTTPS), then
   rename it:
   ```sh
   MONGO_CONTAINER=<mongo container> sh deploy/scripts/create-limakhos-user.sh makhosadmin
   ```
   Afterwards log in as `limakhos` with the same password. Do this before anybody else signs up as a conflicting name.
5. **Import the content** (2,433 puzzles, 6 opening studies, 4 practice modules, basics lesson). From a checkout of the fork on the
   Docker host; idempotent, safe to repeat:
   ```sh
   MONGO_CONTAINER=$(docker ps -q --filter label=com.docker.compose.project=<stack name> --filter label=com.docker.compose.service=mongo) \
     sh content/limakhos/scripts/import.sh
   ```
   (`<stack name>` is the compose project, e.g. the Dockhand stack name; `docker ps` also shows the container name, which you
   can pass directly as `MONGO_CONTAINER`.) Then check `https://limakhos.tanrattanakorn.com/training/thai`, `/study`, `/practice/thai`.
6. **Smoke test in a browser:** home page, start a game vs the computer (Thai), open `/analysis/thai` and an endgame position
   such as `/analysis/thai/W:WK29:BK25:H0:F1#explorer` (tablebase result).

## Static assets host (optional)

Default: the app serves `/assets/...` itself (through the tunnel); Cloudflare caches the static file types at the edge. That is
the supported, low-risk setup. To offload assets to `assets.limakhos.tanrattanakorn.com`:

1. Set the GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; the `Limakhos assets` workflow
   (`.github/workflows/limakhos-assets.yml`) runs on the same tags/commits as the image workflow and deploys
   `deploy/assets/wrangler.jsonc` (a code-less Worker with Static Assets and the custom domain).
   Manual equivalent: `deploy/assets/collect.sh <asset-version>` then
   `npx wrangler deploy --config deploy/assets/wrangler.jsonc`. `<asset-version>` is the first 6 characters of the commit
   sha the image was built from (the `ASSET_VERSION` build arg; `docker run --rm <image> printenv LIMAKHOS_ASSET_VERSION`).
2. Wait until the assets workflow has finished, then set `LIMAKHOS_ASSET_DOMAIN=assets.limakhos.tanrattanakorn.com` and redeploy.
   Always publish assets before rolling the app to a new image, and note that each publish replaces the previous version's
   files, so sessions on an old page may need a reload.

Workers (the Makhos wasm engine, the service worker) are always loaded from the main origin (`/assets/...` on
`limakhos.tanrattanakorn.com`), so the app must keep serving `/assets` even with the assets host on; the image does.

## Backups and restore

`mongo-backup` runs `mongodump --gzip --archive` of **all** databases at start and then every `MONGO_BACKUP_INTERVAL_SECONDS`
(default daily) into `/backups` (named volume `mongo-backups`, or the absolute host path in `LIMAKHOS_BACKUP_PATH`), and
deletes archives older than `MONGO_BACKUP_RETENTION_DAYS` (default 14).

```sh
# list and copy backups out of the volume
docker compose exec mongo-backup ls -lh /backups
docker compose cp mongo-backup:/backups/limakhos-20260101T030000Z.archive.gz ./

# one-off backup right now
docker compose exec mongo-backup sh -c 'mongodump --quiet --host mongo --gzip --archive=/backups/limakhos-manual-$(date -u +%Y%m%dT%H%M%SZ).archive.gz'

# restore (replaces the current contents of the dumped collections)
docker compose stop app draughtsnet
docker compose exec mongo-backup mongorestore --host mongo --gzip --drop --archive=/backups/limakhos-20260101T030000Z.archive.gz
docker compose start app draughtsnet
```

Restore from a file on the host: `docker compose exec -T mongo-backup mongorestore --host mongo --gzip --drop --archive < backup.archive.gz`.
Dumps are on the same host as the data: copy them elsewhere regularly (rsync, restic, rclone to cloud storage); a backup on the
same disk does not survive the disk. Also keep your `.env` secrets, above all `LIMAKHOS_BPASS_SECRET`, in a password manager.

## Upgrades

1. Release: push a tag `vX.Y.Z` on the fork. The `Limakhos image` workflow publishes `ghcr.io/boonyakorntanrattanakorn/limakhos:X.Y.Z`
   (and `latest`); with the assets host enabled wait for the `Limakhos assets` workflow too.
2. Back up first: `docker compose exec mongo-backup sh -c 'mongodump --quiet --host mongo --gzip --archive=/backups/limakhos-pre-upgrade.archive.gz'`.
3. Set `LIMAKHOS_TAG=X.Y.Z` (and `DRAUGHTSNET_TAG` / `TB_TAG` when the engine images changed) and redeploy
   (`docker compose pull && docker compose up -d`, or "Redeploy" in Dockhand). Only changed services restart; the site is
   down for the ~1 minute the app needs to boot.
4. Roll back by setting the previous tag and redeploying; restore the pre-upgrade archive only if the new version changed data.
5. Engine images: tag a `v*` release in the engine repo; its `Images` workflow publishes `makhos-draughtsnet` and `makhos-tb-server`.

Merging upstream lidraughts fixes: `git fetch upstream && git merge upstream/master` on a branch, then rebuild with
`docker build -f docker/prod/Dockerfile .` (the Thai/Limakhos changes are deliberately small and mostly additive).

## Local smoke test of this stack (no Cloudflare)

```sh
docker build -f docker/prod/Dockerfile --build-arg ASSET_VERSION=lkprod -t lk-prod:run .
# engine images, from the engine repo root:
#   docker build -f crates/makhos-tb-server/Dockerfile -t lk-tb-server:latest .
#   docker build -f crates/makhos-draughtsnet/Dockerfile -t lk-dnet-worker:latest .
docker compose -p lk-prod --env-file deploy/local-test/local.env \
  -f deploy/compose.yml -f deploy/local-test/compose.local.yml up -d
# app: http://localhost:9674   tablebase: http://localhost:9675
docker compose -p lk-prod --env-file deploy/local-test/local.env -f deploy/compose.yml -f deploy/local-test/compose.local.yml down -v
```
