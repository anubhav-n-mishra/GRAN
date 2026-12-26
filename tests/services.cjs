// Build with both self-hosted drivers. All HTTP traffic stays on loopback.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {spawn,execFile,execFileSync} = require("node:child_process");
const {createServer} = require("node:http");
const {connect} = require("node:net");
const {once} = require("node:events");
const {join,resolve} = require("node:path");
const {tmpdir} = require("node:os");
const run = require("node:util").promisify(execFile);
const root = resolve(__dirname,"..");
const dir = fs.mkdtempSync(join(tmpdir(),"gran services "));
const host = "127.0.0.1";
const env = {...process.env,GRAN_HOME:root,NO_PROXY:host,no_proxy:host};
const opts = {env,cwd:dir,windowsHide:true};
const ext = process.platform==="win32" ? ".exe" : "";
const source = Buffer.alloc(1048593);
for (let i=0;i<source.length;i++) source[i]=i%251;
fs.writeFileSync(join(dir,"source.bin"),source);
fs.writeFileSync(join(dir,"lines.txt"),"a".repeat(65536)+"\n"+"b".repeat(65536));

async function fixture([bin,...args]) {
    // Neither operation can finish unless both requests are active together.
    let pending,release;
    const peer=createServer(async(req,res)=>{
        if (req.url==="/pending") pending=res;
        else if (req.url==="/release" && req.method==="POST") {
            const chunks=[];
            for await (const chunk of req) chunks.push(chunk);
            release=()=>{ res.writeHead(201); res.end(Buffer.concat(chunks)); };
        } else if (req.url==="/wait") return;
        else return res.writeHead(404).end();
        if (pending && release) { pending.end("released"); release(); }
    });
    peer.listen(0,host);
    await once(peer,"listening");
    try {
        const {stdout}=await run(bin,[...args,"http://"+host+":"+peer.address().port],{...opts,timeout:30000});
        assert.equal(stdout.trim(),"passed");
        assert.ok(fs.readFileSync(join(dir,"copy.bin")).equals(source));
    } finally {
        peer.close();
        peer.closeAllConnections();
    }
}

async function withServer([bin,...args],db,exercise) {
    const child=spawn(bin,[...args,"0",db,db+".log"],opts);
    const closed=once(child,"close");
    let errors="",output="";
    child.stderr.on("data",b=>errors+=b);
    let timer;
    try {
        const url=await new Promise((resolve,reject)=>{
            timer=setTimeout(()=>reject(Error("server startup timeout "+errors)),10000);
            child.stdout.on("data",b=>{
                output+=b;
                const m=output.match(/Listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/);
                if (m) resolve(m[1]);
            });
            closed.then(()=>reject(Error("server exited "+errors)),reject);
        });
        clearTimeout(timer);
        await exercise(url);
    } finally {
        clearTimeout(timer);
        child.kill();
        await closed;
        if (errors && !output) console.error(errors);
    }
}

async function request(url,path,status,method="GET",body,type="application/json; charset=utf-8") {
    const res=await fetch(url+path,{method,body,headers:{"Content-Type":type},signal:AbortSignal.timeout(5000)});
    const text=await res.text();
    assert.equal(res.status,status,method+" "+path+" returned "+res.status+" "+text);
    if (status===204) assert.equal(text,"");
    if (status<300 && text) {
        assert.match(res.headers.get("content-type"),/^application\/json/);
        return JSON.parse(text);
    }
}

async function rejected(url,headers,status) {
    const socket=connect(Number(new URL(url).port),host);
    socket.setTimeout(5000,()=>socket.destroy(Error("request timeout")));
    try {
        await once(socket,"connect");
        socket.write("POST /tasks HTTP/1.1\r\nHost: localhost\r\n"+headers+"\r\n\r\n");
        const [data]=await once(socket,"data");
        assert.equal(Number(data.toString().split(" ")[1]),status);
    } finally { socket.destroy(); }
}

