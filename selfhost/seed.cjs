"use strict";
let fuel, words, remaining, depth;
function reset() {
    fuel = 1000000;
    words = remaining = 1048576;
    depth = 0;
}
function tick() {
    if (--fuel < 0) throw Error("instruction budget exhausted");
}
function allocate(data, size = data.length + 1) {
    if ((words -= size) < 0) throw Error("aggregate budget exhausted");
    return data;
}
function checked(n, type) {
    if (type === "Int") {
        if (BigInt.asIntN(64, n) !== n) throw Error("Int overflow");
    } else if (BigInt.asUintN(type === "Byte" ? 8 : 64, n) !== n) {
        throw Error("unsigned overflow");
    }
    return n;
}
function divide(a, b, remainder) {
    if (!b) throw Error("division by zero");
    if (a === -9223372036854775808n && b === -1n) throw Error("Int overflow");
    return remainder ? a % b : a / b;
}
function index(list, i) {
    if (i < 0n || i >= list.length) throw Error("index out of bounds");
    return list[Number(i)];
}
function extract(result, ok) {
    if (result[0] !== ok) throw Error("invalid Result variant");
    return result[1];
}
function decimal(n, digits) {
    if (!Number.isFinite(n)) return Number.isNaN(n) ? "NaN" : n < 0 ? "-inf" : "inf";
    if (Object.is(n, -0)) return "-0";
    const [mantissa, exponent] = n.toExponential(digits - 1).split("e");
    const power = Number(exponent);
    const trim = text => text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
    return power < -4 || power >= digits
        ? trim(mantissa) + "e" + power
        : trim(n.toFixed(digits - 1 - power));
}
function output(value, type) {
    const line = typeof value === "number" ? decimal(value, type === "F32" ? 9 : 17) : String(value);
    if ((remaining -= new TextEncoder().encode(line).length + 1) < 0) throw Error("output exceeds 1 MiB");
    console.log(line);
}

// Host primitives for the portable profile. String offsets are UTF-8 bytes.
function rt_fail(message) { throw new Error(message); }
const rt_concat = (a, b) => a + b;
const rt_digits = String;
const rt_asFloat = Number;
const rt_decimalValue = Number;
const rt_magnitude = n => n < 0n ? -n : n;
const rt_eq = (a, b) => a === b;
const rt_printInt = n => console.log(String(n));
const rt_printStr = rt_printInt, rt_printBool = rt_printInt;
const rt_printUInt = rt_printInt;
const rt_f32 = Math.fround;
// Use the same decimal conversion and width as the generated expression.
function rt_finiteLiteral(s, single) {
    const value = Number(s);
    return Number.isFinite(single ? Math.fround(value) : value);
}
const rt_printF32 = n => console.log(decimal(n,9));
const rt_printF64 = n => console.log(decimal(n,17));
const rt_apply = (fn,x) => fn(x);
const rt_len = xs => BigInt(xs.length);
const rt_index = index;
const rt_append = (xs, n) => [...xs, n];
const rt_Byte_add = (a,b) => checked(a+b, "Byte");
const rt_Byte_sub = (a,b) => checked(a-b, "Byte");
const rt_Byte_mul = (a,b) => checked(a*b, "Byte");
const rt_UInt_add = (a,b) => checked(a+b, "UInt");
const rt_UInt_sub = (a,b) => checked(a-b, "UInt");
const rt_UInt_mul = (a,b) => checked(a*b, "UInt");
const rt_Byte_div = (a,b) => divide(a,b,false), rt_UInt_div = rt_Byte_div;
const rt_Byte_rem = (a,b) => divide(a,b,true), rt_UInt_rem = rt_Byte_rem;
const rt_add = (a, b) => checked(a + b, "Int");
const rt_sub = (a, b) => checked(a - b, "Int");
const rt_mul = (a, b) => checked(a * b, "Int");
const rt_neg = n => checked(-n, "Int");
const rt_div = (a, b) => divide(a, b, false);
const rt_rem = (a, b) => divide(a, b, true);
function rt_integerLiteral(s) {
    return /^(0|[1-9][0-9]{0,18})$/.test(s) && BigInt(s) <= 9223372036854775807n;
}
function rt_number(s) {
    if (!/^(0|-?[1-9][0-9]{0,18})$/.test(s)) rt_fail("expected decimal integer");
    return checked(BigInt(s), "Int");
}
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true});
const encoded = new Map();
function utf8(s) {
    if (s.length < 128) return encoder.encode(s);
    if (!encoded.has(s)) {
        if (encoded.size >= 8) encoded.delete(encoded.keys().next().value);
        encoded.set(s, encoder.encode(s));
    }
    return encoded.get(s);
}
const rt_bytes = s => BigInt(utf8(s).length);
const rt_byteAt = (s, i) => BigInt(utf8(s)[Number(i)] ?? -1);
function rt_cut(s, start, end) {
    const b = utf8(s);
    if (start < 0n || end < start || end > b.length) rt_fail("invalid byte range");
    return decoder.decode(b.subarray(Number(start), Number(end)));
}
const rt_dictionary = () => ({ map: new Map(), parts: [] });
const rt_lookup = (t, k) => t.map.get(k) ?? "";
const rt_hasKey = (t, k) => t.map.has(k);
function rt_scalarText(n) {
    if (n < 1n || n > 0x10ffffn || (n >= 0xd800n && n <= 0xdfffn))
        rt_fail("invalid or NUL Unicode scalar");
    return String.fromCodePoint(Number(n));
}
function rt_compareText(a,b) {
    const x=utf8(a), y=utf8(b);
    for (let i=0;i<Math.min(x.length,y.length);i++)
        if (x[i] !== y[i]) return x[i]<y[i] ? -1n : 1n;
    return BigInt(Math.sign(x.length-y.length));
}
function rt_put(t, k, v) { t.map.set(k, v); }
function rt_pushText(t, v) { t.parts.push(v); }
const rt_finish = t => t.parts.join("");

// Node host for standalone programs. No parser, build tool or npm packages.
const fs = require("node:fs"), path = require("node:path");
const { spawnSync } = require("node:child_process");
process.on("uncaughtException", err => {
    console.error(err.message);
    process.exitCode = 1;
});
const rt_argument = n => process.argv[Number(n) + 1] ?? "";
function rt_readText(file) {
    const text = decoder.decode(fs.readFileSync(file));
    if (text.includes("\0")) rt_fail("NUL in " + file);
    return text;
}
function rt_saveText(file, text) { fs.writeFileSync(file, text, {flag:"wx"}); }
function rt_runtimeFree() { return false; }
function rt_independent() { return false; }
function rt_machineTarget() {
    const os=({win32:"windows",darwin:"macos",linux:"linux"})[process.platform];
    return os && ["arm64","x64"].includes(process.arch) ? "--"+os+"-"+process.arch : "";
}
function rt_runImage(hex) {
    if (!rt_machineTarget()) rt_fail("unsupported native host");
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran-native-"));
    try {
        const out=path.join(dir,process.platform==="win32"?"app.exe":"app");
        rt_saveHex(out,hex);
        const r=spawnSync(out,[],{stdio:"inherit"});
        if (r.error) throw r.error;
        process.exitCode=r.status??1;
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
function rt_saveHex(file, hex) {
    if (hex.length%2 || /[^0-9a-f]/.test(hex)) rt_fail("invalid binary image");
    fs.writeFileSync(file,Buffer.from(hex,"hex"),{flag:"wx",mode:0o700});
}
function rt_saveBinary(file, data) {
    const bytes = Buffer.from(Array.from({length:data.length},(_,i)=>{
        const byte=rt_index(data,BigInt(i));
        if (byte<0n || byte>255n) rt_fail("invalid binary byte");
        return Number(byte);
    }));
    fs.writeFileSync(file,bytes,{flag:"wx",mode:0o700});
}
const rt_resourceRoot = path.resolve(process.env.GRAN_HOME || process.cwd());
function rt_resource(file) {
    return rt_readText(path.join(rt_resourceRoot, file)).replaceAll("\r\n", "\n");
}
// Keep stdin available to console::stdin_text. Running from a file also
// avoids the command-line size limit for programs using bundled modules.
function rt_executeJS(code) {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "gran-run-"));
    const file = path.join(dir, "run.cjs");
    try {
        rt_saveText(file,code);
        const result = spawnSync(process.execPath,[file],{stdio:"inherit"});
        if (result.error) throw result.error;
        process.exitCode = result.status ?? 1;
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
function rt_linkNative(dest, code) {
    const dir = fs.mkdtempSync(path.join(path.dirname(path.resolve(dest)), ".gran-link-"));
    const out = path.join(dir, process.platform === "win32" ? "program.exe" : "program");
    try {
        const libs = process.platform === "win32" && code.startsWith("#define GRAN_SERVER 1\n") ? ["-lws2_32"] : [];
        const run = spawnSync(process.env.CC || "gcc", ["-x","c","-std=c11","-O2","-o",out,"-",...libs],
            {input: code, stdio:["pipe","inherit","inherit"]});
        if (run.error) throw run.error;
        if (run.status !== 0) rt_fail("native build failed");
        fs.copyFileSync(out, dest, fs.constants.COPYFILE_EXCL);
    } finally {
        fs.rmSync(dir, {recursive:true, force:true});
    }
}

// Synchronous CLI host. No file or network operation runs during checking.
const rt_hostArgc = () => BigInt(process.argv.length - 1);
const rt_hostError = text => console.error(text);
function rt_hostExchange(frame) {
    if (/[\n\r]/.test(frame)) rt_fail("invalid desktop frame");
    fs.writeFileSync(1,frame+"\n");
    const buf=Buffer.allocUnsafe(1048577);
    for (let i=0;i<buf.length;i++) {
        if (!fs.readSync(0,buf,i,1,null)) return "";
        if (buf[i]===10) return hostText(buf.subarray(0,i)).replace(/\r$/,"");
    }
    rt_fail("invalid desktop event");
}
function hostText(data) {
    if (data.includes(0)) throw Error("NUL in text");
    return decoder.decode(data);
}
function rt_hostRead(status, file, stdin) {
    try { return hostText(fs.readFileSync(stdin ? 0 : file)); }
    catch (e) {
        rt_put(status,"error",e.code && e.code !== "ERR_ENCODING_INVALID_ENCODED_DATA"
            ? "cannot read "+file : "invalid UTF-8 or NUL in text");
        return "";
    }
}
function rt_hostReadBytes(status, file) {
    try { return Array.from(fs.readFileSync(file), BigInt); }
    catch { rt_put(status,"error","cannot read "+file); return []; }
}
function rt_hostWrite(file, value, append) {
    try { fs.writeFileSync(file, value, {flag: append ? "a" : "w"}); return ""; }
    catch { return "cannot write "+file; }
}
function rt_hostWriteBytes(file, values, append) {
    if (values.some(n=>n<0n || n>255n)) return "byte outside 0..255";
    return rt_hostWrite(file, Buffer.from(values.map(Number)), append);
}
function rt_hostEntries(items, dir) {
    try {
        const names = fs.readdirSync(dir, {encoding:"buffer"}).sort(Buffer.compare);
        const prefix = dir.endsWith("/") || dir.endsWith(path.sep) ? dir : dir+"/";
        names.forEach((name,i)=>rt_put(items,String(i),prefix+hostText(name)));
        rt_put(items,"length",String(names.length));
        return "";
    } catch { return "cannot list "+dir; }
}
function rt_hostHttp(method,url,body,seconds) {
    const result = rt_dictionary();
    function error(message) { rt_put(result,"error",message); return result; }
    if (!["GET","POST","PUT","PATCH","DELETE"].includes(method) ||
        seconds < 1n || seconds > 120n || !/^https?:\/\//.test(url) ||
        /[\x00-\x20\x7f"\\]/.test(url)) return error("invalid HTTP request");
    const args = ["-q","--silent","--globoff","--proto","=http,https","--max-time",String(seconds),
        "--max-filesize","8388608","--write-out","%{http_code}","--request",method];
    if (["POST","PUT","PATCH"].includes(method))
        args.push("--header","Content-Type:application/json","--data-binary","@-");
    args.push("--url",url);
    const curl = process.platform === "win32"
        ? path.join(process.env.SystemRoot, "System32", "curl.exe") : "curl";
    const child = spawnSync(curl,args,{input:body,maxBuffer:8388611,windowsHide:true});
    if (child.error || child.status !== 0) return error("HTTP transfer failed (check curl, URL, timeout and size)");
    try {
        const text = hostText(child.stdout);
        if (!/[1-5][0-9]{2}$/.test(text)) return error("invalid HTTP status");
        rt_put(result,"status",text.slice(-3));
        rt_put(result,"body",text.slice(0,-3));
        return result;
    } catch { return error("invalid UTF-8 or NUL in text"); }
}

function rt_hostKind(file) {
    const s=fs.lstatSync(file,{throwIfNoEntry:false});
    return !s ? "" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other";
}
function rt_hostMkdir(dir) { fs.mkdirSync(dir,{mode:0o700}); return ""; }
function rt_hostEnter(dir) { process.chdir(dir); return ""; }
function rt_hostReal(dir) { return fs.realpathSync(dir).split(path.sep).join("/"); }
function rt_hostReadSmall(file) {
    if (fs.statSync(file).size>1048576) rt_fail("oversized file "+file);
    return hostText(fs.readFileSync(file));
}
function rt_hostReplace(file,text) {
    const tmp=file+".tmp."+require("node:crypto").randomUUID();
    fs.writeFileSync(tmp,text,{flag:"wx",mode:0o600});
    try { fs.renameSync(tmp,file); } finally { fs.rmSync(tmp,{force:true}); }
    return "";
}
function rt_hostPageHash(hex) {
    if(hex.length%2 || /[^0-9a-f]/.test(hex)) rt_fail("invalid page data");
    return require("node:crypto").createHash("sha256").update(Buffer.from(hex,"hex")).digest("hex");
}
function rt_hostSha256(text) {
    return require("node:crypto").createHash("sha256").update(text).digest("hex");
}

// The compiler owns test discovery and reporting. This host only executes
// one generated program and returns its exit status.
function rt_hostRunTest(code,mode) {
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran-case-"));
    const file=path.join(dir,mode==="--js"?"test.cjs":process.platform==="win32"?"test.exe":"test");
    try {
        if (mode==="--js") rt_saveText(file,code);
        else if (mode==="--native") rt_linkNative(file,code);
        else rt_fail("unsupported test target");
        const [cmd,...args]=mode==="--js"?[process.execPath,file]:[file];
        const result=spawnSync(cmd,args,{stdio:"inherit",timeout:30000,windowsHide:true});
        if (result.error) throw result.error;
        return BigInt(result.status??1);
    } finally { fs.rmSync(dir,{force:true,recursive:true}); }
}
// Bridge synchronous GRAN to Node's HTTPS transport. The URL is data, never
// part of the program. Keep the 1 MiB bound even without Content-Length.
function rt_hostFetch(url) {
    async function request() {
        const response=await fetch(process.argv[1],{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(15000)});
        if (response.status!==200) throw Error("HTTP "+response.status);
        let length=0;
        for await (const chunk of response.body) {
            length+=chunk.length;
            if (length>1048576) throw Error("oversized package");
            process.stdout.write(chunk);
        }
    }
    const result=rt_dictionary();
    const code="("+request.toString()+")().catch(e=>{console.error(e.message);process.exitCode=1})";
    const child=spawnSync(process.execPath,["-e",code,"--",url],{timeout:20000,maxBuffer:1048576,windowsHide:true});
    if (child.error || child.status!==0) rt_put(result,"error",child.stderr?.toString().trim()||"HTTPS transfer failed");
    else {
        rt_put(result,"status","200");
        rt_put(result,"body",hostText(child.stdout));
    }
    return result;
}

function g_Expr(m_kind,m_code){return {m_kind,m_code};}
function module_fn_0(p_t) {
let v3 = rt_lookup(p_t, "pc");
let v4 = rt_number(v3);
return v4;
}
function module_fn_1(p_t, p_b) {
let v7 = rt_lookup(p_t, "pc");
let v8 = g_key("code", v7);
let v9 = rt_digits(p_b);
rt_put(p_t, v8, v9);
let v10 = module_fn_0(p_t);
let v11 = rt_add(v10, 1n);
let v12 = rt_digits(v11);
rt_put(p_t, "pc", v12);
}
function module_fn_2(p_t, p_value, p_width) {
let v15 = p_value;
let v16 = 0n;
while (true) {
if (!((v16<p_width))) break;
let v18 = rt_rem(v15, 256n);
let v19 = rt_add(v18, 256n);
let v20 = rt_rem(v19, 256n);
let v21 = v20;
module_fn_1(p_t, v21);
let v22 = rt_sub(v15, v21);
let v23 = rt_div(v22, 256n);
v15 = v23;
let v24 = rt_add(v16, 1n);
v16 = v24;
}
}
function module_fn_3(p_b) {
let v27 = g_digit(p_b);
if (v27) {
let v29 = rt_sub(p_b, 48n);
return v29;
}
let v30 = (p_b>=97n);
if (v30) {
v30 = (p_b<=102n); }
if (v30) {
let v32 = rt_sub(p_b, 87n);
return v32;
}
rt_fail("internal x64 encoding error");
return 0n;
}
function module_fn_4(p_t, p_s) {
let v35 = 0n;
while (true) {
let v36 = rt_bytes(p_s);
if (!((v35<v36))) break;
let v38 = rt_byteAt(p_s, v35);
let v39 = module_fn_3(v38);
let v40 = rt_mul(v39, 16n);
let v41 = rt_add(v35, 1n);
let v42 = rt_byteAt(p_s, v41);
let v43 = module_fn_3(v42);
let v44 = rt_add(v40, v43);
module_fn_1(p_t, v44);
let v45 = rt_add(v35, 2n);
v35 = v45;
}
}
function module_fn_5(p_t, p_target) {
let v48 = module_fn_0(p_t);
let v49 = rt_sub(p_target, v48);
let v50 = rt_sub(v49, 4n);
module_fn_2(p_t, v50, 4n);
}
function module_fn_6(p_t, p_at) {
let v53 = module_fn_0(p_t);
let v54 = v53;
let v55 = rt_digits(p_at);
rt_put(p_t, "pc", v55);
module_fn_5(p_t, v54);
let v56 = rt_digits(v54);
rt_put(p_t, "pc", v56);
}
function module_fn_7(p_t, p_op) {
let v59 = rt_eq(p_op, "+");
if (!v59) {
v59 = rt_eq(p_op, "-"); }
let v60 = v59;
if (!v60) {
v60 = rt_eq(p_op, "*"); }
if (v60) {
if (rt_eq(p_op, "+")) {
module_fn_4(p_t, "4801c8");
}
if (rt_eq(p_op, "-")) {
module_fn_4(p_t, "4829c8");
}
if (rt_eq(p_op, "*")) {
module_fn_4(p_t, "480fafc1");
}
module_fn_4(p_t, "0f80");
module_fn_5(p_t, 5n);
}
else {
module_fn_4(p_t, "4839c8");
if (rt_eq(p_op, "==")) {
module_fn_4(p_t, "0f94");
}
else {
if (rt_eq(p_op, "!=")) {
module_fn_4(p_t, "0f95");
}
else {
if (rt_eq(p_op, "<")) {
module_fn_4(p_t, "0f9c");
}
else {
if (rt_eq(p_op, "<=")) {
module_fn_4(p_t, "0f9e");
}
else {
if (rt_eq(p_op, ">")) {
module_fn_4(p_t, "0f9f");
}
else {
if (rt_eq(p_op, ">=")) {
module_fn_4(p_t, "0f9d");
}
else {
let v73 = rt_concat("unsupported x64 operator ", p_op);
g_error(p_t, v73);
}
}
}
}
}
}
module_fn_4(p_t, "c0480fb6c0");
}
}
function module_fn_8(p_t, p_name) {
let v76 = g_key("slot", p_name);
let v77 = v76;
let v78 = rt_lookup(p_t, v77);
if (rt_eq(v78, "")) {
let v80 = rt_concat("unsupported x64 operand ", p_name);
g_error(p_t, v80);
}
let v81 = rt_lookup(p_t, v77);
let v82 = rt_number(v81);
let v83 = rt_sub(0n, v82);
module_fn_2(p_t, v83, 4n);
}
function module_fn_9(p_t, p_minRank) {
let v86 = "Int";
let v87 = g_accept(p_t, "(");
if (v87) {
let v89 = module_fn_9(p_t, 1n);
v86 = v89;
g_requireToken(p_t, ")");
}
else {
let v90 = g_accept(p_t, "-");
if (v90) {
let v92 = module_fn_9(p_t, 7n);
v86 = v92;
module_fn_4(p_t, "48f7d80f80");
module_fn_5(p_t, 5n);
}
else {
let v93 = g_peek(p_t);
let v94 = rt_byteAt(v93, 0n);
let v95 = g_digit(v94);
if (v95) {
let v97 = g_take(p_t);
let v98 = rt_number(v97);
let v99 = v98;
if ((v99==0n)) {
module_fn_4(p_t, "31c0");
}
else {
if ((v99<=4294967295n)) {
module_fn_4(p_t, "b8");
module_fn_2(p_t, v99, 4n);
}
else {
module_fn_4(p_t, "48b8");
module_fn_2(p_t, v99, 8n);
}
}
}
else {
let v104 = g_identifier(p_t);
let v105 = v104;
module_fn_4(p_t, "488b85");
module_fn_8(p_t, v105);
let v106 = g_key("xkind", v105);
let v107 = rt_lookup(p_t, v106);
v86 = v107;
}
}
}
while (true) {
let v108 = g_peek(p_t);
let v109 = g_precedence(v108);
if (!((v109>=p_minRank))) break;
let v111 = g_take(p_t);
let v112 = v111;
module_fn_4(p_t, "50");
let v113 = g_precedence(v112);
let v114 = rt_add(v113, 1n);
let v115 = module_fn_9(p_t, v114);
let v116 = v115;
module_fn_4(p_t, "4889c158");
module_fn_7(p_t, v112);
let v117 = g_precedence(v112);
if ((v117<5n)) {
v86 = "Bool";
}
}
return v86;
}
function module_fn_10(p_t) {
g_requireToken(p_t, "{");
while (true) {
let v121 = g_accept(p_t, "}");
if (!((!v121))) break;
let v123 = g_peek(p_t);
let v124 = rt_eq(v123, "while");
if (!v124) {
let v125 = g_peek(p_t);
v124 = rt_eq(v125, "if"); }
if (v124) {
let v127 = g_take(p_t);
let v128 = rt_eq(v127, "while");
let v129 = module_fn_0(p_t);
let v130 = v129;
let v131 = module_fn_9(p_t, 1n);
module_fn_4(p_t, "4885c00f84");
let v132 = module_fn_0(p_t);
let v133 = v132;
module_fn_2(p_t, 0n, 4n);
module_fn_10(p_t);
if (v128) {
module_fn_4(p_t, "e9");
module_fn_5(p_t, v130);
}
let v135 = (!v128);
if (v135) {
let v136 = g_accept(p_t, "else");
v135 = v136; }
if (v135) {
module_fn_4(p_t, "e9");
let v138 = module_fn_0(p_t);
let v139 = v138;
module_fn_2(p_t, 0n, 4n);
module_fn_6(p_t, v133);
module_fn_10(p_t);
module_fn_6(p_t, v139);
}
else {
module_fn_6(p_t, v133);
}
}
else {
let v141 = g_accept(p_t, "print");
if (v141) {
g_requireToken(p_t, "(");
let v143 = module_fn_9(p_t, 1n);
if (!rt_eq(v143, "Int")) {
g_error(p_t, "x64 print requires Int");
}
g_requireToken(p_t, ")");
g_requireToken(p_t, ";");
module_fn_4(p_t, "e8");
let v145 = rt_lookup(p_t, "printer");
let v146 = rt_number(v145);
module_fn_5(p_t, v146);
}
else {
let v148 = g_accept(p_t, "let");
let v149 = v148;
if (!v149) {
let v150 = g_accept(p_t, "var");
v149 = v150; }
let v151 = v149;
let v152 = g_identifier(p_t);
let v153 = v152;
let v154 = v151;
if (v154) {
let v155 = g_accept(p_t, ":");
v154 = v155; }
if (v154) {
g_requireToken(p_t, "Int");
}
let v157 = g_take(p_t);
let v158 = v157;
if (!rt_eq(v158, "=")) {
let v160 = !rt_eq(v158, "+=");
if (v160) {
v160 = !rt_eq(v158, "-="); }
let v161 = v160;
if (v161) {
v161 = !rt_eq(v158, "*="); }
if (v161) {
g_error(p_t, "unsupported x64 statement");
}
module_fn_4(p_t, "488b85");
module_fn_8(p_t, v153);
module_fn_4(p_t, "50");
}
let v163 = module_fn_9(p_t, 1n);
let v164 = v163;
g_requireToken(p_t, ";");
if (!rt_eq(v158, "=")) {
module_fn_4(p_t, "4889c158");
let v166 = rt_cut(v158, 0n, 1n);
module_fn_7(p_t, v166);
}
if (v151) {
let v168 = g_key("slot", v153);
let v169 = v168;
let v170 = rt_lookup(p_t, v169);
if (!rt_eq(v170, "")) {
g_error(p_t, "x64 requires unique local names");
}
let v172 = rt_lookup(p_t, "frame");
let v173 = rt_number(v172);
let v174 = rt_add(v173, 8n);
let v175 = v174;
if ((v175>4096n)) {
g_error(p_t, "x64 frame exceeds 512 locals");
}
let v177 = rt_digits(v175);
rt_put(p_t, "frame", v177);
let v178 = rt_digits(v175);
rt_put(p_t, v169, v178);
let v179 = g_key("xkind", v153);
rt_put(p_t, v179, v164);
}
module_fn_4(p_t, "488985");
module_fn_8(p_t, v153);
}
}
}
}
function module_fn_11(p_file, p_source, p_dest) {
let v182 = rt_dictionary();
let v183 = v182;
g_lex(v183, p_file, p_source);
g_requireToken(v183, "fn");
g_requireToken(v183, "main");
g_requireToken(v183, "(");
g_requireToken(v183, ")");
rt_put(v183, "pc", "0");
rt_put(v183, "frame", "0");
module_fn_4(v183, "e900000000");
module_fn_4(v183, "bf01000000b83c0000000f05");
let v184 = module_fn_0(v183);
let v185 = rt_digits(v184);
rt_put(v183, "printer", v185);
module_fn_4(v183, "4989c0488d7424ffc6060ab90a0000004885c0790348f7d8");
module_fn_4(v183, "31d248f7f180c23048ffce88164885c075ee");
module_fn_4(v183, "4d85c0790648ffcec6062d4889e24829f2bf01000000b8010000000f05c3");
module_fn_6(v183, 1n);
module_fn_4(v183, "554889e54881ec00100000");
module_fn_10(v183);
let v186 = g_peek(v183);
if (!rt_eq(v186, "")) {
g_error(v183, "x64 expects only fn main()");
}
module_fn_4(v183, "31ffb83c0000000f05");
if (rt_eq(p_dest, "")) {
return;
}
let v189 = module_fn_0(v183);
let v190 = rt_add(v189, 120n);
let v191 = v190;
let v192 = rt_dictionary();
let v193 = v192;
rt_put(v193, "pc", "0");
module_fn_4(v193, "7f454c4602010100000000000000000002003e0001000000");
module_fn_2(v193, 4194424n, 8n);
module_fn_2(v193, 64n, 8n);
module_fn_2(v193, 0n, 8n);
module_fn_4(v193, "000000004000380001000000000000000100000005000000");
module_fn_2(v193, 0n, 8n);
module_fn_2(v193, 4194304n, 8n);
module_fn_2(v193, 4194304n, 8n);
module_fn_2(v193, v191, 8n);
module_fn_2(v193, v191, 8n);
module_fn_2(v193, 4096n, 8n);
let v194 = [];
let v195 = v194;
let v196 = 0n;
while (true) {
if (!((v196<120n))) break;
let v198 = rt_digits(v196);
let v199 = g_key("code", v198);
let v200 = rt_lookup(v193, v199);
let v201 = rt_number(v200);
let v202 = rt_append(v195, v201);
v195 = v202;
let v203 = rt_add(v196, 1n);
v196 = v203;
}
v196 = 0n;
while (true) {
let v204 = module_fn_0(v183);
if (!((v196<v204))) break;
let v206 = rt_digits(v196);
let v207 = g_key("code", v206);
let v208 = rt_lookup(v183, v207);
let v209 = rt_number(v208);
let v210 = rt_append(v195, v209);
v195 = v210;
let v211 = rt_add(v196, 1n);
v196 = v211;
}
rt_saveBinary(p_dest, v195);
}
function module_fn_12(p_t) {
let v214 = rt_lookup(p_t, "image");
return rt_eq(v214, "yes");
}
function module_fn_13(p_t, p_s) {
let v217 = module_fn_12(p_t);
if ((!v217)) {
let v219 = rt_concat(p_s, "\n");
rt_pushText(p_t, v219);
}
}
function module_fn_14(p_t, p_s, p_op) {
let v222 = rt_hasKey(p_t, "arm");
if (v222) {
if (rt_eq(p_op, "c9c3")) {
module_fn_85(p_t, "bf030091fd7bc1a8c0035fd6");
}
else {
if (rt_eq(p_op, "4889ef")) {
module_fn_85(p_t, "e0031daa");
}
else {
if (rt_eq(p_op, "4889ee")) {
module_fn_85(p_t, "e1031daa");
}
else {
if (rt_eq(p_op, "4889ea")) {
module_fn_85(p_t, "e2031daa");
}
else {
let v228 = rt_eq(p_op, "4885c0");
if (!v228) {
v228 = rt_eq(p_op, "84c0"); }
if (v228) {
module_fn_85(p_t, "3f0100f1");
}
else {
if (rt_eq(p_op, "ffe0")) {
module_fn_85(p_t, "20011fd6");
}
else {
if (rt_eq(p_op, "31ff")) {
module_fn_85(p_t, "000080d2");
}
else {
let v233 = rt_concat("unknown ARM operation ", p_s);
rt_fail(v233);
}
}
}
}
}
}
}
return;
}
let v234 = module_fn_12(p_t);
if (v234) {
module_fn_85(p_t, p_op);
}
else {
module_fn_13(p_t, p_s);
}
}
function module_fn_15(p_t, p_op, p_name) {
let v239 = module_fn_12(p_t);
if ((!v239)) {
let v241 = rt_concat(p_op, p_name);
module_fn_13(p_t, v241);
return;
}
let v242 = rt_hasKey(p_t, "arm");
if (v242) {
module_fn_56(p_t, p_op, p_name);
return;
}
let v244 = "e9";
if (rt_eq(p_op, "je ")) {
v244 = "0f84";
}
if (rt_eq(p_op, "jne ")) {
v244 = "0f85";
}
if (rt_eq(p_op, "call ")) {
v244 = "e8";
}
module_fn_88(p_t, v244, p_name, true);
}
function module_fn_16(p_t, p_name, p_dest) {
let v250 = module_fn_12(p_t);
if ((!v250)) {
let v252 = g_cat("leaq ", p_name, "(%rip),");
let v253 = g_cat(v252, p_dest, "");
module_fn_13(p_t, v253);
return;
}
let v254 = rt_hasKey(p_t, "arm");
if (v254) {
let v256 = module_fn_52(p_dest);
module_fn_57(p_t, p_name, v256);
return;
}
let v257 = "488d05";
if (rt_eq(p_dest, "%rdi")) {
v257 = "488d3d";
}
if (rt_eq(p_dest, "%rsi")) {
v257 = "488d35";
}
module_fn_88(p_t, v257, p_name, true);
}
function module_fn_17(p_t, p_id, p_quoted) {
let v262 = module_fn_12(p_t);
if (v262) {
module_fn_90(p_t, p_id, p_quoted);
return;
}
module_fn_13(p_t, ".pushsection .rodata");
module_fn_23(p_t, p_id);
let v264 = rt_concat(".asciz ", p_quoted);
module_fn_13(p_t, v264);
module_fn_13(p_t, ".popsection");
}
function module_fn_18(p_t) {
let v267 = rt_hasKey(p_t, "arm");
if (v267) {
let v269 = module_fn_25(p_t, "Int");
return v269;
}
let v270 = rt_hasKey(p_t, "arm");
let v271 = (!v270);
if (v271) {
let v272 = rt_hasKey(p_t, "freestanding");
v271 = v272; }
let v273 = v271;
if (v273) {
let v274 = rt_lookup(p_t, "suspends");
v273 = rt_eq(v274, ""); }
if (v273) {
let v276 = rt_lookup(p_t, "frame64");
let v277 = rt_concat(v276, "_locals");
let v278 = v277;
let v279 = rt_lookup(p_t, v278);
let v280 = v279;
if (rt_eq(v280, "")) {
rt_put(p_t, v278, "1");
return "$3";
}
if (rt_eq(v280, "1")) {
rt_put(p_t, v278, "2");
return "$4";
}
if (rt_eq(v280, "2")) {
rt_put(p_t, v278, "3");
return "$5";
}
if (rt_eq(v280, "3")) {
rt_put(p_t, v278, "4");
return "$6";
}
}
let v285 = module_fn_25(p_t, "Int");
return v285;
}
function module_fn_19(p_t, p_value, p_opcode, p_field, p_high) {
let v288 = 72n;
if (!rt_eq(p_value, "$3")) {
let v290 = rt_add(v288, 1n);
v288 = v290;
}
if (p_high) {
let v292 = rt_add(v288, 4n);
v288 = v292;
}
let v293 = rt_mul(8n, p_field);
let v294 = rt_add(192n, v293);
let v295 = rt_byteAt(p_value, 1n);
let v296 = rt_add(v294, v295);
let v297 = rt_sub(v296, 48n);
let v298 = v297;
let v299 = module_fn_81(v288);
let v300 = module_fn_81(v298);
let v301 = g_cat(v299, p_opcode, v300);
module_fn_85(p_t, v301);
}
function module_fn_20(p_t, p_value, p_op) {
let v304 = rt_byteAt(p_value, 0n);
if ((v304==35n)) {
let v306 = "4805";
if (rt_eq(p_op, "2b")) {
v306 = "482d";
}
if (rt_eq(p_op, "3b")) {
v306 = "483d";
}
if (rt_eq(p_op, "0faf")) {
v306 = "4869c0";
}
let v310 = rt_cut(p_value, 1n, 9n);
let v311 = rt_concat(v306, v310);
module_fn_85(p_t, v311);
return;
}
let v312 = rt_byteAt(p_value, 0n);
if ((v312==36n)) {
module_fn_19(p_t, p_value, p_op, 0n, false);
}
else {
let v315 = rt_concat("48", p_op);
let v316 = module_fn_84(p_value);
let v317 = g_cat(v315, "85", v316);
module_fn_85(p_t, v317);
}
}
function module_fn_21(p_t, p_value, p_r, p_load) {
let v320 = module_fn_12(p_t);
if ((!v320)) {
if (p_load) {
let v323 = g_cat("movq ", p_value, ",");
let v324 = g_cat(v323, p_r, "");
module_fn_13(p_t, v324);
}
else {
let v326 = g_cat("movq ", p_r, ",");
let v327 = g_cat(v326, p_value, "");
module_fn_13(p_t, v327);
}
return;
}
let v328 = rt_hasKey(p_t, "arm");
if (v328) {
module_fn_55(p_t, p_value, p_r, p_load);
return;
}
let v330 = p_load;
if (v330) {
let v331 = rt_lookup(p_t, "raxSlot");
v330 = rt_eq(p_value, v331); }
let v332 = v330;
if (v332) {
let v333 = rt_lookup(p_t, "raxEnd");
let v334 = rt_lookup(p_t, "pc64");
v332 = rt_eq(v333, v334); }
if (v332) {
if (rt_eq(p_r, "%rax")) {
return;
}
if (rt_eq(p_r, "%rdi")) {
module_fn_85(p_t, "4889c7");
return;
}
if (rt_eq(p_r, "%rsi")) {
module_fn_85(p_t, "4889c6");
return;
}
}
let v339 = rt_byteAt(p_value, 0n);
if ((v339==35n)) {
let v341 = "b8";
if (rt_eq(p_r, "%rcx")) {
v341 = "b9";
}
if (rt_eq(p_r, "%rdx")) {
v341 = "ba";
}
if (rt_eq(p_r, "%rdi")) {
v341 = "bf";
}
if (rt_eq(p_r, "%rsi")) {
v341 = "be";
}
if (rt_eq(p_r, "%r8")) {
v341 = "41b8";
}
if (rt_eq(p_r, "%r9")) {
v341 = "41b9";
}
let v348 = rt_cut(p_value, 1n, 9n);
let v349 = rt_concat(v341, v348);
module_fn_85(p_t, v349);
return;
}
let v350 = rt_byteAt(p_value, 0n);
if ((v350==36n)) {
let v352 = 0n;
let v353 = rt_eq(p_r, "%rcx");
if (!v353) {
v353 = rt_eq(p_r, "%r9"); }
if (v353) {
v352 = 1n;
}
if (rt_eq(p_r, "%rdx")) {
v352 = 2n;
}
if (rt_eq(p_r, "%rdi")) {
v352 = 7n;
}
if (rt_eq(p_r, "%rsi")) {
v352 = 6n;
}
let v358 = "89";
if (p_load) {
v358 = "8b";
}
let v360 = rt_eq(p_r, "%r8");
if (!v360) {
v360 = rt_eq(p_r, "%r9"); }
module_fn_19(p_t, p_value, v358, v352, v360);
return;
}
let v361 = "48";
let v362 = "89";
if (p_load) {
v362 = "8b";
}
let v364 = "85";
if (rt_eq(p_r, "%rcx")) {
v364 = "8d";
}
if (rt_eq(p_r, "%rdx")) {
v364 = "95";
}
if (rt_eq(p_r, "%rdi")) {
v364 = "bd";
}
if (rt_eq(p_r, "%rsi")) {
v364 = "b5";
}
if (rt_eq(p_r, "%r8")) {
v361 = "4c";
}
if (rt_eq(p_r, "%r9")) {
v361 = "4c";
v364 = "8d";
}
let v371 = g_cat(v361, v362, v364);
let v372 = module_fn_84(p_value);
let v373 = rt_concat(v371, v372);
module_fn_85(p_t, v373);
let v374 = (!p_load);
if (v374) {
v374 = rt_eq(p_r, "%rax"); }
if (v374) {
let v376 = rt_lookup(p_t, "pc64");
rt_put(p_t, "raxEnd", v376);
rt_put(p_t, "raxSlot", p_value);
}
}
function module_fn_22(p_t) {
let v379 = g_fresh(p_t);
let v380 = rt_concat(".L", v379);
return v380;
}
function module_fn_23(p_t, p_name) {
let v383 = module_fn_12(p_t);
if (v383) {
module_fn_87(p_t, p_name);
}
else {
let v386 = rt_concat(p_name, ":");
module_fn_13(p_t, v386);
}
}
function module_fn_24(p_t, p_k) {
let v389 = rt_eq(p_k, "Int");
if (!v389) {
v389 = rt_eq(p_k, "Bool"); }
let v390 = v389;
if (!v390) {
v390 = rt_eq(p_k, "UInt"); }
let v391 = v390;
if (!v391) {
v391 = rt_eq(p_k, "Byte"); }
let v392 = v391;
if (!v392) {
let v393 = g_key("enum", p_k);
let v394 = rt_lookup(p_t, v393);
v392 = !rt_eq(v394, ""); }
if (v392) {
return "i";
}
let v396 = g_isTask(p_k);
if (v396) {
return "f";
}
if (rt_eq(p_k, "Str")) {
return "s";
}
if (rt_eq(p_k, "Table")) {
return "t";
}
let v400 = rt_eq(p_k, "Ints");
if (!v400) {
let v401 = g_key("element", p_k);
let v402 = rt_hasKey(p_t, v401);
v400 = v402; }
if (v400) {
return "l";
}
let v404 = g_floating(p_k);
if (v404) {
return "i";
}
let v406 = rt_eq(p_k, "IntFn");
if (!v406) {
let v407 = g_key("payload", p_k);
let v408 = rt_hasKey(p_t, v407);
v406 = v408; }
let v409 = v406;
if (!v409) {
let v410 = g_key("optional", p_k);
let v411 = rt_hasKey(p_t, v410);
v409 = v411; }
if (v409) {
return "r";
}
let v413 = g_key("struct", p_k);
let v414 = rt_lookup(p_t, v413);
if (!rt_eq(v414, "")) {
return "r";
}
let v416 = rt_concat("x64 cannot store ", p_k);
g_error(p_t, v416);
return "";
}
function module_fn_25(p_t, p_k) {
let v419 = rt_lookup(p_t, "slots64");
let v420 = module_fn_24(p_t, p_k);
let v421 = rt_concat(v419, v420);
let v422 = v421;
let v423 = rt_bytes(v422);
if ((v423>4096n)) {
g_error(p_t, "x64 function needs too many slots");
}
rt_put(p_t, "slots64", v422);
let v425 = rt_bytes(v422);
let v426 = rt_mul(v425, 8n);
let v427 = rt_add(v426, 8n);
let v428 = rt_digits(v427);
let v429 = g_cat("-", v428, "(%rbp)");
return v429;
}
function module_fn_26(p_t, p_i) {
if ((p_i==0n)) {
return "%rdi";
}
if ((p_i==1n)) {
return "%rsi";
}
if ((p_i==2n)) {
return "%rdx";
}
if ((p_i==3n)) {
return "%rcx";
}
if ((p_i==4n)) {
return "%r8";
}
if ((p_i==5n)) {
return "%r9";
}
g_error(p_t, "x64 supports up to six function arguments");
return "";
}
function module_fn_27(p_t, p_src, p_dest) {
module_fn_21(p_t, p_src, "%rax", true);
module_fn_21(p_t, p_dest, "%rax", false);
}
function module_fn_28(p_t, p_k) {
if (rt_eq(p_k, "Unit")) {
let v443 = g_Expr(p_k, "");
return v443;
}
let v444 = module_fn_25(p_t, p_k);
let v445 = v444;
module_fn_21(p_t, v445, "%rax", false);
let v446 = g_Expr(p_k, v445);
return v446;
}
function module_fn_29(p_t, p_k, p_value) {
let v449 = rt_eq(p_k, "Int");
if (v449) {
let v450 = rt_hasKey(p_t, "freestanding");
let v451 = v450;
if (!v451) {
let v452 = rt_hasKey(p_t, "raw");
v451 = v452; }
v449 = v451; }
let v453 = v449;
if (v453) {
let v454 = rt_bytes(p_value);
v453 = (v454<=10n); }
let v455 = v453;
if (v455) {
let v456 = rt_byteAt(p_value, 0n);
v455 = (v456>=48n); }
let v457 = v455;
if (v457) {
let v458 = rt_byteAt(p_value, 0n);
v457 = (v458<=57n); }
if (v457) {
let v460 = rt_number(p_value);
let v461 = v460;
if ((v461<=2147483647n)) {
let v463 = module_fn_82(v461, 4n);
let v464 = g_cat("#", v463, p_value);
let v465 = g_Expr(p_k, v464);
return v465;
}
}
if (rt_eq(p_k, "Str")) {
let v467 = module_fn_22(p_t);
let v468 = v467;
module_fn_17(p_t, v468, p_value);
module_fn_16(p_t, v468, "%rax");
}
else {
let v470 = p_value;
if (rt_eq(v470, "true")) {
v470 = "1";
}
if (rt_eq(v470, "false")) {
v470 = "0";
}
let v473 = rt_hasKey(p_t, "arm");
if (v473) {
let v475 = module_fn_83(v470);
let v476 = rt_concat("4900005803000014", v475);
module_fn_85(p_t, v476);
}
else {
let v477 = module_fn_12(p_t);
if (v477) {
let v479 = module_fn_83(v470);
let v480 = rt_concat("48b8", v479);
module_fn_85(p_t, v480);
}
else {
let v482 = g_cat("movabsq $", v470, ",%rax");
module_fn_13(p_t, v482);
}
}
}
let v483 = module_fn_28(p_t, p_k);
return v483;
}
function module_fn_30(p_t, p_slotName) {
let v486 = rt_byteAt(p_slotName, 0n);
if ((v486!=35n)) {
return 0n;
}
let v488 = rt_bytes(p_slotName);
let v489 = rt_cut(p_slotName, 9n, v488);
let v490 = rt_number(v489);
return v490;
}
function module_fn_31(p_t, p_input, p_d) {
let v493 = 0n;
let v494 = 1n;
while (true) {
let v495 = rt_mul(v494, 2n);
if (!((v495<=p_d))) break;
let v497 = rt_mul(v494, 2n);
v494 = v497;
let v498 = rt_add(v493, 1n);
v493 = v498;
}
module_fn_21(p_t, p_input, "%rdi", true);
if ((v494==p_d)) {
let v500 = rt_sub(p_d, 1n);
let v501 = module_fn_82(v500, 4n);
let v502 = g_cat("4889f848c1f83f4825", v501, "4889c14801f84825");
module_fn_85(p_t, v502);
let v503 = rt_sub(p_d, 1n);
let v504 = module_fn_82(v503, 4n);
let v505 = rt_concat(v504, "4829c8");
module_fn_85(p_t, v505);
}
else {
let v507 = rt_sub(p_d, v494);
let v508 = v507;
let v509 = 0n;
let v510 = 0n;
while (true) {
if (!((v510<63n))) break;
let v512 = rt_mul(v508, 2n);
v508 = v512;
let v513 = rt_mul(v509, 2n);
v509 = v513;
if ((v508>=p_d)) {
let v515 = rt_sub(v508, p_d);
v508 = v515;
let v516 = rt_add(v509, 1n);
v509 = v516;
}
let v517 = rt_add(v510, 1n);
v510 = v517;
}
if ((v508<v494)) {
let v519 = rt_sub(9223372036854775807n, v509);
let v520 = rt_add(v519, 1n);
let v521 = v520;
let v522 = module_fn_82(v521, 8n);
let v523 = g_cat("48b8", v522, "48f7ef48c1fa");
module_fn_85(p_t, v523);
let v524 = rt_sub(v493, 1n);
let v525 = module_fn_82(v524, 1n);
module_fn_85(p_t, v525);
}
else {
let v527 = rt_mul(v509, 2n);
let v528 = rt_mul(v508, 2n);
let v529 = rt_div(v528, p_d);
let v530 = rt_add(v527, v529);
v509 = v530;
let v531 = rt_neg(v509);
let v532 = module_fn_82(v531, 8n);
let v533 = g_cat("48b8", v532, "48f7ef4801fa48c1fa");
module_fn_85(p_t, v533);
let v534 = module_fn_82(v493, 1n);
module_fn_85(p_t, v534);
}
module_fn_85(p_t, "4889f848c1e83f4801c2");
let v535 = rt_mul(v494, 2n);
let v536 = rt_sub(v535, 1n);
if ((p_d==v536)) {
let v538 = rt_add(v493, 1n);
let v539 = module_fn_82(v538, 1n);
let v540 = g_cat("488d041748c1e2", v539, "4829d0");
module_fn_85(p_t, v540);
}
else {
let v542 = module_fn_82(p_d, 4n);
let v543 = g_cat("4869d2", v542, "4889f84829d0");
module_fn_85(p_t, v543);
}
}
let v544 = module_fn_28(p_t, "Int");
return v544;
}
function module_fn_32(p_t, p_value, p_branch, p_target) {
let v547 = rt_hasKey(p_t, "arm");
if (v547) {
module_fn_21(p_t, p_value, "%rax", true);
module_fn_85(p_t, "3f0100f1");
module_fn_15(p_t, p_branch, p_target);
return;
}
let v549 = module_fn_12(p_t);
let v550 = v549;
if (v550) {
let v551 = rt_lookup(p_t, "flagsEnd");
let v552 = rt_lookup(p_t, "pc64");
v550 = rt_eq(v551, v552); }
let v553 = v550;
if (v553) {
let v554 = rt_lookup(p_t, "raxSlot");
v553 = rt_eq(v554, p_value); }
let v555 = v553;
if (v555) {
v555 = rt_eq(p_branch, "je "); }
if (v555) {
let v557 = rt_lookup(p_t, "chunk");
let v558 = v557;
let v559 = rt_lookup(p_t, "flagsStart");
let v560 = v559;
let v561 = rt_lookup(p_t, "pc64");
let v562 = rt_number(v561);
let v563 = rt_number(v560);
let v564 = rt_sub(v562, v563);
let v565 = v564;
let v566 = rt_bytes(v558);
let v567 = rt_mul(v565, 2n);
let v568 = rt_sub(v566, v567);
let v569 = rt_cut(v558, 0n, v568);
rt_put(p_t, "chunk", v569);
rt_put(p_t, "pc64", v560);
rt_put(p_t, "flagsEnd", "");
rt_put(p_t, "raxSlot", "");
let v570 = rt_lookup(p_t, "flagsFalse");
let v571 = rt_concat("0f", v570);
module_fn_88(p_t, v571, p_target, true);
return;
}
let v572 = rt_concat("cmpq $0,", p_value);
module_fn_13(p_t, v572);
let v573 = module_fn_12(p_t);
if (v573) {
let v575 = module_fn_84(p_value);
let v576 = g_cat("4883bd", v575, "00");
module_fn_85(p_t, v576);
}
module_fn_15(p_t, p_branch, p_target);
}
function module_fn_33(p_t, p_name) {
let v579 = module_fn_22(p_t);
let v580 = v579;
rt_put(p_t, "slots64", "");
rt_put(p_t, "frame64", v580);
module_fn_13(p_t, ".text");
let v581 = g_key("symbol", p_name);
let v582 = rt_lookup(p_t, v581);
let v583 = v582;
if (rt_eq(p_name, "main")) {
module_fn_13(p_t, ".globl g_main");
}
module_fn_23(p_t, v583);
module_fn_34(p_t, v580);
}
function module_fn_34(p_t, p_id) {
let v587 = rt_hasKey(p_t, "arm");
if (v587) {
module_fn_58(p_t, p_id);
return;
}
module_fn_14(p_t, "pushq %rbp\nmovq %rsp,%rbp", "554889e5");
let v589 = module_fn_12(p_t);
if (v589) {
let v591 = rt_lookup(p_t, "imageOS");
let v592 = rt_eq(v591, "--windows-x64");
if (v592) {
let v593 = rt_hasKey(p_t, "freestanding");
let v594 = v593;
if (!v594) {
let v595 = rt_hasKey(p_t, "raw");
v594 = v595; }
v592 = v594; }
if (v592) {
let v597 = rt_concat(p_id, "_size");
module_fn_88(p_t, "b8", v597, false);
module_fn_85(p_t, "3d0010000072114881ec001000008504242d00100000ebe84829c4850424");
}
else {
let v599 = rt_concat(p_id, "_size");
module_fn_88(p_t, "4881ec", v599, false);
}
}
let v600 = g_cat("subq $", p_id, "_size,%rsp");
module_fn_13(p_t, v600);
}
function module_fn_35(p_t) {
let v603 = rt_hasKey(p_t, "arm");
if (v603) {
module_fn_15(p_t, "call ", "gran_collect");
return;
}
let v605 = rt_hasKey(p_t, "freestanding");
if (v605) {
module_fn_85(p_t, "49837f18007f05");
}
module_fn_15(p_t, "call ", "gran_collect");
}
function module_fn_36(p_t, p_count) {
let v609 = rt_hasKey(p_t, "raw");
if (v609) {
return;
}
let v611 = rt_hasKey(p_t, "arm");
let v612 = (!v611);
if (v612) {
let v613 = rt_hasKey(p_t, "freestanding");
v612 = v613; }
let v614 = v612;
if (v614) {
let v615 = rt_lookup(p_t, "suspends");
v614 = rt_eq(v615, ""); }
if (v614) {
let v617 = rt_lookup(p_t, "frame64");
let v618 = v617;
let v619 = rt_concat(v618, "_args");
let v620 = rt_digits(p_count);
rt_put(p_t, v619, v620);
let v621 = rt_concat(v618, "_map");
module_fn_16(p_t, v621, "%rsi");
module_fn_85(p_t, "488975f849892f4889e731c0");
let v622 = rt_concat(v618, "_clear");
module_fn_88(p_t, "b9", v622, false);
module_fn_85(p_t, "f348ab");
module_fn_35(p_t);
module_fn_85(p_t, "53415441554156");
return;
}
module_fn_14(p_t, "movq %rbp,%rdi", "4889ef");
let v623 = rt_lookup(p_t, "frame64");
let v624 = rt_concat(v623, "_map");
module_fn_16(p_t, v624, "%rsi");
let v625 = rt_hasKey(p_t, "arm");
if (v625) {
module_fn_54(p_t, 2n, p_count);
}
else {
let v628 = rt_digits(p_count);
let v629 = g_cat("movq $", v628, ",%rdx");
let v630 = module_fn_82(p_count, 4n);
let v631 = rt_concat("ba", v630);
module_fn_14(p_t, v629, v631);
}
let v632 = rt_lookup(p_t, "suspends");
if (!rt_eq(v632, "")) {
let v634 = module_fn_22(p_t);
let v635 = v634;
let v636 = module_fn_22(p_t);
let v637 = v636;
let v638 = rt_lookup(p_t, "return");
let v639 = v638;
let v640 = 105n;
if (!rt_eq(v639, "Unit")) {
let v642 = module_fn_24(p_t, v639);
let v643 = rt_byteAt(v642, 0n);
v640 = v643;
}
let v644 = rt_hasKey(p_t, "arm");
if (v644) {
module_fn_57(p_t, v635, 3n);
}
else {
let v646 = module_fn_12(p_t);
if (v646) {
module_fn_88(p_t, "488d0d", v635, true);
}
else {
let v649 = g_cat("leaq ", v635, "(%rip),%rcx");
module_fn_13(p_t, v649);
}
}
let v650 = rt_hasKey(p_t, "arm");
if (v650) {
module_fn_54(p_t, 4n, v640);
}
else {
let v653 = rt_digits(v640);
let v654 = g_cat("movq $", v653, ",%r8");
let v655 = module_fn_82(v640, 4n);
let v656 = rt_concat("41b8", v655);
module_fn_14(p_t, v654, v656);
}
module_fn_15(p_t, "call ", "gran_spawn");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_23(p_t, v635);
let v657 = rt_lookup(p_t, "frame64");
module_fn_34(p_t, v657);
module_fn_14(p_t, "movq %rbp,%rsi", "4889ee");
module_fn_15(p_t, "call ", "gran_resume");
module_fn_14(p_t, "testq %rax,%rax", "4885c0");
module_fn_15(p_t, "je ", v637);
module_fn_14(p_t, "jmp *%rax", "ffe0");
module_fn_23(p_t, v637);
return;
}
module_fn_15(p_t, "call ", "gran_enter");
module_fn_21(p_t, "-8(%rbp)", "%rax", false);
}
function module_fn_37(p_t, p_job, p_k) {
let v660 = module_fn_22(p_t);
let v661 = v660;
module_fn_21(p_t, p_job.m_code, "%rdi", true);
module_fn_16(p_t, v661, "%rsi");
module_fn_14(p_t, "movq %rbp,%rdx", "4889ea");
module_fn_15(p_t, "call ", "gran_pause");
module_fn_21(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_23(p_t, v661);
module_fn_15(p_t, "call ", "gran_answer");
let v662 = module_fn_28(p_t, p_k);
return v662;
}
function module_fn_38(p_t, p_value) {
let v665 = rt_hasKey(p_t, "arm");
let v666 = (!v665);
if (v666) {
let v667 = rt_hasKey(p_t, "freestanding");
v666 = v667; }
let v668 = v666;
if (v668) {
let v669 = rt_lookup(p_t, "suspends");
v668 = rt_eq(v669, ""); }
if (v668) {
module_fn_85(p_t, "488b4500498907");
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_85(p_t, "415e415d415c5bc9c3");
return;
}
let v672 = rt_hasKey(p_t, "raw");
if (v672) {
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_14(p_t, "leave", "c9c3");
return;
}
let v675 = rt_lookup(p_t, "suspends");
if (!rt_eq(v675, "")) {
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rdi", true);
}
else {
module_fn_14(p_t, "xorl %edi,%edi", "31ff");
}
module_fn_15(p_t, "call ", "gran_finishTask");
}
module_fn_21(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_14(p_t, "leave\nret", "c9c3");
}
function module_fn_39(p_t) {
let v682 = rt_lookup(p_t, "frame64");
let v683 = v682;
let v684 = rt_lookup(p_t, "slots64");
let v685 = v684;
let v686 = rt_concat(v683, "_args");
let v687 = rt_hasKey(p_t, v686);
if (v687) {
let v689 = rt_concat(v683, "_args");
let v690 = rt_lookup(p_t, v689);
let v691 = rt_number(v690);
let v692 = v691;
let v693 = rt_concat(v683, "_clear");
let v694 = rt_bytes(v685);
let v695 = rt_add(v694, 2n);
let v696 = rt_div(v695, 2n);
let v697 = rt_mul(v696, 2n);
let v698 = rt_sub(v697, 1n);
let v699 = rt_sub(v698, v692);
let v700 = rt_digits(v699);
module_fn_86(p_t, v693, v700);
}
let v701 = g_cat(".set ", v683, "_size,");
let v702 = rt_bytes(v685);
let v703 = rt_add(v702, 2n);
let v704 = rt_div(v703, 2n);
let v705 = rt_mul(v704, 16n);
let v706 = rt_digits(v705);
let v707 = g_cat(v701, v706, "");
module_fn_13(p_t, v707);
let v708 = module_fn_12(p_t);
if (v708) {
let v710 = rt_concat(v683, "_size");
let v711 = rt_bytes(v685);
let v712 = rt_add(v711, 2n);
let v713 = rt_div(v712, 2n);
let v714 = rt_mul(v713, 16n);
let v715 = rt_digits(v714);
module_fn_86(p_t, v710, v715);
}
let v716 = rt_hasKey(p_t, "raw");
if (v716) {
return;
}
let v718 = rt_concat(v683, "_map");
let v719 = g_cat("\"", v685, "\"");
module_fn_17(p_t, v718, v719);
}
function module_fn_40(p_t, p_values, p_record) {
let v722 = 0n;
let v723 = 0n;
let v724 = 0n;
while (true) {
let v725 = rt_bytes(p_values);
let v726 = (v722<=v725);
if (v726) {
v726 = !rt_eq(p_values, ""); }
if (!(v726)) break;
let v728 = rt_bytes(p_values);
let v729 = (v722==v728);
if (!v729) {
let v730 = rt_byteAt(p_values, v722);
v729 = (v730==44n); }
if (v729) {
let v732 = rt_cut(p_values, v723, v722);
let v733 = v732;
if (p_record) {
module_fn_21(p_t, v733, "%rcx", true);
let v735 = rt_hasKey(p_t, "arm");
if (v735) {
let v737 = rt_add(v724, 1n);
let v738 = rt_mul(v737, 1024n);
let v739 = rt_add(4177527075n, v738);
module_fn_53(p_t, v739);
}
else {
let v740 = module_fn_12(p_t);
if (v740) {
let v742 = rt_mul(v724, 8n);
let v743 = rt_add(8n, v742);
let v744 = module_fn_82(v743, 4n);
let v745 = rt_concat("488988", v744);
module_fn_85(p_t, v745);
}
}
let v746 = rt_mul(v724, 8n);
let v747 = rt_add(8n, v746);
let v748 = rt_digits(v747);
let v749 = g_cat("movq %rcx,", v748, "(%rax)");
module_fn_13(p_t, v749);
}
else {
let v751 = module_fn_26(p_t, v724);
module_fn_21(p_t, v733, v751, true);
}
let v752 = rt_add(v724, 1n);
v724 = v752;
let v753 = rt_add(v722, 1n);
v722 = v753;
let v754 = rt_add(v722, 1n);
v723 = v754;
}
let v755 = rt_add(v722, 1n);
v722 = v755;
}
}
function module_fn_41(p_t, p_k, p_symbol, p_values) {
let v758 = rt_hasKey(p_t, "arm");
if (v758) {
module_fn_40(p_t, p_values, false);
module_fn_15(p_t, "call ", p_symbol);
let v760 = module_fn_28(p_t, p_k);
return v760;
}
let v761 = rt_hasKey(p_t, "freestanding");
let v762 = v761;
if (!v762) {
let v763 = rt_hasKey(p_t, "raw");
v762 = v763; }
let v764 = v762;
if (v764) {
let v765 = rt_eq(p_symbol, "gran_add");
if (!v765) {
v765 = rt_eq(p_symbol, "gran_sub"); }
let v766 = v765;
if (!v766) {
v766 = rt_eq(p_symbol, "gran_mul"); }
v764 = v766; }
if (v764) {
let v768 = module_fn_80(p_values, 0n, 44n);
let v769 = v768;
let v770 = rt_cut(p_values, 0n, v769);
let v771 = v770;
let v772 = rt_add(v769, 2n);
let v773 = rt_bytes(p_values);
let v774 = rt_cut(p_values, v772, v773);
let v775 = v774;
let v776 = "03";
if (rt_eq(p_symbol, "gran_sub")) {
v776 = "2b";
}
if (rt_eq(p_symbol, "gran_mul")) {
v776 = "0faf";
}
let v779 = !rt_eq(p_symbol, "gran_sub");
if (v779) {
let v780 = rt_lookup(p_t, "raxSlot");
v779 = rt_eq(v780, v775); }
let v781 = v779;
if (v781) {
let v782 = rt_lookup(p_t, "raxEnd");
let v783 = rt_lookup(p_t, "pc64");
v781 = rt_eq(v782, v783); }
if (v781) {
module_fn_20(p_t, v771, v776);
}
else {
module_fn_21(p_t, v771, "%rax", true);
module_fn_20(p_t, v775, v776);
}
module_fn_88(p_t, "0f80", "trapOverflow", true);
let v786 = module_fn_28(p_t, p_k);
return v786;
}
let v787 = rt_lookup(p_t, "lengthSource");
if (!rt_eq(v787, "")) {
let v789 = rt_lookup(p_t, "lengthSource");
let v790 = v789;
let v791 = rt_lookup(p_t, "lengthSlot");
let v792 = v791;
let v793 = rt_eq(p_symbol, "gran_bytes");
if (v793) {
v793 = rt_eq(p_values, v790); }
if (v793) {
let v795 = g_Expr("Int", v792);
return v795;
}
let v796 = rt_eq(p_symbol, "gran_byteAt");
if (v796) {
let v797 = module_fn_80(p_values, 0n, 44n);
let v798 = rt_cut(p_values, 0n, v797);
v796 = rt_eq(v798, v790); }
if (v796) {
module_fn_40(p_t, p_values, false);
let v800 = module_fn_84(v792);
let v801 = rt_concat("483bb5", v800);
module_fn_85(p_t, v801);
module_fn_85(p_t, "48c7c0ffffffff73040fb60437");
let v802 = module_fn_28(p_t, p_k);
return v802;
}
}
module_fn_40(p_t, p_values, false);
let v803 = rt_hasKey(p_t, "freestanding");
let v804 = v803;
if (!v804) {
let v805 = rt_hasKey(p_t, "raw");
v804 = v805; }
if (v804) {
let v807 = rt_eq(p_symbol, "gran_bytes");
if (!v807) {
v807 = rt_eq(p_symbol, "gran_byteAt"); }
if (v807) {
let v809 = module_fn_22(p_t);
let v810 = v809;
let v811 = module_fn_22(p_t);
let v812 = v811;
module_fn_85(p_t, "498d87001000004839c7");
module_fn_88(p_t, "0f82", v810, true);
module_fn_85(p_t, "493b7f08");
module_fn_88(p_t, "0f83", v810, true);
module_fn_85(p_t, "488b47f8");
if (rt_eq(p_symbol, "gran_byteAt")) {
module_fn_85(p_t, "4839c648c7c0ffffffff73040fb60437");
}
module_fn_88(p_t, "e9", v812, true);
module_fn_23(p_t, v810);
module_fn_15(p_t, "call ", p_symbol);
module_fn_23(p_t, v812);
let v814 = module_fn_28(p_t, p_k);
return v814;
}
if (rt_eq(p_symbol, "gran_len")) {
module_fn_85(p_t, "488b4708");
let v816 = module_fn_28(p_t, p_k);
return v816;
}
}
let v817 = rt_hasKey(p_t, "raw");
if (v817) {
if (rt_eq(p_symbol, "g_store")) {
module_fn_85(p_t, "488937");
let v820 = module_fn_28(p_t, p_k);
return v820;
}
if (rt_eq(p_symbol, "g_storeByte")) {
module_fn_85(p_t, "408837");
let v822 = module_fn_28(p_t, p_k);
return v822;
}
if (rt_eq(p_symbol, "g_state")) {
module_fn_85(p_t, "4c89f8");
let v824 = module_fn_28(p_t, p_k);
return v824;
}
if (rt_eq(p_symbol, "g_load")) {
module_fn_85(p_t, "488b07");
let v826 = module_fn_28(p_t, p_k);
return v826;
}
if (rt_eq(p_symbol, "g_octet")) {
module_fn_85(p_t, "0fb607");
let v828 = module_fn_28(p_t, p_k);
return v828;
}
}
module_fn_15(p_t, "call ", p_symbol);
let v829 = rt_eq(p_k, "Bool");
if (!v829) {
v829 = rt_eq(p_k, "Byte"); }
if (v829) {
module_fn_14(p_t, "movzbq %al,%rax", "480fb6c0");
}
let v831 = module_fn_28(p_t, p_k);
return v831;
}
function module_fn_42(p_t, p_name, p_values) {
let v834 = g_key("params", p_name);
let v835 = rt_lookup(p_t, v834);
let v836 = v835;
let v837 = "";
let v838 = 0n;
let v839 = 0n;
while (true) {
let v840 = rt_bytes(v836);
if (!((v839<v840))) break;
let v842 = rt_byteAt(v836, v839);
if ((v842==58n)) {
let v844 = rt_cut(v836, v838, v839);
let v845 = module_fn_24(p_t, v844);
let v846 = rt_concat(v837, v845);
v837 = v846;
let v847 = rt_add(v839, 1n);
v838 = v847;
}
let v848 = rt_add(v839, 1n);
v839 = v848;
}
let v849 = module_fn_22(p_t);
let v850 = v849;
let v851 = g_cat("\"", v837, "\"");
module_fn_17(p_t, v850, v851);
module_fn_16(p_t, v850, "%rdi");
module_fn_15(p_t, "call ", "gran_record");
module_fn_40(p_t, p_values, true);
let v852 = module_fn_28(p_t, p_name);
return v852;
}
function module_fn_43(p_t, p_v, p_id, p_k) {
module_fn_21(p_t, p_v.m_code, "%rax", true);
let v855 = rt_hasKey(p_t, "arm");
if (v855) {
let v857 = rt_concat("disp:", p_id);
let v858 = rt_lookup(p_t, v857);
let v859 = rt_number(v858);
let v860 = rt_mul(v859, 128n);
let v861 = rt_add(4181721385n, v860);
module_fn_53(p_t, v861);
}
else {
let v862 = module_fn_12(p_t);
if (v862) {
let v864 = rt_concat("disp:", p_id);
let v865 = rt_lookup(p_t, v864);
let v866 = rt_number(v865);
let v867 = module_fn_82(v866, 4n);
let v868 = rt_concat("488b80", v867);
module_fn_85(p_t, v868);
}
}
let v869 = rt_concat("disp:", p_id);
let v870 = rt_lookup(p_t, v869);
let v871 = g_cat("movq ", v870, "(%rax),%rax");
module_fn_13(p_t, v871);
let v872 = module_fn_28(p_t, p_k);
return v872;
}
function module_fn_44(p_t, p_op, p_a, p_b) {
let v875 = "e";
if (rt_eq(p_a.m_kind, "Str")) {
let v877 = g_cat(p_a.m_code, ", ", p_b.m_code);
module_fn_40(p_t, v877, false);
module_fn_15(p_t, "call ", "gran_eq");
module_fn_14(p_t, "testb %al,%al", "84c0");
v875 = "ne";
if (rt_eq(p_op, "!=")) {
v875 = "e";
}
}
else {
let v880 = rt_eq(p_a.m_kind, "Int");
module_fn_21(p_t, p_a.m_code, "%rax", true);
let v881 = rt_hasKey(p_t, "arm");
if (v881) {
module_fn_21(p_t, p_b.m_code, "%rsi", true);
module_fn_85(p_t, "3f0101eb");
}
else {
let v883 = module_fn_12(p_t);
if (v883) {
module_fn_20(p_t, p_b.m_code, "3b");
}
}
let v885 = g_cat("cmpq ", p_b.m_code, ",%rax");
module_fn_13(p_t, v885);
if (rt_eq(p_op, "!=")) {
v875 = "ne";
}
if (rt_eq(p_op, "<")) {
v875 = "b";
if (v880) {
v875 = "l";
}
}
if (rt_eq(p_op, "<=")) {
v875 = "be";
if (v880) {
v875 = "le";
}
}
if (rt_eq(p_op, ">")) {
v875 = "a";
if (v880) {
v875 = "g";
}
}
if (rt_eq(p_op, ">=")) {
v875 = "ae";
if (v880) {
v875 = "ge";
}
}
}
let v895 = rt_hasKey(p_t, "arm");
if (v895) {
module_fn_59(p_t, v875);
let v897 = module_fn_28(p_t, "Bool");
return v897;
}
let v898 = module_fn_12(p_t);
if (v898) {
let v900 = "94";
if (rt_eq(v875, "ne")) {
v900 = "95";
}
if (rt_eq(v875, "b")) {
v900 = "92";
}
if (rt_eq(v875, "be")) {
v900 = "96";
}
if (rt_eq(v875, "a")) {
v900 = "97";
}
if (rt_eq(v875, "ae")) {
v900 = "93";
}
if (rt_eq(v875, "l")) {
v900 = "9c";
}
if (rt_eq(v875, "le")) {
v900 = "9e";
}
if (rt_eq(v875, "g")) {
v900 = "9f";
}
if (rt_eq(v875, "ge")) {
v900 = "9d";
}
let v910 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsStart", v910);
let v911 = g_cat("0f", v900, "c0480fb6c0");
module_fn_85(p_t, v911);
let v912 = module_fn_28(p_t, "Bool");
let v913 = v912;
let v914 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsEnd", v914);
let v915 = rt_byteAt(v900, 1n);
let v916 = module_fn_80("0123456789abcdef", 0n, v915);
let v917 = v916;
let v918 = rt_add(128n, v917);
let v919 = rt_add(v918, 1n);
let v920 = rt_rem(v917, 2n);
let v921 = rt_mul(2n, v920);
let v922 = rt_sub(v919, v921);
let v923 = module_fn_81(v922);
rt_put(p_t, "flagsFalse", v923);
return v913;
}
let v924 = g_cat("set", v875, " %al\nmovzbq %al,%rax");
module_fn_13(p_t, v924);
let v925 = module_fn_28(p_t, "Bool");
return v925;
}
function module_fn_45(p_t, p_items, p_k, p_element) {
let v928 = module_fn_24(p_t, p_element);
let v929 = rt_byteAt(v928, 0n);
let v930 = rt_digits(v929);
let v931 = module_fn_29(p_t, "Int", v930);
let v932 = v931;
let v933 = module_fn_41(p_t, p_k, "gran_empty", v932.m_code);
let v934 = v933;
let v935 = 0n;
let v936 = 0n;
while (true) {
let v937 = rt_bytes(p_items);
let v938 = (v936<=v937);
if (v938) {
v938 = !rt_eq(p_items, ""); }
if (!(v938)) break;
let v940 = rt_bytes(p_items);
let v941 = (v936==v940);
if (!v941) {
let v942 = rt_byteAt(p_items, v936);
v941 = (v942==44n); }
if (v941) {
let v944 = rt_cut(p_items, v935, v936);
let v945 = g_cat(v934.m_code, ", ", v944);
let v946 = module_fn_41(p_t, p_k, "gran_append", v945);
v934 = v946;
let v947 = rt_add(v936, 1n);
v936 = v947;
let v948 = rt_add(v936, 1n);
v935 = v948;
}
let v949 = rt_add(v936, 1n);
v936 = v949;
}
return v934;
}
function module_fn_46(p_t, p_k, p_inner, p_v, p_ok) {
let v952 = module_fn_24(p_t, p_inner);
let v953 = rt_byteAt(v952, 0n);
let v954 = rt_digits(v953);
let v955 = module_fn_29(p_t, "Int", v954);
let v956 = v955;
let v957 = "0";
if (p_ok) {
v957 = "1";
}
let v959 = module_fn_29(p_t, "Bool", v957);
let v960 = v959;
let v961 = g_cat(v956.m_code, ", ", v960.m_code);
let v962 = g_cat(p_v, ", ", v961);
let v963 = module_fn_41(p_t, p_k, "gran_wrap", v962);
return v963;
}
function module_fn_47(p_t, p_value, p_present, p_skip) {
let v966 = module_fn_41(p_t, "Bool", "gran_present", p_value.m_code);
let v967 = v966;
let v968 = "jne ";
if (p_present) {
v968 = "je ";
}
module_fn_32(p_t, v967.m_code, v968, p_skip);
}
function module_fn_48(p_t, p_op, p_a, p_b) {
let v972 = g_cat("\"", p_op, "\"");
let v973 = module_fn_29(p_t, "Str", v972);
let v974 = v973;
let v975 = "0";
if (rt_eq(p_a.m_kind, "F32")) {
v975 = "1";
}
let v977 = module_fn_29(p_t, "Bool", v975);
let v978 = v977;
let v979 = p_a.m_kind;
let v980 = g_precedence(p_op);
if ((v980<=4n)) {
v979 = "Bool";
}
let v982 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v983 = g_cat(v974.m_code, ", ", v978.m_code);
let v984 = g_cat(v982, ", ", v983);
let v985 = v984;
let v986 = module_fn_41(p_t, v979, "gran_floatOp", v985);
return v986;
}
function module_fn_49(p_t, p_scope) {
rt_put(p_t, "captures", "");
rt_put(p_t, "captureCount", "0");
let v989 = rt_lookup(p_t, "frame64");
rt_put(p_t, "outerFrame", v989);
let v990 = rt_lookup(p_t, "slots64");
rt_put(p_t, "outerSlots", v990);
let v991 = rt_concat(".Lclosure", p_scope);
let v992 = v991;
let v993 = g_key("symbol", v992);
rt_put(p_t, v993, v992);
let v994 = rt_concat(v992, "_end");
module_fn_15(p_t, "jmp ", v994);
module_fn_33(p_t, v992);
let v995 = module_fn_25(p_t, "Int");
let v996 = v995;
let v997 = module_fn_25(p_t, "Ints");
let v998 = v997;
module_fn_21(p_t, v996, "%rdi", false);
module_fn_21(p_t, v998, "%rsi", false);
}
function module_fn_50(p_t, p_scope, p_result, p_captures) {
module_fn_21(p_t, p_result, "%rax", true);
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_39(p_t);
let v1001 = rt_lookup(p_t, "outerFrame");
rt_put(p_t, "frame64", v1001);
let v1002 = rt_lookup(p_t, "outerSlots");
rt_put(p_t, "slots64", v1002);
let v1003 = rt_concat(".Lclosure", p_scope);
let v1004 = v1003;
let v1005 = rt_concat(v1004, "_end");
module_fn_23(p_t, v1005);
let v1006 = module_fn_45(p_t, p_captures, "Ints", "Int");
let v1007 = v1006;
module_fn_16(p_t, v1004, "%rax");
let v1008 = module_fn_28(p_t, "Int");
let v1009 = v1008;
let v1010 = g_cat(v1009.m_code, ", ", v1007.m_code);
let v1011 = module_fn_41(p_t, "IntFn", "gran_closure", v1010);
return v1011;
}
function module_fn_51(p_t, p_raw) {
let v1014 = module_fn_29(p_t, "Str", "\"\"");
let v1015 = v1014;
let v1016 = 1n;
let v1017 = 1n;
while (true) {
let v1018 = rt_bytes(p_raw);
if (!((v1016<v1018))) break;
let v1020 = rt_byteAt(p_raw, v1016);
let v1021 = (v1020==123n);
if (!v1021) {
let v1022 = rt_bytes(p_raw);
let v1023 = rt_sub(v1022, 1n);
v1021 = (v1016==v1023); }
if (v1021) {
let v1025 = rt_cut(p_raw, v1017, v1016);
let v1026 = g_cat("\"", v1025, "\"");
let v1027 = module_fn_29(p_t, "Str", v1026);
let v1028 = v1027;
let v1029 = g_cat(v1015.m_code, ", ", v1028.m_code);
let v1030 = module_fn_41(p_t, "Str", "gran_concat", v1029);
v1015 = v1030;
let v1031 = rt_bytes(p_raw);
let v1032 = rt_sub(v1031, 1n);
if ((v1016==v1032)) {
return v1015;
}
let v1034 = rt_add(v1016, 1n);
v1016 = v1034;
v1017 = v1016;
while (true) {
let v1035 = rt_bytes(p_raw);
let v1036 = rt_sub(v1035, 1n);
let v1037 = (v1016<v1036);
if (v1037) {
let v1038 = rt_byteAt(p_raw, v1016);
v1037 = (v1038!=125n); }
if (!(v1037)) break;
let v1040 = rt_add(v1016, 1n);
v1016 = v1040;
}
let v1041 = rt_bytes(p_raw);
let v1042 = rt_sub(v1041, 1n);
if ((v1016==v1042)) {
g_error(p_t, "unclosed interpolation");
}
let v1044 = rt_cut(p_raw, v1017, v1016);
let v1045 = rt_lookup(p_t, "pos");
let v1046 = g_variable(p_t, v1044, v1045);
let v1047 = v1046;
if (rt_eq(v1047.m_kind, "Int")) {
let v1049 = module_fn_41(p_t, "Str", "gran_digits", v1047.m_code);
v1047 = v1049;
}
else {
if (rt_eq(v1047.m_kind, "Bool")) {
let v1051 = module_fn_41(p_t, "Str", "gran_boolText", v1047.m_code);
v1047 = v1051;
}
else {
g_same(p_t, "Str", v1047.m_kind);
}
}
let v1053 = g_cat(v1015.m_code, ", ", v1047.m_code);
let v1054 = module_fn_41(p_t, "Str", "gran_concat", v1053);
v1015 = v1054;
let v1055 = rt_add(v1016, 1n);
v1017 = v1055;
}
let v1056 = rt_add(v1016, 1n);
v1016 = v1056;
}
return v1015;
}
function module_fn_52(p_r) {
if (rt_eq(p_r, "%rax")) {
return 9n;
}
if (rt_eq(p_r, "%rdi")) {
return 0n;
}
if (rt_eq(p_r, "%rsi")) {
return 1n;
}
if (rt_eq(p_r, "%rdx")) {
return 2n;
}
if (rt_eq(p_r, "%rcx")) {
return 3n;
}
if (rt_eq(p_r, "%r8")) {
return 4n;
}
if (rt_eq(p_r, "%r9")) {
return 5n;
}
rt_fail("invalid ARM register");
return 0n;
}
function module_fn_53(p_t, p_n) {
let v1068 = module_fn_82(p_n, 4n);
module_fn_85(p_t, v1068);
}
function module_fn_54(p_t, p_r, p_n) {
let v1071 = rt_add(3531603968n, p_r);
let v1072 = rt_rem(p_n, 65536n);
let v1073 = rt_mul(v1072, 32n);
let v1074 = rt_add(v1071, v1073);
module_fn_53(p_t, v1074);
if ((p_n>=65536n)) {
let v1076 = rt_add(4070572032n, p_r);
let v1077 = rt_div(p_n, 65536n);
let v1078 = rt_mul(v1077, 32n);
let v1079 = rt_add(v1076, v1078);
module_fn_53(p_t, v1079);
}
}
function module_fn_55(p_t, p_v, p_r, p_load) {
let v1082 = module_fn_52(p_r);
let v1083 = v1082;
let v1084 = rt_byteAt(p_v, 0n);
if ((v1084==35n)) {
let v1086 = rt_bytes(p_v);
let v1087 = rt_cut(p_v, 9n, v1086);
let v1088 = rt_number(v1087);
module_fn_54(p_t, v1083, v1088);
return;
}
let v1089 = rt_bytes(p_v);
let v1090 = rt_sub(v1089, 6n);
let v1091 = rt_cut(p_v, 1n, v1090);
let v1092 = rt_number(v1091);
let v1093 = v1092;
let v1094 = 4160749568n;
if (p_load) {
v1094 = 4164943872n;
}
if ((v1093<=256n)) {
let v1097 = rt_sub(512n, v1093);
let v1098 = rt_mul(v1097, 4096n);
let v1099 = rt_add(v1094, v1098);
let v1100 = rt_mul(29n, 32n);
let v1101 = rt_add(v1099, v1100);
let v1102 = rt_add(v1101, v1083);
module_fn_53(p_t, v1102);
return;
}
module_fn_54(p_t, 10n, v1093);
module_fn_85(p_t, "aa030acb");
let v1103 = rt_add(v1094, 320n);
let v1104 = rt_add(v1103, v1083);
module_fn_53(p_t, v1104);
}
function module_fn_56(p_t, p_op, p_name) {
if (rt_eq(p_op, "je ")) {
module_fn_85(p_t, "41000054");
}
if (rt_eq(p_op, "jne ")) {
module_fn_85(p_t, "40000054");
}
let v1109 = "b";
if (rt_eq(p_op, "call ")) {
v1109 = "bl";
}
module_fn_88(p_t, "", p_name, false);
let v1111 = rt_lookup(p_t, "fixups");
let v1112 = rt_number(v1111);
let v1113 = rt_sub(v1112, 1n);
let v1114 = rt_digits(v1113);
let v1115 = g_key("armFix", v1114);
rt_put(p_t, v1115, v1109);
}
function module_fn_57(p_t, p_name, p_r) {
module_fn_85(p_t, "aa0000106b000098");
let v1118 = rt_add(2332754240n, p_r);
module_fn_53(p_t, v1118);
module_fn_85(p_t, "02000014");
module_fn_88(p_t, "", p_name, true);
}
function module_fn_58(p_t, p_id) {
module_fn_85(p_t, "fd7bbfa9fd0300914a00001802000014");
let v1121 = rt_concat(p_id, "_size");
module_fn_88(p_t, "", v1121, false);
module_fn_85(p_t, "5f0540f1a3000054ff0740d1ff0300f94a0540d1fbffff17ff632acb");
}
function module_fn_59(p_t, p_cc) {
let v1124 = 1n;
if (rt_eq(p_cc, "ne")) {
v1124 = 0n;
}
if (rt_eq(p_cc, "b")) {
v1124 = 2n;
}
if (rt_eq(p_cc, "be")) {
v1124 = 8n;
}
if (rt_eq(p_cc, "a")) {
v1124 = 9n;
}
if (rt_eq(p_cc, "ae")) {
v1124 = 3n;
}
if (rt_eq(p_cc, "l")) {
v1124 = 10n;
}
if (rt_eq(p_cc, "le")) {
v1124 = 12n;
}
if (rt_eq(p_cc, "g")) {
v1124 = 13n;
}
if (rt_eq(p_cc, "ge")) {
v1124 = 11n;
}
let v1134 = rt_mul(v1124, 4096n);
let v1135 = rt_add(2594113513n, v1134);
module_fn_53(p_t, v1135);
}
function module_fn_60(p_t) {
module_fn_113(p_t, "ptr", 1n, "e90300aac0035fd6");
module_fn_113(p_t, "state", 0n, "e9031caac0035fd6");
module_fn_113(p_t, "load", 1n, "090040f9c0035fd6");
module_fn_113(p_t, "asciiMask", 1n, "090080d2c0035fd6");
module_fn_113(p_t, "octet", 1n, "09004039c0035fd6");
module_fn_113(p_t, "store", 2n, "010000f9c0035fd6");
module_fn_113(p_t, "storeByte", 2n, "01000039c0035fd6");
module_fn_113(p_t, "clear", 2n, "810000b41f140038210400f1c1ffff54c0035fd6");
module_fn_113(p_t, "copy", 3n, "a20000b42a1440380a140038420400f1a1ffff54c0035fd6");
module_fn_113(p_t, "unsignedDiv", 2n, "0908c19ac0035fd6");
module_fn_113(p_t, "unsignedMod", 2n, "0908c19a2981019bc0035fd6");
module_fn_113(p_t, "xorByte", 2n, "090001cac0035fd6");
module_fn_113(p_t, "hashStep", 2n, "0914000b2901010bc0035fd6");
module_fn_113(p_t, "flip", 1n, "090041d2c0035fd6");
module_fn_113(p_t, "narrow", 1n, "0000679e0040621e00c0221e0900669ec0035fd6");
module_fn_112(p_t, "asFloat", "0000629e0900669ec0035fd6");
module_fn_113(p_t, "step", 2n, "ea0300aae00301aa40011fd6c0035fd6");
module_fn_113(p_t, "applyFn", 2n, "ea0300aae00301aa410940f94a0540f940011fd6c0035fd6");
module_fn_112(p_t, "magnitude", "1f0000f109a480dac0035fd6");
module_fn_113(p_t, "wordAnd", 2n, "0900018ac0035fd6");
module_fn_113(p_t, "wordOr", 2n, "090001aac0035fd6");
module_fn_113(p_t, "wordAdd", 2n, "0900018bc0035fd6");
module_fn_113(p_t, "wordSub", 2n, "090001cbc0035fd6");
module_fn_113(p_t, "wordMul", 2n, "097c019bc0035fd6");
module_fn_113(p_t, "shiftR", 2n, "0924c19ac0035fd6");
module_fn_113(p_t, "shiftL", 2n, "0920c19ac0035fd6");
module_fn_113(p_t, "ror32", 2n, "092cc11ac0035fd6");
module_fn_113(p_t, "ror64", 2n, "092cc19ac0035fd6");
module_fn_113(p_t, "swap64", 1n, "090cc0dac0035fd6");
module_fn_113(p_t, "swap32", 1n, "0908c05ac0035fd6");
module_fn_113(p_t, "get32", 1n, "090040b9c0035fd6");
module_fn_113(p_t, "put32", 2n, "010000b9c0035fd6");
module_fn_112(p_t, "not", "090040d2c0035fd6");
module_fn_112(p_t, "apply", "ea0300aae00301aa410940f94a0540f940011fd6c0035fd6");
module_fn_112(p_t, "fneg", "090041d2c0035fd6");
module_fn_113(p_t, "fpPlus", 2n, "0000679e2100679e0028611e0900669ec0035fd6");
module_fn_113(p_t, "fpMinus", 2n, "0000679e2100679e0038611e0900669ec0035fd6");
module_fn_113(p_t, "fpTimes", 2n, "0000679e2100679e0008611e0900669ec0035fd6");
module_fn_113(p_t, "fpDivide", 2n, "0000679e2100679e0018611e0900669ec0035fd6");
module_fn_113(p_t, "fpEqual", 2n, "0000679e2100679e0020611ee9179f9ac0035fd6");
module_fn_113(p_t, "fpAbove", 2n, "0000679e2100679e0020611ee9d79f9ac0035fd6");
module_fn_112(p_t, "add", "090001ab47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "sub", "090001eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "mul", "097c019b0a7c419b5ffd89eb40000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "neg", "e90300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "3f0400b181000054ea0300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "090cc19ac0035fd6");
module_fn_112(p_t, "rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "3f0400b181000054ea0300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "090cc19a2981019bc0035fd6");
module_fn_112(p_t, "UInt_add", "090001ab43000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "UInt_sub", "090001eb42000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "UInt_mul", "097c019b0a7cc19b5f0100f140000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "UInt_div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19ac0035fd6");
module_fn_112(p_t, "UInt_rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19a2981019bc0035fd6");
module_fn_112(p_t, "Byte_add", "090001ab3ffd03f149000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "Byte_sub", "090001eb42000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "Byte_mul", "097c019b0a7cc19b5f0100f13ffd03f149000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_112(p_t, "Byte_div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19ac0035fd6");
module_fn_112(p_t, "Byte_rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19a2981019bc0035fd6");
}
function module_fn_61(p_t, p_name, p_count) {
if (rt_eq(p_name, "sysMap")) {
module_fn_113(p_t, p_name, p_count, "c81b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAdvise")) {
module_fn_113(p_t, p_name, p_count, "281d80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysUnmap")) {
module_fn_113(p_t, p_name, p_count, "e81a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysExit")) {
module_fn_113(p_t, p_name, p_count, "a80b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRead")) {
module_fn_113(p_t, p_name, p_count, "e80780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysWrite")) {
module_fn_113(p_t, p_name, p_count, "080880d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysOpen")) {
module_fn_113(p_t, p_name, p_count, "e30302aae20301aae10300aa600c8092080780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysClose")) {
module_fn_113(p_t, p_name, p_count, "280780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysReadlink")) {
module_fn_113(p_t, p_name, p_count, "e30302aae20301aae10300aa600c8092c80980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysUnlink")) {
module_fn_113(p_t, p_name, p_count, "020080d2e10300aa600c8092680480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysLstat")) {
module_fn_113(p_t, p_name, p_count, "032080d2e20301aae10300aa600c8092e80980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFstat")) {
module_fn_113(p_t, p_name, p_count, "080a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysMkdir")) {
module_fn_113(p_t, p_name, p_count, "e20301aae10300aa600c8092480480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysChdir")) {
module_fn_113(p_t, p_name, p_count, "280680d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRename")) {
module_fn_113(p_t, p_name, p_count, "e30301aa620c8092e10300aa600c8092c80480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPid")) {
module_fn_113(p_t, p_name, p_count, "881580d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysEntries")) {
module_fn_113(p_t, p_name, p_count, "a80780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSocket")) {
module_fn_113(p_t, p_name, p_count, "c81880d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysBind")) {
module_fn_113(p_t, p_name, p_count, "081980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAccept")) {
module_fn_113(p_t, p_name, p_count, "481980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAccept4")) {
module_fn_113(p_t, p_name, p_count, "481e80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysTime")) {
module_fn_113(p_t, p_name, p_count, "280e80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSleep")) {
module_fn_113(p_t, p_name, p_count, "a80c80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAlarm")) {
module_fn_113(p_t, p_name, p_count, "ff8300d1ff7f00a9e07f01a9000080d2e1030091020080d2e80c80d2010000d4e90300aaff830091c0035fd6");
return;
}
if (rt_eq(p_name, "sysRmdir")) {
module_fn_113(p_t, p_name, p_count, "024080d2e10300aa600c8092680480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFork")) {
module_fn_113(p_t, p_name, p_count, "200280d2010080d2020080d2030080d2040080d2881b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysExec")) {
module_fn_113(p_t, p_name, p_count, "a81b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysWait")) {
module_fn_113(p_t, p_name, p_count, "882080d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPipe")) {
module_fn_113(p_t, p_name, p_count, "680780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysDup")) {
module_fn_113(p_t, p_name, p_count, "020080d2080380d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysKill")) {
module_fn_113(p_t, p_name, p_count, "281080d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysListen")) {
module_fn_113(p_t, p_name, p_count, "281980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysConnect")) {
module_fn_113(p_t, p_name, p_count, "681980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysName")) {
module_fn_113(p_t, p_name, p_count, "881980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSend")) {
module_fn_113(p_t, p_name, p_count, "c81980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFlags")) {
module_fn_113(p_t, p_name, p_count, "280380d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysOption")) {
module_fn_113(p_t, p_name, p_count, "281a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRandom")) {
module_fn_113(p_t, p_name, p_count, "c82280d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPoll")) {
module_fn_113(p_t, p_name, p_count, "ff4300d1037d80d24408c39a8588039ba57c039ba57c039be41700a9e2030091030080d2040180d2280980d2010000d4e90300aaff430091c0035fd6");
return;
}
let v1179 = rt_concat("unknown Linux ARM64 syscall ", p_name);
rt_fail(v1179);
}
function module_fn_62(p_t, p_name, p_count, p_slot) {
module_fn_113(p_t, p_name, p_count, "fd7bbfa9060080d2070080d2");
module_fn_57(p_t, p_slot, 16n);
module_fn_85(p_t, "100240f900023fd6e90300aafd7bc1a8c0035fd6");
}
function module_fn_63(p_t, p_name, p_work) {
module_fn_113(p_t, p_name, 0n, "49000010c0035fd6fc7bbfa91c1440f9");
module_fn_56(p_t, "call ", p_work);
module_fn_85(p_t, "000080d2fc7bc1a8c0035fd6");
}
function module_fn_64(p_t, p_i) {
module_fn_113(p_t, "startProcess", 3n, "fd7bbfa9e10bbfa9010080d2020080d2030080d2240080d2050080d2060080d2070080d2");
let v1186 = rt_concat("iat", p_i);
module_fn_57(p_t, v1186, 16n);
module_fn_85(p_t, "100240f900023fd6e90300aaff430091fd7bc1a8c0035fd6");
}
function module_fn_65(p_t) {
module_fn_113(p_t, "macWord", 4n, "2a7c029b297cc29b4a0103ab29011f9a0b0040f94a010bab29011f9a0a0000f9c0035fd6");
module_fn_113(p_t, "adcWord", 4n, "7f0400f12a0002ba0a0000f9e9379f9ac0035fd6");
module_fn_113(p_t, "sbbWord", 4n, "ff0303eb2a0002fa0a0000f9e9279f9ac0035fd6");
module_fn_113(p_t, "cpuFlags", 0n, "090080d2c0035fd6");
module_fn_113(p_t, "aesAssist", 1n, "000020d4");
module_fn_113(p_t, "aesRound", 2n, "000020d4");
module_fn_113(p_t, "aesLast", 2n, "000020d4");
module_fn_113(p_t, "carryless", 3n, "000020d4");
}
function module_fn_66(p_n) {
let v1191 = module_fn_82(p_n, 4n);
return v1191;
}
function module_fn_67(p_n) {
let v1194 = module_fn_82(p_n, 8n);
return v1194;
}
function module_fn_68(p_n) {
let v1197 = rt_dictionary();
let v1198 = v1197;
let v1199 = module_fn_82(0n, 64n);
let v1200 = v1199;
let v1201 = p_n;
while (true) {
if (!((v1201>=64n))) break;
rt_pushText(v1198, v1200);
let v1203 = rt_sub(v1201, 64n);
v1201 = v1203;
}
let v1204 = module_fn_82(0n, v1201);
rt_pushText(v1198, v1204);
let v1205 = rt_finish(v1198);
return v1205;
}
function module_fn_69(p_n) {
let v1208 = module_fn_66(p_n);
let v1209 = v1208;
let v1210 = rt_cut(v1209, 6n, 8n);
let v1211 = rt_cut(v1209, 4n, 6n);
let v1212 = rt_cut(v1209, 2n, 4n);
let v1213 = g_cat(v1210, v1211, v1212);
let v1214 = rt_cut(v1209, 0n, 2n);
let v1215 = rt_concat(v1213, v1214);
return v1215;
}
function module_fn_70(p_n) {
let v1218 = rt_add(p_n, 16383n);
let v1219 = rt_div(v1218, 16384n);
let v1220 = rt_mul(v1219, 16384n);
return v1220;
}
function module_fn_71(p_s) {
let v1223 = module_fn_122(p_s);
let v1224 = module_fn_123(v1223, 16n);
return v1224;
}
function module_fn_72(p_name, p_addr, p_size, p_offset, p_file, p_prot) {
let v1227 = rt_dictionary();
let v1228 = v1227;
let v1229 = 0n;
if (rt_eq(p_name, "__TEXT")) {
v1229 = 1n;
}
let v1231 = module_fn_66(25n);
let v1232 = rt_mul(80n, v1229);
let v1233 = rt_add(72n, v1232);
let v1234 = module_fn_66(v1233);
let v1235 = module_fn_71(p_name);
let v1236 = g_cat(v1231, v1234, v1235);
rt_pushText(v1228, v1236);
let v1237 = module_fn_67(p_addr);
let v1238 = module_fn_67(p_size);
let v1239 = module_fn_67(p_offset);
let v1240 = g_cat(v1237, v1238, v1239);
rt_pushText(v1228, v1240);
let v1241 = module_fn_67(p_file);
let v1242 = module_fn_66(p_prot);
let v1243 = module_fn_66(p_prot);
let v1244 = g_cat(v1241, v1242, v1243);
rt_pushText(v1228, v1244);
let v1245 = module_fn_66(v1229);
let v1246 = module_fn_66(0n);
let v1247 = rt_concat(v1245, v1246);
rt_pushText(v1228, v1247);
if ((v1229==1n)) {
let v1249 = module_fn_71("__text");
let v1250 = module_fn_71(p_name);
let v1251 = rt_add(p_addr, 4096n);
let v1252 = module_fn_67(v1251);
let v1253 = g_cat(v1249, v1250, v1252);
rt_pushText(v1228, v1253);
let v1254 = rt_sub(p_size, 4096n);
let v1255 = module_fn_67(v1254);
let v1256 = module_fn_66(4096n);
let v1257 = module_fn_66(2n);
let v1258 = g_cat(v1255, v1256, v1257);
rt_pushText(v1228, v1258);
let v1259 = module_fn_67(0n);
let v1260 = module_fn_68(12n);
let v1261 = g_cat(v1259, "00040080", v1260);
rt_pushText(v1228, v1261);
}
let v1262 = rt_finish(v1228);
return v1262;
}
function module_fn_73(p_kind, p_path, p_lib) {
let v1265 = 12n;
if (p_lib) {
v1265 = 24n;
}
let v1267 = rt_bytes(p_path);
let v1268 = rt_add(v1265, v1267);
let v1269 = rt_add(v1268, 8n);
let v1270 = rt_div(v1269, 8n);
let v1271 = rt_mul(v1270, 8n);
let v1272 = v1271;
let v1273 = module_fn_66(p_kind);
let v1274 = module_fn_66(v1272);
let v1275 = module_fn_66(v1265);
let v1276 = g_cat(v1273, v1274, v1275);
let v1277 = v1276;
if (p_lib) {
let v1279 = module_fn_66(0n);
let v1280 = module_fn_66(65536n);
let v1281 = module_fn_66(65536n);
let v1282 = g_cat(v1279, v1280, v1281);
let v1283 = rt_concat(v1277, v1282);
v1277 = v1283;
}
let v1284 = module_fn_122(p_path);
let v1285 = rt_concat(v1277, v1284);
let v1286 = module_fn_123(v1285, v1272);
return v1286;
}
function module_fn_74(p_code, p_text) {
let v1289 = rt_bytes(p_code);
let v1290 = rt_div(v1289, 2n);
let v1291 = v1290;
let v1292 = rt_add(v1291, 4095n);
let v1293 = rt_div(v1292, 4096n);
let v1294 = v1293;
let v1295 = rt_mul(32n, v1294);
let v1296 = rt_add(96n, v1295);
let v1297 = v1296;
let v1298 = rt_dictionary();
let v1299 = v1298;
let v1300 = rt_add(20n, v1297);
let v1301 = module_fn_69(v1300);
let v1302 = g_cat("fade0cc0", v1301, "000000010000000000000014");
rt_pushText(v1299, v1302);
let v1303 = module_fn_69(v1297);
let v1304 = g_cat("fade0c02", v1303, "0002040000020002");
rt_pushText(v1299, v1304);
let v1305 = module_fn_69(96n);
let v1306 = module_fn_69(88n);
let v1307 = module_fn_69(0n);
let v1308 = g_cat(v1305, v1306, v1307);
rt_pushText(v1299, v1308);
let v1309 = module_fn_69(v1294);
let v1310 = module_fn_69(v1291);
let v1311 = g_cat(v1309, v1310, "2002000c");
rt_pushText(v1299, v1311);
let v1312 = module_fn_68(32n);
rt_pushText(v1299, v1312);
let v1313 = module_fn_69(0n);
let v1314 = module_fn_69(p_text);
let v1315 = module_fn_69(0n);
let v1316 = module_fn_69(1n);
let v1317 = rt_concat(v1315, v1316);
let v1318 = g_cat(v1313, v1314, v1317);
rt_pushText(v1299, v1318);
rt_pushText(v1299, "6772616e00000000");
let v1319 = 0n;
while (true) {
let v1320 = rt_bytes(p_code);
if (!((v1319<v1320))) break;
let v1322 = rt_add(v1319, 8192n);
let v1323 = v1322;
let v1324 = rt_bytes(p_code);
if ((v1323>v1324)) {
let v1326 = rt_bytes(p_code);
v1323 = v1326;
}
let v1327 = rt_cut(p_code, v1319, v1323);
let v1328 = rt_hostPageHash(v1327);
rt_pushText(v1299, v1328);
v1319 = v1323;
}
let v1329 = rt_finish(v1299);
let v1330 = rt_concat(p_code, v1329);
return v1330;
}
function module_fn_75(p_t, p_app) {
let v1333 = 4294967296n;
let v1334 = module_fn_111(p_t);
let v1335 = rt_add(4096n, v1334);
let v1336 = module_fn_70(v1335);
let v1337 = v1336;
let v1338 = rt_add(v1337, 16384n);
let v1339 = v1338;
let v1340 = rt_dictionary();
let v1341 = v1340;
rt_pushText(v1341, "11517200");
let v1342 = 0n;
while (true) {
let v1343 = rt_lookup(p_t, "machImports");
let v1344 = rt_number(v1343);
if (!((v1342<v1344))) break;
let v1346 = rt_digits(v1342);
let v1347 = g_key("mach", v1346);
let v1348 = rt_lookup(p_t, v1347);
let v1349 = v1348;
let v1350 = rt_lookup(p_t, "sqliteStart");
let v1351 = rt_digits(v1342);
if (rt_eq(v1350, v1351)) {
rt_pushText(v1341, "12");
}
let v1353 = module_fn_122(v1349);
let v1354 = g_cat("405f", v1353, "0090");
rt_pushText(v1341, v1354);
let v1355 = rt_digits(v1342);
let v1356 = rt_concat("import", v1355);
let v1357 = rt_sub(v1337, 4096n);
let v1358 = rt_mul(8n, v1342);
let v1359 = rt_add(v1357, v1358);
let v1360 = rt_digits(v1359);
module_fn_86(p_t, v1356, v1360);
let v1361 = rt_add(v1342, 1n);
v1342 = v1361;
}
rt_pushText(v1341, "00");
let v1362 = rt_finish(v1341);
let v1363 = v1362;
let v1364 = rt_bytes(v1363);
let v1365 = rt_div(v1364, 2n);
let v1366 = v1365;
let v1367 = rt_add(v1366, 16n);
let v1368 = rt_div(v1367, 16n);
let v1369 = rt_mul(v1368, 16n);
let v1370 = rt_add(v1339, v1369);
let v1371 = v1370;
let v1372 = rt_add(v1371, 4095n);
let v1373 = rt_div(v1372, 4096n);
let v1374 = rt_mul(32n, v1373);
let v1375 = rt_add(116n, v1374);
let v1376 = v1375;
let v1377 = rt_add(v1371, v1376);
let v1378 = rt_sub(v1377, v1339);
let v1379 = v1378;
let v1380 = rt_dictionary();
let v1381 = v1380;
let v1382 = module_fn_72("__PAGEZERO", 0n, v1333, 0n, 0n, 0n);
rt_pushText(v1381, v1382);
let v1383 = module_fn_72("__TEXT", v1333, v1337, 0n, v1337, 5n);
rt_pushText(v1381, v1383);
let v1384 = rt_add(v1333, v1337);
let v1385 = module_fn_72("__DATA", v1384, 16384n, v1337, 16384n, 3n);
rt_pushText(v1381, v1385);
let v1386 = rt_add(v1333, v1339);
let v1387 = module_fn_70(v1379);
let v1388 = module_fn_72("__LINKEDIT", v1386, v1387, v1339, v1379, 1n);
rt_pushText(v1381, v1388);
let v1389 = module_fn_67(0n);
let v1390 = module_fn_66(v1339);
let v1391 = module_fn_66(v1366);
let v1392 = module_fn_68(24n);
let v1393 = g_cat(v1390, v1391, v1392);
let v1394 = g_cat("2200008030000000", v1389, v1393);
rt_pushText(v1381, v1394);
let v1395 = rt_sub(v1371, 1n);
let v1396 = module_fn_66(v1395);
let v1397 = module_fn_66(0n);
let v1398 = rt_concat(v1396, v1397);
let v1399 = rt_sub(v1371, 1n);
let v1400 = module_fn_66(v1399);
let v1401 = module_fn_66(1n);
let v1402 = rt_concat(v1400, v1401);
let v1403 = g_cat("0200000018000000", v1398, v1402);
rt_pushText(v1381, v1403);
let v1404 = module_fn_68(72n);
let v1405 = rt_concat("0b00000050000000", v1404);
rt_pushText(v1381, v1405);
let v1406 = module_fn_73(14n, "/usr/lib/dyld", false);
rt_pushText(v1381, v1406);
let v1407 = module_fn_73(12n, "/usr/lib/libSystem.B.dylib", true);
rt_pushText(v1381, v1407);
let v1408 = 12n;
let v1409 = rt_hasKey(p_t, "sqliteStart");
if (v1409) {
let v1411 = module_fn_73(12n, "/usr/lib/libsqlite3.dylib", true);
rt_pushText(v1381, v1411);
let v1412 = rt_add(v1408, 1n);
v1408 = v1412;
}
rt_pushText(v1381, "32000000180000000100000000000b0000000b0000000000");
let v1413 = module_fn_67(4096n);
let v1414 = module_fn_67(16777216n);
let v1415 = g_cat("2800008018000000", v1413, v1414);
rt_pushText(v1381, v1415);
let v1416 = module_fn_66(29n);
let v1417 = module_fn_66(16n);
let v1418 = module_fn_66(v1371);
let v1419 = module_fn_66(v1376);
let v1420 = rt_concat(v1418, v1419);
let v1421 = g_cat(v1416, v1417, v1420);
rt_pushText(v1381, v1421);
let v1422 = "0700000103000000";
let v1423 = rt_hasKey(p_t, "arm");
if (v1423) {
v1422 = "0c00000100000000";
}
let v1425 = rt_dictionary();
let v1426 = v1425;
let v1427 = rt_finish(v1381);
let v1428 = v1427;
let v1429 = module_fn_66(2n);
let v1430 = module_fn_66(v1408);
let v1431 = rt_concat(v1429, v1430);
let v1432 = g_cat("cffaedfe", v1422, v1431);
rt_pushText(v1426, v1432);
let v1433 = rt_bytes(v1428);
let v1434 = rt_div(v1433, 2n);
let v1435 = module_fn_66(v1434);
let v1436 = g_cat(v1435, "8500200000000000", v1428);
rt_pushText(v1426, v1436);
let v1437 = rt_sub(4096n, 32n);
let v1438 = rt_bytes(v1428);
let v1439 = rt_div(v1438, 2n);
let v1440 = rt_sub(v1437, v1439);
let v1441 = module_fn_68(v1440);
rt_pushText(v1426, v1441);
module_fn_92(p_app, p_t, v1426);
module_fn_92(p_t, p_t, v1426);
let v1442 = rt_sub(v1339, 4096n);
let v1443 = module_fn_111(p_t);
let v1444 = rt_sub(v1442, v1443);
let v1445 = module_fn_68(v1444);
rt_pushText(v1426, v1445);
let v1446 = rt_sub(v1371, v1339);
let v1447 = rt_sub(v1446, v1366);
let v1448 = module_fn_68(v1447);
let v1449 = rt_concat(v1363, v1448);
rt_pushText(v1426, v1449);
let v1450 = rt_finish(v1426);
let v1451 = module_fn_74(v1450, v1337);
return v1451;
}
function module_fn_76(p_t, p_name, p_count, p_symbol, p_narrow) {
let v1454 = rt_lookup(p_t, "machImports");
let v1455 = v1454;
let v1456 = g_key("mach", v1455);
rt_put(p_t, v1456, p_symbol);
let v1457 = rt_number(v1455);
let v1458 = rt_add(v1457, 1n);
let v1459 = rt_digits(v1458);
rt_put(p_t, "machImports", v1459);
let v1460 = rt_concat("import", v1455);
let v1461 = v1460;
module_fn_113(p_t, p_name, p_count, "");
let v1462 = rt_hasKey(p_t, "arm");
if (v1462) {
module_fn_85(p_t, "fd7bbfa9");
let v1464 = rt_eq(p_symbol, "open");
if (!v1464) {
v1464 = rt_eq(p_symbol, "fcntl"); }
if (v1464) {
module_fn_85(p_t, "e20f1ff8");
}
module_fn_57(p_t, v1461, 16n);
module_fn_85(p_t, "100240f900023fd6");
let v1466 = rt_eq(p_symbol, "open");
if (!v1466) {
v1466 = rt_eq(p_symbol, "fcntl"); }
if (v1466) {
module_fn_85(p_t, "ff430091");
}
if (p_narrow) {
module_fn_85(p_t, "097c4093");
}
else {
module_fn_85(p_t, "e90300aa");
}
module_fn_85(p_t, "fd7bc1a8c0035fd6");
}
else {
module_fn_85(p_t, "4883ec0831c0");
module_fn_88(p_t, "ff15", v1461, true);
if (p_narrow) {
module_fn_85(p_t, "4898");
}
module_fn_85(p_t, "4883c408c3");
}
}
function module_fn_77(p_t) {
rt_put(p_t, "machImports", "0");
let v1474 = "$INODE64";
let v1475 = rt_hasKey(p_t, "arm");
if (v1475) {
v1474 = "";
}
module_fn_76(p_t, "sysExit", 1n, "_exit", true);
module_fn_76(p_t, "sysMap", 6n, "mmap", false);
module_fn_76(p_t, "sysUnmap", 2n, "munmap", true);
module_fn_76(p_t, "sysAdvise", 3n, "madvise", true);
module_fn_76(p_t, "osRead", 3n, "read", false);
module_fn_76(p_t, "osWrite", 3n, "write", false);
module_fn_76(p_t, "sysOpen", 3n, "open", true);
module_fn_76(p_t, "sysClose", 1n, "close", true);
module_fn_76(p_t, "sysUnlink", 1n, "unlink", true);
module_fn_76(p_t, "sysMkdir", 2n, "mkdir", true);
module_fn_76(p_t, "sysChdir", 1n, "chdir", true);
module_fn_76(p_t, "sysRename", 2n, "rename", true);
module_fn_76(p_t, "sysPid", 0n, "getpid", true);
module_fn_76(p_t, "sysTime", 2n, "clock_gettime", true);
module_fn_76(p_t, "sysSleep", 2n, "nanosleep", true);
module_fn_76(p_t, "sysAlarm", 1n, "alarm", true);
module_fn_76(p_t, "sysRmdir", 1n, "rmdir", true);
module_fn_76(p_t, "sysFork", 0n, "fork", true);
module_fn_76(p_t, "sysExec", 3n, "execve", true);
module_fn_76(p_t, "sysWait", 4n, "wait4", true);
module_fn_76(p_t, "sysReal", 2n, "realpath", false);
module_fn_76(p_t, "sysError", 0n, "__error", false);
let v1477 = rt_concat("opendir", v1474);
module_fn_76(p_t, "sysDir", 1n, v1477, false);
let v1478 = rt_concat("readdir", v1474);
module_fn_76(p_t, "sysNext", 1n, v1478, false);
module_fn_76(p_t, "sysEnd", 1n, "closedir", true);
let v1479 = rt_concat("lstat", v1474);
module_fn_76(p_t, "sysLstat", 2n, v1479, true);
}
function module_fn_78(p_t) {
module_fn_76(p_t, "ossocket", 3n, "socket", true);
module_fn_76(p_t, "osbind", 3n, "bind", true);
module_fn_76(p_t, "oslisten", 2n, "listen", true);
module_fn_76(p_t, "osgetsockname", 3n, "getsockname", true);
module_fn_76(p_t, "osaccept", 3n, "accept", true);
module_fn_76(p_t, "ospoll", 3n, "poll", true);
module_fn_76(p_t, "ossend", 4n, "send", false);
module_fn_76(p_t, "osfcntl", 3n, "fcntl", true);
module_fn_76(p_t, "osconnect", 3n, "connect", true);
module_fn_76(p_t, "osgetsockopt", 5n, "getsockopt", true);
module_fn_76(p_t, "ossetsockopt", 5n, "setsockopt", true);
module_fn_76(p_t, "osgetaddrinfo", 4n, "getaddrinfo", true);
module_fn_76(p_t, "osfreeaddrinfo", 1n, "freeaddrinfo", true);
module_fn_76(p_t, "ospipe", 1n, "pipe", true);
module_fn_76(p_t, "osdup2", 2n, "dup2", true);
module_fn_76(p_t, "oskill", 2n, "kill", true);
}
function g_directTarget(p_mode) {
let v1484 = rt_eq(p_mode, "--linux-x64");
if (!v1484) {
v1484 = rt_eq(p_mode, "--windows-x64"); }
let v1485 = v1484;
if (!v1485) {
v1485 = rt_eq(p_mode, "--linux-arm64"); }
let v1486 = v1485;
if (!v1486) {
v1486 = rt_eq(p_mode, "--windows-arm64"); }
let v1487 = v1486;
if (!v1487) {
v1487 = rt_eq(p_mode, "--macos-arm64"); }
let v1488 = v1487;
if (!v1488) {
v1488 = rt_eq(p_mode, "--macos-x64"); }
return v1488;
}
function module_fn_80(p_s, p_start, p_ch) {
let v1491 = p_start;
while (true) {
let v1492 = rt_bytes(p_s);
let v1493 = (v1491<v1492);
if (v1493) {
let v1494 = rt_byteAt(p_s, v1491);
v1493 = (v1494!=p_ch); }
if (!(v1493)) break;
let v1496 = rt_add(v1491, 1n);
v1491 = v1496;
}
let v1497 = rt_bytes(p_s);
if ((v1491==v1497)) {
rt_fail("invalid x64 runtime descriptor");
}
return v1491;
}
function module_fn_81(p_n) {
let v1501 = "0123456789abcdef";
let v1502 = rt_div(p_n, 16n);
let v1503 = v1502;
let v1504 = rt_rem(p_n, 16n);
let v1505 = v1504;
let v1506 = rt_add(v1503, 1n);
let v1507 = rt_cut(v1501, v1503, v1506);
let v1508 = rt_add(v1505, 1n);
let v1509 = rt_cut(v1501, v1505, v1508);
let v1510 = rt_concat(v1507, v1509);
return v1510;
}
function module_fn_82(p_value, p_width) {
let v1513 = 0n;
let v1514 = "";
let v1515 = p_value;
while (true) {
if (!((v1513<p_width))) break;
let v1517 = rt_rem(v1515, 256n);
let v1518 = rt_add(v1517, 256n);
let v1519 = rt_rem(v1518, 256n);
let v1520 = v1519;
let v1521 = module_fn_81(v1520);
let v1522 = rt_concat(v1514, v1521);
v1514 = v1522;
let v1523 = rt_sub(v1515, v1520);
let v1524 = rt_div(v1523, 256n);
v1515 = v1524;
let v1525 = rt_add(v1513, 1n);
v1513 = v1525;
}
return v1514;
}
function module_fn_83(p_s) {
let v1528 = 0n;
let v1529 = 0n;
let v1530 = 0n;
while (true) {
let v1531 = rt_bytes(p_s);
if (!((v1530<v1531))) break;
let v1533 = rt_mul(v1529, 10n);
let v1534 = rt_byteAt(p_s, v1530);
let v1535 = rt_add(v1533, v1534);
let v1536 = rt_sub(v1535, 48n);
let v1537 = v1536;
let v1538 = rt_mul(v1528, 10n);
let v1539 = rt_div(v1537, 4294967296n);
let v1540 = rt_add(v1538, v1539);
v1528 = v1540;
let v1541 = rt_rem(v1537, 4294967296n);
v1529 = v1541;
let v1542 = rt_add(v1530, 1n);
v1530 = v1542;
}
let v1543 = module_fn_82(v1529, 4n);
let v1544 = module_fn_82(v1528, 4n);
let v1545 = rt_concat(v1543, v1544);
return v1545;
}
function module_fn_84(p_slot) {
let v1548 = rt_bytes(p_slot);
let v1549 = rt_sub(v1548, 6n);
let v1550 = rt_cut(p_slot, 0n, v1549);
let v1551 = rt_number(v1550);
let v1552 = module_fn_82(v1551, 4n);
return v1552;
}
function module_fn_85(p_t, p_hex) {
let v1555 = rt_lookup(p_t, "chunk");
let v1556 = rt_concat(v1555, p_hex);
let v1557 = v1556;
rt_put(p_t, "chunk", v1557);
let v1558 = rt_lookup(p_t, "pc64");
let v1559 = rt_number(v1558);
let v1560 = rt_bytes(p_hex);
let v1561 = rt_div(v1560, 2n);
let v1562 = rt_add(v1559, v1561);
let v1563 = rt_digits(v1562);
rt_put(p_t, "pc64", v1563);
}
function module_fn_86(p_t, p_name, p_value) {
let v1566 = g_key("address", p_name);
let v1567 = v1566;
let v1568 = rt_hasKey(p_t, v1567);
if (v1568) {
let v1570 = rt_concat("duplicate x64 symbol ", p_name);
rt_fail(v1570);
}
rt_put(p_t, v1567, p_value);
}
function module_fn_87(p_t, p_name) {
rt_put(p_t, "raxSlot", "");
let v1573 = rt_lookup(p_t, "pc64");
module_fn_86(p_t, p_name, v1573);
}
function module_fn_88(p_t, p_opcode, p_symbol, p_relative) {
let v1576 = rt_hasKey(p_t, "arm");
let v1577 = v1576;
if (v1577) {
v1577 = rt_eq(p_opcode, "e8"); }
if (v1577) {
module_fn_56(p_t, "call ", p_symbol);
return;
}
module_fn_85(p_t, p_opcode);
let v1579 = rt_lookup(p_t, "fixups");
let v1580 = v1579;
let v1581 = rt_lookup(p_t, "pc64");
let v1582 = rt_number(v1581);
let v1583 = rt_add(v1582, 4n);
let v1584 = v1583;
let v1585 = rt_hasKey(p_t, "arm");
if (v1585) {
let v1587 = g_key("site", v1580);
let v1588 = rt_sub(v1584, 4n);
let v1589 = rt_digits(v1588);
rt_put(p_t, v1587, v1589);
}
let v1590 = g_key("chunk", v1580);
let v1591 = rt_lookup(p_t, "chunk");
rt_put(p_t, v1590, v1591);
rt_put(p_t, "chunk", "");
let v1592 = g_key("symbol64", v1580);
rt_put(p_t, v1592, p_symbol);
let v1593 = 0n;
if (p_relative) {
v1593 = v1584;
}
let v1595 = g_key("base64", v1580);
let v1596 = rt_digits(v1593);
rt_put(p_t, v1595, v1596);
let v1597 = rt_digits(v1584);
rt_put(p_t, "pc64", v1597);
let v1598 = rt_number(v1580);
let v1599 = rt_add(v1598, 1n);
let v1600 = rt_digits(v1599);
rt_put(p_t, "fixups", v1600);
}
function module_fn_89(p_t) {
rt_put(p_t, "pc64", "0");
rt_put(p_t, "fixups", "0");
let v1603 = rt_hasKey(p_t, "arm");
if (v1603) {
module_fn_56(p_t, "jmp ", "bareEntry");
return;
}
let v1605 = rt_hasKey(p_t, "freestanding");
if (v1605) {
module_fn_88(p_t, "e9", "bareEntry", true);
}
else {
module_fn_88(p_t, "e9", "g_main", true);
}
}
function module_fn_90(p_t, p_name, p_quoted) {
let v1610 = rt_dictionary();
let v1611 = v1610;
let v1612 = 1n;
while (true) {
let v1613 = rt_bytes(p_quoted);
let v1614 = rt_sub(v1613, 1n);
if (!((v1612<v1614))) break;
let v1616 = rt_byteAt(p_quoted, v1612);
let v1617 = v1616;
if ((v1617==92n)) {
let v1619 = rt_add(v1612, 1n);
v1612 = v1619;
let v1620 = rt_byteAt(p_quoted, v1612);
v1617 = v1620;
if ((v1617==110n)) {
v1617 = 10n;
}
else {
if ((v1617==114n)) {
v1617 = 13n;
}
else {
if ((v1617==116n)) {
v1617 = 9n;
}
}
}
}
let v1624 = module_fn_81(v1617);
rt_pushText(v1611, v1624);
let v1625 = rt_add(v1612, 1n);
v1612 = v1625;
}
let v1626 = rt_finish(v1611);
let v1627 = rt_concat(v1626, "00");
let v1628 = v1627;
let v1629 = rt_hasKey(p_t, "arm");
if (v1629) {
let v1631 = rt_bytes(v1628);
let v1632 = rt_add(v1631, 7n);
let v1633 = rt_div(v1632, 8n);
let v1634 = v1633;
let v1635 = rt_add(335544321n, v1634);
module_fn_53(p_t, v1635);
module_fn_87(p_t, p_name);
let v1636 = rt_mul(v1634, 4n);
let v1637 = rt_bytes(v1628);
let v1638 = rt_div(v1637, 2n);
let v1639 = rt_sub(v1636, v1638);
let v1640 = module_fn_82(0n, v1639);
let v1641 = rt_concat(v1628, v1640);
module_fn_85(p_t, v1641);
return;
}
let v1642 = rt_bytes(v1628);
let v1643 = rt_div(v1642, 2n);
let v1644 = module_fn_82(v1643, 4n);
let v1645 = rt_concat("e9", v1644);
module_fn_85(p_t, v1645);
module_fn_87(p_t, p_name);
module_fn_85(p_t, v1628);
}
function module_fn_91(p_t) {
let v1648 = rt_lookup(p_t, "imageOS");
let v1649 = rt_eq(v1648, "--windows-x64");
let v1650 = "target/portable/linux-x64.grt";
let v1651 = "GRAN-x64-v1";
if (v1649) {
v1650 = "target/portable/windows-x64.grt";
v1651 = "GRAN-pe-v1";
}
let v1653 = rt_resource(v1650);
let v1654 = v1653;
let v1655 = module_fn_80(v1654, 0n, 10n);
let v1656 = v1655;
let v1657 = rt_cut(v1654, 0n, v1656);
if (!rt_eq(v1657, v1651)) {
rt_fail("incompatible x64 runtime");
}
let v1659 = rt_add(v1656, 1n);
v1656 = v1659;
while (true) {
let v1660 = rt_byteAt(v1654, v1656);
if (!((v1660!=10n))) break;
let v1662 = module_fn_80(v1654, v1656, 32n);
let v1663 = v1662;
let v1664 = rt_add(v1663, 1n);
let v1665 = module_fn_80(v1654, v1664, 10n);
let v1666 = v1665;
let v1667 = rt_cut(v1654, v1656, v1663);
let v1668 = rt_add(v1663, 1n);
let v1669 = rt_cut(v1654, v1668, v1666);
module_fn_86(p_t, v1667, v1669);
let v1670 = rt_add(v1666, 1n);
v1656 = v1670;
}
let v1671 = rt_dictionary();
let v1672 = v1671;
let v1673 = rt_lookup(p_t, "pc64");
let v1674 = rt_number(v1673);
let v1675 = v1674;
if ((v1675>1073741824n)) {
rt_fail("x64 program exceeds 1 GiB");
}
let v1677 = rt_add(v1656, 1n);
let v1678 = module_fn_80(v1654, v1677, 10n);
let v1679 = v1678;
if (v1649) {
let v1681 = rt_add(v1656, 1n);
let v1682 = rt_cut(v1654, v1681, v1679);
let v1683 = rt_number(v1682);
let v1684 = v1683;
v1656 = v1679;
let v1685 = rt_add(v1656, 1n);
let v1686 = module_fn_80(v1654, v1685, 10n);
v1679 = v1686;
let v1687 = rt_add(v1656, 1n);
let v1688 = rt_cut(v1654, v1687, v1679);
let v1689 = rt_number(v1688);
let v1690 = v1689;
let v1691 = rt_add(v1675, 511n);
let v1692 = rt_div(v1691, 512n);
let v1693 = rt_mul(v1692, 512n);
let v1694 = v1693;
let v1695 = rt_add(v1675, 4095n);
let v1696 = rt_div(v1695, 4096n);
let v1697 = rt_mul(v1696, 4096n);
let v1698 = rt_add(v1684, v1697);
let v1699 = v1698;
let v1700 = rt_add(v1690, v1694);
let v1701 = [v1700, v1699, v1675, v1694];
let v1702 = v1701;
let v1703 = 0n;
let v1704 = rt_add(v1679, 1n);
let v1705 = v1704;
while (true) {
if (!((v1703<5n))) break;
let v1707 = module_fn_80(v1654, v1705, 10n);
let v1708 = v1707;
let v1709 = rt_cut(v1654, v1705, v1708);
rt_pushText(v1672, v1709);
if ((v1703<4n)) {
let v1711 = rt_index(v1702, v1703);
let v1712 = module_fn_82(v1711, 4n);
rt_pushText(v1672, v1712);
}
let v1713 = rt_add(v1708, 1n);
v1705 = v1713;
let v1714 = rt_add(v1703, 1n);
v1703 = v1714;
}
}
else {
let v1716 = rt_add(v1679, 1n);
let v1717 = module_fn_80(v1654, v1716, 10n);
let v1718 = v1717;
let v1719 = module_fn_82(v1675, 8n);
let v1720 = v1719;
let v1721 = rt_add(v1656, 1n);
let v1722 = rt_cut(v1654, v1721, v1679);
rt_pushText(v1672, v1722);
let v1723 = rt_concat(v1720, v1720);
rt_pushText(v1672, v1723);
let v1724 = rt_add(v1679, 1n);
let v1725 = rt_cut(v1654, v1724, v1718);
rt_pushText(v1672, v1725);
}
module_fn_92(p_t, p_t, v1672);
if (v1649) {
let v1727 = rt_rem(v1675, 512n);
let v1728 = rt_sub(512n, v1727);
let v1729 = rt_rem(v1728, 512n);
let v1730 = module_fn_82(0n, v1729);
rt_pushText(v1672, v1730);
}
let v1731 = rt_finish(v1672);
return v1731;
}
function module_fn_92(p_t, p_runtime, p_out) {
let v1734 = 0n;
while (true) {
let v1735 = rt_lookup(p_t, "fixups");
let v1736 = rt_number(v1735);
if (!((v1734<v1736))) break;
let v1738 = rt_digits(v1734);
let v1739 = v1738;
let v1740 = g_key("symbol64", v1739);
let v1741 = rt_lookup(p_t, v1740);
let v1742 = v1741;
let v1743 = g_key("address", v1742);
let v1744 = rt_lookup(p_t, v1743);
let v1745 = v1744;
let v1746 = rt_eq(v1745, "");
if (v1746) {
let v1747 = rt_hasKey(p_t, "freestanding");
v1746 = v1747; }
if (v1746) {
let v1749 = g_key("address", v1742);
let v1750 = rt_lookup(p_runtime, v1749);
v1745 = v1750;
if (rt_eq(v1745, "")) {
let v1752 = rt_concat("unsupported freestanding runtime operation ", v1742);
rt_fail(v1752);
}
}
if (rt_eq(v1745, "")) {
let v1754 = rt_concat("missing x64 symbol ", v1742);
rt_fail(v1754);
}
let v1755 = rt_number(v1745);
let v1756 = g_key("base64", v1739);
let v1757 = rt_lookup(p_t, v1756);
let v1758 = rt_number(v1757);
let v1759 = rt_sub(v1755, v1758);
let v1760 = v1759;
let v1761 = (v1760>2147483647n);
if (!v1761) {
let v1762 = rt_sub(0n, 2147483648n);
v1761 = (v1760<v1762); }
if (v1761) {
rt_fail("x64 displacement out of range");
}
let v1764 = g_key("chunk", v1739);
let v1765 = rt_lookup(p_t, v1764);
rt_pushText(p_out, v1765);
let v1766 = g_key("armFix", v1739);
let v1767 = rt_lookup(p_t, v1766);
let v1768 = v1767;
if (!rt_eq(v1768, "")) {
let v1770 = g_key("site", v1739);
let v1771 = rt_lookup(p_t, v1770);
let v1772 = rt_number(v1771);
let v1773 = rt_sub(v1760, v1772);
let v1774 = v1773;
let v1775 = rt_rem(v1774, 4n);
let v1776 = (v1775!=0n);
if (!v1776) {
let v1777 = rt_neg(134217728n);
v1776 = (v1774<v1777); }
let v1778 = v1776;
if (!v1778) {
v1778 = (v1774>=134217728n); }
if (v1778) {
rt_fail("ARM64 branch out of range");
}
let v1780 = 335544320n;
if (rt_eq(v1768, "bl")) {
v1780 = 2483027968n;
}
let v1782 = rt_div(v1774, 4n);
let v1783 = rt_add(v1782, 67108864n);
let v1784 = rt_rem(v1783, 67108864n);
let v1785 = rt_add(v1780, v1784);
let v1786 = module_fn_82(v1785, 4n);
rt_pushText(p_out, v1786);
}
else {
let v1788 = module_fn_82(v1760, 4n);
rt_pushText(p_out, v1788);
}
let v1789 = rt_add(v1734, 1n);
v1734 = v1789;
}
let v1790 = rt_lookup(p_t, "chunk");
rt_pushText(p_out, v1790);
}
function module_fn_93(p_message) {
if (!rt_eq(p_message, "")) {
rt_fail(p_message);
}
}
function module_fn_94(p_dir, p_file) {
let v1796 = g_cat(p_dir, "/", p_file);
return v1796;
}
function module_fn_95(p_dir) {
let v1799 = rt_dictionary();
let v1800 = v1799;
let v1801 = rt_hostEntries(v1800, p_dir);
module_fn_93(v1801);
return v1800;
}
function module_fn_96(p_path) {
let v1804 = rt_bytes(p_path);
let v1805 = v1804;
while (true) {
let v1806 = (v1805>0n);
if (v1806) {
let v1807 = rt_sub(v1805, 1n);
let v1808 = rt_byteAt(p_path, v1807);
v1806 = (v1808!=47n); }
let v1809 = v1806;
if (v1809) {
let v1810 = rt_sub(v1805, 1n);
let v1811 = rt_byteAt(p_path, v1810);
v1809 = (v1811!=92n); }
if (!(v1809)) break;
let v1813 = rt_sub(v1805, 1n);
v1805 = v1813;
}
let v1814 = rt_bytes(p_path);
let v1815 = rt_cut(p_path, v1805, v1814);
return v1815;
}
function module_fn_97(p_path) {
let v1818 = rt_bytes(p_path);
let v1819 = (v1818>=5n);
if (v1819) {
let v1820 = rt_bytes(p_path);
let v1821 = rt_sub(v1820, 5n);
let v1822 = rt_bytes(p_path);
let v1823 = rt_cut(p_path, v1821, v1822);
v1819 = rt_eq(v1823, ".gran"); }
let v1824 = v1819;
if (v1824) {
let v1825 = rt_hostKind(p_path);
v1824 = rt_eq(v1825, "file"); }
return v1824;
}
function module_fn_98(p_name) {
let v1828 = rt_byteAt(p_name, 0n);
let v1829 = g_letter(v1828);
if ((!v1829)) {
return false;
}
let v1831 = 1n;
while (true) {
let v1832 = rt_bytes(p_name);
if (!((v1831<v1832))) break;
let v1834 = rt_byteAt(p_name, v1831);
let v1835 = g_letter(v1834);
let v1836 = (!v1835);
if (v1836) {
let v1837 = rt_byteAt(p_name, v1831);
let v1838 = g_digit(v1837);
v1836 = (!v1838); }
if (v1836) {
return false;
}
let v1840 = rt_add(v1831, 1n);
v1831 = v1840;
}
return true;
}
function module_fn_99(p_path) {
let v1843 = rt_hostKind(p_path);
if (rt_eq(v1843, "")) {
let v1845 = rt_hostMkdir(p_path);
module_fn_93(v1845);
}
let v1846 = rt_hostKind(p_path);
if (!rt_eq(v1846, "dir")) {
let v1848 = rt_concat("expected real directory ", p_path);
rt_fail(v1848);
}
}
function module_fn_100(p_dir) {
let v1851 = 0n;
while (true) {
let v1852 = rt_bytes(p_dir);
if (!((v1851<v1852))) break;
let v1854 = rt_byteAt(p_dir, v1851);
let v1855 = v1854;
let v1856 = (v1851>0n);
if (v1856) {
let v1857 = (v1855==47n);
if (!v1857) {
let v1858 = (v1855==92n);
if (v1858) {
let v1859 = rt_machineTarget();
let v1860 = rt_eq(v1859, "--windows-x64");
if (!v1860) {
let v1861 = rt_machineTarget();
v1860 = rt_eq(v1861, "--windows-arm64"); }
v1858 = v1860; }
v1857 = v1858; }
v1856 = v1857; }
let v1862 = v1856;
if (v1862) {
let v1863 = rt_sub(v1851, 1n);
let v1864 = rt_byteAt(p_dir, v1863);
v1862 = (v1864!=58n); }
if (v1862) {
let v1866 = rt_cut(p_dir, 0n, v1851);
let v1867 = v1866;
let v1868 = rt_hostKind(v1867);
if (rt_eq(v1868, "")) {
module_fn_99(v1867);
}
}
let v1870 = rt_add(v1851, 1n);
v1851 = v1870;
}
module_fn_99(p_dir);
let v1871 = module_fn_95(p_dir);
let v1872 = rt_lookup(v1871, "length");
if (!rt_eq(v1872, "0")) {
rt_fail("init needs an empty directory");
}
let v1874 = rt_hostReal(p_dir);
let v1875 = module_fn_96(v1874);
let v1876 = v1875;
let v1877 = "pkg_";
let v1878 = 0n;
while (true) {
let v1879 = rt_bytes(v1876);
if (!((v1878<v1879))) break;
let v1881 = rt_byteAt(v1876, v1878);
let v1882 = v1881;
let v1883 = g_letter(v1882);
let v1884 = v1883;
if (!v1884) {
let v1885 = g_digit(v1882);
v1884 = v1885; }
if (v1884) {
let v1887 = rt_add(v1878, 1n);
let v1888 = rt_cut(v1876, v1878, v1887);
let v1889 = rt_concat(v1877, v1888);
v1877 = v1889;
}
else {
let v1891 = rt_concat(v1877, "_");
v1877 = v1891;
}
let v1892 = rt_add(v1878, 1n);
v1878 = v1892;
}
let v1893 = module_fn_94(p_dir, "tests");
module_fn_99(v1893);
let v1894 = module_fn_94(p_dir, "gran.json");
let v1895 = g_cat("{\n  \"name\": \"", v1877, "\",\n  \"dependencies\": {}\n}\n");
rt_saveText(v1894, v1895);
let v1896 = module_fn_94(p_dir, "main.gran");
rt_saveText(v1896, "mod math;\nfn main() { print(math::double(21)); }\n");
let v1897 = module_fn_94(p_dir, "math.gran");
rt_saveText(v1897, "fn double(n: Int) -> Int { return n*2; }\n");
let v1898 = module_fn_94(p_dir, "tests/math.gran");
rt_saveText(v1898, "mod math;\nfn main() { if math::double(21) != 42 { fail(\"double\"); } }\n");
}
function module_fn_101(p_doc, p_id, p_name) {
let v1901 = module_fn_241(p_doc, p_id, p_name);
let v1902 = v1901;
let v1903 = module_fn_236(p_doc, v1902);
if (!rt_eq(v1903, "string")) {
let v1905 = rt_concat("expected string field ", p_name);
rt_fail(v1905);
}
let v1906 = module_fn_237(p_doc, v1902);
return v1906;
}
function module_fn_102(p_version, p_url, p_hash) {
let v1909 = module_fn_274(p_version, ".");
let v1910 = v1909;
let v1911 = module_fn_271(v1910);
let v1912 = (v1911!=3n);
if (!v1912) {
let v1913 = rt_bytes(p_hash);
v1912 = (v1913!=64n); }
if (v1912) {
return false;
}
let v1915 = 0n;
while (true) {
if (!((v1915<3n))) break;
let v1917 = module_fn_273(v1910, v1915);
let v1918 = v1917;
let v1919 = rt_eq(v1918, "");
if (!v1919) {
let v1920 = rt_bytes(v1918);
let v1921 = (v1920>1n);
if (v1921) {
let v1922 = rt_byteAt(v1918, 0n);
v1921 = (v1922==48n); }
v1919 = v1921; }
if (v1919) {
return false;
}
let v1924 = 0n;
while (true) {
let v1925 = rt_bytes(v1918);
if (!((v1924<v1925))) break;
let v1927 = rt_byteAt(v1918, v1924);
let v1928 = g_digit(v1927);
if ((!v1928)) {
return false;
}
let v1930 = rt_add(v1924, 1n);
v1924 = v1930;
}
let v1931 = rt_add(v1915, 1n);
v1915 = v1931;
}
v1915 = 0n;
while (true) {
if (!((v1915<64n))) break;
let v1933 = rt_byteAt(p_hash, v1915);
let v1934 = v1933;
let v1935 = g_digit(v1934);
let v1936 = (!v1935);
if (v1936) {
let v1937 = (v1934<97n);
if (!v1937) {
v1937 = (v1934>102n); }
v1936 = v1937; }
if (v1936) {
return false;
}
let v1939 = rt_add(v1915, 1n);
v1915 = v1939;
}
let v1940 = module_fn_267(p_url, 0n, "https://");
let v1941 = (!v1940);
if (!v1941) {
let v1942 = rt_bytes(p_url);
v1941 = (v1942<=8n); }
let v1943 = v1941;
if (!v1943) {
let v1944 = rt_byteAt(p_url, 8n);
v1943 = (v1944==47n); }
if (v1943) {
return false;
}
v1915 = 8n;
while (true) {
let v1946 = rt_bytes(p_url);
if (!((v1915<v1946))) break;
let v1948 = rt_byteAt(p_url, v1915);
let v1949 = v1948;
let v1950 = (v1949<=32n);
if (!v1950) {
v1950 = (v1949==127n); }
let v1951 = v1950;
if (!v1951) {
v1951 = (v1949==92n); }
let v1952 = v1951;
if (!v1952) {
v1952 = (v1949==34n); }
let v1953 = v1952;
if (!v1953) {
v1953 = (v1949==35n); }
let v1954 = v1953;
if (!v1954) {
v1954 = (v1949==63n); }
let v1955 = v1954;
if (!v1955) {
v1955 = (v1949==64n); }
if (v1955) {
return false;
}
let v1957 = rt_add(v1915, 1n);
v1915 = v1957;
}
return true;
}
function module_fn_103(p_g, p_name, p_identity, p_hash) {
let v1960 = rt_lookup(p_g, "length");
let v1961 = v1960;
rt_put(p_g, v1961, p_name);
let v1962 = rt_number(v1961);
let v1963 = rt_add(v1962, 1n);
let v1964 = rt_digits(v1963);
rt_put(p_g, "length", v1964);
let v1965 = g_key("id", p_name);
rt_put(p_g, v1965, p_identity);
let v1966 = g_key("hash", p_name);
rt_put(p_g, v1966, p_hash);
}
function module_fn_104(p_g, p_doc, p_id, p_name) {
let v1969 = module_fn_236(p_doc, p_id);
let v1970 = !rt_eq(v1969, "object");
if (!v1970) {
let v1971 = module_fn_238(p_doc, p_id);
v1970 = (v1971!=3n); }
if (v1970) {
let v1973 = rt_concat("expected pinned dependency ", p_name);
rt_fail(v1973);
}
let v1974 = module_fn_101(p_doc, p_id, "version");
let v1975 = v1974;
let v1976 = module_fn_101(p_doc, p_id, "url");
let v1977 = v1976;
let v1978 = module_fn_101(p_doc, p_id, "sha256");
let v1979 = v1978;
let v1980 = module_fn_102(v1975, v1977, v1979);
if ((!v1980)) {
let v1982 = rt_concat("expected exact version, HTTPS URL and lowercase sha256 for ", p_name);
rt_fail(v1982);
}
let v1983 = g_cat(v1977, " ", v1975);
let v1984 = g_cat(v1983, " ", v1979);
let v1985 = v1984;
let v1986 = g_key("id", p_name);
let v1987 = rt_hasKey(p_g, v1986);
if (v1987) {
let v1989 = g_key("id", p_name);
let v1990 = rt_lookup(p_g, v1989);
if (!rt_eq(v1990, v1985)) {
let v1992 = rt_concat("conflicting package ", p_name);
rt_fail(v1992);
}
return;
}
module_fn_103(p_g, p_name, v1985, v1979);
let v1993 = g_key("url", p_name);
rt_put(p_g, v1993, v1977);
}
function module_fn_105(p_g, p_root, p_name, p_fetch) {
let v1996 = g_key("hash", p_name);
let v1997 = rt_lookup(p_g, v1996);
let v1998 = v1997;
let v1999 = module_fn_94(p_root, ".gran");
let v2000 = v1999;
let v2001 = module_fn_94(v2000, "packages");
let v2002 = v2001;
let v2003 = p_fetch;
if (v2003) {
let v2004 = rt_hostKind(v2000);
v2003 = rt_eq(v2004, ""); }
if (v2003) {
module_fn_99(v2000);
}
let v2006 = rt_hostKind(v2000);
if (rt_eq(v2006, "")) {
let v2008 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2008);
}
let v2009 = rt_hostKind(v2000);
if (!rt_eq(v2009, "dir")) {
rt_fail("invalid package cache directory");
}
let v2011 = p_fetch;
if (v2011) {
let v2012 = rt_hostKind(v2002);
v2011 = rt_eq(v2012, ""); }
if (v2011) {
module_fn_99(v2002);
}
let v2014 = rt_hostKind(v2002);
if (rt_eq(v2014, "")) {
let v2016 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2016);
}
let v2017 = rt_hostKind(v2002);
if (!rt_eq(v2017, "dir")) {
rt_fail("invalid package cache directory");
}
let v2019 = rt_concat(v1998, ".gran");
let v2020 = module_fn_94(v2002, v2019);
let v2021 = v2020;
let v2022 = rt_hostKind(v2021);
let v2023 = v2022;
let v2024 = "";
if (rt_eq(v2023, "file")) {
let v2026 = rt_hostReadSmall(v2021);
v2024 = v2026;
}
else {
if (!rt_eq(v2023, "")) {
rt_fail("invalid package cache entry");
}
else {
if ((!p_fetch)) {
let v2029 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2029);
}
else {
let v2030 = rt_lookup(p_g, "mirror");
if (!rt_eq(v2030, "")) {
let v2032 = rt_lookup(p_g, "mirror");
let v2033 = rt_concat(v1998, ".gran");
let v2034 = module_fn_94(v2032, v2033);
let v2035 = v2034;
let v2036 = rt_hostKind(v2035);
if (!rt_eq(v2036, "file")) {
let v2038 = rt_concat("missing or invalid offline package ", p_name);
rt_fail(v2038);
}
let v2039 = rt_hostReadSmall(v2035);
v2024 = v2039;
}
else {
let v2041 = g_key("url", p_name);
let v2042 = rt_lookup(p_g, v2041);
let v2043 = rt_hostFetch(v2042);
let v2044 = v2043;
let v2045 = rt_lookup(v2044, "error");
module_fn_93(v2045);
let v2046 = rt_lookup(v2044, "status");
if (!rt_eq(v2046, "200")) {
let v2048 = rt_lookup(v2044, "status");
let v2049 = rt_concat(" HTTP ", v2048);
let v2050 = g_cat("cannot fetch ", p_name, v2049);
rt_fail(v2050);
}
let v2051 = rt_lookup(v2044, "body");
v2024 = v2051;
}
}
}
}
let v2052 = rt_bytes(v2024);
let v2053 = (v2052==0n);
if (!v2053) {
let v2054 = rt_bytes(v2024);
v2053 = (v2054>1048576n); }
if (v2053) {
let v2056 = rt_concat("empty or oversized package ", p_name);
rt_fail(v2056);
}
let v2057 = rt_hostSha256(v2024);
if (!rt_eq(v2057, v1998)) {
let v2059 = rt_concat("checksum mismatch for ", p_name);
rt_fail(v2059);
}
if (rt_eq(v2023, "")) {
let v2061 = rt_hostReplace(v2021, v2024);
module_fn_93(v2061);
}
if (p_fetch) {
let v2063 = rt_concat(" ", v1998);
let v2064 = g_cat("verified ", p_name, v2063);
rt_printStr(v2064);
}
let v2065 = g_key("source", p_name);
rt_put(p_g, v2065, v2024);
let v2066 = g_key("file", p_name);
rt_put(p_g, v2066, v2021);
}
function module_fn_106(p_g, p_dir, p_expected, p_depth) {
if ((p_depth>64n)) {
rt_fail("dependency graph too deep");
}
let v2070 = rt_hostReal(p_dir);
let v2071 = v2070;
let v2072 = g_key("id", p_expected);
let v2073 = rt_hasKey(p_g, v2072);
if (v2073) {
let v2075 = g_key("active", p_expected);
let v2076 = rt_lookup(p_g, v2075);
if (rt_eq(v2076, "yes")) {
let v2078 = rt_concat("dependency cycle at ", v2071);
rt_fail(v2078);
}
let v2079 = g_key("id", p_expected);
let v2080 = rt_lookup(p_g, v2079);
if (!rt_eq(v2080, v2071)) {
let v2082 = rt_concat("conflicting package ", p_expected);
rt_fail(v2082);
}
return;
}
let v2083 = module_fn_94(v2071, "gran.json");
let v2084 = v2083;
let v2085 = rt_hostReadSmall(v2084);
let v2086 = v2085;
let v2087 = rt_dictionary();
let v2088 = v2087;
let v2089 = module_fn_249(v2086);
let v2090 = v2089;
if (v2090.ok) {
v2088 = v2090.val;
}
else {
let v2095 = g_cat(v2084, ": ", v2090.err);
rt_fail(v2095);
}
let v2096 = module_fn_101(v2088, 0n, "name");
let v2097 = v2096;
let v2098 = module_fn_98(v2097);
let v2099 = (!v2098);
if (!v2099) {
let v2100 = !rt_eq(p_expected, "");
if (v2100) {
v2100 = !rt_eq(p_expected, v2097); }
v2099 = v2100; }
if (v2099) {
let v2102 = rt_concat("invalid or mismatched package name in ", v2084);
rt_fail(v2102);
}
let v2103 = rt_dictionary();
let v2104 = v2103;
rt_pushText(v2104, v2086);
if (!rt_eq(p_expected, "")) {
let v2106 = module_fn_95(v2071);
let v2107 = v2106;
let v2108 = 0n;
while (true) {
let v2109 = rt_lookup(v2107, "length");
let v2110 = rt_number(v2109);
if (!((v2108<v2110))) break;
let v2112 = rt_digits(v2108);
let v2113 = rt_lookup(v2107, v2112);
let v2114 = v2113;
let v2115 = module_fn_97(v2114);
if (v2115) {
let v2117 = rt_readText(v2114);
let v2118 = v2117;
let v2119 = module_fn_96(v2114);
let v2120 = module_fn_250(v2119);
let v2121 = g_cat("[", v2120, ",");
rt_pushText(v2104, v2121);
let v2122 = rt_bytes(v2118);
let v2123 = rt_digits(v2122);
let v2124 = g_cat(v2123, "]", v2118);
rt_pushText(v2104, v2124);
let v2125 = module_fn_96(v2114);
if (rt_eq(v2125, "lib.gran")) {
let v2127 = g_key("source", v2097);
rt_put(p_g, v2127, v2118);
let v2128 = g_key("file", v2097);
rt_put(p_g, v2128, v2114);
}
}
let v2129 = rt_add(v2108, 1n);
v2108 = v2129;
}
let v2130 = g_key("source", v2097);
let v2131 = rt_hasKey(p_g, v2130);
if ((!v2131)) {
let v2133 = rt_concat("missing lib.gran in ", v2071);
rt_fail(v2133);
}
}
else {
let v2134 = module_fn_94(v2071, "main.gran");
let v2135 = module_fn_97(v2134);
if ((!v2135)) {
let v2137 = rt_concat("missing main.gran in ", v2071);
rt_fail(v2137);
}
}
let v2138 = rt_finish(v2104);
let v2139 = rt_hostSha256(v2138);
module_fn_103(p_g, v2097, v2071, v2139);
let v2140 = g_key("active", v2097);
rt_put(p_g, v2140, "yes");
let v2141 = module_fn_241(v2088, 0n, "dependencies");
let v2142 = v2141;
if ((v2142>=0n)) {
let v2144 = module_fn_236(v2088, v2142);
if (!rt_eq(v2144, "object")) {
let v2146 = rt_concat("expected dependency map in ", v2084);
rt_fail(v2146);
}
let v2147 = module_fn_238(v2088, v2142);
let v2148 = module_fn_251(v2088, v2142, 0n, v2147);
let v2149 = v2148;
let v2150 = 0n;
while (true) {
let v2151 = rt_len(v2149);
if (!((v2150<v2151))) break;
let v2153 = rt_index(v2149, v2150);
let v2154 = module_fn_240(v2088, v2142, v2153);
let v2155 = v2154;
let v2156 = module_fn_98(v2155);
let v2157 = (!v2156);
if (!v2157) {
v2157 = rt_eq(v2155, "main"); }
if (v2157) {
let v2159 = rt_concat("invalid library name ", v2155);
rt_fail(v2159);
}
let v2160 = rt_index(v2149, v2150);
let v2161 = module_fn_239(v2088, v2142, v2160);
let v2162 = v2161;
let v2163 = module_fn_236(v2088, v2162);
if (rt_eq(v2163, "string")) {
let v2165 = module_fn_237(v2088, v2162);
let v2166 = v2165;
let v2167 = rt_eq(v2166, "");
if (!v2167) {
let v2168 = rt_byteAt(v2166, 0n);
v2167 = (v2168==47n); }
let v2169 = v2167;
if (!v2169) {
let v2170 = rt_byteAt(v2166, 0n);
v2169 = (v2170==92n); }
let v2171 = v2169;
if (!v2171) {
let v2172 = module_fn_268(v2166, ":");
v2171 = (v2172>=0n); }
if (v2171) {
let v2174 = rt_concat("expected relative directory for ", v2155);
rt_fail(v2174);
}
let v2175 = module_fn_94(v2071, v2166);
let v2176 = rt_add(p_depth, 1n);
module_fn_106(p_g, v2175, v2155, v2176);
}
else {
module_fn_104(p_g, v2088, v2162, v2155);
}
let v2178 = rt_add(v2150, 1n);
v2150 = v2178;
}
}
let v2179 = g_key("active", v2097);
rt_put(p_g, v2179, "no");
}
function module_fn_107(p_root, p_command) {
let v2182 = module_fn_108(p_root, p_command, "");
return v2182;
}
function module_fn_108(p_root, p_command, p_mirror) {
let v2185 = rt_dictionary();
let v2186 = v2185;
rt_put(v2186, "mirror", p_mirror);
rt_put(v2186, "length", "0");
module_fn_106(v2186, p_root, "", 0n);
let v2187 = rt_dictionary();
let v2188 = v2187;
rt_pushText(v2188, "{\n  \"format\": 1,\n  \"packages\": {\n");
let v2189 = 0n;
while (true) {
let v2190 = rt_lookup(v2186, "length");
let v2191 = rt_number(v2190);
if (!((v2189<v2191))) break;
let v2193 = rt_digits(v2189);
let v2194 = rt_lookup(v2186, v2193);
let v2195 = v2194;
if ((v2189>0n)) {
rt_pushText(v2188, ",\n");
let v2197 = rt_concat(v2195, ".gran");
let v2198 = module_fn_94(p_root, v2197);
let v2199 = rt_hostKind(v2198);
if (!rt_eq(v2199, "")) {
let v2201 = rt_concat("module conflicts with package ", v2195);
rt_fail(v2201);
}
}
let v2202 = g_key("url", v2195);
let v2203 = rt_hasKey(v2186, v2202);
if (v2203) {
module_fn_105(v2186, p_root, v2195, rt_eq(p_command, "fetch"));
}
let v2205 = g_cat("    \"", v2195, "\": \"");
rt_pushText(v2188, v2205);
let v2206 = g_key("hash", v2195);
let v2207 = rt_lookup(v2186, v2206);
let v2208 = rt_concat(v2207, "\"");
rt_pushText(v2188, v2208);
let v2209 = rt_add(v2189, 1n);
v2189 = v2209;
}
rt_pushText(v2188, "\n  }\n}\n");
let v2210 = rt_finish(v2188);
let v2211 = v2210;
let v2212 = module_fn_94(p_root, "gran.lock");
let v2213 = v2212;
let v2214 = rt_eq(p_command, "lock");
if (!v2214) {
v2214 = rt_eq(p_command, "init"); }
if (v2214) {
let v2216 = rt_hostKind(v2213);
let v2217 = !rt_eq(v2216, "");
if (v2217) {
let v2218 = rt_hostKind(v2213);
v2217 = !rt_eq(v2218, "file"); }
if (v2217) {
rt_fail("invalid gran.lock");
}
let v2220 = rt_hostReplace(v2213, v2211);
module_fn_93(v2220);
}
else {
let v2221 = !rt_eq(p_command, "fetch");
if (v2221) {
let v2222 = rt_hostKind(v2213);
let v2223 = !rt_eq(v2222, "file");
if (!v2223) {
let v2224 = rt_hostReadSmall(v2213);
v2223 = !rt_eq(v2224, v2211); }
v2221 = v2223; }
if (v2221) {
rt_fail("missing or stale gran.lock, inspect dependencies and run gran lock");
}
}
return v2186;
}
function module_fn_109(p_t, p_graph) {
let v2228 = rt_dictionary();
let v2229 = v2228;
let v2230 = 1n;
while (true) {
let v2231 = rt_lookup(p_graph, "length");
let v2232 = rt_number(v2231);
if (!((v2230<v2232))) break;
let v2234 = rt_digits(v2230);
let v2235 = rt_lookup(p_graph, v2234);
let v2236 = v2235;
let v2237 = g_key("dependency", v2236);
let v2238 = g_key("source", v2236);
let v2239 = rt_lookup(p_graph, v2238);
rt_put(p_t, v2237, v2239);
let v2240 = g_key("dependencyFile", v2236);
let v2241 = g_key("file", v2236);
let v2242 = rt_lookup(p_graph, v2241);
rt_put(p_t, v2240, v2242);
let v2243 = g_cat("\nmod ", v2236, ";\n");
rt_pushText(v2229, v2243);
let v2244 = rt_add(v2230, 1n);
v2230 = v2244;
}
let v2245 = rt_finish(v2229);
return v2245;
}
function module_fn_110(p_n) {
let v2248 = module_fn_82(p_n, 4n);
return v2248;
}
function module_fn_111(p_t) {
let v2251 = rt_lookup(p_t, "pc64");
let v2252 = rt_number(v2251);
return v2252;
}
function module_fn_112(p_t, p_name, p_code) {
let v2255 = rt_concat("gran_", p_name);
module_fn_87(p_t, v2255);
module_fn_85(p_t, p_code);
}
function module_fn_113(p_t, p_name, p_count, p_code) {
let v2258 = "";
let v2259 = 0n;
while (true) {
if (!((v2259<p_count))) break;
let v2261 = rt_concat(v2258, "Int:");
v2258 = v2261;
let v2262 = rt_add(v2259, 1n);
v2259 = v2262;
}
if (rt_eq(p_name, "ptr")) {
v2258 = "Str:";
}
g_registerFn(p_t, p_name, "Int", v2258);
let v2264 = rt_concat("g_", p_name);
module_fn_87(p_t, v2264);
module_fn_85(p_t, p_code);
}
function module_fn_114(p_t, p_name, p_op, p_jump) {
module_fn_112(p_t, p_name, p_op);
let v2267 = "g_overflow";
let v2268 = rt_byteAt(p_name, 0n);
let v2269 = (v2268==85n);
if (!v2269) {
let v2270 = rt_byteAt(p_name, 0n);
v2269 = (v2270==66n); }
if (v2269) {
v2267 = "g_unsignedOverflow";
}
module_fn_88(p_t, p_jump, v2267, true);
module_fn_85(p_t, "c3");
}
function module_fn_115(p_t, p_name, p_signed, p_remainder) {
module_fn_112(p_t, p_name, "4885f6");
module_fn_88(p_t, "0f84", "g_zeroDivisor", true);
if (p_signed) {
module_fn_85(p_t, "4883feff750c4889f848f7d8");
module_fn_88(p_t, "0f80", "g_overflow", true);
module_fn_85(p_t, "4889f8489948f7fe");
}
else {
module_fn_85(p_t, "4889f831d248f7f6");
}
if (p_remainder) {
module_fn_85(p_t, "4889d0");
}
module_fn_85(p_t, "c3");
}
function module_fn_116(p_t) {
module_fn_113(p_t, "ptr", 1n, "4889f8c3");
module_fn_113(p_t, "state", 0n, "4c89f8c3");
module_fn_113(p_t, "load", 1n, "488b07c3");
module_fn_113(p_t, "asciiMask", 1n, "f30f6f07660fefc9660f64c1660fd7c0c3");
module_fn_113(p_t, "octet", 1n, "0fb607c3");
module_fn_113(p_t, "store", 2n, "488937c3");
module_fn_113(p_t, "storeByte", 2n, "408837c3");
module_fn_113(p_t, "clear", 2n, "4889f131c0f3aac3");
module_fn_113(p_t, "copy", 3n, "4889d1f3a4c3");
module_fn_113(p_t, "unsignedDiv", 2n, "4889f831d248f7f6c3");
module_fn_113(p_t, "unsignedMod", 2n, "4889f831d248f7f64889d0c3");
module_fn_113(p_t, "xorByte", 2n, "4889f84831f0c3");
module_fn_113(p_t, "hashStep", 2n, "6bc72101f0c3");
let v2279 = "66480f6ec766480f6ece";
let v2280 = "66480f7ec0c3";
module_fn_113(p_t, "flip", 1n, "4889f8480fbaf83fc3");
let v2281 = g_cat("66480f6ec7", "f20f5ac0f30f5ac0", v2280);
module_fn_113(p_t, "narrow", 1n, v2281);
let v2282 = g_cat(v2279, "f20f58c1", v2280);
module_fn_113(p_t, "fpPlus", 2n, v2282);
let v2283 = g_cat(v2279, "f20f5cc1", v2280);
module_fn_113(p_t, "fpMinus", 2n, v2283);
let v2284 = g_cat(v2279, "f20f59c1", v2280);
module_fn_113(p_t, "fpTimes", 2n, v2284);
let v2285 = g_cat(v2279, "f20f5ec1", v2280);
module_fn_113(p_t, "fpDivide", 2n, v2285);
let v2286 = rt_concat(v2279, "660f2ec10f94c00f9bc120c80fb6c0c3");
module_fn_113(p_t, "fpEqual", 2n, v2286);
let v2287 = rt_concat(v2279, "660f2ec10f97c00fb6c0c3");
module_fn_113(p_t, "fpAbove", 2n, v2287);
let v2288 = rt_concat("f2480f2ac7", v2280);
module_fn_112(p_t, "asFloat", v2288);
module_fn_112(p_t, "fneg", "4889f8480fbaf83fc3");
module_fn_113(p_t, "step", 2n, "4889f84889f7ffe0");
module_fn_113(p_t, "applyFn", 2n, "4889f84889f7488b7010ff6008");
module_fn_112(p_t, "apply", "4889f84889f7488b7010ff6008");
module_fn_112(p_t, "not", "4889f883f001c3");
module_fn_112(p_t, "magnitude", "4889f848f7d8480f48c7c3");
module_fn_87(p_t, "trapOverflow");
module_fn_88(p_t, "e8", "g_overflow", true);
module_fn_85(p_t, "0f0b");
module_fn_114(p_t, "add", "4889f84801f0", "0f80");
module_fn_114(p_t, "sub", "4889f84829f0", "0f80");
module_fn_114(p_t, "neg", "4889f848f7d8", "0f80");
module_fn_114(p_t, "mul", "4889f8480fafc6", "0f80");
module_fn_114(p_t, "UInt_add", "4889f84801f0", "0f82");
module_fn_114(p_t, "UInt_sub", "4889f84829f0", "0f82");
module_fn_114(p_t, "UInt_mul", "4889f848f7e6", "0f82");
module_fn_114(p_t, "Byte_add", "4889f84801f0483dff000000", "0f87");
module_fn_114(p_t, "Byte_sub", "4889f84829f0", "0f82");
module_fn_114(p_t, "Byte_mul", "4889f8480fafc6483dff000000", "0f87");
module_fn_115(p_t, "div", true, false);
module_fn_115(p_t, "rem", true, true);
module_fn_115(p_t, "UInt_div", false, false);
module_fn_115(p_t, "UInt_rem", false, true);
module_fn_115(p_t, "Byte_div", false, false);
module_fn_115(p_t, "Byte_rem", false, true);
}
function module_fn_117(p_t, p_name, p_count, p_number) {
let v2291 = rt_hasKey(p_t, "arm");
if (v2291) {
module_fn_61(p_t, p_name, p_count);
return;
}
let v2293 = module_fn_110(p_number);
let v2294 = g_cat("4989cab8", v2293, "0f05c3");
module_fn_113(p_t, p_name, p_count, v2294);
}
function module_fn_118(p_t) {
module_fn_117(p_t, "sysMap", 6n, 9n);
module_fn_117(p_t, "sysAdvise", 3n, 28n);
module_fn_117(p_t, "sysUnmap", 2n, 11n);
module_fn_117(p_t, "sysExit", 1n, 60n);
module_fn_117(p_t, "sysRead", 3n, 0n);
module_fn_117(p_t, "sysWrite", 3n, 1n);
module_fn_117(p_t, "sysOpen", 3n, 2n);
module_fn_117(p_t, "sysClose", 1n, 3n);
module_fn_117(p_t, "sysReadlink", 3n, 89n);
module_fn_117(p_t, "sysUnlink", 1n, 87n);
module_fn_117(p_t, "sysLstat", 2n, 6n);
module_fn_117(p_t, "sysFstat", 2n, 5n);
module_fn_117(p_t, "sysMkdir", 2n, 83n);
module_fn_117(p_t, "sysChdir", 1n, 80n);
module_fn_117(p_t, "sysRename", 2n, 82n);
module_fn_117(p_t, "sysPid", 0n, 39n);
module_fn_117(p_t, "sysEntries", 3n, 217n);
module_fn_117(p_t, "sysSocket", 3n, 41n);
module_fn_117(p_t, "sysBind", 3n, 49n);
module_fn_117(p_t, "sysAccept", 3n, 43n);
module_fn_117(p_t, "sysAccept4", 4n, 288n);
module_fn_117(p_t, "sysTime", 2n, 228n);
module_fn_117(p_t, "sysSleep", 2n, 35n);
module_fn_117(p_t, "sysAlarm", 1n, 37n);
module_fn_117(p_t, "sysRmdir", 1n, 84n);
module_fn_117(p_t, "sysFork", 0n, 57n);
module_fn_117(p_t, "sysExec", 3n, 59n);
module_fn_117(p_t, "sysWait", 4n, 61n);
let v2297 = rt_hasKey(p_t, "remote");
if (v2297) {
module_fn_117(p_t, "sysPipe", 2n, 293n);
module_fn_117(p_t, "sysDup", 2n, 33n);
module_fn_117(p_t, "sysKill", 2n, 62n);
}
}
function module_fn_119(p_t, p_name, p_count) {
let v2301 = rt_lookup(p_t, "imports");
let v2302 = v2301;
let v2303 = g_key("win", v2302);
rt_put(p_t, v2303, p_name);
let v2304 = rt_number(v2302);
let v2305 = rt_add(v2304, 1n);
let v2306 = rt_digits(v2305);
rt_put(p_t, "imports", v2306);
let v2307 = rt_hasKey(p_t, "arm");
if (v2307) {
let v2309 = rt_concat("iat", v2302);
module_fn_62(p_t, p_name, p_count, v2309);
return;
}
let v2310 = "4889442430";
let v2311 = g_cat("4883ec484c894424204c894c242831c0", v2310, "48894424384989c94989d04889f24889f9");
module_fn_113(p_t, p_name, p_count, v2311);
let v2312 = rt_concat("iat", v2302);
module_fn_88(p_t, "ff15", v2312, true);
module_fn_85(p_t, "4883c448c3");
}
function module_fn_120(p_t, p_name) {
let v2315 = rt_lookup(p_t, "imports");
let v2316 = v2315;
let v2317 = g_key("dll", v2316);
rt_put(p_t, v2317, p_name);
let v2318 = rt_lookup(p_t, "libraries");
let v2319 = rt_number(v2318);
let v2320 = rt_add(v2319, 1n);
let v2321 = rt_digits(v2320);
rt_put(p_t, "libraries", v2321);
}
function module_fn_121(p_t) {
rt_put(p_t, "imports", "0");
rt_put(p_t, "libraries", "0");
module_fn_120(p_t, "KERNEL32.dll");
module_fn_119(p_t, "VirtualAlloc", 4n);
module_fn_119(p_t, "ExitProcess", 1n);
module_fn_119(p_t, "ExitThread", 1n);
module_fn_119(p_t, "CreateThread", 6n);
module_fn_119(p_t, "GetExitCodeThread", 2n);
let v2324 = rt_hasKey(p_t, "arm");
if (v2324) {
module_fn_63(p_t, "threadEntry", "g_mapRange");
}
else {
module_fn_113(p_t, "threadEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_88(p_t, "e8", "g_mapRange", true);
module_fn_85(p_t, "415f5e5fc3");
}
module_fn_119(p_t, "GetStdHandle", 1n);
module_fn_119(p_t, "WriteFile", 5n);
module_fn_119(p_t, "ReadFile", 5n);
module_fn_119(p_t, "GetFileSizeEx", 2n);
module_fn_119(p_t, "GetCommandLineW", 0n);
module_fn_119(p_t, "GetModuleFileNameW", 3n);
module_fn_119(p_t, "MultiByteToWideChar", 6n);
module_fn_119(p_t, "WideCharToMultiByte", 6n);
module_fn_119(p_t, "CreateFileW", 6n);
module_fn_119(p_t, "CloseHandle", 1n);
module_fn_119(p_t, "DeleteFileW", 1n);
module_fn_119(p_t, "GetFileAttributesW", 1n);
module_fn_119(p_t, "CreateDirectoryW", 2n);
module_fn_119(p_t, "SetCurrentDirectoryW", 1n);
module_fn_119(p_t, "GetFullPathNameW", 4n);
module_fn_119(p_t, "MoveFileExW", 3n);
module_fn_119(p_t, "GetCurrentProcessId", 0n);
module_fn_119(p_t, "FindFirstFileW", 2n);
module_fn_119(p_t, "FindNextFileW", 2n);
module_fn_119(p_t, "FindClose", 1n);
module_fn_119(p_t, "GetLastError", 0n);
module_fn_119(p_t, "GetTickCount64", 0n);
module_fn_119(p_t, "Sleep", 1n);
module_fn_119(p_t, "GetTempPathW", 2n);
module_fn_119(p_t, "RemoveDirectoryW", 1n);
module_fn_119(p_t, "WaitForSingleObject", 2n);
module_fn_119(p_t, "GetExitCodeProcess", 2n);
module_fn_119(p_t, "TerminateProcess", 2n);
let v2327 = rt_lookup(p_t, "imports");
let v2328 = v2327;
let v2329 = g_key("win", v2328);
rt_put(p_t, v2329, "CreateProcessW");
let v2330 = rt_number(v2328);
let v2331 = rt_add(v2330, 1n);
let v2332 = rt_digits(v2331);
rt_put(p_t, "imports", v2332);
let v2333 = rt_hasKey(p_t, "arm");
if (v2333) {
module_fn_64(p_t, v2328);
}
else {
module_fn_113(p_t, "startProcess", 3n, "4883ec58488974244048895424484889f931d24531c04531c948c744242001000000488954242848895424304889542438");
let v2336 = rt_concat("iat", v2328);
module_fn_88(p_t, "ff15", v2336, true);
module_fn_85(p_t, "4883c458c3");
}
module_fn_119(p_t, "VirtualFree", 3n);
let v2337 = rt_hasKey(p_t, "fetchHost");
if (v2337) {
module_fn_119(p_t, "GetSystemTimeAsFileTime", 1n);
module_fn_119(p_t, "GetEnvironmentVariableW", 3n);
let v2339 = rt_hasKey(p_t, "arm");
if (v2339) {
module_fn_63(p_t, "requestEntry", "g_requestWorker");
}
else {
module_fn_113(p_t, "requestEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_88(p_t, "e8", "g_requestWorker", true);
module_fn_85(p_t, "415f5e5fc3");
}
module_fn_120(p_t, "CRYPT32.dll");
module_fn_119(p_t, "CertOpenSystemStoreW", 2n);
module_fn_119(p_t, "CertEnumCertificatesInStore", 2n);
module_fn_119(p_t, "CertFreeCertificateContext", 1n);
module_fn_119(p_t, "CertCloseStore", 2n);
}
}
function module_fn_122(p_s) {
let v2344 = rt_dictionary();
let v2345 = v2344;
let v2346 = 0n;
while (true) {
let v2347 = rt_bytes(p_s);
if (!((v2346<v2347))) break;
let v2349 = rt_byteAt(p_s, v2346);
let v2350 = module_fn_81(v2349);
rt_pushText(v2345, v2350);
let v2351 = rt_add(v2346, 1n);
v2346 = v2351;
}
let v2352 = rt_finish(v2345);
return v2352;
}
function module_fn_123(p_s, p_n) {
let v2355 = rt_bytes(p_s);
let v2356 = rt_mul(p_n, 2n);
if ((v2355>v2356)) {
rt_fail("invalid freestanding image layout");
}
let v2358 = rt_bytes(p_s);
let v2359 = rt_div(v2358, 2n);
let v2360 = rt_sub(p_n, v2359);
let v2361 = module_fn_82(0n, v2360);
let v2362 = rt_concat(p_s, v2361);
return v2362;
}
function module_fn_124(p_n) {
let v2365 = rt_add(p_n, 4095n);
let v2366 = rt_div(v2365, 4096n);
let v2367 = rt_mul(v2366, 4096n);
return v2367;
}
function module_fn_125(p_n) {
let v2370 = rt_add(p_n, 511n);
let v2371 = rt_div(v2370, 512n);
let v2372 = rt_mul(v2371, 512n);
return v2372;
}
function module_fn_126(p_name, p_size, p_rva, p_file, p_flags) {
let v2375 = module_fn_122(p_name);
let v2376 = module_fn_123(v2375, 8n);
let v2377 = module_fn_110(p_size);
let v2378 = module_fn_110(p_rva);
let v2379 = g_cat(v2376, v2377, v2378);
let v2380 = v2379;
let v2381 = module_fn_125(p_size);
let v2382 = module_fn_110(v2381);
let v2383 = module_fn_110(p_file);
let v2384 = g_cat(v2380, v2382, v2383);
let v2385 = module_fn_123(v2384, 36n);
let v2386 = rt_concat(v2385, p_flags);
return v2386;
}
function module_fn_127(p_t, p_out) {
let v2389 = module_fn_111(p_t);
let v2390 = v2389;
let v2391 = module_fn_124(v2390);
let v2392 = rt_add(4096n, v2391);
let v2393 = v2392;
let v2394 = rt_lookup(p_t, "imports");
let v2395 = rt_number(v2394);
let v2396 = v2395;
let v2397 = rt_lookup(p_t, "libraries");
let v2398 = rt_number(v2397);
let v2399 = v2398;
let v2400 = rt_add(v2399, 1n);
let v2401 = rt_mul(v2400, 20n);
let v2402 = rt_add(v2401, 7n);
let v2403 = rt_div(v2402, 8n);
let v2404 = rt_mul(v2403, 8n);
let v2405 = v2404;
let v2406 = rt_add(v2393, v2405);
let v2407 = v2406;
let v2408 = rt_add(v2396, v2399);
let v2409 = rt_mul(v2408, 8n);
let v2410 = rt_add(v2407, v2409);
let v2411 = v2410;
let v2412 = rt_dictionary();
let v2413 = v2412;
let v2414 = rt_add(v2396, v2399);
let v2415 = rt_mul(v2414, 8n);
let v2416 = rt_add(v2411, v2415);
let v2417 = v2416;
let v2418 = rt_dictionary();
let v2419 = v2418;
let v2420 = rt_dictionary();
let v2421 = v2420;
let v2422 = 0n;
let v2423 = 0n;
while (true) {
if (!((v2422<v2396))) break;
let v2425 = rt_digits(v2422);
let v2426 = v2425;
let v2427 = g_key("dll", v2426);
let v2428 = rt_lookup(p_t, v2427);
let v2429 = v2428;
if (!rt_eq(v2429, "")) {
if ((v2422>0n)) {
let v2432 = module_fn_82(0n, 8n);
rt_pushText(v2419, v2432);
let v2433 = rt_add(v2423, 8n);
v2423 = v2433;
}
let v2434 = rt_add(v2407, v2423);
let v2435 = module_fn_110(v2434);
let v2436 = module_fn_123(v2435, 12n);
let v2437 = module_fn_110(v2417);
let v2438 = rt_add(v2411, v2423);
let v2439 = module_fn_110(v2438);
let v2440 = g_cat(v2436, v2437, v2439);
rt_pushText(v2421, v2440);
let v2441 = rt_bytes(v2429);
let v2442 = rt_add(v2441, 2n);
let v2443 = rt_div(v2442, 2n);
let v2444 = rt_mul(v2443, 2n);
let v2445 = v2444;
let v2446 = module_fn_122(v2429);
let v2447 = module_fn_123(v2446, v2445);
rt_pushText(v2413, v2447);
let v2448 = rt_add(v2417, v2445);
v2417 = v2448;
}
let v2449 = rt_concat("iat", v2426);
let v2450 = rt_add(v2411, v2423);
let v2451 = rt_sub(v2450, 4096n);
let v2452 = rt_digits(v2451);
module_fn_86(p_t, v2449, v2452);
let v2453 = module_fn_82(v2417, 8n);
rt_pushText(v2419, v2453);
let v2454 = g_key("win", v2426);
let v2455 = rt_lookup(p_t, v2454);
let v2456 = v2455;
let v2457 = rt_bytes(v2456);
let v2458 = rt_add(v2457, 4n);
let v2459 = rt_div(v2458, 2n);
let v2460 = rt_mul(v2459, 2n);
let v2461 = v2460;
let v2462 = module_fn_122(v2456);
let v2463 = rt_concat("0000", v2462);
let v2464 = module_fn_123(v2463, v2461);
rt_pushText(v2413, v2464);
let v2465 = rt_add(v2417, v2461);
v2417 = v2465;
let v2466 = rt_add(v2423, 8n);
v2423 = v2466;
let v2467 = rt_add(v2422, 1n);
v2422 = v2467;
}
let v2468 = module_fn_82(0n, 8n);
rt_pushText(v2419, v2468);
let v2469 = rt_sub(v2417, v2393);
let v2470 = rt_add(v2469, 3n);
let v2471 = rt_div(v2470, 4n);
let v2472 = rt_mul(v2471, 4n);
let v2473 = v2472;
let v2474 = rt_add(v2473, 12n);
let v2475 = v2474;
let v2476 = rt_finish(v2421);
let v2477 = module_fn_123(v2476, v2405);
let v2478 = v2477;
let v2479 = rt_finish(v2419);
let v2480 = v2479;
let v2481 = rt_finish(v2413);
let v2482 = rt_concat(v2480, v2481);
let v2483 = g_cat(v2478, v2480, v2482);
let v2484 = module_fn_123(v2483, v2473);
let v2485 = v2484;
let v2486 = rt_concat(v2485, "001000000c00000000000000");
let v2487 = module_fn_125(v2475);
let v2488 = module_fn_123(v2486, v2487);
let v2489 = v2488;
let v2490 = rt_dictionary();
let v2491 = v2490;
let v2492 = module_fn_123("4d5a", 60n);
let v2493 = module_fn_110(128n);
let v2494 = module_fn_123(v2493, 68n);
let v2495 = rt_concat(v2492, v2494);
rt_pushText(v2491, v2495);
let v2496 = rt_hasKey(p_t, "arm");
if (v2496) {
rt_pushText(v2491, "5045000064aa0200000000000000000000000000f0002200");
}
else {
rt_pushText(v2491, "5045000064860200000000000000000000000000f0002200");
}
let v2499 = module_fn_125(v2390);
let v2500 = module_fn_110(v2499);
let v2501 = module_fn_125(v2475);
let v2502 = module_fn_110(v2501);
let v2503 = g_cat("0b020100", v2500, v2502);
rt_pushText(v2491, v2503);
rt_pushText(v2491, "00000000001000000010000000000040010000000010000000020000");
rt_pushText(v2491, "06000000000000000600000000000000");
let v2504 = module_fn_124(v2475);
let v2505 = rt_add(v2393, v2504);
let v2506 = module_fn_110(v2505);
rt_pushText(v2491, v2506);
rt_pushText(v2491, "000200000000000003006001");
rt_pushText(v2491, "0000000100000000000001000000000000001000000000000010000000000000");
rt_pushText(v2491, "00000000100000000000000000000000");
let v2507 = module_fn_110(v2393);
let v2508 = rt_add(v2399, 1n);
let v2509 = rt_mul(v2508, 20n);
let v2510 = module_fn_110(v2509);
let v2511 = rt_concat(v2507, v2510);
rt_pushText(v2491, v2511);
let v2512 = module_fn_82(0n, 24n);
rt_pushText(v2491, v2512);
let v2513 = rt_add(v2393, v2473);
let v2514 = module_fn_110(v2513);
let v2515 = module_fn_110(12n);
let v2516 = rt_concat(v2514, v2515);
rt_pushText(v2491, v2516);
let v2517 = module_fn_82(0n, 48n);
rt_pushText(v2491, v2517);
let v2518 = module_fn_110(v2411);
let v2519 = rt_add(v2396, v2399);
let v2520 = rt_mul(v2519, 8n);
let v2521 = module_fn_110(v2520);
let v2522 = rt_concat(v2518, v2521);
rt_pushText(v2491, v2522);
let v2523 = module_fn_82(0n, 24n);
rt_pushText(v2491, v2523);
let v2524 = module_fn_126(".text", v2390, 4096n, 512n, "20000060");
rt_pushText(v2491, v2524);
let v2525 = module_fn_125(v2390);
let v2526 = rt_add(512n, v2525);
let v2527 = module_fn_126(".idata", v2475, v2393, v2526, "400000c0");
rt_pushText(v2491, v2527);
let v2528 = rt_finish(v2491);
let v2529 = v2528;
let v2530 = rt_bytes(v2529);
if ((v2530!=944n)) {
rt_fail("incorrect PE header size");
}
let v2532 = module_fn_123(v2529, 512n);
rt_pushText(p_out, v2532);
let v2533 = module_fn_125(v2390);
let v2534 = rt_sub(v2533, v2390);
let v2535 = module_fn_82(0n, v2534);
let v2536 = rt_concat(v2535, v2489);
return v2536;
}
function module_fn_128(p_t, p_out) {
let v2539 = module_fn_111(p_t);
let v2540 = rt_add(v2539, 176n);
let v2541 = module_fn_82(v2540, 8n);
let v2542 = v2541;
let v2543 = rt_hasKey(p_t, "arm");
if (v2543) {
rt_pushText(p_out, "7f454c460201010000000000000000000300b70001000000");
}
else {
rt_pushText(p_out, "7f454c4602010100000000000000000003003e0001000000");
}
rt_pushText(p_out, "b0000000000000004000000000000000000000000000000000000000");
rt_pushText(p_out, "4000380002000000000000000100000005000000");
let v2546 = module_fn_82(0n, 24n);
rt_pushText(p_out, v2546);
let v2547 = rt_concat(v2542, v2542);
rt_pushText(p_out, v2547);
rt_pushText(p_out, "001000000000000051e5746406000000");
let v2548 = module_fn_82(0n, 40n);
rt_pushText(p_out, v2548);
rt_pushText(p_out, "1000000000000000");
}
function module_fn_129(p_t, p_name, p_args) {
let v2551 = rt_hasKey(p_t, "darwin");
if (v2551) {
let v2553 = rt_hasKey(p_t, "sqliteStart");
if ((!v2553)) {
let v2555 = rt_lookup(p_t, "machImports");
rt_put(p_t, "sqliteStart", v2555);
}
let v2556 = rt_eq(p_name, "sqlite3_errmsg");
if (!v2556) {
v2556 = rt_eq(p_name, "sqlite3_column_name"); }
let v2557 = v2556;
if (!v2557) {
v2557 = rt_eq(p_name, "sqlite3_column_text"); }
let v2558 = v2557;
if (!v2558) {
v2558 = rt_eq(p_name, "sqlite3_bind_parameter_name"); }
let v2559 = v2558;
module_fn_76(p_t, p_name, p_args, p_name, (!v2559));
return;
}
let v2560 = rt_hasKey(p_t, "imports");
if (v2560) {
module_fn_119(p_t, p_name, p_args);
return;
}
let v2562 = rt_lookup(p_t, "symbols");
let v2563 = v2562;
let v2564 = g_key("api", v2563);
rt_put(p_t, v2564, p_name);
let v2565 = rt_number(v2563);
let v2566 = rt_add(v2565, 1n);
let v2567 = rt_digits(v2566);
rt_put(p_t, "symbols", v2567);
let v2568 = rt_hasKey(p_t, "arm");
if (v2568) {
let v2570 = rt_concat("got", v2563);
module_fn_62(p_t, p_name, p_args, v2570);
return;
}
module_fn_113(p_t, p_name, p_args, "31c0");
let v2571 = rt_concat("got", v2563);
module_fn_88(p_t, "ff25", v2571, true);
}
function module_fn_130(p_t, p_win64) {
if (p_win64) {
module_fn_120(p_t, "winsqlite3.dll");
}
else {
rt_put(p_t, "library", "libsqlite3.so.0");
rt_put(p_t, "symbols", "0");
}
module_fn_129(p_t, "sqlite3_open", 2n);
module_fn_129(p_t, "sqlite3_close", 1n);
module_fn_129(p_t, "sqlite3_busy_timeout", 2n);
module_fn_129(p_t, "sqlite3_errmsg", 1n);
module_fn_129(p_t, "sqlite3_prepare_v2", 5n);
module_fn_129(p_t, "sqlite3_bind_parameter_count", 1n);
module_fn_129(p_t, "sqlite3_bind_parameter_name", 2n);
module_fn_129(p_t, "sqlite3_bind_null", 2n);
module_fn_129(p_t, "sqlite3_bind_text", 5n);
module_fn_129(p_t, "sqlite3_bind_int64", 3n);
module_fn_129(p_t, "sqlite3_step", 1n);
module_fn_129(p_t, "sqlite3_column_count", 1n);
module_fn_129(p_t, "sqlite3_column_name", 2n);
module_fn_129(p_t, "sqlite3_column_type", 2n);
module_fn_129(p_t, "sqlite3_column_bytes", 2n);
module_fn_129(p_t, "sqlite3_column_text", 2n);
module_fn_129(p_t, "sqlite3_finalize", 1n);
module_fn_129(p_t, "sqlite3_total_changes", 1n);
}
function module_fn_131(p_n) {
let v2578 = module_fn_82(p_n, 8n);
return v2578;
}
function module_fn_132(p_kind, p_flags, p_start, p_size, p_align) {
let v2581 = module_fn_131(p_start);
let v2582 = v2581;
let v2583 = module_fn_131(p_size);
let v2584 = v2583;
let v2585 = module_fn_110(p_kind);
let v2586 = module_fn_110(p_flags);
let v2587 = g_cat(v2582, v2582, v2582);
let v2588 = g_cat(v2585, v2586, v2587);
let v2589 = module_fn_131(p_align);
let v2590 = g_cat(v2584, v2584, v2589);
let v2591 = rt_concat(v2588, v2590);
return v2591;
}
function module_fn_133(p_k, p_v) {
let v2594 = module_fn_131(p_k);
let v2595 = module_fn_131(p_v);
let v2596 = rt_concat(v2594, v2595);
return v2596;
}
function module_fn_134(p_t, p_out) {
let v2599 = rt_lookup(p_t, "symbols");
let v2600 = rt_number(v2599);
let v2601 = v2600;
let v2602 = module_fn_111(p_t);
let v2603 = rt_add(512n, v2602);
let v2604 = v2603;
let v2605 = module_fn_124(v2604);
let v2606 = v2605;
let v2607 = 6n;
let v2608 = rt_hasKey(p_t, "arm");
if (v2608) {
let v2610 = rt_add(v2604, 65535n);
let v2611 = rt_div(v2610, 65536n);
let v2612 = rt_mul(v2611, 65536n);
v2606 = v2612;
v2607 = 1025n;
}
let v2613 = rt_mul(12n, 16n);
let v2614 = v2613;
let v2615 = rt_add(v2606, v2614);
let v2616 = v2615;
let v2617 = rt_mul(v2601, 8n);
let v2618 = rt_add(v2616, v2617);
let v2619 = v2618;
let v2620 = rt_mul(v2601, 24n);
let v2621 = rt_add(v2619, v2620);
let v2622 = v2621;
let v2623 = rt_add(v2601, 1n);
let v2624 = rt_mul(v2623, 24n);
let v2625 = rt_add(v2622, v2624);
let v2626 = v2625;
let v2627 = rt_add(v2601, 4n);
let v2628 = rt_mul(v2627, 4n);
let v2629 = rt_add(v2626, v2628);
let v2630 = v2629;
let v2631 = rt_dictionary();
let v2632 = v2631;
let v2633 = rt_dictionary();
let v2634 = v2633;
let v2635 = rt_dictionary();
let v2636 = v2635;
let v2637 = rt_dictionary();
let v2638 = v2637;
let v2639 = module_fn_110(1n);
let v2640 = rt_add(v2601, 1n);
let v2641 = module_fn_110(v2640);
let v2642 = module_fn_110(1n);
let v2643 = g_cat(v2639, v2641, v2642);
rt_pushText(v2638, v2643);
let v2644 = module_fn_110(0n);
rt_pushText(v2638, v2644);
let v2645 = module_fn_82(0n, 24n);
rt_pushText(v2634, v2645);
let v2646 = rt_lookup(p_t, "library");
let v2647 = v2646;
let v2648 = module_fn_122(v2647);
let v2649 = g_cat("00", v2648, "00");
rt_pushText(v2632, v2649);
let v2650 = rt_bytes(v2647);
let v2651 = rt_add(v2650, 2n);
let v2652 = v2651;
let v2653 = 0n;
while (true) {
if (!((v2653<v2601))) break;
let v2655 = rt_digits(v2653);
let v2656 = v2655;
let v2657 = g_key("api", v2656);
let v2658 = rt_lookup(p_t, v2657);
let v2659 = v2658;
let v2660 = rt_mul(v2653, 8n);
let v2661 = rt_add(v2616, v2660);
let v2662 = v2661;
let v2663 = rt_concat("got", v2656);
let v2664 = rt_sub(v2662, 512n);
let v2665 = rt_digits(v2664);
module_fn_86(p_t, v2663, v2665);
let v2666 = module_fn_131(v2662);
let v2667 = module_fn_110(v2607);
let v2668 = rt_add(v2653, 1n);
let v2669 = module_fn_110(v2668);
let v2670 = rt_concat(v2667, v2669);
let v2671 = module_fn_131(0n);
let v2672 = g_cat(v2666, v2670, v2671);
rt_pushText(v2636, v2672);
let v2673 = module_fn_110(v2652);
let v2674 = module_fn_82(0n, 16n);
let v2675 = g_cat(v2673, "12000000", v2674);
rt_pushText(v2634, v2675);
let v2676 = module_fn_122(v2659);
let v2677 = rt_concat(v2676, "00");
rt_pushText(v2632, v2677);
let v2678 = rt_bytes(v2659);
let v2679 = rt_add(v2678, 1n);
let v2680 = rt_add(v2652, v2679);
v2652 = v2680;
let v2681 = rt_add(v2653, 1n);
if ((v2681<v2601)) {
let v2683 = rt_add(v2653, 2n);
let v2684 = module_fn_110(v2683);
rt_pushText(v2638, v2684);
}
else {
let v2686 = module_fn_110(0n);
rt_pushText(v2638, v2686);
}
let v2687 = rt_add(v2653, 1n);
v2653 = v2687;
}
let v2688 = rt_add(v2630, v2652);
let v2689 = rt_sub(v2688, v2606);
let v2690 = v2689;
let v2691 = rt_dictionary();
let v2692 = v2691;
let v2693 = rt_hasKey(p_t, "arm");
if (v2693) {
rt_pushText(v2692, "7f454c460201010000000000000000000300b70001000000");
}
else {
rt_pushText(v2692, "7f454c4602010100000000000000000003003e0001000000");
}
let v2696 = module_fn_133(512n, 64n);
let v2697 = module_fn_82(0n, 12n);
let v2698 = rt_concat(v2696, v2697);
rt_pushText(v2692, v2698);
rt_pushText(v2692, "400038000700000000000000");
let v2699 = module_fn_132(6n, 4n, 64n, 392n, 8n);
rt_pushText(v2692, v2699);
let v2700 = module_fn_132(3n, 4n, 456n, 56n, 1n);
rt_pushText(v2692, v2700);
let v2701 = module_fn_132(1n, 5n, 0n, v2604, 4096n);
rt_pushText(v2692, v2701);
let v2702 = module_fn_132(1n, 6n, v2606, v2690, 4096n);
rt_pushText(v2692, v2702);
let v2703 = module_fn_132(2n, 6n, v2606, v2614, 8n);
rt_pushText(v2692, v2703);
let v2704 = module_fn_132(1685382481n, 6n, 0n, 0n, 16n);
rt_pushText(v2692, v2704);
let v2705 = module_fn_132(1685382482n, 4n, v2606, v2690, 1n);
rt_pushText(v2692, v2705);
let v2706 = "/lib64/ld-linux-x86-64.so.2";
let v2707 = rt_hasKey(p_t, "clientHelper");
let v2708 = (!v2707);
if (v2708) {
let v2709 = rt_machineTarget();
v2708 = rt_eq(v2709, "--linux-x64"); }
let v2710 = v2708;
if (v2710) {
let v2711 = rt_hostKind("/lib/ld-musl-x86_64.so.1");
v2710 = !rt_eq(v2711, ""); }
let v2712 = v2710;
if (v2712) {
let v2713 = rt_hostKind("/lib64/ld-linux-x86-64.so.2");
v2712 = rt_eq(v2713, ""); }
if (v2712) {
v2706 = "/lib/ld-musl-x86_64.so.1";
}
let v2715 = rt_hasKey(p_t, "arm");
if (v2715) {
v2706 = "/lib/ld-linux-aarch64.so.1";
}
let v2717 = module_fn_122(v2706);
let v2718 = module_fn_123(v2717, 56n);
rt_pushText(v2692, v2718);
let v2719 = rt_finish(v2692);
let v2720 = rt_bytes(v2719);
if ((v2720!=1024n)) {
rt_fail("incorrect ELF header size");
}
let v2722 = rt_finish(v2692);
rt_pushText(p_out, v2722);
let v2723 = rt_dictionary();
let v2724 = v2723;
let v2725 = rt_sub(v2606, v2604);
let v2726 = v2725;
while (true) {
if (!((v2726>=64n))) break;
let v2728 = module_fn_82(0n, 64n);
rt_pushText(v2724, v2728);
let v2729 = rt_sub(v2726, 64n);
v2726 = v2729;
}
let v2730 = module_fn_82(0n, v2726);
rt_pushText(v2724, v2730);
let v2731 = module_fn_133(1n, 1n);
rt_pushText(v2724, v2731);
let v2732 = module_fn_133(4n, v2626);
let v2733 = module_fn_133(5n, v2630);
let v2734 = rt_concat(v2732, v2733);
rt_pushText(v2724, v2734);
let v2735 = module_fn_133(6n, v2622);
let v2736 = module_fn_133(10n, v2652);
let v2737 = module_fn_133(11n, 24n);
let v2738 = g_cat(v2735, v2736, v2737);
rt_pushText(v2724, v2738);
let v2739 = module_fn_133(7n, v2619);
let v2740 = rt_mul(v2601, 24n);
let v2741 = module_fn_133(8n, v2740);
let v2742 = module_fn_133(9n, 24n);
let v2743 = g_cat(v2739, v2741, v2742);
rt_pushText(v2724, v2743);
let v2744 = module_fn_133(24n, 0n);
let v2745 = module_fn_133(1879048187n, 1n);
let v2746 = module_fn_133(0n, 0n);
let v2747 = g_cat(v2744, v2745, v2746);
rt_pushText(v2724, v2747);
let v2748 = rt_mul(v2601, 8n);
let v2749 = module_fn_82(0n, v2748);
rt_pushText(v2724, v2749);
let v2750 = rt_finish(v2636);
rt_pushText(v2724, v2750);
let v2751 = rt_finish(v2634);
rt_pushText(v2724, v2751);
let v2752 = rt_finish(v2638);
rt_pushText(v2724, v2752);
let v2753 = rt_finish(v2632);
rt_pushText(v2724, v2753);
let v2754 = rt_finish(v2724);
return v2754;
}
function module_fn_135(p_t, p_win64) {
if (p_win64) {
module_fn_120(p_t, "WS2_32.dll");
module_fn_119(p_t, "WSAStartup", 2n);
let v2758 = rt_hasKey(p_t, "fetchHost");
if (v2758) {
module_fn_119(p_t, "getaddrinfo", 4n);
module_fn_119(p_t, "freeaddrinfo", 1n);
}
module_fn_119(p_t, "socket", 3n);
module_fn_119(p_t, "setsockopt", 5n);
module_fn_119(p_t, "bind", 3n);
module_fn_119(p_t, "listen", 2n);
module_fn_119(p_t, "accept", 3n);
module_fn_119(p_t, "connect", 3n);
module_fn_119(p_t, "getsockname", 3n);
module_fn_119(p_t, "closesocket", 1n);
module_fn_119(p_t, "recv", 4n);
module_fn_119(p_t, "send", 4n);
module_fn_119(p_t, "WSAPoll", 3n);
module_fn_119(p_t, "ioctlsocket", 3n);
module_fn_119(p_t, "getsockopt", 5n);
module_fn_119(p_t, "WSAGetLastError", 0n);
}
else {
module_fn_117(p_t, "sysListen", 2n, 50n);
module_fn_117(p_t, "sysConnect", 3n, 42n);
module_fn_117(p_t, "sysName", 3n, 51n);
module_fn_117(p_t, "sysSend", 6n, 44n);
module_fn_117(p_t, "sysPoll", 3n, 7n);
module_fn_117(p_t, "sysFlags", 3n, 72n);
module_fn_117(p_t, "sysOption", 5n, 55n);
}
}
function module_fn_136(p_t, p_out, p_paths) {
let v2763 = module_fn_274(p_paths, " ");
let v2764 = v2763;
let v2765 = 0n;
while (true) {
let v2766 = module_fn_271(v2764);
if (!((v2765<v2766))) break;
let v2768 = module_fn_273(v2764, v2765);
let v2769 = v2768;
let v2770 = g_kit(p_t, v2769);
let v2771 = v2770;
let v2772 = rt_dictionary();
let v2773 = v2772;
let v2774 = 0n;
while (true) {
let v2775 = rt_bytes(v2771);
if (!((v2774<v2775))) break;
let v2777 = rt_byteAt(v2771, v2774);
let v2778 = rt_digits(v2777);
let v2779 = g_key("hex", v2778);
let v2780 = rt_lookup(p_t, v2779);
rt_pushText(v2773, v2780);
let v2781 = rt_add(v2774, 1n);
v2774 = v2781;
}
let v2782 = module_fn_111(p_t);
let v2783 = rt_digits(v2782);
let v2784 = rt_concat("asset", v2783);
let v2785 = v2784;
module_fn_113(p_t, v2785, 0n, "");
let v2786 = rt_hasKey(p_t, "arm");
if (v2786) {
module_fn_57(p_t, v2785, 9n);
module_fn_85(p_t, "c0035fd6");
}
else {
module_fn_88(p_t, "488d05", v2785, true);
module_fn_85(p_t, "c3");
}
module_fn_87(p_t, v2785);
let v2789 = rt_finish(v2773);
let v2790 = rt_concat(v2789, "00");
module_fn_85(p_t, v2790);
let v2791 = rt_hasKey(p_t, "arm");
if (v2791) {
let v2793 = module_fn_111(p_t);
let v2794 = rt_rem(v2793, 4n);
let v2795 = rt_sub(4n, v2794);
let v2796 = rt_rem(v2795, 4n);
let v2797 = module_fn_82(0n, v2796);
module_fn_85(p_t, v2797);
}
let v2798 = g_cat("if rt_eq(file,ptr(\"", v2769, "\")) { return ");
rt_pushText(p_out, v2798);
let v2799 = rt_concat(v2785, "(); }\n");
rt_pushText(p_out, v2799);
let v2800 = rt_add(v2765, 1n);
v2765 = v2800;
}
}
function module_fn_137(p_t, p_app) {
let v2803 = rt_dictionary();
let v2804 = v2803;
rt_pushText(v2804, "fn bundled(file: Int) -> Int {\n");
let v2805 = rt_hasKey(p_app, "kitResource");
if (v2805) {
let v2807 = "full";
let v2808 = rt_hasKey(p_app, "standalone");
if (v2808) {
v2807 = "standalone";
}
let v2810 = rt_hasKey(p_t, "arm");
if (v2810) {
let v2812 = module_fn_111(p_t);
let v2813 = rt_rem(v2812, 4n);
let v2814 = rt_sub(4n, v2813);
let v2815 = rt_rem(v2814, 4n);
let v2816 = module_fn_82(0n, v2815);
module_fn_85(p_t, v2816);
}
let v2817 = g_cat("if rt_eq(file,ptr(\"gran/profile\")) { return ptr(\"", v2807, "\"); }\n");
rt_pushText(v2804, v2817);
let v2818 = 0n;
while (true) {
if (!((v2818<256n))) break;
let v2820 = rt_digits(v2818);
let v2821 = g_key("hex", v2820);
let v2822 = module_fn_81(v2818);
rt_put(p_t, v2821, v2822);
let v2823 = rt_add(v2818, 1n);
v2818 = v2823;
}
module_fn_136(p_t, v2804, "selfhost/bare/linux_async.gran selfhost/bare/windows_async.gran selfhost/bare/offline.gran");
module_fn_136(p_t, v2804, "selfhost/bare/hashes.gran selfhost/bare/aes.gran selfhost/bare/limbs.gran selfhost/bare/curves.gran selfhost/bare/rsa.gran selfhost/bare/x509.gran selfhost/bare/tls_client.gran selfhost/bare/tls_sign.gran");
module_fn_136(p_t, v2804, "selfhost/bare/tls.gran selfhost/bare/tls_server.gran selfhost/bare/plain.gran selfhost/std/https.gran");
module_fn_136(p_t, v2804, "selfhost/bare/linux_fetch.gran selfhost/bare/linux_transport.gran selfhost/bare/wire_http.gran");
module_fn_136(p_t, v2804, "selfhost/bare/database.gran selfhost/bare/connections.gran selfhost/bare/channels.gran selfhost/bare/redis.gran");
module_fn_136(p_t, v2804, "selfhost/macho.gran selfhost/bare/darwin.gran selfhost/bare/darwin_net.gran selfhost/bare/darwin_socket.gran selfhost/arm.gran selfhost/compiler.gran selfhost/project.gran selfhost/elf.gran selfhost/machine.gran");
module_fn_136(p_t, v2804, "selfhost/image.gran selfhost/freestanding.gran selfhost/bare/core.gran selfhost/bare/http.gran");
module_fn_136(p_t, v2804, "selfhost/bare/linux.gran selfhost/bare/linux_socket.gran selfhost/bare/numeric.gran selfhost/bare/streams.gran");
module_fn_136(p_t, v2804, "selfhost/bare/tasks.gran selfhost/bare/windows.gran selfhost/bare/windows_fetch.gran selfhost/bare/windows_socket.gran");
module_fn_136(p_t, v2804, "selfhost/std/sql.gran selfhost/std/kv.gran selfhost/std/algorithms.gran selfhost/std/async_io.gran selfhost/std/async_redis.gran selfhost/std/channel.gran selfhost/std/console.gran");
module_fn_136(p_t, v2804, "selfhost/std/csv.gran selfhost/std/desktop.gran selfhost/std/files.gran selfhost/std/graphs.gran");
module_fn_136(p_t, v2804, "selfhost/std/http.gran selfhost/std/http_stream.gran selfhost/std/json.gran selfhost/std/lists.gran");
module_fn_136(p_t, v2804, "selfhost/std/network.gran selfhost/std/numbers.gran selfhost/std/parallel.gran selfhost/std/redis.gran");
module_fn_136(p_t, v2804, "selfhost/std/server.gran selfhost/std/sqlite.gran selfhost/std/streams.gran selfhost/std/strings.gran");
module_fn_136(p_t, v2804, "selfhost/std/structures.gran selfhost/std/ws.gran granlang/core.js granlang/browser.js");
module_fn_136(p_t, v2804, "selfhost/values.js selfhost/wire.js");
}
rt_pushText(v2804, "return 0;\n}\n");
let v2824 = rt_finish(v2804);
return v2824;
}
function module_fn_138(p_t) {
module_fn_113(p_t, "wordAnd", 2n, "4889f84821f0c3");
module_fn_113(p_t, "wordOr", 2n, "4889f84809f0c3");
module_fn_113(p_t, "wordAdd", 2n, "488d0437c3");
module_fn_113(p_t, "wordSub", 2n, "4889f84829f0c3");
module_fn_113(p_t, "wordMul", 2n, "4889f8480fafc6c3");
module_fn_113(p_t, "shiftR", 2n, "4889f84889f148d3e8c3");
module_fn_113(p_t, "shiftL", 2n, "4889f84889f148d3e0c3");
module_fn_113(p_t, "ror32", 2n, "89f889f1d3c8c3");
module_fn_113(p_t, "ror64", 2n, "4889f889f148d3c8c3");
module_fn_113(p_t, "swap64", 1n, "4889f8480fc8c3");
module_fn_113(p_t, "swap32", 1n, "89f80fc8c3");
module_fn_113(p_t, "get32", 1n, "8b07c3");
module_fn_113(p_t, "put32", 2n, "8937c3");
}
function module_fn_139(p_t) {
let v2829 = rt_hasKey(p_t, "arm");
if (v2829) {
module_fn_65(p_t);
return;
}
module_fn_113(p_t, "macWord", 4n, "4889f048f7e24801c84883d2004803074883d2004889074889d0c3");
module_fn_113(p_t, "adcWord", 4n, "480fbae1004811d64889370f92c00fb6c0c3");
module_fn_113(p_t, "sbbWord", 4n, "480fbae1004819d64889370f92c00fb6c0c3");
module_fn_113(p_t, "cpuFlags", 0n, "53b8010000000fa289c85bc3");
module_fn_113(p_t, "aesAssist", 1n, "f30f6f07660f3adfc000660f70c0ff660f7ec0c3");
module_fn_113(p_t, "aesRound", 2n, "f30f6f07f30f6f0e660f38dcc1f30f7f07c3");
module_fn_113(p_t, "aesLast", 2n, "f30f6f07f30f6f0e660f38ddc1f30f7f07c3");
module_fn_113(p_t, "carryless", 3n, "66480f6ec666480f6eca660f3a44c100f30f7f07c3");
}
function module_fn_140(p_t, p_start, p_client) {
module_fn_139(p_t);
let v2833 = rt_hasKey(p_t, "imports");
if (v2833) {
module_fn_120(p_t, "bcrypt.dll");
module_fn_119(p_t, "BCryptGenRandom", 4n);
}
else {
let v2835 = rt_hasKey(p_t, "darwin");
if (v2835) {
module_fn_76(p_t, "randomBytes", 2n, "arc4random_buf", false);
}
else {
module_fn_117(p_t, "sysRandom", 3n, 318n);
}
}
let v2838 = "tls aes limbs curves rsa";
let v2839 = p_client;
if (v2839) {
let v2840 = rt_hasKey(p_t, "imports");
v2839 = v2840; }
if (v2839) {
let v2842 = rt_concat(v2838, " x509 tls_client");
v2838 = v2842;
let v2843 = rt_hasKey(p_t, "withListener");
if (v2843) {
let v2845 = rt_concat(v2838, " tls_sign");
v2838 = v2845;
}
}
else {
let v2846 = p_client;
if (v2846) {
let v2847 = rt_hasKey(p_t, "darwin");
v2846 = v2847; }
if (v2846) {
let v2849 = rt_concat(v2838, " x509 tls_client");
v2838 = v2849;
}
else {
if (p_client) {
rt_put(p_t, "clientHelper", "yes");
rt_put(p_t, "library", "libc.so.6");
rt_put(p_t, "symbols", "0");
module_fn_117(p_t, "sysConnect", 3n, 42n);
module_fn_117(p_t, "sysPoll", 3n, 7n);
module_fn_117(p_t, "sysFlags", 3n, 72n);
module_fn_117(p_t, "sysOption", 5n, 55n);
module_fn_129(p_t, "getaddrinfo", 4n);
module_fn_129(p_t, "freeaddrinfo", 1n);
let v2851 = rt_concat(v2838, " x509 tls_client");
v2838 = v2851;
}
else {
let v2853 = rt_concat(v2838, " tls_sign");
v2838 = v2853;
}
}
}
let v2854 = "fn tlsRandom() -> Int { let p=text(32); if sysRandom(p,32,0)!=32 { return 0; } return p; }";
let v2855 = rt_hasKey(p_t, "imports");
if (v2855) {
v2854 = "fn tlsRandom() -> Int { let p=text(32); if BCryptGenRandom(0,p,32,2)!=0 { return 0; } return p; }";
}
let v2857 = rt_hasKey(p_t, "darwin");
if (v2857) {
v2854 = "fn tlsRandom() -> Int { let p=text(32); randomBytes(p,32); return p; }";
}
g_lex(p_t, "entropy", v2854);
let v2859 = g_scan(p_t, "entropy", "", p_start, false);
let v2860 = v2859;
let v2861 = module_fn_274(v2838, " ");
let v2862 = v2861;
let v2863 = 0n;
while (true) {
let v2864 = module_fn_271(v2862);
if (!((v2863<v2864))) break;
let v2866 = module_fn_273(v2862, v2863);
let v2867 = g_cat("selfhost/bare/", v2866, ".gran");
let v2868 = v2867;
let v2869 = g_kit(p_t, v2868);
g_lex(p_t, v2868, v2869);
let v2870 = g_scan(p_t, v2868, "", v2860, false);
v2860 = v2870;
let v2871 = rt_add(v2863, 1n);
v2863 = v2871;
}
return v2860;
}
function module_fn_141(p_t) {
let v2874 = rt_dictionary();
let v2875 = v2874;
let v2876 = rt_lookup(p_t, "sourceRoot");
rt_put(v2875, "sourceRoot", v2876);
rt_put(v2875, "freestanding", "yes");
rt_put(v2875, "transport", "yes");
let v2877 = rt_hasKey(p_t, "arm");
if (v2877) {
rt_put(v2875, "arm", "yes");
rt_put(v2875, "imageOS", "--linux-arm64");
}
else {
rt_put(v2875, "imageOS", "--linux-x64");
}
let v2880 = rt_hasKey(p_t, "darwin");
if (v2880) {
rt_put(v2875, "darwin", "yes");
let v2882 = rt_lookup(p_t, "imageOS");
rt_put(v2875, "imageOS", v2882);
}
module_fn_89(v2875);
let v2883 = module_fn_142(v2875);
let v2884 = v2883;
let v2885 = rt_hasKey(p_t, "arm");
if (v2885) {
module_fn_113(p_t, "transportSize", 0n, "");
let v2887 = rt_bytes(v2884);
let v2888 = rt_div(v2887, 2n);
module_fn_54(p_t, 9n, v2888);
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "transportAddress", 0n, "49000010c0035fd6");
module_fn_85(p_t, v2884);
let v2889 = module_fn_111(p_t);
let v2890 = rt_rem(v2889, 4n);
let v2891 = rt_sub(4n, v2890);
let v2892 = rt_rem(v2891, 4n);
let v2893 = module_fn_82(0n, v2892);
module_fn_85(p_t, v2893);
return;
}
let v2894 = rt_bytes(v2884);
let v2895 = rt_div(v2894, 2n);
let v2896 = module_fn_110(v2895);
let v2897 = g_cat("b8", v2896, "c3");
module_fn_113(p_t, "transportSize", 0n, v2897);
module_fn_113(p_t, "transportAddress", 0n, "488d0501000000c3");
module_fn_85(p_t, v2884);
}
function module_fn_142(p_app) {
let v2900 = rt_dictionary();
let v2901 = v2900;
let v2902 = rt_lookup(p_app, "imageOS");
let v2903 = v2902;
let v2904 = rt_eq(v2903, "--windows-x64");
if (!v2904) {
v2904 = rt_eq(v2903, "--windows-arm64"); }
let v2905 = v2904;
let v2906 = rt_hasKey(p_app, "arm");
let v2907 = v2906;
if (v2907) {
rt_put(v2901, "arm", "yes");
}
rt_put(v2901, "raw", "yes");
rt_put(v2901, "imageOS", v2903);
let v2909 = rt_lookup(p_app, "sourceRoot");
rt_put(v2901, "sourceRoot", v2909);
rt_put(v2901, "machine", "yes");
rt_put(v2901, "image", "yes");
rt_put(v2901, "counter", "0");
let v2910 = module_fn_111(p_app);
let v2911 = rt_digits(v2910);
rt_put(v2901, "pc64", v2911);
rt_put(v2901, "fixups", "0");
module_fn_87(v2901, "bareEntry");
let v2912 = rt_hasKey(p_app, "darwin");
let v2913 = v2912;
let v2914 = v2913;
if (v2914) {
v2914 = v2907; }
if (v2914) {
module_fn_85(v2901, "ff8300d1e003002ae00700a9e20b00f9f30300911d0080d2");
}
else {
if (v2913) {
module_fn_85(v2901, "4883e4f04883ec2089ff48893c24488974240848895424104989e431ed");
}
else {
if (v2907) {
module_fn_85(v2901, "f30300911d0080d2");
}
else {
module_fn_85(v2901, "4989e44883e4f031ed");
}
}
}
module_fn_88(v2901, "e8", "g_reserve", true);
if (v2907) {
module_fn_85(v2901, "fc0309aae00313aa");
}
else {
module_fn_85(v2901, "4989c74c89e7");
}
module_fn_88(v2901, "e8", "g_setup", true);
let v2921 = rt_hasKey(p_app, "transport");
if (v2921) {
module_fn_88(v2901, "e8", "g_transferMain", true);
}
else {
let v2924 = rt_lookup(p_app, "address:g_main");
module_fn_86(v2901, "appMain", v2924);
module_fn_88(v2901, "e8", "appMain", true);
}
module_fn_88(v2901, "e8", "g_dispatch", true);
let v2925 = rt_hasKey(p_app, "serverHost");
let v2926 = v2925;
if (!v2926) {
let v2927 = rt_hasKey(p_app, "httpHost");
v2926 = v2927; }
let v2928 = v2926;
if (!v2928) {
let v2929 = rt_hasKey(p_app, "networkHost");
v2928 = v2929; }
let v2930 = v2928;
if (!v2930) {
let v2931 = rt_hasKey(p_app, "downloadHost");
v2930 = v2931; }
let v2932 = v2930;
if (!v2932) {
let v2933 = rt_hasKey(p_app, "redisHost");
v2932 = v2933; }
if (v2932) {
module_fn_88(v2901, "e8", "g_shutdownConnections", true);
}
if (v2907) {
module_fn_85(v2901, "000080d2");
}
else {
module_fn_85(v2901, "31ff");
}
module_fn_88(v2901, "e8", "g_stop", true);
if (v2907) {
module_fn_85(v2901, "000020d4");
module_fn_60(v2901);
}
else {
module_fn_85(v2901, "0f0b");
module_fn_116(v2901);
module_fn_138(v2901);
}
let v2939 = "selfhost/bare/linux.gran";
let v2940 = rt_hasKey(p_app, "networkHost");
let v2941 = v2940;
if (!v2941) {
let v2942 = rt_hasKey(p_app, "downloadHost");
v2941 = v2942; }
let v2943 = v2941;
if (!v2943) {
let v2944 = rt_hasKey(p_app, "httpHost");
v2943 = v2944; }
let v2945 = v2943;
let v2946 = rt_hasKey(p_app, "standalone");
let v2947 = v2946;
if (v2947) {
let v2948 = rt_hasKey(p_app, "sqliteHost");
v2947 = v2948; }
if (v2947) {
rt_fail("--standalone excludes the system SQLite engine. Use sql or kv for standalone storage or omit --standalone.");
}
let v2950 = rt_hasKey(p_app, "standalone");
let v2951 = (!v2950);
if (v2951) {
let v2952 = rt_hasKey(p_app, "fetchHost");
let v2953 = v2952;
if (!v2953) {
v2953 = v2945; }
v2951 = v2953; }
if (v2951) {
rt_put(v2901, "fetchHost", "yes");
}
let v2955 = v2945;
if (v2955) {
let v2956 = rt_hasKey(v2901, "fetchHost");
v2955 = v2956; }
if (v2955) {
rt_put(v2901, "remote", "yes");
}
if (v2905) {
module_fn_121(v2901);
v2939 = "selfhost/bare/windows.gran";
}
else {
if (v2913) {
v2939 = "selfhost/bare/darwin.gran";
rt_put(v2901, "darwin", "yes");
module_fn_77(v2901);
}
else {
module_fn_118(v2901);
}
}
let v2961 = "selfhost/bare/core.gran";
let v2962 = g_kit(v2901, v2961);
let v2963 = module_fn_137(v2901, p_app);
let v2964 = g_cat(v2962, "\n", v2963);
g_lex(v2901, v2961, v2964);
let v2965 = g_scan(v2901, v2961, "", 0n, false);
let v2966 = v2965;
let v2967 = "selfhost/bare/numeric.gran";
let v2968 = g_kit(v2901, v2967);
g_lex(v2901, v2967, v2968);
let v2969 = g_scan(v2901, v2967, "", v2966, false);
let v2970 = v2969;
let v2971 = "selfhost/bare/hashes.gran";
let v2972 = g_kit(v2901, v2971);
g_lex(v2901, v2971, v2972);
let v2973 = g_scan(v2901, v2971, "", v2970, false);
let v2974 = v2973;
let v2975 = "selfhost/bare/tasks.gran";
let v2976 = g_kit(v2901, v2975);
let v2977 = v2976;
let v2978 = (!v2945);
if (v2978) {
let v2979 = rt_hasKey(p_app, "serverHost");
v2978 = (!v2979); }
let v2980 = v2978;
if (v2980) {
let v2981 = rt_hasKey(p_app, "redisHost");
v2980 = (!v2981); }
if (v2980) {
let v2983 = rt_concat(v2977, "\nfn progressIO() -> Bool { return false; }\n");
v2977 = v2983;
}
g_lex(v2901, v2975, v2977);
let v2984 = g_scan(v2901, v2975, "", v2974, false);
let v2985 = v2984;
let v2986 = "25";
if (v2907) {
v2986 = "17";
}
let v2988 = g_cat("\nfn rt_machineTarget() -> Int { return ptr(\"", v2903, "\"); }\n");
let v2989 = v2988;
let v2990 = g_kit(v2901, v2939);
let v2991 = g_cat("fn modeByte() -> Int { return ", v2986, "; }");
let v2992 = g_cat(v2990, v2989, v2991);
g_lex(v2901, v2939, v2992);
let v2993 = g_scan(v2901, v2939, "", v2985, false);
let v2994 = v2993;
let v2995 = rt_hasKey(p_app, "transport");
let v2996 = v2995;
if (!v2996) {
let v2997 = v2905;
if (v2997) {
let v2998 = rt_hasKey(v2901, "fetchHost");
v2997 = v2998; }
v2996 = v2997; }
let v2999 = v2996;
if (!v2999) {
v2999 = v2945; }
let v3000 = v2999;
if (!v3000) {
let v3001 = rt_hasKey(p_app, "serverHost");
v3000 = v3001; }
let v3002 = v3000;
if (!v3002) {
let v3003 = rt_hasKey(p_app, "redisHost");
v3002 = v3003; }
if (v3002) {
let v3005 = "selfhost/bare/wire_http.gran";
let v3006 = g_kit(v2901, v3005);
g_lex(v2901, v3005, v3006);
let v3007 = g_scan(v2901, v3005, "", v2994, false);
v2994 = v3007;
}
let v3008 = v2913;
if (v3008) {
let v3009 = v2945;
if (!v3009) {
let v3010 = rt_hasKey(p_app, "transport");
v3009 = v3010; }
let v3011 = v3009;
if (!v3011) {
let v3012 = rt_hasKey(p_app, "serverHost");
v3011 = v3012; }
let v3013 = v3011;
if (!v3013) {
let v3014 = rt_hasKey(p_app, "redisHost");
v3013 = v3014; }
v3008 = v3013; }
if (v3008) {
module_fn_78(v2901);
let v3016 = "selfhost/bare/darwin_net.gran";
let v3017 = g_kit(v2901, v3016);
g_lex(v2901, v3016, v3017);
let v3018 = g_scan(v2901, v3016, "", v2994, false);
v2994 = v3018;
}
let v3019 = rt_hasKey(p_app, "transport");
if (v3019) {
let v3021 = module_fn_140(v2901, v2994, true);
v2994 = v3021;
let v3022 = "selfhost/bare/linux_transport.gran";
let v3023 = g_kit(v2901, v3022);
g_lex(v2901, v3022, v3023);
let v3024 = g_scan(v2901, v3022, "", v2994, false);
v2994 = v3024;
}
else {
let v3025 = rt_hasKey(v2901, "fetchHost");
if (v3025) {
let v3027 = "selfhost/bare/windows_fetch.gran";
if ((!v2905)) {
module_fn_141(v2901);
v3027 = "selfhost/bare/linux_fetch.gran";
}
else {
let v3030 = rt_hasKey(p_app, "tlsHost");
if (v3030) {
rt_put(v2901, "withListener", "yes");
}
let v3032 = module_fn_140(v2901, v2994, true);
v2994 = v3032;
module_fn_135(v2901, true);
let v3033 = "selfhost/bare/windows_socket.gran";
let v3034 = g_kit(v2901, v3033);
g_lex(v2901, v3033, v3034);
let v3035 = g_scan(v2901, v3033, "", v2994, false);
v2994 = v3035;
}
let v3036 = g_kit(v2901, v3027);
g_lex(v2901, v3027, v3036);
let v3037 = g_scan(v2901, v3027, "", v2994, false);
v2994 = v3037;
}
}
let v3038 = rt_hasKey(p_app, "standalone");
let v3039 = v3038;
if (v3039) {
let v3040 = rt_hasKey(p_app, "fetchHost");
v3039 = v3040; }
if (v3039) {
let v3042 = "fn rt_hostFetch(url: Int) -> Int { let r=rt_dictionary(); rt_put(r,ptr(\"error\"),ptr(\"online fetch disabled by --standalone\")); return r; }";
g_lex(v2901, "standalone", v3042);
let v3043 = g_scan(v2901, "standalone", "", v2994, false);
v2994 = v3043;
}
let v3044 = rt_hasKey(p_app, "sqliteHost");
if (v3044) {
module_fn_130(v2901, v2905);
let v3046 = "selfhost/bare/database.gran";
let v3047 = g_kit(v2901, v3046);
g_lex(v2901, v3046, v3047);
let v3048 = g_scan(v2901, v3046, "", v2994, false);
v2994 = v3048;
}
let v3049 = rt_hasKey(p_app, "streamsHost");
if (v3049) {
let v3051 = "selfhost/bare/streams.gran";
let v3052 = g_kit(v2901, v3051);
g_lex(v2901, v3051, v3052);
let v3053 = g_scan(v2901, v3051, "", v2994, false);
v2994 = v3053;
}
let v3054 = rt_hasKey(p_app, "serverHost");
let v3055 = v3054;
if (!v3055) {
let v3056 = rt_hasKey(p_app, "httpHost");
v3055 = v3056; }
let v3057 = v3055;
if (!v3057) {
let v3058 = rt_hasKey(p_app, "networkHost");
v3057 = v3058; }
let v3059 = v3057;
if (!v3059) {
let v3060 = rt_hasKey(p_app, "downloadHost");
v3059 = v3060; }
let v3061 = v3059;
if (!v3061) {
let v3062 = rt_hasKey(p_app, "redisHost");
v3061 = v3062; }
if (v3061) {
let v3064 = (!v2913);
if (v3064) {
let v3065 = (!v2905);
if (!v3065) {
let v3066 = rt_hasKey(v2901, "fetchHost");
v3065 = (!v3066); }
v3064 = v3065; }
if (v3064) {
module_fn_135(v2901, v2905);
}
let v3068 = "selfhost/bare/http.gran";
let v3069 = g_kit(v2901, v3068);
g_lex(v2901, v3068, v3069);
let v3070 = g_scan(v2901, v3068, "", v2994, false);
v2994 = v3070;
let v3071 = "selfhost/bare/plain.gran";
let v3072 = rt_hasKey(p_app, "tlsHost");
if (v3072) {
let v3074 = (!v2905);
if (!v3074) {
let v3075 = rt_hasKey(v2901, "fetchHost");
v3074 = (!v3075); }
if (v3074) {
let v3077 = module_fn_140(v2901, v2994, false);
v2994 = v3077;
}
v3071 = "selfhost/bare/tls_server.gran";
}
let v3078 = g_kit(v2901, v3071);
g_lex(v2901, v3071, v3078);
let v3079 = g_scan(v2901, v3071, "", v2994, false);
v2994 = v3079;
let v3080 = "selfhost/bare/connections.gran";
let v3081 = g_kit(v2901, v3080);
g_lex(v2901, v3080, v3081);
let v3082 = g_scan(v2901, v3080, "", v2994, false);
v2994 = v3082;
let v3083 = "selfhost/bare/offline.gran";
let v3084 = rt_hasKey(v2901, "remote");
if (v3084) {
v3083 = "selfhost/bare/linux_async.gran";
if (v2905) {
v3083 = "selfhost/bare/windows_async.gran";
}
}
let v3087 = g_kit(v2901, v3083);
g_lex(v2901, v3083, v3087);
let v3088 = g_scan(v2901, v3083, "", v2994, false);
v2994 = v3088;
let v3089 = "selfhost/bare/channels.gran";
let v3090 = g_kit(v2901, v3089);
g_lex(v2901, v3089, v3090);
let v3091 = g_scan(v2901, v3089, "", v2994, false);
v2994 = v3091;
let v3092 = rt_hasKey(p_app, "redisHost");
if (v3092) {
let v3094 = "selfhost/bare/redis.gran";
let v3095 = g_kit(v2901, v3094);
g_lex(v2901, v3094, v3095);
let v3096 = g_scan(v2901, v3094, "", v2994, false);
v2994 = v3096;
}
let v3097 = "selfhost/bare/linux_socket.gran";
if (v2913) {
v3097 = "selfhost/bare/darwin_socket.gran";
}
if (v2905) {
v3097 = "selfhost/bare/windows_socket.gran";
}
let v3100 = (!v2905);
if (!v3100) {
let v3101 = rt_hasKey(v2901, "fetchHost");
v3100 = (!v3101); }
if (v3100) {
let v3103 = g_kit(v2901, v3097);
g_lex(v2901, v3097, v3103);
let v3104 = g_scan(v2901, v3097, "", v2994, false);
v2994 = v3104;
}
}
let v3105 = rt_digits(v2994);
rt_put(v2901, "count", v3105);
let v3106 = 0n;
while (true) {
if (!((v3106<v2994))) break;
let v3108 = rt_digits(v3106);
let v3109 = g_key("function", v3108);
let v3110 = rt_lookup(v2901, v3109);
let v3111 = v3110;
let v3112 = rt_bytes(v3111);
let v3113 = (v3112>3n);
if (v3113) {
let v3114 = rt_cut(v3111, 0n, 3n);
v3113 = rt_eq(v3114, "rt_"); }
if (v3113) {
let v3116 = rt_bytes(v3111);
let v3117 = rt_cut(v3111, 3n, v3116);
let v3118 = rt_concat("gran_", v3117);
module_fn_87(v2901, v3118);
}
g_body(v2901, v3111);
let v3119 = rt_add(v3106, 1n);
v3106 = v3119;
}
let v3120 = rt_dictionary();
let v3121 = v3120;
let v3122 = "";
if (v2913) {
let v3124 = module_fn_75(v2901, p_app);
return v3124;
}
if (v2905) {
let v3126 = module_fn_127(v2901, v3121);
v3122 = v3126;
}
else {
let v3127 = rt_hasKey(v2901, "library");
if (v3127) {
let v3129 = module_fn_134(v2901, v3121);
v3122 = v3129;
}
else {
module_fn_128(v2901, v3121);
}
}
module_fn_92(p_app, v2901, v3121);
module_fn_92(v2901, v2901, v3121);
rt_pushText(v3121, v3122);
let v3131 = rt_finish(v3121);
return v3131;
}
function g_standaloneDriver() {
let v3134 = rt_runtimeFree();
if (v3134) {
let v3136 = rt_resource("gran/profile");
return rt_eq(v3136, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v3139 = rt_lookup(p_t, "sourceRoot");
let v3140 = v3139;
if (rt_eq(v3140, "")) {
let v3142 = rt_resource(p_path);
return v3142;
}
let v3143 = g_cat(v3140, "/", p_path);
let v3144 = rt_readText(v3143);
let v3145 = v3144;
let v3146 = rt_dictionary();
let v3147 = v3146;
let v3148 = 0n;
let v3149 = 0n;
while (true) {
let v3150 = rt_bytes(v3145);
if (!((v3149<v3150))) break;
let v3152 = rt_byteAt(v3145, v3149);
let v3153 = (v3152==13n);
if (v3153) {
let v3154 = rt_add(v3149, 1n);
let v3155 = rt_byteAt(v3145, v3154);
v3153 = (v3155==10n); }
if (v3153) {
let v3157 = rt_cut(v3145, v3148, v3149);
rt_pushText(v3147, v3157);
let v3158 = rt_add(v3149, 1n);
v3148 = v3158;
}
let v3159 = rt_add(v3149, 1n);
v3149 = v3159;
}
if ((v3148==0n)) {
return v3145;
}
let v3161 = rt_cut(v3145, v3148, v3149);
rt_pushText(v3147, v3161);
let v3162 = rt_finish(v3147);
return v3162;
}
function g_x64(p_t) {
let v3165 = rt_lookup(p_t, "machine");
let v3166 = rt_eq(v3165, "yes");
if (v3166) {
let v3167 = g_parsingTemplate(p_t);
v3166 = (!v3167); }
return v3166;
}
function g_cat(p_a, p_b, p_c) {
let v3170 = rt_concat(p_a, p_b);
let v3171 = rt_concat(v3170, p_c);
return v3171;
}
function g_key(p_a, p_b) {
let v3174 = g_cat(p_a, ":", p_b);
return v3174;
}
function g_digit(p_b) {
let v3177 = (p_b>=48n);
if (v3177) {
v3177 = (p_b<=57n); }
return v3177;
}
function g_letter(p_b) {
let v3180 = (p_b==95n);
if (!v3180) {
let v3181 = (p_b>=65n);
if (v3181) {
v3181 = (p_b<=90n); }
v3180 = v3181; }
let v3182 = v3180;
if (!v3182) {
let v3183 = (p_b>=97n);
if (v3183) {
v3183 = (p_b<=122n); }
v3182 = v3183; }
return v3182;
}
function g_withinLimit(p_s, p_limit) {
let v3186 = rt_bytes(p_s);
let v3187 = (v3186>1n);
if (v3187) {
let v3188 = rt_byteAt(p_s, 0n);
v3187 = (v3188==48n); }
if (v3187) {
return false;
}
let v3190 = rt_bytes(p_s);
let v3191 = rt_bytes(p_limit);
if ((v3190!=v3191)) {
let v3193 = rt_bytes(p_s);
let v3194 = rt_bytes(p_limit);
return (v3193<v3194);
}
let v3195 = 0n;
while (true) {
let v3196 = rt_bytes(p_s);
if (!((v3195<v3196))) break;
let v3198 = rt_byteAt(p_s, v3195);
let v3199 = rt_byteAt(p_limit, v3195);
if ((v3198!=v3199)) {
let v3201 = rt_byteAt(p_s, v3195);
let v3202 = rt_byteAt(p_limit, v3195);
return (v3201<v3202);
}
let v3203 = rt_add(v3195, 1n);
v3195 = v3203;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v3206 = rt_digits(p_line);
let v3207 = g_key(p_file, v3206);
let v3208 = rt_digits(p_col);
let v3209 = g_key(v3207, v3208);
return v3209;
}
function g_lex(p_t, p_file, p_source) {
let v3212 = 0n;
let v3213 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v3213, "")) {
let v3215 = rt_lookup(p_t, "nextToken");
let v3216 = rt_number(v3215);
v3212 = v3216;
}
let v3217 = v3212;
let v3218 = 1n;
let v3219 = 0n;
let v3220 = 0n;
let v3221 = rt_bytes(p_source);
let v3222 = v3221;
while (true) {
if (!((v3220<v3222))) break;
let v3224 = rt_byteAt(p_source, v3220);
let v3225 = v3224;
let v3226 = v3220;
let v3227 = rt_add(v3220, 1n);
v3220 = v3227;
if ((v3225==10n)) {
let v3229 = rt_add(v3218, 1n);
v3218 = v3229;
v3219 = v3220;
}
else {
let v3230 = (v3225==47n);
if (v3230) {
let v3231 = rt_byteAt(p_source, v3220);
v3230 = (v3231==47n); }
if (v3230) {
while (true) {
let v3233 = (v3220<v3222);
if (v3233) {
let v3234 = rt_byteAt(p_source, v3220);
v3233 = (v3234!=10n); }
if (!(v3233)) break;
let v3236 = rt_add(v3220, 1n);
v3220 = v3236;
}
}
else {
let v3237 = (v3225!=32n);
if (v3237) {
v3237 = (v3225!=13n); }
let v3238 = v3237;
if (v3238) {
v3238 = (v3225!=9n); }
if (v3238) {
let v3240 = rt_sub(v3226, v3219);
let v3241 = rt_add(v3240, 1n);
let v3242 = g_location(p_file, v3218, v3241);
let v3243 = v3242;
let v3244 = g_letter(v3225);
if (v3244) {
while (true) {
let v3246 = rt_byteAt(p_source, v3220);
let v3247 = g_letter(v3246);
let v3248 = v3247;
if (!v3248) {
let v3249 = rt_byteAt(p_source, v3220);
let v3250 = g_digit(v3249);
v3248 = v3250; }
if (!(v3248)) break;
let v3252 = rt_add(v3220, 1n);
v3220 = v3252;
}
}
else {
let v3253 = g_digit(v3225);
if (v3253) {
while (true) {
let v3255 = rt_byteAt(p_source, v3220);
let v3256 = g_digit(v3255);
if (!(v3256)) break;
let v3258 = rt_add(v3220, 1n);
v3220 = v3258;
}
let v3259 = rt_cut(p_source, v3226, v3220);
let v3260 = v3259;
let v3261 = rt_byteAt(p_source, v3220);
let v3262 = v3261;
let v3263 = (v3262==46n);
if (!v3263) {
v3263 = (v3262==101n); }
let v3264 = v3263;
if (!v3264) {
v3264 = (v3262==69n); }
let v3265 = v3264;
if (!v3265) {
v3265 = (v3262==102n); }
if (v3265) {
let v3267 = rt_bytes(v3260);
let v3268 = (v3267>1n);
if (v3268) {
v3268 = (v3225==48n); }
if (v3268) {
let v3270 = rt_concat(v3243, ": leading zero");
rt_fail(v3270);
}
if ((v3262==46n)) {
let v3272 = rt_add(v3220, 1n);
v3220 = v3272;
let v3273 = rt_byteAt(p_source, v3220);
let v3274 = g_digit(v3273);
if ((!v3274)) {
let v3276 = rt_concat(v3243, ": expected decimal digits");
rt_fail(v3276);
}
while (true) {
let v3277 = rt_byteAt(p_source, v3220);
let v3278 = g_digit(v3277);
if (!(v3278)) break;
let v3280 = rt_add(v3220, 1n);
v3220 = v3280;
}
}
let v3281 = rt_byteAt(p_source, v3220);
let v3282 = (v3281==101n);
if (!v3282) {
let v3283 = rt_byteAt(p_source, v3220);
v3282 = (v3283==69n); }
if (v3282) {
let v3285 = rt_add(v3220, 1n);
v3220 = v3285;
let v3286 = rt_byteAt(p_source, v3220);
let v3287 = (v3286==43n);
if (!v3287) {
let v3288 = rt_byteAt(p_source, v3220);
v3287 = (v3288==45n); }
if (v3287) {
let v3290 = rt_add(v3220, 1n);
v3220 = v3290;
}
let v3291 = rt_byteAt(p_source, v3220);
let v3292 = g_digit(v3291);
if ((!v3292)) {
let v3294 = rt_concat(v3243, ": expected exponent digits");
rt_fail(v3294);
}
while (true) {
let v3295 = rt_byteAt(p_source, v3220);
let v3296 = g_digit(v3295);
if (!(v3296)) break;
let v3298 = rt_add(v3220, 1n);
v3220 = v3298;
}
}
let v3299 = rt_cut(p_source, v3226, v3220);
let v3300 = v3299;
if ((v3262==102n)) {
let v3302 = rt_concat(v3300, ".0");
v3300 = v3302;
}
let v3303 = "F64";
let v3304 = rt_byteAt(p_source, v3220);
if ((v3304==102n)) {
let v3306 = rt_add(v3220, 3n);
if ((v3306>v3222)) {
let v3308 = rt_concat(v3243, ": invalid float width");
rt_fail(v3308);
}
let v3309 = rt_add(v3220, 3n);
let v3310 = rt_cut(p_source, v3220, v3309);
let v3311 = v3310;
if (rt_eq(v3311, "f32")) {
v3303 = "F32";
}
else {
if (!rt_eq(v3311, "f64")) {
let v3314 = rt_concat(v3243, ": invalid float width");
rt_fail(v3314);
}
}
let v3315 = rt_add(v3220, 3n);
v3220 = v3315;
}
let v3316 = rt_finiteLiteral(v3300, rt_eq(v3303, "F32"));
if ((!v3316)) {
let v3318 = rt_concat(v3303, " literal");
let v3319 = g_cat(v3243, ": overflowing ", v3318);
rt_fail(v3319);
}
let v3320 = rt_cut(p_source, v3226, v3220);
let v3321 = v3320;
let v3322 = g_key("floatKind", v3321);
rt_put(p_t, v3322, v3303);
let v3323 = g_key("floatValue", v3321);
rt_put(p_t, v3323, v3300);
}
else {
if ((v3262==117n)) {
let v3325 = rt_add(v3220, 1n);
v3220 = v3325;
let v3326 = rt_byteAt(p_source, v3220);
if ((v3326==56n)) {
let v3328 = rt_add(v3220, 1n);
v3220 = v3328;
let v3329 = g_withinLimit(v3260, "255");
if ((!v3329)) {
let v3331 = rt_concat(v3243, ": invalid Byte literal");
rt_fail(v3331);
}
}
else {
let v3332 = g_withinLimit(v3260, "18446744073709551615");
if ((!v3332)) {
let v3334 = rt_concat(v3243, ": invalid UInt literal");
rt_fail(v3334);
}
}
}
else {
let v3335 = rt_integerLiteral(v3260);
if ((!v3335)) {
let v3337 = rt_concat(v3243, ": invalid or out-of-range Int literal");
rt_fail(v3337);
}
}
}
}
else {
if ((v3225==34n)) {
while (true) {
let v3339 = (v3220<v3222);
if (v3339) {
let v3340 = rt_byteAt(p_source, v3220);
v3339 = (v3340!=34n); }
if (!(v3339)) break;
let v3342 = rt_byteAt(p_source, v3220);
let v3343 = v3342;
if ((v3343<32n)) {
let v3345 = rt_concat(v3243, ": control character or newline in string");
rt_fail(v3345);
}
if ((v3343==92n)) {
let v3347 = rt_add(v3220, 1n);
v3220 = v3347;
let v3348 = rt_byteAt(p_source, v3220);
let v3349 = v3348;
let v3350 = (v3349!=92n);
if (v3350) {
v3350 = (v3349!=34n); }
let v3351 = v3350;
if (v3351) {
v3351 = (v3349!=110n); }
let v3352 = v3351;
if (v3352) {
v3352 = (v3349!=114n); }
let v3353 = v3352;
if (v3353) {
v3353 = (v3349!=116n); }
if (v3353) {
let v3355 = rt_concat(v3243, ": unsupported escape");
rt_fail(v3355);
}
}
let v3356 = rt_add(v3220, 1n);
v3220 = v3356;
}
if ((v3220==v3222)) {
let v3358 = rt_concat(v3243, ": unterminated string");
rt_fail(v3358);
}
let v3359 = rt_add(v3220, 1n);
v3220 = v3359;
}
else {
let v3361 = (v3225>127n);
if (!v3361) {
v3361 = (v3225==0n); }
if (v3361) {
let v3363 = rt_concat(v3243, ": invalid character outside string");
rt_fail(v3363);
}
let v3364 = (v3220<v3222);
if (v3364) {
let v3365 = rt_byteAt(p_source, v3220);
v3364 = (v3365<128n); }
if (v3364) {
let v3367 = rt_add(v3220, 1n);
let v3368 = rt_cut(p_source, v3226, v3367);
let v3369 = v3368;
let v3370 = rt_eq(v3369, "==");
if (!v3370) {
v3370 = rt_eq(v3369, "!="); }
let v3371 = v3370;
if (!v3371) {
v3371 = rt_eq(v3369, "<="); }
let v3372 = v3371;
if (!v3372) {
v3372 = rt_eq(v3369, ">="); }
let v3373 = v3372;
if (!v3373) {
v3373 = rt_eq(v3369, "->"); }
let v3374 = v3373;
if (!v3374) {
v3374 = rt_eq(v3369, "=>"); }
let v3375 = v3374;
if (!v3375) {
v3375 = rt_eq(v3369, "::"); }
let v3376 = v3375;
if (!v3376) {
v3376 = rt_eq(v3369, "+="); }
let v3377 = v3376;
if (!v3377) {
v3377 = rt_eq(v3369, "-="); }
let v3378 = v3377;
if (!v3378) {
v3378 = rt_eq(v3369, "*="); }
let v3379 = v3378;
if (!v3379) {
v3379 = rt_eq(v3369, "&&"); }
let v3380 = v3379;
if (!v3380) {
v3380 = rt_eq(v3369, "||"); }
if (v3380) {
let v3382 = rt_add(v3220, 1n);
v3220 = v3382;
}
}
}
}
}
let v3383 = rt_cut(p_source, v3226, v3220);
let v3384 = v3383;
let v3385 = rt_eq(v3384, "::");
if (v3385) {
v3385 = (v3212>v3217); }
if (v3385) {
let v3387 = rt_sub(v3212, 1n);
let v3388 = rt_digits(v3387);
let v3389 = rt_lookup(p_t, v3388);
let v3390 = g_key("uses", v3389);
rt_put(p_t, v3390, "yes");
}
let v3391 = rt_lookup(p_t, "debugFile");
if (rt_eq(v3391, p_file)) {
let v3393 = rt_digits(v3212);
let v3394 = g_key("line", v3393);
let v3395 = rt_digits(v3218);
rt_put(p_t, v3394, v3395);
}
let v3396 = rt_digits(v3212);
rt_put(p_t, v3396, v3384);
let v3397 = rt_digits(v3212);
let v3398 = rt_concat("@", v3397);
rt_put(p_t, v3398, v3243);
let v3399 = rt_add(v3212, 1n);
v3212 = v3399;
}
}
}
}
let v3400 = rt_digits(v3212);
let v3401 = rt_concat("@", v3400);
let v3402 = rt_sub(v3220, v3219);
let v3403 = rt_add(v3402, 1n);
let v3404 = g_location(p_file, v3218, v3403);
rt_put(p_t, v3401, v3404);
let v3405 = rt_digits(v3217);
rt_put(p_t, "pos", v3405);
let v3406 = rt_add(v3212, 1n);
let v3407 = rt_digits(v3406);
rt_put(p_t, "nextToken", v3407);
}
function g_peek(p_t) {
let v3410 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3410, "")) {
return "=";
}
let v3412 = rt_lookup(p_t, "pos");
let v3413 = rt_lookup(p_t, v3412);
return v3413;
}
function g_errorAt(p_t, p_token, p_message) {
let v3416 = rt_concat("@", p_token);
let v3417 = rt_lookup(p_t, v3416);
let v3418 = v3417;
let v3419 = rt_lookup(p_t, p_token);
let v3420 = v3419;
if (rt_eq(v3420, "")) {
v3420 = "end of file";
}
let v3422 = g_cat(v3418, ": ", p_message);
let v3423 = g_cat(v3422, ", found ", v3420);
rt_fail(v3423);
}
function g_error(p_t, p_message) {
let v3426 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3426, "")) {
let v3428 = rt_lookup(p_t, "pendingEquals");
let v3429 = g_cat(v3428, ": ", p_message);
rt_fail(v3429);
}
let v3430 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v3430, p_message);
}
function g_take(p_t) {
let v3433 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3433, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v3435 = g_peek(p_t);
let v3436 = v3435;
if (rt_eq(v3436, "")) {
g_error(p_t, "unexpected end of file");
}
let v3438 = rt_lookup(p_t, "pos");
let v3439 = rt_number(v3438);
let v3440 = rt_add(v3439, 1n);
let v3441 = rt_digits(v3440);
rt_put(p_t, "pos", v3441);
return v3436;
}
function g_accept(p_t, p_word) {
let v3444 = g_peek(p_t);
if (rt_eq(v3444, p_word)) {
let v3446 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v3449 = g_accept(p_t, p_word);
if ((!v3449)) {
let v3451 = rt_concat("expected ", p_word);
g_error(p_t, v3451);
}
}
function g_identifier(p_t) {
let v3454 = g_peek(p_t);
let v3455 = v3454;
let v3456 = rt_byteAt(v3455, 0n);
let v3457 = g_letter(v3456);
let v3458 = (!v3457);
if (!v3458) {
v3458 = rt_eq(v3455, "true"); }
let v3459 = v3458;
if (!v3459) {
v3459 = rt_eq(v3455, "false"); }
let v3460 = v3459;
if (!v3460) {
v3460 = rt_eq(v3455, "if"); }
let v3461 = v3460;
if (!v3461) {
v3461 = rt_eq(v3455, "while"); }
let v3462 = v3461;
if (!v3462) {
v3462 = rt_eq(v3455, "else"); }
let v3463 = v3462;
if (!v3463) {
v3463 = rt_eq(v3455, "let"); }
let v3464 = v3463;
if (!v3464) {
v3464 = rt_eq(v3455, "var"); }
let v3465 = v3464;
if (!v3465) {
v3465 = rt_eq(v3455, "return"); }
let v3466 = v3465;
if (!v3466) {
v3466 = rt_eq(v3455, "struct"); }
let v3467 = v3466;
if (!v3467) {
v3467 = rt_eq(v3455, "fn"); }
let v3468 = v3467;
if (!v3468) {
v3468 = rt_eq(v3455, "match"); }
if (v3468) {
g_error(p_t, "expected identifier");
}
let v3470 = g_take(p_t);
return v3470;
}
function g_scalarInt(p_k) {
let v3473 = rt_eq(p_k, "Int");
if (!v3473) {
v3473 = rt_eq(p_k, "UInt"); }
let v3474 = v3473;
if (!v3474) {
v3474 = rt_eq(p_k, "Byte"); }
return v3474;
}
function g_floating(p_k) {
let v3477 = rt_eq(p_k, "F32");
if (!v3477) {
v3477 = rt_eq(p_k, "F64"); }
return v3477;
}
function g_closeType(p_t) {
let v3480 = g_peek(p_t);
if (rt_eq(v3480, ">=")) {
let v3482 = rt_lookup(p_t, "pos");
let v3483 = rt_concat("@", v3482);
let v3484 = rt_lookup(p_t, v3483);
let v3485 = v3484;
let v3486 = g_take(p_t);
rt_put(p_t, "pendingEquals", v3485);
}
else {
g_requireToken(p_t, ">");
}
}
function g_listKind(p_t, p_item) {
if (rt_eq(p_item, "Int")) {
return "Ints";
}
if (rt_eq(p_item, "Unit")) {
g_error(p_t, "list element cannot be void");
}
let v3492 = rt_concat("Vec_", p_item);
let v3493 = v3492;
let v3494 = g_key("element", v3493);
rt_put(p_t, v3494, p_item);
return v3493;
}
function g_optionKind(p_t, p_item) {
let v3497 = rt_concat("Opt_", p_item);
let v3498 = v3497;
let v3499 = g_key("optional", v3498);
let v3500 = rt_lookup(p_t, v3499);
if (rt_eq(v3500, "")) {
let v3502 = g_key("optional", v3498);
rt_put(p_t, v3502, p_item);
let v3503 = g_native(p_t);
let v3504 = v3503;
if (v3504) {
v3504 = !rt_eq(p_item, "Generic"); }
if (v3504) {
let v3506 = g_typename(p_item);
let v3507 = g_cat("typedef struct { Bool ok; ", v3506, " val; } ");
let v3508 = v3507;
let v3509 = g_typename(v3498);
let v3510 = g_cat(v3508, v3509, ";");
g_declareType(p_t, v3510);
let v3511 = g_traceField(p_item, "val");
let v3512 = g_cat("if (v->ok) { ", v3511, "}");
g_tracer(p_t, v3498, v3512);
}
}
return v3498;
}
function g_kindOf(p_t) {
let v3515 = g_identifier(p_t);
let v3516 = v3515;
let v3517 = rt_lookup(p_t, "typeVar");
if (rt_eq(v3516, v3517)) {
let v3519 = rt_lookup(p_t, "concrete");
return v3519;
}
let v3520 = rt_eq(v3516, "String");
if (!v3520) {
v3520 = rt_eq(v3516, "Text"); }
if (v3520) {
return "Str";
}
if (rt_eq(v3516, "Float")) {
return "F64";
}
let v3523 = g_floating(v3516);
if (v3523) {
return v3516;
}
if (rt_eq(v3516, "Task")) {
g_requireToken(p_t, "<");
let v3526 = "Unit";
let v3527 = g_accept(p_t, "Unit");
if ((!v3527)) {
let v3529 = g_kindOf(p_t);
v3526 = v3529;
}
g_closeType(p_t);
let v3530 = g_taskKind(p_t, v3526);
return v3530;
}
if (rt_eq(v3516, "Result")) {
g_requireToken(p_t, "<");
let v3532 = g_kindOf(p_t);
let v3533 = v3532;
let v3534 = rt_eq(v3533, "Generic");
if (!v3534) {
let v3535 = g_key("payload", v3533);
let v3536 = rt_lookup(p_t, v3535);
v3534 = !rt_eq(v3536, ""); }
if (v3534) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v3538 = g_kindOf(p_t);
g_same(p_t, "Str", v3538);
g_closeType(p_t);
let v3539 = rt_concat("Res_", v3533);
let v3540 = v3539;
let v3541 = g_key("payload", v3540);
let v3542 = rt_lookup(p_t, v3541);
if (rt_eq(v3542, "")) {
let v3544 = g_key("payload", v3540);
rt_put(p_t, v3544, v3533);
let v3545 = g_native(p_t);
if (v3545) {
let v3547 = g_typename(v3533);
let v3548 = g_cat("typedef struct { Bool ok; ", v3547, " val; Str err; } ");
let v3549 = v3548;
let v3550 = g_typename(v3540);
let v3551 = rt_concat(v3550, ";");
let v3552 = rt_concat(v3549, v3551);
g_declareType(p_t, v3552);
let v3553 = g_traceField(v3533, "val");
let v3554 = v3553;
let v3555 = g_cat("if (v->ok) { ", v3554, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v3540, v3555);
}
}
return v3540;
}
let v3556 = rt_eq(v3516, "List");
if (!v3556) {
v3556 = rt_eq(v3516, "Option"); }
if (v3556) {
g_requireToken(p_t, "<");
let v3558 = g_kindOf(p_t);
let v3559 = v3558;
g_closeType(p_t);
if (rt_eq(v3516, "Option")) {
let v3561 = g_optionKind(p_t, v3559);
return v3561;
}
let v3562 = g_listKind(p_t, v3559);
return v3562;
}
let v3563 = g_key("enum", v3516);
let v3564 = rt_lookup(p_t, v3563);
let v3565 = !rt_eq(v3564, "");
if (!v3565) {
v3565 = rt_eq(v3516, "IntFn"); }
if (v3565) {
return v3516;
}
let v3567 = g_scalarInt(v3516);
let v3568 = (!v3567);
if (v3568) {
v3568 = !rt_eq(v3516, "Bool"); }
let v3569 = v3568;
if (v3569) {
v3569 = !rt_eq(v3516, "Str"); }
let v3570 = v3569;
if (v3570) {
v3570 = !rt_eq(v3516, "Table"); }
let v3571 = v3570;
if (v3571) {
let v3572 = g_key("struct", v3516);
let v3573 = rt_lookup(p_t, v3572);
v3571 = rt_eq(v3573, ""); }
if (v3571) {
let v3575 = rt_concat("unknown type ", v3516);
g_error(p_t, v3575);
}
return v3516;
}
function g_parsingTemplate(p_t) {
let v3578 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v3578, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v3581 = g_parsingTemplate(p_t);
let v3582 = v3581;
if (v3582) {
let v3583 = rt_eq(p_expected, "Generic");
if (!v3583) {
v3583 = rt_eq(p_actual, "Generic"); }
v3582 = v3583; }
if (v3582) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v3586 = rt_concat("expected ", p_expected);
let v3587 = g_cat(v3586, ", got ", p_actual);
g_error(p_t, v3587);
}
}
function g_native(p_t) {
let v3590 = rt_lookup(p_t, "native");
return rt_eq(v3590, "yes");
}
function g_taskKind(p_t, p_k) {
let v3593 = rt_lookup(p_t, "web");
if (rt_eq(v3593, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v3595 = rt_concat("Task_", p_k);
let v3596 = v3595;
let v3597 = g_key("joined", v3596);
rt_put(p_t, v3597, p_k);
return v3596;
}
function g_isTask(p_k) {
let v3600 = rt_bytes(p_k);
let v3601 = (v3600>=5n);
if (v3601) {
let v3602 = rt_cut(p_k, 0n, 5n);
v3601 = rt_eq(v3602, "Task_"); }
return v3601;
}
function g_inFrame(p_t) {
let v3605 = g_native(p_t);
let v3606 = v3605;
if (v3606) {
let v3607 = rt_lookup(p_t, "suspends");
v3606 = rt_eq(v3607, "yes"); }
return v3606;
}
function g_typename(p_k) {
let v3610 = g_isTask(p_k);
if (v3610) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v3613 = rt_bytes(p_k);
let v3614 = (v3613>=4n);
if (v3614) {
let v3615 = rt_cut(p_k, 0n, 4n);
v3614 = rt_eq(v3615, "Vec_"); }
if (v3614) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v3618 = g_scalarInt(p_k);
let v3619 = v3618;
if (!v3619) {
let v3620 = g_floating(p_k);
v3619 = v3620; }
let v3621 = v3619;
if (!v3621) {
v3621 = rt_eq(p_k, "Ints"); }
let v3622 = v3621;
if (!v3622) {
v3622 = rt_eq(p_k, "Bool"); }
let v3623 = v3622;
if (!v3623) {
v3623 = rt_eq(p_k, "Str"); }
let v3624 = v3623;
if (!v3624) {
v3624 = rt_eq(p_k, "Table"); }
if (v3624) {
return p_k;
}
let v3626 = rt_concat("R_", p_k);
return v3626;
}
function g_localSlot(p_t, p_k, p_id) {
let v3629 = g_inFrame(p_t);
if ((!v3629)) {
return p_id;
}
let v3631 = g_typename(p_k);
let v3632 = rt_concat(p_id, "; ");
let v3633 = g_cat(v3631, " ", v3632);
let v3634 = v3633;
let v3635 = rt_lookup(p_t, "slots");
let v3636 = rt_concat(v3635, v3634);
rt_put(p_t, "slots", v3636);
let v3637 = rt_lookup(p_t, "traces");
let v3638 = g_traceField(p_k, p_id);
let v3639 = rt_concat(v3637, v3638);
rt_put(p_t, "traces", v3639);
let v3640 = rt_concat("f->", p_id);
return v3640;
}
function g_declaration(p_t, p_k, p_id) {
let v3643 = g_inFrame(p_t);
if (v3643) {
return p_id;
}
let v3645 = g_native(p_t);
if (v3645) {
let v3647 = g_typename(p_k);
let v3648 = g_cat(v3647, " ", p_id);
return v3648;
}
let v3649 = rt_concat("let ", p_id);
return v3649;
}
function g_emit(p_t, p_line) {
let v3652 = g_x64(p_t);
let v3653 = (!v3652);
if (v3653) {
let v3654 = g_parsingTemplate(p_t);
v3653 = (!v3654); }
if (v3653) {
let v3656 = rt_concat(p_line, "\n");
rt_pushText(p_t, v3656);
}
}
function g_managed(p_k) {
let v3659 = !rt_eq(p_k, "Unit");
if (v3659) {
let v3660 = g_scalarInt(p_k);
v3659 = (!v3660); }
let v3661 = v3659;
if (v3661) {
let v3662 = g_floating(p_k);
v3661 = (!v3662); }
let v3663 = v3661;
if (v3663) {
v3663 = !rt_eq(p_k, "Bool"); }
return v3663;
}
function g_traceField(p_k, p_field) {
let v3666 = g_managed(p_k);
if ((!v3666)) {
return "";
}
let v3668 = g_typename(p_k);
let v3669 = g_cat("rt_trace_", v3668, "(&v->");
let v3670 = g_cat(v3669, p_field, "); ");
return v3670;
}
function g_tracer(p_t, p_k, p_fields) {
let v3673 = g_typename(p_k);
let v3674 = v3673;
let v3675 = g_cat("static void rt_trace_", v3674, "(void *p) { ");
let v3676 = v3675;
let v3677 = g_cat(v3676, v3674, " *v = p; (void)v; ");
let v3678 = g_cat(v3677, p_fields, "}");
g_declareType(p_t, v3678);
}
function g_root(p_t, p_k, p_id) {
let v3681 = g_native(p_t);
let v3682 = v3681;
if (v3682) {
let v3683 = g_inFrame(p_t);
v3682 = (!v3683); }
let v3684 = v3682;
if (v3684) {
let v3685 = g_managed(p_k);
v3684 = v3685; }
if (v3684) {
let v3687 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v3688 = g_typename(p_k);
let v3689 = g_cat(v3687, v3688, ");");
g_emit(p_t, v3689);
}
}
function g_saveRoots(p_t) {
let v3692 = g_native(p_t);
if ((!v3692)) {
return "";
}
let v3694 = g_inFrame(p_t);
if (v3694) {
g_emit(p_t, "rt_collect();");
return "";
}
let v3696 = g_fresh(p_t);
let v3697 = v3696;
let v3698 = g_cat("size_t ", v3697, " = rt_checkpoint();");
g_emit(p_t, v3698);
return v3697;
}
function g_restoreRoots(p_t, p_id) {
let v3701 = g_native(p_t);
let v3702 = v3701;
if (v3702) {
let v3703 = g_inFrame(p_t);
v3702 = (!v3703); }
if (v3702) {
let v3705 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v3705);
}
}
function g_declareType(p_t, p_definition) {
let v3708 = rt_lookup(p_t, "types");
let v3709 = g_cat(v3708, p_definition, "\n");
rt_put(p_t, "types", v3709);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v3712 = g_key("fn", p_name);
let v3713 = rt_lookup(p_t, v3712);
if (!rt_eq(v3713, "")) {
let v3715 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3715);
}
let v3716 = g_key("fn", p_name);
rt_put(p_t, v3716, p_result);
let v3717 = g_key("params", p_name);
rt_put(p_t, v3717, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v3720 = g_key("builtin", p_name);
rt_put(p_t, v3720, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v3723 = g_key("uses", p_name);
let v3724 = rt_lookup(p_t, v3723);
let v3725 = rt_eq(v3724, "");
if (!v3725) {
let v3726 = g_key("module", p_name);
let v3727 = rt_lookup(p_t, v3726);
v3725 = !rt_eq(v3727, ""); }
let v3728 = v3725;
if (!v3728) {
let v3729 = g_key("struct", p_name);
let v3730 = rt_lookup(p_t, v3729);
v3728 = !rt_eq(v3730, ""); }
if (v3728) {
return p_n;
}
let v3732 = p_host;
if (v3732) {
let v3733 = rt_lookup(p_t, "web");
v3732 = rt_eq(v3733, "yes"); }
if (v3732) {
let v3735 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v3735);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
if (rt_eq(p_name, "lists")) {
rt_put(p_t, "standardLists", "yes");
}
let v3738 = g_cat("selfhost/std/", p_name, ".gran");
let v3739 = v3738;
let v3740 = g_kit(p_t, v3739);
g_lex(p_t, v3739, v3740);
let v3741 = g_key("module", p_name);
rt_put(p_t, v3741, "yes");
let v3742 = rt_concat(p_name, "::");
let v3743 = g_scan(p_t, v3739, v3742, p_n, false);
return v3743;
}
function g_standardLibrary(p_t, p_start) {
let v3746 = g_standard(p_t, "redis", p_start, true);
let v3747 = v3746;
let v3748 = g_standard(p_t, "async_redis", v3747, true);
v3747 = v3748;
let v3749 = g_standard(p_t, "channel", v3747, true);
v3747 = v3749;
let v3750 = g_standard(p_t, "parallel", v3747, true);
v3747 = v3750;
let v3751 = g_standard(p_t, "desktop", v3747, true);
v3747 = v3751;
let v3752 = g_standard(p_t, "async_io", v3747, true);
v3747 = v3752;
let v3753 = g_standard(p_t, "ws", v3747, true);
v3747 = v3753;
let v3754 = g_standard(p_t, "http_stream", v3747, true);
v3747 = v3754;
let v3755 = rt_hasKey(p_t, "freestanding");
if (v3755) {
let v3757 = g_standard(p_t, "https", v3747, true);
v3747 = v3757;
}
let v3758 = g_standard(p_t, "server", v3747, true);
v3747 = v3758;
let v3759 = g_standard(p_t, "network", v3747, true);
v3747 = v3759;
let v3760 = g_standard(p_t, "sql", v3747, true);
v3747 = v3760;
let v3761 = g_standard(p_t, "kv", v3747, true);
v3747 = v3761;
let v3762 = g_standard(p_t, "sqlite", v3747, true);
v3747 = v3762;
let v3763 = g_standard(p_t, "streams", v3747, true);
v3747 = v3763;
let v3764 = g_standard(p_t, "json", v3747, false);
v3747 = v3764;
let v3765 = g_standard(p_t, "csv", v3747, false);
v3747 = v3765;
let v3766 = g_standard(p_t, "http", v3747, true);
v3747 = v3766;
let v3767 = g_standard(p_t, "files", v3747, true);
v3747 = v3767;
let v3768 = g_standard(p_t, "console", v3747, true);
v3747 = v3768;
let v3769 = g_standard(p_t, "lists", v3747, false);
v3747 = v3769;
let v3770 = g_standard(p_t, "numbers", v3747, false);
v3747 = v3770;
let v3771 = g_standard(p_t, "algorithms", v3747, false);
v3747 = v3771;
let v3772 = g_standard(p_t, "structures", v3747, false);
v3747 = v3772;
let v3773 = g_standard(p_t, "graphs", v3747, false);
v3747 = v3773;
let v3774 = g_standard(p_t, "strings", v3747, false);
return v3774;
}
function g_library(p_t) {
g_builtin(p_t, "concat", "Str", "Str:Str:");
g_builtin(p_t, "digits", "Str", "Int:");
g_builtin(p_t, "number", "Int", "Str:");
g_builtin(p_t, "integerLiteral", "Bool", "Str:");
g_builtin(p_t, "finiteLiteral", "Bool", "Str:Bool:");
g_builtin(p_t, "bytes", "Int", "Str:");
g_builtin(p_t, "byteAt", "Int", "Str:Int:");
g_builtin(p_t, "cut", "Str", "Str:Int:Int:");
g_builtin(p_t, "len", "Int", "Ints:");
g_builtin(p_t, "append", "Ints", "Ints:Int:");
g_builtin(p_t, "index", "Int", "Ints:Int:");
g_builtin(p_t, "dictionary", "Table", "");
g_builtin(p_t, "lookup", "Str", "Table:Str:");
g_builtin(p_t, "put", "Unit", "Table:Str:Str:");
g_builtin(p_t, "pushText", "Unit", "Table:Str:");
g_builtin(p_t, "finish", "Str", "Table:");
g_builtin(p_t, "asFloat", "F64", "Int:");
g_builtin(p_t, "decimalValue", "F64", "Str:");
g_builtin(p_t, "magnitude", "UInt", "Int:");
g_builtin(p_t, "scalarText", "Str", "Int:");
g_builtin(p_t, "compareText", "Int", "Str:Str:");
g_builtin(p_t, "hasKey", "Bool", "Table:Str:");
g_builtin(p_t, "fail", "Unit", "Str:");
let v3777 = rt_lookup(p_t, "web");
if (rt_eq(v3777, "yes")) {
g_builtin(p_t, "ui::title", "Unit", "Str:");
g_builtin(p_t, "ui::group", "Unit", "Str:");
g_builtin(p_t, "ui::heading", "Unit", "Str:");
g_builtin(p_t, "ui::text", "Unit", "Str:");
g_builtin(p_t, "ui::end", "Unit", "");
g_builtin(p_t, "ui::str", "Str", "Int:");
g_builtin(p_t, "ui::trim", "Str", "Str:");
g_builtin(p_t, "ui::join", "Str", "Str:Str:");
g_builtin(p_t, "ui::button", "Unit", "Str:Str:");
g_builtin(p_t, "ui::link", "Unit", "Str:Str:");
g_builtin(p_t, "ui::check", "Unit", "Str:Str:Bool:");
g_builtin(p_t, "ui::form", "Unit", "Str:Str:Str:");
g_builtin(p_t, "ui::get", "Str", "Str:Str:");
g_builtin(p_t, "ui::set", "Unit", "Str:Str:");
g_builtin(p_t, "ui::put", "Unit", "Str:Int:");
g_builtin(p_t, "ui::number", "Int", "Str:Int:");
g_builtin(p_t, "ui::fetch", "Unit", "Str:Str:");
g_builtin(p_t, "ui::path", "Str", "");
g_builtin(p_t, "ui::navigate", "Unit", "Str:");
}
else {
let v3780 = rt_hasKey(p_t, "freestanding");
if (v3780) {
g_builtin(p_t, "hostTLSListen", "Table", "Int:Str:Str:");
g_builtin(p_t, "hostRedisStart", "Table", "Int:Str:Str:Str:");
g_builtin(p_t, "hostRedisPoll", "Table", "Int:");
}
g_builtin(p_t, "hostRedis", "Table", "Int:Str:Str:Str:");
g_builtin(p_t, "hostParallel", "Ints", "Ints:IntFn:Int:");
g_builtin(p_t, "hostExchange", "Str", "Str:");
g_builtin(p_t, "hostListen", "Table", "Int:");
g_builtin(p_t, "hostPoll", "Table", "Int:");
g_builtin(p_t, "hostReply", "Str", "Int:Int:Str:Str:");
g_builtin(p_t, "hostStop", "Unit", "");
g_builtin(p_t, "hostChannel", "Str", "Str:Int:Int:Str:");
g_builtin(p_t, "hostDownload", "Table", "Str:Int:");
g_builtin(p_t, "hostReceive", "Ints", "Table:Int:Bool:");
g_builtin(p_t, "hostLaunch", "Table", "Str:Str:Str:Int:");
g_builtin(p_t, "hostJob", "Table", "Int:Int:");
g_builtin(p_t, "hostSleep", "Unit", "Int:");
g_builtin(p_t, "hostDatabase", "Table", "Str:Int:Str:Table:");
g_builtin(p_t, "hostStream", "Table", "Str:Int:Str:");
g_builtin(p_t, "hostChunk", "Ints", "Table:Int:Int:");
g_builtin(p_t, "hostSend", "Str", "Int:Ints:");
g_builtin(p_t, "hostRead", "Str", "Table:Str:Bool:");
g_builtin(p_t, "hostReadBytes", "Ints", "Table:Str:");
g_builtin(p_t, "hostWrite", "Str", "Str:Str:Bool:");
g_builtin(p_t, "hostWriteBytes", "Str", "Str:Ints:Bool:");
g_builtin(p_t, "hostEntries", "Str", "Table:Str:");
g_builtin(p_t, "hostKind", "Str", "Str:");
g_builtin(p_t, "hostMkdir", "Str", "Str:");
g_builtin(p_t, "hostEnter", "Str", "Str:");
g_builtin(p_t, "hostReal", "Str", "Str:");
g_builtin(p_t, "hostPageHash", "Str", "Str:");
g_builtin(p_t, "hostSha256", "Str", "Str:");
g_builtin(p_t, "hostReplace", "Str", "Str:Str:");
g_builtin(p_t, "hostRunTest", "Int", "Str:Str:");
g_builtin(p_t, "hostFetch", "Table", "Str:");
g_builtin(p_t, "hostReadSmall", "Str", "Str:");
g_builtin(p_t, "hostHttp", "Table", "Str:Str:Str:Int:");
g_builtin(p_t, "hostError", "Unit", "Str:");
g_builtin(p_t, "hostArgc", "Int", "");
g_builtin(p_t, "readText", "Str", "Str:");
g_builtin(p_t, "saveText", "Unit", "Str:Str:");
g_builtin(p_t, "saveBinary", "Unit", "Str:Ints:");
g_builtin(p_t, "saveHex", "Unit", "Str:Str:");
g_builtin(p_t, "independent", "Bool", "");
g_builtin(p_t, "runtimeFree", "Bool", "");
g_builtin(p_t, "machineTarget", "Str", "");
g_builtin(p_t, "runImage", "Unit", "Str:");
g_builtin(p_t, "argument", "Str", "Int:");
g_builtin(p_t, "resource", "Str", "Str:");
g_builtin(p_t, "linkNative", "Unit", "Str:Str:");
g_builtin(p_t, "executeJS", "Unit", "Str:");
}
}
function g_typeNameAvailable(p_t, p_name) {
let v3784 = g_key("struct", p_name);
let v3785 = rt_lookup(p_t, v3784);
let v3786 = !rt_eq(v3785, "");
if (!v3786) {
let v3787 = g_key("enum", p_name);
let v3788 = rt_lookup(p_t, v3787);
v3786 = !rt_eq(v3788, ""); }
let v3789 = v3786;
if (!v3789) {
let v3790 = g_key("module", p_name);
let v3791 = rt_lookup(p_t, v3790);
v3789 = !rt_eq(v3791, ""); }
if (v3789) {
g_error(p_t, "duplicate type name");
}
let v3793 = rt_eq(p_name, "Option");
if (!v3793) {
v3793 = rt_eq(p_name, "IntFn"); }
let v3794 = v3793;
if (!v3794) {
v3794 = rt_eq(p_name, "Some"); }
let v3795 = v3794;
if (!v3795) {
v3795 = rt_eq(p_name, "None"); }
let v3796 = v3795;
if (!v3796) {
let v3797 = rt_bytes(p_name);
let v3798 = (v3797>=4n);
if (v3798) {
let v3799 = rt_cut(p_name, 0n, 4n);
let v3800 = rt_eq(v3799, "Vec_");
if (!v3800) {
let v3801 = rt_cut(p_name, 0n, 4n);
v3800 = rt_eq(v3801, "Opt_"); }
v3798 = v3800; }
v3796 = v3798; }
if (v3796) {
g_error(p_t, "reserved type name");
}
let v3803 = rt_eq(p_name, "Task");
if (!v3803) {
let v3804 = g_isTask(p_name);
v3803 = v3804; }
let v3805 = v3803;
if (!v3805) {
v3805 = rt_eq(p_name, "Generic"); }
let v3806 = v3805;
if (!v3806) {
v3806 = rt_eq(p_name, "Result"); }
let v3807 = v3806;
if (!v3807) {
v3807 = rt_eq(p_name, "Ok"); }
let v3808 = v3807;
if (!v3808) {
v3808 = rt_eq(p_name, "Err"); }
let v3809 = v3808;
if (!v3809) {
let v3810 = rt_bytes(p_name);
let v3811 = (v3810>=4n);
if (v3811) {
let v3812 = rt_cut(p_name, 0n, 4n);
v3811 = rt_eq(v3812, "Res_"); }
v3809 = v3811; }
let v3813 = v3809;
if (!v3813) {
let v3814 = g_floating(p_name);
v3813 = v3814; }
let v3815 = v3813;
if (!v3815) {
v3815 = rt_eq(p_name, "Float"); }
let v3816 = v3815;
if (!v3816) {
let v3817 = g_scalarInt(p_name);
v3816 = v3817; }
let v3818 = v3816;
if (!v3818) {
v3818 = rt_eq(p_name, "Ints"); }
let v3819 = v3818;
if (!v3819) {
v3819 = rt_eq(p_name, "List"); }
let v3820 = v3819;
if (!v3820) {
v3820 = rt_eq(p_name, "Str"); }
let v3821 = v3820;
if (!v3821) {
v3821 = rt_eq(p_name, "Bool"); }
let v3822 = v3821;
if (!v3822) {
v3822 = rt_eq(p_name, "Table"); }
let v3823 = v3822;
if (!v3823) {
v3823 = rt_eq(p_name, "Text"); }
let v3824 = v3823;
if (!v3824) {
v3824 = rt_eq(p_name, "String"); }
let v3825 = v3824;
if (!v3825) {
v3825 = rt_eq(p_name, "Unit"); }
if (v3825) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v3829 = g_identifier(p_t);
let v3830 = v3829;
g_typeNameAvailable(p_t, v3830);
g_requireToken(p_t, "{");
let v3831 = 0n;
let v3832 = true;
while (true) {
let v3833 = v3832;
if (v3833) {
let v3834 = g_peek(p_t);
v3833 = !rt_eq(v3834, "}"); }
if (!(v3833)) break;
let v3836 = g_identifier(p_t);
let v3837 = g_cat(v3830, "::", v3836);
let v3838 = g_key("case", v3837);
let v3839 = v3838;
let v3840 = rt_hasKey(p_t, v3839);
if (v3840) {
g_error(p_t, "duplicate enum variant");
}
let v3842 = rt_digits(v3831);
rt_put(p_t, v3839, v3842);
let v3843 = rt_add(v3831, 1n);
v3831 = v3843;
let v3844 = g_accept(p_t, ",");
v3832 = v3844;
}
g_requireToken(p_t, "}");
if ((v3831==0n)) {
g_error(p_t, "empty enum");
}
let v3846 = g_key("enum", v3830);
let v3847 = rt_digits(v3831);
rt_put(p_t, v3846, v3847);
let v3848 = g_native(p_t);
if (v3848) {
let v3850 = g_typename(v3830);
let v3851 = g_cat("typedef Int ", v3850, ";");
g_declareType(p_t, v3851);
g_tracer(p_t, v3830, "");
}
}
function g_record(p_t) {
let v3854 = g_identifier(p_t);
let v3855 = v3854;
g_typeNameAvailable(p_t, v3855);
g_requireToken(p_t, "{");
let v3856 = "";
let v3857 = "";
let v3858 = "";
let v3859 = "";
let v3860 = "";
let v3861 = true;
let v3862 = 8n;
let v3863 = true;
while (true) {
let v3864 = v3863;
if (v3864) {
let v3865 = g_peek(p_t);
v3864 = !rt_eq(v3865, "}"); }
if (!(v3864)) break;
let v3867 = g_identifier(p_t);
let v3868 = v3867;
g_requireToken(p_t, ":");
let v3869 = g_kindOf(p_t);
let v3870 = v3869;
let v3871 = g_key("field", v3855);
let v3872 = g_key(v3871, v3868);
let v3873 = v3872;
let v3874 = rt_lookup(p_t, v3873);
if (!rt_eq(v3874, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v3873, v3870);
let v3876 = g_x64(p_t);
if (v3876) {
let v3878 = rt_concat("disp:", v3873);
let v3879 = rt_digits(v3862);
rt_put(p_t, v3878, v3879);
let v3880 = rt_add(v3862, 8n);
v3862 = v3880;
}
let v3881 = rt_lookup(p_t, "web");
if (rt_eq(v3881, "yes")) {
let v3883 = !rt_eq(v3870, "Bool");
if (v3883) {
v3883 = !rt_eq(v3870, "Int"); }
let v3884 = v3883;
if (v3884) {
v3884 = !rt_eq(v3870, "Str"); }
if (v3884) {
v3861 = false;
}
if (!rt_eq(v3860, "")) {
let v3887 = rt_concat(v3860, ",");
v3860 = v3887;
}
let v3888 = g_cat("[\"", v3868, "\",");
let v3889 = g_cat("\"", v3870, "\"]");
let v3890 = g_cat(v3860, v3888, v3889);
v3860 = v3890;
}
let v3891 = g_cat(v3856, v3870, ":");
v3856 = v3891;
let v3892 = rt_concat("m_", v3868);
let v3893 = g_declaration(p_t, v3870, v3892);
let v3894 = g_cat(v3857, v3893, "; ");
v3857 = v3894;
let v3895 = g_native(p_t);
if (v3895) {
let v3897 = rt_concat("m_", v3868);
let v3898 = g_traceField(v3870, v3897);
let v3899 = rt_concat(v3858, v3898);
v3858 = v3899;
}
if (!rt_eq(v3859, "")) {
let v3901 = rt_concat(v3859, ",");
v3859 = v3901;
}
let v3902 = g_cat(v3859, "m_", v3868);
v3859 = v3902;
let v3903 = g_accept(p_t, ",");
v3863 = v3903;
}
g_requireToken(p_t, "}");
if (rt_eq(v3856, "")) {
g_error(p_t, "record requires fields");
}
let v3905 = v3861;
if (v3905) {
v3905 = !rt_eq(v3860, ""); }
if (v3905) {
let v3907 = g_key("wire", v3855);
let v3908 = g_cat("[", v3860, "]");
rt_put(p_t, v3907, v3908);
}
g_registerFn(p_t, v3855, v3855, v3856);
let v3909 = g_key("struct", v3855);
rt_put(p_t, v3909, "yes");
let v3910 = g_native(p_t);
if (v3910) {
let v3912 = g_cat("typedef struct { ", v3857, "} R_");
let v3913 = g_cat(v3912, v3855, ";");
g_declareType(p_t, v3913);
g_tracer(p_t, v3855, v3858);
}
else {
let v3915 = g_cat("function g_", v3855, "(");
let v3916 = g_cat("){return {", v3859, "};}");
let v3917 = g_cat(v3915, v3859, v3916);
g_emit(p_t, v3917);
}
}
function g_signature(p_t, p_name) {
let v3920 = g_key("fn", p_name);
let v3921 = rt_lookup(p_t, v3920);
if (!rt_eq(v3921, "")) {
let v3923 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3923);
}
g_requireToken(p_t, "(");
let v3924 = "";
let v3925 = "";
let v3926 = 0n;
let v3927 = g_accept(p_t, ")");
if ((!v3927)) {
let v3929 = true;
while (true) {
if (!(v3929)) break;
let v3931 = g_identifier(p_t);
let v3932 = v3931;
let v3933 = g_key("parameter", p_name);
let v3934 = g_key(v3933, v3932);
let v3935 = v3934;
let v3936 = rt_lookup(p_t, v3935);
if (!rt_eq(v3936, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v3938 = g_kindOf(p_t);
let v3939 = v3938;
rt_put(p_t, v3935, v3939);
let v3940 = g_key("param", p_name);
let v3941 = rt_digits(v3926);
let v3942 = g_key(v3940, v3941);
rt_put(p_t, v3942, v3932);
let v3943 = rt_add(v3926, 1n);
v3926 = v3943;
let v3944 = g_cat(v3924, v3939, ":");
v3924 = v3944;
if (!rt_eq(v3925, "")) {
let v3946 = rt_concat(v3925, ", ");
v3925 = v3946;
}
let v3947 = g_native(p_t);
if (v3947) {
let v3949 = g_typename(v3939);
let v3950 = g_cat(v3925, v3949, " ");
v3925 = v3950;
}
let v3951 = g_cat(v3925, "p_", v3932);
v3925 = v3951;
let v3952 = g_accept(p_t, ",");
v3929 = v3952;
}
g_requireToken(p_t, ")");
}
let v3953 = "Unit";
let v3954 = g_accept(p_t, "->");
if (v3954) {
let v3956 = g_kindOf(p_t);
v3953 = v3956;
}
g_registerFn(p_t, p_name, v3953, v3924);
let v3957 = g_key("arity", p_name);
let v3958 = rt_digits(v3926);
rt_put(p_t, v3957, v3958);
let v3959 = "function";
let v3960 = g_native(p_t);
if (v3960) {
let v3962 = g_typename(v3953);
v3959 = v3962;
let v3963 = g_key("async", p_name);
let v3964 = rt_lookup(p_t, v3963);
if (!rt_eq(v3964, "")) {
v3959 = "Future";
}
if (rt_eq(v3925, "")) {
v3925 = "void";
}
}
let v3967 = g_key("symbol", p_name);
let v3968 = rt_lookup(p_t, v3967);
let v3969 = g_cat(v3959, " ", v3968);
let v3970 = rt_concat(v3925, ")");
let v3971 = g_cat(v3969, "(", v3970);
return v3971;
}
function g_sibling(p_file, p_name) {
let v3974 = rt_bytes(p_file);
let v3975 = v3974;
while (true) {
let v3976 = (v3975>0n);
if (v3976) {
let v3977 = rt_sub(v3975, 1n);
let v3978 = rt_byteAt(p_file, v3977);
v3976 = (v3978!=47n); }
let v3979 = v3976;
if (v3979) {
let v3980 = rt_sub(v3975, 1n);
let v3981 = rt_byteAt(p_file, v3980);
v3979 = (v3981!=92n); }
if (!(v3979)) break;
let v3983 = rt_sub(v3975, 1n);
v3975 = v3983;
}
let v3984 = rt_cut(p_file, 0n, v3975);
let v3985 = g_cat(v3984, p_name, ".gran");
return v3985;
}
function g_interfaceDecl(p_t) {
let v3988 = g_identifier(p_t);
let v3989 = v3988;
let v3990 = g_key("interface", v3989);
let v3991 = v3990;
let v3992 = rt_lookup(p_t, v3991);
if (!rt_eq(v3992, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v3994 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v3995 = g_accept(p_t, "}");
if (!((!v3995))) break;
g_requireToken(p_t, "fn");
let v3997 = g_identifier(p_t);
let v3998 = v3997;
let v3999 = g_key(v3991, v3998);
let v4000 = v3999;
let v4001 = g_signature(p_t, v4000);
let v4002 = g_key("param", v4000);
let v4003 = g_key(v4002, "0");
let v4004 = rt_lookup(p_t, v4003);
let v4005 = !rt_eq(v4004, "self");
if (!v4005) {
let v4006 = g_key("parameter", v4000);
let v4007 = g_key(v4006, "self");
let v4008 = rt_lookup(p_t, v4007);
v4005 = !rt_eq(v4008, "Generic"); }
if (v4005) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v4010 = rt_digits(v3994);
let v4011 = g_key(v3991, v4010);
rt_put(p_t, v4011, v3998);
let v4012 = rt_add(v3994, 1n);
v3994 = v4012;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v3994==0n)) {
g_error(p_t, "empty interface");
}
let v4014 = rt_digits(v3994);
rt_put(p_t, v3991, v4014);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v4020 = g_key("param", p_name);
let v4021 = rt_digits(p_i);
let v4022 = g_key(v4020, v4021);
let v4023 = rt_lookup(p_t, v4022);
let v4024 = v4023;
let v4025 = g_key("parameter", p_name);
let v4026 = g_key(v4025, v4024);
let v4027 = rt_lookup(p_t, v4026);
return v4027;
}
function g_implementation(p_t, p_file, p_index) {
let v4030 = g_identifier(p_t);
let v4031 = v4030;
let v4032 = g_key("interface", v4031);
let v4033 = v4032;
let v4034 = rt_lookup(p_t, v4033);
if (rt_eq(v4034, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v4036 = g_identifier(p_t);
let v4037 = v4036;
let v4038 = g_key("struct", v4037);
let v4039 = rt_lookup(p_t, v4038);
if (rt_eq(v4039, "")) {
g_error(p_t, "impl requires a record");
}
let v4041 = g_key("impl", v4031);
let v4042 = g_key(v4041, v4037);
let v4043 = v4042;
let v4044 = rt_lookup(p_t, v4043);
if (!rt_eq(v4044, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v4046 = rt_concat(v4037, "::");
let v4047 = v4046;
g_requireToken(p_t, "{");
let v4048 = g_scan(p_t, p_file, v4047, p_index, true);
let v4049 = v4048;
g_requireToken(p_t, "}");
let v4050 = rt_lookup(p_t, v4033);
let v4051 = rt_number(v4050);
let v4052 = v4051;
let v4053 = rt_sub(v4049, p_index);
if ((v4053!=v4052)) {
g_error(p_t, "wrong method count");
}
let v4055 = rt_dictionary();
let v4056 = v4055;
let v4057 = p_index;
while (true) {
if (!((v4057<v4049))) break;
let v4059 = rt_digits(v4057);
let v4060 = g_key("function", v4059);
let v4061 = rt_lookup(p_t, v4060);
let v4062 = v4061;
rt_put(v4056, v4062, "yes");
let v4063 = rt_add(v4057, 1n);
v4057 = v4063;
}
let v4064 = 0n;
while (true) {
if (!((v4064<v4052))) break;
let v4066 = rt_digits(v4064);
let v4067 = g_key(v4033, v4066);
let v4068 = rt_lookup(p_t, v4067);
let v4069 = v4068;
let v4070 = g_key(v4033, v4069);
let v4071 = v4070;
let v4072 = rt_concat(v4047, v4069);
let v4073 = v4072;
let v4074 = rt_lookup(v4056, v4073);
if (rt_eq(v4074, "")) {
let v4076 = rt_concat("missing interface method ", v4073);
g_error(p_t, v4076);
}
let v4077 = g_key("generic", v4073);
let v4078 = rt_lookup(p_t, v4077);
if (!rt_eq(v4078, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v4080 = g_key("arity", v4071);
let v4081 = rt_lookup(p_t, v4080);
let v4082 = v4081;
let v4083 = g_key("arity", v4073);
let v4084 = rt_lookup(p_t, v4083);
if (!rt_eq(v4084, v4082)) {
let v4086 = rt_concat("wrong parameter count for ", v4073);
g_error(p_t, v4086);
}
let v4087 = 0n;
while (true) {
let v4088 = rt_number(v4082);
if (!((v4087<v4088))) break;
let v4090 = g_parameterKind(p_t, v4071, v4087);
let v4091 = g_concreteSelf(v4090, v4037);
let v4092 = g_parameterKind(p_t, v4073, v4087);
g_same(p_t, v4091, v4092);
let v4093 = rt_add(v4087, 1n);
v4087 = v4093;
}
let v4094 = g_key("fn", v4071);
let v4095 = rt_lookup(p_t, v4094);
let v4096 = g_concreteSelf(v4095, v4037);
let v4097 = g_key("fn", v4073);
let v4098 = rt_lookup(p_t, v4097);
g_same(p_t, v4096, v4098);
let v4099 = rt_add(v4064, 1n);
v4064 = v4099;
}
rt_put(p_t, v4043, "yes");
return v4049;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v4102 = p_index;
while (true) {
let v4103 = g_peek(p_t);
let v4104 = !rt_eq(v4103, "");
if (v4104) {
let v4105 = p_inlineBody;
if (v4105) {
let v4106 = g_peek(p_t);
v4105 = rt_eq(v4106, "}"); }
v4104 = (!v4105); }
if (!(v4104)) break;
let v4108 = rt_eq(p_space, "");
if (v4108) {
let v4109 = g_accept(p_t, "interface");
v4108 = v4109; }
if (v4108) {
g_interfaceDecl(p_t);
}
else {
let v4111 = rt_eq(p_space, "");
if (v4111) {
let v4112 = g_accept(p_t, "impl");
v4111 = v4112; }
if (v4111) {
let v4114 = g_implementation(p_t, p_file, v4102);
v4102 = v4114;
}
else {
let v4115 = g_accept(p_t, "mod");
if (v4115) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v4118 = g_identifier(p_t);
let v4119 = v4118;
let v4120 = g_key("module", v4119);
let v4121 = rt_lookup(p_t, v4120);
if (!rt_eq(v4121, "")) {
g_error(p_t, "duplicate module");
}
let v4123 = g_key("module", v4119);
rt_put(p_t, v4123, "yes");
let v4124 = rt_concat(v4119, "::");
let v4125 = v4124;
let v4126 = g_accept(p_t, ";");
if (v4126) {
let v4128 = rt_lookup(p_t, "pos");
let v4129 = v4128;
let v4130 = g_sibling(p_file, v4119);
let v4131 = v4130;
let v4132 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v4132)) {
let v4134 = rt_concat(v4119, ".gran");
v4131 = v4134;
}
let v4135 = g_key("dependency", v4119);
let v4136 = rt_hasKey(p_t, v4135);
if (v4136) {
let v4138 = g_key("dependencyFile", v4119);
let v4139 = rt_lookup(p_t, v4138);
v4131 = v4139;
let v4140 = g_key("dependency", v4119);
let v4141 = rt_lookup(p_t, v4140);
g_lex(p_t, v4131, v4141);
}
else {
if (rt_eq(p_file, v4131)) {
g_error(p_t, "cannot import current file");
}
let v4144 = rt_hasKey(p_t, "compilerSources");
if (v4144) {
let v4146 = g_kit(p_t, v4131);
g_lex(p_t, v4131, v4146);
}
else {
let v4148 = rt_readText(v4131);
g_lex(p_t, v4131, v4148);
}
}
let v4149 = g_scan(p_t, v4131, v4125, v4102, false);
v4102 = v4149;
rt_put(p_t, "pos", v4129);
}
else {
g_requireToken(p_t, "{");
let v4151 = g_scan(p_t, p_file, v4125, v4102, true);
v4102 = v4151;
g_requireToken(p_t, "}");
}
}
else {
let v4152 = rt_eq(p_space, "");
if (v4152) {
let v4153 = g_accept(p_t, "enum");
v4152 = v4153; }
if (v4152) {
g_enumeration(p_t);
}
else {
let v4155 = g_accept(p_t, "struct");
if (v4155) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v4159 = g_accept(p_t, "async");
let v4160 = v4159;
g_requireToken(p_t, "fn");
let v4161 = g_identifier(p_t);
let v4162 = rt_concat(p_space, v4161);
let v4163 = v4162;
if (v4160) {
let v4165 = rt_lookup(p_t, "web");
if (rt_eq(v4165, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v4167 = g_key("async", v4163);
rt_put(p_t, v4167, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v4168 = rt_eq(v4163, "Some");
if (!v4168) {
v4168 = rt_eq(v4163, "None"); }
let v4169 = v4168;
if (!v4169) {
v4169 = rt_eq(v4163, "print"); }
let v4170 = v4169;
if (!v4170) {
v4170 = rt_eq(v4163, "Ok"); }
let v4171 = v4170;
if (!v4171) {
v4171 = rt_eq(v4163, "Err"); }
if (v4171) {
g_error(p_t, "reserved function name");
}
let v4173 = rt_digits(v4102);
let v4174 = rt_concat("module_fn_", v4173);
let v4175 = v4174;
if (rt_eq(p_space, "")) {
let v4177 = rt_concat("g_", v4163);
v4175 = v4177;
}
let v4178 = g_key("symbol", v4163);
rt_put(p_t, v4178, v4175);
let v4179 = g_key("space", v4163);
rt_put(p_t, v4179, p_space);
let v4180 = g_accept(p_t, "<");
let v4181 = v4180;
if (v4181) {
let v4183 = g_identifier(p_t);
let v4184 = v4183;
rt_put(p_t, "typeVar", v4184);
rt_put(p_t, "concrete", "Generic");
let v4185 = g_key("generic", v4163);
rt_put(p_t, v4185, v4184);
let v4186 = g_accept(p_t, ":");
if (v4186) {
let v4188 = g_identifier(p_t);
let v4189 = v4188;
let v4190 = g_key("interface", v4189);
let v4191 = rt_lookup(p_t, v4190);
if (rt_eq(v4191, "")) {
g_error(p_t, "unknown interface bound");
}
let v4193 = g_key("constraint", v4163);
rt_put(p_t, v4193, v4189);
}
g_requireToken(p_t, ">");
let v4194 = g_key("template", v4163);
let v4195 = rt_lookup(p_t, "pos");
rt_put(p_t, v4194, v4195);
}
let v4196 = g_signature(p_t, v4163);
let v4197 = v4196;
rt_put(p_t, "typeVar", "");
if (v4181) {
let v4199 = g_key("param", v4163);
let v4200 = g_key(v4199, "0");
let v4201 = rt_lookup(p_t, v4200);
let v4202 = v4201;
let v4203 = g_key("parameter", v4163);
let v4204 = g_key(v4203, v4202);
let v4205 = rt_lookup(p_t, v4204);
if (!rt_eq(v4205, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v4207 = rt_digits(v4102);
let v4208 = g_key("function", v4207);
rt_put(p_t, v4208, v4163);
let v4209 = g_key("header", v4163);
rt_put(p_t, v4209, v4197);
let v4210 = g_key("body", v4163);
let v4211 = rt_lookup(p_t, "pos");
rt_put(p_t, v4210, v4211);
let v4212 = g_native(p_t);
let v4213 = v4212;
if (v4213) {
v4213 = (!v4181); }
if (v4213) {
let v4215 = rt_lookup(p_t, "prototypes");
let v4216 = g_cat(v4215, v4197, ";\n");
rt_put(p_t, "prototypes", v4216);
}
let v4217 = rt_add(v4102, 1n);
v4102 = v4217;
g_requireToken(p_t, "{");
let v4218 = 1n;
while (true) {
if (!((v4218>0n))) break;
let v4220 = g_take(p_t);
let v4221 = v4220;
if (rt_eq(v4221, "{")) {
let v4223 = rt_add(v4218, 1n);
v4218 = v4223;
}
if (rt_eq(v4221, "}")) {
let v4225 = rt_sub(v4218, 1n);
v4218 = v4225;
}
}
}
}
}
}
}
}
return v4102;
}
function g_fresh(p_t) {
let v4228 = rt_lookup(p_t, "counter");
let v4229 = rt_number(v4228);
let v4230 = rt_add(v4229, 1n);
let v4231 = rt_digits(v4230);
let v4232 = v4231;
rt_put(p_t, "counter", v4232);
let v4233 = rt_concat("v", v4232);
return v4233;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v4236 = rt_lookup(p_t, "scope");
let v4237 = g_key(v4236, p_name);
let v4238 = v4237;
let v4239 = rt_lookup(p_t, v4238);
if (!rt_eq(v4239, "")) {
let v4241 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v4241);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v4238, p_code);
let v4243 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v4243, "")) {
let v4245 = rt_lookup(p_t, "scope");
let v4246 = g_key("visible", v4245);
let v4247 = v4246;
let v4248 = rt_lookup(p_t, v4247);
let v4249 = g_cat("[\"", p_name, "\"]:");
let v4250 = rt_concat(p_code, ",");
let v4251 = g_cat(v4248, v4249, v4250);
rt_put(p_t, v4247, v4251);
}
let v4252 = g_key("kind", p_code);
rt_put(p_t, v4252, p_k);
if (p_mutable) {
let v4254 = g_key("mut", p_code);
rt_put(p_t, v4254, "yes");
}
else {
let v4256 = g_key("mut", p_code);
rt_put(p_t, v4256, "");
}
}
function g_findBinding(p_t, p_name) {
let v4259 = rt_lookup(p_t, "scope");
let v4260 = v4259;
while (true) {
if (!(!rt_eq(v4260, ""))) break;
let v4262 = g_key(v4260, p_name);
let v4263 = rt_lookup(p_t, v4262);
let v4264 = v4263;
if (!rt_eq(v4264, "")) {
return v4264;
}
let v4266 = g_key("parent", v4260);
let v4267 = rt_lookup(p_t, v4266);
v4260 = v4267;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v4270 = g_findBinding(p_t, p_name);
let v4271 = v4270;
if (rt_eq(v4271, "")) {
let v4273 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v4273);
}
let v4274 = g_key("kind", v4271);
let v4275 = rt_lookup(p_t, v4274);
let v4276 = v4275;
let v4277 = g_x64(p_t);
let v4278 = v4277;
if (v4278) {
v4278 = rt_eq(v4271, "arg"); }
if (v4278) {
let v4280 = g_Expr("Int", "-16(%rbp)");
return v4280;
}
let v4281 = rt_lookup(p_t, "lambda");
let v4282 = !rt_eq(v4281, "");
if (v4282) {
v4282 = !rt_eq(v4271, "arg"); }
if (v4282) {
g_same(p_t, "Int", v4276);
let v4284 = rt_lookup(p_t, "captureCount");
let v4285 = v4284;
let v4286 = g_x64(p_t);
if (v4286) {
let v4288 = rt_lookup(p_t, "captures");
let v4289 = v4288;
if (!rt_eq(v4289, "")) {
let v4291 = rt_concat(v4289, ", ");
v4289 = v4291;
}
let v4292 = rt_concat(v4289, v4271);
rt_put(p_t, "captures", v4292);
let v4293 = rt_number(v4285);
let v4294 = rt_add(v4293, 1n);
let v4295 = rt_digits(v4294);
rt_put(p_t, "captureCount", v4295);
let v4296 = module_fn_29(p_t, "Int", v4285);
let v4297 = v4296;
let v4298 = rt_concat("-24(%rbp), ", v4297.m_code);
let v4299 = module_fn_41(p_t, "Int", "gran_index", v4298);
return v4299;
}
let v4300 = rt_lookup(p_t, "captures");
let v4301 = g_cat(v4300, ",", v4271);
rt_put(p_t, "captures", v4301);
let v4302 = rt_number(v4285);
let v4303 = rt_add(v4302, 1n);
let v4304 = rt_digits(v4303);
rt_put(p_t, "captureCount", v4304);
let v4305 = g_cat("env[", v4285, "]");
let v4306 = g_Expr(v4276, v4305);
return v4306;
}
let v4307 = g_Expr(v4276, v4271);
return v4307;
}
function g_storeTemp(p_t, p_k, p_code) {
let v4310 = g_x64(p_t);
if (v4310) {
g_error(p_t, "unsupported x64 expression");
}
let v4312 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4312, "")) {
let v4314 = g_Expr(p_k, p_code);
return v4314;
}
if (rt_eq(p_k, "Unit")) {
let v4316 = rt_concat(p_code, ";");
g_emit(p_t, v4316);
let v4317 = g_Expr("Unit", "");
return v4317;
}
let v4318 = g_fresh(p_t);
let v4319 = g_localSlot(p_t, p_k, v4318);
let v4320 = v4319;
let v4321 = g_declaration(p_t, p_k, v4320);
let v4322 = rt_concat(p_code, ";");
let v4323 = g_cat(v4321, " = ", v4322);
g_emit(p_t, v4323);
g_root(p_t, p_k, v4320);
let v4324 = g_Expr(p_k, v4320);
return v4324;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v4327 = g_native(p_t);
if (v4327) {
let v4329 = g_typename(p_k);
let v4330 = g_cat("(", v4329, "){");
let v4331 = v4330;
if (p_ok) {
let v4333 = rt_concat(v4331, ".ok=true,.val=");
let v4334 = g_cat(v4333, p_value, "}");
return v4334;
}
let v4335 = rt_concat(v4331, ".ok=false,.err=");
let v4336 = g_cat(v4335, p_value, "}");
return v4336;
}
if (p_ok) {
let v4338 = g_cat("({ok:true,val:", p_value, "})");
return v4338;
}
let v4339 = g_cat("({ok:false,err:", p_value, "})");
return v4339;
}
function g_specialize(p_t, p_name, p_k) {
let v4342 = g_key("generic", p_name);
let v4343 = rt_lookup(p_t, v4342);
let v4344 = v4343;
if (rt_eq(v4344, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v4347 = g_key("constraint", p_name);
let v4348 = rt_lookup(p_t, v4347);
let v4349 = v4348;
let v4350 = !rt_eq(v4349, "");
if (v4350) {
let v4351 = g_key("impl", v4349);
let v4352 = g_key(v4351, p_k);
let v4353 = rt_lookup(p_t, v4352);
v4350 = rt_eq(v4353, ""); }
if (v4350) {
let v4355 = g_cat(p_k, " does not implement ", v4349);
g_error(p_t, v4355);
}
let v4356 = g_key(p_name, p_k);
let v4357 = v4356;
let v4358 = g_key("fn", v4357);
let v4359 = rt_lookup(p_t, v4358);
if (!rt_eq(v4359, "")) {
return v4357;
}
let v4361 = rt_lookup(p_t, "count");
let v4362 = v4361;
let v4363 = rt_lookup(p_t, "pos");
let v4364 = v4363;
let v4365 = rt_lookup(p_t, "typeVar");
let v4366 = v4365;
let v4367 = rt_lookup(p_t, "concrete");
let v4368 = v4367;
rt_put(p_t, "typeVar", v4344);
rt_put(p_t, "concrete", p_k);
let v4369 = g_key("template", p_name);
let v4370 = rt_lookup(p_t, v4369);
rt_put(p_t, "pos", v4370);
let v4371 = g_key("symbol", v4357);
let v4372 = rt_concat("instance_", v4362);
rt_put(p_t, v4371, v4372);
let v4373 = g_key("async", v4357);
let v4374 = g_key("async", p_name);
let v4375 = rt_lookup(p_t, v4374);
rt_put(p_t, v4373, v4375);
let v4376 = g_signature(p_t, v4357);
let v4377 = v4376;
let v4378 = g_key("function", v4362);
rt_put(p_t, v4378, v4357);
let v4379 = g_key("header", v4357);
rt_put(p_t, v4379, v4377);
let v4380 = g_key("body", v4357);
let v4381 = rt_lookup(p_t, "pos");
rt_put(p_t, v4380, v4381);
let v4382 = g_key("space", v4357);
let v4383 = g_key("space", p_name);
let v4384 = rt_lookup(p_t, v4383);
rt_put(p_t, v4382, v4384);
let v4385 = g_key("substitution", v4357);
rt_put(p_t, v4385, v4344);
let v4386 = g_key("actual", v4357);
rt_put(p_t, v4386, p_k);
let v4387 = rt_number(v4362);
let v4388 = rt_add(v4387, 1n);
let v4389 = rt_digits(v4388);
rt_put(p_t, "count", v4389);
let v4390 = g_native(p_t);
if (v4390) {
let v4392 = rt_lookup(p_t, "prototypes");
let v4393 = g_cat(v4392, v4377, ";\n");
rt_put(p_t, "prototypes", v4393);
}
rt_put(p_t, "typeVar", v4366);
rt_put(p_t, "concrete", v4368);
rt_put(p_t, "pos", v4364);
return v4357;
}
function g_showTypes(p_types) {
let v4396 = rt_dictionary();
let v4397 = v4396;
let v4398 = 0n;
let v4399 = 0n;
while (true) {
let v4400 = rt_bytes(p_types);
if (!((v4399<v4400))) break;
let v4402 = rt_byteAt(p_types, v4399);
if ((v4402==58n)) {
if ((v4398!=0n)) {
rt_pushText(v4397, ", ");
}
let v4405 = rt_cut(p_types, v4398, v4399);
rt_pushText(v4397, v4405);
let v4406 = rt_add(v4399, 1n);
v4398 = v4406;
}
let v4407 = rt_add(v4399, 1n);
v4399 = v4407;
}
let v4408 = rt_finish(v4397);
let v4409 = g_cat("(", v4408, ")");
return v4409;
}
function g_arithmeticBody(p_t, p_name, p_param) {
let v4412 = g_key("body", p_name);
let v4413 = rt_lookup(p_t, v4412);
let v4414 = v4413;
let v4415 = rt_eq(v4414, "");
if (!v4415) {
v4415 = rt_eq(p_param, ""); }
if (v4415) {
return false;
}
let v4417 = rt_number(v4414);
let v4418 = rt_add(v4417, 1n);
let v4419 = v4418;
let v4420 = rt_digits(v4419);
let v4421 = rt_lookup(p_t, v4420);
if (!rt_eq(v4421, "return")) {
return false;
}
let v4423 = rt_add(v4419, 1n);
let v4424 = v4423;
while (true) {
let v4425 = rt_add(v4419, 14n);
if (!((v4424<v4425))) break;
let v4427 = rt_digits(v4424);
let v4428 = rt_lookup(p_t, v4427);
let v4429 = v4428;
if (rt_eq(v4429, ";")) {
let v4431 = rt_add(v4424, 1n);
let v4432 = rt_digits(v4431);
let v4433 = rt_lookup(p_t, v4432);
return rt_eq(v4433, "}");
}
let v4434 = !rt_eq(v4429, p_param);
if (v4434) {
v4434 = !rt_eq(v4429, "+"); }
let v4435 = v4434;
if (v4435) {
v4435 = !rt_eq(v4429, "-"); }
let v4436 = v4435;
if (v4436) {
v4436 = !rt_eq(v4429, "*"); }
let v4437 = v4436;
if (v4437) {
v4437 = !rt_eq(v4429, "/"); }
let v4438 = v4437;
if (v4438) {
v4438 = !rt_eq(v4429, "%"); }
if (v4438) {
let v4440 = rt_bytes(v4429);
if ((v4440==0n)) {
return false;
}
let v4442 = 0n;
while (true) {
let v4443 = rt_bytes(v4429);
if (!((v4442<v4443))) break;
let v4445 = rt_byteAt(v4429, v4442);
let v4446 = (v4445<48n);
if (!v4446) {
let v4447 = rt_byteAt(v4429, v4442);
v4446 = (v4447>57n); }
if (v4446) {
return false;
}
let v4449 = rt_add(v4442, 1n);
v4442 = v4449;
}
}
let v4450 = rt_add(v4424, 1n);
v4424 = v4450;
}
return false;
}
function g_inlineArithmetic(p_t, p_name, p_param, p_value) {
let v4453 = rt_lookup(p_t, "pos");
let v4454 = v4453;
let v4455 = rt_lookup(p_t, "scope");
let v4456 = v4455;
let v4457 = g_key("mut", p_value);
let v4458 = rt_lookup(p_t, v4457);
let v4459 = v4458;
let v4460 = g_fresh(p_t);
rt_put(p_t, "scope", v4460);
g_bind(p_t, p_param, "Int", p_value, false);
let v4461 = g_key("body", p_name);
let v4462 = rt_lookup(p_t, v4461);
let v4463 = rt_number(v4462);
let v4464 = rt_add(v4463, 2n);
let v4465 = rt_digits(v4464);
rt_put(p_t, "pos", v4465);
let v4466 = g_expression(p_t, 1n);
let v4467 = v4466;
rt_put(p_t, "pos", v4454);
rt_put(p_t, "scope", v4456);
let v4468 = g_key("mut", p_value);
rt_put(p_t, v4468, v4459);
return v4467;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v4471 = "";
let v4472 = "";
let v4473 = p_receiver.m_kind;
if (!rt_eq(v4473, "")) {
let v4475 = rt_concat(v4473, ":");
v4471 = v4475;
v4472 = p_receiver.m_code;
}
let v4476 = "";
let v4477 = g_accept(p_t, ")");
if ((!v4477)) {
let v4479 = true;
while (true) {
if (!(v4479)) break;
let v4481 = g_expression(p_t, 1n);
let v4482 = v4481;
if (!rt_eq(v4473, "")) {
v4476 = v4482.m_code;
}
if (rt_eq(v4482.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v4473, "")) {
v4473 = v4482.m_kind;
}
if (!rt_eq(v4472, "")) {
let v4487 = rt_concat(v4472, ", ");
v4472 = v4487;
}
let v4488 = rt_concat(v4472, v4482.m_code);
v4472 = v4488;
let v4489 = g_cat(v4471, v4482.m_kind, ":");
v4471 = v4489;
let v4490 = g_accept(p_t, ",");
v4479 = v4490;
}
g_requireToken(p_t, ")");
}
let v4491 = g_parsingTemplate(p_t);
if (v4491) {
let v4493 = g_Expr("Generic", "");
return v4493;
}
let v4494 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4494, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v4496 = g_findBinding(p_t, p_original);
let v4497 = v4496;
let v4498 = !rt_eq(v4497, "");
if (v4498) {
let v4499 = g_key("kind", v4497);
let v4500 = rt_lookup(p_t, v4499);
v4498 = rt_eq(v4500, "IntFn"); }
if (v4498) {
g_same(p_t, "Int:", v4471);
let v4502 = g_x64(p_t);
if (v4502) {
let v4504 = g_cat(v4497, ", ", v4472);
let v4505 = module_fn_41(p_t, "Int", "gran_apply", v4504);
return v4505;
}
let v4506 = g_cat("rt_apply(", v4497, ", ");
let v4507 = g_cat(v4506, v4472, ")");
let v4508 = g_storeTemp(p_t, "Int", v4507);
return v4508;
}
if (rt_eq(p_original, "Some")) {
let v4510 = rt_eq(v4473, "");
if (!v4510) {
let v4511 = rt_concat(v4473, ":");
v4510 = !rt_eq(v4471, v4511); }
if (v4510) {
g_error(p_t, "Some expects one value");
}
let v4513 = g_optionKind(p_t, v4473);
let v4514 = v4513;
let v4515 = g_x64(p_t);
if (v4515) {
let v4517 = module_fn_46(p_t, v4514, v4473, v4472, true);
return v4517;
}
let v4518 = g_variant(p_t, v4514, true, v4472);
let v4519 = g_storeTemp(p_t, v4514, v4518);
return v4519;
}
let v4520 = rt_lookup(p_t, "web");
let v4521 = rt_eq(v4520, "yes");
if (v4521) {
let v4522 = rt_eq(p_original, "ui::decode");
if (!v4522) {
v4522 = rt_eq(p_original, "ui::post"); }
let v4523 = v4522;
if (!v4523) {
v4523 = rt_eq(p_original, "ui::int"); }
v4521 = v4523; }
if (v4521) {
let v4525 = rt_concat("Res_", v4473);
let v4526 = v4525;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v4471);
rt_put(p_t, "payload:Res_Int", "Int");
let v4528 = g_cat("rt_wireInt(", v4472, ")");
let v4529 = g_storeTemp(p_t, "Res_Int", v4528);
return v4529;
}
let v4530 = g_key("wire", v4473);
let v4531 = rt_lookup(p_t, v4530);
let v4532 = v4531;
if (rt_eq(v4532, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v4534 = g_cat(v4532, ", ", v4472);
let v4535 = v4534;
if (rt_eq(p_original, "ui::post")) {
let v4537 = rt_concat(v4473, ":Str:Str:");
g_same(p_t, v4537, v4471);
let v4538 = g_cat("rt_wirePost(", v4535, ")");
let v4539 = g_storeTemp(p_t, "Unit", v4538);
return v4539;
}
let v4540 = rt_concat(v4473, ":Str:");
g_same(p_t, v4540, v4471);
let v4541 = g_key("payload", v4526);
rt_put(p_t, v4541, v4473);
let v4542 = g_cat("rt_wireDecode(", v4535, ")");
let v4543 = g_storeTemp(p_t, v4526, v4542);
return v4543;
}
let v4544 = g_key("element", v4473);
let v4545 = rt_lookup(p_t, v4544);
let v4546 = v4545;
let v4547 = !rt_eq(v4546, "");
if (v4547) {
let v4548 = rt_eq(p_original, "len");
if (!v4548) {
v4548 = rt_eq(p_original, "append"); }
let v4549 = v4548;
if (!v4549) {
v4549 = rt_eq(p_original, "index"); }
v4547 = v4549; }
if (v4547) {
if (rt_eq(p_original, "len")) {
let v4552 = rt_concat(v4473, ":");
g_same(p_t, v4552, v4471);
let v4553 = g_x64(p_t);
if (v4553) {
let v4555 = module_fn_41(p_t, "Int", "gran_len", v4472);
return v4555;
}
let v4556 = g_native(p_t);
if (v4556) {
let v4558 = rt_concat(v4472, ".size");
let v4559 = g_Expr("Int", v4558);
return v4559;
}
let v4560 = g_cat("rt_len(", v4472, ")");
let v4561 = g_storeTemp(p_t, "Int", v4560);
return v4561;
}
if (rt_eq(p_original, "index")) {
let v4563 = rt_concat(v4473, ":Int:");
g_same(p_t, v4563, v4471);
let v4564 = g_x64(p_t);
if (v4564) {
let v4566 = module_fn_41(p_t, v4546, "gran_index", v4472);
return v4566;
}
let v4567 = g_vectorIndex(p_t, v4546, v4472);
return v4567;
}
let v4568 = rt_concat(v4546, ":");
let v4569 = g_cat(v4473, ":", v4568);
g_same(p_t, v4569, v4471);
let v4570 = g_x64(p_t);
if (v4570) {
let v4572 = module_fn_41(p_t, v4473, "gran_append", v4472);
return v4572;
}
let v4573 = g_native(p_t);
if ((!v4573)) {
let v4575 = g_cat("rt_append(", v4472, ")");
let v4576 = g_storeTemp(p_t, v4473, v4575);
return v4576;
}
let v4577 = rt_bytes(v4472);
let v4578 = rt_bytes(v4476);
let v4579 = rt_sub(v4577, v4578);
let v4580 = rt_sub(v4579, 2n);
let v4581 = rt_cut(v4472, 0n, v4580);
let v4582 = v4581;
let v4583 = g_typename(v4546);
let v4584 = g_cat("(", v4583, "[]){");
let v4585 = v4584;
let v4586 = g_cat("rt_extend(", v4582, ", ");
let v4587 = rt_concat(v4476, "})");
let v4588 = g_cat(v4586, v4585, v4587);
let v4589 = g_storeTemp(p_t, v4473, v4588);
return v4589;
}
let v4590 = g_specialize(p_t, p_original, v4473);
let v4591 = v4590;
let v4592 = rt_eq(v4591, "Ok");
if (!v4592) {
v4592 = rt_eq(v4591, "Err"); }
if (v4592) {
let v4594 = rt_lookup(p_t, "return");
let v4595 = v4594;
let v4596 = g_key("payload", v4595);
let v4597 = rt_lookup(p_t, v4596);
let v4598 = v4597;
if (rt_eq(v4598, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v4591, "Ok")) {
let v4601 = rt_concat(v4598, ":");
g_same(p_t, v4601, v4471);
}
else {
g_same(p_t, "Str:", v4471);
}
let v4603 = g_x64(p_t);
if (v4603) {
let v4605 = module_fn_46(p_t, v4595, v4473, v4472, rt_eq(v4591, "Ok"));
return v4605;
}
let v4606 = g_variant(p_t, v4595, rt_eq(v4591, "Ok"), v4472);
let v4607 = g_storeTemp(p_t, v4595, v4606);
return v4607;
}
if (rt_eq(v4591, "print")) {
let v4609 = !rt_eq(v4471, "F32:");
if (v4609) {
v4609 = !rt_eq(v4471, "F64:"); }
let v4610 = v4609;
if (v4610) {
v4610 = !rt_eq(v4471, "Int:"); }
let v4611 = v4610;
if (v4611) {
v4611 = !rt_eq(v4471, "UInt:"); }
let v4612 = v4611;
if (v4612) {
v4612 = !rt_eq(v4471, "Byte:"); }
let v4613 = v4612;
if (v4613) {
v4613 = !rt_eq(v4471, "Str:"); }
let v4614 = v4613;
if (v4614) {
v4614 = !rt_eq(v4471, "Bool:"); }
if (v4614) {
g_error(p_t, "print expects one scalar");
}
let v4616 = "rt_printStr";
if (rt_eq(v4471, "Int:")) {
v4616 = "rt_printInt";
}
let v4618 = rt_eq(v4471, "UInt:");
if (!v4618) {
v4618 = rt_eq(v4471, "Byte:"); }
if (v4618) {
v4616 = "rt_printUInt";
}
if (rt_eq(v4471, "Bool:")) {
v4616 = "rt_printBool";
}
if (rt_eq(v4471, "F32:")) {
v4616 = "rt_printF32";
}
if (rt_eq(v4471, "F64:")) {
v4616 = "rt_printF64";
}
let v4623 = g_x64(p_t);
if (v4623) {
let v4625 = rt_bytes(v4616);
let v4626 = rt_cut(v4616, 3n, v4625);
let v4627 = rt_concat("gran_", v4626);
let v4628 = module_fn_41(p_t, "Unit", v4627, v4472);
return v4628;
}
let v4629 = rt_concat(v4472, ")");
let v4630 = g_cat(v4616, "(", v4629);
let v4631 = g_storeTemp(p_t, "Unit", v4630);
return v4631;
}
let v4632 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v4632, "")) {
let v4634 = rt_eq(v4591, "tasks::sleep");
if (!v4634) {
v4634 = rt_eq(v4591, "tasks::yield_now"); }
if (v4634) {
let v4636 = "rt_taskYield";
if (rt_eq(v4591, "tasks::sleep")) {
g_same(p_t, "Int:", v4471);
v4636 = "rt_taskSleep";
}
else {
g_same(p_t, "", v4471);
}
let v4639 = g_x64(p_t);
if (v4639) {
let v4641 = g_taskKind(p_t, "Unit");
let v4642 = rt_bytes(v4636);
let v4643 = rt_cut(v4636, 3n, v4642);
let v4644 = rt_concat("gran_", v4643);
let v4645 = module_fn_41(p_t, v4641, v4644, v4472);
return v4645;
}
let v4646 = g_taskKind(p_t, "Unit");
let v4647 = rt_concat(v4472, ")");
let v4648 = g_cat(v4636, "(", v4647);
let v4649 = g_storeTemp(p_t, v4646, v4648);
return v4649;
}
let v4650 = rt_eq(v4591, "tasks::cancel");
if (!v4650) {
v4650 = rt_eq(v4591, "tasks::cancelled"); }
if (v4650) {
g_same(p_t, "Task_Unit:", v4471);
let v4652 = g_x64(p_t);
if (v4652) {
if (rt_eq(v4591, "tasks::cancel")) {
let v4655 = module_fn_41(p_t, "Bool", "gran_taskCancel", v4472);
return v4655;
}
let v4656 = module_fn_41(p_t, "Bool", "gran_taskCancelled", v4472);
return v4656;
}
if (rt_eq(v4591, "tasks::cancel")) {
let v4658 = g_cat("rt_taskCancel(", v4472, ")");
let v4659 = g_storeTemp(p_t, "Bool", v4658);
return v4659;
}
let v4660 = g_cat("rt_taskCancelled(", v4472, ")");
let v4661 = g_storeTemp(p_t, "Bool", v4660);
return v4661;
}
if (rt_eq(v4591, "tasks::ready")) {
let v4663 = g_isTask(v4473);
let v4664 = (!v4663);
if (!v4664) {
let v4665 = rt_concat(v4473, ":");
v4664 = !rt_eq(v4471, v4665); }
if (v4664) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v4667 = g_x64(p_t);
if (v4667) {
let v4669 = module_fn_41(p_t, "Bool", "gran_taskReady", v4472);
return v4669;
}
let v4670 = g_cat("rt_taskReady(", v4472, ")");
let v4671 = g_storeTemp(p_t, "Bool", v4670);
return v4671;
}
}
let v4672 = g_key("fn", v4591);
let v4673 = rt_lookup(p_t, v4672);
let v4674 = v4673;
if (rt_eq(v4674, "")) {
let v4676 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v4676);
}
let v4677 = g_key("async", v4591);
let v4678 = rt_lookup(p_t, v4677);
if (!rt_eq(v4678, "")) {
let v4680 = g_taskKind(p_t, v4674);
v4674 = v4680;
}
let v4681 = g_key("params", v4591);
let v4682 = rt_lookup(p_t, v4681);
let v4683 = v4682;
if (!rt_eq(v4683, v4471)) {
let v4685 = g_showTypes(v4683);
let v4686 = rt_concat("expected ", v4685);
let v4687 = g_showTypes(v4471);
let v4688 = g_cat(v4686, ", got ", v4687);
g_errorAt(p_t, p_token, v4688);
}
let v4689 = g_key("symbol", v4591);
let v4690 = rt_lookup(p_t, v4689);
let v4691 = v4690;
if (rt_eq(v4691, "")) {
let v4693 = rt_concat("g_", v4591);
v4691 = v4693;
}
let v4694 = g_key("builtin", v4591);
let v4695 = rt_lookup(p_t, v4694);
if (!rt_eq(v4695, "")) {
let v4697 = rt_bytes(v4591);
let v4698 = (v4697>=4n);
if (v4698) {
let v4699 = rt_cut(v4591, 0n, 4n);
v4698 = rt_eq(v4699, "host"); }
if (v4698) {
rt_put(p_t, "io", "yes");
if (rt_eq(v4591, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v4702 = rt_eq(v4591, "hostListen");
if (!v4702) {
v4702 = rt_eq(v4591, "hostPoll"); }
let v4703 = v4702;
if (!v4703) {
v4703 = rt_eq(v4591, "hostReply"); }
let v4704 = v4703;
if (!v4704) {
v4704 = rt_eq(v4591, "hostStop"); }
let v4705 = v4704;
if (!v4705) {
v4705 = rt_eq(v4591, "hostChannel"); }
if (v4705) {
rt_put(p_t, "serverHost", "yes");
}
let v4707 = rt_eq(v4591, "hostLaunch");
if (!v4707) {
v4707 = rt_eq(v4591, "hostJob"); }
let v4708 = v4707;
if (!v4708) {
v4708 = rt_eq(v4591, "hostSleep"); }
if (v4708) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v4591, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v4591, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v4712 = rt_eq(v4591, "hostRedis");
if (!v4712) {
v4712 = rt_eq(v4591, "hostRedisStart"); }
let v4713 = v4712;
if (!v4713) {
v4713 = rt_eq(v4591, "hostRedisPoll"); }
if (v4713) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v4591, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v4716 = rt_eq(v4591, "hostDownload");
if (!v4716) {
v4716 = rt_eq(v4591, "hostReceive"); }
if (v4716) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v4591, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v4719 = rt_eq(v4591, "hostStream");
if (!v4719) {
v4719 = rt_eq(v4591, "hostChunk"); }
let v4720 = v4719;
if (!v4720) {
v4720 = rt_eq(v4591, "hostSend"); }
if (v4720) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v4722 = rt_concat("rt_", v4591);
v4691 = v4722;
let v4723 = rt_bytes(v4591);
let v4724 = (v4723>4n);
if (v4724) {
let v4725 = rt_cut(v4591, 0n, 4n);
v4724 = rt_eq(v4725, "ui::"); }
if (v4724) {
let v4727 = rt_bytes(v4591);
let v4728 = rt_cut(v4591, 4n, v4727);
let v4729 = rt_concat("ui.", v4728);
v4691 = v4729;
}
}
let v4730 = g_x64(p_t);
if (v4730) {
let v4732 = rt_hasKey(p_t, "freestanding");
if (v4732) {
let v4734 = rt_eq(v4591, "lists::sorted");
if (v4734) {
let v4735 = rt_hasKey(p_t, "standardLists");
v4734 = v4735; }
if (v4734) {
v4691 = "gran_sortedInts";
}
let v4737 = rt_eq(v4674, "Int");
if (v4737) {
v4737 = rt_eq(v4471, "Int:"); }
let v4738 = v4737;
if (v4738) {
let v4739 = rt_lookup(p_t, "suspends");
v4738 = rt_eq(v4739, ""); }
let v4740 = v4738;
if (v4740) {
let v4741 = rt_lookup(p_t, "lambda");
v4740 = rt_eq(v4741, ""); }
if (v4740) {
let v4743 = g_key("param", v4591);
let v4744 = g_key(v4743, "0");
let v4745 = rt_lookup(p_t, v4744);
let v4746 = v4745;
let v4747 = g_arithmeticBody(p_t, v4591, v4746);
if (v4747) {
let v4749 = g_inlineArithmetic(p_t, v4591, v4746, v4472);
return v4749;
}
}
}
if (rt_eq(v4591, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v4591, "runtimeFree")) {
let v4752 = rt_hasKey(p_t, "freestanding");
if (v4752) {
let v4754 = module_fn_29(p_t, "Bool", "true");
return v4754;
}
let v4755 = module_fn_29(p_t, "Bool", "false");
return v4755;
}
let v4756 = g_key("struct", v4591);
let v4757 = rt_lookup(p_t, v4756);
if (!rt_eq(v4757, "")) {
let v4759 = module_fn_42(p_t, v4591, v4472);
return v4759;
}
let v4760 = g_key("builtin", v4591);
let v4761 = rt_lookup(p_t, v4760);
if (!rt_eq(v4761, "")) {
let v4763 = rt_concat("gran_", v4591);
v4691 = v4763;
}
let v4764 = module_fn_41(p_t, v4674, v4691, v4472);
return v4764;
}
let v4765 = g_native(p_t);
let v4766 = v4765;
if (v4766) {
let v4767 = g_key("struct", v4591);
let v4768 = rt_lookup(p_t, v4767);
v4766 = !rt_eq(v4768, ""); }
if (v4766) {
let v4770 = g_cat("(R_", v4591, "){");
let v4771 = g_cat(v4770, v4472, "}");
let v4772 = g_storeTemp(p_t, v4674, v4771);
return v4772;
}
let v4773 = rt_concat(v4472, ")");
let v4774 = g_cat(v4691, "(", v4773);
let v4775 = g_storeTemp(p_t, v4674, v4774);
return v4775;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v4778 = g_native(p_t);
if ((!v4778)) {
let v4780 = g_cat("rt_index(", p_values, ")");
let v4781 = g_storeTemp(p_t, p_elem, v4780);
return v4781;
}
let v4782 = g_typename(p_elem);
let v4783 = g_cat("*(", v4782, " *)rt_element(");
let v4784 = g_cat(v4783, p_values, ")");
let v4785 = g_storeTemp(p_t, p_elem, v4784);
return v4785;
}
function g_listLiteral(p_t) {
let v4788 = rt_lookup(p_t, "hint");
let v4789 = g_key("element", v4788);
let v4790 = rt_lookup(p_t, v4789);
let v4791 = v4790;
rt_put(p_t, "hint", "");
let v4792 = "";
let v4793 = 0n;
let v4794 = true;
while (true) {
let v4795 = v4794;
if (v4795) {
let v4796 = g_peek(p_t);
v4795 = !rt_eq(v4796, "]"); }
if (!(v4795)) break;
let v4798 = g_expression(p_t, 1n);
let v4799 = v4798;
if (rt_eq(v4791, "")) {
v4791 = v4799.m_kind;
}
g_same(p_t, v4791, v4799.m_kind);
if ((v4793>0n)) {
let v4802 = rt_concat(v4792, ", ");
v4792 = v4802;
}
let v4803 = rt_concat(v4792, v4799.m_code);
v4792 = v4803;
let v4804 = rt_add(v4793, 1n);
v4793 = v4804;
let v4805 = g_accept(p_t, ",");
v4794 = v4805;
}
g_requireToken(p_t, "]");
if (rt_eq(v4791, "")) {
v4791 = "Int";
}
let v4807 = g_listKind(p_t, v4791);
let v4808 = v4807;
let v4809 = g_x64(p_t);
if (v4809) {
let v4811 = module_fn_45(p_t, v4792, v4808, v4791);
return v4811;
}
let v4812 = g_native(p_t);
if ((!v4812)) {
let v4814 = g_cat("[", v4792, "]");
let v4815 = g_storeTemp(p_t, v4808, v4814);
return v4815;
}
if (!rt_eq(v4791, "Int")) {
let v4817 = "NULL";
let v4818 = g_managed(v4791);
if (v4818) {
let v4820 = g_typename(v4791);
let v4821 = rt_concat("rt_trace_", v4820);
v4817 = v4821;
}
let v4822 = "NULL";
if ((v4793>0n)) {
let v4824 = g_typename(v4791);
let v4825 = g_cat("(", v4824, "[]){");
let v4826 = g_cat(v4825, v4792, "}");
v4822 = v4826;
}
let v4827 = g_typename(v4791);
let v4828 = g_cat("sizeof(", v4827, "), ");
let v4829 = v4828;
let v4830 = rt_digits(v4793);
let v4831 = g_cat(v4830, ", ", v4829);
let v4832 = g_cat(v4822, ", ", v4831);
let v4833 = v4832;
let v4834 = rt_concat(v4817, ")");
let v4835 = g_cat("rt_vector(", v4833, v4834);
let v4836 = g_storeTemp(p_t, v4808, v4835);
return v4836;
}
if ((v4793==0n)) {
let v4838 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v4838;
}
let v4839 = g_cat("rt_list((Int[]){", v4792, "}, ");
let v4840 = v4839;
let v4841 = rt_digits(v4793);
let v4842 = g_cat(v4840, v4841, ")");
let v4843 = g_storeTemp(p_t, "Ints", v4842);
return v4843;
}
function g_quoteToken(p_t, p_word) {
let v4846 = g_native(p_t);
let v4847 = v4846;
let v4848 = rt_lookup(p_t, "web");
let v4849 = rt_eq(v4848, "yes");
let v4850 = (!v4847);
if (v4850) {
v4850 = (!v4849); }
if (v4850) {
return p_word;
}
let v4852 = rt_dictionary();
let v4853 = v4852;
let v4854 = 0n;
let v4855 = 0n;
while (true) {
let v4856 = rt_bytes(p_word);
if (!((v4855<v4856))) break;
let v4858 = rt_byteAt(p_word, v4855);
let v4859 = v4858;
let v4860 = v4847;
if (v4860) {
v4860 = (v4859==63n); }
let v4861 = v4860;
if (!v4861) {
let v4862 = v4849;
if (v4862) {
v4862 = (v4859==60n); }
v4861 = v4862; }
if (v4861) {
let v4864 = rt_cut(p_word, v4854, v4855);
rt_pushText(v4853, v4864);
if (v4847) {
rt_pushText(v4853, "\\?");
}
else {
rt_pushText(v4853, "\\x3c");
}
let v4867 = rt_add(v4855, 1n);
v4854 = v4867;
}
let v4868 = rt_add(v4855, 1n);
v4855 = v4868;
}
let v4869 = rt_cut(p_word, v4854, v4855);
rt_pushText(v4853, v4869);
let v4870 = rt_finish(v4853);
return v4870;
}
function g_suspend(p_t, p_job) {
let v4873 = rt_lookup(p_t, "suspends");
if (rt_eq(v4873, "")) {
g_error(p_t, "await requires async fn");
}
let v4875 = g_parsingTemplate(p_t);
if (v4875) {
let v4877 = g_Expr("Generic", "");
return v4877;
}
let v4878 = g_key("joined", p_job.m_kind);
let v4879 = rt_lookup(p_t, v4878);
let v4880 = v4879;
if (rt_eq(v4880, "")) {
g_error(p_t, "await expects a Task");
}
let v4882 = g_x64(p_t);
if (v4882) {
let v4884 = module_fn_37(p_t, p_job, v4880);
return v4884;
}
let v4885 = g_native(p_t);
if ((!v4885)) {
let v4887 = g_cat("(yield ", p_job.m_code, ")");
let v4888 = g_storeTemp(p_t, v4880, v4887);
return v4888;
}
let v4889 = rt_lookup(p_t, "counter");
let v4890 = rt_number(v4889);
let v4891 = rt_add(v4890, 1n);
let v4892 = rt_digits(v4891);
let v4893 = v4892;
rt_put(p_t, "counter", v4893);
let v4894 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v4894);
let v4895 = g_cat("self->pc = ", v4893, "; return; case ");
let v4896 = g_cat(v4895, v4893, ":;");
g_emit(p_t, v4896);
let v4897 = g_Expr("Unit", "");
let v4898 = v4897;
if (!rt_eq(v4880, "Unit")) {
let v4900 = g_typename(v4880);
let v4901 = g_cat("*(", v4900, " *)self->wait->value");
let v4902 = g_storeTemp(p_t, v4880, v4901);
v4898 = v4902;
}
g_emit(p_t, "self->wait = NULL;");
return v4898;
}
function g_closure(p_t) {
let v4905 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4905, "")) {
g_error(p_t, "nested closure");
}
let v4907 = g_identifier(p_t);
let v4908 = v4907;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v4909 = g_fresh(p_t);
let v4910 = v4909;
let v4911 = rt_lookup(p_t, "scope");
let v4912 = v4911;
let v4913 = g_key("parent", v4910);
rt_put(p_t, v4913, v4912);
rt_put(p_t, "scope", v4910);
g_bind(p_t, v4908, "Int", "arg", false);
rt_put(p_t, "lambda", v4910);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v4914 = g_x64(p_t);
if (v4914) {
module_fn_49(p_t, v4910);
}
let v4916 = g_expression(p_t, 1n);
let v4917 = v4916;
g_same(p_t, "Int", v4917.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v4912);
let v4918 = rt_lookup(p_t, "captures");
let v4919 = v4918;
let v4920 = g_x64(p_t);
if (v4920) {
let v4922 = module_fn_50(p_t, v4910, v4917.m_code, v4919);
return v4922;
}
let v4923 = g_native(p_t);
if ((!v4923)) {
let v4925 = g_cat("((env)=>arg=>", v4917.m_code, ")([");
let v4926 = v4925;
let v4927 = g_cat(v4926, v4919, "])");
let v4928 = g_storeTemp(p_t, "IntFn", v4927);
return v4928;
}
let v4929 = rt_concat("lambda_", v4910);
let v4930 = v4929;
let v4931 = g_cat("static Int ", v4930, "(Int arg, const Int *env) { (void)env; return ");
let v4932 = v4931;
let v4933 = g_cat(v4932, v4917.m_code, "; }");
g_declareType(p_t, v4933);
let v4934 = g_cat("rt_closure(", v4930, ",(Int[]){");
let v4935 = g_cat(v4934, v4919, "},sizeof(Int)*");
let v4936 = v4935;
let v4937 = rt_lookup(p_t, "captureCount");
let v4938 = g_cat(v4936, v4937, ")");
let v4939 = g_storeTemp(p_t, "IntFn", v4938);
return v4939;
}
function g_interpolate(p_t, p_raw) {
let v4942 = 1n;
let v4943 = v4942;
let v4944 = "\"\"";
while (true) {
let v4945 = rt_bytes(p_raw);
let v4946 = rt_sub(v4945, 1n);
if (!((v4942<v4946))) break;
let v4948 = rt_byteAt(p_raw, v4942);
if ((v4948==123n)) {
let v4950 = rt_cut(p_raw, v4943, v4942);
let v4951 = g_cat("\"", v4950, "\"");
let v4952 = g_quoteToken(p_t, v4951);
let v4953 = v4952;
let v4954 = g_cat("rt_concat(", v4944, ",");
let v4955 = g_cat(v4954, v4953, ")");
v4944 = v4955;
let v4956 = rt_add(v4942, 1n);
v4942 = v4956;
let v4957 = v4942;
while (true) {
let v4958 = rt_bytes(p_raw);
let v4959 = rt_sub(v4958, 1n);
let v4960 = (v4942<v4959);
if (v4960) {
let v4961 = rt_byteAt(p_raw, v4942);
v4960 = (v4961!=125n); }
if (!(v4960)) break;
let v4963 = rt_add(v4942, 1n);
v4942 = v4963;
}
let v4964 = rt_bytes(p_raw);
let v4965 = rt_sub(v4964, 1n);
if ((v4942==v4965)) {
g_error(p_t, "unclosed interpolation");
}
let v4967 = rt_cut(p_raw, v4957, v4942);
let v4968 = rt_lookup(p_t, "pos");
let v4969 = g_variable(p_t, v4967, v4968);
let v4970 = v4969;
let v4971 = v4970.m_code;
if (rt_eq(v4970.m_kind, "Int")) {
let v4973 = g_cat("rt_digits(", v4971, ")");
v4971 = v4973;
}
else {
if (rt_eq(v4970.m_kind, "Bool")) {
let v4975 = g_cat("(", v4971, " ? \"true\" : \"false\")");
v4971 = v4975;
}
else {
g_same(p_t, "Str", v4970.m_kind);
}
}
let v4977 = g_cat("rt_concat(", v4944, ",");
let v4978 = g_cat(v4977, v4971, ")");
v4944 = v4978;
let v4979 = rt_add(v4942, 1n);
v4943 = v4979;
}
let v4980 = rt_add(v4942, 1n);
v4942 = v4980;
}
let v4981 = rt_cut(p_raw, v4943, v4942);
let v4982 = g_cat("\"", v4981, "\"");
let v4983 = g_quoteToken(p_t, v4982);
let v4984 = v4983;
let v4985 = g_cat("rt_concat(", v4944, ",");
let v4986 = g_cat(v4985, v4984, ")");
let v4987 = g_storeTemp(p_t, "Str", v4986);
return v4987;
}
function g_atom(p_t) {
let v4990 = rt_lookup(p_t, "lambda");
let v4991 = !rt_eq(v4990, "");
if (v4991) {
let v4992 = g_peek(p_t);
let v4993 = rt_byteAt(v4992, 0n);
let v4994 = g_letter(v4993);
v4991 = (!v4994); }
let v4995 = v4991;
if (v4995) {
let v4996 = g_peek(p_t);
let v4997 = rt_byteAt(v4996, 0n);
let v4998 = g_digit(v4997);
v4995 = (!v4998); }
let v4999 = v4995;
if (v4999) {
let v5000 = g_peek(p_t);
v4999 = !rt_eq(v5000, "("); }
let v5001 = v4999;
if (v5001) {
let v5002 = g_peek(p_t);
v5001 = !rt_eq(v5002, "-"); }
if (v5001) {
g_error(p_t, "expected integer closure operand");
}
let v5004 = g_accept(p_t, "|");
if (v5004) {
let v5006 = g_closure(p_t);
return v5006;
}
let v5007 = g_peek(p_t);
let v5008 = rt_eq(v5007, "f");
if (v5008) {
let v5009 = rt_lookup(p_t, "pos");
let v5010 = rt_number(v5009);
let v5011 = rt_add(v5010, 1n);
let v5012 = rt_digits(v5011);
let v5013 = rt_lookup(p_t, v5012);
let v5014 = rt_byteAt(v5013, 0n);
v5008 = (v5014==34n); }
if (v5008) {
let v5016 = g_take(p_t);
let v5017 = g_x64(p_t);
if (v5017) {
let v5019 = g_take(p_t);
let v5020 = module_fn_51(p_t, v5019);
return v5020;
}
let v5021 = g_take(p_t);
let v5022 = g_interpolate(p_t, v5021);
return v5022;
}
let v5023 = g_accept(p_t, "None");
if (v5023) {
let v5025 = rt_lookup(p_t, "hint");
let v5026 = v5025;
let v5027 = g_key("optional", v5026);
let v5028 = rt_lookup(p_t, v5027);
if (rt_eq(v5028, "")) {
g_error(p_t, "None requires Option type");
}
let v5030 = g_x64(p_t);
if (v5030) {
let v5032 = module_fn_29(p_t, "Int", "0");
let v5033 = v5032;
let v5034 = module_fn_46(p_t, v5026, "Int", v5033.m_code, false);
return v5034;
}
let v5035 = g_native(p_t);
if (v5035) {
let v5037 = g_typename(v5026);
let v5038 = g_cat("(", v5037, "){0}");
let v5039 = g_storeTemp(p_t, v5026, v5038);
return v5039;
}
let v5040 = g_storeTemp(p_t, v5026, "({ok:false})");
return v5040;
}
let v5041 = g_accept(p_t, "await");
if (v5041) {
let v5043 = g_expression(p_t, 7n);
let v5044 = g_suspend(p_t, v5043);
return v5044;
}
let v5045 = g_accept(p_t, "[");
if (v5045) {
let v5047 = g_listLiteral(p_t);
return v5047;
}
let v5048 = g_accept(p_t, "(");
if (v5048) {
let v5050 = g_expression(p_t, 1n);
let v5051 = v5050;
g_requireToken(p_t, ")");
return v5051;
}
let v5052 = g_accept(p_t, "!");
if (v5052) {
let v5054 = g_expression(p_t, 7n);
let v5055 = v5054;
g_same(p_t, "Bool", v5055.m_kind);
let v5056 = g_x64(p_t);
if (v5056) {
let v5058 = module_fn_41(p_t, "Bool", "gran_not", v5055.m_code);
return v5058;
}
let v5059 = g_cat("(!", v5055.m_code, ")");
let v5060 = g_Expr("Bool", v5059);
return v5060;
}
let v5061 = g_accept(p_t, "-");
if (v5061) {
let v5063 = g_expression(p_t, 7n);
let v5064 = v5063;
let v5065 = g_parsingTemplate(p_t);
let v5066 = v5065;
if (v5066) {
v5066 = rt_eq(v5064.m_kind, "Generic"); }
if (v5066) {
return v5064;
}
let v5068 = g_x64(p_t);
let v5069 = v5068;
if (v5069) {
let v5070 = g_floating(v5064.m_kind);
v5069 = v5070; }
if (v5069) {
let v5072 = module_fn_41(p_t, v5064.m_kind, "gran_fneg", v5064.m_code);
return v5072;
}
let v5073 = g_floating(v5064.m_kind);
if (v5073) {
let v5075 = g_cat("(-", v5064.m_code, ")");
let v5076 = g_Expr(v5064.m_kind, v5075);
return v5076;
}
g_same(p_t, "Int", v5064.m_kind);
let v5077 = g_x64(p_t);
if (v5077) {
let v5079 = module_fn_41(p_t, "Int", "gran_neg", v5064.m_code);
return v5079;
}
let v5080 = g_cat("rt_neg(", v5064.m_code, ")");
let v5081 = g_storeTemp(p_t, "Int", v5080);
return v5081;
}
let v5082 = g_peek(p_t);
let v5083 = v5082;
let v5084 = rt_eq(v5083, "true");
if (!v5084) {
v5084 = rt_eq(v5083, "false"); }
if (v5084) {
let v5086 = g_x64(p_t);
if (v5086) {
let v5088 = g_take(p_t);
let v5089 = module_fn_29(p_t, "Bool", v5088);
return v5089;
}
let v5090 = g_take(p_t);
let v5091 = g_Expr("Bool", v5090);
return v5091;
}
let v5092 = rt_byteAt(v5083, 0n);
let v5093 = g_digit(v5092);
if (v5093) {
let v5095 = g_take(p_t);
let v5096 = g_key("floatKind", v5083);
let v5097 = rt_lookup(p_t, v5096);
let v5098 = v5097;
if (!rt_eq(v5098, "")) {
let v5100 = g_key("floatValue", v5083);
let v5101 = rt_lookup(p_t, v5100);
let v5102 = v5101;
let v5103 = g_x64(p_t);
if (v5103) {
let v5105 = g_cat("\"", v5102, "\"");
let v5106 = module_fn_29(p_t, "Str", v5105);
let v5107 = v5106;
let v5108 = "gran_decimalValue";
if (rt_eq(v5098, "F32")) {
v5108 = "gran_single";
}
let v5110 = module_fn_41(p_t, v5098, v5108, v5107.m_code);
return v5110;
}
if (rt_eq(v5098, "F32")) {
let v5112 = g_cat("rt_f32(", v5102, ")");
let v5113 = g_Expr(v5098, v5112);
return v5113;
}
let v5114 = g_Expr(v5098, v5102);
return v5114;
}
let v5115 = "Int";
let v5116 = v5083;
let v5117 = rt_bytes(v5083);
let v5118 = v5117;
let v5119 = rt_sub(v5118, 1n);
let v5120 = rt_byteAt(v5083, v5119);
if ((v5120==117n)) {
v5115 = "UInt";
let v5122 = rt_sub(v5118, 1n);
let v5123 = rt_cut(v5083, 0n, v5122);
v5116 = v5123;
}
else {
let v5124 = rt_sub(v5118, 2n);
let v5125 = rt_byteAt(v5083, v5124);
if ((v5125==117n)) {
v5115 = "Byte";
let v5127 = rt_sub(v5118, 2n);
let v5128 = rt_cut(v5083, 0n, v5127);
v5116 = v5128;
}
}
let v5129 = g_x64(p_t);
if (v5129) {
let v5131 = module_fn_29(p_t, v5115, v5116);
return v5131;
}
let v5132 = g_native(p_t);
if ((!v5132)) {
let v5134 = rt_concat(v5116, "n");
let v5135 = g_Expr(v5115, v5134);
return v5135;
}
if (rt_eq(v5115, "Int")) {
let v5137 = g_cat("INT64_C(", v5116, ")");
let v5138 = g_Expr(v5115, v5137);
return v5138;
}
let v5139 = g_cat("UINT64_C(", v5116, ")");
let v5140 = g_Expr(v5115, v5139);
return v5140;
}
let v5141 = rt_byteAt(v5083, 0n);
if ((v5141==34n)) {
let v5143 = g_x64(p_t);
if (v5143) {
let v5145 = g_take(p_t);
let v5146 = module_fn_29(p_t, "Str", v5145);
return v5146;
}
let v5147 = g_take(p_t);
let v5148 = g_quoteToken(p_t, v5147);
let v5149 = g_Expr("Str", v5148);
return v5149;
}
let v5150 = rt_lookup(p_t, "pos");
let v5151 = v5150;
let v5152 = g_identifier(p_t);
let v5153 = v5152;
let v5154 = g_accept(p_t, "::");
if (v5154) {
let v5156 = v5153;
let v5157 = g_identifier(p_t);
let v5158 = g_cat(v5153, "::", v5157);
v5153 = v5158;
let v5159 = g_key("enum", v5156);
let v5160 = rt_lookup(p_t, v5159);
if (!rt_eq(v5160, "")) {
let v5162 = g_key("case", v5153);
let v5163 = rt_lookup(p_t, v5162);
let v5164 = v5163;
if (rt_eq(v5164, "")) {
g_errorAt(p_t, v5151, "unknown enum variant");
}
let v5166 = g_x64(p_t);
if (v5166) {
let v5168 = module_fn_29(p_t, v5156, v5164);
return v5168;
}
let v5169 = g_native(p_t);
if (v5169) {
let v5171 = g_Expr(v5156, v5164);
return v5171;
}
let v5172 = rt_concat(v5164, "n");
let v5173 = g_Expr(v5156, v5172);
return v5173;
}
}
let v5174 = g_accept(p_t, "(");
if (v5174) {
let v5176 = rt_lookup(p_t, "currentSpace");
let v5177 = rt_concat(v5176, v5153);
let v5178 = v5177;
let v5179 = g_key("fn", v5178);
let v5180 = rt_lookup(p_t, v5179);
if (!rt_eq(v5180, "")) {
v5153 = v5178;
}
let v5182 = g_Expr("", "");
let v5183 = g_call(p_t, v5153, v5182, v5151);
return v5183;
}
let v5184 = g_variable(p_t, v5153, v5151);
return v5184;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v5189 = rt_eq(p_op, "==");
if (!v5189) {
v5189 = rt_eq(p_op, "!="); }
if (v5189) {
return 3n;
}
let v5191 = rt_eq(p_op, "<");
if (!v5191) {
v5191 = rt_eq(p_op, ">"); }
let v5192 = v5191;
if (!v5192) {
v5192 = rt_eq(p_op, "<="); }
let v5193 = v5192;
if (!v5193) {
v5193 = rt_eq(p_op, ">="); }
if (v5193) {
return 4n;
}
let v5195 = rt_eq(p_op, "+");
if (!v5195) {
v5195 = rt_eq(p_op, "-"); }
if (v5195) {
return 5n;
}
let v5197 = rt_eq(p_op, "*");
if (!v5197) {
v5197 = rt_eq(p_op, "/"); }
let v5198 = v5197;
if (!v5198) {
v5198 = rt_eq(p_op, "%"); }
if (v5198) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v5202 = g_parsingTemplate(p_t);
let v5203 = v5202;
if (v5203) {
let v5204 = rt_eq(p_a.m_kind, "Generic");
if (!v5204) {
v5204 = rt_eq(p_b.m_kind, "Generic"); }
v5203 = v5204; }
if (v5203) {
let v5206 = g_Expr("Generic", "");
return v5206;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v5207 = g_floating(p_a.m_kind);
if (v5207) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v5210 = g_x64(p_t);
if (v5210) {
let v5212 = module_fn_48(p_t, p_op, p_a, p_b);
return v5212;
}
let v5213 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5214 = g_cat("(", v5213, ")");
let v5215 = v5214;
let v5216 = g_precedence(p_op);
if ((v5216<=4n)) {
let v5218 = g_Expr("Bool", v5215);
return v5218;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v5220 = g_cat("rt_f32(", v5215, ")");
v5215 = v5220;
}
let v5221 = g_storeTemp(p_t, p_a.m_kind, v5215);
return v5221;
}
let v5222 = rt_eq(p_op, "==");
if (!v5222) {
v5222 = rt_eq(p_op, "!="); }
if (v5222) {
if (rt_eq(p_a.m_kind, "Str")) {
let v5225 = g_x64(p_t);
if (v5225) {
let v5227 = module_fn_44(p_t, p_op, p_a, p_b);
return v5227;
}
let v5228 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v5228 = "!rt_eq(";
}
let v5230 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5231 = g_cat(v5228, v5230, ")");
let v5232 = g_Expr("Bool", v5231);
return v5232;
}
let v5233 = g_scalarInt(p_a.m_kind);
let v5234 = (!v5233);
if (v5234) {
v5234 = !rt_eq(p_a.m_kind, "Bool"); }
let v5235 = v5234;
if (v5235) {
let v5236 = g_key("enum", p_a.m_kind);
let v5237 = rt_lookup(p_t, v5236);
v5235 = rt_eq(v5237, ""); }
if (v5235) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v5240 = g_scalarInt(p_a.m_kind);
if ((!v5240)) {
g_error(p_t, "expected integer operands");
}
}
let v5242 = g_precedence(p_op);
if ((v5242<=4n)) {
let v5244 = g_x64(p_t);
if (v5244) {
let v5246 = module_fn_44(p_t, p_op, p_a, p_b);
return v5246;
}
let v5247 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5248 = g_cat("(", v5247, ")");
let v5249 = g_Expr("Bool", v5248);
return v5249;
}
let v5250 = "add";
if (rt_eq(p_op, "-")) {
v5250 = "sub";
}
if (rt_eq(p_op, "*")) {
v5250 = "mul";
}
if (rt_eq(p_op, "/")) {
v5250 = "div";
}
if (rt_eq(p_op, "%")) {
v5250 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v5256 = g_cat(p_a.m_kind, "_", v5250);
v5250 = v5256;
}
let v5257 = rt_eq(v5250, "rem");
if (v5257) {
let v5258 = rt_hasKey(p_t, "freestanding");
v5257 = v5258; }
if (v5257) {
let v5260 = module_fn_30(p_t, p_b.m_code);
let v5261 = v5260;
let v5262 = (v5261>=2n);
if (v5262) {
let v5263 = rt_hasKey(p_t, "arm");
v5262 = (!v5263); }
if (v5262) {
let v5265 = module_fn_31(p_t, p_a.m_code, v5261);
return v5265;
}
}
let v5266 = g_x64(p_t);
if (v5266) {
let v5268 = rt_concat("gran_", v5250);
let v5269 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5270 = module_fn_41(p_t, p_a.m_kind, v5268, v5269);
return v5270;
}
let v5271 = g_cat("rt_", v5250, "(");
let v5272 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5273 = g_cat(v5271, v5272, ")");
let v5274 = g_storeTemp(p_t, p_a.m_kind, v5273);
return v5274;
}
function g_expression(p_t, p_minRank) {
let v5277 = g_atom(p_t);
let v5278 = v5277;
while (true) {
let v5279 = g_peek(p_t);
let v5280 = rt_eq(v5279, ".");
if (!v5280) {
let v5281 = g_peek(p_t);
v5280 = rt_eq(v5281, "["); }
if (!(v5280)) break;
let v5283 = g_accept(p_t, "[");
if (v5283) {
let v5285 = g_key("element", v5278.m_kind);
let v5286 = rt_lookup(p_t, v5285);
let v5287 = v5286;
if (rt_eq(v5287, "")) {
g_same(p_t, "Ints", v5278.m_kind);
}
let v5289 = g_expression(p_t, 1n);
let v5290 = v5289;
g_same(p_t, "Int", v5290.m_kind);
g_requireToken(p_t, "]");
let v5291 = g_x64(p_t);
if (v5291) {
let v5293 = v5287;
if (rt_eq(v5293, "")) {
v5293 = "Int";
}
let v5295 = g_cat(v5278.m_code, ", ", v5290.m_code);
let v5296 = module_fn_41(p_t, v5293, "gran_index", v5295);
v5278 = v5296;
}
else {
if (rt_eq(v5287, "")) {
let v5298 = g_cat(v5278.m_code, ", ", v5290.m_code);
let v5299 = g_cat("rt_index(", v5298, ")");
let v5300 = g_storeTemp(p_t, "Int", v5299);
v5278 = v5300;
}
else {
let v5302 = g_cat(v5278.m_code, ", ", v5290.m_code);
let v5303 = g_vectorIndex(p_t, v5287, v5302);
v5278 = v5303;
}
}
}
else {
g_requireToken(p_t, ".");
let v5305 = rt_lookup(p_t, "pos");
let v5306 = v5305;
let v5307 = g_identifier(p_t);
let v5308 = v5307;
let v5309 = rt_eq(v5308, "await");
if (v5309) {
let v5310 = g_isTask(v5278.m_kind);
let v5311 = v5310;
if (!v5311) {
let v5312 = g_parsingTemplate(p_t);
v5311 = v5312; }
v5309 = v5311; }
if (v5309) {
let v5314 = g_suspend(p_t, v5278);
v5278 = v5314;
}
else {
let v5315 = g_accept(p_t, "(");
if (v5315) {
let v5317 = g_cat(v5278.m_kind, "::", v5308);
let v5318 = g_call(p_t, v5317, v5278, v5306);
v5278 = v5318;
}
else {
let v5319 = g_parsingTemplate(p_t);
if (v5319) {
let v5321 = g_Expr("Generic", "");
v5278 = v5321;
}
else {
let v5323 = g_key("field", v5278.m_kind);
let v5324 = g_key(v5323, v5308);
let v5325 = rt_lookup(p_t, v5324);
let v5326 = v5325;
if (rt_eq(v5326, "")) {
let v5328 = rt_concat("unknown field ", v5308);
g_errorAt(p_t, v5306, v5328);
}
let v5329 = g_x64(p_t);
if (v5329) {
let v5331 = g_key("field", v5278.m_kind);
let v5332 = g_key(v5331, v5308);
let v5333 = module_fn_43(p_t, v5278, v5332, v5326);
v5278 = v5333;
}
else {
let v5335 = g_cat(v5278.m_code, ".m_", v5308);
let v5336 = g_Expr(v5326, v5335);
v5278 = v5336;
}
}
}
}
}
}
while (true) {
let v5337 = g_peek(p_t);
let v5338 = g_precedence(v5337);
if (!((v5338>=p_minRank))) break;
let v5340 = g_take(p_t);
let v5341 = v5340;
let v5342 = rt_lookup(p_t, "lambda");
let v5343 = !rt_eq(v5342, "");
if (v5343) {
let v5344 = g_precedence(v5341);
v5343 = (v5344<5n); }
if (v5343) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v5346 = g_precedence(v5341);
let v5347 = v5346;
if ((v5347<=2n)) {
g_same(p_t, "Bool", v5278.m_kind);
let v5349 = v5278;
let v5350 = "";
let v5351 = g_x64(p_t);
if (v5351) {
let v5353 = module_fn_25(p_t, "Bool");
let v5354 = g_Expr("Bool", v5353);
v5349 = v5354;
module_fn_27(p_t, v5278.m_code, v5349.m_code);
let v5355 = module_fn_22(p_t);
v5350 = v5355;
let v5356 = "je ";
if (rt_eq(v5341, "||")) {
v5356 = "jne ";
}
module_fn_32(p_t, v5349.m_code, v5356, v5350);
}
else {
let v5359 = g_storeTemp(p_t, "Bool", v5278.m_code);
v5349 = v5359;
}
let v5360 = v5349.m_code;
if (rt_eq(v5341, "||")) {
let v5362 = rt_concat("!", v5360);
v5360 = v5362;
}
let v5363 = g_cat("if (", v5360, ") {");
g_emit(p_t, v5363);
let v5364 = g_saveRoots(p_t);
let v5365 = v5364;
let v5366 = rt_add(v5347, 1n);
let v5367 = g_expression(p_t, v5366);
let v5368 = v5367;
g_same(p_t, "Bool", v5368.m_kind);
let v5369 = g_x64(p_t);
if (v5369) {
module_fn_27(p_t, v5368.m_code, v5349.m_code);
module_fn_23(p_t, v5350);
}
let v5371 = g_native(p_t);
if (v5371) {
let v5373 = rt_concat(v5368.m_code, ";");
let v5374 = g_cat(v5349.m_code, " = ", v5373);
g_emit(p_t, v5374);
g_restoreRoots(p_t, v5365);
g_emit(p_t, "}");
}
else {
let v5376 = rt_concat(v5368.m_code, "; }");
let v5377 = g_cat(v5349.m_code, " = ", v5376);
g_emit(p_t, v5377);
}
v5278 = v5349;
}
else {
let v5379 = rt_add(v5347, 1n);
let v5380 = g_expression(p_t, v5379);
let v5381 = v5380;
let v5382 = g_combine(p_t, v5341, v5278, v5381);
v5278 = v5382;
}
}
return v5278;
}
function g_conditional(p_t) {
let v5385 = g_expression(p_t, 1n);
let v5386 = v5385;
g_same(p_t, "Bool", v5386.m_kind);
let v5387 = g_cat("if (", v5386.m_code, ") {");
g_emit(p_t, v5387);
let v5388 = "";
let v5389 = "";
let v5390 = g_x64(p_t);
if (v5390) {
let v5392 = module_fn_22(p_t);
v5388 = v5392;
let v5393 = module_fn_22(p_t);
v5389 = v5393;
module_fn_32(p_t, v5386.m_code, "je ", v5388);
}
let v5394 = g_block(p_t);
let v5395 = v5394;
g_emit(p_t, "}");
let v5396 = g_x64(p_t);
if (v5396) {
module_fn_15(p_t, "jmp ", v5389);
module_fn_23(p_t, v5388);
}
let v5398 = g_accept(p_t, "else");
if ((!v5398)) {
let v5400 = g_x64(p_t);
if (v5400) {
module_fn_23(p_t, v5389);
}
return false;
}
g_emit(p_t, "else {");
let v5402 = false;
let v5403 = g_accept(p_t, "if");
if (v5403) {
let v5405 = g_conditional(p_t);
v5402 = v5405;
}
else {
let v5407 = g_block(p_t);
v5402 = v5407;
}
g_emit(p_t, "}");
let v5408 = g_x64(p_t);
if (v5408) {
module_fn_23(p_t, v5389);
}
let v5410 = v5395;
if (v5410) {
v5410 = v5402; }
return v5410;
}
function g_matchArms(p_t) {
let v5413 = g_expression(p_t, 1n);
let v5414 = v5413;
let v5415 = v5414;
let v5416 = "";
let v5417 = g_x64(p_t);
if (v5417) {
let v5419 = module_fn_22(p_t);
v5416 = v5419;
}
else {
let v5421 = g_storeTemp(p_t, v5414.m_kind, v5414.m_code);
v5415 = v5421;
}
g_requireToken(p_t, "{");
let v5422 = rt_dictionary();
let v5423 = v5422;
let v5424 = true;
let v5425 = false;
let v5426 = true;
while (true) {
let v5427 = g_peek(p_t);
if (!(!rt_eq(v5427, "}"))) break;
if (v5425) {
g_error(p_t, "unreachable match arm");
}
let v5430 = "";
if ((!v5424)) {
v5430 = "else ";
}
let v5432 = rt_lookup(p_t, "scope");
let v5433 = v5432;
let v5434 = "";
let v5435 = g_x64(p_t);
if (v5435) {
let v5437 = module_fn_22(p_t);
v5434 = v5437;
}
let v5438 = g_key("payload", v5415.m_kind);
let v5439 = rt_lookup(p_t, v5438);
let v5440 = v5439;
let v5441 = g_accept(p_t, "_");
if (v5441) {
v5425 = true;
let v5443 = rt_concat(v5430, "{");
g_emit(p_t, v5443);
}
else {
let v5444 = g_key("enum", v5415.m_kind);
let v5445 = rt_lookup(p_t, v5444);
if (!rt_eq(v5445, "")) {
let v5447 = g_peek(p_t);
let v5448 = !rt_eq(v5447, v5415.m_kind);
if (!v5448) {
let v5449 = rt_lookup(p_t, "pos");
let v5450 = rt_number(v5449);
let v5451 = rt_add(v5450, 1n);
let v5452 = rt_digits(v5451);
let v5453 = rt_lookup(p_t, v5452);
v5448 = !rt_eq(v5453, "::"); }
if (v5448) {
g_error(p_t, "expected qualified enum variant");
}
let v5455 = rt_lookup(p_t, "pos");
let v5456 = rt_number(v5455);
let v5457 = rt_add(v5456, 2n);
let v5458 = rt_digits(v5457);
let v5459 = rt_lookup(p_t, v5458);
let v5460 = v5459;
let v5461 = g_atom(p_t);
let v5462 = v5461;
g_same(p_t, v5415.m_kind, v5462.m_kind);
let v5463 = g_key("case", v5460);
let v5464 = rt_hasKey(v5423, v5463);
if (v5464) {
g_error(p_t, "duplicate enum arm");
}
let v5466 = g_key("case", v5460);
rt_put(v5423, v5466, "yes");
let v5467 = g_x64(p_t);
if (v5467) {
let v5469 = module_fn_44(p_t, "==", v5415, v5462);
let v5470 = v5469;
module_fn_32(p_t, v5470.m_code, "je ", v5434);
}
let v5471 = 1n;
let v5472 = rt_hasKey(v5423, "count");
if (v5472) {
let v5474 = rt_lookup(v5423, "count");
let v5475 = rt_number(v5474);
let v5476 = rt_add(v5475, 1n);
v5471 = v5476;
}
let v5477 = rt_digits(v5471);
rt_put(v5423, "count", v5477);
let v5478 = rt_digits(v5471);
let v5479 = g_key("enum", v5415.m_kind);
let v5480 = rt_lookup(p_t, v5479);
v5425 = rt_eq(v5478, v5480);
if (v5425) {
let v5482 = rt_concat(v5430, "{");
g_emit(p_t, v5482);
}
else {
let v5484 = rt_concat(v5430, "if (");
let v5485 = g_cat(v5415.m_code, "==", v5462.m_code);
let v5486 = g_cat(v5484, v5485, ") {");
g_emit(p_t, v5486);
}
}
else {
let v5487 = g_key("optional", v5415.m_kind);
let v5488 = rt_lookup(p_t, v5487);
if (!rt_eq(v5488, "")) {
let v5490 = g_take(p_t);
let v5491 = v5490;
let v5492 = !rt_eq(v5491, "Some");
if (v5492) {
v5492 = !rt_eq(v5491, "None"); }
if (v5492) {
g_error(p_t, "expected Some or None");
}
let v5494 = rt_hasKey(v5423, v5491);
if (v5494) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v5423, v5491, "yes");
let v5496 = g_x64(p_t);
if (v5496) {
module_fn_47(p_t, v5415, rt_eq(v5491, "Some"), v5434);
}
let v5498 = rt_concat(v5415.m_code, ".ok");
let v5499 = v5498;
if (rt_eq(v5491, "Some")) {
g_requireToken(p_t, "(");
let v5501 = g_identifier(p_t);
let v5502 = v5501;
g_requireToken(p_t, ")");
let v5503 = g_fresh(p_t);
let v5504 = v5503;
let v5505 = g_key("parent", v5504);
rt_put(p_t, v5505, v5433);
rt_put(p_t, "scope", v5504);
let v5506 = g_key("optional", v5415.m_kind);
let v5507 = rt_lookup(p_t, v5506);
let v5508 = v5507;
let v5509 = rt_concat(v5415.m_code, ".val");
let v5510 = v5509;
let v5511 = g_x64(p_t);
if (v5511) {
let v5513 = module_fn_41(p_t, v5508, "gran_value", v5415.m_code);
v5510 = v5513.m_code;
}
g_bind(p_t, v5502, v5508, v5510, false);
}
else {
let v5515 = rt_concat("!", v5499);
v5499 = v5515;
}
if (v5424) {
let v5517 = g_cat("if (", v5499, ") {");
g_emit(p_t, v5517);
}
else {
g_emit(p_t, "else {");
v5425 = true;
}
}
else {
let v5519 = !rt_eq(v5440, "");
if (!v5519) {
let v5520 = g_parsingTemplate(p_t);
let v5521 = v5520;
if (v5521) {
let v5522 = g_peek(p_t);
let v5523 = rt_eq(v5522, "Ok");
if (!v5523) {
let v5524 = g_peek(p_t);
v5523 = rt_eq(v5524, "Err"); }
v5521 = v5523; }
v5519 = v5521; }
if (v5519) {
let v5526 = g_take(p_t);
let v5527 = v5526;
let v5528 = !rt_eq(v5527, "Ok");
if (v5528) {
v5528 = !rt_eq(v5527, "Err"); }
if (v5528) {
g_error(p_t, "expected Ok or Err");
}
let v5530 = rt_lookup(v5423, v5527);
if (!rt_eq(v5530, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v5423, v5527, "yes");
g_requireToken(p_t, "(");
let v5532 = g_identifier(p_t);
let v5533 = v5532;
g_requireToken(p_t, ")");
let v5534 = g_fresh(p_t);
let v5535 = v5534;
let v5536 = g_key("parent", v5535);
rt_put(p_t, v5536, v5433);
rt_put(p_t, "scope", v5535);
let v5537 = rt_concat(v5415.m_code, ".ok");
let v5538 = v5537;
if (rt_eq(v5527, "Err")) {
let v5540 = rt_concat("!", v5538);
v5538 = v5540;
}
if (v5424) {
let v5542 = g_cat("if (", v5538, ") {");
g_emit(p_t, v5542);
}
else {
g_emit(p_t, "else {");
v5425 = true;
}
let v5544 = g_x64(p_t);
if (v5544) {
module_fn_47(p_t, v5415, rt_eq(v5527, "Ok"), v5434);
let v5546 = v5440;
if (rt_eq(v5527, "Err")) {
v5546 = "Str";
}
let v5548 = module_fn_41(p_t, v5546, "gran_value", v5415.m_code);
let v5549 = v5548;
g_bind(p_t, v5533, v5546, v5549.m_code, false);
}
else {
let v5550 = g_parsingTemplate(p_t);
if (v5550) {
let v5552 = g_fresh(p_t);
g_bind(p_t, v5533, "Generic", v5552, false);
}
else {
if (rt_eq(v5527, "Ok")) {
let v5554 = rt_concat(v5415.m_code, ".val");
g_bind(p_t, v5533, v5440, v5554, false);
}
else {
let v5556 = rt_concat(v5415.m_code, ".err");
g_bind(p_t, v5533, "Str", v5556, false);
}
}
}
}
else {
let v5558 = g_accept(p_t, "-");
let v5559 = v5558;
let v5560 = g_peek(p_t);
let v5561 = v5560;
let v5562 = rt_byteAt(v5561, 0n);
let v5563 = g_digit(v5562);
let v5564 = (!v5563);
if (v5564) {
let v5565 = rt_byteAt(v5561, 0n);
v5564 = (v5565!=34n); }
let v5566 = v5564;
if (v5566) {
v5566 = !rt_eq(v5561, "true"); }
let v5567 = v5566;
if (v5567) {
v5567 = !rt_eq(v5561, "false"); }
if (v5567) {
g_error(p_t, "expected literal or _");
}
let v5569 = g_key("floatKind", v5561);
let v5570 = rt_lookup(p_t, v5569);
if (!rt_eq(v5570, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v5572 = g_atom(p_t);
let v5573 = v5572;
let v5574 = v5561;
if (v5559) {
g_same(p_t, "Int", v5573.m_kind);
let v5576 = g_x64(p_t);
if (v5576) {
let v5578 = module_fn_41(p_t, "Int", "gran_neg", v5573.m_code);
v5573 = v5578;
}
else {
let v5580 = rt_concat("-", v5573.m_code);
let v5581 = g_Expr("Int", v5580);
v5573 = v5581;
}
if (!rt_eq(v5561, "0")) {
let v5583 = rt_concat("-", v5561);
v5574 = v5583;
}
}
let v5584 = rt_lookup(v5423, v5574);
if (!rt_eq(v5584, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v5423, v5574, "yes");
let v5586 = g_combine(p_t, "==", v5415, v5573);
let v5587 = v5586;
let v5588 = g_x64(p_t);
if (v5588) {
module_fn_32(p_t, v5587.m_code, "je ", v5434);
}
let v5590 = rt_lookup(v5423, "true");
let v5591 = !rt_eq(v5590, "");
if (v5591) {
let v5592 = rt_lookup(v5423, "false");
v5591 = !rt_eq(v5592, ""); }
if (v5591) {
v5425 = true;
g_emit(p_t, "else {");
}
else {
let v5595 = rt_concat(v5430, "if (");
let v5596 = g_cat(v5595, v5587.m_code, ") {");
g_emit(p_t, v5596);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v5597 = g_block(p_t);
if ((!v5597)) {
v5426 = false;
}
let v5599 = g_x64(p_t);
if (v5599) {
module_fn_15(p_t, "jmp ", v5416);
module_fn_23(p_t, v5434);
}
rt_put(p_t, "scope", v5433);
g_emit(p_t, "}");
v5424 = false;
let v5601 = g_peek(p_t);
if (!rt_eq(v5601, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v5425)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v5604 = g_x64(p_t);
if (v5604) {
module_fn_23(p_t, v5416);
}
let v5606 = g_take(p_t);
return v5426;
}
function g_returnValue(p_t, p_value) {
let v5609 = g_x64(p_t);
if (v5609) {
module_fn_38(p_t, p_value);
return;
}
let v5611 = g_inFrame(p_t);
if (v5611) {
if (!rt_eq(p_value, "")) {
let v5614 = rt_lookup(p_t, "return");
let v5615 = g_typename(v5614);
let v5616 = g_cat("*(", v5615, " *)self->value = ");
let v5617 = g_cat(v5616, p_value, ";");
g_emit(p_t, v5617);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v5621 = g_cat("return ", p_value, ";");
g_emit(p_t, v5621);
}
}
}
function g_debugPoint(p_t) {
let v5624 = rt_lookup(p_t, "pos");
let v5625 = g_key("line", v5624);
let v5626 = rt_lookup(p_t, v5625);
let v5627 = v5626;
let v5628 = rt_eq(v5627, "");
if (!v5628) {
let v5629 = g_parsingTemplate(p_t);
v5628 = v5629; }
if (v5628) {
return;
}
let v5631 = rt_lookup(p_t, "scope");
let v5632 = v5631;
let v5633 = "";
while (true) {
if (!(!rt_eq(v5632, ""))) break;
let v5635 = g_key("visible", v5632);
let v5636 = rt_lookup(p_t, v5635);
let v5637 = rt_concat(v5636, v5633);
v5633 = v5637;
let v5638 = g_key("parent", v5632);
let v5639 = rt_lookup(p_t, v5638);
v5632 = v5639;
}
let v5640 = rt_lookup(p_t, "debugFn");
let v5641 = g_cat("rt_debug(\"", v5640, "\",");
let v5642 = v5641;
let v5643 = g_cat(v5642, v5627, ",{");
let v5644 = g_cat(v5643, v5633, "});");
g_emit(p_t, v5644);
}
function g_cacheLength(p_t) {
let v5647 = rt_hasKey(p_t, "freestanding");
let v5648 = (!v5647);
if (!v5648) {
let v5649 = rt_lookup(p_t, "suspends");
v5648 = !rt_eq(v5649, ""); }
if (v5648) {
return;
}
let v5651 = rt_lookup(p_t, "pos");
let v5652 = rt_number(v5651);
let v5653 = v5652;
let v5654 = rt_add(v5653, 1n);
let v5655 = rt_digits(v5654);
let v5656 = rt_lookup(p_t, v5655);
let v5657 = !rt_eq(v5656, "<");
if (!v5657) {
let v5658 = rt_add(v5653, 2n);
let v5659 = rt_digits(v5658);
let v5660 = rt_lookup(p_t, v5659);
v5657 = !rt_eq(v5660, "bytes"); }
let v5661 = v5657;
if (!v5661) {
let v5662 = rt_add(v5653, 3n);
let v5663 = rt_digits(v5662);
let v5664 = rt_lookup(p_t, v5663);
v5661 = !rt_eq(v5664, "("); }
let v5665 = v5661;
if (!v5665) {
let v5666 = rt_add(v5653, 5n);
let v5667 = rt_digits(v5666);
let v5668 = rt_lookup(p_t, v5667);
v5665 = !rt_eq(v5668, ")"); }
if (v5665) {
return;
}
let v5670 = rt_add(v5653, 4n);
let v5671 = rt_digits(v5670);
let v5672 = rt_lookup(p_t, v5671);
let v5673 = g_findBinding(p_t, v5672);
let v5674 = v5673;
let v5675 = rt_eq(v5674, "");
if (!v5675) {
let v5676 = g_key("kind", v5674);
let v5677 = rt_lookup(p_t, v5676);
v5675 = !rt_eq(v5677, "Str"); }
let v5678 = v5675;
if (!v5678) {
let v5679 = g_key("mut", v5674);
let v5680 = rt_lookup(p_t, v5679);
v5678 = !rt_eq(v5680, ""); }
if (v5678) {
return;
}
let v5682 = module_fn_41(p_t, "Int", "gran_bytes", v5674);
let v5683 = v5682;
rt_put(p_t, "lengthSource", v5674);
rt_put(p_t, "lengthSlot", v5683.m_code);
}
function g_statement(p_t) {
let v5686 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v5686, "")) {
g_debugPoint(p_t);
}
let v5688 = "";
let v5689 = g_peek(p_t);
if (!rt_eq(v5689, "return")) {
let v5691 = g_saveRoots(p_t);
v5688 = v5691;
}
let v5692 = g_accept(p_t, "match");
if (v5692) {
let v5694 = g_matchArms(p_t);
let v5695 = v5694;
g_restoreRoots(p_t, v5688);
return v5695;
}
let v5696 = g_accept(p_t, "if");
if (v5696) {
let v5698 = g_conditional(p_t);
let v5699 = v5698;
g_restoreRoots(p_t, v5688);
return v5699;
}
let v5700 = g_accept(p_t, "while");
if (v5700) {
let v5702 = "";
let v5703 = "";
let v5704 = rt_lookup(p_t, "lengthSource");
let v5705 = v5704;
let v5706 = rt_lookup(p_t, "lengthSlot");
let v5707 = v5706;
g_cacheLength(p_t);
let v5708 = g_x64(p_t);
if (v5708) {
let v5710 = module_fn_22(p_t);
v5702 = v5710;
let v5711 = module_fn_22(p_t);
v5703 = v5711;
module_fn_23(p_t, v5702);
let v5712 = rt_hasKey(p_t, "raw");
if ((!v5712)) {
module_fn_35(p_t);
}
}
g_emit(p_t, "while (true) {");
let v5714 = g_native(p_t);
if (v5714) {
g_emit(p_t, "rt_collect();");
}
let v5716 = g_expression(p_t, 1n);
let v5717 = v5716;
g_same(p_t, "Bool", v5717.m_kind);
g_restoreRoots(p_t, v5688);
let v5718 = g_cat("if (!(", v5717.m_code, ")) break;");
g_emit(p_t, v5718);
let v5719 = g_x64(p_t);
if (v5719) {
module_fn_32(p_t, v5717.m_code, "je ", v5703);
}
let v5721 = g_block(p_t);
rt_put(p_t, "lengthSource", v5705);
rt_put(p_t, "lengthSlot", v5707);
let v5722 = g_x64(p_t);
if (v5722) {
module_fn_15(p_t, "jmp ", v5702);
module_fn_23(p_t, v5703);
}
g_restoreRoots(p_t, v5688);
g_emit(p_t, "}");
return false;
}
let v5724 = g_accept(p_t, "return");
if (v5724) {
let v5726 = rt_lookup(p_t, "return");
let v5727 = v5726;
let v5728 = g_peek(p_t);
if (rt_eq(v5728, ";")) {
g_same(p_t, v5727, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v5727);
let v5731 = g_expression(p_t, 1n);
let v5732 = v5731;
rt_put(p_t, "hint", "");
if (rt_eq(v5732.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v5727, v5732.m_kind);
g_returnValue(p_t, v5732.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v5734 = g_peek(p_t);
let v5735 = rt_eq(v5734, "var");
if (!v5735) {
let v5736 = g_peek(p_t);
v5735 = rt_eq(v5736, "let"); }
if (v5735) {
let v5738 = g_take(p_t);
let v5739 = rt_eq(v5738, "var");
let v5740 = g_identifier(p_t);
let v5741 = v5740;
let v5742 = "";
let v5743 = g_accept(p_t, ":");
if (v5743) {
let v5745 = g_kindOf(p_t);
v5742 = v5745;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v5742);
let v5746 = g_expression(p_t, 1n);
let v5747 = v5746;
rt_put(p_t, "hint", "");
let v5748 = g_accept(p_t, "?");
if (v5748) {
let v5750 = rt_lookup(p_t, "return");
let v5751 = v5750;
let v5752 = g_key("payload", v5747.m_kind);
let v5753 = rt_lookup(p_t, v5752);
let v5754 = v5753;
let v5755 = g_parsingTemplate(p_t);
if (v5755) {
let v5757 = g_Expr("Generic", "");
v5747 = v5757;
}
else {
let v5759 = rt_eq(v5754, "");
if (!v5759) {
let v5760 = g_key("payload", v5751);
let v5761 = rt_lookup(p_t, v5760);
v5759 = rt_eq(v5761, ""); }
if (v5759) {
g_error(p_t, "? needs a Result value and return type");
}
let v5763 = g_x64(p_t);
if (v5763) {
let v5765 = module_fn_22(p_t);
let v5766 = v5765;
module_fn_47(p_t, v5747, false, v5766);
module_fn_38(p_t, v5747.m_code);
module_fn_23(p_t, v5766);
let v5767 = module_fn_41(p_t, v5754, "gran_value", v5747.m_code);
v5747 = v5767;
}
else {
let v5769 = rt_concat(v5747.m_code, ".err");
let v5770 = g_variant(p_t, v5751, false, v5769);
let v5771 = v5770;
let v5772 = g_cat("if (!", v5747.m_code, ".ok) {");
g_emit(p_t, v5772);
g_returnValue(p_t, v5771);
g_emit(p_t, "}");
let v5773 = rt_concat(v5747.m_code, ".val");
let v5774 = g_Expr(v5754, v5773);
v5747 = v5774;
}
}
}
if (!rt_eq(v5742, "")) {
g_same(p_t, v5742, v5747.m_kind);
}
if (rt_eq(v5747.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v5777 = g_fresh(p_t);
let v5778 = g_localSlot(p_t, v5747.m_kind, v5777);
let v5779 = v5778;
let v5780 = g_x64(p_t);
if (v5780) {
let v5782 = v5739;
if (v5782) {
v5782 = rt_eq(v5747.m_kind, "Int"); }
if (v5782) {
let v5784 = module_fn_18(p_t);
v5779 = v5784;
}
else {
let v5786 = module_fn_25(p_t, v5747.m_kind);
v5779 = v5786;
}
module_fn_27(p_t, v5747.m_code, v5779);
}
g_bind(p_t, v5741, v5747.m_kind, v5779, v5739);
let v5787 = g_declaration(p_t, v5747.m_kind, v5779);
let v5788 = rt_concat(v5747.m_code, ";");
let v5789 = g_cat(v5787, " = ", v5788);
g_emit(p_t, v5789);
g_restoreRoots(p_t, v5688);
g_root(p_t, v5747.m_kind, v5779);
}
else {
let v5791 = rt_lookup(p_t, "pos");
let v5792 = rt_number(v5791);
let v5793 = rt_add(v5792, 1n);
let v5794 = rt_digits(v5793);
let v5795 = rt_lookup(p_t, v5794);
let v5796 = v5795;
let v5797 = rt_eq(v5796, "=");
if (!v5797) {
v5797 = rt_eq(v5796, "+="); }
let v5798 = v5797;
if (!v5798) {
v5798 = rt_eq(v5796, "-="); }
let v5799 = v5798;
if (!v5799) {
v5799 = rt_eq(v5796, "*="); }
if (v5799) {
let v5801 = rt_lookup(p_t, "pos");
let v5802 = v5801;
let v5803 = g_identifier(p_t);
let v5804 = g_variable(p_t, v5803, v5802);
let v5805 = v5804;
let v5806 = g_key("mut", v5805.m_code);
let v5807 = rt_lookup(p_t, v5806);
if (rt_eq(v5807, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v5809 = g_take(p_t);
let v5810 = v5809;
let v5811 = g_expression(p_t, 1n);
let v5812 = v5811;
g_same(p_t, v5805.m_kind, v5812.m_kind);
if (!rt_eq(v5810, "=")) {
let v5814 = rt_cut(v5810, 0n, 1n);
let v5815 = g_combine(p_t, v5814, v5805, v5812);
v5812 = v5815;
}
let v5816 = g_x64(p_t);
if (v5816) {
module_fn_27(p_t, v5812.m_code, v5805.m_code);
}
let v5818 = rt_concat(v5812.m_code, ";");
let v5819 = g_cat(v5805.m_code, " = ", v5818);
g_emit(p_t, v5819);
}
else {
let v5821 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v5688);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v5824 = rt_lookup(p_t, "scope");
let v5825 = v5824;
let v5826 = g_fresh(p_t);
let v5827 = v5826;
let v5828 = g_key("parent", v5827);
rt_put(p_t, v5828, v5825);
rt_put(p_t, "scope", v5827);
let v5829 = false;
while (true) {
let v5830 = g_peek(p_t);
if (!(!rt_eq(v5830, "}"))) break;
if (v5829) {
g_error(p_t, "unreachable statement");
}
let v5833 = g_statement(p_t);
v5829 = v5833;
}
let v5834 = g_take(p_t);
rt_put(p_t, "scope", v5825);
return v5829;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v5837 = rt_lookup(p_t, "return");
let v5838 = v5837;
let v5839 = "0";
let v5840 = "NULL";
if (!rt_eq(v5838, "Unit")) {
let v5842 = g_typename(v5838);
let v5843 = g_cat("sizeof(", v5842, ")");
v5839 = v5843;
let v5844 = g_managed(v5838);
if (v5844) {
let v5846 = g_typename(v5838);
let v5847 = rt_concat("rt_trace_", v5846);
v5840 = v5847;
}
}
let v5848 = rt_lookup(p_t, "slots");
let v5849 = g_cat("typedef struct { ", v5848, "} ");
let v5850 = g_cat(v5849, p_frameType, ";");
g_declareType(p_t, v5850);
let v5851 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v5852 = v5851;
let v5853 = rt_lookup(p_t, "traces");
let v5854 = g_cat(p_frameType, " *v = p; (void)v; ", v5853);
let v5855 = v5854;
let v5856 = g_cat(v5852, v5855, "}");
g_declareType(p_t, v5856);
let v5857 = g_key("header", p_name);
let v5858 = rt_lookup(p_t, v5857);
let v5859 = rt_concat(v5858, " {");
g_emit(p_t, v5859);
let v5860 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v5861 = v5860;
let v5862 = g_cat("sizeof(", p_frameType, "), trace_");
let v5863 = g_cat(v5862, p_frameType, ", ");
let v5864 = v5863;
let v5865 = rt_concat(v5840, ");");
let v5866 = g_cat(v5839, ", ", v5865);
let v5867 = g_cat(v5861, v5864, v5866);
g_emit(p_t, v5867);
let v5868 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v5868);
let v5869 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v5869);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v5872 = g_key("body", p_name);
let v5873 = rt_lookup(p_t, v5872);
rt_put(p_t, "pos", v5873);
let v5874 = g_key("space", p_name);
let v5875 = rt_lookup(p_t, v5874);
rt_put(p_t, "currentSpace", v5875);
let v5876 = g_key("generic", p_name);
let v5877 = rt_lookup(p_t, v5876);
let v5878 = v5877;
if (!rt_eq(v5878, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v5878);
rt_put(p_t, "concrete", "Generic");
}
else {
let v5881 = g_key("substitution", p_name);
let v5882 = rt_lookup(p_t, v5881);
rt_put(p_t, "typeVar", v5882);
let v5883 = g_key("actual", p_name);
let v5884 = rt_lookup(p_t, v5883);
rt_put(p_t, "concrete", v5884);
}
let v5885 = g_key("fn", p_name);
let v5886 = rt_lookup(p_t, v5885);
let v5887 = v5886;
rt_put(p_t, "return", v5887);
let v5888 = g_fresh(p_t);
rt_put(p_t, "scope", v5888);
let v5889 = 0n;
let v5890 = g_key("param", p_name);
let v5891 = v5890;
let v5892 = g_key("async", p_name);
let v5893 = rt_lookup(p_t, v5892);
let v5894 = v5893;
rt_put(p_t, "suspends", v5894);
let v5895 = g_x64(p_t);
if (v5895) {
if (!rt_eq(v5887, "Unit")) {
let v5898 = module_fn_24(p_t, v5887);
}
module_fn_33(p_t, p_name);
}
let v5899 = g_key("symbol", p_name);
let v5900 = rt_lookup(p_t, v5899);
let v5901 = rt_concat("Frame_", v5900);
let v5902 = v5901;
let v5903 = g_key("symbol", p_name);
let v5904 = rt_lookup(p_t, v5903);
let v5905 = rt_concat("resume_", v5904);
let v5906 = v5905;
let v5907 = g_inFrame(p_t);
if (v5907) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v5909 = g_cat("static void ", v5906, "(Future self) {");
g_emit(p_t, v5909);
let v5910 = rt_concat(v5902, " *f = self->frame; (void)f;");
g_emit(p_t, v5910);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v5912 = g_key("header", p_name);
let v5913 = rt_lookup(p_t, v5912);
let v5914 = rt_concat(v5913, " {");
g_emit(p_t, v5914);
if (!rt_eq(v5894, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v5916 = g_native(p_t);
if (v5916) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v5918 = rt_digits(v5889);
let v5919 = g_key(v5891, v5918);
let v5920 = rt_lookup(p_t, v5919);
if (!(!rt_eq(v5920, ""))) break;
let v5922 = rt_digits(v5889);
let v5923 = g_key(v5891, v5922);
let v5924 = rt_lookup(p_t, v5923);
let v5925 = v5924;
let v5926 = g_parameterKind(p_t, p_name, v5889);
let v5927 = v5926;
let v5928 = rt_concat("p_", v5925);
let v5929 = v5928;
let v5930 = g_localSlot(p_t, v5927, v5929);
let v5931 = v5930;
let v5932 = g_x64(p_t);
if (v5932) {
let v5934 = module_fn_25(p_t, v5927);
v5931 = v5934;
let v5935 = module_fn_26(p_t, v5889);
module_fn_21(p_t, v5931, v5935, false);
}
let v5936 = g_inFrame(p_t);
if (v5936) {
let v5938 = rt_lookup(p_t, "initSlots");
let v5939 = g_cat(v5931, " = ", v5929);
let v5940 = g_cat(v5938, v5939, "; ");
rt_put(p_t, "initSlots", v5940);
}
g_bind(p_t, v5925, v5927, v5931, false);
g_root(p_t, v5927, v5931);
let v5941 = rt_add(v5889, 1n);
v5889 = v5941;
}
let v5942 = g_native(p_t);
if (v5942) {
g_emit(p_t, "rt_collect();");
}
let v5944 = g_x64(p_t);
if (v5944) {
module_fn_36(p_t, v5889);
}
let v5946 = g_block(p_t);
let v5947 = v5946;
let v5948 = !rt_eq(v5887, "Unit");
if (v5948) {
v5948 = (!v5947); }
if (v5948) {
let v5950 = rt_concat("missing return in ", p_name);
g_error(p_t, v5950);
}
if ((!v5947)) {
let v5952 = g_inFrame(p_t);
if (v5952) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v5955 = g_x64(p_t);
if (v5955) {
if ((!v5947)) {
module_fn_38(p_t, "");
}
module_fn_39(p_t);
}
let v5958 = g_inFrame(p_t);
if (v5958) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v5894, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v5961 = g_inFrame(p_t);
let v5962 = v5961;
if (v5962) {
let v5963 = g_parsingTemplate(p_t);
v5962 = (!v5963); }
if (v5962) {
g_taskConstructor(p_t, p_name, v5902, v5906);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v5967 = rt_concat(p_name, "Host");
let v5968 = rt_lookup(p_t, v5967);
if (rt_eq(v5968, "")) {
return "";
}
let v5970 = g_cat("selfhost/", p_name, p_suffix);
let v5971 = rt_resource(v5970);
let v5972 = rt_concat("\n", v5971);
return v5972;
}
function g_extensions(p_t, p_suffix) {
let v5975 = g_extension(p_t, "streams", p_suffix);
let v5976 = g_extension(p_t, "sqlite", p_suffix);
let v5977 = g_extension(p_t, "network", p_suffix);
let v5978 = g_cat(v5975, v5976, v5977);
let v5979 = v5978;
let v5980 = g_extension(p_t, "server", p_suffix);
let v5981 = v5980;
if (!rt_eq(v5981, "")) {
let v5983 = rt_concat("selfhost/channels", p_suffix);
let v5984 = rt_resource(v5983);
let v5985 = g_cat(v5981, "\n", v5984);
v5981 = v5985;
}
let v5986 = g_extension(p_t, "parallel", p_suffix);
let v5987 = g_extension(p_t, "redis", p_suffix);
let v5988 = rt_concat(v5986, v5987);
let v5989 = v5988;
let v5990 = g_extension(p_t, "download", p_suffix);
let v5991 = g_cat(v5979, v5989, v5990);
let v5992 = g_extension(p_t, "scheduler", p_suffix);
let v5993 = g_cat(v5991, v5981, v5992);
return v5993;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
let v5997 = rt_eq(p_mode, "--asm-x64-linux");
if (!v5997) {
let v5998 = g_directTarget(p_mode);
v5997 = v5998; }
if (v5997) {
rt_put(p_t, "machine", "yes");
}
let v6000 = g_directTarget(p_mode);
if (v6000) {
let v6002 = rt_eq(p_mode, "--linux-arm64");
if (!v6002) {
v6002 = rt_eq(p_mode, "--windows-arm64"); }
let v6003 = v6002;
if (!v6003) {
v6003 = rt_eq(p_mode, "--macos-arm64"); }
if (v6003) {
rt_put(p_t, "arm", "yes");
}
let v6005 = rt_eq(p_mode, "--macos-x64");
if (!v6005) {
v6005 = rt_eq(p_mode, "--macos-arm64"); }
if (v6005) {
rt_put(p_t, "darwin", "yes");
}
let v6007 = rt_hasKey(p_t, "arm");
let v6008 = v6007;
if (!v6008) {
let v6009 = rt_hasKey(p_t, "darwin");
v6008 = v6009; }
if (v6008) {
rt_put(p_t, "freestanding", "yes");
}
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_89(p_t);
}
rt_put(p_t, "counter", "0");
let v6011 = rt_eq(p_mode, "--web");
let v6012 = rt_eq(p_mode, "--c");
if (!v6012) {
v6012 = rt_eq(p_mode, "--native"); }
let v6013 = v6012;
if (v6013) {
rt_put(p_t, "native", "yes");
}
if (v6011) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v6016 = g_peek(p_t);
let v6017 = v6016;
let v6018 = !rt_eq(v6017, "");
if (v6018) {
v6018 = !rt_eq(v6017, "enum"); }
let v6019 = v6018;
if (v6019) {
v6019 = !rt_eq(v6017, "async"); }
let v6020 = v6019;
if (v6020) {
v6020 = !rt_eq(v6017, "fn"); }
let v6021 = v6020;
if (v6021) {
v6021 = !rt_eq(v6017, "mod"); }
let v6022 = v6021;
if (v6022) {
v6022 = !rt_eq(v6017, "struct"); }
let v6023 = v6022;
if (v6023) {
v6023 = !rt_eq(v6017, "interface"); }
let v6024 = v6023;
if (v6024) {
v6024 = !rt_eq(v6017, "impl"); }
if (v6024) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v6026 = rt_lookup(p_t, "nextToken");
let v6027 = v6026;
let v6028 = rt_number(v6027);
let v6029 = rt_sub(v6028, 1n);
let v6030 = rt_digits(v6029);
let v6031 = v6030;
rt_put(p_t, v6031, "}");
let v6032 = rt_concat("@", v6027);
let v6033 = rt_concat("@", v6031);
let v6034 = rt_lookup(p_t, v6033);
rt_put(p_t, v6032, v6034);
let v6035 = rt_number(v6027);
let v6036 = rt_add(v6035, 1n);
let v6037 = rt_digits(v6036);
rt_put(p_t, "nextToken", v6037);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v6038 = g_scan(p_t, p_file, "", 0n, false);
let v6039 = v6038;
let v6040 = rt_hasKey(p_t, "imports");
if (v6040) {
let v6042 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v6042);
let v6043 = g_scan(p_t, p_file, "", v6039, false);
v6039 = v6043;
}
let v6044 = rt_hasKey(p_t, "assets");
if (v6044) {
let v6046 = rt_lookup(p_t, "assets");
let v6047 = g_cat("mod assets {\n", v6046, "}");
g_lex(p_t, "<embedded assets>", v6047);
let v6048 = g_scan(p_t, "<embedded assets>", "", v6039, false);
v6039 = v6048;
}
let v6049 = g_standardLibrary(p_t, v6039);
let v6050 = v6049;
let v6051 = rt_lookup(p_t, "fn:main");
let v6052 = !rt_eq(v6051, "Unit");
if (!v6052) {
let v6053 = rt_lookup(p_t, "params:main");
v6052 = !rt_eq(v6053, ""); }
if (v6052) {
g_error(p_t, "expected fn main()");
}
let v6055 = 0n;
let v6056 = rt_digits(v6050);
rt_put(p_t, "count", v6056);
while (true) {
let v6057 = rt_lookup(p_t, "count");
let v6058 = rt_number(v6057);
if (!((v6055<v6058))) break;
let v6060 = rt_digits(v6055);
let v6061 = g_key("function", v6060);
let v6062 = rt_lookup(p_t, v6061);
let v6063 = v6062;
g_body(p_t, v6063);
let v6064 = rt_add(v6055, 1n);
v6055 = v6064;
}
let v6065 = rt_hasKey(p_t, "freestanding");
if (v6065) {
let v6067 = module_fn_142(p_t);
return v6067;
}
let v6068 = module_fn_12(p_t);
if (v6068) {
let v6070 = module_fn_91(p_t);
return v6070;
}
let v6071 = g_x64(p_t);
if (v6071) {
let v6073 = rt_finish(p_t);
let v6074 = rt_concat(v6073, ".section .note.GNU-stack,\"\",@progbits\n");
return v6074;
}
let v6075 = "g_main();";
let v6076 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v6076, "")) {
let v6078 = rt_concat(v6075, " rt_dispatch();");
v6075 = v6078;
}
if (v6013) {
let v6080 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v6075, " return 0; }");
g_emit(p_t, v6080);
let v6081 = rt_lookup(p_t, "types");
let v6082 = rt_lookup(p_t, "prototypes");
let v6083 = rt_concat(v6081, v6082);
let v6084 = v6083;
let v6085 = rt_resource("selfhost/runtime.c");
let v6086 = v6085;
let v6087 = rt_lookup(p_t, "io");
if (rt_eq(v6087, "yes")) {
let v6089 = rt_resource("selfhost/io.c");
let v6090 = g_cat(v6086, "\n", v6089);
v6086 = v6090;
}
let v6091 = rt_lookup(p_t, "serverHost");
let v6092 = !rt_eq(v6091, "");
if (!v6092) {
let v6093 = rt_lookup(p_t, "redisHost");
v6092 = !rt_eq(v6093, ""); }
if (v6092) {
let v6095 = rt_concat("#define GRAN_SERVER 1\n", v6086);
v6086 = v6095;
}
let v6096 = g_extensions(p_t, ".c");
let v6097 = rt_concat(v6086, v6096);
let v6098 = rt_finish(p_t);
let v6099 = rt_concat(v6084, v6098);
let v6100 = g_cat(v6097, "\n", v6099);
return v6100;
}
let v6101 = rt_resource("granlang/core.js");
let v6102 = rt_resource("selfhost/values.js");
let v6103 = g_cat(v6101, "\n", v6102);
let v6104 = v6103;
if (v6011) {
let v6106 = "";
if (!rt_eq(p_css, "")) {
let v6108 = rt_readText(p_css);
v6106 = v6108;
}
let v6109 = rt_lookup(p_t, "fn:update");
let v6110 = !rt_eq(v6109, "Unit");
if (!v6110) {
let v6111 = rt_lookup(p_t, "params:update");
v6110 = !rt_eq(v6111, "Str:Str:"); }
if (v6110) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v6113 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v6114 = g_cat(v6113, v6106, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v6115 = v6114;
let v6116 = rt_resource("granlang/browser.js");
let v6117 = rt_resource("selfhost/wire.js");
let v6118 = g_cat(v6116, "\n", v6117);
let v6119 = g_cat(v6104, "\n", v6118);
let v6120 = v6119;
let v6121 = g_cat(v6115, v6120, "\n");
let v6122 = rt_finish(p_t);
let v6123 = g_cat(v6121, v6122, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v6123;
}
let v6124 = rt_concat("reset(); ", v6075);
g_emit(p_t, v6124);
let v6125 = rt_resource("selfhost/node.js");
let v6126 = v6125;
if (p_debug) {
let v6128 = rt_resource("selfhost/debug.js");
let v6129 = g_cat(v6126, "\n", v6128);
v6126 = v6129;
}
let v6130 = rt_lookup(p_t, "io");
if (rt_eq(v6130, "yes")) {
let v6132 = rt_resource("selfhost/io.js");
let v6133 = g_cat(v6126, "\n", v6132);
v6126 = v6133;
}
let v6134 = g_cat("\"use strict\";\n", v6104, "\n");
let v6135 = g_extensions(p_t, ".js");
let v6136 = rt_concat(v6126, v6135);
let v6137 = rt_finish(p_t);
let v6138 = rt_concat("\n", v6137);
let v6139 = g_cat(v6134, v6136, v6138);
return v6139;
}
function g_embedded(p_out, p_text) {
let v6142 = 0n;
let v6143 = 0n;
while (true) {
let v6144 = rt_bytes(p_text);
if (!((v6142<v6144))) break;
let v6146 = rt_byteAt(p_text, v6142);
let v6147 = v6146;
let v6148 = (v6147==34n);
if (!v6148) {
v6148 = (v6147==92n); }
let v6149 = v6148;
if (!v6149) {
v6149 = (v6147<32n); }
if (v6149) {
let v6151 = rt_cut(p_text, v6143, v6142);
rt_pushText(p_out, v6151);
if ((v6147==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v6147==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v6147==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v6147==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v6147==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v6158 = rt_add(v6142, 1n);
v6143 = v6158;
}
let v6159 = rt_add(v6142, 1n);
v6142 = v6159;
}
let v6160 = rt_cut(p_text, v6143, v6142);
rt_pushText(p_out, v6160);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v6163 = rt_concat(p_dir, "/shared.gran");
let v6164 = rt_readText(v6163);
let v6165 = rt_concat(v6164, "\n");
let v6166 = v6165;
let v6167 = rt_concat(p_dir, "/client.gran");
let v6168 = v6167;
let v6169 = rt_concat(p_dir, "/client.css");
let v6170 = rt_readText(v6168);
let v6171 = rt_concat(v6166, v6170);
let v6172 = rt_dictionary();
let v6173 = g_compile(v6168, "--web", v6169, v6171, false, v6172);
let v6174 = v6173;
let v6175 = rt_dictionary();
let v6176 = v6175;
rt_pushText(v6176, v6166);
rt_pushText(v6176, "fn clientPage() -> Str { return \"");
g_embedded(v6176, v6174);
let v6177 = rt_concat(p_dir, "/portable.gran");
let v6178 = rt_readText(v6177);
rt_pushText(v6176, v6178);
let v6179 = rt_finish(v6176);
return v6179;
}
function g_projectTests(p_dir, p_nativeTests) {
let v6182 = "--js";
let v6183 = rt_independent();
if (v6183) {
let v6185 = rt_machineTarget();
v6182 = v6185;
}
else {
if (p_nativeTests) {
v6182 = "--native";
}
}
let v6187 = 0n;
let v6188 = rt_hostEnter(p_dir);
module_fn_93(v6188);
let v6189 = module_fn_107(".", "test");
let v6190 = v6189;
let v6191 = module_fn_95("tests");
let v6192 = v6191;
let v6193 = 0n;
let v6194 = 0n;
while (true) {
let v6195 = rt_lookup(v6192, "length");
let v6196 = rt_number(v6195);
if (!((v6194<v6196))) break;
let v6198 = rt_digits(v6194);
let v6199 = rt_lookup(v6192, v6198);
let v6200 = v6199;
let v6201 = module_fn_97(v6200);
if (v6201) {
let v6203 = rt_dictionary();
let v6204 = v6203;
let v6205 = rt_readText(v6200);
let v6206 = v6205;
let v6207 = module_fn_109(v6204, v6190);
rt_put(v6204, "imports", v6207);
rt_put(v6204, "testEntry", v6200);
let v6208 = rt_runtimeFree();
if (v6208) {
rt_put(v6204, "freestanding", "yes");
}
let v6210 = g_standaloneDriver();
if (v6210) {
rt_put(v6204, "standalone", "yes");
}
let v6212 = rt_concat("RUN ", v6200);
rt_printStr(v6212);
let v6213 = g_compile(v6200, v6182, "", v6206, false, v6204);
let v6214 = v6213;
let v6215 = rt_hostRunTest(v6214, v6182);
if ((v6215==0n)) {
let v6217 = rt_concat("PASS ", v6200);
rt_printStr(v6217);
}
else {
let v6219 = rt_add(v6187, 1n);
v6187 = v6219;
let v6220 = rt_concat("FAIL ", v6200);
rt_hostError(v6220);
}
let v6221 = rt_add(v6193, 1n);
v6193 = v6221;
}
let v6222 = rt_add(v6194, 1n);
v6194 = v6222;
}
if ((v6193==0n)) {
rt_fail("no GRAN test programs");
}
if ((v6187>0n)) {
let v6225 = rt_digits(v6187);
let v6226 = rt_digits(v6193);
let v6227 = rt_concat(v6226, " failed");
let v6228 = g_cat(v6225, " of ", v6227);
rt_fail(v6228);
}
}
function g_main() {
let v6231 = rt_argument(1n);
let v6232 = v6231;
if (rt_eq(v6232, "--version")) {
let v6234 = g_standaloneDriver();
if (v6234) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (standalone)");
}
else {
let v6236 = rt_runtimeFree();
if (v6236) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (freestanding)");
}
else {
let v6238 = rt_machineTarget();
if (rt_eq(v6238, "--native")) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (native host)");
}
else {
rt_printStr("GRAN self-hosted 1.0.0-testing.0");
}
}
}
return;
}
let v6241 = rt_eq(v6232, "--help");
if (!v6241) {
v6241 = rt_eq(v6232, ""); }
if (v6241) {
rt_printStr("gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
rt_printStr("gran init|lock|test [DIR]");
rt_printStr("gran fetch [DIR] [--from PACKAGE_DIRECTORY]");
rt_printStr("gran check|run FILE.gran|DIR");
rt_printStr("gran build DIR -o OUTPUT [--embed NAME FILE]");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("Desktop targets: --linux-arm64 --windows-arm64 --macos-arm64 --macos-x64 --linux-x64 --windows-x64");
rt_printStr("gran build --freestanding [--standalone] [--linux-x64|--windows-x64] FILE -o OUTPUT");
rt_printStr("--standalone excludes SQLite, outbound DNS and HTTPS. Local HTTPS listeners are supported.");
let v6243 = rt_runtimeFree();
if (v6243) {
rt_printStr("gran build [--native|--web|--windows-x64|--linux-x64] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v6232, "rebuild")) {
let v6247 = 2n;
let v6248 = "";
let v6249 = g_standaloneDriver();
let v6250 = v6249;
let v6251 = rt_argument(v6247);
if (rt_eq(v6251, "--standalone")) {
v6250 = true;
let v6253 = rt_add(v6247, 1n);
v6247 = v6253;
}
let v6254 = rt_argument(v6247);
if (rt_eq(v6254, "--from")) {
let v6256 = rt_add(v6247, 1n);
let v6257 = rt_argument(v6256);
v6248 = v6257;
if (rt_eq(v6248, "")) {
rt_fail("--from requires a trusted source directory");
}
let v6259 = rt_add(v6247, 2n);
v6247 = v6259;
}
let v6260 = rt_argument(v6247);
let v6261 = !rt_eq(v6260, "-o");
if (!v6261) {
let v6262 = rt_add(v6247, 1n);
let v6263 = rt_argument(v6262);
v6261 = rt_eq(v6263, ""); }
let v6264 = v6261;
if (!v6264) {
let v6265 = rt_add(v6247, 2n);
let v6266 = rt_argument(v6265);
v6264 = !rt_eq(v6266, ""); }
if (v6264) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v6268 = rt_machineTarget();
let v6269 = v6268;
if (rt_eq(v6269, "")) {
rt_fail("rebuild requires a native desktop target");
}
let v6271 = rt_dictionary();
let v6272 = v6271;
if (!rt_eq(v6269, "--native")) {
rt_put(v6272, "freestanding", "yes");
}
rt_put(v6272, "compilerSources", "yes");
if (v6250) {
rt_put(v6272, "standalone", "yes");
}
rt_put(v6272, "sourceRoot", v6248);
let v6275 = "selfhost/compiler.gran";
if (rt_eq(v6269, "--native")) {
if (v6250) {
rt_fail("--standalone requires the freestanding x64 compiler");
}
let v6278 = g_kit(v6272, v6275);
let v6279 = g_compile(v6275, v6269, "", v6278, false, v6272);
let v6280 = v6279;
let v6281 = rt_add(v6247, 1n);
let v6282 = rt_argument(v6281);
let v6283 = rt_concat("#define GRAN_NATIVE_HOST 1\n", v6280);
rt_linkNative(v6282, v6283);
}
else {
let v6285 = rt_add(v6247, 1n);
let v6286 = rt_argument(v6285);
let v6287 = g_kit(v6272, v6275);
let v6288 = g_compile(v6275, v6269, "", v6287, false, v6272);
rt_saveHex(v6286, v6288);
}
return;
}
let v6289 = rt_eq(v6232, "init");
if (!v6289) {
v6289 = rt_eq(v6232, "lock"); }
let v6290 = v6289;
if (!v6290) {
v6290 = rt_eq(v6232, "fetch"); }
let v6291 = v6290;
if (!v6291) {
v6291 = rt_eq(v6232, "test"); }
if (v6291) {
let v6293 = rt_argument(2n);
let v6294 = v6293;
if (rt_eq(v6294, "")) {
v6294 = ".";
}
let v6296 = rt_eq(v6232, "fetch");
if (v6296) {
let v6297 = rt_eq(v6294, "--from");
if (!v6297) {
let v6298 = rt_argument(3n);
v6297 = rt_eq(v6298, "--from"); }
v6296 = v6297; }
if (v6296) {
let v6300 = 3n;
if (rt_eq(v6294, "--from")) {
v6294 = ".";
v6300 = 2n;
}
let v6302 = rt_add(v6300, 1n);
let v6303 = rt_argument(v6302);
let v6304 = v6303;
let v6305 = rt_eq(v6304, "");
if (!v6305) {
let v6306 = rt_add(v6300, 2n);
let v6307 = rt_argument(v6306);
v6305 = !rt_eq(v6307, ""); }
let v6308 = v6305;
if (!v6308) {
let v6309 = rt_hostKind(v6304);
v6308 = !rt_eq(v6309, "dir"); }
if (v6308) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v6311 = module_fn_108(v6294, v6232, v6304);
let v6312 = v6311;
return;
}
let v6313 = rt_eq(v6232, "test");
if (v6313) {
v6313 = rt_eq(v6294, "--native"); }
let v6314 = v6313;
if (v6314) {
let v6315 = rt_argument(3n);
v6314 = rt_eq(v6315, ""); }
if (v6314) {
g_projectTests(".", true);
return;
}
let v6317 = rt_argument(3n);
let v6318 = !rt_eq(v6317, "");
if (v6318) {
let v6319 = rt_eq(v6232, "test");
if (v6319) {
let v6320 = rt_argument(3n);
v6319 = rt_eq(v6320, "--native"); }
let v6321 = v6319;
if (v6321) {
let v6322 = rt_argument(4n);
v6321 = rt_eq(v6322, ""); }
v6318 = (!v6321); }
if (v6318) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v6232, "test")) {
let v6325 = rt_argument(3n);
g_projectTests(v6294, rt_eq(v6325, "--native"));
return;
}
if (rt_eq(v6232, "init")) {
module_fn_100(v6294);
}
let v6327 = module_fn_107(v6294, v6232);
let v6328 = v6327;
return;
}
let v6329 = !rt_eq(v6232, "build");
if (v6329) {
v6329 = !rt_eq(v6232, "check"); }
let v6330 = v6329;
if (v6330) {
v6330 = !rt_eq(v6232, "run"); }
let v6331 = v6330;
if (v6331) {
v6331 = !rt_eq(v6232, "debug"); }
if (v6331) {
rt_fail("expected build, check or run (use --help)");
}
let v6333 = "--js";
let v6334 = rt_independent();
let v6335 = v6334;
if (v6335) {
v6335 = !rt_eq(v6232, "debug"); }
if (v6335) {
let v6337 = rt_machineTarget();
v6333 = v6337;
}
let v6338 = "";
let v6339 = "";
let v6340 = "";
let v6341 = false;
let v6342 = false;
let v6343 = false;
let v6344 = g_standaloneDriver();
let v6345 = v6344;
let v6346 = false;
let v6347 = rt_dictionary();
let v6348 = v6347;
let v6349 = 2n;
while (true) {
let v6350 = rt_argument(v6349);
if (!(!rt_eq(v6350, ""))) break;
let v6352 = rt_argument(v6349);
let v6353 = v6352;
let v6354 = rt_eq(v6353, "--web");
if (!v6354) {
v6354 = rt_eq(v6353, "--js"); }
let v6355 = v6354;
if (!v6355) {
v6355 = rt_eq(v6353, "--native"); }
let v6356 = v6355;
if (!v6356) {
v6356 = rt_eq(v6353, "--c"); }
let v6357 = v6356;
if (!v6357) {
v6357 = rt_eq(v6353, "--elf-x64-linux"); }
let v6358 = v6357;
if (!v6358) {
v6358 = rt_eq(v6353, "--asm-x64-linux"); }
let v6359 = v6358;
if (!v6359) {
let v6360 = g_directTarget(v6353);
v6359 = v6360; }
if (v6359) {
v6333 = v6353;
v6346 = true;
}
else {
if (rt_eq(v6353, "--standalone")) {
v6345 = true;
v6343 = true;
}
else {
if (rt_eq(v6353, "--freestanding")) {
v6343 = true;
}
else {
if (rt_eq(v6353, "--embed")) {
let v6365 = rt_add(v6349, 1n);
let v6366 = rt_argument(v6365);
let v6367 = v6366;
let v6368 = rt_add(v6349, 2n);
let v6369 = rt_argument(v6368);
let v6370 = v6369;
let v6371 = module_fn_98(v6367);
let v6372 = (!v6371);
if (!v6372) {
v6372 = rt_eq(v6370, ""); }
if (v6372) {
rt_fail("--embed requires NAME FILE");
}
let v6374 = rt_hasKey(v6348, v6367);
if (v6374) {
let v6376 = rt_concat("duplicate asset ", v6367);
rt_fail(v6376);
}
rt_put(v6348, v6367, v6370);
let v6377 = g_cat("fn ", v6367, "() -> Str { return \"");
rt_pushText(v6348, v6377);
let v6378 = rt_hostReadSmall(v6370);
g_embedded(v6348, v6378);
let v6379 = rt_add(v6349, 2n);
v6349 = v6379;
}
else {
if (rt_eq(v6353, "--fullstack")) {
v6342 = true;
}
else {
if (rt_eq(v6353, "--stdin")) {
v6341 = true;
}
else {
if (rt_eq(v6353, "-o")) {
let v6383 = rt_add(v6349, 1n);
v6349 = v6383;
let v6384 = rt_argument(v6349);
v6339 = v6384;
if (rt_eq(v6339, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v6353, "--css")) {
let v6387 = rt_add(v6349, 1n);
v6349 = v6387;
let v6388 = rt_argument(v6349);
v6340 = v6388;
if (rt_eq(v6340, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v6390 = rt_eq(v6338, "");
if (v6390) {
let v6391 = rt_byteAt(v6353, 0n);
v6390 = (v6391!=45n); }
if (v6390) {
v6338 = v6353;
}
else {
let v6394 = rt_concat("unexpected argument ", v6353);
rt_fail(v6394);
}
}
}
}
}
}
}
}
}
let v6395 = rt_add(v6349, 1n);
v6349 = v6395;
}
let v6396 = rt_eq(v6338, "");
if (v6396) {
v6396 = (!v6341); }
let v6397 = v6396;
if (v6397) {
v6397 = (!v6342); }
let v6398 = v6397;
if (v6398) {
let v6399 = rt_hostKind("gran.json");
v6398 = rt_eq(v6399, "file"); }
if (v6398) {
v6338 = ".";
}
if (rt_eq(v6338, "")) {
rt_fail("missing source path");
}
let v6402 = v6343;
if (v6402) {
let v6403 = rt_eq(v6333, "--native");
if (!v6403) {
v6403 = (!v6346); }
v6402 = v6403; }
let v6404 = v6402;
if (!v6404) {
let v6405 = rt_independent();
let v6406 = v6405;
if (v6406) {
v6406 = rt_eq(v6333, "--native"); }
v6404 = v6406; }
if (v6404) {
let v6408 = rt_machineTarget();
v6333 = v6408;
}
let v6409 = rt_runtimeFree();
let v6410 = v6409;
if (v6410) {
let v6411 = rt_eq(v6333, "--js");
if (!v6411) {
v6411 = rt_eq(v6333, "--c"); }
let v6412 = v6411;
if (!v6412) {
v6412 = rt_eq(v6232, "debug"); }
v6410 = v6412; }
if (v6410) {
rt_fail("this target requires the hosted compiler");
}
let v6414 = v6343;
if (v6414) {
let v6415 = g_directTarget(v6333);
v6414 = (!v6415); }
if (v6414) {
rt_fail("--freestanding needs a native desktop target");
}
let v6417 = !rt_eq(v6340, "");
if (v6417) {
v6417 = !rt_eq(v6333, "--web"); }
if (v6417) {
rt_fail("--css needs --web");
}
let v6419 = rt_eq(v6232, "build");
if (v6419) {
v6419 = rt_eq(v6339, ""); }
if (v6419) {
rt_fail("build requires -o OUTPUT");
}
let v6421 = !rt_eq(v6232, "build");
if (v6421) {
v6421 = !rt_eq(v6339, ""); }
if (v6421) {
rt_fail("-o requires build");
}
let v6423 = rt_eq(v6232, "run");
if (v6423) {
v6423 = !rt_eq(v6333, "--js"); }
let v6424 = v6423;
if (v6424) {
let v6425 = rt_machineTarget();
v6424 = !rt_eq(v6333, v6425); }
if (v6424) {
rt_fail("run requires JS or the current native platform");
}
let v6427 = rt_eq(v6232, "debug");
if (v6427) {
v6427 = !rt_eq(v6333, "--js"); }
if (v6427) {
rt_fail("debug uses JS");
}
let v6429 = "";
let v6430 = rt_dictionary();
let v6431 = v6430;
let v6432 = v6343;
if (!v6432) {
let v6433 = rt_runtimeFree();
let v6434 = v6433;
if (v6434) {
let v6435 = g_directTarget(v6333);
v6434 = v6435; }
v6432 = v6434; }
if (v6432) {
rt_put(v6431, "freestanding", "yes");
}
if (v6345) {
rt_put(v6431, "standalone", "yes");
}
let v6438 = rt_finish(v6348);
let v6439 = v6438;
if (!rt_eq(v6439, "")) {
let v6441 = v6341;
if (!v6441) {
v6441 = rt_eq(v6333, "--web"); }
let v6442 = v6441;
if (!v6442) {
v6442 = rt_eq(v6333, "--elf-x64-linux"); }
if (v6442) {
rt_fail("incompatible --embed target");
}
rt_put(v6431, "assets", v6439);
}
if (v6342) {
let v6445 = v6341;
if (!v6445) {
v6445 = !rt_eq(v6340, ""); }
let v6446 = v6445;
if (!v6446) {
v6446 = rt_eq(v6333, "--web"); }
let v6447 = v6446;
if (!v6447) {
v6447 = rt_eq(v6232, "debug"); }
if (v6447) {
rt_fail("incompatible full-stack flags");
}
let v6449 = g_fullstack(v6338);
v6429 = v6449;
let v6450 = rt_concat(v6338, "/portable.gran");
v6338 = v6450;
}
else {
if (v6341) {
if (!rt_eq(v6232, "check")) {
rt_fail("--stdin requires check");
}
let v6453 = rt_hostRead(v6431, "", true);
v6429 = v6453;
let v6454 = rt_hasKey(v6431, "error");
if (v6454) {
let v6456 = rt_lookup(v6431, "error");
rt_fail(v6456);
}
}
else {
let v6457 = rt_hostKind(v6338);
if (rt_eq(v6457, "dir")) {
if (rt_eq(v6333, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v6460 = module_fn_107(v6338, v6232);
let v6461 = v6460;
let v6462 = rt_concat(v6338, "/main.gran");
v6338 = v6462;
let v6463 = rt_readText(v6338);
v6429 = v6463;
let v6464 = module_fn_109(v6431, v6461);
rt_put(v6431, "imports", v6464);
}
else {
let v6466 = rt_readText(v6338);
v6429 = v6466;
}
}
}
let v6467 = g_compile(v6338, v6333, v6340, v6429, rt_eq(v6232, "debug"), v6431);
let v6468 = v6467;
if (rt_eq(v6333, "--elf-x64-linux")) {
module_fn_11(v6338, v6429, v6339);
return;
}
if (rt_eq(v6232, "check")) {
return;
}
let v6471 = g_directTarget(v6333);
if (v6471) {
if (rt_eq(v6232, "run")) {
rt_runImage(v6468);
}
else {
rt_saveHex(v6339, v6468);
}
return;
}
let v6475 = rt_eq(v6232, "run");
if (v6475) {
v6475 = rt_eq(v6333, "--native"); }
if (v6475) {
rt_runImage(v6468);
return;
}
let v6477 = rt_eq(v6232, "run");
if (!v6477) {
v6477 = rt_eq(v6232, "debug"); }
if (v6477) {
rt_executeJS(v6468);
return;
}
if (rt_eq(v6333, "--native")) {
rt_linkNative(v6339, v6468);
}
else {
rt_saveText(v6339, v6468);
}
}
function module_fn_235(p_id, p_suffix) {
let v6483 = rt_digits(p_id);
let v6484 = rt_concat(v6483, ":");
let v6485 = rt_concat(v6484, p_suffix);
return v6485;
}
function module_fn_236(p_doc, p_id) {
let v6488 = module_fn_235(p_id, "kind");
let v6489 = rt_lookup(p_doc, v6488);
return v6489;
}
function module_fn_237(p_doc, p_id) {
let v6492 = module_fn_235(p_id, "value");
let v6493 = rt_lookup(p_doc, v6492);
return v6493;
}
function module_fn_238(p_doc, p_id) {
let v6496 = module_fn_235(p_id, "size");
let v6497 = rt_lookup(p_doc, v6496);
let v6498 = v6497;
if (rt_eq(v6498, "")) {
return 0n;
}
let v6500 = rt_number(v6498);
return v6500;
}
function module_fn_239(p_doc, p_id, p_index) {
let v6503 = (p_index<0n);
if (!v6503) {
let v6504 = module_fn_238(p_doc, p_id);
v6503 = (p_index>=v6504); }
if (v6503) {
let v6506 = rt_neg(1n);
return v6506;
}
let v6507 = rt_digits(p_index);
let v6508 = module_fn_235(p_id, v6507);
let v6509 = rt_lookup(p_doc, v6508);
let v6510 = rt_number(v6509);
return v6510;
}
function module_fn_240(p_doc, p_id, p_index) {
let v6513 = module_fn_239(p_doc, p_id, p_index);
let v6514 = module_fn_235(v6513, "key");
let v6515 = rt_lookup(p_doc, v6514);
return v6515;
}
function module_fn_241(p_doc, p_id, p_key) {
let v6518 = rt_concat(":", p_key);
let v6519 = module_fn_235(p_id, v6518);
let v6520 = rt_lookup(p_doc, v6519);
let v6521 = v6520;
if (rt_eq(v6521, "")) {
let v6523 = rt_neg(1n);
return v6523;
}
let v6524 = rt_number(v6521);
return v6524;
}
function module_fn_242(p_s, p_i, p_message) {
let v6527 = 1n;
let v6528 = 1n;
let v6529 = 0n;
while (true) {
if (!((v6529<p_i))) break;
let v6531 = rt_byteAt(p_s, v6529);
let v6532 = v6531;
let v6533 = (v6532==13n);
if (!v6533) {
v6533 = (v6532==10n); }
if (v6533) {
let v6535 = (v6532!=10n);
if (!v6535) {
let v6536 = rt_sub(v6529, 1n);
let v6537 = rt_byteAt(p_s, v6536);
v6535 = (v6537!=13n); }
if (v6535) {
let v6539 = rt_add(v6527, 1n);
v6527 = v6539;
}
v6528 = 1n;
}
else {
let v6541 = rt_add(v6528, 1n);
v6528 = v6541;
}
let v6542 = rt_add(v6529, 1n);
v6529 = v6542;
}
let v6543 = rt_digits(v6527);
let v6544 = rt_concat("JSON ", v6543);
let v6545 = rt_digits(v6528);
let v6546 = rt_concat(":", v6545);
let v6547 = rt_concat(": ", p_message);
let v6548 = rt_concat(v6546, v6547);
let v6549 = rt_concat(v6544, v6548);
return v6549;
}
function module_fn_243(p_s, p_pos) {
let v6552 = p_pos;
while (true) {
if (!(true)) break;
let v6554 = rt_byteAt(p_s, v6552);
let v6555 = v6554;
let v6556 = (v6555!=32n);
if (v6556) {
v6556 = (v6555!=9n); }
let v6557 = v6556;
if (v6557) {
v6557 = (v6555!=10n); }
let v6558 = v6557;
if (v6558) {
v6558 = (v6555!=13n); }
if (v6558) {
return v6552;
}
let v6560 = rt_add(v6552, 1n);
v6552 = v6560;
}
return v6552;
}
function module_fn_244(p_s, p_start) {
let v6563 = 0n;
let v6564 = p_start;
while (true) {
let v6565 = rt_add(p_start, 4n);
if (!((v6564<v6565))) break;
let v6567 = rt_byteAt(p_s, v6564);
let v6568 = v6567;
let v6569 = rt_mul(v6563, 16n);
v6563 = v6569;
let v6570 = (v6568>=48n);
if (v6570) {
v6570 = (v6568<=57n); }
if (v6570) {
let v6572 = rt_sub(v6568, 48n);
let v6573 = rt_add(v6563, v6572);
v6563 = v6573;
}
else {
let v6574 = (v6568>=65n);
if (v6574) {
v6574 = (v6568<=70n); }
if (v6574) {
let v6576 = rt_sub(v6568, 55n);
let v6577 = rt_add(v6563, v6576);
v6563 = v6577;
}
else {
let v6578 = (v6568>=97n);
if (v6578) {
v6578 = (v6568<=102n); }
if (v6578) {
let v6580 = rt_sub(v6568, 87n);
let v6581 = rt_add(v6563, v6580);
v6563 = v6581;
}
else {
let v6583 = module_fn_242(p_s, v6564, "expected four hex digits");
let v6584 = ({ok:false,err:v6583});
return v6584;
}
}
}
let v6585 = rt_add(v6564, 1n);
v6564 = v6585;
}
let v6586 = ({ok:true,val:v6563});
return v6586;
}
function module_fn_245(p_s, p_start, p_out) {
let v6589 = rt_byteAt(p_s, p_start);
if ((v6589!=34n)) {
let v6591 = module_fn_242(p_s, p_start, "expected quoted key");
let v6592 = ({ok:false,err:v6591});
return v6592;
}
let v6593 = rt_add(p_start, 1n);
let v6594 = v6593;
let v6595 = v6594;
while (true) {
let v6596 = rt_bytes(p_s);
if (!((v6594<v6596))) break;
let v6598 = rt_byteAt(p_s, v6594);
let v6599 = v6598;
if ((v6599==34n)) {
let v6601 = rt_cut(p_s, v6595, v6594);
rt_pushText(p_out, v6601);
let v6602 = rt_add(v6594, 1n);
let v6603 = ({ok:true,val:v6602});
return v6603;
}
if ((v6599<32n)) {
let v6605 = module_fn_242(p_s, v6594, "control character in string");
let v6606 = ({ok:false,err:v6605});
return v6606;
}
if ((v6599==92n)) {
let v6608 = rt_cut(p_s, v6595, v6594);
rt_pushText(p_out, v6608);
let v6609 = rt_add(v6594, 1n);
v6594 = v6609;
let v6610 = rt_byteAt(p_s, v6594);
let v6611 = v6610;
let v6612 = (v6611==34n);
if (!v6612) {
v6612 = (v6611==92n); }
let v6613 = v6612;
if (!v6613) {
v6613 = (v6611==47n); }
if (v6613) {
let v6615 = rt_scalarText(v6611);
rt_pushText(p_out, v6615);
}
else {
if ((v6611==98n)) {
let v6617 = rt_scalarText(8n);
rt_pushText(p_out, v6617);
}
else {
if ((v6611==102n)) {
let v6619 = rt_scalarText(12n);
rt_pushText(p_out, v6619);
}
else {
if ((v6611==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v6611==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v6611==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v6611==117n)) {
let v6624 = rt_add(v6594, 1n);
let v6625 = module_fn_244(p_s, v6624);
if (!v6625.ok) {
return ({ok:false,err:v6625.err});
}
let v6626 = v6625.val;
let v6627 = rt_add(v6594, 4n);
v6594 = v6627;
let v6628 = v6626;
let v6629 = (v6626>=55296n);
if (v6629) {
v6629 = (v6626<=56319n); }
if (v6629) {
let v6631 = rt_add(v6594, 1n);
let v6632 = rt_byteAt(p_s, v6631);
let v6633 = (v6632!=92n);
if (!v6633) {
let v6634 = rt_add(v6594, 2n);
let v6635 = rt_byteAt(p_s, v6634);
v6633 = (v6635!=117n); }
if (v6633) {
let v6637 = rt_add(v6594, 1n);
let v6638 = module_fn_242(p_s, v6637, "expected low surrogate");
let v6639 = ({ok:false,err:v6638});
return v6639;
}
let v6640 = rt_add(v6594, 3n);
let v6641 = module_fn_244(p_s, v6640);
if (!v6641.ok) {
return ({ok:false,err:v6641.err});
}
let v6642 = v6641.val;
let v6643 = (v6642<56320n);
if (!v6643) {
v6643 = (v6642>57343n); }
if (v6643) {
let v6645 = rt_add(v6594, 3n);
let v6646 = module_fn_242(p_s, v6645, "invalid low surrogate");
let v6647 = ({ok:false,err:v6646});
return v6647;
}
let v6648 = rt_sub(v6626, 55296n);
let v6649 = rt_mul(v6648, 1024n);
let v6650 = rt_add(65536n, v6649);
let v6651 = rt_add(v6650, v6642);
let v6652 = rt_sub(v6651, 56320n);
v6628 = v6652;
let v6653 = rt_add(v6594, 6n);
v6594 = v6653;
}
else {
let v6654 = (v6626>=56320n);
if (v6654) {
v6654 = (v6626<=57343n); }
if (v6654) {
let v6656 = rt_sub(v6594, 3n);
let v6657 = module_fn_242(p_s, v6656, "unpaired surrogate");
let v6658 = ({ok:false,err:v6657});
return v6658;
}
}
if ((v6628==0n)) {
let v6660 = rt_sub(v6594, 3n);
let v6661 = module_fn_242(p_s, v6660, "NUL is not supported in GRAN text");
let v6662 = ({ok:false,err:v6661});
return v6662;
}
let v6663 = rt_scalarText(v6628);
rt_pushText(p_out, v6663);
}
else {
let v6665 = module_fn_242(p_s, v6594, "invalid escape");
let v6666 = ({ok:false,err:v6665});
return v6666;
}
}
}
}
}
}
}
let v6667 = rt_add(v6594, 1n);
v6595 = v6667;
}
let v6668 = rt_add(v6594, 1n);
v6594 = v6668;
}
let v6669 = module_fn_242(p_s, v6594, "unterminated string");
let v6670 = ({ok:false,err:v6669});
return v6670;
}
function module_fn_246(p_b) {
let v6673 = (p_b>=48n);
if (v6673) {
v6673 = (p_b<=57n); }
return v6673;
}
function module_fn_247(p_s, p_start) {
let v6676 = p_start;
let v6677 = rt_byteAt(p_s, v6676);
if ((v6677==45n)) {
let v6679 = rt_add(v6676, 1n);
v6676 = v6679;
}
let v6680 = rt_byteAt(p_s, v6676);
let v6681 = module_fn_246(v6680);
if ((!v6681)) {
let v6683 = module_fn_242(p_s, v6676, "expected digit");
let v6684 = ({ok:false,err:v6683});
return v6684;
}
let v6685 = rt_byteAt(p_s, v6676);
if ((v6685==48n)) {
let v6687 = rt_add(v6676, 1n);
v6676 = v6687;
}
else {
while (true) {
let v6689 = rt_byteAt(p_s, v6676);
let v6690 = module_fn_246(v6689);
if (!(v6690)) break;
let v6692 = rt_add(v6676, 1n);
v6676 = v6692;
}
}
let v6693 = rt_byteAt(p_s, v6676);
if ((v6693==46n)) {
let v6695 = rt_add(v6676, 1n);
v6676 = v6695;
let v6696 = rt_byteAt(p_s, v6676);
let v6697 = module_fn_246(v6696);
if ((!v6697)) {
let v6699 = module_fn_242(p_s, v6676, "expected fractional digit");
let v6700 = ({ok:false,err:v6699});
return v6700;
}
while (true) {
let v6701 = rt_byteAt(p_s, v6676);
let v6702 = module_fn_246(v6701);
if (!(v6702)) break;
let v6704 = rt_add(v6676, 1n);
v6676 = v6704;
}
}
let v6705 = rt_byteAt(p_s, v6676);
let v6706 = (v6705==69n);
if (!v6706) {
let v6707 = rt_byteAt(p_s, v6676);
v6706 = (v6707==101n); }
if (v6706) {
let v6709 = rt_add(v6676, 1n);
v6676 = v6709;
let v6710 = rt_byteAt(p_s, v6676);
let v6711 = (v6710==43n);
if (!v6711) {
let v6712 = rt_byteAt(p_s, v6676);
v6711 = (v6712==45n); }
if (v6711) {
let v6714 = rt_add(v6676, 1n);
v6676 = v6714;
}
let v6715 = rt_byteAt(p_s, v6676);
let v6716 = module_fn_246(v6715);
if ((!v6716)) {
let v6718 = module_fn_242(p_s, v6676, "expected exponent digit");
let v6719 = ({ok:false,err:v6718});
return v6719;
}
while (true) {
let v6720 = rt_byteAt(p_s, v6676);
let v6721 = module_fn_246(v6720);
if (!(v6721)) break;
let v6723 = rt_add(v6676, 1n);
v6676 = v6723;
}
}
let v6724 = ({ok:true,val:v6676});
return v6724;
}
function module_fn_248(p_doc, p_s, p_start, p_depth) {
let v6727 = rt_lookup(p_doc, "next");
let v6728 = rt_number(v6727);
let v6729 = v6728;
let v6730 = rt_add(v6729, 1n);
let v6731 = rt_digits(v6730);
rt_put(p_doc, "next", v6731);
let v6732 = rt_byteAt(p_s, p_start);
let v6733 = v6732;
let v6734 = p_start;
let v6735 = (v6733==123n);
if (!v6735) {
v6735 = (v6733==91n); }
if (v6735) {
if ((p_depth>=64n)) {
let v6738 = module_fn_242(p_s, v6734, "nesting exceeds 64 containers");
let v6739 = ({ok:false,err:v6738});
return v6739;
}
let v6740 = (v6733==123n);
if (v6740) {
let v6742 = module_fn_235(v6729, "kind");
rt_put(p_doc, v6742, "object");
}
else {
let v6744 = module_fn_235(v6729, "kind");
rt_put(p_doc, v6744, "array");
}
let v6745 = rt_add(v6734, 1n);
let v6746 = module_fn_243(p_s, v6745);
v6734 = v6746;
let v6747 = 0n;
while (true) {
let v6748 = rt_byteAt(p_s, v6734);
let v6749 = rt_add(v6733, 2n);
if (!((v6748!=v6749))) break;
if ((v6747>0n)) {
let v6752 = rt_byteAt(p_s, v6734);
if ((v6752!=44n)) {
let v6754 = module_fn_242(p_s, v6734, "expected comma or closing delimiter");
let v6755 = ({ok:false,err:v6754});
return v6755;
}
let v6756 = rt_add(v6734, 1n);
let v6757 = module_fn_243(p_s, v6756);
v6734 = v6757;
}
let v6758 = rt_lookup(p_doc, "next");
let v6759 = rt_number(v6758);
let v6760 = v6759;
if (v6740) {
let v6762 = rt_dictionary();
let v6763 = v6762;
let v6764 = module_fn_245(p_s, v6734, v6763);
if (!v6764.ok) {
return ({ok:false,err:v6764.err});
}
let v6765 = v6764.val;
let v6766 = rt_finish(v6763);
let v6767 = v6766;
let v6768 = module_fn_241(p_doc, v6729, v6767);
if ((v6768>=0n)) {
let v6770 = module_fn_242(p_s, v6734, "duplicate object key");
let v6771 = ({ok:false,err:v6770});
return v6771;
}
let v6772 = rt_concat(":", v6767);
let v6773 = module_fn_235(v6729, v6772);
let v6774 = rt_digits(v6760);
rt_put(p_doc, v6773, v6774);
let v6775 = module_fn_235(v6760, "key");
rt_put(p_doc, v6775, v6767);
let v6776 = module_fn_243(p_s, v6765);
v6734 = v6776;
let v6777 = rt_byteAt(p_s, v6734);
if ((v6777!=58n)) {
let v6779 = module_fn_242(p_s, v6734, "expected colon after key");
let v6780 = ({ok:false,err:v6779});
return v6780;
}
let v6781 = rt_add(v6734, 1n);
let v6782 = module_fn_243(p_s, v6781);
v6734 = v6782;
}
let v6783 = rt_digits(v6747);
let v6784 = module_fn_235(v6729, v6783);
let v6785 = rt_digits(v6760);
rt_put(p_doc, v6784, v6785);
let v6786 = rt_add(p_depth, 1n);
let v6787 = module_fn_248(p_doc, p_s, v6734, v6786);
if (!v6787.ok) {
return ({ok:false,err:v6787.err});
}
let v6788 = v6787.val;
let v6789 = module_fn_243(p_s, v6788);
v6734 = v6789;
let v6790 = rt_add(v6747, 1n);
v6747 = v6790;
}
let v6791 = module_fn_235(v6729, "size");
let v6792 = rt_digits(v6747);
rt_put(p_doc, v6791, v6792);
let v6793 = rt_add(v6734, 1n);
let v6794 = ({ok:true,val:v6793});
return v6794;
}
if ((v6733==34n)) {
let v6796 = rt_dictionary();
let v6797 = v6796;
let v6798 = module_fn_245(p_s, v6734, v6797);
if (!v6798.ok) {
return ({ok:false,err:v6798.err});
}
let v6799 = v6798.val;
let v6800 = module_fn_235(v6729, "kind");
rt_put(p_doc, v6800, "string");
let v6801 = module_fn_235(v6729, "value");
let v6802 = rt_finish(v6797);
rt_put(p_doc, v6801, v6802);
let v6803 = ({ok:true,val:v6799});
return v6803;
}
let v6804 = (v6733==45n);
if (!v6804) {
let v6805 = module_fn_246(v6733);
v6804 = v6805; }
if (v6804) {
let v6807 = module_fn_247(p_s, v6734);
if (!v6807.ok) {
return ({ok:false,err:v6807.err});
}
let v6808 = v6807.val;
let v6809 = module_fn_235(v6729, "kind");
rt_put(p_doc, v6809, "number");
let v6810 = module_fn_235(v6729, "value");
let v6811 = rt_cut(p_s, v6734, v6808);
rt_put(p_doc, v6810, v6811);
let v6812 = ({ok:true,val:v6808});
return v6812;
}
let v6813 = "null";
if ((v6733==116n)) {
v6813 = "true";
}
else {
if ((v6733==102n)) {
v6813 = "false";
}
else {
if ((v6733!=110n)) {
let v6817 = module_fn_242(p_s, v6734, "expected JSON value");
let v6818 = ({ok:false,err:v6817});
return v6818;
}
}
}
while (true) {
let v6819 = rt_sub(v6734, p_start);
let v6820 = rt_bytes(v6813);
if (!((v6819<v6820))) break;
let v6822 = rt_byteAt(p_s, v6734);
let v6823 = rt_sub(v6734, p_start);
let v6824 = rt_byteAt(v6813, v6823);
if ((v6822!=v6824)) {
let v6826 = module_fn_242(p_s, v6734, "invalid literal");
let v6827 = ({ok:false,err:v6826});
return v6827;
}
let v6828 = rt_add(v6734, 1n);
v6734 = v6828;
}
if ((v6733==110n)) {
let v6830 = module_fn_235(v6729, "kind");
rt_put(p_doc, v6830, "null");
}
else {
let v6832 = module_fn_235(v6729, "kind");
rt_put(p_doc, v6832, "bool");
}
let v6833 = module_fn_235(v6729, "value");
rt_put(p_doc, v6833, v6813);
let v6834 = ({ok:true,val:v6734});
return v6834;
}
function module_fn_249(p_s) {
let v6837 = rt_dictionary();
let v6838 = v6837;
rt_put(v6838, "next", "0");
let v6839 = module_fn_243(p_s, 0n);
let v6840 = module_fn_248(v6838, p_s, v6839, 0n);
if (!v6840.ok) {
return ({ok:false,err:v6840.err});
}
let v6841 = v6840.val;
let v6842 = module_fn_243(p_s, v6841);
let v6843 = v6842;
let v6844 = rt_bytes(p_s);
if ((v6843!=v6844)) {
let v6846 = module_fn_242(p_s, v6843, "unexpected trailing data");
let v6847 = ({ok:false,err:v6846});
return v6847;
}
let v6848 = ({ok:true,val:v6838});
return v6848;
}
function module_fn_250(p_s) {
let v6851 = rt_dictionary();
let v6852 = v6851;
let v6853 = "0123456789abcdef";
rt_pushText(v6852, "\"");
let v6854 = 0n;
let v6855 = 0n;
while (true) {
let v6856 = rt_bytes(p_s);
if (!((v6854<v6856))) break;
let v6858 = rt_byteAt(p_s, v6854);
let v6859 = v6858;
let v6860 = (v6859==34n);
if (!v6860) {
v6860 = (v6859==92n); }
let v6861 = v6860;
if (!v6861) {
v6861 = (v6859<32n); }
if (v6861) {
let v6863 = rt_cut(p_s, v6855, v6854);
rt_pushText(v6852, v6863);
rt_pushText(v6852, "\\");
if ((v6859==10n)) {
rt_pushText(v6852, "n");
}
else {
if ((v6859==13n)) {
rt_pushText(v6852, "r");
}
else {
if ((v6859==9n)) {
rt_pushText(v6852, "t");
}
else {
if ((v6859<32n)) {
rt_pushText(v6852, "u00");
let v6868 = rt_div(v6859, 16n);
let v6869 = rt_div(v6859, 16n);
let v6870 = rt_add(v6869, 1n);
let v6871 = rt_cut(v6853, v6868, v6870);
rt_pushText(v6852, v6871);
let v6872 = rt_rem(v6859, 16n);
let v6873 = rt_rem(v6859, 16n);
let v6874 = rt_add(v6873, 1n);
let v6875 = rt_cut(v6853, v6872, v6874);
rt_pushText(v6852, v6875);
}
else {
let v6877 = rt_scalarText(v6859);
rt_pushText(v6852, v6877);
}
}
}
}
let v6878 = rt_add(v6854, 1n);
v6855 = v6878;
}
let v6879 = rt_add(v6854, 1n);
v6854 = v6879;
}
let v6880 = rt_cut(p_s, v6855, v6854);
rt_pushText(v6852, v6880);
rt_pushText(v6852, "\"");
let v6881 = rt_finish(v6852);
return v6881;
}
function module_fn_251(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v6885 = [];
return v6885;
}
let v6886 = rt_add(p_start, 1n);
if ((v6886==p_end)) {
let v6888 = [p_start];
return v6888;
}
let v6889 = rt_sub(p_end, p_start);
let v6890 = rt_div(v6889, 2n);
let v6891 = rt_add(p_start, v6890);
let v6892 = v6891;
let v6893 = module_fn_251(p_doc, p_id, p_start, v6892);
let v6894 = v6893;
let v6895 = module_fn_251(p_doc, p_id, v6892, p_end);
let v6896 = v6895;
let v6897 = 0n;
let v6898 = 0n;
let v6899 = [];
let v6900 = v6899;
while (true) {
let v6901 = rt_len(v6894);
let v6902 = (v6897<v6901);
if (!v6902) {
let v6903 = rt_len(v6896);
v6902 = (v6898<v6903); }
if (!(v6902)) break;
let v6905 = rt_len(v6896);
let v6906 = (v6898==v6905);
if (!v6906) {
let v6907 = rt_len(v6894);
let v6908 = (v6897<v6907);
if (v6908) {
let v6909 = rt_index(v6894, v6897);
let v6910 = module_fn_240(p_doc, p_id, v6909);
let v6911 = rt_index(v6896, v6898);
let v6912 = module_fn_240(p_doc, p_id, v6911);
let v6913 = rt_compareText(v6910, v6912);
v6908 = (v6913<0n); }
v6906 = v6908; }
if (v6906) {
let v6915 = rt_index(v6894, v6897);
let v6916 = rt_append(v6900, v6915);
v6900 = v6916;
let v6917 = rt_add(v6897, 1n);
v6897 = v6917;
}
else {
let v6919 = rt_index(v6896, v6898);
let v6920 = rt_append(v6900, v6919);
v6900 = v6920;
let v6921 = rt_add(v6898, 1n);
v6898 = v6921;
}
}
return v6900;
}
function module_fn_252(p_doc, p_id, p_out, p_depth) {
let v6924 = module_fn_236(p_doc, p_id);
let v6925 = v6924;
let v6926 = rt_eq(v6925, "array");
if (!v6926) {
v6926 = rt_eq(v6925, "object"); }
if (v6926) {
if ((p_depth>=64n)) {
let v6929 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v6929;
}
let v6930 = rt_eq(v6925, "object");
let v6931 = [];
let v6932 = v6931;
if (v6930) {
let v6934 = module_fn_238(p_doc, p_id);
let v6935 = module_fn_251(p_doc, p_id, 0n, v6934);
v6932 = v6935;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v6937 = 0n;
while (true) {
let v6938 = module_fn_238(p_doc, p_id);
if (!((v6937<v6938))) break;
if ((v6937>0n)) {
rt_pushText(p_out, ",");
}
let v6941 = v6937;
if (v6930) {
let v6943 = rt_index(v6932, v6937);
v6941 = v6943;
let v6944 = module_fn_240(p_doc, p_id, v6941);
let v6945 = module_fn_250(v6944);
rt_pushText(p_out, v6945);
rt_pushText(p_out, ":");
}
let v6946 = module_fn_239(p_doc, p_id, v6941);
let v6947 = rt_add(p_depth, 1n);
let v6948 = module_fn_252(p_doc, v6946, p_out, v6947);
if (!v6948.ok) {
return ({ok:false,err:v6948.err});
}
let v6949 = v6948.val;
let v6950 = rt_add(v6937, 1n);
v6937 = v6950;
}
if (v6930) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v6925, "string")) {
let v6954 = module_fn_237(p_doc, p_id);
let v6955 = module_fn_250(v6954);
rt_pushText(p_out, v6955);
}
else {
let v6956 = rt_eq(v6925, "number");
if (!v6956) {
v6956 = rt_eq(v6925, "bool"); }
let v6957 = v6956;
if (!v6957) {
v6957 = rt_eq(v6925, "null"); }
if (v6957) {
let v6959 = module_fn_237(p_doc, p_id);
rt_pushText(p_out, v6959);
}
else {
let v6961 = ({ok:false,err:"invalid JSON node"});
return v6961;
}
}
}
let v6962 = ({ok:true,val:true});
return v6962;
}
function module_fn_253(p_doc) {
let v6965 = rt_dictionary();
let v6966 = v6965;
let v6967 = module_fn_252(p_doc, 0n, v6966, 0n);
if (!v6967.ok) {
return ({ok:false,err:v6967.err});
}
let v6968 = v6967.val;
let v6969 = rt_finish(v6966);
let v6970 = ({ok:true,val:v6969});
return v6970;
}
function module_fn_254(p_doc, p_parent, p_key, p_tag, p_text) {
let v6973 = module_fn_236(p_doc, p_parent);
let v6974 = v6973;
let v6975 = !rt_eq(v6974, "object");
if (v6975) {
v6975 = !rt_eq(v6974, "array"); }
if (v6975) {
let v6977 = ({ok:false,err:"expected container"});
return v6977;
}
let v6978 = rt_eq(v6974, "object");
if (v6978) {
let v6979 = module_fn_241(p_doc, p_parent, p_key);
v6978 = (v6979>=0n); }
if (v6978) {
let v6981 = ({ok:false,err:"duplicate object key"});
return v6981;
}
if (rt_eq(p_tag, "number")) {
let v6983 = module_fn_247(p_text, 0n);
if (!v6983.ok) {
return ({ok:false,err:v6983.err});
}
let v6984 = v6983.val;
let v6985 = rt_bytes(p_text);
if ((v6984!=v6985)) {
let v6987 = ({ok:false,err:"invalid JSON number"});
return v6987;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v6989 = !rt_eq(p_text, "true");
if (v6989) {
v6989 = !rt_eq(p_text, "false"); }
if (v6989) {
let v6991 = ({ok:false,err:"invalid JSON boolean"});
return v6991;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v6994 = ({ok:false,err:"expected null"});
return v6994;
}
}
else {
let v6995 = !rt_eq(p_tag, "string");
if (v6995) {
v6995 = !rt_eq(p_tag, "array"); }
let v6996 = v6995;
if (v6996) {
v6996 = !rt_eq(p_tag, "object"); }
if (v6996) {
let v6998 = ({ok:false,err:"invalid JSON type"});
return v6998;
}
}
}
}
let v6999 = rt_lookup(p_doc, "next");
let v7000 = rt_number(v6999);
let v7001 = v7000;
let v7002 = rt_add(v7001, 1n);
let v7003 = rt_digits(v7002);
rt_put(p_doc, "next", v7003);
let v7004 = module_fn_238(p_doc, p_parent);
let v7005 = v7004;
let v7006 = rt_digits(v7005);
let v7007 = module_fn_235(p_parent, v7006);
let v7008 = rt_digits(v7001);
rt_put(p_doc, v7007, v7008);
let v7009 = module_fn_235(p_parent, "size");
let v7010 = rt_add(v7005, 1n);
let v7011 = rt_digits(v7010);
rt_put(p_doc, v7009, v7011);
if (rt_eq(v6974, "object")) {
let v7013 = rt_concat(":", p_key);
let v7014 = module_fn_235(p_parent, v7013);
let v7015 = rt_digits(v7001);
rt_put(p_doc, v7014, v7015);
let v7016 = module_fn_235(v7001, "key");
rt_put(p_doc, v7016, p_key);
}
let v7017 = module_fn_235(v7001, "kind");
rt_put(p_doc, v7017, p_tag);
let v7018 = rt_eq(p_tag, "object");
if (!v7018) {
v7018 = rt_eq(p_tag, "array"); }
if (v7018) {
let v7020 = module_fn_235(v7001, "size");
rt_put(p_doc, v7020, "0");
}
else {
let v7022 = module_fn_235(v7001, "value");
rt_put(p_doc, v7022, p_text);
}
let v7023 = ({ok:true,val:v7001});
return v7023;
}
function module_fn_255(p_doc, p_id, p_text) {
let v7026 = module_fn_236(p_doc, p_id);
if (!rt_eq(v7026, "string")) {
return false;
}
let v7028 = module_fn_235(p_id, "value");
rt_put(p_doc, v7028, p_text);
return true;
}
function module_fn_256(p_s, p_i) {
let v7031 = rt_byteAt(p_s, p_i);
let v7032 = v7031;
if ((v7032<128n)) {
let v7034 = rt_add(p_i, 1n);
return v7034;
}
if ((v7032<224n)) {
let v7036 = rt_add(p_i, 2n);
return v7036;
}
if ((v7032<240n)) {
let v7038 = rt_add(p_i, 3n);
return v7038;
}
let v7039 = rt_add(p_i, 4n);
return v7039;
}
function module_fn_257(p_s) {
let v7042 = 0n;
let v7043 = 0n;
while (true) {
let v7044 = rt_bytes(p_s);
if (!((v7042<v7044))) break;
let v7046 = module_fn_256(p_s, v7042);
v7042 = v7046;
let v7047 = rt_add(v7043, 1n);
v7043 = v7047;
}
return v7043;
}
function module_fn_258(p_s, p_start, p_end) {
let v7050 = (p_start<0n);
if (!v7050) {
v7050 = (p_end<p_start); }
if (v7050) {
let v7052 = ({ok:false,err:"invalid scalar range"});
return v7052;
}
let v7053 = 0n;
let v7054 = 0n;
let v7055 = 0n;
while (true) {
if (!((v7054<p_end))) break;
let v7057 = rt_bytes(p_s);
if ((v7053>=v7057)) {
let v7059 = ({ok:false,err:"invalid scalar range"});
return v7059;
}
let v7060 = module_fn_256(p_s, v7053);
v7053 = v7060;
let v7061 = rt_add(v7054, 1n);
v7054 = v7061;
if ((v7054==p_start)) {
v7055 = v7053;
}
}
let v7063 = rt_cut(p_s, v7055, v7053);
let v7064 = ({ok:true,val:v7063});
return v7064;
}
function module_fn_259(p_s, p_i) {
let v7067 = (p_i<0n);
if (!v7067) {
let v7068 = rt_bytes(p_s);
v7067 = (p_i>=v7068); }
if (v7067) {
let v7070 = ({ok:false,err:"invalid scalar index"});
return v7070;
}
let v7071 = rt_add(p_i, 1n);
let v7072 = module_fn_258(p_s, p_i, v7071);
return v7072;
}
function module_fn_260(p_s) {
let v7075 = rt_dictionary();
let v7076 = v7075;
let v7077 = rt_bytes(p_s);
let v7078 = v7077;
while (true) {
if (!((v7078>0n))) break;
let v7080 = rt_sub(v7078, 1n);
let v7081 = v7080;
while (true) {
let v7082 = (v7081>0n);
if (v7082) {
let v7083 = rt_byteAt(p_s, v7081);
v7082 = (v7083>=128n); }
let v7084 = v7082;
if (v7084) {
let v7085 = rt_byteAt(p_s, v7081);
v7084 = (v7085<192n); }
if (!(v7084)) break;
let v7087 = rt_sub(v7081, 1n);
v7081 = v7087;
}
let v7088 = rt_cut(p_s, v7081, v7078);
rt_pushText(v7076, v7088);
v7078 = v7081;
}
let v7089 = rt_finish(v7076);
return v7089;
}
function module_fn_261(p_s, p_i) {
let v7092 = rt_byteAt(p_s, p_i);
let v7093 = v7092;
if ((v7093<128n)) {
let v7095 = (v7093==32n);
if (!v7095) {
let v7096 = (v7093>=9n);
if (v7096) {
v7096 = (v7093<=13n); }
v7095 = v7096; }
return v7095;
}
let v7097 = rt_add(p_i, 1n);
let v7098 = rt_byteAt(p_s, v7097);
let v7099 = v7098;
let v7100 = rt_add(p_i, 2n);
let v7101 = rt_byteAt(p_s, v7100);
let v7102 = v7101;
let v7103 = (v7093==194n);
if (v7103) {
let v7104 = (v7099==133n);
if (!v7104) {
v7104 = (v7099==160n); }
v7103 = v7104; }
let v7105 = v7103;
if (!v7105) {
let v7106 = (v7093==225n);
if (v7106) {
v7106 = (v7099==154n); }
let v7107 = v7106;
if (v7107) {
v7107 = (v7102==128n); }
v7105 = v7107; }
let v7108 = v7105;
if (!v7108) {
let v7109 = (v7093==226n);
if (v7109) {
v7109 = (v7099==128n); }
let v7110 = v7109;
if (v7110) {
let v7111 = (v7102>=128n);
if (v7111) {
v7111 = (v7102<=138n); }
let v7112 = v7111;
if (!v7112) {
v7112 = (v7102==168n); }
let v7113 = v7112;
if (!v7113) {
v7113 = (v7102==169n); }
let v7114 = v7113;
if (!v7114) {
v7114 = (v7102==175n); }
v7110 = v7114; }
v7108 = v7110; }
let v7115 = v7108;
if (!v7115) {
let v7116 = (v7093==226n);
if (v7116) {
v7116 = (v7099==129n); }
let v7117 = v7116;
if (v7117) {
v7117 = (v7102==159n); }
v7115 = v7117; }
let v7118 = v7115;
if (!v7118) {
let v7119 = (v7093==227n);
if (v7119) {
v7119 = (v7099==128n); }
let v7120 = v7119;
if (v7120) {
v7120 = (v7102==128n); }
v7118 = v7120; }
return v7118;
}
function module_fn_262(p_s) {
let v7123 = 0n;
while (true) {
let v7124 = rt_bytes(p_s);
let v7125 = (v7123<v7124);
if (v7125) {
let v7126 = module_fn_261(p_s, v7123);
v7125 = v7126; }
if (!(v7125)) break;
let v7128 = module_fn_256(p_s, v7123);
v7123 = v7128;
}
let v7129 = v7123;
let v7130 = v7123;
while (true) {
let v7131 = rt_bytes(p_s);
if (!((v7129<v7131))) break;
let v7133 = module_fn_256(p_s, v7129);
let v7134 = v7133;
let v7135 = module_fn_261(p_s, v7129);
if ((!v7135)) {
v7130 = v7134;
}
v7129 = v7134;
}
let v7137 = rt_cut(p_s, v7123, v7130);
return v7137;
}
function module_fn_263(p_s) {
let v7140 = module_fn_262(p_s);
return rt_eq(v7140, "");
}
function module_fn_264(p_s, p_width, p_fill) {
let v7143 = rt_dictionary();
let v7144 = v7143;
let v7145 = module_fn_257(p_s);
let v7146 = v7145;
while (true) {
if (!((v7146<p_width))) break;
rt_pushText(v7144, p_fill);
let v7148 = rt_add(v7146, 1n);
v7146 = v7148;
}
let v7149 = rt_finish(v7144);
return v7149;
}
function module_fn_265(p_s, p_width, p_fill) {
let v7152 = module_fn_264(p_s, p_width, p_fill);
let v7153 = rt_concat(v7152, p_s);
return v7153;
}
function module_fn_266(p_s, p_width, p_fill) {
let v7156 = module_fn_264(p_s, p_width, p_fill);
let v7157 = rt_concat(p_s, v7156);
return v7157;
}
function module_fn_267(p_s, p_i, p_target) {
let v7160 = (p_i<0n);
if (!v7160) {
let v7161 = rt_bytes(p_s);
let v7162 = rt_bytes(p_target);
let v7163 = rt_sub(v7161, v7162);
v7160 = (p_i>v7163); }
if (v7160) {
return false;
}
let v7165 = 0n;
while (true) {
let v7166 = rt_bytes(p_target);
if (!((v7165<v7166))) break;
let v7168 = rt_add(p_i, v7165);
let v7169 = rt_byteAt(p_s, v7168);
let v7170 = rt_byteAt(p_target, v7165);
if ((v7169!=v7170)) {
return false;
}
let v7172 = rt_add(v7165, 1n);
v7165 = v7172;
}
return true;
}
function module_fn_268(p_s, p_target) {
let v7175 = 0n;
while (true) {
let v7176 = rt_bytes(p_s);
if (!((v7175<=v7176))) break;
let v7178 = module_fn_267(p_s, v7175, p_target);
if (v7178) {
return v7175;
}
let v7180 = module_fn_256(p_s, v7175);
v7175 = v7180;
}
let v7181 = rt_neg(1n);
return v7181;
}
function module_fn_269(p_s, p_target) {
let v7184 = module_fn_268(p_s, p_target);
let v7185 = v7184;
if ((v7185<0n)) {
let v7187 = ({ok:false,err:"delimiter not found"});
return v7187;
}
let v7188 = rt_cut(p_s, 0n, v7185);
let v7189 = ({ok:true,val:v7188});
return v7189;
}
function module_fn_270(p_s, p_target) {
let v7192 = module_fn_268(p_s, p_target);
let v7193 = v7192;
if ((v7193<0n)) {
let v7195 = ({ok:false,err:"delimiter not found"});
return v7195;
}
let v7196 = rt_bytes(p_target);
let v7197 = rt_add(v7193, v7196);
let v7198 = rt_bytes(p_s);
let v7199 = rt_cut(p_s, v7197, v7198);
let v7200 = ({ok:true,val:v7199});
return v7200;
}
function module_fn_271(p_t) {
let v7203 = rt_hasKey(p_t, "length");
if ((!v7203)) {
return 0n;
}
let v7205 = rt_lookup(p_t, "length");
let v7206 = rt_number(v7205);
return v7206;
}
function module_fn_272(p_t, p_value) {
let v7209 = module_fn_271(p_t);
let v7210 = v7209;
let v7211 = rt_digits(v7210);
rt_put(p_t, v7211, p_value);
let v7212 = rt_add(v7210, 1n);
let v7213 = rt_digits(v7212);
rt_put(p_t, "length", v7213);
}
function module_fn_273(p_t, p_i) {
let v7216 = rt_digits(p_i);
let v7217 = rt_lookup(p_t, v7216);
return v7217;
}
function module_fn_274(p_s, p_separator) {
let v7220 = rt_dictionary();
let v7221 = v7220;
let v7222 = 0n;
let v7223 = 0n;
while (true) {
let v7224 = rt_bytes(p_s);
if (!((v7222<v7224))) break;
if (rt_eq(p_separator, "")) {
let v7227 = module_fn_256(p_s, v7222);
let v7228 = v7227;
let v7229 = rt_cut(p_s, v7222, v7228);
module_fn_272(v7221, v7229);
v7222 = v7228;
}
else {
let v7230 = module_fn_267(p_s, v7222, p_separator);
if (v7230) {
let v7232 = rt_cut(p_s, v7223, v7222);
module_fn_272(v7221, v7232);
let v7233 = rt_bytes(p_separator);
let v7234 = rt_add(v7222, v7233);
v7222 = v7234;
v7223 = v7222;
}
else {
let v7236 = module_fn_256(p_s, v7222);
v7222 = v7236;
}
}
}
if (!rt_eq(p_separator, "")) {
let v7238 = rt_cut(p_s, v7223, v7222);
module_fn_272(v7221, v7238);
}
return v7221;
}
function module_fn_275(p_s) {
let v7241 = rt_dictionary();
let v7242 = v7241;
let v7243 = 0n;
while (true) {
let v7244 = rt_bytes(p_s);
if (!((v7243<v7244))) break;
let v7246 = module_fn_261(p_s, v7243);
if (v7246) {
let v7248 = module_fn_256(p_s, v7243);
v7243 = v7248;
}
else {
let v7250 = v7243;
while (true) {
let v7251 = rt_bytes(p_s);
let v7252 = (v7243<v7251);
if (v7252) {
let v7253 = module_fn_261(p_s, v7243);
v7252 = (!v7253); }
if (!(v7252)) break;
let v7255 = module_fn_256(p_s, v7243);
v7243 = v7255;
}
let v7256 = rt_cut(p_s, v7250, v7243);
module_fn_272(v7242, v7256);
}
}
return v7242;
}
function module_fn_276(p_s) {
let v7259 = rt_dictionary();
let v7260 = v7259;
let v7261 = 0n;
let v7262 = 0n;
while (true) {
let v7263 = rt_bytes(p_s);
if (!((v7262<v7263))) break;
let v7265 = rt_byteAt(p_s, v7262);
if ((v7265==10n)) {
let v7267 = v7262;
let v7268 = (v7262>v7261);
if (v7268) {
let v7269 = rt_sub(v7262, 1n);
let v7270 = rt_byteAt(p_s, v7269);
v7268 = (v7270==13n); }
if (v7268) {
let v7272 = rt_sub(v7267, 1n);
v7267 = v7272;
}
let v7273 = rt_cut(p_s, v7261, v7267);
module_fn_272(v7260, v7273);
let v7274 = rt_add(v7262, 1n);
v7261 = v7274;
}
let v7275 = rt_add(v7262, 1n);
v7262 = v7275;
}
if ((v7261<v7262)) {
let v7277 = rt_cut(p_s, v7261, v7262);
module_fn_272(v7260, v7277);
}
return v7260;
}
function module_fn_277(p_t, p_separator) {
let v7280 = rt_dictionary();
let v7281 = v7280;
let v7282 = 0n;
while (true) {
let v7283 = module_fn_271(p_t);
if (!((v7282<v7283))) break;
if ((v7282>0n)) {
rt_pushText(v7281, p_separator);
}
let v7286 = module_fn_273(p_t, v7282);
rt_pushText(v7281, v7286);
let v7287 = rt_add(v7282, 1n);
v7282 = v7287;
}
let v7288 = rt_finish(v7281);
return v7288;
}
function module_fn_278(p_s, p_target, p_replacement) {
let v7291 = module_fn_274(p_s, p_target);
let v7292 = module_fn_277(v7291, p_replacement);
let v7293 = v7292;
if (!rt_eq(p_target, "")) {
return v7293;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v7296 = rt_concat(p_replacement, v7293);
let v7297 = rt_concat(v7296, p_replacement);
return v7297;
}
function module_fn_279(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v7301 = module_fn_257(p_s);
let v7302 = rt_add(v7301, 1n);
return v7302;
}
let v7303 = module_fn_274(p_s, p_target);
let v7304 = module_fn_271(v7303);
let v7305 = rt_sub(v7304, 1n);
return v7305;
}
function module_fn_280(p_s, p_upperCase) {
let v7308 = rt_dictionary();
let v7309 = v7308;
let v7310 = 0n;
while (true) {
let v7311 = rt_bytes(p_s);
if (!((v7310<v7311))) break;
let v7313 = rt_byteAt(p_s, v7310);
let v7314 = v7313;
let v7315 = module_fn_256(p_s, v7310);
let v7316 = v7315;
let v7317 = p_upperCase;
if (v7317) {
v7317 = (v7314>=97n); }
let v7318 = v7317;
if (v7318) {
v7318 = (v7314<=122n); }
if (v7318) {
let v7320 = rt_sub(v7314, 32n);
let v7321 = rt_scalarText(v7320);
rt_pushText(v7309, v7321);
}
else {
let v7322 = (!p_upperCase);
if (v7322) {
v7322 = (v7314>=65n); }
let v7323 = v7322;
if (v7323) {
v7323 = (v7314<=90n); }
if (v7323) {
let v7325 = rt_add(v7314, 32n);
let v7326 = rt_scalarText(v7325);
rt_pushText(v7309, v7326);
}
else {
let v7328 = rt_cut(p_s, v7310, v7316);
rt_pushText(v7309, v7328);
}
}
v7310 = v7316;
}
let v7329 = rt_finish(v7309);
return v7329;
}
function module_fn_281(p_s) {
let v7332 = module_fn_280(p_s, true);
return v7332;
}
function module_fn_282(p_s) {
let v7335 = module_fn_280(p_s, false);
return v7335;
}
reset(); g_main();
