// Runs inside the listener worker. Keep upgraded sockets separate from
// ServerResponse objects and bound unread messages by pausing each peer.
function channelWorker(server,emit,nextId) {
    const sockets=new Map();
    const {createHash}=require("node:crypto");
    server.on("upgrade",(req,socket,head)=>{
        const key=req.headers["sec-websocket-key"]||"";
        socket.on("error",()=>socket.destroy());
        if (req.method!=="GET" || req.httpVersion!=="1.1" || !req.url.startsWith("/") ||
            req.headers.upgrade?.toLowerCase()!=="websocket" ||
            !req.headers.connection?.split(",").some(s=>s.trim().toLowerCase()==="upgrade") ||
            req.headers["sec-websocket-version"]!=="13" || !/^[a-zA-Z0-9+/]{21}[AQgw]==$/.test(key) ||
            req.headers["transfer-encoding"] || Number(req.headers["content-length"]||0) || head.length) {
            return socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        }
        const id=nextId(),path=req.url;
        const state={socket,path,key,id,open:false,closing:false};
        sockets.set(id,state);
        socket.pause();
        socket.setTimeout(30000,()=>socket.destroy());
        socket.on("close",()=>{
            sockets.delete(id);
            if (state.open && !state.local) emit({id,path,event:"close"});
        });
        emit({id,path,event:"upgrade",method:"GET",body:"",type:""});
    });
    function frame(s,opcode,bytes) {
        const n=bytes.length;
        const header=Buffer.alloc(n<126 ? 2 : n<=65535 ? 4 : 10);
        header[0]=128|opcode;
        if (n<126) header[1]=n;
        else if (n<=65535) { header[1]=126; header.writeUInt16BE(n,2); }
        else { header[1]=127; header.writeBigUInt64BE(BigInt(n),2); }
        if (s.socket.writableLength+n+header.length>1048576) {
            s.socket.destroy();
            return "WebSocket output limit exceeded";
        }
        const packet=Buffer.concat([header,bytes]);
        if (opcode===8) { s.closing=true; s.socket.end(packet); }
        else s.socket.write(packet);
        return "";
    }
    function accept(s) {
        const {socket,id,path}=s;
        const key=createHash("sha1").update(s.key+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
            "Sec-WebSocket-Accept: "+key+"\r\n\r\n");
        socket.setTimeout(60000);
        s.open=true;
        let input=Buffer.alloc(0), size=0, fragmented=false;
        const message=Buffer.alloc(65536);
        const fail=code=>frame(s,8,Buffer.from([code>>8,code&255]));
        const decode=bytes=>new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(bytes);
        function read() {
            while (!s.closing && input.length>=2) {
                const op=input[0]&15,fin=!!(input[0]&128);
                if ((input[0]&112) || !(input[1]&128) || (op>=8 && !fin)) return fail(1002);
                let n=input[1]&127;
                const h=n<126 ? 2 : n===126 ? 4 : 10;
                if (op>=8 && h!==2) return fail(1002);
                if (input.length<h+4) break;
                if (h>2) {
                    n=h===4 ? input.readUInt16BE(2) : Number(input.readBigUInt64BE(2));
                    if (n<126 || (h===10 && (n<65536 || (input[2]&128)))) return fail(1002);
                }
                if (n>65536) return fail(1009);
                if (input.length<h+4+n) break;
                const payload=input.subarray(h+4,h+4+n);
                for (let i=0;i<n;i++) payload[i]^=input[h+(i%4)];
                input=input.subarray(h+4+n);
                if (op===8) {
                    if (n===1) return fail(1002);
                    if (n>=2) {
                        const code=payload.readUInt16BE(0);
                        if (code<1000 || code>=5000 || (code>=1015 && code<3000) ||
                            [1004,1005,1006].includes(code)) return fail(1002);
                        try { if (decode(payload.subarray(2)).includes("\0")) return fail(1007); }
                        catch { return fail(1007); }
                    }
                    return frame(s,8,payload);
                }
                if (op===9) { frame(s,10,payload); continue; }
                if (op===10) continue;
                if (op===2) return fail(1003);
                if (op!==(fragmented?0:1)) return fail(1002);
                if (size+n>65536) return fail(1009);
                payload.copy(message,size);
                size+=n;
                fragmented=!fin;
                if (fin) {
                    let body;
                    try { body=decode(message.subarray(0,size)); } catch { return fail(1007); }
                    if (body.includes("\0")) return fail(1007);
                    size=0;
                    socket.pause();
                    emit({id,path,event:"text",body});
                    return;
                }
            }
            if (!s.closing) socket.resume();
        }
        s.read=read;
        socket.on("data",bytes=>{input=Buffer.concat([input,bytes]); read();});
        socket.resume();
    }
    function handle(msg) {
        const s=sockets.get(msg.id);
        if (!s || s.closing || s.socket.destroyed) return "WebSocket is not open";
        if (!s.open && msg.op==="accept") { accept(s); return ""; }
        if (!s.open && !msg.op) {
            s.closing=true;
            s.socket.end("HTTP/1.1 "+msg.status+" Response\r\nConnection: close\r\nContent-Type: "+
                msg.type+"\r\nContent-Length: "+Buffer.byteLength(msg.body)+"\r\n\r\n"+msg.body);
            return "";
        }
        if (s.open && msg.op==="send") return frame(s,1,Buffer.from(msg.body));
        if (s.open && msg.op==="close") { s.local=true; return frame(s,8,Buffer.from([3,232])); }
        return "invalid WebSocket operation";
    }
    return {sockets,handle};
}
function rt_hostChannel(op,id,status,body) {
    if (!serverState) return "inactive server";
    if (op==="begin" && (status<200n || status>599n || [204n,205n,304n].includes(status) ||
        !/^[ -~]{1,128}$/.test(body))) return "invalid streaming response";
    if ((op==="chunk" && !body) || Buffer.byteLength(body)>65536) return "invalid payload size";
    serverState.control.postMessage({op,id:String(id),status:Number(status),body});
    return serverReceive(serverState,1,5000) ?? "HTTP worker timeout";
}
