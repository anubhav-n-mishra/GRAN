// Exercise the emitted native listener with an independent TLS client.
import assert from "node:assert/strict";
import {execFile,execFileSync,spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import https from "node:https";
import {createInterface} from "node:readline";
import net from "node:net";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {promisify} from "node:util";
import identity from "./tls-fixture.cjs";

const win=process.platform==="win32";
const suffix=win?".exe":"";
const compiler=resolve(process.argv[2]||"target/freestanding","gran"+suffix);
const cwd=mkdtempSync(join(tmpdir(),"gran tls server "));
const env={...process.env,PATH:join(cwd,"empty")};
delete env.GRAN_CRL_ORIGINS; delete env.GRAN_CRL_BUNDLE;
const opts={cwd,env,timeout:30000};
const run=promisify(execFile);
const host="127.0.0.1";
const server=join(cwd,"server"+suffix),client=join(cwd,"client"+suffix);
const source=resolve("examples/portable_secure.gran");
let proc,port,stall;
const {cert:ca}=identity(cwd);
function request(path="/",params={},data="") {
    return new Promise((accept,reject)=>{
        const req=https.request({host,port,path,ca,ALPNProtocols:["h2","http/1.1"],agent:false,method:data?"POST":"GET",
            headers:{"Content-Length":Buffer.byteLength(data),"tls-version":"spoofed"},...params},res=>{
            assert.equal(res.socket.alpnProtocol,"http/1.1");
            const parts=[];
            res.on("data",part=>parts.push(part));
            res.on("error",reject);
            res.on("end",()=>accept([res.statusCode,Buffer.concat(parts).toString()]));
        });
        req.setTimeout(5000,()=>req.destroy(Error("request timed out")));
        req.on("error",reject);
        req.end(data);
    });
}
async function bind(file) {
    proc=spawn(file,["cert.pem","key.pem","0"],{cwd,env,timeout:30000});
    proc.stderr.pipe(process.stderr);
    let line="";
    for await(const chunk of proc.stdout) {
        line+=chunk;
        if(line.includes("\n")) {
            port=Number(line.trim().split(":").at(-1));
            assert.ok(port>0);
            return;
        }
    }
    throw Error("listener failed to start");
}
async function invalid(data) {
    const peer=net.connect(port,host);
    const received=[];
    peer.on("data",chunk=>received.push(chunk));
    peer.setTimeout(3000,()=>peer.destroy(Error("invalid handshake stalled")));
    const closed=new Promise((accept,reject)=>{
        peer.on("close",accept);
        peer.on("error",e=>{ if(e.code!=="ECONNRESET") reject(e); });
    });
    peer.write(data);
    await closed;
    assert.ok(!Buffer.concat(received).includes("HTTP/"),"plaintext downgrade");
}
try {
    execFileSync(compiler,["build",source,"-o",server],opts);
    execFileSync(compiler,["build",resolve("examples/portable_https.gran"),"-o",client],opts);
    const strict=join(cwd,"strict"+suffix);
    execFileSync(compiler,["build","--standalone",source,"-o",strict],opts);
    await bind(strict);
    assert.deepEqual(await request("/stream"),[200,"hello GRAN"]);
    proc.kill();
    await once(proc,"close");
    identity(cwd,"other","IP:127.0.0.1","wrong");
    for(const args of [[],["missing.pem","key.pem"],["cert.pem","wrong.pem"]]) {
        await assert.rejects(run(server,args,{...opts,timeout:3000}),/private key/);
    }
    await bind(server);
    stall=net.connect(port,host);
    await once(stall,"connect");
    const expired=once(stall,"close");
    stall.write(Buffer.from([22,3,3,0,42]));
    await invalid("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    await invalid(Buffer.from([22,3,3,0,4,255,0,0,0]));
    await assert.rejects(request("/",{ca:[]}),/self.signed|certificate/i);
    const older={maxVersion:"TLSv1.2"};
    assert.deepEqual(await request("/stream",older),[200,"hello GRAN"]);
    const largePost="λ".repeat(24000);
    assert.deepEqual(await request("/echo",older,largePost),[200,largePost]);
    assert.deepEqual(await request("/",{maxVersion:"TLSv1.2"}),[200,"GRAN over TLS1.2"]);
    await assert.rejects(request("/",{maxVersion:"TLSv1.2",ciphers:"ECDHE-RSA-AES128-SHA256"}),/socket|reset|disconnect|TLS|handshake/i);
    await assert.rejects(request("/",{ALPNProtocols:["h2"]}),/socket|reset|disconnect|TLS|handshake/i);
    for(const ecdhCurve of ["prime256v1","X25519:prime256v1"]) {
        assert.deepEqual(await request("/",{minVersion:"TLSv1.3",ecdhCurve}),[200,"GRAN over TLS1.3"]);
    }
    assert.deepEqual(await request("/stream"),[200,"hello GRAN"]);
    assert.deepEqual(await request("/missing"),[404,"not found"]);
    await Promise.all(Array.from({length:8},async(_,i)=>{
        const text=String(i)+"λ".repeat(32000);
        assert.deepEqual(await request("/echo",{},text),[200,text]);
    }));
    const url="https://"+host+":"+port+"/stream";
    const native=await run(client,[url],{...opts,env:{...env,GRAN_CA_BUNDLE:join(cwd,"cert.pem")}});
    assert.equal(native.stdout,"200\nhello GRAN\n");
    await Promise.race([expired,new Promise((_,reject)=>{
        setTimeout(()=>reject(Error("handshake deadline was not enforced")),6500).unref();
    })]);
    assert.equal((await request())[0],200);
    proc.kill();
    await once(proc,"close");
    // A blocked TLS record write must not starve a second peer. Reuse the
    // plain HTTP workload to exercise identical application code.
    const large=readFileSync("tests/async-network.gran","utf8")
        .replace("server::listen(0)",'https::listen(0,"cert.pem","key.pem")');
    writeFileSync(join(cwd,"large.gran"),large);
    execFileSync(compiler,["build","large.gran","-o","large"+suffix],opts);
    proc=spawn(join(cwd,"large"+suffix),["serve"],{...opts,stdio:["ignore","pipe","inherit"]});
    const exit=once(proc,"exit");
    const lines=createInterface({input:proc.stdout});
    const [line]=await Promise.race([once(lines,"line"),exit.then(()=>{throw Error("early exit");})]);
    port=Number(line);
    const slow=await new Promise((ok,fail)=>https.get({host,port,ca,agent:false,
        path:"/large",signal:AbortSignal.timeout(12000)},ok).on("error",fail));
    assert.deepEqual(await request("/health"),[200,"ready"]);
    const received=[];
    for await(const chunk of slow) received.push(chunk);
    assert.equal(Buffer.concat(received).toString(),"0123456789abcdef".repeat(262144));
    assert.equal((await exit)[0],0);
    // Both dynamic imports in one application. Stop releases the first
    // identity and allows a second bind in the same process.
    writeFileSync(join(cwd,"restart.gran"),`fn test() -> Result<Bool,String> {
        let db=sqlite::open(":memory:")?;
        let first=https::listen(0,"cert.pem","key.pem")?;
        server::stop();
        let second=https::listen(0,"cert.pem","key.pem")?;
        server::stop();
        return Ok(true);
    }
    fn main() { match test() { Ok(done)=>{print("ok");},Err(e)=>{fail(e);} } }`);
    execFileSync(compiler,["build","restart.gran","-o","restart"+suffix],opts);
    assert.equal((await run(join(cwd,"restart"+suffix),[],opts)).stdout,"ok\n");
    console.log("Native TLS 1.2/1.3 server passed key checks, isolation, concurrency, streaming, backpressure and SQLite restart");
} finally {
    stall?.destroy();
    proc?.kill();
    rmSync(cwd,{recursive:true,force:true});
}
