const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran local "));
const cli=path.resolve(__dirname,"../selfhost/cli.cjs");
const direct=process.argv.includes("--direct") || !!process.env.GRAN_BARE_DRIVER;
const win=process.platform==="win32";
const bin=direct?process.env.GRAN_BARE_DRIVER||path.resolve(__dirname,"../target/portable/gran-x64"+(win?".exe":"")):process.execPath;
const bare={PATH:path.join(dir,"no-tools")};
if(win) Object.assign(bare,{SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir});
const run=(...args)=>execFileSync(bin,direct?args:[cli,...args],{cwd:dir,env:direct?bare:process.env,encoding:"utf8",stdio:"pipe",timeout:45000});
function write(file,data){ fs.writeFileSync(path.join(dir,file),data); }
function manifest(name,dependencies){ write(name+"/gran.json",JSON.stringify({name,dependencies})); }
try {
    run("init","deep/my app");
    assert.equal(run("run","deep/my app").trim(),"42");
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
    // Frozen format 1 matches the original npm lock byte for byte.
    const hash=data=>require("node:crypto").createHash("sha256").update(data).digest("hex");
    const read=file=>fs.readFileSync(path.join(dir,file),"utf8");
    const packages={};
    for (const name of ["app","calc","factor"]) {
        const lib=name==="app"?"":read(name+"/lib.gran");
        packages[name]=hash(read(name+"/gran.json")+(lib?JSON.stringify(["lib.gran",Buffer.byteLength(lib)])+lib:""));
    }
    assert.equal(read("app/gran.lock"),JSON.stringify({format:1,packages},null,2)+"\n");
    if (direct) {
        const output=path.join(dir,win?"standalone.exe":"standalone");
        run("build","app","-o",output);
        fs.renameSync(path.join(dir,"app"),path.join(dir,"moved"));
        assert.equal(execFileSync(output,{cwd:dir,env:bare,encoding:"utf8"}).trim(),"44");
        fs.renameSync(path.join(dir,"moved"),path.join(dir,"app"));
        assert.throws(()=>run("build","app","-o",output),/cannot create/);
    }
    write("app/tests/bad.gran",'fn main(){fail("expected");}');
    assert.throws(()=>run("test","app"),/1 of 2 failed/);
    manifest("factor",{calc:"../calc"});
    assert.throws(()=>run("lock","app"),/cycle/);
    console.log("Project init, graph, lock drift, cycles and test failures passed");
} finally {fs.rmSync(dir,{recursive:true,force:true});}
