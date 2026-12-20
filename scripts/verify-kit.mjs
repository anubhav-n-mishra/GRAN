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
