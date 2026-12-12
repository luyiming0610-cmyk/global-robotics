# Reproducible synthetic application showcase.
# Uses an isolated Compose acceptance environment.

from pathlib import Path
from datetime import datetime
from uuid import uuid4
import subprocess
import json
import os
import sys
if not __debug__:
    raise RuntimeError("Python optimization mode is not supported")
root = Path(__file__).resolve().parents[1]
os.chdir(root)
assert sys.argv[1:] in ([], ["--check"])
def run(*args):
    return subprocess.check_output(args, text=True).strip()
assert run("git", "rev-parse", "v1.0.0^{commit}") == "23ca155eac5345238c6156bcf5380600d1dcc54d"
subprocess.run([
    "git", "diff", "--quiet", "v1.0.0", "--",
    "app", "components", "lib", "prisma",
    "deploy", "public", "tests", "Dockerfile",
    "package.json", "package-lock.json"
], check=True)
initial_status = run("git", "status", "--porcelain")
image = os.environ.get(
    "RC_IMAGE",
    "global-robotics-rc:p17-34e7b85a3985"
)
image_id = run(
    "docker", "image", "inspect", image,
    "--format", "{{.Id}}"
)
if image == "global-robotics-rc:p17-34e7b85a3985":
    assert image_id == "sha256:e019f01e55b2820de1b54d5b4ecae8b1bc0fd3cef5c445effb78bb971480021f"
print("DEMO IMAGE:", image)
print("IMAGE ID:", image_id)
destination = root.parent / (
    "showcase-professional-" + datetime.now().strftime("%Y%m%d-%H%M%S")
)

browser = (root / "tests/production-business.mjs").read_text(encoding="utf-8")
fixture = (root / "tests/production-fixture.mjs").read_text(encoding="utf-8")
compose = (root / "tests/compose-rc.py").read_text(encoding="utf-8")
def patch(text, old, new):
    assert text.count(old) == 1, "Marker mismatch: " + old[:100]
    return text.replace(old, new, 1)
