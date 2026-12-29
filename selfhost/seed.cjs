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
module_fn_91(p_t, p_id, p_quoted);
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
let v419 = rt_hasKey(p_t, "wasm");
if (v419) {
let v421 = module_fn_160(p_t, p_k);
return v421;
}
let v422 = rt_lookup(p_t, "slots64");
let v423 = module_fn_24(p_t, p_k);
let v424 = rt_concat(v422, v423);
let v425 = v424;
let v426 = rt_bytes(v425);
if ((v426>4096n)) {
g_error(p_t, "native function needs too many slots");
}
rt_put(p_t, "slots64", v425);
let v428 = rt_bytes(v425);
let v429 = rt_mul(v428, 8n);
let v430 = rt_add(v429, 8n);
let v431 = rt_digits(v430);
let v432 = g_cat("-", v431, "(%rbp)");
return v432;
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
let v443 = rt_hasKey(p_t, "wasm");
if (v443) {
let v445 = rt_concat("21", p_dest);
let v446 = g_cat("20", p_src, v445);
module_fn_156(p_t, v446);
return;
}
module_fn_21(p_t, p_src, "%rax", true);
module_fn_21(p_t, p_dest, "%rax", false);
}
function module_fn_28(p_t, p_k) {
if (rt_eq(p_k, "Unit")) {
let v450 = g_Expr(p_k, "");
return v450;
}
let v451 = module_fn_25(p_t, p_k);
let v452 = v451;
module_fn_21(p_t, v452, "%rax", false);
let v453 = g_Expr(p_k, v452);
return v453;
}
function module_fn_29(p_t, p_k, p_value) {
let v456 = rt_hasKey(p_t, "wasm");
if (v456) {
let v458 = module_fn_162(p_t, p_k, p_value);
return v458;
}
let v459 = rt_eq(p_k, "Int");
if (v459) {
let v460 = rt_hasKey(p_t, "freestanding");
let v461 = v460;
if (!v461) {
let v462 = rt_hasKey(p_t, "raw");
v461 = v462; }
v459 = v461; }
let v463 = v459;
if (v463) {
let v464 = rt_bytes(p_value);
v463 = (v464<=10n); }
let v465 = v463;
if (v465) {
let v466 = rt_byteAt(p_value, 0n);
v465 = (v466>=48n); }
let v467 = v465;
if (v467) {
let v468 = rt_byteAt(p_value, 0n);
v467 = (v468<=57n); }
if (v467) {
let v470 = rt_number(p_value);
let v471 = v470;
if ((v471<=2147483647n)) {
let v473 = module_fn_82(v471, 4n);
let v474 = g_cat("#", v473, p_value);
let v475 = g_Expr(p_k, v474);
return v475;
}
}
if (rt_eq(p_k, "Str")) {
let v477 = module_fn_22(p_t);
let v478 = v477;
module_fn_17(p_t, v478, p_value);
module_fn_16(p_t, v478, "%rax");
}
else {
let v480 = p_value;
if (rt_eq(v480, "true")) {
v480 = "1";
}
if (rt_eq(v480, "false")) {
v480 = "0";
}
let v483 = rt_hasKey(p_t, "arm");
if (v483) {
let v485 = module_fn_83(v480);
let v486 = rt_concat("4900005803000014", v485);
module_fn_85(p_t, v486);
}
else {
let v487 = module_fn_12(p_t);
if (v487) {
let v489 = module_fn_83(v480);
let v490 = rt_concat("48b8", v489);
module_fn_85(p_t, v490);
}
else {
let v492 = g_cat("movabsq $", v480, ",%rax");
module_fn_13(p_t, v492);
}
}
}
let v493 = module_fn_28(p_t, p_k);
return v493;
}
function module_fn_30(p_t, p_slotName) {
let v496 = rt_byteAt(p_slotName, 0n);
if ((v496!=35n)) {
return 0n;
}
let v498 = rt_bytes(p_slotName);
let v499 = rt_cut(p_slotName, 9n, v498);
let v500 = rt_number(v499);
return v500;
}
function module_fn_31(p_t, p_input, p_d) {
let v503 = 0n;
let v504 = 1n;
while (true) {
let v505 = rt_mul(v504, 2n);
if (!((v505<=p_d))) break;
let v507 = rt_mul(v504, 2n);
v504 = v507;
let v508 = rt_add(v503, 1n);
v503 = v508;
}
module_fn_21(p_t, p_input, "%rdi", true);
if ((v504==p_d)) {
let v510 = rt_sub(p_d, 1n);
let v511 = module_fn_82(v510, 4n);
let v512 = g_cat("4889f848c1f83f4825", v511, "4889c14801f84825");
module_fn_85(p_t, v512);
let v513 = rt_sub(p_d, 1n);
let v514 = module_fn_82(v513, 4n);
let v515 = rt_concat(v514, "4829c8");
module_fn_85(p_t, v515);
}
else {
let v517 = rt_sub(p_d, v504);
let v518 = v517;
let v519 = 0n;
let v520 = 0n;
while (true) {
if (!((v520<63n))) break;
let v522 = rt_mul(v518, 2n);
v518 = v522;
let v523 = rt_mul(v519, 2n);
v519 = v523;
if ((v518>=p_d)) {
let v525 = rt_sub(v518, p_d);
v518 = v525;
let v526 = rt_add(v519, 1n);
v519 = v526;
}
let v527 = rt_add(v520, 1n);
v520 = v527;
}
if ((v518<v504)) {
let v529 = rt_sub(9223372036854775807n, v519);
let v530 = rt_add(v529, 1n);
let v531 = v530;
let v532 = module_fn_82(v531, 8n);
let v533 = g_cat("48b8", v532, "48f7ef48c1fa");
module_fn_85(p_t, v533);
let v534 = rt_sub(v503, 1n);
let v535 = module_fn_82(v534, 1n);
module_fn_85(p_t, v535);
}
else {
let v537 = rt_mul(v519, 2n);
let v538 = rt_mul(v518, 2n);
let v539 = rt_div(v538, p_d);
let v540 = rt_add(v537, v539);
v519 = v540;
let v541 = rt_neg(v519);
let v542 = module_fn_82(v541, 8n);
let v543 = g_cat("48b8", v542, "48f7ef4801fa48c1fa");
module_fn_85(p_t, v543);
let v544 = module_fn_82(v503, 1n);
module_fn_85(p_t, v544);
}
module_fn_85(p_t, "4889f848c1e83f4801c2");
let v545 = rt_mul(v504, 2n);
let v546 = rt_sub(v545, 1n);
if ((p_d==v546)) {
let v548 = rt_add(v503, 1n);
let v549 = module_fn_82(v548, 1n);
let v550 = g_cat("488d041748c1e2", v549, "4829d0");
module_fn_85(p_t, v550);
}
else {
let v552 = module_fn_82(p_d, 4n);
let v553 = g_cat("4869d2", v552, "4889f84829d0");
module_fn_85(p_t, v553);
}
}
let v554 = module_fn_28(p_t, "Int");
return v554;
}
function module_fn_32(p_t, p_value, p_branch, p_target) {
let v557 = rt_hasKey(p_t, "arm");
if (v557) {
module_fn_21(p_t, p_value, "%rax", true);
module_fn_85(p_t, "3f0100f1");
module_fn_15(p_t, p_branch, p_target);
return;
}
let v559 = module_fn_12(p_t);
let v560 = v559;
if (v560) {
let v561 = rt_lookup(p_t, "flagsEnd");
let v562 = rt_lookup(p_t, "pc64");
v560 = rt_eq(v561, v562); }
let v563 = v560;
if (v563) {
let v564 = rt_lookup(p_t, "raxSlot");
v563 = rt_eq(v564, p_value); }
let v565 = v563;
if (v565) {
v565 = rt_eq(p_branch, "je "); }
if (v565) {
let v567 = rt_lookup(p_t, "chunk");
let v568 = v567;
let v569 = rt_lookup(p_t, "flagsStart");
let v570 = v569;
let v571 = rt_lookup(p_t, "pc64");
let v572 = rt_number(v571);
let v573 = rt_number(v570);
let v574 = rt_sub(v572, v573);
let v575 = v574;
let v576 = rt_bytes(v568);
let v577 = rt_mul(v575, 2n);
let v578 = rt_sub(v576, v577);
let v579 = rt_cut(v568, 0n, v578);
rt_put(p_t, "chunk", v579);
rt_put(p_t, "pc64", v570);
rt_put(p_t, "flagsEnd", "");
rt_put(p_t, "raxSlot", "");
let v580 = rt_lookup(p_t, "flagsFalse");
let v581 = rt_concat("0f", v580);
module_fn_88(p_t, v581, p_target, true);
return;
}
let v582 = rt_concat("cmpq $0,", p_value);
module_fn_13(p_t, v582);
let v583 = module_fn_12(p_t);
if (v583) {
let v585 = module_fn_84(p_value);
let v586 = g_cat("4883bd", v585, "00");
module_fn_85(p_t, v586);
}
module_fn_15(p_t, p_branch, p_target);
}
function module_fn_33(p_t, p_name) {
let v589 = rt_hasKey(p_t, "wasm");
if (v589) {
module_fn_157(p_t, p_name);
return;
}
let v591 = module_fn_22(p_t);
let v592 = v591;
rt_put(p_t, "slots64", "");
rt_put(p_t, "frame64", v592);
module_fn_13(p_t, ".text");
let v593 = g_key("symbol", p_name);
let v594 = rt_lookup(p_t, v593);
let v595 = v594;
if (rt_eq(p_name, "main")) {
module_fn_13(p_t, ".globl g_main");
}
module_fn_23(p_t, v595);
module_fn_34(p_t, v592);
}
function module_fn_34(p_t, p_id) {
let v599 = rt_hasKey(p_t, "arm");
if (v599) {
module_fn_58(p_t, p_id);
return;
}
module_fn_14(p_t, "pushq %rbp\nmovq %rsp,%rbp", "554889e5");
let v601 = module_fn_12(p_t);
if (v601) {
let v603 = rt_lookup(p_t, "imageOS");
let v604 = rt_eq(v603, "--windows-x64");
if (v604) {
let v605 = rt_hasKey(p_t, "freestanding");
let v606 = v605;
if (!v606) {
let v607 = rt_hasKey(p_t, "raw");
v606 = v607; }
v604 = v606; }
if (v604) {
let v609 = rt_concat(p_id, "_size");
module_fn_88(p_t, "b8", v609, false);
module_fn_85(p_t, "3d0010000072114881ec001000008504242d00100000ebe84829c4850424");
}
else {
let v611 = rt_concat(p_id, "_size");
module_fn_88(p_t, "4881ec", v611, false);
}
}
let v612 = g_cat("subq $", p_id, "_size,%rsp");
module_fn_13(p_t, v612);
}
function module_fn_35(p_t) {
let v615 = rt_hasKey(p_t, "arm");
if (v615) {
module_fn_15(p_t, "call ", "gran_collect");
return;
}
let v617 = rt_hasKey(p_t, "freestanding");
if (v617) {
module_fn_85(p_t, "49837f18007f05");
}
module_fn_15(p_t, "call ", "gran_collect");
}
function module_fn_36(p_t, p_count) {
let v621 = rt_hasKey(p_t, "raw");
if (v621) {
return;
}
let v623 = rt_hasKey(p_t, "arm");
let v624 = (!v623);
if (v624) {
let v625 = rt_hasKey(p_t, "freestanding");
v624 = v625; }
let v626 = v624;
if (v626) {
let v627 = rt_lookup(p_t, "suspends");
v626 = rt_eq(v627, ""); }
if (v626) {
let v629 = rt_lookup(p_t, "frame64");
let v630 = v629;
let v631 = rt_concat(v630, "_args");
let v632 = rt_digits(p_count);
rt_put(p_t, v631, v632);
let v633 = rt_concat(v630, "_map");
module_fn_16(p_t, v633, "%rsi");
module_fn_85(p_t, "488975f849892f4889e731c0");
let v634 = rt_concat(v630, "_clear");
module_fn_88(p_t, "b9", v634, false);
module_fn_85(p_t, "f348ab");
module_fn_35(p_t);
module_fn_85(p_t, "53415441554156");
return;
}
module_fn_14(p_t, "movq %rbp,%rdi", "4889ef");
let v635 = rt_lookup(p_t, "frame64");
let v636 = rt_concat(v635, "_map");
module_fn_16(p_t, v636, "%rsi");
let v637 = rt_hasKey(p_t, "arm");
if (v637) {
module_fn_54(p_t, 2n, p_count);
}
else {
let v640 = rt_digits(p_count);
let v641 = g_cat("movq $", v640, ",%rdx");
let v642 = module_fn_82(p_count, 4n);
let v643 = rt_concat("ba", v642);
module_fn_14(p_t, v641, v643);
}
let v644 = rt_lookup(p_t, "suspends");
if (!rt_eq(v644, "")) {
let v646 = module_fn_22(p_t);
let v647 = v646;
let v648 = module_fn_22(p_t);
let v649 = v648;
let v650 = rt_lookup(p_t, "return");
let v651 = v650;
let v652 = 105n;
if (!rt_eq(v651, "Unit")) {
let v654 = module_fn_24(p_t, v651);
let v655 = rt_byteAt(v654, 0n);
v652 = v655;
}
let v656 = rt_hasKey(p_t, "arm");
if (v656) {
module_fn_57(p_t, v647, 3n);
}
else {
let v658 = module_fn_12(p_t);
if (v658) {
module_fn_88(p_t, "488d0d", v647, true);
}
else {
let v661 = g_cat("leaq ", v647, "(%rip),%rcx");
module_fn_13(p_t, v661);
}
}
let v662 = rt_hasKey(p_t, "arm");
if (v662) {
module_fn_54(p_t, 4n, v652);
}
else {
let v665 = rt_digits(v652);
let v666 = g_cat("movq $", v665, ",%r8");
let v667 = module_fn_82(v652, 4n);
let v668 = rt_concat("41b8", v667);
module_fn_14(p_t, v666, v668);
}
module_fn_15(p_t, "call ", "gran_spawn");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_23(p_t, v647);
let v669 = rt_lookup(p_t, "frame64");
module_fn_34(p_t, v669);
module_fn_14(p_t, "movq %rbp,%rsi", "4889ee");
module_fn_15(p_t, "call ", "gran_resume");
module_fn_14(p_t, "testq %rax,%rax", "4885c0");
module_fn_15(p_t, "je ", v649);
module_fn_14(p_t, "jmp *%rax", "ffe0");
module_fn_23(p_t, v649);
return;
}
module_fn_15(p_t, "call ", "gran_enter");
module_fn_21(p_t, "-8(%rbp)", "%rax", false);
}
function module_fn_37(p_t, p_job, p_k) {
let v672 = module_fn_22(p_t);
let v673 = v672;
module_fn_21(p_t, p_job.m_code, "%rdi", true);
module_fn_16(p_t, v673, "%rsi");
module_fn_14(p_t, "movq %rbp,%rdx", "4889ea");
module_fn_15(p_t, "call ", "gran_pause");
module_fn_21(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_23(p_t, v673);
module_fn_15(p_t, "call ", "gran_answer");
let v674 = module_fn_28(p_t, p_k);
return v674;
}
function module_fn_38(p_t, p_value) {
let v677 = rt_hasKey(p_t, "wasm");
if (v677) {
if (!rt_eq(p_value, "")) {
let v680 = rt_concat("20", p_value);
module_fn_156(p_t, v680);
}
module_fn_156(p_t, "0f");
return;
}
let v681 = rt_hasKey(p_t, "arm");
let v682 = (!v681);
if (v682) {
let v683 = rt_hasKey(p_t, "freestanding");
v682 = v683; }
let v684 = v682;
if (v684) {
let v685 = rt_lookup(p_t, "suspends");
v684 = rt_eq(v685, ""); }
if (v684) {
module_fn_85(p_t, "488b4500498907");
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_85(p_t, "415e415d415c5bc9c3");
return;
}
let v688 = rt_hasKey(p_t, "raw");
if (v688) {
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_14(p_t, "leave", "c9c3");
return;
}
let v691 = rt_lookup(p_t, "suspends");
if (!rt_eq(v691, "")) {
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
let v698 = rt_hasKey(p_t, "wasm");
if (v698) {
module_fn_158(p_t);
return;
}
let v700 = rt_lookup(p_t, "frame64");
let v701 = v700;
let v702 = rt_lookup(p_t, "slots64");
let v703 = v702;
let v704 = rt_concat(v701, "_args");
let v705 = rt_hasKey(p_t, v704);
if (v705) {
let v707 = rt_concat(v701, "_args");
let v708 = rt_lookup(p_t, v707);
let v709 = rt_number(v708);
let v710 = v709;
let v711 = rt_concat(v701, "_clear");
let v712 = rt_bytes(v703);
let v713 = rt_add(v712, 2n);
let v714 = rt_div(v713, 2n);
let v715 = rt_mul(v714, 2n);
let v716 = rt_sub(v715, 1n);
let v717 = rt_sub(v716, v710);
let v718 = rt_digits(v717);
module_fn_86(p_t, v711, v718);
}
let v719 = g_cat(".set ", v701, "_size,");
let v720 = rt_bytes(v703);
let v721 = rt_add(v720, 2n);
let v722 = rt_div(v721, 2n);
let v723 = rt_mul(v722, 16n);
let v724 = rt_digits(v723);
let v725 = g_cat(v719, v724, "");
module_fn_13(p_t, v725);
let v726 = module_fn_12(p_t);
if (v726) {
let v728 = rt_concat(v701, "_size");
let v729 = rt_bytes(v703);
let v730 = rt_add(v729, 2n);
let v731 = rt_div(v730, 2n);
let v732 = rt_mul(v731, 16n);
let v733 = rt_digits(v732);
module_fn_86(p_t, v728, v733);
}
let v734 = rt_hasKey(p_t, "raw");
if (v734) {
return;
}
let v736 = rt_concat(v701, "_map");
let v737 = g_cat("\"", v703, "\"");
module_fn_17(p_t, v736, v737);
}
function module_fn_40(p_t, p_values, p_record) {
let v740 = 0n;
let v741 = 0n;
let v742 = 0n;
while (true) {
let v743 = rt_bytes(p_values);
let v744 = (v740<=v743);
if (v744) {
v744 = !rt_eq(p_values, ""); }
if (!(v744)) break;
let v746 = rt_bytes(p_values);
let v747 = (v740==v746);
if (!v747) {
let v748 = rt_byteAt(p_values, v740);
v747 = (v748==44n); }
if (v747) {
let v750 = rt_cut(p_values, v741, v740);
let v751 = v750;
if (p_record) {
module_fn_21(p_t, v751, "%rcx", true);
let v753 = rt_hasKey(p_t, "arm");
if (v753) {
let v755 = rt_add(v742, 1n);
let v756 = rt_mul(v755, 1024n);
let v757 = rt_add(4177527075n, v756);
module_fn_53(p_t, v757);
}
else {
let v758 = module_fn_12(p_t);
if (v758) {
let v760 = rt_mul(v742, 8n);
let v761 = rt_add(8n, v760);
let v762 = module_fn_82(v761, 4n);
let v763 = rt_concat("488988", v762);
module_fn_85(p_t, v763);
}
}
let v764 = rt_mul(v742, 8n);
let v765 = rt_add(8n, v764);
let v766 = rt_digits(v765);
let v767 = g_cat("movq %rcx,", v766, "(%rax)");
module_fn_13(p_t, v767);
}
else {
let v769 = module_fn_26(p_t, v742);
module_fn_21(p_t, v751, v769, true);
}
let v770 = rt_add(v742, 1n);
v742 = v770;
let v771 = rt_add(v740, 1n);
v740 = v771;
let v772 = rt_add(v740, 1n);
v741 = v772;
}
let v773 = rt_add(v740, 1n);
v740 = v773;
}
}
function module_fn_41(p_t, p_k, p_symbol, p_values) {
let v776 = rt_hasKey(p_t, "wasm");
if (v776) {
let v778 = module_fn_163(p_t, p_k, p_symbol, p_values);
return v778;
}
let v779 = rt_hasKey(p_t, "arm");
if (v779) {
module_fn_40(p_t, p_values, false);
module_fn_15(p_t, "call ", p_symbol);
let v781 = module_fn_28(p_t, p_k);
return v781;
}
let v782 = rt_hasKey(p_t, "freestanding");
let v783 = v782;
if (!v783) {
let v784 = rt_hasKey(p_t, "raw");
v783 = v784; }
let v785 = v783;
if (v785) {
let v786 = rt_eq(p_symbol, "gran_add");
if (!v786) {
v786 = rt_eq(p_symbol, "gran_sub"); }
let v787 = v786;
if (!v787) {
v787 = rt_eq(p_symbol, "gran_mul"); }
v785 = v787; }
if (v785) {
let v789 = module_fn_80(p_values, 0n, 44n);
let v790 = v789;
let v791 = rt_cut(p_values, 0n, v790);
let v792 = v791;
let v793 = rt_add(v790, 2n);
let v794 = rt_bytes(p_values);
let v795 = rt_cut(p_values, v793, v794);
let v796 = v795;
let v797 = "03";
if (rt_eq(p_symbol, "gran_sub")) {
v797 = "2b";
}
if (rt_eq(p_symbol, "gran_mul")) {
v797 = "0faf";
}
let v800 = !rt_eq(p_symbol, "gran_sub");
if (v800) {
let v801 = rt_lookup(p_t, "raxSlot");
v800 = rt_eq(v801, v796); }
let v802 = v800;
if (v802) {
let v803 = rt_lookup(p_t, "raxEnd");
let v804 = rt_lookup(p_t, "pc64");
v802 = rt_eq(v803, v804); }
if (v802) {
module_fn_20(p_t, v792, v797);
}
else {
module_fn_21(p_t, v792, "%rax", true);
module_fn_20(p_t, v796, v797);
}
module_fn_88(p_t, "0f80", "trapOverflow", true);
let v807 = module_fn_28(p_t, p_k);
return v807;
}
let v808 = rt_lookup(p_t, "lengthSource");
if (!rt_eq(v808, "")) {
let v810 = rt_lookup(p_t, "lengthSource");
let v811 = v810;
let v812 = rt_lookup(p_t, "lengthSlot");
let v813 = v812;
let v814 = rt_eq(p_symbol, "gran_bytes");
if (v814) {
v814 = rt_eq(p_values, v811); }
if (v814) {
let v816 = g_Expr("Int", v813);
return v816;
}
let v817 = rt_eq(p_symbol, "gran_byteAt");
if (v817) {
let v818 = module_fn_80(p_values, 0n, 44n);
let v819 = rt_cut(p_values, 0n, v818);
v817 = rt_eq(v819, v811); }
if (v817) {
module_fn_40(p_t, p_values, false);
let v821 = module_fn_84(v813);
let v822 = rt_concat("483bb5", v821);
module_fn_85(p_t, v822);
module_fn_85(p_t, "48c7c0ffffffff73040fb60437");
let v823 = module_fn_28(p_t, p_k);
return v823;
}
}
module_fn_40(p_t, p_values, false);
let v824 = rt_hasKey(p_t, "freestanding");
let v825 = v824;
if (!v825) {
let v826 = rt_hasKey(p_t, "raw");
v825 = v826; }
if (v825) {
let v828 = rt_eq(p_symbol, "gran_bytes");
if (!v828) {
v828 = rt_eq(p_symbol, "gran_byteAt"); }
if (v828) {
let v830 = module_fn_22(p_t);
let v831 = v830;
let v832 = module_fn_22(p_t);
let v833 = v832;
module_fn_85(p_t, "498d87001000004839c7");
module_fn_88(p_t, "0f82", v831, true);
module_fn_85(p_t, "493b7f08");
module_fn_88(p_t, "0f83", v831, true);
module_fn_85(p_t, "488b47f8");
if (rt_eq(p_symbol, "gran_byteAt")) {
module_fn_85(p_t, "4839c648c7c0ffffffff73040fb60437");
}
module_fn_88(p_t, "e9", v833, true);
module_fn_23(p_t, v831);
module_fn_15(p_t, "call ", p_symbol);
module_fn_23(p_t, v833);
let v835 = module_fn_28(p_t, p_k);
return v835;
}
if (rt_eq(p_symbol, "gran_len")) {
module_fn_85(p_t, "488b4708");
let v837 = module_fn_28(p_t, p_k);
return v837;
}
}
let v838 = rt_hasKey(p_t, "raw");
if (v838) {
if (rt_eq(p_symbol, "g_store")) {
module_fn_85(p_t, "488937");
let v841 = module_fn_28(p_t, p_k);
return v841;
}
if (rt_eq(p_symbol, "g_storeByte")) {
module_fn_85(p_t, "408837");
let v843 = module_fn_28(p_t, p_k);
return v843;
}
if (rt_eq(p_symbol, "g_state")) {
module_fn_85(p_t, "4c89f8");
let v845 = module_fn_28(p_t, p_k);
return v845;
}
if (rt_eq(p_symbol, "g_load")) {
module_fn_85(p_t, "488b07");
let v847 = module_fn_28(p_t, p_k);
return v847;
}
if (rt_eq(p_symbol, "g_octet")) {
module_fn_85(p_t, "0fb607");
let v849 = module_fn_28(p_t, p_k);
return v849;
}
}
module_fn_15(p_t, "call ", p_symbol);
let v850 = rt_eq(p_k, "Bool");
if (!v850) {
v850 = rt_eq(p_k, "Byte"); }
if (v850) {
module_fn_14(p_t, "movzbq %al,%rax", "480fb6c0");
}
let v852 = module_fn_28(p_t, p_k);
return v852;
}
function module_fn_42(p_t, p_name, p_values) {
let v855 = rt_hasKey(p_t, "wasm");
if (v855) {
let v857 = module_fn_45(p_t, p_values, p_name, "Int");
return v857;
}
let v858 = g_key("params", p_name);
let v859 = rt_lookup(p_t, v858);
let v860 = v859;
let v861 = "";
let v862 = 0n;
let v863 = 0n;
while (true) {
let v864 = rt_bytes(v860);
if (!((v863<v864))) break;
let v866 = rt_byteAt(v860, v863);
if ((v866==58n)) {
let v868 = rt_cut(v860, v862, v863);
let v869 = module_fn_24(p_t, v868);
let v870 = rt_concat(v861, v869);
v861 = v870;
let v871 = rt_add(v863, 1n);
v862 = v871;
}
let v872 = rt_add(v863, 1n);
v863 = v872;
}
let v873 = module_fn_22(p_t);
let v874 = v873;
let v875 = g_cat("\"", v861, "\"");
module_fn_17(p_t, v874, v875);
module_fn_16(p_t, v874, "%rdi");
module_fn_15(p_t, "call ", "gran_record");
module_fn_40(p_t, p_values, true);
let v876 = module_fn_28(p_t, p_name);
return v876;
}
function module_fn_43(p_t, p_v, p_id, p_k) {
let v879 = rt_hasKey(p_t, "wasm");
if (v879) {
let v881 = rt_concat("disp:", p_id);
let v882 = rt_lookup(p_t, v881);
let v883 = rt_number(v882);
let v884 = rt_div(v883, 8n);
let v885 = rt_sub(v884, 1n);
let v886 = rt_digits(v885);
let v887 = module_fn_29(p_t, "Int", v886);
let v888 = v887;
let v889 = g_cat(p_v.m_code, ", ", v888.m_code);
let v890 = module_fn_41(p_t, p_k, "gran_index", v889);
return v890;
}
module_fn_21(p_t, p_v.m_code, "%rax", true);
let v891 = rt_hasKey(p_t, "arm");
if (v891) {
let v893 = rt_concat("disp:", p_id);
let v894 = rt_lookup(p_t, v893);
let v895 = rt_number(v894);
let v896 = rt_mul(v895, 128n);
let v897 = rt_add(4181721385n, v896);
module_fn_53(p_t, v897);
}
else {
let v898 = module_fn_12(p_t);
if (v898) {
let v900 = rt_concat("disp:", p_id);
let v901 = rt_lookup(p_t, v900);
let v902 = rt_number(v901);
let v903 = module_fn_82(v902, 4n);
let v904 = rt_concat("488b80", v903);
module_fn_85(p_t, v904);
}
}
let v905 = rt_concat("disp:", p_id);
let v906 = rt_lookup(p_t, v905);
let v907 = g_cat("movq ", v906, "(%rax),%rax");
module_fn_13(p_t, v907);
let v908 = module_fn_28(p_t, p_k);
return v908;
}
function module_fn_44(p_t, p_op, p_a, p_b) {
let v911 = rt_hasKey(p_t, "wasm");
if (v911) {
let v913 = module_fn_164(p_t, p_op, p_a, p_b);
return v913;
}
let v914 = "e";
if (rt_eq(p_a.m_kind, "Str")) {
let v916 = g_cat(p_a.m_code, ", ", p_b.m_code);
module_fn_40(p_t, v916, false);
module_fn_15(p_t, "call ", "gran_eq");
module_fn_14(p_t, "testb %al,%al", "84c0");
v914 = "ne";
if (rt_eq(p_op, "!=")) {
v914 = "e";
}
}
else {
let v919 = rt_eq(p_a.m_kind, "Int");
module_fn_21(p_t, p_a.m_code, "%rax", true);
let v920 = rt_hasKey(p_t, "arm");
if (v920) {
module_fn_21(p_t, p_b.m_code, "%rsi", true);
module_fn_85(p_t, "3f0101eb");
}
else {
let v922 = module_fn_12(p_t);
if (v922) {
module_fn_20(p_t, p_b.m_code, "3b");
}
}
let v924 = g_cat("cmpq ", p_b.m_code, ",%rax");
module_fn_13(p_t, v924);
if (rt_eq(p_op, "!=")) {
v914 = "ne";
}
if (rt_eq(p_op, "<")) {
v914 = "b";
if (v919) {
v914 = "l";
}
}
if (rt_eq(p_op, "<=")) {
v914 = "be";
if (v919) {
v914 = "le";
}
}
if (rt_eq(p_op, ">")) {
v914 = "a";
if (v919) {
v914 = "g";
}
}
if (rt_eq(p_op, ">=")) {
v914 = "ae";
if (v919) {
v914 = "ge";
}
}
}
let v934 = rt_hasKey(p_t, "arm");
if (v934) {
module_fn_59(p_t, v914);
let v936 = module_fn_28(p_t, "Bool");
return v936;
}
let v937 = module_fn_12(p_t);
if (v937) {
let v939 = "94";
if (rt_eq(v914, "ne")) {
v939 = "95";
}
if (rt_eq(v914, "b")) {
v939 = "92";
}
if (rt_eq(v914, "be")) {
v939 = "96";
}
if (rt_eq(v914, "a")) {
v939 = "97";
}
if (rt_eq(v914, "ae")) {
v939 = "93";
}
if (rt_eq(v914, "l")) {
v939 = "9c";
}
if (rt_eq(v914, "le")) {
v939 = "9e";
}
if (rt_eq(v914, "g")) {
v939 = "9f";
}
if (rt_eq(v914, "ge")) {
v939 = "9d";
}
let v949 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsStart", v949);
let v950 = g_cat("0f", v939, "c0480fb6c0");
module_fn_85(p_t, v950);
let v951 = module_fn_28(p_t, "Bool");
let v952 = v951;
let v953 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsEnd", v953);
let v954 = rt_byteAt(v939, 1n);
let v955 = module_fn_80("0123456789abcdef", 0n, v954);
let v956 = v955;
let v957 = rt_add(128n, v956);
let v958 = rt_add(v957, 1n);
let v959 = rt_rem(v956, 2n);
let v960 = rt_mul(2n, v959);
let v961 = rt_sub(v958, v960);
let v962 = module_fn_81(v961);
rt_put(p_t, "flagsFalse", v962);
return v952;
}
let v963 = g_cat("set", v914, " %al\nmovzbq %al,%rax");
module_fn_13(p_t, v963);
let v964 = module_fn_28(p_t, "Bool");
return v964;
}
function module_fn_45(p_t, p_items, p_k, p_element) {
let v967 = module_fn_24(p_t, p_element);
let v968 = rt_byteAt(v967, 0n);
let v969 = rt_digits(v968);
let v970 = module_fn_29(p_t, "Int", v969);
let v971 = v970;
let v972 = module_fn_41(p_t, p_k, "gran_empty", v971.m_code);
let v973 = v972;
let v974 = 0n;
let v975 = 0n;
while (true) {
let v976 = rt_bytes(p_items);
let v977 = (v975<=v976);
if (v977) {
v977 = !rt_eq(p_items, ""); }
if (!(v977)) break;
let v979 = rt_bytes(p_items);
let v980 = (v975==v979);
if (!v980) {
let v981 = rt_byteAt(p_items, v975);
v980 = (v981==44n); }
if (v980) {
let v983 = rt_cut(p_items, v974, v975);
let v984 = g_cat(v973.m_code, ", ", v983);
let v985 = module_fn_41(p_t, p_k, "gran_append", v984);
v973 = v985;
let v986 = rt_add(v975, 1n);
v975 = v986;
let v987 = rt_add(v975, 1n);
v974 = v987;
}
let v988 = rt_add(v975, 1n);
v975 = v988;
}
return v973;
}
function module_fn_46(p_t, p_k, p_inner, p_v, p_ok) {
let v991 = rt_hasKey(p_t, "wasm");
if (v991) {
g_error(p_t, "wasm does not support wrapped values");
}
let v993 = module_fn_24(p_t, p_inner);
let v994 = rt_byteAt(v993, 0n);
let v995 = rt_digits(v994);
let v996 = module_fn_29(p_t, "Int", v995);
let v997 = v996;
let v998 = "0";
if (p_ok) {
v998 = "1";
}
let v1000 = module_fn_29(p_t, "Bool", v998);
let v1001 = v1000;
let v1002 = g_cat(v997.m_code, ", ", v1001.m_code);
let v1003 = g_cat(p_v, ", ", v1002);
let v1004 = module_fn_41(p_t, p_k, "gran_wrap", v1003);
return v1004;
}
function module_fn_47(p_t, p_value, p_present, p_skip) {
let v1007 = module_fn_41(p_t, "Bool", "gran_present", p_value.m_code);
let v1008 = v1007;
let v1009 = "jne ";
if (p_present) {
v1009 = "je ";
}
module_fn_32(p_t, v1008.m_code, v1009, p_skip);
}
function module_fn_48(p_t, p_op, p_a, p_b) {
let v1013 = rt_hasKey(p_t, "wasm");
if (v1013) {
g_error(p_t, "wasm does not support floats");
}
let v1015 = g_cat("\"", p_op, "\"");
let v1016 = module_fn_29(p_t, "Str", v1015);
let v1017 = v1016;
let v1018 = "0";
if (rt_eq(p_a.m_kind, "F32")) {
v1018 = "1";
}
let v1020 = module_fn_29(p_t, "Bool", v1018);
let v1021 = v1020;
let v1022 = p_a.m_kind;
let v1023 = g_precedence(p_op);
if ((v1023<=4n)) {
v1022 = "Bool";
}
let v1025 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1026 = g_cat(v1017.m_code, ", ", v1021.m_code);
let v1027 = g_cat(v1025, ", ", v1026);
let v1028 = v1027;
let v1029 = module_fn_41(p_t, v1022, "gran_floatOp", v1028);
return v1029;
}
function module_fn_49(p_t, p_scope) {
let v1032 = rt_hasKey(p_t, "wasm");
if (v1032) {
g_error(p_t, "wasm does not support closures");
}
rt_put(p_t, "captures", "");
rt_put(p_t, "captureCount", "0");
let v1034 = rt_lookup(p_t, "frame64");
rt_put(p_t, "outerFrame", v1034);
let v1035 = rt_lookup(p_t, "slots64");
rt_put(p_t, "outerSlots", v1035);
let v1036 = rt_concat(".Lclosure", p_scope);
let v1037 = v1036;
let v1038 = g_key("symbol", v1037);
rt_put(p_t, v1038, v1037);
let v1039 = rt_concat(v1037, "_end");
module_fn_15(p_t, "jmp ", v1039);
module_fn_33(p_t, v1037);
let v1040 = module_fn_25(p_t, "Int");
let v1041 = v1040;
let v1042 = module_fn_25(p_t, "Ints");
let v1043 = v1042;
module_fn_21(p_t, v1041, "%rdi", false);
module_fn_21(p_t, v1043, "%rsi", false);
}
function module_fn_50(p_t, p_scope, p_result, p_captures) {
module_fn_21(p_t, p_result, "%rax", true);
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_39(p_t);
let v1046 = rt_lookup(p_t, "outerFrame");
rt_put(p_t, "frame64", v1046);
let v1047 = rt_lookup(p_t, "outerSlots");
rt_put(p_t, "slots64", v1047);
let v1048 = rt_concat(".Lclosure", p_scope);
let v1049 = v1048;
let v1050 = rt_concat(v1049, "_end");
module_fn_23(p_t, v1050);
let v1051 = module_fn_45(p_t, p_captures, "Ints", "Int");
let v1052 = v1051;
module_fn_16(p_t, v1049, "%rax");
let v1053 = module_fn_28(p_t, "Int");
let v1054 = v1053;
let v1055 = g_cat(v1054.m_code, ", ", v1052.m_code);
let v1056 = module_fn_41(p_t, "IntFn", "gran_closure", v1055);
return v1056;
}
function module_fn_51(p_t, p_raw) {
let v1059 = rt_hasKey(p_t, "wasm");
if (v1059) {
g_error(p_t, "wasm does not support interpolation");
}
let v1061 = module_fn_29(p_t, "Str", "\"\"");
let v1062 = v1061;
let v1063 = 1n;
let v1064 = 1n;
while (true) {
let v1065 = rt_bytes(p_raw);
if (!((v1063<v1065))) break;
let v1067 = rt_byteAt(p_raw, v1063);
let v1068 = (v1067==123n);
if (!v1068) {
let v1069 = rt_bytes(p_raw);
let v1070 = rt_sub(v1069, 1n);
v1068 = (v1063==v1070); }
if (v1068) {
let v1072 = rt_cut(p_raw, v1064, v1063);
let v1073 = g_cat("\"", v1072, "\"");
let v1074 = module_fn_29(p_t, "Str", v1073);
let v1075 = v1074;
let v1076 = g_cat(v1062.m_code, ", ", v1075.m_code);
let v1077 = module_fn_41(p_t, "Str", "gran_concat", v1076);
v1062 = v1077;
let v1078 = rt_bytes(p_raw);
let v1079 = rt_sub(v1078, 1n);
if ((v1063==v1079)) {
return v1062;
}
let v1081 = rt_add(v1063, 1n);
v1063 = v1081;
v1064 = v1063;
while (true) {
let v1082 = rt_bytes(p_raw);
let v1083 = rt_sub(v1082, 1n);
let v1084 = (v1063<v1083);
if (v1084) {
let v1085 = rt_byteAt(p_raw, v1063);
v1084 = (v1085!=125n); }
if (!(v1084)) break;
let v1087 = rt_add(v1063, 1n);
v1063 = v1087;
}
let v1088 = rt_bytes(p_raw);
let v1089 = rt_sub(v1088, 1n);
if ((v1063==v1089)) {
g_error(p_t, "unclosed interpolation");
}
let v1091 = rt_cut(p_raw, v1064, v1063);
let v1092 = rt_lookup(p_t, "pos");
let v1093 = g_variable(p_t, v1091, v1092);
let v1094 = v1093;
if (rt_eq(v1094.m_kind, "Int")) {
let v1096 = module_fn_41(p_t, "Str", "gran_digits", v1094.m_code);
v1094 = v1096;
}
else {
if (rt_eq(v1094.m_kind, "Bool")) {
let v1098 = module_fn_41(p_t, "Str", "gran_boolText", v1094.m_code);
v1094 = v1098;
}
else {
g_same(p_t, "Str", v1094.m_kind);
}
}
let v1100 = g_cat(v1062.m_code, ", ", v1094.m_code);
let v1101 = module_fn_41(p_t, "Str", "gran_concat", v1100);
v1062 = v1101;
let v1102 = rt_add(v1063, 1n);
v1064 = v1102;
}
let v1103 = rt_add(v1063, 1n);
v1063 = v1103;
}
return v1062;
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
let v1115 = module_fn_82(p_n, 4n);
module_fn_85(p_t, v1115);
}
function module_fn_54(p_t, p_r, p_n) {
let v1118 = rt_add(3531603968n, p_r);
let v1119 = rt_rem(p_n, 65536n);
let v1120 = rt_mul(v1119, 32n);
let v1121 = rt_add(v1118, v1120);
module_fn_53(p_t, v1121);
if ((p_n>=65536n)) {
let v1123 = rt_add(4070572032n, p_r);
let v1124 = rt_div(p_n, 65536n);
let v1125 = rt_mul(v1124, 32n);
let v1126 = rt_add(v1123, v1125);
module_fn_53(p_t, v1126);
}
}
function module_fn_55(p_t, p_v, p_r, p_load) {
let v1129 = module_fn_52(p_r);
let v1130 = v1129;
let v1131 = rt_byteAt(p_v, 0n);
if ((v1131==35n)) {
let v1133 = rt_bytes(p_v);
let v1134 = rt_cut(p_v, 9n, v1133);
let v1135 = rt_number(v1134);
module_fn_54(p_t, v1130, v1135);
return;
}
let v1136 = rt_bytes(p_v);
let v1137 = rt_sub(v1136, 6n);
let v1138 = rt_cut(p_v, 1n, v1137);
let v1139 = rt_number(v1138);
let v1140 = v1139;
let v1141 = 4160749568n;
if (p_load) {
v1141 = 4164943872n;
}
if ((v1140<=256n)) {
let v1144 = rt_sub(512n, v1140);
let v1145 = rt_mul(v1144, 4096n);
let v1146 = rt_add(v1141, v1145);
let v1147 = rt_mul(29n, 32n);
let v1148 = rt_add(v1146, v1147);
let v1149 = rt_add(v1148, v1130);
module_fn_53(p_t, v1149);
return;
}
module_fn_54(p_t, 10n, v1140);
module_fn_85(p_t, "aa030acb");
let v1150 = rt_add(v1141, 320n);
let v1151 = rt_add(v1150, v1130);
module_fn_53(p_t, v1151);
}
function module_fn_56(p_t, p_op, p_name) {
if (rt_eq(p_op, "je ")) {
module_fn_85(p_t, "41000054");
}
if (rt_eq(p_op, "jne ")) {
module_fn_85(p_t, "40000054");
}
let v1156 = "b";
if (rt_eq(p_op, "call ")) {
v1156 = "bl";
}
module_fn_88(p_t, "", p_name, false);
let v1158 = rt_lookup(p_t, "fixups");
let v1159 = rt_number(v1158);
let v1160 = rt_sub(v1159, 1n);
let v1161 = rt_digits(v1160);
let v1162 = g_key("armFix", v1161);
rt_put(p_t, v1162, v1156);
}
function module_fn_57(p_t, p_name, p_r) {
module_fn_85(p_t, "aa0000106b000098");
let v1165 = rt_add(2332754240n, p_r);
module_fn_53(p_t, v1165);
module_fn_85(p_t, "02000014");
module_fn_88(p_t, "", p_name, true);
}
function module_fn_58(p_t, p_id) {
module_fn_85(p_t, "fd7bbfa9fd0300914a00001802000014");
let v1168 = rt_concat(p_id, "_size");
module_fn_88(p_t, "", v1168, false);
module_fn_85(p_t, "5f0540f1a3000054ff0740d1ff0300f94a0540d1fbffff17ff632acb");
}
function module_fn_59(p_t, p_cc) {
let v1171 = 1n;
if (rt_eq(p_cc, "ne")) {
v1171 = 0n;
}
if (rt_eq(p_cc, "b")) {
v1171 = 2n;
}
if (rt_eq(p_cc, "be")) {
v1171 = 8n;
}
if (rt_eq(p_cc, "a")) {
v1171 = 9n;
}
if (rt_eq(p_cc, "ae")) {
v1171 = 3n;
}
if (rt_eq(p_cc, "l")) {
v1171 = 10n;
}
if (rt_eq(p_cc, "le")) {
v1171 = 12n;
}
if (rt_eq(p_cc, "g")) {
v1171 = 13n;
}
if (rt_eq(p_cc, "ge")) {
v1171 = 11n;
}
let v1181 = rt_mul(v1171, 4096n);
let v1182 = rt_add(2594113513n, v1181);
module_fn_53(p_t, v1182);
}
function module_fn_60(p_t) {
module_fn_114(p_t, "ptr", 1n, "e90300aac0035fd6");
module_fn_114(p_t, "state", 0n, "e9031caac0035fd6");
module_fn_114(p_t, "load", 1n, "090040f9c0035fd6");
module_fn_114(p_t, "asciiMask", 1n, "090080d2c0035fd6");
module_fn_114(p_t, "octet", 1n, "09004039c0035fd6");
module_fn_114(p_t, "store", 2n, "010000f9c0035fd6");
module_fn_114(p_t, "storeByte", 2n, "01000039c0035fd6");
module_fn_114(p_t, "clear", 2n, "810000b41f140038210400f1c1ffff54c0035fd6");
module_fn_114(p_t, "copy", 3n, "a20000b42a1440380a140038420400f1a1ffff54c0035fd6");
module_fn_114(p_t, "unsignedDiv", 2n, "0908c19ac0035fd6");
module_fn_114(p_t, "unsignedMod", 2n, "0908c19a2981019bc0035fd6");
module_fn_114(p_t, "xorByte", 2n, "090001cac0035fd6");
module_fn_114(p_t, "hashStep", 2n, "0914000b2901010bc0035fd6");
module_fn_114(p_t, "flip", 1n, "090041d2c0035fd6");
module_fn_114(p_t, "narrow", 1n, "0000679e0040621e00c0221e0900669ec0035fd6");
module_fn_113(p_t, "asFloat", "0000629e0900669ec0035fd6");
module_fn_114(p_t, "step", 2n, "ea0300aae00301aa40011fd6c0035fd6");
module_fn_114(p_t, "applyFn", 2n, "ea0300aae00301aa410940f94a0540f940011fd6c0035fd6");
module_fn_113(p_t, "magnitude", "1f0000f109a480dac0035fd6");
module_fn_114(p_t, "wordAnd", 2n, "0900018ac0035fd6");
module_fn_114(p_t, "wordOr", 2n, "090001aac0035fd6");
module_fn_114(p_t, "wordAdd", 2n, "0900018bc0035fd6");
module_fn_114(p_t, "wordSub", 2n, "090001cbc0035fd6");
module_fn_114(p_t, "wordMul", 2n, "097c019bc0035fd6");
module_fn_114(p_t, "shiftR", 2n, "0924c19ac0035fd6");
module_fn_114(p_t, "shiftL", 2n, "0920c19ac0035fd6");
module_fn_114(p_t, "ror32", 2n, "092cc11ac0035fd6");
module_fn_114(p_t, "ror64", 2n, "092cc19ac0035fd6");
module_fn_114(p_t, "swap64", 1n, "090cc0dac0035fd6");
module_fn_114(p_t, "swap32", 1n, "0908c05ac0035fd6");
module_fn_114(p_t, "get32", 1n, "090040b9c0035fd6");
module_fn_114(p_t, "put32", 2n, "010000b9c0035fd6");
module_fn_113(p_t, "not", "090040d2c0035fd6");
module_fn_113(p_t, "apply", "ea0300aae00301aa410940f94a0540f940011fd6c0035fd6");
module_fn_113(p_t, "fneg", "090041d2c0035fd6");
module_fn_114(p_t, "fpPlus", 2n, "0000679e2100679e0028611e0900669ec0035fd6");
module_fn_114(p_t, "fpMinus", 2n, "0000679e2100679e0038611e0900669ec0035fd6");
module_fn_114(p_t, "fpTimes", 2n, "0000679e2100679e0008611e0900669ec0035fd6");
module_fn_114(p_t, "fpDivide", 2n, "0000679e2100679e0018611e0900669ec0035fd6");
module_fn_114(p_t, "fpEqual", 2n, "0000679e2100679e0020611ee9179f9ac0035fd6");
module_fn_114(p_t, "fpAbove", 2n, "0000679e2100679e0020611ee9d79f9ac0035fd6");
module_fn_113(p_t, "add", "090001ab47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "sub", "090001eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "mul", "097c019b0a7c419b5ffd89eb40000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "neg", "e90300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "3f0400b181000054ea0300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "090cc19ac0035fd6");
module_fn_113(p_t, "rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "3f0400b181000054ea0300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_85(p_t, "090cc19a2981019bc0035fd6");
module_fn_113(p_t, "UInt_add", "090001ab43000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "UInt_sub", "090001eb42000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "UInt_mul", "097c019b0a7cc19b5f0100f140000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "UInt_div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19ac0035fd6");
module_fn_113(p_t, "UInt_rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19a2981019bc0035fd6");
module_fn_113(p_t, "Byte_add", "090001ab3ffd03f149000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "Byte_sub", "090001eb42000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "Byte_mul", "097c019b0a7cc19b5f0100f13ffd03f149000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_85(p_t, "c0035fd6");
module_fn_113(p_t, "Byte_div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19ac0035fd6");
module_fn_113(p_t, "Byte_rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_85(p_t, "0908c19a2981019bc0035fd6");
}
function module_fn_61(p_t, p_name, p_count) {
if (rt_eq(p_name, "sysMap")) {
module_fn_114(p_t, p_name, p_count, "c81b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAdvise")) {
module_fn_114(p_t, p_name, p_count, "281d80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysUnmap")) {
module_fn_114(p_t, p_name, p_count, "e81a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysExit")) {
module_fn_114(p_t, p_name, p_count, "a80b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRead")) {
module_fn_114(p_t, p_name, p_count, "e80780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysWrite")) {
module_fn_114(p_t, p_name, p_count, "080880d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysOpen")) {
module_fn_114(p_t, p_name, p_count, "e30302aae20301aae10300aa600c8092080780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysClose")) {
module_fn_114(p_t, p_name, p_count, "280780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysReadlink")) {
module_fn_114(p_t, p_name, p_count, "e30302aae20301aae10300aa600c8092c80980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysUnlink")) {
module_fn_114(p_t, p_name, p_count, "020080d2e10300aa600c8092680480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysLstat")) {
module_fn_114(p_t, p_name, p_count, "032080d2e20301aae10300aa600c8092e80980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFstat")) {
module_fn_114(p_t, p_name, p_count, "080a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysMkdir")) {
module_fn_114(p_t, p_name, p_count, "e20301aae10300aa600c8092480480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysChdir")) {
module_fn_114(p_t, p_name, p_count, "280680d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRename")) {
module_fn_114(p_t, p_name, p_count, "e30301aa620c8092e10300aa600c8092c80480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPid")) {
module_fn_114(p_t, p_name, p_count, "881580d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysEntries")) {
module_fn_114(p_t, p_name, p_count, "a80780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSocket")) {
module_fn_114(p_t, p_name, p_count, "c81880d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysBind")) {
module_fn_114(p_t, p_name, p_count, "081980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAccept")) {
module_fn_114(p_t, p_name, p_count, "481980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAccept4")) {
module_fn_114(p_t, p_name, p_count, "481e80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysTime")) {
module_fn_114(p_t, p_name, p_count, "280e80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSleep")) {
module_fn_114(p_t, p_name, p_count, "a80c80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAlarm")) {
module_fn_114(p_t, p_name, p_count, "ff8300d1ff7f00a9e07f01a9000080d2e1030091020080d2e80c80d2010000d4e90300aaff830091c0035fd6");
return;
}
if (rt_eq(p_name, "sysRmdir")) {
module_fn_114(p_t, p_name, p_count, "024080d2e10300aa600c8092680480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFork")) {
module_fn_114(p_t, p_name, p_count, "200280d2010080d2020080d2030080d2040080d2881b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysExec")) {
module_fn_114(p_t, p_name, p_count, "a81b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysWait")) {
module_fn_114(p_t, p_name, p_count, "882080d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPipe")) {
module_fn_114(p_t, p_name, p_count, "680780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysDup")) {
module_fn_114(p_t, p_name, p_count, "020080d2080380d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysKill")) {
module_fn_114(p_t, p_name, p_count, "281080d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysListen")) {
module_fn_114(p_t, p_name, p_count, "281980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysConnect")) {
module_fn_114(p_t, p_name, p_count, "681980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysName")) {
module_fn_114(p_t, p_name, p_count, "881980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSend")) {
module_fn_114(p_t, p_name, p_count, "c81980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFlags")) {
module_fn_114(p_t, p_name, p_count, "280380d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysOption")) {
module_fn_114(p_t, p_name, p_count, "281a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRandom")) {
module_fn_114(p_t, p_name, p_count, "c82280d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPoll")) {
module_fn_114(p_t, p_name, p_count, "ff4300d1037d80d24408c39a8588039ba57c039ba57c039be41700a9e2030091030080d2040180d2280980d2010000d4e90300aaff430091c0035fd6");
return;
}
let v1226 = rt_concat("unknown Linux ARM64 syscall ", p_name);
rt_fail(v1226);
}
function module_fn_62(p_t, p_name, p_count, p_slot) {
module_fn_114(p_t, p_name, p_count, "fd7bbfa9060080d2070080d2");
module_fn_57(p_t, p_slot, 16n);
module_fn_85(p_t, "100240f900023fd6e90300aafd7bc1a8c0035fd6");
}
function module_fn_63(p_t, p_name, p_work) {
module_fn_114(p_t, p_name, 0n, "49000010c0035fd6fc7bbfa91c1440f9");
module_fn_56(p_t, "call ", p_work);
module_fn_85(p_t, "000080d2fc7bc1a8c0035fd6");
}
function module_fn_64(p_t, p_i) {
module_fn_114(p_t, "startProcess", 3n, "fd7bbfa9e10bbfa9010080d2020080d2030080d2240080d2050080d2060080d2070080d2");
let v1233 = rt_concat("iat", p_i);
module_fn_57(p_t, v1233, 16n);
module_fn_85(p_t, "100240f900023fd6e90300aaff430091fd7bc1a8c0035fd6");
}
function module_fn_65(p_t) {
module_fn_114(p_t, "macWord", 4n, "2a7c029b297cc29b4a0103ab29011f9a0b0040f94a010bab29011f9a0a0000f9c0035fd6");
module_fn_114(p_t, "adcWord", 4n, "7f0400f12a0002ba0a0000f9e9379f9ac0035fd6");
module_fn_114(p_t, "sbbWord", 4n, "ff0303eb2a0002fa0a0000f9e9279f9ac0035fd6");
module_fn_114(p_t, "cpuFlags", 0n, "090080d2c0035fd6");
module_fn_114(p_t, "aesAssist", 1n, "000020d4");
module_fn_114(p_t, "aesRound", 2n, "000020d4");
module_fn_114(p_t, "aesLast", 2n, "000020d4");
module_fn_114(p_t, "carryless", 3n, "000020d4");
}
function module_fn_66(p_n) {
let v1238 = module_fn_82(p_n, 4n);
return v1238;
}
function module_fn_67(p_n) {
let v1241 = module_fn_82(p_n, 8n);
return v1241;
}
function module_fn_68(p_n) {
let v1244 = rt_dictionary();
let v1245 = v1244;
let v1246 = module_fn_82(0n, 64n);
let v1247 = v1246;
let v1248 = p_n;
while (true) {
if (!((v1248>=64n))) break;
rt_pushText(v1245, v1247);
let v1250 = rt_sub(v1248, 64n);
v1248 = v1250;
}
let v1251 = module_fn_82(0n, v1248);
rt_pushText(v1245, v1251);
let v1252 = rt_finish(v1245);
return v1252;
}
function module_fn_69(p_n) {
let v1255 = module_fn_66(p_n);
let v1256 = v1255;
let v1257 = rt_cut(v1256, 6n, 8n);
let v1258 = rt_cut(v1256, 4n, 6n);
let v1259 = rt_cut(v1256, 2n, 4n);
let v1260 = g_cat(v1257, v1258, v1259);
let v1261 = rt_cut(v1256, 0n, 2n);
let v1262 = rt_concat(v1260, v1261);
return v1262;
}
function module_fn_70(p_n) {
let v1265 = rt_add(p_n, 16383n);
let v1266 = rt_div(v1265, 16384n);
let v1267 = rt_mul(v1266, 16384n);
return v1267;
}
function module_fn_71(p_s) {
let v1270 = module_fn_123(p_s);
let v1271 = module_fn_124(v1270, 16n);
return v1271;
}
function module_fn_72(p_name, p_addr, p_size, p_offset, p_file, p_prot) {
let v1274 = rt_dictionary();
let v1275 = v1274;
let v1276 = 0n;
if (rt_eq(p_name, "__TEXT")) {
v1276 = 1n;
}
let v1278 = module_fn_66(25n);
let v1279 = rt_mul(80n, v1276);
let v1280 = rt_add(72n, v1279);
let v1281 = module_fn_66(v1280);
let v1282 = module_fn_71(p_name);
let v1283 = g_cat(v1278, v1281, v1282);
rt_pushText(v1275, v1283);
let v1284 = module_fn_67(p_addr);
let v1285 = module_fn_67(p_size);
let v1286 = module_fn_67(p_offset);
let v1287 = g_cat(v1284, v1285, v1286);
rt_pushText(v1275, v1287);
let v1288 = module_fn_67(p_file);
let v1289 = module_fn_66(p_prot);
let v1290 = module_fn_66(p_prot);
let v1291 = g_cat(v1288, v1289, v1290);
rt_pushText(v1275, v1291);
let v1292 = module_fn_66(v1276);
let v1293 = module_fn_66(0n);
let v1294 = rt_concat(v1292, v1293);
rt_pushText(v1275, v1294);
if ((v1276==1n)) {
let v1296 = module_fn_71("__text");
let v1297 = module_fn_71(p_name);
let v1298 = rt_add(p_addr, 4096n);
let v1299 = module_fn_67(v1298);
let v1300 = g_cat(v1296, v1297, v1299);
rt_pushText(v1275, v1300);
let v1301 = rt_sub(p_size, 4096n);
let v1302 = module_fn_67(v1301);
let v1303 = module_fn_66(4096n);
let v1304 = module_fn_66(2n);
let v1305 = g_cat(v1302, v1303, v1304);
rt_pushText(v1275, v1305);
let v1306 = module_fn_67(0n);
let v1307 = module_fn_68(12n);
let v1308 = g_cat(v1306, "00040080", v1307);
rt_pushText(v1275, v1308);
}
let v1309 = rt_finish(v1275);
return v1309;
}
function module_fn_73(p_kind, p_path, p_lib) {
let v1312 = 12n;
if (p_lib) {
v1312 = 24n;
}
let v1314 = rt_bytes(p_path);
let v1315 = rt_add(v1312, v1314);
let v1316 = rt_add(v1315, 8n);
let v1317 = rt_div(v1316, 8n);
let v1318 = rt_mul(v1317, 8n);
let v1319 = v1318;
let v1320 = module_fn_66(p_kind);
let v1321 = module_fn_66(v1319);
let v1322 = module_fn_66(v1312);
let v1323 = g_cat(v1320, v1321, v1322);
let v1324 = v1323;
if (p_lib) {
let v1326 = module_fn_66(0n);
let v1327 = module_fn_66(65536n);
let v1328 = module_fn_66(65536n);
let v1329 = g_cat(v1326, v1327, v1328);
let v1330 = rt_concat(v1324, v1329);
v1324 = v1330;
}
let v1331 = module_fn_123(p_path);
let v1332 = rt_concat(v1324, v1331);
let v1333 = module_fn_124(v1332, v1319);
return v1333;
}
function module_fn_74(p_code, p_text) {
let v1336 = rt_bytes(p_code);
let v1337 = rt_div(v1336, 2n);
let v1338 = v1337;
let v1339 = rt_add(v1338, 4095n);
let v1340 = rt_div(v1339, 4096n);
let v1341 = v1340;
let v1342 = rt_mul(32n, v1341);
let v1343 = rt_add(96n, v1342);
let v1344 = v1343;
let v1345 = rt_dictionary();
let v1346 = v1345;
let v1347 = rt_add(20n, v1344);
let v1348 = module_fn_69(v1347);
let v1349 = g_cat("fade0cc0", v1348, "000000010000000000000014");
rt_pushText(v1346, v1349);
let v1350 = module_fn_69(v1344);
let v1351 = g_cat("fade0c02", v1350, "0002040000020002");
rt_pushText(v1346, v1351);
let v1352 = module_fn_69(96n);
let v1353 = module_fn_69(88n);
let v1354 = module_fn_69(0n);
let v1355 = g_cat(v1352, v1353, v1354);
rt_pushText(v1346, v1355);
let v1356 = module_fn_69(v1341);
let v1357 = module_fn_69(v1338);
let v1358 = g_cat(v1356, v1357, "2002000c");
rt_pushText(v1346, v1358);
let v1359 = module_fn_68(32n);
rt_pushText(v1346, v1359);
let v1360 = module_fn_69(0n);
let v1361 = module_fn_69(p_text);
let v1362 = module_fn_69(0n);
let v1363 = module_fn_69(1n);
let v1364 = rt_concat(v1362, v1363);
let v1365 = g_cat(v1360, v1361, v1364);
rt_pushText(v1346, v1365);
rt_pushText(v1346, "6772616e00000000");
let v1366 = 0n;
while (true) {
let v1367 = rt_bytes(p_code);
if (!((v1366<v1367))) break;
let v1369 = rt_add(v1366, 8192n);
let v1370 = v1369;
let v1371 = rt_bytes(p_code);
if ((v1370>v1371)) {
let v1373 = rt_bytes(p_code);
v1370 = v1373;
}
let v1374 = rt_cut(p_code, v1366, v1370);
let v1375 = rt_hostPageHash(v1374);
rt_pushText(v1346, v1375);
v1366 = v1370;
}
let v1376 = rt_finish(v1346);
let v1377 = rt_concat(p_code, v1376);
return v1377;
}
function module_fn_75(p_t, p_app) {
let v1380 = 4294967296n;
let v1381 = module_fn_112(p_t);
let v1382 = rt_add(4096n, v1381);
let v1383 = module_fn_70(v1382);
let v1384 = v1383;
let v1385 = rt_add(v1384, 16384n);
let v1386 = v1385;
let v1387 = rt_dictionary();
let v1388 = v1387;
rt_pushText(v1388, "11517200");
let v1389 = 0n;
while (true) {
let v1390 = rt_lookup(p_t, "machImports");
let v1391 = rt_number(v1390);
if (!((v1389<v1391))) break;
let v1393 = rt_digits(v1389);
let v1394 = g_key("mach", v1393);
let v1395 = rt_lookup(p_t, v1394);
let v1396 = v1395;
let v1397 = rt_lookup(p_t, "sqliteStart");
let v1398 = rt_digits(v1389);
if (rt_eq(v1397, v1398)) {
rt_pushText(v1388, "12");
}
let v1400 = module_fn_123(v1396);
let v1401 = g_cat("405f", v1400, "0090");
rt_pushText(v1388, v1401);
let v1402 = rt_digits(v1389);
let v1403 = rt_concat("import", v1402);
let v1404 = rt_sub(v1384, 4096n);
let v1405 = rt_mul(8n, v1389);
let v1406 = rt_add(v1404, v1405);
let v1407 = rt_digits(v1406);
module_fn_86(p_t, v1403, v1407);
let v1408 = rt_add(v1389, 1n);
v1389 = v1408;
}
rt_pushText(v1388, "00");
let v1409 = rt_finish(v1388);
let v1410 = v1409;
let v1411 = rt_bytes(v1410);
let v1412 = rt_div(v1411, 2n);
let v1413 = v1412;
let v1414 = rt_add(v1413, 16n);
let v1415 = rt_div(v1414, 16n);
let v1416 = rt_mul(v1415, 16n);
let v1417 = rt_add(v1386, v1416);
let v1418 = v1417;
let v1419 = rt_add(v1418, 4095n);
let v1420 = rt_div(v1419, 4096n);
let v1421 = rt_mul(32n, v1420);
let v1422 = rt_add(116n, v1421);
let v1423 = v1422;
let v1424 = rt_add(v1418, v1423);
let v1425 = rt_sub(v1424, v1386);
let v1426 = v1425;
let v1427 = rt_dictionary();
let v1428 = v1427;
let v1429 = module_fn_72("__PAGEZERO", 0n, v1380, 0n, 0n, 0n);
rt_pushText(v1428, v1429);
let v1430 = module_fn_72("__TEXT", v1380, v1384, 0n, v1384, 5n);
rt_pushText(v1428, v1430);
let v1431 = rt_add(v1380, v1384);
let v1432 = module_fn_72("__DATA", v1431, 16384n, v1384, 16384n, 3n);
rt_pushText(v1428, v1432);
let v1433 = rt_add(v1380, v1386);
let v1434 = module_fn_70(v1426);
let v1435 = module_fn_72("__LINKEDIT", v1433, v1434, v1386, v1426, 1n);
rt_pushText(v1428, v1435);
let v1436 = module_fn_67(0n);
let v1437 = module_fn_66(v1386);
let v1438 = module_fn_66(v1413);
let v1439 = module_fn_68(24n);
let v1440 = g_cat(v1437, v1438, v1439);
let v1441 = g_cat("2200008030000000", v1436, v1440);
rt_pushText(v1428, v1441);
let v1442 = rt_sub(v1418, 1n);
let v1443 = module_fn_66(v1442);
let v1444 = module_fn_66(0n);
let v1445 = rt_concat(v1443, v1444);
let v1446 = rt_sub(v1418, 1n);
let v1447 = module_fn_66(v1446);
let v1448 = module_fn_66(1n);
let v1449 = rt_concat(v1447, v1448);
let v1450 = g_cat("0200000018000000", v1445, v1449);
rt_pushText(v1428, v1450);
let v1451 = module_fn_68(72n);
let v1452 = rt_concat("0b00000050000000", v1451);
rt_pushText(v1428, v1452);
let v1453 = module_fn_73(14n, "/usr/lib/dyld", false);
rt_pushText(v1428, v1453);
let v1454 = module_fn_73(12n, "/usr/lib/libSystem.B.dylib", true);
rt_pushText(v1428, v1454);
let v1455 = 12n;
let v1456 = rt_hasKey(p_t, "sqliteStart");
if (v1456) {
let v1458 = module_fn_73(12n, "/usr/lib/libsqlite3.dylib", true);
rt_pushText(v1428, v1458);
let v1459 = rt_add(v1455, 1n);
v1455 = v1459;
}
rt_pushText(v1428, "32000000180000000100000000000b0000000b0000000000");
let v1460 = module_fn_67(4096n);
let v1461 = module_fn_67(16777216n);
let v1462 = g_cat("2800008018000000", v1460, v1461);
rt_pushText(v1428, v1462);
let v1463 = module_fn_66(29n);
let v1464 = module_fn_66(16n);
let v1465 = module_fn_66(v1418);
let v1466 = module_fn_66(v1423);
let v1467 = rt_concat(v1465, v1466);
let v1468 = g_cat(v1463, v1464, v1467);
rt_pushText(v1428, v1468);
let v1469 = "0700000103000000";
let v1470 = rt_hasKey(p_t, "arm");
if (v1470) {
v1469 = "0c00000100000000";
}
let v1472 = rt_dictionary();
let v1473 = v1472;
let v1474 = rt_finish(v1428);
let v1475 = v1474;
let v1476 = module_fn_66(2n);
let v1477 = module_fn_66(v1455);
let v1478 = rt_concat(v1476, v1477);
let v1479 = g_cat("cffaedfe", v1469, v1478);
rt_pushText(v1473, v1479);
let v1480 = rt_bytes(v1475);
let v1481 = rt_div(v1480, 2n);
let v1482 = module_fn_66(v1481);
let v1483 = g_cat(v1482, "8500200000000000", v1475);
rt_pushText(v1473, v1483);
let v1484 = rt_sub(4096n, 32n);
let v1485 = rt_bytes(v1475);
let v1486 = rt_div(v1485, 2n);
let v1487 = rt_sub(v1484, v1486);
let v1488 = module_fn_68(v1487);
rt_pushText(v1473, v1488);
module_fn_93(p_app, p_t, v1473);
module_fn_93(p_t, p_t, v1473);
let v1489 = rt_sub(v1386, 4096n);
let v1490 = module_fn_112(p_t);
let v1491 = rt_sub(v1489, v1490);
let v1492 = module_fn_68(v1491);
rt_pushText(v1473, v1492);
let v1493 = rt_sub(v1418, v1386);
let v1494 = rt_sub(v1493, v1413);
let v1495 = module_fn_68(v1494);
let v1496 = rt_concat(v1410, v1495);
rt_pushText(v1473, v1496);
let v1497 = rt_finish(v1473);
let v1498 = module_fn_74(v1497, v1384);
return v1498;
}
function module_fn_76(p_t, p_name, p_count, p_symbol, p_narrow) {
let v1501 = rt_lookup(p_t, "machImports");
let v1502 = v1501;
let v1503 = g_key("mach", v1502);
rt_put(p_t, v1503, p_symbol);
let v1504 = rt_number(v1502);
let v1505 = rt_add(v1504, 1n);
let v1506 = rt_digits(v1505);
rt_put(p_t, "machImports", v1506);
let v1507 = rt_concat("import", v1502);
let v1508 = v1507;
module_fn_114(p_t, p_name, p_count, "");
let v1509 = rt_hasKey(p_t, "arm");
if (v1509) {
module_fn_85(p_t, "fd7bbfa9");
let v1511 = rt_eq(p_symbol, "open");
if (!v1511) {
v1511 = rt_eq(p_symbol, "fcntl"); }
if (v1511) {
module_fn_85(p_t, "e20f1ff8");
}
module_fn_57(p_t, v1508, 16n);
module_fn_85(p_t, "100240f900023fd6");
let v1513 = rt_eq(p_symbol, "open");
if (!v1513) {
v1513 = rt_eq(p_symbol, "fcntl"); }
if (v1513) {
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
module_fn_88(p_t, "ff15", v1508, true);
if (p_narrow) {
module_fn_85(p_t, "4898");
}
module_fn_85(p_t, "4883c408c3");
}
}
function module_fn_77(p_t) {
rt_put(p_t, "machImports", "0");
let v1521 = "$INODE64";
let v1522 = rt_hasKey(p_t, "arm");
if (v1522) {
v1521 = "";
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
let v1524 = rt_concat("opendir", v1521);
module_fn_76(p_t, "sysDir", 1n, v1524, false);
let v1525 = rt_concat("readdir", v1521);
module_fn_76(p_t, "sysNext", 1n, v1525, false);
module_fn_76(p_t, "sysEnd", 1n, "closedir", true);
let v1526 = rt_concat("lstat", v1521);
module_fn_76(p_t, "sysLstat", 2n, v1526, true);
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
let v1531 = rt_eq(p_mode, "--linux-x64");
if (!v1531) {
v1531 = rt_eq(p_mode, "--windows-x64"); }
let v1532 = v1531;
if (!v1532) {
v1532 = rt_eq(p_mode, "--linux-arm64"); }
let v1533 = v1532;
if (!v1533) {
v1533 = rt_eq(p_mode, "--windows-arm64"); }
let v1534 = v1533;
if (!v1534) {
v1534 = rt_eq(p_mode, "--macos-arm64"); }
let v1535 = v1534;
if (!v1535) {
v1535 = rt_eq(p_mode, "--macos-x64"); }
return v1535;
}
function module_fn_80(p_s, p_start, p_ch) {
let v1538 = p_start;
while (true) {
let v1539 = rt_bytes(p_s);
let v1540 = (v1538<v1539);
if (v1540) {
let v1541 = rt_byteAt(p_s, v1538);
v1540 = (v1541!=p_ch); }
if (!(v1540)) break;
let v1543 = rt_add(v1538, 1n);
v1538 = v1543;
}
let v1544 = rt_bytes(p_s);
if ((v1538==v1544)) {
rt_fail("invalid x64 runtime descriptor");
}
return v1538;
}
function module_fn_81(p_n) {
let v1548 = "0123456789abcdef";
let v1549 = rt_div(p_n, 16n);
let v1550 = v1549;
let v1551 = rt_rem(p_n, 16n);
let v1552 = v1551;
let v1553 = rt_add(v1550, 1n);
let v1554 = rt_cut(v1548, v1550, v1553);
let v1555 = rt_add(v1552, 1n);
let v1556 = rt_cut(v1548, v1552, v1555);
let v1557 = rt_concat(v1554, v1556);
return v1557;
}
function module_fn_82(p_value, p_width) {
let v1560 = 0n;
let v1561 = "";
let v1562 = p_value;
while (true) {
if (!((v1560<p_width))) break;
let v1564 = rt_rem(v1562, 256n);
let v1565 = rt_add(v1564, 256n);
let v1566 = rt_rem(v1565, 256n);
let v1567 = v1566;
let v1568 = module_fn_81(v1567);
let v1569 = rt_concat(v1561, v1568);
v1561 = v1569;
let v1570 = rt_sub(v1562, v1567);
let v1571 = rt_div(v1570, 256n);
v1562 = v1571;
let v1572 = rt_add(v1560, 1n);
v1560 = v1572;
}
return v1561;
}
function module_fn_83(p_s) {
let v1575 = 0n;
let v1576 = 0n;
let v1577 = 0n;
while (true) {
let v1578 = rt_bytes(p_s);
if (!((v1577<v1578))) break;
let v1580 = rt_mul(v1576, 10n);
let v1581 = rt_byteAt(p_s, v1577);
let v1582 = rt_add(v1580, v1581);
let v1583 = rt_sub(v1582, 48n);
let v1584 = v1583;
let v1585 = rt_mul(v1575, 10n);
let v1586 = rt_div(v1584, 4294967296n);
let v1587 = rt_add(v1585, v1586);
v1575 = v1587;
let v1588 = rt_rem(v1584, 4294967296n);
v1576 = v1588;
let v1589 = rt_add(v1577, 1n);
v1577 = v1589;
}
let v1590 = module_fn_82(v1576, 4n);
let v1591 = module_fn_82(v1575, 4n);
let v1592 = rt_concat(v1590, v1591);
return v1592;
}
function module_fn_84(p_slot) {
let v1595 = rt_bytes(p_slot);
let v1596 = rt_sub(v1595, 6n);
let v1597 = rt_cut(p_slot, 0n, v1596);
let v1598 = rt_number(v1597);
let v1599 = module_fn_82(v1598, 4n);
return v1599;
}
function module_fn_85(p_t, p_hex) {
let v1602 = rt_lookup(p_t, "chunk");
let v1603 = rt_concat(v1602, p_hex);
let v1604 = v1603;
rt_put(p_t, "chunk", v1604);
let v1605 = rt_lookup(p_t, "pc64");
let v1606 = rt_number(v1605);
let v1607 = rt_bytes(p_hex);
let v1608 = rt_div(v1607, 2n);
let v1609 = rt_add(v1606, v1608);
let v1610 = rt_digits(v1609);
rt_put(p_t, "pc64", v1610);
}
function module_fn_86(p_t, p_name, p_value) {
let v1613 = g_key("address", p_name);
let v1614 = v1613;
let v1615 = rt_hasKey(p_t, v1614);
if (v1615) {
let v1617 = rt_concat("duplicate x64 symbol ", p_name);
rt_fail(v1617);
}
rt_put(p_t, v1614, p_value);
}
function module_fn_87(p_t, p_name) {
rt_put(p_t, "raxSlot", "");
let v1620 = rt_lookup(p_t, "pc64");
module_fn_86(p_t, p_name, v1620);
}
function module_fn_88(p_t, p_opcode, p_symbol, p_relative) {
let v1623 = rt_hasKey(p_t, "arm");
let v1624 = v1623;
if (v1624) {
v1624 = rt_eq(p_opcode, "e8"); }
if (v1624) {
module_fn_56(p_t, "call ", p_symbol);
return;
}
module_fn_85(p_t, p_opcode);
let v1626 = rt_lookup(p_t, "fixups");
let v1627 = v1626;
let v1628 = rt_lookup(p_t, "pc64");
let v1629 = rt_number(v1628);
let v1630 = rt_add(v1629, 4n);
let v1631 = v1630;
let v1632 = rt_hasKey(p_t, "arm");
if (v1632) {
let v1634 = g_key("site", v1627);
let v1635 = rt_sub(v1631, 4n);
let v1636 = rt_digits(v1635);
rt_put(p_t, v1634, v1636);
}
let v1637 = g_key("chunk", v1627);
let v1638 = rt_lookup(p_t, "chunk");
rt_put(p_t, v1637, v1638);
rt_put(p_t, "chunk", "");
let v1639 = g_key("symbol64", v1627);
rt_put(p_t, v1639, p_symbol);
let v1640 = 0n;
if (p_relative) {
v1640 = v1631;
}
let v1642 = g_key("base64", v1627);
let v1643 = rt_digits(v1640);
rt_put(p_t, v1642, v1643);
let v1644 = rt_digits(v1631);
rt_put(p_t, "pc64", v1644);
let v1645 = rt_number(v1627);
let v1646 = rt_add(v1645, 1n);
let v1647 = rt_digits(v1646);
rt_put(p_t, "fixups", v1647);
}
function module_fn_89(p_t) {
rt_put(p_t, "pc64", "0");
rt_put(p_t, "fixups", "0");
let v1650 = rt_hasKey(p_t, "arm");
if (v1650) {
module_fn_56(p_t, "jmp ", "bareEntry");
return;
}
let v1652 = rt_hasKey(p_t, "freestanding");
if (v1652) {
module_fn_88(p_t, "e9", "bareEntry", true);
}
else {
module_fn_88(p_t, "e9", "g_main", true);
}
}
function module_fn_90(p_quoted) {
let v1657 = rt_dictionary();
let v1658 = v1657;
let v1659 = 1n;
while (true) {
let v1660 = rt_bytes(p_quoted);
let v1661 = rt_sub(v1660, 1n);
if (!((v1659<v1661))) break;
let v1663 = rt_byteAt(p_quoted, v1659);
let v1664 = v1663;
if ((v1664==92n)) {
let v1666 = rt_add(v1659, 1n);
v1659 = v1666;
let v1667 = rt_byteAt(p_quoted, v1659);
v1664 = v1667;
if ((v1664==110n)) {
v1664 = 10n;
}
else {
if ((v1664==114n)) {
v1664 = 13n;
}
else {
if ((v1664==116n)) {
v1664 = 9n;
}
}
}
}
let v1671 = module_fn_81(v1664);
rt_pushText(v1658, v1671);
let v1672 = rt_add(v1659, 1n);
v1659 = v1672;
}
let v1673 = rt_finish(v1658);
return v1673;
}
function module_fn_91(p_t, p_name, p_quoted) {
let v1676 = module_fn_90(p_quoted);
let v1677 = rt_concat(v1676, "00");
let v1678 = v1677;
let v1679 = rt_hasKey(p_t, "arm");
if (v1679) {
let v1681 = rt_bytes(v1678);
let v1682 = rt_add(v1681, 7n);
let v1683 = rt_div(v1682, 8n);
let v1684 = v1683;
let v1685 = rt_add(335544321n, v1684);
module_fn_53(p_t, v1685);
module_fn_87(p_t, p_name);
let v1686 = rt_mul(v1684, 4n);
let v1687 = rt_bytes(v1678);
let v1688 = rt_div(v1687, 2n);
let v1689 = rt_sub(v1686, v1688);
let v1690 = module_fn_82(0n, v1689);
let v1691 = rt_concat(v1678, v1690);
module_fn_85(p_t, v1691);
return;
}
let v1692 = rt_bytes(v1678);
let v1693 = rt_div(v1692, 2n);
let v1694 = module_fn_82(v1693, 4n);
let v1695 = rt_concat("e9", v1694);
module_fn_85(p_t, v1695);
module_fn_87(p_t, p_name);
module_fn_85(p_t, v1678);
}
function module_fn_92(p_t) {
let v1698 = rt_lookup(p_t, "imageOS");
let v1699 = rt_eq(v1698, "--windows-x64");
let v1700 = "target/portable/linux-x64.grt";
let v1701 = "GRAN-x64-v1";
if (v1699) {
v1700 = "target/portable/windows-x64.grt";
v1701 = "GRAN-pe-v1";
}
let v1703 = rt_resource(v1700);
let v1704 = v1703;
let v1705 = module_fn_80(v1704, 0n, 10n);
let v1706 = v1705;
let v1707 = rt_cut(v1704, 0n, v1706);
if (!rt_eq(v1707, v1701)) {
rt_fail("incompatible x64 runtime");
}
let v1709 = rt_add(v1706, 1n);
v1706 = v1709;
while (true) {
let v1710 = rt_byteAt(v1704, v1706);
if (!((v1710!=10n))) break;
let v1712 = module_fn_80(v1704, v1706, 32n);
let v1713 = v1712;
let v1714 = rt_add(v1713, 1n);
let v1715 = module_fn_80(v1704, v1714, 10n);
let v1716 = v1715;
let v1717 = rt_cut(v1704, v1706, v1713);
let v1718 = rt_add(v1713, 1n);
let v1719 = rt_cut(v1704, v1718, v1716);
module_fn_86(p_t, v1717, v1719);
let v1720 = rt_add(v1716, 1n);
v1706 = v1720;
}
let v1721 = rt_dictionary();
let v1722 = v1721;
let v1723 = rt_lookup(p_t, "pc64");
let v1724 = rt_number(v1723);
let v1725 = v1724;
if ((v1725>1073741824n)) {
rt_fail("x64 program exceeds 1 GiB");
}
let v1727 = rt_add(v1706, 1n);
let v1728 = module_fn_80(v1704, v1727, 10n);
let v1729 = v1728;
if (v1699) {
let v1731 = rt_add(v1706, 1n);
let v1732 = rt_cut(v1704, v1731, v1729);
let v1733 = rt_number(v1732);
let v1734 = v1733;
v1706 = v1729;
let v1735 = rt_add(v1706, 1n);
let v1736 = module_fn_80(v1704, v1735, 10n);
v1729 = v1736;
let v1737 = rt_add(v1706, 1n);
let v1738 = rt_cut(v1704, v1737, v1729);
let v1739 = rt_number(v1738);
let v1740 = v1739;
let v1741 = rt_add(v1725, 511n);
let v1742 = rt_div(v1741, 512n);
let v1743 = rt_mul(v1742, 512n);
let v1744 = v1743;
let v1745 = rt_add(v1725, 4095n);
let v1746 = rt_div(v1745, 4096n);
let v1747 = rt_mul(v1746, 4096n);
let v1748 = rt_add(v1734, v1747);
let v1749 = v1748;
let v1750 = rt_add(v1740, v1744);
let v1751 = [v1750, v1749, v1725, v1744];
let v1752 = v1751;
let v1753 = 0n;
let v1754 = rt_add(v1729, 1n);
let v1755 = v1754;
while (true) {
if (!((v1753<5n))) break;
let v1757 = module_fn_80(v1704, v1755, 10n);
let v1758 = v1757;
let v1759 = rt_cut(v1704, v1755, v1758);
rt_pushText(v1722, v1759);
if ((v1753<4n)) {
let v1761 = rt_index(v1752, v1753);
let v1762 = module_fn_82(v1761, 4n);
rt_pushText(v1722, v1762);
}
let v1763 = rt_add(v1758, 1n);
v1755 = v1763;
let v1764 = rt_add(v1753, 1n);
v1753 = v1764;
}
}
else {
let v1766 = rt_add(v1729, 1n);
let v1767 = module_fn_80(v1704, v1766, 10n);
let v1768 = v1767;
let v1769 = module_fn_82(v1725, 8n);
let v1770 = v1769;
let v1771 = rt_add(v1706, 1n);
let v1772 = rt_cut(v1704, v1771, v1729);
rt_pushText(v1722, v1772);
let v1773 = rt_concat(v1770, v1770);
rt_pushText(v1722, v1773);
let v1774 = rt_add(v1729, 1n);
let v1775 = rt_cut(v1704, v1774, v1768);
rt_pushText(v1722, v1775);
}
module_fn_93(p_t, p_t, v1722);
if (v1699) {
let v1777 = rt_rem(v1725, 512n);
let v1778 = rt_sub(512n, v1777);
let v1779 = rt_rem(v1778, 512n);
let v1780 = module_fn_82(0n, v1779);
rt_pushText(v1722, v1780);
}
let v1781 = rt_finish(v1722);
return v1781;
}
function module_fn_93(p_t, p_runtime, p_out) {
let v1784 = 0n;
while (true) {
let v1785 = rt_lookup(p_t, "fixups");
let v1786 = rt_number(v1785);
if (!((v1784<v1786))) break;
let v1788 = rt_digits(v1784);
let v1789 = v1788;
let v1790 = g_key("symbol64", v1789);
let v1791 = rt_lookup(p_t, v1790);
let v1792 = v1791;
let v1793 = g_key("address", v1792);
let v1794 = rt_lookup(p_t, v1793);
let v1795 = v1794;
let v1796 = rt_eq(v1795, "");
if (v1796) {
let v1797 = rt_hasKey(p_t, "freestanding");
v1796 = v1797; }
if (v1796) {
let v1799 = g_key("address", v1792);
let v1800 = rt_lookup(p_runtime, v1799);
v1795 = v1800;
if (rt_eq(v1795, "")) {
let v1802 = rt_concat("unsupported freestanding runtime operation ", v1792);
rt_fail(v1802);
}
}
if (rt_eq(v1795, "")) {
let v1804 = rt_concat("missing x64 symbol ", v1792);
rt_fail(v1804);
}
let v1805 = rt_number(v1795);
let v1806 = g_key("base64", v1789);
let v1807 = rt_lookup(p_t, v1806);
let v1808 = rt_number(v1807);
let v1809 = rt_sub(v1805, v1808);
let v1810 = v1809;
let v1811 = (v1810>2147483647n);
if (!v1811) {
let v1812 = rt_sub(0n, 2147483648n);
v1811 = (v1810<v1812); }
if (v1811) {
rt_fail("x64 displacement out of range");
}
let v1814 = g_key("chunk", v1789);
let v1815 = rt_lookup(p_t, v1814);
rt_pushText(p_out, v1815);
let v1816 = g_key("armFix", v1789);
let v1817 = rt_lookup(p_t, v1816);
let v1818 = v1817;
if (!rt_eq(v1818, "")) {
let v1820 = g_key("site", v1789);
let v1821 = rt_lookup(p_t, v1820);
let v1822 = rt_number(v1821);
let v1823 = rt_sub(v1810, v1822);
let v1824 = v1823;
let v1825 = rt_rem(v1824, 4n);
let v1826 = (v1825!=0n);
if (!v1826) {
let v1827 = rt_neg(134217728n);
v1826 = (v1824<v1827); }
let v1828 = v1826;
if (!v1828) {
v1828 = (v1824>=134217728n); }
if (v1828) {
rt_fail("ARM64 branch out of range");
}
let v1830 = 335544320n;
if (rt_eq(v1818, "bl")) {
v1830 = 2483027968n;
}
let v1832 = rt_div(v1824, 4n);
let v1833 = rt_add(v1832, 67108864n);
let v1834 = rt_rem(v1833, 67108864n);
let v1835 = rt_add(v1830, v1834);
let v1836 = module_fn_82(v1835, 4n);
rt_pushText(p_out, v1836);
}
else {
let v1838 = module_fn_82(v1810, 4n);
rt_pushText(p_out, v1838);
}
let v1839 = rt_add(v1784, 1n);
v1784 = v1839;
}
let v1840 = rt_lookup(p_t, "chunk");
rt_pushText(p_out, v1840);
}
function module_fn_94(p_message) {
if (!rt_eq(p_message, "")) {
rt_fail(p_message);
}
}
function module_fn_95(p_dir, p_file) {
let v1846 = g_cat(p_dir, "/", p_file);
return v1846;
}
function module_fn_96(p_dir) {
let v1849 = rt_dictionary();
let v1850 = v1849;
let v1851 = rt_hostEntries(v1850, p_dir);
module_fn_94(v1851);
return v1850;
}
function module_fn_97(p_path) {
let v1854 = rt_bytes(p_path);
let v1855 = v1854;
while (true) {
let v1856 = (v1855>0n);
if (v1856) {
let v1857 = rt_sub(v1855, 1n);
let v1858 = rt_byteAt(p_path, v1857);
v1856 = (v1858!=47n); }
let v1859 = v1856;
if (v1859) {
let v1860 = rt_sub(v1855, 1n);
let v1861 = rt_byteAt(p_path, v1860);
v1859 = (v1861!=92n); }
if (!(v1859)) break;
let v1863 = rt_sub(v1855, 1n);
v1855 = v1863;
}
let v1864 = rt_bytes(p_path);
let v1865 = rt_cut(p_path, v1855, v1864);
return v1865;
}
function module_fn_98(p_path) {
let v1868 = rt_bytes(p_path);
let v1869 = (v1868>=5n);
if (v1869) {
let v1870 = rt_bytes(p_path);
let v1871 = rt_sub(v1870, 5n);
let v1872 = rt_bytes(p_path);
let v1873 = rt_cut(p_path, v1871, v1872);
v1869 = rt_eq(v1873, ".gran"); }
let v1874 = v1869;
if (v1874) {
let v1875 = rt_hostKind(p_path);
v1874 = rt_eq(v1875, "file"); }
return v1874;
}
function module_fn_99(p_name) {
let v1878 = rt_byteAt(p_name, 0n);
let v1879 = g_letter(v1878);
if ((!v1879)) {
return false;
}
let v1881 = 1n;
while (true) {
let v1882 = rt_bytes(p_name);
if (!((v1881<v1882))) break;
let v1884 = rt_byteAt(p_name, v1881);
let v1885 = g_letter(v1884);
let v1886 = (!v1885);
if (v1886) {
let v1887 = rt_byteAt(p_name, v1881);
let v1888 = g_digit(v1887);
v1886 = (!v1888); }
if (v1886) {
return false;
}
let v1890 = rt_add(v1881, 1n);
v1881 = v1890;
}
return true;
}
function module_fn_100(p_path) {
let v1893 = rt_hostKind(p_path);
if (rt_eq(v1893, "")) {
let v1895 = rt_hostMkdir(p_path);
module_fn_94(v1895);
}
let v1896 = rt_hostKind(p_path);
if (!rt_eq(v1896, "dir")) {
let v1898 = rt_concat("expected real directory ", p_path);
rt_fail(v1898);
}
}
function module_fn_101(p_dir) {
let v1901 = 0n;
while (true) {
let v1902 = rt_bytes(p_dir);
if (!((v1901<v1902))) break;
let v1904 = rt_byteAt(p_dir, v1901);
let v1905 = v1904;
let v1906 = (v1901>0n);
if (v1906) {
let v1907 = (v1905==47n);
if (!v1907) {
let v1908 = (v1905==92n);
if (v1908) {
let v1909 = rt_machineTarget();
let v1910 = rt_eq(v1909, "--windows-x64");
if (!v1910) {
let v1911 = rt_machineTarget();
v1910 = rt_eq(v1911, "--windows-arm64"); }
v1908 = v1910; }
v1907 = v1908; }
v1906 = v1907; }
let v1912 = v1906;
if (v1912) {
let v1913 = rt_sub(v1901, 1n);
let v1914 = rt_byteAt(p_dir, v1913);
v1912 = (v1914!=58n); }
if (v1912) {
let v1916 = rt_cut(p_dir, 0n, v1901);
let v1917 = v1916;
let v1918 = rt_hostKind(v1917);
if (rt_eq(v1918, "")) {
module_fn_100(v1917);
}
}
let v1920 = rt_add(v1901, 1n);
v1901 = v1920;
}
module_fn_100(p_dir);
let v1921 = module_fn_96(p_dir);
let v1922 = rt_lookup(v1921, "length");
if (!rt_eq(v1922, "0")) {
rt_fail("init needs an empty directory");
}
let v1924 = rt_hostReal(p_dir);
let v1925 = module_fn_97(v1924);
let v1926 = v1925;
let v1927 = "pkg_";
let v1928 = 0n;
while (true) {
let v1929 = rt_bytes(v1926);
if (!((v1928<v1929))) break;
let v1931 = rt_byteAt(v1926, v1928);
let v1932 = v1931;
let v1933 = g_letter(v1932);
let v1934 = v1933;
if (!v1934) {
let v1935 = g_digit(v1932);
v1934 = v1935; }
if (v1934) {
let v1937 = rt_add(v1928, 1n);
let v1938 = rt_cut(v1926, v1928, v1937);
let v1939 = rt_concat(v1927, v1938);
v1927 = v1939;
}
else {
let v1941 = rt_concat(v1927, "_");
v1927 = v1941;
}
let v1942 = rt_add(v1928, 1n);
v1928 = v1942;
}
let v1943 = module_fn_95(p_dir, "tests");
module_fn_100(v1943);
let v1944 = module_fn_95(p_dir, "gran.json");
let v1945 = g_cat("{\n  \"name\": \"", v1927, "\",\n  \"dependencies\": {}\n}\n");
rt_saveText(v1944, v1945);
let v1946 = module_fn_95(p_dir, "main.gran");
rt_saveText(v1946, "mod math;\nfn main() { print(math::double(21)); }\n");
let v1947 = module_fn_95(p_dir, "math.gran");
rt_saveText(v1947, "fn double(n: Int) -> Int { return n*2; }\n");
let v1948 = module_fn_95(p_dir, "tests/math.gran");
rt_saveText(v1948, "mod math;\nfn main() { if math::double(21) != 42 { fail(\"double\"); } }\n");
}
function module_fn_102(p_doc, p_id, p_name) {
let v1951 = module_fn_266(p_doc, p_id, p_name);
let v1952 = v1951;
let v1953 = module_fn_261(p_doc, v1952);
if (!rt_eq(v1953, "string")) {
let v1955 = rt_concat("expected string field ", p_name);
rt_fail(v1955);
}
let v1956 = module_fn_262(p_doc, v1952);
return v1956;
}
function module_fn_103(p_version, p_url, p_hash) {
let v1959 = module_fn_299(p_version, ".");
let v1960 = v1959;
let v1961 = module_fn_296(v1960);
let v1962 = (v1961!=3n);
if (!v1962) {
let v1963 = rt_bytes(p_hash);
v1962 = (v1963!=64n); }
if (v1962) {
return false;
}
let v1965 = 0n;
while (true) {
if (!((v1965<3n))) break;
let v1967 = module_fn_298(v1960, v1965);
let v1968 = v1967;
let v1969 = rt_eq(v1968, "");
if (!v1969) {
let v1970 = rt_bytes(v1968);
let v1971 = (v1970>1n);
if (v1971) {
let v1972 = rt_byteAt(v1968, 0n);
v1971 = (v1972==48n); }
v1969 = v1971; }
if (v1969) {
return false;
}
let v1974 = 0n;
while (true) {
let v1975 = rt_bytes(v1968);
if (!((v1974<v1975))) break;
let v1977 = rt_byteAt(v1968, v1974);
let v1978 = g_digit(v1977);
if ((!v1978)) {
return false;
}
let v1980 = rt_add(v1974, 1n);
v1974 = v1980;
}
let v1981 = rt_add(v1965, 1n);
v1965 = v1981;
}
v1965 = 0n;
while (true) {
if (!((v1965<64n))) break;
let v1983 = rt_byteAt(p_hash, v1965);
let v1984 = v1983;
let v1985 = g_digit(v1984);
let v1986 = (!v1985);
if (v1986) {
let v1987 = (v1984<97n);
if (!v1987) {
v1987 = (v1984>102n); }
v1986 = v1987; }
if (v1986) {
return false;
}
let v1989 = rt_add(v1965, 1n);
v1965 = v1989;
}
let v1990 = module_fn_292(p_url, 0n, "https://");
let v1991 = (!v1990);
if (!v1991) {
let v1992 = rt_bytes(p_url);
v1991 = (v1992<=8n); }
let v1993 = v1991;
if (!v1993) {
let v1994 = rt_byteAt(p_url, 8n);
v1993 = (v1994==47n); }
if (v1993) {
return false;
}
v1965 = 8n;
while (true) {
let v1996 = rt_bytes(p_url);
if (!((v1965<v1996))) break;
let v1998 = rt_byteAt(p_url, v1965);
let v1999 = v1998;
let v2000 = (v1999<=32n);
if (!v2000) {
v2000 = (v1999==127n); }
let v2001 = v2000;
if (!v2001) {
v2001 = (v1999==92n); }
let v2002 = v2001;
if (!v2002) {
v2002 = (v1999==34n); }
let v2003 = v2002;
if (!v2003) {
v2003 = (v1999==35n); }
let v2004 = v2003;
if (!v2004) {
v2004 = (v1999==63n); }
let v2005 = v2004;
if (!v2005) {
v2005 = (v1999==64n); }
if (v2005) {
return false;
}
let v2007 = rt_add(v1965, 1n);
v1965 = v2007;
}
return true;
}
function module_fn_104(p_g, p_name, p_identity, p_hash) {
let v2010 = rt_lookup(p_g, "length");
let v2011 = v2010;
rt_put(p_g, v2011, p_name);
let v2012 = rt_number(v2011);
let v2013 = rt_add(v2012, 1n);
let v2014 = rt_digits(v2013);
rt_put(p_g, "length", v2014);
let v2015 = g_key("id", p_name);
rt_put(p_g, v2015, p_identity);
let v2016 = g_key("hash", p_name);
rt_put(p_g, v2016, p_hash);
}
function module_fn_105(p_g, p_doc, p_id, p_name) {
let v2019 = module_fn_261(p_doc, p_id);
let v2020 = !rt_eq(v2019, "object");
if (!v2020) {
let v2021 = module_fn_263(p_doc, p_id);
v2020 = (v2021!=3n); }
if (v2020) {
let v2023 = rt_concat("expected pinned dependency ", p_name);
rt_fail(v2023);
}
let v2024 = module_fn_102(p_doc, p_id, "version");
let v2025 = v2024;
let v2026 = module_fn_102(p_doc, p_id, "url");
let v2027 = v2026;
let v2028 = module_fn_102(p_doc, p_id, "sha256");
let v2029 = v2028;
let v2030 = module_fn_103(v2025, v2027, v2029);
if ((!v2030)) {
let v2032 = rt_concat("expected exact version, HTTPS URL and lowercase sha256 for ", p_name);
rt_fail(v2032);
}
let v2033 = g_cat(v2027, " ", v2025);
let v2034 = g_cat(v2033, " ", v2029);
let v2035 = v2034;
let v2036 = g_key("id", p_name);
let v2037 = rt_hasKey(p_g, v2036);
if (v2037) {
let v2039 = g_key("id", p_name);
let v2040 = rt_lookup(p_g, v2039);
if (!rt_eq(v2040, v2035)) {
let v2042 = rt_concat("conflicting package ", p_name);
rt_fail(v2042);
}
return;
}
module_fn_104(p_g, p_name, v2035, v2029);
let v2043 = g_key("url", p_name);
rt_put(p_g, v2043, v2027);
}
function module_fn_106(p_g, p_root, p_name, p_fetch) {
let v2046 = g_key("hash", p_name);
let v2047 = rt_lookup(p_g, v2046);
let v2048 = v2047;
let v2049 = module_fn_95(p_root, ".gran");
let v2050 = v2049;
let v2051 = module_fn_95(v2050, "packages");
let v2052 = v2051;
let v2053 = p_fetch;
if (v2053) {
let v2054 = rt_hostKind(v2050);
v2053 = rt_eq(v2054, ""); }
if (v2053) {
module_fn_100(v2050);
}
let v2056 = rt_hostKind(v2050);
if (rt_eq(v2056, "")) {
let v2058 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2058);
}
let v2059 = rt_hostKind(v2050);
if (!rt_eq(v2059, "dir")) {
rt_fail("invalid package cache directory");
}
let v2061 = p_fetch;
if (v2061) {
let v2062 = rt_hostKind(v2052);
v2061 = rt_eq(v2062, ""); }
if (v2061) {
module_fn_100(v2052);
}
let v2064 = rt_hostKind(v2052);
if (rt_eq(v2064, "")) {
let v2066 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2066);
}
let v2067 = rt_hostKind(v2052);
if (!rt_eq(v2067, "dir")) {
rt_fail("invalid package cache directory");
}
let v2069 = rt_concat(v2048, ".gran");
let v2070 = module_fn_95(v2052, v2069);
let v2071 = v2070;
let v2072 = rt_hostKind(v2071);
let v2073 = v2072;
let v2074 = "";
if (rt_eq(v2073, "file")) {
let v2076 = rt_hostReadSmall(v2071);
v2074 = v2076;
}
else {
if (!rt_eq(v2073, "")) {
rt_fail("invalid package cache entry");
}
else {
if ((!p_fetch)) {
let v2079 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2079);
}
else {
let v2080 = rt_lookup(p_g, "mirror");
if (!rt_eq(v2080, "")) {
let v2082 = rt_lookup(p_g, "mirror");
let v2083 = rt_concat(v2048, ".gran");
let v2084 = module_fn_95(v2082, v2083);
let v2085 = v2084;
let v2086 = rt_hostKind(v2085);
if (!rt_eq(v2086, "file")) {
let v2088 = rt_concat("missing or invalid offline package ", p_name);
rt_fail(v2088);
}
let v2089 = rt_hostReadSmall(v2085);
v2074 = v2089;
}
else {
let v2091 = g_key("url", p_name);
let v2092 = rt_lookup(p_g, v2091);
let v2093 = rt_hostFetch(v2092);
let v2094 = v2093;
let v2095 = rt_lookup(v2094, "error");
module_fn_94(v2095);
let v2096 = rt_lookup(v2094, "status");
if (!rt_eq(v2096, "200")) {
let v2098 = rt_lookup(v2094, "status");
let v2099 = rt_concat(" HTTP ", v2098);
let v2100 = g_cat("cannot fetch ", p_name, v2099);
rt_fail(v2100);
}
let v2101 = rt_lookup(v2094, "body");
v2074 = v2101;
}
}
}
}
let v2102 = rt_bytes(v2074);
let v2103 = (v2102==0n);
if (!v2103) {
let v2104 = rt_bytes(v2074);
v2103 = (v2104>1048576n); }
if (v2103) {
let v2106 = rt_concat("empty or oversized package ", p_name);
rt_fail(v2106);
}
let v2107 = rt_hostSha256(v2074);
if (!rt_eq(v2107, v2048)) {
let v2109 = rt_concat("checksum mismatch for ", p_name);
rt_fail(v2109);
}
if (rt_eq(v2073, "")) {
let v2111 = rt_hostReplace(v2071, v2074);
module_fn_94(v2111);
}
if (p_fetch) {
let v2113 = rt_concat(" ", v2048);
let v2114 = g_cat("verified ", p_name, v2113);
rt_printStr(v2114);
}
let v2115 = g_key("source", p_name);
rt_put(p_g, v2115, v2074);
let v2116 = g_key("file", p_name);
rt_put(p_g, v2116, v2071);
}
function module_fn_107(p_g, p_dir, p_expected, p_depth) {
if ((p_depth>64n)) {
rt_fail("dependency graph too deep");
}
let v2120 = rt_hostReal(p_dir);
let v2121 = v2120;
let v2122 = g_key("id", p_expected);
let v2123 = rt_hasKey(p_g, v2122);
if (v2123) {
let v2125 = g_key("active", p_expected);
let v2126 = rt_lookup(p_g, v2125);
if (rt_eq(v2126, "yes")) {
let v2128 = rt_concat("dependency cycle at ", v2121);
rt_fail(v2128);
}
let v2129 = g_key("id", p_expected);
let v2130 = rt_lookup(p_g, v2129);
if (!rt_eq(v2130, v2121)) {
let v2132 = rt_concat("conflicting package ", p_expected);
rt_fail(v2132);
}
return;
}
let v2133 = module_fn_95(v2121, "gran.json");
let v2134 = v2133;
let v2135 = rt_hostReadSmall(v2134);
let v2136 = v2135;
let v2137 = rt_dictionary();
let v2138 = v2137;
let v2139 = module_fn_274(v2136);
let v2140 = v2139;
if (v2140.ok) {
v2138 = v2140.val;
}
else {
let v2145 = g_cat(v2134, ": ", v2140.err);
rt_fail(v2145);
}
let v2146 = module_fn_102(v2138, 0n, "name");
let v2147 = v2146;
let v2148 = module_fn_99(v2147);
let v2149 = (!v2148);
if (!v2149) {
let v2150 = !rt_eq(p_expected, "");
if (v2150) {
v2150 = !rt_eq(p_expected, v2147); }
v2149 = v2150; }
if (v2149) {
let v2152 = rt_concat("invalid or mismatched package name in ", v2134);
rt_fail(v2152);
}
let v2153 = rt_dictionary();
let v2154 = v2153;
rt_pushText(v2154, v2136);
if (!rt_eq(p_expected, "")) {
let v2156 = module_fn_96(v2121);
let v2157 = v2156;
let v2158 = 0n;
while (true) {
let v2159 = rt_lookup(v2157, "length");
let v2160 = rt_number(v2159);
if (!((v2158<v2160))) break;
let v2162 = rt_digits(v2158);
let v2163 = rt_lookup(v2157, v2162);
let v2164 = v2163;
let v2165 = module_fn_98(v2164);
if (v2165) {
let v2167 = rt_readText(v2164);
let v2168 = v2167;
let v2169 = module_fn_97(v2164);
let v2170 = module_fn_275(v2169);
let v2171 = g_cat("[", v2170, ",");
rt_pushText(v2154, v2171);
let v2172 = rt_bytes(v2168);
let v2173 = rt_digits(v2172);
let v2174 = g_cat(v2173, "]", v2168);
rt_pushText(v2154, v2174);
let v2175 = module_fn_97(v2164);
if (rt_eq(v2175, "lib.gran")) {
let v2177 = g_key("source", v2147);
rt_put(p_g, v2177, v2168);
let v2178 = g_key("file", v2147);
rt_put(p_g, v2178, v2164);
}
}
let v2179 = rt_add(v2158, 1n);
v2158 = v2179;
}
let v2180 = g_key("source", v2147);
let v2181 = rt_hasKey(p_g, v2180);
if ((!v2181)) {
let v2183 = rt_concat("missing lib.gran in ", v2121);
rt_fail(v2183);
}
}
else {
let v2184 = module_fn_95(v2121, "main.gran");
let v2185 = module_fn_98(v2184);
if ((!v2185)) {
let v2187 = rt_concat("missing main.gran in ", v2121);
rt_fail(v2187);
}
}
let v2188 = rt_finish(v2154);
let v2189 = rt_hostSha256(v2188);
module_fn_104(p_g, v2147, v2121, v2189);
let v2190 = g_key("active", v2147);
rt_put(p_g, v2190, "yes");
let v2191 = module_fn_266(v2138, 0n, "dependencies");
let v2192 = v2191;
if ((v2192>=0n)) {
let v2194 = module_fn_261(v2138, v2192);
if (!rt_eq(v2194, "object")) {
let v2196 = rt_concat("expected dependency map in ", v2134);
rt_fail(v2196);
}
let v2197 = module_fn_263(v2138, v2192);
let v2198 = module_fn_276(v2138, v2192, 0n, v2197);
let v2199 = v2198;
let v2200 = 0n;
while (true) {
let v2201 = rt_len(v2199);
if (!((v2200<v2201))) break;
let v2203 = rt_index(v2199, v2200);
let v2204 = module_fn_265(v2138, v2192, v2203);
let v2205 = v2204;
let v2206 = module_fn_99(v2205);
let v2207 = (!v2206);
if (!v2207) {
v2207 = rt_eq(v2205, "main"); }
if (v2207) {
let v2209 = rt_concat("invalid library name ", v2205);
rt_fail(v2209);
}
let v2210 = rt_index(v2199, v2200);
let v2211 = module_fn_264(v2138, v2192, v2210);
let v2212 = v2211;
let v2213 = module_fn_261(v2138, v2212);
if (rt_eq(v2213, "string")) {
let v2215 = module_fn_262(v2138, v2212);
let v2216 = v2215;
let v2217 = rt_eq(v2216, "");
if (!v2217) {
let v2218 = rt_byteAt(v2216, 0n);
v2217 = (v2218==47n); }
let v2219 = v2217;
if (!v2219) {
let v2220 = rt_byteAt(v2216, 0n);
v2219 = (v2220==92n); }
let v2221 = v2219;
if (!v2221) {
let v2222 = module_fn_293(v2216, ":");
v2221 = (v2222>=0n); }
if (v2221) {
let v2224 = rt_concat("expected relative directory for ", v2205);
rt_fail(v2224);
}
let v2225 = module_fn_95(v2121, v2216);
let v2226 = rt_add(p_depth, 1n);
module_fn_107(p_g, v2225, v2205, v2226);
}
else {
module_fn_105(p_g, v2138, v2212, v2205);
}
let v2228 = rt_add(v2200, 1n);
v2200 = v2228;
}
}
let v2229 = g_key("active", v2147);
rt_put(p_g, v2229, "no");
}
function module_fn_108(p_root, p_command) {
let v2232 = module_fn_109(p_root, p_command, "");
return v2232;
}
function module_fn_109(p_root, p_command, p_mirror) {
let v2235 = rt_dictionary();
let v2236 = v2235;
rt_put(v2236, "mirror", p_mirror);
rt_put(v2236, "length", "0");
module_fn_107(v2236, p_root, "", 0n);
let v2237 = rt_dictionary();
let v2238 = v2237;
rt_pushText(v2238, "{\n  \"format\": 1,\n  \"packages\": {\n");
let v2239 = 0n;
while (true) {
let v2240 = rt_lookup(v2236, "length");
let v2241 = rt_number(v2240);
if (!((v2239<v2241))) break;
let v2243 = rt_digits(v2239);
let v2244 = rt_lookup(v2236, v2243);
let v2245 = v2244;
if ((v2239>0n)) {
rt_pushText(v2238, ",\n");
let v2247 = rt_concat(v2245, ".gran");
let v2248 = module_fn_95(p_root, v2247);
let v2249 = rt_hostKind(v2248);
if (!rt_eq(v2249, "")) {
let v2251 = rt_concat("module conflicts with package ", v2245);
rt_fail(v2251);
}
}
let v2252 = g_key("url", v2245);
let v2253 = rt_hasKey(v2236, v2252);
if (v2253) {
module_fn_106(v2236, p_root, v2245, rt_eq(p_command, "fetch"));
}
let v2255 = g_cat("    \"", v2245, "\": \"");
rt_pushText(v2238, v2255);
let v2256 = g_key("hash", v2245);
let v2257 = rt_lookup(v2236, v2256);
let v2258 = rt_concat(v2257, "\"");
rt_pushText(v2238, v2258);
let v2259 = rt_add(v2239, 1n);
v2239 = v2259;
}
rt_pushText(v2238, "\n  }\n}\n");
let v2260 = rt_finish(v2238);
let v2261 = v2260;
let v2262 = module_fn_95(p_root, "gran.lock");
let v2263 = v2262;
let v2264 = rt_eq(p_command, "lock");
if (!v2264) {
v2264 = rt_eq(p_command, "init"); }
if (v2264) {
let v2266 = rt_hostKind(v2263);
let v2267 = !rt_eq(v2266, "");
if (v2267) {
let v2268 = rt_hostKind(v2263);
v2267 = !rt_eq(v2268, "file"); }
if (v2267) {
rt_fail("invalid gran.lock");
}
let v2270 = rt_hostReplace(v2263, v2261);
module_fn_94(v2270);
}
else {
let v2271 = !rt_eq(p_command, "fetch");
if (v2271) {
let v2272 = rt_hostKind(v2263);
let v2273 = !rt_eq(v2272, "file");
if (!v2273) {
let v2274 = rt_hostReadSmall(v2263);
v2273 = !rt_eq(v2274, v2261); }
v2271 = v2273; }
if (v2271) {
rt_fail("missing or stale gran.lock, inspect dependencies and run gran lock");
}
}
return v2236;
}
function module_fn_110(p_t, p_graph) {
let v2278 = rt_dictionary();
let v2279 = v2278;
let v2280 = 1n;
while (true) {
let v2281 = rt_lookup(p_graph, "length");
let v2282 = rt_number(v2281);
if (!((v2280<v2282))) break;
let v2284 = rt_digits(v2280);
let v2285 = rt_lookup(p_graph, v2284);
let v2286 = v2285;
let v2287 = g_key("dependency", v2286);
let v2288 = g_key("source", v2286);
let v2289 = rt_lookup(p_graph, v2288);
rt_put(p_t, v2287, v2289);
let v2290 = g_key("dependencyFile", v2286);
let v2291 = g_key("file", v2286);
let v2292 = rt_lookup(p_graph, v2291);
rt_put(p_t, v2290, v2292);
let v2293 = g_cat("\nmod ", v2286, ";\n");
rt_pushText(v2279, v2293);
let v2294 = rt_add(v2280, 1n);
v2280 = v2294;
}
let v2295 = rt_finish(v2279);
return v2295;
}
function module_fn_111(p_n) {
let v2298 = module_fn_82(p_n, 4n);
return v2298;
}
function module_fn_112(p_t) {
let v2301 = rt_lookup(p_t, "pc64");
let v2302 = rt_number(v2301);
return v2302;
}
function module_fn_113(p_t, p_name, p_code) {
let v2305 = rt_concat("gran_", p_name);
module_fn_87(p_t, v2305);
module_fn_85(p_t, p_code);
}
function module_fn_114(p_t, p_name, p_count, p_code) {
let v2308 = "";
let v2309 = 0n;
while (true) {
if (!((v2309<p_count))) break;
let v2311 = rt_concat(v2308, "Int:");
v2308 = v2311;
let v2312 = rt_add(v2309, 1n);
v2309 = v2312;
}
if (rt_eq(p_name, "ptr")) {
v2308 = "Str:";
}
g_registerFn(p_t, p_name, "Int", v2308);
let v2314 = rt_concat("g_", p_name);
module_fn_87(p_t, v2314);
module_fn_85(p_t, p_code);
}
function module_fn_115(p_t, p_name, p_op, p_jump) {
module_fn_113(p_t, p_name, p_op);
let v2317 = "g_overflow";
let v2318 = rt_byteAt(p_name, 0n);
let v2319 = (v2318==85n);
if (!v2319) {
let v2320 = rt_byteAt(p_name, 0n);
v2319 = (v2320==66n); }
if (v2319) {
v2317 = "g_unsignedOverflow";
}
module_fn_88(p_t, p_jump, v2317, true);
module_fn_85(p_t, "c3");
}
function module_fn_116(p_t, p_name, p_signed, p_remainder) {
module_fn_113(p_t, p_name, "4885f6");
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
function module_fn_117(p_t) {
module_fn_114(p_t, "ptr", 1n, "4889f8c3");
module_fn_114(p_t, "state", 0n, "4c89f8c3");
module_fn_114(p_t, "load", 1n, "488b07c3");
module_fn_114(p_t, "asciiMask", 1n, "f30f6f07660fefc9660f64c1660fd7c0c3");
module_fn_114(p_t, "octet", 1n, "0fb607c3");
module_fn_114(p_t, "store", 2n, "488937c3");
module_fn_114(p_t, "storeByte", 2n, "408837c3");
module_fn_114(p_t, "clear", 2n, "4889f131c0f3aac3");
module_fn_114(p_t, "copy", 3n, "4889d1f3a4c3");
module_fn_114(p_t, "unsignedDiv", 2n, "4889f831d248f7f6c3");
module_fn_114(p_t, "unsignedMod", 2n, "4889f831d248f7f64889d0c3");
module_fn_114(p_t, "xorByte", 2n, "4889f84831f0c3");
module_fn_114(p_t, "hashStep", 2n, "6bc72101f0c3");
let v2329 = "66480f6ec766480f6ece";
let v2330 = "66480f7ec0c3";
module_fn_114(p_t, "flip", 1n, "4889f8480fbaf83fc3");
let v2331 = g_cat("66480f6ec7", "f20f5ac0f30f5ac0", v2330);
module_fn_114(p_t, "narrow", 1n, v2331);
let v2332 = g_cat(v2329, "f20f58c1", v2330);
module_fn_114(p_t, "fpPlus", 2n, v2332);
let v2333 = g_cat(v2329, "f20f5cc1", v2330);
module_fn_114(p_t, "fpMinus", 2n, v2333);
let v2334 = g_cat(v2329, "f20f59c1", v2330);
module_fn_114(p_t, "fpTimes", 2n, v2334);
let v2335 = g_cat(v2329, "f20f5ec1", v2330);
module_fn_114(p_t, "fpDivide", 2n, v2335);
let v2336 = rt_concat(v2329, "660f2ec10f94c00f9bc120c80fb6c0c3");
module_fn_114(p_t, "fpEqual", 2n, v2336);
let v2337 = rt_concat(v2329, "660f2ec10f97c00fb6c0c3");
module_fn_114(p_t, "fpAbove", 2n, v2337);
let v2338 = rt_concat("f2480f2ac7", v2330);
module_fn_113(p_t, "asFloat", v2338);
module_fn_113(p_t, "fneg", "4889f8480fbaf83fc3");
module_fn_114(p_t, "step", 2n, "4889f84889f7ffe0");
module_fn_114(p_t, "applyFn", 2n, "4889f84889f7488b7010ff6008");
module_fn_113(p_t, "apply", "4889f84889f7488b7010ff6008");
module_fn_113(p_t, "not", "4889f883f001c3");
module_fn_113(p_t, "magnitude", "4889f848f7d8480f48c7c3");
module_fn_87(p_t, "trapOverflow");
module_fn_88(p_t, "e8", "g_overflow", true);
module_fn_85(p_t, "0f0b");
module_fn_115(p_t, "add", "4889f84801f0", "0f80");
module_fn_115(p_t, "sub", "4889f84829f0", "0f80");
module_fn_115(p_t, "neg", "4889f848f7d8", "0f80");
module_fn_115(p_t, "mul", "4889f8480fafc6", "0f80");
module_fn_115(p_t, "UInt_add", "4889f84801f0", "0f82");
module_fn_115(p_t, "UInt_sub", "4889f84829f0", "0f82");
module_fn_115(p_t, "UInt_mul", "4889f848f7e6", "0f82");
module_fn_115(p_t, "Byte_add", "4889f84801f0483dff000000", "0f87");
module_fn_115(p_t, "Byte_sub", "4889f84829f0", "0f82");
module_fn_115(p_t, "Byte_mul", "4889f8480fafc6483dff000000", "0f87");
module_fn_116(p_t, "div", true, false);
module_fn_116(p_t, "rem", true, true);
module_fn_116(p_t, "UInt_div", false, false);
module_fn_116(p_t, "UInt_rem", false, true);
module_fn_116(p_t, "Byte_div", false, false);
module_fn_116(p_t, "Byte_rem", false, true);
}
function module_fn_118(p_t, p_name, p_count, p_number) {
let v2341 = rt_hasKey(p_t, "arm");
if (v2341) {
module_fn_61(p_t, p_name, p_count);
return;
}
let v2343 = module_fn_111(p_number);
let v2344 = g_cat("4989cab8", v2343, "0f05c3");
module_fn_114(p_t, p_name, p_count, v2344);
}
function module_fn_119(p_t) {
module_fn_118(p_t, "sysMap", 6n, 9n);
module_fn_118(p_t, "sysAdvise", 3n, 28n);
module_fn_118(p_t, "sysUnmap", 2n, 11n);
module_fn_118(p_t, "sysExit", 1n, 60n);
module_fn_118(p_t, "sysRead", 3n, 0n);
module_fn_118(p_t, "sysWrite", 3n, 1n);
module_fn_118(p_t, "sysOpen", 3n, 2n);
module_fn_118(p_t, "sysClose", 1n, 3n);
module_fn_118(p_t, "sysReadlink", 3n, 89n);
module_fn_118(p_t, "sysUnlink", 1n, 87n);
module_fn_118(p_t, "sysLstat", 2n, 6n);
module_fn_118(p_t, "sysFstat", 2n, 5n);
module_fn_118(p_t, "sysMkdir", 2n, 83n);
module_fn_118(p_t, "sysChdir", 1n, 80n);
module_fn_118(p_t, "sysRename", 2n, 82n);
module_fn_118(p_t, "sysPid", 0n, 39n);
module_fn_118(p_t, "sysEntries", 3n, 217n);
module_fn_118(p_t, "sysSocket", 3n, 41n);
module_fn_118(p_t, "sysBind", 3n, 49n);
module_fn_118(p_t, "sysAccept", 3n, 43n);
module_fn_118(p_t, "sysAccept4", 4n, 288n);
module_fn_118(p_t, "sysTime", 2n, 228n);
module_fn_118(p_t, "sysSleep", 2n, 35n);
module_fn_118(p_t, "sysAlarm", 1n, 37n);
module_fn_118(p_t, "sysRmdir", 1n, 84n);
module_fn_118(p_t, "sysFork", 0n, 57n);
module_fn_118(p_t, "sysExec", 3n, 59n);
module_fn_118(p_t, "sysWait", 4n, 61n);
let v2347 = rt_hasKey(p_t, "remote");
if (v2347) {
module_fn_118(p_t, "sysPipe", 2n, 293n);
module_fn_118(p_t, "sysDup", 2n, 33n);
module_fn_118(p_t, "sysKill", 2n, 62n);
}
}
function module_fn_120(p_t, p_name, p_count) {
let v2351 = rt_lookup(p_t, "imports");
let v2352 = v2351;
let v2353 = g_key("win", v2352);
rt_put(p_t, v2353, p_name);
let v2354 = rt_number(v2352);
let v2355 = rt_add(v2354, 1n);
let v2356 = rt_digits(v2355);
rt_put(p_t, "imports", v2356);
let v2357 = rt_hasKey(p_t, "arm");
if (v2357) {
let v2359 = rt_concat("iat", v2352);
module_fn_62(p_t, p_name, p_count, v2359);
return;
}
let v2360 = "4889442430";
let v2361 = g_cat("4883ec484c894424204c894c242831c0", v2360, "48894424384989c94989d04889f24889f9");
module_fn_114(p_t, p_name, p_count, v2361);
let v2362 = rt_concat("iat", v2352);
module_fn_88(p_t, "ff15", v2362, true);
module_fn_85(p_t, "4883c448c3");
}
function module_fn_121(p_t, p_name) {
let v2365 = rt_lookup(p_t, "imports");
let v2366 = v2365;
let v2367 = g_key("dll", v2366);
rt_put(p_t, v2367, p_name);
let v2368 = rt_lookup(p_t, "libraries");
let v2369 = rt_number(v2368);
let v2370 = rt_add(v2369, 1n);
let v2371 = rt_digits(v2370);
rt_put(p_t, "libraries", v2371);
}
function module_fn_122(p_t) {
rt_put(p_t, "imports", "0");
rt_put(p_t, "libraries", "0");
module_fn_121(p_t, "KERNEL32.dll");
module_fn_120(p_t, "VirtualAlloc", 4n);
module_fn_120(p_t, "ExitProcess", 1n);
module_fn_120(p_t, "ExitThread", 1n);
module_fn_120(p_t, "CreateThread", 6n);
module_fn_120(p_t, "GetExitCodeThread", 2n);
let v2374 = rt_hasKey(p_t, "arm");
if (v2374) {
module_fn_63(p_t, "threadEntry", "g_mapRange");
}
else {
module_fn_114(p_t, "threadEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_88(p_t, "e8", "g_mapRange", true);
module_fn_85(p_t, "415f5e5fc3");
}
module_fn_120(p_t, "GetStdHandle", 1n);
module_fn_120(p_t, "WriteFile", 5n);
module_fn_120(p_t, "ReadFile", 5n);
module_fn_120(p_t, "GetFileSizeEx", 2n);
module_fn_120(p_t, "GetCommandLineW", 0n);
module_fn_120(p_t, "GetModuleFileNameW", 3n);
module_fn_120(p_t, "MultiByteToWideChar", 6n);
module_fn_120(p_t, "WideCharToMultiByte", 6n);
module_fn_120(p_t, "CreateFileW", 6n);
module_fn_120(p_t, "CloseHandle", 1n);
module_fn_120(p_t, "DeleteFileW", 1n);
module_fn_120(p_t, "GetFileAttributesW", 1n);
module_fn_120(p_t, "CreateDirectoryW", 2n);
module_fn_120(p_t, "SetCurrentDirectoryW", 1n);
module_fn_120(p_t, "GetFullPathNameW", 4n);
module_fn_120(p_t, "MoveFileExW", 3n);
module_fn_120(p_t, "GetCurrentProcessId", 0n);
module_fn_120(p_t, "FindFirstFileW", 2n);
module_fn_120(p_t, "FindNextFileW", 2n);
module_fn_120(p_t, "FindClose", 1n);
module_fn_120(p_t, "GetLastError", 0n);
module_fn_120(p_t, "GetTickCount64", 0n);
module_fn_120(p_t, "Sleep", 1n);
module_fn_120(p_t, "GetTempPathW", 2n);
module_fn_120(p_t, "RemoveDirectoryW", 1n);
module_fn_120(p_t, "WaitForSingleObject", 2n);
module_fn_120(p_t, "GetExitCodeProcess", 2n);
module_fn_120(p_t, "TerminateProcess", 2n);
let v2377 = rt_lookup(p_t, "imports");
let v2378 = v2377;
let v2379 = g_key("win", v2378);
rt_put(p_t, v2379, "CreateProcessW");
let v2380 = rt_number(v2378);
let v2381 = rt_add(v2380, 1n);
let v2382 = rt_digits(v2381);
rt_put(p_t, "imports", v2382);
let v2383 = rt_hasKey(p_t, "arm");
if (v2383) {
module_fn_64(p_t, v2378);
}
else {
module_fn_114(p_t, "startProcess", 3n, "4883ec58488974244048895424484889f931d24531c04531c948c744242001000000488954242848895424304889542438");
let v2386 = rt_concat("iat", v2378);
module_fn_88(p_t, "ff15", v2386, true);
module_fn_85(p_t, "4883c458c3");
}
module_fn_120(p_t, "VirtualFree", 3n);
let v2387 = rt_hasKey(p_t, "fetchHost");
if (v2387) {
module_fn_120(p_t, "GetSystemTimeAsFileTime", 1n);
module_fn_120(p_t, "GetEnvironmentVariableW", 3n);
let v2389 = rt_hasKey(p_t, "arm");
if (v2389) {
module_fn_63(p_t, "requestEntry", "g_requestWorker");
}
else {
module_fn_114(p_t, "requestEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_88(p_t, "e8", "g_requestWorker", true);
module_fn_85(p_t, "415f5e5fc3");
}
module_fn_121(p_t, "CRYPT32.dll");
module_fn_120(p_t, "CertOpenSystemStoreW", 2n);
module_fn_120(p_t, "CertEnumCertificatesInStore", 2n);
module_fn_120(p_t, "CertFreeCertificateContext", 1n);
module_fn_120(p_t, "CertCloseStore", 2n);
}
}
function module_fn_123(p_s) {
let v2394 = rt_dictionary();
let v2395 = v2394;
let v2396 = 0n;
while (true) {
let v2397 = rt_bytes(p_s);
if (!((v2396<v2397))) break;
let v2399 = rt_byteAt(p_s, v2396);
let v2400 = module_fn_81(v2399);
rt_pushText(v2395, v2400);
let v2401 = rt_add(v2396, 1n);
v2396 = v2401;
}
let v2402 = rt_finish(v2395);
return v2402;
}
function module_fn_124(p_s, p_n) {
let v2405 = rt_bytes(p_s);
let v2406 = rt_mul(p_n, 2n);
if ((v2405>v2406)) {
rt_fail("invalid freestanding image layout");
}
let v2408 = rt_bytes(p_s);
let v2409 = rt_div(v2408, 2n);
let v2410 = rt_sub(p_n, v2409);
let v2411 = module_fn_82(0n, v2410);
let v2412 = rt_concat(p_s, v2411);
return v2412;
}
function module_fn_125(p_n) {
let v2415 = rt_add(p_n, 4095n);
let v2416 = rt_div(v2415, 4096n);
let v2417 = rt_mul(v2416, 4096n);
return v2417;
}
function module_fn_126(p_n) {
let v2420 = rt_add(p_n, 511n);
let v2421 = rt_div(v2420, 512n);
let v2422 = rt_mul(v2421, 512n);
return v2422;
}
function module_fn_127(p_name, p_size, p_rva, p_file, p_flags) {
let v2425 = module_fn_123(p_name);
let v2426 = module_fn_124(v2425, 8n);
let v2427 = module_fn_111(p_size);
let v2428 = module_fn_111(p_rva);
let v2429 = g_cat(v2426, v2427, v2428);
let v2430 = v2429;
let v2431 = module_fn_126(p_size);
let v2432 = module_fn_111(v2431);
let v2433 = module_fn_111(p_file);
let v2434 = g_cat(v2430, v2432, v2433);
let v2435 = module_fn_124(v2434, 36n);
let v2436 = rt_concat(v2435, p_flags);
return v2436;
}
function module_fn_128(p_t, p_out) {
let v2439 = module_fn_112(p_t);
let v2440 = v2439;
let v2441 = module_fn_125(v2440);
let v2442 = rt_add(4096n, v2441);
let v2443 = v2442;
let v2444 = rt_lookup(p_t, "imports");
let v2445 = rt_number(v2444);
let v2446 = v2445;
let v2447 = rt_lookup(p_t, "libraries");
let v2448 = rt_number(v2447);
let v2449 = v2448;
let v2450 = rt_add(v2449, 1n);
let v2451 = rt_mul(v2450, 20n);
let v2452 = rt_add(v2451, 7n);
let v2453 = rt_div(v2452, 8n);
let v2454 = rt_mul(v2453, 8n);
let v2455 = v2454;
let v2456 = rt_add(v2443, v2455);
let v2457 = v2456;
let v2458 = rt_add(v2446, v2449);
let v2459 = rt_mul(v2458, 8n);
let v2460 = rt_add(v2457, v2459);
let v2461 = v2460;
let v2462 = rt_dictionary();
let v2463 = v2462;
let v2464 = rt_add(v2446, v2449);
let v2465 = rt_mul(v2464, 8n);
let v2466 = rt_add(v2461, v2465);
let v2467 = v2466;
let v2468 = rt_dictionary();
let v2469 = v2468;
let v2470 = rt_dictionary();
let v2471 = v2470;
let v2472 = 0n;
let v2473 = 0n;
while (true) {
if (!((v2472<v2446))) break;
let v2475 = rt_digits(v2472);
let v2476 = v2475;
let v2477 = g_key("dll", v2476);
let v2478 = rt_lookup(p_t, v2477);
let v2479 = v2478;
if (!rt_eq(v2479, "")) {
if ((v2472>0n)) {
let v2482 = module_fn_82(0n, 8n);
rt_pushText(v2469, v2482);
let v2483 = rt_add(v2473, 8n);
v2473 = v2483;
}
let v2484 = rt_add(v2457, v2473);
let v2485 = module_fn_111(v2484);
let v2486 = module_fn_124(v2485, 12n);
let v2487 = module_fn_111(v2467);
let v2488 = rt_add(v2461, v2473);
let v2489 = module_fn_111(v2488);
let v2490 = g_cat(v2486, v2487, v2489);
rt_pushText(v2471, v2490);
let v2491 = rt_bytes(v2479);
let v2492 = rt_add(v2491, 2n);
let v2493 = rt_div(v2492, 2n);
let v2494 = rt_mul(v2493, 2n);
let v2495 = v2494;
let v2496 = module_fn_123(v2479);
let v2497 = module_fn_124(v2496, v2495);
rt_pushText(v2463, v2497);
let v2498 = rt_add(v2467, v2495);
v2467 = v2498;
}
let v2499 = rt_concat("iat", v2476);
let v2500 = rt_add(v2461, v2473);
let v2501 = rt_sub(v2500, 4096n);
let v2502 = rt_digits(v2501);
module_fn_86(p_t, v2499, v2502);
let v2503 = module_fn_82(v2467, 8n);
rt_pushText(v2469, v2503);
let v2504 = g_key("win", v2476);
let v2505 = rt_lookup(p_t, v2504);
let v2506 = v2505;
let v2507 = rt_bytes(v2506);
let v2508 = rt_add(v2507, 4n);
let v2509 = rt_div(v2508, 2n);
let v2510 = rt_mul(v2509, 2n);
let v2511 = v2510;
let v2512 = module_fn_123(v2506);
let v2513 = rt_concat("0000", v2512);
let v2514 = module_fn_124(v2513, v2511);
rt_pushText(v2463, v2514);
let v2515 = rt_add(v2467, v2511);
v2467 = v2515;
let v2516 = rt_add(v2473, 8n);
v2473 = v2516;
let v2517 = rt_add(v2472, 1n);
v2472 = v2517;
}
let v2518 = module_fn_82(0n, 8n);
rt_pushText(v2469, v2518);
let v2519 = rt_sub(v2467, v2443);
let v2520 = rt_add(v2519, 3n);
let v2521 = rt_div(v2520, 4n);
let v2522 = rt_mul(v2521, 4n);
let v2523 = v2522;
let v2524 = rt_add(v2523, 12n);
let v2525 = v2524;
let v2526 = rt_finish(v2471);
let v2527 = module_fn_124(v2526, v2455);
let v2528 = v2527;
let v2529 = rt_finish(v2469);
let v2530 = v2529;
let v2531 = rt_finish(v2463);
let v2532 = rt_concat(v2530, v2531);
let v2533 = g_cat(v2528, v2530, v2532);
let v2534 = module_fn_124(v2533, v2523);
let v2535 = v2534;
let v2536 = rt_concat(v2535, "001000000c00000000000000");
let v2537 = module_fn_126(v2525);
let v2538 = module_fn_124(v2536, v2537);
let v2539 = v2538;
let v2540 = rt_dictionary();
let v2541 = v2540;
let v2542 = module_fn_124("4d5a", 60n);
let v2543 = module_fn_111(128n);
let v2544 = module_fn_124(v2543, 68n);
let v2545 = rt_concat(v2542, v2544);
rt_pushText(v2541, v2545);
let v2546 = rt_hasKey(p_t, "arm");
if (v2546) {
rt_pushText(v2541, "5045000064aa0200000000000000000000000000f0002200");
}
else {
rt_pushText(v2541, "5045000064860200000000000000000000000000f0002200");
}
let v2549 = module_fn_126(v2440);
let v2550 = module_fn_111(v2549);
let v2551 = module_fn_126(v2525);
let v2552 = module_fn_111(v2551);
let v2553 = g_cat("0b020100", v2550, v2552);
rt_pushText(v2541, v2553);
rt_pushText(v2541, "00000000001000000010000000000040010000000010000000020000");
rt_pushText(v2541, "06000000000000000600000000000000");
let v2554 = module_fn_125(v2525);
let v2555 = rt_add(v2443, v2554);
let v2556 = module_fn_111(v2555);
rt_pushText(v2541, v2556);
rt_pushText(v2541, "000200000000000003006001");
rt_pushText(v2541, "0000000100000000000001000000000000001000000000000010000000000000");
rt_pushText(v2541, "00000000100000000000000000000000");
let v2557 = module_fn_111(v2443);
let v2558 = rt_add(v2449, 1n);
let v2559 = rt_mul(v2558, 20n);
let v2560 = module_fn_111(v2559);
let v2561 = rt_concat(v2557, v2560);
rt_pushText(v2541, v2561);
let v2562 = module_fn_82(0n, 24n);
rt_pushText(v2541, v2562);
let v2563 = rt_add(v2443, v2523);
let v2564 = module_fn_111(v2563);
let v2565 = module_fn_111(12n);
let v2566 = rt_concat(v2564, v2565);
rt_pushText(v2541, v2566);
let v2567 = module_fn_82(0n, 48n);
rt_pushText(v2541, v2567);
let v2568 = module_fn_111(v2461);
let v2569 = rt_add(v2446, v2449);
let v2570 = rt_mul(v2569, 8n);
let v2571 = module_fn_111(v2570);
let v2572 = rt_concat(v2568, v2571);
rt_pushText(v2541, v2572);
let v2573 = module_fn_82(0n, 24n);
rt_pushText(v2541, v2573);
let v2574 = module_fn_127(".text", v2440, 4096n, 512n, "20000060");
rt_pushText(v2541, v2574);
let v2575 = module_fn_126(v2440);
let v2576 = rt_add(512n, v2575);
let v2577 = module_fn_127(".idata", v2525, v2443, v2576, "400000c0");
rt_pushText(v2541, v2577);
let v2578 = rt_finish(v2541);
let v2579 = v2578;
let v2580 = rt_bytes(v2579);
if ((v2580!=944n)) {
rt_fail("incorrect PE header size");
}
let v2582 = module_fn_124(v2579, 512n);
rt_pushText(p_out, v2582);
let v2583 = module_fn_126(v2440);
let v2584 = rt_sub(v2583, v2440);
let v2585 = module_fn_82(0n, v2584);
let v2586 = rt_concat(v2585, v2539);
return v2586;
}
function module_fn_129(p_t, p_out) {
let v2589 = module_fn_112(p_t);
let v2590 = rt_add(v2589, 176n);
let v2591 = module_fn_82(v2590, 8n);
let v2592 = v2591;
let v2593 = rt_hasKey(p_t, "arm");
if (v2593) {
rt_pushText(p_out, "7f454c460201010000000000000000000300b70001000000");
}
else {
rt_pushText(p_out, "7f454c4602010100000000000000000003003e0001000000");
}
rt_pushText(p_out, "b0000000000000004000000000000000000000000000000000000000");
rt_pushText(p_out, "4000380002000000000000000100000005000000");
let v2596 = module_fn_82(0n, 24n);
rt_pushText(p_out, v2596);
let v2597 = rt_concat(v2592, v2592);
rt_pushText(p_out, v2597);
rt_pushText(p_out, "001000000000000051e5746406000000");
let v2598 = module_fn_82(0n, 40n);
rt_pushText(p_out, v2598);
rt_pushText(p_out, "1000000000000000");
}
function module_fn_130(p_t, p_name, p_args) {
let v2601 = rt_hasKey(p_t, "darwin");
if (v2601) {
let v2603 = rt_hasKey(p_t, "sqliteStart");
if ((!v2603)) {
let v2605 = rt_lookup(p_t, "machImports");
rt_put(p_t, "sqliteStart", v2605);
}
let v2606 = rt_eq(p_name, "sqlite3_errmsg");
if (!v2606) {
v2606 = rt_eq(p_name, "sqlite3_column_name"); }
let v2607 = v2606;
if (!v2607) {
v2607 = rt_eq(p_name, "sqlite3_column_text"); }
let v2608 = v2607;
if (!v2608) {
v2608 = rt_eq(p_name, "sqlite3_bind_parameter_name"); }
let v2609 = v2608;
module_fn_76(p_t, p_name, p_args, p_name, (!v2609));
return;
}
let v2610 = rt_hasKey(p_t, "imports");
if (v2610) {
module_fn_120(p_t, p_name, p_args);
return;
}
let v2612 = rt_lookup(p_t, "symbols");
let v2613 = v2612;
let v2614 = g_key("api", v2613);
rt_put(p_t, v2614, p_name);
let v2615 = rt_number(v2613);
let v2616 = rt_add(v2615, 1n);
let v2617 = rt_digits(v2616);
rt_put(p_t, "symbols", v2617);
let v2618 = rt_hasKey(p_t, "arm");
if (v2618) {
let v2620 = rt_concat("got", v2613);
module_fn_62(p_t, p_name, p_args, v2620);
return;
}
module_fn_114(p_t, p_name, p_args, "31c0");
let v2621 = rt_concat("got", v2613);
module_fn_88(p_t, "ff25", v2621, true);
}
function module_fn_131(p_t, p_win64) {
if (p_win64) {
module_fn_121(p_t, "winsqlite3.dll");
}
else {
rt_put(p_t, "library", "libsqlite3.so.0");
rt_put(p_t, "symbols", "0");
}
module_fn_130(p_t, "sqlite3_open", 2n);
module_fn_130(p_t, "sqlite3_close", 1n);
module_fn_130(p_t, "sqlite3_busy_timeout", 2n);
module_fn_130(p_t, "sqlite3_errmsg", 1n);
module_fn_130(p_t, "sqlite3_prepare_v2", 5n);
module_fn_130(p_t, "sqlite3_bind_parameter_count", 1n);
module_fn_130(p_t, "sqlite3_bind_parameter_name", 2n);
module_fn_130(p_t, "sqlite3_bind_null", 2n);
module_fn_130(p_t, "sqlite3_bind_text", 5n);
module_fn_130(p_t, "sqlite3_bind_int64", 3n);
module_fn_130(p_t, "sqlite3_step", 1n);
module_fn_130(p_t, "sqlite3_column_count", 1n);
module_fn_130(p_t, "sqlite3_column_name", 2n);
module_fn_130(p_t, "sqlite3_column_type", 2n);
module_fn_130(p_t, "sqlite3_column_bytes", 2n);
module_fn_130(p_t, "sqlite3_column_text", 2n);
module_fn_130(p_t, "sqlite3_finalize", 1n);
module_fn_130(p_t, "sqlite3_total_changes", 1n);
}
function module_fn_132(p_n) {
let v2628 = module_fn_82(p_n, 8n);
return v2628;
}
function module_fn_133(p_kind, p_flags, p_start, p_size, p_align) {
let v2631 = module_fn_132(p_start);
let v2632 = v2631;
let v2633 = module_fn_132(p_size);
let v2634 = v2633;
let v2635 = module_fn_111(p_kind);
let v2636 = module_fn_111(p_flags);
let v2637 = g_cat(v2632, v2632, v2632);
let v2638 = g_cat(v2635, v2636, v2637);
let v2639 = module_fn_132(p_align);
let v2640 = g_cat(v2634, v2634, v2639);
let v2641 = rt_concat(v2638, v2640);
return v2641;
}
function module_fn_134(p_k, p_v) {
let v2644 = module_fn_132(p_k);
let v2645 = module_fn_132(p_v);
let v2646 = rt_concat(v2644, v2645);
return v2646;
}
function module_fn_135(p_t, p_out) {
let v2649 = rt_lookup(p_t, "symbols");
let v2650 = rt_number(v2649);
let v2651 = v2650;
let v2652 = module_fn_112(p_t);
let v2653 = rt_add(512n, v2652);
let v2654 = v2653;
let v2655 = module_fn_125(v2654);
let v2656 = v2655;
let v2657 = 6n;
let v2658 = rt_hasKey(p_t, "arm");
if (v2658) {
let v2660 = rt_add(v2654, 65535n);
let v2661 = rt_div(v2660, 65536n);
let v2662 = rt_mul(v2661, 65536n);
v2656 = v2662;
v2657 = 1025n;
}
let v2663 = rt_mul(12n, 16n);
let v2664 = v2663;
let v2665 = rt_add(v2656, v2664);
let v2666 = v2665;
let v2667 = rt_mul(v2651, 8n);
let v2668 = rt_add(v2666, v2667);
let v2669 = v2668;
let v2670 = rt_mul(v2651, 24n);
let v2671 = rt_add(v2669, v2670);
let v2672 = v2671;
let v2673 = rt_add(v2651, 1n);
let v2674 = rt_mul(v2673, 24n);
let v2675 = rt_add(v2672, v2674);
let v2676 = v2675;
let v2677 = rt_add(v2651, 4n);
let v2678 = rt_mul(v2677, 4n);
let v2679 = rt_add(v2676, v2678);
let v2680 = v2679;
let v2681 = rt_dictionary();
let v2682 = v2681;
let v2683 = rt_dictionary();
let v2684 = v2683;
let v2685 = rt_dictionary();
let v2686 = v2685;
let v2687 = rt_dictionary();
let v2688 = v2687;
let v2689 = module_fn_111(1n);
let v2690 = rt_add(v2651, 1n);
let v2691 = module_fn_111(v2690);
let v2692 = module_fn_111(1n);
let v2693 = g_cat(v2689, v2691, v2692);
rt_pushText(v2688, v2693);
let v2694 = module_fn_111(0n);
rt_pushText(v2688, v2694);
let v2695 = module_fn_82(0n, 24n);
rt_pushText(v2684, v2695);
let v2696 = rt_lookup(p_t, "library");
let v2697 = v2696;
let v2698 = module_fn_123(v2697);
let v2699 = g_cat("00", v2698, "00");
rt_pushText(v2682, v2699);
let v2700 = rt_bytes(v2697);
let v2701 = rt_add(v2700, 2n);
let v2702 = v2701;
let v2703 = 0n;
while (true) {
if (!((v2703<v2651))) break;
let v2705 = rt_digits(v2703);
let v2706 = v2705;
let v2707 = g_key("api", v2706);
let v2708 = rt_lookup(p_t, v2707);
let v2709 = v2708;
let v2710 = rt_mul(v2703, 8n);
let v2711 = rt_add(v2666, v2710);
let v2712 = v2711;
let v2713 = rt_concat("got", v2706);
let v2714 = rt_sub(v2712, 512n);
let v2715 = rt_digits(v2714);
module_fn_86(p_t, v2713, v2715);
let v2716 = module_fn_132(v2712);
let v2717 = module_fn_111(v2657);
let v2718 = rt_add(v2703, 1n);
let v2719 = module_fn_111(v2718);
let v2720 = rt_concat(v2717, v2719);
let v2721 = module_fn_132(0n);
let v2722 = g_cat(v2716, v2720, v2721);
rt_pushText(v2686, v2722);
let v2723 = module_fn_111(v2702);
let v2724 = module_fn_82(0n, 16n);
let v2725 = g_cat(v2723, "12000000", v2724);
rt_pushText(v2684, v2725);
let v2726 = module_fn_123(v2709);
let v2727 = rt_concat(v2726, "00");
rt_pushText(v2682, v2727);
let v2728 = rt_bytes(v2709);
let v2729 = rt_add(v2728, 1n);
let v2730 = rt_add(v2702, v2729);
v2702 = v2730;
let v2731 = rt_add(v2703, 1n);
if ((v2731<v2651)) {
let v2733 = rt_add(v2703, 2n);
let v2734 = module_fn_111(v2733);
rt_pushText(v2688, v2734);
}
else {
let v2736 = module_fn_111(0n);
rt_pushText(v2688, v2736);
}
let v2737 = rt_add(v2703, 1n);
v2703 = v2737;
}
let v2738 = rt_add(v2680, v2702);
let v2739 = rt_sub(v2738, v2656);
let v2740 = v2739;
let v2741 = rt_dictionary();
let v2742 = v2741;
let v2743 = rt_hasKey(p_t, "arm");
if (v2743) {
rt_pushText(v2742, "7f454c460201010000000000000000000300b70001000000");
}
else {
rt_pushText(v2742, "7f454c4602010100000000000000000003003e0001000000");
}
let v2746 = module_fn_134(512n, 64n);
let v2747 = module_fn_82(0n, 12n);
let v2748 = rt_concat(v2746, v2747);
rt_pushText(v2742, v2748);
rt_pushText(v2742, "400038000700000000000000");
let v2749 = module_fn_133(6n, 4n, 64n, 392n, 8n);
rt_pushText(v2742, v2749);
let v2750 = module_fn_133(3n, 4n, 456n, 56n, 1n);
rt_pushText(v2742, v2750);
let v2751 = module_fn_133(1n, 5n, 0n, v2654, 4096n);
rt_pushText(v2742, v2751);
let v2752 = module_fn_133(1n, 6n, v2656, v2740, 4096n);
rt_pushText(v2742, v2752);
let v2753 = module_fn_133(2n, 6n, v2656, v2664, 8n);
rt_pushText(v2742, v2753);
let v2754 = module_fn_133(1685382481n, 6n, 0n, 0n, 16n);
rt_pushText(v2742, v2754);
let v2755 = module_fn_133(1685382482n, 4n, v2656, v2740, 1n);
rt_pushText(v2742, v2755);
let v2756 = "/lib64/ld-linux-x86-64.so.2";
let v2757 = rt_hasKey(p_t, "clientHelper");
let v2758 = (!v2757);
if (v2758) {
let v2759 = rt_machineTarget();
v2758 = rt_eq(v2759, "--linux-x64"); }
let v2760 = v2758;
if (v2760) {
let v2761 = rt_hostKind("/lib/ld-musl-x86_64.so.1");
v2760 = !rt_eq(v2761, ""); }
let v2762 = v2760;
if (v2762) {
let v2763 = rt_hostKind("/lib64/ld-linux-x86-64.so.2");
v2762 = rt_eq(v2763, ""); }
if (v2762) {
v2756 = "/lib/ld-musl-x86_64.so.1";
}
let v2765 = rt_hasKey(p_t, "arm");
if (v2765) {
v2756 = "/lib/ld-linux-aarch64.so.1";
let v2767 = rt_hasKey(p_t, "clientHelper");
let v2768 = (!v2767);
if (v2768) {
let v2769 = rt_machineTarget();
v2768 = rt_eq(v2769, "--linux-arm64"); }
let v2770 = v2768;
if (v2770) {
let v2771 = rt_hostKind("/lib/ld-musl-aarch64.so.1");
v2770 = !rt_eq(v2771, ""); }
let v2772 = v2770;
if (v2772) {
let v2773 = rt_hostKind(v2756);
v2772 = rt_eq(v2773, ""); }
if (v2772) {
v2756 = "/lib/ld-musl-aarch64.so.1";
}
}
let v2775 = module_fn_123(v2756);
let v2776 = module_fn_124(v2775, 56n);
rt_pushText(v2742, v2776);
let v2777 = rt_finish(v2742);
let v2778 = rt_bytes(v2777);
if ((v2778!=1024n)) {
rt_fail("incorrect ELF header size");
}
let v2780 = rt_finish(v2742);
rt_pushText(p_out, v2780);
let v2781 = rt_dictionary();
let v2782 = v2781;
let v2783 = rt_sub(v2656, v2654);
let v2784 = v2783;
while (true) {
if (!((v2784>=64n))) break;
let v2786 = module_fn_82(0n, 64n);
rt_pushText(v2782, v2786);
let v2787 = rt_sub(v2784, 64n);
v2784 = v2787;
}
let v2788 = module_fn_82(0n, v2784);
rt_pushText(v2782, v2788);
let v2789 = module_fn_134(1n, 1n);
rt_pushText(v2782, v2789);
let v2790 = module_fn_134(4n, v2676);
let v2791 = module_fn_134(5n, v2680);
let v2792 = rt_concat(v2790, v2791);
rt_pushText(v2782, v2792);
let v2793 = module_fn_134(6n, v2672);
let v2794 = module_fn_134(10n, v2702);
let v2795 = module_fn_134(11n, 24n);
let v2796 = g_cat(v2793, v2794, v2795);
rt_pushText(v2782, v2796);
let v2797 = module_fn_134(7n, v2669);
let v2798 = rt_mul(v2651, 24n);
let v2799 = module_fn_134(8n, v2798);
let v2800 = module_fn_134(9n, 24n);
let v2801 = g_cat(v2797, v2799, v2800);
rt_pushText(v2782, v2801);
let v2802 = module_fn_134(24n, 0n);
let v2803 = module_fn_134(1879048187n, 1n);
let v2804 = module_fn_134(0n, 0n);
let v2805 = g_cat(v2802, v2803, v2804);
rt_pushText(v2782, v2805);
let v2806 = rt_mul(v2651, 8n);
let v2807 = module_fn_82(0n, v2806);
rt_pushText(v2782, v2807);
let v2808 = rt_finish(v2686);
rt_pushText(v2782, v2808);
let v2809 = rt_finish(v2684);
rt_pushText(v2782, v2809);
let v2810 = rt_finish(v2688);
rt_pushText(v2782, v2810);
let v2811 = rt_finish(v2682);
rt_pushText(v2782, v2811);
let v2812 = rt_finish(v2782);
return v2812;
}
function module_fn_136(p_t, p_win64) {
if (p_win64) {
module_fn_121(p_t, "WS2_32.dll");
module_fn_120(p_t, "WSAStartup", 2n);
let v2816 = rt_hasKey(p_t, "fetchHost");
if (v2816) {
module_fn_120(p_t, "getaddrinfo", 4n);
module_fn_120(p_t, "freeaddrinfo", 1n);
}
module_fn_120(p_t, "socket", 3n);
module_fn_120(p_t, "setsockopt", 5n);
module_fn_120(p_t, "bind", 3n);
module_fn_120(p_t, "listen", 2n);
module_fn_120(p_t, "accept", 3n);
module_fn_120(p_t, "connect", 3n);
module_fn_120(p_t, "getsockname", 3n);
module_fn_120(p_t, "closesocket", 1n);
module_fn_120(p_t, "recv", 4n);
module_fn_120(p_t, "send", 4n);
module_fn_120(p_t, "WSAPoll", 3n);
module_fn_120(p_t, "ioctlsocket", 3n);
module_fn_120(p_t, "getsockopt", 5n);
module_fn_120(p_t, "WSAGetLastError", 0n);
}
else {
module_fn_118(p_t, "sysListen", 2n, 50n);
module_fn_118(p_t, "sysConnect", 3n, 42n);
module_fn_118(p_t, "sysName", 3n, 51n);
module_fn_118(p_t, "sysSend", 6n, 44n);
module_fn_118(p_t, "sysPoll", 3n, 7n);
module_fn_118(p_t, "sysFlags", 3n, 72n);
module_fn_118(p_t, "sysOption", 5n, 55n);
}
}
function module_fn_137(p_t, p_out, p_paths) {
let v2821 = module_fn_299(p_paths, " ");
let v2822 = v2821;
let v2823 = 0n;
while (true) {
let v2824 = module_fn_296(v2822);
if (!((v2823<v2824))) break;
let v2826 = module_fn_298(v2822, v2823);
let v2827 = v2826;
let v2828 = g_kit(p_t, v2827);
let v2829 = v2828;
let v2830 = rt_dictionary();
let v2831 = v2830;
let v2832 = 0n;
while (true) {
let v2833 = rt_bytes(v2829);
if (!((v2832<v2833))) break;
let v2835 = rt_byteAt(v2829, v2832);
let v2836 = rt_digits(v2835);
let v2837 = g_key("hex", v2836);
let v2838 = rt_lookup(p_t, v2837);
rt_pushText(v2831, v2838);
let v2839 = rt_add(v2832, 1n);
v2832 = v2839;
}
let v2840 = module_fn_112(p_t);
let v2841 = rt_digits(v2840);
let v2842 = rt_concat("asset", v2841);
let v2843 = v2842;
module_fn_114(p_t, v2843, 0n, "");
let v2844 = rt_hasKey(p_t, "arm");
if (v2844) {
module_fn_57(p_t, v2843, 9n);
module_fn_85(p_t, "c0035fd6");
}
else {
module_fn_88(p_t, "488d05", v2843, true);
module_fn_85(p_t, "c3");
}
module_fn_87(p_t, v2843);
let v2847 = rt_finish(v2831);
let v2848 = rt_concat(v2847, "00");
module_fn_85(p_t, v2848);
let v2849 = rt_hasKey(p_t, "arm");
if (v2849) {
let v2851 = module_fn_112(p_t);
let v2852 = rt_rem(v2851, 4n);
let v2853 = rt_sub(4n, v2852);
let v2854 = rt_rem(v2853, 4n);
let v2855 = module_fn_82(0n, v2854);
module_fn_85(p_t, v2855);
}
let v2856 = g_cat("if rt_eq(file,ptr(\"", v2827, "\")) { return ");
rt_pushText(p_out, v2856);
let v2857 = rt_concat(v2843, "(); }\n");
rt_pushText(p_out, v2857);
let v2858 = rt_add(v2823, 1n);
v2823 = v2858;
}
}
function module_fn_138(p_t, p_app) {
let v2861 = rt_dictionary();
let v2862 = v2861;
rt_pushText(v2862, "fn bundled(file: Int) -> Int {\n");
let v2863 = rt_hasKey(p_app, "kitResource");
if (v2863) {
let v2865 = "full";
let v2866 = rt_hasKey(p_app, "standalone");
if (v2866) {
v2865 = "standalone";
}
let v2868 = rt_hasKey(p_t, "arm");
if (v2868) {
let v2870 = module_fn_112(p_t);
let v2871 = rt_rem(v2870, 4n);
let v2872 = rt_sub(4n, v2871);
let v2873 = rt_rem(v2872, 4n);
let v2874 = module_fn_82(0n, v2873);
module_fn_85(p_t, v2874);
}
let v2875 = g_cat("if rt_eq(file,ptr(\"gran/profile\")) { return ptr(\"", v2865, "\"); }\n");
rt_pushText(v2862, v2875);
let v2876 = 0n;
while (true) {
if (!((v2876<256n))) break;
let v2878 = rt_digits(v2876);
let v2879 = g_key("hex", v2878);
let v2880 = module_fn_81(v2876);
rt_put(p_t, v2879, v2880);
let v2881 = rt_add(v2876, 1n);
v2876 = v2881;
}
module_fn_137(p_t, v2862, "selfhost/bare/linux_async.gran selfhost/bare/windows_async.gran selfhost/bare/offline.gran");
module_fn_137(p_t, v2862, "selfhost/bare/hashes.gran selfhost/bare/aes.gran selfhost/bare/limbs.gran selfhost/bare/curves.gran selfhost/bare/rsa.gran selfhost/bare/x509.gran selfhost/bare/tls_client.gran selfhost/bare/tls_sign.gran");
module_fn_137(p_t, v2862, "selfhost/bare/tls.gran selfhost/bare/tls_server.gran selfhost/bare/plain.gran selfhost/std/https.gran");
module_fn_137(p_t, v2862, "selfhost/bare/linux_fetch.gran selfhost/bare/linux_transport.gran selfhost/bare/wire_http.gran");
module_fn_137(p_t, v2862, "selfhost/bare/database.gran selfhost/bare/connections.gran selfhost/bare/channels.gran selfhost/bare/redis.gran");
module_fn_137(p_t, v2862, "selfhost/macho.gran selfhost/bare/darwin.gran selfhost/bare/darwin_net.gran selfhost/bare/darwin_socket.gran selfhost/arm.gran selfhost/compiler.gran selfhost/project.gran selfhost/elf.gran selfhost/wasm.gran selfhost/machine.gran");
module_fn_137(p_t, v2862, "selfhost/image.gran selfhost/freestanding.gran selfhost/bare/core.gran selfhost/bare/http.gran");
module_fn_137(p_t, v2862, "selfhost/bare/linux.gran selfhost/bare/linux_socket.gran selfhost/bare/numeric.gran selfhost/bare/streams.gran");
module_fn_137(p_t, v2862, "selfhost/bare/tasks.gran selfhost/bare/windows.gran selfhost/bare/windows_fetch.gran selfhost/bare/windows_socket.gran");
module_fn_137(p_t, v2862, "selfhost/std/sql.gran selfhost/std/kv.gran selfhost/std/algorithms.gran selfhost/std/async_io.gran selfhost/std/async_redis.gran selfhost/std/channel.gran selfhost/std/console.gran");
module_fn_137(p_t, v2862, "selfhost/std/csv.gran selfhost/std/desktop.gran selfhost/std/files.gran selfhost/std/graphs.gran");
module_fn_137(p_t, v2862, "selfhost/std/http.gran selfhost/std/http_stream.gran selfhost/std/json.gran selfhost/std/lists.gran");
module_fn_137(p_t, v2862, "selfhost/std/network.gran selfhost/std/numbers.gran selfhost/std/parallel.gran selfhost/std/redis.gran");
module_fn_137(p_t, v2862, "selfhost/std/server.gran selfhost/std/sqlite.gran selfhost/std/streams.gran selfhost/std/strings.gran");
module_fn_137(p_t, v2862, "selfhost/std/structures.gran selfhost/std/ws.gran granlang/core.js granlang/browser.js");
module_fn_137(p_t, v2862, "selfhost/values.js selfhost/wire.js");
}
rt_pushText(v2862, "return 0;\n}\n");
let v2882 = rt_finish(v2862);
return v2882;
}
function module_fn_139(p_t) {
module_fn_114(p_t, "wordAnd", 2n, "4889f84821f0c3");
module_fn_114(p_t, "wordOr", 2n, "4889f84809f0c3");
module_fn_114(p_t, "wordAdd", 2n, "488d0437c3");
module_fn_114(p_t, "wordSub", 2n, "4889f84829f0c3");
module_fn_114(p_t, "wordMul", 2n, "4889f8480fafc6c3");
module_fn_114(p_t, "shiftR", 2n, "4889f84889f148d3e8c3");
module_fn_114(p_t, "shiftL", 2n, "4889f84889f148d3e0c3");
module_fn_114(p_t, "ror32", 2n, "89f889f1d3c8c3");
module_fn_114(p_t, "ror64", 2n, "4889f889f148d3c8c3");
module_fn_114(p_t, "swap64", 1n, "4889f8480fc8c3");
module_fn_114(p_t, "swap32", 1n, "89f80fc8c3");
module_fn_114(p_t, "get32", 1n, "8b07c3");
module_fn_114(p_t, "put32", 2n, "8937c3");
}
function module_fn_140(p_t) {
let v2887 = rt_hasKey(p_t, "arm");
if (v2887) {
module_fn_65(p_t);
return;
}
module_fn_114(p_t, "macWord", 4n, "4889f048f7e24801c84883d2004803074883d2004889074889d0c3");
module_fn_114(p_t, "adcWord", 4n, "480fbae1004811d64889370f92c00fb6c0c3");
module_fn_114(p_t, "sbbWord", 4n, "480fbae1004819d64889370f92c00fb6c0c3");
module_fn_114(p_t, "cpuFlags", 0n, "53b8010000000fa289c85bc3");
module_fn_114(p_t, "aesAssist", 1n, "f30f6f07660f3adfc000660f70c0ff660f7ec0c3");
module_fn_114(p_t, "aesRound", 2n, "f30f6f07f30f6f0e660f38dcc1f30f7f07c3");
module_fn_114(p_t, "aesLast", 2n, "f30f6f07f30f6f0e660f38ddc1f30f7f07c3");
module_fn_114(p_t, "carryless", 3n, "66480f6ec666480f6eca660f3a44c100f30f7f07c3");
}
function module_fn_141(p_t, p_start, p_client) {
module_fn_140(p_t);
let v2891 = rt_hasKey(p_t, "imports");
if (v2891) {
module_fn_121(p_t, "bcrypt.dll");
module_fn_120(p_t, "BCryptGenRandom", 4n);
}
else {
let v2893 = rt_hasKey(p_t, "darwin");
if (v2893) {
module_fn_76(p_t, "randomBytes", 2n, "arc4random_buf", false);
}
else {
module_fn_118(p_t, "sysRandom", 3n, 318n);
}
}
let v2896 = "tls aes limbs curves rsa";
let v2897 = p_client;
if (v2897) {
let v2898 = rt_hasKey(p_t, "imports");
v2897 = v2898; }
if (v2897) {
let v2900 = rt_concat(v2896, " x509 tls_client");
v2896 = v2900;
let v2901 = rt_hasKey(p_t, "withListener");
if (v2901) {
let v2903 = rt_concat(v2896, " tls_sign");
v2896 = v2903;
}
}
else {
let v2904 = p_client;
if (v2904) {
let v2905 = rt_hasKey(p_t, "darwin");
v2904 = v2905; }
if (v2904) {
let v2907 = rt_concat(v2896, " x509 tls_client");
v2896 = v2907;
}
else {
if (p_client) {
rt_put(p_t, "clientHelper", "yes");
rt_put(p_t, "library", "libc.so.6");
rt_put(p_t, "symbols", "0");
module_fn_118(p_t, "sysConnect", 3n, 42n);
module_fn_118(p_t, "sysPoll", 3n, 7n);
module_fn_118(p_t, "sysFlags", 3n, 72n);
module_fn_118(p_t, "sysOption", 5n, 55n);
module_fn_130(p_t, "getaddrinfo", 4n);
module_fn_130(p_t, "freeaddrinfo", 1n);
let v2909 = rt_concat(v2896, " x509 tls_client");
v2896 = v2909;
}
else {
let v2911 = rt_concat(v2896, " tls_sign");
v2896 = v2911;
}
}
}
let v2912 = "fn tlsRandom() -> Int { let p=text(32); if sysRandom(p,32,0)!=32 { return 0; } return p; }";
let v2913 = rt_hasKey(p_t, "imports");
if (v2913) {
v2912 = "fn tlsRandom() -> Int { let p=text(32); if BCryptGenRandom(0,p,32,2)!=0 { return 0; } return p; }";
}
let v2915 = rt_hasKey(p_t, "darwin");
if (v2915) {
v2912 = "fn tlsRandom() -> Int { let p=text(32); randomBytes(p,32); return p; }";
}
g_lex(p_t, "entropy", v2912);
let v2917 = g_scan(p_t, "entropy", "", p_start, false);
let v2918 = v2917;
let v2919 = module_fn_299(v2896, " ");
let v2920 = v2919;
let v2921 = 0n;
while (true) {
let v2922 = module_fn_296(v2920);
if (!((v2921<v2922))) break;
let v2924 = module_fn_298(v2920, v2921);
let v2925 = g_cat("selfhost/bare/", v2924, ".gran");
let v2926 = v2925;
let v2927 = g_kit(p_t, v2926);
g_lex(p_t, v2926, v2927);
let v2928 = g_scan(p_t, v2926, "", v2918, false);
v2918 = v2928;
let v2929 = rt_add(v2921, 1n);
v2921 = v2929;
}
return v2918;
}
function module_fn_142(p_t) {
let v2932 = rt_dictionary();
let v2933 = v2932;
let v2934 = rt_lookup(p_t, "sourceRoot");
rt_put(v2933, "sourceRoot", v2934);
rt_put(v2933, "freestanding", "yes");
rt_put(v2933, "transport", "yes");
let v2935 = rt_hasKey(p_t, "arm");
if (v2935) {
rt_put(v2933, "arm", "yes");
rt_put(v2933, "imageOS", "--linux-arm64");
}
else {
rt_put(v2933, "imageOS", "--linux-x64");
}
let v2938 = rt_hasKey(p_t, "darwin");
if (v2938) {
rt_put(v2933, "darwin", "yes");
let v2940 = rt_lookup(p_t, "imageOS");
rt_put(v2933, "imageOS", v2940);
}
module_fn_89(v2933);
let v2941 = module_fn_143(v2933);
let v2942 = v2941;
let v2943 = rt_hasKey(p_t, "arm");
if (v2943) {
module_fn_114(p_t, "transportSize", 0n, "");
let v2945 = rt_bytes(v2942);
let v2946 = rt_div(v2945, 2n);
module_fn_54(p_t, 9n, v2946);
module_fn_85(p_t, "c0035fd6");
module_fn_114(p_t, "transportAddress", 0n, "49000010c0035fd6");
module_fn_85(p_t, v2942);
let v2947 = module_fn_112(p_t);
let v2948 = rt_rem(v2947, 4n);
let v2949 = rt_sub(4n, v2948);
let v2950 = rt_rem(v2949, 4n);
let v2951 = module_fn_82(0n, v2950);
module_fn_85(p_t, v2951);
return;
}
let v2952 = rt_bytes(v2942);
let v2953 = rt_div(v2952, 2n);
let v2954 = module_fn_111(v2953);
let v2955 = g_cat("b8", v2954, "c3");
module_fn_114(p_t, "transportSize", 0n, v2955);
module_fn_114(p_t, "transportAddress", 0n, "488d0501000000c3");
module_fn_85(p_t, v2942);
}
function module_fn_143(p_app) {
let v2958 = rt_dictionary();
let v2959 = v2958;
let v2960 = rt_lookup(p_app, "imageOS");
let v2961 = v2960;
let v2962 = rt_eq(v2961, "--windows-x64");
if (!v2962) {
v2962 = rt_eq(v2961, "--windows-arm64"); }
let v2963 = v2962;
let v2964 = rt_hasKey(p_app, "arm");
let v2965 = v2964;
if (v2965) {
rt_put(v2959, "arm", "yes");
}
rt_put(v2959, "raw", "yes");
rt_put(v2959, "imageOS", v2961);
let v2967 = rt_lookup(p_app, "sourceRoot");
rt_put(v2959, "sourceRoot", v2967);
rt_put(v2959, "machine", "yes");
rt_put(v2959, "image", "yes");
rt_put(v2959, "counter", "0");
let v2968 = module_fn_112(p_app);
let v2969 = rt_digits(v2968);
rt_put(v2959, "pc64", v2969);
rt_put(v2959, "fixups", "0");
module_fn_87(v2959, "bareEntry");
let v2970 = rt_hasKey(p_app, "darwin");
let v2971 = v2970;
let v2972 = v2971;
if (v2972) {
v2972 = v2965; }
if (v2972) {
module_fn_85(v2959, "ff8300d1e003002ae00700a9e20b00f9f30300911d0080d2");
}
else {
if (v2971) {
module_fn_85(v2959, "4883e4f04883ec2089ff48893c24488974240848895424104989e431ed");
}
else {
if (v2965) {
module_fn_85(v2959, "f30300911d0080d2");
}
else {
module_fn_85(v2959, "4989e44883e4f031ed");
}
}
}
module_fn_88(v2959, "e8", "g_reserve", true);
if (v2965) {
module_fn_85(v2959, "fc0309aae00313aa");
}
else {
module_fn_85(v2959, "4989c74c89e7");
}
module_fn_88(v2959, "e8", "g_setup", true);
let v2979 = rt_hasKey(p_app, "transport");
if (v2979) {
module_fn_88(v2959, "e8", "g_transferMain", true);
}
else {
let v2982 = rt_lookup(p_app, "address:g_main");
module_fn_86(v2959, "appMain", v2982);
module_fn_88(v2959, "e8", "appMain", true);
}
module_fn_88(v2959, "e8", "g_dispatch", true);
let v2983 = rt_hasKey(p_app, "serverHost");
let v2984 = v2983;
if (!v2984) {
let v2985 = rt_hasKey(p_app, "httpHost");
v2984 = v2985; }
let v2986 = v2984;
if (!v2986) {
let v2987 = rt_hasKey(p_app, "networkHost");
v2986 = v2987; }
let v2988 = v2986;
if (!v2988) {
let v2989 = rt_hasKey(p_app, "downloadHost");
v2988 = v2989; }
let v2990 = v2988;
if (!v2990) {
let v2991 = rt_hasKey(p_app, "redisHost");
v2990 = v2991; }
if (v2990) {
module_fn_88(v2959, "e8", "g_shutdownConnections", true);
}
if (v2965) {
module_fn_85(v2959, "000080d2");
}
else {
module_fn_85(v2959, "31ff");
}
module_fn_88(v2959, "e8", "g_stop", true);
if (v2965) {
module_fn_85(v2959, "000020d4");
module_fn_60(v2959);
}
else {
module_fn_85(v2959, "0f0b");
module_fn_117(v2959);
module_fn_139(v2959);
}
let v2997 = "selfhost/bare/linux.gran";
let v2998 = rt_hasKey(p_app, "networkHost");
let v2999 = v2998;
if (!v2999) {
let v3000 = rt_hasKey(p_app, "downloadHost");
v2999 = v3000; }
let v3001 = v2999;
if (!v3001) {
let v3002 = rt_hasKey(p_app, "httpHost");
v3001 = v3002; }
let v3003 = v3001;
let v3004 = rt_hasKey(p_app, "standalone");
let v3005 = v3004;
if (v3005) {
let v3006 = rt_hasKey(p_app, "sqliteHost");
v3005 = v3006; }
if (v3005) {
rt_fail("--standalone excludes the system SQLite engine. Use sql or kv for standalone storage or omit --standalone.");
}
let v3008 = rt_hasKey(p_app, "standalone");
let v3009 = (!v3008);
if (v3009) {
let v3010 = rt_hasKey(p_app, "fetchHost");
let v3011 = v3010;
if (!v3011) {
v3011 = v3003; }
v3009 = v3011; }
if (v3009) {
rt_put(v2959, "fetchHost", "yes");
}
let v3013 = v3003;
if (v3013) {
let v3014 = rt_hasKey(v2959, "fetchHost");
v3013 = v3014; }
if (v3013) {
rt_put(v2959, "remote", "yes");
}
if (v2963) {
module_fn_122(v2959);
v2997 = "selfhost/bare/windows.gran";
}
else {
if (v2971) {
v2997 = "selfhost/bare/darwin.gran";
rt_put(v2959, "darwin", "yes");
module_fn_77(v2959);
}
else {
module_fn_119(v2959);
}
}
let v3019 = "selfhost/bare/core.gran";
let v3020 = g_kit(v2959, v3019);
let v3021 = module_fn_138(v2959, p_app);
let v3022 = g_cat(v3020, "\n", v3021);
g_lex(v2959, v3019, v3022);
let v3023 = g_scan(v2959, v3019, "", 0n, false);
let v3024 = v3023;
let v3025 = "selfhost/bare/numeric.gran";
let v3026 = g_kit(v2959, v3025);
g_lex(v2959, v3025, v3026);
let v3027 = g_scan(v2959, v3025, "", v3024, false);
let v3028 = v3027;
let v3029 = "selfhost/bare/hashes.gran";
let v3030 = g_kit(v2959, v3029);
g_lex(v2959, v3029, v3030);
let v3031 = g_scan(v2959, v3029, "", v3028, false);
let v3032 = v3031;
let v3033 = "selfhost/bare/tasks.gran";
let v3034 = g_kit(v2959, v3033);
let v3035 = v3034;
let v3036 = (!v3003);
if (v3036) {
let v3037 = rt_hasKey(p_app, "serverHost");
v3036 = (!v3037); }
let v3038 = v3036;
if (v3038) {
let v3039 = rt_hasKey(p_app, "redisHost");
v3038 = (!v3039); }
if (v3038) {
let v3041 = rt_concat(v3035, "\nfn progressIO() -> Bool { return false; }\n");
v3035 = v3041;
}
g_lex(v2959, v3033, v3035);
let v3042 = g_scan(v2959, v3033, "", v3032, false);
let v3043 = v3042;
let v3044 = "25";
if (v2965) {
v3044 = "17";
}
let v3046 = g_cat("\nfn rt_machineTarget() -> Int { return ptr(\"", v2961, "\"); }\n");
let v3047 = v3046;
let v3048 = g_kit(v2959, v2997);
let v3049 = g_cat("fn modeByte() -> Int { return ", v3044, "; }");
let v3050 = g_cat(v3048, v3047, v3049);
g_lex(v2959, v2997, v3050);
let v3051 = g_scan(v2959, v2997, "", v3043, false);
let v3052 = v3051;
let v3053 = rt_hasKey(p_app, "transport");
let v3054 = v3053;
if (!v3054) {
let v3055 = v2963;
if (v3055) {
let v3056 = rt_hasKey(v2959, "fetchHost");
v3055 = v3056; }
v3054 = v3055; }
let v3057 = v3054;
if (!v3057) {
v3057 = v3003; }
let v3058 = v3057;
if (!v3058) {
let v3059 = rt_hasKey(p_app, "serverHost");
v3058 = v3059; }
let v3060 = v3058;
if (!v3060) {
let v3061 = rt_hasKey(p_app, "redisHost");
v3060 = v3061; }
if (v3060) {
let v3063 = "selfhost/bare/wire_http.gran";
let v3064 = g_kit(v2959, v3063);
g_lex(v2959, v3063, v3064);
let v3065 = g_scan(v2959, v3063, "", v3052, false);
v3052 = v3065;
}
let v3066 = v2971;
if (v3066) {
let v3067 = v3003;
if (!v3067) {
let v3068 = rt_hasKey(p_app, "transport");
v3067 = v3068; }
let v3069 = v3067;
if (!v3069) {
let v3070 = rt_hasKey(p_app, "serverHost");
v3069 = v3070; }
let v3071 = v3069;
if (!v3071) {
let v3072 = rt_hasKey(p_app, "redisHost");
v3071 = v3072; }
v3066 = v3071; }
if (v3066) {
module_fn_78(v2959);
let v3074 = "selfhost/bare/darwin_net.gran";
let v3075 = g_kit(v2959, v3074);
g_lex(v2959, v3074, v3075);
let v3076 = g_scan(v2959, v3074, "", v3052, false);
v3052 = v3076;
}
let v3077 = rt_hasKey(p_app, "transport");
if (v3077) {
let v3079 = module_fn_141(v2959, v3052, true);
v3052 = v3079;
let v3080 = "selfhost/bare/linux_transport.gran";
let v3081 = g_kit(v2959, v3080);
g_lex(v2959, v3080, v3081);
let v3082 = g_scan(v2959, v3080, "", v3052, false);
v3052 = v3082;
}
else {
let v3083 = rt_hasKey(v2959, "fetchHost");
if (v3083) {
let v3085 = "selfhost/bare/windows_fetch.gran";
if ((!v2963)) {
module_fn_142(v2959);
v3085 = "selfhost/bare/linux_fetch.gran";
}
else {
let v3088 = rt_hasKey(p_app, "tlsHost");
if (v3088) {
rt_put(v2959, "withListener", "yes");
}
let v3090 = module_fn_141(v2959, v3052, true);
v3052 = v3090;
module_fn_136(v2959, true);
let v3091 = "selfhost/bare/windows_socket.gran";
let v3092 = g_kit(v2959, v3091);
g_lex(v2959, v3091, v3092);
let v3093 = g_scan(v2959, v3091, "", v3052, false);
v3052 = v3093;
}
let v3094 = g_kit(v2959, v3085);
g_lex(v2959, v3085, v3094);
let v3095 = g_scan(v2959, v3085, "", v3052, false);
v3052 = v3095;
}
}
let v3096 = rt_hasKey(p_app, "standalone");
let v3097 = v3096;
if (v3097) {
let v3098 = rt_hasKey(p_app, "fetchHost");
v3097 = v3098; }
if (v3097) {
let v3100 = "fn rt_hostFetch(url: Int) -> Int { let r=rt_dictionary(); rt_put(r,ptr(\"error\"),ptr(\"online fetch disabled by --standalone\")); return r; }";
g_lex(v2959, "standalone", v3100);
let v3101 = g_scan(v2959, "standalone", "", v3052, false);
v3052 = v3101;
}
let v3102 = rt_hasKey(p_app, "sqliteHost");
if (v3102) {
module_fn_131(v2959, v2963);
let v3104 = "selfhost/bare/database.gran";
let v3105 = g_kit(v2959, v3104);
g_lex(v2959, v3104, v3105);
let v3106 = g_scan(v2959, v3104, "", v3052, false);
v3052 = v3106;
}
let v3107 = rt_hasKey(p_app, "streamsHost");
if (v3107) {
let v3109 = "selfhost/bare/streams.gran";
let v3110 = g_kit(v2959, v3109);
g_lex(v2959, v3109, v3110);
let v3111 = g_scan(v2959, v3109, "", v3052, false);
v3052 = v3111;
}
let v3112 = rt_hasKey(p_app, "serverHost");
let v3113 = v3112;
if (!v3113) {
let v3114 = rt_hasKey(p_app, "httpHost");
v3113 = v3114; }
let v3115 = v3113;
if (!v3115) {
let v3116 = rt_hasKey(p_app, "networkHost");
v3115 = v3116; }
let v3117 = v3115;
if (!v3117) {
let v3118 = rt_hasKey(p_app, "downloadHost");
v3117 = v3118; }
let v3119 = v3117;
if (!v3119) {
let v3120 = rt_hasKey(p_app, "redisHost");
v3119 = v3120; }
if (v3119) {
let v3122 = (!v2971);
if (v3122) {
let v3123 = (!v2963);
if (!v3123) {
let v3124 = rt_hasKey(v2959, "fetchHost");
v3123 = (!v3124); }
v3122 = v3123; }
if (v3122) {
module_fn_136(v2959, v2963);
}
let v3126 = "selfhost/bare/http.gran";
let v3127 = g_kit(v2959, v3126);
g_lex(v2959, v3126, v3127);
let v3128 = g_scan(v2959, v3126, "", v3052, false);
v3052 = v3128;
let v3129 = "selfhost/bare/plain.gran";
let v3130 = rt_hasKey(p_app, "tlsHost");
if (v3130) {
let v3132 = (!v2963);
if (!v3132) {
let v3133 = rt_hasKey(v2959, "fetchHost");
v3132 = (!v3133); }
if (v3132) {
let v3135 = module_fn_141(v2959, v3052, false);
v3052 = v3135;
}
v3129 = "selfhost/bare/tls_server.gran";
}
let v3136 = g_kit(v2959, v3129);
g_lex(v2959, v3129, v3136);
let v3137 = g_scan(v2959, v3129, "", v3052, false);
v3052 = v3137;
let v3138 = "selfhost/bare/connections.gran";
let v3139 = g_kit(v2959, v3138);
g_lex(v2959, v3138, v3139);
let v3140 = g_scan(v2959, v3138, "", v3052, false);
v3052 = v3140;
let v3141 = "selfhost/bare/offline.gran";
let v3142 = rt_hasKey(v2959, "remote");
if (v3142) {
v3141 = "selfhost/bare/linux_async.gran";
if (v2963) {
v3141 = "selfhost/bare/windows_async.gran";
}
}
let v3145 = g_kit(v2959, v3141);
g_lex(v2959, v3141, v3145);
let v3146 = g_scan(v2959, v3141, "", v3052, false);
v3052 = v3146;
let v3147 = "selfhost/bare/channels.gran";
let v3148 = g_kit(v2959, v3147);
g_lex(v2959, v3147, v3148);
let v3149 = g_scan(v2959, v3147, "", v3052, false);
v3052 = v3149;
let v3150 = rt_hasKey(p_app, "redisHost");
if (v3150) {
let v3152 = "selfhost/bare/redis.gran";
let v3153 = g_kit(v2959, v3152);
g_lex(v2959, v3152, v3153);
let v3154 = g_scan(v2959, v3152, "", v3052, false);
v3052 = v3154;
}
let v3155 = "selfhost/bare/linux_socket.gran";
if (v2971) {
v3155 = "selfhost/bare/darwin_socket.gran";
}
if (v2963) {
v3155 = "selfhost/bare/windows_socket.gran";
}
let v3158 = (!v2963);
if (!v3158) {
let v3159 = rt_hasKey(v2959, "fetchHost");
v3158 = (!v3159); }
if (v3158) {
let v3161 = g_kit(v2959, v3155);
g_lex(v2959, v3155, v3161);
let v3162 = g_scan(v2959, v3155, "", v3052, false);
v3052 = v3162;
}
}
let v3163 = rt_digits(v3052);
rt_put(v2959, "count", v3163);
let v3164 = 0n;
while (true) {
if (!((v3164<v3052))) break;
let v3166 = rt_digits(v3164);
let v3167 = g_key("function", v3166);
let v3168 = rt_lookup(v2959, v3167);
let v3169 = v3168;
let v3170 = rt_bytes(v3169);
let v3171 = (v3170>3n);
if (v3171) {
let v3172 = rt_cut(v3169, 0n, 3n);
v3171 = rt_eq(v3172, "rt_"); }
if (v3171) {
let v3174 = rt_bytes(v3169);
let v3175 = rt_cut(v3169, 3n, v3174);
let v3176 = rt_concat("gran_", v3175);
module_fn_87(v2959, v3176);
}
g_body(v2959, v3169);
let v3177 = rt_add(v3164, 1n);
v3164 = v3177;
}
let v3178 = rt_dictionary();
let v3179 = v3178;
let v3180 = "";
if (v2971) {
let v3182 = module_fn_75(v2959, p_app);
return v3182;
}
if (v2963) {
let v3184 = module_fn_128(v2959, v3179);
v3180 = v3184;
}
else {
let v3185 = rt_hasKey(v2959, "library");
if (v3185) {
let v3187 = module_fn_135(v2959, v3179);
v3180 = v3187;
}
else {
module_fn_129(v2959, v3179);
}
}
module_fn_93(p_app, v2959, v3179);
module_fn_93(v2959, v2959, v3179);
rt_pushText(v3179, v3180);
let v3189 = rt_finish(v3179);
return v3189;
}
function module_fn_144(p_t) {
let v3192 = rt_hasKey(p_t, "wasm");
let v3193 = v3192;
if (v3193) {
let v3194 = g_parsingTemplate(p_t);
v3193 = (!v3194); }
return v3193;
}
function module_fn_145(p_n) {
if ((p_n<128n)) {
let v3198 = module_fn_81(p_n);
return v3198;
}
let v3199 = rt_rem(p_n, 128n);
let v3200 = rt_add(v3199, 128n);
let v3201 = module_fn_81(v3200);
let v3202 = rt_div(p_n, 128n);
let v3203 = module_fn_145(v3202);
let v3204 = rt_concat(v3201, v3203);
return v3204;
}
function module_fn_146(p_n) {
if ((p_n<64n)) {
let v3208 = module_fn_81(p_n);
return v3208;
}
let v3209 = rt_rem(p_n, 128n);
let v3210 = rt_add(v3209, 128n);
let v3211 = module_fn_81(v3210);
let v3212 = rt_div(p_n, 128n);
let v3213 = module_fn_146(v3212);
let v3214 = rt_concat(v3211, v3213);
return v3214;
}
function module_fn_147(p_hex) {
let v3217 = rt_bytes(p_hex);
let v3218 = rt_div(v3217, 2n);
let v3219 = module_fn_145(v3218);
let v3220 = rt_concat(v3219, p_hex);
return v3220;
}
function module_fn_148(p_t, p_name) {
let v3223 = rt_lookup(p_t, p_name);
let v3224 = v3223;
if (rt_eq(v3224, "")) {
return 0n;
}
let v3226 = rt_number(v3224);
return v3226;
}
function module_fn_149(p_t, p_name) {
let v3229 = module_fn_148(p_t, p_name);
let v3230 = v3229;
let v3231 = rt_add(v3230, 1n);
let v3232 = rt_digits(v3231);
rt_put(p_t, p_name, v3232);
return v3230;
}
function module_fn_150(p_t, p_arity, p_result) {
let v3235 = rt_digits(p_arity);
let v3236 = g_key("wt", v3235);
let v3237 = v3236;
let v3238 = v3237;
if (p_result) {
let v3240 = rt_concat(v3237, "r");
v3238 = v3240;
}
let v3241 = rt_hasKey(p_t, v3238);
if ((!v3241)) {
let v3243 = module_fn_149(p_t, "wtypes");
let v3244 = module_fn_145(v3243);
let v3245 = v3244;
rt_put(p_t, v3238, v3245);
let v3246 = module_fn_145(p_arity);
let v3247 = rt_concat("60", v3246);
let v3248 = v3247;
let v3249 = 0n;
while (true) {
if (!((v3249<p_arity))) break;
let v3251 = rt_concat(v3248, "7e");
v3248 = v3251;
let v3252 = rt_add(v3249, 1n);
v3249 = v3252;
}
let v3253 = "00";
if (p_result) {
v3253 = "017e";
}
let v3255 = rt_lookup(p_t, "wtype");
let v3256 = g_cat(v3255, v3248, v3253);
rt_put(p_t, "wtype", v3256);
}
let v3257 = rt_lookup(p_t, v3238);
return v3257;
}
function module_fn_151(p_s) {
let v3260 = rt_dictionary();
let v3261 = v3260;
let v3262 = 0n;
while (true) {
let v3263 = rt_bytes(p_s);
if (!((v3262<v3263))) break;
let v3265 = rt_byteAt(p_s, v3262);
let v3266 = module_fn_81(v3265);
rt_pushText(v3261, v3266);
let v3267 = rt_add(v3262, 1n);
v3262 = v3267;
}
let v3268 = rt_finish(v3261);
return v3268;
}
function module_fn_152(p_t, p_name, p_n, p_result) {
let v3271 = rt_concat("wi:gran_", p_name);
let v3272 = module_fn_149(p_t, "wimports");
let v3273 = module_fn_145(v3272);
rt_put(p_t, v3271, v3273);
let v3274 = module_fn_151(p_name);
let v3275 = module_fn_147(v3274);
let v3276 = g_cat("046772616e", v3275, "00");
let v3277 = v3276;
let v3278 = rt_lookup(p_t, "wimport");
let v3279 = module_fn_150(p_t, p_n, p_result);
let v3280 = g_cat(v3278, v3277, v3279);
rt_put(p_t, "wimport", v3280);
}
function module_fn_153(p_t, p_symbol) {
let v3283 = g_key("wi", p_symbol);
let v3284 = v3283;
let v3285 = rt_hasKey(p_t, v3284);
if ((!v3285)) {
let v3287 = rt_bytes(p_symbol);
let v3288 = (v3287>=5n);
if (v3288) {
let v3289 = rt_cut(p_symbol, 0n, 5n);
v3288 = rt_eq(v3289, "gran_"); }
if (v3288) {
let v3291 = rt_concat("unsupported wasm operation ", p_symbol);
g_error(p_t, v3291);
}
let v3292 = module_fn_149(p_t, "wfunctions");
let v3293 = v3292;
let v3294 = rt_digits(v3293);
let v3295 = g_key("wsymbol", v3294);
rt_put(p_t, v3295, p_symbol);
let v3296 = module_fn_148(p_t, "wimports");
let v3297 = rt_add(v3296, v3293);
let v3298 = module_fn_145(v3297);
rt_put(p_t, v3284, v3298);
}
let v3299 = rt_lookup(p_t, v3284);
return v3299;
}
function module_fn_154(p_t, p_name, p_code) {
let v3302 = module_fn_153(p_t, p_name);
let v3303 = g_key("wsig", p_name);
let v3304 = module_fn_150(p_t, 2n, true);
rt_put(p_t, v3303, v3304);
let v3305 = g_key("wbody", p_name);
let v3306 = g_cat("01017e", p_code, "20020b");
let v3307 = module_fn_147(v3306);
rt_put(p_t, v3305, v3307);
}
function module_fn_155(p_t) {
rt_put(p_t, "wasm", "yes");
rt_put(p_t, "machine", "yes");
module_fn_152(p_t, "printInt", 1n, false);
module_fn_152(p_t, "printBool", 1n, false);
module_fn_152(p_t, "printStr", 1n, false);
module_fn_152(p_t, "literal", 2n, true);
module_fn_152(p_t, "concat", 2n, true);
module_fn_152(p_t, "eq", 2n, true);
module_fn_152(p_t, "digits", 1n, true);
module_fn_152(p_t, "number", 1n, true);
module_fn_152(p_t, "integerLiteral", 1n, true);
module_fn_152(p_t, "finiteLiteral", 2n, true);
module_fn_152(p_t, "bytes", 1n, true);
module_fn_152(p_t, "byteAt", 2n, true);
module_fn_152(p_t, "cut", 3n, true);
module_fn_152(p_t, "dictionary", 0n, true);
module_fn_152(p_t, "lookup", 2n, true);
module_fn_152(p_t, "put", 3n, false);
module_fn_152(p_t, "pushText", 2n, false);
module_fn_152(p_t, "finish", 1n, true);
module_fn_152(p_t, "hasKey", 2n, true);
module_fn_152(p_t, "scalarText", 1n, true);
module_fn_152(p_t, "compareText", 2n, true);
module_fn_152(p_t, "fail", 1n, false);
module_fn_152(p_t, "empty", 1n, true);
module_fn_152(p_t, "append", 2n, true);
module_fn_152(p_t, "len", 1n, true);
module_fn_152(p_t, "index", 2n, true);
module_fn_152(p_t, "argument", 1n, true);
module_fn_154(p_t, "add", "200020017c210220002002852001200285834200530440000b");
module_fn_154(p_t, "sub", "200020017d210220002001852000200285834200530440000b");
module_fn_154(p_t, "mul", "200020017e2102200150044005200220017f2000520440000b0b");
}
function module_fn_156(p_t, p_code) {
let v3312 = rt_lookup(p_t, "wcode");
let v3313 = rt_concat(v3312, p_code);
rt_put(p_t, "wcode", v3313);
}
function module_fn_157(p_t, p_name) {
let v3316 = rt_lookup(p_t, "suspends");
if (!rt_eq(v3316, "")) {
g_error(p_t, "wasm does not support async");
}
let v3318 = g_key("symbol", p_name);
let v3319 = rt_lookup(p_t, v3318);
let v3320 = v3319;
let v3321 = module_fn_153(p_t, v3320);
rt_put(p_t, "wcurrent", v3320);
rt_put(p_t, "wlocals", "0");
rt_put(p_t, "wcode", "");
let v3322 = g_key("arity", p_name);
let v3323 = module_fn_148(p_t, v3322);
let v3324 = v3323;
let v3325 = rt_digits(v3324);
rt_put(p_t, "wparams", v3325);
let v3326 = g_key("wsig", v3320);
let v3327 = rt_lookup(p_t, "return");
let v3328 = module_fn_150(p_t, v3324, !rt_eq(v3327, "Unit"));
rt_put(p_t, v3326, v3328);
}
function module_fn_158(p_t) {
let v3331 = module_fn_148(p_t, "wlocals");
let v3332 = module_fn_148(p_t, "wparams");
let v3333 = rt_sub(v3331, v3332);
let v3334 = module_fn_145(v3333);
let v3335 = g_cat("01", v3334, "7e");
let v3336 = v3335;
let v3337 = rt_lookup(p_t, "wcurrent");
let v3338 = g_key("wbody", v3337);
let v3339 = rt_lookup(p_t, "wcode");
let v3340 = g_cat(v3336, v3339, "000b");
let v3341 = module_fn_147(v3340);
rt_put(p_t, v3338, v3341);
}
function module_fn_159(p_t, p_k) {
let v3344 = g_floating(p_k);
let v3345 = v3344;
if (!v3345) {
v3345 = rt_eq(p_k, "Byte"); }
let v3346 = v3345;
if (!v3346) {
v3346 = rt_eq(p_k, "UInt"); }
let v3347 = v3346;
if (!v3347) {
let v3348 = g_isTask(p_k);
v3347 = v3348; }
let v3349 = v3347;
if (!v3349) {
v3349 = rt_eq(p_k, "IntFn"); }
if (v3349) {
let v3351 = rt_concat("unsupported wasm type ", p_k);
g_error(p_t, v3351);
}
}
function module_fn_160(p_t, p_k) {
module_fn_159(p_t, p_k);
let v3354 = module_fn_149(p_t, "wlocals");
let v3355 = v3354;
if ((v3355>=4096n)) {
g_error(p_t, "too many wasm locals");
}
let v3357 = module_fn_145(v3355);
return v3357;
}
function module_fn_161(p_t, p_k) {
if (rt_eq(p_k, "Unit")) {
let v3361 = g_Expr(p_k, "");
return v3361;
}
let v3362 = module_fn_160(p_t, p_k);
let v3363 = v3362;
let v3364 = rt_concat("21", v3363);
module_fn_156(p_t, v3364);
let v3365 = g_Expr(p_k, v3363);
return v3365;
}
function module_fn_162(p_t, p_k, p_value) {
module_fn_159(p_t, p_k);
if (rt_eq(p_k, "Str")) {
let v3369 = g_key("wstring", p_value);
let v3370 = v3369;
let v3371 = rt_hasKey(p_t, v3370);
if ((!v3371)) {
let v3373 = rt_lookup(p_t, "wdata");
let v3374 = rt_bytes(v3373);
let v3375 = rt_div(v3374, 2n);
let v3376 = v3375;
let v3377 = module_fn_90(p_value);
let v3378 = v3377;
let v3379 = rt_lookup(p_t, "wdata");
let v3380 = rt_concat(v3379, v3378);
rt_put(p_t, "wdata", v3380);
let v3381 = module_fn_146(v3376);
let v3382 = rt_bytes(v3378);
let v3383 = rt_div(v3382, 2n);
let v3384 = module_fn_146(v3383);
let v3385 = rt_concat("42", v3384);
let v3386 = g_cat("42", v3381, v3385);
rt_put(p_t, v3370, v3386);
}
let v3387 = rt_lookup(p_t, v3370);
let v3388 = module_fn_153(p_t, "gran_literal");
let v3389 = g_cat(v3387, "10", v3388);
module_fn_156(p_t, v3389);
}
else {
if (rt_eq(p_value, "true")) {
module_fn_156(p_t, "4201");
}
else {
if (rt_eq(p_value, "false")) {
module_fn_156(p_t, "4200");
}
else {
let v3393 = rt_number(p_value);
let v3394 = module_fn_146(v3393);
let v3395 = rt_concat("42", v3394);
module_fn_156(p_t, v3395);
}
}
}
let v3396 = module_fn_161(p_t, p_k);
return v3396;
}
function module_fn_163(p_t, p_k, p_symbol, p_values) {
let v3399 = 0n;
let v3400 = 0n;
while (true) {
let v3401 = rt_bytes(p_values);
let v3402 = (v3399<=v3401);
if (v3402) {
v3402 = !rt_eq(p_values, ""); }
if (!(v3402)) break;
let v3404 = rt_bytes(p_values);
let v3405 = (v3399==v3404);
if (!v3405) {
let v3406 = rt_byteAt(p_values, v3399);
v3405 = (v3406==44n); }
if (v3405) {
let v3408 = rt_cut(p_values, v3400, v3399);
let v3409 = rt_concat("20", v3408);
module_fn_156(p_t, v3409);
let v3410 = rt_add(v3399, 2n);
v3400 = v3410;
}
let v3411 = rt_add(v3399, 1n);
v3399 = v3411;
}
if (rt_eq(p_symbol, "gran_not")) {
module_fn_156(p_t, "50ad");
}
else {
if (rt_eq(p_symbol, "gran_neg")) {
module_fn_156(p_t, "427f10");
let v3414 = module_fn_153(p_t, "mul");
module_fn_156(p_t, v3414);
}
else {
if (rt_eq(p_symbol, "gran_div")) {
module_fn_156(p_t, "7f");
}
else {
if (rt_eq(p_symbol, "gran_rem")) {
module_fn_156(p_t, "7f1a");
let v3417 = module_fn_80(p_values, 0n, 44n);
let v3418 = v3417;
let v3419 = rt_cut(p_values, 0n, v3418);
let v3420 = g_cat("20", v3419, "20");
module_fn_156(p_t, v3420);
let v3421 = rt_add(v3418, 2n);
let v3422 = rt_bytes(p_values);
let v3423 = rt_cut(p_values, v3421, v3422);
let v3424 = rt_concat(v3423, "81");
module_fn_156(p_t, v3424);
}
else {
let v3426 = p_symbol;
let v3427 = rt_eq(p_symbol, "gran_add");
if (!v3427) {
v3427 = rt_eq(p_symbol, "gran_sub"); }
let v3428 = v3427;
if (!v3428) {
v3428 = rt_eq(p_symbol, "gran_mul"); }
if (v3428) {
let v3430 = rt_cut(p_symbol, 5n, 8n);
v3426 = v3430;
}
let v3431 = module_fn_153(p_t, v3426);
let v3432 = rt_concat("10", v3431);
module_fn_156(p_t, v3432);
}
}
}
}
let v3433 = module_fn_161(p_t, p_k);
return v3433;
}
function module_fn_164(p_t, p_op, p_a, p_b) {
let v3436 = rt_concat("20", p_b.m_code);
let v3437 = g_cat("20", p_a.m_code, v3436);
module_fn_156(p_t, v3437);
if (rt_eq(p_a.m_kind, "Str")) {
let v3439 = module_fn_153(p_t, "gran_eq");
let v3440 = rt_concat("10", v3439);
module_fn_156(p_t, v3440);
if (rt_eq(p_op, "!=")) {
module_fn_156(p_t, "50ad");
}
}
else {
let v3443 = "51";
if (rt_eq(p_op, "!=")) {
v3443 = "52";
}
if (rt_eq(p_op, "<")) {
v3443 = "53";
}
if (rt_eq(p_op, ">")) {
v3443 = "55";
}
if (rt_eq(p_op, "<=")) {
v3443 = "57";
}
if (rt_eq(p_op, ">=")) {
v3443 = "59";
}
let v3449 = rt_concat(v3443, "ad");
module_fn_156(p_t, v3449);
}
let v3450 = module_fn_161(p_t, "Bool");
return v3450;
}
function module_fn_165(p_t, p_local, p_invert) {
let v3453 = rt_concat("20", p_local);
module_fn_156(p_t, v3453);
if (p_invert) {
module_fn_156(p_t, "50");
}
else {
module_fn_156(p_t, "a7");
}
module_fn_156(p_t, "0440");
}
function module_fn_166(p_id, p_n, p_data) {
let v3458 = module_fn_145(p_n);
let v3459 = rt_concat(v3458, p_data);
let v3460 = module_fn_147(v3459);
let v3461 = rt_concat(p_id, v3460);
return v3461;
}
function module_fn_167(p_t) {
let v3464 = rt_dictionary();
let v3465 = v3464;
rt_pushText(v3465, "0061736d01000000");
let v3466 = module_fn_148(p_t, "wtypes");
let v3467 = rt_lookup(p_t, "wtype");
let v3468 = module_fn_166("01", v3466, v3467);
rt_pushText(v3465, v3468);
let v3469 = module_fn_148(p_t, "wimports");
let v3470 = rt_lookup(p_t, "wimport");
let v3471 = module_fn_166("02", v3469, v3470);
rt_pushText(v3465, v3471);
let v3472 = module_fn_148(p_t, "wfunctions");
let v3473 = v3472;
let v3474 = rt_dictionary();
let v3475 = v3474;
let v3476 = rt_dictionary();
let v3477 = v3476;
let v3478 = 0n;
while (true) {
if (!((v3478<v3473))) break;
let v3480 = rt_digits(v3478);
let v3481 = g_key("wsymbol", v3480);
let v3482 = rt_lookup(p_t, v3481);
let v3483 = v3482;
let v3484 = g_key("wbody", v3483);
let v3485 = rt_hasKey(p_t, v3484);
if ((!v3485)) {
let v3487 = rt_concat("missing wasm function ", v3483);
g_error(p_t, v3487);
}
let v3488 = g_key("wsig", v3483);
let v3489 = rt_lookup(p_t, v3488);
rt_pushText(v3475, v3489);
let v3490 = g_key("wbody", v3483);
let v3491 = rt_lookup(p_t, v3490);
rt_pushText(v3477, v3491);
let v3492 = rt_add(v3478, 1n);
v3478 = v3492;
}
let v3493 = rt_finish(v3475);
let v3494 = module_fn_166("03", v3473, v3493);
rt_pushText(v3465, v3494);
let v3495 = rt_lookup(p_t, "wdata");
let v3496 = v3495;
let v3497 = rt_bytes(v3496);
let v3498 = rt_div(v3497, 2n);
let v3499 = rt_add(v3498, 65535n);
let v3500 = rt_div(v3499, 65536n);
let v3501 = module_fn_145(v3500);
let v3502 = v3501;
let v3503 = g_cat("01", v3502, v3502);
let v3504 = module_fn_166("05", 1n, v3503);
rt_pushText(v3465, v3504);
let v3505 = module_fn_153(p_t, "g_main");
let v3506 = g_cat("046d61696e00", v3505, "066d656d6f72790200");
let v3507 = module_fn_166("07", 2n, v3506);
rt_pushText(v3465, v3507);
let v3508 = rt_finish(v3477);
let v3509 = module_fn_166("0a", v3473, v3508);
rt_pushText(v3465, v3509);
let v3510 = module_fn_147(v3496);
let v3511 = rt_concat("0041000b", v3510);
let v3512 = module_fn_166("0b", 1n, v3511);
rt_pushText(v3465, v3512);
let v3513 = rt_finish(v3465);
return v3513;
}
function g_standaloneDriver() {
let v3516 = rt_runtimeFree();
if (v3516) {
let v3518 = rt_resource("gran/profile");
return rt_eq(v3518, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v3521 = rt_lookup(p_t, "sourceRoot");
let v3522 = v3521;
if (rt_eq(v3522, "")) {
let v3524 = rt_resource(p_path);
return v3524;
}
let v3525 = g_cat(v3522, "/", p_path);
let v3526 = rt_readText(v3525);
let v3527 = v3526;
let v3528 = rt_dictionary();
let v3529 = v3528;
let v3530 = 0n;
let v3531 = 0n;
while (true) {
let v3532 = rt_bytes(v3527);
if (!((v3531<v3532))) break;
let v3534 = rt_byteAt(v3527, v3531);
let v3535 = (v3534==13n);
if (v3535) {
let v3536 = rt_add(v3531, 1n);
let v3537 = rt_byteAt(v3527, v3536);
v3535 = (v3537==10n); }
if (v3535) {
let v3539 = rt_cut(v3527, v3530, v3531);
rt_pushText(v3529, v3539);
let v3540 = rt_add(v3531, 1n);
v3530 = v3540;
}
let v3541 = rt_add(v3531, 1n);
v3531 = v3541;
}
if ((v3530==0n)) {
return v3527;
}
let v3543 = rt_cut(v3527, v3530, v3531);
rt_pushText(v3529, v3543);
let v3544 = rt_finish(v3529);
return v3544;
}
function g_x64(p_t) {
let v3547 = rt_lookup(p_t, "machine");
let v3548 = rt_eq(v3547, "yes");
if (v3548) {
let v3549 = g_parsingTemplate(p_t);
v3548 = (!v3549); }
return v3548;
}
function g_cat(p_a, p_b, p_c) {
let v3552 = rt_concat(p_a, p_b);
let v3553 = rt_concat(v3552, p_c);
return v3553;
}
function g_key(p_a, p_b) {
let v3556 = g_cat(p_a, ":", p_b);
return v3556;
}
function g_digit(p_b) {
let v3559 = (p_b>=48n);
if (v3559) {
v3559 = (p_b<=57n); }
return v3559;
}
function g_letter(p_b) {
let v3562 = (p_b==95n);
if (!v3562) {
let v3563 = (p_b>=65n);
if (v3563) {
v3563 = (p_b<=90n); }
v3562 = v3563; }
let v3564 = v3562;
if (!v3564) {
let v3565 = (p_b>=97n);
if (v3565) {
v3565 = (p_b<=122n); }
v3564 = v3565; }
return v3564;
}
function g_withinLimit(p_s, p_limit) {
let v3568 = rt_bytes(p_s);
let v3569 = (v3568>1n);
if (v3569) {
let v3570 = rt_byteAt(p_s, 0n);
v3569 = (v3570==48n); }
if (v3569) {
return false;
}
let v3572 = rt_bytes(p_s);
let v3573 = rt_bytes(p_limit);
if ((v3572!=v3573)) {
let v3575 = rt_bytes(p_s);
let v3576 = rt_bytes(p_limit);
return (v3575<v3576);
}
let v3577 = 0n;
while (true) {
let v3578 = rt_bytes(p_s);
if (!((v3577<v3578))) break;
let v3580 = rt_byteAt(p_s, v3577);
let v3581 = rt_byteAt(p_limit, v3577);
if ((v3580!=v3581)) {
let v3583 = rt_byteAt(p_s, v3577);
let v3584 = rt_byteAt(p_limit, v3577);
return (v3583<v3584);
}
let v3585 = rt_add(v3577, 1n);
v3577 = v3585;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v3588 = rt_digits(p_line);
let v3589 = g_key(p_file, v3588);
let v3590 = rt_digits(p_col);
let v3591 = g_key(v3589, v3590);
return v3591;
}
function g_lex(p_t, p_file, p_source) {
let v3594 = 0n;
let v3595 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v3595, "")) {
let v3597 = rt_lookup(p_t, "nextToken");
let v3598 = rt_number(v3597);
v3594 = v3598;
}
let v3599 = v3594;
let v3600 = 1n;
let v3601 = 0n;
let v3602 = 0n;
let v3603 = rt_bytes(p_source);
let v3604 = v3603;
while (true) {
if (!((v3602<v3604))) break;
let v3606 = rt_byteAt(p_source, v3602);
let v3607 = v3606;
let v3608 = v3602;
let v3609 = rt_add(v3602, 1n);
v3602 = v3609;
if ((v3607==10n)) {
let v3611 = rt_add(v3600, 1n);
v3600 = v3611;
v3601 = v3602;
}
else {
let v3612 = (v3607==47n);
if (v3612) {
let v3613 = rt_byteAt(p_source, v3602);
v3612 = (v3613==47n); }
if (v3612) {
while (true) {
let v3615 = (v3602<v3604);
if (v3615) {
let v3616 = rt_byteAt(p_source, v3602);
v3615 = (v3616!=10n); }
if (!(v3615)) break;
let v3618 = rt_add(v3602, 1n);
v3602 = v3618;
}
}
else {
let v3619 = (v3607!=32n);
if (v3619) {
v3619 = (v3607!=13n); }
let v3620 = v3619;
if (v3620) {
v3620 = (v3607!=9n); }
if (v3620) {
let v3622 = rt_sub(v3608, v3601);
let v3623 = rt_add(v3622, 1n);
let v3624 = g_location(p_file, v3600, v3623);
let v3625 = v3624;
let v3626 = g_letter(v3607);
if (v3626) {
while (true) {
let v3628 = rt_byteAt(p_source, v3602);
let v3629 = g_letter(v3628);
let v3630 = v3629;
if (!v3630) {
let v3631 = rt_byteAt(p_source, v3602);
let v3632 = g_digit(v3631);
v3630 = v3632; }
if (!(v3630)) break;
let v3634 = rt_add(v3602, 1n);
v3602 = v3634;
}
}
else {
let v3635 = g_digit(v3607);
if (v3635) {
while (true) {
let v3637 = rt_byteAt(p_source, v3602);
let v3638 = g_digit(v3637);
if (!(v3638)) break;
let v3640 = rt_add(v3602, 1n);
v3602 = v3640;
}
let v3641 = rt_cut(p_source, v3608, v3602);
let v3642 = v3641;
let v3643 = rt_byteAt(p_source, v3602);
let v3644 = v3643;
let v3645 = (v3644==46n);
if (!v3645) {
v3645 = (v3644==101n); }
let v3646 = v3645;
if (!v3646) {
v3646 = (v3644==69n); }
let v3647 = v3646;
if (!v3647) {
v3647 = (v3644==102n); }
if (v3647) {
let v3649 = rt_bytes(v3642);
let v3650 = (v3649>1n);
if (v3650) {
v3650 = (v3607==48n); }
if (v3650) {
let v3652 = rt_concat(v3625, ": leading zero");
rt_fail(v3652);
}
if ((v3644==46n)) {
let v3654 = rt_add(v3602, 1n);
v3602 = v3654;
let v3655 = rt_byteAt(p_source, v3602);
let v3656 = g_digit(v3655);
if ((!v3656)) {
let v3658 = rt_concat(v3625, ": expected decimal digits");
rt_fail(v3658);
}
while (true) {
let v3659 = rt_byteAt(p_source, v3602);
let v3660 = g_digit(v3659);
if (!(v3660)) break;
let v3662 = rt_add(v3602, 1n);
v3602 = v3662;
}
}
let v3663 = rt_byteAt(p_source, v3602);
let v3664 = (v3663==101n);
if (!v3664) {
let v3665 = rt_byteAt(p_source, v3602);
v3664 = (v3665==69n); }
if (v3664) {
let v3667 = rt_add(v3602, 1n);
v3602 = v3667;
let v3668 = rt_byteAt(p_source, v3602);
let v3669 = (v3668==43n);
if (!v3669) {
let v3670 = rt_byteAt(p_source, v3602);
v3669 = (v3670==45n); }
if (v3669) {
let v3672 = rt_add(v3602, 1n);
v3602 = v3672;
}
let v3673 = rt_byteAt(p_source, v3602);
let v3674 = g_digit(v3673);
if ((!v3674)) {
let v3676 = rt_concat(v3625, ": expected exponent digits");
rt_fail(v3676);
}
while (true) {
let v3677 = rt_byteAt(p_source, v3602);
let v3678 = g_digit(v3677);
if (!(v3678)) break;
let v3680 = rt_add(v3602, 1n);
v3602 = v3680;
}
}
let v3681 = rt_cut(p_source, v3608, v3602);
let v3682 = v3681;
if ((v3644==102n)) {
let v3684 = rt_concat(v3682, ".0");
v3682 = v3684;
}
let v3685 = "F64";
let v3686 = rt_byteAt(p_source, v3602);
if ((v3686==102n)) {
let v3688 = rt_add(v3602, 3n);
if ((v3688>v3604)) {
let v3690 = rt_concat(v3625, ": invalid float width");
rt_fail(v3690);
}
let v3691 = rt_add(v3602, 3n);
let v3692 = rt_cut(p_source, v3602, v3691);
let v3693 = v3692;
if (rt_eq(v3693, "f32")) {
v3685 = "F32";
}
else {
if (!rt_eq(v3693, "f64")) {
let v3696 = rt_concat(v3625, ": invalid float width");
rt_fail(v3696);
}
}
let v3697 = rt_add(v3602, 3n);
v3602 = v3697;
}
let v3698 = rt_finiteLiteral(v3682, rt_eq(v3685, "F32"));
if ((!v3698)) {
let v3700 = rt_concat(v3685, " literal");
let v3701 = g_cat(v3625, ": overflowing ", v3700);
rt_fail(v3701);
}
let v3702 = rt_cut(p_source, v3608, v3602);
let v3703 = v3702;
let v3704 = g_key("floatKind", v3703);
rt_put(p_t, v3704, v3685);
let v3705 = g_key("floatValue", v3703);
rt_put(p_t, v3705, v3682);
}
else {
if ((v3644==117n)) {
let v3707 = rt_add(v3602, 1n);
v3602 = v3707;
let v3708 = rt_byteAt(p_source, v3602);
if ((v3708==56n)) {
let v3710 = rt_add(v3602, 1n);
v3602 = v3710;
let v3711 = g_withinLimit(v3642, "255");
if ((!v3711)) {
let v3713 = rt_concat(v3625, ": invalid Byte literal");
rt_fail(v3713);
}
}
else {
let v3714 = g_withinLimit(v3642, "18446744073709551615");
if ((!v3714)) {
let v3716 = rt_concat(v3625, ": invalid UInt literal");
rt_fail(v3716);
}
}
}
else {
let v3717 = rt_integerLiteral(v3642);
if ((!v3717)) {
let v3719 = rt_concat(v3625, ": invalid or out-of-range Int literal");
rt_fail(v3719);
}
}
}
}
else {
if ((v3607==34n)) {
while (true) {
let v3721 = (v3602<v3604);
if (v3721) {
let v3722 = rt_byteAt(p_source, v3602);
v3721 = (v3722!=34n); }
if (!(v3721)) break;
let v3724 = rt_byteAt(p_source, v3602);
let v3725 = v3724;
if ((v3725<32n)) {
let v3727 = rt_concat(v3625, ": control character or newline in string");
rt_fail(v3727);
}
if ((v3725==92n)) {
let v3729 = rt_add(v3602, 1n);
v3602 = v3729;
let v3730 = rt_byteAt(p_source, v3602);
let v3731 = v3730;
let v3732 = (v3731!=92n);
if (v3732) {
v3732 = (v3731!=34n); }
let v3733 = v3732;
if (v3733) {
v3733 = (v3731!=110n); }
let v3734 = v3733;
if (v3734) {
v3734 = (v3731!=114n); }
let v3735 = v3734;
if (v3735) {
v3735 = (v3731!=116n); }
if (v3735) {
let v3737 = rt_concat(v3625, ": unsupported escape");
rt_fail(v3737);
}
}
let v3738 = rt_add(v3602, 1n);
v3602 = v3738;
}
if ((v3602==v3604)) {
let v3740 = rt_concat(v3625, ": unterminated string");
rt_fail(v3740);
}
let v3741 = rt_add(v3602, 1n);
v3602 = v3741;
}
else {
let v3743 = (v3607>127n);
if (!v3743) {
v3743 = (v3607==0n); }
if (v3743) {
let v3745 = rt_concat(v3625, ": invalid character outside string");
rt_fail(v3745);
}
let v3746 = (v3602<v3604);
if (v3746) {
let v3747 = rt_byteAt(p_source, v3602);
v3746 = (v3747<128n); }
if (v3746) {
let v3749 = rt_add(v3602, 1n);
let v3750 = rt_cut(p_source, v3608, v3749);
let v3751 = v3750;
let v3752 = rt_eq(v3751, "==");
if (!v3752) {
v3752 = rt_eq(v3751, "!="); }
let v3753 = v3752;
if (!v3753) {
v3753 = rt_eq(v3751, "<="); }
let v3754 = v3753;
if (!v3754) {
v3754 = rt_eq(v3751, ">="); }
let v3755 = v3754;
if (!v3755) {
v3755 = rt_eq(v3751, "->"); }
let v3756 = v3755;
if (!v3756) {
v3756 = rt_eq(v3751, "=>"); }
let v3757 = v3756;
if (!v3757) {
v3757 = rt_eq(v3751, "::"); }
let v3758 = v3757;
if (!v3758) {
v3758 = rt_eq(v3751, "+="); }
let v3759 = v3758;
if (!v3759) {
v3759 = rt_eq(v3751, "-="); }
let v3760 = v3759;
if (!v3760) {
v3760 = rt_eq(v3751, "*="); }
let v3761 = v3760;
if (!v3761) {
v3761 = rt_eq(v3751, "&&"); }
let v3762 = v3761;
if (!v3762) {
v3762 = rt_eq(v3751, "||"); }
if (v3762) {
let v3764 = rt_add(v3602, 1n);
v3602 = v3764;
}
}
}
}
}
let v3765 = rt_cut(p_source, v3608, v3602);
let v3766 = v3765;
let v3767 = rt_eq(v3766, "::");
if (v3767) {
v3767 = (v3594>v3599); }
if (v3767) {
let v3769 = rt_sub(v3594, 1n);
let v3770 = rt_digits(v3769);
let v3771 = rt_lookup(p_t, v3770);
let v3772 = g_key("uses", v3771);
rt_put(p_t, v3772, "yes");
}
let v3773 = rt_lookup(p_t, "debugFile");
if (rt_eq(v3773, p_file)) {
let v3775 = rt_digits(v3594);
let v3776 = g_key("line", v3775);
let v3777 = rt_digits(v3600);
rt_put(p_t, v3776, v3777);
}
let v3778 = rt_digits(v3594);
rt_put(p_t, v3778, v3766);
let v3779 = rt_digits(v3594);
let v3780 = rt_concat("@", v3779);
rt_put(p_t, v3780, v3625);
let v3781 = rt_add(v3594, 1n);
v3594 = v3781;
}
}
}
}
let v3782 = rt_digits(v3594);
let v3783 = rt_concat("@", v3782);
let v3784 = rt_sub(v3602, v3601);
let v3785 = rt_add(v3784, 1n);
let v3786 = g_location(p_file, v3600, v3785);
rt_put(p_t, v3783, v3786);
let v3787 = rt_digits(v3599);
rt_put(p_t, "pos", v3787);
let v3788 = rt_add(v3594, 1n);
let v3789 = rt_digits(v3788);
rt_put(p_t, "nextToken", v3789);
}
function g_peek(p_t) {
let v3792 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3792, "")) {
return "=";
}
let v3794 = rt_lookup(p_t, "pos");
let v3795 = rt_lookup(p_t, v3794);
return v3795;
}
function g_errorAt(p_t, p_token, p_message) {
let v3798 = rt_concat("@", p_token);
let v3799 = rt_lookup(p_t, v3798);
let v3800 = v3799;
let v3801 = rt_lookup(p_t, p_token);
let v3802 = v3801;
if (rt_eq(v3802, "")) {
v3802 = "end of file";
}
let v3804 = g_cat(v3800, ": ", p_message);
let v3805 = g_cat(v3804, ", found ", v3802);
rt_fail(v3805);
}
function g_error(p_t, p_message) {
let v3808 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3808, "")) {
let v3810 = rt_lookup(p_t, "pendingEquals");
let v3811 = g_cat(v3810, ": ", p_message);
rt_fail(v3811);
}
let v3812 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v3812, p_message);
}
function g_take(p_t) {
let v3815 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3815, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v3817 = g_peek(p_t);
let v3818 = v3817;
if (rt_eq(v3818, "")) {
g_error(p_t, "unexpected end of file");
}
let v3820 = rt_lookup(p_t, "pos");
let v3821 = rt_number(v3820);
let v3822 = rt_add(v3821, 1n);
let v3823 = rt_digits(v3822);
rt_put(p_t, "pos", v3823);
return v3818;
}
function g_accept(p_t, p_word) {
let v3826 = g_peek(p_t);
if (rt_eq(v3826, p_word)) {
let v3828 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v3831 = g_accept(p_t, p_word);
if ((!v3831)) {
let v3833 = rt_concat("expected ", p_word);
g_error(p_t, v3833);
}
}
function g_identifier(p_t) {
let v3836 = g_peek(p_t);
let v3837 = v3836;
let v3838 = rt_byteAt(v3837, 0n);
let v3839 = g_letter(v3838);
let v3840 = (!v3839);
if (!v3840) {
v3840 = rt_eq(v3837, "true"); }
let v3841 = v3840;
if (!v3841) {
v3841 = rt_eq(v3837, "false"); }
let v3842 = v3841;
if (!v3842) {
v3842 = rt_eq(v3837, "if"); }
let v3843 = v3842;
if (!v3843) {
v3843 = rt_eq(v3837, "while"); }
let v3844 = v3843;
if (!v3844) {
v3844 = rt_eq(v3837, "else"); }
let v3845 = v3844;
if (!v3845) {
v3845 = rt_eq(v3837, "let"); }
let v3846 = v3845;
if (!v3846) {
v3846 = rt_eq(v3837, "var"); }
let v3847 = v3846;
if (!v3847) {
v3847 = rt_eq(v3837, "return"); }
let v3848 = v3847;
if (!v3848) {
v3848 = rt_eq(v3837, "struct"); }
let v3849 = v3848;
if (!v3849) {
v3849 = rt_eq(v3837, "fn"); }
let v3850 = v3849;
if (!v3850) {
v3850 = rt_eq(v3837, "match"); }
if (v3850) {
g_error(p_t, "expected identifier");
}
let v3852 = g_take(p_t);
return v3852;
}
function g_scalarInt(p_k) {
let v3855 = rt_eq(p_k, "Int");
if (!v3855) {
v3855 = rt_eq(p_k, "UInt"); }
let v3856 = v3855;
if (!v3856) {
v3856 = rt_eq(p_k, "Byte"); }
return v3856;
}
function g_floating(p_k) {
let v3859 = rt_eq(p_k, "F32");
if (!v3859) {
v3859 = rt_eq(p_k, "F64"); }
return v3859;
}
function g_closeType(p_t) {
let v3862 = g_peek(p_t);
if (rt_eq(v3862, ">=")) {
let v3864 = rt_lookup(p_t, "pos");
let v3865 = rt_concat("@", v3864);
let v3866 = rt_lookup(p_t, v3865);
let v3867 = v3866;
let v3868 = g_take(p_t);
rt_put(p_t, "pendingEquals", v3867);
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
let v3874 = rt_concat("Vec_", p_item);
let v3875 = v3874;
let v3876 = g_key("element", v3875);
rt_put(p_t, v3876, p_item);
return v3875;
}
function g_optionKind(p_t, p_item) {
let v3879 = rt_concat("Opt_", p_item);
let v3880 = v3879;
let v3881 = g_key("optional", v3880);
let v3882 = rt_lookup(p_t, v3881);
if (rt_eq(v3882, "")) {
let v3884 = g_key("optional", v3880);
rt_put(p_t, v3884, p_item);
let v3885 = g_native(p_t);
let v3886 = v3885;
if (v3886) {
v3886 = !rt_eq(p_item, "Generic"); }
if (v3886) {
let v3888 = g_typename(p_item);
let v3889 = g_cat("typedef struct { Bool ok; ", v3888, " val; } ");
let v3890 = v3889;
let v3891 = g_typename(v3880);
let v3892 = g_cat(v3890, v3891, ";");
g_declareType(p_t, v3892);
let v3893 = g_traceField(p_item, "val");
let v3894 = g_cat("if (v->ok) { ", v3893, "}");
g_tracer(p_t, v3880, v3894);
}
}
return v3880;
}
function g_kindOf(p_t) {
let v3897 = g_identifier(p_t);
let v3898 = v3897;
let v3899 = rt_lookup(p_t, "typeVar");
if (rt_eq(v3898, v3899)) {
let v3901 = rt_lookup(p_t, "concrete");
return v3901;
}
let v3902 = rt_eq(v3898, "String");
if (!v3902) {
v3902 = rt_eq(v3898, "Text"); }
if (v3902) {
return "Str";
}
if (rt_eq(v3898, "Float")) {
return "F64";
}
let v3905 = g_floating(v3898);
if (v3905) {
return v3898;
}
if (rt_eq(v3898, "Task")) {
g_requireToken(p_t, "<");
let v3908 = "Unit";
let v3909 = g_accept(p_t, "Unit");
if ((!v3909)) {
let v3911 = g_kindOf(p_t);
v3908 = v3911;
}
g_closeType(p_t);
let v3912 = g_taskKind(p_t, v3908);
return v3912;
}
if (rt_eq(v3898, "Result")) {
g_requireToken(p_t, "<");
let v3914 = g_kindOf(p_t);
let v3915 = v3914;
let v3916 = rt_eq(v3915, "Generic");
if (!v3916) {
let v3917 = g_key("payload", v3915);
let v3918 = rt_lookup(p_t, v3917);
v3916 = !rt_eq(v3918, ""); }
if (v3916) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v3920 = g_kindOf(p_t);
g_same(p_t, "Str", v3920);
g_closeType(p_t);
let v3921 = rt_concat("Res_", v3915);
let v3922 = v3921;
let v3923 = g_key("payload", v3922);
let v3924 = rt_lookup(p_t, v3923);
if (rt_eq(v3924, "")) {
let v3926 = g_key("payload", v3922);
rt_put(p_t, v3926, v3915);
let v3927 = g_native(p_t);
if (v3927) {
let v3929 = g_typename(v3915);
let v3930 = g_cat("typedef struct { Bool ok; ", v3929, " val; Str err; } ");
let v3931 = v3930;
let v3932 = g_typename(v3922);
let v3933 = rt_concat(v3932, ";");
let v3934 = rt_concat(v3931, v3933);
g_declareType(p_t, v3934);
let v3935 = g_traceField(v3915, "val");
let v3936 = v3935;
let v3937 = g_cat("if (v->ok) { ", v3936, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v3922, v3937);
}
}
return v3922;
}
let v3938 = rt_eq(v3898, "List");
if (!v3938) {
v3938 = rt_eq(v3898, "Option"); }
if (v3938) {
g_requireToken(p_t, "<");
let v3940 = g_kindOf(p_t);
let v3941 = v3940;
g_closeType(p_t);
if (rt_eq(v3898, "Option")) {
let v3943 = g_optionKind(p_t, v3941);
return v3943;
}
let v3944 = g_listKind(p_t, v3941);
return v3944;
}
let v3945 = g_key("enum", v3898);
let v3946 = rt_lookup(p_t, v3945);
let v3947 = !rt_eq(v3946, "");
if (!v3947) {
v3947 = rt_eq(v3898, "IntFn"); }
if (v3947) {
return v3898;
}
let v3949 = g_scalarInt(v3898);
let v3950 = (!v3949);
if (v3950) {
v3950 = !rt_eq(v3898, "Bool"); }
let v3951 = v3950;
if (v3951) {
v3951 = !rt_eq(v3898, "Str"); }
let v3952 = v3951;
if (v3952) {
v3952 = !rt_eq(v3898, "Table"); }
let v3953 = v3952;
if (v3953) {
let v3954 = g_key("struct", v3898);
let v3955 = rt_lookup(p_t, v3954);
v3953 = rt_eq(v3955, ""); }
if (v3953) {
let v3957 = rt_concat("unknown type ", v3898);
g_error(p_t, v3957);
}
return v3898;
}
function g_parsingTemplate(p_t) {
let v3960 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v3960, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v3963 = g_parsingTemplate(p_t);
let v3964 = v3963;
if (v3964) {
let v3965 = rt_eq(p_expected, "Generic");
if (!v3965) {
v3965 = rt_eq(p_actual, "Generic"); }
v3964 = v3965; }
if (v3964) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v3968 = rt_concat("expected ", p_expected);
let v3969 = g_cat(v3968, ", got ", p_actual);
g_error(p_t, v3969);
}
}
function g_native(p_t) {
let v3972 = rt_lookup(p_t, "native");
return rt_eq(v3972, "yes");
}
function g_taskKind(p_t, p_k) {
let v3975 = rt_lookup(p_t, "web");
if (rt_eq(v3975, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v3977 = rt_concat("Task_", p_k);
let v3978 = v3977;
let v3979 = g_key("joined", v3978);
rt_put(p_t, v3979, p_k);
return v3978;
}
function g_isTask(p_k) {
let v3982 = rt_bytes(p_k);
let v3983 = (v3982>=5n);
if (v3983) {
let v3984 = rt_cut(p_k, 0n, 5n);
v3983 = rt_eq(v3984, "Task_"); }
return v3983;
}
function g_inFrame(p_t) {
let v3987 = g_native(p_t);
let v3988 = v3987;
if (v3988) {
let v3989 = rt_lookup(p_t, "suspends");
v3988 = rt_eq(v3989, "yes"); }
return v3988;
}
function g_typename(p_k) {
let v3992 = g_isTask(p_k);
if (v3992) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v3995 = rt_bytes(p_k);
let v3996 = (v3995>=4n);
if (v3996) {
let v3997 = rt_cut(p_k, 0n, 4n);
v3996 = rt_eq(v3997, "Vec_"); }
if (v3996) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v4000 = g_scalarInt(p_k);
let v4001 = v4000;
if (!v4001) {
let v4002 = g_floating(p_k);
v4001 = v4002; }
let v4003 = v4001;
if (!v4003) {
v4003 = rt_eq(p_k, "Ints"); }
let v4004 = v4003;
if (!v4004) {
v4004 = rt_eq(p_k, "Bool"); }
let v4005 = v4004;
if (!v4005) {
v4005 = rt_eq(p_k, "Str"); }
let v4006 = v4005;
if (!v4006) {
v4006 = rt_eq(p_k, "Table"); }
if (v4006) {
return p_k;
}
let v4008 = rt_concat("R_", p_k);
return v4008;
}
function g_localSlot(p_t, p_k, p_id) {
let v4011 = g_inFrame(p_t);
if ((!v4011)) {
return p_id;
}
let v4013 = g_typename(p_k);
let v4014 = rt_concat(p_id, "; ");
let v4015 = g_cat(v4013, " ", v4014);
let v4016 = v4015;
let v4017 = rt_lookup(p_t, "slots");
let v4018 = rt_concat(v4017, v4016);
rt_put(p_t, "slots", v4018);
let v4019 = rt_lookup(p_t, "traces");
let v4020 = g_traceField(p_k, p_id);
let v4021 = rt_concat(v4019, v4020);
rt_put(p_t, "traces", v4021);
let v4022 = rt_concat("f->", p_id);
return v4022;
}
function g_declaration(p_t, p_k, p_id) {
let v4025 = g_inFrame(p_t);
if (v4025) {
return p_id;
}
let v4027 = g_native(p_t);
if (v4027) {
let v4029 = g_typename(p_k);
let v4030 = g_cat(v4029, " ", p_id);
return v4030;
}
let v4031 = rt_concat("let ", p_id);
return v4031;
}
function g_emit(p_t, p_line) {
let v4034 = g_x64(p_t);
let v4035 = (!v4034);
if (v4035) {
let v4036 = g_parsingTemplate(p_t);
v4035 = (!v4036); }
if (v4035) {
let v4038 = rt_concat(p_line, "\n");
rt_pushText(p_t, v4038);
}
}
function g_managed(p_k) {
let v4041 = !rt_eq(p_k, "Unit");
if (v4041) {
let v4042 = g_scalarInt(p_k);
v4041 = (!v4042); }
let v4043 = v4041;
if (v4043) {
let v4044 = g_floating(p_k);
v4043 = (!v4044); }
let v4045 = v4043;
if (v4045) {
v4045 = !rt_eq(p_k, "Bool"); }
return v4045;
}
function g_traceField(p_k, p_field) {
let v4048 = g_managed(p_k);
if ((!v4048)) {
return "";
}
let v4050 = g_typename(p_k);
let v4051 = g_cat("rt_trace_", v4050, "(&v->");
let v4052 = g_cat(v4051, p_field, "); ");
return v4052;
}
function g_tracer(p_t, p_k, p_fields) {
let v4055 = g_typename(p_k);
let v4056 = v4055;
let v4057 = g_cat("static void rt_trace_", v4056, "(void *p) { ");
let v4058 = v4057;
let v4059 = g_cat(v4058, v4056, " *v = p; (void)v; ");
let v4060 = g_cat(v4059, p_fields, "}");
g_declareType(p_t, v4060);
}
function g_root(p_t, p_k, p_id) {
let v4063 = g_native(p_t);
let v4064 = v4063;
if (v4064) {
let v4065 = g_inFrame(p_t);
v4064 = (!v4065); }
let v4066 = v4064;
if (v4066) {
let v4067 = g_managed(p_k);
v4066 = v4067; }
if (v4066) {
let v4069 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v4070 = g_typename(p_k);
let v4071 = g_cat(v4069, v4070, ");");
g_emit(p_t, v4071);
}
}
function g_saveRoots(p_t) {
let v4074 = g_native(p_t);
if ((!v4074)) {
return "";
}
let v4076 = g_inFrame(p_t);
if (v4076) {
g_emit(p_t, "rt_collect();");
return "";
}
let v4078 = g_fresh(p_t);
let v4079 = v4078;
let v4080 = g_cat("size_t ", v4079, " = rt_checkpoint();");
g_emit(p_t, v4080);
return v4079;
}
function g_restoreRoots(p_t, p_id) {
let v4083 = g_native(p_t);
let v4084 = v4083;
if (v4084) {
let v4085 = g_inFrame(p_t);
v4084 = (!v4085); }
if (v4084) {
let v4087 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v4087);
}
}
function g_declareType(p_t, p_definition) {
let v4090 = rt_lookup(p_t, "types");
let v4091 = g_cat(v4090, p_definition, "\n");
rt_put(p_t, "types", v4091);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v4094 = g_key("fn", p_name);
let v4095 = rt_lookup(p_t, v4094);
if (!rt_eq(v4095, "")) {
let v4097 = rt_concat("duplicate function ", p_name);
g_error(p_t, v4097);
}
let v4098 = g_key("fn", p_name);
rt_put(p_t, v4098, p_result);
let v4099 = g_key("params", p_name);
rt_put(p_t, v4099, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v4102 = g_key("builtin", p_name);
rt_put(p_t, v4102, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v4105 = g_key("uses", p_name);
let v4106 = rt_lookup(p_t, v4105);
let v4107 = rt_eq(v4106, "");
if (!v4107) {
let v4108 = g_key("module", p_name);
let v4109 = rt_lookup(p_t, v4108);
v4107 = !rt_eq(v4109, ""); }
let v4110 = v4107;
if (!v4110) {
let v4111 = g_key("struct", p_name);
let v4112 = rt_lookup(p_t, v4111);
v4110 = !rt_eq(v4112, ""); }
if (v4110) {
return p_n;
}
let v4114 = rt_hasKey(p_t, "wasm");
if (v4114) {
let v4116 = rt_concat("wasm does not bundle module ", p_name);
g_error(p_t, v4116);
}
let v4117 = p_host;
if (v4117) {
let v4118 = rt_lookup(p_t, "web");
v4117 = rt_eq(v4118, "yes"); }
if (v4117) {
let v4120 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v4120);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
if (rt_eq(p_name, "lists")) {
rt_put(p_t, "standardLists", "yes");
}
let v4123 = g_cat("selfhost/std/", p_name, ".gran");
let v4124 = v4123;
let v4125 = g_kit(p_t, v4124);
g_lex(p_t, v4124, v4125);
let v4126 = g_key("module", p_name);
rt_put(p_t, v4126, "yes");
let v4127 = rt_concat(p_name, "::");
let v4128 = g_scan(p_t, v4124, v4127, p_n, false);
return v4128;
}
function g_standardLibrary(p_t, p_start) {
let v4131 = g_standard(p_t, "redis", p_start, true);
let v4132 = v4131;
let v4133 = g_standard(p_t, "async_redis", v4132, true);
v4132 = v4133;
let v4134 = g_standard(p_t, "channel", v4132, true);
v4132 = v4134;
let v4135 = g_standard(p_t, "parallel", v4132, true);
v4132 = v4135;
let v4136 = g_standard(p_t, "desktop", v4132, true);
v4132 = v4136;
let v4137 = g_standard(p_t, "async_io", v4132, true);
v4132 = v4137;
let v4138 = g_standard(p_t, "ws", v4132, true);
v4132 = v4138;
let v4139 = g_standard(p_t, "http_stream", v4132, true);
v4132 = v4139;
let v4140 = rt_hasKey(p_t, "freestanding");
if (v4140) {
let v4142 = g_standard(p_t, "https", v4132, true);
v4132 = v4142;
}
let v4143 = g_standard(p_t, "server", v4132, true);
v4132 = v4143;
let v4144 = g_standard(p_t, "network", v4132, true);
v4132 = v4144;
let v4145 = g_standard(p_t, "sql", v4132, true);
v4132 = v4145;
let v4146 = g_standard(p_t, "kv", v4132, true);
v4132 = v4146;
let v4147 = g_standard(p_t, "sqlite", v4132, true);
v4132 = v4147;
let v4148 = g_standard(p_t, "streams", v4132, true);
v4132 = v4148;
let v4149 = g_standard(p_t, "json", v4132, false);
v4132 = v4149;
let v4150 = g_standard(p_t, "csv", v4132, false);
v4132 = v4150;
let v4151 = g_standard(p_t, "http", v4132, true);
v4132 = v4151;
let v4152 = g_standard(p_t, "files", v4132, true);
v4132 = v4152;
let v4153 = g_standard(p_t, "console", v4132, true);
v4132 = v4153;
let v4154 = g_standard(p_t, "lists", v4132, false);
v4132 = v4154;
let v4155 = g_standard(p_t, "numbers", v4132, false);
v4132 = v4155;
let v4156 = g_standard(p_t, "algorithms", v4132, false);
v4132 = v4156;
let v4157 = g_standard(p_t, "structures", v4132, false);
v4132 = v4157;
let v4158 = g_standard(p_t, "graphs", v4132, false);
v4132 = v4158;
let v4159 = g_standard(p_t, "strings", v4132, false);
return v4159;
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
let v4162 = rt_lookup(p_t, "web");
if (rt_eq(v4162, "yes")) {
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
let v4165 = rt_hasKey(p_t, "freestanding");
if (v4165) {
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
let v4169 = g_key("struct", p_name);
let v4170 = rt_lookup(p_t, v4169);
let v4171 = !rt_eq(v4170, "");
if (!v4171) {
let v4172 = g_key("enum", p_name);
let v4173 = rt_lookup(p_t, v4172);
v4171 = !rt_eq(v4173, ""); }
let v4174 = v4171;
if (!v4174) {
let v4175 = g_key("module", p_name);
let v4176 = rt_lookup(p_t, v4175);
v4174 = !rt_eq(v4176, ""); }
if (v4174) {
g_error(p_t, "duplicate type name");
}
let v4178 = rt_eq(p_name, "Option");
if (!v4178) {
v4178 = rt_eq(p_name, "IntFn"); }
let v4179 = v4178;
if (!v4179) {
v4179 = rt_eq(p_name, "Some"); }
let v4180 = v4179;
if (!v4180) {
v4180 = rt_eq(p_name, "None"); }
let v4181 = v4180;
if (!v4181) {
let v4182 = rt_bytes(p_name);
let v4183 = (v4182>=4n);
if (v4183) {
let v4184 = rt_cut(p_name, 0n, 4n);
let v4185 = rt_eq(v4184, "Vec_");
if (!v4185) {
let v4186 = rt_cut(p_name, 0n, 4n);
v4185 = rt_eq(v4186, "Opt_"); }
v4183 = v4185; }
v4181 = v4183; }
if (v4181) {
g_error(p_t, "reserved type name");
}
let v4188 = rt_eq(p_name, "Task");
if (!v4188) {
let v4189 = g_isTask(p_name);
v4188 = v4189; }
let v4190 = v4188;
if (!v4190) {
v4190 = rt_eq(p_name, "Generic"); }
let v4191 = v4190;
if (!v4191) {
v4191 = rt_eq(p_name, "Result"); }
let v4192 = v4191;
if (!v4192) {
v4192 = rt_eq(p_name, "Ok"); }
let v4193 = v4192;
if (!v4193) {
v4193 = rt_eq(p_name, "Err"); }
let v4194 = v4193;
if (!v4194) {
let v4195 = rt_bytes(p_name);
let v4196 = (v4195>=4n);
if (v4196) {
let v4197 = rt_cut(p_name, 0n, 4n);
v4196 = rt_eq(v4197, "Res_"); }
v4194 = v4196; }
let v4198 = v4194;
if (!v4198) {
let v4199 = g_floating(p_name);
v4198 = v4199; }
let v4200 = v4198;
if (!v4200) {
v4200 = rt_eq(p_name, "Float"); }
let v4201 = v4200;
if (!v4201) {
let v4202 = g_scalarInt(p_name);
v4201 = v4202; }
let v4203 = v4201;
if (!v4203) {
v4203 = rt_eq(p_name, "Ints"); }
let v4204 = v4203;
if (!v4204) {
v4204 = rt_eq(p_name, "List"); }
let v4205 = v4204;
if (!v4205) {
v4205 = rt_eq(p_name, "Str"); }
let v4206 = v4205;
if (!v4206) {
v4206 = rt_eq(p_name, "Bool"); }
let v4207 = v4206;
if (!v4207) {
v4207 = rt_eq(p_name, "Table"); }
let v4208 = v4207;
if (!v4208) {
v4208 = rt_eq(p_name, "Text"); }
let v4209 = v4208;
if (!v4209) {
v4209 = rt_eq(p_name, "String"); }
let v4210 = v4209;
if (!v4210) {
v4210 = rt_eq(p_name, "Unit"); }
if (v4210) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v4214 = g_identifier(p_t);
let v4215 = v4214;
g_typeNameAvailable(p_t, v4215);
g_requireToken(p_t, "{");
let v4216 = 0n;
let v4217 = true;
while (true) {
let v4218 = v4217;
if (v4218) {
let v4219 = g_peek(p_t);
v4218 = !rt_eq(v4219, "}"); }
if (!(v4218)) break;
let v4221 = g_identifier(p_t);
let v4222 = g_cat(v4215, "::", v4221);
let v4223 = g_key("case", v4222);
let v4224 = v4223;
let v4225 = rt_hasKey(p_t, v4224);
if (v4225) {
g_error(p_t, "duplicate enum variant");
}
let v4227 = rt_digits(v4216);
rt_put(p_t, v4224, v4227);
let v4228 = rt_add(v4216, 1n);
v4216 = v4228;
let v4229 = g_accept(p_t, ",");
v4217 = v4229;
}
g_requireToken(p_t, "}");
if ((v4216==0n)) {
g_error(p_t, "empty enum");
}
let v4231 = g_key("enum", v4215);
let v4232 = rt_digits(v4216);
rt_put(p_t, v4231, v4232);
let v4233 = g_native(p_t);
if (v4233) {
let v4235 = g_typename(v4215);
let v4236 = g_cat("typedef Int ", v4235, ";");
g_declareType(p_t, v4236);
g_tracer(p_t, v4215, "");
}
}
function g_record(p_t) {
let v4239 = g_identifier(p_t);
let v4240 = v4239;
g_typeNameAvailable(p_t, v4240);
g_requireToken(p_t, "{");
let v4241 = "";
let v4242 = "";
let v4243 = "";
let v4244 = "";
let v4245 = "";
let v4246 = true;
let v4247 = 8n;
let v4248 = true;
while (true) {
let v4249 = v4248;
if (v4249) {
let v4250 = g_peek(p_t);
v4249 = !rt_eq(v4250, "}"); }
if (!(v4249)) break;
let v4252 = g_identifier(p_t);
let v4253 = v4252;
g_requireToken(p_t, ":");
let v4254 = g_kindOf(p_t);
let v4255 = v4254;
let v4256 = g_key("field", v4240);
let v4257 = g_key(v4256, v4253);
let v4258 = v4257;
let v4259 = rt_lookup(p_t, v4258);
if (!rt_eq(v4259, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v4258, v4255);
let v4261 = g_x64(p_t);
if (v4261) {
let v4263 = rt_concat("disp:", v4258);
let v4264 = rt_digits(v4247);
rt_put(p_t, v4263, v4264);
let v4265 = rt_add(v4247, 8n);
v4247 = v4265;
}
let v4266 = rt_lookup(p_t, "web");
if (rt_eq(v4266, "yes")) {
let v4268 = !rt_eq(v4255, "Bool");
if (v4268) {
v4268 = !rt_eq(v4255, "Int"); }
let v4269 = v4268;
if (v4269) {
v4269 = !rt_eq(v4255, "Str"); }
if (v4269) {
v4246 = false;
}
if (!rt_eq(v4245, "")) {
let v4272 = rt_concat(v4245, ",");
v4245 = v4272;
}
let v4273 = g_cat("[\"", v4253, "\",");
let v4274 = g_cat("\"", v4255, "\"]");
let v4275 = g_cat(v4245, v4273, v4274);
v4245 = v4275;
}
let v4276 = g_cat(v4241, v4255, ":");
v4241 = v4276;
let v4277 = rt_concat("m_", v4253);
let v4278 = g_declaration(p_t, v4255, v4277);
let v4279 = g_cat(v4242, v4278, "; ");
v4242 = v4279;
let v4280 = g_native(p_t);
if (v4280) {
let v4282 = rt_concat("m_", v4253);
let v4283 = g_traceField(v4255, v4282);
let v4284 = rt_concat(v4243, v4283);
v4243 = v4284;
}
if (!rt_eq(v4244, "")) {
let v4286 = rt_concat(v4244, ",");
v4244 = v4286;
}
let v4287 = g_cat(v4244, "m_", v4253);
v4244 = v4287;
let v4288 = g_accept(p_t, ",");
v4248 = v4288;
}
g_requireToken(p_t, "}");
if (rt_eq(v4241, "")) {
g_error(p_t, "record requires fields");
}
let v4290 = v4246;
if (v4290) {
v4290 = !rt_eq(v4245, ""); }
if (v4290) {
let v4292 = g_key("wire", v4240);
let v4293 = g_cat("[", v4245, "]");
rt_put(p_t, v4292, v4293);
}
g_registerFn(p_t, v4240, v4240, v4241);
let v4294 = g_key("struct", v4240);
rt_put(p_t, v4294, "yes");
let v4295 = g_native(p_t);
if (v4295) {
let v4297 = g_cat("typedef struct { ", v4242, "} R_");
let v4298 = g_cat(v4297, v4240, ";");
g_declareType(p_t, v4298);
g_tracer(p_t, v4240, v4243);
}
else {
let v4300 = g_cat("function g_", v4240, "(");
let v4301 = g_cat("){return {", v4244, "};}");
let v4302 = g_cat(v4300, v4244, v4301);
g_emit(p_t, v4302);
}
}
function g_signature(p_t, p_name) {
let v4305 = g_key("fn", p_name);
let v4306 = rt_lookup(p_t, v4305);
if (!rt_eq(v4306, "")) {
let v4308 = rt_concat("duplicate function ", p_name);
g_error(p_t, v4308);
}
g_requireToken(p_t, "(");
let v4309 = "";
let v4310 = "";
let v4311 = 0n;
let v4312 = g_accept(p_t, ")");
if ((!v4312)) {
let v4314 = true;
while (true) {
if (!(v4314)) break;
let v4316 = g_identifier(p_t);
let v4317 = v4316;
let v4318 = g_key("parameter", p_name);
let v4319 = g_key(v4318, v4317);
let v4320 = v4319;
let v4321 = rt_lookup(p_t, v4320);
if (!rt_eq(v4321, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v4323 = g_kindOf(p_t);
let v4324 = v4323;
rt_put(p_t, v4320, v4324);
let v4325 = g_key("param", p_name);
let v4326 = rt_digits(v4311);
let v4327 = g_key(v4325, v4326);
rt_put(p_t, v4327, v4317);
let v4328 = rt_add(v4311, 1n);
v4311 = v4328;
let v4329 = g_cat(v4309, v4324, ":");
v4309 = v4329;
if (!rt_eq(v4310, "")) {
let v4331 = rt_concat(v4310, ", ");
v4310 = v4331;
}
let v4332 = g_native(p_t);
if (v4332) {
let v4334 = g_typename(v4324);
let v4335 = g_cat(v4310, v4334, " ");
v4310 = v4335;
}
let v4336 = g_cat(v4310, "p_", v4317);
v4310 = v4336;
let v4337 = g_accept(p_t, ",");
v4314 = v4337;
}
g_requireToken(p_t, ")");
}
let v4338 = "Unit";
let v4339 = g_accept(p_t, "->");
if (v4339) {
let v4341 = g_kindOf(p_t);
v4338 = v4341;
}
g_registerFn(p_t, p_name, v4338, v4309);
let v4342 = g_key("arity", p_name);
let v4343 = rt_digits(v4311);
rt_put(p_t, v4342, v4343);
let v4344 = "function";
let v4345 = g_native(p_t);
if (v4345) {
let v4347 = g_typename(v4338);
v4344 = v4347;
let v4348 = g_key("async", p_name);
let v4349 = rt_lookup(p_t, v4348);
if (!rt_eq(v4349, "")) {
v4344 = "Future";
}
if (rt_eq(v4310, "")) {
v4310 = "void";
}
}
let v4352 = g_key("symbol", p_name);
let v4353 = rt_lookup(p_t, v4352);
let v4354 = g_cat(v4344, " ", v4353);
let v4355 = rt_concat(v4310, ")");
let v4356 = g_cat(v4354, "(", v4355);
return v4356;
}
function g_sibling(p_file, p_name) {
let v4359 = rt_bytes(p_file);
let v4360 = v4359;
while (true) {
let v4361 = (v4360>0n);
if (v4361) {
let v4362 = rt_sub(v4360, 1n);
let v4363 = rt_byteAt(p_file, v4362);
v4361 = (v4363!=47n); }
let v4364 = v4361;
if (v4364) {
let v4365 = rt_sub(v4360, 1n);
let v4366 = rt_byteAt(p_file, v4365);
v4364 = (v4366!=92n); }
if (!(v4364)) break;
let v4368 = rt_sub(v4360, 1n);
v4360 = v4368;
}
let v4369 = rt_cut(p_file, 0n, v4360);
let v4370 = g_cat(v4369, p_name, ".gran");
return v4370;
}
function g_interfaceDecl(p_t) {
let v4373 = g_identifier(p_t);
let v4374 = v4373;
let v4375 = g_key("interface", v4374);
let v4376 = v4375;
let v4377 = rt_lookup(p_t, v4376);
if (!rt_eq(v4377, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v4379 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v4380 = g_accept(p_t, "}");
if (!((!v4380))) break;
g_requireToken(p_t, "fn");
let v4382 = g_identifier(p_t);
let v4383 = v4382;
let v4384 = g_key(v4376, v4383);
let v4385 = v4384;
let v4386 = g_signature(p_t, v4385);
let v4387 = g_key("param", v4385);
let v4388 = g_key(v4387, "0");
let v4389 = rt_lookup(p_t, v4388);
let v4390 = !rt_eq(v4389, "self");
if (!v4390) {
let v4391 = g_key("parameter", v4385);
let v4392 = g_key(v4391, "self");
let v4393 = rt_lookup(p_t, v4392);
v4390 = !rt_eq(v4393, "Generic"); }
if (v4390) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v4395 = rt_digits(v4379);
let v4396 = g_key(v4376, v4395);
rt_put(p_t, v4396, v4383);
let v4397 = rt_add(v4379, 1n);
v4379 = v4397;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v4379==0n)) {
g_error(p_t, "empty interface");
}
let v4399 = rt_digits(v4379);
rt_put(p_t, v4376, v4399);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v4405 = g_key("param", p_name);
let v4406 = rt_digits(p_i);
let v4407 = g_key(v4405, v4406);
let v4408 = rt_lookup(p_t, v4407);
let v4409 = v4408;
let v4410 = g_key("parameter", p_name);
let v4411 = g_key(v4410, v4409);
let v4412 = rt_lookup(p_t, v4411);
return v4412;
}
function g_implementation(p_t, p_file, p_index) {
let v4415 = g_identifier(p_t);
let v4416 = v4415;
let v4417 = g_key("interface", v4416);
let v4418 = v4417;
let v4419 = rt_lookup(p_t, v4418);
if (rt_eq(v4419, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v4421 = g_identifier(p_t);
let v4422 = v4421;
let v4423 = g_key("struct", v4422);
let v4424 = rt_lookup(p_t, v4423);
if (rt_eq(v4424, "")) {
g_error(p_t, "impl requires a record");
}
let v4426 = g_key("impl", v4416);
let v4427 = g_key(v4426, v4422);
let v4428 = v4427;
let v4429 = rt_lookup(p_t, v4428);
if (!rt_eq(v4429, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v4431 = rt_concat(v4422, "::");
let v4432 = v4431;
g_requireToken(p_t, "{");
let v4433 = g_scan(p_t, p_file, v4432, p_index, true);
let v4434 = v4433;
g_requireToken(p_t, "}");
let v4435 = rt_lookup(p_t, v4418);
let v4436 = rt_number(v4435);
let v4437 = v4436;
let v4438 = rt_sub(v4434, p_index);
if ((v4438!=v4437)) {
g_error(p_t, "wrong method count");
}
let v4440 = rt_dictionary();
let v4441 = v4440;
let v4442 = p_index;
while (true) {
if (!((v4442<v4434))) break;
let v4444 = rt_digits(v4442);
let v4445 = g_key("function", v4444);
let v4446 = rt_lookup(p_t, v4445);
let v4447 = v4446;
rt_put(v4441, v4447, "yes");
let v4448 = rt_add(v4442, 1n);
v4442 = v4448;
}
let v4449 = 0n;
while (true) {
if (!((v4449<v4437))) break;
let v4451 = rt_digits(v4449);
let v4452 = g_key(v4418, v4451);
let v4453 = rt_lookup(p_t, v4452);
let v4454 = v4453;
let v4455 = g_key(v4418, v4454);
let v4456 = v4455;
let v4457 = rt_concat(v4432, v4454);
let v4458 = v4457;
let v4459 = rt_lookup(v4441, v4458);
if (rt_eq(v4459, "")) {
let v4461 = rt_concat("missing interface method ", v4458);
g_error(p_t, v4461);
}
let v4462 = g_key("generic", v4458);
let v4463 = rt_lookup(p_t, v4462);
if (!rt_eq(v4463, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v4465 = g_key("arity", v4456);
let v4466 = rt_lookup(p_t, v4465);
let v4467 = v4466;
let v4468 = g_key("arity", v4458);
let v4469 = rt_lookup(p_t, v4468);
if (!rt_eq(v4469, v4467)) {
let v4471 = rt_concat("wrong parameter count for ", v4458);
g_error(p_t, v4471);
}
let v4472 = 0n;
while (true) {
let v4473 = rt_number(v4467);
if (!((v4472<v4473))) break;
let v4475 = g_parameterKind(p_t, v4456, v4472);
let v4476 = g_concreteSelf(v4475, v4422);
let v4477 = g_parameterKind(p_t, v4458, v4472);
g_same(p_t, v4476, v4477);
let v4478 = rt_add(v4472, 1n);
v4472 = v4478;
}
let v4479 = g_key("fn", v4456);
let v4480 = rt_lookup(p_t, v4479);
let v4481 = g_concreteSelf(v4480, v4422);
let v4482 = g_key("fn", v4458);
let v4483 = rt_lookup(p_t, v4482);
g_same(p_t, v4481, v4483);
let v4484 = rt_add(v4449, 1n);
v4449 = v4484;
}
rt_put(p_t, v4428, "yes");
return v4434;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v4487 = p_index;
while (true) {
let v4488 = g_peek(p_t);
let v4489 = !rt_eq(v4488, "");
if (v4489) {
let v4490 = p_inlineBody;
if (v4490) {
let v4491 = g_peek(p_t);
v4490 = rt_eq(v4491, "}"); }
v4489 = (!v4490); }
if (!(v4489)) break;
let v4493 = rt_eq(p_space, "");
if (v4493) {
let v4494 = g_accept(p_t, "interface");
v4493 = v4494; }
if (v4493) {
g_interfaceDecl(p_t);
}
else {
let v4496 = rt_eq(p_space, "");
if (v4496) {
let v4497 = g_accept(p_t, "impl");
v4496 = v4497; }
if (v4496) {
let v4499 = g_implementation(p_t, p_file, v4487);
v4487 = v4499;
}
else {
let v4500 = g_accept(p_t, "mod");
if (v4500) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v4503 = g_identifier(p_t);
let v4504 = v4503;
let v4505 = g_key("module", v4504);
let v4506 = rt_lookup(p_t, v4505);
if (!rt_eq(v4506, "")) {
g_error(p_t, "duplicate module");
}
let v4508 = g_key("module", v4504);
rt_put(p_t, v4508, "yes");
let v4509 = rt_concat(v4504, "::");
let v4510 = v4509;
let v4511 = g_accept(p_t, ";");
if (v4511) {
let v4513 = rt_hasKey(p_t, "wasm");
if (v4513) {
g_error(p_t, "wasm requires inline modules");
}
let v4515 = rt_lookup(p_t, "pos");
let v4516 = v4515;
let v4517 = g_sibling(p_file, v4504);
let v4518 = v4517;
let v4519 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v4519)) {
let v4521 = rt_concat(v4504, ".gran");
v4518 = v4521;
}
let v4522 = g_key("dependency", v4504);
let v4523 = rt_hasKey(p_t, v4522);
if (v4523) {
let v4525 = g_key("dependencyFile", v4504);
let v4526 = rt_lookup(p_t, v4525);
v4518 = v4526;
let v4527 = g_key("dependency", v4504);
let v4528 = rt_lookup(p_t, v4527);
g_lex(p_t, v4518, v4528);
}
else {
if (rt_eq(p_file, v4518)) {
g_error(p_t, "cannot import current file");
}
let v4531 = rt_hasKey(p_t, "compilerSources");
if (v4531) {
let v4533 = g_kit(p_t, v4518);
g_lex(p_t, v4518, v4533);
}
else {
let v4535 = rt_readText(v4518);
g_lex(p_t, v4518, v4535);
}
}
let v4536 = g_scan(p_t, v4518, v4510, v4487, false);
v4487 = v4536;
rt_put(p_t, "pos", v4516);
}
else {
g_requireToken(p_t, "{");
let v4538 = g_scan(p_t, p_file, v4510, v4487, true);
v4487 = v4538;
g_requireToken(p_t, "}");
}
}
else {
let v4539 = rt_eq(p_space, "");
if (v4539) {
let v4540 = g_accept(p_t, "enum");
v4539 = v4540; }
if (v4539) {
g_enumeration(p_t);
}
else {
let v4542 = g_accept(p_t, "struct");
if (v4542) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v4546 = g_accept(p_t, "async");
let v4547 = v4546;
g_requireToken(p_t, "fn");
let v4548 = g_identifier(p_t);
let v4549 = rt_concat(p_space, v4548);
let v4550 = v4549;
if (v4547) {
let v4552 = rt_lookup(p_t, "web");
if (rt_eq(v4552, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v4554 = g_key("async", v4550);
rt_put(p_t, v4554, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v4555 = rt_eq(v4550, "Some");
if (!v4555) {
v4555 = rt_eq(v4550, "None"); }
let v4556 = v4555;
if (!v4556) {
v4556 = rt_eq(v4550, "print"); }
let v4557 = v4556;
if (!v4557) {
v4557 = rt_eq(v4550, "Ok"); }
let v4558 = v4557;
if (!v4558) {
v4558 = rt_eq(v4550, "Err"); }
if (v4558) {
g_error(p_t, "reserved function name");
}
let v4560 = rt_digits(v4487);
let v4561 = rt_concat("module_fn_", v4560);
let v4562 = v4561;
if (rt_eq(p_space, "")) {
let v4564 = rt_concat("g_", v4550);
v4562 = v4564;
}
let v4565 = g_key("symbol", v4550);
rt_put(p_t, v4565, v4562);
let v4566 = g_key("space", v4550);
rt_put(p_t, v4566, p_space);
let v4567 = g_accept(p_t, "<");
let v4568 = v4567;
if (v4568) {
let v4570 = g_identifier(p_t);
let v4571 = v4570;
rt_put(p_t, "typeVar", v4571);
rt_put(p_t, "concrete", "Generic");
let v4572 = g_key("generic", v4550);
rt_put(p_t, v4572, v4571);
let v4573 = g_accept(p_t, ":");
if (v4573) {
let v4575 = g_identifier(p_t);
let v4576 = v4575;
let v4577 = g_key("interface", v4576);
let v4578 = rt_lookup(p_t, v4577);
if (rt_eq(v4578, "")) {
g_error(p_t, "unknown interface bound");
}
let v4580 = g_key("constraint", v4550);
rt_put(p_t, v4580, v4576);
}
g_requireToken(p_t, ">");
let v4581 = g_key("template", v4550);
let v4582 = rt_lookup(p_t, "pos");
rt_put(p_t, v4581, v4582);
}
let v4583 = g_signature(p_t, v4550);
let v4584 = v4583;
rt_put(p_t, "typeVar", "");
if (v4568) {
let v4586 = g_key("param", v4550);
let v4587 = g_key(v4586, "0");
let v4588 = rt_lookup(p_t, v4587);
let v4589 = v4588;
let v4590 = g_key("parameter", v4550);
let v4591 = g_key(v4590, v4589);
let v4592 = rt_lookup(p_t, v4591);
if (!rt_eq(v4592, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v4594 = rt_digits(v4487);
let v4595 = g_key("function", v4594);
rt_put(p_t, v4595, v4550);
let v4596 = g_key("header", v4550);
rt_put(p_t, v4596, v4584);
let v4597 = g_key("body", v4550);
let v4598 = rt_lookup(p_t, "pos");
rt_put(p_t, v4597, v4598);
let v4599 = g_native(p_t);
let v4600 = v4599;
if (v4600) {
v4600 = (!v4568); }
if (v4600) {
let v4602 = rt_lookup(p_t, "prototypes");
let v4603 = g_cat(v4602, v4584, ";\n");
rt_put(p_t, "prototypes", v4603);
}
let v4604 = rt_add(v4487, 1n);
v4487 = v4604;
g_requireToken(p_t, "{");
let v4605 = 1n;
while (true) {
if (!((v4605>0n))) break;
let v4607 = g_take(p_t);
let v4608 = v4607;
if (rt_eq(v4608, "{")) {
let v4610 = rt_add(v4605, 1n);
v4605 = v4610;
}
if (rt_eq(v4608, "}")) {
let v4612 = rt_sub(v4605, 1n);
v4605 = v4612;
}
}
}
}
}
}
}
}
return v4487;
}
function g_fresh(p_t) {
let v4615 = rt_lookup(p_t, "counter");
let v4616 = rt_number(v4615);
let v4617 = rt_add(v4616, 1n);
let v4618 = rt_digits(v4617);
let v4619 = v4618;
rt_put(p_t, "counter", v4619);
let v4620 = rt_concat("v", v4619);
return v4620;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v4623 = rt_lookup(p_t, "scope");
let v4624 = g_key(v4623, p_name);
let v4625 = v4624;
let v4626 = rt_lookup(p_t, v4625);
if (!rt_eq(v4626, "")) {
let v4628 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v4628);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v4625, p_code);
let v4630 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v4630, "")) {
let v4632 = rt_lookup(p_t, "scope");
let v4633 = g_key("visible", v4632);
let v4634 = v4633;
let v4635 = rt_lookup(p_t, v4634);
let v4636 = g_cat("[\"", p_name, "\"]:");
let v4637 = rt_concat(p_code, ",");
let v4638 = g_cat(v4635, v4636, v4637);
rt_put(p_t, v4634, v4638);
}
let v4639 = g_key("kind", p_code);
rt_put(p_t, v4639, p_k);
if (p_mutable) {
let v4641 = g_key("mut", p_code);
rt_put(p_t, v4641, "yes");
}
else {
let v4643 = g_key("mut", p_code);
rt_put(p_t, v4643, "");
}
}
function g_findBinding(p_t, p_name) {
let v4646 = rt_lookup(p_t, "scope");
let v4647 = v4646;
while (true) {
if (!(!rt_eq(v4647, ""))) break;
let v4649 = g_key(v4647, p_name);
let v4650 = rt_lookup(p_t, v4649);
let v4651 = v4650;
if (!rt_eq(v4651, "")) {
return v4651;
}
let v4653 = g_key("parent", v4647);
let v4654 = rt_lookup(p_t, v4653);
v4647 = v4654;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v4657 = g_findBinding(p_t, p_name);
let v4658 = v4657;
if (rt_eq(v4658, "")) {
let v4660 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v4660);
}
let v4661 = g_key("kind", v4658);
let v4662 = rt_lookup(p_t, v4661);
let v4663 = v4662;
let v4664 = g_x64(p_t);
let v4665 = v4664;
if (v4665) {
v4665 = rt_eq(v4658, "arg"); }
if (v4665) {
let v4667 = g_Expr("Int", "-16(%rbp)");
return v4667;
}
let v4668 = rt_lookup(p_t, "lambda");
let v4669 = !rt_eq(v4668, "");
if (v4669) {
v4669 = !rt_eq(v4658, "arg"); }
if (v4669) {
g_same(p_t, "Int", v4663);
let v4671 = rt_lookup(p_t, "captureCount");
let v4672 = v4671;
let v4673 = g_x64(p_t);
if (v4673) {
let v4675 = rt_lookup(p_t, "captures");
let v4676 = v4675;
if (!rt_eq(v4676, "")) {
let v4678 = rt_concat(v4676, ", ");
v4676 = v4678;
}
let v4679 = rt_concat(v4676, v4658);
rt_put(p_t, "captures", v4679);
let v4680 = rt_number(v4672);
let v4681 = rt_add(v4680, 1n);
let v4682 = rt_digits(v4681);
rt_put(p_t, "captureCount", v4682);
let v4683 = module_fn_29(p_t, "Int", v4672);
let v4684 = v4683;
let v4685 = rt_concat("-24(%rbp), ", v4684.m_code);
let v4686 = module_fn_41(p_t, "Int", "gran_index", v4685);
return v4686;
}
let v4687 = rt_lookup(p_t, "captures");
let v4688 = g_cat(v4687, ",", v4658);
rt_put(p_t, "captures", v4688);
let v4689 = rt_number(v4672);
let v4690 = rt_add(v4689, 1n);
let v4691 = rt_digits(v4690);
rt_put(p_t, "captureCount", v4691);
let v4692 = g_cat("env[", v4672, "]");
let v4693 = g_Expr(v4663, v4692);
return v4693;
}
let v4694 = g_Expr(v4663, v4658);
return v4694;
}
function g_storeTemp(p_t, p_k, p_code) {
let v4697 = g_x64(p_t);
if (v4697) {
g_error(p_t, "unsupported x64 expression");
}
let v4699 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4699, "")) {
let v4701 = g_Expr(p_k, p_code);
return v4701;
}
if (rt_eq(p_k, "Unit")) {
let v4703 = rt_concat(p_code, ";");
g_emit(p_t, v4703);
let v4704 = g_Expr("Unit", "");
return v4704;
}
let v4705 = g_fresh(p_t);
let v4706 = g_localSlot(p_t, p_k, v4705);
let v4707 = v4706;
let v4708 = g_declaration(p_t, p_k, v4707);
let v4709 = rt_concat(p_code, ";");
let v4710 = g_cat(v4708, " = ", v4709);
g_emit(p_t, v4710);
g_root(p_t, p_k, v4707);
let v4711 = g_Expr(p_k, v4707);
return v4711;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v4714 = g_native(p_t);
if (v4714) {
let v4716 = g_typename(p_k);
let v4717 = g_cat("(", v4716, "){");
let v4718 = v4717;
if (p_ok) {
let v4720 = rt_concat(v4718, ".ok=true,.val=");
let v4721 = g_cat(v4720, p_value, "}");
return v4721;
}
let v4722 = rt_concat(v4718, ".ok=false,.err=");
let v4723 = g_cat(v4722, p_value, "}");
return v4723;
}
if (p_ok) {
let v4725 = g_cat("({ok:true,val:", p_value, "})");
return v4725;
}
let v4726 = g_cat("({ok:false,err:", p_value, "})");
return v4726;
}
function g_specialize(p_t, p_name, p_k) {
let v4729 = g_key("generic", p_name);
let v4730 = rt_lookup(p_t, v4729);
let v4731 = v4730;
if (rt_eq(v4731, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v4734 = g_key("constraint", p_name);
let v4735 = rt_lookup(p_t, v4734);
let v4736 = v4735;
let v4737 = !rt_eq(v4736, "");
if (v4737) {
let v4738 = g_key("impl", v4736);
let v4739 = g_key(v4738, p_k);
let v4740 = rt_lookup(p_t, v4739);
v4737 = rt_eq(v4740, ""); }
if (v4737) {
let v4742 = g_cat(p_k, " does not implement ", v4736);
g_error(p_t, v4742);
}
let v4743 = g_key(p_name, p_k);
let v4744 = v4743;
let v4745 = g_key("fn", v4744);
let v4746 = rt_lookup(p_t, v4745);
if (!rt_eq(v4746, "")) {
return v4744;
}
let v4748 = rt_lookup(p_t, "count");
let v4749 = v4748;
let v4750 = rt_lookup(p_t, "pos");
let v4751 = v4750;
let v4752 = rt_lookup(p_t, "typeVar");
let v4753 = v4752;
let v4754 = rt_lookup(p_t, "concrete");
let v4755 = v4754;
rt_put(p_t, "typeVar", v4731);
rt_put(p_t, "concrete", p_k);
let v4756 = g_key("template", p_name);
let v4757 = rt_lookup(p_t, v4756);
rt_put(p_t, "pos", v4757);
let v4758 = g_key("symbol", v4744);
let v4759 = rt_concat("instance_", v4749);
rt_put(p_t, v4758, v4759);
let v4760 = g_key("async", v4744);
let v4761 = g_key("async", p_name);
let v4762 = rt_lookup(p_t, v4761);
rt_put(p_t, v4760, v4762);
let v4763 = g_signature(p_t, v4744);
let v4764 = v4763;
let v4765 = g_key("function", v4749);
rt_put(p_t, v4765, v4744);
let v4766 = g_key("header", v4744);
rt_put(p_t, v4766, v4764);
let v4767 = g_key("body", v4744);
let v4768 = rt_lookup(p_t, "pos");
rt_put(p_t, v4767, v4768);
let v4769 = g_key("space", v4744);
let v4770 = g_key("space", p_name);
let v4771 = rt_lookup(p_t, v4770);
rt_put(p_t, v4769, v4771);
let v4772 = g_key("substitution", v4744);
rt_put(p_t, v4772, v4731);
let v4773 = g_key("actual", v4744);
rt_put(p_t, v4773, p_k);
let v4774 = rt_number(v4749);
let v4775 = rt_add(v4774, 1n);
let v4776 = rt_digits(v4775);
rt_put(p_t, "count", v4776);
let v4777 = g_native(p_t);
if (v4777) {
let v4779 = rt_lookup(p_t, "prototypes");
let v4780 = g_cat(v4779, v4764, ";\n");
rt_put(p_t, "prototypes", v4780);
}
rt_put(p_t, "typeVar", v4753);
rt_put(p_t, "concrete", v4755);
rt_put(p_t, "pos", v4751);
return v4744;
}
function g_showTypes(p_types) {
let v4783 = rt_dictionary();
let v4784 = v4783;
let v4785 = 0n;
let v4786 = 0n;
while (true) {
let v4787 = rt_bytes(p_types);
if (!((v4786<v4787))) break;
let v4789 = rt_byteAt(p_types, v4786);
if ((v4789==58n)) {
if ((v4785!=0n)) {
rt_pushText(v4784, ", ");
}
let v4792 = rt_cut(p_types, v4785, v4786);
rt_pushText(v4784, v4792);
let v4793 = rt_add(v4786, 1n);
v4785 = v4793;
}
let v4794 = rt_add(v4786, 1n);
v4786 = v4794;
}
let v4795 = rt_finish(v4784);
let v4796 = g_cat("(", v4795, ")");
return v4796;
}
function g_arithmeticBody(p_t, p_name, p_param) {
let v4799 = g_key("body", p_name);
let v4800 = rt_lookup(p_t, v4799);
let v4801 = v4800;
let v4802 = rt_eq(v4801, "");
if (!v4802) {
v4802 = rt_eq(p_param, ""); }
if (v4802) {
return false;
}
let v4804 = rt_number(v4801);
let v4805 = rt_add(v4804, 1n);
let v4806 = v4805;
let v4807 = rt_digits(v4806);
let v4808 = rt_lookup(p_t, v4807);
if (!rt_eq(v4808, "return")) {
return false;
}
let v4810 = rt_add(v4806, 1n);
let v4811 = v4810;
while (true) {
let v4812 = rt_add(v4806, 14n);
if (!((v4811<v4812))) break;
let v4814 = rt_digits(v4811);
let v4815 = rt_lookup(p_t, v4814);
let v4816 = v4815;
if (rt_eq(v4816, ";")) {
let v4818 = rt_add(v4811, 1n);
let v4819 = rt_digits(v4818);
let v4820 = rt_lookup(p_t, v4819);
return rt_eq(v4820, "}");
}
let v4821 = !rt_eq(v4816, p_param);
if (v4821) {
v4821 = !rt_eq(v4816, "+"); }
let v4822 = v4821;
if (v4822) {
v4822 = !rt_eq(v4816, "-"); }
let v4823 = v4822;
if (v4823) {
v4823 = !rt_eq(v4816, "*"); }
let v4824 = v4823;
if (v4824) {
v4824 = !rt_eq(v4816, "/"); }
let v4825 = v4824;
if (v4825) {
v4825 = !rt_eq(v4816, "%"); }
if (v4825) {
let v4827 = rt_bytes(v4816);
if ((v4827==0n)) {
return false;
}
let v4829 = 0n;
while (true) {
let v4830 = rt_bytes(v4816);
if (!((v4829<v4830))) break;
let v4832 = rt_byteAt(v4816, v4829);
let v4833 = (v4832<48n);
if (!v4833) {
let v4834 = rt_byteAt(v4816, v4829);
v4833 = (v4834>57n); }
if (v4833) {
return false;
}
let v4836 = rt_add(v4829, 1n);
v4829 = v4836;
}
}
let v4837 = rt_add(v4811, 1n);
v4811 = v4837;
}
return false;
}
function g_inlineArithmetic(p_t, p_name, p_param, p_value) {
let v4840 = rt_lookup(p_t, "pos");
let v4841 = v4840;
let v4842 = rt_lookup(p_t, "scope");
let v4843 = v4842;
let v4844 = g_key("mut", p_value);
let v4845 = rt_lookup(p_t, v4844);
let v4846 = v4845;
let v4847 = g_fresh(p_t);
rt_put(p_t, "scope", v4847);
g_bind(p_t, p_param, "Int", p_value, false);
let v4848 = g_key("body", p_name);
let v4849 = rt_lookup(p_t, v4848);
let v4850 = rt_number(v4849);
let v4851 = rt_add(v4850, 2n);
let v4852 = rt_digits(v4851);
rt_put(p_t, "pos", v4852);
let v4853 = g_expression(p_t, 1n);
let v4854 = v4853;
rt_put(p_t, "pos", v4841);
rt_put(p_t, "scope", v4843);
let v4855 = g_key("mut", p_value);
rt_put(p_t, v4855, v4846);
return v4854;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v4858 = "";
let v4859 = "";
let v4860 = p_receiver.m_kind;
if (!rt_eq(v4860, "")) {
let v4862 = rt_concat(v4860, ":");
v4858 = v4862;
v4859 = p_receiver.m_code;
}
let v4863 = "";
let v4864 = g_accept(p_t, ")");
if ((!v4864)) {
let v4866 = true;
while (true) {
if (!(v4866)) break;
let v4868 = g_expression(p_t, 1n);
let v4869 = v4868;
if (!rt_eq(v4860, "")) {
v4863 = v4869.m_code;
}
if (rt_eq(v4869.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v4860, "")) {
v4860 = v4869.m_kind;
}
if (!rt_eq(v4859, "")) {
let v4874 = rt_concat(v4859, ", ");
v4859 = v4874;
}
let v4875 = rt_concat(v4859, v4869.m_code);
v4859 = v4875;
let v4876 = g_cat(v4858, v4869.m_kind, ":");
v4858 = v4876;
let v4877 = g_accept(p_t, ",");
v4866 = v4877;
}
g_requireToken(p_t, ")");
}
let v4878 = g_parsingTemplate(p_t);
if (v4878) {
let v4880 = g_Expr("Generic", "");
return v4880;
}
let v4881 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4881, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v4883 = g_findBinding(p_t, p_original);
let v4884 = v4883;
let v4885 = !rt_eq(v4884, "");
if (v4885) {
let v4886 = g_key("kind", v4884);
let v4887 = rt_lookup(p_t, v4886);
v4885 = rt_eq(v4887, "IntFn"); }
if (v4885) {
g_same(p_t, "Int:", v4858);
let v4889 = g_x64(p_t);
if (v4889) {
let v4891 = g_cat(v4884, ", ", v4859);
let v4892 = module_fn_41(p_t, "Int", "gran_apply", v4891);
return v4892;
}
let v4893 = g_cat("rt_apply(", v4884, ", ");
let v4894 = g_cat(v4893, v4859, ")");
let v4895 = g_storeTemp(p_t, "Int", v4894);
return v4895;
}
if (rt_eq(p_original, "Some")) {
let v4897 = rt_eq(v4860, "");
if (!v4897) {
let v4898 = rt_concat(v4860, ":");
v4897 = !rt_eq(v4858, v4898); }
if (v4897) {
g_error(p_t, "Some expects one value");
}
let v4900 = g_optionKind(p_t, v4860);
let v4901 = v4900;
let v4902 = g_x64(p_t);
if (v4902) {
let v4904 = module_fn_46(p_t, v4901, v4860, v4859, true);
return v4904;
}
let v4905 = g_variant(p_t, v4901, true, v4859);
let v4906 = g_storeTemp(p_t, v4901, v4905);
return v4906;
}
let v4907 = rt_lookup(p_t, "web");
let v4908 = rt_eq(v4907, "yes");
if (v4908) {
let v4909 = rt_eq(p_original, "ui::decode");
if (!v4909) {
v4909 = rt_eq(p_original, "ui::post"); }
let v4910 = v4909;
if (!v4910) {
v4910 = rt_eq(p_original, "ui::int"); }
v4908 = v4910; }
if (v4908) {
let v4912 = rt_concat("Res_", v4860);
let v4913 = v4912;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v4858);
rt_put(p_t, "payload:Res_Int", "Int");
let v4915 = g_cat("rt_wireInt(", v4859, ")");
let v4916 = g_storeTemp(p_t, "Res_Int", v4915);
return v4916;
}
let v4917 = g_key("wire", v4860);
let v4918 = rt_lookup(p_t, v4917);
let v4919 = v4918;
if (rt_eq(v4919, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v4921 = g_cat(v4919, ", ", v4859);
let v4922 = v4921;
if (rt_eq(p_original, "ui::post")) {
let v4924 = rt_concat(v4860, ":Str:Str:");
g_same(p_t, v4924, v4858);
let v4925 = g_cat("rt_wirePost(", v4922, ")");
let v4926 = g_storeTemp(p_t, "Unit", v4925);
return v4926;
}
let v4927 = rt_concat(v4860, ":Str:");
g_same(p_t, v4927, v4858);
let v4928 = g_key("payload", v4913);
rt_put(p_t, v4928, v4860);
let v4929 = g_cat("rt_wireDecode(", v4922, ")");
let v4930 = g_storeTemp(p_t, v4913, v4929);
return v4930;
}
let v4931 = g_key("element", v4860);
let v4932 = rt_lookup(p_t, v4931);
let v4933 = v4932;
let v4934 = !rt_eq(v4933, "");
if (v4934) {
let v4935 = rt_eq(p_original, "len");
if (!v4935) {
v4935 = rt_eq(p_original, "append"); }
let v4936 = v4935;
if (!v4936) {
v4936 = rt_eq(p_original, "index"); }
v4934 = v4936; }
if (v4934) {
if (rt_eq(p_original, "len")) {
let v4939 = rt_concat(v4860, ":");
g_same(p_t, v4939, v4858);
let v4940 = g_x64(p_t);
if (v4940) {
let v4942 = module_fn_41(p_t, "Int", "gran_len", v4859);
return v4942;
}
let v4943 = g_native(p_t);
if (v4943) {
let v4945 = rt_concat(v4859, ".size");
let v4946 = g_Expr("Int", v4945);
return v4946;
}
let v4947 = g_cat("rt_len(", v4859, ")");
let v4948 = g_storeTemp(p_t, "Int", v4947);
return v4948;
}
if (rt_eq(p_original, "index")) {
let v4950 = rt_concat(v4860, ":Int:");
g_same(p_t, v4950, v4858);
let v4951 = g_x64(p_t);
if (v4951) {
let v4953 = module_fn_41(p_t, v4933, "gran_index", v4859);
return v4953;
}
let v4954 = g_vectorIndex(p_t, v4933, v4859);
return v4954;
}
let v4955 = rt_concat(v4933, ":");
let v4956 = g_cat(v4860, ":", v4955);
g_same(p_t, v4956, v4858);
let v4957 = g_x64(p_t);
if (v4957) {
let v4959 = module_fn_41(p_t, v4860, "gran_append", v4859);
return v4959;
}
let v4960 = g_native(p_t);
if ((!v4960)) {
let v4962 = g_cat("rt_append(", v4859, ")");
let v4963 = g_storeTemp(p_t, v4860, v4962);
return v4963;
}
let v4964 = rt_bytes(v4859);
let v4965 = rt_bytes(v4863);
let v4966 = rt_sub(v4964, v4965);
let v4967 = rt_sub(v4966, 2n);
let v4968 = rt_cut(v4859, 0n, v4967);
let v4969 = v4968;
let v4970 = g_typename(v4933);
let v4971 = g_cat("(", v4970, "[]){");
let v4972 = v4971;
let v4973 = g_cat("rt_extend(", v4969, ", ");
let v4974 = rt_concat(v4863, "})");
let v4975 = g_cat(v4973, v4972, v4974);
let v4976 = g_storeTemp(p_t, v4860, v4975);
return v4976;
}
let v4977 = g_specialize(p_t, p_original, v4860);
let v4978 = v4977;
let v4979 = rt_eq(v4978, "Ok");
if (!v4979) {
v4979 = rt_eq(v4978, "Err"); }
if (v4979) {
let v4981 = rt_lookup(p_t, "return");
let v4982 = v4981;
let v4983 = g_key("payload", v4982);
let v4984 = rt_lookup(p_t, v4983);
let v4985 = v4984;
if (rt_eq(v4985, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v4978, "Ok")) {
let v4988 = rt_concat(v4985, ":");
g_same(p_t, v4988, v4858);
}
else {
g_same(p_t, "Str:", v4858);
}
let v4990 = g_x64(p_t);
if (v4990) {
let v4992 = module_fn_46(p_t, v4982, v4860, v4859, rt_eq(v4978, "Ok"));
return v4992;
}
let v4993 = g_variant(p_t, v4982, rt_eq(v4978, "Ok"), v4859);
let v4994 = g_storeTemp(p_t, v4982, v4993);
return v4994;
}
if (rt_eq(v4978, "print")) {
let v4996 = !rt_eq(v4858, "F32:");
if (v4996) {
v4996 = !rt_eq(v4858, "F64:"); }
let v4997 = v4996;
if (v4997) {
v4997 = !rt_eq(v4858, "Int:"); }
let v4998 = v4997;
if (v4998) {
v4998 = !rt_eq(v4858, "UInt:"); }
let v4999 = v4998;
if (v4999) {
v4999 = !rt_eq(v4858, "Byte:"); }
let v5000 = v4999;
if (v5000) {
v5000 = !rt_eq(v4858, "Str:"); }
let v5001 = v5000;
if (v5001) {
v5001 = !rt_eq(v4858, "Bool:"); }
if (v5001) {
g_error(p_t, "print expects one scalar");
}
let v5003 = "rt_printStr";
if (rt_eq(v4858, "Int:")) {
v5003 = "rt_printInt";
}
let v5005 = rt_eq(v4858, "UInt:");
if (!v5005) {
v5005 = rt_eq(v4858, "Byte:"); }
if (v5005) {
v5003 = "rt_printUInt";
}
if (rt_eq(v4858, "Bool:")) {
v5003 = "rt_printBool";
}
if (rt_eq(v4858, "F32:")) {
v5003 = "rt_printF32";
}
if (rt_eq(v4858, "F64:")) {
v5003 = "rt_printF64";
}
let v5010 = g_x64(p_t);
if (v5010) {
let v5012 = rt_bytes(v5003);
let v5013 = rt_cut(v5003, 3n, v5012);
let v5014 = rt_concat("gran_", v5013);
let v5015 = module_fn_41(p_t, "Unit", v5014, v4859);
return v5015;
}
let v5016 = rt_concat(v4859, ")");
let v5017 = g_cat(v5003, "(", v5016);
let v5018 = g_storeTemp(p_t, "Unit", v5017);
return v5018;
}
let v5019 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v5019, "")) {
let v5021 = rt_eq(v4978, "tasks::sleep");
if (!v5021) {
v5021 = rt_eq(v4978, "tasks::yield_now"); }
if (v5021) {
let v5023 = "rt_taskYield";
if (rt_eq(v4978, "tasks::sleep")) {
g_same(p_t, "Int:", v4858);
v5023 = "rt_taskSleep";
}
else {
g_same(p_t, "", v4858);
}
let v5026 = g_x64(p_t);
if (v5026) {
let v5028 = g_taskKind(p_t, "Unit");
let v5029 = rt_bytes(v5023);
let v5030 = rt_cut(v5023, 3n, v5029);
let v5031 = rt_concat("gran_", v5030);
let v5032 = module_fn_41(p_t, v5028, v5031, v4859);
return v5032;
}
let v5033 = g_taskKind(p_t, "Unit");
let v5034 = rt_concat(v4859, ")");
let v5035 = g_cat(v5023, "(", v5034);
let v5036 = g_storeTemp(p_t, v5033, v5035);
return v5036;
}
let v5037 = rt_eq(v4978, "tasks::cancel");
if (!v5037) {
v5037 = rt_eq(v4978, "tasks::cancelled"); }
if (v5037) {
g_same(p_t, "Task_Unit:", v4858);
let v5039 = g_x64(p_t);
if (v5039) {
if (rt_eq(v4978, "tasks::cancel")) {
let v5042 = module_fn_41(p_t, "Bool", "gran_taskCancel", v4859);
return v5042;
}
let v5043 = module_fn_41(p_t, "Bool", "gran_taskCancelled", v4859);
return v5043;
}
if (rt_eq(v4978, "tasks::cancel")) {
let v5045 = g_cat("rt_taskCancel(", v4859, ")");
let v5046 = g_storeTemp(p_t, "Bool", v5045);
return v5046;
}
let v5047 = g_cat("rt_taskCancelled(", v4859, ")");
let v5048 = g_storeTemp(p_t, "Bool", v5047);
return v5048;
}
if (rt_eq(v4978, "tasks::ready")) {
let v5050 = g_isTask(v4860);
let v5051 = (!v5050);
if (!v5051) {
let v5052 = rt_concat(v4860, ":");
v5051 = !rt_eq(v4858, v5052); }
if (v5051) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v5054 = g_x64(p_t);
if (v5054) {
let v5056 = module_fn_41(p_t, "Bool", "gran_taskReady", v4859);
return v5056;
}
let v5057 = g_cat("rt_taskReady(", v4859, ")");
let v5058 = g_storeTemp(p_t, "Bool", v5057);
return v5058;
}
}
let v5059 = g_key("fn", v4978);
let v5060 = rt_lookup(p_t, v5059);
let v5061 = v5060;
if (rt_eq(v5061, "")) {
let v5063 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v5063);
}
let v5064 = g_key("async", v4978);
let v5065 = rt_lookup(p_t, v5064);
if (!rt_eq(v5065, "")) {
let v5067 = g_taskKind(p_t, v5061);
v5061 = v5067;
}
let v5068 = g_key("params", v4978);
let v5069 = rt_lookup(p_t, v5068);
let v5070 = v5069;
if (!rt_eq(v5070, v4858)) {
let v5072 = g_showTypes(v5070);
let v5073 = rt_concat("expected ", v5072);
let v5074 = g_showTypes(v4858);
let v5075 = g_cat(v5073, ", got ", v5074);
g_errorAt(p_t, p_token, v5075);
}
let v5076 = g_key("symbol", v4978);
let v5077 = rt_lookup(p_t, v5076);
let v5078 = v5077;
if (rt_eq(v5078, "")) {
let v5080 = rt_concat("g_", v4978);
v5078 = v5080;
}
let v5081 = g_key("builtin", v4978);
let v5082 = rt_lookup(p_t, v5081);
if (!rt_eq(v5082, "")) {
let v5084 = rt_bytes(v4978);
let v5085 = (v5084>=4n);
if (v5085) {
let v5086 = rt_cut(v4978, 0n, 4n);
v5085 = rt_eq(v5086, "host"); }
if (v5085) {
rt_put(p_t, "io", "yes");
if (rt_eq(v4978, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v5089 = rt_eq(v4978, "hostListen");
if (!v5089) {
v5089 = rt_eq(v4978, "hostPoll"); }
let v5090 = v5089;
if (!v5090) {
v5090 = rt_eq(v4978, "hostReply"); }
let v5091 = v5090;
if (!v5091) {
v5091 = rt_eq(v4978, "hostStop"); }
let v5092 = v5091;
if (!v5092) {
v5092 = rt_eq(v4978, "hostChannel"); }
if (v5092) {
rt_put(p_t, "serverHost", "yes");
}
let v5094 = rt_eq(v4978, "hostLaunch");
if (!v5094) {
v5094 = rt_eq(v4978, "hostJob"); }
let v5095 = v5094;
if (!v5095) {
v5095 = rt_eq(v4978, "hostSleep"); }
if (v5095) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v4978, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v4978, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v5099 = rt_eq(v4978, "hostRedis");
if (!v5099) {
v5099 = rt_eq(v4978, "hostRedisStart"); }
let v5100 = v5099;
if (!v5100) {
v5100 = rt_eq(v4978, "hostRedisPoll"); }
if (v5100) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v4978, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v5103 = rt_eq(v4978, "hostDownload");
if (!v5103) {
v5103 = rt_eq(v4978, "hostReceive"); }
if (v5103) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v4978, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v5106 = rt_eq(v4978, "hostStream");
if (!v5106) {
v5106 = rt_eq(v4978, "hostChunk"); }
let v5107 = v5106;
if (!v5107) {
v5107 = rt_eq(v4978, "hostSend"); }
if (v5107) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v5109 = rt_concat("rt_", v4978);
v5078 = v5109;
let v5110 = rt_bytes(v4978);
let v5111 = (v5110>4n);
if (v5111) {
let v5112 = rt_cut(v4978, 0n, 4n);
v5111 = rt_eq(v5112, "ui::"); }
if (v5111) {
let v5114 = rt_bytes(v4978);
let v5115 = rt_cut(v4978, 4n, v5114);
let v5116 = rt_concat("ui.", v5115);
v5078 = v5116;
}
}
let v5117 = g_x64(p_t);
if (v5117) {
let v5119 = rt_hasKey(p_t, "freestanding");
if (v5119) {
let v5121 = rt_eq(v4978, "lists::sorted");
if (v5121) {
let v5122 = rt_hasKey(p_t, "standardLists");
v5121 = v5122; }
if (v5121) {
v5078 = "gran_sortedInts";
}
let v5124 = rt_eq(v5061, "Int");
if (v5124) {
v5124 = rt_eq(v4858, "Int:"); }
let v5125 = v5124;
if (v5125) {
let v5126 = rt_lookup(p_t, "suspends");
v5125 = rt_eq(v5126, ""); }
let v5127 = v5125;
if (v5127) {
let v5128 = rt_lookup(p_t, "lambda");
v5127 = rt_eq(v5128, ""); }
if (v5127) {
let v5130 = g_key("param", v4978);
let v5131 = g_key(v5130, "0");
let v5132 = rt_lookup(p_t, v5131);
let v5133 = v5132;
let v5134 = g_arithmeticBody(p_t, v4978, v5133);
if (v5134) {
let v5136 = g_inlineArithmetic(p_t, v4978, v5133, v4859);
return v5136;
}
}
}
if (rt_eq(v4978, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v4978, "runtimeFree")) {
let v5139 = rt_hasKey(p_t, "freestanding");
if (v5139) {
let v5141 = module_fn_29(p_t, "Bool", "true");
return v5141;
}
let v5142 = module_fn_29(p_t, "Bool", "false");
return v5142;
}
let v5143 = g_key("struct", v4978);
let v5144 = rt_lookup(p_t, v5143);
if (!rt_eq(v5144, "")) {
let v5146 = module_fn_42(p_t, v4978, v4859);
return v5146;
}
let v5147 = g_key("builtin", v4978);
let v5148 = rt_lookup(p_t, v5147);
if (!rt_eq(v5148, "")) {
let v5150 = rt_concat("gran_", v4978);
v5078 = v5150;
}
let v5151 = module_fn_41(p_t, v5061, v5078, v4859);
return v5151;
}
let v5152 = g_native(p_t);
let v5153 = v5152;
if (v5153) {
let v5154 = g_key("struct", v4978);
let v5155 = rt_lookup(p_t, v5154);
v5153 = !rt_eq(v5155, ""); }
if (v5153) {
let v5157 = g_cat("(R_", v4978, "){");
let v5158 = g_cat(v5157, v4859, "}");
let v5159 = g_storeTemp(p_t, v5061, v5158);
return v5159;
}
let v5160 = rt_concat(v4859, ")");
let v5161 = g_cat(v5078, "(", v5160);
let v5162 = g_storeTemp(p_t, v5061, v5161);
return v5162;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v5165 = g_native(p_t);
if ((!v5165)) {
let v5167 = g_cat("rt_index(", p_values, ")");
let v5168 = g_storeTemp(p_t, p_elem, v5167);
return v5168;
}
let v5169 = g_typename(p_elem);
let v5170 = g_cat("*(", v5169, " *)rt_element(");
let v5171 = g_cat(v5170, p_values, ")");
let v5172 = g_storeTemp(p_t, p_elem, v5171);
return v5172;
}
function g_listLiteral(p_t) {
let v5175 = rt_lookup(p_t, "hint");
let v5176 = g_key("element", v5175);
let v5177 = rt_lookup(p_t, v5176);
let v5178 = v5177;
rt_put(p_t, "hint", "");
let v5179 = "";
let v5180 = 0n;
let v5181 = true;
while (true) {
let v5182 = v5181;
if (v5182) {
let v5183 = g_peek(p_t);
v5182 = !rt_eq(v5183, "]"); }
if (!(v5182)) break;
let v5185 = g_expression(p_t, 1n);
let v5186 = v5185;
if (rt_eq(v5178, "")) {
v5178 = v5186.m_kind;
}
g_same(p_t, v5178, v5186.m_kind);
if ((v5180>0n)) {
let v5189 = rt_concat(v5179, ", ");
v5179 = v5189;
}
let v5190 = rt_concat(v5179, v5186.m_code);
v5179 = v5190;
let v5191 = rt_add(v5180, 1n);
v5180 = v5191;
let v5192 = g_accept(p_t, ",");
v5181 = v5192;
}
g_requireToken(p_t, "]");
if (rt_eq(v5178, "")) {
v5178 = "Int";
}
let v5194 = g_listKind(p_t, v5178);
let v5195 = v5194;
let v5196 = g_x64(p_t);
if (v5196) {
let v5198 = module_fn_45(p_t, v5179, v5195, v5178);
return v5198;
}
let v5199 = g_native(p_t);
if ((!v5199)) {
let v5201 = g_cat("[", v5179, "]");
let v5202 = g_storeTemp(p_t, v5195, v5201);
return v5202;
}
if (!rt_eq(v5178, "Int")) {
let v5204 = "NULL";
let v5205 = g_managed(v5178);
if (v5205) {
let v5207 = g_typename(v5178);
let v5208 = rt_concat("rt_trace_", v5207);
v5204 = v5208;
}
let v5209 = "NULL";
if ((v5180>0n)) {
let v5211 = g_typename(v5178);
let v5212 = g_cat("(", v5211, "[]){");
let v5213 = g_cat(v5212, v5179, "}");
v5209 = v5213;
}
let v5214 = g_typename(v5178);
let v5215 = g_cat("sizeof(", v5214, "), ");
let v5216 = v5215;
let v5217 = rt_digits(v5180);
let v5218 = g_cat(v5217, ", ", v5216);
let v5219 = g_cat(v5209, ", ", v5218);
let v5220 = v5219;
let v5221 = rt_concat(v5204, ")");
let v5222 = g_cat("rt_vector(", v5220, v5221);
let v5223 = g_storeTemp(p_t, v5195, v5222);
return v5223;
}
if ((v5180==0n)) {
let v5225 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v5225;
}
let v5226 = g_cat("rt_list((Int[]){", v5179, "}, ");
let v5227 = v5226;
let v5228 = rt_digits(v5180);
let v5229 = g_cat(v5227, v5228, ")");
let v5230 = g_storeTemp(p_t, "Ints", v5229);
return v5230;
}
function g_quoteToken(p_t, p_word) {
let v5233 = g_native(p_t);
let v5234 = v5233;
let v5235 = rt_lookup(p_t, "web");
let v5236 = rt_eq(v5235, "yes");
let v5237 = (!v5234);
if (v5237) {
v5237 = (!v5236); }
if (v5237) {
return p_word;
}
let v5239 = rt_dictionary();
let v5240 = v5239;
let v5241 = 0n;
let v5242 = 0n;
while (true) {
let v5243 = rt_bytes(p_word);
if (!((v5242<v5243))) break;
let v5245 = rt_byteAt(p_word, v5242);
let v5246 = v5245;
let v5247 = v5234;
if (v5247) {
v5247 = (v5246==63n); }
let v5248 = v5247;
if (!v5248) {
let v5249 = v5236;
if (v5249) {
v5249 = (v5246==60n); }
v5248 = v5249; }
if (v5248) {
let v5251 = rt_cut(p_word, v5241, v5242);
rt_pushText(v5240, v5251);
if (v5234) {
rt_pushText(v5240, "\\?");
}
else {
rt_pushText(v5240, "\\x3c");
}
let v5254 = rt_add(v5242, 1n);
v5241 = v5254;
}
let v5255 = rt_add(v5242, 1n);
v5242 = v5255;
}
let v5256 = rt_cut(p_word, v5241, v5242);
rt_pushText(v5240, v5256);
let v5257 = rt_finish(v5240);
return v5257;
}
function g_suspend(p_t, p_job) {
let v5260 = rt_lookup(p_t, "suspends");
if (rt_eq(v5260, "")) {
g_error(p_t, "await requires async fn");
}
let v5262 = g_parsingTemplate(p_t);
if (v5262) {
let v5264 = g_Expr("Generic", "");
return v5264;
}
let v5265 = g_key("joined", p_job.m_kind);
let v5266 = rt_lookup(p_t, v5265);
let v5267 = v5266;
if (rt_eq(v5267, "")) {
g_error(p_t, "await expects a Task");
}
let v5269 = g_x64(p_t);
if (v5269) {
let v5271 = module_fn_37(p_t, p_job, v5267);
return v5271;
}
let v5272 = g_native(p_t);
if ((!v5272)) {
let v5274 = g_cat("(yield ", p_job.m_code, ")");
let v5275 = g_storeTemp(p_t, v5267, v5274);
return v5275;
}
let v5276 = rt_lookup(p_t, "counter");
let v5277 = rt_number(v5276);
let v5278 = rt_add(v5277, 1n);
let v5279 = rt_digits(v5278);
let v5280 = v5279;
rt_put(p_t, "counter", v5280);
let v5281 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v5281);
let v5282 = g_cat("self->pc = ", v5280, "; return; case ");
let v5283 = g_cat(v5282, v5280, ":;");
g_emit(p_t, v5283);
let v5284 = g_Expr("Unit", "");
let v5285 = v5284;
if (!rt_eq(v5267, "Unit")) {
let v5287 = g_typename(v5267);
let v5288 = g_cat("*(", v5287, " *)self->wait->value");
let v5289 = g_storeTemp(p_t, v5267, v5288);
v5285 = v5289;
}
g_emit(p_t, "self->wait = NULL;");
return v5285;
}
function g_closure(p_t) {
let v5292 = rt_lookup(p_t, "lambda");
if (!rt_eq(v5292, "")) {
g_error(p_t, "nested closure");
}
let v5294 = g_identifier(p_t);
let v5295 = v5294;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v5296 = g_fresh(p_t);
let v5297 = v5296;
let v5298 = rt_lookup(p_t, "scope");
let v5299 = v5298;
let v5300 = g_key("parent", v5297);
rt_put(p_t, v5300, v5299);
rt_put(p_t, "scope", v5297);
g_bind(p_t, v5295, "Int", "arg", false);
rt_put(p_t, "lambda", v5297);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v5301 = g_x64(p_t);
if (v5301) {
module_fn_49(p_t, v5297);
}
let v5303 = g_expression(p_t, 1n);
let v5304 = v5303;
g_same(p_t, "Int", v5304.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v5299);
let v5305 = rt_lookup(p_t, "captures");
let v5306 = v5305;
let v5307 = g_x64(p_t);
if (v5307) {
let v5309 = module_fn_50(p_t, v5297, v5304.m_code, v5306);
return v5309;
}
let v5310 = g_native(p_t);
if ((!v5310)) {
let v5312 = g_cat("((env)=>arg=>", v5304.m_code, ")([");
let v5313 = v5312;
let v5314 = g_cat(v5313, v5306, "])");
let v5315 = g_storeTemp(p_t, "IntFn", v5314);
return v5315;
}
let v5316 = rt_concat("lambda_", v5297);
let v5317 = v5316;
let v5318 = g_cat("static Int ", v5317, "(Int arg, const Int *env) { (void)env; return ");
let v5319 = v5318;
let v5320 = g_cat(v5319, v5304.m_code, "; }");
g_declareType(p_t, v5320);
let v5321 = g_cat("rt_closure(", v5317, ",(Int[]){");
let v5322 = g_cat(v5321, v5306, "},sizeof(Int)*");
let v5323 = v5322;
let v5324 = rt_lookup(p_t, "captureCount");
let v5325 = g_cat(v5323, v5324, ")");
let v5326 = g_storeTemp(p_t, "IntFn", v5325);
return v5326;
}
function g_interpolate(p_t, p_raw) {
let v5329 = 1n;
let v5330 = v5329;
let v5331 = "\"\"";
while (true) {
let v5332 = rt_bytes(p_raw);
let v5333 = rt_sub(v5332, 1n);
if (!((v5329<v5333))) break;
let v5335 = rt_byteAt(p_raw, v5329);
if ((v5335==123n)) {
let v5337 = rt_cut(p_raw, v5330, v5329);
let v5338 = g_cat("\"", v5337, "\"");
let v5339 = g_quoteToken(p_t, v5338);
let v5340 = v5339;
let v5341 = g_cat("rt_concat(", v5331, ",");
let v5342 = g_cat(v5341, v5340, ")");
v5331 = v5342;
let v5343 = rt_add(v5329, 1n);
v5329 = v5343;
let v5344 = v5329;
while (true) {
let v5345 = rt_bytes(p_raw);
let v5346 = rt_sub(v5345, 1n);
let v5347 = (v5329<v5346);
if (v5347) {
let v5348 = rt_byteAt(p_raw, v5329);
v5347 = (v5348!=125n); }
if (!(v5347)) break;
let v5350 = rt_add(v5329, 1n);
v5329 = v5350;
}
let v5351 = rt_bytes(p_raw);
let v5352 = rt_sub(v5351, 1n);
if ((v5329==v5352)) {
g_error(p_t, "unclosed interpolation");
}
let v5354 = rt_cut(p_raw, v5344, v5329);
let v5355 = rt_lookup(p_t, "pos");
let v5356 = g_variable(p_t, v5354, v5355);
let v5357 = v5356;
let v5358 = v5357.m_code;
if (rt_eq(v5357.m_kind, "Int")) {
let v5360 = g_cat("rt_digits(", v5358, ")");
v5358 = v5360;
}
else {
if (rt_eq(v5357.m_kind, "Bool")) {
let v5362 = g_cat("(", v5358, " ? \"true\" : \"false\")");
v5358 = v5362;
}
else {
g_same(p_t, "Str", v5357.m_kind);
}
}
let v5364 = g_cat("rt_concat(", v5331, ",");
let v5365 = g_cat(v5364, v5358, ")");
v5331 = v5365;
let v5366 = rt_add(v5329, 1n);
v5330 = v5366;
}
let v5367 = rt_add(v5329, 1n);
v5329 = v5367;
}
let v5368 = rt_cut(p_raw, v5330, v5329);
let v5369 = g_cat("\"", v5368, "\"");
let v5370 = g_quoteToken(p_t, v5369);
let v5371 = v5370;
let v5372 = g_cat("rt_concat(", v5331, ",");
let v5373 = g_cat(v5372, v5371, ")");
let v5374 = g_storeTemp(p_t, "Str", v5373);
return v5374;
}
function g_atom(p_t) {
let v5377 = rt_lookup(p_t, "lambda");
let v5378 = !rt_eq(v5377, "");
if (v5378) {
let v5379 = g_peek(p_t);
let v5380 = rt_byteAt(v5379, 0n);
let v5381 = g_letter(v5380);
v5378 = (!v5381); }
let v5382 = v5378;
if (v5382) {
let v5383 = g_peek(p_t);
let v5384 = rt_byteAt(v5383, 0n);
let v5385 = g_digit(v5384);
v5382 = (!v5385); }
let v5386 = v5382;
if (v5386) {
let v5387 = g_peek(p_t);
v5386 = !rt_eq(v5387, "("); }
let v5388 = v5386;
if (v5388) {
let v5389 = g_peek(p_t);
v5388 = !rt_eq(v5389, "-"); }
if (v5388) {
g_error(p_t, "expected integer closure operand");
}
let v5391 = g_accept(p_t, "|");
if (v5391) {
let v5393 = g_closure(p_t);
return v5393;
}
let v5394 = g_peek(p_t);
let v5395 = rt_eq(v5394, "f");
if (v5395) {
let v5396 = rt_lookup(p_t, "pos");
let v5397 = rt_number(v5396);
let v5398 = rt_add(v5397, 1n);
let v5399 = rt_digits(v5398);
let v5400 = rt_lookup(p_t, v5399);
let v5401 = rt_byteAt(v5400, 0n);
v5395 = (v5401==34n); }
if (v5395) {
let v5403 = g_take(p_t);
let v5404 = g_x64(p_t);
if (v5404) {
let v5406 = g_take(p_t);
let v5407 = module_fn_51(p_t, v5406);
return v5407;
}
let v5408 = g_take(p_t);
let v5409 = g_interpolate(p_t, v5408);
return v5409;
}
let v5410 = g_accept(p_t, "None");
if (v5410) {
let v5412 = rt_lookup(p_t, "hint");
let v5413 = v5412;
let v5414 = g_key("optional", v5413);
let v5415 = rt_lookup(p_t, v5414);
if (rt_eq(v5415, "")) {
g_error(p_t, "None requires Option type");
}
let v5417 = g_x64(p_t);
if (v5417) {
let v5419 = module_fn_29(p_t, "Int", "0");
let v5420 = v5419;
let v5421 = module_fn_46(p_t, v5413, "Int", v5420.m_code, false);
return v5421;
}
let v5422 = g_native(p_t);
if (v5422) {
let v5424 = g_typename(v5413);
let v5425 = g_cat("(", v5424, "){0}");
let v5426 = g_storeTemp(p_t, v5413, v5425);
return v5426;
}
let v5427 = g_storeTemp(p_t, v5413, "({ok:false})");
return v5427;
}
let v5428 = g_accept(p_t, "await");
if (v5428) {
let v5430 = g_expression(p_t, 7n);
let v5431 = g_suspend(p_t, v5430);
return v5431;
}
let v5432 = g_accept(p_t, "[");
if (v5432) {
let v5434 = g_listLiteral(p_t);
return v5434;
}
let v5435 = g_accept(p_t, "(");
if (v5435) {
let v5437 = g_expression(p_t, 1n);
let v5438 = v5437;
g_requireToken(p_t, ")");
return v5438;
}
let v5439 = g_accept(p_t, "!");
if (v5439) {
let v5441 = g_expression(p_t, 7n);
let v5442 = v5441;
g_same(p_t, "Bool", v5442.m_kind);
let v5443 = g_x64(p_t);
if (v5443) {
let v5445 = module_fn_41(p_t, "Bool", "gran_not", v5442.m_code);
return v5445;
}
let v5446 = g_cat("(!", v5442.m_code, ")");
let v5447 = g_Expr("Bool", v5446);
return v5447;
}
let v5448 = g_accept(p_t, "-");
if (v5448) {
let v5450 = g_expression(p_t, 7n);
let v5451 = v5450;
let v5452 = g_parsingTemplate(p_t);
let v5453 = v5452;
if (v5453) {
v5453 = rt_eq(v5451.m_kind, "Generic"); }
if (v5453) {
return v5451;
}
let v5455 = g_x64(p_t);
let v5456 = v5455;
if (v5456) {
let v5457 = g_floating(v5451.m_kind);
v5456 = v5457; }
if (v5456) {
let v5459 = module_fn_41(p_t, v5451.m_kind, "gran_fneg", v5451.m_code);
return v5459;
}
let v5460 = g_floating(v5451.m_kind);
if (v5460) {
let v5462 = g_cat("(-", v5451.m_code, ")");
let v5463 = g_Expr(v5451.m_kind, v5462);
return v5463;
}
g_same(p_t, "Int", v5451.m_kind);
let v5464 = g_x64(p_t);
if (v5464) {
let v5466 = module_fn_41(p_t, "Int", "gran_neg", v5451.m_code);
return v5466;
}
let v5467 = g_cat("rt_neg(", v5451.m_code, ")");
let v5468 = g_storeTemp(p_t, "Int", v5467);
return v5468;
}
let v5469 = g_peek(p_t);
let v5470 = v5469;
let v5471 = rt_eq(v5470, "true");
if (!v5471) {
v5471 = rt_eq(v5470, "false"); }
if (v5471) {
let v5473 = g_x64(p_t);
if (v5473) {
let v5475 = g_take(p_t);
let v5476 = module_fn_29(p_t, "Bool", v5475);
return v5476;
}
let v5477 = g_take(p_t);
let v5478 = g_Expr("Bool", v5477);
return v5478;
}
let v5479 = rt_byteAt(v5470, 0n);
let v5480 = g_digit(v5479);
if (v5480) {
let v5482 = g_take(p_t);
let v5483 = g_key("floatKind", v5470);
let v5484 = rt_lookup(p_t, v5483);
let v5485 = v5484;
if (!rt_eq(v5485, "")) {
let v5487 = g_key("floatValue", v5470);
let v5488 = rt_lookup(p_t, v5487);
let v5489 = v5488;
let v5490 = g_x64(p_t);
if (v5490) {
let v5492 = g_cat("\"", v5489, "\"");
let v5493 = module_fn_29(p_t, "Str", v5492);
let v5494 = v5493;
let v5495 = "gran_decimalValue";
if (rt_eq(v5485, "F32")) {
v5495 = "gran_single";
}
let v5497 = module_fn_41(p_t, v5485, v5495, v5494.m_code);
return v5497;
}
if (rt_eq(v5485, "F32")) {
let v5499 = g_cat("rt_f32(", v5489, ")");
let v5500 = g_Expr(v5485, v5499);
return v5500;
}
let v5501 = g_Expr(v5485, v5489);
return v5501;
}
let v5502 = "Int";
let v5503 = v5470;
let v5504 = rt_bytes(v5470);
let v5505 = v5504;
let v5506 = rt_sub(v5505, 1n);
let v5507 = rt_byteAt(v5470, v5506);
if ((v5507==117n)) {
v5502 = "UInt";
let v5509 = rt_sub(v5505, 1n);
let v5510 = rt_cut(v5470, 0n, v5509);
v5503 = v5510;
}
else {
let v5511 = rt_sub(v5505, 2n);
let v5512 = rt_byteAt(v5470, v5511);
if ((v5512==117n)) {
v5502 = "Byte";
let v5514 = rt_sub(v5505, 2n);
let v5515 = rt_cut(v5470, 0n, v5514);
v5503 = v5515;
}
}
let v5516 = g_x64(p_t);
if (v5516) {
let v5518 = module_fn_29(p_t, v5502, v5503);
return v5518;
}
let v5519 = g_native(p_t);
if ((!v5519)) {
let v5521 = rt_concat(v5503, "n");
let v5522 = g_Expr(v5502, v5521);
return v5522;
}
if (rt_eq(v5502, "Int")) {
let v5524 = g_cat("INT64_C(", v5503, ")");
let v5525 = g_Expr(v5502, v5524);
return v5525;
}
let v5526 = g_cat("UINT64_C(", v5503, ")");
let v5527 = g_Expr(v5502, v5526);
return v5527;
}
let v5528 = rt_byteAt(v5470, 0n);
if ((v5528==34n)) {
let v5530 = g_x64(p_t);
if (v5530) {
let v5532 = g_take(p_t);
let v5533 = module_fn_29(p_t, "Str", v5532);
return v5533;
}
let v5534 = g_take(p_t);
let v5535 = g_quoteToken(p_t, v5534);
let v5536 = g_Expr("Str", v5535);
return v5536;
}
let v5537 = rt_lookup(p_t, "pos");
let v5538 = v5537;
let v5539 = g_identifier(p_t);
let v5540 = v5539;
let v5541 = g_accept(p_t, "::");
if (v5541) {
let v5543 = v5540;
let v5544 = g_identifier(p_t);
let v5545 = g_cat(v5540, "::", v5544);
v5540 = v5545;
let v5546 = g_key("enum", v5543);
let v5547 = rt_lookup(p_t, v5546);
if (!rt_eq(v5547, "")) {
let v5549 = g_key("case", v5540);
let v5550 = rt_lookup(p_t, v5549);
let v5551 = v5550;
if (rt_eq(v5551, "")) {
g_errorAt(p_t, v5538, "unknown enum variant");
}
let v5553 = g_x64(p_t);
if (v5553) {
let v5555 = module_fn_29(p_t, v5543, v5551);
return v5555;
}
let v5556 = g_native(p_t);
if (v5556) {
let v5558 = g_Expr(v5543, v5551);
return v5558;
}
let v5559 = rt_concat(v5551, "n");
let v5560 = g_Expr(v5543, v5559);
return v5560;
}
}
let v5561 = g_accept(p_t, "(");
if (v5561) {
let v5563 = rt_lookup(p_t, "currentSpace");
let v5564 = rt_concat(v5563, v5540);
let v5565 = v5564;
let v5566 = g_key("fn", v5565);
let v5567 = rt_lookup(p_t, v5566);
if (!rt_eq(v5567, "")) {
v5540 = v5565;
}
let v5569 = g_Expr("", "");
let v5570 = g_call(p_t, v5540, v5569, v5538);
return v5570;
}
let v5571 = g_variable(p_t, v5540, v5538);
return v5571;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v5576 = rt_eq(p_op, "==");
if (!v5576) {
v5576 = rt_eq(p_op, "!="); }
if (v5576) {
return 3n;
}
let v5578 = rt_eq(p_op, "<");
if (!v5578) {
v5578 = rt_eq(p_op, ">"); }
let v5579 = v5578;
if (!v5579) {
v5579 = rt_eq(p_op, "<="); }
let v5580 = v5579;
if (!v5580) {
v5580 = rt_eq(p_op, ">="); }
if (v5580) {
return 4n;
}
let v5582 = rt_eq(p_op, "+");
if (!v5582) {
v5582 = rt_eq(p_op, "-"); }
if (v5582) {
return 5n;
}
let v5584 = rt_eq(p_op, "*");
if (!v5584) {
v5584 = rt_eq(p_op, "/"); }
let v5585 = v5584;
if (!v5585) {
v5585 = rt_eq(p_op, "%"); }
if (v5585) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v5589 = g_parsingTemplate(p_t);
let v5590 = v5589;
if (v5590) {
let v5591 = rt_eq(p_a.m_kind, "Generic");
if (!v5591) {
v5591 = rt_eq(p_b.m_kind, "Generic"); }
v5590 = v5591; }
if (v5590) {
let v5593 = g_Expr("Generic", "");
return v5593;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v5594 = g_floating(p_a.m_kind);
if (v5594) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v5597 = g_x64(p_t);
if (v5597) {
let v5599 = module_fn_48(p_t, p_op, p_a, p_b);
return v5599;
}
let v5600 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5601 = g_cat("(", v5600, ")");
let v5602 = v5601;
let v5603 = g_precedence(p_op);
if ((v5603<=4n)) {
let v5605 = g_Expr("Bool", v5602);
return v5605;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v5607 = g_cat("rt_f32(", v5602, ")");
v5602 = v5607;
}
let v5608 = g_storeTemp(p_t, p_a.m_kind, v5602);
return v5608;
}
let v5609 = rt_eq(p_op, "==");
if (!v5609) {
v5609 = rt_eq(p_op, "!="); }
if (v5609) {
if (rt_eq(p_a.m_kind, "Str")) {
let v5612 = g_x64(p_t);
if (v5612) {
let v5614 = module_fn_44(p_t, p_op, p_a, p_b);
return v5614;
}
let v5615 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v5615 = "!rt_eq(";
}
let v5617 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5618 = g_cat(v5615, v5617, ")");
let v5619 = g_Expr("Bool", v5618);
return v5619;
}
let v5620 = g_scalarInt(p_a.m_kind);
let v5621 = (!v5620);
if (v5621) {
v5621 = !rt_eq(p_a.m_kind, "Bool"); }
let v5622 = v5621;
if (v5622) {
let v5623 = g_key("enum", p_a.m_kind);
let v5624 = rt_lookup(p_t, v5623);
v5622 = rt_eq(v5624, ""); }
if (v5622) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v5627 = g_scalarInt(p_a.m_kind);
if ((!v5627)) {
g_error(p_t, "expected integer operands");
}
}
let v5629 = g_precedence(p_op);
if ((v5629<=4n)) {
let v5631 = g_x64(p_t);
if (v5631) {
let v5633 = module_fn_44(p_t, p_op, p_a, p_b);
return v5633;
}
let v5634 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5635 = g_cat("(", v5634, ")");
let v5636 = g_Expr("Bool", v5635);
return v5636;
}
let v5637 = "add";
if (rt_eq(p_op, "-")) {
v5637 = "sub";
}
if (rt_eq(p_op, "*")) {
v5637 = "mul";
}
if (rt_eq(p_op, "/")) {
v5637 = "div";
}
if (rt_eq(p_op, "%")) {
v5637 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v5643 = g_cat(p_a.m_kind, "_", v5637);
v5637 = v5643;
}
let v5644 = rt_eq(v5637, "rem");
if (v5644) {
let v5645 = rt_hasKey(p_t, "freestanding");
v5644 = v5645; }
if (v5644) {
let v5647 = module_fn_30(p_t, p_b.m_code);
let v5648 = v5647;
let v5649 = (v5648>=2n);
if (v5649) {
let v5650 = rt_hasKey(p_t, "arm");
v5649 = (!v5650); }
if (v5649) {
let v5652 = module_fn_31(p_t, p_a.m_code, v5648);
return v5652;
}
}
let v5653 = g_x64(p_t);
if (v5653) {
let v5655 = rt_concat("gran_", v5637);
let v5656 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5657 = module_fn_41(p_t, p_a.m_kind, v5655, v5656);
return v5657;
}
let v5658 = g_cat("rt_", v5637, "(");
let v5659 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5660 = g_cat(v5658, v5659, ")");
let v5661 = g_storeTemp(p_t, p_a.m_kind, v5660);
return v5661;
}
function g_expression(p_t, p_minRank) {
let v5664 = g_atom(p_t);
let v5665 = v5664;
while (true) {
let v5666 = g_peek(p_t);
let v5667 = rt_eq(v5666, ".");
if (!v5667) {
let v5668 = g_peek(p_t);
v5667 = rt_eq(v5668, "["); }
if (!(v5667)) break;
let v5670 = g_accept(p_t, "[");
if (v5670) {
let v5672 = g_key("element", v5665.m_kind);
let v5673 = rt_lookup(p_t, v5672);
let v5674 = v5673;
if (rt_eq(v5674, "")) {
g_same(p_t, "Ints", v5665.m_kind);
}
let v5676 = g_expression(p_t, 1n);
let v5677 = v5676;
g_same(p_t, "Int", v5677.m_kind);
g_requireToken(p_t, "]");
let v5678 = g_x64(p_t);
if (v5678) {
let v5680 = v5674;
if (rt_eq(v5680, "")) {
v5680 = "Int";
}
let v5682 = g_cat(v5665.m_code, ", ", v5677.m_code);
let v5683 = module_fn_41(p_t, v5680, "gran_index", v5682);
v5665 = v5683;
}
else {
if (rt_eq(v5674, "")) {
let v5685 = g_cat(v5665.m_code, ", ", v5677.m_code);
let v5686 = g_cat("rt_index(", v5685, ")");
let v5687 = g_storeTemp(p_t, "Int", v5686);
v5665 = v5687;
}
else {
let v5689 = g_cat(v5665.m_code, ", ", v5677.m_code);
let v5690 = g_vectorIndex(p_t, v5674, v5689);
v5665 = v5690;
}
}
}
else {
g_requireToken(p_t, ".");
let v5692 = rt_lookup(p_t, "pos");
let v5693 = v5692;
let v5694 = g_identifier(p_t);
let v5695 = v5694;
let v5696 = rt_eq(v5695, "await");
if (v5696) {
let v5697 = g_isTask(v5665.m_kind);
let v5698 = v5697;
if (!v5698) {
let v5699 = g_parsingTemplate(p_t);
v5698 = v5699; }
v5696 = v5698; }
if (v5696) {
let v5701 = g_suspend(p_t, v5665);
v5665 = v5701;
}
else {
let v5702 = g_accept(p_t, "(");
if (v5702) {
let v5704 = g_cat(v5665.m_kind, "::", v5695);
let v5705 = g_call(p_t, v5704, v5665, v5693);
v5665 = v5705;
}
else {
let v5706 = g_parsingTemplate(p_t);
if (v5706) {
let v5708 = g_Expr("Generic", "");
v5665 = v5708;
}
else {
let v5710 = g_key("field", v5665.m_kind);
let v5711 = g_key(v5710, v5695);
let v5712 = rt_lookup(p_t, v5711);
let v5713 = v5712;
if (rt_eq(v5713, "")) {
let v5715 = rt_concat("unknown field ", v5695);
g_errorAt(p_t, v5693, v5715);
}
let v5716 = g_x64(p_t);
if (v5716) {
let v5718 = g_key("field", v5665.m_kind);
let v5719 = g_key(v5718, v5695);
let v5720 = module_fn_43(p_t, v5665, v5719, v5713);
v5665 = v5720;
}
else {
let v5722 = g_cat(v5665.m_code, ".m_", v5695);
let v5723 = g_Expr(v5713, v5722);
v5665 = v5723;
}
}
}
}
}
}
while (true) {
let v5724 = g_peek(p_t);
let v5725 = g_precedence(v5724);
if (!((v5725>=p_minRank))) break;
let v5727 = g_take(p_t);
let v5728 = v5727;
let v5729 = rt_lookup(p_t, "lambda");
let v5730 = !rt_eq(v5729, "");
if (v5730) {
let v5731 = g_precedence(v5728);
v5730 = (v5731<5n); }
if (v5730) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v5733 = g_precedence(v5728);
let v5734 = v5733;
if ((v5734<=2n)) {
g_same(p_t, "Bool", v5665.m_kind);
let v5736 = v5665;
let v5737 = "";
let v5738 = g_x64(p_t);
if (v5738) {
let v5740 = module_fn_25(p_t, "Bool");
let v5741 = g_Expr("Bool", v5740);
v5736 = v5741;
module_fn_27(p_t, v5665.m_code, v5736.m_code);
let v5742 = module_fn_22(p_t);
v5737 = v5742;
let v5743 = "je ";
if (rt_eq(v5728, "||")) {
v5743 = "jne ";
}
let v5745 = module_fn_144(p_t);
if (v5745) {
module_fn_165(p_t, v5736.m_code, rt_eq(v5728, "||"));
}
else {
module_fn_32(p_t, v5736.m_code, v5743, v5737);
}
}
else {
let v5749 = g_storeTemp(p_t, "Bool", v5665.m_code);
v5736 = v5749;
}
let v5750 = v5736.m_code;
if (rt_eq(v5728, "||")) {
let v5752 = rt_concat("!", v5750);
v5750 = v5752;
}
let v5753 = g_cat("if (", v5750, ") {");
g_emit(p_t, v5753);
let v5754 = g_saveRoots(p_t);
let v5755 = v5754;
let v5756 = rt_add(v5734, 1n);
let v5757 = g_expression(p_t, v5756);
let v5758 = v5757;
g_same(p_t, "Bool", v5758.m_kind);
let v5759 = g_x64(p_t);
if (v5759) {
module_fn_27(p_t, v5758.m_code, v5736.m_code);
let v5761 = module_fn_144(p_t);
if (v5761) {
module_fn_156(p_t, "0b");
}
else {
module_fn_23(p_t, v5737);
}
}
let v5764 = g_native(p_t);
if (v5764) {
let v5766 = rt_concat(v5758.m_code, ";");
let v5767 = g_cat(v5736.m_code, " = ", v5766);
g_emit(p_t, v5767);
g_restoreRoots(p_t, v5755);
g_emit(p_t, "}");
}
else {
let v5769 = rt_concat(v5758.m_code, "; }");
let v5770 = g_cat(v5736.m_code, " = ", v5769);
g_emit(p_t, v5770);
}
v5665 = v5736;
}
else {
let v5772 = rt_add(v5734, 1n);
let v5773 = g_expression(p_t, v5772);
let v5774 = v5773;
let v5775 = g_combine(p_t, v5728, v5665, v5774);
v5665 = v5775;
}
}
return v5665;
}
function g_conditional(p_t) {
let v5778 = g_expression(p_t, 1n);
let v5779 = v5778;
g_same(p_t, "Bool", v5779.m_kind);
let v5780 = g_cat("if (", v5779.m_code, ") {");
g_emit(p_t, v5780);
let v5781 = "";
let v5782 = "";
let v5783 = module_fn_144(p_t);
if (v5783) {
module_fn_165(p_t, v5779.m_code, false);
}
else {
let v5785 = g_x64(p_t);
if (v5785) {
let v5787 = module_fn_22(p_t);
v5781 = v5787;
let v5788 = module_fn_22(p_t);
v5782 = v5788;
module_fn_32(p_t, v5779.m_code, "je ", v5781);
}
}
let v5789 = g_block(p_t);
let v5790 = v5789;
g_emit(p_t, "}");
let v5791 = module_fn_144(p_t);
if (v5791) {
module_fn_156(p_t, "05");
}
else {
let v5793 = g_x64(p_t);
if (v5793) {
module_fn_15(p_t, "jmp ", v5782);
module_fn_23(p_t, v5781);
}
}
let v5795 = g_accept(p_t, "else");
if ((!v5795)) {
let v5797 = module_fn_144(p_t);
if (v5797) {
module_fn_156(p_t, "0b");
}
else {
let v5799 = g_x64(p_t);
if (v5799) {
module_fn_23(p_t, v5782);
}
}
return false;
}
g_emit(p_t, "else {");
let v5801 = false;
let v5802 = g_accept(p_t, "if");
if (v5802) {
let v5804 = g_conditional(p_t);
v5801 = v5804;
}
else {
let v5806 = g_block(p_t);
v5801 = v5806;
}
g_emit(p_t, "}");
let v5807 = module_fn_144(p_t);
if (v5807) {
module_fn_156(p_t, "0b");
}
else {
let v5809 = g_x64(p_t);
if (v5809) {
module_fn_23(p_t, v5782);
}
}
let v5811 = v5790;
if (v5811) {
v5811 = v5801; }
return v5811;
}
function g_matchArms(p_t) {
let v5814 = g_expression(p_t, 1n);
let v5815 = v5814;
let v5816 = v5815;
let v5817 = "";
let v5818 = g_x64(p_t);
if (v5818) {
let v5820 = module_fn_22(p_t);
v5817 = v5820;
}
else {
let v5822 = g_storeTemp(p_t, v5815.m_kind, v5815.m_code);
v5816 = v5822;
}
g_requireToken(p_t, "{");
let v5823 = rt_dictionary();
let v5824 = v5823;
let v5825 = true;
let v5826 = false;
let v5827 = true;
while (true) {
let v5828 = g_peek(p_t);
if (!(!rt_eq(v5828, "}"))) break;
if (v5826) {
g_error(p_t, "unreachable match arm");
}
let v5831 = "";
if ((!v5825)) {
v5831 = "else ";
}
let v5833 = rt_lookup(p_t, "scope");
let v5834 = v5833;
let v5835 = "";
let v5836 = g_x64(p_t);
if (v5836) {
let v5838 = module_fn_22(p_t);
v5835 = v5838;
}
let v5839 = g_key("payload", v5816.m_kind);
let v5840 = rt_lookup(p_t, v5839);
let v5841 = v5840;
let v5842 = g_accept(p_t, "_");
if (v5842) {
v5826 = true;
let v5844 = rt_concat(v5831, "{");
g_emit(p_t, v5844);
}
else {
let v5845 = g_key("enum", v5816.m_kind);
let v5846 = rt_lookup(p_t, v5845);
if (!rt_eq(v5846, "")) {
let v5848 = g_peek(p_t);
let v5849 = !rt_eq(v5848, v5816.m_kind);
if (!v5849) {
let v5850 = rt_lookup(p_t, "pos");
let v5851 = rt_number(v5850);
let v5852 = rt_add(v5851, 1n);
let v5853 = rt_digits(v5852);
let v5854 = rt_lookup(p_t, v5853);
v5849 = !rt_eq(v5854, "::"); }
if (v5849) {
g_error(p_t, "expected qualified enum variant");
}
let v5856 = rt_lookup(p_t, "pos");
let v5857 = rt_number(v5856);
let v5858 = rt_add(v5857, 2n);
let v5859 = rt_digits(v5858);
let v5860 = rt_lookup(p_t, v5859);
let v5861 = v5860;
let v5862 = g_atom(p_t);
let v5863 = v5862;
g_same(p_t, v5816.m_kind, v5863.m_kind);
let v5864 = g_key("case", v5861);
let v5865 = rt_hasKey(v5824, v5864);
if (v5865) {
g_error(p_t, "duplicate enum arm");
}
let v5867 = g_key("case", v5861);
rt_put(v5824, v5867, "yes");
let v5868 = g_x64(p_t);
if (v5868) {
let v5870 = module_fn_44(p_t, "==", v5816, v5863);
let v5871 = v5870;
module_fn_32(p_t, v5871.m_code, "je ", v5835);
}
let v5872 = 1n;
let v5873 = rt_hasKey(v5824, "count");
if (v5873) {
let v5875 = rt_lookup(v5824, "count");
let v5876 = rt_number(v5875);
let v5877 = rt_add(v5876, 1n);
v5872 = v5877;
}
let v5878 = rt_digits(v5872);
rt_put(v5824, "count", v5878);
let v5879 = rt_digits(v5872);
let v5880 = g_key("enum", v5816.m_kind);
let v5881 = rt_lookup(p_t, v5880);
v5826 = rt_eq(v5879, v5881);
if (v5826) {
let v5883 = rt_concat(v5831, "{");
g_emit(p_t, v5883);
}
else {
let v5885 = rt_concat(v5831, "if (");
let v5886 = g_cat(v5816.m_code, "==", v5863.m_code);
let v5887 = g_cat(v5885, v5886, ") {");
g_emit(p_t, v5887);
}
}
else {
let v5888 = g_key("optional", v5816.m_kind);
let v5889 = rt_lookup(p_t, v5888);
if (!rt_eq(v5889, "")) {
let v5891 = g_take(p_t);
let v5892 = v5891;
let v5893 = !rt_eq(v5892, "Some");
if (v5893) {
v5893 = !rt_eq(v5892, "None"); }
if (v5893) {
g_error(p_t, "expected Some or None");
}
let v5895 = rt_hasKey(v5824, v5892);
if (v5895) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v5824, v5892, "yes");
let v5897 = g_x64(p_t);
if (v5897) {
module_fn_47(p_t, v5816, rt_eq(v5892, "Some"), v5835);
}
let v5899 = rt_concat(v5816.m_code, ".ok");
let v5900 = v5899;
if (rt_eq(v5892, "Some")) {
g_requireToken(p_t, "(");
let v5902 = g_identifier(p_t);
let v5903 = v5902;
g_requireToken(p_t, ")");
let v5904 = g_fresh(p_t);
let v5905 = v5904;
let v5906 = g_key("parent", v5905);
rt_put(p_t, v5906, v5834);
rt_put(p_t, "scope", v5905);
let v5907 = g_key("optional", v5816.m_kind);
let v5908 = rt_lookup(p_t, v5907);
let v5909 = v5908;
let v5910 = rt_concat(v5816.m_code, ".val");
let v5911 = v5910;
let v5912 = g_x64(p_t);
if (v5912) {
let v5914 = module_fn_41(p_t, v5909, "gran_value", v5816.m_code);
v5911 = v5914.m_code;
}
g_bind(p_t, v5903, v5909, v5911, false);
}
else {
let v5916 = rt_concat("!", v5900);
v5900 = v5916;
}
if (v5825) {
let v5918 = g_cat("if (", v5900, ") {");
g_emit(p_t, v5918);
}
else {
g_emit(p_t, "else {");
v5826 = true;
}
}
else {
let v5920 = !rt_eq(v5841, "");
if (!v5920) {
let v5921 = g_parsingTemplate(p_t);
let v5922 = v5921;
if (v5922) {
let v5923 = g_peek(p_t);
let v5924 = rt_eq(v5923, "Ok");
if (!v5924) {
let v5925 = g_peek(p_t);
v5924 = rt_eq(v5925, "Err"); }
v5922 = v5924; }
v5920 = v5922; }
if (v5920) {
let v5927 = g_take(p_t);
let v5928 = v5927;
let v5929 = !rt_eq(v5928, "Ok");
if (v5929) {
v5929 = !rt_eq(v5928, "Err"); }
if (v5929) {
g_error(p_t, "expected Ok or Err");
}
let v5931 = rt_lookup(v5824, v5928);
if (!rt_eq(v5931, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v5824, v5928, "yes");
g_requireToken(p_t, "(");
let v5933 = g_identifier(p_t);
let v5934 = v5933;
g_requireToken(p_t, ")");
let v5935 = g_fresh(p_t);
let v5936 = v5935;
let v5937 = g_key("parent", v5936);
rt_put(p_t, v5937, v5834);
rt_put(p_t, "scope", v5936);
let v5938 = rt_concat(v5816.m_code, ".ok");
let v5939 = v5938;
if (rt_eq(v5928, "Err")) {
let v5941 = rt_concat("!", v5939);
v5939 = v5941;
}
if (v5825) {
let v5943 = g_cat("if (", v5939, ") {");
g_emit(p_t, v5943);
}
else {
g_emit(p_t, "else {");
v5826 = true;
}
let v5945 = g_x64(p_t);
if (v5945) {
module_fn_47(p_t, v5816, rt_eq(v5928, "Ok"), v5835);
let v5947 = v5841;
if (rt_eq(v5928, "Err")) {
v5947 = "Str";
}
let v5949 = module_fn_41(p_t, v5947, "gran_value", v5816.m_code);
let v5950 = v5949;
g_bind(p_t, v5934, v5947, v5950.m_code, false);
}
else {
let v5951 = g_parsingTemplate(p_t);
if (v5951) {
let v5953 = g_fresh(p_t);
g_bind(p_t, v5934, "Generic", v5953, false);
}
else {
if (rt_eq(v5928, "Ok")) {
let v5955 = rt_concat(v5816.m_code, ".val");
g_bind(p_t, v5934, v5841, v5955, false);
}
else {
let v5957 = rt_concat(v5816.m_code, ".err");
g_bind(p_t, v5934, "Str", v5957, false);
}
}
}
}
else {
let v5959 = g_accept(p_t, "-");
let v5960 = v5959;
let v5961 = g_peek(p_t);
let v5962 = v5961;
let v5963 = rt_byteAt(v5962, 0n);
let v5964 = g_digit(v5963);
let v5965 = (!v5964);
if (v5965) {
let v5966 = rt_byteAt(v5962, 0n);
v5965 = (v5966!=34n); }
let v5967 = v5965;
if (v5967) {
v5967 = !rt_eq(v5962, "true"); }
let v5968 = v5967;
if (v5968) {
v5968 = !rt_eq(v5962, "false"); }
if (v5968) {
g_error(p_t, "expected literal or _");
}
let v5970 = g_key("floatKind", v5962);
let v5971 = rt_lookup(p_t, v5970);
if (!rt_eq(v5971, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v5973 = g_atom(p_t);
let v5974 = v5973;
let v5975 = v5962;
if (v5960) {
g_same(p_t, "Int", v5974.m_kind);
let v5977 = g_x64(p_t);
if (v5977) {
let v5979 = module_fn_41(p_t, "Int", "gran_neg", v5974.m_code);
v5974 = v5979;
}
else {
let v5981 = rt_concat("-", v5974.m_code);
let v5982 = g_Expr("Int", v5981);
v5974 = v5982;
}
if (!rt_eq(v5962, "0")) {
let v5984 = rt_concat("-", v5962);
v5975 = v5984;
}
}
let v5985 = rt_lookup(v5824, v5975);
if (!rt_eq(v5985, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v5824, v5975, "yes");
let v5987 = g_combine(p_t, "==", v5816, v5974);
let v5988 = v5987;
let v5989 = g_x64(p_t);
if (v5989) {
module_fn_32(p_t, v5988.m_code, "je ", v5835);
}
let v5991 = rt_lookup(v5824, "true");
let v5992 = !rt_eq(v5991, "");
if (v5992) {
let v5993 = rt_lookup(v5824, "false");
v5992 = !rt_eq(v5993, ""); }
if (v5992) {
v5826 = true;
g_emit(p_t, "else {");
}
else {
let v5996 = rt_concat(v5831, "if (");
let v5997 = g_cat(v5996, v5988.m_code, ") {");
g_emit(p_t, v5997);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v5998 = g_block(p_t);
if ((!v5998)) {
v5827 = false;
}
let v6000 = g_x64(p_t);
if (v6000) {
module_fn_15(p_t, "jmp ", v5817);
module_fn_23(p_t, v5835);
}
rt_put(p_t, "scope", v5834);
g_emit(p_t, "}");
v5825 = false;
let v6002 = g_peek(p_t);
if (!rt_eq(v6002, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v5826)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v6005 = g_x64(p_t);
if (v6005) {
module_fn_23(p_t, v5817);
}
let v6007 = g_take(p_t);
return v5827;
}
function g_returnValue(p_t, p_value) {
let v6010 = g_x64(p_t);
if (v6010) {
module_fn_38(p_t, p_value);
return;
}
let v6012 = g_inFrame(p_t);
if (v6012) {
if (!rt_eq(p_value, "")) {
let v6015 = rt_lookup(p_t, "return");
let v6016 = g_typename(v6015);
let v6017 = g_cat("*(", v6016, " *)self->value = ");
let v6018 = g_cat(v6017, p_value, ";");
g_emit(p_t, v6018);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v6022 = g_cat("return ", p_value, ";");
g_emit(p_t, v6022);
}
}
}
function g_debugPoint(p_t) {
let v6025 = rt_lookup(p_t, "pos");
let v6026 = g_key("line", v6025);
let v6027 = rt_lookup(p_t, v6026);
let v6028 = v6027;
let v6029 = rt_eq(v6028, "");
if (!v6029) {
let v6030 = g_parsingTemplate(p_t);
v6029 = v6030; }
if (v6029) {
return;
}
let v6032 = rt_lookup(p_t, "scope");
let v6033 = v6032;
let v6034 = "";
while (true) {
if (!(!rt_eq(v6033, ""))) break;
let v6036 = g_key("visible", v6033);
let v6037 = rt_lookup(p_t, v6036);
let v6038 = rt_concat(v6037, v6034);
v6034 = v6038;
let v6039 = g_key("parent", v6033);
let v6040 = rt_lookup(p_t, v6039);
v6033 = v6040;
}
let v6041 = rt_lookup(p_t, "debugFn");
let v6042 = g_cat("rt_debug(\"", v6041, "\",");
let v6043 = v6042;
let v6044 = g_cat(v6043, v6028, ",{");
let v6045 = g_cat(v6044, v6034, "});");
g_emit(p_t, v6045);
}
function g_cacheLength(p_t) {
let v6048 = rt_hasKey(p_t, "freestanding");
let v6049 = (!v6048);
if (!v6049) {
let v6050 = rt_lookup(p_t, "suspends");
v6049 = !rt_eq(v6050, ""); }
if (v6049) {
return;
}
let v6052 = rt_lookup(p_t, "pos");
let v6053 = rt_number(v6052);
let v6054 = v6053;
let v6055 = rt_add(v6054, 1n);
let v6056 = rt_digits(v6055);
let v6057 = rt_lookup(p_t, v6056);
let v6058 = !rt_eq(v6057, "<");
if (!v6058) {
let v6059 = rt_add(v6054, 2n);
let v6060 = rt_digits(v6059);
let v6061 = rt_lookup(p_t, v6060);
v6058 = !rt_eq(v6061, "bytes"); }
let v6062 = v6058;
if (!v6062) {
let v6063 = rt_add(v6054, 3n);
let v6064 = rt_digits(v6063);
let v6065 = rt_lookup(p_t, v6064);
v6062 = !rt_eq(v6065, "("); }
let v6066 = v6062;
if (!v6066) {
let v6067 = rt_add(v6054, 5n);
let v6068 = rt_digits(v6067);
let v6069 = rt_lookup(p_t, v6068);
v6066 = !rt_eq(v6069, ")"); }
if (v6066) {
return;
}
let v6071 = rt_add(v6054, 4n);
let v6072 = rt_digits(v6071);
let v6073 = rt_lookup(p_t, v6072);
let v6074 = g_findBinding(p_t, v6073);
let v6075 = v6074;
let v6076 = rt_eq(v6075, "");
if (!v6076) {
let v6077 = g_key("kind", v6075);
let v6078 = rt_lookup(p_t, v6077);
v6076 = !rt_eq(v6078, "Str"); }
let v6079 = v6076;
if (!v6079) {
let v6080 = g_key("mut", v6075);
let v6081 = rt_lookup(p_t, v6080);
v6079 = !rt_eq(v6081, ""); }
if (v6079) {
return;
}
let v6083 = module_fn_41(p_t, "Int", "gran_bytes", v6075);
let v6084 = v6083;
rt_put(p_t, "lengthSource", v6075);
rt_put(p_t, "lengthSlot", v6084.m_code);
}
function g_statement(p_t) {
let v6087 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v6087, "")) {
g_debugPoint(p_t);
}
let v6089 = "";
let v6090 = g_peek(p_t);
if (!rt_eq(v6090, "return")) {
let v6092 = g_saveRoots(p_t);
v6089 = v6092;
}
let v6093 = g_accept(p_t, "match");
if (v6093) {
let v6095 = rt_hasKey(p_t, "wasm");
if (v6095) {
g_error(p_t, "wasm does not support match");
}
let v6097 = g_matchArms(p_t);
let v6098 = v6097;
g_restoreRoots(p_t, v6089);
return v6098;
}
let v6099 = g_accept(p_t, "if");
if (v6099) {
let v6101 = g_conditional(p_t);
let v6102 = v6101;
g_restoreRoots(p_t, v6089);
return v6102;
}
let v6103 = g_accept(p_t, "while");
if (v6103) {
let v6105 = "";
let v6106 = "";
let v6107 = rt_lookup(p_t, "lengthSource");
let v6108 = v6107;
let v6109 = rt_lookup(p_t, "lengthSlot");
let v6110 = v6109;
g_cacheLength(p_t);
let v6111 = module_fn_144(p_t);
if (v6111) {
module_fn_156(p_t, "02400340");
}
else {
let v6113 = g_x64(p_t);
if (v6113) {
let v6115 = module_fn_22(p_t);
v6105 = v6115;
let v6116 = module_fn_22(p_t);
v6106 = v6116;
module_fn_23(p_t, v6105);
let v6117 = rt_hasKey(p_t, "raw");
if ((!v6117)) {
module_fn_35(p_t);
}
}
}
g_emit(p_t, "while (true) {");
let v6119 = g_native(p_t);
if (v6119) {
g_emit(p_t, "rt_collect();");
}
let v6121 = g_expression(p_t, 1n);
let v6122 = v6121;
g_same(p_t, "Bool", v6122.m_kind);
g_restoreRoots(p_t, v6089);
let v6123 = g_cat("if (!(", v6122.m_code, ")) break;");
g_emit(p_t, v6123);
let v6124 = module_fn_144(p_t);
if (v6124) {
let v6126 = g_cat("20", v6122.m_code, "500d01");
module_fn_156(p_t, v6126);
}
else {
let v6127 = g_x64(p_t);
if (v6127) {
module_fn_32(p_t, v6122.m_code, "je ", v6106);
}
}
let v6129 = g_block(p_t);
rt_put(p_t, "lengthSource", v6108);
rt_put(p_t, "lengthSlot", v6110);
let v6130 = module_fn_144(p_t);
if (v6130) {
module_fn_156(p_t, "0c000b0b");
}
else {
let v6132 = g_x64(p_t);
if (v6132) {
module_fn_15(p_t, "jmp ", v6105);
module_fn_23(p_t, v6106);
}
}
g_restoreRoots(p_t, v6089);
g_emit(p_t, "}");
return false;
}
let v6134 = g_accept(p_t, "return");
if (v6134) {
let v6136 = rt_lookup(p_t, "return");
let v6137 = v6136;
let v6138 = g_peek(p_t);
if (rt_eq(v6138, ";")) {
g_same(p_t, v6137, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v6137);
let v6141 = g_expression(p_t, 1n);
let v6142 = v6141;
rt_put(p_t, "hint", "");
if (rt_eq(v6142.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v6137, v6142.m_kind);
g_returnValue(p_t, v6142.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v6144 = g_peek(p_t);
let v6145 = rt_eq(v6144, "var");
if (!v6145) {
let v6146 = g_peek(p_t);
v6145 = rt_eq(v6146, "let"); }
if (v6145) {
let v6148 = g_take(p_t);
let v6149 = rt_eq(v6148, "var");
let v6150 = g_identifier(p_t);
let v6151 = v6150;
let v6152 = "";
let v6153 = g_accept(p_t, ":");
if (v6153) {
let v6155 = g_kindOf(p_t);
v6152 = v6155;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v6152);
let v6156 = g_expression(p_t, 1n);
let v6157 = v6156;
rt_put(p_t, "hint", "");
let v6158 = g_accept(p_t, "?");
if (v6158) {
let v6160 = rt_lookup(p_t, "return");
let v6161 = v6160;
let v6162 = g_key("payload", v6157.m_kind);
let v6163 = rt_lookup(p_t, v6162);
let v6164 = v6163;
let v6165 = g_parsingTemplate(p_t);
if (v6165) {
let v6167 = g_Expr("Generic", "");
v6157 = v6167;
}
else {
let v6169 = rt_eq(v6164, "");
if (!v6169) {
let v6170 = g_key("payload", v6161);
let v6171 = rt_lookup(p_t, v6170);
v6169 = rt_eq(v6171, ""); }
if (v6169) {
g_error(p_t, "? needs a Result value and return type");
}
let v6173 = g_x64(p_t);
if (v6173) {
let v6175 = module_fn_22(p_t);
let v6176 = v6175;
module_fn_47(p_t, v6157, false, v6176);
module_fn_38(p_t, v6157.m_code);
module_fn_23(p_t, v6176);
let v6177 = module_fn_41(p_t, v6164, "gran_value", v6157.m_code);
v6157 = v6177;
}
else {
let v6179 = rt_concat(v6157.m_code, ".err");
let v6180 = g_variant(p_t, v6161, false, v6179);
let v6181 = v6180;
let v6182 = g_cat("if (!", v6157.m_code, ".ok) {");
g_emit(p_t, v6182);
g_returnValue(p_t, v6181);
g_emit(p_t, "}");
let v6183 = rt_concat(v6157.m_code, ".val");
let v6184 = g_Expr(v6164, v6183);
v6157 = v6184;
}
}
}
if (!rt_eq(v6152, "")) {
g_same(p_t, v6152, v6157.m_kind);
}
if (rt_eq(v6157.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v6187 = g_fresh(p_t);
let v6188 = g_localSlot(p_t, v6157.m_kind, v6187);
let v6189 = v6188;
let v6190 = g_x64(p_t);
if (v6190) {
let v6192 = v6149;
if (v6192) {
v6192 = rt_eq(v6157.m_kind, "Int"); }
if (v6192) {
let v6194 = module_fn_18(p_t);
v6189 = v6194;
}
else {
let v6196 = module_fn_25(p_t, v6157.m_kind);
v6189 = v6196;
}
module_fn_27(p_t, v6157.m_code, v6189);
}
g_bind(p_t, v6151, v6157.m_kind, v6189, v6149);
let v6197 = g_declaration(p_t, v6157.m_kind, v6189);
let v6198 = rt_concat(v6157.m_code, ";");
let v6199 = g_cat(v6197, " = ", v6198);
g_emit(p_t, v6199);
g_restoreRoots(p_t, v6089);
g_root(p_t, v6157.m_kind, v6189);
}
else {
let v6201 = rt_lookup(p_t, "pos");
let v6202 = rt_number(v6201);
let v6203 = rt_add(v6202, 1n);
let v6204 = rt_digits(v6203);
let v6205 = rt_lookup(p_t, v6204);
let v6206 = v6205;
let v6207 = rt_eq(v6206, "=");
if (!v6207) {
v6207 = rt_eq(v6206, "+="); }
let v6208 = v6207;
if (!v6208) {
v6208 = rt_eq(v6206, "-="); }
let v6209 = v6208;
if (!v6209) {
v6209 = rt_eq(v6206, "*="); }
if (v6209) {
let v6211 = rt_lookup(p_t, "pos");
let v6212 = v6211;
let v6213 = g_identifier(p_t);
let v6214 = g_variable(p_t, v6213, v6212);
let v6215 = v6214;
let v6216 = g_key("mut", v6215.m_code);
let v6217 = rt_lookup(p_t, v6216);
if (rt_eq(v6217, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v6219 = g_take(p_t);
let v6220 = v6219;
let v6221 = g_expression(p_t, 1n);
let v6222 = v6221;
g_same(p_t, v6215.m_kind, v6222.m_kind);
if (!rt_eq(v6220, "=")) {
let v6224 = rt_cut(v6220, 0n, 1n);
let v6225 = g_combine(p_t, v6224, v6215, v6222);
v6222 = v6225;
}
let v6226 = g_x64(p_t);
if (v6226) {
module_fn_27(p_t, v6222.m_code, v6215.m_code);
}
let v6228 = rt_concat(v6222.m_code, ";");
let v6229 = g_cat(v6215.m_code, " = ", v6228);
g_emit(p_t, v6229);
}
else {
let v6231 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v6089);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v6234 = rt_lookup(p_t, "scope");
let v6235 = v6234;
let v6236 = g_fresh(p_t);
let v6237 = v6236;
let v6238 = g_key("parent", v6237);
rt_put(p_t, v6238, v6235);
rt_put(p_t, "scope", v6237);
let v6239 = false;
while (true) {
let v6240 = g_peek(p_t);
if (!(!rt_eq(v6240, "}"))) break;
if (v6239) {
g_error(p_t, "unreachable statement");
}
let v6243 = g_statement(p_t);
v6239 = v6243;
}
let v6244 = g_take(p_t);
rt_put(p_t, "scope", v6235);
return v6239;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v6247 = rt_lookup(p_t, "return");
let v6248 = v6247;
let v6249 = "0";
let v6250 = "NULL";
if (!rt_eq(v6248, "Unit")) {
let v6252 = g_typename(v6248);
let v6253 = g_cat("sizeof(", v6252, ")");
v6249 = v6253;
let v6254 = g_managed(v6248);
if (v6254) {
let v6256 = g_typename(v6248);
let v6257 = rt_concat("rt_trace_", v6256);
v6250 = v6257;
}
}
let v6258 = rt_lookup(p_t, "slots");
let v6259 = g_cat("typedef struct { ", v6258, "} ");
let v6260 = g_cat(v6259, p_frameType, ";");
g_declareType(p_t, v6260);
let v6261 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v6262 = v6261;
let v6263 = rt_lookup(p_t, "traces");
let v6264 = g_cat(p_frameType, " *v = p; (void)v; ", v6263);
let v6265 = v6264;
let v6266 = g_cat(v6262, v6265, "}");
g_declareType(p_t, v6266);
let v6267 = g_key("header", p_name);
let v6268 = rt_lookup(p_t, v6267);
let v6269 = rt_concat(v6268, " {");
g_emit(p_t, v6269);
let v6270 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v6271 = v6270;
let v6272 = g_cat("sizeof(", p_frameType, "), trace_");
let v6273 = g_cat(v6272, p_frameType, ", ");
let v6274 = v6273;
let v6275 = rt_concat(v6250, ");");
let v6276 = g_cat(v6249, ", ", v6275);
let v6277 = g_cat(v6271, v6274, v6276);
g_emit(p_t, v6277);
let v6278 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v6278);
let v6279 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v6279);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v6282 = g_key("body", p_name);
let v6283 = rt_lookup(p_t, v6282);
rt_put(p_t, "pos", v6283);
let v6284 = g_key("space", p_name);
let v6285 = rt_lookup(p_t, v6284);
rt_put(p_t, "currentSpace", v6285);
let v6286 = g_key("generic", p_name);
let v6287 = rt_lookup(p_t, v6286);
let v6288 = v6287;
if (!rt_eq(v6288, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v6288);
rt_put(p_t, "concrete", "Generic");
}
else {
let v6291 = g_key("substitution", p_name);
let v6292 = rt_lookup(p_t, v6291);
rt_put(p_t, "typeVar", v6292);
let v6293 = g_key("actual", p_name);
let v6294 = rt_lookup(p_t, v6293);
rt_put(p_t, "concrete", v6294);
}
let v6295 = g_key("fn", p_name);
let v6296 = rt_lookup(p_t, v6295);
let v6297 = v6296;
rt_put(p_t, "return", v6297);
let v6298 = g_fresh(p_t);
rt_put(p_t, "scope", v6298);
let v6299 = 0n;
let v6300 = g_key("param", p_name);
let v6301 = v6300;
let v6302 = g_key("async", p_name);
let v6303 = rt_lookup(p_t, v6302);
let v6304 = v6303;
rt_put(p_t, "suspends", v6304);
let v6305 = g_x64(p_t);
if (v6305) {
if (!rt_eq(v6297, "Unit")) {
let v6308 = module_fn_24(p_t, v6297);
}
module_fn_33(p_t, p_name);
}
let v6309 = g_key("symbol", p_name);
let v6310 = rt_lookup(p_t, v6309);
let v6311 = rt_concat("Frame_", v6310);
let v6312 = v6311;
let v6313 = g_key("symbol", p_name);
let v6314 = rt_lookup(p_t, v6313);
let v6315 = rt_concat("resume_", v6314);
let v6316 = v6315;
let v6317 = g_inFrame(p_t);
if (v6317) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v6319 = g_cat("static void ", v6316, "(Future self) {");
g_emit(p_t, v6319);
let v6320 = rt_concat(v6312, " *f = self->frame; (void)f;");
g_emit(p_t, v6320);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v6322 = g_key("header", p_name);
let v6323 = rt_lookup(p_t, v6322);
let v6324 = rt_concat(v6323, " {");
g_emit(p_t, v6324);
if (!rt_eq(v6304, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v6326 = g_native(p_t);
if (v6326) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v6328 = rt_digits(v6299);
let v6329 = g_key(v6301, v6328);
let v6330 = rt_lookup(p_t, v6329);
if (!(!rt_eq(v6330, ""))) break;
let v6332 = rt_digits(v6299);
let v6333 = g_key(v6301, v6332);
let v6334 = rt_lookup(p_t, v6333);
let v6335 = v6334;
let v6336 = g_parameterKind(p_t, p_name, v6299);
let v6337 = v6336;
let v6338 = rt_concat("p_", v6335);
let v6339 = v6338;
let v6340 = g_localSlot(p_t, v6337, v6339);
let v6341 = v6340;
let v6342 = g_x64(p_t);
if (v6342) {
let v6344 = module_fn_25(p_t, v6337);
v6341 = v6344;
let v6345 = rt_hasKey(p_t, "wasm");
if ((!v6345)) {
let v6347 = module_fn_26(p_t, v6299);
module_fn_21(p_t, v6341, v6347, false);
}
}
let v6348 = g_inFrame(p_t);
if (v6348) {
let v6350 = rt_lookup(p_t, "initSlots");
let v6351 = g_cat(v6341, " = ", v6339);
let v6352 = g_cat(v6350, v6351, "; ");
rt_put(p_t, "initSlots", v6352);
}
g_bind(p_t, v6335, v6337, v6341, false);
g_root(p_t, v6337, v6341);
let v6353 = rt_add(v6299, 1n);
v6299 = v6353;
}
let v6354 = g_native(p_t);
if (v6354) {
g_emit(p_t, "rt_collect();");
}
let v6356 = g_x64(p_t);
let v6357 = v6356;
if (v6357) {
let v6358 = rt_hasKey(p_t, "wasm");
v6357 = (!v6358); }
if (v6357) {
module_fn_36(p_t, v6299);
}
let v6360 = g_block(p_t);
let v6361 = v6360;
let v6362 = !rt_eq(v6297, "Unit");
if (v6362) {
v6362 = (!v6361); }
if (v6362) {
let v6364 = rt_concat("missing return in ", p_name);
g_error(p_t, v6364);
}
if ((!v6361)) {
let v6366 = g_inFrame(p_t);
if (v6366) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v6369 = g_x64(p_t);
if (v6369) {
if ((!v6361)) {
module_fn_38(p_t, "");
}
module_fn_39(p_t);
}
let v6372 = g_inFrame(p_t);
if (v6372) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v6304, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v6375 = g_inFrame(p_t);
let v6376 = v6375;
if (v6376) {
let v6377 = g_parsingTemplate(p_t);
v6376 = (!v6377); }
if (v6376) {
g_taskConstructor(p_t, p_name, v6312, v6316);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v6381 = rt_concat(p_name, "Host");
let v6382 = rt_lookup(p_t, v6381);
if (rt_eq(v6382, "")) {
return "";
}
let v6384 = g_cat("selfhost/", p_name, p_suffix);
let v6385 = rt_resource(v6384);
let v6386 = rt_concat("\n", v6385);
return v6386;
}
function g_extensions(p_t, p_suffix) {
let v6389 = g_extension(p_t, "streams", p_suffix);
let v6390 = g_extension(p_t, "sqlite", p_suffix);
let v6391 = g_extension(p_t, "network", p_suffix);
let v6392 = g_cat(v6389, v6390, v6391);
let v6393 = v6392;
let v6394 = g_extension(p_t, "server", p_suffix);
let v6395 = v6394;
if (!rt_eq(v6395, "")) {
let v6397 = rt_concat("selfhost/channels", p_suffix);
let v6398 = rt_resource(v6397);
let v6399 = g_cat(v6395, "\n", v6398);
v6395 = v6399;
}
let v6400 = g_extension(p_t, "parallel", p_suffix);
let v6401 = g_extension(p_t, "redis", p_suffix);
let v6402 = rt_concat(v6400, v6401);
let v6403 = v6402;
let v6404 = g_extension(p_t, "download", p_suffix);
let v6405 = g_cat(v6393, v6403, v6404);
let v6406 = g_extension(p_t, "scheduler", p_suffix);
let v6407 = g_cat(v6405, v6395, v6406);
return v6407;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
if (rt_eq(p_mode, "--wasm")) {
module_fn_155(p_t);
}
let v6412 = rt_eq(p_mode, "--asm-x64-linux");
if (!v6412) {
let v6413 = g_directTarget(p_mode);
v6412 = v6413; }
if (v6412) {
rt_put(p_t, "machine", "yes");
}
let v6415 = g_directTarget(p_mode);
if (v6415) {
let v6417 = rt_eq(p_mode, "--linux-arm64");
if (!v6417) {
v6417 = rt_eq(p_mode, "--windows-arm64"); }
let v6418 = v6417;
if (!v6418) {
v6418 = rt_eq(p_mode, "--macos-arm64"); }
if (v6418) {
rt_put(p_t, "arm", "yes");
}
let v6420 = rt_eq(p_mode, "--macos-x64");
if (!v6420) {
v6420 = rt_eq(p_mode, "--macos-arm64"); }
if (v6420) {
rt_put(p_t, "darwin", "yes");
}
let v6422 = rt_hasKey(p_t, "arm");
let v6423 = v6422;
if (!v6423) {
let v6424 = rt_hasKey(p_t, "darwin");
v6423 = v6424; }
if (v6423) {
rt_put(p_t, "freestanding", "yes");
}
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_89(p_t);
}
rt_put(p_t, "counter", "0");
let v6426 = rt_eq(p_mode, "--web");
let v6427 = rt_eq(p_mode, "--c");
if (!v6427) {
v6427 = rt_eq(p_mode, "--native"); }
let v6428 = v6427;
if (v6428) {
rt_put(p_t, "native", "yes");
}
if (v6426) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v6431 = g_peek(p_t);
let v6432 = v6431;
let v6433 = !rt_eq(v6432, "");
if (v6433) {
v6433 = !rt_eq(v6432, "enum"); }
let v6434 = v6433;
if (v6434) {
v6434 = !rt_eq(v6432, "async"); }
let v6435 = v6434;
if (v6435) {
v6435 = !rt_eq(v6432, "fn"); }
let v6436 = v6435;
if (v6436) {
v6436 = !rt_eq(v6432, "mod"); }
let v6437 = v6436;
if (v6437) {
v6437 = !rt_eq(v6432, "struct"); }
let v6438 = v6437;
if (v6438) {
v6438 = !rt_eq(v6432, "interface"); }
let v6439 = v6438;
if (v6439) {
v6439 = !rt_eq(v6432, "impl"); }
if (v6439) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v6441 = rt_lookup(p_t, "nextToken");
let v6442 = v6441;
let v6443 = rt_number(v6442);
let v6444 = rt_sub(v6443, 1n);
let v6445 = rt_digits(v6444);
let v6446 = v6445;
rt_put(p_t, v6446, "}");
let v6447 = rt_concat("@", v6442);
let v6448 = rt_concat("@", v6446);
let v6449 = rt_lookup(p_t, v6448);
rt_put(p_t, v6447, v6449);
let v6450 = rt_number(v6442);
let v6451 = rt_add(v6450, 1n);
let v6452 = rt_digits(v6451);
rt_put(p_t, "nextToken", v6452);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v6453 = g_scan(p_t, p_file, "", 0n, false);
let v6454 = v6453;
let v6455 = rt_hasKey(p_t, "imports");
if (v6455) {
let v6457 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v6457);
let v6458 = g_scan(p_t, p_file, "", v6454, false);
v6454 = v6458;
}
let v6459 = rt_hasKey(p_t, "assets");
if (v6459) {
let v6461 = rt_lookup(p_t, "assets");
let v6462 = g_cat("mod assets {\n", v6461, "}");
g_lex(p_t, "<embedded assets>", v6462);
let v6463 = g_scan(p_t, "<embedded assets>", "", v6454, false);
v6454 = v6463;
}
let v6464 = g_standardLibrary(p_t, v6454);
let v6465 = v6464;
let v6466 = rt_lookup(p_t, "fn:main");
let v6467 = !rt_eq(v6466, "Unit");
if (!v6467) {
let v6468 = rt_lookup(p_t, "params:main");
v6467 = !rt_eq(v6468, ""); }
if (v6467) {
g_error(p_t, "expected fn main()");
}
let v6470 = 0n;
let v6471 = rt_digits(v6465);
rt_put(p_t, "count", v6471);
while (true) {
let v6472 = rt_lookup(p_t, "count");
let v6473 = rt_number(v6472);
if (!((v6470<v6473))) break;
let v6475 = rt_digits(v6470);
let v6476 = g_key("function", v6475);
let v6477 = rt_lookup(p_t, v6476);
let v6478 = v6477;
g_body(p_t, v6478);
let v6479 = rt_add(v6470, 1n);
v6470 = v6479;
}
if (rt_eq(p_mode, "--wasm")) {
let v6481 = module_fn_167(p_t);
return v6481;
}
let v6482 = rt_hasKey(p_t, "freestanding");
if (v6482) {
let v6484 = module_fn_143(p_t);
return v6484;
}
let v6485 = module_fn_12(p_t);
if (v6485) {
let v6487 = module_fn_92(p_t);
return v6487;
}
let v6488 = g_x64(p_t);
if (v6488) {
let v6490 = rt_finish(p_t);
let v6491 = rt_concat(v6490, ".section .note.GNU-stack,\"\",@progbits\n");
return v6491;
}
let v6492 = "g_main();";
let v6493 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v6493, "")) {
let v6495 = rt_concat(v6492, " rt_dispatch();");
v6492 = v6495;
}
if (v6428) {
let v6497 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v6492, " return 0; }");
g_emit(p_t, v6497);
let v6498 = rt_lookup(p_t, "types");
let v6499 = rt_lookup(p_t, "prototypes");
let v6500 = rt_concat(v6498, v6499);
let v6501 = v6500;
let v6502 = rt_resource("selfhost/runtime.c");
let v6503 = v6502;
let v6504 = rt_lookup(p_t, "io");
if (rt_eq(v6504, "yes")) {
let v6506 = rt_resource("selfhost/io.c");
let v6507 = g_cat(v6503, "\n", v6506);
v6503 = v6507;
}
let v6508 = rt_lookup(p_t, "serverHost");
let v6509 = !rt_eq(v6508, "");
if (!v6509) {
let v6510 = rt_lookup(p_t, "redisHost");
v6509 = !rt_eq(v6510, ""); }
if (v6509) {
let v6512 = rt_concat("#define GRAN_SERVER 1\n", v6503);
v6503 = v6512;
}
let v6513 = g_extensions(p_t, ".c");
let v6514 = rt_concat(v6503, v6513);
let v6515 = rt_finish(p_t);
let v6516 = rt_concat(v6501, v6515);
let v6517 = g_cat(v6514, "\n", v6516);
return v6517;
}
let v6518 = rt_resource("granlang/core.js");
let v6519 = rt_resource("selfhost/values.js");
let v6520 = g_cat(v6518, "\n", v6519);
let v6521 = v6520;
if (v6426) {
let v6523 = "";
if (!rt_eq(p_css, "")) {
let v6525 = rt_readText(p_css);
v6523 = v6525;
}
let v6526 = rt_lookup(p_t, "fn:update");
let v6527 = !rt_eq(v6526, "Unit");
if (!v6527) {
let v6528 = rt_lookup(p_t, "params:update");
v6527 = !rt_eq(v6528, "Str:Str:"); }
if (v6527) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v6530 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v6531 = g_cat(v6530, v6523, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v6532 = v6531;
let v6533 = rt_resource("granlang/browser.js");
let v6534 = rt_resource("selfhost/wire.js");
let v6535 = g_cat(v6533, "\n", v6534);
let v6536 = g_cat(v6521, "\n", v6535);
let v6537 = v6536;
let v6538 = g_cat(v6532, v6537, "\n");
let v6539 = rt_finish(p_t);
let v6540 = g_cat(v6538, v6539, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v6540;
}
let v6541 = rt_concat("reset(); ", v6492);
g_emit(p_t, v6541);
let v6542 = rt_resource("selfhost/node.js");
let v6543 = v6542;
if (p_debug) {
let v6545 = rt_resource("selfhost/debug.js");
let v6546 = g_cat(v6543, "\n", v6545);
v6543 = v6546;
}
let v6547 = rt_lookup(p_t, "io");
if (rt_eq(v6547, "yes")) {
let v6549 = rt_resource("selfhost/io.js");
let v6550 = g_cat(v6543, "\n", v6549);
v6543 = v6550;
}
let v6551 = g_cat("\"use strict\";\n", v6521, "\n");
let v6552 = g_extensions(p_t, ".js");
let v6553 = rt_concat(v6543, v6552);
let v6554 = rt_finish(p_t);
let v6555 = rt_concat("\n", v6554);
let v6556 = g_cat(v6551, v6553, v6555);
return v6556;
}
function g_embedded(p_out, p_text) {
let v6559 = 0n;
let v6560 = 0n;
while (true) {
let v6561 = rt_bytes(p_text);
if (!((v6559<v6561))) break;
let v6563 = rt_byteAt(p_text, v6559);
let v6564 = v6563;
let v6565 = (v6564==34n);
if (!v6565) {
v6565 = (v6564==92n); }
let v6566 = v6565;
if (!v6566) {
v6566 = (v6564<32n); }
if (v6566) {
let v6568 = rt_cut(p_text, v6560, v6559);
rt_pushText(p_out, v6568);
if ((v6564==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v6564==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v6564==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v6564==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v6564==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v6575 = rt_add(v6559, 1n);
v6560 = v6575;
}
let v6576 = rt_add(v6559, 1n);
v6559 = v6576;
}
let v6577 = rt_cut(p_text, v6560, v6559);
rt_pushText(p_out, v6577);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v6580 = rt_concat(p_dir, "/shared.gran");
let v6581 = rt_readText(v6580);
let v6582 = rt_concat(v6581, "\n");
let v6583 = v6582;
let v6584 = rt_concat(p_dir, "/client.gran");
let v6585 = v6584;
let v6586 = rt_concat(p_dir, "/client.css");
let v6587 = rt_readText(v6585);
let v6588 = rt_concat(v6583, v6587);
let v6589 = rt_dictionary();
let v6590 = g_compile(v6585, "--web", v6586, v6588, false, v6589);
let v6591 = v6590;
let v6592 = rt_dictionary();
let v6593 = v6592;
rt_pushText(v6593, v6583);
rt_pushText(v6593, "fn clientPage() -> Str { return \"");
g_embedded(v6593, v6591);
let v6594 = rt_concat(p_dir, "/portable.gran");
let v6595 = rt_readText(v6594);
rt_pushText(v6593, v6595);
let v6596 = rt_finish(v6593);
return v6596;
}
function g_projectTests(p_dir, p_nativeTests) {
let v6599 = "--js";
let v6600 = rt_independent();
if (v6600) {
let v6602 = rt_machineTarget();
v6599 = v6602;
}
else {
if (p_nativeTests) {
v6599 = "--native";
}
}
let v6604 = 0n;
let v6605 = rt_hostEnter(p_dir);
module_fn_94(v6605);
let v6606 = module_fn_108(".", "test");
let v6607 = v6606;
let v6608 = module_fn_96("tests");
let v6609 = v6608;
let v6610 = 0n;
let v6611 = 0n;
while (true) {
let v6612 = rt_lookup(v6609, "length");
let v6613 = rt_number(v6612);
if (!((v6611<v6613))) break;
let v6615 = rt_digits(v6611);
let v6616 = rt_lookup(v6609, v6615);
let v6617 = v6616;
let v6618 = module_fn_98(v6617);
if (v6618) {
let v6620 = rt_dictionary();
let v6621 = v6620;
let v6622 = rt_readText(v6617);
let v6623 = v6622;
let v6624 = module_fn_110(v6621, v6607);
rt_put(v6621, "imports", v6624);
rt_put(v6621, "testEntry", v6617);
let v6625 = rt_runtimeFree();
if (v6625) {
rt_put(v6621, "freestanding", "yes");
}
let v6627 = g_standaloneDriver();
if (v6627) {
rt_put(v6621, "standalone", "yes");
}
let v6629 = rt_concat("RUN ", v6617);
rt_printStr(v6629);
let v6630 = g_compile(v6617, v6599, "", v6623, false, v6621);
let v6631 = v6630;
let v6632 = rt_hostRunTest(v6631, v6599);
if ((v6632==0n)) {
let v6634 = rt_concat("PASS ", v6617);
rt_printStr(v6634);
}
else {
let v6636 = rt_add(v6604, 1n);
v6604 = v6636;
let v6637 = rt_concat("FAIL ", v6617);
rt_hostError(v6637);
}
let v6638 = rt_add(v6610, 1n);
v6610 = v6638;
}
let v6639 = rt_add(v6611, 1n);
v6611 = v6639;
}
if ((v6610==0n)) {
rt_fail("no GRAN test programs");
}
if ((v6604>0n)) {
let v6642 = rt_digits(v6604);
let v6643 = rt_digits(v6610);
let v6644 = rt_concat(v6643, " failed");
let v6645 = g_cat(v6642, " of ", v6644);
rt_fail(v6645);
}
}
function g_main() {
let v6648 = rt_argument(1n);
let v6649 = v6648;
if (rt_eq(v6649, "--version")) {
let v6651 = g_standaloneDriver();
if (v6651) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (standalone)");
}
else {
let v6653 = rt_runtimeFree();
if (v6653) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (freestanding)");
}
else {
rt_printStr("GRAN self-hosted 1.0.0-testing.0");
}
}
return;
}
let v6656 = rt_eq(v6649, "--help");
if (!v6656) {
v6656 = rt_eq(v6649, ""); }
if (v6656) {
rt_printStr("gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
rt_printStr("gran init|lock|test [DIR]");
rt_printStr("gran fetch [DIR] [--from PACKAGE_DIRECTORY]");
rt_printStr("gran check|run FILE.gran|DIR");
rt_printStr("gran build DIR -o OUTPUT [--embed NAME FILE]");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("gran build --wasm FILE.gran -o OUTPUT (experimental)");
rt_printStr("Desktop targets: --linux-arm64 --windows-arm64 --macos-arm64 --macos-x64 --linux-x64 --windows-x64");
rt_printStr("gran build --freestanding [--standalone] [TARGET] FILE -o OUTPUT");
rt_printStr("--standalone excludes SQLite, outbound DNS and HTTPS. Local HTTPS listeners are supported.");
let v6658 = rt_runtimeFree();
if (v6658) {
rt_printStr("gran build [--native|--web|TARGET] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v6649, "rebuild")) {
let v6662 = 2n;
let v6663 = "";
let v6664 = g_standaloneDriver();
let v6665 = v6664;
let v6666 = rt_argument(v6662);
if (rt_eq(v6666, "--standalone")) {
v6665 = true;
let v6668 = rt_add(v6662, 1n);
v6662 = v6668;
}
let v6669 = rt_argument(v6662);
if (rt_eq(v6669, "--from")) {
let v6671 = rt_add(v6662, 1n);
let v6672 = rt_argument(v6671);
v6663 = v6672;
if (rt_eq(v6663, "")) {
rt_fail("--from requires a trusted source directory");
}
let v6674 = rt_add(v6662, 2n);
v6662 = v6674;
}
let v6675 = rt_argument(v6662);
let v6676 = !rt_eq(v6675, "-o");
if (!v6676) {
let v6677 = rt_add(v6662, 1n);
let v6678 = rt_argument(v6677);
v6676 = rt_eq(v6678, ""); }
let v6679 = v6676;
if (!v6679) {
let v6680 = rt_add(v6662, 2n);
let v6681 = rt_argument(v6680);
v6679 = !rt_eq(v6681, ""); }
if (v6679) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v6683 = rt_machineTarget();
let v6684 = v6683;
if (rt_eq(v6684, "")) {
rt_fail("rebuild requires a native desktop target");
}
let v6686 = rt_dictionary();
let v6687 = v6686;
rt_put(v6687, "freestanding", "yes");
rt_put(v6687, "compilerSources", "yes");
if (v6665) {
rt_put(v6687, "standalone", "yes");
}
rt_put(v6687, "sourceRoot", v6663);
let v6689 = "selfhost/compiler.gran";
let v6690 = rt_add(v6662, 1n);
let v6691 = rt_argument(v6690);
let v6692 = g_kit(v6687, v6689);
let v6693 = g_compile(v6689, v6684, "", v6692, false, v6687);
rt_saveHex(v6691, v6693);
return;
}
let v6694 = rt_eq(v6649, "init");
if (!v6694) {
v6694 = rt_eq(v6649, "lock"); }
let v6695 = v6694;
if (!v6695) {
v6695 = rt_eq(v6649, "fetch"); }
let v6696 = v6695;
if (!v6696) {
v6696 = rt_eq(v6649, "test"); }
if (v6696) {
let v6698 = rt_argument(2n);
let v6699 = v6698;
if (rt_eq(v6699, "")) {
v6699 = ".";
}
let v6701 = rt_eq(v6649, "fetch");
if (v6701) {
let v6702 = rt_eq(v6699, "--from");
if (!v6702) {
let v6703 = rt_argument(3n);
v6702 = rt_eq(v6703, "--from"); }
v6701 = v6702; }
if (v6701) {
let v6705 = 3n;
if (rt_eq(v6699, "--from")) {
v6699 = ".";
v6705 = 2n;
}
let v6707 = rt_add(v6705, 1n);
let v6708 = rt_argument(v6707);
let v6709 = v6708;
let v6710 = rt_eq(v6709, "");
if (!v6710) {
let v6711 = rt_add(v6705, 2n);
let v6712 = rt_argument(v6711);
v6710 = !rt_eq(v6712, ""); }
let v6713 = v6710;
if (!v6713) {
let v6714 = rt_hostKind(v6709);
v6713 = !rt_eq(v6714, "dir"); }
if (v6713) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v6716 = module_fn_109(v6699, v6649, v6709);
let v6717 = v6716;
return;
}
let v6718 = rt_eq(v6649, "test");
if (v6718) {
v6718 = rt_eq(v6699, "--native"); }
let v6719 = v6718;
if (v6719) {
let v6720 = rt_argument(3n);
v6719 = rt_eq(v6720, ""); }
if (v6719) {
g_projectTests(".", true);
return;
}
let v6722 = rt_argument(3n);
let v6723 = !rt_eq(v6722, "");
if (v6723) {
let v6724 = rt_eq(v6649, "test");
if (v6724) {
let v6725 = rt_argument(3n);
v6724 = rt_eq(v6725, "--native"); }
let v6726 = v6724;
if (v6726) {
let v6727 = rt_argument(4n);
v6726 = rt_eq(v6727, ""); }
v6723 = (!v6726); }
if (v6723) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v6649, "test")) {
let v6730 = rt_argument(3n);
g_projectTests(v6699, rt_eq(v6730, "--native"));
return;
}
if (rt_eq(v6649, "init")) {
module_fn_101(v6699);
}
let v6732 = module_fn_108(v6699, v6649);
let v6733 = v6732;
return;
}
let v6734 = !rt_eq(v6649, "build");
if (v6734) {
v6734 = !rt_eq(v6649, "check"); }
let v6735 = v6734;
if (v6735) {
v6735 = !rt_eq(v6649, "run"); }
let v6736 = v6735;
if (v6736) {
v6736 = !rt_eq(v6649, "debug"); }
if (v6736) {
rt_fail("expected build, check or run (use --help)");
}
let v6738 = "--js";
let v6739 = rt_independent();
let v6740 = v6739;
if (v6740) {
v6740 = !rt_eq(v6649, "debug"); }
if (v6740) {
let v6742 = rt_machineTarget();
v6738 = v6742;
}
let v6743 = "";
let v6744 = "";
let v6745 = "";
let v6746 = false;
let v6747 = false;
let v6748 = false;
let v6749 = g_standaloneDriver();
let v6750 = v6749;
let v6751 = false;
let v6752 = rt_dictionary();
let v6753 = v6752;
let v6754 = 2n;
while (true) {
let v6755 = rt_argument(v6754);
if (!(!rt_eq(v6755, ""))) break;
let v6757 = rt_argument(v6754);
let v6758 = v6757;
let v6759 = rt_eq(v6758, "--wasm");
if (!v6759) {
v6759 = rt_eq(v6758, "--web"); }
let v6760 = v6759;
if (!v6760) {
v6760 = rt_eq(v6758, "--js"); }
let v6761 = v6760;
if (!v6761) {
v6761 = rt_eq(v6758, "--native"); }
let v6762 = v6761;
if (!v6762) {
v6762 = rt_eq(v6758, "--c"); }
let v6763 = v6762;
if (!v6763) {
v6763 = rt_eq(v6758, "--elf-x64-linux"); }
let v6764 = v6763;
if (!v6764) {
v6764 = rt_eq(v6758, "--asm-x64-linux"); }
let v6765 = v6764;
if (!v6765) {
let v6766 = g_directTarget(v6758);
v6765 = v6766; }
if (v6765) {
v6738 = v6758;
v6751 = true;
}
else {
if (rt_eq(v6758, "--standalone")) {
v6750 = true;
v6748 = true;
}
else {
if (rt_eq(v6758, "--freestanding")) {
v6748 = true;
}
else {
if (rt_eq(v6758, "--embed")) {
let v6771 = rt_add(v6754, 1n);
let v6772 = rt_argument(v6771);
let v6773 = v6772;
let v6774 = rt_add(v6754, 2n);
let v6775 = rt_argument(v6774);
let v6776 = v6775;
let v6777 = module_fn_99(v6773);
let v6778 = (!v6777);
if (!v6778) {
v6778 = rt_eq(v6776, ""); }
if (v6778) {
rt_fail("--embed requires NAME FILE");
}
let v6780 = rt_hasKey(v6753, v6773);
if (v6780) {
let v6782 = rt_concat("duplicate asset ", v6773);
rt_fail(v6782);
}
rt_put(v6753, v6773, v6776);
let v6783 = g_cat("fn ", v6773, "() -> Str { return \"");
rt_pushText(v6753, v6783);
let v6784 = rt_hostReadSmall(v6776);
g_embedded(v6753, v6784);
let v6785 = rt_add(v6754, 2n);
v6754 = v6785;
}
else {
if (rt_eq(v6758, "--fullstack")) {
v6747 = true;
}
else {
if (rt_eq(v6758, "--stdin")) {
v6746 = true;
}
else {
if (rt_eq(v6758, "-o")) {
let v6789 = rt_add(v6754, 1n);
v6754 = v6789;
let v6790 = rt_argument(v6754);
v6744 = v6790;
if (rt_eq(v6744, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v6758, "--css")) {
let v6793 = rt_add(v6754, 1n);
v6754 = v6793;
let v6794 = rt_argument(v6754);
v6745 = v6794;
if (rt_eq(v6745, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v6796 = rt_eq(v6743, "");
if (v6796) {
let v6797 = rt_byteAt(v6758, 0n);
v6796 = (v6797!=45n); }
if (v6796) {
v6743 = v6758;
}
else {
let v6800 = rt_concat("unexpected argument ", v6758);
rt_fail(v6800);
}
}
}
}
}
}
}
}
}
let v6801 = rt_add(v6754, 1n);
v6754 = v6801;
}
let v6802 = rt_eq(v6743, "");
if (v6802) {
v6802 = (!v6746); }
let v6803 = v6802;
if (v6803) {
v6803 = (!v6747); }
let v6804 = v6803;
if (v6804) {
let v6805 = rt_hostKind("gran.json");
v6804 = rt_eq(v6805, "file"); }
if (v6804) {
v6743 = ".";
}
if (rt_eq(v6743, "")) {
rt_fail("missing source path");
}
let v6808 = rt_eq(v6738, "--wasm");
if (v6808) {
let v6809 = v6747;
if (!v6809) {
let v6810 = rt_hostKind(v6743);
v6809 = rt_eq(v6810, "dir"); }
v6808 = v6809; }
if (v6808) {
rt_fail("wasm needs a single source file");
}
let v6812 = v6748;
if (v6812) {
let v6813 = rt_eq(v6738, "--native");
if (!v6813) {
v6813 = (!v6751); }
v6812 = v6813; }
let v6814 = v6812;
if (!v6814) {
let v6815 = rt_independent();
let v6816 = v6815;
if (v6816) {
v6816 = rt_eq(v6738, "--native"); }
v6814 = v6816; }
if (v6814) {
let v6818 = rt_machineTarget();
v6738 = v6818;
}
let v6819 = rt_runtimeFree();
let v6820 = v6819;
if (v6820) {
let v6821 = rt_eq(v6738, "--js");
if (!v6821) {
v6821 = rt_eq(v6738, "--c"); }
let v6822 = v6821;
if (!v6822) {
v6822 = rt_eq(v6649, "debug"); }
v6820 = v6822; }
if (v6820) {
rt_fail("this target requires the hosted compiler");
}
let v6824 = v6748;
if (v6824) {
let v6825 = g_directTarget(v6738);
v6824 = (!v6825); }
if (v6824) {
rt_fail("--freestanding needs a native desktop target");
}
let v6827 = !rt_eq(v6745, "");
if (v6827) {
v6827 = !rt_eq(v6738, "--web"); }
if (v6827) {
rt_fail("--css needs --web");
}
let v6829 = rt_eq(v6649, "build");
if (v6829) {
v6829 = rt_eq(v6744, ""); }
if (v6829) {
rt_fail("build requires -o OUTPUT");
}
let v6831 = !rt_eq(v6649, "build");
if (v6831) {
v6831 = !rt_eq(v6744, ""); }
if (v6831) {
rt_fail("-o requires build");
}
let v6833 = rt_eq(v6649, "run");
if (v6833) {
v6833 = !rt_eq(v6738, "--js"); }
let v6834 = v6833;
if (v6834) {
let v6835 = rt_machineTarget();
v6834 = !rt_eq(v6738, v6835); }
if (v6834) {
rt_fail("run requires JS or the current native platform");
}
let v6837 = rt_eq(v6649, "debug");
if (v6837) {
v6837 = !rt_eq(v6738, "--js"); }
if (v6837) {
rt_fail("debug uses JS");
}
let v6839 = "";
let v6840 = rt_dictionary();
let v6841 = v6840;
let v6842 = v6748;
if (!v6842) {
let v6843 = rt_runtimeFree();
let v6844 = v6843;
if (v6844) {
let v6845 = g_directTarget(v6738);
v6844 = v6845; }
v6842 = v6844; }
if (v6842) {
rt_put(v6841, "freestanding", "yes");
}
if (v6750) {
rt_put(v6841, "standalone", "yes");
}
let v6848 = rt_finish(v6753);
let v6849 = v6848;
if (!rt_eq(v6849, "")) {
let v6851 = v6746;
if (!v6851) {
v6851 = rt_eq(v6738, "--web"); }
let v6852 = v6851;
if (!v6852) {
v6852 = rt_eq(v6738, "--elf-x64-linux"); }
if (v6852) {
rt_fail("incompatible --embed target");
}
rt_put(v6841, "assets", v6849);
}
if (v6747) {
let v6855 = v6746;
if (!v6855) {
v6855 = !rt_eq(v6745, ""); }
let v6856 = v6855;
if (!v6856) {
v6856 = rt_eq(v6738, "--web"); }
let v6857 = v6856;
if (!v6857) {
v6857 = rt_eq(v6649, "debug"); }
if (v6857) {
rt_fail("incompatible full-stack flags");
}
let v6859 = g_fullstack(v6743);
v6839 = v6859;
let v6860 = rt_concat(v6743, "/portable.gran");
v6743 = v6860;
}
else {
if (v6746) {
if (!rt_eq(v6649, "check")) {
rt_fail("--stdin requires check");
}
let v6863 = rt_hostRead(v6841, "", true);
v6839 = v6863;
let v6864 = rt_hasKey(v6841, "error");
if (v6864) {
let v6866 = rt_lookup(v6841, "error");
rt_fail(v6866);
}
}
else {
let v6867 = rt_hostKind(v6743);
if (rt_eq(v6867, "dir")) {
if (rt_eq(v6738, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v6870 = module_fn_108(v6743, v6649);
let v6871 = v6870;
let v6872 = rt_concat(v6743, "/main.gran");
v6743 = v6872;
let v6873 = rt_readText(v6743);
v6839 = v6873;
let v6874 = module_fn_110(v6841, v6871);
rt_put(v6841, "imports", v6874);
}
else {
let v6876 = rt_readText(v6743);
v6839 = v6876;
}
}
}
let v6877 = g_compile(v6743, v6738, v6745, v6839, rt_eq(v6649, "debug"), v6841);
let v6878 = v6877;
if (rt_eq(v6738, "--elf-x64-linux")) {
module_fn_11(v6743, v6839, v6744);
return;
}
if (rt_eq(v6649, "check")) {
return;
}
let v6881 = g_directTarget(v6738);
let v6882 = v6881;
if (!v6882) {
v6882 = rt_eq(v6738, "--wasm"); }
if (v6882) {
if (rt_eq(v6649, "run")) {
rt_runImage(v6878);
}
else {
rt_saveHex(v6744, v6878);
}
return;
}
let v6886 = rt_eq(v6649, "run");
if (v6886) {
v6886 = rt_eq(v6738, "--native"); }
if (v6886) {
rt_runImage(v6878);
return;
}
let v6888 = rt_eq(v6649, "run");
if (!v6888) {
v6888 = rt_eq(v6649, "debug"); }
if (v6888) {
rt_executeJS(v6878);
return;
}
if (rt_eq(v6738, "--native")) {
rt_linkNative(v6744, v6878);
}
else {
rt_saveText(v6744, v6878);
}
}
function module_fn_260(p_id, p_suffix) {
let v6894 = rt_digits(p_id);
let v6895 = rt_concat(v6894, ":");
let v6896 = rt_concat(v6895, p_suffix);
return v6896;
}
function module_fn_261(p_doc, p_id) {
let v6899 = module_fn_260(p_id, "kind");
let v6900 = rt_lookup(p_doc, v6899);
return v6900;
}
function module_fn_262(p_doc, p_id) {
let v6903 = module_fn_260(p_id, "value");
let v6904 = rt_lookup(p_doc, v6903);
return v6904;
}
function module_fn_263(p_doc, p_id) {
let v6907 = module_fn_260(p_id, "size");
let v6908 = rt_lookup(p_doc, v6907);
let v6909 = v6908;
if (rt_eq(v6909, "")) {
return 0n;
}
let v6911 = rt_number(v6909);
return v6911;
}
function module_fn_264(p_doc, p_id, p_index) {
let v6914 = (p_index<0n);
if (!v6914) {
let v6915 = module_fn_263(p_doc, p_id);
v6914 = (p_index>=v6915); }
if (v6914) {
let v6917 = rt_neg(1n);
return v6917;
}
let v6918 = rt_digits(p_index);
let v6919 = module_fn_260(p_id, v6918);
let v6920 = rt_lookup(p_doc, v6919);
let v6921 = rt_number(v6920);
return v6921;
}
function module_fn_265(p_doc, p_id, p_index) {
let v6924 = module_fn_264(p_doc, p_id, p_index);
let v6925 = module_fn_260(v6924, "key");
let v6926 = rt_lookup(p_doc, v6925);
return v6926;
}
function module_fn_266(p_doc, p_id, p_key) {
let v6929 = rt_concat(":", p_key);
let v6930 = module_fn_260(p_id, v6929);
let v6931 = rt_lookup(p_doc, v6930);
let v6932 = v6931;
if (rt_eq(v6932, "")) {
let v6934 = rt_neg(1n);
return v6934;
}
let v6935 = rt_number(v6932);
return v6935;
}
function module_fn_267(p_s, p_i, p_message) {
let v6938 = 1n;
let v6939 = 1n;
let v6940 = 0n;
while (true) {
if (!((v6940<p_i))) break;
let v6942 = rt_byteAt(p_s, v6940);
let v6943 = v6942;
let v6944 = (v6943==13n);
if (!v6944) {
v6944 = (v6943==10n); }
if (v6944) {
let v6946 = (v6943!=10n);
if (!v6946) {
let v6947 = rt_sub(v6940, 1n);
let v6948 = rt_byteAt(p_s, v6947);
v6946 = (v6948!=13n); }
if (v6946) {
let v6950 = rt_add(v6938, 1n);
v6938 = v6950;
}
v6939 = 1n;
}
else {
let v6952 = rt_add(v6939, 1n);
v6939 = v6952;
}
let v6953 = rt_add(v6940, 1n);
v6940 = v6953;
}
let v6954 = rt_digits(v6938);
let v6955 = rt_concat("JSON ", v6954);
let v6956 = rt_digits(v6939);
let v6957 = rt_concat(":", v6956);
let v6958 = rt_concat(": ", p_message);
let v6959 = rt_concat(v6957, v6958);
let v6960 = rt_concat(v6955, v6959);
return v6960;
}
function module_fn_268(p_s, p_pos) {
let v6963 = p_pos;
while (true) {
if (!(true)) break;
let v6965 = rt_byteAt(p_s, v6963);
let v6966 = v6965;
let v6967 = (v6966!=32n);
if (v6967) {
v6967 = (v6966!=9n); }
let v6968 = v6967;
if (v6968) {
v6968 = (v6966!=10n); }
let v6969 = v6968;
if (v6969) {
v6969 = (v6966!=13n); }
if (v6969) {
return v6963;
}
let v6971 = rt_add(v6963, 1n);
v6963 = v6971;
}
return v6963;
}
function module_fn_269(p_s, p_start) {
let v6974 = 0n;
let v6975 = p_start;
while (true) {
let v6976 = rt_add(p_start, 4n);
if (!((v6975<v6976))) break;
let v6978 = rt_byteAt(p_s, v6975);
let v6979 = v6978;
let v6980 = rt_mul(v6974, 16n);
v6974 = v6980;
let v6981 = (v6979>=48n);
if (v6981) {
v6981 = (v6979<=57n); }
if (v6981) {
let v6983 = rt_sub(v6979, 48n);
let v6984 = rt_add(v6974, v6983);
v6974 = v6984;
}
else {
let v6985 = (v6979>=65n);
if (v6985) {
v6985 = (v6979<=70n); }
if (v6985) {
let v6987 = rt_sub(v6979, 55n);
let v6988 = rt_add(v6974, v6987);
v6974 = v6988;
}
else {
let v6989 = (v6979>=97n);
if (v6989) {
v6989 = (v6979<=102n); }
if (v6989) {
let v6991 = rt_sub(v6979, 87n);
let v6992 = rt_add(v6974, v6991);
v6974 = v6992;
}
else {
let v6994 = module_fn_267(p_s, v6975, "expected four hex digits");
let v6995 = ({ok:false,err:v6994});
return v6995;
}
}
}
let v6996 = rt_add(v6975, 1n);
v6975 = v6996;
}
let v6997 = ({ok:true,val:v6974});
return v6997;
}
function module_fn_270(p_s, p_start, p_out) {
let v7000 = rt_byteAt(p_s, p_start);
if ((v7000!=34n)) {
let v7002 = module_fn_267(p_s, p_start, "expected quoted key");
let v7003 = ({ok:false,err:v7002});
return v7003;
}
let v7004 = rt_add(p_start, 1n);
let v7005 = v7004;
let v7006 = v7005;
while (true) {
let v7007 = rt_bytes(p_s);
if (!((v7005<v7007))) break;
let v7009 = rt_byteAt(p_s, v7005);
let v7010 = v7009;
if ((v7010==34n)) {
let v7012 = rt_cut(p_s, v7006, v7005);
rt_pushText(p_out, v7012);
let v7013 = rt_add(v7005, 1n);
let v7014 = ({ok:true,val:v7013});
return v7014;
}
if ((v7010<32n)) {
let v7016 = module_fn_267(p_s, v7005, "control character in string");
let v7017 = ({ok:false,err:v7016});
return v7017;
}
if ((v7010==92n)) {
let v7019 = rt_cut(p_s, v7006, v7005);
rt_pushText(p_out, v7019);
let v7020 = rt_add(v7005, 1n);
v7005 = v7020;
let v7021 = rt_byteAt(p_s, v7005);
let v7022 = v7021;
let v7023 = (v7022==34n);
if (!v7023) {
v7023 = (v7022==92n); }
let v7024 = v7023;
if (!v7024) {
v7024 = (v7022==47n); }
if (v7024) {
let v7026 = rt_scalarText(v7022);
rt_pushText(p_out, v7026);
}
else {
if ((v7022==98n)) {
let v7028 = rt_scalarText(8n);
rt_pushText(p_out, v7028);
}
else {
if ((v7022==102n)) {
let v7030 = rt_scalarText(12n);
rt_pushText(p_out, v7030);
}
else {
if ((v7022==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v7022==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v7022==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v7022==117n)) {
let v7035 = rt_add(v7005, 1n);
let v7036 = module_fn_269(p_s, v7035);
if (!v7036.ok) {
return ({ok:false,err:v7036.err});
}
let v7037 = v7036.val;
let v7038 = rt_add(v7005, 4n);
v7005 = v7038;
let v7039 = v7037;
let v7040 = (v7037>=55296n);
if (v7040) {
v7040 = (v7037<=56319n); }
if (v7040) {
let v7042 = rt_add(v7005, 1n);
let v7043 = rt_byteAt(p_s, v7042);
let v7044 = (v7043!=92n);
if (!v7044) {
let v7045 = rt_add(v7005, 2n);
let v7046 = rt_byteAt(p_s, v7045);
v7044 = (v7046!=117n); }
if (v7044) {
let v7048 = rt_add(v7005, 1n);
let v7049 = module_fn_267(p_s, v7048, "expected low surrogate");
let v7050 = ({ok:false,err:v7049});
return v7050;
}
let v7051 = rt_add(v7005, 3n);
let v7052 = module_fn_269(p_s, v7051);
if (!v7052.ok) {
return ({ok:false,err:v7052.err});
}
let v7053 = v7052.val;
let v7054 = (v7053<56320n);
if (!v7054) {
v7054 = (v7053>57343n); }
if (v7054) {
let v7056 = rt_add(v7005, 3n);
let v7057 = module_fn_267(p_s, v7056, "invalid low surrogate");
let v7058 = ({ok:false,err:v7057});
return v7058;
}
let v7059 = rt_sub(v7037, 55296n);
let v7060 = rt_mul(v7059, 1024n);
let v7061 = rt_add(65536n, v7060);
let v7062 = rt_add(v7061, v7053);
let v7063 = rt_sub(v7062, 56320n);
v7039 = v7063;
let v7064 = rt_add(v7005, 6n);
v7005 = v7064;
}
else {
let v7065 = (v7037>=56320n);
if (v7065) {
v7065 = (v7037<=57343n); }
if (v7065) {
let v7067 = rt_sub(v7005, 3n);
let v7068 = module_fn_267(p_s, v7067, "unpaired surrogate");
let v7069 = ({ok:false,err:v7068});
return v7069;
}
}
if ((v7039==0n)) {
let v7071 = rt_sub(v7005, 3n);
let v7072 = module_fn_267(p_s, v7071, "NUL is not supported in GRAN text");
let v7073 = ({ok:false,err:v7072});
return v7073;
}
let v7074 = rt_scalarText(v7039);
rt_pushText(p_out, v7074);
}
else {
let v7076 = module_fn_267(p_s, v7005, "invalid escape");
let v7077 = ({ok:false,err:v7076});
return v7077;
}
}
}
}
}
}
}
let v7078 = rt_add(v7005, 1n);
v7006 = v7078;
}
let v7079 = rt_add(v7005, 1n);
v7005 = v7079;
}
let v7080 = module_fn_267(p_s, v7005, "unterminated string");
let v7081 = ({ok:false,err:v7080});
return v7081;
}
function module_fn_271(p_b) {
let v7084 = (p_b>=48n);
if (v7084) {
v7084 = (p_b<=57n); }
return v7084;
}
function module_fn_272(p_s, p_start) {
let v7087 = p_start;
let v7088 = rt_byteAt(p_s, v7087);
if ((v7088==45n)) {
let v7090 = rt_add(v7087, 1n);
v7087 = v7090;
}
let v7091 = rt_byteAt(p_s, v7087);
let v7092 = module_fn_271(v7091);
if ((!v7092)) {
let v7094 = module_fn_267(p_s, v7087, "expected digit");
let v7095 = ({ok:false,err:v7094});
return v7095;
}
let v7096 = rt_byteAt(p_s, v7087);
if ((v7096==48n)) {
let v7098 = rt_add(v7087, 1n);
v7087 = v7098;
}
else {
while (true) {
let v7100 = rt_byteAt(p_s, v7087);
let v7101 = module_fn_271(v7100);
if (!(v7101)) break;
let v7103 = rt_add(v7087, 1n);
v7087 = v7103;
}
}
let v7104 = rt_byteAt(p_s, v7087);
if ((v7104==46n)) {
let v7106 = rt_add(v7087, 1n);
v7087 = v7106;
let v7107 = rt_byteAt(p_s, v7087);
let v7108 = module_fn_271(v7107);
if ((!v7108)) {
let v7110 = module_fn_267(p_s, v7087, "expected fractional digit");
let v7111 = ({ok:false,err:v7110});
return v7111;
}
while (true) {
let v7112 = rt_byteAt(p_s, v7087);
let v7113 = module_fn_271(v7112);
if (!(v7113)) break;
let v7115 = rt_add(v7087, 1n);
v7087 = v7115;
}
}
let v7116 = rt_byteAt(p_s, v7087);
let v7117 = (v7116==69n);
if (!v7117) {
let v7118 = rt_byteAt(p_s, v7087);
v7117 = (v7118==101n); }
if (v7117) {
let v7120 = rt_add(v7087, 1n);
v7087 = v7120;
let v7121 = rt_byteAt(p_s, v7087);
let v7122 = (v7121==43n);
if (!v7122) {
let v7123 = rt_byteAt(p_s, v7087);
v7122 = (v7123==45n); }
if (v7122) {
let v7125 = rt_add(v7087, 1n);
v7087 = v7125;
}
let v7126 = rt_byteAt(p_s, v7087);
let v7127 = module_fn_271(v7126);
if ((!v7127)) {
let v7129 = module_fn_267(p_s, v7087, "expected exponent digit");
let v7130 = ({ok:false,err:v7129});
return v7130;
}
while (true) {
let v7131 = rt_byteAt(p_s, v7087);
let v7132 = module_fn_271(v7131);
if (!(v7132)) break;
let v7134 = rt_add(v7087, 1n);
v7087 = v7134;
}
}
let v7135 = ({ok:true,val:v7087});
return v7135;
}
function module_fn_273(p_doc, p_s, p_start, p_depth) {
let v7138 = rt_lookup(p_doc, "next");
let v7139 = rt_number(v7138);
let v7140 = v7139;
let v7141 = rt_add(v7140, 1n);
let v7142 = rt_digits(v7141);
rt_put(p_doc, "next", v7142);
let v7143 = rt_byteAt(p_s, p_start);
let v7144 = v7143;
let v7145 = p_start;
let v7146 = (v7144==123n);
if (!v7146) {
v7146 = (v7144==91n); }
if (v7146) {
if ((p_depth>=64n)) {
let v7149 = module_fn_267(p_s, v7145, "nesting exceeds 64 containers");
let v7150 = ({ok:false,err:v7149});
return v7150;
}
let v7151 = (v7144==123n);
if (v7151) {
let v7153 = module_fn_260(v7140, "kind");
rt_put(p_doc, v7153, "object");
}
else {
let v7155 = module_fn_260(v7140, "kind");
rt_put(p_doc, v7155, "array");
}
let v7156 = rt_add(v7145, 1n);
let v7157 = module_fn_268(p_s, v7156);
v7145 = v7157;
let v7158 = 0n;
while (true) {
let v7159 = rt_byteAt(p_s, v7145);
let v7160 = rt_add(v7144, 2n);
if (!((v7159!=v7160))) break;
if ((v7158>0n)) {
let v7163 = rt_byteAt(p_s, v7145);
if ((v7163!=44n)) {
let v7165 = module_fn_267(p_s, v7145, "expected comma or closing delimiter");
let v7166 = ({ok:false,err:v7165});
return v7166;
}
let v7167 = rt_add(v7145, 1n);
let v7168 = module_fn_268(p_s, v7167);
v7145 = v7168;
}
let v7169 = rt_lookup(p_doc, "next");
let v7170 = rt_number(v7169);
let v7171 = v7170;
if (v7151) {
let v7173 = rt_dictionary();
let v7174 = v7173;
let v7175 = module_fn_270(p_s, v7145, v7174);
if (!v7175.ok) {
return ({ok:false,err:v7175.err});
}
let v7176 = v7175.val;
let v7177 = rt_finish(v7174);
let v7178 = v7177;
let v7179 = module_fn_266(p_doc, v7140, v7178);
if ((v7179>=0n)) {
let v7181 = module_fn_267(p_s, v7145, "duplicate object key");
let v7182 = ({ok:false,err:v7181});
return v7182;
}
let v7183 = rt_concat(":", v7178);
let v7184 = module_fn_260(v7140, v7183);
let v7185 = rt_digits(v7171);
rt_put(p_doc, v7184, v7185);
let v7186 = module_fn_260(v7171, "key");
rt_put(p_doc, v7186, v7178);
let v7187 = module_fn_268(p_s, v7176);
v7145 = v7187;
let v7188 = rt_byteAt(p_s, v7145);
if ((v7188!=58n)) {
let v7190 = module_fn_267(p_s, v7145, "expected colon after key");
let v7191 = ({ok:false,err:v7190});
return v7191;
}
let v7192 = rt_add(v7145, 1n);
let v7193 = module_fn_268(p_s, v7192);
v7145 = v7193;
}
let v7194 = rt_digits(v7158);
let v7195 = module_fn_260(v7140, v7194);
let v7196 = rt_digits(v7171);
rt_put(p_doc, v7195, v7196);
let v7197 = rt_add(p_depth, 1n);
let v7198 = module_fn_273(p_doc, p_s, v7145, v7197);
if (!v7198.ok) {
return ({ok:false,err:v7198.err});
}
let v7199 = v7198.val;
let v7200 = module_fn_268(p_s, v7199);
v7145 = v7200;
let v7201 = rt_add(v7158, 1n);
v7158 = v7201;
}
let v7202 = module_fn_260(v7140, "size");
let v7203 = rt_digits(v7158);
rt_put(p_doc, v7202, v7203);
let v7204 = rt_add(v7145, 1n);
let v7205 = ({ok:true,val:v7204});
return v7205;
}
if ((v7144==34n)) {
let v7207 = rt_dictionary();
let v7208 = v7207;
let v7209 = module_fn_270(p_s, v7145, v7208);
if (!v7209.ok) {
return ({ok:false,err:v7209.err});
}
let v7210 = v7209.val;
let v7211 = module_fn_260(v7140, "kind");
rt_put(p_doc, v7211, "string");
let v7212 = module_fn_260(v7140, "value");
let v7213 = rt_finish(v7208);
rt_put(p_doc, v7212, v7213);
let v7214 = ({ok:true,val:v7210});
return v7214;
}
let v7215 = (v7144==45n);
if (!v7215) {
let v7216 = module_fn_271(v7144);
v7215 = v7216; }
if (v7215) {
let v7218 = module_fn_272(p_s, v7145);
if (!v7218.ok) {
return ({ok:false,err:v7218.err});
}
let v7219 = v7218.val;
let v7220 = module_fn_260(v7140, "kind");
rt_put(p_doc, v7220, "number");
let v7221 = module_fn_260(v7140, "value");
let v7222 = rt_cut(p_s, v7145, v7219);
rt_put(p_doc, v7221, v7222);
let v7223 = ({ok:true,val:v7219});
return v7223;
}
let v7224 = "null";
if ((v7144==116n)) {
v7224 = "true";
}
else {
if ((v7144==102n)) {
v7224 = "false";
}
else {
if ((v7144!=110n)) {
let v7228 = module_fn_267(p_s, v7145, "expected JSON value");
let v7229 = ({ok:false,err:v7228});
return v7229;
}
}
}
while (true) {
let v7230 = rt_sub(v7145, p_start);
let v7231 = rt_bytes(v7224);
if (!((v7230<v7231))) break;
let v7233 = rt_byteAt(p_s, v7145);
let v7234 = rt_sub(v7145, p_start);
let v7235 = rt_byteAt(v7224, v7234);
if ((v7233!=v7235)) {
let v7237 = module_fn_267(p_s, v7145, "invalid literal");
let v7238 = ({ok:false,err:v7237});
return v7238;
}
let v7239 = rt_add(v7145, 1n);
v7145 = v7239;
}
if ((v7144==110n)) {
let v7241 = module_fn_260(v7140, "kind");
rt_put(p_doc, v7241, "null");
}
else {
let v7243 = module_fn_260(v7140, "kind");
rt_put(p_doc, v7243, "bool");
}
let v7244 = module_fn_260(v7140, "value");
rt_put(p_doc, v7244, v7224);
let v7245 = ({ok:true,val:v7145});
return v7245;
}
function module_fn_274(p_s) {
let v7248 = rt_dictionary();
let v7249 = v7248;
rt_put(v7249, "next", "0");
let v7250 = module_fn_268(p_s, 0n);
let v7251 = module_fn_273(v7249, p_s, v7250, 0n);
if (!v7251.ok) {
return ({ok:false,err:v7251.err});
}
let v7252 = v7251.val;
let v7253 = module_fn_268(p_s, v7252);
let v7254 = v7253;
let v7255 = rt_bytes(p_s);
if ((v7254!=v7255)) {
let v7257 = module_fn_267(p_s, v7254, "unexpected trailing data");
let v7258 = ({ok:false,err:v7257});
return v7258;
}
let v7259 = ({ok:true,val:v7249});
return v7259;
}
function module_fn_275(p_s) {
let v7262 = rt_dictionary();
let v7263 = v7262;
let v7264 = "0123456789abcdef";
rt_pushText(v7263, "\"");
let v7265 = 0n;
let v7266 = 0n;
while (true) {
let v7267 = rt_bytes(p_s);
if (!((v7265<v7267))) break;
let v7269 = rt_byteAt(p_s, v7265);
let v7270 = v7269;
let v7271 = (v7270==34n);
if (!v7271) {
v7271 = (v7270==92n); }
let v7272 = v7271;
if (!v7272) {
v7272 = (v7270<32n); }
if (v7272) {
let v7274 = rt_cut(p_s, v7266, v7265);
rt_pushText(v7263, v7274);
rt_pushText(v7263, "\\");
if ((v7270==10n)) {
rt_pushText(v7263, "n");
}
else {
if ((v7270==13n)) {
rt_pushText(v7263, "r");
}
else {
if ((v7270==9n)) {
rt_pushText(v7263, "t");
}
else {
if ((v7270<32n)) {
rt_pushText(v7263, "u00");
let v7279 = rt_div(v7270, 16n);
let v7280 = rt_div(v7270, 16n);
let v7281 = rt_add(v7280, 1n);
let v7282 = rt_cut(v7264, v7279, v7281);
rt_pushText(v7263, v7282);
let v7283 = rt_rem(v7270, 16n);
let v7284 = rt_rem(v7270, 16n);
let v7285 = rt_add(v7284, 1n);
let v7286 = rt_cut(v7264, v7283, v7285);
rt_pushText(v7263, v7286);
}
else {
let v7288 = rt_scalarText(v7270);
rt_pushText(v7263, v7288);
}
}
}
}
let v7289 = rt_add(v7265, 1n);
v7266 = v7289;
}
let v7290 = rt_add(v7265, 1n);
v7265 = v7290;
}
let v7291 = rt_cut(p_s, v7266, v7265);
rt_pushText(v7263, v7291);
rt_pushText(v7263, "\"");
let v7292 = rt_finish(v7263);
return v7292;
}
function module_fn_276(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v7296 = [];
return v7296;
}
let v7297 = rt_add(p_start, 1n);
if ((v7297==p_end)) {
let v7299 = [p_start];
return v7299;
}
let v7300 = rt_sub(p_end, p_start);
let v7301 = rt_div(v7300, 2n);
let v7302 = rt_add(p_start, v7301);
let v7303 = v7302;
let v7304 = module_fn_276(p_doc, p_id, p_start, v7303);
let v7305 = v7304;
let v7306 = module_fn_276(p_doc, p_id, v7303, p_end);
let v7307 = v7306;
let v7308 = 0n;
let v7309 = 0n;
let v7310 = [];
let v7311 = v7310;
while (true) {
let v7312 = rt_len(v7305);
let v7313 = (v7308<v7312);
if (!v7313) {
let v7314 = rt_len(v7307);
v7313 = (v7309<v7314); }
if (!(v7313)) break;
let v7316 = rt_len(v7307);
let v7317 = (v7309==v7316);
if (!v7317) {
let v7318 = rt_len(v7305);
let v7319 = (v7308<v7318);
if (v7319) {
let v7320 = rt_index(v7305, v7308);
let v7321 = module_fn_265(p_doc, p_id, v7320);
let v7322 = rt_index(v7307, v7309);
let v7323 = module_fn_265(p_doc, p_id, v7322);
let v7324 = rt_compareText(v7321, v7323);
v7319 = (v7324<0n); }
v7317 = v7319; }
if (v7317) {
let v7326 = rt_index(v7305, v7308);
let v7327 = rt_append(v7311, v7326);
v7311 = v7327;
let v7328 = rt_add(v7308, 1n);
v7308 = v7328;
}
else {
let v7330 = rt_index(v7307, v7309);
let v7331 = rt_append(v7311, v7330);
v7311 = v7331;
let v7332 = rt_add(v7309, 1n);
v7309 = v7332;
}
}
return v7311;
}
function module_fn_277(p_doc, p_id, p_out, p_depth) {
let v7335 = module_fn_261(p_doc, p_id);
let v7336 = v7335;
let v7337 = rt_eq(v7336, "array");
if (!v7337) {
v7337 = rt_eq(v7336, "object"); }
if (v7337) {
if ((p_depth>=64n)) {
let v7340 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v7340;
}
let v7341 = rt_eq(v7336, "object");
let v7342 = [];
let v7343 = v7342;
if (v7341) {
let v7345 = module_fn_263(p_doc, p_id);
let v7346 = module_fn_276(p_doc, p_id, 0n, v7345);
v7343 = v7346;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v7348 = 0n;
while (true) {
let v7349 = module_fn_263(p_doc, p_id);
if (!((v7348<v7349))) break;
if ((v7348>0n)) {
rt_pushText(p_out, ",");
}
let v7352 = v7348;
if (v7341) {
let v7354 = rt_index(v7343, v7348);
v7352 = v7354;
let v7355 = module_fn_265(p_doc, p_id, v7352);
let v7356 = module_fn_275(v7355);
rt_pushText(p_out, v7356);
rt_pushText(p_out, ":");
}
let v7357 = module_fn_264(p_doc, p_id, v7352);
let v7358 = rt_add(p_depth, 1n);
let v7359 = module_fn_277(p_doc, v7357, p_out, v7358);
if (!v7359.ok) {
return ({ok:false,err:v7359.err});
}
let v7360 = v7359.val;
let v7361 = rt_add(v7348, 1n);
v7348 = v7361;
}
if (v7341) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v7336, "string")) {
let v7365 = module_fn_262(p_doc, p_id);
let v7366 = module_fn_275(v7365);
rt_pushText(p_out, v7366);
}
else {
let v7367 = rt_eq(v7336, "number");
if (!v7367) {
v7367 = rt_eq(v7336, "bool"); }
let v7368 = v7367;
if (!v7368) {
v7368 = rt_eq(v7336, "null"); }
if (v7368) {
let v7370 = module_fn_262(p_doc, p_id);
rt_pushText(p_out, v7370);
}
else {
let v7372 = ({ok:false,err:"invalid JSON node"});
return v7372;
}
}
}
let v7373 = ({ok:true,val:true});
return v7373;
}
function module_fn_278(p_doc) {
let v7376 = rt_dictionary();
let v7377 = v7376;
let v7378 = module_fn_277(p_doc, 0n, v7377, 0n);
if (!v7378.ok) {
return ({ok:false,err:v7378.err});
}
let v7379 = v7378.val;
let v7380 = rt_finish(v7377);
let v7381 = ({ok:true,val:v7380});
return v7381;
}
function module_fn_279(p_doc, p_parent, p_key, p_tag, p_text) {
let v7384 = module_fn_261(p_doc, p_parent);
let v7385 = v7384;
let v7386 = !rt_eq(v7385, "object");
if (v7386) {
v7386 = !rt_eq(v7385, "array"); }
if (v7386) {
let v7388 = ({ok:false,err:"expected container"});
return v7388;
}
let v7389 = rt_eq(v7385, "object");
if (v7389) {
let v7390 = module_fn_266(p_doc, p_parent, p_key);
v7389 = (v7390>=0n); }
if (v7389) {
let v7392 = ({ok:false,err:"duplicate object key"});
return v7392;
}
if (rt_eq(p_tag, "number")) {
let v7394 = module_fn_272(p_text, 0n);
if (!v7394.ok) {
return ({ok:false,err:v7394.err});
}
let v7395 = v7394.val;
let v7396 = rt_bytes(p_text);
if ((v7395!=v7396)) {
let v7398 = ({ok:false,err:"invalid JSON number"});
return v7398;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v7400 = !rt_eq(p_text, "true");
if (v7400) {
v7400 = !rt_eq(p_text, "false"); }
if (v7400) {
let v7402 = ({ok:false,err:"invalid JSON boolean"});
return v7402;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v7405 = ({ok:false,err:"expected null"});
return v7405;
}
}
else {
let v7406 = !rt_eq(p_tag, "string");
if (v7406) {
v7406 = !rt_eq(p_tag, "array"); }
let v7407 = v7406;
if (v7407) {
v7407 = !rt_eq(p_tag, "object"); }
if (v7407) {
let v7409 = ({ok:false,err:"invalid JSON type"});
return v7409;
}
}
}
}
let v7410 = rt_lookup(p_doc, "next");
let v7411 = rt_number(v7410);
let v7412 = v7411;
let v7413 = rt_add(v7412, 1n);
let v7414 = rt_digits(v7413);
rt_put(p_doc, "next", v7414);
let v7415 = module_fn_263(p_doc, p_parent);
let v7416 = v7415;
let v7417 = rt_digits(v7416);
let v7418 = module_fn_260(p_parent, v7417);
let v7419 = rt_digits(v7412);
rt_put(p_doc, v7418, v7419);
let v7420 = module_fn_260(p_parent, "size");
let v7421 = rt_add(v7416, 1n);
let v7422 = rt_digits(v7421);
rt_put(p_doc, v7420, v7422);
if (rt_eq(v7385, "object")) {
let v7424 = rt_concat(":", p_key);
let v7425 = module_fn_260(p_parent, v7424);
let v7426 = rt_digits(v7412);
rt_put(p_doc, v7425, v7426);
let v7427 = module_fn_260(v7412, "key");
rt_put(p_doc, v7427, p_key);
}
let v7428 = module_fn_260(v7412, "kind");
rt_put(p_doc, v7428, p_tag);
let v7429 = rt_eq(p_tag, "object");
if (!v7429) {
v7429 = rt_eq(p_tag, "array"); }
if (v7429) {
let v7431 = module_fn_260(v7412, "size");
rt_put(p_doc, v7431, "0");
}
else {
let v7433 = module_fn_260(v7412, "value");
rt_put(p_doc, v7433, p_text);
}
let v7434 = ({ok:true,val:v7412});
return v7434;
}
function module_fn_280(p_doc, p_id, p_text) {
let v7437 = module_fn_261(p_doc, p_id);
if (!rt_eq(v7437, "string")) {
return false;
}
let v7439 = module_fn_260(p_id, "value");
rt_put(p_doc, v7439, p_text);
return true;
}
function module_fn_281(p_s, p_i) {
let v7442 = rt_byteAt(p_s, p_i);
let v7443 = v7442;
if ((v7443<128n)) {
let v7445 = rt_add(p_i, 1n);
return v7445;
}
if ((v7443<224n)) {
let v7447 = rt_add(p_i, 2n);
return v7447;
}
if ((v7443<240n)) {
let v7449 = rt_add(p_i, 3n);
return v7449;
}
let v7450 = rt_add(p_i, 4n);
return v7450;
}
function module_fn_282(p_s) {
let v7453 = 0n;
let v7454 = 0n;
while (true) {
let v7455 = rt_bytes(p_s);
if (!((v7453<v7455))) break;
let v7457 = module_fn_281(p_s, v7453);
v7453 = v7457;
let v7458 = rt_add(v7454, 1n);
v7454 = v7458;
}
return v7454;
}
function module_fn_283(p_s, p_start, p_end) {
let v7461 = (p_start<0n);
if (!v7461) {
v7461 = (p_end<p_start); }
if (v7461) {
let v7463 = ({ok:false,err:"invalid scalar range"});
return v7463;
}
let v7464 = 0n;
let v7465 = 0n;
let v7466 = 0n;
while (true) {
if (!((v7465<p_end))) break;
let v7468 = rt_bytes(p_s);
if ((v7464>=v7468)) {
let v7470 = ({ok:false,err:"invalid scalar range"});
return v7470;
}
let v7471 = module_fn_281(p_s, v7464);
v7464 = v7471;
let v7472 = rt_add(v7465, 1n);
v7465 = v7472;
if ((v7465==p_start)) {
v7466 = v7464;
}
}
let v7474 = rt_cut(p_s, v7466, v7464);
let v7475 = ({ok:true,val:v7474});
return v7475;
}
function module_fn_284(p_s, p_i) {
let v7478 = (p_i<0n);
if (!v7478) {
let v7479 = rt_bytes(p_s);
v7478 = (p_i>=v7479); }
if (v7478) {
let v7481 = ({ok:false,err:"invalid scalar index"});
return v7481;
}
let v7482 = rt_add(p_i, 1n);
let v7483 = module_fn_283(p_s, p_i, v7482);
return v7483;
}
function module_fn_285(p_s) {
let v7486 = rt_dictionary();
let v7487 = v7486;
let v7488 = rt_bytes(p_s);
let v7489 = v7488;
while (true) {
if (!((v7489>0n))) break;
let v7491 = rt_sub(v7489, 1n);
let v7492 = v7491;
while (true) {
let v7493 = (v7492>0n);
if (v7493) {
let v7494 = rt_byteAt(p_s, v7492);
v7493 = (v7494>=128n); }
let v7495 = v7493;
if (v7495) {
let v7496 = rt_byteAt(p_s, v7492);
v7495 = (v7496<192n); }
if (!(v7495)) break;
let v7498 = rt_sub(v7492, 1n);
v7492 = v7498;
}
let v7499 = rt_cut(p_s, v7492, v7489);
rt_pushText(v7487, v7499);
v7489 = v7492;
}
let v7500 = rt_finish(v7487);
return v7500;
}
function module_fn_286(p_s, p_i) {
let v7503 = rt_byteAt(p_s, p_i);
let v7504 = v7503;
if ((v7504<128n)) {
let v7506 = (v7504==32n);
if (!v7506) {
let v7507 = (v7504>=9n);
if (v7507) {
v7507 = (v7504<=13n); }
v7506 = v7507; }
return v7506;
}
let v7508 = rt_add(p_i, 1n);
let v7509 = rt_byteAt(p_s, v7508);
let v7510 = v7509;
let v7511 = rt_add(p_i, 2n);
let v7512 = rt_byteAt(p_s, v7511);
let v7513 = v7512;
let v7514 = (v7504==194n);
if (v7514) {
let v7515 = (v7510==133n);
if (!v7515) {
v7515 = (v7510==160n); }
v7514 = v7515; }
let v7516 = v7514;
if (!v7516) {
let v7517 = (v7504==225n);
if (v7517) {
v7517 = (v7510==154n); }
let v7518 = v7517;
if (v7518) {
v7518 = (v7513==128n); }
v7516 = v7518; }
let v7519 = v7516;
if (!v7519) {
let v7520 = (v7504==226n);
if (v7520) {
v7520 = (v7510==128n); }
let v7521 = v7520;
if (v7521) {
let v7522 = (v7513>=128n);
if (v7522) {
v7522 = (v7513<=138n); }
let v7523 = v7522;
if (!v7523) {
v7523 = (v7513==168n); }
let v7524 = v7523;
if (!v7524) {
v7524 = (v7513==169n); }
let v7525 = v7524;
if (!v7525) {
v7525 = (v7513==175n); }
v7521 = v7525; }
v7519 = v7521; }
let v7526 = v7519;
if (!v7526) {
let v7527 = (v7504==226n);
if (v7527) {
v7527 = (v7510==129n); }
let v7528 = v7527;
if (v7528) {
v7528 = (v7513==159n); }
v7526 = v7528; }
let v7529 = v7526;
if (!v7529) {
let v7530 = (v7504==227n);
if (v7530) {
v7530 = (v7510==128n); }
let v7531 = v7530;
if (v7531) {
v7531 = (v7513==128n); }
v7529 = v7531; }
return v7529;
}
function module_fn_287(p_s) {
let v7534 = 0n;
while (true) {
let v7535 = rt_bytes(p_s);
let v7536 = (v7534<v7535);
if (v7536) {
let v7537 = module_fn_286(p_s, v7534);
v7536 = v7537; }
if (!(v7536)) break;
let v7539 = module_fn_281(p_s, v7534);
v7534 = v7539;
}
let v7540 = v7534;
let v7541 = v7534;
while (true) {
let v7542 = rt_bytes(p_s);
if (!((v7540<v7542))) break;
let v7544 = module_fn_281(p_s, v7540);
let v7545 = v7544;
let v7546 = module_fn_286(p_s, v7540);
if ((!v7546)) {
v7541 = v7545;
}
v7540 = v7545;
}
let v7548 = rt_cut(p_s, v7534, v7541);
return v7548;
}
function module_fn_288(p_s) {
let v7551 = module_fn_287(p_s);
return rt_eq(v7551, "");
}
function module_fn_289(p_s, p_width, p_fill) {
let v7554 = rt_dictionary();
let v7555 = v7554;
let v7556 = module_fn_282(p_s);
let v7557 = v7556;
while (true) {
if (!((v7557<p_width))) break;
rt_pushText(v7555, p_fill);
let v7559 = rt_add(v7557, 1n);
v7557 = v7559;
}
let v7560 = rt_finish(v7555);
return v7560;
}
function module_fn_290(p_s, p_width, p_fill) {
let v7563 = module_fn_289(p_s, p_width, p_fill);
let v7564 = rt_concat(v7563, p_s);
return v7564;
}
function module_fn_291(p_s, p_width, p_fill) {
let v7567 = module_fn_289(p_s, p_width, p_fill);
let v7568 = rt_concat(p_s, v7567);
return v7568;
}
function module_fn_292(p_s, p_i, p_target) {
let v7571 = (p_i<0n);
if (!v7571) {
let v7572 = rt_bytes(p_s);
let v7573 = rt_bytes(p_target);
let v7574 = rt_sub(v7572, v7573);
v7571 = (p_i>v7574); }
if (v7571) {
return false;
}
let v7576 = 0n;
while (true) {
let v7577 = rt_bytes(p_target);
if (!((v7576<v7577))) break;
let v7579 = rt_add(p_i, v7576);
let v7580 = rt_byteAt(p_s, v7579);
let v7581 = rt_byteAt(p_target, v7576);
if ((v7580!=v7581)) {
return false;
}
let v7583 = rt_add(v7576, 1n);
v7576 = v7583;
}
return true;
}
function module_fn_293(p_s, p_target) {
let v7586 = 0n;
while (true) {
let v7587 = rt_bytes(p_s);
if (!((v7586<=v7587))) break;
let v7589 = module_fn_292(p_s, v7586, p_target);
if (v7589) {
return v7586;
}
let v7591 = module_fn_281(p_s, v7586);
v7586 = v7591;
}
let v7592 = rt_neg(1n);
return v7592;
}
function module_fn_294(p_s, p_target) {
let v7595 = module_fn_293(p_s, p_target);
let v7596 = v7595;
if ((v7596<0n)) {
let v7598 = ({ok:false,err:"delimiter not found"});
return v7598;
}
let v7599 = rt_cut(p_s, 0n, v7596);
let v7600 = ({ok:true,val:v7599});
return v7600;
}
function module_fn_295(p_s, p_target) {
let v7603 = module_fn_293(p_s, p_target);
let v7604 = v7603;
if ((v7604<0n)) {
let v7606 = ({ok:false,err:"delimiter not found"});
return v7606;
}
let v7607 = rt_bytes(p_target);
let v7608 = rt_add(v7604, v7607);
let v7609 = rt_bytes(p_s);
let v7610 = rt_cut(p_s, v7608, v7609);
let v7611 = ({ok:true,val:v7610});
return v7611;
}
function module_fn_296(p_t) {
let v7614 = rt_hasKey(p_t, "length");
if ((!v7614)) {
return 0n;
}
let v7616 = rt_lookup(p_t, "length");
let v7617 = rt_number(v7616);
return v7617;
}
function module_fn_297(p_t, p_value) {
let v7620 = module_fn_296(p_t);
let v7621 = v7620;
let v7622 = rt_digits(v7621);
rt_put(p_t, v7622, p_value);
let v7623 = rt_add(v7621, 1n);
let v7624 = rt_digits(v7623);
rt_put(p_t, "length", v7624);
}
function module_fn_298(p_t, p_i) {
let v7627 = rt_digits(p_i);
let v7628 = rt_lookup(p_t, v7627);
return v7628;
}
function module_fn_299(p_s, p_separator) {
let v7631 = rt_dictionary();
let v7632 = v7631;
let v7633 = 0n;
let v7634 = 0n;
while (true) {
let v7635 = rt_bytes(p_s);
if (!((v7633<v7635))) break;
if (rt_eq(p_separator, "")) {
let v7638 = module_fn_281(p_s, v7633);
let v7639 = v7638;
let v7640 = rt_cut(p_s, v7633, v7639);
module_fn_297(v7632, v7640);
v7633 = v7639;
}
else {
let v7641 = module_fn_292(p_s, v7633, p_separator);
if (v7641) {
let v7643 = rt_cut(p_s, v7634, v7633);
module_fn_297(v7632, v7643);
let v7644 = rt_bytes(p_separator);
let v7645 = rt_add(v7633, v7644);
v7633 = v7645;
v7634 = v7633;
}
else {
let v7647 = module_fn_281(p_s, v7633);
v7633 = v7647;
}
}
}
if (!rt_eq(p_separator, "")) {
let v7649 = rt_cut(p_s, v7634, v7633);
module_fn_297(v7632, v7649);
}
return v7632;
}
function module_fn_300(p_s) {
let v7652 = rt_dictionary();
let v7653 = v7652;
let v7654 = 0n;
while (true) {
let v7655 = rt_bytes(p_s);
if (!((v7654<v7655))) break;
let v7657 = module_fn_286(p_s, v7654);
if (v7657) {
let v7659 = module_fn_281(p_s, v7654);
v7654 = v7659;
}
else {
let v7661 = v7654;
while (true) {
let v7662 = rt_bytes(p_s);
let v7663 = (v7654<v7662);
if (v7663) {
let v7664 = module_fn_286(p_s, v7654);
v7663 = (!v7664); }
if (!(v7663)) break;
let v7666 = module_fn_281(p_s, v7654);
v7654 = v7666;
}
let v7667 = rt_cut(p_s, v7661, v7654);
module_fn_297(v7653, v7667);
}
}
return v7653;
}
function module_fn_301(p_s) {
let v7670 = rt_dictionary();
let v7671 = v7670;
let v7672 = 0n;
let v7673 = 0n;
while (true) {
let v7674 = rt_bytes(p_s);
if (!((v7673<v7674))) break;
let v7676 = rt_byteAt(p_s, v7673);
if ((v7676==10n)) {
let v7678 = v7673;
let v7679 = (v7673>v7672);
if (v7679) {
let v7680 = rt_sub(v7673, 1n);
let v7681 = rt_byteAt(p_s, v7680);
v7679 = (v7681==13n); }
if (v7679) {
let v7683 = rt_sub(v7678, 1n);
v7678 = v7683;
}
let v7684 = rt_cut(p_s, v7672, v7678);
module_fn_297(v7671, v7684);
let v7685 = rt_add(v7673, 1n);
v7672 = v7685;
}
let v7686 = rt_add(v7673, 1n);
v7673 = v7686;
}
if ((v7672<v7673)) {
let v7688 = rt_cut(p_s, v7672, v7673);
module_fn_297(v7671, v7688);
}
return v7671;
}
function module_fn_302(p_t, p_separator) {
let v7691 = rt_dictionary();
let v7692 = v7691;
let v7693 = 0n;
while (true) {
let v7694 = module_fn_296(p_t);
if (!((v7693<v7694))) break;
if ((v7693>0n)) {
rt_pushText(v7692, p_separator);
}
let v7697 = module_fn_298(p_t, v7693);
rt_pushText(v7692, v7697);
let v7698 = rt_add(v7693, 1n);
v7693 = v7698;
}
let v7699 = rt_finish(v7692);
return v7699;
}
function module_fn_303(p_s, p_target, p_replacement) {
let v7702 = module_fn_299(p_s, p_target);
let v7703 = module_fn_302(v7702, p_replacement);
let v7704 = v7703;
if (!rt_eq(p_target, "")) {
return v7704;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v7707 = rt_concat(p_replacement, v7704);
let v7708 = rt_concat(v7707, p_replacement);
return v7708;
}
function module_fn_304(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v7712 = module_fn_282(p_s);
let v7713 = rt_add(v7712, 1n);
return v7713;
}
let v7714 = module_fn_299(p_s, p_target);
let v7715 = module_fn_296(v7714);
let v7716 = rt_sub(v7715, 1n);
return v7716;
}
function module_fn_305(p_s, p_upperCase) {
let v7719 = rt_dictionary();
let v7720 = v7719;
let v7721 = 0n;
while (true) {
let v7722 = rt_bytes(p_s);
if (!((v7721<v7722))) break;
let v7724 = rt_byteAt(p_s, v7721);
let v7725 = v7724;
let v7726 = module_fn_281(p_s, v7721);
let v7727 = v7726;
let v7728 = p_upperCase;
if (v7728) {
v7728 = (v7725>=97n); }
let v7729 = v7728;
if (v7729) {
v7729 = (v7725<=122n); }
if (v7729) {
let v7731 = rt_sub(v7725, 32n);
let v7732 = rt_scalarText(v7731);
rt_pushText(v7720, v7732);
}
else {
let v7733 = (!p_upperCase);
if (v7733) {
v7733 = (v7725>=65n); }
let v7734 = v7733;
if (v7734) {
v7734 = (v7725<=90n); }
if (v7734) {
let v7736 = rt_add(v7725, 32n);
let v7737 = rt_scalarText(v7736);
rt_pushText(v7720, v7737);
}
else {
let v7739 = rt_cut(p_s, v7721, v7727);
rt_pushText(v7720, v7739);
}
}
v7721 = v7727;
}
let v7740 = rt_finish(v7720);
return v7740;
}
function module_fn_306(p_s) {
let v7743 = module_fn_305(p_s, true);
return v7743;
}
function module_fn_307(p_s) {
let v7746 = module_fn_305(p_s, false);
return v7746;
}
reset(); g_main();
