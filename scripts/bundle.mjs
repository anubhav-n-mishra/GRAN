// Build an isolated, source-only compiler kit and precompile the demo.
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../",import.meta.url));
const dir = resolve(process.argv[2] ?? "dist/GRAN-portable");
mkdirSync(dirname(dir), {recursive:true});
mkdirSync(dir);
const files = [
    "LICENSE","NOTICE","gran.sh","gran.cmd","docs/selfhost.md","docs/portable-library.md",
    "selfhost/compiler.gran","selfhost/seed.cjs","selfhost/runtime.c",
    "selfhost/values.js","selfhost/node.js","selfhost/io.js","selfhost/io.c",
    "docs/portable-services.md","tests/services.gran","tests/services.cjs",
    "examples/portable_tasks.gran","examples/portable_parallel.gran",
    "docs/portable-async.md","tests/async.gran","tests/async.cjs","examples/portable_live.gran",
    ...["server","network","sqlite","streams","scheduler","channels","download"]
        .flatMap(name=>["selfhost/"+name+".js","selfhost/"+name+".c"]),
    ...["strings","numbers","lists","algorithms","structures","graphs","files","console","json","csv","http",
        "server","network","sqlite","streams","async_io","http_stream","ws"]
        .map(name=>"selfhost/std/"+name+".gran"),
    "granlang/core.js","granlang/browser.js",
    "tests/standard.gran","tests/standard.cjs",
    "examples/portable_std.gran","examples/portable_data.gran","examples/portable_web.gran",
    "examples/portable_files.gran","examples/portable_http.gran",
    "scripts/bootstrap.mjs","tests/portable.cjs","tests/relay.cjs","tests/memory.gran",
    "examples/core.gran","examples/core_native.gran","examples/core_trace.gran",
    "examples/core_shapes.gran","examples/core_rates.gran","examples/core_results.gran",
    "examples/core_daymark.gran","examples/core_daymark.css","examples/hello_world.gran",
    "examples/relay/main.gran","examples/relay/style.css"
];
for (const file of files) {
    const path = join(dir,file);
    mkdirSync(dirname(path),{recursive:true});
    copyFileSync(join(root,file),path);
}
const run = (...args) => execFileSync(process.execPath,args,{
    cwd:dir,env:{...process.env,GRAN_HOME:dir},stdio:"inherit"
});
run("scripts/bootstrap.mjs","--js-only");
run("tests/portable.cjs","--js-only");
run("target/portable/gran.cjs","build","--web","examples/relay/main.gran",
    "--css","examples/relay/style.css","-o","Relay.html");
console.log("Ready:",dir);