print("===== 1. PREPARE SYNTHETIC SHOWCASE DATA =====")
fixture = patch(
    fixture,
    'modelCode: `${prefix.toUpperCase()}-1`, name: "P17 synthetic robot"',
    'modelCode: "DEMO-RA-01", name: "Demo R12 Industrial Robot"'
)
seed = r'''
    const categories = [
      {
        category: "robotic-arms",
        name: "Industrial Robot",
        image: "robotics-concept-hero.webp",
        specs: [
          {label:"Payload", value:"12 kg"},
          {label:"Reach", value:"1450 mm"},
          {label:"Axes", value:"6"}
        ],
        application: "Machine tending and assembly"
      },
      {
        category: "collaborative-robots",
        name: "Collaborative Robot",
        image: "cobot-concept.webp",
        specs: [
          {label:"Payload", value:"8 kg"},
          {label:"Reach", value:"1100 mm"},
          {label:"Axes", value:"6"}
        ],
        application: "Flexible assembly and material handling"
      },
      {
        category: "mobile-robots",
        name: "Mobile Robot",
        image: "mobile-robot-concept.webp",
        specs: [
          {label:"Payload", value:"500 kg"},
          {label:"Navigation", value:"SLAM"},
          {label:"Operating time", value:"8 hours"}
        ],
        application: "Intralogistics and material transport"
      },
      {
        category: "machine-vision",
        name: "Vision Inspection System",
        image: "vision-concept.webp",
        specs: [
          {label:"Resolution", value:"12 MP"},
          {label:"Interface", value:"GigE"},
          {label:"Frame rate", value:"60 fps"}
        ],
        application: "Quality inspection and defect detection"
      },
      {
        category: "automation-cells",
        name: "Automation Cell",
        image: "automation-concept.webp",
        specs: [
          {label:"Integration", value:"Industrial PLC"},
          {label:"Configuration", value:"Modular"},
          {label:"Power supply", value:"400 V"}
        ],
        application: "Integrated manufacturing automation"
      }
    ];
    const day = 86400000;
    const today = new Date();
    today.setUTCHours(0,0,0,0);
    const countries = ["DE","US","GB","NL","FR","CA","AU","SE"];
    function productData(c, index) {
      return {
        shortDescription: "Illustrative industrial automation configuration for demonstration.",
        description:
          "Synthetic demonstration product. Images are concept visualizations, " +
          "and all technical specifications are illustrative, not supplier-verified.",
        imageUrl: "/product-images/" + c.image,
        specifications: c.specs,
        applications: [c.application],
        highlights: [
          "Illustrative technical configuration",
          "Application-oriented product selection",
          "Available for demonstration RFQ"
        ],
        featured: index < 5,
        isPublished: true,
        isDemo: false
      };
    }
    await prisma.$transaction(async tx => {
      const products = [
        await tx.product.update({
          where: {id:product.id},
          data: productData(categories[0], 0)
        })
      ];
      for (let i=1; i<24; i++) {
        const c = categories[i % categories.length];
        const code = String(i+1).padStart(2,"0");
        products.push(await tx.product.create({
          data: {
            ...productData(c,i),
            slug: "showcase-" + code,
            modelCode: "DEMO-" + code,
            name: "Demo " + c.name + " " + code,
            category: c.category
          }
        }));
      }
      const companies = [];
      const companyTypes = [
        "Automation Systems",
        "Precision Manufacturing",
        "Industrial Logistics",
        "Engineering Solutions",
        "Assembly Technologies",
        "Factory Integration"
      ];
      for (let i=0; i<30; i++) {
        const code = String(i+1).padStart(2,"0");
        const company = await tx.company.create({
          data: {
            name: "Demo " + companyTypes[i%6] + " " + code,
            country: countries[i%countries.length],
            ownerId: admin.id,
            createdAt: new Date(today.getTime()-180*day)
          }
        });
        const contact = await tx.contact.create({
          data: {
            companyId: company.id,
            fullName: "Demo Procurement " + code,
            position: "Procurement Manager",
            email: "procurement-" + code + "@example.invalid"
          }
        });
        companies.push({company,contact});
      }
      let quoteCount = 0;
      let orderCount = 0;
      for (let i=0; i<120; i++) {
        const offset = 179 - Math.floor(178*Math.sqrt(i/119));
        const created = new Date(
          today.getTime() - offset*day + 9*3600000
        );
        const time = hours => new Date(
          created.getTime()+hours*3600000
        );
        const {company,contact} = companies[i%30];
        const p = products[(i*7+3)%24];
        const quantity = 1 + i%8;
        const price = (4500+(i%17)*1250).toFixed(2);
        const hasQuote = i%3 !== 2;
        const mode = quoteCount%8;
        const isOrder = hasQuote && mode<5;
        const inquiry = await tx.inquiry.create({
          data: {
            companyId:company.id,
            contactId:contact.id,
            status:isOrder?"CLOSED":hasQuote?"QUOTED":i%2?"NEW":"REVIEWING",
            application:"Synthetic project for industrial automation.",
            source:"WEBSITE",
            createdAt:created,
            items:{
              create:{
                productId:p.id,
                modelSnapshot:p.modelCode,
                productNameSnapshot:p.name,
                quantity,
                requirements:"Demonstration technical requirements"
              }
            }
          },
          include:{items:true}
        });
        if (i%7===0 && !isOrder) {
          await tx.inquiryFollowUp.create({
            data:{
              inquiryId:inquiry.id,
              authorId:admin.id,
              channel:"EMAIL",
              note:"Demo follow-up: confirm project requirements.",
              nextFollowUpOn:new Date(
                today.getTime()+((i%9)-3)*day
              ),
              createdAt:time(1)
            }
          });
        }
        if (!hasQuote) continue;
        quoteCount++;
        const quotationNumber =
          "RFQ-" + created.getUTCFullYear() + "-" +
          String(inquiry.referenceSeq).padStart(6,"0") + "-Q01";
        const expiry = new Date(created.getTime()+30*day);
        const commercial = {
          currency:"USD",
          incoterm:"FOB",
          deliveryPlace:"Shanghai terminal",
          leadTime:"30 calendar days",
          paymentTerms:"Bank transfer, Net 30"
        };
        const quotation = await tx.quotation.create({
          data:{
            inquiryId:inquiry.id,
            quotationNumber,
            status:mode===7?"DRAFT":mode===6?"READY":"SENT",
            ...commercial,
            validUntil:expiry,
            createdAt:time(1),
            lines:{
              create:{
                inquiryItemId:inquiry.items[0].id,
                position:0,
                modelCode:p.modelCode,
                description:p.name,
                quantity,
                unitPrice:price
              }
            }
          }
        });
        if (mode===7) continue;
        const revision = await tx.quotationRevision.create({
          data:{
            quotationId:quotation.id,
            version:1,
            reviewedById:admin.id,
            createdAt:time(2),
            snapshot:{
              quotationNumber,
              companyName:company.name,
              companyCountry:company.country,
              contactName:contact.fullName,
              contactEmail:contact.email,
              ...commercial,
              validUntil:expiry.toISOString().slice(0,10),
              lines:[{
                modelCode:p.modelCode,
                description:p.name,
                quantity,
                unitPrice:price,
                requirements:"Synthetic demonstration"
              }]
            }
          }
        });
        const pending = mode===6;
        await tx.quotationApproval.create({
          data:{
            revisionId:revision.id,
            status:pending?"PENDING":"INTERNAL_APPROVED",
            requestedById:admin.id,
            reviewedById:pending?null:reviewer.id,
            requestedAt:time(2),
            decidedAt:pending?null:time(3),
            requestNote:"Synthetic demonstration history",
            decisionNote:pending?null:"Demo independent approval"
          }
        });
        if (pending) continue;
        await tx.quotationCustomerLink.create({
          data:{
            revisionId:revision.id,
            tokenHash:randomUUID().replaceAll("-","")+
              randomUUID().replaceAll("-",""),
            expiresAt:new Date(created.getTime()+7*day),
            revokedAt:today,
            deliveredAt:time(4),
            viewedAt:time(5),
            decision:isOrder?"ACCEPTED":"DECLINED",
            decidedAt:time(6),
            reason:isOrder?null:"Demo project postponed"
          }
        });
        if (!isOrder) continue;
        const status = orderCount%5===0?"CONFIRMED":
          orderCount%5===1?"SHIPPED":"DELIVERED";
        orderCount++;
        await tx.salesOrder.create({
          data:{
            quotationId:quotation.id,
            version:1,
            purchaseReference:"DEMO-PO-"+orderCount,
            status,
            createdAt:time(7),
            shipmentReference:status==="CONFIRMED"?null:"DEMO-SHIP-"+orderCount,
            shippedAt:status==="CONFIRMED"?null:time(8),
            deliveredAt:status==="DELIVERED"?time(9):null
          }
        });
      }
      for (let i=0;i<8;i++) {
        await tx.marketingCampaign.create({
          data:{
            name:"Demo "+countries[i]+" Industrial Campaign",
            targetPath:"/products",
            source:i%2?"linkedin":"google",
            medium:i%2?"social":"cpc",
            status:i%3?"ACTIVE":"DRAFT",
            content:"showcase",
            createdById:admin.id
          }
        });
      }
      if (products.length!==24 || quoteCount!==80 || orderCount!==50) {
        throw new Error("Unexpected showcase inventory");
      }
    },{maxWait:10000,timeout:120000});
'''
fixture = patch(
    fixture,
    "    console.log(JSON.stringify({ productId:",
    seed + "\n    console.log(JSON.stringify({ productId:"
)
print("===== 2. PREPARE CONCEPT MEDIA =====")
compose = patch(
    compose,
    "import tempfile",
    "import tempfile\nimport shutil"
)
compose = patch(
    compose,
    "    root = Path(folder)",
    '''    root = Path(folder)
    media = root / "showcase-media" / "product-images"
    media.mkdir(parents=True)
    for name in [
        "robotics-concept-hero.webp",
        "cobot-concept.webp",
        "mobile-robot-concept.webp",
        "vision-concept.webp",
        "automation-concept.webp"
    ]:
        shutil.copyfile(Path("public") / name, media / name)
'''
)
compose = patch(
    compose,
    "  web:\n    environment:",
    """  web:
    volumes: !override ["{(root/'showcase-media').as_posix()}:/srv/media:ro"]
    environment:"""
)
print("===== 3. PREPARE SCREENSHOT CAPTURE =====")
browser = patch(
    browser,
    'import { chromium } from "playwright-core";',
    '''import { chromium } from "playwright-core";
import { join } from "node:path";'''
)
assert browser.count("baseURL: origin, ignoreHTTPSErrors: true")==4
browser = browser.replace(
    "baseURL: origin, ignoreHTTPSErrors: true",
    "baseURL: origin, ignoreHTTPSErrors: true, viewport:{width:1440,height:1000}"
)
browser = browser.replace("timeout: 60000", "timeout: 180000")
browser = patch(
    browser,
    '"P17 synthetic buyer"',
    '"Demo Nordic Automation"'
)
browser = patch(
    browser,
    '"P17 contact"',
    '"Demo Procurement Manager"'
)
browser = patch(
    browser,
    '"P17 synthetic industrial robot"',
    '"Demo R12 Industrial Robot"'
)
browser = patch(browser, '"19.95"', '"12500.00"')
browser = patch(browser, '), 19.95);', '), 12500);')
browser = patch(
    browser,
    '"Total USD 59.85"',
    '"Total USD 37,500.00"'
)
browser = patch(
    browser,
    "  workflow: {",
    r'''
  const screenshotDir = process.env.GR_SHOWCASE_DIR;
  async function capture(p,name,fullPage=false) {
    const decline = p.getByRole("button",{name:"Decline",exact:true});
    if (await decline.isVisible().catch(()=>false)) {
      await decline.click();
    }
    await p.evaluate(async()=>{
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      await document.fonts.ready;
      await Promise.race([
        Promise.all(Array.from(document.images).map(
          image=>image.decode().catch(()=>{})
        )),
        new Promise(resolve=>setTimeout(resolve,4000))
      ]);
      window.scrollTo(0,0);
      await new Promise(resolve=>
        requestAnimationFrame(()=>requestAnimationFrame(resolve))
      );
    });
    await p.screenshot({
      path:join(screenshotDir,name+".png"),
      fullPage,
      animations:"disabled",
      mask:[
        p.locator('input[type="password"]'),
        p.getByLabel("Customer quotation link"),
        p.getByLabel("Buyer confirmation code"),
        p.getByLabel("Confirmation code")
      ],
      maskColor:"#102A43",
      timeout:20000
    });
    console.log("SCREENSHOT SAVED:",name);
  }
  async function captureSafe(p,name,fullPage=false) {
    try {
      await capture(p,name,fullPage);
    } catch(error) {
      console.log("SCREENSHOT FAILED:",name,error.name);
    }
  }
  async function openShowcase(context,url,heading,name,fullPage=false) {
    const p = await context.newPage();
    try {
      await p.goto(url);
      await p.getByRole("heading",{
        name:heading,exact:true
      }).first().waitFor();
      await capture(p,name,fullPage);
      if (name==="11-analytics") {
        const forecast = p.locator("#forecast");
        assert.equal(
          await forecast.getByText("Insufficient data",{
            exact:true
          }).count(),0
        );
        await forecast.screenshot({
          path:join(screenshotDir,"13-forecast.png"),
          animations:"disabled"
        });
        console.log("FORECAST DATA VERIFIED");
        console.log("SCREENSHOT SAVED: 13-forecast");
      }
    } catch(error) {
      console.log("SHOWCASE PAGE FAILED:",name,error.name);
    } finally {
      await p.close();
    }
  }
  workflow: {'''
)
browser = patch(
    browser,
    "  await page.goto(`/products/${seed.slug}`);",
    '''  await page.goto(`/products/${seed.slug}`);
  await page.getByRole("heading",{
    name:"Demo R12 Industrial Robot",exact:true
  }).waitFor();
  await captureSafe(page,"03-product-detail");'''
)
browser = patch(
    browser,
    "  const posted = page.waitForRequest(",
    '''  await captureSafe(page,"04-rfq",true);
  const posted = page.waitForRequest('''
)
browser = patch(
    browser,
    '    console.log("DRAFT DATABASE VERIFIED");',
    '''    console.log("DRAFT DATABASE VERIFIED");
    await captureSafe(admin,"07-quotation",true);'''
)
browser = patch(
    browser,
    '  await runStep("reviewer-approve-internally", async () => {',
    '''  await captureSafe(reviewerPage,"08-approval",true);
  await runStep("reviewer-approve-internally", async () => {'''
)
browser = patch(
    browser,
    '  await runStep("download-customer-pdf", async () => {',
    '''  await captureSafe(page,"09-customer-quotation");
  await runStep("download-customer-pdf", async () => {'''
)
browser = patch(
    browser,
    "    status: delivered.orderStatus\n  });",
    '''    status: delivered.orderStatus
  });
  await openShowcase(buyer,"/","Industrial Robotics and Automation","01-homepage");
  await openShowcase(buyer,"/products","Product Catalog","02-product-catalog");
  await openShowcase(staff,"/admin","Operations Dashboard","05-dashboard");
  await openShowcase(staff,"/admin/customers","Customer Directory","06-crm");
  await openShowcase(staff,"/admin/orders","Orders","10-orders");
  await openShowcase(staff,"/admin/analytics","Analytics","11-analytics",true);
  await openShowcase(staff,"/admin/marketing/campaigns","Campaign Links","12-marketing",true);'''
)
suffix = uuid4().hex[:8]
browser_file = root / "tests" / ("showcase-" + suffix + ".mjs")
fixture_file = root / "tests" / ("showcase-fixture-" + suffix + ".mjs")
browser = patch(
    browser,
    '"./production-fixture.mjs"',
    json.dumps("./"+fixture_file.name)
)
compose = patch(
    compose,
    '["node", "tests/production-business.mjs"]',
    json.dumps(["node",str(browser_file)])
)
for source in [browser,fixture]:
    subprocess.run(
        ["node","--input-type=module","--check"],
        input=source.encode("utf-8"),
        check=True
    )
