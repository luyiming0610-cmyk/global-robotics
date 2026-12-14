import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {commercialLines,commercialTotals,parseManualOverride,readManualOverride,snapshotOverride}=require("../lib/cpq-commercial.ts");
const {manualAmount}=require("../lib/cpq-quotation-contract.ts");
const {readSnapshot,getSubtotal}=require("../lib/quotation-snapshot.ts");
const id="12345678-1234-4123-8123-123456789abc";
const amount={quantity:3,unitPrice:"89.70",merchandise:"269.10",shipping:"8.00",tax:"27.71",total:"304.81"};
const row={line:{modelCode:"GR-500",description:"Robot with controller",quantity:3,unitPrice:"89.70",inquiryItemId:id,requirements:null},amount};
test("commercial freeze includes freight and tax exactly once in existing snapshot readers",()=>{
 const result=commercialLines([row],null);assert.equal(result.totals.total,"304.81");assert.deepEqual(result.lines.map(l=>[l.description,l.quantity,l.unitPrice]),[["Robot with controller",3,"89.70"],["Freight",1,"8.00"],["Tax",1,"27.71"]]);
 const snapshot=readSnapshot({currency:"USD",lines:result.lines,cpqCommercial:{evidence:[{secret:"private"}]}});assert.equal(getSubtotal(snapshot),30481n);assert.equal(Object.hasOwn(snapshot,"cpqCommercial"),false);assert.equal(snapshot.lines[1].modelCode,"");
});
test("manual quote overrides whole quote fees without stacking automatic charges",()=>{
 const override=parseManualOverride({reason:"Approved negotiated freight",shipping:"20.00",tax:"0"},"admin");const a=manualAmount(3,"100.00");const result=commercialLines([{line:{...row.line,unitPrice:"100"},amount:a}],override);assert.equal(result.totals.total,"320.00");assert.equal(result.lines.length,2);assert.equal(result.lines[1].description,"Freight");assert.deepEqual(snapshotOverride({cpqCommercial:{mode:"MANUAL",override}}),override);assert.throws(()=>commercialTotals([amount],override),/INVALID_OVERRIDE/);
});
test("zero freight and tax do not create fake zero-priced lines",()=>{const a=manualAmount(3,"89.70");assert.equal(commercialLines([{...row,amount:a}],null).lines.length,1);});
test("mixed quote includes ordinary merchandise and fees without inventing charges",()=>{const a=manualAmount(2,"12.50");const result=commercialLines([row,{line:{...row.line,inquiryItemId:"22345678-1234-4123-8123-123456789abc",quantity:2,unitPrice:"12.50"},amount:a}],null);assert.equal(result.totals.total,"329.81");assert.equal(getSubtotal(readSnapshot({lines:result.lines})),32981n);});
for(const patch of [{reason:""},{shipping:""},{tax:"-1"},{tax:"1.001"},{tax:0},{actorId:"forged"}])test("manual override rejects "+JSON.stringify(patch),()=>assert.throws(()=>parseManualOverride({reason:"Negotiated amount",shipping:"0",tax:"0",...patch},"admin")));
test("quote cannot freeze mismatched product price or quantity",()=>{assert.throws(()=>commercialLines([{...row,line:{...row.line,unitPrice:"1"}}],null),/INVALID_DRAFT_BINDING/);assert.throws(()=>commercialLines([{...row,line:{...row.line,quantity:1}}],null),/INVALID_DRAFT_BINDING/);});
test("pending item remains pending; oversized fee cannot enter legacy unit-price contract",()=>{assert.equal(commercialTotals([null],null),null);assert.throws(()=>commercialLines([{...row,amount:{...amount,shipping:"1000000000000.00",tax:"0.00",total:"1000000000269.10"}}],null),/FEE_LIMIT/);});
test("legacy snapshots retain behavior and empty override is automatic",()=>{assert.equal(readManualOverride({}),null);assert.equal(snapshotOverride({lines:[]}),null);assert.equal(snapshotOverride({cpqCommercial:{mode:"AUTOMATIC",override:null}}),null);assert.throws(()=>snapshotOverride({cpqCommercial:{mode:"MANUAL",override:null}}));});
