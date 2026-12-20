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
function g_cat(p_a, p_b, p_c) {
let v3 = rt_concat(p_a, p_b);
let v4 = rt_concat(v3, p_c);
return v4;
}
function g_key(p_a, p_b) {
let v7 = g_cat(p_a, ":", p_b);
return v7;
}
function g_digit(p_b) {
let v10 = (p_b>=48n);
if (v10) {
v10 = (p_b<=57n); }
return v10;
}
function g_letter(p_b) {
let v13 = (p_b==95n);
if (!v13) {
let v14 = (p_b>=65n);
if (v14) {
v14 = (p_b<=90n); }
v13 = v14; }
let v15 = v13;
if (!v15) {
let v16 = (p_b>=97n);
if (v16) {
v16 = (p_b<=122n); }
v15 = v16; }
return v15;
}
function g_withinLimit(p_s, p_limit) {
let v19 = rt_bytes(p_s);
let v20 = (v19>1n);
if (v20) {
let v21 = rt_byteAt(p_s, 0n);
v20 = (v21==48n); }
if (v20) {
return false;
}
let v23 = rt_bytes(p_s);
let v24 = rt_bytes(p_limit);
if ((v23!=v24)) {
let v26 = rt_bytes(p_s);
let v27 = rt_bytes(p_limit);
return (v26<v27);
}
let v28 = 0n;
while (true) {
let v29 = rt_bytes(p_s);
if (!((v28<v29))) break;
let v31 = rt_byteAt(p_s, v28);
let v32 = rt_byteAt(p_limit, v28);
if ((v31!=v32)) {
let v34 = rt_byteAt(p_s, v28);
let v35 = rt_byteAt(p_limit, v28);
return (v34<v35);
}
let v36 = rt_add(v28, 1n);
v28 = v36;
}
return true;
}
function g_location(p_file, p_line, p_col) {
let v39 = rt_digits(p_line);
let v40 = g_key(p_file, v39);
let v41 = rt_digits(p_col);
let v42 = g_key(v40, v41);
return v42;
}
function g_lex(p_t, p_file, p_source) {
let v45 = 0n;
let v46 = rt_lookup(p_t, "nextToken");
if (!rt_eq(v46, "")) {
let v48 = rt_lookup(p_t, "nextToken");
let v49 = rt_number(v48);
v45 = v49;
}
let v50 = v45;
let v51 = 1n;
let v52 = 0n;
let v53 = 0n;
let v54 = rt_bytes(p_source);
let v55 = v54;
while (true) {
if (!((v53<v55))) break;
let v57 = rt_byteAt(p_source, v53);
let v58 = v57;
let v59 = v53;
let v60 = rt_add(v53, 1n);
v53 = v60;
if ((v58==10n)) {
let v62 = rt_add(v51, 1n);
v51 = v62;
v52 = v53;
}
else {
let v63 = (v58==47n);
if (v63) {
let v64 = rt_byteAt(p_source, v53);
v63 = (v64==47n); }
if (v63) {
while (true) {
let v66 = (v53<v55);
if (v66) {
let v67 = rt_byteAt(p_source, v53);
v66 = (v67!=10n); }
if (!(v66)) break;
let v69 = rt_add(v53, 1n);
v53 = v69;
}
}
else {
let v70 = (v58!=32n);
if (v70) {
v70 = (v58!=13n); }
let v71 = v70;
if (v71) {
v71 = (v58!=9n); }
if (v71) {
let v73 = rt_sub(v59, v52);
let v74 = rt_add(v73, 1n);
let v75 = g_location(p_file, v51, v74);
let v76 = v75;
let v77 = g_letter(v58);
if (v77) {
while (true) {
let v79 = rt_byteAt(p_source, v53);
let v80 = g_letter(v79);
let v81 = v80;
if (!v81) {
let v82 = rt_byteAt(p_source, v53);
let v83 = g_digit(v82);
v81 = v83; }
if (!(v81)) break;
let v85 = rt_add(v53, 1n);
v53 = v85;
}
}
else {
let v86 = g_digit(v58);
if (v86) {
while (true) {
let v88 = rt_byteAt(p_source, v53);
let v89 = g_digit(v88);
if (!(v89)) break;
let v91 = rt_add(v53, 1n);
v53 = v91;
}
let v92 = rt_cut(p_source, v59, v53);
let v93 = v92;
let v94 = rt_byteAt(p_source, v53);
let v95 = v94;
let v96 = (v95==46n);
if (!v96) {
v96 = (v95==101n); }
let v97 = v96;
if (!v97) {
v97 = (v95==69n); }
let v98 = v97;
if (!v98) {
v98 = (v95==102n); }
if (v98) {
let v100 = rt_bytes(v93);
let v101 = (v100>1n);
if (v101) {
v101 = (v58==48n); }
if (v101) {
let v103 = rt_concat(v76, ": leading zero");
rt_fail(v103);
}
if ((v95==46n)) {
let v105 = rt_add(v53, 1n);
v53 = v105;
let v106 = rt_byteAt(p_source, v53);
let v107 = g_digit(v106);
if ((!v107)) {
let v109 = rt_concat(v76, ": expected decimal digits");
rt_fail(v109);
}
while (true) {
let v110 = rt_byteAt(p_source, v53);
let v111 = g_digit(v110);
if (!(v111)) break;
let v113 = rt_add(v53, 1n);
v53 = v113;
}
}
let v114 = rt_byteAt(p_source, v53);
let v115 = (v114==101n);
if (!v115) {
let v116 = rt_byteAt(p_source, v53);
v115 = (v116==69n); }
if (v115) {
let v118 = rt_add(v53, 1n);
v53 = v118;
let v119 = rt_byteAt(p_source, v53);
let v120 = (v119==43n);
if (!v120) {
let v121 = rt_byteAt(p_source, v53);
v120 = (v121==45n); }
if (v120) {
let v123 = rt_add(v53, 1n);
v53 = v123;
}
let v124 = rt_byteAt(p_source, v53);
let v125 = g_digit(v124);
if ((!v125)) {
let v127 = rt_concat(v76, ": expected exponent digits");
rt_fail(v127);
}
while (true) {
let v128 = rt_byteAt(p_source, v53);
let v129 = g_digit(v128);
if (!(v129)) break;
let v131 = rt_add(v53, 1n);
v53 = v131;
}
}
let v132 = rt_cut(p_source, v59, v53);
let v133 = v132;
if ((v95==102n)) {
let v135 = rt_concat(v133, ".0");
v133 = v135;
}
let v136 = "F64";
let v137 = rt_byteAt(p_source, v53);
if ((v137==102n)) {
let v139 = rt_add(v53, 3n);
if ((v139>v55)) {
let v141 = rt_concat(v76, ": invalid float width");
rt_fail(v141);
}
let v142 = rt_add(v53, 3n);
let v143 = rt_cut(p_source, v53, v142);
let v144 = v143;
if (rt_eq(v144, "f32")) {
v136 = "F32";
}
else {
if (!rt_eq(v144, "f64")) {
let v147 = rt_concat(v76, ": invalid float width");
rt_fail(v147);
}
}
let v148 = rt_add(v53, 3n);
v53 = v148;
}
let v149 = rt_finiteLiteral(v133, rt_eq(v136, "F32"));
if ((!v149)) {
let v151 = rt_concat(v136, " literal");
let v152 = g_cat(v76, ": overflowing ", v151);
rt_fail(v152);
}
let v153 = rt_cut(p_source, v59, v53);
let v154 = v153;
let v155 = g_key("floatKind", v154);
rt_put(p_t, v155, v136);
let v156 = g_key("floatValue", v154);
rt_put(p_t, v156, v133);
}
else {
if ((v95==117n)) {
let v158 = rt_add(v53, 1n);
v53 = v158;
let v159 = rt_byteAt(p_source, v53);
if ((v159==56n)) {
let v161 = rt_add(v53, 1n);
v53 = v161;
let v162 = g_withinLimit(v93, "255");
if ((!v162)) {
let v164 = rt_concat(v76, ": invalid Byte literal");
rt_fail(v164);
}
}
else {
let v165 = g_withinLimit(v93, "18446744073709551615");
if ((!v165)) {
let v167 = rt_concat(v76, ": invalid UInt literal");
rt_fail(v167);
}
}
}
else {
let v168 = rt_integerLiteral(v93);
if ((!v168)) {
let v170 = rt_concat(v76, ": invalid or out-of-range Int literal");
rt_fail(v170);
}
}
}
}
else {
if ((v58==34n)) {
while (true) {
let v172 = (v53<v55);
if (v172) {
let v173 = rt_byteAt(p_source, v53);
v172 = (v173!=34n); }
if (!(v172)) break;
let v175 = rt_byteAt(p_source, v53);
let v176 = v175;
if ((v176<32n)) {
let v178 = rt_concat(v76, ": control character or newline in string");
rt_fail(v178);
}
if ((v176==92n)) {
let v180 = rt_add(v53, 1n);
v53 = v180;
let v181 = rt_byteAt(p_source, v53);
let v182 = v181;
let v183 = (v182!=92n);
if (v183) {
v183 = (v182!=34n); }
let v184 = v183;
if (v184) {
v184 = (v182!=110n); }
let v185 = v184;
if (v185) {
v185 = (v182!=114n); }
let v186 = v185;
if (v186) {
v186 = (v182!=116n); }
if (v186) {
let v188 = rt_concat(v76, ": unsupported escape");
rt_fail(v188);
}
}
let v189 = rt_add(v53, 1n);
v53 = v189;
}
if ((v53==v55)) {
let v191 = rt_concat(v76, ": unterminated string");
rt_fail(v191);
}
let v192 = rt_add(v53, 1n);
v53 = v192;
}
else {
let v194 = (v58>127n);
if (!v194) {
v194 = (v58==0n); }
if (v194) {
let v196 = rt_concat(v76, ": invalid character outside string");
rt_fail(v196);
}
let v197 = (v53<v55);
if (v197) {
let v198 = rt_byteAt(p_source, v53);
v197 = (v198<128n); }
if (v197) {
let v200 = rt_add(v53, 1n);
let v201 = rt_cut(p_source, v59, v200);
let v202 = v201;
let v203 = rt_eq(v202, "==");
if (!v203) {
v203 = rt_eq(v202, "!="); }
let v204 = v203;
if (!v204) {
v204 = rt_eq(v202, "<="); }
let v205 = v204;
if (!v205) {
v205 = rt_eq(v202, ">="); }
let v206 = v205;
if (!v206) {
v206 = rt_eq(v202, "->"); }
let v207 = v206;
if (!v207) {
v207 = rt_eq(v202, "=>"); }
let v208 = v207;
if (!v208) {
v208 = rt_eq(v202, "::"); }
let v209 = v208;
if (!v209) {
v209 = rt_eq(v202, "+="); }
let v210 = v209;
if (!v210) {
v210 = rt_eq(v202, "-="); }
let v211 = v210;
if (!v211) {
v211 = rt_eq(v202, "*="); }
let v212 = v211;
if (!v212) {
v212 = rt_eq(v202, "&&"); }
let v213 = v212;
if (!v213) {
v213 = rt_eq(v202, "||"); }
if (v213) {
let v215 = rt_add(v53, 1n);
v53 = v215;
}
}
}
}
}
let v216 = rt_cut(p_source, v59, v53);
let v217 = v216;
let v218 = rt_eq(v217, "::");
if (v218) {
v218 = (v45>v50); }
if (v218) {
let v220 = rt_sub(v45, 1n);
let v221 = rt_digits(v220);
let v222 = rt_lookup(p_t, v221);
let v223 = g_key("uses", v222);
rt_put(p_t, v223, "yes");
}
let v224 = rt_lookup(p_t, "debugFile");
if (rt_eq(v224, p_file)) {
let v226 = rt_digits(v45);
let v227 = g_key("line", v226);
let v228 = rt_digits(v51);
rt_put(p_t, v227, v228);
}
let v229 = rt_digits(v45);
rt_put(p_t, v229, v217);
let v230 = rt_digits(v45);
let v231 = rt_concat("@", v230);
rt_put(p_t, v231, v76);
let v232 = rt_add(v45, 1n);
v45 = v232;
}
}
}
}
let v233 = rt_digits(v45);
let v234 = rt_concat("@", v233);
let v235 = rt_sub(v53, v52);
let v236 = rt_add(v235, 1n);
let v237 = g_location(p_file, v51, v236);
rt_put(p_t, v234, v237);
let v238 = rt_digits(v50);
rt_put(p_t, "pos", v238);
let v239 = rt_add(v45, 1n);
let v240 = rt_digits(v239);
rt_put(p_t, "nextToken", v240);
}
function g_peek(p_t) {
let v243 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v243, "")) {
return "=";
}
let v245 = rt_lookup(p_t, "pos");
let v246 = rt_lookup(p_t, v245);
return v246;
}
function g_errorAt(p_t, p_token, p_message) {
let v249 = rt_concat("@", p_token);
let v250 = rt_lookup(p_t, v249);
let v251 = v250;
let v252 = rt_lookup(p_t, p_token);
let v253 = v252;
if (rt_eq(v253, "")) {
v253 = "end of file";
}
let v255 = g_cat(v251, ": ", p_message);
let v256 = g_cat(v255, ", found ", v253);
rt_fail(v256);
}
function g_error(p_t, p_message) {
let v259 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v259, "")) {
let v261 = rt_lookup(p_t, "pendingEquals");
let v262 = g_cat(v261, ": ", p_message);
rt_fail(v262);
}
let v263 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v263, p_message);
}
function g_take(p_t) {
let v266 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v266, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v268 = g_peek(p_t);
let v269 = v268;
if (rt_eq(v269, "")) {
g_error(p_t, "unexpected end of file");
}
let v271 = rt_lookup(p_t, "pos");
let v272 = rt_number(v271);
let v273 = rt_add(v272, 1n);
let v274 = rt_digits(v273);
rt_put(p_t, "pos", v274);
return v269;
}
function g_accept(p_t, p_word) {
let v277 = g_peek(p_t);
if (rt_eq(v277, p_word)) {
let v279 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v282 = g_accept(p_t, p_word);
if ((!v282)) {
let v284 = rt_concat("expected ", p_word);
g_error(p_t, v284);
}
}
function g_identifier(p_t) {
let v287 = g_peek(p_t);
let v288 = v287;
let v289 = rt_byteAt(v288, 0n);
let v290 = g_letter(v289);
let v291 = (!v290);
if (!v291) {
v291 = rt_eq(v288, "true"); }
let v292 = v291;
if (!v292) {
v292 = rt_eq(v288, "false"); }
let v293 = v292;
if (!v293) {
v293 = rt_eq(v288, "if"); }
let v294 = v293;
if (!v294) {
v294 = rt_eq(v288, "while"); }
let v295 = v294;
if (!v295) {
v295 = rt_eq(v288, "else"); }
let v296 = v295;
if (!v296) {
v296 = rt_eq(v288, "let"); }
let v297 = v296;
if (!v297) {
v297 = rt_eq(v288, "var"); }
let v298 = v297;
if (!v298) {
v298 = rt_eq(v288, "return"); }
let v299 = v298;
if (!v299) {
v299 = rt_eq(v288, "struct"); }
let v300 = v299;
if (!v300) {
v300 = rt_eq(v288, "fn"); }
let v301 = v300;
if (!v301) {
v301 = rt_eq(v288, "match"); }
if (v301) {
g_error(p_t, "expected identifier");
}
let v303 = g_take(p_t);
return v303;
}
function g_scalarInt(p_k) {
let v306 = rt_eq(p_k, "Int");
if (!v306) {
v306 = rt_eq(p_k, "UInt"); }
let v307 = v306;
if (!v307) {
v307 = rt_eq(p_k, "Byte"); }
return v307;
}
function g_floating(p_k) {
let v310 = rt_eq(p_k, "F32");
if (!v310) {
v310 = rt_eq(p_k, "F64"); }
return v310;
}
function g_closeType(p_t) {
let v313 = g_peek(p_t);
if (rt_eq(v313, ">=")) {
let v315 = rt_lookup(p_t, "pos");
let v316 = rt_concat("@", v315);
let v317 = rt_lookup(p_t, v316);
let v318 = v317;
let v319 = g_take(p_t);
rt_put(p_t, "pendingEquals", v318);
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
let v325 = rt_concat("Vec_", p_item);
let v326 = v325;
let v327 = g_key("element", v326);
rt_put(p_t, v327, p_item);
return v326;
}
function g_optionKind(p_t, p_item) {
let v330 = rt_concat("Opt_", p_item);
let v331 = v330;
let v332 = g_key("optional", v331);
let v333 = rt_lookup(p_t, v332);
if (rt_eq(v333, "")) {
let v335 = g_key("optional", v331);
rt_put(p_t, v335, p_item);
let v336 = g_native(p_t);
let v337 = v336;
if (v337) {
v337 = !rt_eq(p_item, "Generic"); }
if (v337) {
let v339 = g_typename(p_item);
let v340 = g_cat("typedef struct { Bool ok; ", v339, " val; } ");
let v341 = v340;
let v342 = g_typename(v331);
let v343 = g_cat(v341, v342, ";");
g_declareType(p_t, v343);
let v344 = g_traceField(p_item, "val");
let v345 = g_cat("if (v->ok) { ", v344, "}");
g_tracer(p_t, v331, v345);
}
}
return v331;
}
function g_kindOf(p_t) {
let v348 = g_identifier(p_t);
let v349 = v348;
let v350 = rt_lookup(p_t, "typeVar");
if (rt_eq(v349, v350)) {
let v352 = rt_lookup(p_t, "concrete");
return v352;
}
let v353 = rt_eq(v349, "String");
if (!v353) {
v353 = rt_eq(v349, "Text"); }
if (v353) {
return "Str";
}
if (rt_eq(v349, "Float")) {
return "F64";
}
let v356 = g_floating(v349);
if (v356) {
return v349;
}
if (rt_eq(v349, "Task")) {
g_requireToken(p_t, "<");
let v359 = "Unit";
let v360 = g_accept(p_t, "Unit");
if ((!v360)) {
let v362 = g_kindOf(p_t);
v359 = v362;
}
g_closeType(p_t);
let v363 = g_taskKind(p_t, v359);
return v363;
}
if (rt_eq(v349, "Result")) {
g_requireToken(p_t, "<");
let v365 = g_kindOf(p_t);
let v366 = v365;
let v367 = rt_eq(v366, "Generic");
if (!v367) {
let v368 = g_key("payload", v366);
let v369 = rt_lookup(p_t, v368);
v367 = !rt_eq(v369, ""); }
if (v367) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v371 = g_kindOf(p_t);
g_same(p_t, "Str", v371);
g_closeType(p_t);
let v372 = rt_concat("Res_", v366);
let v373 = v372;
let v374 = g_key("payload", v373);
let v375 = rt_lookup(p_t, v374);
if (rt_eq(v375, "")) {
let v377 = g_key("payload", v373);
rt_put(p_t, v377, v366);
let v378 = g_native(p_t);
if (v378) {
let v380 = g_typename(v366);
let v381 = g_cat("typedef struct { Bool ok; ", v380, " val; Str err; } ");
let v382 = v381;
let v383 = g_typename(v373);
let v384 = rt_concat(v383, ";");
let v385 = rt_concat(v382, v384);
g_declareType(p_t, v385);
let v386 = g_traceField(v366, "val");
let v387 = v386;
let v388 = g_cat("if (v->ok) { ", v387, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v373, v388);
}
}
return v373;
}
let v389 = rt_eq(v349, "List");
if (!v389) {
v389 = rt_eq(v349, "Option"); }
if (v389) {
g_requireToken(p_t, "<");
let v391 = g_kindOf(p_t);
let v392 = v391;
g_closeType(p_t);
if (rt_eq(v349, "Option")) {
let v394 = g_optionKind(p_t, v392);
return v394;
}
let v395 = g_listKind(p_t, v392);
return v395;
}
let v396 = g_key("enum", v349);
let v397 = rt_lookup(p_t, v396);
let v398 = !rt_eq(v397, "");
if (!v398) {
v398 = rt_eq(v349, "IntFn"); }
if (v398) {
return v349;
}
let v400 = g_scalarInt(v349);
let v401 = (!v400);
if (v401) {
v401 = !rt_eq(v349, "Bool"); }
let v402 = v401;
if (v402) {
v402 = !rt_eq(v349, "Str"); }
let v403 = v402;
if (v403) {
v403 = !rt_eq(v349, "Table"); }
let v404 = v403;
if (v404) {
let v405 = g_key("struct", v349);
let v406 = rt_lookup(p_t, v405);
v404 = rt_eq(v406, ""); }
if (v404) {
let v408 = rt_concat("unknown type ", v349);
g_error(p_t, v408);
}
return v349;
}
function g_parsingTemplate(p_t) {
let v411 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v411, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v414 = g_parsingTemplate(p_t);
let v415 = v414;
if (v415) {
let v416 = rt_eq(p_expected, "Generic");
if (!v416) {
v416 = rt_eq(p_actual, "Generic"); }
v415 = v416; }
if (v415) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v419 = rt_concat("expected ", p_expected);
let v420 = g_cat(v419, ", got ", p_actual);
g_error(p_t, v420);
}
}
function g_native(p_t) {
let v423 = rt_lookup(p_t, "native");
return rt_eq(v423, "yes");
}
function g_taskKind(p_t, p_k) {
let v426 = rt_lookup(p_t, "web");
if (rt_eq(v426, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v428 = rt_concat("Task_", p_k);
let v429 = v428;
let v430 = g_key("joined", v429);
rt_put(p_t, v430, p_k);
return v429;
}
function g_isTask(p_k) {
let v433 = rt_bytes(p_k);
let v434 = (v433>=5n);
if (v434) {
let v435 = rt_cut(p_k, 0n, 5n);
v434 = rt_eq(v435, "Task_"); }
return v434;
}
function g_inFrame(p_t) {
let v438 = g_native(p_t);
let v439 = v438;
if (v439) {
let v440 = rt_lookup(p_t, "suspends");
v439 = rt_eq(v440, "yes"); }
return v439;
}
function g_typename(p_k) {
let v443 = g_isTask(p_k);
if (v443) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v446 = rt_bytes(p_k);
let v447 = (v446>=4n);
if (v447) {
let v448 = rt_cut(p_k, 0n, 4n);
v447 = rt_eq(v448, "Vec_"); }
if (v447) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v451 = g_scalarInt(p_k);
let v452 = v451;
if (!v452) {
let v453 = g_floating(p_k);
v452 = v453; }
let v454 = v452;
if (!v454) {
v454 = rt_eq(p_k, "Ints"); }
let v455 = v454;
if (!v455) {
v455 = rt_eq(p_k, "Bool"); }
let v456 = v455;
if (!v456) {
v456 = rt_eq(p_k, "Str"); }
let v457 = v456;
if (!v457) {
v457 = rt_eq(p_k, "Table"); }
if (v457) {
return p_k;
}
let v459 = rt_concat("R_", p_k);
return v459;
}
function g_localSlot(p_t, p_k, p_id) {
let v462 = g_inFrame(p_t);
if ((!v462)) {
return p_id;
}
let v464 = g_typename(p_k);
let v465 = rt_concat(p_id, "; ");
let v466 = g_cat(v464, " ", v465);
let v467 = v466;
let v468 = rt_lookup(p_t, "slots");
let v469 = rt_concat(v468, v467);
rt_put(p_t, "slots", v469);
let v470 = rt_lookup(p_t, "traces");
let v471 = g_traceField(p_k, p_id);
let v472 = rt_concat(v470, v471);
rt_put(p_t, "traces", v472);
let v473 = rt_concat("f->", p_id);
return v473;
}
function g_declaration(p_t, p_k, p_id) {
let v476 = g_inFrame(p_t);
if (v476) {
return p_id;
}
let v478 = g_native(p_t);
if (v478) {
let v480 = g_typename(p_k);
let v481 = g_cat(v480, " ", p_id);
return v481;
}
let v482 = rt_concat("let ", p_id);
return v482;
}
function g_emit(p_t, p_line) {
let v485 = g_parsingTemplate(p_t);
if ((!v485)) {
let v487 = rt_concat(p_line, "\n");
rt_pushText(p_t, v487);
}
}
function g_managed(p_k) {
let v490 = !rt_eq(p_k, "Unit");
if (v490) {
let v491 = g_scalarInt(p_k);
v490 = (!v491); }
let v492 = v490;
if (v492) {
let v493 = g_floating(p_k);
v492 = (!v493); }
let v494 = v492;
if (v494) {
v494 = !rt_eq(p_k, "Bool"); }
return v494;
}
function g_traceField(p_k, p_field) {
let v497 = g_managed(p_k);
if ((!v497)) {
return "";
}
let v499 = g_typename(p_k);
let v500 = g_cat("rt_trace_", v499, "(&v->");
let v501 = g_cat(v500, p_field, "); ");
return v501;
}
function g_tracer(p_t, p_k, p_fields) {
let v504 = g_typename(p_k);
let v505 = v504;
let v506 = g_cat("static void rt_trace_", v505, "(void *p) { ");
let v507 = v506;
let v508 = g_cat(v507, v505, " *v = p; (void)v; ");
let v509 = g_cat(v508, p_fields, "}");
g_declareType(p_t, v509);
}
function g_root(p_t, p_k, p_id) {
let v512 = g_native(p_t);
let v513 = v512;
if (v513) {
let v514 = g_inFrame(p_t);
v513 = (!v514); }
let v515 = v513;
if (v515) {
let v516 = g_managed(p_k);
v515 = v516; }
if (v515) {
let v518 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v519 = g_typename(p_k);
let v520 = g_cat(v518, v519, ");");
g_emit(p_t, v520);
}
}
function g_saveRoots(p_t) {
let v523 = g_native(p_t);
if ((!v523)) {
return "";
}
let v525 = g_inFrame(p_t);
if (v525) {
g_emit(p_t, "rt_collect();");
return "";
}
let v527 = g_fresh(p_t);
let v528 = v527;
let v529 = g_cat("size_t ", v528, " = rt_checkpoint();");
g_emit(p_t, v529);
return v528;
}
function g_restoreRoots(p_t, p_id) {
let v532 = g_native(p_t);
let v533 = v532;
if (v533) {
let v534 = g_inFrame(p_t);
v533 = (!v534); }
if (v533) {
let v536 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v536);
}
}
function g_declareType(p_t, p_definition) {
let v539 = rt_lookup(p_t, "types");
let v540 = g_cat(v539, p_definition, "\n");
rt_put(p_t, "types", v540);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v543 = g_key("fn", p_name);
let v544 = rt_lookup(p_t, v543);
if (!rt_eq(v544, "")) {
let v546 = rt_concat("duplicate function ", p_name);
g_error(p_t, v546);
}
let v547 = g_key("fn", p_name);
rt_put(p_t, v547, p_result);
let v548 = g_key("params", p_name);
rt_put(p_t, v548, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v551 = g_key("builtin", p_name);
rt_put(p_t, v551, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v554 = g_key("uses", p_name);
let v555 = rt_lookup(p_t, v554);
let v556 = rt_eq(v555, "");
if (!v556) {
let v557 = g_key("module", p_name);
let v558 = rt_lookup(p_t, v557);
v556 = !rt_eq(v558, ""); }
let v559 = v556;
if (!v559) {
let v560 = g_key("struct", p_name);
let v561 = rt_lookup(p_t, v560);
v559 = !rt_eq(v561, ""); }
if (v559) {
return p_n;
}
let v563 = p_host;
if (v563) {
let v564 = rt_lookup(p_t, "web");
v563 = rt_eq(v564, "yes"); }
if (v563) {
let v566 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v566);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v568 = g_cat("selfhost/std/", p_name, ".gran");
let v569 = v568;
let v570 = rt_resource(v569);
g_lex(p_t, v569, v570);
let v571 = g_key("module", p_name);
rt_put(p_t, v571, "yes");
let v572 = rt_concat(p_name, "::");
let v573 = g_scan(p_t, v569, v572, p_n, false);
return v573;
}
function g_standardLibrary(p_t, p_start) {
let v576 = g_standard(p_t, "redis", p_start, true);
let v577 = v576;
let v578 = g_standard(p_t, "channel", v577, true);
v577 = v578;
let v579 = g_standard(p_t, "parallel", v577, true);
v577 = v579;
let v580 = g_standard(p_t, "desktop", v577, true);
v577 = v580;
let v581 = g_standard(p_t, "async_io", v577, true);
v577 = v581;
let v582 = g_standard(p_t, "ws", v577, true);
v577 = v582;
let v583 = g_standard(p_t, "http_stream", v577, true);
v577 = v583;
let v584 = g_standard(p_t, "server", v577, true);
v577 = v584;
let v585 = g_standard(p_t, "network", v577, true);
v577 = v585;
let v586 = g_standard(p_t, "sqlite", v577, true);
v577 = v586;
let v587 = g_standard(p_t, "streams", v577, true);
v577 = v587;
let v588 = g_standard(p_t, "json", v577, false);
v577 = v588;
let v589 = g_standard(p_t, "csv", v577, false);
v577 = v589;
let v590 = g_standard(p_t, "http", v577, true);
v577 = v590;
let v591 = g_standard(p_t, "files", v577, true);
v577 = v591;
let v592 = g_standard(p_t, "console", v577, true);
v577 = v592;
let v593 = g_standard(p_t, "lists", v577, false);
v577 = v593;
let v594 = g_standard(p_t, "numbers", v577, false);
v577 = v594;
let v595 = g_standard(p_t, "algorithms", v577, false);
v577 = v595;
let v596 = g_standard(p_t, "structures", v577, false);
v577 = v596;
let v597 = g_standard(p_t, "graphs", v577, false);
v577 = v597;
let v598 = g_standard(p_t, "strings", v577, false);
return v598;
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
let v601 = rt_lookup(p_t, "web");
if (rt_eq(v601, "yes")) {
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
g_builtin(p_t, "argument", "Str", "Int:");
g_builtin(p_t, "resource", "Str", "Str:");
g_builtin(p_t, "linkNative", "Unit", "Str:Str:");
g_builtin(p_t, "executeJS", "Unit", "Str:");
}
}
function g_typeNameAvailable(p_t, p_name) {
let v606 = g_key("struct", p_name);
let v607 = rt_lookup(p_t, v606);
let v608 = !rt_eq(v607, "");
if (!v608) {
let v609 = g_key("enum", p_name);
let v610 = rt_lookup(p_t, v609);
v608 = !rt_eq(v610, ""); }
let v611 = v608;
if (!v611) {
let v612 = g_key("module", p_name);
let v613 = rt_lookup(p_t, v612);
v611 = !rt_eq(v613, ""); }
if (v611) {
g_error(p_t, "duplicate type name");
}
let v615 = rt_eq(p_name, "Option");
if (!v615) {
v615 = rt_eq(p_name, "IntFn"); }
let v616 = v615;
if (!v616) {
v616 = rt_eq(p_name, "Some"); }
let v617 = v616;
if (!v617) {
v617 = rt_eq(p_name, "None"); }
let v618 = v617;
if (!v618) {
let v619 = rt_bytes(p_name);
let v620 = (v619>=4n);
if (v620) {
let v621 = rt_cut(p_name, 0n, 4n);
let v622 = rt_eq(v621, "Vec_");
if (!v622) {
let v623 = rt_cut(p_name, 0n, 4n);
v622 = rt_eq(v623, "Opt_"); }
v620 = v622; }
v618 = v620; }
if (v618) {
g_error(p_t, "reserved type name");
}
let v625 = rt_eq(p_name, "Task");
if (!v625) {
let v626 = g_isTask(p_name);
v625 = v626; }
let v627 = v625;
if (!v627) {
v627 = rt_eq(p_name, "Generic"); }
let v628 = v627;
if (!v628) {
v628 = rt_eq(p_name, "Result"); }
let v629 = v628;
if (!v629) {
v629 = rt_eq(p_name, "Ok"); }
let v630 = v629;
if (!v630) {
v630 = rt_eq(p_name, "Err"); }
let v631 = v630;
if (!v631) {
let v632 = rt_bytes(p_name);
let v633 = (v632>=4n);
if (v633) {
let v634 = rt_cut(p_name, 0n, 4n);
v633 = rt_eq(v634, "Res_"); }
v631 = v633; }
let v635 = v631;
if (!v635) {
let v636 = g_floating(p_name);
v635 = v636; }
let v637 = v635;
if (!v637) {
v637 = rt_eq(p_name, "Float"); }
let v638 = v637;
if (!v638) {
let v639 = g_scalarInt(p_name);
v638 = v639; }
let v640 = v638;
if (!v640) {
v640 = rt_eq(p_name, "Ints"); }
let v641 = v640;
if (!v641) {
v641 = rt_eq(p_name, "List"); }
let v642 = v641;
if (!v642) {
v642 = rt_eq(p_name, "Str"); }
let v643 = v642;
if (!v643) {
v643 = rt_eq(p_name, "Bool"); }
let v644 = v643;
if (!v644) {
v644 = rt_eq(p_name, "Table"); }
let v645 = v644;
if (!v645) {
v645 = rt_eq(p_name, "Text"); }
let v646 = v645;
if (!v646) {
v646 = rt_eq(p_name, "String"); }
let v647 = v646;
if (!v647) {
v647 = rt_eq(p_name, "Unit"); }
if (v647) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v651 = g_identifier(p_t);
let v652 = v651;
g_typeNameAvailable(p_t, v652);
g_requireToken(p_t, "{");
let v653 = 0n;
let v654 = true;
while (true) {
let v655 = v654;
if (v655) {
let v656 = g_peek(p_t);
v655 = !rt_eq(v656, "}"); }
if (!(v655)) break;
let v658 = g_identifier(p_t);
let v659 = g_cat(v652, "::", v658);
let v660 = g_key("case", v659);
let v661 = v660;
let v662 = rt_hasKey(p_t, v661);
if (v662) {
g_error(p_t, "duplicate enum variant");
}
let v664 = rt_digits(v653);
rt_put(p_t, v661, v664);
let v665 = rt_add(v653, 1n);
v653 = v665;
let v666 = g_accept(p_t, ",");
v654 = v666;
}
g_requireToken(p_t, "}");
if ((v653==0n)) {
g_error(p_t, "empty enum");
}
let v668 = g_key("enum", v652);
let v669 = rt_digits(v653);
rt_put(p_t, v668, v669);
let v670 = g_native(p_t);
if (v670) {
let v672 = g_typename(v652);
let v673 = g_cat("typedef Int ", v672, ";");
g_declareType(p_t, v673);
g_tracer(p_t, v652, "");
}
}
function g_record(p_t) {
let v676 = g_identifier(p_t);
let v677 = v676;
g_typeNameAvailable(p_t, v677);
g_requireToken(p_t, "{");
let v678 = "";
let v679 = "";
let v680 = "";
let v681 = "";
let v682 = true;
while (true) {
let v683 = v682;
if (v683) {
let v684 = g_peek(p_t);
v683 = !rt_eq(v684, "}"); }
if (!(v683)) break;
let v686 = g_identifier(p_t);
let v687 = v686;
g_requireToken(p_t, ":");
let v688 = g_kindOf(p_t);
let v689 = v688;
let v690 = g_key("field", v677);
let v691 = g_key(v690, v687);
let v692 = v691;
let v693 = rt_lookup(p_t, v692);
if (!rt_eq(v693, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v692, v689);
let v695 = g_cat(v678, v689, ":");
v678 = v695;
let v696 = rt_concat("m_", v687);
let v697 = g_declaration(p_t, v689, v696);
let v698 = g_cat(v679, v697, "; ");
v679 = v698;
let v699 = g_native(p_t);
if (v699) {
let v701 = rt_concat("m_", v687);
let v702 = g_traceField(v689, v701);
let v703 = rt_concat(v680, v702);
v680 = v703;
}
if (!rt_eq(v681, "")) {
let v705 = rt_concat(v681, ",");
v681 = v705;
}
let v706 = g_cat(v681, "m_", v687);
v681 = v706;
let v707 = g_accept(p_t, ",");
v682 = v707;
}
g_requireToken(p_t, "}");
if (rt_eq(v678, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v677, v677, v678);
let v709 = g_key("struct", v677);
rt_put(p_t, v709, "yes");
let v710 = g_native(p_t);
if (v710) {
let v712 = g_cat("typedef struct { ", v679, "} R_");
let v713 = g_cat(v712, v677, ";");
g_declareType(p_t, v713);
g_tracer(p_t, v677, v680);
}
else {
let v715 = g_cat("function g_", v677, "(");
let v716 = g_cat("){return {", v681, "};}");
let v717 = g_cat(v715, v681, v716);
g_emit(p_t, v717);
}
}
function g_signature(p_t, p_name) {
let v720 = g_key("fn", p_name);
let v721 = rt_lookup(p_t, v720);
if (!rt_eq(v721, "")) {
let v723 = rt_concat("duplicate function ", p_name);
g_error(p_t, v723);
}
g_requireToken(p_t, "(");
let v724 = "";
let v725 = "";
let v726 = 0n;
let v727 = g_accept(p_t, ")");
if ((!v727)) {
let v729 = true;
while (true) {
if (!(v729)) break;
let v731 = g_identifier(p_t);
let v732 = v731;
let v733 = g_key("parameter", p_name);
let v734 = g_key(v733, v732);
let v735 = v734;
let v736 = rt_lookup(p_t, v735);
if (!rt_eq(v736, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v738 = g_kindOf(p_t);
let v739 = v738;
rt_put(p_t, v735, v739);
let v740 = g_key("param", p_name);
let v741 = rt_digits(v726);
let v742 = g_key(v740, v741);
rt_put(p_t, v742, v732);
let v743 = rt_add(v726, 1n);
v726 = v743;
let v744 = g_cat(v724, v739, ":");
v724 = v744;
if (!rt_eq(v725, "")) {
let v746 = rt_concat(v725, ", ");
v725 = v746;
}
let v747 = g_native(p_t);
if (v747) {
let v749 = g_typename(v739);
let v750 = g_cat(v725, v749, " ");
v725 = v750;
}
let v751 = g_cat(v725, "p_", v732);
v725 = v751;
let v752 = g_accept(p_t, ",");
v729 = v752;
}
g_requireToken(p_t, ")");
}
let v753 = "Unit";
let v754 = g_accept(p_t, "->");
if (v754) {
let v756 = g_kindOf(p_t);
v753 = v756;
}
g_registerFn(p_t, p_name, v753, v724);
let v757 = g_key("arity", p_name);
let v758 = rt_digits(v726);
rt_put(p_t, v757, v758);
let v759 = "function";
let v760 = g_native(p_t);
if (v760) {
let v762 = g_typename(v753);
v759 = v762;
let v763 = g_key("async", p_name);
let v764 = rt_lookup(p_t, v763);
if (!rt_eq(v764, "")) {
v759 = "Future";
}
if (rt_eq(v725, "")) {
v725 = "void";
}
}
let v767 = g_key("symbol", p_name);
let v768 = rt_lookup(p_t, v767);
let v769 = g_cat(v759, " ", v768);
let v770 = rt_concat(v725, ")");
let v771 = g_cat(v769, "(", v770);
return v771;
}
function g_sibling(p_file, p_name) {
let v774 = rt_bytes(p_file);
let v775 = v774;
while (true) {
let v776 = (v775>0n);
if (v776) {
let v777 = rt_sub(v775, 1n);
let v778 = rt_byteAt(p_file, v777);
v776 = (v778!=47n); }
let v779 = v776;
if (v779) {
let v780 = rt_sub(v775, 1n);
let v781 = rt_byteAt(p_file, v780);
v779 = (v781!=92n); }
if (!(v779)) break;
let v783 = rt_sub(v775, 1n);
v775 = v783;
}
let v784 = rt_cut(p_file, 0n, v775);
let v785 = g_cat(v784, p_name, ".gran");
return v785;
}
function g_interfaceDecl(p_t) {
let v788 = g_identifier(p_t);
let v789 = v788;
let v790 = g_key("interface", v789);
let v791 = v790;
let v792 = rt_lookup(p_t, v791);
if (!rt_eq(v792, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v794 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v795 = g_accept(p_t, "}");
if (!((!v795))) break;
g_requireToken(p_t, "fn");
let v797 = g_identifier(p_t);
let v798 = v797;
let v799 = g_key(v791, v798);
let v800 = v799;
let v801 = g_signature(p_t, v800);
let v802 = g_key("param", v800);
let v803 = g_key(v802, "0");
let v804 = rt_lookup(p_t, v803);
let v805 = !rt_eq(v804, "self");
if (!v805) {
let v806 = g_key("parameter", v800);
let v807 = g_key(v806, "self");
let v808 = rt_lookup(p_t, v807);
v805 = !rt_eq(v808, "Generic"); }
if (v805) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v810 = rt_digits(v794);
let v811 = g_key(v791, v810);
rt_put(p_t, v811, v798);
let v812 = rt_add(v794, 1n);
v794 = v812;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v794==0n)) {
g_error(p_t, "empty interface");
}
let v814 = rt_digits(v794);
rt_put(p_t, v791, v814);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v820 = g_key("param", p_name);
let v821 = rt_digits(p_i);
let v822 = g_key(v820, v821);
let v823 = rt_lookup(p_t, v822);
let v824 = v823;
let v825 = g_key("parameter", p_name);
let v826 = g_key(v825, v824);
let v827 = rt_lookup(p_t, v826);
return v827;
}
function g_implementation(p_t, p_file, p_index) {
let v830 = g_identifier(p_t);
let v831 = v830;
let v832 = g_key("interface", v831);
let v833 = v832;
let v834 = rt_lookup(p_t, v833);
if (rt_eq(v834, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v836 = g_identifier(p_t);
let v837 = v836;
let v838 = g_key("struct", v837);
let v839 = rt_lookup(p_t, v838);
if (rt_eq(v839, "")) {
g_error(p_t, "impl requires a record");
}
let v841 = g_key("impl", v831);
let v842 = g_key(v841, v837);
let v843 = v842;
let v844 = rt_lookup(p_t, v843);
if (!rt_eq(v844, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v846 = rt_concat(v837, "::");
let v847 = v846;
g_requireToken(p_t, "{");
let v848 = g_scan(p_t, p_file, v847, p_index, true);
let v849 = v848;
g_requireToken(p_t, "}");
let v850 = rt_lookup(p_t, v833);
let v851 = rt_number(v850);
let v852 = v851;
let v853 = rt_sub(v849, p_index);
if ((v853!=v852)) {
g_error(p_t, "wrong method count");
}
let v855 = rt_dictionary();
let v856 = v855;
let v857 = p_index;
while (true) {
if (!((v857<v849))) break;
let v859 = rt_digits(v857);
let v860 = g_key("function", v859);
let v861 = rt_lookup(p_t, v860);
let v862 = v861;
rt_put(v856, v862, "yes");
let v863 = rt_add(v857, 1n);
v857 = v863;
}
let v864 = 0n;
while (true) {
if (!((v864<v852))) break;
let v866 = rt_digits(v864);
let v867 = g_key(v833, v866);
let v868 = rt_lookup(p_t, v867);
let v869 = v868;
let v870 = g_key(v833, v869);
let v871 = v870;
let v872 = rt_concat(v847, v869);
let v873 = v872;
let v874 = rt_lookup(v856, v873);
if (rt_eq(v874, "")) {
let v876 = rt_concat("missing interface method ", v873);
g_error(p_t, v876);
}
let v877 = g_key("generic", v873);
let v878 = rt_lookup(p_t, v877);
if (!rt_eq(v878, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v880 = g_key("arity", v871);
let v881 = rt_lookup(p_t, v880);
let v882 = v881;
let v883 = g_key("arity", v873);
let v884 = rt_lookup(p_t, v883);
if (!rt_eq(v884, v882)) {
let v886 = rt_concat("wrong parameter count for ", v873);
g_error(p_t, v886);
}
let v887 = 0n;
while (true) {
let v888 = rt_number(v882);
if (!((v887<v888))) break;
let v890 = g_parameterKind(p_t, v871, v887);
let v891 = g_concreteSelf(v890, v837);
let v892 = g_parameterKind(p_t, v873, v887);
g_same(p_t, v891, v892);
let v893 = rt_add(v887, 1n);
v887 = v893;
}
let v894 = g_key("fn", v871);
let v895 = rt_lookup(p_t, v894);
let v896 = g_concreteSelf(v895, v837);
let v897 = g_key("fn", v873);
let v898 = rt_lookup(p_t, v897);
g_same(p_t, v896, v898);
let v899 = rt_add(v864, 1n);
v864 = v899;
}
rt_put(p_t, v843, "yes");
return v849;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v902 = p_index;
while (true) {
let v903 = g_peek(p_t);
let v904 = !rt_eq(v903, "");
if (v904) {
let v905 = p_inlineBody;
if (v905) {
let v906 = g_peek(p_t);
v905 = rt_eq(v906, "}"); }
v904 = (!v905); }
if (!(v904)) break;
let v908 = rt_eq(p_space, "");
if (v908) {
let v909 = g_accept(p_t, "interface");
v908 = v909; }
if (v908) {
g_interfaceDecl(p_t);
}
else {
let v911 = rt_eq(p_space, "");
if (v911) {
let v912 = g_accept(p_t, "impl");
v911 = v912; }
if (v911) {
let v914 = g_implementation(p_t, p_file, v902);
v902 = v914;
}
else {
let v915 = g_accept(p_t, "mod");
if (v915) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v918 = g_identifier(p_t);
let v919 = v918;
let v920 = g_key("module", v919);
let v921 = rt_lookup(p_t, v920);
if (!rt_eq(v921, "")) {
g_error(p_t, "duplicate module");
}
let v923 = g_key("module", v919);
rt_put(p_t, v923, "yes");
let v924 = rt_concat(v919, "::");
let v925 = v924;
let v926 = g_accept(p_t, ";");
if (v926) {
let v928 = rt_lookup(p_t, "pos");
let v929 = v928;
let v930 = g_sibling(p_file, v919);
let v931 = v930;
if (rt_eq(p_file, v931)) {
g_error(p_t, "cannot import current file");
}
let v933 = rt_readText(v931);
g_lex(p_t, v931, v933);
let v934 = g_scan(p_t, v931, v925, v902, false);
v902 = v934;
rt_put(p_t, "pos", v929);
}
else {
g_requireToken(p_t, "{");
let v936 = g_scan(p_t, p_file, v925, v902, true);
v902 = v936;
g_requireToken(p_t, "}");
}
}
else {
let v937 = rt_eq(p_space, "");
if (v937) {
let v938 = g_accept(p_t, "enum");
v937 = v938; }
if (v937) {
g_enumeration(p_t);
}
else {
let v940 = g_accept(p_t, "struct");
if (v940) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v944 = g_accept(p_t, "async");
let v945 = v944;
g_requireToken(p_t, "fn");
let v946 = g_identifier(p_t);
let v947 = rt_concat(p_space, v946);
let v948 = v947;
if (v945) {
let v950 = rt_lookup(p_t, "web");
if (rt_eq(v950, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v952 = g_key("async", v948);
rt_put(p_t, v952, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v953 = rt_eq(v948, "Some");
if (!v953) {
v953 = rt_eq(v948, "None"); }
let v954 = v953;
if (!v954) {
v954 = rt_eq(v948, "print"); }
let v955 = v954;
if (!v955) {
v955 = rt_eq(v948, "Ok"); }
let v956 = v955;
if (!v956) {
v956 = rt_eq(v948, "Err"); }
if (v956) {
g_error(p_t, "reserved function name");
}
let v958 = rt_digits(v902);
let v959 = rt_concat("module_fn_", v958);
let v960 = v959;
if (rt_eq(p_space, "")) {
let v962 = rt_concat("g_", v948);
v960 = v962;
}
let v963 = g_key("symbol", v948);
rt_put(p_t, v963, v960);
let v964 = g_key("space", v948);
rt_put(p_t, v964, p_space);
let v965 = g_accept(p_t, "<");
let v966 = v965;
if (v966) {
let v968 = g_identifier(p_t);
let v969 = v968;
rt_put(p_t, "typeVar", v969);
rt_put(p_t, "concrete", "Generic");
let v970 = g_key("generic", v948);
rt_put(p_t, v970, v969);
let v971 = g_accept(p_t, ":");
if (v971) {
let v973 = g_identifier(p_t);
let v974 = v973;
let v975 = g_key("interface", v974);
let v976 = rt_lookup(p_t, v975);
if (rt_eq(v976, "")) {
g_error(p_t, "unknown interface bound");
}
let v978 = g_key("constraint", v948);
rt_put(p_t, v978, v974);
}
g_requireToken(p_t, ">");
let v979 = g_key("template", v948);
let v980 = rt_lookup(p_t, "pos");
rt_put(p_t, v979, v980);
}
let v981 = g_signature(p_t, v948);
let v982 = v981;
rt_put(p_t, "typeVar", "");
if (v966) {
let v984 = g_key("param", v948);
let v985 = g_key(v984, "0");
let v986 = rt_lookup(p_t, v985);
let v987 = v986;
let v988 = g_key("parameter", v948);
let v989 = g_key(v988, v987);
let v990 = rt_lookup(p_t, v989);
if (!rt_eq(v990, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v992 = rt_digits(v902);
let v993 = g_key("function", v992);
rt_put(p_t, v993, v948);
let v994 = g_key("header", v948);
rt_put(p_t, v994, v982);
let v995 = g_key("body", v948);
let v996 = rt_lookup(p_t, "pos");
rt_put(p_t, v995, v996);
let v997 = g_native(p_t);
let v998 = v997;
if (v998) {
v998 = (!v966); }
if (v998) {
let v1000 = rt_lookup(p_t, "prototypes");
let v1001 = g_cat(v1000, v982, ";\n");
rt_put(p_t, "prototypes", v1001);
}
let v1002 = rt_add(v902, 1n);
v902 = v1002;
g_requireToken(p_t, "{");
let v1003 = 1n;
while (true) {
if (!((v1003>0n))) break;
let v1005 = g_take(p_t);
let v1006 = v1005;
if (rt_eq(v1006, "{")) {
let v1008 = rt_add(v1003, 1n);
v1003 = v1008;
}
if (rt_eq(v1006, "}")) {
let v1010 = rt_sub(v1003, 1n);
v1003 = v1010;
}
}
}
}
}
}
}
}
return v902;
}
function g_fresh(p_t) {
let v1013 = rt_lookup(p_t, "counter");
let v1014 = rt_number(v1013);
let v1015 = rt_add(v1014, 1n);
let v1016 = rt_digits(v1015);
let v1017 = v1016;
rt_put(p_t, "counter", v1017);
let v1018 = rt_concat("v", v1017);
return v1018;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1021 = rt_lookup(p_t, "scope");
let v1022 = g_key(v1021, p_name);
let v1023 = v1022;
let v1024 = rt_lookup(p_t, v1023);
if (!rt_eq(v1024, "")) {
let v1026 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1026);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1023, p_code);
let v1028 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v1028, "")) {
let v1030 = rt_lookup(p_t, "scope");
let v1031 = g_key("visible", v1030);
let v1032 = v1031;
let v1033 = rt_lookup(p_t, v1032);
let v1034 = g_cat("[\"", p_name, "\"]:");
let v1035 = rt_concat(p_code, ",");
let v1036 = g_cat(v1033, v1034, v1035);
rt_put(p_t, v1032, v1036);
}
let v1037 = g_key("kind", p_code);
rt_put(p_t, v1037, p_k);
if (p_mutable) {
let v1039 = g_key("mut", p_code);
rt_put(p_t, v1039, "yes");
}
}
function g_findBinding(p_t, p_name) {
let v1042 = rt_lookup(p_t, "scope");
let v1043 = v1042;
while (true) {
if (!(!rt_eq(v1043, ""))) break;
let v1045 = g_key(v1043, p_name);
let v1046 = rt_lookup(p_t, v1045);
let v1047 = v1046;
if (!rt_eq(v1047, "")) {
return v1047;
}
let v1049 = g_key("parent", v1043);
let v1050 = rt_lookup(p_t, v1049);
v1043 = v1050;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v1053 = g_findBinding(p_t, p_name);
let v1054 = v1053;
if (rt_eq(v1054, "")) {
let v1056 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v1056);
}
let v1057 = g_key("kind", v1054);
let v1058 = rt_lookup(p_t, v1057);
let v1059 = v1058;
let v1060 = rt_lookup(p_t, "lambda");
let v1061 = !rt_eq(v1060, "");
if (v1061) {
v1061 = !rt_eq(v1054, "arg"); }
if (v1061) {
g_same(p_t, "Int", v1059);
let v1063 = rt_lookup(p_t, "captureCount");
let v1064 = v1063;
let v1065 = rt_lookup(p_t, "captures");
let v1066 = g_cat(v1065, ",", v1054);
rt_put(p_t, "captures", v1066);
let v1067 = rt_number(v1064);
let v1068 = rt_add(v1067, 1n);
let v1069 = rt_digits(v1068);
rt_put(p_t, "captureCount", v1069);
let v1070 = g_cat("env[", v1064, "]");
let v1071 = g_Expr(v1059, v1070);
return v1071;
}
let v1072 = g_Expr(v1059, v1054);
return v1072;
}
function g_storeTemp(p_t, p_k, p_code) {
let v1075 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1075, "")) {
let v1077 = g_Expr(p_k, p_code);
return v1077;
}
if (rt_eq(p_k, "Unit")) {
let v1079 = rt_concat(p_code, ";");
g_emit(p_t, v1079);
let v1080 = g_Expr("Unit", "");
return v1080;
}
let v1081 = g_fresh(p_t);
let v1082 = g_localSlot(p_t, p_k, v1081);
let v1083 = v1082;
let v1084 = g_declaration(p_t, p_k, v1083);
let v1085 = rt_concat(p_code, ";");
let v1086 = g_cat(v1084, " = ", v1085);
g_emit(p_t, v1086);
g_root(p_t, p_k, v1083);
let v1087 = g_Expr(p_k, v1083);
return v1087;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v1090 = g_native(p_t);
if (v1090) {
let v1092 = g_typename(p_k);
let v1093 = g_cat("(", v1092, "){");
let v1094 = v1093;
if (p_ok) {
let v1096 = rt_concat(v1094, ".ok=true,.val=");
let v1097 = g_cat(v1096, p_value, "}");
return v1097;
}
let v1098 = rt_concat(v1094, ".ok=false,.err=");
let v1099 = g_cat(v1098, p_value, "}");
return v1099;
}
if (p_ok) {
let v1101 = g_cat("({ok:true,val:", p_value, "})");
return v1101;
}
let v1102 = g_cat("({ok:false,err:", p_value, "})");
return v1102;
}
function g_specialize(p_t, p_name, p_k) {
let v1105 = g_key("generic", p_name);
let v1106 = rt_lookup(p_t, v1105);
let v1107 = v1106;
if (rt_eq(v1107, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v1110 = g_key("constraint", p_name);
let v1111 = rt_lookup(p_t, v1110);
let v1112 = v1111;
let v1113 = !rt_eq(v1112, "");
if (v1113) {
let v1114 = g_key("impl", v1112);
let v1115 = g_key(v1114, p_k);
let v1116 = rt_lookup(p_t, v1115);
v1113 = rt_eq(v1116, ""); }
if (v1113) {
let v1118 = g_cat(p_k, " does not implement ", v1112);
g_error(p_t, v1118);
}
let v1119 = g_key(p_name, p_k);
let v1120 = v1119;
let v1121 = g_key("fn", v1120);
let v1122 = rt_lookup(p_t, v1121);
if (!rt_eq(v1122, "")) {
return v1120;
}
let v1124 = rt_lookup(p_t, "count");
let v1125 = v1124;
let v1126 = rt_lookup(p_t, "pos");
let v1127 = v1126;
let v1128 = rt_lookup(p_t, "typeVar");
let v1129 = v1128;
let v1130 = rt_lookup(p_t, "concrete");
let v1131 = v1130;
rt_put(p_t, "typeVar", v1107);
rt_put(p_t, "concrete", p_k);
let v1132 = g_key("template", p_name);
let v1133 = rt_lookup(p_t, v1132);
rt_put(p_t, "pos", v1133);
let v1134 = g_key("symbol", v1120);
let v1135 = rt_concat("instance_", v1125);
rt_put(p_t, v1134, v1135);
let v1136 = g_key("async", v1120);
let v1137 = g_key("async", p_name);
let v1138 = rt_lookup(p_t, v1137);
rt_put(p_t, v1136, v1138);
let v1139 = g_signature(p_t, v1120);
let v1140 = v1139;
let v1141 = g_key("function", v1125);
rt_put(p_t, v1141, v1120);
let v1142 = g_key("header", v1120);
rt_put(p_t, v1142, v1140);
let v1143 = g_key("body", v1120);
let v1144 = rt_lookup(p_t, "pos");
rt_put(p_t, v1143, v1144);
let v1145 = g_key("space", v1120);
let v1146 = g_key("space", p_name);
let v1147 = rt_lookup(p_t, v1146);
rt_put(p_t, v1145, v1147);
let v1148 = g_key("substitution", v1120);
rt_put(p_t, v1148, v1107);
let v1149 = g_key("actual", v1120);
rt_put(p_t, v1149, p_k);
let v1150 = rt_number(v1125);
let v1151 = rt_add(v1150, 1n);
let v1152 = rt_digits(v1151);
rt_put(p_t, "count", v1152);
let v1153 = g_native(p_t);
if (v1153) {
let v1155 = rt_lookup(p_t, "prototypes");
let v1156 = g_cat(v1155, v1140, ";\n");
rt_put(p_t, "prototypes", v1156);
}
rt_put(p_t, "typeVar", v1129);
rt_put(p_t, "concrete", v1131);
rt_put(p_t, "pos", v1127);
return v1120;
}
function g_showTypes(p_types) {
let v1159 = rt_dictionary();
let v1160 = v1159;
let v1161 = 0n;
let v1162 = 0n;
while (true) {
let v1163 = rt_bytes(p_types);
if (!((v1162<v1163))) break;
let v1165 = rt_byteAt(p_types, v1162);
if ((v1165==58n)) {
if ((v1161!=0n)) {
rt_pushText(v1160, ", ");
}
let v1168 = rt_cut(p_types, v1161, v1162);
rt_pushText(v1160, v1168);
let v1169 = rt_add(v1162, 1n);
v1161 = v1169;
}
let v1170 = rt_add(v1162, 1n);
v1162 = v1170;
}
let v1171 = rt_finish(v1160);
let v1172 = g_cat("(", v1171, ")");
return v1172;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1175 = "";
let v1176 = "";
let v1177 = p_receiver.m_kind;
if (!rt_eq(v1177, "")) {
let v1179 = rt_concat(v1177, ":");
v1175 = v1179;
v1176 = p_receiver.m_code;
}
let v1180 = "";
let v1181 = g_accept(p_t, ")");
if ((!v1181)) {
let v1183 = true;
while (true) {
if (!(v1183)) break;
let v1185 = g_expression(p_t, 1n);
let v1186 = v1185;
if (!rt_eq(v1177, "")) {
v1180 = v1186.m_code;
}
if (rt_eq(v1186.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1177, "")) {
v1177 = v1186.m_kind;
}
if (!rt_eq(v1176, "")) {
let v1191 = rt_concat(v1176, ", ");
v1176 = v1191;
}
let v1192 = rt_concat(v1176, v1186.m_code);
v1176 = v1192;
let v1193 = g_cat(v1175, v1186.m_kind, ":");
v1175 = v1193;
let v1194 = g_accept(p_t, ",");
v1183 = v1194;
}
g_requireToken(p_t, ")");
}
let v1195 = g_parsingTemplate(p_t);
if (v1195) {
let v1197 = g_Expr("Generic", "");
return v1197;
}
let v1198 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1198, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v1200 = g_findBinding(p_t, p_original);
let v1201 = v1200;
let v1202 = !rt_eq(v1201, "");
if (v1202) {
let v1203 = g_key("kind", v1201);
let v1204 = rt_lookup(p_t, v1203);
v1202 = rt_eq(v1204, "IntFn"); }
if (v1202) {
g_same(p_t, "Int:", v1175);
let v1206 = g_cat("rt_apply(", v1201, ", ");
let v1207 = g_cat(v1206, v1176, ")");
let v1208 = g_storeTemp(p_t, "Int", v1207);
return v1208;
}
if (rt_eq(p_original, "Some")) {
let v1210 = rt_eq(v1177, "");
if (!v1210) {
let v1211 = rt_concat(v1177, ":");
v1210 = !rt_eq(v1175, v1211); }
if (v1210) {
g_error(p_t, "Some expects one value");
}
let v1213 = g_optionKind(p_t, v1177);
let v1214 = v1213;
let v1215 = g_variant(p_t, v1214, true, v1176);
let v1216 = g_storeTemp(p_t, v1214, v1215);
return v1216;
}
let v1217 = g_key("element", v1177);
let v1218 = rt_lookup(p_t, v1217);
let v1219 = v1218;
let v1220 = !rt_eq(v1219, "");
if (v1220) {
let v1221 = rt_eq(p_original, "len");
if (!v1221) {
v1221 = rt_eq(p_original, "append"); }
let v1222 = v1221;
if (!v1222) {
v1222 = rt_eq(p_original, "index"); }
v1220 = v1222; }
if (v1220) {
if (rt_eq(p_original, "len")) {
let v1225 = rt_concat(v1177, ":");
g_same(p_t, v1225, v1175);
let v1226 = g_native(p_t);
if (v1226) {
let v1228 = rt_concat(v1176, ".size");
let v1229 = g_Expr("Int", v1228);
return v1229;
}
let v1230 = g_cat("rt_len(", v1176, ")");
let v1231 = g_storeTemp(p_t, "Int", v1230);
return v1231;
}
if (rt_eq(p_original, "index")) {
let v1233 = rt_concat(v1177, ":Int:");
g_same(p_t, v1233, v1175);
let v1234 = g_vectorIndex(p_t, v1219, v1176);
return v1234;
}
let v1235 = rt_concat(v1219, ":");
let v1236 = g_cat(v1177, ":", v1235);
g_same(p_t, v1236, v1175);
let v1237 = g_native(p_t);
if ((!v1237)) {
let v1239 = g_cat("rt_append(", v1176, ")");
let v1240 = g_storeTemp(p_t, v1177, v1239);
return v1240;
}
let v1241 = rt_bytes(v1176);
let v1242 = rt_bytes(v1180);
let v1243 = rt_sub(v1241, v1242);
let v1244 = rt_sub(v1243, 2n);
let v1245 = rt_cut(v1176, 0n, v1244);
let v1246 = v1245;
let v1247 = g_typename(v1219);
let v1248 = g_cat("(", v1247, "[]){");
let v1249 = v1248;
let v1250 = g_cat("rt_extend(", v1246, ", ");
let v1251 = rt_concat(v1180, "})");
let v1252 = g_cat(v1250, v1249, v1251);
let v1253 = g_storeTemp(p_t, v1177, v1252);
return v1253;
}
let v1254 = g_specialize(p_t, p_original, v1177);
let v1255 = v1254;
let v1256 = rt_eq(v1255, "Ok");
if (!v1256) {
v1256 = rt_eq(v1255, "Err"); }
if (v1256) {
let v1258 = rt_lookup(p_t, "return");
let v1259 = v1258;
let v1260 = g_key("payload", v1259);
let v1261 = rt_lookup(p_t, v1260);
let v1262 = v1261;
if (rt_eq(v1262, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1255, "Ok")) {
let v1265 = rt_concat(v1262, ":");
g_same(p_t, v1265, v1175);
}
else {
g_same(p_t, "Str:", v1175);
}
let v1267 = g_variant(p_t, v1259, rt_eq(v1255, "Ok"), v1176);
let v1268 = g_storeTemp(p_t, v1259, v1267);
return v1268;
}
if (rt_eq(v1255, "print")) {
let v1270 = !rt_eq(v1175, "F32:");
if (v1270) {
v1270 = !rt_eq(v1175, "F64:"); }
let v1271 = v1270;
if (v1271) {
v1271 = !rt_eq(v1175, "Int:"); }
let v1272 = v1271;
if (v1272) {
v1272 = !rt_eq(v1175, "UInt:"); }
let v1273 = v1272;
if (v1273) {
v1273 = !rt_eq(v1175, "Byte:"); }
let v1274 = v1273;
if (v1274) {
v1274 = !rt_eq(v1175, "Str:"); }
let v1275 = v1274;
if (v1275) {
v1275 = !rt_eq(v1175, "Bool:"); }
if (v1275) {
g_error(p_t, "print expects one scalar");
}
let v1277 = "rt_printStr";
if (rt_eq(v1175, "Int:")) {
v1277 = "rt_printInt";
}
let v1279 = rt_eq(v1175, "UInt:");
if (!v1279) {
v1279 = rt_eq(v1175, "Byte:"); }
if (v1279) {
v1277 = "rt_printUInt";
}
if (rt_eq(v1175, "Bool:")) {
v1277 = "rt_printBool";
}
if (rt_eq(v1175, "F32:")) {
v1277 = "rt_printF32";
}
if (rt_eq(v1175, "F64:")) {
v1277 = "rt_printF64";
}
let v1284 = rt_concat(v1176, ")");
let v1285 = g_cat(v1277, "(", v1284);
let v1286 = g_storeTemp(p_t, "Unit", v1285);
return v1286;
}
let v1287 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1287, "")) {
let v1289 = rt_eq(v1255, "tasks::sleep");
if (!v1289) {
v1289 = rt_eq(v1255, "tasks::yield_now"); }
if (v1289) {
let v1291 = "rt_taskYield";
if (rt_eq(v1255, "tasks::sleep")) {
g_same(p_t, "Int:", v1175);
v1291 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1175);
}
let v1294 = g_taskKind(p_t, "Unit");
let v1295 = rt_concat(v1176, ")");
let v1296 = g_cat(v1291, "(", v1295);
let v1297 = g_storeTemp(p_t, v1294, v1296);
return v1297;
}
let v1298 = rt_eq(v1255, "tasks::cancel");
if (!v1298) {
v1298 = rt_eq(v1255, "tasks::cancelled"); }
if (v1298) {
g_same(p_t, "Task_Unit:", v1175);
if (rt_eq(v1255, "tasks::cancel")) {
let v1301 = g_cat("rt_taskCancel(", v1176, ")");
let v1302 = g_storeTemp(p_t, "Bool", v1301);
return v1302;
}
let v1303 = g_cat("rt_taskCancelled(", v1176, ")");
let v1304 = g_storeTemp(p_t, "Bool", v1303);
return v1304;
}
if (rt_eq(v1255, "tasks::ready")) {
let v1306 = g_isTask(v1177);
let v1307 = (!v1306);
if (!v1307) {
let v1308 = rt_concat(v1177, ":");
v1307 = !rt_eq(v1175, v1308); }
if (v1307) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1310 = g_cat("rt_taskReady(", v1176, ")");
let v1311 = g_storeTemp(p_t, "Bool", v1310);
return v1311;
}
}
let v1312 = g_key("fn", v1255);
let v1313 = rt_lookup(p_t, v1312);
let v1314 = v1313;
if (rt_eq(v1314, "")) {
let v1316 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1316);
}
let v1317 = g_key("async", v1255);
let v1318 = rt_lookup(p_t, v1317);
if (!rt_eq(v1318, "")) {
let v1320 = g_taskKind(p_t, v1314);
v1314 = v1320;
}
let v1321 = g_key("params", v1255);
let v1322 = rt_lookup(p_t, v1321);
let v1323 = v1322;
if (!rt_eq(v1323, v1175)) {
let v1325 = g_showTypes(v1323);
let v1326 = rt_concat("expected ", v1325);
let v1327 = g_showTypes(v1175);
let v1328 = g_cat(v1326, ", got ", v1327);
g_errorAt(p_t, p_token, v1328);
}
let v1329 = g_key("symbol", v1255);
let v1330 = rt_lookup(p_t, v1329);
let v1331 = v1330;
if (rt_eq(v1331, "")) {
let v1333 = rt_concat("g_", v1255);
v1331 = v1333;
}
let v1334 = g_key("builtin", v1255);
let v1335 = rt_lookup(p_t, v1334);
if (!rt_eq(v1335, "")) {
let v1337 = rt_bytes(v1255);
let v1338 = (v1337>=4n);
if (v1338) {
let v1339 = rt_cut(v1255, 0n, 4n);
v1338 = rt_eq(v1339, "host"); }
if (v1338) {
rt_put(p_t, "io", "yes");
let v1341 = rt_eq(v1255, "hostListen");
if (!v1341) {
v1341 = rt_eq(v1255, "hostPoll"); }
let v1342 = v1341;
if (!v1342) {
v1342 = rt_eq(v1255, "hostReply"); }
let v1343 = v1342;
if (!v1343) {
v1343 = rt_eq(v1255, "hostStop"); }
let v1344 = v1343;
if (!v1344) {
v1344 = rt_eq(v1255, "hostChannel"); }
if (v1344) {
rt_put(p_t, "serverHost", "yes");
}
let v1346 = rt_eq(v1255, "hostLaunch");
if (!v1346) {
v1346 = rt_eq(v1255, "hostJob"); }
let v1347 = v1346;
if (!v1347) {
v1347 = rt_eq(v1255, "hostSleep"); }
if (v1347) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v1255, "hostRedis")) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v1255, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v1351 = rt_eq(v1255, "hostDownload");
if (!v1351) {
v1351 = rt_eq(v1255, "hostReceive"); }
if (v1351) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1255, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1354 = rt_eq(v1255, "hostStream");
if (!v1354) {
v1354 = rt_eq(v1255, "hostChunk"); }
let v1355 = v1354;
if (!v1355) {
v1355 = rt_eq(v1255, "hostSend"); }
if (v1355) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1357 = rt_concat("rt_", v1255);
v1331 = v1357;
let v1358 = rt_bytes(v1255);
let v1359 = (v1358>4n);
if (v1359) {
let v1360 = rt_cut(v1255, 0n, 4n);
v1359 = rt_eq(v1360, "ui::"); }
if (v1359) {
let v1362 = rt_bytes(v1255);
let v1363 = rt_cut(v1255, 4n, v1362);
let v1364 = rt_concat("ui.", v1363);
v1331 = v1364;
}
}
let v1365 = g_native(p_t);
let v1366 = v1365;
if (v1366) {
let v1367 = g_key("struct", v1255);
let v1368 = rt_lookup(p_t, v1367);
v1366 = !rt_eq(v1368, ""); }
if (v1366) {
let v1370 = g_cat("(R_", v1255, "){");
let v1371 = g_cat(v1370, v1176, "}");
let v1372 = g_storeTemp(p_t, v1314, v1371);
return v1372;
}
let v1373 = rt_concat(v1176, ")");
let v1374 = g_cat(v1331, "(", v1373);
let v1375 = g_storeTemp(p_t, v1314, v1374);
return v1375;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v1378 = g_native(p_t);
if ((!v1378)) {
let v1380 = g_cat("rt_index(", p_values, ")");
let v1381 = g_storeTemp(p_t, p_elem, v1380);
return v1381;
}
let v1382 = g_typename(p_elem);
let v1383 = g_cat("*(", v1382, " *)rt_element(");
let v1384 = g_cat(v1383, p_values, ")");
let v1385 = g_storeTemp(p_t, p_elem, v1384);
return v1385;
}
function g_listLiteral(p_t) {
let v1388 = rt_lookup(p_t, "hint");
let v1389 = g_key("element", v1388);
let v1390 = rt_lookup(p_t, v1389);
let v1391 = v1390;
rt_put(p_t, "hint", "");
let v1392 = "";
let v1393 = 0n;
let v1394 = true;
while (true) {
let v1395 = v1394;
if (v1395) {
let v1396 = g_peek(p_t);
v1395 = !rt_eq(v1396, "]"); }
if (!(v1395)) break;
let v1398 = g_expression(p_t, 1n);
let v1399 = v1398;
if (rt_eq(v1391, "")) {
v1391 = v1399.m_kind;
}
g_same(p_t, v1391, v1399.m_kind);
if ((v1393>0n)) {
let v1402 = rt_concat(v1392, ", ");
v1392 = v1402;
}
let v1403 = rt_concat(v1392, v1399.m_code);
v1392 = v1403;
let v1404 = rt_add(v1393, 1n);
v1393 = v1404;
let v1405 = g_accept(p_t, ",");
v1394 = v1405;
}
g_requireToken(p_t, "]");
if (rt_eq(v1391, "")) {
v1391 = "Int";
}
let v1407 = g_listKind(p_t, v1391);
let v1408 = v1407;
let v1409 = g_native(p_t);
if ((!v1409)) {
let v1411 = g_cat("[", v1392, "]");
let v1412 = g_storeTemp(p_t, v1408, v1411);
return v1412;
}
if (!rt_eq(v1391, "Int")) {
let v1414 = "NULL";
let v1415 = g_managed(v1391);
if (v1415) {
let v1417 = g_typename(v1391);
let v1418 = rt_concat("rt_trace_", v1417);
v1414 = v1418;
}
let v1419 = "NULL";
if ((v1393>0n)) {
let v1421 = g_typename(v1391);
let v1422 = g_cat("(", v1421, "[]){");
let v1423 = g_cat(v1422, v1392, "}");
v1419 = v1423;
}
let v1424 = g_typename(v1391);
let v1425 = g_cat("sizeof(", v1424, "), ");
let v1426 = v1425;
let v1427 = rt_digits(v1393);
let v1428 = g_cat(v1427, ", ", v1426);
let v1429 = g_cat(v1419, ", ", v1428);
let v1430 = v1429;
let v1431 = rt_concat(v1414, ")");
let v1432 = g_cat("rt_vector(", v1430, v1431);
let v1433 = g_storeTemp(p_t, v1408, v1432);
return v1433;
}
if ((v1393==0n)) {
let v1435 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1435;
}
let v1436 = g_cat("rt_list((Int[]){", v1392, "}, ");
let v1437 = v1436;
let v1438 = rt_digits(v1393);
let v1439 = g_cat(v1437, v1438, ")");
let v1440 = g_storeTemp(p_t, "Ints", v1439);
return v1440;
}
function g_quoteToken(p_t, p_word) {
let v1443 = g_native(p_t);
let v1444 = v1443;
let v1445 = rt_lookup(p_t, "web");
let v1446 = rt_eq(v1445, "yes");
let v1447 = (!v1444);
if (v1447) {
v1447 = (!v1446); }
if (v1447) {
return p_word;
}
let v1449 = rt_dictionary();
let v1450 = v1449;
let v1451 = 0n;
let v1452 = 0n;
while (true) {
let v1453 = rt_bytes(p_word);
if (!((v1452<v1453))) break;
let v1455 = rt_byteAt(p_word, v1452);
let v1456 = v1455;
let v1457 = v1444;
if (v1457) {
v1457 = (v1456==63n); }
let v1458 = v1457;
if (!v1458) {
let v1459 = v1446;
if (v1459) {
v1459 = (v1456==60n); }
v1458 = v1459; }
if (v1458) {
let v1461 = rt_cut(p_word, v1451, v1452);
rt_pushText(v1450, v1461);
if (v1444) {
rt_pushText(v1450, "\\?");
}
else {
rt_pushText(v1450, "\\x3c");
}
let v1464 = rt_add(v1452, 1n);
v1451 = v1464;
}
let v1465 = rt_add(v1452, 1n);
v1452 = v1465;
}
let v1466 = rt_cut(p_word, v1451, v1452);
rt_pushText(v1450, v1466);
let v1467 = rt_finish(v1450);
return v1467;
}
function g_suspend(p_t, p_job) {
let v1470 = rt_lookup(p_t, "suspends");
if (rt_eq(v1470, "")) {
g_error(p_t, "await requires async fn");
}
let v1472 = g_parsingTemplate(p_t);
if (v1472) {
let v1474 = g_Expr("Generic", "");
return v1474;
}
let v1475 = g_key("joined", p_job.m_kind);
let v1476 = rt_lookup(p_t, v1475);
let v1477 = v1476;
if (rt_eq(v1477, "")) {
g_error(p_t, "await expects a Task");
}
let v1479 = g_native(p_t);
if ((!v1479)) {
let v1481 = g_cat("(yield ", p_job.m_code, ")");
let v1482 = g_storeTemp(p_t, v1477, v1481);
return v1482;
}
let v1483 = rt_lookup(p_t, "counter");
let v1484 = rt_number(v1483);
let v1485 = rt_add(v1484, 1n);
let v1486 = rt_digits(v1485);
let v1487 = v1486;
rt_put(p_t, "counter", v1487);
let v1488 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1488);
let v1489 = g_cat("self->pc = ", v1487, "; return; case ");
let v1490 = g_cat(v1489, v1487, ":;");
g_emit(p_t, v1490);
let v1491 = g_Expr("Unit", "");
let v1492 = v1491;
if (!rt_eq(v1477, "Unit")) {
let v1494 = g_typename(v1477);
let v1495 = g_cat("*(", v1494, " *)self->wait->value");
let v1496 = g_storeTemp(p_t, v1477, v1495);
v1492 = v1496;
}
g_emit(p_t, "self->wait = NULL;");
return v1492;
}
function g_closure(p_t) {
let v1499 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1499, "")) {
g_error(p_t, "nested closure");
}
let v1501 = g_identifier(p_t);
let v1502 = v1501;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v1503 = g_fresh(p_t);
let v1504 = v1503;
let v1505 = rt_lookup(p_t, "scope");
let v1506 = v1505;
let v1507 = g_key("parent", v1504);
rt_put(p_t, v1507, v1506);
rt_put(p_t, "scope", v1504);
g_bind(p_t, v1502, "Int", "arg", false);
rt_put(p_t, "lambda", v1504);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v1508 = g_expression(p_t, 1n);
let v1509 = v1508;
g_same(p_t, "Int", v1509.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v1506);
let v1510 = rt_lookup(p_t, "captures");
let v1511 = v1510;
let v1512 = g_native(p_t);
if ((!v1512)) {
let v1514 = g_cat("((env)=>arg=>", v1509.m_code, ")([");
let v1515 = v1514;
let v1516 = g_cat(v1515, v1511, "])");
let v1517 = g_storeTemp(p_t, "IntFn", v1516);
return v1517;
}
let v1518 = rt_concat("lambda_", v1504);
let v1519 = v1518;
let v1520 = g_cat("static Int ", v1519, "(Int arg, const Int *env) { (void)env; return ");
let v1521 = v1520;
let v1522 = g_cat(v1521, v1509.m_code, "; }");
g_declareType(p_t, v1522);
let v1523 = g_cat("rt_closure(", v1519, ",(Int[]){");
let v1524 = g_cat(v1523, v1511, "},sizeof(Int)*");
let v1525 = v1524;
let v1526 = rt_lookup(p_t, "captureCount");
let v1527 = g_cat(v1525, v1526, ")");
let v1528 = g_storeTemp(p_t, "IntFn", v1527);
return v1528;
}
function g_interpolate(p_t, p_raw) {
let v1531 = 1n;
let v1532 = v1531;
let v1533 = "\"\"";
while (true) {
let v1534 = rt_bytes(p_raw);
let v1535 = rt_sub(v1534, 1n);
if (!((v1531<v1535))) break;
let v1537 = rt_byteAt(p_raw, v1531);
if ((v1537==123n)) {
let v1539 = rt_cut(p_raw, v1532, v1531);
let v1540 = g_cat("\"", v1539, "\"");
let v1541 = g_quoteToken(p_t, v1540);
let v1542 = v1541;
let v1543 = g_cat("rt_concat(", v1533, ",");
let v1544 = g_cat(v1543, v1542, ")");
v1533 = v1544;
let v1545 = rt_add(v1531, 1n);
v1531 = v1545;
let v1546 = v1531;
while (true) {
let v1547 = rt_bytes(p_raw);
let v1548 = rt_sub(v1547, 1n);
let v1549 = (v1531<v1548);
if (v1549) {
let v1550 = rt_byteAt(p_raw, v1531);
v1549 = (v1550!=125n); }
if (!(v1549)) break;
let v1552 = rt_add(v1531, 1n);
v1531 = v1552;
}
let v1553 = rt_bytes(p_raw);
let v1554 = rt_sub(v1553, 1n);
if ((v1531==v1554)) {
g_error(p_t, "unclosed interpolation");
}
let v1556 = rt_cut(p_raw, v1546, v1531);
let v1557 = rt_lookup(p_t, "pos");
let v1558 = g_variable(p_t, v1556, v1557);
let v1559 = v1558;
let v1560 = v1559.m_code;
if (rt_eq(v1559.m_kind, "Int")) {
let v1562 = g_cat("rt_digits(", v1560, ")");
v1560 = v1562;
}
else {
if (rt_eq(v1559.m_kind, "Bool")) {
let v1564 = g_cat("(", v1560, " ? \"true\" : \"false\")");
v1560 = v1564;
}
else {
g_same(p_t, "Str", v1559.m_kind);
}
}
let v1566 = g_cat("rt_concat(", v1533, ",");
let v1567 = g_cat(v1566, v1560, ")");
v1533 = v1567;
let v1568 = rt_add(v1531, 1n);
v1532 = v1568;
}
let v1569 = rt_add(v1531, 1n);
v1531 = v1569;
}
let v1570 = rt_cut(p_raw, v1532, v1531);
let v1571 = g_cat("\"", v1570, "\"");
let v1572 = g_quoteToken(p_t, v1571);
let v1573 = v1572;
let v1574 = g_cat("rt_concat(", v1533, ",");
let v1575 = g_cat(v1574, v1573, ")");
let v1576 = g_storeTemp(p_t, "Str", v1575);
return v1576;
}
function g_atom(p_t) {
let v1579 = rt_lookup(p_t, "lambda");
let v1580 = !rt_eq(v1579, "");
if (v1580) {
let v1581 = g_peek(p_t);
let v1582 = rt_byteAt(v1581, 0n);
let v1583 = g_letter(v1582);
v1580 = (!v1583); }
let v1584 = v1580;
if (v1584) {
let v1585 = g_peek(p_t);
let v1586 = rt_byteAt(v1585, 0n);
let v1587 = g_digit(v1586);
v1584 = (!v1587); }
let v1588 = v1584;
if (v1588) {
let v1589 = g_peek(p_t);
v1588 = !rt_eq(v1589, "("); }
let v1590 = v1588;
if (v1590) {
let v1591 = g_peek(p_t);
v1590 = !rt_eq(v1591, "-"); }
if (v1590) {
g_error(p_t, "expected integer closure operand");
}
let v1593 = g_accept(p_t, "|");
if (v1593) {
let v1595 = g_closure(p_t);
return v1595;
}
let v1596 = g_peek(p_t);
let v1597 = rt_eq(v1596, "f");
if (v1597) {
let v1598 = rt_lookup(p_t, "pos");
let v1599 = rt_number(v1598);
let v1600 = rt_add(v1599, 1n);
let v1601 = rt_digits(v1600);
let v1602 = rt_lookup(p_t, v1601);
let v1603 = rt_byteAt(v1602, 0n);
v1597 = (v1603==34n); }
if (v1597) {
let v1605 = g_take(p_t);
let v1606 = g_take(p_t);
let v1607 = g_interpolate(p_t, v1606);
return v1607;
}
let v1608 = g_accept(p_t, "None");
if (v1608) {
let v1610 = rt_lookup(p_t, "hint");
let v1611 = v1610;
let v1612 = g_key("optional", v1611);
let v1613 = rt_lookup(p_t, v1612);
if (rt_eq(v1613, "")) {
g_error(p_t, "None requires Option type");
}
let v1615 = g_native(p_t);
if (v1615) {
let v1617 = g_typename(v1611);
let v1618 = g_cat("(", v1617, "){0}");
let v1619 = g_storeTemp(p_t, v1611, v1618);
return v1619;
}
let v1620 = g_storeTemp(p_t, v1611, "({ok:false})");
return v1620;
}
let v1621 = g_accept(p_t, "await");
if (v1621) {
let v1623 = g_expression(p_t, 7n);
let v1624 = g_suspend(p_t, v1623);
return v1624;
}
let v1625 = g_accept(p_t, "[");
if (v1625) {
let v1627 = g_listLiteral(p_t);
return v1627;
}
let v1628 = g_accept(p_t, "(");
if (v1628) {
let v1630 = g_expression(p_t, 1n);
let v1631 = v1630;
g_requireToken(p_t, ")");
return v1631;
}
let v1632 = g_accept(p_t, "!");
if (v1632) {
let v1634 = g_expression(p_t, 7n);
let v1635 = v1634;
g_same(p_t, "Bool", v1635.m_kind);
let v1636 = g_cat("(!", v1635.m_code, ")");
let v1637 = g_Expr("Bool", v1636);
return v1637;
}
let v1638 = g_accept(p_t, "-");
if (v1638) {
let v1640 = g_expression(p_t, 7n);
let v1641 = v1640;
let v1642 = g_parsingTemplate(p_t);
let v1643 = v1642;
if (v1643) {
v1643 = rt_eq(v1641.m_kind, "Generic"); }
if (v1643) {
return v1641;
}
let v1645 = g_floating(v1641.m_kind);
if (v1645) {
let v1647 = g_cat("(-", v1641.m_code, ")");
let v1648 = g_Expr(v1641.m_kind, v1647);
return v1648;
}
g_same(p_t, "Int", v1641.m_kind);
let v1649 = g_cat("rt_neg(", v1641.m_code, ")");
let v1650 = g_storeTemp(p_t, "Int", v1649);
return v1650;
}
let v1651 = g_peek(p_t);
let v1652 = v1651;
let v1653 = rt_eq(v1652, "true");
if (!v1653) {
v1653 = rt_eq(v1652, "false"); }
if (v1653) {
let v1655 = g_take(p_t);
let v1656 = g_Expr("Bool", v1655);
return v1656;
}
let v1657 = rt_byteAt(v1652, 0n);
let v1658 = g_digit(v1657);
if (v1658) {
let v1660 = g_take(p_t);
let v1661 = g_key("floatKind", v1652);
let v1662 = rt_lookup(p_t, v1661);
let v1663 = v1662;
if (!rt_eq(v1663, "")) {
let v1665 = g_key("floatValue", v1652);
let v1666 = rt_lookup(p_t, v1665);
let v1667 = v1666;
if (rt_eq(v1663, "F32")) {
let v1669 = g_cat("rt_f32(", v1667, ")");
let v1670 = g_Expr(v1663, v1669);
return v1670;
}
let v1671 = g_Expr(v1663, v1667);
return v1671;
}
let v1672 = "Int";
let v1673 = v1652;
let v1674 = rt_bytes(v1652);
let v1675 = v1674;
let v1676 = rt_sub(v1675, 1n);
let v1677 = rt_byteAt(v1652, v1676);
if ((v1677==117n)) {
v1672 = "UInt";
let v1679 = rt_sub(v1675, 1n);
let v1680 = rt_cut(v1652, 0n, v1679);
v1673 = v1680;
}
else {
let v1681 = rt_sub(v1675, 2n);
let v1682 = rt_byteAt(v1652, v1681);
if ((v1682==117n)) {
v1672 = "Byte";
let v1684 = rt_sub(v1675, 2n);
let v1685 = rt_cut(v1652, 0n, v1684);
v1673 = v1685;
}
}
let v1686 = g_native(p_t);
if ((!v1686)) {
let v1688 = rt_concat(v1673, "n");
let v1689 = g_Expr(v1672, v1688);
return v1689;
}
if (rt_eq(v1672, "Int")) {
let v1691 = g_cat("INT64_C(", v1673, ")");
let v1692 = g_Expr(v1672, v1691);
return v1692;
}
let v1693 = g_cat("UINT64_C(", v1673, ")");
let v1694 = g_Expr(v1672, v1693);
return v1694;
}
let v1695 = rt_byteAt(v1652, 0n);
if ((v1695==34n)) {
let v1697 = g_take(p_t);
let v1698 = g_quoteToken(p_t, v1697);
let v1699 = g_Expr("Str", v1698);
return v1699;
}
let v1700 = rt_lookup(p_t, "pos");
let v1701 = v1700;
let v1702 = g_identifier(p_t);
let v1703 = v1702;
let v1704 = g_accept(p_t, "::");
if (v1704) {
let v1706 = v1703;
let v1707 = g_identifier(p_t);
let v1708 = g_cat(v1703, "::", v1707);
v1703 = v1708;
let v1709 = g_key("enum", v1706);
let v1710 = rt_lookup(p_t, v1709);
if (!rt_eq(v1710, "")) {
let v1712 = g_key("case", v1703);
let v1713 = rt_lookup(p_t, v1712);
let v1714 = v1713;
if (rt_eq(v1714, "")) {
g_errorAt(p_t, v1701, "unknown enum variant");
}
let v1716 = g_native(p_t);
if (v1716) {
let v1718 = g_Expr(v1706, v1714);
return v1718;
}
let v1719 = rt_concat(v1714, "n");
let v1720 = g_Expr(v1706, v1719);
return v1720;
}
}
let v1721 = g_accept(p_t, "(");
if (v1721) {
let v1723 = rt_lookup(p_t, "currentSpace");
let v1724 = rt_concat(v1723, v1703);
let v1725 = v1724;
let v1726 = g_key("fn", v1725);
let v1727 = rt_lookup(p_t, v1726);
if (!rt_eq(v1727, "")) {
v1703 = v1725;
}
let v1729 = g_Expr("", "");
let v1730 = g_call(p_t, v1703, v1729, v1701);
return v1730;
}
let v1731 = g_variable(p_t, v1703, v1701);
return v1731;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1736 = rt_eq(p_op, "==");
if (!v1736) {
v1736 = rt_eq(p_op, "!="); }
if (v1736) {
return 3n;
}
let v1738 = rt_eq(p_op, "<");
if (!v1738) {
v1738 = rt_eq(p_op, ">"); }
let v1739 = v1738;
if (!v1739) {
v1739 = rt_eq(p_op, "<="); }
let v1740 = v1739;
if (!v1740) {
v1740 = rt_eq(p_op, ">="); }
if (v1740) {
return 4n;
}
let v1742 = rt_eq(p_op, "+");
if (!v1742) {
v1742 = rt_eq(p_op, "-"); }
if (v1742) {
return 5n;
}
let v1744 = rt_eq(p_op, "*");
if (!v1744) {
v1744 = rt_eq(p_op, "/"); }
let v1745 = v1744;
if (!v1745) {
v1745 = rt_eq(p_op, "%"); }
if (v1745) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1749 = g_parsingTemplate(p_t);
let v1750 = v1749;
if (v1750) {
let v1751 = rt_eq(p_a.m_kind, "Generic");
if (!v1751) {
v1751 = rt_eq(p_b.m_kind, "Generic"); }
v1750 = v1751; }
if (v1750) {
let v1753 = g_Expr("Generic", "");
return v1753;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1754 = g_floating(p_a.m_kind);
if (v1754) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1757 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1758 = g_cat("(", v1757, ")");
let v1759 = v1758;
let v1760 = g_precedence(p_op);
if ((v1760<=4n)) {
let v1762 = g_Expr("Bool", v1759);
return v1762;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1764 = g_cat("rt_f32(", v1759, ")");
v1759 = v1764;
}
let v1765 = g_storeTemp(p_t, p_a.m_kind, v1759);
return v1765;
}
let v1766 = rt_eq(p_op, "==");
if (!v1766) {
v1766 = rt_eq(p_op, "!="); }
if (v1766) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1769 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1769 = "!rt_eq(";
}
let v1771 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1772 = g_cat(v1769, v1771, ")");
let v1773 = g_Expr("Bool", v1772);
return v1773;
}
let v1774 = g_scalarInt(p_a.m_kind);
let v1775 = (!v1774);
if (v1775) {
v1775 = !rt_eq(p_a.m_kind, "Bool"); }
let v1776 = v1775;
if (v1776) {
let v1777 = g_key("enum", p_a.m_kind);
let v1778 = rt_lookup(p_t, v1777);
v1776 = rt_eq(v1778, ""); }
if (v1776) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1781 = g_scalarInt(p_a.m_kind);
if ((!v1781)) {
g_error(p_t, "expected integer operands");
}
}
let v1783 = g_precedence(p_op);
if ((v1783<=4n)) {
let v1785 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1786 = g_cat("(", v1785, ")");
let v1787 = g_Expr("Bool", v1786);
return v1787;
}
let v1788 = "add";
if (rt_eq(p_op, "-")) {
v1788 = "sub";
}
if (rt_eq(p_op, "*")) {
v1788 = "mul";
}
if (rt_eq(p_op, "/")) {
v1788 = "div";
}
if (rt_eq(p_op, "%")) {
v1788 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1794 = g_cat(p_a.m_kind, "_", v1788);
v1788 = v1794;
}
let v1795 = g_cat("rt_", v1788, "(");
let v1796 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1797 = g_cat(v1795, v1796, ")");
let v1798 = g_storeTemp(p_t, p_a.m_kind, v1797);
return v1798;
}
function g_expression(p_t, p_minRank) {
let v1801 = g_atom(p_t);
let v1802 = v1801;
while (true) {
let v1803 = g_peek(p_t);
let v1804 = rt_eq(v1803, ".");
if (!v1804) {
let v1805 = g_peek(p_t);
v1804 = rt_eq(v1805, "["); }
if (!(v1804)) break;
let v1807 = g_accept(p_t, "[");
if (v1807) {
let v1809 = g_key("element", v1802.m_kind);
let v1810 = rt_lookup(p_t, v1809);
let v1811 = v1810;
if (rt_eq(v1811, "")) {
g_same(p_t, "Ints", v1802.m_kind);
}
let v1813 = g_expression(p_t, 1n);
let v1814 = v1813;
g_same(p_t, "Int", v1814.m_kind);
g_requireToken(p_t, "]");
if (rt_eq(v1811, "")) {
let v1816 = g_cat(v1802.m_code, ", ", v1814.m_code);
let v1817 = g_cat("rt_index(", v1816, ")");
let v1818 = g_storeTemp(p_t, "Int", v1817);
v1802 = v1818;
}
else {
let v1820 = g_cat(v1802.m_code, ", ", v1814.m_code);
let v1821 = g_vectorIndex(p_t, v1811, v1820);
v1802 = v1821;
}
}
else {
g_requireToken(p_t, ".");
let v1823 = rt_lookup(p_t, "pos");
let v1824 = v1823;
let v1825 = g_identifier(p_t);
let v1826 = v1825;
let v1827 = rt_eq(v1826, "await");
if (v1827) {
let v1828 = g_isTask(v1802.m_kind);
let v1829 = v1828;
if (!v1829) {
let v1830 = g_parsingTemplate(p_t);
v1829 = v1830; }
v1827 = v1829; }
if (v1827) {
let v1832 = g_suspend(p_t, v1802);
v1802 = v1832;
}
else {
let v1833 = g_accept(p_t, "(");
if (v1833) {
let v1835 = g_cat(v1802.m_kind, "::", v1826);
let v1836 = g_call(p_t, v1835, v1802, v1824);
v1802 = v1836;
}
else {
let v1837 = g_parsingTemplate(p_t);
if (v1837) {
let v1839 = g_Expr("Generic", "");
v1802 = v1839;
}
else {
let v1841 = g_key("field", v1802.m_kind);
let v1842 = g_key(v1841, v1826);
let v1843 = rt_lookup(p_t, v1842);
let v1844 = v1843;
if (rt_eq(v1844, "")) {
let v1846 = rt_concat("unknown field ", v1826);
g_errorAt(p_t, v1824, v1846);
}
let v1847 = g_cat(v1802.m_code, ".m_", v1826);
let v1848 = g_Expr(v1844, v1847);
v1802 = v1848;
}
}
}
}
}
while (true) {
let v1849 = g_peek(p_t);
let v1850 = g_precedence(v1849);
if (!((v1850>=p_minRank))) break;
let v1852 = g_take(p_t);
let v1853 = v1852;
let v1854 = rt_lookup(p_t, "lambda");
let v1855 = !rt_eq(v1854, "");
if (v1855) {
let v1856 = g_precedence(v1853);
v1855 = (v1856<5n); }
if (v1855) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v1858 = g_precedence(v1853);
let v1859 = v1858;
if ((v1859<=2n)) {
g_same(p_t, "Bool", v1802.m_kind);
let v1861 = g_storeTemp(p_t, "Bool", v1802.m_code);
let v1862 = v1861;
let v1863 = v1862.m_code;
if (rt_eq(v1853, "||")) {
let v1865 = rt_concat("!", v1863);
v1863 = v1865;
}
let v1866 = g_cat("if (", v1863, ") {");
g_emit(p_t, v1866);
let v1867 = g_saveRoots(p_t);
let v1868 = v1867;
let v1869 = rt_add(v1859, 1n);
let v1870 = g_expression(p_t, v1869);
let v1871 = v1870;
g_same(p_t, "Bool", v1871.m_kind);
let v1872 = g_native(p_t);
if (v1872) {
let v1874 = rt_concat(v1871.m_code, ";");
let v1875 = g_cat(v1862.m_code, " = ", v1874);
g_emit(p_t, v1875);
g_restoreRoots(p_t, v1868);
g_emit(p_t, "}");
}
else {
let v1877 = rt_concat(v1871.m_code, "; }");
let v1878 = g_cat(v1862.m_code, " = ", v1877);
g_emit(p_t, v1878);
}
v1802 = v1862;
}
else {
let v1880 = rt_add(v1859, 1n);
let v1881 = g_expression(p_t, v1880);
let v1882 = v1881;
let v1883 = g_combine(p_t, v1853, v1802, v1882);
v1802 = v1883;
}
}
return v1802;
}
function g_conditional(p_t) {
let v1886 = g_expression(p_t, 1n);
let v1887 = v1886;
g_same(p_t, "Bool", v1887.m_kind);
let v1888 = g_cat("if (", v1887.m_code, ") {");
g_emit(p_t, v1888);
let v1889 = g_block(p_t);
let v1890 = v1889;
g_emit(p_t, "}");
let v1891 = g_accept(p_t, "else");
if ((!v1891)) {
return false;
}
g_emit(p_t, "else {");
let v1893 = false;
let v1894 = g_accept(p_t, "if");
if (v1894) {
let v1896 = g_conditional(p_t);
v1893 = v1896;
}
else {
let v1898 = g_block(p_t);
v1893 = v1898;
}
g_emit(p_t, "}");
let v1899 = v1890;
if (v1899) {
v1899 = v1893; }
return v1899;
}
function g_matchArms(p_t) {
let v1902 = g_expression(p_t, 1n);
let v1903 = v1902;
let v1904 = g_storeTemp(p_t, v1903.m_kind, v1903.m_code);
let v1905 = v1904;
g_requireToken(p_t, "{");
let v1906 = rt_dictionary();
let v1907 = v1906;
let v1908 = true;
let v1909 = false;
let v1910 = true;
while (true) {
let v1911 = g_peek(p_t);
if (!(!rt_eq(v1911, "}"))) break;
if (v1909) {
g_error(p_t, "unreachable match arm");
}
let v1914 = "";
if ((!v1908)) {
v1914 = "else ";
}
let v1916 = rt_lookup(p_t, "scope");
let v1917 = v1916;
let v1918 = g_key("payload", v1905.m_kind);
let v1919 = rt_lookup(p_t, v1918);
let v1920 = v1919;
let v1921 = g_accept(p_t, "_");
if (v1921) {
v1909 = true;
let v1923 = rt_concat(v1914, "{");
g_emit(p_t, v1923);
}
else {
let v1924 = g_key("enum", v1905.m_kind);
let v1925 = rt_lookup(p_t, v1924);
if (!rt_eq(v1925, "")) {
let v1927 = g_peek(p_t);
let v1928 = !rt_eq(v1927, v1905.m_kind);
if (!v1928) {
let v1929 = rt_lookup(p_t, "pos");
let v1930 = rt_number(v1929);
let v1931 = rt_add(v1930, 1n);
let v1932 = rt_digits(v1931);
let v1933 = rt_lookup(p_t, v1932);
v1928 = !rt_eq(v1933, "::"); }
if (v1928) {
g_error(p_t, "expected qualified enum variant");
}
let v1935 = g_atom(p_t);
let v1936 = v1935;
g_same(p_t, v1905.m_kind, v1936.m_kind);
let v1937 = rt_hasKey(v1907, v1936.m_code);
if (v1937) {
g_error(p_t, "duplicate enum arm");
}
rt_put(v1907, v1936.m_code, "yes");
let v1939 = 1n;
let v1940 = rt_hasKey(v1907, "count");
if (v1940) {
let v1942 = rt_lookup(v1907, "count");
let v1943 = rt_number(v1942);
let v1944 = rt_add(v1943, 1n);
v1939 = v1944;
}
let v1945 = rt_digits(v1939);
rt_put(v1907, "count", v1945);
let v1946 = rt_digits(v1939);
let v1947 = g_key("enum", v1905.m_kind);
let v1948 = rt_lookup(p_t, v1947);
v1909 = rt_eq(v1946, v1948);
if (v1909) {
let v1950 = rt_concat(v1914, "{");
g_emit(p_t, v1950);
}
else {
let v1952 = rt_concat(v1914, "if (");
let v1953 = g_cat(v1905.m_code, "==", v1936.m_code);
let v1954 = g_cat(v1952, v1953, ") {");
g_emit(p_t, v1954);
}
}
else {
let v1955 = g_key("optional", v1905.m_kind);
let v1956 = rt_lookup(p_t, v1955);
if (!rt_eq(v1956, "")) {
let v1958 = g_take(p_t);
let v1959 = v1958;
let v1960 = !rt_eq(v1959, "Some");
if (v1960) {
v1960 = !rt_eq(v1959, "None"); }
if (v1960) {
g_error(p_t, "expected Some or None");
}
let v1962 = rt_hasKey(v1907, v1959);
if (v1962) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v1907, v1959, "yes");
let v1964 = rt_concat(v1905.m_code, ".ok");
let v1965 = v1964;
if (rt_eq(v1959, "Some")) {
g_requireToken(p_t, "(");
let v1967 = g_identifier(p_t);
let v1968 = v1967;
g_requireToken(p_t, ")");
let v1969 = g_fresh(p_t);
let v1970 = v1969;
let v1971 = g_key("parent", v1970);
rt_put(p_t, v1971, v1917);
rt_put(p_t, "scope", v1970);
let v1972 = g_key("optional", v1905.m_kind);
let v1973 = rt_lookup(p_t, v1972);
let v1974 = rt_concat(v1905.m_code, ".val");
g_bind(p_t, v1968, v1973, v1974, false);
}
else {
let v1976 = rt_concat("!", v1965);
v1965 = v1976;
}
if (v1908) {
let v1978 = g_cat("if (", v1965, ") {");
g_emit(p_t, v1978);
}
else {
g_emit(p_t, "else {");
v1909 = true;
}
}
else {
let v1980 = !rt_eq(v1920, "");
if (!v1980) {
let v1981 = g_parsingTemplate(p_t);
let v1982 = v1981;
if (v1982) {
let v1983 = g_peek(p_t);
let v1984 = rt_eq(v1983, "Ok");
if (!v1984) {
let v1985 = g_peek(p_t);
v1984 = rt_eq(v1985, "Err"); }
v1982 = v1984; }
v1980 = v1982; }
if (v1980) {
let v1987 = g_take(p_t);
let v1988 = v1987;
let v1989 = !rt_eq(v1988, "Ok");
if (v1989) {
v1989 = !rt_eq(v1988, "Err"); }
if (v1989) {
g_error(p_t, "expected Ok or Err");
}
let v1991 = rt_lookup(v1907, v1988);
if (!rt_eq(v1991, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1907, v1988, "yes");
g_requireToken(p_t, "(");
let v1993 = g_identifier(p_t);
let v1994 = v1993;
g_requireToken(p_t, ")");
let v1995 = g_fresh(p_t);
let v1996 = v1995;
let v1997 = g_key("parent", v1996);
rt_put(p_t, v1997, v1917);
rt_put(p_t, "scope", v1996);
let v1998 = rt_concat(v1905.m_code, ".ok");
let v1999 = v1998;
if (rt_eq(v1988, "Err")) {
let v2001 = rt_concat("!", v1999);
v1999 = v2001;
}
if (v1908) {
let v2003 = g_cat("if (", v1999, ") {");
g_emit(p_t, v2003);
}
else {
g_emit(p_t, "else {");
v1909 = true;
}
let v2005 = g_parsingTemplate(p_t);
if (v2005) {
let v2007 = g_fresh(p_t);
g_bind(p_t, v1994, "Generic", v2007, false);
}
else {
if (rt_eq(v1988, "Ok")) {
let v2009 = rt_concat(v1905.m_code, ".val");
g_bind(p_t, v1994, v1920, v2009, false);
}
else {
let v2011 = rt_concat(v1905.m_code, ".err");
g_bind(p_t, v1994, "Str", v2011, false);
}
}
}
else {
let v2013 = g_accept(p_t, "-");
let v2014 = v2013;
let v2015 = g_peek(p_t);
let v2016 = v2015;
let v2017 = rt_byteAt(v2016, 0n);
let v2018 = g_digit(v2017);
let v2019 = (!v2018);
if (v2019) {
let v2020 = rt_byteAt(v2016, 0n);
v2019 = (v2020!=34n); }
let v2021 = v2019;
if (v2021) {
v2021 = !rt_eq(v2016, "true"); }
let v2022 = v2021;
if (v2022) {
v2022 = !rt_eq(v2016, "false"); }
if (v2022) {
g_error(p_t, "expected literal or _");
}
let v2024 = g_key("floatKind", v2016);
let v2025 = rt_lookup(p_t, v2024);
if (!rt_eq(v2025, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v2027 = g_atom(p_t);
let v2028 = v2027;
let v2029 = v2016;
if (v2014) {
g_same(p_t, "Int", v2028.m_kind);
let v2031 = rt_concat("-", v2028.m_code);
let v2032 = g_Expr("Int", v2031);
v2028 = v2032;
if (!rt_eq(v2016, "0")) {
let v2034 = rt_concat("-", v2016);
v2029 = v2034;
}
}
let v2035 = rt_lookup(v1907, v2029);
if (!rt_eq(v2035, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1907, v2029, "yes");
let v2037 = g_combine(p_t, "==", v1905, v2028);
let v2038 = v2037;
let v2039 = rt_lookup(v1907, "true");
let v2040 = !rt_eq(v2039, "");
if (v2040) {
let v2041 = rt_lookup(v1907, "false");
v2040 = !rt_eq(v2041, ""); }
if (v2040) {
v1909 = true;
g_emit(p_t, "else {");
}
else {
let v2044 = rt_concat(v1914, "if (");
let v2045 = g_cat(v2044, v2038.m_code, ") {");
g_emit(p_t, v2045);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v2046 = g_block(p_t);
if ((!v2046)) {
v1910 = false;
}
rt_put(p_t, "scope", v1917);
g_emit(p_t, "}");
v1908 = false;
let v2048 = g_peek(p_t);
if (!rt_eq(v2048, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1909)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v2051 = g_take(p_t);
return v1910;
}
function g_returnValue(p_t, p_value) {
let v2054 = g_inFrame(p_t);
if (v2054) {
if (!rt_eq(p_value, "")) {
let v2057 = rt_lookup(p_t, "return");
let v2058 = g_typename(v2057);
let v2059 = g_cat("*(", v2058, " *)self->value = ");
let v2060 = g_cat(v2059, p_value, ";");
g_emit(p_t, v2060);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v2064 = g_cat("return ", p_value, ";");
g_emit(p_t, v2064);
}
}
}
function g_debugPoint(p_t) {
let v2067 = rt_lookup(p_t, "pos");
let v2068 = g_key("line", v2067);
let v2069 = rt_lookup(p_t, v2068);
let v2070 = v2069;
let v2071 = rt_eq(v2070, "");
if (!v2071) {
let v2072 = g_parsingTemplate(p_t);
v2071 = v2072; }
if (v2071) {
return;
}
let v2074 = rt_lookup(p_t, "scope");
let v2075 = v2074;
let v2076 = "";
while (true) {
if (!(!rt_eq(v2075, ""))) break;
let v2078 = g_key("visible", v2075);
let v2079 = rt_lookup(p_t, v2078);
let v2080 = rt_concat(v2079, v2076);
v2076 = v2080;
let v2081 = g_key("parent", v2075);
let v2082 = rt_lookup(p_t, v2081);
v2075 = v2082;
}
let v2083 = rt_lookup(p_t, "debugFn");
let v2084 = g_cat("rt_debug(\"", v2083, "\",");
let v2085 = v2084;
let v2086 = g_cat(v2085, v2070, ",{");
let v2087 = g_cat(v2086, v2076, "});");
g_emit(p_t, v2087);
}
function g_statement(p_t) {
let v2090 = rt_lookup(p_t, "debugFile");
if (!rt_eq(v2090, "")) {
g_debugPoint(p_t);
}
let v2092 = "";
let v2093 = g_peek(p_t);
if (!rt_eq(v2093, "return")) {
let v2095 = g_saveRoots(p_t);
v2092 = v2095;
}
let v2096 = g_accept(p_t, "match");
if (v2096) {
let v2098 = g_matchArms(p_t);
let v2099 = v2098;
g_restoreRoots(p_t, v2092);
return v2099;
}
let v2100 = g_accept(p_t, "if");
if (v2100) {
let v2102 = g_conditional(p_t);
let v2103 = v2102;
g_restoreRoots(p_t, v2092);
return v2103;
}
let v2104 = g_accept(p_t, "while");
if (v2104) {
g_emit(p_t, "while (true) {");
let v2106 = g_native(p_t);
if (v2106) {
g_emit(p_t, "rt_collect();");
}
let v2108 = g_expression(p_t, 1n);
let v2109 = v2108;
g_same(p_t, "Bool", v2109.m_kind);
g_restoreRoots(p_t, v2092);
let v2110 = g_cat("if (!(", v2109.m_code, ")) break;");
g_emit(p_t, v2110);
let v2111 = g_block(p_t);
g_restoreRoots(p_t, v2092);
g_emit(p_t, "}");
return false;
}
let v2112 = g_accept(p_t, "return");
if (v2112) {
let v2114 = rt_lookup(p_t, "return");
let v2115 = v2114;
let v2116 = g_peek(p_t);
if (rt_eq(v2116, ";")) {
g_same(p_t, v2115, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v2115);
let v2119 = g_expression(p_t, 1n);
let v2120 = v2119;
rt_put(p_t, "hint", "");
if (rt_eq(v2120.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v2115, v2120.m_kind);
g_returnValue(p_t, v2120.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v2122 = g_peek(p_t);
let v2123 = rt_eq(v2122, "var");
if (!v2123) {
let v2124 = g_peek(p_t);
v2123 = rt_eq(v2124, "let"); }
if (v2123) {
let v2126 = g_take(p_t);
let v2127 = rt_eq(v2126, "var");
let v2128 = g_identifier(p_t);
let v2129 = v2128;
let v2130 = "";
let v2131 = g_accept(p_t, ":");
if (v2131) {
let v2133 = g_kindOf(p_t);
v2130 = v2133;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v2130);
let v2134 = g_expression(p_t, 1n);
let v2135 = v2134;
rt_put(p_t, "hint", "");
let v2136 = g_accept(p_t, "?");
if (v2136) {
let v2138 = rt_lookup(p_t, "return");
let v2139 = v2138;
let v2140 = g_key("payload", v2135.m_kind);
let v2141 = rt_lookup(p_t, v2140);
let v2142 = v2141;
let v2143 = g_parsingTemplate(p_t);
if (v2143) {
let v2145 = g_Expr("Generic", "");
v2135 = v2145;
}
else {
let v2147 = rt_eq(v2142, "");
if (!v2147) {
let v2148 = g_key("payload", v2139);
let v2149 = rt_lookup(p_t, v2148);
v2147 = rt_eq(v2149, ""); }
if (v2147) {
g_error(p_t, "? needs a Result value and return type");
}
let v2151 = rt_concat(v2135.m_code, ".err");
let v2152 = g_variant(p_t, v2139, false, v2151);
let v2153 = v2152;
let v2154 = g_cat("if (!", v2135.m_code, ".ok) {");
g_emit(p_t, v2154);
g_returnValue(p_t, v2153);
g_emit(p_t, "}");
let v2155 = rt_concat(v2135.m_code, ".val");
let v2156 = g_Expr(v2142, v2155);
v2135 = v2156;
}
}
if (!rt_eq(v2130, "")) {
g_same(p_t, v2130, v2135.m_kind);
}
let v2158 = g_fresh(p_t);
let v2159 = g_localSlot(p_t, v2135.m_kind, v2158);
let v2160 = v2159;
g_bind(p_t, v2129, v2135.m_kind, v2160, v2127);
let v2161 = g_declaration(p_t, v2135.m_kind, v2160);
let v2162 = rt_concat(v2135.m_code, ";");
let v2163 = g_cat(v2161, " = ", v2162);
g_emit(p_t, v2163);
g_restoreRoots(p_t, v2092);
g_root(p_t, v2135.m_kind, v2160);
}
else {
let v2165 = rt_lookup(p_t, "pos");
let v2166 = rt_number(v2165);
let v2167 = rt_add(v2166, 1n);
let v2168 = rt_digits(v2167);
let v2169 = rt_lookup(p_t, v2168);
let v2170 = v2169;
let v2171 = rt_eq(v2170, "=");
if (!v2171) {
v2171 = rt_eq(v2170, "+="); }
let v2172 = v2171;
if (!v2172) {
v2172 = rt_eq(v2170, "-="); }
let v2173 = v2172;
if (!v2173) {
v2173 = rt_eq(v2170, "*="); }
if (v2173) {
let v2175 = rt_lookup(p_t, "pos");
let v2176 = v2175;
let v2177 = g_identifier(p_t);
let v2178 = g_variable(p_t, v2177, v2176);
let v2179 = v2178;
let v2180 = g_key("mut", v2179.m_code);
let v2181 = rt_lookup(p_t, v2180);
if (rt_eq(v2181, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v2183 = g_take(p_t);
let v2184 = v2183;
let v2185 = g_expression(p_t, 1n);
let v2186 = v2185;
g_same(p_t, v2179.m_kind, v2186.m_kind);
if (!rt_eq(v2184, "=")) {
let v2188 = rt_cut(v2184, 0n, 1n);
let v2189 = g_combine(p_t, v2188, v2179, v2186);
v2186 = v2189;
}
let v2190 = rt_concat(v2186.m_code, ";");
let v2191 = g_cat(v2179.m_code, " = ", v2190);
g_emit(p_t, v2191);
}
else {
let v2193 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v2092);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v2196 = rt_lookup(p_t, "scope");
let v2197 = v2196;
let v2198 = g_fresh(p_t);
let v2199 = v2198;
let v2200 = g_key("parent", v2199);
rt_put(p_t, v2200, v2197);
rt_put(p_t, "scope", v2199);
let v2201 = false;
while (true) {
let v2202 = g_peek(p_t);
if (!(!rt_eq(v2202, "}"))) break;
if (v2201) {
g_error(p_t, "unreachable statement");
}
let v2205 = g_statement(p_t);
v2201 = v2205;
}
let v2206 = g_take(p_t);
rt_put(p_t, "scope", v2197);
return v2201;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v2209 = rt_lookup(p_t, "return");
let v2210 = v2209;
let v2211 = "0";
let v2212 = "NULL";
if (!rt_eq(v2210, "Unit")) {
let v2214 = g_typename(v2210);
let v2215 = g_cat("sizeof(", v2214, ")");
v2211 = v2215;
let v2216 = g_managed(v2210);
if (v2216) {
let v2218 = g_typename(v2210);
let v2219 = rt_concat("rt_trace_", v2218);
v2212 = v2219;
}
}
let v2220 = rt_lookup(p_t, "slots");
let v2221 = g_cat("typedef struct { ", v2220, "} ");
let v2222 = g_cat(v2221, p_frameType, ";");
g_declareType(p_t, v2222);
let v2223 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v2224 = v2223;
let v2225 = rt_lookup(p_t, "traces");
let v2226 = g_cat(p_frameType, " *v = p; (void)v; ", v2225);
let v2227 = v2226;
let v2228 = g_cat(v2224, v2227, "}");
g_declareType(p_t, v2228);
let v2229 = g_key("header", p_name);
let v2230 = rt_lookup(p_t, v2229);
let v2231 = rt_concat(v2230, " {");
g_emit(p_t, v2231);
let v2232 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v2233 = v2232;
let v2234 = g_cat("sizeof(", p_frameType, "), trace_");
let v2235 = g_cat(v2234, p_frameType, ", ");
let v2236 = v2235;
let v2237 = rt_concat(v2212, ");");
let v2238 = g_cat(v2211, ", ", v2237);
let v2239 = g_cat(v2233, v2236, v2238);
g_emit(p_t, v2239);
let v2240 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v2240);
let v2241 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v2241);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
rt_put(p_t, "debugFn", p_name);
let v2244 = g_key("body", p_name);
let v2245 = rt_lookup(p_t, v2244);
rt_put(p_t, "pos", v2245);
let v2246 = g_key("space", p_name);
let v2247 = rt_lookup(p_t, v2246);
rt_put(p_t, "currentSpace", v2247);
let v2248 = g_key("generic", p_name);
let v2249 = rt_lookup(p_t, v2248);
let v2250 = v2249;
if (!rt_eq(v2250, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v2250);
rt_put(p_t, "concrete", "Generic");
}
else {
let v2253 = g_key("substitution", p_name);
let v2254 = rt_lookup(p_t, v2253);
rt_put(p_t, "typeVar", v2254);
let v2255 = g_key("actual", p_name);
let v2256 = rt_lookup(p_t, v2255);
rt_put(p_t, "concrete", v2256);
}
let v2257 = g_key("fn", p_name);
let v2258 = rt_lookup(p_t, v2257);
let v2259 = v2258;
rt_put(p_t, "return", v2259);
let v2260 = g_fresh(p_t);
rt_put(p_t, "scope", v2260);
let v2261 = 0n;
let v2262 = g_key("param", p_name);
let v2263 = v2262;
let v2264 = g_key("async", p_name);
let v2265 = rt_lookup(p_t, v2264);
let v2266 = v2265;
rt_put(p_t, "suspends", v2266);
let v2267 = g_key("symbol", p_name);
let v2268 = rt_lookup(p_t, v2267);
let v2269 = rt_concat("Frame_", v2268);
let v2270 = v2269;
let v2271 = g_key("symbol", p_name);
let v2272 = rt_lookup(p_t, v2271);
let v2273 = rt_concat("resume_", v2272);
let v2274 = v2273;
let v2275 = g_inFrame(p_t);
if (v2275) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v2277 = g_cat("static void ", v2274, "(Future self) {");
g_emit(p_t, v2277);
let v2278 = rt_concat(v2270, " *f = self->frame; (void)f;");
g_emit(p_t, v2278);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v2280 = g_key("header", p_name);
let v2281 = rt_lookup(p_t, v2280);
let v2282 = rt_concat(v2281, " {");
g_emit(p_t, v2282);
if (!rt_eq(v2266, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v2284 = g_native(p_t);
if (v2284) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v2286 = rt_digits(v2261);
let v2287 = g_key(v2263, v2286);
let v2288 = rt_lookup(p_t, v2287);
if (!(!rt_eq(v2288, ""))) break;
let v2290 = rt_digits(v2261);
let v2291 = g_key(v2263, v2290);
let v2292 = rt_lookup(p_t, v2291);
let v2293 = v2292;
let v2294 = g_parameterKind(p_t, p_name, v2261);
let v2295 = v2294;
let v2296 = rt_concat("p_", v2293);
let v2297 = v2296;
let v2298 = g_localSlot(p_t, v2295, v2297);
let v2299 = v2298;
let v2300 = g_inFrame(p_t);
if (v2300) {
let v2302 = rt_lookup(p_t, "initSlots");
let v2303 = g_cat(v2299, " = ", v2297);
let v2304 = g_cat(v2302, v2303, "; ");
rt_put(p_t, "initSlots", v2304);
}
g_bind(p_t, v2293, v2295, v2299, false);
g_root(p_t, v2295, v2299);
let v2305 = rt_add(v2261, 1n);
v2261 = v2305;
}
let v2306 = g_native(p_t);
if (v2306) {
g_emit(p_t, "rt_collect();");
}
let v2308 = g_block(p_t);
let v2309 = v2308;
let v2310 = !rt_eq(v2259, "Unit");
if (v2310) {
v2310 = (!v2309); }
if (v2310) {
let v2312 = rt_concat("missing return in ", p_name);
g_error(p_t, v2312);
}
if ((!v2309)) {
let v2314 = g_inFrame(p_t);
if (v2314) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v2317 = g_inFrame(p_t);
if (v2317) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v2266, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v2320 = g_inFrame(p_t);
let v2321 = v2320;
if (v2321) {
let v2322 = g_parsingTemplate(p_t);
v2321 = (!v2322); }
if (v2321) {
g_taskConstructor(p_t, p_name, v2270, v2274);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v2326 = rt_concat(p_name, "Host");
let v2327 = rt_lookup(p_t, v2326);
if (rt_eq(v2327, "")) {
return "";
}
let v2329 = g_cat("selfhost/", p_name, p_suffix);
let v2330 = rt_resource(v2329);
let v2331 = rt_concat("\n", v2330);
return v2331;
}
function g_extensions(p_t, p_suffix) {
let v2334 = g_extension(p_t, "streams", p_suffix);
let v2335 = g_extension(p_t, "sqlite", p_suffix);
let v2336 = g_extension(p_t, "network", p_suffix);
let v2337 = g_cat(v2334, v2335, v2336);
let v2338 = v2337;
let v2339 = g_extension(p_t, "server", p_suffix);
let v2340 = v2339;
if (!rt_eq(v2340, "")) {
let v2342 = rt_concat("selfhost/channels", p_suffix);
let v2343 = rt_resource(v2342);
let v2344 = g_cat(v2340, "\n", v2343);
v2340 = v2344;
}
let v2345 = g_extension(p_t, "parallel", p_suffix);
let v2346 = g_extension(p_t, "redis", p_suffix);
let v2347 = rt_concat(v2345, v2346);
let v2348 = v2347;
let v2349 = g_extension(p_t, "download", p_suffix);
let v2350 = g_cat(v2338, v2348, v2349);
let v2351 = g_extension(p_t, "scheduler", p_suffix);
let v2352 = g_cat(v2350, v2340, v2351);
return v2352;
}
function g_compile(p_file, p_mode, p_css, p_source, p_debug) {
let v2355 = rt_dictionary();
let v2356 = v2355;
if (p_debug) {
rt_put(v2356, "debugFile", p_file);
}
rt_put(v2356, "counter", "0");
let v2358 = rt_eq(p_mode, "--web");
let v2359 = rt_eq(p_mode, "--c");
if (!v2359) {
v2359 = rt_eq(p_mode, "--native"); }
let v2360 = v2359;
if (v2360) {
rt_put(v2356, "native", "yes");
}
if (v2358) {
rt_put(v2356, "web", "yes");
}
rt_put(v2356, "nextToken", "5");
g_lex(v2356, p_file, p_source);
let v2363 = g_peek(v2356);
let v2364 = v2363;
let v2365 = !rt_eq(v2364, "");
if (v2365) {
v2365 = !rt_eq(v2364, "enum"); }
let v2366 = v2365;
if (v2366) {
v2366 = !rt_eq(v2364, "async"); }
let v2367 = v2366;
if (v2367) {
v2367 = !rt_eq(v2364, "fn"); }
let v2368 = v2367;
if (v2368) {
v2368 = !rt_eq(v2364, "mod"); }
let v2369 = v2368;
if (v2369) {
v2369 = !rt_eq(v2364, "struct"); }
let v2370 = v2369;
if (v2370) {
v2370 = !rt_eq(v2364, "interface"); }
let v2371 = v2370;
if (v2371) {
v2371 = !rt_eq(v2364, "impl"); }
if (v2371) {
rt_put(v2356, "0", "fn");
rt_put(v2356, "1", "main");
rt_put(v2356, "2", "(");
rt_put(v2356, "3", ")");
rt_put(v2356, "4", "{");
let v2373 = rt_lookup(v2356, "nextToken");
let v2374 = v2373;
let v2375 = rt_number(v2374);
let v2376 = rt_sub(v2375, 1n);
let v2377 = rt_digits(v2376);
let v2378 = v2377;
rt_put(v2356, v2378, "}");
let v2379 = rt_concat("@", v2374);
let v2380 = rt_concat("@", v2378);
let v2381 = rt_lookup(v2356, v2380);
rt_put(v2356, v2379, v2381);
let v2382 = rt_number(v2374);
let v2383 = rt_add(v2382, 1n);
let v2384 = rt_digits(v2383);
rt_put(v2356, "nextToken", v2384);
rt_put(v2356, "pos", "0");
}
g_library(v2356);
let v2385 = g_scan(v2356, p_file, "", 0n, false);
let v2386 = v2385;
let v2387 = g_standardLibrary(v2356, v2386);
let v2388 = v2387;
let v2389 = rt_lookup(v2356, "fn:main");
let v2390 = !rt_eq(v2389, "Unit");
if (!v2390) {
let v2391 = rt_lookup(v2356, "params:main");
v2390 = !rt_eq(v2391, ""); }
if (v2390) {
g_error(v2356, "expected fn main()");
}
let v2393 = 0n;
let v2394 = rt_digits(v2388);
rt_put(v2356, "count", v2394);
while (true) {
let v2395 = rt_lookup(v2356, "count");
let v2396 = rt_number(v2395);
if (!((v2393<v2396))) break;
let v2398 = rt_digits(v2393);
let v2399 = g_key("function", v2398);
let v2400 = rt_lookup(v2356, v2399);
let v2401 = v2400;
g_body(v2356, v2401);
let v2402 = rt_add(v2393, 1n);
v2393 = v2402;
}
let v2403 = "g_main();";
let v2404 = rt_lookup(v2356, "schedulerHost");
if (!rt_eq(v2404, "")) {
let v2406 = rt_concat(v2403, " rt_dispatch();");
v2403 = v2406;
}
if (v2360) {
let v2408 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v2403, " return 0; }");
g_emit(v2356, v2408);
let v2409 = rt_lookup(v2356, "types");
let v2410 = rt_lookup(v2356, "prototypes");
let v2411 = rt_concat(v2409, v2410);
let v2412 = v2411;
let v2413 = rt_resource("selfhost/runtime.c");
let v2414 = v2413;
let v2415 = rt_lookup(v2356, "io");
if (rt_eq(v2415, "yes")) {
let v2417 = rt_resource("selfhost/io.c");
let v2418 = g_cat(v2414, "\n", v2417);
v2414 = v2418;
}
let v2419 = rt_lookup(v2356, "serverHost");
let v2420 = !rt_eq(v2419, "");
if (!v2420) {
let v2421 = rt_lookup(v2356, "redisHost");
v2420 = !rt_eq(v2421, ""); }
if (v2420) {
let v2423 = rt_concat("#define GRAN_SERVER 1\n", v2414);
v2414 = v2423;
}
let v2424 = g_extensions(v2356, ".c");
let v2425 = rt_concat(v2414, v2424);
let v2426 = rt_finish(v2356);
let v2427 = rt_concat(v2412, v2426);
let v2428 = g_cat(v2425, "\n", v2427);
return v2428;
}
let v2429 = rt_resource("granlang/core.js");
let v2430 = rt_resource("selfhost/values.js");
let v2431 = g_cat(v2429, "\n", v2430);
let v2432 = v2431;
if (v2358) {
let v2434 = "";
if (!rt_eq(p_css, "")) {
let v2436 = rt_readText(p_css);
v2434 = v2436;
}
let v2437 = rt_lookup(v2356, "fn:update");
let v2438 = !rt_eq(v2437, "Unit");
if (!v2438) {
let v2439 = rt_lookup(v2356, "params:update");
v2438 = !rt_eq(v2439, "Str:Str:"); }
if (v2438) {
g_error(v2356, "web target requires fn update(action: String, value: String)");
}
let v2441 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v2442 = g_cat(v2441, v2434, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v2443 = v2442;
let v2444 = rt_resource("granlang/browser.js");
let v2445 = g_cat(v2432, "\n", v2444);
let v2446 = v2445;
let v2447 = g_cat(v2443, v2446, "\n");
let v2448 = rt_finish(v2356);
let v2449 = g_cat(v2447, v2448, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v2449;
}
let v2450 = rt_concat("reset(); ", v2403);
g_emit(v2356, v2450);
let v2451 = rt_resource("selfhost/node.js");
let v2452 = v2451;
if (p_debug) {
let v2454 = rt_resource("selfhost/debug.js");
let v2455 = g_cat(v2452, "\n", v2454);
v2452 = v2455;
}
let v2456 = rt_lookup(v2356, "io");
if (rt_eq(v2456, "yes")) {
let v2458 = rt_resource("selfhost/io.js");
let v2459 = g_cat(v2452, "\n", v2458);
v2452 = v2459;
}
let v2460 = g_cat("\"use strict\";\n", v2432, "\n");
let v2461 = g_extensions(v2356, ".js");
let v2462 = rt_concat(v2452, v2461);
let v2463 = rt_finish(v2356);
let v2464 = rt_concat("\n", v2463);
let v2465 = g_cat(v2460, v2462, v2464);
return v2465;
}
function g_main() {
let v2468 = rt_argument(1n);
let v2469 = v2468;
if (rt_eq(v2469, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v2471 = rt_eq(v2469, "--help");
if (!v2471) {
v2471 = rt_eq(v2469, ""); }
if (v2471) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v2473 = !rt_eq(v2469, "build");
if (v2473) {
v2473 = !rt_eq(v2469, "check"); }
let v2474 = v2473;
if (v2474) {
v2474 = !rt_eq(v2469, "run"); }
let v2475 = v2474;
if (v2475) {
v2475 = !rt_eq(v2469, "debug"); }
if (v2475) {
rt_fail("expected build, check or run (use --help)");
}
let v2477 = "--js";
let v2478 = "";
let v2479 = "";
let v2480 = "";
let v2481 = false;
let v2482 = 2n;
while (true) {
let v2483 = rt_argument(v2482);
if (!(!rt_eq(v2483, ""))) break;
let v2485 = rt_argument(v2482);
let v2486 = v2485;
let v2487 = rt_eq(v2486, "--web");
if (!v2487) {
v2487 = rt_eq(v2486, "--js"); }
let v2488 = v2487;
if (!v2488) {
v2488 = rt_eq(v2486, "--native"); }
let v2489 = v2488;
if (!v2489) {
v2489 = rt_eq(v2486, "--c"); }
if (v2489) {
v2477 = v2486;
}
else {
if (rt_eq(v2486, "--stdin")) {
v2481 = true;
}
else {
if (rt_eq(v2486, "-o")) {
let v2493 = rt_add(v2482, 1n);
v2482 = v2493;
let v2494 = rt_argument(v2482);
v2479 = v2494;
if (rt_eq(v2479, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2486, "--css")) {
let v2497 = rt_add(v2482, 1n);
v2482 = v2497;
let v2498 = rt_argument(v2482);
v2480 = v2498;
if (rt_eq(v2480, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2500 = rt_eq(v2478, "");
if (v2500) {
let v2501 = rt_byteAt(v2486, 0n);
v2500 = (v2501!=45n); }
if (v2500) {
v2478 = v2486;
}
else {
let v2504 = rt_concat("unexpected argument ", v2486);
rt_fail(v2504);
}
}
}
}
}
let v2505 = rt_add(v2482, 1n);
v2482 = v2505;
}
if (rt_eq(v2478, "")) {
rt_fail("missing source path");
}
let v2507 = !rt_eq(v2480, "");
if (v2507) {
v2507 = !rt_eq(v2477, "--web"); }
if (v2507) {
rt_fail("--css needs --web");
}
let v2509 = rt_eq(v2469, "build");
if (v2509) {
v2509 = rt_eq(v2479, ""); }
if (v2509) {
rt_fail("build requires -o OUTPUT");
}
let v2511 = !rt_eq(v2469, "build");
if (v2511) {
v2511 = !rt_eq(v2479, ""); }
if (v2511) {
rt_fail("-o requires build");
}
let v2513 = rt_eq(v2469, "run");
if (v2513) {
v2513 = !rt_eq(v2477, "--js"); }
if (v2513) {
rt_fail("run uses JS, use build for other targets");
}
let v2515 = rt_eq(v2469, "debug");
if (v2515) {
v2515 = !rt_eq(v2477, "--js"); }
if (v2515) {
rt_fail("debug uses JS");
}
let v2517 = "";
if (v2481) {
if (!rt_eq(v2469, "check")) {
rt_fail("--stdin requires check");
}
let v2520 = rt_dictionary();
let v2521 = v2520;
let v2522 = rt_hostRead(v2521, "", true);
v2517 = v2522;
let v2523 = rt_hasKey(v2521, "error");
if (v2523) {
let v2525 = rt_lookup(v2521, "error");
rt_fail(v2525);
}
}
else {
let v2527 = rt_readText(v2478);
v2517 = v2527;
}
let v2528 = g_compile(v2478, v2477, v2480, v2517, rt_eq(v2469, "debug"));
let v2529 = v2528;
if (rt_eq(v2469, "check")) {
return;
}
let v2531 = rt_eq(v2469, "run");
if (!v2531) {
v2531 = rt_eq(v2469, "debug"); }
if (v2531) {
rt_executeJS(v2529);
return;
}
if (rt_eq(v2477, "--native")) {
rt_linkNative(v2479, v2529);
}
else {
rt_saveText(v2479, v2529);
}
}
reset(); g_main();
