// Real TLS with a disposable trusted certificate, and a fully offline rebuild.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {execFile,execFileSync}=require("node:child_process");
const {once}=require("node:events"),https=require("node:https");
const {createHash}=require("node:crypto");
const temp=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran packages "));
const cli=path.resolve(__dirname,"../selfhost/cli.cjs");
const run=async(...args)=>(await require("node:util").promisify(execFile)(process.execPath,[cli,...args],{
    cwd:temp,timeout:30000,env:{...process.env,NODE_EXTRA_CA_CERTS:path.join(temp,"cert.pem")}})).stdout;
const source='fn answer()->Int {return 42;}\n';
const hash=createHash("sha256").update(source).digest("hex");
let peer;
async function test() {
    execFileSync(process.env.OPENSSL||"openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
        "-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1","-keyout","key.pem","-out","cert.pem"],
        {cwd:temp,stdio:"pipe"});
    let requests=0;
    peer=https.createServer({cert:fs.readFileSync(path.join(temp,"cert.pem")),key:fs.readFileSync(path.join(temp,"key.pem"))},(req,res)=>{
        requests++;
        if (req.url==="/redirect") return res.writeHead(302,{Location:"/source"}).end();
        if (req.url==="/large") return res.end("x".repeat(1048577));
        res.end(source);
    });
    peer.listen(0,"127.0.0.1");
    await once(peer,"listening");
    const origin="https://127.0.0.1:"+peer.address().port;
    await run("init","app");
    fs.writeFileSync(path.join(temp,"app/main.gran"),"fn main(){print(mathlib::answer());}");
    function manifest(overrides={}) {
        fs.writeFileSync(path.join(temp,"app/gran.json"),JSON.stringify({name:"app",dependencies:{
            mathlib:{version:"1.2.0",url:origin+"/source",sha256:hash,...overrides}}}));
    }
    manifest({version:"^1.2"});
    await assert.rejects(run("fetch","app"),/exact version/);
    manifest({url:"http://localhost/source"});
    await assert.rejects(run("fetch","app"),/HTTPS/);
    for (const suffix of ["?","#","?v=1","#fragment"]) {
        manifest({url:origin+"/source"+suffix});
        await assert.rejects(run("fetch","app"),/HTTPS/);
    }
    manifest();
    await assert.rejects(run("lock","app"),/missing mathlib/);
    const cache=path.join(temp,"app/.gran");
    const other=path.join(temp,"other");
    fs.mkdirSync(other);
    const linkType=process.platform==="win32"?"junction":"dir";
    fs.symlinkSync(other,cache,linkType);
    await assert.rejects(run("fetch","app"),/invalid package cache directory/);
    fs.unlinkSync(cache);
    fs.mkdirSync(cache);
    const packages=path.join(cache,"packages");
    fs.symlinkSync(other,packages,linkType);
    await assert.rejects(run("lock","app"),/invalid package cache directory/);
    await assert.rejects(run("fetch","app"),/invalid package cache directory/);
    fs.unlinkSync(packages);
    assert.deepEqual(fs.readdirSync(other),[]);
    assert.equal(requests,0);
    manifest({sha256:"0".repeat(64)});
    await assert.rejects(run("fetch","app"),/checksum mismatch/);
    manifest({url:origin+"/redirect"});
    await assert.rejects(run("fetch","app"));
    manifest({url:origin+"/large"});
    await assert.rejects(run("fetch","app"),/oversized/);
    manifest();
    await run("fetch","app");
    assert.equal(requests,4);
    peer.close();
    await run("fetch","app");
    await run("lock","app");
    assert.equal((await run("run","app")).trim(),"42");
    manifest({version:"1.2.1"});
    await assert.rejects(run("run","app"),/stale/);
    manifest();
    fs.writeFileSync(path.join(temp,"app/.gran/packages/"+hash+".gran"),source.replace("42","43"));
    await assert.rejects(run("run","app"),/checksum mismatch/);
    console.log("HTTPS pins, redirects, size limits, offline lock and cache tampering passed");
}
test().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{
    peer?.close();
    fs.rmSync(temp,{recursive:true,force:true});
});
