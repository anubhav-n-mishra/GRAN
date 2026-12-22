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
function rt_resource(file) {
    const root = process.env.GRAN_HOME || process.cwd();
    return rt_readText(path.join(root, file)).replaceAll("\r\n", "\n");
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
module_fn_14(p_t, "movq %rbp,%rdi", "4889ef");
let v380 = rt_lookup(p_t, "frame64");
let v381 = rt_concat(v380, "_map");
module_fn_16(p_t, v381, "%rsi");
let v382 = rt_digits(p_count);
let v383 = g_cat("movq $", v382, ",%rdx");
let v384 = module_fn_48(p_count, 4n);
let v385 = rt_concat("ba", v384);
module_fn_14(p_t, v383, v385);
let v386 = rt_lookup(p_t, "suspends");
if (!rt_eq(v386, "")) {
let v388 = module_fn_19(p_t);
let v389 = v388;
let v390 = module_fn_19(p_t);
let v391 = v390;
let v392 = rt_lookup(p_t, "return");
let v393 = v392;
let v394 = 105n;
if (!rt_eq(v393, "Unit")) {
let v396 = module_fn_21(p_t, v393);
let v397 = rt_byteAt(v396, 0n);
v394 = v397;
}
let v398 = module_fn_12(p_t);
if (v398) {
module_fn_54(p_t, "488d0d", v389, true);
}
else {
let v401 = g_cat("leaq ", v389, "(%rip),%rcx");
module_fn_13(p_t, v401);
}
let v402 = rt_digits(v394);
let v403 = g_cat("movq $", v402, ",%r8");
let v404 = module_fn_48(v394, 4n);
let v405 = rt_concat("41b8", v404);
module_fn_14(p_t, v403, v405);
module_fn_15(p_t, "call ", "gran_spawn");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_20(p_t, v389);
let v406 = rt_lookup(p_t, "frame64");
module_fn_29(p_t, v406);
module_fn_14(p_t, "movq %rbp,%rsi", "4889ee");
module_fn_15(p_t, "call ", "gran_resume");
module_fn_14(p_t, "testq %rax,%rax", "4885c0");
module_fn_15(p_t, "je ", v391);
module_fn_14(p_t, "jmp *%rax", "ffe0");
module_fn_20(p_t, v391);
return;
}
module_fn_15(p_t, "call ", "gran_enter");
module_fn_18(p_t, "-8(%rbp)", "%rax", false);
}
function module_fn_31(p_t, p_job, p_k) {
let v409 = module_fn_19(p_t);
let v410 = v409;
module_fn_18(p_t, p_job.m_code, "%rdi", true);
module_fn_16(p_t, v410, "%rsi");
module_fn_14(p_t, "movq %rbp,%rdx", "4889ea");
module_fn_15(p_t, "call ", "gran_pause");
module_fn_18(p_t, "-8(%rbp)", "%rdi", true);
module_fn_15(p_t, "call ", "gran_leave");
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_20(p_t, v410);
module_fn_15(p_t, "call ", "gran_answer");
let v411 = module_fn_25(p_t, p_k);
return v411;
}
function module_fn_32(p_t, p_value) {
let v414 = rt_lookup(p_t, "suspends");
if (!rt_eq(v414, "")) {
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
let v421 = rt_lookup(p_t, "frame64");
let v422 = v421;
let v423 = rt_lookup(p_t, "slots64");
let v424 = v423;
let v425 = g_cat(".set ", v422, "_size,");
let v426 = rt_bytes(v424);
let v427 = rt_add(v426, 2n);
let v428 = rt_div(v427, 2n);
let v429 = rt_mul(v428, 16n);
let v430 = rt_digits(v429);
let v431 = g_cat(v425, v430, "");
module_fn_13(p_t, v431);
let v432 = module_fn_12(p_t);
if (v432) {
let v434 = rt_concat(v422, "_size");
let v435 = rt_bytes(v424);
let v436 = rt_add(v435, 2n);
let v437 = rt_div(v436, 2n);
let v438 = rt_mul(v437, 16n);
let v439 = rt_digits(v438);
module_fn_52(p_t, v434, v439);
}
let v440 = rt_concat(v422, "_map");
let v441 = g_cat("\"", v424, "\"");
module_fn_17(p_t, v440, v441);
}
function module_fn_34(p_t, p_values, p_record) {
let v444 = 0n;
let v445 = 0n;
let v446 = 0n;
while (true) {
let v447 = rt_bytes(p_values);
let v448 = (v444<=v447);
if (v448) {
v448 = !rt_eq(p_values, ""); }
if (!(v448)) break;
let v450 = rt_bytes(p_values);
let v451 = (v444==v450);
if (!v451) {
let v452 = rt_byteAt(p_values, v444);
v451 = (v452==44n); }
if (v451) {
let v454 = rt_cut(p_values, v445, v444);
let v455 = v454;
if (p_record) {
module_fn_18(p_t, v455, "%rcx", true);
let v457 = module_fn_12(p_t);
if (v457) {
let v459 = rt_mul(v446, 8n);
let v460 = rt_add(8n, v459);
let v461 = module_fn_48(v460, 4n);
let v462 = rt_concat("488988", v461);
module_fn_51(p_t, v462);
}
let v463 = rt_mul(v446, 8n);
let v464 = rt_add(8n, v463);
let v465 = rt_digits(v464);
let v466 = g_cat("movq %rcx,", v465, "(%rax)");
module_fn_13(p_t, v466);
}
else {
let v468 = module_fn_23(p_t, v446);
module_fn_18(p_t, v455, v468, true);
}
let v469 = rt_add(v446, 1n);
v446 = v469;
let v470 = rt_add(v444, 1n);
v444 = v470;
let v471 = rt_add(v444, 1n);
v445 = v471;
}
let v472 = rt_add(v444, 1n);
v444 = v472;
}
}
function module_fn_35(p_t, p_k, p_symbol, p_values) {
module_fn_34(p_t, p_values, false);
module_fn_15(p_t, "call ", p_symbol);
let v475 = rt_eq(p_k, "Bool");
if (!v475) {
v475 = rt_eq(p_k, "Byte"); }
if (v475) {
module_fn_14(p_t, "movzbq %al,%rax", "480fb6c0");
}
let v477 = module_fn_25(p_t, p_k);
return v477;
}
function module_fn_36(p_t, p_name, p_values) {
let v480 = g_key("params", p_name);
let v481 = rt_lookup(p_t, v480);
let v482 = v481;
let v483 = "";
let v484 = 0n;
let v485 = 0n;
while (true) {
let v486 = rt_bytes(v482);
if (!((v485<v486))) break;
let v488 = rt_byteAt(v482, v485);
if ((v488==58n)) {
let v490 = rt_cut(v482, v484, v485);
let v491 = module_fn_21(p_t, v490);
let v492 = rt_concat(v483, v491);
v483 = v492;
let v493 = rt_add(v485, 1n);
v484 = v493;
}
let v494 = rt_add(v485, 1n);
v485 = v494;
}
let v495 = module_fn_19(p_t);
let v496 = v495;
let v497 = g_cat("\"", v483, "\"");
module_fn_17(p_t, v496, v497);
module_fn_16(p_t, v496, "%rdi");
module_fn_15(p_t, "call ", "gran_record");
module_fn_34(p_t, p_values, true);
let v498 = module_fn_25(p_t, p_name);
return v498;
}
function module_fn_37(p_t, p_v, p_id, p_k) {
module_fn_18(p_t, p_v.m_code, "%rax", true);
let v501 = module_fn_12(p_t);
if (v501) {
let v503 = rt_concat("disp:", p_id);
let v504 = rt_lookup(p_t, v503);
let v505 = rt_number(v504);
let v506 = module_fn_48(v505, 4n);
let v507 = rt_concat("488b80", v506);
module_fn_51(p_t, v507);
}
let v508 = rt_concat("disp:", p_id);
let v509 = rt_lookup(p_t, v508);
let v510 = g_cat("movq ", v509, "(%rax),%rax");
module_fn_13(p_t, v510);
let v511 = module_fn_25(p_t, p_k);
return v511;
}
function module_fn_38(p_t, p_op, p_a, p_b) {
let v514 = "e";
if (rt_eq(p_a.m_kind, "Str")) {
let v516 = g_cat(p_a.m_code, ", ", p_b.m_code);
module_fn_34(p_t, v516, false);
module_fn_15(p_t, "call ", "gran_eq");
module_fn_14(p_t, "testb %al,%al", "84c0");
v514 = "ne";
if (rt_eq(p_op, "!=")) {
v514 = "e";
}
}
else {
let v519 = rt_eq(p_a.m_kind, "Int");
module_fn_18(p_t, p_a.m_code, "%rax", true);
let v520 = module_fn_12(p_t);
if (v520) {
let v522 = module_fn_50(p_b.m_code);
let v523 = rt_concat("483b85", v522);
module_fn_51(p_t, v523);
}
let v524 = g_cat("cmpq ", p_b.m_code, ",%rax");
module_fn_13(p_t, v524);
if (rt_eq(p_op, "!=")) {
v514 = "ne";
}
if (rt_eq(p_op, "<")) {
v514 = "b";
if (v519) {
v514 = "l";
}
}
if (rt_eq(p_op, "<=")) {
v514 = "be";
if (v519) {
v514 = "le";
}
}
if (rt_eq(p_op, ">")) {
v514 = "a";
if (v519) {
v514 = "g";
}
}
if (rt_eq(p_op, ">=")) {
v514 = "ae";
if (v519) {
v514 = "ge";
}
}
}
let v534 = module_fn_12(p_t);
if (v534) {
let v536 = "94";
if (rt_eq(v514, "ne")) {
v536 = "95";
}
if (rt_eq(v514, "b")) {
v536 = "92";
}
if (rt_eq(v514, "be")) {
v536 = "96";
}
if (rt_eq(v514, "a")) {
v536 = "97";
}
if (rt_eq(v514, "ae")) {
v536 = "93";
}
if (rt_eq(v514, "l")) {
v536 = "9c";
}
if (rt_eq(v514, "le")) {
v536 = "9e";
}
if (rt_eq(v514, "g")) {
v536 = "9f";
}
if (rt_eq(v514, "ge")) {
v536 = "9d";
}
let v546 = g_cat("0f", v536, "c0480fb6c0");
module_fn_51(p_t, v546);
}
let v547 = g_cat("set", v514, " %al\nmovzbq %al,%rax");
module_fn_13(p_t, v547);
let v548 = module_fn_25(p_t, "Bool");
return v548;
}
function module_fn_39(p_t, p_items, p_k, p_element) {
let v551 = module_fn_21(p_t, p_element);
let v552 = rt_byteAt(v551, 0n);
let v553 = rt_digits(v552);
let v554 = module_fn_26(p_t, "Int", v553);
let v555 = v554;
let v556 = module_fn_35(p_t, p_k, "gran_empty", v555.m_code);
let v557 = v556;
let v558 = 0n;
let v559 = 0n;
while (true) {
let v560 = rt_bytes(p_items);
let v561 = (v559<=v560);
if (v561) {
v561 = !rt_eq(p_items, ""); }
if (!(v561)) break;
let v563 = rt_bytes(p_items);
let v564 = (v559==v563);
if (!v564) {
let v565 = rt_byteAt(p_items, v559);
v564 = (v565==44n); }
if (v564) {
let v567 = rt_cut(p_items, v558, v559);
let v568 = g_cat(v557.m_code, ", ", v567);
let v569 = module_fn_35(p_t, p_k, "gran_append", v568);
v557 = v569;
let v570 = rt_add(v559, 1n);
v559 = v570;
let v571 = rt_add(v559, 1n);
v558 = v571;
}
let v572 = rt_add(v559, 1n);
v559 = v572;
}
return v557;
}
function module_fn_40(p_t, p_k, p_inner, p_v, p_ok) {
let v575 = module_fn_21(p_t, p_inner);
let v576 = rt_byteAt(v575, 0n);
let v577 = rt_digits(v576);
let v578 = module_fn_26(p_t, "Int", v577);
let v579 = v578;
let v580 = "0";
if (p_ok) {
v580 = "1";
}
let v582 = module_fn_26(p_t, "Bool", v580);
let v583 = v582;
let v584 = g_cat(v579.m_code, ", ", v583.m_code);
let v585 = g_cat(p_v, ", ", v584);
let v586 = module_fn_35(p_t, p_k, "gran_wrap", v585);
return v586;
}
function module_fn_41(p_t, p_value, p_present, p_skip) {
let v589 = module_fn_35(p_t, "Bool", "gran_present", p_value.m_code);
let v590 = v589;
let v591 = "jne ";
if (p_present) {
v591 = "je ";
}
module_fn_27(p_t, v590.m_code, v591, p_skip);
}
function module_fn_42(p_t, p_op, p_a, p_b) {
let v595 = g_cat("\"", p_op, "\"");
let v596 = module_fn_26(p_t, "Str", v595);
let v597 = v596;
let v598 = "0";
if (rt_eq(p_a.m_kind, "F32")) {
v598 = "1";
}
let v600 = module_fn_26(p_t, "Bool", v598);
let v601 = v600;
let v602 = p_a.m_kind;
let v603 = g_precedence(p_op);
if ((v603<=4n)) {
v602 = "Bool";
}
let v605 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v606 = g_cat(v597.m_code, ", ", v601.m_code);
let v607 = g_cat(v605, ", ", v606);
let v608 = v607;
let v609 = module_fn_35(p_t, v602, "gran_floatOp", v608);
return v609;
}
function module_fn_43(p_t, p_scope) {
rt_put(p_t, "captures", "");
rt_put(p_t, "captureCount", "0");
let v612 = rt_lookup(p_t, "frame64");
rt_put(p_t, "outerFrame", v612);
let v613 = rt_lookup(p_t, "slots64");
rt_put(p_t, "outerSlots", v613);
let v614 = rt_concat(".Lclosure", p_scope);
let v615 = v614;
let v616 = g_key("symbol", v615);
rt_put(p_t, v616, v615);
let v617 = rt_concat(v615, "_end");
module_fn_15(p_t, "jmp ", v617);
module_fn_28(p_t, v615);
let v618 = module_fn_22(p_t, "Int");
let v619 = v618;
let v620 = module_fn_22(p_t, "Ints");
let v621 = v620;
module_fn_18(p_t, v619, "%rdi", false);
module_fn_18(p_t, v621, "%rsi", false);
}
function module_fn_44(p_t, p_scope, p_result, p_captures) {
module_fn_18(p_t, p_result, "%rax", true);
module_fn_14(p_t, "leave\nret", "c9c3");
module_fn_33(p_t);
let v624 = rt_lookup(p_t, "outerFrame");
rt_put(p_t, "frame64", v624);
let v625 = rt_lookup(p_t, "outerSlots");
rt_put(p_t, "slots64", v625);
let v626 = rt_concat(".Lclosure", p_scope);
let v627 = v626;
let v628 = rt_concat(v627, "_end");
module_fn_20(p_t, v628);
let v629 = module_fn_39(p_t, p_captures, "Ints", "Int");
let v630 = v629;
module_fn_16(p_t, v627, "%rax");
let v631 = module_fn_25(p_t, "Int");
let v632 = v631;
let v633 = g_cat(v632.m_code, ", ", v630.m_code);
let v634 = module_fn_35(p_t, "IntFn", "gran_closure", v633);
return v634;
}
function module_fn_45(p_t, p_raw) {
let v637 = module_fn_26(p_t, "Str", "\"\"");
let v638 = v637;
let v639 = 1n;
let v640 = 1n;
while (true) {
let v641 = rt_bytes(p_raw);
if (!((v639<v641))) break;
let v643 = rt_byteAt(p_raw, v639);
let v644 = (v643==123n);
if (!v644) {
let v645 = rt_bytes(p_raw);
let v646 = rt_sub(v645, 1n);
v644 = (v639==v646); }
if (v644) {
let v648 = rt_cut(p_raw, v640, v639);
let v649 = g_cat("\"", v648, "\"");
let v650 = module_fn_26(p_t, "Str", v649);
let v651 = v650;
let v652 = g_cat(v638.m_code, ", ", v651.m_code);
let v653 = module_fn_35(p_t, "Str", "gran_concat", v652);
v638 = v653;
let v654 = rt_bytes(p_raw);
let v655 = rt_sub(v654, 1n);
if ((v639==v655)) {
return v638;
}
let v657 = rt_add(v639, 1n);
v639 = v657;
v640 = v639;
while (true) {
let v658 = rt_bytes(p_raw);
let v659 = rt_sub(v658, 1n);
let v660 = (v639<v659);
if (v660) {
let v661 = rt_byteAt(p_raw, v639);
v660 = (v661!=125n); }
if (!(v660)) break;
let v663 = rt_add(v639, 1n);
v639 = v663;
}
let v664 = rt_bytes(p_raw);
let v665 = rt_sub(v664, 1n);
if ((v639==v665)) {
g_error(p_t, "unclosed interpolation");
}
let v667 = rt_cut(p_raw, v640, v639);
let v668 = rt_lookup(p_t, "pos");
let v669 = g_variable(p_t, v667, v668);
let v670 = v669;
if (rt_eq(v670.m_kind, "Int")) {
let v672 = module_fn_35(p_t, "Str", "gran_digits", v670.m_code);
v670 = v672;
}
else {
if (rt_eq(v670.m_kind, "Bool")) {
let v674 = module_fn_35(p_t, "Str", "gran_boolText", v670.m_code);
v670 = v674;
}
else {
g_same(p_t, "Str", v670.m_kind);
}
}
let v676 = g_cat(v638.m_code, ", ", v670.m_code);
let v677 = module_fn_35(p_t, "Str", "gran_concat", v676);
v638 = v677;
let v678 = rt_add(v639, 1n);
v640 = v678;
}
let v679 = rt_add(v639, 1n);
v639 = v679;
}
return v638;
}
function module_fn_46(p_s, p_start, p_ch) {
let v682 = p_start;
while (true) {
let v683 = rt_bytes(p_s);
let v684 = (v682<v683);
if (v684) {
let v685 = rt_byteAt(p_s, v682);
v684 = (v685!=p_ch); }
if (!(v684)) break;
let v687 = rt_add(v682, 1n);
v682 = v687;
}
let v688 = rt_bytes(p_s);
if ((v682==v688)) {
rt_fail("invalid x64 runtime descriptor");
}
return v682;
}
function module_fn_47(p_n) {
let v692 = "0123456789abcdef";
let v693 = rt_div(p_n, 16n);
let v694 = v693;
let v695 = rt_rem(p_n, 16n);
let v696 = v695;
let v697 = rt_add(v694, 1n);
let v698 = rt_cut(v692, v694, v697);
let v699 = rt_add(v696, 1n);
let v700 = rt_cut(v692, v696, v699);
let v701 = rt_concat(v698, v700);
return v701;
}
function module_fn_48(p_value, p_width) {
let v704 = 0n;
let v705 = "";
let v706 = p_value;
while (true) {
if (!((v704<p_width))) break;
let v708 = rt_rem(v706, 256n);
let v709 = rt_add(v708, 256n);
let v710 = rt_rem(v709, 256n);
let v711 = v710;
let v712 = module_fn_47(v711);
let v713 = rt_concat(v705, v712);
v705 = v713;
let v714 = rt_sub(v706, v711);
let v715 = rt_div(v714, 256n);
v706 = v715;
let v716 = rt_add(v704, 1n);
v704 = v716;
}
return v705;
}
function module_fn_49(p_s) {
let v719 = 0n;
let v720 = 0n;
let v721 = 0n;
while (true) {
let v722 = rt_bytes(p_s);
if (!((v721<v722))) break;
let v724 = rt_mul(v720, 10n);
let v725 = rt_byteAt(p_s, v721);
let v726 = rt_add(v724, v725);
let v727 = rt_sub(v726, 48n);
let v728 = v727;
let v729 = rt_mul(v719, 10n);
let v730 = rt_div(v728, 4294967296n);
let v731 = rt_add(v729, v730);
v719 = v731;
let v732 = rt_rem(v728, 4294967296n);
v720 = v732;
let v733 = rt_add(v721, 1n);
v721 = v733;
}
let v734 = module_fn_48(v720, 4n);
let v735 = module_fn_48(v719, 4n);
let v736 = rt_concat(v734, v735);
return v736;
}
function module_fn_50(p_slot) {
let v739 = rt_bytes(p_slot);
let v740 = rt_sub(v739, 6n);
let v741 = rt_cut(p_slot, 0n, v740);
let v742 = rt_number(v741);
let v743 = module_fn_48(v742, 4n);
return v743;
}
function module_fn_51(p_t, p_hex) {
let v746 = rt_lookup(p_t, "chunk");
let v747 = rt_concat(v746, p_hex);
let v748 = v747;
rt_put(p_t, "chunk", v748);
let v749 = rt_lookup(p_t, "pc64");
let v750 = rt_number(v749);
let v751 = rt_bytes(p_hex);
let v752 = rt_div(v751, 2n);
let v753 = rt_add(v750, v752);
let v754 = rt_digits(v753);
rt_put(p_t, "pc64", v754);
}
function module_fn_52(p_t, p_name, p_value) {
let v757 = g_key("address", p_name);
let v758 = v757;
let v759 = rt_hasKey(p_t, v758);
if (v759) {
let v761 = rt_concat("duplicate x64 symbol ", p_name);
rt_fail(v761);
}
rt_put(p_t, v758, p_value);
}
function module_fn_53(p_t, p_name) {
let v764 = rt_lookup(p_t, "pc64");
module_fn_52(p_t, p_name, v764);
}
function module_fn_54(p_t, p_opcode, p_symbol, p_relative) {
module_fn_51(p_t, p_opcode);
let v767 = rt_lookup(p_t, "fixups");
let v768 = v767;
let v769 = rt_lookup(p_t, "pc64");
let v770 = rt_number(v769);
let v771 = rt_add(v770, 4n);
let v772 = v771;
let v773 = g_key("chunk", v768);
let v774 = rt_lookup(p_t, "chunk");
rt_put(p_t, v773, v774);
rt_put(p_t, "chunk", "");
let v775 = g_key("symbol64", v768);
rt_put(p_t, v775, p_symbol);
let v776 = 0n;
if (p_relative) {
v776 = v772;
}
let v778 = g_key("base64", v768);
let v779 = rt_digits(v776);
rt_put(p_t, v778, v779);
let v780 = rt_digits(v772);
rt_put(p_t, "pc64", v780);
let v781 = rt_number(v768);
let v782 = rt_add(v781, 1n);
let v783 = rt_digits(v782);
rt_put(p_t, "fixups", v783);
}
function module_fn_55(p_t) {
rt_put(p_t, "pc64", "0");
rt_put(p_t, "fixups", "0");
module_fn_54(p_t, "e9", "g_main", true);
}
function module_fn_56(p_t, p_name, p_quoted) {
let v788 = rt_dictionary();
let v789 = v788;
let v790 = 1n;
while (true) {
let v791 = rt_bytes(p_quoted);
let v792 = rt_sub(v791, 1n);
if (!((v790<v792))) break;
let v794 = rt_byteAt(p_quoted, v790);
let v795 = v794;
if ((v795==92n)) {
let v797 = rt_add(v790, 1n);
v790 = v797;
let v798 = rt_byteAt(p_quoted, v790);
v795 = v798;
if ((v795==110n)) {
v795 = 10n;
}
else {
if ((v795==114n)) {
v795 = 13n;
}
else {
if ((v795==116n)) {
v795 = 9n;
}
}
}
}
let v802 = module_fn_47(v795);
rt_pushText(v789, v802);
let v803 = rt_add(v790, 1n);
v790 = v803;
}
let v804 = rt_finish(v789);
let v805 = rt_concat(v804, "00");
let v806 = v805;
let v807 = rt_bytes(v806);
let v808 = rt_div(v807, 2n);
let v809 = module_fn_48(v808, 4n);
let v810 = rt_concat("e9", v809);
module_fn_51(p_t, v810);
module_fn_53(p_t, p_name);
module_fn_51(p_t, v806);
}
function module_fn_57(p_t) {
let v813 = rt_lookup(p_t, "imageOS");
let v814 = rt_eq(v813, "--windows-x64");
let v815 = "target/portable/linux-x64.grt";
let v816 = "GRAN-x64-v1";
if (v814) {
v815 = "target/portable/windows-x64.grt";
v816 = "GRAN-pe-v1";
}
let v818 = rt_resource(v815);
let v819 = v818;
let v820 = module_fn_46(v819, 0n, 10n);
let v821 = v820;
let v822 = rt_cut(v819, 0n, v821);
if (!rt_eq(v822, v816)) {
rt_fail("incompatible x64 runtime");
}
let v824 = rt_add(v821, 1n);
v821 = v824;
while (true) {
let v825 = rt_byteAt(v819, v821);
if (!((v825!=10n))) break;
let v827 = module_fn_46(v819, v821, 32n);
let v828 = v827;
let v829 = rt_add(v828, 1n);
let v830 = module_fn_46(v819, v829, 10n);
let v831 = v830;
let v832 = rt_cut(v819, v821, v828);
let v833 = rt_add(v828, 1n);
let v834 = rt_cut(v819, v833, v831);
module_fn_52(p_t, v832, v834);
let v835 = rt_add(v831, 1n);
v821 = v835;
}
let v836 = rt_dictionary();
let v837 = v836;
let v838 = rt_lookup(p_t, "pc64");
let v839 = rt_number(v838);
let v840 = v839;
if ((v840>1073741824n)) {
rt_fail("x64 program exceeds 1 GiB");
}
let v842 = rt_add(v821, 1n);
let v843 = module_fn_46(v819, v842, 10n);
let v844 = v843;
if (v814) {
let v846 = rt_add(v821, 1n);
let v847 = rt_cut(v819, v846, v844);
let v848 = rt_number(v847);
let v849 = v848;
v821 = v844;
let v850 = rt_add(v821, 1n);
let v851 = module_fn_46(v819, v850, 10n);
v844 = v851;
let v852 = rt_add(v821, 1n);
let v853 = rt_cut(v819, v852, v844);
let v854 = rt_number(v853);
let v855 = v854;
let v856 = rt_add(v840, 511n);
let v857 = rt_div(v856, 512n);
let v858 = rt_mul(v857, 512n);
let v859 = v858;
let v860 = rt_add(v840, 4095n);
let v861 = rt_div(v860, 4096n);
let v862 = rt_mul(v861, 4096n);
let v863 = rt_add(v849, v862);
let v864 = v863;
let v865 = rt_add(v855, v859);
let v866 = [v865, v864, v840, v859];
let v867 = v866;
let v868 = 0n;
let v869 = rt_add(v844, 1n);
let v870 = v869;
while (true) {
if (!((v868<5n))) break;
let v872 = module_fn_46(v819, v870, 10n);
let v873 = v872;
let v874 = rt_cut(v819, v870, v873);
rt_pushText(v837, v874);
if ((v868<4n)) {
let v876 = rt_index(v867, v868);
let v877 = module_fn_48(v876, 4n);
rt_pushText(v837, v877);
}
let v878 = rt_add(v873, 1n);
v870 = v878;
let v879 = rt_add(v868, 1n);
v868 = v879;
}
}
else {
let v881 = rt_add(v844, 1n);
let v882 = module_fn_46(v819, v881, 10n);
let v883 = v882;
let v884 = module_fn_48(v840, 8n);
let v885 = v884;
let v886 = rt_add(v821, 1n);
let v887 = rt_cut(v819, v886, v844);
rt_pushText(v837, v887);
let v888 = rt_concat(v885, v885);
rt_pushText(v837, v888);
let v889 = rt_add(v844, 1n);
let v890 = rt_cut(v819, v889, v883);
rt_pushText(v837, v890);
}
let v891 = 0n;
while (true) {
let v892 = rt_lookup(p_t, "fixups");
let v893 = rt_number(v892);
if (!((v891<v893))) break;
let v895 = rt_digits(v891);
let v896 = v895;
let v897 = g_key("symbol64", v896);
let v898 = rt_lookup(p_t, v897);
let v899 = v898;
let v900 = g_key("address", v899);
let v901 = rt_lookup(p_t, v900);
let v902 = v901;
if (rt_eq(v902, "")) {
let v904 = rt_concat("missing x64 symbol ", v899);
rt_fail(v904);
}
let v905 = rt_number(v902);
let v906 = g_key("base64", v896);
let v907 = rt_lookup(p_t, v906);
let v908 = rt_number(v907);
let v909 = rt_sub(v905, v908);
let v910 = v909;
let v911 = (v910>2147483647n);
if (!v911) {
let v912 = rt_sub(0n, 2147483648n);
v911 = (v910<v912); }
if (v911) {
rt_fail("x64 displacement out of range");
}
let v914 = g_key("chunk", v896);
let v915 = rt_lookup(p_t, v914);
rt_pushText(v837, v915);
let v916 = module_fn_48(v910, 4n);
rt_pushText(v837, v916);
let v917 = rt_add(v891, 1n);
v891 = v917;
}
let v918 = rt_lookup(p_t, "chunk");
rt_pushText(v837, v918);
if (v814) {
let v920 = rt_rem(v840, 512n);
let v921 = rt_sub(512n, v920);
let v922 = rt_rem(v921, 512n);
let v923 = module_fn_48(0n, v922);
rt_pushText(v837, v923);
}
let v924 = rt_finish(v837);
return v924;
}
function g_x64(p_t) {
let v927 = rt_lookup(p_t, "machine");
let v928 = rt_eq(v927, "yes");
if (v928) {
let v929 = g_parsingTemplate(p_t);
v928 = (!v929); }
return v928;
}
function g_cat(p_a, p_b, p_c) {
let v932 = rt_concat(p_a, p_b);
let v933 = rt_concat(v932, p_c);
return v933;
}
function g_key(p_a, p_b) {
let v936 = g_cat(p_a, ":", p_b);
return v936;
}
function g_digit(p_b) {
let v939 = (p_b>=48n);
if (v939) {
v939 = (p_b<=57n); }
return v939;
}
function g_letter(p_b) {
let v942 = (p_b==95n);
if (!v942) {
let v943 = (p_b>=65n);
if (v943) {
v943 = (p_b<=90n); }
v942 = v943; }
let v944 = v942;
if (!v944) {
let v945 = (p_b>=97n);
if (v945) {
v945 = (p_b<=122n); }
v944 = v945; }
return v944;
}
function g_withinLimit(p_s, p_limit) {
let v948 = rt_bytes(p_s);
let v949 = (v948>1n);
if (v949) {
let v950 = rt_byteAt(p_s, 0n);
v949 = (v950==48n); }
if (v949) {
return false;
}
let v952 = rt_bytes(p_s);
let v953 = rt_bytes(p_limit);
if ((v952!=v953)) {
let v955 = rt_bytes(p_s);
let v956 = rt_bytes(p_limit);
return (v955<v956);
}
let v957 = 0n;
while (true) {
let v958 = rt_bytes(p_s);
if (!((v957<v958))) break;
let v960 = rt_byteAt(p_s, v957);
let v961 = rt_byteAt(p_limit, v957);
if ((v960!=v961)) {
let v963 = rt_byteAt(p_s, v957);
let v964 = rt_byteAt(p_limit, v957);
return (v963<v964);
}
let v965 = rt_add(v957, 1n);
v957 = v965;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v968 = rt_digits(p_line);
let v969 = g_key(p_file, v968);
let v970 = rt_digits(p_col);
let v971 = g_key(v969, v970);
return v971;
}
function g_lex(p_t, p_file, p_source) {
let v974 = 0n;
let v975 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v975, "")) {
let v977 = rt_lookup(p_t, "nextToken");
let v978 = rt_number(v977);
v974 = v978;
}
let v979 = v974;
let v980 = 1n;
let v981 = 0n;
let v982 = 0n;
let v983 = rt_bytes(p_source);
let v984 = v983;
while (true) {
if (!((v982<v984))) break;
let v986 = rt_byteAt(p_source, v982);
let v987 = v986;
let v988 = v982;
let v989 = rt_add(v982, 1n);
v982 = v989;
if ((v987==10n)) {
let v991 = rt_add(v980, 1n);
v980 = v991;
v981 = v982;
}
else {
let v992 = (v987==47n);
if (v992) {
let v993 = rt_byteAt(p_source, v982);
v992 = (v993==47n); }
if (v992) {
while (true) {
let v995 = (v982<v984);
if (v995) {
let v996 = rt_byteAt(p_source, v982);
v995 = (v996!=10n); }
if (!(v995)) break;
let v998 = rt_add(v982, 1n);
v982 = v998;
}
}
else {
let v999 = (v987!=32n);
if (v999) {
v999 = (v987!=13n); }
let v1000 = v999;
if (v1000) {
v1000 = (v987!=9n); }
if (v1000) {
let v1002 = rt_sub(v988, v981);
let v1003 = rt_add(v1002, 1n);
let v1004 = g_location(p_file, v980, v1003);
let v1005 = v1004;
let v1006 = g_letter(v987);
if (v1006) {
while (true) {
let v1008 = rt_byteAt(p_source, v982);
let v1009 = g_letter(v1008);
let v1010 = v1009;
if (!v1010) {
let v1011 = rt_byteAt(p_source, v982);
let v1012 = g_digit(v1011);
v1010 = v1012; }
if (!(v1010)) break;
let v1014 = rt_add(v982, 1n);
v982 = v1014;
}
}
else {
let v1015 = g_digit(v987);
if (v1015) {
while (true) {
let v1017 = rt_byteAt(p_source, v982);
let v1018 = g_digit(v1017);
if (!(v1018)) break;
let v1020 = rt_add(v982, 1n);
v982 = v1020;
}
let v1021 = rt_cut(p_source, v988, v982);
let v1022 = v1021;
let v1023 = rt_byteAt(p_source, v982);
let v1024 = v1023;
let v1025 = (v1024==46n);
if (!v1025) {
v1025 = (v1024==101n); }
let v1026 = v1025;
if (!v1026) {
v1026 = (v1024==69n); }
let v1027 = v1026;
if (!v1027) {
v1027 = (v1024==102n); }
if (v1027) {
let v1029 = rt_bytes(v1022);
let v1030 = (v1029>1n);
if (v1030) {
v1030 = (v987==48n); }
if (v1030) {
let v1032 = rt_concat(v1005, ": leading zero");
rt_fail(v1032);
}
if ((v1024==46n)) {
let v1034 = rt_add(v982, 1n);
v982 = v1034;
let v1035 = rt_byteAt(p_source, v982);
let v1036 = g_digit(v1035);
if ((!v1036)) {
let v1038 = rt_concat(v1005, ": expected decimal digits");
rt_fail(v1038);
}
while (true) {
let v1039 = rt_byteAt(p_source, v982);
let v1040 = g_digit(v1039);
if (!(v1040)) break;
let v1042 = rt_add(v982, 1n);
v982 = v1042;
}
}
let v1043 = rt_byteAt(p_source, v982);
let v1044 = (v1043==101n);
if (!v1044) {
let v1045 = rt_byteAt(p_source, v982);
v1044 = (v1045==69n); }
if (v1044) {
let v1047 = rt_add(v982, 1n);
v982 = v1047;
let v1048 = rt_byteAt(p_source, v982);
let v1049 = (v1048==43n);
if (!v1049) {
let v1050 = rt_byteAt(p_source, v982);
v1049 = (v1050==45n); }
if (v1049) {
let v1052 = rt_add(v982, 1n);
v982 = v1052;
}
let v1053 = rt_byteAt(p_source, v982);
let v1054 = g_digit(v1053);
if ((!v1054)) {
let v1056 = rt_concat(v1005, ": expected exponent digits");
rt_fail(v1056);
}
while (true) {
let v1057 = rt_byteAt(p_source, v982);
let v1058 = g_digit(v1057);
if (!(v1058)) break;
let v1060 = rt_add(v982, 1n);
v982 = v1060;
}
}
let v1061 = rt_cut(p_source, v988, v982);
let v1062 = v1061;
if ((v1024==102n)) {
let v1064 = rt_concat(v1062, ".0");
v1062 = v1064;
}
let v1065 = "F64";
let v1066 = rt_byteAt(p_source, v982);
if ((v1066==102n)) {
let v1068 = rt_add(v982, 3n);
if ((v1068>v984)) {
let v1070 = rt_concat(v1005, ": invalid float width");
rt_fail(v1070);
}
let v1071 = rt_add(v982, 3n);
let v1072 = rt_cut(p_source, v982, v1071);
let v1073 = v1072;
if (rt_eq(v1073, "f32")) {
v1065 = "F32";
}
else {
if (!rt_eq(v1073, "f64")) {
let v1076 = rt_concat(v1005, ": invalid float width");
rt_fail(v1076);
}
}
let v1077 = rt_add(v982, 3n);
v982 = v1077;
}
let v1078 = rt_finiteLiteral(v1062, rt_eq(v1065, "F32"));
if ((!v1078)) {
let v1080 = rt_concat(v1065, " literal");
let v1081 = g_cat(v1005, ": overflowing ", v1080);
rt_fail(v1081);
}
let v1082 = rt_cut(p_source, v988, v982);
let v1083 = v1082;
let v1084 = g_key("floatKind", v1083);
rt_put(p_t, v1084, v1065);
let v1085 = g_key("floatValue", v1083);
rt_put(p_t, v1085, v1062);
}
else {
if ((v1024==117n)) {
let v1087 = rt_add(v982, 1n);
v982 = v1087;
let v1088 = rt_byteAt(p_source, v982);
if ((v1088==56n)) {
let v1090 = rt_add(v982, 1n);
v982 = v1090;
let v1091 = g_withinLimit(v1022, "255");
if ((!v1091)) {
let v1093 = rt_concat(v1005, ": invalid Byte literal");
rt_fail(v1093);
}
}
else {
let v1094 = g_withinLimit(v1022, "18446744073709551615");
if ((!v1094)) {
let v1096 = rt_concat(v1005, ": invalid UInt literal");
rt_fail(v1096);
}
}
}
else {
let v1097 = rt_integerLiteral(v1022);
if ((!v1097)) {
let v1099 = rt_concat(v1005, ": invalid or out-of-range Int literal");
rt_fail(v1099);
}
}
}
}
else {
if ((v987==34n)) {
while (true) {
let v1101 = (v982<v984);
if (v1101) {
let v1102 = rt_byteAt(p_source, v982);
v1101 = (v1102!=34n); }
if (!(v1101)) break;
let v1104 = rt_byteAt(p_source, v982);
let v1105 = v1104;
if ((v1105<32n)) {
let v1107 = rt_concat(v1005, ": control character or newline in string");
rt_fail(v1107);
}
if ((v1105==92n)) {
let v1109 = rt_add(v982, 1n);
v982 = v1109;
let v1110 = rt_byteAt(p_source, v982);
let v1111 = v1110;
let v1112 = (v1111!=92n);
if (v1112) {
v1112 = (v1111!=34n); }
let v1113 = v1112;
if (v1113) {
v1113 = (v1111!=110n); }
let v1114 = v1113;
if (v1114) {
v1114 = (v1111!=114n); }
let v1115 = v1114;
if (v1115) {
v1115 = (v1111!=116n); }
if (v1115) {
let v1117 = rt_concat(v1005, ": unsupported escape");
rt_fail(v1117);
}
}
let v1118 = rt_add(v982, 1n);
v982 = v1118;
}
if ((v982==v984)) {
let v1120 = rt_concat(v1005, ": unterminated string");
rt_fail(v1120);
}
let v1121 = rt_add(v982, 1n);
v982 = v1121;
}
else {
let v1123 = (v987>127n);
if (!v1123) {
v1123 = (v987==0n); }
if (v1123) {
let v1125 = rt_concat(v1005, ": invalid character outside string");
rt_fail(v1125);
}
let v1126 = (v982<v984);
if (v1126) {
let v1127 = rt_byteAt(p_source, v982);
v1126 = (v1127<128n); }
if (v1126) {
let v1129 = rt_add(v982, 1n);
let v1130 = rt_cut(p_source, v988, v1129);
let v1131 = v1130;
let v1132 = rt_eq(v1131, "==");
if (!v1132) {
v1132 = rt_eq(v1131, "!="); }
let v1133 = v1132;
if (!v1133) {
v1133 = rt_eq(v1131, "<="); }
let v1134 = v1133;
if (!v1134) {
v1134 = rt_eq(v1131, ">="); }
let v1135 = v1134;
if (!v1135) {
v1135 = rt_eq(v1131, "->"); }
let v1136 = v1135;
if (!v1136) {
v1136 = rt_eq(v1131, "=>"); }
let v1137 = v1136;
if (!v1137) {
v1137 = rt_eq(v1131, "::"); }
let v1138 = v1137;
if (!v1138) {
v1138 = rt_eq(v1131, "+="); }
let v1139 = v1138;
if (!v1139) {
v1139 = rt_eq(v1131, "-="); }
let v1140 = v1139;
if (!v1140) {
v1140 = rt_eq(v1131, "*="); }
let v1141 = v1140;
if (!v1141) {
v1141 = rt_eq(v1131, "&&"); }
let v1142 = v1141;
if (!v1142) {
v1142 = rt_eq(v1131, "||"); }
if (v1142) {
let v1144 = rt_add(v982, 1n);
v982 = v1144;
}
}
}
}
}
let v1145 = rt_cut(p_source, v988, v982);
let v1146 = v1145;
let v1147 = rt_eq(v1146, "::");
if (v1147) {
v1147 = (v974>v979); }
if (v1147) {
let v1149 = rt_sub(v974, 1n);
let v1150 = rt_digits(v1149);
let v1151 = rt_lookup(p_t, v1150);
let v1152 = g_key("uses", v1151);
rt_put(p_t, v1152, "yes");
}
let v1153 = rt_lookup(p_t, "debugFile");
if (rt_eq(v1153, p_file)) {
let v1155 = rt_digits(v974);
let v1156 = g_key("line", v1155);
let v1157 = rt_digits(v980);
rt_put(p_t, v1156, v1157);
}
let v1158 = rt_digits(v974);
rt_put(p_t, v1158, v1146);
let v1159 = rt_digits(v974);
let v1160 = rt_concat("@", v1159);
rt_put(p_t, v1160, v1005);
let v1161 = rt_add(v974, 1n);
v974 = v1161;
}
}
}
}
let v1162 = rt_digits(v974);
let v1163 = rt_concat("@", v1162);
let v1164 = rt_sub(v982, v981);
let v1165 = rt_add(v1164, 1n);
let v1166 = g_location(p_file, v980, v1165);
rt_put(p_t, v1163, v1166);
let v1167 = rt_digits(v979);
rt_put(p_t, "pos", v1167);
let v1168 = rt_add(v974, 1n);
let v1169 = rt_digits(v1168);
rt_put(p_t, "nextToken", v1169);
}
function g_peek(p_t) {
let v1172 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v1172, "")) {
return "=";
}
let v1174 = rt_lookup(p_t, "pos");
let v1175 = rt_lookup(p_t, v1174);
return v1175;
}
function g_errorAt(p_t, p_token, p_message) {
let v1178 = rt_concat("@", p_token);
let v1179 = rt_lookup(p_t, v1178);
let v1180 = v1179;
let v1181 = rt_lookup(p_t, p_token);
let v1182 = v1181;
if (rt_eq(v1182, "")) {
v1182 = "end of file";
}
let v1184 = g_cat(v1180, ": ", p_message);
let v1185 = g_cat(v1184, ", found ", v1182);
rt_fail(v1185);
}
function g_error(p_t, p_message) {
let v1188 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v1188, "")) {
let v1190 = rt_lookup(p_t, "pendingEquals");
let v1191 = g_cat(v1190, ": ", p_message);
rt_fail(v1191);
}
let v1192 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v1192, p_message);
}
function g_take(p_t) {
let v1195 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v1195, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v1197 = g_peek(p_t);
let v1198 = v1197;
if (rt_eq(v1198, "")) {
g_error(p_t, "unexpected end of file");
}
let v1200 = rt_lookup(p_t, "pos");
let v1201 = rt_number(v1200);
let v1202 = rt_add(v1201, 1n);
let v1203 = rt_digits(v1202);
rt_put(p_t, "pos", v1203);
return v1198;
}
function g_accept(p_t, p_word) {
let v1206 = g_peek(p_t);
if (rt_eq(v1206, p_word)) {
let v1208 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v1211 = g_accept(p_t, p_word);
if ((!v1211)) {
let v1213 = rt_concat("expected ", p_word);
g_error(p_t, v1213);
}
}
function g_identifier(p_t) {
let v1216 = g_peek(p_t);
let v1217 = v1216;
let v1218 = rt_byteAt(v1217, 0n);
let v1219 = g_letter(v1218);
let v1220 = (!v1219);
if (!v1220) {
v1220 = rt_eq(v1217, "true"); }
let v1221 = v1220;
if (!v1221) {
v1221 = rt_eq(v1217, "false"); }
let v1222 = v1221;
if (!v1222) {
v1222 = rt_eq(v1217, "if"); }
let v1223 = v1222;
if (!v1223) {
v1223 = rt_eq(v1217, "while"); }
let v1224 = v1223;
if (!v1224) {
v1224 = rt_eq(v1217, "else"); }
let v1225 = v1224;
if (!v1225) {
v1225 = rt_eq(v1217, "let"); }
let v1226 = v1225;
if (!v1226) {
v1226 = rt_eq(v1217, "var"); }
let v1227 = v1226;
if (!v1227) {
v1227 = rt_eq(v1217, "return"); }
let v1228 = v1227;
if (!v1228) {
v1228 = rt_eq(v1217, "struct"); }
let v1229 = v1228;
if (!v1229) {
v1229 = rt_eq(v1217, "fn"); }
let v1230 = v1229;
if (!v1230) {
v1230 = rt_eq(v1217, "match"); }
if (v1230) {
g_error(p_t, "expected identifier");
}
let v1232 = g_take(p_t);
return v1232;
}
function g_scalarInt(p_k) {
let v1235 = rt_eq(p_k, "Int");
if (!v1235) {
v1235 = rt_eq(p_k, "UInt"); }
let v1236 = v1235;
if (!v1236) {
v1236 = rt_eq(p_k, "Byte"); }
return v1236;
}
function g_floating(p_k) {
let v1239 = rt_eq(p_k, "F32");
if (!v1239) {
v1239 = rt_eq(p_k, "F64"); }
return v1239;
}
function g_closeType(p_t) {
let v1242 = g_peek(p_t);
if (rt_eq(v1242, ">=")) {
let v1244 = rt_lookup(p_t, "pos");
let v1245 = rt_concat("@", v1244);
let v1246 = rt_lookup(p_t, v1245);
let v1247 = v1246;
let v1248 = g_take(p_t);
rt_put(p_t, "pendingEquals", v1247);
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
let v1254 = rt_concat("Vec_", p_item);
let v1255 = v1254;
let v1256 = g_key("element", v1255);
rt_put(p_t, v1256, p_item);
return v1255;
}
function g_optionKind(p_t, p_item) {
let v1259 = rt_concat("Opt_", p_item);
let v1260 = v1259;
let v1261 = g_key("optional", v1260);
let v1262 = rt_lookup(p_t, v1261);
if (rt_eq(v1262, "")) {
let v1264 = g_key("optional", v1260);
rt_put(p_t, v1264, p_item);
let v1265 = g_native(p_t);
let v1266 = v1265;
if (v1266) {
v1266 = !rt_eq(p_item, "Generic"); }
if (v1266) {
let v1268 = g_typename(p_item);
let v1269 = g_cat("typedef struct { Bool ok; ", v1268, " val; } ");
let v1270 = v1269;
let v1271 = g_typename(v1260);
let v1272 = g_cat(v1270, v1271, ";");
g_declareType(p_t, v1272);
let v1273 = g_traceField(p_item, "val");
let v1274 = g_cat("if (v->ok) { ", v1273, "}");
g_tracer(p_t, v1260, v1274);
}
}
return v1260;
}
function g_kindOf(p_t) {
let v1277 = g_identifier(p_t);
let v1278 = v1277;
let v1279 = rt_lookup(p_t, "typeVar");
if (rt_eq(v1278, v1279)) {
let v1281 = rt_lookup(p_t, "concrete");
return v1281;
}
let v1282 = rt_eq(v1278, "String");
if (!v1282) {
v1282 = rt_eq(v1278, "Text"); }
if (v1282) {
return "Str";
}
if (rt_eq(v1278, "Float")) {
return "F64";
}
let v1285 = g_floating(v1278);
if (v1285) {
return v1278;
}
if (rt_eq(v1278, "Task")) {
g_requireToken(p_t, "<");
let v1288 = "Unit";
let v1289 = g_accept(p_t, "Unit");
if ((!v1289)) {
let v1291 = g_kindOf(p_t);
v1288 = v1291;
}
g_closeType(p_t);
let v1292 = g_taskKind(p_t, v1288);
return v1292;
}
if (rt_eq(v1278, "Result")) {
g_requireToken(p_t, "<");
let v1294 = g_kindOf(p_t);
let v1295 = v1294;
let v1296 = rt_eq(v1295, "Generic");
if (!v1296) {
let v1297 = g_key("payload", v1295);
let v1298 = rt_lookup(p_t, v1297);
v1296 = !rt_eq(v1298, ""); }
if (v1296) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v1300 = g_kindOf(p_t);
g_same(p_t, "Str", v1300);
g_closeType(p_t);
let v1301 = rt_concat("Res_", v1295);
let v1302 = v1301;
let v1303 = g_key("payload", v1302);
let v1304 = rt_lookup(p_t, v1303);
if (rt_eq(v1304, "")) {
let v1306 = g_key("payload", v1302);
rt_put(p_t, v1306, v1295);
let v1307 = g_native(p_t);
if (v1307) {
let v1309 = g_typename(v1295);
let v1310 = g_cat("typedef struct { Bool ok; ", v1309, " val; Str err; } ");
let v1311 = v1310;
let v1312 = g_typename(v1302);
let v1313 = rt_concat(v1312, ";");
let v1314 = rt_concat(v1311, v1313);
g_declareType(p_t, v1314);
let v1315 = g_traceField(v1295, "val");
let v1316 = v1315;
let v1317 = g_cat("if (v->ok) { ", v1316, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v1302, v1317);
}
}
return v1302;
}
let v1318 = rt_eq(v1278, "List");
if (!v1318) {
v1318 = rt_eq(v1278, "Option"); }
if (v1318) {
g_requireToken(p_t, "<");
let v1320 = g_kindOf(p_t);
let v1321 = v1320;
g_closeType(p_t);
if (rt_eq(v1278, "Option")) {
let v1323 = g_optionKind(p_t, v1321);
return v1323;
}
let v1324 = g_listKind(p_t, v1321);
return v1324;
}
let v1325 = g_key("enum", v1278);
let v1326 = rt_lookup(p_t, v1325);
let v1327 = !rt_eq(v1326, "");
if (!v1327) {
v1327 = rt_eq(v1278, "IntFn"); }
if (v1327) {
return v1278;
}
let v1329 = g_scalarInt(v1278);
let v1330 = (!v1329);
if (v1330) {
v1330 = !rt_eq(v1278, "Bool"); }
let v1331 = v1330;
if (v1331) {
v1331 = !rt_eq(v1278, "Str"); }
let v1332 = v1331;
if (v1332) {
v1332 = !rt_eq(v1278, "Table"); }
let v1333 = v1332;
if (v1333) {
let v1334 = g_key("struct", v1278);
let v1335 = rt_lookup(p_t, v1334);
v1333 = rt_eq(v1335, ""); }
if (v1333) {
let v1337 = rt_concat("unknown type ", v1278);
g_error(p_t, v1337);
}
return v1278;
}
function g_parsingTemplate(p_t) {
let v1340 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v1340, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v1343 = g_parsingTemplate(p_t);
let v1344 = v1343;
if (v1344) {
let v1345 = rt_eq(p_expected, "Generic");
if (!v1345) {
v1345 = rt_eq(p_actual, "Generic"); }
v1344 = v1345; }
if (v1344) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v1348 = rt_concat("expected ", p_expected);
let v1349 = g_cat(v1348, ", got ", p_actual);
g_error(p_t, v1349);
}
}
function g_native(p_t) {
let v1352 = rt_lookup(p_t, "native");
return rt_eq(v1352, "yes");
}
function g_taskKind(p_t, p_k) {
let v1355 = rt_lookup(p_t, "web");
if (rt_eq(v1355, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v1357 = rt_concat("Task_", p_k);
let v1358 = v1357;
let v1359 = g_key("joined", v1358);
rt_put(p_t, v1359, p_k);
return v1358;
}
function g_isTask(p_k) {
let v1362 = rt_bytes(p_k);
let v1363 = (v1362>=5n);
if (v1363) {
let v1364 = rt_cut(p_k, 0n, 5n);
v1363 = rt_eq(v1364, "Task_"); }
return v1363;
}
function g_inFrame(p_t) {
let v1367 = g_native(p_t);
let v1368 = v1367;
if (v1368) {
let v1369 = rt_lookup(p_t, "suspends");
v1368 = rt_eq(v1369, "yes"); }
return v1368;
}
function g_typename(p_k) {
let v1372 = g_isTask(p_k);
if (v1372) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v1375 = rt_bytes(p_k);
let v1376 = (v1375>=4n);
if (v1376) {
let v1377 = rt_cut(p_k, 0n, 4n);
v1376 = rt_eq(v1377, "Vec_"); }
if (v1376) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v1380 = g_scalarInt(p_k);
let v1381 = v1380;
if (!v1381) {
let v1382 = g_floating(p_k);
v1381 = v1382; }
let v1383 = v1381;
if (!v1383) {
v1383 = rt_eq(p_k, "Ints"); }
let v1384 = v1383;
if (!v1384) {
v1384 = rt_eq(p_k, "Bool"); }
let v1385 = v1384;
if (!v1385) {
v1385 = rt_eq(p_k, "Str"); }
let v1386 = v1385;
if (!v1386) {
v1386 = rt_eq(p_k, "Table"); }
if (v1386) {
return p_k;
}
let v1388 = rt_concat("R_", p_k);
return v1388;
}
function g_localSlot(p_t, p_k, p_id) {
let v1391 = g_inFrame(p_t);
if ((!v1391)) {
return p_id;
}
let v1393 = g_typename(p_k);
let v1394 = rt_concat(p_id, "; ");
let v1395 = g_cat(v1393, " ", v1394);
let v1396 = v1395;
let v1397 = rt_lookup(p_t, "slots");
let v1398 = rt_concat(v1397, v1396);
rt_put(p_t, "slots", v1398);
let v1399 = rt_lookup(p_t, "traces");
let v1400 = g_traceField(p_k, p_id);
let v1401 = rt_concat(v1399, v1400);
rt_put(p_t, "traces", v1401);
let v1402 = rt_concat("f->", p_id);
return v1402;
}
function g_declaration(p_t, p_k, p_id) {
let v1405 = g_inFrame(p_t);
if (v1405) {
return p_id;
}
let v1407 = g_native(p_t);
if (v1407) {
let v1409 = g_typename(p_k);
let v1410 = g_cat(v1409, " ", p_id);
return v1410;
}
let v1411 = rt_concat("let ", p_id);
return v1411;
}
function g_emit(p_t, p_line) {
let v1414 = g_x64(p_t);
let v1415 = (!v1414);
if (v1415) {
let v1416 = g_parsingTemplate(p_t);
v1415 = (!v1416); }
if (v1415) {
let v1418 = rt_concat(p_line, "\n");
rt_pushText(p_t, v1418);
}
}
function g_managed(p_k) {
let v1421 = !rt_eq(p_k, "Unit");
if (v1421) {
let v1422 = g_scalarInt(p_k);
v1421 = (!v1422); }
let v1423 = v1421;
if (v1423) {
let v1424 = g_floating(p_k);
v1423 = (!v1424); }
let v1425 = v1423;
if (v1425) {
v1425 = !rt_eq(p_k, "Bool"); }
return v1425;
}
function g_traceField(p_k, p_field) {
let v1428 = g_managed(p_k);
if ((!v1428)) {
return "";
}
let v1430 = g_typename(p_k);
let v1431 = g_cat("rt_trace_", v1430, "(&v->");
let v1432 = g_cat(v1431, p_field, "); ");
return v1432;
}
function g_tracer(p_t, p_k, p_fields) {
let v1435 = g_typename(p_k);
let v1436 = v1435;
let v1437 = g_cat("static void rt_trace_", v1436, "(void *p) { ");
let v1438 = v1437;
let v1439 = g_cat(v1438, v1436, " *v = p; (void)v; ");
let v1440 = g_cat(v1439, p_fields, "}");
g_declareType(p_t, v1440);
}
function g_root(p_t, p_k, p_id) {
let v1443 = g_native(p_t);
let v1444 = v1443;
if (v1444) {
let v1445 = g_inFrame(p_t);
v1444 = (!v1445); }
let v1446 = v1444;
if (v1446) {
let v1447 = g_managed(p_k);
v1446 = v1447; }
if (v1446) {
let v1449 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v1450 = g_typename(p_k);
let v1451 = g_cat(v1449, v1450, ");");
g_emit(p_t, v1451);
}
}
function g_saveRoots(p_t) {
let v1454 = g_native(p_t);
if ((!v1454)) {
return "";
}
let v1456 = g_inFrame(p_t);
if (v1456) {
g_emit(p_t, "rt_collect();");
return "";
}
let v1458 = g_fresh(p_t);
let v1459 = v1458;
let v1460 = g_cat("size_t ", v1459, " = rt_checkpoint();");
g_emit(p_t, v1460);
return v1459;
}
function g_restoreRoots(p_t, p_id) {
let v1463 = g_native(p_t);
let v1464 = v1463;
if (v1464) {
let v1465 = g_inFrame(p_t);
v1464 = (!v1465); }
if (v1464) {
let v1467 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v1467);
}
}
function g_declareType(p_t, p_definition) {
let v1470 = rt_lookup(p_t, "types");
let v1471 = g_cat(v1470, p_definition, "\n");
rt_put(p_t, "types", v1471);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v1474 = g_key("fn", p_name);
let v1475 = rt_lookup(p_t, v1474);
if (!rt_eq(v1475, "")) {
let v1477 = rt_concat("duplicate function ", p_name);
g_error(p_t, v1477);
}
let v1478 = g_key("fn", p_name);
rt_put(p_t, v1478, p_result);
let v1479 = g_key("params", p_name);
rt_put(p_t, v1479, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v1482 = g_key("builtin", p_name);
rt_put(p_t, v1482, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v1485 = g_key("uses", p_name);
let v1486 = rt_lookup(p_t, v1485);
let v1487 = rt_eq(v1486, "");
if (!v1487) {
let v1488 = g_key("module", p_name);
let v1489 = rt_lookup(p_t, v1488);
v1487 = !rt_eq(v1489, ""); }
let v1490 = v1487;
if (!v1490) {
let v1491 = g_key("struct", p_name);
let v1492 = rt_lookup(p_t, v1491);
v1490 = !rt_eq(v1492, ""); }
if (v1490) {
return p_n;
}
let v1494 = p_host;
if (v1494) {
let v1495 = rt_lookup(p_t, "web");
v1494 = rt_eq(v1495, "yes"); }
if (v1494) {
let v1497 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v1497);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v1499 = g_cat("selfhost/std/", p_name, ".gran");
let v1500 = v1499;
let v1501 = rt_resource(v1500);
g_lex(p_t, v1500, v1501);
let v1502 = g_key("module", p_name);
rt_put(p_t, v1502, "yes");
let v1503 = rt_concat(p_name, "::");
let v1504 = g_scan(p_t, v1500, v1503, p_n, false);
return v1504;
}
function g_standardLibrary(p_t, p_start) {
let v1507 = g_standard(p_t, "redis", p_start, true);
let v1508 = v1507;
let v1509 = g_standard(p_t, "channel", v1508, true);
v1508 = v1509;
let v1510 = g_standard(p_t, "parallel", v1508, true);
v1508 = v1510;
let v1511 = g_standard(p_t, "desktop", v1508, true);
v1508 = v1511;
let v1512 = g_standard(p_t, "async_io", v1508, true);
v1508 = v1512;
let v1513 = g_standard(p_t, "ws", v1508, true);
v1508 = v1513;
let v1514 = g_standard(p_t, "http_stream", v1508, true);
v1508 = v1514;
let v1515 = g_standard(p_t, "server", v1508, true);
v1508 = v1515;
let v1516 = g_standard(p_t, "network", v1508, true);
v1508 = v1516;
let v1517 = g_standard(p_t, "sqlite", v1508, true);
v1508 = v1517;
let v1518 = g_standard(p_t, "streams", v1508, true);
v1508 = v1518;
let v1519 = g_standard(p_t, "json", v1508, false);
v1508 = v1519;
let v1520 = g_standard(p_t, "csv", v1508, false);
v1508 = v1520;
let v1521 = g_standard(p_t, "http", v1508, true);
v1508 = v1521;
let v1522 = g_standard(p_t, "files", v1508, true);
v1508 = v1522;
let v1523 = g_standard(p_t, "console", v1508, true);
v1508 = v1523;
let v1524 = g_standard(p_t, "lists", v1508, false);
v1508 = v1524;
let v1525 = g_standard(p_t, "numbers", v1508, false);
v1508 = v1525;
let v1526 = g_standard(p_t, "algorithms", v1508, false);
v1508 = v1526;
let v1527 = g_standard(p_t, "structures", v1508, false);
v1508 = v1527;
let v1528 = g_standard(p_t, "graphs", v1508, false);
v1508 = v1528;
let v1529 = g_standard(p_t, "strings", v1508, false);
return v1529;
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
let v1532 = rt_lookup(p_t, "web");
if (rt_eq(v1532, "yes")) {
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
g_builtin(p_t, "hostHttp", "Table", "Str:Str:Str:Int:");
g_builtin(p_t, "hostError", "Unit", "Str:");
g_builtin(p_t, "hostArgc", "Int", "");
g_builtin(p_t, "readText", "Str", "Str:");
g_builtin(p_t, "saveText", "Unit", "Str:Str:");
g_builtin(p_t, "saveBinary", "Unit", "Str:Ints:");
g_builtin(p_t, "saveHex", "Unit", "Str:Str:");
g_builtin(p_t, "independent", "Bool", "");
g_builtin(p_t, "machineTarget", "Str", "");
g_builtin(p_t, "runImage", "Unit", "Str:");
g_builtin(p_t, "argument", "Str", "Int:");
g_builtin(p_t, "resource", "Str", "Str:");
g_builtin(p_t, "linkNative", "Unit", "Str:Str:");
g_builtin(p_t, "executeJS", "Unit", "Str:");
}
}
function g_typeNameAvailable(p_t, p_name) {
let v1537 = g_key("struct", p_name);
let v1538 = rt_lookup(p_t, v1537);
let v1539 = !rt_eq(v1538, "");
if (!v1539) {
let v1540 = g_key("enum", p_name);
let v1541 = rt_lookup(p_t, v1540);
v1539 = !rt_eq(v1541, ""); }
let v1542 = v1539;
if (!v1542) {
let v1543 = g_key("module", p_name);
let v1544 = rt_lookup(p_t, v1543);
v1542 = !rt_eq(v1544, ""); }
if (v1542) {
g_error(p_t, "duplicate type name");
}
let v1546 = rt_eq(p_name, "Option");
if (!v1546) {
v1546 = rt_eq(p_name, "IntFn"); }
let v1547 = v1546;
if (!v1547) {
v1547 = rt_eq(p_name, "Some"); }
let v1548 = v1547;
if (!v1548) {
v1548 = rt_eq(p_name, "None"); }
let v1549 = v1548;
if (!v1549) {
let v1550 = rt_bytes(p_name);
let v1551 = (v1550>=4n);
if (v1551) {
let v1552 = rt_cut(p_name, 0n, 4n);
let v1553 = rt_eq(v1552, "Vec_");
if (!v1553) {
let v1554 = rt_cut(p_name, 0n, 4n);
v1553 = rt_eq(v1554, "Opt_"); }
v1551 = v1553; }
v1549 = v1551; }
if (v1549) {
g_error(p_t, "reserved type name");
}
let v1556 = rt_eq(p_name, "Task");
if (!v1556) {
let v1557 = g_isTask(p_name);
v1556 = v1557; }
let v1558 = v1556;
if (!v1558) {
v1558 = rt_eq(p_name, "Generic"); }
let v1559 = v1558;
if (!v1559) {
v1559 = rt_eq(p_name, "Result"); }
let v1560 = v1559;
if (!v1560) {
v1560 = rt_eq(p_name, "Ok"); }
let v1561 = v1560;
if (!v1561) {
v1561 = rt_eq(p_name, "Err"); }
let v1562 = v1561;
if (!v1562) {
let v1563 = rt_bytes(p_name);
let v1564 = (v1563>=4n);
if (v1564) {
let v1565 = rt_cut(p_name, 0n, 4n);
v1564 = rt_eq(v1565, "Res_"); }
v1562 = v1564; }
let v1566 = v1562;
if (!v1566) {
let v1567 = g_floating(p_name);
v1566 = v1567; }
let v1568 = v1566;
if (!v1568) {
v1568 = rt_eq(p_name, "Float"); }
let v1569 = v1568;
if (!v1569) {
let v1570 = g_scalarInt(p_name);
v1569 = v1570; }
let v1571 = v1569;
if (!v1571) {
v1571 = rt_eq(p_name, "Ints"); }
let v1572 = v1571;
if (!v1572) {
v1572 = rt_eq(p_name, "List"); }
let v1573 = v1572;
if (!v1573) {
v1573 = rt_eq(p_name, "Str"); }
let v1574 = v1573;
if (!v1574) {
v1574 = rt_eq(p_name, "Bool"); }
let v1575 = v1574;
if (!v1575) {
v1575 = rt_eq(p_name, "Table"); }
let v1576 = v1575;
if (!v1576) {
v1576 = rt_eq(p_name, "Text"); }
let v1577 = v1576;
if (!v1577) {
v1577 = rt_eq(p_name, "String"); }
let v1578 = v1577;
if (!v1578) {
v1578 = rt_eq(p_name, "Unit"); }
if (v1578) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v1582 = g_identifier(p_t);
let v1583 = v1582;
g_typeNameAvailable(p_t, v1583);
g_requireToken(p_t, "{");
let v1584 = 0n;
let v1585 = true;
while (true) {
let v1586 = v1585;
if (v1586) {
let v1587 = g_peek(p_t);
v1586 = !rt_eq(v1587, "}"); }
if (!(v1586)) break;
let v1589 = g_identifier(p_t);
let v1590 = g_cat(v1583, "::", v1589);
let v1591 = g_key("case", v1590);
let v1592 = v1591;
let v1593 = rt_hasKey(p_t, v1592);
if (v1593) {
g_error(p_t, "duplicate enum variant");
}
let v1595 = rt_digits(v1584);
rt_put(p_t, v1592, v1595);
let v1596 = rt_add(v1584, 1n);
v1584 = v1596;
let v1597 = g_accept(p_t, ",");
v1585 = v1597;
}
g_requireToken(p_t, "}");
if ((v1584==0n)) {
g_error(p_t, "empty enum");
}
let v1599 = g_key("enum", v1583);
let v1600 = rt_digits(v1584);
rt_put(p_t, v1599, v1600);
let v1601 = g_native(p_t);
if (v1601) {
let v1603 = g_typename(v1583);
let v1604 = g_cat("typedef Int ", v1603, ";");
g_declareType(p_t, v1604);
g_tracer(p_t, v1583, "");
}
}
function g_record(p_t) {
let v1607 = g_identifier(p_t);
let v1608 = v1607;
g_typeNameAvailable(p_t, v1608);
g_requireToken(p_t, "{");
let v1609 = "";
let v1610 = "";
let v1611 = "";
let v1612 = "";
let v1613 = "";
let v1614 = true;
let v1615 = 8n;
let v1616 = true;
while (true) {
let v1617 = v1616;
if (v1617) {
let v1618 = g_peek(p_t);
v1617 = !rt_eq(v1618, "}"); }
if (!(v1617)) break;
let v1620 = g_identifier(p_t);
let v1621 = v1620;
g_requireToken(p_t, ":");
let v1622 = g_kindOf(p_t);
let v1623 = v1622;
let v1624 = g_key("field", v1608);
let v1625 = g_key(v1624, v1621);
let v1626 = v1625;
let v1627 = rt_lookup(p_t, v1626);
if (!rt_eq(v1627, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v1626, v1623);
let v1629 = g_x64(p_t);
if (v1629) {
let v1631 = rt_concat("disp:", v1626);
let v1632 = rt_digits(v1615);
rt_put(p_t, v1631, v1632);
let v1633 = rt_add(v1615, 8n);
v1615 = v1633;
}
let v1634 = rt_lookup(p_t, "web");
if (rt_eq(v1634, "yes")) {
let v1636 = !rt_eq(v1623, "Bool");
if (v1636) {
v1636 = !rt_eq(v1623, "Int"); }
let v1637 = v1636;
if (v1637) {
v1637 = !rt_eq(v1623, "Str"); }
if (v1637) {
v1614 = false;
}
if (!rt_eq(v1613, "")) {
let v1640 = rt_concat(v1613, ",");
v1613 = v1640;
}
let v1641 = g_cat("[\"", v1621, "\",");
let v1642 = g_cat("\"", v1623, "\"]");
let v1643 = g_cat(v1613, v1641, v1642);
v1613 = v1643;
}
let v1644 = g_cat(v1609, v1623, ":");
v1609 = v1644;
let v1645 = rt_concat("m_", v1621);
let v1646 = g_declaration(p_t, v1623, v1645);
let v1647 = g_cat(v1610, v1646, "; ");
v1610 = v1647;
let v1648 = g_native(p_t);
if (v1648) {
let v1650 = rt_concat("m_", v1621);
let v1651 = g_traceField(v1623, v1650);
let v1652 = rt_concat(v1611, v1651);
v1611 = v1652;
}
if (!rt_eq(v1612, "")) {
let v1654 = rt_concat(v1612, ",");
v1612 = v1654;
}
let v1655 = g_cat(v1612, "m_", v1621);
v1612 = v1655;
let v1656 = g_accept(p_t, ",");
v1616 = v1656;
}
g_requireToken(p_t, "}");
if (rt_eq(v1609, "")) {
g_error(p_t, "record requires fields");
}
let v1658 = v1614;
if (v1658) {
v1658 = !rt_eq(v1613, ""); }
if (v1658) {
let v1660 = g_key("wire", v1608);
let v1661 = g_cat("[", v1613, "]");
rt_put(p_t, v1660, v1661);
}
g_registerFn(p_t, v1608, v1608, v1609);
let v1662 = g_key("struct", v1608);
rt_put(p_t, v1662, "yes");
let v1663 = g_native(p_t);
if (v1663) {
let v1665 = g_cat("typedef struct { ", v1610, "} R_");
let v1666 = g_cat(v1665, v1608, ";");
g_declareType(p_t, v1666);
g_tracer(p_t, v1608, v1611);
}
else {
let v1668 = g_cat("function g_", v1608, "(");
let v1669 = g_cat("){return {", v1612, "};}");
let v1670 = g_cat(v1668, v1612, v1669);
g_emit(p_t, v1670);
}
}
function g_signature(p_t, p_name) {
let v1673 = g_key("fn", p_name);
let v1674 = rt_lookup(p_t, v1673);
if (!rt_eq(v1674, "")) {
let v1676 = rt_concat("duplicate function ", p_name);
g_error(p_t, v1676);
}
g_requireToken(p_t, "(");
let v1677 = "";
let v1678 = "";
let v1679 = 0n;
let v1680 = g_accept(p_t, ")");
if ((!v1680)) {
let v1682 = true;
while (true) {
if (!(v1682)) break;
let v1684 = g_identifier(p_t);
let v1685 = v1684;
let v1686 = g_key("parameter", p_name);
let v1687 = g_key(v1686, v1685);
let v1688 = v1687;
let v1689 = rt_lookup(p_t, v1688);
if (!rt_eq(v1689, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v1691 = g_kindOf(p_t);
let v1692 = v1691;
rt_put(p_t, v1688, v1692);
let v1693 = g_key("param", p_name);
let v1694 = rt_digits(v1679);
let v1695 = g_key(v1693, v1694);
rt_put(p_t, v1695, v1685);
let v1696 = rt_add(v1679, 1n);
v1679 = v1696;
let v1697 = g_cat(v1677, v1692, ":");
v1677 = v1697;
if (!rt_eq(v1678, "")) {
let v1699 = rt_concat(v1678, ", ");
v1678 = v1699;
}
let v1700 = g_native(p_t);
if (v1700) {
let v1702 = g_typename(v1692);
let v1703 = g_cat(v1678, v1702, " ");
v1678 = v1703;
}
let v1704 = g_cat(v1678, "p_", v1685);
v1678 = v1704;
let v1705 = g_accept(p_t, ",");
v1682 = v1705;
}
g_requireToken(p_t, ")");
}
let v1706 = "Unit";
let v1707 = g_accept(p_t, "->");
if (v1707) {
let v1709 = g_kindOf(p_t);
v1706 = v1709;
}
g_registerFn(p_t, p_name, v1706, v1677);
let v1710 = g_key("arity", p_name);
let v1711 = rt_digits(v1679);
rt_put(p_t, v1710, v1711);
let v1712 = "function";
let v1713 = g_native(p_t);
if (v1713) {
let v1715 = g_typename(v1706);
v1712 = v1715;
let v1716 = g_key("async", p_name);
let v1717 = rt_lookup(p_t, v1716);
if (!rt_eq(v1717, "")) {
v1712 = "Future";
}
if (rt_eq(v1678, "")) {
v1678 = "void";
}
}
let v1720 = g_key("symbol", p_name);
let v1721 = rt_lookup(p_t, v1720);
let v1722 = g_cat(v1712, " ", v1721);
let v1723 = rt_concat(v1678, ")");
let v1724 = g_cat(v1722, "(", v1723);
return v1724;
}
function g_sibling(p_file, p_name) {
let v1727 = rt_bytes(p_file);
let v1728 = v1727;
while (true) {
let v1729 = (v1728>0n);
if (v1729) {
let v1730 = rt_sub(v1728, 1n);
let v1731 = rt_byteAt(p_file, v1730);
v1729 = (v1731!=47n); }
let v1732 = v1729;
if (v1732) {
let v1733 = rt_sub(v1728, 1n);
let v1734 = rt_byteAt(p_file, v1733);
v1732 = (v1734!=92n); }
if (!(v1732)) break;
let v1736 = rt_sub(v1728, 1n);
v1728 = v1736;
}
let v1737 = rt_cut(p_file, 0n, v1728);
let v1738 = g_cat(v1737, p_name, ".gran");
return v1738;
}
function g_interfaceDecl(p_t) {
let v1741 = g_identifier(p_t);
let v1742 = v1741;
let v1743 = g_key("interface", v1742);
let v1744 = v1743;
let v1745 = rt_lookup(p_t, v1744);
if (!rt_eq(v1745, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v1747 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v1748 = g_accept(p_t, "}");
if (!((!v1748))) break;
g_requireToken(p_t, "fn");
let v1750 = g_identifier(p_t);
let v1751 = v1750;
let v1752 = g_key(v1744, v1751);
let v1753 = v1752;
let v1754 = g_signature(p_t, v1753);
let v1755 = g_key("param", v1753);
let v1756 = g_key(v1755, "0");
let v1757 = rt_lookup(p_t, v1756);
let v1758 = !rt_eq(v1757, "self");
if (!v1758) {
let v1759 = g_key("parameter", v1753);
let v1760 = g_key(v1759, "self");
let v1761 = rt_lookup(p_t, v1760);
v1758 = !rt_eq(v1761, "Generic"); }
if (v1758) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v1763 = rt_digits(v1747);
let v1764 = g_key(v1744, v1763);
rt_put(p_t, v1764, v1751);
let v1765 = rt_add(v1747, 1n);
v1747 = v1765;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v1747==0n)) {
g_error(p_t, "empty interface");
}
let v1767 = rt_digits(v1747);
rt_put(p_t, v1744, v1767);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v1773 = g_key("param", p_name);
let v1774 = rt_digits(p_i);
let v1775 = g_key(v1773, v1774);
let v1776 = rt_lookup(p_t, v1775);
let v1777 = v1776;
let v1778 = g_key("parameter", p_name);
let v1779 = g_key(v1778, v1777);
let v1780 = rt_lookup(p_t, v1779);
return v1780;
}
function g_implementation(p_t, p_file, p_index) {
let v1783 = g_identifier(p_t);
let v1784 = v1783;
let v1785 = g_key("interface", v1784);
let v1786 = v1785;
let v1787 = rt_lookup(p_t, v1786);
if (rt_eq(v1787, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v1789 = g_identifier(p_t);
let v1790 = v1789;
let v1791 = g_key("struct", v1790);
let v1792 = rt_lookup(p_t, v1791);
if (rt_eq(v1792, "")) {
g_error(p_t, "impl requires a record");
}
let v1794 = g_key("impl", v1784);
let v1795 = g_key(v1794, v1790);
let v1796 = v1795;
let v1797 = rt_lookup(p_t, v1796);
if (!rt_eq(v1797, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v1799 = rt_concat(v1790, "::");
let v1800 = v1799;
g_requireToken(p_t, "{");
let v1801 = g_scan(p_t, p_file, v1800, p_index, true);
let v1802 = v1801;
g_requireToken(p_t, "}");
let v1803 = rt_lookup(p_t, v1786);
let v1804 = rt_number(v1803);
let v1805 = v1804;
let v1806 = rt_sub(v1802, p_index);
if ((v1806!=v1805)) {
g_error(p_t, "wrong method count");
}
let v1808 = rt_dictionary();
let v1809 = v1808;
let v1810 = p_index;
while (true) {
if (!((v1810<v1802))) break;
let v1812 = rt_digits(v1810);
let v1813 = g_key("function", v1812);
let v1814 = rt_lookup(p_t, v1813);
let v1815 = v1814;
rt_put(v1809, v1815, "yes");
let v1816 = rt_add(v1810, 1n);
v1810 = v1816;
}
let v1817 = 0n;
while (true) {
if (!((v1817<v1805))) break;
let v1819 = rt_digits(v1817);
let v1820 = g_key(v1786, v1819);
let v1821 = rt_lookup(p_t, v1820);
let v1822 = v1821;
let v1823 = g_key(v1786, v1822);
let v1824 = v1823;
let v1825 = rt_concat(v1800, v1822);
let v1826 = v1825;
let v1827 = rt_lookup(v1809, v1826);
if (rt_eq(v1827, "")) {
let v1829 = rt_concat("missing interface method ", v1826);
g_error(p_t, v1829);
}
let v1830 = g_key("generic", v1826);
let v1831 = rt_lookup(p_t, v1830);
if (!rt_eq(v1831, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v1833 = g_key("arity", v1824);
let v1834 = rt_lookup(p_t, v1833);
let v1835 = v1834;
let v1836 = g_key("arity", v1826);
let v1837 = rt_lookup(p_t, v1836);
if (!rt_eq(v1837, v1835)) {
let v1839 = rt_concat("wrong parameter count for ", v1826);
g_error(p_t, v1839);
}
let v1840 = 0n;
while (true) {
let v1841 = rt_number(v1835);
if (!((v1840<v1841))) break;
let v1843 = g_parameterKind(p_t, v1824, v1840);
let v1844 = g_concreteSelf(v1843, v1790);
let v1845 = g_parameterKind(p_t, v1826, v1840);
g_same(p_t, v1844, v1845);
let v1846 = rt_add(v1840, 1n);
v1840 = v1846;
}
let v1847 = g_key("fn", v1824);
let v1848 = rt_lookup(p_t, v1847);
let v1849 = g_concreteSelf(v1848, v1790);
let v1850 = g_key("fn", v1826);
let v1851 = rt_lookup(p_t, v1850);
g_same(p_t, v1849, v1851);
let v1852 = rt_add(v1817, 1n);
v1817 = v1852;
}
rt_put(p_t, v1796, "yes");
return v1802;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v1855 = p_index;
while (true) {
let v1856 = g_peek(p_t);
let v1857 = !rt_eq(v1856, "");
if (v1857) {
let v1858 = p_inlineBody;
if (v1858) {
let v1859 = g_peek(p_t);
v1858 = rt_eq(v1859, "}"); }
v1857 = (!v1858); }
if (!(v1857)) break;
let v1861 = rt_eq(p_space, "");
if (v1861) {
let v1862 = g_accept(p_t, "interface");
v1861 = v1862; }
if (v1861) {
g_interfaceDecl(p_t);
}
else {
let v1864 = rt_eq(p_space, "");
if (v1864) {
let v1865 = g_accept(p_t, "impl");
v1864 = v1865; }
if (v1864) {
let v1867 = g_implementation(p_t, p_file, v1855);
v1855 = v1867;
}
else {
let v1868 = g_accept(p_t, "mod");
if (v1868) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v1871 = g_identifier(p_t);
let v1872 = v1871;
let v1873 = g_key("module", v1872);
let v1874 = rt_lookup(p_t, v1873);
if (!rt_eq(v1874, "")) {
g_error(p_t, "duplicate module");
}
let v1876 = g_key("module", v1872);
rt_put(p_t, v1876, "yes");
let v1877 = rt_concat(v1872, "::");
let v1878 = v1877;
let v1879 = g_accept(p_t, ";");
if (v1879) {
let v1881 = rt_lookup(p_t, "pos");
let v1882 = v1881;
let v1883 = g_sibling(p_file, v1872);
let v1884 = v1883;
if (rt_eq(p_file, v1884)) {
g_error(p_t, "cannot import current file");
}
let v1886 = rt_readText(v1884);
g_lex(p_t, v1884, v1886);
let v1887 = g_scan(p_t, v1884, v1878, v1855, false);
v1855 = v1887;
rt_put(p_t, "pos", v1882);
}
else {
g_requireToken(p_t, "{");
let v1889 = g_scan(p_t, p_file, v1878, v1855, true);
v1855 = v1889;
g_requireToken(p_t, "}");
}
}
else {
let v1890 = rt_eq(p_space, "");
if (v1890) {
let v1891 = g_accept(p_t, "enum");
v1890 = v1891; }
if (v1890) {
g_enumeration(p_t);
}
else {
let v1893 = g_accept(p_t, "struct");
if (v1893) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v1897 = g_accept(p_t, "async");
let v1898 = v1897;
g_requireToken(p_t, "fn");
let v1899 = g_identifier(p_t);
let v1900 = rt_concat(p_space, v1899);
let v1901 = v1900;
if (v1898) {
let v1903 = rt_lookup(p_t, "web");
if (rt_eq(v1903, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v1905 = g_key("async", v1901);
rt_put(p_t, v1905, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v1906 = rt_eq(v1901, "Some");
if (!v1906) {
v1906 = rt_eq(v1901, "None"); }
let v1907 = v1906;
if (!v1907) {
v1907 = rt_eq(v1901, "print"); }
let v1908 = v1907;
if (!v1908) {
v1908 = rt_eq(v1901, "Ok"); }
let v1909 = v1908;
if (!v1909) {
v1909 = rt_eq(v1901, "Err"); }
if (v1909) {
g_error(p_t, "reserved function name");
}
let v1911 = rt_digits(v1855);
let v1912 = rt_concat("module_fn_", v1911);
let v1913 = v1912;
if (rt_eq(p_space, "")) {
let v1915 = rt_concat("g_", v1901);
v1913 = v1915;
}
let v1916 = g_key("symbol", v1901);
rt_put(p_t, v1916, v1913);
let v1917 = g_key("space", v1901);
rt_put(p_t, v1917, p_space);
let v1918 = g_accept(p_t, "<");
let v1919 = v1918;
if (v1919) {
let v1921 = g_identifier(p_t);
let v1922 = v1921;
rt_put(p_t, "typeVar", v1922);
rt_put(p_t, "concrete", "Generic");
let v1923 = g_key("generic", v1901);
rt_put(p_t, v1923, v1922);
let v1924 = g_accept(p_t, ":");
if (v1924) {
let v1926 = g_identifier(p_t);
let v1927 = v1926;
let v1928 = g_key("interface", v1927);
let v1929 = rt_lookup(p_t, v1928);
if (rt_eq(v1929, "")) {
g_error(p_t, "unknown interface bound");
}
let v1931 = g_key("constraint", v1901);
rt_put(p_t, v1931, v1927);
}
g_requireToken(p_t, ">");
let v1932 = g_key("template", v1901);
let v1933 = rt_lookup(p_t, "pos");
rt_put(p_t, v1932, v1933);
}
let v1934 = g_signature(p_t, v1901);
let v1935 = v1934;
rt_put(p_t, "typeVar", "");
if (v1919) {
let v1937 = g_key("param", v1901);
let v1938 = g_key(v1937, "0");
let v1939 = rt_lookup(p_t, v1938);
let v1940 = v1939;
let v1941 = g_key("parameter", v1901);
let v1942 = g_key(v1941, v1940);
let v1943 = rt_lookup(p_t, v1942);
if (!rt_eq(v1943, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v1945 = rt_digits(v1855);
let v1946 = g_key("function", v1945);
rt_put(p_t, v1946, v1901);
let v1947 = g_key("header", v1901);
rt_put(p_t, v1947, v1935);
let v1948 = g_key("body", v1901);
let v1949 = rt_lookup(p_t, "pos");
rt_put(p_t, v1948, v1949);
let v1950 = g_native(p_t);
let v1951 = v1950;
if (v1951) {
v1951 = (!v1919); }
if (v1951) {
let v1953 = rt_lookup(p_t, "prototypes");
let v1954 = g_cat(v1953, v1935, ";\n");
rt_put(p_t, "prototypes", v1954);
}
let v1955 = rt_add(v1855, 1n);
v1855 = v1955;
g_requireToken(p_t, "{");
let v1956 = 1n;
while (true) {
if (!((v1956>0n))) break;
let v1958 = g_take(p_t);
let v1959 = v1958;
if (rt_eq(v1959, "{")) {
let v1961 = rt_add(v1956, 1n);
v1956 = v1961;
}
if (rt_eq(v1959, "}")) {
let v1963 = rt_sub(v1956, 1n);
v1956 = v1963;
}
}
}
}
}
}
}
}
return v1855;
}
function g_fresh(p_t) {
let v1966 = rt_lookup(p_t, "counter");
let v1967 = rt_number(v1966);
let v1968 = rt_add(v1967, 1n);
let v1969 = rt_digits(v1968);
let v1970 = v1969;
rt_put(p_t, "counter", v1970);
let v1971 = rt_concat("v", v1970);
return v1971;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1974 = rt_lookup(p_t, "scope");
let v1975 = g_key(v1974, p_name);
let v1976 = v1975;
let v1977 = rt_lookup(p_t, v1976);
if (!rt_eq(v1977, "")) {
let v1979 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1979);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1976, p_code);
let v1981 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v1981, "")) {
let v1983 = rt_lookup(p_t, "scope");
let v1984 = g_key("visible", v1983);
let v1985 = v1984;
let v1986 = rt_lookup(p_t, v1985);
let v1987 = g_cat("[\"", p_name, "\"]:");
let v1988 = rt_concat(p_code, ",");
let v1989 = g_cat(v1986, v1987, v1988);
rt_put(p_t, v1985, v1989);
}
let v1990 = g_key("kind", p_code);
rt_put(p_t, v1990, p_k);
if (p_mutable) {
let v1992 = g_key("mut", p_code);
rt_put(p_t, v1992, "yes");
}
else {
let v1994 = g_key("mut", p_code);
rt_put(p_t, v1994, "");
}
}
function g_findBinding(p_t, p_name) {
let v1997 = rt_lookup(p_t, "scope");
let v1998 = v1997;
while (true) {
if (!(!rt_eq(v1998, ""))) break;
let v2000 = g_key(v1998, p_name);
let v2001 = rt_lookup(p_t, v2000);
let v2002 = v2001;
if (!rt_eq(v2002, "")) {
return v2002;
}
let v2004 = g_key("parent", v1998);
let v2005 = rt_lookup(p_t, v2004);
v1998 = v2005;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v2008 = g_findBinding(p_t, p_name);
let v2009 = v2008;
if (rt_eq(v2009, "")) {
let v2011 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v2011);
}
let v2012 = g_key("kind", v2009);
let v2013 = rt_lookup(p_t, v2012);
let v2014 = v2013;
let v2015 = g_x64(p_t);
let v2016 = v2015;
if (v2016) {
v2016 = rt_eq(v2009, "arg"); }
if (v2016) {
let v2018 = g_Expr("Int", "-16(%rbp)");
return v2018;
}
let v2019 = rt_lookup(p_t, "lambda");
let v2020 = !rt_eq(v2019, "");
if (v2020) {
v2020 = !rt_eq(v2009, "arg"); }
if (v2020) {
g_same(p_t, "Int", v2014);
let v2022 = rt_lookup(p_t, "captureCount");
let v2023 = v2022;
let v2024 = g_x64(p_t);
if (v2024) {
let v2026 = rt_lookup(p_t, "captures");
let v2027 = v2026;
if (!rt_eq(v2027, "")) {
let v2029 = rt_concat(v2027, ", ");
v2027 = v2029;
}
let v2030 = rt_concat(v2027, v2009);
rt_put(p_t, "captures", v2030);
let v2031 = rt_number(v2023);
let v2032 = rt_add(v2031, 1n);
let v2033 = rt_digits(v2032);
rt_put(p_t, "captureCount", v2033);
let v2034 = module_fn_26(p_t, "Int", v2023);
let v2035 = v2034;
let v2036 = rt_concat("-24(%rbp), ", v2035.m_code);
let v2037 = module_fn_35(p_t, "Int", "gran_index", v2036);
return v2037;
}
let v2038 = rt_lookup(p_t, "captures");
let v2039 = g_cat(v2038, ",", v2009);
rt_put(p_t, "captures", v2039);
let v2040 = rt_number(v2023);
let v2041 = rt_add(v2040, 1n);
let v2042 = rt_digits(v2041);
rt_put(p_t, "captureCount", v2042);
let v2043 = g_cat("env[", v2023, "]");
let v2044 = g_Expr(v2014, v2043);
return v2044;
}
let v2045 = g_Expr(v2014, v2009);
return v2045;
}
function g_storeTemp(p_t, p_k, p_code) {
let v2048 = g_x64(p_t);
if (v2048) {
g_error(p_t, "unsupported x64 expression");
}
let v2050 = rt_lookup(p_t, "lambda");
if (!rt_eq(v2050, "")) {
let v2052 = g_Expr(p_k, p_code);
return v2052;
}
if (rt_eq(p_k, "Unit")) {
let v2054 = rt_concat(p_code, ";");
g_emit(p_t, v2054);
let v2055 = g_Expr("Unit", "");
return v2055;
}
let v2056 = g_fresh(p_t);
let v2057 = g_localSlot(p_t, p_k, v2056);
let v2058 = v2057;
let v2059 = g_declaration(p_t, p_k, v2058);
let v2060 = rt_concat(p_code, ";");
let v2061 = g_cat(v2059, " = ", v2060);
g_emit(p_t, v2061);
g_root(p_t, p_k, v2058);
let v2062 = g_Expr(p_k, v2058);
return v2062;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v2065 = g_native(p_t);
if (v2065) {
let v2067 = g_typename(p_k);
let v2068 = g_cat("(", v2067, "){");
let v2069 = v2068;
if (p_ok) {
let v2071 = rt_concat(v2069, ".ok=true,.val=");
let v2072 = g_cat(v2071, p_value, "}");
return v2072;
}
let v2073 = rt_concat(v2069, ".ok=false,.err=");
let v2074 = g_cat(v2073, p_value, "}");
return v2074;
}
if (p_ok) {
let v2076 = g_cat("({ok:true,val:", p_value, "})");
return v2076;
}
let v2077 = g_cat("({ok:false,err:", p_value, "})");
return v2077;
}
function g_specialize(p_t, p_name, p_k) {
let v2080 = g_key("generic", p_name);
let v2081 = rt_lookup(p_t, v2080);
let v2082 = v2081;
if (rt_eq(v2082, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v2085 = g_key("constraint", p_name);
let v2086 = rt_lookup(p_t, v2085);
let v2087 = v2086;
let v2088 = !rt_eq(v2087, "");
if (v2088) {
let v2089 = g_key("impl", v2087);
let v2090 = g_key(v2089, p_k);
let v2091 = rt_lookup(p_t, v2090);
v2088 = rt_eq(v2091, ""); }
if (v2088) {
let v2093 = g_cat(p_k, " does not implement ", v2087);
g_error(p_t, v2093);
}
let v2094 = g_key(p_name, p_k);
let v2095 = v2094;
let v2096 = g_key("fn", v2095);
let v2097 = rt_lookup(p_t, v2096);
if (!rt_eq(v2097, "")) {
return v2095;
}
let v2099 = rt_lookup(p_t, "count");
let v2100 = v2099;
let v2101 = rt_lookup(p_t, "pos");
let v2102 = v2101;
let v2103 = rt_lookup(p_t, "typeVar");
let v2104 = v2103;
let v2105 = rt_lookup(p_t, "concrete");
let v2106 = v2105;
rt_put(p_t, "typeVar", v2082);
rt_put(p_t, "concrete", p_k);
let v2107 = g_key("template", p_name);
let v2108 = rt_lookup(p_t, v2107);
rt_put(p_t, "pos", v2108);
let v2109 = g_key("symbol", v2095);
let v2110 = rt_concat("instance_", v2100);
rt_put(p_t, v2109, v2110);
let v2111 = g_key("async", v2095);
let v2112 = g_key("async", p_name);
let v2113 = rt_lookup(p_t, v2112);
rt_put(p_t, v2111, v2113);
let v2114 = g_signature(p_t, v2095);
let v2115 = v2114;
let v2116 = g_key("function", v2100);
rt_put(p_t, v2116, v2095);
let v2117 = g_key("header", v2095);
rt_put(p_t, v2117, v2115);
let v2118 = g_key("body", v2095);
let v2119 = rt_lookup(p_t, "pos");
rt_put(p_t, v2118, v2119);
let v2120 = g_key("space", v2095);
let v2121 = g_key("space", p_name);
let v2122 = rt_lookup(p_t, v2121);
rt_put(p_t, v2120, v2122);
let v2123 = g_key("substitution", v2095);
rt_put(p_t, v2123, v2082);
let v2124 = g_key("actual", v2095);
rt_put(p_t, v2124, p_k);
let v2125 = rt_number(v2100);
let v2126 = rt_add(v2125, 1n);
let v2127 = rt_digits(v2126);
rt_put(p_t, "count", v2127);
let v2128 = g_native(p_t);
if (v2128) {
let v2130 = rt_lookup(p_t, "prototypes");
let v2131 = g_cat(v2130, v2115, ";\n");
rt_put(p_t, "prototypes", v2131);
}
rt_put(p_t, "typeVar", v2104);
rt_put(p_t, "concrete", v2106);
rt_put(p_t, "pos", v2102);
return v2095;
}
function g_showTypes(p_types) {
let v2134 = rt_dictionary();
let v2135 = v2134;
let v2136 = 0n;
let v2137 = 0n;
while (true) {
let v2138 = rt_bytes(p_types);
if (!((v2137<v2138))) break;
let v2140 = rt_byteAt(p_types, v2137);
if ((v2140==58n)) {
if ((v2136!=0n)) {
rt_pushText(v2135, ", ");
}
let v2143 = rt_cut(p_types, v2136, v2137);
rt_pushText(v2135, v2143);
let v2144 = rt_add(v2137, 1n);
v2136 = v2144;
}
let v2145 = rt_add(v2137, 1n);
v2137 = v2145;
}
let v2146 = rt_finish(v2135);
let v2147 = g_cat("(", v2146, ")");
return v2147;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v2150 = "";
let v2151 = "";
let v2152 = p_receiver.m_kind;
if (!rt_eq(v2152, "")) {
let v2154 = rt_concat(v2152, ":");
v2150 = v2154;
v2151 = p_receiver.m_code;
}
let v2155 = "";
let v2156 = g_accept(p_t, ")");
if ((!v2156)) {
let v2158 = true;
while (true) {
if (!(v2158)) break;
let v2160 = g_expression(p_t, 1n);
let v2161 = v2160;
if (!rt_eq(v2152, "")) {
v2155 = v2161.m_code;
}
if (rt_eq(v2161.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v2152, "")) {
v2152 = v2161.m_kind;
}
if (!rt_eq(v2151, "")) {
let v2166 = rt_concat(v2151, ", ");
v2151 = v2166;
}
let v2167 = rt_concat(v2151, v2161.m_code);
v2151 = v2167;
let v2168 = g_cat(v2150, v2161.m_kind, ":");
v2150 = v2168;
let v2169 = g_accept(p_t, ",");
v2158 = v2169;
}
g_requireToken(p_t, ")");
}
let v2170 = g_parsingTemplate(p_t);
if (v2170) {
let v2172 = g_Expr("Generic", "");
return v2172;
}
let v2173 = rt_lookup(p_t, "lambda");
if (!rt_eq(v2173, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v2175 = g_findBinding(p_t, p_original);
let v2176 = v2175;
let v2177 = !rt_eq(v2176, "");
if (v2177) {
let v2178 = g_key("kind", v2176);
let v2179 = rt_lookup(p_t, v2178);
v2177 = rt_eq(v2179, "IntFn"); }
if (v2177) {
g_same(p_t, "Int:", v2150);
let v2181 = g_x64(p_t);
if (v2181) {
let v2183 = g_cat(v2176, ", ", v2151);
let v2184 = module_fn_35(p_t, "Int", "gran_apply", v2183);
return v2184;
}
let v2185 = g_cat("rt_apply(", v2176, ", ");
let v2186 = g_cat(v2185, v2151, ")");
let v2187 = g_storeTemp(p_t, "Int", v2186);
return v2187;
}
if (rt_eq(p_original, "Some")) {
let v2189 = rt_eq(v2152, "");
if (!v2189) {
let v2190 = rt_concat(v2152, ":");
v2189 = !rt_eq(v2150, v2190); }
if (v2189) {
g_error(p_t, "Some expects one value");
}
let v2192 = g_optionKind(p_t, v2152);
let v2193 = v2192;
let v2194 = g_x64(p_t);
if (v2194) {
let v2196 = module_fn_40(p_t, v2193, v2152, v2151, true);
return v2196;
}
let v2197 = g_variant(p_t, v2193, true, v2151);
let v2198 = g_storeTemp(p_t, v2193, v2197);
return v2198;
}
let v2199 = rt_lookup(p_t, "web");
let v2200 = rt_eq(v2199, "yes");
if (v2200) {
let v2201 = rt_eq(p_original, "ui::decode");
if (!v2201) {
v2201 = rt_eq(p_original, "ui::post"); }
let v2202 = v2201;
if (!v2202) {
v2202 = rt_eq(p_original, "ui::int"); }
v2200 = v2202; }
if (v2200) {
let v2204 = rt_concat("Res_", v2152);
let v2205 = v2204;
if (rt_eq(p_original, "ui::int")) {
g_same(p_t, "Str:", v2150);
rt_put(p_t, "payload:Res_Int", "Int");
let v2207 = g_cat("rt_wireInt(", v2151, ")");
let v2208 = g_storeTemp(p_t, "Res_Int", v2207);
return v2208;
}
let v2209 = g_key("wire", v2152);
let v2210 = rt_lookup(p_t, v2209);
let v2211 = v2210;
if (rt_eq(v2211, "")) {
g_errorAt(p_t, p_token, "expected record of Int, Bool and String fields");
}
let v2213 = g_cat(v2211, ", ", v2151);
let v2214 = v2213;
if (rt_eq(p_original, "ui::post")) {
let v2216 = rt_concat(v2152, ":Str:Str:");
g_same(p_t, v2216, v2150);
let v2217 = g_cat("rt_wirePost(", v2214, ")");
let v2218 = g_storeTemp(p_t, "Unit", v2217);
return v2218;
}
let v2219 = rt_concat(v2152, ":Str:");
g_same(p_t, v2219, v2150);
let v2220 = g_key("payload", v2205);
rt_put(p_t, v2220, v2152);
let v2221 = g_cat("rt_wireDecode(", v2214, ")");
let v2222 = g_storeTemp(p_t, v2205, v2221);
return v2222;
}
let v2223 = g_key("element", v2152);
let v2224 = rt_lookup(p_t, v2223);
let v2225 = v2224;
let v2226 = !rt_eq(v2225, "");
if (v2226) {
let v2227 = rt_eq(p_original, "len");
if (!v2227) {
v2227 = rt_eq(p_original, "append"); }
let v2228 = v2227;
if (!v2228) {
v2228 = rt_eq(p_original, "index"); }
v2226 = v2228; }
if (v2226) {
if (rt_eq(p_original, "len")) {
let v2231 = rt_concat(v2152, ":");
g_same(p_t, v2231, v2150);
let v2232 = g_x64(p_t);
if (v2232) {
let v2234 = module_fn_35(p_t, "Int", "gran_len", v2151);
return v2234;
}
let v2235 = g_native(p_t);
if (v2235) {
let v2237 = rt_concat(v2151, ".size");
let v2238 = g_Expr("Int", v2237);
return v2238;
}
let v2239 = g_cat("rt_len(", v2151, ")");
let v2240 = g_storeTemp(p_t, "Int", v2239);
return v2240;
}
if (rt_eq(p_original, "index")) {
let v2242 = rt_concat(v2152, ":Int:");
g_same(p_t, v2242, v2150);
let v2243 = g_x64(p_t);
if (v2243) {
let v2245 = module_fn_35(p_t, v2225, "gran_index", v2151);
return v2245;
}
let v2246 = g_vectorIndex(p_t, v2225, v2151);
return v2246;
}
let v2247 = rt_concat(v2225, ":");
let v2248 = g_cat(v2152, ":", v2247);
g_same(p_t, v2248, v2150);
let v2249 = g_x64(p_t);
if (v2249) {
let v2251 = module_fn_35(p_t, v2152, "gran_append", v2151);
return v2251;
}
let v2252 = g_native(p_t);
if ((!v2252)) {
let v2254 = g_cat("rt_append(", v2151, ")");
let v2255 = g_storeTemp(p_t, v2152, v2254);
return v2255;
}
let v2256 = rt_bytes(v2151);
let v2257 = rt_bytes(v2155);
let v2258 = rt_sub(v2256, v2257);
let v2259 = rt_sub(v2258, 2n);
let v2260 = rt_cut(v2151, 0n, v2259);
let v2261 = v2260;
let v2262 = g_typename(v2225);
let v2263 = g_cat("(", v2262, "[]){");
let v2264 = v2263;
let v2265 = g_cat("rt_extend(", v2261, ", ");
let v2266 = rt_concat(v2155, "})");
let v2267 = g_cat(v2265, v2264, v2266);
let v2268 = g_storeTemp(p_t, v2152, v2267);
return v2268;
}
let v2269 = g_specialize(p_t, p_original, v2152);
let v2270 = v2269;
let v2271 = rt_eq(v2270, "Ok");
if (!v2271) {
v2271 = rt_eq(v2270, "Err"); }
if (v2271) {
let v2273 = rt_lookup(p_t, "return");
let v2274 = v2273;
let v2275 = g_key("payload", v2274);
let v2276 = rt_lookup(p_t, v2275);
let v2277 = v2276;
if (rt_eq(v2277, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v2270, "Ok")) {
let v2280 = rt_concat(v2277, ":");
g_same(p_t, v2280, v2150);
}
else {
g_same(p_t, "Str:", v2150);
}
let v2282 = g_x64(p_t);
if (v2282) {
let v2284 = module_fn_40(p_t, v2274, v2152, v2151, rt_eq(v2270, "Ok"));
return v2284;
}
let v2285 = g_variant(p_t, v2274, rt_eq(v2270, "Ok"), v2151);
let v2286 = g_storeTemp(p_t, v2274, v2285);
return v2286;
}
if (rt_eq(v2270, "print")) {
let v2288 = !rt_eq(v2150, "F32:");
if (v2288) {
v2288 = !rt_eq(v2150, "F64:"); }
let v2289 = v2288;
if (v2289) {
v2289 = !rt_eq(v2150, "Int:"); }
let v2290 = v2289;
if (v2290) {
v2290 = !rt_eq(v2150, "UInt:"); }
let v2291 = v2290;
if (v2291) {
v2291 = !rt_eq(v2150, "Byte:"); }
let v2292 = v2291;
if (v2292) {
v2292 = !rt_eq(v2150, "Str:"); }
let v2293 = v2292;
if (v2293) {
v2293 = !rt_eq(v2150, "Bool:"); }
if (v2293) {
g_error(p_t, "print expects one scalar");
}
let v2295 = "rt_printStr";
if (rt_eq(v2150, "Int:")) {
v2295 = "rt_printInt";
}
let v2297 = rt_eq(v2150, "UInt:");
if (!v2297) {
v2297 = rt_eq(v2150, "Byte:"); }
if (v2297) {
v2295 = "rt_printUInt";
}
if (rt_eq(v2150, "Bool:")) {
v2295 = "rt_printBool";
}
if (rt_eq(v2150, "F32:")) {
v2295 = "rt_printF32";
}
if (rt_eq(v2150, "F64:")) {
v2295 = "rt_printF64";
}
let v2302 = g_x64(p_t);
if (v2302) {
let v2304 = rt_bytes(v2295);
let v2305 = rt_cut(v2295, 3n, v2304);
let v2306 = rt_concat("gran_", v2305);
let v2307 = module_fn_35(p_t, "Unit", v2306, v2151);
return v2307;
}
let v2308 = rt_concat(v2151, ")");
let v2309 = g_cat(v2295, "(", v2308);
let v2310 = g_storeTemp(p_t, "Unit", v2309);
return v2310;
}
let v2311 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v2311, "")) {
let v2313 = rt_eq(v2270, "tasks::sleep");
if (!v2313) {
v2313 = rt_eq(v2270, "tasks::yield_now"); }
if (v2313) {
let v2315 = "rt_taskYield";
if (rt_eq(v2270, "tasks::sleep")) {
g_same(p_t, "Int:", v2150);
v2315 = "rt_taskSleep";
}
else {
g_same(p_t, "", v2150);
}
let v2318 = g_x64(p_t);
if (v2318) {
let v2320 = g_taskKind(p_t, "Unit");
let v2321 = rt_bytes(v2315);
let v2322 = rt_cut(v2315, 3n, v2321);
let v2323 = rt_concat("gran_", v2322);
let v2324 = module_fn_35(p_t, v2320, v2323, v2151);
return v2324;
}
let v2325 = g_taskKind(p_t, "Unit");
let v2326 = rt_concat(v2151, ")");
let v2327 = g_cat(v2315, "(", v2326);
let v2328 = g_storeTemp(p_t, v2325, v2327);
return v2328;
}
let v2329 = rt_eq(v2270, "tasks::cancel");
if (!v2329) {
v2329 = rt_eq(v2270, "tasks::cancelled"); }
if (v2329) {
g_same(p_t, "Task_Unit:", v2150);
let v2331 = g_x64(p_t);
if (v2331) {
if (rt_eq(v2270, "tasks::cancel")) {
let v2334 = module_fn_35(p_t, "Bool", "gran_taskCancel", v2151);
return v2334;
}
let v2335 = module_fn_35(p_t, "Bool", "gran_taskCancelled", v2151);
return v2335;
}
if (rt_eq(v2270, "tasks::cancel")) {
let v2337 = g_cat("rt_taskCancel(", v2151, ")");
let v2338 = g_storeTemp(p_t, "Bool", v2337);
return v2338;
}
let v2339 = g_cat("rt_taskCancelled(", v2151, ")");
let v2340 = g_storeTemp(p_t, "Bool", v2339);
return v2340;
}
if (rt_eq(v2270, "tasks::ready")) {
let v2342 = g_isTask(v2152);
let v2343 = (!v2342);
if (!v2343) {
let v2344 = rt_concat(v2152, ":");
v2343 = !rt_eq(v2150, v2344); }
if (v2343) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v2346 = g_x64(p_t);
if (v2346) {
let v2348 = module_fn_35(p_t, "Bool", "gran_taskReady", v2151);
return v2348;
}
let v2349 = g_cat("rt_taskReady(", v2151, ")");
let v2350 = g_storeTemp(p_t, "Bool", v2349);
return v2350;
}
}
let v2351 = g_key("fn", v2270);
let v2352 = rt_lookup(p_t, v2351);
let v2353 = v2352;
if (rt_eq(v2353, "")) {
let v2355 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v2355);
}
let v2356 = g_key("async", v2270);
let v2357 = rt_lookup(p_t, v2356);
if (!rt_eq(v2357, "")) {
let v2359 = g_taskKind(p_t, v2353);
v2353 = v2359;
}
let v2360 = g_key("params", v2270);
let v2361 = rt_lookup(p_t, v2360);
let v2362 = v2361;
if (!rt_eq(v2362, v2150)) {
let v2364 = g_showTypes(v2362);
let v2365 = rt_concat("expected ", v2364);
let v2366 = g_showTypes(v2150);
let v2367 = g_cat(v2365, ", got ", v2366);
g_errorAt(p_t, p_token, v2367);
}
let v2368 = g_key("symbol", v2270);
let v2369 = rt_lookup(p_t, v2368);
let v2370 = v2369;
if (rt_eq(v2370, "")) {
let v2372 = rt_concat("g_", v2270);
v2370 = v2372;
}
let v2373 = g_key("builtin", v2270);
let v2374 = rt_lookup(p_t, v2373);
if (!rt_eq(v2374, "")) {
let v2376 = rt_bytes(v2270);
let v2377 = (v2376>=4n);
if (v2377) {
let v2378 = rt_cut(v2270, 0n, 4n);
v2377 = rt_eq(v2378, "host"); }
if (v2377) {
rt_put(p_t, "io", "yes");
let v2380 = rt_eq(v2270, "hostListen");
if (!v2380) {
v2380 = rt_eq(v2270, "hostPoll"); }
let v2381 = v2380;
if (!v2381) {
v2381 = rt_eq(v2270, "hostReply"); }
let v2382 = v2381;
if (!v2382) {
v2382 = rt_eq(v2270, "hostStop"); }
let v2383 = v2382;
if (!v2383) {
v2383 = rt_eq(v2270, "hostChannel"); }
if (v2383) {
rt_put(p_t, "serverHost", "yes");
}
let v2385 = rt_eq(v2270, "hostLaunch");
if (!v2385) {
v2385 = rt_eq(v2270, "hostJob"); }
let v2386 = v2385;
if (!v2386) {
v2386 = rt_eq(v2270, "hostSleep"); }
if (v2386) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v2270, "hostRedis")) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v2270, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v2390 = rt_eq(v2270, "hostDownload");
if (!v2390) {
v2390 = rt_eq(v2270, "hostReceive"); }
if (v2390) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v2270, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v2393 = rt_eq(v2270, "hostStream");
if (!v2393) {
v2393 = rt_eq(v2270, "hostChunk"); }
let v2394 = v2393;
if (!v2394) {
v2394 = rt_eq(v2270, "hostSend"); }
if (v2394) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v2396 = rt_concat("rt_", v2270);
v2370 = v2396;
let v2397 = rt_bytes(v2270);
let v2398 = (v2397>4n);
if (v2398) {
let v2399 = rt_cut(v2270, 0n, 4n);
v2398 = rt_eq(v2399, "ui::"); }
if (v2398) {
let v2401 = rt_bytes(v2270);
let v2402 = rt_cut(v2270, 4n, v2401);
let v2403 = rt_concat("ui.", v2402);
v2370 = v2403;
}
}
let v2404 = g_x64(p_t);
if (v2404) {
let v2406 = g_key("struct", v2270);
let v2407 = rt_lookup(p_t, v2406);
if (!rt_eq(v2407, "")) {
let v2409 = module_fn_36(p_t, v2270, v2151);
return v2409;
}
let v2410 = g_key("builtin", v2270);
let v2411 = rt_lookup(p_t, v2410);
if (!rt_eq(v2411, "")) {
let v2413 = rt_concat("gran_", v2270);
v2370 = v2413;
}
let v2414 = module_fn_35(p_t, v2353, v2370, v2151);
return v2414;
}
let v2415 = g_native(p_t);
let v2416 = v2415;
if (v2416) {
let v2417 = g_key("struct", v2270);
let v2418 = rt_lookup(p_t, v2417);
v2416 = !rt_eq(v2418, ""); }
if (v2416) {
let v2420 = g_cat("(R_", v2270, "){");
let v2421 = g_cat(v2420, v2151, "}");
let v2422 = g_storeTemp(p_t, v2353, v2421);
return v2422;
}
let v2423 = rt_concat(v2151, ")");
let v2424 = g_cat(v2370, "(", v2423);
let v2425 = g_storeTemp(p_t, v2353, v2424);
return v2425;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v2428 = g_native(p_t);
if ((!v2428)) {
let v2430 = g_cat("rt_index(", p_values, ")");
let v2431 = g_storeTemp(p_t, p_elem, v2430);
return v2431;
}
let v2432 = g_typename(p_elem);
let v2433 = g_cat("*(", v2432, " *)rt_element(");
let v2434 = g_cat(v2433, p_values, ")");
let v2435 = g_storeTemp(p_t, p_elem, v2434);
return v2435;
}
function g_listLiteral(p_t) {
let v2438 = rt_lookup(p_t, "hint");
let v2439 = g_key("element", v2438);
let v2440 = rt_lookup(p_t, v2439);
let v2441 = v2440;
rt_put(p_t, "hint", "");
let v2442 = "";
let v2443 = 0n;
let v2444 = true;
while (true) {
let v2445 = v2444;
if (v2445) {
let v2446 = g_peek(p_t);
v2445 = !rt_eq(v2446, "]"); }
if (!(v2445)) break;
let v2448 = g_expression(p_t, 1n);
let v2449 = v2448;
if (rt_eq(v2441, "")) {
v2441 = v2449.m_kind;
}
g_same(p_t, v2441, v2449.m_kind);
if ((v2443>0n)) {
let v2452 = rt_concat(v2442, ", ");
v2442 = v2452;
}
let v2453 = rt_concat(v2442, v2449.m_code);
v2442 = v2453;
let v2454 = rt_add(v2443, 1n);
v2443 = v2454;
let v2455 = g_accept(p_t, ",");
v2444 = v2455;
}
g_requireToken(p_t, "]");
if (rt_eq(v2441, "")) {
v2441 = "Int";
}
let v2457 = g_listKind(p_t, v2441);
let v2458 = v2457;
let v2459 = g_x64(p_t);
if (v2459) {
let v2461 = module_fn_39(p_t, v2442, v2458, v2441);
return v2461;
}
let v2462 = g_native(p_t);
if ((!v2462)) {
let v2464 = g_cat("[", v2442, "]");
let v2465 = g_storeTemp(p_t, v2458, v2464);
return v2465;
}
if (!rt_eq(v2441, "Int")) {
let v2467 = "NULL";
let v2468 = g_managed(v2441);
if (v2468) {
let v2470 = g_typename(v2441);
let v2471 = rt_concat("rt_trace_", v2470);
v2467 = v2471;
}
let v2472 = "NULL";
if ((v2443>0n)) {
let v2474 = g_typename(v2441);
let v2475 = g_cat("(", v2474, "[]){");
let v2476 = g_cat(v2475, v2442, "}");
v2472 = v2476;
}
let v2477 = g_typename(v2441);
let v2478 = g_cat("sizeof(", v2477, "), ");
let v2479 = v2478;
let v2480 = rt_digits(v2443);
let v2481 = g_cat(v2480, ", ", v2479);
let v2482 = g_cat(v2472, ", ", v2481);
let v2483 = v2482;
let v2484 = rt_concat(v2467, ")");
let v2485 = g_cat("rt_vector(", v2483, v2484);
let v2486 = g_storeTemp(p_t, v2458, v2485);
return v2486;
}
if ((v2443==0n)) {
let v2488 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v2488;
}
let v2489 = g_cat("rt_list((Int[]){", v2442, "}, ");
let v2490 = v2489;
let v2491 = rt_digits(v2443);
let v2492 = g_cat(v2490, v2491, ")");
let v2493 = g_storeTemp(p_t, "Ints", v2492);
return v2493;
}
function g_quoteToken(p_t, p_word) {
let v2496 = g_native(p_t);
let v2497 = v2496;
let v2498 = rt_lookup(p_t, "web");
let v2499 = rt_eq(v2498, "yes");
let v2500 = (!v2497);
if (v2500) {
v2500 = (!v2499); }
if (v2500) {
return p_word;
}
let v2502 = rt_dictionary();
let v2503 = v2502;
let v2504 = 0n;
let v2505 = 0n;
while (true) {
let v2506 = rt_bytes(p_word);
if (!((v2505<v2506))) break;
let v2508 = rt_byteAt(p_word, v2505);
let v2509 = v2508;
let v2510 = v2497;
if (v2510) {
v2510 = (v2509==63n); }
let v2511 = v2510;
if (!v2511) {
let v2512 = v2499;
if (v2512) {
v2512 = (v2509==60n); }
v2511 = v2512; }
if (v2511) {
let v2514 = rt_cut(p_word, v2504, v2505);
rt_pushText(v2503, v2514);
if (v2497) {
rt_pushText(v2503, "\\?");
}
else {
rt_pushText(v2503, "\\x3c");
}
let v2517 = rt_add(v2505, 1n);
v2504 = v2517;
}
let v2518 = rt_add(v2505, 1n);
v2505 = v2518;
}
let v2519 = rt_cut(p_word, v2504, v2505);
rt_pushText(v2503, v2519);
let v2520 = rt_finish(v2503);
return v2520;
}
function g_suspend(p_t, p_job) {
let v2523 = rt_lookup(p_t, "suspends");
if (rt_eq(v2523, "")) {
g_error(p_t, "await requires async fn");
}
let v2525 = g_parsingTemplate(p_t);
if (v2525) {
let v2527 = g_Expr("Generic", "");
return v2527;
}
let v2528 = g_key("joined", p_job.m_kind);
let v2529 = rt_lookup(p_t, v2528);
let v2530 = v2529;
if (rt_eq(v2530, "")) {
g_error(p_t, "await expects a Task");
}
let v2532 = g_x64(p_t);
if (v2532) {
let v2534 = module_fn_31(p_t, p_job, v2530);
return v2534;
}
let v2535 = g_native(p_t);
if ((!v2535)) {
let v2537 = g_cat("(yield ", p_job.m_code, ")");
let v2538 = g_storeTemp(p_t, v2530, v2537);
return v2538;
}
let v2539 = rt_lookup(p_t, "counter");
let v2540 = rt_number(v2539);
let v2541 = rt_add(v2540, 1n);
let v2542 = rt_digits(v2541);
let v2543 = v2542;
rt_put(p_t, "counter", v2543);
let v2544 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v2544);
let v2545 = g_cat("self->pc = ", v2543, "; return; case ");
let v2546 = g_cat(v2545, v2543, ":;");
g_emit(p_t, v2546);
let v2547 = g_Expr("Unit", "");
let v2548 = v2547;
if (!rt_eq(v2530, "Unit")) {
let v2550 = g_typename(v2530);
let v2551 = g_cat("*(", v2550, " *)self->wait->value");
let v2552 = g_storeTemp(p_t, v2530, v2551);
v2548 = v2552;
}
g_emit(p_t, "self->wait = NULL;");
return v2548;
}
function g_closure(p_t) {
let v2555 = rt_lookup(p_t, "lambda");
if (!rt_eq(v2555, "")) {
g_error(p_t, "nested closure");
}
let v2557 = g_identifier(p_t);
let v2558 = v2557;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v2559 = g_fresh(p_t);
let v2560 = v2559;
let v2561 = rt_lookup(p_t, "scope");
let v2562 = v2561;
let v2563 = g_key("parent", v2560);
rt_put(p_t, v2563, v2562);
rt_put(p_t, "scope", v2560);
g_bind(p_t, v2558, "Int", "arg", false);
rt_put(p_t, "lambda", v2560);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v2564 = g_x64(p_t);
if (v2564) {
module_fn_43(p_t, v2560);
}
let v2566 = g_expression(p_t, 1n);
let v2567 = v2566;
g_same(p_t, "Int", v2567.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v2562);
let v2568 = rt_lookup(p_t, "captures");
let v2569 = v2568;
let v2570 = g_x64(p_t);
if (v2570) {
let v2572 = module_fn_44(p_t, v2560, v2567.m_code, v2569);
return v2572;
}
let v2573 = g_native(p_t);
if ((!v2573)) {
let v2575 = g_cat("((env)=>arg=>", v2567.m_code, ")([");
let v2576 = v2575;
let v2577 = g_cat(v2576, v2569, "])");
let v2578 = g_storeTemp(p_t, "IntFn", v2577);
return v2578;
}
let v2579 = rt_concat("lambda_", v2560);
let v2580 = v2579;
let v2581 = g_cat("static Int ", v2580, "(Int arg, const Int *env) { (void)env; return ");
let v2582 = v2581;
let v2583 = g_cat(v2582, v2567.m_code, "; }");
g_declareType(p_t, v2583);
let v2584 = g_cat("rt_closure(", v2580, ",(Int[]){");
let v2585 = g_cat(v2584, v2569, "},sizeof(Int)*");
let v2586 = v2585;
let v2587 = rt_lookup(p_t, "captureCount");
let v2588 = g_cat(v2586, v2587, ")");
let v2589 = g_storeTemp(p_t, "IntFn", v2588);
return v2589;
}
function g_interpolate(p_t, p_raw) {
let v2592 = 1n;
let v2593 = v2592;
let v2594 = "\"\"";
while (true) {
let v2595 = rt_bytes(p_raw);
let v2596 = rt_sub(v2595, 1n);
if (!((v2592<v2596))) break;
let v2598 = rt_byteAt(p_raw, v2592);
if ((v2598==123n)) {
let v2600 = rt_cut(p_raw, v2593, v2592);
let v2601 = g_cat("\"", v2600, "\"");
let v2602 = g_quoteToken(p_t, v2601);
let v2603 = v2602;
let v2604 = g_cat("rt_concat(", v2594, ",");
let v2605 = g_cat(v2604, v2603, ")");
v2594 = v2605;
let v2606 = rt_add(v2592, 1n);
v2592 = v2606;
let v2607 = v2592;
while (true) {
let v2608 = rt_bytes(p_raw);
let v2609 = rt_sub(v2608, 1n);
let v2610 = (v2592<v2609);
if (v2610) {
let v2611 = rt_byteAt(p_raw, v2592);
v2610 = (v2611!=125n); }
if (!(v2610)) break;
let v2613 = rt_add(v2592, 1n);
v2592 = v2613;
}
let v2614 = rt_bytes(p_raw);
let v2615 = rt_sub(v2614, 1n);
if ((v2592==v2615)) {
g_error(p_t, "unclosed interpolation");
}
let v2617 = rt_cut(p_raw, v2607, v2592);
let v2618 = rt_lookup(p_t, "pos");
let v2619 = g_variable(p_t, v2617, v2618);
let v2620 = v2619;
let v2621 = v2620.m_code;
if (rt_eq(v2620.m_kind, "Int")) {
let v2623 = g_cat("rt_digits(", v2621, ")");
v2621 = v2623;
}
else {
if (rt_eq(v2620.m_kind, "Bool")) {
let v2625 = g_cat("(", v2621, " ? \"true\" : \"false\")");
v2621 = v2625;
}
else {
g_same(p_t, "Str", v2620.m_kind);
}
}
let v2627 = g_cat("rt_concat(", v2594, ",");
let v2628 = g_cat(v2627, v2621, ")");
v2594 = v2628;
let v2629 = rt_add(v2592, 1n);
v2593 = v2629;
}
let v2630 = rt_add(v2592, 1n);
v2592 = v2630;
}
let v2631 = rt_cut(p_raw, v2593, v2592);
let v2632 = g_cat("\"", v2631, "\"");
let v2633 = g_quoteToken(p_t, v2632);
let v2634 = v2633;
let v2635 = g_cat("rt_concat(", v2594, ",");
let v2636 = g_cat(v2635, v2634, ")");
let v2637 = g_storeTemp(p_t, "Str", v2636);
return v2637;
}
function g_atom(p_t) {
let v2640 = rt_lookup(p_t, "lambda");
let v2641 = !rt_eq(v2640, "");
if (v2641) {
let v2642 = g_peek(p_t);
let v2643 = rt_byteAt(v2642, 0n);
let v2644 = g_letter(v2643);
v2641 = (!v2644); }
let v2645 = v2641;
if (v2645) {
let v2646 = g_peek(p_t);
let v2647 = rt_byteAt(v2646, 0n);
let v2648 = g_digit(v2647);
v2645 = (!v2648); }
let v2649 = v2645;
if (v2649) {
let v2650 = g_peek(p_t);
v2649 = !rt_eq(v2650, "("); }
let v2651 = v2649;
if (v2651) {
let v2652 = g_peek(p_t);
v2651 = !rt_eq(v2652, "-"); }
if (v2651) {
g_error(p_t, "expected integer closure operand");
}
let v2654 = g_accept(p_t, "|");
if (v2654) {
let v2656 = g_closure(p_t);
return v2656;
}
let v2657 = g_peek(p_t);
let v2658 = rt_eq(v2657, "f");
if (v2658) {
let v2659 = rt_lookup(p_t, "pos");
let v2660 = rt_number(v2659);
let v2661 = rt_add(v2660, 1n);
let v2662 = rt_digits(v2661);
let v2663 = rt_lookup(p_t, v2662);
let v2664 = rt_byteAt(v2663, 0n);
v2658 = (v2664==34n); }
if (v2658) {
let v2666 = g_take(p_t);
let v2667 = g_x64(p_t);
if (v2667) {
let v2669 = g_take(p_t);
let v2670 = module_fn_45(p_t, v2669);
return v2670;
}
let v2671 = g_take(p_t);
let v2672 = g_interpolate(p_t, v2671);
return v2672;
}
let v2673 = g_accept(p_t, "None");
if (v2673) {
let v2675 = rt_lookup(p_t, "hint");
let v2676 = v2675;
let v2677 = g_key("optional", v2676);
let v2678 = rt_lookup(p_t, v2677);
if (rt_eq(v2678, "")) {
g_error(p_t, "None requires Option type");
}
let v2680 = g_x64(p_t);
if (v2680) {
let v2682 = module_fn_26(p_t, "Int", "0");
let v2683 = v2682;
let v2684 = module_fn_40(p_t, v2676, "Int", v2683.m_code, false);
return v2684;
}
let v2685 = g_native(p_t);
if (v2685) {
let v2687 = g_typename(v2676);
let v2688 = g_cat("(", v2687, "){0}");
let v2689 = g_storeTemp(p_t, v2676, v2688);
return v2689;
}
let v2690 = g_storeTemp(p_t, v2676, "({ok:false})");
return v2690;
}
let v2691 = g_accept(p_t, "await");
if (v2691) {
let v2693 = g_expression(p_t, 7n);
let v2694 = g_suspend(p_t, v2693);
return v2694;
}
let v2695 = g_accept(p_t, "[");
if (v2695) {
let v2697 = g_listLiteral(p_t);
return v2697;
}
let v2698 = g_accept(p_t, "(");
if (v2698) {
let v2700 = g_expression(p_t, 1n);
let v2701 = v2700;
g_requireToken(p_t, ")");
return v2701;
}
let v2702 = g_accept(p_t, "!");
if (v2702) {
let v2704 = g_expression(p_t, 7n);
let v2705 = v2704;
g_same(p_t, "Bool", v2705.m_kind);
let v2706 = g_x64(p_t);
if (v2706) {
let v2708 = module_fn_35(p_t, "Bool", "gran_not", v2705.m_code);
return v2708;
}
let v2709 = g_cat("(!", v2705.m_code, ")");
let v2710 = g_Expr("Bool", v2709);
return v2710;
}
let v2711 = g_accept(p_t, "-");
if (v2711) {
let v2713 = g_expression(p_t, 7n);
let v2714 = v2713;
let v2715 = g_parsingTemplate(p_t);
let v2716 = v2715;
if (v2716) {
v2716 = rt_eq(v2714.m_kind, "Generic"); }
if (v2716) {
return v2714;
}
let v2718 = g_x64(p_t);
let v2719 = v2718;
if (v2719) {
let v2720 = g_floating(v2714.m_kind);
v2719 = v2720; }
if (v2719) {
let v2722 = module_fn_35(p_t, v2714.m_kind, "gran_fneg", v2714.m_code);
return v2722;
}
let v2723 = g_floating(v2714.m_kind);
if (v2723) {
let v2725 = g_cat("(-", v2714.m_code, ")");
let v2726 = g_Expr(v2714.m_kind, v2725);
return v2726;
}
g_same(p_t, "Int", v2714.m_kind);
let v2727 = g_x64(p_t);
if (v2727) {
let v2729 = module_fn_35(p_t, "Int", "gran_neg", v2714.m_code);
return v2729;
}
let v2730 = g_cat("rt_neg(", v2714.m_code, ")");
let v2731 = g_storeTemp(p_t, "Int", v2730);
return v2731;
}
let v2732 = g_peek(p_t);
let v2733 = v2732;
let v2734 = rt_eq(v2733, "true");
if (!v2734) {
v2734 = rt_eq(v2733, "false"); }
if (v2734) {
let v2736 = g_x64(p_t);
if (v2736) {
let v2738 = g_take(p_t);
let v2739 = module_fn_26(p_t, "Bool", v2738);
return v2739;
}
let v2740 = g_take(p_t);
let v2741 = g_Expr("Bool", v2740);
return v2741;
}
let v2742 = rt_byteAt(v2733, 0n);
let v2743 = g_digit(v2742);
if (v2743) {
let v2745 = g_take(p_t);
let v2746 = g_key("floatKind", v2733);
let v2747 = rt_lookup(p_t, v2746);
let v2748 = v2747;
if (!rt_eq(v2748, "")) {
let v2750 = g_key("floatValue", v2733);
let v2751 = rt_lookup(p_t, v2750);
let v2752 = v2751;
let v2753 = g_x64(p_t);
if (v2753) {
let v2755 = g_cat("\"", v2752, "\"");
let v2756 = module_fn_26(p_t, "Str", v2755);
let v2757 = v2756;
let v2758 = "gran_decimalValue";
if (rt_eq(v2748, "F32")) {
v2758 = "gran_single";
}
let v2760 = module_fn_35(p_t, v2748, v2758, v2757.m_code);
return v2760;
}
if (rt_eq(v2748, "F32")) {
let v2762 = g_cat("rt_f32(", v2752, ")");
let v2763 = g_Expr(v2748, v2762);
return v2763;
}
let v2764 = g_Expr(v2748, v2752);
return v2764;
}
let v2765 = "Int";
let v2766 = v2733;
let v2767 = rt_bytes(v2733);
let v2768 = v2767;
let v2769 = rt_sub(v2768, 1n);
let v2770 = rt_byteAt(v2733, v2769);
if ((v2770==117n)) {
v2765 = "UInt";
let v2772 = rt_sub(v2768, 1n);
let v2773 = rt_cut(v2733, 0n, v2772);
v2766 = v2773;
}
else {
let v2774 = rt_sub(v2768, 2n);
let v2775 = rt_byteAt(v2733, v2774);
if ((v2775==117n)) {
v2765 = "Byte";
let v2777 = rt_sub(v2768, 2n);
let v2778 = rt_cut(v2733, 0n, v2777);
v2766 = v2778;
}
}
let v2779 = g_x64(p_t);
if (v2779) {
let v2781 = module_fn_26(p_t, v2765, v2766);
return v2781;
}
let v2782 = g_native(p_t);
if ((!v2782)) {
let v2784 = rt_concat(v2766, "n");
let v2785 = g_Expr(v2765, v2784);
return v2785;
}
if (rt_eq(v2765, "Int")) {
let v2787 = g_cat("INT64_C(", v2766, ")");
let v2788 = g_Expr(v2765, v2787);
return v2788;
}
let v2789 = g_cat("UINT64_C(", v2766, ")");
let v2790 = g_Expr(v2765, v2789);
return v2790;
}
let v2791 = rt_byteAt(v2733, 0n);
if ((v2791==34n)) {
let v2793 = g_x64(p_t);
if (v2793) {
let v2795 = g_take(p_t);
let v2796 = module_fn_26(p_t, "Str", v2795);
return v2796;
}
let v2797 = g_take(p_t);
let v2798 = g_quoteToken(p_t, v2797);
let v2799 = g_Expr("Str", v2798);
return v2799;
}
let v2800 = rt_lookup(p_t, "pos");
let v2801 = v2800;
let v2802 = g_identifier(p_t);
let v2803 = v2802;
let v2804 = g_accept(p_t, "::");
if (v2804) {
let v2806 = v2803;
let v2807 = g_identifier(p_t);
let v2808 = g_cat(v2803, "::", v2807);
v2803 = v2808;
let v2809 = g_key("enum", v2806);
let v2810 = rt_lookup(p_t, v2809);
if (!rt_eq(v2810, "")) {
let v2812 = g_key("case", v2803);
let v2813 = rt_lookup(p_t, v2812);
let v2814 = v2813;
if (rt_eq(v2814, "")) {
g_errorAt(p_t, v2801, "unknown enum variant");
}
let v2816 = g_x64(p_t);
if (v2816) {
let v2818 = module_fn_26(p_t, v2806, v2814);
return v2818;
}
let v2819 = g_native(p_t);
if (v2819) {
let v2821 = g_Expr(v2806, v2814);
return v2821;
}
let v2822 = rt_concat(v2814, "n");
let v2823 = g_Expr(v2806, v2822);
return v2823;
}
}
let v2824 = g_accept(p_t, "(");
if (v2824) {
let v2826 = rt_lookup(p_t, "currentSpace");
let v2827 = rt_concat(v2826, v2803);
let v2828 = v2827;
let v2829 = g_key("fn", v2828);
let v2830 = rt_lookup(p_t, v2829);
if (!rt_eq(v2830, "")) {
v2803 = v2828;
}
let v2832 = g_Expr("", "");
let v2833 = g_call(p_t, v2803, v2832, v2801);
return v2833;
}
let v2834 = g_variable(p_t, v2803, v2801);
return v2834;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v2839 = rt_eq(p_op, "==");
if (!v2839) {
v2839 = rt_eq(p_op, "!="); }
if (v2839) {
return 3n;
}
let v2841 = rt_eq(p_op, "<");
if (!v2841) {
v2841 = rt_eq(p_op, ">"); }
let v2842 = v2841;
if (!v2842) {
v2842 = rt_eq(p_op, "<="); }
let v2843 = v2842;
if (!v2843) {
v2843 = rt_eq(p_op, ">="); }
if (v2843) {
return 4n;
}
let v2845 = rt_eq(p_op, "+");
if (!v2845) {
v2845 = rt_eq(p_op, "-"); }
if (v2845) {
return 5n;
}
let v2847 = rt_eq(p_op, "*");
if (!v2847) {
v2847 = rt_eq(p_op, "/"); }
let v2848 = v2847;
if (!v2848) {
v2848 = rt_eq(p_op, "%"); }
if (v2848) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v2852 = g_parsingTemplate(p_t);
let v2853 = v2852;
if (v2853) {
let v2854 = rt_eq(p_a.m_kind, "Generic");
if (!v2854) {
v2854 = rt_eq(p_b.m_kind, "Generic"); }
v2853 = v2854; }
if (v2853) {
let v2856 = g_Expr("Generic", "");
return v2856;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v2857 = g_floating(p_a.m_kind);
if (v2857) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v2860 = g_x64(p_t);
if (v2860) {
let v2862 = module_fn_42(p_t, p_op, p_a, p_b);
return v2862;
}
let v2863 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v2864 = g_cat("(", v2863, ")");
let v2865 = v2864;
let v2866 = g_precedence(p_op);
if ((v2866<=4n)) {
let v2868 = g_Expr("Bool", v2865);
return v2868;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v2870 = g_cat("rt_f32(", v2865, ")");
v2865 = v2870;
}
let v2871 = g_storeTemp(p_t, p_a.m_kind, v2865);
return v2871;
}
let v2872 = rt_eq(p_op, "==");
if (!v2872) {
v2872 = rt_eq(p_op, "!="); }
if (v2872) {
if (rt_eq(p_a.m_kind, "Str")) {
let v2875 = g_x64(p_t);
if (v2875) {
let v2877 = module_fn_38(p_t, p_op, p_a, p_b);
return v2877;
}
let v2878 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v2878 = "!rt_eq(";
}
let v2880 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v2881 = g_cat(v2878, v2880, ")");
let v2882 = g_Expr("Bool", v2881);
return v2882;
}
let v2883 = g_scalarInt(p_a.m_kind);
let v2884 = (!v2883);
if (v2884) {
v2884 = !rt_eq(p_a.m_kind, "Bool"); }
let v2885 = v2884;
if (v2885) {
let v2886 = g_key("enum", p_a.m_kind);
let v2887 = rt_lookup(p_t, v2886);
v2885 = rt_eq(v2887, ""); }
if (v2885) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v2890 = g_scalarInt(p_a.m_kind);
if ((!v2890)) {
g_error(p_t, "expected integer operands");
}
}
let v2892 = g_precedence(p_op);
if ((v2892<=4n)) {
let v2894 = g_x64(p_t);
if (v2894) {
let v2896 = module_fn_38(p_t, p_op, p_a, p_b);
return v2896;
}
let v2897 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v2898 = g_cat("(", v2897, ")");
let v2899 = g_Expr("Bool", v2898);
return v2899;
}
let v2900 = "add";
if (rt_eq(p_op, "-")) {
v2900 = "sub";
}
if (rt_eq(p_op, "*")) {
v2900 = "mul";
}
if (rt_eq(p_op, "/")) {
v2900 = "div";
}
if (rt_eq(p_op, "%")) {
v2900 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v2906 = g_cat(p_a.m_kind, "_", v2900);
v2900 = v2906;
}
let v2907 = g_x64(p_t);
if (v2907) {
let v2909 = rt_concat("gran_", v2900);
let v2910 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v2911 = module_fn_35(p_t, p_a.m_kind, v2909, v2910);
return v2911;
}
let v2912 = g_cat("rt_", v2900, "(");
let v2913 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v2914 = g_cat(v2912, v2913, ")");
let v2915 = g_storeTemp(p_t, p_a.m_kind, v2914);
return v2915;
}
function g_expression(p_t, p_minRank) {
let v2918 = g_atom(p_t);
let v2919 = v2918;
while (true) {
let v2920 = g_peek(p_t);
let v2921 = rt_eq(v2920, ".");
if (!v2921) {
let v2922 = g_peek(p_t);
v2921 = rt_eq(v2922, "["); }
if (!(v2921)) break;
let v2924 = g_accept(p_t, "[");
if (v2924) {
let v2926 = g_key("element", v2919.m_kind);
let v2927 = rt_lookup(p_t, v2926);
let v2928 = v2927;
if (rt_eq(v2928, "")) {
g_same(p_t, "Ints", v2919.m_kind);
}
let v2930 = g_expression(p_t, 1n);
let v2931 = v2930;
g_same(p_t, "Int", v2931.m_kind);
g_requireToken(p_t, "]");
let v2932 = g_x64(p_t);
if (v2932) {
let v2934 = v2928;
if (rt_eq(v2934, "")) {
v2934 = "Int";
}
let v2936 = g_cat(v2919.m_code, ", ", v2931.m_code);
let v2937 = module_fn_35(p_t, v2934, "gran_index", v2936);
v2919 = v2937;
}
else {
if (rt_eq(v2928, "")) {
let v2939 = g_cat(v2919.m_code, ", ", v2931.m_code);
let v2940 = g_cat("rt_index(", v2939, ")");
let v2941 = g_storeTemp(p_t, "Int", v2940);
v2919 = v2941;
}
else {
let v2943 = g_cat(v2919.m_code, ", ", v2931.m_code);
let v2944 = g_vectorIndex(p_t, v2928, v2943);
v2919 = v2944;
}
}
}
else {
g_requireToken(p_t, ".");
let v2946 = rt_lookup(p_t, "pos");
let v2947 = v2946;
let v2948 = g_identifier(p_t);
let v2949 = v2948;
let v2950 = rt_eq(v2949, "await");
if (v2950) {
let v2951 = g_isTask(v2919.m_kind);
let v2952 = v2951;
if (!v2952) {
let v2953 = g_parsingTemplate(p_t);
v2952 = v2953; }
v2950 = v2952; }
if (v2950) {
let v2955 = g_suspend(p_t, v2919);
v2919 = v2955;
}
else {
let v2956 = g_accept(p_t, "(");
if (v2956) {
let v2958 = g_cat(v2919.m_kind, "::", v2949);
let v2959 = g_call(p_t, v2958, v2919, v2947);
v2919 = v2959;
}
else {
let v2960 = g_parsingTemplate(p_t);
if (v2960) {
let v2962 = g_Expr("Generic", "");
v2919 = v2962;
}
else {
let v2964 = g_key("field", v2919.m_kind);
let v2965 = g_key(v2964, v2949);
let v2966 = rt_lookup(p_t, v2965);
let v2967 = v2966;
if (rt_eq(v2967, "")) {
let v2969 = rt_concat("unknown field ", v2949);
g_errorAt(p_t, v2947, v2969);
}
let v2970 = g_x64(p_t);
if (v2970) {
let v2972 = g_key("field", v2919.m_kind);
let v2973 = g_key(v2972, v2949);
let v2974 = module_fn_37(p_t, v2919, v2973, v2967);
v2919 = v2974;
}
else {
let v2976 = g_cat(v2919.m_code, ".m_", v2949);
let v2977 = g_Expr(v2967, v2976);
v2919 = v2977;
}
}
}
}
}
}
while (true) {
let v2978 = g_peek(p_t);
let v2979 = g_precedence(v2978);
if (!((v2979>=p_minRank))) break;
let v2981 = g_take(p_t);
let v2982 = v2981;
let v2983 = rt_lookup(p_t, "lambda");
let v2984 = !rt_eq(v2983, "");
if (v2984) {
let v2985 = g_precedence(v2982);
v2984 = (v2985<5n); }
if (v2984) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v2987 = g_precedence(v2982);
let v2988 = v2987;
if ((v2988<=2n)) {
g_same(p_t, "Bool", v2919.m_kind);
let v2990 = v2919;
let v2991 = "";
let v2992 = g_x64(p_t);
if (v2992) {
let v2994 = module_fn_22(p_t, "Bool");
let v2995 = g_Expr("Bool", v2994);
v2990 = v2995;
module_fn_24(p_t, v2919.m_code, v2990.m_code);
let v2996 = module_fn_19(p_t);
v2991 = v2996;
let v2997 = "je ";
if (rt_eq(v2982, "||")) {
v2997 = "jne ";
}
module_fn_27(p_t, v2990.m_code, v2997, v2991);
}
else {
let v3000 = g_storeTemp(p_t, "Bool", v2919.m_code);
v2990 = v3000;
}
let v3001 = v2990.m_code;
if (rt_eq(v2982, "||")) {
let v3003 = rt_concat("!", v3001);
v3001 = v3003;
}
let v3004 = g_cat("if (", v3001, ") {");
g_emit(p_t, v3004);
let v3005 = g_saveRoots(p_t);
let v3006 = v3005;
let v3007 = rt_add(v2988, 1n);
let v3008 = g_expression(p_t, v3007);
let v3009 = v3008;
g_same(p_t, "Bool", v3009.m_kind);
let v3010 = g_x64(p_t);
if (v3010) {
module_fn_24(p_t, v3009.m_code, v2990.m_code);
module_fn_20(p_t, v2991);
}
let v3012 = g_native(p_t);
if (v3012) {
let v3014 = rt_concat(v3009.m_code, ";");
let v3015 = g_cat(v2990.m_code, " = ", v3014);
g_emit(p_t, v3015);
g_restoreRoots(p_t, v3006);
g_emit(p_t, "}");
}
else {
let v3017 = rt_concat(v3009.m_code, "; }");
let v3018 = g_cat(v2990.m_code, " = ", v3017);
g_emit(p_t, v3018);
}
v2919 = v2990;
}
else {
let v3020 = rt_add(v2988, 1n);
let v3021 = g_expression(p_t, v3020);
let v3022 = v3021;
let v3023 = g_combine(p_t, v2982, v2919, v3022);
v2919 = v3023;
}
}
return v2919;
}
function g_conditional(p_t) {
let v3026 = g_expression(p_t, 1n);
let v3027 = v3026;
g_same(p_t, "Bool", v3027.m_kind);
let v3028 = g_cat("if (", v3027.m_code, ") {");
g_emit(p_t, v3028);
let v3029 = "";
let v3030 = "";
let v3031 = g_x64(p_t);
if (v3031) {
let v3033 = module_fn_19(p_t);
v3029 = v3033;
let v3034 = module_fn_19(p_t);
v3030 = v3034;
module_fn_27(p_t, v3027.m_code, "je ", v3029);
}
let v3035 = g_block(p_t);
let v3036 = v3035;
g_emit(p_t, "}");
let v3037 = g_x64(p_t);
if (v3037) {
module_fn_15(p_t, "jmp ", v3030);
module_fn_20(p_t, v3029);
}
let v3039 = g_accept(p_t, "else");
if ((!v3039)) {
let v3041 = g_x64(p_t);
if (v3041) {
module_fn_20(p_t, v3030);
}
return false;
}
g_emit(p_t, "else {");
let v3043 = false;
let v3044 = g_accept(p_t, "if");
if (v3044) {
let v3046 = g_conditional(p_t);
v3043 = v3046;
}
else {
let v3048 = g_block(p_t);
v3043 = v3048;
}
g_emit(p_t, "}");
let v3049 = g_x64(p_t);
if (v3049) {
module_fn_20(p_t, v3030);
}
let v3051 = v3036;
if (v3051) {
v3051 = v3043; }
return v3051;
}
function g_matchArms(p_t) {
let v3054 = g_expression(p_t, 1n);
let v3055 = v3054;
let v3056 = v3055;
let v3057 = "";
let v3058 = g_x64(p_t);
if (v3058) {
let v3060 = module_fn_19(p_t);
v3057 = v3060;
}
else {
let v3062 = g_storeTemp(p_t, v3055.m_kind, v3055.m_code);
v3056 = v3062;
}
g_requireToken(p_t, "{");
let v3063 = rt_dictionary();
let v3064 = v3063;
let v3065 = true;
let v3066 = false;
let v3067 = true;
while (true) {
let v3068 = g_peek(p_t);
if (!(!rt_eq(v3068, "}"))) break;
if (v3066) {
g_error(p_t, "unreachable match arm");
}
let v3071 = "";
if ((!v3065)) {
v3071 = "else ";
}
let v3073 = rt_lookup(p_t, "scope");
let v3074 = v3073;
let v3075 = "";
let v3076 = g_x64(p_t);
if (v3076) {
let v3078 = module_fn_19(p_t);
v3075 = v3078;
}
let v3079 = g_key("payload", v3056.m_kind);
let v3080 = rt_lookup(p_t, v3079);
let v3081 = v3080;
let v3082 = g_accept(p_t, "_");
if (v3082) {
v3066 = true;
let v3084 = rt_concat(v3071, "{");
g_emit(p_t, v3084);
}
else {
let v3085 = g_key("enum", v3056.m_kind);
let v3086 = rt_lookup(p_t, v3085);
if (!rt_eq(v3086, "")) {
let v3088 = g_peek(p_t);
let v3089 = !rt_eq(v3088, v3056.m_kind);
if (!v3089) {
let v3090 = rt_lookup(p_t, "pos");
let v3091 = rt_number(v3090);
let v3092 = rt_add(v3091, 1n);
let v3093 = rt_digits(v3092);
let v3094 = rt_lookup(p_t, v3093);
v3089 = !rt_eq(v3094, "::"); }
if (v3089) {
g_error(p_t, "expected qualified enum variant");
}
let v3096 = rt_lookup(p_t, "pos");
let v3097 = rt_number(v3096);
let v3098 = rt_add(v3097, 2n);
let v3099 = rt_digits(v3098);
let v3100 = rt_lookup(p_t, v3099);
let v3101 = v3100;
let v3102 = g_atom(p_t);
let v3103 = v3102;
g_same(p_t, v3056.m_kind, v3103.m_kind);
let v3104 = g_key("case", v3101);
let v3105 = rt_hasKey(v3064, v3104);
if (v3105) {
g_error(p_t, "duplicate enum arm");
}
let v3107 = g_key("case", v3101);
rt_put(v3064, v3107, "yes");
let v3108 = g_x64(p_t);
if (v3108) {
let v3110 = module_fn_38(p_t, "==", v3056, v3103);
let v3111 = v3110;
module_fn_27(p_t, v3111.m_code, "je ", v3075);
}
let v3112 = 1n;
let v3113 = rt_hasKey(v3064, "count");
if (v3113) {
let v3115 = rt_lookup(v3064, "count");
let v3116 = rt_number(v3115);
let v3117 = rt_add(v3116, 1n);
v3112 = v3117;
}
let v3118 = rt_digits(v3112);
rt_put(v3064, "count", v3118);
let v3119 = rt_digits(v3112);
let v3120 = g_key("enum", v3056.m_kind);
let v3121 = rt_lookup(p_t, v3120);
v3066 = rt_eq(v3119, v3121);
if (v3066) {
let v3123 = rt_concat(v3071, "{");
g_emit(p_t, v3123);
}
else {
let v3125 = rt_concat(v3071, "if (");
let v3126 = g_cat(v3056.m_code, "==", v3103.m_code);
let v3127 = g_cat(v3125, v3126, ") {");
g_emit(p_t, v3127);
}
}
else {
let v3128 = g_key("optional", v3056.m_kind);
let v3129 = rt_lookup(p_t, v3128);
if (!rt_eq(v3129, "")) {
let v3131 = g_take(p_t);
let v3132 = v3131;
let v3133 = !rt_eq(v3132, "Some");
if (v3133) {
v3133 = !rt_eq(v3132, "None"); }
if (v3133) {
g_error(p_t, "expected Some or None");
}
let v3135 = rt_hasKey(v3064, v3132);
if (v3135) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v3064, v3132, "yes");
let v3137 = g_x64(p_t);
if (v3137) {
module_fn_41(p_t, v3056, rt_eq(v3132, "Some"), v3075);
}
let v3139 = rt_concat(v3056.m_code, ".ok");
let v3140 = v3139;
if (rt_eq(v3132, "Some")) {
g_requireToken(p_t, "(");
let v3142 = g_identifier(p_t);
let v3143 = v3142;
g_requireToken(p_t, ")");
let v3144 = g_fresh(p_t);
let v3145 = v3144;
let v3146 = g_key("parent", v3145);
rt_put(p_t, v3146, v3074);
rt_put(p_t, "scope", v3145);
let v3147 = g_key("optional", v3056.m_kind);
let v3148 = rt_lookup(p_t, v3147);
let v3149 = v3148;
let v3150 = rt_concat(v3056.m_code, ".val");
let v3151 = v3150;
let v3152 = g_x64(p_t);
if (v3152) {
let v3154 = module_fn_35(p_t, v3149, "gran_value", v3056.m_code);
v3151 = v3154.m_code;
}
g_bind(p_t, v3143, v3149, v3151, false);
}
else {
let v3156 = rt_concat("!", v3140);
v3140 = v3156;
}
if (v3065) {
let v3158 = g_cat("if (", v3140, ") {");
g_emit(p_t, v3158);
}
else {
g_emit(p_t, "else {");
v3066 = true;
}
}
else {
let v3160 = !rt_eq(v3081, "");
if (!v3160) {
let v3161 = g_parsingTemplate(p_t);
let v3162 = v3161;
if (v3162) {
let v3163 = g_peek(p_t);
let v3164 = rt_eq(v3163, "Ok");
if (!v3164) {
let v3165 = g_peek(p_t);
v3164 = rt_eq(v3165, "Err"); }
v3162 = v3164; }
v3160 = v3162; }
if (v3160) {
let v3167 = g_take(p_t);
let v3168 = v3167;
let v3169 = !rt_eq(v3168, "Ok");
if (v3169) {
v3169 = !rt_eq(v3168, "Err"); }
if (v3169) {
g_error(p_t, "expected Ok or Err");
}
let v3171 = rt_lookup(v3064, v3168);
if (!rt_eq(v3171, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v3064, v3168, "yes");
g_requireToken(p_t, "(");
let v3173 = g_identifier(p_t);
let v3174 = v3173;
g_requireToken(p_t, ")");
let v3175 = g_fresh(p_t);
let v3176 = v3175;
let v3177 = g_key("parent", v3176);
rt_put(p_t, v3177, v3074);
rt_put(p_t, "scope", v3176);
let v3178 = rt_concat(v3056.m_code, ".ok");
let v3179 = v3178;
if (rt_eq(v3168, "Err")) {
let v3181 = rt_concat("!", v3179);
v3179 = v3181;
}
if (v3065) {
let v3183 = g_cat("if (", v3179, ") {");
g_emit(p_t, v3183);
}
else {
g_emit(p_t, "else {");
v3066 = true;
}
let v3185 = g_x64(p_t);
if (v3185) {
module_fn_41(p_t, v3056, rt_eq(v3168, "Ok"), v3075);
let v3187 = v3081;
if (rt_eq(v3168, "Err")) {
v3187 = "Str";
}
let v3189 = module_fn_35(p_t, v3187, "gran_value", v3056.m_code);
let v3190 = v3189;
g_bind(p_t, v3174, v3187, v3190.m_code, false);
}
else {
let v3191 = g_parsingTemplate(p_t);
if (v3191) {
let v3193 = g_fresh(p_t);
g_bind(p_t, v3174, "Generic", v3193, false);
}
else {
if (rt_eq(v3168, "Ok")) {
let v3195 = rt_concat(v3056.m_code, ".val");
g_bind(p_t, v3174, v3081, v3195, false);
}
else {
let v3197 = rt_concat(v3056.m_code, ".err");
g_bind(p_t, v3174, "Str", v3197, false);
}
}
}
}
else {
let v3199 = g_accept(p_t, "-");
let v3200 = v3199;
let v3201 = g_peek(p_t);
let v3202 = v3201;
let v3203 = rt_byteAt(v3202, 0n);
let v3204 = g_digit(v3203);
let v3205 = (!v3204);
if (v3205) {
let v3206 = rt_byteAt(v3202, 0n);
v3205 = (v3206!=34n); }
let v3207 = v3205;
if (v3207) {
v3207 = !rt_eq(v3202, "true"); }
let v3208 = v3207;
if (v3208) {
v3208 = !rt_eq(v3202, "false"); }
if (v3208) {
g_error(p_t, "expected literal or _");
}
let v3210 = g_key("floatKind", v3202);
let v3211 = rt_lookup(p_t, v3210);
if (!rt_eq(v3211, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v3213 = g_atom(p_t);
let v3214 = v3213;
let v3215 = v3202;
if (v3200) {
g_same(p_t, "Int", v3214.m_kind);
let v3217 = g_x64(p_t);
if (v3217) {
let v3219 = module_fn_35(p_t, "Int", "gran_neg", v3214.m_code);
v3214 = v3219;
}
else {
let v3221 = rt_concat("-", v3214.m_code);
let v3222 = g_Expr("Int", v3221);
v3214 = v3222;
}
if (!rt_eq(v3202, "0")) {
let v3224 = rt_concat("-", v3202);
v3215 = v3224;
}
}
let v3225 = rt_lookup(v3064, v3215);
if (!rt_eq(v3225, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v3064, v3215, "yes");
let v3227 = g_combine(p_t, "==", v3056, v3214);
let v3228 = v3227;
let v3229 = g_x64(p_t);
if (v3229) {
module_fn_27(p_t, v3228.m_code, "je ", v3075);
}
let v3231 = rt_lookup(v3064, "true");
let v3232 = !rt_eq(v3231, "");
if (v3232) {
let v3233 = rt_lookup(v3064, "false");
v3232 = !rt_eq(v3233, ""); }
if (v3232) {
v3066 = true;
g_emit(p_t, "else {");
}
else {
let v3236 = rt_concat(v3071, "if (");
let v3237 = g_cat(v3236, v3228.m_code, ") {");
g_emit(p_t, v3237);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v3238 = g_block(p_t);
if ((!v3238)) {
v3067 = false;
}
let v3240 = g_x64(p_t);
if (v3240) {
module_fn_15(p_t, "jmp ", v3057);
module_fn_20(p_t, v3075);
}
rt_put(p_t, "scope", v3074);
g_emit(p_t, "}");
v3065 = false;
let v3242 = g_peek(p_t);
if (!rt_eq(v3242, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v3066)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v3245 = g_x64(p_t);
if (v3245) {
module_fn_20(p_t, v3057);
}
let v3247 = g_take(p_t);
return v3067;
}
function g_returnValue(p_t, p_value) {
let v3250 = g_x64(p_t);
if (v3250) {
module_fn_32(p_t, p_value);
return;
}
let v3252 = g_inFrame(p_t);
if (v3252) {
if (!rt_eq(p_value, "")) {
let v3255 = rt_lookup(p_t, "return");
let v3256 = g_typename(v3255);
let v3257 = g_cat("*(", v3256, " *)self->value = ");
let v3258 = g_cat(v3257, p_value, ";");
g_emit(p_t, v3258);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v3262 = g_cat("return ", p_value, ";");
g_emit(p_t, v3262);
}
}
}
function g_debugPoint(p_t) {
let v3265 = rt_lookup(p_t, "pos");
let v3266 = g_key("line", v3265);
let v3267 = rt_lookup(p_t, v3266);
let v3268 = v3267;
let v3269 = rt_eq(v3268, "");
if (!v3269) {
let v3270 = g_parsingTemplate(p_t);
v3269 = v3270; }
if (v3269) {
return;
}
let v3272 = rt_lookup(p_t, "scope");
let v3273 = v3272;
let v3274 = "";
while (true) {
if (!(!rt_eq(v3273, ""))) break;
let v3276 = g_key("visible", v3273);
let v3277 = rt_lookup(p_t, v3276);
let v3278 = rt_concat(v3277, v3274);
v3274 = v3278;
let v3279 = g_key("parent", v3273);
let v3280 = rt_lookup(p_t, v3279);
v3273 = v3280;
}
let v3281 = rt_lookup(p_t, "debugFn");
let v3282 = g_cat("rt_debug(\"", v3281, "\",");
let v3283 = v3282;
let v3284 = g_cat(v3283, v3268, ",{");
let v3285 = g_cat(v3284, v3274, "});");
g_emit(p_t, v3285);
}
function g_statement(p_t) {
let v3288 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v3288, "")) {
g_debugPoint(p_t);
}
let v3290 = "";
let v3291 = g_peek(p_t);
if (!rt_eq(v3291, "return")) {
let v3293 = g_saveRoots(p_t);
v3290 = v3293;
}
let v3294 = g_accept(p_t, "match");
if (v3294) {
let v3296 = g_matchArms(p_t);
let v3297 = v3296;
g_restoreRoots(p_t, v3290);
return v3297;
}
let v3298 = g_accept(p_t, "if");
if (v3298) {
let v3300 = g_conditional(p_t);
let v3301 = v3300;
g_restoreRoots(p_t, v3290);
return v3301;
}
let v3302 = g_accept(p_t, "while");
if (v3302) {
let v3304 = "";
let v3305 = "";
let v3306 = g_x64(p_t);
if (v3306) {
let v3308 = module_fn_19(p_t);
v3304 = v3308;
let v3309 = module_fn_19(p_t);
v3305 = v3309;
module_fn_20(p_t, v3304);
module_fn_15(p_t, "call ", "gran_collect");
}
g_emit(p_t, "while (true) {");
let v3310 = g_native(p_t);
if (v3310) {
g_emit(p_t, "rt_collect();");
}
let v3312 = g_expression(p_t, 1n);
let v3313 = v3312;
g_same(p_t, "Bool", v3313.m_kind);
g_restoreRoots(p_t, v3290);
let v3314 = g_cat("if (!(", v3313.m_code, ")) break;");
g_emit(p_t, v3314);
let v3315 = g_x64(p_t);
if (v3315) {
module_fn_27(p_t, v3313.m_code, "je ", v3305);
}
let v3317 = g_block(p_t);
let v3318 = g_x64(p_t);
if (v3318) {
module_fn_15(p_t, "jmp ", v3304);
module_fn_20(p_t, v3305);
}
g_restoreRoots(p_t, v3290);
g_emit(p_t, "}");
return false;
}
let v3320 = g_accept(p_t, "return");
if (v3320) {
let v3322 = rt_lookup(p_t, "return");
let v3323 = v3322;
let v3324 = g_peek(p_t);
if (rt_eq(v3324, ";")) {
g_same(p_t, v3323, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v3323);
let v3327 = g_expression(p_t, 1n);
let v3328 = v3327;
rt_put(p_t, "hint", "");
if (rt_eq(v3328.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v3323, v3328.m_kind);
g_returnValue(p_t, v3328.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v3330 = g_peek(p_t);
let v3331 = rt_eq(v3330, "var");
if (!v3331) {
let v3332 = g_peek(p_t);
v3331 = rt_eq(v3332, "let"); }
if (v3331) {
let v3334 = g_take(p_t);
let v3335 = rt_eq(v3334, "var");
let v3336 = g_identifier(p_t);
let v3337 = v3336;
let v3338 = "";
let v3339 = g_accept(p_t, ":");
if (v3339) {
let v3341 = g_kindOf(p_t);
v3338 = v3341;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v3338);
let v3342 = g_expression(p_t, 1n);
let v3343 = v3342;
rt_put(p_t, "hint", "");
let v3344 = g_accept(p_t, "?");
if (v3344) {
let v3346 = rt_lookup(p_t, "return");
let v3347 = v3346;
let v3348 = g_key("payload", v3343.m_kind);
let v3349 = rt_lookup(p_t, v3348);
let v3350 = v3349;
let v3351 = g_parsingTemplate(p_t);
if (v3351) {
let v3353 = g_Expr("Generic", "");
v3343 = v3353;
}
else {
let v3355 = rt_eq(v3350, "");
if (!v3355) {
let v3356 = g_key("payload", v3347);
let v3357 = rt_lookup(p_t, v3356);
v3355 = rt_eq(v3357, ""); }
if (v3355) {
g_error(p_t, "? needs a Result value and return type");
}
let v3359 = g_x64(p_t);
if (v3359) {
let v3361 = module_fn_19(p_t);
let v3362 = v3361;
module_fn_41(p_t, v3343, false, v3362);
module_fn_32(p_t, v3343.m_code);
module_fn_20(p_t, v3362);
let v3363 = module_fn_35(p_t, v3350, "gran_value", v3343.m_code);
v3343 = v3363;
}
else {
let v3365 = rt_concat(v3343.m_code, ".err");
let v3366 = g_variant(p_t, v3347, false, v3365);
let v3367 = v3366;
let v3368 = g_cat("if (!", v3343.m_code, ".ok) {");
g_emit(p_t, v3368);
g_returnValue(p_t, v3367);
g_emit(p_t, "}");
let v3369 = rt_concat(v3343.m_code, ".val");
let v3370 = g_Expr(v3350, v3369);
v3343 = v3370;
}
}
}
if (!rt_eq(v3338, "")) {
g_same(p_t, v3338, v3343.m_kind);
}
if (rt_eq(v3343.m_kind, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
let v3373 = g_fresh(p_t);
let v3374 = g_localSlot(p_t, v3343.m_kind, v3373);
let v3375 = v3374;
let v3376 = g_x64(p_t);
if (v3376) {
let v3378 = module_fn_22(p_t, v3343.m_kind);
v3375 = v3378;
module_fn_24(p_t, v3343.m_code, v3375);
}
g_bind(p_t, v3337, v3343.m_kind, v3375, v3335);
let v3379 = g_declaration(p_t, v3343.m_kind, v3375);
let v3380 = rt_concat(v3343.m_code, ";");
let v3381 = g_cat(v3379, " = ", v3380);
g_emit(p_t, v3381);
g_restoreRoots(p_t, v3290);
g_root(p_t, v3343.m_kind, v3375);
}
else {
let v3383 = rt_lookup(p_t, "pos");
let v3384 = rt_number(v3383);
let v3385 = rt_add(v3384, 1n);
let v3386 = rt_digits(v3385);
let v3387 = rt_lookup(p_t, v3386);
let v3388 = v3387;
let v3389 = rt_eq(v3388, "=");
if (!v3389) {
v3389 = rt_eq(v3388, "+="); }
let v3390 = v3389;
if (!v3390) {
v3390 = rt_eq(v3388, "-="); }
let v3391 = v3390;
if (!v3391) {
v3391 = rt_eq(v3388, "*="); }
if (v3391) {
let v3393 = rt_lookup(p_t, "pos");
let v3394 = v3393;
let v3395 = g_identifier(p_t);
let v3396 = g_variable(p_t, v3395, v3394);
let v3397 = v3396;
let v3398 = g_key("mut", v3397.m_code);
let v3399 = rt_lookup(p_t, v3398);
if (rt_eq(v3399, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v3401 = g_take(p_t);
let v3402 = v3401;
let v3403 = g_expression(p_t, 1n);
let v3404 = v3403;
g_same(p_t, v3397.m_kind, v3404.m_kind);
if (!rt_eq(v3402, "=")) {
let v3406 = rt_cut(v3402, 0n, 1n);
let v3407 = g_combine(p_t, v3406, v3397, v3404);
v3404 = v3407;
}
let v3408 = g_x64(p_t);
if (v3408) {
module_fn_24(p_t, v3404.m_code, v3397.m_code);
}
let v3410 = rt_concat(v3404.m_code, ";");
let v3411 = g_cat(v3397.m_code, " = ", v3410);
g_emit(p_t, v3411);
}
else {
let v3413 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v3290);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v3416 = rt_lookup(p_t, "scope");
let v3417 = v3416;
let v3418 = g_fresh(p_t);
let v3419 = v3418;
let v3420 = g_key("parent", v3419);
rt_put(p_t, v3420, v3417);
rt_put(p_t, "scope", v3419);
let v3421 = false;
while (true) {
let v3422 = g_peek(p_t);
if (!(!rt_eq(v3422, "}"))) break;
if (v3421) {
g_error(p_t, "unreachable statement");
}
let v3425 = g_statement(p_t);
v3421 = v3425;
}
let v3426 = g_take(p_t);
rt_put(p_t, "scope", v3417);
return v3421;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v3429 = rt_lookup(p_t, "return");
let v3430 = v3429;
let v3431 = "0";
let v3432 = "NULL";
if (!rt_eq(v3430, "Unit")) {
let v3434 = g_typename(v3430);
let v3435 = g_cat("sizeof(", v3434, ")");
v3431 = v3435;
let v3436 = g_managed(v3430);
if (v3436) {
let v3438 = g_typename(v3430);
let v3439 = rt_concat("rt_trace_", v3438);
v3432 = v3439;
}
}
let v3440 = rt_lookup(p_t, "slots");
let v3441 = g_cat("typedef struct { ", v3440, "} ");
let v3442 = g_cat(v3441, p_frameType, ";");
g_declareType(p_t, v3442);
let v3443 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v3444 = v3443;
let v3445 = rt_lookup(p_t, "traces");
let v3446 = g_cat(p_frameType, " *v = p; (void)v; ", v3445);
let v3447 = v3446;
let v3448 = g_cat(v3444, v3447, "}");
g_declareType(p_t, v3448);
let v3449 = g_key("header", p_name);
let v3450 = rt_lookup(p_t, v3449);
let v3451 = rt_concat(v3450, " {");
g_emit(p_t, v3451);
let v3452 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v3453 = v3452;
let v3454 = g_cat("sizeof(", p_frameType, "), trace_");
let v3455 = g_cat(v3454, p_frameType, ", ");
let v3456 = v3455;
let v3457 = rt_concat(v3432, ");");
let v3458 = g_cat(v3431, ", ", v3457);
let v3459 = g_cat(v3453, v3456, v3458);
g_emit(p_t, v3459);
let v3460 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v3460);
let v3461 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v3461);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v3464 = g_key("body", p_name);
let v3465 = rt_lookup(p_t, v3464);
rt_put(p_t, "pos", v3465);
let v3466 = g_key("space", p_name);
let v3467 = rt_lookup(p_t, v3466);
rt_put(p_t, "currentSpace", v3467);
let v3468 = g_key("generic", p_name);
let v3469 = rt_lookup(p_t, v3468);
let v3470 = v3469;
if (!rt_eq(v3470, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v3470);
rt_put(p_t, "concrete", "Generic");
}
else {
let v3473 = g_key("substitution", p_name);
let v3474 = rt_lookup(p_t, v3473);
rt_put(p_t, "typeVar", v3474);
let v3475 = g_key("actual", p_name);
let v3476 = rt_lookup(p_t, v3475);
rt_put(p_t, "concrete", v3476);
}
let v3477 = g_key("fn", p_name);
let v3478 = rt_lookup(p_t, v3477);
let v3479 = v3478;
rt_put(p_t, "return", v3479);
let v3480 = g_fresh(p_t);
rt_put(p_t, "scope", v3480);
let v3481 = 0n;
let v3482 = g_key("param", p_name);
let v3483 = v3482;
let v3484 = g_key("async", p_name);
let v3485 = rt_lookup(p_t, v3484);
let v3486 = v3485;
rt_put(p_t, "suspends", v3486);
let v3487 = g_x64(p_t);
if (v3487) {
if (!rt_eq(v3479, "Unit")) {
let v3490 = module_fn_21(p_t, v3479);
}
module_fn_28(p_t, p_name);
}
let v3491 = g_key("symbol", p_name);
let v3492 = rt_lookup(p_t, v3491);
let v3493 = rt_concat("Frame_", v3492);
let v3494 = v3493;
let v3495 = g_key("symbol", p_name);
let v3496 = rt_lookup(p_t, v3495);
let v3497 = rt_concat("resume_", v3496);
let v3498 = v3497;
let v3499 = g_inFrame(p_t);
if (v3499) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v3501 = g_cat("static void ", v3498, "(Future self) {");
g_emit(p_t, v3501);
let v3502 = rt_concat(v3494, " *f = self->frame; (void)f;");
g_emit(p_t, v3502);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v3504 = g_key("header", p_name);
let v3505 = rt_lookup(p_t, v3504);
let v3506 = rt_concat(v3505, " {");
g_emit(p_t, v3506);
if (!rt_eq(v3486, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v3508 = g_native(p_t);
if (v3508) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v3510 = rt_digits(v3481);
let v3511 = g_key(v3483, v3510);
let v3512 = rt_lookup(p_t, v3511);
if (!(!rt_eq(v3512, ""))) break;
let v3514 = rt_digits(v3481);
let v3515 = g_key(v3483, v3514);
let v3516 = rt_lookup(p_t, v3515);
let v3517 = v3516;
let v3518 = g_parameterKind(p_t, p_name, v3481);
let v3519 = v3518;
let v3520 = rt_concat("p_", v3517);
let v3521 = v3520;
let v3522 = g_localSlot(p_t, v3519, v3521);
let v3523 = v3522;
let v3524 = g_x64(p_t);
if (v3524) {
let v3526 = module_fn_22(p_t, v3519);
v3523 = v3526;
let v3527 = module_fn_23(p_t, v3481);
module_fn_18(p_t, v3523, v3527, false);
}
let v3528 = g_inFrame(p_t);
if (v3528) {
let v3530 = rt_lookup(p_t, "initSlots");
let v3531 = g_cat(v3523, " = ", v3521);
let v3532 = g_cat(v3530, v3531, "; ");
rt_put(p_t, "initSlots", v3532);
}
g_bind(p_t, v3517, v3519, v3523, false);
g_root(p_t, v3519, v3523);
let v3533 = rt_add(v3481, 1n);
v3481 = v3533;
}
let v3534 = g_native(p_t);
if (v3534) {
g_emit(p_t, "rt_collect();");
}
let v3536 = g_x64(p_t);
if (v3536) {
module_fn_30(p_t, v3481);
}
let v3538 = g_block(p_t);
let v3539 = v3538;
let v3540 = !rt_eq(v3479, "Unit");
if (v3540) {
v3540 = (!v3539); }
if (v3540) {
let v3542 = rt_concat("missing return in ", p_name);
g_error(p_t, v3542);
}
if ((!v3539)) {
let v3544 = g_inFrame(p_t);
if (v3544) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v3547 = g_x64(p_t);
if (v3547) {
if ((!v3539)) {
module_fn_32(p_t, "");
}
module_fn_33(p_t);
}
let v3550 = g_inFrame(p_t);
if (v3550) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v3486, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v3553 = g_inFrame(p_t);
let v3554 = v3553;
if (v3554) {
let v3555 = g_parsingTemplate(p_t);
v3554 = (!v3555); }
if (v3554) {
g_taskConstructor(p_t, p_name, v3494, v3498);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v3559 = rt_concat(p_name, "Host");
let v3560 = rt_lookup(p_t, v3559);
if (rt_eq(v3560, "")) {
return "";
}
let v3562 = g_cat("selfhost/", p_name, p_suffix);
let v3563 = rt_resource(v3562);
let v3564 = rt_concat("\n", v3563);
return v3564;
}
function g_extensions(p_t, p_suffix) {
let v3567 = g_extension(p_t, "streams", p_suffix);
let v3568 = g_extension(p_t, "sqlite", p_suffix);
let v3569 = g_extension(p_t, "network", p_suffix);
let v3570 = g_cat(v3567, v3568, v3569);
let v3571 = v3570;
let v3572 = g_extension(p_t, "server", p_suffix);
let v3573 = v3572;
if (!rt_eq(v3573, "")) {
let v3575 = rt_concat("selfhost/channels", p_suffix);
let v3576 = rt_resource(v3575);
let v3577 = g_cat(v3573, "\n", v3576);
v3573 = v3577;
}
let v3578 = g_extension(p_t, "parallel", p_suffix);
let v3579 = g_extension(p_t, "redis", p_suffix);
let v3580 = rt_concat(v3578, v3579);
let v3581 = v3580;
let v3582 = g_extension(p_t, "download", p_suffix);
let v3583 = g_cat(v3571, v3581, v3582);
let v3584 = g_extension(p_t, "scheduler", p_suffix);
let v3585 = g_cat(v3583, v3573, v3584);
return v3585;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug) {
let v3588 = rt_dictionary();
let v3589 = v3588;
if (p_debug) {
rt_put(v3589, "debugFile", p_file);
}
let v3591 = rt_eq(p_mode, "--asm-x64-linux");
if (!v3591) {
v3591 = rt_eq(p_mode, "--linux-x64"); }
let v3592 = v3591;
if (!v3592) {
v3592 = rt_eq(p_mode, "--windows-x64"); }
if (v3592) {
rt_put(v3589, "machine", "yes");
}
let v3594 = rt_eq(p_mode, "--linux-x64");
if (!v3594) {
v3594 = rt_eq(p_mode, "--windows-x64"); }
if (v3594) {
rt_put(v3589, "imageOS", p_mode);
rt_put(v3589, "image", "yes");
module_fn_55(v3589);
}
rt_put(v3589, "counter", "0");
let v3596 = rt_eq(p_mode, "--web");
let v3597 = rt_eq(p_mode, "--c");
if (!v3597) {
v3597 = rt_eq(p_mode, "--native"); }
let v3598 = v3597;
if (v3598) {
rt_put(v3589, "native", "yes");
}
if (v3596) {
rt_put(v3589, "web", "yes");
}
rt_put(v3589, "nextToken", "5");
g_lex(v3589, p_file, p_source);
let v3601 = g_peek(v3589);
let v3602 = v3601;
let v3603 = !rt_eq(v3602, "");
if (v3603) {
v3603 = !rt_eq(v3602, "enum"); }
let v3604 = v3603;
if (v3604) {
v3604 = !rt_eq(v3602, "async"); }
let v3605 = v3604;
if (v3605) {
v3605 = !rt_eq(v3602, "fn"); }
let v3606 = v3605;
if (v3606) {
v3606 = !rt_eq(v3602, "mod"); }
let v3607 = v3606;
if (v3607) {
v3607 = !rt_eq(v3602, "struct"); }
let v3608 = v3607;
if (v3608) {
v3608 = !rt_eq(v3602, "interface"); }
let v3609 = v3608;
if (v3609) {
v3609 = !rt_eq(v3602, "impl"); }
if (v3609) {
rt_put(v3589, "0", "fn");
rt_put(v3589, "1", "main");
rt_put(v3589, "2", "(");
rt_put(v3589, "3", ")");
rt_put(v3589, "4", "{");
let v3611 = rt_lookup(v3589, "nextToken");
let v3612 = v3611;
let v3613 = rt_number(v3612);
let v3614 = rt_sub(v3613, 1n);
let v3615 = rt_digits(v3614);
let v3616 = v3615;
rt_put(v3589, v3616, "}");
let v3617 = rt_concat("@", v3612);
let v3618 = rt_concat("@", v3616);
let v3619 = rt_lookup(v3589, v3618);
rt_put(v3589, v3617, v3619);
let v3620 = rt_number(v3612);
let v3621 = rt_add(v3620, 1n);
let v3622 = rt_digits(v3621);
rt_put(v3589, "nextToken", v3622);
rt_put(v3589, "pos", "0");
}
g_library(v3589);
let v3623 = g_scan(v3589, p_file, "", 0n, false);
let v3624 = v3623;
let v3625 = g_standardLibrary(v3589, v3624);
let v3626 = v3625;
let v3627 = rt_lookup(v3589, "fn:main");
let v3628 = !rt_eq(v3627, "Unit");
if (!v3628) {
let v3629 = rt_lookup(v3589, "params:main");
v3628 = !rt_eq(v3629, ""); }
if (v3628) {
g_error(v3589, "expected fn main()");
}
let v3631 = 0n;
let v3632 = rt_digits(v3626);
rt_put(v3589, "count", v3632);
while (true) {
let v3633 = rt_lookup(v3589, "count");
let v3634 = rt_number(v3633);
if (!((v3631<v3634))) break;
let v3636 = rt_digits(v3631);
let v3637 = g_key("function", v3636);
let v3638 = rt_lookup(v3589, v3637);
let v3639 = v3638;
g_body(v3589, v3639);
let v3640 = rt_add(v3631, 1n);
v3631 = v3640;
}
let v3641 = module_fn_12(v3589);
if (v3641) {
let v3643 = module_fn_57(v3589);
return v3643;
}
let v3644 = g_x64(v3589);
if (v3644) {
let v3646 = rt_finish(v3589);
let v3647 = rt_concat(v3646, ".section .note.GNU-stack,\"\",@progbits\n");
return v3647;
}
let v3648 = "g_main();";
let v3649 = rt_lookup(v3589, "schedulerHost");
if (!rt_eq(v3649, "")) {
let v3651 = rt_concat(v3648, " rt_dispatch();");
v3648 = v3651;
}
if (v3598) {
let v3653 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v3648, " return 0; }");
g_emit(v3589, v3653);
let v3654 = rt_lookup(v3589, "types");
let v3655 = rt_lookup(v3589, "prototypes");
let v3656 = rt_concat(v3654, v3655);
let v3657 = v3656;
let v3658 = rt_resource("selfhost/runtime.c");
let v3659 = v3658;
let v3660 = rt_lookup(v3589, "io");
if (rt_eq(v3660, "yes")) {
let v3662 = rt_resource("selfhost/io.c");
let v3663 = g_cat(v3659, "\n", v3662);
v3659 = v3663;
}
let v3664 = rt_lookup(v3589, "serverHost");
let v3665 = !rt_eq(v3664, "");
if (!v3665) {
let v3666 = rt_lookup(v3589, "redisHost");
v3665 = !rt_eq(v3666, ""); }
if (v3665) {
let v3668 = rt_concat("#define GRAN_SERVER 1\n", v3659);
v3659 = v3668;
}
let v3669 = g_extensions(v3589, ".c");
let v3670 = rt_concat(v3659, v3669);
let v3671 = rt_finish(v3589);
let v3672 = rt_concat(v3657, v3671);
let v3673 = g_cat(v3670, "\n", v3672);
return v3673;
}
let v3674 = rt_resource("granlang/core.js");
let v3675 = rt_resource("selfhost/values.js");
let v3676 = g_cat(v3674, "\n", v3675);
let v3677 = v3676;
if (v3596) {
let v3679 = "";
if (!rt_eq(p_css, "")) {
let v3681 = rt_readText(p_css);
v3679 = v3681;
}
let v3682 = rt_lookup(v3589, "fn:update");
let v3683 = !rt_eq(v3682, "Unit");
if (!v3683) {
let v3684 = rt_lookup(v3589, "params:update");
v3683 = !rt_eq(v3684, "Str:Str:"); }
if (v3683) {
g_error(v3589, "web target requires fn update(action: String, value: String)");
}
let v3686 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v3687 = g_cat(v3686, v3679, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v3688 = v3687;
let v3689 = rt_resource("granlang/browser.js");
let v3690 = rt_resource("selfhost/wire.js");
let v3691 = g_cat(v3689, "\n", v3690);
let v3692 = g_cat(v3677, "\n", v3691);
let v3693 = v3692;
let v3694 = g_cat(v3688, v3693, "\n");
let v3695 = rt_finish(v3589);
let v3696 = g_cat(v3694, v3695, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v3696;
}
let v3697 = rt_concat("reset(); ", v3648);
g_emit(v3589, v3697);
let v3698 = rt_resource("selfhost/node.js");
let v3699 = v3698;
if (p_debug) {
let v3701 = rt_resource("selfhost/debug.js");
let v3702 = g_cat(v3699, "\n", v3701);
v3699 = v3702;
}
let v3703 = rt_lookup(v3589, "io");
if (rt_eq(v3703, "yes")) {
let v3705 = rt_resource("selfhost/io.js");
let v3706 = g_cat(v3699, "\n", v3705);
v3699 = v3706;
}
let v3707 = g_cat("\"use strict\";\n", v3677, "\n");
let v3708 = g_extensions(v3589, ".js");
let v3709 = rt_concat(v3699, v3708);
let v3710 = rt_finish(v3589);
let v3711 = rt_concat("\n", v3710);
let v3712 = g_cat(v3707, v3709, v3711);
return v3712;
}
function g_fullstack(p_dir) {
let v3715 = rt_concat(p_dir, "/shared.gran");
let v3716 = rt_readText(v3715);
let v3717 = rt_concat(v3716, "\n");
let v3718 = v3717;
let v3719 = rt_concat(p_dir, "/client.gran");
let v3720 = v3719;
let v3721 = rt_concat(p_dir, "/client.css");
let v3722 = rt_readText(v3720);
let v3723 = rt_concat(v3718, v3722);
let v3724 = g_compile(v3720, "--web", v3721, v3723, false);
let v3725 = v3724;
let v3726 = rt_dictionary();
let v3727 = v3726;
rt_pushText(v3727, v3718);
rt_pushText(v3727, "fn clientPage() -> Str { return \"");
let v3728 = 0n;
let v3729 = 0n;
while (true) {
let v3730 = rt_bytes(v3725);
if (!((v3728<v3730))) break;
let v3732 = rt_byteAt(v3725, v3728);
let v3733 = v3732;
let v3734 = (v3733==34n);
if (!v3734) {
v3734 = (v3733==92n); }
let v3735 = v3734;
if (!v3735) {
v3735 = (v3733<32n); }
if (v3735) {
let v3737 = rt_cut(v3725, v3729, v3728);
rt_pushText(v3727, v3737);
if ((v3733==34n)) {
rt_pushText(v3727, "\\\"");
}
else {
if ((v3733==92n)) {
rt_pushText(v3727, "\\\\");
}
else {
if ((v3733==10n)) {
rt_pushText(v3727, "\\n");
}
else {
if ((v3733==13n)) {
rt_pushText(v3727, "\\r");
}
else {
if ((v3733==9n)) {
rt_pushText(v3727, "\\t");
}
else {
rt_fail("unsupported control character in client");
}
}
}
}
}
let v3744 = rt_add(v3728, 1n);
v3729 = v3744;
}
let v3745 = rt_add(v3728, 1n);
v3728 = v3745;
}
let v3746 = rt_cut(v3725, v3729, v3728);
rt_pushText(v3727, v3746);
rt_pushText(v3727, "\"; }\n");
let v3747 = rt_concat(p_dir, "/portable.gran");
let v3748 = rt_readText(v3747);
rt_pushText(v3727, v3748);
let v3749 = rt_finish(v3727);
return v3749;
}
function g_main() {
let v3752 = rt_argument(1n);
let v3753 = v3752;
if (rt_eq(v3753, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v3755 = rt_eq(v3753, "--help");
if (!v3755) {
v3755 = rt_eq(v3753, ""); }
if (v3755) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build --fullstack DIR -o OUTPUT");
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux|--asm-x64-linux|--linux-x64|--windows-x64] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v3757 = !rt_eq(v3753, "build");
if (v3757) {
v3757 = !rt_eq(v3753, "check"); }
let v3758 = v3757;
if (v3758) {
v3758 = !rt_eq(v3753, "run"); }
let v3759 = v3758;
if (v3759) {
v3759 = !rt_eq(v3753, "debug"); }
if (v3759) {
rt_fail("expected build, check or run (use --help)");
}
let v3761 = "--js";
let v3762 = rt_independent();
let v3763 = v3762;
if (v3763) {
v3763 = !rt_eq(v3753, "debug"); }
if (v3763) {
let v3765 = rt_machineTarget();
v3761 = v3765;
}
let v3766 = "";
let v3767 = "";
let v3768 = "";
let v3769 = false;
let v3770 = false;
let v3771 = 2n;
while (true) {
let v3772 = rt_argument(v3771);
if (!(!rt_eq(v3772, ""))) break;
let v3774 = rt_argument(v3771);
let v3775 = v3774;
let v3776 = rt_eq(v3775, "--web");
if (!v3776) {
v3776 = rt_eq(v3775, "--js"); }
let v3777 = v3776;
if (!v3777) {
v3777 = rt_eq(v3775, "--native"); }
let v3778 = v3777;
if (!v3778) {
v3778 = rt_eq(v3775, "--c"); }
let v3779 = v3778;
if (!v3779) {
v3779 = rt_eq(v3775, "--elf-x64-linux"); }
let v3780 = v3779;
if (!v3780) {
v3780 = rt_eq(v3775, "--asm-x64-linux"); }
let v3781 = v3780;
if (!v3781) {
v3781 = rt_eq(v3775, "--linux-x64"); }
let v3782 = v3781;
if (!v3782) {
v3782 = rt_eq(v3775, "--windows-x64"); }
if (v3782) {
v3761 = v3775;
}
else {
if (rt_eq(v3775, "--fullstack")) {
v3770 = true;
}
else {
if (rt_eq(v3775, "--stdin")) {
v3769 = true;
}
else {
if (rt_eq(v3775, "-o")) {
let v3787 = rt_add(v3771, 1n);
v3771 = v3787;
let v3788 = rt_argument(v3771);
v3767 = v3788;
if (rt_eq(v3767, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v3775, "--css")) {
let v3791 = rt_add(v3771, 1n);
v3771 = v3791;
let v3792 = rt_argument(v3771);
v3768 = v3792;
if (rt_eq(v3768, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v3794 = rt_eq(v3766, "");
if (v3794) {
let v3795 = rt_byteAt(v3775, 0n);
v3794 = (v3795!=45n); }
if (v3794) {
v3766 = v3775;
}
else {
let v3798 = rt_concat("unexpected argument ", v3775);
rt_fail(v3798);
}
}
}
}
}
}
let v3799 = rt_add(v3771, 1n);
v3771 = v3799;
}
if (rt_eq(v3766, "")) {
rt_fail("missing source path");
}
let v3801 = rt_independent();
let v3802 = v3801;
if (v3802) {
v3802 = rt_eq(v3761, "--native"); }
if (v3802) {
let v3804 = rt_machineTarget();
v3761 = v3804;
}
let v3805 = !rt_eq(v3768, "");
if (v3805) {
v3805 = !rt_eq(v3761, "--web"); }
if (v3805) {
rt_fail("--css needs --web");
}
let v3807 = rt_eq(v3753, "build");
if (v3807) {
v3807 = rt_eq(v3767, ""); }
if (v3807) {
rt_fail("build requires -o OUTPUT");
}
let v3809 = !rt_eq(v3753, "build");
if (v3809) {
v3809 = !rt_eq(v3767, ""); }
if (v3809) {
rt_fail("-o requires build");
}
let v3811 = rt_eq(v3753, "run");
if (v3811) {
v3811 = !rt_eq(v3761, "--js"); }
let v3812 = v3811;
if (v3812) {
let v3813 = rt_machineTarget();
v3812 = !rt_eq(v3761, v3813); }
if (v3812) {
rt_fail("run requires JS or the current native platform");
}
let v3815 = rt_eq(v3753, "debug");
if (v3815) {
v3815 = !rt_eq(v3761, "--js"); }
if (v3815) {
rt_fail("debug uses JS");
}
let v3817 = "";
if (v3770) {
let v3819 = v3769;
if (!v3819) {
v3819 = !rt_eq(v3768, ""); }
let v3820 = v3819;
if (!v3820) {
v3820 = rt_eq(v3761, "--web"); }
let v3821 = v3820;
if (!v3821) {
v3821 = rt_eq(v3753, "debug"); }
if (v3821) {
rt_fail("incompatible full-stack flags");
}
let v3823 = g_fullstack(v3766);
v3817 = v3823;
let v3824 = rt_concat(v3766, "/portable.gran");
v3766 = v3824;
}
else {
if (v3769) {
if (!rt_eq(v3753, "check")) {
rt_fail("--stdin requires check");
}
let v3827 = rt_dictionary();
let v3828 = v3827;
let v3829 = rt_hostRead(v3828, "", true);
v3817 = v3829;
let v3830 = rt_hasKey(v3828, "error");
if (v3830) {
let v3832 = rt_lookup(v3828, "error");
rt_fail(v3832);
}
}
else {
let v3834 = rt_readText(v3766);
v3817 = v3834;
}
}
let v3835 = g_compile(v3766, v3761, v3768, v3817, rt_eq(v3753, "debug"));
let v3836 = v3835;
if (rt_eq(v3761, "--elf-x64-linux")) {
module_fn_11(v3766, v3817, v3767);
return;
}
if (rt_eq(v3753, "check")) {
return;
}
let v3839 = rt_eq(v3761, "--linux-x64");
if (!v3839) {
v3839 = rt_eq(v3761, "--windows-x64"); }
if (v3839) {
if (rt_eq(v3753, "run")) {
rt_runImage(v3836);
}
else {
rt_saveHex(v3767, v3836);
}
return;
}
let v3843 = rt_eq(v3753, "run");
if (!v3843) {
v3843 = rt_eq(v3753, "debug"); }
if (v3843) {
rt_executeJS(v3836);
return;
}
if (rt_eq(v3761, "--native")) {
rt_linkNative(v3767, v3836);
}
else {
rt_saveText(v3767, v3836);
}
}
reset(); g_main();
