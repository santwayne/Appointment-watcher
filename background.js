// Notifications only. All site logic lives in content.js.
const lastPhone = {};
// Phone alerts: Telegram bot and/or an https webhook (for WhatsApp/SMS via Twilio, Make, n8n, etc.).
async function sendPhone(title, message, force) {
  const d = await chrome.storage.local.get(['settings']);
  const s = d.settings || {};
  const text = `${s.clientLabel ? '[' + s.clientLabel + '] ' : ''}${title}: ${message}`.slice(0, 500);
  if (!force && Date.now() - (lastPhone[text] || 0) < 5 * 60 * 1000) return { skipped: true };
  lastPhone[text] = Date.now();
  const results = [];
  if (s.telegramToken && s.telegramChatId) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(s.telegramToken)}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: s.telegramChatId, text })
      });
      results.push('telegram: ' + (r.ok ? 'sent' : 'HTTP ' + r.status));
    } catch (e) { results.push('telegram: failed to connect'); }
  }
  if (s.webhookUrl) {
    try {
      const u = new URL(s.webhookUrl);
      if (u.protocol !== 'https:') throw new Error('https only');
      await fetch(u.href, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ title, message, label: s.clientLabel || '', text, ts: Date.now() }) });
      results.push('webhook: sent');
    } catch (e) { results.push('webhook: ' + (e.message === 'https only' ? 'must be https' : 'failed')); }
  }
  if (!results.length) results.push('no phone channel configured');
  return { results };
}

const lastSent = {};
async function handleReport(msg) {
  const d = await chrome.storage.local.get(['settings']);
  const s = d.settings || {};
  if (!s.dashboardUrl || !s.dashboardToken) return;
  let url;
  try { url = new URL('/api/report', s.dashboardUrl); } catch (e) { return; }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) return; // never send over plain http to a remote host
  const now = Date.now();
  if (msg.status === 'watching' && now - (lastSent.watching || 0) < 60000) return;
  lastSent[msg.status] = now;
  if (!s.clientId) { s.clientId = crypto.randomUUID(); await chrome.storage.local.set({ settings: s }); }
  const names = (await chrome.storage.local.get(['facilityNames', 'country'])) || {};
  const nm = (id) => (names.facilityNames && names.facilityNames[String(id)]) || '';
  const slot = msg.slot ? { facilityId: String(msg.slot.facilityId), facilityName: nm(msg.slot.facilityId), date: msg.slot.date, time: msg.slot.time } : null;
  const body = {
    clientId: s.clientId,
    label: s.clientLabel || 'Unnamed',
    status: msg.status,
    message: String(msg.message || '').slice(0, 300),
    slot,
    mode: s.mode,
    country: String(names.country || '').slice(0, 2),
    ranges: (s.ranges || []).map((r) => ({ facilityId: String(r.facilityId), facilityName: nm(r.facilityId), from: r.from, to: r.to })),
    ts: now
  };
  try {
    await fetch(url.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.dashboardToken },
      body: JSON.stringify(body)
    });
  } catch (e) { /* dashboard unreachable; ignore */ }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'report') handleReport(msg);
  if (msg && msg.type === 'testPhone') {
    sendPhone('Test alert', 'Visa Slot Watcher can reach this phone.', true).then(sendResponse);
    return true;
  }
  if (msg && msg.type === 'notify') {
    sendPhone(msg.title, msg.message, false);
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon.png',
      title: String(msg.title || 'Visa Slot Watcher').slice(0, 80),
      message: String(msg.message || '').slice(0, 300),
      priority: 2,
      requireInteraction: true
    });
  }
});

chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  const tabs = await chrome.tabs.query({ url: 'https://ais.usvisa-info.com/*' });
  if (tabs[0]) {
    chrome.tabs.update(tabs[0].id, { active: true });
    chrome.windows.update(tabs[0].windowId, { focused: true });
  }
});
