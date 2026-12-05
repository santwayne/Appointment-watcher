# Deployment and usage guide (for developers)

Audience: the developers and operators who will run, test, deploy and support the Appointment Watcher.
Read `HANDOVER.md` first for the architecture and the verified site flow. This guide covers how to run it.

**Status of what is described here**

| Item | Status |
|---|---|
| Extension runs when loaded unpacked; mocked-page tests pass | Verified |
| Dashboard runs with `node server.js`; report and phone-alert stub tests pass | Verified |
| Docker, Caddy and systemd files | **Written but not run**. No Docker daemon was available. Test them once on a real server |
| Real booking on the live portal (Confirm dialog, success page) | **Not yet proven**. Needs a supervised live test (section 8) |

---

## 1. What runs where

| Part | Where it runs | Needs a server? |
|---|---|---|
| Extension (`content.js`, `background.js`, `popup.*`) | In each client's Chrome, signed in to their own booking account | No |
| Dashboard (`dashboard-server/`) | One small server you control | Yes, only if agencies want the shared view |
| Phone alerts (Telegram or webhook) | Sent straight from the client's browser | No |

The extension works fully without the dashboard. Passwords are never sent to the dashboard.

---

## 2. Prerequisites

- Git, and Node 18 or newer (Node 22 was used for testing).
- Google Chrome (or Chromium) for the extension.
- For the Playwright test: `npm i playwright` and its browser (`npx playwright install chromium`), plus network access to `ais.usvisa-info.com`.
- For server deployment: a Linux server with Docker and Docker Compose, a DNS name pointing at it, and ports 80 and 443 open.

```bash
git clone https://github.com/santwayne/Appointment-watcher.git
cd Appointment-watcher
```

---

## 3. Run the extension (development)

1. Open `chrome://extensions`, switch on **Developer mode**.
2. Click **Load unpacked** and choose the repository root (the folder containing `manifest.json`).
3. Pin the extension. Open `https://ais.usvisa-info.com/` and sign in to a booking account.
4. After editing code, click the reload icon on the extension card, then reload the booking tab.

Permissions the extension asks for (`manifest.json`): `storage`, `notifications`, and access to `ais.usvisa-info.com` and `api.telegram.org`. The content script runs only on the booking site.

### Debugging

- **Page logs:** open DevTools on the booking tab. The status panel (`#vsw-panel`) shows the current state.
- **Background logs:** `chrome://extensions` → the extension → **service worker** link.
- **Activity log:** the popup has an export button. Ask clients to send this when something goes wrong.
- **Storage:** DevTools → Application → Extension storage shows `settings`, `state`, `facilityNames` and `country`.

---

## 4. Using the extension (settings in the popup)

| Setting | What it does |
|---|---|
| Mode | **Alert**: notify only. **Confirm**: show a Book / Skip dialog (120 second countdown). **Book**: book the first match and stop |
| Only earlier than current appointment | Ignores dates later than the current appointment. The date is read from the account page; there is a manual override |
| Date ranges and location | One or more ranges per location. The location list is built from the portal's own dropdown the first time the appointment page is opened |
| Check interval | Minimum and maximum seconds between checks (defaults 75 and 150). Checks are randomised and back off on errors |
| Auto sign-in | Optional. Stored only in `chrome.storage.local` on that computer. Stops on a CAPTCHA and after two failed attempts |
| Phone alerts | Telegram bot token and chat id, and/or an https webhook URL. Use **Save and send test** |
| Dashboard | Dashboard URL, token and client label (section 6) |

Recommended rollout per client: Alert for the first week, then Confirm, and Book only after live tests pass.

### Telegram setup

1. In Telegram, message `@BotFather`, send `/newbot`, and copy the bot token.
2. Send any message to the new bot from the phone that should get alerts.
3. Find the chat id by opening `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser **on your own machine** and reading `message.chat.id`. Do not share the token.
4. Enter both values in the popup and press **Save and send test**.

Duplicate alerts with the same text are suppressed for five minutes. A webhook must be `https`; it is sent with `no-cors`, so it works for fire-and-forget relays (for example a WhatsApp or SMS service) but the extension cannot read the response.

---

## 5. Tests

```bash
# Node stub tests (no browser needed)
node dev/test/phone.js

