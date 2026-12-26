// Run in an isolated directory. The only network peer is a local HTTP fixture.
const assert = require("node:assert/strict");
const {execFile,execFileSync} = require("node:child_process");
const fs = require("node:fs");
const {join,resolve} = require("node:path");
const {tmpdir} = require("node:os");
const {createServer} = require("node:http");
const root = resolve(__dirname,"..");
const dir = fs.mkdtempSync(join(tmpdir(),"gran standard "));
const env = {...process.env,GRAN_HOME:root,NO_PROXY:"127.0.0.1",no_proxy:"127.0.0.1"};
const opts = {env,cwd:dir,encoding:"utf8",timeout:60000,windowsHide:true};
const js = [process.execPath,join(root,"target/portable/gran.cjs")];
const ext = process.platform==="win32" ? ".exe" : "";
const native = [join(root,"target/portable/gran"+ext)];
const source = join(root,"tests/standard.gran");
const server = createServer(async (req,res)=>{
    if (req.url==="/abort") { req.socket.destroy(); return; }
    if (req.url==="/wait") return; // client timeout closes this connection
    if (req.url==="/large") return res.end(Buffer.alloc(8388609,65));
    if (req.url==="/nul") return res.end("bad\0text");
    if (req.method==="GET" && req.url==="/hello?x=1&y=2") return res.end("hello 🍵");
    if (["POST","PUT","PATCH"].includes(req.method) && req.url==="/echo" && req.headers["content-type"]==="application/json") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        res.writeHead(201);
        return res.end(Buffer.concat(chunks));
    }
    res.writeHead(404);
    res.end("missing");
});
function run([bin,...prefix], ...args) {
    return execFileSync(bin,[...prefix,...args],opts);
}
async function exercise(program) {
    const url = "http://127.0.0.1:"+server.address().port;
    const output = await new Promise((resolve,reject)=>{
        execFile(program[0],[...program.slice(1),"--test","--url="+url],opts,
            (err,out,stderr)=>err ? reject(err) : resolve(out.trim()));
    });
    assert.equal(output,"passed");
    assert.equal(fs.readFileSync(join(dir,"work/a file.txt"),"utf8"),"tea\r\ncafé");
    const [bin,...args] = program;
    function parse(format,input,expected) {
        const result = require("node:child_process").spawnSync(bin,[...args,format],{...opts,input});
        if (result.error) throw result.error;
        if (expected instanceof RegExp) {
            assert.equal(result.status,1,input);
            assert.match(result.stderr,expected);
        } else {
            assert.equal(result.status,0,result.stderr);
            assert.equal(result.stdout,expected+"\n");
        }
    }
    parse("json",'{"b":-0.20E-30,"a":"\\u00e9"}','{"a":"é","b":-0.20E-30}');
    parse("json",'{"x":1,"\\u0078":2}',/duplicate object key/);
    parse("json",'{\n  "id" 7}',/JSON 2:8: expected colon/);
    for (const bad of ['01','1e','1.','[1,]','true false','"\\ud800"','"\\udc00"','"\\u0000"','"\\x"','{"x":}'])
        parse("json",bad,/JSON 1:\d+:/);
    const nested = "[".repeat(64)+"0"+"]".repeat(64);
    parse("json",nested,nested);
    parse("json","["+nested+"]",/nesting exceeds 64/);
    parse("csv","a,\r\n\nb\r","a,\"\"\r\n\"\"\r\nb");
    parse("csv","", "");
    parse("csv",'a,b\r\n"bad"x',/CSV 2:6: expected comma/);
    parse("csv",'x"y',/CSV 1:2: quote/);
    parse("csv",'"x',/CSV 1:3: unterminated/);
}
async function test() {
    fs.mkdirSync(join(dir,"work"));
    await new Promise((resolve,reject)=>{
        server.once("error",reject);
        server.listen(0,"127.0.0.1",resolve);
    });
    if (process.argv.includes("--direct") || process.env.GRAN_BARE_DRIVER) {
        const exe=join(dir,"standard"+ext);
        run([process.env.GRAN_BARE_DRIVER||join(root,"target/portable/gran-x64"+ext)],"build",source,"-o",exe);
        await exercise([exe]);
        console.log("Direct x64 standard library, data, files and loopback HTTP passed");
        return;
    }
    const onlyJS = process.argv.includes("--js-only");
    const drivers = onlyJS ? [js] : [js,native];
    const local = join(dir,"local.gran");
    fs.writeFileSync(local,'mod json { fn custom()->Int{return 7;} } fn main(){print(json::custom());}');
    for (const driver of drivers) {
        run(driver,"check",source);
        run(driver,"check",local);
        for (const module of ["files","http","console"]) {
            const web = join(dir,module+".gran");
            fs.writeFileSync(web,"fn main(){"+module+"::test();} fn update(a:Str,b:Str){}");
            assert.throws(()=>execFileSync(driver[0],[...driver.slice(1),"check","--web",web],
                {...opts,stdio:"pipe"}),/requires a native or Node target/);
        }
    }
    assert.deepEqual(fs.readdirSync(join(dir,"work")),[]);
    const stdin = join(dir,"stdin.gran");
    fs.writeFileSync(stdin,'match console::stdin_text(){Ok(s)=>{print(strings::trim(s));},Err(e)=>{fail(e);}}');
    for (const driver of drivers) {
        assert.equal(execFileSync(driver[0],[...driver.slice(1),"run",stdin],{...opts,input:" hello "}).trim(),"hello");
    }
    for (const mode of onlyJS ? ["js"] : ["js","c"]) {
        const path = join(dir,"out."+mode);
        run(js,"build","--"+mode,source,"-o",path);
        if (!onlyJS) {
            run(native,"build","--"+mode,source,"-o",path+".copy");
            assert.deepEqual(fs.readFileSync(path),fs.readFileSync(path+".copy"));
        }
        if (mode==="js") await exercise([process.execPath,path]);
        else {
            const exe = join(dir,"app"+ext);
            run(native,"build","--native",source,"-o",exe);
            await exercise([exe]);
        }
        console.log(mode,"standard library, data, files and loopback HTTP passed");
    }
}
test().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>{
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
});
