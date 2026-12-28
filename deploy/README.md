# Deploying to a VPS (Docker Compose + Caddy)

Layout on the host:

| Path | Contents |
|---|---|
| `/opt/meridian/src` | code, synced by `deploy/deploy.sh` (never secrets or state) |
| `/opt/meridian/data` | `user-config.json`, `.env`, state files, `logs/` (mounted as `/data`) |
| `/opt/meridian/dashboard.env` | `DASHBOARD_PASSWORD=...` only |

## First time

```sh
# 1. Folder (root, once)
ssh -t sky 'sudo install -d -o $USER -g $USER /opt/meridian'

# 2. Dashboard password (typed, not echoed or stored in shell history)
ssh -t sky 'read -rsp "Dashboard password: " p; echo; umask 077; printf "DASHBOARD_PASSWORD=%s\n" "$p" > /opt/meridian/dashboard.env'

# 3. Build and start the dashboard
deploy/deploy.sh

# 4. Publish through Caddy (root; DNS record meridian.evlm.lol -> VPS, proxied)
scp deploy/caddy-setup.sh sky:/opt/meridian/
ssh -t sky 'sudo bash /opt/meridian/caddy-setup.sh'
```

## Running the bot there too

Put `user-config.json` and `.env` (RPC URL; private key only for live) in `/opt/meridian/data`, add wallets, then:

```sh
deploy/deploy.sh --bot
ssh sky 'docker compose -p meridian -f /opt/meridian/src/deploy/compose.yml run --rm bot node cli.js wallets add --wallet ADDRESS --name NAME'
```

The dashboard mounts `/data` read-only; only the bot container writes state.
