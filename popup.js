const FAC = { 89: 'Calgary', 90: 'Halifax', 91: 'Montreal', 92: 'Ottawa', 93: 'Quebec City', 94: 'Toronto', 95: 'Vancouver' };
let learned = false;
const DEFAULTS = { enabled: false, mode: 'alert', ranges: [], minSec: 75, maxSec: 150, autoLogin: false, email: '', password: '', dashboardUrl: '', dashboardToken: '', clientLabel: '', clientId: '', onlyEarlier: false, currentDate: '', telegramToken: '', telegramChatId: '', webhookUrl: '' };
const $ = (id) => document.getElementById(id);
let settings = { ...DEFAULTS };

const lget = (k) => new Promise((r) => chrome.storage.local.get(k, r));
const lset = (o) => new Promise((r) => chrome.storage.local.set(o, r));

function renderRanges() {
  const tb = $('ranges').tBodies[0];
  tb.textContent = '';
  settings.ranges.forEach((r) => {
    const tr = tb.insertRow();
    tr.insertCell().textContent = FAC[r.facilityId] || r.facilityId;
    tr.insertCell().textContent = `${r.from} to ${r.to}`;
    const c = tr.insertCell();
    const x = document.createElement('span');
    x.className = 'del'; x.textContent = 'Remove';
    x.onclick = () => { settings.ranges = settings.ranges.filter((q) => q.id !== r.id); renderRanges(); };
    c.appendChild(x);
  });
}
function renderHint() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  $('modeHint').textContent = {
    alert: 'Notifies you when a matching slot appears. You finish the booking yourself.',
    confirm: 'Shows a pop-up on the appointment tab with Book / Skip. Nothing is submitted until you press Book.',
    book: 'Books the first matching slot and stops after one attempt. Use only for the account holder\'s own appointment; automation may violate the site\'s terms.'
  }[mode];
}
async function renderLogs() {
  const d = await lget(['logs', 'state']);
  const ul = $('logs');
  ul.textContent = '';
  (d.logs || []).slice(0, 25).forEach((l) => {
    const li = document.createElement('li');
    li.className = l.type;
    li.textContent = `${l.t.slice(11, 19)}  ${l.message}`;
    ul.appendChild(li);
  });
  const ca = d.state && d.state.currentAppointment;
  $('detected').textContent = ca ? `Detected from your account page: ${ca.date} ${ca.time || ''}`.trim() : 'Detected from your account page: none yet.';
  const b = d.state && d.state.booked;
  $('bookedBox').hidden = !b;
  if (b) $('bookedText').textContent = `Booked: ${b.date} ${b.time}`;
}
function fill() {
  $('enabled').checked = settings.enabled;
  document.querySelector(`input[name=mode][value=${settings.mode}]`).checked = true;
  $('minSec').value = settings.minSec; $('maxSec').value = settings.maxSec;
  $('autoLogin').checked = settings.autoLogin; $('email').value = settings.email; $('password').value = settings.password;
  $('onlyEarlier').checked = settings.onlyEarlier; $('currentDate').value = settings.currentDate;
  $('telegramToken').value = settings.telegramToken; $('telegramChatId').value = settings.telegramChatId; $('webhookUrl').value = settings.webhookUrl;
  $('clientLabel').value = settings.clientLabel; $('dashboardUrl').value = settings.dashboardUrl; $('dashboardToken').value = settings.dashboardToken;
  renderRanges(); renderHint();
}
function collect() {
  settings.enabled = $('enabled').checked;
  settings.mode = document.querySelector('input[name=mode]:checked').value;
  settings.minSec = Math.max(60, Number($('minSec').value) || 75);
  settings.maxSec = Math.max(settings.minSec + 10, Number($('maxSec').value) || 150);
  settings.autoLogin = $('autoLogin').checked; settings.email = $('email').value.trim(); settings.password = $('password').value;
  settings.clientLabel = $('clientLabel').value.trim(); settings.dashboardUrl = $('dashboardUrl').value.trim(); settings.dashboardToken = $('dashboardToken').value.trim();
  settings.onlyEarlier = $('onlyEarlier').checked; settings.currentDate = $('currentDate').value;
  settings.telegramToken = $('telegramToken').value.trim(); settings.telegramChatId = $('telegramChatId').value.trim(); settings.webhookUrl = $('webhookUrl').value.trim();
  if (!settings.clientId) settings.clientId = crypto.randomUUID();
}
async function loadLocations() {
  const d = await lget(['facilityNames', 'country']);
  Object.assign(FAC, d.facilityNames || {});
  learned = !!(d.facilityNames && Object.keys(d.facilityNames).length);
  const sel = $('facility');
  sel.length = 1;
  Object.entries(FAC).sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, name]) => sel.add(new Option(name, id)));
  $('locHint').textContent = learned
    ? `Locations loaded from your account page${d.country ? ' (' + d.country.toUpperCase() + ')' : ''}.`
    : 'Showing Canada. For another country, open your appointment page once so its locations load here.';
}
async function init() {
  await loadLocations();
  const d = await lget(['settings']);
  settings = { ...DEFAULTS, ...(d.settings || {}) };
  const t = new Date().toISOString().slice(0, 10);
  $('from').min = t; $('to').min = t; $('from').value = t; $('to').value = t;
  fill(); renderLogs();
  document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', renderHint));
  $('rangeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('to').value < $('from').value) { alert('"To" cannot be before "From".'); return; }
    settings.ranges.push({ id: Date.now(), facilityId: $('facility').value, from: $('from').value, to: $('to').value });
    renderRanges();
  });
  $('save').onclick = async () => {
    collect();
    await lset({ settings });
    $('saved').hidden = false; setTimeout(() => ($('saved').hidden = true), 1800);
  };
  $('testPhone').onclick = async () => {
    collect(); await lset({ settings });
    $('phoneResult').textContent = 'Sending...';
    chrome.runtime.sendMessage({ type: 'testPhone' }, (r) => { $('phoneResult').textContent = r && r.results ? r.results.join('; ') : 'No response'; });
  };
  $('resetBooked').onclick = async () => { const d2 = await lget(['state']); await lset({ state: { ...(d2.state || {}), booked: null, pending: null } }); renderLogs(); };
  $('clearLogs').onclick = async () => { await lset({ logs: [] }); renderLogs(); };
  $('exportLogs').onclick = async () => {
    const d2 = await lget(['logs']);
    const url = URL.createObjectURL(new Blob([JSON.stringify(d2.logs || [], null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `visa-watcher-logs-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    URL.revokeObjectURL(url);
  };
  setInterval(renderLogs, 3000);
}
init();
