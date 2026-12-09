# syntax=docker/dockerfile:1
# Limakhos / lidraughts dev image. Build context = repository root.
#   stage "ui"    : node 14 + yarn + gulp, builds ui/* into public/compiled and public/css
#   stage "build" : JDK 8 + sbt 0.13.18, runs `sbt stage` (SERVE_ASSETS=1 so the app serves public/ itself)
#   stage "run"   : JRE 8 + the staged app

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
# (</dev/null: sbt 0.13 would otherwise wait on stdin; -batch does not exist in 0.13.)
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

############ run ############
FROM eclipse-temurin:8-jre-jammy AS run
WORKDIR /app
COPY --from=build /src/target/universal/stage ./
COPY --from=build /src/public ./public
COPY docker/dev/dev.conf /app/conf/dev.conf
# lidraughts refuses to boot without a GeoIP database. MaxMind's public test DB is enough for dev (real GeoLite2 needs a licence key).
ADD https://github.com/maxmind/MaxMind-DB/raw/main/test-data/GeoIP2-City-Test.mmdb /app/data/GeoLite2-City.mmdb
EXPOSE 9663
ENV JAVA_OPTS="-Xms512m -Xmx1536m -XX:+ExitOnOutOfMemoryError"
CMD ["/app/bin/lidraughts", "-Dhttp.port=9663", "-Dpidfile.path=/dev/null", "-Dconfig.file=/app/conf/dev.conf"]
