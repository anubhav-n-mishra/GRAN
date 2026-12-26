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
    // Check the constant-divisor paths against an independent signed oracle.
    const divisors=[2,3,4,5,7,10,13,17,31,63,64,127,257,1000,65537,1234567891,2147483646,2147483647];
    const values=[-9223372036854775808n,-9223372036854775807n,-4294967296n,-64n,-1n,0n,1n,64n,9223372036854775807n];
    const literals=values.map(x=>x===values[0]?"(-9223372036854775807-1)":String(x));
    src("signed.gran",`fn report(x:Int){`+divisors.map(d=>"print(x%"+d+");").join("")+
        "} fn main(){"+literals.map(x=>"report("+x+");").join("")+"}");
    assert.equal(run("run","signed.gran"),values.flatMap(x=>divisors.map(d=>x%BigInt(d))).join("\n"));
    src("checked.gran","fn twice(x:Int)->Int{return x*2;} fn main(){print(twice(9223372036854775807));}");
    assert.throws(()=>run("run","checked.gran"),/Int overflow/);
    // A recursive frame larger than a page must grow past initial commitment.
    src("frames.gran","fn depth(n:Int)->Int{var a=1;var b=2;var c=3;var d=4;"+
        Array.from({length:600},(_,i)=>"let v"+i+"=n;").join("")+
        "if n==0{return 0;} let r=depth(n-1);return r+a+b+c+d+v599;} fn main(){print(depth(32));}");
    assert.equal(run("run","frames.gran"),"848");
    const input=Array.from({length:513},(_,i)=>(i*103)%47-23);
    src("sorted.gran","fn main(){let xs=["+input.join(",")+"]; let ys=lists::sorted(xs);"+
        "var i=0;while i<len(ys){print(ys[i]);i+=1;} print(xs[0]);print(xs[1]);}");
    assert.equal(run("run","sorted.gran"),[...input.slice().sort((a,b)=>a-b),...input.slice(0,2)].join("\n"));
    // Large stable integer sort exercises signed byte ordering, duplicate
    // keys, skipped digits, immutable prefixes and large block reuse.
    src("large.gran",`fn main(){
        var xs:List<Int>=[9223372036854775807,-9223372036854775807-1];
        var i=0;
        while i<80000 {xs=append(xs,(i*103)%4099-2049);i+=1;}
        let alias=xs;
        var round=0;
        while round<6 {
            let ys=lists::sorted(xs);
            if ys[0]!= -9223372036854775807-1 || ys[80001]!=9223372036854775807 {fail("limits");}
            i=1;
            while i<len(ys) {if ys[i]<ys[i-1]{fail("order");} i+=1;}
            round+=1;
        }
        print(alias[0]); print(alias[2]); print(len(alias));
    }`);
    assert.equal(run("run","large.gran"),"9223372036854775807\n-2049\n80002");
    src("bounds.gran",`fn scan(s:Str){var i= -1;while i<bytes(s){
        print(byteAt(s,i));print(byteAt(s,bytes(s)));i+=1;}}
        fn main(){scan("ab");scan(concat("a","b"));var t="xyz";var i=0;
        while i<bytes(t){print(byteAt(t,i));t="";i+=1;}}`);
    assert.equal(run("run","bounds.gran"),[...Array(2).fill([-1,-1,97,-1,98,-1]).flat(),120].join("\n"));

    // The ASCII fast path must fall back on any zero or high bit, even
    // across SIMD, file-chunk and heap size-class boundaries.
    src("text.gran",`fn main(){match files::read("input.txt"){
        Ok(s)=>{print(bytes(s));},Err(e)=>{print("invalid");}}}`);
    const reader=path("text"+ext);
    run("build","text.gran","-o",reader);
    for(const n of [0,15,16,31,16383,65537,131071]) {
        for(const [tail,expected] of [[Buffer.from("é😀"),String(n+6)],
            [Buffer.from([0,65]),"invalid"],[Buffer.from([0xf0,0x90]),"invalid"]]) {
            src("input.txt",Buffer.concat([Buffer.alloc(n,65),tail]));
            assert.equal(execFileSync(reader,[],options).trim(),expected);
        }
    }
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
