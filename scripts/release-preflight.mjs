// Default: strict committed-candidate pre-push check. --candidate is read-only review, never permission to push.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
const root=fs.realpathSync(process.cwd()),candidate=process.argv.includes('--candidate');
const issues=[];let tmp;
function git(...args){const r=spawnSync('git',args,{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:64*1024*1024,windowsHide:true});if(r.error||r.status!==0)throw Error('git '+args[0]+' failed');return r.stdout;}
const sqlSource=new Set(['deploy/init-roles.sql','deploy/upgrade-fingerprints.sql']);
function risky(rel){const n=path.posix.basename(rel);if(/^\.env(?:\.|$)/i.test(n)&&!n.endsWith('.example'))return true;if(/\.(?:pem|key|p12|pfx|dump|backup|bak|tar\.gz|zip|7z|log)$/i.test(n))return true;if(/\.sql$/i.test(n)&&!/^prisma\/migrations\/\d{14}_[^/]+\/migration\.sql$/.test(rel)&&!sqlSource.has(rel))return true;return /(?:^|\/)(?:node_modules|\.next|\.turbo|coverage|playwright-report|test-results|storage-private|Global-Robotics-P24-preview-[^/]+)(?:\/|$)/i.test(rel);}
function safe(rel){if(!rel||rel.includes('\\')||path.isAbsolute(rel)||rel.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('Unsafe candidate path');const f=path.join(root,rel);for(let p=f;p!==root;p=path.dirname(p)){if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error('Symlink requires review: '+rel);}return f;}
const imageTag='ghcr.io/gitleaks/gitleaks:v8.30.1';
let scannerImage;
function docker(args,timeout=30000){return spawnSync('docker',args,{cwd:root,encoding:'utf8',timeout,windowsHide:true,maxBuffer:16*1024*1024});}
function getImage(){
  if(scannerImage)return scannerImage;
  const lookup=()=>docker(['image','inspect','--format','{{.Id}}',imageTag]);
  let r=lookup();if(r.status!==0){console.log('Pulling pinned official Gitleaks image:',imageTag);const pull=docker(['pull',imageTag],600000);if(pull.error||pull.status!==0)throw Error('Pinned Gitleaks Docker image unavailable; no scan claimed');r=lookup();}
  scannerImage=r.stdout?.trim();if(r.error||r.status!==0||!/^sha256:[a-f0-9]{64}$/.test(scannerImage))throw Error('Gitleaks image identity unavailable');console.log('GITLEAKS IMAGE:',imageTag,scannerImage);return scannerImage;
}
// Reviewed synthetic encryption-test fixture, not a live service credential.
// Do not suppress the scanner rule or path. Review only the exact finding and exact full fixture.
const reviewedFixture={file:'tests/scheduler-business.test.mjs',commit:'1a92a4d1eb7edf3a98fc81a3295437bf868eeb03',line:23,digests:['ddf1c4b0da687cf1e0f4559c1214617b4bf9dcbf58f8550c184445ce241732cf','8b7148f87345beadeafdf4a3530f0f2c9d72a0843d09b652e4b219006032d087']};
function isReviewedFixture(mode,source,f){
  if(f.rule!=='generic-api-key'||f.file!==reviewedFixture.file||f.line!==reviewedFixture.line||f.endLine!==reviewedFixture.line)return false;
  if(mode==='git'?f.commit!==reviewedFixture.commit:mode!=='dir'||f.commit!==undefined)return false;
  const text=(mode==='git'?git('show',reviewedFixture.commit+':'+reviewedFixture.file):fs.readFileSync(path.join(source,reviewedFixture.file),'utf8')).replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const sha=s=>createHash('sha256').update(s).digest('hex');
  return sha(text.split('\n')[22]??'')===reviewedFixture.digests[0]&&sha(text)===reviewedFixture.digests[1];
}
function scan(mode,source){
  const id=randomUUID(),name='gr-v2-gitleaks-'+id,reportDir=fs.mkdtempSync(path.join(path.dirname(root),'gr-gitleaks-report-'));
  try{
    const image=getImage();fs.writeFileSync(path.join(reportDir,'default.toml'),'[extend]\nuseDefault = true\n');const bind=(src,dest,ro)=>`type=bind,source=${src},target=${dest}${ro?',readonly':''}`;
    if([source,reportDir].some(x=>x.includes(',')||x.includes('\n')||x.includes('\r')))throw Error('Unsupported Docker bind path');
    const args=['run','--rm','--pull=never','--network=none','--name',name,'--label','global-robotics.gitleaks='+id,'--mount',bind(source,'/scan',true),'--mount',bind(reportDir,'/report',false),'--workdir','/scan','--env','GIT_CONFIG_COUNT=1','--env','GIT_CONFIG_KEY_0=safe.directory','--env','GIT_CONFIG_VALUE_0=/scan',image,mode,'--config=/report/default.toml','--ignore-gitleaks-allow','--gitleaks-ignore-path=/report','--redact=100','--exit-code=23','--no-banner','--report-format=json','--report-path=/report/scan.json',...(mode==='git'?['--log-opts=--all']:[]),'/scan'];
    const result=docker(args,600000),status=result.error?.code??result.status;
    const file=path.join(reportDir,'scan.json');let findings=[];
    if(fs.existsSync(file)){const data=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(data)&&data!==null)throw Error('Unexpected scanner report structure');findings=(data??[]).map(f=>({rule:String(f.RuleID??'unknown').slice(0,100),file:String(f.File??'unknown').replace(/^\/scan\//,'').replace(/[\x00-\x1f\x7f]/g,'?').slice(0,500),line:Number(f.StartLine??0),endLine:Number(f.EndLine??0),commit:/^[a-f0-9]{40}$/.test(f.Commit??'')?f.Commit:undefined}));}
    else if(status===0)throw Error('Scanner reported success without report evidence');
    console.log('GITLEAKS',mode,'STATUS:',status,'FINDINGS:',findings.length);
    for(const f of findings)console.log('REVIEW FINDING:',JSON.stringify(f));
    if(status===0&&findings.length===0)return 0;
    if(status===23&&findings.length===1&&isReviewedFixture(mode,source,findings[0])){
      console.log('REVIEWED SYNTHETIC FIXTURE ONLY:',mode,JSON.stringify(findings[0]),'exact line and whole-file SHA256 matched; raw scanner finding exit 23 retained above');
      return 0;
    }
    return status===0?1:status;
  }finally{
    const check=docker(['inspect','--format','{{index .Config.Labels "global-robotics.gitleaks"}}',name]);
    if(check.status===0){if(check.stdout.trim()!==id)throw Error('Scanner container ownership mismatch');const rm=docker(['rm','-f',name]);if(rm.status!==0)issues.push('Owned scanner container cleanup failed: '+name);}
    else if(check.error||!/no such (object|container)/i.test(check.stderr??''))issues.push('Scanner container cleanup could not be confirmed');
    fs.rmSync(reportDir,{recursive:true,force:true,maxRetries:3});
  }
}
try{
  if(process.argv.slice(2).some(a=>a!=='--candidate'))throw Error('Unsupported argument');
  const paths=[...new Set(git('ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(Boolean))];
  const history=git('log','--all','--format=','--name-only','-z').split('\0').map(x=>x.trim()).filter(Boolean);
  const flags=[...new Set([...paths,...history].filter(risky))];
  if(flags.length){issues.push('Sensitive path candidates in worktree or history');for(const f of flags.slice(0,100))console.log('REVIEW PATH:',f);}
  const probes=['.env','.env.local','.env.production','node_modules/probe','.next/probe','.turbo/probe','coverage/probe','playwright-report/probe','test-results/probe','release-test.log','backup.dump','preview.tar.gz','server.key','server.pem'];
  for(const probe of probes){const r=spawnSync('git',['check-ignore','--no-index','-q',probe],{cwd:root,windowsHide:true});if(r.status!==0)issues.push('Missing ignore rule: '+probe);}
  if(!paths.includes('.env.example'))issues.push('Root .env.example missing');
  if(!paths.includes('LICENSE'))issues.push('Owner-approved LICENSE missing');
  if(!candidate){if(git('status','--porcelain=v1','-z').length)issues.push('Committed candidate is not clean');git('diff','--check','HEAD^','HEAD');}
  if(!fs.statSync(path.join(root,'.git')).isDirectory())throw Error('Expected ordinary Git repository; review linked worktree separately');
  if(git('rev-parse','--is-shallow-repository').trim()!=='false')issues.push('Shallow Git history; complete history scan requires a full clone');
  const hist=scan('git',root);if(hist!==0)issues.push('History secret scan did not pass');
  if(!flags.length){tmp=fs.mkdtempSync(path.join(path.dirname(root),'gr-release-scan-'));for(const rel of paths){const src=safe(rel);if(!fs.existsSync(src)||!fs.statSync(src).isFile())throw Error('Missing or non-file candidate: '+rel);const target=path.join(tmp,rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(src,target);}const current=scan('dir',tmp);if(current!==0)issues.push('Candidate secret scan did not pass');}
  else issues.push('Candidate scan deferred until sensitive path candidates are resolved');
}catch(e){issues.push(String(e.message));}
finally{if(tmp){try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});}catch{issues.push('Local scanner copy cleanup failed: '+tmp);}}}
console.log('RELEASE REVIEW MODE:',candidate?'uncommitted candidate':'committed candidate');
for(const issue of issues)console.log('BLOCK:',issue);
if(issues.length){console.log('RELEASE SECURITY REVIEW BLOCKED');process.exitCode=1;}else{console.log('RELEASE FILE/HISTORY/SECRET CHECK PASS');}
console.log('Owner must confirm remote visibility and licensing, and verify the exact final commit. No push performed; scanner success is not proof of absence of every secret.');
