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
v3345 = rt_eq(p_k, "Float"); }
let v3346 = v3345;
if (!v3346) {
v3346 = rt_eq(p_k, "Byte"); }
let v3347 = v3346;
if (!v3347) {
v3347 = rt_eq(p_k, "UInt"); }
let v3348 = v3347;
if (!v3348) {
let v3349 = g_isTask(p_k);
v3348 = v3349; }
let v3350 = v3348;
if (!v3350) {
v3350 = rt_eq(p_k, "Task"); }
let v3351 = v3350;
if (!v3351) {
v3351 = rt_eq(p_k, "IntFn"); }
let v3352 = v3351;
if (!v3352) {
v3352 = rt_eq(p_k, "Option"); }
let v3353 = v3352;
if (!v3353) {
v3353 = rt_eq(p_k, "Result"); }
if (v3353) {
let v3355 = rt_concat("unsupported wasm type ", p_k);
g_error(p_t, v3355);
}
}
function module_fn_160(p_t, p_k) {
module_fn_159(p_t, p_k);
let v3358 = module_fn_149(p_t, "wlocals");
let v3359 = v3358;
if ((v3359>=4096n)) {
g_error(p_t, "too many wasm locals");
}
let v3361 = module_fn_145(v3359);
return v3361;
}
function module_fn_161(p_t, p_k) {
if (rt_eq(p_k, "Unit")) {
let v3365 = g_Expr(p_k, "");
return v3365;
}
let v3366 = module_fn_160(p_t, p_k);
let v3367 = v3366;
let v3368 = rt_concat("21", v3367);
module_fn_156(p_t, v3368);
let v3369 = g_Expr(p_k, v3367);
return v3369;
}
function module_fn_162(p_t, p_k, p_value) {
module_fn_159(p_t, p_k);
if (rt_eq(p_k, "Str")) {
let v3373 = g_key("wstring", p_value);
let v3374 = v3373;
let v3375 = rt_hasKey(p_t, v3374);
if ((!v3375)) {
let v3377 = rt_lookup(p_t, "wdata");
let v3378 = rt_bytes(v3377);
let v3379 = rt_div(v3378, 2n);
let v3380 = v3379;
let v3381 = module_fn_90(p_value);
let v3382 = v3381;
let v3383 = rt_lookup(p_t, "wdata");
let v3384 = rt_concat(v3383, v3382);
rt_put(p_t, "wdata", v3384);
let v3385 = module_fn_146(v3380);
let v3386 = rt_bytes(v3382);
let v3387 = rt_div(v3386, 2n);
let v3388 = module_fn_146(v3387);
let v3389 = rt_concat("42", v3388);
let v3390 = g_cat("42", v3385, v3389);
rt_put(p_t, v3374, v3390);
}
let v3391 = rt_lookup(p_t, v3374);
let v3392 = module_fn_153(p_t, "gran_literal");
let v3393 = g_cat(v3391, "10", v3392);
module_fn_156(p_t, v3393);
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
let v3397 = rt_number(p_value);
let v3398 = module_fn_146(v3397);
let v3399 = rt_concat("42", v3398);
module_fn_156(p_t, v3399);
}
}
}
let v3400 = module_fn_161(p_t, p_k);
return v3400;
}
function module_fn_163(p_t, p_k, p_symbol, p_values) {
let v3403 = 0n;
let v3404 = 0n;
while (true) {
let v3405 = rt_bytes(p_values);
let v3406 = (v3403<=v3405);
if (v3406) {
v3406 = !rt_eq(p_values, ""); }
if (!(v3406)) break;
let v3408 = rt_bytes(p_values);
let v3409 = (v3403==v3408);
if (!v3409) {
let v3410 = rt_byteAt(p_values, v3403);
v3409 = (v3410==44n); }
if (v3409) {
let v3412 = rt_cut(p_values, v3404, v3403);
let v3413 = rt_concat("20", v3412);
module_fn_156(p_t, v3413);
let v3414 = rt_add(v3403, 2n);
v3404 = v3414;
}
let v3415 = rt_add(v3403, 1n);
v3403 = v3415;
}
if (rt_eq(p_symbol, "gran_not")) {
module_fn_156(p_t, "50ad");
}
else {
if (rt_eq(p_symbol, "gran_neg")) {
module_fn_156(p_t, "427f10");
let v3418 = module_fn_153(p_t, "mul");
module_fn_156(p_t, v3418);
}
else {
if (rt_eq(p_symbol, "gran_div")) {
module_fn_156(p_t, "7f");
}
else {
if (rt_eq(p_symbol, "gran_rem")) {
module_fn_156(p_t, "7f1a");
let v3421 = module_fn_80(p_values, 0n, 44n);
let v3422 = v3421;
let v3423 = rt_cut(p_values, 0n, v3422);
let v3424 = g_cat("20", v3423, "20");
module_fn_156(p_t, v3424);
let v3425 = rt_add(v3422, 2n);
let v3426 = rt_bytes(p_values);
let v3427 = rt_cut(p_values, v3425, v3426);
let v3428 = rt_concat(v3427, "81");
module_fn_156(p_t, v3428);
}
else {
let v3430 = p_symbol;
let v3431 = rt_eq(p_symbol, "gran_add");
if (!v3431) {
v3431 = rt_eq(p_symbol, "gran_sub"); }
let v3432 = v3431;
if (!v3432) {
v3432 = rt_eq(p_symbol, "gran_mul"); }
if (v3432) {
let v3434 = rt_cut(p_symbol, 5n, 8n);
v3430 = v3434;
}
let v3435 = module_fn_153(p_t, v3430);
let v3436 = rt_concat("10", v3435);
module_fn_156(p_t, v3436);
}
}
}
}
let v3437 = module_fn_161(p_t, p_k);
return v3437;
}
function module_fn_164(p_t, p_op, p_a, p_b) {
let v3440 = rt_concat("20", p_b.m_code);
let v3441 = g_cat("20", p_a.m_code, v3440);
module_fn_156(p_t, v3441);
if (rt_eq(p_a.m_kind, "Str")) {
let v3443 = module_fn_153(p_t, "gran_eq");
let v3444 = rt_concat("10", v3443);
module_fn_156(p_t, v3444);
if (rt_eq(p_op, "!=")) {
module_fn_156(p_t, "50ad");
}
}
else {
let v3447 = "51";
if (rt_eq(p_op, "!=")) {
v3447 = "52";
}
if (rt_eq(p_op, "<")) {
v3447 = "53";
}
if (rt_eq(p_op, ">")) {
v3447 = "55";
}
if (rt_eq(p_op, "<=")) {
v3447 = "57";
}
if (rt_eq(p_op, ">=")) {
v3447 = "59";
}
let v3453 = rt_concat(v3447, "ad");
module_fn_156(p_t, v3453);
}
let v3454 = module_fn_161(p_t, "Bool");
return v3454;
}
function module_fn_165(p_t, p_local, p_invert) {
let v3457 = rt_concat("20", p_local);
module_fn_156(p_t, v3457);
if (p_invert) {
module_fn_156(p_t, "50");
}
else {
module_fn_156(p_t, "a7");
}
module_fn_156(p_t, "0440");
}
function module_fn_166(p_id, p_n, p_data) {
let v3462 = module_fn_145(p_n);
let v3463 = rt_concat(v3462, p_data);
let v3464 = module_fn_147(v3463);
let v3465 = rt_concat(p_id, v3464);
return v3465;
}
function module_fn_167(p_t) {
let v3468 = rt_dictionary();
let v3469 = v3468;
rt_pushText(v3469, "0061736d01000000");
let v3470 = module_fn_148(p_t, "wtypes");
let v3471 = rt_lookup(p_t, "wtype");
let v3472 = module_fn_166("01", v3470, v3471);
rt_pushText(v3469, v3472);
let v3473 = module_fn_148(p_t, "wimports");
let v3474 = rt_lookup(p_t, "wimport");
let v3475 = module_fn_166("02", v3473, v3474);
rt_pushText(v3469, v3475);
let v3476 = module_fn_148(p_t, "wfunctions");
let v3477 = v3476;
let v3478 = rt_dictionary();
let v3479 = v3478;
let v3480 = rt_dictionary();
let v3481 = v3480;
let v3482 = 0n;
while (true) {
if (!((v3482<v3477))) break;
let v3484 = rt_digits(v3482);
let v3485 = g_key("wsymbol", v3484);
let v3486 = rt_lookup(p_t, v3485);
let v3487 = v3486;
let v3488 = g_key("wbody", v3487);
let v3489 = rt_hasKey(p_t, v3488);
if ((!v3489)) {
let v3491 = rt_concat("missing wasm function ", v3487);
g_error(p_t, v3491);
}
let v3492 = g_key("wsig", v3487);
let v3493 = rt_lookup(p_t, v3492);
rt_pushText(v3479, v3493);
let v3494 = g_key("wbody", v3487);
let v3495 = rt_lookup(p_t, v3494);
rt_pushText(v3481, v3495);
let v3496 = rt_add(v3482, 1n);
v3482 = v3496;
}
let v3497 = rt_finish(v3479);
let v3498 = module_fn_166("03", v3477, v3497);
rt_pushText(v3469, v3498);
let v3499 = rt_lookup(p_t, "wdata");
let v3500 = v3499;
let v3501 = rt_bytes(v3500);
let v3502 = rt_div(v3501, 2n);
let v3503 = rt_add(v3502, 65535n);
let v3504 = rt_div(v3503, 65536n);
let v3505 = module_fn_145(v3504);
let v3506 = v3505;
let v3507 = g_cat("01", v3506, v3506);
let v3508 = module_fn_166("05", 1n, v3507);
rt_pushText(v3469, v3508);
let v3509 = module_fn_153(p_t, "g_main");
let v3510 = g_cat("046d61696e00", v3509, "066d656d6f72790200");
let v3511 = module_fn_166("07", 2n, v3510);
rt_pushText(v3469, v3511);
let v3512 = rt_finish(v3481);
let v3513 = module_fn_166("0a", v3477, v3512);
rt_pushText(v3469, v3513);
let v3514 = module_fn_147(v3500);
let v3515 = rt_concat("0041000b", v3514);
let v3516 = module_fn_166("0b", 1n, v3515);
rt_pushText(v3469, v3516);
let v3517 = rt_finish(v3469);
return v3517;
}
function g_standaloneDriver() {
let v3520 = rt_runtimeFree();
if (v3520) {
let v3522 = rt_resource("gran/profile");
return rt_eq(v3522, "standalone");
}
return false;
}
function g_kit(p_t, p_path) {
let v3525 = rt_lookup(p_t, "sourceRoot");
let v3526 = v3525;
if (rt_eq(v3526, "")) {
let v3528 = rt_resource(p_path);
return v3528;
}
let v3529 = g_cat(v3526, "/", p_path);
let v3530 = rt_readText(v3529);
let v3531 = v3530;
let v3532 = rt_dictionary();
let v3533 = v3532;
let v3534 = 0n;
let v3535 = 0n;
while (true) {
let v3536 = rt_bytes(v3531);
if (!((v3535<v3536))) break;
let v3538 = rt_byteAt(v3531, v3535);
let v3539 = (v3538==13n);
if (v3539) {
let v3540 = rt_add(v3535, 1n);
let v3541 = rt_byteAt(v3531, v3540);
v3539 = (v3541==10n); }
if (v3539) {
let v3543 = rt_cut(v3531, v3534, v3535);
rt_pushText(v3533, v3543);
let v3544 = rt_add(v3535, 1n);
v3534 = v3544;
}
let v3545 = rt_add(v3535, 1n);
v3535 = v3545;
}
if ((v3534==0n)) {
return v3531;
}
let v3547 = rt_cut(v3531, v3534, v3535);
rt_pushText(v3533, v3547);
let v3548 = rt_finish(v3533);
return v3548;
}
function g_x64(p_t) {
let v3551 = rt_lookup(p_t, "machine");
let v3552 = rt_eq(v3551, "yes");
if (v3552) {
let v3553 = g_parsingTemplate(p_t);
v3552 = (!v3553); }
return v3552;
}
function g_cat(p_a, p_b, p_c) {
let v3556 = rt_concat(p_a, p_b);
let v3557 = rt_concat(v3556, p_c);
return v3557;
}
function g_key(p_a, p_b) {
let v3560 = g_cat(p_a, ":", p_b);
return v3560;
}
function g_digit(p_b) {
let v3563 = (p_b>=48n);
if (v3563) {
v3563 = (p_b<=57n); }
return v3563;
}
function g_letter(p_b) {
let v3566 = (p_b==95n);
if (!v3566) {
let v3567 = (p_b>=65n);
if (v3567) {
v3567 = (p_b<=90n); }
v3566 = v3567; }
let v3568 = v3566;
if (!v3568) {
let v3569 = (p_b>=97n);
if (v3569) {
v3569 = (p_b<=122n); }
v3568 = v3569; }
return v3568;
}
function g_withinLimit(p_s, p_limit) {
let v3572 = rt_bytes(p_s);
let v3573 = (v3572>1n);
if (v3573) {
let v3574 = rt_byteAt(p_s, 0n);
v3573 = (v3574==48n); }
if (v3573) {
return false;
}
let v3576 = rt_bytes(p_s);
let v3577 = rt_bytes(p_limit);
if ((v3576!=v3577)) {
let v3579 = rt_bytes(p_s);
let v3580 = rt_bytes(p_limit);
return (v3579<v3580);
}
let v3581 = 0n;
while (true) {
let v3582 = rt_bytes(p_s);
if (!((v3581<v3582))) break;
let v3584 = rt_byteAt(p_s, v3581);
let v3585 = rt_byteAt(p_limit, v3581);
if ((v3584!=v3585)) {
let v3587 = rt_byteAt(p_s, v3581);
let v3588 = rt_byteAt(p_limit, v3581);
return (v3587<v3588);
}
let v3589 = rt_add(v3581, 1n);
v3581 = v3589;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v3592 = rt_digits(p_line);
let v3593 = g_key(p_file, v3592);
let v3594 = rt_digits(p_col);
let v3595 = g_key(v3593, v3594);
return v3595;
}
function g_lex(p_t, p_file, p_source) {
let v3598 = 0n;
let v3599 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v3599, "")) {
let v3601 = rt_lookup(p_t, "nextToken");
let v3602 = rt_number(v3601);
v3598 = v3602;
}
let v3603 = v3598;
let v3604 = 1n;
let v3605 = 0n;
let v3606 = 0n;
let v3607 = rt_bytes(p_source);
let v3608 = v3607;
while (true) {
if (!((v3606<v3608))) break;
let v3610 = rt_byteAt(p_source, v3606);
let v3611 = v3610;
let v3612 = v3606;
let v3613 = rt_add(v3606, 1n);
v3606 = v3613;
if ((v3611==10n)) {
let v3615 = rt_add(v3604, 1n);
v3604 = v3615;
v3605 = v3606;
}
else {
let v3616 = (v3611==47n);
if (v3616) {
let v3617 = rt_byteAt(p_source, v3606);
v3616 = (v3617==47n); }
if (v3616) {
while (true) {
let v3619 = (v3606<v3608);
if (v3619) {
let v3620 = rt_byteAt(p_source, v3606);
v3619 = (v3620!=10n); }
if (!(v3619)) break;
let v3622 = rt_add(v3606, 1n);
v3606 = v3622;
}
}
else {
let v3623 = (v3611!=32n);
if (v3623) {
v3623 = (v3611!=13n); }
let v3624 = v3623;
if (v3624) {
v3624 = (v3611!=9n); }
if (v3624) {
let v3626 = rt_sub(v3612, v3605);
let v3627 = rt_add(v3626, 1n);
let v3628 = g_location(p_file, v3604, v3627);
let v3629 = v3628;
let v3630 = g_letter(v3611);
if (v3630) {
while (true) {
let v3632 = rt_byteAt(p_source, v3606);
let v3633 = g_letter(v3632);
let v3634 = v3633;
if (!v3634) {
let v3635 = rt_byteAt(p_source, v3606);
let v3636 = g_digit(v3635);
v3634 = v3636; }
if (!(v3634)) break;
let v3638 = rt_add(v3606, 1n);
v3606 = v3638;
}
}
else {
let v3639 = g_digit(v3611);
if (v3639) {
while (true) {
let v3641 = rt_byteAt(p_source, v3606);
let v3642 = g_digit(v3641);
if (!(v3642)) break;
let v3644 = rt_add(v3606, 1n);
v3606 = v3644;
}
let v3645 = rt_cut(p_source, v3612, v3606);
let v3646 = v3645;
let v3647 = rt_byteAt(p_source, v3606);
let v3648 = v3647;
let v3649 = (v3648==46n);
if (!v3649) {
v3649 = (v3648==101n); }
let v3650 = v3649;
if (!v3650) {
v3650 = (v3648==69n); }
let v3651 = v3650;
if (!v3651) {
v3651 = (v3648==102n); }
if (v3651) {
let v3653 = rt_bytes(v3646);
let v3654 = (v3653>1n);
if (v3654) {
v3654 = (v3611==48n); }
if (v3654) {
let v3656 = rt_concat(v3629, ": leading zero");
rt_fail(v3656);
}
if ((v3648==46n)) {
let v3658 = rt_add(v3606, 1n);
v3606 = v3658;
let v3659 = rt_byteAt(p_source, v3606);
let v3660 = g_digit(v3659);
if ((!v3660)) {
let v3662 = rt_concat(v3629, ": expected decimal digits");
rt_fail(v3662);
}
while (true) {
let v3663 = rt_byteAt(p_source, v3606);
let v3664 = g_digit(v3663);
if (!(v3664)) break;
let v3666 = rt_add(v3606, 1n);
v3606 = v3666;
}
}
let v3667 = rt_byteAt(p_source, v3606);
let v3668 = (v3667==101n);
if (!v3668) {
let v3669 = rt_byteAt(p_source, v3606);
v3668 = (v3669==69n); }
if (v3668) {
let v3671 = rt_add(v3606, 1n);
v3606 = v3671;
let v3672 = rt_byteAt(p_source, v3606);
let v3673 = (v3672==43n);
if (!v3673) {
let v3674 = rt_byteAt(p_source, v3606);
v3673 = (v3674==45n); }
if (v3673) {
let v3676 = rt_add(v3606, 1n);
v3606 = v3676;
}
let v3677 = rt_byteAt(p_source, v3606);
let v3678 = g_digit(v3677);
if ((!v3678)) {
let v3680 = rt_concat(v3629, ": expected exponent digits");
rt_fail(v3680);
}
while (true) {
let v3681 = rt_byteAt(p_source, v3606);
let v3682 = g_digit(v3681);
if (!(v3682)) break;
let v3684 = rt_add(v3606, 1n);
v3606 = v3684;
}
}
let v3685 = rt_cut(p_source, v3612, v3606);
let v3686 = v3685;
if ((v3648==102n)) {
let v3688 = rt_concat(v3686, ".0");
v3686 = v3688;
}
let v3689 = "F64";
let v3690 = rt_byteAt(p_source, v3606);
if ((v3690==102n)) {
let v3692 = rt_add(v3606, 3n);
if ((v3692>v3608)) {
let v3694 = rt_concat(v3629, ": invalid float width");
rt_fail(v3694);
}
let v3695 = rt_add(v3606, 3n);
let v3696 = rt_cut(p_source, v3606, v3695);
let v3697 = v3696;
if (rt_eq(v3697, "f32")) {
v3689 = "F32";
}
else {
if (!rt_eq(v3697, "f64")) {
let v3700 = rt_concat(v3629, ": invalid float width");
rt_fail(v3700);
}
}
let v3701 = rt_add(v3606, 3n);
v3606 = v3701;
}
let v3702 = rt_finiteLiteral(v3686, rt_eq(v3689, "F32"));
if ((!v3702)) {
let v3704 = rt_concat(v3689, " literal");
let v3705 = g_cat(v3629, ": overflowing ", v3704);
rt_fail(v3705);
}
let v3706 = rt_cut(p_source, v3612, v3606);
let v3707 = v3706;
let v3708 = g_key("floatKind", v3707);
rt_put(p_t, v3708, v3689);
let v3709 = g_key("floatValue", v3707);
rt_put(p_t, v3709, v3686);
}
else {
if ((v3648==117n)) {
let v3711 = rt_add(v3606, 1n);
v3606 = v3711;
let v3712 = rt_byteAt(p_source, v3606);
if ((v3712==56n)) {
let v3714 = rt_add(v3606, 1n);
v3606 = v3714;
let v3715 = g_withinLimit(v3646, "255");
if ((!v3715)) {
let v3717 = rt_concat(v3629, ": invalid Byte literal");
rt_fail(v3717);
}
}
else {
let v3718 = g_withinLimit(v3646, "18446744073709551615");
if ((!v3718)) {
let v3720 = rt_concat(v3629, ": invalid UInt literal");
rt_fail(v3720);
}
}
}
else {
let v3721 = rt_integerLiteral(v3646);
if ((!v3721)) {
let v3723 = rt_concat(v3629, ": invalid or out-of-range Int literal");
rt_fail(v3723);
}
}
}
}
else {
if ((v3611==34n)) {
while (true) {
let v3725 = (v3606<v3608);
if (v3725) {
let v3726 = rt_byteAt(p_source, v3606);
v3725 = (v3726!=34n); }
if (!(v3725)) break;
let v3728 = rt_byteAt(p_source, v3606);
let v3729 = v3728;
if ((v3729<32n)) {
let v3731 = rt_concat(v3629, ": control character or newline in string");
rt_fail(v3731);
}
if ((v3729==92n)) {
let v3733 = rt_add(v3606, 1n);
v3606 = v3733;
let v3734 = rt_byteAt(p_source, v3606);
let v3735 = v3734;
let v3736 = (v3735!=92n);
if (v3736) {
v3736 = (v3735!=34n); }
let v3737 = v3736;
if (v3737) {
v3737 = (v3735!=110n); }
let v3738 = v3737;
if (v3738) {
v3738 = (v3735!=114n); }
let v3739 = v3738;
if (v3739) {
v3739 = (v3735!=116n); }
if (v3739) {
let v3741 = rt_concat(v3629, ": unsupported escape");
rt_fail(v3741);
}
}
let v3742 = rt_add(v3606, 1n);
v3606 = v3742;
}
if ((v3606==v3608)) {
let v3744 = rt_concat(v3629, ": unterminated string");
rt_fail(v3744);
}
let v3745 = rt_add(v3606, 1n);
v3606 = v3745;
}
else {
let v3747 = (v3611>127n);
if (!v3747) {
v3747 = (v3611==0n); }
if (v3747) {
let v3749 = rt_concat(v3629, ": invalid character outside string");
rt_fail(v3749);
}
let v3750 = (v3606<v3608);
if (v3750) {
let v3751 = rt_byteAt(p_source, v3606);
v3750 = (v3751<128n); }
if (v3750) {
let v3753 = rt_add(v3606, 1n);
let v3754 = rt_cut(p_source, v3612, v3753);
let v3755 = v3754;
let v3756 = rt_eq(v3755, "==");
if (!v3756) {
v3756 = rt_eq(v3755, "!="); }
let v3757 = v3756;
if (!v3757) {
v3757 = rt_eq(v3755, "<="); }
let v3758 = v3757;
if (!v3758) {
v3758 = rt_eq(v3755, ">="); }
let v3759 = v3758;
if (!v3759) {
v3759 = rt_eq(v3755, "->"); }
let v3760 = v3759;
if (!v3760) {
v3760 = rt_eq(v3755, "=>"); }
let v3761 = v3760;
if (!v3761) {
v3761 = rt_eq(v3755, "::"); }
let v3762 = v3761;
if (!v3762) {
v3762 = rt_eq(v3755, "+="); }
let v3763 = v3762;
if (!v3763) {
v3763 = rt_eq(v3755, "-="); }
let v3764 = v3763;
if (!v3764) {
v3764 = rt_eq(v3755, "*="); }
let v3765 = v3764;
if (!v3765) {
v3765 = rt_eq(v3755, "&&"); }
let v3766 = v3765;
if (!v3766) {
v3766 = rt_eq(v3755, "||"); }
if (v3766) {
let v3768 = rt_add(v3606, 1n);
v3606 = v3768;
}
}
}
}
}
let v3769 = rt_cut(p_source, v3612, v3606);
let v3770 = v3769;
let v3771 = rt_eq(v3770, "::");
if (v3771) {
v3771 = (v3598>v3603); }
if (v3771) {
let v3773 = rt_sub(v3598, 1n);
let v3774 = rt_digits(v3773);
let v3775 = rt_lookup(p_t, v3774);
let v3776 = g_key("uses", v3775);
rt_put(p_t, v3776, "yes");
}
let v3777 = rt_lookup(p_t, "debugFile");
if (rt_eq(v3777, p_file)) {
let v3779 = rt_digits(v3598);
let v3780 = g_key("line", v3779);
let v3781 = rt_digits(v3604);
rt_put(p_t, v3780, v3781);
}
let v3782 = rt_digits(v3598);
rt_put(p_t, v3782, v3770);
let v3783 = rt_digits(v3598);
let v3784 = rt_concat("@", v3783);
rt_put(p_t, v3784, v3629);
let v3785 = rt_add(v3598, 1n);
v3598 = v3785;
}
}
}
}
let v3786 = rt_digits(v3598);
let v3787 = rt_concat("@", v3786);
let v3788 = rt_sub(v3606, v3605);
let v3789 = rt_add(v3788, 1n);
let v3790 = g_location(p_file, v3604, v3789);
rt_put(p_t, v3787, v3790);
let v3791 = rt_digits(v3603);
rt_put(p_t, "pos", v3791);
let v3792 = rt_add(v3598, 1n);
let v3793 = rt_digits(v3792);
rt_put(p_t, "nextToken", v3793);
}
function g_peek(p_t) {
let v3796 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3796, "")) {
return "=";
}
let v3798 = rt_lookup(p_t, "pos");
let v3799 = rt_lookup(p_t, v3798);
return v3799;
}
function g_errorAt(p_t, p_token, p_message) {
let v3802 = rt_concat("@", p_token);
let v3803 = rt_lookup(p_t, v3802);
let v3804 = v3803;
let v3805 = rt_lookup(p_t, p_token);
let v3806 = v3805;
if (rt_eq(v3806, "")) {
v3806 = "end of file";
}
let v3808 = g_cat(v3804, ": ", p_message);
let v3809 = g_cat(v3808, ", found ", v3806);
rt_fail(v3809);
}
function g_error(p_t, p_message) {
let v3812 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3812, "")) {
let v3814 = rt_lookup(p_t, "pendingEquals");
let v3815 = g_cat(v3814, ": ", p_message);
rt_fail(v3815);
}
let v3816 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v3816, p_message);
}
function g_take(p_t) {
let v3819 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v3819, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v3821 = g_peek(p_t);
let v3822 = v3821;
if (rt_eq(v3822, "")) {
g_error(p_t, "unexpected end of file");
}
let v3824 = rt_lookup(p_t, "pos");
let v3825 = rt_number(v3824);
let v3826 = rt_add(v3825, 1n);
let v3827 = rt_digits(v3826);
rt_put(p_t, "pos", v3827);
return v3822;
}
function g_accept(p_t, p_word) {
let v3830 = g_peek(p_t);
if (rt_eq(v3830, p_word)) {
let v3832 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v3835 = g_accept(p_t, p_word);
if ((!v3835)) {
let v3837 = rt_concat("expected ", p_word);
g_error(p_t, v3837);
}
}
function g_identifier(p_t) {
let v3840 = g_peek(p_t);
let v3841 = v3840;
let v3842 = rt_byteAt(v3841, 0n);
let v3843 = g_letter(v3842);
let v3844 = (!v3843);
if (!v3844) {
v3844 = rt_eq(v3841, "true"); }
let v3845 = v3844;
if (!v3845) {
v3845 = rt_eq(v3841, "false"); }
let v3846 = v3845;
if (!v3846) {
v3846 = rt_eq(v3841, "if"); }
let v3847 = v3846;
if (!v3847) {
v3847 = rt_eq(v3841, "while"); }
let v3848 = v3847;
if (!v3848) {
v3848 = rt_eq(v3841, "else"); }
let v3849 = v3848;
if (!v3849) {
v3849 = rt_eq(v3841, "let"); }
let v3850 = v3849;
if (!v3850) {
v3850 = rt_eq(v3841, "var"); }
let v3851 = v3850;
if (!v3851) {
v3851 = rt_eq(v3841, "return"); }
let v3852 = v3851;
if (!v3852) {
v3852 = rt_eq(v3841, "struct"); }
let v3853 = v3852;
if (!v3853) {
v3853 = rt_eq(v3841, "fn"); }
let v3854 = v3853;
if (!v3854) {
v3854 = rt_eq(v3841, "match"); }
if (v3854) {
g_error(p_t, "expected identifier");
}
let v3856 = g_take(p_t);
return v3856;
}
function g_scalarInt(p_k) {
let v3859 = rt_eq(p_k, "Int");
if (!v3859) {
v3859 = rt_eq(p_k, "UInt"); }
let v3860 = v3859;
if (!v3860) {
v3860 = rt_eq(p_k, "Byte"); }
return v3860;
}
function g_floating(p_k) {
let v3863 = rt_eq(p_k, "F32");
if (!v3863) {
v3863 = rt_eq(p_k, "F64"); }
return v3863;
}
function g_closeType(p_t) {
let v3866 = g_peek(p_t);
if (rt_eq(v3866, ">=")) {
let v3868 = rt_lookup(p_t, "pos");
let v3869 = rt_concat("@", v3868);
let v3870 = rt_lookup(p_t, v3869);
let v3871 = v3870;
let v3872 = g_take(p_t);
rt_put(p_t, "pendingEquals", v3871);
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
let v3878 = rt_concat("Vec_", p_item);
let v3879 = v3878;
let v3880 = g_key("element", v3879);
rt_put(p_t, v3880, p_item);
return v3879;
}
function g_optionKind(p_t, p_item) {
let v3883 = rt_concat("Opt_", p_item);
let v3884 = v3883;
let v3885 = g_key("optional", v3884);
let v3886 = rt_lookup(p_t, v3885);
if (rt_eq(v3886, "")) {
let v3888 = g_key("optional", v3884);
rt_put(p_t, v3888, p_item);
let v3889 = g_native(p_t);
let v3890 = v3889;
if (v3890) {
v3890 = !rt_eq(p_item, "Generic"); }
if (v3890) {
let v3892 = g_typename(p_item);
let v3893 = g_cat("typedef struct { Bool ok; ", v3892, " val; } ");
let v3894 = v3893;
let v3895 = g_typename(v3884);
let v3896 = g_cat(v3894, v3895, ";");
g_declareType(p_t, v3896);
let v3897 = g_traceField(p_item, "val");
let v3898 = g_cat("if (v->ok) { ", v3897, "}");
g_tracer(p_t, v3884, v3898);
}
}
return v3884;
}
function g_kindOf(p_t) {
let v3901 = g_identifier(p_t);
let v3902 = v3901;
let v3903 = rt_lookup(p_t, "typeVar");
if (rt_eq(v3902, v3903)) {
let v3905 = rt_lookup(p_t, "concrete");
return v3905;
}
let v3906 = rt_hasKey(p_t, "wasm");
if (v3906) {
module_fn_159(p_t, v3902);
}
let v3908 = rt_eq(v3902, "String");
if (!v3908) {
v3908 = rt_eq(v3902, "Text"); }
if (v3908) {
return "Str";
}
if (rt_eq(v3902, "Float")) {
return "F64";
}
let v3911 = g_floating(v3902);
if (v3911) {
return v3902;
}
if (rt_eq(v3902, "Task")) {
g_requireToken(p_t, "<");
let v3914 = "Unit";
let v3915 = g_accept(p_t, "Unit");
if ((!v3915)) {
let v3917 = g_kindOf(p_t);
v3914 = v3917;
}
g_closeType(p_t);
let v3918 = g_taskKind(p_t, v3914);
return v3918;
}
if (rt_eq(v3902, "Result")) {
g_requireToken(p_t, "<");
let v3920 = g_kindOf(p_t);
let v3921 = v3920;
let v3922 = rt_eq(v3921, "Generic");
if (!v3922) {
let v3923 = g_key("payload", v3921);
let v3924 = rt_lookup(p_t, v3923);
v3922 = !rt_eq(v3924, ""); }
if (v3922) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v3926 = g_kindOf(p_t);
g_same(p_t, "Str", v3926);
g_closeType(p_t);
let v3927 = rt_concat("Res_", v3921);
let v3928 = v3927;
let v3929 = g_key("payload", v3928);
let v3930 = rt_lookup(p_t, v3929);
if (rt_eq(v3930, "")) {
let v3932 = g_key("payload", v3928);
rt_put(p_t, v3932, v3921);
let v3933 = g_native(p_t);
if (v3933) {
let v3935 = g_typename(v3921);
let v3936 = g_cat("typedef struct { Bool ok; ", v3935, " val; Str err; } ");
let v3937 = v3936;
let v3938 = g_typename(v3928);
let v3939 = rt_concat(v3938, ";");
let v3940 = rt_concat(v3937, v3939);
g_declareType(p_t, v3940);
let v3941 = g_traceField(v3921, "val");
let v3942 = v3941;
let v3943 = g_cat("if (v->ok) { ", v3942, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v3928, v3943);
}
}
return v3928;
}
let v3944 = rt_eq(v3902, "List");
if (!v3944) {
v3944 = rt_eq(v3902, "Option"); }
if (v3944) {
g_requireToken(p_t, "<");
let v3946 = g_kindOf(p_t);
let v3947 = v3946;
g_closeType(p_t);
if (rt_eq(v3902, "Option")) {
let v3949 = g_optionKind(p_t, v3947);
return v3949;
}
let v3950 = g_listKind(p_t, v3947);
return v3950;
}
let v3951 = g_key("enum", v3902);
let v3952 = rt_lookup(p_t, v3951);
let v3953 = !rt_eq(v3952, "");
if (!v3953) {
v3953 = rt_eq(v3902, "IntFn"); }
if (v3953) {
return v3902;
}
let v3955 = g_scalarInt(v3902);
let v3956 = (!v3955);
if (v3956) {
v3956 = !rt_eq(v3902, "Bool"); }
let v3957 = v3956;
if (v3957) {
v3957 = !rt_eq(v3902, "Str"); }
let v3958 = v3957;
if (v3958) {
v3958 = !rt_eq(v3902, "Table"); }
let v3959 = v3958;
if (v3959) {
let v3960 = g_key("struct", v3902);
let v3961 = rt_lookup(p_t, v3960);
v3959 = rt_eq(v3961, ""); }
if (v3959) {
let v3963 = rt_concat("unknown type ", v3902);
g_error(p_t, v3963);
}
return v3902;
}
function g_parsingTemplate(p_t) {
let v3966 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v3966, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v3969 = g_parsingTemplate(p_t);
let v3970 = v3969;
if (v3970) {
let v3971 = rt_eq(p_expected, "Generic");
if (!v3971) {
v3971 = rt_eq(p_actual, "Generic"); }
v3970 = v3971; }
if (v3970) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v3974 = rt_concat("expected ", p_expected);
let v3975 = g_cat(v3974, ", got ", p_actual);
g_error(p_t, v3975);
}
}
function g_native(p_t) {
let v3978 = rt_lookup(p_t, "native");
return rt_eq(v3978, "yes");
}
function g_taskKind(p_t, p_k) {
let v3981 = rt_lookup(p_t, "web");
if (rt_eq(v3981, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v3983 = rt_concat("Task_", p_k);
let v3984 = v3983;
let v3985 = g_key("joined", v3984);
rt_put(p_t, v3985, p_k);
return v3984;
}
function g_isTask(p_k) {
let v3988 = rt_bytes(p_k);
let v3989 = (v3988>=5n);
if (v3989) {
let v3990 = rt_cut(p_k, 0n, 5n);
v3989 = rt_eq(v3990, "Task_"); }
return v3989;
}
function g_inFrame(p_t) {
let v3993 = g_native(p_t);
let v3994 = v3993;
if (v3994) {
let v3995 = rt_lookup(p_t, "suspends");
v3994 = rt_eq(v3995, "yes"); }
return v3994;
}
function g_typename(p_k) {
let v3998 = g_isTask(p_k);
if (v3998) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v4001 = rt_bytes(p_k);
let v4002 = (v4001>=4n);
if (v4002) {
let v4003 = rt_cut(p_k, 0n, 4n);
v4002 = rt_eq(v4003, "Vec_"); }
if (v4002) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v4006 = g_scalarInt(p_k);
let v4007 = v4006;
if (!v4007) {
let v4008 = g_floating(p_k);
v4007 = v4008; }
let v4009 = v4007;
if (!v4009) {
v4009 = rt_eq(p_k, "Ints"); }
let v4010 = v4009;
if (!v4010) {
v4010 = rt_eq(p_k, "Bool"); }
let v4011 = v4010;
if (!v4011) {
v4011 = rt_eq(p_k, "Str"); }
let v4012 = v4011;
if (!v4012) {
v4012 = rt_eq(p_k, "Table"); }
if (v4012) {
return p_k;
}
let v4014 = rt_concat("R_", p_k);
return v4014;
}
function g_localSlot(p_t, p_k, p_id) {
let v4017 = g_inFrame(p_t);
if ((!v4017)) {
return p_id;
}
let v4019 = g_typename(p_k);
let v4020 = rt_concat(p_id, "; ");
let v4021 = g_cat(v4019, " ", v4020);
let v4022 = v4021;
let v4023 = rt_lookup(p_t, "slots");
let v4024 = rt_concat(v4023, v4022);
rt_put(p_t, "slots", v4024);
let v4025 = rt_lookup(p_t, "traces");
let v4026 = g_traceField(p_k, p_id);
let v4027 = rt_concat(v4025, v4026);
rt_put(p_t, "traces", v4027);
let v4028 = rt_concat("f->", p_id);
return v4028;
}
function g_declaration(p_t, p_k, p_id) {
let v4031 = g_inFrame(p_t);
if (v4031) {
return p_id;
}
let v4033 = g_native(p_t);
if (v4033) {
let v4035 = g_typename(p_k);
let v4036 = g_cat(v4035, " ", p_id);
return v4036;
}
let v4037 = rt_concat("let ", p_id);
return v4037;
}
function g_emit(p_t, p_line) {
let v4040 = g_x64(p_t);
let v4041 = (!v4040);
if (v4041) {
let v4042 = g_parsingTemplate(p_t);
v4041 = (!v4042); }
if (v4041) {
let v4044 = rt_concat(p_line, "\n");
rt_pushText(p_t, v4044);
}
}
function g_managed(p_k) {
let v4047 = !rt_eq(p_k, "Unit");
if (v4047) {
let v4048 = g_scalarInt(p_k);
v4047 = (!v4048); }
let v4049 = v4047;
if (v4049) {
let v4050 = g_floating(p_k);
v4049 = (!v4050); }
let v4051 = v4049;
if (v4051) {
v4051 = !rt_eq(p_k, "Bool"); }
return v4051;
}
function g_traceField(p_k, p_field) {
let v4054 = g_managed(p_k);
if ((!v4054)) {
return "";
}
let v4056 = g_typename(p_k);
let v4057 = g_cat("rt_trace_", v4056, "(&v->");
let v4058 = g_cat(v4057, p_field, "); ");
return v4058;
}
function g_tracer(p_t, p_k, p_fields) {
let v4061 = g_typename(p_k);
let v4062 = v4061;
let v4063 = g_cat("static void rt_trace_", v4062, "(void *p) { ");
let v4064 = v4063;
let v4065 = g_cat(v4064, v4062, " *v = p; (void)v; ");
let v4066 = g_cat(v4065, p_fields, "}");
g_declareType(p_t, v4066);
}
function g_root(p_t, p_k, p_id) {
let v4069 = g_native(p_t);
let v4070 = v4069;
if (v4070) {
let v4071 = g_inFrame(p_t);
v4070 = (!v4071); }
let v4072 = v4070;
if (v4072) {
let v4073 = g_managed(p_k);
v4072 = v4073; }
if (v4072) {
let v4075 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v4076 = g_typename(p_k);
let v4077 = g_cat(v4075, v4076, ");");
g_emit(p_t, v4077);
}
}
function g_saveRoots(p_t) {
let v4080 = g_native(p_t);
if ((!v4080)) {
return "";
}
let v4082 = g_inFrame(p_t);
if (v4082) {
g_emit(p_t, "rt_collect();");
return "";
}
let v4084 = g_fresh(p_t);
let v4085 = v4084;
let v4086 = g_cat("size_t ", v4085, " = rt_checkpoint();");
g_emit(p_t, v4086);
return v4085;
}
function g_restoreRoots(p_t, p_id) {
let v4089 = g_native(p_t);
let v4090 = v4089;
if (v4090) {
let v4091 = g_inFrame(p_t);
v4090 = (!v4091); }
if (v4090) {
let v4093 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v4093);
}
}
function g_declareType(p_t, p_definition) {
let v4096 = rt_lookup(p_t, "types");
let v4097 = g_cat(v4096, p_definition, "\n");
rt_put(p_t, "types", v4097);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v4100 = g_key("fn", p_name);
let v4101 = rt_lookup(p_t, v4100);
if (!rt_eq(v4101, "")) {
let v4103 = rt_concat("duplicate function ", p_name);
g_error(p_t, v4103);
}
let v4104 = g_key("fn", p_name);
rt_put(p_t, v4104, p_result);
let v4105 = g_key("params", p_name);
rt_put(p_t, v4105, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v4108 = g_key("builtin", p_name);
rt_put(p_t, v4108, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v4111 = g_key("uses", p_name);
let v4112 = rt_lookup(p_t, v4111);
let v4113 = rt_eq(v4112, "");
if (!v4113) {
let v4114 = g_key("module", p_name);
let v4115 = rt_lookup(p_t, v4114);
v4113 = !rt_eq(v4115, ""); }
let v4116 = v4113;
if (!v4116) {
let v4117 = g_key("struct", p_name);
let v4118 = rt_lookup(p_t, v4117);
v4116 = !rt_eq(v4118, ""); }
if (v4116) {
return p_n;
}
let v4120 = rt_hasKey(p_t, "wasm");
if (v4120) {
let v4122 = rt_concat("wasm does not bundle module ", p_name);
g_error(p_t, v4122);
}
let v4123 = p_host;
if (v4123) {
let v4124 = rt_lookup(p_t, "web");
v4123 = rt_eq(v4124, "yes"); }
if (v4123) {
let v4126 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v4126);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
if (rt_eq(p_name, "lists")) {
rt_put(p_t, "standardLists", "yes");
}
let v4129 = g_cat("selfhost/std/", p_name, ".gran");
let v4130 = v4129;
let v4131 = g_kit(p_t, v4130);
g_lex(p_t, v4130, v4131);
let v4132 = g_key("module", p_name);
rt_put(p_t, v4132, "yes");
let v4133 = rt_concat(p_name, "::");
let v4134 = g_scan(p_t, v4130, v4133, p_n, false);
return v4134;
}
function g_standardLibrary(p_t, p_start) {
let v4137 = g_standard(p_t, "redis", p_start, true);
let v4138 = v4137;
let v4139 = g_standard(p_t, "async_redis", v4138, true);
v4138 = v4139;
let v4140 = g_standard(p_t, "channel", v4138, true);
v4138 = v4140;
let v4141 = g_standard(p_t, "parallel", v4138, true);
v4138 = v4141;
let v4142 = g_standard(p_t, "desktop", v4138, true);
v4138 = v4142;
let v4143 = g_standard(p_t, "async_io", v4138, true);
v4138 = v4143;
let v4144 = g_standard(p_t, "ws", v4138, true);
v4138 = v4144;
let v4145 = g_standard(p_t, "http_stream", v4138, true);
v4138 = v4145;
let v4146 = rt_hasKey(p_t, "freestanding");
if (v4146) {
let v4148 = g_standard(p_t, "https", v4138, true);
v4138 = v4148;
}
let v4149 = g_standard(p_t, "server", v4138, true);
v4138 = v4149;
let v4150 = g_standard(p_t, "network", v4138, true);
v4138 = v4150;
let v4151 = g_standard(p_t, "sql", v4138, true);
v4138 = v4151;
let v4152 = g_standard(p_t, "kv", v4138, true);
v4138 = v4152;
let v4153 = g_standard(p_t, "sqlite", v4138, true);
v4138 = v4153;
let v4154 = g_standard(p_t, "streams", v4138, true);
v4138 = v4154;
let v4155 = g_standard(p_t, "json", v4138, false);
v4138 = v4155;
let v4156 = g_standard(p_t, "csv", v4138, false);
v4138 = v4156;
let v4157 = g_standard(p_t, "http", v4138, true);
v4138 = v4157;
let v4158 = g_standard(p_t, "files", v4138, true);
v4138 = v4158;
let v4159 = g_standard(p_t, "console", v4138, true);
v4138 = v4159;
let v4160 = g_standard(p_t, "lists", v4138, false);
v4138 = v4160;
let v4161 = g_standard(p_t, "numbers", v4138, false);
v4138 = v4161;
let v4162 = g_standard(p_t, "algorithms", v4138, false);
v4138 = v4162;
let v4163 = g_standard(p_t, "structures", v4138, false);
v4138 = v4163;
let v4164 = g_standard(p_t, "graphs", v4138, false);
v4138 = v4164;
let v4165 = g_standard(p_t, "strings", v4138, false);
return v4165;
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
let v4168 = rt_lookup(p_t, "web");
if (rt_eq(v4168, "yes")) {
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
let v4171 = rt_hasKey(p_t, "freestanding");
if (v4171) {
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
let v4175 = g_key("struct", p_name);
let v4176 = rt_lookup(p_t, v4175);
let v4177 = !rt_eq(v4176, "");
if (!v4177) {
let v4178 = g_key("enum", p_name);
let v4179 = rt_lookup(p_t, v4178);
v4177 = !rt_eq(v4179, ""); }
let v4180 = v4177;
if (!v4180) {
let v4181 = g_key("module", p_name);
let v4182 = rt_lookup(p_t, v4181);
v4180 = !rt_eq(v4182, ""); }
if (v4180) {
g_error(p_t, "duplicate type name");
}
let v4184 = rt_eq(p_name, "Option");
if (!v4184) {
v4184 = rt_eq(p_name, "IntFn"); }
let v4185 = v4184;
if (!v4185) {
v4185 = rt_eq(p_name, "Some"); }
let v4186 = v4185;
if (!v4186) {
v4186 = rt_eq(p_name, "None"); }
let v4187 = v4186;
if (!v4187) {
let v4188 = rt_bytes(p_name);
let v4189 = (v4188>=4n);
if (v4189) {
let v4190 = rt_cut(p_name, 0n, 4n);
let v4191 = rt_eq(v4190, "Vec_");
if (!v4191) {
let v4192 = rt_cut(p_name, 0n, 4n);
v4191 = rt_eq(v4192, "Opt_"); }
v4189 = v4191; }
v4187 = v4189; }
if (v4187) {
g_error(p_t, "reserved type name");
}
let v4194 = rt_eq(p_name, "Task");
if (!v4194) {
let v4195 = g_isTask(p_name);
v4194 = v4195; }
let v4196 = v4194;
if (!v4196) {
v4196 = rt_eq(p_name, "Generic"); }
let v4197 = v4196;
if (!v4197) {
v4197 = rt_eq(p_name, "Result"); }
let v4198 = v4197;
if (!v4198) {
v4198 = rt_eq(p_name, "Ok"); }
let v4199 = v4198;
if (!v4199) {
v4199 = rt_eq(p_name, "Err"); }
let v4200 = v4199;
if (!v4200) {
let v4201 = rt_bytes(p_name);
let v4202 = (v4201>=4n);
if (v4202) {
let v4203 = rt_cut(p_name, 0n, 4n);
v4202 = rt_eq(v4203, "Res_"); }
v4200 = v4202; }
let v4204 = v4200;
if (!v4204) {
let v4205 = g_floating(p_name);
v4204 = v4205; }
let v4206 = v4204;
if (!v4206) {
v4206 = rt_eq(p_name, "Float"); }
let v4207 = v4206;
if (!v4207) {
let v4208 = g_scalarInt(p_name);
v4207 = v4208; }
let v4209 = v4207;
if (!v4209) {
v4209 = rt_eq(p_name, "Ints"); }
let v4210 = v4209;
if (!v4210) {
v4210 = rt_eq(p_name, "List"); }
let v4211 = v4210;
if (!v4211) {
v4211 = rt_eq(p_name, "Str"); }
let v4212 = v4211;
if (!v4212) {
v4212 = rt_eq(p_name, "Bool"); }
let v4213 = v4212;
if (!v4213) {
v4213 = rt_eq(p_name, "Table"); }
let v4214 = v4213;
if (!v4214) {
v4214 = rt_eq(p_name, "Text"); }
let v4215 = v4214;
if (!v4215) {
v4215 = rt_eq(p_name, "String"); }
let v4216 = v4215;
if (!v4216) {
v4216 = rt_eq(p_name, "Unit"); }
if (v4216) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v4220 = g_identifier(p_t);
let v4221 = v4220;
g_typeNameAvailable(p_t, v4221);
g_requireToken(p_t, "{");
let v4222 = 0n;
let v4223 = true;
while (true) {
let v4224 = v4223;
if (v4224) {
let v4225 = g_peek(p_t);
v4224 = !rt_eq(v4225, "}"); }
if (!(v4224)) break;
let v4227 = g_identifier(p_t);
let v4228 = g_cat(v4221, "::", v4227);
let v4229 = g_key("case", v4228);
let v4230 = v4229;
let v4231 = rt_hasKey(p_t, v4230);
if (v4231) {
g_error(p_t, "duplicate enum variant");
}
let v4233 = rt_digits(v4222);
rt_put(p_t, v4230, v4233);
let v4234 = rt_add(v4222, 1n);
v4222 = v4234;
let v4235 = g_accept(p_t, ",");
v4223 = v4235;
}
g_requireToken(p_t, "}");
if ((v4222==0n)) {
g_error(p_t, "empty enum");
}
let v4237 = g_key("enum", v4221);
let v4238 = rt_digits(v4222);
rt_put(p_t, v4237, v4238);
let v4239 = g_native(p_t);
if (v4239) {
let v4241 = g_typename(v4221);
let v4242 = g_cat("typedef Int ", v4241, ";");
g_declareType(p_t, v4242);
g_tracer(p_t, v4221, "");
}
}
function g_record(p_t) {
let v4245 = g_identifier(p_t);
let v4246 = v4245;
g_typeNameAvailable(p_t, v4246);
g_requireToken(p_t, "{");
let v4247 = "";
let v4248 = "";
let v4249 = "";
let v4250 = "";
let v4251 = "";
let v4252 = true;
let v4253 = 8n;
let v4254 = true;
while (true) {
let v4255 = v4254;
if (v4255) {
let v4256 = g_peek(p_t);
v4255 = !rt_eq(v4256, "}"); }
if (!(v4255)) break;
let v4258 = g_identifier(p_t);
let v4259 = v4258;
g_requireToken(p_t, ":");
let v4260 = g_kindOf(p_t);
let v4261 = v4260;
let v4262 = g_key("field", v4246);
let v4263 = g_key(v4262, v4259);
let v4264 = v4263;
let v4265 = rt_lookup(p_t, v4264);
if (!rt_eq(v4265, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v4264, v4261);
let v4267 = g_x64(p_t);
if (v4267) {
let v4269 = rt_concat("disp:", v4264);
let v4270 = rt_digits(v4253);
rt_put(p_t, v4269, v4270);
let v4271 = rt_add(v4253, 8n);
v4253 = v4271;
}
let v4272 = rt_lookup(p_t, "web");
if (rt_eq(v4272, "yes")) {
let v4274 = !rt_eq(v4261, "Bool");
if (v4274) {
v4274 = !rt_eq(v4261, "Int"); }
let v4275 = v4274;
if (v4275) {
v4275 = !rt_eq(v4261, "Str"); }
if (v4275) {
v4252 = false;
}
if (!rt_eq(v4251, "")) {
let v4278 = rt_concat(v4251, ",");
v4251 = v4278;
}
let v4279 = g_cat("[\"", v4259, "\",");
let v4280 = g_cat("\"", v4261, "\"]");
let v4281 = g_cat(v4251, v4279, v4280);
v4251 = v4281;
}
let v4282 = g_cat(v4247, v4261, ":");
v4247 = v4282;
let v4283 = rt_concat("m_", v4259);
let v4284 = g_declaration(p_t, v4261, v4283);
let v4285 = g_cat(v4248, v4284, "; ");
v4248 = v4285;
let v4286 = g_native(p_t);
if (v4286) {
let v4288 = rt_concat("m_", v4259);
let v4289 = g_traceField(v4261, v4288);
let v4290 = rt_concat(v4249, v4289);
v4249 = v4290;
}
if (!rt_eq(v4250, "")) {
let v4292 = rt_concat(v4250, ",");
v4250 = v4292;
}
let v4293 = g_cat(v4250, "m_", v4259);
v4250 = v4293;
let v4294 = g_accept(p_t, ",");
v4254 = v4294;
}
g_requireToken(p_t, "}");
if (rt_eq(v4247, "")) {
g_error(p_t, "record requires fields");
}
let v4296 = v4252;
if (v4296) {
v4296 = !rt_eq(v4251, ""); }
if (v4296) {
let v4298 = g_key("wire", v4246);
let v4299 = g_cat("[", v4251, "]");
rt_put(p_t, v4298, v4299);
}
g_registerFn(p_t, v4246, v4246, v4247);
let v4300 = g_key("struct", v4246);
rt_put(p_t, v4300, "yes");
let v4301 = g_native(p_t);
if (v4301) {
let v4303 = g_cat("typedef struct { ", v4248, "} R_");
let v4304 = g_cat(v4303, v4246, ";");
g_declareType(p_t, v4304);
g_tracer(p_t, v4246, v4249);
}
else {
let v4306 = g_cat("function g_", v4246, "(");
let v4307 = g_cat("){return {", v4250, "};}");
let v4308 = g_cat(v4306, v4250, v4307);
g_emit(p_t, v4308);
}
}
function g_signature(p_t, p_name) {
let v4311 = g_key("fn", p_name);
let v4312 = rt_lookup(p_t, v4311);
if (!rt_eq(v4312, "")) {
let v4314 = rt_concat("duplicate function ", p_name);
g_error(p_t, v4314);
}
g_requireToken(p_t, "(");
let v4315 = "";
let v4316 = "";
let v4317 = 0n;
let v4318 = g_accept(p_t, ")");
if ((!v4318)) {
let v4320 = true;
while (true) {
if (!(v4320)) break;
let v4322 = g_identifier(p_t);
let v4323 = v4322;
let v4324 = g_key("parameter", p_name);
let v4325 = g_key(v4324, v4323);
let v4326 = v4325;
let v4327 = rt_lookup(p_t, v4326);
if (!rt_eq(v4327, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v4329 = g_kindOf(p_t);
let v4330 = v4329;
rt_put(p_t, v4326, v4330);
let v4331 = g_key("param", p_name);
let v4332 = rt_digits(v4317);
let v4333 = g_key(v4331, v4332);
rt_put(p_t, v4333, v4323);
let v4334 = rt_add(v4317, 1n);
v4317 = v4334;
let v4335 = g_cat(v4315, v4330, ":");
v4315 = v4335;
if (!rt_eq(v4316, "")) {
let v4337 = rt_concat(v4316, ", ");
v4316 = v4337;
}
let v4338 = g_native(p_t);
if (v4338) {
let v4340 = g_typename(v4330);
let v4341 = g_cat(v4316, v4340, " ");
v4316 = v4341;
}
let v4342 = g_cat(v4316, "p_", v4323);
v4316 = v4342;
let v4343 = g_accept(p_t, ",");
v4320 = v4343;
}
g_requireToken(p_t, ")");
}
let v4344 = "Unit";
let v4345 = g_accept(p_t, "->");
if (v4345) {
let v4347 = g_kindOf(p_t);
v4344 = v4347;
}
g_registerFn(p_t, p_name, v4344, v4315);
let v4348 = g_key("arity", p_name);
let v4349 = rt_digits(v4317);
rt_put(p_t, v4348, v4349);
let v4350 = "function";
let v4351 = g_native(p_t);
if (v4351) {
let v4353 = g_typename(v4344);
v4350 = v4353;
let v4354 = g_key("async", p_name);
let v4355 = rt_lookup(p_t, v4354);
if (!rt_eq(v4355, "")) {
v4350 = "Future";
}
if (rt_eq(v4316, "")) {
v4316 = "void";
}
}
let v4358 = g_key("symbol", p_name);
let v4359 = rt_lookup(p_t, v4358);
let v4360 = g_cat(v4350, " ", v4359);
let v4361 = rt_concat(v4316, ")");
let v4362 = g_cat(v4360, "(", v4361);
return v4362;
}
function g_sibling(p_file, p_name) {
let v4365 = rt_bytes(p_file);
let v4366 = v4365;
while (true) {
let v4367 = (v4366>0n);
if (v4367) {
let v4368 = rt_sub(v4366, 1n);
let v4369 = rt_byteAt(p_file, v4368);
v4367 = (v4369!=47n); }
let v4370 = v4367;
if (v4370) {
let v4371 = rt_sub(v4366, 1n);
let v4372 = rt_byteAt(p_file, v4371);
v4370 = (v4372!=92n); }
if (!(v4370)) break;
let v4374 = rt_sub(v4366, 1n);
v4366 = v4374;
}
let v4375 = rt_cut(p_file, 0n, v4366);
let v4376 = g_cat(v4375, p_name, ".gran");
return v4376;
}
function g_interfaceDecl(p_t) {
let v4379 = g_identifier(p_t);
let v4380 = v4379;
let v4381 = g_key("interface", v4380);
let v4382 = v4381;
let v4383 = rt_lookup(p_t, v4382);
if (!rt_eq(v4383, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v4385 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v4386 = g_accept(p_t, "}");
if (!((!v4386))) break;
g_requireToken(p_t, "fn");
let v4388 = g_identifier(p_t);
let v4389 = v4388;
let v4390 = g_key(v4382, v4389);
let v4391 = v4390;
let v4392 = g_signature(p_t, v4391);
let v4393 = g_key("param", v4391);
let v4394 = g_key(v4393, "0");
let v4395 = rt_lookup(p_t, v4394);
let v4396 = !rt_eq(v4395, "self");
if (!v4396) {
let v4397 = g_key("parameter", v4391);
let v4398 = g_key(v4397, "self");
let v4399 = rt_lookup(p_t, v4398);
v4396 = !rt_eq(v4399, "Generic"); }
if (v4396) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v4401 = rt_digits(v4385);
let v4402 = g_key(v4382, v4401);
rt_put(p_t, v4402, v4389);
let v4403 = rt_add(v4385, 1n);
v4385 = v4403;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v4385==0n)) {
g_error(p_t, "empty interface");
}
let v4405 = rt_digits(v4385);
rt_put(p_t, v4382, v4405);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v4411 = g_key("param", p_name);
let v4412 = rt_digits(p_i);
let v4413 = g_key(v4411, v4412);
let v4414 = rt_lookup(p_t, v4413);
let v4415 = v4414;
let v4416 = g_key("parameter", p_name);
let v4417 = g_key(v4416, v4415);
let v4418 = rt_lookup(p_t, v4417);
return v4418;
}
function g_implementation(p_t, p_file, p_index) {
let v4421 = g_identifier(p_t);
let v4422 = v4421;
let v4423 = g_key("interface", v4422);
let v4424 = v4423;
let v4425 = rt_lookup(p_t, v4424);
if (rt_eq(v4425, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v4427 = g_identifier(p_t);
let v4428 = v4427;
let v4429 = g_key("struct", v4428);
let v4430 = rt_lookup(p_t, v4429);
if (rt_eq(v4430, "")) {
g_error(p_t, "impl requires a record");
}
let v4432 = g_key("impl", v4422);
let v4433 = g_key(v4432, v4428);
let v4434 = v4433;
let v4435 = rt_lookup(p_t, v4434);
if (!rt_eq(v4435, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v4437 = rt_concat(v4428, "::");
let v4438 = v4437;
g_requireToken(p_t, "{");
let v4439 = g_scan(p_t, p_file, v4438, p_index, true);
let v4440 = v4439;
g_requireToken(p_t, "}");
let v4441 = rt_lookup(p_t, v4424);
let v4442 = rt_number(v4441);
let v4443 = v4442;
let v4444 = rt_sub(v4440, p_index);
if ((v4444!=v4443)) {
g_error(p_t, "wrong method count");
}
let v4446 = rt_dictionary();
let v4447 = v4446;
let v4448 = p_index;
while (true) {
if (!((v4448<v4440))) break;
let v4450 = rt_digits(v4448);
let v4451 = g_key("function", v4450);
let v4452 = rt_lookup(p_t, v4451);
let v4453 = v4452;
rt_put(v4447, v4453, "yes");
let v4454 = rt_add(v4448, 1n);
v4448 = v4454;
}
let v4455 = 0n;
while (true) {
if (!((v4455<v4443))) break;
let v4457 = rt_digits(v4455);
let v4458 = g_key(v4424, v4457);
let v4459 = rt_lookup(p_t, v4458);
let v4460 = v4459;
let v4461 = g_key(v4424, v4460);
let v4462 = v4461;
let v4463 = rt_concat(v4438, v4460);
let v4464 = v4463;
let v4465 = rt_lookup(v4447, v4464);
if (rt_eq(v4465, "")) {
let v4467 = rt_concat("missing interface method ", v4464);
g_error(p_t, v4467);
}
let v4468 = g_key("generic", v4464);
let v4469 = rt_lookup(p_t, v4468);
if (!rt_eq(v4469, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v4471 = g_key("arity", v4462);
let v4472 = rt_lookup(p_t, v4471);
let v4473 = v4472;
let v4474 = g_key("arity", v4464);
let v4475 = rt_lookup(p_t, v4474);
if (!rt_eq(v4475, v4473)) {
let v4477 = rt_concat("wrong parameter count for ", v4464);
g_error(p_t, v4477);
}
let v4478 = 0n;
while (true) {
let v4479 = rt_number(v4473);
if (!((v4478<v4479))) break;
let v4481 = g_parameterKind(p_t, v4462, v4478);
let v4482 = g_concreteSelf(v4481, v4428);
let v4483 = g_parameterKind(p_t, v4464, v4478);
g_same(p_t, v4482, v4483);
let v4484 = rt_add(v4478, 1n);
v4478 = v4484;
}
let v4485 = g_key("fn", v4462);
let v4486 = rt_lookup(p_t, v4485);
let v4487 = g_concreteSelf(v4486, v4428);
let v4488 = g_key("fn", v4464);
let v4489 = rt_lookup(p_t, v4488);
g_same(p_t, v4487, v4489);
let v4490 = rt_add(v4455, 1n);
v4455 = v4490;
}
rt_put(p_t, v4434, "yes");
return v4440;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v4493 = p_index;
while (true) {
let v4494 = g_peek(p_t);
let v4495 = !rt_eq(v4494, "");
if (v4495) {
let v4496 = p_inlineBody;
if (v4496) {
let v4497 = g_peek(p_t);
v4496 = rt_eq(v4497, "}"); }
v4495 = (!v4496); }
if (!(v4495)) break;
let v4499 = rt_eq(p_space, "");
if (v4499) {
let v4500 = g_accept(p_t, "interface");
v4499 = v4500; }
if (v4499) {
g_interfaceDecl(p_t);
}
else {
let v4502 = rt_eq(p_space, "");
if (v4502) {
let v4503 = g_accept(p_t, "impl");
v4502 = v4503; }
if (v4502) {
let v4505 = g_implementation(p_t, p_file, v4493);
v4493 = v4505;
}
else {
let v4506 = g_accept(p_t, "mod");
if (v4506) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v4509 = g_identifier(p_t);
let v4510 = v4509;
let v4511 = g_key("module", v4510);
let v4512 = rt_lookup(p_t, v4511);
if (!rt_eq(v4512, "")) {
g_error(p_t, "duplicate module");
}
let v4514 = g_key("module", v4510);
rt_put(p_t, v4514, "yes");
let v4515 = rt_concat(v4510, "::");
let v4516 = v4515;
let v4517 = g_accept(p_t, ";");
if (v4517) {
let v4519 = rt_hasKey(p_t, "wasm");
if (v4519) {
g_error(p_t, "wasm requires inline modules");
}
let v4521 = rt_lookup(p_t, "pos");
let v4522 = v4521;
let v4523 = g_sibling(p_file, v4510);
let v4524 = v4523;
let v4525 = rt_lookup(p_t, "testEntry");
if (rt_eq(p_file, v4525)) {
let v4527 = rt_concat(v4510, ".gran");
v4524 = v4527;
}
let v4528 = g_key("dependency", v4510);
let v4529 = rt_hasKey(p_t, v4528);
if (v4529) {
let v4531 = g_key("dependencyFile", v4510);
let v4532 = rt_lookup(p_t, v4531);
v4524 = v4532;
let v4533 = g_key("dependency", v4510);
let v4534 = rt_lookup(p_t, v4533);
g_lex(p_t, v4524, v4534);
}
else {
if (rt_eq(p_file, v4524)) {
g_error(p_t, "cannot import current file");
}
let v4537 = rt_hasKey(p_t, "compilerSources");
if (v4537) {
let v4539 = g_kit(p_t, v4524);
g_lex(p_t, v4524, v4539);
}
else {
let v4541 = rt_readText(v4524);
g_lex(p_t, v4524, v4541);
}
}
let v4542 = g_scan(p_t, v4524, v4516, v4493, false);
v4493 = v4542;
rt_put(p_t, "pos", v4522);
}
else {
g_requireToken(p_t, "{");
let v4544 = g_scan(p_t, p_file, v4516, v4493, true);
v4493 = v4544;
g_requireToken(p_t, "}");
}
}
else {
let v4545 = rt_eq(p_space, "");
if (v4545) {
let v4546 = g_accept(p_t, "enum");
v4545 = v4546; }
if (v4545) {
g_enumeration(p_t);
}
else {
let v4548 = g_accept(p_t, "struct");
if (v4548) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v4552 = g_accept(p_t, "async");
let v4553 = v4552;
g_requireToken(p_t, "fn");
let v4554 = g_identifier(p_t);
let v4555 = rt_concat(p_space, v4554);
let v4556 = v4555;
if (v4553) {
let v4558 = rt_lookup(p_t, "web");
if (rt_eq(v4558, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v4560 = g_key("async", v4556);
rt_put(p_t, v4560, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v4561 = rt_eq(v4556, "Some");
if (!v4561) {
v4561 = rt_eq(v4556, "None"); }
let v4562 = v4561;
if (!v4562) {
v4562 = rt_eq(v4556, "print"); }
let v4563 = v4562;
if (!v4563) {
v4563 = rt_eq(v4556, "Ok"); }
let v4564 = v4563;
if (!v4564) {
v4564 = rt_eq(v4556, "Err"); }
if (v4564) {
g_error(p_t, "reserved function name");
}
let v4566 = rt_digits(v4493);
let v4567 = rt_concat("module_fn_", v4566);
let v4568 = v4567;
if (rt_eq(p_space, "")) {
let v4570 = rt_concat("g_", v4556);
v4568 = v4570;
}
let v4571 = g_key("symbol", v4556);
rt_put(p_t, v4571, v4568);
let v4572 = g_key("space", v4556);
rt_put(p_t, v4572, p_space);
let v4573 = g_accept(p_t, "<");
let v4574 = v4573;
if (v4574) {
let v4576 = g_identifier(p_t);
let v4577 = v4576;
rt_put(p_t, "typeVar", v4577);
rt_put(p_t, "concrete", "Generic");
let v4578 = g_key("generic", v4556);
rt_put(p_t, v4578, v4577);
let v4579 = g_accept(p_t, ":");
if (v4579) {
let v4581 = g_identifier(p_t);
let v4582 = v4581;
let v4583 = g_key("interface", v4582);
let v4584 = rt_lookup(p_t, v4583);
if (rt_eq(v4584, "")) {
g_error(p_t, "unknown interface bound");
}
let v4586 = g_key("constraint", v4556);
rt_put(p_t, v4586, v4582);
}
g_requireToken(p_t, ">");
let v4587 = g_key("template", v4556);
let v4588 = rt_lookup(p_t, "pos");
rt_put(p_t, v4587, v4588);
}
let v4589 = g_signature(p_t, v4556);
let v4590 = v4589;
rt_put(p_t, "typeVar", "");
if (v4574) {
let v4592 = g_key("param", v4556);
let v4593 = g_key(v4592, "0");
let v4594 = rt_lookup(p_t, v4593);
let v4595 = v4594;
let v4596 = g_key("parameter", v4556);
let v4597 = g_key(v4596, v4595);
let v4598 = rt_lookup(p_t, v4597);
if (!rt_eq(v4598, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v4600 = rt_digits(v4493);
let v4601 = g_key("function", v4600);
rt_put(p_t, v4601, v4556);
let v4602 = g_key("header", v4556);
rt_put(p_t, v4602, v4590);
let v4603 = g_key("body", v4556);
let v4604 = rt_lookup(p_t, "pos");
rt_put(p_t, v4603, v4604);
let v4605 = g_native(p_t);
let v4606 = v4605;
if (v4606) {
v4606 = (!v4574); }
if (v4606) {
let v4608 = rt_lookup(p_t, "prototypes");
let v4609 = g_cat(v4608, v4590, ";\n");
rt_put(p_t, "prototypes", v4609);
}
let v4610 = rt_add(v4493, 1n);
v4493 = v4610;
g_requireToken(p_t, "{");
let v4611 = 1n;
while (true) {
if (!((v4611>0n))) break;
let v4613 = g_take(p_t);
let v4614 = v4613;
if (rt_eq(v4614, "{")) {
let v4616 = rt_add(v4611, 1n);
v4611 = v4616;
}
if (rt_eq(v4614, "}")) {
let v4618 = rt_sub(v4611, 1n);
v4611 = v4618;
}
}
}
}
}
}
}
}
return v4493;
}
function g_fresh(p_t) {
let v4621 = rt_lookup(p_t, "counter");
let v4622 = rt_number(v4621);
let v4623 = rt_add(v4622, 1n);
let v4624 = rt_digits(v4623);
let v4625 = v4624;
rt_put(p_t, "counter", v4625);
let v4626 = rt_concat("v", v4625);
return v4626;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v4629 = rt_lookup(p_t, "scope");
let v4630 = g_key(v4629, p_name);
let v4631 = v4630;
let v4632 = rt_lookup(p_t, v4631);
if (!rt_eq(v4632, "")) {
let v4634 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v4634);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v4631, p_code);
let v4636 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v4636, "")) {
let v4638 = rt_lookup(p_t, "scope");
let v4639 = g_key("visible", v4638);
let v4640 = v4639;
let v4641 = rt_lookup(p_t, v4640);
let v4642 = g_cat("[\"", p_name, "\"]:");
let v4643 = rt_concat(p_code, ",");
let v4644 = g_cat(v4641, v4642, v4643);
rt_put(p_t, v4640, v4644);
}
let v4645 = g_key("kind", p_code);
rt_put(p_t, v4645, p_k);
if (p_mutable) {
let v4647 = g_key("mut", p_code);
rt_put(p_t, v4647, "yes");
}
else {
let v4649 = g_key("mut", p_code);
rt_put(p_t, v4649, "");
}
}
function g_findBinding(p_t, p_name) {
let v4652 = rt_lookup(p_t, "scope");
let v4653 = v4652;
while (true) {
if (!(!rt_eq(v4653, ""))) break;
let v4655 = g_key(v4653, p_name);
let v4656 = rt_lookup(p_t, v4655);
let v4657 = v4656;
if (!rt_eq(v4657, "")) {
return v4657;
}
let v4659 = g_key("parent", v4653);
let v4660 = rt_lookup(p_t, v4659);
v4653 = v4660;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v4663 = g_findBinding(p_t, p_name);
let v4664 = v4663;
if (rt_eq(v4664, "")) {
let v4666 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v4666);
}
let v4667 = g_key("kind", v4664);
let v4668 = rt_lookup(p_t, v4667);
let v4669 = v4668;
let v4670 = g_x64(p_t);
let v4671 = v4670;
if (v4671) {
v4671 = rt_eq(v4664, "arg"); }
if (v4671) {
let v4673 = g_Expr("Int", "-16(%rbp)");
return v4673;
}
let v4674 = rt_lookup(p_t, "lambda");
let v4675 = !rt_eq(v4674, "");
if (v4675) {
v4675 = !rt_eq(v4664, "arg"); }
if (v4675) {
g_same(p_t, "Int", v4669);
let v4677 = rt_lookup(p_t, "captureCount");
let v4678 = v4677;
let v4679 = g_x64(p_t);
if (v4679) {
let v4681 = rt_lookup(p_t, "captures");
let v4682 = v4681;
if (!rt_eq(v4682, "")) {
let v4684 = rt_concat(v4682, ", ");
v4682 = v4684;
}
let v4685 = rt_concat(v4682, v4664);
rt_put(p_t, "captures", v4685);
let v4686 = rt_number(v4678);
let v4687 = rt_add(v4686, 1n);
let v4688 = rt_digits(v4687);
rt_put(p_t, "captureCount", v4688);
let v4689 = module_fn_29(p_t, "Int", v4678);
let v4690 = v4689;
let v4691 = rt_concat("-24(%rbp), ", v4690.m_code);
let v4692 = module_fn_41(p_t, "Int", "gran_index", v4691);
return v4692;
}
let v4693 = rt_lookup(p_t, "captures");
let v4694 = g_cat(v4693, ",", v4664);
rt_put(p_t, "captures", v4694);
let v4695 = rt_number(v4678);
let v4696 = rt_add(v4695, 1n);
let v4697 = rt_digits(v4696);
rt_put(p_t, "captureCount", v4697);
let v4698 = g_cat("env[", v4678, "]");
let v4699 = g_Expr(v4669, v4698);
return v4699;
}
let v4700 = g_Expr(v4669, v4664);
return v4700;
}
function g_storeTemp(p_t, p_k, p_code) {
let v4703 = g_x64(p_t);
if (v4703) {
g_error(p_t, "unsupported x64 expression");
}
let v4705 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4705, "")) {
let v4707 = g_Expr(p_k, p_code);
return v4707;
}
if (rt_eq(p_k, "Unit")) {
let v4709 = rt_concat(p_code, ";");
g_emit(p_t, v4709);
let v4710 = g_Expr("Unit", "");
return v4710;
}
let v4711 = g_fresh(p_t);
let v4712 = g_localSlot(p_t, p_k, v4711);
let v4713 = v4712;
let v4714 = g_declaration(p_t, p_k, v4713);
let v4715 = rt_concat(p_code, ";");
let v4716 = g_cat(v4714, " = ", v4715);
g_emit(p_t, v4716);
g_root(p_t, p_k, v4713);
let v4717 = g_Expr(p_k, v4713);
return v4717;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v4720 = g_native(p_t);
if (v4720) {
let v4722 = g_typename(p_k);
let v4723 = g_cat("(", v4722, "){");
let v4724 = v4723;
if (p_ok) {
let v4726 = rt_concat(v4724, ".ok=true,.val=");
let v4727 = g_cat(v4726, p_value, "}");
return v4727;
}
let v4728 = rt_concat(v4724, ".ok=false,.err=");
let v4729 = g_cat(v4728, p_value, "}");
return v4729;
}
if (p_ok) {
let v4731 = g_cat("({ok:true,val:", p_value, "})");
return v4731;
}
let v4732 = g_cat("({ok:false,err:", p_value, "})");
return v4732;
}
function g_specialize(p_t, p_name, p_k) {
let v4735 = g_key("generic", p_name);
let v4736 = rt_lookup(p_t, v4735);
let v4737 = v4736;
if (rt_eq(v4737, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v4740 = g_key("constraint", p_name);
let v4741 = rt_lookup(p_t, v4740);
let v4742 = v4741;
let v4743 = !rt_eq(v4742, "");
if (v4743) {
let v4744 = g_key("impl", v4742);
let v4745 = g_key(v4744, p_k);
let v4746 = rt_lookup(p_t, v4745);
v4743 = rt_eq(v4746, ""); }
if (v4743) {
let v4748 = g_cat(p_k, " does not implement ", v4742);
g_error(p_t, v4748);
}
let v4749 = g_key(p_name, p_k);
let v4750 = v4749;
let v4751 = g_key("fn", v4750);
let v4752 = rt_lookup(p_t, v4751);
if (!rt_eq(v4752, "")) {
return v4750;
}
let v4754 = rt_lookup(p_t, "count");
let v4755 = v4754;
let v4756 = rt_lookup(p_t, "pos");
let v4757 = v4756;
let v4758 = rt_lookup(p_t, "typeVar");
let v4759 = v4758;
let v4760 = rt_lookup(p_t, "concrete");
let v4761 = v4760;
rt_put(p_t, "typeVar", v4737);
rt_put(p_t, "concrete", p_k);
let v4762 = g_key("template", p_name);
let v4763 = rt_lookup(p_t, v4762);
rt_put(p_t, "pos", v4763);
let v4764 = g_key("symbol", v4750);
let v4765 = rt_concat("instance_", v4755);
rt_put(p_t, v4764, v4765);
let v4766 = g_key("async", v4750);
let v4767 = g_key("async", p_name);
let v4768 = rt_lookup(p_t, v4767);
rt_put(p_t, v4766, v4768);
let v4769 = g_signature(p_t, v4750);
let v4770 = v4769;
let v4771 = g_key("function", v4755);
rt_put(p_t, v4771, v4750);
let v4772 = g_key("header", v4750);
rt_put(p_t, v4772, v4770);
let v4773 = g_key("body", v4750);
let v4774 = rt_lookup(p_t, "pos");
rt_put(p_t, v4773, v4774);
let v4775 = g_key("space", v4750);
let v4776 = g_key("space", p_name);
let v4777 = rt_lookup(p_t, v4776);
rt_put(p_t, v4775, v4777);
let v4778 = g_key("substitution", v4750);
rt_put(p_t, v4778, v4737);
let v4779 = g_key("actual", v4750);
rt_put(p_t, v4779, p_k);
let v4780 = rt_number(v4755);
let v4781 = rt_add(v4780, 1n);
let v4782 = rt_digits(v4781);
rt_put(p_t, "count", v4782);
let v4783 = g_native(p_t);
if (v4783) {
let v4785 = rt_lookup(p_t, "prototypes");
let v4786 = g_cat(v4785, v4770, ";\n");
rt_put(p_t, "prototypes", v4786);
}
rt_put(p_t, "typeVar", v4759);
rt_put(p_t, "concrete", v4761);
rt_put(p_t, "pos", v4757);
return v4750;
}
function g_showTypes(p_types) {
let v4789 = rt_dictionary();
let v4790 = v4789;
let v4791 = 0n;
let v4792 = 0n;
while (true) {
let v4793 = rt_bytes(p_types);
if (!((v4792<v4793))) break;
let v4795 = rt_byteAt(p_types, v4792);
if ((v4795==58n)) {
if ((v4791!=0n)) {
rt_pushText(v4790, ", ");
}
let v4798 = rt_cut(p_types, v4791, v4792);
rt_pushText(v4790, v4798);
let v4799 = rt_add(v4792, 1n);
v4791 = v4799;
}
let v4800 = rt_add(v4792, 1n);
v4792 = v4800;
}
let v4801 = rt_finish(v4790);
let v4802 = g_cat("(", v4801, ")");
return v4802;
}
function g_arithmeticBody(p_t, p_name, p_param) {
let v4805 = g_key("body", p_name);
let v4806 = rt_lookup(p_t, v4805);
let v4807 = v4806;
let v4808 = rt_eq(v4807, "");
if (!v4808) {
v4808 = rt_eq(p_param, ""); }
if (v4808) {
return false;
}
let v4810 = rt_number(v4807);
let v4811 = rt_add(v4810, 1n);
let v4812 = v4811;
let v4813 = rt_digits(v4812);
let v4814 = rt_lookup(p_t, v4813);
if (!rt_eq(v4814, "return")) {
return false;
}
let v4816 = rt_add(v4812, 1n);
let v4817 = v4816;
while (true) {
let v4818 = rt_add(v4812, 14n);
if (!((v4817<v4818))) break;
let v4820 = rt_digits(v4817);
let v4821 = rt_lookup(p_t, v4820);
let v4822 = v4821;
if (rt_eq(v4822, ";")) {
let v4824 = rt_add(v4817, 1n);
let v4825 = rt_digits(v4824);
let v4826 = rt_lookup(p_t, v4825);
return rt_eq(v4826, "}");
}
let v4827 = !rt_eq(v4822, p_param);
if (v4827) {
v4827 = !rt_eq(v4822, "+"); }
let v4828 = v4827;
if (v4828) {
v4828 = !rt_eq(v4822, "-"); }
let v4829 = v4828;
if (v4829) {
v4829 = !rt_eq(v4822, "*"); }
let v4830 = v4829;
if (v4830) {
v4830 = !rt_eq(v4822, "/"); }
let v4831 = v4830;
if (v4831) {
v4831 = !rt_eq(v4822, "%"); }
if (v4831) {
let v4833 = rt_bytes(v4822);
if ((v4833==0n)) {
return false;
}
let v4835 = 0n;
while (true) {
let v4836 = rt_bytes(v4822);
if (!((v4835<v4836))) break;
let v4838 = rt_byteAt(v4822, v4835);
let v4839 = (v4838<48n);
if (!v4839) {
let v4840 = rt_byteAt(v4822, v4835);
v4839 = (v4840>57n); }
if (v4839) {
return false;
}
let v4842 = rt_add(v4835, 1n);
v4835 = v4842;
}
}
let v4843 = rt_add(v4817, 1n);
v4817 = v4843;
}
return false;
}
function g_inlineArithmetic(p_t, p_name, p_param, p_value) {
let v4846 = rt_lookup(p_t, "pos");
let v4847 = v4846;
let v4848 = rt_lookup(p_t, "scope");
let v4849 = v4848;
let v4850 = g_key("mut", p_value);
let v4851 = rt_lookup(p_t, v4850);
let v4852 = v4851;
let v4853 = g_fresh(p_t);
rt_put(p_t, "scope", v4853);
g_bind(p_t, p_param, "Int", p_value, false);
let v4854 = g_key("body", p_name);
let v4855 = rt_lookup(p_t, v4854);
let v4856 = rt_number(v4855);
let v4857 = rt_add(v4856, 2n);
let v4858 = rt_digits(v4857);
rt_put(p_t, "pos", v4858);
let v4859 = g_expression(p_t, 1n);
let v4860 = v4859;
rt_put(p_t, "pos", v4847);
rt_put(p_t, "scope", v4849);
let v4861 = g_key("mut", p_value);
rt_put(p_t, v4861, v4852);
return v4860;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v4864 = "";
let v4865 = "";
let v4866 = p_receiver.m_kind;
if (!rt_eq(v4866, "")) {
let v4868 = rt_concat(v4866, ":");
v4864 = v4868;
v4865 = p_receiver.m_code;
}
let v4869 = "";
let v4870 = g_accept(p_t, ")");
if ((!v4870)) {
let v4872 = true;
while (true) {
if (!(v4872)) break;
let v4874 = g_expression(p_t, 1n);
let v4875 = v4874;
if (!rt_eq(v4866, "")) {
v4869 = v4875.m_code;
}
if (rt_eq(v4875.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v4866, "")) {
v4866 = v4875.m_kind;
}
if (!rt_eq(v4865, "")) {
let v4880 = rt_concat(v4865, ", ");
v4865 = v4880;
}
let v4881 = rt_concat(v4865, v4875.m_code);
v4865 = v4881;
let v4882 = g_cat(v4864, v4875.m_kind, ":");
v4864 = v4882;
let v4883 = g_accept(p_t, ",");
v4872 = v4883;
}
g_requireToken(p_t, ")");
}
let v4884 = g_parsingTemplate(p_t);
if (v4884) {
let v4886 = g_Expr("Generic", "");
return v4886;
}
let v4887 = rt_lookup(p_t, "lambda");
if (!rt_eq(v4887, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v4889 = g_findBinding(p_t, p_original);
let v4890 = v4889;
let v4891 = !rt_eq(v4890, "");
if (v4891) {
let v4892 = g_key("kind", v4890);
let v4893 = rt_lookup(p_t, v4892);
v4891 = rt_eq(v4893, "IntFn"); }
if (v4891) {
g_same(p_t, "Int:", v4864);
let v4895 = g_x64(p_t);
if (v4895) {
let v4897 = g_cat(v4890, ", ", v4865);
let v4898 = module_fn_41(p_t, "Int", "gran_apply", v4897);
return v4898;
}
let v4899 = g_cat("rt_apply(", v4890, ", ");
let v4900 = g_cat(v4899, v4865, ")");
let v4901 = g_storeTemp(p_t, "Int", v4900);
return v4901;
}
if (rt_eq(p_original, "Some")) {
let v4903 = rt_eq(v4866, "");
if (!v4903) {
let v4904 = rt_concat(v4866, ":");
v4903 = !rt_eq(v4864, v4904); }
if (v4903) {
g_error(p_t, "Some expects one value");
}
let v4906 = g_optionKind(p_t, v4866);
let v4907 = v4906;
let v4908 = g_x64(p_t);
if (v4908) {
let v4910 = module_fn_46(p_t, v4907, v4866, v4865, true);
return v4910;
}
let v4911 = g_variant(p_t, v4907, true, v4865);
let v4912 = g_storeTemp(p_t, v4907, v4911);
return v4912;
}
let v4913 = rt_lookup(p_t, "web");
let v4914 = rt_eq(v4913, "yes");
if (v4914) {
let v4915 = rt_eq(p_original, "ui::decode");
if (!v4915) {
v4915 = rt_eq(p_original, "ui::post"); }
let v4916 = v4915;
if (!v4916) {
v4916 = rt_eq(p_original, "ui::int"); }
v4914 = v4916; }
if (v4914) {
let v4918 = rt_concat("Res_", v4866);
let v4919 = v4918;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v4864);
rt_put(p_t, "payload:Res_Int", "Int");
let v4921 = g_cat("rt_wireInt(", v4865, ")");
let v4922 = g_storeTemp(p_t, "Res_Int", v4921);
return v4922;
}
let v4923 = g_key("wire", v4866);
let v4924 = rt_lookup(p_t, v4923);
let v4925 = v4924;
if (rt_eq(v4925, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v4927 = g_cat(v4925, ", ", v4865);
let v4928 = v4927;
if (rt_eq(p_original, "ui::post")) {
let v4930 = rt_concat(v4866, ":Str:Str:");
g_same(p_t, v4930, v4864);
let v4931 = g_cat("rt_wirePost(", v4928, ")");
let v4932 = g_storeTemp(p_t, "Unit", v4931);
return v4932;
}
let v4933 = rt_concat(v4866, ":Str:");
g_same(p_t, v4933, v4864);
let v4934 = g_key("payload", v4919);
rt_put(p_t, v4934, v4866);
let v4935 = g_cat("rt_wireDecode(", v4928, ")");
let v4936 = g_storeTemp(p_t, v4919, v4935);
return v4936;
}
let v4937 = g_key("element", v4866);
let v4938 = rt_lookup(p_t, v4937);
let v4939 = v4938;
let v4940 = !rt_eq(v4939, "");
if (v4940) {
let v4941 = rt_eq(p_original, "len");
if (!v4941) {
v4941 = rt_eq(p_original, "append"); }
let v4942 = v4941;
if (!v4942) {
v4942 = rt_eq(p_original, "index"); }
v4940 = v4942; }
if (v4940) {
if (rt_eq(p_original, "len")) {
let v4945 = rt_concat(v4866, ":");
g_same(p_t, v4945, v4864);
let v4946 = g_x64(p_t);
if (v4946) {
let v4948 = module_fn_41(p_t, "Int", "gran_len", v4865);
return v4948;
}
let v4949 = g_native(p_t);
if (v4949) {
let v4951 = rt_concat(v4865, ".size");
let v4952 = g_Expr("Int", v4951);
return v4952;
}
let v4953 = g_cat("rt_len(", v4865, ")");
let v4954 = g_storeTemp(p_t, "Int", v4953);
return v4954;
}
if (rt_eq(p_original, "index")) {
let v4956 = rt_concat(v4866, ":Int:");
g_same(p_t, v4956, v4864);
let v4957 = g_x64(p_t);
if (v4957) {
let v4959 = module_fn_41(p_t, v4939, "gran_index", v4865);
return v4959;
}
let v4960 = g_vectorIndex(p_t, v4939, v4865);
return v4960;
}
let v4961 = rt_concat(v4939, ":");
let v4962 = g_cat(v4866, ":", v4961);
g_same(p_t, v4962, v4864);
let v4963 = g_x64(p_t);
if (v4963) {
let v4965 = module_fn_41(p_t, v4866, "gran_append", v4865);
return v4965;
}
let v4966 = g_native(p_t);
if ((!v4966)) {
let v4968 = g_cat("rt_append(", v4865, ")");
let v4969 = g_storeTemp(p_t, v4866, v4968);
return v4969;
}
let v4970 = rt_bytes(v4865);
let v4971 = rt_bytes(v4869);
let v4972 = rt_sub(v4970, v4971);
let v4973 = rt_sub(v4972, 2n);
let v4974 = rt_cut(v4865, 0n, v4973);
let v4975 = v4974;
let v4976 = g_typename(v4939);
let v4977 = g_cat("(", v4976, "[]){");
let v4978 = v4977;
let v4979 = g_cat("rt_extend(", v4975, ", ");
let v4980 = rt_concat(v4869, "})");
let v4981 = g_cat(v4979, v4978, v4980);
let v4982 = g_storeTemp(p_t, v4866, v4981);
return v4982;
}
let v4983 = g_specialize(p_t, p_original, v4866);
let v4984 = v4983;
let v4985 = rt_eq(v4984, "Ok");
if (!v4985) {
v4985 = rt_eq(v4984, "Err"); }
if (v4985) {
let v4987 = rt_lookup(p_t, "return");
let v4988 = v4987;
let v4989 = g_key("payload", v4988);
let v4990 = rt_lookup(p_t, v4989);
let v4991 = v4990;
if (rt_eq(v4991, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v4984, "Ok")) {
let v4994 = rt_concat(v4991, ":");
g_same(p_t, v4994, v4864);
}
else {
g_same(p_t, "Str:", v4864);
}
let v4996 = g_x64(p_t);
if (v4996) {
let v4998 = module_fn_46(p_t, v4988, v4866, v4865, rt_eq(v4984, "Ok"));
return v4998;
}
let v4999 = g_variant(p_t, v4988, rt_eq(v4984, "Ok"), v4865);
let v5000 = g_storeTemp(p_t, v4988, v4999);
return v5000;
}
if (rt_eq(v4984, "print")) {
let v5002 = !rt_eq(v4864, "F32:");
if (v5002) {
v5002 = !rt_eq(v4864, "F64:"); }
let v5003 = v5002;
if (v5003) {
v5003 = !rt_eq(v4864, "Int:"); }
let v5004 = v5003;
if (v5004) {
v5004 = !rt_eq(v4864, "UInt:"); }
let v5005 = v5004;
if (v5005) {
v5005 = !rt_eq(v4864, "Byte:"); }
let v5006 = v5005;
if (v5006) {
v5006 = !rt_eq(v4864, "Str:"); }
let v5007 = v5006;
if (v5007) {
v5007 = !rt_eq(v4864, "Bool:"); }
if (v5007) {
g_error(p_t, "print expects one scalar");
}
let v5009 = "rt_printStr";
if (rt_eq(v4864, "Int:")) {
v5009 = "rt_printInt";
}
let v5011 = rt_eq(v4864, "UInt:");
if (!v5011) {
v5011 = rt_eq(v4864, "Byte:"); }
if (v5011) {
v5009 = "rt_printUInt";
}
if (rt_eq(v4864, "Bool:")) {
v5009 = "rt_printBool";
}
if (rt_eq(v4864, "F32:")) {
v5009 = "rt_printF32";
}
if (rt_eq(v4864, "F64:")) {
v5009 = "rt_printF64";
}
let v5016 = g_x64(p_t);
if (v5016) {
let v5018 = rt_bytes(v5009);
let v5019 = rt_cut(v5009, 3n, v5018);
let v5020 = rt_concat("gran_", v5019);
let v5021 = module_fn_41(p_t, "Unit", v5020, v4865);
return v5021;
}
let v5022 = rt_concat(v4865, ")");
let v5023 = g_cat(v5009, "(", v5022);
let v5024 = g_storeTemp(p_t, "Unit", v5023);
return v5024;
}
let v5025 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v5025, "")) {
let v5027 = rt_eq(v4984, "tasks::sleep");
if (!v5027) {
v5027 = rt_eq(v4984, "tasks::yield_now"); }
if (v5027) {
let v5029 = "rt_taskYield";
if (rt_eq(v4984, "tasks::sleep")) {
g_same(p_t, "Int:", v4864);
v5029 = "rt_taskSleep";
}
else {
g_same(p_t, "", v4864);
}
let v5032 = g_x64(p_t);
if (v5032) {
let v5034 = g_taskKind(p_t, "Unit");
let v5035 = rt_bytes(v5029);
let v5036 = rt_cut(v5029, 3n, v5035);
let v5037 = rt_concat("gran_", v5036);
let v5038 = module_fn_41(p_t, v5034, v5037, v4865);
return v5038;
}
let v5039 = g_taskKind(p_t, "Unit");
let v5040 = rt_concat(v4865, ")");
let v5041 = g_cat(v5029, "(", v5040);
let v5042 = g_storeTemp(p_t, v5039, v5041);
return v5042;
}
let v5043 = rt_eq(v4984, "tasks::cancel");
if (!v5043) {
v5043 = rt_eq(v4984, "tasks::cancelled"); }
if (v5043) {
g_same(p_t, "Task_Unit:", v4864);
let v5045 = g_x64(p_t);
if (v5045) {
if (rt_eq(v4984, "tasks::cancel")) {
let v5048 = module_fn_41(p_t, "Bool", "gran_taskCancel", v4865);
return v5048;
}
let v5049 = module_fn_41(p_t, "Bool", "gran_taskCancelled", v4865);
return v5049;
}
if (rt_eq(v4984, "tasks::cancel")) {
let v5051 = g_cat("rt_taskCancel(", v4865, ")");
let v5052 = g_storeTemp(p_t, "Bool", v5051);
return v5052;
}
let v5053 = g_cat("rt_taskCancelled(", v4865, ")");
let v5054 = g_storeTemp(p_t, "Bool", v5053);
return v5054;
}
if (rt_eq(v4984, "tasks::ready")) {
let v5056 = g_isTask(v4866);
let v5057 = (!v5056);
if (!v5057) {
let v5058 = rt_concat(v4866, ":");
v5057 = !rt_eq(v4864, v5058); }
if (v5057) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v5060 = g_x64(p_t);
if (v5060) {
let v5062 = module_fn_41(p_t, "Bool", "gran_taskReady", v4865);
return v5062;
}
let v5063 = g_cat("rt_taskReady(", v4865, ")");
let v5064 = g_storeTemp(p_t, "Bool", v5063);
return v5064;
}
}
let v5065 = g_key("fn", v4984);
let v5066 = rt_lookup(p_t, v5065);
let v5067 = v5066;
if (rt_eq(v5067, "")) {
let v5069 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v5069);
}
let v5070 = g_key("async", v4984);
let v5071 = rt_lookup(p_t, v5070);
if (!rt_eq(v5071, "")) {
let v5073 = g_taskKind(p_t, v5067);
v5067 = v5073;
}
let v5074 = g_key("params", v4984);
let v5075 = rt_lookup(p_t, v5074);
let v5076 = v5075;
if (!rt_eq(v5076, v4864)) {
let v5078 = g_showTypes(v5076);
let v5079 = rt_concat("expected ", v5078);
let v5080 = g_showTypes(v4864);
let v5081 = g_cat(v5079, ", got ", v5080);
g_errorAt(p_t, p_token, v5081);
}
let v5082 = g_key("symbol", v4984);
let v5083 = rt_lookup(p_t, v5082);
let v5084 = v5083;
if (rt_eq(v5084, "")) {
let v5086 = rt_concat("g_", v4984);
v5084 = v5086;
}
let v5087 = g_key("builtin", v4984);
let v5088 = rt_lookup(p_t, v5087);
if (!rt_eq(v5088, "")) {
let v5090 = rt_bytes(v4984);
let v5091 = (v5090>=4n);
if (v5091) {
let v5092 = rt_cut(v4984, 0n, 4n);
v5091 = rt_eq(v5092, "host"); }
if (v5091) {
rt_put(p_t, "io", "yes");
if (rt_eq(v4984, "hostTLSListen")) {
rt_put(p_t, "serverHost", "yes");
rt_put(p_t, "tlsHost", "yes");
}
let v5095 = rt_eq(v4984, "hostListen");
if (!v5095) {
v5095 = rt_eq(v4984, "hostPoll"); }
let v5096 = v5095;
if (!v5096) {
v5096 = rt_eq(v4984, "hostReply"); }
let v5097 = v5096;
if (!v5097) {
v5097 = rt_eq(v4984, "hostStop"); }
let v5098 = v5097;
if (!v5098) {
v5098 = rt_eq(v4984, "hostChannel"); }
if (v5098) {
rt_put(p_t, "serverHost", "yes");
}
let v5100 = rt_eq(v4984, "hostLaunch");
if (!v5100) {
v5100 = rt_eq(v4984, "hostJob"); }
let v5101 = v5100;
if (!v5101) {
v5101 = rt_eq(v4984, "hostSleep"); }
if (v5101) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v4984, "hostFetch")) {
rt_put(p_t, "fetchHost", "yes");
}
if (rt_eq(v4984, "hostHttp")) {
rt_put(p_t, "httpHost", "yes");
}
let v5105 = rt_eq(v4984, "hostRedis");
if (!v5105) {
v5105 = rt_eq(v4984, "hostRedisStart"); }
let v5106 = v5105;
if (!v5106) {
v5106 = rt_eq(v4984, "hostRedisPoll"); }
if (v5106) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v4984, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v5109 = rt_eq(v4984, "hostDownload");
if (!v5109) {
v5109 = rt_eq(v4984, "hostReceive"); }
if (v5109) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v4984, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v5112 = rt_eq(v4984, "hostStream");
if (!v5112) {
v5112 = rt_eq(v4984, "hostChunk"); }
let v5113 = v5112;
if (!v5113) {
v5113 = rt_eq(v4984, "hostSend"); }
if (v5113) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v5115 = rt_concat("rt_", v4984);
v5084 = v5115;
let v5116 = rt_bytes(v4984);
let v5117 = (v5116>4n);
if (v5117) {
let v5118 = rt_cut(v4984, 0n, 4n);
v5117 = rt_eq(v5118, "ui::"); }
if (v5117) {
let v5120 = rt_bytes(v4984);
let v5121 = rt_cut(v4984, 4n, v5120);
let v5122 = rt_concat("ui.", v5121);
v5084 = v5122;
}
}
let v5123 = g_x64(p_t);
if (v5123) {
let v5125 = rt_hasKey(p_t, "freestanding");
if (v5125) {
let v5127 = rt_eq(v4984, "lists::sorted");
if (v5127) {
let v5128 = rt_hasKey(p_t, "standardLists");
v5127 = v5128; }
if (v5127) {
v5084 = "gran_sortedInts";
}
let v5130 = rt_eq(v5067, "Int");
if (v5130) {
v5130 = rt_eq(v4864, "Int:"); }
let v5131 = v5130;
if (v5131) {
let v5132 = rt_lookup(p_t, "suspends");
v5131 = rt_eq(v5132, ""); }
let v5133 = v5131;
if (v5133) {
let v5134 = rt_lookup(p_t, "lambda");
v5133 = rt_eq(v5134, ""); }
if (v5133) {
let v5136 = g_key("param", v4984);
let v5137 = g_key(v5136, "0");
let v5138 = rt_lookup(p_t, v5137);
let v5139 = v5138;
let v5140 = g_arithmeticBody(p_t, v4984, v5139);
if (v5140) {
let v5142 = g_inlineArithmetic(p_t, v4984, v5139, v4865);
return v5142;
}
}
}
if (rt_eq(v4984, "resource")) {
rt_put(p_t, "kitResource", "yes");
}
if (rt_eq(v4984, "runtimeFree")) {
let v5145 = rt_hasKey(p_t, "freestanding");
if (v5145) {
let v5147 = module_fn_29(p_t, "Bool", "true");
return v5147;
}
let v5148 = module_fn_29(p_t, "Bool", "false");
return v5148;
}
let v5149 = g_key("struct", v4984);
let v5150 = rt_lookup(p_t, v5149);
if (!rt_eq(v5150, "")) {
let v5152 = module_fn_42(p_t, v4984, v4865);
return v5152;
}
let v5153 = g_key("builtin", v4984);
let v5154 = rt_lookup(p_t, v5153);
if (!rt_eq(v5154, "")) {
let v5156 = rt_concat("gran_", v4984);
v5084 = v5156;
}
let v5157 = module_fn_41(p_t, v5067, v5084, v4865);
return v5157;
}
let v5158 = g_native(p_t);
let v5159 = v5158;
if (v5159) {
let v5160 = g_key("struct", v4984);
let v5161 = rt_lookup(p_t, v5160);
v5159 = !rt_eq(v5161, ""); }
if (v5159) {
let v5163 = g_cat("(R_", v4984, "){");
let v5164 = g_cat(v5163, v4865, "}");
let v5165 = g_storeTemp(p_t, v5067, v5164);
return v5165;
}
let v5166 = rt_concat(v4865, ")");
let v5167 = g_cat(v5084, "(", v5166);
let v5168 = g_storeTemp(p_t, v5067, v5167);
return v5168;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v5171 = g_native(p_t);
if ((!v5171)) {
let v5173 = g_cat("rt_index(", p_values, ")");
let v5174 = g_storeTemp(p_t, p_elem, v5173);
return v5174;
}
let v5175 = g_typename(p_elem);
let v5176 = g_cat("*(", v5175, " *)rt_element(");
let v5177 = g_cat(v5176, p_values, ")");
let v5178 = g_storeTemp(p_t, p_elem, v5177);
return v5178;
}
function g_listLiteral(p_t) {
let v5181 = rt_lookup(p_t, "hint");
let v5182 = g_key("element", v5181);
let v5183 = rt_lookup(p_t, v5182);
let v5184 = v5183;
rt_put(p_t, "hint", "");
let v5185 = "";
let v5186 = 0n;
let v5187 = true;
while (true) {
let v5188 = v5187;
if (v5188) {
let v5189 = g_peek(p_t);
v5188 = !rt_eq(v5189, "]"); }
if (!(v5188)) break;
let v5191 = g_expression(p_t, 1n);
let v5192 = v5191;
if (rt_eq(v5184, "")) {
v5184 = v5192.m_kind;
}
g_same(p_t, v5184, v5192.m_kind);
if ((v5186>0n)) {
let v5195 = rt_concat(v5185, ", ");
v5185 = v5195;
}
let v5196 = rt_concat(v5185, v5192.m_code);
v5185 = v5196;
let v5197 = rt_add(v5186, 1n);
v5186 = v5197;
let v5198 = g_accept(p_t, ",");
v5187 = v5198;
}
g_requireToken(p_t, "]");
if (rt_eq(v5184, "")) {
v5184 = "Int";
}
let v5200 = g_listKind(p_t, v5184);
let v5201 = v5200;
let v5202 = g_x64(p_t);
if (v5202) {
let v5204 = module_fn_45(p_t, v5185, v5201, v5184);
return v5204;
}
let v5205 = g_native(p_t);
if ((!v5205)) {
let v5207 = g_cat("[", v5185, "]");
let v5208 = g_storeTemp(p_t, v5201, v5207);
return v5208;
}
if (!rt_eq(v5184, "Int")) {
let v5210 = "NULL";
let v5211 = g_managed(v5184);
if (v5211) {
let v5213 = g_typename(v5184);
let v5214 = rt_concat("rt_trace_", v5213);
v5210 = v5214;
}
let v5215 = "NULL";
if ((v5186>0n)) {
let v5217 = g_typename(v5184);
let v5218 = g_cat("(", v5217, "[]){");
let v5219 = g_cat(v5218, v5185, "}");
v5215 = v5219;
}
let v5220 = g_typename(v5184);
let v5221 = g_cat("sizeof(", v5220, "), ");
let v5222 = v5221;
let v5223 = rt_digits(v5186);
let v5224 = g_cat(v5223, ", ", v5222);
let v5225 = g_cat(v5215, ", ", v5224);
let v5226 = v5225;
let v5227 = rt_concat(v5210, ")");
let v5228 = g_cat("rt_vector(", v5226, v5227);
let v5229 = g_storeTemp(p_t, v5201, v5228);
return v5229;
}
if ((v5186==0n)) {
let v5231 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v5231;
}
let v5232 = g_cat("rt_list((Int[]){", v5185, "}, ");
let v5233 = v5232;
let v5234 = rt_digits(v5186);
let v5235 = g_cat(v5233, v5234, ")");
let v5236 = g_storeTemp(p_t, "Ints", v5235);
return v5236;
}
function g_quoteToken(p_t, p_word) {
let v5239 = g_native(p_t);
let v5240 = v5239;
let v5241 = rt_lookup(p_t, "web");
let v5242 = rt_eq(v5241, "yes");
let v5243 = (!v5240);
if (v5243) {
v5243 = (!v5242); }
if (v5243) {
return p_word;
}
let v5245 = rt_dictionary();
let v5246 = v5245;
let v5247 = 0n;
let v5248 = 0n;
while (true) {
let v5249 = rt_bytes(p_word);
if (!((v5248<v5249))) break;
let v5251 = rt_byteAt(p_word, v5248);
let v5252 = v5251;
let v5253 = v5240;
if (v5253) {
v5253 = (v5252==63n); }
let v5254 = v5253;
if (!v5254) {
let v5255 = v5242;
if (v5255) {
v5255 = (v5252==60n); }
v5254 = v5255; }
if (v5254) {
let v5257 = rt_cut(p_word, v5247, v5248);
rt_pushText(v5246, v5257);
if (v5240) {
rt_pushText(v5246, "\\?");
}
else {
rt_pushText(v5246, "\\x3c");
}
let v5260 = rt_add(v5248, 1n);
v5247 = v5260;
}
let v5261 = rt_add(v5248, 1n);
v5248 = v5261;
}
let v5262 = rt_cut(p_word, v5247, v5248);
rt_pushText(v5246, v5262);
let v5263 = rt_finish(v5246);
return v5263;
}
function g_suspend(p_t, p_job) {
let v5266 = rt_lookup(p_t, "suspends");
if (rt_eq(v5266, "")) {
g_error(p_t, "await requires async fn");
}
let v5268 = g_parsingTemplate(p_t);
if (v5268) {
let v5270 = g_Expr("Generic", "");
return v5270;
}
let v5271 = g_key("joined", p_job.m_kind);
let v5272 = rt_lookup(p_t, v5271);
let v5273 = v5272;
if (rt_eq(v5273, "")) {
g_error(p_t, "await expects a Task");
}
let v5275 = g_x64(p_t);
if (v5275) {
let v5277 = module_fn_37(p_t, p_job, v5273);
return v5277;
}
let v5278 = g_native(p_t);
if ((!v5278)) {
let v5280 = g_cat("(yield ", p_job.m_code, ")");
let v5281 = g_storeTemp(p_t, v5273, v5280);
return v5281;
}
let v5282 = rt_lookup(p_t, "counter");
let v5283 = rt_number(v5282);
let v5284 = rt_add(v5283, 1n);
let v5285 = rt_digits(v5284);
let v5286 = v5285;
rt_put(p_t, "counter", v5286);
let v5287 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v5287);
let v5288 = g_cat("self->pc = ", v5286, "; return; case ");
let v5289 = g_cat(v5288, v5286, ":;");
g_emit(p_t, v5289);
let v5290 = g_Expr("Unit", "");
let v5291 = v5290;
if (!rt_eq(v5273, "Unit")) {
let v5293 = g_typename(v5273);
let v5294 = g_cat("*(", v5293, " *)self->wait->value");
let v5295 = g_storeTemp(p_t, v5273, v5294);
v5291 = v5295;
}
g_emit(p_t, "self->wait = NULL;");
return v5291;
}
function g_closure(p_t) {
let v5298 = rt_lookup(p_t, "lambda");
if (!rt_eq(v5298, "")) {
g_error(p_t, "nested closure");
}
let v5300 = g_identifier(p_t);
let v5301 = v5300;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v5302 = g_fresh(p_t);
let v5303 = v5302;
let v5304 = rt_lookup(p_t, "scope");
let v5305 = v5304;
let v5306 = g_key("parent", v5303);
rt_put(p_t, v5306, v5305);
rt_put(p_t, "scope", v5303);
g_bind(p_t, v5301, "Int", "arg", false);
rt_put(p_t, "lambda", v5303);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v5307 = g_x64(p_t);
if (v5307) {
module_fn_49(p_t, v5303);
}
let v5309 = g_expression(p_t, 1n);
let v5310 = v5309;
g_same(p_t, "Int", v5310.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v5305);
let v5311 = rt_lookup(p_t, "captures");
let v5312 = v5311;
let v5313 = g_x64(p_t);
if (v5313) {
let v5315 = module_fn_50(p_t, v5303, v5310.m_code, v5312);
return v5315;
}
let v5316 = g_native(p_t);
if ((!v5316)) {
let v5318 = g_cat("((env)=>arg=>", v5310.m_code, ")([");
let v5319 = v5318;
let v5320 = g_cat(v5319, v5312, "])");
let v5321 = g_storeTemp(p_t, "IntFn", v5320);
return v5321;
}
let v5322 = rt_concat("lambda_", v5303);
let v5323 = v5322;
let v5324 = g_cat("static Int ", v5323, "(Int arg, const Int *env) { (void)env; return ");
let v5325 = v5324;
let v5326 = g_cat(v5325, v5310.m_code, "; }");
g_declareType(p_t, v5326);
let v5327 = g_cat("rt_closure(", v5323, ",(Int[]){");
let v5328 = g_cat(v5327, v5312, "},sizeof(Int)*");
let v5329 = v5328;
let v5330 = rt_lookup(p_t, "captureCount");
let v5331 = g_cat(v5329, v5330, ")");
let v5332 = g_storeTemp(p_t, "IntFn", v5331);
return v5332;
}
function g_interpolate(p_t, p_raw) {
let v5335 = 1n;
let v5336 = v5335;
let v5337 = "\"\"";
while (true) {
let v5338 = rt_bytes(p_raw);
let v5339 = rt_sub(v5338, 1n);
if (!((v5335<v5339))) break;
let v5341 = rt_byteAt(p_raw, v5335);
if ((v5341==123n)) {
let v5343 = rt_cut(p_raw, v5336, v5335);
let v5344 = g_cat("\"", v5343, "\"");
let v5345 = g_quoteToken(p_t, v5344);
let v5346 = v5345;
let v5347 = g_cat("rt_concat(", v5337, ",");
let v5348 = g_cat(v5347, v5346, ")");
v5337 = v5348;
let v5349 = rt_add(v5335, 1n);
v5335 = v5349;
let v5350 = v5335;
while (true) {
let v5351 = rt_bytes(p_raw);
let v5352 = rt_sub(v5351, 1n);
let v5353 = (v5335<v5352);
if (v5353) {
let v5354 = rt_byteAt(p_raw, v5335);
v5353 = (v5354!=125n); }
if (!(v5353)) break;
let v5356 = rt_add(v5335, 1n);
v5335 = v5356;
}
let v5357 = rt_bytes(p_raw);
let v5358 = rt_sub(v5357, 1n);
if ((v5335==v5358)) {
g_error(p_t, "unclosed interpolation");
}
let v5360 = rt_cut(p_raw, v5350, v5335);
let v5361 = rt_lookup(p_t, "pos");
let v5362 = g_variable(p_t, v5360, v5361);
let v5363 = v5362;
let v5364 = v5363.m_code;
if (rt_eq(v5363.m_kind, "Int")) {
let v5366 = g_cat("rt_digits(", v5364, ")");
v5364 = v5366;
}
else {
if (rt_eq(v5363.m_kind, "Bool")) {
let v5368 = g_cat("(", v5364, " ? \"true\" : \"false\")");
v5364 = v5368;
}
else {
g_same(p_t, "Str", v5363.m_kind);
}
}
let v5370 = g_cat("rt_concat(", v5337, ",");
let v5371 = g_cat(v5370, v5364, ")");
v5337 = v5371;
let v5372 = rt_add(v5335, 1n);
v5336 = v5372;
}
let v5373 = rt_add(v5335, 1n);
v5335 = v5373;
}
let v5374 = rt_cut(p_raw, v5336, v5335);
let v5375 = g_cat("\"", v5374, "\"");
let v5376 = g_quoteToken(p_t, v5375);
let v5377 = v5376;
let v5378 = g_cat("rt_concat(", v5337, ",");
let v5379 = g_cat(v5378, v5377, ")");
let v5380 = g_storeTemp(p_t, "Str", v5379);
return v5380;
}
function g_atom(p_t) {
let v5383 = rt_lookup(p_t, "lambda");
let v5384 = !rt_eq(v5383, "");
if (v5384) {
let v5385 = g_peek(p_t);
let v5386 = rt_byteAt(v5385, 0n);
let v5387 = g_letter(v5386);
v5384 = (!v5387); }
let v5388 = v5384;
if (v5388) {
let v5389 = g_peek(p_t);
let v5390 = rt_byteAt(v5389, 0n);
let v5391 = g_digit(v5390);
v5388 = (!v5391); }
let v5392 = v5388;
if (v5392) {
let v5393 = g_peek(p_t);
v5392 = !rt_eq(v5393, "("); }
let v5394 = v5392;
if (v5394) {
let v5395 = g_peek(p_t);
v5394 = !rt_eq(v5395, "-"); }
if (v5394) {
g_error(p_t, "expected integer closure operand");
}
let v5397 = g_accept(p_t, "|");
if (v5397) {
let v5399 = g_closure(p_t);
return v5399;
}
let v5400 = g_peek(p_t);
let v5401 = rt_eq(v5400, "f");
if (v5401) {
let v5402 = rt_lookup(p_t, "pos");
let v5403 = rt_number(v5402);
let v5404 = rt_add(v5403, 1n);
let v5405 = rt_digits(v5404);
let v5406 = rt_lookup(p_t, v5405);
let v5407 = rt_byteAt(v5406, 0n);
v5401 = (v5407==34n); }
if (v5401) {
let v5409 = g_take(p_t);
let v5410 = g_x64(p_t);
if (v5410) {
let v5412 = g_take(p_t);
let v5413 = module_fn_51(p_t, v5412);
return v5413;
}
let v5414 = g_take(p_t);
let v5415 = g_interpolate(p_t, v5414);
return v5415;
}
let v5416 = g_accept(p_t, "None");
if (v5416) {
let v5418 = rt_lookup(p_t, "hint");
let v5419 = v5418;
let v5420 = g_key("optional", v5419);
let v5421 = rt_lookup(p_t, v5420);
if (rt_eq(v5421, "")) {
g_error(p_t, "None requires Option type");
}
let v5423 = g_x64(p_t);
if (v5423) {
let v5425 = module_fn_29(p_t, "Int", "0");
let v5426 = v5425;
let v5427 = module_fn_46(p_t, v5419, "Int", v5426.m_code, false);
return v5427;
}
let v5428 = g_native(p_t);
if (v5428) {
let v5430 = g_typename(v5419);
let v5431 = g_cat("(", v5430, "){0}");
let v5432 = g_storeTemp(p_t, v5419, v5431);
return v5432;
}
let v5433 = g_storeTemp(p_t, v5419, "({ok:false})");
return v5433;
}
let v5434 = g_accept(p_t, "await");
if (v5434) {
let v5436 = g_expression(p_t, 7n);
let v5437 = g_suspend(p_t, v5436);
return v5437;
}
let v5438 = g_accept(p_t, "[");
if (v5438) {
let v5440 = g_listLiteral(p_t);
return v5440;
}
let v5441 = g_accept(p_t, "(");
if (v5441) {
let v5443 = g_expression(p_t, 1n);
let v5444 = v5443;
g_requireToken(p_t, ")");
return v5444;
}
let v5445 = g_accept(p_t, "!");
if (v5445) {
let v5447 = g_expression(p_t, 7n);
let v5448 = v5447;
g_same(p_t, "Bool", v5448.m_kind);
let v5449 = g_x64(p_t);
if (v5449) {
let v5451 = module_fn_41(p_t, "Bool", "gran_not", v5448.m_code);
return v5451;
}
let v5452 = g_cat("(!", v5448.m_code, ")");
let v5453 = g_Expr("Bool", v5452);
return v5453;
}
let v5454 = g_accept(p_t, "-");
if (v5454) {
let v5456 = g_expression(p_t, 7n);
let v5457 = v5456;
let v5458 = g_parsingTemplate(p_t);
let v5459 = v5458;
if (v5459) {
v5459 = rt_eq(v5457.m_kind, "Generic"); }
if (v5459) {
return v5457;
}
let v5461 = g_x64(p_t);
let v5462 = v5461;
if (v5462) {
let v5463 = g_floating(v5457.m_kind);
v5462 = v5463; }
if (v5462) {
let v5465 = module_fn_41(p_t, v5457.m_kind, "gran_fneg", v5457.m_code);
return v5465;
}
let v5466 = g_floating(v5457.m_kind);
if (v5466) {
let v5468 = g_cat("(-", v5457.m_code, ")");
let v5469 = g_Expr(v5457.m_kind, v5468);
return v5469;
}
g_same(p_t, "Int", v5457.m_kind);
let v5470 = g_x64(p_t);
if (v5470) {
let v5472 = module_fn_41(p_t, "Int", "gran_neg", v5457.m_code);
return v5472;
}
let v5473 = g_cat("rt_neg(", v5457.m_code, ")");
let v5474 = g_storeTemp(p_t, "Int", v5473);
return v5474;
}
let v5475 = g_peek(p_t);
let v5476 = v5475;
let v5477 = rt_eq(v5476, "true");
if (!v5477) {
v5477 = rt_eq(v5476, "false"); }
if (v5477) {
let v5479 = g_x64(p_t);
if (v5479) {
let v5481 = g_take(p_t);
let v5482 = module_fn_29(p_t, "Bool", v5481);
return v5482;
}
let v5483 = g_take(p_t);
let v5484 = g_Expr("Bool", v5483);
return v5484;
}
let v5485 = rt_byteAt(v5476, 0n);
let v5486 = g_digit(v5485);
if (v5486) {
let v5488 = g_take(p_t);
let v5489 = g_key("floatKind", v5476);
let v5490 = rt_lookup(p_t, v5489);
let v5491 = v5490;
if (!rt_eq(v5491, "")) {
let v5493 = g_key("floatValue", v5476);
let v5494 = rt_lookup(p_t, v5493);
let v5495 = v5494;
let v5496 = g_x64(p_t);
if (v5496) {
let v5498 = g_cat("\"", v5495, "\"");
let v5499 = module_fn_29(p_t, "Str", v5498);
let v5500 = v5499;
let v5501 = "gran_decimalValue";
if (rt_eq(v5491, "F32")) {
v5501 = "gran_single";
}
let v5503 = module_fn_41(p_t, v5491, v5501, v5500.m_code);
return v5503;
}
if (rt_eq(v5491, "F32")) {
let v5505 = g_cat("rt_f32(", v5495, ")");
let v5506 = g_Expr(v5491, v5505);
return v5506;
}
let v5507 = g_Expr(v5491, v5495);
return v5507;
}
let v5508 = "Int";
let v5509 = v5476;
let v5510 = rt_bytes(v5476);
let v5511 = v5510;
let v5512 = rt_sub(v5511, 1n);
let v5513 = rt_byteAt(v5476, v5512);
if ((v5513==117n)) {
v5508 = "UInt";
let v5515 = rt_sub(v5511, 1n);
let v5516 = rt_cut(v5476, 0n, v5515);
v5509 = v5516;
}
else {
let v5517 = rt_sub(v5511, 2n);
let v5518 = rt_byteAt(v5476, v5517);
if ((v5518==117n)) {
v5508 = "Byte";
let v5520 = rt_sub(v5511, 2n);
let v5521 = rt_cut(v5476, 0n, v5520);
v5509 = v5521;
}
}
let v5522 = g_x64(p_t);
if (v5522) {
let v5524 = module_fn_29(p_t, v5508, v5509);
return v5524;
}
let v5525 = g_native(p_t);
if ((!v5525)) {
let v5527 = rt_concat(v5509, "n");
let v5528 = g_Expr(v5508, v5527);
return v5528;
}
if (rt_eq(v5508, "Int")) {
let v5530 = g_cat("INT64_C(", v5509, ")");
let v5531 = g_Expr(v5508, v5530);
return v5531;
}
let v5532 = g_cat("UINT64_C(", v5509, ")");
let v5533 = g_Expr(v5508, v5532);
return v5533;
}
let v5534 = rt_byteAt(v5476, 0n);
if ((v5534==34n)) {
let v5536 = g_x64(p_t);
if (v5536) {
let v5538 = g_take(p_t);
let v5539 = module_fn_29(p_t, "Str", v5538);
return v5539;
}
let v5540 = g_take(p_t);
let v5541 = g_quoteToken(p_t, v5540);
let v5542 = g_Expr("Str", v5541);
return v5542;
}
let v5543 = rt_lookup(p_t, "pos");
let v5544 = v5543;
let v5545 = g_identifier(p_t);
let v5546 = v5545;
let v5547 = g_accept(p_t, "::");
if (v5547) {
let v5549 = v5546;
let v5550 = g_identifier(p_t);
let v5551 = g_cat(v5546, "::", v5550);
v5546 = v5551;
let v5552 = g_key("enum", v5549);
let v5553 = rt_lookup(p_t, v5552);
if (!rt_eq(v5553, "")) {
let v5555 = g_key("case", v5546);
let v5556 = rt_lookup(p_t, v5555);
let v5557 = v5556;
if (rt_eq(v5557, "")) {
g_errorAt(p_t, v5544, "unknown enum variant");
}
let v5559 = g_x64(p_t);
if (v5559) {
let v5561 = module_fn_29(p_t, v5549, v5557);
return v5561;
}
let v5562 = g_native(p_t);
if (v5562) {
let v5564 = g_Expr(v5549, v5557);
return v5564;
}
let v5565 = rt_concat(v5557, "n");
let v5566 = g_Expr(v5549, v5565);
return v5566;
}
}
let v5567 = g_accept(p_t, "(");
if (v5567) {
let v5569 = rt_lookup(p_t, "currentSpace");
let v5570 = rt_concat(v5569, v5546);
let v5571 = v5570;
let v5572 = g_key("fn", v5571);
let v5573 = rt_lookup(p_t, v5572);
if (!rt_eq(v5573, "")) {
v5546 = v5571;
}
let v5575 = g_Expr("", "");
let v5576 = g_call(p_t, v5546, v5575, v5544);
return v5576;
}
let v5577 = g_variable(p_t, v5546, v5544);
return v5577;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v5582 = rt_eq(p_op, "==");
if (!v5582) {
v5582 = rt_eq(p_op, "!="); }
if (v5582) {
return 3n;
}
let v5584 = rt_eq(p_op, "<");
if (!v5584) {
v5584 = rt_eq(p_op, ">"); }
let v5585 = v5584;
if (!v5585) {
v5585 = rt_eq(p_op, "<="); }
let v5586 = v5585;
if (!v5586) {
v5586 = rt_eq(p_op, ">="); }
if (v5586) {
return 4n;
}
let v5588 = rt_eq(p_op, "+");
if (!v5588) {
v5588 = rt_eq(p_op, "-"); }
if (v5588) {
return 5n;
}
let v5590 = rt_eq(p_op, "*");
if (!v5590) {
v5590 = rt_eq(p_op, "/"); }
let v5591 = v5590;
if (!v5591) {
v5591 = rt_eq(p_op, "%"); }
if (v5591) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v5595 = g_parsingTemplate(p_t);
let v5596 = v5595;
if (v5596) {
let v5597 = rt_eq(p_a.m_kind, "Generic");
if (!v5597) {
v5597 = rt_eq(p_b.m_kind, "Generic"); }
v5596 = v5597; }
if (v5596) {
let v5599 = g_Expr("Generic", "");
return v5599;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v5600 = g_floating(p_a.m_kind);
if (v5600) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v5603 = g_x64(p_t);
if (v5603) {
let v5605 = module_fn_48(p_t, p_op, p_a, p_b);
return v5605;
}
let v5606 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5607 = g_cat("(", v5606, ")");
let v5608 = v5607;
let v5609 = g_precedence(p_op);
if ((v5609<=4n)) {
let v5611 = g_Expr("Bool", v5608);
return v5611;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v5613 = g_cat("rt_f32(", v5608, ")");
v5608 = v5613;
}
let v5614 = g_storeTemp(p_t, p_a.m_kind, v5608);
return v5614;
}
let v5615 = rt_eq(p_op, "==");
if (!v5615) {
v5615 = rt_eq(p_op, "!="); }
if (v5615) {
if (rt_eq(p_a.m_kind, "Str")) {
let v5618 = g_x64(p_t);
if (v5618) {
let v5620 = module_fn_44(p_t, p_op, p_a, p_b);
return v5620;
}
let v5621 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v5621 = "!rt_eq(";
}
let v5623 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5624 = g_cat(v5621, v5623, ")");
let v5625 = g_Expr("Bool", v5624);
return v5625;
}
let v5626 = g_scalarInt(p_a.m_kind);
let v5627 = (!v5626);
if (v5627) {
v5627 = !rt_eq(p_a.m_kind, "Bool"); }
let v5628 = v5627;
if (v5628) {
let v5629 = g_key("enum", p_a.m_kind);
let v5630 = rt_lookup(p_t, v5629);
v5628 = rt_eq(v5630, ""); }
if (v5628) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v5633 = g_scalarInt(p_a.m_kind);
if ((!v5633)) {
g_error(p_t, "expected integer operands");
}
}
let v5635 = g_precedence(p_op);
if ((v5635<=4n)) {
let v5637 = g_x64(p_t);
if (v5637) {
let v5639 = module_fn_44(p_t, p_op, p_a, p_b);
return v5639;
}
let v5640 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v5641 = g_cat("(", v5640, ")");
let v5642 = g_Expr("Bool", v5641);
return v5642;
}
let v5643 = "add";
if (rt_eq(p_op, "-")) {
v5643 = "sub";
}
if (rt_eq(p_op, "*")) {
v5643 = "mul";
}
if (rt_eq(p_op, "/")) {
v5643 = "div";
}
if (rt_eq(p_op, "%")) {
v5643 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v5649 = g_cat(p_a.m_kind, "_", v5643);
v5643 = v5649;
}
let v5650 = rt_eq(v5643, "rem");
if (v5650) {
let v5651 = rt_hasKey(p_t, "freestanding");
v5650 = v5651; }
if (v5650) {
let v5653 = module_fn_30(p_t, p_b.m_code);
let v5654 = v5653;
let v5655 = (v5654>=2n);
if (v5655) {
let v5656 = rt_hasKey(p_t, "arm");
v5655 = (!v5656); }
if (v5655) {
let v5658 = module_fn_31(p_t, p_a.m_code, v5654);
return v5658;
}
}
let v5659 = g_x64(p_t);
if (v5659) {
let v5661 = rt_concat("gran_", v5643);
let v5662 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5663 = module_fn_41(p_t, p_a.m_kind, v5661, v5662);
return v5663;
}
let v5664 = g_cat("rt_", v5643, "(");
let v5665 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v5666 = g_cat(v5664, v5665, ")");
let v5667 = g_storeTemp(p_t, p_a.m_kind, v5666);
return v5667;
}
function g_expression(p_t, p_minRank) {
let v5670 = g_atom(p_t);
let v5671 = v5670;
while (true) {
let v5672 = g_peek(p_t);
let v5673 = rt_eq(v5672, ".");
if (!v5673) {
let v5674 = g_peek(p_t);
v5673 = rt_eq(v5674, "["); }
if (!(v5673)) break;
let v5676 = g_accept(p_t, "[");
if (v5676) {
let v5678 = g_key("element", v5671.m_kind);
let v5679 = rt_lookup(p_t, v5678);
let v5680 = v5679;
if (rt_eq(v5680, "")) {
g_same(p_t, "Ints", v5671.m_kind);
}
let v5682 = g_expression(p_t, 1n);
let v5683 = v5682;
g_same(p_t, "Int", v5683.m_kind);
g_requireToken(p_t, "]");
let v5684 = g_x64(p_t);
if (v5684) {
let v5686 = v5680;
if (rt_eq(v5686, "")) {
v5686 = "Int";
}
let v5688 = g_cat(v5671.m_code, ", ", v5683.m_code);
let v5689 = module_fn_41(p_t, v5686, "gran_index", v5688);
v5671 = v5689;
}
else {
if (rt_eq(v5680, "")) {
let v5691 = g_cat(v5671.m_code, ", ", v5683.m_code);
let v5692 = g_cat("rt_index(", v5691, ")");
let v5693 = g_storeTemp(p_t, "Int", v5692);
v5671 = v5693;
}
else {
let v5695 = g_cat(v5671.m_code, ", ", v5683.m_code);
let v5696 = g_vectorIndex(p_t, v5680, v5695);
v5671 = v5696;
}
}
}
else {
g_requireToken(p_t, ".");
let v5698 = rt_lookup(p_t, "pos");
let v5699 = v5698;
let v5700 = g_identifier(p_t);
let v5701 = v5700;
let v5702 = rt_eq(v5701, "await");
if (v5702) {
let v5703 = g_isTask(v5671.m_kind);
let v5704 = v5703;
if (!v5704) {
let v5705 = g_parsingTemplate(p_t);
v5704 = v5705; }
v5702 = v5704; }
if (v5702) {
let v5707 = g_suspend(p_t, v5671);
v5671 = v5707;
}
else {
let v5708 = g_accept(p_t, "(");
if (v5708) {
let v5710 = g_cat(v5671.m_kind, "::", v5701);
let v5711 = g_call(p_t, v5710, v5671, v5699);
v5671 = v5711;
}
else {
let v5712 = g_parsingTemplate(p_t);
if (v5712) {
let v5714 = g_Expr("Generic", "");
v5671 = v5714;
}
else {
let v5716 = g_key("field", v5671.m_kind);
let v5717 = g_key(v5716, v5701);
let v5718 = rt_lookup(p_t, v5717);
let v5719 = v5718;
if (rt_eq(v5719, "")) {
let v5721 = rt_concat("unknown field ", v5701);
g_errorAt(p_t, v5699, v5721);
}
let v5722 = g_x64(p_t);
if (v5722) {
let v5724 = g_key("field", v5671.m_kind);
let v5725 = g_key(v5724, v5701);
let v5726 = module_fn_43(p_t, v5671, v5725, v5719);
v5671 = v5726;
}
else {
let v5728 = g_cat(v5671.m_code, ".m_", v5701);
let v5729 = g_Expr(v5719, v5728);
v5671 = v5729;
}
}
}
}
}
}
while (true) {
let v5730 = g_peek(p_t);
let v5731 = g_precedence(v5730);
if (!((v5731>=p_minRank))) break;
let v5733 = g_take(p_t);
let v5734 = v5733;
let v5735 = rt_lookup(p_t, "lambda");
let v5736 = !rt_eq(v5735, "");
if (v5736) {
let v5737 = g_precedence(v5734);
v5736 = (v5737<5n); }
if (v5736) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v5739 = g_precedence(v5734);
let v5740 = v5739;
if ((v5740<=2n)) {
g_same(p_t, "Bool", v5671.m_kind);
let v5742 = v5671;
let v5743 = "";
let v5744 = g_x64(p_t);
if (v5744) {
let v5746 = module_fn_25(p_t, "Bool");
let v5747 = g_Expr("Bool", v5746);
v5742 = v5747;
module_fn_27(p_t, v5671.m_code, v5742.m_code);
let v5748 = module_fn_22(p_t);
v5743 = v5748;
let v5749 = "je ";
if (rt_eq(v5734, "||")) {
v5749 = "jne ";
}
let v5751 = module_fn_144(p_t);
if (v5751) {
module_fn_165(p_t, v5742.m_code, rt_eq(v5734, "||"));
}
else {
module_fn_32(p_t, v5742.m_code, v5749, v5743);
}
}
else {
let v5755 = g_storeTemp(p_t, "Bool", v5671.m_code);
v5742 = v5755;
}
let v5756 = v5742.m_code;
if (rt_eq(v5734, "||")) {
let v5758 = rt_concat("!", v5756);
v5756 = v5758;
}
let v5759 = g_cat("if (", v5756, ") {");
g_emit(p_t, v5759);
let v5760 = g_saveRoots(p_t);
let v5761 = v5760;
let v5762 = rt_add(v5740, 1n);
let v5763 = g_expression(p_t, v5762);
let v5764 = v5763;
g_same(p_t, "Bool", v5764.m_kind);
let v5765 = g_x64(p_t);
if (v5765) {
module_fn_27(p_t, v5764.m_code, v5742.m_code);
let v5767 = module_fn_144(p_t);
if (v5767) {
module_fn_156(p_t, "0b");
}
else {
module_fn_23(p_t, v5743);
}
}
let v5770 = g_native(p_t);
if (v5770) {
let v5772 = rt_concat(v5764.m_code, ";");
let v5773 = g_cat(v5742.m_code, " = ", v5772);
g_emit(p_t, v5773);
g_restoreRoots(p_t, v5761);
g_emit(p_t, "}");
}
else {
let v5775 = rt_concat(v5764.m_code, "; }");
let v5776 = g_cat(v5742.m_code, " = ", v5775);
g_emit(p_t, v5776);
}
v5671 = v5742;
}
else {
let v5778 = rt_add(v5740, 1n);
let v5779 = g_expression(p_t, v5778);
let v5780 = v5779;
let v5781 = g_combine(p_t, v5734, v5671, v5780);
v5671 = v5781;
}
}
return v5671;
}
function g_conditional(p_t) {
let v5784 = g_expression(p_t, 1n);
let v5785 = v5784;
g_same(p_t, "Bool", v5785.m_kind);
let v5786 = g_cat("if (", v5785.m_code, ") {");
g_emit(p_t, v5786);
let v5787 = "";
let v5788 = "";
let v5789 = module_fn_144(p_t);
if (v5789) {
module_fn_165(p_t, v5785.m_code, false);
}
else {
let v5791 = g_x64(p_t);
if (v5791) {
let v5793 = module_fn_22(p_t);
v5787 = v5793;
let v5794 = module_fn_22(p_t);
v5788 = v5794;
module_fn_32(p_t, v5785.m_code, "je ", v5787);
}
}
let v5795 = g_block(p_t);
let v5796 = v5795;
g_emit(p_t, "}");
let v5797 = module_fn_144(p_t);
if (v5797) {
module_fn_156(p_t, "05");
}
else {
let v5799 = g_x64(p_t);
if (v5799) {
module_fn_15(p_t, "jmp ", v5788);
module_fn_23(p_t, v5787);
}
}
let v5801 = g_accept(p_t, "else");
if ((!v5801)) {
let v5803 = module_fn_144(p_t);
if (v5803) {
module_fn_156(p_t, "0b");
}
else {
let v5805 = g_x64(p_t);
if (v5805) {
module_fn_23(p_t, v5788);
}
}
return false;
}
g_emit(p_t, "else {");
let v5807 = false;
let v5808 = g_accept(p_t, "if");
if (v5808) {
let v5810 = g_conditional(p_t);
v5807 = v5810;
}
else {
let v5812 = g_block(p_t);
v5807 = v5812;
}
g_emit(p_t, "}");
let v5813 = module_fn_144(p_t);
if (v5813) {
module_fn_156(p_t, "0b");
}
else {
let v5815 = g_x64(p_t);
if (v5815) {
module_fn_23(p_t, v5788);
}
}
let v5817 = v5796;
if (v5817) {
v5817 = v5807; }
return v5817;
}
function g_matchArms(p_t) {
let v5820 = g_expression(p_t, 1n);
let v5821 = v5820;
let v5822 = v5821;
let v5823 = "";
let v5824 = g_x64(p_t);
if (v5824) {
let v5826 = module_fn_22(p_t);
v5823 = v5826;
}
else {
let v5828 = g_storeTemp(p_t, v5821.m_kind, v5821.m_code);
v5822 = v5828;
}
g_requireToken(p_t, "{");
let v5829 = rt_dictionary();
let v5830 = v5829;
let v5831 = true;
let v5832 = false;
let v5833 = true;
while (true) {
let v5834 = g_peek(p_t);
if (!(!rt_eq(v5834, "}"))) break;
if (v5832) {
g_error(p_t, "unreachable match arm");
}
let v5837 = "";
if ((!v5831)) {
v5837 = "else ";
}
let v5839 = rt_lookup(p_t, "scope");
let v5840 = v5839;
let v5841 = "";
let v5842 = g_x64(p_t);
if (v5842) {
let v5844 = module_fn_22(p_t);
v5841 = v5844;
}
let v5845 = g_key("payload", v5822.m_kind);
let v5846 = rt_lookup(p_t, v5845);
let v5847 = v5846;
let v5848 = g_accept(p_t, "_");
if (v5848) {
v5832 = true;
let v5850 = rt_concat(v5837, "{");
g_emit(p_t, v5850);
}
else {
let v5851 = g_key("enum", v5822.m_kind);
let v5852 = rt_lookup(p_t, v5851);
if (!rt_eq(v5852, "")) {
let v5854 = g_peek(p_t);
let v5855 = !rt_eq(v5854, v5822.m_kind);
if (!v5855) {
let v5856 = rt_lookup(p_t, "pos");
let v5857 = rt_number(v5856);
let v5858 = rt_add(v5857, 1n);
let v5859 = rt_digits(v5858);
let v5860 = rt_lookup(p_t, v5859);
v5855 = !rt_eq(v5860, "::"); }
if (v5855) {
g_error(p_t, "expected qualified enum variant");
}
let v5862 = rt_lookup(p_t, "pos");
let v5863 = rt_number(v5862);
let v5864 = rt_add(v5863, 2n);
let v5865 = rt_digits(v5864);
let v5866 = rt_lookup(p_t, v5865);
let v5867 = v5866;
let v5868 = g_atom(p_t);
let v5869 = v5868;
g_same(p_t, v5822.m_kind, v5869.m_kind);
let v5870 = g_key("case", v5867);
let v5871 = rt_hasKey(v5830, v5870);
if (v5871) {
g_error(p_t, "duplicate enum arm");
}
let v5873 = g_key("case", v5867);
rt_put(v5830, v5873, "yes");
let v5874 = g_x64(p_t);
if (v5874) {
let v5876 = module_fn_44(p_t, "==", v5822, v5869);
let v5877 = v5876;
module_fn_32(p_t, v5877.m_code, "je ", v5841);
}
let v5878 = 1n;
let v5879 = rt_hasKey(v5830, "count");
if (v5879) {
let v5881 = rt_lookup(v5830, "count");
let v5882 = rt_number(v5881);
let v5883 = rt_add(v5882, 1n);
v5878 = v5883;
}
let v5884 = rt_digits(v5878);
rt_put(v5830, "count", v5884);
let v5885 = rt_digits(v5878);
let v5886 = g_key("enum", v5822.m_kind);
let v5887 = rt_lookup(p_t, v5886);
v5832 = rt_eq(v5885, v5887);
if (v5832) {
let v5889 = rt_concat(v5837, "{");
g_emit(p_t, v5889);
}
else {
let v5891 = rt_concat(v5837, "if (");
let v5892 = g_cat(v5822.m_code, "==", v5869.m_code);
let v5893 = g_cat(v5891, v5892, ") {");
g_emit(p_t, v5893);
}
}
else {
let v5894 = g_key("optional", v5822.m_kind);
let v5895 = rt_lookup(p_t, v5894);
if (!rt_eq(v5895, "")) {
let v5897 = g_take(p_t);
let v5898 = v5897;
let v5899 = !rt_eq(v5898, "Some");
if (v5899) {
v5899 = !rt_eq(v5898, "None"); }
if (v5899) {
g_error(p_t, "expected Some or None");
}
let v5901 = rt_hasKey(v5830, v5898);
if (v5901) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v5830, v5898, "yes");
let v5903 = g_x64(p_t);
if (v5903) {
module_fn_47(p_t, v5822, rt_eq(v5898, "Some"), v5841);
}
let v5905 = rt_concat(v5822.m_code, ".ok");
let v5906 = v5905;
if (rt_eq(v5898, "Some")) {
g_requireToken(p_t, "(");
let v5908 = g_identifier(p_t);
let v5909 = v5908;
g_requireToken(p_t, ")");
let v5910 = g_fresh(p_t);
let v5911 = v5910;
let v5912 = g_key("parent", v5911);
rt_put(p_t, v5912, v5840);
rt_put(p_t, "scope", v5911);
let v5913 = g_key("optional", v5822.m_kind);
let v5914 = rt_lookup(p_t, v5913);
let v5915 = v5914;
let v5916 = rt_concat(v5822.m_code, ".val");
let v5917 = v5916;
let v5918 = g_x64(p_t);
if (v5918) {
let v5920 = module_fn_41(p_t, v5915, "gran_value", v5822.m_code);
v5917 = v5920.m_code;
}
g_bind(p_t, v5909, v5915, v5917, false);
}
else {
let v5922 = rt_concat("!", v5906);
v5906 = v5922;
}
if (v5831) {
let v5924 = g_cat("if (", v5906, ") {");
g_emit(p_t, v5924);
}
else {
g_emit(p_t, "else {");
v5832 = true;
}
}
else {
let v5926 = !rt_eq(v5847, "");
if (!v5926) {
let v5927 = g_parsingTemplate(p_t);
let v5928 = v5927;
if (v5928) {
let v5929 = g_peek(p_t);
let v5930 = rt_eq(v5929, "Ok");
if (!v5930) {
let v5931 = g_peek(p_t);
v5930 = rt_eq(v5931, "Err"); }
v5928 = v5930; }
v5926 = v5928; }
if (v5926) {
let v5933 = g_take(p_t);
let v5934 = v5933;
let v5935 = !rt_eq(v5934, "Ok");
if (v5935) {
v5935 = !rt_eq(v5934, "Err"); }
if (v5935) {
g_error(p_t, "expected Ok or Err");
}
let v5937 = rt_lookup(v5830, v5934);
if (!rt_eq(v5937, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v5830, v5934, "yes");
g_requireToken(p_t, "(");
let v5939 = g_identifier(p_t);
let v5940 = v5939;
g_requireToken(p_t, ")");
let v5941 = g_fresh(p_t);
let v5942 = v5941;
let v5943 = g_key("parent", v5942);
rt_put(p_t, v5943, v5840);
rt_put(p_t, "scope", v5942);
let v5944 = rt_concat(v5822.m_code, ".ok");
let v5945 = v5944;
if (rt_eq(v5934, "Err")) {
let v5947 = rt_concat("!", v5945);
v5945 = v5947;
}
if (v5831) {
let v5949 = g_cat("if (", v5945, ") {");
g_emit(p_t, v5949);
}
else {
g_emit(p_t, "else {");
v5832 = true;
}
let v5951 = g_x64(p_t);
if (v5951) {
module_fn_47(p_t, v5822, rt_eq(v5934, "Ok"), v5841);
let v5953 = v5847;
if (rt_eq(v5934, "Err")) {
v5953 = "Str";
}
let v5955 = module_fn_41(p_t, v5953, "gran_value", v5822.m_code);
let v5956 = v5955;
g_bind(p_t, v5940, v5953, v5956.m_code, false);
}
else {
let v5957 = g_parsingTemplate(p_t);
if (v5957) {
let v5959 = g_fresh(p_t);
g_bind(p_t, v5940, "Generic", v5959, false);
}
else {
if (rt_eq(v5934, "Ok")) {
let v5961 = rt_concat(v5822.m_code, ".val");
g_bind(p_t, v5940, v5847, v5961, false);
}
else {
let v5963 = rt_concat(v5822.m_code, ".err");
g_bind(p_t, v5940, "Str", v5963, false);
}
}
}
}
else {
let v5965 = g_accept(p_t, "-");
let v5966 = v5965;
let v5967 = g_peek(p_t);
let v5968 = v5967;
let v5969 = rt_byteAt(v5968, 0n);
let v5970 = g_digit(v5969);
let v5971 = (!v5970);
if (v5971) {
let v5972 = rt_byteAt(v5968, 0n);
v5971 = (v5972!=34n); }
let v5973 = v5971;
if (v5973) {
v5973 = !rt_eq(v5968, "true"); }
let v5974 = v5973;
if (v5974) {
v5974 = !rt_eq(v5968, "false"); }
if (v5974) {
g_error(p_t, "expected literal or _");
}
let v5976 = g_key("floatKind", v5968);
let v5977 = rt_lookup(p_t, v5976);
if (!rt_eq(v5977, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v5979 = g_atom(p_t);
let v5980 = v5979;
let v5981 = v5968;
if (v5966) {
g_same(p_t, "Int", v5980.m_kind);
let v5983 = g_x64(p_t);
if (v5983) {
let v5985 = module_fn_41(p_t, "Int", "gran_neg", v5980.m_code);
v5980 = v5985;
}
else {
let v5987 = rt_concat("-", v5980.m_code);
let v5988 = g_Expr("Int", v5987);
v5980 = v5988;
}
if (!rt_eq(v5968, "0")) {
let v5990 = rt_concat("-", v5968);
v5981 = v5990;
}
}
let v5991 = rt_lookup(v5830, v5981);
if (!rt_eq(v5991, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v5830, v5981, "yes");
let v5993 = g_combine(p_t, "==", v5822, v5980);
let v5994 = v5993;
let v5995 = g_x64(p_t);
if (v5995) {
module_fn_32(p_t, v5994.m_code, "je ", v5841);
}
let v5997 = rt_lookup(v5830, "true");
let v5998 = !rt_eq(v5997, "");
if (v5998) {
let v5999 = rt_lookup(v5830, "false");
v5998 = !rt_eq(v5999, ""); }
if (v5998) {
v5832 = true;
g_emit(p_t, "else {");
}
else {
let v6002 = rt_concat(v5837, "if (");
let v6003 = g_cat(v6002, v5994.m_code, ") {");
g_emit(p_t, v6003);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v6004 = g_block(p_t);
if ((!v6004)) {
v5833 = false;
}
let v6006 = g_x64(p_t);
if (v6006) {
module_fn_15(p_t, "jmp ", v5823);
module_fn_23(p_t, v5841);
}
rt_put(p_t, "scope", v5840);
g_emit(p_t, "}");
v5831 = false;
let v6008 = g_peek(p_t);
if (!rt_eq(v6008, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v5832)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v6011 = g_x64(p_t);
if (v6011) {
module_fn_23(p_t, v5823);
}
let v6013 = g_take(p_t);
return v5833;
}
function g_returnValue(p_t, p_value) {
let v6016 = g_x64(p_t);
if (v6016) {
module_fn_38(p_t, p_value);
return;
}
let v6018 = g_inFrame(p_t);
if (v6018) {
if (!rt_eq(p_value, "")) {
let v6021 = rt_lookup(p_t, "return");
let v6022 = g_typename(v6021);
let v6023 = g_cat("*(", v6022, " *)self->value = ");
let v6024 = g_cat(v6023, p_value, ";");
g_emit(p_t, v6024);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v6028 = g_cat("return ", p_value, ";");
g_emit(p_t, v6028);
}
}
}
function g_debugPoint(p_t) {
let v6031 = rt_lookup(p_t, "pos");
let v6032 = g_key("line", v6031);
let v6033 = rt_lookup(p_t, v6032);
let v6034 = v6033;
let v6035 = rt_eq(v6034, "");
if (!v6035) {
let v6036 = g_parsingTemplate(p_t);
v6035 = v6036; }
if (v6035) {
return;
}
let v6038 = rt_lookup(p_t, "scope");
let v6039 = v6038;
let v6040 = "";
while (true) {
if (!(!rt_eq(v6039, ""))) break;
let v6042 = g_key("visible", v6039);
let v6043 = rt_lookup(p_t, v6042);
let v6044 = rt_concat(v6043, v6040);
v6040 = v6044;
let v6045 = g_key("parent", v6039);
let v6046 = rt_lookup(p_t, v6045);
v6039 = v6046;
}
let v6047 = rt_lookup(p_t, "debugFn");
let v6048 = g_cat("rt_debug(\"", v6047, "\",");
let v6049 = v6048;
let v6050 = g_cat(v6049, v6034, ",{");
let v6051 = g_cat(v6050, v6040, "});");
g_emit(p_t, v6051);
}
function g_cacheLength(p_t) {
let v6054 = rt_hasKey(p_t, "freestanding");
let v6055 = (!v6054);
if (!v6055) {
let v6056 = rt_lookup(p_t, "suspends");
v6055 = !rt_eq(v6056, ""); }
if (v6055) {
return;
}
let v6058 = rt_lookup(p_t, "pos");
let v6059 = rt_number(v6058);
let v6060 = v6059;
let v6061 = rt_add(v6060, 1n);
let v6062 = rt_digits(v6061);
let v6063 = rt_lookup(p_t, v6062);
let v6064 = !rt_eq(v6063, "<");
if (!v6064) {
let v6065 = rt_add(v6060, 2n);
let v6066 = rt_digits(v6065);
let v6067 = rt_lookup(p_t, v6066);
v6064 = !rt_eq(v6067, "bytes"); }
let v6068 = v6064;
if (!v6068) {
let v6069 = rt_add(v6060, 3n);
let v6070 = rt_digits(v6069);
let v6071 = rt_lookup(p_t, v6070);
v6068 = !rt_eq(v6071, "("); }
let v6072 = v6068;
if (!v6072) {
let v6073 = rt_add(v6060, 5n);
let v6074 = rt_digits(v6073);
let v6075 = rt_lookup(p_t, v6074);
v6072 = !rt_eq(v6075, ")"); }
if (v6072) {
return;
}
let v6077 = rt_add(v6060, 4n);
let v6078 = rt_digits(v6077);
let v6079 = rt_lookup(p_t, v6078);
let v6080 = g_findBinding(p_t, v6079);
let v6081 = v6080;
let v6082 = rt_eq(v6081, "");
if (!v6082) {
let v6083 = g_key("kind", v6081);
let v6084 = rt_lookup(p_t, v6083);
v6082 = !rt_eq(v6084, "Str"); }
let v6085 = v6082;
if (!v6085) {
let v6086 = g_key("mut", v6081);
let v6087 = rt_lookup(p_t, v6086);
v6085 = !rt_eq(v6087, ""); }
if (v6085) {
return;
}
let v6089 = module_fn_41(p_t, "Int", "gran_bytes", v6081);
let v6090 = v6089;
rt_put(p_t, "lengthSource", v6081);
rt_put(p_t, "lengthSlot", v6090.m_code);
}
function g_statement(p_t) {
let v6093 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v6093, "")) {
g_debugPoint(p_t);
}
let v6095 = "";
let v6096 = g_peek(p_t);
if (!rt_eq(v6096, "return")) {
let v6098 = g_saveRoots(p_t);
v6095 = v6098;
}
let v6099 = g_accept(p_t, "match");
if (v6099) {
let v6101 = rt_hasKey(p_t, "wasm");
if (v6101) {
g_error(p_t, "wasm does not support match");
}
let v6103 = g_matchArms(p_t);
let v6104 = v6103;
g_restoreRoots(p_t, v6095);
return v6104;
}
let v6105 = g_accept(p_t, "if");
if (v6105) {
let v6107 = g_conditional(p_t);
let v6108 = v6107;
g_restoreRoots(p_t, v6095);
return v6108;
}
let v6109 = g_accept(p_t, "while");
if (v6109) {
let v6111 = "";
let v6112 = "";
let v6113 = rt_lookup(p_t, "lengthSource");
let v6114 = v6113;
let v6115 = rt_lookup(p_t, "lengthSlot");
let v6116 = v6115;
g_cacheLength(p_t);
let v6117 = module_fn_144(p_t);
if (v6117) {
module_fn_156(p_t, "02400340");
}
else {
let v6119 = g_x64(p_t);
if (v6119) {
let v6121 = module_fn_22(p_t);
v6111 = v6121;
let v6122 = module_fn_22(p_t);
v6112 = v6122;
module_fn_23(p_t, v6111);
let v6123 = rt_hasKey(p_t, "raw");
if ((!v6123)) {
module_fn_35(p_t);
}
}
}
g_emit(p_t, "while (true) {");
let v6125 = g_native(p_t);
if (v6125) {
g_emit(p_t, "rt_collect();");
}
let v6127 = g_expression(p_t, 1n);
let v6128 = v6127;
g_same(p_t, "Bool", v6128.m_kind);
g_restoreRoots(p_t, v6095);
let v6129 = g_cat("if (!(", v6128.m_code, ")) break;");
g_emit(p_t, v6129);
let v6130 = module_fn_144(p_t);
if (v6130) {
let v6132 = g_cat("20", v6128.m_code, "500d01");
module_fn_156(p_t, v6132);
}
else {
let v6133 = g_x64(p_t);
if (v6133) {
module_fn_32(p_t, v6128.m_code, "je ", v6112);
}
}
let v6135 = g_block(p_t);
rt_put(p_t, "lengthSource", v6114);
rt_put(p_t, "lengthSlot", v6116);
let v6136 = module_fn_144(p_t);
if (v6136) {
module_fn_156(p_t, "0c000b0b");
}
else {
let v6138 = g_x64(p_t);
if (v6138) {
module_fn_15(p_t, "jmp ", v6111);
module_fn_23(p_t, v6112);
}
}
g_restoreRoots(p_t, v6095);
g_emit(p_t, "}");
return false;
}
let v6140 = g_accept(p_t, "return");
if (v6140) {
let v6142 = rt_lookup(p_t, "return");
let v6143 = v6142;
let v6144 = g_peek(p_t);
if (rt_eq(v6144, ";")) {
g_same(p_t, v6143, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v6143);
let v6147 = g_expression(p_t, 1n);
let v6148 = v6147;
rt_put(p_t, "hint", "");
if (rt_eq(v6148.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v6143, v6148.m_kind);
g_returnValue(p_t, v6148.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v6150 = g_peek(p_t);
let v6151 = rt_eq(v6150, "var");
if (!v6151) {
let v6152 = g_peek(p_t);
v6151 = rt_eq(v6152, "let"); }
if (v6151) {
let v6154 = g_take(p_t);
let v6155 = rt_eq(v6154, "var");
let v6156 = g_identifier(p_t);
let v6157 = v6156;
let v6158 = "";
let v6159 = g_accept(p_t, ":");
if (v6159) {
let v6161 = g_kindOf(p_t);
v6158 = v6161;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v6158);
let v6162 = g_expression(p_t, 1n);
let v6163 = v6162;
rt_put(p_t, "hint", "");
let v6164 = g_accept(p_t, "?");
if (v6164) {
let v6166 = rt_lookup(p_t, "return");
let v6167 = v6166;
let v6168 = g_key("payload", v6163.m_kind);
let v6169 = rt_lookup(p_t, v6168);
let v6170 = v6169;
let v6171 = g_parsingTemplate(p_t);
if (v6171) {
let v6173 = g_Expr("Generic", "");
v6163 = v6173;
}
else {
let v6175 = rt_eq(v6170, "");
if (!v6175) {
let v6176 = g_key("payload", v6167);
let v6177 = rt_lookup(p_t, v6176);
v6175 = rt_eq(v6177, ""); }
if (v6175) {
g_error(p_t, "? needs a Result value and return type");
}
let v6179 = g_x64(p_t);
if (v6179) {
let v6181 = module_fn_22(p_t);
let v6182 = v6181;
module_fn_47(p_t, v6163, false, v6182);
module_fn_38(p_t, v6163.m_code);
module_fn_23(p_t, v6182);
let v6183 = module_fn_41(p_t, v6170, "gran_value", v6163.m_code);
v6163 = v6183;
}
else {
let v6185 = rt_concat(v6163.m_code, ".err");
let v6186 = g_variant(p_t, v6167, false, v6185);
let v6187 = v6186;
let v6188 = g_cat("if (!", v6163.m_code, ".ok) {");
g_emit(p_t, v6188);
g_returnValue(p_t, v6187);
g_emit(p_t, "}");
let v6189 = rt_concat(v6163.m_code, ".val");
let v6190 = g_Expr(v6170, v6189);
v6163 = v6190;
}
}
}
if (!rt_eq(v6158, "")) {
g_same(p_t, v6158, v6163.m_kind);
}
if (rt_eq(v6163.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v6193 = g_fresh(p_t);
let v6194 = g_localSlot(p_t, v6163.m_kind, v6193);
let v6195 = v6194;
let v6196 = g_x64(p_t);
if (v6196) {
let v6198 = v6155;
if (v6198) {
v6198 = rt_eq(v6163.m_kind, "Int"); }
if (v6198) {
let v6200 = module_fn_18(p_t);
v6195 = v6200;
}
else {
let v6202 = module_fn_25(p_t, v6163.m_kind);
v6195 = v6202;
}
module_fn_27(p_t, v6163.m_code, v6195);
}
g_bind(p_t, v6157, v6163.m_kind, v6195, v6155);
let v6203 = g_declaration(p_t, v6163.m_kind, v6195);
let v6204 = rt_concat(v6163.m_code, ";");
let v6205 = g_cat(v6203, " = ", v6204);
g_emit(p_t, v6205);
g_restoreRoots(p_t, v6095);
g_root(p_t, v6163.m_kind, v6195);
}
else {
let v6207 = rt_lookup(p_t, "pos");
let v6208 = rt_number(v6207);
let v6209 = rt_add(v6208, 1n);
let v6210 = rt_digits(v6209);
let v6211 = rt_lookup(p_t, v6210);
let v6212 = v6211;
let v6213 = rt_eq(v6212, "=");
if (!v6213) {
v6213 = rt_eq(v6212, "+="); }
let v6214 = v6213;
if (!v6214) {
v6214 = rt_eq(v6212, "-="); }
let v6215 = v6214;
if (!v6215) {
v6215 = rt_eq(v6212, "*="); }
if (v6215) {
let v6217 = rt_lookup(p_t, "pos");
let v6218 = v6217;
let v6219 = g_identifier(p_t);
let v6220 = g_variable(p_t, v6219, v6218);
let v6221 = v6220;
let v6222 = g_key("mut", v6221.m_code);
let v6223 = rt_lookup(p_t, v6222);
if (rt_eq(v6223, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v6225 = g_take(p_t);
let v6226 = v6225;
let v6227 = g_expression(p_t, 1n);
let v6228 = v6227;
g_same(p_t, v6221.m_kind, v6228.m_kind);
if (!rt_eq(v6226, "=")) {
let v6230 = rt_cut(v6226, 0n, 1n);
let v6231 = g_combine(p_t, v6230, v6221, v6228);
v6228 = v6231;
}
let v6232 = g_x64(p_t);
if (v6232) {
module_fn_27(p_t, v6228.m_code, v6221.m_code);
}
let v6234 = rt_concat(v6228.m_code, ";");
let v6235 = g_cat(v6221.m_code, " = ", v6234);
g_emit(p_t, v6235);
}
else {
let v6237 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v6095);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v6240 = rt_lookup(p_t, "scope");
let v6241 = v6240;
let v6242 = g_fresh(p_t);
let v6243 = v6242;
let v6244 = g_key("parent", v6243);
rt_put(p_t, v6244, v6241);
rt_put(p_t, "scope", v6243);
let v6245 = false;
while (true) {
let v6246 = g_peek(p_t);
if (!(!rt_eq(v6246, "}"))) break;
if (v6245) {
g_error(p_t, "unreachable statement");
}
let v6249 = g_statement(p_t);
v6245 = v6249;
}
let v6250 = g_take(p_t);
rt_put(p_t, "scope", v6241);
return v6245;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v6253 = rt_lookup(p_t, "return");
let v6254 = v6253;
let v6255 = "0";
let v6256 = "NULL";
if (!rt_eq(v6254, "Unit")) {
let v6258 = g_typename(v6254);
let v6259 = g_cat("sizeof(", v6258, ")");
v6255 = v6259;
let v6260 = g_managed(v6254);
if (v6260) {
let v6262 = g_typename(v6254);
let v6263 = rt_concat("rt_trace_", v6262);
v6256 = v6263;
}
}
let v6264 = rt_lookup(p_t, "slots");
let v6265 = g_cat("typedef struct { ", v6264, "} ");
let v6266 = g_cat(v6265, p_frameType, ";");
g_declareType(p_t, v6266);
let v6267 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v6268 = v6267;
let v6269 = rt_lookup(p_t, "traces");
let v6270 = g_cat(p_frameType, " *v = p; (void)v; ", v6269);
let v6271 = v6270;
let v6272 = g_cat(v6268, v6271, "}");
g_declareType(p_t, v6272);
let v6273 = g_key("header", p_name);
let v6274 = rt_lookup(p_t, v6273);
let v6275 = rt_concat(v6274, " {");
g_emit(p_t, v6275);
let v6276 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v6277 = v6276;
let v6278 = g_cat("sizeof(", p_frameType, "), trace_");
let v6279 = g_cat(v6278, p_frameType, ", ");
let v6280 = v6279;
let v6281 = rt_concat(v6256, ");");
let v6282 = g_cat(v6255, ", ", v6281);
let v6283 = g_cat(v6277, v6280, v6282);
g_emit(p_t, v6283);
let v6284 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v6284);
let v6285 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v6285);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v6288 = g_key("body", p_name);
let v6289 = rt_lookup(p_t, v6288);
rt_put(p_t, "pos", v6289);
let v6290 = g_key("space", p_name);
let v6291 = rt_lookup(p_t, v6290);
rt_put(p_t, "currentSpace", v6291);
let v6292 = g_key("generic", p_name);
let v6293 = rt_lookup(p_t, v6292);
let v6294 = v6293;
if (!rt_eq(v6294, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v6294);
rt_put(p_t, "concrete", "Generic");
}
else {
let v6297 = g_key("substitution", p_name);
let v6298 = rt_lookup(p_t, v6297);
rt_put(p_t, "typeVar", v6298);
let v6299 = g_key("actual", p_name);
let v6300 = rt_lookup(p_t, v6299);
rt_put(p_t, "concrete", v6300);
}
let v6301 = g_key("fn", p_name);
let v6302 = rt_lookup(p_t, v6301);
let v6303 = v6302;
rt_put(p_t, "return", v6303);
let v6304 = g_fresh(p_t);
rt_put(p_t, "scope", v6304);
let v6305 = 0n;
let v6306 = g_key("param", p_name);
let v6307 = v6306;
let v6308 = g_key("async", p_name);
let v6309 = rt_lookup(p_t, v6308);
let v6310 = v6309;
rt_put(p_t, "suspends", v6310);
let v6311 = g_x64(p_t);
if (v6311) {
if (!rt_eq(v6303, "Unit")) {
let v6314 = module_fn_24(p_t, v6303);
}
module_fn_33(p_t, p_name);
}
let v6315 = g_key("symbol", p_name);
let v6316 = rt_lookup(p_t, v6315);
let v6317 = rt_concat("Frame_", v6316);
let v6318 = v6317;
let v6319 = g_key("symbol", p_name);
let v6320 = rt_lookup(p_t, v6319);
let v6321 = rt_concat("resume_", v6320);
let v6322 = v6321;
let v6323 = g_inFrame(p_t);
if (v6323) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v6325 = g_cat("static void ", v6322, "(Future self) {");
g_emit(p_t, v6325);
let v6326 = rt_concat(v6318, " *f = self->frame; (void)f;");
g_emit(p_t, v6326);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v6328 = g_key("header", p_name);
let v6329 = rt_lookup(p_t, v6328);
let v6330 = rt_concat(v6329, " {");
g_emit(p_t, v6330);
if (!rt_eq(v6310, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v6332 = g_native(p_t);
if (v6332) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v6334 = rt_digits(v6305);
let v6335 = g_key(v6307, v6334);
let v6336 = rt_lookup(p_t, v6335);
if (!(!rt_eq(v6336, ""))) break;
let v6338 = rt_digits(v6305);
let v6339 = g_key(v6307, v6338);
let v6340 = rt_lookup(p_t, v6339);
let v6341 = v6340;
let v6342 = g_parameterKind(p_t, p_name, v6305);
let v6343 = v6342;
let v6344 = rt_concat("p_", v6341);
let v6345 = v6344;
let v6346 = g_localSlot(p_t, v6343, v6345);
let v6347 = v6346;
let v6348 = g_x64(p_t);
if (v6348) {
let v6350 = module_fn_25(p_t, v6343);
v6347 = v6350;
let v6351 = rt_hasKey(p_t, "wasm");
if ((!v6351)) {
let v6353 = module_fn_26(p_t, v6305);
module_fn_21(p_t, v6347, v6353, false);
}
}
let v6354 = g_inFrame(p_t);
if (v6354) {
let v6356 = rt_lookup(p_t, "initSlots");
let v6357 = g_cat(v6347, " = ", v6345);
let v6358 = g_cat(v6356, v6357, "; ");
rt_put(p_t, "initSlots", v6358);
}
g_bind(p_t, v6341, v6343, v6347, false);
g_root(p_t, v6343, v6347);
let v6359 = rt_add(v6305, 1n);
v6305 = v6359;
}
let v6360 = g_native(p_t);
if (v6360) {
g_emit(p_t, "rt_collect();");
}
let v6362 = g_x64(p_t);
let v6363 = v6362;
if (v6363) {
let v6364 = rt_hasKey(p_t, "wasm");
v6363 = (!v6364); }
if (v6363) {
module_fn_36(p_t, v6305);
}
let v6366 = g_block(p_t);
let v6367 = v6366;
let v6368 = !rt_eq(v6303, "Unit");
if (v6368) {
v6368 = (!v6367); }
if (v6368) {
let v6370 = rt_concat("missing return in ", p_name);
g_error(p_t, v6370);
}
if ((!v6367)) {
let v6372 = g_inFrame(p_t);
if (v6372) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v6375 = g_x64(p_t);
if (v6375) {
if ((!v6367)) {
module_fn_38(p_t, "");
}
module_fn_39(p_t);
}
let v6378 = g_inFrame(p_t);
if (v6378) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v6310, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v6381 = g_inFrame(p_t);
let v6382 = v6381;
if (v6382) {
let v6383 = g_parsingTemplate(p_t);
v6382 = (!v6383); }
if (v6382) {
g_taskConstructor(p_t, p_name, v6318, v6322);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v6387 = rt_concat(p_name, "Host");
let v6388 = rt_lookup(p_t, v6387);
if (rt_eq(v6388, "")) {
return "";
}
let v6390 = g_cat("selfhost/", p_name, p_suffix);
let v6391 = rt_resource(v6390);
let v6392 = rt_concat("\n", v6391);
return v6392;
}
function g_extensions(p_t, p_suffix) {
let v6395 = g_extension(p_t, "streams", p_suffix);
let v6396 = g_extension(p_t, "sqlite", p_suffix);
let v6397 = g_extension(p_t, "network", p_suffix);
let v6398 = g_cat(v6395, v6396, v6397);
let v6399 = v6398;
let v6400 = g_extension(p_t, "server", p_suffix);
let v6401 = v6400;
if (!rt_eq(v6401, "")) {
let v6403 = rt_concat("selfhost/channels", p_suffix);
let v6404 = rt_resource(v6403);
let v6405 = g_cat(v6401, "\n", v6404);
v6401 = v6405;
}
let v6406 = g_extension(p_t, "parallel", p_suffix);
let v6407 = g_extension(p_t, "redis", p_suffix);
let v6408 = rt_concat(v6406, v6407);
let v6409 = v6408;
let v6410 = g_extension(p_t, "download", p_suffix);
let v6411 = g_cat(v6399, v6409, v6410);
let v6412 = g_extension(p_t, "scheduler", p_suffix);
let v6413 = g_cat(v6411, v6401, v6412);
return v6413;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug, p_t) {
if (p_debug) {
rt_put(p_t, "debugFile", p_file);
}
if (rt_eq(p_mode, "--wasm")) {
module_fn_155(p_t);
}
let v6418 = rt_eq(p_mode, "--asm-x64-linux");
if (!v6418) {
let v6419 = g_directTarget(p_mode);
v6418 = v6419; }
if (v6418) {
rt_put(p_t, "machine", "yes");
}
let v6421 = g_directTarget(p_mode);
if (v6421) {
let v6423 = rt_eq(p_mode, "--linux-arm64");
if (!v6423) {
v6423 = rt_eq(p_mode, "--windows-arm64"); }
let v6424 = v6423;
if (!v6424) {
v6424 = rt_eq(p_mode, "--macos-arm64"); }
if (v6424) {
rt_put(p_t, "arm", "yes");
}
let v6426 = rt_eq(p_mode, "--macos-x64");
if (!v6426) {
v6426 = rt_eq(p_mode, "--macos-arm64"); }
if (v6426) {
rt_put(p_t, "darwin", "yes");
}
let v6428 = rt_hasKey(p_t, "arm");
let v6429 = v6428;
if (!v6429) {
let v6430 = rt_hasKey(p_t, "darwin");
v6429 = v6430; }
if (v6429) {
rt_put(p_t, "freestanding", "yes");
}
rt_put(p_t, "imageOS", p_mode);
rt_put(p_t, "image", "yes");
module_fn_89(p_t);
}
rt_put(p_t, "counter", "0");
let v6432 = rt_eq(p_mode, "--web");
let v6433 = rt_eq(p_mode, "--c");
if (!v6433) {
v6433 = rt_eq(p_mode, "--native"); }
let v6434 = v6433;
if (v6434) {
rt_put(p_t, "native", "yes");
}
if (v6432) {
rt_put(p_t, "web", "yes");
}
rt_put(p_t, "nextToken", "5");
g_lex(p_t, p_file, p_source);
let v6437 = g_peek(p_t);
let v6438 = v6437;
let v6439 = !rt_eq(v6438, "");
if (v6439) {
v6439 = !rt_eq(v6438, "enum"); }
let v6440 = v6439;
if (v6440) {
v6440 = !rt_eq(v6438, "async"); }
let v6441 = v6440;
if (v6441) {
v6441 = !rt_eq(v6438, "fn"); }
let v6442 = v6441;
if (v6442) {
v6442 = !rt_eq(v6438, "mod"); }
let v6443 = v6442;
if (v6443) {
v6443 = !rt_eq(v6438, "struct"); }
let v6444 = v6443;
if (v6444) {
v6444 = !rt_eq(v6438, "interface"); }
let v6445 = v6444;
if (v6445) {
v6445 = !rt_eq(v6438, "impl"); }
if (v6445) {
rt_put(p_t, "0", "fn");
rt_put(p_t, "1", "main");
rt_put(p_t, "2", "(");
rt_put(p_t, "3", ")");
rt_put(p_t, "4", "{");
let v6447 = rt_lookup(p_t, "nextToken");
let v6448 = v6447;
let v6449 = rt_number(v6448);
let v6450 = rt_sub(v6449, 1n);
let v6451 = rt_digits(v6450);
let v6452 = v6451;
rt_put(p_t, v6452, "}");
let v6453 = rt_concat("@", v6448);
let v6454 = rt_concat("@", v6452);
let v6455 = rt_lookup(p_t, v6454);
rt_put(p_t, v6453, v6455);
let v6456 = rt_number(v6448);
let v6457 = rt_add(v6456, 1n);
let v6458 = rt_digits(v6457);
rt_put(p_t, "nextToken", v6458);
rt_put(p_t, "pos", "0");
}
g_library(p_t);
let v6459 = g_scan(p_t, p_file, "", 0n, false);
let v6460 = v6459;
let v6461 = rt_hasKey(p_t, "imports");
if (v6461) {
let v6463 = rt_lookup(p_t, "imports");
g_lex(p_t, p_file, v6463);
let v6464 = g_scan(p_t, p_file, "", v6460, false);
v6460 = v6464;
}
let v6465 = rt_hasKey(p_t, "assets");
if (v6465) {
let v6467 = rt_lookup(p_t, "assets");
let v6468 = g_cat("mod assets {\n", v6467, "}");
g_lex(p_t, "<embedded assets>", v6468);
let v6469 = g_scan(p_t, "<embedded assets>", "", v6460, false);
v6460 = v6469;
}
let v6470 = g_standardLibrary(p_t, v6460);
let v6471 = v6470;
let v6472 = rt_lookup(p_t, "fn:main");
let v6473 = !rt_eq(v6472, "Unit");
if (!v6473) {
let v6474 = rt_lookup(p_t, "params:main");
v6473 = !rt_eq(v6474, ""); }
if (v6473) {
g_error(p_t, "expected fn main()");
}
let v6476 = 0n;
let v6477 = rt_digits(v6471);
rt_put(p_t, "count", v6477);
while (true) {
let v6478 = rt_lookup(p_t, "count");
let v6479 = rt_number(v6478);
if (!((v6476<v6479))) break;
let v6481 = rt_digits(v6476);
let v6482 = g_key("function", v6481);
let v6483 = rt_lookup(p_t, v6482);
let v6484 = v6483;
g_body(p_t, v6484);
let v6485 = rt_add(v6476, 1n);
v6476 = v6485;
}
if (rt_eq(p_mode, "--wasm")) {
let v6487 = module_fn_167(p_t);
return v6487;
}
let v6488 = rt_hasKey(p_t, "freestanding");
if (v6488) {
let v6490 = module_fn_143(p_t);
return v6490;
}
let v6491 = module_fn_12(p_t);
if (v6491) {
let v6493 = module_fn_92(p_t);
return v6493;
}
let v6494 = g_x64(p_t);
if (v6494) {
let v6496 = rt_finish(p_t);
let v6497 = rt_concat(v6496, ".section .note.GNU-stack,\"\",@progbits\n");
return v6497;
}
let v6498 = "g_main();";
let v6499 = rt_lookup(p_t, "schedulerHost");
if (!rt_eq(v6499, "")) {
let v6501 = rt_concat(v6498, " rt_dispatch();");
v6498 = v6501;
}
if (v6434) {
let v6503 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v6498, " return 0; }");
g_emit(p_t, v6503);
let v6504 = rt_lookup(p_t, "types");
let v6505 = rt_lookup(p_t, "prototypes");
let v6506 = rt_concat(v6504, v6505);
let v6507 = v6506;
let v6508 = rt_resource("selfhost/runtime.c");
let v6509 = v6508;
let v6510 = rt_lookup(p_t, "io");
if (rt_eq(v6510, "yes")) {
let v6512 = rt_resource("selfhost/io.c");
let v6513 = g_cat(v6509, "\n", v6512);
v6509 = v6513;
}
let v6514 = rt_lookup(p_t, "serverHost");
let v6515 = !rt_eq(v6514, "");
if (!v6515) {
let v6516 = rt_lookup(p_t, "redisHost");
v6515 = !rt_eq(v6516, ""); }
if (v6515) {
let v6518 = rt_concat("#define GRAN_SERVER 1\n", v6509);
v6509 = v6518;
}
let v6519 = g_extensions(p_t, ".c");
let v6520 = rt_concat(v6509, v6519);
let v6521 = rt_finish(p_t);
let v6522 = rt_concat(v6507, v6521);
let v6523 = g_cat(v6520, "\n", v6522);
return v6523;
}
let v6524 = rt_resource("granlang/core.js");
let v6525 = rt_resource("selfhost/values.js");
let v6526 = g_cat(v6524, "\n", v6525);
let v6527 = v6526;
if (v6432) {
let v6529 = "";
if (!rt_eq(p_css, "")) {
let v6531 = rt_readText(p_css);
v6529 = v6531;
}
let v6532 = rt_lookup(p_t, "fn:update");
let v6533 = !rt_eq(v6532, "Unit");
if (!v6533) {
let v6534 = rt_lookup(p_t, "params:update");
v6533 = !rt_eq(v6534, "Str:Str:"); }
if (v6533) {
g_error(p_t, "web target requires fn update(action: String, value: String)");
}
let v6536 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v6537 = g_cat(v6536, v6529, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v6538 = v6537;
let v6539 = rt_resource("granlang/browser.js");
let v6540 = rt_resource("selfhost/wire.js");
let v6541 = g_cat(v6539, "\n", v6540);
let v6542 = g_cat(v6527, "\n", v6541);
let v6543 = v6542;
let v6544 = g_cat(v6538, v6543, "\n");
let v6545 = rt_finish(p_t);
let v6546 = g_cat(v6544, v6545, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v6546;
}
let v6547 = rt_concat("reset(); ", v6498);
g_emit(p_t, v6547);
let v6548 = rt_resource("selfhost/node.js");
let v6549 = v6548;
if (p_debug) {
let v6551 = rt_resource("selfhost/debug.js");
let v6552 = g_cat(v6549, "\n", v6551);
v6549 = v6552;
}
let v6553 = rt_lookup(p_t, "io");
if (rt_eq(v6553, "yes")) {
let v6555 = rt_resource("selfhost/io.js");
let v6556 = g_cat(v6549, "\n", v6555);
v6549 = v6556;
}
let v6557 = g_cat("\"use strict\";\n", v6527, "\n");
let v6558 = g_extensions(p_t, ".js");
let v6559 = rt_concat(v6549, v6558);
let v6560 = rt_finish(p_t);
let v6561 = rt_concat("\n", v6560);
let v6562 = g_cat(v6557, v6559, v6561);
return v6562;
}
function g_embedded(p_out, p_text) {
let v6565 = 0n;
let v6566 = 0n;
while (true) {
let v6567 = rt_bytes(p_text);
if (!((v6565<v6567))) break;
let v6569 = rt_byteAt(p_text, v6565);
let v6570 = v6569;
let v6571 = (v6570==34n);
if (!v6571) {
v6571 = (v6570==92n); }
let v6572 = v6571;
if (!v6572) {
v6572 = (v6570<32n); }
if (v6572) {
let v6574 = rt_cut(p_text, v6566, v6565);
rt_pushText(p_out, v6574);
if ((v6570==34n)) {
rt_pushText(p_out, "\\\"");
}
else {
if ((v6570==92n)) {
rt_pushText(p_out, "\\\\");
}
else {
if ((v6570==10n)) {
rt_pushText(p_out, "\\n");
}
else {
if ((v6570==13n)) {
rt_pushText(p_out, "\\r");
}
else {
if ((v6570==9n)) {
rt_pushText(p_out, "\\t");
}
else {
rt_fail("unsupported control character in embedded text");
}
}
}
}
}
let v6581 = rt_add(v6565, 1n);
v6566 = v6581;
}
let v6582 = rt_add(v6565, 1n);
v6565 = v6582;
}
let v6583 = rt_cut(p_text, v6566, v6565);
rt_pushText(p_out, v6583);
rt_pushText(p_out, "\"; }\n");
}
function g_fullstack(p_dir) {
let v6586 = rt_concat(p_dir, "/shared.gran");
let v6587 = rt_readText(v6586);
let v6588 = rt_concat(v6587, "\n");
let v6589 = v6588;
let v6590 = rt_concat(p_dir, "/client.gran");
let v6591 = v6590;
let v6592 = rt_concat(p_dir, "/client.css");
let v6593 = rt_readText(v6591);
let v6594 = rt_concat(v6589, v6593);
let v6595 = rt_dictionary();
let v6596 = g_compile(v6591, "--web", v6592, v6594, false, v6595);
let v6597 = v6596;
let v6598 = rt_dictionary();
let v6599 = v6598;
rt_pushText(v6599, v6589);
rt_pushText(v6599, "fn clientPage() -> Str { return \"");
g_embedded(v6599, v6597);
let v6600 = rt_concat(p_dir, "/portable.gran");
let v6601 = rt_readText(v6600);
rt_pushText(v6599, v6601);
let v6602 = rt_finish(v6599);
return v6602;
}
function g_projectTests(p_dir, p_nativeTests) {
let v6605 = "--js";
let v6606 = rt_independent();
if (v6606) {
let v6608 = rt_machineTarget();
v6605 = v6608;
}
else {
if (p_nativeTests) {
v6605 = "--native";
}
}
let v6610 = 0n;
let v6611 = rt_hostEnter(p_dir);
module_fn_94(v6611);
let v6612 = module_fn_108(".", "test");
let v6613 = v6612;
let v6614 = module_fn_96("tests");
let v6615 = v6614;
let v6616 = 0n;
let v6617 = 0n;
while (true) {
let v6618 = rt_lookup(v6615, "length");
let v6619 = rt_number(v6618);
if (!((v6617<v6619))) break;
let v6621 = rt_digits(v6617);
let v6622 = rt_lookup(v6615, v6621);
let v6623 = v6622;
let v6624 = module_fn_98(v6623);
if (v6624) {
let v6626 = rt_dictionary();
let v6627 = v6626;
let v6628 = rt_readText(v6623);
let v6629 = v6628;
let v6630 = module_fn_110(v6627, v6613);
rt_put(v6627, "imports", v6630);
rt_put(v6627, "testEntry", v6623);
let v6631 = rt_runtimeFree();
if (v6631) {
rt_put(v6627, "freestanding", "yes");
}
let v6633 = g_standaloneDriver();
if (v6633) {
rt_put(v6627, "standalone", "yes");
}
let v6635 = rt_concat("RUN ", v6623);
rt_printStr(v6635);
let v6636 = g_compile(v6623, v6605, "", v6629, false, v6627);
let v6637 = v6636;
let v6638 = rt_hostRunTest(v6637, v6605);
if ((v6638==0n)) {
let v6640 = rt_concat("PASS ", v6623);
rt_printStr(v6640);
}
else {
let v6642 = rt_add(v6610, 1n);
v6610 = v6642;
let v6643 = rt_concat("FAIL ", v6623);
rt_hostError(v6643);
}
let v6644 = rt_add(v6616, 1n);
v6616 = v6644;
}
let v6645 = rt_add(v6617, 1n);
v6617 = v6645;
}
if ((v6616==0n)) {
rt_fail("no GRAN test programs");
}
if ((v6610>0n)) {
let v6648 = rt_digits(v6610);
let v6649 = rt_digits(v6616);
let v6650 = rt_concat(v6649, " failed");
let v6651 = g_cat(v6648, " of ", v6650);
rt_fail(v6651);
}
}
function g_main() {
let v6654 = rt_argument(1n);
let v6655 = v6654;
if (rt_eq(v6655, "--version")) {
let v6657 = g_standaloneDriver();
if (v6657) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (standalone)");
}
else {
let v6659 = rt_runtimeFree();
if (v6659) {
rt_printStr("GRAN self-hosted 1.0.0-testing.0 (freestanding)");
}
else {
rt_printStr("GRAN self-hosted 1.0.0-testing.0");
}
}
return;
}
let v6662 = rt_eq(v6655, "--help");
if (!v6662) {
v6662 = rt_eq(v6655, ""); }
if (v6662) {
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
let v6664 = rt_runtimeFree();
if (v6664) {
rt_printStr("gran build [--native|--web|TARGET] FILE.gran -o OUTPUT");
}
else {
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
}
return;
}
if (rt_eq(v6655, "rebuild")) {
let v6668 = 2n;
let v6669 = "";
let v6670 = g_standaloneDriver();
let v6671 = v6670;
let v6672 = rt_argument(v6668);
if (rt_eq(v6672, "--standalone")) {
v6671 = true;
let v6674 = rt_add(v6668, 1n);
v6668 = v6674;
}
let v6675 = rt_argument(v6668);
if (rt_eq(v6675, "--from")) {
let v6677 = rt_add(v6668, 1n);
let v6678 = rt_argument(v6677);
v6669 = v6678;
if (rt_eq(v6669, "")) {
rt_fail("--from requires a trusted source directory");
}
let v6680 = rt_add(v6668, 2n);
v6668 = v6680;
}
let v6681 = rt_argument(v6668);
let v6682 = !rt_eq(v6681, "-o");
if (!v6682) {
let v6683 = rt_add(v6668, 1n);
let v6684 = rt_argument(v6683);
v6682 = rt_eq(v6684, ""); }
let v6685 = v6682;
if (!v6685) {
let v6686 = rt_add(v6668, 2n);
let v6687 = rt_argument(v6686);
v6685 = !rt_eq(v6687, ""); }
if (v6685) {
rt_fail("usage: gran rebuild [--standalone] [--from TRUSTED_CHECKOUT] -o OUTPUT");
}
let v6689 = rt_machineTarget();
let v6690 = v6689;
if (rt_eq(v6690, "")) {
rt_fail("rebuild requires a native desktop target");
}
let v6692 = rt_dictionary();
let v6693 = v6692;
rt_put(v6693, "freestanding", "yes");
rt_put(v6693, "compilerSources", "yes");
if (v6671) {
rt_put(v6693, "standalone", "yes");
}
rt_put(v6693, "sourceRoot", v6669);
let v6695 = "selfhost/compiler.gran";
let v6696 = rt_add(v6668, 1n);
let v6697 = rt_argument(v6696);
let v6698 = g_kit(v6693, v6695);
let v6699 = g_compile(v6695, v6690, "", v6698, false, v6693);
rt_saveHex(v6697, v6699);
return;
}
let v6700 = rt_eq(v6655, "init");
if (!v6700) {
v6700 = rt_eq(v6655, "lock"); }
let v6701 = v6700;
if (!v6701) {
v6701 = rt_eq(v6655, "fetch"); }
let v6702 = v6701;
if (!v6702) {
v6702 = rt_eq(v6655, "test"); }
if (v6702) {
let v6704 = rt_argument(2n);
let v6705 = v6704;
if (rt_eq(v6705, "")) {
v6705 = ".";
}
let v6707 = rt_eq(v6655, "fetch");
if (v6707) {
let v6708 = rt_eq(v6705, "--from");
if (!v6708) {
let v6709 = rt_argument(3n);
v6708 = rt_eq(v6709, "--from"); }
v6707 = v6708; }
if (v6707) {
let v6711 = 3n;
if (rt_eq(v6705, "--from")) {
v6705 = ".";
v6711 = 2n;
}
let v6713 = rt_add(v6711, 1n);
let v6714 = rt_argument(v6713);
let v6715 = v6714;
let v6716 = rt_eq(v6715, "");
if (!v6716) {
let v6717 = rt_add(v6711, 2n);
let v6718 = rt_argument(v6717);
v6716 = !rt_eq(v6718, ""); }
let v6719 = v6716;
if (!v6719) {
let v6720 = rt_hostKind(v6715);
v6719 = !rt_eq(v6720, "dir"); }
if (v6719) {
rt_fail("usage: gran fetch [DIR] --from PACKAGE_DIRECTORY");
}
let v6722 = module_fn_109(v6705, v6655, v6715);
let v6723 = v6722;
return;
}
let v6724 = rt_eq(v6655, "test");
if (v6724) {
v6724 = rt_eq(v6705, "--native"); }
let v6725 = v6724;
if (v6725) {
let v6726 = rt_argument(3n);
v6725 = rt_eq(v6726, ""); }
if (v6725) {
g_projectTests(".", true);
return;
}
let v6728 = rt_argument(3n);
let v6729 = !rt_eq(v6728, "");
if (v6729) {
let v6730 = rt_eq(v6655, "test");
if (v6730) {
let v6731 = rt_argument(3n);
v6730 = rt_eq(v6731, "--native"); }
let v6732 = v6730;
if (v6732) {
let v6733 = rt_argument(4n);
v6732 = rt_eq(v6733, ""); }
v6729 = (!v6732); }
if (v6729) {
rt_fail("unexpected project arguments");
}
if (rt_eq(v6655, "test")) {
let v6736 = rt_argument(3n);
g_projectTests(v6705, rt_eq(v6736, "--native"));
return;
}
if (rt_eq(v6655, "init")) {
module_fn_101(v6705);
}
let v6738 = module_fn_108(v6705, v6655);
let v6739 = v6738;
return;
}
let v6740 = !rt_eq(v6655, "build");
if (v6740) {
v6740 = !rt_eq(v6655, "check"); }
let v6741 = v6740;
if (v6741) {
v6741 = !rt_eq(v6655, "run"); }
let v6742 = v6741;
if (v6742) {
v6742 = !rt_eq(v6655, "debug"); }
if (v6742) {
rt_fail("expected build, check or run (use --help)");
}
let v6744 = "--js";
let v6745 = rt_independent();
let v6746 = v6745;
if (v6746) {
v6746 = !rt_eq(v6655, "debug"); }
if (v6746) {
let v6748 = rt_machineTarget();
v6744 = v6748;
}
let v6749 = "";
let v6750 = "";
let v6751 = "";
let v6752 = false;
let v6753 = false;
let v6754 = false;
let v6755 = g_standaloneDriver();
let v6756 = v6755;
let v6757 = false;
let v6758 = rt_dictionary();
let v6759 = v6758;
let v6760 = 2n;
while (true) {
let v6761 = rt_argument(v6760);
if (!(!rt_eq(v6761, ""))) break;
let v6763 = rt_argument(v6760);
let v6764 = v6763;
let v6765 = rt_eq(v6764, "--wasm");
if (!v6765) {
v6765 = rt_eq(v6764, "--web"); }
let v6766 = v6765;
if (!v6766) {
v6766 = rt_eq(v6764, "--js"); }
let v6767 = v6766;
if (!v6767) {
v6767 = rt_eq(v6764, "--native"); }
let v6768 = v6767;
if (!v6768) {
v6768 = rt_eq(v6764, "--c"); }
let v6769 = v6768;
if (!v6769) {
v6769 = rt_eq(v6764, "--elf-x64-linux"); }
let v6770 = v6769;
if (!v6770) {
v6770 = rt_eq(v6764, "--asm-x64-linux"); }
let v6771 = v6770;
if (!v6771) {
let v6772 = g_directTarget(v6764);
v6771 = v6772; }
if (v6771) {
let v6774 = rt_eq(v6764, "--wasm");
if (v6774) {
v6774 = rt_eq(v6655, "run"); }
if (v6774) {
rt_fail("gran run --wasm is unsupported. Use gran build --wasm or the worker host in wasm/index.mjs");
}
let v6776 = v6757;
if (v6776) {
v6776 = !rt_eq(v6744, v6764); }
let v6777 = v6776;
if (v6777) {
let v6778 = rt_eq(v6744, "--wasm");
if (!v6778) {
v6778 = rt_eq(v6764, "--wasm"); }
v6777 = v6778; }
if (v6777) {
rt_fail("--wasm cannot be combined with another target");
}
v6744 = v6764;
v6757 = true;
}
else {
if (rt_eq(v6764, "--standalone")) {
v6756 = true;
v6754 = true;
}
else {
if (rt_eq(v6764, "--freestanding")) {
v6754 = true;
}
else {
if (rt_eq(v6764, "--embed")) {
let v6783 = rt_add(v6760, 1n);
let v6784 = rt_argument(v6783);
let v6785 = v6784;
let v6786 = rt_add(v6760, 2n);
let v6787 = rt_argument(v6786);
let v6788 = v6787;
let v6789 = module_fn_99(v6785);
let v6790 = (!v6789);
if (!v6790) {
v6790 = rt_eq(v6788, ""); }
if (v6790) {
rt_fail("--embed requires NAME FILE");
}
let v6792 = rt_hasKey(v6759, v6785);
if (v6792) {
let v6794 = rt_concat("duplicate asset ", v6785);
rt_fail(v6794);
}
rt_put(v6759, v6785, v6788);
let v6795 = g_cat("fn ", v6785, "() -> Str { return \"");
rt_pushText(v6759, v6795);
let v6796 = rt_hostReadSmall(v6788);
g_embedded(v6759, v6796);
let v6797 = rt_add(v6760, 2n);
v6760 = v6797;
}
else {
if (rt_eq(v6764, "--fullstack")) {
v6753 = true;
}
else {
if (rt_eq(v6764, "--stdin")) {
v6752 = true;
}
else {
if (rt_eq(v6764, "-o")) {
let v6801 = rt_add(v6760, 1n);
v6760 = v6801;
let v6802 = rt_argument(v6760);
v6750 = v6802;
if (rt_eq(v6750, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v6764, "--css")) {
let v6805 = rt_add(v6760, 1n);
v6760 = v6805;
let v6806 = rt_argument(v6760);
v6751 = v6806;
if (rt_eq(v6751, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v6808 = rt_eq(v6749, "");
if (v6808) {
let v6809 = rt_byteAt(v6764, 0n);
v6808 = (v6809!=45n); }
if (v6808) {
v6749 = v6764;
}
else {
let v6812 = rt_concat("unexpected argument ", v6764);
rt_fail(v6812);
}
}
}
}
}
}
}
}
}
let v6813 = rt_add(v6760, 1n);
v6760 = v6813;
}
let v6814 = rt_eq(v6749, "");
if (v6814) {
v6814 = (!v6752); }
let v6815 = v6814;
if (v6815) {
v6815 = (!v6753); }
let v6816 = v6815;
if (v6816) {
let v6817 = rt_hostKind("gran.json");
v6816 = rt_eq(v6817, "file"); }
if (v6816) {
v6749 = ".";
}
if (rt_eq(v6749, "")) {
rt_fail("missing source path");
}
let v6820 = rt_eq(v6744, "--wasm");
if (v6820) {
let v6821 = v6753;
if (!v6821) {
let v6822 = rt_hostKind(v6749);
v6821 = rt_eq(v6822, "dir"); }
v6820 = v6821; }
if (v6820) {
rt_fail("wasm needs a single source file");
}
let v6824 = v6754;
if (v6824) {
let v6825 = rt_eq(v6744, "--native");
if (!v6825) {
v6825 = (!v6757); }
v6824 = v6825; }
let v6826 = v6824;
if (!v6826) {
let v6827 = rt_independent();
let v6828 = v6827;
if (v6828) {
v6828 = rt_eq(v6744, "--native"); }
v6826 = v6828; }
if (v6826) {
let v6830 = rt_machineTarget();
v6744 = v6830;
}
let v6831 = rt_runtimeFree();
let v6832 = v6831;
if (v6832) {
let v6833 = rt_eq(v6744, "--js");
if (!v6833) {
v6833 = rt_eq(v6744, "--c"); }
let v6834 = v6833;
if (!v6834) {
v6834 = rt_eq(v6655, "debug"); }
v6832 = v6834; }
if (v6832) {
rt_fail("this target requires the hosted compiler");
}
let v6836 = v6754;
if (v6836) {
let v6837 = g_directTarget(v6744);
v6836 = (!v6837); }
if (v6836) {
rt_fail("--freestanding needs a native desktop target");
}
let v6839 = !rt_eq(v6751, "");
if (v6839) {
v6839 = !rt_eq(v6744, "--web"); }
if (v6839) {
rt_fail("--css needs --web");
}
let v6841 = rt_eq(v6655, "build");
if (v6841) {
v6841 = rt_eq(v6750, ""); }
if (v6841) {
rt_fail("build requires -o OUTPUT");
}
let v6843 = !rt_eq(v6655, "build");
if (v6843) {
v6843 = !rt_eq(v6750, ""); }
if (v6843) {
rt_fail("-o requires build");
}
let v6845 = rt_eq(v6655, "run");
if (v6845) {
v6845 = !rt_eq(v6744, "--js"); }
let v6846 = v6845;
if (v6846) {
let v6847 = rt_machineTarget();
v6846 = !rt_eq(v6744, v6847); }
if (v6846) {
rt_fail("run requires JS or the current native platform");
}
let v6849 = rt_eq(v6655, "debug");
if (v6849) {
v6849 = !rt_eq(v6744, "--js"); }
if (v6849) {
rt_fail("debug uses JS");
}
let v6851 = "";
let v6852 = rt_dictionary();
let v6853 = v6852;
let v6854 = v6754;
if (!v6854) {
let v6855 = rt_runtimeFree();
let v6856 = v6855;
if (v6856) {
let v6857 = g_directTarget(v6744);
v6856 = v6857; }
v6854 = v6856; }
if (v6854) {
rt_put(v6853, "freestanding", "yes");
}
if (v6756) {
rt_put(v6853, "standalone", "yes");
}
let v6860 = rt_finish(v6759);
let v6861 = v6860;
if (!rt_eq(v6861, "")) {
let v6863 = v6752;
if (!v6863) {
v6863 = rt_eq(v6744, "--wasm"); }
let v6864 = v6863;
if (!v6864) {
v6864 = rt_eq(v6744, "--web"); }
let v6865 = v6864;
if (!v6865) {
v6865 = rt_eq(v6744, "--elf-x64-linux"); }
if (v6865) {
rt_fail("incompatible --embed target");
}
rt_put(v6853, "assets", v6861);
}
if (v6753) {
let v6868 = v6752;
if (!v6868) {
v6868 = !rt_eq(v6751, ""); }
let v6869 = v6868;
if (!v6869) {
v6869 = rt_eq(v6744, "--web"); }
let v6870 = v6869;
if (!v6870) {
v6870 = rt_eq(v6655, "debug"); }
if (v6870) {
rt_fail("incompatible full-stack flags");
}
let v6872 = g_fullstack(v6749);
v6851 = v6872;
let v6873 = rt_concat(v6749, "/portable.gran");
v6749 = v6873;
}
else {
if (v6752) {
if (!rt_eq(v6655, "check")) {
rt_fail("--stdin requires check");
}
let v6876 = rt_hostRead(v6853, "", true);
v6851 = v6876;
let v6877 = rt_hasKey(v6853, "error");
if (v6877) {
let v6879 = rt_lookup(v6853, "error");
rt_fail(v6879);
}
}
else {
let v6880 = rt_hostKind(v6749);
if (rt_eq(v6880, "dir")) {
if (rt_eq(v6744, "--elf-x64-linux")) {
rt_fail("ELF subset requires a single file");
}
let v6883 = module_fn_108(v6749, v6655);
let v6884 = v6883;
let v6885 = rt_concat(v6749, "/main.gran");
v6749 = v6885;
let v6886 = rt_readText(v6749);
v6851 = v6886;
let v6887 = module_fn_110(v6853, v6884);
rt_put(v6853, "imports", v6887);
}
else {
let v6889 = rt_readText(v6749);
v6851 = v6889;
}
}
}
let v6890 = g_compile(v6749, v6744, v6751, v6851, rt_eq(v6655, "debug"), v6853);
let v6891 = v6890;
if (rt_eq(v6744, "--elf-x64-linux")) {
module_fn_11(v6749, v6851, v6750);
return;
}
if (rt_eq(v6655, "check")) {
return;
}
if (rt_eq(v6744, "--wasm")) {
rt_saveHex(v6750, v6891);
return;
}
let v6895 = g_directTarget(v6744);
if (v6895) {
if (rt_eq(v6655, "run")) {
rt_runImage(v6891);
}
else {
rt_saveHex(v6750, v6891);
}
return;
}
let v6899 = rt_eq(v6655, "run");
if (v6899) {
v6899 = rt_eq(v6744, "--native"); }
if (v6899) {
rt_runImage(v6891);
return;
}
let v6901 = rt_eq(v6655, "run");
if (!v6901) {
v6901 = rt_eq(v6655, "debug"); }
if (v6901) {
rt_executeJS(v6891);
return;
}
if (rt_eq(v6744, "--native")) {
rt_linkNative(v6750, v6891);
}
else {
rt_saveText(v6750, v6891);
}
}
function module_fn_260(p_id, p_suffix) {
let v6907 = rt_digits(p_id);
let v6908 = rt_concat(v6907, ":");
let v6909 = rt_concat(v6908, p_suffix);
return v6909;
}
function module_fn_261(p_doc, p_id) {
let v6912 = module_fn_260(p_id, "kind");
let v6913 = rt_lookup(p_doc, v6912);
return v6913;
}
function module_fn_262(p_doc, p_id) {
let v6916 = module_fn_260(p_id, "value");
let v6917 = rt_lookup(p_doc, v6916);
return v6917;
}
function module_fn_263(p_doc, p_id) {
let v6920 = module_fn_260(p_id, "size");
let v6921 = rt_lookup(p_doc, v6920);
let v6922 = v6921;
if (rt_eq(v6922, "")) {
return 0n;
}
let v6924 = rt_number(v6922);
return v6924;
}
function module_fn_264(p_doc, p_id, p_index) {
let v6927 = (p_index<0n);
if (!v6927) {
let v6928 = module_fn_263(p_doc, p_id);
v6927 = (p_index>=v6928); }
if (v6927) {
let v6930 = rt_neg(1n);
return v6930;
}
let v6931 = rt_digits(p_index);
let v6932 = module_fn_260(p_id, v6931);
let v6933 = rt_lookup(p_doc, v6932);
let v6934 = rt_number(v6933);
return v6934;
}
function module_fn_265(p_doc, p_id, p_index) {
let v6937 = module_fn_264(p_doc, p_id, p_index);
let v6938 = module_fn_260(v6937, "key");
let v6939 = rt_lookup(p_doc, v6938);
return v6939;
}
function module_fn_266(p_doc, p_id, p_key) {
let v6942 = rt_concat(":", p_key);
let v6943 = module_fn_260(p_id, v6942);
let v6944 = rt_lookup(p_doc, v6943);
let v6945 = v6944;
if (rt_eq(v6945, "")) {
let v6947 = rt_neg(1n);
return v6947;
}
let v6948 = rt_number(v6945);
return v6948;
}
function module_fn_267(p_s, p_i, p_message) {
let v6951 = 1n;
let v6952 = 1n;
let v6953 = 0n;
while (true) {
if (!((v6953<p_i))) break;
let v6955 = rt_byteAt(p_s, v6953);
let v6956 = v6955;
let v6957 = (v6956==13n);
if (!v6957) {
v6957 = (v6956==10n); }
if (v6957) {
let v6959 = (v6956!=10n);
if (!v6959) {
let v6960 = rt_sub(v6953, 1n);
let v6961 = rt_byteAt(p_s, v6960);
v6959 = (v6961!=13n); }
if (v6959) {
let v6963 = rt_add(v6951, 1n);
v6951 = v6963;
}
v6952 = 1n;
}
else {
let v6965 = rt_add(v6952, 1n);
v6952 = v6965;
}
let v6966 = rt_add(v6953, 1n);
v6953 = v6966;
}
let v6967 = rt_digits(v6951);
let v6968 = rt_concat("JSON ", v6967);
let v6969 = rt_digits(v6952);
let v6970 = rt_concat(":", v6969);
let v6971 = rt_concat(": ", p_message);
let v6972 = rt_concat(v6970, v6971);
let v6973 = rt_concat(v6968, v6972);
return v6973;
}
function module_fn_268(p_s, p_pos) {
let v6976 = p_pos;
while (true) {
if (!(true)) break;
let v6978 = rt_byteAt(p_s, v6976);
let v6979 = v6978;
let v6980 = (v6979!=32n);
if (v6980) {
v6980 = (v6979!=9n); }
let v6981 = v6980;
if (v6981) {
v6981 = (v6979!=10n); }
let v6982 = v6981;
if (v6982) {
v6982 = (v6979!=13n); }
if (v6982) {
return v6976;
}
let v6984 = rt_add(v6976, 1n);
v6976 = v6984;
}
return v6976;
}
function module_fn_269(p_s, p_start) {
let v6987 = 0n;
let v6988 = p_start;
while (true) {
let v6989 = rt_add(p_start, 4n);
if (!((v6988<v6989))) break;
let v6991 = rt_byteAt(p_s, v6988);
let v6992 = v6991;
let v6993 = rt_mul(v6987, 16n);
v6987 = v6993;
let v6994 = (v6992>=48n);
if (v6994) {
v6994 = (v6992<=57n); }
if (v6994) {
let v6996 = rt_sub(v6992, 48n);
let v6997 = rt_add(v6987, v6996);
v6987 = v6997;
}
else {
let v6998 = (v6992>=65n);
if (v6998) {
v6998 = (v6992<=70n); }
if (v6998) {
let v7000 = rt_sub(v6992, 55n);
let v7001 = rt_add(v6987, v7000);
v6987 = v7001;
}
else {
let v7002 = (v6992>=97n);
if (v7002) {
v7002 = (v6992<=102n); }
if (v7002) {
let v7004 = rt_sub(v6992, 87n);
let v7005 = rt_add(v6987, v7004);
v6987 = v7005;
}
else {
let v7007 = module_fn_267(p_s, v6988, "expected four hex digits");
let v7008 = ({ok:false,err:v7007});
return v7008;
}
}
}
let v7009 = rt_add(v6988, 1n);
v6988 = v7009;
}
let v7010 = ({ok:true,val:v6987});
return v7010;
}
function module_fn_270(p_s, p_start, p_out) {
let v7013 = rt_byteAt(p_s, p_start);
if ((v7013!=34n)) {
let v7015 = module_fn_267(p_s, p_start, "expected quoted key");
let v7016 = ({ok:false,err:v7015});
return v7016;
}
let v7017 = rt_add(p_start, 1n);
let v7018 = v7017;
let v7019 = v7018;
while (true) {
let v7020 = rt_bytes(p_s);
if (!((v7018<v7020))) break;
let v7022 = rt_byteAt(p_s, v7018);
let v7023 = v7022;
if ((v7023==34n)) {
let v7025 = rt_cut(p_s, v7019, v7018);
rt_pushText(p_out, v7025);
let v7026 = rt_add(v7018, 1n);
let v7027 = ({ok:true,val:v7026});
return v7027;
}
if ((v7023<32n)) {
let v7029 = module_fn_267(p_s, v7018, "control character in string");
let v7030 = ({ok:false,err:v7029});
return v7030;
}
if ((v7023==92n)) {
let v7032 = rt_cut(p_s, v7019, v7018);
rt_pushText(p_out, v7032);
let v7033 = rt_add(v7018, 1n);
v7018 = v7033;
let v7034 = rt_byteAt(p_s, v7018);
let v7035 = v7034;
let v7036 = (v7035==34n);
if (!v7036) {
v7036 = (v7035==92n); }
let v7037 = v7036;
if (!v7037) {
v7037 = (v7035==47n); }
if (v7037) {
let v7039 = rt_scalarText(v7035);
rt_pushText(p_out, v7039);
}
else {
if ((v7035==98n)) {
let v7041 = rt_scalarText(8n);
rt_pushText(p_out, v7041);
}
else {
if ((v7035==102n)) {
let v7043 = rt_scalarText(12n);
rt_pushText(p_out, v7043);
}
else {
if ((v7035==110n)) {
rt_pushText(p_out, "\n");
}
else {
if ((v7035==114n)) {
rt_pushText(p_out, "\r");
}
else {
if ((v7035==116n)) {
rt_pushText(p_out, "\t");
}
else {
if ((v7035==117n)) {
let v7048 = rt_add(v7018, 1n);
let v7049 = module_fn_269(p_s, v7048);
if (!v7049.ok) {
return ({ok:false,err:v7049.err});
}
let v7050 = v7049.val;
let v7051 = rt_add(v7018, 4n);
v7018 = v7051;
let v7052 = v7050;
let v7053 = (v7050>=55296n);
if (v7053) {
v7053 = (v7050<=56319n); }
if (v7053) {
let v7055 = rt_add(v7018, 1n);
let v7056 = rt_byteAt(p_s, v7055);
let v7057 = (v7056!=92n);
if (!v7057) {
let v7058 = rt_add(v7018, 2n);
let v7059 = rt_byteAt(p_s, v7058);
v7057 = (v7059!=117n); }
if (v7057) {
let v7061 = rt_add(v7018, 1n);
let v7062 = module_fn_267(p_s, v7061, "expected low surrogate");
let v7063 = ({ok:false,err:v7062});
return v7063;
}
let v7064 = rt_add(v7018, 3n);
let v7065 = module_fn_269(p_s, v7064);
if (!v7065.ok) {
return ({ok:false,err:v7065.err});
}
let v7066 = v7065.val;
let v7067 = (v7066<56320n);
if (!v7067) {
v7067 = (v7066>57343n); }
if (v7067) {
let v7069 = rt_add(v7018, 3n);
let v7070 = module_fn_267(p_s, v7069, "invalid low surrogate");
let v7071 = ({ok:false,err:v7070});
return v7071;
}
let v7072 = rt_sub(v7050, 55296n);
let v7073 = rt_mul(v7072, 1024n);
let v7074 = rt_add(65536n, v7073);
let v7075 = rt_add(v7074, v7066);
let v7076 = rt_sub(v7075, 56320n);
v7052 = v7076;
let v7077 = rt_add(v7018, 6n);
v7018 = v7077;
}
else {
let v7078 = (v7050>=56320n);
if (v7078) {
v7078 = (v7050<=57343n); }
if (v7078) {
let v7080 = rt_sub(v7018, 3n);
let v7081 = module_fn_267(p_s, v7080, "unpaired surrogate");
let v7082 = ({ok:false,err:v7081});
return v7082;
}
}
if ((v7052==0n)) {
let v7084 = rt_sub(v7018, 3n);
let v7085 = module_fn_267(p_s, v7084, "NUL is not supported in GRAN text");
let v7086 = ({ok:false,err:v7085});
return v7086;
}
let v7087 = rt_scalarText(v7052);
rt_pushText(p_out, v7087);
}
else {
let v7089 = module_fn_267(p_s, v7018, "invalid escape");
let v7090 = ({ok:false,err:v7089});
return v7090;
}
}
}
}
}
}
}
let v7091 = rt_add(v7018, 1n);
v7019 = v7091;
}
let v7092 = rt_add(v7018, 1n);
v7018 = v7092;
}
let v7093 = module_fn_267(p_s, v7018, "unterminated string");
let v7094 = ({ok:false,err:v7093});
return v7094;
}
function module_fn_271(p_b) {
let v7097 = (p_b>=48n);
if (v7097) {
v7097 = (p_b<=57n); }
return v7097;
}
function module_fn_272(p_s, p_start) {
let v7100 = p_start;
let v7101 = rt_byteAt(p_s, v7100);
if ((v7101==45n)) {
let v7103 = rt_add(v7100, 1n);
v7100 = v7103;
}
let v7104 = rt_byteAt(p_s, v7100);
let v7105 = module_fn_271(v7104);
if ((!v7105)) {
let v7107 = module_fn_267(p_s, v7100, "expected digit");
let v7108 = ({ok:false,err:v7107});
return v7108;
}
let v7109 = rt_byteAt(p_s, v7100);
if ((v7109==48n)) {
let v7111 = rt_add(v7100, 1n);
v7100 = v7111;
}
else {
while (true) {
let v7113 = rt_byteAt(p_s, v7100);
let v7114 = module_fn_271(v7113);
if (!(v7114)) break;
let v7116 = rt_add(v7100, 1n);
v7100 = v7116;
}
}
let v7117 = rt_byteAt(p_s, v7100);
if ((v7117==46n)) {
let v7119 = rt_add(v7100, 1n);
v7100 = v7119;
let v7120 = rt_byteAt(p_s, v7100);
let v7121 = module_fn_271(v7120);
if ((!v7121)) {
let v7123 = module_fn_267(p_s, v7100, "expected fractional digit");
let v7124 = ({ok:false,err:v7123});
return v7124;
}
while (true) {
let v7125 = rt_byteAt(p_s, v7100);
let v7126 = module_fn_271(v7125);
if (!(v7126)) break;
let v7128 = rt_add(v7100, 1n);
v7100 = v7128;
}
}
let v7129 = rt_byteAt(p_s, v7100);
let v7130 = (v7129==69n);
if (!v7130) {
let v7131 = rt_byteAt(p_s, v7100);
v7130 = (v7131==101n); }
if (v7130) {
let v7133 = rt_add(v7100, 1n);
v7100 = v7133;
let v7134 = rt_byteAt(p_s, v7100);
let v7135 = (v7134==43n);
if (!v7135) {
let v7136 = rt_byteAt(p_s, v7100);
v7135 = (v7136==45n); }
if (v7135) {
let v7138 = rt_add(v7100, 1n);
v7100 = v7138;
}
let v7139 = rt_byteAt(p_s, v7100);
let v7140 = module_fn_271(v7139);
if ((!v7140)) {
let v7142 = module_fn_267(p_s, v7100, "expected exponent digit");
let v7143 = ({ok:false,err:v7142});
return v7143;
}
while (true) {
let v7144 = rt_byteAt(p_s, v7100);
let v7145 = module_fn_271(v7144);
if (!(v7145)) break;
let v7147 = rt_add(v7100, 1n);
v7100 = v7147;
}
}
let v7148 = ({ok:true,val:v7100});
return v7148;
}
function module_fn_273(p_doc, p_s, p_start, p_depth) {
let v7151 = rt_lookup(p_doc, "next");
let v7152 = rt_number(v7151);
let v7153 = v7152;
let v7154 = rt_add(v7153, 1n);
let v7155 = rt_digits(v7154);
rt_put(p_doc, "next", v7155);
let v7156 = rt_byteAt(p_s, p_start);
let v7157 = v7156;
let v7158 = p_start;
let v7159 = (v7157==123n);
if (!v7159) {
v7159 = (v7157==91n); }
if (v7159) {
if ((p_depth>=64n)) {
let v7162 = module_fn_267(p_s, v7158, "nesting exceeds 64 containers");
let v7163 = ({ok:false,err:v7162});
return v7163;
}
let v7164 = (v7157==123n);
if (v7164) {
let v7166 = module_fn_260(v7153, "kind");
rt_put(p_doc, v7166, "object");
}
else {
let v7168 = module_fn_260(v7153, "kind");
rt_put(p_doc, v7168, "array");
}
let v7169 = rt_add(v7158, 1n);
let v7170 = module_fn_268(p_s, v7169);
v7158 = v7170;
let v7171 = 0n;
while (true) {
let v7172 = rt_byteAt(p_s, v7158);
let v7173 = rt_add(v7157, 2n);
if (!((v7172!=v7173))) break;
if ((v7171>0n)) {
let v7176 = rt_byteAt(p_s, v7158);
if ((v7176!=44n)) {
let v7178 = module_fn_267(p_s, v7158, "expected comma or closing delimiter");
let v7179 = ({ok:false,err:v7178});
return v7179;
}
let v7180 = rt_add(v7158, 1n);
let v7181 = module_fn_268(p_s, v7180);
v7158 = v7181;
}
let v7182 = rt_lookup(p_doc, "next");
let v7183 = rt_number(v7182);
let v7184 = v7183;
if (v7164) {
let v7186 = rt_dictionary();
let v7187 = v7186;
let v7188 = module_fn_270(p_s, v7158, v7187);
if (!v7188.ok) {
return ({ok:false,err:v7188.err});
}
let v7189 = v7188.val;
let v7190 = rt_finish(v7187);
let v7191 = v7190;
let v7192 = module_fn_266(p_doc, v7153, v7191);
if ((v7192>=0n)) {
let v7194 = module_fn_267(p_s, v7158, "duplicate object key");
let v7195 = ({ok:false,err:v7194});
return v7195;
}
let v7196 = rt_concat(":", v7191);
let v7197 = module_fn_260(v7153, v7196);
let v7198 = rt_digits(v7184);
rt_put(p_doc, v7197, v7198);
let v7199 = module_fn_260(v7184, "key");
rt_put(p_doc, v7199, v7191);
let v7200 = module_fn_268(p_s, v7189);
v7158 = v7200;
let v7201 = rt_byteAt(p_s, v7158);
if ((v7201!=58n)) {
let v7203 = module_fn_267(p_s, v7158, "expected colon after key");
let v7204 = ({ok:false,err:v7203});
return v7204;
}
let v7205 = rt_add(v7158, 1n);
let v7206 = module_fn_268(p_s, v7205);
v7158 = v7206;
}
let v7207 = rt_digits(v7171);
let v7208 = module_fn_260(v7153, v7207);
let v7209 = rt_digits(v7184);
rt_put(p_doc, v7208, v7209);
let v7210 = rt_add(p_depth, 1n);
let v7211 = module_fn_273(p_doc, p_s, v7158, v7210);
if (!v7211.ok) {
return ({ok:false,err:v7211.err});
}
let v7212 = v7211.val;
let v7213 = module_fn_268(p_s, v7212);
v7158 = v7213;
let v7214 = rt_add(v7171, 1n);
v7171 = v7214;
}
let v7215 = module_fn_260(v7153, "size");
let v7216 = rt_digits(v7171);
rt_put(p_doc, v7215, v7216);
let v7217 = rt_add(v7158, 1n);
let v7218 = ({ok:true,val:v7217});
return v7218;
}
if ((v7157==34n)) {
let v7220 = rt_dictionary();
let v7221 = v7220;
let v7222 = module_fn_270(p_s, v7158, v7221);
if (!v7222.ok) {
return ({ok:false,err:v7222.err});
}
let v7223 = v7222.val;
let v7224 = module_fn_260(v7153, "kind");
rt_put(p_doc, v7224, "string");
let v7225 = module_fn_260(v7153, "value");
let v7226 = rt_finish(v7221);
rt_put(p_doc, v7225, v7226);
let v7227 = ({ok:true,val:v7223});
return v7227;
}
let v7228 = (v7157==45n);
if (!v7228) {
let v7229 = module_fn_271(v7157);
v7228 = v7229; }
if (v7228) {
let v7231 = module_fn_272(p_s, v7158);
if (!v7231.ok) {
return ({ok:false,err:v7231.err});
}
let v7232 = v7231.val;
let v7233 = module_fn_260(v7153, "kind");
rt_put(p_doc, v7233, "number");
let v7234 = module_fn_260(v7153, "value");
let v7235 = rt_cut(p_s, v7158, v7232);
rt_put(p_doc, v7234, v7235);
let v7236 = ({ok:true,val:v7232});
return v7236;
}
let v7237 = "null";
if ((v7157==116n)) {
v7237 = "true";
}
else {
if ((v7157==102n)) {
v7237 = "false";
}
else {
if ((v7157!=110n)) {
let v7241 = module_fn_267(p_s, v7158, "expected JSON value");
let v7242 = ({ok:false,err:v7241});
return v7242;
}
}
}
while (true) {
let v7243 = rt_sub(v7158, p_start);
let v7244 = rt_bytes(v7237);
if (!((v7243<v7244))) break;
let v7246 = rt_byteAt(p_s, v7158);
let v7247 = rt_sub(v7158, p_start);
let v7248 = rt_byteAt(v7237, v7247);
if ((v7246!=v7248)) {
let v7250 = module_fn_267(p_s, v7158, "invalid literal");
let v7251 = ({ok:false,err:v7250});
return v7251;
}
let v7252 = rt_add(v7158, 1n);
v7158 = v7252;
}
if ((v7157==110n)) {
let v7254 = module_fn_260(v7153, "kind");
rt_put(p_doc, v7254, "null");
}
else {
let v7256 = module_fn_260(v7153, "kind");
rt_put(p_doc, v7256, "bool");
}
let v7257 = module_fn_260(v7153, "value");
rt_put(p_doc, v7257, v7237);
let v7258 = ({ok:true,val:v7158});
return v7258;
}
function module_fn_274(p_s) {
let v7261 = rt_dictionary();
let v7262 = v7261;
rt_put(v7262, "next", "0");
let v7263 = module_fn_268(p_s, 0n);
let v7264 = module_fn_273(v7262, p_s, v7263, 0n);
if (!v7264.ok) {
return ({ok:false,err:v7264.err});
}
let v7265 = v7264.val;
let v7266 = module_fn_268(p_s, v7265);
let v7267 = v7266;
let v7268 = rt_bytes(p_s);
if ((v7267!=v7268)) {
let v7270 = module_fn_267(p_s, v7267, "unexpected trailing data");
let v7271 = ({ok:false,err:v7270});
return v7271;
}
let v7272 = ({ok:true,val:v7262});
return v7272;
}
function module_fn_275(p_s) {
let v7275 = rt_dictionary();
let v7276 = v7275;
let v7277 = "0123456789abcdef";
rt_pushText(v7276, "\"");
let v7278 = 0n;
let v7279 = 0n;
while (true) {
let v7280 = rt_bytes(p_s);
if (!((v7278<v7280))) break;
let v7282 = rt_byteAt(p_s, v7278);
let v7283 = v7282;
let v7284 = (v7283==34n);
if (!v7284) {
v7284 = (v7283==92n); }
let v7285 = v7284;
if (!v7285) {
v7285 = (v7283<32n); }
if (v7285) {
let v7287 = rt_cut(p_s, v7279, v7278);
rt_pushText(v7276, v7287);
rt_pushText(v7276, "\\");
if ((v7283==10n)) {
rt_pushText(v7276, "n");
}
else {
if ((v7283==13n)) {
rt_pushText(v7276, "r");
}
else {
if ((v7283==9n)) {
rt_pushText(v7276, "t");
}
else {
if ((v7283<32n)) {
rt_pushText(v7276, "u00");
let v7292 = rt_div(v7283, 16n);
let v7293 = rt_div(v7283, 16n);
let v7294 = rt_add(v7293, 1n);
let v7295 = rt_cut(v7277, v7292, v7294);
rt_pushText(v7276, v7295);
let v7296 = rt_rem(v7283, 16n);
let v7297 = rt_rem(v7283, 16n);
let v7298 = rt_add(v7297, 1n);
let v7299 = rt_cut(v7277, v7296, v7298);
rt_pushText(v7276, v7299);
}
else {
let v7301 = rt_scalarText(v7283);
rt_pushText(v7276, v7301);
}
}
}
}
let v7302 = rt_add(v7278, 1n);
v7279 = v7302;
}
let v7303 = rt_add(v7278, 1n);
v7278 = v7303;
}
let v7304 = rt_cut(p_s, v7279, v7278);
rt_pushText(v7276, v7304);
rt_pushText(v7276, "\"");
let v7305 = rt_finish(v7276);
return v7305;
}
function module_fn_276(p_doc, p_id, p_start, p_end) {
if ((p_start==p_end)) {
let v7309 = [];
return v7309;
}
let v7310 = rt_add(p_start, 1n);
if ((v7310==p_end)) {
let v7312 = [p_start];
return v7312;
}
let v7313 = rt_sub(p_end, p_start);
let v7314 = rt_div(v7313, 2n);
let v7315 = rt_add(p_start, v7314);
let v7316 = v7315;
let v7317 = module_fn_276(p_doc, p_id, p_start, v7316);
let v7318 = v7317;
let v7319 = module_fn_276(p_doc, p_id, v7316, p_end);
let v7320 = v7319;
let v7321 = 0n;
let v7322 = 0n;
let v7323 = [];
let v7324 = v7323;
while (true) {
let v7325 = rt_len(v7318);
let v7326 = (v7321<v7325);
if (!v7326) {
let v7327 = rt_len(v7320);
v7326 = (v7322<v7327); }
if (!(v7326)) break;
let v7329 = rt_len(v7320);
let v7330 = (v7322==v7329);
if (!v7330) {
let v7331 = rt_len(v7318);
let v7332 = (v7321<v7331);
if (v7332) {
let v7333 = rt_index(v7318, v7321);
let v7334 = module_fn_265(p_doc, p_id, v7333);
let v7335 = rt_index(v7320, v7322);
let v7336 = module_fn_265(p_doc, p_id, v7335);
let v7337 = rt_compareText(v7334, v7336);
v7332 = (v7337<0n); }
v7330 = v7332; }
if (v7330) {
let v7339 = rt_index(v7318, v7321);
let v7340 = rt_append(v7324, v7339);
v7324 = v7340;
let v7341 = rt_add(v7321, 1n);
v7321 = v7341;
}
else {
let v7343 = rt_index(v7320, v7322);
let v7344 = rt_append(v7324, v7343);
v7324 = v7344;
let v7345 = rt_add(v7322, 1n);
v7322 = v7345;
}
}
return v7324;
}
function module_fn_277(p_doc, p_id, p_out, p_depth) {
let v7348 = module_fn_261(p_doc, p_id);
let v7349 = v7348;
let v7350 = rt_eq(v7349, "array");
if (!v7350) {
v7350 = rt_eq(v7349, "object"); }
if (v7350) {
if ((p_depth>=64n)) {
let v7353 = ({ok:false,err:"JSON nesting exceeds 64 containers"});
return v7353;
}
let v7354 = rt_eq(v7349, "object");
let v7355 = [];
let v7356 = v7355;
if (v7354) {
let v7358 = module_fn_263(p_doc, p_id);
let v7359 = module_fn_276(p_doc, p_id, 0n, v7358);
v7356 = v7359;
rt_pushText(p_out, "{");
}
else {
rt_pushText(p_out, "[");
}
let v7361 = 0n;
while (true) {
let v7362 = module_fn_263(p_doc, p_id);
if (!((v7361<v7362))) break;
if ((v7361>0n)) {
rt_pushText(p_out, ",");
}
let v7365 = v7361;
if (v7354) {
let v7367 = rt_index(v7356, v7361);
v7365 = v7367;
let v7368 = module_fn_265(p_doc, p_id, v7365);
let v7369 = module_fn_275(v7368);
rt_pushText(p_out, v7369);
rt_pushText(p_out, ":");
}
let v7370 = module_fn_264(p_doc, p_id, v7365);
let v7371 = rt_add(p_depth, 1n);
let v7372 = module_fn_277(p_doc, v7370, p_out, v7371);
if (!v7372.ok) {
return ({ok:false,err:v7372.err});
}
let v7373 = v7372.val;
let v7374 = rt_add(v7361, 1n);
v7361 = v7374;
}
if (v7354) {
rt_pushText(p_out, "}");
}
else {
rt_pushText(p_out, "]");
}
}
else {
if (rt_eq(v7349, "string")) {
let v7378 = module_fn_262(p_doc, p_id);
let v7379 = module_fn_275(v7378);
rt_pushText(p_out, v7379);
}
else {
let v7380 = rt_eq(v7349, "number");
if (!v7380) {
v7380 = rt_eq(v7349, "bool"); }
let v7381 = v7380;
if (!v7381) {
v7381 = rt_eq(v7349, "null"); }
if (v7381) {
let v7383 = module_fn_262(p_doc, p_id);
rt_pushText(p_out, v7383);
}
else {
let v7385 = ({ok:false,err:"invalid JSON node"});
return v7385;
}
}
}
let v7386 = ({ok:true,val:true});
return v7386;
}
function module_fn_278(p_doc) {
let v7389 = rt_dictionary();
let v7390 = v7389;
let v7391 = module_fn_277(p_doc, 0n, v7390, 0n);
if (!v7391.ok) {
return ({ok:false,err:v7391.err});
}
let v7392 = v7391.val;
let v7393 = rt_finish(v7390);
let v7394 = ({ok:true,val:v7393});
return v7394;
}
function module_fn_279(p_doc, p_parent, p_key, p_tag, p_text) {
let v7397 = module_fn_261(p_doc, p_parent);
let v7398 = v7397;
let v7399 = !rt_eq(v7398, "object");
if (v7399) {
v7399 = !rt_eq(v7398, "array"); }
if (v7399) {
let v7401 = ({ok:false,err:"expected container"});
return v7401;
}
let v7402 = rt_eq(v7398, "object");
if (v7402) {
let v7403 = module_fn_266(p_doc, p_parent, p_key);
v7402 = (v7403>=0n); }
if (v7402) {
let v7405 = ({ok:false,err:"duplicate object key"});
return v7405;
}
if (rt_eq(p_tag, "number")) {
let v7407 = module_fn_272(p_text, 0n);
if (!v7407.ok) {
return ({ok:false,err:v7407.err});
}
let v7408 = v7407.val;
let v7409 = rt_bytes(p_text);
if ((v7408!=v7409)) {
let v7411 = ({ok:false,err:"invalid JSON number"});
return v7411;
}
}
else {
if (rt_eq(p_tag, "bool")) {
let v7413 = !rt_eq(p_text, "true");
if (v7413) {
v7413 = !rt_eq(p_text, "false"); }
if (v7413) {
let v7415 = ({ok:false,err:"invalid JSON boolean"});
return v7415;
}
}
else {
if (rt_eq(p_tag, "null")) {
if (!rt_eq(p_text, "null")) {
let v7418 = ({ok:false,err:"expected null"});
return v7418;
}
}
else {
let v7419 = !rt_eq(p_tag, "string");
if (v7419) {
v7419 = !rt_eq(p_tag, "array"); }
let v7420 = v7419;
if (v7420) {
v7420 = !rt_eq(p_tag, "object"); }
if (v7420) {
let v7422 = ({ok:false,err:"invalid JSON type"});
return v7422;
}
}
}
}
let v7423 = rt_lookup(p_doc, "next");
let v7424 = rt_number(v7423);
let v7425 = v7424;
let v7426 = rt_add(v7425, 1n);
let v7427 = rt_digits(v7426);
rt_put(p_doc, "next", v7427);
let v7428 = module_fn_263(p_doc, p_parent);
let v7429 = v7428;
let v7430 = rt_digits(v7429);
let v7431 = module_fn_260(p_parent, v7430);
let v7432 = rt_digits(v7425);
rt_put(p_doc, v7431, v7432);
let v7433 = module_fn_260(p_parent, "size");
let v7434 = rt_add(v7429, 1n);
let v7435 = rt_digits(v7434);
rt_put(p_doc, v7433, v7435);
if (rt_eq(v7398, "object")) {
let v7437 = rt_concat(":", p_key);
let v7438 = module_fn_260(p_parent, v7437);
let v7439 = rt_digits(v7425);
rt_put(p_doc, v7438, v7439);
let v7440 = module_fn_260(v7425, "key");
rt_put(p_doc, v7440, p_key);
}
let v7441 = module_fn_260(v7425, "kind");
rt_put(p_doc, v7441, p_tag);
let v7442 = rt_eq(p_tag, "object");
if (!v7442) {
v7442 = rt_eq(p_tag, "array"); }
if (v7442) {
let v7444 = module_fn_260(v7425, "size");
rt_put(p_doc, v7444, "0");
}
else {
let v7446 = module_fn_260(v7425, "value");
rt_put(p_doc, v7446, p_text);
}
let v7447 = ({ok:true,val:v7425});
return v7447;
}
function module_fn_280(p_doc, p_id, p_text) {
let v7450 = module_fn_261(p_doc, p_id);
if (!rt_eq(v7450, "string")) {
return false;
}
let v7452 = module_fn_260(p_id, "value");
rt_put(p_doc, v7452, p_text);
return true;
}
function module_fn_281(p_s, p_i) {
let v7455 = rt_byteAt(p_s, p_i);
let v7456 = v7455;
if ((v7456<128n)) {
let v7458 = rt_add(p_i, 1n);
return v7458;
}
if ((v7456<224n)) {
let v7460 = rt_add(p_i, 2n);
return v7460;
}
if ((v7456<240n)) {
let v7462 = rt_add(p_i, 3n);
return v7462;
}
let v7463 = rt_add(p_i, 4n);
return v7463;
}
function module_fn_282(p_s) {
let v7466 = 0n;
let v7467 = 0n;
while (true) {
let v7468 = rt_bytes(p_s);
if (!((v7466<v7468))) break;
let v7470 = module_fn_281(p_s, v7466);
v7466 = v7470;
let v7471 = rt_add(v7467, 1n);
v7467 = v7471;
}
return v7467;
}
function module_fn_283(p_s, p_start, p_end) {
let v7474 = (p_start<0n);
if (!v7474) {
v7474 = (p_end<p_start); }
if (v7474) {
let v7476 = ({ok:false,err:"invalid scalar range"});
return v7476;
}
let v7477 = 0n;
let v7478 = 0n;
let v7479 = 0n;
while (true) {
if (!((v7478<p_end))) break;
let v7481 = rt_bytes(p_s);
if ((v7477>=v7481)) {
let v7483 = ({ok:false,err:"invalid scalar range"});
return v7483;
}
let v7484 = module_fn_281(p_s, v7477);
v7477 = v7484;
let v7485 = rt_add(v7478, 1n);
v7478 = v7485;
if ((v7478==p_start)) {
v7479 = v7477;
}
}
let v7487 = rt_cut(p_s, v7479, v7477);
let v7488 = ({ok:true,val:v7487});
return v7488;
}
function module_fn_284(p_s, p_i) {
let v7491 = (p_i<0n);
if (!v7491) {
let v7492 = rt_bytes(p_s);
v7491 = (p_i>=v7492); }
if (v7491) {
let v7494 = ({ok:false,err:"invalid scalar index"});
return v7494;
}
let v7495 = rt_add(p_i, 1n);
let v7496 = module_fn_283(p_s, p_i, v7495);
return v7496;
}
function module_fn_285(p_s) {
let v7499 = rt_dictionary();
let v7500 = v7499;
let v7501 = rt_bytes(p_s);
let v7502 = v7501;
while (true) {
if (!((v7502>0n))) break;
let v7504 = rt_sub(v7502, 1n);
let v7505 = v7504;
while (true) {
let v7506 = (v7505>0n);
if (v7506) {
let v7507 = rt_byteAt(p_s, v7505);
v7506 = (v7507>=128n); }
let v7508 = v7506;
if (v7508) {
let v7509 = rt_byteAt(p_s, v7505);
v7508 = (v7509<192n); }
if (!(v7508)) break;
let v7511 = rt_sub(v7505, 1n);
v7505 = v7511;
}
let v7512 = rt_cut(p_s, v7505, v7502);
rt_pushText(v7500, v7512);
v7502 = v7505;
}
let v7513 = rt_finish(v7500);
return v7513;
}
function module_fn_286(p_s, p_i) {
let v7516 = rt_byteAt(p_s, p_i);
let v7517 = v7516;
if ((v7517<128n)) {
let v7519 = (v7517==32n);
if (!v7519) {
let v7520 = (v7517>=9n);
if (v7520) {
v7520 = (v7517<=13n); }
v7519 = v7520; }
return v7519;
}
let v7521 = rt_add(p_i, 1n);
let v7522 = rt_byteAt(p_s, v7521);
let v7523 = v7522;
let v7524 = rt_add(p_i, 2n);
let v7525 = rt_byteAt(p_s, v7524);
let v7526 = v7525;
let v7527 = (v7517==194n);
if (v7527) {
let v7528 = (v7523==133n);
if (!v7528) {
v7528 = (v7523==160n); }
v7527 = v7528; }
let v7529 = v7527;
if (!v7529) {
let v7530 = (v7517==225n);
if (v7530) {
v7530 = (v7523==154n); }
let v7531 = v7530;
if (v7531) {
v7531 = (v7526==128n); }
v7529 = v7531; }
let v7532 = v7529;
if (!v7532) {
let v7533 = (v7517==226n);
if (v7533) {
v7533 = (v7523==128n); }
let v7534 = v7533;
if (v7534) {
let v7535 = (v7526>=128n);
if (v7535) {
v7535 = (v7526<=138n); }
let v7536 = v7535;
if (!v7536) {
v7536 = (v7526==168n); }
let v7537 = v7536;
if (!v7537) {
v7537 = (v7526==169n); }
let v7538 = v7537;
if (!v7538) {
v7538 = (v7526==175n); }
v7534 = v7538; }
v7532 = v7534; }
let v7539 = v7532;
if (!v7539) {
let v7540 = (v7517==226n);
if (v7540) {
v7540 = (v7523==129n); }
let v7541 = v7540;
if (v7541) {
v7541 = (v7526==159n); }
v7539 = v7541; }
let v7542 = v7539;
if (!v7542) {
let v7543 = (v7517==227n);
if (v7543) {
v7543 = (v7523==128n); }
let v7544 = v7543;
if (v7544) {
v7544 = (v7526==128n); }
v7542 = v7544; }
return v7542;
}
function module_fn_287(p_s) {
let v7547 = 0n;
while (true) {
let v7548 = rt_bytes(p_s);
let v7549 = (v7547<v7548);
if (v7549) {
let v7550 = module_fn_286(p_s, v7547);
v7549 = v7550; }
if (!(v7549)) break;
let v7552 = module_fn_281(p_s, v7547);
v7547 = v7552;
}
let v7553 = v7547;
let v7554 = v7547;
while (true) {
let v7555 = rt_bytes(p_s);
if (!((v7553<v7555))) break;
let v7557 = module_fn_281(p_s, v7553);
let v7558 = v7557;
let v7559 = module_fn_286(p_s, v7553);
if ((!v7559)) {
v7554 = v7558;
}
v7553 = v7558;
}
let v7561 = rt_cut(p_s, v7547, v7554);
return v7561;
}
function module_fn_288(p_s) {
let v7564 = module_fn_287(p_s);
return rt_eq(v7564, "");
}
function module_fn_289(p_s, p_width, p_fill) {
let v7567 = rt_dictionary();
let v7568 = v7567;
let v7569 = module_fn_282(p_s);
let v7570 = v7569;
while (true) {
if (!((v7570<p_width))) break;
rt_pushText(v7568, p_fill);
let v7572 = rt_add(v7570, 1n);
v7570 = v7572;
}
let v7573 = rt_finish(v7568);
return v7573;
}
function module_fn_290(p_s, p_width, p_fill) {
let v7576 = module_fn_289(p_s, p_width, p_fill);
let v7577 = rt_concat(v7576, p_s);
return v7577;
}
function module_fn_291(p_s, p_width, p_fill) {
let v7580 = module_fn_289(p_s, p_width, p_fill);
let v7581 = rt_concat(p_s, v7580);
return v7581;
}
function module_fn_292(p_s, p_i, p_target) {
let v7584 = (p_i<0n);
if (!v7584) {
let v7585 = rt_bytes(p_s);
let v7586 = rt_bytes(p_target);
let v7587 = rt_sub(v7585, v7586);
v7584 = (p_i>v7587); }
if (v7584) {
return false;
}
let v7589 = 0n;
while (true) {
let v7590 = rt_bytes(p_target);
if (!((v7589<v7590))) break;
let v7592 = rt_add(p_i, v7589);
let v7593 = rt_byteAt(p_s, v7592);
let v7594 = rt_byteAt(p_target, v7589);
if ((v7593!=v7594)) {
return false;
}
let v7596 = rt_add(v7589, 1n);
v7589 = v7596;
}
return true;
}
function module_fn_293(p_s, p_target) {
let v7599 = 0n;
while (true) {
let v7600 = rt_bytes(p_s);
if (!((v7599<=v7600))) break;
let v7602 = module_fn_292(p_s, v7599, p_target);
if (v7602) {
return v7599;
}
let v7604 = module_fn_281(p_s, v7599);
v7599 = v7604;
}
let v7605 = rt_neg(1n);
return v7605;
}
function module_fn_294(p_s, p_target) {
let v7608 = module_fn_293(p_s, p_target);
let v7609 = v7608;
if ((v7609<0n)) {
let v7611 = ({ok:false,err:"delimiter not found"});
return v7611;
}
let v7612 = rt_cut(p_s, 0n, v7609);
let v7613 = ({ok:true,val:v7612});
return v7613;
}
function module_fn_295(p_s, p_target) {
let v7616 = module_fn_293(p_s, p_target);
let v7617 = v7616;
if ((v7617<0n)) {
let v7619 = ({ok:false,err:"delimiter not found"});
return v7619;
}
let v7620 = rt_bytes(p_target);
let v7621 = rt_add(v7617, v7620);
let v7622 = rt_bytes(p_s);
let v7623 = rt_cut(p_s, v7621, v7622);
let v7624 = ({ok:true,val:v7623});
return v7624;
}
function module_fn_296(p_t) {
let v7627 = rt_hasKey(p_t, "length");
if ((!v7627)) {
return 0n;
}
let v7629 = rt_lookup(p_t, "length");
let v7630 = rt_number(v7629);
return v7630;
}
function module_fn_297(p_t, p_value) {
let v7633 = module_fn_296(p_t);
let v7634 = v7633;
let v7635 = rt_digits(v7634);
rt_put(p_t, v7635, p_value);
let v7636 = rt_add(v7634, 1n);
let v7637 = rt_digits(v7636);
rt_put(p_t, "length", v7637);
}
function module_fn_298(p_t, p_i) {
let v7640 = rt_digits(p_i);
let v7641 = rt_lookup(p_t, v7640);
return v7641;
}
function module_fn_299(p_s, p_separator) {
let v7644 = rt_dictionary();
let v7645 = v7644;
let v7646 = 0n;
let v7647 = 0n;
while (true) {
let v7648 = rt_bytes(p_s);
if (!((v7646<v7648))) break;
if (rt_eq(p_separator, "")) {
let v7651 = module_fn_281(p_s, v7646);
let v7652 = v7651;
let v7653 = rt_cut(p_s, v7646, v7652);
module_fn_297(v7645, v7653);
v7646 = v7652;
}
else {
let v7654 = module_fn_292(p_s, v7646, p_separator);
if (v7654) {
let v7656 = rt_cut(p_s, v7647, v7646);
module_fn_297(v7645, v7656);
let v7657 = rt_bytes(p_separator);
let v7658 = rt_add(v7646, v7657);
v7646 = v7658;
v7647 = v7646;
}
else {
let v7660 = module_fn_281(p_s, v7646);
v7646 = v7660;
}
}
}
if (!rt_eq(p_separator, "")) {
let v7662 = rt_cut(p_s, v7647, v7646);
module_fn_297(v7645, v7662);
}
return v7645;
}
function module_fn_300(p_s) {
let v7665 = rt_dictionary();
let v7666 = v7665;
let v7667 = 0n;
while (true) {
let v7668 = rt_bytes(p_s);
if (!((v7667<v7668))) break;
let v7670 = module_fn_286(p_s, v7667);
if (v7670) {
let v7672 = module_fn_281(p_s, v7667);
v7667 = v7672;
}
else {
let v7674 = v7667;
while (true) {
let v7675 = rt_bytes(p_s);
let v7676 = (v7667<v7675);
if (v7676) {
let v7677 = module_fn_286(p_s, v7667);
v7676 = (!v7677); }
if (!(v7676)) break;
let v7679 = module_fn_281(p_s, v7667);
v7667 = v7679;
}
let v7680 = rt_cut(p_s, v7674, v7667);
module_fn_297(v7666, v7680);
}
}
return v7666;
}
function module_fn_301(p_s) {
let v7683 = rt_dictionary();
let v7684 = v7683;
let v7685 = 0n;
let v7686 = 0n;
while (true) {
let v7687 = rt_bytes(p_s);
if (!((v7686<v7687))) break;
let v7689 = rt_byteAt(p_s, v7686);
if ((v7689==10n)) {
let v7691 = v7686;
let v7692 = (v7686>v7685);
if (v7692) {
let v7693 = rt_sub(v7686, 1n);
let v7694 = rt_byteAt(p_s, v7693);
v7692 = (v7694==13n); }
if (v7692) {
let v7696 = rt_sub(v7691, 1n);
v7691 = v7696;
}
let v7697 = rt_cut(p_s, v7685, v7691);
module_fn_297(v7684, v7697);
let v7698 = rt_add(v7686, 1n);
v7685 = v7698;
}
let v7699 = rt_add(v7686, 1n);
v7686 = v7699;
}
if ((v7685<v7686)) {
let v7701 = rt_cut(p_s, v7685, v7686);
module_fn_297(v7684, v7701);
}
return v7684;
}
function module_fn_302(p_t, p_separator) {
let v7704 = rt_dictionary();
let v7705 = v7704;
let v7706 = 0n;
while (true) {
let v7707 = module_fn_296(p_t);
if (!((v7706<v7707))) break;
if ((v7706>0n)) {
rt_pushText(v7705, p_separator);
}
let v7710 = module_fn_298(p_t, v7706);
rt_pushText(v7705, v7710);
let v7711 = rt_add(v7706, 1n);
v7706 = v7711;
}
let v7712 = rt_finish(v7705);
return v7712;
}
function module_fn_303(p_s, p_target, p_replacement) {
let v7715 = module_fn_299(p_s, p_target);
let v7716 = module_fn_302(v7715, p_replacement);
let v7717 = v7716;
if (!rt_eq(p_target, "")) {
return v7717;
}
if (rt_eq(p_s, "")) {
return p_replacement;
}
let v7720 = rt_concat(p_replacement, v7717);
let v7721 = rt_concat(v7720, p_replacement);
return v7721;
}
function module_fn_304(p_s, p_target) {
if (rt_eq(p_target, "")) {
let v7725 = module_fn_282(p_s);
let v7726 = rt_add(v7725, 1n);
return v7726;
}
let v7727 = module_fn_299(p_s, p_target);
let v7728 = module_fn_296(v7727);
let v7729 = rt_sub(v7728, 1n);
return v7729;
}
function module_fn_305(p_s, p_upperCase) {
let v7732 = rt_dictionary();
let v7733 = v7732;
let v7734 = 0n;
while (true) {
let v7735 = rt_bytes(p_s);
if (!((v7734<v7735))) break;
let v7737 = rt_byteAt(p_s, v7734);
let v7738 = v7737;
let v7739 = module_fn_281(p_s, v7734);
let v7740 = v7739;
let v7741 = p_upperCase;
if (v7741) {
v7741 = (v7738>=97n); }
let v7742 = v7741;
if (v7742) {
v7742 = (v7738<=122n); }
if (v7742) {
let v7744 = rt_sub(v7738, 32n);
let v7745 = rt_scalarText(v7744);
rt_pushText(v7733, v7745);
}
else {
let v7746 = (!p_upperCase);
if (v7746) {
v7746 = (v7738>=65n); }
let v7747 = v7746;
if (v7747) {
v7747 = (v7738<=90n); }
if (v7747) {
let v7749 = rt_add(v7738, 32n);
let v7750 = rt_scalarText(v7749);
rt_pushText(v7733, v7750);
}
else {
let v7752 = rt_cut(p_s, v7734, v7740);
rt_pushText(v7733, v7752);
}
}
v7734 = v7740;
}
let v7753 = rt_finish(v7733);
return v7753;
}
function module_fn_306(p_s) {
let v7756 = module_fn_305(p_s, true);
return v7756;
}
function module_fn_307(p_s) {
let v7759 = module_fn_305(p_s, false);
return v7759;
}
reset(); g_main();
