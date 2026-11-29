// Runs via stdin inside the disposable application container.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require = createRequire(import.meta.url);
import {createHash, randomUUID} from "node:crypto";
const {prisma} = require("./lib/prisma.ts");
const base = "http://localhost:3000";
const email = "probe@example.invalid";
let step = "database target";

async function verify() {
  const target = new URL(process.env.DATABASE_URL);
  assert.equal(target.hostname, "db");
  assert.equal(target.pathname, "/fixture");
  if (process.argv[2] === "pdf") {
    step = "quotation pdf";
    const response = await fetch(base+"/api/quotation/pdf",{method:"POST",headers:{authorization:"Bearer "+process.env.FIXTURE_TOKEN}});
    assert.equal(response.status,200);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,5).toString(),"%PDF-");
    return;
  }
  if (process.argv[2] === "seed") {
    step = "seed";
    const {hashPassword} = await import("better-auth/crypto");
    const user = await prisma.user.create({data:{id:randomUUID(),email,name:"QA",emailVerified:true,role:"admin"}});
    await prisma.account.create({data:{id:randomUUID(),userId:user.id,accountId:user.id,providerId:"credential",password:await hashPassword(process.env.FIXTURE_LOGIN)}});
    await prisma.product.create({data:{slug:"probe",modelCode:"PROBE",name:"Fixture",category:"fixture",imageUrl:"/product-images/probe.png"}});
    const company = await prisma.company.create({data:{name:"Fixture",country:"US"}});
    const contact = await prisma.contact.create({data:{companyId:company.id,email,fullName:"Fixture"}});
    const inquiry = await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Fixture"}});
    const quote = await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:"PROBE-Q"}});
    const expiresAt = new Date(Date.now()+86400000);
    const rev = await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:user.id,snapshot:{
      quotationNumber:"PROBE-Q",companyName:"Fixture",currency:"USD",validUntil:expiresAt.toISOString().slice(0,10),lines:[{description:"Fixture",quantity:1,unitPrice:"1.00"}]}}});
    await prisma.quotationApproval.create({data:{revisionId:rev.id,requestedById:user.id,status:"INTERNAL_APPROVED"}});
    await prisma.quotationCustomerLink.create({data:{revisionId:rev.id,expiresAt,tokenHash:createHash("sha256").update(process.env.FIXTURE_TOKEN).digest("hex")}});
  }
  step = "readiness";
  assert.equal((await fetch(base)).status,200);
  assert.equal((await fetch(base+"/api/inquiries",{method:"POST"})).status,503);
  step = "login";
  const signed = await fetch(base+"/api/auth/sign-in/email",{method:"POST",headers:{origin:"https://localhost","content-type":"application/json"},
    body:JSON.stringify({email,password:process.env.FIXTURE_LOGIN})});
  assert.equal(signed.status,200);
  const cookies = signed.headers.getSetCookie();
  assert.ok(cookies.some(c=>/; Secure/i.test(c) && /; HttpOnly/i.test(c)));
  const cookie = cookies.map(c=>c.split(";")[0]).join("; ");
  assert.equal((await (await fetch(base+"/api/auth/get-session",{headers:{cookie}})).json()).user.email,email);
  step = "private media";
  const image = base+"/product-images/probe.png";
  assert.equal((await fetch(image)).status,404);
  const privateFile = await fetch(image,{headers:{cookie}});
  assert.equal(privateFile.status,200);
  assert.equal(createHash("sha256").update(Buffer.from(await privateFile.arrayBuffer())).digest("hex"),"0375eeeb2ff740d25d2c88eeede950bb25ff6ab1c092846e8062cbc6425d18ed");
}
verify().catch(()=>{console.error("FAILED: "+step);process.exitCode=1;}).finally(()=>prisma.$disconnect());

