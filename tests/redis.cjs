// Run against an ephemeral RESP2 peer, or a disposable Redis/Valkey instance.
const assert=require("node:assert/strict");
const net=require("node:net"),fs=require("node:fs"),path=require("node:path");
const {execFileSync,execFile}=require("node:child_process");
const {once}=require("node:events");
const run=require("node:util").promisify(execFile);
const root=path.resolve(__dirname,"..");
const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran-redis-"));
const store=new Map();
let requirePair=false, held;
const peer=net.createServer(sock=>{
    let buf=Buffer.alloc(0);
    sock.on("data",b=>{
        buf=Buffer.concat([buf,b]);
        let offset=0;
        const line=()=>{
            const end=buf.indexOf("\r\n",offset);
            if(end<0) return;
            const value=buf.toString("utf8",offset,end);
            offset=end+2;
            return value;
        };
        const header=line();
        if (!header) return;
        const argv=[];
        for (let i=0;i<Number(header.slice(1));i++) {
            const field=line();
            if (!field) return;
            const n=Number(field.slice(1));
            if (offset+n+2>buf.length) return;
            argv.push(buf.toString("utf8",offset,offset+n));
            offset+=n+2;
        }
        const [op,key,value]=argv;
        if (op==="SET") {store.set(key,value); sock.end("+OK\r\n");}
        else if (op==="GET") {
            const val=store.get(key);
            if(val===undefined) sock.end("$-1\r\n");
            else {
                const respond=()=>{sock.write("$"+Buffer.byteLength(val)+"\r\n"); setTimeout(()=>sock.end(val+"\r\n"),10);};
                if(!requirePair) respond();
                else if(!held) held=respond;
                else {held(); respond(); held=null;}
            }
        } else if (op==="DEL") sock.end(store.delete(key)?":1\r\n":":0\r\n");
        else sock.end("-ERR unknown command\r\n");
    });
});
async function test() {
    if (!process.env.GRAN_TEST_REDIS_PORT) {peer.listen(0,"127.0.0.1"); await once(peer,"listening");}
    const port=process.env.GRAN_TEST_REDIS_PORT||String(peer.address().port);
    const opts={cwd:root,windowsHide:true,timeout:20000,encoding:"utf8"};
    for (const mode of (process.env.GRAN_BARE_DRIVER || process.argv.includes("--direct"))?[process.platform==="win32"?"windows-x64":"linux-x64"]:process.argv.includes("--js-only")?["js"]:["js","native"]) {
        const out=path.join(dir,mode==="js"?"test.cjs":process.platform==="win32"?"test.exe":"test");
        const driver=mode.endsWith("-x64")?[process.env.GRAN_BARE_DRIVER || path.join(root,"target/portable/gran-x64"+(process.platform==="win32"?".exe":""))]:[process.execPath,"selfhost/seed.cjs"];
        execFileSync(driver[0],[...driver.slice(1),"build","--"+mode,"examples/portable_redis.gran","-o",out],opts);
        const [bin,...prefix]=mode==="js"?[process.execPath,out]:[out];
        const key="gran-test-"+require("node:crypto").randomUUID();
        const {stdout}=await run(bin,[...prefix,port,key],opts);
        assert.equal(stdout.trim(),"true");
        assert.equal(store.size,0);
        if(process.env.GRAN_BARE_DRIVER) {
            requirePair=true;
            const asyncBin=path.join(dir,process.platform==="win32"?"pair.exe":"pair");
            execFileSync(driver[0],["build","--standalone","tests/async-redis.gran","-o",asyncBin],opts);
            assert.equal((await run(asyncBin,[port,key],opts)).stdout.trim(),"true");
            assert.equal(store.size,0);
        }
    }
    console.log("Redis missing key, Unicode, CRLF and deletion passed");
}
test().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{
    peer.close();fs.rmSync(dir,{recursive:true,force:true});
});
