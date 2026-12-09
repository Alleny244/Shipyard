#!/usr/bin/env bash
# provision.sh - minimal test-service provisioner.
# Usage: IMAGE=postgres:16-alpine HEALTH_CMD='pg_isready -U test' ./provision.sh
set -u
IMAGE="${IMAGE:-}"
NAME="${NAME:-shipyard-test-$$}"
PORT="${PORT:-}"
HEALTH_CMD="${HEALTH_CMD:-}"
RUNTIME=""
for r in podman docker; do command -v "$r" >/dev/null 2>&1 && { RUNTIME="$r"; break; }; done
[ -z "$RUNTIME" ] && { echo "error: no container runtime found (podman/docker)" >&2; exit 3; }
[ -z "$IMAGE" ] && { echo "error: IMAGE is required" >&2; exit 2; }

PORT_ARGS=""
[ -n "$PORT" ] && PORT_ARGS="-p 127.0.0.1:${PORT}:${PORT}"
echo "+ $RUNTIME run --rm -d --name $NAME $PORT_ARGS $IMAGE"
CID=$($RUNTIME run --rm -d --name "$NAME" $PORT_ARGS "$IMAGE") || { echo "error: failed to start container" >&2; exit 4; }

cleanup() {
  echo "+ $RUNTIME rm -f $NAME"
  $RUNTIME rm -f "$NAME" >/dev/null 2>&1
  echo "cleanup: done"
}
trap cleanup EXIT INT TERM

if [ -n "$HEALTH_CMD" ]; then
  for i in $(seq 1 30); do
    if $RUNTIME exec "$NAME" sh -c "$HEALTH_CMD" >/dev/null 2>&1; then
      echo "health: ok after ${i}s"
      echo "container: $NAME runtime: $RUNTIME"
      echo "streaming logs; send SIGTERM to tear down"
      $RUNTIME logs -f "$NAME" 2>/dev/null || while :; do sleep 5; done
      exit 0
    fi
    sleep 1
  done
  echo "health: FAILED" >&2
  $RUNTIME logs "$NAME" 2>&1 | tail -50 >&2
  exit 5
fi

echo "container: $NAME runtime: $RUNTIME (no health check configured)"
$RUNTIME logs -f "$NAME" 2>/dev/null || while :; do sleep 5; done
