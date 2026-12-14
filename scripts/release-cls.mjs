// Product-detail-only lab. Real production fixture, three fresh contexts per width.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
export async function verifyProductCls(origin,out){
  assert.equal(origin,'http://127.0.0.1:3010');
  const exe=[process.env.CHROMIUM_PATH,chromium.executablePath(),'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
  assert.ok(exe,'Local Chrome/Edge not found');
  const browser=await chromium.launch({executablePath:exe,headless:true,timeout:30000});
  const samples=[],defects=[];
  try{
    for(const width of [390,768,1440])for(let attempt=1;attempt<=3;attempt++){
      const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
      try{
        const page=await ctx.newPage(),issues=[];
        page.setDefaultTimeout(15000);
        page.on('pageerror',e=>issues.push({kind:'pageerror',message:e.message.slice(0,240)}));
        page.on('console',m=>{if(m.type()==='error')issues.push({kind:'console',message:m.text().slice(0,240)});});
        page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(origin))issues.push({kind:'http',status:r.status(),path:new URL(r.url()).pathname});});
        page.on('requestfailed',r=>{if(r.failure()?.errorText!=='net::ERR_ABORTED')issues.push({kind:'request',path:new URL(r.url()).pathname,error:r.failure()?.errorText});});
        await ctx.route('**/*',r=>{const u=new URL(r.request().url());return ['http:','https:'].includes(u.protocol)&&u.origin!==origin?r.abort():r.continue();});
        await page.addInitScript(()=>{
          localStorage.setItem('gr-locale','en');localStorage.setItem('gr-traffic-consent','no');
          const m={supported:false,cls:0,windowValue:0,start:-1,last:-1,lcp:null,events:[],changes:[],lastState:''};window.__grCls=m;
          const rect=r=>({x:r.x,y:r.y,width:r.width,height:r.height});
          const name=n=>n instanceof Element?{tag:n.tagName,id:n.id,classes:(n.getAttribute('class')||'').slice(0,260),area:n.closest('.gr-cpq')?'cpq':n.closest('.gr-detail-gallery')?'gallery':n.closest('.gr-product-detail')?'product':n.closest('footer')?'footer':n.closest('header')?'header':'other'}:null;
          try{if(!PerformanceObserver.supportedEntryTypes.includes('layout-shift'))throw Error('layout-shift unsupported');new PerformanceObserver(list=>{for(const e of list.getEntries()){
            if(e.hadRecentInput)continue;
            if(m.start<0||e.startTime-m.last>1000||e.startTime-m.start>5000){m.start=e.startTime;m.windowValue=0;}m.last=e.startTime;m.windowValue+=e.value;m.cls=Math.max(m.cls,m.windowValue);
            m.events.push({time:e.startTime,value:e.value,sources:(e.sources||[]).map(s=>({node:name(s.node),previous:rect(s.previousRect),current:rect(s.currentRect)}))});
          }}).observe({type:'layout-shift',buffered:true});m.supported=true;}catch{/* fail closed below */}
          try{new PerformanceObserver(list=>{for(const e of list.getEntries())m.lcp=e.startTime;}).observe({type:'largest-contentful-paint',buffered:true});}catch{/* not available */}
          const state=()=>{
            const cpq=document.querySelector('.gr-cpq'),gallery=document.querySelector('.gr-detail-gallery'),main=document.querySelector('.gr-product-detail');
            const next={cpq:!!cpq,docked:cpq?.getAttribute('data-docked')??null,main:!!main,gallery:!!gallery};const signature=JSON.stringify(next);
            if(signature!==m.lastState){m.lastState=signature;m.changes.push({time:performance.now(),...next});}
          };
          const watch=new MutationObserver(state);watch.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['data-docked']});state();
          document.fonts?.addEventListener('loadingdone',()=>m.changes.push({time:performance.now(),fonts:'loaded'}));
        });
        const res=await page.goto(origin+'/products/p25-showcase-arm',{waitUntil:'load',timeout:45000});assert.equal(res?.status(),200);
        await page.getByRole('heading',{name:'Demo industrial robotic arm',exact:true}).waitFor({timeout:15000});
        await page.locator('.gr-cpq').waitFor({state:'visible',timeout:15000});
        await page.waitForFunction(()=>{const i=document.querySelector('.gr-detail-gallery img');return !!i&&i.complete&&i.naturalWidth>0;},undefined,{timeout:15000});
        await Promise.race([page.evaluate(()=>document.fonts.ready.then(()=>true)),sleep(5000).then(()=>false)]);
        await sleep(1800);
        const sample=await page.evaluate(()=>{
          const m=window.__grCls,nav=performance.getEntriesByType('navigation')[0];
          const cpqRequests=performance.getEntriesByType('resource').filter(e=>new URL(e.name,location.href).pathname.startsWith('/api/cpq/')).map(e=>({start:e.startTime,end:e.responseEnd}));
          return {supported:m.supported,cls:m.cls,lcpMs:m.lcp,ttfbMs:nav.responseStart,events:m.events,changes:m.changes,cpqRequests,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth};
        });
        const result={width,attempt,...sample,issues};samples.push(result);
        console.log('CLS PRODUCT',width,attempt,JSON.stringify({cls:sample.cls,lcpMs:sample.lcpMs,shifts:sample.events.length,issues:issues.length}));
        if(!sample.supported||!Number.isFinite(sample.cls)||sample.viewport!==width||sample.scrollWidth>width||issues.length)defects.push({width,attempt,issues,reason:'metrics, runtime or overflow'});
        if(attempt===1)await page.screenshot({path:path.join(out,`product-${width}.png`),timeout:20000,animations:'disabled'});
      }catch(e){defects.push({width,attempt,error:String(e.message).slice(0,500)});}
      finally{await ctx.close();}
    }
  }finally{await browser.close();fs.writeFileSync(path.join(out,'P26-product-cls.json'),JSON.stringify({scope:'Local production HTTP, synthetic DEMO-ARM-06, unthrottled, fresh context per visit, nine observations',samples,defects},null,2));}
  assert.equal(samples.length,9,'Nine product samples required');assert.equal(defects.length,0,'Inspect P26-product-cls.json for runtime defects');
}
