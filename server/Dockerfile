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
ENV MUJICA_BIND=0.0.0.0:3920
ENV MUJICA_DATABASE_PATH=/data/mujica.sqlite3
EXPOSE 3920
VOLUME ["/data"]
USER mujica
ENTRYPOINT ["/usr/local/bin/mujica-server"]
