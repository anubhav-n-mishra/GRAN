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
function g_cat(p_a, p_b, p_c) {
let v214 = rt_concat(p_a, p_b);
let v215 = rt_concat(v214, p_c);
return v215;
}
function g_key(p_a, p_b) {
let v218 = g_cat(p_a, ":", p_b);
return v218;
}
function g_digit(p_b) {
let v221 = (p_b>=48n);
if (v221) {
v221 = (p_b<=57n); }
return v221;
}
function g_letter(p_b) {
let v224 = (p_b==95n);
if (!v224) {
let v225 = (p_b>=65n);
if (v225) {
v225 = (p_b<=90n); }
v224 = v225; }
let v226 = v224;
if (!v226) {
let v227 = (p_b>=97n);
if (v227) {
v227 = (p_b<=122n); }
v226 = v227; }
return v226;
}
function g_withinLimit(p_s, p_limit) {
let v230 = rt_bytes(p_s);
let v231 = (v230>1n);
if (v231) {
let v232 = rt_byteAt(p_s, 0n);
v231 = (v232==48n); }
if (v231) {
return false;
}
let v234 = rt_bytes(p_s);
let v235 = rt_bytes(p_limit);
if ((v234!=v235)) {
let v237 = rt_bytes(p_s);
let v238 = rt_bytes(p_limit);
return (v237<v238);
}
let v239 = 0n;
while (true) {
let v240 = rt_bytes(p_s);
if (!((v239<v240))) break;
let v242 = rt_byteAt(p_s, v239);
let v243 = rt_byteAt(p_limit, v239);
if ((v242!=v243)) {
let v245 = rt_byteAt(p_s, v239);
let v246 = rt_byteAt(p_limit, v239);
return (v245<v246);
}
let v247 = rt_add(v239, 1n);
v239 = v247;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v250 = rt_digits(p_line);
let v251 = g_key(p_file, v250);
let v252 = rt_digits(p_col);
let v253 = g_key(v251, v252);
return v253;
}
function g_lex(p_t, p_file, p_source) {
let v256 = 0n;
let v257 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v257, "")) {
let v259 = rt_lookup(p_t, "nextToken");
let v260 = rt_number(v259);
v256 = v260;
}
let v261 = v256;
let v262 = 1n;
let v263 = 0n;
let v264 = 0n;
let v265 = rt_bytes(p_source);
let v266 = v265;
while (true) {
if (!((v264<v266))) break;
let v268 = rt_byteAt(p_source, v264);
let v269 = v268;
let v270 = v264;
let v271 = rt_add(v264, 1n);
v264 = v271;
if ((v269==10n)) {
let v273 = rt_add(v262, 1n);
v262 = v273;
v263 = v264;
}
else {
let v274 = (v269==47n);
if (v274) {
let v275 = rt_byteAt(p_source, v264);
v274 = (v275==47n); }
if (v274) {
while (true) {
let v277 = (v264<v266);
if (v277) {
let v278 = rt_byteAt(p_source, v264);
v277 = (v278!=10n); }
if (!(v277)) break;
let v280 = rt_add(v264, 1n);
v264 = v280;
}
}
else {
let v281 = (v269!=32n);
if (v281) {
v281 = (v269!=13n); }
let v282 = v281;
if (v282) {
v282 = (v269!=9n); }
if (v282) {
let v284 = rt_sub(v270, v263);
let v285 = rt_add(v284, 1n);
let v286 = g_location(p_file, v262, v285);
let v287 = v286;
let v288 = g_letter(v269);
if (v288) {
while (true) {
let v290 = rt_byteAt(p_source, v264);
let v291 = g_letter(v290);
let v292 = v291;
if (!v292) {
let v293 = rt_byteAt(p_source, v264);
let v294 = g_digit(v293);
v292 = v294; }
if (!(v292)) break;
let v296 = rt_add(v264, 1n);
v264 = v296;
}
}
else {
let v297 = g_digit(v269);
if (v297) {
while (true) {
let v299 = rt_byteAt(p_source, v264);
let v300 = g_digit(v299);
if (!(v300)) break;
let v302 = rt_add(v264, 1n);
v264 = v302;
}
let v303 = rt_cut(p_source, v270, v264);
let v304 = v303;
let v305 = rt_byteAt(p_source, v264);
let v306 = v305;
let v307 = (v306==46n);
if (!v307) {
v307 = (v306==101n); }
let v308 = v307;
if (!v308) {
v308 = (v306==69n); }
let v309 = v308;
if (!v309) {
v309 = (v306==102n); }
if (v309) {
let v311 = rt_bytes(v304);
let v312 = (v311>1n);
if (v312) {
v312 = (v269==48n); }
if (v312) {
let v314 = rt_concat(v287, ": leading zero");
rt_fail(v314);
}
if ((v306==46n)) {
let v316 = rt_add(v264, 1n);
v264 = v316;
let v317 = rt_byteAt(p_source, v264);
let v318 = g_digit(v317);
if ((!v318)) {
let v320 = rt_concat(v287, ": expected decimal digits");
rt_fail(v320);
}
while (true) {
let v321 = rt_byteAt(p_source, v264);
let v322 = g_digit(v321);
if (!(v322)) break;
let v324 = rt_add(v264, 1n);
v264 = v324;
}
}
let v325 = rt_byteAt(p_source, v264);
let v326 = (v325==101n);
if (!v326) {
let v327 = rt_byteAt(p_source, v264);
v326 = (v327==69n); }
if (v326) {
let v329 = rt_add(v264, 1n);
v264 = v329;
let v330 = rt_byteAt(p_source, v264);
let v331 = (v330==43n);
if (!v331) {
let v332 = rt_byteAt(p_source, v264);
v331 = (v332==45n); }
if (v331) {
let v334 = rt_add(v264, 1n);
v264 = v334;
}
let v335 = rt_byteAt(p_source, v264);
let v336 = g_digit(v335);
if ((!v336)) {
let v338 = rt_concat(v287, ": expected exponent digits");
rt_fail(v338);
}
while (true) {
let v339 = rt_byteAt(p_source, v264);
let v340 = g_digit(v339);
if (!(v340)) break;
let v342 = rt_add(v264, 1n);
v264 = v342;
}
}
let v343 = rt_cut(p_source, v270, v264);
let v344 = v343;
if ((v306==102n)) {
let v346 = rt_concat(v344, ".0");
v344 = v346;
}
let v347 = "F64";
let v348 = rt_byteAt(p_source, v264);
if ((v348==102n)) {
let v350 = rt_add(v264, 3n);
if ((v350>v266)) {
let v352 = rt_concat(v287, ": invalid float width");
rt_fail(v352);
}
let v353 = rt_add(v264, 3n);
let v354 = rt_cut(p_source, v264, v353);
let v355 = v354;
if (rt_eq(v355, "f32")) {
v347 = "F32";
}
else {
if (!rt_eq(v355, "f64")) {
let v358 = rt_concat(v287, ": invalid float width");
rt_fail(v358);
}
}
let v359 = rt_add(v264, 3n);
v264 = v359;
}
let v360 = rt_finiteLiteral(v344, rt_eq(v347, "F32"));
if ((!v360)) {
let v362 = rt_concat(v347, " literal");
let v363 = g_cat(v287, ": overflowing ", v362);
rt_fail(v363);
}
let v364 = rt_cut(p_source, v270, v264);
let v365 = v364;
let v366 = g_key("floatKind", v365);
rt_put(p_t, v366, v347);
let v367 = g_key("floatValue", v365);
rt_put(p_t, v367, v344);
}
else {
if ((v306==117n)) {
let v369 = rt_add(v264, 1n);
v264 = v369;
let v370 = rt_byteAt(p_source, v264);
if ((v370==56n)) {
let v372 = rt_add(v264, 1n);
v264 = v372;
let v373 = g_withinLimit(v304, "255");
if ((!v373)) {
let v375 = rt_concat(v287, ": invalid Byte literal");
rt_fail(v375);
}
}
else {
let v376 = g_withinLimit(v304, "18446744073709551615");
if ((!v376)) {
let v378 = rt_concat(v287, ": invalid UInt literal");
rt_fail(v378);
}
}
}
else {
let v379 = rt_integerLiteral(v304);
if ((!v379)) {
let v381 = rt_concat(v287, ": invalid or out-of-range Int literal");
rt_fail(v381);
}
}
}
}
else {
if ((v269==34n)) {
while (true) {
let v383 = (v264<v266);
if (v383) {
let v384 = rt_byteAt(p_source, v264);
v383 = (v384!=34n); }
if (!(v383)) break;
let v386 = rt_byteAt(p_source, v264);
let v387 = v386;
if ((v387<32n)) {
let v389 = rt_concat(v287, ": control character or newline in string");
rt_fail(v389);
}
if ((v387==92n)) {
let v391 = rt_add(v264, 1n);
v264 = v391;
let v392 = rt_byteAt(p_source, v264);
let v393 = v392;
let v394 = (v393!=92n);
if (v394) {
v394 = (v393!=34n); }
let v395 = v394;
if (v395) {
v395 = (v393!=110n); }
let v396 = v395;
if (v396) {
v396 = (v393!=114n); }
let v397 = v396;
if (v397) {
v397 = (v393!=116n); }
if (v397) {
let v399 = rt_concat(v287, ": unsupported escape");
rt_fail(v399);
}
}
let v400 = rt_add(v264, 1n);
v264 = v400;
}
if ((v264==v266)) {
let v402 = rt_concat(v287, ": unterminated string");
rt_fail(v402);
}
let v403 = rt_add(v264, 1n);
v264 = v403;
}
else {
let v405 = (v269>127n);
if (!v405) {
v405 = (v269==0n); }
if (v405) {
let v407 = rt_concat(v287, ": invalid character outside string");
rt_fail(v407);
}
let v408 = (v264<v266);
if (v408) {
let v409 = rt_byteAt(p_source, v264);
v408 = (v409<128n); }
if (v408) {
let v411 = rt_add(v264, 1n);
let v412 = rt_cut(p_source, v270, v411);
let v413 = v412;
let v414 = rt_eq(v413, "==");
if (!v414) {
v414 = rt_eq(v413, "!="); }
let v415 = v414;
if (!v415) {
v415 = rt_eq(v413, "<="); }
let v416 = v415;
if (!v416) {
v416 = rt_eq(v413, ">="); }
let v417 = v416;
if (!v417) {
v417 = rt_eq(v413, "->"); }
let v418 = v417;
if (!v418) {
v418 = rt_eq(v413, "=>"); }
let v419 = v418;
if (!v419) {
v419 = rt_eq(v413, "::"); }
let v420 = v419;
if (!v420) {
v420 = rt_eq(v413, "+="); }
let v421 = v420;
if (!v421) {
v421 = rt_eq(v413, "-="); }
let v422 = v421;
if (!v422) {
v422 = rt_eq(v413, "*="); }
let v423 = v422;
if (!v423) {
v423 = rt_eq(v413, "&&"); }
let v424 = v423;
if (!v424) {
v424 = rt_eq(v413, "||"); }
if (v424) {
let v426 = rt_add(v264, 1n);
v264 = v426;
}
}
}
}
}
let v427 = rt_cut(p_source, v270, v264);
let v428 = v427;
let v429 = rt_eq(v428, "::");
if (v429) {
v429 = (v256>v261); }
if (v429) {
let v431 = rt_sub(v256, 1n);
let v432 = rt_digits(v431);
let v433 = rt_lookup(p_t, v432);
let v434 = g_key("uses", v433);
rt_put(p_t, v434, "yes");
}
let v435 = rt_lookup(p_t, "debugFile");
if (rt_eq(v435, p_file)) {
let v437 = rt_digits(v256);
let v438 = g_key("line", v437);
let v439 = rt_digits(v262);
rt_put(p_t, v438, v439);
}
let v440 = rt_digits(v256);
rt_put(p_t, v440, v428);
let v441 = rt_digits(v256);
let v442 = rt_concat("@", v441);
rt_put(p_t, v442, v287);
let v443 = rt_add(v256, 1n);
v256 = v443;
}
}
}
}
let v444 = rt_digits(v256);
let v445 = rt_concat("@", v444);
let v446 = rt_sub(v264, v263);
let v447 = rt_add(v446, 1n);
let v448 = g_location(p_file, v262, v447);
rt_put(p_t, v445, v448);
let v449 = rt_digits(v261);
rt_put(p_t, "pos", v449);
let v450 = rt_add(v256, 1n);
let v451 = rt_digits(v450);
rt_put(p_t, "nextToken", v451);
}
function g_peek(p_t) {
let v454 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v454, "")) {
return "=";
}
let v456 = rt_lookup(p_t, "pos");
let v457 = rt_lookup(p_t, v456);
return v457;
}
function g_errorAt(p_t, p_token, p_message) {
let v460 = rt_concat("@", p_token);
let v461 = rt_lookup(p_t, v460);
let v462 = v461;
let v463 = rt_lookup(p_t, p_token);
let v464 = v463;
if (rt_eq(v464, "")) {
v464 = "end of file";
}
let v466 = g_cat(v462, ": ", p_message);
let v467 = g_cat(v466, ", found ", v464);
rt_fail(v467);
}
function g_error(p_t, p_message) {
let v470 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v470, "")) {
let v472 = rt_lookup(p_t, "pendingEquals");
let v473 = g_cat(v472, ": ", p_message);
rt_fail(v473);
}
let v474 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v474, p_message);
}
function g_take(p_t) {
let v477 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v477, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v479 = g_peek(p_t);
let v480 = v479;
if (rt_eq(v480, "")) {
g_error(p_t, "unexpected end of file");
}
let v482 = rt_lookup(p_t, "pos");
let v483 = rt_number(v482);
let v484 = rt_add(v483, 1n);
let v485 = rt_digits(v484);
rt_put(p_t, "pos", v485);
return v480;
}
function g_accept(p_t, p_word) {
let v488 = g_peek(p_t);
if (rt_eq(v488, p_word)) {
let v490 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v493 = g_accept(p_t, p_word);
if ((!v493)) {
let v495 = rt_concat("expected ", p_word);
g_error(p_t, v495);
}
}
function g_identifier(p_t) {
let v498 = g_peek(p_t);
let v499 = v498;
let v500 = rt_byteAt(v499, 0n);
let v501 = g_letter(v500);
let v502 = (!v501);
if (!v502) {
v502 = rt_eq(v499, "true"); }
let v503 = v502;
if (!v503) {
v503 = rt_eq(v499, "false"); }
let v504 = v503;
if (!v504) {
v504 = rt_eq(v499, "if"); }
let v505 = v504;
if (!v505) {
v505 = rt_eq(v499, "while"); }
let v506 = v505;
if (!v506) {
v506 = rt_eq(v499, "else"); }
let v507 = v506;
if (!v507) {
v507 = rt_eq(v499, "let"); }
let v508 = v507;
if (!v508) {
v508 = rt_eq(v499, "var"); }
let v509 = v508;
if (!v509) {
v509 = rt_eq(v499, "return"); }
let v510 = v509;
if (!v510) {
v510 = rt_eq(v499, "struct"); }
let v511 = v510;
if (!v511) {
v511 = rt_eq(v499, "fn"); }
let v512 = v511;
if (!v512) {
v512 = rt_eq(v499, "match"); }
if (v512) {
g_error(p_t, "expected identifier");
}
let v514 = g_take(p_t);
return v514;
}
function g_scalarInt(p_k) {
let v517 = rt_eq(p_k, "Int");
if (!v517) {
v517 = rt_eq(p_k, "UInt"); }
let v518 = v517;
if (!v518) {
v518 = rt_eq(p_k, "Byte"); }
return v518;
}
function g_floating(p_k) {
let v521 = rt_eq(p_k, "F32");
if (!v521) {
v521 = rt_eq(p_k, "F64"); }
return v521;
}
function g_closeType(p_t) {
let v524 = g_peek(p_t);
if (rt_eq(v524, ">=")) {
let v526 = rt_lookup(p_t, "pos");
let v527 = rt_concat("@", v526);
let v528 = rt_lookup(p_t, v527);
let v529 = v528;
let v530 = g_take(p_t);
rt_put(p_t, "pendingEquals", v529);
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
let v536 = rt_concat("Vec_", p_item);
let v537 = v536;
let v538 = g_key("element", v537);
rt_put(p_t, v538, p_item);
return v537;
}
function g_optionKind(p_t, p_item) {
let v541 = rt_concat("Opt_", p_item);
let v542 = v541;
let v543 = g_key("optional", v542);
let v544 = rt_lookup(p_t, v543);
if (rt_eq(v544, "")) {
let v546 = g_key("optional", v542);
rt_put(p_t, v546, p_item);
let v547 = g_native(p_t);
let v548 = v547;
if (v548) {
v548 = !rt_eq(p_item, "Generic"); }
if (v548) {
let v550 = g_typename(p_item);
let v551 = g_cat("typedef struct { Bool ok; ", v550, " val; } ");
let v552 = v551;
let v553 = g_typename(v542);
let v554 = g_cat(v552, v553, ";");
g_declareType(p_t, v554);
let v555 = g_traceField(p_item, "val");
let v556 = g_cat("if (v->ok) { ", v555, "}");
g_tracer(p_t, v542, v556);
}
}
return v542;
}
function g_kindOf(p_t) {
let v559 = g_identifier(p_t);
let v560 = v559;
let v561 = rt_lookup(p_t, "typeVar");
if (rt_eq(v560, v561)) {
let v563 = rt_lookup(p_t, "concrete");
return v563;
}
let v564 = rt_eq(v560, "String");
if (!v564) {
v564 = rt_eq(v560, "Text"); }
if (v564) {
return "Str";
}
if (rt_eq(v560, "Float")) {
return "F64";
}
let v567 = g_floating(v560);
if (v567) {
return v560;
}
if (rt_eq(v560, "Task")) {
g_requireToken(p_t, "<");
let v570 = "Unit";
let v571 = g_accept(p_t, "Unit");
if ((!v571)) {
let v573 = g_kindOf(p_t);
v570 = v573;
}
g_closeType(p_t);
let v574 = g_taskKind(p_t, v570);
return v574;
}
if (rt_eq(v560, "Result")) {
g_requireToken(p_t, "<");
let v576 = g_kindOf(p_t);
let v577 = v576;
let v578 = rt_eq(v577, "Generic");
if (!v578) {
let v579 = g_key("payload", v577);
let v580 = rt_lookup(p_t, v579);
v578 = !rt_eq(v580, ""); }
if (v578) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v582 = g_kindOf(p_t);
g_same(p_t, "Str", v582);
g_closeType(p_t);
let v583 = rt_concat("Res_", v577);
let v584 = v583;
let v585 = g_key("payload", v584);
let v586 = rt_lookup(p_t, v585);
if (rt_eq(v586, "")) {
let v588 = g_key("payload", v584);
rt_put(p_t, v588, v577);
let v589 = g_native(p_t);
if (v589) {
let v591 = g_typename(v577);
let v592 = g_cat("typedef struct { Bool ok; ", v591, " val; Str err; } ");
let v593 = v592;
let v594 = g_typename(v584);
let v595 = rt_concat(v594, ";");
let v596 = rt_concat(v593, v595);
g_declareType(p_t, v596);
let v597 = g_traceField(v577, "val");
let v598 = v597;
let v599 = g_cat("if (v->ok) { ", v598, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v584, v599);
}
}
return v584;
}
let v600 = rt_eq(v560, "List");
if (!v600) {
v600 = rt_eq(v560, "Option"); }
if (v600) {
g_requireToken(p_t, "<");
let v602 = g_kindOf(p_t);
let v603 = v602;
g_closeType(p_t);
if (rt_eq(v560, "Option")) {
let v605 = g_optionKind(p_t, v603);
return v605;
}
let v606 = g_listKind(p_t, v603);
return v606;
}
let v607 = g_key("enum", v560);
let v608 = rt_lookup(p_t, v607);
let v609 = !rt_eq(v608, "");
if (!v609) {
v609 = rt_eq(v560, "IntFn"); }
if (v609) {
return v560;
}
let v611 = g_scalarInt(v560);
let v612 = (!v611);
if (v612) {
v612 = !rt_eq(v560, "Bool"); }
let v613 = v612;
if (v613) {
v613 = !rt_eq(v560, "Str"); }
let v614 = v613;
if (v614) {
v614 = !rt_eq(v560, "Table"); }
let v615 = v614;
if (v615) {
let v616 = g_key("struct", v560);
let v617 = rt_lookup(p_t, v616);
v615 = rt_eq(v617, ""); }
if (v615) {
let v619 = rt_concat("unknown type ", v560);
g_error(p_t, v619);
}
return v560;
}
function g_parsingTemplate(p_t) {
let v622 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v622, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v625 = g_parsingTemplate(p_t);
let v626 = v625;
if (v626) {
let v627 = rt_eq(p_expected, "Generic");
if (!v627) {
v627 = rt_eq(p_actual, "Generic"); }
v626 = v627; }
if (v626) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v630 = rt_concat("expected ", p_expected);
let v631 = g_cat(v630, ", got ", p_actual);
g_error(p_t, v631);
}
}
function g_native(p_t) {
let v634 = rt_lookup(p_t, "native");
return rt_eq(v634, "yes");
}
function g_taskKind(p_t, p_k) {
let v637 = rt_lookup(p_t, "web");
if (rt_eq(v637, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v639 = rt_concat("Task_", p_k);
let v640 = v639;
let v641 = g_key("joined", v640);
rt_put(p_t, v641, p_k);
return v640;
}
function g_isTask(p_k) {
let v644 = rt_bytes(p_k);
let v645 = (v644>=5n);
if (v645) {
let v646 = rt_cut(p_k, 0n, 5n);
v645 = rt_eq(v646, "Task_"); }
return v645;
}
function g_inFrame(p_t) {
let v649 = g_native(p_t);
let v650 = v649;
if (v650) {
let v651 = rt_lookup(p_t, "suspends");
v650 = rt_eq(v651, "yes"); }
return v650;
}
function g_typename(p_k) {
let v654 = g_isTask(p_k);
if (v654) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v657 = rt_bytes(p_k);
let v658 = (v657>=4n);
if (v658) {
let v659 = rt_cut(p_k, 0n, 4n);
v658 = rt_eq(v659, "Vec_"); }
if (v658) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v662 = g_scalarInt(p_k);
let v663 = v662;
if (!v663) {
let v664 = g_floating(p_k);
v663 = v664; }
let v665 = v663;
if (!v665) {
v665 = rt_eq(p_k, "Ints"); }
let v666 = v665;
if (!v666) {
v666 = rt_eq(p_k, "Bool"); }
let v667 = v666;
if (!v667) {
v667 = rt_eq(p_k, "Str"); }
let v668 = v667;
if (!v668) {
v668 = rt_eq(p_k, "Table"); }
if (v668) {
return p_k;
}
let v670 = rt_concat("R_", p_k);
return v670;
}
function g_localSlot(p_t, p_k, p_id) {
let v673 = g_inFrame(p_t);
if ((!v673)) {
return p_id;
}
let v675 = g_typename(p_k);
let v676 = rt_concat(p_id, "; ");
let v677 = g_cat(v675, " ", v676);
let v678 = v677;
let v679 = rt_lookup(p_t, "slots");
let v680 = rt_concat(v679, v678);
rt_put(p_t, "slots", v680);
let v681 = rt_lookup(p_t, "traces");
let v682 = g_traceField(p_k, p_id);
let v683 = rt_concat(v681, v682);
rt_put(p_t, "traces", v683);
let v684 = rt_concat("f->", p_id);
return v684;
}
function g_declaration(p_t, p_k, p_id) {
let v687 = g_inFrame(p_t);
if (v687) {
return p_id;
}
let v689 = g_native(p_t);
if (v689) {
let v691 = g_typename(p_k);
let v692 = g_cat(v691, " ", p_id);
return v692;
}
let v693 = rt_concat("let ", p_id);
return v693;
}
function g_emit(p_t, p_line) {
let v696 = g_parsingTemplate(p_t);
if ((!v696)) {
let v698 = rt_concat(p_line, "\n");
rt_pushText(p_t, v698);
}
}
function g_managed(p_k) {
let v701 = !rt_eq(p_k, "Unit");
if (v701) {
let v702 = g_scalarInt(p_k);
v701 = (!v702); }
let v703 = v701;
if (v703) {
let v704 = g_floating(p_k);
v703 = (!v704); }
let v705 = v703;
if (v705) {
v705 = !rt_eq(p_k, "Bool"); }
return v705;
}
function g_traceField(p_k, p_field) {
let v708 = g_managed(p_k);
if ((!v708)) {
return "";
}
let v710 = g_typename(p_k);
let v711 = g_cat("rt_trace_", v710, "(&v->");
let v712 = g_cat(v711, p_field, "); ");
return v712;
}
function g_tracer(p_t, p_k, p_fields) {
let v715 = g_typename(p_k);
let v716 = v715;
let v717 = g_cat("static void rt_trace_", v716, "(void *p) { ");
let v718 = v717;
let v719 = g_cat(v718, v716, " *v = p; (void)v; ");
let v720 = g_cat(v719, p_fields, "}");
g_declareType(p_t, v720);
}
function g_root(p_t, p_k, p_id) {
let v723 = g_native(p_t);
let v724 = v723;
if (v724) {
let v725 = g_inFrame(p_t);
v724 = (!v725); }
let v726 = v724;
if (v726) {
let v727 = g_managed(p_k);
v726 = v727; }
if (v726) {
let v729 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v730 = g_typename(p_k);
let v731 = g_cat(v729, v730, ");");
g_emit(p_t, v731);
}
}
function g_saveRoots(p_t) {
let v734 = g_native(p_t);
if ((!v734)) {
return "";
}
let v736 = g_inFrame(p_t);
if (v736) {
g_emit(p_t, "rt_collect();");
return "";
}
let v738 = g_fresh(p_t);
let v739 = v738;
let v740 = g_cat("size_t ", v739, " = rt_checkpoint();");
g_emit(p_t, v740);
return v739;
}
function g_restoreRoots(p_t, p_id) {
let v743 = g_native(p_t);
let v744 = v743;
if (v744) {
let v745 = g_inFrame(p_t);
v744 = (!v745); }
if (v744) {
let v747 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v747);
}
}
function g_declareType(p_t, p_definition) {
let v750 = rt_lookup(p_t, "types");
let v751 = g_cat(v750, p_definition, "\n");
rt_put(p_t, "types", v751);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v754 = g_key("fn", p_name);
let v755 = rt_lookup(p_t, v754);
if (!rt_eq(v755, "")) {
let v757 = rt_concat("duplicate function ", p_name);
g_error(p_t, v757);
}
let v758 = g_key("fn", p_name);
rt_put(p_t, v758, p_result);
let v759 = g_key("params", p_name);
rt_put(p_t, v759, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v762 = g_key("builtin", p_name);
rt_put(p_t, v762, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v765 = g_key("uses", p_name);
let v766 = rt_lookup(p_t, v765);
let v767 = rt_eq(v766, "");
if (!v767) {
let v768 = g_key("module", p_name);
let v769 = rt_lookup(p_t, v768);
v767 = !rt_eq(v769, ""); }
let v770 = v767;
if (!v770) {
let v771 = g_key("struct", p_name);
let v772 = rt_lookup(p_t, v771);
v770 = !rt_eq(v772, ""); }
if (v770) {
return p_n;
}
let v774 = p_host;
if (v774) {
let v775 = rt_lookup(p_t, "web");
v774 = rt_eq(v775, "yes"); }
if (v774) {
let v777 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v777);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v779 = g_cat("selfhost/std/", p_name, ".gran");
let v780 = v779;
let v781 = rt_resource(v780);
g_lex(p_t, v780, v781);
let v782 = g_key("module", p_name);
rt_put(p_t, v782, "yes");
let v783 = rt_concat(p_name, "::");
let v784 = g_scan(p_t, v780, v783, p_n, false);
return v784;
}
function g_standardLibrary(p_t, p_start) {
let v787 = g_standard(p_t, "redis", p_start, true);
let v788 = v787;
let v789 = g_standard(p_t, "channel", v788, true);
v788 = v789;
let v790 = g_standard(p_t, "parallel", v788, true);
v788 = v790;
let v791 = g_standard(p_t, "desktop", v788, true);
v788 = v791;
let v792 = g_standard(p_t, "async_io", v788, true);
v788 = v792;
let v793 = g_standard(p_t, "ws", v788, true);
v788 = v793;
let v794 = g_standard(p_t, "http_stream", v788, true);
v788 = v794;
let v795 = g_standard(p_t, "server", v788, true);
v788 = v795;
let v796 = g_standard(p_t, "network", v788, true);
v788 = v796;
let v797 = g_standard(p_t, "sqlite", v788, true);
v788 = v797;
let v798 = g_standard(p_t, "streams", v788, true);
v788 = v798;
let v799 = g_standard(p_t, "json", v788, false);
v788 = v799;
let v800 = g_standard(p_t, "csv", v788, false);
v788 = v800;
let v801 = g_standard(p_t, "http", v788, true);
v788 = v801;
let v802 = g_standard(p_t, "files", v788, true);
v788 = v802;
let v803 = g_standard(p_t, "console", v788, true);
v788 = v803;
let v804 = g_standard(p_t, "lists", v788, false);
v788 = v804;
let v805 = g_standard(p_t, "numbers", v788, false);
v788 = v805;
let v806 = g_standard(p_t, "algorithms", v788, false);
v788 = v806;
let v807 = g_standard(p_t, "structures", v788, false);
v788 = v807;
let v808 = g_standard(p_t, "graphs", v788, false);
v788 = v808;
let v809 = g_standard(p_t, "strings", v788, false);
return v809;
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
let v812 = rt_lookup(p_t, "web");
if (rt_eq(v812, "yes")) {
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
g_builtin(p_t, "argument", "Str", "Int:");
g_builtin(p_t, "resource", "Str", "Str:");
g_builtin(p_t, "linkNative", "Unit", "Str:Str:");
g_builtin(p_t, "executeJS", "Unit", "Str:");
}
}
function g_typeNameAvailable(p_t, p_name) {
let v817 = g_key("struct", p_name);
let v818 = rt_lookup(p_t, v817);
let v819 = !rt_eq(v818, "");
if (!v819) {
let v820 = g_key("enum", p_name);
let v821 = rt_lookup(p_t, v820);
v819 = !rt_eq(v821, ""); }
let v822 = v819;
if (!v822) {
let v823 = g_key("module", p_name);
let v824 = rt_lookup(p_t, v823);
v822 = !rt_eq(v824, ""); }
if (v822) {
g_error(p_t, "duplicate type name");
}
let v826 = rt_eq(p_name, "Option");
if (!v826) {
v826 = rt_eq(p_name, "IntFn"); }
let v827 = v826;
if (!v827) {
v827 = rt_eq(p_name, "Some"); }
let v828 = v827;
if (!v828) {
v828 = rt_eq(p_name, "None"); }
let v829 = v828;
if (!v829) {
let v830 = rt_bytes(p_name);
let v831 = (v830>=4n);
if (v831) {
let v832 = rt_cut(p_name, 0n, 4n);
let v833 = rt_eq(v832, "Vec_");
if (!v833) {
let v834 = rt_cut(p_name, 0n, 4n);
v833 = rt_eq(v834, "Opt_"); }
v831 = v833; }
v829 = v831; }
if (v829) {
g_error(p_t, "reserved type name");
}
let v836 = rt_eq(p_name, "Task");
if (!v836) {
let v837 = g_isTask(p_name);
v836 = v837; }
let v838 = v836;
if (!v838) {
v838 = rt_eq(p_name, "Generic"); }
let v839 = v838;
if (!v839) {
v839 = rt_eq(p_name, "Result"); }
let v840 = v839;
if (!v840) {
v840 = rt_eq(p_name, "Ok"); }
let v841 = v840;
if (!v841) {
v841 = rt_eq(p_name, "Err"); }
let v842 = v841;
if (!v842) {
let v843 = rt_bytes(p_name);
let v844 = (v843>=4n);
if (v844) {
let v845 = rt_cut(p_name, 0n, 4n);
v844 = rt_eq(v845, "Res_"); }
v842 = v844; }
let v846 = v842;
if (!v846) {
let v847 = g_floating(p_name);
v846 = v847; }
let v848 = v846;
if (!v848) {
v848 = rt_eq(p_name, "Float"); }
let v849 = v848;
if (!v849) {
let v850 = g_scalarInt(p_name);
v849 = v850; }
let v851 = v849;
if (!v851) {
v851 = rt_eq(p_name, "Ints"); }
let v852 = v851;
if (!v852) {
v852 = rt_eq(p_name, "List"); }
let v853 = v852;
if (!v853) {
v853 = rt_eq(p_name, "Str"); }
let v854 = v853;
if (!v854) {
v854 = rt_eq(p_name, "Bool"); }
let v855 = v854;
if (!v855) {
v855 = rt_eq(p_name, "Table"); }
let v856 = v855;
if (!v856) {
v856 = rt_eq(p_name, "Text"); }
let v857 = v856;
if (!v857) {
v857 = rt_eq(p_name, "String"); }
let v858 = v857;
if (!v858) {
v858 = rt_eq(p_name, "Unit"); }
if (v858) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v862 = g_identifier(p_t);
let v863 = v862;
g_typeNameAvailable(p_t, v863);
g_requireToken(p_t, "{");
let v864 = 0n;
let v865 = true;
while (true) {
let v866 = v865;
if (v866) {
let v867 = g_peek(p_t);
v866 = !rt_eq(v867, "}"); }
if (!(v866)) break;
let v869 = g_identifier(p_t);
let v870 = g_cat(v863, "::", v869);
let v871 = g_key("case", v870);
let v872 = v871;
let v873 = rt_hasKey(p_t, v872);
if (v873) {
g_error(p_t, "duplicate enum variant");
}
let v875 = rt_digits(v864);
rt_put(p_t, v872, v875);
let v876 = rt_add(v864, 1n);
v864 = v876;
let v877 = g_accept(p_t, ",");
v865 = v877;
}
g_requireToken(p_t, "}");
if ((v864==0n)) {
g_error(p_t, "empty enum");
}
let v879 = g_key("enum", v863);
let v880 = rt_digits(v864);
rt_put(p_t, v879, v880);
let v881 = g_native(p_t);
if (v881) {
let v883 = g_typename(v863);
let v884 = g_cat("typedef Int ", v883, ";");
g_declareType(p_t, v884);
g_tracer(p_t, v863, "");
}
}
function g_record(p_t) {
let v887 = g_identifier(p_t);
let v888 = v887;
g_typeNameAvailable(p_t, v888);
g_requireToken(p_t, "{");
let v889 = "";
let v890 = "";
let v891 = "";
let v892 = "";
let v893 = true;
while (true) {
let v894 = v893;
if (v894) {
let v895 = g_peek(p_t);
v894 = !rt_eq(v895, "}"); }
if (!(v894)) break;
let v897 = g_identifier(p_t);
let v898 = v897;
g_requireToken(p_t, ":");
let v899 = g_kindOf(p_t);
let v900 = v899;
let v901 = g_key("field", v888);
let v902 = g_key(v901, v898);
let v903 = v902;
let v904 = rt_lookup(p_t, v903);
if (!rt_eq(v904, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v903, v900);
let v906 = g_cat(v889, v900, ":");
v889 = v906;
let v907 = rt_concat("m_", v898);
let v908 = g_declaration(p_t, v900, v907);
let v909 = g_cat(v890, v908, "; ");
v890 = v909;
let v910 = g_native(p_t);
if (v910) {
let v912 = rt_concat("m_", v898);
let v913 = g_traceField(v900, v912);
let v914 = rt_concat(v891, v913);
v891 = v914;
}
if (!rt_eq(v892, "")) {
let v916 = rt_concat(v892, ",");
v892 = v916;
}
let v917 = g_cat(v892, "m_", v898);
v892 = v917;
let v918 = g_accept(p_t, ",");
v893 = v918;
}
g_requireToken(p_t, "}");
if (rt_eq(v889, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v888, v888, v889);
let v920 = g_key("struct", v888);
rt_put(p_t, v920, "yes");
let v921 = g_native(p_t);
if (v921) {
let v923 = g_cat("typedef struct { ", v890, "} R_");
let v924 = g_cat(v923, v888, ";");
g_declareType(p_t, v924);
g_tracer(p_t, v888, v891);
}
else {
let v926 = g_cat("function g_", v888, "(");
let v927 = g_cat("){return {", v892, "};}");
let v928 = g_cat(v926, v892, v927);
g_emit(p_t, v928);
}
}
function g_signature(p_t, p_name) {
let v931 = g_key("fn", p_name);
let v932 = rt_lookup(p_t, v931);
if (!rt_eq(v932, "")) {
let v934 = rt_concat("duplicate function ", p_name);
g_error(p_t, v934);
}
g_requireToken(p_t, "(");
let v935 = "";
let v936 = "";
let v937 = 0n;
let v938 = g_accept(p_t, ")");
if ((!v938)) {
let v940 = true;
while (true) {
if (!(v940)) break;
let v942 = g_identifier(p_t);
let v943 = v942;
let v944 = g_key("parameter", p_name);
let v945 = g_key(v944, v943);
let v946 = v945;
let v947 = rt_lookup(p_t, v946);
if (!rt_eq(v947, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v949 = g_kindOf(p_t);
let v950 = v949;
rt_put(p_t, v946, v950);
let v951 = g_key("param", p_name);
let v952 = rt_digits(v937);
let v953 = g_key(v951, v952);
rt_put(p_t, v953, v943);
let v954 = rt_add(v937, 1n);
v937 = v954;
let v955 = g_cat(v935, v950, ":");
v935 = v955;
if (!rt_eq(v936, "")) {
let v957 = rt_concat(v936, ", ");
v936 = v957;
}
let v958 = g_native(p_t);
if (v958) {
let v960 = g_typename(v950);
let v961 = g_cat(v936, v960, " ");
v936 = v961;
}
let v962 = g_cat(v936, "p_", v943);
v936 = v962;
let v963 = g_accept(p_t, ",");
v940 = v963;
}
g_requireToken(p_t, ")");
}
let v964 = "Unit";
let v965 = g_accept(p_t, "->");
if (v965) {
let v967 = g_kindOf(p_t);
v964 = v967;
}
g_registerFn(p_t, p_name, v964, v935);
let v968 = g_key("arity", p_name);
let v969 = rt_digits(v937);
rt_put(p_t, v968, v969);
let v970 = "function";
let v971 = g_native(p_t);
if (v971) {
let v973 = g_typename(v964);
v970 = v973;
let v974 = g_key("async", p_name);
let v975 = rt_lookup(p_t, v974);
if (!rt_eq(v975, "")) {
v970 = "Future";
}
if (rt_eq(v936, "")) {
v936 = "void";
}
}
let v978 = g_key("symbol", p_name);
let v979 = rt_lookup(p_t, v978);
let v980 = g_cat(v970, " ", v979);
let v981 = rt_concat(v936, ")");
let v982 = g_cat(v980, "(", v981);
return v982;
}
function g_sibling(p_file, p_name) {
let v985 = rt_bytes(p_file);
let v986 = v985;
while (true) {
let v987 = (v986>0n);
if (v987) {
let v988 = rt_sub(v986, 1n);
let v989 = rt_byteAt(p_file, v988);
v987 = (v989!=47n); }
let v990 = v987;
if (v990) {
let v991 = rt_sub(v986, 1n);
let v992 = rt_byteAt(p_file, v991);
v990 = (v992!=92n); }
if (!(v990)) break;
let v994 = rt_sub(v986, 1n);
v986 = v994;
}
let v995 = rt_cut(p_file, 0n, v986);
let v996 = g_cat(v995, p_name, ".gran");
return v996;
}
function g_interfaceDecl(p_t) {
let v999 = g_identifier(p_t);
let v1000 = v999;
let v1001 = g_key("interface", v1000);
let v1002 = v1001;
let v1003 = rt_lookup(p_t, v1002);
if (!rt_eq(v1003, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v1005 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v1006 = g_accept(p_t, "}");
if (!((!v1006))) break;
g_requireToken(p_t, "fn");
let v1008 = g_identifier(p_t);
let v1009 = v1008;
let v1010 = g_key(v1002, v1009);
let v1011 = v1010;
let v1012 = g_signature(p_t, v1011);
let v1013 = g_key("param", v1011);
let v1014 = g_key(v1013, "0");
let v1015 = rt_lookup(p_t, v1014);
let v1016 = !rt_eq(v1015, "self");
if (!v1016) {
let v1017 = g_key("parameter", v1011);
let v1018 = g_key(v1017, "self");
let v1019 = rt_lookup(p_t, v1018);
v1016 = !rt_eq(v1019, "Generic"); }
if (v1016) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v1021 = rt_digits(v1005);
let v1022 = g_key(v1002, v1021);
rt_put(p_t, v1022, v1009);
let v1023 = rt_add(v1005, 1n);
v1005 = v1023;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v1005==0n)) {
g_error(p_t, "empty interface");
}
let v1025 = rt_digits(v1005);
rt_put(p_t, v1002, v1025);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v1031 = g_key("param", p_name);
let v1032 = rt_digits(p_i);
let v1033 = g_key(v1031, v1032);
let v1034 = rt_lookup(p_t, v1033);
let v1035 = v1034;
let v1036 = g_key("parameter", p_name);
let v1037 = g_key(v1036, v1035);
let v1038 = rt_lookup(p_t, v1037);
return v1038;
}
function g_implementation(p_t, p_file, p_index) {
let v1041 = g_identifier(p_t);
let v1042 = v1041;
let v1043 = g_key("interface", v1042);
let v1044 = v1043;
let v1045 = rt_lookup(p_t, v1044);
if (rt_eq(v1045, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v1047 = g_identifier(p_t);
let v1048 = v1047;
let v1049 = g_key("struct", v1048);
let v1050 = rt_lookup(p_t, v1049);
if (rt_eq(v1050, "")) {
g_error(p_t, "impl requires a record");
}
let v1052 = g_key("impl", v1042);
let v1053 = g_key(v1052, v1048);
let v1054 = v1053;
let v1055 = rt_lookup(p_t, v1054);
if (!rt_eq(v1055, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v1057 = rt_concat(v1048, "::");
let v1058 = v1057;
g_requireToken(p_t, "{");
let v1059 = g_scan(p_t, p_file, v1058, p_index, true);
let v1060 = v1059;
g_requireToken(p_t, "}");
let v1061 = rt_lookup(p_t, v1044);
let v1062 = rt_number(v1061);
let v1063 = v1062;
let v1064 = rt_sub(v1060, p_index);
if ((v1064!=v1063)) {
g_error(p_t, "wrong method count");
}
let v1066 = rt_dictionary();
let v1067 = v1066;
let v1068 = p_index;
while (true) {
if (!((v1068<v1060))) break;
let v1070 = rt_digits(v1068);
let v1071 = g_key("function", v1070);
let v1072 = rt_lookup(p_t, v1071);
let v1073 = v1072;
rt_put(v1067, v1073, "yes");
let v1074 = rt_add(v1068, 1n);
v1068 = v1074;
}
let v1075 = 0n;
while (true) {
if (!((v1075<v1063))) break;
let v1077 = rt_digits(v1075);
let v1078 = g_key(v1044, v1077);
let v1079 = rt_lookup(p_t, v1078);
let v1080 = v1079;
let v1081 = g_key(v1044, v1080);
let v1082 = v1081;
let v1083 = rt_concat(v1058, v1080);
let v1084 = v1083;
let v1085 = rt_lookup(v1067, v1084);
if (rt_eq(v1085, "")) {
let v1087 = rt_concat("missing interface method ", v1084);
g_error(p_t, v1087);
}
let v1088 = g_key("generic", v1084);
let v1089 = rt_lookup(p_t, v1088);
if (!rt_eq(v1089, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v1091 = g_key("arity", v1082);
let v1092 = rt_lookup(p_t, v1091);
let v1093 = v1092;
let v1094 = g_key("arity", v1084);
let v1095 = rt_lookup(p_t, v1094);
if (!rt_eq(v1095, v1093)) {
let v1097 = rt_concat("wrong parameter count for ", v1084);
g_error(p_t, v1097);
}
let v1098 = 0n;
while (true) {
let v1099 = rt_number(v1093);
if (!((v1098<v1099))) break;
let v1101 = g_parameterKind(p_t, v1082, v1098);
let v1102 = g_concreteSelf(v1101, v1048);
let v1103 = g_parameterKind(p_t, v1084, v1098);
g_same(p_t, v1102, v1103);
let v1104 = rt_add(v1098, 1n);
v1098 = v1104;
}
let v1105 = g_key("fn", v1082);
let v1106 = rt_lookup(p_t, v1105);
let v1107 = g_concreteSelf(v1106, v1048);
let v1108 = g_key("fn", v1084);
let v1109 = rt_lookup(p_t, v1108);
g_same(p_t, v1107, v1109);
let v1110 = rt_add(v1075, 1n);
v1075 = v1110;
}
rt_put(p_t, v1054, "yes");
return v1060;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v1113 = p_index;
while (true) {
let v1114 = g_peek(p_t);
let v1115 = !rt_eq(v1114, "");
if (v1115) {
let v1116 = p_inlineBody;
if (v1116) {
let v1117 = g_peek(p_t);
v1116 = rt_eq(v1117, "}"); }
v1115 = (!v1116); }
if (!(v1115)) break;
let v1119 = rt_eq(p_space, "");
if (v1119) {
let v1120 = g_accept(p_t, "interface");
v1119 = v1120; }
if (v1119) {
g_interfaceDecl(p_t);
}
else {
let v1122 = rt_eq(p_space, "");
if (v1122) {
let v1123 = g_accept(p_t, "impl");
v1122 = v1123; }
if (v1122) {
let v1125 = g_implementation(p_t, p_file, v1113);
v1113 = v1125;
}
else {
let v1126 = g_accept(p_t, "mod");
if (v1126) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v1129 = g_identifier(p_t);
let v1130 = v1129;
let v1131 = g_key("module", v1130);
let v1132 = rt_lookup(p_t, v1131);
if (!rt_eq(v1132, "")) {
g_error(p_t, "duplicate module");
}
let v1134 = g_key("module", v1130);
rt_put(p_t, v1134, "yes");
let v1135 = rt_concat(v1130, "::");
let v1136 = v1135;
let v1137 = g_accept(p_t, ";");
if (v1137) {
let v1139 = rt_lookup(p_t, "pos");
let v1140 = v1139;
let v1141 = g_sibling(p_file, v1130);
let v1142 = v1141;
if (rt_eq(p_file, v1142)) {
g_error(p_t, "cannot import current file");
}
let v1144 = rt_readText(v1142);
g_lex(p_t, v1142, v1144);
let v1145 = g_scan(p_t, v1142, v1136, v1113, false);
v1113 = v1145;
rt_put(p_t, "pos", v1140);
}
else {
g_requireToken(p_t, "{");
let v1147 = g_scan(p_t, p_file, v1136, v1113, true);
v1113 = v1147;
g_requireToken(p_t, "}");
}
}
else {
let v1148 = rt_eq(p_space, "");
if (v1148) {
let v1149 = g_accept(p_t, "enum");
v1148 = v1149; }
if (v1148) {
g_enumeration(p_t);
}
else {
let v1151 = g_accept(p_t, "struct");
if (v1151) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v1155 = g_accept(p_t, "async");
let v1156 = v1155;
g_requireToken(p_t, "fn");
let v1157 = g_identifier(p_t);
let v1158 = rt_concat(p_space, v1157);
let v1159 = v1158;
if (v1156) {
let v1161 = rt_lookup(p_t, "web");
if (rt_eq(v1161, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v1163 = g_key("async", v1159);
rt_put(p_t, v1163, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v1164 = rt_eq(v1159, "Some");
if (!v1164) {
v1164 = rt_eq(v1159, "None"); }
let v1165 = v1164;
if (!v1165) {
v1165 = rt_eq(v1159, "print"); }
let v1166 = v1165;
if (!v1166) {
v1166 = rt_eq(v1159, "Ok"); }
let v1167 = v1166;
if (!v1167) {
v1167 = rt_eq(v1159, "Err"); }
if (v1167) {
g_error(p_t, "reserved function name");
}
let v1169 = rt_digits(v1113);
let v1170 = rt_concat("module_fn_", v1169);
let v1171 = v1170;
if (rt_eq(p_space, "")) {
let v1173 = rt_concat("g_", v1159);
v1171 = v1173;
}
let v1174 = g_key("symbol", v1159);
rt_put(p_t, v1174, v1171);
let v1175 = g_key("space", v1159);
rt_put(p_t, v1175, p_space);
let v1176 = g_accept(p_t, "<");
let v1177 = v1176;
if (v1177) {
let v1179 = g_identifier(p_t);
let v1180 = v1179;
rt_put(p_t, "typeVar", v1180);
rt_put(p_t, "concrete", "Generic");
let v1181 = g_key("generic", v1159);
rt_put(p_t, v1181, v1180);
let v1182 = g_accept(p_t, ":");
if (v1182) {
let v1184 = g_identifier(p_t);
let v1185 = v1184;
let v1186 = g_key("interface", v1185);
let v1187 = rt_lookup(p_t, v1186);
if (rt_eq(v1187, "")) {
g_error(p_t, "unknown interface bound");
}
let v1189 = g_key("constraint", v1159);
rt_put(p_t, v1189, v1185);
}
g_requireToken(p_t, ">");
let v1190 = g_key("template", v1159);
let v1191 = rt_lookup(p_t, "pos");
rt_put(p_t, v1190, v1191);
}
let v1192 = g_signature(p_t, v1159);
let v1193 = v1192;
rt_put(p_t, "typeVar", "");
if (v1177) {
let v1195 = g_key("param", v1159);
let v1196 = g_key(v1195, "0");
let v1197 = rt_lookup(p_t, v1196);
let v1198 = v1197;
let v1199 = g_key("parameter", v1159);
let v1200 = g_key(v1199, v1198);
let v1201 = rt_lookup(p_t, v1200);
if (!rt_eq(v1201, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v1203 = rt_digits(v1113);
let v1204 = g_key("function", v1203);
rt_put(p_t, v1204, v1159);
let v1205 = g_key("header", v1159);
rt_put(p_t, v1205, v1193);
let v1206 = g_key("body", v1159);
let v1207 = rt_lookup(p_t, "pos");
rt_put(p_t, v1206, v1207);
let v1208 = g_native(p_t);
let v1209 = v1208;
if (v1209) {
v1209 = (!v1177); }
if (v1209) {
let v1211 = rt_lookup(p_t, "prototypes");
let v1212 = g_cat(v1211, v1193, ";\n");
rt_put(p_t, "prototypes", v1212);
}
let v1213 = rt_add(v1113, 1n);
v1113 = v1213;
g_requireToken(p_t, "{");
let v1214 = 1n;
while (true) {
if (!((v1214>0n))) break;
let v1216 = g_take(p_t);
let v1217 = v1216;
if (rt_eq(v1217, "{")) {
let v1219 = rt_add(v1214, 1n);
v1214 = v1219;
}
if (rt_eq(v1217, "}")) {
let v1221 = rt_sub(v1214, 1n);
v1214 = v1221;
}
}
}
}
}
}
}
}
return v1113;
}
function g_fresh(p_t) {
let v1224 = rt_lookup(p_t, "counter");
let v1225 = rt_number(v1224);
let v1226 = rt_add(v1225, 1n);
let v1227 = rt_digits(v1226);
let v1228 = v1227;
rt_put(p_t, "counter", v1228);
let v1229 = rt_concat("v", v1228);
return v1229;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1232 = rt_lookup(p_t, "scope");
let v1233 = g_key(v1232, p_name);
let v1234 = v1233;
let v1235 = rt_lookup(p_t, v1234);
if (!rt_eq(v1235, "")) {
let v1237 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1237);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1234, p_code);
let v1239 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v1239, "")) {
let v1241 = rt_lookup(p_t, "scope");
let v1242 = g_key("visible", v1241);
let v1243 = v1242;
let v1244 = rt_lookup(p_t, v1243);
let v1245 = g_cat("[\"", p_name, "\"]:");
let v1246 = rt_concat(p_code, ",");
let v1247 = g_cat(v1244, v1245, v1246);
rt_put(p_t, v1243, v1247);
}
let v1248 = g_key("kind", p_code);
rt_put(p_t, v1248, p_k);
if (p_mutable) {
let v1250 = g_key("mut", p_code);
rt_put(p_t, v1250, "yes");
}
}
function g_findBinding(p_t, p_name) {
let v1253 = rt_lookup(p_t, "scope");
let v1254 = v1253;
while (true) {
if (!(!rt_eq(v1254, ""))) break;
let v1256 = g_key(v1254, p_name);
let v1257 = rt_lookup(p_t, v1256);
let v1258 = v1257;
if (!rt_eq(v1258, "")) {
return v1258;
}
let v1260 = g_key("parent", v1254);
let v1261 = rt_lookup(p_t, v1260);
v1254 = v1261;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v1264 = g_findBinding(p_t, p_name);
let v1265 = v1264;
if (rt_eq(v1265, "")) {
let v1267 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v1267);
}
let v1268 = g_key("kind", v1265);
let v1269 = rt_lookup(p_t, v1268);
let v1270 = v1269;
let v1271 = rt_lookup(p_t, "lambda");
let v1272 = !rt_eq(v1271, "");
if (v1272) {
v1272 = !rt_eq(v1265, "arg"); }
if (v1272) {
g_same(p_t, "Int", v1270);
let v1274 = rt_lookup(p_t, "captureCount");
let v1275 = v1274;
let v1276 = rt_lookup(p_t, "captures");
let v1277 = g_cat(v1276, ",", v1265);
rt_put(p_t, "captures", v1277);
let v1278 = rt_number(v1275);
let v1279 = rt_add(v1278, 1n);
let v1280 = rt_digits(v1279);
rt_put(p_t, "captureCount", v1280);
let v1281 = g_cat("env[", v1275, "]");
let v1282 = g_Expr(v1270, v1281);
return v1282;
}
let v1283 = g_Expr(v1270, v1265);
return v1283;
}
function g_storeTemp(p_t, p_k, p_code) {
let v1286 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1286, "")) {
let v1288 = g_Expr(p_k, p_code);
return v1288;
}
if (rt_eq(p_k, "Unit")) {
let v1290 = rt_concat(p_code, ";");
g_emit(p_t, v1290);
let v1291 = g_Expr("Unit", "");
return v1291;
}
let v1292 = g_fresh(p_t);
let v1293 = g_localSlot(p_t, p_k, v1292);
let v1294 = v1293;
let v1295 = g_declaration(p_t, p_k, v1294);
let v1296 = rt_concat(p_code, ";");
let v1297 = g_cat(v1295, " = ", v1296);
g_emit(p_t, v1297);
g_root(p_t, p_k, v1294);
let v1298 = g_Expr(p_k, v1294);
return v1298;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v1301 = g_native(p_t);
if (v1301) {
let v1303 = g_typename(p_k);
let v1304 = g_cat("(", v1303, "){");
let v1305 = v1304;
if (p_ok) {
let v1307 = rt_concat(v1305, ".ok=true,.val=");
let v1308 = g_cat(v1307, p_value, "}");
return v1308;
}
let v1309 = rt_concat(v1305, ".ok=false,.err=");
let v1310 = g_cat(v1309, p_value, "}");
return v1310;
}
if (p_ok) {
let v1312 = g_cat("({ok:true,val:", p_value, "})");
return v1312;
}
let v1313 = g_cat("({ok:false,err:", p_value, "})");
return v1313;
}
function g_specialize(p_t, p_name, p_k) {
let v1316 = g_key("generic", p_name);
let v1317 = rt_lookup(p_t, v1316);
let v1318 = v1317;
if (rt_eq(v1318, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v1321 = g_key("constraint", p_name);
let v1322 = rt_lookup(p_t, v1321);
let v1323 = v1322;
let v1324 = !rt_eq(v1323, "");
if (v1324) {
let v1325 = g_key("impl", v1323);
let v1326 = g_key(v1325, p_k);
let v1327 = rt_lookup(p_t, v1326);
v1324 = rt_eq(v1327, ""); }
if (v1324) {
let v1329 = g_cat(p_k, " does not implement ", v1323);
g_error(p_t, v1329);
}
let v1330 = g_key(p_name, p_k);
let v1331 = v1330;
let v1332 = g_key("fn", v1331);
let v1333 = rt_lookup(p_t, v1332);
if (!rt_eq(v1333, "")) {
return v1331;
}
let v1335 = rt_lookup(p_t, "count");
let v1336 = v1335;
let v1337 = rt_lookup(p_t, "pos");
let v1338 = v1337;
let v1339 = rt_lookup(p_t, "typeVar");
let v1340 = v1339;
let v1341 = rt_lookup(p_t, "concrete");
let v1342 = v1341;
rt_put(p_t, "typeVar", v1318);
rt_put(p_t, "concrete", p_k);
let v1343 = g_key("template", p_name);
let v1344 = rt_lookup(p_t, v1343);
rt_put(p_t, "pos", v1344);
let v1345 = g_key("symbol", v1331);
let v1346 = rt_concat("instance_", v1336);
rt_put(p_t, v1345, v1346);
let v1347 = g_key("async", v1331);
let v1348 = g_key("async", p_name);
let v1349 = rt_lookup(p_t, v1348);
rt_put(p_t, v1347, v1349);
let v1350 = g_signature(p_t, v1331);
let v1351 = v1350;
let v1352 = g_key("function", v1336);
rt_put(p_t, v1352, v1331);
let v1353 = g_key("header", v1331);
rt_put(p_t, v1353, v1351);
let v1354 = g_key("body", v1331);
let v1355 = rt_lookup(p_t, "pos");
rt_put(p_t, v1354, v1355);
let v1356 = g_key("space", v1331);
let v1357 = g_key("space", p_name);
let v1358 = rt_lookup(p_t, v1357);
rt_put(p_t, v1356, v1358);
let v1359 = g_key("substitution", v1331);
rt_put(p_t, v1359, v1318);
let v1360 = g_key("actual", v1331);
rt_put(p_t, v1360, p_k);
let v1361 = rt_number(v1336);
let v1362 = rt_add(v1361, 1n);
let v1363 = rt_digits(v1362);
rt_put(p_t, "count", v1363);
let v1364 = g_native(p_t);
if (v1364) {
let v1366 = rt_lookup(p_t, "prototypes");
let v1367 = g_cat(v1366, v1351, ";\n");
rt_put(p_t, "prototypes", v1367);
}
rt_put(p_t, "typeVar", v1340);
rt_put(p_t, "concrete", v1342);
rt_put(p_t, "pos", v1338);
return v1331;
}
function g_showTypes(p_types) {
let v1370 = rt_dictionary();
let v1371 = v1370;
let v1372 = 0n;
let v1373 = 0n;
while (true) {
let v1374 = rt_bytes(p_types);
if (!((v1373<v1374))) break;
let v1376 = rt_byteAt(p_types, v1373);
if ((v1376==58n)) {
if ((v1372!=0n)) {
rt_pushText(v1371, ", ");
}
let v1379 = rt_cut(p_types, v1372, v1373);
rt_pushText(v1371, v1379);
let v1380 = rt_add(v1373, 1n);
v1372 = v1380;
}
let v1381 = rt_add(v1373, 1n);
v1373 = v1381;
}
let v1382 = rt_finish(v1371);
let v1383 = g_cat("(", v1382, ")");
return v1383;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1386 = "";
let v1387 = "";
let v1388 = p_receiver.m_kind;
if (!rt_eq(v1388, "")) {
let v1390 = rt_concat(v1388, ":");
v1386 = v1390;
v1387 = p_receiver.m_code;
}
let v1391 = "";
let v1392 = g_accept(p_t, ")");
if ((!v1392)) {
let v1394 = true;
while (true) {
if (!(v1394)) break;
let v1396 = g_expression(p_t, 1n);
let v1397 = v1396;
if (!rt_eq(v1388, "")) {
v1391 = v1397.m_code;
}
if (rt_eq(v1397.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1388, "")) {
v1388 = v1397.m_kind;
}
if (!rt_eq(v1387, "")) {
let v1402 = rt_concat(v1387, ", ");
v1387 = v1402;
}
let v1403 = rt_concat(v1387, v1397.m_code);
v1387 = v1403;
let v1404 = g_cat(v1386, v1397.m_kind, ":");
v1386 = v1404;
let v1405 = g_accept(p_t, ",");
v1394 = v1405;
}
g_requireToken(p_t, ")");
}
let v1406 = g_parsingTemplate(p_t);
if (v1406) {
let v1408 = g_Expr("Generic", "");
return v1408;
}
let v1409 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1409, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v1411 = g_findBinding(p_t, p_original);
let v1412 = v1411;
let v1413 = !rt_eq(v1412, "");
if (v1413) {
let v1414 = g_key("kind", v1412);
let v1415 = rt_lookup(p_t, v1414);
v1413 = rt_eq(v1415, "IntFn"); }
if (v1413) {
g_same(p_t, "Int:", v1386);
let v1417 = g_cat("rt_apply(", v1412, ", ");
let v1418 = g_cat(v1417, v1387, ")");
let v1419 = g_storeTemp(p_t, "Int", v1418);
return v1419;
}
if (rt_eq(p_original, "Some")) {
let v1421 = rt_eq(v1388, "");
if (!v1421) {
let v1422 = rt_concat(v1388, ":");
v1421 = !rt_eq(v1386, v1422); }
if (v1421) {
g_error(p_t, "Some expects one value");
}
let v1424 = g_optionKind(p_t, v1388);
let v1425 = v1424;
let v1426 = g_variant(p_t, v1425, true, v1387);
let v1427 = g_storeTemp(p_t, v1425, v1426);
return v1427;
}
let v1428 = g_key("element", v1388);
let v1429 = rt_lookup(p_t, v1428);
let v1430 = v1429;
let v1431 = !rt_eq(v1430, "");
if (v1431) {
let v1432 = rt_eq(p_original, "len");
if (!v1432) {
v1432 = rt_eq(p_original, "append"); }
let v1433 = v1432;
if (!v1433) {
v1433 = rt_eq(p_original, "index"); }
v1431 = v1433; }
if (v1431) {
if (rt_eq(p_original, "len")) {
let v1436 = rt_concat(v1388, ":");
g_same(p_t, v1436, v1386);
let v1437 = g_native(p_t);
if (v1437) {
let v1439 = rt_concat(v1387, ".size");
let v1440 = g_Expr("Int", v1439);
return v1440;
}
let v1441 = g_cat("rt_len(", v1387, ")");
let v1442 = g_storeTemp(p_t, "Int", v1441);
return v1442;
}
if (rt_eq(p_original, "index")) {
let v1444 = rt_concat(v1388, ":Int:");
g_same(p_t, v1444, v1386);
let v1445 = g_vectorIndex(p_t, v1430, v1387);
return v1445;
}
let v1446 = rt_concat(v1430, ":");
let v1447 = g_cat(v1388, ":", v1446);
g_same(p_t, v1447, v1386);
let v1448 = g_native(p_t);
if ((!v1448)) {
let v1450 = g_cat("rt_append(", v1387, ")");
let v1451 = g_storeTemp(p_t, v1388, v1450);
return v1451;
}
let v1452 = rt_bytes(v1387);
let v1453 = rt_bytes(v1391);
let v1454 = rt_sub(v1452, v1453);
let v1455 = rt_sub(v1454, 2n);
let v1456 = rt_cut(v1387, 0n, v1455);
let v1457 = v1456;
let v1458 = g_typename(v1430);
let v1459 = g_cat("(", v1458, "[]){");
let v1460 = v1459;
let v1461 = g_cat("rt_extend(", v1457, ", ");
let v1462 = rt_concat(v1391, "})");
let v1463 = g_cat(v1461, v1460, v1462);
let v1464 = g_storeTemp(p_t, v1388, v1463);
return v1464;
}
let v1465 = g_specialize(p_t, p_original, v1388);
let v1466 = v1465;
let v1467 = rt_eq(v1466, "Ok");
if (!v1467) {
v1467 = rt_eq(v1466, "Err"); }
if (v1467) {
let v1469 = rt_lookup(p_t, "return");
let v1470 = v1469;
let v1471 = g_key("payload", v1470);
let v1472 = rt_lookup(p_t, v1471);
let v1473 = v1472;
if (rt_eq(v1473, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1466, "Ok")) {
let v1476 = rt_concat(v1473, ":");
g_same(p_t, v1476, v1386);
}
else {
g_same(p_t, "Str:", v1386);
}
let v1478 = g_variant(p_t, v1470, rt_eq(v1466, "Ok"), v1387);
let v1479 = g_storeTemp(p_t, v1470, v1478);
return v1479;
}
if (rt_eq(v1466, "print")) {
let v1481 = !rt_eq(v1386, "F32:");
if (v1481) {
v1481 = !rt_eq(v1386, "F64:"); }
let v1482 = v1481;
if (v1482) {
v1482 = !rt_eq(v1386, "Int:"); }
let v1483 = v1482;
if (v1483) {
v1483 = !rt_eq(v1386, "UInt:"); }
let v1484 = v1483;
if (v1484) {
v1484 = !rt_eq(v1386, "Byte:"); }
let v1485 = v1484;
if (v1485) {
v1485 = !rt_eq(v1386, "Str:"); }
let v1486 = v1485;
if (v1486) {
v1486 = !rt_eq(v1386, "Bool:"); }
if (v1486) {
g_error(p_t, "print expects one scalar");
}
let v1488 = "rt_printStr";
if (rt_eq(v1386, "Int:")) {
v1488 = "rt_printInt";
}
let v1490 = rt_eq(v1386, "UInt:");
if (!v1490) {
v1490 = rt_eq(v1386, "Byte:"); }
if (v1490) {
v1488 = "rt_printUInt";
}
if (rt_eq(v1386, "Bool:")) {
v1488 = "rt_printBool";
}
if (rt_eq(v1386, "F32:")) {
v1488 = "rt_printF32";
}
if (rt_eq(v1386, "F64:")) {
v1488 = "rt_printF64";
}
let v1495 = rt_concat(v1387, ")");
let v1496 = g_cat(v1488, "(", v1495);
let v1497 = g_storeTemp(p_t, "Unit", v1496);
return v1497;
}
let v1498 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1498, "")) {
let v1500 = rt_eq(v1466, "tasks::sleep");
if (!v1500) {
v1500 = rt_eq(v1466, "tasks::yield_now"); }
if (v1500) {
let v1502 = "rt_taskYield";
if (rt_eq(v1466, "tasks::sleep")) {
g_same(p_t, "Int:", v1386);
v1502 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1386);
}
let v1505 = g_taskKind(p_t, "Unit");
let v1506 = rt_concat(v1387, ")");
let v1507 = g_cat(v1502, "(", v1506);
let v1508 = g_storeTemp(p_t, v1505, v1507);
return v1508;
}
let v1509 = rt_eq(v1466, "tasks::cancel");
if (!v1509) {
v1509 = rt_eq(v1466, "tasks::cancelled"); }
if (v1509) {
g_same(p_t, "Task_Unit:", v1386);
if (rt_eq(v1466, "tasks::cancel")) {
let v1512 = g_cat("rt_taskCancel(", v1387, ")");
let v1513 = g_storeTemp(p_t, "Bool", v1512);
return v1513;
}
let v1514 = g_cat("rt_taskCancelled(", v1387, ")");
let v1515 = g_storeTemp(p_t, "Bool", v1514);
return v1515;
}
if (rt_eq(v1466, "tasks::ready")) {
let v1517 = g_isTask(v1388);
let v1518 = (!v1517);
if (!v1518) {
let v1519 = rt_concat(v1388, ":");
v1518 = !rt_eq(v1386, v1519); }
if (v1518) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1521 = g_cat("rt_taskReady(", v1387, ")");
let v1522 = g_storeTemp(p_t, "Bool", v1521);
return v1522;
}
}
let v1523 = g_key("fn", v1466);
let v1524 = rt_lookup(p_t, v1523);
let v1525 = v1524;
if (rt_eq(v1525, "")) {
let v1527 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1527);
}
let v1528 = g_key("async", v1466);
let v1529 = rt_lookup(p_t, v1528);
if (!rt_eq(v1529, "")) {
let v1531 = g_taskKind(p_t, v1525);
v1525 = v1531;
}
let v1532 = g_key("params", v1466);
let v1533 = rt_lookup(p_t, v1532);
let v1534 = v1533;
if (!rt_eq(v1534, v1386)) {
let v1536 = g_showTypes(v1534);
let v1537 = rt_concat("expected ", v1536);
let v1538 = g_showTypes(v1386);
let v1539 = g_cat(v1537, ", got ", v1538);
g_errorAt(p_t, p_token, v1539);
}
let v1540 = g_key("symbol", v1466);
let v1541 = rt_lookup(p_t, v1540);
let v1542 = v1541;
if (rt_eq(v1542, "")) {
let v1544 = rt_concat("g_", v1466);
v1542 = v1544;
}
let v1545 = g_key("builtin", v1466);
let v1546 = rt_lookup(p_t, v1545);
if (!rt_eq(v1546, "")) {
let v1548 = rt_bytes(v1466);
let v1549 = (v1548>=4n);
if (v1549) {
let v1550 = rt_cut(v1466, 0n, 4n);
v1549 = rt_eq(v1550, "host"); }
if (v1549) {
rt_put(p_t, "io", "yes");
let v1552 = rt_eq(v1466, "hostListen");
if (!v1552) {
v1552 = rt_eq(v1466, "hostPoll"); }
let v1553 = v1552;
if (!v1553) {
v1553 = rt_eq(v1466, "hostReply"); }
let v1554 = v1553;
if (!v1554) {
v1554 = rt_eq(v1466, "hostStop"); }
let v1555 = v1554;
if (!v1555) {
v1555 = rt_eq(v1466, "hostChannel"); }
if (v1555) {
rt_put(p_t, "serverHost", "yes");
}
let v1557 = rt_eq(v1466, "hostLaunch");
if (!v1557) {
v1557 = rt_eq(v1466, "hostJob"); }
let v1558 = v1557;
if (!v1558) {
v1558 = rt_eq(v1466, "hostSleep"); }
if (v1558) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v1466, "hostRedis")) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v1466, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v1562 = rt_eq(v1466, "hostDownload");
if (!v1562) {
v1562 = rt_eq(v1466, "hostReceive"); }
if (v1562) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1466, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1565 = rt_eq(v1466, "hostStream");
if (!v1565) {
v1565 = rt_eq(v1466, "hostChunk"); }
let v1566 = v1565;
if (!v1566) {
v1566 = rt_eq(v1466, "hostSend"); }
if (v1566) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1568 = rt_concat("rt_", v1466);
v1542 = v1568;
let v1569 = rt_bytes(v1466);
let v1570 = (v1569>4n);
if (v1570) {
let v1571 = rt_cut(v1466, 0n, 4n);
v1570 = rt_eq(v1571, "ui::"); }
if (v1570) {
let v1573 = rt_bytes(v1466);
let v1574 = rt_cut(v1466, 4n, v1573);
let v1575 = rt_concat("ui.", v1574);
v1542 = v1575;
}
}
let v1576 = g_native(p_t);
let v1577 = v1576;
if (v1577) {
let v1578 = g_key("struct", v1466);
let v1579 = rt_lookup(p_t, v1578);
v1577 = !rt_eq(v1579, ""); }
if (v1577) {
let v1581 = g_cat("(R_", v1466, "){");
let v1582 = g_cat(v1581, v1387, "}");
let v1583 = g_storeTemp(p_t, v1525, v1582);
return v1583;
}
let v1584 = rt_concat(v1387, ")");
let v1585 = g_cat(v1542, "(", v1584);
let v1586 = g_storeTemp(p_t, v1525, v1585);
return v1586;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v1589 = g_native(p_t);
if ((!v1589)) {
let v1591 = g_cat("rt_index(", p_values, ")");
let v1592 = g_storeTemp(p_t, p_elem, v1591);
return v1592;
}
let v1593 = g_typename(p_elem);
let v1594 = g_cat("*(", v1593, " *)rt_element(");
let v1595 = g_cat(v1594, p_values, ")");
let v1596 = g_storeTemp(p_t, p_elem, v1595);
return v1596;
}
function g_listLiteral(p_t) {
let v1599 = rt_lookup(p_t, "hint");
let v1600 = g_key("element", v1599);
let v1601 = rt_lookup(p_t, v1600);
let v1602 = v1601;
rt_put(p_t, "hint", "");
let v1603 = "";
let v1604 = 0n;
let v1605 = true;
while (true) {
let v1606 = v1605;
if (v1606) {
let v1607 = g_peek(p_t);
v1606 = !rt_eq(v1607, "]"); }
if (!(v1606)) break;
let v1609 = g_expression(p_t, 1n);
let v1610 = v1609;
if (rt_eq(v1602, "")) {
v1602 = v1610.m_kind;
}
g_same(p_t, v1602, v1610.m_kind);
if ((v1604>0n)) {
let v1613 = rt_concat(v1603, ", ");
v1603 = v1613;
}
let v1614 = rt_concat(v1603, v1610.m_code);
v1603 = v1614;
let v1615 = rt_add(v1604, 1n);
v1604 = v1615;
let v1616 = g_accept(p_t, ",");
v1605 = v1616;
}
g_requireToken(p_t, "]");
if (rt_eq(v1602, "")) {
v1602 = "Int";
}
let v1618 = g_listKind(p_t, v1602);
let v1619 = v1618;
let v1620 = g_native(p_t);
if ((!v1620)) {
let v1622 = g_cat("[", v1603, "]");
let v1623 = g_storeTemp(p_t, v1619, v1622);
return v1623;
}
if (!rt_eq(v1602, "Int")) {
let v1625 = "NULL";
let v1626 = g_managed(v1602);
if (v1626) {
let v1628 = g_typename(v1602);
let v1629 = rt_concat("rt_trace_", v1628);
v1625 = v1629;
}
let v1630 = "NULL";
if ((v1604>0n)) {
let v1632 = g_typename(v1602);
let v1633 = g_cat("(", v1632, "[]){");
let v1634 = g_cat(v1633, v1603, "}");
v1630 = v1634;
}
let v1635 = g_typename(v1602);
let v1636 = g_cat("sizeof(", v1635, "), ");
let v1637 = v1636;
let v1638 = rt_digits(v1604);
let v1639 = g_cat(v1638, ", ", v1637);
let v1640 = g_cat(v1630, ", ", v1639);
let v1641 = v1640;
let v1642 = rt_concat(v1625, ")");
let v1643 = g_cat("rt_vector(", v1641, v1642);
let v1644 = g_storeTemp(p_t, v1619, v1643);
return v1644;
}
if ((v1604==0n)) {
let v1646 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1646;
}
let v1647 = g_cat("rt_list((Int[]){", v1603, "}, ");
let v1648 = v1647;
let v1649 = rt_digits(v1604);
let v1650 = g_cat(v1648, v1649, ")");
let v1651 = g_storeTemp(p_t, "Ints", v1650);
return v1651;
}
function g_quoteToken(p_t, p_word) {
let v1654 = g_native(p_t);
let v1655 = v1654;
let v1656 = rt_lookup(p_t, "web");
let v1657 = rt_eq(v1656, "yes");
let v1658 = (!v1655);
if (v1658) {
v1658 = (!v1657); }
if (v1658) {
return p_word;
}
let v1660 = rt_dictionary();
let v1661 = v1660;
let v1662 = 0n;
let v1663 = 0n;
while (true) {
let v1664 = rt_bytes(p_word);
if (!((v1663<v1664))) break;
let v1666 = rt_byteAt(p_word, v1663);
let v1667 = v1666;
let v1668 = v1655;
if (v1668) {
v1668 = (v1667==63n); }
let v1669 = v1668;
if (!v1669) {
let v1670 = v1657;
if (v1670) {
v1670 = (v1667==60n); }
v1669 = v1670; }
if (v1669) {
let v1672 = rt_cut(p_word, v1662, v1663);
rt_pushText(v1661, v1672);
if (v1655) {
rt_pushText(v1661, "\\?");
}
else {
rt_pushText(v1661, "\\x3c");
}
let v1675 = rt_add(v1663, 1n);
v1662 = v1675;
}
let v1676 = rt_add(v1663, 1n);
v1663 = v1676;
}
let v1677 = rt_cut(p_word, v1662, v1663);
rt_pushText(v1661, v1677);
let v1678 = rt_finish(v1661);
return v1678;
}
function g_suspend(p_t, p_job) {
let v1681 = rt_lookup(p_t, "suspends");
if (rt_eq(v1681, "")) {
g_error(p_t, "await requires async fn");
}
let v1683 = g_parsingTemplate(p_t);
if (v1683) {
let v1685 = g_Expr("Generic", "");
return v1685;
}
let v1686 = g_key("joined", p_job.m_kind);
let v1687 = rt_lookup(p_t, v1686);
let v1688 = v1687;
if (rt_eq(v1688, "")) {
g_error(p_t, "await expects a Task");
}
let v1690 = g_native(p_t);
if ((!v1690)) {
let v1692 = g_cat("(yield ", p_job.m_code, ")");
let v1693 = g_storeTemp(p_t, v1688, v1692);
return v1693;
}
let v1694 = rt_lookup(p_t, "counter");
let v1695 = rt_number(v1694);
let v1696 = rt_add(v1695, 1n);
let v1697 = rt_digits(v1696);
let v1698 = v1697;
rt_put(p_t, "counter", v1698);
let v1699 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1699);
let v1700 = g_cat("self->pc = ", v1698, "; return; case ");
let v1701 = g_cat(v1700, v1698, ":;");
g_emit(p_t, v1701);
let v1702 = g_Expr("Unit", "");
let v1703 = v1702;
if (!rt_eq(v1688, "Unit")) {
let v1705 = g_typename(v1688);
let v1706 = g_cat("*(", v1705, " *)self->wait->value");
let v1707 = g_storeTemp(p_t, v1688, v1706);
v1703 = v1707;
}
g_emit(p_t, "self->wait = NULL;");
return v1703;
}
function g_closure(p_t) {
let v1710 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1710, "")) {
g_error(p_t, "nested closure");
}
let v1712 = g_identifier(p_t);
let v1713 = v1712;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v1714 = g_fresh(p_t);
let v1715 = v1714;
let v1716 = rt_lookup(p_t, "scope");
let v1717 = v1716;
let v1718 = g_key("parent", v1715);
rt_put(p_t, v1718, v1717);
rt_put(p_t, "scope", v1715);
g_bind(p_t, v1713, "Int", "arg", false);
rt_put(p_t, "lambda", v1715);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v1719 = g_expression(p_t, 1n);
let v1720 = v1719;
g_same(p_t, "Int", v1720.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v1717);
let v1721 = rt_lookup(p_t, "captures");
let v1722 = v1721;
let v1723 = g_native(p_t);
if ((!v1723)) {
let v1725 = g_cat("((env)=>arg=>", v1720.m_code, ")([");
let v1726 = v1725;
let v1727 = g_cat(v1726, v1722, "])");
let v1728 = g_storeTemp(p_t, "IntFn", v1727);
return v1728;
}
let v1729 = rt_concat("lambda_", v1715);
let v1730 = v1729;
let v1731 = g_cat("static Int ", v1730, "(Int arg, const Int *env) { (void)env; return ");
let v1732 = v1731;
let v1733 = g_cat(v1732, v1720.m_code, "; }");
g_declareType(p_t, v1733);
let v1734 = g_cat("rt_closure(", v1730, ",(Int[]){");
let v1735 = g_cat(v1734, v1722, "},sizeof(Int)*");
let v1736 = v1735;
let v1737 = rt_lookup(p_t, "captureCount");
let v1738 = g_cat(v1736, v1737, ")");
let v1739 = g_storeTemp(p_t, "IntFn", v1738);
return v1739;
}
function g_interpolate(p_t, p_raw) {
let v1742 = 1n;
let v1743 = v1742;
let v1744 = "\"\"";
while (true) {
let v1745 = rt_bytes(p_raw);
let v1746 = rt_sub(v1745, 1n);
if (!((v1742<v1746))) break;
let v1748 = rt_byteAt(p_raw, v1742);
if ((v1748==123n)) {
let v1750 = rt_cut(p_raw, v1743, v1742);
let v1751 = g_cat("\"", v1750, "\"");
let v1752 = g_quoteToken(p_t, v1751);
let v1753 = v1752;
let v1754 = g_cat("rt_concat(", v1744, ",");
let v1755 = g_cat(v1754, v1753, ")");
v1744 = v1755;
let v1756 = rt_add(v1742, 1n);
v1742 = v1756;
let v1757 = v1742;
while (true) {
let v1758 = rt_bytes(p_raw);
let v1759 = rt_sub(v1758, 1n);
let v1760 = (v1742<v1759);
if (v1760) {
let v1761 = rt_byteAt(p_raw, v1742);
v1760 = (v1761!=125n); }
if (!(v1760)) break;
let v1763 = rt_add(v1742, 1n);
v1742 = v1763;
}
let v1764 = rt_bytes(p_raw);
let v1765 = rt_sub(v1764, 1n);
if ((v1742==v1765)) {
g_error(p_t, "unclosed interpolation");
}
let v1767 = rt_cut(p_raw, v1757, v1742);
let v1768 = rt_lookup(p_t, "pos");
let v1769 = g_variable(p_t, v1767, v1768);
let v1770 = v1769;
let v1771 = v1770.m_code;
if (rt_eq(v1770.m_kind, "Int")) {
let v1773 = g_cat("rt_digits(", v1771, ")");
v1771 = v1773;
}
else {
if (rt_eq(v1770.m_kind, "Bool")) {
let v1775 = g_cat("(", v1771, " ? \"true\" : \"false\")");
v1771 = v1775;
}
else {
g_same(p_t, "Str", v1770.m_kind);
}
}
let v1777 = g_cat("rt_concat(", v1744, ",");
let v1778 = g_cat(v1777, v1771, ")");
v1744 = v1778;
let v1779 = rt_add(v1742, 1n);
v1743 = v1779;
}
let v1780 = rt_add(v1742, 1n);
v1742 = v1780;
}
let v1781 = rt_cut(p_raw, v1743, v1742);
let v1782 = g_cat("\"", v1781, "\"");
let v1783 = g_quoteToken(p_t, v1782);
let v1784 = v1783;
let v1785 = g_cat("rt_concat(", v1744, ",");
let v1786 = g_cat(v1785, v1784, ")");
let v1787 = g_storeTemp(p_t, "Str", v1786);
return v1787;
}
function g_atom(p_t) {
let v1790 = rt_lookup(p_t, "lambda");
let v1791 = !rt_eq(v1790, "");
if (v1791) {
let v1792 = g_peek(p_t);
let v1793 = rt_byteAt(v1792, 0n);
let v1794 = g_letter(v1793);
v1791 = (!v1794); }
let v1795 = v1791;
if (v1795) {
let v1796 = g_peek(p_t);
let v1797 = rt_byteAt(v1796, 0n);
let v1798 = g_digit(v1797);
v1795 = (!v1798); }
let v1799 = v1795;
if (v1799) {
let v1800 = g_peek(p_t);
v1799 = !rt_eq(v1800, "("); }
let v1801 = v1799;
if (v1801) {
let v1802 = g_peek(p_t);
v1801 = !rt_eq(v1802, "-"); }
if (v1801) {
g_error(p_t, "expected integer closure operand");
}
let v1804 = g_accept(p_t, "|");
if (v1804) {
let v1806 = g_closure(p_t);
return v1806;
}
let v1807 = g_peek(p_t);
let v1808 = rt_eq(v1807, "f");
if (v1808) {
let v1809 = rt_lookup(p_t, "pos");
let v1810 = rt_number(v1809);
let v1811 = rt_add(v1810, 1n);
let v1812 = rt_digits(v1811);
let v1813 = rt_lookup(p_t, v1812);
let v1814 = rt_byteAt(v1813, 0n);
v1808 = (v1814==34n); }
if (v1808) {
let v1816 = g_take(p_t);
let v1817 = g_take(p_t);
let v1818 = g_interpolate(p_t, v1817);
return v1818;
}
let v1819 = g_accept(p_t, "None");
if (v1819) {
let v1821 = rt_lookup(p_t, "hint");
let v1822 = v1821;
let v1823 = g_key("optional", v1822);
let v1824 = rt_lookup(p_t, v1823);
if (rt_eq(v1824, "")) {
g_error(p_t, "None requires Option type");
}
let v1826 = g_native(p_t);
if (v1826) {
let v1828 = g_typename(v1822);
let v1829 = g_cat("(", v1828, "){0}");
let v1830 = g_storeTemp(p_t, v1822, v1829);
return v1830;
}
let v1831 = g_storeTemp(p_t, v1822, "({ok:false})");
return v1831;
}
let v1832 = g_accept(p_t, "await");
if (v1832) {
let v1834 = g_expression(p_t, 7n);
let v1835 = g_suspend(p_t, v1834);
return v1835;
}
let v1836 = g_accept(p_t, "[");
if (v1836) {
let v1838 = g_listLiteral(p_t);
return v1838;
}
let v1839 = g_accept(p_t, "(");
if (v1839) {
let v1841 = g_expression(p_t, 1n);
let v1842 = v1841;
g_requireToken(p_t, ")");
return v1842;
}
let v1843 = g_accept(p_t, "!");
if (v1843) {
let v1845 = g_expression(p_t, 7n);
let v1846 = v1845;
g_same(p_t, "Bool", v1846.m_kind);
let v1847 = g_cat("(!", v1846.m_code, ")");
let v1848 = g_Expr("Bool", v1847);
return v1848;
}
let v1849 = g_accept(p_t, "-");
if (v1849) {
let v1851 = g_expression(p_t, 7n);
let v1852 = v1851;
let v1853 = g_parsingTemplate(p_t);
let v1854 = v1853;
if (v1854) {
v1854 = rt_eq(v1852.m_kind, "Generic"); }
if (v1854) {
return v1852;
}
let v1856 = g_floating(v1852.m_kind);
if (v1856) {
let v1858 = g_cat("(-", v1852.m_code, ")");
let v1859 = g_Expr(v1852.m_kind, v1858);
return v1859;
}
g_same(p_t, "Int", v1852.m_kind);
let v1860 = g_cat("rt_neg(", v1852.m_code, ")");
let v1861 = g_storeTemp(p_t, "Int", v1860);
return v1861;
}
let v1862 = g_peek(p_t);
let v1863 = v1862;
let v1864 = rt_eq(v1863, "true");
if (!v1864) {
v1864 = rt_eq(v1863, "false"); }
if (v1864) {
let v1866 = g_take(p_t);
let v1867 = g_Expr("Bool", v1866);
return v1867;
}
let v1868 = rt_byteAt(v1863, 0n);
let v1869 = g_digit(v1868);
if (v1869) {
let v1871 = g_take(p_t);
let v1872 = g_key("floatKind", v1863);
let v1873 = rt_lookup(p_t, v1872);
let v1874 = v1873;
if (!rt_eq(v1874, "")) {
let v1876 = g_key("floatValue", v1863);
let v1877 = rt_lookup(p_t, v1876);
let v1878 = v1877;
if (rt_eq(v1874, "F32")) {
let v1880 = g_cat("rt_f32(", v1878, ")");
let v1881 = g_Expr(v1874, v1880);
return v1881;
}
let v1882 = g_Expr(v1874, v1878);
return v1882;
}
let v1883 = "Int";
let v1884 = v1863;
let v1885 = rt_bytes(v1863);
let v1886 = v1885;
let v1887 = rt_sub(v1886, 1n);
let v1888 = rt_byteAt(v1863, v1887);
if ((v1888==117n)) {
v1883 = "UInt";
let v1890 = rt_sub(v1886, 1n);
let v1891 = rt_cut(v1863, 0n, v1890);
v1884 = v1891;
}
else {
let v1892 = rt_sub(v1886, 2n);
let v1893 = rt_byteAt(v1863, v1892);
if ((v1893==117n)) {
v1883 = "Byte";
let v1895 = rt_sub(v1886, 2n);
let v1896 = rt_cut(v1863, 0n, v1895);
v1884 = v1896;
}
}
let v1897 = g_native(p_t);
if ((!v1897)) {
let v1899 = rt_concat(v1884, "n");
let v1900 = g_Expr(v1883, v1899);
return v1900;
}
if (rt_eq(v1883, "Int")) {
let v1902 = g_cat("INT64_C(", v1884, ")");
let v1903 = g_Expr(v1883, v1902);
return v1903;
}
let v1904 = g_cat("UINT64_C(", v1884, ")");
let v1905 = g_Expr(v1883, v1904);
return v1905;
}
let v1906 = rt_byteAt(v1863, 0n);
if ((v1906==34n)) {
let v1908 = g_take(p_t);
let v1909 = g_quoteToken(p_t, v1908);
let v1910 = g_Expr("Str", v1909);
return v1910;
}
let v1911 = rt_lookup(p_t, "pos");
let v1912 = v1911;
let v1913 = g_identifier(p_t);
let v1914 = v1913;
let v1915 = g_accept(p_t, "::");
if (v1915) {
let v1917 = v1914;
let v1918 = g_identifier(p_t);
let v1919 = g_cat(v1914, "::", v1918);
v1914 = v1919;
let v1920 = g_key("enum", v1917);
let v1921 = rt_lookup(p_t, v1920);
if (!rt_eq(v1921, "")) {
let v1923 = g_key("case", v1914);
let v1924 = rt_lookup(p_t, v1923);
let v1925 = v1924;
if (rt_eq(v1925, "")) {
g_errorAt(p_t, v1912, "unknown enum variant");
}
let v1927 = g_native(p_t);
if (v1927) {
let v1929 = g_Expr(v1917, v1925);
return v1929;
}
let v1930 = rt_concat(v1925, "n");
let v1931 = g_Expr(v1917, v1930);
return v1931;
}
}
let v1932 = g_accept(p_t, "(");
if (v1932) {
let v1934 = rt_lookup(p_t, "currentSpace");
let v1935 = rt_concat(v1934, v1914);
let v1936 = v1935;
let v1937 = g_key("fn", v1936);
let v1938 = rt_lookup(p_t, v1937);
if (!rt_eq(v1938, "")) {
v1914 = v1936;
}
let v1940 = g_Expr("", "");
let v1941 = g_call(p_t, v1914, v1940, v1912);
return v1941;
}
let v1942 = g_variable(p_t, v1914, v1912);
return v1942;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1947 = rt_eq(p_op, "==");
if (!v1947) {
v1947 = rt_eq(p_op, "!="); }
if (v1947) {
return 3n;
}
let v1949 = rt_eq(p_op, "<");
if (!v1949) {
v1949 = rt_eq(p_op, ">"); }
let v1950 = v1949;
if (!v1950) {
v1950 = rt_eq(p_op, "<="); }
let v1951 = v1950;
if (!v1951) {
v1951 = rt_eq(p_op, ">="); }
if (v1951) {
return 4n;
}
let v1953 = rt_eq(p_op, "+");
if (!v1953) {
v1953 = rt_eq(p_op, "-"); }
if (v1953) {
return 5n;
}
let v1955 = rt_eq(p_op, "*");
if (!v1955) {
v1955 = rt_eq(p_op, "/"); }
let v1956 = v1955;
if (!v1956) {
v1956 = rt_eq(p_op, "%"); }
if (v1956) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1960 = g_parsingTemplate(p_t);
let v1961 = v1960;
if (v1961) {
let v1962 = rt_eq(p_a.m_kind, "Generic");
if (!v1962) {
v1962 = rt_eq(p_b.m_kind, "Generic"); }
v1961 = v1962; }
if (v1961) {
let v1964 = g_Expr("Generic", "");
return v1964;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1965 = g_floating(p_a.m_kind);
if (v1965) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1968 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1969 = g_cat("(", v1968, ")");
let v1970 = v1969;
let v1971 = g_precedence(p_op);
if ((v1971<=4n)) {
let v1973 = g_Expr("Bool", v1970);
return v1973;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1975 = g_cat("rt_f32(", v1970, ")");
v1970 = v1975;
}
let v1976 = g_storeTemp(p_t, p_a.m_kind, v1970);
return v1976;
}
let v1977 = rt_eq(p_op, "==");
if (!v1977) {
v1977 = rt_eq(p_op, "!="); }
if (v1977) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1980 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1980 = "!rt_eq(";
}
let v1982 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1983 = g_cat(v1980, v1982, ")");
let v1984 = g_Expr("Bool", v1983);
return v1984;
}
let v1985 = g_scalarInt(p_a.m_kind);
let v1986 = (!v1985);
if (v1986) {
v1986 = !rt_eq(p_a.m_kind, "Bool"); }
let v1987 = v1986;
if (v1987) {
let v1988 = g_key("enum", p_a.m_kind);
let v1989 = rt_lookup(p_t, v1988);
v1987 = rt_eq(v1989, ""); }
if (v1987) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1992 = g_scalarInt(p_a.m_kind);
if ((!v1992)) {
g_error(p_t, "expected integer operands");
}
}
let v1994 = g_precedence(p_op);
if ((v1994<=4n)) {
let v1996 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1997 = g_cat("(", v1996, ")");
let v1998 = g_Expr("Bool", v1997);
return v1998;
}
let v1999 = "add";
if (rt_eq(p_op, "-")) {
v1999 = "sub";
}
if (rt_eq(p_op, "*")) {
v1999 = "mul";
}
if (rt_eq(p_op, "/")) {
v1999 = "div";
}
if (rt_eq(p_op, "%")) {
v1999 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v2005 = g_cat(p_a.m_kind, "_", v1999);
v1999 = v2005;
}
let v2006 = g_cat("rt_", v1999, "(");
let v2007 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v2008 = g_cat(v2006, v2007, ")");
let v2009 = g_storeTemp(p_t, p_a.m_kind, v2008);
return v2009;
}
function g_expression(p_t, p_minRank) {
let v2012 = g_atom(p_t);
let v2013 = v2012;
while (true) {
let v2014 = g_peek(p_t);
let v2015 = rt_eq(v2014, ".");
if (!v2015) {
let v2016 = g_peek(p_t);
v2015 = rt_eq(v2016, "["); }
if (!(v2015)) break;
let v2018 = g_accept(p_t, "[");
if (v2018) {
let v2020 = g_key("element", v2013.m_kind);
let v2021 = rt_lookup(p_t, v2020);
let v2022 = v2021;
if (rt_eq(v2022, "")) {
g_same(p_t, "Ints", v2013.m_kind);
}
let v2024 = g_expression(p_t, 1n);
let v2025 = v2024;
g_same(p_t, "Int", v2025.m_kind);
g_requireToken(p_t, "]");
if (rt_eq(v2022, "")) {
let v2027 = g_cat(v2013.m_code, ", ", v2025.m_code);
let v2028 = g_cat("rt_index(", v2027, ")");
let v2029 = g_storeTemp(p_t, "Int", v2028);
v2013 = v2029;
}
else {
let v2031 = g_cat(v2013.m_code, ", ", v2025.m_code);
let v2032 = g_vectorIndex(p_t, v2022, v2031);
v2013 = v2032;
}
}
else {
g_requireToken(p_t, ".");
let v2034 = rt_lookup(p_t, "pos");
let v2035 = v2034;
let v2036 = g_identifier(p_t);
let v2037 = v2036;
let v2038 = rt_eq(v2037, "await");
if (v2038) {
let v2039 = g_isTask(v2013.m_kind);
let v2040 = v2039;
if (!v2040) {
let v2041 = g_parsingTemplate(p_t);
v2040 = v2041; }
v2038 = v2040; }
if (v2038) {
let v2043 = g_suspend(p_t, v2013);
v2013 = v2043;
}
else {
let v2044 = g_accept(p_t, "(");
if (v2044) {
let v2046 = g_cat(v2013.m_kind, "::", v2037);
let v2047 = g_call(p_t, v2046, v2013, v2035);
v2013 = v2047;
}
else {
let v2048 = g_parsingTemplate(p_t);
if (v2048) {
let v2050 = g_Expr("Generic", "");
v2013 = v2050;
}
else {
let v2052 = g_key("field", v2013.m_kind);
let v2053 = g_key(v2052, v2037);
let v2054 = rt_lookup(p_t, v2053);
let v2055 = v2054;
if (rt_eq(v2055, "")) {
let v2057 = rt_concat("unknown field ", v2037);
g_errorAt(p_t, v2035, v2057);
}
let v2058 = g_cat(v2013.m_code, ".m_", v2037);
let v2059 = g_Expr(v2055, v2058);
v2013 = v2059;
}
}
}
}
}
while (true) {
let v2060 = g_peek(p_t);
let v2061 = g_precedence(v2060);
if (!((v2061>=p_minRank))) break;
let v2063 = g_take(p_t);
let v2064 = v2063;
let v2065 = rt_lookup(p_t, "lambda");
let v2066 = !rt_eq(v2065, "");
if (v2066) {
let v2067 = g_precedence(v2064);
v2066 = (v2067<5n); }
if (v2066) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v2069 = g_precedence(v2064);
let v2070 = v2069;
if ((v2070<=2n)) {
g_same(p_t, "Bool", v2013.m_kind);
let v2072 = g_storeTemp(p_t, "Bool", v2013.m_code);
let v2073 = v2072;
let v2074 = v2073.m_code;
if (rt_eq(v2064, "||")) {
let v2076 = rt_concat("!", v2074);
v2074 = v2076;
}
let v2077 = g_cat("if (", v2074, ") {");
g_emit(p_t, v2077);
let v2078 = g_saveRoots(p_t);
let v2079 = v2078;
let v2080 = rt_add(v2070, 1n);
let v2081 = g_expression(p_t, v2080);
let v2082 = v2081;
g_same(p_t, "Bool", v2082.m_kind);
let v2083 = g_native(p_t);
if (v2083) {
let v2085 = rt_concat(v2082.m_code, ";");
let v2086 = g_cat(v2073.m_code, " = ", v2085);
g_emit(p_t, v2086);
g_restoreRoots(p_t, v2079);
g_emit(p_t, "}");
}
else {
let v2088 = rt_concat(v2082.m_code, "; }");
let v2089 = g_cat(v2073.m_code, " = ", v2088);
g_emit(p_t, v2089);
}
v2013 = v2073;
}
else {
let v2091 = rt_add(v2070, 1n);
let v2092 = g_expression(p_t, v2091);
let v2093 = v2092;
let v2094 = g_combine(p_t, v2064, v2013, v2093);
v2013 = v2094;
}
}
return v2013;
}
function g_conditional(p_t) {
let v2097 = g_expression(p_t, 1n);
let v2098 = v2097;
g_same(p_t, "Bool", v2098.m_kind);
let v2099 = g_cat("if (", v2098.m_code, ") {");
g_emit(p_t, v2099);
let v2100 = g_block(p_t);
let v2101 = v2100;
g_emit(p_t, "}");
let v2102 = g_accept(p_t, "else");
if ((!v2102)) {
return false;
}
g_emit(p_t, "else {");
let v2104 = false;
let v2105 = g_accept(p_t, "if");
if (v2105) {
let v2107 = g_conditional(p_t);
v2104 = v2107;
}
else {
let v2109 = g_block(p_t);
v2104 = v2109;
}
g_emit(p_t, "}");
let v2110 = v2101;
if (v2110) {
v2110 = v2104; }
return v2110;
}
function g_matchArms(p_t) {
let v2113 = g_expression(p_t, 1n);
let v2114 = v2113;
let v2115 = g_storeTemp(p_t, v2114.m_kind, v2114.m_code);
let v2116 = v2115;
g_requireToken(p_t, "{");
let v2117 = rt_dictionary();
let v2118 = v2117;
let v2119 = true;
let v2120 = false;
let v2121 = true;
while (true) {
let v2122 = g_peek(p_t);
if (!(!rt_eq(v2122, "}"))) break;
if (v2120) {
g_error(p_t, "unreachable match arm");
}
let v2125 = "";
if ((!v2119)) {
v2125 = "else ";
}
let v2127 = rt_lookup(p_t, "scope");
let v2128 = v2127;
let v2129 = g_key("payload", v2116.m_kind);
let v2130 = rt_lookup(p_t, v2129);
let v2131 = v2130;
let v2132 = g_accept(p_t, "_");
if (v2132) {
v2120 = true;
let v2134 = rt_concat(v2125, "{");
g_emit(p_t, v2134);
}
else {
let v2135 = g_key("enum", v2116.m_kind);
let v2136 = rt_lookup(p_t, v2135);
if (!rt_eq(v2136, "")) {
let v2138 = g_peek(p_t);
let v2139 = !rt_eq(v2138, v2116.m_kind);
if (!v2139) {
let v2140 = rt_lookup(p_t, "pos");
let v2141 = rt_number(v2140);
let v2142 = rt_add(v2141, 1n);
let v2143 = rt_digits(v2142);
let v2144 = rt_lookup(p_t, v2143);
v2139 = !rt_eq(v2144, "::"); }
if (v2139) {
g_error(p_t, "expected qualified enum variant");
}
let v2146 = g_atom(p_t);
let v2147 = v2146;
g_same(p_t, v2116.m_kind, v2147.m_kind);
let v2148 = rt_hasKey(v2118, v2147.m_code);
if (v2148) {
g_error(p_t, "duplicate enum arm");
}
rt_put(v2118, v2147.m_code, "yes");
let v2150 = 1n;
let v2151 = rt_hasKey(v2118, "count");
if (v2151) {
let v2153 = rt_lookup(v2118, "count");
let v2154 = rt_number(v2153);
let v2155 = rt_add(v2154, 1n);
v2150 = v2155;
}
let v2156 = rt_digits(v2150);
rt_put(v2118, "count", v2156);
let v2157 = rt_digits(v2150);
let v2158 = g_key("enum", v2116.m_kind);
let v2159 = rt_lookup(p_t, v2158);
v2120 = rt_eq(v2157, v2159);
if (v2120) {
let v2161 = rt_concat(v2125, "{");
g_emit(p_t, v2161);
}
else {
let v2163 = rt_concat(v2125, "if (");
let v2164 = g_cat(v2116.m_code, "==", v2147.m_code);
let v2165 = g_cat(v2163, v2164, ") {");
g_emit(p_t, v2165);
}
}
else {
let v2166 = g_key("optional", v2116.m_kind);
let v2167 = rt_lookup(p_t, v2166);
if (!rt_eq(v2167, "")) {
let v2169 = g_take(p_t);
let v2170 = v2169;
let v2171 = !rt_eq(v2170, "Some");
if (v2171) {
v2171 = !rt_eq(v2170, "None"); }
if (v2171) {
g_error(p_t, "expected Some or None");
}
let v2173 = rt_hasKey(v2118, v2170);
if (v2173) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v2118, v2170, "yes");
let v2175 = rt_concat(v2116.m_code, ".ok");
let v2176 = v2175;
if (rt_eq(v2170, "Some")) {
g_requireToken(p_t, "(");
let v2178 = g_identifier(p_t);
let v2179 = v2178;
g_requireToken(p_t, ")");
let v2180 = g_fresh(p_t);
let v2181 = v2180;
let v2182 = g_key("parent", v2181);
rt_put(p_t, v2182, v2128);
rt_put(p_t, "scope", v2181);
let v2183 = g_key("optional", v2116.m_kind);
let v2184 = rt_lookup(p_t, v2183);
let v2185 = rt_concat(v2116.m_code, ".val");
g_bind(p_t, v2179, v2184, v2185, false);
}
else {
let v2187 = rt_concat("!", v2176);
v2176 = v2187;
}
if (v2119) {
let v2189 = g_cat("if (", v2176, ") {");
g_emit(p_t, v2189);
}
else {
g_emit(p_t, "else {");
v2120 = true;
}
}
else {
let v2191 = !rt_eq(v2131, "");
if (!v2191) {
let v2192 = g_parsingTemplate(p_t);
let v2193 = v2192;
if (v2193) {
let v2194 = g_peek(p_t);
let v2195 = rt_eq(v2194, "Ok");
if (!v2195) {
let v2196 = g_peek(p_t);
v2195 = rt_eq(v2196, "Err"); }
v2193 = v2195; }
v2191 = v2193; }
if (v2191) {
let v2198 = g_take(p_t);
let v2199 = v2198;
let v2200 = !rt_eq(v2199, "Ok");
if (v2200) {
v2200 = !rt_eq(v2199, "Err"); }
if (v2200) {
g_error(p_t, "expected Ok or Err");
}
let v2202 = rt_lookup(v2118, v2199);
if (!rt_eq(v2202, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v2118, v2199, "yes");
g_requireToken(p_t, "(");
let v2204 = g_identifier(p_t);
let v2205 = v2204;
g_requireToken(p_t, ")");
let v2206 = g_fresh(p_t);
let v2207 = v2206;
let v2208 = g_key("parent", v2207);
rt_put(p_t, v2208, v2128);
rt_put(p_t, "scope", v2207);
let v2209 = rt_concat(v2116.m_code, ".ok");
let v2210 = v2209;
if (rt_eq(v2199, "Err")) {
let v2212 = rt_concat("!", v2210);
v2210 = v2212;
}
if (v2119) {
let v2214 = g_cat("if (", v2210, ") {");
g_emit(p_t, v2214);
}
else {
g_emit(p_t, "else {");
v2120 = true;
}
let v2216 = g_parsingTemplate(p_t);
if (v2216) {
let v2218 = g_fresh(p_t);
g_bind(p_t, v2205, "Generic", v2218, false);
}
else {
if (rt_eq(v2199, "Ok")) {
let v2220 = rt_concat(v2116.m_code, ".val");
g_bind(p_t, v2205, v2131, v2220, false);
}
else {
let v2222 = rt_concat(v2116.m_code, ".err");
g_bind(p_t, v2205, "Str", v2222, false);
}
}
}
else {
let v2224 = g_accept(p_t, "-");
let v2225 = v2224;
let v2226 = g_peek(p_t);
let v2227 = v2226;
let v2228 = rt_byteAt(v2227, 0n);
let v2229 = g_digit(v2228);
let v2230 = (!v2229);
if (v2230) {
let v2231 = rt_byteAt(v2227, 0n);
v2230 = (v2231!=34n); }
let v2232 = v2230;
if (v2232) {
v2232 = !rt_eq(v2227, "true"); }
let v2233 = v2232;
if (v2233) {
v2233 = !rt_eq(v2227, "false"); }
if (v2233) {
g_error(p_t, "expected literal or _");
}
let v2235 = g_key("floatKind", v2227);
let v2236 = rt_lookup(p_t, v2235);
if (!rt_eq(v2236, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v2238 = g_atom(p_t);
let v2239 = v2238;
let v2240 = v2227;
if (v2225) {
g_same(p_t, "Int", v2239.m_kind);
let v2242 = rt_concat("-", v2239.m_code);
let v2243 = g_Expr("Int", v2242);
v2239 = v2243;
if (!rt_eq(v2227, "0")) {
let v2245 = rt_concat("-", v2227);
v2240 = v2245;
}
}
let v2246 = rt_lookup(v2118, v2240);
if (!rt_eq(v2246, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v2118, v2240, "yes");
let v2248 = g_combine(p_t, "==", v2116, v2239);
let v2249 = v2248;
let v2250 = rt_lookup(v2118, "true");
let v2251 = !rt_eq(v2250, "");
if (v2251) {
let v2252 = rt_lookup(v2118, "false");
v2251 = !rt_eq(v2252, ""); }
if (v2251) {
v2120 = true;
g_emit(p_t, "else {");
}
else {
let v2255 = rt_concat(v2125, "if (");
let v2256 = g_cat(v2255, v2249.m_code, ") {");
g_emit(p_t, v2256);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v2257 = g_block(p_t);
if ((!v2257)) {
v2121 = false;
}
rt_put(p_t, "scope", v2128);
g_emit(p_t, "}");
v2119 = false;
let v2259 = g_peek(p_t);
if (!rt_eq(v2259, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v2120)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v2262 = g_take(p_t);
return v2121;
}
function g_returnValue(p_t, p_value) {
let v2265 = g_inFrame(p_t);
if (v2265) {
if (!rt_eq(p_value, "")) {
let v2268 = rt_lookup(p_t, "return");
let v2269 = g_typename(v2268);
let v2270 = g_cat("*(", v2269, " *)self->value = ");
let v2271 = g_cat(v2270, p_value, ";");
g_emit(p_t, v2271);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v2275 = g_cat("return ", p_value, ";");
g_emit(p_t, v2275);
}
}
}
function g_debugPoint(p_t) {
let v2278 = rt_lookup(p_t, "pos");
let v2279 = g_key("line", v2278);
let v2280 = rt_lookup(p_t, v2279);
let v2281 = v2280;
let v2282 = rt_eq(v2281, "");
if (!v2282) {
let v2283 = g_parsingTemplate(p_t);
v2282 = v2283; }
if (v2282) {
return;
}
let v2285 = rt_lookup(p_t, "scope");
let v2286 = v2285;
let v2287 = "";
while (true) {
if (!(!rt_eq(v2286, ""))) break;
let v2289 = g_key("visible", v2286);
let v2290 = rt_lookup(p_t, v2289);
let v2291 = rt_concat(v2290, v2287);
v2287 = v2291;
let v2292 = g_key("parent", v2286);
let v2293 = rt_lookup(p_t, v2292);
v2286 = v2293;
}
let v2294 = rt_lookup(p_t, "debugFn");
let v2295 = g_cat("rt_debug(\"", v2294, "\",");
let v2296 = v2295;
let v2297 = g_cat(v2296, v2281, ",{");
let v2298 = g_cat(v2297, v2287, "});");
g_emit(p_t, v2298);
}
function g_statement(p_t) {
let v2301 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v2301, "")) {
g_debugPoint(p_t);
}
let v2303 = "";
let v2304 = g_peek(p_t);
if (!rt_eq(v2304, "return")) {
let v2306 = g_saveRoots(p_t);
v2303 = v2306;
}
let v2307 = g_accept(p_t, "match");
if (v2307) {
let v2309 = g_matchArms(p_t);
let v2310 = v2309;
g_restoreRoots(p_t, v2303);
return v2310;
}
let v2311 = g_accept(p_t, "if");
if (v2311) {
let v2313 = g_conditional(p_t);
let v2314 = v2313;
g_restoreRoots(p_t, v2303);
return v2314;
}
let v2315 = g_accept(p_t, "while");
if (v2315) {
g_emit(p_t, "while (true) {");
let v2317 = g_native(p_t);
if (v2317) {
g_emit(p_t, "rt_collect();");
}
let v2319 = g_expression(p_t, 1n);
let v2320 = v2319;
g_same(p_t, "Bool", v2320.m_kind);
g_restoreRoots(p_t, v2303);
let v2321 = g_cat("if (!(", v2320.m_code, ")) break;");
g_emit(p_t, v2321);
let v2322 = g_block(p_t);
g_restoreRoots(p_t, v2303);
g_emit(p_t, "}");
return false;
}
let v2323 = g_accept(p_t, "return");
if (v2323) {
let v2325 = rt_lookup(p_t, "return");
let v2326 = v2325;
let v2327 = g_peek(p_t);
if (rt_eq(v2327, ";")) {
g_same(p_t, v2326, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v2326);
let v2330 = g_expression(p_t, 1n);
let v2331 = v2330;
rt_put(p_t, "hint", "");
if (rt_eq(v2331.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v2326, v2331.m_kind);
g_returnValue(p_t, v2331.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v2333 = g_peek(p_t);
let v2334 = rt_eq(v2333, "var");
if (!v2334) {
let v2335 = g_peek(p_t);
v2334 = rt_eq(v2335, "let"); }
if (v2334) {
let v2337 = g_take(p_t);
let v2338 = rt_eq(v2337, "var");
let v2339 = g_identifier(p_t);
let v2340 = v2339;
let v2341 = "";
let v2342 = g_accept(p_t, ":");
if (v2342) {
let v2344 = g_kindOf(p_t);
v2341 = v2344;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v2341);
let v2345 = g_expression(p_t, 1n);
let v2346 = v2345;
rt_put(p_t, "hint", "");
let v2347 = g_accept(p_t, "?");
if (v2347) {
let v2349 = rt_lookup(p_t, "return");
let v2350 = v2349;
let v2351 = g_key("payload", v2346.m_kind);
let v2352 = rt_lookup(p_t, v2351);
let v2353 = v2352;
let v2354 = g_parsingTemplate(p_t);
if (v2354) {
let v2356 = g_Expr("Generic", "");
v2346 = v2356;
}
else {
let v2358 = rt_eq(v2353, "");
if (!v2358) {
let v2359 = g_key("payload", v2350);
let v2360 = rt_lookup(p_t, v2359);
v2358 = rt_eq(v2360, ""); }
if (v2358) {
g_error(p_t, "? needs a Result value and return type");
}
let v2362 = rt_concat(v2346.m_code, ".err");
let v2363 = g_variant(p_t, v2350, false, v2362);
let v2364 = v2363;
let v2365 = g_cat("if (!", v2346.m_code, ".ok) {");
g_emit(p_t, v2365);
g_returnValue(p_t, v2364);
g_emit(p_t, "}");
let v2366 = rt_concat(v2346.m_code, ".val");
let v2367 = g_Expr(v2353, v2366);
v2346 = v2367;
}
}
if (!rt_eq(v2341, "")) {
g_same(p_t, v2341, v2346.m_kind);
}
let v2369 = g_fresh(p_t);
let v2370 = g_localSlot(p_t, v2346.m_kind, v2369);
let v2371 = v2370;
g_bind(p_t, v2340, v2346.m_kind, v2371, v2338);
let v2372 = g_declaration(p_t, v2346.m_kind, v2371);
let v2373 = rt_concat(v2346.m_code, ";");
let v2374 = g_cat(v2372, " = ", v2373);
g_emit(p_t, v2374);
g_restoreRoots(p_t, v2303);
g_root(p_t, v2346.m_kind, v2371);
}
else {
let v2376 = rt_lookup(p_t, "pos");
let v2377 = rt_number(v2376);
let v2378 = rt_add(v2377, 1n);
let v2379 = rt_digits(v2378);
let v2380 = rt_lookup(p_t, v2379);
let v2381 = v2380;
let v2382 = rt_eq(v2381, "=");
if (!v2382) {
v2382 = rt_eq(v2381, "+="); }
let v2383 = v2382;
if (!v2383) {
v2383 = rt_eq(v2381, "-="); }
let v2384 = v2383;
if (!v2384) {
v2384 = rt_eq(v2381, "*="); }
if (v2384) {
let v2386 = rt_lookup(p_t, "pos");
let v2387 = v2386;
let v2388 = g_identifier(p_t);
let v2389 = g_variable(p_t, v2388, v2387);
let v2390 = v2389;
let v2391 = g_key("mut", v2390.m_code);
let v2392 = rt_lookup(p_t, v2391);
if (rt_eq(v2392, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v2394 = g_take(p_t);
let v2395 = v2394;
let v2396 = g_expression(p_t, 1n);
let v2397 = v2396;
g_same(p_t, v2390.m_kind, v2397.m_kind);
if (!rt_eq(v2395, "=")) {
let v2399 = rt_cut(v2395, 0n, 1n);
let v2400 = g_combine(p_t, v2399, v2390, v2397);
v2397 = v2400;
}
let v2401 = rt_concat(v2397.m_code, ";");
let v2402 = g_cat(v2390.m_code, " = ", v2401);
g_emit(p_t, v2402);
}
else {
let v2404 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v2303);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v2407 = rt_lookup(p_t, "scope");
let v2408 = v2407;
let v2409 = g_fresh(p_t);
let v2410 = v2409;
let v2411 = g_key("parent", v2410);
rt_put(p_t, v2411, v2408);
rt_put(p_t, "scope", v2410);
let v2412 = false;
while (true) {
let v2413 = g_peek(p_t);
if (!(!rt_eq(v2413, "}"))) break;
if (v2412) {
g_error(p_t, "unreachable statement");
}
let v2416 = g_statement(p_t);
v2412 = v2416;
}
let v2417 = g_take(p_t);
rt_put(p_t, "scope", v2408);
return v2412;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v2420 = rt_lookup(p_t, "return");
let v2421 = v2420;
let v2422 = "0";
let v2423 = "NULL";
if (!rt_eq(v2421, "Unit")) {
let v2425 = g_typename(v2421);
let v2426 = g_cat("sizeof(", v2425, ")");
v2422 = v2426;
let v2427 = g_managed(v2421);
if (v2427) {
let v2429 = g_typename(v2421);
let v2430 = rt_concat("rt_trace_", v2429);
v2423 = v2430;
}
}
let v2431 = rt_lookup(p_t, "slots");
let v2432 = g_cat("typedef struct { ", v2431, "} ");
let v2433 = g_cat(v2432, p_frameType, ";");
g_declareType(p_t, v2433);
let v2434 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v2435 = v2434;
let v2436 = rt_lookup(p_t, "traces");
let v2437 = g_cat(p_frameType, " *v = p; (void)v; ", v2436);
let v2438 = v2437;
let v2439 = g_cat(v2435, v2438, "}");
g_declareType(p_t, v2439);
let v2440 = g_key("header", p_name);
let v2441 = rt_lookup(p_t, v2440);
let v2442 = rt_concat(v2441, " {");
g_emit(p_t, v2442);
let v2443 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v2444 = v2443;
let v2445 = g_cat("sizeof(", p_frameType, "), trace_");
let v2446 = g_cat(v2445, p_frameType, ", ");
let v2447 = v2446;
let v2448 = rt_concat(v2423, ");");
let v2449 = g_cat(v2422, ", ", v2448);
let v2450 = g_cat(v2444, v2447, v2449);
g_emit(p_t, v2450);
let v2451 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v2451);
let v2452 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v2452);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v2455 = g_key("body", p_name);
let v2456 = rt_lookup(p_t, v2455);
rt_put(p_t, "pos", v2456);
let v2457 = g_key("space", p_name);
let v2458 = rt_lookup(p_t, v2457);
rt_put(p_t, "currentSpace", v2458);
let v2459 = g_key("generic", p_name);
let v2460 = rt_lookup(p_t, v2459);
let v2461 = v2460;
if (!rt_eq(v2461, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v2461);
rt_put(p_t, "concrete", "Generic");
}
else {
let v2464 = g_key("substitution", p_name);
let v2465 = rt_lookup(p_t, v2464);
rt_put(p_t, "typeVar", v2465);
let v2466 = g_key("actual", p_name);
let v2467 = rt_lookup(p_t, v2466);
rt_put(p_t, "concrete", v2467);
}
let v2468 = g_key("fn", p_name);
let v2469 = rt_lookup(p_t, v2468);
let v2470 = v2469;
rt_put(p_t, "return", v2470);
let v2471 = g_fresh(p_t);
rt_put(p_t, "scope", v2471);
let v2472 = 0n;
let v2473 = g_key("param", p_name);
let v2474 = v2473;
let v2475 = g_key("async", p_name);
let v2476 = rt_lookup(p_t, v2475);
let v2477 = v2476;
rt_put(p_t, "suspends", v2477);
let v2478 = g_key("symbol", p_name);
let v2479 = rt_lookup(p_t, v2478);
let v2480 = rt_concat("Frame_", v2479);
let v2481 = v2480;
let v2482 = g_key("symbol", p_name);
let v2483 = rt_lookup(p_t, v2482);
let v2484 = rt_concat("resume_", v2483);
let v2485 = v2484;
let v2486 = g_inFrame(p_t);
if (v2486) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v2488 = g_cat("static void ", v2485, "(Future self) {");
g_emit(p_t, v2488);
let v2489 = rt_concat(v2481, " *f = self->frame; (void)f;");
g_emit(p_t, v2489);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v2491 = g_key("header", p_name);
let v2492 = rt_lookup(p_t, v2491);
let v2493 = rt_concat(v2492, " {");
g_emit(p_t, v2493);
if (!rt_eq(v2477, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v2495 = g_native(p_t);
if (v2495) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v2497 = rt_digits(v2472);
let v2498 = g_key(v2474, v2497);
let v2499 = rt_lookup(p_t, v2498);
if (!(!rt_eq(v2499, ""))) break;
let v2501 = rt_digits(v2472);
let v2502 = g_key(v2474, v2501);
let v2503 = rt_lookup(p_t, v2502);
let v2504 = v2503;
let v2505 = g_parameterKind(p_t, p_name, v2472);
let v2506 = v2505;
let v2507 = rt_concat("p_", v2504);
let v2508 = v2507;
let v2509 = g_localSlot(p_t, v2506, v2508);
let v2510 = v2509;
let v2511 = g_inFrame(p_t);
if (v2511) {
let v2513 = rt_lookup(p_t, "initSlots");
let v2514 = g_cat(v2510, " = ", v2508);
let v2515 = g_cat(v2513, v2514, "; ");
rt_put(p_t, "initSlots", v2515);
}
g_bind(p_t, v2504, v2506, v2510, false);
g_root(p_t, v2506, v2510);
let v2516 = rt_add(v2472, 1n);
v2472 = v2516;
}
let v2517 = g_native(p_t);
if (v2517) {
g_emit(p_t, "rt_collect();");
}
let v2519 = g_block(p_t);
let v2520 = v2519;
let v2521 = !rt_eq(v2470, "Unit");
if (v2521) {
v2521 = (!v2520); }
if (v2521) {
let v2523 = rt_concat("missing return in ", p_name);
g_error(p_t, v2523);
}
if ((!v2520)) {
let v2525 = g_inFrame(p_t);
if (v2525) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v2528 = g_inFrame(p_t);
if (v2528) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v2477, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v2531 = g_inFrame(p_t);
let v2532 = v2531;
if (v2532) {
let v2533 = g_parsingTemplate(p_t);
v2532 = (!v2533); }
if (v2532) {
g_taskConstructor(p_t, p_name, v2481, v2485);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v2537 = rt_concat(p_name, "Host");
let v2538 = rt_lookup(p_t, v2537);
if (rt_eq(v2538, "")) {
return "";
}
let v2540 = g_cat("selfhost/", p_name, p_suffix);
let v2541 = rt_resource(v2540);
let v2542 = rt_concat("\n", v2541);
return v2542;
}
function g_extensions(p_t, p_suffix) {
let v2545 = g_extension(p_t, "streams", p_suffix);
let v2546 = g_extension(p_t, "sqlite", p_suffix);
let v2547 = g_extension(p_t, "network", p_suffix);
let v2548 = g_cat(v2545, v2546, v2547);
let v2549 = v2548;
let v2550 = g_extension(p_t, "server", p_suffix);
let v2551 = v2550;
if (!rt_eq(v2551, "")) {
let v2553 = rt_concat("selfhost/channels", p_suffix);
let v2554 = rt_resource(v2553);
let v2555 = g_cat(v2551, "\n", v2554);
v2551 = v2555;
}
let v2556 = g_extension(p_t, "parallel", p_suffix);
let v2557 = g_extension(p_t, "redis", p_suffix);
let v2558 = rt_concat(v2556, v2557);
let v2559 = v2558;
let v2560 = g_extension(p_t, "download", p_suffix);
let v2561 = g_cat(v2549, v2559, v2560);
let v2562 = g_extension(p_t, "scheduler", p_suffix);
let v2563 = g_cat(v2561, v2551, v2562);
return v2563;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug) {
let v2566 = rt_dictionary();
let v2567 = v2566;
if (p_debug) {
rt_put(v2567, "debugFile", p_file);
}
rt_put(v2567, "counter", "0");
let v2569 = rt_eq(p_mode, "--web");
let v2570 = rt_eq(p_mode, "--c");
if (!v2570) {
v2570 = rt_eq(p_mode, "--native"); }
let v2571 = v2570;
if (v2571) {
rt_put(v2567, "native", "yes");
}
if (v2569) {
rt_put(v2567, "web", "yes");
}
rt_put(v2567, "nextToken", "5");
g_lex(v2567, p_file, p_source);
let v2574 = g_peek(v2567);
let v2575 = v2574;
let v2576 = !rt_eq(v2575, "");
if (v2576) {
v2576 = !rt_eq(v2575, "enum"); }
let v2577 = v2576;
if (v2577) {
v2577 = !rt_eq(v2575, "async"); }
let v2578 = v2577;
if (v2578) {
v2578 = !rt_eq(v2575, "fn"); }
let v2579 = v2578;
if (v2579) {
v2579 = !rt_eq(v2575, "mod"); }
let v2580 = v2579;
if (v2580) {
v2580 = !rt_eq(v2575, "struct"); }
let v2581 = v2580;
if (v2581) {
v2581 = !rt_eq(v2575, "interface"); }
let v2582 = v2581;
if (v2582) {
v2582 = !rt_eq(v2575, "impl"); }
if (v2582) {
rt_put(v2567, "0", "fn");
rt_put(v2567, "1", "main");
rt_put(v2567, "2", "(");
rt_put(v2567, "3", ")");
rt_put(v2567, "4", "{");
let v2584 = rt_lookup(v2567, "nextToken");
let v2585 = v2584;
let v2586 = rt_number(v2585);
let v2587 = rt_sub(v2586, 1n);
let v2588 = rt_digits(v2587);
let v2589 = v2588;
rt_put(v2567, v2589, "}");
let v2590 = rt_concat("@", v2585);
let v2591 = rt_concat("@", v2589);
let v2592 = rt_lookup(v2567, v2591);
rt_put(v2567, v2590, v2592);
let v2593 = rt_number(v2585);
let v2594 = rt_add(v2593, 1n);
let v2595 = rt_digits(v2594);
rt_put(v2567, "nextToken", v2595);
rt_put(v2567, "pos", "0");
}
g_library(v2567);
let v2596 = g_scan(v2567, p_file, "", 0n, false);
let v2597 = v2596;
let v2598 = g_standardLibrary(v2567, v2597);
let v2599 = v2598;
let v2600 = rt_lookup(v2567, "fn:main");
let v2601 = !rt_eq(v2600, "Unit");
if (!v2601) {
let v2602 = rt_lookup(v2567, "params:main");
v2601 = !rt_eq(v2602, ""); }
if (v2601) {
g_error(v2567, "expected fn main()");
}
let v2604 = 0n;
let v2605 = rt_digits(v2599);
rt_put(v2567, "count", v2605);
while (true) {
let v2606 = rt_lookup(v2567, "count");
let v2607 = rt_number(v2606);
if (!((v2604<v2607))) break;
let v2609 = rt_digits(v2604);
let v2610 = g_key("function", v2609);
let v2611 = rt_lookup(v2567, v2610);
let v2612 = v2611;
g_body(v2567, v2612);
let v2613 = rt_add(v2604, 1n);
v2604 = v2613;
}
let v2614 = "g_main();";
let v2615 = rt_lookup(v2567, "schedulerHost");
if (!rt_eq(v2615, "")) {
let v2617 = rt_concat(v2614, " rt_dispatch();");
v2614 = v2617;
}
if (v2571) {
let v2619 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v2614, " return 0; }");
g_emit(v2567, v2619);
let v2620 = rt_lookup(v2567, "types");
let v2621 = rt_lookup(v2567, "prototypes");
let v2622 = rt_concat(v2620, v2621);
let v2623 = v2622;
let v2624 = rt_resource("selfhost/runtime.c");
let v2625 = v2624;
let v2626 = rt_lookup(v2567, "io");
if (rt_eq(v2626, "yes")) {
let v2628 = rt_resource("selfhost/io.c");
let v2629 = g_cat(v2625, "\n", v2628);
v2625 = v2629;
}
let v2630 = rt_lookup(v2567, "serverHost");
let v2631 = !rt_eq(v2630, "");
if (!v2631) {
let v2632 = rt_lookup(v2567, "redisHost");
v2631 = !rt_eq(v2632, ""); }
if (v2631) {
let v2634 = rt_concat("#define GRAN_SERVER 1\n", v2625);
v2625 = v2634;
}
let v2635 = g_extensions(v2567, ".c");
let v2636 = rt_concat(v2625, v2635);
let v2637 = rt_finish(v2567);
let v2638 = rt_concat(v2623, v2637);
let v2639 = g_cat(v2636, "\n", v2638);
return v2639;
}
let v2640 = rt_resource("granlang/core.js");
let v2641 = rt_resource("selfhost/values.js");
let v2642 = g_cat(v2640, "\n", v2641);
let v2643 = v2642;
if (v2569) {
let v2645 = "";
if (!rt_eq(p_css, "")) {
let v2647 = rt_readText(p_css);
v2645 = v2647;
}
let v2648 = rt_lookup(v2567, "fn:update");
let v2649 = !rt_eq(v2648, "Unit");
if (!v2649) {
let v2650 = rt_lookup(v2567, "params:update");
v2649 = !rt_eq(v2650, "Str:Str:"); }
if (v2649) {
g_error(v2567, "web target requires fn update(action: String, value: String)");
}
let v2652 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v2653 = g_cat(v2652, v2645, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v2654 = v2653;
let v2655 = rt_resource("granlang/browser.js");
let v2656 = g_cat(v2643, "\n", v2655);
let v2657 = v2656;
let v2658 = g_cat(v2654, v2657, "\n");
let v2659 = rt_finish(v2567);
let v2660 = g_cat(v2658, v2659, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v2660;
}
let v2661 = rt_concat("reset(); ", v2614);
g_emit(v2567, v2661);
let v2662 = rt_resource("selfhost/node.js");
let v2663 = v2662;
if (p_debug) {
let v2665 = rt_resource("selfhost/debug.js");
let v2666 = g_cat(v2663, "\n", v2665);
v2663 = v2666;
}
let v2667 = rt_lookup(v2567, "io");
if (rt_eq(v2667, "yes")) {
let v2669 = rt_resource("selfhost/io.js");
let v2670 = g_cat(v2663, "\n", v2669);
v2663 = v2670;
}
let v2671 = g_cat("\"use strict\";\n", v2643, "\n");
let v2672 = g_extensions(v2567, ".js");
let v2673 = rt_concat(v2663, v2672);
let v2674 = rt_finish(v2567);
let v2675 = rt_concat("\n", v2674);
let v2676 = g_cat(v2671, v2673, v2675);
return v2676;
}
function g_main() {
let v2679 = rt_argument(1n);
let v2680 = v2679;
if (rt_eq(v2680, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v2682 = rt_eq(v2680, "--help");
if (!v2682) {
v2682 = rt_eq(v2680, ""); }
if (v2682) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native|--elf-x64-linux] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v2684 = !rt_eq(v2680, "build");
if (v2684) {
v2684 = !rt_eq(v2680, "check"); }
let v2685 = v2684;
if (v2685) {
v2685 = !rt_eq(v2680, "run"); }
let v2686 = v2685;
if (v2686) {
v2686 = !rt_eq(v2680, "debug"); }
if (v2686) {
rt_fail("expected build, check or run (use --help)");
}
let v2688 = "--js";
let v2689 = "";
let v2690 = "";
let v2691 = "";
let v2692 = false;
let v2693 = 2n;
while (true) {
let v2694 = rt_argument(v2693);
if (!(!rt_eq(v2694, ""))) break;
let v2696 = rt_argument(v2693);
let v2697 = v2696;
let v2698 = rt_eq(v2697, "--web");
if (!v2698) {
v2698 = rt_eq(v2697, "--js"); }
let v2699 = v2698;
if (!v2699) {
v2699 = rt_eq(v2697, "--native"); }
let v2700 = v2699;
if (!v2700) {
v2700 = rt_eq(v2697, "--c"); }
let v2701 = v2700;
if (!v2701) {
v2701 = rt_eq(v2697, "--elf-x64-linux"); }
if (v2701) {
v2688 = v2697;
}
else {
if (rt_eq(v2697, "--stdin")) {
v2692 = true;
}
else {
if (rt_eq(v2697, "-o")) {
let v2705 = rt_add(v2693, 1n);
v2693 = v2705;
let v2706 = rt_argument(v2693);
v2690 = v2706;
if (rt_eq(v2690, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2697, "--css")) {
let v2709 = rt_add(v2693, 1n);
v2693 = v2709;
let v2710 = rt_argument(v2693);
v2691 = v2710;
if (rt_eq(v2691, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2712 = rt_eq(v2689, "");
if (v2712) {
let v2713 = rt_byteAt(v2697, 0n);
v2712 = (v2713!=45n); }
if (v2712) {
v2689 = v2697;
}
else {
let v2716 = rt_concat("unexpected argument ", v2697);
rt_fail(v2716);
}
}
}
}
}
let v2717 = rt_add(v2693, 1n);
v2693 = v2717;
}
if (rt_eq(v2689, "")) {
rt_fail("missing source path");
}
let v2719 = !rt_eq(v2691, "");
if (v2719) {
v2719 = !rt_eq(v2688, "--web"); }
if (v2719) {
rt_fail("--css needs --web");
}
let v2721 = rt_eq(v2680, "build");
if (v2721) {
v2721 = rt_eq(v2690, ""); }
if (v2721) {
rt_fail("build requires -o OUTPUT");
}
let v2723 = !rt_eq(v2680, "build");
if (v2723) {
v2723 = !rt_eq(v2690, ""); }
if (v2723) {
rt_fail("-o requires build");
}
let v2725 = rt_eq(v2680, "run");
if (v2725) {
v2725 = !rt_eq(v2688, "--js"); }
if (v2725) {
rt_fail("run uses JS, use build for other targets");
}
let v2727 = rt_eq(v2680, "debug");
if (v2727) {
v2727 = !rt_eq(v2688, "--js"); }
if (v2727) {
rt_fail("debug uses JS");
}
let v2729 = "";
if (v2692) {
if (!rt_eq(v2680, "check")) {
rt_fail("--stdin requires check");
}
let v2732 = rt_dictionary();
let v2733 = v2732;
let v2734 = rt_hostRead(v2733, "", true);
v2729 = v2734;
let v2735 = rt_hasKey(v2733, "error");
if (v2735) {
let v2737 = rt_lookup(v2733, "error");
rt_fail(v2737);
}
}
else {
let v2739 = rt_readText(v2689);
v2729 = v2739;
}
let v2740 = g_compile(v2689, v2688, v2691, v2729, rt_eq(v2680, "debug"));
let v2741 = v2740;
if (rt_eq(v2688, "--elf-x64-linux")) {
module_fn_11(v2689, v2729, v2690);
return;
}
if (rt_eq(v2680, "check")) {
return;
}
let v2744 = rt_eq(v2680, "run");
if (!v2744) {
v2744 = rt_eq(v2680, "debug"); }
if (v2744) {
rt_executeJS(v2741);
return;
}
if (rt_eq(v2688, "--native")) {
rt_linkNative(v2690, v2741);
}
else {
rt_saveText(v2690, v2741);
}
}
reset(); g_main();
