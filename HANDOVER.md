# Developer handover: Visa Slot Watcher v2

Chrome MV3 extension for `https://ais.usvisa-info.com/en-ca/niv/...` (US NIV scheduling, Canada).
It replaces the earlier "Schedule Appointment" v1.1.0 extension.

## 1. Files
| File | Role |
|---|---|
| `manifest.json` | MV3. Permissions: `storage`, `notifications`. Host: `ais.usvisa-info.com` only. |
| `content.js` | All site logic: navigation, polling, booking, verification, status panel. |
| `background.js` | Shows notifications (content scripts cannot). Focuses the site tab on click. |
| `popup.html/js/css` | Settings UI (mode, date ranges, interval, optional auto-login, logs). No libraries. |
| `dev/test/e2e.js` | Playwright test against a captured copy of the real appointment page, with mocked JSON and POST. |
| `dev/captures/` | Redacted capture of the appointment page (personal data and tokens removed). |

Storage (`chrome.storage.local`): `settings` {enabled, mode 'alert'|'book', ranges[{id,facilityId,from,to}], minSec, maxSec, autoLogin, email, password}, `state` {pending, booked}, `logs` (max 300).

## 2. Site flow (verified by a read-only login)
`/users/sign_in` -> `/groups/<groupId>` (link `.ready_to_schedule a` "Continue") -> `/schedule/<id>/continue_actions` (link `a[href$="/continue"]`) -> `/schedule/<id>/appointment`.
- Sign-in form: `#user_email`, `#user_password`, `#policy_confirmed`, `input[name=commit]`. No CAPTCHA was shown on a normal login, but an hCaptcha asset is loaded, so one may appear under load.
- Appointment form `#appointment-form` (`novalidate`), fields `#appointments_consulate_appointment_facility_id`, `..._date` (readonly jQuery UI datepicker), `..._time`, submit `#appointments_submit` (starts `disabled`).
- Facilities (Canada): 89 Calgary, 90 Halifax, 91 Montreal, 92 Ottawa, 93 Quebec City, 94 Toronto, 95 Vancouver.
- This test account showed only the consulate section (`#consulate-appointment-fields`). Accounts that also need an ASC/biometrics appointment have `#asc-appointment-fields` with required fields; **v2 does not fill ASC fields.** See roadmap.

