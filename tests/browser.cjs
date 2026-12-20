const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

async function test() {
    const browser = await chromium.launch({executablePath: process.env.CHROME});
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(4000);
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.goto(pathToFileURL(process.argv[2]).href);
        const link = name => page.getByRole("link", {name, exact:true}).click();
        const boxes = page.getByRole("checkbox");
        const input = page.getByRole("textbox");
        assert.equal(await boxes.count(), 3);
        await boxes.first().check();
        await input.fill("draft");
        await link("Completed");
        await page.waitForFunction(() => document.querySelectorAll("label").length === 1);
        assert.equal(await input.inputValue(), "draft");
        await page.goBack();
        await page.waitForFunction(() => document.querySelectorAll("label").length === 3);
        await page.goForward();
        await page.waitForFunction(() => document.querySelectorAll("label").length === 1);
        const task = "<img src=x onerror=alert(1)>";
        await input.fill(task);
        await input.press("Enter");
        await page.getByText(task).waitFor();
        assert.equal(await page.locator("img").count(), 0);
        await page.reload();
        assert.equal(await boxes.count(), 4);
        assert(await boxes.first().isChecked());
        await link("Active");
        await page.waitForFunction(() => document.querySelectorAll("label").length === 3);
        await page.setViewportSize({width:320,height:680});
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        // Removal commits asynchronously under a Web Lock. Wait for the
        // rendered change before navigating away, then verify persistence.
        await page.getByRole("button", {name:"Remove"}).last().click();
        await page.waitForFunction(() => document.querySelectorAll("label").length === 2);
        await page.reload();
        assert.equal(await boxes.count(), 2);
        assert.deepEqual(errors, []);
        console.log("Daymark browser tests passed");
        if (process.argv[3]) {
            await page.goto(pathToFileURL(process.argv[3]).href);
            await page.getByText('"tea, green",12',{exact:true}).waitFor();
            assert.deepEqual(errors, []);
            console.log("Portable JSON and CSV browser tests passed");
        }
    } finally {
        await browser.close();
    }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
