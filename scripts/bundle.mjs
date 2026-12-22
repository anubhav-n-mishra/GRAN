// Build an isolated kit. --direct includes the verified native compiler and ABI.
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../",import.meta.url));
const direct=process.argv.includes("--direct");
const dest=process.argv.slice(2).find(arg=>!arg.startsWith("--"));
const dir = resolve(dest ?? "dist/GRAN-portable");
mkdirSync(dirname(dir), {recursive:true});
mkdirSync(dir);
const files = [
    "LICENSE","NOTICE","gran.sh","gran.cmd","docs/selfhost.md","docs/portable-library.md",
    "selfhost/compiler.gran","selfhost/elf.gran","selfhost/seed.cjs","selfhost/runtime.c",
    "selfhost/machine.c","selfhost/machine.gran","selfhost/image.gran","selfhost/wire.js","selfhost/packages.cjs",
    "scripts/native-host.sh","scripts/windows-host.mjs","scripts/prepare-runtime.mjs","scripts/granc.sh",
    "scripts/independent.mjs","tests/independent.gran","tests/packages.cjs","docs/independent.md",
    ...["client.gran","shared.gran","portable.gran","client.css"].map(file=>"examples/pressroom/"+file),
    "docs/portable-development.md","granlang/desktop.tcl","editors/vscode/language.cjs",
    "selfhost/debug.js","scripts/verify-kit.mjs","tests/language.gran","tests/portable-window.tcl",
    ...["cli","desktop","project","tools","gateway","migrate"].map(name=>"selfhost/"+name+".cjs"),
    ...["desktop","language","workers","redis","elf"].map(name=>"examples/portable_"+name+".gran"),
    ...["projects","tools","gateway","redis","evolution"].map(name=>"tests/"+name+".cjs"),
    "selfhost/values.js","selfhost/node.js","selfhost/io.js","selfhost/io.c",
    "docs/portable-services.md","tests/services.gran","tests/services.cjs",
    "examples/portable_tasks.gran","examples/portable_parallel.gran",
    "docs/portable-async.md","tests/async.gran","tests/async.cjs","examples/portable_live.gran",
    ...["server","network","sqlite","streams","scheduler","channels","download","parallel","redis"]
        .flatMap(name=>["selfhost/"+name+".js","selfhost/"+name+".c"]),
    ...["strings","numbers","lists","algorithms","structures","graphs","files","console","json","csv","http",
        "server","network","sqlite","streams","async_io","http_stream","ws","parallel","channel","desktop","redis"]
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
let platform;
if (direct) {
    const win=process.platform==="win32";
    if (!["linux","win32"].includes(process.platform)||process.arch!=="x64") throw Error("direct kit requires Windows or Linux x64");
    platform=win?"windows-x64":"linux-x64";
    const compiler=win?"gran.exe":"gran";
    const runtime="target/portable/"+platform+".grt";
    copyFileSync(join(root,"target/portable/gran-x64"+(win?".exe":"")),join(dir,compiler));
    copyFileSync(join(root,runtime),join(dir,runtime));
    files.push(compiler,runtime);
}
const sha256={};
for (const file of [...files,"target/portable/gran.cjs","Relay.html"].sort())
    sha256[file]=createHash("sha256").update(readFileSync(join(dir,file))).digest("hex");
writeFileSync(join(dir,"kit.json"),JSON.stringify({format:1,channel:"experimental",platform,sha256},null,2)+"\n");
console.log("Ready:",dir);
