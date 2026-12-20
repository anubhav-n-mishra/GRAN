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
function g_kindOf(p_t) {
let v318 = g_identifier(p_t);
let v319 = v318;
let v320 = rt_lookup(p_t, "typeVar");
if (rt_eq(v319, v320)) {
let v322 = rt_lookup(p_t, "concrete");
return v322;
}
let v323 = rt_eq(v319, "String");
if (!v323) {
v323 = rt_eq(v319, "Text"); }
if (v323) {
return "Str";
}
if (rt_eq(v319, "Float")) {
return "F64";
}
let v326 = g_floating(v319);
if (v326) {
return v319;
}
if (rt_eq(v319, "Result")) {
g_requireToken(p_t, "<");
let v329 = g_kindOf(p_t);
let v330 = v329;
let v331 = rt_eq(v330, "Generic");
if (!v331) {
let v332 = g_key("payload", v330);
let v333 = rt_lookup(p_t, v332);
v331 = !rt_eq(v333, ""); }
if (v331) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v335 = g_kindOf(p_t);
g_same(p_t, "Str", v335);
g_closeType(p_t);
let v336 = rt_concat("Res_", v330);
let v337 = v336;
let v338 = g_key("payload", v337);
let v339 = rt_lookup(p_t, v338);
if (rt_eq(v339, "")) {
let v341 = g_key("payload", v337);
rt_put(p_t, v341, v330);
let v342 = g_native(p_t);
if (v342) {
let v344 = g_typename(v330);
let v345 = g_cat("typedef struct { Bool ok; ", v344, " val; Str err; } ");
let v346 = v345;
let v347 = g_typename(v337);
let v348 = rt_concat(v347, ";");
let v349 = rt_concat(v346, v348);
g_declareType(p_t, v349);
let v350 = g_traceField(v330, "val");
let v351 = v350;
let v352 = g_cat("if (v->ok) { ", v351, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v337, v352);
}
}
return v337;
}
if (rt_eq(v319, "List")) {
g_requireToken(p_t, "<");
g_requireToken(p_t, "Int");
g_closeType(p_t);
return "Ints";
}
let v354 = g_scalarInt(v319);
let v355 = (!v354);
if (v355) {
v355 = !rt_eq(v319, "Bool"); }
let v356 = v355;
if (v356) {
v356 = !rt_eq(v319, "Str"); }
let v357 = v356;
if (v357) {
v357 = !rt_eq(v319, "Table"); }
let v358 = v357;
if (v358) {
let v359 = g_key("struct", v319);
let v360 = rt_lookup(p_t, v359);
v358 = rt_eq(v360, ""); }
if (v358) {
let v362 = rt_concat("unknown type ", v319);
g_error(p_t, v362);
}
return v319;
}
function g_parsingTemplate(p_t) {
let v365 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v365, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v368 = g_parsingTemplate(p_t);
let v369 = v368;
if (v369) {
let v370 = rt_eq(p_expected, "Generic");
if (!v370) {
v370 = rt_eq(p_actual, "Generic"); }
v369 = v370; }
if (v369) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v373 = rt_concat("expected ", p_expected);
let v374 = g_cat(v373, ", got ", p_actual);
g_error(p_t, v374);
}
}
function g_native(p_t) {
let v377 = rt_lookup(p_t, "native");
return rt_eq(v377, "yes");
}
function g_typename(p_k) {
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v381 = g_scalarInt(p_k);
let v382 = v381;
if (!v382) {
let v383 = g_floating(p_k);
v382 = v383; }
let v384 = v382;
if (!v384) {
v384 = rt_eq(p_k, "Ints"); }
let v385 = v384;
if (!v385) {
v385 = rt_eq(p_k, "Bool"); }
let v386 = v385;
if (!v386) {
v386 = rt_eq(p_k, "Str"); }
let v387 = v386;
if (!v387) {
v387 = rt_eq(p_k, "Table"); }
if (v387) {
return p_k;
}
let v389 = rt_concat("R_", p_k);
return v389;
}
function g_declaration(p_t, p_k, p_id) {
let v392 = g_native(p_t);
if (v392) {
let v394 = g_typename(p_k);
let v395 = g_cat(v394, " ", p_id);
return v395;
}
let v396 = rt_concat("let ", p_id);
return v396;
}
function g_emit(p_t, p_line) {
let v399 = g_parsingTemplate(p_t);
if ((!v399)) {
let v401 = rt_concat(p_line, "\n");
rt_pushText(p_t, v401);
}
}
function g_managed(p_k) {
let v404 = !rt_eq(p_k, "Unit");
if (v404) {
let v405 = g_scalarInt(p_k);
v404 = (!v405); }
let v406 = v404;
if (v406) {
let v407 = g_floating(p_k);
v406 = (!v407); }
let v408 = v406;
if (v408) {
v408 = !rt_eq(p_k, "Bool"); }
return v408;
}
function g_traceField(p_k, p_field) {
let v411 = g_managed(p_k);
if ((!v411)) {
return "";
}
let v413 = g_typename(p_k);
let v414 = g_cat("rt_trace_", v413, "(&v->");
let v415 = g_cat(v414, p_field, "); ");
return v415;
}
function g_tracer(p_t, p_k, p_fields) {
let v418 = g_typename(p_k);
let v419 = v418;
let v420 = g_cat("static void rt_trace_", v419, "(void *p) { ");
let v421 = v420;
let v422 = g_cat(v421, v419, " *v = p; (void)v; ");
let v423 = g_cat(v422, p_fields, "}");
g_declareType(p_t, v423);
}
function g_root(p_t, p_k, p_id) {
let v426 = g_native(p_t);
let v427 = v426;
if (v427) {
let v428 = g_managed(p_k);
v427 = v428; }
if (v427) {
let v430 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v431 = g_typename(p_k);
let v432 = g_cat(v430, v431, ");");
g_emit(p_t, v432);
}
}
function g_saveRoots(p_t) {
let v435 = g_native(p_t);
if ((!v435)) {
return "";
}
let v437 = g_fresh(p_t);
let v438 = v437;
let v439 = g_cat("size_t ", v438, " = rt_checkpoint();");
g_emit(p_t, v439);
return v438;
}
function g_restoreRoots(p_t, p_id) {
let v442 = g_native(p_t);
if (v442) {
let v444 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v444);
}
}
function g_declareType(p_t, p_definition) {
let v447 = rt_lookup(p_t, "types");
let v448 = g_cat(v447, p_definition, "\n");
rt_put(p_t, "types", v448);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v451 = g_key("fn", p_name);
let v452 = rt_lookup(p_t, v451);
if (!rt_eq(v452, "")) {
let v454 = rt_concat("duplicate function ", p_name);
g_error(p_t, v454);
}
let v455 = g_key("fn", p_name);
rt_put(p_t, v455, p_result);
let v456 = g_key("params", p_name);
rt_put(p_t, v456, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v459 = g_key("builtin", p_name);
rt_put(p_t, v459, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v462 = g_key("uses", p_name);
let v463 = rt_lookup(p_t, v462);
let v464 = rt_eq(v463, "");
if (!v464) {
let v465 = g_key("module", p_name);
let v466 = rt_lookup(p_t, v465);
v464 = !rt_eq(v466, ""); }
let v467 = v464;
if (!v467) {
let v468 = g_key("struct", p_name);
let v469 = rt_lookup(p_t, v468);
v467 = !rt_eq(v469, ""); }
if (v467) {
return p_n;
}
let v471 = p_host;
if (v471) {
let v472 = rt_lookup(p_t, "web");
v471 = rt_eq(v472, "yes"); }
if (v471) {
let v474 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v474);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v476 = g_cat("selfhost/std/", p_name, ".gran");
let v477 = v476;
let v478 = rt_resource(v477);
g_lex(p_t, v477, v478);
let v479 = g_key("module", p_name);
rt_put(p_t, v479, "yes");
let v480 = rt_concat(p_name, "::");
let v481 = g_scan(p_t, v477, v480, p_n, false);
return v481;
}
function g_standardLibrary(p_t, p_start) {
let v484 = g_standard(p_t, "server", p_start, true);
let v485 = v484;
let v486 = g_standard(p_t, "network", v485, true);
v485 = v486;
let v487 = g_standard(p_t, "sqlite", v485, true);
v485 = v487;
let v488 = g_standard(p_t, "streams", v485, true);
v485 = v488;
let v489 = g_standard(p_t, "json", v485, false);
v485 = v489;
let v490 = g_standard(p_t, "csv", v485, false);
v485 = v490;
let v491 = g_standard(p_t, "http", v485, true);
v485 = v491;
let v492 = g_standard(p_t, "files", v485, true);
v485 = v492;
let v493 = g_standard(p_t, "console", v485, true);
v485 = v493;
let v494 = g_standard(p_t, "lists", v485, false);
v485 = v494;
let v495 = g_standard(p_t, "numbers", v485, false);
v485 = v495;
let v496 = g_standard(p_t, "algorithms", v485, false);
v485 = v496;
let v497 = g_standard(p_t, "structures", v485, false);
v485 = v497;
let v498 = g_standard(p_t, "graphs", v485, false);
v485 = v498;
let v499 = g_standard(p_t, "strings", v485, false);
return v499;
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
let v502 = rt_lookup(p_t, "web");
if (rt_eq(v502, "yes")) {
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
g_builtin(p_t, "hostListen", "Table", "Int:");
g_builtin(p_t, "hostPoll", "Table", "Int:");
g_builtin(p_t, "hostReply", "Str", "Int:Int:Str:Str:");
g_builtin(p_t, "hostStop", "Unit", "");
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
function g_record(p_t) {
let v507 = g_identifier(p_t);
let v508 = v507;
let v509 = rt_eq(v508, "Generic");
if (!v509) {
v509 = rt_eq(v508, "Result"); }
let v510 = v509;
if (!v510) {
v510 = rt_eq(v508, "Ok"); }
let v511 = v510;
if (!v511) {
v511 = rt_eq(v508, "Err"); }
let v512 = v511;
if (!v512) {
let v513 = rt_bytes(v508);
let v514 = (v513>=4n);
if (v514) {
let v515 = rt_cut(v508, 0n, 4n);
v514 = rt_eq(v515, "Res_"); }
v512 = v514; }
let v516 = v512;
if (!v516) {
let v517 = g_floating(v508);
v516 = v517; }
let v518 = v516;
if (!v518) {
v518 = rt_eq(v508, "Float"); }
let v519 = v518;
if (!v519) {
let v520 = g_scalarInt(v508);
v519 = v520; }
let v521 = v519;
if (!v521) {
v521 = rt_eq(v508, "Ints"); }
let v522 = v521;
if (!v522) {
v522 = rt_eq(v508, "List"); }
let v523 = v522;
if (!v523) {
v523 = rt_eq(v508, "Str"); }
let v524 = v523;
if (!v524) {
v524 = rt_eq(v508, "Bool"); }
let v525 = v524;
if (!v525) {
v525 = rt_eq(v508, "Table"); }
let v526 = v525;
if (!v526) {
v526 = rt_eq(v508, "Text"); }
let v527 = v526;
if (!v527) {
v527 = rt_eq(v508, "String"); }
let v528 = v527;
if (!v528) {
v528 = rt_eq(v508, "Unit"); }
if (v528) {
g_error(p_t, "reserved type name");
}
g_requireToken(p_t, "{");
let v530 = "";
let v531 = "";
let v532 = "";
let v533 = "";
let v534 = true;
while (true) {
let v535 = v534;
if (v535) {
let v536 = g_peek(p_t);
v535 = !rt_eq(v536, "}"); }
if (!(v535)) break;
let v538 = g_identifier(p_t);
let v539 = v538;
g_requireToken(p_t, ":");
let v540 = g_kindOf(p_t);
let v541 = v540;
let v542 = g_key("field", v508);
let v543 = g_key(v542, v539);
let v544 = v543;
let v545 = rt_lookup(p_t, v544);
if (!rt_eq(v545, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v544, v541);
let v547 = g_cat(v530, v541, ":");
v530 = v547;
let v548 = rt_concat("m_", v539);
let v549 = g_declaration(p_t, v541, v548);
let v550 = g_cat(v531, v549, "; ");
v531 = v550;
let v551 = g_native(p_t);
if (v551) {
let v553 = rt_concat("m_", v539);
let v554 = g_traceField(v541, v553);
let v555 = rt_concat(v532, v554);
v532 = v555;
}
if (!rt_eq(v533, "")) {
let v557 = rt_concat(v533, ",");
v533 = v557;
}
let v558 = g_cat(v533, "m_", v539);
v533 = v558;
let v559 = g_accept(p_t, ",");
v534 = v559;
}
g_requireToken(p_t, "}");
if (rt_eq(v530, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v508, v508, v530);
let v561 = g_key("struct", v508);
rt_put(p_t, v561, "yes");
let v562 = g_native(p_t);
if (v562) {
let v564 = g_cat("typedef struct { ", v531, "} R_");
let v565 = g_cat(v564, v508, ";");
g_declareType(p_t, v565);
g_tracer(p_t, v508, v532);
}
else {
let v567 = g_cat("function g_", v508, "(");
let v568 = g_cat("){return {", v533, "};}");
let v569 = g_cat(v567, v533, v568);
g_emit(p_t, v569);
}
}
function g_signature(p_t, p_name) {
let v572 = g_key("fn", p_name);
let v573 = rt_lookup(p_t, v572);
if (!rt_eq(v573, "")) {
let v575 = rt_concat("duplicate function ", p_name);
g_error(p_t, v575);
}
g_requireToken(p_t, "(");
let v576 = "";
let v577 = "";
let v578 = 0n;
let v579 = g_accept(p_t, ")");
if ((!v579)) {
let v581 = true;
while (true) {
if (!(v581)) break;
let v583 = g_identifier(p_t);
let v584 = v583;
let v585 = g_key("parameter", p_name);
let v586 = g_key(v585, v584);
let v587 = v586;
let v588 = rt_lookup(p_t, v587);
if (!rt_eq(v588, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v590 = g_kindOf(p_t);
let v591 = v590;
rt_put(p_t, v587, v591);
let v592 = g_key("param", p_name);
let v593 = rt_digits(v578);
let v594 = g_key(v592, v593);
rt_put(p_t, v594, v584);
let v595 = rt_add(v578, 1n);
v578 = v595;
let v596 = g_cat(v576, v591, ":");
v576 = v596;
if (!rt_eq(v577, "")) {
let v598 = rt_concat(v577, ", ");
v577 = v598;
}
let v599 = g_native(p_t);
if (v599) {
let v601 = g_typename(v591);
let v602 = g_cat(v577, v601, " ");
v577 = v602;
}
let v603 = g_cat(v577, "p_", v584);
v577 = v603;
let v604 = g_accept(p_t, ",");
v581 = v604;
}
g_requireToken(p_t, ")");
}
let v605 = "Unit";
let v606 = g_accept(p_t, "->");
if (v606) {
let v608 = g_kindOf(p_t);
v605 = v608;
}
g_registerFn(p_t, p_name, v605, v576);
let v609 = g_key("arity", p_name);
let v610 = rt_digits(v578);
rt_put(p_t, v609, v610);
let v611 = "function";
let v612 = g_native(p_t);
if (v612) {
let v614 = g_typename(v605);
v611 = v614;
if (rt_eq(v577, "")) {
v577 = "void";
}
}
let v616 = g_key("symbol", p_name);
let v617 = rt_lookup(p_t, v616);
let v618 = g_cat(v611, " ", v617);
let v619 = rt_concat(v577, ")");
let v620 = g_cat(v618, "(", v619);
return v620;
}
function g_sibling(p_file, p_name) {
let v623 = rt_bytes(p_file);
let v624 = v623;
while (true) {
let v625 = (v624>0n);
if (v625) {
let v626 = rt_sub(v624, 1n);
let v627 = rt_byteAt(p_file, v626);
v625 = (v627!=47n); }
let v628 = v625;
if (v628) {
let v629 = rt_sub(v624, 1n);
let v630 = rt_byteAt(p_file, v629);
v628 = (v630!=92n); }
if (!(v628)) break;
let v632 = rt_sub(v624, 1n);
v624 = v632;
}
let v633 = rt_cut(p_file, 0n, v624);
let v634 = g_cat(v633, p_name, ".gran");
return v634;
}
function g_interfaceDecl(p_t) {
let v637 = g_identifier(p_t);
let v638 = v637;
let v639 = g_key("interface", v638);
let v640 = v639;
let v641 = rt_lookup(p_t, v640);
if (!rt_eq(v641, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v643 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v644 = g_accept(p_t, "}");
if (!((!v644))) break;
g_requireToken(p_t, "fn");
let v646 = g_identifier(p_t);
let v647 = v646;
let v648 = g_key(v640, v647);
let v649 = v648;
let v650 = g_signature(p_t, v649);
let v651 = g_key("param", v649);
let v652 = g_key(v651, "0");
let v653 = rt_lookup(p_t, v652);
let v654 = !rt_eq(v653, "self");
if (!v654) {
let v655 = g_key("parameter", v649);
let v656 = g_key(v655, "self");
let v657 = rt_lookup(p_t, v656);
v654 = !rt_eq(v657, "Generic"); }
if (v654) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v659 = rt_digits(v643);
let v660 = g_key(v640, v659);
rt_put(p_t, v660, v647);
let v661 = rt_add(v643, 1n);
v643 = v661;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v643==0n)) {
g_error(p_t, "empty interface");
}
let v663 = rt_digits(v643);
rt_put(p_t, v640, v663);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v669 = g_key("param", p_name);
let v670 = rt_digits(p_i);
let v671 = g_key(v669, v670);
let v672 = rt_lookup(p_t, v671);
let v673 = v672;
let v674 = g_key("parameter", p_name);
let v675 = g_key(v674, v673);
let v676 = rt_lookup(p_t, v675);
return v676;
}
function g_implementation(p_t, p_file, p_index) {
let v679 = g_identifier(p_t);
let v680 = v679;
let v681 = g_key("interface", v680);
let v682 = v681;
let v683 = rt_lookup(p_t, v682);
if (rt_eq(v683, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v685 = g_identifier(p_t);
let v686 = v685;
let v687 = g_key("struct", v686);
let v688 = rt_lookup(p_t, v687);
if (rt_eq(v688, "")) {
g_error(p_t, "impl requires a record");
}
let v690 = g_key("impl", v680);
let v691 = g_key(v690, v686);
let v692 = v691;
let v693 = rt_lookup(p_t, v692);
if (!rt_eq(v693, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v695 = rt_concat(v686, "::");
let v696 = v695;
g_requireToken(p_t, "{");
let v697 = g_scan(p_t, p_file, v696, p_index, true);
let v698 = v697;
g_requireToken(p_t, "}");
let v699 = rt_lookup(p_t, v682);
let v700 = rt_number(v699);
let v701 = v700;
let v702 = rt_sub(v698, p_index);
if ((v702!=v701)) {
g_error(p_t, "wrong method count");
}
let v704 = rt_dictionary();
let v705 = v704;
let v706 = p_index;
while (true) {
if (!((v706<v698))) break;
let v708 = rt_digits(v706);
let v709 = g_key("function", v708);
let v710 = rt_lookup(p_t, v709);
let v711 = v710;
rt_put(v705, v711, "yes");
let v712 = rt_add(v706, 1n);
v706 = v712;
}
let v713 = 0n;
while (true) {
if (!((v713<v701))) break;
let v715 = rt_digits(v713);
let v716 = g_key(v682, v715);
let v717 = rt_lookup(p_t, v716);
let v718 = v717;
let v719 = g_key(v682, v718);
let v720 = v719;
let v721 = rt_concat(v696, v718);
let v722 = v721;
let v723 = rt_lookup(v705, v722);
if (rt_eq(v723, "")) {
let v725 = rt_concat("missing interface method ", v722);
g_error(p_t, v725);
}
let v726 = g_key("generic", v722);
let v727 = rt_lookup(p_t, v726);
if (!rt_eq(v727, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v729 = g_key("arity", v720);
let v730 = rt_lookup(p_t, v729);
let v731 = v730;
let v732 = g_key("arity", v722);
let v733 = rt_lookup(p_t, v732);
if (!rt_eq(v733, v731)) {
let v735 = rt_concat("wrong parameter count for ", v722);
g_error(p_t, v735);
}
let v736 = 0n;
while (true) {
let v737 = rt_number(v731);
if (!((v736<v737))) break;
let v739 = g_parameterKind(p_t, v720, v736);
let v740 = g_concreteSelf(v739, v686);
let v741 = g_parameterKind(p_t, v722, v736);
g_same(p_t, v740, v741);
let v742 = rt_add(v736, 1n);
v736 = v742;
}
let v743 = g_key("fn", v720);
let v744 = rt_lookup(p_t, v743);
let v745 = g_concreteSelf(v744, v686);
let v746 = g_key("fn", v722);
let v747 = rt_lookup(p_t, v746);
g_same(p_t, v745, v747);
let v748 = rt_add(v713, 1n);
v713 = v748;
}
rt_put(p_t, v692, "yes");
return v698;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v751 = p_index;
while (true) {
let v752 = g_peek(p_t);
let v753 = !rt_eq(v752, "");
if (v753) {
let v754 = p_inlineBody;
if (v754) {
let v755 = g_peek(p_t);
v754 = rt_eq(v755, "}"); }
v753 = (!v754); }
if (!(v753)) break;
let v757 = rt_eq(p_space, "");
if (v757) {
let v758 = g_accept(p_t, "interface");
v757 = v758; }
if (v757) {
g_interfaceDecl(p_t);
}
else {
let v760 = rt_eq(p_space, "");
if (v760) {
let v761 = g_accept(p_t, "impl");
v760 = v761; }
if (v760) {
let v763 = g_implementation(p_t, p_file, v751);
v751 = v763;
}
else {
let v764 = g_accept(p_t, "mod");
if (v764) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v767 = g_identifier(p_t);
let v768 = v767;
let v769 = g_key("module", v768);
let v770 = rt_lookup(p_t, v769);
if (!rt_eq(v770, "")) {
g_error(p_t, "duplicate module");
}
let v772 = g_key("module", v768);
rt_put(p_t, v772, "yes");
let v773 = rt_concat(v768, "::");
let v774 = v773;
let v775 = g_accept(p_t, ";");
if (v775) {
let v777 = rt_lookup(p_t, "pos");
let v778 = v777;
let v779 = g_sibling(p_file, v768);
let v780 = v779;
if (rt_eq(p_file, v780)) {
g_error(p_t, "cannot import current file");
}
let v782 = rt_readText(v780);
g_lex(p_t, v780, v782);
let v783 = g_scan(p_t, v780, v774, v751, false);
v751 = v783;
rt_put(p_t, "pos", v778);
}
else {
g_requireToken(p_t, "{");
let v785 = g_scan(p_t, p_file, v774, v751, true);
v751 = v785;
g_requireToken(p_t, "}");
}
}
else {
let v786 = g_accept(p_t, "struct");
if (v786) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
g_requireToken(p_t, "fn");
let v790 = g_identifier(p_t);
let v791 = rt_concat(p_space, v790);
let v792 = v791;
let v793 = rt_eq(v792, "print");
if (!v793) {
v793 = rt_eq(v792, "Ok"); }
let v794 = v793;
if (!v794) {
v794 = rt_eq(v792, "Err"); }
if (v794) {
g_error(p_t, "reserved function name");
}
let v796 = rt_digits(v751);
let v797 = rt_concat("module_fn_", v796);
let v798 = v797;
if (rt_eq(p_space, "")) {
let v800 = rt_concat("g_", v792);
v798 = v800;
}
let v801 = g_key("symbol", v792);
rt_put(p_t, v801, v798);
let v802 = g_key("space", v792);
rt_put(p_t, v802, p_space);
let v803 = g_accept(p_t, "<");
let v804 = v803;
if (v804) {
let v806 = g_identifier(p_t);
let v807 = v806;
rt_put(p_t, "typeVar", v807);
rt_put(p_t, "concrete", "Generic");
let v808 = g_key("generic", v792);
rt_put(p_t, v808, v807);
let v809 = g_accept(p_t, ":");
if (v809) {
let v811 = g_identifier(p_t);
let v812 = v811;
let v813 = g_key("interface", v812);
let v814 = rt_lookup(p_t, v813);
if (rt_eq(v814, "")) {
g_error(p_t, "unknown interface bound");
}
let v816 = g_key("constraint", v792);
rt_put(p_t, v816, v812);
}
g_requireToken(p_t, ">");
let v817 = g_key("template", v792);
let v818 = rt_lookup(p_t, "pos");
rt_put(p_t, v817, v818);
}
let v819 = g_signature(p_t, v792);
let v820 = v819;
rt_put(p_t, "typeVar", "");
if (v804) {
let v822 = g_key("param", v792);
let v823 = g_key(v822, "0");
let v824 = rt_lookup(p_t, v823);
let v825 = v824;
let v826 = g_key("parameter", v792);
let v827 = g_key(v826, v825);
let v828 = rt_lookup(p_t, v827);
if (!rt_eq(v828, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v830 = rt_digits(v751);
let v831 = g_key("function", v830);
rt_put(p_t, v831, v792);
let v832 = g_key("header", v792);
rt_put(p_t, v832, v820);
let v833 = g_key("body", v792);
let v834 = rt_lookup(p_t, "pos");
rt_put(p_t, v833, v834);
let v835 = g_native(p_t);
let v836 = v835;
if (v836) {
v836 = (!v804); }
if (v836) {
let v838 = rt_lookup(p_t, "prototypes");
let v839 = g_cat(v838, v820, ";\n");
rt_put(p_t, "prototypes", v839);
}
let v840 = rt_add(v751, 1n);
v751 = v840;
g_requireToken(p_t, "{");
let v841 = 1n;
while (true) {
if (!((v841>0n))) break;
let v843 = g_take(p_t);
let v844 = v843;
if (rt_eq(v844, "{")) {
let v846 = rt_add(v841, 1n);
v841 = v846;
}
if (rt_eq(v844, "}")) {
let v848 = rt_sub(v841, 1n);
v841 = v848;
}
}
}
}
}
}
}
return v751;
}
function g_fresh(p_t) {
let v851 = rt_lookup(p_t, "counter");
let v852 = rt_number(v851);
let v853 = rt_add(v852, 1n);
let v854 = rt_digits(v853);
let v855 = v854;
rt_put(p_t, "counter", v855);
let v856 = rt_concat("v", v855);
return v856;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v859 = rt_lookup(p_t, "scope");
let v860 = g_key(v859, p_name);
let v861 = v860;
let v862 = rt_lookup(p_t, v861);
if (!rt_eq(v862, "")) {
let v864 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v864);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v861, p_code);
let v866 = g_key("kind", p_code);
rt_put(p_t, v866, p_k);
if (p_mutable) {
let v868 = g_key("mut", p_code);
rt_put(p_t, v868, "yes");
}
}
function g_variable(p_t, p_name, p_token) {
let v871 = rt_lookup(p_t, "scope");
let v872 = v871;
while (true) {
if (!(!rt_eq(v872, ""))) break;
let v874 = g_key(v872, p_name);
let v875 = rt_lookup(p_t, v874);
let v876 = v875;
if (!rt_eq(v876, "")) {
let v878 = g_key("kind", v876);
let v879 = rt_lookup(p_t, v878);
let v880 = g_Expr(v879, v876);
return v880;
}
let v881 = g_key("parent", v872);
let v882 = rt_lookup(p_t, v881);
v872 = v882;
}
let v883 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v883);
let v884 = g_Expr("Unit", "");
return v884;
}
function g_storeTemp(p_t, p_k, p_code) {
if (rt_eq(p_k, "Unit")) {
let v888 = rt_concat(p_code, ";");
g_emit(p_t, v888);
let v889 = g_Expr("Unit", "");
return v889;
}
let v890 = g_fresh(p_t);
let v891 = v890;
let v892 = g_declaration(p_t, p_k, v891);
let v893 = rt_concat(p_code, ";");
let v894 = g_cat(v892, " = ", v893);
g_emit(p_t, v894);
g_root(p_t, p_k, v891);
let v895 = g_Expr(p_k, v891);
return v895;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v898 = g_native(p_t);
if (v898) {
let v900 = g_typename(p_k);
let v901 = g_cat("(", v900, "){");
let v902 = v901;
if (p_ok) {
let v904 = rt_concat(v902, ".ok=true,.val=");
let v905 = g_cat(v904, p_value, "}");
return v905;
}
let v906 = rt_concat(v902, ".ok=false,.err=");
let v907 = g_cat(v906, p_value, "}");
return v907;
}
if (p_ok) {
let v909 = g_cat("({ok:true,val:", p_value, "})");
return v909;
}
let v910 = g_cat("({ok:false,err:", p_value, "})");
return v910;
}
function g_specialize(p_t, p_name, p_k) {
let v913 = g_key("generic", p_name);
let v914 = rt_lookup(p_t, v913);
let v915 = v914;
if (rt_eq(v915, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v918 = g_key("constraint", p_name);
let v919 = rt_lookup(p_t, v918);
let v920 = v919;
let v921 = !rt_eq(v920, "");
if (v921) {
let v922 = g_key("impl", v920);
let v923 = g_key(v922, p_k);
let v924 = rt_lookup(p_t, v923);
v921 = rt_eq(v924, ""); }
if (v921) {
let v926 = g_cat(p_k, " does not implement ", v920);
g_error(p_t, v926);
}
let v927 = g_key(p_name, p_k);
let v928 = v927;
let v929 = g_key("fn", v928);
let v930 = rt_lookup(p_t, v929);
if (!rt_eq(v930, "")) {
return v928;
}
let v932 = rt_lookup(p_t, "count");
let v933 = v932;
let v934 = rt_lookup(p_t, "pos");
let v935 = v934;
let v936 = rt_lookup(p_t, "typeVar");
let v937 = v936;
let v938 = rt_lookup(p_t, "concrete");
let v939 = v938;
rt_put(p_t, "typeVar", v915);
rt_put(p_t, "concrete", p_k);
let v940 = g_key("template", p_name);
let v941 = rt_lookup(p_t, v940);
rt_put(p_t, "pos", v941);
let v942 = g_key("symbol", v928);
let v943 = rt_concat("instance_", v933);
rt_put(p_t, v942, v943);
let v944 = g_signature(p_t, v928);
let v945 = v944;
let v946 = g_key("function", v933);
rt_put(p_t, v946, v928);
let v947 = g_key("header", v928);
rt_put(p_t, v947, v945);
let v948 = g_key("body", v928);
let v949 = rt_lookup(p_t, "pos");
rt_put(p_t, v948, v949);
let v950 = g_key("space", v928);
let v951 = g_key("space", p_name);
let v952 = rt_lookup(p_t, v951);
rt_put(p_t, v950, v952);
let v953 = g_key("substitution", v928);
rt_put(p_t, v953, v915);
let v954 = g_key("actual", v928);
rt_put(p_t, v954, p_k);
let v955 = rt_number(v933);
let v956 = rt_add(v955, 1n);
let v957 = rt_digits(v956);
rt_put(p_t, "count", v957);
let v958 = g_native(p_t);
if (v958) {
let v960 = rt_lookup(p_t, "prototypes");
let v961 = g_cat(v960, v945, ";\n");
rt_put(p_t, "prototypes", v961);
}
rt_put(p_t, "typeVar", v937);
rt_put(p_t, "concrete", v939);
rt_put(p_t, "pos", v935);
return v928;
}
function g_showTypes(p_types) {
let v964 = rt_dictionary();
let v965 = v964;
let v966 = 0n;
let v967 = 0n;
while (true) {
let v968 = rt_bytes(p_types);
if (!((v967<v968))) break;
let v970 = rt_byteAt(p_types, v967);
if ((v970==58n)) {
if ((v966!=0n)) {
rt_pushText(v965, ", ");
}
let v973 = rt_cut(p_types, v966, v967);
rt_pushText(v965, v973);
let v974 = rt_add(v967, 1n);
v966 = v974;
}
let v975 = rt_add(v967, 1n);
v967 = v975;
}
let v976 = rt_finish(v965);
let v977 = g_cat("(", v976, ")");
return v977;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v980 = "";
let v981 = "";
let v982 = p_receiver.m_kind;
if (!rt_eq(v982, "")) {
let v984 = rt_concat(v982, ":");
v980 = v984;
v981 = p_receiver.m_code;
}
let v985 = g_accept(p_t, ")");
if ((!v985)) {
let v987 = true;
while (true) {
if (!(v987)) break;
let v989 = g_expression(p_t, 1n);
let v990 = v989;
if (rt_eq(v990.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v982, "")) {
v982 = v990.m_kind;
}
if (!rt_eq(v981, "")) {
let v994 = rt_concat(v981, ", ");
v981 = v994;
}
let v995 = rt_concat(v981, v990.m_code);
v981 = v995;
let v996 = g_cat(v980, v990.m_kind, ":");
v980 = v996;
let v997 = g_accept(p_t, ",");
v987 = v997;
}
g_requireToken(p_t, ")");
}
let v998 = g_parsingTemplate(p_t);
if (v998) {
let v1000 = g_Expr("Generic", "");
return v1000;
}
let v1001 = g_specialize(p_t, p_original, v982);
let v1002 = v1001;
let v1003 = rt_eq(v1002, "Ok");
if (!v1003) {
v1003 = rt_eq(v1002, "Err"); }
if (v1003) {
let v1005 = rt_lookup(p_t, "return");
let v1006 = v1005;
let v1007 = g_key("payload", v1006);
let v1008 = rt_lookup(p_t, v1007);
let v1009 = v1008;
if (rt_eq(v1009, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1002, "Ok")) {
let v1012 = rt_concat(v1009, ":");
g_same(p_t, v1012, v980);
}
else {
g_same(p_t, "Str:", v980);
}
let v1014 = g_variant(p_t, v1006, rt_eq(v1002, "Ok"), v981);
let v1015 = g_storeTemp(p_t, v1006, v1014);
return v1015;
}
if (rt_eq(v1002, "print")) {
let v1017 = !rt_eq(v980, "F32:");
if (v1017) {
v1017 = !rt_eq(v980, "F64:"); }
let v1018 = v1017;
if (v1018) {
v1018 = !rt_eq(v980, "Int:"); }
let v1019 = v1018;
if (v1019) {
v1019 = !rt_eq(v980, "UInt:"); }
let v1020 = v1019;
if (v1020) {
v1020 = !rt_eq(v980, "Byte:"); }
let v1021 = v1020;
if (v1021) {
v1021 = !rt_eq(v980, "Str:"); }
let v1022 = v1021;
if (v1022) {
v1022 = !rt_eq(v980, "Bool:"); }
if (v1022) {
g_error(p_t, "print expects one scalar");
}
let v1024 = "rt_printStr";
if (rt_eq(v980, "Int:")) {
v1024 = "rt_printInt";
}
let v1026 = rt_eq(v980, "UInt:");
if (!v1026) {
v1026 = rt_eq(v980, "Byte:"); }
if (v1026) {
v1024 = "rt_printUInt";
}
if (rt_eq(v980, "Bool:")) {
v1024 = "rt_printBool";
}
if (rt_eq(v980, "F32:")) {
v1024 = "rt_printF32";
}
if (rt_eq(v980, "F64:")) {
v1024 = "rt_printF64";
}
let v1031 = rt_concat(v981, ")");
let v1032 = g_cat(v1024, "(", v1031);
let v1033 = g_storeTemp(p_t, "Unit", v1032);
return v1033;
}
let v1034 = g_key("fn", v1002);
let v1035 = rt_lookup(p_t, v1034);
let v1036 = v1035;
if (rt_eq(v1036, "")) {
let v1038 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1038);
}
let v1039 = g_key("params", v1002);
let v1040 = rt_lookup(p_t, v1039);
let v1041 = v1040;
if (!rt_eq(v1041, v980)) {
let v1043 = g_showTypes(v1041);
let v1044 = rt_concat("expected ", v1043);
let v1045 = g_showTypes(v980);
let v1046 = g_cat(v1044, ", got ", v1045);
g_errorAt(p_t, p_token, v1046);
}
let v1047 = g_key("symbol", v1002);
let v1048 = rt_lookup(p_t, v1047);
let v1049 = v1048;
if (rt_eq(v1049, "")) {
let v1051 = rt_concat("g_", v1002);
v1049 = v1051;
}
let v1052 = g_key("builtin", v1002);
let v1053 = rt_lookup(p_t, v1052);
if (!rt_eq(v1053, "")) {
let v1055 = rt_bytes(v1002);
let v1056 = (v1055>=4n);
if (v1056) {
let v1057 = rt_cut(v1002, 0n, 4n);
v1056 = rt_eq(v1057, "host"); }
if (v1056) {
rt_put(p_t, "io", "yes");
let v1059 = rt_eq(v1002, "hostListen");
if (!v1059) {
v1059 = rt_eq(v1002, "hostPoll"); }
let v1060 = v1059;
if (!v1060) {
v1060 = rt_eq(v1002, "hostReply"); }
let v1061 = v1060;
if (!v1061) {
v1061 = rt_eq(v1002, "hostStop"); }
if (v1061) {
rt_put(p_t, "serverHost", "yes");
}
let v1063 = rt_eq(v1002, "hostLaunch");
if (!v1063) {
v1063 = rt_eq(v1002, "hostJob"); }
let v1064 = v1063;
if (!v1064) {
v1064 = rt_eq(v1002, "hostSleep"); }
if (v1064) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v1002, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1067 = rt_eq(v1002, "hostStream");
if (!v1067) {
v1067 = rt_eq(v1002, "hostChunk"); }
let v1068 = v1067;
if (!v1068) {
v1068 = rt_eq(v1002, "hostSend"); }
if (v1068) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1070 = rt_concat("rt_", v1002);
v1049 = v1070;
let v1071 = rt_bytes(v1002);
let v1072 = (v1071>4n);
if (v1072) {
let v1073 = rt_cut(v1002, 0n, 4n);
v1072 = rt_eq(v1073, "ui::"); }
if (v1072) {
let v1075 = rt_bytes(v1002);
let v1076 = rt_cut(v1002, 4n, v1075);
let v1077 = rt_concat("ui.", v1076);
v1049 = v1077;
}
}
let v1078 = g_native(p_t);
let v1079 = v1078;
if (v1079) {
let v1080 = g_key("struct", v1002);
let v1081 = rt_lookup(p_t, v1080);
v1079 = !rt_eq(v1081, ""); }
if (v1079) {
let v1083 = g_cat("(R_", v1002, "){");
let v1084 = g_cat(v1083, v981, "}");
let v1085 = g_storeTemp(p_t, v1036, v1084);
return v1085;
}
let v1086 = rt_concat(v981, ")");
let v1087 = g_cat(v1049, "(", v1086);
let v1088 = g_storeTemp(p_t, v1036, v1087);
return v1088;
}
function g_listLiteral(p_t) {
let v1091 = "";
let v1092 = 0n;
let v1093 = true;
while (true) {
let v1094 = v1093;
if (v1094) {
let v1095 = g_peek(p_t);
v1094 = !rt_eq(v1095, "]"); }
if (!(v1094)) break;
let v1097 = g_expression(p_t, 1n);
let v1098 = v1097;
g_same(p_t, "Int", v1098.m_kind);
if ((v1092>0n)) {
let v1100 = rt_concat(v1091, ", ");
v1091 = v1100;
}
let v1101 = rt_concat(v1091, v1098.m_code);
v1091 = v1101;
let v1102 = rt_add(v1092, 1n);
v1092 = v1102;
let v1103 = g_accept(p_t, ",");
v1093 = v1103;
}
g_requireToken(p_t, "]");
let v1104 = g_native(p_t);
if ((!v1104)) {
let v1106 = g_cat("[", v1091, "]");
let v1107 = g_storeTemp(p_t, "Ints", v1106);
return v1107;
}
if ((v1092==0n)) {
let v1109 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1109;
}
let v1110 = g_cat("rt_list((Int[]){", v1091, "}, ");
let v1111 = v1110;
let v1112 = rt_digits(v1092);
let v1113 = g_cat(v1111, v1112, ")");
let v1114 = g_storeTemp(p_t, "Ints", v1113);
return v1114;
}
function g_quoteToken(p_t, p_word) {
let v1117 = g_native(p_t);
let v1118 = v1117;
let v1119 = rt_lookup(p_t, "web");
let v1120 = rt_eq(v1119, "yes");
let v1121 = (!v1118);
if (v1121) {
v1121 = (!v1120); }
if (v1121) {
return p_word;
}
let v1123 = rt_dictionary();
let v1124 = v1123;
let v1125 = 0n;
let v1126 = 0n;
while (true) {
let v1127 = rt_bytes(p_word);
if (!((v1126<v1127))) break;
let v1129 = rt_byteAt(p_word, v1126);
let v1130 = v1129;
let v1131 = v1118;
if (v1131) {
v1131 = (v1130==63n); }
let v1132 = v1131;
if (!v1132) {
let v1133 = v1120;
if (v1133) {
v1133 = (v1130==60n); }
v1132 = v1133; }
if (v1132) {
let v1135 = rt_cut(p_word, v1125, v1126);
rt_pushText(v1124, v1135);
if (v1118) {
rt_pushText(v1124, "\\?");
}
else {
rt_pushText(v1124, "\\x3c");
}
let v1138 = rt_add(v1126, 1n);
v1125 = v1138;
}
let v1139 = rt_add(v1126, 1n);
v1126 = v1139;
}
let v1140 = rt_cut(p_word, v1125, v1126);
rt_pushText(v1124, v1140);
let v1141 = rt_finish(v1124);
return v1141;
}
function g_atom(p_t) {
let v1144 = g_accept(p_t, "[");
if (v1144) {
let v1146 = g_listLiteral(p_t);
return v1146;
}
let v1147 = g_accept(p_t, "(");
if (v1147) {
let v1149 = g_expression(p_t, 1n);
let v1150 = v1149;
g_requireToken(p_t, ")");
return v1150;
}
let v1151 = g_accept(p_t, "!");
if (v1151) {
let v1153 = g_expression(p_t, 7n);
let v1154 = v1153;
g_same(p_t, "Bool", v1154.m_kind);
let v1155 = g_cat("(!", v1154.m_code, ")");
let v1156 = g_Expr("Bool", v1155);
return v1156;
}
let v1157 = g_accept(p_t, "-");
if (v1157) {
let v1159 = g_expression(p_t, 7n);
let v1160 = v1159;
let v1161 = g_parsingTemplate(p_t);
let v1162 = v1161;
if (v1162) {
v1162 = rt_eq(v1160.m_kind, "Generic"); }
if (v1162) {
return v1160;
}
let v1164 = g_floating(v1160.m_kind);
if (v1164) {
let v1166 = g_cat("(-", v1160.m_code, ")");
let v1167 = g_Expr(v1160.m_kind, v1166);
return v1167;
}
g_same(p_t, "Int", v1160.m_kind);
let v1168 = g_cat("rt_neg(", v1160.m_code, ")");
let v1169 = g_storeTemp(p_t, "Int", v1168);
return v1169;
}
let v1170 = g_peek(p_t);
let v1171 = v1170;
let v1172 = rt_eq(v1171, "true");
if (!v1172) {
v1172 = rt_eq(v1171, "false"); }
if (v1172) {
let v1174 = g_take(p_t);
let v1175 = g_Expr("Bool", v1174);
return v1175;
}
let v1176 = rt_byteAt(v1171, 0n);
let v1177 = g_digit(v1176);
if (v1177) {
let v1179 = g_take(p_t);
let v1180 = g_key("floatKind", v1171);
let v1181 = rt_lookup(p_t, v1180);
let v1182 = v1181;
if (!rt_eq(v1182, "")) {
let v1184 = g_key("floatValue", v1171);
let v1185 = rt_lookup(p_t, v1184);
let v1186 = v1185;
if (rt_eq(v1182, "F32")) {
let v1188 = g_cat("rt_f32(", v1186, ")");
let v1189 = g_Expr(v1182, v1188);
return v1189;
}
let v1190 = g_Expr(v1182, v1186);
return v1190;
}
let v1191 = "Int";
let v1192 = v1171;
let v1193 = rt_bytes(v1171);
let v1194 = v1193;
let v1195 = rt_sub(v1194, 1n);
let v1196 = rt_byteAt(v1171, v1195);
if ((v1196==117n)) {
v1191 = "UInt";
let v1198 = rt_sub(v1194, 1n);
let v1199 = rt_cut(v1171, 0n, v1198);
v1192 = v1199;
}
else {
let v1200 = rt_sub(v1194, 2n);
let v1201 = rt_byteAt(v1171, v1200);
if ((v1201==117n)) {
v1191 = "Byte";
let v1203 = rt_sub(v1194, 2n);
let v1204 = rt_cut(v1171, 0n, v1203);
v1192 = v1204;
}
}
let v1205 = g_native(p_t);
if ((!v1205)) {
let v1207 = rt_concat(v1192, "n");
let v1208 = g_Expr(v1191, v1207);
return v1208;
}
if (rt_eq(v1191, "Int")) {
let v1210 = g_cat("INT64_C(", v1192, ")");
let v1211 = g_Expr(v1191, v1210);
return v1211;
}
let v1212 = g_cat("UINT64_C(", v1192, ")");
let v1213 = g_Expr(v1191, v1212);
return v1213;
}
let v1214 = rt_byteAt(v1171, 0n);
if ((v1214==34n)) {
let v1216 = g_take(p_t);
let v1217 = g_quoteToken(p_t, v1216);
let v1218 = g_Expr("Str", v1217);
return v1218;
}
let v1219 = rt_lookup(p_t, "pos");
let v1220 = v1219;
let v1221 = g_identifier(p_t);
let v1222 = v1221;
let v1223 = g_accept(p_t, "::");
if (v1223) {
let v1225 = g_identifier(p_t);
let v1226 = g_cat(v1222, "::", v1225);
v1222 = v1226;
}
let v1227 = g_accept(p_t, "(");
if (v1227) {
let v1229 = rt_lookup(p_t, "currentSpace");
let v1230 = rt_concat(v1229, v1222);
let v1231 = v1230;
let v1232 = g_key("fn", v1231);
let v1233 = rt_lookup(p_t, v1232);
if (!rt_eq(v1233, "")) {
v1222 = v1231;
}
let v1235 = g_Expr("", "");
let v1236 = g_call(p_t, v1222, v1235, v1220);
return v1236;
}
let v1237 = g_variable(p_t, v1222, v1220);
return v1237;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1242 = rt_eq(p_op, "==");
if (!v1242) {
v1242 = rt_eq(p_op, "!="); }
if (v1242) {
return 3n;
}
let v1244 = rt_eq(p_op, "<");
if (!v1244) {
v1244 = rt_eq(p_op, ">"); }
let v1245 = v1244;
if (!v1245) {
v1245 = rt_eq(p_op, "<="); }
let v1246 = v1245;
if (!v1246) {
v1246 = rt_eq(p_op, ">="); }
if (v1246) {
return 4n;
}
let v1248 = rt_eq(p_op, "+");
if (!v1248) {
v1248 = rt_eq(p_op, "-"); }
if (v1248) {
return 5n;
}
let v1250 = rt_eq(p_op, "*");
if (!v1250) {
v1250 = rt_eq(p_op, "/"); }
let v1251 = v1250;
if (!v1251) {
v1251 = rt_eq(p_op, "%"); }
if (v1251) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1255 = g_parsingTemplate(p_t);
let v1256 = v1255;
if (v1256) {
let v1257 = rt_eq(p_a.m_kind, "Generic");
if (!v1257) {
v1257 = rt_eq(p_b.m_kind, "Generic"); }
v1256 = v1257; }
if (v1256) {
let v1259 = g_Expr("Generic", "");
return v1259;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1260 = g_floating(p_a.m_kind);
if (v1260) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1263 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1264 = g_cat("(", v1263, ")");
let v1265 = v1264;
let v1266 = g_precedence(p_op);
if ((v1266<=4n)) {
let v1268 = g_Expr("Bool", v1265);
return v1268;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1270 = g_cat("rt_f32(", v1265, ")");
v1265 = v1270;
}
let v1271 = g_storeTemp(p_t, p_a.m_kind, v1265);
return v1271;
}
let v1272 = rt_eq(p_op, "==");
if (!v1272) {
v1272 = rt_eq(p_op, "!="); }
if (v1272) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1275 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1275 = "!rt_eq(";
}
let v1277 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1278 = g_cat(v1275, v1277, ")");
let v1279 = g_Expr("Bool", v1278);
return v1279;
}
let v1280 = g_scalarInt(p_a.m_kind);
let v1281 = (!v1280);
if (v1281) {
v1281 = !rt_eq(p_a.m_kind, "Bool"); }
if (v1281) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1284 = g_scalarInt(p_a.m_kind);
if ((!v1284)) {
g_error(p_t, "expected integer operands");
}
}
let v1286 = g_precedence(p_op);
if ((v1286<=4n)) {
let v1288 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1289 = g_cat("(", v1288, ")");
let v1290 = g_Expr("Bool", v1289);
return v1290;
}
let v1291 = "add";
if (rt_eq(p_op, "-")) {
v1291 = "sub";
}
if (rt_eq(p_op, "*")) {
v1291 = "mul";
}
if (rt_eq(p_op, "/")) {
v1291 = "div";
}
if (rt_eq(p_op, "%")) {
v1291 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1297 = g_cat(p_a.m_kind, "_", v1291);
v1291 = v1297;
}
let v1298 = g_cat("rt_", v1291, "(");
let v1299 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1300 = g_cat(v1298, v1299, ")");
let v1301 = g_storeTemp(p_t, p_a.m_kind, v1300);
return v1301;
}
function g_expression(p_t, p_minRank) {
let v1304 = g_atom(p_t);
let v1305 = v1304;
while (true) {
let v1306 = g_peek(p_t);
let v1307 = rt_eq(v1306, ".");
if (!v1307) {
let v1308 = g_peek(p_t);
v1307 = rt_eq(v1308, "["); }
if (!(v1307)) break;
let v1310 = g_accept(p_t, "[");
if (v1310) {
g_same(p_t, "Ints", v1305.m_kind);
let v1312 = g_expression(p_t, 1n);
let v1313 = v1312;
g_same(p_t, "Int", v1313.m_kind);
g_requireToken(p_t, "]");
let v1314 = g_cat(v1305.m_code, ", ", v1313.m_code);
let v1315 = g_cat("rt_index(", v1314, ")");
let v1316 = g_storeTemp(p_t, "Int", v1315);
v1305 = v1316;
}
else {
g_requireToken(p_t, ".");
let v1318 = rt_lookup(p_t, "pos");
let v1319 = v1318;
let v1320 = g_identifier(p_t);
let v1321 = v1320;
let v1322 = g_accept(p_t, "(");
if (v1322) {
let v1324 = g_cat(v1305.m_kind, "::", v1321);
let v1325 = g_call(p_t, v1324, v1305, v1319);
v1305 = v1325;
}
else {
let v1326 = g_parsingTemplate(p_t);
if (v1326) {
let v1328 = g_Expr("Generic", "");
v1305 = v1328;
}
else {
let v1330 = g_key("field", v1305.m_kind);
let v1331 = g_key(v1330, v1321);
let v1332 = rt_lookup(p_t, v1331);
let v1333 = v1332;
if (rt_eq(v1333, "")) {
let v1335 = rt_concat("unknown field ", v1321);
g_errorAt(p_t, v1319, v1335);
}
let v1336 = g_cat(v1305.m_code, ".m_", v1321);
let v1337 = g_Expr(v1333, v1336);
v1305 = v1337;
}
}
}
}
while (true) {
let v1338 = g_peek(p_t);
let v1339 = g_precedence(v1338);
if (!((v1339>=p_minRank))) break;
let v1341 = g_take(p_t);
let v1342 = v1341;
let v1343 = g_precedence(v1342);
let v1344 = v1343;
if ((v1344<=2n)) {
g_same(p_t, "Bool", v1305.m_kind);
let v1346 = g_storeTemp(p_t, "Bool", v1305.m_code);
let v1347 = v1346;
let v1348 = v1347.m_code;
if (rt_eq(v1342, "||")) {
let v1350 = rt_concat("!", v1348);
v1348 = v1350;
}
let v1351 = g_cat("if (", v1348, ") {");
g_emit(p_t, v1351);
let v1352 = g_saveRoots(p_t);
let v1353 = v1352;
let v1354 = rt_add(v1344, 1n);
let v1355 = g_expression(p_t, v1354);
let v1356 = v1355;
g_same(p_t, "Bool", v1356.m_kind);
let v1357 = g_native(p_t);
if (v1357) {
let v1359 = rt_concat(v1356.m_code, ";");
let v1360 = g_cat(v1347.m_code, " = ", v1359);
g_emit(p_t, v1360);
g_restoreRoots(p_t, v1353);
g_emit(p_t, "}");
}
else {
let v1362 = rt_concat(v1356.m_code, "; }");
let v1363 = g_cat(v1347.m_code, " = ", v1362);
g_emit(p_t, v1363);
}
v1305 = v1347;
}
else {
let v1365 = rt_add(v1344, 1n);
let v1366 = g_expression(p_t, v1365);
let v1367 = v1366;
let v1368 = g_combine(p_t, v1342, v1305, v1367);
v1305 = v1368;
}
}
return v1305;
}
function g_conditional(p_t) {
let v1371 = g_expression(p_t, 1n);
let v1372 = v1371;
g_same(p_t, "Bool", v1372.m_kind);
let v1373 = g_cat("if (", v1372.m_code, ") {");
g_emit(p_t, v1373);
let v1374 = g_block(p_t);
let v1375 = v1374;
g_emit(p_t, "}");
let v1376 = g_accept(p_t, "else");
if ((!v1376)) {
return false;
}
g_emit(p_t, "else {");
let v1378 = false;
let v1379 = g_accept(p_t, "if");
if (v1379) {
let v1381 = g_conditional(p_t);
v1378 = v1381;
}
else {
let v1383 = g_block(p_t);
v1378 = v1383;
}
g_emit(p_t, "}");
let v1384 = v1375;
if (v1384) {
v1384 = v1378; }
return v1384;
}
function g_matchArms(p_t) {
let v1387 = g_expression(p_t, 1n);
let v1388 = v1387;
let v1389 = g_storeTemp(p_t, v1388.m_kind, v1388.m_code);
let v1390 = v1389;
g_requireToken(p_t, "{");
let v1391 = rt_dictionary();
let v1392 = v1391;
let v1393 = true;
let v1394 = false;
let v1395 = true;
while (true) {
let v1396 = g_peek(p_t);
if (!(!rt_eq(v1396, "}"))) break;
if (v1394) {
g_error(p_t, "unreachable match arm");
}
let v1399 = "";
if ((!v1393)) {
v1399 = "else ";
}
let v1401 = rt_lookup(p_t, "scope");
let v1402 = v1401;
let v1403 = g_key("payload", v1390.m_kind);
let v1404 = rt_lookup(p_t, v1403);
let v1405 = v1404;
let v1406 = g_accept(p_t, "_");
if (v1406) {
v1394 = true;
let v1408 = rt_concat(v1399, "{");
g_emit(p_t, v1408);
}
else {
let v1409 = !rt_eq(v1405, "");
if (!v1409) {
let v1410 = g_parsingTemplate(p_t);
let v1411 = v1410;
if (v1411) {
let v1412 = g_peek(p_t);
let v1413 = rt_eq(v1412, "Ok");
if (!v1413) {
let v1414 = g_peek(p_t);
v1413 = rt_eq(v1414, "Err"); }
v1411 = v1413; }
v1409 = v1411; }
if (v1409) {
let v1416 = g_take(p_t);
let v1417 = v1416;
let v1418 = !rt_eq(v1417, "Ok");
if (v1418) {
v1418 = !rt_eq(v1417, "Err"); }
if (v1418) {
g_error(p_t, "expected Ok or Err");
}
let v1420 = rt_lookup(v1392, v1417);
if (!rt_eq(v1420, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1392, v1417, "yes");
g_requireToken(p_t, "(");
let v1422 = g_identifier(p_t);
let v1423 = v1422;
g_requireToken(p_t, ")");
let v1424 = g_fresh(p_t);
let v1425 = v1424;
let v1426 = g_key("parent", v1425);
rt_put(p_t, v1426, v1402);
rt_put(p_t, "scope", v1425);
let v1427 = rt_concat(v1390.m_code, ".ok");
let v1428 = v1427;
if (rt_eq(v1417, "Err")) {
let v1430 = rt_concat("!", v1428);
v1428 = v1430;
}
if (v1393) {
let v1432 = g_cat("if (", v1428, ") {");
g_emit(p_t, v1432);
}
else {
g_emit(p_t, "else {");
v1394 = true;
}
let v1434 = g_parsingTemplate(p_t);
if (v1434) {
let v1436 = g_fresh(p_t);
g_bind(p_t, v1423, "Generic", v1436, false);
}
else {
if (rt_eq(v1417, "Ok")) {
let v1438 = rt_concat(v1390.m_code, ".val");
g_bind(p_t, v1423, v1405, v1438, false);
}
else {
let v1440 = rt_concat(v1390.m_code, ".err");
g_bind(p_t, v1423, "Str", v1440, false);
}
}
}
else {
let v1442 = g_accept(p_t, "-");
let v1443 = v1442;
let v1444 = g_peek(p_t);
let v1445 = v1444;
let v1446 = rt_byteAt(v1445, 0n);
let v1447 = g_digit(v1446);
let v1448 = (!v1447);
if (v1448) {
let v1449 = rt_byteAt(v1445, 0n);
v1448 = (v1449!=34n); }
let v1450 = v1448;
if (v1450) {
v1450 = !rt_eq(v1445, "true"); }
let v1451 = v1450;
if (v1451) {
v1451 = !rt_eq(v1445, "false"); }
if (v1451) {
g_error(p_t, "expected literal or _");
}
let v1453 = g_key("floatKind", v1445);
let v1454 = rt_lookup(p_t, v1453);
if (!rt_eq(v1454, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v1456 = g_atom(p_t);
let v1457 = v1456;
let v1458 = v1445;
if (v1443) {
g_same(p_t, "Int", v1457.m_kind);
let v1460 = rt_concat("-", v1457.m_code);
let v1461 = g_Expr("Int", v1460);
v1457 = v1461;
if (!rt_eq(v1445, "0")) {
let v1463 = rt_concat("-", v1445);
v1458 = v1463;
}
}
let v1464 = rt_lookup(v1392, v1458);
if (!rt_eq(v1464, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1392, v1458, "yes");
let v1466 = g_combine(p_t, "==", v1390, v1457);
let v1467 = v1466;
let v1468 = rt_lookup(v1392, "true");
let v1469 = !rt_eq(v1468, "");
if (v1469) {
let v1470 = rt_lookup(v1392, "false");
v1469 = !rt_eq(v1470, ""); }
if (v1469) {
v1394 = true;
g_emit(p_t, "else {");
}
else {
let v1473 = rt_concat(v1399, "if (");
let v1474 = g_cat(v1473, v1467.m_code, ") {");
g_emit(p_t, v1474);
}
}
}
g_requireToken(p_t, "=>");
let v1475 = g_block(p_t);
if ((!v1475)) {
v1395 = false;
}
rt_put(p_t, "scope", v1402);
g_emit(p_t, "}");
v1393 = false;
let v1477 = g_peek(p_t);
if (!rt_eq(v1477, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1394)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v1480 = g_take(p_t);
return v1395;
}
function g_statement(p_t) {
let v1483 = "";
let v1484 = g_peek(p_t);
if (!rt_eq(v1484, "return")) {
let v1486 = g_saveRoots(p_t);
v1483 = v1486;
}
let v1487 = g_accept(p_t, "match");
if (v1487) {
let v1489 = g_matchArms(p_t);
let v1490 = v1489;
g_restoreRoots(p_t, v1483);
return v1490;
}
let v1491 = g_accept(p_t, "if");
if (v1491) {
let v1493 = g_conditional(p_t);
let v1494 = v1493;
g_restoreRoots(p_t, v1483);
return v1494;
}
let v1495 = g_accept(p_t, "while");
if (v1495) {
g_emit(p_t, "while (true) {");
let v1497 = g_native(p_t);
if (v1497) {
g_emit(p_t, "rt_collect();");
}
let v1499 = g_expression(p_t, 1n);
let v1500 = v1499;
g_same(p_t, "Bool", v1500.m_kind);
g_restoreRoots(p_t, v1483);
let v1501 = g_cat("if (!(", v1500.m_code, ")) break;");
g_emit(p_t, v1501);
let v1502 = g_block(p_t);
g_restoreRoots(p_t, v1483);
g_emit(p_t, "}");
return false;
}
let v1503 = g_accept(p_t, "return");
if (v1503) {
let v1505 = rt_lookup(p_t, "return");
let v1506 = v1505;
let v1507 = g_peek(p_t);
if (rt_eq(v1507, ";")) {
g_same(p_t, v1506, "Unit");
g_restoreRoots(p_t, "frame");
g_emit(p_t, "return;");
}
else {
let v1510 = g_expression(p_t, 1n);
let v1511 = v1510;
if (rt_eq(v1511.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v1506, v1511.m_kind);
g_restoreRoots(p_t, "frame");
let v1513 = g_cat("return ", v1511.m_code, ";");
g_emit(p_t, v1513);
}
g_requireToken(p_t, ";");
return true;
}
let v1514 = g_peek(p_t);
let v1515 = rt_eq(v1514, "var");
if (!v1515) {
let v1516 = g_peek(p_t);
v1515 = rt_eq(v1516, "let"); }
if (v1515) {
let v1518 = g_take(p_t);
let v1519 = rt_eq(v1518, "var");
let v1520 = g_identifier(p_t);
let v1521 = v1520;
let v1522 = "";
let v1523 = g_accept(p_t, ":");
if (v1523) {
let v1525 = g_kindOf(p_t);
v1522 = v1525;
}
g_requireToken(p_t, "=");
let v1526 = g_expression(p_t, 1n);
let v1527 = v1526;
let v1528 = g_accept(p_t, "?");
if (v1528) {
let v1530 = rt_lookup(p_t, "return");
let v1531 = v1530;
let v1532 = g_key("payload", v1527.m_kind);
let v1533 = rt_lookup(p_t, v1532);
let v1534 = v1533;
let v1535 = g_parsingTemplate(p_t);
if (v1535) {
let v1537 = g_Expr("Generic", "");
v1527 = v1537;
}
else {
let v1539 = rt_eq(v1534, "");
if (!v1539) {
let v1540 = g_key("payload", v1531);
let v1541 = rt_lookup(p_t, v1540);
v1539 = rt_eq(v1541, ""); }
if (v1539) {
g_error(p_t, "? needs a Result value and return type");
}
let v1543 = rt_concat(v1527.m_code, ".err");
let v1544 = g_variant(p_t, v1531, false, v1543);
let v1545 = v1544;
let v1546 = g_native(p_t);
if (v1546) {
let v1548 = g_cat("if (!", v1527.m_code, ".ok) {");
g_emit(p_t, v1548);
g_restoreRoots(p_t, "frame");
let v1549 = g_cat("return ", v1545, "; }");
g_emit(p_t, v1549);
}
else {
let v1551 = g_cat("if (!", v1527.m_code, ".ok) return ");
let v1552 = g_cat(v1551, v1545, ";");
g_emit(p_t, v1552);
}
let v1553 = rt_concat(v1527.m_code, ".val");
let v1554 = g_Expr(v1534, v1553);
v1527 = v1554;
}
}
if (!rt_eq(v1522, "")) {
g_same(p_t, v1522, v1527.m_kind);
}
let v1556 = g_fresh(p_t);
let v1557 = v1556;
g_bind(p_t, v1521, v1527.m_kind, v1557, v1519);
let v1558 = g_declaration(p_t, v1527.m_kind, v1557);
let v1559 = rt_concat(v1527.m_code, ";");
let v1560 = g_cat(v1558, " = ", v1559);
g_emit(p_t, v1560);
g_restoreRoots(p_t, v1483);
g_root(p_t, v1527.m_kind, v1557);
}
else {
let v1562 = rt_lookup(p_t, "pos");
let v1563 = rt_number(v1562);
let v1564 = rt_add(v1563, 1n);
let v1565 = rt_digits(v1564);
let v1566 = rt_lookup(p_t, v1565);
let v1567 = v1566;
let v1568 = rt_eq(v1567, "=");
if (!v1568) {
v1568 = rt_eq(v1567, "+="); }
let v1569 = v1568;
if (!v1569) {
v1569 = rt_eq(v1567, "-="); }
let v1570 = v1569;
if (!v1570) {
v1570 = rt_eq(v1567, "*="); }
if (v1570) {
let v1572 = rt_lookup(p_t, "pos");
let v1573 = v1572;
let v1574 = g_identifier(p_t);
let v1575 = g_variable(p_t, v1574, v1573);
let v1576 = v1575;
let v1577 = g_key("mut", v1576.m_code);
let v1578 = rt_lookup(p_t, v1577);
if (rt_eq(v1578, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v1580 = g_take(p_t);
let v1581 = v1580;
let v1582 = g_expression(p_t, 1n);
let v1583 = v1582;
g_same(p_t, v1576.m_kind, v1583.m_kind);
if (!rt_eq(v1581, "=")) {
let v1585 = rt_cut(v1581, 0n, 1n);
let v1586 = g_combine(p_t, v1585, v1576, v1583);
v1583 = v1586;
}
let v1587 = rt_concat(v1583.m_code, ";");
let v1588 = g_cat(v1576.m_code, " = ", v1587);
g_emit(p_t, v1588);
}
else {
let v1590 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v1483);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v1593 = rt_lookup(p_t, "scope");
let v1594 = v1593;
let v1595 = g_fresh(p_t);
let v1596 = v1595;
let v1597 = g_key("parent", v1596);
rt_put(p_t, v1597, v1594);
rt_put(p_t, "scope", v1596);
let v1598 = false;
while (true) {
let v1599 = g_peek(p_t);
if (!(!rt_eq(v1599, "}"))) break;
if (v1598) {
g_error(p_t, "unreachable statement");
}
let v1602 = g_statement(p_t);
v1598 = v1602;
}
let v1603 = g_take(p_t);
rt_put(p_t, "scope", v1594);
return v1598;
}
function g_body(p_t, p_name) {
let v1606 = g_key("body", p_name);
let v1607 = rt_lookup(p_t, v1606);
rt_put(p_t, "pos", v1607);
let v1608 = g_key("space", p_name);
let v1609 = rt_lookup(p_t, v1608);
rt_put(p_t, "currentSpace", v1609);
let v1610 = g_key("generic", p_name);
let v1611 = rt_lookup(p_t, v1610);
let v1612 = v1611;
if (!rt_eq(v1612, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v1612);
rt_put(p_t, "concrete", "Generic");
}
else {
let v1615 = g_key("substitution", p_name);
let v1616 = rt_lookup(p_t, v1615);
rt_put(p_t, "typeVar", v1616);
let v1617 = g_key("actual", p_name);
let v1618 = rt_lookup(p_t, v1617);
rt_put(p_t, "concrete", v1618);
}
let v1619 = g_key("fn", p_name);
let v1620 = rt_lookup(p_t, v1619);
let v1621 = v1620;
rt_put(p_t, "return", v1621);
let v1622 = g_fresh(p_t);
rt_put(p_t, "scope", v1622);
let v1623 = 0n;
let v1624 = g_key("param", p_name);
let v1625 = v1624;
let v1626 = g_key("header", p_name);
let v1627 = rt_lookup(p_t, v1626);
let v1628 = rt_concat(v1627, " {");
g_emit(p_t, v1628);
let v1629 = g_native(p_t);
if (v1629) {
g_emit(p_t, "size_t frame = rt_depth;");
}
while (true) {
let v1631 = rt_digits(v1623);
let v1632 = g_key(v1625, v1631);
let v1633 = rt_lookup(p_t, v1632);
if (!(!rt_eq(v1633, ""))) break;
let v1635 = rt_digits(v1623);
let v1636 = g_key(v1625, v1635);
let v1637 = rt_lookup(p_t, v1636);
let v1638 = v1637;
let v1639 = g_parameterKind(p_t, p_name, v1623);
let v1640 = v1639;
let v1641 = rt_concat("p_", v1638);
g_bind(p_t, v1638, v1640, v1641, false);
let v1642 = rt_concat("p_", v1638);
g_root(p_t, v1640, v1642);
let v1643 = rt_add(v1623, 1n);
v1623 = v1643;
}
let v1644 = g_native(p_t);
if (v1644) {
g_emit(p_t, "rt_collect();");
}
let v1646 = g_block(p_t);
let v1647 = v1646;
let v1648 = !rt_eq(v1621, "Unit");
if (v1648) {
v1648 = (!v1647); }
if (v1648) {
let v1650 = rt_concat("missing return in ", p_name);
g_error(p_t, v1650);
}
if ((!v1647)) {
g_restoreRoots(p_t, "frame");
}
g_emit(p_t, "}");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v1654 = rt_concat(p_name, "Host");
let v1655 = rt_lookup(p_t, v1654);
if (rt_eq(v1655, "")) {
return "";
}
let v1657 = g_cat("selfhost/", p_name, p_suffix);
let v1658 = rt_resource(v1657);
let v1659 = rt_concat("\n", v1658);
return v1659;
}
function g_extensions(p_t, p_suffix) {
let v1662 = g_extension(p_t, "streams", p_suffix);
let v1663 = g_extension(p_t, "sqlite", p_suffix);
let v1664 = g_extension(p_t, "network", p_suffix);
let v1665 = g_cat(v1662, v1663, v1664);
let v1666 = g_extension(p_t, "server", p_suffix);
let v1667 = rt_concat(v1665, v1666);
return v1667;
}
function g_compile(p_file, p_mode, p_css) {
let v1670 = rt_dictionary();
let v1671 = v1670;
rt_put(v1671, "counter", "0");
let v1672 = rt_eq(p_mode, "--web");
let v1673 = rt_eq(p_mode, "--c");
if (!v1673) {
v1673 = rt_eq(p_mode, "--native"); }
let v1674 = v1673;
if (v1674) {
rt_put(v1671, "native", "yes");
}
if (v1672) {
rt_put(v1671, "web", "yes");
}
rt_put(v1671, "nextToken", "5");
let v1677 = rt_readText(p_file);
g_lex(v1671, p_file, v1677);
let v1678 = g_peek(v1671);
let v1679 = v1678;
let v1680 = !rt_eq(v1679, "");
if (v1680) {
v1680 = !rt_eq(v1679, "fn"); }
let v1681 = v1680;
if (v1681) {
v1681 = !rt_eq(v1679, "mod"); }
let v1682 = v1681;
if (v1682) {
v1682 = !rt_eq(v1679, "struct"); }
let v1683 = v1682;
if (v1683) {
v1683 = !rt_eq(v1679, "interface"); }
let v1684 = v1683;
if (v1684) {
v1684 = !rt_eq(v1679, "impl"); }
if (v1684) {
rt_put(v1671, "0", "fn");
rt_put(v1671, "1", "main");
rt_put(v1671, "2", "(");
rt_put(v1671, "3", ")");
rt_put(v1671, "4", "{");
let v1686 = rt_lookup(v1671, "nextToken");
let v1687 = v1686;
let v1688 = rt_number(v1687);
let v1689 = rt_sub(v1688, 1n);
let v1690 = rt_digits(v1689);
let v1691 = v1690;
rt_put(v1671, v1691, "}");
let v1692 = rt_concat("@", v1687);
let v1693 = rt_concat("@", v1691);
let v1694 = rt_lookup(v1671, v1693);
rt_put(v1671, v1692, v1694);
let v1695 = rt_number(v1687);
let v1696 = rt_add(v1695, 1n);
let v1697 = rt_digits(v1696);
rt_put(v1671, "nextToken", v1697);
rt_put(v1671, "pos", "0");
}
g_library(v1671);
let v1698 = g_scan(v1671, p_file, "", 0n, false);
let v1699 = v1698;
let v1700 = g_standardLibrary(v1671, v1699);
let v1701 = v1700;
let v1702 = rt_lookup(v1671, "fn:main");
let v1703 = !rt_eq(v1702, "Unit");
if (!v1703) {
let v1704 = rt_lookup(v1671, "params:main");
v1703 = !rt_eq(v1704, ""); }
if (v1703) {
g_error(v1671, "expected fn main()");
}
let v1706 = 0n;
let v1707 = rt_digits(v1701);
rt_put(v1671, "count", v1707);
while (true) {
let v1708 = rt_lookup(v1671, "count");
let v1709 = rt_number(v1708);
if (!((v1706<v1709))) break;
let v1711 = rt_digits(v1706);
let v1712 = g_key("function", v1711);
let v1713 = rt_lookup(v1671, v1712);
let v1714 = v1713;
g_body(v1671, v1714);
let v1715 = rt_add(v1706, 1n);
v1706 = v1715;
}
if (v1674) {
g_emit(v1671, "int main(int argc, char **argv) { rt_init(argc, argv); g_main(); return 0; }");
let v1717 = rt_lookup(v1671, "types");
let v1718 = rt_lookup(v1671, "prototypes");
let v1719 = rt_concat(v1717, v1718);
let v1720 = v1719;
let v1721 = rt_resource("selfhost/runtime.c");
let v1722 = v1721;
let v1723 = rt_lookup(v1671, "io");
if (rt_eq(v1723, "yes")) {
let v1725 = rt_resource("selfhost/io.c");
let v1726 = g_cat(v1722, "\n", v1725);
v1722 = v1726;
}
let v1727 = rt_lookup(v1671, "serverHost");
if (!rt_eq(v1727, "")) {
let v1729 = rt_concat("#define GRAN_SERVER 1\n", v1722);
v1722 = v1729;
}
let v1730 = g_extensions(v1671, ".c");
let v1731 = rt_concat(v1722, v1730);
let v1732 = rt_finish(v1671);
let v1733 = rt_concat(v1720, v1732);
let v1734 = g_cat(v1731, "\n", v1733);
return v1734;
}
let v1735 = rt_resource("granlang/core.js");
let v1736 = rt_resource("selfhost/values.js");
let v1737 = g_cat(v1735, "\n", v1736);
let v1738 = v1737;
if (v1672) {
let v1740 = "";
if (!rt_eq(p_css, "")) {
let v1742 = rt_readText(p_css);
v1740 = v1742;
}
let v1743 = rt_lookup(v1671, "fn:update");
let v1744 = !rt_eq(v1743, "Unit");
if (!v1744) {
let v1745 = rt_lookup(v1671, "params:update");
v1744 = !rt_eq(v1745, "Str:Str:"); }
if (v1744) {
g_error(v1671, "web target requires fn update(action: String, value: String)");
}
let v1747 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v1748 = g_cat(v1747, v1740, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v1749 = v1748;
let v1750 = rt_resource("granlang/browser.js");
let v1751 = g_cat(v1738, "\n", v1750);
let v1752 = v1751;
let v1753 = g_cat(v1749, v1752, "\n");
let v1754 = rt_finish(v1671);
let v1755 = g_cat(v1753, v1754, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v1755;
}
g_emit(v1671, "reset(); g_main();");
let v1756 = rt_resource("selfhost/node.js");
let v1757 = v1756;
let v1758 = rt_lookup(v1671, "io");
if (rt_eq(v1758, "yes")) {
let v1760 = rt_resource("selfhost/io.js");
let v1761 = g_cat(v1757, "\n", v1760);
v1757 = v1761;
}
let v1762 = g_cat("\"use strict\";\n", v1738, "\n");
let v1763 = g_extensions(v1671, ".js");
let v1764 = rt_concat(v1757, v1763);
let v1765 = rt_finish(v1671);
let v1766 = rt_concat("\n", v1765);
let v1767 = g_cat(v1762, v1764, v1766);
return v1767;
}
function g_main() {
let v1770 = rt_argument(1n);
let v1771 = v1770;
if (rt_eq(v1771, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v1773 = rt_eq(v1771, "--help");
if (!v1773) {
v1773 = rt_eq(v1771, ""); }
if (v1773) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v1775 = !rt_eq(v1771, "build");
if (v1775) {
v1775 = !rt_eq(v1771, "check"); }
let v1776 = v1775;
if (v1776) {
v1776 = !rt_eq(v1771, "run"); }
if (v1776) {
rt_fail("expected build, check or run (use --help)");
}
let v1778 = "--js";
let v1779 = "";
let v1780 = "";
let v1781 = "";
let v1782 = 2n;
while (true) {
let v1783 = rt_argument(v1782);
if (!(!rt_eq(v1783, ""))) break;
let v1785 = rt_argument(v1782);
let v1786 = v1785;
let v1787 = rt_eq(v1786, "--web");
if (!v1787) {
v1787 = rt_eq(v1786, "--js"); }
let v1788 = v1787;
if (!v1788) {
v1788 = rt_eq(v1786, "--native"); }
let v1789 = v1788;
if (!v1789) {
v1789 = rt_eq(v1786, "--c"); }
if (v1789) {
v1778 = v1786;
}
else {
if (rt_eq(v1786, "-o")) {
let v1792 = rt_add(v1782, 1n);
v1782 = v1792;
let v1793 = rt_argument(v1782);
v1780 = v1793;
if (rt_eq(v1780, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v1786, "--css")) {
let v1796 = rt_add(v1782, 1n);
v1782 = v1796;
let v1797 = rt_argument(v1782);
v1781 = v1797;
if (rt_eq(v1781, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v1799 = rt_eq(v1779, "");
if (v1799) {
let v1800 = rt_byteAt(v1786, 0n);
v1799 = (v1800!=45n); }
if (v1799) {
v1779 = v1786;
}
else {
let v1803 = rt_concat("unexpected argument ", v1786);
rt_fail(v1803);
}
}
}
}
let v1804 = rt_add(v1782, 1n);
v1782 = v1804;
}
if (rt_eq(v1779, "")) {
rt_fail("missing source path");
}
let v1806 = !rt_eq(v1781, "");
if (v1806) {
v1806 = !rt_eq(v1778, "--web"); }
if (v1806) {
rt_fail("--css needs --web");
}
let v1808 = rt_eq(v1771, "build");
if (v1808) {
v1808 = rt_eq(v1780, ""); }
if (v1808) {
rt_fail("build requires -o OUTPUT");
}
let v1810 = !rt_eq(v1771, "build");
if (v1810) {
v1810 = !rt_eq(v1780, ""); }
if (v1810) {
rt_fail("-o requires build");
}
let v1812 = rt_eq(v1771, "run");
if (v1812) {
v1812 = !rt_eq(v1778, "--js"); }
if (v1812) {
rt_fail("run uses JS, use build for other targets");
}
let v1814 = g_compile(v1779, v1778, v1781);
let v1815 = v1814;
if (rt_eq(v1771, "check")) {
return;
}
if (rt_eq(v1771, "run")) {
rt_executeJS(v1815);
return;
}
if (rt_eq(v1778, "--native")) {
rt_linkNative(v1780, v1815);
}
else {
rt_saveText(v1780, v1815);
}
}
reset(); g_main();
