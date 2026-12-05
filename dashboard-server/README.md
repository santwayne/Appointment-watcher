# Dashboard server

Dependency-free Node 18+ server. Stores client labels, statuses, date ranges and slots only. No passwords.

## Run locally
```
DASH_TOKEN=$(openssl rand -hex 24) PORT=8787 node server.js
```
Open `/` and enter the token. In each client's extension popup set the Dashboard URL, Dashboard token and Client label.

## Run on a server (Docker, automatic HTTPS)
1. Point a DNS name (for example `dashboard.youragency.com`) at the server.
2. `cp .env.example .env` and fill in `DASH_TOKEN` and `DASH_DOMAIN`.
3. `docker compose up -d --build`
4. Check `https://<domain>/healthz` returns `{"ok":true}`.

Data lives in the `dashdata` volume (`/data/data.json`). Back it up.

## Known limits (see docs/Build-Plan-After-Approval.pdf, Phase 2)
One shared token, JSON file storage, no per-agency logins. Replace with real accounts and a database before onboarding paying agencies.
