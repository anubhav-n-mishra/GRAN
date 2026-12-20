const {createGateway}=require("../selfhost/gateway.cjs");
const {once}=require("node:events"), {execFileSync}=require("node:child_process");
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const http=require("node:http"),https=require("node:https");
const tmp=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran-tls-"));
const host="127.0.0.1";
async function test() {
    execFileSync(process.env.OPENSSL||"openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
        "-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1","-keyout","key.pem","-out","cert.pem"],{cwd:tmp,stdio:"pipe"});
    const cert=fs.readFileSync(path.join(tmp,"cert.pem")),key=fs.readFileSync(path.join(tmp,"key.pem"));
    const logs=[];
    const origin=http.createServer((req,res)=>{
        if (req.headers.authorization) return res.writeHead(400).end();
        res.setHeader("Content-Type","text/plain");
        res.write("first");
        setTimeout(()=>res.end("second"),40);
    });
    origin.listen(0,host);
    await once(origin,"listening");
    const gateway=createGateway({cert,key,upstream:origin.address().port,log:s=>logs.push(JSON.parse(s)),
        middleware:[req=>req.url==="/private"?403:0]});
    gateway.listen(0,host);
    await once(gateway,"listening");
    function send(url,body="",ca=cert) {
        return new Promise((resolve,reject)=>{
            const req=https.request({hostname:host,port:gateway.address().port,path:url,method:"POST",agent:false,ca,
                headers:{"Content-Length":body.length,Authorization:"test-only"}},res=>{
                const data=[];
                res.on("data",b=>data.push(b));
                res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(data).toString()}));
                res.on("error",reject);
            });
            req.setTimeout(5000,()=>req.destroy(Error("timeout")));
            req.on("error",reject);
            req.end(body);
        });
    }
    try {
        await assert.rejects(send("/","",[]),/self.signed|certificate/i);
        const result=await send("/?ignored=1");
        assert.equal(result.text,"firstsecond");
        assert.equal(result.headers["x-request-id"],logs[0].id);
        assert.equal((await send("/private")).status,403);
        assert.equal((await send("/","a".repeat(65537))).status,413);
        assert.ok(!JSON.stringify(logs).includes("ignored"));
        origin.close();
        assert.equal((await send("/")).status,502);
        console.log("TLS trust, forwarding, middleware, limits and upstream errors passed");
    } finally { gateway.close();origin.close(); }
}
test().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
