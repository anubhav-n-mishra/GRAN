// The synchronous Node adapter isolates socket callbacks in a short-lived child.
function redisClient() {
    const [port,op,key,value]=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
    const socket=require("node:net").connect(port,"127.0.0.1");
    const fields=op==="SET"?[op,key,value]:[op,key];
    let buf=Buffer.alloc(0);
    const fail=()=>process.exit(1);
    const done=reply=>{socket.destroy();process.stdout.write(JSON.stringify(reply));};
    socket.on("error",fail);
    socket.on("connect",()=>socket.write("*"+fields.length+"\r\n"+
        fields.map(s=>"$"+Buffer.byteLength(s)+"\r\n"+s+"\r\n").join("")));
    socket.on("data",chunk=>{
        buf=Buffer.concat([buf,chunk]);
        const end=buf.indexOf("\r\n");
        if (end<0) { if (buf.length>512) fail(); return; }
        const header=buf.toString("utf8",0,end);
        if (op==="SET" && header==="+OK") return done({});
        if (op==="DEL" && /^:[01]$/.test(header)) return done({value:header.slice(1)});
        if (op!=="GET") return fail();
        if (header==="$-1") return done({nil:"1"});
        if (!/^\$\d{1,7}$/.test(header)) return fail();
        const n=Number(header.slice(1)),start=end+2;
        if (n>1048576) return fail();
        if (buf.length<start+n+2) return;
        if (buf.readUInt16BE(start+n)!==3338) return fail();
        const text=new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(buf.subarray(start,start+n));
        if (text.includes("\0")) return fail();
        done({value:text});
    });
}
function rt_hostRedis(port,op,key,value) {
    const r=rt_dictionary();
    if (port<1n || port>65535n || !["SET","DEL","GET"].includes(op) ||
        Buffer.byteLength(key)>4096 || Buffer.byteLength(value)>1048576) {
        rt_put(r,"error","invalid Redis request");return r;
    }
    const child=spawnSync(process.execPath,["-e","("+redisClient.toString()+")()"],{
        input:JSON.stringify([Number(port),op,key,value]),timeout:3500,maxBuffer:7*1048576,windowsHide:true
    });
    if (child.status!==0 || !child.stdout.length) rt_put(r,"error","Redis exchange failed");
    else for (const [k,v] of Object.entries(JSON.parse(child.stdout))) rt_put(r,k,v);
    return r;
}
