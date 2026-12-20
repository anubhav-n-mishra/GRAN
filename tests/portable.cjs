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
const drivers = [js];
if (!process.argv.includes("--js-only")) drivers.push([join(root,"target/portable/gran"+ext)]);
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
    for (const driver of drivers) {
        const binary = driver === js ? join(dir, ++next+".cjs") : join(dir, ++next+ext);
        run([...driver,"build",driver === js ? "--js" : "--native",program,"-o",binary]);
        assert.equal(run(driver === js ? [process.execPath,binary] : [binary],trap),output);
    }
}

try {
    check('print("Hello, 世界");', "Hello, 世界\n");
    check(readFileSync(join(root,"examples/core.gran"),"utf8"), "1\n2\n6\n24\n120\n720\n");
    check(readFileSync(join(root,"examples/core_native.gran"),"utf8"),"Doubled total\n34\n4\n3\n255\n");
    const example = name => readFileSync(join(root,"examples",name+".gran"),"utf8");
    check(example("core_trace"),"14\n");
    check(example("core_shapes"),"10\n1.75\ndone\n");
    writeFileSync(join(dir,"core_rates.gran"),example("core_rates"));
    check(example("core_results"),"25\nunder half\ncount must be nonzero\n");
    check("fn id<T>(v:T)->T {return v;} fn main(){print(id(2.5e1f32)); print(id(false));}", "25\nfalse\n");
    writeFileSync(join(dir,"stats.gran"),'fn mul(a: Int, b: Int) -> Int { return a * b; }');
    check('mod stats; fn main(){print(stats::mul(-3, 8));}',"-24\n");
    check('fn main(){let n=4; if true {let n=5;print(n);} print(n); print(18446744073709551615u); print(-11%3);}',"5\n4\n18446744073709551615\n-2\n");
    check('fn main(){print(false && 1/0==0); print(true || 1/0==0); print("??/"); print(cut("☕!",0,3));}',"false\ntrue\n??/\n☕\n");
    check('fn step(t:Table,n:Str)->Str{pushText(t,n);return finish(t);} fn main(){let t=dictionary(); print(concat(step(t,"a"),step(t,"b")));}',"aab\n");
    check('fn main(){match "red" {"green"=>{print(1);}, _=>{print(2);}}}',"2\n");
    check("print(255u8+1u8);","",/unsigned overflow/);
    check("print(9223372036854775807+1);","",/Int overflow/);
    check("print(1/0);","",/division by zero/);
    check("print([1,2][-1]);","",/index out of bounds/);
    for(const driver of drivers) {
        const dest = join(dir, "last-good.cjs");
        writeFileSync(dest,"previous");
        for (const [source,err] of [
            ["fn main(){\nprint(missing);}", /case.gran:2:\d+: unknown variable/],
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
            run([...driver,"build",program,"-o",dest],err);
            assert.equal(readFileSync(dest,"utf8"),"previous");
        }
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
