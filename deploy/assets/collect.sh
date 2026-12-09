#!/bin/sh
# Collects the static assets the app serves under /assets into a directory for Cloudflare Workers Static Assets / Pages.
#
#   deploy/assets/collect.sh <asset-version> [out-dir]      # default out-dir: dist/assets-site
#   PUBLIC_SRC=/path/to/built/public deploy/assets/collect.sh abc123   # skip docker, use an already built public/
#
# <asset-version> must be exactly the value the app image was built with (ASSET_VERSION build arg of
# docker/prod/Dockerfile, i.e. net.asset.version): the page links `//<asset.domain>/assets/_<version>/<path>`, so the
# directory layout is
#   <out>/assets/_<version>/<path>   versioned URLs (compiled js/css, fonts, piece css ... immutable cache)
#   <out>/assets/<path>              unversioned URLs (jquery, sounds, highcharts, favicons ... see AssetHelper.staticUrl)
#   <out>/_headers                   CORS for fonts/wasm, cache policy
# Without PUBLIC_SRC it builds the `ui` stage of docker/prod/Dockerfile (node only, no sbt: a few minutes) and copies
# /src/public out of it, which is exactly what the app image ships (public/ + public/compiled + public/css).
#
# Excluded on purpose: sources (less/sass/md/zip), git metadata, source maps, and vendor/scan (Scan WASM for the 10x10
# variants, ~35 MB, not used by Thai; set INCLUDE_SCAN=1 to keep it).
set -eu

ver=${1:-}
out=${2:-dist/assets-site}
case "$ver" in
  [A-Za-z0-9_][A-Za-z0-9_][A-Za-z0-9_][A-Za-z0-9_][A-Za-z0-9_][A-Za-z0-9_]) ;;
  *) echo "usage: $0 <asset-version: exactly 6 word characters> [out-dir]" >&2; exit 2 ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
tmp=$(mktemp -d)
cid=
trap 'rm -rf "$tmp"; [ -z "$cid" ] || docker rm "$cid" >/dev/null 2>&1 || true' EXIT
# docker.exe under Git Bash on Windows needs a C:/... path (pwd -W); plain pwd elsewhere
tmpw=$(cd "$tmp" && { pwd -W 2>/dev/null || pwd; })
export MSYS_NO_PATHCONV=1

if [ -n "${PUBLIC_SRC:-}" ]; then
  src=$PUBLIC_SRC
else
  cd "$repo"
  docker build --target ui -f docker/prod/Dockerfile -t "limakhos-assets-ui:$ver" .
  cid=$(docker create "limakhos-assets-ui:$ver")
  docker cp "$cid:/src/public" "$tmpw/public"
  src=$tmp/public
fi
[ -d "$src/compiled" ] || { echo "$src has no compiled/ directory: build the ui first" >&2; exit 1; }

excludes="--exclude=.git --exclude=.gitignore --exclude=.gitmodules --exclude=*.less --exclude=*.sass --exclude=*.scss --exclude=*.md --exclude=*.zip --exclude=*.map --exclude=node_modules"
[ "${INCLUDE_SCAN:-}" = 1 ] || excludes="$excludes --exclude=vendor/scan"

rm -rf "$out"
mkdir -p "$out/assets/_$ver"
# shellcheck disable=SC2086
tar -C "$src" $excludes -cf "$tmp/public.tar" .
tar -C "$out/assets" -xf "$tmp/public.tar"
tar -C "$out/assets/_$ver" -xf "$tmp/public.tar"

cat > "$out/_headers" <<HEADERS
/assets/*
  Access-Control-Allow-Origin: *
  Cross-Origin-Resource-Policy: cross-origin
  X-Content-Type-Options: nosniff
/assets/_$ver/*
  Cache-Control: public, max-age=31536000, immutable
HEADERS

# Sanity checks: things the page needs must be present in both layouts, and Cloudflare's limits must hold.
for f in compiled/lidraughts.site.min.js compiled/lidraughts.round.min.js compiled/lidraughts.analyse.min.js \
         vendor/makhos/makhos-worker.js vendor/makhos/makhos_wasm.wasm javascripts/vendor/jquery.min.js; do
  for base in "$out/assets" "$out/assets/_$ver"; do
    [ -f "$base/$f" ] || { echo "MISSING $base/$f" >&2; exit 1; }
  done
done
ls "$out/assets/css"/*.min.css >/dev/null 2>&1 || { echo "no built css in $out/assets/css" >&2; exit 1; }
ls "$out"/assets/font/*.woff2 >/dev/null 2>&1 || { echo "no fonts in $out/assets/font" >&2; exit 1; }
big=$(find "$out" -type f -size +25M | head -3)
[ -z "$big" ] || { echo "files over Cloudflare's 25 MiB limit: $big" >&2; exit 1; }
n=$(find "$out" -type f | wc -l | tr -d ' ')
[ "$n" -le 19000 ] || { echo "$n files exceeds Cloudflare's 20,000 file limit" >&2; exit 1; }
echo "assets collected in $out: $n files, $(du -sh "$out" | cut -f1), versioned prefix /assets/_$ver/"
