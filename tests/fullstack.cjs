const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { chromium } = require("playwright-core");

async function test() {
    const target=process.argv[2];
    const command=process.argv.includes("--portable")
        ? (target.endsWith(".cjs") ? [process.execPath,target,"0"] : [target,"0"])
        : [process.execPath,"granlang/runner.mjs",target,"serve","0"];
    const server = spawn(command[0],command.slice(1),{stdio:["ignore","pipe","inherit"],windowsHide:true});
    let browser;
    try {
        const [line] = await once(server.stdout, "data", {signal: AbortSignal.timeout(15000)});
        const url = line.toString().trim().split(" ").pop();
        browser = await chromium.launch({executablePath: process.env.CHROME});
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        const errors = [], sent = [];
        page.on("pageerror", e => errors.push(e.message));
        page.on("request", req => {
            if (req.method() === "POST") sent.push(req.postDataJSON());
        });
        await page.goto(url);
        const field = page.getByRole("textbox");
        async function submit(value, expected) {
            await field.fill(value);
            await field.press("Enter");
            await page.getByText(expected, {exact:true}).waitFor();
        }
        await submit("1.5", "Enter a whole number");
        await submit("501", "Choose 1 to 500 copies");
        assert.equal(sent.length, 0);
        await submit("10", "Black ink   /   $32");
        await page.getByRole("checkbox").check();
        await submit("500", "Full color   /   $2512");
        assert.deepEqual(sent, [{copies:"10",color:false},{copies:"500",color:true}]);
        await page.getByText("Check paper stock").click();
        await page.getByText("500 sheets available").waitFor();
        await page.route("**/api/quote", route => route.fulfill({json:{total:5,service:"Wrong type"}}));
        await submit("4", "Invalid response fields");
        await page.route("**/api/quote", route => route.fulfill({status:503}));
        await submit("4", "Quote failed · HTTP 503");
        assert.deepEqual(errors, []);
        console.log("Pressroom browser and API tests passed");
    } finally {
        server.kill();
        await browser?.close();
    }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
