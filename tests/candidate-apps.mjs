// Run standalone applications from a fresh folder with no compiler on PATH.
import {execFileSync,spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {mkdtempSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import assert from "node:assert/strict";

const ext=process.platform==="win32"?".exe":"";
const kit=resolve(process.argv[2]);
const cwd=mkdtempSync(join(tmpdir(),"gran applications "));
const options={cwd,encoding:"utf8",timeout:90000,windowsHide:true,
    env:{...process.env,GRAN_HOME:join(cwd,"missing"),PATH:join(cwd,"empty")}};
const path=name=>join(cwd,name+ext);
const run=(name,...args)=>execFileSync(path(name),args,options).trim().replaceAll("\r","");
let proc;
try {
    for(const [app,entry,flags] of [
        ["orders","portable_orders.gran",[]],["ledger","portable_ledger.gran",[]],
        ["pressroom","pressroom",["--fullstack"]]
    ]) execFileSync(join(kit,"gran"+ext),["build","--standalone",...flags,
        join(kit,"examples",entry),"-o",path(app)],options);
    for(let i=0;i<2;i++) assert.equal(run("orders"),"Mira ordered Espresso");
    assert.equal(run("ledger","stock.gsql","Tea","7"),"Tea 7");
    assert.equal(run("ledger","stock.gsql","Coffee","-2"),"Coffee -2\nTea 7");
    proc=spawn(path("pressroom"),["0"],{...options,stdio:["ignore","pipe","inherit"]});
    const lines=createInterface({input:proc.stdout});
    const [line]=await Promise.race([once(lines,"line"),once(proc,"exit").then(()=>{throw Error("startup failed")})]);
    const url=line.trim().split(" ").at(-1);
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
    assert.match(await (await fetch(url)).text(),/<html/i);
    const quote=body=>fetch(url+"/api/quote",{method:"POST",body,signal:AbortSignal.timeout(5000)});
    assert.equal((await quote("bad")).status,400);
    assert.equal((await quote('{"copies":"0","color":true}')).status,422);
    for(const color of [true,false]) {
        const answer=await quote(JSON.stringify({copies:"10",color}));
        assert.equal(answer.status,200);
        assert.equal((await answer.json()).total,color?"62":"32");
    }
    assert.equal((await fetch(url+"/missing")).status,404);
    console.log("Standalone orders, ledger restart and Pressroom HTML/API passed");
} finally {
    if(proc && proc.exitCode===null && proc.signalCode===null) {
        const closed=once(proc,"close");
        proc.kill();
        await closed;
    }
    rmSync(cwd,{recursive:true,force:true});
}
