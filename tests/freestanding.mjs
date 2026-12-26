// Copy only the executable to a new directory. No access via GRAN_HOME,
// no second stage supplied by the build system, no commands on child PATH.
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {copyFileSync,mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const win=process.platform==="win32", ext=win?".exe":"";
const root=fileURLToPath(new URL("../",import.meta.url));
const temp=mkdtempSync(join(tmpdir(),"GRAN freestanding "));
const path=name=>join(temp,name);
const driver=path("compiler"+ext);
const env={PATH:path("empty"),GRAN_HOME:path("untrusted")};
if(win) Object.assign(env,{SystemRoot:process.env.SystemRoot,TEMP:temp,TMP:temp});
const options={env,cwd:temp,timeout:120000,encoding:"utf8",windowsHide:true,stdio:"pipe"};
const run=(...args)=>execFileSync(driver,args,options).trim();
const src=(name,text)=>writeFileSync(path(name),text);
const same=(a,b)=>assert.ok(readFileSync(a).equals(readFileSync(b)),a+" differs from "+b);
try {
    copyFileSync(join(resolve(process.argv[2]||"target/freestanding"),"gran"+ext),driver);
    mkdirSync(path("untrusted/selfhost/bare"),{recursive:true});
    src("untrusted/selfhost/bare/core.gran","invalid source");
    mkdirSync(path("selfhost/bare"),{recursive:true});
    src("selfhost/bare/core.gran","invalid source");
    run("rebuild","-o","copy"+ext);
    same(driver,path("copy"+ext));
    assert.throws(()=>run("rebuild","--from","untrusted","-o","other"+ext),/cannot read/);
    assert.throws(()=>run("rebuild","-o","copy"+ext),/cannot create/);
    same(driver,path("copy"+ext));
    src("private.gran","print(load(0));");
    assert.throws(()=>run("check","private.gran"),/unknown function load/);
    src("sqlite.gran",'fn main(){let db=sqlite::open("db");}');
    run("check","sqlite.gran");
    assert.equal(run("run",join(root,"examples/portable_workers.gran")),"5\n17\n37\n65");
    assert.equal(run("run",join(root,"tests/language.gran")),"ab 2 true");
    assert.equal(run("run",join(root,"tests/native-services.gran")),"storage and workers passed");
    const counter=path("counter"+ext);
    run("build",join(root,"examples/portable_counter.gran"),"-o",counter);
    assert.equal(execFileSync(counter,[],options).trim(),"1");
    assert.equal(execFileSync(counter,[],options).trim(),"2");
    // Repeated allocations force collection while the suspended task owns
    // records, list elements, a dictionary and an immutable string snapshot.
    src("churn.gran", 'struct Box { text:Str } async fn churn()->Int { var i=0; let t=dictionary(); '+
        'while i<150000 { put(t,"k",concat("v",digits(i))); i+=1; } return i; } '+
        'async fn main() { let t=dictionary(); pushText(t,concat("tea","42")); let a=finish(t); '+
        'let xs=[Box(concat("café",digits(9)))]; let job=churn(); let n=await job; '+
        'pushText(t,a); print(n); print(xs[0].text); print(finish(t)); }');
    assert.equal(run("run","churn.gran"),"150000\ncafé9\ntea42tea42");

    // Reuse the production stream test including EOF, stale handles,
    // overlong lines, invalid bytes and an exact binary copy.
    const services=readFileSync(join(root,"tests/services.gran"),"utf8");
    src("streams.gran",services.slice(0,services.indexOf("fn storage"))+
        services.slice(services.indexOf("fn stream()"),services.indexOf("fn asyncTest"))+
        'fn main(){match stream(){Ok(v)=>{print(v);},Err(e)=>{fail(e);}}}');
    src("lines.txt","a".repeat(65536)+"\n"+"b".repeat(65536));
    src("source.bin",Buffer.from(Array.from({length:262155},(_,i)=>i%256)));
    assert.equal(run("run","streams.gran"),"true");
    same(path("source.bin"),path("copy.bin"));

    const catalog=join(root,"examples/prices.csv");
    const output=path("Café price"+ext);
    run("build",join(root,"examples/pricebook.gran"),"--embed","catalog",catalog,"-o",output);
    run("build","--fullstack",join(root,"examples/pressroom"),"-o","pressroom"+ext);
    const other=win?"--linux-x64":"--windows-x64";
    run("build",other,join(root,"examples/hello_world.gran"),"-o","cross.bin");
    assert.equal(readFileSync(path("cross.bin")).subarray(0,2).toString("hex"),win?"7f45":"4d5a");
    const args=spawnSync(driver,["check","private.gran","--freestanding","--js"],options);
    assert.equal(args.status,1);
    assert.match(args.stderr,/requires the hosted compiler|needs a native/);
    rmSync(driver);
    rmSync(path("copy"+ext));
    assert.equal(execFileSync(output,["coffee","2"],options).trim(),"Café blend  $8.10");
    console.log("Standalone isolation, task roots, streams, database transactions, parallel workers and detached apps passed");
} finally { rmSync(temp,{recursive:true,force:true}); }
