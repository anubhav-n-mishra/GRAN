const vscode = require("vscode");
const path = require("node:path");
const fs = require("node:fs");
const { execFile, spawn } = require("node:child_process");
const { analyze, format } = require("./language.cjs");
const native = require("./native.cjs");
const Adapter = require("./debug.cjs");
const { workspace, window, languages, commands, debug } = vscode;
const config = () => workspace.getConfiguration("gran");
const selector = { language: "gran", scheme: "file" };
const fileArg = (file) => "./" + path.basename(file);

function compiler(args, cwd, debugging = false, parse) {
    if (!workspace.isTrusted) throw Error("GRAN requires workspace trust to run the compiler");
    const cmd = config().get("compilerPath", "gran");
    const argv = [...config().get("compilerArgs", []), ...args];
    const options = { cwd, windowsHide: true, shell: false };
    if (debugging) return spawn(cmd, argv, options);
    return (input, signal) =>
        new Promise((resolve, reject) => {
            const child = execFile(
                cmd,
                argv,
                { ...options, signal, timeout: 30000, maxBuffer: 8388608 },
                (error, stdout, stderr) => {
                    try {
                        resolve(parse ? parse(error, stdout, stderr) : JSON.parse(stdout));
                    } catch (e) {
                        reject(parse ? e : Error(stderr.trim() || error?.message || "Unexpected compiler output"));
                    }
                },
            );
            child.stdin.on("error", () => {});
            child.stdin.end(input);
        });
}
let detection;
function selfHosted(cwd) {
    detection ??= compiler(["--version"], cwd, false, (error, out) => {
        if (error && typeof error.code === "string") throw error;
        return /GRAN self-hosted/i.test(out);
    })("").catch(error => {
        detection = undefined;
        throw error;
    });
    return detection;
}

