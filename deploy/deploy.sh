#!/bin/bash
# Run from the laptop: sync the code to the VPS and (re)start the dashboard.
# Never copies config, secrets, state or logs; those live in /opt/meridian/data.
#   deploy/deploy.sh          dashboard only
#   deploy/deploy.sh --bot    dashboard and bot
set -euo pipefail
cd "$(dirname "$0")/.."

host=${DEPLOY_HOST:-sky}
root=${DEPLOY_ROOT:-/opt/meridian}
profile=()
[ "${1:-}" = "--bot" ] && profile=(--profile bot)

ssh "$host" "test -d '$root' -a -w '$root'" || {
  echo "$root is missing or not writable on $host. Create it once: ssh -t $host 'sudo install -d -o \$USER -g \$USER $root'" >&2
  exit 1
}
ssh "$host" "test -f '$root/dashboard.env'" || {
  echo "Set the dashboard password first (see deploy/README.md)." >&2
  exit 1
}

# Explicit excludes (rsync does not understand .dockerignore negation rules).
# Anything secret or stateful stays on this machine.
rsync -az --delete \
  --exclude=.git/ --exclude=.claude/ --exclude=node_modules/ --exclude=dist/ --exclude=logs/ \
  --exclude='.env' --exclude='.env.*' --exclude=.envrypt --exclude=user-config.json --exclude='*.json.tmp' \
  --exclude=state.json --exclude=lessons.json --exclude=smart-wallets.json --exclude=pool-memory.json \
  --exclude=token-blacklist.json --exclude=dev-blocklist.json --exclude=decision-log.json \
  --exclude=paper-positions.json --exclude=wallet-monitor-state.json --exclude=standalone.lock \
  ./ "$host:$root/src/"

ssh "$host" bash -s -- "$root" ${profile[@]+"${profile[@]}"} <<'REMOTE'
set -euo pipefail
root=$1; shift
mkdir -p "$root/data/logs"
export MERIDIAN_UID=$(id -u) MERIDIAN_GID=$(id -g)
docker compose -p meridian -f "$root/src/deploy/compose.yml" "$@" up -d --build --remove-orphans
docker image prune -f >/dev/null
for i in $(seq 1 20); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/api/session || true)
  [ "$code" = 200 ] && { echo "Dashboard is up on 127.0.0.1:8787"; exit 0; }
  sleep 1
done
echo "Dashboard did not come up; logs:" >&2
docker compose -p meridian -f "$root/src/deploy/compose.yml" logs --tail 40 dashboard >&2
exit 1
REMOTE
