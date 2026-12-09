# syntax=docker/dockerfile:1
# Limakhos production image. Build context = repository root.
#   docker build -f docker/prod/Dockerfile --build-arg ASSET_VERSION=abc123 -t ghcr.io/boonyakorntanrattanakorn/limakhos:<tag> .
#
# Same three stages as docker/dev/Dockerfile (keep them in sync; only the run stage differs):
#   stage "ui"    : node 14 + yarn + gulp, builds ui/* into public/compiled and public/css
#   stage "build" : JDK 8 + sbt 0.13.18, runs `sbt stage` (SERVE_ASSETS=1: the app serves public/ itself, which is
#                   required even with a separate assets host, because workers/wasm are loaded same-origin)
#   stage "run"   : JRE 8 + staged app, non-root, production config docker/prod/prod.conf (all settings from env vars)
#
# ASSET_VERSION pins the /assets/_<version>/ URL prefix (exactly 6 word characters). The assets workflow uses the same
# value for the static assets host, so both layouts match. Default: random per boot (no pinning).

############ ui ############
FROM node:14 AS ui
ARG UI_TARGET=prod
RUN npm install -g gulp-cli@2.3.0
WORKDIR /src
# ui/build and the site gulpfile call `git rev-parse`; the real .git is not in the context,
# so give them a throwaway repository with one commit.
RUN git init -q . \
 && git -c user.email=build@localhost -c user.name=build commit -q --allow-empty -m build
COPY package.json yarn.lock ./
COPY ui ./ui
COPY public ./public
# strip CR in case the checkout was made with autocrlf on Windows
RUN sed -i 's/\r$//' ui/build && chmod +x ui/build && ./ui/build ${UI_TARGET}

############ build ############
FROM eclipse-temurin:8-jdk-jammy AS build
ARG SBT_VERSION=0.13.18
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates git \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL -o /usr/local/share/sbt-launch.jar \
      https://repo.scala-sbt.org/scalasbt/ivy-releases/org.scala-sbt/sbt-launch/${SBT_VERSION}/jars/sbt-launch.jar \
 && printf '#!/bin/sh\nexec java -Xms1g -Xmx4g -XX:ReservedCodeCacheSize=256m -Dsbt.log.noformat=true -Dsbt.repository.config=/etc/sbt-repositories -jar /usr/local/share/sbt-launch.jar "$@"\n' > /usr/local/bin/sbt \
 && chmod +x /usr/local/bin/sbt
COPY docker/dev/sbt-repositories /etc/sbt-repositories
WORKDIR /src
COPY build.sbt ./
COPY project ./project
# Warm the sbt boot / plugin / dependency caches in their own layer so source edits do not re-download.
RUN sbt update </dev/null
COPY translation ./translation
COPY modules ./modules
COPY app ./app
COPY conf ./conf
COPY public ./public
COPY --from=ui /src/public/compiled ./public/compiled
COPY --from=ui /src/public/css ./public/css
ENV SERVE_ASSETS=1
RUN sbt stage </dev/null
# the staged app keeps restrictive modes; the non-root runtime user needs read (and execute for bin/ and dirs).
# Done here, not in the run stage, where a recursive chmod would copy every file into a new layer.
RUN chmod -R a+rX /src/target/universal/stage /src/public

############ run ############
FROM eclipse-temurin:8-jre-jammy AS run
ARG ASSET_VERSION=
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /app --no-create-home lidraughts
WORKDIR /app
COPY --from=build /src/target/universal/stage ./
COPY --from=build /src/public ./public
COPY docker/prod/prod.conf /app/conf/prod.conf
# lidraughts refuses to boot without a GeoIP database. Default: MaxMind's public *test* DB (fake locations, fine for
# booting). For real locations mount a GeoLite2-City.mmdb and set LIMAKHOS_GEOIP_FILE (licence key needed from MaxMind).
ADD https://github.com/maxmind/MaxMind-DB/raw/main/test-data/GeoIP2-City-Test.mmdb /app/data/GeoLite2-City.mmdb
RUN chmod 0644 /app/data/GeoLite2-City.mmdb
USER lidraughts
EXPOSE 9663
ENV LIMAKHOS_ASSET_VERSION=${ASSET_VERSION} \
    JAVA_OPTS="-Xms512m -Xmx1536m -XX:+ExitOnOutOfMemoryError"
HEALTHCHECK --interval=15s --timeout=5s --start-period=90s --retries=10 \
  CMD curl -fsS -o /dev/null http://127.0.0.1:9663/draughtsnet/status || exit 1
CMD ["/app/bin/lidraughts", "-Dhttp.port=9663", "-Dpidfile.path=/dev/null", "-Dconfig.file=/app/conf/prod.conf"]
