// Run only in an isolated VS Code extension development host.
const assert = require("node:assert/strict");
const vscode = require("vscode");
const fs = require("node:fs");
const path = require("node:path");
async function until(fn, label) {
    for (let i = 0; i < 150; i++) {
        const result = fn();
        if (result) return result;
        await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("Timed out waiting for " + label);
}
exports.run = async () => {
    const native = process.env.GRAN_NATIVE_TEST === "1";
    const folder = vscode.workspace.workspaceFolders[0];
    const uri = vscode.Uri.joinPath(folder.uri, "core.gran");
    const file = fs.readFileSync(uri.fsPath, "utf8");
    const log = (value) => fs.appendFileSync(path.join(folder.uri.fsPath, "report.log"), value + "\n");
    try {
        const doc = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc);
        await vscode.extensions.getExtension("anubhav-n-mishra.gran-language").activate();
        log("activated " + doc.languageId);
        const replace = (text) =>
            editor.edit((edit) =>
                edit.replace(
                    new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)),
                    text,
                ),
            );
        await replace("fn main(){\nlet unused=1;\nprint(missing);\n}");
        const diags = () => vscode.languages.getDiagnostics(uri);
        await until(() => diags().some((d) => native ? d.message.includes("unknown variable missing") && d.range.start.line === 2 && d.range.start.character === 6 : d.code === "G1003"), "compiler diagnostics").catch((e) => {
            log(JSON.stringify(diags().map((d) => d.message)));
            throw e;
        });
        assert(diags().some((d) => d.code === "unused"));
        assert.equal(fs.readFileSync(uri.fsPath, "utf8"), file);
        log("live diagnostics and lint passed");
        const edits = await vscode.commands.executeCommand("vscode.executeFormatDocumentProvider", uri, {
            tabSize: 4,
            insertSpaces: true,
        });
        assert(edits.length);
        const changes = new vscode.WorkspaceEdit();
        changes.set(uri, edits);
        assert(await vscode.workspace.applyEdit(changes));
        assert(doc.getText().includes("    let unused = 1;"));
        const options = await vscode.commands.executeCommand(
            "vscode.executeCompletionItemProvider",
            uri,
            new vscode.Position(2, 6),
        );
        assert(options.items.some((i) => i.label === "unused"));
        assert(options.items.some((i) => i.label === (native ? "dictionary" : "lists::unique")));
        log("formatting and completion passed");
        await replace(file);
        await doc.save();
        await until(() => !diags().length, "cleared diagnostics");
        if (native) {
            await vscode.commands.executeCommand("gran.check");
            await new Promise(resolve => setTimeout(resolve, 1200));
            assert.deepEqual(diags(), []);
            log("PASS");
            return;
        }
        const events = [];
        const tracker = vscode.debug.registerDebugAdapterTrackerFactory("gran", {
            createDebugAdapterTracker() {
                return {
                    onDidSendMessage: (m) => {
                        if (m.type === "event") events.push(m);
                    },
                };
            },
        });
        const bp = new vscode.SourceBreakpoint(new vscode.Location(uri, new vscode.Position(3, 0)));
        vscode.debug.addBreakpoints([bp]);
        assert(
            await vscode.debug.startDebugging(folder, {
                type: "gran",
                request: "launch",
                name: "test",
                program: uri.fsPath,
                stopOnEntry: false,
            }),
        );
        const stopped = () => events.filter((e) => e.event === "stopped");
        await until(() => stopped().length, "breakpoint").catch((e) => {
            log(JSON.stringify(events));
            throw e;
        });
        const session = vscode.debug.activeDebugSession;
        const req = (name, args = {}) => session.customRequest(name, { threadId: 1, ...args });
        assert.equal((await req("stackTrace")).stackFrames[0].line, 4);
        assert.equal((await req("variables", { variablesReference: 1 })).variables[0].name, "n");
        await req("stepIn");
        await until(() => stopped().length === 2, "step in");
        assert.equal((await req("stackTrace")).stackFrames[0].name, "factorial");
        vscode.debug.removeBreakpoints([bp]);
        await req("setBreakpoints", { source: { path: uri.fsPath }, breakpoints: [] });
        await req("stepOut");
        await until(() => stopped().length === 3, "step out");
        assert.equal((await req("stackTrace")).stackFrames[0].line, 5);
        await req("next");
        await until(() => stopped().length === 4, "step over");
        assert.equal((await req("stackTrace")).stackFrames[0].line, 3);
        await req("continue");
        await until(() => events.some((e) => e.event === "terminated"), "termination");
        assert(events.some((e) => e.body?.output === "720\n"));
        tracker.dispose();
        log("breakpoint, stack, variables, step and output passed");
        log("PASS");
    } catch (error) {
        log(error.stack);
        throw error;
    }
};
