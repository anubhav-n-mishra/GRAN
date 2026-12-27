const assert = require("node:assert/strict");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright-core");
const {readFileSync} = require("node:fs");
const {createServer} = require("node:http");

async function sharedBoard(browser) {
    const html = readFileSync(process.argv[2]);
    const server = createServer((req,res)=>{
        res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
        res.end(html);
    });
    await new Promise((resolve,reject)=>{
        server.once("error",reject);
        server.listen(0,"127.0.0.1",resolve);
    });
    const context = await browser.newContext();
    context.setDefaultTimeout(5000);
    const errors = [];
    context.on("page",page=>page.on("pageerror",err=>errors.push(err.message)));
    const url = "http://127.0.0.1:"+server.address().port+"/board.html";
    const add = async (page,text)=>{
        const field = page.getByRole("textbox");
        await field.fill(text);
        await field.press("Enter");
        await page.getByText(text,{exact:true}).waitFor();
    };
    try {
        const a = await context.newPage(), b = await context.newPage();
        await Promise.all([a.goto(url),b.goto(url)]);
        await add(a,"Card A");
        await add(b,"Card B");
        // A's Undo belongs to its older snapshot. It must not undo B's card.
        await a.getByRole("button",{name:"Undo"}).click();
        await a.getByRole("status").filter({hasText:"Review the updated page"}).waitFor();
        await a.reload();
        await a.locator(".card").first().waitFor();
        assert.equal(await a.locator(".card").count(),7);
        await Promise.all([add(a,"Card C"),add(b,"Card D")]);
        for (const page of [a,b]) {
            await page.reload();
            await page.locator(".card").first().waitFor();
            assert.equal(await page.locator(".card").count(),9);
            for (const label of ["Card A","Card B","Card C","Card D"])
                assert.equal(await page.getByText(label,{exact:true}).count(),1);
        }
        // A stale archive action must not erase a newer edit or the local draft.
        await b.getByRole("textbox").fill("Draft");
        const card = page=>page.locator(".card").filter({hasText:"Card A"});
        await card(a).getByRole("button",{name:"Archive"}).click();
        await card(a).waitFor({state:"detached"});
        await card(b).getByRole("button",{name:"Start",exact:false}).click();
        await b.getByRole("status").filter({hasText:"Review the updated page"}).waitFor();
        assert.equal(await b.getByRole("textbox").inputValue(),"Draft");
        await b.getByRole("link",{name:"Archive"}).click();
        await card(b).waitFor();

        const denied = await context.newPage();
        await denied.addInitScript(()=>{
            IDBObjectStore.prototype.put = ()=>{ throw new DOMException("Storage full","QuotaExceededError"); };
        });
        await denied.goto(url);
        await add(denied,"Local only");
        await denied.getByRole("status").filter({hasText:"only in this tab"}).waitFor();
        await add(denied,"Another local edit");
        assert.equal(await denied.getByText("Local only",{exact:true}).count(),1);
        await a.reload();
        await a.locator(".card").first().waitFor();
        assert.equal(await a.getByText("Local only",{exact:true}).count(),0);

        // Check the same interleaving with no Web Locks available.
        const fallback = await context.newPage();
        await fallback.addInitScript(()=>Object.defineProperty(navigator,"locks",{value:undefined}));
        await fallback.goto(url);
        await Promise.all([add(a,"Before fallback"),add(fallback,"After fallback")]);
        await a.reload();
        for (const label of ["Before fallback","After fallback"])
            await a.getByText(label,{exact:true}).waitFor();

        // Every origin transaction must see the prior tab's committed
        // revision even when the old localStorage snapshot stays stale.
        const tabs=await Promise.all(Array.from({length:4},()=>context.newPage()));
        for (const tab of tabs) {
            await tab.addInitScript(()=>Object.defineProperty(navigator,"locks",{value:undefined}));
        }
        const shared=new URL("/race.html",url).href;
        await a.evaluate(()=>localStorage.setItem("gran.ui.v1:/race.html","[]"));
        await Promise.all(tabs.map(tab=>tab.goto(shared)));
        for(let round=0;round<3;round++)
            await Promise.all(tabs.map((tab,i)=>add(tab,"round "+round+" tab "+i)));
        await tabs[0].reload();
        await tabs[0].locator(".card").first().waitFor();
        assert.equal(await tabs[0].locator(".card").count(),17);
        for(let round=0;round<3;round++) for(let i=0;i<4;i++)
            assert.equal(await tabs[0].getByText("round "+round+" tab "+i,{exact:true}).count(),1);
        assert.equal(await tabs[0].evaluate(()=>localStorage.getItem("gran.ui.v1:/race.html")),"[]");
        // A malformed v1 snapshot should survive recovery for manual rescue.
        const corrupt = await context.newPage();
        const key = "gran.ui.v1:/corrupt.html";
        await a.evaluate(key=>localStorage.setItem(key,"{unfinished"),key);
        await corrupt.goto(new URL("/corrupt.html",url).href);
        await corrupt.getByRole("status").filter({hasText:"only in this tab"}).waitFor();
        await add(corrupt,"Temporary card");
        assert.equal(await corrupt.evaluate(key=>localStorage.getItem(key),key),"{unfinished");
        assert.deepEqual(errors,[]);
    } finally {
        await context.close();
        server.close();
    }
}

async function test() {
    const browser = await chromium.launch({executablePath:process.env.CHROME});
    try {
        const page = await browser.newPage({viewport:{width:1440,height:950}});
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        page.setDefaultTimeout(4000);
        await page.goto(pathToFileURL(process.argv[2]).href);
        if (process.argv[3]) await page.screenshot({path:process.argv[3]});
        const cards = page.locator(".card");
        const task = "Prepare café sketches <strong>today</strong>";
        const newCard = cards.filter({hasText:task});
        const field = page.getByRole("textbox");
        const click = (label, root=page) => root.getByRole("button",{name:label,exact:true}).click();
        const route = async name => {
            await page.getByRole("link",{name,exact:true}).click();
            await page.locator('a[aria-current="page"]').filter({hasText:name}).waitFor();
        };
        assert.equal(await cards.count(),5);
        await field.fill(task);
        await field.press("Enter");
        await newCard.waitFor();
        assert.equal(await page.locator("strong").count(),0);
        await click("☆ Pin",newCard);
        await newCard.getByRole("button",{name:"☆ Pin",exact:true}).waitFor({state:"detached"});
        await route("Priority");
        assert.equal(await cards.count(),3);
        await click("Start →",newCard);
        await click("Finish ✓",newCard);
        await page.locator(".lane2 .card").filter({hasText:task}).waitFor();
        await page.reload();
        await page.locator(".lane2 .card").filter({hasText:task}).waitFor();
        await click("Archive",newCard);
        await newCard.waitFor({state:"detached"});
        await click("Undo");
        await newCard.waitFor();
        await click("Archive",newCard);
        await newCard.waitFor({state:"detached"});
        await route("Archive");
        await click("Restore",newCard);
        await newCard.waitFor({state:"detached"});
        await route("Board");
        await page.locator(".lane0 .card").filter({hasText:task}).waitFor();
        await click("Start →",newCard);
        await click("Back",newCard);
        for(const width of [320,390,768,1024,1440]) {
            await page.setViewportSize({width,height:780});
            assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
        }
        assert.deepEqual(errors, []);
        await sharedBoard(browser);
        console.log("Relay",browser.version(),"single-tab, concurrent updates, stale actions and storage failures passed");
    } finally { await browser.close(); }
}
test().catch(err=>{console.error(err);process.exitCode=1});
