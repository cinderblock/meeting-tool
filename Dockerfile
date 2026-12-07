# syntax=docker/dockerfile:1

# The meeting server as a container: the single-file binary (Bun runtime,
# server and web app in one) on a distroless base, as a non-root user, with
# meetings in /data. Put an HTTPS proxy in front: see deploy/ and the README.
#
#   docker build -t meeting-server .
#   docker buildx build --platform linux/amd64,linux/arm64 --build-arg VERSION=1.2.3 .
#
# The build stage runs on the builder's own platform and cross-compiles for
# each target (Bun's --compile does that), so no emulation is needed.

ARG BUN_VERSION=1.4.4

FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS build
WORKDIR /src

# Dependencies first, so a source change doesn't fetch them again. Only what
# the web app and the server need: not the desktop app or the Cloudflare host.
COPY --parents package.json bun.lock bunfig.toml packages/*/package.json apps/*/package.json ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts \
      --filter @meeting/web --filter @meeting/server

COPY . .
# The PPTX compiler's fonts (the root postinstall, skipped above).
RUN bun run fonts

ARG VERSION=unversioned
ARG TARGETARCH
RUN case "$TARGETARCH" in \
      amd64) target=linux-x64-baseline ;; \
      arm64) target=linux-arm64 ;; \
      *) echo "No server build for $TARGETARCH" >&2; exit 1 ;; \
    esac \
 && BUILD_VERSION="$VERSION" bun scripts/build-binary.ts --target "$target" \
 && mkdir -p /out/data \
 && mv "dist/meeting-server-$target" /out/meeting-server

FROM gcr.io/distroless/cc-debian13:nonroot
LABEL org.opencontainers.image.source="https://github.com/cinderblock/meeting-tool" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.title="meeting-server" \
      org.opencontainers.image.description="Agenda, speaker list, motions and votes for a meeting, self-hosted."
COPY --from=build --chown=65532:65532 /out/data /data
COPY --from=build /out/meeting-server /usr/local/bin/meeting-server
ENV MEETING_DATA=/data \
    MEETING_HOST=0.0.0.0 \
    MEETING_PORT=7790
VOLUME /data
EXPOSE 7790
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s \
  CMD ["/usr/local/bin/meeting-server", "health"]
ENTRYPOINT ["/usr/local/bin/meeting-server"]
