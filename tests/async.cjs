// All peers are local. The streaming fixture requires progress before EOF.
const assert=require("node:assert/strict");
const {execFile,execFileSync,spawn}=require("node:child_process");
const {once}=require("node:events");
const fs=require("node:fs");
const http=require("node:http");
const net=require("node:net");
const {join,resolve}=require("node:path");
const run=require("node:util").promisify(execFile);
const host="127.0.0.1";
const root=resolve(__dirname,"..");
const cwd=fs.mkdtempSync(join(require("node:os").tmpdir(),"gran async "));
const opts={cwd,windowsHide:true,env:{...process.env,GRAN_HOME:root,NO_PROXY:host,no_proxy:host}};
const ext=process.platform==="win32" ? ".exe" : "";
const browserOnly=process.argv.includes("--browser");

async function fixture([bin,...args],tls=false) {
    if (!tls) for (const [arg,reason] of [["invalid-delay",/task delay/],["full-queue",/too many active tasks/]]) {
        await assert.rejects(run(bin,[...args,arg],{...opts,timeout:10000}),reason);
    }
    let stream,left,right;
    const bytes=Buffer.alloc(1048589);
    for (let i=0;i<bytes.length;i++) bytes[i]=i%251;
    const env={...opts.env};
    delete env.GRAN_CRL_ORIGINS; delete env.GRAN_CRL_BUNDLE;
    let peer;
    if (tls) {
        require("./tls-fixture.cjs")(cwd);
        env.GRAN_CA_BUNDLE=join(cwd,"cert.pem");
        peer=require("node:https").createServer({cert:fs.readFileSync(env.GRAN_CA_BUNDLE),key:fs.readFileSync(join(cwd,"key.pem"))});
    } else peer=http.createServer();
    peer.on("request",(req,res)=>{
        if (req.url==="/download") {
            stream=res;
            res.write(Buffer.from([255]));
        } else if (req.url==="/left") left=res;
        else if (req.url==="/right") right=res;
        else if (req.url==="/wait") return;
        else return res.writeHead(404).end();
        if (left && right && stream) {
            left.end("left");
            right.end("right");
            stream.end(bytes);
            stream=left=right=null;
        }
    });
    peer.listen(0,host);
    await once(peer,"listening");
    try {
        const url=(tls?"https://":"http://")+host+":"+peer.address().port;
        const {stdout}=await run(bin,[...args,url],{...opts,env,timeout:25000});
        assert.deepEqual(stdout.trim().split(/\r?\n/),["scheduler passed","transfers passed"]);
    } finally { peer.close(); peer.closeAllConnections(); }
}

async function live([bin,...args],exercise) {
    const child=spawn(bin,[...args,"0"],opts);
    const closed=once(child,"close");
    let error="",line="";
    child.stderr.on("data",b=>error+=b);
    const timer=setTimeout(()=>child.kill(),30000);
    try {
        const url=await new Promise((resolve,reject)=>{
            child.stdout.on("data",b=>{
                line+=b;
                const m=line.match(/^Listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/);
                if (m) resolve(m[1]);
            });
            closed.then(()=>reject(Error("server exited "+error)),reject);
        });
        await exercise(url);
        assert.equal(child.exitCode,null);
        assert.equal(error,"");
    } finally {
        clearTimeout(timer);
        child.kill();
        await closed;
    }
}

