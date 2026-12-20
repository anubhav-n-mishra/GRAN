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
let v224 = rt_digits(v45);
rt_put(p_t, v224, v217);
let v225 = rt_digits(v45);
let v226 = rt_concat("@", v225);
rt_put(p_t, v226, v76);
let v227 = rt_add(v45, 1n);
v45 = v227;
}
}
}
}
let v228 = rt_digits(v45);
let v229 = rt_concat("@", v228);
let v230 = rt_sub(v53, v52);
let v231 = rt_add(v230, 1n);
let v232 = g_location(p_file, v51, v231);
rt_put(p_t, v229, v232);
let v233 = rt_digits(v50);
rt_put(p_t, "pos", v233);
let v234 = rt_add(v45, 1n);
let v235 = rt_digits(v234);
rt_put(p_t, "nextToken", v235);
}
function g_peek(p_t) {
let v238 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v238, "")) {
return "=";
}
let v240 = rt_lookup(p_t, "pos");
let v241 = rt_lookup(p_t, v240);
return v241;
}
function g_errorAt(p_t, p_token, p_message) {
let v244 = rt_concat("@", p_token);
let v245 = rt_lookup(p_t, v244);
let v246 = v245;
let v247 = rt_lookup(p_t, p_token);
let v248 = v247;
if (rt_eq(v248, "")) {
v248 = "end of file";
}
let v250 = g_cat(v246, ": ", p_message);
let v251 = g_cat(v250, ", found ", v248);
rt_fail(v251);
}
function g_error(p_t, p_message) {
let v254 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v254, "")) {
let v256 = rt_lookup(p_t, "pendingEquals");
let v257 = g_cat(v256, ": ", p_message);
rt_fail(v257);
}
let v258 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v258, p_message);
}
function g_take(p_t) {
let v261 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v261, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v263 = g_peek(p_t);
let v264 = v263;
if (rt_eq(v264, "")) {
g_error(p_t, "unexpected end of file");
}
let v266 = rt_lookup(p_t, "pos");
let v267 = rt_number(v266);
let v268 = rt_add(v267, 1n);
let v269 = rt_digits(v268);
rt_put(p_t, "pos", v269);
return v264;
}
function g_accept(p_t, p_word) {
let v272 = g_peek(p_t);
if (rt_eq(v272, p_word)) {
let v274 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v277 = g_accept(p_t, p_word);
if ((!v277)) {
let v279 = rt_concat("expected ", p_word);
g_error(p_t, v279);
}
}
function g_identifier(p_t) {
let v282 = g_peek(p_t);
let v283 = v282;
let v284 = rt_byteAt(v283, 0n);
let v285 = g_letter(v284);
let v286 = (!v285);
if (!v286) {
v286 = rt_eq(v283, "true"); }
let v287 = v286;
if (!v287) {
v287 = rt_eq(v283, "false"); }
let v288 = v287;
if (!v288) {
v288 = rt_eq(v283, "if"); }
let v289 = v288;
if (!v289) {
v289 = rt_eq(v283, "while"); }
let v290 = v289;
if (!v290) {
v290 = rt_eq(v283, "else"); }
let v291 = v290;
if (!v291) {
v291 = rt_eq(v283, "let"); }
let v292 = v291;
if (!v292) {
v292 = rt_eq(v283, "var"); }
let v293 = v292;
if (!v293) {
v293 = rt_eq(v283, "return"); }
let v294 = v293;
if (!v294) {
v294 = rt_eq(v283, "struct"); }
let v295 = v294;
if (!v295) {
v295 = rt_eq(v283, "fn"); }
let v296 = v295;
if (!v296) {
v296 = rt_eq(v283, "match"); }
if (v296) {
g_error(p_t, "expected identifier");
}
let v298 = g_take(p_t);
return v298;
}
function g_scalarInt(p_k) {
let v301 = rt_eq(p_k, "Int");
if (!v301) {
v301 = rt_eq(p_k, "UInt"); }
let v302 = v301;
if (!v302) {
v302 = rt_eq(p_k, "Byte"); }
return v302;
}
function g_floating(p_k) {
let v305 = rt_eq(p_k, "F32");
if (!v305) {
v305 = rt_eq(p_k, "F64"); }
return v305;
}
function g_closeType(p_t) {
let v308 = g_peek(p_t);
if (rt_eq(v308, ">=")) {
let v310 = rt_lookup(p_t, "pos");
let v311 = rt_concat("@", v310);
let v312 = rt_lookup(p_t, v311);
let v313 = v312;
let v314 = g_take(p_t);
rt_put(p_t, "pendingEquals", v313);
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
let v320 = rt_concat("Vec_", p_item);
let v321 = v320;
let v322 = g_key("element", v321);
rt_put(p_t, v322, p_item);
return v321;
}
function g_optionKind(p_t, p_item) {
let v325 = rt_concat("Opt_", p_item);
let v326 = v325;
let v327 = g_key("optional", v326);
let v328 = rt_lookup(p_t, v327);
if (rt_eq(v328, "")) {
let v330 = g_key("optional", v326);
rt_put(p_t, v330, p_item);
let v331 = g_native(p_t);
let v332 = v331;
if (v332) {
v332 = !rt_eq(p_item, "Generic"); }
if (v332) {
let v334 = g_typename(p_item);
let v335 = g_cat("typedef struct { Bool ok; ", v334, " val; } ");
let v336 = v335;
let v337 = g_typename(v326);
let v338 = g_cat(v336, v337, ";");
g_declareType(p_t, v338);
let v339 = g_traceField(p_item, "val");
let v340 = g_cat("if (v->ok) { ", v339, "}");
g_tracer(p_t, v326, v340);
}
}
return v326;
}
function g_kindOf(p_t) {
let v343 = g_identifier(p_t);
let v344 = v343;
let v345 = rt_lookup(p_t, "typeVar");
if (rt_eq(v344, v345)) {
let v347 = rt_lookup(p_t, "concrete");
return v347;
}
let v348 = rt_eq(v344, "String");
if (!v348) {
v348 = rt_eq(v344, "Text"); }
if (v348) {
return "Str";
}
if (rt_eq(v344, "Float")) {
return "F64";
}
let v351 = g_floating(v344);
if (v351) {
return v344;
}
if (rt_eq(v344, "Task")) {
g_requireToken(p_t, "<");
let v354 = "Unit";
let v355 = g_accept(p_t, "Unit");
if ((!v355)) {
let v357 = g_kindOf(p_t);
v354 = v357;
}
g_closeType(p_t);
let v358 = g_taskKind(p_t, v354);
return v358;
}
if (rt_eq(v344, "Result")) {
g_requireToken(p_t, "<");
let v360 = g_kindOf(p_t);
let v361 = v360;
let v362 = rt_eq(v361, "Generic");
if (!v362) {
let v363 = g_key("payload", v361);
let v364 = rt_lookup(p_t, v363);
v362 = !rt_eq(v364, ""); }
if (v362) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v366 = g_kindOf(p_t);
g_same(p_t, "Str", v366);
g_closeType(p_t);
let v367 = rt_concat("Res_", v361);
let v368 = v367;
let v369 = g_key("payload", v368);
let v370 = rt_lookup(p_t, v369);
if (rt_eq(v370, "")) {
let v372 = g_key("payload", v368);
rt_put(p_t, v372, v361);
let v373 = g_native(p_t);
if (v373) {
let v375 = g_typename(v361);
let v376 = g_cat("typedef struct { Bool ok; ", v375, " val; Str err; } ");
let v377 = v376;
let v378 = g_typename(v368);
let v379 = rt_concat(v378, ";");
let v380 = rt_concat(v377, v379);
g_declareType(p_t, v380);
let v381 = g_traceField(v361, "val");
let v382 = v381;
let v383 = g_cat("if (v->ok) { ", v382, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v368, v383);
}
}
return v368;
}
let v384 = rt_eq(v344, "List");
if (!v384) {
v384 = rt_eq(v344, "Option"); }
if (v384) {
g_requireToken(p_t, "<");
let v386 = g_kindOf(p_t);
let v387 = v386;
g_closeType(p_t);
if (rt_eq(v344, "Option")) {
let v389 = g_optionKind(p_t, v387);
return v389;
}
let v390 = g_listKind(p_t, v387);
return v390;
}
let v391 = g_key("enum", v344);
let v392 = rt_lookup(p_t, v391);
let v393 = !rt_eq(v392, "");
if (!v393) {
v393 = rt_eq(v344, "IntFn"); }
if (v393) {
return v344;
}
let v395 = g_scalarInt(v344);
let v396 = (!v395);
if (v396) {
v396 = !rt_eq(v344, "Bool"); }
let v397 = v396;
if (v397) {
v397 = !rt_eq(v344, "Str"); }
let v398 = v397;
if (v398) {
v398 = !rt_eq(v344, "Table"); }
let v399 = v398;
if (v399) {
let v400 = g_key("struct", v344);
let v401 = rt_lookup(p_t, v400);
v399 = rt_eq(v401, ""); }
if (v399) {
let v403 = rt_concat("unknown type ", v344);
g_error(p_t, v403);
}
return v344;
}
function g_parsingTemplate(p_t) {
let v406 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v406, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v409 = g_parsingTemplate(p_t);
let v410 = v409;
if (v410) {
let v411 = rt_eq(p_expected, "Generic");
if (!v411) {
v411 = rt_eq(p_actual, "Generic"); }
v410 = v411; }
if (v410) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v414 = rt_concat("expected ", p_expected);
let v415 = g_cat(v414, ", got ", p_actual);
g_error(p_t, v415);
}
}
function g_native(p_t) {
let v418 = rt_lookup(p_t, "native");
return rt_eq(v418, "yes");
}
function g_taskKind(p_t, p_k) {
let v421 = rt_lookup(p_t, "web");
if (rt_eq(v421, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v423 = rt_concat("Task_", p_k);
let v424 = v423;
let v425 = g_key("joined", v424);
rt_put(p_t, v425, p_k);
return v424;
}
function g_isTask(p_k) {
let v428 = rt_bytes(p_k);
let v429 = (v428>=5n);
if (v429) {
let v430 = rt_cut(p_k, 0n, 5n);
v429 = rt_eq(v430, "Task_"); }
return v429;
}
function g_inFrame(p_t) {
let v433 = g_native(p_t);
let v434 = v433;
if (v434) {
let v435 = rt_lookup(p_t, "suspends");
v434 = rt_eq(v435, "yes"); }
return v434;
}
function g_typename(p_k) {
let v438 = g_isTask(p_k);
if (v438) {
return "Future";
}
if (rt_eq(p_k, "IntFn")) {
return p_k;
}
let v441 = rt_bytes(p_k);
let v442 = (v441>=4n);
if (v442) {
let v443 = rt_cut(p_k, 0n, 4n);
v442 = rt_eq(v443, "Vec_"); }
if (v442) {
return "Vector";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v446 = g_scalarInt(p_k);
let v447 = v446;
if (!v447) {
let v448 = g_floating(p_k);
v447 = v448; }
let v449 = v447;
if (!v449) {
v449 = rt_eq(p_k, "Ints"); }
let v450 = v449;
if (!v450) {
v450 = rt_eq(p_k, "Bool"); }
let v451 = v450;
if (!v451) {
v451 = rt_eq(p_k, "Str"); }
let v452 = v451;
if (!v452) {
v452 = rt_eq(p_k, "Table"); }
if (v452) {
return p_k;
}
let v454 = rt_concat("R_", p_k);
return v454;
}
function g_localSlot(p_t, p_k, p_id) {
let v457 = g_inFrame(p_t);
if ((!v457)) {
return p_id;
}
let v459 = g_typename(p_k);
let v460 = rt_concat(p_id, "; ");
let v461 = g_cat(v459, " ", v460);
let v462 = v461;
let v463 = rt_lookup(p_t, "slots");
let v464 = rt_concat(v463, v462);
rt_put(p_t, "slots", v464);
let v465 = rt_lookup(p_t, "traces");
let v466 = g_traceField(p_k, p_id);
let v467 = rt_concat(v465, v466);
rt_put(p_t, "traces", v467);
let v468 = rt_concat("f->", p_id);
return v468;
}
function g_declaration(p_t, p_k, p_id) {
let v471 = g_inFrame(p_t);
if (v471) {
return p_id;
}
let v473 = g_native(p_t);
if (v473) {
let v475 = g_typename(p_k);
let v476 = g_cat(v475, " ", p_id);
return v476;
}
let v477 = rt_concat("let ", p_id);
return v477;
}
function g_emit(p_t, p_line) {
let v480 = g_parsingTemplate(p_t);
if ((!v480)) {
let v482 = rt_concat(p_line, "\n");
rt_pushText(p_t, v482);
}
}
function g_managed(p_k) {
let v485 = !rt_eq(p_k, "Unit");
if (v485) {
let v486 = g_scalarInt(p_k);
v485 = (!v486); }
let v487 = v485;
if (v487) {
let v488 = g_floating(p_k);
v487 = (!v488); }
let v489 = v487;
if (v489) {
v489 = !rt_eq(p_k, "Bool"); }
return v489;
}
function g_traceField(p_k, p_field) {
let v492 = g_managed(p_k);
if ((!v492)) {
return "";
}
let v494 = g_typename(p_k);
let v495 = g_cat("rt_trace_", v494, "(&v->");
let v496 = g_cat(v495, p_field, "); ");
return v496;
}
function g_tracer(p_t, p_k, p_fields) {
let v499 = g_typename(p_k);
let v500 = v499;
let v501 = g_cat("static void rt_trace_", v500, "(void *p) { ");
let v502 = v501;
let v503 = g_cat(v502, v500, " *v = p; (void)v; ");
let v504 = g_cat(v503, p_fields, "}");
g_declareType(p_t, v504);
}
function g_root(p_t, p_k, p_id) {
let v507 = g_native(p_t);
let v508 = v507;
if (v508) {
let v509 = g_inFrame(p_t);
v508 = (!v509); }
let v510 = v508;
if (v510) {
let v511 = g_managed(p_k);
v510 = v511; }
if (v510) {
let v513 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v514 = g_typename(p_k);
let v515 = g_cat(v513, v514, ");");
g_emit(p_t, v515);
}
}
function g_saveRoots(p_t) {
let v518 = g_native(p_t);
if ((!v518)) {
return "";
}
let v520 = g_inFrame(p_t);
if (v520) {
g_emit(p_t, "rt_collect();");
return "";
}
let v522 = g_fresh(p_t);
let v523 = v522;
let v524 = g_cat("size_t ", v523, " = rt_checkpoint();");
g_emit(p_t, v524);
return v523;
}
function g_restoreRoots(p_t, p_id) {
let v527 = g_native(p_t);
let v528 = v527;
if (v528) {
let v529 = g_inFrame(p_t);
v528 = (!v529); }
if (v528) {
let v531 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v531);
}
}
function g_declareType(p_t, p_definition) {
let v534 = rt_lookup(p_t, "types");
let v535 = g_cat(v534, p_definition, "\n");
rt_put(p_t, "types", v535);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v538 = g_key("fn", p_name);
let v539 = rt_lookup(p_t, v538);
if (!rt_eq(v539, "")) {
let v541 = rt_concat("duplicate function ", p_name);
g_error(p_t, v541);
}
let v542 = g_key("fn", p_name);
rt_put(p_t, v542, p_result);
let v543 = g_key("params", p_name);
rt_put(p_t, v543, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v546 = g_key("builtin", p_name);
rt_put(p_t, v546, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v549 = g_key("uses", p_name);
let v550 = rt_lookup(p_t, v549);
let v551 = rt_eq(v550, "");
if (!v551) {
let v552 = g_key("module", p_name);
let v553 = rt_lookup(p_t, v552);
v551 = !rt_eq(v553, ""); }
let v554 = v551;
if (!v554) {
let v555 = g_key("struct", p_name);
let v556 = rt_lookup(p_t, v555);
v554 = !rt_eq(v556, ""); }
if (v554) {
return p_n;
}
let v558 = p_host;
if (v558) {
let v559 = rt_lookup(p_t, "web");
v558 = rt_eq(v559, "yes"); }
if (v558) {
let v561 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v561);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v563 = g_cat("selfhost/std/", p_name, ".gran");
let v564 = v563;
let v565 = rt_resource(v564);
g_lex(p_t, v564, v565);
let v566 = g_key("module", p_name);
rt_put(p_t, v566, "yes");
let v567 = rt_concat(p_name, "::");
let v568 = g_scan(p_t, v564, v567, p_n, false);
return v568;
}
function g_standardLibrary(p_t, p_start) {
let v571 = g_standard(p_t, "channel", p_start, true);
let v572 = v571;
let v573 = g_standard(p_t, "parallel", v572, true);
v572 = v573;
let v574 = g_standard(p_t, "desktop", v572, true);
v572 = v574;
let v575 = g_standard(p_t, "async_io", v572, true);
v572 = v575;
let v576 = g_standard(p_t, "ws", v572, true);
v572 = v576;
let v577 = g_standard(p_t, "http_stream", v572, true);
v572 = v577;
let v578 = g_standard(p_t, "server", v572, true);
v572 = v578;
let v579 = g_standard(p_t, "network", v572, true);
v572 = v579;
let v580 = g_standard(p_t, "sqlite", v572, true);
v572 = v580;
let v581 = g_standard(p_t, "streams", v572, true);
v572 = v581;
let v582 = g_standard(p_t, "json", v572, false);
v572 = v582;
let v583 = g_standard(p_t, "csv", v572, false);
v572 = v583;
let v584 = g_standard(p_t, "http", v572, true);
v572 = v584;
let v585 = g_standard(p_t, "files", v572, true);
v572 = v585;
let v586 = g_standard(p_t, "console", v572, true);
v572 = v586;
let v587 = g_standard(p_t, "lists", v572, false);
v572 = v587;
let v588 = g_standard(p_t, "numbers", v572, false);
v572 = v588;
let v589 = g_standard(p_t, "algorithms", v572, false);
v572 = v589;
let v590 = g_standard(p_t, "structures", v572, false);
v572 = v590;
let v591 = g_standard(p_t, "graphs", v572, false);
v572 = v591;
let v592 = g_standard(p_t, "strings", v572, false);
return v592;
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
let v595 = rt_lookup(p_t, "web");
if (rt_eq(v595, "yes")) {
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
let v600 = g_key("struct", p_name);
let v601 = rt_lookup(p_t, v600);
let v602 = !rt_eq(v601, "");
if (!v602) {
let v603 = g_key("enum", p_name);
let v604 = rt_lookup(p_t, v603);
v602 = !rt_eq(v604, ""); }
let v605 = v602;
if (!v605) {
let v606 = g_key("module", p_name);
let v607 = rt_lookup(p_t, v606);
v605 = !rt_eq(v607, ""); }
if (v605) {
g_error(p_t, "duplicate type name");
}
let v609 = rt_eq(p_name, "Option");
if (!v609) {
v609 = rt_eq(p_name, "IntFn"); }
let v610 = v609;
if (!v610) {
v610 = rt_eq(p_name, "Some"); }
let v611 = v610;
if (!v611) {
v611 = rt_eq(p_name, "None"); }
let v612 = v611;
if (!v612) {
let v613 = rt_bytes(p_name);
let v614 = (v613>=4n);
if (v614) {
let v615 = rt_cut(p_name, 0n, 4n);
let v616 = rt_eq(v615, "Vec_");
if (!v616) {
let v617 = rt_cut(p_name, 0n, 4n);
v616 = rt_eq(v617, "Opt_"); }
v614 = v616; }
v612 = v614; }
if (v612) {
g_error(p_t, "reserved type name");
}
let v619 = rt_eq(p_name, "Task");
if (!v619) {
let v620 = g_isTask(p_name);
v619 = v620; }
let v621 = v619;
if (!v621) {
v621 = rt_eq(p_name, "Generic"); }
let v622 = v621;
if (!v622) {
v622 = rt_eq(p_name, "Result"); }
let v623 = v622;
if (!v623) {
v623 = rt_eq(p_name, "Ok"); }
let v624 = v623;
if (!v624) {
v624 = rt_eq(p_name, "Err"); }
let v625 = v624;
if (!v625) {
let v626 = rt_bytes(p_name);
let v627 = (v626>=4n);
if (v627) {
let v628 = rt_cut(p_name, 0n, 4n);
v627 = rt_eq(v628, "Res_"); }
v625 = v627; }
let v629 = v625;
if (!v629) {
let v630 = g_floating(p_name);
v629 = v630; }
let v631 = v629;
if (!v631) {
v631 = rt_eq(p_name, "Float"); }
let v632 = v631;
if (!v632) {
let v633 = g_scalarInt(p_name);
v632 = v633; }
let v634 = v632;
if (!v634) {
v634 = rt_eq(p_name, "Ints"); }
let v635 = v634;
if (!v635) {
v635 = rt_eq(p_name, "List"); }
let v636 = v635;
if (!v636) {
v636 = rt_eq(p_name, "Str"); }
let v637 = v636;
if (!v637) {
v637 = rt_eq(p_name, "Bool"); }
let v638 = v637;
if (!v638) {
v638 = rt_eq(p_name, "Table"); }
let v639 = v638;
if (!v639) {
v639 = rt_eq(p_name, "Text"); }
let v640 = v639;
if (!v640) {
v640 = rt_eq(p_name, "String"); }
let v641 = v640;
if (!v641) {
v641 = rt_eq(p_name, "Unit"); }
if (v641) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v645 = g_identifier(p_t);
let v646 = v645;
g_typeNameAvailable(p_t, v646);
g_requireToken(p_t, "{");
let v647 = 0n;
let v648 = true;
while (true) {
let v649 = v648;
if (v649) {
let v650 = g_peek(p_t);
v649 = !rt_eq(v650, "}"); }
if (!(v649)) break;
let v652 = g_identifier(p_t);
let v653 = g_cat(v646, "::", v652);
let v654 = g_key("case", v653);
let v655 = v654;
let v656 = rt_hasKey(p_t, v655);
if (v656) {
g_error(p_t, "duplicate enum variant");
}
let v658 = rt_digits(v647);
rt_put(p_t, v655, v658);
let v659 = rt_add(v647, 1n);
v647 = v659;
let v660 = g_accept(p_t, ",");
v648 = v660;
}
g_requireToken(p_t, "}");
if ((v647==0n)) {
g_error(p_t, "empty enum");
}
let v662 = g_key("enum", v646);
let v663 = rt_digits(v647);
rt_put(p_t, v662, v663);
let v664 = g_native(p_t);
if (v664) {
let v666 = g_typename(v646);
let v667 = g_cat("typedef Int ", v666, ";");
g_declareType(p_t, v667);
g_tracer(p_t, v646, "");
}
}
function g_record(p_t) {
let v670 = g_identifier(p_t);
let v671 = v670;
g_typeNameAvailable(p_t, v671);
g_requireToken(p_t, "{");
let v672 = "";
let v673 = "";
let v674 = "";
let v675 = "";
let v676 = true;
while (true) {
let v677 = v676;
if (v677) {
let v678 = g_peek(p_t);
v677 = !rt_eq(v678, "}"); }
if (!(v677)) break;
let v680 = g_identifier(p_t);
let v681 = v680;
g_requireToken(p_t, ":");
let v682 = g_kindOf(p_t);
let v683 = v682;
let v684 = g_key("field", v671);
let v685 = g_key(v684, v681);
let v686 = v685;
let v687 = rt_lookup(p_t, v686);
if (!rt_eq(v687, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v686, v683);
let v689 = g_cat(v672, v683, ":");
v672 = v689;
let v690 = rt_concat("m_", v681);
let v691 = g_declaration(p_t, v683, v690);
let v692 = g_cat(v673, v691, "; ");
v673 = v692;
let v693 = g_native(p_t);
if (v693) {
let v695 = rt_concat("m_", v681);
let v696 = g_traceField(v683, v695);
let v697 = rt_concat(v674, v696);
v674 = v697;
}
if (!rt_eq(v675, "")) {
let v699 = rt_concat(v675, ",");
v675 = v699;
}
let v700 = g_cat(v675, "m_", v681);
v675 = v700;
let v701 = g_accept(p_t, ",");
v676 = v701;
}
g_requireToken(p_t, "}");
if (rt_eq(v672, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v671, v671, v672);
let v703 = g_key("struct", v671);
rt_put(p_t, v703, "yes");
let v704 = g_native(p_t);
if (v704) {
let v706 = g_cat("typedef struct { ", v673, "} R_");
let v707 = g_cat(v706, v671, ";");
g_declareType(p_t, v707);
g_tracer(p_t, v671, v674);
}
else {
let v709 = g_cat("function g_", v671, "(");
let v710 = g_cat("){return {", v675, "};}");
let v711 = g_cat(v709, v675, v710);
g_emit(p_t, v711);
}
}
function g_signature(p_t, p_name) {
let v714 = g_key("fn", p_name);
let v715 = rt_lookup(p_t, v714);
if (!rt_eq(v715, "")) {
let v717 = rt_concat("duplicate function ", p_name);
g_error(p_t, v717);
}
g_requireToken(p_t, "(");
let v718 = "";
let v719 = "";
let v720 = 0n;
let v721 = g_accept(p_t, ")");
if ((!v721)) {
let v723 = true;
while (true) {
if (!(v723)) break;
let v725 = g_identifier(p_t);
let v726 = v725;
let v727 = g_key("parameter", p_name);
let v728 = g_key(v727, v726);
let v729 = v728;
let v730 = rt_lookup(p_t, v729);
if (!rt_eq(v730, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v732 = g_kindOf(p_t);
let v733 = v732;
rt_put(p_t, v729, v733);
let v734 = g_key("param", p_name);
let v735 = rt_digits(v720);
let v736 = g_key(v734, v735);
rt_put(p_t, v736, v726);
let v737 = rt_add(v720, 1n);
v720 = v737;
let v738 = g_cat(v718, v733, ":");
v718 = v738;
if (!rt_eq(v719, "")) {
let v740 = rt_concat(v719, ", ");
v719 = v740;
}
let v741 = g_native(p_t);
if (v741) {
let v743 = g_typename(v733);
let v744 = g_cat(v719, v743, " ");
v719 = v744;
}
let v745 = g_cat(v719, "p_", v726);
v719 = v745;
let v746 = g_accept(p_t, ",");
v723 = v746;
}
g_requireToken(p_t, ")");
}
let v747 = "Unit";
let v748 = g_accept(p_t, "->");
if (v748) {
let v750 = g_kindOf(p_t);
v747 = v750;
}
g_registerFn(p_t, p_name, v747, v718);
let v751 = g_key("arity", p_name);
let v752 = rt_digits(v720);
rt_put(p_t, v751, v752);
let v753 = "function";
let v754 = g_native(p_t);
if (v754) {
let v756 = g_typename(v747);
v753 = v756;
let v757 = g_key("async", p_name);
let v758 = rt_lookup(p_t, v757);
if (!rt_eq(v758, "")) {
v753 = "Future";
}
if (rt_eq(v719, "")) {
v719 = "void";
}
}
let v761 = g_key("symbol", p_name);
let v762 = rt_lookup(p_t, v761);
let v763 = g_cat(v753, " ", v762);
let v764 = rt_concat(v719, ")");
let v765 = g_cat(v763, "(", v764);
return v765;
}
function g_sibling(p_file, p_name) {
let v768 = rt_bytes(p_file);
let v769 = v768;
while (true) {
let v770 = (v769>0n);
if (v770) {
let v771 = rt_sub(v769, 1n);
let v772 = rt_byteAt(p_file, v771);
v770 = (v772!=47n); }
let v773 = v770;
if (v773) {
let v774 = rt_sub(v769, 1n);
let v775 = rt_byteAt(p_file, v774);
v773 = (v775!=92n); }
if (!(v773)) break;
let v777 = rt_sub(v769, 1n);
v769 = v777;
}
let v778 = rt_cut(p_file, 0n, v769);
let v779 = g_cat(v778, p_name, ".gran");
return v779;
}
function g_interfaceDecl(p_t) {
let v782 = g_identifier(p_t);
let v783 = v782;
let v784 = g_key("interface", v783);
let v785 = v784;
let v786 = rt_lookup(p_t, v785);
if (!rt_eq(v786, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v788 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v789 = g_accept(p_t, "}");
if (!((!v789))) break;
g_requireToken(p_t, "fn");
let v791 = g_identifier(p_t);
let v792 = v791;
let v793 = g_key(v785, v792);
let v794 = v793;
let v795 = g_signature(p_t, v794);
let v796 = g_key("param", v794);
let v797 = g_key(v796, "0");
let v798 = rt_lookup(p_t, v797);
let v799 = !rt_eq(v798, "self");
if (!v799) {
let v800 = g_key("parameter", v794);
let v801 = g_key(v800, "self");
let v802 = rt_lookup(p_t, v801);
v799 = !rt_eq(v802, "Generic"); }
if (v799) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v804 = rt_digits(v788);
let v805 = g_key(v785, v804);
rt_put(p_t, v805, v792);
let v806 = rt_add(v788, 1n);
v788 = v806;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v788==0n)) {
g_error(p_t, "empty interface");
}
let v808 = rt_digits(v788);
rt_put(p_t, v785, v808);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v814 = g_key("param", p_name);
let v815 = rt_digits(p_i);
let v816 = g_key(v814, v815);
let v817 = rt_lookup(p_t, v816);
let v818 = v817;
let v819 = g_key("parameter", p_name);
let v820 = g_key(v819, v818);
let v821 = rt_lookup(p_t, v820);
return v821;
}
function g_implementation(p_t, p_file, p_index) {
let v824 = g_identifier(p_t);
let v825 = v824;
let v826 = g_key("interface", v825);
let v827 = v826;
let v828 = rt_lookup(p_t, v827);
if (rt_eq(v828, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v830 = g_identifier(p_t);
let v831 = v830;
let v832 = g_key("struct", v831);
let v833 = rt_lookup(p_t, v832);
if (rt_eq(v833, "")) {
g_error(p_t, "impl requires a record");
}
let v835 = g_key("impl", v825);
let v836 = g_key(v835, v831);
let v837 = v836;
let v838 = rt_lookup(p_t, v837);
if (!rt_eq(v838, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v840 = rt_concat(v831, "::");
let v841 = v840;
g_requireToken(p_t, "{");
let v842 = g_scan(p_t, p_file, v841, p_index, true);
let v843 = v842;
g_requireToken(p_t, "}");
let v844 = rt_lookup(p_t, v827);
let v845 = rt_number(v844);
let v846 = v845;
let v847 = rt_sub(v843, p_index);
if ((v847!=v846)) {
g_error(p_t, "wrong method count");
}
let v849 = rt_dictionary();
let v850 = v849;
let v851 = p_index;
while (true) {
if (!((v851<v843))) break;
let v853 = rt_digits(v851);
let v854 = g_key("function", v853);
let v855 = rt_lookup(p_t, v854);
let v856 = v855;
rt_put(v850, v856, "yes");
let v857 = rt_add(v851, 1n);
v851 = v857;
}
let v858 = 0n;
while (true) {
if (!((v858<v846))) break;
let v860 = rt_digits(v858);
let v861 = g_key(v827, v860);
let v862 = rt_lookup(p_t, v861);
let v863 = v862;
let v864 = g_key(v827, v863);
let v865 = v864;
let v866 = rt_concat(v841, v863);
let v867 = v866;
let v868 = rt_lookup(v850, v867);
if (rt_eq(v868, "")) {
let v870 = rt_concat("missing interface method ", v867);
g_error(p_t, v870);
}
let v871 = g_key("generic", v867);
let v872 = rt_lookup(p_t, v871);
if (!rt_eq(v872, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v874 = g_key("arity", v865);
let v875 = rt_lookup(p_t, v874);
let v876 = v875;
let v877 = g_key("arity", v867);
let v878 = rt_lookup(p_t, v877);
if (!rt_eq(v878, v876)) {
let v880 = rt_concat("wrong parameter count for ", v867);
g_error(p_t, v880);
}
let v881 = 0n;
while (true) {
let v882 = rt_number(v876);
if (!((v881<v882))) break;
let v884 = g_parameterKind(p_t, v865, v881);
let v885 = g_concreteSelf(v884, v831);
let v886 = g_parameterKind(p_t, v867, v881);
g_same(p_t, v885, v886);
let v887 = rt_add(v881, 1n);
v881 = v887;
}
let v888 = g_key("fn", v865);
let v889 = rt_lookup(p_t, v888);
let v890 = g_concreteSelf(v889, v831);
let v891 = g_key("fn", v867);
let v892 = rt_lookup(p_t, v891);
g_same(p_t, v890, v892);
let v893 = rt_add(v858, 1n);
v858 = v893;
}
rt_put(p_t, v837, "yes");
return v843;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v896 = p_index;
while (true) {
let v897 = g_peek(p_t);
let v898 = !rt_eq(v897, "");
if (v898) {
let v899 = p_inlineBody;
if (v899) {
let v900 = g_peek(p_t);
v899 = rt_eq(v900, "}"); }
v898 = (!v899); }
if (!(v898)) break;
let v902 = rt_eq(p_space, "");
if (v902) {
let v903 = g_accept(p_t, "interface");
v902 = v903; }
if (v902) {
g_interfaceDecl(p_t);
}
else {
let v905 = rt_eq(p_space, "");
if (v905) {
let v906 = g_accept(p_t, "impl");
v905 = v906; }
if (v905) {
let v908 = g_implementation(p_t, p_file, v896);
v896 = v908;
}
else {
let v909 = g_accept(p_t, "mod");
if (v909) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v912 = g_identifier(p_t);
let v913 = v912;
let v914 = g_key("module", v913);
let v915 = rt_lookup(p_t, v914);
if (!rt_eq(v915, "")) {
g_error(p_t, "duplicate module");
}
let v917 = g_key("module", v913);
rt_put(p_t, v917, "yes");
let v918 = rt_concat(v913, "::");
let v919 = v918;
let v920 = g_accept(p_t, ";");
if (v920) {
let v922 = rt_lookup(p_t, "pos");
let v923 = v922;
let v924 = g_sibling(p_file, v913);
let v925 = v924;
if (rt_eq(p_file, v925)) {
g_error(p_t, "cannot import current file");
}
let v927 = rt_readText(v925);
g_lex(p_t, v925, v927);
let v928 = g_scan(p_t, v925, v919, v896, false);
v896 = v928;
rt_put(p_t, "pos", v923);
}
else {
g_requireToken(p_t, "{");
let v930 = g_scan(p_t, p_file, v919, v896, true);
v896 = v930;
g_requireToken(p_t, "}");
}
}
else {
let v931 = rt_eq(p_space, "");
if (v931) {
let v932 = g_accept(p_t, "enum");
v931 = v932; }
if (v931) {
g_enumeration(p_t);
}
else {
let v934 = g_accept(p_t, "struct");
if (v934) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v938 = g_accept(p_t, "async");
let v939 = v938;
g_requireToken(p_t, "fn");
let v940 = g_identifier(p_t);
let v941 = rt_concat(p_space, v940);
let v942 = v941;
if (v939) {
let v944 = rt_lookup(p_t, "web");
if (rt_eq(v944, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v946 = g_key("async", v942);
rt_put(p_t, v946, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v947 = rt_eq(v942, "Some");
if (!v947) {
v947 = rt_eq(v942, "None"); }
let v948 = v947;
if (!v948) {
v948 = rt_eq(v942, "print"); }
let v949 = v948;
if (!v949) {
v949 = rt_eq(v942, "Ok"); }
let v950 = v949;
if (!v950) {
v950 = rt_eq(v942, "Err"); }
if (v950) {
g_error(p_t, "reserved function name");
}
let v952 = rt_digits(v896);
let v953 = rt_concat("module_fn_", v952);
let v954 = v953;
if (rt_eq(p_space, "")) {
let v956 = rt_concat("g_", v942);
v954 = v956;
}
let v957 = g_key("symbol", v942);
rt_put(p_t, v957, v954);
let v958 = g_key("space", v942);
rt_put(p_t, v958, p_space);
let v959 = g_accept(p_t, "<");
let v960 = v959;
if (v960) {
let v962 = g_identifier(p_t);
let v963 = v962;
rt_put(p_t, "typeVar", v963);
rt_put(p_t, "concrete", "Generic");
let v964 = g_key("generic", v942);
rt_put(p_t, v964, v963);
let v965 = g_accept(p_t, ":");
if (v965) {
let v967 = g_identifier(p_t);
let v968 = v967;
let v969 = g_key("interface", v968);
let v970 = rt_lookup(p_t, v969);
if (rt_eq(v970, "")) {
g_error(p_t, "unknown interface bound");
}
let v972 = g_key("constraint", v942);
rt_put(p_t, v972, v968);
}
g_requireToken(p_t, ">");
let v973 = g_key("template", v942);
let v974 = rt_lookup(p_t, "pos");
rt_put(p_t, v973, v974);
}
let v975 = g_signature(p_t, v942);
let v976 = v975;
rt_put(p_t, "typeVar", "");
if (v960) {
let v978 = g_key("param", v942);
let v979 = g_key(v978, "0");
let v980 = rt_lookup(p_t, v979);
let v981 = v980;
let v982 = g_key("parameter", v942);
let v983 = g_key(v982, v981);
let v984 = rt_lookup(p_t, v983);
if (!rt_eq(v984, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v986 = rt_digits(v896);
let v987 = g_key("function", v986);
rt_put(p_t, v987, v942);
let v988 = g_key("header", v942);
rt_put(p_t, v988, v976);
let v989 = g_key("body", v942);
let v990 = rt_lookup(p_t, "pos");
rt_put(p_t, v989, v990);
let v991 = g_native(p_t);
let v992 = v991;
if (v992) {
v992 = (!v960); }
if (v992) {
let v994 = rt_lookup(p_t, "prototypes");
let v995 = g_cat(v994, v976, ";\n");
rt_put(p_t, "prototypes", v995);
}
let v996 = rt_add(v896, 1n);
v896 = v996;
g_requireToken(p_t, "{");
let v997 = 1n;
while (true) {
if (!((v997>0n))) break;
let v999 = g_take(p_t);
let v1000 = v999;
if (rt_eq(v1000, "{")) {
let v1002 = rt_add(v997, 1n);
v997 = v1002;
}
if (rt_eq(v1000, "}")) {
let v1004 = rt_sub(v997, 1n);
v997 = v1004;
}
}
}
}
}
}
}
}
return v896;
}
function g_fresh(p_t) {
let v1007 = rt_lookup(p_t, "counter");
let v1008 = rt_number(v1007);
let v1009 = rt_add(v1008, 1n);
let v1010 = rt_digits(v1009);
let v1011 = v1010;
rt_put(p_t, "counter", v1011);
let v1012 = rt_concat("v", v1011);
return v1012;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1015 = rt_lookup(p_t, "scope");
let v1016 = g_key(v1015, p_name);
let v1017 = v1016;
let v1018 = rt_lookup(p_t, v1017);
if (!rt_eq(v1018, "")) {
let v1020 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1020);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1017, p_code);
let v1022 = g_key("kind", p_code);
rt_put(p_t, v1022, p_k);
if (p_mutable) {
let v1024 = g_key("mut", p_code);
rt_put(p_t, v1024, "yes");
}
}
function g_findBinding(p_t, p_name) {
let v1027 = rt_lookup(p_t, "scope");
let v1028 = v1027;
while (true) {
if (!(!rt_eq(v1028, ""))) break;
let v1030 = g_key(v1028, p_name);
let v1031 = rt_lookup(p_t, v1030);
let v1032 = v1031;
if (!rt_eq(v1032, "")) {
return v1032;
}
let v1034 = g_key("parent", v1028);
let v1035 = rt_lookup(p_t, v1034);
v1028 = v1035;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v1038 = g_findBinding(p_t, p_name);
let v1039 = v1038;
if (rt_eq(v1039, "")) {
let v1041 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v1041);
}
let v1042 = g_key("kind", v1039);
let v1043 = rt_lookup(p_t, v1042);
let v1044 = v1043;
let v1045 = rt_lookup(p_t, "lambda");
let v1046 = !rt_eq(v1045, "");
if (v1046) {
v1046 = !rt_eq(v1039, "arg"); }
if (v1046) {
g_same(p_t, "Int", v1044);
let v1048 = rt_lookup(p_t, "captureCount");
let v1049 = v1048;
let v1050 = rt_lookup(p_t, "captures");
let v1051 = g_cat(v1050, ",", v1039);
rt_put(p_t, "captures", v1051);
let v1052 = rt_number(v1049);
let v1053 = rt_add(v1052, 1n);
let v1054 = rt_digits(v1053);
rt_put(p_t, "captureCount", v1054);
let v1055 = g_cat("env[", v1049, "]");
let v1056 = g_Expr(v1044, v1055);
return v1056;
}
let v1057 = g_Expr(v1044, v1039);
return v1057;
}
function g_storeTemp(p_t, p_k, p_code) {
let v1060 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1060, "")) {
let v1062 = g_Expr(p_k, p_code);
return v1062;
}
if (rt_eq(p_k, "Unit")) {
let v1064 = rt_concat(p_code, ";");
g_emit(p_t, v1064);
let v1065 = g_Expr("Unit", "");
return v1065;
}
let v1066 = g_fresh(p_t);
let v1067 = g_localSlot(p_t, p_k, v1066);
let v1068 = v1067;
let v1069 = g_declaration(p_t, p_k, v1068);
let v1070 = rt_concat(p_code, ";");
let v1071 = g_cat(v1069, " = ", v1070);
g_emit(p_t, v1071);
g_root(p_t, p_k, v1068);
let v1072 = g_Expr(p_k, v1068);
return v1072;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v1075 = g_native(p_t);
if (v1075) {
let v1077 = g_typename(p_k);
let v1078 = g_cat("(", v1077, "){");
let v1079 = v1078;
if (p_ok) {
let v1081 = rt_concat(v1079, ".ok=true,.val=");
let v1082 = g_cat(v1081, p_value, "}");
return v1082;
}
let v1083 = rt_concat(v1079, ".ok=false,.err=");
let v1084 = g_cat(v1083, p_value, "}");
return v1084;
}
if (p_ok) {
let v1086 = g_cat("({ok:true,val:", p_value, "})");
return v1086;
}
let v1087 = g_cat("({ok:false,err:", p_value, "})");
return v1087;
}
function g_specialize(p_t, p_name, p_k) {
let v1090 = g_key("generic", p_name);
let v1091 = rt_lookup(p_t, v1090);
let v1092 = v1091;
if (rt_eq(v1092, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v1095 = g_key("constraint", p_name);
let v1096 = rt_lookup(p_t, v1095);
let v1097 = v1096;
let v1098 = !rt_eq(v1097, "");
if (v1098) {
let v1099 = g_key("impl", v1097);
let v1100 = g_key(v1099, p_k);
let v1101 = rt_lookup(p_t, v1100);
v1098 = rt_eq(v1101, ""); }
if (v1098) {
let v1103 = g_cat(p_k, " does not implement ", v1097);
g_error(p_t, v1103);
}
let v1104 = g_key(p_name, p_k);
let v1105 = v1104;
let v1106 = g_key("fn", v1105);
let v1107 = rt_lookup(p_t, v1106);
if (!rt_eq(v1107, "")) {
return v1105;
}
let v1109 = rt_lookup(p_t, "count");
let v1110 = v1109;
let v1111 = rt_lookup(p_t, "pos");
let v1112 = v1111;
let v1113 = rt_lookup(p_t, "typeVar");
let v1114 = v1113;
let v1115 = rt_lookup(p_t, "concrete");
let v1116 = v1115;
rt_put(p_t, "typeVar", v1092);
rt_put(p_t, "concrete", p_k);
let v1117 = g_key("template", p_name);
let v1118 = rt_lookup(p_t, v1117);
rt_put(p_t, "pos", v1118);
let v1119 = g_key("symbol", v1105);
let v1120 = rt_concat("instance_", v1110);
rt_put(p_t, v1119, v1120);
let v1121 = g_key("async", v1105);
let v1122 = g_key("async", p_name);
let v1123 = rt_lookup(p_t, v1122);
rt_put(p_t, v1121, v1123);
let v1124 = g_signature(p_t, v1105);
let v1125 = v1124;
let v1126 = g_key("function", v1110);
rt_put(p_t, v1126, v1105);
let v1127 = g_key("header", v1105);
rt_put(p_t, v1127, v1125);
let v1128 = g_key("body", v1105);
let v1129 = rt_lookup(p_t, "pos");
rt_put(p_t, v1128, v1129);
let v1130 = g_key("space", v1105);
let v1131 = g_key("space", p_name);
let v1132 = rt_lookup(p_t, v1131);
rt_put(p_t, v1130, v1132);
let v1133 = g_key("substitution", v1105);
rt_put(p_t, v1133, v1092);
let v1134 = g_key("actual", v1105);
rt_put(p_t, v1134, p_k);
let v1135 = rt_number(v1110);
let v1136 = rt_add(v1135, 1n);
let v1137 = rt_digits(v1136);
rt_put(p_t, "count", v1137);
let v1138 = g_native(p_t);
if (v1138) {
let v1140 = rt_lookup(p_t, "prototypes");
let v1141 = g_cat(v1140, v1125, ";\n");
rt_put(p_t, "prototypes", v1141);
}
rt_put(p_t, "typeVar", v1114);
rt_put(p_t, "concrete", v1116);
rt_put(p_t, "pos", v1112);
return v1105;
}
function g_showTypes(p_types) {
let v1144 = rt_dictionary();
let v1145 = v1144;
let v1146 = 0n;
let v1147 = 0n;
while (true) {
let v1148 = rt_bytes(p_types);
if (!((v1147<v1148))) break;
let v1150 = rt_byteAt(p_types, v1147);
if ((v1150==58n)) {
if ((v1146!=0n)) {
rt_pushText(v1145, ", ");
}
let v1153 = rt_cut(p_types, v1146, v1147);
rt_pushText(v1145, v1153);
let v1154 = rt_add(v1147, 1n);
v1146 = v1154;
}
let v1155 = rt_add(v1147, 1n);
v1147 = v1155;
}
let v1156 = rt_finish(v1145);
let v1157 = g_cat("(", v1156, ")");
return v1157;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1160 = "";
let v1161 = "";
let v1162 = p_receiver.m_kind;
if (!rt_eq(v1162, "")) {
let v1164 = rt_concat(v1162, ":");
v1160 = v1164;
v1161 = p_receiver.m_code;
}
let v1165 = "";
let v1166 = g_accept(p_t, ")");
if ((!v1166)) {
let v1168 = true;
while (true) {
if (!(v1168)) break;
let v1170 = g_expression(p_t, 1n);
let v1171 = v1170;
if (!rt_eq(v1162, "")) {
v1165 = v1171.m_code;
}
if (rt_eq(v1171.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1162, "")) {
v1162 = v1171.m_kind;
}
if (!rt_eq(v1161, "")) {
let v1176 = rt_concat(v1161, ", ");
v1161 = v1176;
}
let v1177 = rt_concat(v1161, v1171.m_code);
v1161 = v1177;
let v1178 = g_cat(v1160, v1171.m_kind, ":");
v1160 = v1178;
let v1179 = g_accept(p_t, ",");
v1168 = v1179;
}
g_requireToken(p_t, ")");
}
let v1180 = g_parsingTemplate(p_t);
if (v1180) {
let v1182 = g_Expr("Generic", "");
return v1182;
}
let v1183 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1183, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v1185 = g_findBinding(p_t, p_original);
let v1186 = v1185;
let v1187 = !rt_eq(v1186, "");
if (v1187) {
let v1188 = g_key("kind", v1186);
let v1189 = rt_lookup(p_t, v1188);
v1187 = rt_eq(v1189, "IntFn"); }
if (v1187) {
g_same(p_t, "Int:", v1160);
let v1191 = g_cat("rt_apply(", v1186, ", ");
let v1192 = g_cat(v1191, v1161, ")");
let v1193 = g_storeTemp(p_t, "Int", v1192);
return v1193;
}
if (rt_eq(p_original, "Some")) {
let v1195 = rt_eq(v1162, "");
if (!v1195) {
let v1196 = rt_concat(v1162, ":");
v1195 = !rt_eq(v1160, v1196); }
if (v1195) {
g_error(p_t, "Some expects one value");
}
let v1198 = g_optionKind(p_t, v1162);
let v1199 = v1198;
let v1200 = g_variant(p_t, v1199, true, v1161);
let v1201 = g_storeTemp(p_t, v1199, v1200);
return v1201;
}
let v1202 = g_key("element", v1162);
let v1203 = rt_lookup(p_t, v1202);
let v1204 = v1203;
let v1205 = !rt_eq(v1204, "");
if (v1205) {
let v1206 = rt_eq(p_original, "len");
if (!v1206) {
v1206 = rt_eq(p_original, "append"); }
let v1207 = v1206;
if (!v1207) {
v1207 = rt_eq(p_original, "index"); }
v1205 = v1207; }
if (v1205) {
if (rt_eq(p_original, "len")) {
let v1210 = rt_concat(v1162, ":");
g_same(p_t, v1210, v1160);
let v1211 = g_native(p_t);
if (v1211) {
let v1213 = rt_concat(v1161, ".size");
let v1214 = g_Expr("Int", v1213);
return v1214;
}
let v1215 = g_cat("rt_len(", v1161, ")");
let v1216 = g_storeTemp(p_t, "Int", v1215);
return v1216;
}
if (rt_eq(p_original, "index")) {
let v1218 = rt_concat(v1162, ":Int:");
g_same(p_t, v1218, v1160);
let v1219 = g_vectorIndex(p_t, v1204, v1161);
return v1219;
}
let v1220 = rt_concat(v1204, ":");
let v1221 = g_cat(v1162, ":", v1220);
g_same(p_t, v1221, v1160);
let v1222 = g_native(p_t);
if ((!v1222)) {
let v1224 = g_cat("rt_append(", v1161, ")");
let v1225 = g_storeTemp(p_t, v1162, v1224);
return v1225;
}
let v1226 = rt_bytes(v1161);
let v1227 = rt_bytes(v1165);
let v1228 = rt_sub(v1226, v1227);
let v1229 = rt_sub(v1228, 2n);
let v1230 = rt_cut(v1161, 0n, v1229);
let v1231 = v1230;
let v1232 = g_typename(v1204);
let v1233 = g_cat("(", v1232, "[]){");
let v1234 = v1233;
let v1235 = g_cat("rt_extend(", v1231, ", ");
let v1236 = rt_concat(v1165, "})");
let v1237 = g_cat(v1235, v1234, v1236);
let v1238 = g_storeTemp(p_t, v1162, v1237);
return v1238;
}
let v1239 = g_specialize(p_t, p_original, v1162);
let v1240 = v1239;
let v1241 = rt_eq(v1240, "Ok");
if (!v1241) {
v1241 = rt_eq(v1240, "Err"); }
if (v1241) {
let v1243 = rt_lookup(p_t, "return");
let v1244 = v1243;
let v1245 = g_key("payload", v1244);
let v1246 = rt_lookup(p_t, v1245);
let v1247 = v1246;
if (rt_eq(v1247, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1240, "Ok")) {
let v1250 = rt_concat(v1247, ":");
g_same(p_t, v1250, v1160);
}
else {
g_same(p_t, "Str:", v1160);
}
let v1252 = g_variant(p_t, v1244, rt_eq(v1240, "Ok"), v1161);
let v1253 = g_storeTemp(p_t, v1244, v1252);
return v1253;
}
if (rt_eq(v1240, "print")) {
let v1255 = !rt_eq(v1160, "F32:");
if (v1255) {
v1255 = !rt_eq(v1160, "F64:"); }
let v1256 = v1255;
if (v1256) {
v1256 = !rt_eq(v1160, "Int:"); }
let v1257 = v1256;
if (v1257) {
v1257 = !rt_eq(v1160, "UInt:"); }
let v1258 = v1257;
if (v1258) {
v1258 = !rt_eq(v1160, "Byte:"); }
let v1259 = v1258;
if (v1259) {
v1259 = !rt_eq(v1160, "Str:"); }
let v1260 = v1259;
if (v1260) {
v1260 = !rt_eq(v1160, "Bool:"); }
if (v1260) {
g_error(p_t, "print expects one scalar");
}
let v1262 = "rt_printStr";
if (rt_eq(v1160, "Int:")) {
v1262 = "rt_printInt";
}
let v1264 = rt_eq(v1160, "UInt:");
if (!v1264) {
v1264 = rt_eq(v1160, "Byte:"); }
if (v1264) {
v1262 = "rt_printUInt";
}
if (rt_eq(v1160, "Bool:")) {
v1262 = "rt_printBool";
}
if (rt_eq(v1160, "F32:")) {
v1262 = "rt_printF32";
}
if (rt_eq(v1160, "F64:")) {
v1262 = "rt_printF64";
}
let v1269 = rt_concat(v1161, ")");
let v1270 = g_cat(v1262, "(", v1269);
let v1271 = g_storeTemp(p_t, "Unit", v1270);
return v1271;
}
let v1272 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1272, "")) {
let v1274 = rt_eq(v1240, "tasks::sleep");
if (!v1274) {
v1274 = rt_eq(v1240, "tasks::yield_now"); }
if (v1274) {
let v1276 = "rt_taskYield";
if (rt_eq(v1240, "tasks::sleep")) {
g_same(p_t, "Int:", v1160);
v1276 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1160);
}
let v1279 = g_taskKind(p_t, "Unit");
let v1280 = rt_concat(v1161, ")");
let v1281 = g_cat(v1276, "(", v1280);
let v1282 = g_storeTemp(p_t, v1279, v1281);
return v1282;
}
let v1283 = rt_eq(v1240, "tasks::cancel");
if (!v1283) {
v1283 = rt_eq(v1240, "tasks::cancelled"); }
if (v1283) {
g_same(p_t, "Task_Unit:", v1160);
if (rt_eq(v1240, "tasks::cancel")) {
let v1286 = g_cat("rt_taskCancel(", v1161, ")");
let v1287 = g_storeTemp(p_t, "Bool", v1286);
return v1287;
}
let v1288 = g_cat("rt_taskCancelled(", v1161, ")");
let v1289 = g_storeTemp(p_t, "Bool", v1288);
return v1289;
}
if (rt_eq(v1240, "tasks::ready")) {
let v1291 = g_isTask(v1162);
let v1292 = (!v1291);
if (!v1292) {
let v1293 = rt_concat(v1162, ":");
v1292 = !rt_eq(v1160, v1293); }
if (v1292) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1295 = g_cat("rt_taskReady(", v1161, ")");
let v1296 = g_storeTemp(p_t, "Bool", v1295);
return v1296;
}
}
let v1297 = g_key("fn", v1240);
let v1298 = rt_lookup(p_t, v1297);
let v1299 = v1298;
if (rt_eq(v1299, "")) {
let v1301 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1301);
}
let v1302 = g_key("async", v1240);
let v1303 = rt_lookup(p_t, v1302);
if (!rt_eq(v1303, "")) {
let v1305 = g_taskKind(p_t, v1299);
v1299 = v1305;
}
let v1306 = g_key("params", v1240);
let v1307 = rt_lookup(p_t, v1306);
let v1308 = v1307;
if (!rt_eq(v1308, v1160)) {
let v1310 = g_showTypes(v1308);
let v1311 = rt_concat("expected ", v1310);
let v1312 = g_showTypes(v1160);
let v1313 = g_cat(v1311, ", got ", v1312);
g_errorAt(p_t, p_token, v1313);
}
let v1314 = g_key("symbol", v1240);
let v1315 = rt_lookup(p_t, v1314);
let v1316 = v1315;
if (rt_eq(v1316, "")) {
let v1318 = rt_concat("g_", v1240);
v1316 = v1318;
}
let v1319 = g_key("builtin", v1240);
let v1320 = rt_lookup(p_t, v1319);
if (!rt_eq(v1320, "")) {
let v1322 = rt_bytes(v1240);
let v1323 = (v1322>=4n);
if (v1323) {
let v1324 = rt_cut(v1240, 0n, 4n);
v1323 = rt_eq(v1324, "host"); }
if (v1323) {
rt_put(p_t, "io", "yes");
let v1326 = rt_eq(v1240, "hostListen");
if (!v1326) {
v1326 = rt_eq(v1240, "hostPoll"); }
let v1327 = v1326;
if (!v1327) {
v1327 = rt_eq(v1240, "hostReply"); }
let v1328 = v1327;
if (!v1328) {
v1328 = rt_eq(v1240, "hostStop"); }
let v1329 = v1328;
if (!v1329) {
v1329 = rt_eq(v1240, "hostChannel"); }
if (v1329) {
rt_put(p_t, "serverHost", "yes");
}
let v1331 = rt_eq(v1240, "hostLaunch");
if (!v1331) {
v1331 = rt_eq(v1240, "hostJob"); }
let v1332 = v1331;
if (!v1332) {
v1332 = rt_eq(v1240, "hostSleep"); }
if (v1332) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v1240, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v1335 = rt_eq(v1240, "hostDownload");
if (!v1335) {
v1335 = rt_eq(v1240, "hostReceive"); }
if (v1335) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1240, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1338 = rt_eq(v1240, "hostStream");
if (!v1338) {
v1338 = rt_eq(v1240, "hostChunk"); }
let v1339 = v1338;
if (!v1339) {
v1339 = rt_eq(v1240, "hostSend"); }
if (v1339) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1341 = rt_concat("rt_", v1240);
v1316 = v1341;
let v1342 = rt_bytes(v1240);
let v1343 = (v1342>4n);
if (v1343) {
let v1344 = rt_cut(v1240, 0n, 4n);
v1343 = rt_eq(v1344, "ui::"); }
if (v1343) {
let v1346 = rt_bytes(v1240);
let v1347 = rt_cut(v1240, 4n, v1346);
let v1348 = rt_concat("ui.", v1347);
v1316 = v1348;
}
}
let v1349 = g_native(p_t);
let v1350 = v1349;
if (v1350) {
let v1351 = g_key("struct", v1240);
let v1352 = rt_lookup(p_t, v1351);
v1350 = !rt_eq(v1352, ""); }
if (v1350) {
let v1354 = g_cat("(R_", v1240, "){");
let v1355 = g_cat(v1354, v1161, "}");
let v1356 = g_storeTemp(p_t, v1299, v1355);
return v1356;
}
let v1357 = rt_concat(v1161, ")");
let v1358 = g_cat(v1316, "(", v1357);
let v1359 = g_storeTemp(p_t, v1299, v1358);
return v1359;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v1362 = g_native(p_t);
if ((!v1362)) {
let v1364 = g_cat("rt_index(", p_values, ")");
let v1365 = g_storeTemp(p_t, p_elem, v1364);
return v1365;
}
let v1366 = g_typename(p_elem);
let v1367 = g_cat("*(", v1366, " *)rt_element(");
let v1368 = g_cat(v1367, p_values, ")");
let v1369 = g_storeTemp(p_t, p_elem, v1368);
return v1369;
}
function g_listLiteral(p_t) {
let v1372 = rt_lookup(p_t, "hint");
let v1373 = g_key("element", v1372);
let v1374 = rt_lookup(p_t, v1373);
let v1375 = v1374;
rt_put(p_t, "hint", "");
let v1376 = "";
let v1377 = 0n;
let v1378 = true;
while (true) {
let v1379 = v1378;
if (v1379) {
let v1380 = g_peek(p_t);
v1379 = !rt_eq(v1380, "]"); }
if (!(v1379)) break;
let v1382 = g_expression(p_t, 1n);
let v1383 = v1382;
if (rt_eq(v1375, "")) {
v1375 = v1383.m_kind;
}
g_same(p_t, v1375, v1383.m_kind);
if ((v1377>0n)) {
let v1386 = rt_concat(v1376, ", ");
v1376 = v1386;
}
let v1387 = rt_concat(v1376, v1383.m_code);
v1376 = v1387;
let v1388 = rt_add(v1377, 1n);
v1377 = v1388;
let v1389 = g_accept(p_t, ",");
v1378 = v1389;
}
g_requireToken(p_t, "]");
if (rt_eq(v1375, "")) {
v1375 = "Int";
}
let v1391 = g_listKind(p_t, v1375);
let v1392 = v1391;
let v1393 = g_native(p_t);
if ((!v1393)) {
let v1395 = g_cat("[", v1376, "]");
let v1396 = g_storeTemp(p_t, v1392, v1395);
return v1396;
}
if (!rt_eq(v1375, "Int")) {
let v1398 = "NULL";
let v1399 = g_managed(v1375);
if (v1399) {
let v1401 = g_typename(v1375);
let v1402 = rt_concat("rt_trace_", v1401);
v1398 = v1402;
}
let v1403 = "NULL";
if ((v1377>0n)) {
let v1405 = g_typename(v1375);
let v1406 = g_cat("(", v1405, "[]){");
let v1407 = g_cat(v1406, v1376, "}");
v1403 = v1407;
}
let v1408 = g_typename(v1375);
let v1409 = g_cat("sizeof(", v1408, "), ");
let v1410 = v1409;
let v1411 = rt_digits(v1377);
let v1412 = g_cat(v1411, ", ", v1410);
let v1413 = g_cat(v1403, ", ", v1412);
let v1414 = v1413;
let v1415 = rt_concat(v1398, ")");
let v1416 = g_cat("rt_vector(", v1414, v1415);
let v1417 = g_storeTemp(p_t, v1392, v1416);
return v1417;
}
if ((v1377==0n)) {
let v1419 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1419;
}
let v1420 = g_cat("rt_list((Int[]){", v1376, "}, ");
let v1421 = v1420;
let v1422 = rt_digits(v1377);
let v1423 = g_cat(v1421, v1422, ")");
let v1424 = g_storeTemp(p_t, "Ints", v1423);
return v1424;
}
function g_quoteToken(p_t, p_word) {
let v1427 = g_native(p_t);
let v1428 = v1427;
let v1429 = rt_lookup(p_t, "web");
let v1430 = rt_eq(v1429, "yes");
let v1431 = (!v1428);
if (v1431) {
v1431 = (!v1430); }
if (v1431) {
return p_word;
}
let v1433 = rt_dictionary();
let v1434 = v1433;
let v1435 = 0n;
let v1436 = 0n;
while (true) {
let v1437 = rt_bytes(p_word);
if (!((v1436<v1437))) break;
let v1439 = rt_byteAt(p_word, v1436);
let v1440 = v1439;
let v1441 = v1428;
if (v1441) {
v1441 = (v1440==63n); }
let v1442 = v1441;
if (!v1442) {
let v1443 = v1430;
if (v1443) {
v1443 = (v1440==60n); }
v1442 = v1443; }
if (v1442) {
let v1445 = rt_cut(p_word, v1435, v1436);
rt_pushText(v1434, v1445);
if (v1428) {
rt_pushText(v1434, "\\?");
}
else {
rt_pushText(v1434, "\\x3c");
}
let v1448 = rt_add(v1436, 1n);
v1435 = v1448;
}
let v1449 = rt_add(v1436, 1n);
v1436 = v1449;
}
let v1450 = rt_cut(p_word, v1435, v1436);
rt_pushText(v1434, v1450);
let v1451 = rt_finish(v1434);
return v1451;
}
function g_suspend(p_t, p_job) {
let v1454 = rt_lookup(p_t, "suspends");
if (rt_eq(v1454, "")) {
g_error(p_t, "await requires async fn");
}
let v1456 = g_parsingTemplate(p_t);
if (v1456) {
let v1458 = g_Expr("Generic", "");
return v1458;
}
let v1459 = g_key("joined", p_job.m_kind);
let v1460 = rt_lookup(p_t, v1459);
let v1461 = v1460;
if (rt_eq(v1461, "")) {
g_error(p_t, "await expects a Task");
}
let v1463 = g_native(p_t);
if ((!v1463)) {
let v1465 = g_cat("(yield ", p_job.m_code, ")");
let v1466 = g_storeTemp(p_t, v1461, v1465);
return v1466;
}
let v1467 = rt_lookup(p_t, "counter");
let v1468 = rt_number(v1467);
let v1469 = rt_add(v1468, 1n);
let v1470 = rt_digits(v1469);
let v1471 = v1470;
rt_put(p_t, "counter", v1471);
let v1472 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1472);
let v1473 = g_cat("self->pc = ", v1471, "; return; case ");
let v1474 = g_cat(v1473, v1471, ":;");
g_emit(p_t, v1474);
let v1475 = g_Expr("Unit", "");
let v1476 = v1475;
if (!rt_eq(v1461, "Unit")) {
let v1478 = g_typename(v1461);
let v1479 = g_cat("*(", v1478, " *)self->wait->value");
let v1480 = g_storeTemp(p_t, v1461, v1479);
v1476 = v1480;
}
g_emit(p_t, "self->wait = NULL;");
return v1476;
}
function g_closure(p_t) {
let v1483 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1483, "")) {
g_error(p_t, "nested closure");
}
let v1485 = g_identifier(p_t);
let v1486 = v1485;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v1487 = g_fresh(p_t);
let v1488 = v1487;
let v1489 = rt_lookup(p_t, "scope");
let v1490 = v1489;
let v1491 = g_key("parent", v1488);
rt_put(p_t, v1491, v1490);
rt_put(p_t, "scope", v1488);
g_bind(p_t, v1486, "Int", "arg", false);
rt_put(p_t, "lambda", v1488);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v1492 = g_expression(p_t, 1n);
let v1493 = v1492;
g_same(p_t, "Int", v1493.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v1490);
let v1494 = rt_lookup(p_t, "captures");
let v1495 = v1494;
let v1496 = g_native(p_t);
if ((!v1496)) {
let v1498 = g_cat("((env)=>arg=>", v1493.m_code, ")([");
let v1499 = v1498;
let v1500 = g_cat(v1499, v1495, "])");
let v1501 = g_storeTemp(p_t, "IntFn", v1500);
return v1501;
}
let v1502 = rt_concat("lambda_", v1488);
let v1503 = v1502;
let v1504 = g_cat("static Int ", v1503, "(Int arg, const Int *env) { (void)env; return ");
let v1505 = v1504;
let v1506 = g_cat(v1505, v1493.m_code, "; }");
g_declareType(p_t, v1506);
let v1507 = g_cat("rt_closure(", v1503, ",(Int[]){");
let v1508 = g_cat(v1507, v1495, "},sizeof(Int)*");
let v1509 = v1508;
let v1510 = rt_lookup(p_t, "captureCount");
let v1511 = g_cat(v1509, v1510, ")");
let v1512 = g_storeTemp(p_t, "IntFn", v1511);
return v1512;
}
function g_interpolate(p_t, p_raw) {
let v1515 = 1n;
let v1516 = v1515;
let v1517 = "\"\"";
while (true) {
let v1518 = rt_bytes(p_raw);
let v1519 = rt_sub(v1518, 1n);
if (!((v1515<v1519))) break;
let v1521 = rt_byteAt(p_raw, v1515);
if ((v1521==123n)) {
let v1523 = rt_cut(p_raw, v1516, v1515);
let v1524 = g_cat("\"", v1523, "\"");
let v1525 = g_quoteToken(p_t, v1524);
let v1526 = v1525;
let v1527 = g_cat("rt_concat(", v1517, ",");
let v1528 = g_cat(v1527, v1526, ")");
v1517 = v1528;
let v1529 = rt_add(v1515, 1n);
v1515 = v1529;
let v1530 = v1515;
while (true) {
let v1531 = rt_bytes(p_raw);
let v1532 = rt_sub(v1531, 1n);
let v1533 = (v1515<v1532);
if (v1533) {
let v1534 = rt_byteAt(p_raw, v1515);
v1533 = (v1534!=125n); }
if (!(v1533)) break;
let v1536 = rt_add(v1515, 1n);
v1515 = v1536;
}
let v1537 = rt_bytes(p_raw);
let v1538 = rt_sub(v1537, 1n);
if ((v1515==v1538)) {
g_error(p_t, "unclosed interpolation");
}
let v1540 = rt_cut(p_raw, v1530, v1515);
let v1541 = rt_lookup(p_t, "pos");
let v1542 = g_variable(p_t, v1540, v1541);
let v1543 = v1542;
let v1544 = v1543.m_code;
if (rt_eq(v1543.m_kind, "Int")) {
let v1546 = g_cat("rt_digits(", v1544, ")");
v1544 = v1546;
}
else {
if (rt_eq(v1543.m_kind, "Bool")) {
let v1548 = g_cat("(", v1544, " ? \"true\" : \"false\")");
v1544 = v1548;
}
else {
g_same(p_t, "Str", v1543.m_kind);
}
}
let v1550 = g_cat("rt_concat(", v1517, ",");
let v1551 = g_cat(v1550, v1544, ")");
v1517 = v1551;
let v1552 = rt_add(v1515, 1n);
v1516 = v1552;
}
let v1553 = rt_add(v1515, 1n);
v1515 = v1553;
}
let v1554 = rt_cut(p_raw, v1516, v1515);
let v1555 = g_cat("\"", v1554, "\"");
let v1556 = g_quoteToken(p_t, v1555);
let v1557 = v1556;
let v1558 = g_cat("rt_concat(", v1517, ",");
let v1559 = g_cat(v1558, v1557, ")");
let v1560 = g_storeTemp(p_t, "Str", v1559);
return v1560;
}
function g_atom(p_t) {
let v1563 = rt_lookup(p_t, "lambda");
let v1564 = !rt_eq(v1563, "");
if (v1564) {
let v1565 = g_peek(p_t);
let v1566 = rt_byteAt(v1565, 0n);
let v1567 = g_letter(v1566);
v1564 = (!v1567); }
let v1568 = v1564;
if (v1568) {
let v1569 = g_peek(p_t);
let v1570 = rt_byteAt(v1569, 0n);
let v1571 = g_digit(v1570);
v1568 = (!v1571); }
let v1572 = v1568;
if (v1572) {
let v1573 = g_peek(p_t);
v1572 = !rt_eq(v1573, "("); }
let v1574 = v1572;
if (v1574) {
let v1575 = g_peek(p_t);
v1574 = !rt_eq(v1575, "-"); }
if (v1574) {
g_error(p_t, "expected integer closure operand");
}
let v1577 = g_accept(p_t, "|");
if (v1577) {
let v1579 = g_closure(p_t);
return v1579;
}
let v1580 = g_peek(p_t);
let v1581 = rt_eq(v1580, "f");
if (v1581) {
let v1582 = rt_lookup(p_t, "pos");
let v1583 = rt_number(v1582);
let v1584 = rt_add(v1583, 1n);
let v1585 = rt_digits(v1584);
let v1586 = rt_lookup(p_t, v1585);
let v1587 = rt_byteAt(v1586, 0n);
v1581 = (v1587==34n); }
if (v1581) {
let v1589 = g_take(p_t);
let v1590 = g_take(p_t);
let v1591 = g_interpolate(p_t, v1590);
return v1591;
}
let v1592 = g_accept(p_t, "None");
if (v1592) {
let v1594 = rt_lookup(p_t, "hint");
let v1595 = v1594;
let v1596 = g_key("optional", v1595);
let v1597 = rt_lookup(p_t, v1596);
if (rt_eq(v1597, "")) {
g_error(p_t, "None requires Option type");
}
let v1599 = g_native(p_t);
if (v1599) {
let v1601 = g_typename(v1595);
let v1602 = g_cat("(", v1601, "){0}");
let v1603 = g_storeTemp(p_t, v1595, v1602);
return v1603;
}
let v1604 = g_storeTemp(p_t, v1595, "({ok:false})");
return v1604;
}
let v1605 = g_accept(p_t, "await");
if (v1605) {
let v1607 = g_expression(p_t, 7n);
let v1608 = g_suspend(p_t, v1607);
return v1608;
}
let v1609 = g_accept(p_t, "[");
if (v1609) {
let v1611 = g_listLiteral(p_t);
return v1611;
}
let v1612 = g_accept(p_t, "(");
if (v1612) {
let v1614 = g_expression(p_t, 1n);
let v1615 = v1614;
g_requireToken(p_t, ")");
return v1615;
}
let v1616 = g_accept(p_t, "!");
if (v1616) {
let v1618 = g_expression(p_t, 7n);
let v1619 = v1618;
g_same(p_t, "Bool", v1619.m_kind);
let v1620 = g_cat("(!", v1619.m_code, ")");
let v1621 = g_Expr("Bool", v1620);
return v1621;
}
let v1622 = g_accept(p_t, "-");
if (v1622) {
let v1624 = g_expression(p_t, 7n);
let v1625 = v1624;
let v1626 = g_parsingTemplate(p_t);
let v1627 = v1626;
if (v1627) {
v1627 = rt_eq(v1625.m_kind, "Generic"); }
if (v1627) {
return v1625;
}
let v1629 = g_floating(v1625.m_kind);
if (v1629) {
let v1631 = g_cat("(-", v1625.m_code, ")");
let v1632 = g_Expr(v1625.m_kind, v1631);
return v1632;
}
g_same(p_t, "Int", v1625.m_kind);
let v1633 = g_cat("rt_neg(", v1625.m_code, ")");
let v1634 = g_storeTemp(p_t, "Int", v1633);
return v1634;
}
let v1635 = g_peek(p_t);
let v1636 = v1635;
let v1637 = rt_eq(v1636, "true");
if (!v1637) {
v1637 = rt_eq(v1636, "false"); }
if (v1637) {
let v1639 = g_take(p_t);
let v1640 = g_Expr("Bool", v1639);
return v1640;
}
let v1641 = rt_byteAt(v1636, 0n);
let v1642 = g_digit(v1641);
if (v1642) {
let v1644 = g_take(p_t);
let v1645 = g_key("floatKind", v1636);
let v1646 = rt_lookup(p_t, v1645);
let v1647 = v1646;
if (!rt_eq(v1647, "")) {
let v1649 = g_key("floatValue", v1636);
let v1650 = rt_lookup(p_t, v1649);
let v1651 = v1650;
if (rt_eq(v1647, "F32")) {
let v1653 = g_cat("rt_f32(", v1651, ")");
let v1654 = g_Expr(v1647, v1653);
return v1654;
}
let v1655 = g_Expr(v1647, v1651);
return v1655;
}
let v1656 = "Int";
let v1657 = v1636;
let v1658 = rt_bytes(v1636);
let v1659 = v1658;
let v1660 = rt_sub(v1659, 1n);
let v1661 = rt_byteAt(v1636, v1660);
if ((v1661==117n)) {
v1656 = "UInt";
let v1663 = rt_sub(v1659, 1n);
let v1664 = rt_cut(v1636, 0n, v1663);
v1657 = v1664;
}
else {
let v1665 = rt_sub(v1659, 2n);
let v1666 = rt_byteAt(v1636, v1665);
if ((v1666==117n)) {
v1656 = "Byte";
let v1668 = rt_sub(v1659, 2n);
let v1669 = rt_cut(v1636, 0n, v1668);
v1657 = v1669;
}
}
let v1670 = g_native(p_t);
if ((!v1670)) {
let v1672 = rt_concat(v1657, "n");
let v1673 = g_Expr(v1656, v1672);
return v1673;
}
if (rt_eq(v1656, "Int")) {
let v1675 = g_cat("INT64_C(", v1657, ")");
let v1676 = g_Expr(v1656, v1675);
return v1676;
}
let v1677 = g_cat("UINT64_C(", v1657, ")");
let v1678 = g_Expr(v1656, v1677);
return v1678;
}
let v1679 = rt_byteAt(v1636, 0n);
if ((v1679==34n)) {
let v1681 = g_take(p_t);
let v1682 = g_quoteToken(p_t, v1681);
let v1683 = g_Expr("Str", v1682);
return v1683;
}
let v1684 = rt_lookup(p_t, "pos");
let v1685 = v1684;
let v1686 = g_identifier(p_t);
let v1687 = v1686;
let v1688 = g_accept(p_t, "::");
if (v1688) {
let v1690 = v1687;
let v1691 = g_identifier(p_t);
let v1692 = g_cat(v1687, "::", v1691);
v1687 = v1692;
let v1693 = g_key("enum", v1690);
let v1694 = rt_lookup(p_t, v1693);
if (!rt_eq(v1694, "")) {
let v1696 = g_key("case", v1687);
let v1697 = rt_lookup(p_t, v1696);
let v1698 = v1697;
if (rt_eq(v1698, "")) {
g_errorAt(p_t, v1685, "unknown enum variant");
}
let v1700 = g_native(p_t);
if (v1700) {
let v1702 = g_Expr(v1690, v1698);
return v1702;
}
let v1703 = rt_concat(v1698, "n");
let v1704 = g_Expr(v1690, v1703);
return v1704;
}
}
let v1705 = g_accept(p_t, "(");
if (v1705) {
let v1707 = rt_lookup(p_t, "currentSpace");
let v1708 = rt_concat(v1707, v1687);
let v1709 = v1708;
let v1710 = g_key("fn", v1709);
let v1711 = rt_lookup(p_t, v1710);
if (!rt_eq(v1711, "")) {
v1687 = v1709;
}
let v1713 = g_Expr("", "");
let v1714 = g_call(p_t, v1687, v1713, v1685);
return v1714;
}
let v1715 = g_variable(p_t, v1687, v1685);
return v1715;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1720 = rt_eq(p_op, "==");
if (!v1720) {
v1720 = rt_eq(p_op, "!="); }
if (v1720) {
return 3n;
}
let v1722 = rt_eq(p_op, "<");
if (!v1722) {
v1722 = rt_eq(p_op, ">"); }
let v1723 = v1722;
if (!v1723) {
v1723 = rt_eq(p_op, "<="); }
let v1724 = v1723;
if (!v1724) {
v1724 = rt_eq(p_op, ">="); }
if (v1724) {
return 4n;
}
let v1726 = rt_eq(p_op, "+");
if (!v1726) {
v1726 = rt_eq(p_op, "-"); }
if (v1726) {
return 5n;
}
let v1728 = rt_eq(p_op, "*");
if (!v1728) {
v1728 = rt_eq(p_op, "/"); }
let v1729 = v1728;
if (!v1729) {
v1729 = rt_eq(p_op, "%"); }
if (v1729) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1733 = g_parsingTemplate(p_t);
let v1734 = v1733;
if (v1734) {
let v1735 = rt_eq(p_a.m_kind, "Generic");
if (!v1735) {
v1735 = rt_eq(p_b.m_kind, "Generic"); }
v1734 = v1735; }
if (v1734) {
let v1737 = g_Expr("Generic", "");
return v1737;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1738 = g_floating(p_a.m_kind);
if (v1738) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1741 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1742 = g_cat("(", v1741, ")");
let v1743 = v1742;
let v1744 = g_precedence(p_op);
if ((v1744<=4n)) {
let v1746 = g_Expr("Bool", v1743);
return v1746;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1748 = g_cat("rt_f32(", v1743, ")");
v1743 = v1748;
}
let v1749 = g_storeTemp(p_t, p_a.m_kind, v1743);
return v1749;
}
let v1750 = rt_eq(p_op, "==");
if (!v1750) {
v1750 = rt_eq(p_op, "!="); }
if (v1750) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1753 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1753 = "!rt_eq(";
}
let v1755 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1756 = g_cat(v1753, v1755, ")");
let v1757 = g_Expr("Bool", v1756);
return v1757;
}
let v1758 = g_scalarInt(p_a.m_kind);
let v1759 = (!v1758);
if (v1759) {
v1759 = !rt_eq(p_a.m_kind, "Bool"); }
let v1760 = v1759;
if (v1760) {
let v1761 = g_key("enum", p_a.m_kind);
let v1762 = rt_lookup(p_t, v1761);
v1760 = rt_eq(v1762, ""); }
if (v1760) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1765 = g_scalarInt(p_a.m_kind);
if ((!v1765)) {
g_error(p_t, "expected integer operands");
}
}
let v1767 = g_precedence(p_op);
if ((v1767<=4n)) {
let v1769 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1770 = g_cat("(", v1769, ")");
let v1771 = g_Expr("Bool", v1770);
return v1771;
}
let v1772 = "add";
if (rt_eq(p_op, "-")) {
v1772 = "sub";
}
if (rt_eq(p_op, "*")) {
v1772 = "mul";
}
if (rt_eq(p_op, "/")) {
v1772 = "div";
}
if (rt_eq(p_op, "%")) {
v1772 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1778 = g_cat(p_a.m_kind, "_", v1772);
v1772 = v1778;
}
let v1779 = g_cat("rt_", v1772, "(");
let v1780 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1781 = g_cat(v1779, v1780, ")");
let v1782 = g_storeTemp(p_t, p_a.m_kind, v1781);
return v1782;
}
function g_expression(p_t, p_minRank) {
let v1785 = g_atom(p_t);
let v1786 = v1785;
while (true) {
let v1787 = g_peek(p_t);
let v1788 = rt_eq(v1787, ".");
if (!v1788) {
let v1789 = g_peek(p_t);
v1788 = rt_eq(v1789, "["); }
if (!(v1788)) break;
let v1791 = g_accept(p_t, "[");
if (v1791) {
let v1793 = g_key("element", v1786.m_kind);
let v1794 = rt_lookup(p_t, v1793);
let v1795 = v1794;
if (rt_eq(v1795, "")) {
g_same(p_t, "Ints", v1786.m_kind);
}
let v1797 = g_expression(p_t, 1n);
let v1798 = v1797;
g_same(p_t, "Int", v1798.m_kind);
g_requireToken(p_t, "]");
if (rt_eq(v1795, "")) {
let v1800 = g_cat(v1786.m_code, ", ", v1798.m_code);
let v1801 = g_cat("rt_index(", v1800, ")");
let v1802 = g_storeTemp(p_t, "Int", v1801);
v1786 = v1802;
}
else {
let v1804 = g_cat(v1786.m_code, ", ", v1798.m_code);
let v1805 = g_vectorIndex(p_t, v1795, v1804);
v1786 = v1805;
}
}
else {
g_requireToken(p_t, ".");
let v1807 = rt_lookup(p_t, "pos");
let v1808 = v1807;
let v1809 = g_identifier(p_t);
let v1810 = v1809;
let v1811 = rt_eq(v1810, "await");
if (v1811) {
let v1812 = g_isTask(v1786.m_kind);
let v1813 = v1812;
if (!v1813) {
let v1814 = g_parsingTemplate(p_t);
v1813 = v1814; }
v1811 = v1813; }
if (v1811) {
let v1816 = g_suspend(p_t, v1786);
v1786 = v1816;
}
else {
let v1817 = g_accept(p_t, "(");
if (v1817) {
let v1819 = g_cat(v1786.m_kind, "::", v1810);
let v1820 = g_call(p_t, v1819, v1786, v1808);
v1786 = v1820;
}
else {
let v1821 = g_parsingTemplate(p_t);
if (v1821) {
let v1823 = g_Expr("Generic", "");
v1786 = v1823;
}
else {
let v1825 = g_key("field", v1786.m_kind);
let v1826 = g_key(v1825, v1810);
let v1827 = rt_lookup(p_t, v1826);
let v1828 = v1827;
if (rt_eq(v1828, "")) {
let v1830 = rt_concat("unknown field ", v1810);
g_errorAt(p_t, v1808, v1830);
}
let v1831 = g_cat(v1786.m_code, ".m_", v1810);
let v1832 = g_Expr(v1828, v1831);
v1786 = v1832;
}
}
}
}
}
while (true) {
let v1833 = g_peek(p_t);
let v1834 = g_precedence(v1833);
if (!((v1834>=p_minRank))) break;
let v1836 = g_take(p_t);
let v1837 = v1836;
let v1838 = rt_lookup(p_t, "lambda");
let v1839 = !rt_eq(v1838, "");
if (v1839) {
let v1840 = g_precedence(v1837);
v1839 = (v1840<5n); }
if (v1839) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v1842 = g_precedence(v1837);
let v1843 = v1842;
if ((v1843<=2n)) {
g_same(p_t, "Bool", v1786.m_kind);
let v1845 = g_storeTemp(p_t, "Bool", v1786.m_code);
let v1846 = v1845;
let v1847 = v1846.m_code;
if (rt_eq(v1837, "||")) {
let v1849 = rt_concat("!", v1847);
v1847 = v1849;
}
let v1850 = g_cat("if (", v1847, ") {");
g_emit(p_t, v1850);
let v1851 = g_saveRoots(p_t);
let v1852 = v1851;
let v1853 = rt_add(v1843, 1n);
let v1854 = g_expression(p_t, v1853);
let v1855 = v1854;
g_same(p_t, "Bool", v1855.m_kind);
let v1856 = g_native(p_t);
if (v1856) {
let v1858 = rt_concat(v1855.m_code, ";");
let v1859 = g_cat(v1846.m_code, " = ", v1858);
g_emit(p_t, v1859);
g_restoreRoots(p_t, v1852);
g_emit(p_t, "}");
}
else {
let v1861 = rt_concat(v1855.m_code, "; }");
let v1862 = g_cat(v1846.m_code, " = ", v1861);
g_emit(p_t, v1862);
}
v1786 = v1846;
}
else {
let v1864 = rt_add(v1843, 1n);
let v1865 = g_expression(p_t, v1864);
let v1866 = v1865;
let v1867 = g_combine(p_t, v1837, v1786, v1866);
v1786 = v1867;
}
}
return v1786;
}
function g_conditional(p_t) {
let v1870 = g_expression(p_t, 1n);
let v1871 = v1870;
g_same(p_t, "Bool", v1871.m_kind);
let v1872 = g_cat("if (", v1871.m_code, ") {");
g_emit(p_t, v1872);
let v1873 = g_block(p_t);
let v1874 = v1873;
g_emit(p_t, "}");
let v1875 = g_accept(p_t, "else");
if ((!v1875)) {
return false;
}
g_emit(p_t, "else {");
let v1877 = false;
let v1878 = g_accept(p_t, "if");
if (v1878) {
let v1880 = g_conditional(p_t);
v1877 = v1880;
}
else {
let v1882 = g_block(p_t);
v1877 = v1882;
}
g_emit(p_t, "}");
let v1883 = v1874;
if (v1883) {
v1883 = v1877; }
return v1883;
}
function g_matchArms(p_t) {
let v1886 = g_expression(p_t, 1n);
let v1887 = v1886;
let v1888 = g_storeTemp(p_t, v1887.m_kind, v1887.m_code);
let v1889 = v1888;
g_requireToken(p_t, "{");
let v1890 = rt_dictionary();
let v1891 = v1890;
let v1892 = true;
let v1893 = false;
let v1894 = true;
while (true) {
let v1895 = g_peek(p_t);
if (!(!rt_eq(v1895, "}"))) break;
if (v1893) {
g_error(p_t, "unreachable match arm");
}
let v1898 = "";
if ((!v1892)) {
v1898 = "else ";
}
let v1900 = rt_lookup(p_t, "scope");
let v1901 = v1900;
let v1902 = g_key("payload", v1889.m_kind);
let v1903 = rt_lookup(p_t, v1902);
let v1904 = v1903;
let v1905 = g_accept(p_t, "_");
if (v1905) {
v1893 = true;
let v1907 = rt_concat(v1898, "{");
g_emit(p_t, v1907);
}
else {
let v1908 = g_key("enum", v1889.m_kind);
let v1909 = rt_lookup(p_t, v1908);
if (!rt_eq(v1909, "")) {
let v1911 = g_peek(p_t);
let v1912 = !rt_eq(v1911, v1889.m_kind);
if (!v1912) {
let v1913 = rt_lookup(p_t, "pos");
let v1914 = rt_number(v1913);
let v1915 = rt_add(v1914, 1n);
let v1916 = rt_digits(v1915);
let v1917 = rt_lookup(p_t, v1916);
v1912 = !rt_eq(v1917, "::"); }
if (v1912) {
g_error(p_t, "expected qualified enum variant");
}
let v1919 = g_atom(p_t);
let v1920 = v1919;
g_same(p_t, v1889.m_kind, v1920.m_kind);
let v1921 = rt_hasKey(v1891, v1920.m_code);
if (v1921) {
g_error(p_t, "duplicate enum arm");
}
rt_put(v1891, v1920.m_code, "yes");
let v1923 = 1n;
let v1924 = rt_hasKey(v1891, "count");
if (v1924) {
let v1926 = rt_lookup(v1891, "count");
let v1927 = rt_number(v1926);
let v1928 = rt_add(v1927, 1n);
v1923 = v1928;
}
let v1929 = rt_digits(v1923);
rt_put(v1891, "count", v1929);
let v1930 = rt_digits(v1923);
let v1931 = g_key("enum", v1889.m_kind);
let v1932 = rt_lookup(p_t, v1931);
v1893 = rt_eq(v1930, v1932);
if (v1893) {
let v1934 = rt_concat(v1898, "{");
g_emit(p_t, v1934);
}
else {
let v1936 = rt_concat(v1898, "if (");
let v1937 = g_cat(v1889.m_code, "==", v1920.m_code);
let v1938 = g_cat(v1936, v1937, ") {");
g_emit(p_t, v1938);
}
}
else {
let v1939 = g_key("optional", v1889.m_kind);
let v1940 = rt_lookup(p_t, v1939);
if (!rt_eq(v1940, "")) {
let v1942 = g_take(p_t);
let v1943 = v1942;
let v1944 = !rt_eq(v1943, "Some");
if (v1944) {
v1944 = !rt_eq(v1943, "None"); }
if (v1944) {
g_error(p_t, "expected Some or None");
}
let v1946 = rt_hasKey(v1891, v1943);
if (v1946) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v1891, v1943, "yes");
let v1948 = rt_concat(v1889.m_code, ".ok");
let v1949 = v1948;
if (rt_eq(v1943, "Some")) {
g_requireToken(p_t, "(");
let v1951 = g_identifier(p_t);
let v1952 = v1951;
g_requireToken(p_t, ")");
let v1953 = g_fresh(p_t);
let v1954 = v1953;
let v1955 = g_key("parent", v1954);
rt_put(p_t, v1955, v1901);
rt_put(p_t, "scope", v1954);
let v1956 = g_key("optional", v1889.m_kind);
let v1957 = rt_lookup(p_t, v1956);
let v1958 = rt_concat(v1889.m_code, ".val");
g_bind(p_t, v1952, v1957, v1958, false);
}
else {
let v1960 = rt_concat("!", v1949);
v1949 = v1960;
}
if (v1892) {
let v1962 = g_cat("if (", v1949, ") {");
g_emit(p_t, v1962);
}
else {
g_emit(p_t, "else {");
v1893 = true;
}
}
else {
let v1964 = !rt_eq(v1904, "");
if (!v1964) {
let v1965 = g_parsingTemplate(p_t);
let v1966 = v1965;
if (v1966) {
let v1967 = g_peek(p_t);
let v1968 = rt_eq(v1967, "Ok");
if (!v1968) {
let v1969 = g_peek(p_t);
v1968 = rt_eq(v1969, "Err"); }
v1966 = v1968; }
v1964 = v1966; }
if (v1964) {
let v1971 = g_take(p_t);
let v1972 = v1971;
let v1973 = !rt_eq(v1972, "Ok");
if (v1973) {
v1973 = !rt_eq(v1972, "Err"); }
if (v1973) {
g_error(p_t, "expected Ok or Err");
}
let v1975 = rt_lookup(v1891, v1972);
if (!rt_eq(v1975, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1891, v1972, "yes");
g_requireToken(p_t, "(");
let v1977 = g_identifier(p_t);
let v1978 = v1977;
g_requireToken(p_t, ")");
let v1979 = g_fresh(p_t);
let v1980 = v1979;
let v1981 = g_key("parent", v1980);
rt_put(p_t, v1981, v1901);
rt_put(p_t, "scope", v1980);
let v1982 = rt_concat(v1889.m_code, ".ok");
let v1983 = v1982;
if (rt_eq(v1972, "Err")) {
let v1985 = rt_concat("!", v1983);
v1983 = v1985;
}
if (v1892) {
let v1987 = g_cat("if (", v1983, ") {");
g_emit(p_t, v1987);
}
else {
g_emit(p_t, "else {");
v1893 = true;
}
let v1989 = g_parsingTemplate(p_t);
if (v1989) {
let v1991 = g_fresh(p_t);
g_bind(p_t, v1978, "Generic", v1991, false);
}
else {
if (rt_eq(v1972, "Ok")) {
let v1993 = rt_concat(v1889.m_code, ".val");
g_bind(p_t, v1978, v1904, v1993, false);
}
else {
let v1995 = rt_concat(v1889.m_code, ".err");
g_bind(p_t, v1978, "Str", v1995, false);
}
}
}
else {
let v1997 = g_accept(p_t, "-");
let v1998 = v1997;
let v1999 = g_peek(p_t);
let v2000 = v1999;
let v2001 = rt_byteAt(v2000, 0n);
let v2002 = g_digit(v2001);
let v2003 = (!v2002);
if (v2003) {
let v2004 = rt_byteAt(v2000, 0n);
v2003 = (v2004!=34n); }
let v2005 = v2003;
if (v2005) {
v2005 = !rt_eq(v2000, "true"); }
let v2006 = v2005;
if (v2006) {
v2006 = !rt_eq(v2000, "false"); }
if (v2006) {
g_error(p_t, "expected literal or _");
}
let v2008 = g_key("floatKind", v2000);
let v2009 = rt_lookup(p_t, v2008);
if (!rt_eq(v2009, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v2011 = g_atom(p_t);
let v2012 = v2011;
let v2013 = v2000;
if (v1998) {
g_same(p_t, "Int", v2012.m_kind);
let v2015 = rt_concat("-", v2012.m_code);
let v2016 = g_Expr("Int", v2015);
v2012 = v2016;
if (!rt_eq(v2000, "0")) {
let v2018 = rt_concat("-", v2000);
v2013 = v2018;
}
}
let v2019 = rt_lookup(v1891, v2013);
if (!rt_eq(v2019, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1891, v2013, "yes");
let v2021 = g_combine(p_t, "==", v1889, v2012);
let v2022 = v2021;
let v2023 = rt_lookup(v1891, "true");
let v2024 = !rt_eq(v2023, "");
if (v2024) {
let v2025 = rt_lookup(v1891, "false");
v2024 = !rt_eq(v2025, ""); }
if (v2024) {
v1893 = true;
g_emit(p_t, "else {");
}
else {
let v2028 = rt_concat(v1898, "if (");
let v2029 = g_cat(v2028, v2022.m_code, ") {");
g_emit(p_t, v2029);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v2030 = g_block(p_t);
if ((!v2030)) {
v1894 = false;
}
rt_put(p_t, "scope", v1901);
g_emit(p_t, "}");
v1892 = false;
let v2032 = g_peek(p_t);
if (!rt_eq(v2032, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1893)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v2035 = g_take(p_t);
return v1894;
}
function g_returnValue(p_t, p_value) {
let v2038 = g_inFrame(p_t);
if (v2038) {
if (!rt_eq(p_value, "")) {
let v2041 = rt_lookup(p_t, "return");
let v2042 = g_typename(v2041);
let v2043 = g_cat("*(", v2042, " *)self->value = ");
let v2044 = g_cat(v2043, p_value, ";");
g_emit(p_t, v2044);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v2048 = g_cat("return ", p_value, ";");
g_emit(p_t, v2048);
}
}
}
function g_statement(p_t) {
let v2051 = "";
let v2052 = g_peek(p_t);
if (!rt_eq(v2052, "return")) {
let v2054 = g_saveRoots(p_t);
v2051 = v2054;
}
let v2055 = g_accept(p_t, "match");
if (v2055) {
let v2057 = g_matchArms(p_t);
let v2058 = v2057;
g_restoreRoots(p_t, v2051);
return v2058;
}
let v2059 = g_accept(p_t, "if");
if (v2059) {
let v2061 = g_conditional(p_t);
let v2062 = v2061;
g_restoreRoots(p_t, v2051);
return v2062;
}
let v2063 = g_accept(p_t, "while");
if (v2063) {
g_emit(p_t, "while (true) {");
let v2065 = g_native(p_t);
if (v2065) {
g_emit(p_t, "rt_collect();");
}
let v2067 = g_expression(p_t, 1n);
let v2068 = v2067;
g_same(p_t, "Bool", v2068.m_kind);
g_restoreRoots(p_t, v2051);
let v2069 = g_cat("if (!(", v2068.m_code, ")) break;");
g_emit(p_t, v2069);
let v2070 = g_block(p_t);
g_restoreRoots(p_t, v2051);
g_emit(p_t, "}");
return false;
}
let v2071 = g_accept(p_t, "return");
if (v2071) {
let v2073 = rt_lookup(p_t, "return");
let v2074 = v2073;
let v2075 = g_peek(p_t);
if (rt_eq(v2075, ";")) {
g_same(p_t, v2074, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v2074);
let v2078 = g_expression(p_t, 1n);
let v2079 = v2078;
rt_put(p_t, "hint", "");
if (rt_eq(v2079.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v2074, v2079.m_kind);
g_returnValue(p_t, v2079.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v2081 = g_peek(p_t);
let v2082 = rt_eq(v2081, "var");
if (!v2082) {
let v2083 = g_peek(p_t);
v2082 = rt_eq(v2083, "let"); }
if (v2082) {
let v2085 = g_take(p_t);
let v2086 = rt_eq(v2085, "var");
let v2087 = g_identifier(p_t);
let v2088 = v2087;
let v2089 = "";
let v2090 = g_accept(p_t, ":");
if (v2090) {
let v2092 = g_kindOf(p_t);
v2089 = v2092;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v2089);
let v2093 = g_expression(p_t, 1n);
let v2094 = v2093;
rt_put(p_t, "hint", "");
let v2095 = g_accept(p_t, "?");
if (v2095) {
let v2097 = rt_lookup(p_t, "return");
let v2098 = v2097;
let v2099 = g_key("payload", v2094.m_kind);
let v2100 = rt_lookup(p_t, v2099);
let v2101 = v2100;
let v2102 = g_parsingTemplate(p_t);
if (v2102) {
let v2104 = g_Expr("Generic", "");
v2094 = v2104;
}
else {
let v2106 = rt_eq(v2101, "");
if (!v2106) {
let v2107 = g_key("payload", v2098);
let v2108 = rt_lookup(p_t, v2107);
v2106 = rt_eq(v2108, ""); }
if (v2106) {
g_error(p_t, "? needs a Result value and return type");
}
let v2110 = rt_concat(v2094.m_code, ".err");
let v2111 = g_variant(p_t, v2098, false, v2110);
let v2112 = v2111;
let v2113 = g_cat("if (!", v2094.m_code, ".ok) {");
g_emit(p_t, v2113);
g_returnValue(p_t, v2112);
g_emit(p_t, "}");
let v2114 = rt_concat(v2094.m_code, ".val");
let v2115 = g_Expr(v2101, v2114);
v2094 = v2115;
}
}
if (!rt_eq(v2089, "")) {
g_same(p_t, v2089, v2094.m_kind);
}
let v2117 = g_fresh(p_t);
let v2118 = g_localSlot(p_t, v2094.m_kind, v2117);
let v2119 = v2118;
g_bind(p_t, v2088, v2094.m_kind, v2119, v2086);
let v2120 = g_declaration(p_t, v2094.m_kind, v2119);
let v2121 = rt_concat(v2094.m_code, ";");
let v2122 = g_cat(v2120, " = ", v2121);
g_emit(p_t, v2122);
g_restoreRoots(p_t, v2051);
g_root(p_t, v2094.m_kind, v2119);
}
else {
let v2124 = rt_lookup(p_t, "pos");
let v2125 = rt_number(v2124);
let v2126 = rt_add(v2125, 1n);
let v2127 = rt_digits(v2126);
let v2128 = rt_lookup(p_t, v2127);
let v2129 = v2128;
let v2130 = rt_eq(v2129, "=");
if (!v2130) {
v2130 = rt_eq(v2129, "+="); }
let v2131 = v2130;
if (!v2131) {
v2131 = rt_eq(v2129, "-="); }
let v2132 = v2131;
if (!v2132) {
v2132 = rt_eq(v2129, "*="); }
if (v2132) {
let v2134 = rt_lookup(p_t, "pos");
let v2135 = v2134;
let v2136 = g_identifier(p_t);
let v2137 = g_variable(p_t, v2136, v2135);
let v2138 = v2137;
let v2139 = g_key("mut", v2138.m_code);
let v2140 = rt_lookup(p_t, v2139);
if (rt_eq(v2140, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v2142 = g_take(p_t);
let v2143 = v2142;
let v2144 = g_expression(p_t, 1n);
let v2145 = v2144;
g_same(p_t, v2138.m_kind, v2145.m_kind);
if (!rt_eq(v2143, "=")) {
let v2147 = rt_cut(v2143, 0n, 1n);
let v2148 = g_combine(p_t, v2147, v2138, v2145);
v2145 = v2148;
}
let v2149 = rt_concat(v2145.m_code, ";");
let v2150 = g_cat(v2138.m_code, " = ", v2149);
g_emit(p_t, v2150);
}
else {
let v2152 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v2051);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v2155 = rt_lookup(p_t, "scope");
let v2156 = v2155;
let v2157 = g_fresh(p_t);
let v2158 = v2157;
let v2159 = g_key("parent", v2158);
rt_put(p_t, v2159, v2156);
rt_put(p_t, "scope", v2158);
let v2160 = false;
while (true) {
let v2161 = g_peek(p_t);
if (!(!rt_eq(v2161, "}"))) break;
if (v2160) {
g_error(p_t, "unreachable statement");
}
let v2164 = g_statement(p_t);
v2160 = v2164;
}
let v2165 = g_take(p_t);
rt_put(p_t, "scope", v2156);
return v2160;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v2168 = rt_lookup(p_t, "return");
let v2169 = v2168;
let v2170 = "0";
let v2171 = "NULL";
if (!rt_eq(v2169, "Unit")) {
let v2173 = g_typename(v2169);
let v2174 = g_cat("sizeof(", v2173, ")");
v2170 = v2174;
let v2175 = g_managed(v2169);
if (v2175) {
let v2177 = g_typename(v2169);
let v2178 = rt_concat("rt_trace_", v2177);
v2171 = v2178;
}
}
let v2179 = rt_lookup(p_t, "slots");
let v2180 = g_cat("typedef struct { ", v2179, "} ");
let v2181 = g_cat(v2180, p_frameType, ";");
g_declareType(p_t, v2181);
let v2182 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v2183 = v2182;
let v2184 = rt_lookup(p_t, "traces");
let v2185 = g_cat(p_frameType, " *v = p; (void)v; ", v2184);
let v2186 = v2185;
let v2187 = g_cat(v2183, v2186, "}");
g_declareType(p_t, v2187);
let v2188 = g_key("header", p_name);
let v2189 = rt_lookup(p_t, v2188);
let v2190 = rt_concat(v2189, " {");
g_emit(p_t, v2190);
let v2191 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v2192 = v2191;
let v2193 = g_cat("sizeof(", p_frameType, "), trace_");
let v2194 = g_cat(v2193, p_frameType, ", ");
let v2195 = v2194;
let v2196 = rt_concat(v2171, ");");
let v2197 = g_cat(v2170, ", ", v2196);
let v2198 = g_cat(v2192, v2195, v2197);
g_emit(p_t, v2198);
let v2199 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v2199);
let v2200 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v2200);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
let v2203 = g_key("body", p_name);
let v2204 = rt_lookup(p_t, v2203);
rt_put(p_t, "pos", v2204);
let v2205 = g_key("space", p_name);
let v2206 = rt_lookup(p_t, v2205);
rt_put(p_t, "currentSpace", v2206);
let v2207 = g_key("generic", p_name);
let v2208 = rt_lookup(p_t, v2207);
let v2209 = v2208;
if (!rt_eq(v2209, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v2209);
rt_put(p_t, "concrete", "Generic");
}
else {
let v2212 = g_key("substitution", p_name);
let v2213 = rt_lookup(p_t, v2212);
rt_put(p_t, "typeVar", v2213);
let v2214 = g_key("actual", p_name);
let v2215 = rt_lookup(p_t, v2214);
rt_put(p_t, "concrete", v2215);
}
let v2216 = g_key("fn", p_name);
let v2217 = rt_lookup(p_t, v2216);
let v2218 = v2217;
rt_put(p_t, "return", v2218);
let v2219 = g_fresh(p_t);
rt_put(p_t, "scope", v2219);
let v2220 = 0n;
let v2221 = g_key("param", p_name);
let v2222 = v2221;
let v2223 = g_key("async", p_name);
let v2224 = rt_lookup(p_t, v2223);
let v2225 = v2224;
rt_put(p_t, "suspends", v2225);
let v2226 = g_key("symbol", p_name);
let v2227 = rt_lookup(p_t, v2226);
let v2228 = rt_concat("Frame_", v2227);
let v2229 = v2228;
let v2230 = g_key("symbol", p_name);
let v2231 = rt_lookup(p_t, v2230);
let v2232 = rt_concat("resume_", v2231);
let v2233 = v2232;
let v2234 = g_inFrame(p_t);
if (v2234) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v2236 = g_cat("static void ", v2233, "(Future self) {");
g_emit(p_t, v2236);
let v2237 = rt_concat(v2229, " *f = self->frame; (void)f;");
g_emit(p_t, v2237);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v2239 = g_key("header", p_name);
let v2240 = rt_lookup(p_t, v2239);
let v2241 = rt_concat(v2240, " {");
g_emit(p_t, v2241);
if (!rt_eq(v2225, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v2243 = g_native(p_t);
if (v2243) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v2245 = rt_digits(v2220);
let v2246 = g_key(v2222, v2245);
let v2247 = rt_lookup(p_t, v2246);
if (!(!rt_eq(v2247, ""))) break;
let v2249 = rt_digits(v2220);
let v2250 = g_key(v2222, v2249);
let v2251 = rt_lookup(p_t, v2250);
let v2252 = v2251;
let v2253 = g_parameterKind(p_t, p_name, v2220);
let v2254 = v2253;
let v2255 = rt_concat("p_", v2252);
let v2256 = v2255;
let v2257 = g_localSlot(p_t, v2254, v2256);
let v2258 = v2257;
let v2259 = g_inFrame(p_t);
if (v2259) {
let v2261 = rt_lookup(p_t, "initSlots");
let v2262 = g_cat(v2258, " = ", v2256);
let v2263 = g_cat(v2261, v2262, "; ");
rt_put(p_t, "initSlots", v2263);
}
g_bind(p_t, v2252, v2254, v2258, false);
g_root(p_t, v2254, v2258);
let v2264 = rt_add(v2220, 1n);
v2220 = v2264;
}
let v2265 = g_native(p_t);
if (v2265) {
g_emit(p_t, "rt_collect();");
}
let v2267 = g_block(p_t);
let v2268 = v2267;
let v2269 = !rt_eq(v2218, "Unit");
if (v2269) {
v2269 = (!v2268); }
if (v2269) {
let v2271 = rt_concat("missing return in ", p_name);
g_error(p_t, v2271);
}
if ((!v2268)) {
let v2273 = g_inFrame(p_t);
if (v2273) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v2276 = g_inFrame(p_t);
if (v2276) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v2225, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v2279 = g_inFrame(p_t);
let v2280 = v2279;
if (v2280) {
let v2281 = g_parsingTemplate(p_t);
v2280 = (!v2281); }
if (v2280) {
g_taskConstructor(p_t, p_name, v2229, v2233);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v2285 = rt_concat(p_name, "Host");
let v2286 = rt_lookup(p_t, v2285);
if (rt_eq(v2286, "")) {
return "";
}
let v2288 = g_cat("selfhost/", p_name, p_suffix);
let v2289 = rt_resource(v2288);
let v2290 = rt_concat("\n", v2289);
return v2290;
}
function g_extensions(p_t, p_suffix) {
let v2293 = g_extension(p_t, "streams", p_suffix);
let v2294 = g_extension(p_t, "sqlite", p_suffix);
let v2295 = g_extension(p_t, "network", p_suffix);
let v2296 = g_cat(v2293, v2294, v2295);
let v2297 = v2296;
let v2298 = g_extension(p_t, "server", p_suffix);
let v2299 = v2298;
if (!rt_eq(v2299, "")) {
let v2301 = rt_concat("selfhost/channels", p_suffix);
let v2302 = rt_resource(v2301);
let v2303 = g_cat(v2299, "\n", v2302);
v2299 = v2303;
}
let v2304 = g_extension(p_t, "parallel", p_suffix);
let v2305 = v2304;
let v2306 = g_extension(p_t, "download", p_suffix);
let v2307 = g_cat(v2297, v2305, v2306);
let v2308 = g_extension(p_t, "scheduler", p_suffix);
let v2309 = g_cat(v2307, v2299, v2308);
return v2309;
}
function g_compile(p_file, p_mode, p_css) {
let v2312 = rt_dictionary();
let v2313 = v2312;
rt_put(v2313, "counter", "0");
let v2314 = rt_eq(p_mode, "--web");
let v2315 = rt_eq(p_mode, "--c");
if (!v2315) {
v2315 = rt_eq(p_mode, "--native"); }
let v2316 = v2315;
if (v2316) {
rt_put(v2313, "native", "yes");
}
if (v2314) {
rt_put(v2313, "web", "yes");
}
rt_put(v2313, "nextToken", "5");
let v2319 = rt_readText(p_file);
g_lex(v2313, p_file, v2319);
let v2320 = g_peek(v2313);
let v2321 = v2320;
let v2322 = !rt_eq(v2321, "");
if (v2322) {
v2322 = !rt_eq(v2321, "enum"); }
let v2323 = v2322;
if (v2323) {
v2323 = !rt_eq(v2321, "async"); }
let v2324 = v2323;
if (v2324) {
v2324 = !rt_eq(v2321, "fn"); }
let v2325 = v2324;
if (v2325) {
v2325 = !rt_eq(v2321, "mod"); }
let v2326 = v2325;
if (v2326) {
v2326 = !rt_eq(v2321, "struct"); }
let v2327 = v2326;
if (v2327) {
v2327 = !rt_eq(v2321, "interface"); }
let v2328 = v2327;
if (v2328) {
v2328 = !rt_eq(v2321, "impl"); }
if (v2328) {
rt_put(v2313, "0", "fn");
rt_put(v2313, "1", "main");
rt_put(v2313, "2", "(");
rt_put(v2313, "3", ")");
rt_put(v2313, "4", "{");
let v2330 = rt_lookup(v2313, "nextToken");
let v2331 = v2330;
let v2332 = rt_number(v2331);
let v2333 = rt_sub(v2332, 1n);
let v2334 = rt_digits(v2333);
let v2335 = v2334;
rt_put(v2313, v2335, "}");
let v2336 = rt_concat("@", v2331);
let v2337 = rt_concat("@", v2335);
let v2338 = rt_lookup(v2313, v2337);
rt_put(v2313, v2336, v2338);
let v2339 = rt_number(v2331);
let v2340 = rt_add(v2339, 1n);
let v2341 = rt_digits(v2340);
rt_put(v2313, "nextToken", v2341);
rt_put(v2313, "pos", "0");
}
g_library(v2313);
let v2342 = g_scan(v2313, p_file, "", 0n, false);
let v2343 = v2342;
let v2344 = g_standardLibrary(v2313, v2343);
let v2345 = v2344;
let v2346 = rt_lookup(v2313, "fn:main");
let v2347 = !rt_eq(v2346, "Unit");
if (!v2347) {
let v2348 = rt_lookup(v2313, "params:main");
v2347 = !rt_eq(v2348, ""); }
if (v2347) {
g_error(v2313, "expected fn main()");
}
let v2350 = 0n;
let v2351 = rt_digits(v2345);
rt_put(v2313, "count", v2351);
while (true) {
let v2352 = rt_lookup(v2313, "count");
let v2353 = rt_number(v2352);
if (!((v2350<v2353))) break;
let v2355 = rt_digits(v2350);
let v2356 = g_key("function", v2355);
let v2357 = rt_lookup(v2313, v2356);
let v2358 = v2357;
g_body(v2313, v2358);
let v2359 = rt_add(v2350, 1n);
v2350 = v2359;
}
let v2360 = "g_main();";
let v2361 = rt_lookup(v2313, "schedulerHost");
if (!rt_eq(v2361, "")) {
let v2363 = rt_concat(v2360, " rt_dispatch();");
v2360 = v2363;
}
if (v2316) {
let v2365 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v2360, " return 0; }");
g_emit(v2313, v2365);
let v2366 = rt_lookup(v2313, "types");
let v2367 = rt_lookup(v2313, "prototypes");
let v2368 = rt_concat(v2366, v2367);
let v2369 = v2368;
let v2370 = rt_resource("selfhost/runtime.c");
let v2371 = v2370;
let v2372 = rt_lookup(v2313, "io");
if (rt_eq(v2372, "yes")) {
let v2374 = rt_resource("selfhost/io.c");
let v2375 = g_cat(v2371, "\n", v2374);
v2371 = v2375;
}
let v2376 = rt_lookup(v2313, "serverHost");
if (!rt_eq(v2376, "")) {
let v2378 = rt_concat("#define GRAN_SERVER 1\n", v2371);
v2371 = v2378;
}
let v2379 = g_extensions(v2313, ".c");
let v2380 = rt_concat(v2371, v2379);
let v2381 = rt_finish(v2313);
let v2382 = rt_concat(v2369, v2381);
let v2383 = g_cat(v2380, "\n", v2382);
return v2383;
}
let v2384 = rt_resource("granlang/core.js");
let v2385 = rt_resource("selfhost/values.js");
let v2386 = g_cat(v2384, "\n", v2385);
let v2387 = v2386;
if (v2314) {
let v2389 = "";
if (!rt_eq(p_css, "")) {
let v2391 = rt_readText(p_css);
v2389 = v2391;
}
let v2392 = rt_lookup(v2313, "fn:update");
let v2393 = !rt_eq(v2392, "Unit");
if (!v2393) {
let v2394 = rt_lookup(v2313, "params:update");
v2393 = !rt_eq(v2394, "Str:Str:"); }
if (v2393) {
g_error(v2313, "web target requires fn update(action: String, value: String)");
}
let v2396 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v2397 = g_cat(v2396, v2389, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v2398 = v2397;
let v2399 = rt_resource("granlang/browser.js");
let v2400 = g_cat(v2387, "\n", v2399);
let v2401 = v2400;
let v2402 = g_cat(v2398, v2401, "\n");
let v2403 = rt_finish(v2313);
let v2404 = g_cat(v2402, v2403, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v2404;
}
let v2405 = rt_concat("reset(); ", v2360);
g_emit(v2313, v2405);
let v2406 = rt_resource("selfhost/node.js");
let v2407 = v2406;
let v2408 = rt_lookup(v2313, "io");
if (rt_eq(v2408, "yes")) {
let v2410 = rt_resource("selfhost/io.js");
let v2411 = g_cat(v2407, "\n", v2410);
v2407 = v2411;
}
let v2412 = g_cat("\"use strict\";\n", v2387, "\n");
let v2413 = g_extensions(v2313, ".js");
let v2414 = rt_concat(v2407, v2413);
let v2415 = rt_finish(v2313);
let v2416 = rt_concat("\n", v2415);
let v2417 = g_cat(v2412, v2414, v2416);
return v2417;
}
function g_main() {
let v2420 = rt_argument(1n);
let v2421 = v2420;
if (rt_eq(v2421, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v2423 = rt_eq(v2421, "--help");
if (!v2423) {
v2423 = rt_eq(v2421, ""); }
if (v2423) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v2425 = !rt_eq(v2421, "build");
if (v2425) {
v2425 = !rt_eq(v2421, "check"); }
let v2426 = v2425;
if (v2426) {
v2426 = !rt_eq(v2421, "run"); }
if (v2426) {
rt_fail("expected build, check or run (use --help)");
}
let v2428 = "--js";
let v2429 = "";
let v2430 = "";
let v2431 = "";
let v2432 = 2n;
while (true) {
let v2433 = rt_argument(v2432);
if (!(!rt_eq(v2433, ""))) break;
let v2435 = rt_argument(v2432);
let v2436 = v2435;
let v2437 = rt_eq(v2436, "--web");
if (!v2437) {
v2437 = rt_eq(v2436, "--js"); }
let v2438 = v2437;
if (!v2438) {
v2438 = rt_eq(v2436, "--native"); }
let v2439 = v2438;
if (!v2439) {
v2439 = rt_eq(v2436, "--c"); }
if (v2439) {
v2428 = v2436;
}
else {
if (rt_eq(v2436, "-o")) {
let v2442 = rt_add(v2432, 1n);
v2432 = v2442;
let v2443 = rt_argument(v2432);
v2430 = v2443;
if (rt_eq(v2430, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2436, "--css")) {
let v2446 = rt_add(v2432, 1n);
v2432 = v2446;
let v2447 = rt_argument(v2432);
v2431 = v2447;
if (rt_eq(v2431, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2449 = rt_eq(v2429, "");
if (v2449) {
let v2450 = rt_byteAt(v2436, 0n);
v2449 = (v2450!=45n); }
if (v2449) {
v2429 = v2436;
}
else {
let v2453 = rt_concat("unexpected argument ", v2436);
rt_fail(v2453);
}
}
}
}
let v2454 = rt_add(v2432, 1n);
v2432 = v2454;
}
if (rt_eq(v2429, "")) {
rt_fail("missing source path");
}
let v2456 = !rt_eq(v2431, "");
if (v2456) {
v2456 = !rt_eq(v2428, "--web"); }
if (v2456) {
rt_fail("--css needs --web");
}
let v2458 = rt_eq(v2421, "build");
if (v2458) {
v2458 = rt_eq(v2430, ""); }
if (v2458) {
rt_fail("build requires -o OUTPUT");
}
let v2460 = !rt_eq(v2421, "build");
if (v2460) {
v2460 = !rt_eq(v2430, ""); }
if (v2460) {
rt_fail("-o requires build");
}
let v2462 = rt_eq(v2421, "run");
if (v2462) {
v2462 = !rt_eq(v2428, "--js"); }
if (v2462) {
rt_fail("run uses JS, use build for other targets");
}
let v2464 = g_compile(v2429, v2428, v2431);
let v2465 = v2464;
if (rt_eq(v2421, "check")) {
return;
}
if (rt_eq(v2421, "run")) {
rt_executeJS(v2465);
return;
}
if (rt_eq(v2428, "--native")) {
rt_linkNative(v2430, v2465);
}
else {
rt_saveText(v2430, v2465);
}
}
reset(); g_main();
