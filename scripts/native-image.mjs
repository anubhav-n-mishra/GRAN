import {readFileSync} from "node:fs";

export function verifyNativeImage(exe,target) {
    const win=target.startsWith("windows");
    const b=readFileSync(exe),arm=target.endsWith("arm64");
    const pe=win?b.readUInt32LE(60):0;
    const matches=win ? b.toString("ascii",0,2)==="MZ" && b.readUInt32LE(pe)===0x4550 &&
            b.readUInt16LE(pe+4)===(arm?0xaa64:0x8664)
        :target.startsWith("macos") ? b.readUInt32LE(0)===0xfeedfacf &&
            b.readUInt32LE(4)===(arm?0x100000c:0x1000007) && b.readUInt32LE(12)===2
        :b.readUInt32LE(0)===0x464c457f && b[4]===2 && b[5]===1 &&
            b.readUInt16LE(18)===(arm?183:62);
    if(!matches) throw Error("Wrong executable format or architecture for "+target+" in "+exe);
}
