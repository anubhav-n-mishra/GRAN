// Verify two independent paths to a fixed point, without installing anything.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const seed = join(root, "selfhost", "seed.cjs");
const source = join(root, "selfhost", "compiler.gran");
const dir = mkdtempSync(join(tmpdir(), "gran bootstrap "));
const native = !process.argv.includes("--js-only");
const verify = process.argv.includes("--verify-only");
if (verify && process.argv.includes("--refresh")) throw Error("cannot refresh during verification");
const ext = process.platform === "win32" ? ".exe" : "";
const output = join(root, "target", "portable");

function compile(driver, mode, name) {
    const dest = join(dir, name);
    const [cmd, ...prefix] = driver.endsWith(".cjs") ? [process.execPath,driver] : [driver];
    const child = spawnSync(cmd,[...prefix,"build",mode,source,"-o",dest],{
        env: {...process.env, GRAN_HOME: root}, stdio:"inherit", timeout:120000,
    });
    if (child.error) throw child.error;
    if (child.status !== 0) throw Error("failed to build " + name);
    return dest;
}
function compare(a,b) {
    if (!readFileSync(a).equals(readFileSync(b))) throw Error("bootstrap mismatch: " + a + " vs " + b);
}
try {
    const first = compile(seed, "--js", "stage1.cjs");
    const second = compile(first, "--js", "stage2.cjs");
    compare(first, second);
    console.log("Identical JS from two compiler generations");
    let binary;
    if (native) {
        const cc = compile(second,"--c","first.c");
        const one = compile(second,"--native","first"+ext);
        binary = compile(one,"--native","second"+ext);
        compare(cc,compile(one,"--c","second.c"));
        compare(cc,compile(binary,"--c","third.c"));
        compare(second,compile(binary,"--js","native.cjs"));
        console.log("Identical C across three generations, native compiler reproduced JS");
    }
    if (process.argv.includes("--refresh")) copyFileSync(second, seed);
    compare(seed, second);
    if (verify) {
        compare(second,join(output,"gran.cjs"));
        console.log("Verified seed and bundled JS compiler");
    } else {
        mkdirSync(output,{recursive:true});
        copyFileSync(second,join(output,"gran.cjs"));
        if (binary) copyFileSync(binary,join(output,"gran"+ext));
        console.log("Verified seed and built",output);
    }
} finally {
    rmSync(dir,{recursive:true,force:true});
}
