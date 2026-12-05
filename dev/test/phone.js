const fs=require('fs');
let store={settings:{clientLabel:'Client A',telegramToken:'123:ABC',telegramChatId:'555',webhookUrl:'https://hooks.example.com/x'}}; let handler; const calls=[];
global.chrome={storage:{local:{get:async()=>store,set:async(o)=>{store={...store,...o}}}},runtime:{onMessage:{addListener:(f)=>{handler=f}}},notifications:{create(){},clear(){},onClicked:{addListener(){}}},tabs:{query:async()=>[]},windows:{update(){}}};
global.fetch=async(url,opts)=>{calls.push({url,method:opts.method,mode:opts.mode,ct:opts.headers['Content-Type'],body:opts.body}); return {ok:true,status:200}};
eval(fs.readFileSync(require('path').join(__dirname,'../../background.js'),'utf8'));
const ask=(m)=>new Promise(r=>handler(m,{},r));
(async()=>{
  console.log('test result:', JSON.stringify(await ask({type:'testPhone'})));
  const tg=calls[0], wh=calls[1];
  console.log('telegram url ok:', tg.url==='https://api.telegram.org/bot123%3AABC/sendMessage', '| body:', tg.body);
  console.log('webhook: no-cors', wh.mode, wh.ct, '| payload has label+text:', /Client A/.test(wh.body));
  calls.length=0;
  handler({type:'notify',title:'Slot found',message:'2027-01-14 07:45 at Toronto'},{}); await new Promise(r=>setTimeout(r,200));
  const n1=calls.length; handler({type:'notify',title:'Slot found',message:'2027-01-14 07:45 at Toronto'},{}); await new Promise(r=>setTimeout(r,200));
  console.log('first notify sent calls:', n1, '| duplicate within 5 min adds:', calls.length-n1);
  store.settings.webhookUrl='http://insecure.example.com/x'; store.settings.telegramToken=''; calls.length=0;
  console.log('http webhook:', JSON.stringify(await ask({type:'testPhone'})), '| fetch calls:', calls.length);
  store.settings.webhookUrl=''; console.log('nothing configured:', JSON.stringify(await ask({type:'testPhone'})));
})();
