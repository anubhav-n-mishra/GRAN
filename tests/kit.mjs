// Exercise a trusted checkout's verifier against disposable copies.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {cpSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {sourceFiles,sourceText} from "../scripts/kit-files.mjs";

const source=resolve(process.argv[2]);
const temp=mkdtempSync(join(tmpdir(),"gran integrity "));
const kit=join(temp,"kit");
const args=[fileURLToPath(new URL("../scripts/verify-kit.mjs",import.meta.url)),kit,"--integrity-only"];
function reject(pattern) {
    const p=spawnSync(process.execPath,args,{encoding:"utf8",timeout:30000});
    assert.equal(p.status,1,p.stderr);
    assert.match(p.stderr,pattern);
}
try {
    cpSync(source,kit,{recursive:true});
    for (const file of sourceFiles) {
        const full=join(kit,file);
        assert.ok(readFileSync(full).equals(Buffer.from(sourceText(full))),"unexpected line endings in "+file);
    }
    execFileSync(process.execPath,args,{timeout:30000});
    const manifest=join(kit,"kit.json");
    const original=readFileSync(manifest);
    const changed=JSON.parse(original);
    if (changed.platform) {
        // A bundle made after a source change can have accurate file hashes
        // and still contain a stale host compiled before that change.
        const name="selfhost/runtime.c",file=join(kit,name);
        const before=readFileSync(file),hash=changed.sha256[name];
        writeFileSync(file,"// newer source");
        changed.sha256[name]=createHash("sha256").update(readFileSync(file)).digest("hex");
        writeFileSync(manifest,JSON.stringify(changed));
        reject(/stale runtime/);
        writeFileSync(file,before);
        changed.sha256[name]=hash;
    }
    delete changed.sha256["tests/tools.cjs"];
    writeFileSync(manifest,JSON.stringify(changed));
    reject(/incomplete or unexpected manifest/);
    writeFileSync(manifest,original);
    const extra=join(kit,"package.json");
    writeFileSync(extra,"{}");
    reject(/unexpected kit contents/);
    rmSync(extra);
    const file=join(kit,"scripts/bootstrap.mjs");
    writeFileSync(file,"// modified");
    reject(/checksum mismatch: scripts\/bootstrap.mjs/);
    rmSync(file);
    reject(/unexpected kit contents/);
    if (process.platform!=="win32") {
        symlinkSync(join(source,"scripts/bootstrap.mjs"),file);
        reject(/unexpected link or special file/);
    }
    console.log("Kit inventory, omissions, checksum and file type checks passed");
} finally {
    rmSync(temp,{recursive:true,force:true});
}
