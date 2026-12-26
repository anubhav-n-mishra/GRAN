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
    if (process.arch!=="x64") return "";
    return process.platform==="win32"?"--windows-x64":process.platform==="linux"?"--linux-x64":"";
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
let v222 = module_fn_12(p_t);
if (v222) {
module_fn_51(p_t, p_op);
}
else {
module_fn_13(p_t, p_s);
}
}
function module_fn_15(p_t, p_op, p_name) {
let v227 = module_fn_12(p_t);
if ((!v227)) {
let v229 = rt_concat(p_op, p_name);
module_fn_13(p_t, v229);
return;
}
let v230 = "e9";
if (rt_eq(p_op, "je ")) {
v230 = "0f84";
}
if (rt_eq(p_op, "jne ")) {
v230 = "0f85";
}
if (rt_eq(p_op, "call ")) {
v230 = "e8";
}
module_fn_54(p_t, v230, p_name, true);
}
function module_fn_16(p_t, p_name, p_dest) {
let v236 = module_fn_12(p_t);
if ((!v236)) {
let v238 = g_cat("leaq ", p_name, "(%rip),");
let v239 = g_cat(v238, p_dest, "");
module_fn_13(p_t, v239);
return;
}
let v240 = "488d05";
if (rt_eq(p_dest, "%rdi")) {
v240 = "488d3d";
}
if (rt_eq(p_dest, "%rsi")) {
v240 = "488d35";
}
module_fn_54(p_t, v240, p_name, true);
}
function module_fn_17(p_t, p_id, p_quoted) {
let v245 = module_fn_12(p_t);
if (v245) {
module_fn_56(p_t, p_id, p_quoted);
return;
}
module_fn_13(p_t, ".pushsection .rodata");
module_fn_20(p_t, p_id);
let v247 = rt_concat(".asciz ", p_quoted);
module_fn_13(p_t, v247);
module_fn_13(p_t, ".popsection");
}
function module_fn_18(p_t, p_value, p_r, p_load) {
let v250 = module_fn_12(p_t);
if ((!v250)) {
if (p_load) {
let v253 = g_cat("movq ", p_value, ",");
let v254 = g_cat(v253, p_r, "");
module_fn_13(p_t, v254);
}
else {
let v256 = g_cat("movq ", p_r, ",");
let v257 = g_cat(v256, p_value, "");
module_fn_13(p_t, v257);
}
return;
}
let v258 = "48";
let v259 = "89";
if (p_load) {
v259 = "8b";
}
let v261 = "85";
if (rt_eq(p_r, "%rcx")) {
v261 = "8d";
}
if (rt_eq(p_r, "%rdx")) {
v261 = "95";
}
if (rt_eq(p_r, "%rdi")) {
v261 = "bd";
}
if (rt_eq(p_r, "%rsi")) {
v261 = "b5";
}
if (rt_eq(p_r, "%r8")) {
v258 = "4c";
}
if (rt_eq(p_r, "%r9")) {
v258 = "4c";
v261 = "8d";
}
let v268 = g_cat(v258, v259, v261);
let v269 = module_fn_50(p_value);
let v270 = rt_concat(v268, v269);
module_fn_51(p_t, v270);
}
function module_fn_19(p_t) {
let v273 = g_fresh(p_t);
let v274 = rt_concat(".L", v273);
return v274;
}
function module_fn_20(p_t, p_name) {
let v277 = module_fn_12(p_t);
if (v277) {
module_fn_53(p_t, p_name);
}
else {
let v280 = rt_concat(p_name, ":");
module_fn_13(p_t, v280);
}
}
function module_fn_21(p_t, p_k) {
let v283 = rt_eq(p_k, "Int");
if (!v283) {
v283 = rt_eq(p_k, "Bool"); }
let v284 = v283;
if (!v284) {
v284 = rt_eq(p_k, "UInt"); }
let v285 = v284;
if (!v285) {
v285 = rt_eq(p_k, "Byte"); }
let v286 = v285;
if (!v286) {
let v287 = g_key("enum", p_k);
let v288 = rt_lookup(p_t, v287);
v286 = !rt_eq(v288, ""); }
if (v286) {
return "i";
}
let v290 = g_isTask(p_k);
if (v290) {
return "f";
}
if (rt_eq(p_k, "Str")) {
return "s";
}
if (rt_eq(p_k, "Table")) {
return "t";
}
let v294 = rt_eq(p_k, "Ints");
if (!v294) {
let v295 = g_key("element", p_k);
let v296 = rt_hasKey(p_t, v295);
v294 = v296; }
if (v294) {
return "l";
}
let v298 = g_floating(p_k);
if (v298) {
return "i";
}
let v300 = rt_eq(p_k, "IntFn");
if (!v300) {
let v301 = g_key("payload", p_k);
let v302 = rt_hasKey(p_t, v301);
v300 = v302; }
let v303 = v300;
if (!v303) {
let v304 = g_key("optional", p_k);
let v305 = rt_hasKey(p_t, v304);
v303 = v305; }
if (v303) {
return "r";
}
let v307 = g_key("struct", p_k);
let v308 = rt_lookup(p_t, v307);
if (!rt_eq(v308, "")) {
return "r";
}
let v310 = rt_concat("x64 cannot store ", p_k);
g_error(p_t, v310);
return "";
}
function module_fn_22(p_t, p_k) {
let v313 = rt_lookup(p_t, "slots64");
let v314 = module_fn_21(p_t, p_k);
let v315 = rt_concat(v313, v314);
let v316 = v315;
let v317 = rt_bytes(v316);
if ((v317>4096n)) {
g_error(p_t, "x64 function needs too many slots");
}
rt_put(p_t, "slots64", v316);
let v319 = rt_bytes(v316);
let v320 = rt_mul(v319, 8n);
let v321 = rt_add(v320, 8n);
let v322 = rt_digits(v321);
let v323 = g_cat("-", v322, "(%rbp)");
return v323;
}
function module_fn_23(p_t, p_i) {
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
function module_fn_24(p_t, p_src, p_dest) {
module_fn_18(p_t, p_src, "%rax", true);
module_fn_18(p_t, p_dest, "%rax", false);
}
function module_fn_25(p_t, p_k) {
if (rt_eq(p_k, "Unit")) {
let v337 = g_Expr(p_k, "");
return v337;
}
let v338 = module_fn_22(p_t, p_k);
let v339 = v338;
module_fn_18(p_t, v339, "%rax", false);
let v340 = g_Expr(p_k, v339);
return v340;
}
function module_fn_26(p_t, p_k, p_value) {
if (rt_eq(p_k, "Str")) {
let v344 = module_fn_19(p_t);
let v345 = v344;
module_fn_17(p_t, v345, p_value);
module_fn_16(p_t, v345, "%rax");
}
else {
let v347 = p_value;
if (rt_eq(v347, "true")) {
v347 = "1";
}
if (rt_eq(v347, "false")) {
v347 = "0";
}
let v350 = module_fn_12(p_t);
if (v350) {
let v352 = module_fn_49(v347);
let v353 = rt_concat("48b8", v352);
module_fn_51(p_t, v353);
}
else {
let v355 = g_cat("movabsq $", v347, ",%rax");
module_fn_13(p_t, v355);
}
}
let v356 = module_fn_25(p_t, p_k);
return v356;
}
function module_fn_27(p_t, p_value, p_branch, p_target) {
let v359 = rt_concat("cmpq $0,", p_value);
module_fn_13(p_t, v359);
let v360 = module_fn_12(p_t);
if (v360) {
let v362 = module_fn_50(p_value);
let v363 = g_cat("4883bd", v362, "00");
module_fn_51(p_t, v363);
}
module_fn_15(p_t, p_branch, p_target);
}
function module_fn_28(p_t, p_name) {
let v366 = module_fn_19(p_t);
let v367 = v366;
rt_put(p_t, "slots64", "");
rt_put(p_t, "frame64", v367);
module_fn_13(p_t, ".text");
let v368 = g_key("symbol", p_name);
let v369 = rt_lookup(p_t, v368);
let v370 = v369;
if (rt_eq(p_name, "main")) {
module_fn_13(p_t, ".globl g_main");
}
module_fn_20(p_t, v370);
module_fn_29(p_t, v367);
}
function module_fn_29(p_t, p_id) {
module_fn_14(p_t, "pushq %rbp\nmovq %rsp,%rbp", "554889e5");
let v374 = module_fn_12(p_t);
if (v374) {
let v376 = rt_concat(p_id, "_size");
module_fn_54(p_t, "4881ec", v376, false);
}
let v377 = g_cat("subq $", p_id, "_size,%rsp");
module_fn_13(p_t, v377);
}
function module_fn_30(p_t, p_count) {
let v380 = rt_hasKey(p_t, "raw");
if (v380) {
return;
}
module_fn_14(p_t, "movq %rbp,%rdi", "4889ef");
let v382 = rt_lookup(p_t, "frame64");
let v383 = rt_concat(v382, "_map");
module_fn_16(p_t, v383, "%rsi");
let v384 = rt_digits(p_count);
let v385 = g_cat("movq $", v384, ",%rdx");
let v386 = module_fn_48(p_count, 4n);
let v387 = rt_concat("ba", v386);
module_fn_14(p_t, v385, v387);
let v388 = rt_lookup(p_t, "suspends");
if (!rt_eq(v388, "")) {
let v390 = module_fn_19(p_t);
let v391 = v390;
let v392 = module_fn_19(p_t);
let v393 = v392;
let v394 = rt_lookup(p_t, "return");
let v395 = v394;
let v396 = 105n;
if (!rt_eq(v395, "Unit")) {
let v398 = module_fn_21(p_t, v395);
let v399 = rt_byteAt(v398, 0n);
v396 = v399;
}
let v400 = module_fn_12(p_t);
if (v400) {
module_fn_54(p_t, "488d0d", v391, true);
}
else {
let v403 = g_cat("leaq ", v391, "(%rip),%rcx");
module_fn_13(p_t, v403);
}
let v404 = rt_digits(v396);
let v405 = g_cat("movq $", v404, ",%r8");
let v406 = module_fn_48(v396, 4n);
let v407 = rt_concat("41b8", v406);
module_fn_14(p_t, v405, v407);
module_fn_15(p_t, "call ", "gran_spawn");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_20(p_t, v391);
let v408 = rt_lookup(p_t, "frame64");
module_fn_29(p_t, v408);
module_fn_14(p_t, "movq %rbp,%rsi", "4889ee");
module_fn_15(p_t, "call ", "gran_resume");
module_fn_14(p_t, "testq %rax,%rax", "4885c0");
module_fn_15(p_t, "je ", v393);
module_fn_14(p_t, "jmp *%rax", "ffe0");
module_fn_20(p_t, v393);
return;
}
module_fn_15(p_t, "call ", "gran_enter");
module_fn_18(p_t, "-8(%rbp)", "%rax", false);
}
function module_fn_31(p_t, p_job, p_k) {
let v411 = module_fn_19(p_t);
let v412 = v411;
module_fn_18(p_t, p_job.m_code, "%rdi", true);
module_fn_16(p_t, v412, "%rsi");
module_fn_14(p_t, "movq %rbp,%rdx", "4889ea");
module_fn_15(p_t, "call ", "gran_pause");
module_fn_18(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_20(p_t, v412);
module_fn_15(p_t, "call ", "gran_answer");
let v413 = module_fn_25(p_t, p_k);
return v413;
}
function module_fn_32(p_t, p_value) {
let v416 = rt_hasKey(p_t, "raw");
if (v416) {
if (!rt_eq(p_value, "")) {
module_fn_18(p_t, p_value, "%rax", true);
}
module_fn_51(p_t, "c9c3");
return;
}
let v419 = rt_lookup(p_t, "suspends");
if (!rt_eq(v419, "")) {
if (!rt_eq(p_value, "")) {
module_fn_18(p_t, p_value, "%rdi", true);
}
else {
module_fn_14(p_t, "xorl %edi,%edi", "31ff");
}
module_fn_15(p_t, "call ", "gran_finishTask");
}
module_fn_18(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
if (!rt_eq(p_value, "")) {
module_fn_18(p_t, p_value, "%rax", true);
}
module_fn_14(p_t, "leave\nret", "c9c3");
}
function module_fn_33(p_t) {
let v426 = rt_lookup(p_t, "frame64");
let v427 = v426;
let v428 = rt_lookup(p_t, "slots64");
let v429 = v428;
let v430 = g_cat(".set ", v427, "_size,");
let v431 = rt_bytes(v429);
let v432 = rt_add(v431, 2n);
let v433 = rt_div(v432, 2n);
let v434 = rt_mul(v433, 16n);
let v435 = rt_digits(v434);
let v436 = g_cat(v430, v435, "");
module_fn_13(p_t, v436);
let v437 = module_fn_12(p_t);
if (v437) {
let v439 = rt_concat(v427, "_size");
let v440 = rt_bytes(v429);
let v441 = rt_add(v440, 2n);
let v442 = rt_div(v441, 2n);
let v443 = rt_mul(v442, 16n);
let v444 = rt_digits(v443);
module_fn_52(p_t, v439, v444);
}
let v445 = rt_hasKey(p_t, "raw");
if (v445) {
return;
}
let v447 = rt_concat(v427, "_map");
let v448 = g_cat("\"", v429, "\"");
module_fn_17(p_t, v447, v448);
}
function module_fn_34(p_t, p_values, p_record) {
let v451 = 0n;
let v452 = 0n;
let v453 = 0n;
while (true) {
let v454 = rt_bytes(p_values);
let v455 = (v451<=v454);
if (v455) {
v455 = !rt_eq(p_values, ""); }
if (!(v455)) break;
let v457 = rt_bytes(p_values);
let v458 = (v451==v457);
if (!v458) {
let v459 = rt_byteAt(p_values, v451);
v458 = (v459==44n); }
if (v458) {
let v461 = rt_cut(p_values, v452, v451);
let v462 = v461;
if (p_record) {
module_fn_18(p_t, v462, "%rcx", true);
let v464 = module_fn_12(p_t);
if (v464) {
let v466 = rt_mul(v453, 8n);
let v467 = rt_add(8n, v466);
let v468 = module_fn_48(v467, 4n);
let v469 = rt_concat("488988", v468);
module_fn_51(p_t, v469);
}
let v470 = rt_mul(v453, 8n);
let v471 = rt_add(8n, v470);
let v472 = rt_digits(v471);
let v473 = g_cat("movq %rcx,", v472, "(%rax)");
module_fn_13(p_t, v473);
}
else {
let v475 = module_fn_23(p_t, v453);
module_fn_18(p_t, v462, v475, true);
}
let v476 = rt_add(v453, 1n);
v453 = v476;
let v477 = rt_add(v451, 1n);
v451 = v477;
let v478 = rt_add(v451, 1n);
v452 = v478;
}
let v479 = rt_add(v451, 1n);
v451 = v479;
}
}
function module_fn_35(p_t, p_k, p_symbol, p_values) {
module_fn_34(p_t, p_values, false);
module_fn_15(p_t, "call ", p_symbol);
let v482 = rt_eq(p_k, "Bool");
if (!v482) {
v482 = rt_eq(p_k, "Byte"); }
if (v482) {
module_fn_14(p_t, "movzbq %al,%rax", "480fb6c0");
}
let v484 = module_fn_25(p_t, p_k);
return v484;
}
function module_fn_36(p_t, p_name, p_values) {
let v487 = g_key("params", p_name);
let v488 = rt_lookup(p_t, v487);
let v489 = v488;
let v490 = "";
let v491 = 0n;
let v492 = 0n;
while (true) {
let v493 = rt_bytes(v489);
if (!((v492<v493))) break;
let v495 = rt_byteAt(v489, v492);
if ((v495==58n)) {
let v497 = rt_cut(v489, v491, v492);
let v498 = module_fn_21(p_t, v497);
let v499 = rt_concat(v490, v498);
v490 = v499;
let v500 = rt_add(v492, 1n);
v491 = v500;
}
let v501 = rt_add(v492, 1n);
v492 = v501;
}
let v502 = module_fn_19(p_t);
let v503 = v502;
let v504 = g_cat("\"", v490, "\"");
module_fn_17(p_t, v503, v504);
module_fn_16(p_t, v503, "%rdi");
module_fn_15(p_t, "call ", "gran_record");
module_fn_34(p_t, p_values, true);
let v505 = module_fn_25(p_t, p_name);
return v505;
}
function module_fn_37(p_t, p_v, p_id, p_k) {
module_fn_18(p_t, p_v.m_code, "%rax", true);
let v508 = module_fn_12(p_t);
if (v508) {
let v510 = rt_concat("disp:", p_id);
let v511 = rt_lookup(p_t, v510);
let v512 = rt_number(v511);
let v513 = module_fn_48(v512, 4n);
let v514 = rt_concat("488b80", v513);
module_fn_51(p_t, v514);
}
let v515 = rt_concat("disp:", p_id);
let v516 = rt_lookup(p_t, v515);
let v517 = g_cat("movq ", v516, "(%rax),%rax");
module_fn_13(p_t, v517);
let v518 = module_fn_25(p_t, p_k);
return v518;
}
function module_fn_38(p_t, p_op, p_a, p_b) {
let v521 = "e";
if (rt_eq(p_a.m_kind, "Str")) {
let v523 = g_cat(p_a.m_code, ", ", p_b.m_code);
module_fn_34(p_t, v523, false);
module_fn_15(p_t, "call ", "gran_eq");
module_fn_14(p_t, "testb %al,%al", "84c0");
v521 = "ne";
if (rt_eq(p_op, "!=")) {
v521 = "e";
}
}
else {
let v526 = rt_eq(p_a.m_kind, "Int");
module_fn_18(p_t, p_a.m_code, "%rax", true);
let v527 = module_fn_12(p_t);
if (v527) {
let v529 = module_fn_50(p_b.m_code);
let v530 = rt_concat("483b85", v529);
module_fn_51(p_t, v530);
}
let v531 = g_cat("cmpq ", p_b.m_code, ",%rax");
module_fn_13(p_t, v531);
if (rt_eq(p_op, "!=")) {
v521 = "ne";
}
if (rt_eq(p_op, "<")) {
v521 = "b";
if (v526) {
v521 = "l";
}
}
if (rt_eq(p_op, "<=")) {
v521 = "be";
if (v526) {
v521 = "le";
}
}
if (rt_eq(p_op, ">")) {
v521 = "a";
if (v526) {
v521 = "g";
}
}
if (rt_eq(p_op, ">=")) {
v521 = "ae";
if (v526) {
v521 = "ge";
}
}
}
let v541 = module_fn_12(p_t);
if (v541) {
let v543 = "94";
if (rt_eq(v521, "ne")) {
v543 = "95";
}
if (rt_eq(v521, "b")) {
v543 = "92";
}
if (rt_eq(v521, "be")) {
v543 = "96";
}
if (rt_eq(v521, "a")) {
v543 = "97";
}
if (rt_eq(v521, "ae")) {
v543 = "93";
}
if (rt_eq(v521, "l")) {
v543 = "9c";
}
if (rt_eq(v521, "le")) {
v543 = "9e";
}
if (rt_eq(v521, "g")) {
v543 = "9f";
}
if (rt_eq(v521, "ge")) {
v543 = "9d";
}
let v553 = g_cat("0f", v543, "c0480fb6c0");
module_fn_51(p_t, v553);
}
let v554 = g_cat("set", v521, " %al\nmovzbq %al,%rax");
module_fn_13(p_t, v554);
let v555 = module_fn_25(p_t, "Bool");
return v555;
}
function module_fn_39(p_t, p_items, p_k, p_element) {
let v558 = module_fn_21(p_t, p_element);
let v559 = rt_byteAt(v558, 0n);
let v560 = rt_digits(v559);
let v561 = module_fn_26(p_t, "Int", v560);
let v562 = v561;
let v563 = module_fn_35(p_t, p_k, "gran_empty", v562.m_code);
let v564 = v563;
let v565 = 0n;
let v566 = 0n;
while (true) {
let v567 = rt_bytes(p_items);
let v568 = (v566<=v567);
if (v568) {
v568 = !rt_eq(p_items, ""); }
if (!(v568)) break;
let v570 = rt_bytes(p_items);
let v571 = (v566==v570);
if (!v571) {
let v572 = rt_byteAt(p_items, v566);
v571 = (v572==44n); }
if (v571) {
let v574 = rt_cut(p_items, v565, v566);
let v575 = g_cat(v564.m_code, ", ", v574);
let v576 = module_fn_35(p_t, p_k, "gran_append", v575);
v564 = v576;
let v577 = rt_add(v566, 1n);
v566 = v577;
let v578 = rt_add(v566, 1n);
v565 = v578;
}
let v579 = rt_add(v566, 1n);
v566 = v579;
}
return v564;
}
function module_fn_40(p_t, p_k, p_inner, p_v, p_ok) {
let v582 = module_fn_21(p_t, p_inner);
let v583 = rt_byteAt(v582, 0n);
let v584 = rt_digits(v583);
let v585 = module_fn_26(p_t, "Int", v584);
let v586 = v585;
let v587 = "0";
if (p_ok) {
v587 = "1";
}
let v589 = module_fn_26(p_t, "Bool", v587);
let v590 = v589;
let v591 = g_cat(v586.m_code, ", ", v590.m_code);
let v592 = g_cat(p_v, ", ", v591);
let v593 = module_fn_35(p_t, p_k, "gran_wrap", v592);
return v593;
}
function module_fn_41(p_t, p_value, p_present, p_skip) {
let v596 = module_fn_35(p_t, "Bool", "gran_present", p_value.m_code);
let v597 = v596;
let v598 = "jne ";
if (p_present) {
v598 = "je ";
}
module_fn_27(p_t, v597.m_code, v598, p_skip);
}
function module_fn_42(p_t, p_op, p_a, p_b) {
let v602 = g_cat("\"", p_op, "\"");
let v603 = module_fn_26(p_t, "Str", v602);
let v604 = v603;
let v605 = "0";
if (rt_eq(p_a.m_kind, "F32")) {
v605 = "1";
}
let v607 = module_fn_26(p_t, "Bool", v605);
let v608 = v607;
let v609 = p_a.m_kind;
let v610 = g_precedence(p_op);
if ((v610<=4n)) {
v609 = "Bool";
}
let v612 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v613 = g_cat(v604.m_code, ", ", v608.m_code);
let v614 = g_cat(v612, ", ", v613);
let v615 = v614;
let v616 = module_fn_35(p_t, v609, "gran_floatOp", v615);
return v616;
}
function module_fn_43(p_t, p_scope) {
rt_put(p_t, "captures", "");
rt_put(p_t, "captureCount", "0");
let v619 = rt_lookup(p_t, "frame64");
rt_put(p_t, "outerFrame", v619);
let v620 = rt_lookup(p_t, "slots64");
rt_put(p_t, "outerSlots", v620);
let v621 = rt_concat(".Lclosure", p_scope);
let v622 = v621;
let v623 = g_key("symbol", v622);
rt_put(p_t, v623, v622);
let v624 = rt_concat(v622, "_end");
module_fn_15(p_t, "jmp ", v624);
module_fn_28(p_t, v622);
let v625 = module_fn_22(p_t, "Int");
let v626 = v625;
let v627 = module_fn_22(p_t, "Ints");
let v628 = v627;
module_fn_18(p_t, v626, "%rdi", false);
module_fn_18(p_t, v628, "%rsi", false);
}
function module_fn_44(p_t, p_scope, p_result, p_captures) {
module_fn_18(p_t, p_result, "%rax", true);
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_33(p_t);
let v631 = rt_lookup(p_t, "outerFrame");
rt_put(p_t, "frame64", v631);
let v632 = rt_lookup(p_t, "outerSlots");
rt_put(p_t, "slots64", v632);
let v633 = rt_concat(".Lclosure", p_scope);
let v634 = v633;
let v635 = rt_concat(v634, "_end");
module_fn_20(p_t, v635);
let v636 = module_fn_39(p_t, p_captures, "Ints", "Int");
let v637 = v636;
module_fn_16(p_t, v634, "%rax");
let v638 = module_fn_25(p_t, "Int");
let v639 = v638;
let v640 = g_cat(v639.m_code, ", ", v637.m_code);
let v641 = module_fn_35(p_t, "IntFn", "gran_closure", v640);
return v641;
}
function module_fn_45(p_t, p_raw) {
let v644 = module_fn_26(p_t, "Str", "\"\"");
let v645 = v644;
let v646 = 1n;
let v647 = 1n;
while (true) {
let v648 = rt_bytes(p_raw);
if (!((v646<v648))) break;
let v650 = rt_byteAt(p_raw, v646);
let v651 = (v650==123n);
if (!v651) {
let v652 = rt_bytes(p_raw);
let v653 = rt_sub(v652, 1n);
v651 = (v646==v653); }
if (v651) {
let v655 = rt_cut(p_raw, v647, v646);
let v656 = g_cat("\"", v655, "\"");
let v657 = module_fn_26(p_t, "Str", v656);
let v658 = v657;
let v659 = g_cat(v645.m_code, ", ", v658.m_code);
let v660 = module_fn_35(p_t, "Str", "gran_concat", v659);
v645 = v660;
let v661 = rt_bytes(p_raw);
let v662 = rt_sub(v661, 1n);
if ((v646==v662)) {
return v645;
}
let v664 = rt_add(v646, 1n);
v646 = v664;
v647 = v646;
while (true) {
let v665 = rt_bytes(p_raw);
let v666 = rt_sub(v665, 1n);
let v667 = (v646<v666);
if (v667) {
let v668 = rt_byteAt(p_raw, v646);
v667 = (v668!=125n); }
if (!(v667)) break;
let v670 = rt_add(v646, 1n);
v646 = v670;
}
let v671 = rt_bytes(p_raw);
let v672 = rt_sub(v671, 1n);
if ((v646==v672)) {
g_error(p_t, "unclosed interpolation");
}
let v674 = rt_cut(p_raw, v647, v646);
let v675 = rt_lookup(p_t, "pos");
let v676 = g_variable(p_t, v674, v675);
let v677 = v676;
if (rt_eq(v677.m_kind, "Int")) {
let v679 = module_fn_35(p_t, "Str", "gran_digits", v677.m_code);
v677 = v679;
}
else {
if (rt_eq(v677.m_kind, "Bool")) {
let v681 = module_fn_35(p_t, "Str", "gran_boolText", v677.m_code);
v677 = v681;
}
else {
g_same(p_t, "Str", v677.m_kind);
}
}
let v683 = g_cat(v645.m_code, ", ", v677.m_code);
let v684 = module_fn_35(p_t, "Str", "gran_concat", v683);
v645 = v684;
let v685 = rt_add(v646, 1n);
v647 = v685;
}
let v686 = rt_add(v646, 1n);
v646 = v686;
}
return v645;
}
function module_fn_46(p_s, p_start, p_ch) {
let v689 = p_start;
while (true) {
let v690 = rt_bytes(p_s);
let v691 = (v689<v690);
if (v691) {
let v692 = rt_byteAt(p_s, v689);
v691 = (v692!=p_ch); }
if (!(v691)) break;
let v694 = rt_add(v689, 1n);
v689 = v694;
}
let v695 = rt_bytes(p_s);
if ((v689==v695)) {
rt_fail("invalid x64 runtime descriptor");
}
return v689;
}
function module_fn_47(p_n) {
let v699 = "0123456789abcdef";
let v700 = rt_div(p_n, 16n);
let v701 = v700;
let v702 = rt_rem(p_n, 16n);
let v703 = v702;
let v704 = rt_add(v701, 1n);
let v705 = rt_cut(v699, v701, v704);
let v706 = rt_add(v703, 1n);
let v707 = rt_cut(v699, v703, v706);
let v708 = rt_concat(v705, v707);
return v708;
}
function module_fn_48(p_value, p_width) {
let v711 = 0n;
let v712 = "";
let v713 = p_value;
while (true) {
if (!((v711<p_width))) break;
let v715 = rt_rem(v713, 256n);
let v716 = rt_add(v715, 256n);
let v717 = rt_rem(v716, 256n);
let v718 = v717;
let v719 = module_fn_47(v718);
let v720 = rt_concat(v712, v719);
v712 = v720;
let v721 = rt_sub(v713, v718);
let v722 = rt_div(v721, 256n);
v713 = v722;
let v723 = rt_add(v711, 1n);
v711 = v723;
}
return v712;
}
function module_fn_49(p_s) {
let v726 = 0n;
let v727 = 0n;
let v728 = 0n;
while (true) {
let v729 = rt_bytes(p_s);
if (!((v728<v729))) break;
let v731 = rt_mul(v727, 10n);
let v732 = rt_byteAt(p_s, v728);
let v733 = rt_add(v731, v732);
let v734 = rt_sub(v733, 48n);
let v735 = v734;
let v736 = rt_mul(v726, 10n);
let v737 = rt_div(v735, 4294967296n);
let v738 = rt_add(v736, v737);
v726 = v738;
let v739 = rt_rem(v735, 4294967296n);
v727 = v739;
let v740 = rt_add(v728, 1n);
v728 = v740;
}
let v741 = module_fn_48(v727, 4n);
let v742 = module_fn_48(v726, 4n);
let v743 = rt_concat(v741, v742);
return v743;
}
function module_fn_50(p_slot) {
let v746 = rt_bytes(p_slot);
let v747 = rt_sub(v746, 6n);
let v748 = rt_cut(p_slot, 0n, v747);
let v749 = rt_number(v748);
let v750 = module_fn_48(v749, 4n);
return v750;
}
function module_fn_51(p_t, p_hex) {
let v753 = rt_lookup(p_t, "chunk");
let v754 = rt_concat(v753, p_hex);
let v755 = v754;
rt_put(p_t, "chunk", v755);
let v756 = rt_lookup(p_t, "pc64");
let v757 = rt_number(v756);
let v758 = rt_bytes(p_hex);
let v759 = rt_div(v758, 2n);
let v760 = rt_add(v757, v759);
let v761 = rt_digits(v760);
rt_put(p_t, "pc64", v761);
}
function module_fn_52(p_t, p_name, p_value) {
let v764 = g_key("address", p_name);
let v765 = v764;
let v766 = rt_hasKey(p_t, v765);
if (v766) {
let v768 = rt_concat("duplicate x64 symbol ", p_name);
rt_fail(v768);
}
rt_put(p_t, v765, p_value);
}
function module_fn_53(p_t, p_name) {
let v771 = rt_lookup(p_t, "pc64");
module_fn_52(p_t, p_name, v771);
}
function module_fn_54(p_t, p_opcode, p_symbol, p_relative) {
module_fn_51(p_t, p_opcode);
let v774 = rt_lookup(p_t, "fixups");
let v775 = v774;
let v776 = rt_lookup(p_t, "pc64");
let v777 = rt_number(v776);
let v778 = rt_add(v777, 4n);
let v779 = v778;
let v780 = g_key("chunk", v775);
let v781 = rt_lookup(p_t, "chunk");
rt_put(p_t, v780, v781);
rt_put(p_t, "chunk", "");
let v782 = g_key("symbol64", v775);
rt_put(p_t, v782, p_symbol);
let v783 = 0n;
if (p_relative) {
v783 = v779;
}
let v785 = g_key("base64", v775);
let v786 = rt_digits(v783);
rt_put(p_t, v785, v786);
let v787 = rt_digits(v779);
rt_put(p_t, "pc64", v787);
let v788 = rt_number(v775);
let v789 = rt_add(v788, 1n);
let v790 = rt_digits(v789);
rt_put(p_t, "fixups", v790);
}
function module_fn_55(p_t) {
rt_put(p_t, "pc64", "0");
rt_put(p_t, "fixups", "0");
let v793 = rt_hasKey(p_t, "freestanding");
if (v793) {
module_fn_54(p_t, "e9", "bareEntry", true);
}
else {
module_fn_54(p_t, "e9", "g_main", true);
}
}
function module_fn_56(p_t, p_name, p_quoted) {
let v798 = rt_dictionary();
let v799 = v798;
let v800 = 1n;
while (true) {
let v801 = rt_bytes(p_quoted);
let v802 = rt_sub(v801, 1n);
if (!((v800<v802))) break;
let v804 = rt_byteAt(p_quoted, v800);
let v805 = v804;
if ((v805==92n)) {
let v807 = rt_add(v800, 1n);
v800 = v807;
let v808 = rt_byteAt(p_quoted, v800);
v805 = v808;
if ((v805==110n)) {
v805 = 10n;
}
else {
if ((v805==114n)) {
v805 = 13n;
}
else {
if ((v805==116n)) {
v805 = 9n;
}
}
}
}
let v812 = module_fn_47(v805);
rt_pushText(v799, v812);
let v813 = rt_add(v800, 1n);
v800 = v813;
}
let v814 = rt_finish(v799);
let v815 = rt_concat(v814, "00");
let v816 = v815;
let v817 = rt_bytes(v816);
let v818 = rt_div(v817, 2n);
let v819 = module_fn_48(v818, 4n);
let v820 = rt_concat("e9", v819);
module_fn_51(p_t, v820);
module_fn_53(p_t, p_name);
module_fn_51(p_t, v816);
}
function module_fn_57(p_t) {
let v823 = rt_lookup(p_t, "imageOS");
let v824 = rt_eq(v823, "--windows-x64");
let v825 = "target/portable/linux-x64.grt";
let v826 = "GRAN-x64-v1";
if (v824) {
v825 = "target/portable/windows-x64.grt";
v826 = "GRAN-pe-v1";
}
let v828 = rt_resource(v825);
let v829 = v828;
let v830 = module_fn_46(v829, 0n, 10n);
let v831 = v830;
let v832 = rt_cut(v829, 0n, v831);
if (!rt_eq(v832, v826)) {
rt_fail("incompatible x64 runtime");
}
let v834 = rt_add(v831, 1n);
v831 = v834;
while (true) {
let v835 = rt_byteAt(v829, v831);
if (!((v835!=10n))) break;
let v837 = module_fn_46(v829, v831, 32n);
let v838 = v837;
let v839 = rt_add(v838, 1n);
let v840 = module_fn_46(v829, v839, 10n);
let v841 = v840;
let v842 = rt_cut(v829, v831, v838);
let v843 = rt_add(v838, 1n);
let v844 = rt_cut(v829, v843, v841);
module_fn_52(p_t, v842, v844);
let v845 = rt_add(v841, 1n);
v831 = v845;
}
let v846 = rt_dictionary();
let v847 = v846;
let v848 = rt_lookup(p_t, "pc64");
let v849 = rt_number(v848);
let v850 = v849;
if ((v850>1073741824n)) {
rt_fail("x64 program exceeds 1 GiB");
}
let v852 = rt_add(v831, 1n);
let v853 = module_fn_46(v829, v852, 10n);
let v854 = v853;
if (v824) {
let v856 = rt_add(v831, 1n);
let v857 = rt_cut(v829, v856, v854);
let v858 = rt_number(v857);
let v859 = v858;
v831 = v854;
let v860 = rt_add(v831, 1n);
let v861 = module_fn_46(v829, v860, 10n);
v854 = v861;
let v862 = rt_add(v831, 1n);
let v863 = rt_cut(v829, v862, v854);
let v864 = rt_number(v863);
let v865 = v864;
let v866 = rt_add(v850, 511n);
let v867 = rt_div(v866, 512n);
let v868 = rt_mul(v867, 512n);
let v869 = v868;
let v870 = rt_add(v850, 4095n);
let v871 = rt_div(v870, 4096n);
let v872 = rt_mul(v871, 4096n);
let v873 = rt_add(v859, v872);
let v874 = v873;
let v875 = rt_add(v865, v869);
let v876 = [v875, v874, v850, v869];
let v877 = v876;
let v878 = 0n;
let v879 = rt_add(v854, 1n);
let v880 = v879;
while (true) {
if (!((v878<5n))) break;
let v882 = module_fn_46(v829, v880, 10n);
let v883 = v882;
let v884 = rt_cut(v829, v880, v883);
rt_pushText(v847, v884);
if ((v878<4n)) {
let v886 = rt_index(v877, v878);
let v887 = module_fn_48(v886, 4n);
rt_pushText(v847, v887);
}
let v888 = rt_add(v883, 1n);
v880 = v888;
let v889 = rt_add(v878, 1n);
v878 = v889;
}
}
else {
let v891 = rt_add(v854, 1n);
let v892 = module_fn_46(v829, v891, 10n);
let v893 = v892;
let v894 = module_fn_48(v850, 8n);
let v895 = v894;
let v896 = rt_add(v831, 1n);
let v897 = rt_cut(v829, v896, v854);
rt_pushText(v847, v897);
let v898 = rt_concat(v895, v895);
rt_pushText(v847, v898);
let v899 = rt_add(v854, 1n);
let v900 = rt_cut(v829, v899, v893);
rt_pushText(v847, v900);
}
module_fn_58(p_t, p_t, v847);
if (v824) {
let v902 = rt_rem(v850, 512n);
let v903 = rt_sub(512n, v902);
let v904 = rt_rem(v903, 512n);
let v905 = module_fn_48(0n, v904);
rt_pushText(v847, v905);
}
let v906 = rt_finish(v847);
return v906;
}
function module_fn_58(p_t, p_runtime, p_out) {
let v909 = 0n;
while (true) {
let v910 = rt_lookup(p_t, "fixups");
let v911 = rt_number(v910);
if (!((v909<v911))) break;
let v913 = rt_digits(v909);
let v914 = v913;
let v915 = g_key("symbol64", v914);
let v916 = rt_lookup(p_t, v915);
let v917 = v916;
let v918 = g_key("address", v917);
let v919 = rt_lookup(p_t, v918);
let v920 = v919;
let v921 = rt_eq(v920, "");
if (v921) {
let v922 = rt_hasKey(p_t, "freestanding");
v921 = v922; }
if (v921) {
let v924 = g_key("address", v917);
let v925 = rt_lookup(p_runtime, v924);
v920 = v925;
if (rt_eq(v920, "")) {
let v927 = rt_concat("unsupported freestanding runtime operation ", v917);
rt_fail(v927);
}
}
if (rt_eq(v920, "")) {
let v929 = rt_concat("missing x64 symbol ", v917);
rt_fail(v929);
}
let v930 = rt_number(v920);
let v931 = g_key("base64", v914);
let v932 = rt_lookup(p_t, v931);
let v933 = rt_number(v932);
let v934 = rt_sub(v930, v933);
let v935 = v934;
let v936 = (v935>2147483647n);
if (!v936) {
let v937 = rt_sub(0n, 2147483648n);
v936 = (v935<v937); }
if (v936) {
rt_fail("x64 displacement out of range");
}
let v939 = g_key("chunk", v914);
let v940 = rt_lookup(p_t, v939);
rt_pushText(p_out, v940);
let v941 = module_fn_48(v935, 4n);
rt_pushText(p_out, v941);
let v942 = rt_add(v909, 1n);
v909 = v942;
}
let v943 = rt_lookup(p_t, "chunk");
rt_pushText(p_out, v943);
}
function module_fn_59(p_message) {
if (!rt_eq(p_message, "")) {
rt_fail(p_message);
}
}
function module_fn_60(p_dir, p_file) {
let v949 = g_cat(p_dir, "/", p_file);
return v949;
}
function module_fn_61(p_dir) {
let v952 = rt_dictionary();
let v953 = v952;
let v954 = rt_hostEntries(v953, p_dir);
module_fn_59(v954);
return v953;
}
function module_fn_62(p_path) {
let v957 = rt_bytes(p_path);
let v958 = v957;
while (true) {
let v959 = (v958>0n);
if (v959) {
let v960 = rt_sub(v958, 1n);
let v961 = rt_byteAt(p_path, v960);
v959 = (v961!=47n); }
let v962 = v959;
if (v962) {
let v963 = rt_sub(v958, 1n);
let v964 = rt_byteAt(p_path, v963);
v962 = (v964!=92n); }
if (!(v962)) break;
let v966 = rt_sub(v958, 1n);
v958 = v966;
}
let v967 = rt_bytes(p_path);
let v968 = rt_cut(p_path, v958, v967);
return v968;
}
function module_fn_63(p_path) {
let v971 = rt_bytes(p_path);
let v972 = (v971>=5n);
if (v972) {
let v973 = rt_bytes(p_path);
let v974 = rt_sub(v973, 5n);
let v975 = rt_bytes(p_path);
let v976 = rt_cut(p_path, v974, v975);
v972 = rt_eq(v976, ".gran"); }
let v977 = v972;
if (v977) {
let v978 = rt_hostKind(p_path);
v977 = rt_eq(v978, "file"); }
return v977;
}
function module_fn_64(p_name) {
let v981 = rt_byteAt(p_name, 0n);
let v982 = g_letter(v981);
if ((!v982)) {
return false;
}
let v984 = 1n;
while (true) {
let v985 = rt_bytes(p_name);
if (!((v984<v985))) break;
let v987 = rt_byteAt(p_name, v984);
let v988 = g_letter(v987);
let v989 = (!v988);
if (v989) {
let v990 = rt_byteAt(p_name, v984);
let v991 = g_digit(v990);
v989 = (!v991); }
if (v989) {
return false;
}
let v993 = rt_add(v984, 1n);
v984 = v993;
}
return true;
}
function module_fn_65(p_path) {
let v996 = rt_hostKind(p_path);
if (rt_eq(v996, "")) {
let v998 = rt_hostMkdir(p_path);
module_fn_59(v998);
}
let v999 = rt_hostKind(p_path);
if (!rt_eq(v999, "dir")) {
let v1001 = rt_concat("expected real directory ", p_path);
rt_fail(v1001);
}
}
function module_fn_66(p_dir) {
let v1004 = 0n;
while (true) {
let v1005 = rt_bytes(p_dir);
if (!((v1004<v1005))) break;
let v1007 = rt_byteAt(p_dir, v1004);
let v1008 = v1007;
let v1009 = (v1004>0n);
if (v1009) {
let v1010 = (v1008==47n);
if (!v1010) {
let v1011 = (v1008==92n);
if (v1011) {
let v1012 = rt_machineTarget();
v1011 = rt_eq(v1012, "--windows-x64"); }
v1010 = v1011; }
v1009 = v1010; }
let v1013 = v1009;
if (v1013) {
let v1014 = rt_sub(v1004, 1n);
let v1015 = rt_byteAt(p_dir, v1014);
v1013 = (v1015!=58n); }
if (v1013) {
let v1017 = rt_cut(p_dir, 0n, v1004);
let v1018 = v1017;
let v1019 = rt_hostKind(v1018);
if (rt_eq(v1019, "")) {
module_fn_65(v1018);
}
}
let v1021 = rt_add(v1004, 1n);
v1004 = v1021;
}
module_fn_65(p_dir);
let v1022 = module_fn_61(p_dir);
let v1023 = rt_lookup(v1022, "length");
if (!rt_eq(v1023, "0")) {
rt_fail("init needs an empty directory");
}
let v1025 = rt_hostReal(p_dir);
let v1026 = module_fn_62(v1025);
let v1027 = v1026;
let v1028 = "pkg_";
let v1029 = 0n;
while (true) {
let v1030 = rt_bytes(v1027);
if (!((v1029<v1030))) break;
let v1032 = rt_byteAt(v1027, v1029);
let v1033 = v1032;
let v1034 = g_letter(v1033);
let v1035 = v1034;
if (!v1035) {
let v1036 = g_digit(v1033);
v1035 = v1036; }
if (v1035) {
let v1038 = rt_add(v1029, 1n);
let v1039 = rt_cut(v1027, v1029, v1038);
let v1040 = rt_concat(v1028, v1039);
v1028 = v1040;
}
else {
let v1042 = rt_concat(v1028, "_");
v1028 = v1042;
}
let v1043 = rt_add(v1029, 1n);
v1029 = v1043;
}
let v1044 = module_fn_60(p_dir, "tests");
module_fn_65(v1044);
let v1045 = module_fn_60(p_dir, "gran.json");
let v1046 = g_cat("{\n  \"name\": \"", v1028, "\",\n  \"dependencies\": {}\n}\n");
rt_saveText(v1045, v1046);
let v1047 = module_fn_60(p_dir, "main.gran");
rt_saveText(v1047, "mod math;\nfn main() { print(math::double(21)); }\n");
let v1048 = module_fn_60(p_dir, "math.gran");
rt_saveText(v1048, "fn double(n: Int) -> Int { return n*2; }\n");
let v1049 = module_fn_60(p_dir, "tests/math.gran");
rt_saveText(v1049, "mod math;\nfn main() { if math::double(21) != 42 { fail(\"double\"); } }\n");
}
function module_fn_67(p_doc, p_id, p_name) {
let v1052 = module_fn_204(p_doc, p_id, p_name);
let v1053 = v1052;
let v1054 = module_fn_199(p_doc, v1053);
if (!rt_eq(v1054, "string")) {
let v1056 = rt_concat("expected string field ", p_name);
rt_fail(v1056);
}
let v1057 = module_fn_200(p_doc, v1053);
return v1057;
}
function module_fn_68(p_version, p_url, p_hash) {
let v1060 = module_fn_237(p_version, ".");
let v1061 = v1060;
let v1062 = module_fn_234(v1061);
let v1063 = (v1062!=3n);
if (!v1063) {
let v1064 = rt_bytes(p_hash);
v1063 = (v1064!=64n); }
if (v1063) {
return false;
}
let v1066 = 0n;
while (true) {
if (!((v1066<3n))) break;
let v1068 = module_fn_236(v1061, v1066);
let v1069 = v1068;
let v1070 = rt_eq(v1069, "");
if (!v1070) {
let v1071 = rt_bytes(v1069);
let v1072 = (v1071>1n);
if (v1072) {
let v1073 = rt_byteAt(v1069, 0n);
v1072 = (v1073==48n); }
v1070 = v1072; }
if (v1070) {
return false;
}
let v1075 = 0n;
while (true) {
let v1076 = rt_bytes(v1069);
if (!((v1075<v1076))) break;
let v1078 = rt_byteAt(v1069, v1075);
let v1079 = g_digit(v1078);
if ((!v1079)) {
return false;
}
let v1081 = rt_add(v1075, 1n);
v1075 = v1081;
}
let v1082 = rt_add(v1066, 1n);
v1066 = v1082;
}
v1066 = 0n;
while (true) {
if (!((v1066<64n))) break;
let v1084 = rt_byteAt(p_hash, v1066);
let v1085 = v1084;
let v1086 = g_digit(v1085);
let v1087 = (!v1086);
if (v1087) {
let v1088 = (v1085<97n);
if (!v1088) {
v1088 = (v1085>102n); }
v1087 = v1088; }
if (v1087) {
return false;
}
let v1090 = rt_add(v1066, 1n);
v1066 = v1090;
}
let v1091 = module_fn_230(p_url, 0n, "https://");
let v1092 = (!v1091);
if (!v1092) {
let v1093 = rt_bytes(p_url);
v1092 = (v1093<=8n); }
let v1094 = v1092;
if (!v1094) {
let v1095 = rt_byteAt(p_url, 8n);
v1094 = (v1095==47n); }
if (v1094) {
return false;
}
v1066 = 8n;
while (true) {
let v1097 = rt_bytes(p_url);
if (!((v1066<v1097))) break;
let v1099 = rt_byteAt(p_url, v1066);
let v1100 = v1099;
let v1101 = (v1100<=32n);
if (!v1101) {
v1101 = (v1100==127n); }
let v1102 = v1101;
if (!v1102) {
v1102 = (v1100==92n); }
let v1103 = v1102;
if (!v1103) {
v1103 = (v1100==34n); }
let v1104 = v1103;
if (!v1104) {
v1104 = (v1100==35n); }
let v1105 = v1104;
if (!v1105) {
v1105 = (v1100==63n); }
let v1106 = v1105;
if (!v1106) {
v1106 = (v1100==64n); }
if (v1106) {
return false;
}
let v1108 = rt_add(v1066, 1n);
v1066 = v1108;
}
return true;
}
function module_fn_69(p_g, p_name, p_identity, p_hash) {
let v1111 = rt_lookup(p_g, "length");
let v1112 = v1111;
rt_put(p_g, v1112, p_name);
let v1113 = rt_number(v1112);
let v1114 = rt_add(v1113, 1n);
let v1115 = rt_digits(v1114);
rt_put(p_g, "length", v1115);
let v1116 = g_key("id", p_name);
rt_put(p_g, v1116, p_identity);
let v1117 = g_key("hash", p_name);
rt_put(p_g, v1117, p_hash);
}
function module_fn_70(p_g, p_doc, p_id, p_name) {
let v1120 = module_fn_199(p_doc, p_id);
let v1121 = !rt_eq(v1120, "object");
if (!v1121) {
let v1122 = module_fn_201(p_doc, p_id);
v1121 = (v1122!=3n); }
if (v1121) {
let v1124 = rt_concat("expected pinned dependency ", p_name);
rt_fail(v1124);
}
let v1125 = module_fn_67(p_doc, p_id, "version");
let v1126 = v1125;
let v1127 = module_fn_67(p_doc, p_id, "url");
let v1128 = v1127;
let v1129 = module_fn_67(p_doc, p_id, "sha256");
let v1130 = v1129;
let v1131 = module_fn_68(v1126, v1128, v1130);
if ((!v1131)) {
let v1133 = rt_concat("expected exact version, HTTPS URL and lowercase sha256 for ", p_name);
rt_fail(v1133);
}
let v1134 = g_cat(v1128, " ", v1126);
let v1135 = g_cat(v1134, " ", v1130);
let v1136 = v1135;
let v1137 = g_key("id", p_name);
let v1138 = rt_hasKey(p_g, v1137);
if (v1138) {
let v1140 = g_key("id", p_name);
let v1141 = rt_lookup(p_g, v1140);
if (!rt_eq(v1141, v1136)) {
let v1143 = rt_concat("conflicting package ", p_name);
rt_fail(v1143);
}
return;
}
module_fn_69(p_g, p_name, v1136, v1130);
let v1144 = g_key("url", p_name);
rt_put(p_g, v1144, v1128);
}
function module_fn_71(p_g, p_root, p_name, p_fetch) {
let v1147 = g_key("hash", p_name);
let v1148 = rt_lookup(p_g, v1147);
let v1149 = v1148;
let v1150 = module_fn_60(p_root, ".gran");
let v1151 = v1150;
let v1152 = module_fn_60(v1151, "packages");
let v1153 = v1152;
let v1154 = p_fetch;
if (v1154) {
let v1155 = rt_hostKind(v1151);
v1154 = rt_eq(v1155, ""); }
if (v1154) {
module_fn_65(v1151);
}
let v1157 = rt_hostKind(v1151);
if (rt_eq(v1157, "")) {
let v1159 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1159);
}
let v1160 = rt_hostKind(v1151);
if (!rt_eq(v1160, "dir")) {
rt_fail("invalid package cache directory");
}
let v1162 = p_fetch;
if (v1162) {
let v1163 = rt_hostKind(v1153);
v1162 = rt_eq(v1163, ""); }
if (v1162) {
module_fn_65(v1153);
}
let v1165 = rt_hostKind(v1153);
if (rt_eq(v1165, "")) {
let v1167 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1167);
}
let v1168 = rt_hostKind(v1153);
if (!rt_eq(v1168, "dir")) {
rt_fail("invalid package cache directory");
}
let v1170 = rt_concat(v1149, ".gran");
let v1171 = module_fn_60(v1153, v1170);
let v1172 = v1171;
let v1173 = rt_hostKind(v1172);
let v1174 = v1173;
let v1175 = "";
if (rt_eq(v1174, "file")) {
let v1177 = rt_hostReadSmall(v1172);
v1175 = v1177;
}
else {
if (!rt_eq(v1174, "")) {
rt_fail("invalid package cache entry");
}
else {
if ((!p_fetch)) {
let v1180 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1180);
}
else {
let v1181 = rt_lookup(p_g, "mirror");
if (!rt_eq(v1181, "")) {
let v1183 = rt_lookup(p_g, "mirror");
let v1184 = rt_concat(v1149, ".gran");
let v1185 = module_fn_60(v1183, v1184);
let v1186 = v1185;
let v1187 = rt_hostKind(v1186);
if (!rt_eq(v1187, "file")) {
let v1189 = rt_concat("missing or invalid offline package ", p_name);
rt_fail(v1189);
}
let v1190 = rt_hostReadSmall(v1186);
v1175 = v1190;
}
else {
let v1192 = g_key("url", p_name);
let v1193 = rt_lookup(p_g, v1192);
let v1194 = rt_hostFetch(v1193);
let v1195 = v1194;
let v1196 = rt_lookup(v1195, "error");
module_fn_59(v1196);
let v1197 = rt_lookup(v1195, "status");
if (!rt_eq(v1197, "200")) {
let v1199 = rt_lookup(v1195, "status");
let v1200 = rt_concat(" HTTP ", v1199);
let v1201 = g_cat("cannot fetch ", p_name, v1200);
rt_fail(v1201);
}
let v1202 = rt_lookup(v1195, "body");
v1175 = v1202;
}
}
}
}
let v1203 = rt_bytes(v1175);
let v1204 = (v1203==0n);
if (!v1204) {
let v1205 = rt_bytes(v1175);
v1204 = (v1205>1048576n); }
if (v1204) {
let v1207 = rt_concat("empty or oversized package ", p_name);
rt_fail(v1207);
}
let v1208 = rt_hostSha256(v1175);
if (!rt_eq(v1208, v1149)) {
let v1210 = rt_concat("checksum mismatch for ", p_name);
rt_fail(v1210);
}
if (rt_eq(v1174, "")) {
let v1212 = rt_hostReplace(v1172, v1175);
module_fn_59(v1212);
}
if (p_fetch) {
let v1214 = rt_concat(" ", v1149);
let v1215 = g_cat("verified ", p_name, v1214);
rt_printStr(v1215);
}
let v1216 = g_key("source", p_name);
rt_put(p_g, v1216, v1175);
let v1217 = g_key("file", p_name);
rt_put(p_g, v1217, v1172);
}
function module_fn_72(p_g, p_dir, p_expected, p_depth) {
if ((p_depth>64n)) {
rt_fail("dependency graph too deep");
}
let v1221 = rt_hostReal(p_dir);
let v1222 = v1221;
let v1223 = g_key("id", p_expected);
let v1224 = rt_hasKey(p_g, v1223);
if (v1224) {
let v1226 = g_key("active", p_expected);
let v1227 = rt_lookup(p_g, v1226);
if (rt_eq(v1227, "yes")) {
let v1229 = rt_concat("dependency cycle at ", v1222);
rt_fail(v1229);
}
let v1230 = g_key("id", p_expected);
let v1231 = rt_lookup(p_g, v1230);
if (!rt_eq(v1231, v1222)) {
let v1233 = rt_concat("conflicting package ", p_expected);
rt_fail(v1233);
}
return;
}
let v1234 = module_fn_60(v1222, "gran.json");
let v1235 = v1234;
let v1236 = rt_hostReadSmall(v1235);
let v1237 = v1236;
let v1238 = rt_dictionary();
let v1239 = v1238;
let v1240 = module_fn_212(v1237);
let v1241 = v1240;
if (v1241.ok) {
v1239 = v1241.val;
}
else {
let v1246 = g_cat(v1235, ": ", v1241.err);
rt_fail(v1246);
}
let v1247 = module_fn_67(v1239, 0n, "name");
let v1248 = v1247;
let v1249 = module_fn_64(v1248);
let v1250 = (!v1249);
if (!v1250) {
let v1251 = !rt_eq(p_expected, "");
if (v1251) {
v1251 = !rt_eq(p_expected, v1248); }
v1250 = v1251; }
if (v1250) {
let v1253 = rt_concat("invalid or mismatched package name in ", v1235);
rt_fail(v1253);
}
let v1254 = rt_dictionary();
let v1255 = v1254;
rt_pushText(v1255, v1237);
if (!rt_eq(p_expected, "")) {
let v1257 = module_fn_61(v1222);
let v1258 = v1257;
let v1259 = 0n;
while (true) {
let v1260 = rt_lookup(v1258, "length");
let v1261 = rt_number(v1260);
if (!((v1259<v1261))) break;
let v1263 = rt_digits(v1259);
let v1264 = rt_lookup(v1258, v1263);
let v1265 = v1264;
let v1266 = module_fn_63(v1265);
if (v1266) {
let v1268 = rt_readText(v1265);
let v1269 = v1268;
let v1270 = module_fn_62(v1265);
let v1271 = module_fn_213(v1270);
let v1272 = g_cat("[", v1271, ",");
rt_pushText(v1255, v1272);
let v1273 = rt_bytes(v1269);
let v1274 = rt_digits(v1273);
let v1275 = g_cat(v1274, "]", v1269);
rt_pushText(v1255, v1275);
let v1276 = module_fn_62(v1265);
if (rt_eq(v1276, "lib.gran")) {
let v1278 = g_key("source", v1248);
rt_put(p_g, v1278, v1269);
let v1279 = g_key("file", v1248);
rt_put(p_g, v1279, v1265);
}
}
let v1280 = rt_add(v1259, 1n);
v1259 = v1280;
}
let v1281 = g_key("source", v1248);
let v1282 = rt_hasKey(p_g, v1281);
if ((!v1282)) {
let v1284 = rt_concat("missing lib.gran in ", v1222);
rt_fail(v1284);
}
}
else {
let v1285 = module_fn_60(v1222, "main.gran");
let v1286 = module_fn_63(v1285);
if ((!v1286)) {
let v1288 = rt_concat("missing main.gran in ", v1222);
rt_fail(v1288);
}
}
let v1289 = rt_finish(v1255);
let v1290 = rt_hostSha256(v1289);
module_fn_69(p_g, v1248, v1222, v1290);
let v1291 = g_key("active", v1248);
rt_put(p_g, v1291, "yes");
let v1292 = module_fn_204(v1239, 0n, "dependencies");
let v1293 = v1292;
if ((v1293>=0n)) {
let v1295 = module_fn_199(v1239, v1293);
if (!rt_eq(v1295, "object")) {
let v1297 = rt_concat("expected dependency map in ", v1235);
rt_fail(v1297);
}
let v1298 = module_fn_201(v1239, v1293);
let v1299 = module_fn_214(v1239, v1293, 0n, v1298);
let v1300 = v1299;
let v1301 = 0n;
while (true) {
let v1302 = rt_len(v1300);
if (!((v1301<v1302))) break;
let v1304 = rt_index(v1300, v1301);
let v1305 = module_fn_203(v1239, v1293, v1304);
let v1306 = v1305;
let v1307 = module_fn_64(v1306);
let v1308 = (!v1307);
if (!v1308) {
v1308 = rt_eq(v1306, "main"); }
if (v1308) {
let v1310 = rt_concat("invalid library name ", v1306);
rt_fail(v1310);
}
let v1311 = rt_index(v1300, v1301);
let v1312 = module_fn_202(v1239, v1293, v1311);
let v1313 = v1312;
let v1314 = module_fn_199(v1239, v1313);
if (rt_eq(v1314, "string")) {
let v1316 = module_fn_200(v1239, v1313);
let v1317 = v1316;
let v1318 = rt_eq(v1317, "");
if (!v1318) {
let v1319 = rt_byteAt(v1317, 0n);
v1318 = (v1319==47n); }
let v1320 = v1318;
if (!v1320) {
let v1321 = rt_byteAt(v1317, 0n);
v1320 = (v1321==92n); }
let v1322 = v1320;
if (!v1322) {
let v1323 = module_fn_231(v1317, ":");
v1322 = (v1323>=0n); }
if (v1322) {
let v1325 = rt_concat("expected relative directory for ", v1306);
rt_fail(v1325);
}
let v1326 = module_fn_60(v1222, v1317);
let v1327 = rt_add(p_depth, 1n);
module_fn_72(p_g, v1326, v1306, v1327);
}
else {
module_fn_70(p_g, v1239, v1313, v1306);
}
let v1329 = rt_add(v1301, 1n);
v1301 = v1329;
}
}
let v1330 = g_key("active", v1248);
rt_put(p_g, v1330, "no");
}
function module_fn_73(p_root, p_command) {
let v1333 = module_fn_74(p_root, p_command, "");
return v1333;
}
function module_fn_74(p_root, p_command, p_mirror) {
let v1336 = rt_dictionary();
let v1337 = v1336;
rt_put(v1337, "mirror", p_mirror);
rt_put(v1337, "length", "0");
module_fn_72(v1337, p_root, "", 0n);
let v1338 = rt_dictionary();
let v1339 = v1338;
rt_pushText(v1339, "{\n  \"format\": 1,\n  \"packages\": {\n");
let v1340 = 0n;
while (true) {
let v1341 = rt_lookup(v1337, "length");
let v1342 = rt_number(v1341);
if (!((v1340<v1342))) break;
let v1344 = rt_digits(v1340);
let v1345 = rt_lookup(v1337, v1344);
let v1346 = v1345;
if ((v1340>0n)) {
rt_pushText(v1339, ",\n");
let v1348 = rt_concat(v1346, ".gran");
let v1349 = module_fn_60(p_root, v1348);
let v1350 = rt_hostKind(v1349);
if (!rt_eq(v1350, "")) {
let v1352 = rt_concat("module conflicts with package ", v1346);
rt_fail(v1352);
}
}
let v1353 = g_key("url", v1346);
let v1354 = rt_hasKey(v1337, v1353);
if (v1354) {
module_fn_71(v1337, p_root, v1346, rt_eq(p_command, "fetch"));
}
let v1356 = g_cat("    \"", v1346, "\": \"");
rt_pushText(v1339, v1356);
let v1357 = g_key("hash", v1346);
let v1358 = rt_lookup(v1337, v1357);
let v1359 = rt_concat(v1358, "\"");
rt_pushText(v1339, v1359);
let v1360 = rt_add(v1340, 1n);
v1340 = v1360;
}
rt_pushText(v1339, "\n  }\n}\n");
let v1361 = rt_finish(v1339);
let v1362 = v1361;
let v1363 = module_fn_60(p_root, "gran.lock");
let v1364 = v1363;
let v1365 = rt_eq(p_command, "lock");
if (!v1365) {
v1365 = rt_eq(p_command, "init"); }
if (v1365) {
let v1367 = rt_hostKind(v1364);
let v1368 = !rt_eq(v1367, "");
if (v1368) {
let v1369 = rt_hostKind(v1364);
v1368 = !rt_eq(v1369, "file"); }
if (v1368) {
rt_fail("invalid gran.lock");
}
let v1371 = rt_hostReplace(v1364, v1362);
module_fn_59(v1371);
}
else {
let v1372 = !rt_eq(p_command, "fetch");
if (v1372) {
let v1373 = rt_hostKind(v1364);
let v1374 = !rt_eq(v1373, "file");
if (!v1374) {
let v1375 = rt_hostReadSmall(v1364);
v1374 = !rt_eq(v1375, v1362); }
v1372 = v1374; }
if (v1372) {
rt_fail("missing or stale gran.lock, inspect dependencies and run gran lock");
}
}
return v1337;
}
function module_fn_75(p_t, p_graph) {
let v1379 = rt_dictionary();
let v1380 = v1379;
let v1381 = 1n;
while (true) {
let v1382 = rt_lookup(p_graph, "length");
let v1383 = rt_number(v1382);
if (!((v1381<v1383))) break;
let v1385 = rt_digits(v1381);
let v1386 = rt_lookup(p_graph, v1385);
let v1387 = v1386;
let v1388 = g_key("dependency", v1387);
let v1389 = g_key("source", v1387);
let v1390 = rt_lookup(p_graph, v1389);
rt_put(p_t, v1388, v1390);
let v1391 = g_key("dependencyFile", v1387);
let v1392 = g_key("file", v1387);
let v1393 = rt_lookup(p_graph, v1392);
rt_put(p_t, v1391, v1393);
let v1394 = g_cat("\nmod ", v1387, ";\n");
rt_pushText(v1380, v1394);
let v1395 = rt_add(v1381, 1n);
v1381 = v1395;
}
let v1396 = rt_finish(v1380);
return v1396;
}
function module_fn_76(p_n) {
let v1399 = module_fn_48(p_n, 4n);
return v1399;
}
function module_fn_77(p_t) {
let v1402 = rt_lookup(p_t, "pc64");
let v1403 = rt_number(v1402);
return v1403;
}
function module_fn_78(p_t, p_name, p_code) {
let v1406 = rt_concat("gran_", p_name);
module_fn_53(p_t, v1406);
module_fn_51(p_t, p_code);
}
function module_fn_79(p_t, p_name, p_count, p_code) {
let v1409 = "";
let v1410 = 0n;
while (true) {
if (!((v1410<p_count))) break;
let v1412 = rt_concat(v1409, "Int:");
v1409 = v1412;
let v1413 = rt_add(v1410, 1n);
v1410 = v1413;
}
if (rt_eq(p_name, "ptr")) {
v1409 = "Str:";
}
g_registerFn(p_t, p_name, "Int", v1409);
let v1415 = rt_concat("g_", p_name);
module_fn_53(p_t, v1415);
module_fn_51(p_t, p_code);
}
function module_fn_80(p_t, p_name, p_op, p_jump) {
module_fn_78(p_t, p_name, p_op);
let v1418 = "g_overflow";
let v1419 = rt_byteAt(p_name, 0n);
let v1420 = (v1419==85n);
if (!v1420) {
let v1421 = rt_byteAt(p_name, 0n);
v1420 = (v1421==66n); }
if (v1420) {
v1418 = "g_unsignedOverflow";
}
module_fn_54(p_t, p_jump, v1418, true);
module_fn_51(p_t, "c3");
}
function module_fn_81(p_t, p_name, p_signed, p_remainder) {
module_fn_78(p_t, p_name, "4885f6");
module_fn_54(p_t, "0f84", "g_zeroDivisor", true);
if (p_signed) {
module_fn_51(p_t, "4883feff750c4889f848f7d8");
module_fn_54(p_t, "0f80", "g_overflow", true);
module_fn_51(p_t, "4889f8489948f7fe");
}
else {
module_fn_51(p_t, "4889f831d248f7f6");
}
if (p_remainder) {
module_fn_51(p_t, "4889d0");
}
module_fn_51(p_t, "c3");
}
function module_fn_82(p_t) {
module_fn_79(p_t, "ptr", 1n, "4889f8c3");
module_fn_79(p_t, "state", 0n, "4c89f8c3");
module_fn_79(p_t, "load", 1n, "488b07c3");
module_fn_79(p_t, "octet", 1n, "0fb607c3");
module_fn_79(p_t, "store", 2n, "488937c3");
module_fn_79(p_t, "storeByte", 2n, "408837c3");
module_fn_79(p_t, "clear", 2n, "4889f131c0f3aac3");
module_fn_79(p_t, "copy", 3n, "4889d1f3a4c3");
module_fn_79(p_t, "unsignedDiv", 2n, "4889f831d248f7f6c3");
module_fn_79(p_t, "unsignedMod", 2n, "4889f831d248f7f64889d0c3");
module_fn_79(p_t, "xorByte", 2n, "4889f84831f0c3");
module_fn_79(p_t, "hashStep", 2n, "6bc72101f0c3");
let v1430 = "66480f6ec766480f6ece";
let v1431 = "66480f7ec0c3";
module_fn_79(p_t, "flip", 1n, "4889f8480fbaf83fc3");
let v1432 = g_cat("66480f6ec7", "f20f5ac0f30f5ac0", v1431);
module_fn_79(p_t, "narrow", 1n, v1432);
let v1433 = g_cat(v1430, "f20f58c1", v1431);
module_fn_79(p_t, "fpPlus", 2n, v1433);
let v1434 = g_cat(v1430, "f20f5cc1", v1431);
module_fn_79(p_t, "fpMinus", 2n, v1434);
let v1435 = g_cat(v1430, "f20f59c1", v1431);
module_fn_79(p_t, "fpTimes", 2n, v1435);
let v1436 = g_cat(v1430, "f20f5ec1", v1431);
module_fn_79(p_t, "fpDivide", 2n, v1436);
let v1437 = rt_concat(v1430, "660f2ec10f94c00f9bc120c80fb6c0c3");
module_fn_79(p_t, "fpEqual", 2n, v1437);
let v1438 = rt_concat(v1430, "660f2ec10f97c00fb6c0c3");
module_fn_79(p_t, "fpAbove", 2n, v1438);
let v1439 = rt_concat("f2480f2ac7", v1431);
module_fn_78(p_t, "asFloat", v1439);
module_fn_78(p_t, "fneg", "4889f8480fbaf83fc3");
module_fn_79(p_t, "step", 2n, "4889f84889f7ffe0");
module_fn_79(p_t, "applyFn", 2n, "4889f84889f7488b7010ff6008");
module_fn_78(p_t, "apply", "4889f84889f7488b7010ff6008");
module_fn_78(p_t, "not", "4889f883f001c3");
module_fn_78(p_t, "magnitude", "4889f848f7d8480f48c7c3");
module_fn_80(p_t, "add", "4889f84801f0", "0f80");
module_fn_80(p_t, "sub", "4889f84829f0", "0f80");
module_fn_80(p_t, "neg", "4889f848f7d8", "0f80");
module_fn_80(p_t, "mul", "4889f8480fafc6", "0f80");
module_fn_80(p_t, "UInt_add", "4889f84801f0", "0f82");
module_fn_80(p_t, "UInt_sub", "4889f84829f0", "0f82");
module_fn_80(p_t, "UInt_mul", "4889f848f7e6", "0f82");
module_fn_80(p_t, "Byte_add", "4889f84801f0483dff000000", "0f87");
module_fn_80(p_t, "Byte_sub", "4889f84829f0", "0f82");
module_fn_80(p_t, "Byte_mul", "4889f8480fafc6483dff000000", "0f87");
module_fn_81(p_t, "div", true, false);
module_fn_81(p_t, "rem", true, true);
module_fn_81(p_t, "UInt_div", false, false);
module_fn_81(p_t, "UInt_rem", false, true);
module_fn_81(p_t, "Byte_div", false, false);
module_fn_81(p_t, "Byte_rem", false, true);
}
function module_fn_83(p_t, p_name, p_count, p_number) {
let v1442 = module_fn_76(p_number);
let v1443 = g_cat("4989cab8", v1442, "0f05c3");
module_fn_79(p_t, p_name, p_count, v1443);
}
function module_fn_84(p_t) {
module_fn_83(p_t, "sysMap", 6n, 9n);
module_fn_83(p_t, "sysUnmap", 2n, 11n);
module_fn_83(p_t, "sysExit", 1n, 60n);
module_fn_83(p_t, "sysRead", 3n, 0n);
module_fn_83(p_t, "sysWrite", 3n, 1n);
module_fn_83(p_t, "sysOpen", 3n, 2n);
module_fn_83(p_t, "sysClose", 1n, 3n);
module_fn_83(p_t, "sysReadlink", 3n, 89n);
module_fn_83(p_t, "sysUnlink", 1n, 87n);
module_fn_83(p_t, "sysLstat", 2n, 6n);
module_fn_83(p_t, "sysMkdir", 2n, 83n);
module_fn_83(p_t, "sysChdir", 1n, 80n);
module_fn_83(p_t, "sysRename", 2n, 82n);
module_fn_83(p_t, "sysPid", 0n, 39n);
module_fn_83(p_t, "sysEntries", 3n, 217n);
module_fn_83(p_t, "sysSocket", 3n, 41n);
module_fn_83(p_t, "sysBind", 3n, 49n);
module_fn_83(p_t, "sysAccept", 3n, 43n);
module_fn_83(p_t, "sysAccept4", 4n, 288n);
module_fn_83(p_t, "sysTime", 2n, 228n);
module_fn_83(p_t, "sysSleep", 2n, 35n);
module_fn_83(p_t, "sysAlarm", 1n, 37n);
module_fn_83(p_t, "sysRmdir", 1n, 84n);
module_fn_83(p_t, "sysFork", 0n, 57n);
module_fn_83(p_t, "sysExec", 3n, 59n);
module_fn_83(p_t, "sysWait", 4n, 61n);
let v1446 = rt_hasKey(p_t, "remote");
if (v1446) {
module_fn_83(p_t, "sysPipe", 2n, 293n);
module_fn_83(p_t, "sysDup", 2n, 33n);
module_fn_83(p_t, "sysKill", 2n, 62n);
}
}
function module_fn_85(p_t, p_name, p_count) {
let v1450 = rt_lookup(p_t, "imports");
let v1451 = v1450;
let v1452 = g_key("win", v1451);
rt_put(p_t, v1452, p_name);
let v1453 = rt_number(v1451);
let v1454 = rt_add(v1453, 1n);
let v1455 = rt_digits(v1454);
rt_put(p_t, "imports", v1455);
let v1456 = "4889442430";
let v1457 = g_cat("4883ec484c894424204c894c242831c0", v1456, "48894424384989c94989d04889f24889f9");
module_fn_79(p_t, p_name, p_count, v1457);
let v1458 = rt_concat("iat", v1451);
module_fn_54(p_t, "ff15", v1458, true);
module_fn_51(p_t, "4883c448c3");
}
function module_fn_86(p_t, p_name) {
let v1461 = rt_lookup(p_t, "imports");
let v1462 = v1461;
let v1463 = g_key("dll", v1462);
rt_put(p_t, v1463, p_name);
let v1464 = rt_lookup(p_t, "libraries");
let v1465 = rt_number(v1464);
let v1466 = rt_add(v1465, 1n);
let v1467 = rt_digits(v1466);
rt_put(p_t, "libraries", v1467);
}
function module_fn_87(p_t) {
rt_put(p_t, "imports", "0");
rt_put(p_t, "libraries", "0");
module_fn_86(p_t, "KERNEL32.dll");
module_fn_85(p_t, "VirtualAlloc", 4n);
module_fn_85(p_t, "ExitProcess", 1n);
module_fn_85(p_t, "ExitThread", 1n);
module_fn_85(p_t, "CreateThread", 6n);
module_fn_85(p_t, "GetExitCodeThread", 2n);
module_fn_79(p_t, "threadEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_54(p_t, "e8", "g_mapRange", true);
module_fn_51(p_t, "415f5e5fc3");
module_fn_85(p_t, "GetStdHandle", 1n);
module_fn_85(p_t, "WriteFile", 5n);
module_fn_85(p_t, "ReadFile", 5n);
module_fn_85(p_t, "GetCommandLineW", 0n);
module_fn_85(p_t, "GetModuleFileNameW", 3n);
module_fn_85(p_t, "MultiByteToWideChar", 6n);
module_fn_85(p_t, "WideCharToMultiByte", 6n);
module_fn_85(p_t, "CreateFileW", 6n);
module_fn_85(p_t, "CloseHandle", 1n);
module_fn_85(p_t, "DeleteFileW", 1n);
module_fn_85(p_t, "GetFileAttributesW", 1n);
module_fn_85(p_t, "CreateDirectoryW", 2n);
module_fn_85(p_t, "SetCurrentDirectoryW", 1n);
module_fn_85(p_t, "GetFullPathNameW", 4n);
module_fn_85(p_t, "MoveFileExW", 3n);
module_fn_85(p_t, "GetCurrentProcessId", 0n);
module_fn_85(p_t, "FindFirstFileW", 2n);
module_fn_85(p_t, "FindNextFileW", 2n);
module_fn_85(p_t, "FindClose", 1n);
module_fn_85(p_t, "GetLastError", 0n);
module_fn_85(p_t, "GetTickCount64", 0n);
module_fn_85(p_t, "Sleep", 1n);
module_fn_85(p_t, "GetTempPathW", 2n);
module_fn_85(p_t, "RemoveDirectoryW", 1n);
module_fn_85(p_t, "WaitForSingleObject", 2n);
module_fn_85(p_t, "GetExitCodeProcess", 2n);
module_fn_85(p_t, "TerminateProcess", 2n);
let v1470 = rt_lookup(p_t, "imports");
let v1471 = v1470;
let v1472 = g_key("win", v1471);
rt_put(p_t, v1472, "CreateProcessW");
let v1473 = rt_number(v1471);
let v1474 = rt_add(v1473, 1n);
let v1475 = rt_digits(v1474);
rt_put(p_t, "imports", v1475);
module_fn_79(p_t, "startProcess", 3n, "4883ec58488974244048895424484889f931d24531c04531c948c744242001000000488954242848895424304889542438");
let v1476 = rt_concat("iat", v1471);
module_fn_54(p_t, "ff15", v1476, true);
module_fn_51(p_t, "4883c458c3");
let v1477 = rt_hasKey(p_t, "fetchHost");
if (v1477) {
module_fn_85(p_t, "VirtualFree", 3n);
module_fn_85(p_t, "GetSystemTimeAsFileTime", 1n);
module_fn_85(p_t, "GetEnvironmentVariableW", 3n);
module_fn_79(p_t, "requestEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_54(p_t, "e8", "g_requestWorker", true);
module_fn_51(p_t, "415f5e5fc3");
module_fn_86(p_t, "CRYPT32.dll");
module_fn_85(p_t, "CertOpenSystemStoreW", 2n);
module_fn_85(p_t, "CertEnumCertificatesInStore", 2n);
module_fn_85(p_t, "CertFreeCertificateContext", 1n);
module_fn_85(p_t, "CertCloseStore", 2n);
}
}
function module_fn_88(p_s) {
let v1481 = rt_dictionary();
let v1482 = v1481;
let v1483 = 0n;
while (true) {
let v1484 = rt_bytes(p_s);
if (!((v1483<v1484))) break;
let v1486 = rt_byteAt(p_s, v1483);
let v1487 = module_fn_47(v1486);
rt_pushText(v1482, v1487);
let v1488 = rt_add(v1483, 1n);
v1483 = v1488;
}
let v1489 = rt_finish(v1482);
return v1489;
}
function module_fn_89(p_s, p_n) {
let v1492 = rt_bytes(p_s);
let v1493 = rt_mul(p_n, 2n);
if ((v1492>v1493)) {
rt_fail("invalid freestanding image layout");
}
let v1495 = rt_bytes(p_s);
let v1496 = rt_div(v1495, 2n);
let v1497 = rt_sub(p_n, v1496);
let v1498 = module_fn_48(0n, v1497);
let v1499 = rt_concat(p_s, v1498);
return v1499;
}
function module_fn_90(p_n) {
let v1502 = rt_add(p_n, 4095n);
let v1503 = rt_div(v1502, 4096n);
let v1504 = rt_mul(v1503, 4096n);
return v1504;
}
function module_fn_91(p_n) {
let v1507 = rt_add(p_n, 511n);
let v1508 = rt_div(v1507, 512n);
let v1509 = rt_mul(v1508, 512n);
return v1509;
}
function module_fn_92(p_name, p_size, p_rva, p_file, p_flags) {
let v1512 = module_fn_88(p_name);
let v1513 = module_fn_89(v1512, 8n);
let v1514 = module_fn_76(p_size);
let v1515 = module_fn_76(p_rva);
let v1516 = g_cat(v1513, v1514, v1515);
let v1517 = v1516;
let v1518 = module_fn_91(p_size);
let v1519 = module_fn_76(v1518);
let v1520 = module_fn_76(p_file);
let v1521 = g_cat(v1517, v1519, v1520);
let v1522 = module_fn_89(v1521, 36n);
let v1523 = rt_concat(v1522, p_flags);
return v1523;
}
function module_fn_93(p_t, p_out) {
let v1526 = module_fn_77(p_t);
let v1527 = v1526;
let v1528 = module_fn_90(v1527);
let v1529 = rt_add(4096n, v1528);
let v1530 = v1529;
let v1531 = rt_lookup(p_t, "imports");
let v1532 = rt_number(v1531);
let v1533 = v1532;
let v1534 = rt_lookup(p_t, "libraries");
let v1535 = rt_number(v1534);
let v1536 = v1535;
let v1537 = rt_add(v1536, 1n);
let v1538 = rt_mul(v1537, 20n);
let v1539 = rt_add(v1538, 7n);
let v1540 = rt_div(v1539, 8n);
let v1541 = rt_mul(v1540, 8n);
let v1542 = v1541;
let v1543 = rt_add(v1530, v1542);
let v1544 = v1543;
let v1545 = rt_add(v1533, v1536);
let v1546 = rt_mul(v1545, 8n);
let v1547 = rt_add(v1544, v1546);
let v1548 = v1547;
let v1549 = rt_dictionary();
let v1550 = v1549;
let v1551 = rt_add(v1533, v1536);
let v1552 = rt_mul(v1551, 8n);
let v1553 = rt_add(v1548, v1552);
let v1554 = v1553;
let v1555 = rt_dictionary();
let v1556 = v1555;
let v1557 = rt_dictionary();
let v1558 = v1557;
let v1559 = 0n;
let v1560 = 0n;
while (true) {
if (!((v1559<v1533))) break;
let v1562 = rt_digits(v1559);
let v1563 = v1562;
let v1564 = g_key("dll", v1563);
let v1565 = rt_lookup(p_t, v1564);
let v1566 = v1565;
if (!rt_eq(v1566, "")) {
if ((v1559>0n)) {
let v1569 = module_fn_48(0n, 8n);
rt_pushText(v1556, v1569);
let v1570 = rt_add(v1560, 8n);
v1560 = v1570;
}
let v1571 = rt_add(v1544, v1560);
let v1572 = module_fn_76(v1571);
let v1573 = module_fn_89(v1572, 12n);
let v1574 = module_fn_76(v1554);
let v1575 = rt_add(v1548, v1560);
let v1576 = module_fn_76(v1575);
let v1577 = g_cat(v1573, v1574, v1576);
rt_pushText(v1558, v1577);
let v1578 = rt_bytes(v1566);
let v1579 = rt_add(v1578, 2n);
let v1580 = rt_div(v1579, 2n);
let v1581 = rt_mul(v1580, 2n);
let v1582 = v1581;
let v1583 = module_fn_88(v1566);
let v1584 = module_fn_89(v1583, v1582);
rt_pushText(v1550, v1584);
let v1585 = rt_add(v1554, v1582);
v1554 = v1585;
}
let v1586 = rt_concat("iat", v1563);
let v1587 = rt_add(v1548, v1560);
let v1588 = rt_sub(v1587, 4096n);
let v1589 = rt_digits(v1588);
module_fn_52(p_t, v1586, v1589);
let v1590 = module_fn_48(v1554, 8n);
rt_pushText(v1556, v1590);
let v1591 = g_key("win", v1563);
let v1592 = rt_lookup(p_t, v1591);
let v1593 = v1592;
let v1594 = rt_bytes(v1593);
let v1595 = rt_add(v1594, 4n);
let v1596 = rt_div(v1595, 2n);
let v1597 = rt_mul(v1596, 2n);
let v1598 = v1597;
let v1599 = module_fn_88(v1593);
let v1600 = rt_concat("0000", v1599);
let v1601 = module_fn_89(v1600, v1598);
rt_pushText(v1550, v1601);
let v1602 = rt_add(v1554, v1598);
v1554 = v1602;
let v1603 = rt_add(v1560, 8n);
v1560 = v1603;
let v1604 = rt_add(v1559, 1n);
v1559 = v1604;
}
let v1605 = module_fn_48(0n, 8n);
rt_pushText(v1556, v1605);
let v1606 = rt_sub(v1554, v1530);
let v1607 = rt_add(v1606, 3n);
let v1608 = rt_div(v1607, 4n);
let v1609 = rt_mul(v1608, 4n);
let v1610 = v1609;
let v1611 = rt_add(v1610, 12n);
let v1612 = v1611;
let v1613 = rt_finish(v1558);
let v1614 = module_fn_89(v1613, v1542);
let v1615 = v1614;
let v1616 = rt_finish(v1556);
let v1617 = v1616;
let v1618 = rt_finish(v1550);
let v1619 = rt_concat(v1617, v1618);
let v1620 = g_cat(v1615, v1617, v1619);
let v1621 = module_fn_89(v1620, v1610);
let v1622 = v1621;
let v1623 = rt_concat(v1622, "001000000c00000000000000");
let v1624 = module_fn_91(v1612);
let v1625 = module_fn_89(v1623, v1624);
let v1626 = v1625;
let v1627 = rt_dictionary();
let v1628 = v1627;
let v1629 = module_fn_89("4d5a", 60n);
let v1630 = module_fn_76(128n);
let v1631 = module_fn_89(v1630, 68n);
let v1632 = rt_concat(v1629, v1631);
rt_pushText(v1628, v1632);
rt_pushText(v1628, "5045000064860200000000000000000000000000f0002200");
let v1633 = module_fn_91(v1527);
let v1634 = module_fn_76(v1633);
let v1635 = module_fn_91(v1612);
let v1636 = module_fn_76(v1635);
let v1637 = g_cat("0b020100", v1634, v1636);
rt_pushText(v1628, v1637);
rt_pushText(v1628, "00000000001000000010000000000040010000000010000000020000");
rt_pushText(v1628, "06000000000000000600000000000000");
let v1638 = module_fn_90(v1612);
let v1639 = rt_add(v1530, v1638);
let v1640 = module_fn_76(v1639);
rt_pushText(v1628, v1640);
rt_pushText(v1628, "000200000000000003006001");
rt_pushText(v1628, "0000000100000000000000010000000000001000000000000010000000000000");
rt_pushText(v1628, "00000000100000000000000000000000");
let v1641 = module_fn_76(v1530);
let v1642 = rt_add(v1536, 1n);
let v1643 = rt_mul(v1642, 20n);
let v1644 = module_fn_76(v1643);
let v1645 = rt_concat(v1641, v1644);
rt_pushText(v1628, v1645);
let v1646 = module_fn_48(0n, 24n);
rt_pushText(v1628, v1646);
let v1647 = rt_add(v1530, v1610);
let v1648 = module_fn_76(v1647);
let v1649 = module_fn_76(12n);
let v1650 = rt_concat(v1648, v1649);
rt_pushText(v1628, v1650);
let v1651 = module_fn_48(0n, 48n);
rt_pushText(v1628, v1651);
let v1652 = module_fn_76(v1548);
let v1653 = rt_add(v1533, v1536);
let v1654 = rt_mul(v1653, 8n);
let v1655 = module_fn_76(v1654);
let v1656 = rt_concat(v1652, v1655);
rt_pushText(v1628, v1656);
let v1657 = module_fn_48(0n, 24n);
rt_pushText(v1628, v1657);
let v1658 = module_fn_92(".text", v1527, 4096n, 512n, "20000060");
rt_pushText(v1628, v1658);
let v1659 = module_fn_91(v1527);
let v1660 = rt_add(512n, v1659);
let v1661 = module_fn_92(".idata", v1612, v1530, v1660, "400000c0");
rt_pushText(v1628, v1661);
let v1662 = rt_finish(v1628);
let v1663 = v1662;
let v1664 = rt_bytes(v1663);
if ((v1664!=944n)) {
rt_fail("incorrect PE header size");
}
let v1666 = module_fn_89(v1663, 512n);
rt_pushText(p_out, v1666);
let v1667 = module_fn_91(v1527);
let v1668 = rt_sub(v1667, v1527);
let v1669 = module_fn_48(0n, v1668);
let v1670 = rt_concat(v1669, v1626);
return v1670;
}
function module_fn_94(p_t, p_out) {
let v1673 = module_fn_77(p_t);
let v1674 = rt_add(v1673, 176n);
let v1675 = module_fn_48(v1674, 8n);
let v1676 = v1675;
rt_pushText(p_out, "7f454c4602010100000000000000000003003e0001000000");
rt_pushText(p_out, "b0000000000000004000000000000000000000000000000000000000");
rt_pushText(p_out, "4000380002000000000000000100000005000000");
let v1677 = module_fn_48(0n, 24n);
rt_pushText(p_out, v1677);
let v1678 = rt_concat(v1676, v1676);
rt_pushText(p_out, v1678);
rt_pushText(p_out, "001000000000000051e5746406000000");
let v1679 = module_fn_48(0n, 40n);
rt_pushText(p_out, v1679);
rt_pushText(p_out, "1000000000000000");
}
function module_fn_95(p_t, p_name, p_args) {
let v1682 = rt_hasKey(p_t, "imports");
if (v1682) {
module_fn_85(p_t, p_name, p_args);
return;
}
let v1684 = rt_lookup(p_t, "symbols");
let v1685 = v1684;
let v1686 = g_key("api", v1685);
rt_put(p_t, v1686, p_name);
let v1687 = rt_number(v1685);
let v1688 = rt_add(v1687, 1n);
let v1689 = rt_digits(v1688);
rt_put(p_t, "symbols", v1689);
module_fn_79(p_t, p_name, p_args, "31c0");
let v1690 = rt_concat("got", v1685);
module_fn_54(p_t, "ff25", v1690, true);
}
function module_fn_96(p_t, p_win64) {
if (p_win64) {
module_fn_86(p_t, "winsqlite3.dll");
}
else {
rt_put(p_t, "library", "libsqlite3.so.0");
rt_put(p_t, "symbols", "0");
}
module_fn_95(p_t, "sqlite3_open", 2n);
module_fn_95(p_t, "sqlite3_close", 1n);
module_fn_95(p_t, "sqlite3_busy_timeout", 2n);
module_fn_95(p_t, "sqlite3_errmsg", 1n);
module_fn_95(p_t, "sqlite3_prepare_v2", 5n);
module_fn_95(p_t, "sqlite3_bind_parameter_count", 1n);
module_fn_95(p_t, "sqlite3_bind_parameter_name", 2n);
module_fn_95(p_t, "sqlite3_bind_null", 2n);
module_fn_95(p_t, "sqlite3_bind_text", 5n);
module_fn_95(p_t, "sqlite3_bind_int64", 3n);
module_fn_95(p_t, "sqlite3_step", 1n);
module_fn_95(p_t, "sqlite3_column_count", 1n);
module_fn_95(p_t, "sqlite3_column_name", 2n);
module_fn_95(p_t, "sqlite3_column_type", 2n);
module_fn_95(p_t, "sqlite3_column_bytes", 2n);
module_fn_95(p_t, "sqlite3_column_text", 2n);
module_fn_95(p_t, "sqlite3_finalize", 1n);
module_fn_95(p_t, "sqlite3_total_changes", 1n);
}
function module_fn_97(p_n) {
let v1697 = module_fn_48(p_n, 8n);
return v1697;
}
function module_fn_98(p_kind, p_flags, p_start, p_size, p_align) {
let v1700 = module_fn_97(p_start);
let v1701 = v1700;
let v1702 = module_fn_97(p_size);
let v1703 = v1702;
let v1704 = module_fn_76(p_kind);
let v1705 = module_fn_76(p_flags);
let v1706 = g_cat(v1701, v1701, v1701);
let v1707 = g_cat(v1704, v1705, v1706);
let v1708 = module_fn_97(p_align);
let v1709 = g_cat(v1703, v1703, v1708);
let v1710 = rt_concat(v1707, v1709);
return v1710;
}
function module_fn_99(p_k, p_v) {
let v1713 = module_fn_97(p_k);
let v1714 = module_fn_97(p_v);
let v1715 = rt_concat(v1713, v1714);
return v1715;
}
function module_fn_100(p_t, p_out) {
let v1718 = rt_lookup(p_t, "symbols");
let v1719 = rt_number(v1718);
let v1720 = v1719;
let v1721 = module_fn_77(p_t);
let v1722 = rt_add(512n, v1721);
let v1723 = v1722;
let v1724 = module_fn_90(v1723);
let v1725 = v1724;
let v1726 = rt_mul(12n, 16n);
let v1727 = v1726;
let v1728 = rt_add(v1725, v1727);
let v1729 = v1728;
let v1730 = rt_mul(v1720, 8n);
let v1731 = rt_add(v1729, v1730);
let v1732 = v1731;
let v1733 = rt_mul(v1720, 24n);
let v1734 = rt_add(v1732, v1733);
let v1735 = v1734;
let v1736 = rt_add(v1720, 1n);
let v1737 = rt_mul(v1736, 24n);
let v1738 = rt_add(v1735, v1737);
let v1739 = v1738;
let v1740 = rt_add(v1720, 4n);
let v1741 = rt_mul(v1740, 4n);
let v1742 = rt_add(v1739, v1741);
let v1743 = v1742;
let v1744 = rt_dictionary();
let v1745 = v1744;
let v1746 = rt_dictionary();
let v1747 = v1746;
let v1748 = rt_dictionary();
let v1749 = v1748;
let v1750 = rt_dictionary();
let v1751 = v1750;
let v1752 = module_fn_76(1n);
let v1753 = rt_add(v1720, 1n);
let v1754 = module_fn_76(v1753);
let v1755 = module_fn_76(1n);
let v1756 = g_cat(v1752, v1754, v1755);
rt_pushText(v1751, v1756);
let v1757 = module_fn_76(0n);
rt_pushText(v1751, v1757);
let v1758 = module_fn_48(0n, 24n);
rt_pushText(v1747, v1758);
let v1759 = rt_lookup(p_t, "library");
let v1760 = v1759;
let v1761 = module_fn_88(v1760);
let v1762 = g_cat("00", v1761, "00");
rt_pushText(v1745, v1762);
let v1763 = rt_bytes(v1760);
let v1764 = rt_add(v1763, 2n);
let v1765 = v1764;
let v1766 = 0n;
while (true) {
if (!((v1766<v1720))) break;
let v1768 = rt_digits(v1766);
let v1769 = v1768;
let v1770 = g_key("api", v1769);
let v1771 = rt_lookup(p_t, v1770);
let v1772 = v1771;
let v1773 = rt_mul(v1766, 8n);
let v1774 = rt_add(v1729, v1773);
let v1775 = v1774;
let v1776 = rt_concat("got", v1769);
let v1777 = rt_sub(v1775, 512n);
let v1778 = rt_digits(v1777);
module_fn_52(p_t, v1776, v1778);
let v1779 = module_fn_97(v1775);
let v1780 = module_fn_76(6n);
let v1781 = rt_add(v1766, 1n);
let v1782 = module_fn_76(v1781);
let v1783 = rt_concat(v1780, v1782);
let v1784 = module_fn_97(0n);
let v1785 = g_cat(v1779, v1783, v1784);
rt_pushText(v1749, v1785);
let v1786 = module_fn_76(v1765);
let v1787 = module_fn_48(0n, 16n);
let v1788 = g_cat(v1786, "12000000", v1787);
rt_pushText(v1747, v1788);
let v1789 = module_fn_88(v1772);
let v1790 = rt_concat(v1789, "00");
rt_pushText(v1745, v1790);
let v1791 = rt_bytes(v1772);
let v1792 = rt_add(v1791, 1n);
let v1793 = rt_add(v1765, v1792);
v1765 = v1793;
let v1794 = rt_add(v1766, 1n);
if ((v1794<v1720)) {
let v1796 = rt_add(v1766, 2n);
let v1797 = module_fn_76(v1796);
rt_pushText(v1751, v1797);
}
else {
let v1799 = module_fn_76(0n);
rt_pushText(v1751, v1799);
}
let v1800 = rt_add(v1766, 1n);
v1766 = v1800;
}
let v1801 = rt_add(v1743, v1765);
let v1802 = rt_sub(v1801, v1725);
let v1803 = v1802;
let v1804 = rt_dictionary();
let v1805 = v1804;
rt_pushText(v1805, "7f454c4602010100000000000000000003003e0001000000");
let v1806 = module_fn_99(512n, 64n);
let v1807 = module_fn_48(0n, 12n);
let v1808 = rt_concat(v1806, v1807);
rt_pushText(v1805, v1808);
rt_pushText(v1805, "400038000700000000000000");
let v1809 = module_fn_98(6n, 4n, 64n, 392n, 8n);
rt_pushText(v1805, v1809);
let v1810 = module_fn_98(3n, 4n, 456n, 56n, 1n);
rt_pushText(v1805, v1810);
let v1811 = module_fn_98(1n, 5n, 0n, v1723, 4096n);
rt_pushText(v1805, v1811);
let v1812 = module_fn_98(1n, 6n, v1725, v1803, 4096n);
rt_pushText(v1805, v1812);
let v1813 = module_fn_98(2n, 6n, v1725, v1727, 8n);
rt_pushText(v1805, v1813);
let v1814 = module_fn_98(1685382481n, 6n, 0n, 0n, 16n);
rt_pushText(v1805, v1814);
let v1815 = module_fn_98(1685382482n, 4n, v1725, v1803, 1n);
rt_pushText(v1805, v1815);
let v1816 = "/lib64/ld-linux-x86-64.so.2";
let v1817 = rt_hasKey(p_t, "clientHelper");
let v1818 = (!v1817);
if (v1818) {
let v1819 = rt_machineTarget();
v1818 = rt_eq(v1819, "--linux-x64"); }
let v1820 = v1818;
if (v1820) {
let v1821 = rt_hostKind("/lib/ld-musl-x86_64.so.1");
v1820 = !rt_eq(v1821, ""); }
let v1822 = v1820;
if (v1822) {
let v1823 = rt_hostKind("/lib64/ld-linux-x86-64.so.2");
v1822 = rt_eq(v1823, ""); }
if (v1822) {
v1816 = "/lib/ld-musl-x86_64.so.1";
}
let v1825 = module_fn_88(v1816);
let v1826 = module_fn_89(v1825, 56n);
rt_pushText(v1805, v1826);
let v1827 = rt_finish(v1805);
let v1828 = rt_bytes(v1827);
if ((v1828!=1024n)) {
rt_fail("incorrect ELF header size");
}
let v1830 = rt_finish(v1805);
rt_pushText(p_out, v1830);
let v1831 = rt_dictionary();
let v1832 = v1831;
let v1833 = rt_sub(v1725, v1723);
let v1834 = v1833;
while (true) {
if (!((v1834>=64n))) break;
let v1836 = module_fn_48(0n, 64n);
rt_pushText(v1832, v1836);
let v1837 = rt_sub(v1834, 64n);
v1834 = v1837;
}
let v1838 = module_fn_48(0n, v1834);
rt_pushText(v1832, v1838);
let v1839 = module_fn_99(1n, 1n);
rt_pushText(v1832, v1839);
let v1840 = module_fn_99(4n, v1739);
let v1841 = module_fn_99(5n, v1743);
let v1842 = rt_concat(v1840, v1841);
rt_pushText(v1832, v1842);
let v1843 = module_fn_99(6n, v1735);
let v1844 = module_fn_99(10n, v1765);
let v1845 = module_fn_99(11n, 24n);
let v1846 = g_cat(v1843, v1844, v1845);
rt_pushText(v1832, v1846);
let v1847 = module_fn_99(7n, v1732);
let v1848 = rt_mul(v1720, 24n);
let v1849 = module_fn_99(8n, v1848);
let v1850 = module_fn_99(9n, 24n);
let v1851 = g_cat(v1847, v1849, v1850);
rt_pushText(v1832, v1851);
let v1852 = module_fn_99(24n, 0n);
let v1853 = module_fn_99(1879048187n, 1n);
let v1854 = module_fn_99(0n, 0n);
let v1855 = g_cat(v1852, v1853, v1854);
rt_pushText(v1832, v1855);
let v1856 = rt_mul(v1720, 8n);
let v1857 = module_fn_48(0n, v1856);
rt_pushText(v1832, v1857);
let v1858 = rt_finish(v1749);
rt_pushText(v1832, v1858);
let v1859 = rt_finish(v1747);
rt_pushText(v1832, v1859);
let v1860 = rt_finish(v1751);
rt_pushText(v1832, v1860);
let v1861 = rt_finish(v1745);
rt_pushText(v1832, v1861);
let v1862 = rt_finish(v1832);
return v1862;
}
function module_fn_101(p_t, p_win64) {
if (p_win64) {
module_fn_86(p_t, "WS2_32.dll");
module_fn_85(p_t, "WSAStartup", 2n);
let v1866 = rt_hasKey(p_t, "fetchHost");
if (v1866) {
module_fn_85(p_t, "getaddrinfo", 4n);
module_fn_85(p_t, "freeaddrinfo", 1n);
}
module_fn_85(p_t, "socket", 3n);
module_fn_85(p_t, "setsockopt", 5n);
module_fn_85(p_t, "bind", 3n);
module_fn_85(p_t, "listen", 2n);
module_fn_85(p_t, "accept", 3n);
module_fn_85(p_t, "connect", 3n);
module_fn_85(p_t, "getsockname", 3n);
module_fn_85(p_t, "closesocket", 1n);
module_fn_85(p_t, "recv", 4n);
module_fn_85(p_t, "send", 4n);
module_fn_85(p_t, "WSAPoll", 3n);
module_fn_85(p_t, "ioctlsocket", 3n);
module_fn_85(p_t, "getsockopt", 5n);
module_fn_85(p_t, "WSAGetLastError", 0n);
}
else {
module_fn_83(p_t, "sysListen", 2n, 50n);
module_fn_83(p_t, "sysConnect", 3n, 42n);
module_fn_83(p_t, "sysName", 3n, 51n);
module_fn_83(p_t, "sysSend", 6n, 44n);
module_fn_83(p_t, "sysPoll", 3n, 7n);
module_fn_83(p_t, "sysFlags", 3n, 72n);
module_fn_83(p_t, "sysOption", 5n, 55n);
}
}
function module_fn_102(p_t, p_out, p_paths) {
let v1871 = module_fn_237(p_paths, " ");
let v1872 = v1871;
let v1873 = 0n;
while (true) {
let v1874 = module_fn_234(v1872);
if (!((v1873<v1874))) break;
let v1876 = module_fn_236(v1872, v1873);
let v1877 = v1876;
let v1878 = g_kit(p_t, v1877);
let v1879 = v1878;
let v1880 = rt_dictionary();
let v1881 = v1880;
let v1882 = 0n;
while (true) {
let v1883 = rt_bytes(v1879);
if (!((v1882<v1883))) break;
let v1885 = rt_byteAt(v1879, v1882);
let v1886 = rt_digits(v1885);
let v1887 = g_key("hex", v1886);
let v1888 = rt_lookup(p_t, v1887);
rt_pushText(v1881, v1888);
let v1889 = rt_add(v1882, 1n);
v1882 = v1889;
}
let v1890 = module_fn_77(p_t);
let v1891 = rt_digits(v1890);
let v1892 = rt_concat("asset", v1891);
let v1893 = v1892;
module_fn_79(p_t, v1893, 0n, "");
module_fn_54(p_t, "488d05", v1893, true);
module_fn_51(p_t, "c3");
module_fn_53(p_t, v1893);
let v1894 = rt_finish(v1881);
let v1895 = rt_concat(v1894, "00");
module_fn_51(p_t, v1895);
let v1896 = g_cat("if rt_eq(file,ptr(\"", v1877, "\")) { return ");
rt_pushText(p_out, v1896);
let v1897 = rt_concat(v1893, "(); }\n");
rt_pushText(p_out, v1897);
let v1898 = rt_add(v1873, 1n);
v1873 = v1898;
}
}
function module_fn_103(p_t, p_app) {
let v1901 = rt_dictionary();
let v1902 = v1901;
rt_pushText(v1902, "fn bundled(file: Int) -> Int {\n");
let v1903 = rt_hasKey(p_app, "kitResource");
if (v1903) {
let v1905 = "full";
let v1906 = rt_hasKey(p_app, "standalone");
if (v1906) {
v1905 = "standalone";
}
let v1908 = g_cat("if rt_eq(file,ptr(\"gran/profile\")) { return ptr(\"", v1905, "\"); }\n");
rt_pushText(v1902, v1908);
let v1909 = 0n;
while (true) {
if (!((v1909<256n))) break;
let v1911 = rt_digits(v1909);
let v1912 = g_key("hex", v1911);
let v1913 = module_fn_47(v1909);
rt_put(p_t, v1912, v1913);
let v1914 = rt_add(v1909, 1n);
v1909 = v1914;
}
module_fn_102(p_t, v1902, "selfhost/bare/linux_async.gran selfhost/bare/windows_async.gran selfhost/bare/offline.gran");
module_fn_102(p_t, v1902, "selfhost/bare/hashes.gran selfhost/bare/aes.gran selfhost/bare/limbs.gran selfhost/bare/curves.gran selfhost/bare/rsa.gran selfhost/bare/x509.gran selfhost/bare/tls_client.gran selfhost/bare/tls_sign.gran");
module_fn_102(p_t, v1902, "selfhost/bare/tls.gran selfhost/bare/tls_server.gran selfhost/bare/plain.gran selfhost/std/https.gran");
module_fn_102(p_t, v1902, "selfhost/bare/linux_fetch.gran selfhost/bare/linux_transport.gran selfhost/bare/wire_http.gran");
module_fn_102(p_t, v1902, "selfhost/bare/database.gran selfhost/bare/connections.gran selfhost/bare/channels.gran selfhost/bare/redis.gran");
module_fn_102(p_t, v1902, "selfhost/compiler.gran selfhost/project.gran selfhost/elf.gran selfhost/machine.gran");
module_fn_102(p_t, v1902, "selfhost/image.gran selfhost/freestanding.gran selfhost/bare/core.gran selfhost/bare/http.gran");
module_fn_102(p_t, v1902, "selfhost/bare/linux.gran selfhost/bare/linux_socket.gran selfhost/bare/numeric.gran selfhost/bare/streams.gran");
module_fn_102(p_t, v1902, "selfhost/bare/tasks.gran selfhost/bare/windows.gran selfhost/bare/windows_fetch.gran selfhost/bare/windows_socket.gran");
module_fn_102(p_t, v1902, "selfhost/std/sql.gran selfhost/std/kv.gran selfhost/std/algorithms.gran selfhost/std/async_io.gran selfhost/std/async_redis.gran selfhost/std/channel.gran selfhost/std/console.gran");
module_fn_102(p_t, v1902, "selfhost/std/csv.gran selfhost/std/desktop.gran selfhost/std/files.gran selfhost/std/graphs.gran");
module_fn_102(p_t, v1902, "selfhost/std/http.gran selfhost/std/http_stream.gran selfhost/std/json.gran selfhost/std/lists.gran");
module_fn_102(p_t, v1902, "selfhost/std/network.gran selfhost/std/numbers.gran selfhost/std/parallel.gran selfhost/std/redis.gran");
module_fn_102(p_t, v1902, "selfhost/std/server.gran selfhost/std/sqlite.gran selfhost/std/streams.gran selfhost/std/strings.gran");
module_fn_102(p_t, v1902, "selfhost/std/structures.gran selfhost/std/ws.gran granlang/core.js granlang/browser.js");
module_fn_102(p_t, v1902, "selfhost/values.js selfhost/wire.js");
}
rt_pushText(v1902, "return 0;\n}\n");
let v1915 = rt_finish(v1902);
return v1915;
}
function module_fn_104(p_t) {
module_fn_79(p_t, "wordAnd", 2n, "4889f84821f0c3");
module_fn_79(p_t, "wordOr", 2n, "4889f84809f0c3");
module_fn_79(p_t, "wordAdd", 2n, "488d0437c3");
module_fn_79(p_t, "wordSub", 2n, "4889f84829f0c3");
module_fn_79(p_t, "wordMul", 2n, "4889f8480fafc6c3");
module_fn_79(p_t, "shiftR", 2n, "4889f84889f148d3e8c3");
module_fn_79(p_t, "shiftL", 2n, "4889f84889f148d3e0c3");
module_fn_79(p_t, "ror32", 2n, "89f889f1d3c8c3");
module_fn_79(p_t, "ror64", 2n, "4889f889f148d3c8c3");
module_fn_79(p_t, "swap64", 1n, "4889f8480fc8c3");
module_fn_79(p_t, "swap32", 1n, "89f80fc8c3");
module_fn_79(p_t, "get32", 1n, "8b07c3");
module_fn_79(p_t, "put32", 2n, "8937c3");
}
function module_fn_105(p_t) {
module_fn_79(p_t, "macWord", 4n, "4889f048f7e24801c84883d2004803074883d2004889074889d0c3");
module_fn_79(p_t, "adcWord", 4n, "480fbae1004811d64889370f92c00fb6c0c3");
module_fn_79(p_t, "sbbWord", 4n, "480fbae1004819d64889370f92c00fb6c0c3");
module_fn_79(p_t, "cpuFlags", 0n, "53b8010000000fa289c85bc3");
module_fn_79(p_t, "aesAssist", 1n, "f30f6f07660f3adfc000660f70c0ff660f7ec0c3");
module_fn_79(p_t, "aesRound", 2n, "f30f6f07f30f6f0e660f38dcc1f30f7f07c3");
module_fn_79(p_t, "aesLast", 2n, "f30f6f07f30f6f0e660f38ddc1f30f7f07c3");
module_fn_79(p_t, "carryless", 3n, "66480f6ec666480f6eca660f3a44c100f30f7f07c3");
}
function module_fn_106(p_t, p_start, p_client) {
module_fn_105(p_t);
let v1922 = rt_hasKey(p_t, "imports");
if (v1922) {
module_fn_86(p_t, "bcrypt.dll");
module_fn_85(p_t, "BCryptGenRandom", 4n);
}
else {
module_fn_83(p_t, "sysRandom", 3n, 318n);
}
let v1925 = "tls aes limbs curves rsa";
let v1926 = p_client;
if (v1926) {
let v1927 = rt_hasKey(p_t, "imports");
v1926 = v1927; }
if (v1926) {
let v1929 = rt_concat(v1925, " x509 tls_client");
v1925 = v1929;
let v1930 = rt_hasKey(p_t, "withListener");
if (v1930) {
let v1932 = rt_concat(v1925, " tls_sign");
v1925 = v1932;
}
}
else {
if (p_client) {
rt_put(p_t, "clientHelper", "yes");
rt_put(p_t, "library", "libc.so.6");
rt_put(p_t, "symbols", "0");
module_fn_83(p_t, "sysConnect", 3n, 42n);
module_fn_83(p_t, "sysPoll", 3n, 7n);
module_fn_83(p_t, "sysFlags", 3n, 72n);
module_fn_83(p_t, "sysOption", 5n, 55n);
module_fn_95(p_t, "getaddrinfo", 4n);
module_fn_95(p_t, "freeaddrinfo", 1n);
let v1934 = rt_concat(v1925, " x509 tls_client");
v1925 = v1934;
}
else {
let v1936 = rt_concat(v1925, " tls_sign");
v1925 = v1936;
}
}
let v1937 = "fn tlsRandom() -> Int { let p=text(32); if sysRandom(p,32,0)!=32 { return 0; } return p; }";
let v1938 = rt_hasKey(p_t, "imports");
if (v1938) {
v1937 = "fn tlsRandom() -> Int { let p=text(32); if BCryptGenRandom(0,p,32,2)!=0 { return 0; } return p; }";
}
g_lex(p_t, "entropy", v1937);
let v1940 = g_scan(p_t, "entropy", "", p_start, false);
let v1941 = v1940;
let v1942 = module_fn_237(v1925, " ");
let v1943 = v1942;
let v1944 = 0n;
while (true) {
let v1945 = module_fn_234(v1943);
if (!((v1944<v1945))) break;
let v1947 = module_fn_236(v1943, v1944);
let v1948 = g_cat("selfhost/bare/", v1947, ".gran");
let v1949 = v1948;
let v1950 = g_kit(p_t, v1949);
g_lex(p_t, v1949, v1950);
let v1951 = g_scan(p_t, v1949, "", v1941, false);
v1941 = v1951;
let v1952 = rt_add(v1944, 1n);
v1944 = v1952;
}
return v1941;
}
function module_fn_107(p_t) {
let v1955 = rt_dictionary();
let v1956 = v1955;
let v1957 = rt_lookup(p_t, "sourceRoot");
rt_put(v1956, "sourceRoot", v1957);
rt_put(v1956, "freestanding", "yes");
rt_put(v1956, "transport", "yes");
module_fn_55(v1956);
let v1958 = module_fn_108(v1956);
let v1959 = v1958;
let v1960 = rt_bytes(v1959);
let v1961 = rt_div(v1960, 2n);
let v1962 = module_fn_76(v1961);
let v1963 = g_cat("b8", v1962, "c3");
module_fn_79(p_t, "transportSize", 0n, v1963);
module_fn_79(p_t, "transportAddress", 0n, "488d0501000000c3");
module_fn_51(p_t, v1959);
}
function module_fn_108(p_app) {
let v1966 = rt_dictionary();
let v1967 = v1966;
let v1968 = rt_lookup(p_app, "imageOS");
let v1969 = rt_eq(v1968, "--windows-x64");
rt_put(v1967, "raw", "yes");
let v1970 = rt_lookup(p_app, "sourceRoot");
rt_put(v1967, "sourceRoot", v1970);
rt_put(v1967, "machine", "yes");
rt_put(v1967, "image", "yes");
rt_put(v1967, "counter", "0");
let v1971 = module_fn_77(p_app);
let v1972 = rt_digits(v1971);
rt_put(v1967, "pc64", v1972);
rt_put(v1967, "fixups", "0");
module_fn_53(v1967, "bareEntry");
module_fn_51(v1967, "4989e44883e4f031ed");
module_fn_54(v1967, "e8", "g_reserve", true);
module_fn_51(v1967, "4989c74c89e7");
module_fn_54(v1967, "e8", "g_setup", true);
let v1973 = rt_hasKey(p_app, "transport");
if (v1973) {
module_fn_54(v1967, "e8", "g_transferMain", true);
}
else {
let v1976 = rt_lookup(p_app, "address:g_main");
module_fn_52(v1967, "appMain", v1976);
module_fn_54(v1967, "e8", "appMain", true);
}
module_fn_54(v1967, "e8", "g_dispatch", true);
let v1977 = rt_hasKey(p_app, "serverHost");
let v1978 = v1977;
if (!v1978) {
let v1979 = rt_hasKey(p_app, "httpHost");
v1978 = v1979; }
let v1980 = v1978;
if (!v1980) {
let v1981 = rt_hasKey(p_app, "networkHost");
v1980 = v1981; }
let v1982 = v1980;
if (!v1982) {
let v1983 = rt_hasKey(p_app, "downloadHost");
v1982 = v1983; }
let v1984 = v1982;
if (!v1984) {
let v1985 = rt_hasKey(p_app, "redisHost");
v1984 = v1985; }
if (v1984) {
module_fn_54(v1967, "e8", "g_shutdownConnections", true);
}
module_fn_51(v1967, "31ff");
module_fn_54(v1967, "e8", "g_stop", true);
module_fn_51(v1967, "0f0b");
module_fn_82(v1967);
module_fn_104(v1967);
let v1987 = "selfhost/bare/linux.gran";
let v1988 = rt_hasKey(p_app, "networkHost");
let v1989 = v1988;
if (!v1989) {
let v1990 = rt_hasKey(p_app, "downloadHost");
v1989 = v1990; }
let v1991 = v1989;
if (!v1991) {
let v1992 = rt_hasKey(p_app, "httpHost");
v1991 = v1992; }
let v1993 = v1991;
let v1994 = rt_hasKey(p_app, "standalone");
let v1995 = v1994;
if (v1995) {
let v1996 = rt_hasKey(p_app, "sqliteHost");
v1995 = v1996; }
if (v1995) {
rt_fail("--standalone excludes the system SQLite engine. Use sql or kv for standalone storage or omit --standalone.");
}
let v1998 = rt_hasKey(p_app, "standalone");
let v1999 = (!v1998);
if (v1999) {
let v2000 = rt_hasKey(p_app, "fetchHost");
let v2001 = v2000;
if (!v2001) {
v2001 = v1993; }
v1999 = v2001; }
if (v1999) {
rt_put(v1967, "fetchHost", "yes");
}
let v2003 = v1993;
if (v2003) {
let v2004 = rt_hasKey(v1967, "fetchHost");
v2003 = v2004; }
if (v2003) {
rt_put(v1967, "remote", "yes");
}
if (v1969) {
module_fn_87(v1967);
v1987 = "selfhost/bare/windows.gran";
}
else {
module_fn_84(v1967);
}
let v2008 = "selfhost/bare/core.gran";
let v2009 = g_kit(v1967, v2008);
let v2010 = module_fn_103(v1967, p_app);
let v2011 = g_cat(v2009, "\n", v2010);
g_lex(v1967, v2008, v2011);
let v2012 = g_scan(v1967, v2008, "", 0n, false);
let v2013 = v2012;
let v2014 = "selfhost/bare/numeric.gran";
let v2015 = g_kit(v1967, v2014);
g_lex(v1967, v2014, v2015);
let v2016 = g_scan(v1967, v2014, "", v2013, false);
let v2017 = v2016;
let v2018 = "selfhost/bare/hashes.gran";
let v2019 = g_kit(v1967, v2018);
g_lex(v1967, v2018, v2019);
let v2020 = g_scan(v1967, v2018, "", v2017, false);
let v2021 = v2020;
let v2022 = "selfhost/bare/tasks.gran";
let v2023 = g_kit(v1967, v2022);
let v2024 = v2023;
let v2025 = (!v1993);
if (v2025) {
let v2026 = rt_hasKey(p_app, "serverHost");
v2025 = (!v2026); }
let v2027 = v2025;
if (v2027) {
let v2028 = rt_hasKey(p_app, "redisHost");
v2027 = (!v2028); }
if (v2027) {
let v2030 = rt_concat(v2024, "\nfn progressIO() -> Bool { return false; }\n");
v2024 = v2030;
}
g_lex(v1967, v2022, v2024);
let v2031 = g_scan(v1967, v2022, "", v2021, false);
let v2032 = v2031;
let v2033 = g_kit(v1967, v1987);
g_lex(v1967, v1987, v2033);
let v2034 = g_scan(v1967, v1987, "", v2032, false);
let v2035 = v2034;
let v2036 = rt_hasKey(p_app, "transport");
let v2037 = v2036;
if (!v2037) {
let v2038 = v1969;
if (v2038) {
let v2039 = rt_hasKey(v1967, "fetchHost");
v2038 = v2039; }
v2037 = v2038; }
let v2040 = v2037;
if (!v2040) {
v2040 = v1993; }
let v2041 = v2040;
if (!v2041) {
let v2042 = rt_hasKey(p_app, "serverHost");
v2041 = v2042; }
let v2043 = v2041;
if (!v2043) {
let v2044 = rt_hasKey(p_app, "redisHost");
v2043 = v2044; }
if (v2043) {
let v2046 = "selfhost/bare/wire_http.gran";
let v2047 = g_kit(v1967, v2046);
g_lex(v1967, v2046, v2047);
let v2048 = g_scan(v1967, v2046, "", v2035, false);
v2035 = v2048;
}
let v2049 = rt_hasKey(p_app, "transport");
if (v2049) {
let v2051 = module_fn_106(v1967, v2035, true);
v2035 = v2051;
let v2052 = "selfhost/bare/linux_transport.gran";
let v2053 = g_kit(v1967, v2052);
g_lex(v1967, v2052, v2053);
let v2054 = g_scan(v1967, v2052, "", v2035, false);
v2035 = v2054;
}
else {
let v2055 = rt_hasKey(v1967, "fetchHost");
if (v2055) {
let v2057 = "selfhost/bare/windows_fetch.gran";
if ((!v1969)) {
module_fn_107(v1967);
v2057 = "selfhost/bare/linux_fetch.gran";
}
else {
let v2060 = rt_hasKey(p_app, "tlsHost");
if (v2060) {
rt_put(v1967, "withListener", "yes");
}
let v2062 = module_fn_106(v1967, v2035, true);
v2035 = v2062;
module_fn_101(v1967, true);
let v2063 = "selfhost/bare/windows_socket.gran";
let v2064 = g_kit(v1967, v2063);
g_lex(v1967, v2063, v2064);
let v2065 = g_scan(v1967, v2063, "", v2035, false);
v2035 = v2065;
}
let v2066 = g_kit(v1967, v2057);
g_lex(v1967, v2057, v2066);
let v2067 = g_scan(v1967, v2057, "", v2035, false);
v2035 = v2067;
}
}
let v2068 = rt_hasKey(p_app, "standalone");
let v2069 = v2068;
if (v2069) {
let v2070 = rt_hasKey(p_app, "fetchHost");
v2069 = v2070; }
if (v2069) {
let v2072 = "fn rt_hostFetch(url: Int) -> Int { let r=rt_dictionary(); rt_put(r,ptr(\"error\"),ptr(\"online fetch disabled by --standalone\")); return r; }";
g_lex(v1967, "standalone", v2072);
let v2073 = g_scan(v1967, "standalone", "", v2035, false);
v2035 = v2073;
}
let v2074 = rt_hasKey(p_app, "sqliteHost");
if (v2074) {
module_fn_96(v1967, v1969);
let v2076 = "selfhost/bare/database.gran";
let v2077 = g_kit(v1967, v2076);
g_lex(v1967, v2076, v2077);
let v2078 = g_scan(v1967, v2076, "", v2035, false);
v2035 = v2078;
}
let v2079 = rt_hasKey(p_app, "streamsHost");
if (v2079) {
let v2081 = "selfhost/bare/streams.gran";
let v2082 = g_kit(v1967, v2081);
g_lex(v1967, v2081, v2082);
let v2083 = g_scan(v1967, v2081, "", v2035, false);
v2035 = v2083;
}
let v2084 = rt_hasKey(p_app, "serverHost");
let v2085 = v2084;
if (!v2085) {
let v2086 = rt_hasKey(p_app, "httpHost");
v2085 = v2086; }
let v2087 = v2085;
if (!v2087) {
let v2088 = rt_hasKey(p_app, "networkHost");
v2087 = v2088; }
let v2089 = v2087;
if (!v2089) {
let v2090 = rt_hasKey(p_app, "downloadHost");
v2089 = v2090; }
let v2091 = v2089;
if (!v2091) {
let v2092 = rt_hasKey(p_app, "redisHost");
v2091 = v2092; }
if (v2091) {
let v2094 = (!v1969);
if (!v2094) {
let v2095 = rt_hasKey(v1967, "fetchHost");
v2094 = (!v2095); }
if (v2094) {
module_fn_101(v1967, v1969);
}
let v2097 = "selfhost/bare/http.gran";
let v2098 = g_kit(v1967, v2097);
g_lex(v1967, v2097, v2098);
let v2099 = g_scan(v1967, v2097, "", v2035, false);
v2035 = v2099;
let v2100 = "selfhost/bare/plain.gran";
let v2101 = rt_hasKey(p_app, "tlsHost");
if (v2101) {
let v2103 = (!v1969);
if (!v2103) {
let v2104 = rt_hasKey(v1967, "fetchHost");
v2103 = (!v2104); }
if (v2103) {
let v2106 = module_fn_106(v1967, v2035, false);
v2035 = v2106;
}
v2100 = "selfhost/bare/tls_server.gran";
}
let v2107 = g_kit(v1967, v2100);
g_lex(v1967, v2100, v2107);
let v2108 = g_scan(v1967, v2100, "", v2035, false);
v2035 = v2108;
let v2109 = "selfhost/bare/connections.gran";
let v2110 = g_kit(v1967, v2109);
g_lex(v1967, v2109, v2110);
let v2111 = g_scan(v1967, v2109, "", v2035, false);
v2035 = v2111;
let v2112 = "selfhost/bare/offline.gran";
let v2113 = rt_hasKey(v1967, "remote");
if (v2113) {
v2112 = "selfhost/bare/linux_async.gran";
if (v1969) {
v2112 = "selfhost/bare/windows_async.gran";
}
}
let v2116 = g_kit(v1967, v2112);
g_lex(v1967, v2112, v2116);
let v2117 = g_scan(v1967, v2112, "", v2035, false);
v2035 = v2117;
let v2118 = "selfhost/bare/channels.gran";
let v2119 = g_kit(v1967, v2118);
g_lex(v1967, v2118, v2119);
let v2120 = g_scan(v1967, v2118, "", v2035, false);
v2035 = v2120;
let v2121 = rt_hasKey(p_app, "redisHost");
if (v2121) {
let v2123 = "selfhost/bare/redis.gran";
let v2124 = g_kit(v1967, v2123);
g_lex(v1967, v2123, v2124);
let v2125 = g_scan(v1967, v2123, "", v2035, false);
v2035 = v2125;
}
let v2126 = "selfhost/bare/linux_socket.gran";
if (v1969) {
v2126 = "selfhost/bare/windows_socket.gran";
}
let v2128 = (!v1969);
if (!v2128) {
let v2129 = rt_hasKey(v1967, "fetchHost");
v2128 = (!v2129); }
if (v2128) {
let v2131 = g_kit(v1967, v2126);
g_lex(v1967, v2126, v2131);
let v2132 = g_scan(v1967, v2126, "", v2035, false);
v2035 = v2132;
}
}
let v2133 = rt_digits(v2035);
rt_put(v1967, "count", v2133);
let v2134 = 0n;
while (true) {
if (!((v2134<v2035))) break;
let v2136 = rt_digits(v2134);
let v2137 = g_key("function", v2136);
let v2138 = rt_lookup(v1967, v2137);
let v2139 = v2138;
let v2140 = rt_bytes(v2139);
let v2141 = (v2140>3n);
if (v2141) {
let v2142 = rt_cut(v2139, 0n, 3n);
v2141 = rt_eq(v2142, "rt_"); }
if (v2141) {
let v2144 = rt_bytes(v2139);
let v2145 = rt_cut(v2139, 3n, v2144);
let v2146 = rt_concat("gran_", v2145);
module_fn_53(v1967, v2146);
}
g_body(v1967, v2139);
let v2147 = rt_add(v2134, 1n);
v2134 = v2147;
}
let v2148 = rt_dictionary();
let v2149 = v2148;
let v2150 = "";
if (v1969) {
let v2152 = module_fn_93(v1967, v2149);
v2150 = v2152;
}
else {
let v2153 = rt_hasKey(v1967, "library");
if (v2153) {
let v2155 = module_fn_100(v1967, v2149);
v2150 = v2155;
}
else {
module_fn_94(v1967, v2149);
}
}
module_fn_58(p_app, v1967, v2149);
module_fn_58(v1967, v1967, v2149);
rt_pushText(v2149, v2150);
let v2157 = rt_finish(v2149);
return v2157;
}
function g_standaloneDriver() {
let v2160 = rt_runtimeFree();
if (v2160) {
let v2162 = rt_resource("gran/profile");
return rt_eq(v2162, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v2165 = rt_lookup(p_t, "sourceRoot");
let v2166 = v2165;
if (rt_eq(v2166, "")) {
let v2168 = rt_resource(p_path);
return v2168;
}
let v2169 = g_cat(v2166, "/", p_path);
let v2170 = rt_readText(v2169);
let v2171 = v2170;
let v2172 = rt_dictionary();
let v2173 = v2172;
let v2174 = 0n;
let v2175 = 0n;
while (true) {
let v2176 = rt_bytes(v2171);
if (!((v2175<v2176))) break;
let v2178 = rt_byteAt(v2171, v2175);
let v2179 = (v2178==13n);
if (v2179) {
let v2180 = rt_add(v2175, 1n);
let v2181 = rt_byteAt(v2171, v2180);
v2179 = (v2181==10n); }
if (v2179) {
let v2183 = rt_cut(v2171, v2174, v2175);
rt_pushText(v2173, v2183);
let v2184 = rt_add(v2175, 1n);
v2174 = v2184;
}
let v2185 = rt_add(v2175, 1n);
v2175 = v2185;
}
if ((v2174==0n)) {
return v2171;
}
let v2187 = rt_cut(v2171, v2174, v2175);
rt_pushText(v2173, v2187);
let v2188 = rt_finish(v2173);
return v2188;
}
function g_x64(p_t) {
let v2191 = rt_lookup(p_t, "machine");
let v2192 = rt_eq(v2191, "yes");
if (v2192) {
let v2193 = g_parsingTemplate(p_t);
v2192 = (!v2193); }
return v2192;
}
function g_cat(p_a, p_b, p_c) {
let v2196 = rt_concat(p_a, p_b);
let v2197 = rt_concat(v2196, p_c);
return v2197;
}
function g_key(p_a, p_b) {
let v2200 = g_cat(p_a, ":", p_b);
return v2200;
}
function g_digit(p_b) {
let v2203 = (p_b>=48n);
if (v2203) {
v2203 = (p_b<=57n); }
return v2203;
}
function g_letter(p_b) {
let v2206 = (p_b==95n);
if (!v2206) {
let v2207 = (p_b>=65n);
if (v2207) {
v2207 = (p_b<=90n); }
v2206 = v2207; }
let v2208 = v2206;
if (!v2208) {
let v2209 = (p_b>=97n);
if (v2209) {
v2209 = (p_b<=122n); }
v2208 = v2209; }
return v2208;
}
function g_withinLimit(p_s, p_limit) {
let v2212 = rt_bytes(p_s);
let v2213 = (v2212>1n);
if (v2213) {
let v2214 = rt_byteAt(p_s, 0n);
v2213 = (v2214==48n); }
if (v2213) {
return false;
}
let v2216 = rt_bytes(p_s);
let v2217 = rt_bytes(p_limit);
if ((v2216!=v2217)) {
let v2219 = rt_bytes(p_s);
let v2220 = rt_bytes(p_limit);
return (v2219<v2220);
}
let v2221 = 0n;
while (true) {
let v2222 = rt_bytes(p_s);
if (!((v2221<v2222))) break;
let v2224 = rt_byteAt(p_s, v2221);
let v2225 = rt_byteAt(p_limit, v2221);
if ((v2224!=v2225)) {
let v2227 = rt_byteAt(p_s, v2221);
let v2228 = rt_byteAt(p_limit, v2221);
return (v2227<v2228);
}
let v2229 = rt_add(v2221, 1n);
v2221 = v2229;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v2232 = rt_digits(p_line);
let v2233 = g_key(p_file, v2232);
let v2234 = rt_digits(p_col);
let v2235 = g_key(v2233, v2234);
return v2235;
}
function g_lex(p_t, p_file, p_source) {
let v2238 = 0n;
let v2239 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v2239, "")) {
let v2241 = rt_lookup(p_t, "nextToken");
let v2242 = rt_number(v2241);
v2238 = v2242;
}
let v2243 = v2238;
let v2244 = 1n;
let v2245 = 0n;
let v2246 = 0n;
let v2247 = rt_bytes(p_source);
let v2248 = v2247;
while (true) {
if (!((v2246<v2248))) break;
let v2250 = rt_byteAt(p_source, v2246);
let v2251 = v2250;
let v2252 = v2246;
let v2253 = rt_add(v2246, 1n);
v2246 = v2253;
if ((v2251==10n)) {
let v2255 = rt_add(v2244, 1n);
v2244 = v2255;
v2245 = v2246;
}
else {
let v2256 = (v2251==47n);
if (v2256) {
let v2257 = rt_byteAt(p_source, v2246);
v2256 = (v2257==47n); }
if (v2256) {
while (true) {
let v2259 = (v2246<v2248);
if (v2259) {
let v2260 = rt_byteAt(p_source, v2246);
v2259 = (v2260!=10n); }
if (!(v2259)) break;
let v2262 = rt_add(v2246, 1n);
v2246 = v2262;
}
}
else {
let v2263 = (v2251!=32n);
if (v2263) {
v2263 = (v2251!=13n); }
let v2264 = v2263;
if (v2264) {
v2264 = (v2251!=9n); }
if (v2264) {
let v2266 = rt_sub(v2252, v2245);
let v2267 = rt_add(v2266, 1n);
let v2268 = g_location(p_file, v2244, v2267);
let v2269 = v2268;
let v2270 = g_letter(v2251);
if (v2270) {
while (true) {
let v2272 = rt_byteAt(p_source, v2246);
let v2273 = g_letter(v2272);
let v2274 = v2273;
if (!v2274) {
let v2275 = rt_byteAt(p_source, v2246);
let v2276 = g_digit(v2275);
v2274 = v2276; }
if (!(v2274)) break;
let v2278 = rt_add(v2246, 1n);
v2246 = v2278;
}
}
else {
let v2279 = g_digit(v2251);
if (v2279) {
while (true) {
let v2281 = rt_byteAt(p_source, v2246);
let v2282 = g_digit(v2281);
if (!(v2282)) break;
let v2284 = rt_add(v2246, 1n);
v2246 = v2284;
}
let v2285 = rt_cut(p_source, v2252, v2246);
let v2286 = v2285;
let v2287 = rt_byteAt(p_source, v2246);
let v2288 = v2287;
let v2289 = (v2288==46n);
if (!v2289) {
v2289 = (v2288==101n); }
let v2290 = v2289;
if (!v2290) {
v2290 = (v2288==69n); }
let v2291 = v2290;
if (!v2291) {
v2291 = (v2288==102n); }
if (v2291) {
let v2293 = rt_bytes(v2286);
let v2294 = (v2293>1n);
if (v2294) {
v2294 = (v2251==48n); }
if (v2294) {
let v2296 = rt_concat(v2269, ": leading zero");
rt_fail(v2296);
}
if ((v2288==46n)) {
let v2298 = rt_add(v2246, 1n);
v2246 = v2298;
let v2299 = rt_byteAt(p_source, v2246);
let v2300 = g_digit(v2299);
if ((!v2300)) {
let v2302 = rt_concat(v2269, ": expected decimal digits");
rt_fail(v2302);
}
while (true) {
let v2303 = rt_byteAt(p_source, v2246);
let v2304 = g_digit(v2303);
if (!(v2304)) break;
let v2306 = rt_add(v2246, 1n);
v2246 = v2306;
}
}
let v2307 = rt_byteAt(p_source, v2246);
let v2308 = (v2307==101n);
if (!v2308) {
let v2309 = rt_byteAt(p_source, v2246);
v2308 = (v2309==69n); }
if (v2308) {
let v2311 = rt_add(v2246, 1n);
v2246 = v2311;
let v2312 = rt_byteAt(p_source, v2246);
let v2313 = (v2312==43n);
if (!v2313) {
let v2314 = rt_byteAt(p_source, v2246);
v2313 = (v2314==45n); }
if (v2313) {
let v2316 = rt_add(v2246, 1n);
v2246 = v2316;
}
let v2317 = rt_byteAt(p_source, v2246);
let v2318 = g_digit(v2317);
if ((!v2318)) {
let v2320 = rt_concat(v2269, ": expected exponent digits");
rt_fail(v2320);
}
while (true) {
let v2321 = rt_byteAt(p_source, v2246);
let v2322 = g_digit(v2321);
if (!(v2322)) break;
let v2324 = rt_add(v2246, 1n);
v2246 = v2324;
}
}
let v2325 = rt_cut(p_source, v2252, v2246);
let v2326 = v2325;
if ((v2288==102n)) {
let v2328 = rt_concat(v2326, ".0");
v2326 = v2328;
}
let v2329 = "F64";
let v2330 = rt_byteAt(p_source, v2246);
if ((v2330==102n)) {
let v2332 = rt_add(v2246, 3n);
if ((v2332>v2248)) {
let v2334 = rt_concat(v2269, ": invalid float width");
rt_fail(v2334);
}
let v2335 = rt_add(v2246, 3n);
let v2336 = rt_cut(p_source, v2246, v2335);
let v2337 = v2336;
if (rt_eq(v2337, "f32")) {
v2329 = "F32";
}
else {
if (!rt_eq(v2337, "f64")) {
let v2340 = rt_concat(v2269, ": invalid float width");
rt_fail(v2340);
}
}
let v2341 = rt_add(v2246, 3n);
v2246 = v2341;
}
let v2342 = rt_finiteLiteral(v2326, rt_eq(v2329, "F32"));
if ((!v2342)) {
let v2344 = rt_concat(v2329, " literal");
let v2345 = g_cat(v2269, ": overflowing ", v2344);
rt_fail(v2345);
}
let v2346 = rt_cut(p_source, v2252, v2246);
let v2347 = v2346;
let v2348 = g_key("floatKind", v2347);
rt_put(p_t, v2348, v2329);
let v2349 = g_key("floatValue", v2347);
rt_put(p_t, v2349, v2326);
}
else {
if ((v2288==117n)) {
let v2351 = rt_add(v2246, 1n);
v2246 = v2351;
let v2352 = rt_byteAt(p_source, v2246);
if ((v2352==56n)) {
let v2354 = rt_add(v2246, 1n);
v2246 = v2354;
let v2355 = g_withinLimit(v2286, "255");
if ((!v2355)) {
let v2357 = rt_concat(v2269, ": invalid Byte literal");
rt_fail(v2357);
}
}
else {
let v2358 = g_withinLimit(v2286, "18446744073709551615");
if ((!v2358)) {
let v2360 = rt_concat(v2269, ": invalid UInt literal");
rt_fail(v2360);
}
}
}
else {
let v2361 = rt_integerLiteral(v2286);
if ((!v2361)) {
let v2363 = rt_concat(v2269, ": invalid or out-of-range Int literal");
rt_fail(v2363);
}
}
}
}
else {
if ((v2251==34n)) {
while (true) {
let v2365 = (v2246<v2248);
if (v2365) {
let v2366 = rt_byteAt(p_source, v2246);
v2365 = (v2366!=34n); }
if (!(v2365)) break;
let v2368 = rt_byteAt(p_source, v2246);
let v2369 = v2368;
if ((v2369<32n)) {
let v2371 = rt_concat(v2269, ": control character or newline in string");
rt_fail(v2371);
}
if ((v2369==92n)) {
let v2373 = rt_add(v2246, 1n);
v2246 = v2373;
let v2374 = rt_byteAt(p_source, v2246);
let v2375 = v2374;
let v2376 = (v2375!=92n);
if (v2376) {
v2376 = (v2375!=34n); }
let v2377 = v2376;
if (v2377) {
v2377 = (v2375!=110n); }
let v2378 = v2377;
if (v2378) {
v2378 = (v2375!=114n); }
let v2379 = v2378;
if (v2379) {
v2379 = (v2375!=116n); }
if (v2379) {
let v2381 = rt_concat(v2269, ": unsupported escape");
rt_fail(v2381);
}
}
let v2382 = rt_add(v2246, 1n);
v2246 = v2382;
}
if ((v2246==v2248)) {
let v2384 = rt_concat(v2269, ": unterminated string");
rt_fail(v2384);
}
let v2385 = rt_add(v2246, 1n);
v2246 = v2385;
}
else {
let v2387 = (v2251>127n);
if (!v2387) {
v2387 = (v2251==0n); }
if (v2387) {
let v2389 = rt_concat(v2269, ": invalid character outside string");
rt_fail(v2389);
}
let v2390 = (v2246<v2248);
if (v2390) {
let v2391 = rt_byteAt(p_source, v2246);
v2390 = (v2391<128n); }
if (v2390) {
let v2393 = rt_add(v2246, 1n);
let v2394 = rt_cut(p_source, v2252, v2393);
let v2395 = v2394;
let v2396 = rt_eq(v2395, "==");
if (!v2396) {
v2396 = rt_eq(v2395, "!="); }
let v2397 = v2396;
if (!v2397) {
v2397 = rt_eq(v2395, "<="); }
let v2398 = v2397;
if (!v2398) {
v2398 = rt_eq(v2395, ">="); }
let v2399 = v2398;
if (!v2399) {
v2399 = rt_eq(v2395, "->"); }
let v2400 = v2399;
if (!v2400) {
v2400 = rt_eq(v2395, "=>"); }
let v2401 = v2400;
if (!v2401) {
v2401 = rt_eq(v2395, "::"); }
let v2402 = v2401;
if (!v2402) {
v2402 = rt_eq(v2395, "+="); }
let v2403 = v2402;
if (!v2403) {
v2403 = rt_eq(v2395, "-="); }
let v2404 = v2403;
if (!v2404) {
v2404 = rt_eq(v2395, "*="); }
let v2405 = v2404;
if (!v2405) {
v2405 = rt_eq(v2395, "&&"); }
let v2406 = v2405;
if (!v2406) {
v2406 = rt_eq(v2395, "||"); }
if (v2406) {
let v2408 = rt_add(v2246, 1n);
v2246 = v2408;
}
}
}
}
}
let v2409 = rt_cut(p_source, v2252, v2246);
let v2410 = v2409;
let v2411 = rt_eq(v2410, "::");
if (v2411) {
v2411 = (v2238>v2243); }
if (v2411) {
let v2413 = rt_sub(v2238, 1n);
let v2414 = rt_digits(v2413);
let v2415 = rt_lookup(p_t, v2414);
let v2416 = g_key("uses", v2415);
rt_put(p_t, v2416, "yes");
}
let v2417 = rt_lookup(p_t, "debugFile");
if (rt_eq(v2417, p_file)) {
let v2419 = rt_digits(v2238);
let v2420 = g_key("line", v2419);
let v2421 = rt_digits(v2244);
rt_put(p_t, v2420, v2421);
}
let v2422 = rt_digits(v2238);
rt_put(p_t, v2422, v2410);
let v2423 = rt_digits(v2238);
let v2424 = rt_concat("@", v2423);
rt_put(p_t, v2424, v2269);
let v2425 = rt_add(v2238, 1n);
v2238 = v2425;
}
}
}
}
let v2426 = rt_digits(v2238);
let v2427 = rt_concat("@", v2426);
let v2428 = rt_sub(v2246, v2245);
let v2429 = rt_add(v2428, 1n);
let v2430 = g_location(p_file, v2244, v2429);
rt_put(p_t, v2427, v2430);
let v2431 = rt_digits(v2243);
rt_put(p_t, "pos", v2431);
let v2432 = rt_add(v2238, 1n);
let v2433 = rt_digits(v2432);
rt_put(p_t, "nextToken", v2433);
}
function g_peek(p_t) {
let v2436 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v2436, "")) {
return "=";
}
let v2438 = rt_lookup(p_t, "pos");
let v2439 = rt_lookup(p_t, v2438);
return v2439;
}
function g_errorAt(p_t, p_token, p_message) {
let v2442 = rt_concat("@", p_token);
let v2443 = rt_lookup(p_t, v2442);
let v2444 = v2443;
let v2445 = rt_lookup(p_t, p_token);
let v2446 = v2445;
if (rt_eq(v2446, "")) {
v2446 = "end of file";
}
let v2448 = g_cat(v2444, ": ", p_message);
let v2449 = g_cat(v2448, ", found ", v2446);
rt_fail(v2449);
}
function g_error(p_t, p_message) {
let v2452 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v2452, "")) {
let v2454 = rt_lookup(p_t, "pendingEquals");
let v2455 = g_cat(v2454, ": ", p_message);
rt_fail(v2455);
}
let v2456 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v2456, p_message);
}
function g_take(p_t) {
let v2459 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v2459, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v2461 = g_peek(p_t);
let v2462 = v2461;
if (rt_eq(v2462, "")) {
g_error(p_t, "unexpected end of file");
}
let v2464 = rt_lookup(p_t, "pos");
let v2465 = rt_number(v2464);
let v2466 = rt_add(v2465, 1n);
let v2467 = rt_digits(v2466);
rt_put(p_t, "pos", v2467);
return v2462;
}
function g_accept(p_t, p_word) {
let v2470 = g_peek(p_t);
if (rt_eq(v2470, p_word)) {
let v2472 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v2475 = g_accept(p_t, p_word);
if ((!v2475)) {
let v2477 = rt_concat("expected ", p_word);
g_error(p_t, v2477);
}
}
function g_identifier(p_t) {
let v2480 = g_peek(p_t);
let v2481 = v2480;
let v2482 = rt_byteAt(v2481, 0n);
let v2483 = g_letter(v2482);
let v2484 = (!v2483);
if (!v2484) {
v2484 = rt_eq(v2481, "true"); }
let v2485 = v2484;
if (!v2485) {
v2485 = rt_eq(v2481, "false"); }
let v2486 = v2485;
if (!v2486) {
v2486 = rt_eq(v2481, "if"); }
let v2487 = v2486;
if (!v2487) {
v2487 = rt_eq(v2481, "while"); }
let v2488 = v2487;
if (!v2488) {
v2488 = rt_eq(v2481, "else"); }
let v2489 = v2488;
if (!v2489) {
v2489 = rt_eq(v2481, "let"); }
let v2490 = v2489;
if (!v2490) {
v2490 = rt_eq(v2481, "var"); }
let v2491 = v2490;
if (!v2491) {
v2491 = rt_eq(v2481, "return"); }
let v2492 = v2491;
if (!v2492) {
v2492 = rt_eq(v2481, "struct"); }
let v2493 = v2492;
if (!v2493) {
v2493 = rt_eq(v2481, "fn"); }
let v2494 = v2493;
if (!v2494) {
v2494 = rt_eq(v2481, "match"); }
if (v2494) {
g_error(p_t, "expected identifier");
}
let v2496 = g_take(p_t);
return v2496;
}
function g_scalarInt(p_k) {
let v2499 = rt_eq(p_k, "Int");
if (!v2499) {
v2499 = rt_eq(p_k, "UInt"); }
let v2500 = v2499;
if (!v2500) {
v2500 = rt_eq(p_k, "Byte"); }
return v2500;
}
function g_floating(p_k) {
let v2503 = rt_eq(p_k, "F32");
if (!v2503) {
v2503 = rt_eq(p_k, "F64"); }
return v2503;
}
function g_closeType(p_t) {
let v2506 = g_peek(p_t);
if (rt_eq(v2506, ">=")) {
let v2508 = rt_lookup(p_t, "pos");
let v2509 = rt_concat("@", v2508);
let v2510 = rt_lookup(p_t, v2509);
let v2511 = v2510;
let v2512 = g_take(p_t);
rt_put(p_t, "pendingEquals", v2511);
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
let v2518 = rt_concat("Vec_", p_item);
let v2519 = v2518;
let v2520 = g_key("element", v2519);
rt_put(p_t, v2520, p_item);
return v2519;
}
function g_optionKind(p_t, p_item) {
let v2523 = rt_concat("Opt_", p_item);
let v2524 = v2523;
let v2525 = g_key("optional", v2524);
let v2526 = rt_lookup(p_t, v2525);
if (rt_eq(v2526, "")) {
let v2528 = g_key("optional", v2524);
rt_put(p_t, v2528, p_item);
let v2529 = g_native(p_t);
let v2530 = v2529;
if (v2530) {
v2530 = !rt_eq(p_item, "Generic"); }
if (v2530) {
let v2532 = g_typename(p_item);
let v2533 = g_cat("typedef struct { Bool ok; ", v2532, " val; } ");
let v2534 = v2533;
let v2535 = g_typename(v2524);
let v2536 = g_cat(v2534, v2535, ";");
g_declareType(p_t, v2536);
let v2537 = g_traceField(p_item, "val");
let v2538 = g_cat("if (v->ok) { ", v2537, "}");
g_tracer(p_t, v2524, v2538);
}
}
return v2524;
}
function g_kindOf(p_t) {
let v2541 = g_identifier(p_t);
let v2542 = v2541;
let v2543 = rt_lookup(p_t, "typeVar");
if (rt_eq(v2542, v2543)) {
let v2545 = rt_lookup(p_t, "concrete");
return v2545;
}
let v2546 = rt_eq(v2542, "String");
if (!v2546) {
v2546 = rt_eq(v2542, "Text"); }
if (v2546) {
return "Str";
}
if (rt_eq(v2542, "Float")) {
return "F64";
}
let v2549 = g_floating(v2542);
if (v2549) {
return v2542;
}
if (rt_eq(v2542, "Task")) {
g_requireToken(p_t, "<");
let v2552 = "Unit";
let v2553 = g_accept(p_t, "Unit");
if ((!v2553)) {
let v2555 = g_kindOf(p_t);
v2552 = v2555;
}
g_closeType(p_t);
let v2556 = g_taskKind(p_t, v2552);
return v2556;
}
if (rt_eq(v2542, "Result")) {
g_requireToken(p_t, "<");
let v2558 = g_kindOf(p_t);
let v2559 = v2558;
let v2560 = rt_eq(v2559, "Generic");
if (!v2560) {
let v2561 = g_key("payload", v2559);
let v2562 = rt_lookup(p_t, v2561);
v2560 = !rt_eq(v2562, ""); }
if (v2560) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v2564 = g_kindOf(p_t);
g_same(p_t, "Str", v2564);
g_closeType(p_t);
let v2565 = rt_concat("Res_", v2559);
let v2566 = v2565;
let v2567 = g_key("payload", v2566);
let v2568 = rt_lookup(p_t, v2567);
if (rt_eq(v2568, "")) {
let v2570 = g_key("payload", v2566);
rt_put(p_t, v2570, v2559);
let v2571 = g_native(p_t);
if (v2571) {
let v2573 = g_typename(v2559);
let v2574 = g_cat("typedef struct { Bool ok; ", v2573, " val; Str err; } ");
let v2575 = v2574;
let v2576 = g_typename(v2566);
let v2577 = rt_concat(v2576, ";");
let v2578 = rt_concat(v2575, v2577);
g_declareType(p_t, v2578);
let v2579 = g_traceField(v2559, "val");
let v2580 = v2579;
let v2581 = g_cat("if (v->ok) { ", v2580, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v2566, v2581);
}
}
return v2566;
}
let v2582 = rt_eq(v2542, "List");
if (!v2582) {
v2582 = rt_eq(v2542, "Option"); }
if (v2582) {
g_requireToken(p_t, "<");
let v2584 = g_kindOf(p_t);
let v2585 = v2584;
g_closeType(p_t);
if (rt_eq(v2542, "Option")) {
let v2587 = g_optionKind(p_t, v2585);
return v2587;
}
let v2588 = g_listKind(p_t, v2585);
return v2588;
}
let v2589 = g_key("enum", v2542);
let v2590 = rt_lookup(p_t, v2589);
let v2591 = !rt_eq(v2590, "");
if (!v2591) {
v2591 = rt_eq(v2542, "IntFn"); }
if (v2591) {
return v2542;
}
let v2593 = g_scalarInt(v2542);
let v2594 = (!v2593);
if (v2594) {
v2594 = !rt_eq(v2542, "Bool"); }
let v2595 = v2594;
if (v2595) {
v2595 = !rt_eq(v2542, "Str"); }
let v2596 = v2595;
if (v2596) {
v2596 = !rt_eq(v2542, "Table"); }
let v2597 = v2596;
if (v2597) {
let v2598 = g_key("struct", v2542);
let v2599 = rt_lookup(p_t, v2598);
v2597 = rt_eq(v2599, ""); }
if (v2597) {
let v2601 = rt_concat("unknown type ", v2542);
g_error(p_t, v2601);
}
return v2542;
}
function g_parsingTemplate(p_t) {
let v2604 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v2604, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v2607 = g_parsingTemplate(p_t);
let v2608 = v2607;
if (v2608) {
let v2609 = rt_eq(p_expected, "Generic");
if (!v2609) {
v2609 = rt_eq(p_actual, "Generic"); }
v2608 = v2609; }
if (v2608) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v2612 = rt_concat("expected ", p_expected);
let v2613 = g_cat(v2612, ", got ", p_actual);
g_error(p_t, v2613);
}
}
function g_native(p_t) {
let v2616 = rt_lookup(p_t, "native");
return rt_eq(v2616, "yes");
}
function g_taskKind(p_t, p_k) {
let v2619 = rt_lookup(p_t, "web");
if (rt_eq(v2619, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v2621 = rt_concat("Task_", p_k);
let v2622 = v2621;
let v2623 = g_key("joined", v2622);
rt_put(p_t, v2623, p_k);
return v2622;
}
function g_isTask(p_k) {
let v2626 = rt_bytes(p_k);
let v2627 = (v2626>=5n);
if (v2627) {
let v2628 = rt_cut(p_k, 0n, 5n);
v2627 = rt_eq(v2628, "Task_"); }
return v2627;
}
function g_inFrame(p_t) {
let v2631 = g_native(p_t);
let v2632 = v2631;
if (v2632) {
let v2633 = rt_lookup(p_t, "suspends");
v2632 = rt_eq(v2633, "yes"); }
return v2632;
}
function g_typename(p_k) {
let v2636 = g_isTask(p_k);
if (v2636) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v2639 = rt_bytes(p_k);
let v2640 = (v2639>=4n);
if (v2640) {
let v2641 = rt_cut(p_k, 0n, 4n);
v2640 = rt_eq(v2641, "Vec_"); }
if (v2640) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v2644 = g_scalarInt(p_k);
let v2645 = v2644;
if (!v2645) {
let v2646 = g_floating(p_k);
v2645 = v2646; }
let v2647 = v2645;
if (!v2647) {
v2647 = rt_eq(p_k, "Ints"); }
let v2648 = v2647;
if (!v2648) {
v2648 = rt_eq(p_k, "Bool"); }
let v2649 = v2648;
if (!v2649) {
v2649 = rt_eq(p_k, "Str"); }
let v2650 = v2649;
if (!v2650) {
v2650 = rt_eq(p_k, "Table"); }
if (v2650) {
return p_k;
}
let v2652 = rt_concat("R_", p_k);
return v2652;
}
function g_localSlot(p_t, p_k, p_id) {
let v2655 = g_inFrame(p_t);
if ((!v2655)) {
return p_id;
}
let v2657 = g_typename(p_k);
let v2658 = rt_concat(p_id, "; ");
let v2659 = g_cat(v2657, " ", v2658);
let v2660 = v2659;
let v2661 = rt_lookup(p_t, "slots");
let v2662 = rt_concat(v2661, v2660);
rt_put(p_t, "slots", v2662);
let v2663 = rt_lookup(p_t, "traces");
let v2664 = g_traceField(p_k, p_id);
let v2665 = rt_concat(v2663, v2664);
rt_put(p_t, "traces", v2665);
let v2666 = rt_concat("f->", p_id);
return v2666;
}
function g_declaration(p_t, p_k, p_id) {
let v2669 = g_inFrame(p_t);
if (v2669) {
return p_id;
}
let v2671 = g_native(p_t);
if (v2671) {
let v2673 = g_typename(p_k);
let v2674 = g_cat(v2673, " ", p_id);
return v2674;
}
let v2675 = rt_concat("let ", p_id);
return v2675;
}
function g_emit(p_t, p_line) {
let v2678 = g_x64(p_t);
let v2679 = (!v2678);
if (v2679) {
let v2680 = g_parsingTemplate(p_t);
v2679 = (!v2680); }
if (v2679) {
let v2682 = rt_concat(p_line, "\n");
rt_pushText(p_t, v2682);
}
}
function g_managed(p_k) {
let v2685 = !rt_eq(p_k, "Unit");
if (v2685) {
let v2686 = g_scalarInt(p_k);
v2685 = (!v2686); }
let v2687 = v2685;
if (v2687) {
let v2688 = g_floating(p_k);
v2687 = (!v2688); }
let v2689 = v2687;
if (v2689) {
v2689 = !rt_eq(p_k, "Bool"); }
return v2689;
}
function g_traceField(p_k, p_field) {
let v2692 = g_managed(p_k);
if ((!v2692)) {
return "";
}
let v2694 = g_typename(p_k);
let v2695 = g_cat("rt_trace_", v2694, "(&v->");
let v2696 = g_cat(v2695, p_field, "); ");
return v2696;
}
function g_tracer(p_t, p_k, p_fields) {
let v2699 = g_typename(p_k);
let v2700 = v2699;
let v2701 = g_cat("static void rt_trace_", v2700, "(void *p) { ");
let v2702 = v2701;
let v2703 = g_cat(v2702, v2700, " *v = p; (void)v; ");
let v2704 = g_cat(v2703, p_fields, "}");
g_declareType(p_t, v2704);
}
function g_root(p_t, p_k, p_id) {
let v2707 = g_native(p_t);
let v2708 = v2707;
if (v2708) {
let v2709 = g_inFrame(p_t);
v2708 = (!v2709); }
let v2710 = v2708;
if (v2710) {
let v2711 = g_managed(p_k);
v2710 = v2711; }
if (v2710) {
let v2713 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v2714 = g_typename(p_k);
let v2715 = g_cat(v2713, v2714, ");");
g_emit(p_t, v2715);
}
}
function g_saveRoots(p_t) {
let v2718 = g_native(p_t);
if ((!v2718)) {
return "";
}
let v2720 = g_inFrame(p_t);
if (v2720) {
g_emit(p_t, "rt_collect();");
return "";
}
let v2722 = g_fresh(p_t);
let v2723 = v2722;
let v2724 = g_cat("size_t ", v2723, " = rt_checkpoint();");
g_emit(p_t, v2724);
return v2723;
}
function g_restoreRoots(p_t, p_id) {
let v2727 = g_native(p_t);
let v2728 = v2727;
if (v2728) {
let v2729 = g_inFrame(p_t);
v2728 = (!v2729); }
if (v2728) {
let v2731 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v2731);
}
}
function g_declareType(p_t, p_definition) {
let v2734 = rt_lookup(p_t, "types");
let v2735 = g_cat(v2734, p_definition, "\n");
rt_put(p_t, "types", v2735);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v2738 = g_key("fn", p_name);
let v2739 = rt_lookup(p_t, v2738);
if (!rt_eq(v2739, "")) {
let v2741 = rt_concat("duplicate function ", p_name);
g_error(p_t, v2741);
}
let v2742 = g_key("fn", p_name);
rt_put(p_t, v2742, p_result);
let v2743 = g_key("params", p_name);
rt_put(p_t, v2743, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v2746 = g_key("builtin", p_name);
rt_put(p_t, v2746, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v2749 = g_key("uses", p_name);
let v2750 = rt_lookup(p_t, v2749);
let v2751 = rt_eq(v2750, "");
if (!v2751) {
let v2752 = g_key("module", p_name);
let v2753 = rt_lookup(p_t, v2752);
v2751 = !rt_eq(v2753, ""); }
let v2754 = v2751;
if (!v2754) {
let v2755 = g_key("struct", p_name);
let v2756 = rt_lookup(p_t, v2755);
v2754 = !rt_eq(v2756, ""); }
if (v2754) {
return p_n;
}
let v2758 = p_host;
if (v2758) {
let v2759 = rt_lookup(p_t, "web");
v2758 = rt_eq(v2759, "yes"); }
if (v2758) {
let v2761 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v2761);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v2763 = g_cat("selfhost/std/", p_name, ".gran");
let v2764 = v2763;
let v2765 = g_kit(p_t, v2764);
g_lex(p_t, v2764, v2765);
let v2766 = g_key("module", p_name);
rt_put(p_t, v2766, "yes");
let v2767 = rt_concat(p_name, "::");
let v2768 = g_scan(p_t, v2764, v2767, p_n, false);
return v2768;
}
function g_standardLibrary(p_t, p_start) {
let v2771 = g_standard(p_t, "redis", p_start, true);
let v2772 = v2771;
let v2773 = g_standard(p_t, "async_redis", v2772, true);
v2772 = v2773;
let v2774 = g_standard(p_t, "channel", v2772, true);
v2772 = v2774;
let v2775 = g_standard(p_t, "parallel", v2772, true);
v2772 = v2775;
let v2776 = g_standard(p_t, "desktop", v2772, true);
v2772 = v2776;
let v2777 = g_standard(p_t, "async_io", v2772, true);
v2772 = v2777;
let v2778 = g_standard(p_t, "ws", v2772, true);
v2772 = v2778;
let v2779 = g_standard(p_t, "http_stream", v2772, true);
v2772 = v2779;
let v2780 = rt_hasKey(p_t, "freestanding");
if (v2780) {
let v2782 = g_standard(p_t, "https", v2772, true);
v2772 = v2782;
}
let v2783 = g_standard(p_t, "server", v2772, true);
v2772 = v2783;
let v2784 = g_standard(p_t, "network", v2772, true);
v2772 = v2784;
let v2785 = g_standard(p_t, "sql", v2772, true);
v2772 = v2785;
let v2786 = g_standard(p_t, "kv", v2772, true);
v2772 = v2786;
let v2787 = g_standard(p_t, "sqlite", v2772, true);
v2772 = v2787;
let v2788 = g_standard(p_t, "streams", v2772, true);
v2772 = v2788;
let v2789 = g_standard(p_t, "json", v2772, false);
v2772 = v2789;
let v2790 = g_standard(p_t, "csv", v2772, false);
v2772 = v2790;
let v2791 = g_standard(p_t, "http", v2772, true);
v2772 = v2791;
let v2792 = g_standard(p_t, "files", v2772, true);
v2772 = v2792;
let v2793 = g_standard(p_t, "console", v2772, true);
v2772 = v2793;
let v2794 = g_standard(p_t, "lists", v2772, false);
v2772 = v2794;
let v2795 = g_standard(p_t, "numbers", v2772, false);
v2772 = v2795;
let v2796 = g_standard(p_t, "algorithms", v2772, false);
v2772 = v2796;
let v2797 = g_standard(p_t, "structures", v2772, false);
v2772 = v2797;
let v2798 = g_standard(p_t, "graphs", v2772, false);
v2772 = v2798;
let v2799 = g_standard(p_t, "strings", v2772, false);
return v2799;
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
let v2802 = rt_lookup(p_t, "web");
if (rt_eq(v2802, "yes")) {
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
let v2805 = rt_hasKey(p_t, "freestanding");
if (v2805) {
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
let v2809 = g_key("struct", p_name);
let v2810 = rt_lookup(p_t, v2809);
let v2811 = !rt_eq(v2810, "");
if (!v2811) {
let v2812 = g_key("enum", p_name);
let v2813 = rt_lookup(p_t, v2812);
v2811 = !rt_eq(v2813, ""); }
let v2814 = v2811;
if (!v2814) {
let v2815 = g_key("module", p_name);
let v2816 = rt_lookup(p_t, v2815);
v2814 = !rt_eq(v2816, ""); }
if (v2814) {
g_error(p_t, "duplicate type name");
}
let v2818 = rt_eq(p_name, "Option");
if (!v2818) {
v2818 = rt_eq(p_name, "IntFn"); }
let v2819 = v2818;
if (!v2819) {
v2819 = rt_eq(p_name, "Some"); }
let v2820 = v2819;
if (!v2820) {
v2820 = rt_eq(p_name, "None"); }
let v2821 = v2820;
if (!v2821) {
let v2822 = rt_bytes(p_name);
let v2823 = (v2822>=4n);
if (v2823) {
let v2824 = rt_cut(p_name, 0n, 4n);
let v2825 = rt_eq(v2824, "Vec_");
if (!v2825) {
let v2826 = rt_cut(p_name, 0n, 4n);
v2825 = rt_eq(v2826, "Opt_"); }
v2823 = v2825; }
v2821 = v2823; }
if (v2821) {
g_error(p_t, "reserved type name");
}
let v2828 = rt_eq(p_name, "Task");
if (!v2828) {
let v2829 = g_isTask(p_name);
v2828 = v2829; }
let v2830 = v2828;
if (!v2830) {
v2830 = rt_eq(p_name, "Generic"); }
let v2831 = v2830;
if (!v2831) {
v2831 = rt_eq(p_name, "Result"); }
let v2832 = v2831;
if (!v2832) {
v2832 = rt_eq(p_name, "Ok"); }
let v2833 = v2832;
if (!v2833) {
v2833 = rt_eq(p_name, "Err"); }
let v2834 = v2833;
if (!v2834) {
let v2835 = rt_bytes(p_name);
let v2836 = (v2835>=4n);
if (v2836) {
let v2837 = rt_cut(p_name, 0n, 4n);
v2836 = rt_eq(v2837, "Res_"); }
v2834 = v2836; }
let v2838 = v2834;
if (!v2838) {
let v2839 = g_floating(p_name);
v2838 = v2839; }
let v2840 = v2838;
if (!v2840) {
v2840 = rt_eq(p_name, "Float"); }
let v2841 = v2840;
if (!v2841) {
let v2842 = g_scalarInt(p_name);
v2841 = v2842; }
let v2843 = v2841;
if (!v2843) {
v2843 = rt_eq(p_name, "Ints"); }
let v2844 = v2843;
if (!v2844) {
v2844 = rt_eq(p_name, "List"); }
let v2845 = v2844;
if (!v2845) {
v2845 = rt_eq(p_name, "Str"); }
let v2846 = v2845;
if (!v2846) {
v2846 = rt_eq(p_name, "Bool"); }
let v2847 = v2846;
if (!v2847) {
v2847 = rt_eq(p_name, "Table"); }
let v2848 = v2847;
if (!v2848) {
v2848 = rt_eq(p_name, "Text"); }
let v2849 = v2848;
if (!v2849) {
v2849 = rt_eq(p_name, "String"); }
let v2850 = v2849;
if (!v2850) {
v2850 = rt_eq(p_name, "Unit"); }
if (v2850) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v2854 = g_identifier(p_t);
let v2855 = v2854;
g_typeNameAvailable(p_t, v2855);
g_requireToken(p_t, "{");
let v2856 = 0n;
let v2857 = true;
while (true) {
let v2858 = v2857;
if (v2858) {
let v2859 = g_peek(p_t);
v2858 = !rt_eq(v2859, "}"); }
if (!(v2858)) break;
let v2861 = g_identifier(p_t);
let v2862 = g_cat(v2855, "::", v2861);
let v2863 = g_key("case", v2862);
let v2864 = v2863;
let v2865 = rt_hasKey(p_t, v2864);
if (v2865) {
g_error(p_t, "duplicate enum variant");
}
let v2867 = rt_digits(v2856);
rt_put(p_t, v2864, v2867);
let v2868 = rt_add(v2856, 1n);
v2856 = v2868;
let v2869 = g_accept(p_t, ",");
v2857 = v2869;
}
g_requireToken(p_t, "}");
if ((v2856==0n)) {
g_error(p_t, "empty enum");
}
let v2871 = g_key("enum", v2855);
let v2872 = rt_digits(v2856);
rt_put(p_t, v2871, v2872);
let v2873 = g_native(p_t);
if (v2873) {
let v2875 = g_typename(v2855);
let v2876 = g_cat("typedef Int ", v2875, ";");
g_declareType(p_t, v2876);
g_tracer(p_t, v2855, "");
}
}
function g_record(p_t) {
let v2879 = g_identifier(p_t);
let v2880 = v2879;
g_typeNameAvailable(p_t, v2880);
g_requireToken(p_t, "{");
let v2881 = "";
let v2882 = "";
let v2883 = "";
let v2884 = "";
let v2885 = "";
let v2886 = true;
let v2887 = 8n;
let v2888 = true;
while (true) {
let v2889 = v2888;
if (v2889) {
let v2890 = g_peek(p_t);
v2889 = !rt_eq(v2890, "}"); }
if (!(v2889)) break;
let v2892 = g_identifier(p_t);
let v2893 = v2892;
g_requireToken(p_t, ":");
let v2894 = g_kindOf(p_t);
let v2895 = v2894;
let v2896 = g_key("field", v2880);
let v2897 = g_key(v2896, v2893);
let v2898 = v2897;
let v2899 = rt_lookup(p_t, v2898);
if (!rt_eq(v2899, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v2898, v2895);
let v2901 = g_x64(p_t);
if (v2901) {
let v2903 = rt_concat("disp:", v2898);
let v2904 = rt_digits(v2887);
rt_put(p_t, v2903, v2904);
let v2905 = rt_add(v2887, 8n);
v2887 = v2905;
}
let v2906 = rt_lookup(p_t, "web");
if (rt_eq(v2906, "yes")) {
let v2908 = !rt_eq(v2895, "Bool");
if (v2908) {
v2908 = !rt_eq(v2895, "Int"); }
let v2909 = v2908;
if (v2909) {
v2909 = !rt_eq(v2895, "Str"); }
if (v2909) {
v2886 = false;
}
if (!rt_eq(v2885, "")) {
let v2912 = rt_concat(v2885, ",");
v2885 = v2912;
}
let v2913 = g_cat("[\"", v2893, "\",");
let v2914 = g_cat("\"", v2895, "\"]");
let v2915 = g_cat(v2885, v2913, v2914);
v2885 = v2915;
}
let v2916 = g_cat(v2881, v2895, ":");
v2881 = v2916;
let v2917 = rt_concat("m_", v2893);
let v2918 = g_declaration(p_t, v2895, v2917);
let v2919 = g_cat(v2882, v2918, "; ");
v2882 = v2919;
let v2920 = g_native(p_t);
if (v2920) {
let v2922 = rt_concat("m_", v2893);
let v2923 = g_traceField(v2895, v2922);
let v2924 = rt_concat(v2883, v2923);
v2883 = v2924;
}
if (!rt_eq(v2884, "")) {
let v2926 = rt_concat(v2884, ",");
v2884 = v2926;
}
let v2927 = g_cat(v2884, "m_", v2893);
v2884 = v2927;
let v2928 = g_accept(p_t, ",");
v2888 = v2928;
}
g_requireToken(p_t, "}");
if (rt_eq(v2881, "")) {
g_error(p_t, "record requires fields");
}
let v2930 = v2886;
if (v2930) {
v2930 = !rt_eq(v2885, ""); }
if (v2930) {
let v2932 = g_key("wire", v2880);
let v2933 = g_cat("[", v2885, "]");
rt_put(p_t, v2932, v2933);
}
g_registerFn(p_t, v2880, v2880, v2881);
let v2934 = g_key("struct", v2880);
rt_put(p_t, v2934, "yes");
let v2935 = g_native(p_t);
if (v2935) {
let v2937 = g_cat("typedef struct { ", v2882, "} R_");
let v2938 = g_cat(v2937, v2880, ";");
g_declareType(p_t, v2938);
g_tracer(p_t, v2880, v2883);
}
else {
let v2940 = g_cat("function g_", v2880, "(");
let v2941 = g_cat("){return {", v2884, "};}");
let v2942 = g_cat(v2940, v2884, v2941);
g_emit(p_t, v2942);
}
}
function g_signature(p_t, p_name) {
let v2945 = g_key("fn", p_name);
let v2946 = rt_lookup(p_t, v2945);
if (!rt_eq(v2946, "")) {
let v2948 = rt_concat("duplicate function ", p_name);
g_error(p_t, v2948);
}
g_requireToken(p_t, "(");
let v2949 = "";
let v2950 = "";
let v2951 = 0n;
let v2952 = g_accept(p_t, ")");
if ((!v2952)) {
let v2954 = true;
while (true) {
if (!(v2954)) break;
let v2956 = g_identifier(p_t);
let v2957 = v2956;
let v2958 = g_key("parameter", p_name);
let v2959 = g_key(v2958, v2957);
let v2960 = v2959;
let v2961 = rt_lookup(p_t, v2960);
if (!rt_eq(v2961, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v2963 = g_kindOf(p_t);
let v2964 = v2963;
rt_put(p_t, v2960, v2964);
let v2965 = g_key("param", p_name);
let v2966 = rt_digits(v2951);
let v2967 = g_key(v2965, v2966);
rt_put(p_t, v2967, v2957);
let v2968 = rt_add(v2951, 1n);
v2951 = v2968;
let v2969 = g_cat(v2949, v2964, ":");
v2949 = v2969;
if (!rt_eq(v2950, "")) {
let v2971 = rt_concat(v2950, ", ");
v2950 = v2971;
}
let v2972 = g_native(p_t);
if (v2972) {
let v2974 = g_typename(v2964);
let v2975 = g_cat(v2950, v2974, " ");
v2950 = v2975;
}
let v2976 = g_cat(v2950, "p_", v2957);
v2950 = v2976;
let v2977 = g_accept(p_t, ",");
v2954 = v2977;
}
g_requireToken(p_t, ")");
}
let v2978 = "Unit";
let v2979 = g_accept(p_t, "->");
if (v2979) {
let v2981 = g_kindOf(p_t);
v2978 = v2981;
}
g_registerFn(p_t, p_name, v2978, v2949);
let v2982 = g_key("arity", p_name);
let v2983 = rt_digits(v2951);
rt_put(p_t, v2982, v2983);
let v2984 = "function";
let v2985 = g_native(p_t);
if (v2985) {
let v2987 = g_typename(v2978);
v2984 = v2987;
let v2988 = g_key("async", p_name);
let v2989 = rt_lookup(p_t, v2988);
if (!rt_eq(v2989, "")) {
v2984 = "Future";
}
if (rt_eq(v2950, "")) {
v2950 = "void";
}
}
let v2992 = g_key("symbol", p_name);
let v2993 = rt_lookup(p_t, v2992);
let v2994 = g_cat(v2984, " ", v2993);
let v2995 = rt_concat(v2950, ")");
let v2996 = g_cat(v2994, "(", v2995);
return v2996;
}
function g_sibling(p_file, p_name) {
let v2999 = rt_bytes(p_file);
let v3000 = v2999;
while (true) {
let v3001 = (v3000>0n);
if (v3001) {
let v3002 = rt_sub(v3000, 1n);
let v3003 = rt_byteAt(p_file, v3002);
v3001 = (v3003!=47n); }
let v3004 = v3001;
if (v3004) {
let v3005 = rt_sub(v3000, 1n);
let v3006 = rt_byteAt(p_file, v3005);
v3004 = (v3006!=92n); }
if (!(v3004)) break;
let v3008 = rt_sub(v3000, 1n);
v3000 = v3008;
}
let v3009 = rt_cut(p_file, 0n, v3000);
let v3010 = g_cat(v3009, p_name, ".gran");
return v3010;
}
function g_interfaceDecl(p_t) {
let v3013 = g_identifier(p_t);
let v3014 = v3013;
let v3015 = g_key("interface", v3014);
let v3016 = v3015;
let v3017 = rt_lookup(p_t, v3016);
if (!rt_eq(v3017, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v3019 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v3020 = g_accept(p_t, "}");
if (!((!v3020))) break;
g_requireToken(p_t, "fn");
let v3022 = g_identifier(p_t);
let v3023 = v3022;
let v3024 = g_key(v3016, v3023);
let v3025 = v3024;
let v3026 = g_signature(p_t, v3025);
let v3027 = g_key("param", v3025);
let v3028 = g_key(v3027, "0");
let v3029 = rt_lookup(p_t, v3028);
let v3030 = !rt_eq(v3029, "self");
if (!v3030) {
let v3031 = g_key("parameter", v3025);
let v3032 = g_key(v3031, "self");
let v3033 = rt_lookup(p_t, v3032);
v3030 = !rt_eq(v3033, "Generic"); }
if (v3030) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v3035 = rt_digits(v3019);
let v3036 = g_key(v3016, v3035);
rt_put(p_t, v3036, v3023);
let v3037 = rt_add(v3019, 1n);
v3019 = v3037;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v3019==0n)) {
g_error(p_t, "empty interface");
}
let v3039 = rt_digits(v3019);
rt_put(p_t, v3016, v3039);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v3045 = g_key("param", p_name);
let v3046 = rt_digits(p_i);
let v3047 = g_key(v3045, v3046);
let v3048 = rt_lookup(p_t, v3047);
let v3049 = v3048;
let v3050 = g_key("parameter", p_name);
let v3051 = g_key(v3050, v3049);
let v3052 = rt_lookup(p_t, v3051);
return v3052;
}
function g_implementation(p_t, p_file, p_index) {
let v3055 = g_identifier(p_t);
let v3056 = v3055;
let v3057 = g_key("interface", v3056);
let v3058 = v3057;
let v3059 = rt_lookup(p_t, v3058);
if (rt_eq(v3059, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v3061 = g_identifier(p_t);
let v3062 = v3061;
let v3063 = g_key("struct", v3062);
let v3064 = rt_lookup(p_t, v3063);
if (rt_eq(v3064, "")) {
g_error(p_t, "impl requires a record");
}
let v3066 = g_key("impl", v3056);
let v3067 = g_key(v3066, v3062);
let v3068 = v3067;
let v3069 = rt_lookup(p_t, v3068);
if (!rt_eq(v3069, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v3071 = rt_concat(v3062, "::");
let v3072 = v3071;
g_requireToken(p_t, "{");
let v3073 = g_scan(p_t, p_file, v3072, p_index, true);
let v3074 = v3073;
g_requireToken(p_t, "}");
let v3075 = rt_lookup(p_t, v3058);
let v3076 = rt_number(v3075);
let v3077 = v3076;
let v3078 = rt_sub(v3074, p_index);
if ((v3078!=v3077)) {
g_error(p_t, "wrong method count");
}
let v3080 = rt_dictionary();
let v3081 = v3080;
let v3082 = p_index;
while (true) {
if (!((v3082<v3074))) break;
let v3084 = rt_digits(v3082);
let v3085 = g_key("function", v3084);
let v3086 = rt_lookup(p_t, v3085);
let v3087 = v3086;
rt_put(v3081, v3087, "yes");
let v3088 = rt_add(v3082, 1n);
v3082 = v3088;
}
let v3089 = 0n;
while (true) {
if (!((v3089<v3077))) break;
let v3091 = rt_digits(v3089);
let v3092 = g_key(v3058, v3091);
let v3093 = rt_lookup(p_t, v3092);
let v3094 = v3093;
let v3095 = g_key(v3058, v3094);
let v3096 = v3095;
let v3097 = rt_concat(v3072, v3094);
let v3098 = v3097;
let v3099 = rt_lookup(v3081, v3098);
if (rt_eq(v3099, "")) {
let v3101 = rt_concat("missing interface method ", v3098);
g_error(p_t, v3101);
}
let v3102 = g_key("generic", v3098);
let v3103 = rt_lookup(p_t, v3102);
if (!rt_eq(v3103, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v3105 = g_key("arity", v3096);
let v3106 = rt_lookup(p_t, v3105);
let v3107 = v3106;
let v3108 = g_key("arity", v3098);
let v3109 = rt_lookup(p_t, v3108);
if (!rt_eq(v3109, v3107)) {
let v3111 = rt_concat("wrong parameter count for ", v3098);
g_error(p_t, v3111);
}
let v3112 = 0n;
while (true) {
let v3113 = rt_number(v3107);
if (!((v3112<v3113))) break;
let v3115 = g_parameterKind(p_t, v3096, v3112);
let v3116 = g_concreteSelf(v3115, v3062);
let v3117 = g_parameterKind(p_t, v3098, v3112);
g_same(p_t, v3116, v3117);
let v3118 = rt_add(v3112, 1n);
v3112 = v3118;
}
let v3119 = g_key("fn", v3096);
let v3120 = rt_lookup(p_t, v3119);
let v3121 = g_concreteSelf(v3120, v3062);
let v3122 = g_key("fn", v3098);
let v3123 = rt_lookup(p_t, v3122);
g_same(p_t, v3121, v3123);
let v3124 = rt_add(v3089, 1n);
v3089 = v3124;
}
rt_put(p_t, v3068, "yes");
return v3074;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v3127 = p_index;
while (true) {
let v3128 = g_peek(p_t);
let v3129 = !rt_eq(v3128, "");
if (v3129) {
let v3130 = p_inlineBody;
if (v3130) {
let v3131 = g_peek(p_t);
v3130 = rt_eq(v3131, "}"); }
v3129 = (!v3130); }
if (!(v3129)) break;
let v3133 = rt_eq(p_space, "");
if (v3133) {
let v3134 = g_accept(p_t, "interface");
v3133 = v3134; }
if (v3133) {
g_interfaceDecl(p_t);
}
else {
let v3136 = rt_eq(p_space, "");
if (v3136) {
let v3137 = g_accept(p_t, "impl");
v3136 = v3137; }
if (v3136) {
let v3139 = g_implementation(p_t, p_file, v3127);
v3127 = v3139;
}
else {
let v3140 = g_accept(p_t, "mod");
if (v3140) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v3143 = g_identifier(p_t);
let v3144 = v3143;
let v3145 = g_key("module", v3144);
let v3146 = rt_lookup(p_t, v3145);
if (!rt_eq(v3146, "")) {
g_error(p_t, "duplicate module");
}
let v3148 = g_key("module", v3144);
rt_put(p_t, v3148, "yes");
let v3149 = rt_concat(v3144, "::");
let v3150 = v3149;
let v3151 = g_accept(p_t, ";");
if (v3151) {
let v3153 = rt_lookup(p_t, "pos");
let v3154 = v3153;
let v3155 = g_sibling(p_file, v3144);
let v3156 = v3155;
let v3157 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v3157)) {
let v3159 = rt_concat(v3144, ".gran");
v3156 = v3159;
}
let v3160 = g_key("dependency", v3144);
let v3161 = rt_hasKey(p_t, v3160);
if (v3161) {
let v3163 = g_key("dependencyFile", v3144);
let v3164 = rt_lookup(p_t, v3163);
v3156 = v3164;
let v3165 = g_key("dependency", v3144);
let v3166 = rt_lookup(p_t, v3165);
g_lex(p_t, v3156, v3166);
}
else {
if (rt_eq(p_file, v3156)) {
g_error(p_t, "cannot import current file");
}
let v3169 = rt_hasKey(p_t, "compilerSources");
if (v3169) {
let v3171 = g_kit(p_t, v3156);
g_lex(p_t, v3156, v3171);
}
else {
let v3173 = rt_readText(v3156);
g_lex(p_t, v3156, v3173);
}
}
let v3174 = g_scan(p_t, v3156, v3150, v3127, false);
v3127 = v3174;
rt_put(p_t, "pos", v3154);
}
else {
g_requireToken(p_t, "{");
let v3176 = g_scan(p_t, p_file, v3150, v3127, true);
v3127 = v3176;
g_requireToken(p_t, "}");
}
}
else {
let v3177 = rt_eq(p_space, "");
if (v3177) {
let v3178 = g_accept(p_t, "enum");
v3177 = v3178; }
if (v3177) {
g_enumeration(p_t);
}
else {
let v3180 = g_accept(p_t, "struct");
if (v3180) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v3184 = g_accept(p_t, "async");
let v3185 = v3184;
g_requireToken(p_t, "fn");
let v3186 = g_identifier(p_t);
let v3187 = rt_concat(p_space, v3186);
let v3188 = v3187;
if (v3185) {
let v3190 = rt_lookup(p_t, "web");
if (rt_eq(v3190, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v3192 = g_key("async", v3188);
rt_put(p_t, v3192, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v3193 = rt_eq(v3188, "Some");
if (!v3193) {
v3193 = rt_eq(v3188, "None"); }
let v3194 = v3193;
if (!v3194) {
v3194 = rt_eq(v3188, "print"); }
let v3195 = v3194;
if (!v3195) {
v3195 = rt_eq(v3188, "Ok"); }
let v3196 = v3195;
if (!v3196) {
v3196 = rt_eq(v3188, "Err"); }
if (v3196) {
g_error(p_t, "reserved function name");
}
let v3198 = rt_digits(v3127);
let v3199 = rt_concat("module_fn_", v3198);
let v3200 = v3199;
if (rt_eq(p_space, "")) {
let v3202 = rt_concat("g_", v3188);
v3200 = v3202;
}
let v3203 = g_key("symbol", v3188);
rt_put(p_t, v3203, v3200);
let v3204 = g_key("space", v3188);
rt_put(p_t, v3204, p_space);
let v3205 = g_accept(p_t, "<");
let v3206 = v3205;
if (v3206) {
let v3208 = g_identifier(p_t);
let v3209 = v3208;
rt_put(p_t, "typeVar", v3209);
rt_put(p_t, "concrete", "Generic");
let v3210 = g_key("generic", v3188);
rt_put(p_t, v3210, v3209);
let v3211 = g_accept(p_t, ":");
if (v3211) {
let v3213 = g_identifier(p_t);
let v3214 = v3213;
let v3215 = g_key("interface", v3214);
let v3216 = rt_lookup(p_t, v3215);
if (rt_eq(v3216, "")) {
g_error(p_t, "unknown interface bound");
}
let v3218 = g_key("constraint", v3188);
rt_put(p_t, v3218, v3214);
}
g_requireToken(p_t, ">");
let v3219 = g_key("template", v3188);
let v3220 = rt_lookup(p_t, "pos");
rt_put(p_t, v3219, v3220);
}
let v3221 = g_signature(p_t, v3188);
let v3222 = v3221;
rt_put(p_t, "typeVar", "");
if (v3206) {
let v3224 = g_key("param", v3188);
let v3225 = g_key(v3224, "0");
let v3226 = rt_lookup(p_t, v3225);
let v3227 = v3226;
let v3228 = g_key("parameter", v3188);
let v3229 = g_key(v3228, v3227);
let v3230 = rt_lookup(p_t, v3229);
if (!rt_eq(v3230, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v3232 = rt_digits(v3127);
let v3233 = g_key("function", v3232);
rt_put(p_t, v3233, v3188);
let v3234 = g_key("header", v3188);
rt_put(p_t, v3234, v3222);
let v3235 = g_key("body", v3188);
let v3236 = rt_lookup(p_t, "pos");
rt_put(p_t, v3235, v3236);
let v3237 = g_native(p_t);
let v3238 = v3237;
if (v3238) {
v3238 = (!v3206); }
if (v3238) {
let v3240 = rt_lookup(p_t, "prototypes");
let v3241 = g_cat(v3240, v3222, ";\n");
rt_put(p_t, "prototypes", v3241);
}
let v3242 = rt_add(v3127, 1n);
v3127 = v3242;
g_requireToken(p_t, "{");
let v3243 = 1n;
while (true) {
if (!((v3243>0n))) break;
let v3245 = g_take(p_t);
let v3246 = v3245;
if (rt_eq(v3246, "{")) {
let v3248 = rt_add(v3243, 1n);
v3243 = v3248;
}
if (rt_eq(v3246, "}")) {
let v3250 = rt_sub(v3243, 1n);
v3243 = v3250;
}
}
}
}
}
}
}
}
return v3127;
}
function g_fresh(p_t) {
let v3253 = rt_lookup(p_t, "counter");
let v3254 = rt_number(v3253);
let v3255 = rt_add(v3254, 1n);
let v3256 = rt_digits(v3255);
let v3257 = v3256;
rt_put(p_t, "counter", v3257);
let v3258 = rt_concat("v", v3257);
return v3258;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v3261 = rt_lookup(p_t, "scope");
let v3262 = g_key(v3261, p_name);
let v3263 = v3262;
let v3264 = rt_lookup(p_t, v3263);
if (!rt_eq(v3264, "")) {
let v3266 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v3266);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v3263, p_code);
let v3268 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v3268, "")) {
let v3270 = rt_lookup(p_t, "scope");
let v3271 = g_key("visible", v3270);
let v3272 = v3271;
let v3273 = rt_lookup(p_t, v3272);
let v3274 = g_cat("[\"", p_name, "\"]:");
let v3275 = rt_concat(p_code, ",");
let v3276 = g_cat(v3273, v3274, v3275);
rt_put(p_t, v3272, v3276);
}
let v3277 = g_key("kind", p_code);
rt_put(p_t, v3277, p_k);
if (p_mutable) {
let v3279 = g_key("mut", p_code);
rt_put(p_t, v3279, "yes");
}
else {
let v3281 = g_key("mut", p_code);
rt_put(p_t, v3281, "");
}
}
function g_findBinding(p_t, p_name) {
let v3284 = rt_lookup(p_t, "scope");
let v3285 = v3284;
while (true) {
if (!(!rt_eq(v3285, ""))) break;
let v3287 = g_key(v3285, p_name);
let v3288 = rt_lookup(p_t, v3287);
let v3289 = v3288;
if (!rt_eq(v3289, "")) {
return v3289;
}
let v3291 = g_key("parent", v3285);
let v3292 = rt_lookup(p_t, v3291);
v3285 = v3292;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v3295 = g_findBinding(p_t, p_name);
let v3296 = v3295;
if (rt_eq(v3296, "")) {
let v3298 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v3298);
}
let v3299 = g_key("kind", v3296);
let v3300 = rt_lookup(p_t, v3299);
let v3301 = v3300;
let v3302 = g_x64(p_t);
let v3303 = v3302;
if (v3303) {
v3303 = rt_eq(v3296, "arg"); }
if (v3303) {
let v3305 = g_Expr("Int", "-16(%rbp)");
return v3305;
}
let v3306 = rt_lookup(p_t, "lambda");
let v3307 = !rt_eq(v3306, "");
if (v3307) {
v3307 = !rt_eq(v3296, "arg"); }
if (v3307) {
g_same(p_t, "Int", v3301);
let v3309 = rt_lookup(p_t, "captureCount");
let v3310 = v3309;
let v3311 = g_x64(p_t);
if (v3311) {
let v3313 = rt_lookup(p_t, "captures");
let v3314 = v3313;
if (!rt_eq(v3314, "")) {
let v3316 = rt_concat(v3314, ", ");
v3314 = v3316;
}
let v3317 = rt_concat(v3314, v3296);
rt_put(p_t, "captures", v3317);
let v3318 = rt_number(v3310);
let v3319 = rt_add(v3318, 1n);
let v3320 = rt_digits(v3319);
rt_put(p_t, "captureCount", v3320);
let v3321 = module_fn_26(p_t, "Int", v3310);
let v3322 = v3321;
let v3323 = rt_concat("-24(%rbp), ", v3322.m_code);
let v3324 = module_fn_35(p_t, "Int", "gran_index", v3323);
return v3324;
}
let v3325 = rt_lookup(p_t, "captures");
let v3326 = g_cat(v3325, ",", v3296);
rt_put(p_t, "captures", v3326);
let v3327 = rt_number(v3310);
let v3328 = rt_add(v3327, 1n);
let v3329 = rt_digits(v3328);
rt_put(p_t, "captureCount", v3329);
let v3330 = g_cat("env[", v3310, "]");
let v3331 = g_Expr(v3301, v3330);
return v3331;
}
let v3332 = g_Expr(v3301, v3296);
return v3332;
}
function g_storeTemp(p_t, p_k, p_code) {
let v3335 = g_x64(p_t);
if (v3335) {
g_error(p_t, "unsupported x64 expression");
}
let v3337 = rt_lookup(p_t, "lambda");
if (!rt_eq(v3337, "")) {
let v3339 = g_Expr(p_k, p_code);
return v3339;
}
if (rt_eq(p_k, "Unit")) {
let v3341 = rt_concat(p_code, ";");
g_emit(p_t, v3341);
let v3342 = g_Expr("Unit", "");
return v3342;
}
let v3343 = g_fresh(p_t);
let v3344 = g_localSlot(p_t, p_k, v3343);
let v3345 = v3344;
let v3346 = g_declaration(p_t, p_k, v3345);
let v3347 = rt_concat(p_code, ";");
let v3348 = g_cat(v3346, " = ", v3347);
g_emit(p_t, v3348);
g_root(p_t, p_k, v3345);
let v3349 = g_Expr(p_k, v3345);
return v3349;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v3352 = g_native(p_t);
if (v3352) {
let v3354 = g_typename(p_k);
let v3355 = g_cat("(", v3354, "){");
let v3356 = v3355;
if (p_ok) {
let v3358 = rt_concat(v3356, ".ok=true,.val=");
let v3359 = g_cat(v3358, p_value, "}");
return v3359;
}
let v3360 = rt_concat(v3356, ".ok=false,.err=");
let v3361 = g_cat(v3360, p_value, "}");
return v3361;
}
if (p_ok) {
let v3363 = g_cat("({ok:true,val:", p_value, "})");
return v3363;
}
let v3364 = g_cat("({ok:false,err:", p_value, "})");
return v3364;
}
function g_specialize(p_t, p_name, p_k) {
let v3367 = g_key("generic", p_name);
let v3368 = rt_lookup(p_t, v3367);
let v3369 = v3368;
if (rt_eq(v3369, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v3372 = g_key("constraint", p_name);
let v3373 = rt_lookup(p_t, v3372);
let v3374 = v3373;
let v3375 = !rt_eq(v3374, "");
if (v3375) {
let v3376 = g_key("impl", v3374);
let v3377 = g_key(v3376, p_k);
let v3378 = rt_lookup(p_t, v3377);
v3375 = rt_eq(v3378, ""); }
if (v3375) {
let v3380 = g_cat(p_k, " does not implement ", v3374);
g_error(p_t, v3380);
}
let v3381 = g_key(p_name, p_k);
let v3382 = v3381;
let v3383 = g_key("fn", v3382);
let v3384 = rt_lookup(p_t, v3383);
if (!rt_eq(v3384, "")) {
return v3382;
}
let v3386 = rt_lookup(p_t, "count");
let v3387 = v3386;
let v3388 = rt_lookup(p_t, "pos");
let v3389 = v3388;
let v3390 = rt_lookup(p_t, "typeVar");
let v3391 = v3390;
let v3392 = rt_lookup(p_t, "concrete");
let v3393 = v3392;
rt_put(p_t, "typeVar", v3369);
rt_put(p_t, "concrete", p_k);
let v3394 = g_key("template", p_name);
let v3395 = rt_lookup(p_t, v3394);
rt_put(p_t, "pos", v3395);
let v3396 = g_key("symbol", v3382);
let v3397 = rt_concat("instance_", v3387);
rt_put(p_t, v3396, v3397);
let v3398 = g_key("async", v3382);
let v3399 = g_key("async", p_name);
let v3400 = rt_lookup(p_t, v3399);
rt_put(p_t, v3398, v3400);
let v3401 = g_signature(p_t, v3382);
let v3402 = v3401;
let v3403 = g_key("function", v3387);
rt_put(p_t, v3403, v3382);
let v3404 = g_key("header", v3382);
rt_put(p_t, v3404, v3402);
let v3405 = g_key("body", v3382);
let v3406 = rt_lookup(p_t, "pos");
rt_put(p_t, v3405, v3406);
let v3407 = g_key("space", v3382);
let v3408 = g_key("space", p_name);
let v3409 = rt_lookup(p_t, v3408);
rt_put(p_t, v3407, v3409);
let v3410 = g_key("substitution", v3382);
rt_put(p_t, v3410, v3369);
let v3411 = g_key("actual", v3382);
rt_put(p_t, v3411, p_k);
let v3412 = rt_number(v3387);
let v3413 = rt_add(v3412, 1n);
let v3414 = rt_digits(v3413);
rt_put(p_t, "count", v3414);
let v3415 = g_native(p_t);
if (v3415) {
let v3417 = rt_lookup(p_t, "prototypes");
let v3418 = g_cat(v3417, v3402, ";\n");
rt_put(p_t, "prototypes", v3418);
}
rt_put(p_t, "typeVar", v3391);
rt_put(p_t, "concrete", v3393);
rt_put(p_t, "pos", v3389);
return v3382;
}
function g_showTypes(p_types) {
let v3421 = rt_dictionary();
let v3422 = v3421;
let v3423 = 0n;
let v3424 = 0n;
while (true) {
let v3425 = rt_bytes(p_types);
if (!((v3424<v3425))) break;
let v3427 = rt_byteAt(p_types, v3424);
if ((v3427==58n)) {
if ((v3423!=0n)) {
rt_pushText(v3422, ", ");
}
let v3430 = rt_cut(p_types, v3423, v3424);
rt_pushText(v3422, v3430);
let v3431 = rt_add(v3424, 1n);
v3423 = v3431;
}
let v3432 = rt_add(v3424, 1n);
v3424 = v3432;
}
let v3433 = rt_finish(v3422);
let v3434 = g_cat("(", v3433, ")");
return v3434;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v3437 = "";
let v3438 = "";
let v3439 = p_receiver.m_kind;
if (!rt_eq(v3439, "")) {
let v3441 = rt_concat(v3439, ":");
v3437 = v3441;
v3438 = p_receiver.m_code;
}
let v3442 = "";
let v3443 = g_accept(p_t, ")");
if ((!v3443)) {
let v3445 = true;
while (true) {
if (!(v3445)) break;
let v3447 = g_expression(p_t, 1n);
let v3448 = v3447;
if (!rt_eq(v3439, "")) {
v3442 = v3448.m_code;
}
if (rt_eq(v3448.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v3439, "")) {
v3439 = v3448.m_kind;
}
if (!rt_eq(v3438, "")) {
let v3453 = rt_concat(v3438, ", ");
v3438 = v3453;
}
let v3454 = rt_concat(v3438, v3448.m_code);
v3438 = v3454;
let v3455 = g_cat(v3437, v3448.m_kind, ":");
v3437 = v3455;
let v3456 = g_accept(p_t, ",");
v3445 = v3456;
}
g_requireToken(p_t, ")");
}
let v3457 = g_parsingTemplate(p_t);
if (v3457) {
let v3459 = g_Expr("Generic", "");
return v3459;
}
let v3460 = rt_lookup(p_t, "lambda");
if (!rt_eq(v3460, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v3462 = g_findBinding(p_t, p_original);
let v3463 = v3462;
let v3464 = !rt_eq(v3463, "");
if (v3464) {
let v3465 = g_key("kind", v3463);
let v3466 = rt_lookup(p_t, v3465);
v3464 = rt_eq(v3466, "IntFn"); }
if (v3464) {
g_same(p_t, "Int:", v3437);
let v3468 = g_x64(p_t);
if (v3468) {
let v3470 = g_cat(v3463, ", ", v3438);
let v3471 = module_fn_35(p_t, "Int", "gran_apply", v3470);
return v3471;
}
let v3472 = g_cat("rt_apply(", v3463, ", ");
let v3473 = g_cat(v3472, v3438, ")");
let v3474 = g_storeTemp(p_t, "Int", v3473);
return v3474;
}
if (rt_eq(p_original, "Some")) {
let v3476 = rt_eq(v3439, "");
if (!v3476) {
let v3477 = rt_concat(v3439, ":");
v3476 = !rt_eq(v3437, v3477); }
if (v3476) {
g_error(p_t, "Some expects one value");
}
let v3479 = g_optionKind(p_t, v3439);
let v3480 = v3479;
let v3481 = g_x64(p_t);
if (v3481) {
let v3483 = module_fn_40(p_t, v3480, v3439, v3438, true);
return v3483;
}
let v3484 = g_variant(p_t, v3480, true, v3438);
let v3485 = g_storeTemp(p_t, v3480, v3484);
return v3485;
}
let v3486 = rt_lookup(p_t, "web");
let v3487 = rt_eq(v3486, "yes");
if (v3487) {
let v3488 = rt_eq(p_original, "ui::decode");
if (!v3488) {
v3488 = rt_eq(p_original, "ui::post"); }
let v3489 = v3488;
if (!v3489) {
v3489 = rt_eq(p_original, "ui::int"); }
v3487 = v3489; }
if (v3487) {
let v3491 = rt_concat("Res_", v3439);
let v3492 = v3491;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v3437);
rt_put(p_t, "payload:Res_Int", "Int");
let v3494 = g_cat("rt_wireInt(", v3438, ")");
let v3495 = g_storeTemp(p_t, "Res_Int", v3494);
return v3495;
}
let v3496 = g_key("wire", v3439);
let v3497 = rt_lookup(p_t, v3496);
let v3498 = v3497;
if (rt_eq(v3498, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v3500 = g_cat(v3498, ", ", v3438);
let v3501 = v3500;
if (rt_eq(p_original, "ui::post")) {
let v3503 = rt_concat(v3439, ":Str:Str:");
g_same(p_t, v3503, v3437);
let v3504 = g_cat("rt_wirePost(", v3501, ")");
let v3505 = g_storeTemp(p_t, "Unit", v3504);
return v3505;
}
let v3506 = rt_concat(v3439, ":Str:");
g_same(p_t, v3506, v3437);
let v3507 = g_key("payload", v3492);
rt_put(p_t, v3507, v3439);
let v3508 = g_cat("rt_wireDecode(", v3501, ")");
let v3509 = g_storeTemp(p_t, v3492, v3508);
return v3509;
}
let v3510 = g_key("element", v3439);
let v3511 = rt_lookup(p_t, v3510);
let v3512 = v3511;
let v3513 = !rt_eq(v3512, "");
if (v3513) {
let v3514 = rt_eq(p_original, "len");
if (!v3514) {
v3514 = rt_eq(p_original, "append"); }
let v3515 = v3514;
if (!v3515) {
v3515 = rt_eq(p_original, "index"); }
v3513 = v3515; }
if (v3513) {
if (rt_eq(p_original, "len")) {
let v3518 = rt_concat(v3439, ":");
g_same(p_t, v3518, v3437);
let v3519 = g_x64(p_t);
if (v3519) {
let v3521 = module_fn_35(p_t, "Int", "gran_len", v3438);
return v3521;
}
let v3522 = g_native(p_t);
if (v3522) {
let v3524 = rt_concat(v3438, ".size");
let v3525 = g_Expr("Int", v3524);
return v3525;
}
let v3526 = g_cat("rt_len(", v3438, ")");
let v3527 = g_storeTemp(p_t, "Int", v3526);
return v3527;
}
if (rt_eq(p_original, "index")) {
let v3529 = rt_concat(v3439, ":Int:");
g_same(p_t, v3529, v3437);
let v3530 = g_x64(p_t);
if (v3530) {
let v3532 = module_fn_35(p_t, v3512, "gran_index", v3438);
return v3532;
}
let v3533 = g_vectorIndex(p_t, v3512, v3438);
return v3533;
}
let v3534 = rt_concat(v3512, ":");
let v3535 = g_cat(v3439, ":", v3534);
g_same(p_t, v3535, v3437);
let v3536 = g_x64(p_t);
if (v3536) {
let v3538 = module_fn_35(p_t, v3439, "gran_append", v3438);
return v3538;
}
let v3539 = g_native(p_t);
if ((!v3539)) {
let v3541 = g_cat("rt_append(", v3438, ")");
let v3542 = g_storeTemp(p_t, v3439, v3541);
return v3542;
}
let v3543 = rt_bytes(v3438);
let v3544 = rt_bytes(v3442);
let v3545 = rt_sub(v3543, v3544);
let v3546 = rt_sub(v3545, 2n);
let v3547 = rt_cut(v3438, 0n, v3546);
let v3548 = v3547;
let v3549 = g_typename(v3512);
let v3550 = g_cat("(", v3549, "[]){");
let v3551 = v3550;
let v3552 = g_cat("rt_extend(", v3548, ", ");
let v3553 = rt_concat(v3442, "})");
let v3554 = g_cat(v3552, v3551, v3553);
let v3555 = g_storeTemp(p_t, v3439, v3554);
return v3555;
}
let v3556 = g_specialize(p_t, p_original, v3439);
let v3557 = v3556;
let v3558 = rt_eq(v3557, "Ok");
if (!v3558) {
v3558 = rt_eq(v3557, "Err"); }
if (v3558) {
let v3560 = rt_lookup(p_t, "return");
let v3561 = v3560;
let v3562 = g_key("payload", v3561);
let v3563 = rt_lookup(p_t, v3562);
let v3564 = v3563;
if (rt_eq(v3564, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v3557, "Ok")) {
let v3567 = rt_concat(v3564, ":");
g_same(p_t, v3567, v3437);
}
else {
g_same(p_t, "Str:", v3437);
}
let v3569 = g_x64(p_t);
if (v3569) {
let v3571 = module_fn_40(p_t, v3561, v3439, v3438, rt_eq(v3557, "Ok"));
return v3571;
}
let v3572 = g_variant(p_t, v3561, rt_eq(v3557, "Ok"), v3438);
let v3573 = g_storeTemp(p_t, v3561, v3572);
return v3573;
}
if (rt_eq(v3557, "print")) {
let v3575 = !rt_eq(v3437, "F32:");
if (v3575) {
v3575 = !rt_eq(v3437, "F64:"); }
let v3576 = v3575;
if (v3576) {
v3576 = !rt_eq(v3437, "Int:"); }
let v3577 = v3576;
if (v3577) {
v3577 = !rt_eq(v3437, "UInt:"); }
let v3578 = v3577;
if (v3578) {
v3578 = !rt_eq(v3437, "Byte:"); }
let v3579 = v3578;
if (v3579) {
v3579 = !rt_eq(v3437, "Str:"); }
let v3580 = v3579;
if (v3580) {
v3580 = !rt_eq(v3437, "Bool:"); }
if (v3580) {
g_error(p_t, "print expects one scalar");
}
let v3582 = "rt_printStr";
if (rt_eq(v3437, "Int:")) {
v3582 = "rt_printInt";
}
let v3584 = rt_eq(v3437, "UInt:");
if (!v3584) {
v3584 = rt_eq(v3437, "Byte:"); }
if (v3584) {
v3582 = "rt_printUInt";
}
if (rt_eq(v3437, "Bool:")) {
v3582 = "rt_printBool";
}
if (rt_eq(v3437, "F32:")) {
v3582 = "rt_printF32";
}
if (rt_eq(v3437, "F64:")) {
v3582 = "rt_printF64";
}
let v3589 = g_x64(p_t);
if (v3589) {
let v3591 = rt_bytes(v3582);
let v3592 = rt_cut(v3582, 3n, v3591);
let v3593 = rt_concat("gran_", v3592);
let v3594 = module_fn_35(p_t, "Unit", v3593, v3438);
return v3594;
}
let v3595 = rt_concat(v3438, ")");
let v3596 = g_cat(v3582, "(", v3595);
let v3597 = g_storeTemp(p_t, "Unit", v3596);
return v3597;
}
let v3598 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v3598, "")) {
let v3600 = rt_eq(v3557, "tasks::sleep");
if (!v3600) {
v3600 = rt_eq(v3557, "tasks::yield_now"); }
if (v3600) {
let v3602 = "rt_taskYield";
if (rt_eq(v3557, "tasks::sleep")) {
g_same(p_t, "Int:", v3437);
v3602 = "rt_taskSleep";
}
else {
g_same(p_t, "", v3437);
}
let v3605 = g_x64(p_t);
if (v3605) {
let v3607 = g_taskKind(p_t, "Unit");
let v3608 = rt_bytes(v3602);
let v3609 = rt_cut(v3602, 3n, v3608);
let v3610 = rt_concat("gran_", v3609);
let v3611 = module_fn_35(p_t, v3607, v3610, v3438);
return v3611;
}
let v3612 = g_taskKind(p_t, "Unit");
let v3613 = rt_concat(v3438, ")");
let v3614 = g_cat(v3602, "(", v3613);
let v3615 = g_storeTemp(p_t, v3612, v3614);
return v3615;
}
let v3616 = rt_eq(v3557, "tasks::cancel");
if (!v3616) {
v3616 = rt_eq(v3557, "tasks::cancelled"); }
if (v3616) {
g_same(p_t, "Task_Unit:", v3437);
let v3618 = g_x64(p_t);
if (v3618) {
if (rt_eq(v3557, "tasks::cancel")) {
let v3621 = module_fn_35(p_t, "Bool", "gran_taskCancel", v3438);
return v3621;
}
let v3622 = module_fn_35(p_t, "Bool", "gran_taskCancelled", v3438);
return v3622;
}
if (rt_eq(v3557, "tasks::cancel")) {
let v3624 = g_cat("rt_taskCancel(", v3438, ")");
let v3625 = g_storeTemp(p_t, "Bool", v3624);
return v3625;
}
let v3626 = g_cat("rt_taskCancelled(", v3438, ")");
let v3627 = g_storeTemp(p_t, "Bool", v3626);
return v3627;
}
if (rt_eq(v3557, "tasks::ready")) {
let v3629 = g_isTask(v3439);
let v3630 = (!v3629);
if (!v3630) {
let v3631 = rt_concat(v3439, ":");
v3630 = !rt_eq(v3437, v3631); }
if (v3630) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v3633 = g_x64(p_t);
if (v3633) {
let v3635 = module_fn_35(p_t, "Bool", "gran_taskReady", v3438);
return v3635;
}
let v3636 = g_cat("rt_taskReady(", v3438, ")");
let v3637 = g_storeTemp(p_t, "Bool", v3636);
return v3637;
}
}
let v3638 = g_key("fn", v3557);
let v3639 = rt_lookup(p_t, v3638);
let v3640 = v3639;
if (rt_eq(v3640, "")) {
let v3642 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v3642);
}
let v3643 = g_key("async", v3557);
let v3644 = rt_lookup(p_t, v3643);
if (!rt_eq(v3644, "")) {
let v3646 = g_taskKind(p_t, v3640);
v3640 = v3646;
}
let v3647 = g_key("params", v3557);
let v3648 = rt_lookup(p_t, v3647);
let v3649 = v3648;
if (!rt_eq(v3649, v3437)) {
let v3651 = g_showTypes(v3649);
let v3652 = rt_concat("expected ", v3651);
let v3653 = g_showTypes(v3437);
let v3654 = g_cat(v3652, ", got ", v3653);
g_errorAt(p_t, p_token, v3654);
}
let v3655 = g_key("symbol", v3557);
let v3656 = rt_lookup(p_t, v3655);
let v3657 = v3656;
if (rt_eq(v3657, "")) {
let v3659 = rt_concat("g_", v3557);
v3657 = v3659;
}
let v3660 = g_key("builtin", v3557);
let v3661 = rt_lookup(p_t, v3660);
if (!rt_eq(v3661, "")) {
let v3663 = rt_bytes(v3557);
let v3664 = (v3663>=4n);
if (v3664) {
let v3665 = rt_cut(v3557, 0n, 4n);
v3664 = rt_eq(v3665, "host"); }
if (v3664) {
rt_put(p_t, "io", "yes");
if (rt_eq(v3557, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v3668 = rt_eq(v3557, "hostListen");
if (!v3668) {
v3668 = rt_eq(v3557, "hostPoll"); }
let v3669 = v3668;
if (!v3669) {
v3669 = rt_eq(v3557, "hostReply"); }
let v3670 = v3669;
if (!v3670) {
v3670 = rt_eq(v3557, "hostStop"); }
let v3671 = v3670;
if (!v3671) {
v3671 = rt_eq(v3557, "hostChannel"); }
if (v3671) {
rt_put(p_t, "serverHost", "yes");
}
let v3673 = rt_eq(v3557, "hostLaunch");
if (!v3673) {
v3673 = rt_eq(v3557, "hostJob"); }
let v3674 = v3673;
if (!v3674) {
v3674 = rt_eq(v3557, "hostSleep"); }
if (v3674) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v3557, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v3557, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v3678 = rt_eq(v3557, "hostRedis");
if (!v3678) {
v3678 = rt_eq(v3557, "hostRedisStart"); }
let v3679 = v3678;
if (!v3679) {
v3679 = rt_eq(v3557, "hostRedisPoll"); }
if (v3679) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v3557, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v3682 = rt_eq(v3557, "hostDownload");
if (!v3682) {
v3682 = rt_eq(v3557, "hostReceive"); }
if (v3682) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v3557, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v3685 = rt_eq(v3557, "hostStream");
if (!v3685) {
v3685 = rt_eq(v3557, "hostChunk"); }
let v3686 = v3685;
if (!v3686) {
v3686 = rt_eq(v3557, "hostSend"); }
if (v3686) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v3688 = rt_concat("rt_", v3557);
v3657 = v3688;
let v3689 = rt_bytes(v3557);
let v3690 = (v3689>4n);
if (v3690) {
let v3691 = rt_cut(v3557, 0n, 4n);
v3690 = rt_eq(v3691, "ui::"); }
if (v3690) {
let v3693 = rt_bytes(v3557);
let v3694 = rt_cut(v3557, 4n, v3693);
let v3695 = rt_concat("ui.", v3694);
v3657 = v3695;
}
}
let v3696 = g_x64(p_t);
if (v3696) {
if (rt_eq(v3557, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v3557, "runtimeFree")) {
let v3700 = rt_hasKey(p_t, "freestanding");
if (v3700) {
let v3702 = module_fn_26(p_t, "Bool", "true");
return v3702;
}
let v3703 = module_fn_26(p_t, "Bool", "false");
return v3703;
}
let v3704 = g_key("struct", v3557);
let v3705 = rt_lookup(p_t, v3704);
if (!rt_eq(v3705, "")) {
let v3707 = module_fn_36(p_t, v3557, v3438);
return v3707;
}
let v3708 = g_key("builtin", v3557);
let v3709 = rt_lookup(p_t, v3708);
if (!rt_eq(v3709, "")) {
let v3711 = rt_concat("gran_", v3557);
v3657 = v3711;
}
let v3712 = module_fn_35(p_t, v3640, v3657, v3438);
return v3712;
}
let v3713 = g_native(p_t);
let v3714 = v3713;
if (v3714) {
let v3715 = g_key("struct", v3557);
let v3716 = rt_lookup(p_t, v3715);
v3714 = !rt_eq(v3716, ""); }
if (v3714) {
let v3718 = g_cat("(R_", v3557, "){");
let v3719 = g_cat(v3718, v3438, "}");
let v3720 = g_storeTemp(p_t, v3640, v3719);
return v3720;
}
let v3721 = rt_concat(v3438, ")");
let v3722 = g_cat(v3657, "(", v3721);
let v3723 = g_storeTemp(p_t, v3640, v3722);
return v3723;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v3726 = g_native(p_t);
if ((!v3726)) {
let v3728 = g_cat("rt_index(", p_values, ")");
let v3729 = g_storeTemp(p_t, p_elem, v3728);
return v3729;
}
let v3730 = g_typename(p_elem);
let v3731 = g_cat("*(", v3730, " *)rt_element(");
let v3732 = g_cat(v3731, p_values, ")");
let v3733 = g_storeTemp(p_t, p_elem, v3732);
return v3733;
}
function g_listLiteral(p_t) {
let v3736 = rt_lookup(p_t, "hint");
let v3737 = g_key("element", v3736);
let v3738 = rt_lookup(p_t, v3737);
let v3739 = v3738;
rt_put(p_t, "hint", "");
let v3740 = "";
let v3741 = 0n;
let v3742 = true;
while (true) {
let v3743 = v3742;
if (v3743) {
let v3744 = g_peek(p_t);
v3743 = !rt_eq(v3744, "]"); }
if (!(v3743)) break;
let v3746 = g_expression(p_t, 1n);
let v3747 = v3746;
if (rt_eq(v3739, "")) {
v3739 = v3747.m_kind;
}
g_same(p_t, v3739, v3747.m_kind);
if ((v3741>0n)) {
let v3750 = rt_concat(v3740, ", ");
v3740 = v3750;
}
let v3751 = rt_concat(v3740, v3747.m_code);
v3740 = v3751;
let v3752 = rt_add(v3741, 1n);
v3741 = v3752;
let v3753 = g_accept(p_t, ",");
v3742 = v3753;
}
g_requireToken(p_t, "]");
if (rt_eq(v3739, "")) {
v3739 = "Int";
}
let v3755 = g_listKind(p_t, v3739);
let v3756 = v3755;
let v3757 = g_x64(p_t);
if (v3757) {
let v3759 = module_fn_39(p_t, v3740, v3756, v3739);
return v3759;
}
let v3760 = g_native(p_t);
if ((!v3760)) {
let v3762 = g_cat("[", v3740, "]");
let v3763 = g_storeTemp(p_t, v3756, v3762);
return v3763;
}
if (!rt_eq(v3739, "Int")) {
let v3765 = "NULL";
let v3766 = g_managed(v3739);
if (v3766) {
let v3768 = g_typename(v3739);
let v3769 = rt_concat("rt_trace_", v3768);
v3765 = v3769;
}
let v3770 = "NULL";
if ((v3741>0n)) {
let v3772 = g_typename(v3739);
let v3773 = g_cat("(", v3772, "[]){");
let v3774 = g_cat(v3773, v3740, "}");
v3770 = v3774;
}
let v3775 = g_typename(v3739);
let v3776 = g_cat("sizeof(", v3775, "), ");
let v3777 = v3776;
let v3778 = rt_digits(v3741);
let v3779 = g_cat(v3778, ", ", v3777);
let v3780 = g_cat(v3770, ", ", v3779);
let v3781 = v3780;
let v3782 = rt_concat(v3765, ")");
let v3783 = g_cat("rt_vector(", v3781, v3782);
let v3784 = g_storeTemp(p_t, v3756, v3783);
return v3784;
}
if ((v3741==0n)) {
let v3786 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v3786;
}
let v3787 = g_cat("rt_list((Int[]){", v3740, "}, ");
let v3788 = v3787;
let v3789 = rt_digits(v3741);
let v3790 = g_cat(v3788, v3789, ")");
let v3791 = g_storeTemp(p_t, "Ints", v3790);
return v3791;
}
function g_quoteToken(p_t, p_word) {
let v3794 = g_native(p_t);
let v3795 = v3794;
let v3796 = rt_lookup(p_t, "web");
let v3797 = rt_eq(v3796, "yes");
let v3798 = (!v3795);
if (v3798) {
v3798 = (!v3797); }
if (v3798) {
return p_word;
}
let v3800 = rt_dictionary();
let v3801 = v3800;
let v3802 = 0n;
let v3803 = 0n;
while (true) {
let v3804 = rt_bytes(p_word);
if (!((v3803<v3804))) break;
let v3806 = rt_byteAt(p_word, v3803);
let v3807 = v3806;
let v3808 = v3795;
if (v3808) {
v3808 = (v3807==63n); }
let v3809 = v3808;
if (!v3809) {
let v3810 = v3797;
if (v3810) {
v3810 = (v3807==60n); }
v3809 = v3810; }
if (v3809) {
let v3812 = rt_cut(p_word, v3802, v3803);
rt_pushText(v3801, v3812);
if (v3795) {
rt_pushText(v3801, "\\?");
}
else {
rt_pushText(v3801, "\\x3c");
}
let v3815 = rt_add(v3803, 1n);
v3802 = v3815;
}
let v3816 = rt_add(v3803, 1n);
v3803 = v3816;
}
let v3817 = rt_cut(p_word, v3802, v3803);
rt_pushText(v3801, v3817);
let v3818 = rt_finish(v3801);
return v3818;
}
function g_suspend(p_t, p_job) {
let v3821 = rt_lookup(p_t, "suspends");
if (rt_eq(v3821, "")) {
g_error(p_t, "await requires async fn");
}
let v3823 = g_parsingTemplate(p_t);
if (v3823) {
let v3825 = g_Expr("Generic", "");
return v3825;
}
let v3826 = g_key("joined", p_job.m_kind);
let v3827 = rt_lookup(p_t, v3826);
let v3828 = v3827;
if (rt_eq(v3828, "")) {
g_error(p_t, "await expects a Task");
}
let v3830 = g_x64(p_t);
if (v3830) {
let v3832 = module_fn_31(p_t, p_job, v3828);
return v3832;
}
let v3833 = g_native(p_t);
if ((!v3833)) {
let v3835 = g_cat("(yield ", p_job.m_code, ")");
let v3836 = g_storeTemp(p_t, v3828, v3835);
return v3836;
}
let v3837 = rt_lookup(p_t, "counter");
let v3838 = rt_number(v3837);
let v3839 = rt_add(v3838, 1n);
let v3840 = rt_digits(v3839);
let v3841 = v3840;
rt_put(p_t, "counter", v3841);
let v3842 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v3842);
let v3843 = g_cat("self->pc = ", v3841, "; return; case ");
let v3844 = g_cat(v3843, v3841, ":;");
g_emit(p_t, v3844);
let v3845 = g_Expr("Unit", "");
let v3846 = v3845;
if (!rt_eq(v3828, "Unit")) {
let v3848 = g_typename(v3828);
let v3849 = g_cat("*(", v3848, " *)self->wait->value");
let v3850 = g_storeTemp(p_t, v3828, v3849);
v3846 = v3850;
}
g_emit(p_t, "self->wait = NULL;");
return v3846;
}
function g_closure(p_t) {
let v3853 = rt_lookup(p_t, "lambda");
if (!rt_eq(v3853, "")) {
g_error(p_t, "nested closure");
}
let v3855 = g_identifier(p_t);
let v3856 = v3855;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v3857 = g_fresh(p_t);
let v3858 = v3857;
let v3859 = rt_lookup(p_t, "scope");
let v3860 = v3859;
let v3861 = g_key("parent", v3858);
rt_put(p_t, v3861, v3860);
rt_put(p_t, "scope", v3858);
g_bind(p_t, v3856, "Int", "arg", false);
rt_put(p_t, "lambda", v3858);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v3862 = g_x64(p_t);
if (v3862) {
module_fn_43(p_t, v3858);
}
let v3864 = g_expression(p_t, 1n);
let v3865 = v3864;
g_same(p_t, "Int", v3865.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v3860);
let v3866 = rt_lookup(p_t, "captures");
let v3867 = v3866;
let v3868 = g_x64(p_t);
if (v3868) {
let v3870 = module_fn_44(p_t, v3858, v3865.m_code, v3867);
return v3870;
}
let v3871 = g_native(p_t);
if ((!v3871)) {
let v3873 = g_cat("((env)=>arg=>", v3865.m_code, ")([");
let v3874 = v3873;
let v3875 = g_cat(v3874, v3867, "])");
let v3876 = g_storeTemp(p_t, "IntFn", v3875);
return v3876;
}
let v3877 = rt_concat("lambda_", v3858);
let v3878 = v3877;
let v3879 = g_cat("static Int ", v3878, "(Int arg, const Int *env) { (void)env; return ");
let v3880 = v3879;
let v3881 = g_cat(v3880, v3865.m_code, "; }");
g_declareType(p_t, v3881);
let v3882 = g_cat("rt_closure(", v3878, ",(Int[]){");
let v3883 = g_cat(v3882, v3867, "},sizeof(Int)*");
let v3884 = v3883;
let v3885 = rt_lookup(p_t, "captureCount");
let v3886 = g_cat(v3884, v3885, ")");
let v3887 = g_storeTemp(p_t, "IntFn", v3886);
return v3887;
}
function g_interpolate(p_t, p_raw) {
let v3890 = 1n;
let v3891 = v3890;
let v3892 = "\"\"";
while (true) {
let v3893 = rt_bytes(p_raw);
let v3894 = rt_sub(v3893, 1n);
if (!((v3890<v3894))) break;
let v3896 = rt_byteAt(p_raw, v3890);
if ((v3896==123n)) {
let v3898 = rt_cut(p_raw, v3891, v3890);
let v3899 = g_cat("\"", v3898, "\"");
let v3900 = g_quoteToken(p_t, v3899);
let v3901 = v3900;
let v3902 = g_cat("rt_concat(", v3892, ",");
let v3903 = g_cat(v3902, v3901, ")");
v3892 = v3903;
let v3904 = rt_add(v3890, 1n);
v3890 = v3904;
let v3905 = v3890;
while (true) {
let v3906 = rt_bytes(p_raw);
let v3907 = rt_sub(v3906, 1n);
let v3908 = (v3890<v3907);
if (v3908) {
let v3909 = rt_byteAt(p_raw, v3890);
v3908 = (v3909!=125n); }
if (!(v3908)) break;
let v3911 = rt_add(v3890, 1n);
v3890 = v3911;
}
let v3912 = rt_bytes(p_raw);
let v3913 = rt_sub(v3912, 1n);
if ((v3890==v3913)) {
g_error(p_t, "unclosed interpolation");
}
let v3915 = rt_cut(p_raw, v3905, v3890);
let v3916 = rt_lookup(p_t, "pos");
let v3917 = g_variable(p_t, v3915, v3916);
let v3918 = v3917;
let v3919 = v3918.m_code;
if (rt_eq(v3918.m_kind, "Int")) {
let v3921 = g_cat("rt_digits(", v3919, ")");
v3919 = v3921;
}
else {
if (rt_eq(v3918.m_kind, "Bool")) {
let v3923 = g_cat("(", v3919, " ? \"true\" : \"false\")");
v3919 = v3923;
}
else {
g_same(p_t, "Str", v3918.m_kind);
}
}
let v3925 = g_cat("rt_concat(", v3892, ",");
let v3926 = g_cat(v3925, v3919, ")");
v3892 = v3926;
let v3927 = rt_add(v3890, 1n);
v3891 = v3927;
}
let v3928 = rt_add(v3890, 1n);
v3890 = v3928;
}
let v3929 = rt_cut(p_raw, v3891, v3890);
let v3930 = g_cat("\"", v3929, "\"");
let v3931 = g_quoteToken(p_t, v3930);
let v3932 = v3931;
let v3933 = g_cat("rt_concat(", v3892, ",");
let v3934 = g_cat(v3933, v3932, ")");
let v3935 = g_storeTemp(p_t, "Str", v3934);
return v3935;
}
function g_atom(p_t) {
let v3938 = rt_lookup(p_t, "lambda");
let v3939 = !rt_eq(v3938, "");
if (v3939) {
let v3940 = g_peek(p_t);
let v3941 = rt_byteAt(v3940, 0n);
let v3942 = g_letter(v3941);
v3939 = (!v3942); }
let v3943 = v3939;
if (v3943) {
let v3944 = g_peek(p_t);
let v3945 = rt_byteAt(v3944, 0n);
let v3946 = g_digit(v3945);
v3943 = (!v3946); }
let v3947 = v3943;
if (v3947) {
let v3948 = g_peek(p_t);
v3947 = !rt_eq(v3948, "("); }
let v3949 = v3947;
if (v3949) {
let v3950 = g_peek(p_t);
v3949 = !rt_eq(v3950, "-"); }
if (v3949) {
g_error(p_t, "expected integer closure operand");
}
let v3952 = g_accept(p_t, "|");
if (v3952) {
let v3954 = g_closure(p_t);
return v3954;
}
let v3955 = g_peek(p_t);
let v3956 = rt_eq(v3955, "f");
if (v3956) {
let v3957 = rt_lookup(p_t, "pos");
let v3958 = rt_number(v3957);
let v3959 = rt_add(v3958, 1n);
let v3960 = rt_digits(v3959);
let v3961 = rt_lookup(p_t, v3960);
let v3962 = rt_byteAt(v3961, 0n);
v3956 = (v3962==34n); }
if (v3956) {
let v3964 = g_take(p_t);
let v3965 = g_x64(p_t);
if (v3965) {
let v3967 = g_take(p_t);
let v3968 = module_fn_45(p_t, v3967);
return v3968;
}
let v3969 = g_take(p_t);
let v3970 = g_interpolate(p_t, v3969);
return v3970;
}
let v3971 = g_accept(p_t, "None");
if (v3971) {
let v3973 = rt_lookup(p_t, "hint");
let v3974 = v3973;
let v3975 = g_key("optional", v3974);
let v3976 = rt_lookup(p_t, v3975);
if (rt_eq(v3976, "")) {
g_error(p_t, "None requires Option type");
}
let v3978 = g_x64(p_t);
if (v3978) {
let v3980 = module_fn_26(p_t, "Int", "0");
let v3981 = v3980;
let v3982 = module_fn_40(p_t, v3974, "Int", v3981.m_code, false);
return v3982;
}
let v3983 = g_native(p_t);
if (v3983) {
let v3985 = g_typename(v3974);
let v3986 = g_cat("(", v3985, "){0}");
let v3987 = g_storeTemp(p_t, v3974, v3986);
return v3987;
}
let v3988 = g_storeTemp(p_t, v3974, "({ok:false})");
return v3988;
}
let v3989 = g_accept(p_t, "await");
if (v3989) {
let v3991 = g_expression(p_t, 7n);
let v3992 = g_suspend(p_t, v3991);
return v3992;
}
let v3993 = g_accept(p_t, "[");
if (v3993) {
let v3995 = g_listLiteral(p_t);
return v3995;
}
let v3996 = g_accept(p_t, "(");
if (v3996) {
let v3998 = g_expression(p_t, 1n);
let v3999 = v3998;
g_requireToken(p_t, ")");
return v3999;
}
let v4000 = g_accept(p_t, "!");
if (v4000) {
let v4002 = g_expression(p_t, 7n);
let v4003 = v4002;
g_same(p_t, "Bool", v4003.m_kind);
let v4004 = g_x64(p_t);
if (v4004) {
let v4006 = module_fn_35(p_t, "Bool", "gran_not", v4003.m_code);
return v4006;
}
let v4007 = g_cat("(!", v4003.m_code, ")");
let v4008 = g_Expr("Bool", v4007);
return v4008;
}
let v4009 = g_accept(p_t, "-");
if (v4009) {
let v4011 = g_expression(p_t, 7n);
let v4012 = v4011;
let v4013 = g_parsingTemplate(p_t);
let v4014 = v4013;
if (v4014) {
v4014 = rt_eq(v4012.m_kind, "Generic"); }
if (v4014) {
return v4012;
}
let v4016 = g_x64(p_t);
let v4017 = v4016;
if (v4017) {
let v4018 = g_floating(v4012.m_kind);
v4017 = v4018; }
if (v4017) {
let v4020 = module_fn_35(p_t, v4012.m_kind, "gran_fneg", v4012.m_code);
return v4020;
}
let v4021 = g_floating(v4012.m_kind);
if (v4021) {
let v4023 = g_cat("(-", v4012.m_code, ")");
let v4024 = g_Expr(v4012.m_kind, v4023);
return v4024;
}
g_same(p_t, "Int", v4012.m_kind);
let v4025 = g_x64(p_t);
if (v4025) {
let v4027 = module_fn_35(p_t, "Int", "gran_neg", v4012.m_code);
return v4027;
}
let v4028 = g_cat("rt_neg(", v4012.m_code, ")");
let v4029 = g_storeTemp(p_t, "Int", v4028);
return v4029;
}
let v4030 = g_peek(p_t);
let v4031 = v4030;
let v4032 = rt_eq(v4031, "true");
if (!v4032) {
v4032 = rt_eq(v4031, "false"); }
if (v4032) {
let v4034 = g_x64(p_t);
if (v4034) {
let v4036 = g_take(p_t);
let v4037 = module_fn_26(p_t, "Bool", v4036);
return v4037;
}
let v4038 = g_take(p_t);
let v4039 = g_Expr("Bool", v4038);
return v4039;
}
let v4040 = rt_byteAt(v4031, 0n);
let v4041 = g_digit(v4040);
if (v4041) {
let v4043 = g_take(p_t);
let v4044 = g_key("floatKind", v4031);
let v4045 = rt_lookup(p_t, v4044);
let v4046 = v4045;
if (!rt_eq(v4046, "")) {
let v4048 = g_key("floatValue", v4031);
let v4049 = rt_lookup(p_t, v4048);
let v4050 = v4049;
let v4051 = g_x64(p_t);
if (v4051) {
let v4053 = g_cat("\"", v4050, "\"");
let v4054 = module_fn_26(p_t, "Str", v4053);
let v4055 = v4054;
let v4056 = "gran_decimalValue";
if (rt_eq(v4046, "F32")) {
v4056 = "gran_single";
}
let v4058 = module_fn_35(p_t, v4046, v4056, v4055.m_code);
return v4058;
}
if (rt_eq(v4046, "F32")) {
let v4060 = g_cat("rt_f32(", v4050, ")");
let v4061 = g_Expr(v4046, v4060);
return v4061;
}
let v4062 = g_Expr(v4046, v4050);
return v4062;
}
let v4063 = "Int";
let v4064 = v4031;
let v4065 = rt_bytes(v4031);
let v4066 = v4065;
let v4067 = rt_sub(v4066, 1n);
let v4068 = rt_byteAt(v4031, v4067);
if ((v4068==117n)) {
v4063 = "UInt";
let v4070 = rt_sub(v4066, 1n);
let v4071 = rt_cut(v4031, 0n, v4070);
v4064 = v4071;
}
else {
let v4072 = rt_sub(v4066, 2n);
let v4073 = rt_byteAt(v4031, v4072);
if ((v4073==117n)) {
v4063 = "Byte";
let v4075 = rt_sub(v4066, 2n);
let v4076 = rt_cut(v4031, 0n, v4075);
v4064 = v4076;
}
}
let v4077 = g_x64(p_t);
if (v4077) {
let v4079 = module_fn_26(p_t, v4063, v4064);
return v4079;
}
let v4080 = g_native(p_t);
if ((!v4080)) {
let v4082 = rt_concat(v4064, "n");
let v4083 = g_Expr(v4063, v4082);
return v4083;
}
if (rt_eq(v4063, "Int")) {
let v4085 = g_cat("INT64_C(", v4064, ")");
let v4086 = g_Expr(v4063, v4085);
return v4086;
}
let v4087 = g_cat("UINT64_C(", v4064, ")");
let v4088 = g_Expr(v4063, v4087);
return v4088;
}
let v4089 = rt_byteAt(v4031, 0n);
if ((v4089==34n)) {
let v4091 = g_x64(p_t);
if (v4091) {
let v4093 = g_take(p_t);
let v4094 = module_fn_26(p_t, "Str", v4093);
return v4094;
}
let v4095 = g_take(p_t);
let v4096 = g_quoteToken(p_t, v4095);
let v4097 = g_Expr("Str", v4096);
return v4097;
}
let v4098 = rt_lookup(p_t, "pos");
let v4099 = v4098;
let v4100 = g_identifier(p_t);
let v4101 = v4100;
let v4102 = g_accept(p_t, "::");
if (v4102) {
let v4104 = v4101;
let v4105 = g_identifier(p_t);
let v4106 = g_cat(v4101, "::", v4105);
v4101 = v4106;
let v4107 = g_key("enum", v4104);
let v4108 = rt_lookup(p_t, v4107);
if (!rt_eq(v4108, "")) {
let v4110 = g_key("case", v4101);
let v4111 = rt_lookup(p_t, v4110);
let v4112 = v4111;
if (rt_eq(v4112, "")) {
g_errorAt(p_t, v4099, "unknown enum variant");
}
let v4114 = g_x64(p_t);
if (v4114) {
let v4116 = module_fn_26(p_t, v4104, v4112);
return v4116;
}
let v4117 = g_native(p_t);
if (v4117) {
let v4119 = g_Expr(v4104, v4112);
return v4119;
}
let v4120 = rt_concat(v4112, "n");
let v4121 = g_Expr(v4104, v4120);
return v4121;
}
}
let v4122 = g_accept(p_t, "(");
if (v4122) {
let v4124 = rt_lookup(p_t, "currentSpace");
let v4125 = rt_concat(v4124, v4101);
let v4126 = v4125;
let v4127 = g_key("fn", v4126);
let v4128 = rt_lookup(p_t, v4127);
if (!rt_eq(v4128, "")) {
v4101 = v4126;
}
let v4130 = g_Expr("", "");
let v4131 = g_call(p_t, v4101, v4130, v4099);
return v4131;
}
let v4132 = g_variable(p_t, v4101, v4099);
return v4132;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v4137 = rt_eq(p_op, "==");
if (!v4137) {
v4137 = rt_eq(p_op, "!="); }
if (v4137) {
return 3n;
}
let v4139 = rt_eq(p_op, "<");
if (!v4139) {
v4139 = rt_eq(p_op, ">"); }
let v4140 = v4139;
if (!v4140) {
v4140 = rt_eq(p_op, "<="); }
let v4141 = v4140;
if (!v4141) {
v4141 = rt_eq(p_op, ">="); }
if (v4141) {
return 4n;
}
let v4143 = rt_eq(p_op, "+");
if (!v4143) {
v4143 = rt_eq(p_op, "-"); }
if (v4143) {
return 5n;
}
let v4145 = rt_eq(p_op, "*");
if (!v4145) {
v4145 = rt_eq(p_op, "/"); }
let v4146 = v4145;
if (!v4146) {
v4146 = rt_eq(p_op, "%"); }
if (v4146) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v4150 = g_parsingTemplate(p_t);
let v4151 = v4150;
if (v4151) {
let v4152 = rt_eq(p_a.m_kind, "Generic");
if (!v4152) {
v4152 = rt_eq(p_b.m_kind, "Generic"); }
v4151 = v4152; }
if (v4151) {
let v4154 = g_Expr("Generic", "");
return v4154;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v4155 = g_floating(p_a.m_kind);
if (v4155) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v4158 = g_x64(p_t);
if (v4158) {
let v4160 = module_fn_42(p_t, p_op, p_a, p_b);
return v4160;
}
let v4161 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v4162 = g_cat("(", v4161, ")");
let v4163 = v4162;
let v4164 = g_precedence(p_op);
if ((v4164<=4n)) {
let v4166 = g_Expr("Bool", v4163);
return v4166;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v4168 = g_cat("rt_f32(", v4163, ")");
v4163 = v4168;
}
let v4169 = g_storeTemp(p_t, p_a.m_kind, v4163);
return v4169;
}
let v4170 = rt_eq(p_op, "==");
if (!v4170) {
v4170 = rt_eq(p_op, "!="); }
if (v4170) {
if (rt_eq(p_a.m_kind, "Str")) {
let v4173 = g_x64(p_t);
if (v4173) {
let v4175 = module_fn_38(p_t, p_op, p_a, p_b);
return v4175;
}
let v4176 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v4176 = "!rt_eq(";
}
let v4178 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v4179 = g_cat(v4176, v4178, ")");
let v4180 = g_Expr("Bool", v4179);
return v4180;
}
let v4181 = g_scalarInt(p_a.m_kind);
let v4182 = (!v4181);
if (v4182) {
v4182 = !rt_eq(p_a.m_kind, "Bool"); }
let v4183 = v4182;
if (v4183) {
let v4184 = g_key("enum", p_a.m_kind);
let v4185 = rt_lookup(p_t, v4184);
v4183 = rt_eq(v4185, ""); }
if (v4183) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v4188 = g_scalarInt(p_a.m_kind);
if ((!v4188)) {
g_error(p_t, "expected integer operands");
}
}
let v4190 = g_precedence(p_op);
if ((v4190<=4n)) {
let v4192 = g_x64(p_t);
if (v4192) {
let v4194 = module_fn_38(p_t, p_op, p_a, p_b);
return v4194;
}
let v4195 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v4196 = g_cat("(", v4195, ")");
let v4197 = g_Expr("Bool", v4196);
return v4197;
}
let v4198 = "add";
if (rt_eq(p_op, "-")) {
v4198 = "sub";
}
if (rt_eq(p_op, "*")) {
v4198 = "mul";
}
if (rt_eq(p_op, "/")) {
v4198 = "div";
}
if (rt_eq(p_op, "%")) {
v4198 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v4204 = g_cat(p_a.m_kind, "_", v4198);
v4198 = v4204;
}
let v4205 = g_x64(p_t);
if (v4205) {
let v4207 = rt_concat("gran_", v4198);
let v4208 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v4209 = module_fn_35(p_t, p_a.m_kind, v4207, v4208);
return v4209;
}
let v4210 = g_cat("rt_", v4198, "(");
let v4211 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v4212 = g_cat(v4210, v4211, ")");
let v4213 = g_storeTemp(p_t, p_a.m_kind, v4212);
return v4213;
}
function g_expression(p_t, p_minRank) {
let v4216 = g_atom(p_t);
let v4217 = v4216;
while (true) {
let v4218 = g_peek(p_t);
let v4219 = rt_eq(v4218, ".");
if (!v4219) {
let v4220 = g_peek(p_t);
v4219 = rt_eq(v4220, "["); }
if (!(v4219)) break;
let v4222 = g_accept(p_t, "[");
if (v4222) {
let v4224 = g_key("element", v4217.m_kind);
let v4225 = rt_lookup(p_t, v4224);
let v4226 = v4225;
if (rt_eq(v4226, "")) {
g_same(p_t, "Ints", v4217.m_kind);
}
let v4228 = g_expression(p_t, 1n);
let v4229 = v4228;
g_same(p_t, "Int", v4229.m_kind);
g_requireToken(p_t, "]");
let v4230 = g_x64(p_t);
if (v4230) {
let v4232 = v4226;
if (rt_eq(v4232, "")) {
v4232 = "Int";
}
let v4234 = g_cat(v4217.m_code, ", ", v4229.m_code);
let v4235 = module_fn_35(p_t, v4232, "gran_index", v4234);
v4217 = v4235;
}
else {
if (rt_eq(v4226, "")) {
let v4237 = g_cat(v4217.m_code, ", ", v4229.m_code);
let v4238 = g_cat("rt_index(", v4237, ")");
let v4239 = g_storeTemp(p_t, "Int", v4238);
v4217 = v4239;
}
else {
let v4241 = g_cat(v4217.m_code, ", ", v4229.m_code);
let v4242 = g_vectorIndex(p_t, v4226, v4241);
v4217 = v4242;
}
}
}
else {
g_requireToken(p_t, ".");
let v4244 = rt_lookup(p_t, "pos");
let v4245 = v4244;
let v4246 = g_identifier(p_t);
let v4247 = v4246;
let v4248 = rt_eq(v4247, "await");
if (v4248) {
let v4249 = g_isTask(v4217.m_kind);
let v4250 = v4249;
if (!v4250) {
let v4251 = g_parsingTemplate(p_t);
v4250 = v4251; }
v4248 = v4250; }
if (v4248) {
let v4253 = g_suspend(p_t, v4217);
v4217 = v4253;
}
else {
let v4254 = g_accept(p_t, "(");
if (v4254) {
let v4256 = g_cat(v4217.m_kind, "::", v4247);
let v4257 = g_call(p_t, v4256, v4217, v4245);
v4217 = v4257;
}
else {
let v4258 = g_parsingTemplate(p_t);
if (v4258) {
let v4260 = g_Expr("Generic", "");
v4217 = v4260;
}
else {
let v4262 = g_key("field", v4217.m_kind);
let v4263 = g_key(v4262, v4247);
let v4264 = rt_lookup(p_t, v4263);
let v4265 = v4264;
if (rt_eq(v4265, "")) {
let v4267 = rt_concat("unknown field ", v4247);
g_errorAt(p_t, v4245, v4267);
}
let v4268 = g_x64(p_t);
if (v4268) {
let v4270 = g_key("field", v4217.m_kind);
let v4271 = g_key(v4270, v4247);
let v4272 = module_fn_37(p_t, v4217, v4271, v4265);
v4217 = v4272;
}
else {
let v4274 = g_cat(v4217.m_code, ".m_", v4247);
let v4275 = g_Expr(v4265, v4274);
v4217 = v4275;
}
}
}
}
}
}
while (true) {
let v4276 = g_peek(p_t);
let v4277 = g_precedence(v4276);
if (!((v4277>=p_minRank))) break;
let v4279 = g_take(p_t);
let v4280 = v4279;
let v4281 = rt_lookup(p_t, "lambda");
let v4282 = !rt_eq(v4281, "");
if (v4282) {
let v4283 = g_precedence(v4280);
v4282 = (v4283<5n); }
if (v4282) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v4285 = g_precedence(v4280);
let v4286 = v4285;
if ((v4286<=2n)) {
g_same(p_t, "Bool", v4217.m_kind);
let v4288 = v4217;
let v4289 = "";
let v4290 = g_x64(p_t);
if (v4290) {
let v4292 = module_fn_22(p_t, "Bool");
let v4293 = g_Expr("Bool", v4292);
v4288 = v4293;
module_fn_24(p_t, v4217.m_code, v4288.m_code);
let v4294 = module_fn_19(p_t);
v4289 = v4294;
let v4295 = "je ";
if (rt_eq(v4280, "||")) {
v4295 = "jne ";
}
module_fn_27(p_t, v4288.m_code, v4295, v4289);
}
else {
let v4298 = g_storeTemp(p_t, "Bool", v4217.m_code);
v4288 = v4298;
}
let v4299 = v4288.m_code;
if (rt_eq(v4280, "||")) {
let v4301 = rt_concat("!", v4299);
v4299 = v4301;
}
let v4302 = g_cat("if (", v4299, ") {");
g_emit(p_t, v4302);
let v4303 = g_saveRoots(p_t);
let v4304 = v4303;
let v4305 = rt_add(v4286, 1n);
let v4306 = g_expression(p_t, v4305);
let v4307 = v4306;
g_same(p_t, "Bool", v4307.m_kind);
let v4308 = g_x64(p_t);
if (v4308) {
module_fn_24(p_t, v4307.m_code, v4288.m_code);
module_fn_20(p_t, v4289);
}
let v4310 = g_native(p_t);
if (v4310) {
let v4312 = rt_concat(v4307.m_code, ";");
let v4313 = g_cat(v4288.m_code, " = ", v4312);
g_emit(p_t, v4313);
g_restoreRoots(p_t, v4304);
g_emit(p_t, "}");
}
else {
let v4315 = rt_concat(v4307.m_code, "; }");
let v4316 = g_cat(v4288.m_code, " = ", v4315);
g_emit(p_t, v4316);
}
v4217 = v4288;
}
else {
let v4318 = rt_add(v4286, 1n);
let v4319 = g_expression(p_t, v4318);
let v4320 = v4319;
let v4321 = g_combine(p_t, v4280, v4217, v4320);
v4217 = v4321;
}
}
return v4217;
}
function g_conditional(p_t) {
let v4324 = g_expression(p_t, 1n);
let v4325 = v4324;
g_same(p_t, "Bool", v4325.m_kind);
let v4326 = g_cat("if (", v4325.m_code, ") {");
g_emit(p_t, v4326);
let v4327 = "";
let v4328 = "";
let v4329 = g_x64(p_t);
if (v4329) {
let v4331 = module_fn_19(p_t);
v4327 = v4331;
let v4332 = module_fn_19(p_t);
v4328 = v4332;
module_fn_27(p_t, v4325.m_code, "je ", v4327);
}
let v4333 = g_block(p_t);
let v4334 = v4333;
g_emit(p_t, "}");
let v4335 = g_x64(p_t);
if (v4335) {
module_fn_15(p_t, "jmp ", v4328);
module_fn_20(p_t, v4327);
}
let v4337 = g_accept(p_t, "else");
if ((!v4337)) {
let v4339 = g_x64(p_t);
if (v4339) {
module_fn_20(p_t, v4328);
}
return false;
}
g_emit(p_t, "else {");
let v4341 = false;
let v4342 = g_accept(p_t, "if");
if (v4342) {
let v4344 = g_conditional(p_t);
v4341 = v4344;
}
else {
let v4346 = g_block(p_t);
v4341 = v4346;
}
g_emit(p_t, "}");
let v4347 = g_x64(p_t);
if (v4347) {
module_fn_20(p_t, v4328);
}
let v4349 = v4334;
if (v4349) {
v4349 = v4341; }
return v4349;
}
function g_matchArms(p_t) {
let v4352 = g_expression(p_t, 1n);
let v4353 = v4352;
let v4354 = v4353;
let v4355 = "";
let v4356 = g_x64(p_t);
if (v4356) {
let v4358 = module_fn_19(p_t);
v4355 = v4358;
}
else {
let v4360 = g_storeTemp(p_t, v4353.m_kind, v4353.m_code);
v4354 = v4360;
}
g_requireToken(p_t, "{");
let v4361 = rt_dictionary();
let v4362 = v4361;
let v4363 = true;
let v4364 = false;
let v4365 = true;
while (true) {
let v4366 = g_peek(p_t);
if (!(!rt_eq(v4366, "}"))) break;
if (v4364) {
g_error(p_t, "unreachable match arm");
}
let v4369 = "";
if ((!v4363)) {
v4369 = "else ";
}
let v4371 = rt_lookup(p_t, "scope");
let v4372 = v4371;
let v4373 = "";
let v4374 = g_x64(p_t);
if (v4374) {
let v4376 = module_fn_19(p_t);
v4373 = v4376;
}
let v4377 = g_key("payload", v4354.m_kind);
let v4378 = rt_lookup(p_t, v4377);
let v4379 = v4378;
let v4380 = g_accept(p_t, "_");
if (v4380) {
v4364 = true;
let v4382 = rt_concat(v4369, "{");
g_emit(p_t, v4382);
}
else {
let v4383 = g_key("enum", v4354.m_kind);
let v4384 = rt_lookup(p_t, v4383);
if (!rt_eq(v4384, "")) {
let v4386 = g_peek(p_t);
let v4387 = !rt_eq(v4386, v4354.m_kind);
if (!v4387) {
let v4388 = rt_lookup(p_t, "pos");
let v4389 = rt_number(v4388);
let v4390 = rt_add(v4389, 1n);
let v4391 = rt_digits(v4390);
let v4392 = rt_lookup(p_t, v4391);
v4387 = !rt_eq(v4392, "::"); }
if (v4387) {
g_error(p_t, "expected qualified enum variant");
}
let v4394 = rt_lookup(p_t, "pos");
let v4395 = rt_number(v4394);
let v4396 = rt_add(v4395, 2n);
let v4397 = rt_digits(v4396);
let v4398 = rt_lookup(p_t, v4397);
let v4399 = v4398;
let v4400 = g_atom(p_t);
let v4401 = v4400;
g_same(p_t, v4354.m_kind, v4401.m_kind);
let v4402 = g_key("case", v4399);
let v4403 = rt_hasKey(v4362, v4402);
if (v4403) {
g_error(p_t, "duplicate enum arm");
}
let v4405 = g_key("case", v4399);
rt_put(v4362, v4405, "yes");
let v4406 = g_x64(p_t);
if (v4406) {
let v4408 = module_fn_38(p_t, "==", v4354, v4401);
let v4409 = v4408;
module_fn_27(p_t, v4409.m_code, "je ", v4373);
}
let v4410 = 1n;
let v4411 = rt_hasKey(v4362, "count");
if (v4411) {
let v4413 = rt_lookup(v4362, "count");
let v4414 = rt_number(v4413);
let v4415 = rt_add(v4414, 1n);
v4410 = v4415;
}
let v4416 = rt_digits(v4410);
rt_put(v4362, "count", v4416);
let v4417 = rt_digits(v4410);
let v4418 = g_key("enum", v4354.m_kind);
let v4419 = rt_lookup(p_t, v4418);
v4364 = rt_eq(v4417, v4419);
if (v4364) {
let v4421 = rt_concat(v4369, "{");
g_emit(p_t, v4421);
}
else {
let v4423 = rt_concat(v4369, "if (");
let v4424 = g_cat(v4354.m_code, "==", v4401.m_code);
let v4425 = g_cat(v4423, v4424, ") {");
g_emit(p_t, v4425);
}
}
else {
let v4426 = g_key("optional", v4354.m_kind);
let v4427 = rt_lookup(p_t, v4426);
if (!rt_eq(v4427, "")) {
let v4429 = g_take(p_t);
let v4430 = v4429;
let v4431 = !rt_eq(v4430, "Some");
if (v4431) {
v4431 = !rt_eq(v4430, "None"); }
if (v4431) {
g_error(p_t, "expected Some or None");
}
let v4433 = rt_hasKey(v4362, v4430);
if (v4433) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v4362, v4430, "yes");
let v4435 = g_x64(p_t);
if (v4435) {
module_fn_41(p_t, v4354, rt_eq(v4430, "Some"), v4373);
}
let v4437 = rt_concat(v4354.m_code, ".ok");
let v4438 = v4437;
if (rt_eq(v4430, "Some")) {
g_requireToken(p_t, "(");
let v4440 = g_identifier(p_t);
let v4441 = v4440;
g_requireToken(p_t, ")");
let v4442 = g_fresh(p_t);
let v4443 = v4442;
let v4444 = g_key("parent", v4443);
rt_put(p_t, v4444, v4372);
rt_put(p_t, "scope", v4443);
let v4445 = g_key("optional", v4354.m_kind);
let v4446 = rt_lookup(p_t, v4445);
let v4447 = v4446;
let v4448 = rt_concat(v4354.m_code, ".val");
let v4449 = v4448;
let v4450 = g_x64(p_t);
if (v4450) {
let v4452 = module_fn_35(p_t, v4447, "gran_value", v4354.m_code);
v4449 = v4452.m_code;
}
g_bind(p_t, v4441, v4447, v4449, false);
}
else {
let v4454 = rt_concat("!", v4438);
v4438 = v4454;
}
if (v4363) {
let v4456 = g_cat("if (", v4438, ") {");
g_emit(p_t, v4456);
}
else {
g_emit(p_t, "else {");
v4364 = true;
}
}
else {
let v4458 = !rt_eq(v4379, "");
if (!v4458) {
let v4459 = g_parsingTemplate(p_t);
let v4460 = v4459;
if (v4460) {
let v4461 = g_peek(p_t);
let v4462 = rt_eq(v4461, "Ok");
if (!v4462) {
let v4463 = g_peek(p_t);
v4462 = rt_eq(v4463, "Err"); }
v4460 = v4462; }
v4458 = v4460; }
if (v4458) {
let v4465 = g_take(p_t);
let v4466 = v4465;
let v4467 = !rt_eq(v4466, "Ok");
if (v4467) {
v4467 = !rt_eq(v4466, "Err"); }
if (v4467) {
g_error(p_t, "expected Ok or Err");
}
let v4469 = rt_lookup(v4362, v4466);
if (!rt_eq(v4469, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v4362, v4466, "yes");
g_requireToken(p_t, "(");
let v4471 = g_identifier(p_t);
let v4472 = v4471;
g_requireToken(p_t, ")");
let v4473 = g_fresh(p_t);
let v4474 = v4473;
let v4475 = g_key("parent", v4474);
rt_put(p_t, v4475, v4372);
rt_put(p_t, "scope", v4474);
let v4476 = rt_concat(v4354.m_code, ".ok");
let v4477 = v4476;
if (rt_eq(v4466, "Err")) {
let v4479 = rt_concat("!", v4477);
v4477 = v4479;
}
if (v4363) {
let v4481 = g_cat("if (", v4477, ") {");
g_emit(p_t, v4481);
}
else {
g_emit(p_t, "else {");
v4364 = true;
}
let v4483 = g_x64(p_t);
if (v4483) {
module_fn_41(p_t, v4354, rt_eq(v4466, "Ok"), v4373);
let v4485 = v4379;
if (rt_eq(v4466, "Err")) {
v4485 = "Str";
}
let v4487 = module_fn_35(p_t, v4485, "gran_value", v4354.m_code);
let v4488 = v4487;
g_bind(p_t, v4472, v4485, v4488.m_code, false);
}
else {
let v4489 = g_parsingTemplate(p_t);
if (v4489) {
let v4491 = g_fresh(p_t);
g_bind(p_t, v4472, "Generic", v4491, false);
}
else {
if (rt_eq(v4466, "Ok")) {
let v4493 = rt_concat(v4354.m_code, ".val");
g_bind(p_t, v4472, v4379, v4493, false);
}
else {
let v4495 = rt_concat(v4354.m_code, ".err");
g_bind(p_t, v4472, "Str", v4495, false);
}
}
}
}
else {
let v4497 = g_accept(p_t, "-");
let v4498 = v4497;
let v4499 = g_peek(p_t);
let v4500 = v4499;
let v4501 = rt_byteAt(v4500, 0n);
let v4502 = g_digit(v4501);
let v4503 = (!v4502);
if (v4503) {
let v4504 = rt_byteAt(v4500, 0n);
v4503 = (v4504!=34n); }
let v4505 = v4503;
if (v4505) {
v4505 = !rt_eq(v4500, "true"); }
let v4506 = v4505;
if (v4506) {
v4506 = !rt_eq(v4500, "false"); }
if (v4506) {
g_error(p_t, "expected literal or _");
}
let v4508 = g_key("floatKind", v4500);
let v4509 = rt_lookup(p_t, v4508);
if (!rt_eq(v4509, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v4511 = g_atom(p_t);
let v4512 = v4511;
let v4513 = v4500;
if (v4498) {
g_same(p_t, "Int", v4512.m_kind);
let v4515 = g_x64(p_t);
if (v4515) {
let v4517 = module_fn_35(p_t, "Int", "gran_neg", v4512.m_code);
v4512 = v4517;
}
else {
let v4519 = rt_concat("-", v4512.m_code);
let v4520 = g_Expr("Int", v4519);
v4512 = v4520;
}
if (!rt_eq(v4500, "0")) {
let v4522 = rt_concat("-", v4500);
v4513 = v4522;
}
}
let v4523 = rt_lookup(v4362, v4513);
if (!rt_eq(v4523, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v4362, v4513, "yes");
let v4525 = g_combine(p_t, "==", v4354, v4512);
let v4526 = v4525;
let v4527 = g_x64(p_t);
if (v4527) {
module_fn_27(p_t, v4526.m_code, "je ", v4373);
}
let v4529 = rt_lookup(v4362, "true");
let v4530 = !rt_eq(v4529, "");
if (v4530) {
let v4531 = rt_lookup(v4362, "false");
v4530 = !rt_eq(v4531, ""); }
if (v4530) {
v4364 = true;
g_emit(p_t, "else {");
}
else {
let v4534 = rt_concat(v4369, "if (");
let v4535 = g_cat(v4534, v4526.m_code, ") {");
g_emit(p_t, v4535);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v4536 = g_block(p_t);
if ((!v4536)) {
v4365 = false;
}
let v4538 = g_x64(p_t);
if (v4538) {
module_fn_15(p_t, "jmp ", v4355);
module_fn_20(p_t, v4373);
}
rt_put(p_t, "scope", v4372);
g_emit(p_t, "}");
v4363 = false;
let v4540 = g_peek(p_t);
if (!rt_eq(v4540, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v4364)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v4543 = g_x64(p_t);
if (v4543) {
module_fn_20(p_t, v4355);
}
let v4545 = g_take(p_t);
return v4365;
}
function g_returnValue(p_t, p_value) {
let v4548 = g_x64(p_t);
if (v4548) {
module_fn_32(p_t, p_value);
return;
}
let v4550 = g_inFrame(p_t);
if (v4550) {
if (!rt_eq(p_value, "")) {
let v4553 = rt_lookup(p_t, "return");
let v4554 = g_typename(v4553);
let v4555 = g_cat("*(", v4554, " *)self->value = ");
let v4556 = g_cat(v4555, p_value, ";");
g_emit(p_t, v4556);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v4560 = g_cat("return ", p_value, ";");
g_emit(p_t, v4560);
}
}
}
function g_debugPoint(p_t) {
let v4563 = rt_lookup(p_t, "pos");
let v4564 = g_key("line", v4563);
let v4565 = rt_lookup(p_t, v4564);
let v4566 = v4565;
let v4567 = rt_eq(v4566, "");
if (!v4567) {
let v4568 = g_parsingTemplate(p_t);
v4567 = v4568; }
if (v4567) {
return;
}
let v4570 = rt_lookup(p_t, "scope");
let v4571 = v4570;
let v4572 = "";
while (true) {
if (!(!rt_eq(v4571, ""))) break;
let v4574 = g_key("visible", v4571);
let v4575 = rt_lookup(p_t, v4574);
let v4576 = rt_concat(v4575, v4572);
v4572 = v4576;
let v4577 = g_key("parent", v4571);
let v4578 = rt_lookup(p_t, v4577);
v4571 = v4578;
}
let v4579 = rt_lookup(p_t, "debugFn");
let v4580 = g_cat("rt_debug(\"", v4579, "\",");
let v4581 = v4580;
let v4582 = g_cat(v4581, v4566, ",{");
let v4583 = g_cat(v4582, v4572, "});");
g_emit(p_t, v4583);
}
function g_statement(p_t) {
let v4586 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v4586, "")) {
g_debugPoint(p_t);
}
let v4588 = "";
let v4589 = g_peek(p_t);
if (!rt_eq(v4589, "return")) {
let v4591 = g_saveRoots(p_t);
v4588 = v4591;
}
let v4592 = g_accept(p_t, "match");
if (v4592) {
let v4594 = g_matchArms(p_t);
let v4595 = v4594;
g_restoreRoots(p_t, v4588);
return v4595;
}
let v4596 = g_accept(p_t, "if");
if (v4596) {
let v4598 = g_conditional(p_t);
let v4599 = v4598;
g_restoreRoots(p_t, v4588);
return v4599;
}
let v4600 = g_accept(p_t, "while");
if (v4600) {
let v4602 = "";
let v4603 = "";
let v4604 = g_x64(p_t);
if (v4604) {
let v4606 = module_fn_19(p_t);
v4602 = v4606;
let v4607 = module_fn_19(p_t);
v4603 = v4607;
module_fn_20(p_t, v4602);
let v4608 = rt_hasKey(p_t, "raw");
if ((!v4608)) {
module_fn_15(p_t, "call ", "gran_collect");
}
}
g_emit(p_t, "while (true) {");
let v4610 = g_native(p_t);
if (v4610) {
g_emit(p_t, "rt_collect();");
}
let v4612 = g_expression(p_t, 1n);
let v4613 = v4612;
g_same(p_t, "Bool", v4613.m_kind);
g_restoreRoots(p_t, v4588);
let v4614 = g_cat("if (!(", v4613.m_code, ")) break;");
g_emit(p_t, v4614);
let v4615 = g_x64(p_t);
if (v4615) {
module_fn_27(p_t, v4613.m_code, "je ", v4603);
}
let v4617 = g_block(p_t);
let v4618 = g_x64(p_t);
if (v4618) {
module_fn_15(p_t, "jmp ", v4602);
module_fn_20(p_t, v4603);
}
g_restoreRoots(p_t, v4588);
g_emit(p_t, "}");
return false;
}
let v4620 = g_accept(p_t, "return");
if (v4620) {
let v4622 = rt_lookup(p_t, "return");
let v4623 = v4622;
let v4624 = g_peek(p_t);
if (rt_eq(v4624, ";")) {
g_same(p_t, v4623, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v4623);
let v4627 = g_expression(p_t, 1n);
let v4628 = v4627;
rt_put(p_t, "hint", "");
if (rt_eq(v4628.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v4623, v4628.m_kind);
g_returnValue(p_t, v4628.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v4630 = g_peek(p_t);
let v4631 = rt_eq(v4630, "var");
if (!v4631) {
let v4632 = g_peek(p_t);
v4631 = rt_eq(v4632, "let"); }
if (v4631) {
let v4634 = g_take(p_t);
let v4635 = rt_eq(v4634, "var");
let v4636 = g_identifier(p_t);
let v4637 = v4636;
let v4638 = "";
let v4639 = g_accept(p_t, ":");
if (v4639) {
let v4641 = g_kindOf(p_t);
v4638 = v4641;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v4638);
let v4642 = g_expression(p_t, 1n);
let v4643 = v4642;
rt_put(p_t, "hint", "");
let v4644 = g_accept(p_t, "?");
if (v4644) {
let v4646 = rt_lookup(p_t, "return");
let v4647 = v4646;
let v4648 = g_key("payload", v4643.m_kind);
let v4649 = rt_lookup(p_t, v4648);
let v4650 = v4649;
let v4651 = g_parsingTemplate(p_t);
if (v4651) {
let v4653 = g_Expr("Generic", "");
v4643 = v4653;
}
else {
let v4655 = rt_eq(v4650, "");
if (!v4655) {
let v4656 = g_key("payload", v4647);
let v4657 = rt_lookup(p_t, v4656);
v4655 = rt_eq(v4657, ""); }
if (v4655) {
g_error(p_t, "? needs a Result value and return type");
}
let v4659 = g_x64(p_t);
if (v4659) {
let v4661 = module_fn_19(p_t);
let v4662 = v4661;
module_fn_41(p_t, v4643, false, v4662);
module_fn_32(p_t, v4643.m_code);
module_fn_20(p_t, v4662);
let v4663 = module_fn_35(p_t, v4650, "gran_value", v4643.m_code);
v4643 = v4663;
}
else {
let v4665 = rt_concat(v4643.m_code, ".err");
let v4666 = g_variant(p_t, v4647, false, v4665);
let v4667 = v4666;
let v4668 = g_cat("if (!", v4643.m_code, ".ok) {");
g_emit(p_t, v4668);
g_returnValue(p_t, v4667);
g_emit(p_t, "}");
let v4669 = rt_concat(v4643.m_code, ".val");
let v4670 = g_Expr(v4650, v4669);
v4643 = v4670;
}
}
}
if (!rt_eq(v4638, "")) {
g_same(p_t, v4638, v4643.m_kind);
}
if (rt_eq(v4643.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v4673 = g_fresh(p_t);
let v4674 = g_localSlot(p_t, v4643.m_kind, v4673);
let v4675 = v4674;
let v4676 = g_x64(p_t);
if (v4676) {
let v4678 = module_fn_22(p_t, v4643.m_kind);
v4675 = v4678;
module_fn_24(p_t, v4643.m_code, v4675);
}
g_bind(p_t, v4637, v4643.m_kind, v4675, v4635);
let v4679 = g_declaration(p_t, v4643.m_kind, v4675);
let v4680 = rt_concat(v4643.m_code, ";");
let v4681 = g_cat(v4679, " = ", v4680);
g_emit(p_t, v4681);
g_restoreRoots(p_t, v4588);
g_root(p_t, v4643.m_kind, v4675);
}
else {
let v4683 = rt_lookup(p_t, "pos");
let v4684 = rt_number(v4683);
let v4685 = rt_add(v4684, 1n);
let v4686 = rt_digits(v4685);
let v4687 = rt_lookup(p_t, v4686);
let v4688 = v4687;
let v4689 = rt_eq(v4688, "=");
if (!v4689) {
v4689 = rt_eq(v4688, "+="); }
let v4690 = v4689;
if (!v4690) {
v4690 = rt_eq(v4688, "-="); }
let v4691 = v4690;
if (!v4691) {
v4691 = rt_eq(v4688, "*="); }
if (v4691) {
let v4693 = rt_lookup(p_t, "pos");
let v4694 = v4693;
let v4695 = g_identifier(p_t);
let v4696 = g_variable(p_t, v4695, v4694);
let v4697 = v4696;
let v4698 = g_key("mut", v4697.m_code);
let v4699 = rt_lookup(p_t, v4698);
if (rt_eq(v4699, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v4701 = g_take(p_t);
let v4702 = v4701;
let v4703 = g_expression(p_t, 1n);
let v4704 = v4703;
g_same(p_t, v4697.m_kind, v4704.m_kind);
if (!rt_eq(v4702, "=")) {
let v4706 = rt_cut(v4702, 0n, 1n);
let v4707 = g_combine(p_t, v4706, v4697, v4704);
v4704 = v4707;
}
let v4708 = g_x64(p_t);
if (v4708) {
module_fn_24(p_t, v4704.m_code, v4697.m_code);
}
let v4710 = rt_concat(v4704.m_code, ";");
let v4711 = g_cat(v4697.m_code, " = ", v4710);
g_emit(p_t, v4711);
}
else {
let v4713 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v4588);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v4716 = rt_lookup(p_t, "scope");
let v4717 = v4716;
let v4718 = g_fresh(p_t);
let v4719 = v4718;
let v4720 = g_key("parent", v4719);
rt_put(p_t, v4720, v4717);
rt_put(p_t, "scope", v4719);
let v4721 = false;
while (true) {
let v4722 = g_peek(p_t);
if (!(!rt_eq(v4722, "}"))) break;
if (v4721) {
g_error(p_t, "unreachable statement");
}
let v4725 = g_statement(p_t);
v4721 = v4725;
}
let v4726 = g_take(p_t);
rt_put(p_t, "scope", v4717);
return v4721;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v4729 = rt_lookup(p_t, "return");
let v4730 = v4729;
let v4731 = "0";
let v4732 = "NULL";
if (!rt_eq(v4730, "Unit")) {
let v4734 = g_typename(v4730);
let v4735 = g_cat("sizeof(", v4734, ")");
v4731 = v4735;
let v4736 = g_managed(v4730);
if (v4736) {
let v4738 = g_typename(v4730);
let v4739 = rt_concat("rt_trace_", v4738);
v4732 = v4739;
}
}
let v4740 = rt_lookup(p_t, "slots");
let v4741 = g_cat("typedef struct { ", v4740, "} ");
let v4742 = g_cat(v4741, p_frameType, ";");
g_declareType(p_t, v4742);
let v4743 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v4744 = v4743;
let v4745 = rt_lookup(p_t, "traces");
let v4746 = g_cat(p_frameType, " *v = p; (void)v; ", v4745);
let v4747 = v4746;
let v4748 = g_cat(v4744, v4747, "}");
g_declareType(p_t, v4748);
let v4749 = g_key("header", p_name);
let v4750 = rt_lookup(p_t, v4749);
let v4751 = rt_concat(v4750, " {");
g_emit(p_t, v4751);
let v4752 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v4753 = v4752;
let v4754 = g_cat("sizeof(", p_frameType, "), trace_");
let v4755 = g_cat(v4754, p_frameType, ", ");
let v4756 = v4755;
let v4757 = rt_concat(v4732, ");");
let v4758 = g_cat(v4731, ", ", v4757);
let v4759 = g_cat(v4753, v4756, v4758);
g_emit(p_t, v4759);
let v4760 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v4760);
let v4761 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v4761);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v4764 = g_key("body", p_name);
let v4765 = rt_lookup(p_t, v4764);
rt_put(p_t, "pos", v4765);
let v4766 = g_key("space", p_name);
let v4767 = rt_lookup(p_t, v4766);
rt_put(p_t, "currentSpace", v4767);
let v4768 = g_key("generic", p_name);
let v4769 = rt_lookup(p_t, v4768);
let v4770 = v4769;
if (!rt_eq(v4770, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v4770);
rt_put(p_t, "concrete", "Generic");
}
else {
let v4773 = g_key("substitution", p_name);
let v4774 = rt_lookup(p_t, v4773);
rt_put(p_t, "typeVar", v4774);
let v4775 = g_key("actual", p_name);
let v4776 = rt_lookup(p_t, v4775);
rt_put(p_t, "concrete", v4776);
}
let v4777 = g_key("fn", p_name);
let v4778 = rt_lookup(p_t, v4777);
let v4779 = v4778;
rt_put(p_t, "return", v4779);
let v4780 = g_fresh(p_t);
rt_put(p_t, "scope", v4780);
let v4781 = 0n;
let v4782 = g_key("param", p_name);
let v4783 = v4782;
let v4784 = g_key("async", p_name);
let v4785 = rt_lookup(p_t, v4784);
let v4786 = v4785;
rt_put(p_t, "suspends", v4786);
let v4787 = g_x64(p_t);
if (v4787) {
if (!rt_eq(v4779, "Unit")) {
let v4790 = module_fn_21(p_t, v4779);
}
module_fn_28(p_t, p_name);
}
let v4791 = g_key("symbol", p_name);
let v4792 = rt_lookup(p_t, v4791);
let v4793 = rt_concat("Frame_", v4792);
let v4794 = v4793;
let v4795 = g_key("symbol", p_name);
let v4796 = rt_lookup(p_t, v4795);
let v4797 = rt_concat("resume_", v4796);
let v4798 = v4797;
let v4799 = g_inFrame(p_t);
if (v4799) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v4801 = g_cat("static void ", v4798, "(Future self) {");
g_emit(p_t, v4801);
let v4802 = rt_concat(v4794, " *f = self->frame; (void)f;");
g_emit(p_t, v4802);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v4804 = g_key("header", p_name);
let v4805 = rt_lookup(p_t, v4804);
let v4806 = rt_concat(v4805, " {");
g_emit(p_t, v4806);
if (!rt_eq(v4786, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v4808 = g_native(p_t);
if (v4808) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v4810 = rt_digits(v4781);
let v4811 = g_key(v4783, v4810);
let v4812 = rt_lookup(p_t, v4811);
if (!(!rt_eq(v4812, ""))) break;
let v4814 = rt_digits(v4781);
let v4815 = g_key(v4783, v4814);
let v4816 = rt_lookup(p_t, v4815);
let v4817 = v4816;
let v4818 = g_parameterKind(p_t, p_name, v4781);
let v4819 = v4818;
let v4820 = rt_concat("p_", v4817);
let v4821 = v4820;
let v4822 = g_localSlot(p_t, v4819, v4821);
let v4823 = v4822;
let v4824 = g_x64(p_t);
if (v4824) {
let v4826 = module_fn_22(p_t, v4819);
v4823 = v4826;
let v4827 = module_fn_23(p_t, v4781);
module_fn_18(p_t, v4823, v4827, false);
}
let v4828 = g_inFrame(p_t);
if (v4828) {
let v4830 = rt_lookup(p_t, "initSlots");
let v4831 = g_cat(v4823, " = ", v4821);
let v4832 = g_cat(v4830, v4831, "; ");
rt_put(p_t, "initSlots", v4832);
}
g_bind(p_t, v4817, v4819, v4823, false);
g_root(p_t, v4819, v4823);
let v4833 = rt_add(v4781, 1n);
v4781 = v4833;
}
let v4834 = g_native(p_t);
if (v4834) {
g_emit(p_t, "rt_collect();");
}
let v4836 = g_x64(p_t);
if (v4836) {
module_fn_30(p_t, v4781);
}
let v4838 = g_block(p_t);
let v4839 = v4838;
let v4840 = !rt_eq(v4779, "Unit");
if (v4840) {
v4840 = (!v4839); }
if (v4840) {
let v4842 = rt_concat("missing return in ", p_name);
g_error(p_t, v4842);
}
if ((!v4839)) {
let v4844 = g_inFrame(p_t);
if (v4844) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v4847 = g_x64(p_t);
if (v4847) {
if ((!v4839)) {
module_fn_32(p_t, "");
}
module_fn_33(p_t);
}
let v4850 = g_inFrame(p_t);
if (v4850) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v4786, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v4853 = g_inFrame(p_t);
let v4854 = v4853;
if (v4854) {
let v4855 = g_parsingTemplate(p_t);
v4854 = (!v4855); }
if (v4854) {
g_taskConstructor(p_t, p_name, v4794, v4798);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v4859 = rt_concat(p_name, "Host");
let v4860 = rt_lookup(p_t, v4859);
if (rt_eq(v4860, "")) {
return "";
}
let v4862 = g_cat("selfhost/", p_name, p_suffix);
let v4863 = rt_resource(v4862);
let v4864 = rt_concat("\n", v4863);
return v4864;
}
function g_extensions(p_t, p_suffix) {
let v4867 = g_extension(p_t, "streams", p_suffix);
let v4868 = g_extension(p_t, "sqlite", p_suffix);
let v4869 = g_extension(p_t, "network", p_suffix);
let v4870 = g_cat(v4867, v4868, v4869);
let v4871 = v4870;
let v4872 = g_extension(p_t, "server", p_suffix);
let v4873 = v4872;
if (!rt_eq(v4873, "")) {
let v4875 = rt_concat("selfhost/channels", p_suffix);
let v4876 = rt_resource(v4875);
let v4877 = g_cat(v4873, "\n", v4876);
v4873 = v4877;
}
let v4878 = g_extension(p_t, "parallel", p_suffix);
let v4879 = g_extension(p_t, "redis", p_suffix);
let v4880 = rt_concat(v4878, v4879);
let v4881 = v4880;
let v4882 = g_extension(p_t, "download", p_suffix);
let v4883 = g_cat(v4871, v4881, v4882);
let v4884 = g_extension(p_t, "scheduler", p_suffix);
let v4885 = g_cat(v4883, v4873, v4884);
return v4885;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
let v4889 = rt_eq(p_mode, "--asm-x64-linux");
if (!v4889) {
v4889 = rt_eq(p_mode, "--linux-x64"); }
let v4890 = v4889;
if (!v4890) {
v4890 = rt_eq(p_mode, "--windows-x64"); }
if (v4890) {
rt_put(p_t, "machine", "yes");
}
let v4892 = rt_eq(p_mode, "--linux-x64");
if (!v4892) {
v4892 = rt_eq(p_mode, "--windows-x64"); }
if (v4892) {
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_55(p_t);
}
rt_put(p_t, "counter", "0");
let v4894 = rt_eq(p_mode, "--web");
let v4895 = rt_eq(p_mode, "--c");
if (!v4895) {
v4895 = rt_eq(p_mode, "--native"); }
let v4896 = v4895;
if (v4896) {
rt_put(p_t, "native", "yes");
}
if (v4894) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v4899 = g_peek(p_t);
let v4900 = v4899;
let v4901 = !rt_eq(v4900, "");
if (v4901) {
v4901 = !rt_eq(v4900, "enum"); }
let v4902 = v4901;
if (v4902) {
v4902 = !rt_eq(v4900, "async"); }
let v4903 = v4902;
if (v4903) {
v4903 = !rt_eq(v4900, "fn"); }
let v4904 = v4903;
if (v4904) {
v4904 = !rt_eq(v4900, "mod"); }
let v4905 = v4904;
if (v4905) {
v4905 = !rt_eq(v4900, "struct"); }
let v4906 = v4905;
if (v4906) {
v4906 = !rt_eq(v4900, "interface"); }
let v4907 = v4906;
if (v4907) {
v4907 = !rt_eq(v4900, "impl"); }
if (v4907) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v4909 = rt_lookup(p_t, "nextToken");
let v4910 = v4909;
let v4911 = rt_number(v4910);
let v4912 = rt_sub(v4911, 1n);
let v4913 = rt_digits(v4912);
let v4914 = v4913;
rt_put(p_t, v4914, "}");
let v4915 = rt_concat("@", v4910);
let v4916 = rt_concat("@", v4914);
let v4917 = rt_lookup(p_t, v4916);
rt_put(p_t, v4915, v4917);
let v4918 = rt_number(v4910);
let v4919 = rt_add(v4918, 1n);
let v4920 = rt_digits(v4919);
rt_put(p_t, "nextToken", v4920);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v4921 = g_scan(p_t, p_file, "", 0n, false);
let v4922 = v4921;
let v4923 = rt_hasKey(p_t, "imports");
if (v4923) {
let v4925 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v4925);
let v4926 = g_scan(p_t, p_file, "", v4922, false);
v4922 = v4926;
}
let v4927 = rt_hasKey(p_t, "assets");
if (v4927) {
let v4929 = rt_lookup(p_t, "assets");
let v4930 = g_cat("mod assets {\n", v4929, "}");
g_lex(p_t, "<embedded assets>", v4930);
let v4931 = g_scan(p_t, "<embedded assets>", "", v4922, false);
v4922 = v4931;
}
let v4932 = g_standardLibrary(p_t, v4922);
let v4933 = v4932;
let v4934 = rt_lookup(p_t, "fn:main");
let v4935 = !rt_eq(v4934, "Unit");
if (!v4935) {
let v4936 = rt_lookup(p_t, "params:main");
v4935 = !rt_eq(v4936, ""); }
if (v4935) {
g_error(p_t, "expected fn main()");
}
let v4938 = 0n;
let v4939 = rt_digits(v4933);
rt_put(p_t, "count", v4939);
while (true) {
let v4940 = rt_lookup(p_t, "count");
let v4941 = rt_number(v4940);
if (!((v4938<v4941))) break;
let v4943 = rt_digits(v4938);
let v4944 = g_key("function", v4943);
let v4945 = rt_lookup(p_t, v4944);
let v4946 = v4945;
g_body(p_t, v4946);
let v4947 = rt_add(v4938, 1n);
v4938 = v4947;
}
let v4948 = rt_hasKey(p_t, "freestanding");
if (v4948) {
let v4950 = module_fn_108(p_t);
return v4950;
}
let v4951 = module_fn_12(p_t);
if (v4951) {
let v4953 = module_fn_57(p_t);
return v4953;
}
let v4954 = g_x64(p_t);
if (v4954) {
let v4956 = rt_finish(p_t);
let v4957 = rt_concat(v4956, ".section .note.GNU-stack,\"\",@progbits\n");
return v4957;
}
let v4958 = "g_main();";
let v4959 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v4959, "")) {
let v4961 = rt_concat(v4958, " rt_dispatch();");
v4958 = v4961;
}
if (v4896) {
let v4963 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v4958, " return 0; }");
g_emit(p_t, v4963);
let v4964 = rt_lookup(p_t, "types");
let v4965 = rt_lookup(p_t, "prototypes");
let v4966 = rt_concat(v4964, v4965);
let v4967 = v4966;
let v4968 = rt_resource("selfhost/runtime.c");
let v4969 = v4968;
let v4970 = rt_lookup(p_t, "io");
if (rt_eq(v4970, "yes")) {
let v4972 = rt_resource("selfhost/io.c");
let v4973 = g_cat(v4969, "\n", v4972);
v4969 = v4973;
}
let v4974 = rt_lookup(p_t, "serverHost");
let v4975 = !rt_eq(v4974, "");
if (!v4975) {
let v4976 = rt_lookup(p_t, "redisHost");
v4975 = !rt_eq(v4976, ""); }
if (v4975) {
let v4978 = rt_concat("#define GRAN_SERVER 1\n", v4969);
v4969 = v4978;
}
let v4979 = g_extensions(p_t, ".c");
let v4980 = rt_concat(v4969, v4979);
let v4981 = rt_finish(p_t);
let v4982 = rt_concat(v4967, v4981);
let v4983 = g_cat(v4980, "\n", v4982);
return v4983;
}
let v4984 = rt_resource("granlang/core.js");
let v4985 = rt_resource("selfhost/values.js");
let v4986 = g_cat(v4984, "\n", v4985);
let v4987 = v4986;
if (v4894) {
let v4989 = "";
if (!rt_eq(p_css, "")) {
let v4991 = rt_readText(p_css);
v4989 = v4991;
}
let v4992 = rt_lookup(p_t, "fn:update");
let v4993 = !rt_eq(v4992, "Unit");
if (!v4993) {
let v4994 = rt_lookup(p_t, "params:update");
v4993 = !rt_eq(v4994, "Str:Str:"); }
if (v4993) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v4996 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v4997 = g_cat(v4996, v4989, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v4998 = v4997;
let v4999 = rt_resource("granlang/browser.js");
let v5000 = rt_resource("selfhost/wire.js");
let v5001 = g_cat(v4999, "\n", v5000);
let v5002 = g_cat(v4987, "\n", v5001);
let v5003 = v5002;
let v5004 = g_cat(v4998, v5003, "\n");
let v5005 = rt_finish(p_t);
let v5006 = g_cat(v5004, v5005, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v5006;
}
let v5007 = rt_concat("reset(); ", v4958);
g_emit(p_t, v5007);
let v5008 = rt_resource("selfhost/node.js");
let v5009 = v5008;
if (p_debug) {
let v5011 = rt_resource("selfhost/debug.js");
let v5012 = g_cat(v5009, "\n", v5011);
v5009 = v5012;
}
let v5013 = rt_lookup(p_t, "io");
if (rt_eq(v5013, "yes")) {
let v5015 = rt_resource("selfhost/io.js");
let v5016 = g_cat(v5009, "\n", v5015);
v5009 = v5016;
}
let v5017 = g_cat("\"use strict\";\n", v4987, "\n");
let v5018 = g_extensions(p_t, ".js");
let v5019 = rt_concat(v5009, v5018);
let v5020 = rt_finish(p_t);
let v5021 = rt_concat("\n", v5020);
let v5022 = g_cat(v5017, v5019, v5021);
return v5022;
}
function g_embedded(p_out, p_text) {
let v5025 = 0n;
let v5026 = 0n;
while (true) {
let v5027 = rt_bytes(p_text);
if (!((v5025<v5027))) break;
let v5029 = rt_byteAt(p_text, v5025);
let v5030 = v5029;
let v5031 = (v5030==34n);
if (!v5031) {
v5031 = (v5030==92n); }
let v5032 = v5031;
if (!v5032) {
v5032 = (v5030<32n); }
if (v5032) {
let v5034 = rt_cut(p_text, v5026, v5025);
rt_pushText(p_out, v5034);
if ((v5030==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v5030==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v5030==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v5030==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v5030==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v5041 = rt_add(v5025, 1n);
v5026 = v5041;
}
let v5042 = rt_add(v5025, 1n);
v5025 = v5042;
}
let v5043 = rt_cut(p_text, v5026, v5025);
rt_pushText(p_out, v5043);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v5046 = rt_concat(p_dir, "/shared.gran");
let v5047 = rt_readText(v5046);
let v5048 = rt_concat(v5047, "\n");
let v5049 = v5048;
let v5050 = rt_concat(p_dir, "/client.gran");
let v5051 = v5050;
let v5052 = rt_concat(p_dir, "/client.css");
let v5053 = rt_readText(v5051);
let v5054 = rt_concat(v5049, v5053);
let v5055 = rt_dictionary();
let v5056 = g_compile(v5051, "--web", v5052, v5054, false, v5055);
let v5057 = v5056;
let v5058 = rt_dictionary();
let v5059 = v5058;
rt_pushText(v5059, v5049);
rt_pushText(v5059, "fn clientPage() -> Str { return \"");
g_embedded(v5059, v5057);
let v5060 = rt_concat(p_dir, "/portable.gran");
let v5061 = rt_readText(v5060);
rt_pushText(v5059, v5061);
let v5062 = rt_finish(v5059);
return v5062;
}
function g_projectTests(p_dir, p_nativeTests) {
let v5065 = "--js";
let v5066 = rt_independent();
if (v5066) {
let v5068 = rt_machineTarget();
v5065 = v5068;
}
else {
if (p_nativeTests) {
v5065 = "--native";
}
}
let v5070 = 0n;
let v5071 = rt_hostEnter(p_dir);
module_fn_59(v5071);
let v5072 = module_fn_73(".", "test");
let v5073 = v5072;
let v5074 = module_fn_61("tests");
let v5075 = v5074;
let v5076 = 0n;
let v5077 = 0n;
while (true) {
let v5078 = rt_lookup(v5075, "length");
let v5079 = rt_number(v5078);
if (!((v5077<v5079))) break;
let v5081 = rt_digits(v5077);
let v5082 = rt_lookup(v5075, v5081);
let v5083 = v5082;
let v5084 = module_fn_63(v5083);
if (v5084) {
let v5086 = rt_dictionary();
let v5087 = v5086;
let v5088 = rt_readText(v5083);
let v5089 = v5088;
let v5090 = module_fn_75(v5087, v5073);
rt_put(v5087, "imports", v5090);
rt_put(v5087, "testEntry", v5083);
let v5091 = rt_runtimeFree();
if (v5091) {
rt_put(v5087, "freestanding", "yes");
}
let v5093 = g_standaloneDriver();
if (v5093) {
rt_put(v5087, "standalone", "yes");
}
let v5095 = rt_concat("RUN ", v5083);
rt_printStr(v5095);
let v5096 = g_compile(v5083, v5065, "", v5089, false, v5087);
let v5097 = v5096;
let v5098 = rt_hostRunTest(v5097, v5065);
if ((v5098==0n)) {
let v5100 = rt_concat("PASS ", v5083);
rt_printStr(v5100);
}
else {
let v5102 = rt_add(v5070, 1n);
v5070 = v5102;
let v5103 = rt_concat("FAIL ", v5083);
rt_hostError(v5103);
}
let v5104 = rt_add(v5076, 1n);
v5076 = v5104;
}
let v5105 = rt_add(v5077, 1n);
v5077 = v5105;
}
if ((v5076==0n)) {
rt_fail("no GRAN test programs");
}
if ((v5070>0n)) {
let v5108 = rt_digits(v5070);
let v5109 = rt_digits(v5076);
let v5110 = rt_concat(v5109, " failed");
let v5111 = g_cat(v5108, " of ", v5110);
rt_fail(v5111);
}
}
function g_main() {
let v5114 = rt_argument(1n);
let v5115 = v5114;
if (rt_eq(v5115, "--version")) {
let v5117 = g_standaloneDriver();
if (v5117) {
rt_printStr("GRAN self-hosted 0.1.0-beta.4-dev (standalone)");
}
else {
let v5119 = rt_runtimeFree();
if (v5119) {
rt_printStr("GRAN self-hosted 0.1.0-beta.4-dev (freestanding)");
}
else {
rt_printStr("GRAN self-hosted 0.1.0-beta.4-dev");
}
}
return;
}
let v5122 = rt_eq(v5115, "--help");
if (!v5122) {
v5122 = rt_eq(v5115, ""); }
if (v5122) {
rt_printStr("gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
rt_printStr("gran init|lock|test [DIR]");
rt_printStr("gran fetch [DIR] [--from PACKAGE_DIRECTORY]");
rt_printStr("gran check|run FILE.gran|DIR");
rt_printStr("gran build DIR -o OUTPUT [--embed NAME FILE]");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("gran build --freestanding [--standalone] [--linux-x64|--windows-x64] FILE -o OUTPUT");
rt_printStr("--standalone excludes SQLite, outbound DNS and HTTPS. Local HTTPS listeners are supported.");
let v5124 = rt_runtimeFree();
if (v5124) {
rt_printStr("gran build [--native|--web|--windows-x64|--linux-x64] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v5115, "rebuild")) {
let v5128 = 2n;
let v5129 = "";
let v5130 = g_standaloneDriver();
let v5131 = v5130;
let v5132 = rt_argument(v5128);
if (rt_eq(v5132, "--standalone")) {
v5131 = true;
let v5134 = rt_add(v5128, 1n);
v5128 = v5134;
}
let v5135 = rt_argument(v5128);
if (rt_eq(v5135, "--from")) {
let v5137 = rt_add(v5128, 1n);
let v5138 = rt_argument(v5137);
v5129 = v5138;
if (rt_eq(v5129, "")) {
rt_fail("--from requires a trusted source directory");
}
let v5140 = rt_add(v5128, 2n);
v5128 = v5140;
}
let v5141 = rt_argument(v5128);
let v5142 = !rt_eq(v5141, "-o");
if (!v5142) {
let v5143 = rt_add(v5128, 1n);
let v5144 = rt_argument(v5143);
v5142 = rt_eq(v5144, ""); }
let v5145 = v5142;
if (!v5145) {
let v5146 = rt_add(v5128, 2n);
let v5147 = rt_argument(v5146);
v5145 = !rt_eq(v5147, ""); }
if (v5145) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v5149 = rt_machineTarget();
let v5150 = v5149;
if (rt_eq(v5150, "")) {
rt_fail("rebuild requires Windows or Linux x64");
}
let v5152 = rt_dictionary();
let v5153 = v5152;
rt_put(v5153, "freestanding", "yes");
rt_put(v5153, "compilerSources", "yes");
if (v5131) {
rt_put(v5153, "standalone", "yes");
}
rt_put(v5153, "sourceRoot", v5129);
let v5155 = "selfhost/compiler.gran";
let v5156 = rt_add(v5128, 1n);
let v5157 = rt_argument(v5156);
let v5158 = g_kit(v5153, v5155);
let v5159 = g_compile(v5155, v5150, "", v5158, false, v5153);
rt_saveHex(v5157, v5159);
return;
}
let v5160 = rt_eq(v5115, "init");
if (!v5160) {
v5160 = rt_eq(v5115, "lock"); }
let v5161 = v5160;
if (!v5161) {
v5161 = rt_eq(v5115, "fetch"); }
let v5162 = v5161;
if (!v5162) {
v5162 = rt_eq(v5115, "test"); }
if (v5162) {
let v5164 = rt_argument(2n);
let v5165 = v5164;
if (rt_eq(v5165, "")) {
v5165 = ".";
}
let v5167 = rt_eq(v5115, "fetch");
if (v5167) {
let v5168 = rt_eq(v5165, "--from");
if (!v5168) {
let v5169 = rt_argument(3n);
v5168 = rt_eq(v5169, "--from"); }
v5167 = v5168; }
if (v5167) {
let v5171 = 3n;
if (rt_eq(v5165, "--from")) {
v5165 = ".";
v5171 = 2n;
}
let v5173 = rt_add(v5171, 1n);
let v5174 = rt_argument(v5173);
let v5175 = v5174;
let v5176 = rt_eq(v5175, "");
if (!v5176) {
let v5177 = rt_add(v5171, 2n);
let v5178 = rt_argument(v5177);
v5176 = !rt_eq(v5178, ""); }
let v5179 = v5176;
if (!v5179) {
let v5180 = rt_hostKind(v5175);
v5179 = !rt_eq(v5180, "dir"); }
if (v5179) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v5182 = module_fn_74(v5165, v5115, v5175);
let v5183 = v5182;
return;
}
let v5184 = rt_eq(v5115, "test");
if (v5184) {
v5184 = rt_eq(v5165, "--native"); }
let v5185 = v5184;
if (v5185) {
let v5186 = rt_argument(3n);
v5185 = rt_eq(v5186, ""); }
if (v5185) {
g_projectTests(".", true);
return;
}
let v5188 = rt_argument(3n);
let v5189 = !rt_eq(v5188, "");
if (v5189) {
let v5190 = rt_eq(v5115, "test");
if (v5190) {
let v5191 = rt_argument(3n);
v5190 = rt_eq(v5191, "--native"); }
let v5192 = v5190;
if (v5192) {
let v5193 = rt_argument(4n);
v5192 = rt_eq(v5193, ""); }
v5189 = (!v5192); }
if (v5189) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v5115, "test")) {
let v5196 = rt_argument(3n);
g_projectTests(v5165, rt_eq(v5196, "--native"));
return;
}
if (rt_eq(v5115, "init")) {
module_fn_66(v5165);
}
let v5198 = module_fn_73(v5165, v5115);
let v5199 = v5198;
return;
}
let v5200 = !rt_eq(v5115, "build");
if (v5200) {
v5200 = !rt_eq(v5115, "check"); }
let v5201 = v5200;
if (v5201) {
v5201 = !rt_eq(v5115, "run"); }
let v5202 = v5201;
if (v5202) {
v5202 = !rt_eq(v5115, "debug"); }
if (v5202) {
rt_fail("expected build, check or run (use --help)");
}
let v5204 = "--js";
let v5205 = rt_independent();
let v5206 = v5205;
if (v5206) {
v5206 = !rt_eq(v5115, "debug"); }
if (v5206) {
let v5208 = rt_machineTarget();
v5204 = v5208;
}
let v5209 = "";
let v5210 = "";
let v5211 = "";
let v5212 = false;
let v5213 = false;
let v5214 = false;
let v5215 = g_standaloneDriver();
let v5216 = v5215;
let v5217 = false;
let v5218 = rt_dictionary();
let v5219 = v5218;
let v5220 = 2n;
while (true) {
let v5221 = rt_argument(v5220);
if (!(!rt_eq(v5221, ""))) break;
let v5223 = rt_argument(v5220);
let v5224 = v5223;
let v5225 = rt_eq(v5224, "--web");
if (!v5225) {
v5225 = rt_eq(v5224, "--js"); }
let v5226 = v5225;
if (!v5226) {
v5226 = rt_eq(v5224, "--native"); }
let v5227 = v5226;
if (!v5227) {
v5227 = rt_eq(v5224, "--c"); }
let v5228 = v5227;
if (!v5228) {
v5228 = rt_eq(v5224, "--elf-x64-linux"); }
let v5229 = v5228;
if (!v5229) {
v5229 = rt_eq(v5224, "--asm-x64-linux"); }
let v5230 = v5229;
if (!v5230) {
v5230 = rt_eq(v5224, "--linux-x64"); }
let v5231 = v5230;
if (!v5231) {
v5231 = rt_eq(v5224, "--windows-x64"); }
if (v5231) {
v5204 = v5224;
v5217 = true;
}
else {
if (rt_eq(v5224, "--standalone")) {
v5216 = true;
v5214 = true;
}
else {
if (rt_eq(v5224, "--freestanding")) {
v5214 = true;
}
else {
if (rt_eq(v5224, "--embed")) {
let v5236 = rt_add(v5220, 1n);
let v5237 = rt_argument(v5236);
let v5238 = v5237;
let v5239 = rt_add(v5220, 2n);
let v5240 = rt_argument(v5239);
let v5241 = v5240;
let v5242 = module_fn_64(v5238);
let v5243 = (!v5242);
if (!v5243) {
v5243 = rt_eq(v5241, ""); }
if (v5243) {
rt_fail("--embed requires NAME FILE");
}
let v5245 = rt_hasKey(v5219, v5238);
if (v5245) {
let v5247 = rt_concat("duplicate asset ", v5238);
rt_fail(v5247);
}
rt_put(v5219, v5238, v5241);
let v5248 = g_cat("fn ", v5238, "() -> Str { return \"");
rt_pushText(v5219, v5248);
let v5249 = rt_hostReadSmall(v5241);
g_embedded(v5219, v5249);
let v5250 = rt_add(v5220, 2n);
v5220 = v5250;
}
else {
if (rt_eq(v5224, "--fullstack")) {
v5213 = true;
}
else {
if (rt_eq(v5224, "--stdin")) {
v5212 = true;
}
else {
if (rt_eq(v5224, "-o")) {
let v5254 = rt_add(v5220, 1n);
v5220 = v5254;
let v5255 = rt_argument(v5220);
v5210 = v5255;
if (rt_eq(v5210, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v5224, "--css")) {
let v5258 = rt_add(v5220, 1n);
v5220 = v5258;
let v5259 = rt_argument(v5220);
v5211 = v5259;
if (rt_eq(v5211, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v5261 = rt_eq(v5209, "");
if (v5261) {
let v5262 = rt_byteAt(v5224, 0n);
v5261 = (v5262!=45n); }
if (v5261) {
v5209 = v5224;
}
else {
let v5265 = rt_concat("unexpected argument ", v5224);
rt_fail(v5265);
}
}
}
}
}
}
}
}
}
let v5266 = rt_add(v5220, 1n);
v5220 = v5266;
}
let v5267 = rt_eq(v5209, "");
if (v5267) {
v5267 = (!v5212); }
let v5268 = v5267;
if (v5268) {
v5268 = (!v5213); }
let v5269 = v5268;
if (v5269) {
let v5270 = rt_hostKind("gran.json");
v5269 = rt_eq(v5270, "file"); }
if (v5269) {
v5209 = ".";
}
if (rt_eq(v5209, "")) {
rt_fail("missing source path");
}
let v5273 = v5214;
if (v5273) {
let v5274 = rt_eq(v5204, "--native");
if (!v5274) {
v5274 = (!v5217); }
v5273 = v5274; }
let v5275 = v5273;
if (!v5275) {
let v5276 = rt_independent();
let v5277 = v5276;
if (v5277) {
v5277 = rt_eq(v5204, "--native"); }
v5275 = v5277; }
if (v5275) {
let v5279 = rt_machineTarget();
v5204 = v5279;
}
let v5280 = rt_runtimeFree();
let v5281 = v5280;
if (v5281) {
let v5282 = rt_eq(v5204, "--js");
if (!v5282) {
v5282 = rt_eq(v5204, "--c"); }
let v5283 = v5282;
if (!v5283) {
v5283 = rt_eq(v5115, "debug"); }
v5281 = v5283; }
if (v5281) {
rt_fail("this target requires the hosted compiler");
}
let v5285 = v5214;
if (v5285) {
v5285 = !rt_eq(v5204, "--windows-x64"); }
let v5286 = v5285;
if (v5286) {
v5286 = !rt_eq(v5204, "--linux-x64"); }
if (v5286) {
rt_fail("--freestanding needs a native x64 target");
}
let v5288 = !rt_eq(v5211, "");
if (v5288) {
v5288 = !rt_eq(v5204, "--web"); }
if (v5288) {
rt_fail("--css needs --web");
}
let v5290 = rt_eq(v5115, "build");
if (v5290) {
v5290 = rt_eq(v5210, ""); }
if (v5290) {
rt_fail("build requires -o OUTPUT");
}
let v5292 = !rt_eq(v5115, "build");
if (v5292) {
v5292 = !rt_eq(v5210, ""); }
if (v5292) {
rt_fail("-o requires build");
}
let v5294 = rt_eq(v5115, "run");
if (v5294) {
v5294 = !rt_eq(v5204, "--js"); }
let v5295 = v5294;
if (v5295) {
let v5296 = rt_machineTarget();
v5295 = !rt_eq(v5204, v5296); }
if (v5295) {
rt_fail("run requires JS or the current native platform");
}
let v5298 = rt_eq(v5115, "debug");
if (v5298) {
v5298 = !rt_eq(v5204, "--js"); }
if (v5298) {
rt_fail("debug uses JS");
}
let v5300 = "";
let v5301 = rt_dictionary();
let v5302 = v5301;
let v5303 = v5214;
if (!v5303) {
let v5304 = rt_runtimeFree();
let v5305 = v5304;
if (v5305) {
let v5306 = rt_eq(v5204, "--windows-x64");
if (!v5306) {
v5306 = rt_eq(v5204, "--linux-x64"); }
v5305 = v5306; }
v5303 = v5305; }
if (v5303) {
rt_put(v5302, "freestanding", "yes");
}
if (v5216) {
rt_put(v5302, "standalone", "yes");
}
let v5309 = rt_finish(v5219);
let v5310 = v5309;
if (!rt_eq(v5310, "")) {
let v5312 = v5212;
if (!v5312) {
v5312 = rt_eq(v5204, "--web"); }
let v5313 = v5312;
if (!v5313) {
v5313 = rt_eq(v5204, "--elf-x64-linux"); }
if (v5313) {
rt_fail("incompatible --embed target");
}
rt_put(v5302, "assets", v5310);
}
if (v5213) {
let v5316 = v5212;
if (!v5316) {
v5316 = !rt_eq(v5211, ""); }
let v5317 = v5316;
if (!v5317) {
v5317 = rt_eq(v5204, "--web"); }
let v5318 = v5317;
if (!v5318) {
v5318 = rt_eq(v5115, "debug"); }
if (v5318) {
rt_fail("incompatible full-stack flags");
}
let v5320 = g_fullstack(v5209);
v5300 = v5320;
let v5321 = rt_concat(v5209, "/portable.gran");
v5209 = v5321;
}
else {
if (v5212) {
if (!rt_eq(v5115, "check")) {
rt_fail("--stdin requires check");
}
let v5324 = rt_hostRead(v5302, "", true);
v5300 = v5324;
let v5325 = rt_hasKey(v5302, "error");
if (v5325) {
let v5327 = rt_lookup(v5302, "error");
rt_fail(v5327);
}
}
else {
let v5328 = rt_hostKind(v5209);
if (rt_eq(v5328, "dir")) {
if (rt_eq(v5204, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v5331 = module_fn_73(v5209, v5115);
let v5332 = v5331;
let v5333 = rt_concat(v5209, "/main.gran");
v5209 = v5333;
let v5334 = rt_readText(v5209);
v5300 = v5334;
let v5335 = module_fn_75(v5302, v5332);
rt_put(v5302, "imports", v5335);
}
else {
let v5337 = rt_readText(v5209);
v5300 = v5337;
}
}
}
let v5338 = g_compile(v5209, v5204, v5211, v5300, rt_eq(v5115, "debug"), v5302);
let v5339 = v5338;
if (rt_eq(v5204, "--elf-x64-linux")) {
module_fn_11(v5209, v5300, v5210);
return;
}
if (rt_eq(v5115, "check")) {
return;
}
let v5342 = rt_eq(v5204, "--linux-x64");
if (!v5342) {
v5342 = rt_eq(v5204, "--windows-x64"); }
if (v5342) {
if (rt_eq(v5115, "run")) {
rt_runImage(v5339);
}
else {
rt_saveHex(v5210, v5339);
}
return;
}
let v5346 = rt_eq(v5115, "run");
if (!v5346) {
v5346 = rt_eq(v5115, "debug"); }
if (v5346) {
rt_executeJS(v5339);
return;
}
if (rt_eq(v5204, "--native")) {
rt_linkNative(v5210, v5339);
}
else {
rt_saveText(v5210, v5339);
}
}
function module_fn_198(p_id, p_suffix) {
let v5352 = rt_digits(p_id);
let v5353 = rt_concat(v5352, ":");
let v5354 = rt_concat(v5353, p_suffix);
return v5354;
}
function module_fn_199(p_doc, p_id) {
let v5357 = module_fn_198(p_id, "kind");
let v5358 = rt_lookup(p_doc, v5357);
return v5358;
}
function module_fn_200(p_doc, p_id) {
let v5361 = module_fn_198(p_id, "value");
let v5362 = rt_lookup(p_doc, v5361);
return v5362;
}
function module_fn_201(p_doc, p_id) {
let v5365 = module_fn_198(p_id, "size");
let v5366 = rt_lookup(p_doc, v5365);
let v5367 = v5366;
if (rt_eq(v5367, "")) {
return 0n;
}
let v5369 = rt_number(v5367);
return v5369;
}
function module_fn_202(p_doc, p_id, p_index) {
let v5372 = (p_index<0n);
if (!v5372) {
let v5373 = module_fn_201(p_doc, p_id);
v5372 = (p_index>=v5373); }
if (v5372) {
let v5375 = rt_neg(1n);
return v5375;
}
let v5376 = rt_digits(p_index);
let v5377 = module_fn_198(p_id, v5376);
let v5378 = rt_lookup(p_doc, v5377);
let v5379 = rt_number(v5378);
return v5379;
}
function module_fn_203(p_doc, p_id, p_index) {
let v5382 = module_fn_202(p_doc, p_id, p_index);
let v5383 = module_fn_198(v5382, "key");
let v5384 = rt_lookup(p_doc, v5383);
return v5384;
}
function module_fn_204(p_doc, p_id, p_key) {
let v5387 = rt_concat(":", p_key);
let v5388 = module_fn_198(p_id, v5387);
let v5389 = rt_lookup(p_doc, v5388);
let v5390 = v5389;
if (rt_eq(v5390, "")) {
let v5392 = rt_neg(1n);
return v5392;
}
let v5393 = rt_number(v5390);
return v5393;
}
function module_fn_205(p_s, p_i, p_message) {
let v5396 = 1n;
let v5397 = 1n;
let v5398 = 0n;
while (true) {
if (!((v5398<p_i))) break;
let v5400 = rt_byteAt(p_s, v5398);
let v5401 = v5400;
let v5402 = (v5401==13n);
if (!v5402) {
v5402 = (v5401==10n); }
if (v5402) {
let v5404 = (v5401!=10n);
if (!v5404) {
let v5405 = rt_sub(v5398, 1n);
let v5406 = rt_byteAt(p_s, v5405);
v5404 = (v5406!=13n); }
if (v5404) {
let v5408 = rt_add(v5396, 1n);
v5396 = v5408;
}
v5397 = 1n;
}
else {
let v5410 = rt_add(v5397, 1n);
v5397 = v5410;
}
let v5411 = rt_add(v5398, 1n);
v5398 = v5411;
}
let v5412 = rt_digits(v5396);
let v5413 = rt_concat("JSON ", v5412);
let v5414 = rt_digits(v5397);
let v5415 = rt_concat(":", v5414);
let v5416 = rt_concat(": ", p_message);
let v5417 = rt_concat(v5415, v5416);
let v5418 = rt_concat(v5413, v5417);
return v5418;
}
function module_fn_206(p_s, p_pos) {
let v5421 = p_pos;
while (true) {
if (!(true)) break;
let v5423 = rt_byteAt(p_s, v5421);
let v5424 = v5423;
let v5425 = (v5424!=32n);
if (v5425) {
v5425 = (v5424!=9n); }
let v5426 = v5425;
if (v5426) {
v5426 = (v5424!=10n); }
let v5427 = v5426;
if (v5427) {
v5427 = (v5424!=13n); }
if (v5427) {
return v5421;
}
let v5429 = rt_add(v5421, 1n);
v5421 = v5429;
}
return v5421;
}
function module_fn_207(p_s, p_start) {
let v5432 = 0n;
let v5433 = p_start;
while (true) {
let v5434 = rt_add(p_start, 4n);
if (!((v5433<v5434))) break;
let v5436 = rt_byteAt(p_s, v5433);
let v5437 = v5436;
let v5438 = rt_mul(v5432, 16n);
v5432 = v5438;
let v5439 = (v5437>=48n);
if (v5439) {
v5439 = (v5437<=57n); }
if (v5439) {
let v5441 = rt_sub(v5437, 48n);
let v5442 = rt_add(v5432, v5441);
v5432 = v5442;
}
else {
let v5443 = (v5437>=65n);
if (v5443) {
v5443 = (v5437<=70n); }
if (v5443) {
let v5445 = rt_sub(v5437, 55n);
let v5446 = rt_add(v5432, v5445);
v5432 = v5446;
}
else {
let v5447 = (v5437>=97n);
if (v5447) {
v5447 = (v5437<=102n); }
if (v5447) {
let v5449 = rt_sub(v5437, 87n);
let v5450 = rt_add(v5432, v5449);
v5432 = v5450;
}
else {
let v5452 = module_fn_205(p_s, v5433, "expected four hex digits");
let v5453 = ({ok:false,err:v5452});
return v5453;
}
}
}
let v5454 = rt_add(v5433, 1n);
v5433 = v5454;
}
let v5455 = ({ok:true,val:v5432});
return v5455;
}
function module_fn_208(p_s, p_start, p_out) {
let v5458 = rt_byteAt(p_s, p_start);
if ((v5458!=34n)) {
let v5460 = module_fn_205(p_s, p_start, "expected quoted key");
let v5461 = ({ok:false,err:v5460});
return v5461;
}
let v5462 = rt_add(p_start, 1n);
let v5463 = v5462;
let v5464 = v5463;
while (true) {
let v5465 = rt_bytes(p_s);
if (!((v5463<v5465))) break;
let v5467 = rt_byteAt(p_s, v5463);
let v5468 = v5467;
if ((v5468==34n)) {
let v5470 = rt_cut(p_s, v5464, v5463);
rt_pushText(p_out, v5470);
let v5471 = rt_add(v5463, 1n);
let v5472 = ({ok:true,val:v5471});
return v5472;
}
if ((v5468<32n)) {
let v5474 = module_fn_205(p_s, v5463, "control character in string");
let v5475 = ({ok:false,err:v5474});
return v5475;
}
if ((v5468==92n)) {
let v5477 = rt_cut(p_s, v5464, v5463);
rt_pushText(p_out, v5477);
let v5478 = rt_add(v5463, 1n);
v5463 = v5478;
let v5479 = rt_byteAt(p_s, v5463);
let v5480 = v5479;
let v5481 = (v5480==34n);
if (!v5481) {
v5481 = (v5480==92n); }
let v5482 = v5481;
if (!v5482) {
v5482 = (v5480==47n); }
if (v5482) {
let v5484 = rt_scalarText(v5480);
rt_pushText(p_out, v5484);
}
else {
if ((v5480==98n)) {
let v5486 = rt_scalarText(8n);
rt_pushText(p_out, v5486);
}
else {
if ((v5480==102n)) {
let v5488 = rt_scalarText(12n);
rt_pushText(p_out, v5488);
}
else {
if ((v5480==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v5480==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v5480==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v5480==117n)) {
let v5493 = rt_add(v5463, 1n);
let v5494 = module_fn_207(p_s, v5493);
if (!v5494.ok) {
return ({ok:false,err:v5494.err});
}
let v5495 = v5494.val;
let v5496 = rt_add(v5463, 4n);
v5463 = v5496;
let v5497 = v5495;
let v5498 = (v5495>=55296n);
if (v5498) {
v5498 = (v5495<=56319n); }
if (v5498) {
let v5500 = rt_add(v5463, 1n);
let v5501 = rt_byteAt(p_s, v5500);
let v5502 = (v5501!=92n);
if (!v5502) {
let v5503 = rt_add(v5463, 2n);
let v5504 = rt_byteAt(p_s, v5503);
v5502 = (v5504!=117n); }
if (v5502) {
let v5506 = rt_add(v5463, 1n);
let v5507 = module_fn_205(p_s, v5506, "expected low surrogate");
let v5508 = ({ok:false,err:v5507});
return v5508;
}
let v5509 = rt_add(v5463, 3n);
let v5510 = module_fn_207(p_s, v5509);
if (!v5510.ok) {
return ({ok:false,err:v5510.err});
}
let v5511 = v5510.val;
let v5512 = (v5511<56320n);
if (!v5512) {
v5512 = (v5511>57343n); }
if (v5512) {
let v5514 = rt_add(v5463, 3n);
let v5515 = module_fn_205(p_s, v5514, "invalid low surrogate");
let v5516 = ({ok:false,err:v5515});
return v5516;
}
let v5517 = rt_sub(v5495, 55296n);
let v5518 = rt_mul(v5517, 1024n);
let v5519 = rt_add(65536n, v5518);
let v5520 = rt_add(v5519, v5511);
let v5521 = rt_sub(v5520, 56320n);
v5497 = v5521;
let v5522 = rt_add(v5463, 6n);
v5463 = v5522;
}
else {
let v5523 = (v5495>=56320n);
if (v5523) {
v5523 = (v5495<=57343n); }
if (v5523) {
let v5525 = rt_sub(v5463, 3n);
let v5526 = module_fn_205(p_s, v5525, "unpaired surrogate");
let v5527 = ({ok:false,err:v5526});
return v5527;
}
}
if ((v5497==0n)) {
let v5529 = rt_sub(v5463, 3n);
let v5530 = module_fn_205(p_s, v5529, "NUL is not supported in GRAN text");
let v5531 = ({ok:false,err:v5530});
return v5531;
}
let v5532 = rt_scalarText(v5497);
rt_pushText(p_out, v5532);
}
else {
let v5534 = module_fn_205(p_s, v5463, "invalid escape");
let v5535 = ({ok:false,err:v5534});
return v5535;
}
}
}
}
}
}
}
let v5536 = rt_add(v5463, 1n);
v5464 = v5536;
}
let v5537 = rt_add(v5463, 1n);
v5463 = v5537;
}
let v5538 = module_fn_205(p_s, v5463, "unterminated string");
let v5539 = ({ok:false,err:v5538});
return v5539;
}
function module_fn_209(p_b) {
let v5542 = (p_b>=48n);
if (v5542) {
v5542 = (p_b<=57n); }
return v5542;
}
function module_fn_210(p_s, p_start) {
let v5545 = p_start;
let v5546 = rt_byteAt(p_s, v5545);
if ((v5546==45n)) {
let v5548 = rt_add(v5545, 1n);
v5545 = v5548;
}
let v5549 = rt_byteAt(p_s, v5545);
let v5550 = module_fn_209(v5549);
if ((!v5550)) {
let v5552 = module_fn_205(p_s, v5545, "expected digit");
let v5553 = ({ok:false,err:v5552});
return v5553;
}
let v5554 = rt_byteAt(p_s, v5545);
if ((v5554==48n)) {
let v5556 = rt_add(v5545, 1n);
v5545 = v5556;
}
else {
while (true) {
let v5558 = rt_byteAt(p_s, v5545);
let v5559 = module_fn_209(v5558);
if (!(v5559)) break;
let v5561 = rt_add(v5545, 1n);
v5545 = v5561;
}
}
let v5562 = rt_byteAt(p_s, v5545);
if ((v5562==46n)) {
let v5564 = rt_add(v5545, 1n);
v5545 = v5564;
let v5565 = rt_byteAt(p_s, v5545);
let v5566 = module_fn_209(v5565);
if ((!v5566)) {
let v5568 = module_fn_205(p_s, v5545, "expected fractional digit");
let v5569 = ({ok:false,err:v5568});
return v5569;
}
while (true) {
let v5570 = rt_byteAt(p_s, v5545);
let v5571 = module_fn_209(v5570);
if (!(v5571)) break;
let v5573 = rt_add(v5545, 1n);
v5545 = v5573;
}
}
let v5574 = rt_byteAt(p_s, v5545);
let v5575 = (v5574==69n);
if (!v5575) {
let v5576 = rt_byteAt(p_s, v5545);
v5575 = (v5576==101n); }
if (v5575) {
let v5578 = rt_add(v5545, 1n);
v5545 = v5578;
let v5579 = rt_byteAt(p_s, v5545);
let v5580 = (v5579==43n);
if (!v5580) {
let v5581 = rt_byteAt(p_s, v5545);
v5580 = (v5581==45n); }
if (v5580) {
let v5583 = rt_add(v5545, 1n);
v5545 = v5583;
}
let v5584 = rt_byteAt(p_s, v5545);
let v5585 = module_fn_209(v5584);
if ((!v5585)) {
let v5587 = module_fn_205(p_s, v5545, "expected exponent digit");
let v5588 = ({ok:false,err:v5587});
return v5588;
}
while (true) {
let v5589 = rt_byteAt(p_s, v5545);
let v5590 = module_fn_209(v5589);
if (!(v5590)) break;
let v5592 = rt_add(v5545, 1n);
v5545 = v5592;
}
}
let v5593 = ({ok:true,val:v5545});
return v5593;
}
function module_fn_211(p_doc, p_s, p_start, p_depth) {
let v5596 = rt_lookup(p_doc, "next");
let v5597 = rt_number(v5596);
let v5598 = v5597;
let v5599 = rt_add(v5598, 1n);
let v5600 = rt_digits(v5599);
rt_put(p_doc, "next", v5600);
let v5601 = rt_byteAt(p_s, p_start);
let v5602 = v5601;
let v5603 = p_start;
let v5604 = (v5602==123n);
if (!v5604) {
v5604 = (v5602==91n); }
if (v5604) {
if ((p_depth>=64n)) {
let v5607 = module_fn_205(p_s, v5603, "nesting exceeds 64 containers");
let v5608 = ({ok:false,err:v5607});
return v5608;
}
let v5609 = (v5602==123n);
if (v5609) {
let v5611 = module_fn_198(v5598, "kind");
rt_put(p_doc, v5611, "object");
}
else {
let v5613 = module_fn_198(v5598, "kind");
rt_put(p_doc, v5613, "array");
}
let v5614 = rt_add(v5603, 1n);
let v5615 = module_fn_206(p_s, v5614);
v5603 = v5615;
let v5616 = 0n;
while (true) {
let v5617 = rt_byteAt(p_s, v5603);
let v5618 = rt_add(v5602, 2n);
if (!((v5617!=v5618))) break;
if ((v5616>0n)) {
let v5621 = rt_byteAt(p_s, v5603);
if ((v5621!=44n)) {
let v5623 = module_fn_205(p_s, v5603, "expected comma or closing delimiter");
let v5624 = ({ok:false,err:v5623});
return v5624;
}
let v5625 = rt_add(v5603, 1n);
let v5626 = module_fn_206(p_s, v5625);
v5603 = v5626;
}
let v5627 = rt_lookup(p_doc, "next");
let v5628 = rt_number(v5627);
let v5629 = v5628;
if (v5609) {
let v5631 = rt_dictionary();
let v5632 = v5631;
let v5633 = module_fn_208(p_s, v5603, v5632);
if (!v5633.ok) {
return ({ok:false,err:v5633.err});
}
let v5634 = v5633.val;
let v5635 = rt_finish(v5632);
let v5636 = v5635;
let v5637 = module_fn_204(p_doc, v5598, v5636);
if ((v5637>=0n)) {
let v5639 = module_fn_205(p_s, v5603, "duplicate object key");
let v5640 = ({ok:false,err:v5639});
return v5640;
}
let v5641 = rt_concat(":", v5636);
let v5642 = module_fn_198(v5598, v5641);
let v5643 = rt_digits(v5629);
rt_put(p_doc, v5642, v5643);
let v5644 = module_fn_198(v5629, "key");
rt_put(p_doc, v5644, v5636);
let v5645 = module_fn_206(p_s, v5634);
v5603 = v5645;
let v5646 = rt_byteAt(p_s, v5603);
if ((v5646!=58n)) {
let v5648 = module_fn_205(p_s, v5603, "expected colon after key");
let v5649 = ({ok:false,err:v5648});
return v5649;
}
let v5650 = rt_add(v5603, 1n);
let v5651 = module_fn_206(p_s, v5650);
v5603 = v5651;
}
let v5652 = rt_digits(v5616);
let v5653 = module_fn_198(v5598, v5652);
let v5654 = rt_digits(v5629);
rt_put(p_doc, v5653, v5654);
let v5655 = rt_add(p_depth, 1n);
let v5656 = module_fn_211(p_doc, p_s, v5603, v5655);
if (!v5656.ok) {
return ({ok:false,err:v5656.err});
}
let v5657 = v5656.val;
let v5658 = module_fn_206(p_s, v5657);
v5603 = v5658;
let v5659 = rt_add(v5616, 1n);
v5616 = v5659;
}
let v5660 = module_fn_198(v5598, "size");
let v5661 = rt_digits(v5616);
rt_put(p_doc, v5660, v5661);
let v5662 = rt_add(v5603, 1n);
let v5663 = ({ok:true,val:v5662});
return v5663;
}
if ((v5602==34n)) {
let v5665 = rt_dictionary();
let v5666 = v5665;
let v5667 = module_fn_208(p_s, v5603, v5666);
if (!v5667.ok) {
return ({ok:false,err:v5667.err});
}
let v5668 = v5667.val;
let v5669 = module_fn_198(v5598, "kind");
rt_put(p_doc, v5669, "string");
let v5670 = module_fn_198(v5598, "value");
let v5671 = rt_finish(v5666);
rt_put(p_doc, v5670, v5671);
let v5672 = ({ok:true,val:v5668});
return v5672;
}
let v5673 = (v5602==45n);
if (!v5673) {
let v5674 = module_fn_209(v5602);
v5673 = v5674; }
if (v5673) {
let v5676 = module_fn_210(p_s, v5603);
if (!v5676.ok) {
return ({ok:false,err:v5676.err});
}
let v5677 = v5676.val;
let v5678 = module_fn_198(v5598, "kind");
rt_put(p_doc, v5678, "number");
let v5679 = module_fn_198(v5598, "value");
let v5680 = rt_cut(p_s, v5603, v5677);
rt_put(p_doc, v5679, v5680);
let v5681 = ({ok:true,val:v5677});
return v5681;
}
let v5682 = "null";
if ((v5602==116n)) {
v5682 = "true";
}
else {
if ((v5602==102n)) {
v5682 = "false";
}
else {
if ((v5602!=110n)) {
let v5686 = module_fn_205(p_s, v5603, "expected JSON value");
let v5687 = ({ok:false,err:v5686});
return v5687;
}
}
}
while (true) {
let v5688 = rt_sub(v5603, p_start);
let v5689 = rt_bytes(v5682);
if (!((v5688<v5689))) break;
let v5691 = rt_byteAt(p_s, v5603);
let v5692 = rt_sub(v5603, p_start);
let v5693 = rt_byteAt(v5682, v5692);
if ((v5691!=v5693)) {
let v5695 = module_fn_205(p_s, v5603, "invalid literal");
let v5696 = ({ok:false,err:v5695});
return v5696;
}
let v5697 = rt_add(v5603, 1n);
v5603 = v5697;
}
if ((v5602==110n)) {
let v5699 = module_fn_198(v5598, "kind");
rt_put(p_doc, v5699, "null");
}
else {
let v5701 = module_fn_198(v5598, "kind");
rt_put(p_doc, v5701, "bool");
}
let v5702 = module_fn_198(v5598, "value");
rt_put(p_doc, v5702, v5682);
let v5703 = ({ok:true,val:v5603});
return v5703;
}
function module_fn_212(p_s) {
let v5706 = rt_dictionary();
let v5707 = v5706;
rt_put(v5707, "next", "0");
let v5708 = module_fn_206(p_s, 0n);
let v5709 = module_fn_211(v5707, p_s, v5708, 0n);
if (!v5709.ok) {
return ({ok:false,err:v5709.err});
}
let v5710 = v5709.val;
let v5711 = module_fn_206(p_s, v5710);
let v5712 = v5711;
let v5713 = rt_bytes(p_s);
if ((v5712!=v5713)) {
let v5715 = module_fn_205(p_s, v5712, "unexpected trailing data");
let v5716 = ({ok:false,err:v5715});
return v5716;
}
let v5717 = ({ok:true,val:v5707});
return v5717;
}
function module_fn_213(p_s) {
let v5720 = rt_dictionary();
let v5721 = v5720;
let v5722 = "0123456789abcdef";
rt_pushText(v5721, "\"");
let v5723 = 0n;
let v5724 = 0n;
while (true) {
let v5725 = rt_bytes(p_s);
if (!((v5723<v5725))) break;
let v5727 = rt_byteAt(p_s, v5723);
let v5728 = v5727;
let v5729 = (v5728==34n);
if (!v5729) {
v5729 = (v5728==92n); }
let v5730 = v5729;
if (!v5730) {
v5730 = (v5728<32n); }
if (v5730) {
let v5732 = rt_cut(p_s, v5724, v5723);
rt_pushText(v5721, v5732);
rt_pushText(v5721, "\\");
if ((v5728==10n)) {
rt_pushText(v5721, "n");
}
else {
if ((v5728==13n)) {
rt_pushText(v5721, "r");
}
else {
if ((v5728==9n)) {
rt_pushText(v5721, "t");
}
else {
if ((v5728<32n)) {
rt_pushText(v5721, "u00");
let v5737 = rt_div(v5728, 16n);
let v5738 = rt_div(v5728, 16n);
let v5739 = rt_add(v5738, 1n);
let v5740 = rt_cut(v5722, v5737, v5739);
rt_pushText(v5721, v5740);
let v5741 = rt_rem(v5728, 16n);
let v5742 = rt_rem(v5728, 16n);
let v5743 = rt_add(v5742, 1n);
let v5744 = rt_cut(v5722, v5741, v5743);
rt_pushText(v5721, v5744);
}
else {
let v5746 = rt_scalarText(v5728);
rt_pushText(v5721, v5746);
}
}
}
}
let v5747 = rt_add(v5723, 1n);
v5724 = v5747;
}
let v5748 = rt_add(v5723, 1n);
v5723 = v5748;
}
let v5749 = rt_cut(p_s, v5724, v5723);
rt_pushText(v5721, v5749);
rt_pushText(v5721, "\"");
let v5750 = rt_finish(v5721);
return v5750;
}
function module_fn_214(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v5754 = [];
return v5754;
}
let v5755 = rt_add(p_start, 1n);
if ((v5755==p_end)) {
let v5757 = [p_start];
return v5757;
}
let v5758 = rt_sub(p_end, p_start);
let v5759 = rt_div(v5758, 2n);
let v5760 = rt_add(p_start, v5759);
let v5761 = v5760;
let v5762 = module_fn_214(p_doc, p_id, p_start, v5761);
let v5763 = v5762;
let v5764 = module_fn_214(p_doc, p_id, v5761, p_end);
let v5765 = v5764;
let v5766 = 0n;
let v5767 = 0n;
let v5768 = [];
let v5769 = v5768;
while (true) {
let v5770 = rt_len(v5763);
let v5771 = (v5766<v5770);
if (!v5771) {
let v5772 = rt_len(v5765);
v5771 = (v5767<v5772); }
if (!(v5771)) break;
let v5774 = rt_len(v5765);
let v5775 = (v5767==v5774);
if (!v5775) {
let v5776 = rt_len(v5763);
let v5777 = (v5766<v5776);
if (v5777) {
let v5778 = rt_index(v5763, v5766);
let v5779 = module_fn_203(p_doc, p_id, v5778);
let v5780 = rt_index(v5765, v5767);
let v5781 = module_fn_203(p_doc, p_id, v5780);
let v5782 = rt_compareText(v5779, v5781);
v5777 = (v5782<0n); }
v5775 = v5777; }
if (v5775) {
let v5784 = rt_index(v5763, v5766);
let v5785 = rt_append(v5769, v5784);
v5769 = v5785;
let v5786 = rt_add(v5766, 1n);
v5766 = v5786;
}
else {
let v5788 = rt_index(v5765, v5767);
let v5789 = rt_append(v5769, v5788);
v5769 = v5789;
let v5790 = rt_add(v5767, 1n);
v5767 = v5790;
}
}
return v5769;
}
function module_fn_215(p_doc, p_id, p_out, p_depth) {
let v5793 = module_fn_199(p_doc, p_id);
let v5794 = v5793;
let v5795 = rt_eq(v5794, "array");
if (!v5795) {
v5795 = rt_eq(v5794, "object"); }
if (v5795) {
if ((p_depth>=64n)) {
let v5798 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v5798;
}
let v5799 = rt_eq(v5794, "object");
let v5800 = [];
let v5801 = v5800;
if (v5799) {
let v5803 = module_fn_201(p_doc, p_id);
let v5804 = module_fn_214(p_doc, p_id, 0n, v5803);
v5801 = v5804;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v5806 = 0n;
while (true) {
let v5807 = module_fn_201(p_doc, p_id);
if (!((v5806<v5807))) break;
if ((v5806>0n)) {
rt_pushText(p_out, ",");
}
let v5810 = v5806;
if (v5799) {
let v5812 = rt_index(v5801, v5806);
v5810 = v5812;
let v5813 = module_fn_203(p_doc, p_id, v5810);
let v5814 = module_fn_213(v5813);
rt_pushText(p_out, v5814);
rt_pushText(p_out, ":");
}
let v5815 = module_fn_202(p_doc, p_id, v5810);
let v5816 = rt_add(p_depth, 1n);
let v5817 = module_fn_215(p_doc, v5815, p_out, v5816);
if (!v5817.ok) {
return ({ok:false,err:v5817.err});
}
let v5818 = v5817.val;
let v5819 = rt_add(v5806, 1n);
v5806 = v5819;
}
if (v5799) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v5794, "string")) {
let v5823 = module_fn_200(p_doc, p_id);
let v5824 = module_fn_213(v5823);
rt_pushText(p_out, v5824);
}
else {
let v5825 = rt_eq(v5794, "number");
if (!v5825) {
v5825 = rt_eq(v5794, "bool"); }
let v5826 = v5825;
if (!v5826) {
v5826 = rt_eq(v5794, "null"); }
if (v5826) {
let v5828 = module_fn_200(p_doc, p_id);
rt_pushText(p_out, v5828);
}
else {
let v5830 = ({ok:false,err:"invalid JSON node"});
return v5830;
}
}
}
let v5831 = ({ok:true,val:true});
return v5831;
}
function module_fn_216(p_doc) {
let v5834 = rt_dictionary();
let v5835 = v5834;
let v5836 = module_fn_215(p_doc, 0n, v5835, 0n);
if (!v5836.ok) {
return ({ok:false,err:v5836.err});
}
let v5837 = v5836.val;
let v5838 = rt_finish(v5835);
let v5839 = ({ok:true,val:v5838});
return v5839;
}
function module_fn_217(p_doc, p_parent, p_key, p_tag, p_text) {
let v5842 = module_fn_199(p_doc, p_parent);
let v5843 = v5842;
let v5844 = !rt_eq(v5843, "object");
if (v5844) {
v5844 = !rt_eq(v5843, "array"); }
if (v5844) {
let v5846 = ({ok:false,err:"expected container"});
return v5846;
}
let v5847 = rt_eq(v5843, "object");
if (v5847) {
let v5848 = module_fn_204(p_doc, p_parent, p_key);
v5847 = (v5848>=0n); }
if (v5847) {
let v5850 = ({ok:false,err:"duplicate object key"});
return v5850;
}
if (rt_eq(p_tag, "number")) {
let v5852 = module_fn_210(p_text, 0n);
if (!v5852.ok) {
return ({ok:false,err:v5852.err});
}
let v5853 = v5852.val;
let v5854 = rt_bytes(p_text);
if ((v5853!=v5854)) {
let v5856 = ({ok:false,err:"invalid JSON number"});
return v5856;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v5858 = !rt_eq(p_text, "true");
if (v5858) {
v5858 = !rt_eq(p_text, "false"); }
if (v5858) {
let v5860 = ({ok:false,err:"invalid JSON boolean"});
return v5860;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v5863 = ({ok:false,err:"expected null"});
return v5863;
}
}
else {
let v5864 = !rt_eq(p_tag, "string");
if (v5864) {
v5864 = !rt_eq(p_tag, "array"); }
let v5865 = v5864;
if (v5865) {
v5865 = !rt_eq(p_tag, "object"); }
if (v5865) {
let v5867 = ({ok:false,err:"invalid JSON type"});
return v5867;
}
}
}
}
let v5868 = rt_lookup(p_doc, "next");
let v5869 = rt_number(v5868);
let v5870 = v5869;
let v5871 = rt_add(v5870, 1n);
let v5872 = rt_digits(v5871);
rt_put(p_doc, "next", v5872);
let v5873 = module_fn_201(p_doc, p_parent);
let v5874 = v5873;
let v5875 = rt_digits(v5874);
let v5876 = module_fn_198(p_parent, v5875);
let v5877 = rt_digits(v5870);
rt_put(p_doc, v5876, v5877);
let v5878 = module_fn_198(p_parent, "size");
let v5879 = rt_add(v5874, 1n);
let v5880 = rt_digits(v5879);
rt_put(p_doc, v5878, v5880);
if (rt_eq(v5843, "object")) {
let v5882 = rt_concat(":", p_key);
let v5883 = module_fn_198(p_parent, v5882);
let v5884 = rt_digits(v5870);
rt_put(p_doc, v5883, v5884);
let v5885 = module_fn_198(v5870, "key");
rt_put(p_doc, v5885, p_key);
}
let v5886 = module_fn_198(v5870, "kind");
rt_put(p_doc, v5886, p_tag);
let v5887 = rt_eq(p_tag, "object");
if (!v5887) {
v5887 = rt_eq(p_tag, "array"); }
if (v5887) {
let v5889 = module_fn_198(v5870, "size");
rt_put(p_doc, v5889, "0");
}
else {
let v5891 = module_fn_198(v5870, "value");
rt_put(p_doc, v5891, p_text);
}
let v5892 = ({ok:true,val:v5870});
return v5892;
}
function module_fn_218(p_doc, p_id, p_text) {
let v5895 = module_fn_199(p_doc, p_id);
if (!rt_eq(v5895, "string")) {
return false;
}
let v5897 = module_fn_198(p_id, "value");
rt_put(p_doc, v5897, p_text);
return true;
}
function module_fn_219(p_s, p_i) {
let v5900 = rt_byteAt(p_s, p_i);
let v5901 = v5900;
if ((v5901<128n)) {
let v5903 = rt_add(p_i, 1n);
return v5903;
}
if ((v5901<224n)) {
let v5905 = rt_add(p_i, 2n);
return v5905;
}
if ((v5901<240n)) {
let v5907 = rt_add(p_i, 3n);
return v5907;
}
let v5908 = rt_add(p_i, 4n);
return v5908;
}
function module_fn_220(p_s) {
let v5911 = 0n;
let v5912 = 0n;
while (true) {
let v5913 = rt_bytes(p_s);
if (!((v5911<v5913))) break;
let v5915 = module_fn_219(p_s, v5911);
v5911 = v5915;
let v5916 = rt_add(v5912, 1n);
v5912 = v5916;
}
return v5912;
}
function module_fn_221(p_s, p_start, p_end) {
let v5919 = (p_start<0n);
if (!v5919) {
v5919 = (p_end<p_start); }
if (v5919) {
let v5921 = ({ok:false,err:"invalid scalar range"});
return v5921;
}
let v5922 = 0n;
let v5923 = 0n;
let v5924 = 0n;
while (true) {
if (!((v5923<p_end))) break;
let v5926 = rt_bytes(p_s);
if ((v5922>=v5926)) {
let v5928 = ({ok:false,err:"invalid scalar range"});
return v5928;
}
let v5929 = module_fn_219(p_s, v5922);
v5922 = v5929;
let v5930 = rt_add(v5923, 1n);
v5923 = v5930;
if ((v5923==p_start)) {
v5924 = v5922;
}
}
let v5932 = rt_cut(p_s, v5924, v5922);
let v5933 = ({ok:true,val:v5932});
return v5933;
}
function module_fn_222(p_s, p_i) {
let v5936 = (p_i<0n);
if (!v5936) {
let v5937 = rt_bytes(p_s);
v5936 = (p_i>=v5937); }
if (v5936) {
let v5939 = ({ok:false,err:"invalid scalar index"});
return v5939;
}
let v5940 = rt_add(p_i, 1n);
let v5941 = module_fn_221(p_s, p_i, v5940);
return v5941;
}
function module_fn_223(p_s) {
let v5944 = rt_dictionary();
let v5945 = v5944;
let v5946 = rt_bytes(p_s);
let v5947 = v5946;
while (true) {
if (!((v5947>0n))) break;
let v5949 = rt_sub(v5947, 1n);
let v5950 = v5949;
while (true) {
let v5951 = (v5950>0n);
if (v5951) {
let v5952 = rt_byteAt(p_s, v5950);
v5951 = (v5952>=128n); }
let v5953 = v5951;
if (v5953) {
let v5954 = rt_byteAt(p_s, v5950);
v5953 = (v5954<192n); }
if (!(v5953)) break;
let v5956 = rt_sub(v5950, 1n);
v5950 = v5956;
}
let v5957 = rt_cut(p_s, v5950, v5947);
rt_pushText(v5945, v5957);
v5947 = v5950;
}
let v5958 = rt_finish(v5945);
return v5958;
}
function module_fn_224(p_s, p_i) {
let v5961 = rt_byteAt(p_s, p_i);
let v5962 = v5961;
if ((v5962<128n)) {
let v5964 = (v5962==32n);
if (!v5964) {
let v5965 = (v5962>=9n);
if (v5965) {
v5965 = (v5962<=13n); }
v5964 = v5965; }
return v5964;
}
let v5966 = rt_add(p_i, 1n);
let v5967 = rt_byteAt(p_s, v5966);
let v5968 = v5967;
let v5969 = rt_add(p_i, 2n);
let v5970 = rt_byteAt(p_s, v5969);
let v5971 = v5970;
let v5972 = (v5962==194n);
if (v5972) {
let v5973 = (v5968==133n);
if (!v5973) {
v5973 = (v5968==160n); }
v5972 = v5973; }
let v5974 = v5972;
if (!v5974) {
let v5975 = (v5962==225n);
if (v5975) {
v5975 = (v5968==154n); }
let v5976 = v5975;
if (v5976) {
v5976 = (v5971==128n); }
v5974 = v5976; }
let v5977 = v5974;
if (!v5977) {
let v5978 = (v5962==226n);
if (v5978) {
v5978 = (v5968==128n); }
let v5979 = v5978;
if (v5979) {
let v5980 = (v5971>=128n);
if (v5980) {
v5980 = (v5971<=138n); }
let v5981 = v5980;
if (!v5981) {
v5981 = (v5971==168n); }
let v5982 = v5981;
if (!v5982) {
v5982 = (v5971==169n); }
let v5983 = v5982;
if (!v5983) {
v5983 = (v5971==175n); }
v5979 = v5983; }
v5977 = v5979; }
let v5984 = v5977;
if (!v5984) {
let v5985 = (v5962==226n);
if (v5985) {
v5985 = (v5968==129n); }
let v5986 = v5985;
if (v5986) {
v5986 = (v5971==159n); }
v5984 = v5986; }
let v5987 = v5984;
if (!v5987) {
let v5988 = (v5962==227n);
if (v5988) {
v5988 = (v5968==128n); }
let v5989 = v5988;
if (v5989) {
v5989 = (v5971==128n); }
v5987 = v5989; }
return v5987;
}
function module_fn_225(p_s) {
let v5992 = 0n;
while (true) {
let v5993 = rt_bytes(p_s);
let v5994 = (v5992<v5993);
if (v5994) {
let v5995 = module_fn_224(p_s, v5992);
v5994 = v5995; }
if (!(v5994)) break;
let v5997 = module_fn_219(p_s, v5992);
v5992 = v5997;
}
let v5998 = v5992;
let v5999 = v5992;
while (true) {
let v6000 = rt_bytes(p_s);
if (!((v5998<v6000))) break;
let v6002 = module_fn_219(p_s, v5998);
let v6003 = v6002;
let v6004 = module_fn_224(p_s, v5998);
if ((!v6004)) {
v5999 = v6003;
}
v5998 = v6003;
}
let v6006 = rt_cut(p_s, v5992, v5999);
return v6006;
}
function module_fn_226(p_s) {
let v6009 = module_fn_225(p_s);
return rt_eq(v6009, "");
}
function module_fn_227(p_s, p_width, p_fill) {
let v6012 = rt_dictionary();
let v6013 = v6012;
let v6014 = module_fn_220(p_s);
let v6015 = v6014;
while (true) {
if (!((v6015<p_width))) break;
rt_pushText(v6013, p_fill);
let v6017 = rt_add(v6015, 1n);
v6015 = v6017;
}
let v6018 = rt_finish(v6013);
return v6018;
}
function module_fn_228(p_s, p_width, p_fill) {
let v6021 = module_fn_227(p_s, p_width, p_fill);
let v6022 = rt_concat(v6021, p_s);
return v6022;
}
function module_fn_229(p_s, p_width, p_fill) {
let v6025 = module_fn_227(p_s, p_width, p_fill);
let v6026 = rt_concat(p_s, v6025);
return v6026;
}
function module_fn_230(p_s, p_i, p_target) {
let v6029 = (p_i<0n);
if (!v6029) {
let v6030 = rt_bytes(p_s);
let v6031 = rt_bytes(p_target);
let v6032 = rt_sub(v6030, v6031);
v6029 = (p_i>v6032); }
if (v6029) {
return false;
}
let v6034 = 0n;
while (true) {
let v6035 = rt_bytes(p_target);
if (!((v6034<v6035))) break;
let v6037 = rt_add(p_i, v6034);
let v6038 = rt_byteAt(p_s, v6037);
let v6039 = rt_byteAt(p_target, v6034);
if ((v6038!=v6039)) {
return false;
}
let v6041 = rt_add(v6034, 1n);
v6034 = v6041;
}
return true;
}
function module_fn_231(p_s, p_target) {
let v6044 = 0n;
while (true) {
let v6045 = rt_bytes(p_s);
if (!((v6044<=v6045))) break;
let v6047 = module_fn_230(p_s, v6044, p_target);
if (v6047) {
return v6044;
}
let v6049 = module_fn_219(p_s, v6044);
v6044 = v6049;
}
let v6050 = rt_neg(1n);
return v6050;
}
function module_fn_232(p_s, p_target) {
let v6053 = module_fn_231(p_s, p_target);
let v6054 = v6053;
if ((v6054<0n)) {
let v6056 = ({ok:false,err:"delimiter not found"});
return v6056;
}
let v6057 = rt_cut(p_s, 0n, v6054);
let v6058 = ({ok:true,val:v6057});
return v6058;
}
function module_fn_233(p_s, p_target) {
let v6061 = module_fn_231(p_s, p_target);
let v6062 = v6061;
if ((v6062<0n)) {
let v6064 = ({ok:false,err:"delimiter not found"});
return v6064;
}
let v6065 = rt_bytes(p_target);
let v6066 = rt_add(v6062, v6065);
let v6067 = rt_bytes(p_s);
let v6068 = rt_cut(p_s, v6066, v6067);
let v6069 = ({ok:true,val:v6068});
return v6069;
}
function module_fn_234(p_t) {
let v6072 = rt_hasKey(p_t, "length");
if ((!v6072)) {
return 0n;
}
let v6074 = rt_lookup(p_t, "length");
let v6075 = rt_number(v6074);
return v6075;
}
function module_fn_235(p_t, p_value) {
let v6078 = module_fn_234(p_t);
let v6079 = v6078;
let v6080 = rt_digits(v6079);
rt_put(p_t, v6080, p_value);
let v6081 = rt_add(v6079, 1n);
let v6082 = rt_digits(v6081);
rt_put(p_t, "length", v6082);
}
function module_fn_236(p_t, p_i) {
let v6085 = rt_digits(p_i);
let v6086 = rt_lookup(p_t, v6085);
return v6086;
}
function module_fn_237(p_s, p_separator) {
let v6089 = rt_dictionary();
let v6090 = v6089;
let v6091 = 0n;
let v6092 = 0n;
while (true) {
let v6093 = rt_bytes(p_s);
if (!((v6091<v6093))) break;
if (rt_eq(p_separator, "")) {
let v6096 = module_fn_219(p_s, v6091);
let v6097 = v6096;
let v6098 = rt_cut(p_s, v6091, v6097);
module_fn_235(v6090, v6098);
v6091 = v6097;
}
else {
let v6099 = module_fn_230(p_s, v6091, p_separator);
if (v6099) {
let v6101 = rt_cut(p_s, v6092, v6091);
module_fn_235(v6090, v6101);
let v6102 = rt_bytes(p_separator);
let v6103 = rt_add(v6091, v6102);
v6091 = v6103;
v6092 = v6091;
}
else {
let v6105 = module_fn_219(p_s, v6091);
v6091 = v6105;
}
}
}
if (!rt_eq(p_separator, "")) {
let v6107 = rt_cut(p_s, v6092, v6091);
module_fn_235(v6090, v6107);
}
return v6090;
}
function module_fn_238(p_s) {
let v6110 = rt_dictionary();
let v6111 = v6110;
let v6112 = 0n;
while (true) {
let v6113 = rt_bytes(p_s);
if (!((v6112<v6113))) break;
let v6115 = module_fn_224(p_s, v6112);
if (v6115) {
let v6117 = module_fn_219(p_s, v6112);
v6112 = v6117;
}
else {
let v6119 = v6112;
while (true) {
let v6120 = rt_bytes(p_s);
let v6121 = (v6112<v6120);
if (v6121) {
let v6122 = module_fn_224(p_s, v6112);
v6121 = (!v6122); }
if (!(v6121)) break;
let v6124 = module_fn_219(p_s, v6112);
v6112 = v6124;
}
let v6125 = rt_cut(p_s, v6119, v6112);
module_fn_235(v6111, v6125);
}
}
return v6111;
}
function module_fn_239(p_s) {
let v6128 = rt_dictionary();
let v6129 = v6128;
let v6130 = 0n;
let v6131 = 0n;
while (true) {
let v6132 = rt_bytes(p_s);
if (!((v6131<v6132))) break;
let v6134 = rt_byteAt(p_s, v6131);
if ((v6134==10n)) {
let v6136 = v6131;
let v6137 = (v6131>v6130);
if (v6137) {
let v6138 = rt_sub(v6131, 1n);
let v6139 = rt_byteAt(p_s, v6138);
v6137 = (v6139==13n); }
if (v6137) {
let v6141 = rt_sub(v6136, 1n);
v6136 = v6141;
}
let v6142 = rt_cut(p_s, v6130, v6136);
module_fn_235(v6129, v6142);
let v6143 = rt_add(v6131, 1n);
v6130 = v6143;
}
let v6144 = rt_add(v6131, 1n);
v6131 = v6144;
}
if ((v6130<v6131)) {
let v6146 = rt_cut(p_s, v6130, v6131);
module_fn_235(v6129, v6146);
}
return v6129;
}
function module_fn_240(p_t, p_separator) {
let v6149 = rt_dictionary();
let v6150 = v6149;
let v6151 = 0n;
while (true) {
let v6152 = module_fn_234(p_t);
if (!((v6151<v6152))) break;
if ((v6151>0n)) {
rt_pushText(v6150, p_separator);
}
let v6155 = module_fn_236(p_t, v6151);
rt_pushText(v6150, v6155);
let v6156 = rt_add(v6151, 1n);
v6151 = v6156;
}
let v6157 = rt_finish(v6150);
return v6157;
}
function module_fn_241(p_s, p_target, p_replacement) {
let v6160 = module_fn_237(p_s, p_target);
let v6161 = module_fn_240(v6160, p_replacement);
let v6162 = v6161;
if (!rt_eq(p_target, "")) {
return v6162;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v6165 = rt_concat(p_replacement, v6162);
let v6166 = rt_concat(v6165, p_replacement);
return v6166;
}
function module_fn_242(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v6170 = module_fn_220(p_s);
let v6171 = rt_add(v6170, 1n);
return v6171;
}
let v6172 = module_fn_237(p_s, p_target);
let v6173 = module_fn_234(v6172);
let v6174 = rt_sub(v6173, 1n);
return v6174;
}
function module_fn_243(p_s, p_upperCase) {
let v6177 = rt_dictionary();
let v6178 = v6177;
let v6179 = 0n;
while (true) {
let v6180 = rt_bytes(p_s);
if (!((v6179<v6180))) break;
let v6182 = rt_byteAt(p_s, v6179);
let v6183 = v6182;
let v6184 = module_fn_219(p_s, v6179);
let v6185 = v6184;
let v6186 = p_upperCase;
if (v6186) {
v6186 = (v6183>=97n); }
let v6187 = v6186;
if (v6187) {
v6187 = (v6183<=122n); }
if (v6187) {
let v6189 = rt_sub(v6183, 32n);
let v6190 = rt_scalarText(v6189);
rt_pushText(v6178, v6190);
}
else {
let v6191 = (!p_upperCase);
if (v6191) {
v6191 = (v6183>=65n); }
let v6192 = v6191;
if (v6192) {
v6192 = (v6183<=90n); }
if (v6192) {
let v6194 = rt_add(v6183, 32n);
let v6195 = rt_scalarText(v6194);
rt_pushText(v6178, v6195);
}
else {
let v6197 = rt_cut(p_s, v6179, v6185);
rt_pushText(v6178, v6197);
}
}
v6179 = v6185;
}
let v6198 = rt_finish(v6178);
return v6198;
}
function module_fn_244(p_s) {
let v6201 = module_fn_243(p_s, true);
return v6201;
}
function module_fn_245(p_s) {
let v6204 = module_fn_243(p_s, false);
return v6204;
}
reset(); g_main();
