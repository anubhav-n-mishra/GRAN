// Package a single-executable compiler. Run from a trusted checkout with
// either the checked seed, or an existing freestanding compiler as producer.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync,copyFileSync} from "node:fs";
import {join,resolve,dirname} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {sourceText,standaloneTasks,version} from "./kit-files.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const win=process.platform==="win32";
if (process.arch!=="x64" || !["linux","win32"].includes(process.platform))
    throw Error("freestanding kits require Linux or Windows x64");
const exe=win?"gran.exe":"gran";
const args=process.argv.slice(2);
const strict=args.includes("--standalone");
const flags=strict?["--standalone"]:[];
const paths=args.filter(arg=>arg!=="--standalone");
if(paths.length>2 || paths.some(p=>p.startsWith("--"))) throw Error("usage: freestanding.mjs [--standalone] [OUTPUT [PRODUCER]]");
const dir=resolve(paths[0]||(strict?"target/standalone":"target/freestanding"));
const temp=mkdtempSync(join(tmpdir(),"GRAN standalone "));
const env={PATH:join(temp,"no-tools"),GRAN_HOME:join(temp,"no-kit")};
if(win) Object.assign(env,{SystemRoot:process.env.SystemRoot,TEMP:temp,TMP:temp});
const run=(bin,...args)=>execFileSync(bin,args,{cwd:temp,env,timeout:120000,encoding:"utf8"});
const sha=file=>createHash("sha256").update(readFileSync(file)).digest("hex");
try {
    const first=join(temp,exe);
    // The seed is a stage-zero option only. Subsequent rebuilds run
    // in an empty working directory without a kit or external tools on PATH.
    if(paths[1]) run(resolve(paths[1]),"rebuild",...flags,"--from",root,"-o",first);
    else execFileSync(process.execPath,[join(root,"selfhost/seed.cjs"),"rebuild",...flags,"-o",first],
        {cwd:temp,env:{...env,GRAN_HOME:root},timeout:120000,stdio:"inherit"});
    const banner="GRAN self-hosted "+version+(strict?" (standalone)":" (freestanding)");
    assert.equal(run(first,"--version").trim(),banner);
    const hash=sha(first);
    let previous=first;
    for (const name of ["second","third"]) {
        const stage=join(temp,name+"-"+exe);
        run(previous,"rebuild","-o",stage);
        assert.equal(sha(stage),hash,"rebuild differs from its parent");
        previous=stage;
    }
    // Check that the sources distributed here match the producer's embedded sources.
    const sourceBuild=join(temp,"source-"+exe);
    run(previous,"rebuild","--from",root,"-o",sourceBuild);
    assert.equal(sha(sourceBuild),hash,"source rebuild differs");
    assert.equal(run(previous,"run",join(root,"tests/independent.gran")).trim(),"direct checks passed");
    mkdirSync(dirname(dir),{recursive:true});
    mkdirSync(dir);
    copyFileSync(first,join(dir,exe));
    for(const path of ["LICENSE","NOTICE","docs/freestanding.md","docs/native-services.md","docs/windows-investigation.md","docs/gran-sql.md",
        "scripts/windows-review.ps1","examples/core_trace.gran",
        "examples/portable_counter.gran","examples/portable_ledger.gran","examples/portable_orders.gran","tests/async-redis.gran",
        "examples/portable_async_client.gran","examples/portable_workers.gran","examples/portable_live.gran","examples/portable_secure.gran",...(strict?[]:["examples/portable_tasks.gran","examples/portable_https.gran"]),
        "examples/portable_redis.gran","examples/pricebook.gran","examples/prices.csv",
        ...["client.css","client.gran","shared.gran","portable.gran"].map(name=>"examples/pressroom/"+name)]) {
        mkdirSync(dirname(join(dir,path)),{recursive:true});
        writeFileSync(join(dir,path),sourceText(join(root,path)),{flag:"wx"});
    }
    writeFileSync(join(dir,"examples/portable_gran_tasks.gran"),standaloneTasks(),{flag:"wx"});
    run(previous,"check","--standalone",join(dir,"examples/portable_gran_tasks.gran"));
    console.log(banner,"verified three identical generations with isolated native rebuilds");
    console.log(hash,join(dir,exe));
} finally { rmSync(temp,{recursive:true,force:true}); }
