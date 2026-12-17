# Production dependencies only, in a stage of their own, so build and test tooling
# never ships. Installed under /deps so the runtime stage can copy app/node_modules
# including the app/ directory entry itself.
FROM node:22-alpine AS prod-deps
WORKDIR /deps/app
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json* ./
# Keep the result byte-identical while the dependencies are unchanged, or every
# release gives node_modules a new layer digest and users download it all again:
# drop the files that carry this package's version (.package-lock.json is only npm's
# install cache) and pin the mtimes, which default to install time.
# PYTHONHASHSEED is needed for node-gyp older than 11.3.0 (node:22.22.0 has 11.2.0): it
# writes better-sqlite3/build/Makefile in Python set order, which is random per run
# unless the seed is fixed. Newer versions sort it.
RUN PYTHONHASHSEED=0 npm ci --omit=dev \
  && rm -f package.json package-lock.json node_modules/.package-lock.json \
  && find /deps -exec touch -h -d @0 {} +

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
# tsc needs no native addon, so skip install scripts (and the compiler toolchain).
RUN npm ci --include=dev --ignore-scripts
COPY . ./
RUN npm run build

FROM node:22-alpine AS runtime
# MCP Registry ownership check (#610): the registry reads this label from the
# published image, so it must be in the runtime stage, not the build stage.
LABEL io.modelcontextprotocol.server.name="io.github.agigante80/actual-mcp-server"
# Directly above the base image, before any other layer: Docker's classic image store
# reuses a layer only when every layer below it is unchanged too, and an uncached
# `apk add` is not. --link makes the digest independent of the layers below.
COPY --link --from=prod-deps /deps/ /
WORKDIR /app
ENV NODE_ENV=production
# Runtime tools for the PUID/PGID entrypoint (#227): su-exec drops privileges,
# shadow gives usermod/groupmod, tini is the init that reaps and forwards signals.
RUN apk add --no-cache su-exec shadow tini

# Non-root user with an EXPLICIT uid/gid so the entrypoint can remap it to the
# host's PUID/PGID on Unraid.
RUN addgroup -g 1001 -S app && adduser -u 1001 -S app -G app

# Create the writable volume dirs and own only those (app code and node_modules
# are world-readable as copied). The entrypoint re-chowns these to the runtime
# PUID/PGID at startup (#227).
RUN mkdir -p /app/data /app/logs && chown -R app:app /app/data /app/logs

# Canonical in-image data dir (#228): point the app's default at exactly the
# directory created and chowned above, so a bare `docker run` can write its
# Actual data without EACCES. Overridable at runtime.
ENV MCP_BRIDGE_DATA_DIR=/app/data

# PUID/PGID privilege-drop entrypoint (#227).
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# Files that change with every release go last.
COPY --from=build /app/package.json ./
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/dist ./dist

# Accept VERSION as build argument and set as environment variable. Declared after
# the last RUN: an ARG is part of the cache key of every RUN that follows it.
ARG VERSION=unknown
ENV VERSION=${VERSION}

# NOTE: the container starts as ROOT so the entrypoint can align PUID/PGID and
# fix volume ownership, then drops to the non-root `app` user via su-exec. No
# `USER` line: dropping privileges is the entrypoint's job.

EXPOSE 3600

# Healthcheck: Verify the MCP server is responding
# Use $MCP_BRIDGE_PORT if set, otherwise default to 3600 (HTTP mode default)
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:${MCP_BRIDGE_PORT:-3600}/health', r => process.exit(r.statusCode === 200 ? 0 : 1))"

# tini reaps and forwards signals; the entrypoint applies PUID/PGID then drops
# privileges and execs the CMD.
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]

# Shell form for ${MCP_TRANSPORT_MODE} expansion, with an inner `exec` so NODE
# (not sh) is the leaf process and tini's forwarded SIGTERM reaches the Node
# cleanup() handler (pool drain + api.shutdown) for graceful shutdown (#227).
CMD ["sh", "-c", "exec node dist/src/index.js ${MCP_TRANSPORT_MODE:---http}"]
