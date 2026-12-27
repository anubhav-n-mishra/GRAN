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
module_fn_57(p_t, p_op);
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
module_fn_60(p_t, v230, p_name, true);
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
module_fn_60(p_t, v240, p_name, true);
}
function module_fn_17(p_t, p_id, p_quoted) {
let v245 = module_fn_12(p_t);
if (v245) {
module_fn_62(p_t, p_id, p_quoted);
return;
}
module_fn_13(p_t, ".pushsection .rodata");
module_fn_23(p_t, p_id);
let v247 = rt_concat(".asciz ", p_quoted);
module_fn_13(p_t, v247);
module_fn_13(p_t, ".popsection");
}
function module_fn_18(p_t) {
let v250 = rt_hasKey(p_t, "freestanding");
let v251 = v250;
if (v251) {
let v252 = rt_lookup(p_t, "suspends");
v251 = rt_eq(v252, ""); }
if (v251) {
let v254 = rt_lookup(p_t, "frame64");
let v255 = rt_concat(v254, "_locals");
let v256 = v255;
let v257 = rt_lookup(p_t, v256);
let v258 = v257;
if (rt_eq(v258, "")) {
rt_put(p_t, v256, "1");
return "$3";
}
if (rt_eq(v258, "1")) {
rt_put(p_t, v256, "2");
return "$4";
}
if (rt_eq(v258, "2")) {
rt_put(p_t, v256, "3");
return "$5";
}
if (rt_eq(v258, "3")) {
rt_put(p_t, v256, "4");
return "$6";
}
}
let v263 = module_fn_25(p_t, "Int");
return v263;
}
function module_fn_19(p_t, p_value, p_opcode, p_field, p_high) {
let v266 = 72n;
if (!rt_eq(p_value, "$3")) {
let v268 = rt_add(v266, 1n);
v266 = v268;
}
if (p_high) {
let v270 = rt_add(v266, 4n);
v266 = v270;
}
let v271 = rt_mul(8n, p_field);
let v272 = rt_add(192n, v271);
let v273 = rt_byteAt(p_value, 1n);
let v274 = rt_add(v272, v273);
let v275 = rt_sub(v274, 48n);
let v276 = v275;
let v277 = module_fn_53(v266);
let v278 = module_fn_53(v276);
let v279 = g_cat(v277, p_opcode, v278);
module_fn_57(p_t, v279);
}
function module_fn_20(p_t, p_value, p_op) {
let v282 = rt_byteAt(p_value, 0n);
if ((v282==35n)) {
let v284 = "4805";
if (rt_eq(p_op, "2b")) {
v284 = "482d";
}
if (rt_eq(p_op, "3b")) {
v284 = "483d";
}
if (rt_eq(p_op, "0faf")) {
v284 = "4869c0";
}
let v288 = rt_cut(p_value, 1n, 9n);
let v289 = rt_concat(v284, v288);
module_fn_57(p_t, v289);
return;
}
let v290 = rt_byteAt(p_value, 0n);
if ((v290==36n)) {
module_fn_19(p_t, p_value, p_op, 0n, false);
}
else {
let v293 = rt_concat("48", p_op);
let v294 = module_fn_56(p_value);
let v295 = g_cat(v293, "85", v294);
module_fn_57(p_t, v295);
}
}
function module_fn_21(p_t, p_value, p_r, p_load) {
let v298 = module_fn_12(p_t);
if ((!v298)) {
if (p_load) {
let v301 = g_cat("movq ", p_value, ",");
let v302 = g_cat(v301, p_r, "");
module_fn_13(p_t, v302);
}
else {
let v304 = g_cat("movq ", p_r, ",");
let v305 = g_cat(v304, p_value, "");
module_fn_13(p_t, v305);
}
return;
}
let v306 = p_load;
if (v306) {
let v307 = rt_lookup(p_t, "raxSlot");
v306 = rt_eq(p_value, v307); }
let v308 = v306;
if (v308) {
let v309 = rt_lookup(p_t, "raxEnd");
let v310 = rt_lookup(p_t, "pc64");
v308 = rt_eq(v309, v310); }
if (v308) {
if (rt_eq(p_r, "%rax")) {
return;
}
if (rt_eq(p_r, "%rdi")) {
module_fn_57(p_t, "4889c7");
return;
}
if (rt_eq(p_r, "%rsi")) {
module_fn_57(p_t, "4889c6");
return;
}
}
let v315 = rt_byteAt(p_value, 0n);
if ((v315==35n)) {
let v317 = "b8";
if (rt_eq(p_r, "%rcx")) {
v317 = "b9";
}
if (rt_eq(p_r, "%rdx")) {
v317 = "ba";
}
if (rt_eq(p_r, "%rdi")) {
v317 = "bf";
}
if (rt_eq(p_r, "%rsi")) {
v317 = "be";
}
if (rt_eq(p_r, "%r8")) {
v317 = "41b8";
}
if (rt_eq(p_r, "%r9")) {
v317 = "41b9";
}
let v324 = rt_cut(p_value, 1n, 9n);
let v325 = rt_concat(v317, v324);
module_fn_57(p_t, v325);
return;
}
let v326 = rt_byteAt(p_value, 0n);
if ((v326==36n)) {
let v328 = 0n;
let v329 = rt_eq(p_r, "%rcx");
if (!v329) {
v329 = rt_eq(p_r, "%r9"); }
if (v329) {
v328 = 1n;
}
if (rt_eq(p_r, "%rdx")) {
v328 = 2n;
}
if (rt_eq(p_r, "%rdi")) {
v328 = 7n;
}
if (rt_eq(p_r, "%rsi")) {
v328 = 6n;
}
let v334 = "89";
if (p_load) {
v334 = "8b";
}
let v336 = rt_eq(p_r, "%r8");
if (!v336) {
v336 = rt_eq(p_r, "%r9"); }
module_fn_19(p_t, p_value, v334, v328, v336);
return;
}
let v337 = "48";
let v338 = "89";
if (p_load) {
v338 = "8b";
}
let v340 = "85";
if (rt_eq(p_r, "%rcx")) {
v340 = "8d";
}
if (rt_eq(p_r, "%rdx")) {
v340 = "95";
}
if (rt_eq(p_r, "%rdi")) {
v340 = "bd";
}
if (rt_eq(p_r, "%rsi")) {
v340 = "b5";
}
if (rt_eq(p_r, "%r8")) {
v337 = "4c";
}
if (rt_eq(p_r, "%r9")) {
v337 = "4c";
v340 = "8d";
}
let v347 = g_cat(v337, v338, v340);
let v348 = module_fn_56(p_value);
let v349 = rt_concat(v347, v348);
module_fn_57(p_t, v349);
let v350 = (!p_load);
if (v350) {
v350 = rt_eq(p_r, "%rax"); }
if (v350) {
let v352 = rt_lookup(p_t, "pc64");
rt_put(p_t, "raxEnd", v352);
rt_put(p_t, "raxSlot", p_value);
}
}
function module_fn_22(p_t) {
let v355 = g_fresh(p_t);
let v356 = rt_concat(".L", v355);
return v356;
}
function module_fn_23(p_t, p_name) {
let v359 = module_fn_12(p_t);
if (v359) {
module_fn_59(p_t, p_name);
}
else {
let v362 = rt_concat(p_name, ":");
module_fn_13(p_t, v362);
}
}
function module_fn_24(p_t, p_k) {
let v365 = rt_eq(p_k, "Int");
if (!v365) {
v365 = rt_eq(p_k, "Bool"); }
let v366 = v365;
if (!v366) {
v366 = rt_eq(p_k, "UInt"); }
let v367 = v366;
if (!v367) {
v367 = rt_eq(p_k, "Byte"); }
let v368 = v367;
if (!v368) {
let v369 = g_key("enum", p_k);
let v370 = rt_lookup(p_t, v369);
v368 = !rt_eq(v370, ""); }
if (v368) {
return "i";
}
let v372 = g_isTask(p_k);
if (v372) {
return "f";
}
if (rt_eq(p_k, "Str")) {
return "s";
}
if (rt_eq(p_k, "Table")) {
return "t";
}
let v376 = rt_eq(p_k, "Ints");
if (!v376) {
let v377 = g_key("element", p_k);
let v378 = rt_hasKey(p_t, v377);
v376 = v378; }
if (v376) {
return "l";
}
let v380 = g_floating(p_k);
if (v380) {
return "i";
}
let v382 = rt_eq(p_k, "IntFn");
if (!v382) {
let v383 = g_key("payload", p_k);
let v384 = rt_hasKey(p_t, v383);
v382 = v384; }
let v385 = v382;
if (!v385) {
let v386 = g_key("optional", p_k);
let v387 = rt_hasKey(p_t, v386);
v385 = v387; }
if (v385) {
return "r";
}
let v389 = g_key("struct", p_k);
let v390 = rt_lookup(p_t, v389);
if (!rt_eq(v390, "")) {
return "r";
}
let v392 = rt_concat("x64 cannot store ", p_k);
g_error(p_t, v392);
return "";
}
function module_fn_25(p_t, p_k) {
let v395 = rt_lookup(p_t, "slots64");
let v396 = module_fn_24(p_t, p_k);
let v397 = rt_concat(v395, v396);
let v398 = v397;
let v399 = rt_bytes(v398);
if ((v399>4096n)) {
g_error(p_t, "x64 function needs too many slots");
}
rt_put(p_t, "slots64", v398);
let v401 = rt_bytes(v398);
let v402 = rt_mul(v401, 8n);
let v403 = rt_add(v402, 8n);
let v404 = rt_digits(v403);
let v405 = g_cat("-", v404, "(%rbp)");
return v405;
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
let v419 = g_Expr(p_k, "");
return v419;
}
let v420 = module_fn_25(p_t, p_k);
let v421 = v420;
module_fn_21(p_t, v421, "%rax", false);
let v422 = g_Expr(p_k, v421);
return v422;
}
function module_fn_29(p_t, p_k, p_value) {
let v425 = rt_eq(p_k, "Int");
if (v425) {
let v426 = rt_hasKey(p_t, "freestanding");
let v427 = v426;
if (!v427) {
let v428 = rt_hasKey(p_t, "raw");
v427 = v428; }
v425 = v427; }
let v429 = v425;
if (v429) {
let v430 = rt_bytes(p_value);
v429 = (v430<=10n); }
let v431 = v429;
if (v431) {
let v432 = rt_byteAt(p_value, 0n);
v431 = (v432>=48n); }
let v433 = v431;
if (v433) {
let v434 = rt_byteAt(p_value, 0n);
v433 = (v434<=57n); }
if (v433) {
let v436 = rt_number(p_value);
let v437 = v436;
if ((v437<=2147483647n)) {
let v439 = module_fn_54(v437, 4n);
let v440 = g_cat("#", v439, p_value);
let v441 = g_Expr(p_k, v440);
return v441;
}
}
if (rt_eq(p_k, "Str")) {
let v443 = module_fn_22(p_t);
let v444 = v443;
module_fn_17(p_t, v444, p_value);
module_fn_16(p_t, v444, "%rax");
}
else {
let v446 = p_value;
if (rt_eq(v446, "true")) {
v446 = "1";
}
if (rt_eq(v446, "false")) {
v446 = "0";
}
let v449 = module_fn_12(p_t);
if (v449) {
let v451 = module_fn_55(v446);
let v452 = rt_concat("48b8", v451);
module_fn_57(p_t, v452);
}
else {
let v454 = g_cat("movabsq $", v446, ",%rax");
module_fn_13(p_t, v454);
}
}
let v455 = module_fn_28(p_t, p_k);
return v455;
}
function module_fn_30(p_t, p_slotName) {
let v458 = rt_byteAt(p_slotName, 0n);
if ((v458!=35n)) {
return 0n;
}
let v460 = rt_bytes(p_slotName);
let v461 = rt_cut(p_slotName, 9n, v460);
let v462 = rt_number(v461);
return v462;
}
function module_fn_31(p_t, p_input, p_d) {
let v465 = 0n;
let v466 = 1n;
while (true) {
let v467 = rt_mul(v466, 2n);
if (!((v467<=p_d))) break;
let v469 = rt_mul(v466, 2n);
v466 = v469;
let v470 = rt_add(v465, 1n);
v465 = v470;
}
module_fn_21(p_t, p_input, "%rdi", true);
if ((v466==p_d)) {
let v472 = rt_sub(p_d, 1n);
let v473 = module_fn_54(v472, 4n);
let v474 = g_cat("4889f848c1f83f4825", v473, "4889c14801f84825");
module_fn_57(p_t, v474);
let v475 = rt_sub(p_d, 1n);
let v476 = module_fn_54(v475, 4n);
let v477 = rt_concat(v476, "4829c8");
module_fn_57(p_t, v477);
}
else {
let v479 = rt_sub(p_d, v466);
let v480 = v479;
let v481 = 0n;
let v482 = 0n;
while (true) {
if (!((v482<63n))) break;
let v484 = rt_mul(v480, 2n);
v480 = v484;
let v485 = rt_mul(v481, 2n);
v481 = v485;
if ((v480>=p_d)) {
let v487 = rt_sub(v480, p_d);
v480 = v487;
let v488 = rt_add(v481, 1n);
v481 = v488;
}
let v489 = rt_add(v482, 1n);
v482 = v489;
}
if ((v480<v466)) {
let v491 = rt_sub(9223372036854775807n, v481);
let v492 = rt_add(v491, 1n);
let v493 = v492;
let v494 = module_fn_54(v493, 8n);
let v495 = g_cat("48b8", v494, "48f7ef48c1fa");
module_fn_57(p_t, v495);
let v496 = rt_sub(v465, 1n);
let v497 = module_fn_54(v496, 1n);
module_fn_57(p_t, v497);
}
else {
let v499 = rt_mul(v481, 2n);
let v500 = rt_mul(v480, 2n);
let v501 = rt_div(v500, p_d);
let v502 = rt_add(v499, v501);
v481 = v502;
let v503 = rt_neg(v481);
let v504 = module_fn_54(v503, 8n);
let v505 = g_cat("48b8", v504, "48f7ef4801fa48c1fa");
module_fn_57(p_t, v505);
let v506 = module_fn_54(v465, 1n);
module_fn_57(p_t, v506);
}
module_fn_57(p_t, "4889f848c1e83f4801c2");
let v507 = rt_mul(v466, 2n);
let v508 = rt_sub(v507, 1n);
if ((p_d==v508)) {
let v510 = rt_add(v465, 1n);
let v511 = module_fn_54(v510, 1n);
let v512 = g_cat("488d041748c1e2", v511, "4829d0");
module_fn_57(p_t, v512);
}
else {
let v514 = module_fn_54(p_d, 4n);
let v515 = g_cat("4869d2", v514, "4889f84829d0");
module_fn_57(p_t, v515);
}
}
let v516 = module_fn_28(p_t, "Int");
return v516;
}
function module_fn_32(p_t, p_value, p_branch, p_target) {
let v519 = module_fn_12(p_t);
let v520 = v519;
if (v520) {
let v521 = rt_lookup(p_t, "flagsEnd");
let v522 = rt_lookup(p_t, "pc64");
v520 = rt_eq(v521, v522); }
let v523 = v520;
if (v523) {
let v524 = rt_lookup(p_t, "raxSlot");
v523 = rt_eq(v524, p_value); }
let v525 = v523;
if (v525) {
v525 = rt_eq(p_branch, "je "); }
if (v525) {
let v527 = rt_lookup(p_t, "chunk");
let v528 = v527;
let v529 = rt_lookup(p_t, "flagsStart");
let v530 = v529;
let v531 = rt_lookup(p_t, "pc64");
let v532 = rt_number(v531);
let v533 = rt_number(v530);
let v534 = rt_sub(v532, v533);
let v535 = v534;
let v536 = rt_bytes(v528);
let v537 = rt_mul(v535, 2n);
let v538 = rt_sub(v536, v537);
let v539 = rt_cut(v528, 0n, v538);
rt_put(p_t, "chunk", v539);
rt_put(p_t, "pc64", v530);
rt_put(p_t, "flagsEnd", "");
rt_put(p_t, "raxSlot", "");
let v540 = rt_lookup(p_t, "flagsFalse");
let v541 = rt_concat("0f", v540);
module_fn_60(p_t, v541, p_target, true);
return;
}
let v542 = rt_concat("cmpq $0,", p_value);
module_fn_13(p_t, v542);
let v543 = module_fn_12(p_t);
if (v543) {
let v545 = module_fn_56(p_value);
let v546 = g_cat("4883bd", v545, "00");
module_fn_57(p_t, v546);
}
module_fn_15(p_t, p_branch, p_target);
}
function module_fn_33(p_t, p_name) {
let v549 = module_fn_22(p_t);
let v550 = v549;
rt_put(p_t, "slots64", "");
rt_put(p_t, "frame64", v550);
module_fn_13(p_t, ".text");
let v551 = g_key("symbol", p_name);
let v552 = rt_lookup(p_t, v551);
let v553 = v552;
if (rt_eq(p_name, "main")) {
module_fn_13(p_t, ".globl g_main");
}
module_fn_23(p_t, v553);
module_fn_34(p_t, v550);
}
function module_fn_34(p_t, p_id) {
module_fn_14(p_t, "pushq %rbp\nmovq %rsp,%rbp", "554889e5");
let v557 = module_fn_12(p_t);
if (v557) {
let v559 = rt_lookup(p_t, "imageOS");
let v560 = rt_eq(v559, "--windows-x64");
if (v560) {
let v561 = rt_hasKey(p_t, "freestanding");
let v562 = v561;
if (!v562) {
let v563 = rt_hasKey(p_t, "raw");
v562 = v563; }
v560 = v562; }
if (v560) {
let v565 = rt_concat(p_id, "_size");
module_fn_60(p_t, "b8", v565, false);
module_fn_57(p_t, "3d0010000072114881ec001000008504242d00100000ebe84829c4850424");
}
else {
let v567 = rt_concat(p_id, "_size");
module_fn_60(p_t, "4881ec", v567, false);
}
}
let v568 = g_cat("subq $", p_id, "_size,%rsp");
module_fn_13(p_t, v568);
}
function module_fn_35(p_t) {
let v571 = rt_hasKey(p_t, "freestanding");
if (v571) {
module_fn_57(p_t, "49837f18007f05");
}
module_fn_15(p_t, "call ", "gran_collect");
}
function module_fn_36(p_t, p_count) {
let v575 = rt_hasKey(p_t, "raw");
if (v575) {
return;
}
let v577 = rt_hasKey(p_t, "freestanding");
let v578 = v577;
if (v578) {
let v579 = rt_lookup(p_t, "suspends");
v578 = rt_eq(v579, ""); }
if (v578) {
let v581 = rt_lookup(p_t, "frame64");
let v582 = v581;
let v583 = rt_concat(v582, "_args");
let v584 = rt_digits(p_count);
rt_put(p_t, v583, v584);
let v585 = rt_concat(v582, "_map");
module_fn_16(p_t, v585, "%rsi");
module_fn_57(p_t, "488975f849892f4889e731c0");
let v586 = rt_concat(v582, "_clear");
module_fn_60(p_t, "b9", v586, false);
module_fn_57(p_t, "f348ab");
module_fn_35(p_t);
module_fn_57(p_t, "53415441554156");
return;
}
module_fn_14(p_t, "movq %rbp,%rdi", "4889ef");
let v587 = rt_lookup(p_t, "frame64");
let v588 = rt_concat(v587, "_map");
module_fn_16(p_t, v588, "%rsi");
let v589 = rt_digits(p_count);
let v590 = g_cat("movq $", v589, ",%rdx");
let v591 = module_fn_54(p_count, 4n);
let v592 = rt_concat("ba", v591);
module_fn_14(p_t, v590, v592);
let v593 = rt_lookup(p_t, "suspends");
if (!rt_eq(v593, "")) {
let v595 = module_fn_22(p_t);
let v596 = v595;
let v597 = module_fn_22(p_t);
let v598 = v597;
let v599 = rt_lookup(p_t, "return");
let v600 = v599;
let v601 = 105n;
if (!rt_eq(v600, "Unit")) {
let v603 = module_fn_24(p_t, v600);
let v604 = rt_byteAt(v603, 0n);
v601 = v604;
}
let v605 = module_fn_12(p_t);
if (v605) {
module_fn_60(p_t, "488d0d", v596, true);
}
else {
let v608 = g_cat("leaq ", v596, "(%rip),%rcx");
module_fn_13(p_t, v608);
}
let v609 = rt_digits(v601);
let v610 = g_cat("movq $", v609, ",%r8");
let v611 = module_fn_54(v601, 4n);
let v612 = rt_concat("41b8", v611);
module_fn_14(p_t, v610, v612);
module_fn_15(p_t, "call ", "gran_spawn");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_23(p_t, v596);
let v613 = rt_lookup(p_t, "frame64");
module_fn_34(p_t, v613);
module_fn_14(p_t, "movq %rbp,%rsi", "4889ee");
module_fn_15(p_t, "call ", "gran_resume");
module_fn_14(p_t, "testq %rax,%rax", "4885c0");
module_fn_15(p_t, "je ", v598);
module_fn_14(p_t, "jmp *%rax", "ffe0");
module_fn_23(p_t, v598);
return;
}
module_fn_15(p_t, "call ", "gran_enter");
module_fn_21(p_t, "-8(%rbp)", "%rax", false);
}
function module_fn_37(p_t, p_job, p_k) {
let v616 = module_fn_22(p_t);
let v617 = v616;
module_fn_21(p_t, p_job.m_code, "%rdi", true);
module_fn_16(p_t, v617, "%rsi");
module_fn_14(p_t, "movq %rbp,%rdx", "4889ea");
module_fn_15(p_t, "call ", "gran_pause");
module_fn_21(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_23(p_t, v617);
module_fn_15(p_t, "call ", "gran_answer");
let v618 = module_fn_28(p_t, p_k);
return v618;
}
function module_fn_38(p_t, p_value) {
let v621 = rt_hasKey(p_t, "freestanding");
let v622 = v621;
if (v622) {
let v623 = rt_lookup(p_t, "suspends");
v622 = rt_eq(v623, ""); }
if (v622) {
module_fn_57(p_t, "488b4500498907");
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_57(p_t, "415e415d415c5bc9c3");
return;
}
let v626 = rt_hasKey(p_t, "raw");
if (v626) {
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_57(p_t, "c9c3");
return;
}
let v629 = rt_lookup(p_t, "suspends");
if (!rt_eq(v629, "")) {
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
let v636 = rt_lookup(p_t, "frame64");
let v637 = v636;
let v638 = rt_lookup(p_t, "slots64");
let v639 = v638;
let v640 = rt_concat(v637, "_args");
let v641 = rt_hasKey(p_t, v640);
if (v641) {
let v643 = rt_concat(v637, "_args");
let v644 = rt_lookup(p_t, v643);
let v645 = rt_number(v644);
let v646 = v645;
let v647 = rt_concat(v637, "_clear");
let v648 = rt_bytes(v639);
let v649 = rt_add(v648, 2n);
let v650 = rt_div(v649, 2n);
let v651 = rt_mul(v650, 2n);
let v652 = rt_sub(v651, 1n);
let v653 = rt_sub(v652, v646);
let v654 = rt_digits(v653);
module_fn_58(p_t, v647, v654);
}
let v655 = g_cat(".set ", v637, "_size,");
let v656 = rt_bytes(v639);
let v657 = rt_add(v656, 2n);
let v658 = rt_div(v657, 2n);
let v659 = rt_mul(v658, 16n);
let v660 = rt_digits(v659);
let v661 = g_cat(v655, v660, "");
module_fn_13(p_t, v661);
let v662 = module_fn_12(p_t);
if (v662) {
let v664 = rt_concat(v637, "_size");
let v665 = rt_bytes(v639);
let v666 = rt_add(v665, 2n);
let v667 = rt_div(v666, 2n);
let v668 = rt_mul(v667, 16n);
let v669 = rt_digits(v668);
module_fn_58(p_t, v664, v669);
}
let v670 = rt_hasKey(p_t, "raw");
if (v670) {
return;
}
let v672 = rt_concat(v637, "_map");
let v673 = g_cat("\"", v639, "\"");
module_fn_17(p_t, v672, v673);
}
function module_fn_40(p_t, p_values, p_record) {
let v676 = 0n;
let v677 = 0n;
let v678 = 0n;
while (true) {
let v679 = rt_bytes(p_values);
let v680 = (v676<=v679);
if (v680) {
v680 = !rt_eq(p_values, ""); }
if (!(v680)) break;
let v682 = rt_bytes(p_values);
let v683 = (v676==v682);
if (!v683) {
let v684 = rt_byteAt(p_values, v676);
v683 = (v684==44n); }
if (v683) {
let v686 = rt_cut(p_values, v677, v676);
let v687 = v686;
if (p_record) {
module_fn_21(p_t, v687, "%rcx", true);
let v689 = module_fn_12(p_t);
if (v689) {
let v691 = rt_mul(v678, 8n);
let v692 = rt_add(8n, v691);
let v693 = module_fn_54(v692, 4n);
let v694 = rt_concat("488988", v693);
module_fn_57(p_t, v694);
}
let v695 = rt_mul(v678, 8n);
let v696 = rt_add(8n, v695);
let v697 = rt_digits(v696);
let v698 = g_cat("movq %rcx,", v697, "(%rax)");
module_fn_13(p_t, v698);
}
else {
let v700 = module_fn_26(p_t, v678);
module_fn_21(p_t, v687, v700, true);
}
let v701 = rt_add(v678, 1n);
v678 = v701;
let v702 = rt_add(v676, 1n);
v676 = v702;
let v703 = rt_add(v676, 1n);
v677 = v703;
}
let v704 = rt_add(v676, 1n);
v676 = v704;
}
}
function module_fn_41(p_t, p_k, p_symbol, p_values) {
let v707 = rt_hasKey(p_t, "freestanding");
let v708 = v707;
if (!v708) {
let v709 = rt_hasKey(p_t, "raw");
v708 = v709; }
let v710 = v708;
if (v710) {
let v711 = rt_eq(p_symbol, "gran_add");
if (!v711) {
v711 = rt_eq(p_symbol, "gran_sub"); }
let v712 = v711;
if (!v712) {
v712 = rt_eq(p_symbol, "gran_mul"); }
v710 = v712; }
if (v710) {
let v714 = module_fn_52(p_values, 0n, 44n);
let v715 = v714;
let v716 = rt_cut(p_values, 0n, v715);
let v717 = v716;
let v718 = rt_add(v715, 2n);
let v719 = rt_bytes(p_values);
let v720 = rt_cut(p_values, v718, v719);
let v721 = v720;
let v722 = "03";
if (rt_eq(p_symbol, "gran_sub")) {
v722 = "2b";
}
if (rt_eq(p_symbol, "gran_mul")) {
v722 = "0faf";
}
let v725 = !rt_eq(p_symbol, "gran_sub");
if (v725) {
let v726 = rt_lookup(p_t, "raxSlot");
v725 = rt_eq(v726, v721); }
let v727 = v725;
if (v727) {
let v728 = rt_lookup(p_t, "raxEnd");
let v729 = rt_lookup(p_t, "pc64");
v727 = rt_eq(v728, v729); }
if (v727) {
module_fn_20(p_t, v717, v722);
}
else {
module_fn_21(p_t, v717, "%rax", true);
module_fn_20(p_t, v721, v722);
}
module_fn_60(p_t, "0f80", "trapOverflow", true);
let v732 = module_fn_28(p_t, p_k);
return v732;
}
let v733 = rt_lookup(p_t, "lengthSource");
if (!rt_eq(v733, "")) {
let v735 = rt_lookup(p_t, "lengthSource");
let v736 = v735;
let v737 = rt_lookup(p_t, "lengthSlot");
let v738 = v737;
let v739 = rt_eq(p_symbol, "gran_bytes");
if (v739) {
v739 = rt_eq(p_values, v736); }
if (v739) {
let v741 = g_Expr("Int", v738);
return v741;
}
let v742 = rt_eq(p_symbol, "gran_byteAt");
if (v742) {
let v743 = module_fn_52(p_values, 0n, 44n);
let v744 = rt_cut(p_values, 0n, v743);
v742 = rt_eq(v744, v736); }
if (v742) {
module_fn_40(p_t, p_values, false);
let v746 = module_fn_56(v738);
let v747 = rt_concat("483bb5", v746);
module_fn_57(p_t, v747);
module_fn_57(p_t, "48c7c0ffffffff73040fb60437");
let v748 = module_fn_28(p_t, p_k);
return v748;
}
}
module_fn_40(p_t, p_values, false);
let v749 = rt_hasKey(p_t, "freestanding");
let v750 = v749;
if (!v750) {
let v751 = rt_hasKey(p_t, "raw");
v750 = v751; }
if (v750) {
let v753 = rt_eq(p_symbol, "gran_bytes");
if (!v753) {
v753 = rt_eq(p_symbol, "gran_byteAt"); }
if (v753) {
let v755 = module_fn_22(p_t);
let v756 = v755;
let v757 = module_fn_22(p_t);
let v758 = v757;
module_fn_57(p_t, "498d87001000004839c7");
module_fn_60(p_t, "0f82", v756, true);
module_fn_57(p_t, "493b7f08");
module_fn_60(p_t, "0f83", v756, true);
module_fn_57(p_t, "488b47f8");
if (rt_eq(p_symbol, "gran_byteAt")) {
module_fn_57(p_t, "4839c648c7c0ffffffff73040fb60437");
}
module_fn_60(p_t, "e9", v758, true);
module_fn_23(p_t, v756);
module_fn_15(p_t, "call ", p_symbol);
module_fn_23(p_t, v758);
let v760 = module_fn_28(p_t, p_k);
return v760;
}
if (rt_eq(p_symbol, "gran_len")) {
module_fn_57(p_t, "488b4708");
let v762 = module_fn_28(p_t, p_k);
return v762;
}
}
let v763 = rt_hasKey(p_t, "raw");
if (v763) {
if (rt_eq(p_symbol, "g_store")) {
module_fn_57(p_t, "488937");
let v766 = module_fn_28(p_t, p_k);
return v766;
}
if (rt_eq(p_symbol, "g_storeByte")) {
module_fn_57(p_t, "408837");
let v768 = module_fn_28(p_t, p_k);
return v768;
}
if (rt_eq(p_symbol, "g_state")) {
module_fn_57(p_t, "4c89f8");
let v770 = module_fn_28(p_t, p_k);
return v770;
}
if (rt_eq(p_symbol, "g_load")) {
module_fn_57(p_t, "488b07");
let v772 = module_fn_28(p_t, p_k);
return v772;
}
if (rt_eq(p_symbol, "g_octet")) {
module_fn_57(p_t, "0fb607");
let v774 = module_fn_28(p_t, p_k);
return v774;
}
}
module_fn_15(p_t, "call ", p_symbol);
let v775 = rt_eq(p_k, "Bool");
if (!v775) {
v775 = rt_eq(p_k, "Byte"); }
if (v775) {
module_fn_14(p_t, "movzbq %al,%rax", "480fb6c0");
}
let v777 = module_fn_28(p_t, p_k);
return v777;
}
function module_fn_42(p_t, p_name, p_values) {
let v780 = g_key("params", p_name);
let v781 = rt_lookup(p_t, v780);
let v782 = v781;
let v783 = "";
let v784 = 0n;
let v785 = 0n;
while (true) {
let v786 = rt_bytes(v782);
if (!((v785<v786))) break;
let v788 = rt_byteAt(v782, v785);
if ((v788==58n)) {
let v790 = rt_cut(v782, v784, v785);
let v791 = module_fn_24(p_t, v790);
let v792 = rt_concat(v783, v791);
v783 = v792;
let v793 = rt_add(v785, 1n);
v784 = v793;
}
let v794 = rt_add(v785, 1n);
v785 = v794;
}
let v795 = module_fn_22(p_t);
let v796 = v795;
let v797 = g_cat("\"", v783, "\"");
module_fn_17(p_t, v796, v797);
module_fn_16(p_t, v796, "%rdi");
module_fn_15(p_t, "call ", "gran_record");
module_fn_40(p_t, p_values, true);
let v798 = module_fn_28(p_t, p_name);
return v798;
}
function module_fn_43(p_t, p_v, p_id, p_k) {
module_fn_21(p_t, p_v.m_code, "%rax", true);
let v801 = module_fn_12(p_t);
if (v801) {
let v803 = rt_concat("disp:", p_id);
let v804 = rt_lookup(p_t, v803);
let v805 = rt_number(v804);
let v806 = module_fn_54(v805, 4n);
let v807 = rt_concat("488b80", v806);
module_fn_57(p_t, v807);
}
let v808 = rt_concat("disp:", p_id);
let v809 = rt_lookup(p_t, v808);
let v810 = g_cat("movq ", v809, "(%rax),%rax");
module_fn_13(p_t, v810);
let v811 = module_fn_28(p_t, p_k);
return v811;
}
function module_fn_44(p_t, p_op, p_a, p_b) {
let v814 = "e";
if (rt_eq(p_a.m_kind, "Str")) {
let v816 = g_cat(p_a.m_code, ", ", p_b.m_code);
module_fn_40(p_t, v816, false);
module_fn_15(p_t, "call ", "gran_eq");
module_fn_14(p_t, "testb %al,%al", "84c0");
v814 = "ne";
if (rt_eq(p_op, "!=")) {
v814 = "e";
}
}
else {
let v819 = rt_eq(p_a.m_kind, "Int");
module_fn_21(p_t, p_a.m_code, "%rax", true);
let v820 = module_fn_12(p_t);
if (v820) {
module_fn_20(p_t, p_b.m_code, "3b");
}
let v822 = g_cat("cmpq ", p_b.m_code, ",%rax");
module_fn_13(p_t, v822);
if (rt_eq(p_op, "!=")) {
v814 = "ne";
}
if (rt_eq(p_op, "<")) {
v814 = "b";
if (v819) {
v814 = "l";
}
}
if (rt_eq(p_op, "<=")) {
v814 = "be";
if (v819) {
v814 = "le";
}
}
if (rt_eq(p_op, ">")) {
v814 = "a";
if (v819) {
v814 = "g";
}
}
if (rt_eq(p_op, ">=")) {
v814 = "ae";
if (v819) {
v814 = "ge";
}
}
}
let v832 = module_fn_12(p_t);
if (v832) {
let v834 = "94";
if (rt_eq(v814, "ne")) {
v834 = "95";
}
if (rt_eq(v814, "b")) {
v834 = "92";
}
if (rt_eq(v814, "be")) {
v834 = "96";
}
if (rt_eq(v814, "a")) {
v834 = "97";
}
if (rt_eq(v814, "ae")) {
v834 = "93";
}
if (rt_eq(v814, "l")) {
v834 = "9c";
}
if (rt_eq(v814, "le")) {
v834 = "9e";
}
if (rt_eq(v814, "g")) {
v834 = "9f";
}
if (rt_eq(v814, "ge")) {
v834 = "9d";
}
let v844 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsStart", v844);
let v845 = g_cat("0f", v834, "c0480fb6c0");
module_fn_57(p_t, v845);
let v846 = module_fn_28(p_t, "Bool");
let v847 = v846;
let v848 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsEnd", v848);
let v849 = rt_byteAt(v834, 1n);
let v850 = module_fn_52("0123456789abcdef", 0n, v849);
let v851 = v850;
let v852 = rt_add(128n, v851);
let v853 = rt_add(v852, 1n);
let v854 = rt_rem(v851, 2n);
let v855 = rt_mul(2n, v854);
let v856 = rt_sub(v853, v855);
let v857 = module_fn_53(v856);
rt_put(p_t, "flagsFalse", v857);
return v847;
}
let v858 = g_cat("set", v814, " %al\nmovzbq %al,%rax");
module_fn_13(p_t, v858);
let v859 = module_fn_28(p_t, "Bool");
return v859;
}
function module_fn_45(p_t, p_items, p_k, p_element) {
let v862 = module_fn_24(p_t, p_element);
let v863 = rt_byteAt(v862, 0n);
let v864 = rt_digits(v863);
let v865 = module_fn_29(p_t, "Int", v864);
let v866 = v865;
let v867 = module_fn_41(p_t, p_k, "gran_empty", v866.m_code);
let v868 = v867;
let v869 = 0n;
let v870 = 0n;
while (true) {
let v871 = rt_bytes(p_items);
let v872 = (v870<=v871);
if (v872) {
v872 = !rt_eq(p_items, ""); }
if (!(v872)) break;
let v874 = rt_bytes(p_items);
let v875 = (v870==v874);
if (!v875) {
let v876 = rt_byteAt(p_items, v870);
v875 = (v876==44n); }
if (v875) {
let v878 = rt_cut(p_items, v869, v870);
let v879 = g_cat(v868.m_code, ", ", v878);
let v880 = module_fn_41(p_t, p_k, "gran_append", v879);
v868 = v880;
let v881 = rt_add(v870, 1n);
v870 = v881;
let v882 = rt_add(v870, 1n);
v869 = v882;
}
let v883 = rt_add(v870, 1n);
v870 = v883;
}
return v868;
}
function module_fn_46(p_t, p_k, p_inner, p_v, p_ok) {
let v886 = module_fn_24(p_t, p_inner);
let v887 = rt_byteAt(v886, 0n);
let v888 = rt_digits(v887);
let v889 = module_fn_29(p_t, "Int", v888);
let v890 = v889;
let v891 = "0";
if (p_ok) {
v891 = "1";
}
let v893 = module_fn_29(p_t, "Bool", v891);
let v894 = v893;
let v895 = g_cat(v890.m_code, ", ", v894.m_code);
let v896 = g_cat(p_v, ", ", v895);
let v897 = module_fn_41(p_t, p_k, "gran_wrap", v896);
return v897;
}
function module_fn_47(p_t, p_value, p_present, p_skip) {
let v900 = module_fn_41(p_t, "Bool", "gran_present", p_value.m_code);
let v901 = v900;
let v902 = "jne ";
if (p_present) {
v902 = "je ";
}
module_fn_32(p_t, v901.m_code, v902, p_skip);
}
function module_fn_48(p_t, p_op, p_a, p_b) {
let v906 = g_cat("\"", p_op, "\"");
let v907 = module_fn_29(p_t, "Str", v906);
let v908 = v907;
let v909 = "0";
if (rt_eq(p_a.m_kind, "F32")) {
v909 = "1";
}
let v911 = module_fn_29(p_t, "Bool", v909);
let v912 = v911;
let v913 = p_a.m_kind;
let v914 = g_precedence(p_op);
if ((v914<=4n)) {
v913 = "Bool";
}
let v916 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v917 = g_cat(v908.m_code, ", ", v912.m_code);
let v918 = g_cat(v916, ", ", v917);
let v919 = v918;
let v920 = module_fn_41(p_t, v913, "gran_floatOp", v919);
return v920;
}
function module_fn_49(p_t, p_scope) {
rt_put(p_t, "captures", "");
rt_put(p_t, "captureCount", "0");
let v923 = rt_lookup(p_t, "frame64");
rt_put(p_t, "outerFrame", v923);
let v924 = rt_lookup(p_t, "slots64");
rt_put(p_t, "outerSlots", v924);
let v925 = rt_concat(".Lclosure", p_scope);
let v926 = v925;
let v927 = g_key("symbol", v926);
rt_put(p_t, v927, v926);
let v928 = rt_concat(v926, "_end");
module_fn_15(p_t, "jmp ", v928);
module_fn_33(p_t, v926);
let v929 = module_fn_25(p_t, "Int");
let v930 = v929;
let v931 = module_fn_25(p_t, "Ints");
let v932 = v931;
module_fn_21(p_t, v930, "%rdi", false);
module_fn_21(p_t, v932, "%rsi", false);
}
function module_fn_50(p_t, p_scope, p_result, p_captures) {
module_fn_21(p_t, p_result, "%rax", true);
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_39(p_t);
let v935 = rt_lookup(p_t, "outerFrame");
rt_put(p_t, "frame64", v935);
let v936 = rt_lookup(p_t, "outerSlots");
rt_put(p_t, "slots64", v936);
let v937 = rt_concat(".Lclosure", p_scope);
let v938 = v937;
let v939 = rt_concat(v938, "_end");
module_fn_23(p_t, v939);
let v940 = module_fn_45(p_t, p_captures, "Ints", "Int");
let v941 = v940;
module_fn_16(p_t, v938, "%rax");
let v942 = module_fn_28(p_t, "Int");
let v943 = v942;
let v944 = g_cat(v943.m_code, ", ", v941.m_code);
let v945 = module_fn_41(p_t, "IntFn", "gran_closure", v944);
return v945;
}
function module_fn_51(p_t, p_raw) {
let v948 = module_fn_29(p_t, "Str", "\"\"");
let v949 = v948;
let v950 = 1n;
let v951 = 1n;
while (true) {
let v952 = rt_bytes(p_raw);
if (!((v950<v952))) break;
let v954 = rt_byteAt(p_raw, v950);
let v955 = (v954==123n);
if (!v955) {
let v956 = rt_bytes(p_raw);
let v957 = rt_sub(v956, 1n);
v955 = (v950==v957); }
if (v955) {
let v959 = rt_cut(p_raw, v951, v950);
let v960 = g_cat("\"", v959, "\"");
let v961 = module_fn_29(p_t, "Str", v960);
let v962 = v961;
let v963 = g_cat(v949.m_code, ", ", v962.m_code);
let v964 = module_fn_41(p_t, "Str", "gran_concat", v963);
v949 = v964;
let v965 = rt_bytes(p_raw);
let v966 = rt_sub(v965, 1n);
if ((v950==v966)) {
return v949;
}
let v968 = rt_add(v950, 1n);
v950 = v968;
v951 = v950;
while (true) {
let v969 = rt_bytes(p_raw);
let v970 = rt_sub(v969, 1n);
let v971 = (v950<v970);
if (v971) {
let v972 = rt_byteAt(p_raw, v950);
v971 = (v972!=125n); }
if (!(v971)) break;
let v974 = rt_add(v950, 1n);
v950 = v974;
}
let v975 = rt_bytes(p_raw);
let v976 = rt_sub(v975, 1n);
if ((v950==v976)) {
g_error(p_t, "unclosed interpolation");
}
let v978 = rt_cut(p_raw, v951, v950);
let v979 = rt_lookup(p_t, "pos");
let v980 = g_variable(p_t, v978, v979);
let v981 = v980;
if (rt_eq(v981.m_kind, "Int")) {
let v983 = module_fn_41(p_t, "Str", "gran_digits", v981.m_code);
v981 = v983;
}
else {
if (rt_eq(v981.m_kind, "Bool")) {
let v985 = module_fn_41(p_t, "Str", "gran_boolText", v981.m_code);
v981 = v985;
}
else {
g_same(p_t, "Str", v981.m_kind);
}
}
let v987 = g_cat(v949.m_code, ", ", v981.m_code);
let v988 = module_fn_41(p_t, "Str", "gran_concat", v987);
v949 = v988;
let v989 = rt_add(v950, 1n);
v951 = v989;
}
let v990 = rt_add(v950, 1n);
v950 = v990;
}
return v949;
}
function module_fn_52(p_s, p_start, p_ch) {
let v993 = p_start;
while (true) {
let v994 = rt_bytes(p_s);
let v995 = (v993<v994);
if (v995) {
let v996 = rt_byteAt(p_s, v993);
v995 = (v996!=p_ch); }
if (!(v995)) break;
let v998 = rt_add(v993, 1n);
v993 = v998;
}
let v999 = rt_bytes(p_s);
if ((v993==v999)) {
rt_fail("invalid x64 runtime descriptor");
}
return v993;
}
function module_fn_53(p_n) {
let v1003 = "0123456789abcdef";
let v1004 = rt_div(p_n, 16n);
let v1005 = v1004;
let v1006 = rt_rem(p_n, 16n);
let v1007 = v1006;
let v1008 = rt_add(v1005, 1n);
let v1009 = rt_cut(v1003, v1005, v1008);
let v1010 = rt_add(v1007, 1n);
let v1011 = rt_cut(v1003, v1007, v1010);
let v1012 = rt_concat(v1009, v1011);
return v1012;
}
function module_fn_54(p_value, p_width) {
let v1015 = 0n;
let v1016 = "";
let v1017 = p_value;
while (true) {
if (!((v1015<p_width))) break;
let v1019 = rt_rem(v1017, 256n);
let v1020 = rt_add(v1019, 256n);
let v1021 = rt_rem(v1020, 256n);
let v1022 = v1021;
let v1023 = module_fn_53(v1022);
let v1024 = rt_concat(v1016, v1023);
v1016 = v1024;
let v1025 = rt_sub(v1017, v1022);
let v1026 = rt_div(v1025, 256n);
v1017 = v1026;
let v1027 = rt_add(v1015, 1n);
v1015 = v1027;
}
return v1016;
}
function module_fn_55(p_s) {
let v1030 = 0n;
let v1031 = 0n;
let v1032 = 0n;
while (true) {
let v1033 = rt_bytes(p_s);
if (!((v1032<v1033))) break;
let v1035 = rt_mul(v1031, 10n);
let v1036 = rt_byteAt(p_s, v1032);
let v1037 = rt_add(v1035, v1036);
let v1038 = rt_sub(v1037, 48n);
let v1039 = v1038;
let v1040 = rt_mul(v1030, 10n);
let v1041 = rt_div(v1039, 4294967296n);
let v1042 = rt_add(v1040, v1041);
v1030 = v1042;
let v1043 = rt_rem(v1039, 4294967296n);
v1031 = v1043;
let v1044 = rt_add(v1032, 1n);
v1032 = v1044;
}
let v1045 = module_fn_54(v1031, 4n);
let v1046 = module_fn_54(v1030, 4n);
let v1047 = rt_concat(v1045, v1046);
return v1047;
}
function module_fn_56(p_slot) {
let v1050 = rt_bytes(p_slot);
let v1051 = rt_sub(v1050, 6n);
let v1052 = rt_cut(p_slot, 0n, v1051);
let v1053 = rt_number(v1052);
let v1054 = module_fn_54(v1053, 4n);
return v1054;
}
function module_fn_57(p_t, p_hex) {
let v1057 = rt_lookup(p_t, "chunk");
let v1058 = rt_concat(v1057, p_hex);
let v1059 = v1058;
rt_put(p_t, "chunk", v1059);
let v1060 = rt_lookup(p_t, "pc64");
let v1061 = rt_number(v1060);
let v1062 = rt_bytes(p_hex);
let v1063 = rt_div(v1062, 2n);
let v1064 = rt_add(v1061, v1063);
let v1065 = rt_digits(v1064);
rt_put(p_t, "pc64", v1065);
}
function module_fn_58(p_t, p_name, p_value) {
let v1068 = g_key("address", p_name);
let v1069 = v1068;
let v1070 = rt_hasKey(p_t, v1069);
if (v1070) {
let v1072 = rt_concat("duplicate x64 symbol ", p_name);
rt_fail(v1072);
}
rt_put(p_t, v1069, p_value);
}
function module_fn_59(p_t, p_name) {
rt_put(p_t, "raxSlot", "");
let v1075 = rt_lookup(p_t, "pc64");
module_fn_58(p_t, p_name, v1075);
}
function module_fn_60(p_t, p_opcode, p_symbol, p_relative) {
module_fn_57(p_t, p_opcode);
let v1078 = rt_lookup(p_t, "fixups");
let v1079 = v1078;
let v1080 = rt_lookup(p_t, "pc64");
let v1081 = rt_number(v1080);
let v1082 = rt_add(v1081, 4n);
let v1083 = v1082;
let v1084 = g_key("chunk", v1079);
let v1085 = rt_lookup(p_t, "chunk");
rt_put(p_t, v1084, v1085);
rt_put(p_t, "chunk", "");
let v1086 = g_key("symbol64", v1079);
rt_put(p_t, v1086, p_symbol);
let v1087 = 0n;
if (p_relative) {
v1087 = v1083;
}
let v1089 = g_key("base64", v1079);
let v1090 = rt_digits(v1087);
rt_put(p_t, v1089, v1090);
let v1091 = rt_digits(v1083);
rt_put(p_t, "pc64", v1091);
let v1092 = rt_number(v1079);
let v1093 = rt_add(v1092, 1n);
let v1094 = rt_digits(v1093);
rt_put(p_t, "fixups", v1094);
}
function module_fn_61(p_t) {
rt_put(p_t, "pc64", "0");
rt_put(p_t, "fixups", "0");
let v1097 = rt_hasKey(p_t, "freestanding");
if (v1097) {
module_fn_60(p_t, "e9", "bareEntry", true);
}
else {
module_fn_60(p_t, "e9", "g_main", true);
}
}
function module_fn_62(p_t, p_name, p_quoted) {
let v1102 = rt_dictionary();
let v1103 = v1102;
let v1104 = 1n;
while (true) {
let v1105 = rt_bytes(p_quoted);
let v1106 = rt_sub(v1105, 1n);
if (!((v1104<v1106))) break;
let v1108 = rt_byteAt(p_quoted, v1104);
let v1109 = v1108;
if ((v1109==92n)) {
let v1111 = rt_add(v1104, 1n);
v1104 = v1111;
let v1112 = rt_byteAt(p_quoted, v1104);
v1109 = v1112;
if ((v1109==110n)) {
v1109 = 10n;
}
else {
if ((v1109==114n)) {
v1109 = 13n;
}
else {
if ((v1109==116n)) {
v1109 = 9n;
}
}
}
}
let v1116 = module_fn_53(v1109);
rt_pushText(v1103, v1116);
let v1117 = rt_add(v1104, 1n);
v1104 = v1117;
}
let v1118 = rt_finish(v1103);
let v1119 = rt_concat(v1118, "00");
let v1120 = v1119;
let v1121 = rt_bytes(v1120);
let v1122 = rt_div(v1121, 2n);
let v1123 = module_fn_54(v1122, 4n);
let v1124 = rt_concat("e9", v1123);
module_fn_57(p_t, v1124);
module_fn_59(p_t, p_name);
module_fn_57(p_t, v1120);
}
function module_fn_63(p_t) {
let v1127 = rt_lookup(p_t, "imageOS");
let v1128 = rt_eq(v1127, "--windows-x64");
let v1129 = "target/portable/linux-x64.grt";
let v1130 = "GRAN-x64-v1";
if (v1128) {
v1129 = "target/portable/windows-x64.grt";
v1130 = "GRAN-pe-v1";
}
let v1132 = rt_resource(v1129);
let v1133 = v1132;
let v1134 = module_fn_52(v1133, 0n, 10n);
let v1135 = v1134;
let v1136 = rt_cut(v1133, 0n, v1135);
if (!rt_eq(v1136, v1130)) {
rt_fail("incompatible x64 runtime");
}
let v1138 = rt_add(v1135, 1n);
v1135 = v1138;
while (true) {
let v1139 = rt_byteAt(v1133, v1135);
if (!((v1139!=10n))) break;
let v1141 = module_fn_52(v1133, v1135, 32n);
let v1142 = v1141;
let v1143 = rt_add(v1142, 1n);
let v1144 = module_fn_52(v1133, v1143, 10n);
let v1145 = v1144;
let v1146 = rt_cut(v1133, v1135, v1142);
let v1147 = rt_add(v1142, 1n);
let v1148 = rt_cut(v1133, v1147, v1145);
module_fn_58(p_t, v1146, v1148);
let v1149 = rt_add(v1145, 1n);
v1135 = v1149;
}
let v1150 = rt_dictionary();
let v1151 = v1150;
let v1152 = rt_lookup(p_t, "pc64");
let v1153 = rt_number(v1152);
let v1154 = v1153;
if ((v1154>1073741824n)) {
rt_fail("x64 program exceeds 1 GiB");
}
let v1156 = rt_add(v1135, 1n);
let v1157 = module_fn_52(v1133, v1156, 10n);
let v1158 = v1157;
if (v1128) {
let v1160 = rt_add(v1135, 1n);
let v1161 = rt_cut(v1133, v1160, v1158);
let v1162 = rt_number(v1161);
let v1163 = v1162;
v1135 = v1158;
let v1164 = rt_add(v1135, 1n);
let v1165 = module_fn_52(v1133, v1164, 10n);
v1158 = v1165;
let v1166 = rt_add(v1135, 1n);
let v1167 = rt_cut(v1133, v1166, v1158);
let v1168 = rt_number(v1167);
let v1169 = v1168;
let v1170 = rt_add(v1154, 511n);
let v1171 = rt_div(v1170, 512n);
let v1172 = rt_mul(v1171, 512n);
let v1173 = v1172;
let v1174 = rt_add(v1154, 4095n);
let v1175 = rt_div(v1174, 4096n);
let v1176 = rt_mul(v1175, 4096n);
let v1177 = rt_add(v1163, v1176);
let v1178 = v1177;
let v1179 = rt_add(v1169, v1173);
let v1180 = [v1179, v1178, v1154, v1173];
let v1181 = v1180;
let v1182 = 0n;
let v1183 = rt_add(v1158, 1n);
let v1184 = v1183;
while (true) {
if (!((v1182<5n))) break;
let v1186 = module_fn_52(v1133, v1184, 10n);
let v1187 = v1186;
let v1188 = rt_cut(v1133, v1184, v1187);
rt_pushText(v1151, v1188);
if ((v1182<4n)) {
let v1190 = rt_index(v1181, v1182);
let v1191 = module_fn_54(v1190, 4n);
rt_pushText(v1151, v1191);
}
let v1192 = rt_add(v1187, 1n);
v1184 = v1192;
let v1193 = rt_add(v1182, 1n);
v1182 = v1193;
}
}
else {
let v1195 = rt_add(v1158, 1n);
let v1196 = module_fn_52(v1133, v1195, 10n);
let v1197 = v1196;
let v1198 = module_fn_54(v1154, 8n);
let v1199 = v1198;
let v1200 = rt_add(v1135, 1n);
let v1201 = rt_cut(v1133, v1200, v1158);
rt_pushText(v1151, v1201);
let v1202 = rt_concat(v1199, v1199);
rt_pushText(v1151, v1202);
let v1203 = rt_add(v1158, 1n);
let v1204 = rt_cut(v1133, v1203, v1197);
rt_pushText(v1151, v1204);
}
module_fn_64(p_t, p_t, v1151);
if (v1128) {
let v1206 = rt_rem(v1154, 512n);
let v1207 = rt_sub(512n, v1206);
let v1208 = rt_rem(v1207, 512n);
let v1209 = module_fn_54(0n, v1208);
rt_pushText(v1151, v1209);
}
let v1210 = rt_finish(v1151);
return v1210;
}
function module_fn_64(p_t, p_runtime, p_out) {
let v1213 = 0n;
while (true) {
let v1214 = rt_lookup(p_t, "fixups");
let v1215 = rt_number(v1214);
if (!((v1213<v1215))) break;
let v1217 = rt_digits(v1213);
let v1218 = v1217;
let v1219 = g_key("symbol64", v1218);
let v1220 = rt_lookup(p_t, v1219);
let v1221 = v1220;
let v1222 = g_key("address", v1221);
let v1223 = rt_lookup(p_t, v1222);
let v1224 = v1223;
let v1225 = rt_eq(v1224, "");
if (v1225) {
let v1226 = rt_hasKey(p_t, "freestanding");
v1225 = v1226; }
if (v1225) {
let v1228 = g_key("address", v1221);
let v1229 = rt_lookup(p_runtime, v1228);
v1224 = v1229;
if (rt_eq(v1224, "")) {
let v1231 = rt_concat("unsupported freestanding runtime operation ", v1221);
rt_fail(v1231);
}
}
if (rt_eq(v1224, "")) {
let v1233 = rt_concat("missing x64 symbol ", v1221);
rt_fail(v1233);
}
let v1234 = rt_number(v1224);
let v1235 = g_key("base64", v1218);
let v1236 = rt_lookup(p_t, v1235);
let v1237 = rt_number(v1236);
let v1238 = rt_sub(v1234, v1237);
let v1239 = v1238;
let v1240 = (v1239>2147483647n);
if (!v1240) {
let v1241 = rt_sub(0n, 2147483648n);
v1240 = (v1239<v1241); }
if (v1240) {
rt_fail("x64 displacement out of range");
}
let v1243 = g_key("chunk", v1218);
let v1244 = rt_lookup(p_t, v1243);
rt_pushText(p_out, v1244);
let v1245 = module_fn_54(v1239, 4n);
rt_pushText(p_out, v1245);
let v1246 = rt_add(v1213, 1n);
v1213 = v1246;
}
let v1247 = rt_lookup(p_t, "chunk");
rt_pushText(p_out, v1247);
}
function module_fn_65(p_message) {
if (!rt_eq(p_message, "")) {
rt_fail(p_message);
}
}
function module_fn_66(p_dir, p_file) {
let v1253 = g_cat(p_dir, "/", p_file);
return v1253;
}
function module_fn_67(p_dir) {
let v1256 = rt_dictionary();
let v1257 = v1256;
let v1258 = rt_hostEntries(v1257, p_dir);
module_fn_65(v1258);
return v1257;
}
function module_fn_68(p_path) {
let v1261 = rt_bytes(p_path);
let v1262 = v1261;
while (true) {
let v1263 = (v1262>0n);
if (v1263) {
let v1264 = rt_sub(v1262, 1n);
let v1265 = rt_byteAt(p_path, v1264);
v1263 = (v1265!=47n); }
let v1266 = v1263;
if (v1266) {
let v1267 = rt_sub(v1262, 1n);
let v1268 = rt_byteAt(p_path, v1267);
v1266 = (v1268!=92n); }
if (!(v1266)) break;
let v1270 = rt_sub(v1262, 1n);
v1262 = v1270;
}
let v1271 = rt_bytes(p_path);
let v1272 = rt_cut(p_path, v1262, v1271);
return v1272;
}
function module_fn_69(p_path) {
let v1275 = rt_bytes(p_path);
let v1276 = (v1275>=5n);
if (v1276) {
let v1277 = rt_bytes(p_path);
let v1278 = rt_sub(v1277, 5n);
let v1279 = rt_bytes(p_path);
let v1280 = rt_cut(p_path, v1278, v1279);
v1276 = rt_eq(v1280, ".gran"); }
let v1281 = v1276;
if (v1281) {
let v1282 = rt_hostKind(p_path);
v1281 = rt_eq(v1282, "file"); }
return v1281;
}
function module_fn_70(p_name) {
let v1285 = rt_byteAt(p_name, 0n);
let v1286 = g_letter(v1285);
if ((!v1286)) {
return false;
}
let v1288 = 1n;
while (true) {
let v1289 = rt_bytes(p_name);
if (!((v1288<v1289))) break;
let v1291 = rt_byteAt(p_name, v1288);
let v1292 = g_letter(v1291);
let v1293 = (!v1292);
if (v1293) {
let v1294 = rt_byteAt(p_name, v1288);
let v1295 = g_digit(v1294);
v1293 = (!v1295); }
if (v1293) {
return false;
}
let v1297 = rt_add(v1288, 1n);
v1288 = v1297;
}
return true;
}
function module_fn_71(p_path) {
let v1300 = rt_hostKind(p_path);
if (rt_eq(v1300, "")) {
let v1302 = rt_hostMkdir(p_path);
module_fn_65(v1302);
}
let v1303 = rt_hostKind(p_path);
if (!rt_eq(v1303, "dir")) {
let v1305 = rt_concat("expected real directory ", p_path);
rt_fail(v1305);
}
}
function module_fn_72(p_dir) {
let v1308 = 0n;
while (true) {
let v1309 = rt_bytes(p_dir);
if (!((v1308<v1309))) break;
let v1311 = rt_byteAt(p_dir, v1308);
let v1312 = v1311;
let v1313 = (v1308>0n);
if (v1313) {
let v1314 = (v1312==47n);
if (!v1314) {
let v1315 = (v1312==92n);
if (v1315) {
let v1316 = rt_machineTarget();
v1315 = rt_eq(v1316, "--windows-x64"); }
v1314 = v1315; }
v1313 = v1314; }
let v1317 = v1313;
if (v1317) {
let v1318 = rt_sub(v1308, 1n);
let v1319 = rt_byteAt(p_dir, v1318);
v1317 = (v1319!=58n); }
if (v1317) {
let v1321 = rt_cut(p_dir, 0n, v1308);
let v1322 = v1321;
let v1323 = rt_hostKind(v1322);
if (rt_eq(v1323, "")) {
module_fn_71(v1322);
}
}
let v1325 = rt_add(v1308, 1n);
v1308 = v1325;
}
module_fn_71(p_dir);
let v1326 = module_fn_67(p_dir);
let v1327 = rt_lookup(v1326, "length");
if (!rt_eq(v1327, "0")) {
rt_fail("init needs an empty directory");
}
let v1329 = rt_hostReal(p_dir);
let v1330 = module_fn_68(v1329);
let v1331 = v1330;
let v1332 = "pkg_";
let v1333 = 0n;
while (true) {
let v1334 = rt_bytes(v1331);
if (!((v1333<v1334))) break;
let v1336 = rt_byteAt(v1331, v1333);
let v1337 = v1336;
let v1338 = g_letter(v1337);
let v1339 = v1338;
if (!v1339) {
let v1340 = g_digit(v1337);
v1339 = v1340; }
if (v1339) {
let v1342 = rt_add(v1333, 1n);
let v1343 = rt_cut(v1331, v1333, v1342);
let v1344 = rt_concat(v1332, v1343);
v1332 = v1344;
}
else {
let v1346 = rt_concat(v1332, "_");
v1332 = v1346;
}
let v1347 = rt_add(v1333, 1n);
v1333 = v1347;
}
let v1348 = module_fn_66(p_dir, "tests");
module_fn_71(v1348);
let v1349 = module_fn_66(p_dir, "gran.json");
let v1350 = g_cat("{\n  \"name\": \"", v1332, "\",\n  \"dependencies\": {}\n}\n");
rt_saveText(v1349, v1350);
let v1351 = module_fn_66(p_dir, "main.gran");
rt_saveText(v1351, "mod math;\nfn main() { print(math::double(21)); }\n");
let v1352 = module_fn_66(p_dir, "math.gran");
rt_saveText(v1352, "fn double(n: Int) -> Int { return n*2; }\n");
let v1353 = module_fn_66(p_dir, "tests/math.gran");
rt_saveText(v1353, "mod math;\nfn main() { if math::double(21) != 42 { fail(\"double\"); } }\n");
}
function module_fn_73(p_doc, p_id, p_name) {
let v1356 = module_fn_213(p_doc, p_id, p_name);
let v1357 = v1356;
let v1358 = module_fn_208(p_doc, v1357);
if (!rt_eq(v1358, "string")) {
let v1360 = rt_concat("expected string field ", p_name);
rt_fail(v1360);
}
let v1361 = module_fn_209(p_doc, v1357);
return v1361;
}
function module_fn_74(p_version, p_url, p_hash) {
let v1364 = module_fn_246(p_version, ".");
let v1365 = v1364;
let v1366 = module_fn_243(v1365);
let v1367 = (v1366!=3n);
if (!v1367) {
let v1368 = rt_bytes(p_hash);
v1367 = (v1368!=64n); }
if (v1367) {
return false;
}
let v1370 = 0n;
while (true) {
if (!((v1370<3n))) break;
let v1372 = module_fn_245(v1365, v1370);
let v1373 = v1372;
let v1374 = rt_eq(v1373, "");
if (!v1374) {
let v1375 = rt_bytes(v1373);
let v1376 = (v1375>1n);
if (v1376) {
let v1377 = rt_byteAt(v1373, 0n);
v1376 = (v1377==48n); }
v1374 = v1376; }
if (v1374) {
return false;
}
let v1379 = 0n;
while (true) {
let v1380 = rt_bytes(v1373);
if (!((v1379<v1380))) break;
let v1382 = rt_byteAt(v1373, v1379);
let v1383 = g_digit(v1382);
if ((!v1383)) {
return false;
}
let v1385 = rt_add(v1379, 1n);
v1379 = v1385;
}
let v1386 = rt_add(v1370, 1n);
v1370 = v1386;
}
v1370 = 0n;
while (true) {
if (!((v1370<64n))) break;
let v1388 = rt_byteAt(p_hash, v1370);
let v1389 = v1388;
let v1390 = g_digit(v1389);
let v1391 = (!v1390);
if (v1391) {
let v1392 = (v1389<97n);
if (!v1392) {
v1392 = (v1389>102n); }
v1391 = v1392; }
if (v1391) {
return false;
}
let v1394 = rt_add(v1370, 1n);
v1370 = v1394;
}
let v1395 = module_fn_239(p_url, 0n, "https://");
let v1396 = (!v1395);
if (!v1396) {
let v1397 = rt_bytes(p_url);
v1396 = (v1397<=8n); }
let v1398 = v1396;
if (!v1398) {
let v1399 = rt_byteAt(p_url, 8n);
v1398 = (v1399==47n); }
if (v1398) {
return false;
}
v1370 = 8n;
while (true) {
let v1401 = rt_bytes(p_url);
if (!((v1370<v1401))) break;
let v1403 = rt_byteAt(p_url, v1370);
let v1404 = v1403;
let v1405 = (v1404<=32n);
if (!v1405) {
v1405 = (v1404==127n); }
let v1406 = v1405;
if (!v1406) {
v1406 = (v1404==92n); }
let v1407 = v1406;
if (!v1407) {
v1407 = (v1404==34n); }
let v1408 = v1407;
if (!v1408) {
v1408 = (v1404==35n); }
let v1409 = v1408;
if (!v1409) {
v1409 = (v1404==63n); }
let v1410 = v1409;
if (!v1410) {
v1410 = (v1404==64n); }
if (v1410) {
return false;
}
let v1412 = rt_add(v1370, 1n);
v1370 = v1412;
}
return true;
}
function module_fn_75(p_g, p_name, p_identity, p_hash) {
let v1415 = rt_lookup(p_g, "length");
let v1416 = v1415;
rt_put(p_g, v1416, p_name);
let v1417 = rt_number(v1416);
let v1418 = rt_add(v1417, 1n);
let v1419 = rt_digits(v1418);
rt_put(p_g, "length", v1419);
let v1420 = g_key("id", p_name);
rt_put(p_g, v1420, p_identity);
let v1421 = g_key("hash", p_name);
rt_put(p_g, v1421, p_hash);
}
function module_fn_76(p_g, p_doc, p_id, p_name) {
let v1424 = module_fn_208(p_doc, p_id);
let v1425 = !rt_eq(v1424, "object");
if (!v1425) {
let v1426 = module_fn_210(p_doc, p_id);
v1425 = (v1426!=3n); }
if (v1425) {
let v1428 = rt_concat("expected pinned dependency ", p_name);
rt_fail(v1428);
}
let v1429 = module_fn_73(p_doc, p_id, "version");
let v1430 = v1429;
let v1431 = module_fn_73(p_doc, p_id, "url");
let v1432 = v1431;
let v1433 = module_fn_73(p_doc, p_id, "sha256");
let v1434 = v1433;
let v1435 = module_fn_74(v1430, v1432, v1434);
if ((!v1435)) {
let v1437 = rt_concat("expected exact version, HTTPS URL and lowercase sha256 for ", p_name);
rt_fail(v1437);
}
let v1438 = g_cat(v1432, " ", v1430);
let v1439 = g_cat(v1438, " ", v1434);
let v1440 = v1439;
let v1441 = g_key("id", p_name);
let v1442 = rt_hasKey(p_g, v1441);
if (v1442) {
let v1444 = g_key("id", p_name);
let v1445 = rt_lookup(p_g, v1444);
if (!rt_eq(v1445, v1440)) {
let v1447 = rt_concat("conflicting package ", p_name);
rt_fail(v1447);
}
return;
}
module_fn_75(p_g, p_name, v1440, v1434);
let v1448 = g_key("url", p_name);
rt_put(p_g, v1448, v1432);
}
function module_fn_77(p_g, p_root, p_name, p_fetch) {
let v1451 = g_key("hash", p_name);
let v1452 = rt_lookup(p_g, v1451);
let v1453 = v1452;
let v1454 = module_fn_66(p_root, ".gran");
let v1455 = v1454;
let v1456 = module_fn_66(v1455, "packages");
let v1457 = v1456;
let v1458 = p_fetch;
if (v1458) {
let v1459 = rt_hostKind(v1455);
v1458 = rt_eq(v1459, ""); }
if (v1458) {
module_fn_71(v1455);
}
let v1461 = rt_hostKind(v1455);
if (rt_eq(v1461, "")) {
let v1463 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1463);
}
let v1464 = rt_hostKind(v1455);
if (!rt_eq(v1464, "dir")) {
rt_fail("invalid package cache directory");
}
let v1466 = p_fetch;
if (v1466) {
let v1467 = rt_hostKind(v1457);
v1466 = rt_eq(v1467, ""); }
if (v1466) {
module_fn_71(v1457);
}
let v1469 = rt_hostKind(v1457);
if (rt_eq(v1469, "")) {
let v1471 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1471);
}
let v1472 = rt_hostKind(v1457);
if (!rt_eq(v1472, "dir")) {
rt_fail("invalid package cache directory");
}
let v1474 = rt_concat(v1453, ".gran");
let v1475 = module_fn_66(v1457, v1474);
let v1476 = v1475;
let v1477 = rt_hostKind(v1476);
let v1478 = v1477;
let v1479 = "";
if (rt_eq(v1478, "file")) {
let v1481 = rt_hostReadSmall(v1476);
v1479 = v1481;
}
else {
if (!rt_eq(v1478, "")) {
rt_fail("invalid package cache entry");
}
else {
if ((!p_fetch)) {
let v1484 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1484);
}
else {
let v1485 = rt_lookup(p_g, "mirror");
if (!rt_eq(v1485, "")) {
let v1487 = rt_lookup(p_g, "mirror");
let v1488 = rt_concat(v1453, ".gran");
let v1489 = module_fn_66(v1487, v1488);
let v1490 = v1489;
let v1491 = rt_hostKind(v1490);
if (!rt_eq(v1491, "file")) {
let v1493 = rt_concat("missing or invalid offline package ", p_name);
rt_fail(v1493);
}
let v1494 = rt_hostReadSmall(v1490);
v1479 = v1494;
}
else {
let v1496 = g_key("url", p_name);
let v1497 = rt_lookup(p_g, v1496);
let v1498 = rt_hostFetch(v1497);
let v1499 = v1498;
let v1500 = rt_lookup(v1499, "error");
module_fn_65(v1500);
let v1501 = rt_lookup(v1499, "status");
if (!rt_eq(v1501, "200")) {
let v1503 = rt_lookup(v1499, "status");
let v1504 = rt_concat(" HTTP ", v1503);
let v1505 = g_cat("cannot fetch ", p_name, v1504);
rt_fail(v1505);
}
let v1506 = rt_lookup(v1499, "body");
v1479 = v1506;
}
}
}
}
let v1507 = rt_bytes(v1479);
let v1508 = (v1507==0n);
if (!v1508) {
let v1509 = rt_bytes(v1479);
v1508 = (v1509>1048576n); }
if (v1508) {
let v1511 = rt_concat("empty or oversized package ", p_name);
rt_fail(v1511);
}
let v1512 = rt_hostSha256(v1479);
if (!rt_eq(v1512, v1453)) {
let v1514 = rt_concat("checksum mismatch for ", p_name);
rt_fail(v1514);
}
if (rt_eq(v1478, "")) {
let v1516 = rt_hostReplace(v1476, v1479);
module_fn_65(v1516);
}
if (p_fetch) {
let v1518 = rt_concat(" ", v1453);
let v1519 = g_cat("verified ", p_name, v1518);
rt_printStr(v1519);
}
let v1520 = g_key("source", p_name);
rt_put(p_g, v1520, v1479);
let v1521 = g_key("file", p_name);
rt_put(p_g, v1521, v1476);
}
function module_fn_78(p_g, p_dir, p_expected, p_depth) {
if ((p_depth>64n)) {
rt_fail("dependency graph too deep");
}
let v1525 = rt_hostReal(p_dir);
let v1526 = v1525;
let v1527 = g_key("id", p_expected);
let v1528 = rt_hasKey(p_g, v1527);
if (v1528) {
let v1530 = g_key("active", p_expected);
let v1531 = rt_lookup(p_g, v1530);
if (rt_eq(v1531, "yes")) {
let v1533 = rt_concat("dependency cycle at ", v1526);
rt_fail(v1533);
}
let v1534 = g_key("id", p_expected);
let v1535 = rt_lookup(p_g, v1534);
if (!rt_eq(v1535, v1526)) {
let v1537 = rt_concat("conflicting package ", p_expected);
rt_fail(v1537);
}
return;
}
let v1538 = module_fn_66(v1526, "gran.json");
let v1539 = v1538;
let v1540 = rt_hostReadSmall(v1539);
let v1541 = v1540;
let v1542 = rt_dictionary();
let v1543 = v1542;
let v1544 = module_fn_221(v1541);
let v1545 = v1544;
if (v1545.ok) {
v1543 = v1545.val;
}
else {
let v1550 = g_cat(v1539, ": ", v1545.err);
rt_fail(v1550);
}
let v1551 = module_fn_73(v1543, 0n, "name");
let v1552 = v1551;
let v1553 = module_fn_70(v1552);
let v1554 = (!v1553);
if (!v1554) {
let v1555 = !rt_eq(p_expected, "");
if (v1555) {
v1555 = !rt_eq(p_expected, v1552); }
v1554 = v1555; }
if (v1554) {
let v1557 = rt_concat("invalid or mismatched package name in ", v1539);
rt_fail(v1557);
}
let v1558 = rt_dictionary();
let v1559 = v1558;
rt_pushText(v1559, v1541);
if (!rt_eq(p_expected, "")) {
let v1561 = module_fn_67(v1526);
let v1562 = v1561;
let v1563 = 0n;
while (true) {
let v1564 = rt_lookup(v1562, "length");
let v1565 = rt_number(v1564);
if (!((v1563<v1565))) break;
let v1567 = rt_digits(v1563);
let v1568 = rt_lookup(v1562, v1567);
let v1569 = v1568;
let v1570 = module_fn_69(v1569);
if (v1570) {
let v1572 = rt_readText(v1569);
let v1573 = v1572;
let v1574 = module_fn_68(v1569);
let v1575 = module_fn_222(v1574);
let v1576 = g_cat("[", v1575, ",");
rt_pushText(v1559, v1576);
let v1577 = rt_bytes(v1573);
let v1578 = rt_digits(v1577);
let v1579 = g_cat(v1578, "]", v1573);
rt_pushText(v1559, v1579);
let v1580 = module_fn_68(v1569);
if (rt_eq(v1580, "lib.gran")) {
let v1582 = g_key("source", v1552);
rt_put(p_g, v1582, v1573);
let v1583 = g_key("file", v1552);
rt_put(p_g, v1583, v1569);
}
}
let v1584 = rt_add(v1563, 1n);
v1563 = v1584;
}
let v1585 = g_key("source", v1552);
let v1586 = rt_hasKey(p_g, v1585);
if ((!v1586)) {
let v1588 = rt_concat("missing lib.gran in ", v1526);
rt_fail(v1588);
}
}
else {
let v1589 = module_fn_66(v1526, "main.gran");
let v1590 = module_fn_69(v1589);
if ((!v1590)) {
let v1592 = rt_concat("missing main.gran in ", v1526);
rt_fail(v1592);
}
}
let v1593 = rt_finish(v1559);
let v1594 = rt_hostSha256(v1593);
module_fn_75(p_g, v1552, v1526, v1594);
let v1595 = g_key("active", v1552);
rt_put(p_g, v1595, "yes");
let v1596 = module_fn_213(v1543, 0n, "dependencies");
let v1597 = v1596;
if ((v1597>=0n)) {
let v1599 = module_fn_208(v1543, v1597);
if (!rt_eq(v1599, "object")) {
let v1601 = rt_concat("expected dependency map in ", v1539);
rt_fail(v1601);
}
let v1602 = module_fn_210(v1543, v1597);
let v1603 = module_fn_223(v1543, v1597, 0n, v1602);
let v1604 = v1603;
let v1605 = 0n;
while (true) {
let v1606 = rt_len(v1604);
if (!((v1605<v1606))) break;
let v1608 = rt_index(v1604, v1605);
let v1609 = module_fn_212(v1543, v1597, v1608);
let v1610 = v1609;
let v1611 = module_fn_70(v1610);
let v1612 = (!v1611);
if (!v1612) {
v1612 = rt_eq(v1610, "main"); }
if (v1612) {
let v1614 = rt_concat("invalid library name ", v1610);
rt_fail(v1614);
}
let v1615 = rt_index(v1604, v1605);
let v1616 = module_fn_211(v1543, v1597, v1615);
let v1617 = v1616;
let v1618 = module_fn_208(v1543, v1617);
if (rt_eq(v1618, "string")) {
let v1620 = module_fn_209(v1543, v1617);
let v1621 = v1620;
let v1622 = rt_eq(v1621, "");
if (!v1622) {
let v1623 = rt_byteAt(v1621, 0n);
v1622 = (v1623==47n); }
let v1624 = v1622;
if (!v1624) {
let v1625 = rt_byteAt(v1621, 0n);
v1624 = (v1625==92n); }
let v1626 = v1624;
if (!v1626) {
let v1627 = module_fn_240(v1621, ":");
v1626 = (v1627>=0n); }
if (v1626) {
let v1629 = rt_concat("expected relative directory for ", v1610);
rt_fail(v1629);
}
let v1630 = module_fn_66(v1526, v1621);
let v1631 = rt_add(p_depth, 1n);
module_fn_78(p_g, v1630, v1610, v1631);
}
else {
module_fn_76(p_g, v1543, v1617, v1610);
}
let v1633 = rt_add(v1605, 1n);
v1605 = v1633;
}
}
let v1634 = g_key("active", v1552);
rt_put(p_g, v1634, "no");
}
function module_fn_79(p_root, p_command) {
let v1637 = module_fn_80(p_root, p_command, "");
return v1637;
}
function module_fn_80(p_root, p_command, p_mirror) {
let v1640 = rt_dictionary();
let v1641 = v1640;
rt_put(v1641, "mirror", p_mirror);
rt_put(v1641, "length", "0");
module_fn_78(v1641, p_root, "", 0n);
let v1642 = rt_dictionary();
let v1643 = v1642;
rt_pushText(v1643, "{\n  \"format\": 1,\n  \"packages\": {\n");
let v1644 = 0n;
while (true) {
let v1645 = rt_lookup(v1641, "length");
let v1646 = rt_number(v1645);
if (!((v1644<v1646))) break;
let v1648 = rt_digits(v1644);
let v1649 = rt_lookup(v1641, v1648);
let v1650 = v1649;
if ((v1644>0n)) {
rt_pushText(v1643, ",\n");
let v1652 = rt_concat(v1650, ".gran");
let v1653 = module_fn_66(p_root, v1652);
let v1654 = rt_hostKind(v1653);
if (!rt_eq(v1654, "")) {
let v1656 = rt_concat("module conflicts with package ", v1650);
rt_fail(v1656);
}
}
let v1657 = g_key("url", v1650);
let v1658 = rt_hasKey(v1641, v1657);
if (v1658) {
module_fn_77(v1641, p_root, v1650, rt_eq(p_command, "fetch"));
}
let v1660 = g_cat("    \"", v1650, "\": \"");
rt_pushText(v1643, v1660);
let v1661 = g_key("hash", v1650);
let v1662 = rt_lookup(v1641, v1661);
let v1663 = rt_concat(v1662, "\"");
rt_pushText(v1643, v1663);
let v1664 = rt_add(v1644, 1n);
v1644 = v1664;
}
rt_pushText(v1643, "\n  }\n}\n");
let v1665 = rt_finish(v1643);
let v1666 = v1665;
let v1667 = module_fn_66(p_root, "gran.lock");
let v1668 = v1667;
let v1669 = rt_eq(p_command, "lock");
if (!v1669) {
v1669 = rt_eq(p_command, "init"); }
if (v1669) {
let v1671 = rt_hostKind(v1668);
let v1672 = !rt_eq(v1671, "");
if (v1672) {
let v1673 = rt_hostKind(v1668);
v1672 = !rt_eq(v1673, "file"); }
if (v1672) {
rt_fail("invalid gran.lock");
}
let v1675 = rt_hostReplace(v1668, v1666);
module_fn_65(v1675);
}
else {
let v1676 = !rt_eq(p_command, "fetch");
if (v1676) {
let v1677 = rt_hostKind(v1668);
let v1678 = !rt_eq(v1677, "file");
if (!v1678) {
let v1679 = rt_hostReadSmall(v1668);
v1678 = !rt_eq(v1679, v1666); }
v1676 = v1678; }
if (v1676) {
rt_fail("missing or stale gran.lock, inspect dependencies and run gran lock");
}
}
return v1641;
}
function module_fn_81(p_t, p_graph) {
let v1683 = rt_dictionary();
let v1684 = v1683;
let v1685 = 1n;
while (true) {
let v1686 = rt_lookup(p_graph, "length");
let v1687 = rt_number(v1686);
if (!((v1685<v1687))) break;
let v1689 = rt_digits(v1685);
let v1690 = rt_lookup(p_graph, v1689);
let v1691 = v1690;
let v1692 = g_key("dependency", v1691);
let v1693 = g_key("source", v1691);
let v1694 = rt_lookup(p_graph, v1693);
rt_put(p_t, v1692, v1694);
let v1695 = g_key("dependencyFile", v1691);
let v1696 = g_key("file", v1691);
let v1697 = rt_lookup(p_graph, v1696);
rt_put(p_t, v1695, v1697);
let v1698 = g_cat("\nmod ", v1691, ";\n");
rt_pushText(v1684, v1698);
let v1699 = rt_add(v1685, 1n);
v1685 = v1699;
}
let v1700 = rt_finish(v1684);
return v1700;
}
function module_fn_82(p_n) {
let v1703 = module_fn_54(p_n, 4n);
return v1703;
}
function module_fn_83(p_t) {
let v1706 = rt_lookup(p_t, "pc64");
let v1707 = rt_number(v1706);
return v1707;
}
function module_fn_84(p_t, p_name, p_code) {
let v1710 = rt_concat("gran_", p_name);
module_fn_59(p_t, v1710);
module_fn_57(p_t, p_code);
}
function module_fn_85(p_t, p_name, p_count, p_code) {
let v1713 = "";
let v1714 = 0n;
while (true) {
if (!((v1714<p_count))) break;
let v1716 = rt_concat(v1713, "Int:");
v1713 = v1716;
let v1717 = rt_add(v1714, 1n);
v1714 = v1717;
}
if (rt_eq(p_name, "ptr")) {
v1713 = "Str:";
}
g_registerFn(p_t, p_name, "Int", v1713);
let v1719 = rt_concat("g_", p_name);
module_fn_59(p_t, v1719);
module_fn_57(p_t, p_code);
}
function module_fn_86(p_t, p_name, p_op, p_jump) {
module_fn_84(p_t, p_name, p_op);
let v1722 = "g_overflow";
let v1723 = rt_byteAt(p_name, 0n);
let v1724 = (v1723==85n);
if (!v1724) {
let v1725 = rt_byteAt(p_name, 0n);
v1724 = (v1725==66n); }
if (v1724) {
v1722 = "g_unsignedOverflow";
}
module_fn_60(p_t, p_jump, v1722, true);
module_fn_57(p_t, "c3");
}
function module_fn_87(p_t, p_name, p_signed, p_remainder) {
module_fn_84(p_t, p_name, "4885f6");
module_fn_60(p_t, "0f84", "g_zeroDivisor", true);
if (p_signed) {
module_fn_57(p_t, "4883feff750c4889f848f7d8");
module_fn_60(p_t, "0f80", "g_overflow", true);
module_fn_57(p_t, "4889f8489948f7fe");
}
else {
module_fn_57(p_t, "4889f831d248f7f6");
}
if (p_remainder) {
module_fn_57(p_t, "4889d0");
}
module_fn_57(p_t, "c3");
}
function module_fn_88(p_t) {
module_fn_85(p_t, "ptr", 1n, "4889f8c3");
module_fn_85(p_t, "state", 0n, "4c89f8c3");
module_fn_85(p_t, "load", 1n, "488b07c3");
module_fn_85(p_t, "asciiMask", 1n, "f30f6f07660fefc9660f64c1660fd7c0c3");
module_fn_85(p_t, "octet", 1n, "0fb607c3");
module_fn_85(p_t, "store", 2n, "488937c3");
module_fn_85(p_t, "storeByte", 2n, "408837c3");
module_fn_85(p_t, "clear", 2n, "4889f131c0f3aac3");
module_fn_85(p_t, "copy", 3n, "4889d1f3a4c3");
module_fn_85(p_t, "unsignedDiv", 2n, "4889f831d248f7f6c3");
module_fn_85(p_t, "unsignedMod", 2n, "4889f831d248f7f64889d0c3");
module_fn_85(p_t, "xorByte", 2n, "4889f84831f0c3");
module_fn_85(p_t, "hashStep", 2n, "6bc72101f0c3");
let v1734 = "66480f6ec766480f6ece";
let v1735 = "66480f7ec0c3";
module_fn_85(p_t, "flip", 1n, "4889f8480fbaf83fc3");
let v1736 = g_cat("66480f6ec7", "f20f5ac0f30f5ac0", v1735);
module_fn_85(p_t, "narrow", 1n, v1736);
let v1737 = g_cat(v1734, "f20f58c1", v1735);
module_fn_85(p_t, "fpPlus", 2n, v1737);
let v1738 = g_cat(v1734, "f20f5cc1", v1735);
module_fn_85(p_t, "fpMinus", 2n, v1738);
let v1739 = g_cat(v1734, "f20f59c1", v1735);
module_fn_85(p_t, "fpTimes", 2n, v1739);
let v1740 = g_cat(v1734, "f20f5ec1", v1735);
module_fn_85(p_t, "fpDivide", 2n, v1740);
let v1741 = rt_concat(v1734, "660f2ec10f94c00f9bc120c80fb6c0c3");
module_fn_85(p_t, "fpEqual", 2n, v1741);
let v1742 = rt_concat(v1734, "660f2ec10f97c00fb6c0c3");
module_fn_85(p_t, "fpAbove", 2n, v1742);
let v1743 = rt_concat("f2480f2ac7", v1735);
module_fn_84(p_t, "asFloat", v1743);
module_fn_84(p_t, "fneg", "4889f8480fbaf83fc3");
module_fn_85(p_t, "step", 2n, "4889f84889f7ffe0");
module_fn_85(p_t, "applyFn", 2n, "4889f84889f7488b7010ff6008");
module_fn_84(p_t, "apply", "4889f84889f7488b7010ff6008");
module_fn_84(p_t, "not", "4889f883f001c3");
module_fn_84(p_t, "magnitude", "4889f848f7d8480f48c7c3");
module_fn_59(p_t, "trapOverflow");
module_fn_60(p_t, "e8", "g_overflow", true);
module_fn_57(p_t, "0f0b");
module_fn_86(p_t, "add", "4889f84801f0", "0f80");
module_fn_86(p_t, "sub", "4889f84829f0", "0f80");
module_fn_86(p_t, "neg", "4889f848f7d8", "0f80");
module_fn_86(p_t, "mul", "4889f8480fafc6", "0f80");
module_fn_86(p_t, "UInt_add", "4889f84801f0", "0f82");
module_fn_86(p_t, "UInt_sub", "4889f84829f0", "0f82");
module_fn_86(p_t, "UInt_mul", "4889f848f7e6", "0f82");
module_fn_86(p_t, "Byte_add", "4889f84801f0483dff000000", "0f87");
module_fn_86(p_t, "Byte_sub", "4889f84829f0", "0f82");
module_fn_86(p_t, "Byte_mul", "4889f8480fafc6483dff000000", "0f87");
module_fn_87(p_t, "div", true, false);
module_fn_87(p_t, "rem", true, true);
module_fn_87(p_t, "UInt_div", false, false);
module_fn_87(p_t, "UInt_rem", false, true);
module_fn_87(p_t, "Byte_div", false, false);
module_fn_87(p_t, "Byte_rem", false, true);
}
function module_fn_89(p_t, p_name, p_count, p_number) {
let v1746 = module_fn_82(p_number);
let v1747 = g_cat("4989cab8", v1746, "0f05c3");
module_fn_85(p_t, p_name, p_count, v1747);
}
function module_fn_90(p_t) {
module_fn_89(p_t, "sysMap", 6n, 9n);
module_fn_89(p_t, "sysAdvise", 3n, 28n);
module_fn_89(p_t, "sysUnmap", 2n, 11n);
module_fn_89(p_t, "sysExit", 1n, 60n);
module_fn_89(p_t, "sysRead", 3n, 0n);
module_fn_89(p_t, "sysWrite", 3n, 1n);
module_fn_89(p_t, "sysOpen", 3n, 2n);
module_fn_89(p_t, "sysClose", 1n, 3n);
module_fn_89(p_t, "sysReadlink", 3n, 89n);
module_fn_89(p_t, "sysUnlink", 1n, 87n);
module_fn_89(p_t, "sysLstat", 2n, 6n);
module_fn_89(p_t, "sysFstat", 2n, 5n);
module_fn_89(p_t, "sysMkdir", 2n, 83n);
module_fn_89(p_t, "sysChdir", 1n, 80n);
module_fn_89(p_t, "sysRename", 2n, 82n);
module_fn_89(p_t, "sysPid", 0n, 39n);
module_fn_89(p_t, "sysEntries", 3n, 217n);
module_fn_89(p_t, "sysSocket", 3n, 41n);
module_fn_89(p_t, "sysBind", 3n, 49n);
module_fn_89(p_t, "sysAccept", 3n, 43n);
module_fn_89(p_t, "sysAccept4", 4n, 288n);
module_fn_89(p_t, "sysTime", 2n, 228n);
module_fn_89(p_t, "sysSleep", 2n, 35n);
module_fn_89(p_t, "sysAlarm", 1n, 37n);
module_fn_89(p_t, "sysRmdir", 1n, 84n);
module_fn_89(p_t, "sysFork", 0n, 57n);
module_fn_89(p_t, "sysExec", 3n, 59n);
module_fn_89(p_t, "sysWait", 4n, 61n);
let v1750 = rt_hasKey(p_t, "remote");
if (v1750) {
module_fn_89(p_t, "sysPipe", 2n, 293n);
module_fn_89(p_t, "sysDup", 2n, 33n);
module_fn_89(p_t, "sysKill", 2n, 62n);
}
}
function module_fn_91(p_t, p_name, p_count) {
let v1754 = rt_lookup(p_t, "imports");
let v1755 = v1754;
let v1756 = g_key("win", v1755);
rt_put(p_t, v1756, p_name);
let v1757 = rt_number(v1755);
let v1758 = rt_add(v1757, 1n);
let v1759 = rt_digits(v1758);
rt_put(p_t, "imports", v1759);
let v1760 = "4889442430";
let v1761 = g_cat("4883ec484c894424204c894c242831c0", v1760, "48894424384989c94989d04889f24889f9");
module_fn_85(p_t, p_name, p_count, v1761);
let v1762 = rt_concat("iat", v1755);
module_fn_60(p_t, "ff15", v1762, true);
module_fn_57(p_t, "4883c448c3");
}
function module_fn_92(p_t, p_name) {
let v1765 = rt_lookup(p_t, "imports");
let v1766 = v1765;
let v1767 = g_key("dll", v1766);
rt_put(p_t, v1767, p_name);
let v1768 = rt_lookup(p_t, "libraries");
let v1769 = rt_number(v1768);
let v1770 = rt_add(v1769, 1n);
let v1771 = rt_digits(v1770);
rt_put(p_t, "libraries", v1771);
}
function module_fn_93(p_t) {
rt_put(p_t, "imports", "0");
rt_put(p_t, "libraries", "0");
module_fn_92(p_t, "KERNEL32.dll");
module_fn_91(p_t, "VirtualAlloc", 4n);
module_fn_91(p_t, "ExitProcess", 1n);
module_fn_91(p_t, "ExitThread", 1n);
module_fn_91(p_t, "CreateThread", 6n);
module_fn_91(p_t, "GetExitCodeThread", 2n);
module_fn_85(p_t, "threadEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_60(p_t, "e8", "g_mapRange", true);
module_fn_57(p_t, "415f5e5fc3");
module_fn_91(p_t, "GetStdHandle", 1n);
module_fn_91(p_t, "WriteFile", 5n);
module_fn_91(p_t, "ReadFile", 5n);
module_fn_91(p_t, "GetFileSizeEx", 2n);
module_fn_91(p_t, "GetCommandLineW", 0n);
module_fn_91(p_t, "GetModuleFileNameW", 3n);
module_fn_91(p_t, "MultiByteToWideChar", 6n);
module_fn_91(p_t, "WideCharToMultiByte", 6n);
module_fn_91(p_t, "CreateFileW", 6n);
module_fn_91(p_t, "CloseHandle", 1n);
module_fn_91(p_t, "DeleteFileW", 1n);
module_fn_91(p_t, "GetFileAttributesW", 1n);
module_fn_91(p_t, "CreateDirectoryW", 2n);
module_fn_91(p_t, "SetCurrentDirectoryW", 1n);
module_fn_91(p_t, "GetFullPathNameW", 4n);
module_fn_91(p_t, "MoveFileExW", 3n);
module_fn_91(p_t, "GetCurrentProcessId", 0n);
module_fn_91(p_t, "FindFirstFileW", 2n);
module_fn_91(p_t, "FindNextFileW", 2n);
module_fn_91(p_t, "FindClose", 1n);
module_fn_91(p_t, "GetLastError", 0n);
module_fn_91(p_t, "GetTickCount64", 0n);
module_fn_91(p_t, "Sleep", 1n);
module_fn_91(p_t, "GetTempPathW", 2n);
module_fn_91(p_t, "RemoveDirectoryW", 1n);
module_fn_91(p_t, "WaitForSingleObject", 2n);
module_fn_91(p_t, "GetExitCodeProcess", 2n);
module_fn_91(p_t, "TerminateProcess", 2n);
let v1774 = rt_lookup(p_t, "imports");
let v1775 = v1774;
let v1776 = g_key("win", v1775);
rt_put(p_t, v1776, "CreateProcessW");
let v1777 = rt_number(v1775);
let v1778 = rt_add(v1777, 1n);
let v1779 = rt_digits(v1778);
rt_put(p_t, "imports", v1779);
module_fn_85(p_t, "startProcess", 3n, "4883ec58488974244048895424484889f931d24531c04531c948c744242001000000488954242848895424304889542438");
let v1780 = rt_concat("iat", v1775);
module_fn_60(p_t, "ff15", v1780, true);
module_fn_57(p_t, "4883c458c3");
module_fn_91(p_t, "VirtualFree", 3n);
let v1781 = rt_hasKey(p_t, "fetchHost");
if (v1781) {
module_fn_91(p_t, "GetSystemTimeAsFileTime", 1n);
module_fn_91(p_t, "GetEnvironmentVariableW", 3n);
module_fn_85(p_t, "requestEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_60(p_t, "e8", "g_requestWorker", true);
module_fn_57(p_t, "415f5e5fc3");
module_fn_92(p_t, "CRYPT32.dll");
module_fn_91(p_t, "CertOpenSystemStoreW", 2n);
module_fn_91(p_t, "CertEnumCertificatesInStore", 2n);
module_fn_91(p_t, "CertFreeCertificateContext", 1n);
module_fn_91(p_t, "CertCloseStore", 2n);
}
}
function module_fn_94(p_s) {
let v1785 = rt_dictionary();
let v1786 = v1785;
let v1787 = 0n;
while (true) {
let v1788 = rt_bytes(p_s);
if (!((v1787<v1788))) break;
let v1790 = rt_byteAt(p_s, v1787);
let v1791 = module_fn_53(v1790);
rt_pushText(v1786, v1791);
let v1792 = rt_add(v1787, 1n);
v1787 = v1792;
}
let v1793 = rt_finish(v1786);
return v1793;
}
function module_fn_95(p_s, p_n) {
let v1796 = rt_bytes(p_s);
let v1797 = rt_mul(p_n, 2n);
if ((v1796>v1797)) {
rt_fail("invalid freestanding image layout");
}
let v1799 = rt_bytes(p_s);
let v1800 = rt_div(v1799, 2n);
let v1801 = rt_sub(p_n, v1800);
let v1802 = module_fn_54(0n, v1801);
let v1803 = rt_concat(p_s, v1802);
return v1803;
}
function module_fn_96(p_n) {
let v1806 = rt_add(p_n, 4095n);
let v1807 = rt_div(v1806, 4096n);
let v1808 = rt_mul(v1807, 4096n);
return v1808;
}
function module_fn_97(p_n) {
let v1811 = rt_add(p_n, 511n);
let v1812 = rt_div(v1811, 512n);
let v1813 = rt_mul(v1812, 512n);
return v1813;
}
function module_fn_98(p_name, p_size, p_rva, p_file, p_flags) {
let v1816 = module_fn_94(p_name);
let v1817 = module_fn_95(v1816, 8n);
let v1818 = module_fn_82(p_size);
let v1819 = module_fn_82(p_rva);
let v1820 = g_cat(v1817, v1818, v1819);
let v1821 = v1820;
let v1822 = module_fn_97(p_size);
let v1823 = module_fn_82(v1822);
let v1824 = module_fn_82(p_file);
let v1825 = g_cat(v1821, v1823, v1824);
let v1826 = module_fn_95(v1825, 36n);
let v1827 = rt_concat(v1826, p_flags);
return v1827;
}
function module_fn_99(p_t, p_out) {
let v1830 = module_fn_83(p_t);
let v1831 = v1830;
let v1832 = module_fn_96(v1831);
let v1833 = rt_add(4096n, v1832);
let v1834 = v1833;
let v1835 = rt_lookup(p_t, "imports");
let v1836 = rt_number(v1835);
let v1837 = v1836;
let v1838 = rt_lookup(p_t, "libraries");
let v1839 = rt_number(v1838);
let v1840 = v1839;
let v1841 = rt_add(v1840, 1n);
let v1842 = rt_mul(v1841, 20n);
let v1843 = rt_add(v1842, 7n);
let v1844 = rt_div(v1843, 8n);
let v1845 = rt_mul(v1844, 8n);
let v1846 = v1845;
let v1847 = rt_add(v1834, v1846);
let v1848 = v1847;
let v1849 = rt_add(v1837, v1840);
let v1850 = rt_mul(v1849, 8n);
let v1851 = rt_add(v1848, v1850);
let v1852 = v1851;
let v1853 = rt_dictionary();
let v1854 = v1853;
let v1855 = rt_add(v1837, v1840);
let v1856 = rt_mul(v1855, 8n);
let v1857 = rt_add(v1852, v1856);
let v1858 = v1857;
let v1859 = rt_dictionary();
let v1860 = v1859;
let v1861 = rt_dictionary();
let v1862 = v1861;
let v1863 = 0n;
let v1864 = 0n;
while (true) {
if (!((v1863<v1837))) break;
let v1866 = rt_digits(v1863);
let v1867 = v1866;
let v1868 = g_key("dll", v1867);
let v1869 = rt_lookup(p_t, v1868);
let v1870 = v1869;
if (!rt_eq(v1870, "")) {
if ((v1863>0n)) {
let v1873 = module_fn_54(0n, 8n);
rt_pushText(v1860, v1873);
let v1874 = rt_add(v1864, 8n);
v1864 = v1874;
}
let v1875 = rt_add(v1848, v1864);
let v1876 = module_fn_82(v1875);
let v1877 = module_fn_95(v1876, 12n);
let v1878 = module_fn_82(v1858);
let v1879 = rt_add(v1852, v1864);
let v1880 = module_fn_82(v1879);
let v1881 = g_cat(v1877, v1878, v1880);
rt_pushText(v1862, v1881);
let v1882 = rt_bytes(v1870);
let v1883 = rt_add(v1882, 2n);
let v1884 = rt_div(v1883, 2n);
let v1885 = rt_mul(v1884, 2n);
let v1886 = v1885;
let v1887 = module_fn_94(v1870);
let v1888 = module_fn_95(v1887, v1886);
rt_pushText(v1854, v1888);
let v1889 = rt_add(v1858, v1886);
v1858 = v1889;
}
let v1890 = rt_concat("iat", v1867);
let v1891 = rt_add(v1852, v1864);
let v1892 = rt_sub(v1891, 4096n);
let v1893 = rt_digits(v1892);
module_fn_58(p_t, v1890, v1893);
let v1894 = module_fn_54(v1858, 8n);
rt_pushText(v1860, v1894);
let v1895 = g_key("win", v1867);
let v1896 = rt_lookup(p_t, v1895);
let v1897 = v1896;
let v1898 = rt_bytes(v1897);
let v1899 = rt_add(v1898, 4n);
let v1900 = rt_div(v1899, 2n);
let v1901 = rt_mul(v1900, 2n);
let v1902 = v1901;
let v1903 = module_fn_94(v1897);
let v1904 = rt_concat("0000", v1903);
let v1905 = module_fn_95(v1904, v1902);
rt_pushText(v1854, v1905);
let v1906 = rt_add(v1858, v1902);
v1858 = v1906;
let v1907 = rt_add(v1864, 8n);
v1864 = v1907;
let v1908 = rt_add(v1863, 1n);
v1863 = v1908;
}
let v1909 = module_fn_54(0n, 8n);
rt_pushText(v1860, v1909);
let v1910 = rt_sub(v1858, v1834);
let v1911 = rt_add(v1910, 3n);
let v1912 = rt_div(v1911, 4n);
let v1913 = rt_mul(v1912, 4n);
let v1914 = v1913;
let v1915 = rt_add(v1914, 12n);
let v1916 = v1915;
let v1917 = rt_finish(v1862);
let v1918 = module_fn_95(v1917, v1846);
let v1919 = v1918;
let v1920 = rt_finish(v1860);
let v1921 = v1920;
let v1922 = rt_finish(v1854);
let v1923 = rt_concat(v1921, v1922);
let v1924 = g_cat(v1919, v1921, v1923);
let v1925 = module_fn_95(v1924, v1914);
let v1926 = v1925;
let v1927 = rt_concat(v1926, "001000000c00000000000000");
let v1928 = module_fn_97(v1916);
let v1929 = module_fn_95(v1927, v1928);
let v1930 = v1929;
let v1931 = rt_dictionary();
let v1932 = v1931;
let v1933 = module_fn_95("4d5a", 60n);
let v1934 = module_fn_82(128n);
let v1935 = module_fn_95(v1934, 68n);
let v1936 = rt_concat(v1933, v1935);
rt_pushText(v1932, v1936);
rt_pushText(v1932, "5045000064860200000000000000000000000000f0002200");
let v1937 = module_fn_97(v1831);
let v1938 = module_fn_82(v1937);
let v1939 = module_fn_97(v1916);
let v1940 = module_fn_82(v1939);
let v1941 = g_cat("0b020100", v1938, v1940);
rt_pushText(v1932, v1941);
rt_pushText(v1932, "00000000001000000010000000000040010000000010000000020000");
rt_pushText(v1932, "06000000000000000600000000000000");
let v1942 = module_fn_96(v1916);
let v1943 = rt_add(v1834, v1942);
let v1944 = module_fn_82(v1943);
rt_pushText(v1932, v1944);
rt_pushText(v1932, "000200000000000003006001");
rt_pushText(v1932, "0000000100000000000001000000000000001000000000000010000000000000");
rt_pushText(v1932, "00000000100000000000000000000000");
let v1945 = module_fn_82(v1834);
let v1946 = rt_add(v1840, 1n);
let v1947 = rt_mul(v1946, 20n);
let v1948 = module_fn_82(v1947);
let v1949 = rt_concat(v1945, v1948);
rt_pushText(v1932, v1949);
let v1950 = module_fn_54(0n, 24n);
rt_pushText(v1932, v1950);
let v1951 = rt_add(v1834, v1914);
let v1952 = module_fn_82(v1951);
let v1953 = module_fn_82(12n);
let v1954 = rt_concat(v1952, v1953);
rt_pushText(v1932, v1954);
let v1955 = module_fn_54(0n, 48n);
rt_pushText(v1932, v1955);
let v1956 = module_fn_82(v1852);
let v1957 = rt_add(v1837, v1840);
let v1958 = rt_mul(v1957, 8n);
let v1959 = module_fn_82(v1958);
let v1960 = rt_concat(v1956, v1959);
rt_pushText(v1932, v1960);
let v1961 = module_fn_54(0n, 24n);
rt_pushText(v1932, v1961);
let v1962 = module_fn_98(".text", v1831, 4096n, 512n, "20000060");
rt_pushText(v1932, v1962);
let v1963 = module_fn_97(v1831);
let v1964 = rt_add(512n, v1963);
let v1965 = module_fn_98(".idata", v1916, v1834, v1964, "400000c0");
rt_pushText(v1932, v1965);
let v1966 = rt_finish(v1932);
let v1967 = v1966;
let v1968 = rt_bytes(v1967);
if ((v1968!=944n)) {
rt_fail("incorrect PE header size");
}
let v1970 = module_fn_95(v1967, 512n);
rt_pushText(p_out, v1970);
let v1971 = module_fn_97(v1831);
let v1972 = rt_sub(v1971, v1831);
let v1973 = module_fn_54(0n, v1972);
let v1974 = rt_concat(v1973, v1930);
return v1974;
}
function module_fn_100(p_t, p_out) {
let v1977 = module_fn_83(p_t);
let v1978 = rt_add(v1977, 176n);
let v1979 = module_fn_54(v1978, 8n);
let v1980 = v1979;
rt_pushText(p_out, "7f454c4602010100000000000000000003003e0001000000");
rt_pushText(p_out, "b0000000000000004000000000000000000000000000000000000000");
rt_pushText(p_out, "4000380002000000000000000100000005000000");
let v1981 = module_fn_54(0n, 24n);
rt_pushText(p_out, v1981);
let v1982 = rt_concat(v1980, v1980);
rt_pushText(p_out, v1982);
rt_pushText(p_out, "001000000000000051e5746406000000");
let v1983 = module_fn_54(0n, 40n);
rt_pushText(p_out, v1983);
rt_pushText(p_out, "1000000000000000");
}
function module_fn_101(p_t, p_name, p_args) {
let v1986 = rt_hasKey(p_t, "imports");
if (v1986) {
module_fn_91(p_t, p_name, p_args);
return;
}
let v1988 = rt_lookup(p_t, "symbols");
let v1989 = v1988;
let v1990 = g_key("api", v1989);
rt_put(p_t, v1990, p_name);
let v1991 = rt_number(v1989);
let v1992 = rt_add(v1991, 1n);
let v1993 = rt_digits(v1992);
rt_put(p_t, "symbols", v1993);
module_fn_85(p_t, p_name, p_args, "31c0");
let v1994 = rt_concat("got", v1989);
module_fn_60(p_t, "ff25", v1994, true);
}
function module_fn_102(p_t, p_win64) {
if (p_win64) {
module_fn_92(p_t, "winsqlite3.dll");
}
else {
rt_put(p_t, "library", "libsqlite3.so.0");
rt_put(p_t, "symbols", "0");
}
module_fn_101(p_t, "sqlite3_open", 2n);
module_fn_101(p_t, "sqlite3_close", 1n);
module_fn_101(p_t, "sqlite3_busy_timeout", 2n);
module_fn_101(p_t, "sqlite3_errmsg", 1n);
module_fn_101(p_t, "sqlite3_prepare_v2", 5n);
module_fn_101(p_t, "sqlite3_bind_parameter_count", 1n);
module_fn_101(p_t, "sqlite3_bind_parameter_name", 2n);
module_fn_101(p_t, "sqlite3_bind_null", 2n);
module_fn_101(p_t, "sqlite3_bind_text", 5n);
module_fn_101(p_t, "sqlite3_bind_int64", 3n);
module_fn_101(p_t, "sqlite3_step", 1n);
module_fn_101(p_t, "sqlite3_column_count", 1n);
module_fn_101(p_t, "sqlite3_column_name", 2n);
module_fn_101(p_t, "sqlite3_column_type", 2n);
module_fn_101(p_t, "sqlite3_column_bytes", 2n);
module_fn_101(p_t, "sqlite3_column_text", 2n);
module_fn_101(p_t, "sqlite3_finalize", 1n);
module_fn_101(p_t, "sqlite3_total_changes", 1n);
}
function module_fn_103(p_n) {
let v2001 = module_fn_54(p_n, 8n);
return v2001;
}
function module_fn_104(p_kind, p_flags, p_start, p_size, p_align) {
let v2004 = module_fn_103(p_start);
let v2005 = v2004;
let v2006 = module_fn_103(p_size);
let v2007 = v2006;
let v2008 = module_fn_82(p_kind);
let v2009 = module_fn_82(p_flags);
let v2010 = g_cat(v2005, v2005, v2005);
let v2011 = g_cat(v2008, v2009, v2010);
let v2012 = module_fn_103(p_align);
let v2013 = g_cat(v2007, v2007, v2012);
let v2014 = rt_concat(v2011, v2013);
return v2014;
}
function module_fn_105(p_k, p_v) {
let v2017 = module_fn_103(p_k);
let v2018 = module_fn_103(p_v);
let v2019 = rt_concat(v2017, v2018);
return v2019;
}
function module_fn_106(p_t, p_out) {
let v2022 = rt_lookup(p_t, "symbols");
let v2023 = rt_number(v2022);
let v2024 = v2023;
let v2025 = module_fn_83(p_t);
let v2026 = rt_add(512n, v2025);
let v2027 = v2026;
let v2028 = module_fn_96(v2027);
let v2029 = v2028;
let v2030 = rt_mul(12n, 16n);
let v2031 = v2030;
let v2032 = rt_add(v2029, v2031);
let v2033 = v2032;
let v2034 = rt_mul(v2024, 8n);
let v2035 = rt_add(v2033, v2034);
let v2036 = v2035;
let v2037 = rt_mul(v2024, 24n);
let v2038 = rt_add(v2036, v2037);
let v2039 = v2038;
let v2040 = rt_add(v2024, 1n);
let v2041 = rt_mul(v2040, 24n);
let v2042 = rt_add(v2039, v2041);
let v2043 = v2042;
let v2044 = rt_add(v2024, 4n);
let v2045 = rt_mul(v2044, 4n);
let v2046 = rt_add(v2043, v2045);
let v2047 = v2046;
let v2048 = rt_dictionary();
let v2049 = v2048;
let v2050 = rt_dictionary();
let v2051 = v2050;
let v2052 = rt_dictionary();
let v2053 = v2052;
let v2054 = rt_dictionary();
let v2055 = v2054;
let v2056 = module_fn_82(1n);
let v2057 = rt_add(v2024, 1n);
let v2058 = module_fn_82(v2057);
let v2059 = module_fn_82(1n);
let v2060 = g_cat(v2056, v2058, v2059);
rt_pushText(v2055, v2060);
let v2061 = module_fn_82(0n);
rt_pushText(v2055, v2061);
let v2062 = module_fn_54(0n, 24n);
rt_pushText(v2051, v2062);
let v2063 = rt_lookup(p_t, "library");
let v2064 = v2063;
let v2065 = module_fn_94(v2064);
let v2066 = g_cat("00", v2065, "00");
rt_pushText(v2049, v2066);
let v2067 = rt_bytes(v2064);
let v2068 = rt_add(v2067, 2n);
let v2069 = v2068;
let v2070 = 0n;
while (true) {
if (!((v2070<v2024))) break;
let v2072 = rt_digits(v2070);
let v2073 = v2072;
let v2074 = g_key("api", v2073);
let v2075 = rt_lookup(p_t, v2074);
let v2076 = v2075;
let v2077 = rt_mul(v2070, 8n);
let v2078 = rt_add(v2033, v2077);
let v2079 = v2078;
let v2080 = rt_concat("got", v2073);
let v2081 = rt_sub(v2079, 512n);
let v2082 = rt_digits(v2081);
module_fn_58(p_t, v2080, v2082);
let v2083 = module_fn_103(v2079);
let v2084 = module_fn_82(6n);
let v2085 = rt_add(v2070, 1n);
let v2086 = module_fn_82(v2085);
let v2087 = rt_concat(v2084, v2086);
let v2088 = module_fn_103(0n);
let v2089 = g_cat(v2083, v2087, v2088);
rt_pushText(v2053, v2089);
let v2090 = module_fn_82(v2069);
let v2091 = module_fn_54(0n, 16n);
let v2092 = g_cat(v2090, "12000000", v2091);
rt_pushText(v2051, v2092);
let v2093 = module_fn_94(v2076);
let v2094 = rt_concat(v2093, "00");
rt_pushText(v2049, v2094);
let v2095 = rt_bytes(v2076);
let v2096 = rt_add(v2095, 1n);
let v2097 = rt_add(v2069, v2096);
v2069 = v2097;
let v2098 = rt_add(v2070, 1n);
if ((v2098<v2024)) {
let v2100 = rt_add(v2070, 2n);
let v2101 = module_fn_82(v2100);
rt_pushText(v2055, v2101);
}
else {
let v2103 = module_fn_82(0n);
rt_pushText(v2055, v2103);
}
let v2104 = rt_add(v2070, 1n);
v2070 = v2104;
}
let v2105 = rt_add(v2047, v2069);
let v2106 = rt_sub(v2105, v2029);
let v2107 = v2106;
let v2108 = rt_dictionary();
let v2109 = v2108;
rt_pushText(v2109, "7f454c4602010100000000000000000003003e0001000000");
let v2110 = module_fn_105(512n, 64n);
let v2111 = module_fn_54(0n, 12n);
let v2112 = rt_concat(v2110, v2111);
rt_pushText(v2109, v2112);
rt_pushText(v2109, "400038000700000000000000");
let v2113 = module_fn_104(6n, 4n, 64n, 392n, 8n);
rt_pushText(v2109, v2113);
let v2114 = module_fn_104(3n, 4n, 456n, 56n, 1n);
rt_pushText(v2109, v2114);
let v2115 = module_fn_104(1n, 5n, 0n, v2027, 4096n);
rt_pushText(v2109, v2115);
let v2116 = module_fn_104(1n, 6n, v2029, v2107, 4096n);
rt_pushText(v2109, v2116);
let v2117 = module_fn_104(2n, 6n, v2029, v2031, 8n);
rt_pushText(v2109, v2117);
let v2118 = module_fn_104(1685382481n, 6n, 0n, 0n, 16n);
rt_pushText(v2109, v2118);
let v2119 = module_fn_104(1685382482n, 4n, v2029, v2107, 1n);
rt_pushText(v2109, v2119);
let v2120 = "/lib64/ld-linux-x86-64.so.2";
let v2121 = rt_hasKey(p_t, "clientHelper");
let v2122 = (!v2121);
if (v2122) {
let v2123 = rt_machineTarget();
v2122 = rt_eq(v2123, "--linux-x64"); }
let v2124 = v2122;
if (v2124) {
let v2125 = rt_hostKind("/lib/ld-musl-x86_64.so.1");
v2124 = !rt_eq(v2125, ""); }
let v2126 = v2124;
if (v2126) {
let v2127 = rt_hostKind("/lib64/ld-linux-x86-64.so.2");
v2126 = rt_eq(v2127, ""); }
if (v2126) {
v2120 = "/lib/ld-musl-x86_64.so.1";
}
let v2129 = module_fn_94(v2120);
let v2130 = module_fn_95(v2129, 56n);
rt_pushText(v2109, v2130);
let v2131 = rt_finish(v2109);
let v2132 = rt_bytes(v2131);
if ((v2132!=1024n)) {
rt_fail("incorrect ELF header size");
}
let v2134 = rt_finish(v2109);
rt_pushText(p_out, v2134);
let v2135 = rt_dictionary();
let v2136 = v2135;
let v2137 = rt_sub(v2029, v2027);
let v2138 = v2137;
while (true) {
if (!((v2138>=64n))) break;
let v2140 = module_fn_54(0n, 64n);
rt_pushText(v2136, v2140);
let v2141 = rt_sub(v2138, 64n);
v2138 = v2141;
}
let v2142 = module_fn_54(0n, v2138);
rt_pushText(v2136, v2142);
let v2143 = module_fn_105(1n, 1n);
rt_pushText(v2136, v2143);
let v2144 = module_fn_105(4n, v2043);
let v2145 = module_fn_105(5n, v2047);
let v2146 = rt_concat(v2144, v2145);
rt_pushText(v2136, v2146);
let v2147 = module_fn_105(6n, v2039);
let v2148 = module_fn_105(10n, v2069);
let v2149 = module_fn_105(11n, 24n);
let v2150 = g_cat(v2147, v2148, v2149);
rt_pushText(v2136, v2150);
let v2151 = module_fn_105(7n, v2036);
let v2152 = rt_mul(v2024, 24n);
let v2153 = module_fn_105(8n, v2152);
let v2154 = module_fn_105(9n, 24n);
let v2155 = g_cat(v2151, v2153, v2154);
rt_pushText(v2136, v2155);
let v2156 = module_fn_105(24n, 0n);
let v2157 = module_fn_105(1879048187n, 1n);
let v2158 = module_fn_105(0n, 0n);
let v2159 = g_cat(v2156, v2157, v2158);
rt_pushText(v2136, v2159);
let v2160 = rt_mul(v2024, 8n);
let v2161 = module_fn_54(0n, v2160);
rt_pushText(v2136, v2161);
let v2162 = rt_finish(v2053);
rt_pushText(v2136, v2162);
let v2163 = rt_finish(v2051);
rt_pushText(v2136, v2163);
let v2164 = rt_finish(v2055);
rt_pushText(v2136, v2164);
let v2165 = rt_finish(v2049);
rt_pushText(v2136, v2165);
let v2166 = rt_finish(v2136);
return v2166;
}
function module_fn_107(p_t, p_win64) {
if (p_win64) {
module_fn_92(p_t, "WS2_32.dll");
module_fn_91(p_t, "WSAStartup", 2n);
let v2170 = rt_hasKey(p_t, "fetchHost");
if (v2170) {
module_fn_91(p_t, "getaddrinfo", 4n);
module_fn_91(p_t, "freeaddrinfo", 1n);
}
module_fn_91(p_t, "socket", 3n);
module_fn_91(p_t, "setsockopt", 5n);
module_fn_91(p_t, "bind", 3n);
module_fn_91(p_t, "listen", 2n);
module_fn_91(p_t, "accept", 3n);
module_fn_91(p_t, "connect", 3n);
module_fn_91(p_t, "getsockname", 3n);
module_fn_91(p_t, "closesocket", 1n);
module_fn_91(p_t, "recv", 4n);
module_fn_91(p_t, "send", 4n);
module_fn_91(p_t, "WSAPoll", 3n);
module_fn_91(p_t, "ioctlsocket", 3n);
module_fn_91(p_t, "getsockopt", 5n);
module_fn_91(p_t, "WSAGetLastError", 0n);
}
else {
module_fn_89(p_t, "sysListen", 2n, 50n);
module_fn_89(p_t, "sysConnect", 3n, 42n);
module_fn_89(p_t, "sysName", 3n, 51n);
module_fn_89(p_t, "sysSend", 6n, 44n);
module_fn_89(p_t, "sysPoll", 3n, 7n);
module_fn_89(p_t, "sysFlags", 3n, 72n);
module_fn_89(p_t, "sysOption", 5n, 55n);
}
}
function module_fn_108(p_t, p_out, p_paths) {
let v2175 = module_fn_246(p_paths, " ");
let v2176 = v2175;
let v2177 = 0n;
while (true) {
let v2178 = module_fn_243(v2176);
if (!((v2177<v2178))) break;
let v2180 = module_fn_245(v2176, v2177);
let v2181 = v2180;
let v2182 = g_kit(p_t, v2181);
let v2183 = v2182;
let v2184 = rt_dictionary();
let v2185 = v2184;
let v2186 = 0n;
while (true) {
let v2187 = rt_bytes(v2183);
if (!((v2186<v2187))) break;
let v2189 = rt_byteAt(v2183, v2186);
let v2190 = rt_digits(v2189);
let v2191 = g_key("hex", v2190);
let v2192 = rt_lookup(p_t, v2191);
rt_pushText(v2185, v2192);
let v2193 = rt_add(v2186, 1n);
v2186 = v2193;
}
let v2194 = module_fn_83(p_t);
let v2195 = rt_digits(v2194);
let v2196 = rt_concat("asset", v2195);
let v2197 = v2196;
module_fn_85(p_t, v2197, 0n, "");
module_fn_60(p_t, "488d05", v2197, true);
module_fn_57(p_t, "c3");
module_fn_59(p_t, v2197);
let v2198 = rt_finish(v2185);
let v2199 = rt_concat(v2198, "00");
module_fn_57(p_t, v2199);
let v2200 = g_cat("if rt_eq(file,ptr(\"", v2181, "\")) { return ");
rt_pushText(p_out, v2200);
let v2201 = rt_concat(v2197, "(); }\n");
rt_pushText(p_out, v2201);
let v2202 = rt_add(v2177, 1n);
v2177 = v2202;
}
}
function module_fn_109(p_t, p_app) {
let v2205 = rt_dictionary();
let v2206 = v2205;
rt_pushText(v2206, "fn bundled(file: Int) -> Int {\n");
let v2207 = rt_hasKey(p_app, "kitResource");
if (v2207) {
let v2209 = "full";
let v2210 = rt_hasKey(p_app, "standalone");
if (v2210) {
v2209 = "standalone";
}
let v2212 = g_cat("if rt_eq(file,ptr(\"gran/profile\")) { return ptr(\"", v2209, "\"); }\n");
rt_pushText(v2206, v2212);
let v2213 = 0n;
while (true) {
if (!((v2213<256n))) break;
let v2215 = rt_digits(v2213);
let v2216 = g_key("hex", v2215);
let v2217 = module_fn_53(v2213);
rt_put(p_t, v2216, v2217);
let v2218 = rt_add(v2213, 1n);
v2213 = v2218;
}
module_fn_108(p_t, v2206, "selfhost/bare/linux_async.gran selfhost/bare/windows_async.gran selfhost/bare/offline.gran");
module_fn_108(p_t, v2206, "selfhost/bare/hashes.gran selfhost/bare/aes.gran selfhost/bare/limbs.gran selfhost/bare/curves.gran selfhost/bare/rsa.gran selfhost/bare/x509.gran selfhost/bare/tls_client.gran selfhost/bare/tls_sign.gran");
module_fn_108(p_t, v2206, "selfhost/bare/tls.gran selfhost/bare/tls_server.gran selfhost/bare/plain.gran selfhost/std/https.gran");
module_fn_108(p_t, v2206, "selfhost/bare/linux_fetch.gran selfhost/bare/linux_transport.gran selfhost/bare/wire_http.gran");
module_fn_108(p_t, v2206, "selfhost/bare/database.gran selfhost/bare/connections.gran selfhost/bare/channels.gran selfhost/bare/redis.gran");
module_fn_108(p_t, v2206, "selfhost/compiler.gran selfhost/project.gran selfhost/elf.gran selfhost/machine.gran");
module_fn_108(p_t, v2206, "selfhost/image.gran selfhost/freestanding.gran selfhost/bare/core.gran selfhost/bare/http.gran");
module_fn_108(p_t, v2206, "selfhost/bare/linux.gran selfhost/bare/linux_socket.gran selfhost/bare/numeric.gran selfhost/bare/streams.gran");
module_fn_108(p_t, v2206, "selfhost/bare/tasks.gran selfhost/bare/windows.gran selfhost/bare/windows_fetch.gran selfhost/bare/windows_socket.gran");
module_fn_108(p_t, v2206, "selfhost/std/sql.gran selfhost/std/kv.gran selfhost/std/algorithms.gran selfhost/std/async_io.gran selfhost/std/async_redis.gran selfhost/std/channel.gran selfhost/std/console.gran");
module_fn_108(p_t, v2206, "selfhost/std/csv.gran selfhost/std/desktop.gran selfhost/std/files.gran selfhost/std/graphs.gran");
module_fn_108(p_t, v2206, "selfhost/std/http.gran selfhost/std/http_stream.gran selfhost/std/json.gran selfhost/std/lists.gran");
module_fn_108(p_t, v2206, "selfhost/std/network.gran selfhost/std/numbers.gran selfhost/std/parallel.gran selfhost/std/redis.gran");
module_fn_108(p_t, v2206, "selfhost/std/server.gran selfhost/std/sqlite.gran selfhost/std/streams.gran selfhost/std/strings.gran");
module_fn_108(p_t, v2206, "selfhost/std/structures.gran selfhost/std/ws.gran granlang/core.js granlang/browser.js");
module_fn_108(p_t, v2206, "selfhost/values.js selfhost/wire.js");
}
rt_pushText(v2206, "return 0;\n}\n");
let v2219 = rt_finish(v2206);
return v2219;
}
function module_fn_110(p_t) {
module_fn_85(p_t, "wordAnd", 2n, "4889f84821f0c3");
module_fn_85(p_t, "wordOr", 2n, "4889f84809f0c3");
module_fn_85(p_t, "wordAdd", 2n, "488d0437c3");
module_fn_85(p_t, "wordSub", 2n, "4889f84829f0c3");
module_fn_85(p_t, "wordMul", 2n, "4889f8480fafc6c3");
module_fn_85(p_t, "shiftR", 2n, "4889f84889f148d3e8c3");
module_fn_85(p_t, "shiftL", 2n, "4889f84889f148d3e0c3");
module_fn_85(p_t, "ror32", 2n, "89f889f1d3c8c3");
module_fn_85(p_t, "ror64", 2n, "4889f889f148d3c8c3");
module_fn_85(p_t, "swap64", 1n, "4889f8480fc8c3");
module_fn_85(p_t, "swap32", 1n, "89f80fc8c3");
module_fn_85(p_t, "get32", 1n, "8b07c3");
module_fn_85(p_t, "put32", 2n, "8937c3");
}
function module_fn_111(p_t) {
module_fn_85(p_t, "macWord", 4n, "4889f048f7e24801c84883d2004803074883d2004889074889d0c3");
module_fn_85(p_t, "adcWord", 4n, "480fbae1004811d64889370f92c00fb6c0c3");
module_fn_85(p_t, "sbbWord", 4n, "480fbae1004819d64889370f92c00fb6c0c3");
module_fn_85(p_t, "cpuFlags", 0n, "53b8010000000fa289c85bc3");
module_fn_85(p_t, "aesAssist", 1n, "f30f6f07660f3adfc000660f70c0ff660f7ec0c3");
module_fn_85(p_t, "aesRound", 2n, "f30f6f07f30f6f0e660f38dcc1f30f7f07c3");
module_fn_85(p_t, "aesLast", 2n, "f30f6f07f30f6f0e660f38ddc1f30f7f07c3");
module_fn_85(p_t, "carryless", 3n, "66480f6ec666480f6eca660f3a44c100f30f7f07c3");
}
function module_fn_112(p_t, p_start, p_client) {
module_fn_111(p_t);
let v2226 = rt_hasKey(p_t, "imports");
if (v2226) {
module_fn_92(p_t, "bcrypt.dll");
module_fn_91(p_t, "BCryptGenRandom", 4n);
}
else {
module_fn_89(p_t, "sysRandom", 3n, 318n);
}
let v2229 = "tls aes limbs curves rsa";
let v2230 = p_client;
if (v2230) {
let v2231 = rt_hasKey(p_t, "imports");
v2230 = v2231; }
if (v2230) {
let v2233 = rt_concat(v2229, " x509 tls_client");
v2229 = v2233;
let v2234 = rt_hasKey(p_t, "withListener");
if (v2234) {
let v2236 = rt_concat(v2229, " tls_sign");
v2229 = v2236;
}
}
else {
if (p_client) {
rt_put(p_t, "clientHelper", "yes");
rt_put(p_t, "library", "libc.so.6");
rt_put(p_t, "symbols", "0");
module_fn_89(p_t, "sysConnect", 3n, 42n);
module_fn_89(p_t, "sysPoll", 3n, 7n);
module_fn_89(p_t, "sysFlags", 3n, 72n);
module_fn_89(p_t, "sysOption", 5n, 55n);
module_fn_101(p_t, "getaddrinfo", 4n);
module_fn_101(p_t, "freeaddrinfo", 1n);
let v2238 = rt_concat(v2229, " x509 tls_client");
v2229 = v2238;
}
else {
let v2240 = rt_concat(v2229, " tls_sign");
v2229 = v2240;
}
}
let v2241 = "fn tlsRandom() -> Int { let p=text(32); if sysRandom(p,32,0)!=32 { return 0; } return p; }";
let v2242 = rt_hasKey(p_t, "imports");
if (v2242) {
v2241 = "fn tlsRandom() -> Int { let p=text(32); if BCryptGenRandom(0,p,32,2)!=0 { return 0; } return p; }";
}
g_lex(p_t, "entropy", v2241);
let v2244 = g_scan(p_t, "entropy", "", p_start, false);
let v2245 = v2244;
let v2246 = module_fn_246(v2229, " ");
let v2247 = v2246;
let v2248 = 0n;
while (true) {
let v2249 = module_fn_243(v2247);
if (!((v2248<v2249))) break;
let v2251 = module_fn_245(v2247, v2248);
let v2252 = g_cat("selfhost/bare/", v2251, ".gran");
let v2253 = v2252;
let v2254 = g_kit(p_t, v2253);
g_lex(p_t, v2253, v2254);
let v2255 = g_scan(p_t, v2253, "", v2245, false);
v2245 = v2255;
let v2256 = rt_add(v2248, 1n);
v2248 = v2256;
}
return v2245;
}
function module_fn_113(p_t) {
let v2259 = rt_dictionary();
let v2260 = v2259;
let v2261 = rt_lookup(p_t, "sourceRoot");
rt_put(v2260, "sourceRoot", v2261);
rt_put(v2260, "freestanding", "yes");
rt_put(v2260, "transport", "yes");
module_fn_61(v2260);
let v2262 = module_fn_114(v2260);
let v2263 = v2262;
let v2264 = rt_bytes(v2263);
let v2265 = rt_div(v2264, 2n);
let v2266 = module_fn_82(v2265);
let v2267 = g_cat("b8", v2266, "c3");
module_fn_85(p_t, "transportSize", 0n, v2267);
module_fn_85(p_t, "transportAddress", 0n, "488d0501000000c3");
module_fn_57(p_t, v2263);
}
function module_fn_114(p_app) {
let v2270 = rt_dictionary();
let v2271 = v2270;
let v2272 = rt_lookup(p_app, "imageOS");
let v2273 = rt_eq(v2272, "--windows-x64");
rt_put(v2271, "raw", "yes");
if (v2273) {
rt_put(v2271, "imageOS", "--windows-x64");
}
let v2275 = rt_lookup(p_app, "sourceRoot");
rt_put(v2271, "sourceRoot", v2275);
rt_put(v2271, "machine", "yes");
rt_put(v2271, "image", "yes");
rt_put(v2271, "counter", "0");
let v2276 = module_fn_83(p_app);
let v2277 = rt_digits(v2276);
rt_put(v2271, "pc64", v2277);
rt_put(v2271, "fixups", "0");
module_fn_59(v2271, "bareEntry");
module_fn_57(v2271, "4989e44883e4f031ed");
module_fn_60(v2271, "e8", "g_reserve", true);
module_fn_57(v2271, "4989c74c89e7");
module_fn_60(v2271, "e8", "g_setup", true);
let v2278 = rt_hasKey(p_app, "transport");
if (v2278) {
module_fn_60(v2271, "e8", "g_transferMain", true);
}
else {
let v2281 = rt_lookup(p_app, "address:g_main");
module_fn_58(v2271, "appMain", v2281);
module_fn_60(v2271, "e8", "appMain", true);
}
module_fn_60(v2271, "e8", "g_dispatch", true);
let v2282 = rt_hasKey(p_app, "serverHost");
let v2283 = v2282;
if (!v2283) {
let v2284 = rt_hasKey(p_app, "httpHost");
v2283 = v2284; }
let v2285 = v2283;
if (!v2285) {
let v2286 = rt_hasKey(p_app, "networkHost");
v2285 = v2286; }
let v2287 = v2285;
if (!v2287) {
let v2288 = rt_hasKey(p_app, "downloadHost");
v2287 = v2288; }
let v2289 = v2287;
if (!v2289) {
let v2290 = rt_hasKey(p_app, "redisHost");
v2289 = v2290; }
if (v2289) {
module_fn_60(v2271, "e8", "g_shutdownConnections", true);
}
module_fn_57(v2271, "31ff");
module_fn_60(v2271, "e8", "g_stop", true);
module_fn_57(v2271, "0f0b");
module_fn_88(v2271);
module_fn_110(v2271);
let v2292 = "selfhost/bare/linux.gran";
let v2293 = rt_hasKey(p_app, "networkHost");
let v2294 = v2293;
if (!v2294) {
let v2295 = rt_hasKey(p_app, "downloadHost");
v2294 = v2295; }
let v2296 = v2294;
if (!v2296) {
let v2297 = rt_hasKey(p_app, "httpHost");
v2296 = v2297; }
let v2298 = v2296;
let v2299 = rt_hasKey(p_app, "standalone");
let v2300 = v2299;
if (v2300) {
let v2301 = rt_hasKey(p_app, "sqliteHost");
v2300 = v2301; }
if (v2300) {
rt_fail("--standalone excludes the system SQLite engine. Use sql or kv for standalone storage or omit --standalone.");
}
let v2303 = rt_hasKey(p_app, "standalone");
let v2304 = (!v2303);
if (v2304) {
let v2305 = rt_hasKey(p_app, "fetchHost");
let v2306 = v2305;
if (!v2306) {
v2306 = v2298; }
v2304 = v2306; }
if (v2304) {
rt_put(v2271, "fetchHost", "yes");
}
let v2308 = v2298;
if (v2308) {
let v2309 = rt_hasKey(v2271, "fetchHost");
v2308 = v2309; }
if (v2308) {
rt_put(v2271, "remote", "yes");
}
if (v2273) {
module_fn_93(v2271);
v2292 = "selfhost/bare/windows.gran";
}
else {
module_fn_90(v2271);
}
let v2313 = "selfhost/bare/core.gran";
let v2314 = g_kit(v2271, v2313);
let v2315 = module_fn_109(v2271, p_app);
let v2316 = g_cat(v2314, "\n", v2315);
g_lex(v2271, v2313, v2316);
let v2317 = g_scan(v2271, v2313, "", 0n, false);
let v2318 = v2317;
let v2319 = "selfhost/bare/numeric.gran";
let v2320 = g_kit(v2271, v2319);
g_lex(v2271, v2319, v2320);
let v2321 = g_scan(v2271, v2319, "", v2318, false);
let v2322 = v2321;
let v2323 = "selfhost/bare/hashes.gran";
let v2324 = g_kit(v2271, v2323);
g_lex(v2271, v2323, v2324);
let v2325 = g_scan(v2271, v2323, "", v2322, false);
let v2326 = v2325;
let v2327 = "selfhost/bare/tasks.gran";
let v2328 = g_kit(v2271, v2327);
let v2329 = v2328;
let v2330 = (!v2298);
if (v2330) {
let v2331 = rt_hasKey(p_app, "serverHost");
v2330 = (!v2331); }
let v2332 = v2330;
if (v2332) {
let v2333 = rt_hasKey(p_app, "redisHost");
v2332 = (!v2333); }
if (v2332) {
let v2335 = rt_concat(v2329, "\nfn progressIO() -> Bool { return false; }\n");
v2329 = v2335;
}
g_lex(v2271, v2327, v2329);
let v2336 = g_scan(v2271, v2327, "", v2326, false);
let v2337 = v2336;
let v2338 = g_kit(v2271, v2292);
g_lex(v2271, v2292, v2338);
let v2339 = g_scan(v2271, v2292, "", v2337, false);
let v2340 = v2339;
let v2341 = rt_hasKey(p_app, "transport");
let v2342 = v2341;
if (!v2342) {
let v2343 = v2273;
if (v2343) {
let v2344 = rt_hasKey(v2271, "fetchHost");
v2343 = v2344; }
v2342 = v2343; }
let v2345 = v2342;
if (!v2345) {
v2345 = v2298; }
let v2346 = v2345;
if (!v2346) {
let v2347 = rt_hasKey(p_app, "serverHost");
v2346 = v2347; }
let v2348 = v2346;
if (!v2348) {
let v2349 = rt_hasKey(p_app, "redisHost");
v2348 = v2349; }
if (v2348) {
let v2351 = "selfhost/bare/wire_http.gran";
let v2352 = g_kit(v2271, v2351);
g_lex(v2271, v2351, v2352);
let v2353 = g_scan(v2271, v2351, "", v2340, false);
v2340 = v2353;
}
let v2354 = rt_hasKey(p_app, "transport");
if (v2354) {
let v2356 = module_fn_112(v2271, v2340, true);
v2340 = v2356;
let v2357 = "selfhost/bare/linux_transport.gran";
let v2358 = g_kit(v2271, v2357);
g_lex(v2271, v2357, v2358);
let v2359 = g_scan(v2271, v2357, "", v2340, false);
v2340 = v2359;
}
else {
let v2360 = rt_hasKey(v2271, "fetchHost");
if (v2360) {
let v2362 = "selfhost/bare/windows_fetch.gran";
if ((!v2273)) {
module_fn_113(v2271);
v2362 = "selfhost/bare/linux_fetch.gran";
}
else {
let v2365 = rt_hasKey(p_app, "tlsHost");
if (v2365) {
rt_put(v2271, "withListener", "yes");
}
let v2367 = module_fn_112(v2271, v2340, true);
v2340 = v2367;
module_fn_107(v2271, true);
let v2368 = "selfhost/bare/windows_socket.gran";
let v2369 = g_kit(v2271, v2368);
g_lex(v2271, v2368, v2369);
let v2370 = g_scan(v2271, v2368, "", v2340, false);
v2340 = v2370;
}
let v2371 = g_kit(v2271, v2362);
g_lex(v2271, v2362, v2371);
let v2372 = g_scan(v2271, v2362, "", v2340, false);
v2340 = v2372;
}
}
let v2373 = rt_hasKey(p_app, "standalone");
let v2374 = v2373;
if (v2374) {
let v2375 = rt_hasKey(p_app, "fetchHost");
v2374 = v2375; }
if (v2374) {
let v2377 = "fn rt_hostFetch(url: Int) -> Int { let r=rt_dictionary(); rt_put(r,ptr(\"error\"),ptr(\"online fetch disabled by --standalone\")); return r; }";
g_lex(v2271, "standalone", v2377);
let v2378 = g_scan(v2271, "standalone", "", v2340, false);
v2340 = v2378;
}
let v2379 = rt_hasKey(p_app, "sqliteHost");
if (v2379) {
module_fn_102(v2271, v2273);
let v2381 = "selfhost/bare/database.gran";
let v2382 = g_kit(v2271, v2381);
g_lex(v2271, v2381, v2382);
let v2383 = g_scan(v2271, v2381, "", v2340, false);
v2340 = v2383;
}
let v2384 = rt_hasKey(p_app, "streamsHost");
if (v2384) {
let v2386 = "selfhost/bare/streams.gran";
let v2387 = g_kit(v2271, v2386);
g_lex(v2271, v2386, v2387);
let v2388 = g_scan(v2271, v2386, "", v2340, false);
v2340 = v2388;
}
let v2389 = rt_hasKey(p_app, "serverHost");
let v2390 = v2389;
if (!v2390) {
let v2391 = rt_hasKey(p_app, "httpHost");
v2390 = v2391; }
let v2392 = v2390;
if (!v2392) {
let v2393 = rt_hasKey(p_app, "networkHost");
v2392 = v2393; }
let v2394 = v2392;
if (!v2394) {
let v2395 = rt_hasKey(p_app, "downloadHost");
v2394 = v2395; }
let v2396 = v2394;
if (!v2396) {
let v2397 = rt_hasKey(p_app, "redisHost");
v2396 = v2397; }
if (v2396) {
let v2399 = (!v2273);
if (!v2399) {
let v2400 = rt_hasKey(v2271, "fetchHost");
v2399 = (!v2400); }
if (v2399) {
module_fn_107(v2271, v2273);
}
let v2402 = "selfhost/bare/http.gran";
let v2403 = g_kit(v2271, v2402);
g_lex(v2271, v2402, v2403);
let v2404 = g_scan(v2271, v2402, "", v2340, false);
v2340 = v2404;
let v2405 = "selfhost/bare/plain.gran";
let v2406 = rt_hasKey(p_app, "tlsHost");
if (v2406) {
let v2408 = (!v2273);
if (!v2408) {
let v2409 = rt_hasKey(v2271, "fetchHost");
v2408 = (!v2409); }
if (v2408) {
let v2411 = module_fn_112(v2271, v2340, false);
v2340 = v2411;
}
v2405 = "selfhost/bare/tls_server.gran";
}
let v2412 = g_kit(v2271, v2405);
g_lex(v2271, v2405, v2412);
let v2413 = g_scan(v2271, v2405, "", v2340, false);
v2340 = v2413;
let v2414 = "selfhost/bare/connections.gran";
let v2415 = g_kit(v2271, v2414);
g_lex(v2271, v2414, v2415);
let v2416 = g_scan(v2271, v2414, "", v2340, false);
v2340 = v2416;
let v2417 = "selfhost/bare/offline.gran";
let v2418 = rt_hasKey(v2271, "remote");
if (v2418) {
v2417 = "selfhost/bare/linux_async.gran";
if (v2273) {
v2417 = "selfhost/bare/windows_async.gran";
}
}
let v2421 = g_kit(v2271, v2417);
g_lex(v2271, v2417, v2421);
let v2422 = g_scan(v2271, v2417, "", v2340, false);
v2340 = v2422;
let v2423 = "selfhost/bare/channels.gran";
let v2424 = g_kit(v2271, v2423);
g_lex(v2271, v2423, v2424);
let v2425 = g_scan(v2271, v2423, "", v2340, false);
v2340 = v2425;
let v2426 = rt_hasKey(p_app, "redisHost");
if (v2426) {
let v2428 = "selfhost/bare/redis.gran";
let v2429 = g_kit(v2271, v2428);
g_lex(v2271, v2428, v2429);
let v2430 = g_scan(v2271, v2428, "", v2340, false);
v2340 = v2430;
}
let v2431 = "selfhost/bare/linux_socket.gran";
if (v2273) {
v2431 = "selfhost/bare/windows_socket.gran";
}
let v2433 = (!v2273);
if (!v2433) {
let v2434 = rt_hasKey(v2271, "fetchHost");
v2433 = (!v2434); }
if (v2433) {
let v2436 = g_kit(v2271, v2431);
g_lex(v2271, v2431, v2436);
let v2437 = g_scan(v2271, v2431, "", v2340, false);
v2340 = v2437;
}
}
let v2438 = rt_digits(v2340);
rt_put(v2271, "count", v2438);
let v2439 = 0n;
while (true) {
if (!((v2439<v2340))) break;
let v2441 = rt_digits(v2439);
let v2442 = g_key("function", v2441);
let v2443 = rt_lookup(v2271, v2442);
let v2444 = v2443;
let v2445 = rt_bytes(v2444);
let v2446 = (v2445>3n);
if (v2446) {
let v2447 = rt_cut(v2444, 0n, 3n);
v2446 = rt_eq(v2447, "rt_"); }
if (v2446) {
let v2449 = rt_bytes(v2444);
let v2450 = rt_cut(v2444, 3n, v2449);
let v2451 = rt_concat("gran_", v2450);
module_fn_59(v2271, v2451);
}
g_body(v2271, v2444);
let v2452 = rt_add(v2439, 1n);
v2439 = v2452;
}
let v2453 = rt_dictionary();
let v2454 = v2453;
let v2455 = "";
if (v2273) {
let v2457 = module_fn_99(v2271, v2454);
v2455 = v2457;
}
else {
let v2458 = rt_hasKey(v2271, "library");
if (v2458) {
let v2460 = module_fn_106(v2271, v2454);
v2455 = v2460;
}
else {
module_fn_100(v2271, v2454);
}
}
module_fn_64(p_app, v2271, v2454);
module_fn_64(v2271, v2271, v2454);
rt_pushText(v2454, v2455);
let v2462 = rt_finish(v2454);
return v2462;
}
function g_standaloneDriver() {
let v2465 = rt_runtimeFree();
if (v2465) {
let v2467 = rt_resource("gran/profile");
return rt_eq(v2467, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v2470 = rt_lookup(p_t, "sourceRoot");
let v2471 = v2470;
if (rt_eq(v2471, "")) {
let v2473 = rt_resource(p_path);
return v2473;
}
let v2474 = g_cat(v2471, "/", p_path);
let v2475 = rt_readText(v2474);
let v2476 = v2475;
let v2477 = rt_dictionary();
let v2478 = v2477;
let v2479 = 0n;
let v2480 = 0n;
while (true) {
let v2481 = rt_bytes(v2476);
if (!((v2480<v2481))) break;
let v2483 = rt_byteAt(v2476, v2480);
let v2484 = (v2483==13n);
if (v2484) {
let v2485 = rt_add(v2480, 1n);
let v2486 = rt_byteAt(v2476, v2485);
v2484 = (v2486==10n); }
if (v2484) {
let v2488 = rt_cut(v2476, v2479, v2480);
rt_pushText(v2478, v2488);
let v2489 = rt_add(v2480, 1n);
v2479 = v2489;
}
let v2490 = rt_add(v2480, 1n);
v2480 = v2490;
}
if ((v2479==0n)) {
return v2476;
}
let v2492 = rt_cut(v2476, v2479, v2480);
rt_pushText(v2478, v2492);
let v2493 = rt_finish(v2478);
return v2493;
}
function g_x64(p_t) {
let v2496 = rt_lookup(p_t, "machine");
let v2497 = rt_eq(v2496, "yes");
if (v2497) {
let v2498 = g_parsingTemplate(p_t);
v2497 = (!v2498); }
return v2497;
}
function g_cat(p_a, p_b, p_c) {
let v2501 = rt_concat(p_a, p_b);
let v2502 = rt_concat(v2501, p_c);
return v2502;
}
function g_key(p_a, p_b) {
let v2505 = g_cat(p_a, ":", p_b);
return v2505;
}
function g_digit(p_b) {
let v2508 = (p_b>=48n);
if (v2508) {
v2508 = (p_b<=57n); }
return v2508;
}
function g_letter(p_b) {
let v2511 = (p_b==95n);
if (!v2511) {
let v2512 = (p_b>=65n);
if (v2512) {
v2512 = (p_b<=90n); }
v2511 = v2512; }
let v2513 = v2511;
if (!v2513) {
let v2514 = (p_b>=97n);
if (v2514) {
v2514 = (p_b<=122n); }
v2513 = v2514; }
return v2513;
}
function g_withinLimit(p_s, p_limit) {
let v2517 = rt_bytes(p_s);
let v2518 = (v2517>1n);
if (v2518) {
let v2519 = rt_byteAt(p_s, 0n);
v2518 = (v2519==48n); }
if (v2518) {
return false;
}
let v2521 = rt_bytes(p_s);
let v2522 = rt_bytes(p_limit);
if ((v2521!=v2522)) {
let v2524 = rt_bytes(p_s);
let v2525 = rt_bytes(p_limit);
return (v2524<v2525);
}
let v2526 = 0n;
while (true) {
let v2527 = rt_bytes(p_s);
if (!((v2526<v2527))) break;
let v2529 = rt_byteAt(p_s, v2526);
let v2530 = rt_byteAt(p_limit, v2526);
if ((v2529!=v2530)) {
let v2532 = rt_byteAt(p_s, v2526);
let v2533 = rt_byteAt(p_limit, v2526);
return (v2532<v2533);
}
let v2534 = rt_add(v2526, 1n);
v2526 = v2534;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v2537 = rt_digits(p_line);
let v2538 = g_key(p_file, v2537);
let v2539 = rt_digits(p_col);
let v2540 = g_key(v2538, v2539);
return v2540;
}
function g_lex(p_t, p_file, p_source) {
let v2543 = 0n;
let v2544 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v2544, "")) {
let v2546 = rt_lookup(p_t, "nextToken");
let v2547 = rt_number(v2546);
v2543 = v2547;
}
let v2548 = v2543;
let v2549 = 1n;
let v2550 = 0n;
let v2551 = 0n;
let v2552 = rt_bytes(p_source);
let v2553 = v2552;
while (true) {
if (!((v2551<v2553))) break;
let v2555 = rt_byteAt(p_source, v2551);
let v2556 = v2555;
let v2557 = v2551;
let v2558 = rt_add(v2551, 1n);
v2551 = v2558;
if ((v2556==10n)) {
let v2560 = rt_add(v2549, 1n);
v2549 = v2560;
v2550 = v2551;
}
else {
let v2561 = (v2556==47n);
if (v2561) {
let v2562 = rt_byteAt(p_source, v2551);
v2561 = (v2562==47n); }
if (v2561) {
while (true) {
let v2564 = (v2551<v2553);
if (v2564) {
let v2565 = rt_byteAt(p_source, v2551);
v2564 = (v2565!=10n); }
if (!(v2564)) break;
let v2567 = rt_add(v2551, 1n);
v2551 = v2567;
}
}
else {
let v2568 = (v2556!=32n);
if (v2568) {
v2568 = (v2556!=13n); }
let v2569 = v2568;
if (v2569) {
v2569 = (v2556!=9n); }
if (v2569) {
let v2571 = rt_sub(v2557, v2550);
let v2572 = rt_add(v2571, 1n);
let v2573 = g_location(p_file, v2549, v2572);
let v2574 = v2573;
let v2575 = g_letter(v2556);
if (v2575) {
while (true) {
let v2577 = rt_byteAt(p_source, v2551);
let v2578 = g_letter(v2577);
let v2579 = v2578;
if (!v2579) {
let v2580 = rt_byteAt(p_source, v2551);
let v2581 = g_digit(v2580);
v2579 = v2581; }
if (!(v2579)) break;
let v2583 = rt_add(v2551, 1n);
v2551 = v2583;
}
}
else {
let v2584 = g_digit(v2556);
if (v2584) {
while (true) {
let v2586 = rt_byteAt(p_source, v2551);
let v2587 = g_digit(v2586);
if (!(v2587)) break;
let v2589 = rt_add(v2551, 1n);
v2551 = v2589;
}
let v2590 = rt_cut(p_source, v2557, v2551);
let v2591 = v2590;
let v2592 = rt_byteAt(p_source, v2551);
let v2593 = v2592;
let v2594 = (v2593==46n);
if (!v2594) {
v2594 = (v2593==101n); }
let v2595 = v2594;
if (!v2595) {
v2595 = (v2593==69n); }
let v2596 = v2595;
if (!v2596) {
v2596 = (v2593==102n); }
if (v2596) {
let v2598 = rt_bytes(v2591);
let v2599 = (v2598>1n);
if (v2599) {
v2599 = (v2556==48n); }
if (v2599) {
let v2601 = rt_concat(v2574, ": leading zero");
rt_fail(v2601);
}
if ((v2593==46n)) {
let v2603 = rt_add(v2551, 1n);
v2551 = v2603;
let v2604 = rt_byteAt(p_source, v2551);
let v2605 = g_digit(v2604);
if ((!v2605)) {
let v2607 = rt_concat(v2574, ": expected decimal digits");
rt_fail(v2607);
}
while (true) {
let v2608 = rt_byteAt(p_source, v2551);
let v2609 = g_digit(v2608);
if (!(v2609)) break;
let v2611 = rt_add(v2551, 1n);
v2551 = v2611;
}
}
let v2612 = rt_byteAt(p_source, v2551);
let v2613 = (v2612==101n);
if (!v2613) {
let v2614 = rt_byteAt(p_source, v2551);
v2613 = (v2614==69n); }
if (v2613) {
let v2616 = rt_add(v2551, 1n);
v2551 = v2616;
let v2617 = rt_byteAt(p_source, v2551);
let v2618 = (v2617==43n);
if (!v2618) {
let v2619 = rt_byteAt(p_source, v2551);
v2618 = (v2619==45n); }
if (v2618) {
let v2621 = rt_add(v2551, 1n);
v2551 = v2621;
}
let v2622 = rt_byteAt(p_source, v2551);
let v2623 = g_digit(v2622);
if ((!v2623)) {
let v2625 = rt_concat(v2574, ": expected exponent digits");
rt_fail(v2625);
}
while (true) {
let v2626 = rt_byteAt(p_source, v2551);
let v2627 = g_digit(v2626);
if (!(v2627)) break;
let v2629 = rt_add(v2551, 1n);
v2551 = v2629;
}
}
let v2630 = rt_cut(p_source, v2557, v2551);
let v2631 = v2630;
if ((v2593==102n)) {
let v2633 = rt_concat(v2631, ".0");
v2631 = v2633;
}
let v2634 = "F64";
let v2635 = rt_byteAt(p_source, v2551);
if ((v2635==102n)) {
let v2637 = rt_add(v2551, 3n);
if ((v2637>v2553)) {
let v2639 = rt_concat(v2574, ": invalid float width");
rt_fail(v2639);
}
let v2640 = rt_add(v2551, 3n);
let v2641 = rt_cut(p_source, v2551, v2640);
let v2642 = v2641;
if (rt_eq(v2642, "f32")) {
v2634 = "F32";
}
else {
if (!rt_eq(v2642, "f64")) {
let v2645 = rt_concat(v2574, ": invalid float width");
rt_fail(v2645);
}
}
let v2646 = rt_add(v2551, 3n);
v2551 = v2646;
}
let v2647 = rt_finiteLiteral(v2631, rt_eq(v2634, "F32"));
if ((!v2647)) {
let v2649 = rt_concat(v2634, " literal");
let v2650 = g_cat(v2574, ": overflowing ", v2649);
rt_fail(v2650);
}
let v2651 = rt_cut(p_source, v2557, v2551);
let v2652 = v2651;
let v2653 = g_key("floatKind", v2652);
rt_put(p_t, v2653, v2634);
let v2654 = g_key("floatValue", v2652);
rt_put(p_t, v2654, v2631);
}
else {
if ((v2593==117n)) {
let v2656 = rt_add(v2551, 1n);
v2551 = v2656;
let v2657 = rt_byteAt(p_source, v2551);
if ((v2657==56n)) {
let v2659 = rt_add(v2551, 1n);
v2551 = v2659;
let v2660 = g_withinLimit(v2591, "255");
if ((!v2660)) {
let v2662 = rt_concat(v2574, ": invalid Byte literal");
rt_fail(v2662);
}
}
else {
let v2663 = g_withinLimit(v2591, "18446744073709551615");
if ((!v2663)) {
let v2665 = rt_concat(v2574, ": invalid UInt literal");
rt_fail(v2665);
}
}
}
else {
let v2666 = rt_integerLiteral(v2591);
if ((!v2666)) {
let v2668 = rt_concat(v2574, ": invalid or out-of-range Int literal");
rt_fail(v2668);
}
}
}
}
else {
if ((v2556==34n)) {
while (true) {
let v2670 = (v2551<v2553);
if (v2670) {
let v2671 = rt_byteAt(p_source, v2551);
v2670 = (v2671!=34n); }
if (!(v2670)) break;
let v2673 = rt_byteAt(p_source, v2551);
let v2674 = v2673;
if ((v2674<32n)) {
let v2676 = rt_concat(v2574, ": control character or newline in string");
rt_fail(v2676);
}
if ((v2674==92n)) {
let v2678 = rt_add(v2551, 1n);
v2551 = v2678;
let v2679 = rt_byteAt(p_source, v2551);
let v2680 = v2679;
let v2681 = (v2680!=92n);
if (v2681) {
v2681 = (v2680!=34n); }
let v2682 = v2681;
if (v2682) {
v2682 = (v2680!=110n); }
let v2683 = v2682;
if (v2683) {
v2683 = (v2680!=114n); }
let v2684 = v2683;
if (v2684) {
v2684 = (v2680!=116n); }
if (v2684) {
let v2686 = rt_concat(v2574, ": unsupported escape");
rt_fail(v2686);
}
}
let v2687 = rt_add(v2551, 1n);
v2551 = v2687;
}
if ((v2551==v2553)) {
let v2689 = rt_concat(v2574, ": unterminated string");
rt_fail(v2689);
}
let v2690 = rt_add(v2551, 1n);
v2551 = v2690;
}
else {
let v2692 = (v2556>127n);
if (!v2692) {
v2692 = (v2556==0n); }
if (v2692) {
let v2694 = rt_concat(v2574, ": invalid character outside string");
rt_fail(v2694);
}
let v2695 = (v2551<v2553);
if (v2695) {
let v2696 = rt_byteAt(p_source, v2551);
v2695 = (v2696<128n); }
if (v2695) {
let v2698 = rt_add(v2551, 1n);
let v2699 = rt_cut(p_source, v2557, v2698);
let v2700 = v2699;
let v2701 = rt_eq(v2700, "==");
if (!v2701) {
v2701 = rt_eq(v2700, "!="); }
let v2702 = v2701;
if (!v2702) {
v2702 = rt_eq(v2700, "<="); }
let v2703 = v2702;
if (!v2703) {
v2703 = rt_eq(v2700, ">="); }
let v2704 = v2703;
if (!v2704) {
v2704 = rt_eq(v2700, "->"); }
let v2705 = v2704;
if (!v2705) {
v2705 = rt_eq(v2700, "=>"); }
let v2706 = v2705;
if (!v2706) {
v2706 = rt_eq(v2700, "::"); }
let v2707 = v2706;
if (!v2707) {
v2707 = rt_eq(v2700, "+="); }
let v2708 = v2707;
if (!v2708) {
v2708 = rt_eq(v2700, "-="); }
let v2709 = v2708;
if (!v2709) {
v2709 = rt_eq(v2700, "*="); }
let v2710 = v2709;
if (!v2710) {
v2710 = rt_eq(v2700, "&&"); }
let v2711 = v2710;
if (!v2711) {
v2711 = rt_eq(v2700, "||"); }
if (v2711) {
let v2713 = rt_add(v2551, 1n);
v2551 = v2713;
}
}
}
}
}
let v2714 = rt_cut(p_source, v2557, v2551);
let v2715 = v2714;
let v2716 = rt_eq(v2715, "::");
if (v2716) {
v2716 = (v2543>v2548); }
if (v2716) {
let v2718 = rt_sub(v2543, 1n);
let v2719 = rt_digits(v2718);
let v2720 = rt_lookup(p_t, v2719);
let v2721 = g_key("uses", v2720);
rt_put(p_t, v2721, "yes");
}
let v2722 = rt_lookup(p_t, "debugFile");
if (rt_eq(v2722, p_file)) {
let v2724 = rt_digits(v2543);
let v2725 = g_key("line", v2724);
let v2726 = rt_digits(v2549);
rt_put(p_t, v2725, v2726);
}
let v2727 = rt_digits(v2543);
rt_put(p_t, v2727, v2715);
let v2728 = rt_digits(v2543);
let v2729 = rt_concat("@", v2728);
rt_put(p_t, v2729, v2574);
let v2730 = rt_add(v2543, 1n);
v2543 = v2730;
}
}
}
}
let v2731 = rt_digits(v2543);
let v2732 = rt_concat("@", v2731);
let v2733 = rt_sub(v2551, v2550);
let v2734 = rt_add(v2733, 1n);
let v2735 = g_location(p_file, v2549, v2734);
rt_put(p_t, v2732, v2735);
let v2736 = rt_digits(v2548);
rt_put(p_t, "pos", v2736);
let v2737 = rt_add(v2543, 1n);
let v2738 = rt_digits(v2737);
rt_put(p_t, "nextToken", v2738);
}
function g_peek(p_t) {
let v2741 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v2741, "")) {
return "=";
}
let v2743 = rt_lookup(p_t, "pos");
let v2744 = rt_lookup(p_t, v2743);
return v2744;
}
function g_errorAt(p_t, p_token, p_message) {
let v2747 = rt_concat("@", p_token);
let v2748 = rt_lookup(p_t, v2747);
let v2749 = v2748;
let v2750 = rt_lookup(p_t, p_token);
let v2751 = v2750;
if (rt_eq(v2751, "")) {
v2751 = "end of file";
}
let v2753 = g_cat(v2749, ": ", p_message);
let v2754 = g_cat(v2753, ", found ", v2751);
rt_fail(v2754);
}
function g_error(p_t, p_message) {
let v2757 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v2757, "")) {
let v2759 = rt_lookup(p_t, "pendingEquals");
let v2760 = g_cat(v2759, ": ", p_message);
rt_fail(v2760);
}
let v2761 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v2761, p_message);
}
function g_take(p_t) {
let v2764 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v2764, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v2766 = g_peek(p_t);
let v2767 = v2766;
if (rt_eq(v2767, "")) {
g_error(p_t, "unexpected end of file");
}
let v2769 = rt_lookup(p_t, "pos");
let v2770 = rt_number(v2769);
let v2771 = rt_add(v2770, 1n);
let v2772 = rt_digits(v2771);
rt_put(p_t, "pos", v2772);
return v2767;
}
function g_accept(p_t, p_word) {
let v2775 = g_peek(p_t);
if (rt_eq(v2775, p_word)) {
let v2777 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v2780 = g_accept(p_t, p_word);
if ((!v2780)) {
let v2782 = rt_concat("expected ", p_word);
g_error(p_t, v2782);
}
}
function g_identifier(p_t) {
let v2785 = g_peek(p_t);
let v2786 = v2785;
let v2787 = rt_byteAt(v2786, 0n);
let v2788 = g_letter(v2787);
let v2789 = (!v2788);
if (!v2789) {
v2789 = rt_eq(v2786, "true"); }
let v2790 = v2789;
if (!v2790) {
v2790 = rt_eq(v2786, "false"); }
let v2791 = v2790;
if (!v2791) {
v2791 = rt_eq(v2786, "if"); }
let v2792 = v2791;
if (!v2792) {
v2792 = rt_eq(v2786, "while"); }
let v2793 = v2792;
if (!v2793) {
v2793 = rt_eq(v2786, "else"); }
let v2794 = v2793;
if (!v2794) {
v2794 = rt_eq(v2786, "let"); }
let v2795 = v2794;
if (!v2795) {
v2795 = rt_eq(v2786, "var"); }
let v2796 = v2795;
if (!v2796) {
v2796 = rt_eq(v2786, "return"); }
let v2797 = v2796;
if (!v2797) {
v2797 = rt_eq(v2786, "struct"); }
let v2798 = v2797;
if (!v2798) {
v2798 = rt_eq(v2786, "fn"); }
let v2799 = v2798;
if (!v2799) {
v2799 = rt_eq(v2786, "match"); }
if (v2799) {
g_error(p_t, "expected identifier");
}
let v2801 = g_take(p_t);
return v2801;
}
function g_scalarInt(p_k) {
let v2804 = rt_eq(p_k, "Int");
if (!v2804) {
v2804 = rt_eq(p_k, "UInt"); }
let v2805 = v2804;
if (!v2805) {
v2805 = rt_eq(p_k, "Byte"); }
return v2805;
}
function g_floating(p_k) {
let v2808 = rt_eq(p_k, "F32");
if (!v2808) {
v2808 = rt_eq(p_k, "F64"); }
return v2808;
}
function g_closeType(p_t) {
let v2811 = g_peek(p_t);
if (rt_eq(v2811, ">=")) {
let v2813 = rt_lookup(p_t, "pos");
let v2814 = rt_concat("@", v2813);
let v2815 = rt_lookup(p_t, v2814);
let v2816 = v2815;
let v2817 = g_take(p_t);
rt_put(p_t, "pendingEquals", v2816);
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
let v2823 = rt_concat("Vec_", p_item);
let v2824 = v2823;
let v2825 = g_key("element", v2824);
rt_put(p_t, v2825, p_item);
return v2824;
}
function g_optionKind(p_t, p_item) {
let v2828 = rt_concat("Opt_", p_item);
let v2829 = v2828;
let v2830 = g_key("optional", v2829);
let v2831 = rt_lookup(p_t, v2830);
if (rt_eq(v2831, "")) {
let v2833 = g_key("optional", v2829);
rt_put(p_t, v2833, p_item);
let v2834 = g_native(p_t);
let v2835 = v2834;
if (v2835) {
v2835 = !rt_eq(p_item, "Generic"); }
if (v2835) {
let v2837 = g_typename(p_item);
let v2838 = g_cat("typedef struct { Bool ok; ", v2837, " val; } ");
let v2839 = v2838;
let v2840 = g_typename(v2829);
let v2841 = g_cat(v2839, v2840, ";");
g_declareType(p_t, v2841);
let v2842 = g_traceField(p_item, "val");
let v2843 = g_cat("if (v->ok) { ", v2842, "}");
g_tracer(p_t, v2829, v2843);
}
}
return v2829;
}
function g_kindOf(p_t) {
let v2846 = g_identifier(p_t);
let v2847 = v2846;
let v2848 = rt_lookup(p_t, "typeVar");
if (rt_eq(v2847, v2848)) {
let v2850 = rt_lookup(p_t, "concrete");
return v2850;
}
let v2851 = rt_eq(v2847, "String");
if (!v2851) {
v2851 = rt_eq(v2847, "Text"); }
if (v2851) {
return "Str";
}
if (rt_eq(v2847, "Float")) {
return "F64";
}
let v2854 = g_floating(v2847);
if (v2854) {
return v2847;
}
if (rt_eq(v2847, "Task")) {
g_requireToken(p_t, "<");
let v2857 = "Unit";
let v2858 = g_accept(p_t, "Unit");
if ((!v2858)) {
let v2860 = g_kindOf(p_t);
v2857 = v2860;
}
g_closeType(p_t);
let v2861 = g_taskKind(p_t, v2857);
return v2861;
}
if (rt_eq(v2847, "Result")) {
g_requireToken(p_t, "<");
let v2863 = g_kindOf(p_t);
let v2864 = v2863;
let v2865 = rt_eq(v2864, "Generic");
if (!v2865) {
let v2866 = g_key("payload", v2864);
let v2867 = rt_lookup(p_t, v2866);
v2865 = !rt_eq(v2867, ""); }
if (v2865) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v2869 = g_kindOf(p_t);
g_same(p_t, "Str", v2869);
g_closeType(p_t);
let v2870 = rt_concat("Res_", v2864);
let v2871 = v2870;
let v2872 = g_key("payload", v2871);
let v2873 = rt_lookup(p_t, v2872);
if (rt_eq(v2873, "")) {
let v2875 = g_key("payload", v2871);
rt_put(p_t, v2875, v2864);
let v2876 = g_native(p_t);
if (v2876) {
let v2878 = g_typename(v2864);
let v2879 = g_cat("typedef struct { Bool ok; ", v2878, " val; Str err; } ");
let v2880 = v2879;
let v2881 = g_typename(v2871);
let v2882 = rt_concat(v2881, ";");
let v2883 = rt_concat(v2880, v2882);
g_declareType(p_t, v2883);
let v2884 = g_traceField(v2864, "val");
let v2885 = v2884;
let v2886 = g_cat("if (v->ok) { ", v2885, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v2871, v2886);
}
}
return v2871;
}
let v2887 = rt_eq(v2847, "List");
if (!v2887) {
v2887 = rt_eq(v2847, "Option"); }
if (v2887) {
g_requireToken(p_t, "<");
let v2889 = g_kindOf(p_t);
let v2890 = v2889;
g_closeType(p_t);
if (rt_eq(v2847, "Option")) {
let v2892 = g_optionKind(p_t, v2890);
return v2892;
}
let v2893 = g_listKind(p_t, v2890);
return v2893;
}
let v2894 = g_key("enum", v2847);
let v2895 = rt_lookup(p_t, v2894);
let v2896 = !rt_eq(v2895, "");
if (!v2896) {
v2896 = rt_eq(v2847, "IntFn"); }
if (v2896) {
return v2847;
}
let v2898 = g_scalarInt(v2847);
let v2899 = (!v2898);
if (v2899) {
v2899 = !rt_eq(v2847, "Bool"); }
let v2900 = v2899;
if (v2900) {
v2900 = !rt_eq(v2847, "Str"); }
let v2901 = v2900;
if (v2901) {
v2901 = !rt_eq(v2847, "Table"); }
let v2902 = v2901;
if (v2902) {
let v2903 = g_key("struct", v2847);
let v2904 = rt_lookup(p_t, v2903);
v2902 = rt_eq(v2904, ""); }
if (v2902) {
let v2906 = rt_concat("unknown type ", v2847);
g_error(p_t, v2906);
}
return v2847;
}
function g_parsingTemplate(p_t) {
let v2909 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v2909, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v2912 = g_parsingTemplate(p_t);
let v2913 = v2912;
if (v2913) {
let v2914 = rt_eq(p_expected, "Generic");
if (!v2914) {
v2914 = rt_eq(p_actual, "Generic"); }
v2913 = v2914; }
if (v2913) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v2917 = rt_concat("expected ", p_expected);
let v2918 = g_cat(v2917, ", got ", p_actual);
g_error(p_t, v2918);
}
}
function g_native(p_t) {
let v2921 = rt_lookup(p_t, "native");
return rt_eq(v2921, "yes");
}
function g_taskKind(p_t, p_k) {
let v2924 = rt_lookup(p_t, "web");
if (rt_eq(v2924, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v2926 = rt_concat("Task_", p_k);
let v2927 = v2926;
let v2928 = g_key("joined", v2927);
rt_put(p_t, v2928, p_k);
return v2927;
}
function g_isTask(p_k) {
let v2931 = rt_bytes(p_k);
let v2932 = (v2931>=5n);
if (v2932) {
let v2933 = rt_cut(p_k, 0n, 5n);
v2932 = rt_eq(v2933, "Task_"); }
return v2932;
}
function g_inFrame(p_t) {
let v2936 = g_native(p_t);
let v2937 = v2936;
if (v2937) {
let v2938 = rt_lookup(p_t, "suspends");
v2937 = rt_eq(v2938, "yes"); }
return v2937;
}
function g_typename(p_k) {
let v2941 = g_isTask(p_k);
if (v2941) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v2944 = rt_bytes(p_k);
let v2945 = (v2944>=4n);
if (v2945) {
let v2946 = rt_cut(p_k, 0n, 4n);
v2945 = rt_eq(v2946, "Vec_"); }
if (v2945) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v2949 = g_scalarInt(p_k);
let v2950 = v2949;
if (!v2950) {
let v2951 = g_floating(p_k);
v2950 = v2951; }
let v2952 = v2950;
if (!v2952) {
v2952 = rt_eq(p_k, "Ints"); }
let v2953 = v2952;
if (!v2953) {
v2953 = rt_eq(p_k, "Bool"); }
let v2954 = v2953;
if (!v2954) {
v2954 = rt_eq(p_k, "Str"); }
let v2955 = v2954;
if (!v2955) {
v2955 = rt_eq(p_k, "Table"); }
if (v2955) {
return p_k;
}
let v2957 = rt_concat("R_", p_k);
return v2957;
}
function g_localSlot(p_t, p_k, p_id) {
let v2960 = g_inFrame(p_t);
if ((!v2960)) {
return p_id;
}
let v2962 = g_typename(p_k);
let v2963 = rt_concat(p_id, "; ");
let v2964 = g_cat(v2962, " ", v2963);
let v2965 = v2964;
let v2966 = rt_lookup(p_t, "slots");
let v2967 = rt_concat(v2966, v2965);
rt_put(p_t, "slots", v2967);
let v2968 = rt_lookup(p_t, "traces");
let v2969 = g_traceField(p_k, p_id);
let v2970 = rt_concat(v2968, v2969);
rt_put(p_t, "traces", v2970);
let v2971 = rt_concat("f->", p_id);
return v2971;
}
function g_declaration(p_t, p_k, p_id) {
let v2974 = g_inFrame(p_t);
if (v2974) {
return p_id;
}
let v2976 = g_native(p_t);
if (v2976) {
let v2978 = g_typename(p_k);
let v2979 = g_cat(v2978, " ", p_id);
return v2979;
}
let v2980 = rt_concat("let ", p_id);
return v2980;
}
function g_emit(p_t, p_line) {
let v2983 = g_x64(p_t);
let v2984 = (!v2983);
if (v2984) {
let v2985 = g_parsingTemplate(p_t);
v2984 = (!v2985); }
if (v2984) {
let v2987 = rt_concat(p_line, "\n");
rt_pushText(p_t, v2987);
}
}
function g_managed(p_k) {
let v2990 = !rt_eq(p_k, "Unit");
if (v2990) {
let v2991 = g_scalarInt(p_k);
v2990 = (!v2991); }
let v2992 = v2990;
if (v2992) {
let v2993 = g_floating(p_k);
v2992 = (!v2993); }
let v2994 = v2992;
if (v2994) {
v2994 = !rt_eq(p_k, "Bool"); }
return v2994;
}
function g_traceField(p_k, p_field) {
let v2997 = g_managed(p_k);
if ((!v2997)) {
return "";
}
let v2999 = g_typename(p_k);
let v3000 = g_cat("rt_trace_", v2999, "(&v->");
let v3001 = g_cat(v3000, p_field, "); ");
return v3001;
}
function g_tracer(p_t, p_k, p_fields) {
let v3004 = g_typename(p_k);
let v3005 = v3004;
let v3006 = g_cat("static void rt_trace_", v3005, "(void *p) { ");
let v3007 = v3006;
let v3008 = g_cat(v3007, v3005, " *v = p; (void)v; ");
let v3009 = g_cat(v3008, p_fields, "}");
g_declareType(p_t, v3009);
}
function g_root(p_t, p_k, p_id) {
let v3012 = g_native(p_t);
let v3013 = v3012;
if (v3013) {
let v3014 = g_inFrame(p_t);
v3013 = (!v3014); }
let v3015 = v3013;
if (v3015) {
let v3016 = g_managed(p_k);
v3015 = v3016; }
if (v3015) {
let v3018 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v3019 = g_typename(p_k);
let v3020 = g_cat(v3018, v3019, ");");
g_emit(p_t, v3020);
}
}
function g_saveRoots(p_t) {
let v3023 = g_native(p_t);
if ((!v3023)) {
return "";
}
let v3025 = g_inFrame(p_t);
if (v3025) {
g_emit(p_t, "rt_collect();");
return "";
}
let v3027 = g_fresh(p_t);
let v3028 = v3027;
let v3029 = g_cat("size_t ", v3028, " = rt_checkpoint();");
g_emit(p_t, v3029);
return v3028;
}
function g_restoreRoots(p_t, p_id) {
let v3032 = g_native(p_t);
let v3033 = v3032;
if (v3033) {
let v3034 = g_inFrame(p_t);
v3033 = (!v3034); }
if (v3033) {
let v3036 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v3036);
}
}
function g_declareType(p_t, p_definition) {
let v3039 = rt_lookup(p_t, "types");
let v3040 = g_cat(v3039, p_definition, "\n");
rt_put(p_t, "types", v3040);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v3043 = g_key("fn", p_name);
let v3044 = rt_lookup(p_t, v3043);
if (!rt_eq(v3044, "")) {
let v3046 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3046);
}
let v3047 = g_key("fn", p_name);
rt_put(p_t, v3047, p_result);
let v3048 = g_key("params", p_name);
rt_put(p_t, v3048, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v3051 = g_key("builtin", p_name);
rt_put(p_t, v3051, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v3054 = g_key("uses", p_name);
let v3055 = rt_lookup(p_t, v3054);
let v3056 = rt_eq(v3055, "");
if (!v3056) {
let v3057 = g_key("module", p_name);
let v3058 = rt_lookup(p_t, v3057);
v3056 = !rt_eq(v3058, ""); }
let v3059 = v3056;
if (!v3059) {
let v3060 = g_key("struct", p_name);
let v3061 = rt_lookup(p_t, v3060);
v3059 = !rt_eq(v3061, ""); }
if (v3059) {
return p_n;
}
let v3063 = p_host;
if (v3063) {
let v3064 = rt_lookup(p_t, "web");
v3063 = rt_eq(v3064, "yes"); }
if (v3063) {
let v3066 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v3066);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
if (rt_eq(p_name, "lists")) {
rt_put(p_t, "standardLists", "yes");
}
let v3069 = g_cat("selfhost/std/", p_name, ".gran");
let v3070 = v3069;
let v3071 = g_kit(p_t, v3070);
g_lex(p_t, v3070, v3071);
let v3072 = g_key("module", p_name);
rt_put(p_t, v3072, "yes");
let v3073 = rt_concat(p_name, "::");
let v3074 = g_scan(p_t, v3070, v3073, p_n, false);
return v3074;
}
function g_standardLibrary(p_t, p_start) {
let v3077 = g_standard(p_t, "redis", p_start, true);
let v3078 = v3077;
let v3079 = g_standard(p_t, "async_redis", v3078, true);
v3078 = v3079;
let v3080 = g_standard(p_t, "channel", v3078, true);
v3078 = v3080;
let v3081 = g_standard(p_t, "parallel", v3078, true);
v3078 = v3081;
let v3082 = g_standard(p_t, "desktop", v3078, true);
v3078 = v3082;
let v3083 = g_standard(p_t, "async_io", v3078, true);
v3078 = v3083;
let v3084 = g_standard(p_t, "ws", v3078, true);
v3078 = v3084;
let v3085 = g_standard(p_t, "http_stream", v3078, true);
v3078 = v3085;
let v3086 = rt_hasKey(p_t, "freestanding");
if (v3086) {
let v3088 = g_standard(p_t, "https", v3078, true);
v3078 = v3088;
}
let v3089 = g_standard(p_t, "server", v3078, true);
v3078 = v3089;
let v3090 = g_standard(p_t, "network", v3078, true);
v3078 = v3090;
let v3091 = g_standard(p_t, "sql", v3078, true);
v3078 = v3091;
let v3092 = g_standard(p_t, "kv", v3078, true);
v3078 = v3092;
let v3093 = g_standard(p_t, "sqlite", v3078, true);
v3078 = v3093;
let v3094 = g_standard(p_t, "streams", v3078, true);
v3078 = v3094;
let v3095 = g_standard(p_t, "json", v3078, false);
v3078 = v3095;
let v3096 = g_standard(p_t, "csv", v3078, false);
v3078 = v3096;
let v3097 = g_standard(p_t, "http", v3078, true);
v3078 = v3097;
let v3098 = g_standard(p_t, "files", v3078, true);
v3078 = v3098;
let v3099 = g_standard(p_t, "console", v3078, true);
v3078 = v3099;
let v3100 = g_standard(p_t, "lists", v3078, false);
v3078 = v3100;
let v3101 = g_standard(p_t, "numbers", v3078, false);
v3078 = v3101;
let v3102 = g_standard(p_t, "algorithms", v3078, false);
v3078 = v3102;
let v3103 = g_standard(p_t, "structures", v3078, false);
v3078 = v3103;
let v3104 = g_standard(p_t, "graphs", v3078, false);
v3078 = v3104;
let v3105 = g_standard(p_t, "strings", v3078, false);
return v3105;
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
let v3108 = rt_lookup(p_t, "web");
if (rt_eq(v3108, "yes")) {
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
let v3111 = rt_hasKey(p_t, "freestanding");
if (v3111) {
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
let v3115 = g_key("struct", p_name);
let v3116 = rt_lookup(p_t, v3115);
let v3117 = !rt_eq(v3116, "");
if (!v3117) {
let v3118 = g_key("enum", p_name);
let v3119 = rt_lookup(p_t, v3118);
v3117 = !rt_eq(v3119, ""); }
let v3120 = v3117;
if (!v3120) {
let v3121 = g_key("module", p_name);
let v3122 = rt_lookup(p_t, v3121);
v3120 = !rt_eq(v3122, ""); }
if (v3120) {
g_error(p_t, "duplicate type name");
}
let v3124 = rt_eq(p_name, "Option");
if (!v3124) {
v3124 = rt_eq(p_name, "IntFn"); }
let v3125 = v3124;
if (!v3125) {
v3125 = rt_eq(p_name, "Some"); }
let v3126 = v3125;
if (!v3126) {
v3126 = rt_eq(p_name, "None"); }
let v3127 = v3126;
if (!v3127) {
let v3128 = rt_bytes(p_name);
let v3129 = (v3128>=4n);
if (v3129) {
let v3130 = rt_cut(p_name, 0n, 4n);
let v3131 = rt_eq(v3130, "Vec_");
if (!v3131) {
let v3132 = rt_cut(p_name, 0n, 4n);
v3131 = rt_eq(v3132, "Opt_"); }
v3129 = v3131; }
v3127 = v3129; }
if (v3127) {
g_error(p_t, "reserved type name");
}
let v3134 = rt_eq(p_name, "Task");
if (!v3134) {
let v3135 = g_isTask(p_name);
v3134 = v3135; }
let v3136 = v3134;
if (!v3136) {
v3136 = rt_eq(p_name, "Generic"); }
let v3137 = v3136;
if (!v3137) {
v3137 = rt_eq(p_name, "Result"); }
let v3138 = v3137;
if (!v3138) {
v3138 = rt_eq(p_name, "Ok"); }
let v3139 = v3138;
if (!v3139) {
v3139 = rt_eq(p_name, "Err"); }
let v3140 = v3139;
if (!v3140) {
let v3141 = rt_bytes(p_name);
let v3142 = (v3141>=4n);
if (v3142) {
let v3143 = rt_cut(p_name, 0n, 4n);
v3142 = rt_eq(v3143, "Res_"); }
v3140 = v3142; }
let v3144 = v3140;
if (!v3144) {
let v3145 = g_floating(p_name);
v3144 = v3145; }
let v3146 = v3144;
if (!v3146) {
v3146 = rt_eq(p_name, "Float"); }
let v3147 = v3146;
if (!v3147) {
let v3148 = g_scalarInt(p_name);
v3147 = v3148; }
let v3149 = v3147;
if (!v3149) {
v3149 = rt_eq(p_name, "Ints"); }
let v3150 = v3149;
if (!v3150) {
v3150 = rt_eq(p_name, "List"); }
let v3151 = v3150;
if (!v3151) {
v3151 = rt_eq(p_name, "Str"); }
let v3152 = v3151;
if (!v3152) {
v3152 = rt_eq(p_name, "Bool"); }
let v3153 = v3152;
if (!v3153) {
v3153 = rt_eq(p_name, "Table"); }
let v3154 = v3153;
if (!v3154) {
v3154 = rt_eq(p_name, "Text"); }
let v3155 = v3154;
if (!v3155) {
v3155 = rt_eq(p_name, "String"); }
let v3156 = v3155;
if (!v3156) {
v3156 = rt_eq(p_name, "Unit"); }
if (v3156) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v3160 = g_identifier(p_t);
let v3161 = v3160;
g_typeNameAvailable(p_t, v3161);
g_requireToken(p_t, "{");
let v3162 = 0n;
let v3163 = true;
while (true) {
let v3164 = v3163;
if (v3164) {
let v3165 = g_peek(p_t);
v3164 = !rt_eq(v3165, "}"); }
if (!(v3164)) break;
let v3167 = g_identifier(p_t);
let v3168 = g_cat(v3161, "::", v3167);
let v3169 = g_key("case", v3168);
let v3170 = v3169;
let v3171 = rt_hasKey(p_t, v3170);
if (v3171) {
g_error(p_t, "duplicate enum variant");
}
let v3173 = rt_digits(v3162);
rt_put(p_t, v3170, v3173);
let v3174 = rt_add(v3162, 1n);
v3162 = v3174;
let v3175 = g_accept(p_t, ",");
v3163 = v3175;
}
g_requireToken(p_t, "}");
if ((v3162==0n)) {
g_error(p_t, "empty enum");
}
let v3177 = g_key("enum", v3161);
let v3178 = rt_digits(v3162);
rt_put(p_t, v3177, v3178);
let v3179 = g_native(p_t);
if (v3179) {
let v3181 = g_typename(v3161);
let v3182 = g_cat("typedef Int ", v3181, ";");
g_declareType(p_t, v3182);
g_tracer(p_t, v3161, "");
}
}
function g_record(p_t) {
let v3185 = g_identifier(p_t);
let v3186 = v3185;
g_typeNameAvailable(p_t, v3186);
g_requireToken(p_t, "{");
let v3187 = "";
let v3188 = "";
let v3189 = "";
let v3190 = "";
let v3191 = "";
let v3192 = true;
let v3193 = 8n;
let v3194 = true;
while (true) {
let v3195 = v3194;
if (v3195) {
let v3196 = g_peek(p_t);
v3195 = !rt_eq(v3196, "}"); }
if (!(v3195)) break;
let v3198 = g_identifier(p_t);
let v3199 = v3198;
g_requireToken(p_t, ":");
let v3200 = g_kindOf(p_t);
let v3201 = v3200;
let v3202 = g_key("field", v3186);
let v3203 = g_key(v3202, v3199);
let v3204 = v3203;
let v3205 = rt_lookup(p_t, v3204);
if (!rt_eq(v3205, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v3204, v3201);
let v3207 = g_x64(p_t);
if (v3207) {
let v3209 = rt_concat("disp:", v3204);
let v3210 = rt_digits(v3193);
rt_put(p_t, v3209, v3210);
let v3211 = rt_add(v3193, 8n);
v3193 = v3211;
}
let v3212 = rt_lookup(p_t, "web");
if (rt_eq(v3212, "yes")) {
let v3214 = !rt_eq(v3201, "Bool");
if (v3214) {
v3214 = !rt_eq(v3201, "Int"); }
let v3215 = v3214;
if (v3215) {
v3215 = !rt_eq(v3201, "Str"); }
if (v3215) {
v3192 = false;
}
if (!rt_eq(v3191, "")) {
let v3218 = rt_concat(v3191, ",");
v3191 = v3218;
}
let v3219 = g_cat("[\"", v3199, "\",");
let v3220 = g_cat("\"", v3201, "\"]");
let v3221 = g_cat(v3191, v3219, v3220);
v3191 = v3221;
}
let v3222 = g_cat(v3187, v3201, ":");
v3187 = v3222;
let v3223 = rt_concat("m_", v3199);
let v3224 = g_declaration(p_t, v3201, v3223);
let v3225 = g_cat(v3188, v3224, "; ");
v3188 = v3225;
let v3226 = g_native(p_t);
if (v3226) {
let v3228 = rt_concat("m_", v3199);
let v3229 = g_traceField(v3201, v3228);
let v3230 = rt_concat(v3189, v3229);
v3189 = v3230;
}
if (!rt_eq(v3190, "")) {
let v3232 = rt_concat(v3190, ",");
v3190 = v3232;
}
let v3233 = g_cat(v3190, "m_", v3199);
v3190 = v3233;
let v3234 = g_accept(p_t, ",");
v3194 = v3234;
}
g_requireToken(p_t, "}");
if (rt_eq(v3187, "")) {
g_error(p_t, "record requires fields");
}
let v3236 = v3192;
if (v3236) {
v3236 = !rt_eq(v3191, ""); }
if (v3236) {
let v3238 = g_key("wire", v3186);
let v3239 = g_cat("[", v3191, "]");
rt_put(p_t, v3238, v3239);
}
g_registerFn(p_t, v3186, v3186, v3187);
let v3240 = g_key("struct", v3186);
rt_put(p_t, v3240, "yes");
let v3241 = g_native(p_t);
if (v3241) {
let v3243 = g_cat("typedef struct { ", v3188, "} R_");
let v3244 = g_cat(v3243, v3186, ";");
g_declareType(p_t, v3244);
g_tracer(p_t, v3186, v3189);
}
else {
let v3246 = g_cat("function g_", v3186, "(");
let v3247 = g_cat("){return {", v3190, "};}");
let v3248 = g_cat(v3246, v3190, v3247);
g_emit(p_t, v3248);
}
}
function g_signature(p_t, p_name) {
let v3251 = g_key("fn", p_name);
let v3252 = rt_lookup(p_t, v3251);
if (!rt_eq(v3252, "")) {
let v3254 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3254);
}
g_requireToken(p_t, "(");
let v3255 = "";
let v3256 = "";
let v3257 = 0n;
let v3258 = g_accept(p_t, ")");
if ((!v3258)) {
let v3260 = true;
while (true) {
if (!(v3260)) break;
let v3262 = g_identifier(p_t);
let v3263 = v3262;
let v3264 = g_key("parameter", p_name);
let v3265 = g_key(v3264, v3263);
let v3266 = v3265;
let v3267 = rt_lookup(p_t, v3266);
if (!rt_eq(v3267, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v3269 = g_kindOf(p_t);
let v3270 = v3269;
rt_put(p_t, v3266, v3270);
let v3271 = g_key("param", p_name);
let v3272 = rt_digits(v3257);
let v3273 = g_key(v3271, v3272);
rt_put(p_t, v3273, v3263);
let v3274 = rt_add(v3257, 1n);
v3257 = v3274;
let v3275 = g_cat(v3255, v3270, ":");
v3255 = v3275;
if (!rt_eq(v3256, "")) {
let v3277 = rt_concat(v3256, ", ");
v3256 = v3277;
}
let v3278 = g_native(p_t);
if (v3278) {
let v3280 = g_typename(v3270);
let v3281 = g_cat(v3256, v3280, " ");
v3256 = v3281;
}
let v3282 = g_cat(v3256, "p_", v3263);
v3256 = v3282;
let v3283 = g_accept(p_t, ",");
v3260 = v3283;
}
g_requireToken(p_t, ")");
}
let v3284 = "Unit";
let v3285 = g_accept(p_t, "->");
if (v3285) {
let v3287 = g_kindOf(p_t);
v3284 = v3287;
}
g_registerFn(p_t, p_name, v3284, v3255);
let v3288 = g_key("arity", p_name);
let v3289 = rt_digits(v3257);
rt_put(p_t, v3288, v3289);
let v3290 = "function";
let v3291 = g_native(p_t);
if (v3291) {
let v3293 = g_typename(v3284);
v3290 = v3293;
let v3294 = g_key("async", p_name);
let v3295 = rt_lookup(p_t, v3294);
if (!rt_eq(v3295, "")) {
v3290 = "Future";
}
if (rt_eq(v3256, "")) {
v3256 = "void";
}
}
let v3298 = g_key("symbol", p_name);
let v3299 = rt_lookup(p_t, v3298);
let v3300 = g_cat(v3290, " ", v3299);
let v3301 = rt_concat(v3256, ")");
let v3302 = g_cat(v3300, "(", v3301);
return v3302;
}
function g_sibling(p_file, p_name) {
let v3305 = rt_bytes(p_file);
let v3306 = v3305;
while (true) {
let v3307 = (v3306>0n);
if (v3307) {
let v3308 = rt_sub(v3306, 1n);
let v3309 = rt_byteAt(p_file, v3308);
v3307 = (v3309!=47n); }
let v3310 = v3307;
if (v3310) {
let v3311 = rt_sub(v3306, 1n);
let v3312 = rt_byteAt(p_file, v3311);
v3310 = (v3312!=92n); }
if (!(v3310)) break;
let v3314 = rt_sub(v3306, 1n);
v3306 = v3314;
}
let v3315 = rt_cut(p_file, 0n, v3306);
let v3316 = g_cat(v3315, p_name, ".gran");
return v3316;
}
function g_interfaceDecl(p_t) {
let v3319 = g_identifier(p_t);
let v3320 = v3319;
let v3321 = g_key("interface", v3320);
let v3322 = v3321;
let v3323 = rt_lookup(p_t, v3322);
if (!rt_eq(v3323, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v3325 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v3326 = g_accept(p_t, "}");
if (!((!v3326))) break;
g_requireToken(p_t, "fn");
let v3328 = g_identifier(p_t);
let v3329 = v3328;
let v3330 = g_key(v3322, v3329);
let v3331 = v3330;
let v3332 = g_signature(p_t, v3331);
let v3333 = g_key("param", v3331);
let v3334 = g_key(v3333, "0");
let v3335 = rt_lookup(p_t, v3334);
let v3336 = !rt_eq(v3335, "self");
if (!v3336) {
let v3337 = g_key("parameter", v3331);
let v3338 = g_key(v3337, "self");
let v3339 = rt_lookup(p_t, v3338);
v3336 = !rt_eq(v3339, "Generic"); }
if (v3336) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v3341 = rt_digits(v3325);
let v3342 = g_key(v3322, v3341);
rt_put(p_t, v3342, v3329);
let v3343 = rt_add(v3325, 1n);
v3325 = v3343;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v3325==0n)) {
g_error(p_t, "empty interface");
}
let v3345 = rt_digits(v3325);
rt_put(p_t, v3322, v3345);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v3351 = g_key("param", p_name);
let v3352 = rt_digits(p_i);
let v3353 = g_key(v3351, v3352);
let v3354 = rt_lookup(p_t, v3353);
let v3355 = v3354;
let v3356 = g_key("parameter", p_name);
let v3357 = g_key(v3356, v3355);
let v3358 = rt_lookup(p_t, v3357);
return v3358;
}
function g_implementation(p_t, p_file, p_index) {
let v3361 = g_identifier(p_t);
let v3362 = v3361;
let v3363 = g_key("interface", v3362);
let v3364 = v3363;
let v3365 = rt_lookup(p_t, v3364);
if (rt_eq(v3365, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v3367 = g_identifier(p_t);
let v3368 = v3367;
let v3369 = g_key("struct", v3368);
let v3370 = rt_lookup(p_t, v3369);
if (rt_eq(v3370, "")) {
g_error(p_t, "impl requires a record");
}
let v3372 = g_key("impl", v3362);
let v3373 = g_key(v3372, v3368);
let v3374 = v3373;
let v3375 = rt_lookup(p_t, v3374);
if (!rt_eq(v3375, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v3377 = rt_concat(v3368, "::");
let v3378 = v3377;
g_requireToken(p_t, "{");
let v3379 = g_scan(p_t, p_file, v3378, p_index, true);
let v3380 = v3379;
g_requireToken(p_t, "}");
let v3381 = rt_lookup(p_t, v3364);
let v3382 = rt_number(v3381);
let v3383 = v3382;
let v3384 = rt_sub(v3380, p_index);
if ((v3384!=v3383)) {
g_error(p_t, "wrong method count");
}
let v3386 = rt_dictionary();
let v3387 = v3386;
let v3388 = p_index;
while (true) {
if (!((v3388<v3380))) break;
let v3390 = rt_digits(v3388);
let v3391 = g_key("function", v3390);
let v3392 = rt_lookup(p_t, v3391);
let v3393 = v3392;
rt_put(v3387, v3393, "yes");
let v3394 = rt_add(v3388, 1n);
v3388 = v3394;
}
let v3395 = 0n;
while (true) {
if (!((v3395<v3383))) break;
let v3397 = rt_digits(v3395);
let v3398 = g_key(v3364, v3397);
let v3399 = rt_lookup(p_t, v3398);
let v3400 = v3399;
let v3401 = g_key(v3364, v3400);
let v3402 = v3401;
let v3403 = rt_concat(v3378, v3400);
let v3404 = v3403;
let v3405 = rt_lookup(v3387, v3404);
if (rt_eq(v3405, "")) {
let v3407 = rt_concat("missing interface method ", v3404);
g_error(p_t, v3407);
}
let v3408 = g_key("generic", v3404);
let v3409 = rt_lookup(p_t, v3408);
if (!rt_eq(v3409, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v3411 = g_key("arity", v3402);
let v3412 = rt_lookup(p_t, v3411);
let v3413 = v3412;
let v3414 = g_key("arity", v3404);
let v3415 = rt_lookup(p_t, v3414);
if (!rt_eq(v3415, v3413)) {
let v3417 = rt_concat("wrong parameter count for ", v3404);
g_error(p_t, v3417);
}
let v3418 = 0n;
while (true) {
let v3419 = rt_number(v3413);
if (!((v3418<v3419))) break;
let v3421 = g_parameterKind(p_t, v3402, v3418);
let v3422 = g_concreteSelf(v3421, v3368);
let v3423 = g_parameterKind(p_t, v3404, v3418);
g_same(p_t, v3422, v3423);
let v3424 = rt_add(v3418, 1n);
v3418 = v3424;
}
let v3425 = g_key("fn", v3402);
let v3426 = rt_lookup(p_t, v3425);
let v3427 = g_concreteSelf(v3426, v3368);
let v3428 = g_key("fn", v3404);
let v3429 = rt_lookup(p_t, v3428);
g_same(p_t, v3427, v3429);
let v3430 = rt_add(v3395, 1n);
v3395 = v3430;
}
rt_put(p_t, v3374, "yes");
return v3380;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v3433 = p_index;
while (true) {
let v3434 = g_peek(p_t);
let v3435 = !rt_eq(v3434, "");
if (v3435) {
let v3436 = p_inlineBody;
if (v3436) {
let v3437 = g_peek(p_t);
v3436 = rt_eq(v3437, "}"); }
v3435 = (!v3436); }
if (!(v3435)) break;
let v3439 = rt_eq(p_space, "");
if (v3439) {
let v3440 = g_accept(p_t, "interface");
v3439 = v3440; }
if (v3439) {
g_interfaceDecl(p_t);
}
else {
let v3442 = rt_eq(p_space, "");
if (v3442) {
let v3443 = g_accept(p_t, "impl");
v3442 = v3443; }
if (v3442) {
let v3445 = g_implementation(p_t, p_file, v3433);
v3433 = v3445;
}
else {
let v3446 = g_accept(p_t, "mod");
if (v3446) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v3449 = g_identifier(p_t);
let v3450 = v3449;
let v3451 = g_key("module", v3450);
let v3452 = rt_lookup(p_t, v3451);
if (!rt_eq(v3452, "")) {
g_error(p_t, "duplicate module");
}
let v3454 = g_key("module", v3450);
rt_put(p_t, v3454, "yes");
let v3455 = rt_concat(v3450, "::");
let v3456 = v3455;
let v3457 = g_accept(p_t, ";");
if (v3457) {
let v3459 = rt_lookup(p_t, "pos");
let v3460 = v3459;
let v3461 = g_sibling(p_file, v3450);
let v3462 = v3461;
let v3463 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v3463)) {
let v3465 = rt_concat(v3450, ".gran");
v3462 = v3465;
}
let v3466 = g_key("dependency", v3450);
let v3467 = rt_hasKey(p_t, v3466);
if (v3467) {
let v3469 = g_key("dependencyFile", v3450);
let v3470 = rt_lookup(p_t, v3469);
v3462 = v3470;
let v3471 = g_key("dependency", v3450);
let v3472 = rt_lookup(p_t, v3471);
g_lex(p_t, v3462, v3472);
}
else {
if (rt_eq(p_file, v3462)) {
g_error(p_t, "cannot import current file");
}
let v3475 = rt_hasKey(p_t, "compilerSources");
if (v3475) {
let v3477 = g_kit(p_t, v3462);
g_lex(p_t, v3462, v3477);
}
else {
let v3479 = rt_readText(v3462);
g_lex(p_t, v3462, v3479);
}
}
let v3480 = g_scan(p_t, v3462, v3456, v3433, false);
v3433 = v3480;
rt_put(p_t, "pos", v3460);
}
else {
g_requireToken(p_t, "{");
let v3482 = g_scan(p_t, p_file, v3456, v3433, true);
v3433 = v3482;
g_requireToken(p_t, "}");
}
}
else {
let v3483 = rt_eq(p_space, "");
if (v3483) {
let v3484 = g_accept(p_t, "enum");
v3483 = v3484; }
if (v3483) {
g_enumeration(p_t);
}
else {
let v3486 = g_accept(p_t, "struct");
if (v3486) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v3490 = g_accept(p_t, "async");
let v3491 = v3490;
g_requireToken(p_t, "fn");
let v3492 = g_identifier(p_t);
let v3493 = rt_concat(p_space, v3492);
let v3494 = v3493;
if (v3491) {
let v3496 = rt_lookup(p_t, "web");
if (rt_eq(v3496, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v3498 = g_key("async", v3494);
rt_put(p_t, v3498, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v3499 = rt_eq(v3494, "Some");
if (!v3499) {
v3499 = rt_eq(v3494, "None"); }
let v3500 = v3499;
if (!v3500) {
v3500 = rt_eq(v3494, "print"); }
let v3501 = v3500;
if (!v3501) {
v3501 = rt_eq(v3494, "Ok"); }
let v3502 = v3501;
if (!v3502) {
v3502 = rt_eq(v3494, "Err"); }
if (v3502) {
g_error(p_t, "reserved function name");
}
let v3504 = rt_digits(v3433);
let v3505 = rt_concat("module_fn_", v3504);
let v3506 = v3505;
if (rt_eq(p_space, "")) {
let v3508 = rt_concat("g_", v3494);
v3506 = v3508;
}
let v3509 = g_key("symbol", v3494);
rt_put(p_t, v3509, v3506);
let v3510 = g_key("space", v3494);
rt_put(p_t, v3510, p_space);
let v3511 = g_accept(p_t, "<");
let v3512 = v3511;
if (v3512) {
let v3514 = g_identifier(p_t);
let v3515 = v3514;
rt_put(p_t, "typeVar", v3515);
rt_put(p_t, "concrete", "Generic");
let v3516 = g_key("generic", v3494);
rt_put(p_t, v3516, v3515);
let v3517 = g_accept(p_t, ":");
if (v3517) {
let v3519 = g_identifier(p_t);
let v3520 = v3519;
let v3521 = g_key("interface", v3520);
let v3522 = rt_lookup(p_t, v3521);
if (rt_eq(v3522, "")) {
g_error(p_t, "unknown interface bound");
}
let v3524 = g_key("constraint", v3494);
rt_put(p_t, v3524, v3520);
}
g_requireToken(p_t, ">");
let v3525 = g_key("template", v3494);
let v3526 = rt_lookup(p_t, "pos");
rt_put(p_t, v3525, v3526);
}
let v3527 = g_signature(p_t, v3494);
let v3528 = v3527;
rt_put(p_t, "typeVar", "");
if (v3512) {
let v3530 = g_key("param", v3494);
let v3531 = g_key(v3530, "0");
let v3532 = rt_lookup(p_t, v3531);
let v3533 = v3532;
let v3534 = g_key("parameter", v3494);
let v3535 = g_key(v3534, v3533);
let v3536 = rt_lookup(p_t, v3535);
if (!rt_eq(v3536, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v3538 = rt_digits(v3433);
let v3539 = g_key("function", v3538);
rt_put(p_t, v3539, v3494);
let v3540 = g_key("header", v3494);
rt_put(p_t, v3540, v3528);
let v3541 = g_key("body", v3494);
let v3542 = rt_lookup(p_t, "pos");
rt_put(p_t, v3541, v3542);
let v3543 = g_native(p_t);
let v3544 = v3543;
if (v3544) {
v3544 = (!v3512); }
if (v3544) {
let v3546 = rt_lookup(p_t, "prototypes");
let v3547 = g_cat(v3546, v3528, ";\n");
rt_put(p_t, "prototypes", v3547);
}
let v3548 = rt_add(v3433, 1n);
v3433 = v3548;
g_requireToken(p_t, "{");
let v3549 = 1n;
while (true) {
if (!((v3549>0n))) break;
let v3551 = g_take(p_t);
let v3552 = v3551;
if (rt_eq(v3552, "{")) {
let v3554 = rt_add(v3549, 1n);
v3549 = v3554;
}
if (rt_eq(v3552, "}")) {
let v3556 = rt_sub(v3549, 1n);
v3549 = v3556;
}
}
}
}
}
}
}
}
return v3433;
}
function g_fresh(p_t) {
let v3559 = rt_lookup(p_t, "counter");
let v3560 = rt_number(v3559);
let v3561 = rt_add(v3560, 1n);
let v3562 = rt_digits(v3561);
let v3563 = v3562;
rt_put(p_t, "counter", v3563);
let v3564 = rt_concat("v", v3563);
return v3564;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v3567 = rt_lookup(p_t, "scope");
let v3568 = g_key(v3567, p_name);
let v3569 = v3568;
let v3570 = rt_lookup(p_t, v3569);
if (!rt_eq(v3570, "")) {
let v3572 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v3572);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v3569, p_code);
let v3574 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v3574, "")) {
let v3576 = rt_lookup(p_t, "scope");
let v3577 = g_key("visible", v3576);
let v3578 = v3577;
let v3579 = rt_lookup(p_t, v3578);
let v3580 = g_cat("[\"", p_name, "\"]:");
let v3581 = rt_concat(p_code, ",");
let v3582 = g_cat(v3579, v3580, v3581);
rt_put(p_t, v3578, v3582);
}
let v3583 = g_key("kind", p_code);
rt_put(p_t, v3583, p_k);
if (p_mutable) {
let v3585 = g_key("mut", p_code);
rt_put(p_t, v3585, "yes");
}
else {
let v3587 = g_key("mut", p_code);
rt_put(p_t, v3587, "");
}
}
function g_findBinding(p_t, p_name) {
let v3590 = rt_lookup(p_t, "scope");
let v3591 = v3590;
while (true) {
if (!(!rt_eq(v3591, ""))) break;
let v3593 = g_key(v3591, p_name);
let v3594 = rt_lookup(p_t, v3593);
let v3595 = v3594;
if (!rt_eq(v3595, "")) {
return v3595;
}
let v3597 = g_key("parent", v3591);
let v3598 = rt_lookup(p_t, v3597);
v3591 = v3598;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v3601 = g_findBinding(p_t, p_name);
let v3602 = v3601;
if (rt_eq(v3602, "")) {
let v3604 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v3604);
}
let v3605 = g_key("kind", v3602);
let v3606 = rt_lookup(p_t, v3605);
let v3607 = v3606;
let v3608 = g_x64(p_t);
let v3609 = v3608;
if (v3609) {
v3609 = rt_eq(v3602, "arg"); }
if (v3609) {
let v3611 = g_Expr("Int", "-16(%rbp)");
return v3611;
}
let v3612 = rt_lookup(p_t, "lambda");
let v3613 = !rt_eq(v3612, "");
if (v3613) {
v3613 = !rt_eq(v3602, "arg"); }
if (v3613) {
g_same(p_t, "Int", v3607);
let v3615 = rt_lookup(p_t, "captureCount");
let v3616 = v3615;
let v3617 = g_x64(p_t);
if (v3617) {
let v3619 = rt_lookup(p_t, "captures");
let v3620 = v3619;
if (!rt_eq(v3620, "")) {
let v3622 = rt_concat(v3620, ", ");
v3620 = v3622;
}
let v3623 = rt_concat(v3620, v3602);
rt_put(p_t, "captures", v3623);
let v3624 = rt_number(v3616);
let v3625 = rt_add(v3624, 1n);
let v3626 = rt_digits(v3625);
rt_put(p_t, "captureCount", v3626);
let v3627 = module_fn_29(p_t, "Int", v3616);
let v3628 = v3627;
let v3629 = rt_concat("-24(%rbp), ", v3628.m_code);
let v3630 = module_fn_41(p_t, "Int", "gran_index", v3629);
return v3630;
}
let v3631 = rt_lookup(p_t, "captures");
let v3632 = g_cat(v3631, ",", v3602);
rt_put(p_t, "captures", v3632);
let v3633 = rt_number(v3616);
let v3634 = rt_add(v3633, 1n);
let v3635 = rt_digits(v3634);
rt_put(p_t, "captureCount", v3635);
let v3636 = g_cat("env[", v3616, "]");
let v3637 = g_Expr(v3607, v3636);
return v3637;
}
let v3638 = g_Expr(v3607, v3602);
return v3638;
}
function g_storeTemp(p_t, p_k, p_code) {
let v3641 = g_x64(p_t);
if (v3641) {
g_error(p_t, "unsupported x64 expression");
}
let v3643 = rt_lookup(p_t, "lambda");
if (!rt_eq(v3643, "")) {
let v3645 = g_Expr(p_k, p_code);
return v3645;
}
if (rt_eq(p_k, "Unit")) {
let v3647 = rt_concat(p_code, ";");
g_emit(p_t, v3647);
let v3648 = g_Expr("Unit", "");
return v3648;
}
let v3649 = g_fresh(p_t);
let v3650 = g_localSlot(p_t, p_k, v3649);
let v3651 = v3650;
let v3652 = g_declaration(p_t, p_k, v3651);
let v3653 = rt_concat(p_code, ";");
let v3654 = g_cat(v3652, " = ", v3653);
g_emit(p_t, v3654);
g_root(p_t, p_k, v3651);
let v3655 = g_Expr(p_k, v3651);
return v3655;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v3658 = g_native(p_t);
if (v3658) {
let v3660 = g_typename(p_k);
let v3661 = g_cat("(", v3660, "){");
let v3662 = v3661;
if (p_ok) {
let v3664 = rt_concat(v3662, ".ok=true,.val=");
let v3665 = g_cat(v3664, p_value, "}");
return v3665;
}
let v3666 = rt_concat(v3662, ".ok=false,.err=");
let v3667 = g_cat(v3666, p_value, "}");
return v3667;
}
if (p_ok) {
let v3669 = g_cat("({ok:true,val:", p_value, "})");
return v3669;
}
let v3670 = g_cat("({ok:false,err:", p_value, "})");
return v3670;
}
function g_specialize(p_t, p_name, p_k) {
let v3673 = g_key("generic", p_name);
let v3674 = rt_lookup(p_t, v3673);
let v3675 = v3674;
if (rt_eq(v3675, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v3678 = g_key("constraint", p_name);
let v3679 = rt_lookup(p_t, v3678);
let v3680 = v3679;
let v3681 = !rt_eq(v3680, "");
if (v3681) {
let v3682 = g_key("impl", v3680);
let v3683 = g_key(v3682, p_k);
let v3684 = rt_lookup(p_t, v3683);
v3681 = rt_eq(v3684, ""); }
if (v3681) {
let v3686 = g_cat(p_k, " does not implement ", v3680);
g_error(p_t, v3686);
}
let v3687 = g_key(p_name, p_k);
let v3688 = v3687;
let v3689 = g_key("fn", v3688);
let v3690 = rt_lookup(p_t, v3689);
if (!rt_eq(v3690, "")) {
return v3688;
}
let v3692 = rt_lookup(p_t, "count");
let v3693 = v3692;
let v3694 = rt_lookup(p_t, "pos");
let v3695 = v3694;
let v3696 = rt_lookup(p_t, "typeVar");
let v3697 = v3696;
let v3698 = rt_lookup(p_t, "concrete");
let v3699 = v3698;
rt_put(p_t, "typeVar", v3675);
rt_put(p_t, "concrete", p_k);
let v3700 = g_key("template", p_name);
let v3701 = rt_lookup(p_t, v3700);
rt_put(p_t, "pos", v3701);
let v3702 = g_key("symbol", v3688);
let v3703 = rt_concat("instance_", v3693);
rt_put(p_t, v3702, v3703);
let v3704 = g_key("async", v3688);
let v3705 = g_key("async", p_name);
let v3706 = rt_lookup(p_t, v3705);
rt_put(p_t, v3704, v3706);
let v3707 = g_signature(p_t, v3688);
let v3708 = v3707;
let v3709 = g_key("function", v3693);
rt_put(p_t, v3709, v3688);
let v3710 = g_key("header", v3688);
rt_put(p_t, v3710, v3708);
let v3711 = g_key("body", v3688);
let v3712 = rt_lookup(p_t, "pos");
rt_put(p_t, v3711, v3712);
let v3713 = g_key("space", v3688);
let v3714 = g_key("space", p_name);
let v3715 = rt_lookup(p_t, v3714);
rt_put(p_t, v3713, v3715);
let v3716 = g_key("substitution", v3688);
rt_put(p_t, v3716, v3675);
let v3717 = g_key("actual", v3688);
rt_put(p_t, v3717, p_k);
let v3718 = rt_number(v3693);
let v3719 = rt_add(v3718, 1n);
let v3720 = rt_digits(v3719);
rt_put(p_t, "count", v3720);
let v3721 = g_native(p_t);
if (v3721) {
let v3723 = rt_lookup(p_t, "prototypes");
let v3724 = g_cat(v3723, v3708, ";\n");
rt_put(p_t, "prototypes", v3724);
}
rt_put(p_t, "typeVar", v3697);
rt_put(p_t, "concrete", v3699);
rt_put(p_t, "pos", v3695);
return v3688;
}
function g_showTypes(p_types) {
let v3727 = rt_dictionary();
let v3728 = v3727;
let v3729 = 0n;
let v3730 = 0n;
while (true) {
let v3731 = rt_bytes(p_types);
if (!((v3730<v3731))) break;
let v3733 = rt_byteAt(p_types, v3730);
if ((v3733==58n)) {
if ((v3729!=0n)) {
rt_pushText(v3728, ", ");
}
let v3736 = rt_cut(p_types, v3729, v3730);
rt_pushText(v3728, v3736);
let v3737 = rt_add(v3730, 1n);
v3729 = v3737;
}
let v3738 = rt_add(v3730, 1n);
v3730 = v3738;
}
let v3739 = rt_finish(v3728);
let v3740 = g_cat("(", v3739, ")");
return v3740;
}
function g_arithmeticBody(p_t, p_name, p_param) {
let v3743 = g_key("body", p_name);
let v3744 = rt_lookup(p_t, v3743);
let v3745 = v3744;
let v3746 = rt_eq(v3745, "");
if (!v3746) {
v3746 = rt_eq(p_param, ""); }
if (v3746) {
return false;
}
let v3748 = rt_number(v3745);
let v3749 = rt_add(v3748, 1n);
let v3750 = v3749;
let v3751 = rt_digits(v3750);
let v3752 = rt_lookup(p_t, v3751);
if (!rt_eq(v3752, "return")) {
return false;
}
let v3754 = rt_add(v3750, 1n);
let v3755 = v3754;
while (true) {
let v3756 = rt_add(v3750, 14n);
if (!((v3755<v3756))) break;
let v3758 = rt_digits(v3755);
let v3759 = rt_lookup(p_t, v3758);
let v3760 = v3759;
if (rt_eq(v3760, ";")) {
let v3762 = rt_add(v3755, 1n);
let v3763 = rt_digits(v3762);
let v3764 = rt_lookup(p_t, v3763);
return rt_eq(v3764, "}");
}
let v3765 = !rt_eq(v3760, p_param);
if (v3765) {
v3765 = !rt_eq(v3760, "+"); }
let v3766 = v3765;
if (v3766) {
v3766 = !rt_eq(v3760, "-"); }
let v3767 = v3766;
if (v3767) {
v3767 = !rt_eq(v3760, "*"); }
let v3768 = v3767;
if (v3768) {
v3768 = !rt_eq(v3760, "/"); }
let v3769 = v3768;
if (v3769) {
v3769 = !rt_eq(v3760, "%"); }
if (v3769) {
let v3771 = rt_bytes(v3760);
if ((v3771==0n)) {
return false;
}
let v3773 = 0n;
while (true) {
let v3774 = rt_bytes(v3760);
if (!((v3773<v3774))) break;
let v3776 = rt_byteAt(v3760, v3773);
let v3777 = (v3776<48n);
if (!v3777) {
let v3778 = rt_byteAt(v3760, v3773);
v3777 = (v3778>57n); }
if (v3777) {
return false;
}
let v3780 = rt_add(v3773, 1n);
v3773 = v3780;
}
}
let v3781 = rt_add(v3755, 1n);
v3755 = v3781;
}
return false;
}
function g_inlineArithmetic(p_t, p_name, p_param, p_value) {
let v3784 = rt_lookup(p_t, "pos");
let v3785 = v3784;
let v3786 = rt_lookup(p_t, "scope");
let v3787 = v3786;
let v3788 = g_key("mut", p_value);
let v3789 = rt_lookup(p_t, v3788);
let v3790 = v3789;
let v3791 = g_fresh(p_t);
rt_put(p_t, "scope", v3791);
g_bind(p_t, p_param, "Int", p_value, false);
let v3792 = g_key("body", p_name);
let v3793 = rt_lookup(p_t, v3792);
let v3794 = rt_number(v3793);
let v3795 = rt_add(v3794, 2n);
let v3796 = rt_digits(v3795);
rt_put(p_t, "pos", v3796);
let v3797 = g_expression(p_t, 1n);
let v3798 = v3797;
rt_put(p_t, "pos", v3785);
rt_put(p_t, "scope", v3787);
let v3799 = g_key("mut", p_value);
rt_put(p_t, v3799, v3790);
return v3798;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v3802 = "";
let v3803 = "";
let v3804 = p_receiver.m_kind;
if (!rt_eq(v3804, "")) {
let v3806 = rt_concat(v3804, ":");
v3802 = v3806;
v3803 = p_receiver.m_code;
}
let v3807 = "";
let v3808 = g_accept(p_t, ")");
if ((!v3808)) {
let v3810 = true;
while (true) {
if (!(v3810)) break;
let v3812 = g_expression(p_t, 1n);
let v3813 = v3812;
if (!rt_eq(v3804, "")) {
v3807 = v3813.m_code;
}
if (rt_eq(v3813.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v3804, "")) {
v3804 = v3813.m_kind;
}
if (!rt_eq(v3803, "")) {
let v3818 = rt_concat(v3803, ", ");
v3803 = v3818;
}
let v3819 = rt_concat(v3803, v3813.m_code);
v3803 = v3819;
let v3820 = g_cat(v3802, v3813.m_kind, ":");
v3802 = v3820;
let v3821 = g_accept(p_t, ",");
v3810 = v3821;
}
g_requireToken(p_t, ")");
}
let v3822 = g_parsingTemplate(p_t);
if (v3822) {
let v3824 = g_Expr("Generic", "");
return v3824;
}
let v3825 = rt_lookup(p_t, "lambda");
if (!rt_eq(v3825, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v3827 = g_findBinding(p_t, p_original);
let v3828 = v3827;
let v3829 = !rt_eq(v3828, "");
if (v3829) {
let v3830 = g_key("kind", v3828);
let v3831 = rt_lookup(p_t, v3830);
v3829 = rt_eq(v3831, "IntFn"); }
if (v3829) {
g_same(p_t, "Int:", v3802);
let v3833 = g_x64(p_t);
if (v3833) {
let v3835 = g_cat(v3828, ", ", v3803);
let v3836 = module_fn_41(p_t, "Int", "gran_apply", v3835);
return v3836;
}
let v3837 = g_cat("rt_apply(", v3828, ", ");
let v3838 = g_cat(v3837, v3803, ")");
let v3839 = g_storeTemp(p_t, "Int", v3838);
return v3839;
}
if (rt_eq(p_original, "Some")) {
let v3841 = rt_eq(v3804, "");
if (!v3841) {
let v3842 = rt_concat(v3804, ":");
v3841 = !rt_eq(v3802, v3842); }
if (v3841) {
g_error(p_t, "Some expects one value");
}
let v3844 = g_optionKind(p_t, v3804);
let v3845 = v3844;
let v3846 = g_x64(p_t);
if (v3846) {
let v3848 = module_fn_46(p_t, v3845, v3804, v3803, true);
return v3848;
}
let v3849 = g_variant(p_t, v3845, true, v3803);
let v3850 = g_storeTemp(p_t, v3845, v3849);
return v3850;
}
let v3851 = rt_lookup(p_t, "web");
let v3852 = rt_eq(v3851, "yes");
if (v3852) {
let v3853 = rt_eq(p_original, "ui::decode");
if (!v3853) {
v3853 = rt_eq(p_original, "ui::post"); }
let v3854 = v3853;
if (!v3854) {
v3854 = rt_eq(p_original, "ui::int"); }
v3852 = v3854; }
if (v3852) {
let v3856 = rt_concat("Res_", v3804);
let v3857 = v3856;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v3802);
rt_put(p_t, "payload:Res_Int", "Int");
let v3859 = g_cat("rt_wireInt(", v3803, ")");
let v3860 = g_storeTemp(p_t, "Res_Int", v3859);
return v3860;
}
let v3861 = g_key("wire", v3804);
let v3862 = rt_lookup(p_t, v3861);
let v3863 = v3862;
if (rt_eq(v3863, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v3865 = g_cat(v3863, ", ", v3803);
let v3866 = v3865;
if (rt_eq(p_original, "ui::post")) {
let v3868 = rt_concat(v3804, ":Str:Str:");
g_same(p_t, v3868, v3802);
let v3869 = g_cat("rt_wirePost(", v3866, ")");
let v3870 = g_storeTemp(p_t, "Unit", v3869);
return v3870;
}
let v3871 = rt_concat(v3804, ":Str:");
g_same(p_t, v3871, v3802);
let v3872 = g_key("payload", v3857);
rt_put(p_t, v3872, v3804);
let v3873 = g_cat("rt_wireDecode(", v3866, ")");
let v3874 = g_storeTemp(p_t, v3857, v3873);
return v3874;
}
let v3875 = g_key("element", v3804);
let v3876 = rt_lookup(p_t, v3875);
let v3877 = v3876;
let v3878 = !rt_eq(v3877, "");
if (v3878) {
let v3879 = rt_eq(p_original, "len");
if (!v3879) {
v3879 = rt_eq(p_original, "append"); }
let v3880 = v3879;
if (!v3880) {
v3880 = rt_eq(p_original, "index"); }
v3878 = v3880; }
if (v3878) {
if (rt_eq(p_original, "len")) {
let v3883 = rt_concat(v3804, ":");
g_same(p_t, v3883, v3802);
let v3884 = g_x64(p_t);
if (v3884) {
let v3886 = module_fn_41(p_t, "Int", "gran_len", v3803);
return v3886;
}
let v3887 = g_native(p_t);
if (v3887) {
let v3889 = rt_concat(v3803, ".size");
let v3890 = g_Expr("Int", v3889);
return v3890;
}
let v3891 = g_cat("rt_len(", v3803, ")");
let v3892 = g_storeTemp(p_t, "Int", v3891);
return v3892;
}
if (rt_eq(p_original, "index")) {
let v3894 = rt_concat(v3804, ":Int:");
g_same(p_t, v3894, v3802);
let v3895 = g_x64(p_t);
if (v3895) {
let v3897 = module_fn_41(p_t, v3877, "gran_index", v3803);
return v3897;
}
let v3898 = g_vectorIndex(p_t, v3877, v3803);
return v3898;
}
let v3899 = rt_concat(v3877, ":");
let v3900 = g_cat(v3804, ":", v3899);
g_same(p_t, v3900, v3802);
let v3901 = g_x64(p_t);
if (v3901) {
let v3903 = module_fn_41(p_t, v3804, "gran_append", v3803);
return v3903;
}
let v3904 = g_native(p_t);
if ((!v3904)) {
let v3906 = g_cat("rt_append(", v3803, ")");
let v3907 = g_storeTemp(p_t, v3804, v3906);
return v3907;
}
let v3908 = rt_bytes(v3803);
let v3909 = rt_bytes(v3807);
let v3910 = rt_sub(v3908, v3909);
let v3911 = rt_sub(v3910, 2n);
let v3912 = rt_cut(v3803, 0n, v3911);
let v3913 = v3912;
let v3914 = g_typename(v3877);
let v3915 = g_cat("(", v3914, "[]){");
let v3916 = v3915;
let v3917 = g_cat("rt_extend(", v3913, ", ");
let v3918 = rt_concat(v3807, "})");
let v3919 = g_cat(v3917, v3916, v3918);
let v3920 = g_storeTemp(p_t, v3804, v3919);
return v3920;
}
let v3921 = g_specialize(p_t, p_original, v3804);
let v3922 = v3921;
let v3923 = rt_eq(v3922, "Ok");
if (!v3923) {
v3923 = rt_eq(v3922, "Err"); }
if (v3923) {
let v3925 = rt_lookup(p_t, "return");
let v3926 = v3925;
let v3927 = g_key("payload", v3926);
let v3928 = rt_lookup(p_t, v3927);
let v3929 = v3928;
if (rt_eq(v3929, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v3922, "Ok")) {
let v3932 = rt_concat(v3929, ":");
g_same(p_t, v3932, v3802);
}
else {
g_same(p_t, "Str:", v3802);
}
let v3934 = g_x64(p_t);
if (v3934) {
let v3936 = module_fn_46(p_t, v3926, v3804, v3803, rt_eq(v3922, "Ok"));
return v3936;
}
let v3937 = g_variant(p_t, v3926, rt_eq(v3922, "Ok"), v3803);
let v3938 = g_storeTemp(p_t, v3926, v3937);
return v3938;
}
if (rt_eq(v3922, "print")) {
let v3940 = !rt_eq(v3802, "F32:");
if (v3940) {
v3940 = !rt_eq(v3802, "F64:"); }
let v3941 = v3940;
if (v3941) {
v3941 = !rt_eq(v3802, "Int:"); }
let v3942 = v3941;
if (v3942) {
v3942 = !rt_eq(v3802, "UInt:"); }
let v3943 = v3942;
if (v3943) {
v3943 = !rt_eq(v3802, "Byte:"); }
let v3944 = v3943;
if (v3944) {
v3944 = !rt_eq(v3802, "Str:"); }
let v3945 = v3944;
if (v3945) {
v3945 = !rt_eq(v3802, "Bool:"); }
if (v3945) {
g_error(p_t, "print expects one scalar");
}
let v3947 = "rt_printStr";
if (rt_eq(v3802, "Int:")) {
v3947 = "rt_printInt";
}
let v3949 = rt_eq(v3802, "UInt:");
if (!v3949) {
v3949 = rt_eq(v3802, "Byte:"); }
if (v3949) {
v3947 = "rt_printUInt";
}
if (rt_eq(v3802, "Bool:")) {
v3947 = "rt_printBool";
}
if (rt_eq(v3802, "F32:")) {
v3947 = "rt_printF32";
}
if (rt_eq(v3802, "F64:")) {
v3947 = "rt_printF64";
}
let v3954 = g_x64(p_t);
if (v3954) {
let v3956 = rt_bytes(v3947);
let v3957 = rt_cut(v3947, 3n, v3956);
let v3958 = rt_concat("gran_", v3957);
let v3959 = module_fn_41(p_t, "Unit", v3958, v3803);
return v3959;
}
let v3960 = rt_concat(v3803, ")");
let v3961 = g_cat(v3947, "(", v3960);
let v3962 = g_storeTemp(p_t, "Unit", v3961);
return v3962;
}
let v3963 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v3963, "")) {
let v3965 = rt_eq(v3922, "tasks::sleep");
if (!v3965) {
v3965 = rt_eq(v3922, "tasks::yield_now"); }
if (v3965) {
let v3967 = "rt_taskYield";
if (rt_eq(v3922, "tasks::sleep")) {
g_same(p_t, "Int:", v3802);
v3967 = "rt_taskSleep";
}
else {
g_same(p_t, "", v3802);
}
let v3970 = g_x64(p_t);
if (v3970) {
let v3972 = g_taskKind(p_t, "Unit");
let v3973 = rt_bytes(v3967);
let v3974 = rt_cut(v3967, 3n, v3973);
let v3975 = rt_concat("gran_", v3974);
let v3976 = module_fn_41(p_t, v3972, v3975, v3803);
return v3976;
}
let v3977 = g_taskKind(p_t, "Unit");
let v3978 = rt_concat(v3803, ")");
let v3979 = g_cat(v3967, "(", v3978);
let v3980 = g_storeTemp(p_t, v3977, v3979);
return v3980;
}
let v3981 = rt_eq(v3922, "tasks::cancel");
if (!v3981) {
v3981 = rt_eq(v3922, "tasks::cancelled"); }
if (v3981) {
g_same(p_t, "Task_Unit:", v3802);
let v3983 = g_x64(p_t);
if (v3983) {
if (rt_eq(v3922, "tasks::cancel")) {
let v3986 = module_fn_41(p_t, "Bool", "gran_taskCancel", v3803);
return v3986;
}
let v3987 = module_fn_41(p_t, "Bool", "gran_taskCancelled", v3803);
return v3987;
}
if (rt_eq(v3922, "tasks::cancel")) {
let v3989 = g_cat("rt_taskCancel(", v3803, ")");
let v3990 = g_storeTemp(p_t, "Bool", v3989);
return v3990;
}
let v3991 = g_cat("rt_taskCancelled(", v3803, ")");
let v3992 = g_storeTemp(p_t, "Bool", v3991);
return v3992;
}
if (rt_eq(v3922, "tasks::ready")) {
let v3994 = g_isTask(v3804);
let v3995 = (!v3994);
if (!v3995) {
let v3996 = rt_concat(v3804, ":");
v3995 = !rt_eq(v3802, v3996); }
if (v3995) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v3998 = g_x64(p_t);
if (v3998) {
let v4000 = module_fn_41(p_t, "Bool", "gran_taskReady", v3803);
return v4000;
}
let v4001 = g_cat("rt_taskReady(", v3803, ")");
let v4002 = g_storeTemp(p_t, "Bool", v4001);
return v4002;
}
}
let v4003 = g_key("fn", v3922);
let v4004 = rt_lookup(p_t, v4003);
let v4005 = v4004;
if (rt_eq(v4005, "")) {
let v4007 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v4007);
}
let v4008 = g_key("async", v3922);
let v4009 = rt_lookup(p_t, v4008);
if (!rt_eq(v4009, "")) {
let v4011 = g_taskKind(p_t, v4005);
v4005 = v4011;
}
let v4012 = g_key("params", v3922);
let v4013 = rt_lookup(p_t, v4012);
let v4014 = v4013;
if (!rt_eq(v4014, v3802)) {
let v4016 = g_showTypes(v4014);
let v4017 = rt_concat("expected ", v4016);
let v4018 = g_showTypes(v3802);
let v4019 = g_cat(v4017, ", got ", v4018);
g_errorAt(p_t, p_token, v4019);
}
let v4020 = g_key("symbol", v3922);
let v4021 = rt_lookup(p_t, v4020);
let v4022 = v4021;
if (rt_eq(v4022, "")) {
let v4024 = rt_concat("g_", v3922);
v4022 = v4024;
}
let v4025 = g_key("builtin", v3922);
let v4026 = rt_lookup(p_t, v4025);
if (!rt_eq(v4026, "")) {
let v4028 = rt_bytes(v3922);
let v4029 = (v4028>=4n);
if (v4029) {
let v4030 = rt_cut(v3922, 0n, 4n);
v4029 = rt_eq(v4030, "host"); }
if (v4029) {
rt_put(p_t, "io", "yes");
if (rt_eq(v3922, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v4033 = rt_eq(v3922, "hostListen");
if (!v4033) {
v4033 = rt_eq(v3922, "hostPoll"); }
let v4034 = v4033;
if (!v4034) {
v4034 = rt_eq(v3922, "hostReply"); }
let v4035 = v4034;
if (!v4035) {
v4035 = rt_eq(v3922, "hostStop"); }
let v4036 = v4035;
if (!v4036) {
v4036 = rt_eq(v3922, "hostChannel"); }
if (v4036) {
rt_put(p_t, "serverHost", "yes");
}
let v4038 = rt_eq(v3922, "hostLaunch");
if (!v4038) {
v4038 = rt_eq(v3922, "hostJob"); }
let v4039 = v4038;
if (!v4039) {
v4039 = rt_eq(v3922, "hostSleep"); }
if (v4039) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v3922, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v3922, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v4043 = rt_eq(v3922, "hostRedis");
if (!v4043) {
v4043 = rt_eq(v3922, "hostRedisStart"); }
let v4044 = v4043;
if (!v4044) {
v4044 = rt_eq(v3922, "hostRedisPoll"); }
if (v4044) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v3922, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v4047 = rt_eq(v3922, "hostDownload");
if (!v4047) {
v4047 = rt_eq(v3922, "hostReceive"); }
if (v4047) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v3922, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v4050 = rt_eq(v3922, "hostStream");
if (!v4050) {
v4050 = rt_eq(v3922, "hostChunk"); }
let v4051 = v4050;
if (!v4051) {
v4051 = rt_eq(v3922, "hostSend"); }
if (v4051) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v4053 = rt_concat("rt_", v3922);
v4022 = v4053;
let v4054 = rt_bytes(v3922);
let v4055 = (v4054>4n);
if (v4055) {
let v4056 = rt_cut(v3922, 0n, 4n);
v4055 = rt_eq(v4056, "ui::"); }
if (v4055) {
let v4058 = rt_bytes(v3922);
let v4059 = rt_cut(v3922, 4n, v4058);
let v4060 = rt_concat("ui.", v4059);
v4022 = v4060;
}
}
let v4061 = g_x64(p_t);
if (v4061) {
let v4063 = rt_hasKey(p_t, "freestanding");
if (v4063) {
let v4065 = rt_eq(v3922, "lists::sorted");
if (v4065) {
let v4066 = rt_hasKey(p_t, "standardLists");
v4065 = v4066; }
if (v4065) {
v4022 = "gran_sortedInts";
}
let v4068 = rt_eq(v4005, "Int");
if (v4068) {
v4068 = rt_eq(v3802, "Int:"); }
let v4069 = v4068;
if (v4069) {
let v4070 = rt_lookup(p_t, "suspends");
v4069 = rt_eq(v4070, ""); }
let v4071 = v4069;
if (v4071) {
let v4072 = rt_lookup(p_t, "lambda");
v4071 = rt_eq(v4072, ""); }
if (v4071) {
let v4074 = g_key("param", v3922);
let v4075 = g_key(v4074, "0");
let v4076 = rt_lookup(p_t, v4075);
let v4077 = v4076;
let v4078 = g_arithmeticBody(p_t, v3922, v4077);
if (v4078) {
let v4080 = g_inlineArithmetic(p_t, v3922, v4077, v3803);
return v4080;
}
}
}
if (rt_eq(v3922, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v3922, "runtimeFree")) {
let v4083 = rt_hasKey(p_t, "freestanding");
if (v4083) {
let v4085 = module_fn_29(p_t, "Bool", "true");
return v4085;
}
let v4086 = module_fn_29(p_t, "Bool", "false");
return v4086;
}
let v4087 = g_key("struct", v3922);
let v4088 = rt_lookup(p_t, v4087);
if (!rt_eq(v4088, "")) {
let v4090 = module_fn_42(p_t, v3922, v3803);
return v4090;
}
let v4091 = g_key("builtin", v3922);
let v4092 = rt_lookup(p_t, v4091);
if (!rt_eq(v4092, "")) {
let v4094 = rt_concat("gran_", v3922);
v4022 = v4094;
}
let v4095 = module_fn_41(p_t, v4005, v4022, v3803);
return v4095;
}
let v4096 = g_native(p_t);
let v4097 = v4096;
if (v4097) {
let v4098 = g_key("struct", v3922);
let v4099 = rt_lookup(p_t, v4098);
v4097 = !rt_eq(v4099, ""); }
if (v4097) {
let v4101 = g_cat("(R_", v3922, "){");
let v4102 = g_cat(v4101, v3803, "}");
let v4103 = g_storeTemp(p_t, v4005, v4102);
return v4103;
}
let v4104 = rt_concat(v3803, ")");
let v4105 = g_cat(v4022, "(", v4104);
let v4106 = g_storeTemp(p_t, v4005, v4105);
return v4106;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v4109 = g_native(p_t);
if ((!v4109)) {
let v4111 = g_cat("rt_index(", p_values, ")");
let v4112 = g_storeTemp(p_t, p_elem, v4111);
return v4112;
}
let v4113 = g_typename(p_elem);
let v4114 = g_cat("*(", v4113, " *)rt_element(");
let v4115 = g_cat(v4114, p_values, ")");
let v4116 = g_storeTemp(p_t, p_elem, v4115);
return v4116;
}
function g_listLiteral(p_t) {
let v4119 = rt_lookup(p_t, "hint");
let v4120 = g_key("element", v4119);
let v4121 = rt_lookup(p_t, v4120);
let v4122 = v4121;
rt_put(p_t, "hint", "");
let v4123 = "";
let v4124 = 0n;
let v4125 = true;
while (true) {
let v4126 = v4125;
if (v4126) {
let v4127 = g_peek(p_t);
v4126 = !rt_eq(v4127, "]"); }
if (!(v4126)) break;
let v4129 = g_expression(p_t, 1n);
let v4130 = v4129;
if (rt_eq(v4122, "")) {
v4122 = v4130.m_kind;
}
g_same(p_t, v4122, v4130.m_kind);
if ((v4124>0n)) {
let v4133 = rt_concat(v4123, ", ");
v4123 = v4133;
}
let v4134 = rt_concat(v4123, v4130.m_code);
v4123 = v4134;
let v4135 = rt_add(v4124, 1n);
v4124 = v4135;
let v4136 = g_accept(p_t, ",");
v4125 = v4136;
}
g_requireToken(p_t, "]");
if (rt_eq(v4122, "")) {
v4122 = "Int";
}
let v4138 = g_listKind(p_t, v4122);
let v4139 = v4138;
let v4140 = g_x64(p_t);
if (v4140) {
let v4142 = module_fn_45(p_t, v4123, v4139, v4122);
return v4142;
}
let v4143 = g_native(p_t);
if ((!v4143)) {
let v4145 = g_cat("[", v4123, "]");
let v4146 = g_storeTemp(p_t, v4139, v4145);
return v4146;
}
if (!rt_eq(v4122, "Int")) {
let v4148 = "NULL";
let v4149 = g_managed(v4122);
if (v4149) {
let v4151 = g_typename(v4122);
let v4152 = rt_concat("rt_trace_", v4151);
v4148 = v4152;
}
let v4153 = "NULL";
if ((v4124>0n)) {
let v4155 = g_typename(v4122);
let v4156 = g_cat("(", v4155, "[]){");
let v4157 = g_cat(v4156, v4123, "}");
v4153 = v4157;
}
let v4158 = g_typename(v4122);
let v4159 = g_cat("sizeof(", v4158, "), ");
let v4160 = v4159;
let v4161 = rt_digits(v4124);
let v4162 = g_cat(v4161, ", ", v4160);
let v4163 = g_cat(v4153, ", ", v4162);
let v4164 = v4163;
let v4165 = rt_concat(v4148, ")");
let v4166 = g_cat("rt_vector(", v4164, v4165);
let v4167 = g_storeTemp(p_t, v4139, v4166);
return v4167;
}
if ((v4124==0n)) {
let v4169 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v4169;
}
let v4170 = g_cat("rt_list((Int[]){", v4123, "}, ");
let v4171 = v4170;
let v4172 = rt_digits(v4124);
let v4173 = g_cat(v4171, v4172, ")");
let v4174 = g_storeTemp(p_t, "Ints", v4173);
return v4174;
}
function g_quoteToken(p_t, p_word) {
let v4177 = g_native(p_t);
let v4178 = v4177;
let v4179 = rt_lookup(p_t, "web");
let v4180 = rt_eq(v4179, "yes");
let v4181 = (!v4178);
if (v4181) {
v4181 = (!v4180); }
if (v4181) {
return p_word;
}
let v4183 = rt_dictionary();
let v4184 = v4183;
let v4185 = 0n;
let v4186 = 0n;
while (true) {
let v4187 = rt_bytes(p_word);
if (!((v4186<v4187))) break;
let v4189 = rt_byteAt(p_word, v4186);
let v4190 = v4189;
let v4191 = v4178;
if (v4191) {
v4191 = (v4190==63n); }
let v4192 = v4191;
if (!v4192) {
let v4193 = v4180;
if (v4193) {
v4193 = (v4190==60n); }
v4192 = v4193; }
if (v4192) {
let v4195 = rt_cut(p_word, v4185, v4186);
rt_pushText(v4184, v4195);
if (v4178) {
rt_pushText(v4184, "\\?");
}
else {
rt_pushText(v4184, "\\x3c");
}
let v4198 = rt_add(v4186, 1n);
v4185 = v4198;
}
let v4199 = rt_add(v4186, 1n);
v4186 = v4199;
}
let v4200 = rt_cut(p_word, v4185, v4186);
rt_pushText(v4184, v4200);
let v4201 = rt_finish(v4184);
return v4201;
}
function g_suspend(p_t, p_job) {
let v4204 = rt_lookup(p_t, "suspends");
if (rt_eq(v4204, "")) {
g_error(p_t, "await requires async fn");
}
let v4206 = g_parsingTemplate(p_t);
if (v4206) {
let v4208 = g_Expr("Generic", "");
return v4208;
}
let v4209 = g_key("joined", p_job.m_kind);
let v4210 = rt_lookup(p_t, v4209);
let v4211 = v4210;
if (rt_eq(v4211, "")) {
g_error(p_t, "await expects a Task");
}
let v4213 = g_x64(p_t);
if (v4213) {
let v4215 = module_fn_37(p_t, p_job, v4211);
return v4215;
}
let v4216 = g_native(p_t);
if ((!v4216)) {
let v4218 = g_cat("(yield ", p_job.m_code, ")");
let v4219 = g_storeTemp(p_t, v4211, v4218);
return v4219;
}
let v4220 = rt_lookup(p_t, "counter");
let v4221 = rt_number(v4220);
let v4222 = rt_add(v4221, 1n);
let v4223 = rt_digits(v4222);
let v4224 = v4223;
rt_put(p_t, "counter", v4224);
let v4225 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v4225);
let v4226 = g_cat("self->pc = ", v4224, "; return; case ");
let v4227 = g_cat(v4226, v4224, ":;");
g_emit(p_t, v4227);
let v4228 = g_Expr("Unit", "");
let v4229 = v4228;
if (!rt_eq(v4211, "Unit")) {
let v4231 = g_typename(v4211);
let v4232 = g_cat("*(", v4231, " *)self->wait->value");
let v4233 = g_storeTemp(p_t, v4211, v4232);
v4229 = v4233;
}
g_emit(p_t, "self->wait = NULL;");
return v4229;
}
function g_closure(p_t) {
let v4236 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4236, "")) {
g_error(p_t, "nested closure");
}
let v4238 = g_identifier(p_t);
let v4239 = v4238;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v4240 = g_fresh(p_t);
let v4241 = v4240;
let v4242 = rt_lookup(p_t, "scope");
let v4243 = v4242;
let v4244 = g_key("parent", v4241);
rt_put(p_t, v4244, v4243);
rt_put(p_t, "scope", v4241);
g_bind(p_t, v4239, "Int", "arg", false);
rt_put(p_t, "lambda", v4241);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v4245 = g_x64(p_t);
if (v4245) {
module_fn_49(p_t, v4241);
}
let v4247 = g_expression(p_t, 1n);
let v4248 = v4247;
g_same(p_t, "Int", v4248.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v4243);
let v4249 = rt_lookup(p_t, "captures");
let v4250 = v4249;
let v4251 = g_x64(p_t);
if (v4251) {
let v4253 = module_fn_50(p_t, v4241, v4248.m_code, v4250);
return v4253;
}
let v4254 = g_native(p_t);
if ((!v4254)) {
let v4256 = g_cat("((env)=>arg=>", v4248.m_code, ")([");
let v4257 = v4256;
let v4258 = g_cat(v4257, v4250, "])");
let v4259 = g_storeTemp(p_t, "IntFn", v4258);
return v4259;
}
let v4260 = rt_concat("lambda_", v4241);
let v4261 = v4260;
let v4262 = g_cat("static Int ", v4261, "(Int arg, const Int *env) { (void)env; return ");
let v4263 = v4262;
let v4264 = g_cat(v4263, v4248.m_code, "; }");
g_declareType(p_t, v4264);
let v4265 = g_cat("rt_closure(", v4261, ",(Int[]){");
let v4266 = g_cat(v4265, v4250, "},sizeof(Int)*");
let v4267 = v4266;
let v4268 = rt_lookup(p_t, "captureCount");
let v4269 = g_cat(v4267, v4268, ")");
let v4270 = g_storeTemp(p_t, "IntFn", v4269);
return v4270;
}
function g_interpolate(p_t, p_raw) {
let v4273 = 1n;
let v4274 = v4273;
let v4275 = "\"\"";
while (true) {
let v4276 = rt_bytes(p_raw);
let v4277 = rt_sub(v4276, 1n);
if (!((v4273<v4277))) break;
let v4279 = rt_byteAt(p_raw, v4273);
if ((v4279==123n)) {
let v4281 = rt_cut(p_raw, v4274, v4273);
let v4282 = g_cat("\"", v4281, "\"");
let v4283 = g_quoteToken(p_t, v4282);
let v4284 = v4283;
let v4285 = g_cat("rt_concat(", v4275, ",");
let v4286 = g_cat(v4285, v4284, ")");
v4275 = v4286;
let v4287 = rt_add(v4273, 1n);
v4273 = v4287;
let v4288 = v4273;
while (true) {
let v4289 = rt_bytes(p_raw);
let v4290 = rt_sub(v4289, 1n);
let v4291 = (v4273<v4290);
if (v4291) {
let v4292 = rt_byteAt(p_raw, v4273);
v4291 = (v4292!=125n); }
if (!(v4291)) break;
let v4294 = rt_add(v4273, 1n);
v4273 = v4294;
}
let v4295 = rt_bytes(p_raw);
let v4296 = rt_sub(v4295, 1n);
if ((v4273==v4296)) {
g_error(p_t, "unclosed interpolation");
}
let v4298 = rt_cut(p_raw, v4288, v4273);
let v4299 = rt_lookup(p_t, "pos");
let v4300 = g_variable(p_t, v4298, v4299);
let v4301 = v4300;
let v4302 = v4301.m_code;
if (rt_eq(v4301.m_kind, "Int")) {
let v4304 = g_cat("rt_digits(", v4302, ")");
v4302 = v4304;
}
else {
if (rt_eq(v4301.m_kind, "Bool")) {
let v4306 = g_cat("(", v4302, " ? \"true\" : \"false\")");
v4302 = v4306;
}
else {
g_same(p_t, "Str", v4301.m_kind);
}
}
let v4308 = g_cat("rt_concat(", v4275, ",");
let v4309 = g_cat(v4308, v4302, ")");
v4275 = v4309;
let v4310 = rt_add(v4273, 1n);
v4274 = v4310;
}
let v4311 = rt_add(v4273, 1n);
v4273 = v4311;
}
let v4312 = rt_cut(p_raw, v4274, v4273);
let v4313 = g_cat("\"", v4312, "\"");
let v4314 = g_quoteToken(p_t, v4313);
let v4315 = v4314;
let v4316 = g_cat("rt_concat(", v4275, ",");
let v4317 = g_cat(v4316, v4315, ")");
let v4318 = g_storeTemp(p_t, "Str", v4317);
return v4318;
}
function g_atom(p_t) {
let v4321 = rt_lookup(p_t, "lambda");
let v4322 = !rt_eq(v4321, "");
if (v4322) {
let v4323 = g_peek(p_t);
let v4324 = rt_byteAt(v4323, 0n);
let v4325 = g_letter(v4324);
v4322 = (!v4325); }
let v4326 = v4322;
if (v4326) {
let v4327 = g_peek(p_t);
let v4328 = rt_byteAt(v4327, 0n);
let v4329 = g_digit(v4328);
v4326 = (!v4329); }
let v4330 = v4326;
if (v4330) {
let v4331 = g_peek(p_t);
v4330 = !rt_eq(v4331, "("); }
let v4332 = v4330;
if (v4332) {
let v4333 = g_peek(p_t);
v4332 = !rt_eq(v4333, "-"); }
if (v4332) {
g_error(p_t, "expected integer closure operand");
}
let v4335 = g_accept(p_t, "|");
if (v4335) {
let v4337 = g_closure(p_t);
return v4337;
}
let v4338 = g_peek(p_t);
let v4339 = rt_eq(v4338, "f");
if (v4339) {
let v4340 = rt_lookup(p_t, "pos");
let v4341 = rt_number(v4340);
let v4342 = rt_add(v4341, 1n);
let v4343 = rt_digits(v4342);
let v4344 = rt_lookup(p_t, v4343);
let v4345 = rt_byteAt(v4344, 0n);
v4339 = (v4345==34n); }
if (v4339) {
let v4347 = g_take(p_t);
let v4348 = g_x64(p_t);
if (v4348) {
let v4350 = g_take(p_t);
let v4351 = module_fn_51(p_t, v4350);
return v4351;
}
let v4352 = g_take(p_t);
let v4353 = g_interpolate(p_t, v4352);
return v4353;
}
let v4354 = g_accept(p_t, "None");
if (v4354) {
let v4356 = rt_lookup(p_t, "hint");
let v4357 = v4356;
let v4358 = g_key("optional", v4357);
let v4359 = rt_lookup(p_t, v4358);
if (rt_eq(v4359, "")) {
g_error(p_t, "None requires Option type");
}
let v4361 = g_x64(p_t);
if (v4361) {
let v4363 = module_fn_29(p_t, "Int", "0");
let v4364 = v4363;
let v4365 = module_fn_46(p_t, v4357, "Int", v4364.m_code, false);
return v4365;
}
let v4366 = g_native(p_t);
if (v4366) {
let v4368 = g_typename(v4357);
let v4369 = g_cat("(", v4368, "){0}");
let v4370 = g_storeTemp(p_t, v4357, v4369);
return v4370;
}
let v4371 = g_storeTemp(p_t, v4357, "({ok:false})");
return v4371;
}
let v4372 = g_accept(p_t, "await");
if (v4372) {
let v4374 = g_expression(p_t, 7n);
let v4375 = g_suspend(p_t, v4374);
return v4375;
}
let v4376 = g_accept(p_t, "[");
if (v4376) {
let v4378 = g_listLiteral(p_t);
return v4378;
}
let v4379 = g_accept(p_t, "(");
if (v4379) {
let v4381 = g_expression(p_t, 1n);
let v4382 = v4381;
g_requireToken(p_t, ")");
return v4382;
}
let v4383 = g_accept(p_t, "!");
if (v4383) {
let v4385 = g_expression(p_t, 7n);
let v4386 = v4385;
g_same(p_t, "Bool", v4386.m_kind);
let v4387 = g_x64(p_t);
if (v4387) {
let v4389 = module_fn_41(p_t, "Bool", "gran_not", v4386.m_code);
return v4389;
}
let v4390 = g_cat("(!", v4386.m_code, ")");
let v4391 = g_Expr("Bool", v4390);
return v4391;
}
let v4392 = g_accept(p_t, "-");
if (v4392) {
let v4394 = g_expression(p_t, 7n);
let v4395 = v4394;
let v4396 = g_parsingTemplate(p_t);
let v4397 = v4396;
if (v4397) {
v4397 = rt_eq(v4395.m_kind, "Generic"); }
if (v4397) {
return v4395;
}
let v4399 = g_x64(p_t);
let v4400 = v4399;
if (v4400) {
let v4401 = g_floating(v4395.m_kind);
v4400 = v4401; }
if (v4400) {
let v4403 = module_fn_41(p_t, v4395.m_kind, "gran_fneg", v4395.m_code);
return v4403;
}
let v4404 = g_floating(v4395.m_kind);
if (v4404) {
let v4406 = g_cat("(-", v4395.m_code, ")");
let v4407 = g_Expr(v4395.m_kind, v4406);
return v4407;
}
g_same(p_t, "Int", v4395.m_kind);
let v4408 = g_x64(p_t);
if (v4408) {
let v4410 = module_fn_41(p_t, "Int", "gran_neg", v4395.m_code);
return v4410;
}
let v4411 = g_cat("rt_neg(", v4395.m_code, ")");
let v4412 = g_storeTemp(p_t, "Int", v4411);
return v4412;
}
let v4413 = g_peek(p_t);
let v4414 = v4413;
let v4415 = rt_eq(v4414, "true");
if (!v4415) {
v4415 = rt_eq(v4414, "false"); }
if (v4415) {
let v4417 = g_x64(p_t);
if (v4417) {
let v4419 = g_take(p_t);
let v4420 = module_fn_29(p_t, "Bool", v4419);
return v4420;
}
let v4421 = g_take(p_t);
let v4422 = g_Expr("Bool", v4421);
return v4422;
}
let v4423 = rt_byteAt(v4414, 0n);
let v4424 = g_digit(v4423);
if (v4424) {
let v4426 = g_take(p_t);
let v4427 = g_key("floatKind", v4414);
let v4428 = rt_lookup(p_t, v4427);
let v4429 = v4428;
if (!rt_eq(v4429, "")) {
let v4431 = g_key("floatValue", v4414);
let v4432 = rt_lookup(p_t, v4431);
let v4433 = v4432;
let v4434 = g_x64(p_t);
if (v4434) {
let v4436 = g_cat("\"", v4433, "\"");
let v4437 = module_fn_29(p_t, "Str", v4436);
let v4438 = v4437;
let v4439 = "gran_decimalValue";
if (rt_eq(v4429, "F32")) {
v4439 = "gran_single";
}
let v4441 = module_fn_41(p_t, v4429, v4439, v4438.m_code);
return v4441;
}
if (rt_eq(v4429, "F32")) {
let v4443 = g_cat("rt_f32(", v4433, ")");
let v4444 = g_Expr(v4429, v4443);
return v4444;
}
let v4445 = g_Expr(v4429, v4433);
return v4445;
}
let v4446 = "Int";
let v4447 = v4414;
let v4448 = rt_bytes(v4414);
let v4449 = v4448;
let v4450 = rt_sub(v4449, 1n);
let v4451 = rt_byteAt(v4414, v4450);
if ((v4451==117n)) {
v4446 = "UInt";
let v4453 = rt_sub(v4449, 1n);
let v4454 = rt_cut(v4414, 0n, v4453);
v4447 = v4454;
}
else {
let v4455 = rt_sub(v4449, 2n);
let v4456 = rt_byteAt(v4414, v4455);
if ((v4456==117n)) {
v4446 = "Byte";
let v4458 = rt_sub(v4449, 2n);
let v4459 = rt_cut(v4414, 0n, v4458);
v4447 = v4459;
}
}
let v4460 = g_x64(p_t);
if (v4460) {
let v4462 = module_fn_29(p_t, v4446, v4447);
return v4462;
}
let v4463 = g_native(p_t);
if ((!v4463)) {
let v4465 = rt_concat(v4447, "n");
let v4466 = g_Expr(v4446, v4465);
return v4466;
}
if (rt_eq(v4446, "Int")) {
let v4468 = g_cat("INT64_C(", v4447, ")");
let v4469 = g_Expr(v4446, v4468);
return v4469;
}
let v4470 = g_cat("UINT64_C(", v4447, ")");
let v4471 = g_Expr(v4446, v4470);
return v4471;
}
let v4472 = rt_byteAt(v4414, 0n);
if ((v4472==34n)) {
let v4474 = g_x64(p_t);
if (v4474) {
let v4476 = g_take(p_t);
let v4477 = module_fn_29(p_t, "Str", v4476);
return v4477;
}
let v4478 = g_take(p_t);
let v4479 = g_quoteToken(p_t, v4478);
let v4480 = g_Expr("Str", v4479);
return v4480;
}
let v4481 = rt_lookup(p_t, "pos");
let v4482 = v4481;
let v4483 = g_identifier(p_t);
let v4484 = v4483;
let v4485 = g_accept(p_t, "::");
if (v4485) {
let v4487 = v4484;
let v4488 = g_identifier(p_t);
let v4489 = g_cat(v4484, "::", v4488);
v4484 = v4489;
let v4490 = g_key("enum", v4487);
let v4491 = rt_lookup(p_t, v4490);
if (!rt_eq(v4491, "")) {
let v4493 = g_key("case", v4484);
let v4494 = rt_lookup(p_t, v4493);
let v4495 = v4494;
if (rt_eq(v4495, "")) {
g_errorAt(p_t, v4482, "unknown enum variant");
}
let v4497 = g_x64(p_t);
if (v4497) {
let v4499 = module_fn_29(p_t, v4487, v4495);
return v4499;
}
let v4500 = g_native(p_t);
if (v4500) {
let v4502 = g_Expr(v4487, v4495);
return v4502;
}
let v4503 = rt_concat(v4495, "n");
let v4504 = g_Expr(v4487, v4503);
return v4504;
}
}
let v4505 = g_accept(p_t, "(");
if (v4505) {
let v4507 = rt_lookup(p_t, "currentSpace");
let v4508 = rt_concat(v4507, v4484);
let v4509 = v4508;
let v4510 = g_key("fn", v4509);
let v4511 = rt_lookup(p_t, v4510);
if (!rt_eq(v4511, "")) {
v4484 = v4509;
}
let v4513 = g_Expr("", "");
let v4514 = g_call(p_t, v4484, v4513, v4482);
return v4514;
}
let v4515 = g_variable(p_t, v4484, v4482);
return v4515;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v4520 = rt_eq(p_op, "==");
if (!v4520) {
v4520 = rt_eq(p_op, "!="); }
if (v4520) {
return 3n;
}
let v4522 = rt_eq(p_op, "<");
if (!v4522) {
v4522 = rt_eq(p_op, ">"); }
let v4523 = v4522;
if (!v4523) {
v4523 = rt_eq(p_op, "<="); }
let v4524 = v4523;
if (!v4524) {
v4524 = rt_eq(p_op, ">="); }
if (v4524) {
return 4n;
}
let v4526 = rt_eq(p_op, "+");
if (!v4526) {
v4526 = rt_eq(p_op, "-"); }
if (v4526) {
return 5n;
}
let v4528 = rt_eq(p_op, "*");
if (!v4528) {
v4528 = rt_eq(p_op, "/"); }
let v4529 = v4528;
if (!v4529) {
v4529 = rt_eq(p_op, "%"); }
if (v4529) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v4533 = g_parsingTemplate(p_t);
let v4534 = v4533;
if (v4534) {
let v4535 = rt_eq(p_a.m_kind, "Generic");
if (!v4535) {
v4535 = rt_eq(p_b.m_kind, "Generic"); }
v4534 = v4535; }
if (v4534) {
let v4537 = g_Expr("Generic", "");
return v4537;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v4538 = g_floating(p_a.m_kind);
if (v4538) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v4541 = g_x64(p_t);
if (v4541) {
let v4543 = module_fn_48(p_t, p_op, p_a, p_b);
return v4543;
}
let v4544 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v4545 = g_cat("(", v4544, ")");
let v4546 = v4545;
let v4547 = g_precedence(p_op);
if ((v4547<=4n)) {
let v4549 = g_Expr("Bool", v4546);
return v4549;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v4551 = g_cat("rt_f32(", v4546, ")");
v4546 = v4551;
}
let v4552 = g_storeTemp(p_t, p_a.m_kind, v4546);
return v4552;
}
let v4553 = rt_eq(p_op, "==");
if (!v4553) {
v4553 = rt_eq(p_op, "!="); }
if (v4553) {
if (rt_eq(p_a.m_kind, "Str")) {
let v4556 = g_x64(p_t);
if (v4556) {
let v4558 = module_fn_44(p_t, p_op, p_a, p_b);
return v4558;
}
let v4559 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v4559 = "!rt_eq(";
}
let v4561 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v4562 = g_cat(v4559, v4561, ")");
let v4563 = g_Expr("Bool", v4562);
return v4563;
}
let v4564 = g_scalarInt(p_a.m_kind);
let v4565 = (!v4564);
if (v4565) {
v4565 = !rt_eq(p_a.m_kind, "Bool"); }
let v4566 = v4565;
if (v4566) {
let v4567 = g_key("enum", p_a.m_kind);
let v4568 = rt_lookup(p_t, v4567);
v4566 = rt_eq(v4568, ""); }
if (v4566) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v4571 = g_scalarInt(p_a.m_kind);
if ((!v4571)) {
g_error(p_t, "expected integer operands");
}
}
let v4573 = g_precedence(p_op);
if ((v4573<=4n)) {
let v4575 = g_x64(p_t);
if (v4575) {
let v4577 = module_fn_44(p_t, p_op, p_a, p_b);
return v4577;
}
let v4578 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v4579 = g_cat("(", v4578, ")");
let v4580 = g_Expr("Bool", v4579);
return v4580;
}
let v4581 = "add";
if (rt_eq(p_op, "-")) {
v4581 = "sub";
}
if (rt_eq(p_op, "*")) {
v4581 = "mul";
}
if (rt_eq(p_op, "/")) {
v4581 = "div";
}
if (rt_eq(p_op, "%")) {
v4581 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v4587 = g_cat(p_a.m_kind, "_", v4581);
v4581 = v4587;
}
let v4588 = rt_eq(v4581, "rem");
if (v4588) {
let v4589 = rt_hasKey(p_t, "freestanding");
v4588 = v4589; }
if (v4588) {
let v4591 = module_fn_30(p_t, p_b.m_code);
let v4592 = v4591;
if ((v4592>=2n)) {
let v4594 = module_fn_31(p_t, p_a.m_code, v4592);
return v4594;
}
}
let v4595 = g_x64(p_t);
if (v4595) {
let v4597 = rt_concat("gran_", v4581);
let v4598 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v4599 = module_fn_41(p_t, p_a.m_kind, v4597, v4598);
return v4599;
}
let v4600 = g_cat("rt_", v4581, "(");
let v4601 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v4602 = g_cat(v4600, v4601, ")");
let v4603 = g_storeTemp(p_t, p_a.m_kind, v4602);
return v4603;
}
function g_expression(p_t, p_minRank) {
let v4606 = g_atom(p_t);
let v4607 = v4606;
while (true) {
let v4608 = g_peek(p_t);
let v4609 = rt_eq(v4608, ".");
if (!v4609) {
let v4610 = g_peek(p_t);
v4609 = rt_eq(v4610, "["); }
if (!(v4609)) break;
let v4612 = g_accept(p_t, "[");
if (v4612) {
let v4614 = g_key("element", v4607.m_kind);
let v4615 = rt_lookup(p_t, v4614);
let v4616 = v4615;
if (rt_eq(v4616, "")) {
g_same(p_t, "Ints", v4607.m_kind);
}
let v4618 = g_expression(p_t, 1n);
let v4619 = v4618;
g_same(p_t, "Int", v4619.m_kind);
g_requireToken(p_t, "]");
let v4620 = g_x64(p_t);
if (v4620) {
let v4622 = v4616;
if (rt_eq(v4622, "")) {
v4622 = "Int";
}
let v4624 = g_cat(v4607.m_code, ", ", v4619.m_code);
let v4625 = module_fn_41(p_t, v4622, "gran_index", v4624);
v4607 = v4625;
}
else {
if (rt_eq(v4616, "")) {
let v4627 = g_cat(v4607.m_code, ", ", v4619.m_code);
let v4628 = g_cat("rt_index(", v4627, ")");
let v4629 = g_storeTemp(p_t, "Int", v4628);
v4607 = v4629;
}
else {
let v4631 = g_cat(v4607.m_code, ", ", v4619.m_code);
let v4632 = g_vectorIndex(p_t, v4616, v4631);
v4607 = v4632;
}
}
}
else {
g_requireToken(p_t, ".");
let v4634 = rt_lookup(p_t, "pos");
let v4635 = v4634;
let v4636 = g_identifier(p_t);
let v4637 = v4636;
let v4638 = rt_eq(v4637, "await");
if (v4638) {
let v4639 = g_isTask(v4607.m_kind);
let v4640 = v4639;
if (!v4640) {
let v4641 = g_parsingTemplate(p_t);
v4640 = v4641; }
v4638 = v4640; }
if (v4638) {
let v4643 = g_suspend(p_t, v4607);
v4607 = v4643;
}
else {
let v4644 = g_accept(p_t, "(");
if (v4644) {
let v4646 = g_cat(v4607.m_kind, "::", v4637);
let v4647 = g_call(p_t, v4646, v4607, v4635);
v4607 = v4647;
}
else {
let v4648 = g_parsingTemplate(p_t);
if (v4648) {
let v4650 = g_Expr("Generic", "");
v4607 = v4650;
}
else {
let v4652 = g_key("field", v4607.m_kind);
let v4653 = g_key(v4652, v4637);
let v4654 = rt_lookup(p_t, v4653);
let v4655 = v4654;
if (rt_eq(v4655, "")) {
let v4657 = rt_concat("unknown field ", v4637);
g_errorAt(p_t, v4635, v4657);
}
let v4658 = g_x64(p_t);
if (v4658) {
let v4660 = g_key("field", v4607.m_kind);
let v4661 = g_key(v4660, v4637);
let v4662 = module_fn_43(p_t, v4607, v4661, v4655);
v4607 = v4662;
}
else {
let v4664 = g_cat(v4607.m_code, ".m_", v4637);
let v4665 = g_Expr(v4655, v4664);
v4607 = v4665;
}
}
}
}
}
}
while (true) {
let v4666 = g_peek(p_t);
let v4667 = g_precedence(v4666);
if (!((v4667>=p_minRank))) break;
let v4669 = g_take(p_t);
let v4670 = v4669;
let v4671 = rt_lookup(p_t, "lambda");
let v4672 = !rt_eq(v4671, "");
if (v4672) {
let v4673 = g_precedence(v4670);
v4672 = (v4673<5n); }
if (v4672) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v4675 = g_precedence(v4670);
let v4676 = v4675;
if ((v4676<=2n)) {
g_same(p_t, "Bool", v4607.m_kind);
let v4678 = v4607;
let v4679 = "";
let v4680 = g_x64(p_t);
if (v4680) {
let v4682 = module_fn_25(p_t, "Bool");
let v4683 = g_Expr("Bool", v4682);
v4678 = v4683;
module_fn_27(p_t, v4607.m_code, v4678.m_code);
let v4684 = module_fn_22(p_t);
v4679 = v4684;
let v4685 = "je ";
if (rt_eq(v4670, "||")) {
v4685 = "jne ";
}
module_fn_32(p_t, v4678.m_code, v4685, v4679);
}
else {
let v4688 = g_storeTemp(p_t, "Bool", v4607.m_code);
v4678 = v4688;
}
let v4689 = v4678.m_code;
if (rt_eq(v4670, "||")) {
let v4691 = rt_concat("!", v4689);
v4689 = v4691;
}
let v4692 = g_cat("if (", v4689, ") {");
g_emit(p_t, v4692);
let v4693 = g_saveRoots(p_t);
let v4694 = v4693;
let v4695 = rt_add(v4676, 1n);
let v4696 = g_expression(p_t, v4695);
let v4697 = v4696;
g_same(p_t, "Bool", v4697.m_kind);
let v4698 = g_x64(p_t);
if (v4698) {
module_fn_27(p_t, v4697.m_code, v4678.m_code);
module_fn_23(p_t, v4679);
}
let v4700 = g_native(p_t);
if (v4700) {
let v4702 = rt_concat(v4697.m_code, ";");
let v4703 = g_cat(v4678.m_code, " = ", v4702);
g_emit(p_t, v4703);
g_restoreRoots(p_t, v4694);
g_emit(p_t, "}");
}
else {
let v4705 = rt_concat(v4697.m_code, "; }");
let v4706 = g_cat(v4678.m_code, " = ", v4705);
g_emit(p_t, v4706);
}
v4607 = v4678;
}
else {
let v4708 = rt_add(v4676, 1n);
let v4709 = g_expression(p_t, v4708);
let v4710 = v4709;
let v4711 = g_combine(p_t, v4670, v4607, v4710);
v4607 = v4711;
}
}
return v4607;
}
function g_conditional(p_t) {
let v4714 = g_expression(p_t, 1n);
let v4715 = v4714;
g_same(p_t, "Bool", v4715.m_kind);
let v4716 = g_cat("if (", v4715.m_code, ") {");
g_emit(p_t, v4716);
let v4717 = "";
let v4718 = "";
let v4719 = g_x64(p_t);
if (v4719) {
let v4721 = module_fn_22(p_t);
v4717 = v4721;
let v4722 = module_fn_22(p_t);
v4718 = v4722;
module_fn_32(p_t, v4715.m_code, "je ", v4717);
}
let v4723 = g_block(p_t);
let v4724 = v4723;
g_emit(p_t, "}");
let v4725 = g_x64(p_t);
if (v4725) {
module_fn_15(p_t, "jmp ", v4718);
module_fn_23(p_t, v4717);
}
let v4727 = g_accept(p_t, "else");
if ((!v4727)) {
let v4729 = g_x64(p_t);
if (v4729) {
module_fn_23(p_t, v4718);
}
return false;
}
g_emit(p_t, "else {");
let v4731 = false;
let v4732 = g_accept(p_t, "if");
if (v4732) {
let v4734 = g_conditional(p_t);
v4731 = v4734;
}
else {
let v4736 = g_block(p_t);
v4731 = v4736;
}
g_emit(p_t, "}");
let v4737 = g_x64(p_t);
if (v4737) {
module_fn_23(p_t, v4718);
}
let v4739 = v4724;
if (v4739) {
v4739 = v4731; }
return v4739;
}
function g_matchArms(p_t) {
let v4742 = g_expression(p_t, 1n);
let v4743 = v4742;
let v4744 = v4743;
let v4745 = "";
let v4746 = g_x64(p_t);
if (v4746) {
let v4748 = module_fn_22(p_t);
v4745 = v4748;
}
else {
let v4750 = g_storeTemp(p_t, v4743.m_kind, v4743.m_code);
v4744 = v4750;
}
g_requireToken(p_t, "{");
let v4751 = rt_dictionary();
let v4752 = v4751;
let v4753 = true;
let v4754 = false;
let v4755 = true;
while (true) {
let v4756 = g_peek(p_t);
if (!(!rt_eq(v4756, "}"))) break;
if (v4754) {
g_error(p_t, "unreachable match arm");
}
let v4759 = "";
if ((!v4753)) {
v4759 = "else ";
}
let v4761 = rt_lookup(p_t, "scope");
let v4762 = v4761;
let v4763 = "";
let v4764 = g_x64(p_t);
if (v4764) {
let v4766 = module_fn_22(p_t);
v4763 = v4766;
}
let v4767 = g_key("payload", v4744.m_kind);
let v4768 = rt_lookup(p_t, v4767);
let v4769 = v4768;
let v4770 = g_accept(p_t, "_");
if (v4770) {
v4754 = true;
let v4772 = rt_concat(v4759, "{");
g_emit(p_t, v4772);
}
else {
let v4773 = g_key("enum", v4744.m_kind);
let v4774 = rt_lookup(p_t, v4773);
if (!rt_eq(v4774, "")) {
let v4776 = g_peek(p_t);
let v4777 = !rt_eq(v4776, v4744.m_kind);
if (!v4777) {
let v4778 = rt_lookup(p_t, "pos");
let v4779 = rt_number(v4778);
let v4780 = rt_add(v4779, 1n);
let v4781 = rt_digits(v4780);
let v4782 = rt_lookup(p_t, v4781);
v4777 = !rt_eq(v4782, "::"); }
if (v4777) {
g_error(p_t, "expected qualified enum variant");
}
let v4784 = rt_lookup(p_t, "pos");
let v4785 = rt_number(v4784);
let v4786 = rt_add(v4785, 2n);
let v4787 = rt_digits(v4786);
let v4788 = rt_lookup(p_t, v4787);
let v4789 = v4788;
let v4790 = g_atom(p_t);
let v4791 = v4790;
g_same(p_t, v4744.m_kind, v4791.m_kind);
let v4792 = g_key("case", v4789);
let v4793 = rt_hasKey(v4752, v4792);
if (v4793) {
g_error(p_t, "duplicate enum arm");
}
let v4795 = g_key("case", v4789);
rt_put(v4752, v4795, "yes");
let v4796 = g_x64(p_t);
if (v4796) {
let v4798 = module_fn_44(p_t, "==", v4744, v4791);
let v4799 = v4798;
module_fn_32(p_t, v4799.m_code, "je ", v4763);
}
let v4800 = 1n;
let v4801 = rt_hasKey(v4752, "count");
if (v4801) {
let v4803 = rt_lookup(v4752, "count");
let v4804 = rt_number(v4803);
let v4805 = rt_add(v4804, 1n);
v4800 = v4805;
}
let v4806 = rt_digits(v4800);
rt_put(v4752, "count", v4806);
let v4807 = rt_digits(v4800);
let v4808 = g_key("enum", v4744.m_kind);
let v4809 = rt_lookup(p_t, v4808);
v4754 = rt_eq(v4807, v4809);
if (v4754) {
let v4811 = rt_concat(v4759, "{");
g_emit(p_t, v4811);
}
else {
let v4813 = rt_concat(v4759, "if (");
let v4814 = g_cat(v4744.m_code, "==", v4791.m_code);
let v4815 = g_cat(v4813, v4814, ") {");
g_emit(p_t, v4815);
}
}
else {
let v4816 = g_key("optional", v4744.m_kind);
let v4817 = rt_lookup(p_t, v4816);
if (!rt_eq(v4817, "")) {
let v4819 = g_take(p_t);
let v4820 = v4819;
let v4821 = !rt_eq(v4820, "Some");
if (v4821) {
v4821 = !rt_eq(v4820, "None"); }
if (v4821) {
g_error(p_t, "expected Some or None");
}
let v4823 = rt_hasKey(v4752, v4820);
if (v4823) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v4752, v4820, "yes");
let v4825 = g_x64(p_t);
if (v4825) {
module_fn_47(p_t, v4744, rt_eq(v4820, "Some"), v4763);
}
let v4827 = rt_concat(v4744.m_code, ".ok");
let v4828 = v4827;
if (rt_eq(v4820, "Some")) {
g_requireToken(p_t, "(");
let v4830 = g_identifier(p_t);
let v4831 = v4830;
g_requireToken(p_t, ")");
let v4832 = g_fresh(p_t);
let v4833 = v4832;
let v4834 = g_key("parent", v4833);
rt_put(p_t, v4834, v4762);
rt_put(p_t, "scope", v4833);
let v4835 = g_key("optional", v4744.m_kind);
let v4836 = rt_lookup(p_t, v4835);
let v4837 = v4836;
let v4838 = rt_concat(v4744.m_code, ".val");
let v4839 = v4838;
let v4840 = g_x64(p_t);
if (v4840) {
let v4842 = module_fn_41(p_t, v4837, "gran_value", v4744.m_code);
v4839 = v4842.m_code;
}
g_bind(p_t, v4831, v4837, v4839, false);
}
else {
let v4844 = rt_concat("!", v4828);
v4828 = v4844;
}
if (v4753) {
let v4846 = g_cat("if (", v4828, ") {");
g_emit(p_t, v4846);
}
else {
g_emit(p_t, "else {");
v4754 = true;
}
}
else {
let v4848 = !rt_eq(v4769, "");
if (!v4848) {
let v4849 = g_parsingTemplate(p_t);
let v4850 = v4849;
if (v4850) {
let v4851 = g_peek(p_t);
let v4852 = rt_eq(v4851, "Ok");
if (!v4852) {
let v4853 = g_peek(p_t);
v4852 = rt_eq(v4853, "Err"); }
v4850 = v4852; }
v4848 = v4850; }
if (v4848) {
let v4855 = g_take(p_t);
let v4856 = v4855;
let v4857 = !rt_eq(v4856, "Ok");
if (v4857) {
v4857 = !rt_eq(v4856, "Err"); }
if (v4857) {
g_error(p_t, "expected Ok or Err");
}
let v4859 = rt_lookup(v4752, v4856);
if (!rt_eq(v4859, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v4752, v4856, "yes");
g_requireToken(p_t, "(");
let v4861 = g_identifier(p_t);
let v4862 = v4861;
g_requireToken(p_t, ")");
let v4863 = g_fresh(p_t);
let v4864 = v4863;
let v4865 = g_key("parent", v4864);
rt_put(p_t, v4865, v4762);
rt_put(p_t, "scope", v4864);
let v4866 = rt_concat(v4744.m_code, ".ok");
let v4867 = v4866;
if (rt_eq(v4856, "Err")) {
let v4869 = rt_concat("!", v4867);
v4867 = v4869;
}
if (v4753) {
let v4871 = g_cat("if (", v4867, ") {");
g_emit(p_t, v4871);
}
else {
g_emit(p_t, "else {");
v4754 = true;
}
let v4873 = g_x64(p_t);
if (v4873) {
module_fn_47(p_t, v4744, rt_eq(v4856, "Ok"), v4763);
let v4875 = v4769;
if (rt_eq(v4856, "Err")) {
v4875 = "Str";
}
let v4877 = module_fn_41(p_t, v4875, "gran_value", v4744.m_code);
let v4878 = v4877;
g_bind(p_t, v4862, v4875, v4878.m_code, false);
}
else {
let v4879 = g_parsingTemplate(p_t);
if (v4879) {
let v4881 = g_fresh(p_t);
g_bind(p_t, v4862, "Generic", v4881, false);
}
else {
if (rt_eq(v4856, "Ok")) {
let v4883 = rt_concat(v4744.m_code, ".val");
g_bind(p_t, v4862, v4769, v4883, false);
}
else {
let v4885 = rt_concat(v4744.m_code, ".err");
g_bind(p_t, v4862, "Str", v4885, false);
}
}
}
}
else {
let v4887 = g_accept(p_t, "-");
let v4888 = v4887;
let v4889 = g_peek(p_t);
let v4890 = v4889;
let v4891 = rt_byteAt(v4890, 0n);
let v4892 = g_digit(v4891);
let v4893 = (!v4892);
if (v4893) {
let v4894 = rt_byteAt(v4890, 0n);
v4893 = (v4894!=34n); }
let v4895 = v4893;
if (v4895) {
v4895 = !rt_eq(v4890, "true"); }
let v4896 = v4895;
if (v4896) {
v4896 = !rt_eq(v4890, "false"); }
if (v4896) {
g_error(p_t, "expected literal or _");
}
let v4898 = g_key("floatKind", v4890);
let v4899 = rt_lookup(p_t, v4898);
if (!rt_eq(v4899, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v4901 = g_atom(p_t);
let v4902 = v4901;
let v4903 = v4890;
if (v4888) {
g_same(p_t, "Int", v4902.m_kind);
let v4905 = g_x64(p_t);
if (v4905) {
let v4907 = module_fn_41(p_t, "Int", "gran_neg", v4902.m_code);
v4902 = v4907;
}
else {
let v4909 = rt_concat("-", v4902.m_code);
let v4910 = g_Expr("Int", v4909);
v4902 = v4910;
}
if (!rt_eq(v4890, "0")) {
let v4912 = rt_concat("-", v4890);
v4903 = v4912;
}
}
let v4913 = rt_lookup(v4752, v4903);
if (!rt_eq(v4913, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v4752, v4903, "yes");
let v4915 = g_combine(p_t, "==", v4744, v4902);
let v4916 = v4915;
let v4917 = g_x64(p_t);
if (v4917) {
module_fn_32(p_t, v4916.m_code, "je ", v4763);
}
let v4919 = rt_lookup(v4752, "true");
let v4920 = !rt_eq(v4919, "");
if (v4920) {
let v4921 = rt_lookup(v4752, "false");
v4920 = !rt_eq(v4921, ""); }
if (v4920) {
v4754 = true;
g_emit(p_t, "else {");
}
else {
let v4924 = rt_concat(v4759, "if (");
let v4925 = g_cat(v4924, v4916.m_code, ") {");
g_emit(p_t, v4925);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v4926 = g_block(p_t);
if ((!v4926)) {
v4755 = false;
}
let v4928 = g_x64(p_t);
if (v4928) {
module_fn_15(p_t, "jmp ", v4745);
module_fn_23(p_t, v4763);
}
rt_put(p_t, "scope", v4762);
g_emit(p_t, "}");
v4753 = false;
let v4930 = g_peek(p_t);
if (!rt_eq(v4930, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v4754)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v4933 = g_x64(p_t);
if (v4933) {
module_fn_23(p_t, v4745);
}
let v4935 = g_take(p_t);
return v4755;
}
function g_returnValue(p_t, p_value) {
let v4938 = g_x64(p_t);
if (v4938) {
module_fn_38(p_t, p_value);
return;
}
let v4940 = g_inFrame(p_t);
if (v4940) {
if (!rt_eq(p_value, "")) {
let v4943 = rt_lookup(p_t, "return");
let v4944 = g_typename(v4943);
let v4945 = g_cat("*(", v4944, " *)self->value = ");
let v4946 = g_cat(v4945, p_value, ";");
g_emit(p_t, v4946);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v4950 = g_cat("return ", p_value, ";");
g_emit(p_t, v4950);
}
}
}
function g_debugPoint(p_t) {
let v4953 = rt_lookup(p_t, "pos");
let v4954 = g_key("line", v4953);
let v4955 = rt_lookup(p_t, v4954);
let v4956 = v4955;
let v4957 = rt_eq(v4956, "");
if (!v4957) {
let v4958 = g_parsingTemplate(p_t);
v4957 = v4958; }
if (v4957) {
return;
}
let v4960 = rt_lookup(p_t, "scope");
let v4961 = v4960;
let v4962 = "";
while (true) {
if (!(!rt_eq(v4961, ""))) break;
let v4964 = g_key("visible", v4961);
let v4965 = rt_lookup(p_t, v4964);
let v4966 = rt_concat(v4965, v4962);
v4962 = v4966;
let v4967 = g_key("parent", v4961);
let v4968 = rt_lookup(p_t, v4967);
v4961 = v4968;
}
let v4969 = rt_lookup(p_t, "debugFn");
let v4970 = g_cat("rt_debug(\"", v4969, "\",");
let v4971 = v4970;
let v4972 = g_cat(v4971, v4956, ",{");
let v4973 = g_cat(v4972, v4962, "});");
g_emit(p_t, v4973);
}
function g_cacheLength(p_t) {
let v4976 = rt_hasKey(p_t, "freestanding");
let v4977 = (!v4976);
if (!v4977) {
let v4978 = rt_lookup(p_t, "suspends");
v4977 = !rt_eq(v4978, ""); }
if (v4977) {
return;
}
let v4980 = rt_lookup(p_t, "pos");
let v4981 = rt_number(v4980);
let v4982 = v4981;
let v4983 = rt_add(v4982, 1n);
let v4984 = rt_digits(v4983);
let v4985 = rt_lookup(p_t, v4984);
let v4986 = !rt_eq(v4985, "<");
if (!v4986) {
let v4987 = rt_add(v4982, 2n);
let v4988 = rt_digits(v4987);
let v4989 = rt_lookup(p_t, v4988);
v4986 = !rt_eq(v4989, "bytes"); }
let v4990 = v4986;
if (!v4990) {
let v4991 = rt_add(v4982, 3n);
let v4992 = rt_digits(v4991);
let v4993 = rt_lookup(p_t, v4992);
v4990 = !rt_eq(v4993, "("); }
let v4994 = v4990;
if (!v4994) {
let v4995 = rt_add(v4982, 5n);
let v4996 = rt_digits(v4995);
let v4997 = rt_lookup(p_t, v4996);
v4994 = !rt_eq(v4997, ")"); }
if (v4994) {
return;
}
let v4999 = rt_add(v4982, 4n);
let v5000 = rt_digits(v4999);
let v5001 = rt_lookup(p_t, v5000);
let v5002 = g_findBinding(p_t, v5001);
let v5003 = v5002;
let v5004 = rt_eq(v5003, "");
if (!v5004) {
let v5005 = g_key("kind", v5003);
let v5006 = rt_lookup(p_t, v5005);
v5004 = !rt_eq(v5006, "Str"); }
let v5007 = v5004;
if (!v5007) {
let v5008 = g_key("mut", v5003);
let v5009 = rt_lookup(p_t, v5008);
v5007 = !rt_eq(v5009, ""); }
if (v5007) {
return;
}
let v5011 = module_fn_41(p_t, "Int", "gran_bytes", v5003);
let v5012 = v5011;
rt_put(p_t, "lengthSource", v5003);
rt_put(p_t, "lengthSlot", v5012.m_code);
}
function g_statement(p_t) {
let v5015 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v5015, "")) {
g_debugPoint(p_t);
}
let v5017 = "";
let v5018 = g_peek(p_t);
if (!rt_eq(v5018, "return")) {
let v5020 = g_saveRoots(p_t);
v5017 = v5020;
}
let v5021 = g_accept(p_t, "match");
if (v5021) {
let v5023 = g_matchArms(p_t);
let v5024 = v5023;
g_restoreRoots(p_t, v5017);
return v5024;
}
let v5025 = g_accept(p_t, "if");
if (v5025) {
let v5027 = g_conditional(p_t);
let v5028 = v5027;
g_restoreRoots(p_t, v5017);
return v5028;
}
let v5029 = g_accept(p_t, "while");
if (v5029) {
let v5031 = "";
let v5032 = "";
let v5033 = rt_lookup(p_t, "lengthSource");
let v5034 = v5033;
let v5035 = rt_lookup(p_t, "lengthSlot");
let v5036 = v5035;
g_cacheLength(p_t);
let v5037 = g_x64(p_t);
if (v5037) {
let v5039 = module_fn_22(p_t);
v5031 = v5039;
let v5040 = module_fn_22(p_t);
v5032 = v5040;
module_fn_23(p_t, v5031);
let v5041 = rt_hasKey(p_t, "raw");
if ((!v5041)) {
module_fn_35(p_t);
}
}
g_emit(p_t, "while (true) {");
let v5043 = g_native(p_t);
if (v5043) {
g_emit(p_t, "rt_collect();");
}
let v5045 = g_expression(p_t, 1n);
let v5046 = v5045;
g_same(p_t, "Bool", v5046.m_kind);
g_restoreRoots(p_t, v5017);
let v5047 = g_cat("if (!(", v5046.m_code, ")) break;");
g_emit(p_t, v5047);
let v5048 = g_x64(p_t);
if (v5048) {
module_fn_32(p_t, v5046.m_code, "je ", v5032);
}
let v5050 = g_block(p_t);
rt_put(p_t, "lengthSource", v5034);
rt_put(p_t, "lengthSlot", v5036);
let v5051 = g_x64(p_t);
if (v5051) {
module_fn_15(p_t, "jmp ", v5031);
module_fn_23(p_t, v5032);
}
g_restoreRoots(p_t, v5017);
g_emit(p_t, "}");
return false;
}
let v5053 = g_accept(p_t, "return");
if (v5053) {
let v5055 = rt_lookup(p_t, "return");
let v5056 = v5055;
let v5057 = g_peek(p_t);
if (rt_eq(v5057, ";")) {
g_same(p_t, v5056, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v5056);
let v5060 = g_expression(p_t, 1n);
let v5061 = v5060;
rt_put(p_t, "hint", "");
if (rt_eq(v5061.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v5056, v5061.m_kind);
g_returnValue(p_t, v5061.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v5063 = g_peek(p_t);
let v5064 = rt_eq(v5063, "var");
if (!v5064) {
let v5065 = g_peek(p_t);
v5064 = rt_eq(v5065, "let"); }
if (v5064) {
let v5067 = g_take(p_t);
let v5068 = rt_eq(v5067, "var");
let v5069 = g_identifier(p_t);
let v5070 = v5069;
let v5071 = "";
let v5072 = g_accept(p_t, ":");
if (v5072) {
let v5074 = g_kindOf(p_t);
v5071 = v5074;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v5071);
let v5075 = g_expression(p_t, 1n);
let v5076 = v5075;
rt_put(p_t, "hint", "");
let v5077 = g_accept(p_t, "?");
if (v5077) {
let v5079 = rt_lookup(p_t, "return");
let v5080 = v5079;
let v5081 = g_key("payload", v5076.m_kind);
let v5082 = rt_lookup(p_t, v5081);
let v5083 = v5082;
let v5084 = g_parsingTemplate(p_t);
if (v5084) {
let v5086 = g_Expr("Generic", "");
v5076 = v5086;
}
else {
let v5088 = rt_eq(v5083, "");
if (!v5088) {
let v5089 = g_key("payload", v5080);
let v5090 = rt_lookup(p_t, v5089);
v5088 = rt_eq(v5090, ""); }
if (v5088) {
g_error(p_t, "? needs a Result value and return type");
}
let v5092 = g_x64(p_t);
if (v5092) {
let v5094 = module_fn_22(p_t);
let v5095 = v5094;
module_fn_47(p_t, v5076, false, v5095);
module_fn_38(p_t, v5076.m_code);
module_fn_23(p_t, v5095);
let v5096 = module_fn_41(p_t, v5083, "gran_value", v5076.m_code);
v5076 = v5096;
}
else {
let v5098 = rt_concat(v5076.m_code, ".err");
let v5099 = g_variant(p_t, v5080, false, v5098);
let v5100 = v5099;
let v5101 = g_cat("if (!", v5076.m_code, ".ok) {");
g_emit(p_t, v5101);
g_returnValue(p_t, v5100);
g_emit(p_t, "}");
let v5102 = rt_concat(v5076.m_code, ".val");
let v5103 = g_Expr(v5083, v5102);
v5076 = v5103;
}
}
}
if (!rt_eq(v5071, "")) {
g_same(p_t, v5071, v5076.m_kind);
}
if (rt_eq(v5076.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v5106 = g_fresh(p_t);
let v5107 = g_localSlot(p_t, v5076.m_kind, v5106);
let v5108 = v5107;
let v5109 = g_x64(p_t);
if (v5109) {
let v5111 = v5068;
if (v5111) {
v5111 = rt_eq(v5076.m_kind, "Int"); }
if (v5111) {
let v5113 = module_fn_18(p_t);
v5108 = v5113;
}
else {
let v5115 = module_fn_25(p_t, v5076.m_kind);
v5108 = v5115;
}
module_fn_27(p_t, v5076.m_code, v5108);
}
g_bind(p_t, v5070, v5076.m_kind, v5108, v5068);
let v5116 = g_declaration(p_t, v5076.m_kind, v5108);
let v5117 = rt_concat(v5076.m_code, ";");
let v5118 = g_cat(v5116, " = ", v5117);
g_emit(p_t, v5118);
g_restoreRoots(p_t, v5017);
g_root(p_t, v5076.m_kind, v5108);
}
else {
let v5120 = rt_lookup(p_t, "pos");
let v5121 = rt_number(v5120);
let v5122 = rt_add(v5121, 1n);
let v5123 = rt_digits(v5122);
let v5124 = rt_lookup(p_t, v5123);
let v5125 = v5124;
let v5126 = rt_eq(v5125, "=");
if (!v5126) {
v5126 = rt_eq(v5125, "+="); }
let v5127 = v5126;
if (!v5127) {
v5127 = rt_eq(v5125, "-="); }
let v5128 = v5127;
if (!v5128) {
v5128 = rt_eq(v5125, "*="); }
if (v5128) {
let v5130 = rt_lookup(p_t, "pos");
let v5131 = v5130;
let v5132 = g_identifier(p_t);
let v5133 = g_variable(p_t, v5132, v5131);
let v5134 = v5133;
let v5135 = g_key("mut", v5134.m_code);
let v5136 = rt_lookup(p_t, v5135);
if (rt_eq(v5136, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v5138 = g_take(p_t);
let v5139 = v5138;
let v5140 = g_expression(p_t, 1n);
let v5141 = v5140;
g_same(p_t, v5134.m_kind, v5141.m_kind);
if (!rt_eq(v5139, "=")) {
let v5143 = rt_cut(v5139, 0n, 1n);
let v5144 = g_combine(p_t, v5143, v5134, v5141);
v5141 = v5144;
}
let v5145 = g_x64(p_t);
if (v5145) {
module_fn_27(p_t, v5141.m_code, v5134.m_code);
}
let v5147 = rt_concat(v5141.m_code, ";");
let v5148 = g_cat(v5134.m_code, " = ", v5147);
g_emit(p_t, v5148);
}
else {
let v5150 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v5017);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v5153 = rt_lookup(p_t, "scope");
let v5154 = v5153;
let v5155 = g_fresh(p_t);
let v5156 = v5155;
let v5157 = g_key("parent", v5156);
rt_put(p_t, v5157, v5154);
rt_put(p_t, "scope", v5156);
let v5158 = false;
while (true) {
let v5159 = g_peek(p_t);
if (!(!rt_eq(v5159, "}"))) break;
if (v5158) {
g_error(p_t, "unreachable statement");
}
let v5162 = g_statement(p_t);
v5158 = v5162;
}
let v5163 = g_take(p_t);
rt_put(p_t, "scope", v5154);
return v5158;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v5166 = rt_lookup(p_t, "return");
let v5167 = v5166;
let v5168 = "0";
let v5169 = "NULL";
if (!rt_eq(v5167, "Unit")) {
let v5171 = g_typename(v5167);
let v5172 = g_cat("sizeof(", v5171, ")");
v5168 = v5172;
let v5173 = g_managed(v5167);
if (v5173) {
let v5175 = g_typename(v5167);
let v5176 = rt_concat("rt_trace_", v5175);
v5169 = v5176;
}
}
let v5177 = rt_lookup(p_t, "slots");
let v5178 = g_cat("typedef struct { ", v5177, "} ");
let v5179 = g_cat(v5178, p_frameType, ";");
g_declareType(p_t, v5179);
let v5180 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v5181 = v5180;
let v5182 = rt_lookup(p_t, "traces");
let v5183 = g_cat(p_frameType, " *v = p; (void)v; ", v5182);
let v5184 = v5183;
let v5185 = g_cat(v5181, v5184, "}");
g_declareType(p_t, v5185);
let v5186 = g_key("header", p_name);
let v5187 = rt_lookup(p_t, v5186);
let v5188 = rt_concat(v5187, " {");
g_emit(p_t, v5188);
let v5189 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v5190 = v5189;
let v5191 = g_cat("sizeof(", p_frameType, "), trace_");
let v5192 = g_cat(v5191, p_frameType, ", ");
let v5193 = v5192;
let v5194 = rt_concat(v5169, ");");
let v5195 = g_cat(v5168, ", ", v5194);
let v5196 = g_cat(v5190, v5193, v5195);
g_emit(p_t, v5196);
let v5197 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v5197);
let v5198 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v5198);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v5201 = g_key("body", p_name);
let v5202 = rt_lookup(p_t, v5201);
rt_put(p_t, "pos", v5202);
let v5203 = g_key("space", p_name);
let v5204 = rt_lookup(p_t, v5203);
rt_put(p_t, "currentSpace", v5204);
let v5205 = g_key("generic", p_name);
let v5206 = rt_lookup(p_t, v5205);
let v5207 = v5206;
if (!rt_eq(v5207, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v5207);
rt_put(p_t, "concrete", "Generic");
}
else {
let v5210 = g_key("substitution", p_name);
let v5211 = rt_lookup(p_t, v5210);
rt_put(p_t, "typeVar", v5211);
let v5212 = g_key("actual", p_name);
let v5213 = rt_lookup(p_t, v5212);
rt_put(p_t, "concrete", v5213);
}
let v5214 = g_key("fn", p_name);
let v5215 = rt_lookup(p_t, v5214);
let v5216 = v5215;
rt_put(p_t, "return", v5216);
let v5217 = g_fresh(p_t);
rt_put(p_t, "scope", v5217);
let v5218 = 0n;
let v5219 = g_key("param", p_name);
let v5220 = v5219;
let v5221 = g_key("async", p_name);
let v5222 = rt_lookup(p_t, v5221);
let v5223 = v5222;
rt_put(p_t, "suspends", v5223);
let v5224 = g_x64(p_t);
if (v5224) {
if (!rt_eq(v5216, "Unit")) {
let v5227 = module_fn_24(p_t, v5216);
}
module_fn_33(p_t, p_name);
}
let v5228 = g_key("symbol", p_name);
let v5229 = rt_lookup(p_t, v5228);
let v5230 = rt_concat("Frame_", v5229);
let v5231 = v5230;
let v5232 = g_key("symbol", p_name);
let v5233 = rt_lookup(p_t, v5232);
let v5234 = rt_concat("resume_", v5233);
let v5235 = v5234;
let v5236 = g_inFrame(p_t);
if (v5236) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v5238 = g_cat("static void ", v5235, "(Future self) {");
g_emit(p_t, v5238);
let v5239 = rt_concat(v5231, " *f = self->frame; (void)f;");
g_emit(p_t, v5239);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v5241 = g_key("header", p_name);
let v5242 = rt_lookup(p_t, v5241);
let v5243 = rt_concat(v5242, " {");
g_emit(p_t, v5243);
if (!rt_eq(v5223, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v5245 = g_native(p_t);
if (v5245) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v5247 = rt_digits(v5218);
let v5248 = g_key(v5220, v5247);
let v5249 = rt_lookup(p_t, v5248);
if (!(!rt_eq(v5249, ""))) break;
let v5251 = rt_digits(v5218);
let v5252 = g_key(v5220, v5251);
let v5253 = rt_lookup(p_t, v5252);
let v5254 = v5253;
let v5255 = g_parameterKind(p_t, p_name, v5218);
let v5256 = v5255;
let v5257 = rt_concat("p_", v5254);
let v5258 = v5257;
let v5259 = g_localSlot(p_t, v5256, v5258);
let v5260 = v5259;
let v5261 = g_x64(p_t);
if (v5261) {
let v5263 = module_fn_25(p_t, v5256);
v5260 = v5263;
let v5264 = module_fn_26(p_t, v5218);
module_fn_21(p_t, v5260, v5264, false);
}
let v5265 = g_inFrame(p_t);
if (v5265) {
let v5267 = rt_lookup(p_t, "initSlots");
let v5268 = g_cat(v5260, " = ", v5258);
let v5269 = g_cat(v5267, v5268, "; ");
rt_put(p_t, "initSlots", v5269);
}
g_bind(p_t, v5254, v5256, v5260, false);
g_root(p_t, v5256, v5260);
let v5270 = rt_add(v5218, 1n);
v5218 = v5270;
}
let v5271 = g_native(p_t);
if (v5271) {
g_emit(p_t, "rt_collect();");
}
let v5273 = g_x64(p_t);
if (v5273) {
module_fn_36(p_t, v5218);
}
let v5275 = g_block(p_t);
let v5276 = v5275;
let v5277 = !rt_eq(v5216, "Unit");
if (v5277) {
v5277 = (!v5276); }
if (v5277) {
let v5279 = rt_concat("missing return in ", p_name);
g_error(p_t, v5279);
}
if ((!v5276)) {
let v5281 = g_inFrame(p_t);
if (v5281) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v5284 = g_x64(p_t);
if (v5284) {
if ((!v5276)) {
module_fn_38(p_t, "");
}
module_fn_39(p_t);
}
let v5287 = g_inFrame(p_t);
if (v5287) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v5223, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v5290 = g_inFrame(p_t);
let v5291 = v5290;
if (v5291) {
let v5292 = g_parsingTemplate(p_t);
v5291 = (!v5292); }
if (v5291) {
g_taskConstructor(p_t, p_name, v5231, v5235);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v5296 = rt_concat(p_name, "Host");
let v5297 = rt_lookup(p_t, v5296);
if (rt_eq(v5297, "")) {
return "";
}
let v5299 = g_cat("selfhost/", p_name, p_suffix);
let v5300 = rt_resource(v5299);
let v5301 = rt_concat("\n", v5300);
return v5301;
}
function g_extensions(p_t, p_suffix) {
let v5304 = g_extension(p_t, "streams", p_suffix);
let v5305 = g_extension(p_t, "sqlite", p_suffix);
let v5306 = g_extension(p_t, "network", p_suffix);
let v5307 = g_cat(v5304, v5305, v5306);
let v5308 = v5307;
let v5309 = g_extension(p_t, "server", p_suffix);
let v5310 = v5309;
if (!rt_eq(v5310, "")) {
let v5312 = rt_concat("selfhost/channels", p_suffix);
let v5313 = rt_resource(v5312);
let v5314 = g_cat(v5310, "\n", v5313);
v5310 = v5314;
}
let v5315 = g_extension(p_t, "parallel", p_suffix);
let v5316 = g_extension(p_t, "redis", p_suffix);
let v5317 = rt_concat(v5315, v5316);
let v5318 = v5317;
let v5319 = g_extension(p_t, "download", p_suffix);
let v5320 = g_cat(v5308, v5318, v5319);
let v5321 = g_extension(p_t, "scheduler", p_suffix);
let v5322 = g_cat(v5320, v5310, v5321);
return v5322;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
let v5326 = rt_eq(p_mode, "--asm-x64-linux");
if (!v5326) {
v5326 = rt_eq(p_mode, "--linux-x64"); }
let v5327 = v5326;
if (!v5327) {
v5327 = rt_eq(p_mode, "--windows-x64"); }
if (v5327) {
rt_put(p_t, "machine", "yes");
}
let v5329 = rt_eq(p_mode, "--linux-x64");
if (!v5329) {
v5329 = rt_eq(p_mode, "--windows-x64"); }
if (v5329) {
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_61(p_t);
}
rt_put(p_t, "counter", "0");
let v5331 = rt_eq(p_mode, "--web");
let v5332 = rt_eq(p_mode, "--c");
if (!v5332) {
v5332 = rt_eq(p_mode, "--native"); }
let v5333 = v5332;
if (v5333) {
rt_put(p_t, "native", "yes");
}
if (v5331) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v5336 = g_peek(p_t);
let v5337 = v5336;
let v5338 = !rt_eq(v5337, "");
if (v5338) {
v5338 = !rt_eq(v5337, "enum"); }
let v5339 = v5338;
if (v5339) {
v5339 = !rt_eq(v5337, "async"); }
let v5340 = v5339;
if (v5340) {
v5340 = !rt_eq(v5337, "fn"); }
let v5341 = v5340;
if (v5341) {
v5341 = !rt_eq(v5337, "mod"); }
let v5342 = v5341;
if (v5342) {
v5342 = !rt_eq(v5337, "struct"); }
let v5343 = v5342;
if (v5343) {
v5343 = !rt_eq(v5337, "interface"); }
let v5344 = v5343;
if (v5344) {
v5344 = !rt_eq(v5337, "impl"); }
if (v5344) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v5346 = rt_lookup(p_t, "nextToken");
let v5347 = v5346;
let v5348 = rt_number(v5347);
let v5349 = rt_sub(v5348, 1n);
let v5350 = rt_digits(v5349);
let v5351 = v5350;
rt_put(p_t, v5351, "}");
let v5352 = rt_concat("@", v5347);
let v5353 = rt_concat("@", v5351);
let v5354 = rt_lookup(p_t, v5353);
rt_put(p_t, v5352, v5354);
let v5355 = rt_number(v5347);
let v5356 = rt_add(v5355, 1n);
let v5357 = rt_digits(v5356);
rt_put(p_t, "nextToken", v5357);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v5358 = g_scan(p_t, p_file, "", 0n, false);
let v5359 = v5358;
let v5360 = rt_hasKey(p_t, "imports");
if (v5360) {
let v5362 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v5362);
let v5363 = g_scan(p_t, p_file, "", v5359, false);
v5359 = v5363;
}
let v5364 = rt_hasKey(p_t, "assets");
if (v5364) {
let v5366 = rt_lookup(p_t, "assets");
let v5367 = g_cat("mod assets {\n", v5366, "}");
g_lex(p_t, "<embedded assets>", v5367);
let v5368 = g_scan(p_t, "<embedded assets>", "", v5359, false);
v5359 = v5368;
}
let v5369 = g_standardLibrary(p_t, v5359);
let v5370 = v5369;
let v5371 = rt_lookup(p_t, "fn:main");
let v5372 = !rt_eq(v5371, "Unit");
if (!v5372) {
let v5373 = rt_lookup(p_t, "params:main");
v5372 = !rt_eq(v5373, ""); }
if (v5372) {
g_error(p_t, "expected fn main()");
}
let v5375 = 0n;
let v5376 = rt_digits(v5370);
rt_put(p_t, "count", v5376);
while (true) {
let v5377 = rt_lookup(p_t, "count");
let v5378 = rt_number(v5377);
if (!((v5375<v5378))) break;
let v5380 = rt_digits(v5375);
let v5381 = g_key("function", v5380);
let v5382 = rt_lookup(p_t, v5381);
let v5383 = v5382;
g_body(p_t, v5383);
let v5384 = rt_add(v5375, 1n);
v5375 = v5384;
}
let v5385 = rt_hasKey(p_t, "freestanding");
if (v5385) {
let v5387 = module_fn_114(p_t);
return v5387;
}
let v5388 = module_fn_12(p_t);
if (v5388) {
let v5390 = module_fn_63(p_t);
return v5390;
}
let v5391 = g_x64(p_t);
if (v5391) {
let v5393 = rt_finish(p_t);
let v5394 = rt_concat(v5393, ".section .note.GNU-stack,\"\",@progbits\n");
return v5394;
}
let v5395 = "g_main();";
let v5396 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v5396, "")) {
let v5398 = rt_concat(v5395, " rt_dispatch();");
v5395 = v5398;
}
if (v5333) {
let v5400 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v5395, " return 0; }");
g_emit(p_t, v5400);
let v5401 = rt_lookup(p_t, "types");
let v5402 = rt_lookup(p_t, "prototypes");
let v5403 = rt_concat(v5401, v5402);
let v5404 = v5403;
let v5405 = rt_resource("selfhost/runtime.c");
let v5406 = v5405;
let v5407 = rt_lookup(p_t, "io");
if (rt_eq(v5407, "yes")) {
let v5409 = rt_resource("selfhost/io.c");
let v5410 = g_cat(v5406, "\n", v5409);
v5406 = v5410;
}
let v5411 = rt_lookup(p_t, "serverHost");
let v5412 = !rt_eq(v5411, "");
if (!v5412) {
let v5413 = rt_lookup(p_t, "redisHost");
v5412 = !rt_eq(v5413, ""); }
if (v5412) {
let v5415 = rt_concat("#define GRAN_SERVER 1\n", v5406);
v5406 = v5415;
}
let v5416 = g_extensions(p_t, ".c");
let v5417 = rt_concat(v5406, v5416);
let v5418 = rt_finish(p_t);
let v5419 = rt_concat(v5404, v5418);
let v5420 = g_cat(v5417, "\n", v5419);
return v5420;
}
let v5421 = rt_resource("granlang/core.js");
let v5422 = rt_resource("selfhost/values.js");
let v5423 = g_cat(v5421, "\n", v5422);
let v5424 = v5423;
if (v5331) {
let v5426 = "";
if (!rt_eq(p_css, "")) {
let v5428 = rt_readText(p_css);
v5426 = v5428;
}
let v5429 = rt_lookup(p_t, "fn:update");
let v5430 = !rt_eq(v5429, "Unit");
if (!v5430) {
let v5431 = rt_lookup(p_t, "params:update");
v5430 = !rt_eq(v5431, "Str:Str:"); }
if (v5430) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v5433 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v5434 = g_cat(v5433, v5426, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v5435 = v5434;
let v5436 = rt_resource("granlang/browser.js");
let v5437 = rt_resource("selfhost/wire.js");
let v5438 = g_cat(v5436, "\n", v5437);
let v5439 = g_cat(v5424, "\n", v5438);
let v5440 = v5439;
let v5441 = g_cat(v5435, v5440, "\n");
let v5442 = rt_finish(p_t);
let v5443 = g_cat(v5441, v5442, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v5443;
}
let v5444 = rt_concat("reset(); ", v5395);
g_emit(p_t, v5444);
let v5445 = rt_resource("selfhost/node.js");
let v5446 = v5445;
if (p_debug) {
let v5448 = rt_resource("selfhost/debug.js");
let v5449 = g_cat(v5446, "\n", v5448);
v5446 = v5449;
}
let v5450 = rt_lookup(p_t, "io");
if (rt_eq(v5450, "yes")) {
let v5452 = rt_resource("selfhost/io.js");
let v5453 = g_cat(v5446, "\n", v5452);
v5446 = v5453;
}
let v5454 = g_cat("\"use strict\";\n", v5424, "\n");
let v5455 = g_extensions(p_t, ".js");
let v5456 = rt_concat(v5446, v5455);
let v5457 = rt_finish(p_t);
let v5458 = rt_concat("\n", v5457);
let v5459 = g_cat(v5454, v5456, v5458);
return v5459;
}
function g_embedded(p_out, p_text) {
let v5462 = 0n;
let v5463 = 0n;
while (true) {
let v5464 = rt_bytes(p_text);
if (!((v5462<v5464))) break;
let v5466 = rt_byteAt(p_text, v5462);
let v5467 = v5466;
let v5468 = (v5467==34n);
if (!v5468) {
v5468 = (v5467==92n); }
let v5469 = v5468;
if (!v5469) {
v5469 = (v5467<32n); }
if (v5469) {
let v5471 = rt_cut(p_text, v5463, v5462);
rt_pushText(p_out, v5471);
if ((v5467==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v5467==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v5467==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v5467==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v5467==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v5478 = rt_add(v5462, 1n);
v5463 = v5478;
}
let v5479 = rt_add(v5462, 1n);
v5462 = v5479;
}
let v5480 = rt_cut(p_text, v5463, v5462);
rt_pushText(p_out, v5480);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v5483 = rt_concat(p_dir, "/shared.gran");
let v5484 = rt_readText(v5483);
let v5485 = rt_concat(v5484, "\n");
let v5486 = v5485;
let v5487 = rt_concat(p_dir, "/client.gran");
let v5488 = v5487;
let v5489 = rt_concat(p_dir, "/client.css");
let v5490 = rt_readText(v5488);
let v5491 = rt_concat(v5486, v5490);
let v5492 = rt_dictionary();
let v5493 = g_compile(v5488, "--web", v5489, v5491, false, v5492);
let v5494 = v5493;
let v5495 = rt_dictionary();
let v5496 = v5495;
rt_pushText(v5496, v5486);
rt_pushText(v5496, "fn clientPage() -> Str { return \"");
g_embedded(v5496, v5494);
let v5497 = rt_concat(p_dir, "/portable.gran");
let v5498 = rt_readText(v5497);
rt_pushText(v5496, v5498);
let v5499 = rt_finish(v5496);
return v5499;
}
function g_projectTests(p_dir, p_nativeTests) {
let v5502 = "--js";
let v5503 = rt_independent();
if (v5503) {
let v5505 = rt_machineTarget();
v5502 = v5505;
}
else {
if (p_nativeTests) {
v5502 = "--native";
}
}
let v5507 = 0n;
let v5508 = rt_hostEnter(p_dir);
module_fn_65(v5508);
let v5509 = module_fn_79(".", "test");
let v5510 = v5509;
let v5511 = module_fn_67("tests");
let v5512 = v5511;
let v5513 = 0n;
let v5514 = 0n;
while (true) {
let v5515 = rt_lookup(v5512, "length");
let v5516 = rt_number(v5515);
if (!((v5514<v5516))) break;
let v5518 = rt_digits(v5514);
let v5519 = rt_lookup(v5512, v5518);
let v5520 = v5519;
let v5521 = module_fn_69(v5520);
if (v5521) {
let v5523 = rt_dictionary();
let v5524 = v5523;
let v5525 = rt_readText(v5520);
let v5526 = v5525;
let v5527 = module_fn_81(v5524, v5510);
rt_put(v5524, "imports", v5527);
rt_put(v5524, "testEntry", v5520);
let v5528 = rt_runtimeFree();
if (v5528) {
rt_put(v5524, "freestanding", "yes");
}
let v5530 = g_standaloneDriver();
if (v5530) {
rt_put(v5524, "standalone", "yes");
}
let v5532 = rt_concat("RUN ", v5520);
rt_printStr(v5532);
let v5533 = g_compile(v5520, v5502, "", v5526, false, v5524);
let v5534 = v5533;
let v5535 = rt_hostRunTest(v5534, v5502);
if ((v5535==0n)) {
let v5537 = rt_concat("PASS ", v5520);
rt_printStr(v5537);
}
else {
let v5539 = rt_add(v5507, 1n);
v5507 = v5539;
let v5540 = rt_concat("FAIL ", v5520);
rt_hostError(v5540);
}
let v5541 = rt_add(v5513, 1n);
v5513 = v5541;
}
let v5542 = rt_add(v5514, 1n);
v5514 = v5542;
}
if ((v5513==0n)) {
rt_fail("no GRAN test programs");
}
if ((v5507>0n)) {
let v5545 = rt_digits(v5507);
let v5546 = rt_digits(v5513);
let v5547 = rt_concat(v5546, " failed");
let v5548 = g_cat(v5545, " of ", v5547);
rt_fail(v5548);
}
}
function g_main() {
let v5551 = rt_argument(1n);
let v5552 = v5551;
if (rt_eq(v5552, "--version")) {
let v5554 = g_standaloneDriver();
if (v5554) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (standalone)");
}
else {
let v5556 = rt_runtimeFree();
if (v5556) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (freestanding)");
}
else {
let v5558 = rt_machineTarget();
if (rt_eq(v5558, "--native")) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (native host)");
}
else {
rt_printStr("GRAN self-hosted 1.0.0-testing.0");
}
}
}
return;
}
let v5561 = rt_eq(v5552, "--help");
if (!v5561) {
v5561 = rt_eq(v5552, ""); }
if (v5561) {
rt_printStr("gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
rt_printStr("gran init|lock|test [DIR]");
rt_printStr("gran fetch [DIR] [--from PACKAGE_DIRECTORY]");
rt_printStr("gran check|run FILE.gran|DIR");
rt_printStr("gran build DIR -o OUTPUT [--embed NAME FILE]");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("gran build --freestanding [--standalone] [--linux-x64|--windows-x64] FILE -o OUTPUT");
rt_printStr("--standalone excludes SQLite, outbound DNS and HTTPS. Local HTTPS listeners are supported.");
let v5563 = rt_runtimeFree();
if (v5563) {
rt_printStr("gran build [--native|--web|--windows-x64|--linux-x64] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v5552, "rebuild")) {
let v5567 = 2n;
let v5568 = "";
let v5569 = g_standaloneDriver();
let v5570 = v5569;
let v5571 = rt_argument(v5567);
if (rt_eq(v5571, "--standalone")) {
v5570 = true;
let v5573 = rt_add(v5567, 1n);
v5567 = v5573;
}
let v5574 = rt_argument(v5567);
if (rt_eq(v5574, "--from")) {
let v5576 = rt_add(v5567, 1n);
let v5577 = rt_argument(v5576);
v5568 = v5577;
if (rt_eq(v5568, "")) {
rt_fail("--from requires a trusted source directory");
}
let v5579 = rt_add(v5567, 2n);
v5567 = v5579;
}
let v5580 = rt_argument(v5567);
let v5581 = !rt_eq(v5580, "-o");
if (!v5581) {
let v5582 = rt_add(v5567, 1n);
let v5583 = rt_argument(v5582);
v5581 = rt_eq(v5583, ""); }
let v5584 = v5581;
if (!v5584) {
let v5585 = rt_add(v5567, 2n);
let v5586 = rt_argument(v5585);
v5584 = !rt_eq(v5586, ""); }
if (v5584) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v5588 = rt_machineTarget();
let v5589 = v5588;
if (rt_eq(v5589, "")) {
rt_fail("rebuild requires Windows or Linux x64");
}
let v5591 = rt_dictionary();
let v5592 = v5591;
if (!rt_eq(v5589, "--native")) {
rt_put(v5592, "freestanding", "yes");
}
rt_put(v5592, "compilerSources", "yes");
if (v5570) {
rt_put(v5592, "standalone", "yes");
}
rt_put(v5592, "sourceRoot", v5568);
let v5595 = "selfhost/compiler.gran";
if (rt_eq(v5589, "--native")) {
if (v5570) {
rt_fail("--standalone requires the freestanding x64 compiler");
}
let v5598 = g_kit(v5592, v5595);
let v5599 = g_compile(v5595, v5589, "", v5598, false, v5592);
let v5600 = v5599;
let v5601 = rt_add(v5567, 1n);
let v5602 = rt_argument(v5601);
let v5603 = rt_concat("#define GRAN_NATIVE_HOST 1\n", v5600);
rt_linkNative(v5602, v5603);
}
else {
let v5605 = rt_add(v5567, 1n);
let v5606 = rt_argument(v5605);
let v5607 = g_kit(v5592, v5595);
let v5608 = g_compile(v5595, v5589, "", v5607, false, v5592);
rt_saveHex(v5606, v5608);
}
return;
}
let v5609 = rt_eq(v5552, "init");
if (!v5609) {
v5609 = rt_eq(v5552, "lock"); }
let v5610 = v5609;
if (!v5610) {
v5610 = rt_eq(v5552, "fetch"); }
let v5611 = v5610;
if (!v5611) {
v5611 = rt_eq(v5552, "test"); }
if (v5611) {
let v5613 = rt_argument(2n);
let v5614 = v5613;
if (rt_eq(v5614, "")) {
v5614 = ".";
}
let v5616 = rt_eq(v5552, "fetch");
if (v5616) {
let v5617 = rt_eq(v5614, "--from");
if (!v5617) {
let v5618 = rt_argument(3n);
v5617 = rt_eq(v5618, "--from"); }
v5616 = v5617; }
if (v5616) {
let v5620 = 3n;
if (rt_eq(v5614, "--from")) {
v5614 = ".";
v5620 = 2n;
}
let v5622 = rt_add(v5620, 1n);
let v5623 = rt_argument(v5622);
let v5624 = v5623;
let v5625 = rt_eq(v5624, "");
if (!v5625) {
let v5626 = rt_add(v5620, 2n);
let v5627 = rt_argument(v5626);
v5625 = !rt_eq(v5627, ""); }
let v5628 = v5625;
if (!v5628) {
let v5629 = rt_hostKind(v5624);
v5628 = !rt_eq(v5629, "dir"); }
if (v5628) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v5631 = module_fn_80(v5614, v5552, v5624);
let v5632 = v5631;
return;
}
let v5633 = rt_eq(v5552, "test");
if (v5633) {
v5633 = rt_eq(v5614, "--native"); }
let v5634 = v5633;
if (v5634) {
let v5635 = rt_argument(3n);
v5634 = rt_eq(v5635, ""); }
if (v5634) {
g_projectTests(".", true);
return;
}
let v5637 = rt_argument(3n);
let v5638 = !rt_eq(v5637, "");
if (v5638) {
let v5639 = rt_eq(v5552, "test");
if (v5639) {
let v5640 = rt_argument(3n);
v5639 = rt_eq(v5640, "--native"); }
let v5641 = v5639;
if (v5641) {
let v5642 = rt_argument(4n);
v5641 = rt_eq(v5642, ""); }
v5638 = (!v5641); }
if (v5638) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v5552, "test")) {
let v5645 = rt_argument(3n);
g_projectTests(v5614, rt_eq(v5645, "--native"));
return;
}
if (rt_eq(v5552, "init")) {
module_fn_72(v5614);
}
let v5647 = module_fn_79(v5614, v5552);
let v5648 = v5647;
return;
}
let v5649 = !rt_eq(v5552, "build");
if (v5649) {
v5649 = !rt_eq(v5552, "check"); }
let v5650 = v5649;
if (v5650) {
v5650 = !rt_eq(v5552, "run"); }
let v5651 = v5650;
if (v5651) {
v5651 = !rt_eq(v5552, "debug"); }
if (v5651) {
rt_fail("expected build, check or run (use --help)");
}
let v5653 = "--js";
let v5654 = rt_independent();
let v5655 = v5654;
if (v5655) {
v5655 = !rt_eq(v5552, "debug"); }
if (v5655) {
let v5657 = rt_machineTarget();
v5653 = v5657;
}
let v5658 = "";
let v5659 = "";
let v5660 = "";
let v5661 = false;
let v5662 = false;
let v5663 = false;
let v5664 = g_standaloneDriver();
let v5665 = v5664;
let v5666 = false;
let v5667 = rt_dictionary();
let v5668 = v5667;
let v5669 = 2n;
while (true) {
let v5670 = rt_argument(v5669);
if (!(!rt_eq(v5670, ""))) break;
let v5672 = rt_argument(v5669);
let v5673 = v5672;
let v5674 = rt_eq(v5673, "--web");
if (!v5674) {
v5674 = rt_eq(v5673, "--js"); }
let v5675 = v5674;
if (!v5675) {
v5675 = rt_eq(v5673, "--native"); }
let v5676 = v5675;
if (!v5676) {
v5676 = rt_eq(v5673, "--c"); }
let v5677 = v5676;
if (!v5677) {
v5677 = rt_eq(v5673, "--elf-x64-linux"); }
let v5678 = v5677;
if (!v5678) {
v5678 = rt_eq(v5673, "--asm-x64-linux"); }
let v5679 = v5678;
if (!v5679) {
v5679 = rt_eq(v5673, "--linux-x64"); }
let v5680 = v5679;
if (!v5680) {
v5680 = rt_eq(v5673, "--windows-x64"); }
if (v5680) {
v5653 = v5673;
v5666 = true;
}
else {
if (rt_eq(v5673, "--standalone")) {
v5665 = true;
v5663 = true;
}
else {
if (rt_eq(v5673, "--freestanding")) {
v5663 = true;
}
else {
if (rt_eq(v5673, "--embed")) {
let v5685 = rt_add(v5669, 1n);
let v5686 = rt_argument(v5685);
let v5687 = v5686;
let v5688 = rt_add(v5669, 2n);
let v5689 = rt_argument(v5688);
let v5690 = v5689;
let v5691 = module_fn_70(v5687);
let v5692 = (!v5691);
if (!v5692) {
v5692 = rt_eq(v5690, ""); }
if (v5692) {
rt_fail("--embed requires NAME FILE");
}
let v5694 = rt_hasKey(v5668, v5687);
if (v5694) {
let v5696 = rt_concat("duplicate asset ", v5687);
rt_fail(v5696);
}
rt_put(v5668, v5687, v5690);
let v5697 = g_cat("fn ", v5687, "() -> Str { return \"");
rt_pushText(v5668, v5697);
let v5698 = rt_hostReadSmall(v5690);
g_embedded(v5668, v5698);
let v5699 = rt_add(v5669, 2n);
v5669 = v5699;
}
else {
if (rt_eq(v5673, "--fullstack")) {
v5662 = true;
}
else {
if (rt_eq(v5673, "--stdin")) {
v5661 = true;
}
else {
if (rt_eq(v5673, "-o")) {
let v5703 = rt_add(v5669, 1n);
v5669 = v5703;
let v5704 = rt_argument(v5669);
v5659 = v5704;
if (rt_eq(v5659, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v5673, "--css")) {
let v5707 = rt_add(v5669, 1n);
v5669 = v5707;
let v5708 = rt_argument(v5669);
v5660 = v5708;
if (rt_eq(v5660, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v5710 = rt_eq(v5658, "");
if (v5710) {
let v5711 = rt_byteAt(v5673, 0n);
v5710 = (v5711!=45n); }
if (v5710) {
v5658 = v5673;
}
else {
let v5714 = rt_concat("unexpected argument ", v5673);
rt_fail(v5714);
}
}
}
}
}
}
}
}
}
let v5715 = rt_add(v5669, 1n);
v5669 = v5715;
}
let v5716 = rt_eq(v5658, "");
if (v5716) {
v5716 = (!v5661); }
let v5717 = v5716;
if (v5717) {
v5717 = (!v5662); }
let v5718 = v5717;
if (v5718) {
let v5719 = rt_hostKind("gran.json");
v5718 = rt_eq(v5719, "file"); }
if (v5718) {
v5658 = ".";
}
if (rt_eq(v5658, "")) {
rt_fail("missing source path");
}
let v5722 = v5663;
if (v5722) {
let v5723 = rt_eq(v5653, "--native");
if (!v5723) {
v5723 = (!v5666); }
v5722 = v5723; }
let v5724 = v5722;
if (!v5724) {
let v5725 = rt_independent();
let v5726 = v5725;
if (v5726) {
v5726 = rt_eq(v5653, "--native"); }
v5724 = v5726; }
if (v5724) {
let v5728 = rt_machineTarget();
v5653 = v5728;
}
let v5729 = rt_runtimeFree();
let v5730 = v5729;
if (v5730) {
let v5731 = rt_eq(v5653, "--js");
if (!v5731) {
v5731 = rt_eq(v5653, "--c"); }
let v5732 = v5731;
if (!v5732) {
v5732 = rt_eq(v5552, "debug"); }
v5730 = v5732; }
if (v5730) {
rt_fail("this target requires the hosted compiler");
}
let v5734 = v5663;
if (v5734) {
v5734 = !rt_eq(v5653, "--windows-x64"); }
let v5735 = v5734;
if (v5735) {
v5735 = !rt_eq(v5653, "--linux-x64"); }
if (v5735) {
rt_fail("--freestanding needs a native x64 target");
}
let v5737 = !rt_eq(v5660, "");
if (v5737) {
v5737 = !rt_eq(v5653, "--web"); }
if (v5737) {
rt_fail("--css needs --web");
}
let v5739 = rt_eq(v5552, "build");
if (v5739) {
v5739 = rt_eq(v5659, ""); }
if (v5739) {
rt_fail("build requires -o OUTPUT");
}
let v5741 = !rt_eq(v5552, "build");
if (v5741) {
v5741 = !rt_eq(v5659, ""); }
if (v5741) {
rt_fail("-o requires build");
}
let v5743 = rt_eq(v5552, "run");
if (v5743) {
v5743 = !rt_eq(v5653, "--js"); }
let v5744 = v5743;
if (v5744) {
let v5745 = rt_machineTarget();
v5744 = !rt_eq(v5653, v5745); }
if (v5744) {
rt_fail("run requires JS or the current native platform");
}
let v5747 = rt_eq(v5552, "debug");
if (v5747) {
v5747 = !rt_eq(v5653, "--js"); }
if (v5747) {
rt_fail("debug uses JS");
}
let v5749 = "";
let v5750 = rt_dictionary();
let v5751 = v5750;
let v5752 = v5663;
if (!v5752) {
let v5753 = rt_runtimeFree();
let v5754 = v5753;
if (v5754) {
let v5755 = rt_eq(v5653, "--windows-x64");
if (!v5755) {
v5755 = rt_eq(v5653, "--linux-x64"); }
v5754 = v5755; }
v5752 = v5754; }
if (v5752) {
rt_put(v5751, "freestanding", "yes");
}
if (v5665) {
rt_put(v5751, "standalone", "yes");
}
let v5758 = rt_finish(v5668);
let v5759 = v5758;
if (!rt_eq(v5759, "")) {
let v5761 = v5661;
if (!v5761) {
v5761 = rt_eq(v5653, "--web"); }
let v5762 = v5761;
if (!v5762) {
v5762 = rt_eq(v5653, "--elf-x64-linux"); }
if (v5762) {
rt_fail("incompatible --embed target");
}
rt_put(v5751, "assets", v5759);
}
if (v5662) {
let v5765 = v5661;
if (!v5765) {
v5765 = !rt_eq(v5660, ""); }
let v5766 = v5765;
if (!v5766) {
v5766 = rt_eq(v5653, "--web"); }
let v5767 = v5766;
if (!v5767) {
v5767 = rt_eq(v5552, "debug"); }
if (v5767) {
rt_fail("incompatible full-stack flags");
}
let v5769 = g_fullstack(v5658);
v5749 = v5769;
let v5770 = rt_concat(v5658, "/portable.gran");
v5658 = v5770;
}
else {
if (v5661) {
if (!rt_eq(v5552, "check")) {
rt_fail("--stdin requires check");
}
let v5773 = rt_hostRead(v5751, "", true);
v5749 = v5773;
let v5774 = rt_hasKey(v5751, "error");
if (v5774) {
let v5776 = rt_lookup(v5751, "error");
rt_fail(v5776);
}
}
else {
let v5777 = rt_hostKind(v5658);
if (rt_eq(v5777, "dir")) {
if (rt_eq(v5653, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v5780 = module_fn_79(v5658, v5552);
let v5781 = v5780;
let v5782 = rt_concat(v5658, "/main.gran");
v5658 = v5782;
let v5783 = rt_readText(v5658);
v5749 = v5783;
let v5784 = module_fn_81(v5751, v5781);
rt_put(v5751, "imports", v5784);
}
else {
let v5786 = rt_readText(v5658);
v5749 = v5786;
}
}
}
let v5787 = g_compile(v5658, v5653, v5660, v5749, rt_eq(v5552, "debug"), v5751);
let v5788 = v5787;
if (rt_eq(v5653, "--elf-x64-linux")) {
module_fn_11(v5658, v5749, v5659);
return;
}
if (rt_eq(v5552, "check")) {
return;
}
let v5791 = rt_eq(v5653, "--linux-x64");
if (!v5791) {
v5791 = rt_eq(v5653, "--windows-x64"); }
if (v5791) {
if (rt_eq(v5552, "run")) {
rt_runImage(v5788);
}
else {
rt_saveHex(v5659, v5788);
}
return;
}
let v5795 = rt_eq(v5552, "run");
if (v5795) {
v5795 = rt_eq(v5653, "--native"); }
if (v5795) {
rt_runImage(v5788);
return;
}
let v5797 = rt_eq(v5552, "run");
if (!v5797) {
v5797 = rt_eq(v5552, "debug"); }
if (v5797) {
rt_executeJS(v5788);
return;
}
if (rt_eq(v5653, "--native")) {
rt_linkNative(v5659, v5788);
}
else {
rt_saveText(v5659, v5788);
}
}
function module_fn_207(p_id, p_suffix) {
let v5803 = rt_digits(p_id);
let v5804 = rt_concat(v5803, ":");
let v5805 = rt_concat(v5804, p_suffix);
return v5805;
}
function module_fn_208(p_doc, p_id) {
let v5808 = module_fn_207(p_id, "kind");
let v5809 = rt_lookup(p_doc, v5808);
return v5809;
}
function module_fn_209(p_doc, p_id) {
let v5812 = module_fn_207(p_id, "value");
let v5813 = rt_lookup(p_doc, v5812);
return v5813;
}
function module_fn_210(p_doc, p_id) {
let v5816 = module_fn_207(p_id, "size");
let v5817 = rt_lookup(p_doc, v5816);
let v5818 = v5817;
if (rt_eq(v5818, "")) {
return 0n;
}
let v5820 = rt_number(v5818);
return v5820;
}
function module_fn_211(p_doc, p_id, p_index) {
let v5823 = (p_index<0n);
if (!v5823) {
let v5824 = module_fn_210(p_doc, p_id);
v5823 = (p_index>=v5824); }
if (v5823) {
let v5826 = rt_neg(1n);
return v5826;
}
let v5827 = rt_digits(p_index);
let v5828 = module_fn_207(p_id, v5827);
let v5829 = rt_lookup(p_doc, v5828);
let v5830 = rt_number(v5829);
return v5830;
}
function module_fn_212(p_doc, p_id, p_index) {
let v5833 = module_fn_211(p_doc, p_id, p_index);
let v5834 = module_fn_207(v5833, "key");
let v5835 = rt_lookup(p_doc, v5834);
return v5835;
}
function module_fn_213(p_doc, p_id, p_key) {
let v5838 = rt_concat(":", p_key);
let v5839 = module_fn_207(p_id, v5838);
let v5840 = rt_lookup(p_doc, v5839);
let v5841 = v5840;
if (rt_eq(v5841, "")) {
let v5843 = rt_neg(1n);
return v5843;
}
let v5844 = rt_number(v5841);
return v5844;
}
function module_fn_214(p_s, p_i, p_message) {
let v5847 = 1n;
let v5848 = 1n;
let v5849 = 0n;
while (true) {
if (!((v5849<p_i))) break;
let v5851 = rt_byteAt(p_s, v5849);
let v5852 = v5851;
let v5853 = (v5852==13n);
if (!v5853) {
v5853 = (v5852==10n); }
if (v5853) {
let v5855 = (v5852!=10n);
if (!v5855) {
let v5856 = rt_sub(v5849, 1n);
let v5857 = rt_byteAt(p_s, v5856);
v5855 = (v5857!=13n); }
if (v5855) {
let v5859 = rt_add(v5847, 1n);
v5847 = v5859;
}
v5848 = 1n;
}
else {
let v5861 = rt_add(v5848, 1n);
v5848 = v5861;
}
let v5862 = rt_add(v5849, 1n);
v5849 = v5862;
}
let v5863 = rt_digits(v5847);
let v5864 = rt_concat("JSON ", v5863);
let v5865 = rt_digits(v5848);
let v5866 = rt_concat(":", v5865);
let v5867 = rt_concat(": ", p_message);
let v5868 = rt_concat(v5866, v5867);
let v5869 = rt_concat(v5864, v5868);
return v5869;
}
function module_fn_215(p_s, p_pos) {
let v5872 = p_pos;
while (true) {
if (!(true)) break;
let v5874 = rt_byteAt(p_s, v5872);
let v5875 = v5874;
let v5876 = (v5875!=32n);
if (v5876) {
v5876 = (v5875!=9n); }
let v5877 = v5876;
if (v5877) {
v5877 = (v5875!=10n); }
let v5878 = v5877;
if (v5878) {
v5878 = (v5875!=13n); }
if (v5878) {
return v5872;
}
let v5880 = rt_add(v5872, 1n);
v5872 = v5880;
}
return v5872;
}
function module_fn_216(p_s, p_start) {
let v5883 = 0n;
let v5884 = p_start;
while (true) {
let v5885 = rt_add(p_start, 4n);
if (!((v5884<v5885))) break;
let v5887 = rt_byteAt(p_s, v5884);
let v5888 = v5887;
let v5889 = rt_mul(v5883, 16n);
v5883 = v5889;
let v5890 = (v5888>=48n);
if (v5890) {
v5890 = (v5888<=57n); }
if (v5890) {
let v5892 = rt_sub(v5888, 48n);
let v5893 = rt_add(v5883, v5892);
v5883 = v5893;
}
else {
let v5894 = (v5888>=65n);
if (v5894) {
v5894 = (v5888<=70n); }
if (v5894) {
let v5896 = rt_sub(v5888, 55n);
let v5897 = rt_add(v5883, v5896);
v5883 = v5897;
}
else {
let v5898 = (v5888>=97n);
if (v5898) {
v5898 = (v5888<=102n); }
if (v5898) {
let v5900 = rt_sub(v5888, 87n);
let v5901 = rt_add(v5883, v5900);
v5883 = v5901;
}
else {
let v5903 = module_fn_214(p_s, v5884, "expected four hex digits");
let v5904 = ({ok:false,err:v5903});
return v5904;
}
}
}
let v5905 = rt_add(v5884, 1n);
v5884 = v5905;
}
let v5906 = ({ok:true,val:v5883});
return v5906;
}
function module_fn_217(p_s, p_start, p_out) {
let v5909 = rt_byteAt(p_s, p_start);
if ((v5909!=34n)) {
let v5911 = module_fn_214(p_s, p_start, "expected quoted key");
let v5912 = ({ok:false,err:v5911});
return v5912;
}
let v5913 = rt_add(p_start, 1n);
let v5914 = v5913;
let v5915 = v5914;
while (true) {
let v5916 = rt_bytes(p_s);
if (!((v5914<v5916))) break;
let v5918 = rt_byteAt(p_s, v5914);
let v5919 = v5918;
if ((v5919==34n)) {
let v5921 = rt_cut(p_s, v5915, v5914);
rt_pushText(p_out, v5921);
let v5922 = rt_add(v5914, 1n);
let v5923 = ({ok:true,val:v5922});
return v5923;
}
if ((v5919<32n)) {
let v5925 = module_fn_214(p_s, v5914, "control character in string");
let v5926 = ({ok:false,err:v5925});
return v5926;
}
if ((v5919==92n)) {
let v5928 = rt_cut(p_s, v5915, v5914);
rt_pushText(p_out, v5928);
let v5929 = rt_add(v5914, 1n);
v5914 = v5929;
let v5930 = rt_byteAt(p_s, v5914);
let v5931 = v5930;
let v5932 = (v5931==34n);
if (!v5932) {
v5932 = (v5931==92n); }
let v5933 = v5932;
if (!v5933) {
v5933 = (v5931==47n); }
if (v5933) {
let v5935 = rt_scalarText(v5931);
rt_pushText(p_out, v5935);
}
else {
if ((v5931==98n)) {
let v5937 = rt_scalarText(8n);
rt_pushText(p_out, v5937);
}
else {
if ((v5931==102n)) {
let v5939 = rt_scalarText(12n);
rt_pushText(p_out, v5939);
}
else {
if ((v5931==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v5931==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v5931==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v5931==117n)) {
let v5944 = rt_add(v5914, 1n);
let v5945 = module_fn_216(p_s, v5944);
if (!v5945.ok) {
return ({ok:false,err:v5945.err});
}
let v5946 = v5945.val;
let v5947 = rt_add(v5914, 4n);
v5914 = v5947;
let v5948 = v5946;
let v5949 = (v5946>=55296n);
if (v5949) {
v5949 = (v5946<=56319n); }
if (v5949) {
let v5951 = rt_add(v5914, 1n);
let v5952 = rt_byteAt(p_s, v5951);
let v5953 = (v5952!=92n);
if (!v5953) {
let v5954 = rt_add(v5914, 2n);
let v5955 = rt_byteAt(p_s, v5954);
v5953 = (v5955!=117n); }
if (v5953) {
let v5957 = rt_add(v5914, 1n);
let v5958 = module_fn_214(p_s, v5957, "expected low surrogate");
let v5959 = ({ok:false,err:v5958});
return v5959;
}
let v5960 = rt_add(v5914, 3n);
let v5961 = module_fn_216(p_s, v5960);
if (!v5961.ok) {
return ({ok:false,err:v5961.err});
}
let v5962 = v5961.val;
let v5963 = (v5962<56320n);
if (!v5963) {
v5963 = (v5962>57343n); }
if (v5963) {
let v5965 = rt_add(v5914, 3n);
let v5966 = module_fn_214(p_s, v5965, "invalid low surrogate");
let v5967 = ({ok:false,err:v5966});
return v5967;
}
let v5968 = rt_sub(v5946, 55296n);
let v5969 = rt_mul(v5968, 1024n);
let v5970 = rt_add(65536n, v5969);
let v5971 = rt_add(v5970, v5962);
let v5972 = rt_sub(v5971, 56320n);
v5948 = v5972;
let v5973 = rt_add(v5914, 6n);
v5914 = v5973;
}
else {
let v5974 = (v5946>=56320n);
if (v5974) {
v5974 = (v5946<=57343n); }
if (v5974) {
let v5976 = rt_sub(v5914, 3n);
let v5977 = module_fn_214(p_s, v5976, "unpaired surrogate");
let v5978 = ({ok:false,err:v5977});
return v5978;
}
}
if ((v5948==0n)) {
let v5980 = rt_sub(v5914, 3n);
let v5981 = module_fn_214(p_s, v5980, "NUL is not supported in GRAN text");
let v5982 = ({ok:false,err:v5981});
return v5982;
}
let v5983 = rt_scalarText(v5948);
rt_pushText(p_out, v5983);
}
else {
let v5985 = module_fn_214(p_s, v5914, "invalid escape");
let v5986 = ({ok:false,err:v5985});
return v5986;
}
}
}
}
}
}
}
let v5987 = rt_add(v5914, 1n);
v5915 = v5987;
}
let v5988 = rt_add(v5914, 1n);
v5914 = v5988;
}
let v5989 = module_fn_214(p_s, v5914, "unterminated string");
let v5990 = ({ok:false,err:v5989});
return v5990;
}
function module_fn_218(p_b) {
let v5993 = (p_b>=48n);
if (v5993) {
v5993 = (p_b<=57n); }
return v5993;
}
function module_fn_219(p_s, p_start) {
let v5996 = p_start;
let v5997 = rt_byteAt(p_s, v5996);
if ((v5997==45n)) {
let v5999 = rt_add(v5996, 1n);
v5996 = v5999;
}
let v6000 = rt_byteAt(p_s, v5996);
let v6001 = module_fn_218(v6000);
if ((!v6001)) {
let v6003 = module_fn_214(p_s, v5996, "expected digit");
let v6004 = ({ok:false,err:v6003});
return v6004;
}
let v6005 = rt_byteAt(p_s, v5996);
if ((v6005==48n)) {
let v6007 = rt_add(v5996, 1n);
v5996 = v6007;
}
else {
while (true) {
let v6009 = rt_byteAt(p_s, v5996);
let v6010 = module_fn_218(v6009);
if (!(v6010)) break;
let v6012 = rt_add(v5996, 1n);
v5996 = v6012;
}
}
let v6013 = rt_byteAt(p_s, v5996);
if ((v6013==46n)) {
let v6015 = rt_add(v5996, 1n);
v5996 = v6015;
let v6016 = rt_byteAt(p_s, v5996);
let v6017 = module_fn_218(v6016);
if ((!v6017)) {
let v6019 = module_fn_214(p_s, v5996, "expected fractional digit");
let v6020 = ({ok:false,err:v6019});
return v6020;
}
while (true) {
let v6021 = rt_byteAt(p_s, v5996);
let v6022 = module_fn_218(v6021);
if (!(v6022)) break;
let v6024 = rt_add(v5996, 1n);
v5996 = v6024;
}
}
let v6025 = rt_byteAt(p_s, v5996);
let v6026 = (v6025==69n);
if (!v6026) {
let v6027 = rt_byteAt(p_s, v5996);
v6026 = (v6027==101n); }
if (v6026) {
let v6029 = rt_add(v5996, 1n);
v5996 = v6029;
let v6030 = rt_byteAt(p_s, v5996);
let v6031 = (v6030==43n);
if (!v6031) {
let v6032 = rt_byteAt(p_s, v5996);
v6031 = (v6032==45n); }
if (v6031) {
let v6034 = rt_add(v5996, 1n);
v5996 = v6034;
}
let v6035 = rt_byteAt(p_s, v5996);
let v6036 = module_fn_218(v6035);
if ((!v6036)) {
let v6038 = module_fn_214(p_s, v5996, "expected exponent digit");
let v6039 = ({ok:false,err:v6038});
return v6039;
}
while (true) {
let v6040 = rt_byteAt(p_s, v5996);
let v6041 = module_fn_218(v6040);
if (!(v6041)) break;
let v6043 = rt_add(v5996, 1n);
v5996 = v6043;
}
}
let v6044 = ({ok:true,val:v5996});
return v6044;
}
function module_fn_220(p_doc, p_s, p_start, p_depth) {
let v6047 = rt_lookup(p_doc, "next");
let v6048 = rt_number(v6047);
let v6049 = v6048;
let v6050 = rt_add(v6049, 1n);
let v6051 = rt_digits(v6050);
rt_put(p_doc, "next", v6051);
let v6052 = rt_byteAt(p_s, p_start);
let v6053 = v6052;
let v6054 = p_start;
let v6055 = (v6053==123n);
if (!v6055) {
v6055 = (v6053==91n); }
if (v6055) {
if ((p_depth>=64n)) {
let v6058 = module_fn_214(p_s, v6054, "nesting exceeds 64 containers");
let v6059 = ({ok:false,err:v6058});
return v6059;
}
let v6060 = (v6053==123n);
if (v6060) {
let v6062 = module_fn_207(v6049, "kind");
rt_put(p_doc, v6062, "object");
}
else {
let v6064 = module_fn_207(v6049, "kind");
rt_put(p_doc, v6064, "array");
}
let v6065 = rt_add(v6054, 1n);
let v6066 = module_fn_215(p_s, v6065);
v6054 = v6066;
let v6067 = 0n;
while (true) {
let v6068 = rt_byteAt(p_s, v6054);
let v6069 = rt_add(v6053, 2n);
if (!((v6068!=v6069))) break;
if ((v6067>0n)) {
let v6072 = rt_byteAt(p_s, v6054);
if ((v6072!=44n)) {
let v6074 = module_fn_214(p_s, v6054, "expected comma or closing delimiter");
let v6075 = ({ok:false,err:v6074});
return v6075;
}
let v6076 = rt_add(v6054, 1n);
let v6077 = module_fn_215(p_s, v6076);
v6054 = v6077;
}
let v6078 = rt_lookup(p_doc, "next");
let v6079 = rt_number(v6078);
let v6080 = v6079;
if (v6060) {
let v6082 = rt_dictionary();
let v6083 = v6082;
let v6084 = module_fn_217(p_s, v6054, v6083);
if (!v6084.ok) {
return ({ok:false,err:v6084.err});
}
let v6085 = v6084.val;
let v6086 = rt_finish(v6083);
let v6087 = v6086;
let v6088 = module_fn_213(p_doc, v6049, v6087);
if ((v6088>=0n)) {
let v6090 = module_fn_214(p_s, v6054, "duplicate object key");
let v6091 = ({ok:false,err:v6090});
return v6091;
}
let v6092 = rt_concat(":", v6087);
let v6093 = module_fn_207(v6049, v6092);
let v6094 = rt_digits(v6080);
rt_put(p_doc, v6093, v6094);
let v6095 = module_fn_207(v6080, "key");
rt_put(p_doc, v6095, v6087);
let v6096 = module_fn_215(p_s, v6085);
v6054 = v6096;
let v6097 = rt_byteAt(p_s, v6054);
if ((v6097!=58n)) {
let v6099 = module_fn_214(p_s, v6054, "expected colon after key");
let v6100 = ({ok:false,err:v6099});
return v6100;
}
let v6101 = rt_add(v6054, 1n);
let v6102 = module_fn_215(p_s, v6101);
v6054 = v6102;
}
let v6103 = rt_digits(v6067);
let v6104 = module_fn_207(v6049, v6103);
let v6105 = rt_digits(v6080);
rt_put(p_doc, v6104, v6105);
let v6106 = rt_add(p_depth, 1n);
let v6107 = module_fn_220(p_doc, p_s, v6054, v6106);
if (!v6107.ok) {
return ({ok:false,err:v6107.err});
}
let v6108 = v6107.val;
let v6109 = module_fn_215(p_s, v6108);
v6054 = v6109;
let v6110 = rt_add(v6067, 1n);
v6067 = v6110;
}
let v6111 = module_fn_207(v6049, "size");
let v6112 = rt_digits(v6067);
rt_put(p_doc, v6111, v6112);
let v6113 = rt_add(v6054, 1n);
let v6114 = ({ok:true,val:v6113});
return v6114;
}
if ((v6053==34n)) {
let v6116 = rt_dictionary();
let v6117 = v6116;
let v6118 = module_fn_217(p_s, v6054, v6117);
if (!v6118.ok) {
return ({ok:false,err:v6118.err});
}
let v6119 = v6118.val;
let v6120 = module_fn_207(v6049, "kind");
rt_put(p_doc, v6120, "string");
let v6121 = module_fn_207(v6049, "value");
let v6122 = rt_finish(v6117);
rt_put(p_doc, v6121, v6122);
let v6123 = ({ok:true,val:v6119});
return v6123;
}
let v6124 = (v6053==45n);
if (!v6124) {
let v6125 = module_fn_218(v6053);
v6124 = v6125; }
if (v6124) {
let v6127 = module_fn_219(p_s, v6054);
if (!v6127.ok) {
return ({ok:false,err:v6127.err});
}
let v6128 = v6127.val;
let v6129 = module_fn_207(v6049, "kind");
rt_put(p_doc, v6129, "number");
let v6130 = module_fn_207(v6049, "value");
let v6131 = rt_cut(p_s, v6054, v6128);
rt_put(p_doc, v6130, v6131);
let v6132 = ({ok:true,val:v6128});
return v6132;
}
let v6133 = "null";
if ((v6053==116n)) {
v6133 = "true";
}
else {
if ((v6053==102n)) {
v6133 = "false";
}
else {
if ((v6053!=110n)) {
let v6137 = module_fn_214(p_s, v6054, "expected JSON value");
let v6138 = ({ok:false,err:v6137});
return v6138;
}
}
}
while (true) {
let v6139 = rt_sub(v6054, p_start);
let v6140 = rt_bytes(v6133);
if (!((v6139<v6140))) break;
let v6142 = rt_byteAt(p_s, v6054);
let v6143 = rt_sub(v6054, p_start);
let v6144 = rt_byteAt(v6133, v6143);
if ((v6142!=v6144)) {
let v6146 = module_fn_214(p_s, v6054, "invalid literal");
let v6147 = ({ok:false,err:v6146});
return v6147;
}
let v6148 = rt_add(v6054, 1n);
v6054 = v6148;
}
if ((v6053==110n)) {
let v6150 = module_fn_207(v6049, "kind");
rt_put(p_doc, v6150, "null");
}
else {
let v6152 = module_fn_207(v6049, "kind");
rt_put(p_doc, v6152, "bool");
}
let v6153 = module_fn_207(v6049, "value");
rt_put(p_doc, v6153, v6133);
let v6154 = ({ok:true,val:v6054});
return v6154;
}
function module_fn_221(p_s) {
let v6157 = rt_dictionary();
let v6158 = v6157;
rt_put(v6158, "next", "0");
let v6159 = module_fn_215(p_s, 0n);
let v6160 = module_fn_220(v6158, p_s, v6159, 0n);
if (!v6160.ok) {
return ({ok:false,err:v6160.err});
}
let v6161 = v6160.val;
let v6162 = module_fn_215(p_s, v6161);
let v6163 = v6162;
let v6164 = rt_bytes(p_s);
if ((v6163!=v6164)) {
let v6166 = module_fn_214(p_s, v6163, "unexpected trailing data");
let v6167 = ({ok:false,err:v6166});
return v6167;
}
let v6168 = ({ok:true,val:v6158});
return v6168;
}
function module_fn_222(p_s) {
let v6171 = rt_dictionary();
let v6172 = v6171;
let v6173 = "0123456789abcdef";
rt_pushText(v6172, "\"");
let v6174 = 0n;
let v6175 = 0n;
while (true) {
let v6176 = rt_bytes(p_s);
if (!((v6174<v6176))) break;
let v6178 = rt_byteAt(p_s, v6174);
let v6179 = v6178;
let v6180 = (v6179==34n);
if (!v6180) {
v6180 = (v6179==92n); }
let v6181 = v6180;
if (!v6181) {
v6181 = (v6179<32n); }
if (v6181) {
let v6183 = rt_cut(p_s, v6175, v6174);
rt_pushText(v6172, v6183);
rt_pushText(v6172, "\\");
if ((v6179==10n)) {
rt_pushText(v6172, "n");
}
else {
if ((v6179==13n)) {
rt_pushText(v6172, "r");
}
else {
if ((v6179==9n)) {
rt_pushText(v6172, "t");
}
else {
if ((v6179<32n)) {
rt_pushText(v6172, "u00");
let v6188 = rt_div(v6179, 16n);
let v6189 = rt_div(v6179, 16n);
let v6190 = rt_add(v6189, 1n);
let v6191 = rt_cut(v6173, v6188, v6190);
rt_pushText(v6172, v6191);
let v6192 = rt_rem(v6179, 16n);
let v6193 = rt_rem(v6179, 16n);
let v6194 = rt_add(v6193, 1n);
let v6195 = rt_cut(v6173, v6192, v6194);
rt_pushText(v6172, v6195);
}
else {
let v6197 = rt_scalarText(v6179);
rt_pushText(v6172, v6197);
}
}
}
}
let v6198 = rt_add(v6174, 1n);
v6175 = v6198;
}
let v6199 = rt_add(v6174, 1n);
v6174 = v6199;
}
let v6200 = rt_cut(p_s, v6175, v6174);
rt_pushText(v6172, v6200);
rt_pushText(v6172, "\"");
let v6201 = rt_finish(v6172);
return v6201;
}
function module_fn_223(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v6205 = [];
return v6205;
}
let v6206 = rt_add(p_start, 1n);
if ((v6206==p_end)) {
let v6208 = [p_start];
return v6208;
}
let v6209 = rt_sub(p_end, p_start);
let v6210 = rt_div(v6209, 2n);
let v6211 = rt_add(p_start, v6210);
let v6212 = v6211;
let v6213 = module_fn_223(p_doc, p_id, p_start, v6212);
let v6214 = v6213;
let v6215 = module_fn_223(p_doc, p_id, v6212, p_end);
let v6216 = v6215;
let v6217 = 0n;
let v6218 = 0n;
let v6219 = [];
let v6220 = v6219;
while (true) {
let v6221 = rt_len(v6214);
let v6222 = (v6217<v6221);
if (!v6222) {
let v6223 = rt_len(v6216);
v6222 = (v6218<v6223); }
if (!(v6222)) break;
let v6225 = rt_len(v6216);
let v6226 = (v6218==v6225);
if (!v6226) {
let v6227 = rt_len(v6214);
let v6228 = (v6217<v6227);
if (v6228) {
let v6229 = rt_index(v6214, v6217);
let v6230 = module_fn_212(p_doc, p_id, v6229);
let v6231 = rt_index(v6216, v6218);
let v6232 = module_fn_212(p_doc, p_id, v6231);
let v6233 = rt_compareText(v6230, v6232);
v6228 = (v6233<0n); }
v6226 = v6228; }
if (v6226) {
let v6235 = rt_index(v6214, v6217);
let v6236 = rt_append(v6220, v6235);
v6220 = v6236;
let v6237 = rt_add(v6217, 1n);
v6217 = v6237;
}
else {
let v6239 = rt_index(v6216, v6218);
let v6240 = rt_append(v6220, v6239);
v6220 = v6240;
let v6241 = rt_add(v6218, 1n);
v6218 = v6241;
}
}
return v6220;
}
function module_fn_224(p_doc, p_id, p_out, p_depth) {
let v6244 = module_fn_208(p_doc, p_id);
let v6245 = v6244;
let v6246 = rt_eq(v6245, "array");
if (!v6246) {
v6246 = rt_eq(v6245, "object"); }
if (v6246) {
if ((p_depth>=64n)) {
let v6249 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v6249;
}
let v6250 = rt_eq(v6245, "object");
let v6251 = [];
let v6252 = v6251;
if (v6250) {
let v6254 = module_fn_210(p_doc, p_id);
let v6255 = module_fn_223(p_doc, p_id, 0n, v6254);
v6252 = v6255;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v6257 = 0n;
while (true) {
let v6258 = module_fn_210(p_doc, p_id);
if (!((v6257<v6258))) break;
if ((v6257>0n)) {
rt_pushText(p_out, ",");
}
let v6261 = v6257;
if (v6250) {
let v6263 = rt_index(v6252, v6257);
v6261 = v6263;
let v6264 = module_fn_212(p_doc, p_id, v6261);
let v6265 = module_fn_222(v6264);
rt_pushText(p_out, v6265);
rt_pushText(p_out, ":");
}
let v6266 = module_fn_211(p_doc, p_id, v6261);
let v6267 = rt_add(p_depth, 1n);
let v6268 = module_fn_224(p_doc, v6266, p_out, v6267);
if (!v6268.ok) {
return ({ok:false,err:v6268.err});
}
let v6269 = v6268.val;
let v6270 = rt_add(v6257, 1n);
v6257 = v6270;
}
if (v6250) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v6245, "string")) {
let v6274 = module_fn_209(p_doc, p_id);
let v6275 = module_fn_222(v6274);
rt_pushText(p_out, v6275);
}
else {
let v6276 = rt_eq(v6245, "number");
if (!v6276) {
v6276 = rt_eq(v6245, "bool"); }
let v6277 = v6276;
if (!v6277) {
v6277 = rt_eq(v6245, "null"); }
if (v6277) {
let v6279 = module_fn_209(p_doc, p_id);
rt_pushText(p_out, v6279);
}
else {
let v6281 = ({ok:false,err:"invalid JSON node"});
return v6281;
}
}
}
let v6282 = ({ok:true,val:true});
return v6282;
}
function module_fn_225(p_doc) {
let v6285 = rt_dictionary();
let v6286 = v6285;
let v6287 = module_fn_224(p_doc, 0n, v6286, 0n);
if (!v6287.ok) {
return ({ok:false,err:v6287.err});
}
let v6288 = v6287.val;
let v6289 = rt_finish(v6286);
let v6290 = ({ok:true,val:v6289});
return v6290;
}
function module_fn_226(p_doc, p_parent, p_key, p_tag, p_text) {
let v6293 = module_fn_208(p_doc, p_parent);
let v6294 = v6293;
let v6295 = !rt_eq(v6294, "object");
if (v6295) {
v6295 = !rt_eq(v6294, "array"); }
if (v6295) {
let v6297 = ({ok:false,err:"expected container"});
return v6297;
}
let v6298 = rt_eq(v6294, "object");
if (v6298) {
let v6299 = module_fn_213(p_doc, p_parent, p_key);
v6298 = (v6299>=0n); }
if (v6298) {
let v6301 = ({ok:false,err:"duplicate object key"});
return v6301;
}
if (rt_eq(p_tag, "number")) {
let v6303 = module_fn_219(p_text, 0n);
if (!v6303.ok) {
return ({ok:false,err:v6303.err});
}
let v6304 = v6303.val;
let v6305 = rt_bytes(p_text);
if ((v6304!=v6305)) {
let v6307 = ({ok:false,err:"invalid JSON number"});
return v6307;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v6309 = !rt_eq(p_text, "true");
if (v6309) {
v6309 = !rt_eq(p_text, "false"); }
if (v6309) {
let v6311 = ({ok:false,err:"invalid JSON boolean"});
return v6311;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v6314 = ({ok:false,err:"expected null"});
return v6314;
}
}
else {
let v6315 = !rt_eq(p_tag, "string");
if (v6315) {
v6315 = !rt_eq(p_tag, "array"); }
let v6316 = v6315;
if (v6316) {
v6316 = !rt_eq(p_tag, "object"); }
if (v6316) {
let v6318 = ({ok:false,err:"invalid JSON type"});
return v6318;
}
}
}
}
let v6319 = rt_lookup(p_doc, "next");
let v6320 = rt_number(v6319);
let v6321 = v6320;
let v6322 = rt_add(v6321, 1n);
let v6323 = rt_digits(v6322);
rt_put(p_doc, "next", v6323);
let v6324 = module_fn_210(p_doc, p_parent);
let v6325 = v6324;
let v6326 = rt_digits(v6325);
let v6327 = module_fn_207(p_parent, v6326);
let v6328 = rt_digits(v6321);
rt_put(p_doc, v6327, v6328);
let v6329 = module_fn_207(p_parent, "size");
let v6330 = rt_add(v6325, 1n);
let v6331 = rt_digits(v6330);
rt_put(p_doc, v6329, v6331);
if (rt_eq(v6294, "object")) {
let v6333 = rt_concat(":", p_key);
let v6334 = module_fn_207(p_parent, v6333);
let v6335 = rt_digits(v6321);
rt_put(p_doc, v6334, v6335);
let v6336 = module_fn_207(v6321, "key");
rt_put(p_doc, v6336, p_key);
}
let v6337 = module_fn_207(v6321, "kind");
rt_put(p_doc, v6337, p_tag);
let v6338 = rt_eq(p_tag, "object");
if (!v6338) {
v6338 = rt_eq(p_tag, "array"); }
if (v6338) {
let v6340 = module_fn_207(v6321, "size");
rt_put(p_doc, v6340, "0");
}
else {
let v6342 = module_fn_207(v6321, "value");
rt_put(p_doc, v6342, p_text);
}
let v6343 = ({ok:true,val:v6321});
return v6343;
}
function module_fn_227(p_doc, p_id, p_text) {
let v6346 = module_fn_208(p_doc, p_id);
if (!rt_eq(v6346, "string")) {
return false;
}
let v6348 = module_fn_207(p_id, "value");
rt_put(p_doc, v6348, p_text);
return true;
}
function module_fn_228(p_s, p_i) {
let v6351 = rt_byteAt(p_s, p_i);
let v6352 = v6351;
if ((v6352<128n)) {
let v6354 = rt_add(p_i, 1n);
return v6354;
}
if ((v6352<224n)) {
let v6356 = rt_add(p_i, 2n);
return v6356;
}
if ((v6352<240n)) {
let v6358 = rt_add(p_i, 3n);
return v6358;
}
let v6359 = rt_add(p_i, 4n);
return v6359;
}
function module_fn_229(p_s) {
let v6362 = 0n;
let v6363 = 0n;
while (true) {
let v6364 = rt_bytes(p_s);
if (!((v6362<v6364))) break;
let v6366 = module_fn_228(p_s, v6362);
v6362 = v6366;
let v6367 = rt_add(v6363, 1n);
v6363 = v6367;
}
return v6363;
}
function module_fn_230(p_s, p_start, p_end) {
let v6370 = (p_start<0n);
if (!v6370) {
v6370 = (p_end<p_start); }
if (v6370) {
let v6372 = ({ok:false,err:"invalid scalar range"});
return v6372;
}
let v6373 = 0n;
let v6374 = 0n;
let v6375 = 0n;
while (true) {
if (!((v6374<p_end))) break;
let v6377 = rt_bytes(p_s);
if ((v6373>=v6377)) {
let v6379 = ({ok:false,err:"invalid scalar range"});
return v6379;
}
let v6380 = module_fn_228(p_s, v6373);
v6373 = v6380;
let v6381 = rt_add(v6374, 1n);
v6374 = v6381;
if ((v6374==p_start)) {
v6375 = v6373;
}
}
let v6383 = rt_cut(p_s, v6375, v6373);
let v6384 = ({ok:true,val:v6383});
return v6384;
}
function module_fn_231(p_s, p_i) {
let v6387 = (p_i<0n);
if (!v6387) {
let v6388 = rt_bytes(p_s);
v6387 = (p_i>=v6388); }
if (v6387) {
let v6390 = ({ok:false,err:"invalid scalar index"});
return v6390;
}
let v6391 = rt_add(p_i, 1n);
let v6392 = module_fn_230(p_s, p_i, v6391);
return v6392;
}
function module_fn_232(p_s) {
let v6395 = rt_dictionary();
let v6396 = v6395;
let v6397 = rt_bytes(p_s);
let v6398 = v6397;
while (true) {
if (!((v6398>0n))) break;
let v6400 = rt_sub(v6398, 1n);
let v6401 = v6400;
while (true) {
let v6402 = (v6401>0n);
if (v6402) {
let v6403 = rt_byteAt(p_s, v6401);
v6402 = (v6403>=128n); }
let v6404 = v6402;
if (v6404) {
let v6405 = rt_byteAt(p_s, v6401);
v6404 = (v6405<192n); }
if (!(v6404)) break;
let v6407 = rt_sub(v6401, 1n);
v6401 = v6407;
}
let v6408 = rt_cut(p_s, v6401, v6398);
rt_pushText(v6396, v6408);
v6398 = v6401;
}
let v6409 = rt_finish(v6396);
return v6409;
}
function module_fn_233(p_s, p_i) {
let v6412 = rt_byteAt(p_s, p_i);
let v6413 = v6412;
if ((v6413<128n)) {
let v6415 = (v6413==32n);
if (!v6415) {
let v6416 = (v6413>=9n);
if (v6416) {
v6416 = (v6413<=13n); }
v6415 = v6416; }
return v6415;
}
let v6417 = rt_add(p_i, 1n);
let v6418 = rt_byteAt(p_s, v6417);
let v6419 = v6418;
let v6420 = rt_add(p_i, 2n);
let v6421 = rt_byteAt(p_s, v6420);
let v6422 = v6421;
let v6423 = (v6413==194n);
if (v6423) {
let v6424 = (v6419==133n);
if (!v6424) {
v6424 = (v6419==160n); }
v6423 = v6424; }
let v6425 = v6423;
if (!v6425) {
let v6426 = (v6413==225n);
if (v6426) {
v6426 = (v6419==154n); }
let v6427 = v6426;
if (v6427) {
v6427 = (v6422==128n); }
v6425 = v6427; }
let v6428 = v6425;
if (!v6428) {
let v6429 = (v6413==226n);
if (v6429) {
v6429 = (v6419==128n); }
let v6430 = v6429;
if (v6430) {
let v6431 = (v6422>=128n);
if (v6431) {
v6431 = (v6422<=138n); }
let v6432 = v6431;
if (!v6432) {
v6432 = (v6422==168n); }
let v6433 = v6432;
if (!v6433) {
v6433 = (v6422==169n); }
let v6434 = v6433;
if (!v6434) {
v6434 = (v6422==175n); }
v6430 = v6434; }
v6428 = v6430; }
let v6435 = v6428;
if (!v6435) {
let v6436 = (v6413==226n);
if (v6436) {
v6436 = (v6419==129n); }
let v6437 = v6436;
if (v6437) {
v6437 = (v6422==159n); }
v6435 = v6437; }
let v6438 = v6435;
if (!v6438) {
let v6439 = (v6413==227n);
if (v6439) {
v6439 = (v6419==128n); }
let v6440 = v6439;
if (v6440) {
v6440 = (v6422==128n); }
v6438 = v6440; }
return v6438;
}
function module_fn_234(p_s) {
let v6443 = 0n;
while (true) {
let v6444 = rt_bytes(p_s);
let v6445 = (v6443<v6444);
if (v6445) {
let v6446 = module_fn_233(p_s, v6443);
v6445 = v6446; }
if (!(v6445)) break;
let v6448 = module_fn_228(p_s, v6443);
v6443 = v6448;
}
let v6449 = v6443;
let v6450 = v6443;
while (true) {
let v6451 = rt_bytes(p_s);
if (!((v6449<v6451))) break;
let v6453 = module_fn_228(p_s, v6449);
let v6454 = v6453;
let v6455 = module_fn_233(p_s, v6449);
if ((!v6455)) {
v6450 = v6454;
}
v6449 = v6454;
}
let v6457 = rt_cut(p_s, v6443, v6450);
return v6457;
}
function module_fn_235(p_s) {
let v6460 = module_fn_234(p_s);
return rt_eq(v6460, "");
}
function module_fn_236(p_s, p_width, p_fill) {
let v6463 = rt_dictionary();
let v6464 = v6463;
let v6465 = module_fn_229(p_s);
let v6466 = v6465;
while (true) {
if (!((v6466<p_width))) break;
rt_pushText(v6464, p_fill);
let v6468 = rt_add(v6466, 1n);
v6466 = v6468;
}
let v6469 = rt_finish(v6464);
return v6469;
}
function module_fn_237(p_s, p_width, p_fill) {
let v6472 = module_fn_236(p_s, p_width, p_fill);
let v6473 = rt_concat(v6472, p_s);
return v6473;
}
function module_fn_238(p_s, p_width, p_fill) {
let v6476 = module_fn_236(p_s, p_width, p_fill);
let v6477 = rt_concat(p_s, v6476);
return v6477;
}
function module_fn_239(p_s, p_i, p_target) {
let v6480 = (p_i<0n);
if (!v6480) {
let v6481 = rt_bytes(p_s);
let v6482 = rt_bytes(p_target);
let v6483 = rt_sub(v6481, v6482);
v6480 = (p_i>v6483); }
if (v6480) {
return false;
}
let v6485 = 0n;
while (true) {
let v6486 = rt_bytes(p_target);
if (!((v6485<v6486))) break;
let v6488 = rt_add(p_i, v6485);
let v6489 = rt_byteAt(p_s, v6488);
let v6490 = rt_byteAt(p_target, v6485);
if ((v6489!=v6490)) {
return false;
}
let v6492 = rt_add(v6485, 1n);
v6485 = v6492;
}
return true;
}
function module_fn_240(p_s, p_target) {
let v6495 = 0n;
while (true) {
let v6496 = rt_bytes(p_s);
if (!((v6495<=v6496))) break;
let v6498 = module_fn_239(p_s, v6495, p_target);
if (v6498) {
return v6495;
}
let v6500 = module_fn_228(p_s, v6495);
v6495 = v6500;
}
let v6501 = rt_neg(1n);
return v6501;
}
function module_fn_241(p_s, p_target) {
let v6504 = module_fn_240(p_s, p_target);
let v6505 = v6504;
if ((v6505<0n)) {
let v6507 = ({ok:false,err:"delimiter not found"});
return v6507;
}
let v6508 = rt_cut(p_s, 0n, v6505);
let v6509 = ({ok:true,val:v6508});
return v6509;
}
function module_fn_242(p_s, p_target) {
let v6512 = module_fn_240(p_s, p_target);
let v6513 = v6512;
if ((v6513<0n)) {
let v6515 = ({ok:false,err:"delimiter not found"});
return v6515;
}
let v6516 = rt_bytes(p_target);
let v6517 = rt_add(v6513, v6516);
let v6518 = rt_bytes(p_s);
let v6519 = rt_cut(p_s, v6517, v6518);
let v6520 = ({ok:true,val:v6519});
return v6520;
}
function module_fn_243(p_t) {
let v6523 = rt_hasKey(p_t, "length");
if ((!v6523)) {
return 0n;
}
let v6525 = rt_lookup(p_t, "length");
let v6526 = rt_number(v6525);
return v6526;
}
function module_fn_244(p_t, p_value) {
let v6529 = module_fn_243(p_t);
let v6530 = v6529;
let v6531 = rt_digits(v6530);
rt_put(p_t, v6531, p_value);
let v6532 = rt_add(v6530, 1n);
let v6533 = rt_digits(v6532);
rt_put(p_t, "length", v6533);
}
function module_fn_245(p_t, p_i) {
let v6536 = rt_digits(p_i);
let v6537 = rt_lookup(p_t, v6536);
return v6537;
}
function module_fn_246(p_s, p_separator) {
let v6540 = rt_dictionary();
let v6541 = v6540;
let v6542 = 0n;
let v6543 = 0n;
while (true) {
let v6544 = rt_bytes(p_s);
if (!((v6542<v6544))) break;
if (rt_eq(p_separator, "")) {
let v6547 = module_fn_228(p_s, v6542);
let v6548 = v6547;
let v6549 = rt_cut(p_s, v6542, v6548);
module_fn_244(v6541, v6549);
v6542 = v6548;
}
else {
let v6550 = module_fn_239(p_s, v6542, p_separator);
if (v6550) {
let v6552 = rt_cut(p_s, v6543, v6542);
module_fn_244(v6541, v6552);
let v6553 = rt_bytes(p_separator);
let v6554 = rt_add(v6542, v6553);
v6542 = v6554;
v6543 = v6542;
}
else {
let v6556 = module_fn_228(p_s, v6542);
v6542 = v6556;
}
}
}
if (!rt_eq(p_separator, "")) {
let v6558 = rt_cut(p_s, v6543, v6542);
module_fn_244(v6541, v6558);
}
return v6541;
}
function module_fn_247(p_s) {
let v6561 = rt_dictionary();
let v6562 = v6561;
let v6563 = 0n;
while (true) {
let v6564 = rt_bytes(p_s);
if (!((v6563<v6564))) break;
let v6566 = module_fn_233(p_s, v6563);
if (v6566) {
let v6568 = module_fn_228(p_s, v6563);
v6563 = v6568;
}
else {
let v6570 = v6563;
while (true) {
let v6571 = rt_bytes(p_s);
let v6572 = (v6563<v6571);
if (v6572) {
let v6573 = module_fn_233(p_s, v6563);
v6572 = (!v6573); }
if (!(v6572)) break;
let v6575 = module_fn_228(p_s, v6563);
v6563 = v6575;
}
let v6576 = rt_cut(p_s, v6570, v6563);
module_fn_244(v6562, v6576);
}
}
return v6562;
}
function module_fn_248(p_s) {
let v6579 = rt_dictionary();
let v6580 = v6579;
let v6581 = 0n;
let v6582 = 0n;
while (true) {
let v6583 = rt_bytes(p_s);
if (!((v6582<v6583))) break;
let v6585 = rt_byteAt(p_s, v6582);
if ((v6585==10n)) {
let v6587 = v6582;
let v6588 = (v6582>v6581);
if (v6588) {
let v6589 = rt_sub(v6582, 1n);
let v6590 = rt_byteAt(p_s, v6589);
v6588 = (v6590==13n); }
if (v6588) {
let v6592 = rt_sub(v6587, 1n);
v6587 = v6592;
}
let v6593 = rt_cut(p_s, v6581, v6587);
module_fn_244(v6580, v6593);
let v6594 = rt_add(v6582, 1n);
v6581 = v6594;
}
let v6595 = rt_add(v6582, 1n);
v6582 = v6595;
}
if ((v6581<v6582)) {
let v6597 = rt_cut(p_s, v6581, v6582);
module_fn_244(v6580, v6597);
}
return v6580;
}
function module_fn_249(p_t, p_separator) {
let v6600 = rt_dictionary();
let v6601 = v6600;
let v6602 = 0n;
while (true) {
let v6603 = module_fn_243(p_t);
if (!((v6602<v6603))) break;
if ((v6602>0n)) {
rt_pushText(v6601, p_separator);
}
let v6606 = module_fn_245(p_t, v6602);
rt_pushText(v6601, v6606);
let v6607 = rt_add(v6602, 1n);
v6602 = v6607;
}
let v6608 = rt_finish(v6601);
return v6608;
}
function module_fn_250(p_s, p_target, p_replacement) {
let v6611 = module_fn_246(p_s, p_target);
let v6612 = module_fn_249(v6611, p_replacement);
let v6613 = v6612;
if (!rt_eq(p_target, "")) {
return v6613;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v6616 = rt_concat(p_replacement, v6613);
let v6617 = rt_concat(v6616, p_replacement);
return v6617;
}
function module_fn_251(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v6621 = module_fn_229(p_s);
let v6622 = rt_add(v6621, 1n);
return v6622;
}
let v6623 = module_fn_246(p_s, p_target);
let v6624 = module_fn_243(v6623);
let v6625 = rt_sub(v6624, 1n);
return v6625;
}
function module_fn_252(p_s, p_upperCase) {
let v6628 = rt_dictionary();
let v6629 = v6628;
let v6630 = 0n;
while (true) {
let v6631 = rt_bytes(p_s);
if (!((v6630<v6631))) break;
let v6633 = rt_byteAt(p_s, v6630);
let v6634 = v6633;
let v6635 = module_fn_228(p_s, v6630);
let v6636 = v6635;
let v6637 = p_upperCase;
if (v6637) {
v6637 = (v6634>=97n); }
let v6638 = v6637;
if (v6638) {
v6638 = (v6634<=122n); }
if (v6638) {
let v6640 = rt_sub(v6634, 32n);
let v6641 = rt_scalarText(v6640);
rt_pushText(v6629, v6641);
}
else {
let v6642 = (!p_upperCase);
if (v6642) {
v6642 = (v6634>=65n); }
let v6643 = v6642;
if (v6643) {
v6643 = (v6634<=90n); }
if (v6643) {
let v6645 = rt_add(v6634, 32n);
let v6646 = rt_scalarText(v6645);
rt_pushText(v6629, v6646);
}
else {
let v6648 = rt_cut(p_s, v6630, v6636);
rt_pushText(v6629, v6648);
}
}
v6630 = v6636;
}
let v6649 = rt_finish(v6629);
return v6649;
}
function module_fn_253(p_s) {
let v6652 = module_fn_252(p_s, true);
return v6652;
}
function module_fn_254(p_s) {
let v6655 = module_fn_252(p_s, false);
return v6655;
}
reset(); g_main();
