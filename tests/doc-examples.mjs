// Compile the actual code blocks readers copy from the standalone tutorial.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";

const win=process.platform==="win32";
const source=readFileSync(new URL("../docs/first-app.md",import.meta.url),"utf8").replaceAll("\r\n","\n");
const examples=Array.from(source.matchAll(/~~~gran\n([\s\S]*?)~~~\n/g),m=>m[1]);
assert.equal(examples.length,3);
const compiler=resolve(process.argv[2]||"target/freestanding",win?"gran.exe":"gran");
const cwd=mkdtempSync(join(tmpdir(),"GRAN tutorial "));
const output=join(cwd,win?"cartons.exe":"cartons");
const options={cwd,encoding:"utf8",timeout:30000,stdio:"pipe",env:{...process.env,PATH:join(cwd,"no-tools")}};
const run=(...args)=>execFileSync(compiler,args,options).trim();
try {
    for(const [file,expected] of [["README.md","Fastest lap: 18 seconds"],["LANGUAGE_SYNTAX.md","9"]]) {
        const text=readFileSync(new URL("../"+file,import.meta.url),"utf8").replaceAll("\r\n","\n");
        writeFileSync(join(cwd,"guide.gran"),text.split("~~~gran\n")[1].split("~~~")[0]);
        assert.equal(run("run","guide.gran"),expected);
    }
    const spec=readFileSync(new URL("../docs/specification/gran-1.md",import.meta.url),"utf8").replaceAll("\r\n","\n");
    const sample=spec.split("~~~gran\n")[1].split("~~~")[0];
    writeFileSync(join(cwd,"edition.gran"),sample);
    assert.equal(run("run","edition.gran"),"9");
    run("init","packing");
    assert.equal(run("run","packing"),"42");
    for (const [i,file] of ["cartons.gran","main.gran","tests/cartons.gran"].entries())
        writeFileSync(join(cwd,"packing",file),examples[i]);
    run("lock","packing");
    run("check","packing");
    const report=run("test","packing");
    assert.match(report,/PASS tests\/cartons\.gran/);
    assert.match(report,/PASS tests\/math\.gran/);
    run("build","packing","-o",output);
    assert.equal(execFileSync(output,["25"],options).trim(),"3");
    assert.throws(()=>execFileSync(output,["0"],options),/quantity must be 1 to 1000000/);
    writeFileSync(join(cwd,"packing/tests/cartons.gran"),examples[2].replace("expectCount(13, 2)","expectCount(13, 1)"));
    assert.throws(()=>run("test","packing"),/incorrect carton count/);
    console.log("Standalone tutorial, boundary tests and deliberate failure passed");
} finally { rmSync(cwd,{recursive:true,force:true}); }
