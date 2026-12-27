// Pin a *trusted local* native archive in a self-contained copy of the
// per-user installer. Never use a generated hash as proof of provenance.
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {basename,dirname,join,resolve} from "node:path";
import {sourceText} from "./kit-files.mjs";

const archive=resolve(process.argv[2]||"");
const file=basename(archive);
const win=/^GRAN-windows-(x64|arm64)\.zip$/.test(file);
if(!win && !/^GRAN-(linux|macos)-(x64|arm64)\.tar\.gz$/.test(file))
    throw Error("Expected a native GRAN platform archive");
const sha=createHash("sha256").update(readFileSync(archive)).digest("hex");
const target=join(dirname(archive),win?"Install-GRAN.ps1":"install-gran.sh");
let script=sourceText(new URL(win?"./install.ps1":"./install.sh",import.meta.url));
function replaceOne(pattern,replacement) {
    if(script.split(pattern).length!==2) throw Error("Review installer template: "+pattern);
    script=script.replace(pattern,()=>replacement);
}
if(win) {
    // Windows PowerShell 5.1 can evaluate defaults before $PSScriptRoot is set.
    replaceOne("\nif ($Archive) {", "\nif (-not $Archive -and -not $Sha256) {\n"+
        "    $Archive = Join-Path $PSScriptRoot '"+file+"'\n    $Sha256 = '"+sha+"'\n}\nif ($Archive) {");
} else {
    replaceOne("archive= sha= uninstall=no",'archive="$(dirname "$0")/'+file+'"\nsha='+sha+'\nuninstall=no');
}
writeFileSync(target,script,{flag:"wx",mode:0o755});
console.log(sha," "+file);
console.log("Keep",target,"beside the archive.");
