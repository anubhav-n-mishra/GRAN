// Exercise the new target with no external tool on the compiler's PATH.
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {copyFileSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";

const root=fileURLToPath(new URL("../",import.meta.url));
assert.ok(["linux","win32"].includes(process.platform));
const win=process.platform==="win32";
const ext=win?".exe":"";
const target=win?"windows-x64":"linux-x64";
assert.equal(process.arch,"x64");
const host=join(root,"target/portable",target+".grt");
assert.ok(existsSync(host),"Prepare the platform runtime first");
const dir=mkdtempSync(join(tmpdir(),"GRAN bootstrap "));
const env={GRAN_HOME:root,PATH:join(dir,"empty"),LC_ALL:"C"};
if(win) Object.assign(env,{SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir});
const compiler=join(root,"selfhost/compiler.gran");
const stages=[1,2,3].map(n=>join(dir,"stage"+n+ext));
const sha=file=>createHash("sha256").update(readFileSync(file)).digest("hex");
function run(cmd,...args) {
    return execFileSync(cmd,args,{cwd:dir,env,encoding:"utf8",timeout:120000,stdio:"pipe"});
}
try {
    run(process.execPath,join(root,"selfhost/seed.cjs"),"build","--"+target,compiler,"-o",stages[0]);
    for(let i=1;i<3;i++) {
        run(stages[i-1],"build",compiler,"-o",stages[i]);
        assert.equal(sha(stages[i]),sha(stages[0]));
    }
    const gran=stages[2];
    run(gran,"build","--js",compiler,"-o","seed.cjs");
    assert.equal(sha(join(dir,"seed.cjs")),sha(join(root,"selfhost/seed.cjs")));
    for (const [file,expected] of [
        ["examples/core","1\n2\n6\n24\n120\n720"],
        ["examples/core_native","Doubled total\n34\n4\n3\n255"],
        ["examples/core_shapes","10\n1.75\ndone"],
        ["examples/core_results","25\nunder half\ncount must be nonzero"],
        ["examples/portable_language","GRAN #42"],["tests/language","ab 2 true"],
        ["examples/portable_workers","5\n17\n37\n65"],["tests/independent","direct checks passed"]
    ]) {
        const result=run(gran,"run",join(root,file+".gran"));
        assert.equal(result.trim(),expected,file);
    }
    for (const [body,reason] of [
        ["let n=1; n=2;",/immutable/],
        ["print(9223372036854775807+1);",/overflow/],
        ["print(7\/0);",/division by zero/],
        ["print([1,2][2]);",/bounds/],
        ["let a:Bool=1;",/expected Bool/]
    ]) {
        writeFileSync(join(dir,"bad.gran"),body);
        const p=spawnSync(gran,["run","bad.gran"],{cwd:dir,env,encoding:"utf8",timeout:30000});
        assert.equal(p.status,1,p.stderr);
        assert.match(p.stderr,reason);
    }
    const failed=spawnSync(gran,["build",compiler,"-o",stages[0]],{cwd:dir,env,timeout:60000});
    assert.equal(failed.status,1);
    assert.equal(sha(stages[0]),sha(gran));
    // The project directory contains a complete toolchain. A detached
    // compiler still needs an explicit home before using any of its files.
    for (const home of [undefined,""]) {
        const detached=spawnSync(gran,["build","examples/core.gran","-o",join(dir,"borrowed"+ext)],{
            cwd:root,env:{...env,GRAN_HOME:home},encoding:"utf8",timeout:30000
        });
        assert.equal(detached.status,1,detached.stderr);
        assert.match(detached.stderr,/cannot read .*\.grt|set GRAN_HOME/);
        assert.ok(!existsSync(join(dir,"borrowed"+ext)));
    }
    copyFileSync(gran,join(root,"target/portable/gran-x64"+ext));
    console.log("Three byte-identical native compilers and JS seed reproduction with an empty tool PATH");
    console.log("Compiler SHA-256",sha(gran));
    console.log("Runtime SHA-256",sha(host));
} finally {
    rmSync(dir,{recursive:true,force:true});
}
