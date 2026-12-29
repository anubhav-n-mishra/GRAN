// Optional local browser verification. Requires Playwright and Chromium.
// Run node scripts/wasm.mjs first. Serve only the four built assets.
const {chromium}=require("playwright");
const http=require("node:http");
const fs=require("node:fs");
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const server=http.createServer((req,res)=>{
    const name=req.url.slice(1);
    if (!name) return res.end("<!doctype html><title>GRAN worker test</title>");
    if (!["compiler.wasm","index.mjs","worker.mjs","runtime.mjs"].includes(name)) {
        res.writeHead(404);
        return res.end();
    }
    res.setHeader("Content-Type",name.endsWith(".wasm")?"application/wasm":"text/javascript");
    res.end(fs.readFileSync("target/wasm/"+name));
});
server.listen(0,"127.0.0.1",async()=>{
    let browser;
    try {
        browser=await chromium.launch({executablePath:process.env.CHROMIUM,headless:true});
        const page=await browser.newPage();
        await page.goto("http://127.0.0.1:"+server.address().port);
        const results=await page.evaluate(async source=>{
            const {solve}=await import("./index.mjs");
            const compiler=await WebAssembly.compileStreaming(fetch("./compiler.wasm"));
            const results=[];
            for (let i=0;i<6;i++) {
                const start=performance.now();
                const {bytes,...result}=await solve(compiler,source);
                results.push({...result,total:performance.now()-start,bytes:Array.from(bytes)});
            }
            for (const code of ["while true {}",'print(readText("forbidden"));']) {
                try {
                    await solve(compiler,code,{timeout:500});
                    results.push("unexpected success");
                } catch (e) { results.push(e.message); }
            }
            return results;
        },fs.readFileSync("examples/wasm.gran","utf8"));
        const expected=fs.readFileSync("target/demo.wasm");
        console.log(browser.version(),createHash("sha256").update(expected).digest("hex"));
        for (const {bytes,...r} of results.slice(0,6)) {
            assert.equal(r.stdout,"42\n");
            assert.deepEqual(Buffer.from(bytes),expected);
            console.log(r);
        }
        assert.match(results[6],/timeout/);
        assert.match(results[7],/unsupported wasm operation gran_readText/);
    } finally {
        await browser?.close();
        server.close();
    }
});
