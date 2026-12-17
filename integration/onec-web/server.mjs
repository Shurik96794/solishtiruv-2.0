// Run only on an approved host inside the 1C network. Node 20+.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { chromium } from 'playwright';
const bases=JSON.parse(process.env.ONEC_BASES_JSON||'{}');
const token=process.env.ONEC_WEB_TOKEN;
if(!token||token.length<32)throw Error('ONEC_WEB_TOKEN required (32+ characters)');
const origin=process.env.ONEC_UI_ORIGIN||'https://solishtiruv-20.vercel.app';
let busy=false;
const equal=(a,b)=>Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function run(base,date,mode){
 const cfg=bases[base];if(!cfg)throw Error('Baza server allowlist ro‘yxatida yo‘q');
 const url=new URL(cfg.url);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Invalid configured URL');
 if(url.protocol!=='https:'&&process.env.ONEC_ALLOW_INTERNAL_HTTP!=='1')throw Error('HTTPS kerak; ichki HTTP faqat IT tasdig‘i bilan');
 const login=process.env[cfg.loginEnv],password=process.env[cfg.passwordEnv];if(!login||!password)throw Error('Serverda 1C login/parol sozlanmagan');
 const browser=await chromium.launch({headless:true});try{
 const context=await browser.newContext();const page=await context.newPage();
 await page.goto(url.href,{timeout:30000}); 
 const pw=page.locator('input[type=password]').filter({visible:true});await pw.waitFor({timeout:60000});
 const user=cfg.userSelector?page.locator(cfg.userSelector):page.locator('input:not([type=password]):not([type=hidden])').filter({visible:true});
 if(await user.count()!==1)throw Error('Login selektorini sozlash kerak');await user.fill(login);await pw.fill(password);
 await page.getByText('Войти',{exact:true}).click();await page.getByText('Склад',{exact:true}).first().waitFor({timeout:60000});
 if(mode==='test')return {authenticated:true};
 await page.getByText('Склад',{exact:true}).first().click();
 await page.getByText('Дополнительные отчеты',{exact:true}).click();
 await page.getByText('Остатки товаров 2',{exact:true}).click();
 await page.getByText('Выполнить',{exact:true}).click();
 if(!cfg.dateSelector||!cfg.tableSelector)throw Error('Hisobot sana va jadval DOM selektorlari real 1C da sozlanishi kerak');
 const input=page.locator(cfg.dateSelector);await input.fill(date.split('-').reverse().join('.'));await input.press('Tab');
 await page.getByText('Сформировать',{exact:true}).click();
 if(!cfg.readySelector)throw Error('Hisobot tayyorligi selektori sozlanmagan');
 await page.locator(cfg.readySelector).waitFor({timeout:120000});
 const table=page.locator(cfg.tableSelector);const matrix=await table.evaluate(t=>Array.from(t.querySelectorAll('tr')).map(r=>Array.from(r.querySelectorAll('th,td')).map(c=>c.innerText)));
 if(!matrix.length)throw Error('Jadval DOM orqali olinmadi');
 // Never infer completeness from visible rows. Require independent source totals.
 if(!cfg.qtyTotalSelector||!cfg.sumTotalSelector)throw Error('Manba jami selektorlari sozlanmagan');
 const qty=await page.locator(cfg.qtyTotalSelector).innerText(),sum=await page.locator(cfg.sumTotalSelector).innerText();
 return {text:matrix.map(r=>r.map(v=>'"'+v.replaceAll('"','""')+'"').join('\t')).join('\n'),qty,sum,inn:cfg.inn};
 }finally{await browser.close()}
}
http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'});res.end(JSON.stringify(data))};
 if(req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'Origin denied'});
 if(req.method==='OPTIONS')return send(204,{});
 if(req.method!=='POST'||req.url!=='/run')return send(404,{error:'Not found'});
 if(!equal(req.headers.authorization||'','Bearer '+token))return send(401,{error:'Unauthorized'});
 if(busy)return send(409,{error:'Agent band'});busy=true;
 try{let body='';for await(const chunk of req){body+=chunk;if(body.length>16384)throw Error('Request too large')}const {base,date,mode}=JSON.parse(body);if(!['test','report'].includes(mode)||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid request');send(200,await run(base,date,mode))}catch(e){send(422,{error:'1C amaliyoti bajarilmadi. Server konfiguratsiyasi va 1C interfeysini tekshiring.'})}finally{busy=false}
}).listen(Number(process.env.PORT||8787),process.env.BIND_HOST||'127.0.0.1');
