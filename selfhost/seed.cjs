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
module_fn_84(p_t, "bf030091fd7bc1a8c0035fd6");
}
else {
if (rt_eq(p_op, "4889ef")) {
module_fn_84(p_t, "e0031daa");
}
else {
if (rt_eq(p_op, "4889ee")) {
module_fn_84(p_t, "e1031daa");
}
else {
if (rt_eq(p_op, "4889ea")) {
module_fn_84(p_t, "e2031daa");
}
else {
let v228 = rt_eq(p_op, "4885c0");
if (!v228) {
v228 = rt_eq(p_op, "84c0"); }
if (v228) {
module_fn_84(p_t, "3f0100f1");
}
else {
if (rt_eq(p_op, "ffe0")) {
module_fn_84(p_t, "20011fd6");
}
else {
if (rt_eq(p_op, "31ff")) {
module_fn_84(p_t, "000080d2");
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
module_fn_84(p_t, p_op);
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
module_fn_87(p_t, v244, p_name, true);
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
module_fn_87(p_t, v257, p_name, true);
}
function module_fn_17(p_t, p_id, p_quoted) {
let v262 = module_fn_12(p_t);
if (v262) {
module_fn_89(p_t, p_id, p_quoted);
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
let v299 = module_fn_80(v288);
let v300 = module_fn_80(v298);
let v301 = g_cat(v299, p_opcode, v300);
module_fn_84(p_t, v301);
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
module_fn_84(p_t, v311);
return;
}
let v312 = rt_byteAt(p_value, 0n);
if ((v312==36n)) {
module_fn_19(p_t, p_value, p_op, 0n, false);
}
else {
let v315 = rt_concat("48", p_op);
let v316 = module_fn_83(p_value);
let v317 = g_cat(v315, "85", v316);
module_fn_84(p_t, v317);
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
module_fn_84(p_t, "4889c7");
return;
}
if (rt_eq(p_r, "%rsi")) {
module_fn_84(p_t, "4889c6");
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
module_fn_84(p_t, v349);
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
let v372 = module_fn_83(p_value);
let v373 = rt_concat(v371, v372);
module_fn_84(p_t, v373);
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
module_fn_86(p_t, p_name);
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
let v463 = module_fn_81(v461, 4n);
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
let v475 = module_fn_82(v470);
let v476 = rt_concat("4900005803000014", v475);
module_fn_84(p_t, v476);
}
else {
let v477 = module_fn_12(p_t);
if (v477) {
let v479 = module_fn_82(v470);
let v480 = rt_concat("48b8", v479);
module_fn_84(p_t, v480);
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
let v501 = module_fn_81(v500, 4n);
let v502 = g_cat("4889f848c1f83f4825", v501, "4889c14801f84825");
module_fn_84(p_t, v502);
let v503 = rt_sub(p_d, 1n);
let v504 = module_fn_81(v503, 4n);
let v505 = rt_concat(v504, "4829c8");
module_fn_84(p_t, v505);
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
let v522 = module_fn_81(v521, 8n);
let v523 = g_cat("48b8", v522, "48f7ef48c1fa");
module_fn_84(p_t, v523);
let v524 = rt_sub(v493, 1n);
let v525 = module_fn_81(v524, 1n);
module_fn_84(p_t, v525);
}
else {
let v527 = rt_mul(v509, 2n);
let v528 = rt_mul(v508, 2n);
let v529 = rt_div(v528, p_d);
let v530 = rt_add(v527, v529);
v509 = v530;
let v531 = rt_neg(v509);
let v532 = module_fn_81(v531, 8n);
let v533 = g_cat("48b8", v532, "48f7ef4801fa48c1fa");
module_fn_84(p_t, v533);
let v534 = module_fn_81(v493, 1n);
module_fn_84(p_t, v534);
}
module_fn_84(p_t, "4889f848c1e83f4801c2");
let v535 = rt_mul(v494, 2n);
let v536 = rt_sub(v535, 1n);
if ((p_d==v536)) {
let v538 = rt_add(v493, 1n);
let v539 = module_fn_81(v538, 1n);
let v540 = g_cat("488d041748c1e2", v539, "4829d0");
module_fn_84(p_t, v540);
}
else {
let v542 = module_fn_81(p_d, 4n);
let v543 = g_cat("4869d2", v542, "4889f84829d0");
module_fn_84(p_t, v543);
}
}
let v544 = module_fn_28(p_t, "Int");
return v544;
}
function module_fn_32(p_t, p_value, p_branch, p_target) {
let v547 = rt_hasKey(p_t, "arm");
if (v547) {
module_fn_21(p_t, p_value, "%rax", true);
module_fn_84(p_t, "3f0100f1");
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
module_fn_87(p_t, v571, p_target, true);
return;
}
let v572 = rt_concat("cmpq $0,", p_value);
module_fn_13(p_t, v572);
let v573 = module_fn_12(p_t);
if (v573) {
let v575 = module_fn_83(p_value);
let v576 = g_cat("4883bd", v575, "00");
module_fn_84(p_t, v576);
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
module_fn_87(p_t, "b8", v597, false);
module_fn_84(p_t, "3d0010000072114881ec001000008504242d00100000ebe84829c4850424");
}
else {
let v599 = rt_concat(p_id, "_size");
module_fn_87(p_t, "4881ec", v599, false);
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
module_fn_84(p_t, "49837f18007f05");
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
module_fn_84(p_t, "488975f849892f4889e731c0");
let v622 = rt_concat(v618, "_clear");
module_fn_87(p_t, "b9", v622, false);
module_fn_84(p_t, "f348ab");
module_fn_35(p_t);
module_fn_84(p_t, "53415441554156");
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
let v630 = module_fn_81(p_count, 4n);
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
module_fn_87(p_t, "488d0d", v635, true);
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
let v655 = module_fn_81(v640, 4n);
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
module_fn_84(p_t, "488b4500498907");
if (!rt_eq(p_value, "")) {
module_fn_21(p_t, p_value, "%rax", true);
}
module_fn_84(p_t, "415e415d415c5bc9c3");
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
module_fn_85(p_t, v693, v700);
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
module_fn_85(p_t, v710, v715);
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
let v744 = module_fn_81(v743, 4n);
let v745 = rt_concat("488988", v744);
module_fn_84(p_t, v745);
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
let v768 = module_fn_79(p_values, 0n, 44n);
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
module_fn_87(p_t, "0f80", "trapOverflow", true);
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
let v797 = module_fn_79(p_values, 0n, 44n);
let v798 = rt_cut(p_values, 0n, v797);
v796 = rt_eq(v798, v790); }
if (v796) {
module_fn_40(p_t, p_values, false);
let v800 = module_fn_83(v792);
let v801 = rt_concat("483bb5", v800);
module_fn_84(p_t, v801);
module_fn_84(p_t, "48c7c0ffffffff73040fb60437");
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
module_fn_84(p_t, "498d87001000004839c7");
module_fn_87(p_t, "0f82", v810, true);
module_fn_84(p_t, "493b7f08");
module_fn_87(p_t, "0f83", v810, true);
module_fn_84(p_t, "488b47f8");
if (rt_eq(p_symbol, "gran_byteAt")) {
module_fn_84(p_t, "4839c648c7c0ffffffff73040fb60437");
}
module_fn_87(p_t, "e9", v812, true);
module_fn_23(p_t, v810);
module_fn_15(p_t, "call ", p_symbol);
module_fn_23(p_t, v812);
let v814 = module_fn_28(p_t, p_k);
return v814;
}
if (rt_eq(p_symbol, "gran_len")) {
module_fn_84(p_t, "488b4708");
let v816 = module_fn_28(p_t, p_k);
return v816;
}
}
let v817 = rt_hasKey(p_t, "raw");
if (v817) {
if (rt_eq(p_symbol, "g_store")) {
module_fn_84(p_t, "488937");
let v820 = module_fn_28(p_t, p_k);
return v820;
}
if (rt_eq(p_symbol, "g_storeByte")) {
module_fn_84(p_t, "408837");
let v822 = module_fn_28(p_t, p_k);
return v822;
}
if (rt_eq(p_symbol, "g_state")) {
module_fn_84(p_t, "4c89f8");
let v824 = module_fn_28(p_t, p_k);
return v824;
}
if (rt_eq(p_symbol, "g_load")) {
module_fn_84(p_t, "488b07");
let v826 = module_fn_28(p_t, p_k);
return v826;
}
if (rt_eq(p_symbol, "g_octet")) {
module_fn_84(p_t, "0fb607");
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
let v867 = module_fn_81(v866, 4n);
let v868 = rt_concat("488b80", v867);
module_fn_84(p_t, v868);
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
module_fn_84(p_t, "3f0101eb");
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
module_fn_84(p_t, v911);
let v912 = module_fn_28(p_t, "Bool");
let v913 = v912;
let v914 = rt_lookup(p_t, "pc64");
rt_put(p_t, "flagsEnd", v914);
let v915 = rt_byteAt(v900, 1n);
let v916 = module_fn_79("0123456789abcdef", 0n, v915);
let v917 = v916;
let v918 = rt_add(128n, v917);
let v919 = rt_add(v918, 1n);
let v920 = rt_rem(v917, 2n);
let v921 = rt_mul(2n, v920);
let v922 = rt_sub(v919, v921);
let v923 = module_fn_80(v922);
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
let v1068 = module_fn_81(p_n, 4n);
module_fn_84(p_t, v1068);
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
module_fn_84(p_t, "aa030acb");
let v1103 = rt_add(v1094, 320n);
let v1104 = rt_add(v1103, v1083);
module_fn_53(p_t, v1104);
}
function module_fn_56(p_t, p_op, p_name) {
if (rt_eq(p_op, "je ")) {
module_fn_84(p_t, "41000054");
}
if (rt_eq(p_op, "jne ")) {
module_fn_84(p_t, "40000054");
}
let v1109 = "b";
if (rt_eq(p_op, "call ")) {
v1109 = "bl";
}
module_fn_87(p_t, "", p_name, false);
let v1111 = rt_lookup(p_t, "fixups");
let v1112 = rt_number(v1111);
let v1113 = rt_sub(v1112, 1n);
let v1114 = rt_digits(v1113);
let v1115 = g_key("armFix", v1114);
rt_put(p_t, v1115, v1109);
}
function module_fn_57(p_t, p_name, p_r) {
module_fn_84(p_t, "aa0000106b000098");
let v1118 = rt_add(2332754240n, p_r);
module_fn_53(p_t, v1118);
module_fn_84(p_t, "02000014");
module_fn_87(p_t, "", p_name, true);
}
function module_fn_58(p_t, p_id) {
module_fn_84(p_t, "fd7bbfa9fd0300914a00001802000014");
let v1121 = rt_concat(p_id, "_size");
module_fn_87(p_t, "", v1121, false);
module_fn_84(p_t, "5f0540f1a3000054ff0740d1ff0300f94a0540d1fbffff17ff632acb");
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
module_fn_112(p_t, "ptr", 1n, "e90300aac0035fd6");
module_fn_112(p_t, "state", 0n, "e9031caac0035fd6");
module_fn_112(p_t, "load", 1n, "090040f9c0035fd6");
module_fn_112(p_t, "asciiMask", 1n, "090080d2c0035fd6");
module_fn_112(p_t, "octet", 1n, "09004039c0035fd6");
module_fn_112(p_t, "store", 2n, "010000f9c0035fd6");
module_fn_112(p_t, "storeByte", 2n, "01000039c0035fd6");
module_fn_112(p_t, "clear", 2n, "810000b41f140038210400f1c1ffff54c0035fd6");
module_fn_112(p_t, "copy", 3n, "a20000b42a1440380a140038420400f1a1ffff54c0035fd6");
module_fn_112(p_t, "unsignedDiv", 2n, "0908c19ac0035fd6");
module_fn_112(p_t, "unsignedMod", 2n, "0908c19a2981019bc0035fd6");
module_fn_112(p_t, "xorByte", 2n, "090001cac0035fd6");
module_fn_112(p_t, "hashStep", 2n, "0914000b2901010bc0035fd6");
module_fn_112(p_t, "flip", 1n, "090041d2c0035fd6");
module_fn_112(p_t, "narrow", 1n, "0000679e0040621e00c0221e0900669ec0035fd6");
module_fn_111(p_t, "asFloat", "0000629e0900669ec0035fd6");
module_fn_112(p_t, "step", 2n, "ea0300aae00301aa40011fd6c0035fd6");
module_fn_112(p_t, "applyFn", 2n, "ea0300aae00301aa410940f94a0540f940011fd6c0035fd6");
module_fn_111(p_t, "magnitude", "1f0000f109a480dac0035fd6");
module_fn_112(p_t, "wordAnd", 2n, "0900018ac0035fd6");
module_fn_112(p_t, "wordOr", 2n, "090001aac0035fd6");
module_fn_112(p_t, "wordAdd", 2n, "0900018bc0035fd6");
module_fn_112(p_t, "wordSub", 2n, "090001cbc0035fd6");
module_fn_112(p_t, "wordMul", 2n, "097c019bc0035fd6");
module_fn_112(p_t, "shiftR", 2n, "0924c19ac0035fd6");
module_fn_112(p_t, "shiftL", 2n, "0920c19ac0035fd6");
module_fn_112(p_t, "ror32", 2n, "092cc11ac0035fd6");
module_fn_112(p_t, "ror64", 2n, "092cc19ac0035fd6");
module_fn_112(p_t, "swap64", 1n, "090cc0dac0035fd6");
module_fn_112(p_t, "swap32", 1n, "0908c05ac0035fd6");
module_fn_112(p_t, "get32", 1n, "090040b9c0035fd6");
module_fn_112(p_t, "put32", 2n, "010000b9c0035fd6");
module_fn_111(p_t, "not", "090040d2c0035fd6");
module_fn_111(p_t, "apply", "ea0300aae00301aa410940f94a0540f940011fd6c0035fd6");
module_fn_111(p_t, "fneg", "090041d2c0035fd6");
module_fn_112(p_t, "fpPlus", 2n, "0000679e2100679e0028611e0900669ec0035fd6");
module_fn_112(p_t, "fpMinus", 2n, "0000679e2100679e0038611e0900669ec0035fd6");
module_fn_112(p_t, "fpTimes", 2n, "0000679e2100679e0008611e0900669ec0035fd6");
module_fn_112(p_t, "fpDivide", 2n, "0000679e2100679e0018611e0900669ec0035fd6");
module_fn_112(p_t, "fpEqual", 2n, "0000679e2100679e0020611ee9179f9ac0035fd6");
module_fn_112(p_t, "fpAbove", 2n, "0000679e2100679e0020611ee9d79f9ac0035fd6");
module_fn_111(p_t, "add", "090001ab47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "sub", "090001eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "mul", "097c019b0a7c419b5ffd89eb40000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "neg", "e90300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_84(p_t, "3f0400b181000054ea0300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_84(p_t, "090cc19ac0035fd6");
module_fn_111(p_t, "rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_84(p_t, "3f0400b181000054ea0300eb47000054");
module_fn_56(p_t, "jmp ", "g_overflow");
module_fn_84(p_t, "090cc19a2981019bc0035fd6");
module_fn_111(p_t, "UInt_add", "090001ab43000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "UInt_sub", "090001eb42000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "UInt_mul", "097c019b0a7cc19b5f0100f140000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "UInt_div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_84(p_t, "0908c19ac0035fd6");
module_fn_111(p_t, "UInt_rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_84(p_t, "0908c19a2981019bc0035fd6");
module_fn_111(p_t, "Byte_add", "090001ab3ffd03f149000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "Byte_sub", "090001eb42000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "Byte_mul", "097c019b0a7cc19b5f0100f13ffd03f149000054");
module_fn_56(p_t, "jmp ", "g_unsignedOverflow");
module_fn_84(p_t, "c0035fd6");
module_fn_111(p_t, "Byte_div", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_84(p_t, "0908c19ac0035fd6");
module_fn_111(p_t, "Byte_rem", "410000b5");
module_fn_56(p_t, "jmp ", "g_zeroDivisor");
module_fn_84(p_t, "0908c19a2981019bc0035fd6");
}
function module_fn_61(p_t, p_name, p_count) {
if (rt_eq(p_name, "sysMap")) {
module_fn_112(p_t, p_name, p_count, "c81b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAdvise")) {
module_fn_112(p_t, p_name, p_count, "281d80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysUnmap")) {
module_fn_112(p_t, p_name, p_count, "e81a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysExit")) {
module_fn_112(p_t, p_name, p_count, "a80b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRead")) {
module_fn_112(p_t, p_name, p_count, "e80780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysWrite")) {
module_fn_112(p_t, p_name, p_count, "080880d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysOpen")) {
module_fn_112(p_t, p_name, p_count, "e30302aae20301aae10300aa600c8092080780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysClose")) {
module_fn_112(p_t, p_name, p_count, "280780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysReadlink")) {
module_fn_112(p_t, p_name, p_count, "e30302aae20301aae10300aa600c8092c80980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysUnlink")) {
module_fn_112(p_t, p_name, p_count, "020080d2e10300aa600c8092680480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysLstat")) {
module_fn_112(p_t, p_name, p_count, "032080d2e20301aae10300aa600c8092e80980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFstat")) {
module_fn_112(p_t, p_name, p_count, "080a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysMkdir")) {
module_fn_112(p_t, p_name, p_count, "e20301aae10300aa600c8092480480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysChdir")) {
module_fn_112(p_t, p_name, p_count, "280680d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRename")) {
module_fn_112(p_t, p_name, p_count, "e30301aa620c8092e10300aa600c8092c80480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPid")) {
module_fn_112(p_t, p_name, p_count, "881580d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysEntries")) {
module_fn_112(p_t, p_name, p_count, "a80780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSocket")) {
module_fn_112(p_t, p_name, p_count, "c81880d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysBind")) {
module_fn_112(p_t, p_name, p_count, "081980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAccept")) {
module_fn_112(p_t, p_name, p_count, "481980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAccept4")) {
module_fn_112(p_t, p_name, p_count, "481e80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysTime")) {
module_fn_112(p_t, p_name, p_count, "280e80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSleep")) {
module_fn_112(p_t, p_name, p_count, "a80c80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysAlarm")) {
module_fn_112(p_t, p_name, p_count, "ff8300d1ff7f00a9e07f01a9000080d2e1030091020080d2e80c80d2010000d4e90300aaff830091c0035fd6");
return;
}
if (rt_eq(p_name, "sysRmdir")) {
module_fn_112(p_t, p_name, p_count, "024080d2e10300aa600c8092680480d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFork")) {
module_fn_112(p_t, p_name, p_count, "200280d2010080d2020080d2030080d2040080d2881b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysExec")) {
module_fn_112(p_t, p_name, p_count, "a81b80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysWait")) {
module_fn_112(p_t, p_name, p_count, "882080d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPipe")) {
module_fn_112(p_t, p_name, p_count, "680780d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysDup")) {
module_fn_112(p_t, p_name, p_count, "020080d2080380d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysKill")) {
module_fn_112(p_t, p_name, p_count, "281080d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysListen")) {
module_fn_112(p_t, p_name, p_count, "281980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysConnect")) {
module_fn_112(p_t, p_name, p_count, "681980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysName")) {
module_fn_112(p_t, p_name, p_count, "881980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysSend")) {
module_fn_112(p_t, p_name, p_count, "c81980d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysFlags")) {
module_fn_112(p_t, p_name, p_count, "280380d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysOption")) {
module_fn_112(p_t, p_name, p_count, "281a80d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysRandom")) {
module_fn_112(p_t, p_name, p_count, "c82280d2010000d4e90300aac0035fd6");
return;
}
if (rt_eq(p_name, "sysPoll")) {
module_fn_112(p_t, p_name, p_count, "ff4300d1037d80d24408c39a8588039ba57c039ba57c039be41700a9e2030091030080d2040180d2280980d2010000d4e90300aaff430091c0035fd6");
return;
}
let v1179 = rt_concat("unknown Linux ARM64 syscall ", p_name);
rt_fail(v1179);
}
function module_fn_62(p_t, p_name, p_count, p_slot) {
module_fn_112(p_t, p_name, p_count, "fd7bbfa9060080d2070080d2");
module_fn_57(p_t, p_slot, 16n);
module_fn_84(p_t, "100240f900023fd6e90300aafd7bc1a8c0035fd6");
}
function module_fn_63(p_t, p_name, p_work) {
module_fn_112(p_t, p_name, 0n, "49000010c0035fd6fc7bbfa91c1440f9");
module_fn_56(p_t, "call ", p_work);
module_fn_84(p_t, "000080d2fc7bc1a8c0035fd6");
}
function module_fn_64(p_t, p_i) {
module_fn_112(p_t, "startProcess", 3n, "fd7bbfa9e10bbfa9010080d2020080d2030080d2240080d2050080d2060080d2070080d2");
let v1186 = rt_concat("iat", p_i);
module_fn_57(p_t, v1186, 16n);
module_fn_84(p_t, "100240f900023fd6e90300aaff430091fd7bc1a8c0035fd6");
}
function module_fn_65(p_t) {
module_fn_112(p_t, "macWord", 4n, "2a7c029b297cc29b4a0103ab29011f9a0b0040f94a010bab29011f9a0a0000f9c0035fd6");
module_fn_112(p_t, "adcWord", 4n, "7f0400f12a0002ba0a0000f9e9379f9ac0035fd6");
module_fn_112(p_t, "sbbWord", 4n, "ff0303eb2a0002fa0a0000f9e9279f9ac0035fd6");
module_fn_112(p_t, "cpuFlags", 0n, "090080d2c0035fd6");
module_fn_112(p_t, "aesAssist", 1n, "000020d4");
module_fn_112(p_t, "aesRound", 2n, "000020d4");
module_fn_112(p_t, "aesLast", 2n, "000020d4");
module_fn_112(p_t, "carryless", 3n, "000020d4");
}
function module_fn_66(p_n) {
let v1191 = module_fn_81(p_n, 4n);
return v1191;
}
function module_fn_67(p_n) {
let v1194 = module_fn_81(p_n, 8n);
return v1194;
}
function module_fn_68(p_n) {
let v1197 = rt_dictionary();
let v1198 = v1197;
let v1199 = module_fn_81(0n, 64n);
let v1200 = v1199;
let v1201 = p_n;
while (true) {
if (!((v1201>=64n))) break;
rt_pushText(v1198, v1200);
let v1203 = rt_sub(v1201, 64n);
v1201 = v1203;
}
let v1204 = module_fn_81(0n, v1201);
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
let v1223 = module_fn_121(p_s);
let v1224 = module_fn_122(v1223, 16n);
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
let v1284 = module_fn_121(p_path);
let v1285 = rt_concat(v1277, v1284);
let v1286 = module_fn_122(v1285, v1272);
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
let v1334 = module_fn_110(p_t);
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
let v1350 = module_fn_121(v1349);
let v1351 = g_cat("405f", v1350, "0090");
rt_pushText(v1341, v1351);
let v1352 = rt_digits(v1342);
let v1353 = rt_concat("import", v1352);
let v1354 = rt_sub(v1337, 4096n);
let v1355 = rt_mul(8n, v1342);
let v1356 = rt_add(v1354, v1355);
let v1357 = rt_digits(v1356);
module_fn_85(p_t, v1353, v1357);
let v1358 = rt_add(v1342, 1n);
v1342 = v1358;
}
rt_pushText(v1341, "00");
let v1359 = rt_finish(v1341);
let v1360 = v1359;
let v1361 = rt_bytes(v1360);
let v1362 = rt_div(v1361, 2n);
let v1363 = v1362;
let v1364 = rt_add(v1363, 16n);
let v1365 = rt_div(v1364, 16n);
let v1366 = rt_mul(v1365, 16n);
let v1367 = rt_add(v1339, v1366);
let v1368 = v1367;
let v1369 = rt_add(v1368, 4095n);
let v1370 = rt_div(v1369, 4096n);
let v1371 = rt_mul(32n, v1370);
let v1372 = rt_add(116n, v1371);
let v1373 = v1372;
let v1374 = rt_add(v1368, v1373);
let v1375 = rt_sub(v1374, v1339);
let v1376 = v1375;
let v1377 = rt_dictionary();
let v1378 = v1377;
let v1379 = module_fn_72("__PAGEZERO", 0n, v1333, 0n, 0n, 0n);
rt_pushText(v1378, v1379);
let v1380 = module_fn_72("__TEXT", v1333, v1337, 0n, v1337, 5n);
rt_pushText(v1378, v1380);
let v1381 = rt_add(v1333, v1337);
let v1382 = module_fn_72("__DATA", v1381, 16384n, v1337, 16384n, 3n);
rt_pushText(v1378, v1382);
let v1383 = rt_add(v1333, v1339);
let v1384 = module_fn_70(v1376);
let v1385 = module_fn_72("__LINKEDIT", v1383, v1384, v1339, v1376, 1n);
rt_pushText(v1378, v1385);
let v1386 = module_fn_67(0n);
let v1387 = module_fn_66(v1339);
let v1388 = module_fn_66(v1363);
let v1389 = module_fn_68(24n);
let v1390 = g_cat(v1387, v1388, v1389);
let v1391 = g_cat("2200008030000000", v1386, v1390);
rt_pushText(v1378, v1391);
let v1392 = rt_sub(v1368, 1n);
let v1393 = module_fn_66(v1392);
let v1394 = module_fn_66(0n);
let v1395 = rt_concat(v1393, v1394);
let v1396 = rt_sub(v1368, 1n);
let v1397 = module_fn_66(v1396);
let v1398 = module_fn_66(1n);
let v1399 = rt_concat(v1397, v1398);
let v1400 = g_cat("0200000018000000", v1395, v1399);
rt_pushText(v1378, v1400);
let v1401 = module_fn_68(72n);
let v1402 = rt_concat("0b00000050000000", v1401);
rt_pushText(v1378, v1402);
let v1403 = module_fn_73(14n, "/usr/lib/dyld", false);
rt_pushText(v1378, v1403);
let v1404 = module_fn_73(12n, "/usr/lib/libSystem.B.dylib", true);
rt_pushText(v1378, v1404);
rt_pushText(v1378, "32000000180000000100000000000b0000000b0000000000");
let v1405 = module_fn_67(4096n);
let v1406 = module_fn_67(16777216n);
let v1407 = g_cat("2800008018000000", v1405, v1406);
rt_pushText(v1378, v1407);
let v1408 = module_fn_66(29n);
let v1409 = module_fn_66(16n);
let v1410 = module_fn_66(v1368);
let v1411 = module_fn_66(v1373);
let v1412 = rt_concat(v1410, v1411);
let v1413 = g_cat(v1408, v1409, v1412);
rt_pushText(v1378, v1413);
let v1414 = "0700000103000000";
let v1415 = rt_hasKey(p_t, "arm");
if (v1415) {
v1414 = "0c00000100000000";
}
let v1417 = rt_dictionary();
let v1418 = v1417;
let v1419 = rt_finish(v1378);
let v1420 = v1419;
let v1421 = g_cat("cffaedfe", v1414, "020000000c000000");
rt_pushText(v1418, v1421);
let v1422 = rt_bytes(v1420);
let v1423 = rt_div(v1422, 2n);
let v1424 = module_fn_66(v1423);
let v1425 = g_cat(v1424, "8500200000000000", v1420);
rt_pushText(v1418, v1425);
let v1426 = rt_sub(4096n, 32n);
let v1427 = rt_bytes(v1420);
let v1428 = rt_div(v1427, 2n);
let v1429 = rt_sub(v1426, v1428);
let v1430 = module_fn_68(v1429);
rt_pushText(v1418, v1430);
module_fn_91(p_app, p_t, v1418);
module_fn_91(p_t, p_t, v1418);
let v1431 = rt_sub(v1339, 4096n);
let v1432 = module_fn_110(p_t);
let v1433 = rt_sub(v1431, v1432);
let v1434 = module_fn_68(v1433);
rt_pushText(v1418, v1434);
let v1435 = rt_sub(v1368, v1339);
let v1436 = rt_sub(v1435, v1363);
let v1437 = module_fn_68(v1436);
let v1438 = rt_concat(v1360, v1437);
rt_pushText(v1418, v1438);
let v1439 = rt_finish(v1418);
let v1440 = module_fn_74(v1439, v1337);
return v1440;
}
function module_fn_76(p_t, p_name, p_count, p_symbol, p_narrow) {
let v1443 = rt_lookup(p_t, "machImports");
let v1444 = v1443;
let v1445 = g_key("mach", v1444);
rt_put(p_t, v1445, p_symbol);
let v1446 = rt_number(v1444);
let v1447 = rt_add(v1446, 1n);
let v1448 = rt_digits(v1447);
rt_put(p_t, "machImports", v1448);
let v1449 = rt_concat("import", v1444);
let v1450 = v1449;
module_fn_112(p_t, p_name, p_count, "");
let v1451 = rt_hasKey(p_t, "arm");
if (v1451) {
module_fn_84(p_t, "fd7bbfa9");
if (rt_eq(p_symbol, "open")) {
module_fn_84(p_t, "e20f1ff8");
}
module_fn_57(p_t, v1450, 16n);
module_fn_84(p_t, "100240f900023fd6");
if (rt_eq(p_symbol, "open")) {
module_fn_84(p_t, "ff430091");
}
if (p_narrow) {
module_fn_84(p_t, "097c4093");
}
else {
module_fn_84(p_t, "e90300aa");
}
module_fn_84(p_t, "fd7bc1a8c0035fd6");
}
else {
module_fn_84(p_t, "4883ec0831c0");
module_fn_87(p_t, "ff15", v1450, true);
if (p_narrow) {
module_fn_84(p_t, "4898");
}
module_fn_84(p_t, "4883c408c3");
}
}
function module_fn_77(p_t) {
rt_put(p_t, "machImports", "0");
let v1461 = "$INODE64";
let v1462 = rt_hasKey(p_t, "arm");
if (v1462) {
v1461 = "";
}
module_fn_76(p_t, "sysExit", 1n, "_exit", true);
module_fn_76(p_t, "sysMap", 6n, "mmap", false);
module_fn_76(p_t, "sysUnmap", 2n, "munmap", true);
module_fn_76(p_t, "sysAdvise", 3n, "madvise", true);
module_fn_76(p_t, "sysRead", 3n, "read", false);
module_fn_76(p_t, "sysWrite", 3n, "write", false);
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
let v1464 = rt_concat("opendir", v1461);
module_fn_76(p_t, "sysDir", 1n, v1464, false);
let v1465 = rt_concat("readdir", v1461);
module_fn_76(p_t, "sysNext", 1n, v1465, false);
module_fn_76(p_t, "sysEnd", 1n, "closedir", true);
let v1466 = rt_concat("lstat", v1461);
module_fn_76(p_t, "sysLstat", 2n, v1466, true);
}
function g_directTarget(p_mode) {
let v1469 = rt_eq(p_mode, "--linux-x64");
if (!v1469) {
v1469 = rt_eq(p_mode, "--windows-x64"); }
let v1470 = v1469;
if (!v1470) {
v1470 = rt_eq(p_mode, "--linux-arm64"); }
let v1471 = v1470;
if (!v1471) {
v1471 = rt_eq(p_mode, "--windows-arm64"); }
let v1472 = v1471;
if (!v1472) {
v1472 = rt_eq(p_mode, "--macos-arm64"); }
let v1473 = v1472;
if (!v1473) {
v1473 = rt_eq(p_mode, "--macos-x64"); }
return v1473;
}
function module_fn_79(p_s, p_start, p_ch) {
let v1476 = p_start;
while (true) {
let v1477 = rt_bytes(p_s);
let v1478 = (v1476<v1477);
if (v1478) {
let v1479 = rt_byteAt(p_s, v1476);
v1478 = (v1479!=p_ch); }
if (!(v1478)) break;
let v1481 = rt_add(v1476, 1n);
v1476 = v1481;
}
let v1482 = rt_bytes(p_s);
if ((v1476==v1482)) {
rt_fail("invalid x64 runtime descriptor");
}
return v1476;
}
function module_fn_80(p_n) {
let v1486 = "0123456789abcdef";
let v1487 = rt_div(p_n, 16n);
let v1488 = v1487;
let v1489 = rt_rem(p_n, 16n);
let v1490 = v1489;
let v1491 = rt_add(v1488, 1n);
let v1492 = rt_cut(v1486, v1488, v1491);
let v1493 = rt_add(v1490, 1n);
let v1494 = rt_cut(v1486, v1490, v1493);
let v1495 = rt_concat(v1492, v1494);
return v1495;
}
function module_fn_81(p_value, p_width) {
let v1498 = 0n;
let v1499 = "";
let v1500 = p_value;
while (true) {
if (!((v1498<p_width))) break;
let v1502 = rt_rem(v1500, 256n);
let v1503 = rt_add(v1502, 256n);
let v1504 = rt_rem(v1503, 256n);
let v1505 = v1504;
let v1506 = module_fn_80(v1505);
let v1507 = rt_concat(v1499, v1506);
v1499 = v1507;
let v1508 = rt_sub(v1500, v1505);
let v1509 = rt_div(v1508, 256n);
v1500 = v1509;
let v1510 = rt_add(v1498, 1n);
v1498 = v1510;
}
return v1499;
}
function module_fn_82(p_s) {
let v1513 = 0n;
let v1514 = 0n;
let v1515 = 0n;
while (true) {
let v1516 = rt_bytes(p_s);
if (!((v1515<v1516))) break;
let v1518 = rt_mul(v1514, 10n);
let v1519 = rt_byteAt(p_s, v1515);
let v1520 = rt_add(v1518, v1519);
let v1521 = rt_sub(v1520, 48n);
let v1522 = v1521;
let v1523 = rt_mul(v1513, 10n);
let v1524 = rt_div(v1522, 4294967296n);
let v1525 = rt_add(v1523, v1524);
v1513 = v1525;
let v1526 = rt_rem(v1522, 4294967296n);
v1514 = v1526;
let v1527 = rt_add(v1515, 1n);
v1515 = v1527;
}
let v1528 = module_fn_81(v1514, 4n);
let v1529 = module_fn_81(v1513, 4n);
let v1530 = rt_concat(v1528, v1529);
return v1530;
}
function module_fn_83(p_slot) {
let v1533 = rt_bytes(p_slot);
let v1534 = rt_sub(v1533, 6n);
let v1535 = rt_cut(p_slot, 0n, v1534);
let v1536 = rt_number(v1535);
let v1537 = module_fn_81(v1536, 4n);
return v1537;
}
function module_fn_84(p_t, p_hex) {
let v1540 = rt_lookup(p_t, "chunk");
let v1541 = rt_concat(v1540, p_hex);
let v1542 = v1541;
rt_put(p_t, "chunk", v1542);
let v1543 = rt_lookup(p_t, "pc64");
let v1544 = rt_number(v1543);
let v1545 = rt_bytes(p_hex);
let v1546 = rt_div(v1545, 2n);
let v1547 = rt_add(v1544, v1546);
let v1548 = rt_digits(v1547);
rt_put(p_t, "pc64", v1548);
}
function module_fn_85(p_t, p_name, p_value) {
let v1551 = g_key("address", p_name);
let v1552 = v1551;
let v1553 = rt_hasKey(p_t, v1552);
if (v1553) {
let v1555 = rt_concat("duplicate x64 symbol ", p_name);
rt_fail(v1555);
}
rt_put(p_t, v1552, p_value);
}
function module_fn_86(p_t, p_name) {
rt_put(p_t, "raxSlot", "");
let v1558 = rt_lookup(p_t, "pc64");
module_fn_85(p_t, p_name, v1558);
}
function module_fn_87(p_t, p_opcode, p_symbol, p_relative) {
let v1561 = rt_hasKey(p_t, "arm");
let v1562 = v1561;
if (v1562) {
v1562 = rt_eq(p_opcode, "e8"); }
if (v1562) {
module_fn_56(p_t, "call ", p_symbol);
return;
}
module_fn_84(p_t, p_opcode);
let v1564 = rt_lookup(p_t, "fixups");
let v1565 = v1564;
let v1566 = rt_lookup(p_t, "pc64");
let v1567 = rt_number(v1566);
let v1568 = rt_add(v1567, 4n);
let v1569 = v1568;
let v1570 = rt_hasKey(p_t, "arm");
if (v1570) {
let v1572 = g_key("site", v1565);
let v1573 = rt_sub(v1569, 4n);
let v1574 = rt_digits(v1573);
rt_put(p_t, v1572, v1574);
}
let v1575 = g_key("chunk", v1565);
let v1576 = rt_lookup(p_t, "chunk");
rt_put(p_t, v1575, v1576);
rt_put(p_t, "chunk", "");
let v1577 = g_key("symbol64", v1565);
rt_put(p_t, v1577, p_symbol);
let v1578 = 0n;
if (p_relative) {
v1578 = v1569;
}
let v1580 = g_key("base64", v1565);
let v1581 = rt_digits(v1578);
rt_put(p_t, v1580, v1581);
let v1582 = rt_digits(v1569);
rt_put(p_t, "pc64", v1582);
let v1583 = rt_number(v1565);
let v1584 = rt_add(v1583, 1n);
let v1585 = rt_digits(v1584);
rt_put(p_t, "fixups", v1585);
}
function module_fn_88(p_t) {
rt_put(p_t, "pc64", "0");
rt_put(p_t, "fixups", "0");
let v1588 = rt_hasKey(p_t, "arm");
if (v1588) {
module_fn_56(p_t, "jmp ", "bareEntry");
return;
}
let v1590 = rt_hasKey(p_t, "freestanding");
if (v1590) {
module_fn_87(p_t, "e9", "bareEntry", true);
}
else {
module_fn_87(p_t, "e9", "g_main", true);
}
}
function module_fn_89(p_t, p_name, p_quoted) {
let v1595 = rt_dictionary();
let v1596 = v1595;
let v1597 = 1n;
while (true) {
let v1598 = rt_bytes(p_quoted);
let v1599 = rt_sub(v1598, 1n);
if (!((v1597<v1599))) break;
let v1601 = rt_byteAt(p_quoted, v1597);
let v1602 = v1601;
if ((v1602==92n)) {
let v1604 = rt_add(v1597, 1n);
v1597 = v1604;
let v1605 = rt_byteAt(p_quoted, v1597);
v1602 = v1605;
if ((v1602==110n)) {
v1602 = 10n;
}
else {
if ((v1602==114n)) {
v1602 = 13n;
}
else {
if ((v1602==116n)) {
v1602 = 9n;
}
}
}
}
let v1609 = module_fn_80(v1602);
rt_pushText(v1596, v1609);
let v1610 = rt_add(v1597, 1n);
v1597 = v1610;
}
let v1611 = rt_finish(v1596);
let v1612 = rt_concat(v1611, "00");
let v1613 = v1612;
let v1614 = rt_hasKey(p_t, "arm");
if (v1614) {
let v1616 = rt_bytes(v1613);
let v1617 = rt_add(v1616, 7n);
let v1618 = rt_div(v1617, 8n);
let v1619 = v1618;
let v1620 = rt_add(335544321n, v1619);
module_fn_53(p_t, v1620);
module_fn_86(p_t, p_name);
let v1621 = rt_mul(v1619, 4n);
let v1622 = rt_bytes(v1613);
let v1623 = rt_div(v1622, 2n);
let v1624 = rt_sub(v1621, v1623);
let v1625 = module_fn_81(0n, v1624);
let v1626 = rt_concat(v1613, v1625);
module_fn_84(p_t, v1626);
return;
}
let v1627 = rt_bytes(v1613);
let v1628 = rt_div(v1627, 2n);
let v1629 = module_fn_81(v1628, 4n);
let v1630 = rt_concat("e9", v1629);
module_fn_84(p_t, v1630);
module_fn_86(p_t, p_name);
module_fn_84(p_t, v1613);
}
function module_fn_90(p_t) {
let v1633 = rt_lookup(p_t, "imageOS");
let v1634 = rt_eq(v1633, "--windows-x64");
let v1635 = "target/portable/linux-x64.grt";
let v1636 = "GRAN-x64-v1";
if (v1634) {
v1635 = "target/portable/windows-x64.grt";
v1636 = "GRAN-pe-v1";
}
let v1638 = rt_resource(v1635);
let v1639 = v1638;
let v1640 = module_fn_79(v1639, 0n, 10n);
let v1641 = v1640;
let v1642 = rt_cut(v1639, 0n, v1641);
if (!rt_eq(v1642, v1636)) {
rt_fail("incompatible x64 runtime");
}
let v1644 = rt_add(v1641, 1n);
v1641 = v1644;
while (true) {
let v1645 = rt_byteAt(v1639, v1641);
if (!((v1645!=10n))) break;
let v1647 = module_fn_79(v1639, v1641, 32n);
let v1648 = v1647;
let v1649 = rt_add(v1648, 1n);
let v1650 = module_fn_79(v1639, v1649, 10n);
let v1651 = v1650;
let v1652 = rt_cut(v1639, v1641, v1648);
let v1653 = rt_add(v1648, 1n);
let v1654 = rt_cut(v1639, v1653, v1651);
module_fn_85(p_t, v1652, v1654);
let v1655 = rt_add(v1651, 1n);
v1641 = v1655;
}
let v1656 = rt_dictionary();
let v1657 = v1656;
let v1658 = rt_lookup(p_t, "pc64");
let v1659 = rt_number(v1658);
let v1660 = v1659;
if ((v1660>1073741824n)) {
rt_fail("x64 program exceeds 1 GiB");
}
let v1662 = rt_add(v1641, 1n);
let v1663 = module_fn_79(v1639, v1662, 10n);
let v1664 = v1663;
if (v1634) {
let v1666 = rt_add(v1641, 1n);
let v1667 = rt_cut(v1639, v1666, v1664);
let v1668 = rt_number(v1667);
let v1669 = v1668;
v1641 = v1664;
let v1670 = rt_add(v1641, 1n);
let v1671 = module_fn_79(v1639, v1670, 10n);
v1664 = v1671;
let v1672 = rt_add(v1641, 1n);
let v1673 = rt_cut(v1639, v1672, v1664);
let v1674 = rt_number(v1673);
let v1675 = v1674;
let v1676 = rt_add(v1660, 511n);
let v1677 = rt_div(v1676, 512n);
let v1678 = rt_mul(v1677, 512n);
let v1679 = v1678;
let v1680 = rt_add(v1660, 4095n);
let v1681 = rt_div(v1680, 4096n);
let v1682 = rt_mul(v1681, 4096n);
let v1683 = rt_add(v1669, v1682);
let v1684 = v1683;
let v1685 = rt_add(v1675, v1679);
let v1686 = [v1685, v1684, v1660, v1679];
let v1687 = v1686;
let v1688 = 0n;
let v1689 = rt_add(v1664, 1n);
let v1690 = v1689;
while (true) {
if (!((v1688<5n))) break;
let v1692 = module_fn_79(v1639, v1690, 10n);
let v1693 = v1692;
let v1694 = rt_cut(v1639, v1690, v1693);
rt_pushText(v1657, v1694);
if ((v1688<4n)) {
let v1696 = rt_index(v1687, v1688);
let v1697 = module_fn_81(v1696, 4n);
rt_pushText(v1657, v1697);
}
let v1698 = rt_add(v1693, 1n);
v1690 = v1698;
let v1699 = rt_add(v1688, 1n);
v1688 = v1699;
}
}
else {
let v1701 = rt_add(v1664, 1n);
let v1702 = module_fn_79(v1639, v1701, 10n);
let v1703 = v1702;
let v1704 = module_fn_81(v1660, 8n);
let v1705 = v1704;
let v1706 = rt_add(v1641, 1n);
let v1707 = rt_cut(v1639, v1706, v1664);
rt_pushText(v1657, v1707);
let v1708 = rt_concat(v1705, v1705);
rt_pushText(v1657, v1708);
let v1709 = rt_add(v1664, 1n);
let v1710 = rt_cut(v1639, v1709, v1703);
rt_pushText(v1657, v1710);
}
module_fn_91(p_t, p_t, v1657);
if (v1634) {
let v1712 = rt_rem(v1660, 512n);
let v1713 = rt_sub(512n, v1712);
let v1714 = rt_rem(v1713, 512n);
let v1715 = module_fn_81(0n, v1714);
rt_pushText(v1657, v1715);
}
let v1716 = rt_finish(v1657);
return v1716;
}
function module_fn_91(p_t, p_runtime, p_out) {
let v1719 = 0n;
while (true) {
let v1720 = rt_lookup(p_t, "fixups");
let v1721 = rt_number(v1720);
if (!((v1719<v1721))) break;
let v1723 = rt_digits(v1719);
let v1724 = v1723;
let v1725 = g_key("symbol64", v1724);
let v1726 = rt_lookup(p_t, v1725);
let v1727 = v1726;
let v1728 = g_key("address", v1727);
let v1729 = rt_lookup(p_t, v1728);
let v1730 = v1729;
let v1731 = rt_eq(v1730, "");
if (v1731) {
let v1732 = rt_hasKey(p_t, "freestanding");
v1731 = v1732; }
if (v1731) {
let v1734 = g_key("address", v1727);
let v1735 = rt_lookup(p_runtime, v1734);
v1730 = v1735;
if (rt_eq(v1730, "")) {
let v1737 = rt_concat("unsupported freestanding runtime operation ", v1727);
rt_fail(v1737);
}
}
if (rt_eq(v1730, "")) {
let v1739 = rt_concat("missing x64 symbol ", v1727);
rt_fail(v1739);
}
let v1740 = rt_number(v1730);
let v1741 = g_key("base64", v1724);
let v1742 = rt_lookup(p_t, v1741);
let v1743 = rt_number(v1742);
let v1744 = rt_sub(v1740, v1743);
let v1745 = v1744;
let v1746 = (v1745>2147483647n);
if (!v1746) {
let v1747 = rt_sub(0n, 2147483648n);
v1746 = (v1745<v1747); }
if (v1746) {
rt_fail("x64 displacement out of range");
}
let v1749 = g_key("chunk", v1724);
let v1750 = rt_lookup(p_t, v1749);
rt_pushText(p_out, v1750);
let v1751 = g_key("armFix", v1724);
let v1752 = rt_lookup(p_t, v1751);
let v1753 = v1752;
if (!rt_eq(v1753, "")) {
let v1755 = g_key("site", v1724);
let v1756 = rt_lookup(p_t, v1755);
let v1757 = rt_number(v1756);
let v1758 = rt_sub(v1745, v1757);
let v1759 = v1758;
let v1760 = rt_rem(v1759, 4n);
let v1761 = (v1760!=0n);
if (!v1761) {
let v1762 = rt_neg(134217728n);
v1761 = (v1759<v1762); }
let v1763 = v1761;
if (!v1763) {
v1763 = (v1759>=134217728n); }
if (v1763) {
rt_fail("ARM64 branch out of range");
}
let v1765 = 335544320n;
if (rt_eq(v1753, "bl")) {
v1765 = 2483027968n;
}
let v1767 = rt_div(v1759, 4n);
let v1768 = rt_add(v1767, 67108864n);
let v1769 = rt_rem(v1768, 67108864n);
let v1770 = rt_add(v1765, v1769);
let v1771 = module_fn_81(v1770, 4n);
rt_pushText(p_out, v1771);
}
else {
let v1773 = module_fn_81(v1745, 4n);
rt_pushText(p_out, v1773);
}
let v1774 = rt_add(v1719, 1n);
v1719 = v1774;
}
let v1775 = rt_lookup(p_t, "chunk");
rt_pushText(p_out, v1775);
}
function module_fn_92(p_message) {
if (!rt_eq(p_message, "")) {
rt_fail(p_message);
}
}
function module_fn_93(p_dir, p_file) {
let v1781 = g_cat(p_dir, "/", p_file);
return v1781;
}
function module_fn_94(p_dir) {
let v1784 = rt_dictionary();
let v1785 = v1784;
let v1786 = rt_hostEntries(v1785, p_dir);
module_fn_92(v1786);
return v1785;
}
function module_fn_95(p_path) {
let v1789 = rt_bytes(p_path);
let v1790 = v1789;
while (true) {
let v1791 = (v1790>0n);
if (v1791) {
let v1792 = rt_sub(v1790, 1n);
let v1793 = rt_byteAt(p_path, v1792);
v1791 = (v1793!=47n); }
let v1794 = v1791;
if (v1794) {
let v1795 = rt_sub(v1790, 1n);
let v1796 = rt_byteAt(p_path, v1795);
v1794 = (v1796!=92n); }
if (!(v1794)) break;
let v1798 = rt_sub(v1790, 1n);
v1790 = v1798;
}
let v1799 = rt_bytes(p_path);
let v1800 = rt_cut(p_path, v1790, v1799);
return v1800;
}
function module_fn_96(p_path) {
let v1803 = rt_bytes(p_path);
let v1804 = (v1803>=5n);
if (v1804) {
let v1805 = rt_bytes(p_path);
let v1806 = rt_sub(v1805, 5n);
let v1807 = rt_bytes(p_path);
let v1808 = rt_cut(p_path, v1806, v1807);
v1804 = rt_eq(v1808, ".gran"); }
let v1809 = v1804;
if (v1809) {
let v1810 = rt_hostKind(p_path);
v1809 = rt_eq(v1810, "file"); }
return v1809;
}
function module_fn_97(p_name) {
let v1813 = rt_byteAt(p_name, 0n);
let v1814 = g_letter(v1813);
if ((!v1814)) {
return false;
}
let v1816 = 1n;
while (true) {
let v1817 = rt_bytes(p_name);
if (!((v1816<v1817))) break;
let v1819 = rt_byteAt(p_name, v1816);
let v1820 = g_letter(v1819);
let v1821 = (!v1820);
if (v1821) {
let v1822 = rt_byteAt(p_name, v1816);
let v1823 = g_digit(v1822);
v1821 = (!v1823); }
if (v1821) {
return false;
}
let v1825 = rt_add(v1816, 1n);
v1816 = v1825;
}
return true;
}
function module_fn_98(p_path) {
let v1828 = rt_hostKind(p_path);
if (rt_eq(v1828, "")) {
let v1830 = rt_hostMkdir(p_path);
module_fn_92(v1830);
}
let v1831 = rt_hostKind(p_path);
if (!rt_eq(v1831, "dir")) {
let v1833 = rt_concat("expected real directory ", p_path);
rt_fail(v1833);
}
}
function module_fn_99(p_dir) {
let v1836 = 0n;
while (true) {
let v1837 = rt_bytes(p_dir);
if (!((v1836<v1837))) break;
let v1839 = rt_byteAt(p_dir, v1836);
let v1840 = v1839;
let v1841 = (v1836>0n);
if (v1841) {
let v1842 = (v1840==47n);
if (!v1842) {
let v1843 = (v1840==92n);
if (v1843) {
let v1844 = rt_machineTarget();
v1843 = rt_eq(v1844, "--windows-x64"); }
v1842 = v1843; }
v1841 = v1842; }
let v1845 = v1841;
if (v1845) {
let v1846 = rt_sub(v1836, 1n);
let v1847 = rt_byteAt(p_dir, v1846);
v1845 = (v1847!=58n); }
if (v1845) {
let v1849 = rt_cut(p_dir, 0n, v1836);
let v1850 = v1849;
let v1851 = rt_hostKind(v1850);
if (rt_eq(v1851, "")) {
module_fn_98(v1850);
}
}
let v1853 = rt_add(v1836, 1n);
v1836 = v1853;
}
module_fn_98(p_dir);
let v1854 = module_fn_94(p_dir);
let v1855 = rt_lookup(v1854, "length");
if (!rt_eq(v1855, "0")) {
rt_fail("init needs an empty directory");
}
let v1857 = rt_hostReal(p_dir);
let v1858 = module_fn_95(v1857);
let v1859 = v1858;
let v1860 = "pkg_";
let v1861 = 0n;
while (true) {
let v1862 = rt_bytes(v1859);
if (!((v1861<v1862))) break;
let v1864 = rt_byteAt(v1859, v1861);
let v1865 = v1864;
let v1866 = g_letter(v1865);
let v1867 = v1866;
if (!v1867) {
let v1868 = g_digit(v1865);
v1867 = v1868; }
if (v1867) {
let v1870 = rt_add(v1861, 1n);
let v1871 = rt_cut(v1859, v1861, v1870);
let v1872 = rt_concat(v1860, v1871);
v1860 = v1872;
}
else {
let v1874 = rt_concat(v1860, "_");
v1860 = v1874;
}
let v1875 = rt_add(v1861, 1n);
v1861 = v1875;
}
let v1876 = module_fn_93(p_dir, "tests");
module_fn_98(v1876);
let v1877 = module_fn_93(p_dir, "gran.json");
let v1878 = g_cat("{\n  \"name\": \"", v1860, "\",\n  \"dependencies\": {}\n}\n");
rt_saveText(v1877, v1878);
let v1879 = module_fn_93(p_dir, "main.gran");
rt_saveText(v1879, "mod math;\nfn main() { print(math::double(21)); }\n");
let v1880 = module_fn_93(p_dir, "math.gran");
rt_saveText(v1880, "fn double(n: Int) -> Int { return n*2; }\n");
let v1881 = module_fn_93(p_dir, "tests/math.gran");
rt_saveText(v1881, "mod math;\nfn main() { if math::double(21) != 42 { fail(\"double\"); } }\n");
}
function module_fn_100(p_doc, p_id, p_name) {
let v1884 = module_fn_240(p_doc, p_id, p_name);
let v1885 = v1884;
let v1886 = module_fn_235(p_doc, v1885);
if (!rt_eq(v1886, "string")) {
let v1888 = rt_concat("expected string field ", p_name);
rt_fail(v1888);
}
let v1889 = module_fn_236(p_doc, v1885);
return v1889;
}
function module_fn_101(p_version, p_url, p_hash) {
let v1892 = module_fn_273(p_version, ".");
let v1893 = v1892;
let v1894 = module_fn_270(v1893);
let v1895 = (v1894!=3n);
if (!v1895) {
let v1896 = rt_bytes(p_hash);
v1895 = (v1896!=64n); }
if (v1895) {
return false;
}
let v1898 = 0n;
while (true) {
if (!((v1898<3n))) break;
let v1900 = module_fn_272(v1893, v1898);
let v1901 = v1900;
let v1902 = rt_eq(v1901, "");
if (!v1902) {
let v1903 = rt_bytes(v1901);
let v1904 = (v1903>1n);
if (v1904) {
let v1905 = rt_byteAt(v1901, 0n);
v1904 = (v1905==48n); }
v1902 = v1904; }
if (v1902) {
return false;
}
let v1907 = 0n;
while (true) {
let v1908 = rt_bytes(v1901);
if (!((v1907<v1908))) break;
let v1910 = rt_byteAt(v1901, v1907);
let v1911 = g_digit(v1910);
if ((!v1911)) {
return false;
}
let v1913 = rt_add(v1907, 1n);
v1907 = v1913;
}
let v1914 = rt_add(v1898, 1n);
v1898 = v1914;
}
v1898 = 0n;
while (true) {
if (!((v1898<64n))) break;
let v1916 = rt_byteAt(p_hash, v1898);
let v1917 = v1916;
let v1918 = g_digit(v1917);
let v1919 = (!v1918);
if (v1919) {
let v1920 = (v1917<97n);
if (!v1920) {
v1920 = (v1917>102n); }
v1919 = v1920; }
if (v1919) {
return false;
}
let v1922 = rt_add(v1898, 1n);
v1898 = v1922;
}
let v1923 = module_fn_266(p_url, 0n, "https://");
let v1924 = (!v1923);
if (!v1924) {
let v1925 = rt_bytes(p_url);
v1924 = (v1925<=8n); }
let v1926 = v1924;
if (!v1926) {
let v1927 = rt_byteAt(p_url, 8n);
v1926 = (v1927==47n); }
if (v1926) {
return false;
}
v1898 = 8n;
while (true) {
let v1929 = rt_bytes(p_url);
if (!((v1898<v1929))) break;
let v1931 = rt_byteAt(p_url, v1898);
let v1932 = v1931;
let v1933 = (v1932<=32n);
if (!v1933) {
v1933 = (v1932==127n); }
let v1934 = v1933;
if (!v1934) {
v1934 = (v1932==92n); }
let v1935 = v1934;
if (!v1935) {
v1935 = (v1932==34n); }
let v1936 = v1935;
if (!v1936) {
v1936 = (v1932==35n); }
let v1937 = v1936;
if (!v1937) {
v1937 = (v1932==63n); }
let v1938 = v1937;
if (!v1938) {
v1938 = (v1932==64n); }
if (v1938) {
return false;
}
let v1940 = rt_add(v1898, 1n);
v1898 = v1940;
}
return true;
}
function module_fn_102(p_g, p_name, p_identity, p_hash) {
let v1943 = rt_lookup(p_g, "length");
let v1944 = v1943;
rt_put(p_g, v1944, p_name);
let v1945 = rt_number(v1944);
let v1946 = rt_add(v1945, 1n);
let v1947 = rt_digits(v1946);
rt_put(p_g, "length", v1947);
let v1948 = g_key("id", p_name);
rt_put(p_g, v1948, p_identity);
let v1949 = g_key("hash", p_name);
rt_put(p_g, v1949, p_hash);
}
function module_fn_103(p_g, p_doc, p_id, p_name) {
let v1952 = module_fn_235(p_doc, p_id);
let v1953 = !rt_eq(v1952, "object");
if (!v1953) {
let v1954 = module_fn_237(p_doc, p_id);
v1953 = (v1954!=3n); }
if (v1953) {
let v1956 = rt_concat("expected pinned dependency ", p_name);
rt_fail(v1956);
}
let v1957 = module_fn_100(p_doc, p_id, "version");
let v1958 = v1957;
let v1959 = module_fn_100(p_doc, p_id, "url");
let v1960 = v1959;
let v1961 = module_fn_100(p_doc, p_id, "sha256");
let v1962 = v1961;
let v1963 = module_fn_101(v1958, v1960, v1962);
if ((!v1963)) {
let v1965 = rt_concat("expected exact version, HTTPS URL and lowercase sha256 for ", p_name);
rt_fail(v1965);
}
let v1966 = g_cat(v1960, " ", v1958);
let v1967 = g_cat(v1966, " ", v1962);
let v1968 = v1967;
let v1969 = g_key("id", p_name);
let v1970 = rt_hasKey(p_g, v1969);
if (v1970) {
let v1972 = g_key("id", p_name);
let v1973 = rt_lookup(p_g, v1972);
if (!rt_eq(v1973, v1968)) {
let v1975 = rt_concat("conflicting package ", p_name);
rt_fail(v1975);
}
return;
}
module_fn_102(p_g, p_name, v1968, v1962);
let v1976 = g_key("url", p_name);
rt_put(p_g, v1976, v1960);
}
function module_fn_104(p_g, p_root, p_name, p_fetch) {
let v1979 = g_key("hash", p_name);
let v1980 = rt_lookup(p_g, v1979);
let v1981 = v1980;
let v1982 = module_fn_93(p_root, ".gran");
let v1983 = v1982;
let v1984 = module_fn_93(v1983, "packages");
let v1985 = v1984;
let v1986 = p_fetch;
if (v1986) {
let v1987 = rt_hostKind(v1983);
v1986 = rt_eq(v1987, ""); }
if (v1986) {
module_fn_98(v1983);
}
let v1989 = rt_hostKind(v1983);
if (rt_eq(v1989, "")) {
let v1991 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1991);
}
let v1992 = rt_hostKind(v1983);
if (!rt_eq(v1992, "dir")) {
rt_fail("invalid package cache directory");
}
let v1994 = p_fetch;
if (v1994) {
let v1995 = rt_hostKind(v1985);
v1994 = rt_eq(v1995, ""); }
if (v1994) {
module_fn_98(v1985);
}
let v1997 = rt_hostKind(v1985);
if (rt_eq(v1997, "")) {
let v1999 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v1999);
}
let v2000 = rt_hostKind(v1985);
if (!rt_eq(v2000, "dir")) {
rt_fail("invalid package cache directory");
}
let v2002 = rt_concat(v1981, ".gran");
let v2003 = module_fn_93(v1985, v2002);
let v2004 = v2003;
let v2005 = rt_hostKind(v2004);
let v2006 = v2005;
let v2007 = "";
if (rt_eq(v2006, "file")) {
let v2009 = rt_hostReadSmall(v2004);
v2007 = v2009;
}
else {
if (!rt_eq(v2006, "")) {
rt_fail("invalid package cache entry");
}
else {
if ((!p_fetch)) {
let v2012 = g_cat("missing ", p_name, ", run gran fetch");
rt_fail(v2012);
}
else {
let v2013 = rt_lookup(p_g, "mirror");
if (!rt_eq(v2013, "")) {
let v2015 = rt_lookup(p_g, "mirror");
let v2016 = rt_concat(v1981, ".gran");
let v2017 = module_fn_93(v2015, v2016);
let v2018 = v2017;
let v2019 = rt_hostKind(v2018);
if (!rt_eq(v2019, "file")) {
let v2021 = rt_concat("missing or invalid offline package ", p_name);
rt_fail(v2021);
}
let v2022 = rt_hostReadSmall(v2018);
v2007 = v2022;
}
else {
let v2024 = g_key("url", p_name);
let v2025 = rt_lookup(p_g, v2024);
let v2026 = rt_hostFetch(v2025);
let v2027 = v2026;
let v2028 = rt_lookup(v2027, "error");
module_fn_92(v2028);
let v2029 = rt_lookup(v2027, "status");
if (!rt_eq(v2029, "200")) {
let v2031 = rt_lookup(v2027, "status");
let v2032 = rt_concat(" HTTP ", v2031);
let v2033 = g_cat("cannot fetch ", p_name, v2032);
rt_fail(v2033);
}
let v2034 = rt_lookup(v2027, "body");
v2007 = v2034;
}
}
}
}
let v2035 = rt_bytes(v2007);
let v2036 = (v2035==0n);
if (!v2036) {
let v2037 = rt_bytes(v2007);
v2036 = (v2037>1048576n); }
if (v2036) {
let v2039 = rt_concat("empty or oversized package ", p_name);
rt_fail(v2039);
}
let v2040 = rt_hostSha256(v2007);
if (!rt_eq(v2040, v1981)) {
let v2042 = rt_concat("checksum mismatch for ", p_name);
rt_fail(v2042);
}
if (rt_eq(v2006, "")) {
let v2044 = rt_hostReplace(v2004, v2007);
module_fn_92(v2044);
}
if (p_fetch) {
let v2046 = rt_concat(" ", v1981);
let v2047 = g_cat("verified ", p_name, v2046);
rt_printStr(v2047);
}
let v2048 = g_key("source", p_name);
rt_put(p_g, v2048, v2007);
let v2049 = g_key("file", p_name);
rt_put(p_g, v2049, v2004);
}
function module_fn_105(p_g, p_dir, p_expected, p_depth) {
if ((p_depth>64n)) {
rt_fail("dependency graph too deep");
}
let v2053 = rt_hostReal(p_dir);
let v2054 = v2053;
let v2055 = g_key("id", p_expected);
let v2056 = rt_hasKey(p_g, v2055);
if (v2056) {
let v2058 = g_key("active", p_expected);
let v2059 = rt_lookup(p_g, v2058);
if (rt_eq(v2059, "yes")) {
let v2061 = rt_concat("dependency cycle at ", v2054);
rt_fail(v2061);
}
let v2062 = g_key("id", p_expected);
let v2063 = rt_lookup(p_g, v2062);
if (!rt_eq(v2063, v2054)) {
let v2065 = rt_concat("conflicting package ", p_expected);
rt_fail(v2065);
}
return;
}
let v2066 = module_fn_93(v2054, "gran.json");
let v2067 = v2066;
let v2068 = rt_hostReadSmall(v2067);
let v2069 = v2068;
let v2070 = rt_dictionary();
let v2071 = v2070;
let v2072 = module_fn_248(v2069);
let v2073 = v2072;
if (v2073.ok) {
v2071 = v2073.val;
}
else {
let v2078 = g_cat(v2067, ": ", v2073.err);
rt_fail(v2078);
}
let v2079 = module_fn_100(v2071, 0n, "name");
let v2080 = v2079;
let v2081 = module_fn_97(v2080);
let v2082 = (!v2081);
if (!v2082) {
let v2083 = !rt_eq(p_expected, "");
if (v2083) {
v2083 = !rt_eq(p_expected, v2080); }
v2082 = v2083; }
if (v2082) {
let v2085 = rt_concat("invalid or mismatched package name in ", v2067);
rt_fail(v2085);
}
let v2086 = rt_dictionary();
let v2087 = v2086;
rt_pushText(v2087, v2069);
if (!rt_eq(p_expected, "")) {
let v2089 = module_fn_94(v2054);
let v2090 = v2089;
let v2091 = 0n;
while (true) {
let v2092 = rt_lookup(v2090, "length");
let v2093 = rt_number(v2092);
if (!((v2091<v2093))) break;
let v2095 = rt_digits(v2091);
let v2096 = rt_lookup(v2090, v2095);
let v2097 = v2096;
let v2098 = module_fn_96(v2097);
if (v2098) {
let v2100 = rt_readText(v2097);
let v2101 = v2100;
let v2102 = module_fn_95(v2097);
let v2103 = module_fn_249(v2102);
let v2104 = g_cat("[", v2103, ",");
rt_pushText(v2087, v2104);
let v2105 = rt_bytes(v2101);
let v2106 = rt_digits(v2105);
let v2107 = g_cat(v2106, "]", v2101);
rt_pushText(v2087, v2107);
let v2108 = module_fn_95(v2097);
if (rt_eq(v2108, "lib.gran")) {
let v2110 = g_key("source", v2080);
rt_put(p_g, v2110, v2101);
let v2111 = g_key("file", v2080);
rt_put(p_g, v2111, v2097);
}
}
let v2112 = rt_add(v2091, 1n);
v2091 = v2112;
}
let v2113 = g_key("source", v2080);
let v2114 = rt_hasKey(p_g, v2113);
if ((!v2114)) {
let v2116 = rt_concat("missing lib.gran in ", v2054);
rt_fail(v2116);
}
}
else {
let v2117 = module_fn_93(v2054, "main.gran");
let v2118 = module_fn_96(v2117);
if ((!v2118)) {
let v2120 = rt_concat("missing main.gran in ", v2054);
rt_fail(v2120);
}
}
let v2121 = rt_finish(v2087);
let v2122 = rt_hostSha256(v2121);
module_fn_102(p_g, v2080, v2054, v2122);
let v2123 = g_key("active", v2080);
rt_put(p_g, v2123, "yes");
let v2124 = module_fn_240(v2071, 0n, "dependencies");
let v2125 = v2124;
if ((v2125>=0n)) {
let v2127 = module_fn_235(v2071, v2125);
if (!rt_eq(v2127, "object")) {
let v2129 = rt_concat("expected dependency map in ", v2067);
rt_fail(v2129);
}
let v2130 = module_fn_237(v2071, v2125);
let v2131 = module_fn_250(v2071, v2125, 0n, v2130);
let v2132 = v2131;
let v2133 = 0n;
while (true) {
let v2134 = rt_len(v2132);
if (!((v2133<v2134))) break;
let v2136 = rt_index(v2132, v2133);
let v2137 = module_fn_239(v2071, v2125, v2136);
let v2138 = v2137;
let v2139 = module_fn_97(v2138);
let v2140 = (!v2139);
if (!v2140) {
v2140 = rt_eq(v2138, "main"); }
if (v2140) {
let v2142 = rt_concat("invalid library name ", v2138);
rt_fail(v2142);
}
let v2143 = rt_index(v2132, v2133);
let v2144 = module_fn_238(v2071, v2125, v2143);
let v2145 = v2144;
let v2146 = module_fn_235(v2071, v2145);
if (rt_eq(v2146, "string")) {
let v2148 = module_fn_236(v2071, v2145);
let v2149 = v2148;
let v2150 = rt_eq(v2149, "");
if (!v2150) {
let v2151 = rt_byteAt(v2149, 0n);
v2150 = (v2151==47n); }
let v2152 = v2150;
if (!v2152) {
let v2153 = rt_byteAt(v2149, 0n);
v2152 = (v2153==92n); }
let v2154 = v2152;
if (!v2154) {
let v2155 = module_fn_267(v2149, ":");
v2154 = (v2155>=0n); }
if (v2154) {
let v2157 = rt_concat("expected relative directory for ", v2138);
rt_fail(v2157);
}
let v2158 = module_fn_93(v2054, v2149);
let v2159 = rt_add(p_depth, 1n);
module_fn_105(p_g, v2158, v2138, v2159);
}
else {
module_fn_103(p_g, v2071, v2145, v2138);
}
let v2161 = rt_add(v2133, 1n);
v2133 = v2161;
}
}
let v2162 = g_key("active", v2080);
rt_put(p_g, v2162, "no");
}
function module_fn_106(p_root, p_command) {
let v2165 = module_fn_107(p_root, p_command, "");
return v2165;
}
function module_fn_107(p_root, p_command, p_mirror) {
let v2168 = rt_dictionary();
let v2169 = v2168;
rt_put(v2169, "mirror", p_mirror);
rt_put(v2169, "length", "0");
module_fn_105(v2169, p_root, "", 0n);
let v2170 = rt_dictionary();
let v2171 = v2170;
rt_pushText(v2171, "{\n  \"format\": 1,\n  \"packages\": {\n");
let v2172 = 0n;
while (true) {
let v2173 = rt_lookup(v2169, "length");
let v2174 = rt_number(v2173);
if (!((v2172<v2174))) break;
let v2176 = rt_digits(v2172);
let v2177 = rt_lookup(v2169, v2176);
let v2178 = v2177;
if ((v2172>0n)) {
rt_pushText(v2171, ",\n");
let v2180 = rt_concat(v2178, ".gran");
let v2181 = module_fn_93(p_root, v2180);
let v2182 = rt_hostKind(v2181);
if (!rt_eq(v2182, "")) {
let v2184 = rt_concat("module conflicts with package ", v2178);
rt_fail(v2184);
}
}
let v2185 = g_key("url", v2178);
let v2186 = rt_hasKey(v2169, v2185);
if (v2186) {
module_fn_104(v2169, p_root, v2178, rt_eq(p_command, "fetch"));
}
let v2188 = g_cat("    \"", v2178, "\": \"");
rt_pushText(v2171, v2188);
let v2189 = g_key("hash", v2178);
let v2190 = rt_lookup(v2169, v2189);
let v2191 = rt_concat(v2190, "\"");
rt_pushText(v2171, v2191);
let v2192 = rt_add(v2172, 1n);
v2172 = v2192;
}
rt_pushText(v2171, "\n  }\n}\n");
let v2193 = rt_finish(v2171);
let v2194 = v2193;
let v2195 = module_fn_93(p_root, "gran.lock");
let v2196 = v2195;
let v2197 = rt_eq(p_command, "lock");
if (!v2197) {
v2197 = rt_eq(p_command, "init"); }
if (v2197) {
let v2199 = rt_hostKind(v2196);
let v2200 = !rt_eq(v2199, "");
if (v2200) {
let v2201 = rt_hostKind(v2196);
v2200 = !rt_eq(v2201, "file"); }
if (v2200) {
rt_fail("invalid gran.lock");
}
let v2203 = rt_hostReplace(v2196, v2194);
module_fn_92(v2203);
}
else {
let v2204 = !rt_eq(p_command, "fetch");
if (v2204) {
let v2205 = rt_hostKind(v2196);
let v2206 = !rt_eq(v2205, "file");
if (!v2206) {
let v2207 = rt_hostReadSmall(v2196);
v2206 = !rt_eq(v2207, v2194); }
v2204 = v2206; }
if (v2204) {
rt_fail("missing or stale gran.lock, inspect dependencies and run gran lock");
}
}
return v2169;
}
function module_fn_108(p_t, p_graph) {
let v2211 = rt_dictionary();
let v2212 = v2211;
let v2213 = 1n;
while (true) {
let v2214 = rt_lookup(p_graph, "length");
let v2215 = rt_number(v2214);
if (!((v2213<v2215))) break;
let v2217 = rt_digits(v2213);
let v2218 = rt_lookup(p_graph, v2217);
let v2219 = v2218;
let v2220 = g_key("dependency", v2219);
let v2221 = g_key("source", v2219);
let v2222 = rt_lookup(p_graph, v2221);
rt_put(p_t, v2220, v2222);
let v2223 = g_key("dependencyFile", v2219);
let v2224 = g_key("file", v2219);
let v2225 = rt_lookup(p_graph, v2224);
rt_put(p_t, v2223, v2225);
let v2226 = g_cat("\nmod ", v2219, ";\n");
rt_pushText(v2212, v2226);
let v2227 = rt_add(v2213, 1n);
v2213 = v2227;
}
let v2228 = rt_finish(v2212);
return v2228;
}
function module_fn_109(p_n) {
let v2231 = module_fn_81(p_n, 4n);
return v2231;
}
function module_fn_110(p_t) {
let v2234 = rt_lookup(p_t, "pc64");
let v2235 = rt_number(v2234);
return v2235;
}
function module_fn_111(p_t, p_name, p_code) {
let v2238 = rt_concat("gran_", p_name);
module_fn_86(p_t, v2238);
module_fn_84(p_t, p_code);
}
function module_fn_112(p_t, p_name, p_count, p_code) {
let v2241 = "";
let v2242 = 0n;
while (true) {
if (!((v2242<p_count))) break;
let v2244 = rt_concat(v2241, "Int:");
v2241 = v2244;
let v2245 = rt_add(v2242, 1n);
v2242 = v2245;
}
if (rt_eq(p_name, "ptr")) {
v2241 = "Str:";
}
g_registerFn(p_t, p_name, "Int", v2241);
let v2247 = rt_concat("g_", p_name);
module_fn_86(p_t, v2247);
module_fn_84(p_t, p_code);
}
function module_fn_113(p_t, p_name, p_op, p_jump) {
module_fn_111(p_t, p_name, p_op);
let v2250 = "g_overflow";
let v2251 = rt_byteAt(p_name, 0n);
let v2252 = (v2251==85n);
if (!v2252) {
let v2253 = rt_byteAt(p_name, 0n);
v2252 = (v2253==66n); }
if (v2252) {
v2250 = "g_unsignedOverflow";
}
module_fn_87(p_t, p_jump, v2250, true);
module_fn_84(p_t, "c3");
}
function module_fn_114(p_t, p_name, p_signed, p_remainder) {
module_fn_111(p_t, p_name, "4885f6");
module_fn_87(p_t, "0f84", "g_zeroDivisor", true);
if (p_signed) {
module_fn_84(p_t, "4883feff750c4889f848f7d8");
module_fn_87(p_t, "0f80", "g_overflow", true);
module_fn_84(p_t, "4889f8489948f7fe");
}
else {
module_fn_84(p_t, "4889f831d248f7f6");
}
if (p_remainder) {
module_fn_84(p_t, "4889d0");
}
module_fn_84(p_t, "c3");
}
function module_fn_115(p_t) {
module_fn_112(p_t, "ptr", 1n, "4889f8c3");
module_fn_112(p_t, "state", 0n, "4c89f8c3");
module_fn_112(p_t, "load", 1n, "488b07c3");
module_fn_112(p_t, "asciiMask", 1n, "f30f6f07660fefc9660f64c1660fd7c0c3");
module_fn_112(p_t, "octet", 1n, "0fb607c3");
module_fn_112(p_t, "store", 2n, "488937c3");
module_fn_112(p_t, "storeByte", 2n, "408837c3");
module_fn_112(p_t, "clear", 2n, "4889f131c0f3aac3");
module_fn_112(p_t, "copy", 3n, "4889d1f3a4c3");
module_fn_112(p_t, "unsignedDiv", 2n, "4889f831d248f7f6c3");
module_fn_112(p_t, "unsignedMod", 2n, "4889f831d248f7f64889d0c3");
module_fn_112(p_t, "xorByte", 2n, "4889f84831f0c3");
module_fn_112(p_t, "hashStep", 2n, "6bc72101f0c3");
let v2262 = "66480f6ec766480f6ece";
let v2263 = "66480f7ec0c3";
module_fn_112(p_t, "flip", 1n, "4889f8480fbaf83fc3");
let v2264 = g_cat("66480f6ec7", "f20f5ac0f30f5ac0", v2263);
module_fn_112(p_t, "narrow", 1n, v2264);
let v2265 = g_cat(v2262, "f20f58c1", v2263);
module_fn_112(p_t, "fpPlus", 2n, v2265);
let v2266 = g_cat(v2262, "f20f5cc1", v2263);
module_fn_112(p_t, "fpMinus", 2n, v2266);
let v2267 = g_cat(v2262, "f20f59c1", v2263);
module_fn_112(p_t, "fpTimes", 2n, v2267);
let v2268 = g_cat(v2262, "f20f5ec1", v2263);
module_fn_112(p_t, "fpDivide", 2n, v2268);
let v2269 = rt_concat(v2262, "660f2ec10f94c00f9bc120c80fb6c0c3");
module_fn_112(p_t, "fpEqual", 2n, v2269);
let v2270 = rt_concat(v2262, "660f2ec10f97c00fb6c0c3");
module_fn_112(p_t, "fpAbove", 2n, v2270);
let v2271 = rt_concat("f2480f2ac7", v2263);
module_fn_111(p_t, "asFloat", v2271);
module_fn_111(p_t, "fneg", "4889f8480fbaf83fc3");
module_fn_112(p_t, "step", 2n, "4889f84889f7ffe0");
module_fn_112(p_t, "applyFn", 2n, "4889f84889f7488b7010ff6008");
module_fn_111(p_t, "apply", "4889f84889f7488b7010ff6008");
module_fn_111(p_t, "not", "4889f883f001c3");
module_fn_111(p_t, "magnitude", "4889f848f7d8480f48c7c3");
module_fn_86(p_t, "trapOverflow");
module_fn_87(p_t, "e8", "g_overflow", true);
module_fn_84(p_t, "0f0b");
module_fn_113(p_t, "add", "4889f84801f0", "0f80");
module_fn_113(p_t, "sub", "4889f84829f0", "0f80");
module_fn_113(p_t, "neg", "4889f848f7d8", "0f80");
module_fn_113(p_t, "mul", "4889f8480fafc6", "0f80");
module_fn_113(p_t, "UInt_add", "4889f84801f0", "0f82");
module_fn_113(p_t, "UInt_sub", "4889f84829f0", "0f82");
module_fn_113(p_t, "UInt_mul", "4889f848f7e6", "0f82");
module_fn_113(p_t, "Byte_add", "4889f84801f0483dff000000", "0f87");
module_fn_113(p_t, "Byte_sub", "4889f84829f0", "0f82");
module_fn_113(p_t, "Byte_mul", "4889f8480fafc6483dff000000", "0f87");
module_fn_114(p_t, "div", true, false);
module_fn_114(p_t, "rem", true, true);
module_fn_114(p_t, "UInt_div", false, false);
module_fn_114(p_t, "UInt_rem", false, true);
module_fn_114(p_t, "Byte_div", false, false);
module_fn_114(p_t, "Byte_rem", false, true);
}
function module_fn_116(p_t, p_name, p_count, p_number) {
let v2274 = rt_hasKey(p_t, "arm");
if (v2274) {
module_fn_61(p_t, p_name, p_count);
return;
}
let v2276 = module_fn_109(p_number);
let v2277 = g_cat("4989cab8", v2276, "0f05c3");
module_fn_112(p_t, p_name, p_count, v2277);
}
function module_fn_117(p_t) {
module_fn_116(p_t, "sysMap", 6n, 9n);
module_fn_116(p_t, "sysAdvise", 3n, 28n);
module_fn_116(p_t, "sysUnmap", 2n, 11n);
module_fn_116(p_t, "sysExit", 1n, 60n);
module_fn_116(p_t, "sysRead", 3n, 0n);
module_fn_116(p_t, "sysWrite", 3n, 1n);
module_fn_116(p_t, "sysOpen", 3n, 2n);
module_fn_116(p_t, "sysClose", 1n, 3n);
module_fn_116(p_t, "sysReadlink", 3n, 89n);
module_fn_116(p_t, "sysUnlink", 1n, 87n);
module_fn_116(p_t, "sysLstat", 2n, 6n);
module_fn_116(p_t, "sysFstat", 2n, 5n);
module_fn_116(p_t, "sysMkdir", 2n, 83n);
module_fn_116(p_t, "sysChdir", 1n, 80n);
module_fn_116(p_t, "sysRename", 2n, 82n);
module_fn_116(p_t, "sysPid", 0n, 39n);
module_fn_116(p_t, "sysEntries", 3n, 217n);
module_fn_116(p_t, "sysSocket", 3n, 41n);
module_fn_116(p_t, "sysBind", 3n, 49n);
module_fn_116(p_t, "sysAccept", 3n, 43n);
module_fn_116(p_t, "sysAccept4", 4n, 288n);
module_fn_116(p_t, "sysTime", 2n, 228n);
module_fn_116(p_t, "sysSleep", 2n, 35n);
module_fn_116(p_t, "sysAlarm", 1n, 37n);
module_fn_116(p_t, "sysRmdir", 1n, 84n);
module_fn_116(p_t, "sysFork", 0n, 57n);
module_fn_116(p_t, "sysExec", 3n, 59n);
module_fn_116(p_t, "sysWait", 4n, 61n);
let v2280 = rt_hasKey(p_t, "remote");
if (v2280) {
module_fn_116(p_t, "sysPipe", 2n, 293n);
module_fn_116(p_t, "sysDup", 2n, 33n);
module_fn_116(p_t, "sysKill", 2n, 62n);
}
}
function module_fn_118(p_t, p_name, p_count) {
let v2284 = rt_lookup(p_t, "imports");
let v2285 = v2284;
let v2286 = g_key("win", v2285);
rt_put(p_t, v2286, p_name);
let v2287 = rt_number(v2285);
let v2288 = rt_add(v2287, 1n);
let v2289 = rt_digits(v2288);
rt_put(p_t, "imports", v2289);
let v2290 = rt_hasKey(p_t, "arm");
if (v2290) {
let v2292 = rt_concat("iat", v2285);
module_fn_62(p_t, p_name, p_count, v2292);
return;
}
let v2293 = "4889442430";
let v2294 = g_cat("4883ec484c894424204c894c242831c0", v2293, "48894424384989c94989d04889f24889f9");
module_fn_112(p_t, p_name, p_count, v2294);
let v2295 = rt_concat("iat", v2285);
module_fn_87(p_t, "ff15", v2295, true);
module_fn_84(p_t, "4883c448c3");
}
function module_fn_119(p_t, p_name) {
let v2298 = rt_lookup(p_t, "imports");
let v2299 = v2298;
let v2300 = g_key("dll", v2299);
rt_put(p_t, v2300, p_name);
let v2301 = rt_lookup(p_t, "libraries");
let v2302 = rt_number(v2301);
let v2303 = rt_add(v2302, 1n);
let v2304 = rt_digits(v2303);
rt_put(p_t, "libraries", v2304);
}
function module_fn_120(p_t) {
rt_put(p_t, "imports", "0");
rt_put(p_t, "libraries", "0");
module_fn_119(p_t, "KERNEL32.dll");
module_fn_118(p_t, "VirtualAlloc", 4n);
module_fn_118(p_t, "ExitProcess", 1n);
module_fn_118(p_t, "ExitThread", 1n);
module_fn_118(p_t, "CreateThread", 6n);
module_fn_118(p_t, "GetExitCodeThread", 2n);
let v2307 = rt_hasKey(p_t, "arm");
if (v2307) {
module_fn_63(p_t, "threadEntry", "g_mapRange");
}
else {
module_fn_112(p_t, "threadEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_87(p_t, "e8", "g_mapRange", true);
module_fn_84(p_t, "415f5e5fc3");
}
module_fn_118(p_t, "GetStdHandle", 1n);
module_fn_118(p_t, "WriteFile", 5n);
module_fn_118(p_t, "ReadFile", 5n);
module_fn_118(p_t, "GetFileSizeEx", 2n);
module_fn_118(p_t, "GetCommandLineW", 0n);
module_fn_118(p_t, "GetModuleFileNameW", 3n);
module_fn_118(p_t, "MultiByteToWideChar", 6n);
module_fn_118(p_t, "WideCharToMultiByte", 6n);
module_fn_118(p_t, "CreateFileW", 6n);
module_fn_118(p_t, "CloseHandle", 1n);
module_fn_118(p_t, "DeleteFileW", 1n);
module_fn_118(p_t, "GetFileAttributesW", 1n);
module_fn_118(p_t, "CreateDirectoryW", 2n);
module_fn_118(p_t, "SetCurrentDirectoryW", 1n);
module_fn_118(p_t, "GetFullPathNameW", 4n);
module_fn_118(p_t, "MoveFileExW", 3n);
module_fn_118(p_t, "GetCurrentProcessId", 0n);
module_fn_118(p_t, "FindFirstFileW", 2n);
module_fn_118(p_t, "FindNextFileW", 2n);
module_fn_118(p_t, "FindClose", 1n);
module_fn_118(p_t, "GetLastError", 0n);
module_fn_118(p_t, "GetTickCount64", 0n);
module_fn_118(p_t, "Sleep", 1n);
module_fn_118(p_t, "GetTempPathW", 2n);
module_fn_118(p_t, "RemoveDirectoryW", 1n);
module_fn_118(p_t, "WaitForSingleObject", 2n);
module_fn_118(p_t, "GetExitCodeProcess", 2n);
module_fn_118(p_t, "TerminateProcess", 2n);
let v2310 = rt_lookup(p_t, "imports");
let v2311 = v2310;
let v2312 = g_key("win", v2311);
rt_put(p_t, v2312, "CreateProcessW");
let v2313 = rt_number(v2311);
let v2314 = rt_add(v2313, 1n);
let v2315 = rt_digits(v2314);
rt_put(p_t, "imports", v2315);
let v2316 = rt_hasKey(p_t, "arm");
if (v2316) {
module_fn_64(p_t, v2311);
}
else {
module_fn_112(p_t, "startProcess", 3n, "4883ec58488974244048895424484889f931d24531c04531c948c744242001000000488954242848895424304889542438");
let v2319 = rt_concat("iat", v2311);
module_fn_87(p_t, "ff15", v2319, true);
module_fn_84(p_t, "4883c458c3");
}
module_fn_118(p_t, "VirtualFree", 3n);
let v2320 = rt_hasKey(p_t, "fetchHost");
if (v2320) {
module_fn_118(p_t, "GetSystemTimeAsFileTime", 1n);
module_fn_118(p_t, "GetEnvironmentVariableW", 3n);
let v2322 = rt_hasKey(p_t, "arm");
if (v2322) {
module_fn_63(p_t, "requestEntry", "g_requestWorker");
}
else {
module_fn_112(p_t, "requestEntry", 0n, "488d0501000000c3575641574889cf4c8b7f28");
module_fn_87(p_t, "e8", "g_requestWorker", true);
module_fn_84(p_t, "415f5e5fc3");
}
module_fn_119(p_t, "CRYPT32.dll");
module_fn_118(p_t, "CertOpenSystemStoreW", 2n);
module_fn_118(p_t, "CertEnumCertificatesInStore", 2n);
module_fn_118(p_t, "CertFreeCertificateContext", 1n);
module_fn_118(p_t, "CertCloseStore", 2n);
}
}
function module_fn_121(p_s) {
let v2327 = rt_dictionary();
let v2328 = v2327;
let v2329 = 0n;
while (true) {
let v2330 = rt_bytes(p_s);
if (!((v2329<v2330))) break;
let v2332 = rt_byteAt(p_s, v2329);
let v2333 = module_fn_80(v2332);
rt_pushText(v2328, v2333);
let v2334 = rt_add(v2329, 1n);
v2329 = v2334;
}
let v2335 = rt_finish(v2328);
return v2335;
}
function module_fn_122(p_s, p_n) {
let v2338 = rt_bytes(p_s);
let v2339 = rt_mul(p_n, 2n);
if ((v2338>v2339)) {
rt_fail("invalid freestanding image layout");
}
let v2341 = rt_bytes(p_s);
let v2342 = rt_div(v2341, 2n);
let v2343 = rt_sub(p_n, v2342);
let v2344 = module_fn_81(0n, v2343);
let v2345 = rt_concat(p_s, v2344);
return v2345;
}
function module_fn_123(p_n) {
let v2348 = rt_add(p_n, 4095n);
let v2349 = rt_div(v2348, 4096n);
let v2350 = rt_mul(v2349, 4096n);
return v2350;
}
function module_fn_124(p_n) {
let v2353 = rt_add(p_n, 511n);
let v2354 = rt_div(v2353, 512n);
let v2355 = rt_mul(v2354, 512n);
return v2355;
}
function module_fn_125(p_name, p_size, p_rva, p_file, p_flags) {
let v2358 = module_fn_121(p_name);
let v2359 = module_fn_122(v2358, 8n);
let v2360 = module_fn_109(p_size);
let v2361 = module_fn_109(p_rva);
let v2362 = g_cat(v2359, v2360, v2361);
let v2363 = v2362;
let v2364 = module_fn_124(p_size);
let v2365 = module_fn_109(v2364);
let v2366 = module_fn_109(p_file);
let v2367 = g_cat(v2363, v2365, v2366);
let v2368 = module_fn_122(v2367, 36n);
let v2369 = rt_concat(v2368, p_flags);
return v2369;
}
function module_fn_126(p_t, p_out) {
let v2372 = module_fn_110(p_t);
let v2373 = v2372;
let v2374 = module_fn_123(v2373);
let v2375 = rt_add(4096n, v2374);
let v2376 = v2375;
let v2377 = rt_lookup(p_t, "imports");
let v2378 = rt_number(v2377);
let v2379 = v2378;
let v2380 = rt_lookup(p_t, "libraries");
let v2381 = rt_number(v2380);
let v2382 = v2381;
let v2383 = rt_add(v2382, 1n);
let v2384 = rt_mul(v2383, 20n);
let v2385 = rt_add(v2384, 7n);
let v2386 = rt_div(v2385, 8n);
let v2387 = rt_mul(v2386, 8n);
let v2388 = v2387;
let v2389 = rt_add(v2376, v2388);
let v2390 = v2389;
let v2391 = rt_add(v2379, v2382);
let v2392 = rt_mul(v2391, 8n);
let v2393 = rt_add(v2390, v2392);
let v2394 = v2393;
let v2395 = rt_dictionary();
let v2396 = v2395;
let v2397 = rt_add(v2379, v2382);
let v2398 = rt_mul(v2397, 8n);
let v2399 = rt_add(v2394, v2398);
let v2400 = v2399;
let v2401 = rt_dictionary();
let v2402 = v2401;
let v2403 = rt_dictionary();
let v2404 = v2403;
let v2405 = 0n;
let v2406 = 0n;
while (true) {
if (!((v2405<v2379))) break;
let v2408 = rt_digits(v2405);
let v2409 = v2408;
let v2410 = g_key("dll", v2409);
let v2411 = rt_lookup(p_t, v2410);
let v2412 = v2411;
if (!rt_eq(v2412, "")) {
if ((v2405>0n)) {
let v2415 = module_fn_81(0n, 8n);
rt_pushText(v2402, v2415);
let v2416 = rt_add(v2406, 8n);
v2406 = v2416;
}
let v2417 = rt_add(v2390, v2406);
let v2418 = module_fn_109(v2417);
let v2419 = module_fn_122(v2418, 12n);
let v2420 = module_fn_109(v2400);
let v2421 = rt_add(v2394, v2406);
let v2422 = module_fn_109(v2421);
let v2423 = g_cat(v2419, v2420, v2422);
rt_pushText(v2404, v2423);
let v2424 = rt_bytes(v2412);
let v2425 = rt_add(v2424, 2n);
let v2426 = rt_div(v2425, 2n);
let v2427 = rt_mul(v2426, 2n);
let v2428 = v2427;
let v2429 = module_fn_121(v2412);
let v2430 = module_fn_122(v2429, v2428);
rt_pushText(v2396, v2430);
let v2431 = rt_add(v2400, v2428);
v2400 = v2431;
}
let v2432 = rt_concat("iat", v2409);
let v2433 = rt_add(v2394, v2406);
let v2434 = rt_sub(v2433, 4096n);
let v2435 = rt_digits(v2434);
module_fn_85(p_t, v2432, v2435);
let v2436 = module_fn_81(v2400, 8n);
rt_pushText(v2402, v2436);
let v2437 = g_key("win", v2409);
let v2438 = rt_lookup(p_t, v2437);
let v2439 = v2438;
let v2440 = rt_bytes(v2439);
let v2441 = rt_add(v2440, 4n);
let v2442 = rt_div(v2441, 2n);
let v2443 = rt_mul(v2442, 2n);
let v2444 = v2443;
let v2445 = module_fn_121(v2439);
let v2446 = rt_concat("0000", v2445);
let v2447 = module_fn_122(v2446, v2444);
rt_pushText(v2396, v2447);
let v2448 = rt_add(v2400, v2444);
v2400 = v2448;
let v2449 = rt_add(v2406, 8n);
v2406 = v2449;
let v2450 = rt_add(v2405, 1n);
v2405 = v2450;
}
let v2451 = module_fn_81(0n, 8n);
rt_pushText(v2402, v2451);
let v2452 = rt_sub(v2400, v2376);
let v2453 = rt_add(v2452, 3n);
let v2454 = rt_div(v2453, 4n);
let v2455 = rt_mul(v2454, 4n);
let v2456 = v2455;
let v2457 = rt_add(v2456, 12n);
let v2458 = v2457;
let v2459 = rt_finish(v2404);
let v2460 = module_fn_122(v2459, v2388);
let v2461 = v2460;
let v2462 = rt_finish(v2402);
let v2463 = v2462;
let v2464 = rt_finish(v2396);
let v2465 = rt_concat(v2463, v2464);
let v2466 = g_cat(v2461, v2463, v2465);
let v2467 = module_fn_122(v2466, v2456);
let v2468 = v2467;
let v2469 = rt_concat(v2468, "001000000c00000000000000");
let v2470 = module_fn_124(v2458);
let v2471 = module_fn_122(v2469, v2470);
let v2472 = v2471;
let v2473 = rt_dictionary();
let v2474 = v2473;
let v2475 = module_fn_122("4d5a", 60n);
let v2476 = module_fn_109(128n);
let v2477 = module_fn_122(v2476, 68n);
let v2478 = rt_concat(v2475, v2477);
rt_pushText(v2474, v2478);
let v2479 = rt_hasKey(p_t, "arm");
if (v2479) {
rt_pushText(v2474, "5045000064aa0200000000000000000000000000f0002200");
}
else {
rt_pushText(v2474, "5045000064860200000000000000000000000000f0002200");
}
let v2482 = module_fn_124(v2373);
let v2483 = module_fn_109(v2482);
let v2484 = module_fn_124(v2458);
let v2485 = module_fn_109(v2484);
let v2486 = g_cat("0b020100", v2483, v2485);
rt_pushText(v2474, v2486);
rt_pushText(v2474, "00000000001000000010000000000040010000000010000000020000");
rt_pushText(v2474, "06000000000000000600000000000000");
let v2487 = module_fn_123(v2458);
let v2488 = rt_add(v2376, v2487);
let v2489 = module_fn_109(v2488);
rt_pushText(v2474, v2489);
rt_pushText(v2474, "000200000000000003006001");
rt_pushText(v2474, "0000000100000000000001000000000000001000000000000010000000000000");
rt_pushText(v2474, "00000000100000000000000000000000");
let v2490 = module_fn_109(v2376);
let v2491 = rt_add(v2382, 1n);
let v2492 = rt_mul(v2491, 20n);
let v2493 = module_fn_109(v2492);
let v2494 = rt_concat(v2490, v2493);
rt_pushText(v2474, v2494);
let v2495 = module_fn_81(0n, 24n);
rt_pushText(v2474, v2495);
let v2496 = rt_add(v2376, v2456);
let v2497 = module_fn_109(v2496);
let v2498 = module_fn_109(12n);
let v2499 = rt_concat(v2497, v2498);
rt_pushText(v2474, v2499);
let v2500 = module_fn_81(0n, 48n);
rt_pushText(v2474, v2500);
let v2501 = module_fn_109(v2394);
let v2502 = rt_add(v2379, v2382);
let v2503 = rt_mul(v2502, 8n);
let v2504 = module_fn_109(v2503);
let v2505 = rt_concat(v2501, v2504);
rt_pushText(v2474, v2505);
let v2506 = module_fn_81(0n, 24n);
rt_pushText(v2474, v2506);
let v2507 = module_fn_125(".text", v2373, 4096n, 512n, "20000060");
rt_pushText(v2474, v2507);
let v2508 = module_fn_124(v2373);
let v2509 = rt_add(512n, v2508);
let v2510 = module_fn_125(".idata", v2458, v2376, v2509, "400000c0");
rt_pushText(v2474, v2510);
let v2511 = rt_finish(v2474);
let v2512 = v2511;
let v2513 = rt_bytes(v2512);
if ((v2513!=944n)) {
rt_fail("incorrect PE header size");
}
let v2515 = module_fn_122(v2512, 512n);
rt_pushText(p_out, v2515);
let v2516 = module_fn_124(v2373);
let v2517 = rt_sub(v2516, v2373);
let v2518 = module_fn_81(0n, v2517);
let v2519 = rt_concat(v2518, v2472);
return v2519;
}
function module_fn_127(p_t, p_out) {
let v2522 = module_fn_110(p_t);
let v2523 = rt_add(v2522, 176n);
let v2524 = module_fn_81(v2523, 8n);
let v2525 = v2524;
let v2526 = rt_hasKey(p_t, "arm");
if (v2526) {
rt_pushText(p_out, "7f454c460201010000000000000000000300b70001000000");
}
else {
rt_pushText(p_out, "7f454c4602010100000000000000000003003e0001000000");
}
rt_pushText(p_out, "b0000000000000004000000000000000000000000000000000000000");
rt_pushText(p_out, "4000380002000000000000000100000005000000");
let v2529 = module_fn_81(0n, 24n);
rt_pushText(p_out, v2529);
let v2530 = rt_concat(v2525, v2525);
rt_pushText(p_out, v2530);
rt_pushText(p_out, "001000000000000051e5746406000000");
let v2531 = module_fn_81(0n, 40n);
rt_pushText(p_out, v2531);
rt_pushText(p_out, "1000000000000000");
}
function module_fn_128(p_t, p_name, p_args) {
let v2534 = rt_hasKey(p_t, "imports");
if (v2534) {
module_fn_118(p_t, p_name, p_args);
return;
}
let v2536 = rt_lookup(p_t, "symbols");
let v2537 = v2536;
let v2538 = g_key("api", v2537);
rt_put(p_t, v2538, p_name);
let v2539 = rt_number(v2537);
let v2540 = rt_add(v2539, 1n);
let v2541 = rt_digits(v2540);
rt_put(p_t, "symbols", v2541);
let v2542 = rt_hasKey(p_t, "arm");
if (v2542) {
let v2544 = rt_concat("got", v2537);
module_fn_62(p_t, p_name, p_args, v2544);
return;
}
module_fn_112(p_t, p_name, p_args, "31c0");
let v2545 = rt_concat("got", v2537);
module_fn_87(p_t, "ff25", v2545, true);
}
function module_fn_129(p_t, p_win64) {
if (p_win64) {
module_fn_119(p_t, "winsqlite3.dll");
}
else {
rt_put(p_t, "library", "libsqlite3.so.0");
rt_put(p_t, "symbols", "0");
}
module_fn_128(p_t, "sqlite3_open", 2n);
module_fn_128(p_t, "sqlite3_close", 1n);
module_fn_128(p_t, "sqlite3_busy_timeout", 2n);
module_fn_128(p_t, "sqlite3_errmsg", 1n);
module_fn_128(p_t, "sqlite3_prepare_v2", 5n);
module_fn_128(p_t, "sqlite3_bind_parameter_count", 1n);
module_fn_128(p_t, "sqlite3_bind_parameter_name", 2n);
module_fn_128(p_t, "sqlite3_bind_null", 2n);
module_fn_128(p_t, "sqlite3_bind_text", 5n);
module_fn_128(p_t, "sqlite3_bind_int64", 3n);
module_fn_128(p_t, "sqlite3_step", 1n);
module_fn_128(p_t, "sqlite3_column_count", 1n);
module_fn_128(p_t, "sqlite3_column_name", 2n);
module_fn_128(p_t, "sqlite3_column_type", 2n);
module_fn_128(p_t, "sqlite3_column_bytes", 2n);
module_fn_128(p_t, "sqlite3_column_text", 2n);
module_fn_128(p_t, "sqlite3_finalize", 1n);
module_fn_128(p_t, "sqlite3_total_changes", 1n);
}
function module_fn_130(p_n) {
let v2552 = module_fn_81(p_n, 8n);
return v2552;
}
function module_fn_131(p_kind, p_flags, p_start, p_size, p_align) {
let v2555 = module_fn_130(p_start);
let v2556 = v2555;
let v2557 = module_fn_130(p_size);
let v2558 = v2557;
let v2559 = module_fn_109(p_kind);
let v2560 = module_fn_109(p_flags);
let v2561 = g_cat(v2556, v2556, v2556);
let v2562 = g_cat(v2559, v2560, v2561);
let v2563 = module_fn_130(p_align);
let v2564 = g_cat(v2558, v2558, v2563);
let v2565 = rt_concat(v2562, v2564);
return v2565;
}
function module_fn_132(p_k, p_v) {
let v2568 = module_fn_130(p_k);
let v2569 = module_fn_130(p_v);
let v2570 = rt_concat(v2568, v2569);
return v2570;
}
function module_fn_133(p_t, p_out) {
let v2573 = rt_lookup(p_t, "symbols");
let v2574 = rt_number(v2573);
let v2575 = v2574;
let v2576 = module_fn_110(p_t);
let v2577 = rt_add(512n, v2576);
let v2578 = v2577;
let v2579 = module_fn_123(v2578);
let v2580 = v2579;
let v2581 = 6n;
let v2582 = rt_hasKey(p_t, "arm");
if (v2582) {
let v2584 = rt_add(v2578, 65535n);
let v2585 = rt_div(v2584, 65536n);
let v2586 = rt_mul(v2585, 65536n);
v2580 = v2586;
v2581 = 1025n;
}
let v2587 = rt_mul(12n, 16n);
let v2588 = v2587;
let v2589 = rt_add(v2580, v2588);
let v2590 = v2589;
let v2591 = rt_mul(v2575, 8n);
let v2592 = rt_add(v2590, v2591);
let v2593 = v2592;
let v2594 = rt_mul(v2575, 24n);
let v2595 = rt_add(v2593, v2594);
let v2596 = v2595;
let v2597 = rt_add(v2575, 1n);
let v2598 = rt_mul(v2597, 24n);
let v2599 = rt_add(v2596, v2598);
let v2600 = v2599;
let v2601 = rt_add(v2575, 4n);
let v2602 = rt_mul(v2601, 4n);
let v2603 = rt_add(v2600, v2602);
let v2604 = v2603;
let v2605 = rt_dictionary();
let v2606 = v2605;
let v2607 = rt_dictionary();
let v2608 = v2607;
let v2609 = rt_dictionary();
let v2610 = v2609;
let v2611 = rt_dictionary();
let v2612 = v2611;
let v2613 = module_fn_109(1n);
let v2614 = rt_add(v2575, 1n);
let v2615 = module_fn_109(v2614);
let v2616 = module_fn_109(1n);
let v2617 = g_cat(v2613, v2615, v2616);
rt_pushText(v2612, v2617);
let v2618 = module_fn_109(0n);
rt_pushText(v2612, v2618);
let v2619 = module_fn_81(0n, 24n);
rt_pushText(v2608, v2619);
let v2620 = rt_lookup(p_t, "library");
let v2621 = v2620;
let v2622 = module_fn_121(v2621);
let v2623 = g_cat("00", v2622, "00");
rt_pushText(v2606, v2623);
let v2624 = rt_bytes(v2621);
let v2625 = rt_add(v2624, 2n);
let v2626 = v2625;
let v2627 = 0n;
while (true) {
if (!((v2627<v2575))) break;
let v2629 = rt_digits(v2627);
let v2630 = v2629;
let v2631 = g_key("api", v2630);
let v2632 = rt_lookup(p_t, v2631);
let v2633 = v2632;
let v2634 = rt_mul(v2627, 8n);
let v2635 = rt_add(v2590, v2634);
let v2636 = v2635;
let v2637 = rt_concat("got", v2630);
let v2638 = rt_sub(v2636, 512n);
let v2639 = rt_digits(v2638);
module_fn_85(p_t, v2637, v2639);
let v2640 = module_fn_130(v2636);
let v2641 = module_fn_109(v2581);
let v2642 = rt_add(v2627, 1n);
let v2643 = module_fn_109(v2642);
let v2644 = rt_concat(v2641, v2643);
let v2645 = module_fn_130(0n);
let v2646 = g_cat(v2640, v2644, v2645);
rt_pushText(v2610, v2646);
let v2647 = module_fn_109(v2626);
let v2648 = module_fn_81(0n, 16n);
let v2649 = g_cat(v2647, "12000000", v2648);
rt_pushText(v2608, v2649);
let v2650 = module_fn_121(v2633);
let v2651 = rt_concat(v2650, "00");
rt_pushText(v2606, v2651);
let v2652 = rt_bytes(v2633);
let v2653 = rt_add(v2652, 1n);
let v2654 = rt_add(v2626, v2653);
v2626 = v2654;
let v2655 = rt_add(v2627, 1n);
if ((v2655<v2575)) {
let v2657 = rt_add(v2627, 2n);
let v2658 = module_fn_109(v2657);
rt_pushText(v2612, v2658);
}
else {
let v2660 = module_fn_109(0n);
rt_pushText(v2612, v2660);
}
let v2661 = rt_add(v2627, 1n);
v2627 = v2661;
}
let v2662 = rt_add(v2604, v2626);
let v2663 = rt_sub(v2662, v2580);
let v2664 = v2663;
let v2665 = rt_dictionary();
let v2666 = v2665;
let v2667 = rt_hasKey(p_t, "arm");
if (v2667) {
rt_pushText(v2666, "7f454c460201010000000000000000000300b70001000000");
}
else {
rt_pushText(v2666, "7f454c4602010100000000000000000003003e0001000000");
}
let v2670 = module_fn_132(512n, 64n);
let v2671 = module_fn_81(0n, 12n);
let v2672 = rt_concat(v2670, v2671);
rt_pushText(v2666, v2672);
rt_pushText(v2666, "400038000700000000000000");
let v2673 = module_fn_131(6n, 4n, 64n, 392n, 8n);
rt_pushText(v2666, v2673);
let v2674 = module_fn_131(3n, 4n, 456n, 56n, 1n);
rt_pushText(v2666, v2674);
let v2675 = module_fn_131(1n, 5n, 0n, v2578, 4096n);
rt_pushText(v2666, v2675);
let v2676 = module_fn_131(1n, 6n, v2580, v2664, 4096n);
rt_pushText(v2666, v2676);
let v2677 = module_fn_131(2n, 6n, v2580, v2588, 8n);
rt_pushText(v2666, v2677);
let v2678 = module_fn_131(1685382481n, 6n, 0n, 0n, 16n);
rt_pushText(v2666, v2678);
let v2679 = module_fn_131(1685382482n, 4n, v2580, v2664, 1n);
rt_pushText(v2666, v2679);
let v2680 = "/lib64/ld-linux-x86-64.so.2";
let v2681 = rt_hasKey(p_t, "clientHelper");
let v2682 = (!v2681);
if (v2682) {
let v2683 = rt_machineTarget();
v2682 = rt_eq(v2683, "--linux-x64"); }
let v2684 = v2682;
if (v2684) {
let v2685 = rt_hostKind("/lib/ld-musl-x86_64.so.1");
v2684 = !rt_eq(v2685, ""); }
let v2686 = v2684;
if (v2686) {
let v2687 = rt_hostKind("/lib64/ld-linux-x86-64.so.2");
v2686 = rt_eq(v2687, ""); }
if (v2686) {
v2680 = "/lib/ld-musl-x86_64.so.1";
}
let v2689 = rt_hasKey(p_t, "arm");
if (v2689) {
v2680 = "/lib/ld-linux-aarch64.so.1";
}
let v2691 = module_fn_121(v2680);
let v2692 = module_fn_122(v2691, 56n);
rt_pushText(v2666, v2692);
let v2693 = rt_finish(v2666);
let v2694 = rt_bytes(v2693);
if ((v2694!=1024n)) {
rt_fail("incorrect ELF header size");
}
let v2696 = rt_finish(v2666);
rt_pushText(p_out, v2696);
let v2697 = rt_dictionary();
let v2698 = v2697;
let v2699 = rt_sub(v2580, v2578);
let v2700 = v2699;
while (true) {
if (!((v2700>=64n))) break;
let v2702 = module_fn_81(0n, 64n);
rt_pushText(v2698, v2702);
let v2703 = rt_sub(v2700, 64n);
v2700 = v2703;
}
let v2704 = module_fn_81(0n, v2700);
rt_pushText(v2698, v2704);
let v2705 = module_fn_132(1n, 1n);
rt_pushText(v2698, v2705);
let v2706 = module_fn_132(4n, v2600);
let v2707 = module_fn_132(5n, v2604);
let v2708 = rt_concat(v2706, v2707);
rt_pushText(v2698, v2708);
let v2709 = module_fn_132(6n, v2596);
let v2710 = module_fn_132(10n, v2626);
let v2711 = module_fn_132(11n, 24n);
let v2712 = g_cat(v2709, v2710, v2711);
rt_pushText(v2698, v2712);
let v2713 = module_fn_132(7n, v2593);
let v2714 = rt_mul(v2575, 24n);
let v2715 = module_fn_132(8n, v2714);
let v2716 = module_fn_132(9n, 24n);
let v2717 = g_cat(v2713, v2715, v2716);
rt_pushText(v2698, v2717);
let v2718 = module_fn_132(24n, 0n);
let v2719 = module_fn_132(1879048187n, 1n);
let v2720 = module_fn_132(0n, 0n);
let v2721 = g_cat(v2718, v2719, v2720);
rt_pushText(v2698, v2721);
let v2722 = rt_mul(v2575, 8n);
let v2723 = module_fn_81(0n, v2722);
rt_pushText(v2698, v2723);
let v2724 = rt_finish(v2610);
rt_pushText(v2698, v2724);
let v2725 = rt_finish(v2608);
rt_pushText(v2698, v2725);
let v2726 = rt_finish(v2612);
rt_pushText(v2698, v2726);
let v2727 = rt_finish(v2606);
rt_pushText(v2698, v2727);
let v2728 = rt_finish(v2698);
return v2728;
}
function module_fn_134(p_t, p_win64) {
if (p_win64) {
module_fn_119(p_t, "WS2_32.dll");
module_fn_118(p_t, "WSAStartup", 2n);
let v2732 = rt_hasKey(p_t, "fetchHost");
if (v2732) {
module_fn_118(p_t, "getaddrinfo", 4n);
module_fn_118(p_t, "freeaddrinfo", 1n);
}
module_fn_118(p_t, "socket", 3n);
module_fn_118(p_t, "setsockopt", 5n);
module_fn_118(p_t, "bind", 3n);
module_fn_118(p_t, "listen", 2n);
module_fn_118(p_t, "accept", 3n);
module_fn_118(p_t, "connect", 3n);
module_fn_118(p_t, "getsockname", 3n);
module_fn_118(p_t, "closesocket", 1n);
module_fn_118(p_t, "recv", 4n);
module_fn_118(p_t, "send", 4n);
module_fn_118(p_t, "WSAPoll", 3n);
module_fn_118(p_t, "ioctlsocket", 3n);
module_fn_118(p_t, "getsockopt", 5n);
module_fn_118(p_t, "WSAGetLastError", 0n);
}
else {
module_fn_116(p_t, "sysListen", 2n, 50n);
module_fn_116(p_t, "sysConnect", 3n, 42n);
module_fn_116(p_t, "sysName", 3n, 51n);
module_fn_116(p_t, "sysSend", 6n, 44n);
module_fn_116(p_t, "sysPoll", 3n, 7n);
module_fn_116(p_t, "sysFlags", 3n, 72n);
module_fn_116(p_t, "sysOption", 5n, 55n);
}
}
function module_fn_135(p_t, p_out, p_paths) {
let v2737 = module_fn_273(p_paths, " ");
let v2738 = v2737;
let v2739 = 0n;
while (true) {
let v2740 = module_fn_270(v2738);
if (!((v2739<v2740))) break;
let v2742 = module_fn_272(v2738, v2739);
let v2743 = v2742;
let v2744 = g_kit(p_t, v2743);
let v2745 = v2744;
let v2746 = rt_dictionary();
let v2747 = v2746;
let v2748 = 0n;
while (true) {
let v2749 = rt_bytes(v2745);
if (!((v2748<v2749))) break;
let v2751 = rt_byteAt(v2745, v2748);
let v2752 = rt_digits(v2751);
let v2753 = g_key("hex", v2752);
let v2754 = rt_lookup(p_t, v2753);
rt_pushText(v2747, v2754);
let v2755 = rt_add(v2748, 1n);
v2748 = v2755;
}
let v2756 = module_fn_110(p_t);
let v2757 = rt_digits(v2756);
let v2758 = rt_concat("asset", v2757);
let v2759 = v2758;
module_fn_112(p_t, v2759, 0n, "");
let v2760 = rt_hasKey(p_t, "arm");
if (v2760) {
module_fn_57(p_t, v2759, 9n);
module_fn_84(p_t, "c0035fd6");
}
else {
module_fn_87(p_t, "488d05", v2759, true);
module_fn_84(p_t, "c3");
}
module_fn_86(p_t, v2759);
let v2763 = rt_finish(v2747);
let v2764 = rt_concat(v2763, "00");
module_fn_84(p_t, v2764);
let v2765 = rt_hasKey(p_t, "arm");
if (v2765) {
let v2767 = module_fn_110(p_t);
let v2768 = rt_rem(v2767, 4n);
let v2769 = rt_sub(4n, v2768);
let v2770 = rt_rem(v2769, 4n);
let v2771 = module_fn_81(0n, v2770);
module_fn_84(p_t, v2771);
}
let v2772 = g_cat("if rt_eq(file,ptr(\"", v2743, "\")) { return ");
rt_pushText(p_out, v2772);
let v2773 = rt_concat(v2759, "(); }\n");
rt_pushText(p_out, v2773);
let v2774 = rt_add(v2739, 1n);
v2739 = v2774;
}
}
function module_fn_136(p_t, p_app) {
let v2777 = rt_dictionary();
let v2778 = v2777;
rt_pushText(v2778, "fn bundled(file: Int) -> Int {\n");
let v2779 = rt_hasKey(p_app, "kitResource");
if (v2779) {
let v2781 = "full";
let v2782 = rt_hasKey(p_app, "standalone");
if (v2782) {
v2781 = "standalone";
}
let v2784 = rt_hasKey(p_t, "arm");
if (v2784) {
let v2786 = module_fn_110(p_t);
let v2787 = rt_rem(v2786, 4n);
let v2788 = rt_sub(4n, v2787);
let v2789 = rt_rem(v2788, 4n);
let v2790 = module_fn_81(0n, v2789);
module_fn_84(p_t, v2790);
}
let v2791 = g_cat("if rt_eq(file,ptr(\"gran/profile\")) { return ptr(\"", v2781, "\"); }\n");
rt_pushText(v2778, v2791);
let v2792 = 0n;
while (true) {
if (!((v2792<256n))) break;
let v2794 = rt_digits(v2792);
let v2795 = g_key("hex", v2794);
let v2796 = module_fn_80(v2792);
rt_put(p_t, v2795, v2796);
let v2797 = rt_add(v2792, 1n);
v2792 = v2797;
}
module_fn_135(p_t, v2778, "selfhost/bare/linux_async.gran selfhost/bare/windows_async.gran selfhost/bare/offline.gran");
module_fn_135(p_t, v2778, "selfhost/bare/hashes.gran selfhost/bare/aes.gran selfhost/bare/limbs.gran selfhost/bare/curves.gran selfhost/bare/rsa.gran selfhost/bare/x509.gran selfhost/bare/tls_client.gran selfhost/bare/tls_sign.gran");
module_fn_135(p_t, v2778, "selfhost/bare/tls.gran selfhost/bare/tls_server.gran selfhost/bare/plain.gran selfhost/std/https.gran");
module_fn_135(p_t, v2778, "selfhost/bare/linux_fetch.gran selfhost/bare/linux_transport.gran selfhost/bare/wire_http.gran");
module_fn_135(p_t, v2778, "selfhost/bare/database.gran selfhost/bare/connections.gran selfhost/bare/channels.gran selfhost/bare/redis.gran");
module_fn_135(p_t, v2778, "selfhost/macho.gran selfhost/bare/darwin.gran selfhost/arm.gran selfhost/compiler.gran selfhost/project.gran selfhost/elf.gran selfhost/machine.gran");
module_fn_135(p_t, v2778, "selfhost/image.gran selfhost/freestanding.gran selfhost/bare/core.gran selfhost/bare/http.gran");
module_fn_135(p_t, v2778, "selfhost/bare/linux.gran selfhost/bare/linux_socket.gran selfhost/bare/numeric.gran selfhost/bare/streams.gran");
module_fn_135(p_t, v2778, "selfhost/bare/tasks.gran selfhost/bare/windows.gran selfhost/bare/windows_fetch.gran selfhost/bare/windows_socket.gran");
module_fn_135(p_t, v2778, "selfhost/std/sql.gran selfhost/std/kv.gran selfhost/std/algorithms.gran selfhost/std/async_io.gran selfhost/std/async_redis.gran selfhost/std/channel.gran selfhost/std/console.gran");
module_fn_135(p_t, v2778, "selfhost/std/csv.gran selfhost/std/desktop.gran selfhost/std/files.gran selfhost/std/graphs.gran");
module_fn_135(p_t, v2778, "selfhost/std/http.gran selfhost/std/http_stream.gran selfhost/std/json.gran selfhost/std/lists.gran");
module_fn_135(p_t, v2778, "selfhost/std/network.gran selfhost/std/numbers.gran selfhost/std/parallel.gran selfhost/std/redis.gran");
module_fn_135(p_t, v2778, "selfhost/std/server.gran selfhost/std/sqlite.gran selfhost/std/streams.gran selfhost/std/strings.gran");
module_fn_135(p_t, v2778, "selfhost/std/structures.gran selfhost/std/ws.gran granlang/core.js granlang/browser.js");
module_fn_135(p_t, v2778, "selfhost/values.js selfhost/wire.js");
}
rt_pushText(v2778, "return 0;\n}\n");
let v2798 = rt_finish(v2778);
return v2798;
}
function module_fn_137(p_t) {
module_fn_112(p_t, "wordAnd", 2n, "4889f84821f0c3");
module_fn_112(p_t, "wordOr", 2n, "4889f84809f0c3");
module_fn_112(p_t, "wordAdd", 2n, "488d0437c3");
module_fn_112(p_t, "wordSub", 2n, "4889f84829f0c3");
module_fn_112(p_t, "wordMul", 2n, "4889f8480fafc6c3");
module_fn_112(p_t, "shiftR", 2n, "4889f84889f148d3e8c3");
module_fn_112(p_t, "shiftL", 2n, "4889f84889f148d3e0c3");
module_fn_112(p_t, "ror32", 2n, "89f889f1d3c8c3");
module_fn_112(p_t, "ror64", 2n, "4889f889f148d3c8c3");
module_fn_112(p_t, "swap64", 1n, "4889f8480fc8c3");
module_fn_112(p_t, "swap32", 1n, "89f80fc8c3");
module_fn_112(p_t, "get32", 1n, "8b07c3");
module_fn_112(p_t, "put32", 2n, "8937c3");
}
function module_fn_138(p_t) {
let v2803 = rt_hasKey(p_t, "arm");
if (v2803) {
module_fn_65(p_t);
return;
}
module_fn_112(p_t, "macWord", 4n, "4889f048f7e24801c84883d2004803074883d2004889074889d0c3");
module_fn_112(p_t, "adcWord", 4n, "480fbae1004811d64889370f92c00fb6c0c3");
module_fn_112(p_t, "sbbWord", 4n, "480fbae1004819d64889370f92c00fb6c0c3");
module_fn_112(p_t, "cpuFlags", 0n, "53b8010000000fa289c85bc3");
module_fn_112(p_t, "aesAssist", 1n, "f30f6f07660f3adfc000660f70c0ff660f7ec0c3");
module_fn_112(p_t, "aesRound", 2n, "f30f6f07f30f6f0e660f38dcc1f30f7f07c3");
module_fn_112(p_t, "aesLast", 2n, "f30f6f07f30f6f0e660f38ddc1f30f7f07c3");
module_fn_112(p_t, "carryless", 3n, "66480f6ec666480f6eca660f3a44c100f30f7f07c3");
}
function module_fn_139(p_t, p_start, p_client) {
module_fn_138(p_t);
let v2807 = rt_hasKey(p_t, "imports");
if (v2807) {
module_fn_119(p_t, "bcrypt.dll");
module_fn_118(p_t, "BCryptGenRandom", 4n);
}
else {
module_fn_116(p_t, "sysRandom", 3n, 318n);
}
let v2810 = "tls aes limbs curves rsa";
let v2811 = p_client;
if (v2811) {
let v2812 = rt_hasKey(p_t, "imports");
v2811 = v2812; }
if (v2811) {
let v2814 = rt_concat(v2810, " x509 tls_client");
v2810 = v2814;
let v2815 = rt_hasKey(p_t, "withListener");
if (v2815) {
let v2817 = rt_concat(v2810, " tls_sign");
v2810 = v2817;
}
}
else {
if (p_client) {
rt_put(p_t, "clientHelper", "yes");
rt_put(p_t, "library", "libc.so.6");
rt_put(p_t, "symbols", "0");
module_fn_116(p_t, "sysConnect", 3n, 42n);
module_fn_116(p_t, "sysPoll", 3n, 7n);
module_fn_116(p_t, "sysFlags", 3n, 72n);
module_fn_116(p_t, "sysOption", 5n, 55n);
module_fn_128(p_t, "getaddrinfo", 4n);
module_fn_128(p_t, "freeaddrinfo", 1n);
let v2819 = rt_concat(v2810, " x509 tls_client");
v2810 = v2819;
}
else {
let v2821 = rt_concat(v2810, " tls_sign");
v2810 = v2821;
}
}
let v2822 = "fn tlsRandom() -> Int { let p=text(32); if sysRandom(p,32,0)!=32 { return 0; } return p; }";
let v2823 = rt_hasKey(p_t, "imports");
if (v2823) {
v2822 = "fn tlsRandom() -> Int { let p=text(32); if BCryptGenRandom(0,p,32,2)!=0 { return 0; } return p; }";
}
g_lex(p_t, "entropy", v2822);
let v2825 = g_scan(p_t, "entropy", "", p_start, false);
let v2826 = v2825;
let v2827 = module_fn_273(v2810, " ");
let v2828 = v2827;
let v2829 = 0n;
while (true) {
let v2830 = module_fn_270(v2828);
if (!((v2829<v2830))) break;
let v2832 = module_fn_272(v2828, v2829);
let v2833 = g_cat("selfhost/bare/", v2832, ".gran");
let v2834 = v2833;
let v2835 = g_kit(p_t, v2834);
g_lex(p_t, v2834, v2835);
let v2836 = g_scan(p_t, v2834, "", v2826, false);
v2826 = v2836;
let v2837 = rt_add(v2829, 1n);
v2829 = v2837;
}
return v2826;
}
function module_fn_140(p_t) {
let v2840 = rt_dictionary();
let v2841 = v2840;
let v2842 = rt_lookup(p_t, "sourceRoot");
rt_put(v2841, "sourceRoot", v2842);
rt_put(v2841, "freestanding", "yes");
rt_put(v2841, "transport", "yes");
let v2843 = rt_hasKey(p_t, "arm");
if (v2843) {
rt_put(v2841, "arm", "yes");
rt_put(v2841, "imageOS", "--linux-arm64");
}
else {
rt_put(v2841, "imageOS", "--linux-x64");
}
module_fn_88(v2841);
let v2846 = module_fn_141(v2841);
let v2847 = v2846;
let v2848 = rt_hasKey(p_t, "arm");
if (v2848) {
module_fn_112(p_t, "transportSize", 0n, "");
let v2850 = rt_bytes(v2847);
let v2851 = rt_div(v2850, 2n);
module_fn_54(p_t, 9n, v2851);
module_fn_84(p_t, "c0035fd6");
module_fn_112(p_t, "transportAddress", 0n, "49000010c0035fd6");
module_fn_84(p_t, v2847);
let v2852 = module_fn_110(p_t);
let v2853 = rt_rem(v2852, 4n);
let v2854 = rt_sub(4n, v2853);
let v2855 = rt_rem(v2854, 4n);
let v2856 = module_fn_81(0n, v2855);
module_fn_84(p_t, v2856);
return;
}
let v2857 = rt_bytes(v2847);
let v2858 = rt_div(v2857, 2n);
let v2859 = module_fn_109(v2858);
let v2860 = g_cat("b8", v2859, "c3");
module_fn_112(p_t, "transportSize", 0n, v2860);
module_fn_112(p_t, "transportAddress", 0n, "488d0501000000c3");
module_fn_84(p_t, v2847);
}
function module_fn_141(p_app) {
let v2863 = rt_dictionary();
let v2864 = v2863;
let v2865 = rt_lookup(p_app, "imageOS");
let v2866 = v2865;
let v2867 = rt_eq(v2866, "--windows-x64");
if (!v2867) {
v2867 = rt_eq(v2866, "--windows-arm64"); }
let v2868 = v2867;
let v2869 = rt_hasKey(p_app, "arm");
let v2870 = v2869;
if (v2870) {
rt_put(v2864, "arm", "yes");
}
rt_put(v2864, "raw", "yes");
rt_put(v2864, "imageOS", v2866);
let v2872 = rt_lookup(p_app, "sourceRoot");
rt_put(v2864, "sourceRoot", v2872);
rt_put(v2864, "machine", "yes");
rt_put(v2864, "image", "yes");
rt_put(v2864, "counter", "0");
let v2873 = module_fn_110(p_app);
let v2874 = rt_digits(v2873);
rt_put(v2864, "pc64", v2874);
rt_put(v2864, "fixups", "0");
module_fn_86(v2864, "bareEntry");
let v2875 = rt_hasKey(p_app, "darwin");
let v2876 = v2875;
let v2877 = v2876;
if (v2877) {
v2877 = v2870; }
if (v2877) {
module_fn_84(v2864, "ff8300d1e003002ae00700a9e20b00f9f30300911d0080d2");
}
else {
if (v2876) {
module_fn_84(v2864, "4883e4f04883ec2089ff48893c24488974240848895424104989e431ed");
}
else {
if (v2870) {
module_fn_84(v2864, "f30300911d0080d2");
}
else {
module_fn_84(v2864, "4989e44883e4f031ed");
}
}
}
module_fn_87(v2864, "e8", "g_reserve", true);
if (v2870) {
module_fn_84(v2864, "fc0309aae00313aa");
}
else {
module_fn_84(v2864, "4989c74c89e7");
}
module_fn_87(v2864, "e8", "g_setup", true);
let v2884 = rt_hasKey(p_app, "transport");
if (v2884) {
module_fn_87(v2864, "e8", "g_transferMain", true);
}
else {
let v2887 = rt_lookup(p_app, "address:g_main");
module_fn_85(v2864, "appMain", v2887);
module_fn_87(v2864, "e8", "appMain", true);
}
module_fn_87(v2864, "e8", "g_dispatch", true);
let v2888 = rt_hasKey(p_app, "serverHost");
let v2889 = v2888;
if (!v2889) {
let v2890 = rt_hasKey(p_app, "httpHost");
v2889 = v2890; }
let v2891 = v2889;
if (!v2891) {
let v2892 = rt_hasKey(p_app, "networkHost");
v2891 = v2892; }
let v2893 = v2891;
if (!v2893) {
let v2894 = rt_hasKey(p_app, "downloadHost");
v2893 = v2894; }
let v2895 = v2893;
if (!v2895) {
let v2896 = rt_hasKey(p_app, "redisHost");
v2895 = v2896; }
if (v2895) {
module_fn_87(v2864, "e8", "g_shutdownConnections", true);
}
if (v2870) {
module_fn_84(v2864, "000080d2");
}
else {
module_fn_84(v2864, "31ff");
}
module_fn_87(v2864, "e8", "g_stop", true);
if (v2870) {
module_fn_84(v2864, "000020d4");
module_fn_60(v2864);
}
else {
module_fn_84(v2864, "0f0b");
module_fn_115(v2864);
module_fn_137(v2864);
}
let v2902 = "selfhost/bare/linux.gran";
let v2903 = rt_hasKey(p_app, "networkHost");
let v2904 = v2903;
if (!v2904) {
let v2905 = rt_hasKey(p_app, "downloadHost");
v2904 = v2905; }
let v2906 = v2904;
if (!v2906) {
let v2907 = rt_hasKey(p_app, "httpHost");
v2906 = v2907; }
let v2908 = v2906;
let v2909 = rt_hasKey(p_app, "standalone");
let v2910 = v2909;
if (v2910) {
let v2911 = rt_hasKey(p_app, "sqliteHost");
v2910 = v2911; }
if (v2910) {
rt_fail("--standalone excludes the system SQLite engine. Use sql or kv for standalone storage or omit --standalone.");
}
let v2913 = v2876;
if (v2913) {
let v2914 = v2908;
if (!v2914) {
let v2915 = rt_hasKey(p_app, "serverHost");
v2914 = v2915; }
let v2916 = v2914;
if (!v2916) {
let v2917 = rt_hasKey(p_app, "redisHost");
v2916 = v2917; }
let v2918 = v2916;
if (!v2918) {
let v2919 = rt_hasKey(p_app, "sqliteHost");
v2918 = v2919; }
v2913 = v2918; }
if (v2913) {
rt_fail("native macOS sockets and SQLite are unavailable in this build");
}
let v2921 = (!v2876);
if (v2921) {
let v2922 = rt_hasKey(p_app, "standalone");
v2921 = (!v2922); }
let v2923 = v2921;
if (v2923) {
let v2924 = rt_hasKey(p_app, "fetchHost");
let v2925 = v2924;
if (!v2925) {
v2925 = v2908; }
v2923 = v2925; }
if (v2923) {
rt_put(v2864, "fetchHost", "yes");
}
let v2927 = v2908;
if (v2927) {
let v2928 = rt_hasKey(v2864, "fetchHost");
v2927 = v2928; }
if (v2927) {
rt_put(v2864, "remote", "yes");
}
if (v2868) {
module_fn_120(v2864);
v2902 = "selfhost/bare/windows.gran";
}
else {
if (v2876) {
v2902 = "selfhost/bare/darwin.gran";
module_fn_77(v2864);
}
else {
module_fn_117(v2864);
}
}
let v2933 = "selfhost/bare/core.gran";
let v2934 = g_kit(v2864, v2933);
let v2935 = module_fn_136(v2864, p_app);
let v2936 = g_cat(v2934, "\n", v2935);
g_lex(v2864, v2933, v2936);
let v2937 = g_scan(v2864, v2933, "", 0n, false);
let v2938 = v2937;
let v2939 = "selfhost/bare/numeric.gran";
let v2940 = g_kit(v2864, v2939);
g_lex(v2864, v2939, v2940);
let v2941 = g_scan(v2864, v2939, "", v2938, false);
let v2942 = v2941;
let v2943 = "selfhost/bare/hashes.gran";
let v2944 = g_kit(v2864, v2943);
g_lex(v2864, v2943, v2944);
let v2945 = g_scan(v2864, v2943, "", v2942, false);
let v2946 = v2945;
let v2947 = "selfhost/bare/tasks.gran";
let v2948 = g_kit(v2864, v2947);
let v2949 = v2948;
let v2950 = (!v2908);
if (v2950) {
let v2951 = rt_hasKey(p_app, "serverHost");
v2950 = (!v2951); }
let v2952 = v2950;
if (v2952) {
let v2953 = rt_hasKey(p_app, "redisHost");
v2952 = (!v2953); }
if (v2952) {
let v2955 = rt_concat(v2949, "\nfn progressIO() -> Bool { return false; }\n");
v2949 = v2955;
}
g_lex(v2864, v2947, v2949);
let v2956 = g_scan(v2864, v2947, "", v2946, false);
let v2957 = v2956;
let v2958 = "25";
if (v2870) {
v2958 = "17";
}
let v2960 = g_cat("\nfn rt_machineTarget() -> Int { return ptr(\"", v2866, "\"); }\n");
let v2961 = v2960;
let v2962 = g_kit(v2864, v2902);
let v2963 = g_cat("fn modeByte() -> Int { return ", v2958, "; }");
let v2964 = g_cat(v2962, v2961, v2963);
g_lex(v2864, v2902, v2964);
let v2965 = g_scan(v2864, v2902, "", v2957, false);
let v2966 = v2965;
let v2967 = rt_hasKey(p_app, "transport");
let v2968 = v2967;
if (!v2968) {
let v2969 = v2868;
if (v2969) {
let v2970 = rt_hasKey(v2864, "fetchHost");
v2969 = v2970; }
v2968 = v2969; }
let v2971 = v2968;
if (!v2971) {
v2971 = v2908; }
let v2972 = v2971;
if (!v2972) {
let v2973 = rt_hasKey(p_app, "serverHost");
v2972 = v2973; }
let v2974 = v2972;
if (!v2974) {
let v2975 = rt_hasKey(p_app, "redisHost");
v2974 = v2975; }
if (v2974) {
let v2977 = "selfhost/bare/wire_http.gran";
let v2978 = g_kit(v2864, v2977);
g_lex(v2864, v2977, v2978);
let v2979 = g_scan(v2864, v2977, "", v2966, false);
v2966 = v2979;
}
let v2980 = rt_hasKey(p_app, "transport");
if (v2980) {
let v2982 = module_fn_139(v2864, v2966, true);
v2966 = v2982;
let v2983 = "selfhost/bare/linux_transport.gran";
let v2984 = g_kit(v2864, v2983);
g_lex(v2864, v2983, v2984);
let v2985 = g_scan(v2864, v2983, "", v2966, false);
v2966 = v2985;
}
else {
let v2986 = rt_hasKey(v2864, "fetchHost");
if (v2986) {
let v2988 = "selfhost/bare/windows_fetch.gran";
if ((!v2868)) {
module_fn_140(v2864);
v2988 = "selfhost/bare/linux_fetch.gran";
}
else {
let v2991 = rt_hasKey(p_app, "tlsHost");
if (v2991) {
rt_put(v2864, "withListener", "yes");
}
let v2993 = module_fn_139(v2864, v2966, true);
v2966 = v2993;
module_fn_134(v2864, true);
let v2994 = "selfhost/bare/windows_socket.gran";
let v2995 = g_kit(v2864, v2994);
g_lex(v2864, v2994, v2995);
let v2996 = g_scan(v2864, v2994, "", v2966, false);
v2966 = v2996;
}
let v2997 = g_kit(v2864, v2988);
g_lex(v2864, v2988, v2997);
let v2998 = g_scan(v2864, v2988, "", v2966, false);
v2966 = v2998;
}
}
let v2999 = (!v2876);
if (v2999) {
let v3000 = rt_hasKey(p_app, "standalone");
v2999 = v3000; }
let v3001 = v2999;
if (v3001) {
let v3002 = rt_hasKey(p_app, "fetchHost");
v3001 = v3002; }
if (v3001) {
let v3004 = "fn rt_hostFetch(url: Int) -> Int { let r=rt_dictionary(); rt_put(r,ptr(\"error\"),ptr(\"online fetch disabled by --standalone\")); return r; }";
g_lex(v2864, "standalone", v3004);
let v3005 = g_scan(v2864, "standalone", "", v2966, false);
v2966 = v3005;
}
let v3006 = rt_hasKey(p_app, "sqliteHost");
if (v3006) {
module_fn_129(v2864, v2868);
let v3008 = "selfhost/bare/database.gran";
let v3009 = g_kit(v2864, v3008);
g_lex(v2864, v3008, v3009);
let v3010 = g_scan(v2864, v3008, "", v2966, false);
v2966 = v3010;
}
let v3011 = rt_hasKey(p_app, "streamsHost");
if (v3011) {
let v3013 = "selfhost/bare/streams.gran";
let v3014 = g_kit(v2864, v3013);
g_lex(v2864, v3013, v3014);
let v3015 = g_scan(v2864, v3013, "", v2966, false);
v2966 = v3015;
}
let v3016 = rt_hasKey(p_app, "serverHost");
let v3017 = v3016;
if (!v3017) {
let v3018 = rt_hasKey(p_app, "httpHost");
v3017 = v3018; }
let v3019 = v3017;
if (!v3019) {
let v3020 = rt_hasKey(p_app, "networkHost");
v3019 = v3020; }
let v3021 = v3019;
if (!v3021) {
let v3022 = rt_hasKey(p_app, "downloadHost");
v3021 = v3022; }
let v3023 = v3021;
if (!v3023) {
let v3024 = rt_hasKey(p_app, "redisHost");
v3023 = v3024; }
if (v3023) {
let v3026 = (!v2868);
if (!v3026) {
let v3027 = rt_hasKey(v2864, "fetchHost");
v3026 = (!v3027); }
if (v3026) {
module_fn_134(v2864, v2868);
}
let v3029 = "selfhost/bare/http.gran";
let v3030 = g_kit(v2864, v3029);
g_lex(v2864, v3029, v3030);
let v3031 = g_scan(v2864, v3029, "", v2966, false);
v2966 = v3031;
let v3032 = "selfhost/bare/plain.gran";
let v3033 = rt_hasKey(p_app, "tlsHost");
if (v3033) {
let v3035 = (!v2868);
if (!v3035) {
let v3036 = rt_hasKey(v2864, "fetchHost");
v3035 = (!v3036); }
if (v3035) {
let v3038 = module_fn_139(v2864, v2966, false);
v2966 = v3038;
}
v3032 = "selfhost/bare/tls_server.gran";
}
let v3039 = g_kit(v2864, v3032);
g_lex(v2864, v3032, v3039);
let v3040 = g_scan(v2864, v3032, "", v2966, false);
v2966 = v3040;
let v3041 = "selfhost/bare/connections.gran";
let v3042 = g_kit(v2864, v3041);
g_lex(v2864, v3041, v3042);
let v3043 = g_scan(v2864, v3041, "", v2966, false);
v2966 = v3043;
let v3044 = "selfhost/bare/offline.gran";
let v3045 = rt_hasKey(v2864, "remote");
if (v3045) {
v3044 = "selfhost/bare/linux_async.gran";
if (v2868) {
v3044 = "selfhost/bare/windows_async.gran";
}
}
let v3048 = g_kit(v2864, v3044);
g_lex(v2864, v3044, v3048);
let v3049 = g_scan(v2864, v3044, "", v2966, false);
v2966 = v3049;
let v3050 = "selfhost/bare/channels.gran";
let v3051 = g_kit(v2864, v3050);
g_lex(v2864, v3050, v3051);
let v3052 = g_scan(v2864, v3050, "", v2966, false);
v2966 = v3052;
let v3053 = rt_hasKey(p_app, "redisHost");
if (v3053) {
let v3055 = "selfhost/bare/redis.gran";
let v3056 = g_kit(v2864, v3055);
g_lex(v2864, v3055, v3056);
let v3057 = g_scan(v2864, v3055, "", v2966, false);
v2966 = v3057;
}
let v3058 = "selfhost/bare/linux_socket.gran";
if (v2868) {
v3058 = "selfhost/bare/windows_socket.gran";
}
let v3060 = (!v2868);
if (!v3060) {
let v3061 = rt_hasKey(v2864, "fetchHost");
v3060 = (!v3061); }
if (v3060) {
let v3063 = g_kit(v2864, v3058);
g_lex(v2864, v3058, v3063);
let v3064 = g_scan(v2864, v3058, "", v2966, false);
v2966 = v3064;
}
}
let v3065 = rt_digits(v2966);
rt_put(v2864, "count", v3065);
let v3066 = 0n;
while (true) {
if (!((v3066<v2966))) break;
let v3068 = rt_digits(v3066);
let v3069 = g_key("function", v3068);
let v3070 = rt_lookup(v2864, v3069);
let v3071 = v3070;
let v3072 = rt_bytes(v3071);
let v3073 = (v3072>3n);
if (v3073) {
let v3074 = rt_cut(v3071, 0n, 3n);
v3073 = rt_eq(v3074, "rt_"); }
if (v3073) {
let v3076 = rt_bytes(v3071);
let v3077 = rt_cut(v3071, 3n, v3076);
let v3078 = rt_concat("gran_", v3077);
module_fn_86(v2864, v3078);
}
g_body(v2864, v3071);
let v3079 = rt_add(v3066, 1n);
v3066 = v3079;
}
let v3080 = rt_dictionary();
let v3081 = v3080;
let v3082 = "";
if (v2876) {
let v3084 = module_fn_75(v2864, p_app);
return v3084;
}
if (v2868) {
let v3086 = module_fn_126(v2864, v3081);
v3082 = v3086;
}
else {
let v3087 = rt_hasKey(v2864, "library");
if (v3087) {
let v3089 = module_fn_133(v2864, v3081);
v3082 = v3089;
}
else {
module_fn_127(v2864, v3081);
}
}
module_fn_91(p_app, v2864, v3081);
module_fn_91(v2864, v2864, v3081);
rt_pushText(v3081, v3082);
let v3091 = rt_finish(v3081);
return v3091;
}
function g_standaloneDriver() {
let v3094 = rt_runtimeFree();
if (v3094) {
let v3096 = rt_resource("gran/profile");
return rt_eq(v3096, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v3099 = rt_lookup(p_t, "sourceRoot");
let v3100 = v3099;
if (rt_eq(v3100, "")) {
let v3102 = rt_resource(p_path);
return v3102;
}
let v3103 = g_cat(v3100, "/", p_path);
let v3104 = rt_readText(v3103);
let v3105 = v3104;
let v3106 = rt_dictionary();
let v3107 = v3106;
let v3108 = 0n;
let v3109 = 0n;
while (true) {
let v3110 = rt_bytes(v3105);
if (!((v3109<v3110))) break;
let v3112 = rt_byteAt(v3105, v3109);
let v3113 = (v3112==13n);
if (v3113) {
let v3114 = rt_add(v3109, 1n);
let v3115 = rt_byteAt(v3105, v3114);
v3113 = (v3115==10n); }
if (v3113) {
let v3117 = rt_cut(v3105, v3108, v3109);
rt_pushText(v3107, v3117);
let v3118 = rt_add(v3109, 1n);
v3108 = v3118;
}
let v3119 = rt_add(v3109, 1n);
v3109 = v3119;
}
if ((v3108==0n)) {
return v3105;
}
let v3121 = rt_cut(v3105, v3108, v3109);
rt_pushText(v3107, v3121);
let v3122 = rt_finish(v3107);
return v3122;
}
function g_x64(p_t) {
let v3125 = rt_lookup(p_t, "machine");
let v3126 = rt_eq(v3125, "yes");
if (v3126) {
let v3127 = g_parsingTemplate(p_t);
v3126 = (!v3127); }
return v3126;
}
function g_cat(p_a, p_b, p_c) {
let v3130 = rt_concat(p_a, p_b);
let v3131 = rt_concat(v3130, p_c);
return v3131;
}
function g_key(p_a, p_b) {
let v3134 = g_cat(p_a, ":", p_b);
return v3134;
}
function g_digit(p_b) {
let v3137 = (p_b>=48n);
if (v3137) {
v3137 = (p_b<=57n); }
return v3137;
}
function g_letter(p_b) {
let v3140 = (p_b==95n);
if (!v3140) {
let v3141 = (p_b>=65n);
if (v3141) {
v3141 = (p_b<=90n); }
v3140 = v3141; }
let v3142 = v3140;
if (!v3142) {
let v3143 = (p_b>=97n);
if (v3143) {
v3143 = (p_b<=122n); }
v3142 = v3143; }
return v3142;
}
function g_withinLimit(p_s, p_limit) {
let v3146 = rt_bytes(p_s);
let v3147 = (v3146>1n);
if (v3147) {
let v3148 = rt_byteAt(p_s, 0n);
v3147 = (v3148==48n); }
if (v3147) {
return false;
}
let v3150 = rt_bytes(p_s);
let v3151 = rt_bytes(p_limit);
if ((v3150!=v3151)) {
let v3153 = rt_bytes(p_s);
let v3154 = rt_bytes(p_limit);
return (v3153<v3154);
}
let v3155 = 0n;
while (true) {
let v3156 = rt_bytes(p_s);
if (!((v3155<v3156))) break;
let v3158 = rt_byteAt(p_s, v3155);
let v3159 = rt_byteAt(p_limit, v3155);
if ((v3158!=v3159)) {
let v3161 = rt_byteAt(p_s, v3155);
let v3162 = rt_byteAt(p_limit, v3155);
return (v3161<v3162);
}
let v3163 = rt_add(v3155, 1n);
v3155 = v3163;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v3166 = rt_digits(p_line);
let v3167 = g_key(p_file, v3166);
let v3168 = rt_digits(p_col);
let v3169 = g_key(v3167, v3168);
return v3169;
}
function g_lex(p_t, p_file, p_source) {
let v3172 = 0n;
let v3173 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v3173, "")) {
let v3175 = rt_lookup(p_t, "nextToken");
let v3176 = rt_number(v3175);
v3172 = v3176;
}
let v3177 = v3172;
let v3178 = 1n;
let v3179 = 0n;
let v3180 = 0n;
let v3181 = rt_bytes(p_source);
let v3182 = v3181;
while (true) {
if (!((v3180<v3182))) break;
let v3184 = rt_byteAt(p_source, v3180);
let v3185 = v3184;
let v3186 = v3180;
let v3187 = rt_add(v3180, 1n);
v3180 = v3187;
if ((v3185==10n)) {
let v3189 = rt_add(v3178, 1n);
v3178 = v3189;
v3179 = v3180;
}
else {
let v3190 = (v3185==47n);
if (v3190) {
let v3191 = rt_byteAt(p_source, v3180);
v3190 = (v3191==47n); }
if (v3190) {
while (true) {
let v3193 = (v3180<v3182);
if (v3193) {
let v3194 = rt_byteAt(p_source, v3180);
v3193 = (v3194!=10n); }
if (!(v3193)) break;
let v3196 = rt_add(v3180, 1n);
v3180 = v3196;
}
}
else {
let v3197 = (v3185!=32n);
if (v3197) {
v3197 = (v3185!=13n); }
let v3198 = v3197;
if (v3198) {
v3198 = (v3185!=9n); }
if (v3198) {
let v3200 = rt_sub(v3186, v3179);
let v3201 = rt_add(v3200, 1n);
let v3202 = g_location(p_file, v3178, v3201);
let v3203 = v3202;
let v3204 = g_letter(v3185);
if (v3204) {
while (true) {
let v3206 = rt_byteAt(p_source, v3180);
let v3207 = g_letter(v3206);
let v3208 = v3207;
if (!v3208) {
let v3209 = rt_byteAt(p_source, v3180);
let v3210 = g_digit(v3209);
v3208 = v3210; }
if (!(v3208)) break;
let v3212 = rt_add(v3180, 1n);
v3180 = v3212;
}
}
else {
let v3213 = g_digit(v3185);
if (v3213) {
while (true) {
let v3215 = rt_byteAt(p_source, v3180);
let v3216 = g_digit(v3215);
if (!(v3216)) break;
let v3218 = rt_add(v3180, 1n);
v3180 = v3218;
}
let v3219 = rt_cut(p_source, v3186, v3180);
let v3220 = v3219;
let v3221 = rt_byteAt(p_source, v3180);
let v3222 = v3221;
let v3223 = (v3222==46n);
if (!v3223) {
v3223 = (v3222==101n); }
let v3224 = v3223;
if (!v3224) {
v3224 = (v3222==69n); }
let v3225 = v3224;
if (!v3225) {
v3225 = (v3222==102n); }
if (v3225) {
let v3227 = rt_bytes(v3220);
let v3228 = (v3227>1n);
if (v3228) {
v3228 = (v3185==48n); }
if (v3228) {
let v3230 = rt_concat(v3203, ": leading zero");
rt_fail(v3230);
}
if ((v3222==46n)) {
let v3232 = rt_add(v3180, 1n);
v3180 = v3232;
let v3233 = rt_byteAt(p_source, v3180);
let v3234 = g_digit(v3233);
if ((!v3234)) {
let v3236 = rt_concat(v3203, ": expected decimal digits");
rt_fail(v3236);
}
while (true) {
let v3237 = rt_byteAt(p_source, v3180);
let v3238 = g_digit(v3237);
if (!(v3238)) break;
let v3240 = rt_add(v3180, 1n);
v3180 = v3240;
}
}
let v3241 = rt_byteAt(p_source, v3180);
let v3242 = (v3241==101n);
if (!v3242) {
let v3243 = rt_byteAt(p_source, v3180);
v3242 = (v3243==69n); }
if (v3242) {
let v3245 = rt_add(v3180, 1n);
v3180 = v3245;
let v3246 = rt_byteAt(p_source, v3180);
let v3247 = (v3246==43n);
if (!v3247) {
let v3248 = rt_byteAt(p_source, v3180);
v3247 = (v3248==45n); }
if (v3247) {
let v3250 = rt_add(v3180, 1n);
v3180 = v3250;
}
let v3251 = rt_byteAt(p_source, v3180);
let v3252 = g_digit(v3251);
if ((!v3252)) {
let v3254 = rt_concat(v3203, ": expected exponent digits");
rt_fail(v3254);
}
while (true) {
let v3255 = rt_byteAt(p_source, v3180);
let v3256 = g_digit(v3255);
if (!(v3256)) break;
let v3258 = rt_add(v3180, 1n);
v3180 = v3258;
}
}
let v3259 = rt_cut(p_source, v3186, v3180);
let v3260 = v3259;
if ((v3222==102n)) {
let v3262 = rt_concat(v3260, ".0");
v3260 = v3262;
}
let v3263 = "F64";
let v3264 = rt_byteAt(p_source, v3180);
if ((v3264==102n)) {
let v3266 = rt_add(v3180, 3n);
if ((v3266>v3182)) {
let v3268 = rt_concat(v3203, ": invalid float width");
rt_fail(v3268);
}
let v3269 = rt_add(v3180, 3n);
let v3270 = rt_cut(p_source, v3180, v3269);
let v3271 = v3270;
if (rt_eq(v3271, "f32")) {
v3263 = "F32";
}
else {
if (!rt_eq(v3271, "f64")) {
let v3274 = rt_concat(v3203, ": invalid float width");
rt_fail(v3274);
}
}
let v3275 = rt_add(v3180, 3n);
v3180 = v3275;
}
let v3276 = rt_finiteLiteral(v3260, rt_eq(v3263, "F32"));
if ((!v3276)) {
let v3278 = rt_concat(v3263, " literal");
let v3279 = g_cat(v3203, ": overflowing ", v3278);
rt_fail(v3279);
}
let v3280 = rt_cut(p_source, v3186, v3180);
let v3281 = v3280;
let v3282 = g_key("floatKind", v3281);
rt_put(p_t, v3282, v3263);
let v3283 = g_key("floatValue", v3281);
rt_put(p_t, v3283, v3260);
}
else {
if ((v3222==117n)) {
let v3285 = rt_add(v3180, 1n);
v3180 = v3285;
let v3286 = rt_byteAt(p_source, v3180);
if ((v3286==56n)) {
let v3288 = rt_add(v3180, 1n);
v3180 = v3288;
let v3289 = g_withinLimit(v3220, "255");
if ((!v3289)) {
let v3291 = rt_concat(v3203, ": invalid Byte literal");
rt_fail(v3291);
}
}
else {
let v3292 = g_withinLimit(v3220, "18446744073709551615");
if ((!v3292)) {
let v3294 = rt_concat(v3203, ": invalid UInt literal");
rt_fail(v3294);
}
}
}
else {
let v3295 = rt_integerLiteral(v3220);
if ((!v3295)) {
let v3297 = rt_concat(v3203, ": invalid or out-of-range Int literal");
rt_fail(v3297);
}
}
}
}
else {
if ((v3185==34n)) {
while (true) {
let v3299 = (v3180<v3182);
if (v3299) {
let v3300 = rt_byteAt(p_source, v3180);
v3299 = (v3300!=34n); }
if (!(v3299)) break;
let v3302 = rt_byteAt(p_source, v3180);
let v3303 = v3302;
if ((v3303<32n)) {
let v3305 = rt_concat(v3203, ": control character or newline in string");
rt_fail(v3305);
}
if ((v3303==92n)) {
let v3307 = rt_add(v3180, 1n);
v3180 = v3307;
let v3308 = rt_byteAt(p_source, v3180);
let v3309 = v3308;
let v3310 = (v3309!=92n);
if (v3310) {
v3310 = (v3309!=34n); }
let v3311 = v3310;
if (v3311) {
v3311 = (v3309!=110n); }
let v3312 = v3311;
if (v3312) {
v3312 = (v3309!=114n); }
let v3313 = v3312;
if (v3313) {
v3313 = (v3309!=116n); }
if (v3313) {
let v3315 = rt_concat(v3203, ": unsupported escape");
rt_fail(v3315);
}
}
let v3316 = rt_add(v3180, 1n);
v3180 = v3316;
}
if ((v3180==v3182)) {
let v3318 = rt_concat(v3203, ": unterminated string");
rt_fail(v3318);
}
let v3319 = rt_add(v3180, 1n);
v3180 = v3319;
}
else {
let v3321 = (v3185>127n);
if (!v3321) {
v3321 = (v3185==0n); }
if (v3321) {
let v3323 = rt_concat(v3203, ": invalid character outside string");
rt_fail(v3323);
}
let v3324 = (v3180<v3182);
if (v3324) {
let v3325 = rt_byteAt(p_source, v3180);
v3324 = (v3325<128n); }
if (v3324) {
let v3327 = rt_add(v3180, 1n);
let v3328 = rt_cut(p_source, v3186, v3327);
let v3329 = v3328;
let v3330 = rt_eq(v3329, "==");
if (!v3330) {
v3330 = rt_eq(v3329, "!="); }
let v3331 = v3330;
if (!v3331) {
v3331 = rt_eq(v3329, "<="); }
let v3332 = v3331;
if (!v3332) {
v3332 = rt_eq(v3329, ">="); }
let v3333 = v3332;
if (!v3333) {
v3333 = rt_eq(v3329, "->"); }
let v3334 = v3333;
if (!v3334) {
v3334 = rt_eq(v3329, "=>"); }
let v3335 = v3334;
if (!v3335) {
v3335 = rt_eq(v3329, "::"); }
let v3336 = v3335;
if (!v3336) {
v3336 = rt_eq(v3329, "+="); }
let v3337 = v3336;
if (!v3337) {
v3337 = rt_eq(v3329, "-="); }
let v3338 = v3337;
if (!v3338) {
v3338 = rt_eq(v3329, "*="); }
let v3339 = v3338;
if (!v3339) {
v3339 = rt_eq(v3329, "&&"); }
let v3340 = v3339;
if (!v3340) {
v3340 = rt_eq(v3329, "||"); }
if (v3340) {
let v3342 = rt_add(v3180, 1n);
v3180 = v3342;
}
}
}
}
}
let v3343 = rt_cut(p_source, v3186, v3180);
let v3344 = v3343;
let v3345 = rt_eq(v3344, "::");
if (v3345) {
v3345 = (v3172>v3177); }
if (v3345) {
let v3347 = rt_sub(v3172, 1n);
let v3348 = rt_digits(v3347);
let v3349 = rt_lookup(p_t, v3348);
let v3350 = g_key("uses", v3349);
rt_put(p_t, v3350, "yes");
}
let v3351 = rt_lookup(p_t, "debugFile");
if (rt_eq(v3351, p_file)) {
let v3353 = rt_digits(v3172);
let v3354 = g_key("line", v3353);
let v3355 = rt_digits(v3178);
rt_put(p_t, v3354, v3355);
}
let v3356 = rt_digits(v3172);
rt_put(p_t, v3356, v3344);
let v3357 = rt_digits(v3172);
let v3358 = rt_concat("@", v3357);
rt_put(p_t, v3358, v3203);
let v3359 = rt_add(v3172, 1n);
v3172 = v3359;
}
}
}
}
let v3360 = rt_digits(v3172);
let v3361 = rt_concat("@", v3360);
let v3362 = rt_sub(v3180, v3179);
let v3363 = rt_add(v3362, 1n);
let v3364 = g_location(p_file, v3178, v3363);
rt_put(p_t, v3361, v3364);
let v3365 = rt_digits(v3177);
rt_put(p_t, "pos", v3365);
let v3366 = rt_add(v3172, 1n);
let v3367 = rt_digits(v3366);
rt_put(p_t, "nextToken", v3367);
}
function g_peek(p_t) {
let v3370 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3370, "")) {
return "=";
}
let v3372 = rt_lookup(p_t, "pos");
let v3373 = rt_lookup(p_t, v3372);
return v3373;
}
function g_errorAt(p_t, p_token, p_message) {
let v3376 = rt_concat("@", p_token);
let v3377 = rt_lookup(p_t, v3376);
let v3378 = v3377;
let v3379 = rt_lookup(p_t, p_token);
let v3380 = v3379;
if (rt_eq(v3380, "")) {
v3380 = "end of file";
}
let v3382 = g_cat(v3378, ": ", p_message);
let v3383 = g_cat(v3382, ", found ", v3380);
rt_fail(v3383);
}
function g_error(p_t, p_message) {
let v3386 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3386, "")) {
let v3388 = rt_lookup(p_t, "pendingEquals");
let v3389 = g_cat(v3388, ": ", p_message);
rt_fail(v3389);
}
let v3390 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v3390, p_message);
}
function g_take(p_t) {
let v3393 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3393, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v3395 = g_peek(p_t);
let v3396 = v3395;
if (rt_eq(v3396, "")) {
g_error(p_t, "unexpected end of file");
}
let v3398 = rt_lookup(p_t, "pos");
let v3399 = rt_number(v3398);
let v3400 = rt_add(v3399, 1n);
let v3401 = rt_digits(v3400);
rt_put(p_t, "pos", v3401);
return v3396;
}
function g_accept(p_t, p_word) {
let v3404 = g_peek(p_t);
if (rt_eq(v3404, p_word)) {
let v3406 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v3409 = g_accept(p_t, p_word);
if ((!v3409)) {
let v3411 = rt_concat("expected ", p_word);
g_error(p_t, v3411);
}
}
function g_identifier(p_t) {
let v3414 = g_peek(p_t);
let v3415 = v3414;
let v3416 = rt_byteAt(v3415, 0n);
let v3417 = g_letter(v3416);
let v3418 = (!v3417);
if (!v3418) {
v3418 = rt_eq(v3415, "true"); }
let v3419 = v3418;
if (!v3419) {
v3419 = rt_eq(v3415, "false"); }
let v3420 = v3419;
if (!v3420) {
v3420 = rt_eq(v3415, "if"); }
let v3421 = v3420;
if (!v3421) {
v3421 = rt_eq(v3415, "while"); }
let v3422 = v3421;
if (!v3422) {
v3422 = rt_eq(v3415, "else"); }
let v3423 = v3422;
if (!v3423) {
v3423 = rt_eq(v3415, "let"); }
let v3424 = v3423;
if (!v3424) {
v3424 = rt_eq(v3415, "var"); }
let v3425 = v3424;
if (!v3425) {
v3425 = rt_eq(v3415, "return"); }
let v3426 = v3425;
if (!v3426) {
v3426 = rt_eq(v3415, "struct"); }
let v3427 = v3426;
if (!v3427) {
v3427 = rt_eq(v3415, "fn"); }
let v3428 = v3427;
if (!v3428) {
v3428 = rt_eq(v3415, "match"); }
if (v3428) {
g_error(p_t, "expected identifier");
}
let v3430 = g_take(p_t);
return v3430;
}
function g_scalarInt(p_k) {
let v3433 = rt_eq(p_k, "Int");
if (!v3433) {
v3433 = rt_eq(p_k, "UInt"); }
let v3434 = v3433;
if (!v3434) {
v3434 = rt_eq(p_k, "Byte"); }
return v3434;
}
function g_floating(p_k) {
let v3437 = rt_eq(p_k, "F32");
if (!v3437) {
v3437 = rt_eq(p_k, "F64"); }
return v3437;
}
function g_closeType(p_t) {
let v3440 = g_peek(p_t);
if (rt_eq(v3440, ">=")) {
let v3442 = rt_lookup(p_t, "pos");
let v3443 = rt_concat("@", v3442);
let v3444 = rt_lookup(p_t, v3443);
let v3445 = v3444;
let v3446 = g_take(p_t);
rt_put(p_t, "pendingEquals", v3445);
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
let v3452 = rt_concat("Vec_", p_item);
let v3453 = v3452;
let v3454 = g_key("element", v3453);
rt_put(p_t, v3454, p_item);
return v3453;
}
function g_optionKind(p_t, p_item) {
let v3457 = rt_concat("Opt_", p_item);
let v3458 = v3457;
let v3459 = g_key("optional", v3458);
let v3460 = rt_lookup(p_t, v3459);
if (rt_eq(v3460, "")) {
let v3462 = g_key("optional", v3458);
rt_put(p_t, v3462, p_item);
let v3463 = g_native(p_t);
let v3464 = v3463;
if (v3464) {
v3464 = !rt_eq(p_item, "Generic"); }
if (v3464) {
let v3466 = g_typename(p_item);
let v3467 = g_cat("typedef struct { Bool ok; ", v3466, " val; } ");
let v3468 = v3467;
let v3469 = g_typename(v3458);
let v3470 = g_cat(v3468, v3469, ";");
g_declareType(p_t, v3470);
let v3471 = g_traceField(p_item, "val");
let v3472 = g_cat("if (v->ok) { ", v3471, "}");
g_tracer(p_t, v3458, v3472);
}
}
return v3458;
}
function g_kindOf(p_t) {
let v3475 = g_identifier(p_t);
let v3476 = v3475;
let v3477 = rt_lookup(p_t, "typeVar");
if (rt_eq(v3476, v3477)) {
let v3479 = rt_lookup(p_t, "concrete");
return v3479;
}
let v3480 = rt_eq(v3476, "String");
if (!v3480) {
v3480 = rt_eq(v3476, "Text"); }
if (v3480) {
return "Str";
}
if (rt_eq(v3476, "Float")) {
return "F64";
}
let v3483 = g_floating(v3476);
if (v3483) {
return v3476;
}
if (rt_eq(v3476, "Task")) {
g_requireToken(p_t, "<");
let v3486 = "Unit";
let v3487 = g_accept(p_t, "Unit");
if ((!v3487)) {
let v3489 = g_kindOf(p_t);
v3486 = v3489;
}
g_closeType(p_t);
let v3490 = g_taskKind(p_t, v3486);
return v3490;
}
if (rt_eq(v3476, "Result")) {
g_requireToken(p_t, "<");
let v3492 = g_kindOf(p_t);
let v3493 = v3492;
let v3494 = rt_eq(v3493, "Generic");
if (!v3494) {
let v3495 = g_key("payload", v3493);
let v3496 = rt_lookup(p_t, v3495);
v3494 = !rt_eq(v3496, ""); }
if (v3494) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v3498 = g_kindOf(p_t);
g_same(p_t, "Str", v3498);
g_closeType(p_t);
let v3499 = rt_concat("Res_", v3493);
let v3500 = v3499;
let v3501 = g_key("payload", v3500);
let v3502 = rt_lookup(p_t, v3501);
if (rt_eq(v3502, "")) {
let v3504 = g_key("payload", v3500);
rt_put(p_t, v3504, v3493);
let v3505 = g_native(p_t);
if (v3505) {
let v3507 = g_typename(v3493);
let v3508 = g_cat("typedef struct { Bool ok; ", v3507, " val; Str err; } ");
let v3509 = v3508;
let v3510 = g_typename(v3500);
let v3511 = rt_concat(v3510, ";");
let v3512 = rt_concat(v3509, v3511);
g_declareType(p_t, v3512);
let v3513 = g_traceField(v3493, "val");
let v3514 = v3513;
let v3515 = g_cat("if (v->ok) { ", v3514, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v3500, v3515);
}
}
return v3500;
}
let v3516 = rt_eq(v3476, "List");
if (!v3516) {
v3516 = rt_eq(v3476, "Option"); }
if (v3516) {
g_requireToken(p_t, "<");
let v3518 = g_kindOf(p_t);
let v3519 = v3518;
g_closeType(p_t);
if (rt_eq(v3476, "Option")) {
let v3521 = g_optionKind(p_t, v3519);
return v3521;
}
let v3522 = g_listKind(p_t, v3519);
return v3522;
}
let v3523 = g_key("enum", v3476);
let v3524 = rt_lookup(p_t, v3523);
let v3525 = !rt_eq(v3524, "");
if (!v3525) {
v3525 = rt_eq(v3476, "IntFn"); }
if (v3525) {
return v3476;
}
let v3527 = g_scalarInt(v3476);
let v3528 = (!v3527);
if (v3528) {
v3528 = !rt_eq(v3476, "Bool"); }
let v3529 = v3528;
if (v3529) {
v3529 = !rt_eq(v3476, "Str"); }
let v3530 = v3529;
if (v3530) {
v3530 = !rt_eq(v3476, "Table"); }
let v3531 = v3530;
if (v3531) {
let v3532 = g_key("struct", v3476);
let v3533 = rt_lookup(p_t, v3532);
v3531 = rt_eq(v3533, ""); }
if (v3531) {
let v3535 = rt_concat("unknown type ", v3476);
g_error(p_t, v3535);
}
return v3476;
}
function g_parsingTemplate(p_t) {
let v3538 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v3538, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v3541 = g_parsingTemplate(p_t);
let v3542 = v3541;
if (v3542) {
let v3543 = rt_eq(p_expected, "Generic");
if (!v3543) {
v3543 = rt_eq(p_actual, "Generic"); }
v3542 = v3543; }
if (v3542) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v3546 = rt_concat("expected ", p_expected);
let v3547 = g_cat(v3546, ", got ", p_actual);
g_error(p_t, v3547);
}
}
function g_native(p_t) {
let v3550 = rt_lookup(p_t, "native");
return rt_eq(v3550, "yes");
}
function g_taskKind(p_t, p_k) {
let v3553 = rt_lookup(p_t, "web");
if (rt_eq(v3553, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v3555 = rt_concat("Task_", p_k);
let v3556 = v3555;
let v3557 = g_key("joined", v3556);
rt_put(p_t, v3557, p_k);
return v3556;
}
function g_isTask(p_k) {
let v3560 = rt_bytes(p_k);
let v3561 = (v3560>=5n);
if (v3561) {
let v3562 = rt_cut(p_k, 0n, 5n);
v3561 = rt_eq(v3562, "Task_"); }
return v3561;
}
function g_inFrame(p_t) {
let v3565 = g_native(p_t);
let v3566 = v3565;
if (v3566) {
let v3567 = rt_lookup(p_t, "suspends");
v3566 = rt_eq(v3567, "yes"); }
return v3566;
}
function g_typename(p_k) {
let v3570 = g_isTask(p_k);
if (v3570) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v3573 = rt_bytes(p_k);
let v3574 = (v3573>=4n);
if (v3574) {
let v3575 = rt_cut(p_k, 0n, 4n);
v3574 = rt_eq(v3575, "Vec_"); }
if (v3574) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v3578 = g_scalarInt(p_k);
let v3579 = v3578;
if (!v3579) {
let v3580 = g_floating(p_k);
v3579 = v3580; }
let v3581 = v3579;
if (!v3581) {
v3581 = rt_eq(p_k, "Ints"); }
let v3582 = v3581;
if (!v3582) {
v3582 = rt_eq(p_k, "Bool"); }
let v3583 = v3582;
if (!v3583) {
v3583 = rt_eq(p_k, "Str"); }
let v3584 = v3583;
if (!v3584) {
v3584 = rt_eq(p_k, "Table"); }
if (v3584) {
return p_k;
}
let v3586 = rt_concat("R_", p_k);
return v3586;
}
function g_localSlot(p_t, p_k, p_id) {
let v3589 = g_inFrame(p_t);
if ((!v3589)) {
return p_id;
}
let v3591 = g_typename(p_k);
let v3592 = rt_concat(p_id, "; ");
let v3593 = g_cat(v3591, " ", v3592);
let v3594 = v3593;
let v3595 = rt_lookup(p_t, "slots");
let v3596 = rt_concat(v3595, v3594);
rt_put(p_t, "slots", v3596);
let v3597 = rt_lookup(p_t, "traces");
let v3598 = g_traceField(p_k, p_id);
let v3599 = rt_concat(v3597, v3598);
rt_put(p_t, "traces", v3599);
let v3600 = rt_concat("f->", p_id);
return v3600;
}
function g_declaration(p_t, p_k, p_id) {
let v3603 = g_inFrame(p_t);
if (v3603) {
return p_id;
}
let v3605 = g_native(p_t);
if (v3605) {
let v3607 = g_typename(p_k);
let v3608 = g_cat(v3607, " ", p_id);
return v3608;
}
let v3609 = rt_concat("let ", p_id);
return v3609;
}
function g_emit(p_t, p_line) {
let v3612 = g_x64(p_t);
let v3613 = (!v3612);
if (v3613) {
let v3614 = g_parsingTemplate(p_t);
v3613 = (!v3614); }
if (v3613) {
let v3616 = rt_concat(p_line, "\n");
rt_pushText(p_t, v3616);
}
}
function g_managed(p_k) {
let v3619 = !rt_eq(p_k, "Unit");
if (v3619) {
let v3620 = g_scalarInt(p_k);
v3619 = (!v3620); }
let v3621 = v3619;
if (v3621) {
let v3622 = g_floating(p_k);
v3621 = (!v3622); }
let v3623 = v3621;
if (v3623) {
v3623 = !rt_eq(p_k, "Bool"); }
return v3623;
}
function g_traceField(p_k, p_field) {
let v3626 = g_managed(p_k);
if ((!v3626)) {
return "";
}
let v3628 = g_typename(p_k);
let v3629 = g_cat("rt_trace_", v3628, "(&v->");
let v3630 = g_cat(v3629, p_field, "); ");
return v3630;
}
function g_tracer(p_t, p_k, p_fields) {
let v3633 = g_typename(p_k);
let v3634 = v3633;
let v3635 = g_cat("static void rt_trace_", v3634, "(void *p) { ");
let v3636 = v3635;
let v3637 = g_cat(v3636, v3634, " *v = p; (void)v; ");
let v3638 = g_cat(v3637, p_fields, "}");
g_declareType(p_t, v3638);
}
function g_root(p_t, p_k, p_id) {
let v3641 = g_native(p_t);
let v3642 = v3641;
if (v3642) {
let v3643 = g_inFrame(p_t);
v3642 = (!v3643); }
let v3644 = v3642;
if (v3644) {
let v3645 = g_managed(p_k);
v3644 = v3645; }
if (v3644) {
let v3647 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v3648 = g_typename(p_k);
let v3649 = g_cat(v3647, v3648, ");");
g_emit(p_t, v3649);
}
}
function g_saveRoots(p_t) {
let v3652 = g_native(p_t);
if ((!v3652)) {
return "";
}
let v3654 = g_inFrame(p_t);
if (v3654) {
g_emit(p_t, "rt_collect();");
return "";
}
let v3656 = g_fresh(p_t);
let v3657 = v3656;
let v3658 = g_cat("size_t ", v3657, " = rt_checkpoint();");
g_emit(p_t, v3658);
return v3657;
}
function g_restoreRoots(p_t, p_id) {
let v3661 = g_native(p_t);
let v3662 = v3661;
if (v3662) {
let v3663 = g_inFrame(p_t);
v3662 = (!v3663); }
if (v3662) {
let v3665 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v3665);
}
}
function g_declareType(p_t, p_definition) {
let v3668 = rt_lookup(p_t, "types");
let v3669 = g_cat(v3668, p_definition, "\n");
rt_put(p_t, "types", v3669);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v3672 = g_key("fn", p_name);
let v3673 = rt_lookup(p_t, v3672);
if (!rt_eq(v3673, "")) {
let v3675 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3675);
}
let v3676 = g_key("fn", p_name);
rt_put(p_t, v3676, p_result);
let v3677 = g_key("params", p_name);
rt_put(p_t, v3677, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v3680 = g_key("builtin", p_name);
rt_put(p_t, v3680, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v3683 = g_key("uses", p_name);
let v3684 = rt_lookup(p_t, v3683);
let v3685 = rt_eq(v3684, "");
if (!v3685) {
let v3686 = g_key("module", p_name);
let v3687 = rt_lookup(p_t, v3686);
v3685 = !rt_eq(v3687, ""); }
let v3688 = v3685;
if (!v3688) {
let v3689 = g_key("struct", p_name);
let v3690 = rt_lookup(p_t, v3689);
v3688 = !rt_eq(v3690, ""); }
if (v3688) {
return p_n;
}
let v3692 = p_host;
if (v3692) {
let v3693 = rt_lookup(p_t, "web");
v3692 = rt_eq(v3693, "yes"); }
if (v3692) {
let v3695 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v3695);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
if (rt_eq(p_name, "lists")) {
rt_put(p_t, "standardLists", "yes");
}
let v3698 = g_cat("selfhost/std/", p_name, ".gran");
let v3699 = v3698;
let v3700 = g_kit(p_t, v3699);
g_lex(p_t, v3699, v3700);
let v3701 = g_key("module", p_name);
rt_put(p_t, v3701, "yes");
let v3702 = rt_concat(p_name, "::");
let v3703 = g_scan(p_t, v3699, v3702, p_n, false);
return v3703;
}
function g_standardLibrary(p_t, p_start) {
let v3706 = g_standard(p_t, "redis", p_start, true);
let v3707 = v3706;
let v3708 = g_standard(p_t, "async_redis", v3707, true);
v3707 = v3708;
let v3709 = g_standard(p_t, "channel", v3707, true);
v3707 = v3709;
let v3710 = g_standard(p_t, "parallel", v3707, true);
v3707 = v3710;
let v3711 = g_standard(p_t, "desktop", v3707, true);
v3707 = v3711;
let v3712 = g_standard(p_t, "async_io", v3707, true);
v3707 = v3712;
let v3713 = g_standard(p_t, "ws", v3707, true);
v3707 = v3713;
let v3714 = g_standard(p_t, "http_stream", v3707, true);
v3707 = v3714;
let v3715 = rt_hasKey(p_t, "freestanding");
if (v3715) {
let v3717 = g_standard(p_t, "https", v3707, true);
v3707 = v3717;
}
let v3718 = g_standard(p_t, "server", v3707, true);
v3707 = v3718;
let v3719 = g_standard(p_t, "network", v3707, true);
v3707 = v3719;
let v3720 = g_standard(p_t, "sql", v3707, true);
v3707 = v3720;
let v3721 = g_standard(p_t, "kv", v3707, true);
v3707 = v3721;
let v3722 = g_standard(p_t, "sqlite", v3707, true);
v3707 = v3722;
let v3723 = g_standard(p_t, "streams", v3707, true);
v3707 = v3723;
let v3724 = g_standard(p_t, "json", v3707, false);
v3707 = v3724;
let v3725 = g_standard(p_t, "csv", v3707, false);
v3707 = v3725;
let v3726 = g_standard(p_t, "http", v3707, true);
v3707 = v3726;
let v3727 = g_standard(p_t, "files", v3707, true);
v3707 = v3727;
let v3728 = g_standard(p_t, "console", v3707, true);
v3707 = v3728;
let v3729 = g_standard(p_t, "lists", v3707, false);
v3707 = v3729;
let v3730 = g_standard(p_t, "numbers", v3707, false);
v3707 = v3730;
let v3731 = g_standard(p_t, "algorithms", v3707, false);
v3707 = v3731;
let v3732 = g_standard(p_t, "structures", v3707, false);
v3707 = v3732;
let v3733 = g_standard(p_t, "graphs", v3707, false);
v3707 = v3733;
let v3734 = g_standard(p_t, "strings", v3707, false);
return v3734;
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
let v3737 = rt_lookup(p_t, "web");
if (rt_eq(v3737, "yes")) {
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
let v3740 = rt_hasKey(p_t, "freestanding");
if (v3740) {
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
let v3744 = g_key("struct", p_name);
let v3745 = rt_lookup(p_t, v3744);
let v3746 = !rt_eq(v3745, "");
if (!v3746) {
let v3747 = g_key("enum", p_name);
let v3748 = rt_lookup(p_t, v3747);
v3746 = !rt_eq(v3748, ""); }
let v3749 = v3746;
if (!v3749) {
let v3750 = g_key("module", p_name);
let v3751 = rt_lookup(p_t, v3750);
v3749 = !rt_eq(v3751, ""); }
if (v3749) {
g_error(p_t, "duplicate type name");
}
let v3753 = rt_eq(p_name, "Option");
if (!v3753) {
v3753 = rt_eq(p_name, "IntFn"); }
let v3754 = v3753;
if (!v3754) {
v3754 = rt_eq(p_name, "Some"); }
let v3755 = v3754;
if (!v3755) {
v3755 = rt_eq(p_name, "None"); }
let v3756 = v3755;
if (!v3756) {
let v3757 = rt_bytes(p_name);
let v3758 = (v3757>=4n);
if (v3758) {
let v3759 = rt_cut(p_name, 0n, 4n);
let v3760 = rt_eq(v3759, "Vec_");
if (!v3760) {
let v3761 = rt_cut(p_name, 0n, 4n);
v3760 = rt_eq(v3761, "Opt_"); }
v3758 = v3760; }
v3756 = v3758; }
if (v3756) {
g_error(p_t, "reserved type name");
}
let v3763 = rt_eq(p_name, "Task");
if (!v3763) {
let v3764 = g_isTask(p_name);
v3763 = v3764; }
let v3765 = v3763;
if (!v3765) {
v3765 = rt_eq(p_name, "Generic"); }
let v3766 = v3765;
if (!v3766) {
v3766 = rt_eq(p_name, "Result"); }
let v3767 = v3766;
if (!v3767) {
v3767 = rt_eq(p_name, "Ok"); }
let v3768 = v3767;
if (!v3768) {
v3768 = rt_eq(p_name, "Err"); }
let v3769 = v3768;
if (!v3769) {
let v3770 = rt_bytes(p_name);
let v3771 = (v3770>=4n);
if (v3771) {
let v3772 = rt_cut(p_name, 0n, 4n);
v3771 = rt_eq(v3772, "Res_"); }
v3769 = v3771; }
let v3773 = v3769;
if (!v3773) {
let v3774 = g_floating(p_name);
v3773 = v3774; }
let v3775 = v3773;
if (!v3775) {
v3775 = rt_eq(p_name, "Float"); }
let v3776 = v3775;
if (!v3776) {
let v3777 = g_scalarInt(p_name);
v3776 = v3777; }
let v3778 = v3776;
if (!v3778) {
v3778 = rt_eq(p_name, "Ints"); }
let v3779 = v3778;
if (!v3779) {
v3779 = rt_eq(p_name, "List"); }
let v3780 = v3779;
if (!v3780) {
v3780 = rt_eq(p_name, "Str"); }
let v3781 = v3780;
if (!v3781) {
v3781 = rt_eq(p_name, "Bool"); }
let v3782 = v3781;
if (!v3782) {
v3782 = rt_eq(p_name, "Table"); }
let v3783 = v3782;
if (!v3783) {
v3783 = rt_eq(p_name, "Text"); }
let v3784 = v3783;
if (!v3784) {
v3784 = rt_eq(p_name, "String"); }
let v3785 = v3784;
if (!v3785) {
v3785 = rt_eq(p_name, "Unit"); }
if (v3785) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v3789 = g_identifier(p_t);
let v3790 = v3789;
g_typeNameAvailable(p_t, v3790);
g_requireToken(p_t, "{");
let v3791 = 0n;
let v3792 = true;
while (true) {
let v3793 = v3792;
if (v3793) {
let v3794 = g_peek(p_t);
v3793 = !rt_eq(v3794, "}"); }
if (!(v3793)) break;
let v3796 = g_identifier(p_t);
let v3797 = g_cat(v3790, "::", v3796);
let v3798 = g_key("case", v3797);
let v3799 = v3798;
let v3800 = rt_hasKey(p_t, v3799);
if (v3800) {
g_error(p_t, "duplicate enum variant");
}
let v3802 = rt_digits(v3791);
rt_put(p_t, v3799, v3802);
let v3803 = rt_add(v3791, 1n);
v3791 = v3803;
let v3804 = g_accept(p_t, ",");
v3792 = v3804;
}
g_requireToken(p_t, "}");
if ((v3791==0n)) {
g_error(p_t, "empty enum");
}
let v3806 = g_key("enum", v3790);
let v3807 = rt_digits(v3791);
rt_put(p_t, v3806, v3807);
let v3808 = g_native(p_t);
if (v3808) {
let v3810 = g_typename(v3790);
let v3811 = g_cat("typedef Int ", v3810, ";");
g_declareType(p_t, v3811);
g_tracer(p_t, v3790, "");
}
}
function g_record(p_t) {
let v3814 = g_identifier(p_t);
let v3815 = v3814;
g_typeNameAvailable(p_t, v3815);
g_requireToken(p_t, "{");
let v3816 = "";
let v3817 = "";
let v3818 = "";
let v3819 = "";
let v3820 = "";
let v3821 = true;
let v3822 = 8n;
let v3823 = true;
while (true) {
let v3824 = v3823;
if (v3824) {
let v3825 = g_peek(p_t);
v3824 = !rt_eq(v3825, "}"); }
if (!(v3824)) break;
let v3827 = g_identifier(p_t);
let v3828 = v3827;
g_requireToken(p_t, ":");
let v3829 = g_kindOf(p_t);
let v3830 = v3829;
let v3831 = g_key("field", v3815);
let v3832 = g_key(v3831, v3828);
let v3833 = v3832;
let v3834 = rt_lookup(p_t, v3833);
if (!rt_eq(v3834, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v3833, v3830);
let v3836 = g_x64(p_t);
if (v3836) {
let v3838 = rt_concat("disp:", v3833);
let v3839 = rt_digits(v3822);
rt_put(p_t, v3838, v3839);
let v3840 = rt_add(v3822, 8n);
v3822 = v3840;
}
let v3841 = rt_lookup(p_t, "web");
if (rt_eq(v3841, "yes")) {
let v3843 = !rt_eq(v3830, "Bool");
if (v3843) {
v3843 = !rt_eq(v3830, "Int"); }
let v3844 = v3843;
if (v3844) {
v3844 = !rt_eq(v3830, "Str"); }
if (v3844) {
v3821 = false;
}
if (!rt_eq(v3820, "")) {
let v3847 = rt_concat(v3820, ",");
v3820 = v3847;
}
let v3848 = g_cat("[\"", v3828, "\",");
let v3849 = g_cat("\"", v3830, "\"]");
let v3850 = g_cat(v3820, v3848, v3849);
v3820 = v3850;
}
let v3851 = g_cat(v3816, v3830, ":");
v3816 = v3851;
let v3852 = rt_concat("m_", v3828);
let v3853 = g_declaration(p_t, v3830, v3852);
let v3854 = g_cat(v3817, v3853, "; ");
v3817 = v3854;
let v3855 = g_native(p_t);
if (v3855) {
let v3857 = rt_concat("m_", v3828);
let v3858 = g_traceField(v3830, v3857);
let v3859 = rt_concat(v3818, v3858);
v3818 = v3859;
}
if (!rt_eq(v3819, "")) {
let v3861 = rt_concat(v3819, ",");
v3819 = v3861;
}
let v3862 = g_cat(v3819, "m_", v3828);
v3819 = v3862;
let v3863 = g_accept(p_t, ",");
v3823 = v3863;
}
g_requireToken(p_t, "}");
if (rt_eq(v3816, "")) {
g_error(p_t, "record requires fields");
}
let v3865 = v3821;
if (v3865) {
v3865 = !rt_eq(v3820, ""); }
if (v3865) {
let v3867 = g_key("wire", v3815);
let v3868 = g_cat("[", v3820, "]");
rt_put(p_t, v3867, v3868);
}
g_registerFn(p_t, v3815, v3815, v3816);
let v3869 = g_key("struct", v3815);
rt_put(p_t, v3869, "yes");
let v3870 = g_native(p_t);
if (v3870) {
let v3872 = g_cat("typedef struct { ", v3817, "} R_");
let v3873 = g_cat(v3872, v3815, ";");
g_declareType(p_t, v3873);
g_tracer(p_t, v3815, v3818);
}
else {
let v3875 = g_cat("function g_", v3815, "(");
let v3876 = g_cat("){return {", v3819, "};}");
let v3877 = g_cat(v3875, v3819, v3876);
g_emit(p_t, v3877);
}
}
function g_signature(p_t, p_name) {
let v3880 = g_key("fn", p_name);
let v3881 = rt_lookup(p_t, v3880);
if (!rt_eq(v3881, "")) {
let v3883 = rt_concat("duplicate function ", p_name);
g_error(p_t, v3883);
}
g_requireToken(p_t, "(");
let v3884 = "";
let v3885 = "";
let v3886 = 0n;
let v3887 = g_accept(p_t, ")");
if ((!v3887)) {
let v3889 = true;
while (true) {
if (!(v3889)) break;
let v3891 = g_identifier(p_t);
let v3892 = v3891;
let v3893 = g_key("parameter", p_name);
let v3894 = g_key(v3893, v3892);
let v3895 = v3894;
let v3896 = rt_lookup(p_t, v3895);
if (!rt_eq(v3896, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v3898 = g_kindOf(p_t);
let v3899 = v3898;
rt_put(p_t, v3895, v3899);
let v3900 = g_key("param", p_name);
let v3901 = rt_digits(v3886);
let v3902 = g_key(v3900, v3901);
rt_put(p_t, v3902, v3892);
let v3903 = rt_add(v3886, 1n);
v3886 = v3903;
let v3904 = g_cat(v3884, v3899, ":");
v3884 = v3904;
if (!rt_eq(v3885, "")) {
let v3906 = rt_concat(v3885, ", ");
v3885 = v3906;
}
let v3907 = g_native(p_t);
if (v3907) {
let v3909 = g_typename(v3899);
let v3910 = g_cat(v3885, v3909, " ");
v3885 = v3910;
}
let v3911 = g_cat(v3885, "p_", v3892);
v3885 = v3911;
let v3912 = g_accept(p_t, ",");
v3889 = v3912;
}
g_requireToken(p_t, ")");
}
let v3913 = "Unit";
let v3914 = g_accept(p_t, "->");
if (v3914) {
let v3916 = g_kindOf(p_t);
v3913 = v3916;
}
g_registerFn(p_t, p_name, v3913, v3884);
let v3917 = g_key("arity", p_name);
let v3918 = rt_digits(v3886);
rt_put(p_t, v3917, v3918);
let v3919 = "function";
let v3920 = g_native(p_t);
if (v3920) {
let v3922 = g_typename(v3913);
v3919 = v3922;
let v3923 = g_key("async", p_name);
let v3924 = rt_lookup(p_t, v3923);
if (!rt_eq(v3924, "")) {
v3919 = "Future";
}
if (rt_eq(v3885, "")) {
v3885 = "void";
}
}
let v3927 = g_key("symbol", p_name);
let v3928 = rt_lookup(p_t, v3927);
let v3929 = g_cat(v3919, " ", v3928);
let v3930 = rt_concat(v3885, ")");
let v3931 = g_cat(v3929, "(", v3930);
return v3931;
}
function g_sibling(p_file, p_name) {
let v3934 = rt_bytes(p_file);
let v3935 = v3934;
while (true) {
let v3936 = (v3935>0n);
if (v3936) {
let v3937 = rt_sub(v3935, 1n);
let v3938 = rt_byteAt(p_file, v3937);
v3936 = (v3938!=47n); }
let v3939 = v3936;
if (v3939) {
let v3940 = rt_sub(v3935, 1n);
let v3941 = rt_byteAt(p_file, v3940);
v3939 = (v3941!=92n); }
if (!(v3939)) break;
let v3943 = rt_sub(v3935, 1n);
v3935 = v3943;
}
let v3944 = rt_cut(p_file, 0n, v3935);
let v3945 = g_cat(v3944, p_name, ".gran");
return v3945;
}
function g_interfaceDecl(p_t) {
let v3948 = g_identifier(p_t);
let v3949 = v3948;
let v3950 = g_key("interface", v3949);
let v3951 = v3950;
let v3952 = rt_lookup(p_t, v3951);
if (!rt_eq(v3952, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v3954 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v3955 = g_accept(p_t, "}");
if (!((!v3955))) break;
g_requireToken(p_t, "fn");
let v3957 = g_identifier(p_t);
let v3958 = v3957;
let v3959 = g_key(v3951, v3958);
let v3960 = v3959;
let v3961 = g_signature(p_t, v3960);
let v3962 = g_key("param", v3960);
let v3963 = g_key(v3962, "0");
let v3964 = rt_lookup(p_t, v3963);
let v3965 = !rt_eq(v3964, "self");
if (!v3965) {
let v3966 = g_key("parameter", v3960);
let v3967 = g_key(v3966, "self");
let v3968 = rt_lookup(p_t, v3967);
v3965 = !rt_eq(v3968, "Generic"); }
if (v3965) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v3970 = rt_digits(v3954);
let v3971 = g_key(v3951, v3970);
rt_put(p_t, v3971, v3958);
let v3972 = rt_add(v3954, 1n);
v3954 = v3972;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v3954==0n)) {
g_error(p_t, "empty interface");
}
let v3974 = rt_digits(v3954);
rt_put(p_t, v3951, v3974);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v3980 = g_key("param", p_name);
let v3981 = rt_digits(p_i);
let v3982 = g_key(v3980, v3981);
let v3983 = rt_lookup(p_t, v3982);
let v3984 = v3983;
let v3985 = g_key("parameter", p_name);
let v3986 = g_key(v3985, v3984);
let v3987 = rt_lookup(p_t, v3986);
return v3987;
}
function g_implementation(p_t, p_file, p_index) {
let v3990 = g_identifier(p_t);
let v3991 = v3990;
let v3992 = g_key("interface", v3991);
let v3993 = v3992;
let v3994 = rt_lookup(p_t, v3993);
if (rt_eq(v3994, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v3996 = g_identifier(p_t);
let v3997 = v3996;
let v3998 = g_key("struct", v3997);
let v3999 = rt_lookup(p_t, v3998);
if (rt_eq(v3999, "")) {
g_error(p_t, "impl requires a record");
}
let v4001 = g_key("impl", v3991);
let v4002 = g_key(v4001, v3997);
let v4003 = v4002;
let v4004 = rt_lookup(p_t, v4003);
if (!rt_eq(v4004, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v4006 = rt_concat(v3997, "::");
let v4007 = v4006;
g_requireToken(p_t, "{");
let v4008 = g_scan(p_t, p_file, v4007, p_index, true);
let v4009 = v4008;
g_requireToken(p_t, "}");
let v4010 = rt_lookup(p_t, v3993);
let v4011 = rt_number(v4010);
let v4012 = v4011;
let v4013 = rt_sub(v4009, p_index);
if ((v4013!=v4012)) {
g_error(p_t, "wrong method count");
}
let v4015 = rt_dictionary();
let v4016 = v4015;
let v4017 = p_index;
while (true) {
if (!((v4017<v4009))) break;
let v4019 = rt_digits(v4017);
let v4020 = g_key("function", v4019);
let v4021 = rt_lookup(p_t, v4020);
let v4022 = v4021;
rt_put(v4016, v4022, "yes");
let v4023 = rt_add(v4017, 1n);
v4017 = v4023;
}
let v4024 = 0n;
while (true) {
if (!((v4024<v4012))) break;
let v4026 = rt_digits(v4024);
let v4027 = g_key(v3993, v4026);
let v4028 = rt_lookup(p_t, v4027);
let v4029 = v4028;
let v4030 = g_key(v3993, v4029);
let v4031 = v4030;
let v4032 = rt_concat(v4007, v4029);
let v4033 = v4032;
let v4034 = rt_lookup(v4016, v4033);
if (rt_eq(v4034, "")) {
let v4036 = rt_concat("missing interface method ", v4033);
g_error(p_t, v4036);
}
let v4037 = g_key("generic", v4033);
let v4038 = rt_lookup(p_t, v4037);
if (!rt_eq(v4038, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v4040 = g_key("arity", v4031);
let v4041 = rt_lookup(p_t, v4040);
let v4042 = v4041;
let v4043 = g_key("arity", v4033);
let v4044 = rt_lookup(p_t, v4043);
if (!rt_eq(v4044, v4042)) {
let v4046 = rt_concat("wrong parameter count for ", v4033);
g_error(p_t, v4046);
}
let v4047 = 0n;
while (true) {
let v4048 = rt_number(v4042);
if (!((v4047<v4048))) break;
let v4050 = g_parameterKind(p_t, v4031, v4047);
let v4051 = g_concreteSelf(v4050, v3997);
let v4052 = g_parameterKind(p_t, v4033, v4047);
g_same(p_t, v4051, v4052);
let v4053 = rt_add(v4047, 1n);
v4047 = v4053;
}
let v4054 = g_key("fn", v4031);
let v4055 = rt_lookup(p_t, v4054);
let v4056 = g_concreteSelf(v4055, v3997);
let v4057 = g_key("fn", v4033);
let v4058 = rt_lookup(p_t, v4057);
g_same(p_t, v4056, v4058);
let v4059 = rt_add(v4024, 1n);
v4024 = v4059;
}
rt_put(p_t, v4003, "yes");
return v4009;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v4062 = p_index;
while (true) {
let v4063 = g_peek(p_t);
let v4064 = !rt_eq(v4063, "");
if (v4064) {
let v4065 = p_inlineBody;
if (v4065) {
let v4066 = g_peek(p_t);
v4065 = rt_eq(v4066, "}"); }
v4064 = (!v4065); }
if (!(v4064)) break;
let v4068 = rt_eq(p_space, "");
if (v4068) {
let v4069 = g_accept(p_t, "interface");
v4068 = v4069; }
if (v4068) {
g_interfaceDecl(p_t);
}
else {
let v4071 = rt_eq(p_space, "");
if (v4071) {
let v4072 = g_accept(p_t, "impl");
v4071 = v4072; }
if (v4071) {
let v4074 = g_implementation(p_t, p_file, v4062);
v4062 = v4074;
}
else {
let v4075 = g_accept(p_t, "mod");
if (v4075) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v4078 = g_identifier(p_t);
let v4079 = v4078;
let v4080 = g_key("module", v4079);
let v4081 = rt_lookup(p_t, v4080);
if (!rt_eq(v4081, "")) {
g_error(p_t, "duplicate module");
}
let v4083 = g_key("module", v4079);
rt_put(p_t, v4083, "yes");
let v4084 = rt_concat(v4079, "::");
let v4085 = v4084;
let v4086 = g_accept(p_t, ";");
if (v4086) {
let v4088 = rt_lookup(p_t, "pos");
let v4089 = v4088;
let v4090 = g_sibling(p_file, v4079);
let v4091 = v4090;
let v4092 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v4092)) {
let v4094 = rt_concat(v4079, ".gran");
v4091 = v4094;
}
let v4095 = g_key("dependency", v4079);
let v4096 = rt_hasKey(p_t, v4095);
if (v4096) {
let v4098 = g_key("dependencyFile", v4079);
let v4099 = rt_lookup(p_t, v4098);
v4091 = v4099;
let v4100 = g_key("dependency", v4079);
let v4101 = rt_lookup(p_t, v4100);
g_lex(p_t, v4091, v4101);
}
else {
if (rt_eq(p_file, v4091)) {
g_error(p_t, "cannot import current file");
}
let v4104 = rt_hasKey(p_t, "compilerSources");
if (v4104) {
let v4106 = g_kit(p_t, v4091);
g_lex(p_t, v4091, v4106);
}
else {
let v4108 = rt_readText(v4091);
g_lex(p_t, v4091, v4108);
}
}
let v4109 = g_scan(p_t, v4091, v4085, v4062, false);
v4062 = v4109;
rt_put(p_t, "pos", v4089);
}
else {
g_requireToken(p_t, "{");
let v4111 = g_scan(p_t, p_file, v4085, v4062, true);
v4062 = v4111;
g_requireToken(p_t, "}");
}
}
else {
let v4112 = rt_eq(p_space, "");
if (v4112) {
let v4113 = g_accept(p_t, "enum");
v4112 = v4113; }
if (v4112) {
g_enumeration(p_t);
}
else {
let v4115 = g_accept(p_t, "struct");
if (v4115) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v4119 = g_accept(p_t, "async");
let v4120 = v4119;
g_requireToken(p_t, "fn");
let v4121 = g_identifier(p_t);
let v4122 = rt_concat(p_space, v4121);
let v4123 = v4122;
if (v4120) {
let v4125 = rt_lookup(p_t, "web");
if (rt_eq(v4125, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v4127 = g_key("async", v4123);
rt_put(p_t, v4127, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v4128 = rt_eq(v4123, "Some");
if (!v4128) {
v4128 = rt_eq(v4123, "None"); }
let v4129 = v4128;
if (!v4129) {
v4129 = rt_eq(v4123, "print"); }
let v4130 = v4129;
if (!v4130) {
v4130 = rt_eq(v4123, "Ok"); }
let v4131 = v4130;
if (!v4131) {
v4131 = rt_eq(v4123, "Err"); }
if (v4131) {
g_error(p_t, "reserved function name");
}
let v4133 = rt_digits(v4062);
let v4134 = rt_concat("module_fn_", v4133);
let v4135 = v4134;
if (rt_eq(p_space, "")) {
let v4137 = rt_concat("g_", v4123);
v4135 = v4137;
}
let v4138 = g_key("symbol", v4123);
rt_put(p_t, v4138, v4135);
let v4139 = g_key("space", v4123);
rt_put(p_t, v4139, p_space);
let v4140 = g_accept(p_t, "<");
let v4141 = v4140;
if (v4141) {
let v4143 = g_identifier(p_t);
let v4144 = v4143;
rt_put(p_t, "typeVar", v4144);
rt_put(p_t, "concrete", "Generic");
let v4145 = g_key("generic", v4123);
rt_put(p_t, v4145, v4144);
let v4146 = g_accept(p_t, ":");
if (v4146) {
let v4148 = g_identifier(p_t);
let v4149 = v4148;
let v4150 = g_key("interface", v4149);
let v4151 = rt_lookup(p_t, v4150);
if (rt_eq(v4151, "")) {
g_error(p_t, "unknown interface bound");
}
let v4153 = g_key("constraint", v4123);
rt_put(p_t, v4153, v4149);
}
g_requireToken(p_t, ">");
let v4154 = g_key("template", v4123);
let v4155 = rt_lookup(p_t, "pos");
rt_put(p_t, v4154, v4155);
}
let v4156 = g_signature(p_t, v4123);
let v4157 = v4156;
rt_put(p_t, "typeVar", "");
if (v4141) {
let v4159 = g_key("param", v4123);
let v4160 = g_key(v4159, "0");
let v4161 = rt_lookup(p_t, v4160);
let v4162 = v4161;
let v4163 = g_key("parameter", v4123);
let v4164 = g_key(v4163, v4162);
let v4165 = rt_lookup(p_t, v4164);
if (!rt_eq(v4165, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v4167 = rt_digits(v4062);
let v4168 = g_key("function", v4167);
rt_put(p_t, v4168, v4123);
let v4169 = g_key("header", v4123);
rt_put(p_t, v4169, v4157);
let v4170 = g_key("body", v4123);
let v4171 = rt_lookup(p_t, "pos");
rt_put(p_t, v4170, v4171);
let v4172 = g_native(p_t);
let v4173 = v4172;
if (v4173) {
v4173 = (!v4141); }
if (v4173) {
let v4175 = rt_lookup(p_t, "prototypes");
let v4176 = g_cat(v4175, v4157, ";\n");
rt_put(p_t, "prototypes", v4176);
}
let v4177 = rt_add(v4062, 1n);
v4062 = v4177;
g_requireToken(p_t, "{");
let v4178 = 1n;
while (true) {
if (!((v4178>0n))) break;
let v4180 = g_take(p_t);
let v4181 = v4180;
if (rt_eq(v4181, "{")) {
let v4183 = rt_add(v4178, 1n);
v4178 = v4183;
}
if (rt_eq(v4181, "}")) {
let v4185 = rt_sub(v4178, 1n);
v4178 = v4185;
}
}
}
}
}
}
}
}
return v4062;
}
function g_fresh(p_t) {
let v4188 = rt_lookup(p_t, "counter");
let v4189 = rt_number(v4188);
let v4190 = rt_add(v4189, 1n);
let v4191 = rt_digits(v4190);
let v4192 = v4191;
rt_put(p_t, "counter", v4192);
let v4193 = rt_concat("v", v4192);
return v4193;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v4196 = rt_lookup(p_t, "scope");
let v4197 = g_key(v4196, p_name);
let v4198 = v4197;
let v4199 = rt_lookup(p_t, v4198);
if (!rt_eq(v4199, "")) {
let v4201 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v4201);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v4198, p_code);
let v4203 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v4203, "")) {
let v4205 = rt_lookup(p_t, "scope");
let v4206 = g_key("visible", v4205);
let v4207 = v4206;
let v4208 = rt_lookup(p_t, v4207);
let v4209 = g_cat("[\"", p_name, "\"]:");
let v4210 = rt_concat(p_code, ",");
let v4211 = g_cat(v4208, v4209, v4210);
rt_put(p_t, v4207, v4211);
}
let v4212 = g_key("kind", p_code);
rt_put(p_t, v4212, p_k);
if (p_mutable) {
let v4214 = g_key("mut", p_code);
rt_put(p_t, v4214, "yes");
}
else {
let v4216 = g_key("mut", p_code);
rt_put(p_t, v4216, "");
}
}
function g_findBinding(p_t, p_name) {
let v4219 = rt_lookup(p_t, "scope");
let v4220 = v4219;
while (true) {
if (!(!rt_eq(v4220, ""))) break;
let v4222 = g_key(v4220, p_name);
let v4223 = rt_lookup(p_t, v4222);
let v4224 = v4223;
if (!rt_eq(v4224, "")) {
return v4224;
}
let v4226 = g_key("parent", v4220);
let v4227 = rt_lookup(p_t, v4226);
v4220 = v4227;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v4230 = g_findBinding(p_t, p_name);
let v4231 = v4230;
if (rt_eq(v4231, "")) {
let v4233 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v4233);
}
let v4234 = g_key("kind", v4231);
let v4235 = rt_lookup(p_t, v4234);
let v4236 = v4235;
let v4237 = g_x64(p_t);
let v4238 = v4237;
if (v4238) {
v4238 = rt_eq(v4231, "arg"); }
if (v4238) {
let v4240 = g_Expr("Int", "-16(%rbp)");
return v4240;
}
let v4241 = rt_lookup(p_t, "lambda");
let v4242 = !rt_eq(v4241, "");
if (v4242) {
v4242 = !rt_eq(v4231, "arg"); }
if (v4242) {
g_same(p_t, "Int", v4236);
let v4244 = rt_lookup(p_t, "captureCount");
let v4245 = v4244;
let v4246 = g_x64(p_t);
if (v4246) {
let v4248 = rt_lookup(p_t, "captures");
let v4249 = v4248;
if (!rt_eq(v4249, "")) {
let v4251 = rt_concat(v4249, ", ");
v4249 = v4251;
}
let v4252 = rt_concat(v4249, v4231);
rt_put(p_t, "captures", v4252);
let v4253 = rt_number(v4245);
let v4254 = rt_add(v4253, 1n);
let v4255 = rt_digits(v4254);
rt_put(p_t, "captureCount", v4255);
let v4256 = module_fn_29(p_t, "Int", v4245);
let v4257 = v4256;
let v4258 = rt_concat("-24(%rbp), ", v4257.m_code);
let v4259 = module_fn_41(p_t, "Int", "gran_index", v4258);
return v4259;
}
let v4260 = rt_lookup(p_t, "captures");
let v4261 = g_cat(v4260, ",", v4231);
rt_put(p_t, "captures", v4261);
let v4262 = rt_number(v4245);
let v4263 = rt_add(v4262, 1n);
let v4264 = rt_digits(v4263);
rt_put(p_t, "captureCount", v4264);
let v4265 = g_cat("env[", v4245, "]");
let v4266 = g_Expr(v4236, v4265);
return v4266;
}
let v4267 = g_Expr(v4236, v4231);
return v4267;
}
function g_storeTemp(p_t, p_k, p_code) {
let v4270 = g_x64(p_t);
if (v4270) {
g_error(p_t, "unsupported x64 expression");
}
let v4272 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4272, "")) {
let v4274 = g_Expr(p_k, p_code);
return v4274;
}
if (rt_eq(p_k, "Unit")) {
let v4276 = rt_concat(p_code, ";");
g_emit(p_t, v4276);
let v4277 = g_Expr("Unit", "");
return v4277;
}
let v4278 = g_fresh(p_t);
let v4279 = g_localSlot(p_t, p_k, v4278);
let v4280 = v4279;
let v4281 = g_declaration(p_t, p_k, v4280);
let v4282 = rt_concat(p_code, ";");
let v4283 = g_cat(v4281, " = ", v4282);
g_emit(p_t, v4283);
g_root(p_t, p_k, v4280);
let v4284 = g_Expr(p_k, v4280);
return v4284;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v4287 = g_native(p_t);
if (v4287) {
let v4289 = g_typename(p_k);
let v4290 = g_cat("(", v4289, "){");
let v4291 = v4290;
if (p_ok) {
let v4293 = rt_concat(v4291, ".ok=true,.val=");
let v4294 = g_cat(v4293, p_value, "}");
return v4294;
}
let v4295 = rt_concat(v4291, ".ok=false,.err=");
let v4296 = g_cat(v4295, p_value, "}");
return v4296;
}
if (p_ok) {
let v4298 = g_cat("({ok:true,val:", p_value, "})");
return v4298;
}
let v4299 = g_cat("({ok:false,err:", p_value, "})");
return v4299;
}
function g_specialize(p_t, p_name, p_k) {
let v4302 = g_key("generic", p_name);
let v4303 = rt_lookup(p_t, v4302);
let v4304 = v4303;
if (rt_eq(v4304, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v4307 = g_key("constraint", p_name);
let v4308 = rt_lookup(p_t, v4307);
let v4309 = v4308;
let v4310 = !rt_eq(v4309, "");
if (v4310) {
let v4311 = g_key("impl", v4309);
let v4312 = g_key(v4311, p_k);
let v4313 = rt_lookup(p_t, v4312);
v4310 = rt_eq(v4313, ""); }
if (v4310) {
let v4315 = g_cat(p_k, " does not implement ", v4309);
g_error(p_t, v4315);
}
let v4316 = g_key(p_name, p_k);
let v4317 = v4316;
let v4318 = g_key("fn", v4317);
let v4319 = rt_lookup(p_t, v4318);
if (!rt_eq(v4319, "")) {
return v4317;
}
let v4321 = rt_lookup(p_t, "count");
let v4322 = v4321;
let v4323 = rt_lookup(p_t, "pos");
let v4324 = v4323;
let v4325 = rt_lookup(p_t, "typeVar");
let v4326 = v4325;
let v4327 = rt_lookup(p_t, "concrete");
let v4328 = v4327;
rt_put(p_t, "typeVar", v4304);
rt_put(p_t, "concrete", p_k);
let v4329 = g_key("template", p_name);
let v4330 = rt_lookup(p_t, v4329);
rt_put(p_t, "pos", v4330);
let v4331 = g_key("symbol", v4317);
let v4332 = rt_concat("instance_", v4322);
rt_put(p_t, v4331, v4332);
let v4333 = g_key("async", v4317);
let v4334 = g_key("async", p_name);
let v4335 = rt_lookup(p_t, v4334);
rt_put(p_t, v4333, v4335);
let v4336 = g_signature(p_t, v4317);
let v4337 = v4336;
let v4338 = g_key("function", v4322);
rt_put(p_t, v4338, v4317);
let v4339 = g_key("header", v4317);
rt_put(p_t, v4339, v4337);
let v4340 = g_key("body", v4317);
let v4341 = rt_lookup(p_t, "pos");
rt_put(p_t, v4340, v4341);
let v4342 = g_key("space", v4317);
let v4343 = g_key("space", p_name);
let v4344 = rt_lookup(p_t, v4343);
rt_put(p_t, v4342, v4344);
let v4345 = g_key("substitution", v4317);
rt_put(p_t, v4345, v4304);
let v4346 = g_key("actual", v4317);
rt_put(p_t, v4346, p_k);
let v4347 = rt_number(v4322);
let v4348 = rt_add(v4347, 1n);
let v4349 = rt_digits(v4348);
rt_put(p_t, "count", v4349);
let v4350 = g_native(p_t);
if (v4350) {
let v4352 = rt_lookup(p_t, "prototypes");
let v4353 = g_cat(v4352, v4337, ";\n");
rt_put(p_t, "prototypes", v4353);
}
rt_put(p_t, "typeVar", v4326);
rt_put(p_t, "concrete", v4328);
rt_put(p_t, "pos", v4324);
return v4317;
}
function g_showTypes(p_types) {
let v4356 = rt_dictionary();
let v4357 = v4356;
let v4358 = 0n;
let v4359 = 0n;
while (true) {
let v4360 = rt_bytes(p_types);
if (!((v4359<v4360))) break;
let v4362 = rt_byteAt(p_types, v4359);
if ((v4362==58n)) {
if ((v4358!=0n)) {
rt_pushText(v4357, ", ");
}
let v4365 = rt_cut(p_types, v4358, v4359);
rt_pushText(v4357, v4365);
let v4366 = rt_add(v4359, 1n);
v4358 = v4366;
}
let v4367 = rt_add(v4359, 1n);
v4359 = v4367;
}
let v4368 = rt_finish(v4357);
let v4369 = g_cat("(", v4368, ")");
return v4369;
}
function g_arithmeticBody(p_t, p_name, p_param) {
let v4372 = g_key("body", p_name);
let v4373 = rt_lookup(p_t, v4372);
let v4374 = v4373;
let v4375 = rt_eq(v4374, "");
if (!v4375) {
v4375 = rt_eq(p_param, ""); }
if (v4375) {
return false;
}
let v4377 = rt_number(v4374);
let v4378 = rt_add(v4377, 1n);
let v4379 = v4378;
let v4380 = rt_digits(v4379);
let v4381 = rt_lookup(p_t, v4380);
if (!rt_eq(v4381, "return")) {
return false;
}
let v4383 = rt_add(v4379, 1n);
let v4384 = v4383;
while (true) {
let v4385 = rt_add(v4379, 14n);
if (!((v4384<v4385))) break;
let v4387 = rt_digits(v4384);
let v4388 = rt_lookup(p_t, v4387);
let v4389 = v4388;
if (rt_eq(v4389, ";")) {
let v4391 = rt_add(v4384, 1n);
let v4392 = rt_digits(v4391);
let v4393 = rt_lookup(p_t, v4392);
return rt_eq(v4393, "}");
}
let v4394 = !rt_eq(v4389, p_param);
if (v4394) {
v4394 = !rt_eq(v4389, "+"); }
let v4395 = v4394;
if (v4395) {
v4395 = !rt_eq(v4389, "-"); }
let v4396 = v4395;
if (v4396) {
v4396 = !rt_eq(v4389, "*"); }
let v4397 = v4396;
if (v4397) {
v4397 = !rt_eq(v4389, "/"); }
let v4398 = v4397;
if (v4398) {
v4398 = !rt_eq(v4389, "%"); }
if (v4398) {
let v4400 = rt_bytes(v4389);
if ((v4400==0n)) {
return false;
}
let v4402 = 0n;
while (true) {
let v4403 = rt_bytes(v4389);
if (!((v4402<v4403))) break;
let v4405 = rt_byteAt(v4389, v4402);
let v4406 = (v4405<48n);
if (!v4406) {
let v4407 = rt_byteAt(v4389, v4402);
v4406 = (v4407>57n); }
if (v4406) {
return false;
}
let v4409 = rt_add(v4402, 1n);
v4402 = v4409;
}
}
let v4410 = rt_add(v4384, 1n);
v4384 = v4410;
}
return false;
}
function g_inlineArithmetic(p_t, p_name, p_param, p_value) {
let v4413 = rt_lookup(p_t, "pos");
let v4414 = v4413;
let v4415 = rt_lookup(p_t, "scope");
let v4416 = v4415;
let v4417 = g_key("mut", p_value);
let v4418 = rt_lookup(p_t, v4417);
let v4419 = v4418;
let v4420 = g_fresh(p_t);
rt_put(p_t, "scope", v4420);
g_bind(p_t, p_param, "Int", p_value, false);
let v4421 = g_key("body", p_name);
let v4422 = rt_lookup(p_t, v4421);
let v4423 = rt_number(v4422);
let v4424 = rt_add(v4423, 2n);
let v4425 = rt_digits(v4424);
rt_put(p_t, "pos", v4425);
let v4426 = g_expression(p_t, 1n);
let v4427 = v4426;
rt_put(p_t, "pos", v4414);
rt_put(p_t, "scope", v4416);
let v4428 = g_key("mut", p_value);
rt_put(p_t, v4428, v4419);
return v4427;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v4431 = "";
let v4432 = "";
let v4433 = p_receiver.m_kind;
if (!rt_eq(v4433, "")) {
let v4435 = rt_concat(v4433, ":");
v4431 = v4435;
v4432 = p_receiver.m_code;
}
let v4436 = "";
let v4437 = g_accept(p_t, ")");
if ((!v4437)) {
let v4439 = true;
while (true) {
if (!(v4439)) break;
let v4441 = g_expression(p_t, 1n);
let v4442 = v4441;
if (!rt_eq(v4433, "")) {
v4436 = v4442.m_code;
}
if (rt_eq(v4442.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v4433, "")) {
v4433 = v4442.m_kind;
}
if (!rt_eq(v4432, "")) {
let v4447 = rt_concat(v4432, ", ");
v4432 = v4447;
}
let v4448 = rt_concat(v4432, v4442.m_code);
v4432 = v4448;
let v4449 = g_cat(v4431, v4442.m_kind, ":");
v4431 = v4449;
let v4450 = g_accept(p_t, ",");
v4439 = v4450;
}
g_requireToken(p_t, ")");
}
let v4451 = g_parsingTemplate(p_t);
if (v4451) {
let v4453 = g_Expr("Generic", "");
return v4453;
}
let v4454 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4454, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v4456 = g_findBinding(p_t, p_original);
let v4457 = v4456;
let v4458 = !rt_eq(v4457, "");
if (v4458) {
let v4459 = g_key("kind", v4457);
let v4460 = rt_lookup(p_t, v4459);
v4458 = rt_eq(v4460, "IntFn"); }
if (v4458) {
g_same(p_t, "Int:", v4431);
let v4462 = g_x64(p_t);
if (v4462) {
let v4464 = g_cat(v4457, ", ", v4432);
let v4465 = module_fn_41(p_t, "Int", "gran_apply", v4464);
return v4465;
}
let v4466 = g_cat("rt_apply(", v4457, ", ");
let v4467 = g_cat(v4466, v4432, ")");
let v4468 = g_storeTemp(p_t, "Int", v4467);
return v4468;
}
if (rt_eq(p_original, "Some")) {
let v4470 = rt_eq(v4433, "");
if (!v4470) {
let v4471 = rt_concat(v4433, ":");
v4470 = !rt_eq(v4431, v4471); }
if (v4470) {
g_error(p_t, "Some expects one value");
}
let v4473 = g_optionKind(p_t, v4433);
let v4474 = v4473;
let v4475 = g_x64(p_t);
if (v4475) {
let v4477 = module_fn_46(p_t, v4474, v4433, v4432, true);
return v4477;
}
let v4478 = g_variant(p_t, v4474, true, v4432);
let v4479 = g_storeTemp(p_t, v4474, v4478);
return v4479;
}
let v4480 = rt_lookup(p_t, "web");
let v4481 = rt_eq(v4480, "yes");
if (v4481) {
let v4482 = rt_eq(p_original, "ui::decode");
if (!v4482) {
v4482 = rt_eq(p_original, "ui::post"); }
let v4483 = v4482;
if (!v4483) {
v4483 = rt_eq(p_original, "ui::int"); }
v4481 = v4483; }
if (v4481) {
let v4485 = rt_concat("Res_", v4433);
let v4486 = v4485;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v4431);
rt_put(p_t, "payload:Res_Int", "Int");
let v4488 = g_cat("rt_wireInt(", v4432, ")");
let v4489 = g_storeTemp(p_t, "Res_Int", v4488);
return v4489;
}
let v4490 = g_key("wire", v4433);
let v4491 = rt_lookup(p_t, v4490);
let v4492 = v4491;
if (rt_eq(v4492, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v4494 = g_cat(v4492, ", ", v4432);
let v4495 = v4494;
if (rt_eq(p_original, "ui::post")) {
let v4497 = rt_concat(v4433, ":Str:Str:");
g_same(p_t, v4497, v4431);
let v4498 = g_cat("rt_wirePost(", v4495, ")");
let v4499 = g_storeTemp(p_t, "Unit", v4498);
return v4499;
}
let v4500 = rt_concat(v4433, ":Str:");
g_same(p_t, v4500, v4431);
let v4501 = g_key("payload", v4486);
rt_put(p_t, v4501, v4433);
let v4502 = g_cat("rt_wireDecode(", v4495, ")");
let v4503 = g_storeTemp(p_t, v4486, v4502);
return v4503;
}
let v4504 = g_key("element", v4433);
let v4505 = rt_lookup(p_t, v4504);
let v4506 = v4505;
let v4507 = !rt_eq(v4506, "");
if (v4507) {
let v4508 = rt_eq(p_original, "len");
if (!v4508) {
v4508 = rt_eq(p_original, "append"); }
let v4509 = v4508;
if (!v4509) {
v4509 = rt_eq(p_original, "index"); }
v4507 = v4509; }
if (v4507) {
if (rt_eq(p_original, "len")) {
let v4512 = rt_concat(v4433, ":");
g_same(p_t, v4512, v4431);
let v4513 = g_x64(p_t);
if (v4513) {
let v4515 = module_fn_41(p_t, "Int", "gran_len", v4432);
return v4515;
}
let v4516 = g_native(p_t);
if (v4516) {
let v4518 = rt_concat(v4432, ".size");
let v4519 = g_Expr("Int", v4518);
return v4519;
}
let v4520 = g_cat("rt_len(", v4432, ")");
let v4521 = g_storeTemp(p_t, "Int", v4520);
return v4521;
}
if (rt_eq(p_original, "index")) {
let v4523 = rt_concat(v4433, ":Int:");
g_same(p_t, v4523, v4431);
let v4524 = g_x64(p_t);
if (v4524) {
let v4526 = module_fn_41(p_t, v4506, "gran_index", v4432);
return v4526;
}
let v4527 = g_vectorIndex(p_t, v4506, v4432);
return v4527;
}
let v4528 = rt_concat(v4506, ":");
let v4529 = g_cat(v4433, ":", v4528);
g_same(p_t, v4529, v4431);
let v4530 = g_x64(p_t);
if (v4530) {
let v4532 = module_fn_41(p_t, v4433, "gran_append", v4432);
return v4532;
}
let v4533 = g_native(p_t);
if ((!v4533)) {
let v4535 = g_cat("rt_append(", v4432, ")");
let v4536 = g_storeTemp(p_t, v4433, v4535);
return v4536;
}
let v4537 = rt_bytes(v4432);
let v4538 = rt_bytes(v4436);
let v4539 = rt_sub(v4537, v4538);
let v4540 = rt_sub(v4539, 2n);
let v4541 = rt_cut(v4432, 0n, v4540);
let v4542 = v4541;
let v4543 = g_typename(v4506);
let v4544 = g_cat("(", v4543, "[]){");
let v4545 = v4544;
let v4546 = g_cat("rt_extend(", v4542, ", ");
let v4547 = rt_concat(v4436, "})");
let v4548 = g_cat(v4546, v4545, v4547);
let v4549 = g_storeTemp(p_t, v4433, v4548);
return v4549;
}
let v4550 = g_specialize(p_t, p_original, v4433);
let v4551 = v4550;
let v4552 = rt_eq(v4551, "Ok");
if (!v4552) {
v4552 = rt_eq(v4551, "Err"); }
if (v4552) {
let v4554 = rt_lookup(p_t, "return");
let v4555 = v4554;
let v4556 = g_key("payload", v4555);
let v4557 = rt_lookup(p_t, v4556);
let v4558 = v4557;
if (rt_eq(v4558, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v4551, "Ok")) {
let v4561 = rt_concat(v4558, ":");
g_same(p_t, v4561, v4431);
}
else {
g_same(p_t, "Str:", v4431);
}
let v4563 = g_x64(p_t);
if (v4563) {
let v4565 = module_fn_46(p_t, v4555, v4433, v4432, rt_eq(v4551, "Ok"));
return v4565;
}
let v4566 = g_variant(p_t, v4555, rt_eq(v4551, "Ok"), v4432);
let v4567 = g_storeTemp(p_t, v4555, v4566);
return v4567;
}
if (rt_eq(v4551, "print")) {
let v4569 = !rt_eq(v4431, "F32:");
if (v4569) {
v4569 = !rt_eq(v4431, "F64:"); }
let v4570 = v4569;
if (v4570) {
v4570 = !rt_eq(v4431, "Int:"); }
let v4571 = v4570;
if (v4571) {
v4571 = !rt_eq(v4431, "UInt:"); }
let v4572 = v4571;
if (v4572) {
v4572 = !rt_eq(v4431, "Byte:"); }
let v4573 = v4572;
if (v4573) {
v4573 = !rt_eq(v4431, "Str:"); }
let v4574 = v4573;
if (v4574) {
v4574 = !rt_eq(v4431, "Bool:"); }
if (v4574) {
g_error(p_t, "print expects one scalar");
}
let v4576 = "rt_printStr";
if (rt_eq(v4431, "Int:")) {
v4576 = "rt_printInt";
}
let v4578 = rt_eq(v4431, "UInt:");
if (!v4578) {
v4578 = rt_eq(v4431, "Byte:"); }
if (v4578) {
v4576 = "rt_printUInt";
}
if (rt_eq(v4431, "Bool:")) {
v4576 = "rt_printBool";
}
if (rt_eq(v4431, "F32:")) {
v4576 = "rt_printF32";
}
if (rt_eq(v4431, "F64:")) {
v4576 = "rt_printF64";
}
let v4583 = g_x64(p_t);
if (v4583) {
let v4585 = rt_bytes(v4576);
let v4586 = rt_cut(v4576, 3n, v4585);
let v4587 = rt_concat("gran_", v4586);
let v4588 = module_fn_41(p_t, "Unit", v4587, v4432);
return v4588;
}
let v4589 = rt_concat(v4432, ")");
let v4590 = g_cat(v4576, "(", v4589);
let v4591 = g_storeTemp(p_t, "Unit", v4590);
return v4591;
}
let v4592 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v4592, "")) {
let v4594 = rt_eq(v4551, "tasks::sleep");
if (!v4594) {
v4594 = rt_eq(v4551, "tasks::yield_now"); }
if (v4594) {
let v4596 = "rt_taskYield";
if (rt_eq(v4551, "tasks::sleep")) {
g_same(p_t, "Int:", v4431);
v4596 = "rt_taskSleep";
}
else {
g_same(p_t, "", v4431);
}
let v4599 = g_x64(p_t);
if (v4599) {
let v4601 = g_taskKind(p_t, "Unit");
let v4602 = rt_bytes(v4596);
let v4603 = rt_cut(v4596, 3n, v4602);
let v4604 = rt_concat("gran_", v4603);
let v4605 = module_fn_41(p_t, v4601, v4604, v4432);
return v4605;
}
let v4606 = g_taskKind(p_t, "Unit");
let v4607 = rt_concat(v4432, ")");
let v4608 = g_cat(v4596, "(", v4607);
let v4609 = g_storeTemp(p_t, v4606, v4608);
return v4609;
}
let v4610 = rt_eq(v4551, "tasks::cancel");
if (!v4610) {
v4610 = rt_eq(v4551, "tasks::cancelled"); }
if (v4610) {
g_same(p_t, "Task_Unit:", v4431);
let v4612 = g_x64(p_t);
if (v4612) {
if (rt_eq(v4551, "tasks::cancel")) {
let v4615 = module_fn_41(p_t, "Bool", "gran_taskCancel", v4432);
return v4615;
}
let v4616 = module_fn_41(p_t, "Bool", "gran_taskCancelled", v4432);
return v4616;
}
if (rt_eq(v4551, "tasks::cancel")) {
let v4618 = g_cat("rt_taskCancel(", v4432, ")");
let v4619 = g_storeTemp(p_t, "Bool", v4618);
return v4619;
}
let v4620 = g_cat("rt_taskCancelled(", v4432, ")");
let v4621 = g_storeTemp(p_t, "Bool", v4620);
return v4621;
}
if (rt_eq(v4551, "tasks::ready")) {
let v4623 = g_isTask(v4433);
let v4624 = (!v4623);
if (!v4624) {
let v4625 = rt_concat(v4433, ":");
v4624 = !rt_eq(v4431, v4625); }
if (v4624) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v4627 = g_x64(p_t);
if (v4627) {
let v4629 = module_fn_41(p_t, "Bool", "gran_taskReady", v4432);
return v4629;
}
let v4630 = g_cat("rt_taskReady(", v4432, ")");
let v4631 = g_storeTemp(p_t, "Bool", v4630);
return v4631;
}
}
let v4632 = g_key("fn", v4551);
let v4633 = rt_lookup(p_t, v4632);
let v4634 = v4633;
if (rt_eq(v4634, "")) {
let v4636 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v4636);
}
let v4637 = g_key("async", v4551);
let v4638 = rt_lookup(p_t, v4637);
if (!rt_eq(v4638, "")) {
let v4640 = g_taskKind(p_t, v4634);
v4634 = v4640;
}
let v4641 = g_key("params", v4551);
let v4642 = rt_lookup(p_t, v4641);
let v4643 = v4642;
if (!rt_eq(v4643, v4431)) {
let v4645 = g_showTypes(v4643);
let v4646 = rt_concat("expected ", v4645);
let v4647 = g_showTypes(v4431);
let v4648 = g_cat(v4646, ", got ", v4647);
g_errorAt(p_t, p_token, v4648);
}
let v4649 = g_key("symbol", v4551);
let v4650 = rt_lookup(p_t, v4649);
let v4651 = v4650;
if (rt_eq(v4651, "")) {
let v4653 = rt_concat("g_", v4551);
v4651 = v4653;
}
let v4654 = g_key("builtin", v4551);
let v4655 = rt_lookup(p_t, v4654);
if (!rt_eq(v4655, "")) {
let v4657 = rt_bytes(v4551);
let v4658 = (v4657>=4n);
if (v4658) {
let v4659 = rt_cut(v4551, 0n, 4n);
v4658 = rt_eq(v4659, "host"); }
if (v4658) {
rt_put(p_t, "io", "yes");
if (rt_eq(v4551, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v4662 = rt_eq(v4551, "hostListen");
if (!v4662) {
v4662 = rt_eq(v4551, "hostPoll"); }
let v4663 = v4662;
if (!v4663) {
v4663 = rt_eq(v4551, "hostReply"); }
let v4664 = v4663;
if (!v4664) {
v4664 = rt_eq(v4551, "hostStop"); }
let v4665 = v4664;
if (!v4665) {
v4665 = rt_eq(v4551, "hostChannel"); }
if (v4665) {
rt_put(p_t, "serverHost", "yes");
}
let v4667 = rt_eq(v4551, "hostLaunch");
if (!v4667) {
v4667 = rt_eq(v4551, "hostJob"); }
let v4668 = v4667;
if (!v4668) {
v4668 = rt_eq(v4551, "hostSleep"); }
if (v4668) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v4551, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v4551, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v4672 = rt_eq(v4551, "hostRedis");
if (!v4672) {
v4672 = rt_eq(v4551, "hostRedisStart"); }
let v4673 = v4672;
if (!v4673) {
v4673 = rt_eq(v4551, "hostRedisPoll"); }
if (v4673) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v4551, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v4676 = rt_eq(v4551, "hostDownload");
if (!v4676) {
v4676 = rt_eq(v4551, "hostReceive"); }
if (v4676) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v4551, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v4679 = rt_eq(v4551, "hostStream");
if (!v4679) {
v4679 = rt_eq(v4551, "hostChunk"); }
let v4680 = v4679;
if (!v4680) {
v4680 = rt_eq(v4551, "hostSend"); }
if (v4680) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v4682 = rt_concat("rt_", v4551);
v4651 = v4682;
let v4683 = rt_bytes(v4551);
let v4684 = (v4683>4n);
if (v4684) {
let v4685 = rt_cut(v4551, 0n, 4n);
v4684 = rt_eq(v4685, "ui::"); }
if (v4684) {
let v4687 = rt_bytes(v4551);
let v4688 = rt_cut(v4551, 4n, v4687);
let v4689 = rt_concat("ui.", v4688);
v4651 = v4689;
}
}
let v4690 = g_x64(p_t);
if (v4690) {
let v4692 = rt_hasKey(p_t, "freestanding");
if (v4692) {
let v4694 = rt_eq(v4551, "lists::sorted");
if (v4694) {
let v4695 = rt_hasKey(p_t, "standardLists");
v4694 = v4695; }
if (v4694) {
v4651 = "gran_sortedInts";
}
let v4697 = rt_eq(v4634, "Int");
if (v4697) {
v4697 = rt_eq(v4431, "Int:"); }
let v4698 = v4697;
if (v4698) {
let v4699 = rt_lookup(p_t, "suspends");
v4698 = rt_eq(v4699, ""); }
let v4700 = v4698;
if (v4700) {
let v4701 = rt_lookup(p_t, "lambda");
v4700 = rt_eq(v4701, ""); }
if (v4700) {
let v4703 = g_key("param", v4551);
let v4704 = g_key(v4703, "0");
let v4705 = rt_lookup(p_t, v4704);
let v4706 = v4705;
let v4707 = g_arithmeticBody(p_t, v4551, v4706);
if (v4707) {
let v4709 = g_inlineArithmetic(p_t, v4551, v4706, v4432);
return v4709;
}
}
}
if (rt_eq(v4551, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v4551, "runtimeFree")) {
let v4712 = rt_hasKey(p_t, "freestanding");
if (v4712) {
let v4714 = module_fn_29(p_t, "Bool", "true");
return v4714;
}
let v4715 = module_fn_29(p_t, "Bool", "false");
return v4715;
}
let v4716 = g_key("struct", v4551);
let v4717 = rt_lookup(p_t, v4716);
if (!rt_eq(v4717, "")) {
let v4719 = module_fn_42(p_t, v4551, v4432);
return v4719;
}
let v4720 = g_key("builtin", v4551);
let v4721 = rt_lookup(p_t, v4720);
if (!rt_eq(v4721, "")) {
let v4723 = rt_concat("gran_", v4551);
v4651 = v4723;
}
let v4724 = module_fn_41(p_t, v4634, v4651, v4432);
return v4724;
}
let v4725 = g_native(p_t);
let v4726 = v4725;
if (v4726) {
let v4727 = g_key("struct", v4551);
let v4728 = rt_lookup(p_t, v4727);
v4726 = !rt_eq(v4728, ""); }
if (v4726) {
let v4730 = g_cat("(R_", v4551, "){");
let v4731 = g_cat(v4730, v4432, "}");
let v4732 = g_storeTemp(p_t, v4634, v4731);
return v4732;
}
let v4733 = rt_concat(v4432, ")");
let v4734 = g_cat(v4651, "(", v4733);
let v4735 = g_storeTemp(p_t, v4634, v4734);
return v4735;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v4738 = g_native(p_t);
if ((!v4738)) {
let v4740 = g_cat("rt_index(", p_values, ")");
let v4741 = g_storeTemp(p_t, p_elem, v4740);
return v4741;
}
let v4742 = g_typename(p_elem);
let v4743 = g_cat("*(", v4742, " *)rt_element(");
let v4744 = g_cat(v4743, p_values, ")");
let v4745 = g_storeTemp(p_t, p_elem, v4744);
return v4745;
}
function g_listLiteral(p_t) {
let v4748 = rt_lookup(p_t, "hint");
let v4749 = g_key("element", v4748);
let v4750 = rt_lookup(p_t, v4749);
let v4751 = v4750;
rt_put(p_t, "hint", "");
let v4752 = "";
let v4753 = 0n;
let v4754 = true;
while (true) {
let v4755 = v4754;
if (v4755) {
let v4756 = g_peek(p_t);
v4755 = !rt_eq(v4756, "]"); }
if (!(v4755)) break;
let v4758 = g_expression(p_t, 1n);
let v4759 = v4758;
if (rt_eq(v4751, "")) {
v4751 = v4759.m_kind;
}
g_same(p_t, v4751, v4759.m_kind);
if ((v4753>0n)) {
let v4762 = rt_concat(v4752, ", ");
v4752 = v4762;
}
let v4763 = rt_concat(v4752, v4759.m_code);
v4752 = v4763;
let v4764 = rt_add(v4753, 1n);
v4753 = v4764;
let v4765 = g_accept(p_t, ",");
v4754 = v4765;
}
g_requireToken(p_t, "]");
if (rt_eq(v4751, "")) {
v4751 = "Int";
}
let v4767 = g_listKind(p_t, v4751);
let v4768 = v4767;
let v4769 = g_x64(p_t);
if (v4769) {
let v4771 = module_fn_45(p_t, v4752, v4768, v4751);
return v4771;
}
let v4772 = g_native(p_t);
if ((!v4772)) {
let v4774 = g_cat("[", v4752, "]");
let v4775 = g_storeTemp(p_t, v4768, v4774);
return v4775;
}
if (!rt_eq(v4751, "Int")) {
let v4777 = "NULL";
let v4778 = g_managed(v4751);
if (v4778) {
let v4780 = g_typename(v4751);
let v4781 = rt_concat("rt_trace_", v4780);
v4777 = v4781;
}
let v4782 = "NULL";
if ((v4753>0n)) {
let v4784 = g_typename(v4751);
let v4785 = g_cat("(", v4784, "[]){");
let v4786 = g_cat(v4785, v4752, "}");
v4782 = v4786;
}
let v4787 = g_typename(v4751);
let v4788 = g_cat("sizeof(", v4787, "), ");
let v4789 = v4788;
let v4790 = rt_digits(v4753);
let v4791 = g_cat(v4790, ", ", v4789);
let v4792 = g_cat(v4782, ", ", v4791);
let v4793 = v4792;
let v4794 = rt_concat(v4777, ")");
let v4795 = g_cat("rt_vector(", v4793, v4794);
let v4796 = g_storeTemp(p_t, v4768, v4795);
return v4796;
}
if ((v4753==0n)) {
let v4798 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v4798;
}
let v4799 = g_cat("rt_list((Int[]){", v4752, "}, ");
let v4800 = v4799;
let v4801 = rt_digits(v4753);
let v4802 = g_cat(v4800, v4801, ")");
let v4803 = g_storeTemp(p_t, "Ints", v4802);
return v4803;
}
function g_quoteToken(p_t, p_word) {
let v4806 = g_native(p_t);
let v4807 = v4806;
let v4808 = rt_lookup(p_t, "web");
let v4809 = rt_eq(v4808, "yes");
let v4810 = (!v4807);
if (v4810) {
v4810 = (!v4809); }
if (v4810) {
return p_word;
}
let v4812 = rt_dictionary();
let v4813 = v4812;
let v4814 = 0n;
let v4815 = 0n;
while (true) {
let v4816 = rt_bytes(p_word);
if (!((v4815<v4816))) break;
let v4818 = rt_byteAt(p_word, v4815);
let v4819 = v4818;
let v4820 = v4807;
if (v4820) {
v4820 = (v4819==63n); }
let v4821 = v4820;
if (!v4821) {
let v4822 = v4809;
if (v4822) {
v4822 = (v4819==60n); }
v4821 = v4822; }
if (v4821) {
let v4824 = rt_cut(p_word, v4814, v4815);
rt_pushText(v4813, v4824);
if (v4807) {
rt_pushText(v4813, "\\?");
}
else {
rt_pushText(v4813, "\\x3c");
}
let v4827 = rt_add(v4815, 1n);
v4814 = v4827;
}
let v4828 = rt_add(v4815, 1n);
v4815 = v4828;
}
let v4829 = rt_cut(p_word, v4814, v4815);
rt_pushText(v4813, v4829);
let v4830 = rt_finish(v4813);
return v4830;
}
function g_suspend(p_t, p_job) {
let v4833 = rt_lookup(p_t, "suspends");
if (rt_eq(v4833, "")) {
g_error(p_t, "await requires async fn");
}
let v4835 = g_parsingTemplate(p_t);
if (v4835) {
let v4837 = g_Expr("Generic", "");
return v4837;
}
let v4838 = g_key("joined", p_job.m_kind);
let v4839 = rt_lookup(p_t, v4838);
let v4840 = v4839;
if (rt_eq(v4840, "")) {
g_error(p_t, "await expects a Task");
}
let v4842 = g_x64(p_t);
if (v4842) {
let v4844 = module_fn_37(p_t, p_job, v4840);
return v4844;
}
let v4845 = g_native(p_t);
if ((!v4845)) {
let v4847 = g_cat("(yield ", p_job.m_code, ")");
let v4848 = g_storeTemp(p_t, v4840, v4847);
return v4848;
}
let v4849 = rt_lookup(p_t, "counter");
let v4850 = rt_number(v4849);
let v4851 = rt_add(v4850, 1n);
let v4852 = rt_digits(v4851);
let v4853 = v4852;
rt_put(p_t, "counter", v4853);
let v4854 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v4854);
let v4855 = g_cat("self->pc = ", v4853, "; return; case ");
let v4856 = g_cat(v4855, v4853, ":;");
g_emit(p_t, v4856);
let v4857 = g_Expr("Unit", "");
let v4858 = v4857;
if (!rt_eq(v4840, "Unit")) {
let v4860 = g_typename(v4840);
let v4861 = g_cat("*(", v4860, " *)self->wait->value");
let v4862 = g_storeTemp(p_t, v4840, v4861);
v4858 = v4862;
}
g_emit(p_t, "self->wait = NULL;");
return v4858;
}
function g_closure(p_t) {
let v4865 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4865, "")) {
g_error(p_t, "nested closure");
}
let v4867 = g_identifier(p_t);
let v4868 = v4867;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v4869 = g_fresh(p_t);
let v4870 = v4869;
let v4871 = rt_lookup(p_t, "scope");
let v4872 = v4871;
let v4873 = g_key("parent", v4870);
rt_put(p_t, v4873, v4872);
rt_put(p_t, "scope", v4870);
g_bind(p_t, v4868, "Int", "arg", false);
rt_put(p_t, "lambda", v4870);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v4874 = g_x64(p_t);
if (v4874) {
module_fn_49(p_t, v4870);
}
let v4876 = g_expression(p_t, 1n);
let v4877 = v4876;
g_same(p_t, "Int", v4877.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v4872);
let v4878 = rt_lookup(p_t, "captures");
let v4879 = v4878;
let v4880 = g_x64(p_t);
if (v4880) {
let v4882 = module_fn_50(p_t, v4870, v4877.m_code, v4879);
return v4882;
}
let v4883 = g_native(p_t);
if ((!v4883)) {
let v4885 = g_cat("((env)=>arg=>", v4877.m_code, ")([");
let v4886 = v4885;
let v4887 = g_cat(v4886, v4879, "])");
let v4888 = g_storeTemp(p_t, "IntFn", v4887);
return v4888;
}
let v4889 = rt_concat("lambda_", v4870);
let v4890 = v4889;
let v4891 = g_cat("static Int ", v4890, "(Int arg, const Int *env) { (void)env; return ");
let v4892 = v4891;
let v4893 = g_cat(v4892, v4877.m_code, "; }");
g_declareType(p_t, v4893);
let v4894 = g_cat("rt_closure(", v4890, ",(Int[]){");
let v4895 = g_cat(v4894, v4879, "},sizeof(Int)*");
let v4896 = v4895;
let v4897 = rt_lookup(p_t, "captureCount");
let v4898 = g_cat(v4896, v4897, ")");
let v4899 = g_storeTemp(p_t, "IntFn", v4898);
return v4899;
}
function g_interpolate(p_t, p_raw) {
let v4902 = 1n;
let v4903 = v4902;
let v4904 = "\"\"";
while (true) {
let v4905 = rt_bytes(p_raw);
let v4906 = rt_sub(v4905, 1n);
if (!((v4902<v4906))) break;
let v4908 = rt_byteAt(p_raw, v4902);
if ((v4908==123n)) {
let v4910 = rt_cut(p_raw, v4903, v4902);
let v4911 = g_cat("\"", v4910, "\"");
let v4912 = g_quoteToken(p_t, v4911);
let v4913 = v4912;
let v4914 = g_cat("rt_concat(", v4904, ",");
let v4915 = g_cat(v4914, v4913, ")");
v4904 = v4915;
let v4916 = rt_add(v4902, 1n);
v4902 = v4916;
let v4917 = v4902;
while (true) {
let v4918 = rt_bytes(p_raw);
let v4919 = rt_sub(v4918, 1n);
let v4920 = (v4902<v4919);
if (v4920) {
let v4921 = rt_byteAt(p_raw, v4902);
v4920 = (v4921!=125n); }
if (!(v4920)) break;
let v4923 = rt_add(v4902, 1n);
v4902 = v4923;
}
let v4924 = rt_bytes(p_raw);
let v4925 = rt_sub(v4924, 1n);
if ((v4902==v4925)) {
g_error(p_t, "unclosed interpolation");
}
let v4927 = rt_cut(p_raw, v4917, v4902);
let v4928 = rt_lookup(p_t, "pos");
let v4929 = g_variable(p_t, v4927, v4928);
let v4930 = v4929;
let v4931 = v4930.m_code;
if (rt_eq(v4930.m_kind, "Int")) {
let v4933 = g_cat("rt_digits(", v4931, ")");
v4931 = v4933;
}
else {
if (rt_eq(v4930.m_kind, "Bool")) {
let v4935 = g_cat("(", v4931, " ? \"true\" : \"false\")");
v4931 = v4935;
}
else {
g_same(p_t, "Str", v4930.m_kind);
}
}
let v4937 = g_cat("rt_concat(", v4904, ",");
let v4938 = g_cat(v4937, v4931, ")");
v4904 = v4938;
let v4939 = rt_add(v4902, 1n);
v4903 = v4939;
}
let v4940 = rt_add(v4902, 1n);
v4902 = v4940;
}
let v4941 = rt_cut(p_raw, v4903, v4902);
let v4942 = g_cat("\"", v4941, "\"");
let v4943 = g_quoteToken(p_t, v4942);
let v4944 = v4943;
let v4945 = g_cat("rt_concat(", v4904, ",");
let v4946 = g_cat(v4945, v4944, ")");
let v4947 = g_storeTemp(p_t, "Str", v4946);
return v4947;
}
function g_atom(p_t) {
let v4950 = rt_lookup(p_t, "lambda");
let v4951 = !rt_eq(v4950, "");
if (v4951) {
let v4952 = g_peek(p_t);
let v4953 = rt_byteAt(v4952, 0n);
let v4954 = g_letter(v4953);
v4951 = (!v4954); }
let v4955 = v4951;
if (v4955) {
let v4956 = g_peek(p_t);
let v4957 = rt_byteAt(v4956, 0n);
let v4958 = g_digit(v4957);
v4955 = (!v4958); }
let v4959 = v4955;
if (v4959) {
let v4960 = g_peek(p_t);
v4959 = !rt_eq(v4960, "("); }
let v4961 = v4959;
if (v4961) {
let v4962 = g_peek(p_t);
v4961 = !rt_eq(v4962, "-"); }
if (v4961) {
g_error(p_t, "expected integer closure operand");
}
let v4964 = g_accept(p_t, "|");
if (v4964) {
let v4966 = g_closure(p_t);
return v4966;
}
let v4967 = g_peek(p_t);
let v4968 = rt_eq(v4967, "f");
if (v4968) {
let v4969 = rt_lookup(p_t, "pos");
let v4970 = rt_number(v4969);
let v4971 = rt_add(v4970, 1n);
let v4972 = rt_digits(v4971);
let v4973 = rt_lookup(p_t, v4972);
let v4974 = rt_byteAt(v4973, 0n);
v4968 = (v4974==34n); }
if (v4968) {
let v4976 = g_take(p_t);
let v4977 = g_x64(p_t);
if (v4977) {
let v4979 = g_take(p_t);
let v4980 = module_fn_51(p_t, v4979);
return v4980;
}
let v4981 = g_take(p_t);
let v4982 = g_interpolate(p_t, v4981);
return v4982;
}
let v4983 = g_accept(p_t, "None");
if (v4983) {
let v4985 = rt_lookup(p_t, "hint");
let v4986 = v4985;
let v4987 = g_key("optional", v4986);
let v4988 = rt_lookup(p_t, v4987);
if (rt_eq(v4988, "")) {
g_error(p_t, "None requires Option type");
}
let v4990 = g_x64(p_t);
if (v4990) {
let v4992 = module_fn_29(p_t, "Int", "0");
let v4993 = v4992;
let v4994 = module_fn_46(p_t, v4986, "Int", v4993.m_code, false);
return v4994;
}
let v4995 = g_native(p_t);
if (v4995) {
let v4997 = g_typename(v4986);
let v4998 = g_cat("(", v4997, "){0}");
let v4999 = g_storeTemp(p_t, v4986, v4998);
return v4999;
}
let v5000 = g_storeTemp(p_t, v4986, "({ok:false})");
return v5000;
}
let v5001 = g_accept(p_t, "await");
if (v5001) {
let v5003 = g_expression(p_t, 7n);
let v5004 = g_suspend(p_t, v5003);
return v5004;
}
let v5005 = g_accept(p_t, "[");
if (v5005) {
let v5007 = g_listLiteral(p_t);
return v5007;
}
let v5008 = g_accept(p_t, "(");
if (v5008) {
let v5010 = g_expression(p_t, 1n);
let v5011 = v5010;
g_requireToken(p_t, ")");
return v5011;
}
let v5012 = g_accept(p_t, "!");
if (v5012) {
let v5014 = g_expression(p_t, 7n);
let v5015 = v5014;
g_same(p_t, "Bool", v5015.m_kind);
let v5016 = g_x64(p_t);
if (v5016) {
let v5018 = module_fn_41(p_t, "Bool", "gran_not", v5015.m_code);
return v5018;
}
let v5019 = g_cat("(!", v5015.m_code, ")");
let v5020 = g_Expr("Bool", v5019);
return v5020;
}
let v5021 = g_accept(p_t, "-");
if (v5021) {
let v5023 = g_expression(p_t, 7n);
let v5024 = v5023;
let v5025 = g_parsingTemplate(p_t);
let v5026 = v5025;
if (v5026) {
v5026 = rt_eq(v5024.m_kind, "Generic"); }
if (v5026) {
return v5024;
}
let v5028 = g_x64(p_t);
let v5029 = v5028;
if (v5029) {
let v5030 = g_floating(v5024.m_kind);
v5029 = v5030; }
if (v5029) {
let v5032 = module_fn_41(p_t, v5024.m_kind, "gran_fneg", v5024.m_code);
return v5032;
}
let v5033 = g_floating(v5024.m_kind);
if (v5033) {
let v5035 = g_cat("(-", v5024.m_code, ")");
let v5036 = g_Expr(v5024.m_kind, v5035);
return v5036;
}
g_same(p_t, "Int", v5024.m_kind);
let v5037 = g_x64(p_t);
if (v5037) {
let v5039 = module_fn_41(p_t, "Int", "gran_neg", v5024.m_code);
return v5039;
}
let v5040 = g_cat("rt_neg(", v5024.m_code, ")");
let v5041 = g_storeTemp(p_t, "Int", v5040);
return v5041;
}
let v5042 = g_peek(p_t);
let v5043 = v5042;
let v5044 = rt_eq(v5043, "true");
if (!v5044) {
v5044 = rt_eq(v5043, "false"); }
if (v5044) {
let v5046 = g_x64(p_t);
if (v5046) {
let v5048 = g_take(p_t);
let v5049 = module_fn_29(p_t, "Bool", v5048);
return v5049;
}
let v5050 = g_take(p_t);
let v5051 = g_Expr("Bool", v5050);
return v5051;
}
let v5052 = rt_byteAt(v5043, 0n);
let v5053 = g_digit(v5052);
if (v5053) {
let v5055 = g_take(p_t);
let v5056 = g_key("floatKind", v5043);
let v5057 = rt_lookup(p_t, v5056);
let v5058 = v5057;
if (!rt_eq(v5058, "")) {
let v5060 = g_key("floatValue", v5043);
let v5061 = rt_lookup(p_t, v5060);
let v5062 = v5061;
let v5063 = g_x64(p_t);
if (v5063) {
let v5065 = g_cat("\"", v5062, "\"");
let v5066 = module_fn_29(p_t, "Str", v5065);
let v5067 = v5066;
let v5068 = "gran_decimalValue";
if (rt_eq(v5058, "F32")) {
v5068 = "gran_single";
}
let v5070 = module_fn_41(p_t, v5058, v5068, v5067.m_code);
return v5070;
}
if (rt_eq(v5058, "F32")) {
let v5072 = g_cat("rt_f32(", v5062, ")");
let v5073 = g_Expr(v5058, v5072);
return v5073;
}
let v5074 = g_Expr(v5058, v5062);
return v5074;
}
let v5075 = "Int";
let v5076 = v5043;
let v5077 = rt_bytes(v5043);
let v5078 = v5077;
let v5079 = rt_sub(v5078, 1n);
let v5080 = rt_byteAt(v5043, v5079);
if ((v5080==117n)) {
v5075 = "UInt";
let v5082 = rt_sub(v5078, 1n);
let v5083 = rt_cut(v5043, 0n, v5082);
v5076 = v5083;
}
else {
let v5084 = rt_sub(v5078, 2n);
let v5085 = rt_byteAt(v5043, v5084);
if ((v5085==117n)) {
v5075 = "Byte";
let v5087 = rt_sub(v5078, 2n);
let v5088 = rt_cut(v5043, 0n, v5087);
v5076 = v5088;
}
}
let v5089 = g_x64(p_t);
if (v5089) {
let v5091 = module_fn_29(p_t, v5075, v5076);
return v5091;
}
let v5092 = g_native(p_t);
if ((!v5092)) {
let v5094 = rt_concat(v5076, "n");
let v5095 = g_Expr(v5075, v5094);
return v5095;
}
if (rt_eq(v5075, "Int")) {
let v5097 = g_cat("INT64_C(", v5076, ")");
let v5098 = g_Expr(v5075, v5097);
return v5098;
}
let v5099 = g_cat("UINT64_C(", v5076, ")");
let v5100 = g_Expr(v5075, v5099);
return v5100;
}
let v5101 = rt_byteAt(v5043, 0n);
if ((v5101==34n)) {
let v5103 = g_x64(p_t);
if (v5103) {
let v5105 = g_take(p_t);
let v5106 = module_fn_29(p_t, "Str", v5105);
return v5106;
}
let v5107 = g_take(p_t);
let v5108 = g_quoteToken(p_t, v5107);
let v5109 = g_Expr("Str", v5108);
return v5109;
}
let v5110 = rt_lookup(p_t, "pos");
let v5111 = v5110;
let v5112 = g_identifier(p_t);
let v5113 = v5112;
let v5114 = g_accept(p_t, "::");
if (v5114) {
let v5116 = v5113;
let v5117 = g_identifier(p_t);
let v5118 = g_cat(v5113, "::", v5117);
v5113 = v5118;
let v5119 = g_key("enum", v5116);
let v5120 = rt_lookup(p_t, v5119);
if (!rt_eq(v5120, "")) {
let v5122 = g_key("case", v5113);
let v5123 = rt_lookup(p_t, v5122);
let v5124 = v5123;
if (rt_eq(v5124, "")) {
g_errorAt(p_t, v5111, "unknown enum variant");
}
let v5126 = g_x64(p_t);
if (v5126) {
let v5128 = module_fn_29(p_t, v5116, v5124);
return v5128;
}
let v5129 = g_native(p_t);
if (v5129) {
let v5131 = g_Expr(v5116, v5124);
return v5131;
}
let v5132 = rt_concat(v5124, "n");
let v5133 = g_Expr(v5116, v5132);
return v5133;
}
}
let v5134 = g_accept(p_t, "(");
if (v5134) {
let v5136 = rt_lookup(p_t, "currentSpace");
let v5137 = rt_concat(v5136, v5113);
let v5138 = v5137;
let v5139 = g_key("fn", v5138);
let v5140 = rt_lookup(p_t, v5139);
if (!rt_eq(v5140, "")) {
v5113 = v5138;
}
let v5142 = g_Expr("", "");
let v5143 = g_call(p_t, v5113, v5142, v5111);
return v5143;
}
let v5144 = g_variable(p_t, v5113, v5111);
return v5144;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v5149 = rt_eq(p_op, "==");
if (!v5149) {
v5149 = rt_eq(p_op, "!="); }
if (v5149) {
return 3n;
}
let v5151 = rt_eq(p_op, "<");
if (!v5151) {
v5151 = rt_eq(p_op, ">"); }
let v5152 = v5151;
if (!v5152) {
v5152 = rt_eq(p_op, "<="); }
let v5153 = v5152;
if (!v5153) {
v5153 = rt_eq(p_op, ">="); }
if (v5153) {
return 4n;
}
let v5155 = rt_eq(p_op, "+");
if (!v5155) {
v5155 = rt_eq(p_op, "-"); }
if (v5155) {
return 5n;
}
let v5157 = rt_eq(p_op, "*");
if (!v5157) {
v5157 = rt_eq(p_op, "/"); }
let v5158 = v5157;
if (!v5158) {
v5158 = rt_eq(p_op, "%"); }
if (v5158) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v5162 = g_parsingTemplate(p_t);
let v5163 = v5162;
if (v5163) {
let v5164 = rt_eq(p_a.m_kind, "Generic");
if (!v5164) {
v5164 = rt_eq(p_b.m_kind, "Generic"); }
v5163 = v5164; }
if (v5163) {
let v5166 = g_Expr("Generic", "");
return v5166;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v5167 = g_floating(p_a.m_kind);
if (v5167) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v5170 = g_x64(p_t);
if (v5170) {
let v5172 = module_fn_48(p_t, p_op, p_a, p_b);
return v5172;
}
let v5173 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5174 = g_cat("(", v5173, ")");
let v5175 = v5174;
let v5176 = g_precedence(p_op);
if ((v5176<=4n)) {
let v5178 = g_Expr("Bool", v5175);
return v5178;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v5180 = g_cat("rt_f32(", v5175, ")");
v5175 = v5180;
}
let v5181 = g_storeTemp(p_t, p_a.m_kind, v5175);
return v5181;
}
let v5182 = rt_eq(p_op, "==");
if (!v5182) {
v5182 = rt_eq(p_op, "!="); }
if (v5182) {
if (rt_eq(p_a.m_kind, "Str")) {
let v5185 = g_x64(p_t);
if (v5185) {
let v5187 = module_fn_44(p_t, p_op, p_a, p_b);
return v5187;
}
let v5188 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v5188 = "!rt_eq(";
}
let v5190 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5191 = g_cat(v5188, v5190, ")");
let v5192 = g_Expr("Bool", v5191);
return v5192;
}
let v5193 = g_scalarInt(p_a.m_kind);
let v5194 = (!v5193);
if (v5194) {
v5194 = !rt_eq(p_a.m_kind, "Bool"); }
let v5195 = v5194;
if (v5195) {
let v5196 = g_key("enum", p_a.m_kind);
let v5197 = rt_lookup(p_t, v5196);
v5195 = rt_eq(v5197, ""); }
if (v5195) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v5200 = g_scalarInt(p_a.m_kind);
if ((!v5200)) {
g_error(p_t, "expected integer operands");
}
}
let v5202 = g_precedence(p_op);
if ((v5202<=4n)) {
let v5204 = g_x64(p_t);
if (v5204) {
let v5206 = module_fn_44(p_t, p_op, p_a, p_b);
return v5206;
}
let v5207 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5208 = g_cat("(", v5207, ")");
let v5209 = g_Expr("Bool", v5208);
return v5209;
}
let v5210 = "add";
if (rt_eq(p_op, "-")) {
v5210 = "sub";
}
if (rt_eq(p_op, "*")) {
v5210 = "mul";
}
if (rt_eq(p_op, "/")) {
v5210 = "div";
}
if (rt_eq(p_op, "%")) {
v5210 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v5216 = g_cat(p_a.m_kind, "_", v5210);
v5210 = v5216;
}
let v5217 = rt_eq(v5210, "rem");
if (v5217) {
let v5218 = rt_hasKey(p_t, "freestanding");
v5217 = v5218; }
if (v5217) {
let v5220 = module_fn_30(p_t, p_b.m_code);
let v5221 = v5220;
let v5222 = (v5221>=2n);
if (v5222) {
let v5223 = rt_hasKey(p_t, "arm");
v5222 = (!v5223); }
if (v5222) {
let v5225 = module_fn_31(p_t, p_a.m_code, v5221);
return v5225;
}
}
let v5226 = g_x64(p_t);
if (v5226) {
let v5228 = rt_concat("gran_", v5210);
let v5229 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5230 = module_fn_41(p_t, p_a.m_kind, v5228, v5229);
return v5230;
}
let v5231 = g_cat("rt_", v5210, "(");
let v5232 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5233 = g_cat(v5231, v5232, ")");
let v5234 = g_storeTemp(p_t, p_a.m_kind, v5233);
return v5234;
}
function g_expression(p_t, p_minRank) {
let v5237 = g_atom(p_t);
let v5238 = v5237;
while (true) {
let v5239 = g_peek(p_t);
let v5240 = rt_eq(v5239, ".");
if (!v5240) {
let v5241 = g_peek(p_t);
v5240 = rt_eq(v5241, "["); }
if (!(v5240)) break;
let v5243 = g_accept(p_t, "[");
if (v5243) {
let v5245 = g_key("element", v5238.m_kind);
let v5246 = rt_lookup(p_t, v5245);
let v5247 = v5246;
if (rt_eq(v5247, "")) {
g_same(p_t, "Ints", v5238.m_kind);
}
let v5249 = g_expression(p_t, 1n);
let v5250 = v5249;
g_same(p_t, "Int", v5250.m_kind);
g_requireToken(p_t, "]");
let v5251 = g_x64(p_t);
if (v5251) {
let v5253 = v5247;
if (rt_eq(v5253, "")) {
v5253 = "Int";
}
let v5255 = g_cat(v5238.m_code, ", ", v5250.m_code);
let v5256 = module_fn_41(p_t, v5253, "gran_index", v5255);
v5238 = v5256;
}
else {
if (rt_eq(v5247, "")) {
let v5258 = g_cat(v5238.m_code, ", ", v5250.m_code);
let v5259 = g_cat("rt_index(", v5258, ")");
let v5260 = g_storeTemp(p_t, "Int", v5259);
v5238 = v5260;
}
else {
let v5262 = g_cat(v5238.m_code, ", ", v5250.m_code);
let v5263 = g_vectorIndex(p_t, v5247, v5262);
v5238 = v5263;
}
}
}
else {
g_requireToken(p_t, ".");
let v5265 = rt_lookup(p_t, "pos");
let v5266 = v5265;
let v5267 = g_identifier(p_t);
let v5268 = v5267;
let v5269 = rt_eq(v5268, "await");
if (v5269) {
let v5270 = g_isTask(v5238.m_kind);
let v5271 = v5270;
if (!v5271) {
let v5272 = g_parsingTemplate(p_t);
v5271 = v5272; }
v5269 = v5271; }
if (v5269) {
let v5274 = g_suspend(p_t, v5238);
v5238 = v5274;
}
else {
let v5275 = g_accept(p_t, "(");
if (v5275) {
let v5277 = g_cat(v5238.m_kind, "::", v5268);
let v5278 = g_call(p_t, v5277, v5238, v5266);
v5238 = v5278;
}
else {
let v5279 = g_parsingTemplate(p_t);
if (v5279) {
let v5281 = g_Expr("Generic", "");
v5238 = v5281;
}
else {
let v5283 = g_key("field", v5238.m_kind);
let v5284 = g_key(v5283, v5268);
let v5285 = rt_lookup(p_t, v5284);
let v5286 = v5285;
if (rt_eq(v5286, "")) {
let v5288 = rt_concat("unknown field ", v5268);
g_errorAt(p_t, v5266, v5288);
}
let v5289 = g_x64(p_t);
if (v5289) {
let v5291 = g_key("field", v5238.m_kind);
let v5292 = g_key(v5291, v5268);
let v5293 = module_fn_43(p_t, v5238, v5292, v5286);
v5238 = v5293;
}
else {
let v5295 = g_cat(v5238.m_code, ".m_", v5268);
let v5296 = g_Expr(v5286, v5295);
v5238 = v5296;
}
}
}
}
}
}
while (true) {
let v5297 = g_peek(p_t);
let v5298 = g_precedence(v5297);
if (!((v5298>=p_minRank))) break;
let v5300 = g_take(p_t);
let v5301 = v5300;
let v5302 = rt_lookup(p_t, "lambda");
let v5303 = !rt_eq(v5302, "");
if (v5303) {
let v5304 = g_precedence(v5301);
v5303 = (v5304<5n); }
if (v5303) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v5306 = g_precedence(v5301);
let v5307 = v5306;
if ((v5307<=2n)) {
g_same(p_t, "Bool", v5238.m_kind);
let v5309 = v5238;
let v5310 = "";
let v5311 = g_x64(p_t);
if (v5311) {
let v5313 = module_fn_25(p_t, "Bool");
let v5314 = g_Expr("Bool", v5313);
v5309 = v5314;
module_fn_27(p_t, v5238.m_code, v5309.m_code);
let v5315 = module_fn_22(p_t);
v5310 = v5315;
let v5316 = "je ";
if (rt_eq(v5301, "||")) {
v5316 = "jne ";
}
module_fn_32(p_t, v5309.m_code, v5316, v5310);
}
else {
let v5319 = g_storeTemp(p_t, "Bool", v5238.m_code);
v5309 = v5319;
}
let v5320 = v5309.m_code;
if (rt_eq(v5301, "||")) {
let v5322 = rt_concat("!", v5320);
v5320 = v5322;
}
let v5323 = g_cat("if (", v5320, ") {");
g_emit(p_t, v5323);
let v5324 = g_saveRoots(p_t);
let v5325 = v5324;
let v5326 = rt_add(v5307, 1n);
let v5327 = g_expression(p_t, v5326);
let v5328 = v5327;
g_same(p_t, "Bool", v5328.m_kind);
let v5329 = g_x64(p_t);
if (v5329) {
module_fn_27(p_t, v5328.m_code, v5309.m_code);
module_fn_23(p_t, v5310);
}
let v5331 = g_native(p_t);
if (v5331) {
let v5333 = rt_concat(v5328.m_code, ";");
let v5334 = g_cat(v5309.m_code, " = ", v5333);
g_emit(p_t, v5334);
g_restoreRoots(p_t, v5325);
g_emit(p_t, "}");
}
else {
let v5336 = rt_concat(v5328.m_code, "; }");
let v5337 = g_cat(v5309.m_code, " = ", v5336);
g_emit(p_t, v5337);
}
v5238 = v5309;
}
else {
let v5339 = rt_add(v5307, 1n);
let v5340 = g_expression(p_t, v5339);
let v5341 = v5340;
let v5342 = g_combine(p_t, v5301, v5238, v5341);
v5238 = v5342;
}
}
return v5238;
}
function g_conditional(p_t) {
let v5345 = g_expression(p_t, 1n);
let v5346 = v5345;
g_same(p_t, "Bool", v5346.m_kind);
let v5347 = g_cat("if (", v5346.m_code, ") {");
g_emit(p_t, v5347);
let v5348 = "";
let v5349 = "";
let v5350 = g_x64(p_t);
if (v5350) {
let v5352 = module_fn_22(p_t);
v5348 = v5352;
let v5353 = module_fn_22(p_t);
v5349 = v5353;
module_fn_32(p_t, v5346.m_code, "je ", v5348);
}
let v5354 = g_block(p_t);
let v5355 = v5354;
g_emit(p_t, "}");
let v5356 = g_x64(p_t);
if (v5356) {
module_fn_15(p_t, "jmp ", v5349);
module_fn_23(p_t, v5348);
}
let v5358 = g_accept(p_t, "else");
if ((!v5358)) {
let v5360 = g_x64(p_t);
if (v5360) {
module_fn_23(p_t, v5349);
}
return false;
}
g_emit(p_t, "else {");
let v5362 = false;
let v5363 = g_accept(p_t, "if");
if (v5363) {
let v5365 = g_conditional(p_t);
v5362 = v5365;
}
else {
let v5367 = g_block(p_t);
v5362 = v5367;
}
g_emit(p_t, "}");
let v5368 = g_x64(p_t);
if (v5368) {
module_fn_23(p_t, v5349);
}
let v5370 = v5355;
if (v5370) {
v5370 = v5362; }
return v5370;
}
function g_matchArms(p_t) {
let v5373 = g_expression(p_t, 1n);
let v5374 = v5373;
let v5375 = v5374;
let v5376 = "";
let v5377 = g_x64(p_t);
if (v5377) {
let v5379 = module_fn_22(p_t);
v5376 = v5379;
}
else {
let v5381 = g_storeTemp(p_t, v5374.m_kind, v5374.m_code);
v5375 = v5381;
}
g_requireToken(p_t, "{");
let v5382 = rt_dictionary();
let v5383 = v5382;
let v5384 = true;
let v5385 = false;
let v5386 = true;
while (true) {
let v5387 = g_peek(p_t);
if (!(!rt_eq(v5387, "}"))) break;
if (v5385) {
g_error(p_t, "unreachable match arm");
}
let v5390 = "";
if ((!v5384)) {
v5390 = "else ";
}
let v5392 = rt_lookup(p_t, "scope");
let v5393 = v5392;
let v5394 = "";
let v5395 = g_x64(p_t);
if (v5395) {
let v5397 = module_fn_22(p_t);
v5394 = v5397;
}
let v5398 = g_key("payload", v5375.m_kind);
let v5399 = rt_lookup(p_t, v5398);
let v5400 = v5399;
let v5401 = g_accept(p_t, "_");
if (v5401) {
v5385 = true;
let v5403 = rt_concat(v5390, "{");
g_emit(p_t, v5403);
}
else {
let v5404 = g_key("enum", v5375.m_kind);
let v5405 = rt_lookup(p_t, v5404);
if (!rt_eq(v5405, "")) {
let v5407 = g_peek(p_t);
let v5408 = !rt_eq(v5407, v5375.m_kind);
if (!v5408) {
let v5409 = rt_lookup(p_t, "pos");
let v5410 = rt_number(v5409);
let v5411 = rt_add(v5410, 1n);
let v5412 = rt_digits(v5411);
let v5413 = rt_lookup(p_t, v5412);
v5408 = !rt_eq(v5413, "::"); }
if (v5408) {
g_error(p_t, "expected qualified enum variant");
}
let v5415 = rt_lookup(p_t, "pos");
let v5416 = rt_number(v5415);
let v5417 = rt_add(v5416, 2n);
let v5418 = rt_digits(v5417);
let v5419 = rt_lookup(p_t, v5418);
let v5420 = v5419;
let v5421 = g_atom(p_t);
let v5422 = v5421;
g_same(p_t, v5375.m_kind, v5422.m_kind);
let v5423 = g_key("case", v5420);
let v5424 = rt_hasKey(v5383, v5423);
if (v5424) {
g_error(p_t, "duplicate enum arm");
}
let v5426 = g_key("case", v5420);
rt_put(v5383, v5426, "yes");
let v5427 = g_x64(p_t);
if (v5427) {
let v5429 = module_fn_44(p_t, "==", v5375, v5422);
let v5430 = v5429;
module_fn_32(p_t, v5430.m_code, "je ", v5394);
}
let v5431 = 1n;
let v5432 = rt_hasKey(v5383, "count");
if (v5432) {
let v5434 = rt_lookup(v5383, "count");
let v5435 = rt_number(v5434);
let v5436 = rt_add(v5435, 1n);
v5431 = v5436;
}
let v5437 = rt_digits(v5431);
rt_put(v5383, "count", v5437);
let v5438 = rt_digits(v5431);
let v5439 = g_key("enum", v5375.m_kind);
let v5440 = rt_lookup(p_t, v5439);
v5385 = rt_eq(v5438, v5440);
if (v5385) {
let v5442 = rt_concat(v5390, "{");
g_emit(p_t, v5442);
}
else {
let v5444 = rt_concat(v5390, "if (");
let v5445 = g_cat(v5375.m_code, "==", v5422.m_code);
let v5446 = g_cat(v5444, v5445, ") {");
g_emit(p_t, v5446);
}
}
else {
let v5447 = g_key("optional", v5375.m_kind);
let v5448 = rt_lookup(p_t, v5447);
if (!rt_eq(v5448, "")) {
let v5450 = g_take(p_t);
let v5451 = v5450;
let v5452 = !rt_eq(v5451, "Some");
if (v5452) {
v5452 = !rt_eq(v5451, "None"); }
if (v5452) {
g_error(p_t, "expected Some or None");
}
let v5454 = rt_hasKey(v5383, v5451);
if (v5454) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v5383, v5451, "yes");
let v5456 = g_x64(p_t);
if (v5456) {
module_fn_47(p_t, v5375, rt_eq(v5451, "Some"), v5394);
}
let v5458 = rt_concat(v5375.m_code, ".ok");
let v5459 = v5458;
if (rt_eq(v5451, "Some")) {
g_requireToken(p_t, "(");
let v5461 = g_identifier(p_t);
let v5462 = v5461;
g_requireToken(p_t, ")");
let v5463 = g_fresh(p_t);
let v5464 = v5463;
let v5465 = g_key("parent", v5464);
rt_put(p_t, v5465, v5393);
rt_put(p_t, "scope", v5464);
let v5466 = g_key("optional", v5375.m_kind);
let v5467 = rt_lookup(p_t, v5466);
let v5468 = v5467;
let v5469 = rt_concat(v5375.m_code, ".val");
let v5470 = v5469;
let v5471 = g_x64(p_t);
if (v5471) {
let v5473 = module_fn_41(p_t, v5468, "gran_value", v5375.m_code);
v5470 = v5473.m_code;
}
g_bind(p_t, v5462, v5468, v5470, false);
}
else {
let v5475 = rt_concat("!", v5459);
v5459 = v5475;
}
if (v5384) {
let v5477 = g_cat("if (", v5459, ") {");
g_emit(p_t, v5477);
}
else {
g_emit(p_t, "else {");
v5385 = true;
}
}
else {
let v5479 = !rt_eq(v5400, "");
if (!v5479) {
let v5480 = g_parsingTemplate(p_t);
let v5481 = v5480;
if (v5481) {
let v5482 = g_peek(p_t);
let v5483 = rt_eq(v5482, "Ok");
if (!v5483) {
let v5484 = g_peek(p_t);
v5483 = rt_eq(v5484, "Err"); }
v5481 = v5483; }
v5479 = v5481; }
if (v5479) {
let v5486 = g_take(p_t);
let v5487 = v5486;
let v5488 = !rt_eq(v5487, "Ok");
if (v5488) {
v5488 = !rt_eq(v5487, "Err"); }
if (v5488) {
g_error(p_t, "expected Ok or Err");
}
let v5490 = rt_lookup(v5383, v5487);
if (!rt_eq(v5490, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v5383, v5487, "yes");
g_requireToken(p_t, "(");
let v5492 = g_identifier(p_t);
let v5493 = v5492;
g_requireToken(p_t, ")");
let v5494 = g_fresh(p_t);
let v5495 = v5494;
let v5496 = g_key("parent", v5495);
rt_put(p_t, v5496, v5393);
rt_put(p_t, "scope", v5495);
let v5497 = rt_concat(v5375.m_code, ".ok");
let v5498 = v5497;
if (rt_eq(v5487, "Err")) {
let v5500 = rt_concat("!", v5498);
v5498 = v5500;
}
if (v5384) {
let v5502 = g_cat("if (", v5498, ") {");
g_emit(p_t, v5502);
}
else {
g_emit(p_t, "else {");
v5385 = true;
}
let v5504 = g_x64(p_t);
if (v5504) {
module_fn_47(p_t, v5375, rt_eq(v5487, "Ok"), v5394);
let v5506 = v5400;
if (rt_eq(v5487, "Err")) {
v5506 = "Str";
}
let v5508 = module_fn_41(p_t, v5506, "gran_value", v5375.m_code);
let v5509 = v5508;
g_bind(p_t, v5493, v5506, v5509.m_code, false);
}
else {
let v5510 = g_parsingTemplate(p_t);
if (v5510) {
let v5512 = g_fresh(p_t);
g_bind(p_t, v5493, "Generic", v5512, false);
}
else {
if (rt_eq(v5487, "Ok")) {
let v5514 = rt_concat(v5375.m_code, ".val");
g_bind(p_t, v5493, v5400, v5514, false);
}
else {
let v5516 = rt_concat(v5375.m_code, ".err");
g_bind(p_t, v5493, "Str", v5516, false);
}
}
}
}
else {
let v5518 = g_accept(p_t, "-");
let v5519 = v5518;
let v5520 = g_peek(p_t);
let v5521 = v5520;
let v5522 = rt_byteAt(v5521, 0n);
let v5523 = g_digit(v5522);
let v5524 = (!v5523);
if (v5524) {
let v5525 = rt_byteAt(v5521, 0n);
v5524 = (v5525!=34n); }
let v5526 = v5524;
if (v5526) {
v5526 = !rt_eq(v5521, "true"); }
let v5527 = v5526;
if (v5527) {
v5527 = !rt_eq(v5521, "false"); }
if (v5527) {
g_error(p_t, "expected literal or _");
}
let v5529 = g_key("floatKind", v5521);
let v5530 = rt_lookup(p_t, v5529);
if (!rt_eq(v5530, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v5532 = g_atom(p_t);
let v5533 = v5532;
let v5534 = v5521;
if (v5519) {
g_same(p_t, "Int", v5533.m_kind);
let v5536 = g_x64(p_t);
if (v5536) {
let v5538 = module_fn_41(p_t, "Int", "gran_neg", v5533.m_code);
v5533 = v5538;
}
else {
let v5540 = rt_concat("-", v5533.m_code);
let v5541 = g_Expr("Int", v5540);
v5533 = v5541;
}
if (!rt_eq(v5521, "0")) {
let v5543 = rt_concat("-", v5521);
v5534 = v5543;
}
}
let v5544 = rt_lookup(v5383, v5534);
if (!rt_eq(v5544, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v5383, v5534, "yes");
let v5546 = g_combine(p_t, "==", v5375, v5533);
let v5547 = v5546;
let v5548 = g_x64(p_t);
if (v5548) {
module_fn_32(p_t, v5547.m_code, "je ", v5394);
}
let v5550 = rt_lookup(v5383, "true");
let v5551 = !rt_eq(v5550, "");
if (v5551) {
let v5552 = rt_lookup(v5383, "false");
v5551 = !rt_eq(v5552, ""); }
if (v5551) {
v5385 = true;
g_emit(p_t, "else {");
}
else {
let v5555 = rt_concat(v5390, "if (");
let v5556 = g_cat(v5555, v5547.m_code, ") {");
g_emit(p_t, v5556);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v5557 = g_block(p_t);
if ((!v5557)) {
v5386 = false;
}
let v5559 = g_x64(p_t);
if (v5559) {
module_fn_15(p_t, "jmp ", v5376);
module_fn_23(p_t, v5394);
}
rt_put(p_t, "scope", v5393);
g_emit(p_t, "}");
v5384 = false;
let v5561 = g_peek(p_t);
if (!rt_eq(v5561, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v5385)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v5564 = g_x64(p_t);
if (v5564) {
module_fn_23(p_t, v5376);
}
let v5566 = g_take(p_t);
return v5386;
}
function g_returnValue(p_t, p_value) {
let v5569 = g_x64(p_t);
if (v5569) {
module_fn_38(p_t, p_value);
return;
}
let v5571 = g_inFrame(p_t);
if (v5571) {
if (!rt_eq(p_value, "")) {
let v5574 = rt_lookup(p_t, "return");
let v5575 = g_typename(v5574);
let v5576 = g_cat("*(", v5575, " *)self->value = ");
let v5577 = g_cat(v5576, p_value, ";");
g_emit(p_t, v5577);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v5581 = g_cat("return ", p_value, ";");
g_emit(p_t, v5581);
}
}
}
function g_debugPoint(p_t) {
let v5584 = rt_lookup(p_t, "pos");
let v5585 = g_key("line", v5584);
let v5586 = rt_lookup(p_t, v5585);
let v5587 = v5586;
let v5588 = rt_eq(v5587, "");
if (!v5588) {
let v5589 = g_parsingTemplate(p_t);
v5588 = v5589; }
if (v5588) {
return;
}
let v5591 = rt_lookup(p_t, "scope");
let v5592 = v5591;
let v5593 = "";
while (true) {
if (!(!rt_eq(v5592, ""))) break;
let v5595 = g_key("visible", v5592);
let v5596 = rt_lookup(p_t, v5595);
let v5597 = rt_concat(v5596, v5593);
v5593 = v5597;
let v5598 = g_key("parent", v5592);
let v5599 = rt_lookup(p_t, v5598);
v5592 = v5599;
}
let v5600 = rt_lookup(p_t, "debugFn");
let v5601 = g_cat("rt_debug(\"", v5600, "\",");
let v5602 = v5601;
let v5603 = g_cat(v5602, v5587, ",{");
let v5604 = g_cat(v5603, v5593, "});");
g_emit(p_t, v5604);
}
function g_cacheLength(p_t) {
let v5607 = rt_hasKey(p_t, "freestanding");
let v5608 = (!v5607);
if (!v5608) {
let v5609 = rt_lookup(p_t, "suspends");
v5608 = !rt_eq(v5609, ""); }
if (v5608) {
return;
}
let v5611 = rt_lookup(p_t, "pos");
let v5612 = rt_number(v5611);
let v5613 = v5612;
let v5614 = rt_add(v5613, 1n);
let v5615 = rt_digits(v5614);
let v5616 = rt_lookup(p_t, v5615);
let v5617 = !rt_eq(v5616, "<");
if (!v5617) {
let v5618 = rt_add(v5613, 2n);
let v5619 = rt_digits(v5618);
let v5620 = rt_lookup(p_t, v5619);
v5617 = !rt_eq(v5620, "bytes"); }
let v5621 = v5617;
if (!v5621) {
let v5622 = rt_add(v5613, 3n);
let v5623 = rt_digits(v5622);
let v5624 = rt_lookup(p_t, v5623);
v5621 = !rt_eq(v5624, "("); }
let v5625 = v5621;
if (!v5625) {
let v5626 = rt_add(v5613, 5n);
let v5627 = rt_digits(v5626);
let v5628 = rt_lookup(p_t, v5627);
v5625 = !rt_eq(v5628, ")"); }
if (v5625) {
return;
}
let v5630 = rt_add(v5613, 4n);
let v5631 = rt_digits(v5630);
let v5632 = rt_lookup(p_t, v5631);
let v5633 = g_findBinding(p_t, v5632);
let v5634 = v5633;
let v5635 = rt_eq(v5634, "");
if (!v5635) {
let v5636 = g_key("kind", v5634);
let v5637 = rt_lookup(p_t, v5636);
v5635 = !rt_eq(v5637, "Str"); }
let v5638 = v5635;
if (!v5638) {
let v5639 = g_key("mut", v5634);
let v5640 = rt_lookup(p_t, v5639);
v5638 = !rt_eq(v5640, ""); }
if (v5638) {
return;
}
let v5642 = module_fn_41(p_t, "Int", "gran_bytes", v5634);
let v5643 = v5642;
rt_put(p_t, "lengthSource", v5634);
rt_put(p_t, "lengthSlot", v5643.m_code);
}
function g_statement(p_t) {
let v5646 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v5646, "")) {
g_debugPoint(p_t);
}
let v5648 = "";
let v5649 = g_peek(p_t);
if (!rt_eq(v5649, "return")) {
let v5651 = g_saveRoots(p_t);
v5648 = v5651;
}
let v5652 = g_accept(p_t, "match");
if (v5652) {
let v5654 = g_matchArms(p_t);
let v5655 = v5654;
g_restoreRoots(p_t, v5648);
return v5655;
}
let v5656 = g_accept(p_t, "if");
if (v5656) {
let v5658 = g_conditional(p_t);
let v5659 = v5658;
g_restoreRoots(p_t, v5648);
return v5659;
}
let v5660 = g_accept(p_t, "while");
if (v5660) {
let v5662 = "";
let v5663 = "";
let v5664 = rt_lookup(p_t, "lengthSource");
let v5665 = v5664;
let v5666 = rt_lookup(p_t, "lengthSlot");
let v5667 = v5666;
g_cacheLength(p_t);
let v5668 = g_x64(p_t);
if (v5668) {
let v5670 = module_fn_22(p_t);
v5662 = v5670;
let v5671 = module_fn_22(p_t);
v5663 = v5671;
module_fn_23(p_t, v5662);
let v5672 = rt_hasKey(p_t, "raw");
if ((!v5672)) {
module_fn_35(p_t);
}
}
g_emit(p_t, "while (true) {");
let v5674 = g_native(p_t);
if (v5674) {
g_emit(p_t, "rt_collect();");
}
let v5676 = g_expression(p_t, 1n);
let v5677 = v5676;
g_same(p_t, "Bool", v5677.m_kind);
g_restoreRoots(p_t, v5648);
let v5678 = g_cat("if (!(", v5677.m_code, ")) break;");
g_emit(p_t, v5678);
let v5679 = g_x64(p_t);
if (v5679) {
module_fn_32(p_t, v5677.m_code, "je ", v5663);
}
let v5681 = g_block(p_t);
rt_put(p_t, "lengthSource", v5665);
rt_put(p_t, "lengthSlot", v5667);
let v5682 = g_x64(p_t);
if (v5682) {
module_fn_15(p_t, "jmp ", v5662);
module_fn_23(p_t, v5663);
}
g_restoreRoots(p_t, v5648);
g_emit(p_t, "}");
return false;
}
let v5684 = g_accept(p_t, "return");
if (v5684) {
let v5686 = rt_lookup(p_t, "return");
let v5687 = v5686;
let v5688 = g_peek(p_t);
if (rt_eq(v5688, ";")) {
g_same(p_t, v5687, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v5687);
let v5691 = g_expression(p_t, 1n);
let v5692 = v5691;
rt_put(p_t, "hint", "");
if (rt_eq(v5692.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v5687, v5692.m_kind);
g_returnValue(p_t, v5692.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v5694 = g_peek(p_t);
let v5695 = rt_eq(v5694, "var");
if (!v5695) {
let v5696 = g_peek(p_t);
v5695 = rt_eq(v5696, "let"); }
if (v5695) {
let v5698 = g_take(p_t);
let v5699 = rt_eq(v5698, "var");
let v5700 = g_identifier(p_t);
let v5701 = v5700;
let v5702 = "";
let v5703 = g_accept(p_t, ":");
if (v5703) {
let v5705 = g_kindOf(p_t);
v5702 = v5705;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v5702);
let v5706 = g_expression(p_t, 1n);
let v5707 = v5706;
rt_put(p_t, "hint", "");
let v5708 = g_accept(p_t, "?");
if (v5708) {
let v5710 = rt_lookup(p_t, "return");
let v5711 = v5710;
let v5712 = g_key("payload", v5707.m_kind);
let v5713 = rt_lookup(p_t, v5712);
let v5714 = v5713;
let v5715 = g_parsingTemplate(p_t);
if (v5715) {
let v5717 = g_Expr("Generic", "");
v5707 = v5717;
}
else {
let v5719 = rt_eq(v5714, "");
if (!v5719) {
let v5720 = g_key("payload", v5711);
let v5721 = rt_lookup(p_t, v5720);
v5719 = rt_eq(v5721, ""); }
if (v5719) {
g_error(p_t, "? needs a Result value and return type");
}
let v5723 = g_x64(p_t);
if (v5723) {
let v5725 = module_fn_22(p_t);
let v5726 = v5725;
module_fn_47(p_t, v5707, false, v5726);
module_fn_38(p_t, v5707.m_code);
module_fn_23(p_t, v5726);
let v5727 = module_fn_41(p_t, v5714, "gran_value", v5707.m_code);
v5707 = v5727;
}
else {
let v5729 = rt_concat(v5707.m_code, ".err");
let v5730 = g_variant(p_t, v5711, false, v5729);
let v5731 = v5730;
let v5732 = g_cat("if (!", v5707.m_code, ".ok) {");
g_emit(p_t, v5732);
g_returnValue(p_t, v5731);
g_emit(p_t, "}");
let v5733 = rt_concat(v5707.m_code, ".val");
let v5734 = g_Expr(v5714, v5733);
v5707 = v5734;
}
}
}
if (!rt_eq(v5702, "")) {
g_same(p_t, v5702, v5707.m_kind);
}
if (rt_eq(v5707.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v5737 = g_fresh(p_t);
let v5738 = g_localSlot(p_t, v5707.m_kind, v5737);
let v5739 = v5738;
let v5740 = g_x64(p_t);
if (v5740) {
let v5742 = v5699;
if (v5742) {
v5742 = rt_eq(v5707.m_kind, "Int"); }
if (v5742) {
let v5744 = module_fn_18(p_t);
v5739 = v5744;
}
else {
let v5746 = module_fn_25(p_t, v5707.m_kind);
v5739 = v5746;
}
module_fn_27(p_t, v5707.m_code, v5739);
}
g_bind(p_t, v5701, v5707.m_kind, v5739, v5699);
let v5747 = g_declaration(p_t, v5707.m_kind, v5739);
let v5748 = rt_concat(v5707.m_code, ";");
let v5749 = g_cat(v5747, " = ", v5748);
g_emit(p_t, v5749);
g_restoreRoots(p_t, v5648);
g_root(p_t, v5707.m_kind, v5739);
}
else {
let v5751 = rt_lookup(p_t, "pos");
let v5752 = rt_number(v5751);
let v5753 = rt_add(v5752, 1n);
let v5754 = rt_digits(v5753);
let v5755 = rt_lookup(p_t, v5754);
let v5756 = v5755;
let v5757 = rt_eq(v5756, "=");
if (!v5757) {
v5757 = rt_eq(v5756, "+="); }
let v5758 = v5757;
if (!v5758) {
v5758 = rt_eq(v5756, "-="); }
let v5759 = v5758;
if (!v5759) {
v5759 = rt_eq(v5756, "*="); }
if (v5759) {
let v5761 = rt_lookup(p_t, "pos");
let v5762 = v5761;
let v5763 = g_identifier(p_t);
let v5764 = g_variable(p_t, v5763, v5762);
let v5765 = v5764;
let v5766 = g_key("mut", v5765.m_code);
let v5767 = rt_lookup(p_t, v5766);
if (rt_eq(v5767, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v5769 = g_take(p_t);
let v5770 = v5769;
let v5771 = g_expression(p_t, 1n);
let v5772 = v5771;
g_same(p_t, v5765.m_kind, v5772.m_kind);
if (!rt_eq(v5770, "=")) {
let v5774 = rt_cut(v5770, 0n, 1n);
let v5775 = g_combine(p_t, v5774, v5765, v5772);
v5772 = v5775;
}
let v5776 = g_x64(p_t);
if (v5776) {
module_fn_27(p_t, v5772.m_code, v5765.m_code);
}
let v5778 = rt_concat(v5772.m_code, ";");
let v5779 = g_cat(v5765.m_code, " = ", v5778);
g_emit(p_t, v5779);
}
else {
let v5781 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v5648);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v5784 = rt_lookup(p_t, "scope");
let v5785 = v5784;
let v5786 = g_fresh(p_t);
let v5787 = v5786;
let v5788 = g_key("parent", v5787);
rt_put(p_t, v5788, v5785);
rt_put(p_t, "scope", v5787);
let v5789 = false;
while (true) {
let v5790 = g_peek(p_t);
if (!(!rt_eq(v5790, "}"))) break;
if (v5789) {
g_error(p_t, "unreachable statement");
}
let v5793 = g_statement(p_t);
v5789 = v5793;
}
let v5794 = g_take(p_t);
rt_put(p_t, "scope", v5785);
return v5789;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v5797 = rt_lookup(p_t, "return");
let v5798 = v5797;
let v5799 = "0";
let v5800 = "NULL";
if (!rt_eq(v5798, "Unit")) {
let v5802 = g_typename(v5798);
let v5803 = g_cat("sizeof(", v5802, ")");
v5799 = v5803;
let v5804 = g_managed(v5798);
if (v5804) {
let v5806 = g_typename(v5798);
let v5807 = rt_concat("rt_trace_", v5806);
v5800 = v5807;
}
}
let v5808 = rt_lookup(p_t, "slots");
let v5809 = g_cat("typedef struct { ", v5808, "} ");
let v5810 = g_cat(v5809, p_frameType, ";");
g_declareType(p_t, v5810);
let v5811 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v5812 = v5811;
let v5813 = rt_lookup(p_t, "traces");
let v5814 = g_cat(p_frameType, " *v = p; (void)v; ", v5813);
let v5815 = v5814;
let v5816 = g_cat(v5812, v5815, "}");
g_declareType(p_t, v5816);
let v5817 = g_key("header", p_name);
let v5818 = rt_lookup(p_t, v5817);
let v5819 = rt_concat(v5818, " {");
g_emit(p_t, v5819);
let v5820 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v5821 = v5820;
let v5822 = g_cat("sizeof(", p_frameType, "), trace_");
let v5823 = g_cat(v5822, p_frameType, ", ");
let v5824 = v5823;
let v5825 = rt_concat(v5800, ");");
let v5826 = g_cat(v5799, ", ", v5825);
let v5827 = g_cat(v5821, v5824, v5826);
g_emit(p_t, v5827);
let v5828 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v5828);
let v5829 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v5829);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v5832 = g_key("body", p_name);
let v5833 = rt_lookup(p_t, v5832);
rt_put(p_t, "pos", v5833);
let v5834 = g_key("space", p_name);
let v5835 = rt_lookup(p_t, v5834);
rt_put(p_t, "currentSpace", v5835);
let v5836 = g_key("generic", p_name);
let v5837 = rt_lookup(p_t, v5836);
let v5838 = v5837;
if (!rt_eq(v5838, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v5838);
rt_put(p_t, "concrete", "Generic");
}
else {
let v5841 = g_key("substitution", p_name);
let v5842 = rt_lookup(p_t, v5841);
rt_put(p_t, "typeVar", v5842);
let v5843 = g_key("actual", p_name);
let v5844 = rt_lookup(p_t, v5843);
rt_put(p_t, "concrete", v5844);
}
let v5845 = g_key("fn", p_name);
let v5846 = rt_lookup(p_t, v5845);
let v5847 = v5846;
rt_put(p_t, "return", v5847);
let v5848 = g_fresh(p_t);
rt_put(p_t, "scope", v5848);
let v5849 = 0n;
let v5850 = g_key("param", p_name);
let v5851 = v5850;
let v5852 = g_key("async", p_name);
let v5853 = rt_lookup(p_t, v5852);
let v5854 = v5853;
rt_put(p_t, "suspends", v5854);
let v5855 = g_x64(p_t);
if (v5855) {
if (!rt_eq(v5847, "Unit")) {
let v5858 = module_fn_24(p_t, v5847);
}
module_fn_33(p_t, p_name);
}
let v5859 = g_key("symbol", p_name);
let v5860 = rt_lookup(p_t, v5859);
let v5861 = rt_concat("Frame_", v5860);
let v5862 = v5861;
let v5863 = g_key("symbol", p_name);
let v5864 = rt_lookup(p_t, v5863);
let v5865 = rt_concat("resume_", v5864);
let v5866 = v5865;
let v5867 = g_inFrame(p_t);
if (v5867) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v5869 = g_cat("static void ", v5866, "(Future self) {");
g_emit(p_t, v5869);
let v5870 = rt_concat(v5862, " *f = self->frame; (void)f;");
g_emit(p_t, v5870);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v5872 = g_key("header", p_name);
let v5873 = rt_lookup(p_t, v5872);
let v5874 = rt_concat(v5873, " {");
g_emit(p_t, v5874);
if (!rt_eq(v5854, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v5876 = g_native(p_t);
if (v5876) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v5878 = rt_digits(v5849);
let v5879 = g_key(v5851, v5878);
let v5880 = rt_lookup(p_t, v5879);
if (!(!rt_eq(v5880, ""))) break;
let v5882 = rt_digits(v5849);
let v5883 = g_key(v5851, v5882);
let v5884 = rt_lookup(p_t, v5883);
let v5885 = v5884;
let v5886 = g_parameterKind(p_t, p_name, v5849);
let v5887 = v5886;
let v5888 = rt_concat("p_", v5885);
let v5889 = v5888;
let v5890 = g_localSlot(p_t, v5887, v5889);
let v5891 = v5890;
let v5892 = g_x64(p_t);
if (v5892) {
let v5894 = module_fn_25(p_t, v5887);
v5891 = v5894;
let v5895 = module_fn_26(p_t, v5849);
module_fn_21(p_t, v5891, v5895, false);
}
let v5896 = g_inFrame(p_t);
if (v5896) {
let v5898 = rt_lookup(p_t, "initSlots");
let v5899 = g_cat(v5891, " = ", v5889);
let v5900 = g_cat(v5898, v5899, "; ");
rt_put(p_t, "initSlots", v5900);
}
g_bind(p_t, v5885, v5887, v5891, false);
g_root(p_t, v5887, v5891);
let v5901 = rt_add(v5849, 1n);
v5849 = v5901;
}
let v5902 = g_native(p_t);
if (v5902) {
g_emit(p_t, "rt_collect();");
}
let v5904 = g_x64(p_t);
if (v5904) {
module_fn_36(p_t, v5849);
}
let v5906 = g_block(p_t);
let v5907 = v5906;
let v5908 = !rt_eq(v5847, "Unit");
if (v5908) {
v5908 = (!v5907); }
if (v5908) {
let v5910 = rt_concat("missing return in ", p_name);
g_error(p_t, v5910);
}
if ((!v5907)) {
let v5912 = g_inFrame(p_t);
if (v5912) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v5915 = g_x64(p_t);
if (v5915) {
if ((!v5907)) {
module_fn_38(p_t, "");
}
module_fn_39(p_t);
}
let v5918 = g_inFrame(p_t);
if (v5918) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v5854, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v5921 = g_inFrame(p_t);
let v5922 = v5921;
if (v5922) {
let v5923 = g_parsingTemplate(p_t);
v5922 = (!v5923); }
if (v5922) {
g_taskConstructor(p_t, p_name, v5862, v5866);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v5927 = rt_concat(p_name, "Host");
let v5928 = rt_lookup(p_t, v5927);
if (rt_eq(v5928, "")) {
return "";
}
let v5930 = g_cat("selfhost/", p_name, p_suffix);
let v5931 = rt_resource(v5930);
let v5932 = rt_concat("\n", v5931);
return v5932;
}
function g_extensions(p_t, p_suffix) {
let v5935 = g_extension(p_t, "streams", p_suffix);
let v5936 = g_extension(p_t, "sqlite", p_suffix);
let v5937 = g_extension(p_t, "network", p_suffix);
let v5938 = g_cat(v5935, v5936, v5937);
let v5939 = v5938;
let v5940 = g_extension(p_t, "server", p_suffix);
let v5941 = v5940;
if (!rt_eq(v5941, "")) {
let v5943 = rt_concat("selfhost/channels", p_suffix);
let v5944 = rt_resource(v5943);
let v5945 = g_cat(v5941, "\n", v5944);
v5941 = v5945;
}
let v5946 = g_extension(p_t, "parallel", p_suffix);
let v5947 = g_extension(p_t, "redis", p_suffix);
let v5948 = rt_concat(v5946, v5947);
let v5949 = v5948;
let v5950 = g_extension(p_t, "download", p_suffix);
let v5951 = g_cat(v5939, v5949, v5950);
let v5952 = g_extension(p_t, "scheduler", p_suffix);
let v5953 = g_cat(v5951, v5941, v5952);
return v5953;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
let v5957 = rt_eq(p_mode, "--asm-x64-linux");
if (!v5957) {
let v5958 = g_directTarget(p_mode);
v5957 = v5958; }
if (v5957) {
rt_put(p_t, "machine", "yes");
}
let v5960 = g_directTarget(p_mode);
if (v5960) {
let v5962 = rt_eq(p_mode, "--linux-arm64");
if (!v5962) {
v5962 = rt_eq(p_mode, "--windows-arm64"); }
let v5963 = v5962;
if (!v5963) {
v5963 = rt_eq(p_mode, "--macos-arm64"); }
if (v5963) {
rt_put(p_t, "arm", "yes");
}
let v5965 = rt_eq(p_mode, "--macos-x64");
if (!v5965) {
v5965 = rt_eq(p_mode, "--macos-arm64"); }
if (v5965) {
rt_put(p_t, "darwin", "yes");
}
let v5967 = rt_hasKey(p_t, "arm");
let v5968 = v5967;
if (!v5968) {
let v5969 = rt_hasKey(p_t, "darwin");
v5968 = v5969; }
if (v5968) {
rt_put(p_t, "freestanding", "yes");
}
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_88(p_t);
}
rt_put(p_t, "counter", "0");
let v5971 = rt_eq(p_mode, "--web");
let v5972 = rt_eq(p_mode, "--c");
if (!v5972) {
v5972 = rt_eq(p_mode, "--native"); }
let v5973 = v5972;
if (v5973) {
rt_put(p_t, "native", "yes");
}
if (v5971) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v5976 = g_peek(p_t);
let v5977 = v5976;
let v5978 = !rt_eq(v5977, "");
if (v5978) {
v5978 = !rt_eq(v5977, "enum"); }
let v5979 = v5978;
if (v5979) {
v5979 = !rt_eq(v5977, "async"); }
let v5980 = v5979;
if (v5980) {
v5980 = !rt_eq(v5977, "fn"); }
let v5981 = v5980;
if (v5981) {
v5981 = !rt_eq(v5977, "mod"); }
let v5982 = v5981;
if (v5982) {
v5982 = !rt_eq(v5977, "struct"); }
let v5983 = v5982;
if (v5983) {
v5983 = !rt_eq(v5977, "interface"); }
let v5984 = v5983;
if (v5984) {
v5984 = !rt_eq(v5977, "impl"); }
if (v5984) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v5986 = rt_lookup(p_t, "nextToken");
let v5987 = v5986;
let v5988 = rt_number(v5987);
let v5989 = rt_sub(v5988, 1n);
let v5990 = rt_digits(v5989);
let v5991 = v5990;
rt_put(p_t, v5991, "}");
let v5992 = rt_concat("@", v5987);
let v5993 = rt_concat("@", v5991);
let v5994 = rt_lookup(p_t, v5993);
rt_put(p_t, v5992, v5994);
let v5995 = rt_number(v5987);
let v5996 = rt_add(v5995, 1n);
let v5997 = rt_digits(v5996);
rt_put(p_t, "nextToken", v5997);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v5998 = g_scan(p_t, p_file, "", 0n, false);
let v5999 = v5998;
let v6000 = rt_hasKey(p_t, "imports");
if (v6000) {
let v6002 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v6002);
let v6003 = g_scan(p_t, p_file, "", v5999, false);
v5999 = v6003;
}
let v6004 = rt_hasKey(p_t, "assets");
if (v6004) {
let v6006 = rt_lookup(p_t, "assets");
let v6007 = g_cat("mod assets {\n", v6006, "}");
g_lex(p_t, "<embedded assets>", v6007);
let v6008 = g_scan(p_t, "<embedded assets>", "", v5999, false);
v5999 = v6008;
}
let v6009 = g_standardLibrary(p_t, v5999);
let v6010 = v6009;
let v6011 = rt_lookup(p_t, "fn:main");
let v6012 = !rt_eq(v6011, "Unit");
if (!v6012) {
let v6013 = rt_lookup(p_t, "params:main");
v6012 = !rt_eq(v6013, ""); }
if (v6012) {
g_error(p_t, "expected fn main()");
}
let v6015 = 0n;
let v6016 = rt_digits(v6010);
rt_put(p_t, "count", v6016);
while (true) {
let v6017 = rt_lookup(p_t, "count");
let v6018 = rt_number(v6017);
if (!((v6015<v6018))) break;
let v6020 = rt_digits(v6015);
let v6021 = g_key("function", v6020);
let v6022 = rt_lookup(p_t, v6021);
let v6023 = v6022;
g_body(p_t, v6023);
let v6024 = rt_add(v6015, 1n);
v6015 = v6024;
}
let v6025 = rt_hasKey(p_t, "freestanding");
if (v6025) {
let v6027 = module_fn_141(p_t);
return v6027;
}
let v6028 = module_fn_12(p_t);
if (v6028) {
let v6030 = module_fn_90(p_t);
return v6030;
}
let v6031 = g_x64(p_t);
if (v6031) {
let v6033 = rt_finish(p_t);
let v6034 = rt_concat(v6033, ".section .note.GNU-stack,\"\",@progbits\n");
return v6034;
}
let v6035 = "g_main();";
let v6036 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v6036, "")) {
let v6038 = rt_concat(v6035, " rt_dispatch();");
v6035 = v6038;
}
if (v5973) {
let v6040 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v6035, " return 0; }");
g_emit(p_t, v6040);
let v6041 = rt_lookup(p_t, "types");
let v6042 = rt_lookup(p_t, "prototypes");
let v6043 = rt_concat(v6041, v6042);
let v6044 = v6043;
let v6045 = rt_resource("selfhost/runtime.c");
let v6046 = v6045;
let v6047 = rt_lookup(p_t, "io");
if (rt_eq(v6047, "yes")) {
let v6049 = rt_resource("selfhost/io.c");
let v6050 = g_cat(v6046, "\n", v6049);
v6046 = v6050;
}
let v6051 = rt_lookup(p_t, "serverHost");
let v6052 = !rt_eq(v6051, "");
if (!v6052) {
let v6053 = rt_lookup(p_t, "redisHost");
v6052 = !rt_eq(v6053, ""); }
if (v6052) {
let v6055 = rt_concat("#define GRAN_SERVER 1\n", v6046);
v6046 = v6055;
}
let v6056 = g_extensions(p_t, ".c");
let v6057 = rt_concat(v6046, v6056);
let v6058 = rt_finish(p_t);
let v6059 = rt_concat(v6044, v6058);
let v6060 = g_cat(v6057, "\n", v6059);
return v6060;
}
let v6061 = rt_resource("granlang/core.js");
let v6062 = rt_resource("selfhost/values.js");
let v6063 = g_cat(v6061, "\n", v6062);
let v6064 = v6063;
if (v5971) {
let v6066 = "";
if (!rt_eq(p_css, "")) {
let v6068 = rt_readText(p_css);
v6066 = v6068;
}
let v6069 = rt_lookup(p_t, "fn:update");
let v6070 = !rt_eq(v6069, "Unit");
if (!v6070) {
let v6071 = rt_lookup(p_t, "params:update");
v6070 = !rt_eq(v6071, "Str:Str:"); }
if (v6070) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v6073 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v6074 = g_cat(v6073, v6066, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v6075 = v6074;
let v6076 = rt_resource("granlang/browser.js");
let v6077 = rt_resource("selfhost/wire.js");
let v6078 = g_cat(v6076, "\n", v6077);
let v6079 = g_cat(v6064, "\n", v6078);
let v6080 = v6079;
let v6081 = g_cat(v6075, v6080, "\n");
let v6082 = rt_finish(p_t);
let v6083 = g_cat(v6081, v6082, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v6083;
}
let v6084 = rt_concat("reset(); ", v6035);
g_emit(p_t, v6084);
let v6085 = rt_resource("selfhost/node.js");
let v6086 = v6085;
if (p_debug) {
let v6088 = rt_resource("selfhost/debug.js");
let v6089 = g_cat(v6086, "\n", v6088);
v6086 = v6089;
}
let v6090 = rt_lookup(p_t, "io");
if (rt_eq(v6090, "yes")) {
let v6092 = rt_resource("selfhost/io.js");
let v6093 = g_cat(v6086, "\n", v6092);
v6086 = v6093;
}
let v6094 = g_cat("\"use strict\";\n", v6064, "\n");
let v6095 = g_extensions(p_t, ".js");
let v6096 = rt_concat(v6086, v6095);
let v6097 = rt_finish(p_t);
let v6098 = rt_concat("\n", v6097);
let v6099 = g_cat(v6094, v6096, v6098);
return v6099;
}
function g_embedded(p_out, p_text) {
let v6102 = 0n;
let v6103 = 0n;
while (true) {
let v6104 = rt_bytes(p_text);
if (!((v6102<v6104))) break;
let v6106 = rt_byteAt(p_text, v6102);
let v6107 = v6106;
let v6108 = (v6107==34n);
if (!v6108) {
v6108 = (v6107==92n); }
let v6109 = v6108;
if (!v6109) {
v6109 = (v6107<32n); }
if (v6109) {
let v6111 = rt_cut(p_text, v6103, v6102);
rt_pushText(p_out, v6111);
if ((v6107==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v6107==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v6107==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v6107==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v6107==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v6118 = rt_add(v6102, 1n);
v6103 = v6118;
}
let v6119 = rt_add(v6102, 1n);
v6102 = v6119;
}
let v6120 = rt_cut(p_text, v6103, v6102);
rt_pushText(p_out, v6120);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v6123 = rt_concat(p_dir, "/shared.gran");
let v6124 = rt_readText(v6123);
let v6125 = rt_concat(v6124, "\n");
let v6126 = v6125;
let v6127 = rt_concat(p_dir, "/client.gran");
let v6128 = v6127;
let v6129 = rt_concat(p_dir, "/client.css");
let v6130 = rt_readText(v6128);
let v6131 = rt_concat(v6126, v6130);
let v6132 = rt_dictionary();
let v6133 = g_compile(v6128, "--web", v6129, v6131, false, v6132);
let v6134 = v6133;
let v6135 = rt_dictionary();
let v6136 = v6135;
rt_pushText(v6136, v6126);
rt_pushText(v6136, "fn clientPage() -> Str { return \"");
g_embedded(v6136, v6134);
let v6137 = rt_concat(p_dir, "/portable.gran");
let v6138 = rt_readText(v6137);
rt_pushText(v6136, v6138);
let v6139 = rt_finish(v6136);
return v6139;
}
function g_projectTests(p_dir, p_nativeTests) {
let v6142 = "--js";
let v6143 = rt_independent();
if (v6143) {
let v6145 = rt_machineTarget();
v6142 = v6145;
}
else {
if (p_nativeTests) {
v6142 = "--native";
}
}
let v6147 = 0n;
let v6148 = rt_hostEnter(p_dir);
module_fn_92(v6148);
let v6149 = module_fn_106(".", "test");
let v6150 = v6149;
let v6151 = module_fn_94("tests");
let v6152 = v6151;
let v6153 = 0n;
let v6154 = 0n;
while (true) {
let v6155 = rt_lookup(v6152, "length");
let v6156 = rt_number(v6155);
if (!((v6154<v6156))) break;
let v6158 = rt_digits(v6154);
let v6159 = rt_lookup(v6152, v6158);
let v6160 = v6159;
let v6161 = module_fn_96(v6160);
if (v6161) {
let v6163 = rt_dictionary();
let v6164 = v6163;
let v6165 = rt_readText(v6160);
let v6166 = v6165;
let v6167 = module_fn_108(v6164, v6150);
rt_put(v6164, "imports", v6167);
rt_put(v6164, "testEntry", v6160);
let v6168 = rt_runtimeFree();
if (v6168) {
rt_put(v6164, "freestanding", "yes");
}
let v6170 = g_standaloneDriver();
if (v6170) {
rt_put(v6164, "standalone", "yes");
}
let v6172 = rt_concat("RUN ", v6160);
rt_printStr(v6172);
let v6173 = g_compile(v6160, v6142, "", v6166, false, v6164);
let v6174 = v6173;
let v6175 = rt_hostRunTest(v6174, v6142);
if ((v6175==0n)) {
let v6177 = rt_concat("PASS ", v6160);
rt_printStr(v6177);
}
else {
let v6179 = rt_add(v6147, 1n);
v6147 = v6179;
let v6180 = rt_concat("FAIL ", v6160);
rt_hostError(v6180);
}
let v6181 = rt_add(v6153, 1n);
v6153 = v6181;
}
let v6182 = rt_add(v6154, 1n);
v6154 = v6182;
}
if ((v6153==0n)) {
rt_fail("no GRAN test programs");
}
if ((v6147>0n)) {
let v6185 = rt_digits(v6147);
let v6186 = rt_digits(v6153);
let v6187 = rt_concat(v6186, " failed");
let v6188 = g_cat(v6185, " of ", v6187);
rt_fail(v6188);
}
}
function g_main() {
let v6191 = rt_argument(1n);
let v6192 = v6191;
if (rt_eq(v6192, "--version")) {
let v6194 = g_standaloneDriver();
if (v6194) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (standalone)");
}
else {
let v6196 = rt_runtimeFree();
if (v6196) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (freestanding)");
}
else {
let v6198 = rt_machineTarget();
if (rt_eq(v6198, "--native")) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (native host)");
}
else {
rt_printStr("GRAN self-hosted 1.0.0-testing.0");
}
}
}
return;
}
let v6201 = rt_eq(v6192, "--help");
if (!v6201) {
v6201 = rt_eq(v6192, ""); }
if (v6201) {
rt_printStr("gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
rt_printStr("gran init|lock|test [DIR]");
rt_printStr("gran fetch [DIR] [--from PACKAGE_DIRECTORY]");
rt_printStr("gran check|run FILE.gran|DIR");
rt_printStr("gran build DIR -o OUTPUT [--embed NAME FILE]");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("Desktop targets: --linux-arm64 --windows-arm64 --macos-arm64 --macos-x64 --linux-x64 --windows-x64");
rt_printStr("gran build --freestanding [--standalone] [--linux-x64|--windows-x64] FILE -o OUTPUT");
rt_printStr("--standalone excludes SQLite, outbound DNS and HTTPS. Local HTTPS listeners are supported.");
let v6203 = rt_runtimeFree();
if (v6203) {
rt_printStr("gran build [--native|--web|--windows-x64|--linux-x64] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v6192, "rebuild")) {
let v6207 = 2n;
let v6208 = "";
let v6209 = g_standaloneDriver();
let v6210 = v6209;
let v6211 = rt_argument(v6207);
if (rt_eq(v6211, "--standalone")) {
v6210 = true;
let v6213 = rt_add(v6207, 1n);
v6207 = v6213;
}
let v6214 = rt_argument(v6207);
if (rt_eq(v6214, "--from")) {
let v6216 = rt_add(v6207, 1n);
let v6217 = rt_argument(v6216);
v6208 = v6217;
if (rt_eq(v6208, "")) {
rt_fail("--from requires a trusted source directory");
}
let v6219 = rt_add(v6207, 2n);
v6207 = v6219;
}
let v6220 = rt_argument(v6207);
let v6221 = !rt_eq(v6220, "-o");
if (!v6221) {
let v6222 = rt_add(v6207, 1n);
let v6223 = rt_argument(v6222);
v6221 = rt_eq(v6223, ""); }
let v6224 = v6221;
if (!v6224) {
let v6225 = rt_add(v6207, 2n);
let v6226 = rt_argument(v6225);
v6224 = !rt_eq(v6226, ""); }
if (v6224) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v6228 = rt_machineTarget();
let v6229 = v6228;
if (rt_eq(v6229, "")) {
rt_fail("rebuild requires a native desktop target");
}
let v6231 = rt_dictionary();
let v6232 = v6231;
if (!rt_eq(v6229, "--native")) {
rt_put(v6232, "freestanding", "yes");
}
rt_put(v6232, "compilerSources", "yes");
if (v6210) {
rt_put(v6232, "standalone", "yes");
}
rt_put(v6232, "sourceRoot", v6208);
let v6235 = "selfhost/compiler.gran";
if (rt_eq(v6229, "--native")) {
if (v6210) {
rt_fail("--standalone requires the freestanding x64 compiler");
}
let v6238 = g_kit(v6232, v6235);
let v6239 = g_compile(v6235, v6229, "", v6238, false, v6232);
let v6240 = v6239;
let v6241 = rt_add(v6207, 1n);
let v6242 = rt_argument(v6241);
let v6243 = rt_concat("#define GRAN_NATIVE_HOST 1\n", v6240);
rt_linkNative(v6242, v6243);
}
else {
let v6245 = rt_add(v6207, 1n);
let v6246 = rt_argument(v6245);
let v6247 = g_kit(v6232, v6235);
let v6248 = g_compile(v6235, v6229, "", v6247, false, v6232);
rt_saveHex(v6246, v6248);
}
return;
}
let v6249 = rt_eq(v6192, "init");
if (!v6249) {
v6249 = rt_eq(v6192, "lock"); }
let v6250 = v6249;
if (!v6250) {
v6250 = rt_eq(v6192, "fetch"); }
let v6251 = v6250;
if (!v6251) {
v6251 = rt_eq(v6192, "test"); }
if (v6251) {
let v6253 = rt_argument(2n);
let v6254 = v6253;
if (rt_eq(v6254, "")) {
v6254 = ".";
}
let v6256 = rt_eq(v6192, "fetch");
if (v6256) {
let v6257 = rt_eq(v6254, "--from");
if (!v6257) {
let v6258 = rt_argument(3n);
v6257 = rt_eq(v6258, "--from"); }
v6256 = v6257; }
if (v6256) {
let v6260 = 3n;
if (rt_eq(v6254, "--from")) {
v6254 = ".";
v6260 = 2n;
}
let v6262 = rt_add(v6260, 1n);
let v6263 = rt_argument(v6262);
let v6264 = v6263;
let v6265 = rt_eq(v6264, "");
if (!v6265) {
let v6266 = rt_add(v6260, 2n);
let v6267 = rt_argument(v6266);
v6265 = !rt_eq(v6267, ""); }
let v6268 = v6265;
if (!v6268) {
let v6269 = rt_hostKind(v6264);
v6268 = !rt_eq(v6269, "dir"); }
if (v6268) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v6271 = module_fn_107(v6254, v6192, v6264);
let v6272 = v6271;
return;
}
let v6273 = rt_eq(v6192, "test");
if (v6273) {
v6273 = rt_eq(v6254, "--native"); }
let v6274 = v6273;
if (v6274) {
let v6275 = rt_argument(3n);
v6274 = rt_eq(v6275, ""); }
if (v6274) {
g_projectTests(".", true);
return;
}
let v6277 = rt_argument(3n);
let v6278 = !rt_eq(v6277, "");
if (v6278) {
let v6279 = rt_eq(v6192, "test");
if (v6279) {
let v6280 = rt_argument(3n);
v6279 = rt_eq(v6280, "--native"); }
let v6281 = v6279;
if (v6281) {
let v6282 = rt_argument(4n);
v6281 = rt_eq(v6282, ""); }
v6278 = (!v6281); }
if (v6278) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v6192, "test")) {
let v6285 = rt_argument(3n);
g_projectTests(v6254, rt_eq(v6285, "--native"));
return;
}
if (rt_eq(v6192, "init")) {
module_fn_99(v6254);
}
let v6287 = module_fn_106(v6254, v6192);
let v6288 = v6287;
return;
}
let v6289 = !rt_eq(v6192, "build");
if (v6289) {
v6289 = !rt_eq(v6192, "check"); }
let v6290 = v6289;
if (v6290) {
v6290 = !rt_eq(v6192, "run"); }
let v6291 = v6290;
if (v6291) {
v6291 = !rt_eq(v6192, "debug"); }
if (v6291) {
rt_fail("expected build, check or run (use --help)");
}
let v6293 = "--js";
let v6294 = rt_independent();
let v6295 = v6294;
if (v6295) {
v6295 = !rt_eq(v6192, "debug"); }
if (v6295) {
let v6297 = rt_machineTarget();
v6293 = v6297;
}
let v6298 = "";
let v6299 = "";
let v6300 = "";
let v6301 = false;
let v6302 = false;
let v6303 = false;
let v6304 = g_standaloneDriver();
let v6305 = v6304;
let v6306 = false;
let v6307 = rt_dictionary();
let v6308 = v6307;
let v6309 = 2n;
while (true) {
let v6310 = rt_argument(v6309);
if (!(!rt_eq(v6310, ""))) break;
let v6312 = rt_argument(v6309);
let v6313 = v6312;
let v6314 = rt_eq(v6313, "--web");
if (!v6314) {
v6314 = rt_eq(v6313, "--js"); }
let v6315 = v6314;
if (!v6315) {
v6315 = rt_eq(v6313, "--native"); }
let v6316 = v6315;
if (!v6316) {
v6316 = rt_eq(v6313, "--c"); }
let v6317 = v6316;
if (!v6317) {
v6317 = rt_eq(v6313, "--elf-x64-linux"); }
let v6318 = v6317;
if (!v6318) {
v6318 = rt_eq(v6313, "--asm-x64-linux"); }
let v6319 = v6318;
if (!v6319) {
let v6320 = g_directTarget(v6313);
v6319 = v6320; }
if (v6319) {
v6293 = v6313;
v6306 = true;
}
else {
if (rt_eq(v6313, "--standalone")) {
v6305 = true;
v6303 = true;
}
else {
if (rt_eq(v6313, "--freestanding")) {
v6303 = true;
}
else {
if (rt_eq(v6313, "--embed")) {
let v6325 = rt_add(v6309, 1n);
let v6326 = rt_argument(v6325);
let v6327 = v6326;
let v6328 = rt_add(v6309, 2n);
let v6329 = rt_argument(v6328);
let v6330 = v6329;
let v6331 = module_fn_97(v6327);
let v6332 = (!v6331);
if (!v6332) {
v6332 = rt_eq(v6330, ""); }
if (v6332) {
rt_fail("--embed requires NAME FILE");
}
let v6334 = rt_hasKey(v6308, v6327);
if (v6334) {
let v6336 = rt_concat("duplicate asset ", v6327);
rt_fail(v6336);
}
rt_put(v6308, v6327, v6330);
let v6337 = g_cat("fn ", v6327, "() -> Str { return \"");
rt_pushText(v6308, v6337);
let v6338 = rt_hostReadSmall(v6330);
g_embedded(v6308, v6338);
let v6339 = rt_add(v6309, 2n);
v6309 = v6339;
}
else {
if (rt_eq(v6313, "--fullstack")) {
v6302 = true;
}
else {
if (rt_eq(v6313, "--stdin")) {
v6301 = true;
}
else {
if (rt_eq(v6313, "-o")) {
let v6343 = rt_add(v6309, 1n);
v6309 = v6343;
let v6344 = rt_argument(v6309);
v6299 = v6344;
if (rt_eq(v6299, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v6313, "--css")) {
let v6347 = rt_add(v6309, 1n);
v6309 = v6347;
let v6348 = rt_argument(v6309);
v6300 = v6348;
if (rt_eq(v6300, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v6350 = rt_eq(v6298, "");
if (v6350) {
let v6351 = rt_byteAt(v6313, 0n);
v6350 = (v6351!=45n); }
if (v6350) {
v6298 = v6313;
}
else {
let v6354 = rt_concat("unexpected argument ", v6313);
rt_fail(v6354);
}
}
}
}
}
}
}
}
}
let v6355 = rt_add(v6309, 1n);
v6309 = v6355;
}
let v6356 = rt_eq(v6298, "");
if (v6356) {
v6356 = (!v6301); }
let v6357 = v6356;
if (v6357) {
v6357 = (!v6302); }
let v6358 = v6357;
if (v6358) {
let v6359 = rt_hostKind("gran.json");
v6358 = rt_eq(v6359, "file"); }
if (v6358) {
v6298 = ".";
}
if (rt_eq(v6298, "")) {
rt_fail("missing source path");
}
let v6362 = v6303;
if (v6362) {
let v6363 = rt_eq(v6293, "--native");
if (!v6363) {
v6363 = (!v6306); }
v6362 = v6363; }
let v6364 = v6362;
if (!v6364) {
let v6365 = rt_independent();
let v6366 = v6365;
if (v6366) {
v6366 = rt_eq(v6293, "--native"); }
v6364 = v6366; }
if (v6364) {
let v6368 = rt_machineTarget();
v6293 = v6368;
}
let v6369 = rt_runtimeFree();
let v6370 = v6369;
if (v6370) {
let v6371 = rt_eq(v6293, "--js");
if (!v6371) {
v6371 = rt_eq(v6293, "--c"); }
let v6372 = v6371;
if (!v6372) {
v6372 = rt_eq(v6192, "debug"); }
v6370 = v6372; }
if (v6370) {
rt_fail("this target requires the hosted compiler");
}
let v6374 = v6303;
if (v6374) {
let v6375 = g_directTarget(v6293);
v6374 = (!v6375); }
if (v6374) {
rt_fail("--freestanding needs a native desktop target");
}
let v6377 = !rt_eq(v6300, "");
if (v6377) {
v6377 = !rt_eq(v6293, "--web"); }
if (v6377) {
rt_fail("--css needs --web");
}
let v6379 = rt_eq(v6192, "build");
if (v6379) {
v6379 = rt_eq(v6299, ""); }
if (v6379) {
rt_fail("build requires -o OUTPUT");
}
let v6381 = !rt_eq(v6192, "build");
if (v6381) {
v6381 = !rt_eq(v6299, ""); }
if (v6381) {
rt_fail("-o requires build");
}
let v6383 = rt_eq(v6192, "run");
if (v6383) {
v6383 = !rt_eq(v6293, "--js"); }
let v6384 = v6383;
if (v6384) {
let v6385 = rt_machineTarget();
v6384 = !rt_eq(v6293, v6385); }
if (v6384) {
rt_fail("run requires JS or the current native platform");
}
let v6387 = rt_eq(v6192, "debug");
if (v6387) {
v6387 = !rt_eq(v6293, "--js"); }
if (v6387) {
rt_fail("debug uses JS");
}
let v6389 = "";
let v6390 = rt_dictionary();
let v6391 = v6390;
let v6392 = v6303;
if (!v6392) {
let v6393 = rt_runtimeFree();
let v6394 = v6393;
if (v6394) {
let v6395 = g_directTarget(v6293);
v6394 = v6395; }
v6392 = v6394; }
if (v6392) {
rt_put(v6391, "freestanding", "yes");
}
if (v6305) {
rt_put(v6391, "standalone", "yes");
}
let v6398 = rt_finish(v6308);
let v6399 = v6398;
if (!rt_eq(v6399, "")) {
let v6401 = v6301;
if (!v6401) {
v6401 = rt_eq(v6293, "--web"); }
let v6402 = v6401;
if (!v6402) {
v6402 = rt_eq(v6293, "--elf-x64-linux"); }
if (v6402) {
rt_fail("incompatible --embed target");
}
rt_put(v6391, "assets", v6399);
}
if (v6302) {
let v6405 = v6301;
if (!v6405) {
v6405 = !rt_eq(v6300, ""); }
let v6406 = v6405;
if (!v6406) {
v6406 = rt_eq(v6293, "--web"); }
let v6407 = v6406;
if (!v6407) {
v6407 = rt_eq(v6192, "debug"); }
if (v6407) {
rt_fail("incompatible full-stack flags");
}
let v6409 = g_fullstack(v6298);
v6389 = v6409;
let v6410 = rt_concat(v6298, "/portable.gran");
v6298 = v6410;
}
else {
if (v6301) {
if (!rt_eq(v6192, "check")) {
rt_fail("--stdin requires check");
}
let v6413 = rt_hostRead(v6391, "", true);
v6389 = v6413;
let v6414 = rt_hasKey(v6391, "error");
if (v6414) {
let v6416 = rt_lookup(v6391, "error");
rt_fail(v6416);
}
}
else {
let v6417 = rt_hostKind(v6298);
if (rt_eq(v6417, "dir")) {
if (rt_eq(v6293, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v6420 = module_fn_106(v6298, v6192);
let v6421 = v6420;
let v6422 = rt_concat(v6298, "/main.gran");
v6298 = v6422;
let v6423 = rt_readText(v6298);
v6389 = v6423;
let v6424 = module_fn_108(v6391, v6421);
rt_put(v6391, "imports", v6424);
}
else {
let v6426 = rt_readText(v6298);
v6389 = v6426;
}
}
}
let v6427 = g_compile(v6298, v6293, v6300, v6389, rt_eq(v6192, "debug"), v6391);
let v6428 = v6427;
if (rt_eq(v6293, "--elf-x64-linux")) {
module_fn_11(v6298, v6389, v6299);
return;
}
if (rt_eq(v6192, "check")) {
return;
}
let v6431 = g_directTarget(v6293);
if (v6431) {
if (rt_eq(v6192, "run")) {
rt_runImage(v6428);
}
else {
rt_saveHex(v6299, v6428);
}
return;
}
let v6435 = rt_eq(v6192, "run");
if (v6435) {
v6435 = rt_eq(v6293, "--native"); }
if (v6435) {
rt_runImage(v6428);
return;
}
let v6437 = rt_eq(v6192, "run");
if (!v6437) {
v6437 = rt_eq(v6192, "debug"); }
if (v6437) {
rt_executeJS(v6428);
return;
}
if (rt_eq(v6293, "--native")) {
rt_linkNative(v6299, v6428);
}
else {
rt_saveText(v6299, v6428);
}
}
function module_fn_234(p_id, p_suffix) {
let v6443 = rt_digits(p_id);
let v6444 = rt_concat(v6443, ":");
let v6445 = rt_concat(v6444, p_suffix);
return v6445;
}
function module_fn_235(p_doc, p_id) {
let v6448 = module_fn_234(p_id, "kind");
let v6449 = rt_lookup(p_doc, v6448);
return v6449;
}
function module_fn_236(p_doc, p_id) {
let v6452 = module_fn_234(p_id, "value");
let v6453 = rt_lookup(p_doc, v6452);
return v6453;
}
function module_fn_237(p_doc, p_id) {
let v6456 = module_fn_234(p_id, "size");
let v6457 = rt_lookup(p_doc, v6456);
let v6458 = v6457;
if (rt_eq(v6458, "")) {
return 0n;
}
let v6460 = rt_number(v6458);
return v6460;
}
function module_fn_238(p_doc, p_id, p_index) {
let v6463 = (p_index<0n);
if (!v6463) {
let v6464 = module_fn_237(p_doc, p_id);
v6463 = (p_index>=v6464); }
if (v6463) {
let v6466 = rt_neg(1n);
return v6466;
}
let v6467 = rt_digits(p_index);
let v6468 = module_fn_234(p_id, v6467);
let v6469 = rt_lookup(p_doc, v6468);
let v6470 = rt_number(v6469);
return v6470;
}
function module_fn_239(p_doc, p_id, p_index) {
let v6473 = module_fn_238(p_doc, p_id, p_index);
let v6474 = module_fn_234(v6473, "key");
let v6475 = rt_lookup(p_doc, v6474);
return v6475;
}
function module_fn_240(p_doc, p_id, p_key) {
let v6478 = rt_concat(":", p_key);
let v6479 = module_fn_234(p_id, v6478);
let v6480 = rt_lookup(p_doc, v6479);
let v6481 = v6480;
if (rt_eq(v6481, "")) {
let v6483 = rt_neg(1n);
return v6483;
}
let v6484 = rt_number(v6481);
return v6484;
}
function module_fn_241(p_s, p_i, p_message) {
let v6487 = 1n;
let v6488 = 1n;
let v6489 = 0n;
while (true) {
if (!((v6489<p_i))) break;
let v6491 = rt_byteAt(p_s, v6489);
let v6492 = v6491;
let v6493 = (v6492==13n);
if (!v6493) {
v6493 = (v6492==10n); }
if (v6493) {
let v6495 = (v6492!=10n);
if (!v6495) {
let v6496 = rt_sub(v6489, 1n);
let v6497 = rt_byteAt(p_s, v6496);
v6495 = (v6497!=13n); }
if (v6495) {
let v6499 = rt_add(v6487, 1n);
v6487 = v6499;
}
v6488 = 1n;
}
else {
let v6501 = rt_add(v6488, 1n);
v6488 = v6501;
}
let v6502 = rt_add(v6489, 1n);
v6489 = v6502;
}
let v6503 = rt_digits(v6487);
let v6504 = rt_concat("JSON ", v6503);
let v6505 = rt_digits(v6488);
let v6506 = rt_concat(":", v6505);
let v6507 = rt_concat(": ", p_message);
let v6508 = rt_concat(v6506, v6507);
let v6509 = rt_concat(v6504, v6508);
return v6509;
}
function module_fn_242(p_s, p_pos) {
let v6512 = p_pos;
while (true) {
if (!(true)) break;
let v6514 = rt_byteAt(p_s, v6512);
let v6515 = v6514;
let v6516 = (v6515!=32n);
if (v6516) {
v6516 = (v6515!=9n); }
let v6517 = v6516;
if (v6517) {
v6517 = (v6515!=10n); }
let v6518 = v6517;
if (v6518) {
v6518 = (v6515!=13n); }
if (v6518) {
return v6512;
}
let v6520 = rt_add(v6512, 1n);
v6512 = v6520;
}
return v6512;
}
function module_fn_243(p_s, p_start) {
let v6523 = 0n;
let v6524 = p_start;
while (true) {
let v6525 = rt_add(p_start, 4n);
if (!((v6524<v6525))) break;
let v6527 = rt_byteAt(p_s, v6524);
let v6528 = v6527;
let v6529 = rt_mul(v6523, 16n);
v6523 = v6529;
let v6530 = (v6528>=48n);
if (v6530) {
v6530 = (v6528<=57n); }
if (v6530) {
let v6532 = rt_sub(v6528, 48n);
let v6533 = rt_add(v6523, v6532);
v6523 = v6533;
}
else {
let v6534 = (v6528>=65n);
if (v6534) {
v6534 = (v6528<=70n); }
if (v6534) {
let v6536 = rt_sub(v6528, 55n);
let v6537 = rt_add(v6523, v6536);
v6523 = v6537;
}
else {
let v6538 = (v6528>=97n);
if (v6538) {
v6538 = (v6528<=102n); }
if (v6538) {
let v6540 = rt_sub(v6528, 87n);
let v6541 = rt_add(v6523, v6540);
v6523 = v6541;
}
else {
let v6543 = module_fn_241(p_s, v6524, "expected four hex digits");
let v6544 = ({ok:false,err:v6543});
return v6544;
}
}
}
let v6545 = rt_add(v6524, 1n);
v6524 = v6545;
}
let v6546 = ({ok:true,val:v6523});
return v6546;
}
function module_fn_244(p_s, p_start, p_out) {
let v6549 = rt_byteAt(p_s, p_start);
if ((v6549!=34n)) {
let v6551 = module_fn_241(p_s, p_start, "expected quoted key");
let v6552 = ({ok:false,err:v6551});
return v6552;
}
let v6553 = rt_add(p_start, 1n);
let v6554 = v6553;
let v6555 = v6554;
while (true) {
let v6556 = rt_bytes(p_s);
if (!((v6554<v6556))) break;
let v6558 = rt_byteAt(p_s, v6554);
let v6559 = v6558;
if ((v6559==34n)) {
let v6561 = rt_cut(p_s, v6555, v6554);
rt_pushText(p_out, v6561);
let v6562 = rt_add(v6554, 1n);
let v6563 = ({ok:true,val:v6562});
return v6563;
}
if ((v6559<32n)) {
let v6565 = module_fn_241(p_s, v6554, "control character in string");
let v6566 = ({ok:false,err:v6565});
return v6566;
}
if ((v6559==92n)) {
let v6568 = rt_cut(p_s, v6555, v6554);
rt_pushText(p_out, v6568);
let v6569 = rt_add(v6554, 1n);
v6554 = v6569;
let v6570 = rt_byteAt(p_s, v6554);
let v6571 = v6570;
let v6572 = (v6571==34n);
if (!v6572) {
v6572 = (v6571==92n); }
let v6573 = v6572;
if (!v6573) {
v6573 = (v6571==47n); }
if (v6573) {
let v6575 = rt_scalarText(v6571);
rt_pushText(p_out, v6575);
}
else {
if ((v6571==98n)) {
let v6577 = rt_scalarText(8n);
rt_pushText(p_out, v6577);
}
else {
if ((v6571==102n)) {
let v6579 = rt_scalarText(12n);
rt_pushText(p_out, v6579);
}
else {
if ((v6571==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v6571==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v6571==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v6571==117n)) {
let v6584 = rt_add(v6554, 1n);
let v6585 = module_fn_243(p_s, v6584);
if (!v6585.ok) {
return ({ok:false,err:v6585.err});
}
let v6586 = v6585.val;
let v6587 = rt_add(v6554, 4n);
v6554 = v6587;
let v6588 = v6586;
let v6589 = (v6586>=55296n);
if (v6589) {
v6589 = (v6586<=56319n); }
if (v6589) {
let v6591 = rt_add(v6554, 1n);
let v6592 = rt_byteAt(p_s, v6591);
let v6593 = (v6592!=92n);
if (!v6593) {
let v6594 = rt_add(v6554, 2n);
let v6595 = rt_byteAt(p_s, v6594);
v6593 = (v6595!=117n); }
if (v6593) {
let v6597 = rt_add(v6554, 1n);
let v6598 = module_fn_241(p_s, v6597, "expected low surrogate");
let v6599 = ({ok:false,err:v6598});
return v6599;
}
let v6600 = rt_add(v6554, 3n);
let v6601 = module_fn_243(p_s, v6600);
if (!v6601.ok) {
return ({ok:false,err:v6601.err});
}
let v6602 = v6601.val;
let v6603 = (v6602<56320n);
if (!v6603) {
v6603 = (v6602>57343n); }
if (v6603) {
let v6605 = rt_add(v6554, 3n);
let v6606 = module_fn_241(p_s, v6605, "invalid low surrogate");
let v6607 = ({ok:false,err:v6606});
return v6607;
}
let v6608 = rt_sub(v6586, 55296n);
let v6609 = rt_mul(v6608, 1024n);
let v6610 = rt_add(65536n, v6609);
let v6611 = rt_add(v6610, v6602);
let v6612 = rt_sub(v6611, 56320n);
v6588 = v6612;
let v6613 = rt_add(v6554, 6n);
v6554 = v6613;
}
else {
let v6614 = (v6586>=56320n);
if (v6614) {
v6614 = (v6586<=57343n); }
if (v6614) {
let v6616 = rt_sub(v6554, 3n);
let v6617 = module_fn_241(p_s, v6616, "unpaired surrogate");
let v6618 = ({ok:false,err:v6617});
return v6618;
}
}
if ((v6588==0n)) {
let v6620 = rt_sub(v6554, 3n);
let v6621 = module_fn_241(p_s, v6620, "NUL is not supported in GRAN text");
let v6622 = ({ok:false,err:v6621});
return v6622;
}
let v6623 = rt_scalarText(v6588);
rt_pushText(p_out, v6623);
}
else {
let v6625 = module_fn_241(p_s, v6554, "invalid escape");
let v6626 = ({ok:false,err:v6625});
return v6626;
}
}
}
}
}
}
}
let v6627 = rt_add(v6554, 1n);
v6555 = v6627;
}
let v6628 = rt_add(v6554, 1n);
v6554 = v6628;
}
let v6629 = module_fn_241(p_s, v6554, "unterminated string");
let v6630 = ({ok:false,err:v6629});
return v6630;
}
function module_fn_245(p_b) {
let v6633 = (p_b>=48n);
if (v6633) {
v6633 = (p_b<=57n); }
return v6633;
}
function module_fn_246(p_s, p_start) {
let v6636 = p_start;
let v6637 = rt_byteAt(p_s, v6636);
if ((v6637==45n)) {
let v6639 = rt_add(v6636, 1n);
v6636 = v6639;
}
let v6640 = rt_byteAt(p_s, v6636);
let v6641 = module_fn_245(v6640);
if ((!v6641)) {
let v6643 = module_fn_241(p_s, v6636, "expected digit");
let v6644 = ({ok:false,err:v6643});
return v6644;
}
let v6645 = rt_byteAt(p_s, v6636);
if ((v6645==48n)) {
let v6647 = rt_add(v6636, 1n);
v6636 = v6647;
}
else {
while (true) {
let v6649 = rt_byteAt(p_s, v6636);
let v6650 = module_fn_245(v6649);
if (!(v6650)) break;
let v6652 = rt_add(v6636, 1n);
v6636 = v6652;
}
}
let v6653 = rt_byteAt(p_s, v6636);
if ((v6653==46n)) {
let v6655 = rt_add(v6636, 1n);
v6636 = v6655;
let v6656 = rt_byteAt(p_s, v6636);
let v6657 = module_fn_245(v6656);
if ((!v6657)) {
let v6659 = module_fn_241(p_s, v6636, "expected fractional digit");
let v6660 = ({ok:false,err:v6659});
return v6660;
}
while (true) {
let v6661 = rt_byteAt(p_s, v6636);
let v6662 = module_fn_245(v6661);
if (!(v6662)) break;
let v6664 = rt_add(v6636, 1n);
v6636 = v6664;
}
}
let v6665 = rt_byteAt(p_s, v6636);
let v6666 = (v6665==69n);
if (!v6666) {
let v6667 = rt_byteAt(p_s, v6636);
v6666 = (v6667==101n); }
if (v6666) {
let v6669 = rt_add(v6636, 1n);
v6636 = v6669;
let v6670 = rt_byteAt(p_s, v6636);
let v6671 = (v6670==43n);
if (!v6671) {
let v6672 = rt_byteAt(p_s, v6636);
v6671 = (v6672==45n); }
if (v6671) {
let v6674 = rt_add(v6636, 1n);
v6636 = v6674;
}
let v6675 = rt_byteAt(p_s, v6636);
let v6676 = module_fn_245(v6675);
if ((!v6676)) {
let v6678 = module_fn_241(p_s, v6636, "expected exponent digit");
let v6679 = ({ok:false,err:v6678});
return v6679;
}
while (true) {
let v6680 = rt_byteAt(p_s, v6636);
let v6681 = module_fn_245(v6680);
if (!(v6681)) break;
let v6683 = rt_add(v6636, 1n);
v6636 = v6683;
}
}
let v6684 = ({ok:true,val:v6636});
return v6684;
}
function module_fn_247(p_doc, p_s, p_start, p_depth) {
let v6687 = rt_lookup(p_doc, "next");
let v6688 = rt_number(v6687);
let v6689 = v6688;
let v6690 = rt_add(v6689, 1n);
let v6691 = rt_digits(v6690);
rt_put(p_doc, "next", v6691);
let v6692 = rt_byteAt(p_s, p_start);
let v6693 = v6692;
let v6694 = p_start;
let v6695 = (v6693==123n);
if (!v6695) {
v6695 = (v6693==91n); }
if (v6695) {
if ((p_depth>=64n)) {
let v6698 = module_fn_241(p_s, v6694, "nesting exceeds 64 containers");
let v6699 = ({ok:false,err:v6698});
return v6699;
}
let v6700 = (v6693==123n);
if (v6700) {
let v6702 = module_fn_234(v6689, "kind");
rt_put(p_doc, v6702, "object");
}
else {
let v6704 = module_fn_234(v6689, "kind");
rt_put(p_doc, v6704, "array");
}
let v6705 = rt_add(v6694, 1n);
let v6706 = module_fn_242(p_s, v6705);
v6694 = v6706;
let v6707 = 0n;
while (true) {
let v6708 = rt_byteAt(p_s, v6694);
let v6709 = rt_add(v6693, 2n);
if (!((v6708!=v6709))) break;
if ((v6707>0n)) {
let v6712 = rt_byteAt(p_s, v6694);
if ((v6712!=44n)) {
let v6714 = module_fn_241(p_s, v6694, "expected comma or closing delimiter");
let v6715 = ({ok:false,err:v6714});
return v6715;
}
let v6716 = rt_add(v6694, 1n);
let v6717 = module_fn_242(p_s, v6716);
v6694 = v6717;
}
let v6718 = rt_lookup(p_doc, "next");
let v6719 = rt_number(v6718);
let v6720 = v6719;
if (v6700) {
let v6722 = rt_dictionary();
let v6723 = v6722;
let v6724 = module_fn_244(p_s, v6694, v6723);
if (!v6724.ok) {
return ({ok:false,err:v6724.err});
}
let v6725 = v6724.val;
let v6726 = rt_finish(v6723);
let v6727 = v6726;
let v6728 = module_fn_240(p_doc, v6689, v6727);
if ((v6728>=0n)) {
let v6730 = module_fn_241(p_s, v6694, "duplicate object key");
let v6731 = ({ok:false,err:v6730});
return v6731;
}
let v6732 = rt_concat(":", v6727);
let v6733 = module_fn_234(v6689, v6732);
let v6734 = rt_digits(v6720);
rt_put(p_doc, v6733, v6734);
let v6735 = module_fn_234(v6720, "key");
rt_put(p_doc, v6735, v6727);
let v6736 = module_fn_242(p_s, v6725);
v6694 = v6736;
let v6737 = rt_byteAt(p_s, v6694);
if ((v6737!=58n)) {
let v6739 = module_fn_241(p_s, v6694, "expected colon after key");
let v6740 = ({ok:false,err:v6739});
return v6740;
}
let v6741 = rt_add(v6694, 1n);
let v6742 = module_fn_242(p_s, v6741);
v6694 = v6742;
}
let v6743 = rt_digits(v6707);
let v6744 = module_fn_234(v6689, v6743);
let v6745 = rt_digits(v6720);
rt_put(p_doc, v6744, v6745);
let v6746 = rt_add(p_depth, 1n);
let v6747 = module_fn_247(p_doc, p_s, v6694, v6746);
if (!v6747.ok) {
return ({ok:false,err:v6747.err});
}
let v6748 = v6747.val;
let v6749 = module_fn_242(p_s, v6748);
v6694 = v6749;
let v6750 = rt_add(v6707, 1n);
v6707 = v6750;
}
let v6751 = module_fn_234(v6689, "size");
let v6752 = rt_digits(v6707);
rt_put(p_doc, v6751, v6752);
let v6753 = rt_add(v6694, 1n);
let v6754 = ({ok:true,val:v6753});
return v6754;
}
if ((v6693==34n)) {
let v6756 = rt_dictionary();
let v6757 = v6756;
let v6758 = module_fn_244(p_s, v6694, v6757);
if (!v6758.ok) {
return ({ok:false,err:v6758.err});
}
let v6759 = v6758.val;
let v6760 = module_fn_234(v6689, "kind");
rt_put(p_doc, v6760, "string");
let v6761 = module_fn_234(v6689, "value");
let v6762 = rt_finish(v6757);
rt_put(p_doc, v6761, v6762);
let v6763 = ({ok:true,val:v6759});
return v6763;
}
let v6764 = (v6693==45n);
if (!v6764) {
let v6765 = module_fn_245(v6693);
v6764 = v6765; }
if (v6764) {
let v6767 = module_fn_246(p_s, v6694);
if (!v6767.ok) {
return ({ok:false,err:v6767.err});
}
let v6768 = v6767.val;
let v6769 = module_fn_234(v6689, "kind");
rt_put(p_doc, v6769, "number");
let v6770 = module_fn_234(v6689, "value");
let v6771 = rt_cut(p_s, v6694, v6768);
rt_put(p_doc, v6770, v6771);
let v6772 = ({ok:true,val:v6768});
return v6772;
}
let v6773 = "null";
if ((v6693==116n)) {
v6773 = "true";
}
else {
if ((v6693==102n)) {
v6773 = "false";
}
else {
if ((v6693!=110n)) {
let v6777 = module_fn_241(p_s, v6694, "expected JSON value");
let v6778 = ({ok:false,err:v6777});
return v6778;
}
}
}
while (true) {
let v6779 = rt_sub(v6694, p_start);
let v6780 = rt_bytes(v6773);
if (!((v6779<v6780))) break;
let v6782 = rt_byteAt(p_s, v6694);
let v6783 = rt_sub(v6694, p_start);
let v6784 = rt_byteAt(v6773, v6783);
if ((v6782!=v6784)) {
let v6786 = module_fn_241(p_s, v6694, "invalid literal");
let v6787 = ({ok:false,err:v6786});
return v6787;
}
let v6788 = rt_add(v6694, 1n);
v6694 = v6788;
}
if ((v6693==110n)) {
let v6790 = module_fn_234(v6689, "kind");
rt_put(p_doc, v6790, "null");
}
else {
let v6792 = module_fn_234(v6689, "kind");
rt_put(p_doc, v6792, "bool");
}
let v6793 = module_fn_234(v6689, "value");
rt_put(p_doc, v6793, v6773);
let v6794 = ({ok:true,val:v6694});
return v6794;
}
function module_fn_248(p_s) {
let v6797 = rt_dictionary();
let v6798 = v6797;
rt_put(v6798, "next", "0");
let v6799 = module_fn_242(p_s, 0n);
let v6800 = module_fn_247(v6798, p_s, v6799, 0n);
if (!v6800.ok) {
return ({ok:false,err:v6800.err});
}
let v6801 = v6800.val;
let v6802 = module_fn_242(p_s, v6801);
let v6803 = v6802;
let v6804 = rt_bytes(p_s);
if ((v6803!=v6804)) {
let v6806 = module_fn_241(p_s, v6803, "unexpected trailing data");
let v6807 = ({ok:false,err:v6806});
return v6807;
}
let v6808 = ({ok:true,val:v6798});
return v6808;
}
function module_fn_249(p_s) {
let v6811 = rt_dictionary();
let v6812 = v6811;
let v6813 = "0123456789abcdef";
rt_pushText(v6812, "\"");
let v6814 = 0n;
let v6815 = 0n;
while (true) {
let v6816 = rt_bytes(p_s);
if (!((v6814<v6816))) break;
let v6818 = rt_byteAt(p_s, v6814);
let v6819 = v6818;
let v6820 = (v6819==34n);
if (!v6820) {
v6820 = (v6819==92n); }
let v6821 = v6820;
if (!v6821) {
v6821 = (v6819<32n); }
if (v6821) {
let v6823 = rt_cut(p_s, v6815, v6814);
rt_pushText(v6812, v6823);
rt_pushText(v6812, "\\");
if ((v6819==10n)) {
rt_pushText(v6812, "n");
}
else {
if ((v6819==13n)) {
rt_pushText(v6812, "r");
}
else {
if ((v6819==9n)) {
rt_pushText(v6812, "t");
}
else {
if ((v6819<32n)) {
rt_pushText(v6812, "u00");
let v6828 = rt_div(v6819, 16n);
let v6829 = rt_div(v6819, 16n);
let v6830 = rt_add(v6829, 1n);
let v6831 = rt_cut(v6813, v6828, v6830);
rt_pushText(v6812, v6831);
let v6832 = rt_rem(v6819, 16n);
let v6833 = rt_rem(v6819, 16n);
let v6834 = rt_add(v6833, 1n);
let v6835 = rt_cut(v6813, v6832, v6834);
rt_pushText(v6812, v6835);
}
else {
let v6837 = rt_scalarText(v6819);
rt_pushText(v6812, v6837);
}
}
}
}
let v6838 = rt_add(v6814, 1n);
v6815 = v6838;
}
let v6839 = rt_add(v6814, 1n);
v6814 = v6839;
}
let v6840 = rt_cut(p_s, v6815, v6814);
rt_pushText(v6812, v6840);
rt_pushText(v6812, "\"");
let v6841 = rt_finish(v6812);
return v6841;
}
function module_fn_250(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v6845 = [];
return v6845;
}
let v6846 = rt_add(p_start, 1n);
if ((v6846==p_end)) {
let v6848 = [p_start];
return v6848;
}
let v6849 = rt_sub(p_end, p_start);
let v6850 = rt_div(v6849, 2n);
let v6851 = rt_add(p_start, v6850);
let v6852 = v6851;
let v6853 = module_fn_250(p_doc, p_id, p_start, v6852);
let v6854 = v6853;
let v6855 = module_fn_250(p_doc, p_id, v6852, p_end);
let v6856 = v6855;
let v6857 = 0n;
let v6858 = 0n;
let v6859 = [];
let v6860 = v6859;
while (true) {
let v6861 = rt_len(v6854);
let v6862 = (v6857<v6861);
if (!v6862) {
let v6863 = rt_len(v6856);
v6862 = (v6858<v6863); }
if (!(v6862)) break;
let v6865 = rt_len(v6856);
let v6866 = (v6858==v6865);
if (!v6866) {
let v6867 = rt_len(v6854);
let v6868 = (v6857<v6867);
if (v6868) {
let v6869 = rt_index(v6854, v6857);
let v6870 = module_fn_239(p_doc, p_id, v6869);
let v6871 = rt_index(v6856, v6858);
let v6872 = module_fn_239(p_doc, p_id, v6871);
let v6873 = rt_compareText(v6870, v6872);
v6868 = (v6873<0n); }
v6866 = v6868; }
if (v6866) {
let v6875 = rt_index(v6854, v6857);
let v6876 = rt_append(v6860, v6875);
v6860 = v6876;
let v6877 = rt_add(v6857, 1n);
v6857 = v6877;
}
else {
let v6879 = rt_index(v6856, v6858);
let v6880 = rt_append(v6860, v6879);
v6860 = v6880;
let v6881 = rt_add(v6858, 1n);
v6858 = v6881;
}
}
return v6860;
}
function module_fn_251(p_doc, p_id, p_out, p_depth) {
let v6884 = module_fn_235(p_doc, p_id);
let v6885 = v6884;
let v6886 = rt_eq(v6885, "array");
if (!v6886) {
v6886 = rt_eq(v6885, "object"); }
if (v6886) {
if ((p_depth>=64n)) {
let v6889 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v6889;
}
let v6890 = rt_eq(v6885, "object");
let v6891 = [];
let v6892 = v6891;
if (v6890) {
let v6894 = module_fn_237(p_doc, p_id);
let v6895 = module_fn_250(p_doc, p_id, 0n, v6894);
v6892 = v6895;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v6897 = 0n;
while (true) {
let v6898 = module_fn_237(p_doc, p_id);
if (!((v6897<v6898))) break;
if ((v6897>0n)) {
rt_pushText(p_out, ",");
}
let v6901 = v6897;
if (v6890) {
let v6903 = rt_index(v6892, v6897);
v6901 = v6903;
let v6904 = module_fn_239(p_doc, p_id, v6901);
let v6905 = module_fn_249(v6904);
rt_pushText(p_out, v6905);
rt_pushText(p_out, ":");
}
let v6906 = module_fn_238(p_doc, p_id, v6901);
let v6907 = rt_add(p_depth, 1n);
let v6908 = module_fn_251(p_doc, v6906, p_out, v6907);
if (!v6908.ok) {
return ({ok:false,err:v6908.err});
}
let v6909 = v6908.val;
let v6910 = rt_add(v6897, 1n);
v6897 = v6910;
}
if (v6890) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v6885, "string")) {
let v6914 = module_fn_236(p_doc, p_id);
let v6915 = module_fn_249(v6914);
rt_pushText(p_out, v6915);
}
else {
let v6916 = rt_eq(v6885, "number");
if (!v6916) {
v6916 = rt_eq(v6885, "bool"); }
let v6917 = v6916;
if (!v6917) {
v6917 = rt_eq(v6885, "null"); }
if (v6917) {
let v6919 = module_fn_236(p_doc, p_id);
rt_pushText(p_out, v6919);
}
else {
let v6921 = ({ok:false,err:"invalid JSON node"});
return v6921;
}
}
}
let v6922 = ({ok:true,val:true});
return v6922;
}
function module_fn_252(p_doc) {
let v6925 = rt_dictionary();
let v6926 = v6925;
let v6927 = module_fn_251(p_doc, 0n, v6926, 0n);
if (!v6927.ok) {
return ({ok:false,err:v6927.err});
}
let v6928 = v6927.val;
let v6929 = rt_finish(v6926);
let v6930 = ({ok:true,val:v6929});
return v6930;
}
function module_fn_253(p_doc, p_parent, p_key, p_tag, p_text) {
let v6933 = module_fn_235(p_doc, p_parent);
let v6934 = v6933;
let v6935 = !rt_eq(v6934, "object");
if (v6935) {
v6935 = !rt_eq(v6934, "array"); }
if (v6935) {
let v6937 = ({ok:false,err:"expected container"});
return v6937;
}
let v6938 = rt_eq(v6934, "object");
if (v6938) {
let v6939 = module_fn_240(p_doc, p_parent, p_key);
v6938 = (v6939>=0n); }
if (v6938) {
let v6941 = ({ok:false,err:"duplicate object key"});
return v6941;
}
if (rt_eq(p_tag, "number")) {
let v6943 = module_fn_246(p_text, 0n);
if (!v6943.ok) {
return ({ok:false,err:v6943.err});
}
let v6944 = v6943.val;
let v6945 = rt_bytes(p_text);
if ((v6944!=v6945)) {
let v6947 = ({ok:false,err:"invalid JSON number"});
return v6947;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v6949 = !rt_eq(p_text, "true");
if (v6949) {
v6949 = !rt_eq(p_text, "false"); }
if (v6949) {
let v6951 = ({ok:false,err:"invalid JSON boolean"});
return v6951;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v6954 = ({ok:false,err:"expected null"});
return v6954;
}
}
else {
let v6955 = !rt_eq(p_tag, "string");
if (v6955) {
v6955 = !rt_eq(p_tag, "array"); }
let v6956 = v6955;
if (v6956) {
v6956 = !rt_eq(p_tag, "object"); }
if (v6956) {
let v6958 = ({ok:false,err:"invalid JSON type"});
return v6958;
}
}
}
}
let v6959 = rt_lookup(p_doc, "next");
let v6960 = rt_number(v6959);
let v6961 = v6960;
let v6962 = rt_add(v6961, 1n);
let v6963 = rt_digits(v6962);
rt_put(p_doc, "next", v6963);
let v6964 = module_fn_237(p_doc, p_parent);
let v6965 = v6964;
let v6966 = rt_digits(v6965);
let v6967 = module_fn_234(p_parent, v6966);
let v6968 = rt_digits(v6961);
rt_put(p_doc, v6967, v6968);
let v6969 = module_fn_234(p_parent, "size");
let v6970 = rt_add(v6965, 1n);
let v6971 = rt_digits(v6970);
rt_put(p_doc, v6969, v6971);
if (rt_eq(v6934, "object")) {
let v6973 = rt_concat(":", p_key);
let v6974 = module_fn_234(p_parent, v6973);
let v6975 = rt_digits(v6961);
rt_put(p_doc, v6974, v6975);
let v6976 = module_fn_234(v6961, "key");
rt_put(p_doc, v6976, p_key);
}
let v6977 = module_fn_234(v6961, "kind");
rt_put(p_doc, v6977, p_tag);
let v6978 = rt_eq(p_tag, "object");
if (!v6978) {
v6978 = rt_eq(p_tag, "array"); }
if (v6978) {
let v6980 = module_fn_234(v6961, "size");
rt_put(p_doc, v6980, "0");
}
else {
let v6982 = module_fn_234(v6961, "value");
rt_put(p_doc, v6982, p_text);
}
let v6983 = ({ok:true,val:v6961});
return v6983;
}
function module_fn_254(p_doc, p_id, p_text) {
let v6986 = module_fn_235(p_doc, p_id);
if (!rt_eq(v6986, "string")) {
return false;
}
let v6988 = module_fn_234(p_id, "value");
rt_put(p_doc, v6988, p_text);
return true;
}
function module_fn_255(p_s, p_i) {
let v6991 = rt_byteAt(p_s, p_i);
let v6992 = v6991;
if ((v6992<128n)) {
let v6994 = rt_add(p_i, 1n);
return v6994;
}
if ((v6992<224n)) {
let v6996 = rt_add(p_i, 2n);
return v6996;
}
if ((v6992<240n)) {
let v6998 = rt_add(p_i, 3n);
return v6998;
}
let v6999 = rt_add(p_i, 4n);
return v6999;
}
function module_fn_256(p_s) {
let v7002 = 0n;
let v7003 = 0n;
while (true) {
let v7004 = rt_bytes(p_s);
if (!((v7002<v7004))) break;
let v7006 = module_fn_255(p_s, v7002);
v7002 = v7006;
let v7007 = rt_add(v7003, 1n);
v7003 = v7007;
}
return v7003;
}
function module_fn_257(p_s, p_start, p_end) {
let v7010 = (p_start<0n);
if (!v7010) {
v7010 = (p_end<p_start); }
if (v7010) {
let v7012 = ({ok:false,err:"invalid scalar range"});
return v7012;
}
let v7013 = 0n;
let v7014 = 0n;
let v7015 = 0n;
while (true) {
if (!((v7014<p_end))) break;
let v7017 = rt_bytes(p_s);
if ((v7013>=v7017)) {
let v7019 = ({ok:false,err:"invalid scalar range"});
return v7019;
}
let v7020 = module_fn_255(p_s, v7013);
v7013 = v7020;
let v7021 = rt_add(v7014, 1n);
v7014 = v7021;
if ((v7014==p_start)) {
v7015 = v7013;
}
}
let v7023 = rt_cut(p_s, v7015, v7013);
let v7024 = ({ok:true,val:v7023});
return v7024;
}
function module_fn_258(p_s, p_i) {
let v7027 = (p_i<0n);
if (!v7027) {
let v7028 = rt_bytes(p_s);
v7027 = (p_i>=v7028); }
if (v7027) {
let v7030 = ({ok:false,err:"invalid scalar index"});
return v7030;
}
let v7031 = rt_add(p_i, 1n);
let v7032 = module_fn_257(p_s, p_i, v7031);
return v7032;
}
function module_fn_259(p_s) {
let v7035 = rt_dictionary();
let v7036 = v7035;
let v7037 = rt_bytes(p_s);
let v7038 = v7037;
while (true) {
if (!((v7038>0n))) break;
let v7040 = rt_sub(v7038, 1n);
let v7041 = v7040;
while (true) {
let v7042 = (v7041>0n);
if (v7042) {
let v7043 = rt_byteAt(p_s, v7041);
v7042 = (v7043>=128n); }
let v7044 = v7042;
if (v7044) {
let v7045 = rt_byteAt(p_s, v7041);
v7044 = (v7045<192n); }
if (!(v7044)) break;
let v7047 = rt_sub(v7041, 1n);
v7041 = v7047;
}
let v7048 = rt_cut(p_s, v7041, v7038);
rt_pushText(v7036, v7048);
v7038 = v7041;
}
let v7049 = rt_finish(v7036);
return v7049;
}
function module_fn_260(p_s, p_i) {
let v7052 = rt_byteAt(p_s, p_i);
let v7053 = v7052;
if ((v7053<128n)) {
let v7055 = (v7053==32n);
if (!v7055) {
let v7056 = (v7053>=9n);
if (v7056) {
v7056 = (v7053<=13n); }
v7055 = v7056; }
return v7055;
}
let v7057 = rt_add(p_i, 1n);
let v7058 = rt_byteAt(p_s, v7057);
let v7059 = v7058;
let v7060 = rt_add(p_i, 2n);
let v7061 = rt_byteAt(p_s, v7060);
let v7062 = v7061;
let v7063 = (v7053==194n);
if (v7063) {
let v7064 = (v7059==133n);
if (!v7064) {
v7064 = (v7059==160n); }
v7063 = v7064; }
let v7065 = v7063;
if (!v7065) {
let v7066 = (v7053==225n);
if (v7066) {
v7066 = (v7059==154n); }
let v7067 = v7066;
if (v7067) {
v7067 = (v7062==128n); }
v7065 = v7067; }
let v7068 = v7065;
if (!v7068) {
let v7069 = (v7053==226n);
if (v7069) {
v7069 = (v7059==128n); }
let v7070 = v7069;
if (v7070) {
let v7071 = (v7062>=128n);
if (v7071) {
v7071 = (v7062<=138n); }
let v7072 = v7071;
if (!v7072) {
v7072 = (v7062==168n); }
let v7073 = v7072;
if (!v7073) {
v7073 = (v7062==169n); }
let v7074 = v7073;
if (!v7074) {
v7074 = (v7062==175n); }
v7070 = v7074; }
v7068 = v7070; }
let v7075 = v7068;
if (!v7075) {
let v7076 = (v7053==226n);
if (v7076) {
v7076 = (v7059==129n); }
let v7077 = v7076;
if (v7077) {
v7077 = (v7062==159n); }
v7075 = v7077; }
let v7078 = v7075;
if (!v7078) {
let v7079 = (v7053==227n);
if (v7079) {
v7079 = (v7059==128n); }
let v7080 = v7079;
if (v7080) {
v7080 = (v7062==128n); }
v7078 = v7080; }
return v7078;
}
function module_fn_261(p_s) {
let v7083 = 0n;
while (true) {
let v7084 = rt_bytes(p_s);
let v7085 = (v7083<v7084);
if (v7085) {
let v7086 = module_fn_260(p_s, v7083);
v7085 = v7086; }
if (!(v7085)) break;
let v7088 = module_fn_255(p_s, v7083);
v7083 = v7088;
}
let v7089 = v7083;
let v7090 = v7083;
while (true) {
let v7091 = rt_bytes(p_s);
if (!((v7089<v7091))) break;
let v7093 = module_fn_255(p_s, v7089);
let v7094 = v7093;
let v7095 = module_fn_260(p_s, v7089);
if ((!v7095)) {
v7090 = v7094;
}
v7089 = v7094;
}
let v7097 = rt_cut(p_s, v7083, v7090);
return v7097;
}
function module_fn_262(p_s) {
let v7100 = module_fn_261(p_s);
return rt_eq(v7100, "");
}
function module_fn_263(p_s, p_width, p_fill) {
let v7103 = rt_dictionary();
let v7104 = v7103;
let v7105 = module_fn_256(p_s);
let v7106 = v7105;
while (true) {
if (!((v7106<p_width))) break;
rt_pushText(v7104, p_fill);
let v7108 = rt_add(v7106, 1n);
v7106 = v7108;
}
let v7109 = rt_finish(v7104);
return v7109;
}
function module_fn_264(p_s, p_width, p_fill) {
let v7112 = module_fn_263(p_s, p_width, p_fill);
let v7113 = rt_concat(v7112, p_s);
return v7113;
}
function module_fn_265(p_s, p_width, p_fill) {
let v7116 = module_fn_263(p_s, p_width, p_fill);
let v7117 = rt_concat(p_s, v7116);
return v7117;
}
function module_fn_266(p_s, p_i, p_target) {
let v7120 = (p_i<0n);
if (!v7120) {
let v7121 = rt_bytes(p_s);
let v7122 = rt_bytes(p_target);
let v7123 = rt_sub(v7121, v7122);
v7120 = (p_i>v7123); }
if (v7120) {
return false;
}
let v7125 = 0n;
while (true) {
let v7126 = rt_bytes(p_target);
if (!((v7125<v7126))) break;
let v7128 = rt_add(p_i, v7125);
let v7129 = rt_byteAt(p_s, v7128);
let v7130 = rt_byteAt(p_target, v7125);
if ((v7129!=v7130)) {
return false;
}
let v7132 = rt_add(v7125, 1n);
v7125 = v7132;
}
return true;
}
function module_fn_267(p_s, p_target) {
let v7135 = 0n;
while (true) {
let v7136 = rt_bytes(p_s);
if (!((v7135<=v7136))) break;
let v7138 = module_fn_266(p_s, v7135, p_target);
if (v7138) {
return v7135;
}
let v7140 = module_fn_255(p_s, v7135);
v7135 = v7140;
}
let v7141 = rt_neg(1n);
return v7141;
}
function module_fn_268(p_s, p_target) {
let v7144 = module_fn_267(p_s, p_target);
let v7145 = v7144;
if ((v7145<0n)) {
let v7147 = ({ok:false,err:"delimiter not found"});
return v7147;
}
let v7148 = rt_cut(p_s, 0n, v7145);
let v7149 = ({ok:true,val:v7148});
return v7149;
}
function module_fn_269(p_s, p_target) {
let v7152 = module_fn_267(p_s, p_target);
let v7153 = v7152;
if ((v7153<0n)) {
let v7155 = ({ok:false,err:"delimiter not found"});
return v7155;
}
let v7156 = rt_bytes(p_target);
let v7157 = rt_add(v7153, v7156);
let v7158 = rt_bytes(p_s);
let v7159 = rt_cut(p_s, v7157, v7158);
let v7160 = ({ok:true,val:v7159});
return v7160;
}
function module_fn_270(p_t) {
let v7163 = rt_hasKey(p_t, "length");
if ((!v7163)) {
return 0n;
}
let v7165 = rt_lookup(p_t, "length");
let v7166 = rt_number(v7165);
return v7166;
}
function module_fn_271(p_t, p_value) {
let v7169 = module_fn_270(p_t);
let v7170 = v7169;
let v7171 = rt_digits(v7170);
rt_put(p_t, v7171, p_value);
let v7172 = rt_add(v7170, 1n);
let v7173 = rt_digits(v7172);
rt_put(p_t, "length", v7173);
}
function module_fn_272(p_t, p_i) {
let v7176 = rt_digits(p_i);
let v7177 = rt_lookup(p_t, v7176);
return v7177;
}
function module_fn_273(p_s, p_separator) {
let v7180 = rt_dictionary();
let v7181 = v7180;
let v7182 = 0n;
let v7183 = 0n;
while (true) {
let v7184 = rt_bytes(p_s);
if (!((v7182<v7184))) break;
if (rt_eq(p_separator, "")) {
let v7187 = module_fn_255(p_s, v7182);
let v7188 = v7187;
let v7189 = rt_cut(p_s, v7182, v7188);
module_fn_271(v7181, v7189);
v7182 = v7188;
}
else {
let v7190 = module_fn_266(p_s, v7182, p_separator);
if (v7190) {
let v7192 = rt_cut(p_s, v7183, v7182);
module_fn_271(v7181, v7192);
let v7193 = rt_bytes(p_separator);
let v7194 = rt_add(v7182, v7193);
v7182 = v7194;
v7183 = v7182;
}
else {
let v7196 = module_fn_255(p_s, v7182);
v7182 = v7196;
}
}
}
if (!rt_eq(p_separator, "")) {
let v7198 = rt_cut(p_s, v7183, v7182);
module_fn_271(v7181, v7198);
}
return v7181;
}
function module_fn_274(p_s) {
let v7201 = rt_dictionary();
let v7202 = v7201;
let v7203 = 0n;
while (true) {
let v7204 = rt_bytes(p_s);
if (!((v7203<v7204))) break;
let v7206 = module_fn_260(p_s, v7203);
if (v7206) {
let v7208 = module_fn_255(p_s, v7203);
v7203 = v7208;
}
else {
let v7210 = v7203;
while (true) {
let v7211 = rt_bytes(p_s);
let v7212 = (v7203<v7211);
if (v7212) {
let v7213 = module_fn_260(p_s, v7203);
v7212 = (!v7213); }
if (!(v7212)) break;
let v7215 = module_fn_255(p_s, v7203);
v7203 = v7215;
}
let v7216 = rt_cut(p_s, v7210, v7203);
module_fn_271(v7202, v7216);
}
}
return v7202;
}
function module_fn_275(p_s) {
let v7219 = rt_dictionary();
let v7220 = v7219;
let v7221 = 0n;
let v7222 = 0n;
while (true) {
let v7223 = rt_bytes(p_s);
if (!((v7222<v7223))) break;
let v7225 = rt_byteAt(p_s, v7222);
if ((v7225==10n)) {
let v7227 = v7222;
let v7228 = (v7222>v7221);
if (v7228) {
let v7229 = rt_sub(v7222, 1n);
let v7230 = rt_byteAt(p_s, v7229);
v7228 = (v7230==13n); }
if (v7228) {
let v7232 = rt_sub(v7227, 1n);
v7227 = v7232;
}
let v7233 = rt_cut(p_s, v7221, v7227);
module_fn_271(v7220, v7233);
let v7234 = rt_add(v7222, 1n);
v7221 = v7234;
}
let v7235 = rt_add(v7222, 1n);
v7222 = v7235;
}
if ((v7221<v7222)) {
let v7237 = rt_cut(p_s, v7221, v7222);
module_fn_271(v7220, v7237);
}
return v7220;
}
function module_fn_276(p_t, p_separator) {
let v7240 = rt_dictionary();
let v7241 = v7240;
let v7242 = 0n;
while (true) {
let v7243 = module_fn_270(p_t);
if (!((v7242<v7243))) break;
if ((v7242>0n)) {
rt_pushText(v7241, p_separator);
}
let v7246 = module_fn_272(p_t, v7242);
rt_pushText(v7241, v7246);
let v7247 = rt_add(v7242, 1n);
v7242 = v7247;
}
let v7248 = rt_finish(v7241);
return v7248;
}
function module_fn_277(p_s, p_target, p_replacement) {
let v7251 = module_fn_273(p_s, p_target);
let v7252 = module_fn_276(v7251, p_replacement);
let v7253 = v7252;
if (!rt_eq(p_target, "")) {
return v7253;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v7256 = rt_concat(p_replacement, v7253);
let v7257 = rt_concat(v7256, p_replacement);
return v7257;
}
function module_fn_278(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v7261 = module_fn_256(p_s);
let v7262 = rt_add(v7261, 1n);
return v7262;
}
let v7263 = module_fn_273(p_s, p_target);
let v7264 = module_fn_270(v7263);
let v7265 = rt_sub(v7264, 1n);
return v7265;
}
function module_fn_279(p_s, p_upperCase) {
let v7268 = rt_dictionary();
let v7269 = v7268;
let v7270 = 0n;
while (true) {
let v7271 = rt_bytes(p_s);
if (!((v7270<v7271))) break;
let v7273 = rt_byteAt(p_s, v7270);
let v7274 = v7273;
let v7275 = module_fn_255(p_s, v7270);
let v7276 = v7275;
let v7277 = p_upperCase;
if (v7277) {
v7277 = (v7274>=97n); }
let v7278 = v7277;
if (v7278) {
v7278 = (v7274<=122n); }
if (v7278) {
let v7280 = rt_sub(v7274, 32n);
let v7281 = rt_scalarText(v7280);
rt_pushText(v7269, v7281);
}
else {
let v7282 = (!p_upperCase);
if (v7282) {
v7282 = (v7274>=65n); }
let v7283 = v7282;
if (v7283) {
v7283 = (v7274<=90n); }
if (v7283) {
let v7285 = rt_add(v7274, 32n);
let v7286 = rt_scalarText(v7285);
rt_pushText(v7269, v7286);
}
else {
let v7288 = rt_cut(p_s, v7270, v7276);
rt_pushText(v7269, v7288);
}
}
v7270 = v7276;
}
let v7289 = rt_finish(v7269);
return v7289;
}
function module_fn_280(p_s) {
let v7292 = module_fn_279(p_s, true);
return v7292;
}
function module_fn_281(p_s) {
let v7295 = module_fn_279(p_s, false);
return v7295;
}
reset(); g_main();
