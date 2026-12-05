// Visa Slot Watcher - content script (runs only on ais.usvisa-info.com).
// Flow: sign_in -> groups -> continue_actions -> /schedule/<id>/appointment (checker loop).
(() => {
  'use strict';
  if (location.hostname !== 'ais.usvisa-info.com' || window.__visaSlotWatcher) return;
  window.__visaSlotWatcher = true;

  // Canada defaults; every other country's locations are read from the appointment form and remembered.
  const FACILITIES = { 89: 'Calgary', 90: 'Halifax', 91: 'Montreal', 92: 'Ottawa', 93: 'Quebec City', 94: 'Toronto', 95: 'Vancouver' };
  const COUNTRY = (location.pathname.match(/^\/[a-z]{2}-([a-z]{2})\//i) || [])[1] || '';
  const DEFAULTS = { enabled: false, mode: 'alert', ranges: [], minSec: 75, maxSec: 150, autoLogin: false, email: '', password: '', dashboardUrl: '', dashboardToken: '', clientLabel: '', clientId: '',
    onlyEarlier: false, currentDate: '', telegramToken: '', telegramChatId: '', webhookUrl: '' };
  const PATH = location.pathname;
  const APPT_RE = /^(.*\/schedule\/\d+\/appointment)\/?$/;
  const pageStart = Date.now();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (a, b) => a + Math.random() * (b - a);

  // ---------- storage ----------
  const lget = (keys) => new Promise((res) => chrome.storage.local.get(keys, res));
  const lset = (obj) => new Promise((res) => chrome.storage.local.set(obj, res));
  async function getAll() {
    const d = await lget(['settings', 'state']);
    return { settings: { ...DEFAULTS, ...(d.settings || {}) }, state: d.state || {} };
  }
  async function patchState(patch) {
    const { state } = await getAll();
    const next = { ...state, ...patch };
    await lset({ state: next });
    return next;
  }
  let logQueue = Promise.resolve();
  function log(type, message, data) {
    logQueue = logQueue.then(async () => {
      const d = await lget(['logs']);
      const logs = Array.isArray(d.logs) ? d.logs : [];
      logs.unshift({ t: new Date().toISOString(), type, message, data: data || null });
      await lset({ logs: logs.slice(0, 300) });
    });
    setStatus(message, type === 'error');
  }
  function notify(title, message) {
    try { chrome.runtime.sendMessage({ type: 'notify', title, message }); } catch (e) { /* extension reloaded */ }
  }

  // Status events for the optional operator dashboard (background.js sends them; no credentials or IDs).
  function report(status, message, slot) {
    try { chrome.runtime.sendMessage({ type: 'report', status, message: message || '', slot: slot || null }); } catch (e) { /* ignore */ }
  }

  // In-page dialog. Resolves with the clicked button id, or 'timeout'. Built with textContent only.
  function showDialog({ title, lines, buttons, timeoutSec }) {
    return new Promise((resolve) => {
      const old = document.getElementById('vsw-dialog');
      if (old) old.remove();
      const wrap = document.createElement('div');
      wrap.id = 'vsw-dialog';
      wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2147483647;display:flex;align-items:center;justify-content:center;font:15px/1.5 system-ui,sans-serif';
      const box = document.createElement('div');
      box.style.cssText = 'background:#fff;color:#222;border-radius:10px;padding:20px 24px;min-width:300px;max-width:420px;box-shadow:0 8px 30px rgba(0,0,0,.4)';
      const h = document.createElement('div');
      h.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:8px';
      h.textContent = title;
      box.appendChild(h);
      (lines || []).forEach((t) => { const p = document.createElement('div'); p.textContent = t; box.appendChild(p); });
      const cd = document.createElement('div');
      cd.style.cssText = 'color:#666;font-size:13px;margin-top:8px';
      box.appendChild(cd);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;margin-top:14px;justify-content:flex-end';
      let timer;
      const done = (id) => { clearInterval(timer); wrap.remove(); resolve(id); };
      (buttons || []).forEach((b) => {
        const el = document.createElement('button');
        el.textContent = b.label;
        el.style.cssText = 'font:inherit;padding:8px 16px;border-radius:6px;cursor:pointer;border:1px solid #bbb;background:#f3f3f3' + (b.primary ? ';background:#2457c5;color:#fff;border-color:#2457c5' : '');
        el.onclick = () => done(b.id);
        row.appendChild(el);
      });
      box.appendChild(row);
      wrap.appendChild(box);
      document.body.appendChild(wrap);
      if (timeoutSec) {
        const end = Date.now() + timeoutSec * 1000;
        const tick = () => { const left = Math.ceil((end - Date.now()) / 1000); if (left <= 0) return done('timeout'); cd.textContent = `Expires in ${left}s`; };
        tick(); timer = setInterval(tick, 500);
      }
    });
  }

  // ---------- tiny status panel ----------
  let panel, statusEl;
  function ensurePanel() {
    if (panel) return;
    panel = document.createElement('div');
    panel.id = 'vsw-panel';
    panel.style.cssText = 'position:fixed;bottom:16px;right:16px;max-width:300px;background:#fff;color:#222;font:13px/1.4 system-ui,sans-serif;border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,.25);padding:10px 12px;z-index:2147483647';
    panel.innerHTML = '<b>Visa Slot Watcher</b><div id="vsw-status" style="margin-top:4px"></div>';
    document.body.appendChild(panel);
    statusEl = panel.querySelector('#vsw-status');
  }
  function setStatus(text, isError) {
    if (!document.body) return;
    ensurePanel();
    statusEl.textContent = text;
    statusEl.style.color = isError ? '#b00020' : '#1b5e20';
  }

  // ---------- helpers ----------
  function setNative(el, value) {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const hasCaptcha = () => !!document.querySelector('iframe[src*="hcaptcha"], iframe[src*="recaptcha"], .h-captcha, .g-recaptcha');
  async function waitFor(fn, timeoutMs, stepMs = 250) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(stepMs);
    }
    return null;
  }

  // ---------- facilities (country-agnostic) ----------
  async function loadFacilityNames() {
    const d = await lget(['facilityNames']);
    Object.assign(FACILITIES, d.facilityNames || {});
  }
  async function captureFacilities() {
    const sel = document.getElementById('appointments_consulate_appointment_facility_id');
    if (!sel) return;
    const found = {};
    [...sel.options].forEach((o) => { if (o.value && /^\d+$/.test(o.value) && o.textContent.trim()) found[o.value] = o.textContent.trim(); });
    if (!Object.keys(found).length) return;
    const d = await lget(['facilityNames']);
    const merged = { ...(d.facilityNames || {}), ...found };
    if (JSON.stringify(merged) !== JSON.stringify(d.facilityNames || {})) {
      await lset({ facilityNames: merged, country: COUNTRY });
      Object.assign(FACILITIES, found);
      log('info', `Loaded ${Object.keys(found).length} locations for ${COUNTRY.toUpperCase() || 'this country'}.`);
    }
  }

  // ---------- navigation pages ----------
  async function handleSignIn(settings) {
    if (!settings.autoLogin || !settings.email || !settings.password) {
      setStatus('Signed out. Sign in manually (auto-login is off).', true);
      return;
    }
    const attempts = Number(sessionStorage.getItem('vsw_login_attempts') || 0);
    if (attempts >= 2) {
      log('error', 'Auto-login stopped after 2 attempts. Check the saved email/password.');
      notify('Visa Slot Watcher', 'Auto-login failed twice. Please sign in manually.');
      return;
    }
    if (hasCaptcha()) {
      log('error', 'A CAPTCHA is present, so auto-login is paused. Sign in manually.');
      notify('Visa Slot Watcher', 'CAPTCHA on sign-in. Please sign in manually.');
      return;
    }
    const email = document.getElementById('user_email');
    const pass = document.getElementById('user_password');
    const policy = document.getElementById('policy_confirmed');
    const submit = document.querySelector('input[name=commit]');
    if (!email || !pass || !submit) return;
    sessionStorage.setItem('vsw_login_attempts', String(attempts + 1));
    setNative(email, settings.email);
    setNative(pass, settings.password);
    if (policy && !policy.checked) policy.click();
    setStatus('Signing in...');
    await sleep(jitter(1200, 2500));
    submit.click();
  }

  async function handleGroups() {
    sessionStorage.removeItem('vsw_login_attempts');
    const link = document.querySelector('.ready_to_schedule a[href$="/continue_actions"]') || [...document.querySelectorAll('.ready_to_schedule a')].find((a) => /continue/i.test(a.textContent));
    if (link) { setStatus('Continuing to scheduling...'); await sleep(jitter(800, 1600)); location.href = link.href; }
    else setStatus('No "Continue" link on this page.', true);
  }

  async function handleContinueActions() {
    const link = document.querySelector('a[href$="/continue"]');
    if (link) { setStatus('Opening appointment page...'); await sleep(jitter(800, 1600)); location.href = link.href; }
    else setStatus('No "Schedule Appointment" link found.', true);
  }

  // ---------- current appointment (for the "earlier than current" filter) ----------
  // Month names for the site's languages (en, fr, de, es, it, nl, pt), compared without accents.
  const MONTH_NAMES = [
    ['january', 'janvier', 'januar', 'enero', 'gennaio', 'januari', 'janeiro'],
    ['february', 'fevrier', 'februar', 'febrero', 'febbraio', 'februari', 'fevereiro'],
    ['march', 'mars', 'marz', 'marzo', 'maart', 'marco'],
    ['april', 'avril', 'abril', 'aprile'],
    ['may', 'mai', 'mayo', 'maggio', 'mei', 'maio'],
    ['june', 'juin', 'juni', 'junio', 'giugno', 'junho'],
    ['july', 'juillet', 'juli', 'julio', 'luglio', 'julho'],
    ['august', 'aout', 'agosto', 'augustus'],
    ['september', 'septembre', 'septiembre', 'settembre', 'setembro'],
    ['october', 'octobre', 'oktober', 'octubre', 'ottobre', 'outubro'],
    ['november', 'novembre', 'noviembre', 'novembro'],
    ['december', 'decembre', 'dezember', 'diciembre', 'dicembre', 'dezembro']
  ];
  const stripAccents = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
  const monthAlt = MONTH_NAMES.flat().sort((x, y) => y.length - x.length).join('|');
  const monthIndex = (name) => MONTH_NAMES.findIndex((names) => names.includes(name.toLowerCase()));
  const DATE_RE = new RegExp('(\\d{1,2})\\.?(?:\\s+de)?\\s+(' + monthAlt + ')\\.?,?(?:\\s+de)?\\s+(\\d{4})(?:[,\\s]+(?:a\\s+las\\s+|alle\\s+ore\\s+|alle\\s+|um\\s+|om\\s+|a\\s+|at\\s+)?(\\d{1,2}[:h]\\d{2}))?', 'i');
  // Looks for a date such as "14 January, 2027, 07:45" within 250 chars after an appointment label (any supported language).
  // The real markup was not available (the test account had no booking), so this reads page text only;
  // the popup shows what was detected and allows a manual override.
  function parseCurrentAppointment(text) {
    const flat = stripAccents(text);
    const label = /(consular\s+(section\s+)?appointment|appointment\s*:|attend\s+appointment|rendez-vous|termin|\bcita\b|appuntamento|afspraak|compromisso)/ig;
    let m;
    while ((m = label.exec(flat))) {
      const d = DATE_RE.exec(flat.slice(m.index, m.index + 250));
      const mi = d ? monthIndex(d[2]) : -1;
      if (d && mi >= 0) {
        return { date: `${d[3]}-${String(mi + 1).padStart(2, '0')}-${String(d[1]).padStart(2, '0')}`, time: (d[4] || '').replace('h', ':') };
      }
    }
    return null;
  }
  async function captureCurrentAppointment() {
    const found = parseCurrentAppointment(document.body.innerText);
    const { state } = await getAll();
    const prev = state.currentAppointment;
    if (found && (!prev || prev.date !== found.date || prev.time !== found.time)) {
      await patchState({ currentAppointment: { ...found, seenAt: Date.now() } });
      log('info', `Current appointment detected on the page: ${found.date} ${found.time}`.trim());
    }
  }
  // Returns {ok:false} when the filter is on but the current date is unknown (we then do nothing risky).
  function cutoffFor(settings, state) {
    if (!settings.onlyEarlier) return { ok: true, before: null };
    const cur = settings.currentDate || (state.currentAppointment && state.currentAppointment.date) || '';
    return cur ? { ok: true, before: cur } : { ok: false, before: null };
  }

  // ---------- booking verification (runs on later page loads) ----------
  function appointmentShown(p) {
    const text = stripAccents(document.body.innerText);
    const d = new Date(p.date + 'T00:00:00');
    const names = MONTH_NAMES[d.getMonth()].join('|');
    const re = new RegExp('\\b0?' + d.getDate() + '\\.?(?:\\s+de)?\\s+(' + names + ')\\.?,?(?:\\s+de)?\\s+' + d.getFullYear(), 'i');
    return re.test(text) && text.replace(/(\d{1,2})h(\d{2})/g, '$1:$2').includes(p.time);
  }
  async function checkPending() {
    const { state } = await getAll();
    const p = state.pending;
    if (!p) return false;
    if (appointmentShown(p)) {
      await patchState({ booked: p, pending: null });
      log('success', `Booking confirmed on the site: ${p.date} ${p.time} (${FACILITIES[p.facilityId] || p.facilityId}). Watcher stopped.`);
      notify('Appointment booked', `${p.date} ${p.time} at ${FACILITIES[p.facilityId] || p.facilityId}. Verify in your account.`);
      report('booked', `${p.date} ${p.time}`, p);
      showDialog({ title: 'Appointment booked', lines: [`${FACILITIES[p.facilityId] || p.facilityId}`, `${p.date} at ${p.time}`, 'Please verify it in your account.'], buttons: [{ id: 'ok', label: 'OK', primary: true }] });
      return true;
    }
    if (Date.now() - p.ts > 10 * 60 * 1000) {
      await patchState({ pending: null });
      log('error', `Booking for ${p.date} ${p.time} could not be confirmed on the account page. Check manually.`, p);
      notify('Booking not confirmed', `Could not confirm ${p.date} ${p.time}. Check your account.`);
      report('error', `Booking ${p.date} ${p.time} not confirmed`, p);
    }
    return false;
  }

  // ---------- appointment API ----------
  function apiBase() {
    const m = PATH.match(APPT_RE);
    if (!m) throw Object.assign(new Error('Not on the appointment page.'), { code: 'PAGE' });
    return m[1];
  }
  async function getJSON(kind, facilityId, date) {
    const url = new URL(`${apiBase()}/${kind}/${encodeURIComponent(facilityId)}.json`, location.origin);
    if (date) url.searchParams.set('date', date);
    url.searchParams.set('appointments[expedite]', 'false');
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await fetch(url.href, {
        credentials: 'same-origin',
        signal: ctl.signal,
        headers: { Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' }
      });
      if (res.status === 401 || /\/users\/sign_in/.test(new URL(res.url).pathname)) throw Object.assign(new Error('Session expired.'), { code: 'AUTH' });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'HTTP', status: res.status });
      const ct = res.headers.get('content-type') || '';
      if (!/json/.test(ct)) throw Object.assign(new Error('Non-JSON reply (bot check or maintenance?).'), { code: 'HTTP', status: 0 });
      return await res.json();
    } catch (e) {
      if (ctl.signal.aborted) throw Object.assign(new Error('Request timed out.'), { code: 'HTTP', status: 0 });
      throw e;
    } finally {
      clearTimeout(to);
    }
  }

  const todayStr = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };

  // Returns the first slot that matches a saved range, or null.
  async function findSlot(settings, before) {
    const ranges = settings.ranges.slice();
    for (const r of ranges) {
      setStatus(`Checking ${FACILITIES[r.facilityId] || r.facilityId} ${r.from} to ${r.to}...`);
      const days = await getJSON('days', r.facilityId);
      if (!Array.isArray(days)) throw Object.assign(new Error('Unexpected days reply.'), { code: 'HTTP', status: 0 });
      const lo = r.from > todayStr() ? r.from : todayStr();
      const dates = [...new Set(days.map((d) => d && d.date).filter((d) => typeof d === 'string' && d >= lo && d <= r.to && (!before || d < before)))].sort();
      for (const date of dates.slice(0, 3)) {
        await sleep(jitter(1500, 3500));
        const t = await getJSON('times', r.facilityId, date);
        const times = t && Array.isArray(t.available_times) ? t.available_times : [];
        if (times.length) return { facilityId: String(r.facilityId), date, time: times[0], times };
      }
      await sleep(jitter(2000, 4000));
    }
    return null;
  }

  // ---------- booking ----------
  async function book(slot) {
    const facility = document.getElementById('appointments_consulate_appointment_facility_id');
    const dateInput = document.getElementById('appointments_consulate_appointment_date');
    const timeSel = document.getElementById('appointments_consulate_appointment_time');
    const form = document.getElementById('appointment-form');
    const submit = document.getElementById('appointments_submit');
    if (!facility || !dateInput || !timeSel || !form || !submit) throw new Error('Appointment form fields not found.');

    // The site's own handlers (facility change, time change) clear and reload fields asynchronously,
    // so fill, wait for it to settle, verify, and retry a few times before giving up.
    let kept = false;
    for (let attempt = 1; attempt <= 3 && !kept; attempt++) {
      if (facility.value !== slot.facilityId) { setNative(facility, slot.facilityId); await sleep(2200); }
      dateInput.removeAttribute('disabled');
      dateInput.value = slot.date;
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
      timeSel.removeAttribute('disabled');
      timeSel.replaceChildren(...slot.times.map((t) => new Option(t, t)));
      setNative(timeSel, slot.time); // fires the site's handler that enables the submit button
      await sleep(1200);
      kept = facility.value === slot.facilityId && dateInput.value === slot.date && timeSel.value === slot.time;
      if (!kept) log('warn', `Form was reset by the page (attempt ${attempt}/3: facility=${facility.value || '-'}, date=${dateInput.value || '-'}, time=${timeSel.value || '-'}). Retrying.`);
    }
    if (!kept) throw new Error('Form did not keep the chosen facility/date/time after 3 attempts.');
    // 3) Let the site enable the button itself. Only force it if its logic did not (and say so).
    if (submit.disabled) {
      log('warn', 'Submit button stayed disabled after selection; enabling it manually.');
      submit.disabled = false;
    }

    await patchState({ pending: { ...slot, ts: Date.now() } });
    log('info', `Submitting ${slot.date} ${slot.time} at ${FACILITIES[slot.facilityId]}...`, slot);
    submit.click();

    // 4) The site may show a "Confirm" modal. Click it if it appears.
    const confirmBtn = await waitFor(() => {
      const modal = [...document.querySelectorAll('.reveal, [data-reveal]')].find((m) => m.offsetParent !== null || getComputedStyle(m).display !== 'none');
      if (!modal) return null;
      return [...modal.querySelectorAll('a, button, input[type=submit]')].find((b) => /confirm/i.test(b.textContent || b.value) && !/cancel/i.test(b.textContent || b.value));
    }, 8000);
    if (confirmBtn) {
      log('info', 'Confirm dialog found; confirming.');
      await sleep(jitter(400, 900));
      confirmBtn.click();
    } else {
      log('info', 'No confirm dialog appeared; waiting for the site to respond.');
    }
    // The page navigates on success. If it does not within 20s, report what the page says.
    await sleep(20000);
    const errs = [...document.querySelectorAll('.error, .alert-danger, #error_explanation, .callout.alert')]
      .filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()).filter(Boolean).join(' | ').slice(0, 500);
    throw new Error(errs ? `Site reported: ${errs}` : 'No navigation after submit; booking not confirmed.');
  }

  // Re-check the slot is still there, then book. Returns true when the page is navigating away (submitted).
  async function tryBook(slot) {
    try {
      const t = await getJSON('times', slot.facilityId, slot.date);
      const times = t && Array.isArray(t.available_times) ? t.available_times : [];
      if (!times.length) throw new Error('Slot was taken before booking.');
      slot.times = times;
      if (!times.includes(slot.time)) slot.time = times[0];
      report('booking', `${slot.date} ${slot.time}`, slot);
      await book(slot);
      return true;
    } catch (e) {
      await patchState({ pending: null });
      log('error', `Booking failed: ${e.message}`, slot);
      notify('Booking failed', e.message);
      report('error', `Booking failed: ${e.message}`, slot);
      return false;
    }
  }

  // ---------- checker loop ----------
  async function checkerLoop() {
    let failures = 0;
    let lastAlertKey = '';
    const skipUntil = {};
    for (;;) {
      const { settings, state } = await getAll();
      if (state.booked) { setStatus(`Booked: ${state.booked.date} ${state.booked.time}. Watcher stopped.`); return; }
      if (!settings.enabled || !settings.ranges.length) { setStatus('Idle. Enable it and add a date range in the popup.'); await sleep(4000); continue; }

      let waitMs = jitter(settings.minSec, settings.maxSec) * 1000;
      const cutoff = cutoffFor(settings, state);
      if (!cutoff.ok) {
        const msg = 'Only-earlier filter is on, but the current appointment date is unknown. Open your account page or enter it in the popup.';
        setStatus(msg, true); report('watching', msg);
        await sleep(15000);
        continue;
      }
      try {
        const slot = await findSlot(settings, cutoff.before);
        failures = 0;
        if (!slot) {
          setStatus(cutoff.before ? `No slots earlier than ${cutoff.before}.` : 'No matching slots right now.');
          report('watching', cutoff.before ? `No slots earlier than ${cutoff.before}.` : 'No matching slots right now.');
        } else if (settings.mode === 'book') {
          notify('Slot found, booking', `${slot.date} ${slot.time} at ${FACILITIES[slot.facilityId]}`);
          report('slot_found', `${slot.date} ${slot.time}`, slot);
          if (!(await tryBook(slot))) waitMs = Math.max(waitMs, 120000);
        } else if (settings.mode === 'confirm') {
          const key = `${slot.facilityId}|${slot.date}|${slot.time}`;
          if ((skipUntil[key] || 0) > Date.now()) {
            setStatus(`Slot ${slot.date} ${slot.time} was skipped earlier.`);
          } else {
            log('success', `Slot available: ${slot.date} ${slot.time} at ${FACILITIES[slot.facilityId]}. Waiting for confirmation.`, slot);
            report('slot_found', `${slot.date} ${slot.time}`, slot);
            notify('Slot found: confirm to book', `${slot.date} ${slot.time} at ${FACILITIES[slot.facilityId]}. Open the tab to confirm.`);
            const choice = await showDialog({
              title: 'Appointment slot available',
              lines: [FACILITIES[slot.facilityId], `${slot.date} at ${slot.time}`, `${slot.times.length} time(s) open that day`],
              buttons: [{ id: 'book', label: 'Book it', primary: true }, { id: 'skip', label: 'Skip' }],
              timeoutSec: 120
            });
            if (choice === 'book') {
              if (!(await tryBook(slot))) waitMs = Math.max(waitMs, 120000);
            } else {
              skipUntil[key] = Date.now() + (choice === 'skip' ? 60 : 10) * 60000;
              log('info', choice === 'skip' ? 'Slot skipped by user.' : 'No answer in time; slot not booked.', slot);
            }
          }
        } else {
          const key = `${slot.facilityId}|${slot.date}|${slot.time}`;
          if (key !== lastAlertKey) {
            lastAlertKey = key;
            log('success', `Slot available: ${slot.date} ${slot.time} at ${FACILITIES[slot.facilityId]} (${slot.times.length} times).`, slot);
            report('slot_found', `${slot.date} ${slot.time}`, slot);
            notify('Appointment slot available', `${slot.date} ${slot.time} at ${FACILITIES[slot.facilityId]}. Open the page and book it.`);
          }
        }
      } catch (e) {
        if (e.code === 'AUTH') {
          log('error', 'Session expired. Sign in again.');
          report('error', 'Session expired. Sign in again.');
          notify('Visa Slot Watcher', 'Session expired. Please sign in again.');
          if (settings.autoLogin) location.href = '/en-ca/niv/users/sign_in';
          return;
        }
        failures += 1;
        waitMs = Math.min(15 * 60000, 120000 * 2 ** (failures - 1));
        log('error', `Check failed (${e.message}). Retry ${failures}/4 in ${Math.round(waitMs / 1000)}s.`);
        report('error', `Check failed: ${e.message}`);
        if (failures >= 4) {
          notify('Visa Slot Watcher paused', 'Repeated errors or rate limiting. Resume manually later.');
          report('paused', 'Paused after repeated errors or rate limiting.');
          return;
        }
      }

      // Refresh the page now and then to keep the session and CSRF token alive.
      if (Date.now() - pageStart > jitter(8, 12) * 60000) { await sleep(waitMs); location.reload(); return; }
      const end = Date.now() + waitMs;
      while (Date.now() < end) {
        setStatus(`${statusEl ? statusEl.textContent.split(' | ')[0] : ''} | next check in ${Math.ceil((end - Date.now()) / 1000)}s`);
        await sleep(1000);
      }
    }
  }

  // ---------- entry ----------
  async function main() {
    ensurePanel();
    await loadFacilityNames();
    const { settings, state } = await getAll();
    if (/\/users\/sign_in/.test(PATH)) return handleSignIn(settings);
    if (/\/groups\/\d+/.test(PATH)) {
      await captureCurrentAppointment();
      if (await checkPending()) return;
      if (settings.enabled && !state.booked) return handleGroups();
      return setStatus(state.booked ? 'Booked. Watcher stopped.' : 'Idle.');
    }
    if (/\/continue_actions$/.test(PATH)) { if (settings.enabled && !state.booked) return handleContinueActions(); return; }
    if (/\/appointment\/instructions/.test(PATH)) { await checkPending(); return; }
    if (APPT_RE.test(PATH)) { await captureFacilities(); return checkerLoop(); }
    setStatus('Open your appointment page to start.');
  }
  main().catch((e) => log('error', `Unexpected error: ${e.message}`));
})();
