// Local peers require actual overlap. No connections to the public internet.
import assert from "node:assert/strict";
import {execFile,execFileSync,spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync} from "node:fs";
import http from "node:http";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";

const root=fileURLToPath(new URL("../",import.meta.url));
const ext=process.platform==="win32"?".exe":"";
const driver=resolve(process.argv[2]||"target/freestanding","gran"+ext);
const cwd=mkdtempSync(join(tmpdir(),"gran async network "));
const env={...process.env,PATH:join(cwd,"empty"),NO_PROXY:"localhost,127.0.0.1",no_proxy:"localhost,127.0.0.1"};
const options={cwd,env,timeout:90000,stdio:"pipe"};
const run=promisify(execFile);
const compile=(bin,...args)=>execFileSync(bin,args,options);
const standalone=join(cwd,"offline"+ext);
const peer=http.createServer();
async function exercise(bin,host,offline) {
    let upload,release;
    function handle(req,res) {
        if(req.url==="/stall") return;
        if(req.url==="/hints") {
            res.writeEarlyHints({link:"</theme.css>; rel=preload; as=style"});
            return res.end("final");
        }
        if(req.url==="/upload") {
            req.pause();
            upload=()=>{
                let size=0;
                req.on("data",b=>size+=b.length);
                req.on("end",()=>res.end(String(size)));
                req.resume();
            };
        } else if(req.url==="/release") release=()=>res.writeHead(204).end();
        else {
            let body="";
            req.on("data",b=>body+=b);
            req.on("end",()=>res.writeHead(req.method==="DELETE"?404:200).end(req.method+" "+body));
            return;
        }
        if(upload && release) {
            release(); upload();
            upload=release=null;
        }
    }
    peer.on("request",handle);
    try {
        const base="http://"+host+":"+peer.address().port;
        const {stdout}=await run(bin,[base,offline?"offline":"normal"],{cwd,env,timeout:25000});
        assert.match(stdout,/transfers passed/);
        if(offline) assert.match(stdout,/transport unavailable/);
    } finally { peer.off("request",handle); peer.closeAllConnections(); }
}
// Stop consuming a large response until the other client gets its answer.
async function slowReader(bin) {
    const child=spawn(bin,["serve"],{cwd,env,stdio:["ignore","pipe","inherit"]});
    const exit=once(child,"exit");
    const timer=setTimeout(()=>child.kill(),15000);
    function get(url) {
        return new Promise((ok,fail)=>http.get(url,{agent:false,signal:AbortSignal.timeout(10000)},ok).on("error",fail));
    }
    try {
        const lines=createInterface({input:child.stdout});
        const [port]=await Promise.race([once(lines,"line"),exit.then(()=>{throw Error("listener exited early");})]);
        const url="http://127.0.0.1:"+port;
        const slow=await get(url+"/large");
        const quick=await get(url+"/health");
        let answer="";
        for await(const part of quick) answer+=part;
        assert.equal(answer,"ready");
        let size=0;
        for await(const part of slow) size+=part.length;
        assert.equal(size,4194304);
        assert.equal((await exit)[0],0);
    } finally { clearTimeout(timer); child.kill(); await exit; }
}
try {
    peer.listen(0,"127.0.0.1");
    await once(peer,"listening");
    compile(driver,"rebuild","--standalone","-o",standalone);
    const copy=join(cwd,"copy"+ext);
    compile(standalone,"rebuild","-o",copy);
    assert.ok(readFileSync(copy).equals(readFileSync(standalone)),"lost standalone profile");
    // An uncached package must fail locally. The same pin works offline
    // once a verified cache entry is supplied.
    compile(standalone,"init","app");
    const source="fn value() -> Int { return 123; }\n";
    const sha256=createHash("sha256").update(source).digest("hex");
    const pin={version:"1.0.0",url:"https://localhost/module.gran",sha256};
    writeFileSync(join(cwd,"app/gran.json"),JSON.stringify({name:"app",dependencies:{mathlib:pin}}));
    assert.throws(()=>compile(standalone,"fetch","app"),/online fetch disabled/);
    const mirror=join(cwd,"offline sources");
    mkdirSync(mirror);
    const local=join(mirror,sha256+".gran");
    assert.throws(()=>compile(driver,"fetch","app","--from",mirror),/missing or invalid offline package/);
    writeFileSync(local,"tampered");
    assert.throws(()=>compile(standalone,"fetch","app","--from",mirror),/checksum mismatch/);
    writeFileSync(local,source);
    compile(standalone,"fetch","app","--from",mirror);
    assert.equal(readFileSync(join(cwd,"app/.gran/packages",sha256+".gran"),"utf8"),source);
    compile(standalone,"fetch","app");
    compile(standalone,"lock","app");
    compile(standalone,"test","app");
    const sql=join(root,"examples/portable_tasks.gran");
    for(const [bin,flags] of [[driver,["--standalone"]],[standalone,[]]]) {
        assert.throws(()=>compile(bin,"check",...flags,sql),/excludes the system SQLite/);
    }
    const src=join(root,"tests/async-network.gran");
    const client=join(cwd,"client"+ext);
    const direct=join(cwd,"direct"+ext);
    compile(driver,"build",src,"-o",client);
    compile(standalone,"build",src,"-o",direct);
    await exercise(direct,"127.0.0.1",true);
    await exercise(client,"localhost",false);
    await slowReader(direct);
    const closed=once(peer,"close");
    peer.close();
    await closed;
    peer.listen(0,"::1");
    await once(peer,"listening");
    await exercise(direct,"[::1]",true);
    await exercise(client,"[0:0:0:0:0:0:0:1]",false);
    console.log("Standalone fixed point, provider limits, IPv4, IPv6 and DNS concurrent uploads and cancellation passed");
} finally {
    peer.close();
    peer.closeAllConnections();
    rmSync(cwd,{recursive:true,force:true});
}
