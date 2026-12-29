// JS host for trusted GRAN compiler output. Always use the worker wrapper
// for untrusted source: synchronous WebAssembly cannot interrupt a loop.
const encoder=new TextEncoder();
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
const bool=BigInt;
function fail(message) { throw Error(message); }

export function run(module,args=[],compiling=false) {
    let budget=compiling ? 128*1024*1024 : 8*1024*1024;
    let remaining=compiling ? 2*1024*1024 : 65536;
    const heap=[], literals=new Map(), output=[];
    function charge(n) {
        if ((budget-=n)<0) fail("aggregate budget exhausted");
    }
    function ref(value) {
        charge(48+(typeof value==="string" ? value.length*2 : 0));
        return BigInt(heap.push(value)-1);
    }
    const get=i=>heap[Number(i)];
    const cache=new Map();
    function utf8(i) {
        const s=get(i);
        if (!cache.has(s)) {
            if (cache.size>=16) cache.delete(cache.keys().next().value);
            cache.set(s,encoder.encode(s));
        }
        return cache.get(s);
    }
    function print(s) {
        if ((remaining-=encoder.encode(s).length+1)<0) fail("output budget exhausted");
        output.push(s+"\n");
    }
    const integer=s=>/^(0|[1-9][0-9]{0,18})$/.test(s) && BigInt(s)<=9223372036854775807n;
    const gran={
        printInt:n=>print(String(n)), printBool:n=>print(String(!!n)), printStr:i=>print(get(i)),
        argument:i=>ref(args[Number(i)-1]??""),
        literal(offset,size) {
            const key=offset+":"+size;
            if (!literals.has(key)) {
                const data=new Uint8Array(instance.exports.memory.buffer,Number(offset),Number(size));
                literals.set(key,ref(decoder.decode(data)));
            }
            return literals.get(key);
        },
        concat:(a,b)=>ref(get(a)+get(b)), eq:(a,b)=>bool(get(a)===get(b)),
        digits:n=>ref(String(n)), integerLiteral:i=>bool(integer(get(i))),
        number(i) {
            const s=get(i);
            if (!/^(0|-?[1-9][0-9]{0,18})$/.test(s)) fail("expected decimal integer");
            const n=BigInt(s);
            if (BigInt.asIntN(64,n)!==n) fail("Int overflow");
            return n;
        },
        finiteLiteral(i,single) {
            const n=Number(get(i));
            return bool(Number.isFinite(single ? Math.fround(n) : n));
        },
        bytes:i=>BigInt(utf8(i).length), byteAt:(i,j)=>BigInt(utf8(i)[Number(j)]??-1),
        cut(i,a,b) {
            const data=utf8(i);
            if (a<0n || b<a || b>data.length) fail("invalid byte range");
            return ref(decoder.decode(data.subarray(Number(a),Number(b))));
        },
        scalarText(n) {
            if (n<1n || n>0x10ffffn || (n>=0xd800n && n<=0xdfffn)) fail("invalid Unicode scalar");
            return ref(String.fromCodePoint(Number(n)));
        },
        compareText(a,b) {
            const x=utf8(a),y=utf8(b);
            for (let i=0;i<Math.min(x.length,y.length);i++)
                if (x[i]!==y[i]) return x[i]<y[i] ? -1n : 1n;
            return BigInt(Math.sign(x.length-y.length));
        },
        dictionary:()=>ref({map:new Map(),parts:[]}),
        lookup:(t,k)=>ref(get(t).map.get(get(k))??""),
        hasKey:(t,k)=>bool(get(t).map.has(get(k))),
        put(t,k,v) { charge(64); get(t).map.set(get(k),get(v)); },
        pushText(t,v) { charge(16+get(v).length*2); get(t).parts.push(get(v)); },
        finish:t=>ref(get(t).parts.join("")),
        fail:i=>fail(get(i)), empty:()=>ref([]),
        append(i,v) { charge(16*(get(i).length+1)); return ref([...get(i),v]); },
        len:i=>BigInt(get(i).length),
        index(i,j) {
            if (j<0n || j>=get(i).length) fail("index out of bounds");
            return get(i)[Number(j)];
        }
    };
    Object.setPrototypeOf(gran,null);
    const instance=new WebAssembly.Instance(module,{gran});
    instance.exports.main();
    return output.join("");
}

export function compile(compiler,source) {
    if (typeof source!=="string" || source.length>65536 || encoder.encode(source).length>65536 ||
        source.includes("\0") || !source.isWellFormed()) fail("invalid or oversized source");
    const hex=run(compiler,[source],true).trimEnd();
    if (!/^(?:[0-9a-f]{2})+$/.test(hex)) fail("invalid compiler output");
    const bytes=new Uint8Array(hex.length/2);
    for (let i=0;i<bytes.length;i++) bytes[i]=parseInt(hex.slice(i*2,i*2+2),16);
    if (!WebAssembly.validate(bytes)) fail("invalid emitted wasm");
    return bytes;
}
