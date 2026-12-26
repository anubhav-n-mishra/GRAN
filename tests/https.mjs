// Real local TLS. Never add the disposable CA to system trust.
import assert from "node:assert/strict";
import {execFile,execFileSync} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import identity from "./tls-fixture.cjs";
import http from "node:http";
import {readFileSync} from "node:fs";
import https from "node:https";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";

const suffix=process.platform==="win32"?".exe":"";
const compiler=resolve(process.argv[2]||"target/freestanding","gran"+suffix);
const root=fileURLToPath(new URL("../",import.meta.url));
const cwd=mkdtempSync(join(tmpdir(),"gran native https "));
const client=join(cwd,"client"+suffix);
const run=promisify(execFile);
const env={...process.env,PATH:join(cwd,"empty")};
for(const key of ["GRAN_CRL_ORIGINS","GRAN_CRL_BUNDLE","GRAN_CA_BUNDLE","CURL_CA_BUNDLE","SSL_CERT_FILE","SSL_CERT_DIR"]) delete env[key];
function cert(name,san) {
    return identity(cwd,name,san,name+"-key");
}
async function exercise(pair,name,host,valid) {
    const requests=[];
    const server=https.createServer({...pair,minVersion:"TLSv1.2",ALPNProtocols:["h2","http/1.1"]},(req,res)=>{
        assert.equal(req.socket.getProtocol(),pair.maxVersion??"TLSv1.3");
        if(pair.maxVersion) assert.match(req.socket.getCipher().standardName,/^TLS_ECDHE_(RSA|ECDSA)_WITH_AES_128_GCM_SHA256$/);
        else assert.equal(req.socket.getCipher().standardName,"TLS_AES_128_GCM_SHA256");
        assert.equal(req.socket.alpnProtocol,"http/1.1");
        requests.push([req.url,req.headers.host,req.socket.servername]);
        if(req.url==="/redirect") return res.writeHead(302,{Location:"/other"}).end("stay");
        if(req.url==="/short") {
            res.writeHead(200,{"Content-Length":"100"});
            return res.end("incomplete");
        }
        res.write("first ");
        res.end("second");
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    const authority=host+":"+server.address().port;
    const call=(path,vars)=>run(client,["https://"+authority+path],{cwd,env:vars,timeout:20000});
    try {
        await assert.rejects(call("/",env),/HTTP/);
        const trusted={...env,GRAN_CA_BUNDLE:join(cwd,name+".pem")};
        if(name==="chain-valid") {
            for(const mode of ["leaf","issuer","tampered","stale","delta","partial","duplicate","missing"]) {
                await assert.rejects(call("/",{...trusted,GRAN_CRL_BUNDLE:join(cwd,mode+".crl")}),/HTTP/,mode);
            }
            assert.deepEqual(requests,[],"revocation failure leaked an HTTP request");
            trusted.GRAN_CRL_BUNDLE=join(cwd,"clean.crl");
        }
        if(!valid) {
            await assert.rejects(call("/",trusted),/HTTP/);
            assert.deepEqual(requests,[],"unverified peer received HTTP data");
            return;
        }
        assert.equal((await call("/text?q=1",trusted)).stdout,"200\nfirst second\n");
        assert.equal((await call("/redirect",trusted)).stdout,"302\nstay\n");
        await assert.rejects(call("/short",trusted),/HTTP/);
        assert.deepEqual(requests.map(r=>r[0]),["/text?q=1","/redirect","/short"]);
        assert.equal(requests[0][1],authority);
        if(host==="localhost") assert.equal(requests[0][2],host);
    } finally {
        server.closeAllConnections();
        server.close();
    }
}
// No external CA, proxy, DNS or trust-store updates. Both services bind
// to loopback. A fresh client process must recheck before sending HTTP.
async function onlineRevocation() {
    const lookups=[];
    let mode="clean";
    const crls=http.createServer((req,res)=>{
        lookups.push(req.url);
        assert.equal(req.method,"GET");
        assert.equal(req.headers.authorization,undefined);
        assert.equal(req.headers.cookie,undefined);
        const index=req.url==="/issuer.crl"?0:1;
        if(mode==="redirect") return res.writeHead(302,{Location:"/unexpected"}).end();
        if(mode==="large") return res.writeHead(200,{"Content-Length":2097153}).end();
        if(mode==="down") return res.writeHead(503).end();
        if(mode==="malformed") return res.end("invalid CRL");
        const pem=readFileSync(join(cwd,(mode==="wrong"?"clean":mode)+".crl"),"ascii");
        const blocks=[...pem.matchAll(/-----BEGIN X509 CRL-----([^-]+)-----END X509 CRL-----/g)];
        const raw=Buffer.from(blocks[mode==="wrong"?1-index:index][1],"base64");
        res.setHeader("Content-Type","application/pkix-crl");
        if(index===0) res.write(raw.subarray(0,9));
        res.end(index===0?raw.subarray(9):raw);
    });
    crls.listen(0,"127.0.0.1");
    await once(crls,"listening");
    const origin="http://127.0.0.1:"+crls.address().port;
    try {
        const chain=identity.chain(cwd,"online","valid",origin);
        for(const maxVersion of ["TLSv1.3","TLSv1.2"]) {
            let accepted=0;
            const site=https.createServer({...chain,minVersion:maxVersion,maxVersion},(req,res)=>{
                accepted++;
                res.end("verified");
            });
            site.listen(0,"127.0.0.1");
            await once(site,"listening");
            const url="https://127.0.0.1:"+site.address().port+"/private";
            const vars={...env,GRAN_CA_BUNDLE:join(cwd,"online.pem"),GRAN_CRL_ORIGINS:origin};
            const get=overrides=>run(client,[url],{cwd,env:{...vars,...overrides},timeout:20000});
            try {
                lookups.length=0;
                for(const overrides of [{GRAN_CRL_ORIGINS:origin+"0"},{GRAN_CA_BUNDLE:join(cwd,"ip.pem")},
                    {GRAN_CRL_BUNDLE:join(cwd,"clean.crl")}]) await assert.rejects(get(overrides),/HTTP/);
                assert.deepEqual(lookups,[],"request to an unauthorized CRL origin");
                mode="clean";
                assert.equal((await get()).stdout,"200\nverified\n");
                assert.deepEqual(lookups,["/issuer.crl","/root.crl"]);
                for(mode of ["leaf","issuer","stale","tampered","delta","wrong","down","large","malformed","redirect"]) {
                    lookups.length=0;
                    await assert.rejects(get(),/HTTP/,mode);
                    assert.deepEqual(lookups,mode==="issuer"?["/issuer.crl","/root.crl"]:["/issuer.crl"],mode);
                    assert.equal(accepted,1,"sent private data after "+mode);
                }
            } finally { site.closeAllConnections(); site.close(); }
        }
    } finally { crls.closeAllConnections(); crls.close(); }
    console.log("Online CRLs passed origin, chain, TLS version, freshness, signatures, size, outage and redirect checks");
}
try {
    execFileSync(compiler,["build",join(root,"examples/portable_https.gran"),"-o",client],{cwd,env,timeout:90000});
    const dns=cert("dns","DNS:localhost");
    const ip=cert("ip","IP:127.0.0.1");
    await exercise(dns,"dns","localhost",true);
    await exercise(ip,"ip","127.0.0.1",true);
    await exercise(dns,"dns","127.0.0.1",false);
    await exercise(ip,"ip","localhost",false);
    const expired=identity(cwd,"expired","IP:127.0.0.1","expired-key",-60000);
    await exercise(expired,"expired","127.0.0.1",false);
    const ecdsa=identity(cwd,"ecdsa","IP:127.0.0.1","ec-key",86400000,{ec:true});
    await exercise(ecdsa,"ecdsa","127.0.0.1",true);
    const clientOnly=identity(cwd,"client","IP:127.0.0.1","client-key",86400000,{clientOnly:true});
    await exercise(clientOnly,"client","127.0.0.1",false);
    await exercise({...ip,maxVersion:"TLSv1.2"},"ip","127.0.0.1",true);
    await exercise({...ecdsa,maxVersion:"TLSv1.2"},"ecdsa","127.0.0.1",true);
    await exercise({...dns,maxVersion:"TLSv1.2"},"dns","127.0.0.1",false);
    for(const variant of ["valid","cross","sameName","notCA","wrongKU","depth","constraints","unknown","signature","missing"]) {
        const name="chain-"+variant;
        await exercise(identity.chain(cwd,name,variant),name,"127.0.0.1",variant==="valid" || variant==="cross");
    }
    await onlineRevocation();
    console.log("Native HTTPS TLS 1.2/1.3, signed CRLs, path constraints, issuer signatures, DNS/IP identity, SNI, redirects, streaming and truncation passed");
} finally { rmSync(cwd,{recursive:true,force:true}); }
