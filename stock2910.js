/* Solishtiruv 2.0: read-only 1C 2910 snapshot intake; no credentials or network uploads. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.Stock2910=api;
})(typeof globalThis==='undefined'?window:globalThis,function(){
 'use strict';
 const KEY='stock2910:state:v1', MAX_ROWS=100000, MAX_EXPANDED=250000;
 const fail=(v,m)=>{if(!v)throw Error(m)};
 const norm=v=>String(v??'').trim().toLowerCase().replace(/\s+/g,' ');
 const guid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const baseRE=/^(?:baza|ishonch)\d{1,4}$/;
 const validInn=v=>typeof v==='string'&&/^\d{9}$/.test(v);
 const fixed=(n,p)=>{fail(typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<9e12,'Miqdor yoki summa xato');const s=n.toFixed(p);fail(Number(s)===n,'Kasr aniqligi mos emas');return BigInt(s.replace('.',''))};
 const asNumber=(n,p)=>{const v=Number(n)/10**p;fail(fixed(v,p)===n,'Son aniqligi yo‘qolishi mumkin');return v};
 const fmt=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:6});
 function moment(a,liveApi=false){
  fail(typeof a==='string'&&/^\d{14}$/.test(a),'Eksport sanasi xato');
  const iso=a.slice(0,4)+'-'+a.slice(4,6)+'-'+a.slice(6,8)+'T'+a.slice(8,10)+':'+a.slice(10,12)+':'+a.slice(12);
  const ms=Date.parse(iso+'+05:00');
  fail(Number.isFinite(ms)&&new Date(ms+18000000).toISOString().slice(0,19)===iso&&(liveApi||ms<=Date.now()+300000),'Kompyuter yoki eksport sanasini tekshiring');
  return {ms,label:iso.replace('T',' ')};
 }
 function parse(raw,expected='',fresh=false,source='file'){
  fail(typeof raw==='string'&&raw.length<32000000,'Eksport hajmi mos emas');
  const d=JSON.parse(raw.replace(/^\uFEFF/,''));
  fail(d.version===6&&d.account==='2910'&&d.verifiedMarks===false,'2910 V6 qoldig‘i talab qilinadi');
  const base=String(d.base??expected).toLowerCase();
  fail(baseRE.test(base)&&(!expected||base===expected),'Baza nomi mos emas');
  if(fresh)fail(d.base===base,'Eksportda baza identifikatori yo‘q');
  const liveApi=fresh&&source==='api', receivedAt=liveApi?Date.now():null;
  const when=moment(d.at,liveApi);
  // Live API requests are freshly fetched without cache. Preserve the server's
  // time while allowing a different clock in the 1C session; never relax file imports.
  if(liveApi)fail(Math.abs(receivedAt-when.ms)<=86400000,'1C eksport sanasi 24 soatdan ortiq farq qiladi');
  else if(fresh)fail(Date.now()-when.ms<=1800000,'Eksport 30 daqiqadan eski');
  fail(Array.isArray(d.controls)&&d.controls.length>0&&d.controls.length<=1000&&Array.isArray(d.rows)&&d.rows.length<=MAX_ROWS,'Eksport tuzilishi mos emas');
  const controls=new Map(),groups=new Map(),seen=new Set();
  let allQty=0n,allAmount=0n,expanded=0;
  for(const c of d.controls){
   fail(validInn(c.inn)&&!controls.has(c.inn),'STIR yo‘q yoki takrorlangan');
   const q=fixed(c.qty,6),a=fixed(c.amount,2);
   controls.set(c.inn,{inn:c.inn,company:String(c.company??'').trim(),qty:q,amount:a,q:0n,a:0n});
   allQty+=q;allAmount+=a;
  }
  for(const r of d.rows){
   const c=controls.get(r.inn);
   fail(c&&typeof r.company==='string'&&r.company.trim()&&typeof r.item==='string'&&r.item.trim(),'Korxona yoki mahsulot yo‘q');
   if(c.company)fail(norm(c.company)===norm(r.company),'Bitta STIRda korxona nomlari farqli');
   else c.company=r.company.trim();
   fail(typeof r.sku==='string'&&guid.test(r.sku)&&['storeId','unitId'].every(k=>typeof r[k]==='string'&&(!r[k]||guid.test(r[k]))),'Mahsulot, ombor yoki bo‘lim identifikatori xato');
   const sku=r.sku.toLowerCase(),rowkey=[r.inn,sku,r.storeId.toLowerCase(),r.unitId.toLowerCase()].join('|');
   fail(!seen.has(rowkey),'Qoldiq satri takrorlangan');seen.add(rowkey);
   fail(typeof r.mxik==='string'&&(!r.mxik||/^\d{17}$/.test(r.mxik))&&Array.isArray(r.barcodes)&&r.barcodes.every(b=>typeof b==='string'&&b.length<=128)&&Array.isArray(r.marks)&&r.marks.length===0,'MXIK, shtrix-kod yoki markirovka formati xato');
   const qty=fixed(r.qty,6),amount=fixed(r.amount,2);c.q+=qty;c.a+=amount;
   // Different warehouse/department rows for the same reference are summed once.
   const k=r.inn+'|'+sku;
   const g=groups.get(k)??{inn:r.inn,item:r.item.trim(),mxik:r.mxik,company:c.company,qty:0n,amount:0n,barcodes:new Set()};
   fail(norm(g.item)===norm(r.item)&&g.mxik===r.mxik,'Bitta SKUda nomenklatura tafovuti');
   g.qty+=qty;g.amount+=amount;
   for(const b of r.barcodes)if(b.trim())g.barcodes.add(b.trim());
   groups.set(k,g);
  }
  const orgs=[];
  for(const c of controls.values()){
   fail(c.q===c.qty&&c.a===c.amount,'Nazorat jami mos emas: '+c.inn);
   fail(c.company,'Qoldig‘i bo‘sh korxonaning nomi ko‘rsatilmagan');
   orgs.push({inn:c.inn,company:c.company,qty:asNumber(c.qty,6),amount:asNumber(c.amount,2)});
  }
  const rows=[];let missing=0;
  for(const [,g] of [...groups.entries()].sort(([a],[b])=>a.localeCompare(b))){
   if(g.qty===0n&&g.amount===0n)continue;
   fail(g.qty!==0n,'Miqdorsiz summa bor');
   const qty=asNumber(g.qty,6),amount=asNumber(g.amount,2);
   const b=g.barcodes.size===1?[...g.barcodes][0]:'';
   if(!b||!g.mxik)missing++;
   expanded+=Number.isSafeInteger(qty)&&qty>1?qty:1;
   fail(expanded<=MAX_EXPANDED,'Qoldiq juda katta: bir bazani alohida tekshiring');
   rows.push([g.company,g.inn,g.item,g.mxik,b,'','',qty,amount/qty,amount]);
  }
  fail(rows.length>0,'Bo‘sh qoldiq avtomatik almashtirilmaydi');
  return {base,at:d.at,ms:when.ms,date:when.label,receivedAt,orgs,rows,expanded,missing,qty:asNumber(allQty,6),amount:asNumber(allAmount,2)};
 }
 const rowInn=r=>String(r[1]??'').trim();
 const split=rows=>rows.flatMap(r=>{
  const n=r[7],total=r[9];
  if(!Number.isSafeInteger(n)||n<=1||String(r[5]||'').trim()||String(r[6]||'').trim())return [r];
  fail(n<=MAX_EXPANDED,'Mahalliy qoldiq hajmi mos emas');
  return Array.from({length:n},(_,i)=>{const c=r.slice();c[7]=1;c[9]=i===n-1?total-total/n*(n-1):total/n;return c});
 });
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 function sameRows(old,signature){try{const prev=JSON.parse(signature);return eq(old,prev)||eq(old,split(prev))}catch{return false}}
 function plan(all,state,batch,auto=false){
  fail(Array.isArray(all)&&all.every(r=>Array.isArray(r)&&r.length>=10),'Saytdagi qoldiq formati o‘zgargan');
  fail(Array.isArray(batch)&&batch.length>0,'Yangilanadigan baza yo‘q');
  const sources={...(state?.sources||{})},previous={...sources},bases=new Set(),inns=new Map(),names=new Map();
  let expansion=0;
  for(const x of batch){
   fail(!bases.has(x.base),'Baza takrorlangan');bases.add(x.base);
   expansion+=x.expanded;fail(expansion<=MAX_EXPANDED,'Bir yangilashda qoldiq hajmi juda katta; bazalarni alohida tanlang');
   const p=sources[x.base], own=new Set(x.orgs.map(o=>o.inn));
   for(const o of x.orgs){
    fail(!inns.has(o.inn),'Bitta STIR ikki bazada bor: '+o.inn);
    fail(!names.has(norm(o.company))||names.get(norm(o.company))===o.inn,'Korxona nomi bir xil, STIR farqli');
    inns.set(o.inn,x.base);names.set(norm(o.company),o.inn);
    for(const [b,s] of Object.entries(sources))if(b!==x.base)fail(!s.orgs.some(a=>a.inn===o.inn),'STIR avval boshqa bazaga bog‘langan: '+o.inn);
   }
   if(p){
    fail(eq([...p.orgs.map(o=>o.inn)].sort(),[...own].sort()),'Baza tashkilotlari o‘zgargan. Avval bog‘lanishni tekshiring');
    fail(x.at>=p.at,'Eski eksport rad etildi: '+x.base);
    if(x.at===p.at)fail(eq(x.rows,JSON.parse(p.signature)),'Bir vaqtdagi eksportlar farqli');
   }
   if(auto){
    fail(p&&x.at>p.at,'Avto uchun yangi eksport kerak: '+x.base);
    fail(sameRows(all.filter(r=>own.has(rowInn(r))),p.signature),'Mahalliy qoldiq tahrirlangan: '+x.base);
   }
   sources[x.base]={at:x.at,receivedAt:x.receivedAt??null,orgs:x.orgs,count:x.rows.length,qty:x.qty,amount:x.amount,missing:x.missing,signature:JSON.stringify(x.rows)};
  }
  const old=all.filter(r=>inns.has(rowInn(r))),others=all.filter(r=>!inns.has(rowInn(r)));
  for(const r of others)fail(!names.has(norm(r[0])),'Saqlangan korxona nomi/STIR ziddiyati');
  const incoming=batch.flatMap(x=>x.rows);
  return {rows:others.concat(incoming),state:{sources,backup:{prev:previous,rows:old,inns:[...inns.keys()],signature:JSON.stringify(incoming)}}};
 }
 function rollback(all,state){
  const b=state?.backup;fail(b&&Array.isArray(b.rows),'Tiklash uchun zaxira yo‘q');
  const ids=new Set(b.inns); const own=all.filter(r=>ids.has(rowInn(r)));
  fail(sameRows(own,b.signature),'Qoldiq keyin tahrirlangan. Qo‘lda tekshirmasdan tiklanmaydi');
  return {rows:all.filter(r=>!ids.has(rowInn(r))).concat(b.rows),state:{sources:b.prev}};
 }
 function readState(dbOpen){
  return dbOpen().then(db=>new Promise((resolve,reject)=>{
   const tx=db.transaction('data','readonly'),req=tx.objectStore('data').get(KEY);
   req.onsuccess=()=>resolve(req.result??{sources:{}});req.onerror=()=>reject(req.error);
   tx.oncomplete=tx.onabort=()=>db.close();
  }));
 }
 function apply(dbOpen,batch,auto=false,undo=false){
  return dbOpen().then(db=>new Promise((resolve,reject)=>{
   const tx=db.transaction('data','readwrite'),s=tx.objectStore('data'),r=s.get('rows'),legacy=s.get('stock13:state'),m=s.get(KEY);
   let err,out;
   tx.onabort=()=>{db.close();reject(err||tx.error||Error('Qoldiq saqlanmadi'))};
   tx.oncomplete=()=>{db.close();resolve(out)};
   m.onsuccess=()=>{try{
    if(!undo&&legacy.result&&!m.result){
     const old=JSON.parse(legacy.result.signature),ids=new Set(old.map(rowInn));
     for(const x of batch)if(x.orgs.some(o=>ids.has(o.inn)))fail(x.at>=legacy.result.at,'Avvalgi importdan eski eksport rad etildi');
    }
    const n=undo?rollback(r.result??[],m.result):plan(r.result??[],m.result,batch,auto);
    s.put(n.rows,'rows');s.put(n.state,KEY);out=n.state;
   }catch(e){err=e;tx.abort()}};
  }));
 }
 const page=()=>`<section class="panel" id="stock2910" style="max-width:1150px">
 <style>#stock2910 h3{margin:0 0 4px;font-size:22px}#stock2910 .s2910-head,#stock2910 .s2910-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}#stock2910 .s2910-actions{justify-content:flex-start;margin:15px 0}#stock2910 select{max-width:100%;min-width:220px}#stock2910 table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}#stock2910 td,#stock2910 th{padding:11px 8px;text-align:left;border-bottom:1px solid var(--app-border)}#stock2910 td.num,#stock2910 th.num{text-align:right;white-space:nowrap}#stock2910 .s2910-info{margin:16px 0;padding:14px;border:1px solid var(--app-border);border-radius:10px}#stock2910 .s2910-table{overflow-x:auto}#stock2910 [hidden]{display:none!important}#stock2910 .muted{font-size:13px}</style>
 <div class="s2910-head"><div><h3>1C qoldiqlarini yangilash</h3><small class="muted">2910 · Joriy qoldiq</small></div><button class="secondary" type="button" data-id="check">Ulanishni tekshirish</button></div>
 <div class="s2910-actions"><label for="s2910-base">Baza:</label><select id="s2910-base" data-id="base"><option value="">Barcha sozlangan bazalar</option></select><button class="primary" type="button" data-id="refresh" disabled>↻ Qoldiqni yangilash</button><button class="secondary" type="button" data-id="auto" disabled>Avto yoqish</button></div>
 <div class="s2910-info" role="status" data-id="status">Ulanish tekshirilmoqda…</div>
 <div data-id="preview" hidden><h4>Yuklashdan oldingi nazorat</h4><div class="s2910-table" data-id="newrows"></div><div class="s2910-actions"><button class="primary" data-id="confirm" type="button">Tasdiqlash va yuklash</button><button class="secondary" data-id="cancel" type="button">Bekor qilish</button></div></div>
 <h4>Oxirgi muvaffaqiyatli yuklashlar</h4><div class="s2910-table" data-id="records"></div>
 <div class="s2910-actions"><button class="secondary" data-id="open" type="button">1C qoldig‘ini ochish</button><button class="secondary" data-id="filebtn" type="button">JSON zaxira orqali yuklash</button><input data-id="file" type="file" accept=".json" multiple hidden><button class="secondary" data-id="undo" type="button" disabled>Oxirgi yuklashni tiklash</button></div>
 <p class="muted">Faqat tanlangan bazalarning STIRlari almashtiriladi. Shtrix-kodlar va seriyalar ham yangi eksportga mos yangilanadi. Markirovka olinmaydi. Ma’lumot joriy Chrome profilida saqlanadi.</p></section>`;
 function tabRequest(op,args={},timeout=105000){
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
   const listener=e=>{if(e.source!==window||e.origin!==location.origin||e.data?.channel!=='stock2910:response'||e.data.id!==id)return;
    cleanup();e.data.error?reject(Error(e.data.error)):resolve(e.data.result)};
   const timer=setTimeout(()=>{cleanup();reject(Error('Kengaytma javob bermadi. Solishtiruv 2910 kengaytmasini o‘rnating yoki sahifani yangilang'))},timeout);
   function cleanup(){clearTimeout(timer);window.removeEventListener('message',listener)}
   window.addEventListener('message',listener);window.postMessage({channel:'stock2910:request',id,op,...args},location.origin);
  });
 }
 function table(container,data,preview=false){
  container.replaceChildren();
  if(!data.length){const p=document.createElement('p');p.textContent='Hali qoldiq yuklanmagan.';container.append(p);return}
  const t=document.createElement('table'),head=t.createTHead().insertRow();
  ['Baza','Korxona / STIR','Eksport vaqti','SKU','Miqdor','Summa, so‘m'].forEach((v,i)=>{const c=document.createElement('th');c.textContent=v;if(i>=3)c.className='num';head.append(c)});
  const body=t.createTBody();
  for(const x of data){
   const row=body.insertRow(),values=[x.base,x.orgs.map(o=>o.company+' · '+o.inn).join(' / '),moment(x.at,!!x.receivedAt).label+(x.receivedAt?' / olindi: '+new Date(x.receivedAt).toLocaleTimeString('uz-UZ',{timeZone:'Asia/Tashkent',hour:'2-digit',minute:'2-digit',second:'2-digit'}):''),x.count??x.rows.length,fmt(x.qty),fmt(x.amount)];
   values.forEach((v,i)=>{const cell=row.insertCell();cell.textContent=v;if(i>=3)cell.className='num'});
  }
  container.append(t);
 }
 function bind(root,dbOpen,openPage){
  const el=id=>root.querySelector('[data-id="'+id+'"]'),status=s=>{el('status').textContent=s};
  let tabs=[],pending=null,busy=false,autoBases=[],timer=null,fromWeb=false,epoch=0;
  const connected=()=>root.isConnected;
  function stop(clear=false){epoch++;clearInterval(timer);timer=null;if(clear){autoBases=[];el('auto').disabled=true}el('auto').textContent='Avto yoqish'}
  function sync(){el('refresh').disabled=busy||!tabs.some(t=>!t.duplicate);el('check').disabled=busy;el('base').disabled=busy;el('filebtn').disabled=busy;el('confirm').disabled=busy}
  async function records(){const state=await readState(dbOpen);if(!connected())return;table(el('records'),Object.entries(state.sources).map(([base,s])=>({base,...s})));el('undo').disabled=!state.backup||busy}
  async function list(){
   const old=el('base').value;
   tabs=await tabRequest('list',{},2000);fail(Array.isArray(tabs),'Kengaytma javobi mos emas');
   el('base').replaceChildren(new Option('Barcha sozlangan bazalar',''));
   for(const b of tabs){const o=new Option(b.base+(b.duplicate?' (ikkita oyna)':''),b.base);o.disabled=!!b.duplicate;el('base').add(o)}
   if(tabs.some(b=>b.base===old&&!b.duplicate))el('base').value=old;
   sync();
  }
  async function check(){
   try{await list();status(tabs.some(t=>t.mode==='api')?tabs.length+' ta API bazasi sozlangan. Qoldiqni yangilash tugmasini bosing.':(tabs.length?tabs.length+' ta 1C baza oynasi topildi. 3.0 API kengaytmasi orqali hisobot ochmasdan ishlashingiz mumkin.':'Solishtiruv 2910 API kengaytmasini sozlang.'))}
   catch(e){tabs=[];sync();status(e.message+'. JSON zaxira importi mavjud.')}
   await records().catch(e=>status(e.message));
  }
  async function capture(isAuto=false){
   if(busy||!connected())return;
   busy=true;sync();pending=null;el('preview').hidden=true;const run=epoch;
   try{
    const ids=isAuto?autoBases.slice():(el('base').value?[el('base').value]:tabs.map(t=>t.base));
    fail(ids.length,'1C bazasi tanlanmagan');fail(!tabs.some(t=>ids.includes(t.base)&&t.duplicate),'Bir baza ikki tabda ochilgan');
    const batch=[];
    for(let i=0;i<ids.length;i++){
     fail(connected()&&epoch===run,'Yangilash to‘xtatildi');status('1C qoldig‘i olinmoqda: '+ids[i]+' ('+(i+1)+'/'+ids.length+')');
     const raw=await tabRequest('capture',{base:ids[i]});
     batch.push(parse(raw,ids[i],true,tabs.some(t=>t.base===ids[i]&&t.mode==='api')?'api':'web'));
    }
    fail(connected()&&epoch===run,'Yangilash to‘xtatildi');
    if(isAuto){await apply(dbOpen,batch,true);status('Avtomatik yangilandi: '+ids.join(', '));await records()}
    else{pending=batch;fromWeb=true;table(el('newrows'),pending,true);el('preview').hidden=false;status('Nazorat jami mos. 2910 ОСВ bilan tekshirib, yuklashni tasdiqlang.')}
   }catch(e){stop();if(connected())status('Yuklanmadi: '+e.message)}
   finally{busy=false;if(connected())sync()}
  }
  el('check').onclick=check;
  el('refresh').onclick=()=>{stop(true);capture()};
  el('confirm').onclick=async()=>{
   if(busy||!pending)return;
   if(!confirm('Tanlangan STIRlarning avvalgi qoldig‘i, shtrix-kodlari va seriyalari almashtiriladi. Nazorat jami 2910 bilan mosmi?'))return;
   busy=true;sync();try{const batch=pending;await apply(dbOpen,batch);pending=null;el('preview').hidden=true;status('Qoldiq yuklandi: '+batch.map(x=>x.base).join(', '));el('auto').disabled=!fromWeb;autoBases=fromWeb?batch.map(x=>x.base):[];await records()}
   catch(e){status('Yuklanmadi: '+e.message)}finally{busy=false;sync();await records().catch(()=>{})}
  };
  el('auto').onclick=()=>{
   if(timer){stop();status('Avto to‘xtatildi');return}
   if(!autoBases.length){status('Avval qoldiqni yuklang');return}
   if(!confirm('Solishtiruv ochiq turganda shu bazalar har 15 daqiqada yangilansinmi?'))return;
   timer=setInterval(()=>{if(!connected()){stop();return}capture(true)},900000);el('auto').textContent='Avto to‘xtatish';status('15 daqiqalik avtomatik kuzatuv yoqildi');
  };
  el('cancel').onclick=()=>{pending=null;el('preview').hidden=true;status('Yuklash bekor qilindi')};
  el('filebtn').onclick=()=>{stop(true);el('file').value='';el('file').click()};
  el('file').onchange=async()=>{
   if(busy)return;busy=true;sync();pending=null;el('preview').hidden=true;
   try{
    const files=[...el('file').files];fail(files.length>0,'Fayl tanlanmagan');const batch=[];
    for(const f of files){fail(f.size<32000000,'Fayl juda katta');const raw=await f.text(),d=JSON.parse(raw.replace(/^\uFEFF/,''));const base=d.base||String(prompt('Eski V6.1 fayli qaysi 1C bazasidan olingan? Baza nomi (masalan, baza13):')||'').trim().toLowerCase();batch.push(parse(raw,base,false))}
    pending=batch;fromWeb=false;table(el('newrows'),pending,true);el('preview').hidden=false;status('Fayl sanasi, bazasi va nazorat jamini tekshiring. Eski qoldiq joriy qoldiq emas.');
   }catch(e){status('Fayl yuklanmadi: '+e.message)}finally{busy=false;sync()}
  };
  el('undo').onclick=async()=>{if(busy||!confirm('Oxirgi yuklashdan avvalgi qoldiqni tiklaysizmi?'))return;stop(true);busy=true;sync();try{await apply(dbOpen,null,false,true);status('Avvalgi qoldiq tiklandi');await records()}catch(e){status(e.message)}finally{busy=false;sync();await records().catch(()=>{})}};
  el('open').onclick=()=>{stop(true);openPage()};
  check();
  return ()=>stop(true);
 }
 return {parse,plan,rollback,apply,page,bind,KEY,split};
});
