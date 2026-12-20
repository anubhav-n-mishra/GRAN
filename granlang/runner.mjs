// Run trusted GRAN WASI programs. The HTTP adapter gives each request fresh state.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { WASI } from "node:wasi";
import { directoryFallback } from "./windows-wasi.mjs";

const [, , file, mode, ...args] = process.argv;
const module = await WebAssembly.compile(await readFile(file));

function run(argv, capture = false) {
    const wasi = new WASI({
        version: "preview1",
        args: [file, ...argv],
        env: capture ? {} : process.env,
        preopens: capture ? {} : { ".": process.cwd() },
        returnOnExit: true,
    });
    const imports = wasi.getImportObject();
    if (!capture && process.platform === "win32") {
        directoryFallback(imports.wasi_snapshot_preview1, () => instance.exports.memory.buffer);
    }
    const chunks = [];
    let total = 0;
    if (capture) {
        const api = imports.wasi_snapshot_preview1;
        const write = api.fd_write;
        api.fd_write = (fd, vectors, count, written) => {
            if (fd !== 1) return write(fd, vectors, count, written);
            const buffer = instance.exports.memory.buffer;
            const view = new DataView(buffer);
            let size = 0;
            for (let i = 0; i < count; i++) {
                const start = view.getUint32(vectors + i * 8, true);
                const len = view.getUint32(vectors + i * 8 + 4, true);
                total += len;
                if (total > 4 * 1024 * 1024 + 256) throw Error("Response too large");
                chunks.push(Buffer.from(new Uint8Array(buffer, start, len)));
                size += len;
            }
            view.setUint32(written, size, true);
            return 0;
        };
    }
    const instance = new WebAssembly.Instance(module, imports);
    return { status: wasi.start(instance), output: Buffer.concat(chunks).toString() };
}

if (mode === "serve") {
    const server = createServer({requestTimeout: 15000, headersTimeout: 10000}, async (req, res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy",
            "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        const reject = (code, message) => {
            req.resume();
            // A rejected upload can still be in flight when the socket closes.
            // Give HTTP/1.0 clients an explicit end to the response body.
            res.writeHead(code, {
                "Content-Type": "text/plain",
                "Content-Length": Buffer.byteLength(message),
                Connection: "close"
            }).end(message);
        };
        try {
            if (Buffer.byteLength(req.url) > 8192) return reject(414, "URL too long");
            const limit = 64 * 1024;
            if (Number(req.headers["content-length"]) > limit) return reject(413, "Body too large");
            let size = 0;
            const chunks = [];
            for await (const chunk of req.iterator({destroyOnReturn: false})) {
                size += chunk.length;
                if (size > limit) return reject(413, "Body too large");
                chunks.push(chunk);
            }
            let body;
            try {
                body = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(Buffer.concat(chunks));
            } catch {
                return reject(400, "Invalid UTF-8");
            }
            if (body.includes("\0")) return reject(400, "Invalid text");
            const { status, output } = run([req.method, req.url, req.headers["content-type"] || "", body], true);
            const header = /^([2-5]\d\d)\n(application\/json|text\/(?:html|css|javascript|plain))\n([A-Z, ]*)\n/.exec(output);
            if (status || !header) {
                throw Error("Invalid response from GRAN handler");
            }
            res.setHeader("Content-Type", header[2]);
            if (header[3]) res.setHeader("Allow", header[3]);
            res.writeHead(Number(header[1])).end(output.slice(header[0].length));
        } catch (err) {
            console.error(err);
            if (!res.destroyed && !res.headersSent) reject(500, "Internal error");
        }
    });
    server.listen(Number(args[0]), "127.0.0.1", () => {
        console.log("Listening on http://127.0.0.1:" + server.address().port);
    });
} else {
    process.exitCode = run(args).status;
}