# Dashboard report test: start the server first
DASH_TOKEN=testtoken1234567890abc PORT=8799 DATA_FILE=/tmp/t.json node dashboard-server/server.js &
node dev/test/dashboard-report.js http://localhost:8799 testtoken1234567890abc
kill %1

# Playwright end-to-end on the redacted real page, mocked slots
cd dev/test
npm i playwright
MODE=book    node e2e.js     # slot -> fill -> POST -> account page -> booked state
MODE=alert   node e2e.js     # notification only
MODE=confirm node e2e.js     # clicks "Book it" in the dialog
MODE=skip    node e2e.js     # clicks "Skip": no POST expected
```

Extra options for `e2e.js`: `ONLYEARLIER=1` and `CURRENT=<date>` (filter), `MODE=groupsparse` with `GROUPS_TEXT` and `LOCALE` (current-appointment parsing in other languages), `FAKESEL` (fake location list).

Limits: the Playwright test loads the real site's JavaScript and assets, so it needs network access to `ais.usvisa-info.com`. It cannot exercise the real Confirm dialog or success page. Run the full set before every pull request.

---

## 6. Deploy the dashboard

The dashboard is a dependency-free Node server (`dashboard-server/server.js`). It keeps labels, statuses, date ranges and slots in a JSON file. No passwords or ID numbers.

### Option A: Docker with automatic HTTPS (recommended)

```bash
cd dashboard-server
cp .env.example .env
# edit .env: set DASH_DOMAIN (your DNS name) and DASH_TOKEN
openssl rand -hex 24         # use this output as DASH_TOKEN
docker compose up -d --build
curl https://<DASH_DOMAIN>/healthz     # expect {"ok":true}
```

`docker-compose.yml` runs the app and Caddy. Caddy gets and renews the TLS certificate. Data is stored in the `dashdata` Docker volume at `/data/data.json`.

### Option B: plain Node behind your own proxy

```bash
DASH_TOKEN=<long random string> PORT=8787 DATA_FILE=/var/lib/appwatch/data.json node server.js
```

Example systemd unit (`/etc/systemd/system/appwatch-dashboard.service`):

```ini
[Unit]
Description=Appointment Watcher dashboard
After=network.target

[Service]
User=appwatch
WorkingDirectory=/opt/appwatch/dashboard-server
EnvironmentFile=/etc/appwatch.env
ExecStart=/usr/bin/node server.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`/etc/appwatch.env` (file mode 600) holds `DASH_TOKEN=...`, `PORT=8787`, `DATA_FILE=/var/lib/appwatch/data.json`. Put nginx or Caddy in front for HTTPS and proxy to `localhost:8787`.

### Connect clients to the dashboard

In each client's popup set **Dashboard URL** (`https://<domain>`), **Dashboard token** and **Client label** (for example `Client A`). A client id is generated automatically. Open `https://<domain>/`, enter the token, and the client appears after its first report. A client shows offline after ten minutes of silence.

The dashboard allows any origin (CORS `*`) and protects data with the bearer token. The extension refuses a non-https dashboard URL except `localhost`.

### Environment variables

| Variable | Default | Notes |
|---|---|---|
| `DASH_TOKEN` | none | Required, at least 16 characters. The server refuses to start without it |
| `PORT` | 8787 | |
| `DATA_FILE` | `./data.json` | Use a persistent path |

### API (all `/api/*` need `Authorization: Bearer <token>`)

| Call | Purpose |
|---|---|
| `POST /api/report` | Client status report (10 KB limit, field whitelist) |
| `GET /api/clients` | All clients |
| `DELETE /api/clients/:id` | Remove a client |
| `GET /` and `GET /healthz` | Dashboard page and health check, no token |

---

## 7. Operations

**Backup** (Docker): find the volume name with `docker volume ls` (it is usually `dashboard-server_dashdata`), then:

