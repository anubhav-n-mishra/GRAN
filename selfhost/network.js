// Workers let the synchronous GRAN program poll, wait or cancel independently.
const jobs=new Map();
let jobId=0n;
function rt_hostSleep(ms) {
    if (ms>0n && ms<=60000n) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Number(ms));
}
function clientWorker() {
    const {workerData:{method,url,body,seconds,port,signal}}=require("node:worker_threads");
    let finished=false;
    function send(value) {
        if (finished) return;
        finished=true;
        port.postMessage(value);
        Atomics.store(signal,0,1);
        Atomics.notify(signal,0);
        port.close();
    }
    function fail() { send({error:"HTTP transfer failed"}); }
    try {
        const api=require(url.startsWith("https:")?"node:https":"node:http");
        const payload=["POST","PUT","PATCH"].includes(method);
        const headers=payload?{"Content-Type":"application/json","Content-Length":Buffer.byteLength(body)}:{};
        const req=api.request(url,{method,headers,agent:false},res=>{
            const chunks=[];
            let size=0;
            res.on("error",fail);
            res.on("data",chunk=>{
                if ((size+=chunk.length)>8388608) { fail(); res.destroy(); }
                else chunks.push(chunk);
            });
            res.on("end",()=>{
                try {
                    const text=new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));
                    if (text.includes("\0")) return fail();
                    send({status:String(res.statusCode),body:text});
                } catch { fail(); }
            });
        });
        req.on("error",fail);
        const timer=setTimeout(()=>req.destroy(Error("timeout")),seconds*1000);
        req.on("close",()=>clearTimeout(timer));
        req.end(payload ? body : undefined);
    } catch { fail(); }
}
function rt_hostLaunch(method,url,body,seconds) {
    const r=rt_dictionary();
    if (jobs.size>=16 || !["GET","POST","PUT","DELETE","PATCH"].includes(method) ||
        seconds<1n || seconds>120n || !/^https?:\/\//.test(url) || /[\x00-\x20\x7f"\\]/.test(url)) {
        rt_put(r,"error","invalid request or too many HTTP jobs");
        return r;
    }
    const {Worker,MessageChannel}=require("node:worker_threads");
    const {port1,port2}=new MessageChannel(),signal=new Int32Array(new SharedArrayBuffer(4));
    const worker=new Worker("("+clientWorker.toString()+")()",{eval:true,
        workerData:{method,url,body,seconds:Number(seconds),port:port2,signal},transferList:[port2]});
    worker.on("error",()=>{});
    worker.unref();
    jobs.set(++jobId,{worker,port:port1,signal,deadline:Date.now()+Number(seconds)*1000+3000});
    rt_put(r,"id",String(jobId));
    return r;
}
function rt_hostJob(id,mode) {
    const r=rt_dictionary(),job=jobs.get(id);
    if (!job) { rt_put(r,"error","unknown HTTP job"); return r; }
    if (mode!==2n) {
        if (mode===1n) Atomics.wait(job.signal,0,0,Math.max(0,job.deadline-Date.now()));
        const packet=require("node:worker_threads").receiveMessageOnPort(job.port);
        if (!packet && mode===0n && Date.now()<job.deadline) return r;
        for (const [k,v] of Object.entries(packet?.message ?? {error:"HTTP transfer failed"})) rt_put(r,k,v);
    }
    job.port.close();
    job.worker.terminate();
    jobs.delete(id);
    return r;
}
