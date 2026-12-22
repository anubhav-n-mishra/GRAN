// Prepare the Win64 runtime ABI and PE layout once using MinGW-w64.
// The GRAN backend uses a fixed six-register convention on both platforms.
import {execFileSync} from "node:child_process";
import {recordRuntime} from "./runtime-record.mjs";
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import assert from "node:assert/strict";
assert.equal(process.platform,"win32");
assert.equal(process.arch,"x64");
const root=fileURLToPath(new URL("../",import.meta.url));
const target=join(root,"target/portable");
mkdirSync(target,{recursive:true});
const work=mkdtempSync(join(target,"winhost-"));
const cc=process.env.CC||"gcc";
const run=(bin,...args)=>execFileSync(bin,args,{cwd:work,encoding:"utf8",windowsHide:true});
const symbols=file=>Array.from(run("nm","--defined-only",file).matchAll(/^([\da-f]+) T (.+?)\r?$/gm));
try {
    run(cc,"-std=c11","-O2","-DGRAN_STATIC_WINDOWS","-c",join(root,"selfhost/machine.c"),"-o","runtime.o");
    let assembly='.section .gran,"xr"\n.globl g_main\ng_main: ret\n.text\n';
    // Convert the GRAN register arguments to Microsoft x64, including
    // shadow space, the two stack arguments and unwind information.
    for(const [,,name] of symbols("runtime.o")) if (/^gran_\w+$/.test(name)) {
        assembly+=".globl thunk_"+name+"\n.seh_proc thunk_"+name+"\nthunk_"+name+":\n"+
            "subq $56,%rsp\n.seh_stackalloc 56\n.seh_endprologue\n"+
            "movq %r8,32(%rsp)\nmovq %r9,40(%rsp)\nmovq %rcx,%r9\nmovq %rdx,%r8\n"+
            "movq %rsi,%rdx\nmovq %rdi,%rcx\ncall "+name+"\naddq $56,%rsp\nret\n.seh_endproc\n";
    }
    writeFileSync(join(work,"entry.s"),assembly);
    function link(address) {
        run(cc,"runtime.o","entry.s","-static","-lws2_32","-ladvapi32",
            "-Wl,--strip-debug,--image-base,0x140000000,--section-start,.gran=0x"+address.toString(16),
            "-Xlinker","--stack","-Xlinker","16777216,16777216","-o","host.exe");
        return readFileSync(join(work,"host.exe"));
    }
    // PE sections have contiguous page-aligned virtual addresses.
    const layout=link(0x141000000);
    const header=layout.readUInt32LE(60);
    const prev=header+24+layout.readUInt16LE(header+20)+(layout.readUInt16LE(header+6)-2)*40;
    const rva=layout.readUInt32LE(prev+12)+Math.ceil(layout.readUInt32LE(prev+8)/4096)*4096;
    const base=0x140000000+rva;
    const image=link(base);
    const pe=image.readUInt32LE(60),opt=pe+24;
    assert.equal(image.readUInt32LE(pe),0x4550);
    assert.equal(image.readUInt16LE(pe+4),0x8664);
    assert.equal(image.readUInt16LE(opt),0x20b);
    assert.equal(image.readUInt32LE(opt+32),4096);
    assert.equal(image.readUInt32LE(opt+36),512);
    const count=image.readUInt16LE(pe+6);
    const section=opt+image.readUInt16LE(pe+20)+(count-1)*40;
    assert.equal(image.toString("ascii",section,section+5),".gran");
    assert.equal(image.readUInt32LE(section+12),rva);
    assert.equal(image.readUInt32LE(section+36)>>>28,6);
    const limit=image.readUInt32LE(section+20);
    assert.equal(image.readUInt32LE(section+16),512);
    let exports="";
    for (const [,addr,name] of symbols("host.exe")) {
        if (name.startsWith("thunk_gran_")) exports+=name.slice(6)+" "+(parseInt(addr,16)-base)+"\n";
    }
    assert.ok(exports.includes("gran_enter ")&&exports.includes("gran_saveHex "));
    image.fill(0,pe+8,pe+20); // deterministic timestamp and no COFF symbol table
    image.writeUInt32LE(0,opt+64);
    const codeSize=image.readUInt32LE(opt+4)-512;
    const fields=[opt+4,opt+56,section+8,section+16];
    let descriptor="GRAN-pe-v1\n"+exports+"\n"+rva+"\n"+codeSize+"\n",start=0;
    for(const field of fields) {
        descriptor+=image.subarray(start,field).toString("hex")+"\n";
        start=field+4;
    }
    descriptor+=image.subarray(start,limit).toString("hex")+"\n";
    writeFileSync(join(target,"windows-x64.grt"),descriptor);
    recordRuntime("windows-x64",cc);
    console.log("Prepared Windows x64 runtime with",exports.trim().split("\n").length,"bindings");
} finally { rmSync(work,{recursive:true,force:true,maxRetries:3}); }
