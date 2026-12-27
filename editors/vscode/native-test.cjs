const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const native = require("./native.cjs");
function check(file, text, mode = "auto", saved = false) {
    const req = native.request(file, text, mode, saved);
    const result = spawnSync(process.env.GRAN_EXE || "gran", req.args, {
        cwd: path.dirname(file), input: req.text, encoding: "utf8", timeout: 15000
    });
    if (result.error) throw result.error;
    return native.parse(req, result.status ? Error("exit " + result.status) : null, result.stdout, result.stderr);
}
const hello = 'fn main(){\n    print("hello world");\n}';
assert(check("hello world.gran", hello).ok);
assert(check("hello.gran", hello, "auto", true).ok);
const line = 'fn main(){ print("\u{1f600}"); print(bad); }';
const bad = check("hello.gran", line).diagnostics[0];
assert.equal(bad.column, line.indexOf("bad") + 1);
assert.match(bad.message, /unknown variable/);
assert.match(check("hello.gran", 'fn main(){ let a: Int = "s"; }').diagnostics[0].message, /expected Int/);
assert.match(check("hello.gran", "fn main() {").diagnostics[0].message, /end of file/);
assert.match(check("hello.gran", "mod missing; fn main() {}").diagnostics[0].message, /missing/);
assert.match(check("hello.gran", hello, "web").diagnostics[0].message, /update/);
assert.throws(() => native.parse({}, Error("failure"), "", "unexpected argument --json"), /unexpected argument/);
for (const name of ["shared", "client", "portable"]) {
    const file = path.resolve(__dirname, "../../examples/pressroom", name + ".gran");
    const text = fs.readFileSync(file, "utf8");
    for (const saved of [false, true]) assert.deepEqual(check(file, text, "fullstack", saved).diagnostics, []);
    const err = check(file, "fn invalid(){ print(bad); }\n" + text, "fullstack").diagnostics[0];
    assert.equal(err.line, 1);
    assert.equal(path.basename(err.path), name + ".gran");
}
console.log("Native diagnostics passed");
