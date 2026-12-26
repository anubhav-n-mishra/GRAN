const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");
const root = resolve(__dirname,"..");
const dir = mkdtempSync(join(tmpdir(),"GRAN case "));
const program = join(dir,"case.gran");
const js = [process.execPath,join(root,"target/portable/gran.cjs")];
const ext = process.platform === "win32" ? ".exe" : "";
const bare=process.env.GRAN_BARE_DRIVER;
const drivers = bare ? [[bare]] : [js];
const direct=process.argv.includes("--direct");
const targetMode=direct?(ext?"--windows-x64":"--linux-x64"):"--native";
if (!bare && !process.argv.includes("--js-only")) drivers.push([join(root,(direct?"target/portable/gran-x64":"target/portable/gran")+ext)]);
function run([cmd, ...args], expectedError) {
    const child = spawnSync(cmd, args, {
        encoding:"utf8", timeout:20000, cwd:dir, env:{...process.env,GRAN_HOME:root}
    });
    if (child.error) throw child.error;
    if (expectedError) {
        assert.equal(child.status,1, JSON.stringify(args));
        assert.match(child.stderr,expectedError);
        assert.equal(child.stdout,"");
    } else assert.equal(child.status,0,child.stderr);
    return child.stdout.replaceAll("\r\n","\n");
}
let next = 0;
function check(source, output, trap) {
    writeFileSync(program, source);
    // Cross each compiler driver with each supported output. A checked
    // program can still be invalid C even when its JS version runs correctly.
    for (const driver of drivers) {
        run([...driver,"check",program]);
        for (const target of bare ? ["--native"] : drivers.length === 1 ? ["--js"] : ["--js",targetMode]) {
            const isJS = target === "--js";
            const binary = join(dir, ++next+(isJS?".cjs":ext));
            run([...driver,"build",target,program,"-o",binary]);
            assert.equal(run(isJS ? [process.execPath,binary] : [binary],trap),output);
        }
    }
}

