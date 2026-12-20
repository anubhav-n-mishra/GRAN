const assert = require("node:assert/strict");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright-core");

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
        await route("Priority");
        assert.equal(await cards.count(),3);
        await click("Start →",newCard);
        await click("Finish ✓",newCard);
        await page.reload();
        await page.locator(".lane2 .card").filter({hasText:task}).waitFor();
        await click("Archive",newCard);
        assert.equal(await newCard.count(),0);
        await click("Undo");
        await newCard.waitFor();
        await click("Archive",newCard);
        await route("Archive");
        await click("Restore",newCard);
        await route("Board");
        await page.locator(".lane0 .card").filter({hasText:task}).waitFor();
        await click("Start →",newCard);
        await click("Back",newCard);
        for(const width of [320,390,768,1024,1440]) {
            await page.setViewportSize({width,height:780});
            assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
        }
        assert.deepEqual(errors, []);
        console.log("Relay",browser.version(),"passed");
    } finally { await browser.close(); }
}
test().catch(err=>{console.error(err);process.exitCode=1});
