'use strict';
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,mkdirSync,renameSync} from "node:fs";
import {join} from "node:path";

// Maintainer-only fetch. Pin the upstream distribution including LICENSE,
// standard libraries, headers and linker. Never execute an unverified download.
const pins={
    "macos-x64":"375b6909fc1495d16fc2c7db9538f707456bfc3373b14ee83fdd3e22b3d43f7f",
    "macos-arm64":"3cc2bab367e185cdfb27501c4b30b1b0653c28d9f73df8dc91488e66ece5fa6b",
    "linux-arm64":"958ed7d1e00d0ea76590d27666efbf7a932281b3d7ba0c6b01b0ff26498f667f",
    "windows-arm64":"b926465f8872bf983422257cd9ec248bb2b270996fbe8d57872cca13b56fc370"
};
export function bundleBackend(target,out,kit) {
    if(!Object.hasOwn(pins,target)) throw Error("No pinned backend for "+target);
    const [os,cpu]=target.split("-");
    const arch=cpu==="x64"?"x86_64":"aarch64";
    const file="zig-"+arch+"-"+os+"-0.15.2."+(os==="windows"?"zip":"tar.xz");
    const archive=process.env.GRAN_BACKEND_ARCHIVE || join(out,file);
    if(!process.env.GRAN_BACKEND_ARCHIVE)
        execFileSync(process.platform==="win32"?"curl.exe":"curl",
            ["-q","-fsSL","--proto","=https","--proto-redir","=https","--retry","3","--max-time","240",
             "-o",archive,"https://ziglang.org/download/0.15.2/"+file],{stdio:"inherit"});
    if(createHash("sha256").update(readFileSync(archive)).digest("hex")!==pins[target])
        throw Error("Backend checksum mismatch for "+file);
    const dir=join(kit,"backend");
    if(os==="windows" && process.platform!=="win32") {
        execFileSync("python3",["-m","zipfile","-e",archive,out]);
        renameSync(join(out,file.slice(0,-4)),dir);
    } else {
        mkdirSync(dir);
        execFileSync("tar",["-xf",archive,"--strip-components","1","-C",dir],{stdio:"inherit"});
    }
    readFileSync(join(dir,"LICENSE"));
    return join(dir,os==="windows"?"zig.exe":"zig");
}
