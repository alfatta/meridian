#!/bin/bash
# Run on the VPS as root: publish the dashboard at meridian.evlm.lol via Caddy.
# Safe to re-run: replaces only this site's block, validates the result,
# keeps a backup, and restores it if Caddy rejects the reload.
set -euo pipefail
file=${CADDYFILE:-/etc/caddy/Caddyfile}
site=${MERIDIAN_SITE:-meridian.evlm.lol}

code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/api/snapshot || true)
[ "$code" = 401 ] || { echo "127.0.0.1:8787/api/snapshot should require login (401) but returned $code. Nothing changed." >&2; exit 1; }

new=$(mktemp)
trap 'rm -f "$new"' EXIT
{
  awk -v site="$site {" '
    $0 == site { skip = 1 }
    $0 == "# meridian dashboard" { next }
    !skip
    skip && /^}/ { skip = 0 }
  ' "$file" | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}'
  cat <<EOF

# meridian dashboard
$site {
	# No encode: compression would buffer the dashboard's live event stream.
	reverse_proxy 127.0.0.1:8787
}
EOF
} > "$new"
caddy adapt --adapter caddyfile --config "$new" > /dev/null

backup="$file.bak-$(date +%Y%m%d-%H%M%S)"
cp -p "$file" "$backup"
cat "$new" > "$file"
if ! systemctl reload caddy; then
  cat "$backup" > "$file"
  systemctl reload caddy || true
  echo "Caddy rejected the config; restored the previous one." >&2
  exit 1
fi
echo "Done: https://$site (previous config: $backup)"
