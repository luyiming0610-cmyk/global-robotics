// Local-only, invocation-owned demo. No existing .env or business DB is read.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "better-auth/crypto";
import { verifyReleaseBrowser } from "./release-browser.mjs";
import { seedShowcase, showcaseProducts } from "../prisma/seed-demo.mjs";
const require=createRequire(import.meta.url),root=fs.realpathSync(process.cwd());
assert.equal(path.basename(root).toLowerCase(),"global-robotics");
const sys=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|pathext|comspec|appdata|localappdata|docker_config|docker_context|docker_host|docker_tls_verify|docker_cert_path|chromium_path)$/i.test(k)));
const verify=process.argv.includes("--verify");
const evidence=verify?path.resolve(process.argv[process.argv.indexOf("--verify")+1]??""):null;
assert.ok((!verify&&process.argv.length===2)||(verify&&process.argv.length===4&&path.dirname(evidence)===path.dirname(root)&&path.basename(evidence).startsWith("p26-release-")),"Usage: demo-local.mjs [--verify <owned evidence directory>]");
if(verify)assert.ok(fs.statSync(evidence).isDirectory());
const id=randomUUID(),name=`gr-p25-demo-${id}`,label="global-robotics.p25-demo",db=`p25_demo_${id.replaceAll("-","")}`,password=randomBytes(24).toString("hex");
let dir,child,childDone,pool,prisma,attempted=false,interrupted=false;
function cmd(program,args,{cwd=root,env=sys,allowFail=false,timeout=300000}={}){
  const r=spawnSync(program,args,{cwd,env,encoding:"utf8",timeout,maxBuffer:16*1024*1024,windowsHide:true});
  if((r.error||r.status!==0)&&!allowFail)throw Error(`${path.basename(program)} ${args[0]} failed (${r.error?.code??r.status})`);
  return r;
}
function owned(){const r=cmd("docker",["inspect","--format",`{{.Id}} {{index .Config.Labels "${label}"}}`,name],{allowFail:true,timeout:15000});if(r.status!==0){if(!r.error&&/no such (object|container)/i.test(r.stderr??""))return null;throw Error("Cannot verify demo container ownership");}const [cid,mark]=r.stdout.trim().split(/\s+/);assert.match(cid,/^[a-f0-9]{64}$/);assert.equal(mark,id);return cid;}
function stopChild(){if(child&&child.exitCode===null&&child.signalCode===null){if(process.platform==="win32")cmd("taskkill",["/PID",String(child.pid),"/T","/F"],{allowFail:true,timeout:15000});else try{process.kill(-child.pid,"SIGTERM");}catch{/* already exited */}}}
function terminate(){interrupted=true;stopChild();}
process.on("SIGINT",terminate);process.on("SIGTERM",terminate);
function copy(rel){const f=path.join(root,rel);assert.ok(fs.existsSync(f),`Missing ${rel}`);fs.cpSync(f,path.join(dir,rel),{recursive:true});}
async function checkPort(port){const server=createServer();await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(port,"127.0.0.1",resolve);});await new Promise(resolve=>server.close(resolve));}
try{
  await checkPort(3010);assert.equal(owned(),null);const image=cmd("docker",["image","inspect","--format","{{.Id}}","postgres:17-bookworm"]).stdout.trim();assert.match(image,/^sha256:[a-f0-9]{64}$/);
  const next=path.join(root,".next");fs.mkdirSync(next,{recursive:true});assert.ok(!fs.lstatSync(next).isSymbolicLink());dir=fs.mkdtempSync(path.join(next,"p25-demo-"));
  for(const rel of ["app","components","config","lib","types","data","generated","prisma","prisma.config.ts","package.json","package-lock.json","tsconfig.json"])copy(rel);
  const cfg=fs.readFileSync(path.join(root,"next.config.ts"),"utf8");assert.equal(cfg.split("turbopack: {").length,2);fs.writeFileSync(path.join(dir,"next.config.ts"),cfg.replace("turbopack: {",`turbopack: { root: ${JSON.stringify(root)},`));
  fs.mkdirSync(path.join(dir,"public/product-images"),{recursive:true});copy("public/demo-assets");
  for(const asset of ["robotics-concept-hero.webp","mobile-robot-concept.webp","automation-concept.webp","cobot-concept.webp","vision-concept.webp"])if(fs.existsSync(path.join(root,"public",asset)))copy(`public/${asset}`);
  for(const [asset] of showcaseProducts)fs.copyFileSync(path.join(dir,`public/demo-assets/${asset}.webp`),path.join(dir,`public/product-images/p25-showcase-${asset}.webp`));
  attempted=true;cmd("docker",["run","-d","--pull=never","--name",name,"--label",`${label}=${id}`,"-p","127.0.0.1::5432","--env","POSTGRES_PASSWORD","--env",`POSTGRES_DB=${db}`,image],{env:{...sys,POSTGRES_PASSWORD:password}});
  assert.ok(owned());const ports=JSON.parse(cmd("docker",["inspect","--format","{{json .NetworkSettings.Ports}}",name]).stdout);assert.equal(ports["5432/tcp"][0].HostIp,"127.0.0.1");const port=Number(ports["5432/tcp"][0].HostPort);assert.ok(Number.isInteger(port)&&port>0&&port<=65535);
  const url=`postgresql://postgres:${password}@127.0.0.1:${port}/${db}`;
  pool=new Pool({connectionString:url,connectionTimeoutMillis:1500});pool.on("error",()=>{});
  let ready=false;const deadline=Date.now()+60000;while(Date.now()<deadline&&!interrupted){try{const r=(await pool.query("SELECT current_database() AS db,current_setting('server_version_num')::int AS version")).rows[0];assert.equal(r.db,db);assert.ok(r.version>=170000&&r.version<180000);ready=true;break;}catch{await sleep(250);}}assert.ok(ready&&!interrupted,"isolated database unavailable");
  const origin="http://127.0.0.1:3010",env={...sys,NODE_ENV:"development",DATABASE_URL:url,DIRECT_URL:url,BETTER_AUTH_SECRET:randomBytes(32).toString("hex"),BETTER_AUTH_URL:origin,PUBLIC_SITE_ORIGIN:"",BUILT_SITE_ORIGIN:"",NEXT_TELEMETRY_DISABLED:"1",PRODUCTION_RFQ_ENABLED:"false",MAIL_NOTIFICATIONS_ENABLED:"false",RESEND_API_KEY:"",OPS_ALERT_WEBHOOK_URL:""};
  const migrate=cmd(process.execPath,[path.join(root,"node_modules/prisma/build/index.js"),"migrate","deploy","--config",path.join(dir,"prisma.config.ts")],{cwd:dir,env});console.log(migrate.stdout.split(/\r?\n/).filter(l=>/migration|applied/i.test(l)).slice(-3).join("\n"));
  assert.equal(Number((await pool.query('SELECT count(*) AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')).rows[0].n),40);
  const {PrismaClient}=require("../generated/prisma/client.ts");prisma=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  const products=await seedShowcase(prisma);assert.equal(products.length,5);
  const config=await prisma.productConfiguration.create({data:{productId:products[0].id,version:1,status:"ACTIVE",minQuantity:1,maxQuantity:100}});
  await prisma.productOptionGroup.createMany({data:[{configurationId:config.id,key:"controller",label:"Controller",minSelections:1,maxSelections:1},{configurationId:config.id,key:"tooling",label:"Tooling",minSelections:0,maxSelections:2}]});
  await prisma.productOption.createMany({data:[["basic","controller","Standard controller"],["advanced","controller","Advanced controller"],["gripper","tooling","Gripper"],["vision","tooling","Vision module"]].map(([key,groupKey,label])=>({configurationId:config.id,key,groupKey,label,minUnits:1,maxUnits:1}))});
  await prisma.configurationRule.create({data:{configurationId:config.id,kind:"REQUIRES",sourceKey:"vision",targetKey:"advanced"}});
  const book=await prisma.priceBook.create({data:{configurationId:config.id,version:1,currency:"USD",status:"ACTIVE",isPublic:true,basePrice:"1000.00",effectiveFrom:new Date(Date.now()-3600000)}});
  await prisma.optionPrice.createMany({data:[["basic","0.00"],["advanced","100.00"],["gripper","80.00"],["vision","150.00"]].map(([optionKey,unitPrice])=>({bookId:book.id,configurationId:config.id,optionKey,unitPrice}))});
  await prisma.tierPrice.create({data:{bookId:book.id,minQuantity:3,unitPrice:"900.00"}});await prisma.pricingPolicy.create({data:{bookId:book.id,productDiscountBps:0,taxBps:0,shippingFlat:"0.00",shippingPerUnit:"0.00",shippingTaxable:false}});
  const logins=[];for(const [email,displayName,approvalRole] of [["sales-demo@example.invalid","Demo sales requester","REQUESTER"],["reviewer-demo@example.invalid","Demo independent approver","REVIEWER"]]){
    const pass=randomBytes(15).toString("hex"),u=await prisma.user.create({data:{id:randomUUID(),name:displayName,email,emailVerified:true,role:"admin",quotationApprovalRole:approvalRole}});await prisma.account.create({data:{id:randomUUID(),userId:u.id,accountId:u.id,providerId:"credential",password:await hashPassword(pass)}});logins.push({email,password:pass});
  }
  await prisma.$disconnect();prisma=null;await pool.end();pool=null;
  if(interrupted)throw Error("Interrupted");
  const nextCli=path.join(root,"node_modules/next/dist/bin/next");
  const startWeb=(mode,webEnv)=>{child=spawn(process.execPath,[nextCli,mode,"--hostname","127.0.0.1","--port","3010"],{cwd:dir,env:webEnv,stdio:"inherit",windowsHide:true,detached:process.platform!=="win32"});const done=new Promise(resolve=>{child.once("error",()=>resolve(-1));child.once("close",resolve);});childDone=done;return done;};
  const readyWeb=async()=>{const until=Date.now()+90000;while(Date.now()<until&&!interrupted){const res=await fetch(origin+"/api/products",{signal:AbortSignal.timeout(5000)}).catch(()=>null);if(res?.ok){const body=await res.json();assert.equal(body.products?.length??body.items?.length??(Array.isArray(body)?body.length:undefined),5,"demo public product count");return;}assert.ok(child.exitCode===null&&child.signalCode===null,"web process exited");await sleep(250);}throw Error("Demo web readiness timeout");};
  const shutdown=async done=>{stopChild();const stopped=await Promise.race([done.then(()=>true),sleep(20000).then(()=>false)]);assert.ok(stopped,"owned Next process did not stop");await checkPort(3010);child=null;childDone=null;};
  if(!verify){
    const done=startWeb("dev",env);
    console.log("LOCAL SHOWCASE ONLY: http://127.0.0.1:3010/products");console.log("Admin login: http://127.0.0.1:3010/admin/login");console.log("Temporary local credentials; do not upload the following lines:",JSON.stringify(logins));console.log("Five synthetic products; CPQ demo on DEMO-ARM-06. Real auth/independent approval. Ctrl+C stops and removes this demo.");
    const code=await done;if(code!==0&&!interrupted)throw Error("Local preview stopped unexpectedly");
  }else{
    console.log("P26 DEMO VERIFY: isolated dev login; credentials suppressed");
    const devDone=startWeb("dev",env);await readyWeb();
    for(const login of logins){const res=await fetch(origin+"/api/auth/sign-in/email",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(login),signal:AbortSignal.timeout(20000)});assert.ok(res.ok,"demo account authentication failed: HTTP "+res.status);assert.ok(res.headers.get("set-cookie"),"demo session cookie missing");await res.arrayBuffer();}
    console.log("P26 TWO DEMO ACCOUNTS AUTHENTICATED");
    const cpqUrl=origin+"/api/cpq/"+products[0].id;
    const definition=await fetch(cpqUrl,{signal:AbortSignal.timeout(15000)});assert.equal(definition.status,200);assert.equal((await definition.json()).configuration?.id,config.id);
    const price=async(selections)=>fetch(cpqUrl,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({quantity:3,configuration:{configurationId:config.id,currency:"USD",selections}}),signal:AbortSignal.timeout(15000)});
    const valid=await price([{key:"advanced",units:1}]);assert.equal(valid.status,200);const priced=(await valid.json()).price;assert.equal(priced?.unitPrice,"1000.00");assert.equal(priced?.total,"3000.00");
    const invalid=await price([{key:"basic",units:1},{key:"vision",units:1}]);assert.equal(invalid.status,400);assert.equal((await invalid.json()).price,null);
    console.log("P26 DEMO CPQ TIER + DEPENDENCY VALIDATION PASS (synthetic USD 3000.00)");
    await shutdown(devDone);assert.ok(!interrupted);
    // Real auth requires HTTPS in production. The local HTTP lab only measures public pages.
    const prodEnv={...env,NODE_ENV:"production",BETTER_AUTH_URL:"https://127.0.0.1:3010"};
    console.log("P26 ISOLATED PRODUCTION BUILD");const b=spawnSync(process.execPath,[nextCli,"build"],{cwd:dir,env:prodEnv,stdio:"inherit",timeout:600000,windowsHide:true});assert.ok(!b.error&&b.status===0,"isolated production build failed");assert.ok(!interrupted);
    const prodDone=startWeb("start",prodEnv);await readyWeb();await verifyReleaseBrowser(origin,evidence);await shutdown(prodDone);
    console.log("P26 PRODUCTION BROWSER ACCEPTANCE PASS");
  }
}catch(error){console.error("DEMO STOPPED:",String(error?.message??error).split(password).join("[redacted]"));process.exitCode=1;}
finally{
  terminate();if(childDone){const stopped=await Promise.race([childDone.then(()=>true),sleep(20000).then(()=>false)]);if(!stopped){console.error("Owned web process cleanup not confirmed");process.exitCode=1;}}await prisma?.$disconnect().catch(()=>{});await pool?.end().catch(()=>{});
  if(attempted){try{const cid=owned();if(cid)cmd("docker",["rm","-f","-v",cid],{timeout:30000});assert.equal(owned(),null);console.log("Owned demo database removed.");}catch{console.error("Manual inspection required for owned demo:",name);process.exitCode=1;}}
  if(dir){try{assert.equal(path.dirname(dir),path.join(root,".next"));assert.ok(path.basename(dir).startsWith("p25-demo-"));fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});console.log("Owned demo source copy removed.");}catch{console.error("Demo directory retained:",dir);process.exitCode=1;}}
}
