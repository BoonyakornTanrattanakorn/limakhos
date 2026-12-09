#!/bin/sh
# One command: import the Phase 4 content into the Mongo container of a running docker/dev stack.
#
#   sh content/limakhos/scripts/import.sh                      # default compose project "limakhos-dev"
#   COMPOSE_PROJECT=limakhos-content sh content/limakhos/scripts/import.sh
#   MONGO_CONTAINER=name sh content/limakhos/scripts/import.sh # or address the container directly
#
# Optional: OWNER=<user id owning the seed studies, default limakhos>, DRY_RUN=true, PUZZLE_COLL=<collection>.
# Idempotent. Needs only docker; the data files in content/limakhos/data are committed.
set -eu

# pwd -W gives a C:/... path under Git Bash on Windows (docker.exe cannot read /c/...); plain pwd elsewhere
here=$(cd "$(dirname "$0")" && { pwd -W 2>/dev/null || pwd; })
content=$(dirname "$here")
repo=$(cd "$content/../.." && { pwd -W 2>/dev/null || pwd; })

# Git Bash on Windows rewrites /tmp/... arguments for docker.exe otherwise
export MSYS_NO_PATHCONV=1

if [ -n "${MONGO_CONTAINER:-}" ]; then
  cid=$MONGO_CONTAINER
else
  cid=$(docker compose -p "${COMPOSE_PROJECT:-limakhos-dev}" -f "$repo/docker/dev/compose.yml" ps -q mongo)
fi
[ -n "$cid" ] || { echo "no running mongo container (start the stack first, or set MONGO_CONTAINER)" >&2; exit 1; }

docker exec "$cid" rm -rf /tmp/limakhos-content
docker exec "$cid" mkdir -p /tmp/limakhos-content
docker cp "$content/data" "$cid:/tmp/limakhos-content/data"
docker cp "$here/import.js" "$cid:/tmp/limakhos-content/import.js"

vars="var DATA_DIR='/tmp/limakhos-content/data';"
[ -z "${OWNER:-}" ] || vars="$vars var OWNER='$OWNER';"
[ -z "${PUZZLE_COLL:-}" ] || vars="$vars var PUZZLE_COLL='$PUZZLE_COLL';"
[ -z "${DRY_RUN:-}" ] || vars="$vars var DRY_RUN=true;"

docker exec "$cid" mongo --quiet "${MONGO_DB:-lidraughts}" --eval "$vars" /tmp/limakhos-content/import.js
