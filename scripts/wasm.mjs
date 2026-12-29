// Assemble the browser entry from the checked-in GRAN frontend and emitters.
// No JS generation, WebAssembly tooling or native linker in this build.
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {sourceText} from "./kit-files.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const source=name=>sourceText(join(root,"selfhost",name+".gran"));
const compiler=source("compiler");
const boundary=compiler.indexOf("\nfn embedded(");
if (boundary<0) throw Error("review compiler entry boundary");
const modules=compiler.slice(0,boundary).replace(/^mod (\w+);$/gm,(_,name)=>
    ["project","elf","macho","freestanding"].includes(name) ? "" :
        "mod "+name+" {\n"+(name==="arm" ? source(name).split("fn primitives(")[0] : source(name))+"\n}");
const entry=modules
    // Remove host calls in inactive native/JS branches, keeping them fail-closed.
    .replace(/\b(resource|readText)\(/g,"unavailable(")
    +`
mod freestanding { fn link(t: Table) -> Str { return unavailable("native linker"); } }
fn unavailable(path: Str) -> Str { fail(concat("unavailable in browser: ",path)); return ""; }
fn main() {
    print(compile("solution.gran","--wasm","",argument(1),false,dictionary()));
}
`;
const dir=mkdtempSync(join(tmpdir(),"gran-wasm-"));
try {
    const file=join(dir,"browser.gran");
    const output=join(dir,"compiler.wasm");
    writeFileSync(file,entry);
    execFileSync(process.execPath,[join(root,"selfhost/cli.cjs"),"build","--wasm",file,"-o",output],
        {cwd:root,stdio:"inherit"});
    const bytes=readFileSync(output);
    new WebAssembly.Module(bytes);
    const dest=resolve(process.argv[2]||join(root,"target/wasm"));
    mkdirSync(dest,{recursive:true});
    const files={"compiler.wasm":bytes};
    for (const name of ["index.mjs","worker.mjs","runtime.mjs"])
        files[name]=Buffer.from(sourceText(join(root,"wasm",name)));
    const manifest={};
    for (const [name,data] of Object.entries(files)) {
        writeFileSync(join(dest,name),data);
        manifest[name]={bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")};
    }
    writeFileSync(join(dest,"manifest.json"),JSON.stringify(manifest,null,2)+"\n");
    console.log(bytes.length,"bytes",dest);
} finally { rmSync(dir,{recursive:true,force:true}); }
