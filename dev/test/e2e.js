const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
let html = fs.readFileSync(path.join(__dirname, '../captures/appointment_page.redacted.html'), 'utf8');
if (process.env.FAKESEL) { html = html.replace(/(<select[^>]*id="appointments_consulate_appointment_facility_id"[^>]*>)[\s\S]*?<\/select>/, `$1<option value=""></option>${process.env.FAKESEL}</select>`); }
const id = html.match(/schedule\/(\d+)\/appointment"/)[1];
const content = fs.readFileSync(path.join(__dirname, '../../content.js'), 'utf8');
const future = (n) => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10); };
const slotDate = future(40);
const stub = `
(() => {
  const KEY='__stub_store';
  const read=()=>JSON.parse(localStorage.getItem(KEY)||'{}');
  window.chrome={storage:{local:{
    get:(k,cb)=>{const s=read();const o={};(Array.isArray(k)?k:[k]).forEach(x=>{if(x in s)o[x]=s[x]});cb(o)},
    set:(o,cb)=>{localStorage.setItem(KEY,JSON.stringify({...read(),...o}));cb&&cb()}}},
    runtime:{sendMessage:(m)=>{const a=JSON.parse(localStorage.getItem('__notes')||'[]');a.push(m);localStorage.setItem('__notes',JSON.stringify(a))}}};
  if(!localStorage.getItem(KEY)) localStorage.setItem(KEY, JSON.stringify({settings:{enabled:${process.env.MODE!=='groupsparse'},mode:'${({skip:'confirm',confirm:'confirm',groupsparse:'alert'})[process.env.MODE]||process.env.MODE||'book'}',ranges:[{id:1,facilityId:'94',from:'${future(1)}',to:'${future(120)}'}],minSec:75,maxSec:150,onlyEarlier:${process.env.ONLYEARLIER==='1'},currentDate:'${process.env.CURRENT||''}'}}));
  document.addEventListener('DOMContentLoaded',()=>{ ${JSON.stringify(content)} && (0,eval)(${JSON.stringify(content)}); });
})();`;
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' });
  await ctx.addInitScript(stub);
  const p = await ctx.newPage();
  const seen = []; p.on('request', r => { if (r.isNavigationRequest()) console.log('NAV', r.method(), r.url().replace(/\d{6,}/g,'<ID>')); });
  p.on('console', m => { if (m.type()==='error') seen.push('console.error '+m.text().slice(0,150)); });
  p.on('pageerror', e => seen.push('pageerror ' + e.message.slice(0,200)));
  let posted = null;
  await ctx.route(new RegExp(`/schedule/${id}/appointment(/days/.*|/times/.*)?(\\?.*)?$`), async (route) => {
    const req = route.request(); const u = req.url();
    if (req.method() === 'POST') { posted = req.postData(); return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><script>location.replace("/en-ca/niv/groups/99999999")</script></body></html>' }); }
    if (/\/days\/94\.json/.test(u)) return route.fulfill({ json: [{ date: slotDate, business_day: true }] });
    if (/\/times\/94\.json/.test(u)) return route.fulfill({ json: { available_times: ['07:45', '08:00'], business_times: [] } });
    return route.fulfill({ status: 200, contentType: 'text/html', body: html });
  });
  await ctx.route(/\/niv\/groups\/\d+$/, r => r.fulfill({ status: 200, contentType: 'text/html', body: process.env.GROUPS_TEXT ? `<html><head><meta charset="utf-8"></head><body>${process.env.GROUPS_TEXT}</body></html>` :
    `<html><body><div class="ready_to_schedule"></div>Consular Appointment: ${new Date(slotDate+'T00:00:00').getDate()} ${new Date(slotDate+'T00:00:00').toLocaleString('en-US',{month:'long'})}, ${slotDate.slice(0,4)}, 07:45 Toronto local time</body></html>` }));
  await p.goto(process.env.MODE === 'groupsparse' ? 'https://ais.usvisa-info.com/en-ca/niv/groups/99999999' : `https://ais.usvisa-info.com/${process.env.LOCALE || 'en-ca'}/niv/schedule/${id}/appointment`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('vsw-status'), null, { timeout: 15000 });
  const start = Date.now();
  const budget = process.env.MODE === 'groupsparse' ? 3000 : (process.env.ONLYEARLIER === '1' ? 22000 : 70000);
  while (Date.now() - start < budget) {
    const url = p.url();
    if (/groups\//.test(url)) break;
    if (/^(confirm|skip)$/.test(process.env.MODE || '')) {
      const clicked = await p.evaluate((want) => {
        const d = document.getElementById('vsw-dialog'); if (!d) return false;
        const b = [...d.querySelectorAll('button')].find(x => x.textContent === want); if (!b) return false; b.click(); return true;
      }, process.env.MODE === 'confirm' ? 'Book it' : 'Skip');
      if (clicked) { console.log('DIALOG clicked', process.env.MODE); if (process.env.MODE === 'skip') { await new Promise(r => setTimeout(r, 2000)); break; } }
    }
    if ((process.env.MODE === 'alert' || process.env.MODE === 'groupsparse') && (await p.evaluate(() => localStorage.getItem('__notes')))) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  await new Promise(r => setTimeout(r, 2500));
  const store = await p.evaluate(() => JSON.parse(localStorage.getItem('__stub_store') || '{}'));
  console.log('URL:', p.url().replace(/\d{6,}/g, '<ID>'));
  console.log('POST body had date/time:', posted ? /date%5D=/.test(posted) + ' ' + decodeURIComponent(posted).match(/\[date\]=([^&]*)/)?.[1] + ' ' + decodeURIComponent(posted).match(/\[time\]=([^&]*)/)?.[1] : 'NO POST');
  console.log('state:', JSON.stringify(store.state)); console.log('facilityNames:', JSON.stringify(store.facilityNames), 'country:', store.country);
  console.log('logs:', (store.logs || []).map(l => l.type + ': ' + l.message).reverse().join('\n      '));
  console.log('messages:', JSON.parse(await p.evaluate(() => localStorage.getItem('__notes') || '[]')).map(m => m.type + ':' + (m.status || m.title)).join(', '));
  console.log('panel:', await p.evaluate(() => document.getElementById('vsw-status') && document.getElementById('vsw-status').textContent)); console.log('errors:', seen.slice(0, 5));
  await b.close();
})().catch(e => { console.error('TEST ERR', e.message); process.exit(1); });
