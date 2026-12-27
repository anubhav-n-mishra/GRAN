// Maintainer tool only. Output contains a native executable and source
// resources. The user's offline installer never invokes this script.
import {execFileSync} from "node:child_process";
import {chmodSync,copyFileSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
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
if(external) copyFileSync(external,exe);
else {
    run(process.execPath,["selfhost/seed.cjs","build","--c","selfhost/compiler.gran","-o",join(out,"driver.c")]);
    run(process.env.CC||(win?"gcc":"cc"),["-O2","-std=c11","-DGRAN_NATIVE_HOST","driver.c","-o",exe,
        ...(win?["-ladvapi32"]:["-lm","-pthread",...(target.startsWith("linux")?["-ldl"]:[])])],out);
}
// Verify the architecture before packing. Cross builds cannot be smoke
// tested by executing a foreign binary on the packaging host.
const b=readFileSync(exe),arm=target.endsWith("arm64");
const pe=win?b.readUInt32LE(60):0;
const matches=win ? b.toString("ascii",0,2)==="MZ" && b.readUInt32LE(pe)===0x4550 &&
        b.readUInt16LE(pe+4)===(arm?0xaa64:0x8664)
    :target.startsWith("macos") ? b.readUInt32LE(0)===0xfeedfacf &&
        b.readUInt32LE(4)===(arm?0x100000c:0x1000007) && b.readUInt32LE(12)===2
    :b.readUInt32LE(0)===0x464c457f && b[4]===2 && b[5]===1 &&
        b.readUInt16LE(18)===(arm?183:62);
if(!matches) throw Error("Wrong executable format or architecture for "+target);
if(!win) chmodSync(exe,0o755);
for(const file of new Set([...sourceFiles.filter(f=>/^(selfhost|granlang)\/.*\.(gran|c|js)$/.test(f)),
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
