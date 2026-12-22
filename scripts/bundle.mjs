// Build an isolated kit. --direct includes the verified native compiler and ABI.
import {sourceFiles,kitFiles,sourceText,version} from "./kit-files.mjs";
import {verifyRuntime} from "./runtime-record.mjs";
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../",import.meta.url));
const direct=process.argv.includes("--direct");
const dest=process.argv.slice(2).find(arg=>!arg.startsWith("--"));
const dir = resolve(dest ?? "dist/GRAN-portable");
const win=process.platform==="win32";
const platform=direct?(win?"windows-x64":"linux-x64"):undefined;
if (direct) {
    if (!["linux","win32"].includes(process.platform)||process.arch!=="x64") throw Error("direct kit requires Windows or Linux x64");
    verifyRuntime(root,platform);
}
mkdirSync(dirname(dir), {recursive:true});
mkdirSync(dir);
for (const file of sourceFiles) {
    const path = join(dir,file);
    mkdirSync(dirname(path),{recursive:true});
    const input=join(root,file);
    writeFileSync(path,sourceText(input),{mode:statSync(input).mode & 0o777,flag:"wx"});
}
const run = (...args) => execFileSync(process.execPath,args,{
    cwd:dir,env:{...process.env,GRAN_HOME:dir},stdio:"inherit"
});
run("scripts/bootstrap.mjs","--js-only");
run("tests/portable.cjs","--js-only");
run("target/portable/gran.cjs","build","--web","examples/relay/main.gran",
    "--css","examples/relay/style.css","-o","Relay.html");
if (direct) {
    const compiler=win?"gran.exe":"gran";
    const runtime="target/portable/"+platform+".grt";
    copyFileSync(join(root,"target/portable/gran-x64"+(win?".exe":"")),join(dir,compiler));
    copyFileSync(join(root,runtime),join(dir,runtime));
    copyFileSync(join(root,runtime+".json"),join(dir,runtime+".json"));
}
const sha256={};
for (const file of kitFiles(platform))
    sha256[file]=createHash("sha256").update(readFileSync(join(dir,file))).digest("hex");
writeFileSync(join(dir,"kit.json"),JSON.stringify({format:1,channel:"beta",version,platform,sha256},null,2)+"\n");
console.log("Ready:",dir);
