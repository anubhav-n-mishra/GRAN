import {bundleBackend} from "./native-backend.mjs";
import {verifyNativeImage} from "./native-image.mjs";
// Maintainer tool only. Output contains a native executable and source
// resources. The user's offline installer never invokes this script.
import {execFileSync} from "node:child_process";
import {chmodSync,copyFileSync,mkdirSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {sourceFiles,sourceText} from "./kit-files.mjs";
const root=fileURLToPath(new URL("../",import.meta.url));
const host=({darwin:"macos",win32:"windows",linux:"linux"})[process.platform]+"-"+process.arch;
const [target=host,folder="target/native/"+target,external]=process.argv.slice(2);
if(!/^(windows|linux|macos)-(arm64|x64)$/.test(target)) throw Error("unsupported native kit "+target);
if(!external && host!==target) throw Error("Cross-packaging needs a matching executable");
const win=target.startsWith("windows");
const out=resolve(folder);
const name="GRAN-"+target;
const kit=join(out,name,"kit");
const exe=join(kit,win?"gran.exe":"gran");
mkdirSync(dirname(out),{recursive:true});
mkdirSync(out);
mkdirSync(kit,{recursive:true});
const run=(tool,args,cwd=root)=>execFileSync(tool,args,{cwd,stdio:"inherit",env:{...process.env,GRAN_HOME:root}});
const direct=target==="windows-x64" || target==="linux-x64";
const backend=direct?null:bundleBackend(target,out,kit);
if(external) copyFileSync(external,exe);
else if(direct) run(process.execPath,["selfhost/seed.cjs","rebuild","-o",exe]);
else {
    run(process.execPath,["selfhost/seed.cjs","build","--c","selfhost/compiler.gran","-o",join(out,"driver.c")]);
    const triple=win?"aarch64-windows-gnu":target==="linux-arm64"?"aarch64-linux-gnu":
        target==="macos-arm64"?"aarch64-macos":"x86_64-macos";
    run(backend,["cc","-target",triple,"-O2","-std=c11","-DGRAN_NATIVE_HOST","driver.c","-o","driver"+(win?".exe":""),
        ...(win?["-ladvapi32"]:["-lm","-pthread",...(target.startsWith("linux")?["-ldl"]:[])])],out);
    copyFileSync(join(out,win?"driver.exe":"driver"),exe);
}
verifyNativeImage(exe,target);
if(!win) chmodSync(exe,0o755);
for(const file of new Set([...(direct?[]:sourceFiles.filter(f=>/^(selfhost|granlang)\/.*\.(gran|c|js)$/.test(f))),
    "LICENSE","NOTICE","docs/native-host.md","docs/specification/gran-1.md","examples/portable_std.gran"])) {
    const dest=join(kit,file);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,sourceText(join(root,file)),{flag:"wx"});
}
const archive=join(out,name+(win?".zip":".tar.gz"));
if(win) {
    if(process.platform==="win32") run("tar.exe",["-a","-cf",archive,name],out);
    else run("python3",["-m","zipfile","-c",archive,name],out);
} else run("tar",["-czf",archive,name],out);
run(process.execPath,["scripts/offline-installer.mjs",archive]);
console.log("Packaged",target,archive);
