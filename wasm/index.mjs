// Accept a trusted compiler WebAssembly.Module, never a user-supplied module.
// A fresh worker owns both instances and all runtime handles for one request.
export async function solve(compiler,source,{args=[],timeout=2000}={}) {
    if (!(compiler instanceof WebAssembly.Module)) throw Error("expected compiler module");
    if (typeof source!=="string" || source.length>65536) throw Error("invalid or oversized source");
    if (!Array.isArray(args) || args.length>256 ||
        args.some(s=>typeof s!=="string" || s.length>65536 || s.includes("\0") || !s.isWellFormed()) ||
        args.join("").length>65536) throw Error("invalid arguments");
    if (!Number.isInteger(timeout) || timeout<1 || timeout>30000) throw Error("invalid timeout");
    const url=new URL("./worker.mjs",import.meta.url);
    const browser=typeof Worker!=="undefined";
    const worker=browser ? new Worker(url,{type:"module"}) :
        new (await import("node:worker_threads")).Worker(url,{resourceLimits:{maxOldGenerationSizeMb:192}});
    let timer;
    try {
        return await new Promise((resolve,reject)=>{
            timer=setTimeout(()=>reject(Error("wasm timeout")),timeout);
            const receive=data=>data.error!==undefined ? reject(Error(data.error)) : resolve(data);
            if (browser) {
                worker.onmessage=e=>receive(e.data);
                worker.onerror=e=>reject(Error(e.message));
            } else {
                worker.once("message",receive);
                worker.once("error",reject);
                worker.once("exit",()=>reject(Error("worker stopped")));
            }
            worker.postMessage({compiler,source,args});
        });
    } finally {
        clearTimeout(timer);
        await worker.terminate();
    }
}
