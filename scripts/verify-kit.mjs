// Verify the source manifest before bootstrapping a trusted unpacked kit.
import {createHash} from "node:crypto";
import {readFileSync,existsSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const root=resolve(process.argv[2]||"dist/GRAN-portable");
const manifest=JSON.parse(readFileSync(join(root,"kit.json"),"utf8"));
assert.equal(manifest.format,1);
assert.equal(manifest.channel,"experimental");
for (const required of ["selfhost/compiler.gran","selfhost/elf.gran","selfhost/seed.cjs",
    "selfhost/cli.cjs","scripts/bootstrap.mjs","LICENSE","NOTICE","Relay.html"])
    assert.ok(Object.hasOwn(manifest.sha256,required),required);
for (const [file,expected] of Object.entries(manifest.sha256)) {
    assert.match(file,/^[\w.-]+(?:\/[\w.-]+)*$/);
    assert.ok(!file.split("/").includes(".."));
    assert.equal(createHash("sha256").update(readFileSync(join(root,file))).digest("hex"),expected,file);
}
for (const file of ["Cargo.toml","Cargo.lock","compiler","target/release/gran"])
    assert.ok(!existsSync(join(root,file)),file);
const env={...process.env,GRAN_HOME:root};
delete env.GRAN_DRIVER;
function run(args,status=0) {
    const r=spawnSync(process.execPath,args,{cwd:root,env,encoding:"utf8",timeout:120000});
    if (r.error) throw r.error;
    assert.equal(r.status,status,r.stderr);
    return r.stdout;
}
run(["scripts/bootstrap.mjs","--js-only"]);
for (const suite of ["evolution","projects","tools"]) run(["tests/"+suite+".cjs","--js-only"]);
const temp=mkdtempSync(join(tmpdir(),"gran migration "));
try {
    if (manifest.platform) {
        const win=process.platform==="win32";
        const target=win?"windows-x64":"linux-x64";
        assert.equal(manifest.platform,target);
        const exe=win?"gran.exe":"gran";
        assert.ok(Object.hasOwn(manifest.sha256,exe));
        assert.ok(Object.hasOwn(manifest.sha256,"target/portable/"+target+".grt"));
        const bare={PATH:join(temp,"no-tools")};
        if (win) Object.assign(bare,{SystemRoot:process.env.SystemRoot,TEMP:temp,TMP:temp});
        function execute(bin,...args) {
            const result=spawnSync(bin,args,{cwd:temp,env:bare,encoding:"utf8",timeout:120000});
            if (result.error) throw result.error;
            assert.equal(result.status,0,result.stderr);
            return result.stdout.trim();
        }
        const native=join(root,exe);
        const app=join(temp,win?"app.exe":"app");
        execute(native,"build","--native",join(root,"tests/independent.gran"),"-o",app);
        assert.equal(execute(app),"direct checks passed");
        assert.match(execute(native,"run",join(root,"examples/portable_data.gran")),/tea, green/);
        const rebuilt=join(temp,exe);
        execute(native,"build",join(root,"selfhost/compiler.gran"),"-o",rebuilt);
        assert.equal(createHash("sha256").update(readFileSync(rebuilt)).digest("hex"),manifest.sha256[exe]);
        console.log("Unpacked",target,"rebuilt itself outside the kit with an empty tool PATH");
    }
    const bad=join(temp,"legacy.gran");
    const old="class Legacy {}";
    writeFileSync(bad,old);
    const audit=JSON.parse(run(["selfhost/cli.cjs","migrate","examples/core.gran",bad],1));
    assert.deepEqual(audit.results.map(item=>item.ok),[true,false]);
    assert.equal(readFileSync(bad,"utf8"),old);
    for (const demo of ["desktop","redis","tasks","live"])
        run(["selfhost/cli.cjs","check","examples/portable_"+demo+".gran"]);
} finally { rmSync(temp,{recursive:true,force:true}); }
console.log("Verified",Object.keys(manifest.sha256).length,"kit files, compiler reproduction, tools, programs and migration checks");
