import {checkWasmCLI} from "./wasm-cli.mjs";
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {solve} from "../wasm/index.mjs";
import {compile,run} from "../wasm/runtime.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const dir=mkdtempSync(join(tmpdir(),"gran-wasm-test-"));
const node=(...args)=>execFileSync(process.execPath,args,{cwd:root,encoding:"utf8",timeout:30000});
const source=join(dir,"solution.gran");
const cli="selfhost/cli.cjs";
try {
    node("scripts/wasm.mjs",dir);
    const artifact=readFileSync(join(dir,"compiler.wasm"));
    node("scripts/wasm.mjs",dir);
    assert.deepEqual(artifact,readFileSync(join(dir,"compiler.wasm")));
    const compiler=await WebAssembly.compile(artifact);
    const gcd=readFileSync(join(root,"examples/wasm.gran"),"utf8");
    checkWasmCLI([process.execPath,cli],{cwd:root},dir,join(root,"examples/wasm.gran"));
    const cases=[
        [gcd,"42\n"],
        ['print(true || 1/0==0); print(false && 1/0==0); print(!false);',"true\nfalse\ntrue\n"],
        ['print(-17 / 3); print(-17 % 3); print(9223372036854775807);',"-5\n-2\n9223372036854775807\n"],
        ['let t=dictionary(); put(t,"a","π"); print(lookup(t,"a")); print(bytes("π")); print("π"!="x");',"π\n2\ntrue\n"],
        ['struct Point { x: Int, y: Int } fn main() { let p=Point(6,7); print(p.x*p.y); }',"42\n"],
        ['fn id<T>(x:T) -> T { return x; } fn main(){ print(id(42)); }',"42\n"],
        ['var x=5; while x>0 { if x==3 { print(x); } else if x<=2 { print(-x); } x-=1; }',"3\n-2\n-1\n"],
        ['print(number(argument(1))+1);',"42\n",["41"]],
        ['var n=0; '+ 'n+=1; '.repeat(80)+'print(n);',"80\n"]
    ];
    let n=0;
    for (const [program,expected,args=[]] of cases) {
        const dest=join(dir,(n++)+".wasm");
        writeFileSync(source,program);
        node(cli,"build","--wasm",source,"-o",dest);
        const bytes=compile(compiler,program);
        assert.deepEqual(Buffer.from(bytes),readFileSync(dest));
        const module=await WebAssembly.compile(bytes);
        for (const item of WebAssembly.Module.imports(module)) {
            assert.equal(item.module,"gran");
            assert.equal(item.kind,"function");
        }
        assert.equal(run(module,args),expected);
        if (!args.length) assert.equal(node(cli,"run","--js",source).replaceAll("\r\n","\n"),expected);
    }
    for (const [program,pattern] of [
        ["let a=1; a=2;",/immutable/],["print(true+1);",/expected/],
        ['print(readText("file"));',/unsupported wasm operation/],
        ['print(hostKind("."));',/unsupported wasm operation/],
        ["mod forbidden; fn main() {}",/inline modules/],
        ["print(1.5);",/unsupported wasm operation/],
        ["print(1u);",/unsupported wasm type/],
        ["struct Bad { n: UInt } fn main() {}",/unsupported wasm type UInt/],
        ...["Option<Int>","Result<Int, Str>","List<F32>","Byte","Float","Task<Int>","IntFn"].map(
            type=>[`fn unused(x: ${type}) {} fn main() {}`,/unsupported wasm type/]),
        ['async fn main() {}',/async/]
    ]) {
        assert.throws(()=>compile(compiler,program),pattern);
        writeFileSync(source,program);
        const r=spawnSync(process.execPath,[cli,"check","--wasm",source],{cwd:root,encoding:"utf8",timeout:5000});
        assert.equal(r.status,1);
        assert.match(r.stderr,pattern);
    }
    for (const expr of ["9223372036854775807+1","-9223372036854775807-2","3037000500*3037000500",
        "-(-9223372036854775807-1)","(-9223372036854775807-1) % -1","1/0","[1][1]"]) {
        await assert.rejects(solve(compiler,"print("+expr+");"),/unreachable|zero|overflow|bounds|unrepresentable/);
    }
    await assert.rejects(solve(compiler,"while true {}" ,{timeout:250}),/timeout/);
    await assert.rejects(solve(compiler,'while true { print("0123456789"); }'),/output budget/);
    await assert.rejects(solve(compiler,'var s="x"; while true { s=concat(s,s); }'),/aggregate budget/);
    await assert.rejects(solve(compiler," ".repeat(65537)),/oversized/);
    assert.equal((await solve(compiler,gcd)).stdout,"42\n");
    console.log("WASM compiler reproducible,",artifact.length,"bytes,",n,"differential cases and negative tests passed");
} finally { rmSync(dir,{recursive:true,force:true}); }