compiled = compile(compose,"showcase-compose","exec")
if "--check" in sys.argv:
    print("DEMO PREFLIGHT PASSED")
    print("No containers started")
    print("No database changes")
    raise SystemExit(0)
destination.mkdir()
print("===== 4. RUN ISOLATED SHOWCASE =====",flush=True)
print("OUTPUT:",destination,flush=True)
try:
    browser_file.write_text(browser,encoding="utf-8")
    fixture_file.write_text(fixture,encoding="utf-8")
    os.environ["RC_IMAGE"] = image
    os.environ["GR_SHOWCASE_DIR"] = str(destination)
    os.environ["GR_TEST_BUYER_DECISION"] = "ACCEPTED"
    os.environ.pop("RC_PREVIOUS_IMAGE",None)
    sys.argv = [
        "tests/compose-rc.py",
        "--business-stage",
        "order"
    ]
    exec(compiled,{
        "__name__":"__main__",
        "__file__":"tests/compose-rc.py"
    })
finally:
    browser_file.unlink(missing_ok=True)
    fixture_file.unlink(missing_ok=True)
print("\n===== 5. SHOWCASE INVENTORY =====")
screenshots = sorted(destination.glob("*.png"))
for file in screenshots:
    print(file.name,round(file.stat().st_size/1024,1),"KB")
print("Screenshots:",len(screenshots),"/ 13")
print("Output directory:",destination)
assert run("git","status","--porcelain") == initial_status
print("Repository unchanged")
print("Development database unchanged")
print("No Web image rebuild")
print("No Git commit or push")
os.startfile(str(destination))
assert len(screenshots)==13, "Some screenshots require review"
print("P20.4.2 SHOWCASE CAPTURE PASSED")