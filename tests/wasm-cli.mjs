// Shared by the portable launcher and each isolated, rebuilt native kit.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {existsSync,writeFileSync} from "node:fs";
import {join} from "node:path";

export function checkWasmCLI([exe,...prefix],options,dir,gcd) {
    const diagnostic="gran run --wasm is unsupported. Use gran build --wasm or the worker host in wasm/index.mjs";
    const dest=join(dir,"rejected.wasm");
    function reject(args,message) {
        const r=spawnSync(exe,[...prefix,...args],{...options,encoding:"utf8",timeout:10000});
        if (r.error) throw r.error;
        assert.equal(r.status,1,args.join(" "));
        assert.equal(r.stdout,"");
        const first=r.stderr.split(/\r?\n/)[0];
        if (message instanceof RegExp) assert.match(first,message);
        else assert.equal(first,message);
        assert.equal(existsSync(dest),false);
    }
    reject(["run","--wasm",gcd],diagnostic);
    reject(["run",gcd,"--wasm","--js"],diagnostic);
    reject(["run","--wasm",join(dir,"missing.gran")],diagnostic);
    for (const flags of [["--wasm","--js"],["--native","--wasm"]])
        reject(["build",...flags,gcd,"-o",dest],"--wasm cannot be combined with another target");
    for (const flag of ["--freestanding","--standalone"])
        reject(["build","--wasm",flag,gcd,"-o",dest],"--freestanding needs a native desktop target");
    reject(["build","--wasm","--fullstack",gcd,"-o",dest],"wasm needs a single source file");
    reject(["build","--wasm","--embed","fixture",gcd,gcd,"-o",dest],"incompatible --embed target");
    reject(["build","--wasm","--css",gcd,gcd,"-o",dest],"--css needs --web");
    reject(["debug","--wasm",gcd],/^(debug uses JS|this target requires the hosted compiler)$/);
    const bad=join(dir,"unsupported.gran");
    writeFileSync(bad,"struct Bad { xs: List<UInt> } fn main() {}");
    reject(["build","--wasm",bad,"-o",dest],/unsupported wasm type UInt/);
}
