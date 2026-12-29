// Exercise the generated offline pair without modifying the real user PATH.
import {verifyNativeImage} from "../scripts/native-image.mjs";
import {createHash} from "node:crypto";
import {run as runWasm} from "../wasm/runtime.mjs";
import {checkWasmCLI} from "./wasm-cli.mjs";
import assert from "node:assert/strict";
import {once} from "node:events";
import {execFileSync,spawn} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from "node:fs";
import {join,resolve,delimiter} from "node:path";
import {tmpdir} from "node:os";
const win=process.platform==="win32";
const host=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch;
const kit=resolve(process.argv[2]||"target/native/"+host);
const tmp=mkdtempSync(join(tmpdir(),"gran native kit "));
const prefix=join(tmp,"user tools"),profile=join(tmp,"profile");
const active=join(prefix,"current","kit"),exe=join(active,win?"gran.exe":"gran");
const installer=join(kit,win?"Install-GRAN.ps1":"install-gran.sh");
const env={...process.env,PATH:tmp+delimiter+process.env.PATH};
delete env.GRAN_HOME;
delete env.GRAN_DRIVER;
env.CC=join(tmp,"no-system-compiler");
const opts={cwd:tmp,env,encoding:"utf8",timeout:300000,stdio:"pipe",windowsHide:true};
const secondStage=join(active,win?"stage2.exe":"stage2");
async function checkService(bin) {
    const child=spawn(bin,["0"],{cwd:tmp,env:{...env,PATH:tmp},windowsHide:true,stdio:["ignore","pipe","inherit"]});
    const done=once(child,"exit");
    const timer=setTimeout(()=>child.kill(),15000);
    try {
        let text="";
        for await (const chunk of child.stdout) {
            text+=chunk;
            const url=text.match(/Listening on (http:\/\/127\.0\.0\.1:\d+)\s/);
            if(!url) continue;
            const result=await fetch(url[1]+"/health",{signal:AbortSignal.timeout(5000)});
            assert.deepEqual(await result.json(),{ok:true});
            const tasks=await fetch(url[1]+"/tasks",{signal:AbortSignal.timeout(5000)});
            assert.equal(tasks.status,200);
            assert.deepEqual(await tasks.json(),[]);
            return;
        }
        assert.fail("Detached SQLite service failed to start: "+text);
    } finally {
        clearTimeout(timer);
        child.kill();
        await done;
    }
}
function run(tool,...args) {
    const isolated=tool===exe || tool===secondStage;
    return execFileSync(tool,args,isolated?{...opts,env:{...env,PATH:tmp}}:opts).trim();
}
const install=(...args)=>win?
    run("powershell.exe","-NoProfile","-File",installer,"-Prefix",prefix,"-PathFile",profile,...args):
    run("sh",installer,"--prefix",prefix,"--profile",profile,...args);
try {
    const old=win?"C:\\Existing":"export EXISTING=1";
    writeFileSync(profile,old);
    writeFileSync(join(tmp,win?"node.cmd":"node"),win?"@exit /b 93\r\n":"#!/bin/sh\nexit 93\n",{mode:0o755});
    install();
    verifyNativeImage(exe,host);
    const first=readFileSync(profile,"utf8");
    assert.notEqual(first,old);
    assert.match(run(exe,"--version"),/\(freestanding\)$/);
    assert.equal(existsSync(join(active,"backend")),false);
    assert.ok(!existsSync(join(active,"selfhost","seed.cjs")));
    const hash="0".repeat(64);
    const archive=join(kit,"GRAN-"+host+(win?".zip":".tar.gz"));
    assert.throws(()=>install(...(win?["-Archive",archive,"-Sha256",hash]:["--archive",archive,"--sha256",hash])),/checksum mismatch/);
    install();
    assert.equal(readFileSync(profile,"utf8"),first);
    run(exe,"init","sample");
    assert.match(run(exe,"test","sample"),/PASS/);
    assert.equal(run(exe,"run","sample"),"42");
    assert.equal(run(exe,"run",join(active,"examples","portable_std.gran")).replaceAll("\r",""),"café / tea\n1\n3\n12\n2");
    assert.equal(run(exe,"run",resolve("tests/independent.gran")),"direct checks passed");
    assert.equal(run(exe,"run",resolve("tests/native-services.gran")),"storage and workers passed");
    assert.equal(run(exe,"run",resolve("tests/sql.gran")),"SQL passed");
    const api=join(tmp,win?"tasks.exe":"tasks");
    run(exe,"build",resolve("examples/portable_tasks.gran"),"-o",api);
    verifyNativeImage(api,host);
    const app=join(tmp,win?"sample app.exe":"sample app");
    run(exe,"build","sample","-o",app);
    verifyNativeImage(app,host);
    assert.throws(()=>run(exe,"build","sample","-o",app));
    const second=secondStage;
    run(exe,"rebuild","-o",second);
    verifyNativeImage(second,host);
    assert.ok(readFileSync(second).equals(readFileSync(exe)),"self-rebuild must reproduce the installed compiler");
    if(process.platform==="darwin") run("/usr/bin/codesign","--verify","--strict",second);
    assert.equal(run(second,"--version"),run(exe,"--version"));
    assert.equal(run(second,"run","sample"),"42");
    // Every installed compiler must emit the same GCD module. Execute it
    // in this host's Node engine and compare with the local native result.
    const gcd=resolve("examples/wasm.gran");
    checkWasmCLI([second],{...opts,env:{...env,PATH:tmp}},tmp,gcd);
    const wasm=join(tmp,"gcd.wasm");
    assert.equal(run(second,"run",gcd),"42");
    run(second,"build","--wasm",gcd,"-o",wasm);
    const bytes=readFileSync(wasm);
    assert.equal(createHash("sha256").update(bytes).digest("hex"),
        "2e2f7104c265728138b4a9332243d8774ed4da00ff4505f96ad7262dd7e839a9");
    assert.equal(runWasm(await WebAssembly.compile(bytes)),"42\n");
    // Exercise all 36 host/target combinations without running foreign code.
    for(const os of ["linux","windows","macos"]) for(const cpu of ["arm64","x64"]) {
        const target=os+"-"+cpu;
        const out=join(tmp,"cross-"+target+(os==="windows"?".exe":""));
        run(second,"build","--"+target,"sample","-o",out);
        verifyNativeImage(out,target);
        if(target===host) assert.ok(readFileSync(out).equals(readFileSync(app)));
        if(process.platform==="darwin" && os==="macos") run("/usr/bin/codesign","--verify","--strict",out);
    }
    const web=join(tmp,"relay board.html");
    run(second,"build","--web",resolve("examples/relay/main.gran"),"-o",web);
    assert.match(readFileSync(web,"utf8"),/indexedDB\.open/);
    install(win?"-Uninstall":"--uninstall");
    assert.equal(readFileSync(profile,"utf8"),old);
    assert.ok(!existsSync(exe));
    assert.equal(run(app),"42");
    await checkService(api);
    console.log(host,"install, digest rejection, upgrade, project, rebuild, cross-builds, web, workers, SQL, uninstall and detached REST service passed");
} catch(error) {
    console.error(error.stderr?.slice(-1500)||error.message);
    process.exitCode=1;
} finally { rmSync(tmp,{recursive:true,force:true}); }
