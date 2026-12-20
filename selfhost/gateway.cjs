// TLS edge for a fixed loopback GRAN origin. Never forward client-supplied
// proxy headers, credentials, connection options or absolute URLs.
const https=require("node:https"),http=require("node:http"),fs=require("node:fs");
const {randomUUID}=require("node:crypto");
const {isIP}=require("node:net");
function port(n,zero=false) {
    if (!/^\d+$/.test(n) || Number(n)>65535 || (!zero && !Number(n))) throw Error("invalid gateway port");
    return Number(n);
}
function createGateway({upstream,cert,key,middleware=[],log=console.log}) {
    const destination=port(upstream);
    const server=https.createServer({cert,key,minVersion:"TLSv1.2",maxHeaderSize:8192,
        headersTimeout:10000,requestTimeout:15000},(req,res)=>{
        const id=randomUUID(),start=Date.now();
        res.setHeader("X-Request-Id",id);
        res.setHeader("X-Content-Type-Options","nosniff");
        res.setHeader("Referrer-Policy","no-referrer");
        res.on("finish",()=>log(JSON.stringify({id,method:req.method,status:res.statusCode,ms:Date.now()-start})));
        function reject(status) {
            req.resume();
            if (res.headersSent) { res.destroy(); return; }
            res.writeHead(status,{"Connection":"close","Content-Type":"text/plain"});
            res.end(http.STATUS_CODES[status]);
        }
        if (!req.url.startsWith("/") || req.url.startsWith("//") || req.headers.upgrade) return reject(400);
        if (req.headers["transfer-encoding"]) return reject(411);
        if (Number(req.headers["content-length"])>65536) return reject(413);
        if (!["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"].includes(req.method)) return reject(405);
        for (const check of middleware) {
            try {
                const status=check(req,res);
                if (res.writableEnded) return;
                if (status) return reject(status);
            } catch { return reject(500); }
        }
        const headers={connection:"close"};
        for (const field of ["content-type","content-length","accept"])
            if (req.headers[field]!==undefined) headers[field]=req.headers[field];
        const child=http.request({host:"127.0.0.1",port:destination,method:req.method,path:req.url,headers,agent:false},reply=>{
            for (const field of ["content-type","content-length","cache-control","allow"])
                if (reply.headers[field]!==undefined) res.setHeader(field,reply.headers[field]);
            res.writeHead(reply.statusCode);
            reply.on("error",()=>res.destroy());
            reply.pipe(res);
        });
        child.setTimeout(30000,()=>child.destroy());
        child.on("error",()=>{ if (!res.destroyed) reject(502); });
        req.on("error",()=>child.destroy());
        res.on("close",()=>child.destroy());
        req.pipe(child);
    });
    server.maxConnections=128;
    server.setTimeout(35000);
    return server;
}
function launch([origin,listen,cert,key]) {
    if (!cert || !key) throw Error("usage: gran gateway ORIGIN_PORT TLS_PORT CERT_FILE KEY_FILE");
    const host=process.env.GRAN_BIND||"127.0.0.1";
    if (!isIP(host)) throw Error("set GRAN_BIND to an IP address");
    const server=createGateway({upstream:origin,cert:fs.readFileSync(cert),key:fs.readFileSync(key)});
    server.listen(port(listen,true),host,()=>console.log("HTTPS listening on",host,server.address().port));
}
module.exports={createGateway,launch};