async function tasks(app,[bin,...args],db) {
    const first={id:1,title:"O'Brien 🍵 \"tea\"; DROP TABLE tasks"};
    await withServer(app,db,async url=>{
        const partial=connect(Number(new URL(url).port),host);
        try {
            await once(partial,"connect");
            partial.write("GET /health HTTP/1.1\r\nHost: ");
            const checks=await Promise.all(Array.from({length:8},()=>request(url,"/health",200)));
            for (const check of checks) assert.deepEqual(check,{ok:true});
        } finally { partial.destroy(); }
        await rejected(url,"Content-Length: 65537",413);
        await rejected(url,"Transfer-Encoding: chunked",400);
        await rejected(url,"Content-Length: 1\r\nContent-Length: 2",400);
        await request(url,"/tasks",400,"POST","bad\0body");
        await request(url,"/tasks",415,"POST","{}","text/plain");
        await request(url,"/tasks",400,"POST","{");
        await request(url,"/tasks",422,"POST",'{"title":"  "}');
        await request(url,"/tasks",405,"PUT","{}");
        await request(url,"/tasks/abc",400);
        await request(url,"/tasks/9",404);
        await request(url,"/missing",404);
        const created=await request(url,"/tasks",201,"POST",JSON.stringify({title:" "+first.title+" "}));
        assert.deepEqual(created,first);
        assert.deepEqual(await request(url,"/tasks/1",200),first);
        const {stdout}=await run(bin,[...args,url],{...opts,timeout:10000});
        const [status,items]=stdout.trim().split(/\r?\n/);
        assert.equal(status,"200");
        assert.deepEqual(JSON.parse(items),[first]);
    });
    await withServer(app,db,async url=>{
        assert.deepEqual(await request(url,"/tasks",200),[first]);
        assert.deepEqual(await request(url,"/tasks/1",200,"PUT",'{"title":"done"}'),{id:1,title:"done"});
        await request(url,"/tasks/1",204,"DELETE");
        await request(url,"/tasks/1",404,"DELETE");
        assert.deepEqual(await request(url,"/tasks",200),[]);
    });
    const log=fs.readFileSync(join(dir,db+".log"),"utf8");
    assert.match(log,/POST\nGET\n/);
    assert.ok(log.endsWith("GET\nPUT\nDELETE\nDELETE\nGET\n"));
}

async function main() {
    for (const mode of (process.env.GRAN_BARE_DRIVER || process.argv.includes("--direct")) ? [ext?"windows-x64":"linux-x64"] : process.argv.includes("--js-only") ? ["js"] : ["js","native"]) {
        const js=mode==="js";
        const [driver,...prefix]=js ? [process.execPath,join(root,"target/portable/gran.cjs")] :
            [process.env.GRAN_BARE_DRIVER || join(root,(mode.endsWith("-x64")?"target/portable/gran-x64":"target/portable/gran")+ext)];
        const compile=(...args)=>execFileSync(driver,[...prefix,...args],{...opts,timeout:60000,stdio:"pipe"});
        for (const name of ["network","streams","sqlite","server"]) {
            const file=join(dir,name+".gran");
            fs.writeFileSync(file,"fn main(){"+name+"::test();} fn update(a:Str,b:Str){}");
            assert.throws(()=>compile("check","--web",file),/requires a native or Node target/);
        }
        function build(file) {
            const out=join(dir,file.split("/").pop()+(js ? ".cjs" : ext));
            compile("build","--"+mode,join(root,file+".gran"),"-o",out);
            return js ? [process.execPath,out] : [out];
        }
        await fixture(build("tests/services"));
        const parallel=build("examples/portable_parallel");
        await tasks(build("examples/portable_tasks"),parallel,mode+".sqlite3");
        if(js || process.env.GRAN_BARE_DRIVER) {
            const flags=js?["--js"]:["--standalone"];
            function sqlBuild(src,name) {
                const out=join(dir,name+(js?".cjs":ext));
                compile("build",...flags,src,"-o",out);
                return js?[process.execPath,out]:[out];
            }
            const [bin,...args]=sqlBuild(join(root,"tests/sql.gran"),"sql");
            assert.equal((await run(bin,args,{...opts,timeout:30000})).stdout.trim(),"SQL passed");
            // Exercise exactly the same API routes against both storage modules.
            const native=join(dir,"tasks-gran.gran");
            const {standaloneTasks}=await import("../scripts/kit-files.mjs");
            fs.writeFileSync(native,standaloneTasks());
            await tasks(sqlBuild(native,"gran-api"),parallel,mode+".gsql");
            const [ledger,...prefix]=sqlBuild(join(root,"examples/portable_ledger.gran"),"ledger");
            await run(ledger,[...prefix,"ledger.gsql","Coffee","25"],opts);
            const result=await run(ledger,[...prefix,"ledger.gsql","Tea","-2"],opts);
            assert.equal(result.stdout.trim().replaceAll("\r",""),"Tea -2\nCoffee 25");
            const [orders,...flags2]=sqlBuild(join(root,"examples/portable_orders.gran"),"orders");
            for(let i=0;i<2;i++)
                assert.equal((await run(orders,flags2,opts)).stdout.trim(),"Mira ordered Espresso");
            console.log(mode,"GRAN SQL transactions, restart and REST compatibility passed");
        }
        console.log(mode,"streams, SQLite, concurrent HTTP and persistent tasks API passed");
    }
}
main().catch(e=>{
    console.error(String(e.stack).split("\n").map(l=>l.slice(0,300)).slice(-18).join("\n"));
    process.exitCode=1;
}).finally(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
