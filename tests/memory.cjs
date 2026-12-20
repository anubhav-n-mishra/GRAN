// Linux process budgets use fresh, uninstrumented executables. The optional
// sanitizer pass checks lifetime bugs separately from resident memory.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const {mkdtempSync, readFileSync, rmSync, writeFileSync} = require("node:fs");
const {join, resolve} = require("node:path");
const {tmpdir} = require("node:os");

const root = resolve(__dirname, "..");
const gran = join(root, "target/portable/gran");
const temp = mkdtempSync(join(tmpdir(), "gran-memory-"));
function run(command, ...args) {
    return execFileSync(command, args, {
        cwd: temp, encoding: "utf8", timeout: 60000,
        env: {...process.env, GRAN_HOME: root}
    });
}

function measure(name, body, expected, budget) {
    const source = join(temp, name+".gran");
    const exe = join(temp, name);
    writeFileSync(source, "fn main(){let n=number(argument(1));var i=0;\n"+
        body+'\nprint(readText("/proc/self/status"));}');
    run(gran, "build", "--native", source, "-o", exe);
    let base;
    // Stop a quadratic regression at a small size before the long run.
    for (const n of [0,4096,100000,500000]) {
        const out = run(exe, String(n));
        assert.equal(out.split("\n")[0], expected(n));
        const kib = key => Number(out.match(new RegExp("^"+key+":\\s+(\\d+) kB","m"))?.[1]);
        const peak = kib("VmHWM"), rss = kib("VmRSS");
        console.log(name, n, "RSS", rss, "peak", peak, "KiB");
        assert(Number.isFinite(rss) && peak >= rss);
        if (n === 0) base = peak;
        const limit = n <= 4096 ? 4096 : budget;
        assert(peak-base <= limit, name+" exceeded peak growth budget of "+limit+" KiB");
    }
}

function sanitize(name, file, stress) {
    const source = join(temp, name+".c"), exe = join(temp, name);
    run(gran, "build", "--c", file, "-o", source);
    run(process.env.CC || "gcc", "-std=c11", "-O1", "-g", "-fno-omit-frame-pointer",
        "-fsanitize=address,undefined", "-fno-sanitize-recover=all",
        ...(stress ? ["-DGRAN_GC_STRESS"] : []), source, "-o", exe);
    if (stress) {
        assert.equal(run(exe), run(process.execPath, join(root,"selfhost/seed.cjs"), "run", file));
    } else {
        const output = join(temp,"stage.cjs");
        run(exe, "build", "--js", file, "-o", output);
        assert.deepEqual(readFileSync(output), readFileSync(join(root,"selfhost/seed.cjs")));
    }
    console.log(name, "sanitizer checks passed");
}

try {
    assert.equal(process.platform, "linux", "Linux /proc required for these budgets");
    measure("overwrite", 'let t=dictionary(); while i<n {put(t,"current",digits(i));i+=1;} print(lookup(t,"current"));',
        n=>n ? String(n-1) : "", 2048);
    measure("append", "var xs:List<Int>=[]; while i<n {xs=append(xs,i);i+=1;} "+
        "if n>0 {print(xs[n-1]);} else {print(len(xs));}", n=>String(n ? n-1 : 0), 24576);
    measure("rebuild", "var xs:List<Int>=[]; while i<n {if len(xs)==128 {xs=[];} xs=append(xs,i);i+=1;} "+
        "print(len(xs));", n=>String(n ? (n-1)%128+1 : 0), 2048);
    if (process.argv.includes("--sanitize")) {
        sanitize("aliases", join(root,"tests/memory.gran"), true);
        sanitize("compiler", join(root,"selfhost/compiler.gran"), false);
    }
} finally {
    rmSync(temp, {recursive:true, force:true});
}
