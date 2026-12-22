// A remote library is one UTF-8 GRAN source file. Never extract archives,
// install scripts, or download dependencies during compilation.
const fs=require("node:fs"),path=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const LIMIT=1024*1024;
function pin(root,name,spec) {
    if (!spec || typeof spec!=="object" || Array.isArray(spec) ||
        typeof spec.version!=="string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(spec.version) ||
        typeof spec.sha256!=="string" || !/^[a-f0-9]{64}$/.test(spec.sha256) ||
        typeof spec.url!=="string" || Object.keys(spec).some(k=>!["url","version","sha256"].includes(k)))
        throw Error("dependency "+name+" requires an exact version, url and lowercase sha256");
    const url=new URL(spec.url);
    if (url.protocol!=="https:" || url.username || url.password || /[?#]/.test(spec.url))
        throw Error("expected credential-free HTTPS source URL for "+name);
    const file=path.join(root,".gran","packages",spec.sha256+".gran");
    return {name,version:spec.version,url,file,hash:spec.sha256};
}
function verify(ref,bytes) {
    if (!bytes.length || bytes.length>LIMIT || bytes.includes(0)) throw Error("invalid package size or NUL in "+ref.name);
    if (createHash("sha256").update(bytes).digest("hex")!==ref.hash) throw Error("checksum mismatch for "+ref.name);
    new TextDecoder("utf8",{fatal:true}).decode(bytes);
    return bytes;
}
// Do not follow directory links to a different project's package cache.
function cacheEntry(ref,create=false) {
    const packages=path.dirname(ref.file);
    for (const dir of [path.dirname(packages),packages]) {
        if (create) {
            try { fs.mkdirSync(dir); }
            catch (error) { if (error.code!=="EEXIST") throw error; }
        }
        const info=fs.lstatSync(dir,{throwIfNoEntry:false});
        if (!info) return;
        if (!info.isDirectory()) throw Error("invalid package cache directory: "+dir);
    }
    return fs.lstatSync(ref.file,{throwIfNoEntry:false});
}
function cached(ref) {
    const stat=cacheEntry(ref);
    if (!stat) throw Error("missing "+ref.name+"@"+ref.version+", run gran fetch");
    if (!stat.isFile() || stat.size>LIMIT) throw Error("invalid package cache entry");
    return verify(ref,fs.readFileSync(ref.file));
}
async function download(ref) {
    if (cacheEntry(ref)) return cached(ref);
    const response=await fetch(ref.url,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(15000)});
    if (response.status!==200 || !response.body || Number(response.headers.get("content-length"))>LIMIT) {
        await response.body?.cancel();
        throw Error("cannot fetch "+ref.name+" (HTTP "+response.status+" or oversized body)");
    }
    const chunks=[];
    let size=0;
    for await (const chunk of response.body) {
        size+=chunk.length;
        if (size>LIMIT) throw Error("package exceeds 1 MiB");
        chunks.push(chunk);
    }
    const bytes=verify(ref,Buffer.concat(chunks));
    if (cacheEntry(ref,true)) return cached(ref);
    const tmp=ref.file+"."+randomUUID();
    try {
        fs.writeFileSync(tmp,bytes,{flag:"wx"});
        try { fs.linkSync(tmp,ref.file); }
        catch (error) { if (error.code!=="EEXIST") throw error; }
        return cached(ref);
    } finally { fs.rmSync(tmp,{force:true}); }
}
module.exports={pin,cached,download};
