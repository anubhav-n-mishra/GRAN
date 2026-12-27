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
let v416 = rt_concat("native backend cannot store ", p_k);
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
g_error(p_t, "native function needs too many slots");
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
g_error(p_t, "native backend supports up to six function arguments");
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
let v2717 = rt_hasKey(p_t, "clientHelper");
let v2718 = (!v2717);
if (v2718) {
let v2719 = rt_machineTarget();
v2718 = rt_eq(v2719, "--linux-arm64"); }
let v2720 = v2718;
if (v2720) {
let v2721 = rt_hostKind("/lib/ld-musl-aarch64.so.1");
v2720 = !rt_eq(v2721, ""); }
let v2722 = v2720;
if (v2722) {
let v2723 = rt_hostKind(v2706);
v2722 = rt_eq(v2723, ""); }
if (v2722) {
v2706 = "/lib/ld-musl-aarch64.so.1";
}
}
let v2725 = module_fn_122(v2706);
let v2726 = module_fn_123(v2725, 56n);
rt_pushText(v2692, v2726);
let v2727 = rt_finish(v2692);
let v2728 = rt_bytes(v2727);
if ((v2728!=1024n)) {
rt_fail("incorrect ELF header size");
}
let v2730 = rt_finish(v2692);
rt_pushText(p_out, v2730);
let v2731 = rt_dictionary();
let v2732 = v2731;
let v2733 = rt_sub(v2606, v2604);
let v2734 = v2733;
while (true) {
if (!((v2734>=64n))) break;
let v2736 = module_fn_82(0n, 64n);
rt_pushText(v2732, v2736);
let v2737 = rt_sub(v2734, 64n);
v2734 = v2737;
}
let v2738 = module_fn_82(0n, v2734);
rt_pushText(v2732, v2738);
let v2739 = module_fn_133(1n, 1n);
rt_pushText(v2732, v2739);
let v2740 = module_fn_133(4n, v2626);
let v2741 = module_fn_133(5n, v2630);
let v2742 = rt_concat(v2740, v2741);
rt_pushText(v2732, v2742);
let v2743 = module_fn_133(6n, v2622);
let v2744 = module_fn_133(10n, v2652);
let v2745 = module_fn_133(11n, 24n);
let v2746 = g_cat(v2743, v2744, v2745);
rt_pushText(v2732, v2746);
let v2747 = module_fn_133(7n, v2619);
let v2748 = rt_mul(v2601, 24n);
let v2749 = module_fn_133(8n, v2748);
let v2750 = module_fn_133(9n, 24n);
let v2751 = g_cat(v2747, v2749, v2750);
rt_pushText(v2732, v2751);
let v2752 = module_fn_133(24n, 0n);
let v2753 = module_fn_133(1879048187n, 1n);
let v2754 = module_fn_133(0n, 0n);
let v2755 = g_cat(v2752, v2753, v2754);
rt_pushText(v2732, v2755);
let v2756 = rt_mul(v2601, 8n);
let v2757 = module_fn_82(0n, v2756);
rt_pushText(v2732, v2757);
let v2758 = rt_finish(v2636);
rt_pushText(v2732, v2758);
let v2759 = rt_finish(v2634);
rt_pushText(v2732, v2759);
let v2760 = rt_finish(v2638);
rt_pushText(v2732, v2760);
let v2761 = rt_finish(v2632);
rt_pushText(v2732, v2761);
let v2762 = rt_finish(v2732);
return v2762;
}
function module_fn_135(p_t, p_win64) {
if (p_win64) {
module_fn_120(p_t, "WS2_32.dll");
module_fn_119(p_t, "WSAStartup", 2n);
let v2766 = rt_hasKey(p_t, "fetchHost");
if (v2766) {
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
let v2771 = module_fn_274(p_paths, " ");
let v2772 = v2771;
let v2773 = 0n;
while (true) {
let v2774 = module_fn_271(v2772);
if (!((v2773<v2774))) break;
let v2776 = module_fn_273(v2772, v2773);
let v2777 = v2776;
let v2778 = g_kit(p_t, v2777);
let v2779 = v2778;
let v2780 = rt_dictionary();
let v2781 = v2780;
let v2782 = 0n;
while (true) {
let v2783 = rt_bytes(v2779);
if (!((v2782<v2783))) break;
let v2785 = rt_byteAt(v2779, v2782);
let v2786 = rt_digits(v2785);
let v2787 = g_key("hex", v2786);
let v2788 = rt_lookup(p_t, v2787);
rt_pushText(v2781, v2788);
let v2789 = rt_add(v2782, 1n);
v2782 = v2789;
}
let v2790 = module_fn_111(p_t);
let v2791 = rt_digits(v2790);
let v2792 = rt_concat("asset", v2791);
let v2793 = v2792;
module_fn_113(p_t, v2793, 0n, "");
let v2794 = rt_hasKey(p_t, "arm");
if (v2794) {
module_fn_57(p_t, v2793, 9n);
module_fn_85(p_t, "c0035fd6");
}
else {
module_fn_88(p_t, "488d05", v2793, true);
module_fn_85(p_t, "c3");
}
module_fn_87(p_t, v2793);
let v2797 = rt_finish(v2781);
let v2798 = rt_concat(v2797, "00");
module_fn_85(p_t, v2798);
let v2799 = rt_hasKey(p_t, "arm");
if (v2799) {
let v2801 = module_fn_111(p_t);
let v2802 = rt_rem(v2801, 4n);
let v2803 = rt_sub(4n, v2802);
let v2804 = rt_rem(v2803, 4n);
let v2805 = module_fn_82(0n, v2804);
module_fn_85(p_t, v2805);
}
let v2806 = g_cat("if rt_eq(file,ptr(\"", v2777, "\")) { return ");
rt_pushText(p_out, v2806);
let v2807 = rt_concat(v2793, "(); }\n");
rt_pushText(p_out, v2807);
let v2808 = rt_add(v2773, 1n);
v2773 = v2808;
}
}
function module_fn_137(p_t, p_app) {
let v2811 = rt_dictionary();
let v2812 = v2811;
rt_pushText(v2812, "fn bundled(file: Int) -> Int {\n");
let v2813 = rt_hasKey(p_app, "kitResource");
if (v2813) {
let v2815 = "full";
let v2816 = rt_hasKey(p_app, "standalone");
if (v2816) {
v2815 = "standalone";
}
let v2818 = rt_hasKey(p_t, "arm");
if (v2818) {
let v2820 = module_fn_111(p_t);
let v2821 = rt_rem(v2820, 4n);
let v2822 = rt_sub(4n, v2821);
let v2823 = rt_rem(v2822, 4n);
let v2824 = module_fn_82(0n, v2823);
module_fn_85(p_t, v2824);
}
let v2825 = g_cat("if rt_eq(file,ptr(\"gran/profile\")) { return ptr(\"", v2815, "\"); }\n");
rt_pushText(v2812, v2825);
let v2826 = 0n;
while (true) {
if (!((v2826<256n))) break;
let v2828 = rt_digits(v2826);
let v2829 = g_key("hex", v2828);
let v2830 = module_fn_81(v2826);
rt_put(p_t, v2829, v2830);
let v2831 = rt_add(v2826, 1n);
v2826 = v2831;
}
module_fn_136(p_t, v2812, "selfhost/bare/linux_async.gran selfhost/bare/windows_async.gran selfhost/bare/offline.gran");
module_fn_136(p_t, v2812, "selfhost/bare/hashes.gran selfhost/bare/aes.gran selfhost/bare/limbs.gran selfhost/bare/curves.gran selfhost/bare/rsa.gran selfhost/bare/x509.gran selfhost/bare/tls_client.gran selfhost/bare/tls_sign.gran");
module_fn_136(p_t, v2812, "selfhost/bare/tls.gran selfhost/bare/tls_server.gran selfhost/bare/plain.gran selfhost/std/https.gran");
module_fn_136(p_t, v2812, "selfhost/bare/linux_fetch.gran selfhost/bare/linux_transport.gran selfhost/bare/wire_http.gran");
module_fn_136(p_t, v2812, "selfhost/bare/database.gran selfhost/bare/connections.gran selfhost/bare/channels.gran selfhost/bare/redis.gran");
module_fn_136(p_t, v2812, "selfhost/macho.gran selfhost/bare/darwin.gran selfhost/bare/darwin_net.gran selfhost/bare/darwin_socket.gran selfhost/arm.gran selfhost/compiler.gran selfhost/project.gran selfhost/elf.gran selfhost/machine.gran");
module_fn_136(p_t, v2812, "selfhost/image.gran selfhost/freestanding.gran selfhost/bare/core.gran selfhost/bare/http.gran");
module_fn_136(p_t, v2812, "selfhost/bare/linux.gran selfhost/bare/linux_socket.gran selfhost/bare/numeric.gran selfhost/bare/streams.gran");
module_fn_136(p_t, v2812, "selfhost/bare/tasks.gran selfhost/bare/windows.gran selfhost/bare/windows_fetch.gran selfhost/bare/windows_socket.gran");
module_fn_136(p_t, v2812, "selfhost/std/sql.gran selfhost/std/kv.gran selfhost/std/algorithms.gran selfhost/std/async_io.gran selfhost/std/async_redis.gran selfhost/std/channel.gran selfhost/std/console.gran");
module_fn_136(p_t, v2812, "selfhost/std/csv.gran selfhost/std/desktop.gran selfhost/std/files.gran selfhost/std/graphs.gran");
module_fn_136(p_t, v2812, "selfhost/std/http.gran selfhost/std/http_stream.gran selfhost/std/json.gran selfhost/std/lists.gran");
module_fn_136(p_t, v2812, "selfhost/std/network.gran selfhost/std/numbers.gran selfhost/std/parallel.gran selfhost/std/redis.gran");
module_fn_136(p_t, v2812, "selfhost/std/server.gran selfhost/std/sqlite.gran selfhost/std/streams.gran selfhost/std/strings.gran");
module_fn_136(p_t, v2812, "selfhost/std/structures.gran selfhost/std/ws.gran granlang/core.js granlang/browser.js");
module_fn_136(p_t, v2812, "selfhost/values.js selfhost/wire.js");
}
rt_pushText(v2812, "return 0;\n}\n");
let v2832 = rt_finish(v2812);
return v2832;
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
let v2837 = rt_hasKey(p_t, "arm");
if (v2837) {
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
let v2841 = rt_hasKey(p_t, "imports");
if (v2841) {
module_fn_120(p_t, "bcrypt.dll");
module_fn_119(p_t, "BCryptGenRandom", 4n);
}
else {
let v2843 = rt_hasKey(p_t, "darwin");
if (v2843) {
module_fn_76(p_t, "randomBytes", 2n, "arc4random_buf", false);
}
else {
module_fn_117(p_t, "sysRandom", 3n, 318n);
}
}
let v2846 = "tls aes limbs curves rsa";
let v2847 = p_client;
if (v2847) {
let v2848 = rt_hasKey(p_t, "imports");
v2847 = v2848; }
if (v2847) {
let v2850 = rt_concat(v2846, " x509 tls_client");
v2846 = v2850;
let v2851 = rt_hasKey(p_t, "withListener");
if (v2851) {
let v2853 = rt_concat(v2846, " tls_sign");
v2846 = v2853;
}
}
else {
let v2854 = p_client;
if (v2854) {
let v2855 = rt_hasKey(p_t, "darwin");
v2854 = v2855; }
if (v2854) {
let v2857 = rt_concat(v2846, " x509 tls_client");
v2846 = v2857;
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
let v2859 = rt_concat(v2846, " x509 tls_client");
v2846 = v2859;
}
else {
let v2861 = rt_concat(v2846, " tls_sign");
v2846 = v2861;
}
}
}
let v2862 = "fn tlsRandom() -> Int { let p=text(32); if sysRandom(p,32,0)!=32 { return 0; } return p; }";
let v2863 = rt_hasKey(p_t, "imports");
if (v2863) {
v2862 = "fn tlsRandom() -> Int { let p=text(32); if BCryptGenRandom(0,p,32,2)!=0 { return 0; } return p; }";
}
let v2865 = rt_hasKey(p_t, "darwin");
if (v2865) {
v2862 = "fn tlsRandom() -> Int { let p=text(32); randomBytes(p,32); return p; }";
}
g_lex(p_t, "entropy", v2862);
let v2867 = g_scan(p_t, "entropy", "", p_start, false);
let v2868 = v2867;
let v2869 = module_fn_274(v2846, " ");
let v2870 = v2869;
let v2871 = 0n;
while (true) {
let v2872 = module_fn_271(v2870);
if (!((v2871<v2872))) break;
let v2874 = module_fn_273(v2870, v2871);
let v2875 = g_cat("selfhost/bare/", v2874, ".gran");
let v2876 = v2875;
let v2877 = g_kit(p_t, v2876);
g_lex(p_t, v2876, v2877);
let v2878 = g_scan(p_t, v2876, "", v2868, false);
v2868 = v2878;
let v2879 = rt_add(v2871, 1n);
v2871 = v2879;
}
return v2868;
}
function module_fn_141(p_t) {
let v2882 = rt_dictionary();
let v2883 = v2882;
let v2884 = rt_lookup(p_t, "sourceRoot");
rt_put(v2883, "sourceRoot", v2884);
rt_put(v2883, "freestanding", "yes");
rt_put(v2883, "transport", "yes");
let v2885 = rt_hasKey(p_t, "arm");
if (v2885) {
rt_put(v2883, "arm", "yes");
rt_put(v2883, "imageOS", "--linux-arm64");
}
else {
rt_put(v2883, "imageOS", "--linux-x64");
}
let v2888 = rt_hasKey(p_t, "darwin");
if (v2888) {
rt_put(v2883, "darwin", "yes");
let v2890 = rt_lookup(p_t, "imageOS");
rt_put(v2883, "imageOS", v2890);
}
module_fn_89(v2883);
let v2891 = module_fn_142(v2883);
let v2892 = v2891;
let v2893 = rt_hasKey(p_t, "arm");
if (v2893) {
module_fn_113(p_t, "transportSize", 0n, "");
let v2895 = rt_bytes(v2892);
let v2896 = rt_div(v2895, 2n);
module_fn_54(p_t, 9n, v2896);
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "transportAddress", 0n, "49000010c0035fd6");
module_fn_85(p_t, v2892);
let v2897 = module_fn_111(p_t);
let v2898 = rt_rem(v2897, 4n);
let v2899 = rt_sub(4n, v2898);
let v2900 = rt_rem(v2899, 4n);
let v2901 = module_fn_82(0n, v2900);
module_fn_85(p_t, v2901);
return;
}
let v2902 = rt_bytes(v2892);
let v2903 = rt_div(v2902, 2n);
let v2904 = module_fn_110(v2903);
let v2905 = g_cat("b8", v2904, "c3");
module_fn_113(p_t, "transportSize", 0n, v2905);
module_fn_113(p_t, "transportAddress", 0n, "488d0501000000c3");
module_fn_85(p_t, v2892);
}
function module_fn_142(p_app) {
let v2908 = rt_dictionary();
let v2909 = v2908;
let v2910 = rt_lookup(p_app, "imageOS");
let v2911 = v2910;
let v2912 = rt_eq(v2911, "--windows-x64");
if (!v2912) {
v2912 = rt_eq(v2911, "--windows-arm64"); }
let v2913 = v2912;
let v2914 = rt_hasKey(p_app, "arm");
let v2915 = v2914;
if (v2915) {
rt_put(v2909, "arm", "yes");
}
rt_put(v2909, "raw", "yes");
rt_put(v2909, "imageOS", v2911);
let v2917 = rt_lookup(p_app, "sourceRoot");
rt_put(v2909, "sourceRoot", v2917);
rt_put(v2909, "machine", "yes");
rt_put(v2909, "image", "yes");
rt_put(v2909, "counter", "0");
let v2918 = module_fn_111(p_app);
let v2919 = rt_digits(v2918);
rt_put(v2909, "pc64", v2919);
rt_put(v2909, "fixups", "0");
module_fn_87(v2909, "bareEntry");
let v2920 = rt_hasKey(p_app, "darwin");
let v2921 = v2920;
let v2922 = v2921;
if (v2922) {
v2922 = v2915; }
if (v2922) {
module_fn_85(v2909, "ff8300d1e003002ae00700a9e20b00f9f30300911d0080d2");
}
else {
if (v2921) {
module_fn_85(v2909, "4883e4f04883ec2089ff48893c24488974240848895424104989e431ed");
}
else {
if (v2915) {
module_fn_85(v2909, "f30300911d0080d2");
}
else {
module_fn_85(v2909, "4989e44883e4f031ed");
}
}
}
module_fn_88(v2909, "e8", "g_reserve", true);
if (v2915) {
module_fn_85(v2909, "fc0309aae00313aa");
}
else {
module_fn_85(v2909, "4989c74c89e7");
}
module_fn_88(v2909, "e8", "g_setup", true);
let v2929 = rt_hasKey(p_app, "transport");
if (v2929) {
module_fn_88(v2909, "e8", "g_transferMain", true);
}
else {
let v2932 = rt_lookup(p_app, "address:g_main");
module_fn_86(v2909, "appMain", v2932);
module_fn_88(v2909, "e8", "appMain", true);
}
module_fn_88(v2909, "e8", "g_dispatch", true);
let v2933 = rt_hasKey(p_app, "serverHost");
let v2934 = v2933;
if (!v2934) {
let v2935 = rt_hasKey(p_app, "httpHost");
v2934 = v2935; }
let v2936 = v2934;
if (!v2936) {
let v2937 = rt_hasKey(p_app, "networkHost");
v2936 = v2937; }
let v2938 = v2936;
if (!v2938) {
let v2939 = rt_hasKey(p_app, "downloadHost");
v2938 = v2939; }
let v2940 = v2938;
if (!v2940) {
let v2941 = rt_hasKey(p_app, "redisHost");
v2940 = v2941; }
if (v2940) {
module_fn_88(v2909, "e8", "g_shutdownConnections", true);
}
if (v2915) {
module_fn_85(v2909, "000080d2");
}
else {
module_fn_85(v2909, "31ff");
}
module_fn_88(v2909, "e8", "g_stop", true);
if (v2915) {
module_fn_85(v2909, "000020d4");
module_fn_60(v2909);
}
else {
module_fn_85(v2909, "0f0b");
module_fn_116(v2909);
module_fn_138(v2909);
}
let v2947 = "selfhost/bare/linux.gran";
let v2948 = rt_hasKey(p_app, "networkHost");
let v2949 = v2948;
if (!v2949) {
let v2950 = rt_hasKey(p_app, "downloadHost");
v2949 = v2950; }
let v2951 = v2949;
if (!v2951) {
let v2952 = rt_hasKey(p_app, "httpHost");
v2951 = v2952; }
let v2953 = v2951;
let v2954 = rt_hasKey(p_app, "standalone");
let v2955 = v2954;
if (v2955) {
let v2956 = rt_hasKey(p_app, "sqliteHost");
v2955 = v2956; }
if (v2955) {
rt_fail("--standalone excludes the system SQLite engine. Use sql or kv for standalone storage or omit --standalone.");
}
let v2958 = rt_hasKey(p_app, "standalone");
let v2959 = (!v2958);
if (v2959) {
let v2960 = rt_hasKey(p_app, "fetchHost");
let v2961 = v2960;
if (!v2961) {
v2961 = v2953; }
v2959 = v2961; }
if (v2959) {
rt_put(v2909, "fetchHost", "yes");
}
let v2963 = v2953;
if (v2963) {
let v2964 = rt_hasKey(v2909, "fetchHost");
v2963 = v2964; }
if (v2963) {
rt_put(v2909, "remote", "yes");
}
if (v2913) {
module_fn_121(v2909);
v2947 = "selfhost/bare/windows.gran";
}
else {
if (v2921) {
v2947 = "selfhost/bare/darwin.gran";
rt_put(v2909, "darwin", "yes");
module_fn_77(v2909);
}
else {
module_fn_118(v2909);
}
}
let v2969 = "selfhost/bare/core.gran";
let v2970 = g_kit(v2909, v2969);
let v2971 = module_fn_137(v2909, p_app);
let v2972 = g_cat(v2970, "\n", v2971);
g_lex(v2909, v2969, v2972);
let v2973 = g_scan(v2909, v2969, "", 0n, false);
let v2974 = v2973;
let v2975 = "selfhost/bare/numeric.gran";
let v2976 = g_kit(v2909, v2975);
g_lex(v2909, v2975, v2976);
let v2977 = g_scan(v2909, v2975, "", v2974, false);
let v2978 = v2977;
let v2979 = "selfhost/bare/hashes.gran";
let v2980 = g_kit(v2909, v2979);
g_lex(v2909, v2979, v2980);
let v2981 = g_scan(v2909, v2979, "", v2978, false);
let v2982 = v2981;
let v2983 = "selfhost/bare/tasks.gran";
let v2984 = g_kit(v2909, v2983);
let v2985 = v2984;
let v2986 = (!v2953);
if (v2986) {
let v2987 = rt_hasKey(p_app, "serverHost");
v2986 = (!v2987); }
let v2988 = v2986;
if (v2988) {
let v2989 = rt_hasKey(p_app, "redisHost");
v2988 = (!v2989); }
if (v2988) {
let v2991 = rt_concat(v2985, "\nfn progressIO() -> Bool { return false; }\n");
v2985 = v2991;
}
g_lex(v2909, v2983, v2985);
let v2992 = g_scan(v2909, v2983, "", v2982, false);
let v2993 = v2992;
let v2994 = "25";
if (v2915) {
v2994 = "17";
}
let v2996 = g_cat("\nfn rt_machineTarget() -> Int { return ptr(\"", v2911, "\"); }\n");
let v2997 = v2996;
let v2998 = g_kit(v2909, v2947);
let v2999 = g_cat("fn modeByte() -> Int { return ", v2994, "; }");
let v3000 = g_cat(v2998, v2997, v2999);
g_lex(v2909, v2947, v3000);
let v3001 = g_scan(v2909, v2947, "", v2993, false);
let v3002 = v3001;
let v3003 = rt_hasKey(p_app, "transport");
let v3004 = v3003;
if (!v3004) {
let v3005 = v2913;
if (v3005) {
let v3006 = rt_hasKey(v2909, "fetchHost");
v3005 = v3006; }
v3004 = v3005; }
let v3007 = v3004;
if (!v3007) {
v3007 = v2953; }
let v3008 = v3007;
if (!v3008) {
let v3009 = rt_hasKey(p_app, "serverHost");
v3008 = v3009; }
let v3010 = v3008;
if (!v3010) {
let v3011 = rt_hasKey(p_app, "redisHost");
v3010 = v3011; }
if (v3010) {
let v3013 = "selfhost/bare/wire_http.gran";
let v3014 = g_kit(v2909, v3013);
g_lex(v2909, v3013, v3014);
let v3015 = g_scan(v2909, v3013, "", v3002, false);
v3002 = v3015;
}
let v3016 = v2921;
if (v3016) {
let v3017 = v2953;
if (!v3017) {
let v3018 = rt_hasKey(p_app, "transport");
v3017 = v3018; }
let v3019 = v3017;
if (!v3019) {
let v3020 = rt_hasKey(p_app, "serverHost");
v3019 = v3020; }
let v3021 = v3019;
if (!v3021) {
let v3022 = rt_hasKey(p_app, "redisHost");
v3021 = v3022; }
v3016 = v3021; }
if (v3016) {
module_fn_78(v2909);
let v3024 = "selfhost/bare/darwin_net.gran";
let v3025 = g_kit(v2909, v3024);
g_lex(v2909, v3024, v3025);
let v3026 = g_scan(v2909, v3024, "", v3002, false);
v3002 = v3026;
}
let v3027 = rt_hasKey(p_app, "transport");
if (v3027) {
let v3029 = module_fn_140(v2909, v3002, true);
v3002 = v3029;
let v3030 = "selfhost/bare/linux_transport.gran";
let v3031 = g_kit(v2909, v3030);
g_lex(v2909, v3030, v3031);
let v3032 = g_scan(v2909, v3030, "", v3002, false);
v3002 = v3032;
}
else {
let v3033 = rt_hasKey(v2909, "fetchHost");
if (v3033) {
let v3035 = "selfhost/bare/windows_fetch.gran";
if ((!v2913)) {
module_fn_141(v2909);
v3035 = "selfhost/bare/linux_fetch.gran";
}
else {
let v3038 = rt_hasKey(p_app, "tlsHost");
if (v3038) {
rt_put(v2909, "withListener", "yes");
}
let v3040 = module_fn_140(v2909, v3002, true);
v3002 = v3040;
module_fn_135(v2909, true);
let v3041 = "selfhost/bare/windows_socket.gran";
let v3042 = g_kit(v2909, v3041);
g_lex(v2909, v3041, v3042);
let v3043 = g_scan(v2909, v3041, "", v3002, false);
v3002 = v3043;
}
let v3044 = g_kit(v2909, v3035);
g_lex(v2909, v3035, v3044);
let v3045 = g_scan(v2909, v3035, "", v3002, false);
v3002 = v3045;
}
}
let v3046 = rt_hasKey(p_app, "standalone");
let v3047 = v3046;
if (v3047) {
let v3048 = rt_hasKey(p_app, "fetchHost");
v3047 = v3048; }
if (v3047) {
let v3050 = "fn rt_hostFetch(url: Int) -> Int { let r=rt_dictionary(); rt_put(r,ptr(\"error\"),ptr(\"online fetch disabled by --standalone\")); return r; }";
g_lex(v2909, "standalone", v3050);
let v3051 = g_scan(v2909, "standalone", "", v3002, false);
v3002 = v3051;
}
let v3052 = rt_hasKey(p_app, "sqliteHost");
if (v3052) {
module_fn_130(v2909, v2913);
let v3054 = "selfhost/bare/database.gran";
let v3055 = g_kit(v2909, v3054);
g_lex(v2909, v3054, v3055);
let v3056 = g_scan(v2909, v3054, "", v3002, false);
v3002 = v3056;
}
let v3057 = rt_hasKey(p_app, "streamsHost");
if (v3057) {
let v3059 = "selfhost/bare/streams.gran";
let v3060 = g_kit(v2909, v3059);
g_lex(v2909, v3059, v3060);
let v3061 = g_scan(v2909, v3059, "", v3002, false);
v3002 = v3061;
}
let v3062 = rt_hasKey(p_app, "serverHost");
let v3063 = v3062;
if (!v3063) {
let v3064 = rt_hasKey(p_app, "httpHost");
v3063 = v3064; }
let v3065 = v3063;
if (!v3065) {
let v3066 = rt_hasKey(p_app, "networkHost");
v3065 = v3066; }
let v3067 = v3065;
if (!v3067) {
let v3068 = rt_hasKey(p_app, "downloadHost");
v3067 = v3068; }
let v3069 = v3067;
if (!v3069) {
let v3070 = rt_hasKey(p_app, "redisHost");
v3069 = v3070; }
if (v3069) {
let v3072 = (!v2921);
if (v3072) {
let v3073 = (!v2913);
if (!v3073) {
let v3074 = rt_hasKey(v2909, "fetchHost");
v3073 = (!v3074); }
v3072 = v3073; }
if (v3072) {
module_fn_135(v2909, v2913);
}
let v3076 = "selfhost/bare/http.gran";
let v3077 = g_kit(v2909, v3076);
g_lex(v2909, v3076, v3077);
let v3078 = g_scan(v2909, v3076, "", v3002, false);
v3002 = v3078;
let v3079 = "selfhost/bare/plain.gran";
let v3080 = rt_hasKey(p_app, "tlsHost");
if (v3080) {
let v3082 = (!v2913);
if (!v3082) {
let v3083 = rt_hasKey(v2909, "fetchHost");
v3082 = (!v3083); }
if (v3082) {
let v3085 = module_fn_140(v2909, v3002, false);
v3002 = v3085;
}
v3079 = "selfhost/bare/tls_server.gran";
}
let v3086 = g_kit(v2909, v3079);
g_lex(v2909, v3079, v3086);
let v3087 = g_scan(v2909, v3079, "", v3002, false);
v3002 = v3087;
let v3088 = "selfhost/bare/connections.gran";
let v3089 = g_kit(v2909, v3088);
g_lex(v2909, v3088, v3089);
let v3090 = g_scan(v2909, v3088, "", v3002, false);
v3002 = v3090;
let v3091 = "selfhost/bare/offline.gran";
let v3092 = rt_hasKey(v2909, "remote");
if (v3092) {
v3091 = "selfhost/bare/linux_async.gran";
if (v2913) {
v3091 = "selfhost/bare/windows_async.gran";
}
}
let v3095 = g_kit(v2909, v3091);
g_lex(v2909, v3091, v3095);
let v3096 = g_scan(v2909, v3091, "", v3002, false);
v3002 = v3096;
let v3097 = "selfhost/bare/channels.gran";
let v3098 = g_kit(v2909, v3097);
g_lex(v2909, v3097, v3098);
let v3099 = g_scan(v2909, v3097, "", v3002, false);
v3002 = v3099;
let v3100 = rt_hasKey(p_app, "redisHost");
if (v3100) {
let v3102 = "selfhost/bare/redis.gran";
let v3103 = g_kit(v2909, v3102);
g_lex(v2909, v3102, v3103);
let v3104 = g_scan(v2909, v3102, "", v3002, false);
v3002 = v3104;
}
let v3105 = "selfhost/bare/linux_socket.gran";
if (v2921) {
v3105 = "selfhost/bare/darwin_socket.gran";
}
if (v2913) {
v3105 = "selfhost/bare/windows_socket.gran";
}
let v3108 = (!v2913);
if (!v3108) {
let v3109 = rt_hasKey(v2909, "fetchHost");
v3108 = (!v3109); }
if (v3108) {
let v3111 = g_kit(v2909, v3105);
g_lex(v2909, v3105, v3111);
let v3112 = g_scan(v2909, v3105, "", v3002, false);
v3002 = v3112;
}
}
let v3113 = rt_digits(v3002);
rt_put(v2909, "count", v3113);
let v3114 = 0n;
while (true) {
if (!((v3114<v3002))) break;
let v3116 = rt_digits(v3114);
let v3117 = g_key("function", v3116);
let v3118 = rt_lookup(v2909, v3117);
let v3119 = v3118;
let v3120 = rt_bytes(v3119);
let v3121 = (v3120>3n);
if (v3121) {
let v3122 = rt_cut(v3119, 0n, 3n);
v3121 = rt_eq(v3122, "rt_"); }
if (v3121) {
let v3124 = rt_bytes(v3119);
let v3125 = rt_cut(v3119, 3n, v3124);
let v3126 = rt_concat("gran_", v3125);
module_fn_87(v2909, v3126);
}
g_body(v2909, v3119);
let v3127 = rt_add(v3114, 1n);
v3114 = v3127;
}
let v3128 = rt_dictionary();
let v3129 = v3128;
let v3130 = "";
if (v2921) {
let v3132 = module_fn_75(v2909, p_app);
return v3132;
}
if (v2913) {
let v3134 = module_fn_127(v2909, v3129);
v3130 = v3134;
}
else {
let v3135 = rt_hasKey(v2909, "library");
if (v3135) {
let v3137 = module_fn_134(v2909, v3129);
v3130 = v3137;
}
else {
module_fn_128(v2909, v3129);
}
}
module_fn_92(p_app, v2909, v3129);
module_fn_92(v2909, v2909, v3129);
rt_pushText(v3129, v3130);
let v3139 = rt_finish(v3129);
return v3139;
}
function g_standaloneDriver() {
let v3142 = rt_runtimeFree();
if (v3142) {
let v3144 = rt_resource("gran/profile");
return rt_eq(v3144, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v3147 = rt_lookup(p_t, "sourceRoot");
let v3148 = v3147;
if (rt_eq(v3148, "")) {
let v3150 = rt_resource(p_path);
return v3150;
}
let v3151 = g_cat(v3148, "/", p_path);
let v3152 = rt_readText(v3151);
let v3153 = v3152;
let v3154 = rt_dictionary();
let v3155 = v3154;
let v3156 = 0n;
let v3157 = 0n;
while (true) {
let v3158 = rt_bytes(v3153);
if (!((v3157<v3158))) break;
let v3160 = rt_byteAt(v3153, v3157);
let v3161 = (v3160==13n);
if (v3161) {
let v3162 = rt_add(v3157, 1n);
let v3163 = rt_byteAt(v3153, v3162);
v3161 = (v3163==10n); }
if (v3161) {
let v3165 = rt_cut(v3153, v3156, v3157);
rt_pushText(v3155, v3165);
let v3166 = rt_add(v3157, 1n);
v3156 = v3166;
}
let v3167 = rt_add(v3157, 1n);
v3157 = v3167;
}
if ((v3156==0n)) {
return v3153;
}
let v3169 = rt_cut(v3153, v3156, v3157);
rt_pushText(v3155, v3169);
let v3170 = rt_finish(v3155);
return v3170;
}
function g_x64(p_t) {
let v3173 = rt_lookup(p_t, "machine");
let v3174 = rt_eq(v3173, "yes");
if (v3174) {
let v3175 = g_parsingTemplate(p_t);
v3174 = (!v3175); }
return v3174;
}
function g_cat(p_a, p_b, p_c) {
let v3178 = rt_concat(p_a, p_b);
let v3179 = rt_concat(v3178, p_c);
return v3179;
}
function g_key(p_a, p_b) {
let v3182 = g_cat(p_a, ":", p_b);
return v3182;
}
function g_digit(p_b) {
let v3185 = (p_b>=48n);
if (v3185) {
v3185 = (p_b<=57n); }
return v3185;
}
function g_letter(p_b) {
let v3188 = (p_b==95n);
if (!v3188) {
let v3189 = (p_b>=65n);
if (v3189) {
v3189 = (p_b<=90n); }
v3188 = v3189; }
let v3190 = v3188;
if (!v3190) {
let v3191 = (p_b>=97n);
if (v3191) {
v3191 = (p_b<=122n); }
v3190 = v3191; }
return v3190;
}
function g_withinLimit(p_s, p_limit) {
let v3194 = rt_bytes(p_s);
let v3195 = (v3194>1n);
if (v3195) {
let v3196 = rt_byteAt(p_s, 0n);
v3195 = (v3196==48n); }
if (v3195) {
return false;
}
let v3198 = rt_bytes(p_s);
let v3199 = rt_bytes(p_limit);
if ((v3198!=v3199)) {
let v3201 = rt_bytes(p_s);
let v3202 = rt_bytes(p_limit);
return (v3201<v3202);
}
let v3203 = 0n;
while (true) {
let v3204 = rt_bytes(p_s);
if (!((v3203<v3204))) break;
let v3206 = rt_byteAt(p_s, v3203);
let v3207 = rt_byteAt(p_limit, v3203);
if ((v3206!=v3207)) {
let v3209 = rt_byteAt(p_s, v3203);
let v3210 = rt_byteAt(p_limit, v3203);
return (v3209<v3210);
}
let v3211 = rt_add(v3203, 1n);
v3203 = v3211;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v3214 = rt_digits(p_line);
let v3215 = g_key(p_file, v3214);
let v3216 = rt_digits(p_col);
let v3217 = g_key(v3215, v3216);
return v3217;
}
function g_lex(p_t, p_file, p_source) {
let v3220 = 0n;
let v3221 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v3221, "")) {
let v3223 = rt_lookup(p_t, "nextToken");
let v3224 = rt_number(v3223);
v3220 = v3224;
}
let v3225 = v3220;
let v3226 = 1n;
let v3227 = 0n;
let v3228 = 0n;
let v3229 = rt_bytes(p_source);
let v3230 = v3229;
while (true) {
if (!((v3228<v3230))) break;
let v3232 = rt_byteAt(p_source, v3228);
let v3233 = v3232;
let v3234 = v3228;
let v3235 = rt_add(v3228, 1n);
v3228 = v3235;
if ((v3233==10n)) {
let v3237 = rt_add(v3226, 1n);
v3226 = v3237;
v3227 = v3228;
}
else {
let v3238 = (v3233==47n);
if (v3238) {
let v3239 = rt_byteAt(p_source, v3228);
v3238 = (v3239==47n); }
if (v3238) {
while (true) {
let v3241 = (v3228<v3230);
if (v3241) {
let v3242 = rt_byteAt(p_source, v3228);
v3241 = (v3242!=10n); }
if (!(v3241)) break;
let v3244 = rt_add(v3228, 1n);
v3228 = v3244;
}
}
else {
let v3245 = (v3233!=32n);
if (v3245) {
v3245 = (v3233!=13n); }
let v3246 = v3245;
if (v3246) {
v3246 = (v3233!=9n); }
if (v3246) {
let v3248 = rt_sub(v3234, v3227);
let v3249 = rt_add(v3248, 1n);
let v3250 = g_location(p_file, v3226, v3249);
let v3251 = v3250;
let v3252 = g_letter(v3233);
if (v3252) {
while (true) {
let v3254 = rt_byteAt(p_source, v3228);
let v3255 = g_letter(v3254);
let v3256 = v3255;
if (!v3256) {
let v3257 = rt_byteAt(p_source, v3228);
let v3258 = g_digit(v3257);
v3256 = v3258; }
if (!(v3256)) break;
let v3260 = rt_add(v3228, 1n);
v3228 = v3260;
}
}
else {
let v3261 = g_digit(v3233);
if (v3261) {
while (true) {
let v3263 = rt_byteAt(p_source, v3228);
let v3264 = g_digit(v3263);
if (!(v3264)) break;
let v3266 = rt_add(v3228, 1n);
v3228 = v3266;
}
let v3267 = rt_cut(p_source, v3234, v3228);
let v3268 = v3267;
let v3269 = rt_byteAt(p_source, v3228);
let v3270 = v3269;
let v3271 = (v3270==46n);
if (!v3271) {
v3271 = (v3270==101n); }
let v3272 = v3271;
if (!v3272) {
v3272 = (v3270==69n); }
let v3273 = v3272;
if (!v3273) {
v3273 = (v3270==102n); }
if (v3273) {
let v3275 = rt_bytes(v3268);
let v3276 = (v3275>1n);
if (v3276) {
v3276 = (v3233==48n); }
if (v3276) {
let v3278 = rt_concat(v3251, ": leading zero");
rt_fail(v3278);
}
if ((v3270==46n)) {
let v3280 = rt_add(v3228, 1n);
v3228 = v3280;
let v3281 = rt_byteAt(p_source, v3228);
let v3282 = g_digit(v3281);
if ((!v3282)) {
let v3284 = rt_concat(v3251, ": expected decimal digits");
rt_fail(v3284);
}
while (true) {
let v3285 = rt_byteAt(p_source, v3228);
let v3286 = g_digit(v3285);
if (!(v3286)) break;
let v3288 = rt_add(v3228, 1n);
v3228 = v3288;
}
}
let v3289 = rt_byteAt(p_source, v3228);
let v3290 = (v3289==101n);
if (!v3290) {
let v3291 = rt_byteAt(p_source, v3228);
v3290 = (v3291==69n); }
if (v3290) {
let v3293 = rt_add(v3228, 1n);
v3228 = v3293;
let v3294 = rt_byteAt(p_source, v3228);
let v3295 = (v3294==43n);
if (!v3295) {
let v3296 = rt_byteAt(p_source, v3228);
v3295 = (v3296==45n); }
if (v3295) {
let v3298 = rt_add(v3228, 1n);
v3228 = v3298;
}
let v3299 = rt_byteAt(p_source, v3228);
let v3300 = g_digit(v3299);
if ((!v3300)) {
let v3302 = rt_concat(v3251, ": expected exponent digits");
rt_fail(v3302);
}
while (true) {
let v3303 = rt_byteAt(p_source, v3228);
let v3304 = g_digit(v3303);
if (!(v3304)) break;
let v3306 = rt_add(v3228, 1n);
v3228 = v3306;
}
}
let v3307 = rt_cut(p_source, v3234, v3228);
let v3308 = v3307;
if ((v3270==102n)) {
let v3310 = rt_concat(v3308, ".0");
v3308 = v3310;
}
let v3311 = "F64";
let v3312 = rt_byteAt(p_source, v3228);
if ((v3312==102n)) {
let v3314 = rt_add(v3228, 3n);
if ((v3314>v3230)) {
let v3316 = rt_concat(v3251, ": invalid float width");
rt_fail(v3316);
}
let v3317 = rt_add(v3228, 3n);
let v3318 = rt_cut(p_source, v3228, v3317);
let v3319 = v3318;
if (rt_eq(v3319, "f32")) {
v3311 = "F32";
}
else {
if (!rt_eq(v3319, "f64")) {
let v3322 = rt_concat(v3251, ": invalid float width");
rt_fail(v3322);
}
}
let v3323 = rt_add(v3228, 3n);
v3228 = v3323;
}
let v3324 = rt_finiteLiteral(v3308, rt_eq(v3311, "F32"));
if ((!v3324)) {
let v3326 = rt_concat(v3311, " literal");
let v3327 = g_cat(v3251, ": overflowing ", v3326);
rt_fail(v3327);
}
let v3328 = rt_cut(p_source, v3234, v3228);
let v3329 = v3328;
let v3330 = g_key("floatKind", v3329);
rt_put(p_t, v3330, v3311);
let v3331 = g_key("floatValue", v3329);
rt_put(p_t, v3331, v3308);
}
else {
if ((v3270==117n)) {
let v3333 = rt_add(v3228, 1n);
v3228 = v3333;
let v3334 = rt_byteAt(p_source, v3228);
if ((v3334==56n)) {
let v3336 = rt_add(v3228, 1n);
v3228 = v3336;
let v3337 = g_withinLimit(v3268, "255");
if ((!v3337)) {
let v3339 = rt_concat(v3251, ": invalid Byte literal");
rt_fail(v3339);
}
}
else {
let v3340 = g_withinLimit(v3268, "18446744073709551615");
if ((!v3340)) {
let v3342 = rt_concat(v3251, ": invalid UInt literal");
rt_fail(v3342);
}
}
}
else {
let v3343 = rt_integerLiteral(v3268);
if ((!v3343)) {
let v3345 = rt_concat(v3251, ": invalid or out-of-range Int literal");
rt_fail(v3345);
}
}
}
}
else {
if ((v3233==34n)) {
while (true) {
let v3347 = (v3228<v3230);
if (v3347) {
let v3348 = rt_byteAt(p_source, v3228);
v3347 = (v3348!=34n); }
if (!(v3347)) break;
let v3350 = rt_byteAt(p_source, v3228);
let v3351 = v3350;
if ((v3351<32n)) {
let v3353 = rt_concat(v3251, ": control character or newline in string");
rt_fail(v3353);
}
if ((v3351==92n)) {
let v3355 = rt_add(v3228, 1n);
v3228 = v3355;
let v3356 = rt_byteAt(p_source, v3228);
let v3357 = v3356;
let v3358 = (v3357!=92n);
if (v3358) {
v3358 = (v3357!=34n); }
let v3359 = v3358;
if (v3359) {
v3359 = (v3357!=110n); }
let v3360 = v3359;
if (v3360) {
v3360 = (v3357!=114n); }
let v3361 = v3360;
if (v3361) {
v3361 = (v3357!=116n); }
if (v3361) {
let v3363 = rt_concat(v3251, ": unsupported escape");
rt_fail(v3363);
}
}
let v3364 = rt_add(v3228, 1n);
v3228 = v3364;
}
if ((v3228==v3230)) {
let v3366 = rt_concat(v3251, ": unterminated string");
rt_fail(v3366);
}
let v3367 = rt_add(v3228, 1n);
v3228 = v3367;
}
else {
let v3369 = (v3233>127n);
if (!v3369) {
v3369 = (v3233==0n); }
if (v3369) {
let v3371 = rt_concat(v3251, ": invalid character outside string");
rt_fail(v3371);
}
let v3372 = (v3228<v3230);
if (v3372) {
let v3373 = rt_byteAt(p_source, v3228);
v3372 = (v3373<128n); }
if (v3372) {
let v3375 = rt_add(v3228, 1n);
let v3376 = rt_cut(p_source, v3234, v3375);
let v3377 = v3376;
let v3378 = rt_eq(v3377, "==");
if (!v3378) {
v3378 = rt_eq(v3377, "!="); }
let v3379 = v3378;
if (!v3379) {
v3379 = rt_eq(v3377, "<="); }
let v3380 = v3379;
if (!v3380) {
v3380 = rt_eq(v3377, ">="); }
let v3381 = v3380;
if (!v3381) {
v3381 = rt_eq(v3377, "->"); }
let v3382 = v3381;
if (!v3382) {
v3382 = rt_eq(v3377, "=>"); }
let v3383 = v3382;
if (!v3383) {
v3383 = rt_eq(v3377, "::"); }
let v3384 = v3383;
if (!v3384) {
v3384 = rt_eq(v3377, "+="); }
let v3385 = v3384;
if (!v3385) {
v3385 = rt_eq(v3377, "-="); }
let v3386 = v3385;
if (!v3386) {
v3386 = rt_eq(v3377, "*="); }
let v3387 = v3386;
if (!v3387) {
v3387 = rt_eq(v3377, "&&"); }
let v3388 = v3387;
if (!v3388) {
v3388 = rt_eq(v3377, "||"); }
if (v3388) {
let v3390 = rt_add(v3228, 1n);
v3228 = v3390;
}
}
}
}
}
let v3391 = rt_cut(p_source, v3234, v3228);
let v3392 = v3391;
let v3393 = rt_eq(v3392, "::");
if (v3393) {
v3393 = (v3220>v3225); }
if (v3393) {
let v3395 = rt_sub(v3220, 1n);
let v3396 = rt_digits(v3395);
let v3397 = rt_lookup(p_t, v3396);
let v3398 = g_key("uses", v3397);
rt_put(p_t, v3398, "yes");
}
let v3399 = rt_lookup(p_t, "debugFile");
if (rt_eq(v3399, p_file)) {
let v3401 = rt_digits(v3220);
let v3402 = g_key("line", v3401);
let v3403 = rt_digits(v3226);
rt_put(p_t, v3402, v3403);
}
let v3404 = rt_digits(v3220);
rt_put(p_t, v3404, v3392);
let v3405 = rt_digits(v3220);
let v3406 = rt_concat("@", v3405);
rt_put(p_t, v3406, v3251);
let v3407 = rt_add(v3220, 1n);
v3220 = v3407;
}
}
}
}
let v3408 = rt_digits(v3220);
let v3409 = rt_concat("@", v3408);
let v3410 = rt_sub(v3228, v3227);
let v3411 = rt_add(v3410, 1n);
let v3412 = g_location(p_file, v3226, v3411);
rt_put(p_t, v3409, v3412);
let v3413 = rt_digits(v3225);
rt_put(p_t, "pos", v3413);
let v3414 = rt_add(v3220, 1n);
let v3415 = rt_digits(v3414);
rt_put(p_t, "nextToken", v3415);
}
function g_peek(p_t) {
let v3418 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3418, "")) {
return "=";
}
let v3420 = rt_lookup(p_t, "pos");
let v3421 = rt_lookup(p_t, v3420);
return v3421;
}
function g_errorAt(p_t, p_token, p_message) {
let v3424 = rt_concat("@", p_token);
let v3425 = rt_lookup(p_t, v3424);
let v3426 = v3425;
let v3427 = rt_lookup(p_t, p_token);
let v3428 = v3427;
if (rt_eq(v3428, "")) {
v3428 = "end of file";
}
let v3430 = g_cat(v3426, ": ", p_message);
let v3431 = g_cat(v3430, ", found ", v3428);
rt_fail(v3431);
}
function g_error(p_t, p_message) {
let v3434 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3434, "")) {
let v3436 = rt_lookup(p_t, "pendingEquals");
let v3437 = g_cat(v3436, ": ", p_message);
rt_fail(v3437);
}
let v3438 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v3438, p_message);
}
function g_take(p_t) {
let v3441 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3441, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v3443 = g_peek(p_t);
let v3444 = v3443;
if (rt_eq(v3444, "")) {
g_error(p_t, "unexpected end of file");
}
let v3446 = rt_lookup(p_t, "pos");
let v3447 = rt_number(v3446);
let v3448 = rt_add(v3447, 1n);
let v3449 = rt_digits(v3448);
rt_put(p_t, "pos", v3449);
return v3444;
}
function g_accept(p_t, p_word) {
let v3452 = g_peek(p_t);
if (rt_eq(v3452, p_word)) {
let v3454 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v3457 = g_accept(p_t, p_word);
if ((!v3457)) {
let v3459 = rt_concat("expected ", p_word);
g_error(p_t, v3459);
}
}
function g_identifier(p_t) {
let v3462 = g_peek(p_t);
let v3463 = v3462;
let v3464 = rt_byteAt(v3463, 0n);
let v3465 = g_letter(v3464);
let v3466 = (!v3465);
if (!v3466) {
v3466 = rt_eq(v3463, "true"); }
let v3467 = v3466;
if (!v3467) {
v3467 = rt_eq(v3463, "false"); }
let v3468 = v3467;
if (!v3468) {
v3468 = rt_eq(v3463, "if"); }
let v3469 = v3468;
if (!v3469) {
v3469 = rt_eq(v3463, "while"); }
let v3470 = v3469;
if (!v3470) {
v3470 = rt_eq(v3463, "else"); }
let v3471 = v3470;
if (!v3471) {
v3471 = rt_eq(v3463, "let"); }
let v3472 = v3471;
if (!v3472) {
v3472 = rt_eq(v3463, "var"); }
let v3473 = v3472;
if (!v3473) {
v3473 = rt_eq(v3463, "return"); }
let v3474 = v3473;
if (!v3474) {
v3474 = rt_eq(v3463, "struct"); }
let v3475 = v3474;
if (!v3475) {
v3475 = rt_eq(v3463, "fn"); }
let v3476 = v3475;
if (!v3476) {
v3476 = rt_eq(v3463, "match"); }
if (v3476) {
g_error(p_t, "expected identifier");
}
let v3478 = g_take(p_t);
return v3478;
}
function g_scalarInt(p_k) {
let v3481 = rt_eq(p_k, "Int");
if (!v3481) {
v3481 = rt_eq(p_k, "UInt"); }
let v3482 = v3481;
if (!v3482) {
v3482 = rt_eq(p_k, "Byte"); }
return v3482;
}
function g_floating(p_k) {
let v3485 = rt_eq(p_k, "F32");
if (!v3485) {
v3485 = rt_eq(p_k, "F64"); }
return v3485;
}
function g_closeType(p_t) {
let v3488 = g_peek(p_t);
if (rt_eq(v3488, ">=")) {
let v3490 = rt_lookup(p_t, "pos");
let v3491 = rt_concat("@", v3490);
let v3492 = rt_lookup(p_t, v3491);
let v3493 = v3492;
let v3494 = g_take(p_t);
rt_put(p_t, "pendingEquals", v3493);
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
let v3500 = rt_concat("Vec_", p_item);
let v3501 = v3500;
let v3502 = g_key("element", v3501);
rt_put(p_t, v3502, p_item);
return v3501;
}
function g_optionKind(p_t, p_item) {
let v3505 = rt_concat("Opt_", p_item);
let v3506 = v3505;
let v3507 = g_key("optional", v3506);
let v3508 = rt_lookup(p_t, v3507);
if (rt_eq(v3508, "")) {
let v3510 = g_key("optional", v3506);
rt_put(p_t, v3510, p_item);
let v3511 = g_native(p_t);
let v3512 = v3511;
if (v3512) {
v3512 = !rt_eq(p_item, "Generic"); }
if (v3512) {
let v3514 = g_typename(p_item);
let v3515 = g_cat("typedef struct { Bool ok; ", v3514, " val; } ");
let v3516 = v3515;
let v3517 = g_typename(v3506);
let v3518 = g_cat(v3516, v3517, ";");
g_declareType(p_t, v3518);
let v3519 = g_traceField(p_item, "val");
let v3520 = g_cat("if (v->ok) { ", v3519, "}");
g_tracer(p_t, v3506, v3520);
}
}
return v3506;
}
function g_kindOf(p_t) {
let v3523 = g_identifier(p_t);
let v3524 = v3523;
let v3525 = rt_lookup(p_t, "typeVar");
if (rt_eq(v3524, v3525)) {
let v3527 = rt_lookup(p_t, "concrete");
return v3527;
}
let v3528 = rt_eq(v3524, "String");
if (!v3528) {
v3528 = rt_eq(v3524, "Text"); }
if (v3528) {
return "Str";
}
if (rt_eq(v3524, "Float")) {
return "F64";
}
let v3531 = g_floating(v3524);
if (v3531) {
return v3524;
}
if (rt_eq(v3524, "Task")) {
g_requireToken(p_t, "<");
let v3534 = "Unit";
let v3535 = g_accept(p_t, "Unit");
if ((!v3535)) {
let v3537 = g_kindOf(p_t);
v3534 = v3537;
}
g_closeType(p_t);
let v3538 = g_taskKind(p_t, v3534);
return v3538;
}
if (rt_eq(v3524, "Result")) {
g_requireToken(p_t, "<");
let v3540 = g_kindOf(p_t);
let v3541 = v3540;
let v3542 = rt_eq(v3541, "Generic");
if (!v3542) {
let v3543 = g_key("payload", v3541);
let v3544 = rt_lookup(p_t, v3543);
v3542 = !rt_eq(v3544, ""); }
if (v3542) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v3546 = g_kindOf(p_t);
g_same(p_t, "Str", v3546);
g_closeType(p_t);
let v3547 = rt_concat("Res_", v3541);
let v3548 = v3547;
let v3549 = g_key("payload", v3548);
let v3550 = rt_lookup(p_t, v3549);
if (rt_eq(v3550, "")) {
let v3552 = g_key("payload", v3548);
rt_put(p_t, v3552, v3541);
let v3553 = g_native(p_t);
if (v3553) {
let v3555 = g_typename(v3541);
let v3556 = g_cat("typedef struct { Bool ok; ", v3555, " val; Str err; } ");
let v3557 = v3556;
let v3558 = g_typename(v3548);
let v3559 = rt_concat(v3558, ";");
let v3560 = rt_concat(v3557, v3559);
g_declareType(p_t, v3560);
let v3561 = g_traceField(v3541, "val");
let v3562 = v3561;
let v3563 = g_cat("if (v->ok) { ", v3562, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v3548, v3563);
}
}
return v3548;
}
let v3564 = rt_eq(v3524, "List");
if (!v3564) {
v3564 = rt_eq(v3524, "Option"); }
if (v3564) {
g_requireToken(p_t, "<");
let v3566 = g_kindOf(p_t);
let v3567 = v3566;
g_closeType(p_t);
if (rt_eq(v3524, "Option")) {
let v3569 = g_optionKind(p_t, v3567);
return v3569;
}
let v3570 = g_listKind(p_t, v3567);
return v3570;
}
let v3571 = g_key("enum", v3524);
let v3572 = rt_lookup(p_t, v3571);
let v3573 = !rt_eq(v3572, "");
if (!v3573) {
v3573 = rt_eq(v3524, "IntFn"); }
if (v3573) {
return v3524;
}
let v3575 = g_scalarInt(v3524);
let v3576 = (!v3575);
if (v3576) {
v3576 = !rt_eq(v3524, "Bool"); }
let v3577 = v3576;
if (v3577) {
v3577 = !rt_eq(v3524, "Str"); }
let v3578 = v3577;
if (v3578) {
v3578 = !rt_eq(v3524, "Table"); }
let v3579 = v3578;
if (v3579) {
let v3580 = g_key("struct", v3524);
let v3581 = rt_lookup(p_t, v3580);
v3579 = rt_eq(v3581, ""); }
if (v3579) {
let v3583 = rt_concat("unknown type ", v3524);
g_error(p_t, v3583);
}
return v3524;
}
function g_parsingTemplate(p_t) {
let v3586 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v3586, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v3589 = g_parsingTemplate(p_t);
let v3590 = v3589;
if (v3590) {
let v3591 = rt_eq(p_expected, "Generic");
if (!v3591) {
v3591 = rt_eq(p_actual, "Generic"); }
v3590 = v3591; }
if (v3590) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v3594 = rt_concat("expected ", p_expected);
let v3595 = g_cat(v3594, ", got ", p_actual);
g_error(p_t, v3595);
}
}
function g_native(p_t) {
let v3598 = rt_lookup(p_t, "native");
return rt_eq(v3598, "yes");
}
function g_taskKind(p_t, p_k) {
let v3601 = rt_lookup(p_t, "web");
if (rt_eq(v3601, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v3603 = rt_concat("Task_", p_k);
let v3604 = v3603;
let v3605 = g_key("joined", v3604);
rt_put(p_t, v3605, p_k);
return v3604;
}
function g_isTask(p_k) {
let v3608 = rt_bytes(p_k);
let v3609 = (v3608>=5n);
if (v3609) {
let v3610 = rt_cut(p_k, 0n, 5n);
v3609 = rt_eq(v3610, "Task_"); }
return v3609;
}
function g_inFrame(p_t) {
let v3613 = g_native(p_t);
let v3614 = v3613;
if (v3614) {
let v3615 = rt_lookup(p_t, "suspends");
v3614 = rt_eq(v3615, "yes"); }
return v3614;
}
function g_typename(p_k) {
let v3618 = g_isTask(p_k);
if (v3618) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v3621 = rt_bytes(p_k);
let v3622 = (v3621>=4n);
if (v3622) {
let v3623 = rt_cut(p_k, 0n, 4n);
v3622 = rt_eq(v3623, "Vec_"); }
if (v3622) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v3626 = g_scalarInt(p_k);
let v3627 = v3626;
if (!v3627) {
let v3628 = g_floating(p_k);
v3627 = v3628; }
let v3629 = v3627;
if (!v3629) {
v3629 = rt_eq(p_k, "Ints"); }
let v3630 = v3629;
if (!v3630) {
v3630 = rt_eq(p_k, "Bool"); }
let v3631 = v3630;
if (!v3631) {
v3631 = rt_eq(p_k, "Str"); }
let v3632 = v3631;
if (!v3632) {
v3632 = rt_eq(p_k, "Table"); }
if (v3632) {
return p_k;
}
let v3634 = rt_concat("R_", p_k);
return v3634;
}
function g_localSlot(p_t, p_k, p_id) {
let v3637 = g_inFrame(p_t);
if ((!v3637)) {
return p_id;
}
let v3639 = g_typename(p_k);
let v3640 = rt_concat(p_id, "; ");
let v3641 = g_cat(v3639, " ", v3640);
let v3642 = v3641;
let v3643 = rt_lookup(p_t, "slots");
let v3644 = rt_concat(v3643, v3642);
rt_put(p_t, "slots", v3644);
let v3645 = rt_lookup(p_t, "traces");
let v3646 = g_traceField(p_k, p_id);
let v3647 = rt_concat(v3645, v3646);
rt_put(p_t, "traces", v3647);
let v3648 = rt_concat("f->", p_id);
return v3648;
}
function g_declaration(p_t, p_k, p_id) {
let v3651 = g_inFrame(p_t);
if (v3651) {
return p_id;
}
let v3653 = g_native(p_t);
if (v3653) {
let v3655 = g_typename(p_k);
let v3656 = g_cat(v3655, " ", p_id);
return v3656;
}
let v3657 = rt_concat("let ", p_id);
return v3657;
}
function g_emit(p_t, p_line) {
let v3660 = g_x64(p_t);
let v3661 = (!v3660);
if (v3661) {
let v3662 = g_parsingTemplate(p_t);
v3661 = (!v3662); }
if (v3661) {
let v3664 = rt_concat(p_line, "\n");
rt_pushText(p_t, v3664);
}
}
function g_managed(p_k) {
let v3667 = !rt_eq(p_k, "Unit");
if (v3667) {
let v3668 = g_scalarInt(p_k);
v3667 = (!v3668); }
let v3669 = v3667;
if (v3669) {
let v3670 = g_floating(p_k);
v3669 = (!v3670); }
let v3671 = v3669;
if (v3671) {
v3671 = !rt_eq(p_k, "Bool"); }
return v3671;
}
function g_traceField(p_k, p_field) {
let v3674 = g_managed(p_k);
if ((!v3674)) {
return "";
}
let v3676 = g_typename(p_k);
let v3677 = g_cat("rt_trace_", v3676, "(&v->");
let v3678 = g_cat(v3677, p_field, "); ");
return v3678;
}
function g_tracer(p_t, p_k, p_fields) {
let v3681 = g_typename(p_k);
let v3682 = v3681;
let v3683 = g_cat("static void rt_trace_", v3682, "(void *p) { ");
let v3684 = v3683;
let v3685 = g_cat(v3684, v3682, " *v = p; (void)v; ");
let v3686 = g_cat(v3685, p_fields, "}");
g_declareType(p_t, v3686);
}
function g_root(p_t, p_k, p_id) {
let v3689 = g_native(p_t);
let v3690 = v3689;
if (v3690) {
let v3691 = g_inFrame(p_t);
v3690 = (!v3691); }
let v3692 = v3690;
if (v3692) {
let v3693 = g_managed(p_k);
v3692 = v3693; }
if (v3692) {
let v3695 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v3696 = g_typename(p_k);
let v3697 = g_cat(v3695, v3696, ");");
g_emit(p_t, v3697);
}
}
function g_saveRoots(p_t) {
let v3700 = g_native(p_t);
if ((!v3700)) {
return "";
}
let v3702 = g_inFrame(p_t);
if (v3702) {
g_emit(p_t, "rt_collect();");
return "";
}
let v3704 = g_fresh(p_t);
let v3705 = v3704;
let v3706 = g_cat("size_t ", v3705, " = rt_checkpoint();");
g_emit(p_t, v3706);
return v3705;
}
function g_restoreRoots(p_t, p_id) {
let v3709 = g_native(p_t);
let v3710 = v3709;
if (v3710) {
let v3711 = g_inFrame(p_t);
v3710 = (!v3711); }
if (v3710) {
let v3713 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v3713);
}
}
function g_declareType(p_t, p_definition) {
let v3716 = rt_lookup(p_t, "types");
let v3717 = g_cat(v3716, p_definition, "\n");
rt_put(p_t, "types", v3717);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v3720 = g_key("fn", p_name);
let v3721 = rt_lookup(p_t, v3720);
if (!rt_eq(v3721, "")) {
let v3723 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3723);
}
let v3724 = g_key("fn", p_name);
rt_put(p_t, v3724, p_result);
let v3725 = g_key("params", p_name);
rt_put(p_t, v3725, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v3728 = g_key("builtin", p_name);
rt_put(p_t, v3728, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v3731 = g_key("uses", p_name);
let v3732 = rt_lookup(p_t, v3731);
let v3733 = rt_eq(v3732, "");
if (!v3733) {
let v3734 = g_key("module", p_name);
let v3735 = rt_lookup(p_t, v3734);
v3733 = !rt_eq(v3735, ""); }
let v3736 = v3733;
if (!v3736) {
let v3737 = g_key("struct", p_name);
let v3738 = rt_lookup(p_t, v3737);
v3736 = !rt_eq(v3738, ""); }
if (v3736) {
return p_n;
}
let v3740 = p_host;
if (v3740) {
let v3741 = rt_lookup(p_t, "web");
v3740 = rt_eq(v3741, "yes"); }
if (v3740) {
let v3743 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v3743);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
if (rt_eq(p_name, "lists")) {
rt_put(p_t, "standardLists", "yes");
}
let v3746 = g_cat("selfhost/std/", p_name, ".gran");
let v3747 = v3746;
let v3748 = g_kit(p_t, v3747);
g_lex(p_t, v3747, v3748);
let v3749 = g_key("module", p_name);
rt_put(p_t, v3749, "yes");
let v3750 = rt_concat(p_name, "::");
let v3751 = g_scan(p_t, v3747, v3750, p_n, false);
return v3751;
}
function g_standardLibrary(p_t, p_start) {
let v3754 = g_standard(p_t, "redis", p_start, true);
let v3755 = v3754;
let v3756 = g_standard(p_t, "async_redis", v3755, true);
v3755 = v3756;
let v3757 = g_standard(p_t, "channel", v3755, true);
v3755 = v3757;
let v3758 = g_standard(p_t, "parallel", v3755, true);
v3755 = v3758;
let v3759 = g_standard(p_t, "desktop", v3755, true);
v3755 = v3759;
let v3760 = g_standard(p_t, "async_io", v3755, true);
v3755 = v3760;
let v3761 = g_standard(p_t, "ws", v3755, true);
v3755 = v3761;
let v3762 = g_standard(p_t, "http_stream", v3755, true);
v3755 = v3762;
let v3763 = rt_hasKey(p_t, "freestanding");
if (v3763) {
let v3765 = g_standard(p_t, "https", v3755, true);
v3755 = v3765;
}
let v3766 = g_standard(p_t, "server", v3755, true);
v3755 = v3766;
let v3767 = g_standard(p_t, "network", v3755, true);
v3755 = v3767;
let v3768 = g_standard(p_t, "sql", v3755, true);
v3755 = v3768;
let v3769 = g_standard(p_t, "kv", v3755, true);
v3755 = v3769;
let v3770 = g_standard(p_t, "sqlite", v3755, true);
v3755 = v3770;
let v3771 = g_standard(p_t, "streams", v3755, true);
v3755 = v3771;
let v3772 = g_standard(p_t, "json", v3755, false);
v3755 = v3772;
let v3773 = g_standard(p_t, "csv", v3755, false);
v3755 = v3773;
let v3774 = g_standard(p_t, "http", v3755, true);
v3755 = v3774;
let v3775 = g_standard(p_t, "files", v3755, true);
v3755 = v3775;
let v3776 = g_standard(p_t, "console", v3755, true);
v3755 = v3776;
let v3777 = g_standard(p_t, "lists", v3755, false);
v3755 = v3777;
let v3778 = g_standard(p_t, "numbers", v3755, false);
v3755 = v3778;
let v3779 = g_standard(p_t, "algorithms", v3755, false);
v3755 = v3779;
let v3780 = g_standard(p_t, "structures", v3755, false);
v3755 = v3780;
let v3781 = g_standard(p_t, "graphs", v3755, false);
v3755 = v3781;
let v3782 = g_standard(p_t, "strings", v3755, false);
return v3782;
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
let v3785 = rt_lookup(p_t, "web");
if (rt_eq(v3785, "yes")) {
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
let v3788 = rt_hasKey(p_t, "freestanding");
if (v3788) {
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
let v3792 = g_key("struct", p_name);
let v3793 = rt_lookup(p_t, v3792);
let v3794 = !rt_eq(v3793, "");
if (!v3794) {
let v3795 = g_key("enum", p_name);
let v3796 = rt_lookup(p_t, v3795);
v3794 = !rt_eq(v3796, ""); }
let v3797 = v3794;
if (!v3797) {
let v3798 = g_key("module", p_name);
let v3799 = rt_lookup(p_t, v3798);
v3797 = !rt_eq(v3799, ""); }
if (v3797) {
g_error(p_t, "duplicate type name");
}
let v3801 = rt_eq(p_name, "Option");
if (!v3801) {
v3801 = rt_eq(p_name, "IntFn"); }
let v3802 = v3801;
if (!v3802) {
v3802 = rt_eq(p_name, "Some"); }
let v3803 = v3802;
if (!v3803) {
v3803 = rt_eq(p_name, "None"); }
let v3804 = v3803;
if (!v3804) {
let v3805 = rt_bytes(p_name);
let v3806 = (v3805>=4n);
if (v3806) {
let v3807 = rt_cut(p_name, 0n, 4n);
let v3808 = rt_eq(v3807, "Vec_");
if (!v3808) {
let v3809 = rt_cut(p_name, 0n, 4n);
v3808 = rt_eq(v3809, "Opt_"); }
v3806 = v3808; }
v3804 = v3806; }
if (v3804) {
g_error(p_t, "reserved type name");
}
let v3811 = rt_eq(p_name, "Task");
if (!v3811) {
let v3812 = g_isTask(p_name);
v3811 = v3812; }
let v3813 = v3811;
if (!v3813) {
v3813 = rt_eq(p_name, "Generic"); }
let v3814 = v3813;
if (!v3814) {
v3814 = rt_eq(p_name, "Result"); }
let v3815 = v3814;
if (!v3815) {
v3815 = rt_eq(p_name, "Ok"); }
let v3816 = v3815;
if (!v3816) {
v3816 = rt_eq(p_name, "Err"); }
let v3817 = v3816;
if (!v3817) {
let v3818 = rt_bytes(p_name);
let v3819 = (v3818>=4n);
if (v3819) {
let v3820 = rt_cut(p_name, 0n, 4n);
v3819 = rt_eq(v3820, "Res_"); }
v3817 = v3819; }
let v3821 = v3817;
if (!v3821) {
let v3822 = g_floating(p_name);
v3821 = v3822; }
let v3823 = v3821;
if (!v3823) {
v3823 = rt_eq(p_name, "Float"); }
let v3824 = v3823;
if (!v3824) {
let v3825 = g_scalarInt(p_name);
v3824 = v3825; }
let v3826 = v3824;
if (!v3826) {
v3826 = rt_eq(p_name, "Ints"); }
let v3827 = v3826;
if (!v3827) {
v3827 = rt_eq(p_name, "List"); }
let v3828 = v3827;
if (!v3828) {
v3828 = rt_eq(p_name, "Str"); }
let v3829 = v3828;
if (!v3829) {
v3829 = rt_eq(p_name, "Bool"); }
let v3830 = v3829;
if (!v3830) {
v3830 = rt_eq(p_name, "Table"); }
let v3831 = v3830;
if (!v3831) {
v3831 = rt_eq(p_name, "Text"); }
let v3832 = v3831;
if (!v3832) {
v3832 = rt_eq(p_name, "String"); }
let v3833 = v3832;
if (!v3833) {
v3833 = rt_eq(p_name, "Unit"); }
if (v3833) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v3837 = g_identifier(p_t);
let v3838 = v3837;
g_typeNameAvailable(p_t, v3838);
g_requireToken(p_t, "{");
let v3839 = 0n;
let v3840 = true;
while (true) {
let v3841 = v3840;
if (v3841) {
let v3842 = g_peek(p_t);
v3841 = !rt_eq(v3842, "}"); }
if (!(v3841)) break;
let v3844 = g_identifier(p_t);
let v3845 = g_cat(v3838, "::", v3844);
let v3846 = g_key("case", v3845);
let v3847 = v3846;
let v3848 = rt_hasKey(p_t, v3847);
if (v3848) {
g_error(p_t, "duplicate enum variant");
}
let v3850 = rt_digits(v3839);
rt_put(p_t, v3847, v3850);
let v3851 = rt_add(v3839, 1n);
v3839 = v3851;
let v3852 = g_accept(p_t, ",");
v3840 = v3852;
}
g_requireToken(p_t, "}");
if ((v3839==0n)) {
g_error(p_t, "empty enum");
}
let v3854 = g_key("enum", v3838);
let v3855 = rt_digits(v3839);
rt_put(p_t, v3854, v3855);
let v3856 = g_native(p_t);
if (v3856) {
let v3858 = g_typename(v3838);
let v3859 = g_cat("typedef Int ", v3858, ";");
g_declareType(p_t, v3859);
g_tracer(p_t, v3838, "");
}
}
function g_record(p_t) {
let v3862 = g_identifier(p_t);
let v3863 = v3862;
g_typeNameAvailable(p_t, v3863);
g_requireToken(p_t, "{");
let v3864 = "";
let v3865 = "";
let v3866 = "";
let v3867 = "";
let v3868 = "";
let v3869 = true;
let v3870 = 8n;
let v3871 = true;
while (true) {
let v3872 = v3871;
if (v3872) {
let v3873 = g_peek(p_t);
v3872 = !rt_eq(v3873, "}"); }
if (!(v3872)) break;
let v3875 = g_identifier(p_t);
let v3876 = v3875;
g_requireToken(p_t, ":");
let v3877 = g_kindOf(p_t);
let v3878 = v3877;
let v3879 = g_key("field", v3863);
let v3880 = g_key(v3879, v3876);
let v3881 = v3880;
let v3882 = rt_lookup(p_t, v3881);
if (!rt_eq(v3882, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v3881, v3878);
let v3884 = g_x64(p_t);
if (v3884) {
let v3886 = rt_concat("disp:", v3881);
let v3887 = rt_digits(v3870);
rt_put(p_t, v3886, v3887);
let v3888 = rt_add(v3870, 8n);
v3870 = v3888;
}
let v3889 = rt_lookup(p_t, "web");
if (rt_eq(v3889, "yes")) {
let v3891 = !rt_eq(v3878, "Bool");
if (v3891) {
v3891 = !rt_eq(v3878, "Int"); }
let v3892 = v3891;
if (v3892) {
v3892 = !rt_eq(v3878, "Str"); }
if (v3892) {
v3869 = false;
}
if (!rt_eq(v3868, "")) {
let v3895 = rt_concat(v3868, ",");
v3868 = v3895;
}
let v3896 = g_cat("[\"", v3876, "\",");
let v3897 = g_cat("\"", v3878, "\"]");
let v3898 = g_cat(v3868, v3896, v3897);
v3868 = v3898;
}
let v3899 = g_cat(v3864, v3878, ":");
v3864 = v3899;
let v3900 = rt_concat("m_", v3876);
let v3901 = g_declaration(p_t, v3878, v3900);
let v3902 = g_cat(v3865, v3901, "; ");
v3865 = v3902;
let v3903 = g_native(p_t);
if (v3903) {
let v3905 = rt_concat("m_", v3876);
let v3906 = g_traceField(v3878, v3905);
let v3907 = rt_concat(v3866, v3906);
v3866 = v3907;
}
if (!rt_eq(v3867, "")) {
let v3909 = rt_concat(v3867, ",");
v3867 = v3909;
}
let v3910 = g_cat(v3867, "m_", v3876);
v3867 = v3910;
let v3911 = g_accept(p_t, ",");
v3871 = v3911;
}
g_requireToken(p_t, "}");
if (rt_eq(v3864, "")) {
g_error(p_t, "record requires fields");
}
let v3913 = v3869;
if (v3913) {
v3913 = !rt_eq(v3868, ""); }
if (v3913) {
let v3915 = g_key("wire", v3863);
let v3916 = g_cat("[", v3868, "]");
rt_put(p_t, v3915, v3916);
}
g_registerFn(p_t, v3863, v3863, v3864);
let v3917 = g_key("struct", v3863);
rt_put(p_t, v3917, "yes");
let v3918 = g_native(p_t);
if (v3918) {
let v3920 = g_cat("typedef struct { ", v3865, "} R_");
let v3921 = g_cat(v3920, v3863, ";");
g_declareType(p_t, v3921);
g_tracer(p_t, v3863, v3866);
}
else {
let v3923 = g_cat("function g_", v3863, "(");
let v3924 = g_cat("){return {", v3867, "};}");
let v3925 = g_cat(v3923, v3867, v3924);
g_emit(p_t, v3925);
}
}
function g_signature(p_t, p_name) {
let v3928 = g_key("fn", p_name);
let v3929 = rt_lookup(p_t, v3928);
if (!rt_eq(v3929, "")) {
let v3931 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3931);
}
g_requireToken(p_t, "(");
let v3932 = "";
let v3933 = "";
let v3934 = 0n;
let v3935 = g_accept(p_t, ")");
if ((!v3935)) {
let v3937 = true;
while (true) {
if (!(v3937)) break;
let v3939 = g_identifier(p_t);
let v3940 = v3939;
let v3941 = g_key("parameter", p_name);
let v3942 = g_key(v3941, v3940);
let v3943 = v3942;
let v3944 = rt_lookup(p_t, v3943);
if (!rt_eq(v3944, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v3946 = g_kindOf(p_t);
let v3947 = v3946;
rt_put(p_t, v3943, v3947);
let v3948 = g_key("param", p_name);
let v3949 = rt_digits(v3934);
let v3950 = g_key(v3948, v3949);
rt_put(p_t, v3950, v3940);
let v3951 = rt_add(v3934, 1n);
v3934 = v3951;
let v3952 = g_cat(v3932, v3947, ":");
v3932 = v3952;
if (!rt_eq(v3933, "")) {
let v3954 = rt_concat(v3933, ", ");
v3933 = v3954;
}
let v3955 = g_native(p_t);
if (v3955) {
let v3957 = g_typename(v3947);
let v3958 = g_cat(v3933, v3957, " ");
v3933 = v3958;
}
let v3959 = g_cat(v3933, "p_", v3940);
v3933 = v3959;
let v3960 = g_accept(p_t, ",");
v3937 = v3960;
}
g_requireToken(p_t, ")");
}
let v3961 = "Unit";
let v3962 = g_accept(p_t, "->");
if (v3962) {
let v3964 = g_kindOf(p_t);
v3961 = v3964;
}
g_registerFn(p_t, p_name, v3961, v3932);
let v3965 = g_key("arity", p_name);
let v3966 = rt_digits(v3934);
rt_put(p_t, v3965, v3966);
let v3967 = "function";
let v3968 = g_native(p_t);
if (v3968) {
let v3970 = g_typename(v3961);
v3967 = v3970;
let v3971 = g_key("async", p_name);
let v3972 = rt_lookup(p_t, v3971);
if (!rt_eq(v3972, "")) {
v3967 = "Future";
}
if (rt_eq(v3933, "")) {
v3933 = "void";
}
}
let v3975 = g_key("symbol", p_name);
let v3976 = rt_lookup(p_t, v3975);
let v3977 = g_cat(v3967, " ", v3976);
let v3978 = rt_concat(v3933, ")");
let v3979 = g_cat(v3977, "(", v3978);
return v3979;
}
function g_sibling(p_file, p_name) {
let v3982 = rt_bytes(p_file);
let v3983 = v3982;
while (true) {
let v3984 = (v3983>0n);
if (v3984) {
let v3985 = rt_sub(v3983, 1n);
let v3986 = rt_byteAt(p_file, v3985);
v3984 = (v3986!=47n); }
let v3987 = v3984;
if (v3987) {
let v3988 = rt_sub(v3983, 1n);
let v3989 = rt_byteAt(p_file, v3988);
v3987 = (v3989!=92n); }
if (!(v3987)) break;
let v3991 = rt_sub(v3983, 1n);
v3983 = v3991;
}
let v3992 = rt_cut(p_file, 0n, v3983);
let v3993 = g_cat(v3992, p_name, ".gran");
return v3993;
}
function g_interfaceDecl(p_t) {
let v3996 = g_identifier(p_t);
let v3997 = v3996;
let v3998 = g_key("interface", v3997);
let v3999 = v3998;
let v4000 = rt_lookup(p_t, v3999);
if (!rt_eq(v4000, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v4002 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v4003 = g_accept(p_t, "}");
if (!((!v4003))) break;
g_requireToken(p_t, "fn");
let v4005 = g_identifier(p_t);
let v4006 = v4005;
let v4007 = g_key(v3999, v4006);
let v4008 = v4007;
let v4009 = g_signature(p_t, v4008);
let v4010 = g_key("param", v4008);
let v4011 = g_key(v4010, "0");
let v4012 = rt_lookup(p_t, v4011);
let v4013 = !rt_eq(v4012, "self");
if (!v4013) {
let v4014 = g_key("parameter", v4008);
let v4015 = g_key(v4014, "self");
let v4016 = rt_lookup(p_t, v4015);
v4013 = !rt_eq(v4016, "Generic"); }
if (v4013) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v4018 = rt_digits(v4002);
let v4019 = g_key(v3999, v4018);
rt_put(p_t, v4019, v4006);
let v4020 = rt_add(v4002, 1n);
v4002 = v4020;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v4002==0n)) {
g_error(p_t, "empty interface");
}
let v4022 = rt_digits(v4002);
rt_put(p_t, v3999, v4022);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v4028 = g_key("param", p_name);
let v4029 = rt_digits(p_i);
let v4030 = g_key(v4028, v4029);
let v4031 = rt_lookup(p_t, v4030);
let v4032 = v4031;
let v4033 = g_key("parameter", p_name);
let v4034 = g_key(v4033, v4032);
let v4035 = rt_lookup(p_t, v4034);
return v4035;
}
function g_implementation(p_t, p_file, p_index) {
let v4038 = g_identifier(p_t);
let v4039 = v4038;
let v4040 = g_key("interface", v4039);
let v4041 = v4040;
let v4042 = rt_lookup(p_t, v4041);
if (rt_eq(v4042, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v4044 = g_identifier(p_t);
let v4045 = v4044;
let v4046 = g_key("struct", v4045);
let v4047 = rt_lookup(p_t, v4046);
if (rt_eq(v4047, "")) {
g_error(p_t, "impl requires a record");
}
let v4049 = g_key("impl", v4039);
let v4050 = g_key(v4049, v4045);
let v4051 = v4050;
let v4052 = rt_lookup(p_t, v4051);
if (!rt_eq(v4052, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v4054 = rt_concat(v4045, "::");
let v4055 = v4054;
g_requireToken(p_t, "{");
let v4056 = g_scan(p_t, p_file, v4055, p_index, true);
let v4057 = v4056;
g_requireToken(p_t, "}");
let v4058 = rt_lookup(p_t, v4041);
let v4059 = rt_number(v4058);
let v4060 = v4059;
let v4061 = rt_sub(v4057, p_index);
if ((v4061!=v4060)) {
g_error(p_t, "wrong method count");
}
let v4063 = rt_dictionary();
let v4064 = v4063;
let v4065 = p_index;
while (true) {
if (!((v4065<v4057))) break;
let v4067 = rt_digits(v4065);
let v4068 = g_key("function", v4067);
let v4069 = rt_lookup(p_t, v4068);
let v4070 = v4069;
rt_put(v4064, v4070, "yes");
let v4071 = rt_add(v4065, 1n);
v4065 = v4071;
}
let v4072 = 0n;
while (true) {
if (!((v4072<v4060))) break;
let v4074 = rt_digits(v4072);
let v4075 = g_key(v4041, v4074);
let v4076 = rt_lookup(p_t, v4075);
let v4077 = v4076;
let v4078 = g_key(v4041, v4077);
let v4079 = v4078;
let v4080 = rt_concat(v4055, v4077);
let v4081 = v4080;
let v4082 = rt_lookup(v4064, v4081);
if (rt_eq(v4082, "")) {
let v4084 = rt_concat("missing interface method ", v4081);
g_error(p_t, v4084);
}
let v4085 = g_key("generic", v4081);
let v4086 = rt_lookup(p_t, v4085);
if (!rt_eq(v4086, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v4088 = g_key("arity", v4079);
let v4089 = rt_lookup(p_t, v4088);
let v4090 = v4089;
let v4091 = g_key("arity", v4081);
let v4092 = rt_lookup(p_t, v4091);
if (!rt_eq(v4092, v4090)) {
let v4094 = rt_concat("wrong parameter count for ", v4081);
g_error(p_t, v4094);
}
let v4095 = 0n;
while (true) {
let v4096 = rt_number(v4090);
if (!((v4095<v4096))) break;
let v4098 = g_parameterKind(p_t, v4079, v4095);
let v4099 = g_concreteSelf(v4098, v4045);
let v4100 = g_parameterKind(p_t, v4081, v4095);
g_same(p_t, v4099, v4100);
let v4101 = rt_add(v4095, 1n);
v4095 = v4101;
}
let v4102 = g_key("fn", v4079);
let v4103 = rt_lookup(p_t, v4102);
let v4104 = g_concreteSelf(v4103, v4045);
let v4105 = g_key("fn", v4081);
let v4106 = rt_lookup(p_t, v4105);
g_same(p_t, v4104, v4106);
let v4107 = rt_add(v4072, 1n);
v4072 = v4107;
}
rt_put(p_t, v4051, "yes");
return v4057;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v4110 = p_index;
while (true) {
let v4111 = g_peek(p_t);
let v4112 = !rt_eq(v4111, "");
if (v4112) {
let v4113 = p_inlineBody;
if (v4113) {
let v4114 = g_peek(p_t);
v4113 = rt_eq(v4114, "}"); }
v4112 = (!v4113); }
if (!(v4112)) break;
let v4116 = rt_eq(p_space, "");
if (v4116) {
let v4117 = g_accept(p_t, "interface");
v4116 = v4117; }
if (v4116) {
g_interfaceDecl(p_t);
}
else {
let v4119 = rt_eq(p_space, "");
if (v4119) {
let v4120 = g_accept(p_t, "impl");
v4119 = v4120; }
if (v4119) {
let v4122 = g_implementation(p_t, p_file, v4110);
v4110 = v4122;
}
else {
let v4123 = g_accept(p_t, "mod");
if (v4123) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v4126 = g_identifier(p_t);
let v4127 = v4126;
let v4128 = g_key("module", v4127);
let v4129 = rt_lookup(p_t, v4128);
if (!rt_eq(v4129, "")) {
g_error(p_t, "duplicate module");
}
let v4131 = g_key("module", v4127);
rt_put(p_t, v4131, "yes");
let v4132 = rt_concat(v4127, "::");
let v4133 = v4132;
let v4134 = g_accept(p_t, ";");
if (v4134) {
let v4136 = rt_lookup(p_t, "pos");
let v4137 = v4136;
let v4138 = g_sibling(p_file, v4127);
let v4139 = v4138;
let v4140 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v4140)) {
let v4142 = rt_concat(v4127, ".gran");
v4139 = v4142;
}
let v4143 = g_key("dependency", v4127);
let v4144 = rt_hasKey(p_t, v4143);
if (v4144) {
let v4146 = g_key("dependencyFile", v4127);
let v4147 = rt_lookup(p_t, v4146);
v4139 = v4147;
let v4148 = g_key("dependency", v4127);
let v4149 = rt_lookup(p_t, v4148);
g_lex(p_t, v4139, v4149);
}
else {
if (rt_eq(p_file, v4139)) {
g_error(p_t, "cannot import current file");
}
let v4152 = rt_hasKey(p_t, "compilerSources");
if (v4152) {
let v4154 = g_kit(p_t, v4139);
g_lex(p_t, v4139, v4154);
}
else {
let v4156 = rt_readText(v4139);
g_lex(p_t, v4139, v4156);
}
}
let v4157 = g_scan(p_t, v4139, v4133, v4110, false);
v4110 = v4157;
rt_put(p_t, "pos", v4137);
}
else {
g_requireToken(p_t, "{");
let v4159 = g_scan(p_t, p_file, v4133, v4110, true);
v4110 = v4159;
g_requireToken(p_t, "}");
}
}
else {
let v4160 = rt_eq(p_space, "");
if (v4160) {
let v4161 = g_accept(p_t, "enum");
v4160 = v4161; }
if (v4160) {
g_enumeration(p_t);
}
else {
let v4163 = g_accept(p_t, "struct");
if (v4163) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v4167 = g_accept(p_t, "async");
let v4168 = v4167;
g_requireToken(p_t, "fn");
let v4169 = g_identifier(p_t);
let v4170 = rt_concat(p_space, v4169);
let v4171 = v4170;
if (v4168) {
let v4173 = rt_lookup(p_t, "web");
if (rt_eq(v4173, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v4175 = g_key("async", v4171);
rt_put(p_t, v4175, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v4176 = rt_eq(v4171, "Some");
if (!v4176) {
v4176 = rt_eq(v4171, "None"); }
let v4177 = v4176;
if (!v4177) {
v4177 = rt_eq(v4171, "print"); }
let v4178 = v4177;
if (!v4178) {
v4178 = rt_eq(v4171, "Ok"); }
let v4179 = v4178;
if (!v4179) {
v4179 = rt_eq(v4171, "Err"); }
if (v4179) {
g_error(p_t, "reserved function name");
}
let v4181 = rt_digits(v4110);
let v4182 = rt_concat("module_fn_", v4181);
let v4183 = v4182;
if (rt_eq(p_space, "")) {
let v4185 = rt_concat("g_", v4171);
v4183 = v4185;
}
let v4186 = g_key("symbol", v4171);
rt_put(p_t, v4186, v4183);
let v4187 = g_key("space", v4171);
rt_put(p_t, v4187, p_space);
let v4188 = g_accept(p_t, "<");
let v4189 = v4188;
if (v4189) {
let v4191 = g_identifier(p_t);
let v4192 = v4191;
rt_put(p_t, "typeVar", v4192);
rt_put(p_t, "concrete", "Generic");
let v4193 = g_key("generic", v4171);
rt_put(p_t, v4193, v4192);
let v4194 = g_accept(p_t, ":");
if (v4194) {
let v4196 = g_identifier(p_t);
let v4197 = v4196;
let v4198 = g_key("interface", v4197);
let v4199 = rt_lookup(p_t, v4198);
if (rt_eq(v4199, "")) {
g_error(p_t, "unknown interface bound");
}
let v4201 = g_key("constraint", v4171);
rt_put(p_t, v4201, v4197);
}
g_requireToken(p_t, ">");
let v4202 = g_key("template", v4171);
let v4203 = rt_lookup(p_t, "pos");
rt_put(p_t, v4202, v4203);
}
let v4204 = g_signature(p_t, v4171);
let v4205 = v4204;
rt_put(p_t, "typeVar", "");
if (v4189) {
let v4207 = g_key("param", v4171);
let v4208 = g_key(v4207, "0");
let v4209 = rt_lookup(p_t, v4208);
let v4210 = v4209;
let v4211 = g_key("parameter", v4171);
let v4212 = g_key(v4211, v4210);
let v4213 = rt_lookup(p_t, v4212);
if (!rt_eq(v4213, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v4215 = rt_digits(v4110);
let v4216 = g_key("function", v4215);
rt_put(p_t, v4216, v4171);
let v4217 = g_key("header", v4171);
rt_put(p_t, v4217, v4205);
let v4218 = g_key("body", v4171);
let v4219 = rt_lookup(p_t, "pos");
rt_put(p_t, v4218, v4219);
let v4220 = g_native(p_t);
let v4221 = v4220;
if (v4221) {
v4221 = (!v4189); }
if (v4221) {
let v4223 = rt_lookup(p_t, "prototypes");
let v4224 = g_cat(v4223, v4205, ";\n");
rt_put(p_t, "prototypes", v4224);
}
let v4225 = rt_add(v4110, 1n);
v4110 = v4225;
g_requireToken(p_t, "{");
let v4226 = 1n;
while (true) {
if (!((v4226>0n))) break;
let v4228 = g_take(p_t);
let v4229 = v4228;
if (rt_eq(v4229, "{")) {
let v4231 = rt_add(v4226, 1n);
v4226 = v4231;
}
if (rt_eq(v4229, "}")) {
let v4233 = rt_sub(v4226, 1n);
v4226 = v4233;
}
}
}
}
}
}
}
}
return v4110;
}
function g_fresh(p_t) {
let v4236 = rt_lookup(p_t, "counter");
let v4237 = rt_number(v4236);
let v4238 = rt_add(v4237, 1n);
let v4239 = rt_digits(v4238);
let v4240 = v4239;
rt_put(p_t, "counter", v4240);
let v4241 = rt_concat("v", v4240);
return v4241;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v4244 = rt_lookup(p_t, "scope");
let v4245 = g_key(v4244, p_name);
let v4246 = v4245;
let v4247 = rt_lookup(p_t, v4246);
if (!rt_eq(v4247, "")) {
let v4249 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v4249);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v4246, p_code);
let v4251 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v4251, "")) {
let v4253 = rt_lookup(p_t, "scope");
let v4254 = g_key("visible", v4253);
let v4255 = v4254;
let v4256 = rt_lookup(p_t, v4255);
let v4257 = g_cat("[\"", p_name, "\"]:");
let v4258 = rt_concat(p_code, ",");
let v4259 = g_cat(v4256, v4257, v4258);
rt_put(p_t, v4255, v4259);
}
let v4260 = g_key("kind", p_code);
rt_put(p_t, v4260, p_k);
if (p_mutable) {
let v4262 = g_key("mut", p_code);
rt_put(p_t, v4262, "yes");
}
else {
let v4264 = g_key("mut", p_code);
rt_put(p_t, v4264, "");
}
}
function g_findBinding(p_t, p_name) {
let v4267 = rt_lookup(p_t, "scope");
let v4268 = v4267;
while (true) {
if (!(!rt_eq(v4268, ""))) break;
let v4270 = g_key(v4268, p_name);
let v4271 = rt_lookup(p_t, v4270);
let v4272 = v4271;
if (!rt_eq(v4272, "")) {
return v4272;
}
let v4274 = g_key("parent", v4268);
let v4275 = rt_lookup(p_t, v4274);
v4268 = v4275;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v4278 = g_findBinding(p_t, p_name);
let v4279 = v4278;
if (rt_eq(v4279, "")) {
let v4281 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v4281);
}
let v4282 = g_key("kind", v4279);
let v4283 = rt_lookup(p_t, v4282);
let v4284 = v4283;
let v4285 = g_x64(p_t);
let v4286 = v4285;
if (v4286) {
v4286 = rt_eq(v4279, "arg"); }
if (v4286) {
let v4288 = g_Expr("Int", "-16(%rbp)");
return v4288;
}
let v4289 = rt_lookup(p_t, "lambda");
let v4290 = !rt_eq(v4289, "");
if (v4290) {
v4290 = !rt_eq(v4279, "arg"); }
if (v4290) {
g_same(p_t, "Int", v4284);
let v4292 = rt_lookup(p_t, "captureCount");
let v4293 = v4292;
let v4294 = g_x64(p_t);
if (v4294) {
let v4296 = rt_lookup(p_t, "captures");
let v4297 = v4296;
if (!rt_eq(v4297, "")) {
let v4299 = rt_concat(v4297, ", ");
v4297 = v4299;
}
let v4300 = rt_concat(v4297, v4279);
rt_put(p_t, "captures", v4300);
let v4301 = rt_number(v4293);
let v4302 = rt_add(v4301, 1n);
let v4303 = rt_digits(v4302);
rt_put(p_t, "captureCount", v4303);
let v4304 = module_fn_29(p_t, "Int", v4293);
let v4305 = v4304;
let v4306 = rt_concat("-24(%rbp), ", v4305.m_code);
let v4307 = module_fn_41(p_t, "Int", "gran_index", v4306);
return v4307;
}
let v4308 = rt_lookup(p_t, "captures");
let v4309 = g_cat(v4308, ",", v4279);
rt_put(p_t, "captures", v4309);
let v4310 = rt_number(v4293);
let v4311 = rt_add(v4310, 1n);
let v4312 = rt_digits(v4311);
rt_put(p_t, "captureCount", v4312);
let v4313 = g_cat("env[", v4293, "]");
let v4314 = g_Expr(v4284, v4313);
return v4314;
}
let v4315 = g_Expr(v4284, v4279);
return v4315;
}
function g_storeTemp(p_t, p_k, p_code) {
let v4318 = g_x64(p_t);
if (v4318) {
g_error(p_t, "unsupported x64 expression");
}
let v4320 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4320, "")) {
let v4322 = g_Expr(p_k, p_code);
return v4322;
}
if (rt_eq(p_k, "Unit")) {
let v4324 = rt_concat(p_code, ";");
g_emit(p_t, v4324);
let v4325 = g_Expr("Unit", "");
return v4325;
}
let v4326 = g_fresh(p_t);
let v4327 = g_localSlot(p_t, p_k, v4326);
let v4328 = v4327;
let v4329 = g_declaration(p_t, p_k, v4328);
let v4330 = rt_concat(p_code, ";");
let v4331 = g_cat(v4329, " = ", v4330);
g_emit(p_t, v4331);
g_root(p_t, p_k, v4328);
let v4332 = g_Expr(p_k, v4328);
return v4332;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v4335 = g_native(p_t);
if (v4335) {
let v4337 = g_typename(p_k);
let v4338 = g_cat("(", v4337, "){");
let v4339 = v4338;
if (p_ok) {
let v4341 = rt_concat(v4339, ".ok=true,.val=");
let v4342 = g_cat(v4341, p_value, "}");
return v4342;
}
let v4343 = rt_concat(v4339, ".ok=false,.err=");
let v4344 = g_cat(v4343, p_value, "}");
return v4344;
}
if (p_ok) {
let v4346 = g_cat("({ok:true,val:", p_value, "})");
return v4346;
}
let v4347 = g_cat("({ok:false,err:", p_value, "})");
return v4347;
}
function g_specialize(p_t, p_name, p_k) {
let v4350 = g_key("generic", p_name);
let v4351 = rt_lookup(p_t, v4350);
let v4352 = v4351;
if (rt_eq(v4352, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v4355 = g_key("constraint", p_name);
let v4356 = rt_lookup(p_t, v4355);
let v4357 = v4356;
let v4358 = !rt_eq(v4357, "");
if (v4358) {
let v4359 = g_key("impl", v4357);
let v4360 = g_key(v4359, p_k);
let v4361 = rt_lookup(p_t, v4360);
v4358 = rt_eq(v4361, ""); }
if (v4358) {
let v4363 = g_cat(p_k, " does not implement ", v4357);
g_error(p_t, v4363);
}
let v4364 = g_key(p_name, p_k);
let v4365 = v4364;
let v4366 = g_key("fn", v4365);
let v4367 = rt_lookup(p_t, v4366);
if (!rt_eq(v4367, "")) {
return v4365;
}
let v4369 = rt_lookup(p_t, "count");
let v4370 = v4369;
let v4371 = rt_lookup(p_t, "pos");
let v4372 = v4371;
let v4373 = rt_lookup(p_t, "typeVar");
let v4374 = v4373;
let v4375 = rt_lookup(p_t, "concrete");
let v4376 = v4375;
rt_put(p_t, "typeVar", v4352);
rt_put(p_t, "concrete", p_k);
let v4377 = g_key("template", p_name);
let v4378 = rt_lookup(p_t, v4377);
rt_put(p_t, "pos", v4378);
let v4379 = g_key("symbol", v4365);
let v4380 = rt_concat("instance_", v4370);
rt_put(p_t, v4379, v4380);
let v4381 = g_key("async", v4365);
let v4382 = g_key("async", p_name);
let v4383 = rt_lookup(p_t, v4382);
rt_put(p_t, v4381, v4383);
let v4384 = g_signature(p_t, v4365);
let v4385 = v4384;
let v4386 = g_key("function", v4370);
rt_put(p_t, v4386, v4365);
let v4387 = g_key("header", v4365);
rt_put(p_t, v4387, v4385);
let v4388 = g_key("body", v4365);
let v4389 = rt_lookup(p_t, "pos");
rt_put(p_t, v4388, v4389);
let v4390 = g_key("space", v4365);
let v4391 = g_key("space", p_name);
let v4392 = rt_lookup(p_t, v4391);
rt_put(p_t, v4390, v4392);
let v4393 = g_key("substitution", v4365);
rt_put(p_t, v4393, v4352);
let v4394 = g_key("actual", v4365);
rt_put(p_t, v4394, p_k);
let v4395 = rt_number(v4370);
let v4396 = rt_add(v4395, 1n);
let v4397 = rt_digits(v4396);
rt_put(p_t, "count", v4397);
let v4398 = g_native(p_t);
if (v4398) {
let v4400 = rt_lookup(p_t, "prototypes");
let v4401 = g_cat(v4400, v4385, ";\n");
rt_put(p_t, "prototypes", v4401);
}
rt_put(p_t, "typeVar", v4374);
rt_put(p_t, "concrete", v4376);
rt_put(p_t, "pos", v4372);
return v4365;
}
function g_showTypes(p_types) {
let v4404 = rt_dictionary();
let v4405 = v4404;
let v4406 = 0n;
let v4407 = 0n;
while (true) {
let v4408 = rt_bytes(p_types);
if (!((v4407<v4408))) break;
let v4410 = rt_byteAt(p_types, v4407);
if ((v4410==58n)) {
if ((v4406!=0n)) {
rt_pushText(v4405, ", ");
}
let v4413 = rt_cut(p_types, v4406, v4407);
rt_pushText(v4405, v4413);
let v4414 = rt_add(v4407, 1n);
v4406 = v4414;
}
let v4415 = rt_add(v4407, 1n);
v4407 = v4415;
}
let v4416 = rt_finish(v4405);
let v4417 = g_cat("(", v4416, ")");
return v4417;
}
function g_arithmeticBody(p_t, p_name, p_param) {
let v4420 = g_key("body", p_name);
let v4421 = rt_lookup(p_t, v4420);
let v4422 = v4421;
let v4423 = rt_eq(v4422, "");
if (!v4423) {
v4423 = rt_eq(p_param, ""); }
if (v4423) {
return false;
}
let v4425 = rt_number(v4422);
let v4426 = rt_add(v4425, 1n);
let v4427 = v4426;
let v4428 = rt_digits(v4427);
let v4429 = rt_lookup(p_t, v4428);
if (!rt_eq(v4429, "return")) {
return false;
}
let v4431 = rt_add(v4427, 1n);
let v4432 = v4431;
while (true) {
let v4433 = rt_add(v4427, 14n);
if (!((v4432<v4433))) break;
let v4435 = rt_digits(v4432);
let v4436 = rt_lookup(p_t, v4435);
let v4437 = v4436;
if (rt_eq(v4437, ";")) {
let v4439 = rt_add(v4432, 1n);
let v4440 = rt_digits(v4439);
let v4441 = rt_lookup(p_t, v4440);
return rt_eq(v4441, "}");
}
let v4442 = !rt_eq(v4437, p_param);
if (v4442) {
v4442 = !rt_eq(v4437, "+"); }
let v4443 = v4442;
if (v4443) {
v4443 = !rt_eq(v4437, "-"); }
let v4444 = v4443;
if (v4444) {
v4444 = !rt_eq(v4437, "*"); }
let v4445 = v4444;
if (v4445) {
v4445 = !rt_eq(v4437, "/"); }
let v4446 = v4445;
if (v4446) {
v4446 = !rt_eq(v4437, "%"); }
if (v4446) {
let v4448 = rt_bytes(v4437);
if ((v4448==0n)) {
return false;
}
let v4450 = 0n;
while (true) {
let v4451 = rt_bytes(v4437);
if (!((v4450<v4451))) break;
let v4453 = rt_byteAt(v4437, v4450);
let v4454 = (v4453<48n);
if (!v4454) {
let v4455 = rt_byteAt(v4437, v4450);
v4454 = (v4455>57n); }
if (v4454) {
return false;
}
let v4457 = rt_add(v4450, 1n);
v4450 = v4457;
}
}
let v4458 = rt_add(v4432, 1n);
v4432 = v4458;
}
return false;
}
function g_inlineArithmetic(p_t, p_name, p_param, p_value) {
let v4461 = rt_lookup(p_t, "pos");
let v4462 = v4461;
let v4463 = rt_lookup(p_t, "scope");
let v4464 = v4463;
let v4465 = g_key("mut", p_value);
let v4466 = rt_lookup(p_t, v4465);
let v4467 = v4466;
let v4468 = g_fresh(p_t);
rt_put(p_t, "scope", v4468);
g_bind(p_t, p_param, "Int", p_value, false);
let v4469 = g_key("body", p_name);
let v4470 = rt_lookup(p_t, v4469);
let v4471 = rt_number(v4470);
let v4472 = rt_add(v4471, 2n);
let v4473 = rt_digits(v4472);
rt_put(p_t, "pos", v4473);
let v4474 = g_expression(p_t, 1n);
let v4475 = v4474;
rt_put(p_t, "pos", v4462);
rt_put(p_t, "scope", v4464);
let v4476 = g_key("mut", p_value);
rt_put(p_t, v4476, v4467);
return v4475;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v4479 = "";
let v4480 = "";
let v4481 = p_receiver.m_kind;
if (!rt_eq(v4481, "")) {
let v4483 = rt_concat(v4481, ":");
v4479 = v4483;
v4480 = p_receiver.m_code;
}
let v4484 = "";
let v4485 = g_accept(p_t, ")");
if ((!v4485)) {
let v4487 = true;
while (true) {
if (!(v4487)) break;
let v4489 = g_expression(p_t, 1n);
let v4490 = v4489;
if (!rt_eq(v4481, "")) {
v4484 = v4490.m_code;
}
if (rt_eq(v4490.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v4481, "")) {
v4481 = v4490.m_kind;
}
if (!rt_eq(v4480, "")) {
let v4495 = rt_concat(v4480, ", ");
v4480 = v4495;
}
let v4496 = rt_concat(v4480, v4490.m_code);
v4480 = v4496;
let v4497 = g_cat(v4479, v4490.m_kind, ":");
v4479 = v4497;
let v4498 = g_accept(p_t, ",");
v4487 = v4498;
}
g_requireToken(p_t, ")");
}
let v4499 = g_parsingTemplate(p_t);
if (v4499) {
let v4501 = g_Expr("Generic", "");
return v4501;
}
let v4502 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4502, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v4504 = g_findBinding(p_t, p_original);
let v4505 = v4504;
let v4506 = !rt_eq(v4505, "");
if (v4506) {
let v4507 = g_key("kind", v4505);
let v4508 = rt_lookup(p_t, v4507);
v4506 = rt_eq(v4508, "IntFn"); }
if (v4506) {
g_same(p_t, "Int:", v4479);
let v4510 = g_x64(p_t);
if (v4510) {
let v4512 = g_cat(v4505, ", ", v4480);
let v4513 = module_fn_41(p_t, "Int", "gran_apply", v4512);
return v4513;
}
let v4514 = g_cat("rt_apply(", v4505, ", ");
let v4515 = g_cat(v4514, v4480, ")");
let v4516 = g_storeTemp(p_t, "Int", v4515);
return v4516;
}
if (rt_eq(p_original, "Some")) {
let v4518 = rt_eq(v4481, "");
if (!v4518) {
let v4519 = rt_concat(v4481, ":");
v4518 = !rt_eq(v4479, v4519); }
if (v4518) {
g_error(p_t, "Some expects one value");
}
let v4521 = g_optionKind(p_t, v4481);
let v4522 = v4521;
let v4523 = g_x64(p_t);
if (v4523) {
let v4525 = module_fn_46(p_t, v4522, v4481, v4480, true);
return v4525;
}
let v4526 = g_variant(p_t, v4522, true, v4480);
let v4527 = g_storeTemp(p_t, v4522, v4526);
return v4527;
}
let v4528 = rt_lookup(p_t, "web");
let v4529 = rt_eq(v4528, "yes");
if (v4529) {
let v4530 = rt_eq(p_original, "ui::decode");
if (!v4530) {
v4530 = rt_eq(p_original, "ui::post"); }
let v4531 = v4530;
if (!v4531) {
v4531 = rt_eq(p_original, "ui::int"); }
v4529 = v4531; }
if (v4529) {
let v4533 = rt_concat("Res_", v4481);
let v4534 = v4533;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v4479);
rt_put(p_t, "payload:Res_Int", "Int");
let v4536 = g_cat("rt_wireInt(", v4480, ")");
let v4537 = g_storeTemp(p_t, "Res_Int", v4536);
return v4537;
}
let v4538 = g_key("wire", v4481);
let v4539 = rt_lookup(p_t, v4538);
let v4540 = v4539;
if (rt_eq(v4540, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v4542 = g_cat(v4540, ", ", v4480);
let v4543 = v4542;
if (rt_eq(p_original, "ui::post")) {
let v4545 = rt_concat(v4481, ":Str:Str:");
g_same(p_t, v4545, v4479);
let v4546 = g_cat("rt_wirePost(", v4543, ")");
let v4547 = g_storeTemp(p_t, "Unit", v4546);
return v4547;
}
let v4548 = rt_concat(v4481, ":Str:");
g_same(p_t, v4548, v4479);
let v4549 = g_key("payload", v4534);
rt_put(p_t, v4549, v4481);
let v4550 = g_cat("rt_wireDecode(", v4543, ")");
let v4551 = g_storeTemp(p_t, v4534, v4550);
return v4551;
}
let v4552 = g_key("element", v4481);
let v4553 = rt_lookup(p_t, v4552);
let v4554 = v4553;
let v4555 = !rt_eq(v4554, "");
if (v4555) {
let v4556 = rt_eq(p_original, "len");
if (!v4556) {
v4556 = rt_eq(p_original, "append"); }
let v4557 = v4556;
if (!v4557) {
v4557 = rt_eq(p_original, "index"); }
v4555 = v4557; }
if (v4555) {
if (rt_eq(p_original, "len")) {
let v4560 = rt_concat(v4481, ":");
g_same(p_t, v4560, v4479);
let v4561 = g_x64(p_t);
if (v4561) {
let v4563 = module_fn_41(p_t, "Int", "gran_len", v4480);
return v4563;
}
let v4564 = g_native(p_t);
if (v4564) {
let v4566 = rt_concat(v4480, ".size");
let v4567 = g_Expr("Int", v4566);
return v4567;
}
let v4568 = g_cat("rt_len(", v4480, ")");
let v4569 = g_storeTemp(p_t, "Int", v4568);
return v4569;
}
if (rt_eq(p_original, "index")) {
let v4571 = rt_concat(v4481, ":Int:");
g_same(p_t, v4571, v4479);
let v4572 = g_x64(p_t);
if (v4572) {
let v4574 = module_fn_41(p_t, v4554, "gran_index", v4480);
return v4574;
}
let v4575 = g_vectorIndex(p_t, v4554, v4480);
return v4575;
}
let v4576 = rt_concat(v4554, ":");
let v4577 = g_cat(v4481, ":", v4576);
g_same(p_t, v4577, v4479);
let v4578 = g_x64(p_t);
if (v4578) {
let v4580 = module_fn_41(p_t, v4481, "gran_append", v4480);
return v4580;
}
let v4581 = g_native(p_t);
if ((!v4581)) {
let v4583 = g_cat("rt_append(", v4480, ")");
let v4584 = g_storeTemp(p_t, v4481, v4583);
return v4584;
}
let v4585 = rt_bytes(v4480);
let v4586 = rt_bytes(v4484);
let v4587 = rt_sub(v4585, v4586);
let v4588 = rt_sub(v4587, 2n);
let v4589 = rt_cut(v4480, 0n, v4588);
let v4590 = v4589;
let v4591 = g_typename(v4554);
let v4592 = g_cat("(", v4591, "[]){");
let v4593 = v4592;
let v4594 = g_cat("rt_extend(", v4590, ", ");
let v4595 = rt_concat(v4484, "})");
let v4596 = g_cat(v4594, v4593, v4595);
let v4597 = g_storeTemp(p_t, v4481, v4596);
return v4597;
}
let v4598 = g_specialize(p_t, p_original, v4481);
let v4599 = v4598;
let v4600 = rt_eq(v4599, "Ok");
if (!v4600) {
v4600 = rt_eq(v4599, "Err"); }
if (v4600) {
let v4602 = rt_lookup(p_t, "return");
let v4603 = v4602;
let v4604 = g_key("payload", v4603);
let v4605 = rt_lookup(p_t, v4604);
let v4606 = v4605;
if (rt_eq(v4606, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v4599, "Ok")) {
let v4609 = rt_concat(v4606, ":");
g_same(p_t, v4609, v4479);
}
else {
g_same(p_t, "Str:", v4479);
}
let v4611 = g_x64(p_t);
if (v4611) {
let v4613 = module_fn_46(p_t, v4603, v4481, v4480, rt_eq(v4599, "Ok"));
return v4613;
}
let v4614 = g_variant(p_t, v4603, rt_eq(v4599, "Ok"), v4480);
let v4615 = g_storeTemp(p_t, v4603, v4614);
return v4615;
}
if (rt_eq(v4599, "print")) {
let v4617 = !rt_eq(v4479, "F32:");
if (v4617) {
v4617 = !rt_eq(v4479, "F64:"); }
let v4618 = v4617;
if (v4618) {
v4618 = !rt_eq(v4479, "Int:"); }
let v4619 = v4618;
if (v4619) {
v4619 = !rt_eq(v4479, "UInt:"); }
let v4620 = v4619;
if (v4620) {
v4620 = !rt_eq(v4479, "Byte:"); }
let v4621 = v4620;
if (v4621) {
v4621 = !rt_eq(v4479, "Str:"); }
let v4622 = v4621;
if (v4622) {
v4622 = !rt_eq(v4479, "Bool:"); }
if (v4622) {
g_error(p_t, "print expects one scalar");
}
let v4624 = "rt_printStr";
if (rt_eq(v4479, "Int:")) {
v4624 = "rt_printInt";
}
let v4626 = rt_eq(v4479, "UInt:");
if (!v4626) {
v4626 = rt_eq(v4479, "Byte:"); }
if (v4626) {
v4624 = "rt_printUInt";
}
if (rt_eq(v4479, "Bool:")) {
v4624 = "rt_printBool";
}
if (rt_eq(v4479, "F32:")) {
v4624 = "rt_printF32";
}
if (rt_eq(v4479, "F64:")) {
v4624 = "rt_printF64";
}
let v4631 = g_x64(p_t);
if (v4631) {
let v4633 = rt_bytes(v4624);
let v4634 = rt_cut(v4624, 3n, v4633);
let v4635 = rt_concat("gran_", v4634);
let v4636 = module_fn_41(p_t, "Unit", v4635, v4480);
return v4636;
}
let v4637 = rt_concat(v4480, ")");
let v4638 = g_cat(v4624, "(", v4637);
let v4639 = g_storeTemp(p_t, "Unit", v4638);
return v4639;
}
let v4640 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v4640, "")) {
let v4642 = rt_eq(v4599, "tasks::sleep");
if (!v4642) {
v4642 = rt_eq(v4599, "tasks::yield_now"); }
if (v4642) {
let v4644 = "rt_taskYield";
if (rt_eq(v4599, "tasks::sleep")) {
g_same(p_t, "Int:", v4479);
v4644 = "rt_taskSleep";
}
else {
g_same(p_t, "", v4479);
}
let v4647 = g_x64(p_t);
if (v4647) {
let v4649 = g_taskKind(p_t, "Unit");
let v4650 = rt_bytes(v4644);
let v4651 = rt_cut(v4644, 3n, v4650);
let v4652 = rt_concat("gran_", v4651);
let v4653 = module_fn_41(p_t, v4649, v4652, v4480);
return v4653;
}
let v4654 = g_taskKind(p_t, "Unit");
let v4655 = rt_concat(v4480, ")");
let v4656 = g_cat(v4644, "(", v4655);
let v4657 = g_storeTemp(p_t, v4654, v4656);
return v4657;
}
let v4658 = rt_eq(v4599, "tasks::cancel");
if (!v4658) {
v4658 = rt_eq(v4599, "tasks::cancelled"); }
if (v4658) {
g_same(p_t, "Task_Unit:", v4479);
let v4660 = g_x64(p_t);
if (v4660) {
if (rt_eq(v4599, "tasks::cancel")) {
let v4663 = module_fn_41(p_t, "Bool", "gran_taskCancel", v4480);
return v4663;
}
let v4664 = module_fn_41(p_t, "Bool", "gran_taskCancelled", v4480);
return v4664;
}
if (rt_eq(v4599, "tasks::cancel")) {
let v4666 = g_cat("rt_taskCancel(", v4480, ")");
let v4667 = g_storeTemp(p_t, "Bool", v4666);
return v4667;
}
let v4668 = g_cat("rt_taskCancelled(", v4480, ")");
let v4669 = g_storeTemp(p_t, "Bool", v4668);
return v4669;
}
if (rt_eq(v4599, "tasks::ready")) {
let v4671 = g_isTask(v4481);
let v4672 = (!v4671);
if (!v4672) {
let v4673 = rt_concat(v4481, ":");
v4672 = !rt_eq(v4479, v4673); }
if (v4672) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v4675 = g_x64(p_t);
if (v4675) {
let v4677 = module_fn_41(p_t, "Bool", "gran_taskReady", v4480);
return v4677;
}
let v4678 = g_cat("rt_taskReady(", v4480, ")");
let v4679 = g_storeTemp(p_t, "Bool", v4678);
return v4679;
}
}
let v4680 = g_key("fn", v4599);
let v4681 = rt_lookup(p_t, v4680);
let v4682 = v4681;
if (rt_eq(v4682, "")) {
let v4684 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v4684);
}
let v4685 = g_key("async", v4599);
let v4686 = rt_lookup(p_t, v4685);
if (!rt_eq(v4686, "")) {
let v4688 = g_taskKind(p_t, v4682);
v4682 = v4688;
}
let v4689 = g_key("params", v4599);
let v4690 = rt_lookup(p_t, v4689);
let v4691 = v4690;
if (!rt_eq(v4691, v4479)) {
let v4693 = g_showTypes(v4691);
let v4694 = rt_concat("expected ", v4693);
let v4695 = g_showTypes(v4479);
let v4696 = g_cat(v4694, ", got ", v4695);
g_errorAt(p_t, p_token, v4696);
}
let v4697 = g_key("symbol", v4599);
let v4698 = rt_lookup(p_t, v4697);
let v4699 = v4698;
if (rt_eq(v4699, "")) {
let v4701 = rt_concat("g_", v4599);
v4699 = v4701;
}
let v4702 = g_key("builtin", v4599);
let v4703 = rt_lookup(p_t, v4702);
if (!rt_eq(v4703, "")) {
let v4705 = rt_bytes(v4599);
let v4706 = (v4705>=4n);
if (v4706) {
let v4707 = rt_cut(v4599, 0n, 4n);
v4706 = rt_eq(v4707, "host"); }
if (v4706) {
rt_put(p_t, "io", "yes");
if (rt_eq(v4599, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v4710 = rt_eq(v4599, "hostListen");
if (!v4710) {
v4710 = rt_eq(v4599, "hostPoll"); }
let v4711 = v4710;
if (!v4711) {
v4711 = rt_eq(v4599, "hostReply"); }
let v4712 = v4711;
if (!v4712) {
v4712 = rt_eq(v4599, "hostStop"); }
let v4713 = v4712;
if (!v4713) {
v4713 = rt_eq(v4599, "hostChannel"); }
if (v4713) {
rt_put(p_t, "serverHost", "yes");
}
let v4715 = rt_eq(v4599, "hostLaunch");
if (!v4715) {
v4715 = rt_eq(v4599, "hostJob"); }
let v4716 = v4715;
if (!v4716) {
v4716 = rt_eq(v4599, "hostSleep"); }
if (v4716) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v4599, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v4599, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v4720 = rt_eq(v4599, "hostRedis");
if (!v4720) {
v4720 = rt_eq(v4599, "hostRedisStart"); }
let v4721 = v4720;
if (!v4721) {
v4721 = rt_eq(v4599, "hostRedisPoll"); }
if (v4721) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v4599, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v4724 = rt_eq(v4599, "hostDownload");
if (!v4724) {
v4724 = rt_eq(v4599, "hostReceive"); }
if (v4724) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v4599, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v4727 = rt_eq(v4599, "hostStream");
if (!v4727) {
v4727 = rt_eq(v4599, "hostChunk"); }
let v4728 = v4727;
if (!v4728) {
v4728 = rt_eq(v4599, "hostSend"); }
if (v4728) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v4730 = rt_concat("rt_", v4599);
v4699 = v4730;
let v4731 = rt_bytes(v4599);
let v4732 = (v4731>4n);
if (v4732) {
let v4733 = rt_cut(v4599, 0n, 4n);
v4732 = rt_eq(v4733, "ui::"); }
if (v4732) {
let v4735 = rt_bytes(v4599);
let v4736 = rt_cut(v4599, 4n, v4735);
let v4737 = rt_concat("ui.", v4736);
v4699 = v4737;
}
}
let v4738 = g_x64(p_t);
if (v4738) {
let v4740 = rt_hasKey(p_t, "freestanding");
if (v4740) {
let v4742 = rt_eq(v4599, "lists::sorted");
if (v4742) {
let v4743 = rt_hasKey(p_t, "standardLists");
v4742 = v4743; }
if (v4742) {
v4699 = "gran_sortedInts";
}
let v4745 = rt_eq(v4682, "Int");
if (v4745) {
v4745 = rt_eq(v4479, "Int:"); }
let v4746 = v4745;
if (v4746) {
let v4747 = rt_lookup(p_t, "suspends");
v4746 = rt_eq(v4747, ""); }
let v4748 = v4746;
if (v4748) {
let v4749 = rt_lookup(p_t, "lambda");
v4748 = rt_eq(v4749, ""); }
if (v4748) {
let v4751 = g_key("param", v4599);
let v4752 = g_key(v4751, "0");
let v4753 = rt_lookup(p_t, v4752);
let v4754 = v4753;
let v4755 = g_arithmeticBody(p_t, v4599, v4754);
if (v4755) {
let v4757 = g_inlineArithmetic(p_t, v4599, v4754, v4480);
return v4757;
}
}
}
if (rt_eq(v4599, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v4599, "runtimeFree")) {
let v4760 = rt_hasKey(p_t, "freestanding");
if (v4760) {
let v4762 = module_fn_29(p_t, "Bool", "true");
return v4762;
}
let v4763 = module_fn_29(p_t, "Bool", "false");
return v4763;
}
let v4764 = g_key("struct", v4599);
let v4765 = rt_lookup(p_t, v4764);
if (!rt_eq(v4765, "")) {
let v4767 = module_fn_42(p_t, v4599, v4480);
return v4767;
}
let v4768 = g_key("builtin", v4599);
let v4769 = rt_lookup(p_t, v4768);
if (!rt_eq(v4769, "")) {
let v4771 = rt_concat("gran_", v4599);
v4699 = v4771;
}
let v4772 = module_fn_41(p_t, v4682, v4699, v4480);
return v4772;
}
let v4773 = g_native(p_t);
let v4774 = v4773;
if (v4774) {
let v4775 = g_key("struct", v4599);
let v4776 = rt_lookup(p_t, v4775);
v4774 = !rt_eq(v4776, ""); }
if (v4774) {
let v4778 = g_cat("(R_", v4599, "){");
let v4779 = g_cat(v4778, v4480, "}");
let v4780 = g_storeTemp(p_t, v4682, v4779);
return v4780;
}
let v4781 = rt_concat(v4480, ")");
let v4782 = g_cat(v4699, "(", v4781);
let v4783 = g_storeTemp(p_t, v4682, v4782);
return v4783;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v4786 = g_native(p_t);
if ((!v4786)) {
let v4788 = g_cat("rt_index(", p_values, ")");
let v4789 = g_storeTemp(p_t, p_elem, v4788);
return v4789;
}
let v4790 = g_typename(p_elem);
let v4791 = g_cat("*(", v4790, " *)rt_element(");
let v4792 = g_cat(v4791, p_values, ")");
let v4793 = g_storeTemp(p_t, p_elem, v4792);
return v4793;
}
function g_listLiteral(p_t) {
let v4796 = rt_lookup(p_t, "hint");
let v4797 = g_key("element", v4796);
let v4798 = rt_lookup(p_t, v4797);
let v4799 = v4798;
rt_put(p_t, "hint", "");
let v4800 = "";
let v4801 = 0n;
let v4802 = true;
while (true) {
let v4803 = v4802;
if (v4803) {
let v4804 = g_peek(p_t);
v4803 = !rt_eq(v4804, "]"); }
if (!(v4803)) break;
let v4806 = g_expression(p_t, 1n);
let v4807 = v4806;
if (rt_eq(v4799, "")) {
v4799 = v4807.m_kind;
}
g_same(p_t, v4799, v4807.m_kind);
if ((v4801>0n)) {
let v4810 = rt_concat(v4800, ", ");
v4800 = v4810;
}
let v4811 = rt_concat(v4800, v4807.m_code);
v4800 = v4811;
let v4812 = rt_add(v4801, 1n);
v4801 = v4812;
let v4813 = g_accept(p_t, ",");
v4802 = v4813;
}
g_requireToken(p_t, "]");
if (rt_eq(v4799, "")) {
v4799 = "Int";
}
let v4815 = g_listKind(p_t, v4799);
let v4816 = v4815;
let v4817 = g_x64(p_t);
if (v4817) {
let v4819 = module_fn_45(p_t, v4800, v4816, v4799);
return v4819;
}
let v4820 = g_native(p_t);
if ((!v4820)) {
let v4822 = g_cat("[", v4800, "]");
let v4823 = g_storeTemp(p_t, v4816, v4822);
return v4823;
}
if (!rt_eq(v4799, "Int")) {
let v4825 = "NULL";
let v4826 = g_managed(v4799);
if (v4826) {
let v4828 = g_typename(v4799);
let v4829 = rt_concat("rt_trace_", v4828);
v4825 = v4829;
}
let v4830 = "NULL";
if ((v4801>0n)) {
let v4832 = g_typename(v4799);
let v4833 = g_cat("(", v4832, "[]){");
let v4834 = g_cat(v4833, v4800, "}");
v4830 = v4834;
}
let v4835 = g_typename(v4799);
let v4836 = g_cat("sizeof(", v4835, "), ");
let v4837 = v4836;
let v4838 = rt_digits(v4801);
let v4839 = g_cat(v4838, ", ", v4837);
let v4840 = g_cat(v4830, ", ", v4839);
let v4841 = v4840;
let v4842 = rt_concat(v4825, ")");
let v4843 = g_cat("rt_vector(", v4841, v4842);
let v4844 = g_storeTemp(p_t, v4816, v4843);
return v4844;
}
if ((v4801==0n)) {
let v4846 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v4846;
}
let v4847 = g_cat("rt_list((Int[]){", v4800, "}, ");
let v4848 = v4847;
let v4849 = rt_digits(v4801);
let v4850 = g_cat(v4848, v4849, ")");
let v4851 = g_storeTemp(p_t, "Ints", v4850);
return v4851;
}
function g_quoteToken(p_t, p_word) {
let v4854 = g_native(p_t);
let v4855 = v4854;
let v4856 = rt_lookup(p_t, "web");
let v4857 = rt_eq(v4856, "yes");
let v4858 = (!v4855);
if (v4858) {
v4858 = (!v4857); }
if (v4858) {
return p_word;
}
let v4860 = rt_dictionary();
let v4861 = v4860;
let v4862 = 0n;
let v4863 = 0n;
while (true) {
let v4864 = rt_bytes(p_word);
if (!((v4863<v4864))) break;
let v4866 = rt_byteAt(p_word, v4863);
let v4867 = v4866;
let v4868 = v4855;
if (v4868) {
v4868 = (v4867==63n); }
let v4869 = v4868;
if (!v4869) {
let v4870 = v4857;
if (v4870) {
v4870 = (v4867==60n); }
v4869 = v4870; }
if (v4869) {
let v4872 = rt_cut(p_word, v4862, v4863);
rt_pushText(v4861, v4872);
if (v4855) {
rt_pushText(v4861, "\\?");
}
else {
rt_pushText(v4861, "\\x3c");
}
let v4875 = rt_add(v4863, 1n);
v4862 = v4875;
}
let v4876 = rt_add(v4863, 1n);
v4863 = v4876;
}
let v4877 = rt_cut(p_word, v4862, v4863);
rt_pushText(v4861, v4877);
let v4878 = rt_finish(v4861);
return v4878;
}
function g_suspend(p_t, p_job) {
let v4881 = rt_lookup(p_t, "suspends");
if (rt_eq(v4881, "")) {
g_error(p_t, "await requires async fn");
}
let v4883 = g_parsingTemplate(p_t);
if (v4883) {
let v4885 = g_Expr("Generic", "");
return v4885;
}
let v4886 = g_key("joined", p_job.m_kind);
let v4887 = rt_lookup(p_t, v4886);
let v4888 = v4887;
if (rt_eq(v4888, "")) {
g_error(p_t, "await expects a Task");
}
let v4890 = g_x64(p_t);
if (v4890) {
let v4892 = module_fn_37(p_t, p_job, v4888);
return v4892;
}
let v4893 = g_native(p_t);
if ((!v4893)) {
let v4895 = g_cat("(yield ", p_job.m_code, ")");
let v4896 = g_storeTemp(p_t, v4888, v4895);
return v4896;
}
let v4897 = rt_lookup(p_t, "counter");
let v4898 = rt_number(v4897);
let v4899 = rt_add(v4898, 1n);
let v4900 = rt_digits(v4899);
let v4901 = v4900;
rt_put(p_t, "counter", v4901);
let v4902 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v4902);
let v4903 = g_cat("self->pc = ", v4901, "; return; case ");
let v4904 = g_cat(v4903, v4901, ":;");
g_emit(p_t, v4904);
let v4905 = g_Expr("Unit", "");
let v4906 = v4905;
if (!rt_eq(v4888, "Unit")) {
let v4908 = g_typename(v4888);
let v4909 = g_cat("*(", v4908, " *)self->wait->value");
let v4910 = g_storeTemp(p_t, v4888, v4909);
v4906 = v4910;
}
g_emit(p_t, "self->wait = NULL;");
return v4906;
}
function g_closure(p_t) {
let v4913 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4913, "")) {
g_error(p_t, "nested closure");
}
let v4915 = g_identifier(p_t);
let v4916 = v4915;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v4917 = g_fresh(p_t);
let v4918 = v4917;
let v4919 = rt_lookup(p_t, "scope");
let v4920 = v4919;
let v4921 = g_key("parent", v4918);
rt_put(p_t, v4921, v4920);
rt_put(p_t, "scope", v4918);
g_bind(p_t, v4916, "Int", "arg", false);
rt_put(p_t, "lambda", v4918);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v4922 = g_x64(p_t);
if (v4922) {
module_fn_49(p_t, v4918);
}
let v4924 = g_expression(p_t, 1n);
let v4925 = v4924;
g_same(p_t, "Int", v4925.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v4920);
let v4926 = rt_lookup(p_t, "captures");
let v4927 = v4926;
let v4928 = g_x64(p_t);
if (v4928) {
let v4930 = module_fn_50(p_t, v4918, v4925.m_code, v4927);
return v4930;
}
let v4931 = g_native(p_t);
if ((!v4931)) {
let v4933 = g_cat("((env)=>arg=>", v4925.m_code, ")([");
let v4934 = v4933;
let v4935 = g_cat(v4934, v4927, "])");
let v4936 = g_storeTemp(p_t, "IntFn", v4935);
return v4936;
}
let v4937 = rt_concat("lambda_", v4918);
let v4938 = v4937;
let v4939 = g_cat("static Int ", v4938, "(Int arg, const Int *env) { (void)env; return ");
let v4940 = v4939;
let v4941 = g_cat(v4940, v4925.m_code, "; }");
g_declareType(p_t, v4941);
let v4942 = g_cat("rt_closure(", v4938, ",(Int[]){");
let v4943 = g_cat(v4942, v4927, "},sizeof(Int)*");
let v4944 = v4943;
let v4945 = rt_lookup(p_t, "captureCount");
let v4946 = g_cat(v4944, v4945, ")");
let v4947 = g_storeTemp(p_t, "IntFn", v4946);
return v4947;
}
function g_interpolate(p_t, p_raw) {
let v4950 = 1n;
let v4951 = v4950;
let v4952 = "\"\"";
while (true) {
let v4953 = rt_bytes(p_raw);
let v4954 = rt_sub(v4953, 1n);
if (!((v4950<v4954))) break;
let v4956 = rt_byteAt(p_raw, v4950);
if ((v4956==123n)) {
let v4958 = rt_cut(p_raw, v4951, v4950);
let v4959 = g_cat("\"", v4958, "\"");
let v4960 = g_quoteToken(p_t, v4959);
let v4961 = v4960;
let v4962 = g_cat("rt_concat(", v4952, ",");
let v4963 = g_cat(v4962, v4961, ")");
v4952 = v4963;
let v4964 = rt_add(v4950, 1n);
v4950 = v4964;
let v4965 = v4950;
while (true) {
let v4966 = rt_bytes(p_raw);
let v4967 = rt_sub(v4966, 1n);
let v4968 = (v4950<v4967);
if (v4968) {
let v4969 = rt_byteAt(p_raw, v4950);
v4968 = (v4969!=125n); }
if (!(v4968)) break;
let v4971 = rt_add(v4950, 1n);
v4950 = v4971;
}
let v4972 = rt_bytes(p_raw);
let v4973 = rt_sub(v4972, 1n);
if ((v4950==v4973)) {
g_error(p_t, "unclosed interpolation");
}
let v4975 = rt_cut(p_raw, v4965, v4950);
let v4976 = rt_lookup(p_t, "pos");
let v4977 = g_variable(p_t, v4975, v4976);
let v4978 = v4977;
let v4979 = v4978.m_code;
if (rt_eq(v4978.m_kind, "Int")) {
let v4981 = g_cat("rt_digits(", v4979, ")");
v4979 = v4981;
}
else {
if (rt_eq(v4978.m_kind, "Bool")) {
let v4983 = g_cat("(", v4979, " ? \"true\" : \"false\")");
v4979 = v4983;
}
else {
g_same(p_t, "Str", v4978.m_kind);
}
}
let v4985 = g_cat("rt_concat(", v4952, ",");
let v4986 = g_cat(v4985, v4979, ")");
v4952 = v4986;
let v4987 = rt_add(v4950, 1n);
v4951 = v4987;
}
let v4988 = rt_add(v4950, 1n);
v4950 = v4988;
}
let v4989 = rt_cut(p_raw, v4951, v4950);
let v4990 = g_cat("\"", v4989, "\"");
let v4991 = g_quoteToken(p_t, v4990);
let v4992 = v4991;
let v4993 = g_cat("rt_concat(", v4952, ",");
let v4994 = g_cat(v4993, v4992, ")");
let v4995 = g_storeTemp(p_t, "Str", v4994);
return v4995;
}
function g_atom(p_t) {
let v4998 = rt_lookup(p_t, "lambda");
let v4999 = !rt_eq(v4998, "");
if (v4999) {
let v5000 = g_peek(p_t);
let v5001 = rt_byteAt(v5000, 0n);
let v5002 = g_letter(v5001);
v4999 = (!v5002); }
let v5003 = v4999;
if (v5003) {
let v5004 = g_peek(p_t);
let v5005 = rt_byteAt(v5004, 0n);
let v5006 = g_digit(v5005);
v5003 = (!v5006); }
let v5007 = v5003;
if (v5007) {
let v5008 = g_peek(p_t);
v5007 = !rt_eq(v5008, "("); }
let v5009 = v5007;
if (v5009) {
let v5010 = g_peek(p_t);
v5009 = !rt_eq(v5010, "-"); }
if (v5009) {
g_error(p_t, "expected integer closure operand");
}
let v5012 = g_accept(p_t, "|");
if (v5012) {
let v5014 = g_closure(p_t);
return v5014;
}
let v5015 = g_peek(p_t);
let v5016 = rt_eq(v5015, "f");
if (v5016) {
let v5017 = rt_lookup(p_t, "pos");
let v5018 = rt_number(v5017);
let v5019 = rt_add(v5018, 1n);
let v5020 = rt_digits(v5019);
let v5021 = rt_lookup(p_t, v5020);
let v5022 = rt_byteAt(v5021, 0n);
v5016 = (v5022==34n); }
if (v5016) {
let v5024 = g_take(p_t);
let v5025 = g_x64(p_t);
if (v5025) {
let v5027 = g_take(p_t);
let v5028 = module_fn_51(p_t, v5027);
return v5028;
}
let v5029 = g_take(p_t);
let v5030 = g_interpolate(p_t, v5029);
return v5030;
}
let v5031 = g_accept(p_t, "None");
if (v5031) {
let v5033 = rt_lookup(p_t, "hint");
let v5034 = v5033;
let v5035 = g_key("optional", v5034);
let v5036 = rt_lookup(p_t, v5035);
if (rt_eq(v5036, "")) {
g_error(p_t, "None requires Option type");
}
let v5038 = g_x64(p_t);
if (v5038) {
let v5040 = module_fn_29(p_t, "Int", "0");
let v5041 = v5040;
let v5042 = module_fn_46(p_t, v5034, "Int", v5041.m_code, false);
return v5042;
}
let v5043 = g_native(p_t);
if (v5043) {
let v5045 = g_typename(v5034);
let v5046 = g_cat("(", v5045, "){0}");
let v5047 = g_storeTemp(p_t, v5034, v5046);
return v5047;
}
let v5048 = g_storeTemp(p_t, v5034, "({ok:false})");
return v5048;
}
let v5049 = g_accept(p_t, "await");
if (v5049) {
let v5051 = g_expression(p_t, 7n);
let v5052 = g_suspend(p_t, v5051);
return v5052;
}
let v5053 = g_accept(p_t, "[");
if (v5053) {
let v5055 = g_listLiteral(p_t);
return v5055;
}
let v5056 = g_accept(p_t, "(");
if (v5056) {
let v5058 = g_expression(p_t, 1n);
let v5059 = v5058;
g_requireToken(p_t, ")");
return v5059;
}
let v5060 = g_accept(p_t, "!");
if (v5060) {
let v5062 = g_expression(p_t, 7n);
let v5063 = v5062;
g_same(p_t, "Bool", v5063.m_kind);
let v5064 = g_x64(p_t);
if (v5064) {
let v5066 = module_fn_41(p_t, "Bool", "gran_not", v5063.m_code);
return v5066;
}
let v5067 = g_cat("(!", v5063.m_code, ")");
let v5068 = g_Expr("Bool", v5067);
return v5068;
}
let v5069 = g_accept(p_t, "-");
if (v5069) {
let v5071 = g_expression(p_t, 7n);
let v5072 = v5071;
let v5073 = g_parsingTemplate(p_t);
let v5074 = v5073;
if (v5074) {
v5074 = rt_eq(v5072.m_kind, "Generic"); }
if (v5074) {
return v5072;
}
let v5076 = g_x64(p_t);
let v5077 = v5076;
if (v5077) {
let v5078 = g_floating(v5072.m_kind);
v5077 = v5078; }
if (v5077) {
let v5080 = module_fn_41(p_t, v5072.m_kind, "gran_fneg", v5072.m_code);
return v5080;
}
let v5081 = g_floating(v5072.m_kind);
if (v5081) {
let v5083 = g_cat("(-", v5072.m_code, ")");
let v5084 = g_Expr(v5072.m_kind, v5083);
return v5084;
}
g_same(p_t, "Int", v5072.m_kind);
let v5085 = g_x64(p_t);
if (v5085) {
let v5087 = module_fn_41(p_t, "Int", "gran_neg", v5072.m_code);
return v5087;
}
let v5088 = g_cat("rt_neg(", v5072.m_code, ")");
let v5089 = g_storeTemp(p_t, "Int", v5088);
return v5089;
}
let v5090 = g_peek(p_t);
let v5091 = v5090;
let v5092 = rt_eq(v5091, "true");
if (!v5092) {
v5092 = rt_eq(v5091, "false"); }
if (v5092) {
let v5094 = g_x64(p_t);
if (v5094) {
let v5096 = g_take(p_t);
let v5097 = module_fn_29(p_t, "Bool", v5096);
return v5097;
}
let v5098 = g_take(p_t);
let v5099 = g_Expr("Bool", v5098);
return v5099;
}
let v5100 = rt_byteAt(v5091, 0n);
let v5101 = g_digit(v5100);
if (v5101) {
let v5103 = g_take(p_t);
let v5104 = g_key("floatKind", v5091);
let v5105 = rt_lookup(p_t, v5104);
let v5106 = v5105;
if (!rt_eq(v5106, "")) {
let v5108 = g_key("floatValue", v5091);
let v5109 = rt_lookup(p_t, v5108);
let v5110 = v5109;
let v5111 = g_x64(p_t);
if (v5111) {
let v5113 = g_cat("\"", v5110, "\"");
let v5114 = module_fn_29(p_t, "Str", v5113);
let v5115 = v5114;
let v5116 = "gran_decimalValue";
if (rt_eq(v5106, "F32")) {
v5116 = "gran_single";
}
let v5118 = module_fn_41(p_t, v5106, v5116, v5115.m_code);
return v5118;
}
if (rt_eq(v5106, "F32")) {
let v5120 = g_cat("rt_f32(", v5110, ")");
let v5121 = g_Expr(v5106, v5120);
return v5121;
}
let v5122 = g_Expr(v5106, v5110);
return v5122;
}
let v5123 = "Int";
let v5124 = v5091;
let v5125 = rt_bytes(v5091);
let v5126 = v5125;
let v5127 = rt_sub(v5126, 1n);
let v5128 = rt_byteAt(v5091, v5127);
if ((v5128==117n)) {
v5123 = "UInt";
let v5130 = rt_sub(v5126, 1n);
let v5131 = rt_cut(v5091, 0n, v5130);
v5124 = v5131;
}
else {
let v5132 = rt_sub(v5126, 2n);
let v5133 = rt_byteAt(v5091, v5132);
if ((v5133==117n)) {
v5123 = "Byte";
let v5135 = rt_sub(v5126, 2n);
let v5136 = rt_cut(v5091, 0n, v5135);
v5124 = v5136;
}
}
let v5137 = g_x64(p_t);
if (v5137) {
let v5139 = module_fn_29(p_t, v5123, v5124);
return v5139;
}
let v5140 = g_native(p_t);
if ((!v5140)) {
let v5142 = rt_concat(v5124, "n");
let v5143 = g_Expr(v5123, v5142);
return v5143;
}
if (rt_eq(v5123, "Int")) {
let v5145 = g_cat("INT64_C(", v5124, ")");
let v5146 = g_Expr(v5123, v5145);
return v5146;
}
let v5147 = g_cat("UINT64_C(", v5124, ")");
let v5148 = g_Expr(v5123, v5147);
return v5148;
}
let v5149 = rt_byteAt(v5091, 0n);
if ((v5149==34n)) {
let v5151 = g_x64(p_t);
if (v5151) {
let v5153 = g_take(p_t);
let v5154 = module_fn_29(p_t, "Str", v5153);
return v5154;
}
let v5155 = g_take(p_t);
let v5156 = g_quoteToken(p_t, v5155);
let v5157 = g_Expr("Str", v5156);
return v5157;
}
let v5158 = rt_lookup(p_t, "pos");
let v5159 = v5158;
let v5160 = g_identifier(p_t);
let v5161 = v5160;
let v5162 = g_accept(p_t, "::");
if (v5162) {
let v5164 = v5161;
let v5165 = g_identifier(p_t);
let v5166 = g_cat(v5161, "::", v5165);
v5161 = v5166;
let v5167 = g_key("enum", v5164);
let v5168 = rt_lookup(p_t, v5167);
if (!rt_eq(v5168, "")) {
let v5170 = g_key("case", v5161);
let v5171 = rt_lookup(p_t, v5170);
let v5172 = v5171;
if (rt_eq(v5172, "")) {
g_errorAt(p_t, v5159, "unknown enum variant");
}
let v5174 = g_x64(p_t);
if (v5174) {
let v5176 = module_fn_29(p_t, v5164, v5172);
return v5176;
}
let v5177 = g_native(p_t);
if (v5177) {
let v5179 = g_Expr(v5164, v5172);
return v5179;
}
let v5180 = rt_concat(v5172, "n");
let v5181 = g_Expr(v5164, v5180);
return v5181;
}
}
let v5182 = g_accept(p_t, "(");
if (v5182) {
let v5184 = rt_lookup(p_t, "currentSpace");
let v5185 = rt_concat(v5184, v5161);
let v5186 = v5185;
let v5187 = g_key("fn", v5186);
let v5188 = rt_lookup(p_t, v5187);
if (!rt_eq(v5188, "")) {
v5161 = v5186;
}
let v5190 = g_Expr("", "");
let v5191 = g_call(p_t, v5161, v5190, v5159);
return v5191;
}
let v5192 = g_variable(p_t, v5161, v5159);
return v5192;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v5197 = rt_eq(p_op, "==");
if (!v5197) {
v5197 = rt_eq(p_op, "!="); }
if (v5197) {
return 3n;
}
let v5199 = rt_eq(p_op, "<");
if (!v5199) {
v5199 = rt_eq(p_op, ">"); }
let v5200 = v5199;
if (!v5200) {
v5200 = rt_eq(p_op, "<="); }
let v5201 = v5200;
if (!v5201) {
v5201 = rt_eq(p_op, ">="); }
if (v5201) {
return 4n;
}
let v5203 = rt_eq(p_op, "+");
if (!v5203) {
v5203 = rt_eq(p_op, "-"); }
if (v5203) {
return 5n;
}
let v5205 = rt_eq(p_op, "*");
if (!v5205) {
v5205 = rt_eq(p_op, "/"); }
let v5206 = v5205;
if (!v5206) {
v5206 = rt_eq(p_op, "%"); }
if (v5206) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v5210 = g_parsingTemplate(p_t);
let v5211 = v5210;
if (v5211) {
let v5212 = rt_eq(p_a.m_kind, "Generic");
if (!v5212) {
v5212 = rt_eq(p_b.m_kind, "Generic"); }
v5211 = v5212; }
if (v5211) {
let v5214 = g_Expr("Generic", "");
return v5214;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v5215 = g_floating(p_a.m_kind);
if (v5215) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v5218 = g_x64(p_t);
if (v5218) {
let v5220 = module_fn_48(p_t, p_op, p_a, p_b);
return v5220;
}
let v5221 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5222 = g_cat("(", v5221, ")");
let v5223 = v5222;
let v5224 = g_precedence(p_op);
if ((v5224<=4n)) {
let v5226 = g_Expr("Bool", v5223);
return v5226;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v5228 = g_cat("rt_f32(", v5223, ")");
v5223 = v5228;
}
let v5229 = g_storeTemp(p_t, p_a.m_kind, v5223);
return v5229;
}
let v5230 = rt_eq(p_op, "==");
if (!v5230) {
v5230 = rt_eq(p_op, "!="); }
if (v5230) {
if (rt_eq(p_a.m_kind, "Str")) {
let v5233 = g_x64(p_t);
if (v5233) {
let v5235 = module_fn_44(p_t, p_op, p_a, p_b);
return v5235;
}
let v5236 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v5236 = "!rt_eq(";
}
let v5238 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5239 = g_cat(v5236, v5238, ")");
let v5240 = g_Expr("Bool", v5239);
return v5240;
}
let v5241 = g_scalarInt(p_a.m_kind);
let v5242 = (!v5241);
if (v5242) {
v5242 = !rt_eq(p_a.m_kind, "Bool"); }
let v5243 = v5242;
if (v5243) {
let v5244 = g_key("enum", p_a.m_kind);
let v5245 = rt_lookup(p_t, v5244);
v5243 = rt_eq(v5245, ""); }
if (v5243) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v5248 = g_scalarInt(p_a.m_kind);
if ((!v5248)) {
g_error(p_t, "expected integer operands");
}
}
let v5250 = g_precedence(p_op);
if ((v5250<=4n)) {
let v5252 = g_x64(p_t);
if (v5252) {
let v5254 = module_fn_44(p_t, p_op, p_a, p_b);
return v5254;
}
let v5255 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5256 = g_cat("(", v5255, ")");
let v5257 = g_Expr("Bool", v5256);
return v5257;
}
let v5258 = "add";
if (rt_eq(p_op, "-")) {
v5258 = "sub";
}
if (rt_eq(p_op, "*")) {
v5258 = "mul";
}
if (rt_eq(p_op, "/")) {
v5258 = "div";
}
if (rt_eq(p_op, "%")) {
v5258 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v5264 = g_cat(p_a.m_kind, "_", v5258);
v5258 = v5264;
}
let v5265 = rt_eq(v5258, "rem");
if (v5265) {
let v5266 = rt_hasKey(p_t, "freestanding");
v5265 = v5266; }
if (v5265) {
let v5268 = module_fn_30(p_t, p_b.m_code);
let v5269 = v5268;
let v5270 = (v5269>=2n);
if (v5270) {
let v5271 = rt_hasKey(p_t, "arm");
v5270 = (!v5271); }
if (v5270) {
let v5273 = module_fn_31(p_t, p_a.m_code, v5269);
return v5273;
}
}
let v5274 = g_x64(p_t);
if (v5274) {
let v5276 = rt_concat("gran_", v5258);
let v5277 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5278 = module_fn_41(p_t, p_a.m_kind, v5276, v5277);
return v5278;
}
let v5279 = g_cat("rt_", v5258, "(");
let v5280 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5281 = g_cat(v5279, v5280, ")");
let v5282 = g_storeTemp(p_t, p_a.m_kind, v5281);
return v5282;
}
function g_expression(p_t, p_minRank) {
let v5285 = g_atom(p_t);
let v5286 = v5285;
while (true) {
let v5287 = g_peek(p_t);
let v5288 = rt_eq(v5287, ".");
if (!v5288) {
let v5289 = g_peek(p_t);
v5288 = rt_eq(v5289, "["); }
if (!(v5288)) break;
let v5291 = g_accept(p_t, "[");
if (v5291) {
let v5293 = g_key("element", v5286.m_kind);
let v5294 = rt_lookup(p_t, v5293);
let v5295 = v5294;
if (rt_eq(v5295, "")) {
g_same(p_t, "Ints", v5286.m_kind);
}
let v5297 = g_expression(p_t, 1n);
let v5298 = v5297;
g_same(p_t, "Int", v5298.m_kind);
g_requireToken(p_t, "]");
let v5299 = g_x64(p_t);
if (v5299) {
let v5301 = v5295;
if (rt_eq(v5301, "")) {
v5301 = "Int";
}
let v5303 = g_cat(v5286.m_code, ", ", v5298.m_code);
let v5304 = module_fn_41(p_t, v5301, "gran_index", v5303);
v5286 = v5304;
}
else {
if (rt_eq(v5295, "")) {
let v5306 = g_cat(v5286.m_code, ", ", v5298.m_code);
let v5307 = g_cat("rt_index(", v5306, ")");
let v5308 = g_storeTemp(p_t, "Int", v5307);
v5286 = v5308;
}
else {
let v5310 = g_cat(v5286.m_code, ", ", v5298.m_code);
let v5311 = g_vectorIndex(p_t, v5295, v5310);
v5286 = v5311;
}
}
}
else {
g_requireToken(p_t, ".");
let v5313 = rt_lookup(p_t, "pos");
let v5314 = v5313;
let v5315 = g_identifier(p_t);
let v5316 = v5315;
let v5317 = rt_eq(v5316, "await");
if (v5317) {
let v5318 = g_isTask(v5286.m_kind);
let v5319 = v5318;
if (!v5319) {
let v5320 = g_parsingTemplate(p_t);
v5319 = v5320; }
v5317 = v5319; }
if (v5317) {
let v5322 = g_suspend(p_t, v5286);
v5286 = v5322;
}
else {
let v5323 = g_accept(p_t, "(");
if (v5323) {
let v5325 = g_cat(v5286.m_kind, "::", v5316);
let v5326 = g_call(p_t, v5325, v5286, v5314);
v5286 = v5326;
}
else {
let v5327 = g_parsingTemplate(p_t);
if (v5327) {
let v5329 = g_Expr("Generic", "");
v5286 = v5329;
}
else {
let v5331 = g_key("field", v5286.m_kind);
let v5332 = g_key(v5331, v5316);
let v5333 = rt_lookup(p_t, v5332);
let v5334 = v5333;
if (rt_eq(v5334, "")) {
let v5336 = rt_concat("unknown field ", v5316);
g_errorAt(p_t, v5314, v5336);
}
let v5337 = g_x64(p_t);
if (v5337) {
let v5339 = g_key("field", v5286.m_kind);
let v5340 = g_key(v5339, v5316);
let v5341 = module_fn_43(p_t, v5286, v5340, v5334);
v5286 = v5341;
}
else {
let v5343 = g_cat(v5286.m_code, ".m_", v5316);
let v5344 = g_Expr(v5334, v5343);
v5286 = v5344;
}
}
}
}
}
}
while (true) {
let v5345 = g_peek(p_t);
let v5346 = g_precedence(v5345);
if (!((v5346>=p_minRank))) break;
let v5348 = g_take(p_t);
let v5349 = v5348;
let v5350 = rt_lookup(p_t, "lambda");
let v5351 = !rt_eq(v5350, "");
if (v5351) {
let v5352 = g_precedence(v5349);
v5351 = (v5352<5n); }
if (v5351) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v5354 = g_precedence(v5349);
let v5355 = v5354;
if ((v5355<=2n)) {
g_same(p_t, "Bool", v5286.m_kind);
let v5357 = v5286;
let v5358 = "";
let v5359 = g_x64(p_t);
if (v5359) {
let v5361 = module_fn_25(p_t, "Bool");
let v5362 = g_Expr("Bool", v5361);
v5357 = v5362;
module_fn_27(p_t, v5286.m_code, v5357.m_code);
let v5363 = module_fn_22(p_t);
v5358 = v5363;
let v5364 = "je ";
if (rt_eq(v5349, "||")) {
v5364 = "jne ";
}
module_fn_32(p_t, v5357.m_code, v5364, v5358);
}
else {
let v5367 = g_storeTemp(p_t, "Bool", v5286.m_code);
v5357 = v5367;
}
let v5368 = v5357.m_code;
if (rt_eq(v5349, "||")) {
let v5370 = rt_concat("!", v5368);
v5368 = v5370;
}
let v5371 = g_cat("if (", v5368, ") {");
g_emit(p_t, v5371);
let v5372 = g_saveRoots(p_t);
let v5373 = v5372;
let v5374 = rt_add(v5355, 1n);
let v5375 = g_expression(p_t, v5374);
let v5376 = v5375;
g_same(p_t, "Bool", v5376.m_kind);
let v5377 = g_x64(p_t);
if (v5377) {
module_fn_27(p_t, v5376.m_code, v5357.m_code);
module_fn_23(p_t, v5358);
}
let v5379 = g_native(p_t);
if (v5379) {
let v5381 = rt_concat(v5376.m_code, ";");
let v5382 = g_cat(v5357.m_code, " = ", v5381);
g_emit(p_t, v5382);
g_restoreRoots(p_t, v5373);
g_emit(p_t, "}");
}
else {
let v5384 = rt_concat(v5376.m_code, "; }");
let v5385 = g_cat(v5357.m_code, " = ", v5384);
g_emit(p_t, v5385);
}
v5286 = v5357;
}
else {
let v5387 = rt_add(v5355, 1n);
let v5388 = g_expression(p_t, v5387);
let v5389 = v5388;
let v5390 = g_combine(p_t, v5349, v5286, v5389);
v5286 = v5390;
}
}
return v5286;
}
function g_conditional(p_t) {
let v5393 = g_expression(p_t, 1n);
let v5394 = v5393;
g_same(p_t, "Bool", v5394.m_kind);
let v5395 = g_cat("if (", v5394.m_code, ") {");
g_emit(p_t, v5395);
let v5396 = "";
let v5397 = "";
let v5398 = g_x64(p_t);
if (v5398) {
let v5400 = module_fn_22(p_t);
v5396 = v5400;
let v5401 = module_fn_22(p_t);
v5397 = v5401;
module_fn_32(p_t, v5394.m_code, "je ", v5396);
}
let v5402 = g_block(p_t);
let v5403 = v5402;
g_emit(p_t, "}");
let v5404 = g_x64(p_t);
if (v5404) {
module_fn_15(p_t, "jmp ", v5397);
module_fn_23(p_t, v5396);
}
let v5406 = g_accept(p_t, "else");
if ((!v5406)) {
let v5408 = g_x64(p_t);
if (v5408) {
module_fn_23(p_t, v5397);
}
return false;
}
g_emit(p_t, "else {");
let v5410 = false;
let v5411 = g_accept(p_t, "if");
if (v5411) {
let v5413 = g_conditional(p_t);
v5410 = v5413;
}
else {
let v5415 = g_block(p_t);
v5410 = v5415;
}
g_emit(p_t, "}");
let v5416 = g_x64(p_t);
if (v5416) {
module_fn_23(p_t, v5397);
}
let v5418 = v5403;
if (v5418) {
v5418 = v5410; }
return v5418;
}
function g_matchArms(p_t) {
let v5421 = g_expression(p_t, 1n);
let v5422 = v5421;
let v5423 = v5422;
let v5424 = "";
let v5425 = g_x64(p_t);
if (v5425) {
let v5427 = module_fn_22(p_t);
v5424 = v5427;
}
else {
let v5429 = g_storeTemp(p_t, v5422.m_kind, v5422.m_code);
v5423 = v5429;
}
g_requireToken(p_t, "{");
let v5430 = rt_dictionary();
let v5431 = v5430;
let v5432 = true;
let v5433 = false;
let v5434 = true;
while (true) {
let v5435 = g_peek(p_t);
if (!(!rt_eq(v5435, "}"))) break;
if (v5433) {
g_error(p_t, "unreachable match arm");
}
let v5438 = "";
if ((!v5432)) {
v5438 = "else ";
}
let v5440 = rt_lookup(p_t, "scope");
let v5441 = v5440;
let v5442 = "";
let v5443 = g_x64(p_t);
if (v5443) {
let v5445 = module_fn_22(p_t);
v5442 = v5445;
}
let v5446 = g_key("payload", v5423.m_kind);
let v5447 = rt_lookup(p_t, v5446);
let v5448 = v5447;
let v5449 = g_accept(p_t, "_");
if (v5449) {
v5433 = true;
let v5451 = rt_concat(v5438, "{");
g_emit(p_t, v5451);
}
else {
let v5452 = g_key("enum", v5423.m_kind);
let v5453 = rt_lookup(p_t, v5452);
if (!rt_eq(v5453, "")) {
let v5455 = g_peek(p_t);
let v5456 = !rt_eq(v5455, v5423.m_kind);
if (!v5456) {
let v5457 = rt_lookup(p_t, "pos");
let v5458 = rt_number(v5457);
let v5459 = rt_add(v5458, 1n);
let v5460 = rt_digits(v5459);
let v5461 = rt_lookup(p_t, v5460);
v5456 = !rt_eq(v5461, "::"); }
if (v5456) {
g_error(p_t, "expected qualified enum variant");
}
let v5463 = rt_lookup(p_t, "pos");
let v5464 = rt_number(v5463);
let v5465 = rt_add(v5464, 2n);
let v5466 = rt_digits(v5465);
let v5467 = rt_lookup(p_t, v5466);
let v5468 = v5467;
let v5469 = g_atom(p_t);
let v5470 = v5469;
g_same(p_t, v5423.m_kind, v5470.m_kind);
let v5471 = g_key("case", v5468);
let v5472 = rt_hasKey(v5431, v5471);
if (v5472) {
g_error(p_t, "duplicate enum arm");
}
let v5474 = g_key("case", v5468);
rt_put(v5431, v5474, "yes");
let v5475 = g_x64(p_t);
if (v5475) {
let v5477 = module_fn_44(p_t, "==", v5423, v5470);
let v5478 = v5477;
module_fn_32(p_t, v5478.m_code, "je ", v5442);
}
let v5479 = 1n;
let v5480 = rt_hasKey(v5431, "count");
if (v5480) {
let v5482 = rt_lookup(v5431, "count");
let v5483 = rt_number(v5482);
let v5484 = rt_add(v5483, 1n);
v5479 = v5484;
}
let v5485 = rt_digits(v5479);
rt_put(v5431, "count", v5485);
let v5486 = rt_digits(v5479);
let v5487 = g_key("enum", v5423.m_kind);
let v5488 = rt_lookup(p_t, v5487);
v5433 = rt_eq(v5486, v5488);
if (v5433) {
let v5490 = rt_concat(v5438, "{");
g_emit(p_t, v5490);
}
else {
let v5492 = rt_concat(v5438, "if (");
let v5493 = g_cat(v5423.m_code, "==", v5470.m_code);
let v5494 = g_cat(v5492, v5493, ") {");
g_emit(p_t, v5494);
}
}
else {
let v5495 = g_key("optional", v5423.m_kind);
let v5496 = rt_lookup(p_t, v5495);
if (!rt_eq(v5496, "")) {
let v5498 = g_take(p_t);
let v5499 = v5498;
let v5500 = !rt_eq(v5499, "Some");
if (v5500) {
v5500 = !rt_eq(v5499, "None"); }
if (v5500) {
g_error(p_t, "expected Some or None");
}
let v5502 = rt_hasKey(v5431, v5499);
if (v5502) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v5431, v5499, "yes");
let v5504 = g_x64(p_t);
if (v5504) {
module_fn_47(p_t, v5423, rt_eq(v5499, "Some"), v5442);
}
let v5506 = rt_concat(v5423.m_code, ".ok");
let v5507 = v5506;
if (rt_eq(v5499, "Some")) {
g_requireToken(p_t, "(");
let v5509 = g_identifier(p_t);
let v5510 = v5509;
g_requireToken(p_t, ")");
let v5511 = g_fresh(p_t);
let v5512 = v5511;
let v5513 = g_key("parent", v5512);
rt_put(p_t, v5513, v5441);
rt_put(p_t, "scope", v5512);
let v5514 = g_key("optional", v5423.m_kind);
let v5515 = rt_lookup(p_t, v5514);
let v5516 = v5515;
let v5517 = rt_concat(v5423.m_code, ".val");
let v5518 = v5517;
let v5519 = g_x64(p_t);
if (v5519) {
let v5521 = module_fn_41(p_t, v5516, "gran_value", v5423.m_code);
v5518 = v5521.m_code;
}
g_bind(p_t, v5510, v5516, v5518, false);
}
else {
let v5523 = rt_concat("!", v5507);
v5507 = v5523;
}
if (v5432) {
let v5525 = g_cat("if (", v5507, ") {");
g_emit(p_t, v5525);
}
else {
g_emit(p_t, "else {");
v5433 = true;
}
}
else {
let v5527 = !rt_eq(v5448, "");
if (!v5527) {
let v5528 = g_parsingTemplate(p_t);
let v5529 = v5528;
if (v5529) {
let v5530 = g_peek(p_t);
let v5531 = rt_eq(v5530, "Ok");
if (!v5531) {
let v5532 = g_peek(p_t);
v5531 = rt_eq(v5532, "Err"); }
v5529 = v5531; }
v5527 = v5529; }
if (v5527) {
let v5534 = g_take(p_t);
let v5535 = v5534;
let v5536 = !rt_eq(v5535, "Ok");
if (v5536) {
v5536 = !rt_eq(v5535, "Err"); }
if (v5536) {
g_error(p_t, "expected Ok or Err");
}
let v5538 = rt_lookup(v5431, v5535);
if (!rt_eq(v5538, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v5431, v5535, "yes");
g_requireToken(p_t, "(");
let v5540 = g_identifier(p_t);
let v5541 = v5540;
g_requireToken(p_t, ")");
let v5542 = g_fresh(p_t);
let v5543 = v5542;
let v5544 = g_key("parent", v5543);
rt_put(p_t, v5544, v5441);
rt_put(p_t, "scope", v5543);
let v5545 = rt_concat(v5423.m_code, ".ok");
let v5546 = v5545;
if (rt_eq(v5535, "Err")) {
let v5548 = rt_concat("!", v5546);
v5546 = v5548;
}
if (v5432) {
let v5550 = g_cat("if (", v5546, ") {");
g_emit(p_t, v5550);
}
else {
g_emit(p_t, "else {");
v5433 = true;
}
let v5552 = g_x64(p_t);
if (v5552) {
module_fn_47(p_t, v5423, rt_eq(v5535, "Ok"), v5442);
let v5554 = v5448;
if (rt_eq(v5535, "Err")) {
v5554 = "Str";
}
let v5556 = module_fn_41(p_t, v5554, "gran_value", v5423.m_code);
let v5557 = v5556;
g_bind(p_t, v5541, v5554, v5557.m_code, false);
}
else {
let v5558 = g_parsingTemplate(p_t);
if (v5558) {
let v5560 = g_fresh(p_t);
g_bind(p_t, v5541, "Generic", v5560, false);
}
else {
if (rt_eq(v5535, "Ok")) {
let v5562 = rt_concat(v5423.m_code, ".val");
g_bind(p_t, v5541, v5448, v5562, false);
}
else {
let v5564 = rt_concat(v5423.m_code, ".err");
g_bind(p_t, v5541, "Str", v5564, false);
}
}
}
}
else {
let v5566 = g_accept(p_t, "-");
let v5567 = v5566;
let v5568 = g_peek(p_t);
let v5569 = v5568;
let v5570 = rt_byteAt(v5569, 0n);
let v5571 = g_digit(v5570);
let v5572 = (!v5571);
if (v5572) {
let v5573 = rt_byteAt(v5569, 0n);
v5572 = (v5573!=34n); }
let v5574 = v5572;
if (v5574) {
v5574 = !rt_eq(v5569, "true"); }
let v5575 = v5574;
if (v5575) {
v5575 = !rt_eq(v5569, "false"); }
if (v5575) {
g_error(p_t, "expected literal or _");
}
let v5577 = g_key("floatKind", v5569);
let v5578 = rt_lookup(p_t, v5577);
if (!rt_eq(v5578, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v5580 = g_atom(p_t);
let v5581 = v5580;
let v5582 = v5569;
if (v5567) {
g_same(p_t, "Int", v5581.m_kind);
let v5584 = g_x64(p_t);
if (v5584) {
let v5586 = module_fn_41(p_t, "Int", "gran_neg", v5581.m_code);
v5581 = v5586;
}
else {
let v5588 = rt_concat("-", v5581.m_code);
let v5589 = g_Expr("Int", v5588);
v5581 = v5589;
}
if (!rt_eq(v5569, "0")) {
let v5591 = rt_concat("-", v5569);
v5582 = v5591;
}
}
let v5592 = rt_lookup(v5431, v5582);
if (!rt_eq(v5592, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v5431, v5582, "yes");
let v5594 = g_combine(p_t, "==", v5423, v5581);
let v5595 = v5594;
let v5596 = g_x64(p_t);
if (v5596) {
module_fn_32(p_t, v5595.m_code, "je ", v5442);
}
let v5598 = rt_lookup(v5431, "true");
let v5599 = !rt_eq(v5598, "");
if (v5599) {
let v5600 = rt_lookup(v5431, "false");
v5599 = !rt_eq(v5600, ""); }
if (v5599) {
v5433 = true;
g_emit(p_t, "else {");
}
else {
let v5603 = rt_concat(v5438, "if (");
let v5604 = g_cat(v5603, v5595.m_code, ") {");
g_emit(p_t, v5604);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v5605 = g_block(p_t);
if ((!v5605)) {
v5434 = false;
}
let v5607 = g_x64(p_t);
if (v5607) {
module_fn_15(p_t, "jmp ", v5424);
module_fn_23(p_t, v5442);
}
rt_put(p_t, "scope", v5441);
g_emit(p_t, "}");
v5432 = false;
let v5609 = g_peek(p_t);
if (!rt_eq(v5609, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v5433)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v5612 = g_x64(p_t);
if (v5612) {
module_fn_23(p_t, v5424);
}
let v5614 = g_take(p_t);
return v5434;
}
function g_returnValue(p_t, p_value) {
let v5617 = g_x64(p_t);
if (v5617) {
module_fn_38(p_t, p_value);
return;
}
let v5619 = g_inFrame(p_t);
if (v5619) {
if (!rt_eq(p_value, "")) {
let v5622 = rt_lookup(p_t, "return");
let v5623 = g_typename(v5622);
let v5624 = g_cat("*(", v5623, " *)self->value = ");
let v5625 = g_cat(v5624, p_value, ";");
g_emit(p_t, v5625);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v5629 = g_cat("return ", p_value, ";");
g_emit(p_t, v5629);
}
}
}
function g_debugPoint(p_t) {
let v5632 = rt_lookup(p_t, "pos");
let v5633 = g_key("line", v5632);
let v5634 = rt_lookup(p_t, v5633);
let v5635 = v5634;
let v5636 = rt_eq(v5635, "");
if (!v5636) {
let v5637 = g_parsingTemplate(p_t);
v5636 = v5637; }
if (v5636) {
return;
}
let v5639 = rt_lookup(p_t, "scope");
let v5640 = v5639;
let v5641 = "";
while (true) {
if (!(!rt_eq(v5640, ""))) break;
let v5643 = g_key("visible", v5640);
let v5644 = rt_lookup(p_t, v5643);
let v5645 = rt_concat(v5644, v5641);
v5641 = v5645;
let v5646 = g_key("parent", v5640);
let v5647 = rt_lookup(p_t, v5646);
v5640 = v5647;
}
let v5648 = rt_lookup(p_t, "debugFn");
let v5649 = g_cat("rt_debug(\"", v5648, "\",");
let v5650 = v5649;
let v5651 = g_cat(v5650, v5635, ",{");
let v5652 = g_cat(v5651, v5641, "});");
g_emit(p_t, v5652);
}
function g_cacheLength(p_t) {
let v5655 = rt_hasKey(p_t, "freestanding");
let v5656 = (!v5655);
if (!v5656) {
let v5657 = rt_lookup(p_t, "suspends");
v5656 = !rt_eq(v5657, ""); }
if (v5656) {
return;
}
let v5659 = rt_lookup(p_t, "pos");
let v5660 = rt_number(v5659);
let v5661 = v5660;
let v5662 = rt_add(v5661, 1n);
let v5663 = rt_digits(v5662);
let v5664 = rt_lookup(p_t, v5663);
let v5665 = !rt_eq(v5664, "<");
if (!v5665) {
let v5666 = rt_add(v5661, 2n);
let v5667 = rt_digits(v5666);
let v5668 = rt_lookup(p_t, v5667);
v5665 = !rt_eq(v5668, "bytes"); }
let v5669 = v5665;
if (!v5669) {
let v5670 = rt_add(v5661, 3n);
let v5671 = rt_digits(v5670);
let v5672 = rt_lookup(p_t, v5671);
v5669 = !rt_eq(v5672, "("); }
let v5673 = v5669;
if (!v5673) {
let v5674 = rt_add(v5661, 5n);
let v5675 = rt_digits(v5674);
let v5676 = rt_lookup(p_t, v5675);
v5673 = !rt_eq(v5676, ")"); }
if (v5673) {
return;
}
let v5678 = rt_add(v5661, 4n);
let v5679 = rt_digits(v5678);
let v5680 = rt_lookup(p_t, v5679);
let v5681 = g_findBinding(p_t, v5680);
let v5682 = v5681;
let v5683 = rt_eq(v5682, "");
if (!v5683) {
let v5684 = g_key("kind", v5682);
let v5685 = rt_lookup(p_t, v5684);
v5683 = !rt_eq(v5685, "Str"); }
let v5686 = v5683;
if (!v5686) {
let v5687 = g_key("mut", v5682);
let v5688 = rt_lookup(p_t, v5687);
v5686 = !rt_eq(v5688, ""); }
if (v5686) {
return;
}
let v5690 = module_fn_41(p_t, "Int", "gran_bytes", v5682);
let v5691 = v5690;
rt_put(p_t, "lengthSource", v5682);
rt_put(p_t, "lengthSlot", v5691.m_code);
}
function g_statement(p_t) {
let v5694 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v5694, "")) {
g_debugPoint(p_t);
}
let v5696 = "";
let v5697 = g_peek(p_t);
if (!rt_eq(v5697, "return")) {
let v5699 = g_saveRoots(p_t);
v5696 = v5699;
}
let v5700 = g_accept(p_t, "match");
if (v5700) {
let v5702 = g_matchArms(p_t);
let v5703 = v5702;
g_restoreRoots(p_t, v5696);
return v5703;
}
let v5704 = g_accept(p_t, "if");
if (v5704) {
let v5706 = g_conditional(p_t);
let v5707 = v5706;
g_restoreRoots(p_t, v5696);
return v5707;
}
let v5708 = g_accept(p_t, "while");
if (v5708) {
let v5710 = "";
let v5711 = "";
let v5712 = rt_lookup(p_t, "lengthSource");
let v5713 = v5712;
let v5714 = rt_lookup(p_t, "lengthSlot");
let v5715 = v5714;
g_cacheLength(p_t);
let v5716 = g_x64(p_t);
if (v5716) {
let v5718 = module_fn_22(p_t);
v5710 = v5718;
let v5719 = module_fn_22(p_t);
v5711 = v5719;
module_fn_23(p_t, v5710);
let v5720 = rt_hasKey(p_t, "raw");
if ((!v5720)) {
module_fn_35(p_t);
}
}
g_emit(p_t, "while (true) {");
let v5722 = g_native(p_t);
if (v5722) {
g_emit(p_t, "rt_collect();");
}
let v5724 = g_expression(p_t, 1n);
let v5725 = v5724;
g_same(p_t, "Bool", v5725.m_kind);
g_restoreRoots(p_t, v5696);
let v5726 = g_cat("if (!(", v5725.m_code, ")) break;");
g_emit(p_t, v5726);
let v5727 = g_x64(p_t);
if (v5727) {
module_fn_32(p_t, v5725.m_code, "je ", v5711);
}
let v5729 = g_block(p_t);
rt_put(p_t, "lengthSource", v5713);
rt_put(p_t, "lengthSlot", v5715);
let v5730 = g_x64(p_t);
if (v5730) {
module_fn_15(p_t, "jmp ", v5710);
module_fn_23(p_t, v5711);
}
g_restoreRoots(p_t, v5696);
g_emit(p_t, "}");
return false;
}
let v5732 = g_accept(p_t, "return");
if (v5732) {
let v5734 = rt_lookup(p_t, "return");
let v5735 = v5734;
let v5736 = g_peek(p_t);
if (rt_eq(v5736, ";")) {
g_same(p_t, v5735, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v5735);
let v5739 = g_expression(p_t, 1n);
let v5740 = v5739;
rt_put(p_t, "hint", "");
if (rt_eq(v5740.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v5735, v5740.m_kind);
g_returnValue(p_t, v5740.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v5742 = g_peek(p_t);
let v5743 = rt_eq(v5742, "var");
if (!v5743) {
let v5744 = g_peek(p_t);
v5743 = rt_eq(v5744, "let"); }
if (v5743) {
let v5746 = g_take(p_t);
let v5747 = rt_eq(v5746, "var");
let v5748 = g_identifier(p_t);
let v5749 = v5748;
let v5750 = "";
let v5751 = g_accept(p_t, ":");
if (v5751) {
let v5753 = g_kindOf(p_t);
v5750 = v5753;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v5750);
let v5754 = g_expression(p_t, 1n);
let v5755 = v5754;
rt_put(p_t, "hint", "");
let v5756 = g_accept(p_t, "?");
if (v5756) {
let v5758 = rt_lookup(p_t, "return");
let v5759 = v5758;
let v5760 = g_key("payload", v5755.m_kind);
let v5761 = rt_lookup(p_t, v5760);
let v5762 = v5761;
let v5763 = g_parsingTemplate(p_t);
if (v5763) {
let v5765 = g_Expr("Generic", "");
v5755 = v5765;
}
else {
let v5767 = rt_eq(v5762, "");
if (!v5767) {
let v5768 = g_key("payload", v5759);
let v5769 = rt_lookup(p_t, v5768);
v5767 = rt_eq(v5769, ""); }
if (v5767) {
g_error(p_t, "? needs a Result value and return type");
}
let v5771 = g_x64(p_t);
if (v5771) {
let v5773 = module_fn_22(p_t);
let v5774 = v5773;
module_fn_47(p_t, v5755, false, v5774);
module_fn_38(p_t, v5755.m_code);
module_fn_23(p_t, v5774);
let v5775 = module_fn_41(p_t, v5762, "gran_value", v5755.m_code);
v5755 = v5775;
}
else {
let v5777 = rt_concat(v5755.m_code, ".err");
let v5778 = g_variant(p_t, v5759, false, v5777);
let v5779 = v5778;
let v5780 = g_cat("if (!", v5755.m_code, ".ok) {");
g_emit(p_t, v5780);
g_returnValue(p_t, v5779);
g_emit(p_t, "}");
let v5781 = rt_concat(v5755.m_code, ".val");
let v5782 = g_Expr(v5762, v5781);
v5755 = v5782;
}
}
}
if (!rt_eq(v5750, "")) {
g_same(p_t, v5750, v5755.m_kind);
}
if (rt_eq(v5755.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v5785 = g_fresh(p_t);
let v5786 = g_localSlot(p_t, v5755.m_kind, v5785);
let v5787 = v5786;
let v5788 = g_x64(p_t);
if (v5788) {
let v5790 = v5747;
if (v5790) {
v5790 = rt_eq(v5755.m_kind, "Int"); }
if (v5790) {
let v5792 = module_fn_18(p_t);
v5787 = v5792;
}
else {
let v5794 = module_fn_25(p_t, v5755.m_kind);
v5787 = v5794;
}
module_fn_27(p_t, v5755.m_code, v5787);
}
g_bind(p_t, v5749, v5755.m_kind, v5787, v5747);
let v5795 = g_declaration(p_t, v5755.m_kind, v5787);
let v5796 = rt_concat(v5755.m_code, ";");
let v5797 = g_cat(v5795, " = ", v5796);
g_emit(p_t, v5797);
g_restoreRoots(p_t, v5696);
g_root(p_t, v5755.m_kind, v5787);
}
else {
let v5799 = rt_lookup(p_t, "pos");
let v5800 = rt_number(v5799);
let v5801 = rt_add(v5800, 1n);
let v5802 = rt_digits(v5801);
let v5803 = rt_lookup(p_t, v5802);
let v5804 = v5803;
let v5805 = rt_eq(v5804, "=");
if (!v5805) {
v5805 = rt_eq(v5804, "+="); }
let v5806 = v5805;
if (!v5806) {
v5806 = rt_eq(v5804, "-="); }
let v5807 = v5806;
if (!v5807) {
v5807 = rt_eq(v5804, "*="); }
if (v5807) {
let v5809 = rt_lookup(p_t, "pos");
let v5810 = v5809;
let v5811 = g_identifier(p_t);
let v5812 = g_variable(p_t, v5811, v5810);
let v5813 = v5812;
let v5814 = g_key("mut", v5813.m_code);
let v5815 = rt_lookup(p_t, v5814);
if (rt_eq(v5815, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v5817 = g_take(p_t);
let v5818 = v5817;
let v5819 = g_expression(p_t, 1n);
let v5820 = v5819;
g_same(p_t, v5813.m_kind, v5820.m_kind);
if (!rt_eq(v5818, "=")) {
let v5822 = rt_cut(v5818, 0n, 1n);
let v5823 = g_combine(p_t, v5822, v5813, v5820);
v5820 = v5823;
}
let v5824 = g_x64(p_t);
if (v5824) {
module_fn_27(p_t, v5820.m_code, v5813.m_code);
}
let v5826 = rt_concat(v5820.m_code, ";");
let v5827 = g_cat(v5813.m_code, " = ", v5826);
g_emit(p_t, v5827);
}
else {
let v5829 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v5696);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v5832 = rt_lookup(p_t, "scope");
let v5833 = v5832;
let v5834 = g_fresh(p_t);
let v5835 = v5834;
let v5836 = g_key("parent", v5835);
rt_put(p_t, v5836, v5833);
rt_put(p_t, "scope", v5835);
let v5837 = false;
while (true) {
let v5838 = g_peek(p_t);
if (!(!rt_eq(v5838, "}"))) break;
if (v5837) {
g_error(p_t, "unreachable statement");
}
let v5841 = g_statement(p_t);
v5837 = v5841;
}
let v5842 = g_take(p_t);
rt_put(p_t, "scope", v5833);
return v5837;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v5845 = rt_lookup(p_t, "return");
let v5846 = v5845;
let v5847 = "0";
let v5848 = "NULL";
if (!rt_eq(v5846, "Unit")) {
let v5850 = g_typename(v5846);
let v5851 = g_cat("sizeof(", v5850, ")");
v5847 = v5851;
let v5852 = g_managed(v5846);
if (v5852) {
let v5854 = g_typename(v5846);
let v5855 = rt_concat("rt_trace_", v5854);
v5848 = v5855;
}
}
let v5856 = rt_lookup(p_t, "slots");
let v5857 = g_cat("typedef struct { ", v5856, "} ");
let v5858 = g_cat(v5857, p_frameType, ";");
g_declareType(p_t, v5858);
let v5859 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v5860 = v5859;
let v5861 = rt_lookup(p_t, "traces");
let v5862 = g_cat(p_frameType, " *v = p; (void)v; ", v5861);
let v5863 = v5862;
let v5864 = g_cat(v5860, v5863, "}");
g_declareType(p_t, v5864);
let v5865 = g_key("header", p_name);
let v5866 = rt_lookup(p_t, v5865);
let v5867 = rt_concat(v5866, " {");
g_emit(p_t, v5867);
let v5868 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v5869 = v5868;
let v5870 = g_cat("sizeof(", p_frameType, "), trace_");
let v5871 = g_cat(v5870, p_frameType, ", ");
let v5872 = v5871;
let v5873 = rt_concat(v5848, ");");
let v5874 = g_cat(v5847, ", ", v5873);
let v5875 = g_cat(v5869, v5872, v5874);
g_emit(p_t, v5875);
let v5876 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v5876);
let v5877 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v5877);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v5880 = g_key("body", p_name);
let v5881 = rt_lookup(p_t, v5880);
rt_put(p_t, "pos", v5881);
let v5882 = g_key("space", p_name);
let v5883 = rt_lookup(p_t, v5882);
rt_put(p_t, "currentSpace", v5883);
let v5884 = g_key("generic", p_name);
let v5885 = rt_lookup(p_t, v5884);
let v5886 = v5885;
if (!rt_eq(v5886, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v5886);
rt_put(p_t, "concrete", "Generic");
}
else {
let v5889 = g_key("substitution", p_name);
let v5890 = rt_lookup(p_t, v5889);
rt_put(p_t, "typeVar", v5890);
let v5891 = g_key("actual", p_name);
let v5892 = rt_lookup(p_t, v5891);
rt_put(p_t, "concrete", v5892);
}
let v5893 = g_key("fn", p_name);
let v5894 = rt_lookup(p_t, v5893);
let v5895 = v5894;
rt_put(p_t, "return", v5895);
let v5896 = g_fresh(p_t);
rt_put(p_t, "scope", v5896);
let v5897 = 0n;
let v5898 = g_key("param", p_name);
let v5899 = v5898;
let v5900 = g_key("async", p_name);
let v5901 = rt_lookup(p_t, v5900);
let v5902 = v5901;
rt_put(p_t, "suspends", v5902);
let v5903 = g_x64(p_t);
if (v5903) {
if (!rt_eq(v5895, "Unit")) {
let v5906 = module_fn_24(p_t, v5895);
}
module_fn_33(p_t, p_name);
}
let v5907 = g_key("symbol", p_name);
let v5908 = rt_lookup(p_t, v5907);
let v5909 = rt_concat("Frame_", v5908);
let v5910 = v5909;
let v5911 = g_key("symbol", p_name);
let v5912 = rt_lookup(p_t, v5911);
let v5913 = rt_concat("resume_", v5912);
let v5914 = v5913;
let v5915 = g_inFrame(p_t);
if (v5915) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v5917 = g_cat("static void ", v5914, "(Future self) {");
g_emit(p_t, v5917);
let v5918 = rt_concat(v5910, " *f = self->frame; (void)f;");
g_emit(p_t, v5918);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v5920 = g_key("header", p_name);
let v5921 = rt_lookup(p_t, v5920);
let v5922 = rt_concat(v5921, " {");
g_emit(p_t, v5922);
if (!rt_eq(v5902, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v5924 = g_native(p_t);
if (v5924) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v5926 = rt_digits(v5897);
let v5927 = g_key(v5899, v5926);
let v5928 = rt_lookup(p_t, v5927);
if (!(!rt_eq(v5928, ""))) break;
let v5930 = rt_digits(v5897);
let v5931 = g_key(v5899, v5930);
let v5932 = rt_lookup(p_t, v5931);
let v5933 = v5932;
let v5934 = g_parameterKind(p_t, p_name, v5897);
let v5935 = v5934;
let v5936 = rt_concat("p_", v5933);
let v5937 = v5936;
let v5938 = g_localSlot(p_t, v5935, v5937);
let v5939 = v5938;
let v5940 = g_x64(p_t);
if (v5940) {
let v5942 = module_fn_25(p_t, v5935);
v5939 = v5942;
let v5943 = module_fn_26(p_t, v5897);
module_fn_21(p_t, v5939, v5943, false);
}
let v5944 = g_inFrame(p_t);
if (v5944) {
let v5946 = rt_lookup(p_t, "initSlots");
let v5947 = g_cat(v5939, " = ", v5937);
let v5948 = g_cat(v5946, v5947, "; ");
rt_put(p_t, "initSlots", v5948);
}
g_bind(p_t, v5933, v5935, v5939, false);
g_root(p_t, v5935, v5939);
let v5949 = rt_add(v5897, 1n);
v5897 = v5949;
}
let v5950 = g_native(p_t);
if (v5950) {
g_emit(p_t, "rt_collect();");
}
let v5952 = g_x64(p_t);
if (v5952) {
module_fn_36(p_t, v5897);
}
let v5954 = g_block(p_t);
let v5955 = v5954;
let v5956 = !rt_eq(v5895, "Unit");
if (v5956) {
v5956 = (!v5955); }
if (v5956) {
let v5958 = rt_concat("missing return in ", p_name);
g_error(p_t, v5958);
}
if ((!v5955)) {
let v5960 = g_inFrame(p_t);
if (v5960) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v5963 = g_x64(p_t);
if (v5963) {
if ((!v5955)) {
module_fn_38(p_t, "");
}
module_fn_39(p_t);
}
let v5966 = g_inFrame(p_t);
if (v5966) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v5902, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v5969 = g_inFrame(p_t);
let v5970 = v5969;
if (v5970) {
let v5971 = g_parsingTemplate(p_t);
v5970 = (!v5971); }
if (v5970) {
g_taskConstructor(p_t, p_name, v5910, v5914);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v5975 = rt_concat(p_name, "Host");
let v5976 = rt_lookup(p_t, v5975);
if (rt_eq(v5976, "")) {
return "";
}
let v5978 = g_cat("selfhost/", p_name, p_suffix);
let v5979 = rt_resource(v5978);
let v5980 = rt_concat("\n", v5979);
return v5980;
}
function g_extensions(p_t, p_suffix) {
let v5983 = g_extension(p_t, "streams", p_suffix);
let v5984 = g_extension(p_t, "sqlite", p_suffix);
let v5985 = g_extension(p_t, "network", p_suffix);
let v5986 = g_cat(v5983, v5984, v5985);
let v5987 = v5986;
let v5988 = g_extension(p_t, "server", p_suffix);
let v5989 = v5988;
if (!rt_eq(v5989, "")) {
let v5991 = rt_concat("selfhost/channels", p_suffix);
let v5992 = rt_resource(v5991);
let v5993 = g_cat(v5989, "\n", v5992);
v5989 = v5993;
}
let v5994 = g_extension(p_t, "parallel", p_suffix);
let v5995 = g_extension(p_t, "redis", p_suffix);
let v5996 = rt_concat(v5994, v5995);
let v5997 = v5996;
let v5998 = g_extension(p_t, "download", p_suffix);
let v5999 = g_cat(v5987, v5997, v5998);
let v6000 = g_extension(p_t, "scheduler", p_suffix);
let v6001 = g_cat(v5999, v5989, v6000);
return v6001;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
let v6005 = rt_eq(p_mode, "--asm-x64-linux");
if (!v6005) {
let v6006 = g_directTarget(p_mode);
v6005 = v6006; }
if (v6005) {
rt_put(p_t, "machine", "yes");
}
let v6008 = g_directTarget(p_mode);
if (v6008) {
let v6010 = rt_eq(p_mode, "--linux-arm64");
if (!v6010) {
v6010 = rt_eq(p_mode, "--windows-arm64"); }
let v6011 = v6010;
if (!v6011) {
v6011 = rt_eq(p_mode, "--macos-arm64"); }
if (v6011) {
rt_put(p_t, "arm", "yes");
}
let v6013 = rt_eq(p_mode, "--macos-x64");
if (!v6013) {
v6013 = rt_eq(p_mode, "--macos-arm64"); }
if (v6013) {
rt_put(p_t, "darwin", "yes");
}
let v6015 = rt_hasKey(p_t, "arm");
let v6016 = v6015;
if (!v6016) {
let v6017 = rt_hasKey(p_t, "darwin");
v6016 = v6017; }
if (v6016) {
rt_put(p_t, "freestanding", "yes");
}
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_89(p_t);
}
rt_put(p_t, "counter", "0");
let v6019 = rt_eq(p_mode, "--web");
let v6020 = rt_eq(p_mode, "--c");
if (!v6020) {
v6020 = rt_eq(p_mode, "--native"); }
let v6021 = v6020;
if (v6021) {
rt_put(p_t, "native", "yes");
}
if (v6019) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v6024 = g_peek(p_t);
let v6025 = v6024;
let v6026 = !rt_eq(v6025, "");
if (v6026) {
v6026 = !rt_eq(v6025, "enum"); }
let v6027 = v6026;
if (v6027) {
v6027 = !rt_eq(v6025, "async"); }
let v6028 = v6027;
if (v6028) {
v6028 = !rt_eq(v6025, "fn"); }
let v6029 = v6028;
if (v6029) {
v6029 = !rt_eq(v6025, "mod"); }
let v6030 = v6029;
if (v6030) {
v6030 = !rt_eq(v6025, "struct"); }
let v6031 = v6030;
if (v6031) {
v6031 = !rt_eq(v6025, "interface"); }
let v6032 = v6031;
if (v6032) {
v6032 = !rt_eq(v6025, "impl"); }
if (v6032) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v6034 = rt_lookup(p_t, "nextToken");
let v6035 = v6034;
let v6036 = rt_number(v6035);
let v6037 = rt_sub(v6036, 1n);
let v6038 = rt_digits(v6037);
let v6039 = v6038;
rt_put(p_t, v6039, "}");
let v6040 = rt_concat("@", v6035);
let v6041 = rt_concat("@", v6039);
let v6042 = rt_lookup(p_t, v6041);
rt_put(p_t, v6040, v6042);
let v6043 = rt_number(v6035);
let v6044 = rt_add(v6043, 1n);
let v6045 = rt_digits(v6044);
rt_put(p_t, "nextToken", v6045);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v6046 = g_scan(p_t, p_file, "", 0n, false);
let v6047 = v6046;
let v6048 = rt_hasKey(p_t, "imports");
if (v6048) {
let v6050 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v6050);
let v6051 = g_scan(p_t, p_file, "", v6047, false);
v6047 = v6051;
}
let v6052 = rt_hasKey(p_t, "assets");
if (v6052) {
let v6054 = rt_lookup(p_t, "assets");
let v6055 = g_cat("mod assets {\n", v6054, "}");
g_lex(p_t, "<embedded assets>", v6055);
let v6056 = g_scan(p_t, "<embedded assets>", "", v6047, false);
v6047 = v6056;
}
let v6057 = g_standardLibrary(p_t, v6047);
let v6058 = v6057;
let v6059 = rt_lookup(p_t, "fn:main");
let v6060 = !rt_eq(v6059, "Unit");
if (!v6060) {
let v6061 = rt_lookup(p_t, "params:main");
v6060 = !rt_eq(v6061, ""); }
if (v6060) {
g_error(p_t, "expected fn main()");
}
let v6063 = 0n;
let v6064 = rt_digits(v6058);
rt_put(p_t, "count", v6064);
while (true) {
let v6065 = rt_lookup(p_t, "count");
let v6066 = rt_number(v6065);
if (!((v6063<v6066))) break;
let v6068 = rt_digits(v6063);
let v6069 = g_key("function", v6068);
let v6070 = rt_lookup(p_t, v6069);
let v6071 = v6070;
g_body(p_t, v6071);
let v6072 = rt_add(v6063, 1n);
v6063 = v6072;
}
let v6073 = rt_hasKey(p_t, "freestanding");
if (v6073) {
let v6075 = module_fn_142(p_t);
return v6075;
}
let v6076 = module_fn_12(p_t);
if (v6076) {
let v6078 = module_fn_91(p_t);
return v6078;
}
let v6079 = g_x64(p_t);
if (v6079) {
let v6081 = rt_finish(p_t);
let v6082 = rt_concat(v6081, ".section .note.GNU-stack,\"\",@progbits\n");
return v6082;
}
let v6083 = "g_main();";
let v6084 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v6084, "")) {
let v6086 = rt_concat(v6083, " rt_dispatch();");
v6083 = v6086;
}
if (v6021) {
let v6088 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v6083, " return 0; }");
g_emit(p_t, v6088);
let v6089 = rt_lookup(p_t, "types");
let v6090 = rt_lookup(p_t, "prototypes");
let v6091 = rt_concat(v6089, v6090);
let v6092 = v6091;
let v6093 = rt_resource("selfhost/runtime.c");
let v6094 = v6093;
let v6095 = rt_lookup(p_t, "io");
if (rt_eq(v6095, "yes")) {
let v6097 = rt_resource("selfhost/io.c");
let v6098 = g_cat(v6094, "\n", v6097);
v6094 = v6098;
}
let v6099 = rt_lookup(p_t, "serverHost");
let v6100 = !rt_eq(v6099, "");
if (!v6100) {
let v6101 = rt_lookup(p_t, "redisHost");
v6100 = !rt_eq(v6101, ""); }
if (v6100) {
let v6103 = rt_concat("#define GRAN_SERVER 1\n", v6094);
v6094 = v6103;
}
let v6104 = g_extensions(p_t, ".c");
let v6105 = rt_concat(v6094, v6104);
let v6106 = rt_finish(p_t);
let v6107 = rt_concat(v6092, v6106);
let v6108 = g_cat(v6105, "\n", v6107);
return v6108;
}
let v6109 = rt_resource("granlang/core.js");
let v6110 = rt_resource("selfhost/values.js");
let v6111 = g_cat(v6109, "\n", v6110);
let v6112 = v6111;
if (v6019) {
let v6114 = "";
if (!rt_eq(p_css, "")) {
let v6116 = rt_readText(p_css);
v6114 = v6116;
}
let v6117 = rt_lookup(p_t, "fn:update");
let v6118 = !rt_eq(v6117, "Unit");
if (!v6118) {
let v6119 = rt_lookup(p_t, "params:update");
v6118 = !rt_eq(v6119, "Str:Str:"); }
if (v6118) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v6121 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v6122 = g_cat(v6121, v6114, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v6123 = v6122;
let v6124 = rt_resource("granlang/browser.js");
let v6125 = rt_resource("selfhost/wire.js");
let v6126 = g_cat(v6124, "\n", v6125);
let v6127 = g_cat(v6112, "\n", v6126);
let v6128 = v6127;
let v6129 = g_cat(v6123, v6128, "\n");
let v6130 = rt_finish(p_t);
let v6131 = g_cat(v6129, v6130, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v6131;
}
let v6132 = rt_concat("reset(); ", v6083);
g_emit(p_t, v6132);
let v6133 = rt_resource("selfhost/node.js");
let v6134 = v6133;
if (p_debug) {
let v6136 = rt_resource("selfhost/debug.js");
let v6137 = g_cat(v6134, "\n", v6136);
v6134 = v6137;
}
let v6138 = rt_lookup(p_t, "io");
if (rt_eq(v6138, "yes")) {
let v6140 = rt_resource("selfhost/io.js");
let v6141 = g_cat(v6134, "\n", v6140);
v6134 = v6141;
}
let v6142 = g_cat("\"use strict\";\n", v6112, "\n");
let v6143 = g_extensions(p_t, ".js");
let v6144 = rt_concat(v6134, v6143);
let v6145 = rt_finish(p_t);
let v6146 = rt_concat("\n", v6145);
let v6147 = g_cat(v6142, v6144, v6146);
return v6147;
}
function g_embedded(p_out, p_text) {
let v6150 = 0n;
let v6151 = 0n;
while (true) {
let v6152 = rt_bytes(p_text);
if (!((v6150<v6152))) break;
let v6154 = rt_byteAt(p_text, v6150);
let v6155 = v6154;
let v6156 = (v6155==34n);
if (!v6156) {
v6156 = (v6155==92n); }
let v6157 = v6156;
if (!v6157) {
v6157 = (v6155<32n); }
if (v6157) {
let v6159 = rt_cut(p_text, v6151, v6150);
rt_pushText(p_out, v6159);
if ((v6155==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v6155==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v6155==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v6155==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v6155==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v6166 = rt_add(v6150, 1n);
v6151 = v6166;
}
let v6167 = rt_add(v6150, 1n);
v6150 = v6167;
}
let v6168 = rt_cut(p_text, v6151, v6150);
rt_pushText(p_out, v6168);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v6171 = rt_concat(p_dir, "/shared.gran");
let v6172 = rt_readText(v6171);
let v6173 = rt_concat(v6172, "\n");
let v6174 = v6173;
let v6175 = rt_concat(p_dir, "/client.gran");
let v6176 = v6175;
let v6177 = rt_concat(p_dir, "/client.css");
let v6178 = rt_readText(v6176);
let v6179 = rt_concat(v6174, v6178);
let v6180 = rt_dictionary();
let v6181 = g_compile(v6176, "--web", v6177, v6179, false, v6180);
let v6182 = v6181;
let v6183 = rt_dictionary();
let v6184 = v6183;
rt_pushText(v6184, v6174);
rt_pushText(v6184, "fn clientPage() -> Str { return \"");
g_embedded(v6184, v6182);
let v6185 = rt_concat(p_dir, "/portable.gran");
let v6186 = rt_readText(v6185);
rt_pushText(v6184, v6186);
let v6187 = rt_finish(v6184);
return v6187;
}
function g_projectTests(p_dir, p_nativeTests) {
let v6190 = "--js";
let v6191 = rt_independent();
if (v6191) {
let v6193 = rt_machineTarget();
v6190 = v6193;
}
else {
if (p_nativeTests) {
v6190 = "--native";
}
}
let v6195 = 0n;
let v6196 = rt_hostEnter(p_dir);
module_fn_93(v6196);
let v6197 = module_fn_107(".", "test");
let v6198 = v6197;
let v6199 = module_fn_95("tests");
let v6200 = v6199;
let v6201 = 0n;
let v6202 = 0n;
while (true) {
let v6203 = rt_lookup(v6200, "length");
let v6204 = rt_number(v6203);
if (!((v6202<v6204))) break;
let v6206 = rt_digits(v6202);
let v6207 = rt_lookup(v6200, v6206);
let v6208 = v6207;
let v6209 = module_fn_97(v6208);
if (v6209) {
let v6211 = rt_dictionary();
let v6212 = v6211;
let v6213 = rt_readText(v6208);
let v6214 = v6213;
let v6215 = module_fn_109(v6212, v6198);
rt_put(v6212, "imports", v6215);
rt_put(v6212, "testEntry", v6208);
let v6216 = rt_runtimeFree();
if (v6216) {
rt_put(v6212, "freestanding", "yes");
}
let v6218 = g_standaloneDriver();
if (v6218) {
rt_put(v6212, "standalone", "yes");
}
let v6220 = rt_concat("RUN ", v6208);
rt_printStr(v6220);
let v6221 = g_compile(v6208, v6190, "", v6214, false, v6212);
let v6222 = v6221;
let v6223 = rt_hostRunTest(v6222, v6190);
if ((v6223==0n)) {
let v6225 = rt_concat("PASS ", v6208);
rt_printStr(v6225);
}
else {
let v6227 = rt_add(v6195, 1n);
v6195 = v6227;
let v6228 = rt_concat("FAIL ", v6208);
rt_hostError(v6228);
}
let v6229 = rt_add(v6201, 1n);
v6201 = v6229;
}
let v6230 = rt_add(v6202, 1n);
v6202 = v6230;
}
if ((v6201==0n)) {
rt_fail("no GRAN test programs");
}
if ((v6195>0n)) {
let v6233 = rt_digits(v6195);
let v6234 = rt_digits(v6201);
let v6235 = rt_concat(v6234, " failed");
let v6236 = g_cat(v6233, " of ", v6235);
rt_fail(v6236);
}
}
function g_main() {
let v6239 = rt_argument(1n);
let v6240 = v6239;
if (rt_eq(v6240, "--version")) {
let v6242 = g_standaloneDriver();
if (v6242) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (standalone)");
}
else {
let v6244 = rt_runtimeFree();
if (v6244) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (freestanding)");
}
else {
rt_printStr("GRAN self-hosted 1.0.0-testing.0");
}
}
return;
}
let v6247 = rt_eq(v6240, "--help");
if (!v6247) {
v6247 = rt_eq(v6240, ""); }
if (v6247) {
rt_printStr("gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
rt_printStr("gran init|lock|test [DIR]");
rt_printStr("gran fetch [DIR] [--from PACKAGE_DIRECTORY]");
rt_printStr("gran check|run FILE.gran|DIR");
rt_printStr("gran build DIR -o OUTPUT [--embed NAME FILE]");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("Desktop targets: --linux-arm64 --windows-arm64 --macos-arm64 --macos-x64 --linux-x64 --windows-x64");
rt_printStr("gran build --freestanding [--standalone] [TARGET] FILE -o OUTPUT");
rt_printStr("--standalone excludes SQLite, outbound DNS and HTTPS. Local HTTPS listeners are supported.");
let v6249 = rt_runtimeFree();
if (v6249) {
rt_printStr("gran build [--native|--web|TARGET] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v6240, "rebuild")) {
let v6253 = 2n;
let v6254 = "";
let v6255 = g_standaloneDriver();
let v6256 = v6255;
let v6257 = rt_argument(v6253);
if (rt_eq(v6257, "--standalone")) {
v6256 = true;
let v6259 = rt_add(v6253, 1n);
v6253 = v6259;
}
let v6260 = rt_argument(v6253);
if (rt_eq(v6260, "--from")) {
let v6262 = rt_add(v6253, 1n);
let v6263 = rt_argument(v6262);
v6254 = v6263;
if (rt_eq(v6254, "")) {
rt_fail("--from requires a trusted source directory");
}
let v6265 = rt_add(v6253, 2n);
v6253 = v6265;
}
let v6266 = rt_argument(v6253);
let v6267 = !rt_eq(v6266, "-o");
if (!v6267) {
let v6268 = rt_add(v6253, 1n);
let v6269 = rt_argument(v6268);
v6267 = rt_eq(v6269, ""); }
let v6270 = v6267;
if (!v6270) {
let v6271 = rt_add(v6253, 2n);
let v6272 = rt_argument(v6271);
v6270 = !rt_eq(v6272, ""); }
if (v6270) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v6274 = rt_machineTarget();
let v6275 = v6274;
if (rt_eq(v6275, "")) {
rt_fail("rebuild requires a native desktop target");
}
let v6277 = rt_dictionary();
let v6278 = v6277;
rt_put(v6278, "freestanding", "yes");
rt_put(v6278, "compilerSources", "yes");
if (v6256) {
rt_put(v6278, "standalone", "yes");
}
rt_put(v6278, "sourceRoot", v6254);
let v6280 = "selfhost/compiler.gran";
let v6281 = rt_add(v6253, 1n);
let v6282 = rt_argument(v6281);
let v6283 = g_kit(v6278, v6280);
let v6284 = g_compile(v6280, v6275, "", v6283, false, v6278);
rt_saveHex(v6282, v6284);
return;
}
let v6285 = rt_eq(v6240, "init");
if (!v6285) {
v6285 = rt_eq(v6240, "lock"); }
let v6286 = v6285;
if (!v6286) {
v6286 = rt_eq(v6240, "fetch"); }
let v6287 = v6286;
if (!v6287) {
v6287 = rt_eq(v6240, "test"); }
if (v6287) {
let v6289 = rt_argument(2n);
let v6290 = v6289;
if (rt_eq(v6290, "")) {
v6290 = ".";
}
let v6292 = rt_eq(v6240, "fetch");
if (v6292) {
let v6293 = rt_eq(v6290, "--from");
if (!v6293) {
let v6294 = rt_argument(3n);
v6293 = rt_eq(v6294, "--from"); }
v6292 = v6293; }
if (v6292) {
let v6296 = 3n;
if (rt_eq(v6290, "--from")) {
v6290 = ".";
v6296 = 2n;
}
let v6298 = rt_add(v6296, 1n);
let v6299 = rt_argument(v6298);
let v6300 = v6299;
let v6301 = rt_eq(v6300, "");
if (!v6301) {
let v6302 = rt_add(v6296, 2n);
let v6303 = rt_argument(v6302);
v6301 = !rt_eq(v6303, ""); }
let v6304 = v6301;
if (!v6304) {
let v6305 = rt_hostKind(v6300);
v6304 = !rt_eq(v6305, "dir"); }
if (v6304) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v6307 = module_fn_108(v6290, v6240, v6300);
let v6308 = v6307;
return;
}
let v6309 = rt_eq(v6240, "test");
if (v6309) {
v6309 = rt_eq(v6290, "--native"); }
let v6310 = v6309;
if (v6310) {
let v6311 = rt_argument(3n);
v6310 = rt_eq(v6311, ""); }
if (v6310) {
g_projectTests(".", true);
return;
}
let v6313 = rt_argument(3n);
let v6314 = !rt_eq(v6313, "");
if (v6314) {
let v6315 = rt_eq(v6240, "test");
if (v6315) {
let v6316 = rt_argument(3n);
v6315 = rt_eq(v6316, "--native"); }
let v6317 = v6315;
if (v6317) {
let v6318 = rt_argument(4n);
v6317 = rt_eq(v6318, ""); }
v6314 = (!v6317); }
if (v6314) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v6240, "test")) {
let v6321 = rt_argument(3n);
g_projectTests(v6290, rt_eq(v6321, "--native"));
return;
}
if (rt_eq(v6240, "init")) {
module_fn_100(v6290);
}
let v6323 = module_fn_107(v6290, v6240);
let v6324 = v6323;
return;
}
let v6325 = !rt_eq(v6240, "build");
if (v6325) {
v6325 = !rt_eq(v6240, "check"); }
let v6326 = v6325;
if (v6326) {
v6326 = !rt_eq(v6240, "run"); }
let v6327 = v6326;
if (v6327) {
v6327 = !rt_eq(v6240, "debug"); }
if (v6327) {
rt_fail("expected build, check or run (use --help)");
}
let v6329 = "--js";
let v6330 = rt_independent();
let v6331 = v6330;
if (v6331) {
v6331 = !rt_eq(v6240, "debug"); }
if (v6331) {
let v6333 = rt_machineTarget();
v6329 = v6333;
}
let v6334 = "";
let v6335 = "";
let v6336 = "";
let v6337 = false;
let v6338 = false;
let v6339 = false;
let v6340 = g_standaloneDriver();
let v6341 = v6340;
let v6342 = false;
let v6343 = rt_dictionary();
let v6344 = v6343;
let v6345 = 2n;
while (true) {
let v6346 = rt_argument(v6345);
if (!(!rt_eq(v6346, ""))) break;
let v6348 = rt_argument(v6345);
let v6349 = v6348;
let v6350 = rt_eq(v6349, "--web");
if (!v6350) {
v6350 = rt_eq(v6349, "--js"); }
let v6351 = v6350;
if (!v6351) {
v6351 = rt_eq(v6349, "--native"); }
let v6352 = v6351;
if (!v6352) {
v6352 = rt_eq(v6349, "--c"); }
let v6353 = v6352;
if (!v6353) {
v6353 = rt_eq(v6349, "--elf-x64-linux"); }
let v6354 = v6353;
if (!v6354) {
v6354 = rt_eq(v6349, "--asm-x64-linux"); }
let v6355 = v6354;
if (!v6355) {
let v6356 = g_directTarget(v6349);
v6355 = v6356; }
if (v6355) {
v6329 = v6349;
v6342 = true;
}
else {
if (rt_eq(v6349, "--standalone")) {
v6341 = true;
v6339 = true;
}
else {
if (rt_eq(v6349, "--freestanding")) {
v6339 = true;
}
else {
if (rt_eq(v6349, "--embed")) {
let v6361 = rt_add(v6345, 1n);
let v6362 = rt_argument(v6361);
let v6363 = v6362;
let v6364 = rt_add(v6345, 2n);
let v6365 = rt_argument(v6364);
let v6366 = v6365;
let v6367 = module_fn_98(v6363);
let v6368 = (!v6367);
if (!v6368) {
v6368 = rt_eq(v6366, ""); }
if (v6368) {
rt_fail("--embed requires NAME FILE");
}
let v6370 = rt_hasKey(v6344, v6363);
if (v6370) {
let v6372 = rt_concat("duplicate asset ", v6363);
rt_fail(v6372);
}
rt_put(v6344, v6363, v6366);
let v6373 = g_cat("fn ", v6363, "() -> Str { return \"");
rt_pushText(v6344, v6373);
let v6374 = rt_hostReadSmall(v6366);
g_embedded(v6344, v6374);
let v6375 = rt_add(v6345, 2n);
v6345 = v6375;
}
else {
if (rt_eq(v6349, "--fullstack")) {
v6338 = true;
}
else {
if (rt_eq(v6349, "--stdin")) {
v6337 = true;
}
else {
if (rt_eq(v6349, "-o")) {
let v6379 = rt_add(v6345, 1n);
v6345 = v6379;
let v6380 = rt_argument(v6345);
v6335 = v6380;
if (rt_eq(v6335, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v6349, "--css")) {
let v6383 = rt_add(v6345, 1n);
v6345 = v6383;
let v6384 = rt_argument(v6345);
v6336 = v6384;
if (rt_eq(v6336, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v6386 = rt_eq(v6334, "");
if (v6386) {
let v6387 = rt_byteAt(v6349, 0n);
v6386 = (v6387!=45n); }
if (v6386) {
v6334 = v6349;
}
else {
let v6390 = rt_concat("unexpected argument ", v6349);
rt_fail(v6390);
}
}
}
}
}
}
}
}
}
let v6391 = rt_add(v6345, 1n);
v6345 = v6391;
}
let v6392 = rt_eq(v6334, "");
if (v6392) {
v6392 = (!v6337); }
let v6393 = v6392;
if (v6393) {
v6393 = (!v6338); }
let v6394 = v6393;
if (v6394) {
let v6395 = rt_hostKind("gran.json");
v6394 = rt_eq(v6395, "file"); }
if (v6394) {
v6334 = ".";
}
if (rt_eq(v6334, "")) {
rt_fail("missing source path");
}
let v6398 = v6339;
if (v6398) {
let v6399 = rt_eq(v6329, "--native");
if (!v6399) {
v6399 = (!v6342); }
v6398 = v6399; }
let v6400 = v6398;
if (!v6400) {
let v6401 = rt_independent();
let v6402 = v6401;
if (v6402) {
v6402 = rt_eq(v6329, "--native"); }
v6400 = v6402; }
if (v6400) {
let v6404 = rt_machineTarget();
v6329 = v6404;
}
let v6405 = rt_runtimeFree();
let v6406 = v6405;
if (v6406) {
let v6407 = rt_eq(v6329, "--js");
if (!v6407) {
v6407 = rt_eq(v6329, "--c"); }
let v6408 = v6407;
if (!v6408) {
v6408 = rt_eq(v6240, "debug"); }
v6406 = v6408; }
if (v6406) {
rt_fail("this target requires the hosted compiler");
}
let v6410 = v6339;
if (v6410) {
let v6411 = g_directTarget(v6329);
v6410 = (!v6411); }
if (v6410) {
rt_fail("--freestanding needs a native desktop target");
}
let v6413 = !rt_eq(v6336, "");
if (v6413) {
v6413 = !rt_eq(v6329, "--web"); }
if (v6413) {
rt_fail("--css needs --web");
}
let v6415 = rt_eq(v6240, "build");
if (v6415) {
v6415 = rt_eq(v6335, ""); }
if (v6415) {
rt_fail("build requires -o OUTPUT");
}
let v6417 = !rt_eq(v6240, "build");
if (v6417) {
v6417 = !rt_eq(v6335, ""); }
if (v6417) {
rt_fail("-o requires build");
}
let v6419 = rt_eq(v6240, "run");
if (v6419) {
v6419 = !rt_eq(v6329, "--js"); }
let v6420 = v6419;
if (v6420) {
let v6421 = rt_machineTarget();
v6420 = !rt_eq(v6329, v6421); }
if (v6420) {
rt_fail("run requires JS or the current native platform");
}
let v6423 = rt_eq(v6240, "debug");
if (v6423) {
v6423 = !rt_eq(v6329, "--js"); }
if (v6423) {
rt_fail("debug uses JS");
}
let v6425 = "";
let v6426 = rt_dictionary();
let v6427 = v6426;
let v6428 = v6339;
if (!v6428) {
let v6429 = rt_runtimeFree();
let v6430 = v6429;
if (v6430) {
let v6431 = g_directTarget(v6329);
v6430 = v6431; }
v6428 = v6430; }
if (v6428) {
rt_put(v6427, "freestanding", "yes");
}
if (v6341) {
rt_put(v6427, "standalone", "yes");
}
let v6434 = rt_finish(v6344);
let v6435 = v6434;
if (!rt_eq(v6435, "")) {
let v6437 = v6337;
if (!v6437) {
v6437 = rt_eq(v6329, "--web"); }
let v6438 = v6437;
if (!v6438) {
v6438 = rt_eq(v6329, "--elf-x64-linux"); }
if (v6438) {
rt_fail("incompatible --embed target");
}
rt_put(v6427, "assets", v6435);
}
if (v6338) {
let v6441 = v6337;
if (!v6441) {
v6441 = !rt_eq(v6336, ""); }
let v6442 = v6441;
if (!v6442) {
v6442 = rt_eq(v6329, "--web"); }
let v6443 = v6442;
if (!v6443) {
v6443 = rt_eq(v6240, "debug"); }
if (v6443) {
rt_fail("incompatible full-stack flags");
}
let v6445 = g_fullstack(v6334);
v6425 = v6445;
let v6446 = rt_concat(v6334, "/portable.gran");
v6334 = v6446;
}
else {
if (v6337) {
if (!rt_eq(v6240, "check")) {
rt_fail("--stdin requires check");
}
let v6449 = rt_hostRead(v6427, "", true);
v6425 = v6449;
let v6450 = rt_hasKey(v6427, "error");
if (v6450) {
let v6452 = rt_lookup(v6427, "error");
rt_fail(v6452);
}
}
else {
let v6453 = rt_hostKind(v6334);
if (rt_eq(v6453, "dir")) {
if (rt_eq(v6329, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v6456 = module_fn_107(v6334, v6240);
let v6457 = v6456;
let v6458 = rt_concat(v6334, "/main.gran");
v6334 = v6458;
let v6459 = rt_readText(v6334);
v6425 = v6459;
let v6460 = module_fn_109(v6427, v6457);
rt_put(v6427, "imports", v6460);
}
else {
let v6462 = rt_readText(v6334);
v6425 = v6462;
}
}
}
let v6463 = g_compile(v6334, v6329, v6336, v6425, rt_eq(v6240, "debug"), v6427);
let v6464 = v6463;
if (rt_eq(v6329, "--elf-x64-linux")) {
module_fn_11(v6334, v6425, v6335);
return;
}
if (rt_eq(v6240, "check")) {
return;
}
let v6467 = g_directTarget(v6329);
if (v6467) {
if (rt_eq(v6240, "run")) {
rt_runImage(v6464);
}
else {
rt_saveHex(v6335, v6464);
}
return;
}
let v6471 = rt_eq(v6240, "run");
if (v6471) {
v6471 = rt_eq(v6329, "--native"); }
if (v6471) {
rt_runImage(v6464);
return;
}
let v6473 = rt_eq(v6240, "run");
if (!v6473) {
v6473 = rt_eq(v6240, "debug"); }
if (v6473) {
rt_executeJS(v6464);
return;
}
if (rt_eq(v6329, "--native")) {
rt_linkNative(v6335, v6464);
}
else {
rt_saveText(v6335, v6464);
}
}
function module_fn_235(p_id, p_suffix) {
let v6479 = rt_digits(p_id);
let v6480 = rt_concat(v6479, ":");
let v6481 = rt_concat(v6480, p_suffix);
return v6481;
}
function module_fn_236(p_doc, p_id) {
let v6484 = module_fn_235(p_id, "kind");
let v6485 = rt_lookup(p_doc, v6484);
return v6485;
}
function module_fn_237(p_doc, p_id) {
let v6488 = module_fn_235(p_id, "value");
let v6489 = rt_lookup(p_doc, v6488);
return v6489;
}
function module_fn_238(p_doc, p_id) {
let v6492 = module_fn_235(p_id, "size");
let v6493 = rt_lookup(p_doc, v6492);
let v6494 = v6493;
if (rt_eq(v6494, "")) {
return 0n;
}
let v6496 = rt_number(v6494);
return v6496;
}
function module_fn_239(p_doc, p_id, p_index) {
let v6499 = (p_index<0n);
if (!v6499) {
let v6500 = module_fn_238(p_doc, p_id);
v6499 = (p_index>=v6500); }
if (v6499) {
let v6502 = rt_neg(1n);
return v6502;
}
let v6503 = rt_digits(p_index);
let v6504 = module_fn_235(p_id, v6503);
let v6505 = rt_lookup(p_doc, v6504);
let v6506 = rt_number(v6505);
return v6506;
}
function module_fn_240(p_doc, p_id, p_index) {
let v6509 = module_fn_239(p_doc, p_id, p_index);
let v6510 = module_fn_235(v6509, "key");
let v6511 = rt_lookup(p_doc, v6510);
return v6511;
}
function module_fn_241(p_doc, p_id, p_key) {
let v6514 = rt_concat(":", p_key);
let v6515 = module_fn_235(p_id, v6514);
let v6516 = rt_lookup(p_doc, v6515);
let v6517 = v6516;
if (rt_eq(v6517, "")) {
let v6519 = rt_neg(1n);
return v6519;
}
let v6520 = rt_number(v6517);
return v6520;
}
function module_fn_242(p_s, p_i, p_message) {
let v6523 = 1n;
let v6524 = 1n;
let v6525 = 0n;
while (true) {
if (!((v6525<p_i))) break;
let v6527 = rt_byteAt(p_s, v6525);
let v6528 = v6527;
let v6529 = (v6528==13n);
if (!v6529) {
v6529 = (v6528==10n); }
if (v6529) {
let v6531 = (v6528!=10n);
if (!v6531) {
let v6532 = rt_sub(v6525, 1n);
let v6533 = rt_byteAt(p_s, v6532);
v6531 = (v6533!=13n); }
if (v6531) {
let v6535 = rt_add(v6523, 1n);
v6523 = v6535;
}
v6524 = 1n;
}
else {
let v6537 = rt_add(v6524, 1n);
v6524 = v6537;
}
let v6538 = rt_add(v6525, 1n);
v6525 = v6538;
}
let v6539 = rt_digits(v6523);
let v6540 = rt_concat("JSON ", v6539);
let v6541 = rt_digits(v6524);
let v6542 = rt_concat(":", v6541);
let v6543 = rt_concat(": ", p_message);
let v6544 = rt_concat(v6542, v6543);
let v6545 = rt_concat(v6540, v6544);
return v6545;
}
function module_fn_243(p_s, p_pos) {
let v6548 = p_pos;
while (true) {
if (!(true)) break;
let v6550 = rt_byteAt(p_s, v6548);
let v6551 = v6550;
let v6552 = (v6551!=32n);
if (v6552) {
v6552 = (v6551!=9n); }
let v6553 = v6552;
if (v6553) {
v6553 = (v6551!=10n); }
let v6554 = v6553;
if (v6554) {
v6554 = (v6551!=13n); }
if (v6554) {
return v6548;
}
let v6556 = rt_add(v6548, 1n);
v6548 = v6556;
}
return v6548;
}
function module_fn_244(p_s, p_start) {
let v6559 = 0n;
let v6560 = p_start;
while (true) {
let v6561 = rt_add(p_start, 4n);
if (!((v6560<v6561))) break;
let v6563 = rt_byteAt(p_s, v6560);
let v6564 = v6563;
let v6565 = rt_mul(v6559, 16n);
v6559 = v6565;
let v6566 = (v6564>=48n);
if (v6566) {
v6566 = (v6564<=57n); }
if (v6566) {
let v6568 = rt_sub(v6564, 48n);
let v6569 = rt_add(v6559, v6568);
v6559 = v6569;
}
else {
let v6570 = (v6564>=65n);
if (v6570) {
v6570 = (v6564<=70n); }
if (v6570) {
let v6572 = rt_sub(v6564, 55n);
let v6573 = rt_add(v6559, v6572);
v6559 = v6573;
}
else {
let v6574 = (v6564>=97n);
if (v6574) {
v6574 = (v6564<=102n); }
if (v6574) {
let v6576 = rt_sub(v6564, 87n);
let v6577 = rt_add(v6559, v6576);
v6559 = v6577;
}
else {
let v6579 = module_fn_242(p_s, v6560, "expected four hex digits");
let v6580 = ({ok:false,err:v6579});
return v6580;
}
}
}
let v6581 = rt_add(v6560, 1n);
v6560 = v6581;
}
let v6582 = ({ok:true,val:v6559});
return v6582;
}
function module_fn_245(p_s, p_start, p_out) {
let v6585 = rt_byteAt(p_s, p_start);
if ((v6585!=34n)) {
let v6587 = module_fn_242(p_s, p_start, "expected quoted key");
let v6588 = ({ok:false,err:v6587});
return v6588;
}
let v6589 = rt_add(p_start, 1n);
let v6590 = v6589;
let v6591 = v6590;
while (true) {
let v6592 = rt_bytes(p_s);
if (!((v6590<v6592))) break;
let v6594 = rt_byteAt(p_s, v6590);
let v6595 = v6594;
if ((v6595==34n)) {
let v6597 = rt_cut(p_s, v6591, v6590);
rt_pushText(p_out, v6597);
let v6598 = rt_add(v6590, 1n);
let v6599 = ({ok:true,val:v6598});
return v6599;
}
if ((v6595<32n)) {
let v6601 = module_fn_242(p_s, v6590, "control character in string");
let v6602 = ({ok:false,err:v6601});
return v6602;
}
if ((v6595==92n)) {
let v6604 = rt_cut(p_s, v6591, v6590);
rt_pushText(p_out, v6604);
let v6605 = rt_add(v6590, 1n);
v6590 = v6605;
let v6606 = rt_byteAt(p_s, v6590);
let v6607 = v6606;
let v6608 = (v6607==34n);
if (!v6608) {
v6608 = (v6607==92n); }
let v6609 = v6608;
if (!v6609) {
v6609 = (v6607==47n); }
if (v6609) {
let v6611 = rt_scalarText(v6607);
rt_pushText(p_out, v6611);
}
else {
if ((v6607==98n)) {
let v6613 = rt_scalarText(8n);
rt_pushText(p_out, v6613);
}
else {
if ((v6607==102n)) {
let v6615 = rt_scalarText(12n);
rt_pushText(p_out, v6615);
}
else {
if ((v6607==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v6607==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v6607==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v6607==117n)) {
let v6620 = rt_add(v6590, 1n);
let v6621 = module_fn_244(p_s, v6620);
if (!v6621.ok) {
return ({ok:false,err:v6621.err});
}
let v6622 = v6621.val;
let v6623 = rt_add(v6590, 4n);
v6590 = v6623;
let v6624 = v6622;
let v6625 = (v6622>=55296n);
if (v6625) {
v6625 = (v6622<=56319n); }
if (v6625) {
let v6627 = rt_add(v6590, 1n);
let v6628 = rt_byteAt(p_s, v6627);
let v6629 = (v6628!=92n);
if (!v6629) {
let v6630 = rt_add(v6590, 2n);
let v6631 = rt_byteAt(p_s, v6630);
v6629 = (v6631!=117n); }
if (v6629) {
let v6633 = rt_add(v6590, 1n);
let v6634 = module_fn_242(p_s, v6633, "expected low surrogate");
let v6635 = ({ok:false,err:v6634});
return v6635;
}
let v6636 = rt_add(v6590, 3n);
let v6637 = module_fn_244(p_s, v6636);
if (!v6637.ok) {
return ({ok:false,err:v6637.err});
}
let v6638 = v6637.val;
let v6639 = (v6638<56320n);
if (!v6639) {
v6639 = (v6638>57343n); }
if (v6639) {
let v6641 = rt_add(v6590, 3n);
let v6642 = module_fn_242(p_s, v6641, "invalid low surrogate");
let v6643 = ({ok:false,err:v6642});
return v6643;
}
let v6644 = rt_sub(v6622, 55296n);
let v6645 = rt_mul(v6644, 1024n);
let v6646 = rt_add(65536n, v6645);
let v6647 = rt_add(v6646, v6638);
let v6648 = rt_sub(v6647, 56320n);
v6624 = v6648;
let v6649 = rt_add(v6590, 6n);
v6590 = v6649;
}
else {
let v6650 = (v6622>=56320n);
if (v6650) {
v6650 = (v6622<=57343n); }
if (v6650) {
let v6652 = rt_sub(v6590, 3n);
let v6653 = module_fn_242(p_s, v6652, "unpaired surrogate");
let v6654 = ({ok:false,err:v6653});
return v6654;
}
}
if ((v6624==0n)) {
let v6656 = rt_sub(v6590, 3n);
let v6657 = module_fn_242(p_s, v6656, "NUL is not supported in GRAN text");
let v6658 = ({ok:false,err:v6657});
return v6658;
}
let v6659 = rt_scalarText(v6624);
rt_pushText(p_out, v6659);
}
else {
let v6661 = module_fn_242(p_s, v6590, "invalid escape");
let v6662 = ({ok:false,err:v6661});
return v6662;
}
}
}
}
}
}
}
let v6663 = rt_add(v6590, 1n);
v6591 = v6663;
}
let v6664 = rt_add(v6590, 1n);
v6590 = v6664;
}
let v6665 = module_fn_242(p_s, v6590, "unterminated string");
let v6666 = ({ok:false,err:v6665});
return v6666;
}
function module_fn_246(p_b) {
let v6669 = (p_b>=48n);
if (v6669) {
v6669 = (p_b<=57n); }
return v6669;
}
function module_fn_247(p_s, p_start) {
let v6672 = p_start;
let v6673 = rt_byteAt(p_s, v6672);
if ((v6673==45n)) {
let v6675 = rt_add(v6672, 1n);
v6672 = v6675;
}
let v6676 = rt_byteAt(p_s, v6672);
let v6677 = module_fn_246(v6676);
if ((!v6677)) {
let v6679 = module_fn_242(p_s, v6672, "expected digit");
let v6680 = ({ok:false,err:v6679});
return v6680;
}
let v6681 = rt_byteAt(p_s, v6672);
if ((v6681==48n)) {
let v6683 = rt_add(v6672, 1n);
v6672 = v6683;
}
else {
while (true) {
let v6685 = rt_byteAt(p_s, v6672);
let v6686 = module_fn_246(v6685);
if (!(v6686)) break;
let v6688 = rt_add(v6672, 1n);
v6672 = v6688;
}
}
let v6689 = rt_byteAt(p_s, v6672);
if ((v6689==46n)) {
let v6691 = rt_add(v6672, 1n);
v6672 = v6691;
let v6692 = rt_byteAt(p_s, v6672);
let v6693 = module_fn_246(v6692);
if ((!v6693)) {
let v6695 = module_fn_242(p_s, v6672, "expected fractional digit");
let v6696 = ({ok:false,err:v6695});
return v6696;
}
while (true) {
let v6697 = rt_byteAt(p_s, v6672);
let v6698 = module_fn_246(v6697);
if (!(v6698)) break;
let v6700 = rt_add(v6672, 1n);
v6672 = v6700;
}
}
let v6701 = rt_byteAt(p_s, v6672);
let v6702 = (v6701==69n);
if (!v6702) {
let v6703 = rt_byteAt(p_s, v6672);
v6702 = (v6703==101n); }
if (v6702) {
let v6705 = rt_add(v6672, 1n);
v6672 = v6705;
let v6706 = rt_byteAt(p_s, v6672);
let v6707 = (v6706==43n);
if (!v6707) {
let v6708 = rt_byteAt(p_s, v6672);
v6707 = (v6708==45n); }
if (v6707) {
let v6710 = rt_add(v6672, 1n);
v6672 = v6710;
}
let v6711 = rt_byteAt(p_s, v6672);
let v6712 = module_fn_246(v6711);
if ((!v6712)) {
let v6714 = module_fn_242(p_s, v6672, "expected exponent digit");
let v6715 = ({ok:false,err:v6714});
return v6715;
}
while (true) {
let v6716 = rt_byteAt(p_s, v6672);
let v6717 = module_fn_246(v6716);
if (!(v6717)) break;
let v6719 = rt_add(v6672, 1n);
v6672 = v6719;
}
}
let v6720 = ({ok:true,val:v6672});
return v6720;
}
function module_fn_248(p_doc, p_s, p_start, p_depth) {
let v6723 = rt_lookup(p_doc, "next");
let v6724 = rt_number(v6723);
let v6725 = v6724;
let v6726 = rt_add(v6725, 1n);
let v6727 = rt_digits(v6726);
rt_put(p_doc, "next", v6727);
let v6728 = rt_byteAt(p_s, p_start);
let v6729 = v6728;
let v6730 = p_start;
let v6731 = (v6729==123n);
if (!v6731) {
v6731 = (v6729==91n); }
if (v6731) {
if ((p_depth>=64n)) {
let v6734 = module_fn_242(p_s, v6730, "nesting exceeds 64 containers");
let v6735 = ({ok:false,err:v6734});
return v6735;
}
let v6736 = (v6729==123n);
if (v6736) {
let v6738 = module_fn_235(v6725, "kind");
rt_put(p_doc, v6738, "object");
}
else {
let v6740 = module_fn_235(v6725, "kind");
rt_put(p_doc, v6740, "array");
}
let v6741 = rt_add(v6730, 1n);
let v6742 = module_fn_243(p_s, v6741);
v6730 = v6742;
let v6743 = 0n;
while (true) {
let v6744 = rt_byteAt(p_s, v6730);
let v6745 = rt_add(v6729, 2n);
if (!((v6744!=v6745))) break;
if ((v6743>0n)) {
let v6748 = rt_byteAt(p_s, v6730);
if ((v6748!=44n)) {
let v6750 = module_fn_242(p_s, v6730, "expected comma or closing delimiter");
let v6751 = ({ok:false,err:v6750});
return v6751;
}
let v6752 = rt_add(v6730, 1n);
let v6753 = module_fn_243(p_s, v6752);
v6730 = v6753;
}
let v6754 = rt_lookup(p_doc, "next");
let v6755 = rt_number(v6754);
let v6756 = v6755;
if (v6736) {
let v6758 = rt_dictionary();
let v6759 = v6758;
let v6760 = module_fn_245(p_s, v6730, v6759);
if (!v6760.ok) {
return ({ok:false,err:v6760.err});
}
let v6761 = v6760.val;
let v6762 = rt_finish(v6759);
let v6763 = v6762;
let v6764 = module_fn_241(p_doc, v6725, v6763);
if ((v6764>=0n)) {
let v6766 = module_fn_242(p_s, v6730, "duplicate object key");
let v6767 = ({ok:false,err:v6766});
return v6767;
}
let v6768 = rt_concat(":", v6763);
let v6769 = module_fn_235(v6725, v6768);
let v6770 = rt_digits(v6756);
rt_put(p_doc, v6769, v6770);
let v6771 = module_fn_235(v6756, "key");
rt_put(p_doc, v6771, v6763);
let v6772 = module_fn_243(p_s, v6761);
v6730 = v6772;
let v6773 = rt_byteAt(p_s, v6730);
if ((v6773!=58n)) {
let v6775 = module_fn_242(p_s, v6730, "expected colon after key");
let v6776 = ({ok:false,err:v6775});
return v6776;
}
let v6777 = rt_add(v6730, 1n);
let v6778 = module_fn_243(p_s, v6777);
v6730 = v6778;
}
let v6779 = rt_digits(v6743);
let v6780 = module_fn_235(v6725, v6779);
let v6781 = rt_digits(v6756);
rt_put(p_doc, v6780, v6781);
let v6782 = rt_add(p_depth, 1n);
let v6783 = module_fn_248(p_doc, p_s, v6730, v6782);
if (!v6783.ok) {
return ({ok:false,err:v6783.err});
}
let v6784 = v6783.val;
let v6785 = module_fn_243(p_s, v6784);
v6730 = v6785;
let v6786 = rt_add(v6743, 1n);
v6743 = v6786;
}
let v6787 = module_fn_235(v6725, "size");
let v6788 = rt_digits(v6743);
rt_put(p_doc, v6787, v6788);
let v6789 = rt_add(v6730, 1n);
let v6790 = ({ok:true,val:v6789});
return v6790;
}
if ((v6729==34n)) {
let v6792 = rt_dictionary();
let v6793 = v6792;
let v6794 = module_fn_245(p_s, v6730, v6793);
if (!v6794.ok) {
return ({ok:false,err:v6794.err});
}
let v6795 = v6794.val;
let v6796 = module_fn_235(v6725, "kind");
rt_put(p_doc, v6796, "string");
let v6797 = module_fn_235(v6725, "value");
let v6798 = rt_finish(v6793);
rt_put(p_doc, v6797, v6798);
let v6799 = ({ok:true,val:v6795});
return v6799;
}
let v6800 = (v6729==45n);
if (!v6800) {
let v6801 = module_fn_246(v6729);
v6800 = v6801; }
if (v6800) {
let v6803 = module_fn_247(p_s, v6730);
if (!v6803.ok) {
return ({ok:false,err:v6803.err});
}
let v6804 = v6803.val;
let v6805 = module_fn_235(v6725, "kind");
rt_put(p_doc, v6805, "number");
let v6806 = module_fn_235(v6725, "value");
let v6807 = rt_cut(p_s, v6730, v6804);
rt_put(p_doc, v6806, v6807);
let v6808 = ({ok:true,val:v6804});
return v6808;
}
let v6809 = "null";
if ((v6729==116n)) {
v6809 = "true";
}
else {
if ((v6729==102n)) {
v6809 = "false";
}
else {
if ((v6729!=110n)) {
let v6813 = module_fn_242(p_s, v6730, "expected JSON value");
let v6814 = ({ok:false,err:v6813});
return v6814;
}
}
}
while (true) {
let v6815 = rt_sub(v6730, p_start);
let v6816 = rt_bytes(v6809);
if (!((v6815<v6816))) break;
let v6818 = rt_byteAt(p_s, v6730);
let v6819 = rt_sub(v6730, p_start);
let v6820 = rt_byteAt(v6809, v6819);
if ((v6818!=v6820)) {
let v6822 = module_fn_242(p_s, v6730, "invalid literal");
let v6823 = ({ok:false,err:v6822});
return v6823;
}
let v6824 = rt_add(v6730, 1n);
v6730 = v6824;
}
if ((v6729==110n)) {
let v6826 = module_fn_235(v6725, "kind");
rt_put(p_doc, v6826, "null");
}
else {
let v6828 = module_fn_235(v6725, "kind");
rt_put(p_doc, v6828, "bool");
}
let v6829 = module_fn_235(v6725, "value");
rt_put(p_doc, v6829, v6809);
let v6830 = ({ok:true,val:v6730});
return v6830;
}
function module_fn_249(p_s) {
let v6833 = rt_dictionary();
let v6834 = v6833;
rt_put(v6834, "next", "0");
let v6835 = module_fn_243(p_s, 0n);
let v6836 = module_fn_248(v6834, p_s, v6835, 0n);
if (!v6836.ok) {
return ({ok:false,err:v6836.err});
}
let v6837 = v6836.val;
let v6838 = module_fn_243(p_s, v6837);
let v6839 = v6838;
let v6840 = rt_bytes(p_s);
if ((v6839!=v6840)) {
let v6842 = module_fn_242(p_s, v6839, "unexpected trailing data");
let v6843 = ({ok:false,err:v6842});
return v6843;
}
let v6844 = ({ok:true,val:v6834});
return v6844;
}
function module_fn_250(p_s) {
let v6847 = rt_dictionary();
let v6848 = v6847;
let v6849 = "0123456789abcdef";
rt_pushText(v6848, "\"");
let v6850 = 0n;
let v6851 = 0n;
while (true) {
let v6852 = rt_bytes(p_s);
if (!((v6850<v6852))) break;
let v6854 = rt_byteAt(p_s, v6850);
let v6855 = v6854;
let v6856 = (v6855==34n);
if (!v6856) {
v6856 = (v6855==92n); }
let v6857 = v6856;
if (!v6857) {
v6857 = (v6855<32n); }
if (v6857) {
let v6859 = rt_cut(p_s, v6851, v6850);
rt_pushText(v6848, v6859);
rt_pushText(v6848, "\\");
if ((v6855==10n)) {
rt_pushText(v6848, "n");
}
else {
if ((v6855==13n)) {
rt_pushText(v6848, "r");
}
else {
if ((v6855==9n)) {
rt_pushText(v6848, "t");
}
else {
if ((v6855<32n)) {
rt_pushText(v6848, "u00");
let v6864 = rt_div(v6855, 16n);
let v6865 = rt_div(v6855, 16n);
let v6866 = rt_add(v6865, 1n);
let v6867 = rt_cut(v6849, v6864, v6866);
rt_pushText(v6848, v6867);
let v6868 = rt_rem(v6855, 16n);
let v6869 = rt_rem(v6855, 16n);
let v6870 = rt_add(v6869, 1n);
let v6871 = rt_cut(v6849, v6868, v6870);
rt_pushText(v6848, v6871);
}
else {
let v6873 = rt_scalarText(v6855);
rt_pushText(v6848, v6873);
}
}
}
}
let v6874 = rt_add(v6850, 1n);
v6851 = v6874;
}
let v6875 = rt_add(v6850, 1n);
v6850 = v6875;
}
let v6876 = rt_cut(p_s, v6851, v6850);
rt_pushText(v6848, v6876);
rt_pushText(v6848, "\"");
let v6877 = rt_finish(v6848);
return v6877;
}
function module_fn_251(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v6881 = [];
return v6881;
}
let v6882 = rt_add(p_start, 1n);
if ((v6882==p_end)) {
let v6884 = [p_start];
return v6884;
}
let v6885 = rt_sub(p_end, p_start);
let v6886 = rt_div(v6885, 2n);
let v6887 = rt_add(p_start, v6886);
let v6888 = v6887;
let v6889 = module_fn_251(p_doc, p_id, p_start, v6888);
let v6890 = v6889;
let v6891 = module_fn_251(p_doc, p_id, v6888, p_end);
let v6892 = v6891;
let v6893 = 0n;
let v6894 = 0n;
let v6895 = [];
let v6896 = v6895;
while (true) {
let v6897 = rt_len(v6890);
let v6898 = (v6893<v6897);
if (!v6898) {
let v6899 = rt_len(v6892);
v6898 = (v6894<v6899); }
if (!(v6898)) break;
let v6901 = rt_len(v6892);
let v6902 = (v6894==v6901);
if (!v6902) {
let v6903 = rt_len(v6890);
let v6904 = (v6893<v6903);
if (v6904) {
let v6905 = rt_index(v6890, v6893);
let v6906 = module_fn_240(p_doc, p_id, v6905);
let v6907 = rt_index(v6892, v6894);
let v6908 = module_fn_240(p_doc, p_id, v6907);
let v6909 = rt_compareText(v6906, v6908);
v6904 = (v6909<0n); }
v6902 = v6904; }
if (v6902) {
let v6911 = rt_index(v6890, v6893);
let v6912 = rt_append(v6896, v6911);
v6896 = v6912;
let v6913 = rt_add(v6893, 1n);
v6893 = v6913;
}
else {
let v6915 = rt_index(v6892, v6894);
let v6916 = rt_append(v6896, v6915);
v6896 = v6916;
let v6917 = rt_add(v6894, 1n);
v6894 = v6917;
}
}
return v6896;
}
function module_fn_252(p_doc, p_id, p_out, p_depth) {
let v6920 = module_fn_236(p_doc, p_id);
let v6921 = v6920;
let v6922 = rt_eq(v6921, "array");
if (!v6922) {
v6922 = rt_eq(v6921, "object"); }
if (v6922) {
if ((p_depth>=64n)) {
let v6925 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v6925;
}
let v6926 = rt_eq(v6921, "object");
let v6927 = [];
let v6928 = v6927;
if (v6926) {
let v6930 = module_fn_238(p_doc, p_id);
let v6931 = module_fn_251(p_doc, p_id, 0n, v6930);
v6928 = v6931;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v6933 = 0n;
while (true) {
let v6934 = module_fn_238(p_doc, p_id);
if (!((v6933<v6934))) break;
if ((v6933>0n)) {
rt_pushText(p_out, ",");
}
let v6937 = v6933;
if (v6926) {
let v6939 = rt_index(v6928, v6933);
v6937 = v6939;
let v6940 = module_fn_240(p_doc, p_id, v6937);
let v6941 = module_fn_250(v6940);
rt_pushText(p_out, v6941);
rt_pushText(p_out, ":");
}
let v6942 = module_fn_239(p_doc, p_id, v6937);
let v6943 = rt_add(p_depth, 1n);
let v6944 = module_fn_252(p_doc, v6942, p_out, v6943);
if (!v6944.ok) {
return ({ok:false,err:v6944.err});
}
let v6945 = v6944.val;
let v6946 = rt_add(v6933, 1n);
v6933 = v6946;
}
if (v6926) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v6921, "string")) {
let v6950 = module_fn_237(p_doc, p_id);
let v6951 = module_fn_250(v6950);
rt_pushText(p_out, v6951);
}
else {
let v6952 = rt_eq(v6921, "number");
if (!v6952) {
v6952 = rt_eq(v6921, "bool"); }
let v6953 = v6952;
if (!v6953) {
v6953 = rt_eq(v6921, "null"); }
if (v6953) {
let v6955 = module_fn_237(p_doc, p_id);
rt_pushText(p_out, v6955);
}
else {
let v6957 = ({ok:false,err:"invalid JSON node"});
return v6957;
}
}
}
let v6958 = ({ok:true,val:true});
return v6958;
}
function module_fn_253(p_doc) {
let v6961 = rt_dictionary();
let v6962 = v6961;
let v6963 = module_fn_252(p_doc, 0n, v6962, 0n);
if (!v6963.ok) {
return ({ok:false,err:v6963.err});
}
let v6964 = v6963.val;
let v6965 = rt_finish(v6962);
let v6966 = ({ok:true,val:v6965});
return v6966;
}
function module_fn_254(p_doc, p_parent, p_key, p_tag, p_text) {
let v6969 = module_fn_236(p_doc, p_parent);
let v6970 = v6969;
let v6971 = !rt_eq(v6970, "object");
if (v6971) {
v6971 = !rt_eq(v6970, "array"); }
if (v6971) {
let v6973 = ({ok:false,err:"expected container"});
return v6973;
}
let v6974 = rt_eq(v6970, "object");
if (v6974) {
let v6975 = module_fn_241(p_doc, p_parent, p_key);
v6974 = (v6975>=0n); }
if (v6974) {
let v6977 = ({ok:false,err:"duplicate object key"});
return v6977;
}
if (rt_eq(p_tag, "number")) {
let v6979 = module_fn_247(p_text, 0n);
if (!v6979.ok) {
return ({ok:false,err:v6979.err});
}
let v6980 = v6979.val;
let v6981 = rt_bytes(p_text);
if ((v6980!=v6981)) {
let v6983 = ({ok:false,err:"invalid JSON number"});
return v6983;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v6985 = !rt_eq(p_text, "true");
if (v6985) {
v6985 = !rt_eq(p_text, "false"); }
if (v6985) {
let v6987 = ({ok:false,err:"invalid JSON boolean"});
return v6987;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v6990 = ({ok:false,err:"expected null"});
return v6990;
}
}
else {
let v6991 = !rt_eq(p_tag, "string");
if (v6991) {
v6991 = !rt_eq(p_tag, "array"); }
let v6992 = v6991;
if (v6992) {
v6992 = !rt_eq(p_tag, "object"); }
if (v6992) {
let v6994 = ({ok:false,err:"invalid JSON type"});
return v6994;
}
}
}
}
let v6995 = rt_lookup(p_doc, "next");
let v6996 = rt_number(v6995);
let v6997 = v6996;
let v6998 = rt_add(v6997, 1n);
let v6999 = rt_digits(v6998);
rt_put(p_doc, "next", v6999);
let v7000 = module_fn_238(p_doc, p_parent);
let v7001 = v7000;
let v7002 = rt_digits(v7001);
let v7003 = module_fn_235(p_parent, v7002);
let v7004 = rt_digits(v6997);
rt_put(p_doc, v7003, v7004);
let v7005 = module_fn_235(p_parent, "size");
let v7006 = rt_add(v7001, 1n);
let v7007 = rt_digits(v7006);
rt_put(p_doc, v7005, v7007);
if (rt_eq(v6970, "object")) {
let v7009 = rt_concat(":", p_key);
let v7010 = module_fn_235(p_parent, v7009);
let v7011 = rt_digits(v6997);
rt_put(p_doc, v7010, v7011);
let v7012 = module_fn_235(v6997, "key");
rt_put(p_doc, v7012, p_key);
}
let v7013 = module_fn_235(v6997, "kind");
rt_put(p_doc, v7013, p_tag);
let v7014 = rt_eq(p_tag, "object");
if (!v7014) {
v7014 = rt_eq(p_tag, "array"); }
if (v7014) {
let v7016 = module_fn_235(v6997, "size");
rt_put(p_doc, v7016, "0");
}
else {
let v7018 = module_fn_235(v6997, "value");
rt_put(p_doc, v7018, p_text);
}
let v7019 = ({ok:true,val:v6997});
return v7019;
}
function module_fn_255(p_doc, p_id, p_text) {
let v7022 = module_fn_236(p_doc, p_id);
if (!rt_eq(v7022, "string")) {
return false;
}
let v7024 = module_fn_235(p_id, "value");
rt_put(p_doc, v7024, p_text);
return true;
}
function module_fn_256(p_s, p_i) {
let v7027 = rt_byteAt(p_s, p_i);
let v7028 = v7027;
if ((v7028<128n)) {
let v7030 = rt_add(p_i, 1n);
return v7030;
}
if ((v7028<224n)) {
let v7032 = rt_add(p_i, 2n);
return v7032;
}
if ((v7028<240n)) {
let v7034 = rt_add(p_i, 3n);
return v7034;
}
let v7035 = rt_add(p_i, 4n);
return v7035;
}
function module_fn_257(p_s) {
let v7038 = 0n;
let v7039 = 0n;
while (true) {
let v7040 = rt_bytes(p_s);
if (!((v7038<v7040))) break;
let v7042 = module_fn_256(p_s, v7038);
v7038 = v7042;
let v7043 = rt_add(v7039, 1n);
v7039 = v7043;
}
return v7039;
}
function module_fn_258(p_s, p_start, p_end) {
let v7046 = (p_start<0n);
if (!v7046) {
v7046 = (p_end<p_start); }
if (v7046) {
let v7048 = ({ok:false,err:"invalid scalar range"});
return v7048;
}
let v7049 = 0n;
let v7050 = 0n;
let v7051 = 0n;
while (true) {
if (!((v7050<p_end))) break;
let v7053 = rt_bytes(p_s);
if ((v7049>=v7053)) {
let v7055 = ({ok:false,err:"invalid scalar range"});
return v7055;
}
let v7056 = module_fn_256(p_s, v7049);
v7049 = v7056;
let v7057 = rt_add(v7050, 1n);
v7050 = v7057;
if ((v7050==p_start)) {
v7051 = v7049;
}
}
let v7059 = rt_cut(p_s, v7051, v7049);
let v7060 = ({ok:true,val:v7059});
return v7060;
}
function module_fn_259(p_s, p_i) {
let v7063 = (p_i<0n);
if (!v7063) {
let v7064 = rt_bytes(p_s);
v7063 = (p_i>=v7064); }
if (v7063) {
let v7066 = ({ok:false,err:"invalid scalar index"});
return v7066;
}
let v7067 = rt_add(p_i, 1n);
let v7068 = module_fn_258(p_s, p_i, v7067);
return v7068;
}
function module_fn_260(p_s) {
let v7071 = rt_dictionary();
let v7072 = v7071;
let v7073 = rt_bytes(p_s);
let v7074 = v7073;
while (true) {
if (!((v7074>0n))) break;
let v7076 = rt_sub(v7074, 1n);
let v7077 = v7076;
while (true) {
let v7078 = (v7077>0n);
if (v7078) {
let v7079 = rt_byteAt(p_s, v7077);
v7078 = (v7079>=128n); }
let v7080 = v7078;
if (v7080) {
let v7081 = rt_byteAt(p_s, v7077);
v7080 = (v7081<192n); }
if (!(v7080)) break;
let v7083 = rt_sub(v7077, 1n);
v7077 = v7083;
}
let v7084 = rt_cut(p_s, v7077, v7074);
rt_pushText(v7072, v7084);
v7074 = v7077;
}
let v7085 = rt_finish(v7072);
return v7085;
}
function module_fn_261(p_s, p_i) {
let v7088 = rt_byteAt(p_s, p_i);
let v7089 = v7088;
if ((v7089<128n)) {
let v7091 = (v7089==32n);
if (!v7091) {
let v7092 = (v7089>=9n);
if (v7092) {
v7092 = (v7089<=13n); }
v7091 = v7092; }
return v7091;
}
let v7093 = rt_add(p_i, 1n);
let v7094 = rt_byteAt(p_s, v7093);
let v7095 = v7094;
let v7096 = rt_add(p_i, 2n);
let v7097 = rt_byteAt(p_s, v7096);
let v7098 = v7097;
let v7099 = (v7089==194n);
if (v7099) {
let v7100 = (v7095==133n);
if (!v7100) {
v7100 = (v7095==160n); }
v7099 = v7100; }
let v7101 = v7099;
if (!v7101) {
let v7102 = (v7089==225n);
if (v7102) {
v7102 = (v7095==154n); }
let v7103 = v7102;
if (v7103) {
v7103 = (v7098==128n); }
v7101 = v7103; }
let v7104 = v7101;
if (!v7104) {
let v7105 = (v7089==226n);
if (v7105) {
v7105 = (v7095==128n); }
let v7106 = v7105;
if (v7106) {
let v7107 = (v7098>=128n);
if (v7107) {
v7107 = (v7098<=138n); }
let v7108 = v7107;
if (!v7108) {
v7108 = (v7098==168n); }
let v7109 = v7108;
if (!v7109) {
v7109 = (v7098==169n); }
let v7110 = v7109;
if (!v7110) {
v7110 = (v7098==175n); }
v7106 = v7110; }
v7104 = v7106; }
let v7111 = v7104;
if (!v7111) {
let v7112 = (v7089==226n);
if (v7112) {
v7112 = (v7095==129n); }
let v7113 = v7112;
if (v7113) {
v7113 = (v7098==159n); }
v7111 = v7113; }
let v7114 = v7111;
if (!v7114) {
let v7115 = (v7089==227n);
if (v7115) {
v7115 = (v7095==128n); }
let v7116 = v7115;
if (v7116) {
v7116 = (v7098==128n); }
v7114 = v7116; }
return v7114;
}
function module_fn_262(p_s) {
let v7119 = 0n;
while (true) {
let v7120 = rt_bytes(p_s);
let v7121 = (v7119<v7120);
if (v7121) {
let v7122 = module_fn_261(p_s, v7119);
v7121 = v7122; }
if (!(v7121)) break;
let v7124 = module_fn_256(p_s, v7119);
v7119 = v7124;
}
let v7125 = v7119;
let v7126 = v7119;
while (true) {
let v7127 = rt_bytes(p_s);
if (!((v7125<v7127))) break;
let v7129 = module_fn_256(p_s, v7125);
let v7130 = v7129;
let v7131 = module_fn_261(p_s, v7125);
if ((!v7131)) {
v7126 = v7130;
}
v7125 = v7130;
}
let v7133 = rt_cut(p_s, v7119, v7126);
return v7133;
}
function module_fn_263(p_s) {
let v7136 = module_fn_262(p_s);
return rt_eq(v7136, "");
}
function module_fn_264(p_s, p_width, p_fill) {
let v7139 = rt_dictionary();
let v7140 = v7139;
let v7141 = module_fn_257(p_s);
let v7142 = v7141;
while (true) {
if (!((v7142<p_width))) break;
rt_pushText(v7140, p_fill);
let v7144 = rt_add(v7142, 1n);
v7142 = v7144;
}
let v7145 = rt_finish(v7140);
return v7145;
}
function module_fn_265(p_s, p_width, p_fill) {
let v7148 = module_fn_264(p_s, p_width, p_fill);
let v7149 = rt_concat(v7148, p_s);
return v7149;
}
function module_fn_266(p_s, p_width, p_fill) {
let v7152 = module_fn_264(p_s, p_width, p_fill);
let v7153 = rt_concat(p_s, v7152);
return v7153;
}
function module_fn_267(p_s, p_i, p_target) {
let v7156 = (p_i<0n);
if (!v7156) {
let v7157 = rt_bytes(p_s);
let v7158 = rt_bytes(p_target);
let v7159 = rt_sub(v7157, v7158);
v7156 = (p_i>v7159); }
if (v7156) {
return false;
}
let v7161 = 0n;
while (true) {
let v7162 = rt_bytes(p_target);
if (!((v7161<v7162))) break;
let v7164 = rt_add(p_i, v7161);
let v7165 = rt_byteAt(p_s, v7164);
let v7166 = rt_byteAt(p_target, v7161);
if ((v7165!=v7166)) {
return false;
}
let v7168 = rt_add(v7161, 1n);
v7161 = v7168;
}
return true;
}
function module_fn_268(p_s, p_target) {
let v7171 = 0n;
while (true) {
let v7172 = rt_bytes(p_s);
if (!((v7171<=v7172))) break;
let v7174 = module_fn_267(p_s, v7171, p_target);
if (v7174) {
return v7171;
}
let v7176 = module_fn_256(p_s, v7171);
v7171 = v7176;
}
let v7177 = rt_neg(1n);
return v7177;
}
function module_fn_269(p_s, p_target) {
let v7180 = module_fn_268(p_s, p_target);
let v7181 = v7180;
if ((v7181<0n)) {
let v7183 = ({ok:false,err:"delimiter not found"});
return v7183;
}
let v7184 = rt_cut(p_s, 0n, v7181);
let v7185 = ({ok:true,val:v7184});
return v7185;
}
function module_fn_270(p_s, p_target) {
let v7188 = module_fn_268(p_s, p_target);
let v7189 = v7188;
if ((v7189<0n)) {
let v7191 = ({ok:false,err:"delimiter not found"});
return v7191;
}
let v7192 = rt_bytes(p_target);
let v7193 = rt_add(v7189, v7192);
let v7194 = rt_bytes(p_s);
let v7195 = rt_cut(p_s, v7193, v7194);
let v7196 = ({ok:true,val:v7195});
return v7196;
}
function module_fn_271(p_t) {
let v7199 = rt_hasKey(p_t, "length");
if ((!v7199)) {
return 0n;
}
let v7201 = rt_lookup(p_t, "length");
let v7202 = rt_number(v7201);
return v7202;
}
function module_fn_272(p_t, p_value) {
let v7205 = module_fn_271(p_t);
let v7206 = v7205;
let v7207 = rt_digits(v7206);
rt_put(p_t, v7207, p_value);
let v7208 = rt_add(v7206, 1n);
let v7209 = rt_digits(v7208);
rt_put(p_t, "length", v7209);
}
function module_fn_273(p_t, p_i) {
let v7212 = rt_digits(p_i);
let v7213 = rt_lookup(p_t, v7212);
return v7213;
}
function module_fn_274(p_s, p_separator) {
let v7216 = rt_dictionary();
let v7217 = v7216;
let v7218 = 0n;
let v7219 = 0n;
while (true) {
let v7220 = rt_bytes(p_s);
if (!((v7218<v7220))) break;
if (rt_eq(p_separator, "")) {
let v7223 = module_fn_256(p_s, v7218);
let v7224 = v7223;
let v7225 = rt_cut(p_s, v7218, v7224);
module_fn_272(v7217, v7225);
v7218 = v7224;
}
else {
let v7226 = module_fn_267(p_s, v7218, p_separator);
if (v7226) {
let v7228 = rt_cut(p_s, v7219, v7218);
module_fn_272(v7217, v7228);
let v7229 = rt_bytes(p_separator);
let v7230 = rt_add(v7218, v7229);
v7218 = v7230;
v7219 = v7218;
}
else {
let v7232 = module_fn_256(p_s, v7218);
v7218 = v7232;
}
}
}
if (!rt_eq(p_separator, "")) {
let v7234 = rt_cut(p_s, v7219, v7218);
module_fn_272(v7217, v7234);
}
return v7217;
}
function module_fn_275(p_s) {
let v7237 = rt_dictionary();
let v7238 = v7237;
let v7239 = 0n;
while (true) {
let v7240 = rt_bytes(p_s);
if (!((v7239<v7240))) break;
let v7242 = module_fn_261(p_s, v7239);
if (v7242) {
let v7244 = module_fn_256(p_s, v7239);
v7239 = v7244;
}
else {
let v7246 = v7239;
while (true) {
let v7247 = rt_bytes(p_s);
let v7248 = (v7239<v7247);
if (v7248) {
let v7249 = module_fn_261(p_s, v7239);
v7248 = (!v7249); }
if (!(v7248)) break;
let v7251 = module_fn_256(p_s, v7239);
v7239 = v7251;
}
let v7252 = rt_cut(p_s, v7246, v7239);
module_fn_272(v7238, v7252);
}
}
return v7238;
}
function module_fn_276(p_s) {
let v7255 = rt_dictionary();
let v7256 = v7255;
let v7257 = 0n;
let v7258 = 0n;
while (true) {
let v7259 = rt_bytes(p_s);
if (!((v7258<v7259))) break;
let v7261 = rt_byteAt(p_s, v7258);
if ((v7261==10n)) {
let v7263 = v7258;
let v7264 = (v7258>v7257);
if (v7264) {
let v7265 = rt_sub(v7258, 1n);
let v7266 = rt_byteAt(p_s, v7265);
v7264 = (v7266==13n); }
if (v7264) {
let v7268 = rt_sub(v7263, 1n);
v7263 = v7268;
}
let v7269 = rt_cut(p_s, v7257, v7263);
module_fn_272(v7256, v7269);
let v7270 = rt_add(v7258, 1n);
v7257 = v7270;
}
let v7271 = rt_add(v7258, 1n);
v7258 = v7271;
}
if ((v7257<v7258)) {
let v7273 = rt_cut(p_s, v7257, v7258);
module_fn_272(v7256, v7273);
}
return v7256;
}
function module_fn_277(p_t, p_separator) {
let v7276 = rt_dictionary();
let v7277 = v7276;
let v7278 = 0n;
while (true) {
let v7279 = module_fn_271(p_t);
if (!((v7278<v7279))) break;
if ((v7278>0n)) {
rt_pushText(v7277, p_separator);
}
let v7282 = module_fn_273(p_t, v7278);
rt_pushText(v7277, v7282);
let v7283 = rt_add(v7278, 1n);
v7278 = v7283;
}
let v7284 = rt_finish(v7277);
return v7284;
}
function module_fn_278(p_s, p_target, p_replacement) {
let v7287 = module_fn_274(p_s, p_target);
let v7288 = module_fn_277(v7287, p_replacement);
let v7289 = v7288;
if (!rt_eq(p_target, "")) {
return v7289;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v7292 = rt_concat(p_replacement, v7289);
let v7293 = rt_concat(v7292, p_replacement);
return v7293;
}
function module_fn_279(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v7297 = module_fn_257(p_s);
let v7298 = rt_add(v7297, 1n);
return v7298;
}
let v7299 = module_fn_274(p_s, p_target);
let v7300 = module_fn_271(v7299);
let v7301 = rt_sub(v7300, 1n);
return v7301;
}
function module_fn_280(p_s, p_upperCase) {
let v7304 = rt_dictionary();
let v7305 = v7304;
let v7306 = 0n;
while (true) {
let v7307 = rt_bytes(p_s);
if (!((v7306<v7307))) break;
let v7309 = rt_byteAt(p_s, v7306);
let v7310 = v7309;
let v7311 = module_fn_256(p_s, v7306);
let v7312 = v7311;
let v7313 = p_upperCase;
if (v7313) {
v7313 = (v7310>=97n); }
let v7314 = v7313;
if (v7314) {
v7314 = (v7310<=122n); }
if (v7314) {
let v7316 = rt_sub(v7310, 32n);
let v7317 = rt_scalarText(v7316);
rt_pushText(v7305, v7317);
}
else {
let v7318 = (!p_upperCase);
if (v7318) {
v7318 = (v7310>=65n); }
let v7319 = v7318;
if (v7319) {
v7319 = (v7310<=90n); }
if (v7319) {
let v7321 = rt_add(v7310, 32n);
let v7322 = rt_scalarText(v7321);
rt_pushText(v7305, v7322);
}
else {
let v7324 = rt_cut(p_s, v7306, v7312);
rt_pushText(v7305, v7324);
}
}
v7306 = v7312;
}
let v7325 = rt_finish(v7305);
return v7325;
}
function module_fn_281(p_s) {
let v7328 = module_fn_280(p_s, true);
return v7328;
}
function module_fn_282(p_s) {
let v7331 = module_fn_280(p_s, false);
return v7331;
}
reset(); g_main();
