const streamSlots = new Map();
let streamId = 0n;
function rt_hostStream(mode,id,value) {
    const r=rt_dictionary(), s=streamSlots.get(id);
    try {
        if (!id) {
            if (!["r","w","a"].includes(mode) || streamSlots.size>=64) throw Error("cannot open stream");
            const fd=fs.openSync(value,mode);
            streamSlots.set(++streamId,{fd,input:mode==="r",pos:0});
            rt_put(r,"id",String(streamId));
        } else if (!s) throw Error("closed stream");
        else if (mode==="close") {
            streamSlots.delete(id);
            fs.closeSync(s.fd);
        } else if (mode==="line" && s.input) {
            // Explicit offsets let binary reads resume immediately after LF.
            const buf=Buffer.allocUnsafe(65536);
            let n=0;
            while (n<buf.length) {
                const got=fs.readSync(s.fd,buf,n,Math.min(4096,buf.length-n),s.pos+n);
                if (!got) break;
                const lf=buf.subarray(n,n+got).indexOf(10);
                n+=lf<0 ? got : lf+1;
                if (lf>=0) break;
            }
            s.pos+=n;
            if (n===65536 && buf[n-1]!==10 && fs.readSync(s.fd,Buffer.alloc(1),0,1,s.pos))
                throw Error("invalid or oversized line");
            rt_put(r,"line",hostText(buf.subarray(0,n)));
        } else if (mode==="text" && !s.input) fs.writeFileSync(s.fd,value);
        else if (mode==="flush" && !s.input) fs.fsyncSync(s.fd);
        else throw Error("wrong stream mode");
    } catch(e) { rt_put(r,"error",e.message); }
    return r;
}
function rt_hostChunk(r,id,n) {
    const s=streamSlots.get(id);
    try {
        if (!s?.input || n<1n || n>65536n) throw Error("expected readable stream and 1..65536 bytes");
        const buf=Buffer.allocUnsafe(Number(n));
        const used=fs.readSync(s.fd,buf,0,buf.length,s.pos);
        s.pos+=used;
        return Array.from(buf.subarray(0,used),BigInt);
    } catch(e) { rt_put(r,"error",e.message); return []; }
}
function rt_hostSend(id,data) {
    const s=streamSlots.get(id);
    if (!s || s.input || data.length>65536) return "expected writable stream and at most 65536 bytes";
    if (data.some(n=>n<0n || n>255n)) return "byte outside 0..255";
    try { fs.writeFileSync(s.fd,Buffer.from(data.map(Number))); return ""; }
    catch(e) { return e.message; }
}
