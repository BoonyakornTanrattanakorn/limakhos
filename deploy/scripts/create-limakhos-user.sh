#!/bin/sh
# Renames a freshly signed-up account to the reserved username `limakhos` (see create-limakhos-user.js).
#
#   MONGO_CONTAINER=<mongo container name or id> sh deploy/scripts/create-limakhos-user.sh <username-you-signed-up-with>
#
# Find the container: docker ps --filter label=com.docker.compose.service=mongo
set -eu
from=${1:?usage: MONGO_CONTAINER=<mongo container> $0 <username you signed up with>}
cid=${MONGO_CONTAINER:?set MONGO_CONTAINER to the mongo container name}
export MSYS_NO_PATHCONV=1
here=$(cd "$(dirname "$0")" && { pwd -W 2>/dev/null || pwd; })
docker cp "$here/create-limakhos-user.js" "$cid:/tmp/create-limakhos-user.js"
docker exec "$cid" mongo --quiet "${MONGO_DB:-lidraughts}" --eval "var FROM='$from';" /tmp/create-limakhos-user.js
