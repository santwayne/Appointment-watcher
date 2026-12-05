# Visa Slot Watcher (v2)

Chrome extension (Manifest V3) for ais.usvisa-info.com. It watches the calendar for slots in your date ranges.

## Install
1. Chrome -> `chrome://extensions` -> turn on Developer mode.
2. "Load unpacked" -> choose this folder.
3. Open the popup, add a location and date range, tick "Watcher on", Save.
4. Sign in on the site and open the appointment page, or let the extension click through from the groups page.

## Modes
- **Alert only (default):** desktop notification when a matching slot appears. You book it.
- **Confirm (recommended for auto-booking):** a pop-up on the appointment tab shows the slot with Book / Skip and a 2-minute countdown. Nothing is submitted until Book is pressed; the slot is re-checked just before booking.
- **Auto-book:** books the first matching slot, handles the Confirm dialog, then checks the next page for the booked date/time. It stops after one attempt and never rebooks until you press Reset.

## What changed from v1
- Handles the site's Confirm dialog, which v1 never clicked.
- The site's own logic enables the submit button; it is forced only as a logged fallback.
- Verifies the booking on the account page before reporting success.
- Fill-and-verify retries when the page resets fields.
- Polling is 75-150s with jitter, exponential backoff, and a pause after repeated errors or 403/429.
- Content script limited to ais.usvisa-info.com; no jQuery/Bootstrap.
- Optional auto-login stores credentials in local (not synced) storage; auto-login stops after 2 attempts or on a CAPTCHA.

## Not yet verified against the live site
The real Confirm dialog, the real confirmation page text, and the real days/times JSON were not exercised
(no real booking was made). Test in Alert mode first and review the exported logs.

Automation may violate the site's terms of use and can get an account flagged. Use only for the account holder's own appointment.

## Operator dashboard (optional)
See `dashboard-server/README.md`. Each client's extension can report status (watching, slot found, booking, booked, error, paused) to your own dashboard. Only a label, status, date ranges and the slot are sent; never passwords or passport/DS-160 numbers.

## Earlier-than-current filter
Tick it in the popup. The current appointment is read from your account page, or enter it manually. With the filter on and no date known, the watcher waits.

## Phone alerts
Telegram: create a bot with @BotFather, send it a message, put the bot token and your chat ID in the popup, press "Save and send test". WhatsApp/SMS: point the webhook URL at a relay (Twilio, Make, n8n).

## Countries
Works on every country served by ais.usvisa-info.com (Canada, UK, Ireland, Spain, Italy confirmed to exist). Open your appointment page once so the extension learns that country's locations. Countries on other portals (for example Germany, Australia, France, Netherlands) need separate adapters; see HANDOVER.md section 5d.

## Repository layout
| Path | What it is |
|---|---|
| `manifest.json`, `content.js`, `background.js`, `popup.*` | Chrome extension (load unpacked at chrome://extensions) |
| `dashboard-server/` | Agency dashboard. Docker, Caddy HTTPS and `.env.example` included |
| `dev/test/` | Tests: `e2e.js` (Playwright on a redacted real page), `phone.js` and `dashboard-report.js` (node stubs) |
| `dev/captures/` | Redacted page captures only. Never commit real account pages |
| `docs/` | Client guide, agency proposal, investor brief, build plan (PDF) |
| `HANDOVER.md` | Developer handover: architecture, testing, roadmap, risks |
| `docs/DEPLOYMENT-AND-USAGE.md` | How to run, test, deploy and support it |

## Working in git
- `main` is always releasable. Work on branches named `feature/<topic>` or `fix/<topic>` and open a pull request.
- Run the tests before every pull request (see HANDOVER.md section 6).
- Never commit passwords, tokens, `.env` or `data.json`. Real captured pages contain personal data and must be redacted first.
