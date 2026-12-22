/* Solishtiruv 2.0: read-only 1C 2910 snapshot intake; no credentials or network uploads. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.Stock2910=api;
})(typeof globalThis==='undefined'?window:globalThis,function(){
 'use strict';
 const KEY='stock2910:state:v1', MAX_ROWS=100000, MAX_BATCH_ROWS=250000, MAX_EXPANDED=250000;
 const GROUP_KEY='stock2910:companyActivities:v3', LEGACY_GROUP_KEY='stock2910:companyActivities:v2';
 const GROUPS=Object.freeze({furniture:'Mebel',phone:'Smartfon',main:'Asosiy faoliyat',gold:'Tillo'});
 const ownGroup=k=>Object.prototype.hasOwnProperty.call(GROUPS,k);
 const groupLabel=k=>k==='all'?'Barcha korxonalar':ownGroup(k)?GROUPS[k]:'Biriktirilmagan';
 // A STIR identifies a legal entity independently of its database or store.
 // Only explicit, non-conflicting directory classifications are used.
 function directoryGroup(value){
  const t=String(value??'').normalize('NFKC').trim().toLowerCase().replace(/[–—]/g,'-').replace(/\s+/g,' ');
  const key=({
   'mebel':'furniture','mebel faoliyati':'furniture','мебель':'furniture','мебельная деятельность':'furniture',
   'smartfon':'phone','smartfonlar':'phone','smartfon faoliyati':'phone','telefon':'phone','telefonlar':'phone','mobil telefon':'phone','telefon faoliyati':'phone','смартфон':'phone','смартфоны':'phone','телефон':'phone','телефоны':'phone',
   'asosiy faoliyat':'main','asosiy':'main','umumiy':'main','ishonch baza - asosiy faoliyat':'main','основная деятельность':'main','общая деятельность':'main',
   'tillo':'gold','tilla':'gold','tillo faoliyati':'gold','tilla faoliyati':'gold','zargarlik':'gold','zargarlik faoliyati':'gold','золото':'gold','ювелирные изделия':'gold'
  })[t];return ownGroup(key)?key:'';
 }
 function cleanGroups(value){
  const map=Object.create(null);
  if(value&&typeof value==='object'&&!Array.isArray(value))for(const [inn,group] of Object.entries(value))if(validInn(inn)&&(group===''||ownGroup(group)))map[inn]=group;
  return map;
 }
 function readGroupOverrides(storage){
  try{
   const current=storage.getItem(GROUP_KEY);
   if(current!==null)return cleanGroups(JSON.parse(current));
   // Keep the old mapping in its original key for recovery. Only still-valid manual
   // categories migrate; removed Artel/Logistika categories are never guessed.
   return cleanGroups(JSON.parse(storage.getItem(LEGACY_GROUP_KEY)||'{}'));
  }catch{return Object.create(null)}
 }
 function directoryCompanies(records){
  const byInn=new Map();
  for(const r of Array.isArray(records)?records:[]){
   const inn=String(r?.inn??'').trim(),name=String(r?.company??'').trim();
   if(!validInn(inn)||!name)continue;
   const c=byInn.get(inn)||{inn,company:name,types:new Set(),groups:new Set()};
   const type=String(r.type??r.activityType??'').trim();
   if(type){c.types.add(type);c.groups.add(directoryGroup(type))}
   byInn.set(inn,c);
  }
  return [...byInn.values()].map(c=>({inn:c.inn,company:c.company,types:[...c.types],suggested:c.groups.size===1?[...c.groups][0]:'',conflict:c.groups.size>1}));
 }
 function companyCatalog(sources,dir){
  const firms=new Map((dir||[]).map(x=>[x.inn,{...x,bases:[]}]));
  for(const [base,src] of Object.entries(sources||{}))for(const o of src.orgs||[]){
   const entry=firms.get(o.inn)||{inn:o.inn,types:[],suggested:'',conflict:false,bases:[]};
   firms.set(o.inn,{...entry,company:o.company,bases:[...new Set([...entry.bases,base])]});
  }
  return [...firms.values()].sort((a,b)=>a.company.localeCompare(b.company)||a.inn.localeCompare(b.inn));
 }
 function effectiveGroups(overrides,dir){
  const map=Object.create(null);
  for(const c of dir||[])if(ownGroup(c.suggested))map[c.inn]=c.suggested;
  return Object.assign(map,cleanGroups(overrides));
 }
 function groupOf(map,inn){return ownGroup(map?.[inn])?map[inn]:''}
 function groupMatch(map,inn,scope){return scope==='all'||groupOf(map,inn)===scope}
 function groupBases(tabs,sources,map,scope){
  return tabs.filter(t=>scope==='all'||(sources[t.base]?(sources[t.base].orgs||[]).some(o=>groupMatch(map,o.inn,scope)):scope===''));
 }
 function companyRows(data,map,scope='all'){
  const out=[];
  for(const x of data){
   const rows=x.rows||JSON.parse(x.signature),counts=new Map();
   for(const r of rows)counts.set(rowInn(r),(counts.get(rowInn(r))||0)+1);
   for(const o of x.orgs)if(groupMatch(map,o.inn,scope))out.push({base:x.base,at:x.at,receivedAt:x.receivedAt,company:o.company,inn:o.inn,group:groupOf(map,o.inn),qty:o.qty,amount:o.amount,count:counts.get(o.inn)||0});
  }
  return out;
 }
 function productRows(data,map,scope='all'){
  const out=[];
  for(const x of data){
   const rows=x.rows||JSON.parse(x.signature);
   for(const r of rows){
    const inn=rowInn(r);if(!groupMatch(map,inn,scope))continue;
    out.push({base:x.base,inn,company:String(r[0]),group:groupOf(map,inn),item:String(r[2]),mxik:String(r[3]||''),barcode:String(r[4]||''),qty:r[7],amount:r[9],count:1});
   }
  }
  return out;
 }
 function productIssues(rows){
  let barcode=0,mxik=0,negative=0,amountOnly=0;
  for(const r of rows){if(!r.barcode)barcode++;if(!r.mxik)mxik++;if(r.qty<0||r.amount<0)negative++;if(r.qty===0&&r.amount!==0)amountOnly++}
  return {barcode,mxik,negative,amountOnly};
 }
 function filterProducts(rows,{query='',base='',inn='',quality='',order='amount'}={}){
  const q=norm(query);
  const test=r=>quality==='barcode'?!r.barcode:quality==='mxik'?!r.mxik:quality==='negative'?r.qty<0||r.amount<0:quality==='amountOnly'?r.qty===0&&r.amount!==0:true;
  return rows.filter(r=>(!base||r.base===base)&&(!inn||r.inn===inn)&&test(r)&&(!q||norm([r.item,r.mxik,r.barcode,r.company,r.inn].join(' ')).includes(q))).sort((a,b)=>(order==='name'?a.item.localeCompare(b.item):order==='qty'?b.qty-a.qty:b.amount-a.amount)||a.item.localeCompare(b.item)||a.inn.localeCompare(b.inn));
 }
 function groupSummary(tabs,sources,map,scope,dir=[]){
  const firms=companyCatalog(sources,dir).filter(c=>groupMatch(map,c.inn,scope));
  const bases=new Set(),loadedInns=new Set();let qty=0n,amount=0n;
  for(const [base,src] of Object.entries(sources))for(const o of src.orgs)if(groupMatch(map,o.inn,scope)){
   bases.add(base);loadedInns.add(o.inn);qty+=fixed(o.qty,6);amount+=fixed(o.amount,2);
  }
  return {bases:bases.size,configured:groupBases(tabs,sources,map,scope).length,loaded:loadedInns.size,orgs:firms.length,qty,amount};
 }
 function exactDisplay(n,p){
  const sign=n<0n?'−':'',v=n<0n?-n:n,scale=10n**BigInt(p);
  const rest=String(v%scale).padStart(p,'0').replace(/0+$/,'');
  return sign+(v/scale).toLocaleString('ru-RU')+(rest?','+rest:'');
 }
 const fail=(v,m)=>{if(!v)throw Error(m)};
 const norm=v=>String(v??'').trim().toLowerCase().replace(/\s+/g,' ');
 const guid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const baseRE=/^(?:(?:baza|ishonch)\d{1,4}|tas)$/;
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
   // 2910 may have cost corrections with zero quantity. Keep full monetary value for reconciliation.
   const qty=asNumber(g.qty,6),amount=asNumber(g.amount,2);
   const b=g.barcodes.size===1?[...g.barcodes][0]:'';
   if(!b||!g.mxik)missing++;
   expanded+=Number.isSafeInteger(qty)&&qty>1?qty:1;
   // Quantity is an accounting value, not a storage-row count. Preserve it as one SKU row.
   rows.push([g.company,g.inn,g.item,g.mxik,b,'','',qty,qty===0?0:amount/qty,amount]);
  }
  fail(rows.length>0,'Bo‘sh qoldiq avtomatik almashtirilmaydi');
  return {base,at:d.at,ms:when.ms,date:when.label,receivedAt,orgs,rows,expanded,missing,qty:asNumber(allQty,6),amount:asNumber(allAmount,2)};
 }
 const rowInn=r=>String(r[1]??'').trim();
 const split=rows=>{
  let projected=0;
  for(const r of rows){const n=r[7];projected+=Number.isSafeInteger(n)&&n>1&&!String(r[5]||'').trim()&&!String(r[6]||'').trim()?n:1;
   fail(projected<=MAX_EXPANDED,'Donalab ajratish hajmi juda katta');
  }
  return rows.flatMap(r=>{
  const n=r[7],total=r[9];
  if(!Number.isSafeInteger(n)||n<=1||String(r[5]||'').trim()||String(r[6]||'').trim())return [r];
  fail(n<=MAX_EXPANDED,'Mahalliy qoldiq hajmi mos emas');
  return Array.from({length:n},(_,i)=>{const c=r.slice();c[7]=1;c[9]=i===n-1?total-total/n*(n-1):total/n;return c});
 });
 };
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 function sameRows(old,signature){try{const prev=JSON.parse(signature);return eq(old,prev)||eq(old,split(prev))}catch{return false}}
 function plan(all,state,batch,auto=false){
  fail(Array.isArray(all)&&all.every(r=>Array.isArray(r)&&r.length>=10),'Saytdagi qoldiq formati o‘zgargan');
  fail(Array.isArray(batch)&&batch.length>0,'Yangilanadigan baza yo‘q');
  const sources={...(state?.sources||{})},previous={...sources},bases=new Set(),inns=new Map(),names=new Map();
  let incomingRows=0;
  for(const x of batch){
   fail(!bases.has(x.base),'Baza takrorlangan');bases.add(x.base);
   incomingRows+=x.rows.length;fail(incomingRows<=MAX_BATCH_ROWS,'Bir yangilashda mahsulot satrlari juda ko‘p; bazalarni alohida yuklang');
   const p=sources[x.base], own=new Set(x.orgs.map(o=>o.inn));
   for(const o of x.orgs){
    fail(!inns.has(o.inn),'Bitta STIR ikki bazada bor: '+o.inn);
    fail(!names.has(norm(o.company))||names.get(norm(o.company))===o.inn,'Korxona nomi bir xil, STIR farqli');
    inns.set(o.inn,x.base);names.set(norm(o.company),o.inn);
    for(const [b,s] of Object.entries(sources))if(b!==x.base)fail(!s.orgs.some(a=>a.inn===o.inn),'STIR avval boshqa bazaga bog‘langan: '+o.inn);
   }
   if(p){
    const oldInns=p.orgs.map(o=>o.inn);
    fail(oldInns.every(inn=>own.has(inn)),'Avvalgi korxona eksportdan yo‘qolgan. Bog‘lanishni tekshiring');
    if(auto)fail(oldInns.length===own.size,'Yangi korxona aniqlandi. Qo‘lda tekshirib yuklang');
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
 const page=()=>`<section class="panel" id="stock2910">
 <style>
 #stock2910 h3{margin:0 0 4px;font-size:20px}
 #stock2910 .s2910-head,#stock2910 .s2910-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
 #stock2910 .s2910-actions{justify-content:flex-start;margin:15px 0}
 #stock2910 .s2910-scope{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0}
 #stock2910 .s2910-scope button[aria-pressed="true"]{border-color:var(--app-accent);color:var(--app-accent);background:var(--app-soft)}
 #stock2910 select{max-width:100%;min-width:180px}
 #stock2910 table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
 #stock2910 td,#stock2910 th{padding:11px 8px;text-align:left;border-bottom:1px solid var(--app-border)}
 #stock2910 td.num,#stock2910 th.num{text-align:right;white-space:nowrap}
 #stock2910 .s2910-info{margin:12px 0;padding:14px;border:1px solid var(--app-border);border-radius:10px}
 #stock2910 .s2910-table{overflow-x:auto}
 #stock2910 .s2910-settings{border:1px solid var(--app-border);border-radius:9px;padding:12px;margin:14px 0}
 #stock2910 .s2910-settings summary{cursor:pointer;font-weight:600}
 #stock2910 [hidden]{display:none!important}#stock2910 .muted{font-size:13px}
 #stock2910{padding:22px!important}
 #stock2910 .s2910-head{align-items:flex-start;margin-bottom:16px;gap:16px}
 #stock2910 .s2910-head h3{font-size:23px;letter-spacing:-.5px;line-height:1.2}
 #stock2910 .s2910-section{border:1px solid var(--app-border);border-radius:12px;margin:16px 0;background:var(--app-surface);overflow:hidden}
 #stock2910 .s2910-section-head{padding:14px 16px;display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--app-border)}
 #stock2910 .s2910-section-head h4{font-size:16px;margin:0;color:var(--app-text)}
 #stock2910 .s2910-section-body{padding:12px 16px}
 #stock2910 .s2910-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0}
 #stock2910 .s2910-toolbar select,#stock2910 .s2910-toolbar input{min-width:130px;max-width:100%;padding:9px 10px;border:1px solid var(--app-border);border-radius:8px;background:var(--app-surface);color:var(--app-text);font:inherit}
 #stock2910 .s2910-toolbar input[type=search]{flex:1;min-width:210px}
 #stock2910 .s2910-toolbar button{white-space:nowrap}
 #stock2910 .s2910-info{padding:11px 13px;background:var(--app-soft);border-radius:8px;font-size:13px;margin:10px 0 0}
 #stock2910 .s2910-table:empty{min-height:48px}
 #stock2910 table{min-width:760px;font-size:13px;margin:0}
 #stock2910 th{font-size:11px;text-transform:none;letter-spacing:.15px;color:var(--app-muted);white-space:nowrap}
 #stock2910 td{vertical-align:middle;padding:12px 10px}
 #stock2910 tbody tr:hover td{background:var(--app-soft)}
 #stock2910 tfoot td{background:var(--app-accent-soft)!important;color:var(--app-text)!important;border-bottom:none}
 #stock2910 .s2910-company{display:block;font-weight:650;min-width:160px;max-width:340px;white-space:normal;overflow-wrap:anywhere}
 #stock2910 .s2910-sub{display:block;color:var(--app-muted);font-size:11px;margin-top:4px}
 #stock2910 .s2910-pill{display:inline-flex;align-items:center;font-size:11px;line-height:1.4;font-weight:600;border-radius:999px;padding:4px 9px;background:var(--app-soft);border:1px solid var(--app-border);color:var(--app-muted);white-space:normal}
 #stock2910 .s2910-pill.good{color:var(--app-accent);background:var(--app-accent-soft);border-color:var(--app-border)}
 #stock2910 .s2910-pill.bad{color:#b45309;background:#fff3df;border-color:#f3d3a3}
 #stock2910 .s2910-pager{padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;border-top:1px solid var(--app-border)}
 #stock2910 .s2910-pager button{padding:6px 12px}
 #stock2910 .s2910-viewtabs{display:flex;align-items:center;gap:4px;border-bottom:1px solid var(--app-border);padding:0 16px}
 #stock2910 .s2910-viewtabs button{border:0;border-radius:0;background:transparent!important;color:var(--app-muted)!important;box-shadow:none;padding:12px 14px;border-bottom:2px solid transparent;font-weight:600}
 #stock2910 .s2910-viewtabs button[aria-pressed="true"]{color:var(--app-accent)!important;border-bottom-color:var(--app-accent)}
 #stock2910 .s2910-dashboard-main{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:12px;margin:0 0 18px}
 #stock2910 .s2910-insight{border:1px solid var(--app-border);border-radius:12px;padding:15px;min-width:0}
 #stock2910 .s2910-insight h4{font-size:14px;margin:0 0 12px}
 #stock2910 .s2910-rank-row{margin:10px 0}
 #stock2910 .s2910-rank-label{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;font-size:12px}
 #stock2910 .s2910-rank-label span:first-child{overflow-wrap:anywhere;min-width:0}
 #stock2910 .s2910-rank-label strong{white-space:nowrap;font-variant-numeric:tabular-nums;font-size:11px}
 #stock2910 .s2910-rank-track{height:5px;background:var(--app-soft);border-radius:6px;margin-top:6px;overflow:hidden}
 #stock2910 .s2910-rank-fill{height:100%;background:var(--app-accent);border-radius:6px}
 #stock2910 .s2910-quality{display:grid;gap:8px}
 #stock2910 .s2910-quality button{display:flex;justify-content:space-between;align-items:center;text-align:left;gap:10px;background:var(--app-soft)!important;color:var(--app-text)!important;padding:10px 12px;font-size:12px;border:1px solid var(--app-border);box-shadow:none}
 #stock2910 .s2910-quality button:hover{border-color:var(--app-accent)}
 #stock2910 .s2910-quality button strong{font-size:17px;font-variant-numeric:tabular-nums}
 #stock2910 .s2910-company-link{border:0;background:transparent!important;color:var(--app-accent)!important;padding:0;text-align:left;white-space:normal;box-shadow:none;text-decoration:underline;text-underline-offset:3px;font:inherit}
 #stock2910 .s2910-base-name{font-size:13px;font-weight:700;display:block}
 #stock2910 .s2910-base-meta{display:block;font-size:11px;color:var(--app-muted);margin-top:5px;white-space:normal}
 #stock2910 .s2910-base-action{font-size:12px;padding:7px 12px;white-space:nowrap}
 #stock2910 .s2910-base-error{margin-top:6px;font-size:11px;max-width:280px;white-space:normal;overflow-wrap:anywhere}
 #stock2910 .s2910-base-error summary{cursor:pointer;color:#b45309;line-height:1.5}
 #stock2910 .s2910-base-error p{margin:6px 0;line-height:1.5;color:var(--app-muted)}
 #stock2910 .s2910-base-auto{display:flex;align-items:center;gap:7px;white-space:nowrap;font-size:12px}
 #stock2910 .s2910-settings{margin:12px 0;box-shadow:none}
 #stock2910 .s2910-workspace-tabs{display:flex;align-items:center;gap:5px;flex-wrap:wrap;border-bottom:1px solid var(--app-border);margin:0 0 14px}
 #stock2910 .s2910-workspace-tabs button{border:0;border-bottom:3px solid transparent;border-radius:7px 7px 0 0;box-shadow:none;padding:12px 16px;background:transparent!important;color:var(--app-muted)!important;font-weight:650}
 #stock2910 .s2910-workspace-tabs button[aria-pressed="true"]{border-bottom-color:var(--app-accent);color:var(--app-accent)!important;background:var(--app-accent-soft)!important}
 #stock2910 .s2910-gear{padding:8px 12px;display:inline-flex;align-items:center;gap:7px}
 #stock2910 .s2910-summary-line{display:block;color:var(--app-muted);font-size:12px;margin-top:5px;font-variant-numeric:tabular-nums}
 #stock2910 .s2910-settings-dialog{width:min(960px,calc(100vw - 32px));max-height:85vh;overflow:auto;padding:18px;border:1px solid var(--app-border);border-radius:14px;background:var(--app-surface);color:var(--app-text);box-shadow:0 16px 48px #0003}
 #stock2910 .s2910-settings-dialog::backdrop{background:#12282288}
 #stock2910 .s2910-settings-dialog h4{margin:0;font-size:16px}
 #stock2910 .s2910-settings-dialog .s2910-settings h4{margin:0 0 10px}
 #stock2910 .s2910-settings-dialog input[type=search]{width:100%;margin-bottom:10px}
 #stock2910 .s2910-settings-dialog .s2910-actions{margin:8px 0}
 #stock2910 .s2910-settings-dialog .s2910-table{max-height:48vh;overflow:auto}
 #stock2910 .s2910-empty{padding:24px;text-align:center;color:var(--app-muted)}
 @media(max-width:700px){#stock2910 .s2910-dashboard-main{grid-template-columns:1fr}#stock2910{padding:12px!important}#stock2910 select{min-width:0}#stock2910 .s2910-toolbar{width:100%}#stock2910 .s2910-toolbar select{flex:1}#stock2910 .s2910-section-head,#stock2910 .s2910-section-body{padding:12px}}
 
 </style>
 <div class="s2910-head"><div><h3 data-id="scope-label">Barcha korxonalar</h3><small class="muted">2910 hisob · Joriy qoldiq</small></div><div class="s2910-toolbar"><button class="secondary s2910-gear" data-id="settings-open" type="button" aria-label="1C integratsiya sozlamalari"><span aria-hidden="true">⚙</span> Sozlamalar</button></div></div>
 <div class="s2910-workspace-tabs" role="group" aria-label="1C integratsiya varaqlari"><button type="button" data-workspace-tab="stock" aria-pressed="true" aria-controls="s2910-stock-panel">Korxonalar qoldig‘i</button><button type="button" data-workspace-tab="load" aria-pressed="false" aria-controls="s2910-load-panel">1C dan qoldiq olish</button></div>
 <div class="s2910-scope"><button class="secondary" type="button" data-scope="all">Barcha korxonalar</button><button class="secondary" type="button" data-scope="">Biriktirilmagan <span data-id="unassigned-count"></span></button></div>
 <div id="s2910-stock-panel" data-id="stock-panel">
 <div class="s2910-section"><div class="s2910-section-head"><div><h4 data-id="detail-heading">Korxonalar qoldig‘i</h4><small class="muted" data-id="result-count">Yuklangan korxonalar</small><small class="s2910-summary-line" data-id="scope-totals"></small></div><button class="secondary" data-id="open" type="button">Tovarlar jadvali / Excel</button></div>
 <div class="s2910-viewtabs"><button type="button" data-view="companies" aria-pressed="true">Korxonalar</button><button type="button" data-view="products" aria-pressed="false">Tovarlar</button></div>
 <div class="s2910-section-body"><div class="s2910-toolbar"><input data-id="records-search" type="search" placeholder="Korxona nomi yoki STIR" aria-label="Qoldiqdan korxonani qidirish"><select data-id="records-base" aria-label="Baza bo‘yicha filtrlash"><option value="">Barcha bazalar</option></select><select data-id="records-sort" aria-label="Tartiblash"><option value="amount">Summa: katta → kichik</option><option value="qty">Miqdor: katta → kichik</option><option value="name">Nomi: A–Z</option></select><select data-id="product-firm" aria-label="Korxona" hidden><option value="">Barcha korxonalar</option></select><select data-id="product-quality" aria-label="Ma’lumot sifati" hidden><option value="">Barcha tovarlar</option><option value="barcode">Shtrix-kod aniqlanmagan</option><option value="mxik">MXIK yo‘q</option><option value="negative">Manfiy qoldiq</option><option value="amountOnly">Miqdori 0, summasi bor</option></select><button class="secondary" data-id="reset-filters" type="button">Tozalash</button></div></div>
 <div class="s2910-table" data-id="records"></div><div class="s2910-pager"><small class="muted" data-id="page-info"></small><div class="s2910-toolbar"><button class="secondary" data-id="prev" type="button">‹ Oldingi</button><button class="secondary" data-id="next" type="button">Keyingi ›</button></div></div></div>
 <div class="s2910-dashboard-main"><div class="s2910-insight"><h4>Qoldiq summasi bo‘yicha yirik korxonalar</h4><div data-id="rank"></div></div><div class="s2910-insight"><h4>Ma’lumotlar sifati</h4><div class="s2910-quality" data-id="quality"></div><p class="muted" style="margin:9px 0 0">Tovarlar ro‘yxatini ko‘rish uchun ko‘rsatkichni bosing.</p></div></div>
 </div>
 <div id="s2910-load-panel" data-id="load-panel" hidden>
 <div class="s2910-section"><div class="s2910-section-head"><div><h4>1C dan qoldiq olish</h4><small class="muted" data-id="base-summary">Bazalar tekshirilmoqda…</small></div><div class="s2910-toolbar"><button class="secondary" type="button" data-id="server-settings">Serverga kirish sozlamalari</button><button class="secondary" type="button" data-id="check">Ulanishni tekshirish</button><button class="primary" type="button" data-id="refresh" disabled>↻ Barchasini yangilash</button></div></div><div class="s2910-section-body"><div class="s2910-info" role="status" data-id="status">Ulanish tekshirilmoqda…</div><div class="s2910-table" data-id="base-status"></div><small class="muted">Avtomatik yangilash: sayt ochiq turganda har 15 daqiqada. Birinchi yuklashni tasdiqlash kerak.</small></div></div>
 <div class="s2910-section" data-id="preview" hidden><div class="s2910-section-head"><h4>Yuklashdan oldingi nazorat</h4></div><div class="s2910-section-body"><div class="s2910-info" data-id="preview-warning" hidden></div><div class="s2910-table" data-id="newrows"></div><label data-id="auto-offer" style="display:flex;gap:8px;align-items:center;margin-top:12px"><input data-id="auto-on-confirm" type="checkbox" checked> Tasdiqlagandan keyin har 15 daqiqada avtomatik yangilash</label><div class="s2910-actions"><button class="primary" data-id="confirm" type="button">Tasdiqlash va yuklash</button><button class="secondary" data-id="cancel" type="button">Bekor qilish</button></div></div></div>
 </div>
 <dialog class="s2910-settings-dialog" data-id="settings" aria-labelledby="s2910-settings-title"><div class="s2910-section-head" style="padding:0 0 12px"><h4 id="s2910-settings-title">1C integratsiya sozlamalari</h4><button class="secondary" data-id="settings-close" type="button" aria-label="Sozlamalarni yopish">Yopish ×</button></div>
 <section class="s2910-settings"><h4>Korxonalarni faoliyatga biriktirish</h4><p class="muted">STIR bo‘yicha faoliyat tanlang. Do‘kon rekvizitlaridagi aniq faoliyat avtomatik qo‘llanadi; qo‘lda tanlov ustun.</p><input data-id="company-search" type="search" placeholder="Korxona nomi yoki STIR" aria-label="Korxonani qidirish"><small class="muted" data-id="assignment-status" role="status"></small><div class="s2910-table" data-id="assignments"></div></section>
 <section class="s2910-settings"><h4>Qo‘shimcha amallar va zaxira</h4><div class="s2910-actions"><button class="secondary" data-id="filebtn" type="button">JSON zaxira orqali yuklash</button><input data-id="file" type="file" accept=".json" multiple hidden><button class="secondary" data-id="undo" type="button" disabled>Oxirgi yuklashni tiklash</button></div><p class="muted">Tanlangan bazadagi barcha korxonalar birga yangilanadi; faoliyat kesimi faqat ko‘rinishni ajratadi. Shtrix-kodlar va seriyalar ham yangi eksportga mos yangilanadi. Markirovka olinmaydi. Ma’lumot joriy Chrome profilida saqlanadi.</p></section></dialog></section>`;
 // Connector protocol v1 is independent of the site release number.
 // Keep these wire names and payloads compatible with Chrome 3.3.1.
 function tabRequest(op,args={},timeout=105000){
  if(!['list','capture','openSettings'].includes(op)||(op==='capture'&&!baseRE.test(args.base||'')))return Promise.reject(Error('Connector amali noto‘g‘ri'));
  const id=crypto.randomUUID(),request={channel:'stock2910:request',id,op};
  if(op==='capture')request.base=args.base;
  return new Promise((resolve,reject)=>{
   const listener=e=>{if(e.source!==window||e.origin!==location.origin||e.data?.channel!=='stock2910:response'||e.data.id!==id)return;
    cleanup();if(e.data.error){reject(Error(e.data.error));return}resolve(e.data.result)};
   const timer=setTimeout(()=>{cleanup();const error=Error(op==='list'?'Connector javob bermadi. Chrome kengaytmasi yoqilganini tekshiring.':'1C javob berish vaqti tugadi. Ulanishni tekshirib qayta urinib ko‘ring.');error.code='CONNECTOR_TIMEOUT';reject(error)},timeout);
   function cleanup(){clearTimeout(timer);window.removeEventListener('message',listener)}
   window.addEventListener('message',listener);window.postMessage(request,location.origin);
  });
 }
 async function connectorList(request=tabRequest){
  // document_idle injection and service worker startup may take time after a page reload.
  // Retry discovery only, never the stock capture or write operation.
  let result;
  for(let attempt=0;attempt<3;attempt++){
   try{result=await request('list',{},3000);break}
   catch(e){if(attempt===2)throw e}
  }
  fail(Array.isArray(result),'Connector javobi mos emas');
  return result.filter(t=>t&&typeof t.base==='string'&&baseRE.test(t.base));
 }
 const AUTO_KEY='stock2910:auto:v2', AUTO_INTERVAL=900000;
 const baseLabel=base=>base==='baza54'?'Artel · baza54':base;
 const serverLabel=base=>base==='baza35'?'TAS serveri':['baza13','baza54'].includes(base)?'Eski server':'';
 function basePresentation(src,cfg,tab,running,manualError){
  const error=manualError||(/^(Ulanish xatosi|Yangilanmadi):/i.test(cfg?.message||'')?cfg.message:'');
  return {stock:src?'Yuklangan':'Yuklanmagan',available:!!tab&&!tab.duplicate,api:tab?.mode==='api'&&!tab.duplicate,connection:tab?.duplicate?'Takroriy sozlama':tab?'Ro‘yxatda bor':'Ulanish noma’lum',error,running:!!running};
 }
 function cleanAuto(value){
  const m=Object.create(null);
  if(value&&typeof value==='object')for(const [base,v] of Object.entries(value)){
   if(baseRE.test(base)&&v&&v.enabled===true)m[base]={enabled:true,next:Number.isFinite(v.next)?Math.max(0,v.next):0,message:typeof v.message==='string'?v.message.slice(0,240):''};
  }
  return m;
 }
 function readAuto(){try{return cleanAuto(JSON.parse(localStorage.getItem(AUTO_KEY)||'{}'))}catch{return Object.create(null)}}
 function saveAuto(map){localStorage.setItem(AUTO_KEY,JSON.stringify(cleanAuto(map)))}
 function setAuto(base,enabled,next=Date.now()+AUTO_INTERVAL,message=''){
  const m=readAuto();if(enabled)m[base]={enabled:true,next,message};else delete m[base];saveAuto(m);notifyAuto();
 }
 function autoDue(map,now){return Object.keys(map).filter(b=>map[b].enabled&&map[b].next<=now)}
 let autoBusy=false,manualBlock=false,autoStarted=false,autoCurrent='',autoListeners=new Set();
 function notifyAuto(changed=false){for(const fn of autoListeners)try{fn(changed)}catch{}}
 async function withAutoLock(fn){
  if(typeof navigator!=='undefined'&&navigator.locks)return navigator.locks.request('solishtiruv-stock2910-refresh',{ifAvailable:true},lock=>lock?fn():undefined);
  return fn();
 }
 async function autoTick(dbOpen,canRun=()=>true,io={request:tabRequest,read:readState,write:apply}){
  if(!canRun()||autoBusy||manualBlock||!autoDue(readAuto(),Date.now()).length)return;
  return withAutoLock(async()=>{
   if(!canRun()||autoBusy||manualBlock)return;
   const due=autoDue(readAuto(),Date.now());if(!due.length)return;
   autoBusy=true;notifyAuto();
   try{
    let tabs;
    try{tabs=await connectorList(io.request)}
    catch(e){for(const base of due)if(readAuto()[base])setAuto(base,true,Date.now()+AUTO_INTERVAL,'Ulanish xatosi: '+e.message);return}
    // Process one base at a time; a failed base cannot prevent others refreshing.
    for(const base of due){
     if(!canRun()||manualBlock)break;
     if(!readAuto()[base]||readAuto()[base].next>Date.now())continue;
     autoCurrent=base;notifyAuto();
     try{
      const t=tabs.find(x=>x.base===base&&!x.duplicate&&x.mode==='api');
      fail(t,'Baza Chrome kengaytmasida sozlanmagan');
      const prior=await io.read(dbOpen);
      fail(prior.sources?.[base],'Avval qoldiqni nazorat qilib yuklang');
      const raw=await io.request('capture',{base});
      if(!canRun()||!readAuto()[base])continue;
      const snapshot=parse(raw,base,true,'api');
      if(snapshot.at===prior.sources[base].at){
       fail(eq(snapshot.rows,JSON.parse(prior.sources[base].signature)),'Bir vaqtdagi eksportlar farqli');
       setAuto(base,true,Date.now()+AUTO_INTERVAL,'Yangi eksport vaqti kutilmoqda');
       continue;
      }
      // plan(auto=true) still rejects stale data, changed organisations and edited rows.
      await io.write(dbOpen,[snapshot],true);
      if(readAuto()[base])setAuto(base,true,Date.now()+AUTO_INTERVAL,'Muvaffaqiyatli yangilandi');
      notifyAuto(true);
     }catch(e){if(readAuto()[base])setAuto(base,true,Date.now()+AUTO_INTERVAL,'Yangilanmadi: '+e.message)}
    }
   }finally{autoBusy=false;autoCurrent='';notifyAuto(true)}
  });
 }
 function startAuto(dbOpen,canRun=()=>true){
  if(autoStarted)return;
  autoStarted=true;
  const run=()=>autoTick(dbOpen,canRun).catch(()=>{});
  setTimeout(run,3500);setInterval(run,30000);
  if(typeof window!=='undefined')window.addEventListener('focus',run);
 }
 function totals(firms){
  let qty=0n,amount=0n,skus=0;
  for(const x of firms){qty+=fixed(x.qty,6);amount+=fixed(x.amount,2);skus+=x.count}
  return {qty,amount,skus,companies:new Set(firms.map(x=>x.inn)).size,bases:new Set(firms.map(x=>x.base)).size};
 }
 function filterFirms(firms,query='',base='',order='amount'){
  const q=norm(query);
  return firms.filter(x=>(!base||x.base===base)&&(!q||norm(x.company+' '+x.inn+' '+x.base+' '+groupLabel(x.group)).includes(q))).sort((a,b)=>(order==='name'?a.company.localeCompare(b.company):order==='qty'?b.qty-a.qty:b.amount-a.amount)||a.company.localeCompare(b.company)||a.inn.localeCompare(b.inn));
 }
 function pill(value,variant=''){
  const span=document.createElement('span');span.className='s2910-pill'+(variant?' '+variant:'');span.textContent=value;return span;
 }
 function table(container,data,map={},scope='all',options={}){
  container.replaceChildren();
  const firms=options.firms??companyRows(data,map,scope);
  if(!firms.length){const p=document.createElement('div');p.className='s2910-empty';p.textContent=options.empty||'Bu kesimda hali qoldiq yuklanmagan.';container.append(p);return}
  const t=document.createElement('table'),head=t.createTHead().insertRow();
  ['Korxona / STIR','Baza','Faoliyat','Eksport vaqti','SKU','Miqdor','Summa, so‘m'].forEach((v,i)=>{const c=document.createElement('th');c.textContent=v;if(i>=4)c.className='num';head.append(c)});
  const body=t.createTBody(),display=options.pageSize?firms.slice(options.page*options.pageSize,(options.page+1)*options.pageSize):firms;
  for(const x of display){
   const row=body.insertRow(),company=row.insertCell(),name=document.createElement('span'),inn=document.createElement('small');
   name.className='s2910-company';name.textContent=x.company;inn.className='s2910-sub';inn.textContent=x.inn;if(options.onCompany){const link=document.createElement('button');link.type='button';link.className='s2910-company-link';link.textContent=x.company;link.onclick=()=>options.onCompany(x.inn);name.replaceChildren(link)}company.append(name,inn);
   row.insertCell().textContent=baseLabel(x.base);row.insertCell().append(pill(groupLabel(x.group),x.group?'good':''));
   const date=row.insertCell();date.textContent=moment(x.at,!!x.receivedAt).label;
   if(x.receivedAt){const small=document.createElement('small');small.className='s2910-sub';small.textContent='Olindi: '+new Date(x.receivedAt).toLocaleString('uz-UZ',{timeZone:'Asia/Tashkent',dateStyle:'short',timeStyle:'short'});date.append(small)}
   [fmt(x.count),fmt(x.qty),fmt(x.amount)].forEach(v=>{const c=row.insertCell();c.textContent=v;c.className='num'});
  }
  const all=totals(firms),total=t.createTFoot().insertRow();
  [options.pageSize?'Jami (filtr bo‘yicha)':'Jami','','','',fmt(all.skus),exactDisplay(all.qty,6),exactDisplay(all.amount,2)].forEach((v,i)=>{const c=total.insertCell();c.textContent=v;c.style.fontWeight='bold';if(i>=4)c.className='num'});
  container.append(t);
 }
 function productTable(container,rows,page,pageSize,empty){
  container.replaceChildren();
  if(!rows.length){const p=document.createElement('div');p.className='s2910-empty';p.textContent=empty;container.append(p);return}
  const t=document.createElement('table'),head=t.createTHead().insertRow();
  ['Tovar nomi','Korxona / STIR','Baza','MXIK','Shtrix-kod','Miqdor','Summa, so‘m'].forEach((v,i)=>{const c=document.createElement('th');c.textContent=v;if(i>=5)c.className='num';head.append(c)});
  const body=t.createTBody();
  for(const x of rows.slice(page*pageSize,(page+1)*pageSize)){
   const r=body.insertRow(),item=r.insertCell(),name=document.createElement('span');name.className='s2910-company';name.textContent=x.item;item.append(name);
   const firm=r.insertCell(),n=document.createElement('span'),inn=document.createElement('small');n.textContent=x.company;n.className='s2910-company';inn.textContent=x.inn;inn.className='s2910-sub';firm.append(n,inn);
   r.insertCell().textContent=baseLabel(x.base);
   r.insertCell().append(x.mxik||pill('Yo‘q','bad'));r.insertCell().append(x.barcode||pill('Tasdiqlanmagan','bad'));
   [fmt(x.qty),fmt(x.amount)].forEach(v=>{const c=r.insertCell();c.textContent=v;c.className='num'});
  }
  const total=totals(rows),footer=t.createTFoot().insertRow();
  ['Jami (filtr bo‘yicha)','','','',fmt(rows.length)+' satr',exactDisplay(total.qty,6),exactDisplay(total.amount,2)].forEach((v,i)=>{const c=footer.insertCell();c.textContent=v;if(i>=5)c.className='num';c.style.fontWeight='bold'});
  container.append(t);
 }
 function setWorkspaceTab(root,name){
  if(!['stock','load'].includes(name))return false;
  for(const key of ['stock','load'])root.querySelector('[data-id="'+key+'-panel"]').hidden=key!==name;
  root.querySelectorAll('[data-workspace-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.workspaceTab===name)));
  return true;
 }
 function bind(root,dbOpen,openPage,initialScope='all',onScopeChange,readDirectory=()=>[]){
  const el=id=>root.querySelector('[data-id="'+id+'"]'),status=s=>{el('status').textContent=s};
  let tabs=[],pending=null,busy=false,fromWeb=false,epoch=0,firmRows=[],stockProducts=[],recordPage=0,view='companies',manualCurrent='',manualErrors=Object.create(null);
  const PAGE_SIZE=25;
  startAuto(dbOpen);
  let scope=initialScope==='all'||initialScope===''||ownGroup(initialScope)?initialScope:'all', state={sources:{}}, overrides=Object.create(null), dir=[], groupMap=Object.create(null);
  try{overrides=readGroupOverrides(localStorage)}catch{}
  function loadDirectory(){try{dir=directoryCompanies(readDirectory())}catch{dir=[]}groupMap=effectiveGroups(overrides,dir)}
  loadDirectory();
  const scoped=()=>groupBases(tabs,state.sources,groupMap,scope);
  function selectScope(next){
   if(busy||autoBusy||next===scope)return;
   if(onScopeChange){onScopeChange(next);return}
   stop(true);scope=next;pending=null;el('preview').hidden=true;paint();status(groupLabel(scope)+' — kerakli baza yonida Yangilashni bosing.');
  }
  function renderInsights(){
   const rank=el('rank');rank.replaceChildren();
   const top=firmRows.filter(r=>r.amount>0).sort((a,b)=>b.amount-a.amount).slice(0,5);
   if(!top.length){const p=document.createElement('p');p.className='muted';p.textContent='Musbat qoldiq summasi mavjud emas.';rank.append(p)}
   for(const x of top){
    const row=document.createElement('div'),label=document.createElement('div'),name=document.createElement('span'),value=document.createElement('strong'),track=document.createElement('div'),fill=document.createElement('div');
    row.className='s2910-rank-row';label.className='s2910-rank-label';name.textContent=x.company;value.textContent=fmt(x.amount)+' so‘m';track.className='s2910-rank-track';fill.className='s2910-rank-fill';fill.style.width=Math.min(100,100*x.amount/top[0].amount)+'%';track.append(fill);label.append(name,value);row.append(label,track);rank.append(row);
   }
   const issues=productIssues(stockProducts),quality=el('quality');quality.replaceChildren();
   for(const [key,title] of [['barcode','Shtrix-kod aniqlanmagan'],['mxik','MXIK yo‘q'],['negative','Manfiy qoldiq yoki summa'],['amountOnly','Miqdori 0, summasi bor']]){
    const b=document.createElement('button'),lbl=document.createElement('span'),count=document.createElement('strong');b.type='button';lbl.textContent=title;count.textContent=fmt(issues[key]);b.append(lbl,count);b.disabled=!stockProducts.length;b.onclick=()=>setView('products','',key);quality.append(b);
   }
  }
  function setView(next,inn='',quality=''){
   view=next;recordPage=0;
   el('records-search').value='';el('records-base').value='';el('records-sort').value='amount';
   el('product-firm').value='';el('product-quality').value=quality;
   renderRecords();
   if(inn){el('product-firm').value=inn;renderRecords()}
  }
  function renderRecords(){
   const isProduct=view==='products';
   root.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));
   el('detail-heading').textContent=isProduct?'Tovarlar qoldig‘i':'Korxonalar qoldig‘i';
   el('records-search').placeholder=isProduct?'Tovar nomi, MXIK, shtrix-kod yoki STIR':'Korxona nomi yoki STIR';
   el('product-firm').hidden=!isProduct;el('product-quality').hidden=!isProduct;
   const old=el('records-base').value,bases=[...new Set(firmRows.map(x=>x.base))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
   el('records-base').replaceChildren(new Option('Barcha bazalar',''));for(const b of bases)el('records-base').add(new Option(baseLabel(b),b));if(bases.includes(old))el('records-base').value=old;
   const firm=el('product-firm'),oldFirm=firm.value;firm.replaceChildren(new Option('Barcha korxonalar',''));for(const r of firmRows.slice().sort((a,b)=>a.company.localeCompare(b.company)))firm.add(new Option(r.company+' · '+r.inn,r.inn));if(firmRows.some(r=>r.inn===oldFirm))firm.value=oldFirm;
   const query=el('records-search').value,base=el('records-base').value,order=el('records-sort').value;
   const list=isProduct?filterProducts(stockProducts,{query,base,inn:firm.value,quality:el('product-quality').value,order}):filterFirms(firmRows,query,base,order);
   const length=isProduct?stockProducts.length:firmRows.length,pages=Math.max(1,Math.ceil(list.length/PAGE_SIZE));recordPage=Math.min(Math.max(0,recordPage),pages-1);
   const first=list.length?recordPage*PAGE_SIZE+1:0,last=Math.min(list.length,(recordPage+1)*PAGE_SIZE);
   el('result-count').textContent=fmt(list.length)+' / '+fmt(length)+(isProduct?' tovar satri':' korxona');
   const summary=totals(firmRows);el('scope-totals').textContent=firmRows.length?'Jami miqdor: '+exactDisplay(summary.qty,6)+' dona · Jami summa: '+exactDisplay(summary.amount,2)+' so‘m':'';
   el('page-info').textContent=first+'–'+last+' / '+list.length+' · '+(recordPage+1)+' / '+pages+' sahifa';
   el('prev').disabled=recordPage===0;el('next').disabled=recordPage>=pages-1;
   const empty=length?'Qidiruv bo‘yicha natija topilmadi.':'Hali qoldiq yuklanmagan. 1C dan qoldiq olish varag‘ida bazani yuklang.';
   if(isProduct)productTable(el('records'),list,recordPage,PAGE_SIZE,empty);else table(el('records'),[],groupMap,scope,{firms:list,page:recordPage,pageSize:PAGE_SIZE,empty,onCompany:inn=>setView('products',inn)});
  }
  function renderScope(){
   el('unassigned-count').textContent='('+groupSummary(tabs,state.sources,groupMap,'',dir).orgs+')';
   el('scope-label').textContent=groupLabel(scope);
   root.querySelectorAll('[data-scope]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.scope===scope)));
  }
  function renderAssignments(){
   const holder=el('assignments');holder.replaceChildren();
   const firms=companyCatalog(state.sources,dir),q=norm(el('company-search').value);
   const displayed=firms.filter(c=>!q||norm(c.company+' '+c.inn+' '+c.bases.join(' ')).includes(q));
   if(!firms.length){const p=document.createElement('p');p.textContent='Avval 1C qoldig‘ini yuklang yoki Do‘kon rekvizitlariga korxonalarni kiriting.';holder.append(p);return}
   if(!displayed.length){const p=document.createElement('p');p.textContent='Korxona topilmadi.';holder.append(p);return}
   const t=document.createElement('table'),h=t.createTHead().insertRow();
   for(const v of ['Korxona / STIR','1C baza','Ma’lumotnomadagi faoliyat','Faoliyat kesimi']){const th=document.createElement('th');th.textContent=v;h.append(th)}
   const body=t.createTBody();
   for(const firm of displayed){
    const row=body.insertRow(),inn=firm.inn;
    row.insertCell().textContent=firm.company+' · '+inn;
    row.insertCell().textContent=firm.bases.join(', ')||'Hali yuklanmagan';
    row.insertCell().textContent=(firm.types.join(', ')||'—')+(firm.conflict?' (bir nechta tur — qo‘lda tanlang)':'');
    const select=document.createElement('select');select.setAttribute('aria-label',firm.company+' '+inn+' faoliyati');
    select.add(new Option('Avtomatik — '+groupLabel(firm.suggested),'auto'));
    for(const [key,label] of [['','Biriktirilmagan'],...Object.entries(GROUPS)])select.add(new Option(label,key));
    select.value=Object.prototype.hasOwnProperty.call(overrides,inn)?overrides[inn]:'auto';
    select.disabled=busy||autoBusy;
    select.onchange=()=>{
     if(busy||autoBusy){select.value=Object.prototype.hasOwnProperty.call(overrides,inn)?overrides[inn]:'auto';return}
     const next=cleanGroups(overrides),key=select.value;if(key==='auto')delete next[inn];else next[inn]=key;
     try{localStorage.setItem(GROUP_KEY,JSON.stringify(next))}catch(e){select.value=Object.prototype.hasOwnProperty.call(overrides,inn)?overrides[inn]:'auto';el('assignment-status').textContent='Faoliyat saqlanmadi: '+e.message;status('Faoliyat saqlanmadi: '+e.message);return}
     stop(true);overrides=next;loadDirectory();pending=null;el('preview').hidden=true;paint();
     const message=firm.company+' → '+groupLabel(groupOf(groupMap,inn))+'. Qoldiq o‘zgarmadi.';el('assignment-status').textContent=message;status(message);
    };
    row.insertCell().append(select);
   }
   holder.append(t);
  }
 function renderBaseStatus(){
   const h=el('base-status');h.replaceChildren();
   const prefs=readAuto(),names=[...new Set([...tabs.map(t=>t.base),...Object.keys(state.sources),...Object.keys(prefs)])].filter(b=>scope==='all'||(state.sources[b]?.orgs||[]).some(o=>groupMatch(groupMap,o.inn,scope))||(scope===''&&!state.sources[b])).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
   el('base-summary').textContent=names.length+' ta baza · '+names.filter(b=>state.sources[b]).length+' ta yuklangan · '+names.filter(b=>prefs[b]).length+' ta avtomatik';
   if(!names.length){const p=document.createElement('p');p.className='s2910-empty';p.textContent='Bazalar topilmadi. Chrome kengaytmasi sozlamalarini tekshiring.';h.append(p);return}
   const t=document.createElement('table'),head=t.createTHead().insertRow();
   for(const label of ['Baza / server','Korxona','Qoldiq holati','Oxirgi yuklash','Avtomatik rejim','Amal']){const c=document.createElement('th');c.textContent=label;head.append(c)}
   const body=t.createTBody();
   const date=v=>new Date(v).toLocaleString('uz-UZ',{timeZone:'Asia/Tashkent',dateStyle:'short',timeStyle:'short'});
   const note=(c,msg)=>{if(msg){const n=document.createElement('small');n.className='s2910-base-meta';n.textContent=msg;c.append(n)}};
   for(const base of names){
    const src=state.sources[base],cfg=prefs[base],tab=tabs.find(t=>t.base===base),r=body.insertRow();
    if(manualErrors[base]&&src?.receivedAt>manualErrors[base].at)delete manualErrors[base];
    const p=basePresentation(src,cfg,tab,autoCurrent===base||manualCurrent===base,manualErrors[base]?.message);
    const name=r.insertCell(),n=document.createElement('span');n.className='s2910-base-name';n.textContent=baseLabel(base);name.append(n);note(name,serverLabel(base));note(name,p.connection);
    const firms=r.insertCell();firms.textContent=src?src.orgs.length+' ta':'—';if(src?.orgs.length===1)note(firms,src.orgs[0].company);
    const st=r.insertCell();st.append(pill(p.stock,src?'good':''));
    if(p.running)note(st,'Yangilanmoqda…');
    else if(pending?.some(x=>x.base===base))note(st,'Tasdiqlash kutilmoqda');
    else if(p.error){const d=document.createElement('details'),sum=document.createElement('summary'),msg=document.createElement('p');d.className='s2910-base-error';sum.textContent=manualErrors[base]?'Yuklash xatosi':'Oxirgi avto urinish: xato';msg.textContent=p.error;d.append(sum,msg);st.append(d)}
    r.insertCell().textContent=src?(src.receivedAt?date(src.receivedAt):moment(src.at).label):'—';
    const c=r.insertCell(),label=document.createElement('label'),box=document.createElement('input');
    box.type='checkbox';box.checked=!!cfg;box.disabled=busy||autoBusy||(!cfg&&(!p.api||!src?.receivedAt));box.setAttribute('aria-label',baseLabel(base)+' avtomatik yangilash');
    label.className='s2910-base-auto';label.append(box,document.createTextNode(cfg?'Yoqilgan':'O‘chiq'));c.append(label);
    if(cfg)note(c,'Keyingi: '+date(cfg.next));else if(!src?.receivedAt)note(c,'Avval yuklang');
    box.onchange=()=>{
     if(box.checked&&!confirm(baseLabel(base)+' qoldig‘i har 15 daqiqada avtomatik yangilansinmi?')){box.checked=false;return}
     try{setAuto(base,box.checked,Date.now()+AUTO_INTERVAL,'Avtomatik jadval yoqildi');renderBaseStatus()}catch(e){status('Sozlama saqlanmadi: '+e.message);renderBaseStatus()}
    };
    const action=r.insertCell(),btn=document.createElement('button');btn.type='button';btn.className='secondary s2910-base-action';btn.textContent=p.running?'Kutilmoqda…':src?'↻ Yangilash':'↓ Yuklash';btn.disabled=busy||autoBusy||!p.available;btn.setAttribute('aria-label',baseLabel(base)+' '+(src?'qoldig‘ini yangilash':'qoldig‘ini yuklash'));btn.onclick=()=>{stop();capture(base)};action.append(btn);
   }
   h.append(t);
  }
  function paint(){
   if(!connected())return;
   loadDirectory();const data=Object.entries(state.sources).map(([base,s])=>({base,...s,rows:s.rows||JSON.parse(s.signature)}));firmRows=companyRows(data,groupMap,scope);stockProducts=productRows(data,groupMap,scope);renderScope();renderInsights();if(el('settings').open)renderAssignments();renderRecords();
   el('undo').disabled=!state.backup||busy;sync();
  }
  const connected=()=>root.isConnected;
  function stop(){epoch++;}
  function sync(){if(!connected())return;manualBlock=busy||!!pending;const blocked=busy||autoBusy;el('refresh').disabled=blocked||!scoped().some(t=>!t.duplicate);el('check').disabled=blocked;el('filebtn').disabled=blocked;el('confirm').disabled=blocked;root.querySelectorAll('[data-scope], [data-id=assignments] select').forEach(x=>x.disabled=blocked);el('undo').disabled=blocked||!state.backup;renderBaseStatus()}
  async function records(){state=await readState(dbOpen);paint()}
  async function list(){
   tabs=await connectorList();
  }
  async function check(){
   if(busy||autoBusy||!connected())return;
   busy=true;sync();
   try{
    state=await readState(dbOpen);
    try{await list()}catch(e){tabs=[];paint();status('Connector bilan aloqa yo‘q. Chrome’da Solishtiruv 2910 yoqilganini tekshiring, so‘ng «Ulanishni tekshirish»ni bosing. Avvalgi qoldiq saqlangan.');return}
    paint();
    const visible=scoped();
    status(visible.length?'Connector ulangan · '+visible.length+' ta baza. Kerakli baza yonidagi Yuklash yoki Yangilashni bosing.':(tabs.length?'Bu faoliyatdagi firmalar uchun 1C qoldig‘i hali yuklanmagan. Barcha korxonalar bo‘limida bazani yuklang va firmalarni biriktiring.':'Chrome kengaytmasiga bazalarni qo‘shing.'));
   }
   catch(e){status('Ma’lumotlar o‘qilmadi: '+e.message)}
   finally{busy=false;if(connected())sync()}
  }
  function previewWarning(batch){const n=batch.reduce((a,x)=>a+x.rows.filter(r=>r[7]===0&&r[9]!==0).length,0);const node=el('preview-warning');node.hidden=!n;node.textContent=n?n+' ta satrda miqdor 0, lekin summa mavjud. Summa saqlanadi; ushbu satrlarni alohida tekshiring.':'';return n}
  async function capture(selected=''){
   if(busy||autoBusy||!connected())return;
   if(pending&&!confirm('Avvalgi tasdiqlanmagan yuklash bekor qilinsinmi?'))return;
   busy=true;pending=null;el('preview').hidden=true;sync();const run=epoch;
   try{
    const list=scoped(),ids=selected?[selected]:list.filter(t=>!t.duplicate).map(t=>t.base);
    fail(ids.length,'Yuklash uchun baza sozlanmagan');fail(ids.every(base=>list.some(t=>t.base===base&&!t.duplicate)),'Tanlangan baza mavjud emas yoki takrorlangan');
    const batch=[],failed=[];
    for(let i=0;i<ids.length;i++){
     const base=ids[i];fail(connected()&&epoch===run,'Yangilash to‘xtatildi');manualCurrent=base;delete manualErrors[base];renderBaseStatus();status('1C qoldig‘i olinmoqda: '+baseLabel(base)+' ('+(i+1)+'/'+ids.length+')');
     try{
      const raw=await tabRequest('capture',{base});
      batch.push(parse(raw,base,true,tabs.some(t=>t.base===base&&t.mode==='api')?'api':'web'));
     }catch(e){manualErrors[base]={message:String(e.message||e),at:Date.now()};failed.push(base)}
     finally{manualCurrent='';if(connected())renderBaseStatus()}
    }
    fail(connected()&&epoch===run,'Yangilash to‘xtatildi');
    const skipped=list.filter(t=>t.duplicate&&!selected).map(t=>t.base);
    const problems=[...failed,...skipped],suffix=problems.length?' Yuklanmagan: '+problems.map(baseLabel).join(', ')+'. Avvalgi ma’lumot saqlandi.':'';
    if(!batch.length){status('Qoldiq olinmadi.'+suffix+' Jadvaldagi xato tafsilotini oching.');return}
    pending=batch;fromWeb=batch.every(x=>!!x.receivedAt);el('auto-offer').hidden=!fromWeb;el('auto-on-confirm').checked=fromWeb;table(el('newrows'),pending,groupMap,'all');el('preview').hidden=false;const amountOnly=previewWarning(batch);status(batch.length+' ta baza nazorat jamiga mos. 2910 ОСВ bilan tekshirib, quyida tasdiqlang.'+(amountOnly?' Eslatma: '+amountOnly+' ta miqdori 0, summasi bor satr saqlanadi va alohida nazoratga chiqariladi.':'')+suffix);
    setWorkspaceTab(root,'load');el('preview').scrollIntoView?.({behavior:'smooth',block:'start'});
   }catch(e){stop();if(connected())status('Yuklanmadi: '+e.message)}
   finally{manualCurrent='';busy=false;if(connected())sync()}
  }
  const filter=()=>{recordPage=0;renderRecords()};
  let searchTimer;el('records-search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(connected())filter()},160)};el('records-base').onchange=filter;el('records-sort').onchange=filter;el('product-firm').onchange=filter;el('product-quality').onchange=filter;
  root.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
  el('reset-filters').onclick=()=>setView(view);
  el('prev').onclick=()=>{recordPage--;renderRecords()};el('next').onclick=()=>{recordPage++;renderRecords()};
  root.querySelectorAll('[data-workspace-tab]').forEach(b=>b.onclick=()=>setWorkspaceTab(root,b.dataset.workspaceTab));
  const closeSettings=()=>{if(el('settings').open)el('settings').close()};
  el('settings-open').onclick=()=>{el('assignment-status').textContent='';renderAssignments();el('settings').showModal();sync()};
  el('settings-close').onclick=closeSettings;
  el('company-search').oninput=renderAssignments;
  el('server-settings').onclick=async()=>{try{await tabRequest('openSettings',{},2500);status('Kengaytma sozlamalari ochildi. Login va parolni o‘sha yerda kiriting.')}catch(e){status('Sozlamalar ochilmadi. Chrome’dagi Solishtiruv 2910 kengaytmasini oching yoki 3.4.1 versiyasini o‘rnating.')}};
  el('check').onclick=check;
  el('refresh').onclick=()=>{stop();capture()};
  el('confirm').onclick=async()=>{
   if(busy||autoBusy||!pending)return;
   if(!confirm('Tanlangan bazalardagi BARCHA ko‘rsatilgan STIRlarning avvalgi qoldig‘i, shtrix-kodlari va seriyalari almashtiriladi. Nazorat jami 2910 bilan mosmi?'))return;
   busy=true;sync();try{const batch=pending,enable=fromWeb&&el('auto-on-confirm').checked;await apply(dbOpen,batch);for(const x of batch)delete manualErrors[x.base];pending=null;el('preview').hidden=true;status('Qoldiq yuklandi: '+batch.map(x=>x.base).join(', '));try{for(const x of batch)setAuto(x.base,enable,Date.now()+AUTO_INTERVAL,'Birinchi yuklash tasdiqlandi')}catch(e){status('Qoldiq yuklandi, lekin avtomatik sozlama saqlanmadi: '+e.message)}await records()}
   catch(e){status('Yuklanmadi: '+e.message)}finally{busy=false;sync();await records().catch(()=>{})}
  };
  el('cancel').onclick=()=>{pending=null;el('preview').hidden=true;sync();status('Yuklash bekor qilindi')};
  el('filebtn').onclick=()=>{stop(true);el('file').value='';el('file').click()};
  el('file').onchange=async()=>{
   if(busy||autoBusy||!el('file').files.length)return;closeSettings();setWorkspaceTab(root,'load');busy=true;sync();pending=null;el('preview').hidden=true;
   try{
    const files=[...el('file').files];fail(files.length>0,'Fayl tanlanmagan');const batch=[];
    for(const f of files){fail(f.size<32000000,'Fayl juda katta');const raw=await f.text(),d=JSON.parse(raw.replace(/^\uFEFF/,''));const base=d.base||String(prompt('Eski V6.1 fayli qaysi 1C bazasidan olingan? Baza nomi (masalan, baza13):')||'').trim().toLowerCase();fail(scope==='all'||scope===''||(state.sources[base]?.orgs||[]).some(o=>groupMatch(groupMap,o.inn,scope)),'Fayldagi baza ushbu kesimga tegishli emas. Barcha korxonalar bo‘limida yuklang.');batch.push(parse(raw,base,false))}
    pending=batch;fromWeb=false;el('auto-offer').hidden=true;previewWarning(batch);table(el('newrows'),pending,groupMap,'all');el('preview').hidden=false;status('Bazadagi barcha ko‘rsatilgan korxonalar yangilanadi. Fayl sanasi va nazorat jamini tekshiring. Eski qoldiq joriy qoldiq emas.');
   }catch(e){status('Fayl yuklanmadi: '+e.message)}finally{busy=false;sync()}
  };
  el('undo').onclick=async()=>{if(busy||autoBusy||!confirm('Oxirgi yuklashdan avvalgi qoldiqni tiklaysizmi? Avtomatik yangilanish to‘xtatiladi.'))return;closeSettings();setWorkspaceTab(root,'load');stop(true);busy=true;sync();try{saveAuto({});await apply(dbOpen,null,false,true);status('Avvalgi qoldiq tiklandi');await records()}catch(e){status(e.message)}finally{busy=false;sync();await records().catch(()=>{})}};
  el('open').onclick=()=>{stop(true);openPage()};
  root.querySelectorAll('[data-scope]').forEach(btn=>btn.onclick=()=>selectScope(btn.dataset.scope));
  const onAuto=changed=>{if(!connected())return;if(changed&&!busy&&!pending){records().catch(e=>status(e.message));if(!autoBusy&&!tabs.length)check()}else sync()};autoListeners.add(onAuto);
  const reconnect=()=>{if(!tabs.length&&!busy&&!autoBusy&&!pending&&connected())check()};
  window.addEventListener('focus',reconnect);
  paint();check();
  return ()=>{stop();clearTimeout(searchTimer);manualBlock=false;autoListeners.delete(onAuto);window.removeEventListener('focus',reconnect)};
 }
 return {parse,plan,rollback,apply,page,bind,KEY,split,cleanGroups,readGroupOverrides,groupOf,groupMatch,groupBases,groupSummary,exactDisplay,directoryCompanies,companyCatalog,effectiveGroups,companyRows,productRows,productIssues,filterProducts,totals,filterFirms,setWorkspaceTab,basePresentation,startAuto,cleanAuto,autoDue,autoTick,AUTO_KEY,AUTO_INTERVAL,tabRequest,connectorList};
});