## 3. Endpoints (from the site's own JS, `application-*.js`)
- Days: `GET <apptBase>/days/<facilityId>.json?appointments[expedite]=false` -> array of `{date: "YYYY-MM-DD", ...}`.
- Times: `GET <apptBase>/times/<facilityId>.json?date=YYYY-MM-DD&appointments[expedite]=false` -> `{available_times: [...]}`.
- Submit: `POST <apptBase>` (form post, CSRF token in hidden `authenticity_token`).
- The site's own handlers: `AppointmentSchedulingManager.updateSubmitButtonState` enables the submit button once required visible fields have values; changing the facility clears and reloads date/time asynchronously. Confirm dialogs use a `data-confirm` modal (`.reveal`, "Confirm"/"Cancel").
- Not yet seen live: the real response of days/times (shape taken from the site's JS and v1), and the real booking Confirm dialog and success page.

## 4. Why v1 failed (hypothesis, not proven live)
1. Never clicked the site's Confirm step after submit.
2. Forced the submit button enabled instead of letting site logic do it.
3. Never verified the result, so failures looked like "attempted".
4. Reloaded the page every 160s regardless of state; stored the password in synced storage; ran on every https site.

## 5. v2 behaviour
- Modes: `alert` (default; notify only) and `book`.
- Poll 75-150s with jitter; days first, then up to 3 candidate dates' times per range; exponential backoff (120s, 240s...) up to 15 min; pause after 4 consecutive failures; AUTH error (401/redirect to sign_in) stops and notifies.
- Page refresh every 8-12 min to keep session/CSRF fresh.
- `book()`: set facility (via change event, wait for site reset), set date, replace time options with the fetched ones, set time (fires site handler), verify values stick (3 retries), let the site enable submit (force only as a logged fallback), store `state.pending`, click submit, click Confirm dialog if one appears (8s wait), then wait; if the page does not navigate in 20s, log site error text.
- Verification: on `/groups/*` and `/appointment/instructions`, `checkPending()` looks for the date (e.g. "14 January, 2027") and time in page text. Match -> `state.booked`, stop. Pending older than 10 min with no match -> cleared and reported. **The text format is an assumption; confirm against a real booked account.**
- Auto-login: optional, local storage only, max 2 attempts per session, skips on CAPTCHA.

## 5b. Added in this iteration
- **Confirm mode** (`settings.mode === 'confirm'`): `showDialog()` overlay (textContent-built, no innerHTML) -> Book / Skip / 120s timeout. Skip suppresses that slot 60 min, timeout 10 min. `tryBook()` re-fetches times just before `book()` and reports `booking`/`error`.
- **Booked dialog + notification** after `checkPending()` confirms.
- **Reporting:** content.js `report(status, message, slot)` -> background.js `handleReport()` -> `POST <dashboardUrl>/api/report` with `Authorization: Bearer <token>`. Payload: clientId (random UUID generated by the popup), label, status, message, slot {facilityId,date,time}, mode, ranges. `watching` is throttled to once per 60s. https required except localhost.
- **`dashboard-server/`**: dependency-free Node server (`DASH_TOKEN`, `PORT`, `DATA_FILE`), field whitelist, 10 KB body limit, constant-time token compare, JSON file storage, single-page dashboard with per-client cards and filters. Put it behind HTTPS. It has no per-client tokens or user accounts yet (one shared token): add those before wider use.

## 5c. Earlier-than-current filter and phone alerts
- **Filter** (`settings.onlyEarlier`): `cutoffFor()` uses `settings.currentDate` (manual override) else `state.currentAppointment` (parsed on `/groups/*` by `parseCurrentAppointment()`: a date like "14 January, 2027, 07:45" within 250 chars after "Consular Appointment" / "Appointment:" / "Attend Appointment"). `findSlot(settings, before)` keeps only dates `< before`. Filter on + date unknown => the loop waits (never alerts or books). **The parser reads page text only: the test account had no booking, so the real markup was never seen. Verify on a booked account, or rely on the manual override.**
- **Phone alerts** (`background.js: sendPhone`): every `notify` also goes to Telegram (`api.telegram.org`, bot token + chat ID) and/or an https webhook (`mode:'no-cors'`, text/plain JSON `{title,message,label,text,ts}`) intended for WhatsApp/SMS relays (Twilio, Make, n8n). WhatsApp has no direct integration. Identical messages are suppressed for 5 minutes. Manifest gained host permission `https://api.telegram.org/*`. Credentials stay in `chrome.storage.local`.
- Tests added: `ONLYEARLIER=1 CURRENT=YYYY-MM-DD MODE=alert node e2e.js`; `MODE=groupsparse GROUPS_TEXT='...' node e2e.js`.

## 5d. Multi-country support
Observed on 2026-12-05 (public sign-in pages): `ais.usvisa-info.com` serves **Canada (en-ca, fr-ca), UK (en-gb), Ireland (en-ie), Spain (en-es), Italy (en-it)**. **France (en-fr, fr-fr) and Netherlands (en-nl) redirect to the site root; Germany (en-de, de-de), Australia (en-au), Poland, Sweden and Switzerland return 404.** Those countries therefore use a different booking portal, which is not covered yet. Only the Canada flow was exercised with a real login.
What the code does for other AIS countries:
- Locations are read from the appointment form's facility `<select>` and stored (`facilityNames`, `country`); the popup builds its location list from them (Canada defaults until a page is visited). Facility IDs, not names, are what is stored in ranges.
- Navigation uses link hrefs (`.../continue_actions`, `.../continue`), not English link text.
- Current-appointment parsing and booking verification understand month names in en, fr, de, es, it, nl, pt, with or without accents, and times like `07:45`, `07h45`, "alle 07:45", "a las 07:45". Verified on synthetic text only.
- Reports to the dashboard include `country` and facility names.
**Open work:** (1) a per-portal adapter layer for non-AIS portals (Germany, Australia, France, Netherlands, and Schengen visa centres if in scope): the client must name the portals; (2) test one login per extra country; (3) other languages' sign-in and button text if auto-login is used.

## 6. Testing
```
cd dev/test
npm i playwright            # or use an existing global install
MODE=book  node e2e.js      # mocked slot -> fill -> POST -> groups page -> booked state
MODE=alert node e2e.js      # mocked slot -> notification only
MODE=confirm node e2e.js    # clicks 'Book it' in the dialog
MODE=skip node e2e.js       # clicks 'Skip': no POST
```
The harness routes the captured appointment page, days/times JSON and the POST locally; the site's real JS and assets still load from the live host (needs network access to `ais.usvisa-info.com`). It stubs `chrome.*` with localStorage. Known limit: it cannot exercise the real Confirm dialog or real success page.
Manual QA: load unpacked, run Alert mode for a day, export logs from the popup.

## 7. Known gaps / roadmap (suggested order)
1. **Live validation** of Confirm dialog, success text and days/times shapes with a watched real booking; adjust `appointmentShown()` and the confirm selector.
2. **Reschedule awareness:** (earlier-than-current done; still open) respect the site's reschedule-attempt limit and validate the parser on a booked account.
3. **ASC/biometrics section** support for accounts that require it.
4. **Preferences:** preferred weekdays, time-of-day windows, multiple facilities ranked by priority.
5. **Alerts:** (Telegram + webhook done) sound, native WhatsApp, email.
6. **Session keep-alive/resilience:** detect maintenance pages (v1 reloaded on error page), relogin flow tests.
7. **Safety:** daily request cap, quiet hours, kill switch, clearer UI for what auto-book will do.
8. Replace brittle text verification with a post-submit fetch of the account page and structured parsing.

## 8. Risks and constraints
- Automating this site likely breaches its terms of use; accounts can be flagged or locked. Keep polling slow, never parallelise, and use only for the account holder's own appointment.
- Credentials: never commit them. A real login and password were pasted in the original chat; they should be rotated.
- Anything touching the live site should be run read-only first.
