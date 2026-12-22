// Verify the source manifest before bootstrapping a trusted unpacked kit.
import {kitFiles,version} from "./kit-files.mjs";
import {verifyRuntime} from "./runtime-record.mjs";
import {createHash} from "node:crypto";
import {readFileSync,lstatSync,readdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const args=process.argv.slice(2);
const root=resolve(args.find(arg=>!arg.startsWith("--"))||"dist/GRAN-portable");
// Do not follow symlinks or allow unlisted files (including module overrides).
// This compares with the trusted verifier's inventory. Authenticate the
// download separately before executing anything from inside a kit.
function inventory(dir, prefix="") {
    const files=[];
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
        const name=prefix+entry.name;
        if (entry.isDirectory()) files.push(...inventory(join(dir,entry.name), name+"/"));
        else {
            assert.ok(entry.isFile(),"unexpected link or special file: "+name);
            files.push(name);
        }
    }
    return files;
}
assert.ok(lstatSync(root).isDirectory(),"expected a real kit directory");
const actual=inventory(root).sort();
assert.ok(actual.includes("kit.json"),"missing kit manifest");
const manifest=JSON.parse(readFileSync(join(root,"kit.json"),"utf8"));
assert.equal(manifest.format,1);
assert.equal(manifest.channel,"beta");
assert.equal(manifest.version,version);
const expected=kitFiles(manifest.platform);
assert.deepEqual(actual,[...expected,"kit.json"].sort(),"unexpected kit contents");
assert.deepEqual(Object.keys(manifest.sha256).sort(),expected,"incomplete or unexpected manifest");
for (const file of expected) {
    const digest=createHash("sha256").update(readFileSync(join(root,file))).digest("hex");
    assert.equal(digest,manifest.sha256[file],"checksum mismatch: "+file);
}
if (manifest.platform) verifyRuntime(root,manifest.platform);
if (args.includes("--integrity-only")) {
    console.log("Verified inventory and checksums for",expected.length,"kit files");
    process.exit(0);
}
const env={...process.env,GRAN_HOME:root};
delete env.GRAN_DRIVER;
function run(args,status=0) {
    const r=spawnSync(process.execPath,args,{cwd:root,env,encoding:"utf8",timeout:120000});
    if (r.error) throw r.error;
    assert.equal(r.status,status,r.stderr);
    return r.stdout;
}
const banner="GRAN self-hosted "+version;
assert.equal(run(["selfhost/cli.cjs","--version"]).trim(),banner);
run(["scripts/bootstrap.mjs","--js-only","--verify-only"]);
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
        assert.equal(execute(native,"--version"),banner);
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
