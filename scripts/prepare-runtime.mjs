// The static linker lays out GRAN's runtime and a final RX program segment.
// Retain the load image and export only the GRAN runtime ABI to the compiler.
import {readFileSync,writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
const [file,out]=process.argv.slice(2);
const elf=readFileSync(file);
const base=0x1000000;
assert.equal(elf.subarray(0,7).toString("hex"),"7f454c46020101");
assert.equal(elf.readUInt16LE(18),62);
assert.equal(elf.readUInt16LE(54),56);
const offset=at=>Number(elf.readBigUInt64LE(at));
let sizeAt=0,limit=0;
const segments=[];
for(let i=0;i<elf.readUInt16LE(56);i++){
    const p=offset(32)+56*i;
    const type=elf.readUInt32LE(p);
    assert.notEqual(type,3,"runtime must be static");
    if(type!==1) continue;
    if(offset(p+16)===base) {
        assert.equal(elf.readUInt32LE(p+4),5);
        assert.equal(offset(p+32),1);
        limit=offset(p+8);
        sizeAt=p+32;
    } else segments.push([offset(p+8)+offset(p+32),offset(p+16)+offset(p+40)]);
}
assert.ok(sizeAt && limit && segments.every(([fileEnd,memEnd])=>fileEnd<=limit && memEnd<=base));
elf.fill(0,40,48); // no section table in linked applications
elf.fill(0,58,64);
let symbols="";
for(const line of execFileSync("nm",["--defined-only",file],{encoding:"utf8"}).split("\n")){
    const found=/^([\da-f]+) T (gran_\w+)$/.exec(line);
    if(found) symbols+=found[2]+" "+(parseInt(found[1],16)-base)+"\n";
}
assert.ok(symbols.includes("gran_enter ") && symbols.includes("gran_saveHex "));
writeFileSync(out, "GRAN-x64-v1\n"+symbols+"\n"+elf.subarray(0,sizeAt).toString("hex")+"\n"+
    elf.subarray(sizeAt+16,limit).toString("hex")+"\n");
