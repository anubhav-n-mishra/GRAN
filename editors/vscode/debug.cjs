const path = require("node:path");
const readline = require("node:readline");

// VS Code inline Debug Adapter Protocol bridge to the Core reference machine.
class Adapter {
    constructor(vscode, launch) {
        this.emitter = new vscode.EventEmitter();
        this.onDidSendMessage = this.emitter.event;
        this.launch = launch;
        this.seq = 1;
        this.points = new Map();
        this.frames = [];
    }
    send(msg) {
        this.emitter.fire({ seq: this.seq++, ...msg });
    }
    event(event, body = {}) {
        this.send({ type: "event", event, body });
    }
    output(output, category = "stderr") {
        this.event("output", { output, category });
    }
    finish(code) {
        if (this.done) return;
        this.done = true;
        this.event("exited", { exitCode: code });
        this.event("terminated");
    }
    resume(action) {
        this.frames = [];
        this.action = action;
        this.child.stdin.write(
            JSON.stringify({ action, breakpoints: Object.fromEntries(this.points) }) + "\n",
        );
    }
    start() {
        this.dir = path.dirname(this.config.program);
        const app = (this.child = this.launch(this.config.program));
        app.on("error", (e) => {
            this.output(e.message);
            this.finish(1);
        });
        app.stdin.on("error", (e) => {
            if (e.code !== "EPIPE") this.output(e.message);
        });
        app.stderr.on("data", (data) => this.output(String(data)));
        app.on("close", (code) => this.finish(code ?? 1));
        readline.createInterface({ input: app.stdout }).on("line", (line) => {
            try {
                const msg = JSON.parse(line);
                if (msg.event === "output") this.output(msg.text + "\n", "stdout");
                if (msg.event === "stopped") {
                    this.frames = msg.frames;
                    this.event("stopped", {
                        threadId: 1,
                        allThreadsStopped: true,
                        reason: msg.breakpoint ? "breakpoint" : this.entry ? "entry" : "step",
                    });
                    this.entry = false;
                }
            } catch (e) {
                this.output("Invalid GRAN debugger response: " + e.message);
                app.kill();
            }
        });
        this.entry = this.config.stopOnEntry !== false;
        this.resume(this.entry ? "stepIn" : "continue");
    }
    handleMessage(req) {
        const a = req.arguments || {};
        const reply = (body = {}, message) =>
            this.send({
                type: "response",
                command: req.command,
                request_seq: req.seq,
                success: !message,
                body,
                message,
            });
        switch (req.command) {
            case "initialize":
                reply({ supportsConfigurationDoneRequest: true, supportsTerminateRequest: true });
                this.event("initialized");
                return;
            case "launch":
                this.config = a;
                reply();
                break;
            case "configurationDone":
                this.ready = true;
                reply();
                break;
            case "setBreakpoints": {
                const lines = (a.breakpoints || []).map((b) => b.line);
                this.points.set(path.basename(a.source.path), lines);
                return reply({ breakpoints: lines.map((line) => ({ line, verified: true })) });
            }
            case "threads":
                return reply({ threads: [{ id: 1, name: "GRAN Core" }] });
            case "stackTrace":
                return reply({
                    stackFrames: this.frames.map((f, i) => ({
                        id: i + 1,
                        name: f.name,
                        line: f.line,
                        column: 1,
                        source: {
                            name: path.basename(f.file),
                            path: path.join(this.dir, path.basename(f.file)),
                        },
                    })),
                    totalFrames: this.frames.length,
                });
            case "scopes":
                return reply({
                    scopes: [{ name: "Locals", variablesReference: a.frameId, expensive: false }],
                });
            case "variables":
                return reply({
                    variables: (this.frames[a.variablesReference - 1]?.variables || []).map((v) => ({
                        ...v,
                        variablesReference: 0,
                    })),
                });
            case "evaluate": {
                const variable = this.frames[(a.frameId || 1) - 1]?.variables.findLast(
                    (v) => v.name === a.expression,
                );
                return variable
                    ? reply({ result: variable.value, variablesReference: 0 })
                    : reply({}, "Expected a local name");
            }
            case "continue":
            case "next":
            case "stepIn":
            case "stepOut":
                if (!this.frames.length) return reply({}, "Program is running");
                reply({ allThreadsContinued: true });
                this.event("continued", { threadId: 1, allThreadsContinued: true });
                this.resume(req.command);
                return;
            case "disconnect":
            case "terminate":
                this.child?.kill();
                reply();
                this.finish(0);
                return;
            default:
                return reply({}, "Unsupported request " + req.command);
        }
        if (this.config && this.ready && !this.child) {
            try {
                this.start();
            } catch (e) {
                this.output(e.message);
                this.finish(1);
            }
        }
    }
    dispose() {
        this.child?.kill();
        this.emitter.dispose();
    }
}
module.exports = Adapter;