try {
    // A valid scalar can span the host's 8192-byte read boundary.
    for (const driver of drivers) {
        writeFileSync(program,"//"+"x".repeat(8189)+"🍵\nprint(42);");
        run([...driver,"check",program]);
        for (const invalid of [[255],[192,175],[237,160,128],[240,159],[244,144,128,128]]) {
            writeFileSync(program,Buffer.from([47,47,32,...invalid]));
            run([...driver,"check",program],/utf-8/i);
        }
    }
    check('print("Hello, 世界");', "Hello, 世界\n");
    check(readFileSync(join(root,"examples/core.gran"),"utf8"), "1\n2\n6\n24\n120\n720\n");
    check(readFileSync(join(root,"examples/core_native.gran"),"utf8"),"Doubled total\n34\n4\n3\n255\n");
    const example = name => readFileSync(join(root,"examples",name+".gran"),"utf8");
    check(example("core_trace"),"14\n");
    check(example("portable_std"),"café / tea\n1\n3\n12\n2\n");
    check(example("portable_data"),'item,price\n"tea, green",2.50\ncoffee,3\n');
    check(example("portable_files"),"Pass a CSV path to count records\n");
    check(example("portable_http"),"Pass an HTTP or HTTPS URL\n");
    check(example("core_shapes"),"10\n1.75\ndone\n");
    check(readFileSync(join(root,"tests","memory.gran"),"utf8"),
        "kept52047\nold1\nnew2\nold1\nold1old1\n401\n1\n8\n9\n511\nitem42\n42\nstored42\nerror-3\n3210\n2\n");
    writeFileSync(join(dir,"core_rates.gran"),example("core_rates"));
    check(example("core_results"),"25\nunder half\ncount must be nonzero\n");
    check("fn id<T>(v:T)->T {return v;} fn main(){print(id(2.5e1f32)); print(id(false));}", "25\nfalse\n");
    writeFileSync(join(dir,"stats.gran"),'fn mul(a: Int, b: Int) -> Int { return a * b; }');
    check('mod stats; fn main(){print(stats::mul(-3, 8));}',"-24\n");
    check('fn main(){let n=4; if true {let n=5;print(n);} print(n); print(18446744073709551615u); print(-11%3);}',"5\n4\n18446744073709551615\n-2\n");
    check('fn main(){print(false && 1/0==0); print(true || 1/0==0); print("??/"); print(cut("☕!",0,3));}',"false\ntrue\n??/\n☕\n");
    check('fn step(t:Table,n:Str)->Str{pushText(t,n);return finish(t);} fn main(){let t=dictionary(); print(concat(step(t,"a"),step(t,"b")));}',"aab\n");
    check('fn main(){match "red" {"green"=>{print(1);}, _=>{print(2);}}}',"2\n");
    check('struct Box {item:Result<Int,String>} fn make()->Result<Int,String>{return Ok(7);} fn main(){let b=Box(make());match b.item{Ok(n)=>{print(n);},Err(e)=>{print(e);}}}',"7\n");
    check('struct Item {n:Int} struct Packet {x:Result<Item,String>, y:Result<Item,String>} '+
        'fn wrap(x:Int)->Result<Item,String>{return Ok(Item(x));} '+
        'fn main(){let p=Packet(wrap(8),wrap(9));match p.y{Ok(v)=>{print(v.n);},Err(e)=>{print(e);}}}',"9\n");
    check('interface Copyable {fn copy(self:Self)->Self;} struct X {i:Int} '+
        'impl Copyable for X {fn copy(self:X)->X{return self;}} fn main(){print(X(3).copy().i);}',"3\n");
    check('interface Pair {fn join(self:Self,other:Self)->Self;fn value(self:Self)->Int;} '+
        'struct N {v:Int} impl Pair for N {fn value(self:N)->Int{return self.v;} '+
        'fn join(self:N,other:N)->N{return N(self.v+other.v);}} '+
        'fn main(){print(N(3).join(N(4)).value());}',"7\n");
    check('fn result()->Result<Int,String>{return Ok(1);} fn main(){let xs:List<Int>=[1,2]; '+
        'let r:Result<Int,String>=result();print(len(xs));print(xs[1]>=xs[0]);}',"2\ntrue\n");
    check('fn first<T>(v:T)->T {let n:List<Int>=[1];let x:T=v;return x;} '+
        'fn main(){print(first(5));print(first("two"));}',"5\ntwo\n");
    check('fn unused<T>(v:T)->T{return v.someMethod();} fn main(){print(1);}',"1\n");
    check('fn neg<T>(v:T)->F64{return -v;} fn main(){print(neg(2.5));}',"-2.5\n");
    check('fn main(){print(3.4028234663852886e38f32);print(1.7976931348623157e308);'+
        'print(1.401298464324817e-45f32);print(5e-324);print(1.0/0.0);}',
        "3.40282347e38\n1.7976931348623157e308\n1.40129846e-45\n4.9406564584124654e-324\ninf\n");
    check("print(-0.0);print(-0.0f32);print(-1e-500);print(-1e-60f32);","-0\n-0\n-0\n-0\n");
    check('fn result()->Result<Int,String>{return Err("bad");} fn main(){let xs:List<Int> = [1]; '+
        'let r:Result<Int,String> = result();match r{Ok(n)=>{print(n);},Err(e)=>{print(e);}}}',"bad\n");
    check("print(255u8+1u8);","",/unsigned overflow/);
    check("print(9223372036854775807+1);","",/Int overflow/);
    check("print(1/0);","",/division by zero/);
    check("print([1,2][-1]);","",/index out of bounds/);
    check("let xs=append([],1);let longer=append(xs,2);print(xs[1]);","",/index out of bounds/);
    for(const driver of drivers) {
        const dest = join(dir, "last-good.cjs");
        writeFileSync(dest,"previous");
        for (const [source,err] of [
            ["fn main(){\nprint(missing);}", /case.gran:2:7: unknown variable/],
            ["print(missing);", /case.gran:1:7: unknown variable/],
            ["fn main(){print(missing);}", /case.gran:1:17: unknown variable/],
            ['print("é"); print(missing);', /case.gran:1:20: unknown variable/],
            ['fn f(x:Int){} fn main(){f("hi");}', /case.gran:1:25: expected \(Int\), got \(Str\)/],
            ['fn main(){print(1e400);}', /case.gran:1:17: overflowing F64/],
            ['print(1.7976931348623159e308);', /overflowing F64/],
            ['print(3.4028236e38f32);', /overflowing F32/],
            ['print(1e40f32);', /overflowing F32/],
            ['fn main(){match 1.25 {1.25=>{},_=>{}}}', /floating-point patterns/],
            ['fn bad<T>(x:T)->T { let = ; } fn main(){print(42);}', /expected identifier/],
            ['fn bad<T>(x:T)->T {let n:Bool=1;return x;} fn main(){}', /expected Bool, got Int/],
            ['fn bad<T>(x:T)->T {let n=1+false;return x;} fn main(){}', /expected Int, got Bool/],
            ['fn bad<T>(x:T)->T {return x+1;} fn main(){print(bad(1));print(bad(false));}', /expected Bool, got Int/],
            ['interface A {fn f(self:Self)->Int;} struct X {i:Int} '+
                'impl A for X {} fn main(){}', /wrong method count/],
            ['interface A {fn f(self:Self)->Int;} struct X {i:Int} '+
                'impl A for X {fn f(self:X)->Int{return 1;} fn extra(self:X){}} fn main(){}', /wrong method count/],
            ['interface A {fn f(self:Self)->Int;} struct X {i:Int} '+
                'impl A for X {fn f(self:X)->Int{return 1;} fn f(self:X)->Int{return 2;}} fn main(){}', /duplicate function/],
            ['interface A {fn f(self:Self)->Int;} struct X {i:Int} '+
                'impl A for X {fn f(self:X,n:Int)->Int{return n;}} fn main(){}', /wrong parameter count/],
            ['interface A {fn f(self:Self)->Int;} struct X {i:Int} '+
                'impl A for X {fn f(self:X)->Int{return 0;}} impl A for X {} fn main(){}', /duplicate interface implementation/],
            ['fn bad<T>(x:T)->T {return x + ;} fn main(){}', /expected identifier/],
            ['fn bad<T>(x:T)->T {return x.bad(;} fn main(){}', /expected identifier/],
            ['interface A { fn foo(self:Self)->Int; } struct X {i:Int} '+
                'mod X {fn foo(self:X)->Int{return 1;}} impl A for X {fn wrong(self:X)->Int{return 2;}} fn main(){}',
                /missing interface method X::foo/],
            ['interface A {fn copy(self:Self)->Self;} struct X {i:Int} struct Y {i:Int} '+
                'impl A for X {fn copy(self:X)->Y{return Y(0);}} fn main(){}', /expected X, got Y/],
            ['interface A {fn add(self:Self,n:Self)->Int;} struct X {i:Int} '+
                'impl A for X {fn add(self:X,n:Int)->Int{return n;}} fn main(){}', /expected X, got Int/],
            ["fn main(){let n=1; n=2;}", /immutable/],
            ["fn main(){let n:Bool=1;}", /expected Bool/],
            ["fn main(){print(1 + true);}", /expected Int/],
            ["fn main(){print(9223372036854775808);}", /out-of-range/],
            ['fn main(){print("oops);}', /unterminated/],
            ["fn main(){let x=1;let x=2;}", /duplicate binding/],
            ["fn x()->Int{if true{return 1;}} fn main(){}", /missing return/],
            ["fn main(){match true {true=>{}}}",/non-exhaustive/],
            ["fn main(){let x=12?;}", /needs a Result/],
            ["fn main(){print(3.5%2.0);}", /floating remainder/],
            ["interface Shape {fn size(self:Self)->Int;} fn f<T:Shape>(v:T)->Int{return v.size();} fn main(){print(f(1));}", /does not implement/],
            ["fn main(){ui::text(\"x\");}",/unknown function/],
            ["fn main(){print(1);", /end of file/],
        ]) {
            writeFileSync(program,source);
            run([...driver,"check",program],err);
            run([...driver,"build",program,"-o",dest],err);
            assert.equal(readFileSync(dest,"utf8"),"previous");
        }
        writeFileSync(join(dir,"broken.gran"),"fn go(){\n  print(missing);\n}");
        writeFileSync(program,"mod broken;fn main(){broken::go();}");
        run([...driver,"check",program],/broken.gran:2:9: unknown variable/);
        writeFileSync(program,"fn main(){}");
        run([...driver,"build",program,"-o",dest],/exists|cannot create/i);
        assert.equal(readFileSync(dest,"utf8"),"previous");
    }
    for(const [file,css] of [["relay/main","relay/style"],["core_daymark","core_daymark"]]) {
        const results = drivers.map(driver=>{
            const html = join(dir,++next+".html");
            run([...driver,"build","--web",join(root,"examples",file+".gran"),"--css",join(root,"examples",css+".css"),"-o",html]);
            const text = readFileSync(html,"utf8");
            assert.equal(text.split("</script>").length,2);
            return text;
        });
        assert.equal(results[0],results.at(-1));
    }
    console.log("Passed portable compiler checks for",drivers.length,"driver(s)");
} finally { rmSync(dir,{recursive:true,force:true}); }