function profile(file, text) {
    const selected = config().get("profile", "auto");
    if (selected !== "auto") return selected;
    const base = path.basename(file);
    if (
        ["client.gran", "shared.gran"].includes(base) &&
        fs.existsSync(path.join(path.dirname(file), "shared.gran")) &&
        fs.existsSync(path.join(path.dirname(file), "client.gran"))
    )
        return "fullstack";
    if (base === "core_daymark.gran" || /\bui::\w+\s*\(/.test(text)) return "web";
    if (/^core(?:_.*)?\.gran$/.test(base) && base !== "core_rates.gran") return "reference";
    return "preview";
}
function diagnostic(doc, d) {
    const line = Math.min(doc.lineCount - 1, Math.max(0, (d.line || 1) - 1));
    const chars = Array.from(doc.lineAt(line).text);
    const pos = new vscode.Position(
        line,
        d.utf16 ? Math.min(doc.lineAt(line).text.length, d.column - 1) : chars.slice(0, Math.max(0, (d.column || 1) - 1)).join("").length,
    );
    const range =
        doc.getWordRangeAtPosition(pos) ||
        new vscode.Range(pos, doc.validatePosition(pos.translate(0, 1)));
    const severity =
        d.level === "warning" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
    const item = new vscode.Diagnostic(range, d.message, severity);
    item.source = "GRAN";
    item.code = d.code;
    return item;
}

function activate(context) {
    const add = (...items) => context.subscriptions.push(...items);
    const diagnostics = languages.createDiagnosticCollection("gran");
    const output = window.createOutputChannel("GRAN");
    add(output);
    const jobs = new Map();
    let api;
    function cancel(doc) {
        const job = jobs.get(doc);
        if (job) {
            clearTimeout(job.timer);
            job.controller.abort();
            jobs.delete(doc);
        }
    }
    function refresh(doc, saved = false) {
        if (!languages.match(selector, doc)) return;
        cancel(doc);
        const text = doc.getText(),
            version = doc.version;
        const local = analyze(text);
        const enabled = config().get("diagnostics", true);
        const lint = config().get("lint", true);
        const entries = local.issues
            .filter((x) => (x[3] === "syntax" ? enabled : lint))
            .map(([offset, size, msg, code]) => {
                const item = new vscode.Diagnostic(
                    new vscode.Range(doc.positionAt(offset), doc.positionAt(offset + size)),
                    msg,
                    code === "syntax"
                        ? vscode.DiagnosticSeverity.Error
                        : vscode.DiagnosticSeverity.Warning,
                );
                item.code = code;
                item.source = "GRAN";
                return item;
            });
        diagnostics.set(doc.uri, entries);
        if (!(enabled || saved) || !workspace.isTrusted) return;
        const job = { controller: new AbortController() };
        jobs.set(doc, job);
        job.timer = setTimeout(
            async () => {
                const file = doc.fileName,
                    cwd = path.dirname(file),
                    mode = profile(file, local.code);
                const args =
                    saved && mode === "preview"
                        ? ["check", fileArg(file), "--json"]
                        : [
                              "check",
                              "--stdin",
                              ...(mode === "preview" ? [] : ["--" + mode]),
                              fileArg(file),
                              "--json",
                          ];
                try {
                    const hosted = await selfHosted(cwd);
                    if (jobs.get(doc) !== job) return;
                    const paired = path.basename(file) === "portable.gran" &&
                        config().get("profile", "auto") === "auto" &&
                        ["client.gran", "shared.gran"].every(name => fs.existsSync(path.join(cwd, name)));
                    const req = hosted && native.request(file, text, paired ? "fullstack" : mode, saved);
                    const data = req
                        ? await compiler(req.args, cwd, false, native.parse.bind(null, req))(req.text, job.controller.signal)
                        : await compiler(args, cwd)(text, job.controller.signal);
                    if (doc.version !== version || jobs.get(doc) !== job) return;
                    const results = data.diagnostics.map((d) => {
                        const name = d.path?.split(/[\\/]/).pop();
                        if (name && name !== path.basename(file))
                            return diagnostic(doc, {
                                ...d,
                                line: 1,
                                column: 1,
                                message: name + " line " + (d.line || 1) + " — " + d.message,
                            });
                        return diagnostic(doc, d);
                    });
                    diagnostics.set(doc.uri, [
                        ...entries.filter((d) => d.code !== "syntax"),
                        ...results,
                    ]);
                    if (saved && data.ok) window.setStatusBarMessage("GRAN check passed", 3000);
                } catch (e) {
                    if (jobs.get(doc) !== job) return;
                    const msg =
                        "GRAN check unavailable. Check gran.compilerPath and compiler version. " +
                        e.message.slice(0, 240);
                    output.appendLine(file + " — " + msg);
                    if (saved) window.showErrorMessage(msg);
                    else window.setStatusBarMessage(msg, 5000);
                } finally {
                    if (jobs.get(doc) === job) jobs.delete(doc);
                }
            },
            saved ? 0 : 350,
        );
    }
    function refreshAll() {
        for (const doc of workspace.textDocuments) refresh(doc);
    }
    function savedModule(doc) {
        if (!languages.match(selector, doc)) return;
        for (const other of workspace.textDocuments) {
            if (
                other !== doc &&
                path.dirname(doc.fileName) === path.dirname(other.fileName) &&
                (other.getText().includes("mod " + path.basename(doc.fileName, ".gran")) ||
                    ["client.gran", "shared.gran"].includes(path.basename(doc.fileName)))
            )
                refresh(other);
        }
    }
    add(
        diagnostics,
        {
            dispose() {
                for (const doc of jobs.keys()) cancel(doc);
            },
        },
        workspace.onDidOpenTextDocument((doc) => refresh(doc)),
        workspace.onDidSaveTextDocument(savedModule),
        workspace.onDidChangeTextDocument((e) => {
            if (e.contentChanges.length) refresh(e.document);
        }),
        workspace.onDidCloseTextDocument((doc) => {
            cancel(doc);
            diagnostics.delete(doc.uri);
        }),
        workspace.onDidGrantWorkspaceTrust(refreshAll),
        workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("gran")) {
                api = undefined;
                detection = undefined;
                refreshAll();
            }
        }),
    );
    refreshAll();

    add(
        languages.registerDocumentFormattingEditProvider("gran", {
            provideDocumentFormattingEdits(doc, options) {
                const old = doc.getText(),
                    result = format(old, options.insertSpaces ? " ".repeat(options.tabSize) : "\t");
                return old === result
                    ? []
                    : [
                          vscode.TextEdit.replace(
                              new vscode.Range(doc.positionAt(0), doc.positionAt(old.length)),
                              result,
                          ),
                      ];
            },
        }),
    );
    add(
        languages.registerCompletionItemProvider(
            "gran",
            {
                async provideCompletionItems(doc, pos, token) {
                    const { symbols, regions, code } = analyze(doc.getText());
                    const offset = doc.offsetAt(pos);
                    if (
                        regions.some(
                            ([a, b]) =>
                                a < offset &&
                                (offset < b || (offset === b && doc.getText().startsWith("//", a))),
                        )
                    )
                        return [];
                    const prefix = doc.lineAt(pos.line).text.slice(0, pos.character);
                    const ns = prefix.match(/((?:\w+::)+)\w*$/)?.[1] || "";
                    const found = new Map(),
                        K = vscode.CompletionItemKind;
                    function put(name, kind, detail) {
                        if (!name.startsWith(ns)) return;
                        const label = name.slice(ns.length);
                        if (!label || found.has(label)) return;
                        const item = new vscode.CompletionItem(label, kind);
                        item.detail = detail;
                        found.set(label, item);
                    }
                    for (const [name, k] of symbols)
                        put(name, ["fn", "func"].includes(k) ? K.Function : K.Variable, k);
                    for (const k of "if else while for let var async await fn struct interface match return mod test class impl true false".split(
                        " ",
                    ))
                        put(k, K.Keyword, "GRAN");
                    for (const k of "Str Table Ints Unit Int UInt Byte Bool Float F32 F64 Text String List Set Map Result".split(
                        " ",
                    ))
                        put(k, K.TypeParameter, "GRAN type");
                    for (const k of "print len append contains insert index Ok Err".split(" "))
                        put(k, K.Function, "GRAN");
                    for (const k of "heading title text group end form button check link navigate path get set number put join trim str int post fetch decode".split(
                        " ",
                    ))
                        put("ui::" + k, K.Function, "Browser binding");
                    if (workspace.isTrusted && doc.uri.scheme === "file") {
                        const dir = path.dirname(doc.fileName);
                        const modules = [...code.matchAll(/\bmod\s+(\w+)\s*;/g)].map((m) => [
                            m[1],
                            m[1] + "::",
                        ]);
                        if (path.basename(doc.fileName) === "client.gran") modules.push(["shared", ""]);
                        for (const [name, prefix] of modules.slice(0, 32)) {
                            if (token.isCancellationRequested) return [];
                            try {
                                const file = path.join(dir, name + ".gran");
                                const stat = await fs.promises.lstat(file);
                                if (!stat.isFile() || stat.size > 65536) continue;
                                const source = await fs.promises.readFile(file, "utf8");
                                for (const [id, kind] of analyze(source).symbols)
                                    if (["fn", "struct"].includes(kind))
                                        put(
                                            prefix + id,
                                            kind === "fn" ? K.Function : K.Struct,
                                            name + ".gran",
                                        );
                            } catch {
                                /* Missing imports have their own compiler diagnostic. */
                            }
                        }
                        if (await selfHosted(dir).catch(() => true)) {
                            for (const [name, signature] of Object.entries(require("./builtins.json"))) {
                                if (found.get(name)?.detail === "GRAN") found.delete(name);
                                put(name, K.Function, signature);
                            }
                            return token.isCancellationRequested ? [] : [...found.values()];
                        }
                        api ??= compiler(["api", "--json"], dir)("").catch(() => ({ symbols: [] }));
                        for (const s of (await api).symbols || []) put(s.name, K.Function, s.signature);
                    }
                    return token.isCancellationRequested ? [] : [...found.values()];
                },
            },
            ":",
        ),
    );
    async function current() {
        const doc = window.activeTextEditor?.document;
        if (!doc || !languages.match(selector, doc)) throw Error("Open a saved GRAN file first");
        if (!workspace.isTrusted) throw Error("GRAN requires a trusted workspace");
        if (doc.isDirty && !(await doc.save())) throw Error("Save cancelled");
        return doc;
    }
    add(
        commands.registerCommand("gran.check", async () => refresh(await current(), true)),
        commands.registerCommand("gran.debug", async () => {
            const doc = await current();
            return debug.startDebugging(workspace.getWorkspaceFolder(doc.uri), {
                type: "gran",
                name: "GRAN Core",
                request: "launch",
                program: doc.fileName,
                stopOnEntry: true,
            });
        }),
        debug.registerDebugConfigurationProvider("gran", {
            async resolveDebugConfiguration(folder, cfg) {
                if (!workspace.isTrusted) throw Error("Trust the workspace to debug GRAN");
                if (await selfHosted(folder?.uri.fsPath || path.dirname((await current()).fileName)))
                    throw Error("The self-hosted compiler has no Core debug adapter. Use gran run in the terminal or configure the preview compiler.");
                if (!cfg.program) cfg.program = (await current()).fileName;
                return { type: "gran", name: "GRAN Core", request: "launch", stopOnEntry: true, ...cfg };
            },
        }),
        debug.registerDebugAdapterDescriptorFactory("gran", {
            createDebugAdapterDescriptor() {
                return new vscode.DebugAdapterInlineImplementation(
                    new Adapter(vscode, (file) =>
                        compiler(["debug", "--reference", fileArg(file)], path.dirname(file), true),
                    ),
                );
            },
        }),
    );
}
module.exports = { activate };
