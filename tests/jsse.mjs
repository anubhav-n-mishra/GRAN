// Optional independent implementation for TLS and X.509 interoperability.
import {execFileSync,spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createInterface} from "node:readline";
import identity from "./tls-fixture.cjs";

const suffix=process.platform==="win32"?".exe":"";
const compiler=resolve(process.argv[2]||"target/freestanding","gran"+suffix);
const cwd=mkdtempSync(join(tmpdir(),"gran jsse "));
const server=join(cwd,"server"+suffix),client=join(cwd,"client"+suffix);
const env={...process.env,GRAN_CA_BUNDLE:join(cwd,"cert.pem")};
delete env.GRAN_CRL_ORIGINS;
delete env.GRAN_CRL_BUNDLE;
const opts={cwd,env,timeout:90000,windowsHide:true};
let proc;
try {
    identity(cwd);
    const pair=identity.chain(cwd,"root");
    const [leaf,issuer]=pair.cert.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g);
    writeFileSync(join(cwd,"leaf.pem"),leaf);
    writeFileSync(join(cwd,"issuer.pem"),issuer);
    for(const [name,out] of [["secure",server],["https",client]])
        execFileSync(compiler,["build",resolve("examples/portable_"+name+".gran"),"-o",out],opts);
    proc=spawn(server,["cert.pem","key.pem","0"],{...opts,stdio:["ignore","pipe","inherit"]});
    const lines=createInterface({input:proc.stdout});
    const [line]=await Promise.race([once(lines,"line"),once(proc,"exit").then(()=>{throw Error("listener exited");})]);
    const port=line.trim().split(":").at(-1);
    execFileSync("java",[resolve("tests/TlsInterop.java"),port,client],{...opts,stdio:"inherit"});
} finally {
    if(proc && proc.exitCode===null && proc.signalCode===null) {
        const closed=once(proc,"close");
        proc.kill();
        await closed;
    }
    rmSync(cwd,{recursive:true,force:true});
}
