# スマホのホーム画面に入れる画面（PWA）を作る。サーバーが API と同じ配信元で配る（docs/pwa.md）
FROM node:22-bookworm-slim AS pwa
WORKDIR /build/apps/desktop
COPY apps/desktop/package.json apps/desktop/package-lock.json ./
RUN npm ci
COPY apps/desktop/index.html apps/desktop/tsconfig.json apps/desktop/tsconfig.node.json apps/desktop/vite.config.ts ./
COPY apps/desktop/pwa ./pwa
COPY apps/desktop/src ./src
RUN npm run build:pwa

FROM rust:1-bookworm AS build
WORKDIR /build
COPY server/Cargo.toml ./Cargo.toml
COPY server/Cargo.lock ./Cargo.lock
COPY server/src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home mujica \
    && mkdir -p /data \
    && chown 10001:10001 /data
COPY --from=build /build/target/release/mujica-server /usr/local/bin/mujica-server
COPY --from=pwa /build/apps/desktop/dist-pwa /app/pwa
ENV MUJICA_BIND=0.0.0.0:3920
ENV MUJICA_DATABASE_PATH=/data/mujica.sqlite3
ENV MUJICA_MUSIC_DIR=/music
ENV MUJICA_PWA_DIR=/app/pwa
EXPOSE 3920
VOLUME ["/data"]
USER mujica
ENTRYPOINT ["/usr/local/bin/mujica-server"]
