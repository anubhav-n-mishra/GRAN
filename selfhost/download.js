// Each worker sends at most one unread 16 KiB chunk. Waiting for the
// acknowledgement also pauses the HTTP body's async iterator.
const downloads=new Map();
let downloadId=0n;
function downloadWorker() {
    const {workerData:{url,port,seconds}}=require("node:worker_threads");
    const {once}=require("node:events");
    let finished=false;
    const finish=msg=>{
        if (finished) return;
        finished=true;
        port.postMessage(msg);
        port.close();
    };
    const fail=()=>finish({error:"HTTP download failed"});
    try {
        const api=require(url.startsWith("https:")?"node:https":"node:http");
        const req=api.get(url,{agent:false},async res=>{
            if (res.statusCode>=400) { res.destroy(); return fail(); }
            try {
                for await (const chunk of res) {
                    for (let i=0;i<chunk.length;i+=16384) {
                        if (finished) return;
                        port.postMessage({bytes:Uint8Array.from(chunk.subarray(i,i+16384))});
                        await once(port,"message");
                    }
                }
                finish({eof:true});
            } catch { fail(); }
        });
        req.on("error",fail);
        const timer=setTimeout(()=>{req.destroy();fail();},seconds*1000);
        req.on("close",()=>clearTimeout(timer));
    } catch { fail(); }
}
function rt_hostDownload(url,seconds) {
    const r=rt_dictionary();
    if (downloads.size>=16 || seconds<1n || seconds>120n ||
        !/^https?:\/\//.test(url) || /[\x00-\x20\x7f"\\]/.test(url)) {
        rt_put(r,"error","invalid request or too many downloads"); return r;
    }
    const {Worker,MessageChannel}=require("node:worker_threads");
    const {port1,port2}=new MessageChannel();
    const worker=new Worker("("+downloadWorker.toString()+")()",{eval:true,
        workerData:{url,seconds:Number(seconds),port:port2},transferList:[port2]});
    worker.on("error",()=>{});
    worker.unref();
    downloads.set(++downloadId,{worker,port:port1,deadline:performance.now()+Number(seconds)*1000+3000});
    rt_put(r,"id",String(downloadId));
    return r;
}
function rt_hostReceive(r,id,cancel) {
    const d=downloads.get(id);
    if (!d) { rt_put(r,"error","closed download"); return []; }
    if (!cancel) {
        const msg=require("node:worker_threads").receiveMessageOnPort(d.port)?.message;
        if (!msg && performance.now()<d.deadline) { rt_put(r,"pending","1"); return []; }
        if (msg?.bytes) { d.port.postMessage(true); return Array.from(msg.bytes,BigInt); }
        if (!msg?.eof) rt_put(r,"error",msg?.error||"download timeout");
    }
    d.port.close();
    d.worker.terminate();
    downloads.delete(id);
    return [];
}
