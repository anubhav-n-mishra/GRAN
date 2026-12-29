import {compile,run} from "./runtime.mjs";

async function execute({compiler,source,args}) {
    try {
        const start=performance.now();
        const bytes=compile(compiler,source);
        const emitted=performance.now();
        const module=await WebAssembly.compile(bytes);
        const ready=performance.now();
        const stdout=run(module,args);
        return {stdout,bytes,emitMs:emitted-start,validateAndCompileMs:ready-emitted,runMs:performance.now()-ready};
    } catch (err) { return {error:String(err.message).slice(0,4096)}; }
}

if (typeof self!=="undefined") {
    self.onmessage=async e=>self.postMessage(await execute(e.data));
} else {
    const {parentPort}=await import("node:worker_threads");
    parentPort.once("message",async data=>parentPort.postMessage(await execute(data)));
}
