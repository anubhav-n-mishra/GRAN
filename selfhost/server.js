// Keep sockets in a worker so GRAN can poll from its synchronous call stack.
// Only complete requests cross the port. A separate channel acknowledges
// replies without consuming a queued request.
let serverState, serverGeneration=0;
function serverWorker() {
    const {workerData:{port,events,control,signals,generation}}=require("node:worker_threads");
    const http=require("node:http");
    const pending=new Map();
    let serial=0;
    function send(channel,index,data) {
        channel.postMessage(data);
        Atomics.add(signals,index,1);
        Atomics.notify(signals,index);
    }
    const ack=data=>send(control,1,data);
    const server=http.createServer({maxHeaderSize:8192,requestTimeout:10000},(req,res)=>{
        res.shouldKeepAlive=false;
        res.setHeader("Connection","close");
        res.setHeader("X-Content-Type-Options","nosniff");
        const reject=code=>{res.writeHead(code);res.end("invalid request");};
        if (req.headers["transfer-encoding"] || !req.url.startsWith("/")) return reject(400);
        if (Number(req.headers["content-length"])>65536) return reject(413);
        const parts=[];
        req.on("error",()=>res.destroy());
        req.on("data",data=>parts.push(data));
        req.on("end",()=>{
            let body;
            try { body=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(Buffer.concat(parts)); }
            catch { return reject(400); }
            if (body.includes("\0")) return reject(400);
            const id=String(generation*4294967296+(++serial));
            if (pending.size>=32) return reject(503);
            pending.set(id,res);
            res.deadline=setTimeout(()=>res.destroy(),30000);
            res.on("close",()=>{clearTimeout(res.deadline); pending.delete(id);});
            send(events,0,{id,method:req.method,path:req.url,type:req.headers["content-type"]||"",body});
        });
    });
    const channels=channelWorker(server,data=>send(events,0,data),()=>String(generation*4294967296+(++serial)));
    server.maxConnections=32;
    server.setTimeout(10000);
    server.on("checkContinue",(_,res)=>{res.writeHead(417,{Connection:"close"});res.end();});
    server.on("error",e=>ack(e.message));
    control.on("message",msg=>{
        if (msg.stop) {
            server.close();
            server.closeAllConnections();
            for (const s of channels.sockets.values()) s.socket.destroy();
            ack("");
            control.close();
            events.close();
            return;
        }
        if (msg.consumed) { channels.sockets.get(msg.id)?.read?.(); return; }
        if (channels.sockets.has(msg.id)) return ack(channels.handle(msg));
        const res=pending.get(msg.id);
        if (!res || res.destroyed) return ack("unknown or completed request");
        if (msg.op==="begin" && !res.headersSent && res.req.httpVersion==="1.1" && res.req.method!=="HEAD") {
            clearTimeout(res.deadline);
            res.setTimeout(60000,()=>res.destroy());
            res.writeHead(msg.status,{"Content-Type":msg.body,"Transfer-Encoding":"chunked"});
            res.flushHeaders();
            return ack("");
        }
        if (res.headersSent) {
            if (msg.op==="chunk") {
                if (res.writableLength+Buffer.byteLength(msg.body)>1048576) {
                    res.destroy();
                    return ack("stream output limit exceeded");
                }
                res.write(msg.body);
            } else if (msg.op==="end") { pending.delete(msg.id); res.end(); }
            else return ack("stream already open");
            return ack("");
        }
        if (msg.op) return ack("invalid channel operation");
        pending.delete(msg.id);
        const headers={"Content-Type":msg.type};
        if (msg.status!==204 && msg.status!==304) headers["Content-Length"]=Buffer.byteLength(msg.body);
        res.writeHead(msg.status,headers);
        res.end(msg.body);
        ack("");
    });
    server.listen(port,"127.0.0.1",()=>ack(server.address().port));
}
function serverReceive(state,index,ms) {
    const port=index ? state.control : state.events;
    const deadline=performance.now()+ms;
    const {receiveMessageOnPort}=require("node:worker_threads");
    for (;;) {
        const version=Atomics.load(state.signals,index);
        const packet=receiveMessageOnPort(port);
        if (packet) return packet.message;
        const remaining=deadline-performance.now();
        if (remaining<=0) return;
        // The preceding packet's notification may still be in flight.
        Atomics.wait(state.signals,index,version,remaining);
    }
}
function rt_hostListen(port) {
    const r=rt_dictionary();
    if (port<0n || port>65535n || serverState) { rt_put(r,"error","invalid port or server already listening"); return r; }
    const {Worker,MessageChannel}=require("node:worker_threads");
    const events=new MessageChannel(), control=new MessageChannel(), signals=new Int32Array(new SharedArrayBuffer(8));
    const worker=new Worker(channelWorker.toString()+"\n("+serverWorker.toString()+")()",{eval:true,
        workerData:{port:Number(port),events:events.port2,control:control.port2,signals,generation:++serverGeneration},
        transferList:[events.port2,control.port2]});
    worker.on("error",()=>{});
    worker.unref();
    const state={worker,events:events.port1,control:control.port1,signals};
    const bound=serverReceive(state,1,5000);
    if (typeof bound!=="number") {
        worker.terminate();
        rt_put(r,"error",bound||"cannot start HTTP worker");
    } else {
        serverState=state;
        rt_put(r,"port",String(bound));
    }
    return r;
}
function rt_hostPoll(ms) {
    const r=rt_dictionary();
    if (!serverState || ms<0n || ms>60000n) rt_put(r,"error","invalid server poll");
    else {
        const req=serverReceive(serverState,0,Number(ms));
        if (req?.event==="text") serverState.control.postMessage({consumed:true,id:req.id});
        if (req) for (const [k,v] of Object.entries(req)) rt_put(r,k,v);
    }
    return r;
}
function rt_hostReply(id,status,type,body) {
    if (!serverState || status<200n || status>599n || ((status===204n || status===304n) && body) ||
        !/^[ -~]{1,128}$/.test(type) || Buffer.byteLength(body)>1048576) return "invalid HTTP response";
    serverState.control.postMessage({id:String(id),status:Number(status),type,body});
    return serverReceive(serverState,1,5000) ?? "HTTP worker timeout";
}
function rt_hostStop() {
    if (!serverState) return;
    serverState.control.postMessage({stop:true});
    if (serverReceive(serverState,1,5000)===undefined) serverState.worker.terminate();
    serverState.events.close();
    serverState.control.close();
    serverState=undefined;
}
