const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran local "));
const cli=path.resolve(__dirname,"../selfhost/cli.cjs");
const run=(...args)=>execFileSync(process.execPath,[cli,...args],{cwd:dir,encoding:"utf8",stdio:"pipe",timeout:45000});
function write(file,data){ fs.writeFileSync(path.join(dir,file),data); }
function manifest(name,dependencies){ write(name+"/gran.json",JSON.stringify({name,dependencies})); }
try {
    run("init","app");
    assert.throws(()=>run("init","app"),/empty directory/);
    assert.equal(run("run","app").trim(),"42");
    const entry=fs.readFileSync(path.join(dir,"app/main.gran"));
    write("app/main.gran",Buffer.concat([entry,Buffer.from([47,47,255])]));
    assert.throws(()=>run("check","app"),/utf-8/i);
    write("app/main.gran",entry);
    assert.match(run("test","app"),/PASS/);
    if (!process.argv.includes("--js-only")) assert.match(run("test","app","--native"),/PASS/);
    for (const lib of ["factor","calc"]) fs.mkdirSync(path.join(dir,lib));
    manifest("app",{calc:"../calc"});
    manifest("calc",{factor:"../factor"});
    manifest("factor",{});
    write("calc/lib.gran","fn value()->Int{return factor::get()*2;}");
    write("factor/lib.gran","fn get()->Int{return 21;}");
    write("app/main.gran","fn main(){ print(calc::value()); }");
    assert.throws(()=>run("run","app"),/stale/);
    run("lock","app");
    assert.equal(run("run","app").trim(),"42");
    write("factor/lib.gran","fn get()->Int{return 22;}");
    assert.throws(()=>run("check","app"),/stale/);
    run("lock","app");
    assert.equal(run("run","app").trim(),"44");
    write("app/tests/bad.gran",'fn main(){fail("expected");}');
    assert.throws(()=>run("test","app"),/1 of 2 failed/);
    manifest("factor",{calc:"../calc"});
    assert.throws(()=>run("lock","app"),/cycle/);
    console.log("Project init, graph, lock drift, cycles and test failures passed");
} finally {fs.rmSync(dir,{recursive:true,force:true});}