async function frames(url) {
    const sock=net.connect(Number(new URL(url).port),host);
    const iter=sock[Symbol.asyncIterator]();
    sock.setTimeout(5000,()=>sock.destroy(Error("WebSocket timeout")));
    let pending=Buffer.alloc(0);
    async function receive(size) {
        while (pending.length<size) {
            const {value,done}=await iter.next();
            assert.ok(!done,"unexpected end of socket");
            pending=Buffer.concat([pending,value]);
        }
        const part=pending.subarray(0,size);
        pending=pending.subarray(size);
        return part;
    }
    function frame(op,body) {
        const key=Buffer.from([1,2,3,4]),bytes=Buffer.from(body);
        for (let i=0;i<bytes.length;i++) bytes[i]^=key[i%4];
        return Buffer.concat([Buffer.from([op,128|bytes.length]),key,bytes]);
    }
    try {
        sock.write("GET /echo HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive, Upgrade\r\n"+
            "Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
        let header="";
        while (!header.endsWith("\r\n\r\n")) header+=(await receive(1)).toString();
        assert.match(header,/101 Switching Protocols/);
        assert.ok(header.includes("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
        const bytes=Buffer.from("🍵");
        sock.write(Buffer.concat([frame(1,bytes.subarray(0,2)),frame(137,"?"),frame(128,bytes.subarray(2))]));
        assert.deepEqual(await receive(3),Buffer.from([138,1,63]));
        assert.deepEqual(await receive(6),Buffer.concat([Buffer.from([129,4]),bytes]));
        sock.write(frame(130,"binary"));
        assert.deepEqual(await receive(4),Buffer.from([136,2,3,235]));
    } finally { sock.destroy(); }
}

async function badHandshake(url) {
    const sock=net.connect(Number(new URL(url).port),host);
    sock.setTimeout(5000,()=>sock.destroy(Error("upgrade timeout")));
    try {
        await once(sock,"connect");
        sock.write("GET /echo HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\n"+
            "Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: invalid\r\n\r\n");
        const [response]=await once(sock,"data");
        assert.match(response.toString(),/^HTTP\/1\.1 400 /);
    } finally { sock.destroy(); }
}

async function exercise(url) {
    const signal=AbortSignal.timeout(10000);
    const stream=await fetch(url+"/events",{signal});
    assert.equal(stream.headers.get("transfer-encoding"),"chunked");
    assert.equal(stream.headers.get("content-type"),"text/event-stream");
    const reader=stream.body.getReader();
    const first=await reader.read();
    let text=Buffer.from(first.value).toString();
    assert.ok(text.startsWith("data: 1"));
    assert.ok(!text.includes("data: 5"),"server buffered the response");
    const socket=new WebSocket(url.replace("http:","ws:")+"/echo");
    try {
        await once(socket,"open",{signal});
        for (const value of ["hello 🍵","","x".repeat(126),"x".repeat(65536)]) {
            const message=once(socket,"message",{signal});
            socket.send(value);
            assert.equal((await message)[0].data,value);
        }
        const health=await fetch(url+"/health",{signal});
        assert.deepEqual(await health.json(),{ok:true});
        const closed=once(socket,"close",{signal});
        socket.close(1000,"done");
        assert.equal((await closed)[0].code,1000);
    } finally { socket.close(); }
    await frames(url);
    if(process.env.GRAN_BARE_DRIVER) await badHandshake(url);
    for (;;) {
        const {done,value}=await reader.read();
        if (done) break;
        text+=Buffer.from(value).toString();
    }
    assert.equal(text,[1,2,3,4,5].map(i=>"data: "+i+"\n\n").join(""));
}

async function browser(url) {
    const app=await require("playwright-core").chromium.launch({executablePath:process.env.CHROME});
    try {
        const page=await app.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(url);
        await page.fill("input","GRAN 🍵");
        await page.click("button");
        await page.waitForFunction(()=>document.querySelector("#echo").textContent==="GRAN 🍵");
        await page.waitForFunction(()=>document.querySelector("#ticks").textContent.includes("complete"));
    } finally { await app.close(); }
}

async function main() {
    const modes=(process.env.GRAN_BARE_DRIVER || process.argv.includes("--direct")) ? [ext?"windows-x64":"linux-x64"] : process.argv.includes("--js-only") ? ["js"] : ["js","native"];
    for (const mode of modes) {
        const js=mode==="js";
        const [driver,...prefix]=js ? [process.execPath,join(root,"target/portable/gran.cjs")] :
            [process.env.GRAN_BARE_DRIVER || join(root,(mode.endsWith("-x64")?"target/portable/gran-x64":"target/portable/gran")+ext)];
        const compile=(...args)=>execFileSync(driver,[...prefix,...args],{...opts,timeout:60000,stdio:"pipe"});
        function build(file) {
            const out=join(cwd,file.split("/").pop()+(js?".cjs":ext));
            compile("build","--"+mode,join(root,file+".gran"),"-o",out);
            return js ? [process.execPath,out] : [out];
        }
        if (browserOnly) {
            await live(build("examples/portable_live"),browser);
            console.log(mode,"live dashboard passed");
            continue;
        }
        const test=join(cwd,"negative.gran");
        for (const [src,pattern,flags=[]] of [
            ["fn main(){await tasks::sleep(1);}",/await requires async/],
            ["async fn main(){await 12;}",/await expects a Task/],
            ["async fn main(){let v:Int=tasks::sleep(0);}",/expected Int/],
            ["async fn main(){let v=await tasks::sleep(0);}",/void call/],
            ["async fn main(){tasks::ready(12);}",/ready expects one Task/],
            ["async fn main(){let v:Task<Int>=tasks::sleep(0);}",/expected Task_Int/],
            ["async fn main(){let n=3; let v=n.await;}",/unknown field await/],
            ["async fn main(){await tasks::sleep(true);}",/expected Int/],
            ["async fn main(){} fn update(a:Str,b:Str){}",/native or Node/,["--web"]],
            ["fn main(){ws::close(dictionary());} fn update(a:Str,b:Str){}",/native or Node/,["--web"]]
        ]) {
            fs.writeFileSync(test,src);
            assert.throws(()=>compile("check",...flags,test),pattern);
        }
        const client=build("tests/async");
        await fixture(client);
        if (process.env.GRAN_BARE_DRIVER) await fixture(client,true);
        await live(build("examples/portable_live"),exercise);
        console.log(mode,"scheduler, async HTTP, streaming and WebSocket checks passed");
    }
}
main().catch(e=>{
    console.error(String(e.stack).split("\n").map(l=>l.slice(0,280)).slice(0,18).join("\n"));
    process.exitCode=1;
}).finally(()=>fs.rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
