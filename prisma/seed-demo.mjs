// Illustrative showcase only. Never import into a commercial database.
export const showcaseProducts = [
  ["arm", "DEMO-ARM-06", "Demo industrial robotic arm", "robotic-arms", "Six-axis handling example", "6 kg (illustrative)", "900 mm (illustrative)"],
  ["cobot", "DEMO-COBOT-10", "Demo collaborative robot", "collaborative-robots", "Collaborative assembly example", "10 kg (illustrative)", "1300 mm (illustrative)"],
  ["mobile", "DEMO-AMR-300", "Demo autonomous mobile robot", "mobile-robots", "Intralogistics example", "300 kg (illustrative)", null],
  ["vision", "DEMO-VISION-01", "Demo machine vision system", "machine-vision", "Inspection example", null, null],
  ["cell", "DEMO-CELL-01", "Demo automation workcell", "automation-cells", "Integrated handling example", null, null],
];
export async function seedShowcase(prisma) {
  const rows=[];
  for (const [asset,modelCode,name,category,summary,payload,reach] of showcaseProducts) {
    const specs=[{label:"Data status",value:"Illustrative only"},...(payload?[{label:"Payload",value:payload}]:[]),...(reach?[{label:"Reach",value:reach}]:[])];
    rows.push(await prisma.product.create({data:{slug:`p25-showcase-${asset}`,modelCode,name,category,shortDescription:`${summary}. Synthetic showcase data; not manufacturer specifications.`,description:"Demonstration record and original illustrative 3D render. Not a commercial offer or verified manufacturer specification.",specifications:specs,metrics:{create:[...(payload?[{key:"payloadKg",value:Number.parseFloat(payload)}]:[]),...(reach?[{key:"reachMm",value:Number.parseFloat(reach)}]:[])]},featured:true,isPublished:true,isDemo:false,imageUrl:`/product-images/p25-showcase-${asset}.webp`}}));
  }
  return rows;
}
