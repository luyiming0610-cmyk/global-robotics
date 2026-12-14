// Bounded local production browser measurements. No customer data or external origin.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
export async function verifyReleaseBrowser(origin, out) {
  if(process.env.GR_RELEASE_CLS_ONLY==='1'){const {verifyProductCls}=await import('./release-cls.mjs');return verifyProductCls(origin,out);}
  assert.equal(origin, 'http://127.0.0.1:3010');
  const exe = [process.env.CHROMIUM_PATH, chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
  assert.ok(exe,'Set CHROMIUM_PATH to installed Chrome or Edge');
  const browser = await chromium.launch({executablePath:exe,headless:true,timeout:30000});
  const samples=[], defects=[];
  const routes=[['home','/'],['catalog','/products'],['product','/products/p25-showcase-arm'],['selection','/product-selection'],['rfq','/rfq'],['login','/admin/login']];
  try {
    for (const width of [390,768,1440]) for (const [name,route] of routes) {
      const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
      try {
        const page=await ctx.newPage();page.setDefaultTimeout(12000);
        const issues=[];
        page.on('pageerror',e=>issues.push({kind:'pageerror',type:e.name,message:e.message.slice(0,240)}));
        page.on('console',m=>{if(m.type()==='error')issues.push({kind:'console-error',message:m.text().slice(0,240)});});
        page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(origin))issues.push({kind:'http',status:r.status(),path:new URL(r.url()).pathname});});
        page.on('requestfailed',r=>{if(r.failure()?.errorText!=='net::ERR_ABORTED')issues.push({kind:'request-failed',path:new URL(r.url()).pathname,error:r.failure()?.errorText});});
        await ctx.route('**/*',r=>{const url=new URL(r.request().url());return ['http:','https:'].includes(url.protocol)&&url.origin!==origin?r.abort():r.continue();});
        await page.addInitScript(()=>{
          localStorage.setItem('gr-locale','en');localStorage.setItem('gr-traffic-consent','no');
          const m={lcp:null,cls:0,session:0,start:0,last:0,longTasks:0};window.__grReleaseMetrics=m;
          try{new PerformanceObserver(list=>{for(const e of list.getEntries())m.lcp=e.startTime;}).observe({type:'largest-contentful-paint',buffered:true});}catch{/* reported as unavailable */}
          try{new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput){if(!m.start||e.startTime-m.last>1000||e.startTime-m.start>5000){m.start=e.startTime;m.session=0;}m.last=e.startTime;m.session+=e.value;m.cls=Math.max(m.cls,m.session);}}).observe({type:'layout-shift',buffered:true});}catch{/* unsupported browser */}
          try{new PerformanceObserver(list=>{m.longTasks+=list.getEntries().length;}).observe({type:'longtask',buffered:true});}catch{/* unsupported browser */}
        });
        console.log('P26 PRODUCTION PAGE START',name,width);
        const res=await page.goto(origin+route,{waitUntil:'load',timeout:45000});assert.equal(res?.status(),200);
        await page.getByRole('heading',{level:1}).first().waitFor({state:'visible',timeout:15000});
        if(name==='catalog')for(const model of ['Demo industrial robotic arm','Demo collaborative robot','Demo autonomous mobile robot','Demo machine vision system','Demo automation workcell'])await page.getByRole('heading',{name:model,exact:true}).waitFor({timeout:15000});
        if(name==='product')await page.getByRole('heading',{name:'Demo industrial robotic arm',exact:true}).waitFor({timeout:15000});
        await Promise.race([page.evaluate(()=>document.fonts.ready.then(()=>true)),sleep(5000).then(()=>false)]);
        await sleep(1200);
        const data=await page.evaluate(()=>{
          const nav=performance.getEntriesByType('navigation')[0], entries=performance.getEntriesByType('resource');const m=window.__grReleaseMetrics;
          const visible=el=>{const b=el.getBoundingClientRect();return b.width>0&&b.height>0&&getComputedStyle(el).visibility!=='hidden';};
          const byType={};for(const e of entries){const type=e.initiatorType;byType[type]=(byType[type]??0)+e.transferSize;}
          const broken=[...document.images].filter(i=>visible(i)&&i.complete&&!i.naturalWidth).map(i=>({alt:i.alt,path:new URL(i.currentSrc||i.src,location.href).pathname}));
          return {ttfbMs:nav.responseStart,domContentLoadedMs:nav.domContentLoadedEventEnd,loadMs:nav.loadEventEnd,lcpMs:m.lcp,cls:m.cls,longTasks:m.longTasks,transferBytes:nav.transferSize+entries.reduce((a,e)=>a+e.transferSize,0),resourceCount:entries.length,byType,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,brokenImages:broken,lang:document.documentElement.lang,missingImageAlt:[...document.images].filter(i=>!i.hasAttribute('alt')).length,h1:document.querySelector('h1')?.textContent?.trim()};
        });
        const result={name,route,width,...data,issues};samples.push(result);
        if(data.scrollWidth>width||data.brokenImages.length||issues.length||data.missingImageAlt)defects.push({name,width,scrollWidth:data.scrollWidth,brokenImages:data.brokenImages,issues,missingImageAlt:data.missingImageAlt});
        // Lab budgets are review flags, not invented field data or production SLA.
        if(data.lcpMs===null||data.lcpMs>2500||data.cls>0.1)result.review='LCP missing/>2500ms or CLS>0.1; investigate';
        await page.screenshot({path:path.join(out,`${name}-${width}.png`),timeout:20000,animations:'disabled'});
        console.log('P26 PRODUCTION PAGE RESULT',name,width,JSON.stringify({lcpMs:data.lcpMs,cls:data.cls,transferBytes:data.transferBytes,issues:issues.length}));
        if(name==='home'&&width===1440){
          // Verify the real language switch and keyboard-operable More menu, after measurement.
          await page.locator('.gr-header-more[data-gr-menu-ready="true"]').waitFor({state:'attached',timeout:10000});
          await page.getByRole('button',{name:'简体中文',exact:true}).click();
          await page.waitForFunction(()=>document.documentElement.lang.toLowerCase().startsWith('zh'),undefined,{timeout:10000});
          const menu=page.locator('.gr-header-more summary');await menu.focus();await page.keyboard.press('Enter');
          assert.ok(await page.locator('.gr-header-more[open]').count(),'More opens by keyboard');await page.keyboard.press('Escape');
          await page.waitForFunction(()=>!document.querySelector('.gr-header-more[open]'),undefined,{timeout:5000});
          await page.screenshot({path:path.join(out,'home-zh-1440.png'),timeout:20000,animations:'disabled'});
          if(issues.length&&!defects.some(d=>d.name===name&&d.width===width))defects.push({name,width,issues});
        }
      } catch(e){defects.push({name,width,error:String(e.message).slice(0,500)});}
      finally{await ctx.close();}
    }
  } finally {await browser.close();fs.writeFileSync(path.join(out,'P26-browser.json'),JSON.stringify({scope:'Local Next.js production-mode HTTP public-page lab; one fresh browser context per page/viewport, no throttling, no field INP or hosting/TLS certification',samples,defects},null,2));}
  assert.equal(samples.length,18,'18 production page observations required');assert.equal(defects.length,0,'Production browser defects: inspect P26-browser.json');
}
