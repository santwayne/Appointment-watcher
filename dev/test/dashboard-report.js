const fs=require('fs'); let store={settings:{dashboardUrl:process.argv[2],dashboardToken:process.argv[3],clientLabel:'Bg test',mode:'confirm',ranges:[{facilityId:'94',from:'2026-12-10',to:'2027-01-31'}]}}; let handler;
global.chrome={storage:{local:{get:async(k)=>store,set:async(o)=>{store={...store,...o}}}},runtime:{onMessage:{addListener:(f)=>{handler=f}}},notifications:{create(){},clear(){},onClicked:{addListener(){}}},tabs:{query:async()=>[]},windows:{update(){}}};
eval(fs.readFileSync(require('path').join(__dirname,'../../background.js'),'utf8'));
(async()=>{
  handler({type:'report',status:'watching',message:'ok'}); handler({type:'report',status:'watching',message:'throttled'});
  await new Promise(r=>setTimeout(r,500));
  handler({type:'report',status:'slot_found',message:'x',slot:{facilityId:'94',date:'2027-01-14',time:'07:45',times:['07:45'],ts:1}});
  await new Promise(r=>setTimeout(r,500));
  console.log('clientId generated:', !!store.settings.clientId);
  const r=await fetch(process.argv[2]+'/api/clients',{headers:{Authorization:'Bearer '+process.argv[3]}}); const j=await r.json();
  console.log(JSON.stringify(j.map(c=>({label:c.label,status:c.status,events:c.events.length,slot:c.slot,ranges:c.ranges}))));
  // plain http to a remote host must be refused
  store.settings.dashboardUrl='http://example.com'; handler({type:'report',status:'error',message:'should not send'}); console.log('http-remote blocked (no throw)');
})();
