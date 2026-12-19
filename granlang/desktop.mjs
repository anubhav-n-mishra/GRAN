// Launch the packaged WASI app and Tk host without a compiler installation.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const file = name => fileURLToPath(new URL(name, import.meta.url));
const options = { stdio: ["pipe", "pipe", "inherit"] };
const host = spawn(process.env.GRAN_WISH || "wish", [file("desktop.tcl")], options);
const app = spawn(process.execPath, [file("runner.mjs"), file("app.wasm"), "run"], options);
for (const child of [app, host]) {
    child.on("error", error => {
        console.error(error.message);
        process.exitCode = 1;
        (child === app ? host : app).kill();
    });
    child.on("exit", code => { if (code !== 0) process.exitCode = 1; });
    child.stdin.on("error", error => {
        if (error.code !== "EPIPE") throw error;
    });
}
host.stdout.pipe(app.stdin);
app.stdout.pipe(host.stdin);