```bash
docker run --rm -v dashboard-server_dashdata:/data -v "$PWD":/backup alpine \
  tar czf /backup/dash-$(date +%F).tgz -C /data .
```

**Update the server:** `git pull && docker compose up -d --build`.

**Rotate the token:** change `DASH_TOKEN` in `.env`, run `docker compose up -d`, then update the token in every client popup. This is manual today. Per-agency logins (Phase 2 in `docs/Build-Plan-After-Approval.pdf`) remove this chore.

**Logs:** `docker compose logs -f dashboard`.

**Distributing the extension**

| Method | Use when |
|---|---|
| Zip of the repo root, **Load unpacked** | Development and the first pilot clients. Does not auto-update |
| Unlisted Chrome Web Store listing | Pilot and beyond. Gives automatic updates. Needs a one-time developer account fee and a review |
| Managed Chrome policy | An agency that controls its staff computers |

Bump `version` in `manifest.json` for every release. Tag the release in git.

---

## 8. Supervised live test (do this before any pilot)

Nothing below has been proven on the real site yet.

1. Use a willing applicant with a real booking account and a real appointment they would accept moving.
2. Start in **Confirm** mode with a narrow range and a location the applicant can attend.
3. Watch the booking tab and the service-worker console during the booking.
4. Save redacted copies of the real Confirm dialog HTML and the success page into `dev/captures/`. Remove names, ids, emails and tokens first.
5. Check that the booked date read back from the account page matches, and that the dashboard shows `booked`.
6. Fix any selector or text differences, add a test that replays the capture, and record the result.

Done when one booking is made in Confirm mode and verified from the account, with logs and redacted captures saved.

---

## 9. Troubleshooting

| Symptom | Check |
|---|---|
| Nothing happens on the booking site | Is the watcher switched on in the popup? Reload the tab. Look for errors in the page console |
| "Form did not keep the selection" | Portal scripts reset the form. The extension retries three times. Capture the page and report it |
| Watcher stops after repeated failures | It pauses after four failures. Check the activity log for 401 (signed out), non-JSON (blocked or maintenance) or timeouts |
| Signed out repeatedly | Auto sign-in is limited to two attempts and stops on a CAPTCHA. Sign in by hand |
| No Telegram message | Press **Save and send test**. Check the token and chat id and that you messaged the bot first |
| Webhook "must be https" | The webhook URL must start with `https://` |
| Dashboard shows nothing | URL, token and label set in the popup? Open `/healthz`. Client browser must be open to report |
| Dashboard returns 401 | Token mismatch between server and popup |
| Locations list empty | Open the appointment page once so the extension can read the location dropdown |
| Current-appointment date not detected | Use the manual override and send a redacted capture of the account page |

---

## 10. Security and compliance checklist

- Never commit `.env`, `data.json`, passwords, tokens or unredacted captured pages (`.gitignore` blocks the common ones).
- Run the dashboard behind HTTPS only. Use a long random token. Restrict server access (SSH keys, firewall).
- Keep the default polite timing (randomised, 75 to 150 seconds). Do not shorten it. Aggressive checking can get accounts and IPs blocked.
- Each extension is used only on the account holder's own appointment. No bulk or resale use.
- Review each portal's terms before adding it. Automating a portal can breach its terms and lead to a flagged account. The agency agreement should place compliance on the agency and promise no booking.
- Treat client activity logs as personal data. Delete them when no longer needed.

---

## 11. Go-live checklist

- [ ] Supervised live test passed (section 8) and captures saved
- [ ] Docker, Caddy and backup steps run once on the real server
- [ ] Dashboard on HTTPS, token set, `/healthz` ok
- [ ] Telegram test passes on a real phone
- [ ] Privacy policy, terms and agency agreement reviewed by a lawyer
- [ ] Extension version bumped, tagged and distributed
- [ ] Pilot clients started in Alert mode
- [ ] Someone owns the weekly check of the dashboard and the portals' terms

## 12. Where to go next

The ordered plan is in `docs/Build-Plan-After-Approval.pdf`: prove the live flow, harden the dashboard (per-agency logins, database, billing), refactor into a core plus portal adapters, then add portals in order of customer demand.
