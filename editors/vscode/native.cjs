const fs = require("node:fs");
const path = require("node:path");

function request(file, text, mode, saved) {
    const base = path.basename(file);
    const dir = path.dirname(file);
    if (saved && base === "main.gran" && fs.existsSync(path.join(dir, "gran.json")))
        return { args: ["check", "."], text };
    let name = base, prefix = 0, web = mode === "web";
    if (mode === "fullstack" && ["client.gran", "shared.gran", "portable.gran"].includes(base)) {
        if (saved && fs.existsSync(path.join(dir, "portable.gran")))
            return { args: ["check", "--fullstack", "."], text, dir };
        name = base === "portable.gran" ? base : "client.gran";
        web = name === "client.gran";
        const shared = base === "shared.gran" ? text : fs.readFileSync(path.join(dir, "shared.gran"), "utf8");
        prefix = shared.split("\n").length;
        const body = base === "shared.gran" ? fs.readFileSync(path.join(dir, name), "utf8") : text;
        text = shared + "\n" + (web ? "" : 'fn clientPage() -> Str { return ""; }\n') + body;
        if (!web) prefix++;
    }
    return { args: ["check", "--stdin", ...(web ? ["--web"] : []), "./" + name], text, prefix, name };
}

function parse(req, error, stdout, stderr) {
    if (!error) return { ok: true, diagnostics: [] };
    const msg = stderr.trim() || stdout.trim() || error.message;
    const match = /^(.+?):(\d+):(\d+): ([\s\S]+)$/m.exec(msg);
    if (!match) {
        const missing = /^cannot read (.+)\.gran$/m.exec(msg);
        if (!missing) throw Error(msg);
        const id = path.basename(missing[1]);
        const at = req.text.split("\n").findIndex(line => line.trim().startsWith("mod " + id + ";"));
        if (at < 0) throw Error(msg);
        return { ok: false, diagnostics: [{ line: at + 1, column: 1, message: msg }] };
    }
    let [, file, row, col, message] = match;
    if (req.dir && ["client.gran", "portable.gran"].includes(path.basename(file))) {
        const target = path.join(req.dir, path.basename(file));
        req = request(target, fs.readFileSync(target, "utf8"), "fullstack", false);
    }
    const raw = Number(row);
    let line = raw;
    if (req.prefix && path.basename(file) === req.name) {
        if (line <= req.prefix) file = "shared.gran";
        else line -= req.prefix;
    }
    // GRAN counts UTF-8 bytes. VS Code indexes UTF-16 code units.
    const source = req.text.split("\n")[raw - 1] || "";
    const column = Buffer.from(source).subarray(0, Number(col) - 1).toString().length + 1;
    return { ok: false, diagnostics: [{ path: file, line, column, utf16: true, message }] };
}
module.exports = { request, parse };
