// Compare compiler generations and run the same programs on multiple targets.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const {spawnSync} = require("node:child_process");
const {tmpdir} = require("node:os");
const root = path.resolve(__dirname,"..");
const temp = fs.mkdtempSync(path.join(tmpdir(),"gran evolution "));
const jsOnly = process.argv.includes("--js-only");
const exe = process.platform==="win32" ? ".exe" : "";
const js = [process.execPath,path.join(root,"target/portable/gran.cjs")];
const native = [path.join(root,"target/portable/gran"+exe)];
const drivers = jsOnly ? [js] : [js,native];
let serial=0;
function run([cmd,...args],status=0) {
    const child=spawnSync(cmd,args,{encoding:"utf8",cwd:temp,timeout:30000,
        env:{...process.env,GRAN_HOME:root},windowsHide:true});
    if (child.error) throw child.error;
    assert.equal(child.status,status,args.join(" ")+"\n"+child.stderr);
    if (status) return child.stderr;
    return child.stdout.replaceAll("\r\n","\n").trimEnd();
}
function source(text) {
    const file=path.join(temp,++serial+".gran");
    fs.writeFileSync(file,text);
    return file;
}
function build(driver,mode,file) {
    const out=path.join(temp,++serial+(mode==="--js"?".cjs":mode==="--native"?exe:".elf"));
    run([...driver,"build",mode,file,"-o",out]);
    return out;
}
function program(file,expected) {
    const a=build(js,"--js",file);
    assert.equal(run([process.execPath,a]),expected);
    if (jsOnly) return;
    const b=build(native,"--js",file);
    assert.deepEqual(fs.readFileSync(b),fs.readFileSync(a));
    assert.equal(run([build(native,"--native",file)]),expected);
}
function elf(file,expected,status=0) {
    const out=build(js,"--elf-x64-linux",file);
    const bytes=fs.readFileSync(out);
    assert.equal(bytes.subarray(0,7).toString("hex"),"7f454c46020101");
    assert.equal(bytes.readUInt16LE(18),62);
    assert.equal(bytes.readBigUInt64LE(96),BigInt(bytes.length));
    if (!jsOnly) assert.deepEqual(fs.readFileSync(build(native,"--elf-x64-linux",file)),bytes);
    run([...js,"build","--elf-x64-linux",file,"-o",out],1);
    assert.deepEqual(bytes,fs.readFileSync(out));
    if (process.platform==="linux" && process.arch==="x64") assert.equal(run([out],status),expected);
}
try {
    program(path.join(root,"tests/language.gran"),"ab 2 true");
    program(path.join(root,"examples/portable_language.gran"),"GRAN #42");
    program(path.join(root,"examples/portable_workers.gran"),"5\n17\n37\n65");
    program(source('async fn main(){ let q=channel::open(1); channel::close(q); match await channel::send(q,"x"){ Ok(v)=>{fail("unexpected send");}, Err(e)=>{print(e);} } }'),"closed channel");
    const fixture=path.join(root,"examples/portable_elf.gran");
    program(fixture,"479001600");
    elf(fixture,"479001600");
    elf(source("fn main(){var x=6; x*=7; print(x);}"),"42");
    const limits=source("fn main(){print(0);print(3-5*2);print(9223372036854775807);print(-9223372036854775807-1);if 4>5 {print(0);} else {print(42);} }");
    const expected="0\n-7\n9223372036854775807\n-9223372036854775808\n42";
    program(limits,expected);
    elf(limits,expected);
    elf(source("fn main(){print(9223372036854775807+1);}"),"",1);
    for (const [text,mode] of [
        ["enum T { A, A } fn main(){}"],
        ["enum T { A, B } fn main(){match T::A { T::A=>{} }}"],
        ["enum T { A } fn main(){let t=T::B;}"],
        ["fn main(){let x: Option<Int>=Some(true);}"],
        ["fn main(){let x=[true,1];}"],
        ["fn main(){let f=|n: Int| digits(n);}"],
        ['fn main(){print(f"{unknown}");}'],
        ['fn main(){print("unsupported");}',"--elf-x64-linux"],
        ["fn main(){print(5/2);}","--elf-x64-linux"],
        ["fn update(a:Str,b:Str){} fn main(){let n=channel::open(4);}","--web"]
    ]) {
        const file=source(text);
        for (const driver of drivers) assert.match(run([...driver,"check",mode||"--js",file],1),/\.gran:\d+:\d+:/);
    }
    console.log("Portable language, tasks, workers, ELF, negative and overflow cases passed");
} finally {
    fs.rmSync(temp,{recursive:true,force:true});
}
