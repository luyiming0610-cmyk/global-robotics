// P22.6 disposable production-shaped acceptance. Never uses project .env,
// existing Compose projects, business credentials, or existing DB volumes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Pool } from "pg";

const contextOnly=process.argv.includes("--context-only");
if(process.argv.slice(2).some(arg=>arg!=="--context-only"))throw new Error("Unknown acceptance option");
const root=fs.realpathSync(process.cwd()), id=process.env.GR_P226_FIXTURE_ID;
if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id??""))throw new Error("P22.6 installer-owned fixture ID required");
const parent=fs.realpathSync(process.env.GR_P226_TEMP_ROOT??""),project=`grrc${id.replaceAll("-","").slice(0,10)}`,tag=`gr-p226-${id}:candidate`,label="global-robotics.p226-fixture";
assert.equal(path.dirname(parent),path.dirname(root));assert.ok(path.basename(parent).startsWith(`p226-fixture-${id}-`));
const dir=fs.mkdtempSync(path.join(parent,"production-")),context=path.join(dir,"context"),config=path.join(dir,"config"),envFile=path.join(dir,"fixture.env"),overlay=path.join(dir,"compose.fixture.json");
const systemEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|pathext|comspec|appdata|localappdata|docker_config|docker_context|docker_host|docker_tls_verify|docker_cert_path|chromium_path)$/i.test(k)));
const secret=()=>randomBytes(24).toString("hex"),ownerPassword=secret(),appPassword=secret(),backupPassword=secret(),adminPassword=secret();
let compose,pg,owned=false,interrupted=false,phase="preflight",cleanupError=false;
const onStop=()=>{interrupted=true;};process.on("SIGINT",onStop);process.on("SIGTERM",onStop);
function step(name){phase=name;console.log(`PRODUCTION STEP: ${name}`);}
function command(program,args,{cwd=root,env=systemEnv,input,timeout=120000,allowFail=false,print=false,cleanup=false}={}){
  if(interrupted&&!cleanup)throw new Error("Production acceptance interrupted");
  const result=spawnSync(program,args,{cwd,env,input,encoding:"utf8",timeout,windowsHide:true,maxBuffer:32*1024*1024});
  const failed=Boolean(result.error||result.status!==0);
  if(print){if(result.stdout)process.stdout.write(redact(result.stdout));if(result.stderr)process.stderr.write(redact(result.stderr));}
  if(failed){if(allowFail)return null;
    if(!print&&result.stderr)console.error(redact(result.stderr).slice(-8000));
    throw new Error(`${program===process.execPath?"Node":path.basename(program)} ${args[0]} failed (status=${result.status??"none"}, code=${result.error?.code??"none"})`);
  }
  return result.stdout??"";
}
function docker(args,opts){return command("docker",args,opts);}
function dc(args,opts){return docker([...compose,...args],opts);}
const filter=`label=com.docker.compose.project=${project}`;
function resources(cleanup=false){return [docker(["ps","-aq","--filter",filter],{cleanup}),docker(["volume","ls","-q","--filter",filter],{cleanup}),docker(["network","ls","-q","--filter",filter],{cleanup})].flatMap(x=>x.trim().split(/\s+/).filter(Boolean));}
function imageId(image,cleanup=false){return docker(["image","inspect","--format",`{{.Id}} {{index .Config.Labels "${label}"}}`,image],{allowFail:true,cleanup})?.trim()??null;}
function verifyImage(image){const parts=imageId(image)?.split(/\s+/)??[];assert.match(parts[0]??"",/^sha256:[a-f0-9]{64}$/);assert.equal(parts[1],id);}
function writeEnv(origin){const data={RELEASE_IMAGE:tag,APP_PASSWORD:appPassword,BACKUP_PASSWORD:backupPassword,DB_OWNER_PASSWORD:ownerPassword,AUTH_SECRET:secretAuth,SITE_DOMAIN:origin,PUBLIC_SITE_ORIGIN:"",PRODUCTION_RFQ_ENABLED:"true",MAIL_NOTIFICATIONS_ENABLED:"false",MAIL_ADMIN:"",MAIL_FROM:"",RESEND_API_KEY:"",PRIVACY_OPERATOR:"Fixture operator",PRIVACY_CONTACT_EMAIL:"fixture@example.invalid",OPS_ALERT_WEBHOOK_URL:"",OFFSITE_BACKUP_DIR:"/offsite",CONFIG_DIR:config.replaceAll("\\","/"),BACKUP_DIR:dir.replaceAll("\\","/"),OFFSITE_MOUNT:dir.replaceAll("\\","/")};fs.writeFileSync(envFile,Object.entries(data).map(([k,v])=>`${k}=${JSON.stringify(v)}`).join("\n")+"\n",{mode:0o600});}
const secretAuth=secret();
function redact(value){return [ownerPassword,appPassword,backupPassword,adminPassword,secretAuth].reduce((text,token)=>text.split(token).join("[redacted fixture credential]"),String(value??""));}
// Never log the resolved Compose document (it contains fixture credentials).
// Both the configured and actual bindings must be IPv4 loopback only.
function validateLoopbackConfig(model,service,target){
  const ports=model?.services?.[service]?.ports;
  assert.ok(Array.isArray(ports)&&ports.length===1,`${service}: expected exactly one configured port`);
  const p=ports[0];
  assert.equal(Number(p.target),target,`${service}: wrong target port`);
  assert.equal(p.host_ip,"127.0.0.1",`${service}: configured host must be 127.0.0.1`);
  assert.equal(p.protocol??"tcp","tcp",`${service}: wrong transport`);
  assert.ok(p.published===undefined||p.published===null||p.published===""||String(p.published)==="0",`${service}: expected an ephemeral host port`);
}
function validatedPublishedPort(bindings,target,service){
  const ports=bindings?.[`${target}/tcp`];
  assert.ok(Array.isArray(ports)&&ports.length===1,`${service}: actual loopback port binding missing or multiple bindings`);
  assert.equal(ports[0].HostIp,"127.0.0.1",`${service}: actual port is not loopback-only`);
  const port=Number(ports[0].HostPort);
  assert.ok(Number.isInteger(port)&&port>=1&&port<=65535,`${service}: actual ephemeral port invalid`);
  return port;
}
function fixturePort(service,target){
  const ids=dc(["ps","-q",service]).trim().split(/\s+/).filter(Boolean);
  assert.equal(ids.length,1,`${service}: expected one fixture container`);
  containerProject(ids[0]);
  const bindings=JSON.parse(docker(["inspect","--format","{{json .NetworkSettings.Ports}}",ids[0]]));
  const port=validatedPublishedPort(bindings,target,service);
  console.log(`FIXTURE LOOPBACK BINDING PASS: ${service} 127.0.0.1:${port} -> ${target}/tcp`);
  return port;
}
// Only checked-in product/catalog source files under data/, not runtime data,
// database dumps, credentials, or untracked local material.
function isCatalogSource(rel){
  return /^data\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(rel)
    || /^data\/products(?:\/[A-Za-z0-9_-]+)*\/[A-Za-z0-9_-]+\.json$/.test(rel);
}
function verifyStagedImports(copied){
  const ts=createRequire(import.meta.url)("typescript");
  function resolver(base){
    const configPath=path.join(base,"tsconfig.json");
    const config=ts.readConfigFile(configPath,ts.sys.readFile);
    if(config.error)throw new Error("Cannot read build-context TypeScript configuration");
    const options=ts.parseJsonConfigFileContent(config.config,ts.sys,base,undefined,configPath).options;
    const cache=ts.createModuleResolutionCache(base,ts.sys.useCaseSensitiveFileNames?x=>x:x=>x.toLowerCase(),options);
    return (rel,specifier)=>ts.resolveModuleName(specifier,path.join(base,rel),options,ts.sys,cache).resolvedModule?.resolvedFileName;
  }
  const sourceResolve=resolver(root),candidateResolve=resolver(context);
  const relative=(base,file)=>path.relative(base,file).replaceAll("\\","/");
  const inside=rel=>rel!==".."&&!rel.startsWith("../")&&!path.isAbsolute(rel);
  // These are the exact two imports that failed in the first Docker build.
  for(const [rel,specifier] of [["components/products/ProductCatalog.tsx","@/data/products"],["scripts/import-demo-products.ts","../data/products"]]){
    assert.ok(copied.has(rel),`Build consumer missing: ${rel}`);
    const original=sourceResolve(rel,specifier),staged=candidateResolve(rel,specifier);
    if(!original||!staged)throw new Error(`Build-context import missing: ${rel} -> ${specifier}`);
    const expected=relative(root,original),actual=relative(context,staged);
    if(!isCatalogSource(expected)||expected!==actual||!copied.has(actual))throw new Error(`Catalog source not staged from tracked source: ${rel} -> ${specifier}`);
    console.log(`BUILD CONTEXT IMPORT PASS: ${rel} -> ${actual}`);
  }
  // Catch other omitted project-local static imports before downloading packages
  // or running a container build. Ignore node_modules and Next-generated files.
  let checked=0;const missing=[];
  for(const rel of copied){
    if(!/\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/.test(rel)||/^(generated|tests|deploy)\//.test(rel)||rel==="next-env.d.ts")continue;
    const source=fs.readFileSync(path.join(context,rel),"utf8");
    for(const {fileName:specifier} of ts.preProcessFile(source,true,true).importedFiles){
      if(!specifier.startsWith("@/")&&!specifier.startsWith("."))continue;
      const original=sourceResolve(rel,specifier);if(!original)continue;
      const expected=relative(root,original);
      if(!inside(expected)||/(^|\/)(node_modules|\.next)(\/|$)/.test(expected))continue;
      const staged=candidateResolve(rel,specifier);
      if(!staged||relative(context,staged)!==expected)missing.push(`${rel} -> ${expected}`);
      else checked++;
    }
  }
  if(missing.length)throw new Error(`Build context omitted local dependencies (${missing.length}): ${[...new Set(missing)].slice(0,25).join("; ")}`);
  console.log(`BUILD CONTEXT LOCAL IMPORT CHECK PASS (${checked} resolved imports)`);
}
function stageContext(){
  fs.mkdirSync(context);const tracked=new Set(command("git",["ls-files","-z","--cached"]).split("\0").filter(Boolean));
  const extras=JSON.parse(process.env.GR_P226_EXTRA_FILES??"[]");if(!Array.isArray(extras)||!extras.every(p=>typeof p==="string"&&!p.includes("..")&&!path.isAbsolute(p)))throw new Error("Invalid V2 build source list");
  const listed=new Set([...tracked,...extras]);
  const allowedRoot=/^(Dockerfile|\.dockerignore|package(?:-lock)?\.json|next\.config\.[a-z]+|tsconfig\.json|next-env\.d\.ts|postcss\.config\.[a-z]+|eslint\.config\.[a-z]+|prisma\.config\.[a-z]+|middleware\.[a-z]+|proxy\.[a-z]+|README\.md|LICENSE|components\.json|\.npmrc)$/i;
  const allowedDirs=/^(app|components|config|generated|lib|prisma|public|scripts|types|deploy|tests)\//;
  const forbidden=/(^|\/)(\.env(?:\.|$)[^/]*|\.git|node_modules|\.next|\.npmrc|[^/]+\.(?:pem|key|pfx|p12|dump|enc|partial|sql\.gz))($|\/)/i;
  const copied=new Set();
  for(const rel of listed){if((!allowedRoot.test(rel)&&!allowedDirs.test(rel)&&!(tracked.has(rel)&&isCatalogSource(rel)))||forbidden.test(rel))continue;const src=path.resolve(root,rel),dest=path.resolve(context,rel);if(!src.startsWith(root+path.sep)||!dest.startsWith(context+path.sep))throw new Error("Unsafe build path");if(!fs.existsSync(src))continue;const info=fs.lstatSync(src);if(!info.isFile()||!fs.realpathSync(src).startsWith(root+path.sep))throw new Error("Non-regular build source");fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);copied.add(rel);}
  for(const rel of ["Dockerfile",".dockerignore","package.json","package-lock.json","tsconfig.json","prisma/schema.prisma","deploy/Dockerfile.scheduler","deploy/compose.production.yaml","scripts/scheduler.mjs","scripts/scheduler-health.mjs","lib/scheduler-health.mjs"])assert.ok(fs.existsSync(path.join(context,rel)),`Build source missing: ${rel}`);
  for(const rel of extras){
    if((allowedRoot.test(rel)||allowedDirs.test(rel))&&!forbidden.test(rel)&&!copied.has(rel))throw new Error(`Approved V2 build source not staged: ${rel}`);
  }
  verifyStagedImports(copied);
  // Re-include only approved catalog source paths in the disposable context.
  // All other data/ files remain outside the copied context.
  const catalog=[...copied].filter(isCatalogSource).sort();
  const dirs=new Set(["data"]);for(const rel of catalog){let parent=path.posix.dirname(rel);while(parent!=="."){dirs.add(parent);parent=path.posix.dirname(parent);}}
  fs.appendFileSync(path.join(context,".dockerignore"),"\n# P22.6 isolated catalog source allowlist\n"+[...dirs,...catalog].map(rel=>"!"+rel).join("\n")+"\n");
  console.log(`BUILD CONTEXT CATALOG SOURCES INCLUDED: ${catalog.length} tracked files`);
}
async function until(fn,ms=120000){const end=Date.now()+ms;while(Date.now()<end){if(interrupted)throw new Error("Interrupted");if(await fn())return;await sleep(500);}throw new Error("Production condition timed out");}
function psql(sql,database="robotics"){return dc(["exec","-T","db","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-U","postgres","-d",database],{input:sql,timeout:120000}).trim();}
async function row(sql,values=[]){return (await pg.query(sql,values)).rows[0];}
function listScheduler(){return dc(["ps","-q","scheduler"]).trim().split(/\s+/).filter(Boolean);}
function containerProject(cid){assert.equal(docker(["inspect","--format","{{index .Config.Labels \"com.docker.compose.project\"}}",cid]).trim(),project);}
function healthy(cid){return docker(["inspect","--format","{{if .State.Health}}{{.State.Health.Status}}{{end}}",cid],{allowFail:true})?.trim()==="healthy";}
function marker(cid){containerProject(cid);const value=JSON.parse(docker(["exec",cid,"cat","/tmp/global-robotics-scheduler-health.json"]));assert.match(value.instanceId,/^[a-f0-9-]{36}$/);assert.ok(value.workerId.startsWith("scheduler:"));return value;}
try{
  if(contextOnly){
    step("early isolated source context check (no Docker or database)");
    stageContext();
    console.log("P22.6 EARLY BUILD CONTEXT PASS");
  }else{
  step("isolated source context and immutable candidate images");assert.equal(resources().length,0);assert.equal(imageId(tag),null);assert.equal(imageId(`${tag}-scheduler`),null);owned=true;fs.writeFileSync(path.join(dir,"ownership.json"),JSON.stringify({id,project,tag}),{flag:"wx",mode:0o600});
  for(const image of ["postgres:17-bookworm","caddy:2.9-alpine"])assert.ok(docker(["image","inspect","--format","{{.Id}}",image],{allowFail:true}),`Required local image missing: ${image}`);
  stageContext();
  step("production Compose isolated configuration");fs.mkdirSync(config);fs.writeFileSync(path.join(config,"pg_service.conf"),"[robotics]\nhost=db\ndbname=robotics\nuser=robotics_backup\n",{mode:0o600});fs.writeFileSync(path.join(config,"backup.key"),randomBytes(32).toString("hex"),{mode:0o600});
  const caddy=path.join(config,"Caddyfile");fs.writeFileSync(caddy,"https://localhost {\n tls internal\n reverse_proxy web:3000 {\n  header_up X-Real-IP {remote_host}\n }\n}\n");
  // The real production private network stays internal. Add a separate
  // disposable bridge solely to support host-side migration/test traffic;
  // the database is never exposed beyond the loopback interface.
  const fixture={services:{db:{networks:["private","fixture-db-host"],ports:[{target:5432,published:"0",host_ip:"127.0.0.1",protocol:"tcp"}]},scheduler:{environment:{SCHEDULER_LEASE_MS:"15000",SCHEDULER_HEARTBEAT_MS:"2000",SCHEDULER_POLL_INTERVAL_MS:"500",SCHEDULER_MAX_BACKOFF_MS:"3000"},volumes:["fixture-backup:/backup","fixture-offsite:/offsite"]},"fixture-proxy":{image:"caddy:2.9-alpine",ports:[{target:443,published:"0",host_ip:"127.0.0.1",protocol:"tcp"}],volumes:[{type:"bind",source:caddy,target:"/etc/caddy/Caddyfile",read_only:true},"fixture-caddy:/data","fixture-caddy-config:/config"],networks:["frontend"]}},networks:{"fixture-db-host":{}},volumes:{"fixture-backup":{},"fixture-offsite":{},"fixture-caddy":{},"fixture-caddy-config":{}}};
  fs.writeFileSync(overlay,JSON.stringify(fixture));writeEnv("localhost:443");compose=["compose","--env-file",envFile,"-p",project,"-f",path.join(context,"deploy","compose.production.yaml"),"-f",overlay];
  step("P22.6 Compose model validation before candidate image build");
  dc(["config","--quiet"]);
  const model=JSON.parse(dc(["config","--format","json"]));
  validateLoopbackConfig(model,"db",5432);validateLoopbackConfig(model,"fixture-proxy",443);
  assert.equal(model.networks?.private?.internal,true,"private network must remain internal");
  assert.ok(Object.hasOwn(model.services?.db?.networks??{},"fixture-db-host"),"db fixture bridge missing");
  assert.ok(!model.networks?.["fixture-db-host"]?.external&&!model.networks?.["fixture-db-host"]?.internal,"fixture bridge must be disposable and host-reachable");
  for(const name of ["web","scheduler","attribution-worker","mail-worker"]){assert.ok(!model.services?.[name]?.ports?.length,`${name}: unexpected published port`);}
  console.log("P22.6 COMPOSE MODEL + LOOPBACK CONFIG PASS (credentials not printed)");
  step("P22.6 isolated PostgreSQL container start");
  dc(["up","-d","--no-build","--pull","never","--wait","db"],{timeout:180000,print:true});
  step("P22.6 verify actual PostgreSQL port binding");
  const port=fixturePort("db",5432);
  const fixtureUrl=`postgresql://postgres:${ownerPassword}@127.0.0.1:${port}/robotics`;
  pg=new Pool({connectionString:fixtureUrl,max:2,connectionTimeoutMillis:2000,statement_timeout:10000,query_timeout:15000});pg.on("error",()=>{});
  step("P22.6 verify host connection and isolated database identity");
  const identity=await row("SELECT current_database() AS db,current_user AS role,current_setting('server_version_num')::int AS version");
  assert.equal(identity.db,"robotics","wrong fixture database name");assert.equal(identity.role,"postgres","wrong fixture owner role");
  assert.ok(identity.version>=170000&&identity.version<180000,"fixture is not PostgreSQL 17");
  console.log(`P22.6 DATABASE IDENTITY PASS: ${identity.db}, ${identity.role}, PostgreSQL ${identity.version}`);
  step("P22.6 initialize restricted application and backup roles");
  const roles=fs.readFileSync(path.join(context,"deploy","init-roles.sql"),"utf8");dc(["exec","-T","-e","APP_PASSWORD","-e","BACKUP_PASSWORD","db","psql","-X","-v","ON_ERROR_STOP=1","-U","postgres","-d","robotics"],{input:roles,env:{...systemEnv,APP_PASSWORD:appPassword,BACKUP_PASSWORD:backupPassword}});
  console.log("P22.6.2 PRODUCTION COMPOSE CONFIG + SEPARATE DB ROLES PASS");
  step("immutable candidate web and scheduler image builds");
  docker(["build","--pull=false","--label",`${label}=${id}`,"--build-arg","PUBLIC_SITE_ORIGIN=","-t",tag,context],{timeout:1800000,print:true});verifyImage(tag);
  docker(["build","--pull=false","--label",`${label}=${id}`,"--build-arg",`RELEASE_IMAGE=${tag}`,"-f",path.join(context,"deploy","Dockerfile.scheduler"),"-t",`${tag}-scheduler`,path.join(context,"deploy")],{timeout:600000,print:true});verifyImage(`${tag}-scheduler`);
  // Check candidate packaging without starting the worker or connecting a DB.
  docker(["run","--rm","--pull=never","--network","none","--name",`gr-p226-package-${id}`,"--label",`${label}=${id}`,"--entrypoint","node",`${tag}-scheduler`,"--input-type=module","-e",`await import('./lib/scheduler-health.mjs'); await import('./scripts/scheduler.mjs'); console.log('Scheduler imports PASS')`],{timeout:60000,print:true});
  console.log("P22.6.1 WEB AND SCHEDULER CANDIDATE IMAGE BUILD + PACKAGING PASS");
  step("actual Prisma migration from V1 and pre-upgrade restore");
  const migrateDir=path.join(dir,"migration"),migrationPath=path.join(migrateDir,"migrations");fs.mkdirSync(migrationPath,{recursive:true});fs.copyFileSync(path.join(context,"prisma","schema.prisma"),path.join(migrateDir,"schema.prisma"));
  const sourceMigrations=path.join(context,"prisma","migrations"),names=fs.readdirSync(sourceMigrations,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^\d{14}_/.test(e.name)).map(e=>e.name).sort();assert.ok(names.length>=36);assert.deepEqual(names.slice(34,36),["20261213000100_distributed_scheduler","20261213000200_scheduler_admin_audit"]);
  fs.copyFileSync(path.join(sourceMigrations,"migration_lock.toml"),path.join(migrationPath,"migration_lock.toml"));
  const cli=path.join(root,"node_modules","prisma","build","index.js"),prismaConfig=path.join(migrateDir,"prisma.config.ts");fs.writeFileSync(prismaConfig,`export default {schema: ${JSON.stringify(path.join(migrateDir,"schema.prisma"))},migrations:{path:${JSON.stringify(migrationPath)}},datasource:{url:process.env.DATABASE_URL}};\n`);
  const cliEnv={...systemEnv,DATABASE_URL:fixtureUrl,DIRECT_URL:fixtureUrl,PRISMA_HIDE_UPDATE_MESSAGE:"1"};
  function add(names){for(const name of names)fs.cpSync(path.join(sourceMigrations,name),path.join(migrationPath,name),{recursive:true,errorOnExist:true,force:false});}
  function deploy(){command(process.execPath,[cli,"migrate","deploy","--config",prismaConfig],{cwd:migrateDir,env:cliEnv,timeout:300000});}
  add(names.slice(0,34));deploy();assert.equal((await row("SELECT count(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")).n,34);
  await pg.query(`INSERT INTO products(id,slug,"modelCode",name,category,"createdAt","updatedAt") VALUES ('aabbccdd-0000-4000-8000-000000000001','p226-historical','P226-HISTORICAL','Historical fixture','robotic-arms',now(),now())`);
  const fingerprintSql=`SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(md5(to_jsonb(t)::text),'''' ORDER BY md5(to_jsonb(t)::text)),'''')) FROM %I.%I t;',tablename,schemaname,tablename) FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations' ORDER BY tablename\n\\gexec\n`;
  const before=psql(fingerprintSql).split(/\r?\n/).filter(Boolean);assert.ok(before.length>20);
  dc(["exec","-T","db","pg_dump","-U","postgres","-d","robotics","-Fc","-f","/tmp/p226-before.dump"],{timeout:120000});dc(["exec","-T","db","pg_restore","--list","/tmp/p226-before.dump"]);const digest=dc(["exec","-T","db","sha256sum","/tmp/p226-before.dump"]).trim();assert.match(digest,/^[a-f0-9]{64}\s/);
  psql("CREATE DATABASE p226_pre_restore;");dc(["exec","-T","db","pg_restore","--exit-on-error","--single-transaction","--no-owner","--no-acl","-U","postgres","-d","p226_pre_restore","/tmp/p226-before.dump"],{timeout:180000});assert.deepEqual(psql(fingerprintSql,"p226_pre_restore").split(/\r?\n/).filter(Boolean),before);psql("DROP DATABASE p226_pre_restore WITH (FORCE);");
  add(names.slice(34));deploy();command(process.execPath,[cli,"migrate","status","--config",prismaConfig],{cwd:migrateDir,env:cliEnv,timeout:120000});assert.equal((await row("SELECT count(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")).n,names.length);
  const oldTables=new Set(before.map(line=>line.split("|")[0]));assert.deepEqual(psql(fingerprintSql).split(/\r?\n/).filter(line=>oldTables.has(line.split("|")[0])),before);
  psql("REVOKE ALL ON _prisma_migrations FROM robotics_app; GRANT SELECT ON _prisma_migrations TO robotics_app;");assert.equal((await row("SELECT has_table_privilege('robotics_app','scheduled_jobs','UPDATE') AS job,has_table_privilege('robotics_app','_prisma_migrations','UPDATE') AS ledger")).job,true);assert.equal((await row("SELECT has_table_privilege('robotics_app','_prisma_migrations','UPDATE') AS ledger")).ledger,false);
  console.log(`P22.6.7 PRISMA CLI 34→${names.length} + PRE-MIGRATION BACKUP RESTORE + HISTORICAL FINGERPRINT PASS`);
  step("loopback HTTPS and candidate services");dc(["up","-d","--no-build","--pull","never","fixture-proxy"],{timeout:120000});const httpsPort=fixturePort("fixture-proxy",443);const origin=`https://localhost:${httpsPort}`;writeEnv(`localhost:${httpsPort}`);
  const caPath=path.join(dir,"caddy-root.crt");await until(()=>{const pem=dc(["exec","-T","fixture-proxy","cat","/data/caddy/pki/authorities/local/root.crt"],{allowFail:true});if(!pem||!pem.includes("BEGIN CERTIFICATE"))return false;fs.writeFileSync(caPath,pem);return true;});
  dc(["run","--rm","--no-deps","-T","--user","0:0","--entrypoint","sh","scheduler","-ec","chown 1000:1000 /backup /offsite; chmod 700 /backup /offsite"],{timeout:120000});
  dc(["up","-d","--no-build","--pull","never","--wait","--scale","scheduler=2","web","attribution-worker","scheduler"],{timeout:240000});
  dc(["exec","-T","web","node","scripts/init-first-admin.mjs","rc@example.invalid"],{input:adminPassword+"\n",timeout:60000});
  const healthEnv={...systemEnv,NODE_EXTRA_CA_CERTS:caPath};await until(()=>command(process.execPath,["-e",`fetch(${JSON.stringify(origin+"/api/health")}).then(r=>{if(r.status!==200)process.exitCode=1}).catch(()=>process.exitCode=1)`],{env:healthEnv,allowFail:true,timeout:10000})!==null);
  let workers=listScheduler();assert.equal(workers.length,2);await until(()=>workers.every(healthy));const ids=workers.map(marker);assert.notEqual(ids[0].instanceId,ids[1].instanceId);
  await until(async()=>Number((await row("SELECT count(DISTINCT \"jobKey\") AS n FROM scheduled_job_runs WHERE status='SUCCEEDED'")).n)===3,180000);
  assert.equal((await row("SELECT count(*)::int AS n FROM backup_records WHERE status='VERIFIED' AND encrypted=true AND \"offsiteStatus\"='VERIFIED'")).n,1);console.log("P22.6.3 + .6 TWO HEALTHY CONTAINER REPLICAS + THREE REAL TASKS + SINGLE BACKUP PASS");
  step("container force kill and restart policy");const victim=workers[0];containerProject(victim);const restarts=Number(docker(["inspect","--format","{{.RestartCount}}",victim]).trim());assert.ok(Number.isSafeInteger(ids[0].pid)&&ids[0].pid>1);docker(["exec",victim,"sh","-c",`kill -KILL ${ids[0].pid}`],{allowFail:true});await until(()=>{const n=docker(["inspect","--format","{{.RestartCount}}",victim],{allowFail:true});return n!==null&&Number(n.trim())>restarts&&healthy(victim);},180000);assert.notEqual(marker(victim).instanceId,ids[0].instanceId);console.log("P22.6.5 CONTAINER KILL + AUTOMATIC RESTART + NEW WORKER ID PASS");
  step("real container backup restoration");const record=await row(`SELECT id,filename,sha256 FROM backup_records WHERE status='VERIFIED' AND encrypted=true AND "offsiteStatus"='VERIFIED'`);assert.match(record.filename,/^global-robotics-\d+-[a-f0-9]{16}\.dump\.enc$/);assert.match(record.sha256,/^[a-f0-9]{64}$/);assert.match(record.id,/^[a-f0-9-]{36}$/);workers=listScheduler();containerProject(workers[0]);
  const restored=docker(["exec","-e","PG_RESTORE_DRILL_URL","-e","BACKUP_ARCHIVE_PATH","-e","BACKUP_EXPECTED_SHA256","-e","BACKUP_RECORD_ID",workers[0],"node","--input-type=module","-e",`import {runRestoreDrill} from "./scripts/restore-drill.mjs"; const r=await runRestoreDrill({archivePath:process.env.BACKUP_ARCHIVE_PATH,expectedSha256:process.env.BACKUP_EXPECTED_SHA256,encryptionKeyFile:process.env.BACKUP_ENCRYPTION_KEY_FILE,adminConnectionString:process.env.PG_RESTORE_DRILL_URL,registryConnectionString:process.env.DATABASE_URL,backupId:process.env.BACKUP_RECORD_ID,verifyRestored:async c=>{const result=await c.query("SELECT count(*)::int AS n FROM products WHERE slug='p226-historical'");if(result.rows[0].n!==1)throw Error("Historical row missing in archive");}});console.log(\`Restore drill passed: \${r.tables} tables, \${r.migrations} migrations\`);`],{env:{...systemEnv,PG_RESTORE_DRILL_URL:`postgresql://postgres:${ownerPassword}@db:5432/robotics`,BACKUP_ARCHIVE_PATH:`/offsite/${record.filename}`,BACKUP_EXPECTED_SHA256:record.sha256,BACKUP_RECORD_ID:record.id},timeout:180000});assert.match(restored,new RegExp(`Restore drill passed: \\d+ tables, ${names.length} migrations`));assert.ok((await row('SELECT "restoreVerifiedAt" FROM backup_records WHERE id=$1',[record.id])).restoreVerifiedAt);console.log("P22.6.9 CONTAINER ENCRYPTED OFFSITE ARCHIVE RESTORE PASS");
  step("production web Prisma scheduler read contract");
  const prismaProbe = `import assert from "node:assert/strict";
import { prisma } from "./lib/prisma.ts";
import { getSchedulerJobs,getSchedulerWorkers,getSchedulerStats,getSchedulerTrend,getSchedulerRuns,getSchedulerAudits } from "./lib/scheduler-admin.mjs";
let check="identity";
try {
  const identity=await prisma.$queryRawUnsafe("SELECT current_database() AS db,current_user AS role");
  assert.equal(identity[0].db,"robotics");assert.equal(identity[0].role,"robotics_app");
  const db={query:async(sql,args)=>({rows:await prisma.$queryRawUnsafe(sql,...args)})};
  check="jobs";const jobs=await getSchedulerJobs(db);assert.equal(jobs.length,3);assert.ok(jobs.every(j=>j.nextRunAt instanceof Date&&j.updatedAt instanceof Date&&typeof j.fencingToken==="string"));
  check="workers";const workers=await getSchedulerWorkers(db);assert.ok(workers.filter(w=>w.active).length>=2);assert.ok(workers.every(w=>w.lastBeatAt instanceof Date&&Array.isArray(w.jobKeys)));
  check="stats";const stats=await getSchedulerStats(db);assert.ok(stats.some(s=>Number(s.succeeded)>0));
  check="trend";const trend=await getSchedulerTrend(db);assert.equal(trend.length,7);assert.ok(trend.every(t=>typeof t.succeeded==="string"));
  check="unfiltered history";const history=await getSchedulerRuns(db,{jobKey:null,status:null,page:1});assert.ok(history.items.length>0);assert.ok(history.items.every(r=>r.startedAt instanceof Date));
  check="filtered history";const filtered=await getSchedulerRuns(db,{jobKey:"system.monitor",status:"SUCCEEDED",page:1});assert.ok(filtered.items.length>0);assert.ok(filtered.items.every(r=>r.jobKey==="system.monitor"&&r.status==="SUCCEEDED"));
  check="audit";assert.ok(Array.isArray(await getSchedulerAudits(db)));assert.ok(Array.isArray(await getSchedulerAudits(db,"system.monitor")));
  console.log("P22.6 WEB PRISMA SCHEDULER READ CONTRACT PASS");
} catch(error) { console.error(JSON.stringify({check,errorType:error.name,code:error.code??null,sqlState:error.meta?.code??null}));process.exitCode=1; }
finally {await prisma.$disconnect();}`;
  const prismaResult=dc(["exec","-T","web","node","--import","tsx","--input-type=module","-"],{input:prismaProbe,timeout:60000,print:true});assert.ok(prismaResult.includes("P22.6 WEB PRISMA SCHEDULER READ CONTRACT PASS"));
  step("trusted HTTPS full business and scheduler browser acceptance");
  const browser=command(process.execPath,["tests/production-business.mjs"],{env:{...systemEnv,NODE_EXTRA_CA_CERTS:caPath,GR_TEST_ORIGIN:origin,GR_TEST_COMPOSE_COMMAND:JSON.stringify(compose),GR_TEST_PASSWORD:adminPassword,GR_TEST_STAGE:"order",GR_TEST_BUYER_DECISION:"ACCEPTED"},timeout:600000,print:true});
  assert.ok(browser.includes("P22.4 SCHEDULER ADMIN NAVIGATION + FILTERS + MOBILE VIEWPORT + RESTRICTED ACCESS PASS"));console.log("P22.6.8 TRUSTED HTTPS + EXISTING FULL BUSINESS BROWSER SUITE PASS");
  step("graceful stop and final database invariants");const current=workers.map(marker);dc(["stop","--timeout","45","scheduler"],{timeout:120000});for(const m of current)assert.equal((await row('SELECT status FROM worker_heartbeats WHERE "workerId"=$1',[m.workerId])).status,"STOPPED");assert.equal((await row(`SELECT count(*)::int AS n FROM scheduled_job_runs r JOIN scheduled_jobs j ON j."jobKey"=r."jobKey" WHERE r.status='RUNNING' AND (j.status<>'RUNNING' OR r."fencingToken"<>j."fencingToken")`)).n,0);console.log("P22.6.4 GRACEFUL CONTAINER STOP + FINAL AUDIT INVARIANTS PASS");
  }
}catch(error){
  console.error(`PRODUCTION FAILED STEP: ${phase}`);
  console.error(`PRODUCTION ERROR: ${error.name??"Error"} ${error.code??""}: ${redact(error.message).slice(0,1600)}`);
  const frame=String(error.stack??"").split("\n").find(line=>/^\s*at /.test(line)&&line.includes("test-scheduler-production-integration.mjs"));
  if(frame)console.error(`PRODUCTION ERROR LOCATION: ${redact(frame.trim())}`);
  process.exitCode=1;
}
finally{
  if(pg)await pg.end().catch(()=>{cleanupError=true;});
  if(owned){
    try{if(compose)dc(["down","--volumes","--remove-orphans","--timeout","45"],{cleanup:true,timeout:180000});if(resources(true).length)throw new Error(`Compose resources remain: ${project}`);console.log("P22.6 COMPOSE RESOURCE ABSENCE VERIFIED");}catch(error){cleanupError=true;console.error(error.message);}
    for(const image of [`${tag}-scheduler`,tag])try{const found=imageId(image,true);if(found){assert.equal(found.split(/\s+/)[1],id);docker(["image","rm",image],{cleanup:true});}if(imageId(image,true))throw new Error("Candidate image remains");}catch{cleanupError=true;console.error(`Candidate image cleanup failed: ${image}`);}
  }
  if(!cleanupError)try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});assert.ok(!fs.existsSync(dir));}catch{cleanupError=true;}
  if(cleanupError)console.error(`Production fixture cleanup incomplete: ${project} / ${dir}`);
  process.removeListener("SIGINT",onStop);process.removeListener("SIGTERM",onStop);if(cleanupError||interrupted)process.exitCode=1;
}
if(!process.exitCode&&!contextOnly)console.log("P22.6 ISOLATED PRODUCTION CANDIDATE INTEGRATION PASSED");
