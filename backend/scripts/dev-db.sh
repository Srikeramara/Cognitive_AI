#!/usr/bin/env bash
# Start/stop the local PostgreSQL used for development and tests.
# Uses `docker compose` when available, otherwise an equivalent `docker run`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NAME="pathwise-postgres"
VOLUME="pathwise_pgdata"
ACTION="${1:-up}"

if docker compose version >/dev/null 2>&1; then
  case "$ACTION" in
    up)   docker compose -f "$ROOT/docker-compose.yml" up -d ;;
    down) docker compose -f "$ROOT/docker-compose.yml" down ;;
    *)    echo "usage: $0 [up|down]"; exit 1 ;;
  esac
  exit 0
fi

case "$ACTION" in
  up)
    if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
      docker start "$NAME" >/dev/null
    else
      docker run -d --name "$NAME" --restart unless-stopped \
        -e POSTGRES_USER=pathwise -e POSTGRES_PASSWORD=pathwise_local_dev -e POSTGRES_DB=pathwise \
        -e TZ=Asia/Kolkata -e PGTZ=Asia/Kolkata \
        -p 127.0.0.1:5544:5432 \
        -v "$VOLUME":/var/lib/postgresql/data \
        -v "$ROOT/backend/infra/postgres/init":/docker-entrypoint-initdb.d:ro \
        postgres:16-alpine >/dev/null
    fi
    echo "Waiting for PostgreSQL..."
    for _ in $(seq 1 30); do
      docker exec "$NAME" pg_isready -U pathwise -d pathwise >/dev/null 2>&1 && { echo "PostgreSQL is ready on 127.0.0.1:5544"; exit 0; }
      sleep 1
    done
    echo "PostgreSQL did not become ready in time" >&2; exit 1 ;;
  down) docker stop "$NAME" >/dev/null && echo "Stopped $NAME" ;;
  *)    echo "usage: $0 [up|down]"; exit 1 ;;
esac
