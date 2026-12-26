// Inspect the imports of generated images directly, with no objdump or
// platform tools. A TLS helper embedded as data must not make the Linux
// compiler, WebSocket server or ordinary applications dynamic executables.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const host=process.platform==="win32"?"windows":"linux";
const compiler=resolve(process.argv[2]||"target/freestanding",host==="windows"?"gran.exe":"gran");
const temp=mkdtempSync(join(tmpdir(),"gran imports "));
const options={cwd:temp,timeout:120000,env:{...process.env,PATH:join(temp,"empty")}};
function stringAt(b,start) {
    const end=b.indexOf(0,start);
    assert.ok(end>start,"invalid import name");
    return b.toString("ascii",start,end);
}
function pe(b) {
    const header=b.readUInt32LE(60);
    assert.equal(b.readUInt32LE(header),0x4550);
    const optional=header+24;
    assert.equal(b.readUInt16LE(optional),0x20b);
    assert.equal(b.readUInt16LE(header+4),0x8664,"expected AMD64");
    const sections=optional+b.readUInt16LE(header+20);
    const entry=b.readUInt32LE(optional+16);
    const flags=b.readUInt16LE(optional+70);
    assert.equal(flags & 0x140,0x140,"ASLR and NX compatibility required");
    let executable=false;
    for(let i=0;i<b.readUInt16LE(header+6);i++) {
        const s=sections+40*i;
        const start=b.readUInt32LE(s+12),length=b.readUInt32LE(s+8);
        const permissions=b.readUInt32LE(s+36);
        assert.ok(b.readUInt32LE(s+20)+b.readUInt32LE(s+16)<=b.length,"section outside file");
        if(permissions & 0x20000000) {
            assert.ok(!(permissions & 0x80000000),"writable executable section");
            if(entry>=start && entry<start+length) executable=true;
        }
    }
    assert.ok(executable,"entry outside executable section");
    function offset(rva) {
        for(let i=0;i<b.readUInt16LE(header+6);i++) {
            const s=sections+40*i;
            const delta=rva-b.readUInt32LE(s+12);
            if(delta>=0 && delta<b.readUInt32LE(s+16)) return b.readUInt32LE(s+20)+delta;
        }
        throw Error("invalid PE import address");
    }
    const names=[];
    for(let i=offset(b.readUInt32LE(optional+120));b.readUInt32LE(i+12);i+=20)
        names.push(stringAt(b,offset(b.readUInt32LE(i+12))).toLowerCase());
    return names.sort();
}
function elf(b,dynamic) {
    const q=i=>Number(b.readBigUInt64LE(i));
    assert.equal(b.readUInt32LE(0),0x464c457f);
    const loads=[],names=[];
    let table,interpreter,strings;
    for(let i=0;i<b.readUInt16LE(56);i++) {
        const p=q(32)+i*b.readUInt16LE(54);
        const type=b.readUInt32LE(p);
        if(type===1) loads.push({file:q(p+8),start:q(p+16),size:q(p+32)});
        if(type===2) table=q(p+8);
        if(type===3) interpreter=stringAt(b,q(p+8));
    }
    assert.equal(table!==undefined,dynamic,"unexpected dynamic section");
    assert.equal(interpreter!==undefined,dynamic,"unexpected ELF interpreter");
    if(!dynamic) return [];
    assert.ok(["/lib64/ld-linux-x86-64.so.2","/lib/ld-musl-x86_64.so.1"].includes(interpreter));
    for(let i=table;q(i)!==0;i+=16) {
        if(q(i)===1) names.push(q(i+8));
        if(q(i)===5) strings=q(i+8);
    }
    const region=loads.find(x=>strings>=x.start && strings<x.start+x.size);
    assert.ok(region);
    return names.map(n=>stringAt(b,region.file+strings-region.start+n)).sort();
}
try {
    const mixed=join(temp,"mixed.gran");
    writeFileSync(mixed,`fn main() {
        if argument(1)=="listen" {
            match https::listen(0,argument(2),argument(3)) { Ok(port)=>{print(port);},Err(e)=>{fail(e);} }
        } else {
            match http::get(argument(1)) { Ok(response)=>{print(http::status(response));},Err(e)=>{fail(e);} }
        }
    }`);
    for(const os of ["linux","windows"]) {
        for(const [name,extras,strict] of [
            ["secure",["bcrypt.dll","ws2_32.dll"]],["secure",["bcrypt.dll","ws2_32.dll"],true],
            ["mixed",["bcrypt.dll","crypt32.dll","ws2_32.dll"]],
            ["compiler",["bcrypt.dll","crypt32.dll","ws2_32.dll"]],["counter",[]],["workers",[]],
            ["live",["bcrypt.dll","crypt32.dll","ws2_32.dll"]],
            ["live",["ws2_32.dll"],true],["async_client",["ws2_32.dll"],true],
            ["compiler",[],true],["ledger",[],true],["orders",[],true],["https",["bcrypt.dll","crypt32.dll","ws2_32.dll"]],["tasks",["winsqlite3.dll","ws2_32.dll"]]
        ]) {
            const entry=name==="compiler"?"selfhost/compiler.gran":"examples/portable_"+name+".gran";
            const file=join(temp,os+"-"+name+(strict?"-strict":""));
            execFileSync(compiler,["build",...(strict?["--standalone"]:[]),"--"+os+"-x64",name==="mixed"?mixed:join(root,entry),"-o",file],options);
            const b=readFileSync(file);
            if(os==="linux" && ["compiler","https","live","mixed"].includes(name)) {
                const helper=b.indexOf(Buffer.from([127,69,76,70,2,1,1,0]),1);
                assert.equal(helper>=0,!strict,"embedded provider profile");
                if(!strict) {
                    const deps=elf(b.subarray(helper),true);
                    assert.deepEqual(deps,["libc.so.6"],"transport imports");
                }
            }
            assert.ok(!b.includes("libgnutls.so") && !b.includes("libmbed") && !b.includes("mbedtls_"),"external TLS protocol dependency");
            assert.ok(!b.includes("WinHttpOpen"),"unexpected WinHTTP client");
            if(os==="windows" && extras.includes("crypt32.dll")) {
                for(const symbol of ["CertEnumCertificatesInStore","BCryptGenRandom","getaddrinfo","recv","send","VirtualFree"])
                    assert.ok(b.includes(symbol),"missing Windows client import "+symbol);
            }
            if(name==="secure" && os==="windows") {
                assert.ok(b.includes("BCryptGenRandom"),"missing system entropy");
                for(const symbol of ["BCryptSignHash","BCryptSecretAgreement","BCryptEncrypt","BCryptDecrypt"])
                    assert.ok(!b.includes(symbol),"unexpected primitive import "+symbol);
            }
            assert.ok(!b.includes("libssl.so") && !b.includes("libcrypto.so"),"unexpected OpenSSL import");
            assert.ok(!b.includes("libcurl.so.4"),"unexpected libcurl dependency");
            if(os===host && name==="compiler" && !strict)
                assert.ok(b.equals(readFileSync(compiler)),"checkout and compiler differ");
            if(os==="windows") assert.deepEqual(pe(b),["kernel32.dll",...extras].sort(),name);
            else assert.deepEqual(elf(b,name==="tasks"),name==="tasks"?["libsqlite3.so.0"]:[],name);
        }
    }
    console.log("Verified PE and ELF imports for both profiles, async client, native TLS, counter, workers, live and SQLite");
} finally { rmSync(temp,{recursive:true,force:true}); }
