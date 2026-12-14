// Only invocation-owned disposable PostgreSQL 17. No existing DB or .env URL.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Pool } from "pg";

const require=createRequire(import.meta.url),root=fs.realpathSync(process.cwd());
const id=process.env.GR_P23_FIXTURE_ID;
assert.match(id??"",/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
const parent=fs.realpathSync(process.env.GR_P23_TEMP_ROOT??"");
assert.equal(path.dirname(parent),path.dirname(root));assert.ok(path.basename(parent).startsWith(`p23-fixture-${id}-`));
const name=`gr-p23-${id}`,label="global-robotics.p23-fixture",db="p23_fixture",appRole="p23_app";
const ownerPassword=randomBytes(24).toString("hex"),appPassword=randomBytes(24).toString("hex");
const systemEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|pathext|comspec|appdata|localappdata|docker_config|docker_context|docker_host|docker_tls_verify|docker_cert_path)$/i.test(k)));
let phase="preflight",attempted=false,admin,app,prisma,failed=false,interrupted=false;
process.on("SIGINT",()=>{interrupted=true;});process.on("SIGTERM",()=>{interrupted=true;});
function step(value){phase=value;console.log("CPQ DB STEP:",value);}
function redact(s){return String(s??"").split(ownerPassword).join("[fixture secret]").split(appPassword).join("[fixture secret]");}
function command(program,args,{env=systemEnv,cwd=root,input,timeout=120000,allowFail=false,cleanup=false}={}){
  if(interrupted&&!cleanup)throw Error("CPQ integration interrupted");
  const r=spawnSync(program,args,{cwd,env,input,timeout,encoding:"utf8",windowsHide:true,maxBuffer:16*1024*1024});
  if(r.error||r.status!==0){if(allowFail)return r;throw Error(`${path.basename(program)} ${args[0]} failed: ${redact(r.stderr).slice(-2500)} (${r.error?.code??r.status})`);}return r;
}
function docker(args,opts){return command("docker",args,opts);}
function owned(){const r=docker(["container","inspect","--format",`{{.Id}} {{index .Config.Labels "${label}"}}`,name],{allowFail:true,cleanup:true});if(r.status!==0){if(!r.error&&/no such (container|object)/i.test(r.stderr??""))return null;throw Error("Unable to inspect owned CPQ fixture");}const [cid,tag]=r.stdout.trim().split(/\s+/);assert.match(cid,/^[a-f0-9]{64}$/);assert.equal(tag,id);return cid;}
function pool(port,user,password){const p=new Pool({host:"127.0.0.1",port,database:db,user,password,ssl:false,max:5,connectionTimeoutMillis:2000,statement_timeout:20000,options:"-c TimeZone=UTC"});p.on("error",()=>console.error("CPQ fixture idle connection error"));return p;}
const first=async(p,q,v=[]) => (await p.query(q,v)).rows[0];
const countSnapshots=async()=>Number((await first(admin,"SELECT count(*) AS n FROM cpq_pricing_snapshots")).n);
async function sqlReject(fn,code){await assert.rejects(fn,e=>e.code===code);}
async function cpqReject(fn,code){await assert.rejects(fn,e=>e.message===code||e.code===code);}
async function fingerprints(dbPool=admin){const tables=(await dbPool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations' ORDER BY tablename")).rows.map(r=>r.tablename);const result={};for(const table of tables){const q='"'+table.replaceAll('"','""')+'"';result[table]=await first(dbPool,`SELECT count(*)::text AS n,md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) AS digest FROM ${q} t`);}return result;}
const uid=()=>randomUUID();
const ids={product:uid(),company:uid(),company2:uid(),contact:uid(),contact2:uid(),inquiry:uid(),inquiry2:uid(),item:uid(),item2:uid(),quote:uid(),revision:uid(),actor:uid(),actor2:uid(),banned:uid(),analyst:uid(),config:uid(),otherConfig:uid(),book:uid(),agreement:uid()};
try{
  step("Docker ownership and database identity");docker(["version","--format","{{.Server.Version}}"]);assert.equal(owned(),null);
  const image=docker(["image","inspect","--format","{{.Id}}","postgres:17-bookworm"]).stdout.trim();assert.match(image,/^sha256:[a-f0-9]{64}$/);
  attempted=true;docker(["run","--detach","--pull=never","--name",name,"--label",`${label}=${id}`,"--publish","127.0.0.1::5432","--env","POSTGRES_PASSWORD","--env",`POSTGRES_DB=${db}`,image],{env:{...systemEnv,POSTGRES_PASSWORD:ownerPassword}});
  assert.ok(owned());const ports=JSON.parse(docker(["inspect","--format","{{json .NetworkSettings.Ports}}",name]).stdout);assert.equal(ports["5432/tcp"].length,1);assert.equal(ports["5432/tcp"][0].HostIp,"127.0.0.1");const port=Number(ports["5432/tcp"][0].HostPort);assert.ok(Number.isInteger(port)&&port>0&&port<=65535);
  admin=pool(port,"postgres",ownerPassword);let identity;const deadline=Date.now()+60000;while(Date.now()<deadline){if(interrupted)throw Error("Interrupted");try{identity=await first(admin,"SELECT current_database() AS db,current_user AS role,current_setting('server_version_num')::int AS version");break;}catch{await sleep(250);}}
  assert.ok(identity);assert.equal(identity.db,db);assert.equal(identity.role,"postgres");assert.ok(identity.version>=170000&&identity.version<180000);
  step("actual Prisma deploy of 36 baseline migrations");
  const migrationDir=path.join(parent,"migrations");fs.mkdirSync(migrationDir);const source=path.join(root,"prisma","migrations");const allNames=fs.readdirSync(source,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^\d{14}_/.test(e.name)).map(e=>e.name).sort();const names=allNames.slice(0,37);assert.equal(names.length,37);assert.equal(names.at(-1),"20261213000300_cpq_foundation");const managementMigration=allNames[37];if(managementMigration)assert.equal(managementMigration,"20261213000400_cpq_management");const draftMigration=allNames[38];assert.equal(draftMigration,"20261213000500_cpq_quotation_draft");const commercialMigration=allNames[39];assert.equal(commercialMigration,"20261213000600_cpq_commercial_release");assert.equal(allNames.length,40);
  fs.copyFileSync(path.join(source,"migration_lock.toml"),path.join(migrationDir,"migration_lock.toml"));for(const n of names.slice(0,-1))fs.cpSync(path.join(source,n),path.join(migrationDir,n),{recursive:true});
  const config=path.join(parent,"prisma.config.ts"),schema=path.join(parent,"schema.prisma");fs.copyFileSync(path.join(root,"prisma","schema.prisma"),schema);fs.writeFileSync(config,`export default {schema:${JSON.stringify(schema)},migrations:{path:${JSON.stringify(migrationDir)}},datasource:{url:process.env.DATABASE_URL}};\n`);
  const url=`postgresql://postgres:${ownerPassword}@127.0.0.1:${port}/${db}`,cli=path.join(root,"node_modules","prisma","build","index.js");
  const migrate=(action)=>command(process.execPath,[cli,"migrate",action,"--config",config],{cwd:parent,env:{...systemEnv,DATABASE_URL:url,DIRECT_URL:url,PRISMA_HIDE_UPDATE_MESSAGE:"1"},timeout:300000});
  migrate("deploy");const history=async()=> (await admin.query("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name")).rows.map(r=>r.migration_name);assert.deepEqual(await history(),names.slice(0,-1));
  step("seed populated legacy business data and restricted application role");
  for(const [actor,role,banned] of [[ids.actor,"sales",false],[ids.actor2,"sales",false],[ids.banned,"admin",true],[ids.analyst,"analyst",false]])await admin.query('INSERT INTO "user"(id,name,email,role,banned,"updatedAt") VALUES ($1,\'Fixture\',$2,$3,$4,now())',[actor,`${actor}@example.invalid`,role,banned]);
  await admin.query('INSERT INTO products(id,slug,"modelCode",name,category,"isPublished","updatedAt") VALUES ($1,\'p23-fixture\',\'P23-FIXTURE\',\'Robot fixture\',\'robotic-arms\',true,now())',[ids.product]);
  for(const [company,contact,inquiry,item,owner] of [[ids.company,ids.contact,ids.inquiry,ids.item,ids.actor],[ids.company2,ids.contact2,ids.inquiry2,ids.item2,ids.actor2]]){
    await admin.query('INSERT INTO companies(id,name,country,"ownerId","updatedAt") VALUES ($1,\'Fixture company\',\'DE\',$2,now())',[company,owner]);
    await admin.query('INSERT INTO contacts(id,"companyId","fullName",email,"updatedAt") VALUES ($1,$2,\'Fixture contact\',$3,now())',[contact,company,`${contact}@example.invalid`]);
    await admin.query('INSERT INTO inquiries(id,"companyId","contactId",application,"updatedAt") VALUES ($1,$2,$3,\'Fixture inquiry\',now())',[inquiry,company,contact]);
    await admin.query('INSERT INTO inquiry_items(id,"inquiryId","productId",quantity) VALUES ($1,$2,$3,3)',[item,inquiry,ids.product]);
  }
  await admin.query('INSERT INTO quotations(id,"inquiryId","quotationNumber","updatedAt") VALUES ($1,$2,\'P23-LEGACY\',now())',[ids.quote,ids.inquiry]);
  await admin.query('INSERT INTO quotation_lines(id,"quotationId",description,quantity,"unitPrice") VALUES ($1,$2,\'Legacy robot\',3,19.95)',[uid(),ids.quote]);
  await admin.query('INSERT INTO quotation_revisions(id,"quotationId",version,snapshot,"reviewedById") VALUES ($1,$2,1,$3::jsonb,$4)',[ids.revision,ids.quote,JSON.stringify({currency:"USD",lines:[{quantity:3,unitPrice:"19.95"}]}),ids.actor]);
  await admin.query('INSERT INTO sales_orders("quotationId",version,"purchaseReference") VALUES ($1,1,\'P23-LEGACY-PO\')',[ids.quote]);
  await admin.query(`CREATE ROLE ${appRole} LOGIN PASSWORD '${appPassword}'; GRANT CONNECT ON DATABASE ${db} TO ${appRole}; GRANT USAGE ON SCHEMA public TO ${appRole}; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${appRole}; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appRole}; ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO ${appRole}; REVOKE ALL ON _prisma_migrations FROM ${appRole}; GRANT SELECT ON _prisma_migrations TO ${appRole}`);
  const before=await fingerprints();assert.ok(Object.keys(before).length>20);
  step("actual incremental migration and historical fingerprints");fs.cpSync(path.join(source,names.at(-1)),path.join(migrationDir,names.at(-1)),{recursive:true});migrate("deploy");migrate("status");assert.deepEqual(await history(),names);const after=await fingerprints();for(const key of Object.keys(before))assert.deepEqual(after[key],before[key],`Historical table changed: ${key}`);assert.equal(Object.keys(after).length-Object.keys(before).length,10);
  console.log("P23.1 PRISMA 36→37 + ALL HISTORICAL TABLE FINGERPRINTS PASS");
  app=pool(port,appRole,appPassword);const appIdentity=await first(app,"SELECT current_database() AS db,current_user AS role");assert.deepEqual(appIdentity,{db,role:appRole});
  process.env.DATABASE_URL=`postgresql://${appRole}:${appPassword}@127.0.0.1:${port}/${db}`;process.env.NODE_ENV="test";
  ({prisma}=require("../lib/prisma.ts"));const {createInquiryPricingSnapshot,cpqSnapshotHash}=require("../lib/cpq-server.ts");
  const start=new Date(Date.now()-86400000),end=new Date(Date.now()+86400000);
  step("actual generated Prisma client and configuration/price model writes");
  await prisma.productConfiguration.create({data:{id:ids.config,productId:ids.product,version:1,status:"ACTIVE",minQuantity:1,maxQuantity:1000000}});
  await prisma.productConfiguration.create({data:{id:ids.otherConfig,productId:ids.product,version:2,minQuantity:1,maxQuantity:1000000}});
  await prisma.productOptionGroup.createMany({data:[{configurationId:ids.config,key:"controller",label:"Controller",minSelections:1,maxSelections:1},{configurationId:ids.config,key:"tools",label:"Tools",minSelections:0,maxSelections:2},{configurationId:ids.otherConfig,key:"other",label:"Other",minSelections:0,maxSelections:1}]});
  await prisma.productOption.createMany({data:[{configurationId:ids.config,key:"advanced",groupKey:"controller",label:"Advanced",minUnits:1,maxUnits:1},{configurationId:ids.config,key:"basic",groupKey:"controller",label:"Basic",minUnits:1,maxUnits:1},{configurationId:ids.config,key:"gripper",groupKey:"tools",label:"Gripper",minUnits:1,maxUnits:3},{configurationId:ids.config,key:"welder",groupKey:"tools",label:"Welder",minUnits:1,maxUnits:1},{configurationId:ids.otherConfig,key:"foreign",groupKey:"other",label:"Foreign",minUnits:1,maxUnits:1}]});
  await prisma.configurationRule.createMany({data:[{id:uid(),configurationId:ids.config,kind:"REQUIRES",sourceKey:"gripper",targetKey:"advanced"},{id:uid(),configurationId:ids.config,kind:"EXCLUDES",sourceKey:"gripper",targetKey:"welder"}]});
  await prisma.priceBook.create({data:{id:ids.book,configurationId:ids.config,version:1,currency:"USD",status:"ACTIVE",basePrice:"100.00",effectiveFrom:start,effectiveUntil:end}});
  await prisma.optionPrice.createMany({data:[["advanced","12.50"],["basic","0.00"],["gripper","2.50"],["welder","15.00"]].map(([optionKey,unitPrice])=>({bookId:ids.book,configurationId:ids.config,optionKey,unitPrice}))});
  await prisma.tierPrice.createMany({data:[{bookId:ids.book,minQuantity:3,unitPrice:"90.00"},{bookId:ids.book,minQuantity:10,unitPrice:"85.00"}]});
  await prisma.customerAgreement.create({data:{id:ids.agreement,bookId:ids.book,companyId:ids.company,version:1,status:"ACTIVE",basePrice:"80.00",discountBps:800,effectiveFrom:start,effectiveUntil:end}});
  await prisma.pricingPolicy.create({data:{bookId:ids.book,productDiscountBps:500,taxBps:1000,shippingFlat:"5.00",shippingPerUnit:"1.00",shippingTaxable:true}});
  await prisma.productMetricValue.create({data:{productId:ids.product,key:"payloadKg",value:"5.500000"}});
  const attr=await prisma.productAttributeDefinition.create({data:{category:"robotic-arms",key:"precision",label:"Precision",kind:"NUMBER",standardUnit:"mm",allowedUnits:["mm"],options:[]}});
  await prisma.productAttributeValue.create({data:{productId:ids.product,attributeId:attr.id,numberValue:"0.100000"}});
  const raw={currency:"USD",selections:[{key:"advanced",units:1},{key:"gripper",units:2}]};
  step("server-derived product, quantity, agreement and decimal calculation");
  const quote=await createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,raw);assert.equal(quote.payload.total,"304.81");assert.equal(quote.payload.netUnitPrice,"89.70");assert.equal(quote.payload.agreementId,ids.agreement);assert.equal(quote.payload.product.metrics[0].value,"5.500000");assert.equal(quote.payload.product.attributes[0].numberValue,"0.100000");
  const saved=await prisma.pricingSnapshot.findUniqueOrThrow({where:{id:quote.id}});assert.equal(saved.total.toFixed(2),"304.81");assert.equal(saved.contentHash,quote.contentHash);assert.equal(cpqSnapshotHash(saved.payload),quote.contentHash);
  const other=await createInquiryPricingSnapshot(ids.actor2,ids.inquiry2,ids.item2,raw);assert.equal(other.payload.agreementId,null);assert.equal(other.payload.total,"345.80");
  console.log("P23.2–3 ACTUAL PRISMA CONFIGURATION + SCOPED EXACT PRICING + JSONB HASH PASS");
  step("authorization, input forgery and invalid configuration rollback");
  const baseline=await countSnapshots();
  for(const actor of [ids.actor2,ids.banned,ids.analyst])await cpqReject(()=>createInquiryPricingSnapshot(actor,ids.inquiry,ids.item,raw),"SALES_ACCESS_DENIED");
  await cpqReject(()=>createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item2,raw),"INQUIRY_ITEM_NOT_AVAILABLE");
  await cpqReject(()=>createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,{...raw,total:"0.01"}),"INVALID_REQUEST");
  await cpqReject(()=>createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,{currency:"USD",selections:[{key:"basic",units:1},{key:"gripper",units:1}]}),"INVALID_CONFIGURATION");
  await cpqReject(()=>createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,{...raw,currency:"EUR"}),"PRICE_NOT_AVAILABLE");assert.equal(await countSnapshots(),baseline);
  step("database constraints, cross-version relationships and immutable snapshot");
  await sqlReject(()=>app.query('UPDATE cpq_price_books SET "basePrice"=-1 WHERE id=$1',[ids.book]),"23514");
  await sqlReject(()=>app.query('UPDATE cpq_price_books SET "effectiveUntil"="effectiveFrom" WHERE id=$1',[ids.book]),"23514");
  await sqlReject(()=>app.query('UPDATE cpq_configurations SET status=\'ACTIVE\' WHERE id=$1',[ids.otherConfig]),"23505");
  await sqlReject(()=>app.query('INSERT INTO cpq_option_prices("bookId","configurationId","optionKey","unitPrice") VALUES ($1,$2,\'foreign\',1)',[ids.book,ids.otherConfig]),"23503");
  await sqlReject(()=>app.query('UPDATE cpq_pricing_snapshots SET total=1 WHERE id=$1',[quote.id]),"23514");
  await sqlReject(()=>app.query('DELETE FROM cpq_pricing_snapshots WHERE id=$1',[quote.id]),"23514");
  await sqlReject(()=>app.query('INSERT INTO cpq_pricing_snapshots(id,"configurationId","bookId","productId","companyId","inquiryItemId","actorId",currency,quantity,total,payload,"contentHash") SELECT $1,"configurationId","bookId","productId",$2,"inquiryItemId","actorId",currency,quantity,total,payload,"contentHash" FROM cpq_pricing_snapshots WHERE id=$3',[uid(),ids.company2,quote.id]),"23514");
  await sqlReject(()=>app.query('UPDATE _prisma_migrations SET applied_steps_count=0'),"42501");
  assert.equal(await countSnapshots(),baseline);
  step("overlap fail-closed and history after price change");
  const overlap=uid();await prisma.priceBook.create({data:{id:overlap,configurationId:ids.config,version:2,currency:"USD",status:"ACTIVE",basePrice:"1.00",effectiveFrom:start,effectiveUntil:end}});
  await cpqReject(()=>createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,raw),"AMBIGUOUS_PRICE_BOOK");await prisma.priceBook.update({where:{id:overlap},data:{status:"RETIRED"}});
  const overlapAgreement=uid();await prisma.customerAgreement.create({data:{id:overlapAgreement,bookId:ids.book,companyId:ids.company,version:2,status:"ACTIVE",discountBps:0,effectiveFrom:start,effectiveUntil:end}});
  await cpqReject(()=>createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,raw),"AMBIGUOUS_CUSTOMER_AGREEMENT");await prisma.customerAgreement.update({where:{id:overlapAgreement},data:{status:"RETIRED"}});assert.equal(await countSnapshots(),baseline);
  await prisma.customerAgreement.update({where:{id:ids.agreement},data:{basePrice:"100.00"}});
  const parallel=await Promise.all([createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,raw),createInquiryPricingSnapshot(ids.actor,ids.inquiry,ids.item,raw)]);assert.notEqual(parallel[0].id,parallel[1].id);assert.equal(parallel[0].payload.total,parallel[1].payload.total);assert.notEqual(parallel[0].payload.total,quote.payload.total);
  const original=await prisma.pricingSnapshot.findUniqueOrThrow({where:{id:quote.id}});assert.equal(original.total.toFixed(2),"304.81");assert.equal(cpqSnapshotHash(original.payload),quote.contentHash);assert.equal((await prisma.quotationRevision.findUniqueOrThrow({where:{id:ids.revision}})).snapshot.lines[0].unitPrice,"19.95");
  console.log("P23.1–3 PERMISSION + FORGERY + CONSTRAINTS + OVERLAP + CONCURRENT SNAPSHOT + IMMUTABLE HISTORY PASS");
  step("P23.4–5 upgrade 37→38 and verify old table fingerprints");
  if(managementMigration){
    const beforeManagement=await fingerprints();
    // Verified migration backup inside this invocation-owned PostgreSQL container.
    const archive="/tmp/cpq-management-pre-upgrade.dump",restoreDb="cpq_management_restore";
    docker(["exec",name,"pg_dump","-U","postgres","-d",db,"-Fc","-f",archive],{timeout:120000});
    docker(["exec",name,"pg_restore","--list",archive],{timeout:30000});
    docker(["exec",name,"createdb","-U","postgres",restoreDb],{timeout:30000});
    docker(["exec",name,"pg_restore","-U","postgres","-d",restoreDb,"--exit-on-error","--no-owner","--no-acl",archive],{timeout:120000});
    const restored=new Pool({host:"127.0.0.1",port,database:restoreDb,user:"postgres",password:ownerPassword,ssl:false,connectionTimeoutMillis:2000,statement_timeout:20000,options:"-c TimeZone=UTC"});
    try{assert.deepEqual(await fingerprints(restored),beforeManagement);assert.deepEqual((await restored.query("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name")).rows.map(r=>r.migration_name),names);}finally{await restored.end();}
    docker(["exec",name,"dropdb","-U","postgres",restoreDb],{timeout:30000});console.log("P23.4 PRE-UPGRADE ARCHIVE RESTORE + HISTORICAL FINGERPRINT PASS");
    fs.cpSync(path.join(source,managementMigration),path.join(migrationDir,managementMigration),{recursive:true});migrate("deploy");migrate("status");assert.deepEqual(await history(),[...names,managementMigration]);const afterManagement=await fingerprints();for(const key of Object.keys(beforeManagement))assert.deepEqual(afterManagement[key],beforeManagement[key],`Historical table changed: ${key}`);assert.equal(Object.keys(afterManagement).length-Object.keys(beforeManagement).length,2);
    // The admin authoring functions use the restricted runtime role.
    const {mutateCpq,configurationEditToken}=require("../lib/cpq-admin.ts");const {publicDefinition,publicPrice}=require("../lib/cpq-public.ts");const {POST:rfq}=require("../app/api/inquiries/route.ts");
    const adminId=uid();await prisma.user.create({data:{id:adminId,name:"CPQ admin",email:`${adminId}@example.invalid`,role:"admin"}});
    const p2=await prisma.product.create({data:{slug:"cpq-management-fixture",modelCode:"CPQ-MGMT",name:"Configured robot",category:"robotic-arms",isPublished:true}});
    const definition={minQuantity:1,maxQuantity:100,groups:[{key:"controller",label:"Controller",minSelections:1,maxSelections:1}],options:[{key:"advanced",groupKey:"controller",label:"Advanced",minUnits:1,maxUnits:1},{key:"basic",groupKey:"controller",label:"Basic",minUnits:1,maxUnits:1}],rules:[]};
    for(const denied of [ids.actor,ids.analyst,ids.banned])await cpqReject(()=>mutateCpq(denied,"configuration.create",{productId:p2.id,definition}),"NOT_AUTHORIZED");
    const cfg=await mutateCpq(adminId,"configuration.create",{productId:p2.id,definition});assert.equal(await publicDefinition(prisma,p2.id),null);
    const draft=await prisma.productConfiguration.findUniqueOrThrow({where:{id:cfg},include:{groups:true,options:true,rules:true}});const editToken=configurationEditToken(draft);
    await mutateCpq(adminId,"configuration.edit",{id:cfg,expectedHash:editToken,definition:{...definition,maxQuantity:200}});
    await cpqReject(()=>mutateCpq(adminId,"configuration.edit",{id:cfg,expectedHash:editToken,definition}),"INVALID_INPUT");
    await mutateCpq(adminId,"configuration.activate",{id:cfg,expectedStatus:"DRAFT"});assert.equal((await publicDefinition(prisma,p2.id)).maxQuantity,200);
    const priceData={configurationId:cfg,currency:"USD",isPublic:false,basePrice:"100.00",effectiveFrom:start.toISOString(),effectiveUntil:end.toISOString(),optionPrices:[{key:"advanced",unitPrice:"10.00"},{key:"basic",unitPrice:"0.00"}],tiers:[{minQuantity:3,unitPrice:"90.00"}],policy:{productDiscountBps:0,taxBps:0,shippingFlat:"0.00",shippingPerUnit:"0.00",shippingTaxable:false}};
    const book=await mutateCpq(adminId,"book.create",priceData);await mutateCpq(adminId,"book.activate",{id:book,expectedStatus:"DRAFT"});
    const selection={configurationId:cfg,currency:"USD",selections:[{key:"advanced",units:1}]};assert.equal(await publicPrice(p2.id,3,selection),null);
    const nextBook=await mutateCpq(adminId,"book.create",{...priceData,isPublic:true});await cpqReject(()=>mutateCpq(adminId,"book.activate",{id:nextBook,expectedStatus:"DRAFT"}),"INVALID_INPUT");
    const draftPolicy=await prisma.pricingPolicy.findUniqueOrThrow({where:{bookId:nextBook}});await mutateCpq(adminId,"policy.edit",{bookId:nextBook,expectedHash:configurationEditToken(draftPolicy),policy:{...priceData.policy,shippingFlat:"5.00"}});
    await mutateCpq(adminId,"book.retire",{id:book,expectedStatus:"ACTIVE"});await mutateCpq(adminId,"book.activate",{id:nextBook,expectedStatus:"DRAFT"});
    const agreement=await mutateCpq(adminId,"agreement.create",{bookId:nextBook,companyId:ids.company,basePrice:"1.00",discountBps:0,effectiveFrom:start.toISOString(),effectiveUntil:end.toISOString()});await mutateCpq(adminId,"agreement.activate",{id:agreement,expectedStatus:"DRAFT"});
    const publicResult=await publicPrice(p2.id,3,selection);assert.deepEqual(Object.keys(publicResult).sort(),["currency","quantity","total","unitPrice","validUntil"].sort());assert.equal(publicResult.total,"305.00");
    const auditRows=await prisma.cpqAdminAudit.findMany({where:{actorId:adminId}});assert.equal(auditRows.length,11);await sqlReject(()=>app.query('DELETE FROM cpq_admin_audits WHERE id=$1',[auditRows[0].id]),"23514");
    const submitKey=uid();const buyer={company:"CPQ fixture buyer",contact:"CPQ Contact",email:`${uid()}@example.invalid`,country:"DE",application:"Synthetic configuration inquiry",items:[{productId:p2.id,product:p2.modelCode,quantity:3,requirements:"Fixture",configuration:selection}]};
    const submit=(body,key=submitKey)=>rfq(new Request("http://localhost:3000/api/inquiries",{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":key,origin:"http://localhost:3000"},body:JSON.stringify(body)}));
    const bad={...buyer,items:[{...buyer.items[0],configuration:{...selection,selections:[]}}]};assert.equal((await submit(bad,uid())).status,400);assert.equal(await prisma.company.count({where:{name:buyer.company}}),0);
    assert.equal((await submit(buyer)).status,201);assert.equal((await submit({...buyer,items:[{...buyer.items[0],quantity:4}]})).status,409);const inquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:submitKey},include:{items:{include:{cpqConfiguration:true}}}});assert.equal(inquiry.items[0].cpqConfiguration.payload.selections[0].label,"Advanced");assert.equal(inquiry.items[0].cpqConfiguration.quantity,3);
    // P23.6A adds only draft header and line bindings. Verify a populated 38-migration backup first.
    if(draftMigration){
      step("P23.6A restore before upgrade 38→39");
      const beforeDraft=await fingerprints(),archiveDraft="/tmp/cpq-draft-pre-upgrade.dump",restoreDraft="cpq_draft_restore";
      docker(["exec",name,"pg_dump","-U","postgres","-d",db,"-Fc","-f",archiveDraft],{timeout:120000});
      docker(["exec",name,"pg_restore","--list",archiveDraft]);docker(["exec",name,"createdb","-U","postgres",restoreDraft]);
      docker(["exec",name,"pg_restore","-U","postgres","-d",restoreDraft,"--exit-on-error","--no-owner","--no-acl",archiveDraft],{timeout:120000});
      const restorePool=new Pool({host:"127.0.0.1",port,database:restoreDraft,user:"postgres",password:ownerPassword,ssl:false,connectionTimeoutMillis:2000,statement_timeout:20000,options:"-c TimeZone=UTC"});
      try{assert.deepEqual(await fingerprints(restorePool),beforeDraft);assert.deepEqual((await restorePool.query("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name")).rows.map(r=>r.migration_name),[...names,managementMigration]);}finally{await restorePool.end();}
      docker(["exec",name,"dropdb","-U","postgres",restoreDraft]);
      fs.cpSync(path.join(source,draftMigration),path.join(migrationDir,draftMigration),{recursive:true});migrate("deploy");migrate("status");assert.deepEqual(await history(),[...names,managementMigration,draftMigration]);
      const afterDraft=await fingerprints();for(const key of Object.keys(beforeDraft))assert.deepEqual(afterDraft[key],beforeDraft[key],`Historical table changed: ${key}`);assert.equal(Object.keys(afterDraft).length-Object.keys(beforeDraft).length,2);
      console.log("P23.6A 38→39 MIGRATION + VERIFIED BACKUP RESTORE + HISTORICAL FINGERPRINT PASS");
      step("P23 commercial migration 39→40 and verified backup restore");
      const beforeCommercial=await fingerprints(),archiveCommercial="/tmp/cpq-commercial-pre-upgrade.dump",restoreCommercial="cpq_commercial_restore";
      docker(["exec",name,"pg_dump","-U","postgres","-d",db,"-Fc","-f",archiveCommercial],{timeout:120000});
      docker(["exec",name,"pg_restore","--list",archiveCommercial]);docker(["exec",name,"createdb","-U","postgres",restoreCommercial]);
      docker(["exec",name,"pg_restore","-U","postgres","-d",restoreCommercial,"--exit-on-error","--no-owner","--no-acl",archiveCommercial],{timeout:120000});
      const restoredCommercial=new Pool({host:"127.0.0.1",port,database:restoreCommercial,user:"postgres",password:ownerPassword,ssl:false,connectionTimeoutMillis:2000,statement_timeout:20000,options:"-c TimeZone=UTC"});
      try{assert.deepEqual(await fingerprints(restoredCommercial),beforeCommercial);}finally{await restoredCommercial.end();}
      docker(["exec",name,"dropdb","-U","postgres",restoreCommercial]);
      fs.cpSync(path.join(source,commercialMigration),path.join(migrationDir,commercialMigration),{recursive:true});migrate("deploy");migrate("status");assert.deepEqual(await history(),[...names,managementMigration,draftMigration,commercialMigration]);assert.deepEqual(await fingerprints(),beforeCommercial);
      console.log("P23 COMMERCIAL 39→40 + VERIFIED RESTORE + HISTORICAL FINGERPRINT PASS");
      step("P23.6A scoped RFQ to atomic configured quotation draft");
      const {saveConfiguredQuotationDraft,boundDraftAmount}=require("../lib/cpq-quotation-draft.ts");
      const {readFrozenConfiguration}=require("../lib/cpq-quotation-contract.ts");const frozenSelection=readFrozenConfiguration(inquiry.items[0].cpqConfiguration.payload);
      const draftTerms={expectedToken:"NEW",currency:"USD",incoterm:"DAP",deliveryPlace:"Berlin",leadTime:"30 days",paymentTerms:"30% deposit",validUntil:"",notes:"Internal fixture",manualPrices:[]};
      await mutateCpq(adminId,"book.retire",{id:nextBook,expectedStatus:"ACTIVE"});
      const newBook=await mutateCpq(adminId,"book.create",{...priceData,policy:{...priceData.policy,shippingFlat:"5.00",shippingPerUnit:"1.00",shippingTaxable:true,taxBps:1000}});
      await mutateCpq(adminId,"book.activate",{id:newBook,expectedStatus:"DRAFT"});
      const buyerAgreement=await mutateCpq(adminId,"agreement.create",{bookId:newBook,companyId:inquiry.companyId,basePrice:"80.00",discountBps:800,effectiveFrom:start.toISOString(),effectiveUntil:end.toISOString()});
      await mutateCpq(adminId,"agreement.activate",{id:buyerAgreement,expectedStatus:"DRAFT"});
      const n0=await countSnapshots();
      for(const denied of [ids.actor2,ids.banned,ids.analyst])await cpqReject(()=>saveConfiguredQuotationDraft(denied,inquiry.id,draftTerms),"SALES_ACCESS_DENIED");
      await cpqReject(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{...draftTerms,currency:"EUR"}),"CURRENCY_MISMATCH");
      await cpqReject(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{...draftTerms,manualPrices:[{inquiryItemId:inquiry.items[0].id,unitPrice:"1.00"}]}),"INVALID_MANUAL_PRICE_SCOPE");
      await cpqReject(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{...draftTerms,total:"0.01"}),"INVALID_DRAFT_INPUT");
      const future=new Date(Date.now()+3*86400000).toISOString().slice(0,10);await cpqReject(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{...draftTerms,validUntil:future}),"PRICE_WINDOW_TOO_SHORT");
      assert.equal(await countSnapshots(),n0);assert.equal(await prisma.quotation.count({where:{inquiryId:inquiry.id}}),0);
      const firstDraft=await saveConfiguredQuotationDraft(adminId,inquiry.id,draftTerms);
      assert.deepEqual(firstDraft.totals,{merchandise:"248.40",shipping:"8.00",tax:"25.64",total:"282.04"});
      const fetchDraft=()=>prisma.quotation.findUniqueOrThrow({where:{id:firstDraft.quotationId},include:{cpqDraft:true,lines:{include:{cpqBinding:{include:{pricingSnapshot:true}}}}}});
      const savedDraft=await fetchDraft();assert.equal(savedDraft.status,"DRAFT");assert.equal(savedDraft.lines.length,1);assert.equal(savedDraft.lines[0].unitPrice.toFixed(2),"82.80");assert.equal(savedDraft.cpqDraft.editToken,firstDraft.editToken);
      const originalBinding=savedDraft.lines[0].cpqBinding.pricingSnapshot;assert.equal(originalBinding.payload.agreementId,buyerAgreement);assert.equal(boundDraftAmount(savedDraft.lines[0],inquiry.companyId,"USD",frozenSelection,inquiry.id).total,"282.04");
      assert.throws(()=>boundDraftAmount(savedDraft.lines[0],ids.company2,"USD",frozenSelection,inquiry.id),/INVALID_DRAFT_BINDING/);
      await sqlReject(()=>app.query('UPDATE quotation_lines SET "unitPrice"=1 WHERE id=$1',[savedDraft.lines[0].id]),"23514");
      await sqlReject(()=>app.query('UPDATE quotations SET status=\'READY\' WHERE id=$1',[firstDraft.quotationId]),"23514");
      await sqlReject(()=>app.query('INSERT INTO quotation_revisions(id,"quotationId",version,snapshot,"reviewedById") VALUES ($1,$2,1,\'{}\'::jsonb,$3)',[uid(),firstDraft.quotationId,adminId]),"23514");
      await sqlReject(()=>app.query('UPDATE cpq_quotation_draft_lines SET "pricingSnapshotId"=$1 WHERE "quotationLineId"=$2',[quote.id,savedDraft.lines[0].id]),"23514");
      const n1=await countSnapshots();
      // Force a failure after calculation, line creation and binding, proving atomic rollback.
      await admin.query("CREATE FUNCTION cpq_fixture_fail_activity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CPQ_DRAFT_PRICED' THEN RAISE EXCEPTION 'fixture rollback'; END IF; RETURN NEW; END $$; CREATE TRIGGER cpq_fixture_fail_activity BEFORE INSERT ON quotation_activities FOR EACH ROW EXECUTE FUNCTION cpq_fixture_fail_activity()");
      try{await assert.rejects(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{...draftTerms,expectedToken:firstDraft.editToken,notes:"Should not commit"}));}finally{await admin.query("DROP TRIGGER cpq_fixture_fail_activity ON quotation_activities; DROP FUNCTION cpq_fixture_fail_activity()");}
      assert.equal(await countSnapshots(),n1);const rolledBack=await fetchDraft();assert.equal(rolledBack.cpqDraft.editToken,firstDraft.editToken);assert.equal(rolledBack.lines[0].cpqBinding.pricingSnapshotId,originalBinding.id);assert.equal(rolledBack.notes,"Internal fixture");
      await mutateCpq(adminId,"agreement.retire",{id:buyerAgreement,expectedStatus:"ACTIVE"});
      const parallelDrafts=await Promise.allSettled([1,2].map(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{...draftTerms,expectedToken:firstDraft.editToken})));
      assert.equal(parallelDrafts.filter(r=>r.status==="fulfilled").length,1);assert.equal(parallelDrafts.filter(r=>r.status==="rejected"&&r.reason.code==="STALE_DRAFT").length,1);
      const repriced=await fetchDraft();assert.equal(boundDraftAmount(repriced.lines[0],inquiry.companyId,"USD",frozenSelection,inquiry.id).total,"338.80");assert.equal(await countSnapshots(),n1+1);assert.equal((await prisma.pricingSnapshot.findUniqueOrThrow({where:{id:originalBinding.id}})).total.toFixed(2),"282.04");
      // Real mixed RFQ, ordinary items retain manual prices without inventing fees.
      const mixedKey=uid(),mixed={...buyer,company:"Mixed fixture buyer",email:`${uid()}@example.invalid`,items:[buyer.items[0],{productId:ids.product,product:"P23-FIXTURE",quantity:2,requirements:"Ordinary item"}]};
      assert.equal((await submit(mixed,mixedKey)).status,201);
      const mixedInquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:mixedKey},include:{items:{include:{cpqConfiguration:true}}}});
      const ordinary=mixedInquiry.items.find(row=>!row.cpqConfiguration);assert.ok(ordinary);
      await cpqReject(()=>saveConfiguredQuotationDraft(adminId,mixedInquiry.id,draftTerms),"INVALID_MANUAL_PRICE_SCOPE");
      const mixedDraft=await saveConfiguredQuotationDraft(adminId,mixedInquiry.id,{...draftTerms,manualPrices:[{inquiryItemId:ordinary.id,unitPrice:"12.50"}]});
      assert.deepEqual(mixedDraft.totals,{merchandise:"325.00",shipping:"8.00",tax:"30.80",total:"363.80"});
      console.log("P23.6A ACTUAL DRAFT + EXACT FEES + MIXED RFQ + PRICE SCOPE + CONCURRENT TOKEN + ROLLBACK + READY GUARD PASS");
      const {freezeConfiguredQuotation}=require("../lib/cpq-commercial-server.ts");
      const {readSnapshot,getSubtotal}=require("../lib/quotation-snapshot.ts");
      const mixedPriced=await saveConfiguredQuotationDraft(adminId,mixedInquiry.id,{...draftTerms,expectedToken:mixedDraft.editToken,validUntil:new Date().toISOString().slice(0,10),manualPrices:[{inquiryItemId:ordinary.id,unitPrice:"12.50"}]});
      await cpqReject(()=>prisma.$transaction(tx=>freezeConfiguredQuotation(tx,adminId,mixedInquiry.id,mixedDraft.editToken)),"STALE_DRAFT");
      const mixedRevision=await prisma.$transaction(tx=>freezeConfiguredQuotation(tx,adminId,mixedInquiry.id,mixedPriced.editToken));
      assert.equal(getSubtotal(readSnapshot(mixedRevision.snapshot)),36380n);assert.equal(mixedRevision.snapshot.lines.length,4);assert.equal(mixedRevision.snapshot.cpqCommercial.evidence.filter(row=>row.pricingSnapshotId).length,1);
      await sqlReject(()=>app.query('UPDATE quotation_revisions SET snapshot=\'{}\'::jsonb WHERE id=$1',[mixedRevision.id]),"23514");
      console.log("P23 AUTOMATIC MIXED QUOTATION FROZEN FEES + VERSION + IMMUTABILITY PASS");
    }
    await mutateCpq(adminId,"configuration.retire",{id:cfg,expectedStatus:"ACTIVE"});assert.equal((await submit(buyer)).status,200);assert.equal((await submit(buyer,uid())).status,400);assert.equal(await prisma.cpqInquiryConfiguration.count(),draftMigration?2:1);
    if(draftMigration){const {saveConfiguredQuotationDraft}=require("../lib/cpq-quotation-draft.ts");const draft=await prisma.quotation.findUniqueOrThrow({where:{inquiryId:inquiry.id},include:{cpqDraft:true}});const count=await countSnapshots();await cpqReject(()=>saveConfiguredQuotationDraft(adminId,inquiry.id,{expectedToken:draft.cpqDraft.editToken,currency:"USD",incoterm:"DAP",deliveryPlace:"Berlin",leadTime:"30 days",paymentTerms:"30% deposit",validUntil:"",notes:"",manualPrices:[]}),"CONFIGURATION_NOT_AVAILABLE");assert.equal(await countSnapshots(),count);}
    if(draftMigration){
      const {saveConfiguredQuotationDraft}=require("../lib/cpq-quotation-draft.ts");const {freezeConfiguredQuotation}=require("../lib/cpq-commercial-server.ts");const {readSnapshot,getSubtotal}=require("../lib/quotation-snapshot.ts");
      const draft=await prisma.quotation.findUniqueOrThrow({where:{inquiryId:inquiry.id},include:{cpqDraft:true}});
      const terms={expectedToken:draft.cpqDraft.editToken,currency:"USD",incoterm:"DAP",deliveryPlace:"Berlin",leadTime:"30 days",paymentTerms:"30% deposit",validUntil:new Date().toISOString().slice(0,10),notes:"",manualPrices:[{inquiryItemId:inquiry.items[0].id,unitPrice:"100.00"}]};
      const override={reason:"Negotiated replacement price",shipping:"20.00",tax:"10.00"};
      await cpqReject(()=>saveConfiguredQuotationDraft(ids.banned,inquiry.id,terms,override),"SALES_ACCESS_DENIED");
      const manual=await saveConfiguredQuotationDraft(adminId,inquiry.id,terms,override);assert.equal(manual.totals.total,"330.00");
      const revision=await prisma.$transaction(tx=>freezeConfiguredQuotation(tx,adminId,inquiry.id,manual.editToken));assert.equal(getSubtotal(readSnapshot(revision.snapshot)),33000n);assert.equal(revision.snapshot.cpqCommercial.override.reason,override.reason);assert.equal(revision.snapshot.cpqCommercial.evidence[0].pricingSnapshotId,null);
      console.log("P23 RETIRED CONFIGURATION MANUAL QUOTATION + WHOLE FREIGHT + AUDIT PASS");
    }
    await sqlReject(()=>app.query('UPDATE cpq_inquiry_configurations SET quantity=1 WHERE "inquiryItemId"=$1',[inquiry.items[0].id]),"23514");console.log("P23.4–5 ADMIN AUTHORIZATION + DRAFT EDIT + PRICE PUBLICATION + AGREEMENT ISOLATION + AUDIT + RFQ IMMUTABILITY PASS");
  }
}catch(error){failed=true;console.error("CPQ INTEGRATION FAILED STEP:",phase);console.error("CPQ INTEGRATION ERROR:",redact(error?.message??error).slice(0,3500));console.error("CPQ ERROR LOCATION:",redact(String(error?.stack??"").split("\n").find(line=>line.includes("test-cpq-foundation-integration.mjs:"))??""));}
finally{
  for(const close of [()=>prisma?.$disconnect(),()=>app?.end(),()=>admin?.end()])try{await close();}catch{failed=true;}
  if(attempted){try{const cid=owned();if(cid)docker(["rm","-fv",cid],{cleanup:true});assert.equal(owned(),null);console.log("CPQ FIXTURE CONTAINER ABSENCE VERIFIED");}catch(error){failed=true;console.error("CPQ FIXTURE CLEANUP FAILED:",redact(error?.message));}}
}
if(failed||interrupted)process.exitCode=1;else console.log("P23 COMMERCIAL ISOLATED POSTGRESQL + PRISMA INTEGRATION PASSED");
