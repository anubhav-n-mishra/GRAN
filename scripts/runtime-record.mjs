// Local build provenance. Store digests and versions, never local paths.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {sourceText} from "./kit-files.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const hash=file=>createHash("sha256").update(readFileSync(file)).digest("hex");
const descriptor=platform=>"target/portable/"+platform+".grt";
function inputs(dir,platform) {
    const entry="selfhost/machine.c";
    const includes=readFileSync(join(dir,entry),"utf8").matchAll(/^#include "(\w+\.c)"/gm);
    const scripts=platform==="windows-x64"?["scripts/windows-host.mjs"]:
        ["scripts/native-host.sh","scripts/prepare-runtime.mjs"];
    const files=[entry,...Array.from(includes,m=>"selfhost/"+m[1]),...scripts];
    const sources=Object.fromEntries(files.map(file=>[
        file,createHash("sha256").update(sourceText(join(dir,file))).digest("hex")
    ]));
    const runtime=descriptor(platform);
    return {...sources,[runtime]:hash(join(dir,runtime))};
}
export function recordRuntime(platform,cc,sqlite) {
    const tool=(...args)=>execFileSync(cc,args,{encoding:"utf8"}).trim();
    const libraries=platform==="windows-x64"?["libmingw32.a","libmingwex.a","libgcc.a"]:
        ["libc.a","libm.a","libgcc.a"];
    const linked={};
    for (const name of libraries) {
        const file=tool("-print-file-name="+name);
        if (file!==name) linked[name]=hash(file);
    }
    if (sqlite) linked.sqlite=hash(sqlite);
    const record={format:1,platform,compiler:tool("--version").split(/\r?\n/)[0],
        target:tool("-dumpmachine"),node:process.version,
        sqlite:sqlite?"static":platform==="windows-x64"?"system":"omitted",
        toolchainInputs:linked,sha256:inputs(root,platform)};
    writeFileSync(join(root,descriptor(platform)+".json"),JSON.stringify(record,null,2)+"\n");
}
export function verifyRuntime(dir,platform) {
    const record=JSON.parse(readFileSync(join(dir,descriptor(platform)+".json"),"utf8"));
    assert.equal(record.format,1);
    assert.equal(record.platform,platform);
    assert.deepEqual(record.sha256,inputs(dir,platform),"stale runtime, rebuild the platform host");
}
