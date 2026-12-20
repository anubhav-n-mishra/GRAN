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
if (rt_eq(v319, "Task")) {
g_requireToken(p_t, "<");
let v329 = "Unit";
let v330 = g_accept(p_t, "Unit");
if ((!v330)) {
let v332 = g_kindOf(p_t);
v329 = v332;
}
g_closeType(p_t);
let v333 = g_taskKind(p_t, v329);
return v333;
}
if (rt_eq(v319, "Result")) {
g_requireToken(p_t, "<");
let v335 = g_kindOf(p_t);
let v336 = v335;
let v337 = rt_eq(v336, "Generic");
if (!v337) {
let v338 = g_key("payload", v336);
let v339 = rt_lookup(p_t, v338);
v337 = !rt_eq(v339, ""); }
if (v337) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v341 = g_kindOf(p_t);
g_same(p_t, "Str", v341);
g_closeType(p_t);
let v342 = rt_concat("Res_", v336);
let v343 = v342;
let v344 = g_key("payload", v343);
let v345 = rt_lookup(p_t, v344);
if (rt_eq(v345, "")) {
let v347 = g_key("payload", v343);
rt_put(p_t, v347, v336);
let v348 = g_native(p_t);
if (v348) {
let v350 = g_typename(v336);
let v351 = g_cat("typedef struct { Bool ok; ", v350, " val; Str err; } ");
let v352 = v351;
let v353 = g_typename(v343);
let v354 = rt_concat(v353, ";");
let v355 = rt_concat(v352, v354);
g_declareType(p_t, v355);
let v356 = g_traceField(v336, "val");
let v357 = v356;
let v358 = g_cat("if (v->ok) { ", v357, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v343, v358);
}
}
return v343;
}
if (rt_eq(v319, "List")) {
g_requireToken(p_t, "<");
g_requireToken(p_t, "Int");
g_closeType(p_t);
return "Ints";
}
let v360 = g_scalarInt(v319);
let v361 = (!v360);
if (v361) {
v361 = !rt_eq(v319, "Bool"); }
let v362 = v361;
if (v362) {
v362 = !rt_eq(v319, "Str"); }
let v363 = v362;
if (v363) {
v363 = !rt_eq(v319, "Table"); }
let v364 = v363;
if (v364) {
let v365 = g_key("struct", v319);
let v366 = rt_lookup(p_t, v365);
v364 = rt_eq(v366, ""); }
if (v364) {
let v368 = rt_concat("unknown type ", v319);
g_error(p_t, v368);
}
return v319;
}
function g_parsingTemplate(p_t) {
let v371 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v371, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v374 = g_parsingTemplate(p_t);
let v375 = v374;
if (v375) {
let v376 = rt_eq(p_expected, "Generic");
if (!v376) {
v376 = rt_eq(p_actual, "Generic"); }
v375 = v376; }
if (v375) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v379 = rt_concat("expected ", p_expected);
let v380 = g_cat(v379, ", got ", p_actual);
g_error(p_t, v380);
}
}
function g_native(p_t) {
let v383 = rt_lookup(p_t, "native");
return rt_eq(v383, "yes");
}
function g_taskKind(p_t, p_k) {
let v386 = rt_lookup(p_t, "web");
if (rt_eq(v386, "yes")) {
g_error(p_t, "tasks require a native or Node target");
}
rt_put(p_t, "schedulerHost", "yes");
let v388 = rt_concat("Task_", p_k);
let v389 = v388;
let v390 = g_key("joined", v389);
rt_put(p_t, v390, p_k);
return v389;
}
function g_isTask(p_k) {
let v393 = rt_bytes(p_k);
let v394 = (v393>=5n);
if (v394) {
let v395 = rt_cut(p_k, 0n, 5n);
v394 = rt_eq(v395, "Task_"); }
return v394;
}
function g_inFrame(p_t) {
let v398 = g_native(p_t);
let v399 = v398;
if (v399) {
let v400 = rt_lookup(p_t, "suspends");
v399 = rt_eq(v400, "yes"); }
return v399;
}
function g_typename(p_k) {
let v403 = g_isTask(p_k);
if (v403) {
return "Future";
}
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v406 = g_scalarInt(p_k);
let v407 = v406;
if (!v407) {
let v408 = g_floating(p_k);
v407 = v408; }
let v409 = v407;
if (!v409) {
v409 = rt_eq(p_k, "Ints"); }
let v410 = v409;
if (!v410) {
v410 = rt_eq(p_k, "Bool"); }
let v411 = v410;
if (!v411) {
v411 = rt_eq(p_k, "Str"); }
let v412 = v411;
if (!v412) {
v412 = rt_eq(p_k, "Table"); }
if (v412) {
return p_k;
}
let v414 = rt_concat("R_", p_k);
return v414;
}
function g_localSlot(p_t, p_k, p_id) {
let v417 = g_inFrame(p_t);
if ((!v417)) {
return p_id;
}
let v419 = g_typename(p_k);
let v420 = rt_concat(p_id, "; ");
let v421 = g_cat(v419, " ", v420);
let v422 = v421;
let v423 = rt_lookup(p_t, "slots");
let v424 = rt_concat(v423, v422);
rt_put(p_t, "slots", v424);
let v425 = rt_lookup(p_t, "traces");
let v426 = g_traceField(p_k, p_id);
let v427 = rt_concat(v425, v426);
rt_put(p_t, "traces", v427);
let v428 = rt_concat("f->", p_id);
return v428;
}
function g_declaration(p_t, p_k, p_id) {
let v431 = g_inFrame(p_t);
if (v431) {
return p_id;
}
let v433 = g_native(p_t);
if (v433) {
let v435 = g_typename(p_k);
let v436 = g_cat(v435, " ", p_id);
return v436;
}
let v437 = rt_concat("let ", p_id);
return v437;
}
function g_emit(p_t, p_line) {
let v440 = g_parsingTemplate(p_t);
if ((!v440)) {
let v442 = rt_concat(p_line, "\n");
rt_pushText(p_t, v442);
}
}
function g_managed(p_k) {
let v445 = !rt_eq(p_k, "Unit");
if (v445) {
let v446 = g_scalarInt(p_k);
v445 = (!v446); }
let v447 = v445;
if (v447) {
let v448 = g_floating(p_k);
v447 = (!v448); }
let v449 = v447;
if (v449) {
v449 = !rt_eq(p_k, "Bool"); }
return v449;
}
function g_traceField(p_k, p_field) {
let v452 = g_managed(p_k);
if ((!v452)) {
return "";
}
let v454 = g_typename(p_k);
let v455 = g_cat("rt_trace_", v454, "(&v->");
let v456 = g_cat(v455, p_field, "); ");
return v456;
}
function g_tracer(p_t, p_k, p_fields) {
let v459 = g_typename(p_k);
let v460 = v459;
let v461 = g_cat("static void rt_trace_", v460, "(void *p) { ");
let v462 = v461;
let v463 = g_cat(v462, v460, " *v = p; (void)v; ");
let v464 = g_cat(v463, p_fields, "}");
g_declareType(p_t, v464);
}
function g_root(p_t, p_k, p_id) {
let v467 = g_native(p_t);
let v468 = v467;
if (v468) {
let v469 = g_inFrame(p_t);
v468 = (!v469); }
let v470 = v468;
if (v470) {
let v471 = g_managed(p_k);
v470 = v471; }
if (v470) {
let v473 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v474 = g_typename(p_k);
let v475 = g_cat(v473, v474, ");");
g_emit(p_t, v475);
}
}
function g_saveRoots(p_t) {
let v478 = g_native(p_t);
if ((!v478)) {
return "";
}
let v480 = g_inFrame(p_t);
if (v480) {
g_emit(p_t, "rt_collect();");
return "";
}
let v482 = g_fresh(p_t);
let v483 = v482;
let v484 = g_cat("size_t ", v483, " = rt_checkpoint();");
g_emit(p_t, v484);
return v483;
}
function g_restoreRoots(p_t, p_id) {
let v487 = g_native(p_t);
let v488 = v487;
if (v488) {
let v489 = g_inFrame(p_t);
v488 = (!v489); }
if (v488) {
let v491 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v491);
}
}
function g_declareType(p_t, p_definition) {
let v494 = rt_lookup(p_t, "types");
let v495 = g_cat(v494, p_definition, "\n");
rt_put(p_t, "types", v495);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v498 = g_key("fn", p_name);
let v499 = rt_lookup(p_t, v498);
if (!rt_eq(v499, "")) {
let v501 = rt_concat("duplicate function ", p_name);
g_error(p_t, v501);
}
let v502 = g_key("fn", p_name);
rt_put(p_t, v502, p_result);
let v503 = g_key("params", p_name);
rt_put(p_t, v503, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v506 = g_key("builtin", p_name);
rt_put(p_t, v506, "yes");
}
function g_standard(p_t, p_name, p_n, p_host) {
let v509 = g_key("uses", p_name);
let v510 = rt_lookup(p_t, v509);
let v511 = rt_eq(v510, "");
if (!v511) {
let v512 = g_key("module", p_name);
let v513 = rt_lookup(p_t, v512);
v511 = !rt_eq(v513, ""); }
let v514 = v511;
if (!v514) {
let v515 = g_key("struct", p_name);
let v516 = rt_lookup(p_t, v515);
v514 = !rt_eq(v516, ""); }
if (v514) {
return p_n;
}
let v518 = p_host;
if (v518) {
let v519 = rt_lookup(p_t, "web");
v518 = rt_eq(v519, "yes"); }
if (v518) {
let v521 = rt_concat(p_name, " requires a native or Node target");
g_error(p_t, v521);
}
if (p_host) {
rt_put(p_t, "io", "yes");
}
let v523 = g_cat("selfhost/std/", p_name, ".gran");
let v524 = v523;
let v525 = rt_resource(v524);
g_lex(p_t, v524, v525);
let v526 = g_key("module", p_name);
rt_put(p_t, v526, "yes");
let v527 = rt_concat(p_name, "::");
let v528 = g_scan(p_t, v524, v527, p_n, false);
return v528;
}
function g_standardLibrary(p_t, p_start) {
let v531 = g_standard(p_t, "async_io", p_start, true);
let v532 = v531;
let v533 = g_standard(p_t, "ws", v532, true);
v532 = v533;
let v534 = g_standard(p_t, "http_stream", v532, true);
v532 = v534;
let v535 = g_standard(p_t, "server", v532, true);
v532 = v535;
let v536 = g_standard(p_t, "network", v532, true);
v532 = v536;
let v537 = g_standard(p_t, "sqlite", v532, true);
v532 = v537;
let v538 = g_standard(p_t, "streams", v532, true);
v532 = v538;
let v539 = g_standard(p_t, "json", v532, false);
v532 = v539;
let v540 = g_standard(p_t, "csv", v532, false);
v532 = v540;
let v541 = g_standard(p_t, "http", v532, true);
v532 = v541;
let v542 = g_standard(p_t, "files", v532, true);
v532 = v542;
let v543 = g_standard(p_t, "console", v532, true);
v532 = v543;
let v544 = g_standard(p_t, "lists", v532, false);
v532 = v544;
let v545 = g_standard(p_t, "numbers", v532, false);
v532 = v545;
let v546 = g_standard(p_t, "algorithms", v532, false);
v532 = v546;
let v547 = g_standard(p_t, "structures", v532, false);
v532 = v547;
let v548 = g_standard(p_t, "graphs", v532, false);
v532 = v548;
let v549 = g_standard(p_t, "strings", v532, false);
return v549;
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
let v552 = rt_lookup(p_t, "web");
if (rt_eq(v552, "yes")) {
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
function g_record(p_t) {
let v557 = g_identifier(p_t);
let v558 = v557;
let v559 = rt_eq(v558, "Task");
if (!v559) {
let v560 = g_isTask(v558);
v559 = v560; }
let v561 = v559;
if (!v561) {
v561 = rt_eq(v558, "Generic"); }
let v562 = v561;
if (!v562) {
v562 = rt_eq(v558, "Result"); }
let v563 = v562;
if (!v563) {
v563 = rt_eq(v558, "Ok"); }
let v564 = v563;
if (!v564) {
v564 = rt_eq(v558, "Err"); }
let v565 = v564;
if (!v565) {
let v566 = rt_bytes(v558);
let v567 = (v566>=4n);
if (v567) {
let v568 = rt_cut(v558, 0n, 4n);
v567 = rt_eq(v568, "Res_"); }
v565 = v567; }
let v569 = v565;
if (!v569) {
let v570 = g_floating(v558);
v569 = v570; }
let v571 = v569;
if (!v571) {
v571 = rt_eq(v558, "Float"); }
let v572 = v571;
if (!v572) {
let v573 = g_scalarInt(v558);
v572 = v573; }
let v574 = v572;
if (!v574) {
v574 = rt_eq(v558, "Ints"); }
let v575 = v574;
if (!v575) {
v575 = rt_eq(v558, "List"); }
let v576 = v575;
if (!v576) {
v576 = rt_eq(v558, "Str"); }
let v577 = v576;
if (!v577) {
v577 = rt_eq(v558, "Bool"); }
let v578 = v577;
if (!v578) {
v578 = rt_eq(v558, "Table"); }
let v579 = v578;
if (!v579) {
v579 = rt_eq(v558, "Text"); }
let v580 = v579;
if (!v580) {
v580 = rt_eq(v558, "String"); }
let v581 = v580;
if (!v581) {
v581 = rt_eq(v558, "Unit"); }
if (v581) {
g_error(p_t, "reserved type name");
}
g_requireToken(p_t, "{");
let v583 = "";
let v584 = "";
let v585 = "";
let v586 = "";
let v587 = true;
while (true) {
let v588 = v587;
if (v588) {
let v589 = g_peek(p_t);
v588 = !rt_eq(v589, "}"); }
if (!(v588)) break;
let v591 = g_identifier(p_t);
let v592 = v591;
g_requireToken(p_t, ":");
let v593 = g_kindOf(p_t);
let v594 = v593;
let v595 = g_key("field", v558);
let v596 = g_key(v595, v592);
let v597 = v596;
let v598 = rt_lookup(p_t, v597);
if (!rt_eq(v598, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v597, v594);
let v600 = g_cat(v583, v594, ":");
v583 = v600;
let v601 = rt_concat("m_", v592);
let v602 = g_declaration(p_t, v594, v601);
let v603 = g_cat(v584, v602, "; ");
v584 = v603;
let v604 = g_native(p_t);
if (v604) {
let v606 = rt_concat("m_", v592);
let v607 = g_traceField(v594, v606);
let v608 = rt_concat(v585, v607);
v585 = v608;
}
if (!rt_eq(v586, "")) {
let v610 = rt_concat(v586, ",");
v586 = v610;
}
let v611 = g_cat(v586, "m_", v592);
v586 = v611;
let v612 = g_accept(p_t, ",");
v587 = v612;
}
g_requireToken(p_t, "}");
if (rt_eq(v583, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v558, v558, v583);
let v614 = g_key("struct", v558);
rt_put(p_t, v614, "yes");
let v615 = g_native(p_t);
if (v615) {
let v617 = g_cat("typedef struct { ", v584, "} R_");
let v618 = g_cat(v617, v558, ";");
g_declareType(p_t, v618);
g_tracer(p_t, v558, v585);
}
else {
let v620 = g_cat("function g_", v558, "(");
let v621 = g_cat("){return {", v586, "};}");
let v622 = g_cat(v620, v586, v621);
g_emit(p_t, v622);
}
}
function g_signature(p_t, p_name) {
let v625 = g_key("fn", p_name);
let v626 = rt_lookup(p_t, v625);
if (!rt_eq(v626, "")) {
let v628 = rt_concat("duplicate function ", p_name);
g_error(p_t, v628);
}
g_requireToken(p_t, "(");
let v629 = "";
let v630 = "";
let v631 = 0n;
let v632 = g_accept(p_t, ")");
if ((!v632)) {
let v634 = true;
while (true) {
if (!(v634)) break;
let v636 = g_identifier(p_t);
let v637 = v636;
let v638 = g_key("parameter", p_name);
let v639 = g_key(v638, v637);
let v640 = v639;
let v641 = rt_lookup(p_t, v640);
if (!rt_eq(v641, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v643 = g_kindOf(p_t);
let v644 = v643;
rt_put(p_t, v640, v644);
let v645 = g_key("param", p_name);
let v646 = rt_digits(v631);
let v647 = g_key(v645, v646);
rt_put(p_t, v647, v637);
let v648 = rt_add(v631, 1n);
v631 = v648;
let v649 = g_cat(v629, v644, ":");
v629 = v649;
if (!rt_eq(v630, "")) {
let v651 = rt_concat(v630, ", ");
v630 = v651;
}
let v652 = g_native(p_t);
if (v652) {
let v654 = g_typename(v644);
let v655 = g_cat(v630, v654, " ");
v630 = v655;
}
let v656 = g_cat(v630, "p_", v637);
v630 = v656;
let v657 = g_accept(p_t, ",");
v634 = v657;
}
g_requireToken(p_t, ")");
}
let v658 = "Unit";
let v659 = g_accept(p_t, "->");
if (v659) {
let v661 = g_kindOf(p_t);
v658 = v661;
}
g_registerFn(p_t, p_name, v658, v629);
let v662 = g_key("arity", p_name);
let v663 = rt_digits(v631);
rt_put(p_t, v662, v663);
let v664 = "function";
let v665 = g_native(p_t);
if (v665) {
let v667 = g_typename(v658);
v664 = v667;
let v668 = g_key("async", p_name);
let v669 = rt_lookup(p_t, v668);
if (!rt_eq(v669, "")) {
v664 = "Future";
}
if (rt_eq(v630, "")) {
v630 = "void";
}
}
let v672 = g_key("symbol", p_name);
let v673 = rt_lookup(p_t, v672);
let v674 = g_cat(v664, " ", v673);
let v675 = rt_concat(v630, ")");
let v676 = g_cat(v674, "(", v675);
return v676;
}
function g_sibling(p_file, p_name) {
let v679 = rt_bytes(p_file);
let v680 = v679;
while (true) {
let v681 = (v680>0n);
if (v681) {
let v682 = rt_sub(v680, 1n);
let v683 = rt_byteAt(p_file, v682);
v681 = (v683!=47n); }
let v684 = v681;
if (v684) {
let v685 = rt_sub(v680, 1n);
let v686 = rt_byteAt(p_file, v685);
v684 = (v686!=92n); }
if (!(v684)) break;
let v688 = rt_sub(v680, 1n);
v680 = v688;
}
let v689 = rt_cut(p_file, 0n, v680);
let v690 = g_cat(v689, p_name, ".gran");
return v690;
}
function g_interfaceDecl(p_t) {
let v693 = g_identifier(p_t);
let v694 = v693;
let v695 = g_key("interface", v694);
let v696 = v695;
let v697 = rt_lookup(p_t, v696);
if (!rt_eq(v697, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v699 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v700 = g_accept(p_t, "}");
if (!((!v700))) break;
g_requireToken(p_t, "fn");
let v702 = g_identifier(p_t);
let v703 = v702;
let v704 = g_key(v696, v703);
let v705 = v704;
let v706 = g_signature(p_t, v705);
let v707 = g_key("param", v705);
let v708 = g_key(v707, "0");
let v709 = rt_lookup(p_t, v708);
let v710 = !rt_eq(v709, "self");
if (!v710) {
let v711 = g_key("parameter", v705);
let v712 = g_key(v711, "self");
let v713 = rt_lookup(p_t, v712);
v710 = !rt_eq(v713, "Generic"); }
if (v710) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v715 = rt_digits(v699);
let v716 = g_key(v696, v715);
rt_put(p_t, v716, v703);
let v717 = rt_add(v699, 1n);
v699 = v717;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v699==0n)) {
g_error(p_t, "empty interface");
}
let v719 = rt_digits(v699);
rt_put(p_t, v696, v719);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v725 = g_key("param", p_name);
let v726 = rt_digits(p_i);
let v727 = g_key(v725, v726);
let v728 = rt_lookup(p_t, v727);
let v729 = v728;
let v730 = g_key("parameter", p_name);
let v731 = g_key(v730, v729);
let v732 = rt_lookup(p_t, v731);
return v732;
}
function g_implementation(p_t, p_file, p_index) {
let v735 = g_identifier(p_t);
let v736 = v735;
let v737 = g_key("interface", v736);
let v738 = v737;
let v739 = rt_lookup(p_t, v738);
if (rt_eq(v739, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v741 = g_identifier(p_t);
let v742 = v741;
let v743 = g_key("struct", v742);
let v744 = rt_lookup(p_t, v743);
if (rt_eq(v744, "")) {
g_error(p_t, "impl requires a record");
}
let v746 = g_key("impl", v736);
let v747 = g_key(v746, v742);
let v748 = v747;
let v749 = rt_lookup(p_t, v748);
if (!rt_eq(v749, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v751 = rt_concat(v742, "::");
let v752 = v751;
g_requireToken(p_t, "{");
let v753 = g_scan(p_t, p_file, v752, p_index, true);
let v754 = v753;
g_requireToken(p_t, "}");
let v755 = rt_lookup(p_t, v738);
let v756 = rt_number(v755);
let v757 = v756;
let v758 = rt_sub(v754, p_index);
if ((v758!=v757)) {
g_error(p_t, "wrong method count");
}
let v760 = rt_dictionary();
let v761 = v760;
let v762 = p_index;
while (true) {
if (!((v762<v754))) break;
let v764 = rt_digits(v762);
let v765 = g_key("function", v764);
let v766 = rt_lookup(p_t, v765);
let v767 = v766;
rt_put(v761, v767, "yes");
let v768 = rt_add(v762, 1n);
v762 = v768;
}
let v769 = 0n;
while (true) {
if (!((v769<v757))) break;
let v771 = rt_digits(v769);
let v772 = g_key(v738, v771);
let v773 = rt_lookup(p_t, v772);
let v774 = v773;
let v775 = g_key(v738, v774);
let v776 = v775;
let v777 = rt_concat(v752, v774);
let v778 = v777;
let v779 = rt_lookup(v761, v778);
if (rt_eq(v779, "")) {
let v781 = rt_concat("missing interface method ", v778);
g_error(p_t, v781);
}
let v782 = g_key("generic", v778);
let v783 = rt_lookup(p_t, v782);
if (!rt_eq(v783, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v785 = g_key("arity", v776);
let v786 = rt_lookup(p_t, v785);
let v787 = v786;
let v788 = g_key("arity", v778);
let v789 = rt_lookup(p_t, v788);
if (!rt_eq(v789, v787)) {
let v791 = rt_concat("wrong parameter count for ", v778);
g_error(p_t, v791);
}
let v792 = 0n;
while (true) {
let v793 = rt_number(v787);
if (!((v792<v793))) break;
let v795 = g_parameterKind(p_t, v776, v792);
let v796 = g_concreteSelf(v795, v742);
let v797 = g_parameterKind(p_t, v778, v792);
g_same(p_t, v796, v797);
let v798 = rt_add(v792, 1n);
v792 = v798;
}
let v799 = g_key("fn", v776);
let v800 = rt_lookup(p_t, v799);
let v801 = g_concreteSelf(v800, v742);
let v802 = g_key("fn", v778);
let v803 = rt_lookup(p_t, v802);
g_same(p_t, v801, v803);
let v804 = rt_add(v769, 1n);
v769 = v804;
}
rt_put(p_t, v748, "yes");
return v754;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v807 = p_index;
while (true) {
let v808 = g_peek(p_t);
let v809 = !rt_eq(v808, "");
if (v809) {
let v810 = p_inlineBody;
if (v810) {
let v811 = g_peek(p_t);
v810 = rt_eq(v811, "}"); }
v809 = (!v810); }
if (!(v809)) break;
let v813 = rt_eq(p_space, "");
if (v813) {
let v814 = g_accept(p_t, "interface");
v813 = v814; }
if (v813) {
g_interfaceDecl(p_t);
}
else {
let v816 = rt_eq(p_space, "");
if (v816) {
let v817 = g_accept(p_t, "impl");
v816 = v817; }
if (v816) {
let v819 = g_implementation(p_t, p_file, v807);
v807 = v819;
}
else {
let v820 = g_accept(p_t, "mod");
if (v820) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v823 = g_identifier(p_t);
let v824 = v823;
let v825 = g_key("module", v824);
let v826 = rt_lookup(p_t, v825);
if (!rt_eq(v826, "")) {
g_error(p_t, "duplicate module");
}
let v828 = g_key("module", v824);
rt_put(p_t, v828, "yes");
let v829 = rt_concat(v824, "::");
let v830 = v829;
let v831 = g_accept(p_t, ";");
if (v831) {
let v833 = rt_lookup(p_t, "pos");
let v834 = v833;
let v835 = g_sibling(p_file, v824);
let v836 = v835;
if (rt_eq(p_file, v836)) {
g_error(p_t, "cannot import current file");
}
let v838 = rt_readText(v836);
g_lex(p_t, v836, v838);
let v839 = g_scan(p_t, v836, v830, v807, false);
v807 = v839;
rt_put(p_t, "pos", v834);
}
else {
g_requireToken(p_t, "{");
let v841 = g_scan(p_t, p_file, v830, v807, true);
v807 = v841;
g_requireToken(p_t, "}");
}
}
else {
let v842 = g_accept(p_t, "struct");
if (v842) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v846 = g_accept(p_t, "async");
let v847 = v846;
g_requireToken(p_t, "fn");
let v848 = g_identifier(p_t);
let v849 = rt_concat(p_space, v848);
let v850 = v849;
if (v847) {
let v852 = rt_lookup(p_t, "web");
if (rt_eq(v852, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v854 = g_key("async", v850);
rt_put(p_t, v854, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v855 = rt_eq(v850, "print");
if (!v855) {
v855 = rt_eq(v850, "Ok"); }
let v856 = v855;
if (!v856) {
v856 = rt_eq(v850, "Err"); }
if (v856) {
g_error(p_t, "reserved function name");
}
let v858 = rt_digits(v807);
let v859 = rt_concat("module_fn_", v858);
let v860 = v859;
if (rt_eq(p_space, "")) {
let v862 = rt_concat("g_", v850);
v860 = v862;
}
let v863 = g_key("symbol", v850);
rt_put(p_t, v863, v860);
let v864 = g_key("space", v850);
rt_put(p_t, v864, p_space);
let v865 = g_accept(p_t, "<");
let v866 = v865;
if (v866) {
let v868 = g_identifier(p_t);
let v869 = v868;
rt_put(p_t, "typeVar", v869);
rt_put(p_t, "concrete", "Generic");
let v870 = g_key("generic", v850);
rt_put(p_t, v870, v869);
let v871 = g_accept(p_t, ":");
if (v871) {
let v873 = g_identifier(p_t);
let v874 = v873;
let v875 = g_key("interface", v874);
let v876 = rt_lookup(p_t, v875);
if (rt_eq(v876, "")) {
g_error(p_t, "unknown interface bound");
}
let v878 = g_key("constraint", v850);
rt_put(p_t, v878, v874);
}
g_requireToken(p_t, ">");
let v879 = g_key("template", v850);
let v880 = rt_lookup(p_t, "pos");
rt_put(p_t, v879, v880);
}
let v881 = g_signature(p_t, v850);
let v882 = v881;
rt_put(p_t, "typeVar", "");
if (v866) {
let v884 = g_key("param", v850);
let v885 = g_key(v884, "0");
let v886 = rt_lookup(p_t, v885);
let v887 = v886;
let v888 = g_key("parameter", v850);
let v889 = g_key(v888, v887);
let v890 = rt_lookup(p_t, v889);
if (!rt_eq(v890, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v892 = rt_digits(v807);
let v893 = g_key("function", v892);
rt_put(p_t, v893, v850);
let v894 = g_key("header", v850);
rt_put(p_t, v894, v882);
let v895 = g_key("body", v850);
let v896 = rt_lookup(p_t, "pos");
rt_put(p_t, v895, v896);
let v897 = g_native(p_t);
let v898 = v897;
if (v898) {
v898 = (!v866); }
if (v898) {
let v900 = rt_lookup(p_t, "prototypes");
let v901 = g_cat(v900, v882, ";\n");
rt_put(p_t, "prototypes", v901);
}
let v902 = rt_add(v807, 1n);
v807 = v902;
g_requireToken(p_t, "{");
let v903 = 1n;
while (true) {
if (!((v903>0n))) break;
let v905 = g_take(p_t);
let v906 = v905;
if (rt_eq(v906, "{")) {
let v908 = rt_add(v903, 1n);
v903 = v908;
}
if (rt_eq(v906, "}")) {
let v910 = rt_sub(v903, 1n);
v903 = v910;
}
}
}
}
}
}
}
return v807;
}
function g_fresh(p_t) {
let v913 = rt_lookup(p_t, "counter");
let v914 = rt_number(v913);
let v915 = rt_add(v914, 1n);
let v916 = rt_digits(v915);
let v917 = v916;
rt_put(p_t, "counter", v917);
let v918 = rt_concat("v", v917);
return v918;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v921 = rt_lookup(p_t, "scope");
let v922 = g_key(v921, p_name);
let v923 = v922;
let v924 = rt_lookup(p_t, v923);
if (!rt_eq(v924, "")) {
let v926 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v926);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v923, p_code);
let v928 = g_key("kind", p_code);
rt_put(p_t, v928, p_k);
if (p_mutable) {
let v930 = g_key("mut", p_code);
rt_put(p_t, v930, "yes");
}
}
function g_variable(p_t, p_name, p_token) {
let v933 = rt_lookup(p_t, "scope");
let v934 = v933;
while (true) {
if (!(!rt_eq(v934, ""))) break;
let v936 = g_key(v934, p_name);
let v937 = rt_lookup(p_t, v936);
let v938 = v937;
if (!rt_eq(v938, "")) {
let v940 = g_key("kind", v938);
let v941 = rt_lookup(p_t, v940);
let v942 = g_Expr(v941, v938);
return v942;
}
let v943 = g_key("parent", v934);
let v944 = rt_lookup(p_t, v943);
v934 = v944;
}
let v945 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v945);
let v946 = g_Expr("Unit", "");
return v946;
}
function g_storeTemp(p_t, p_k, p_code) {
if (rt_eq(p_k, "Unit")) {
let v950 = rt_concat(p_code, ";");
g_emit(p_t, v950);
let v951 = g_Expr("Unit", "");
return v951;
}
let v952 = g_fresh(p_t);
let v953 = g_localSlot(p_t, p_k, v952);
let v954 = v953;
let v955 = g_declaration(p_t, p_k, v954);
let v956 = rt_concat(p_code, ";");
let v957 = g_cat(v955, " = ", v956);
g_emit(p_t, v957);
g_root(p_t, p_k, v954);
let v958 = g_Expr(p_k, v954);
return v958;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v961 = g_native(p_t);
if (v961) {
let v963 = g_typename(p_k);
let v964 = g_cat("(", v963, "){");
let v965 = v964;
if (p_ok) {
let v967 = rt_concat(v965, ".ok=true,.val=");
let v968 = g_cat(v967, p_value, "}");
return v968;
}
let v969 = rt_concat(v965, ".ok=false,.err=");
let v970 = g_cat(v969, p_value, "}");
return v970;
}
if (p_ok) {
let v972 = g_cat("({ok:true,val:", p_value, "})");
return v972;
}
let v973 = g_cat("({ok:false,err:", p_value, "})");
return v973;
}
function g_specialize(p_t, p_name, p_k) {
let v976 = g_key("generic", p_name);
let v977 = rt_lookup(p_t, v976);
let v978 = v977;
if (rt_eq(v978, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v981 = g_key("constraint", p_name);
let v982 = rt_lookup(p_t, v981);
let v983 = v982;
let v984 = !rt_eq(v983, "");
if (v984) {
let v985 = g_key("impl", v983);
let v986 = g_key(v985, p_k);
let v987 = rt_lookup(p_t, v986);
v984 = rt_eq(v987, ""); }
if (v984) {
let v989 = g_cat(p_k, " does not implement ", v983);
g_error(p_t, v989);
}
let v990 = g_key(p_name, p_k);
let v991 = v990;
let v992 = g_key("fn", v991);
let v993 = rt_lookup(p_t, v992);
if (!rt_eq(v993, "")) {
return v991;
}
let v995 = rt_lookup(p_t, "count");
let v996 = v995;
let v997 = rt_lookup(p_t, "pos");
let v998 = v997;
let v999 = rt_lookup(p_t, "typeVar");
let v1000 = v999;
let v1001 = rt_lookup(p_t, "concrete");
let v1002 = v1001;
rt_put(p_t, "typeVar", v978);
rt_put(p_t, "concrete", p_k);
let v1003 = g_key("template", p_name);
let v1004 = rt_lookup(p_t, v1003);
rt_put(p_t, "pos", v1004);
let v1005 = g_key("symbol", v991);
let v1006 = rt_concat("instance_", v996);
rt_put(p_t, v1005, v1006);
let v1007 = g_key("async", v991);
let v1008 = g_key("async", p_name);
let v1009 = rt_lookup(p_t, v1008);
rt_put(p_t, v1007, v1009);
let v1010 = g_signature(p_t, v991);
let v1011 = v1010;
let v1012 = g_key("function", v996);
rt_put(p_t, v1012, v991);
let v1013 = g_key("header", v991);
rt_put(p_t, v1013, v1011);
let v1014 = g_key("body", v991);
let v1015 = rt_lookup(p_t, "pos");
rt_put(p_t, v1014, v1015);
let v1016 = g_key("space", v991);
let v1017 = g_key("space", p_name);
let v1018 = rt_lookup(p_t, v1017);
rt_put(p_t, v1016, v1018);
let v1019 = g_key("substitution", v991);
rt_put(p_t, v1019, v978);
let v1020 = g_key("actual", v991);
rt_put(p_t, v1020, p_k);
let v1021 = rt_number(v996);
let v1022 = rt_add(v1021, 1n);
let v1023 = rt_digits(v1022);
rt_put(p_t, "count", v1023);
let v1024 = g_native(p_t);
if (v1024) {
let v1026 = rt_lookup(p_t, "prototypes");
let v1027 = g_cat(v1026, v1011, ";\n");
rt_put(p_t, "prototypes", v1027);
}
rt_put(p_t, "typeVar", v1000);
rt_put(p_t, "concrete", v1002);
rt_put(p_t, "pos", v998);
return v991;
}
function g_showTypes(p_types) {
let v1030 = rt_dictionary();
let v1031 = v1030;
let v1032 = 0n;
let v1033 = 0n;
while (true) {
let v1034 = rt_bytes(p_types);
if (!((v1033<v1034))) break;
let v1036 = rt_byteAt(p_types, v1033);
if ((v1036==58n)) {
if ((v1032!=0n)) {
rt_pushText(v1031, ", ");
}
let v1039 = rt_cut(p_types, v1032, v1033);
rt_pushText(v1031, v1039);
let v1040 = rt_add(v1033, 1n);
v1032 = v1040;
}
let v1041 = rt_add(v1033, 1n);
v1033 = v1041;
}
let v1042 = rt_finish(v1031);
let v1043 = g_cat("(", v1042, ")");
return v1043;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1046 = "";
let v1047 = "";
let v1048 = p_receiver.m_kind;
if (!rt_eq(v1048, "")) {
let v1050 = rt_concat(v1048, ":");
v1046 = v1050;
v1047 = p_receiver.m_code;
}
let v1051 = g_accept(p_t, ")");
if ((!v1051)) {
let v1053 = true;
while (true) {
if (!(v1053)) break;
let v1055 = g_expression(p_t, 1n);
let v1056 = v1055;
if (rt_eq(v1056.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1048, "")) {
v1048 = v1056.m_kind;
}
if (!rt_eq(v1047, "")) {
let v1060 = rt_concat(v1047, ", ");
v1047 = v1060;
}
let v1061 = rt_concat(v1047, v1056.m_code);
v1047 = v1061;
let v1062 = g_cat(v1046, v1056.m_kind, ":");
v1046 = v1062;
let v1063 = g_accept(p_t, ",");
v1053 = v1063;
}
g_requireToken(p_t, ")");
}
let v1064 = g_parsingTemplate(p_t);
if (v1064) {
let v1066 = g_Expr("Generic", "");
return v1066;
}
let v1067 = g_specialize(p_t, p_original, v1048);
let v1068 = v1067;
let v1069 = rt_eq(v1068, "Ok");
if (!v1069) {
v1069 = rt_eq(v1068, "Err"); }
if (v1069) {
let v1071 = rt_lookup(p_t, "return");
let v1072 = v1071;
let v1073 = g_key("payload", v1072);
let v1074 = rt_lookup(p_t, v1073);
let v1075 = v1074;
if (rt_eq(v1075, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1068, "Ok")) {
let v1078 = rt_concat(v1075, ":");
g_same(p_t, v1078, v1046);
}
else {
g_same(p_t, "Str:", v1046);
}
let v1080 = g_variant(p_t, v1072, rt_eq(v1068, "Ok"), v1047);
let v1081 = g_storeTemp(p_t, v1072, v1080);
return v1081;
}
if (rt_eq(v1068, "print")) {
let v1083 = !rt_eq(v1046, "F32:");
if (v1083) {
v1083 = !rt_eq(v1046, "F64:"); }
let v1084 = v1083;
if (v1084) {
v1084 = !rt_eq(v1046, "Int:"); }
let v1085 = v1084;
if (v1085) {
v1085 = !rt_eq(v1046, "UInt:"); }
let v1086 = v1085;
if (v1086) {
v1086 = !rt_eq(v1046, "Byte:"); }
let v1087 = v1086;
if (v1087) {
v1087 = !rt_eq(v1046, "Str:"); }
let v1088 = v1087;
if (v1088) {
v1088 = !rt_eq(v1046, "Bool:"); }
if (v1088) {
g_error(p_t, "print expects one scalar");
}
let v1090 = "rt_printStr";
if (rt_eq(v1046, "Int:")) {
v1090 = "rt_printInt";
}
let v1092 = rt_eq(v1046, "UInt:");
if (!v1092) {
v1092 = rt_eq(v1046, "Byte:"); }
if (v1092) {
v1090 = "rt_printUInt";
}
if (rt_eq(v1046, "Bool:")) {
v1090 = "rt_printBool";
}
if (rt_eq(v1046, "F32:")) {
v1090 = "rt_printF32";
}
if (rt_eq(v1046, "F64:")) {
v1090 = "rt_printF64";
}
let v1097 = rt_concat(v1047, ")");
let v1098 = g_cat(v1090, "(", v1097);
let v1099 = g_storeTemp(p_t, "Unit", v1098);
return v1099;
}
let v1100 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1100, "")) {
let v1102 = rt_eq(v1068, "tasks::sleep");
if (!v1102) {
v1102 = rt_eq(v1068, "tasks::yield_now"); }
if (v1102) {
let v1104 = "rt_taskYield";
if (rt_eq(v1068, "tasks::sleep")) {
g_same(p_t, "Int:", v1046);
v1104 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1046);
}
let v1107 = g_taskKind(p_t, "Unit");
let v1108 = rt_concat(v1047, ")");
let v1109 = g_cat(v1104, "(", v1108);
let v1110 = g_storeTemp(p_t, v1107, v1109);
return v1110;
}
if (rt_eq(v1068, "tasks::ready")) {
let v1112 = g_isTask(v1048);
let v1113 = (!v1112);
if (!v1113) {
let v1114 = rt_concat(v1048, ":");
v1113 = !rt_eq(v1046, v1114); }
if (v1113) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1116 = g_cat("rt_taskReady(", v1047, ")");
let v1117 = g_storeTemp(p_t, "Bool", v1116);
return v1117;
}
}
let v1118 = g_key("fn", v1068);
let v1119 = rt_lookup(p_t, v1118);
let v1120 = v1119;
if (rt_eq(v1120, "")) {
let v1122 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1122);
}
let v1123 = g_key("async", v1068);
let v1124 = rt_lookup(p_t, v1123);
if (!rt_eq(v1124, "")) {
let v1126 = g_taskKind(p_t, v1120);
v1120 = v1126;
}
let v1127 = g_key("params", v1068);
let v1128 = rt_lookup(p_t, v1127);
let v1129 = v1128;
if (!rt_eq(v1129, v1046)) {
let v1131 = g_showTypes(v1129);
let v1132 = rt_concat("expected ", v1131);
let v1133 = g_showTypes(v1046);
let v1134 = g_cat(v1132, ", got ", v1133);
g_errorAt(p_t, p_token, v1134);
}
let v1135 = g_key("symbol", v1068);
let v1136 = rt_lookup(p_t, v1135);
let v1137 = v1136;
if (rt_eq(v1137, "")) {
let v1139 = rt_concat("g_", v1068);
v1137 = v1139;
}
let v1140 = g_key("builtin", v1068);
let v1141 = rt_lookup(p_t, v1140);
if (!rt_eq(v1141, "")) {
let v1143 = rt_bytes(v1068);
let v1144 = (v1143>=4n);
if (v1144) {
let v1145 = rt_cut(v1068, 0n, 4n);
v1144 = rt_eq(v1145, "host"); }
if (v1144) {
rt_put(p_t, "io", "yes");
let v1147 = rt_eq(v1068, "hostListen");
if (!v1147) {
v1147 = rt_eq(v1068, "hostPoll"); }
let v1148 = v1147;
if (!v1148) {
v1148 = rt_eq(v1068, "hostReply"); }
let v1149 = v1148;
if (!v1149) {
v1149 = rt_eq(v1068, "hostStop"); }
let v1150 = v1149;
if (!v1150) {
v1150 = rt_eq(v1068, "hostChannel"); }
if (v1150) {
rt_put(p_t, "serverHost", "yes");
}
let v1152 = rt_eq(v1068, "hostLaunch");
if (!v1152) {
v1152 = rt_eq(v1068, "hostJob"); }
let v1153 = v1152;
if (!v1153) {
v1153 = rt_eq(v1068, "hostSleep"); }
if (v1153) {
rt_put(p_t, "networkHost", "yes");
}
let v1155 = rt_eq(v1068, "hostDownload");
if (!v1155) {
v1155 = rt_eq(v1068, "hostReceive"); }
if (v1155) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1068, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1158 = rt_eq(v1068, "hostStream");
if (!v1158) {
v1158 = rt_eq(v1068, "hostChunk"); }
let v1159 = v1158;
if (!v1159) {
v1159 = rt_eq(v1068, "hostSend"); }
if (v1159) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1161 = rt_concat("rt_", v1068);
v1137 = v1161;
let v1162 = rt_bytes(v1068);
let v1163 = (v1162>4n);
if (v1163) {
let v1164 = rt_cut(v1068, 0n, 4n);
v1163 = rt_eq(v1164, "ui::"); }
if (v1163) {
let v1166 = rt_bytes(v1068);
let v1167 = rt_cut(v1068, 4n, v1166);
let v1168 = rt_concat("ui.", v1167);
v1137 = v1168;
}
}
let v1169 = g_native(p_t);
let v1170 = v1169;
if (v1170) {
let v1171 = g_key("struct", v1068);
let v1172 = rt_lookup(p_t, v1171);
v1170 = !rt_eq(v1172, ""); }
if (v1170) {
let v1174 = g_cat("(R_", v1068, "){");
let v1175 = g_cat(v1174, v1047, "}");
let v1176 = g_storeTemp(p_t, v1120, v1175);
return v1176;
}
let v1177 = rt_concat(v1047, ")");
let v1178 = g_cat(v1137, "(", v1177);
let v1179 = g_storeTemp(p_t, v1120, v1178);
return v1179;
}
function g_listLiteral(p_t) {
let v1182 = "";
let v1183 = 0n;
let v1184 = true;
while (true) {
let v1185 = v1184;
if (v1185) {
let v1186 = g_peek(p_t);
v1185 = !rt_eq(v1186, "]"); }
if (!(v1185)) break;
let v1188 = g_expression(p_t, 1n);
let v1189 = v1188;
g_same(p_t, "Int", v1189.m_kind);
if ((v1183>0n)) {
let v1191 = rt_concat(v1182, ", ");
v1182 = v1191;
}
let v1192 = rt_concat(v1182, v1189.m_code);
v1182 = v1192;
let v1193 = rt_add(v1183, 1n);
v1183 = v1193;
let v1194 = g_accept(p_t, ",");
v1184 = v1194;
}
g_requireToken(p_t, "]");
let v1195 = g_native(p_t);
if ((!v1195)) {
let v1197 = g_cat("[", v1182, "]");
let v1198 = g_storeTemp(p_t, "Ints", v1197);
return v1198;
}
if ((v1183==0n)) {
let v1200 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1200;
}
let v1201 = g_cat("rt_list((Int[]){", v1182, "}, ");
let v1202 = v1201;
let v1203 = rt_digits(v1183);
let v1204 = g_cat(v1202, v1203, ")");
let v1205 = g_storeTemp(p_t, "Ints", v1204);
return v1205;
}
function g_quoteToken(p_t, p_word) {
let v1208 = g_native(p_t);
let v1209 = v1208;
let v1210 = rt_lookup(p_t, "web");
let v1211 = rt_eq(v1210, "yes");
let v1212 = (!v1209);
if (v1212) {
v1212 = (!v1211); }
if (v1212) {
return p_word;
}
let v1214 = rt_dictionary();
let v1215 = v1214;
let v1216 = 0n;
let v1217 = 0n;
while (true) {
let v1218 = rt_bytes(p_word);
if (!((v1217<v1218))) break;
let v1220 = rt_byteAt(p_word, v1217);
let v1221 = v1220;
let v1222 = v1209;
if (v1222) {
v1222 = (v1221==63n); }
let v1223 = v1222;
if (!v1223) {
let v1224 = v1211;
if (v1224) {
v1224 = (v1221==60n); }
v1223 = v1224; }
if (v1223) {
let v1226 = rt_cut(p_word, v1216, v1217);
rt_pushText(v1215, v1226);
if (v1209) {
rt_pushText(v1215, "\\?");
}
else {
rt_pushText(v1215, "\\x3c");
}
let v1229 = rt_add(v1217, 1n);
v1216 = v1229;
}
let v1230 = rt_add(v1217, 1n);
v1217 = v1230;
}
let v1231 = rt_cut(p_word, v1216, v1217);
rt_pushText(v1215, v1231);
let v1232 = rt_finish(v1215);
return v1232;
}
function g_suspend(p_t, p_job) {
let v1235 = rt_lookup(p_t, "suspends");
if (rt_eq(v1235, "")) {
g_error(p_t, "await requires async fn");
}
let v1237 = g_parsingTemplate(p_t);
if (v1237) {
let v1239 = g_Expr("Generic", "");
return v1239;
}
let v1240 = g_key("joined", p_job.m_kind);
let v1241 = rt_lookup(p_t, v1240);
let v1242 = v1241;
if (rt_eq(v1242, "")) {
g_error(p_t, "await expects a Task");
}
let v1244 = g_native(p_t);
if ((!v1244)) {
let v1246 = g_cat("(yield ", p_job.m_code, ")");
let v1247 = g_storeTemp(p_t, v1242, v1246);
return v1247;
}
let v1248 = rt_lookup(p_t, "counter");
let v1249 = rt_number(v1248);
let v1250 = rt_add(v1249, 1n);
let v1251 = rt_digits(v1250);
let v1252 = v1251;
rt_put(p_t, "counter", v1252);
let v1253 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1253);
let v1254 = g_cat("self->pc = ", v1252, "; return; case ");
let v1255 = g_cat(v1254, v1252, ":;");
g_emit(p_t, v1255);
let v1256 = g_Expr("Unit", "");
let v1257 = v1256;
if (!rt_eq(v1242, "Unit")) {
let v1259 = g_typename(v1242);
let v1260 = g_cat("*(", v1259, " *)self->wait->value");
let v1261 = g_storeTemp(p_t, v1242, v1260);
v1257 = v1261;
}
g_emit(p_t, "self->wait = NULL;");
return v1257;
}
function g_atom(p_t) {
let v1264 = g_accept(p_t, "await");
if (v1264) {
let v1266 = g_expression(p_t, 7n);
let v1267 = g_suspend(p_t, v1266);
return v1267;
}
let v1268 = g_accept(p_t, "[");
if (v1268) {
let v1270 = g_listLiteral(p_t);
return v1270;
}
let v1271 = g_accept(p_t, "(");
if (v1271) {
let v1273 = g_expression(p_t, 1n);
let v1274 = v1273;
g_requireToken(p_t, ")");
return v1274;
}
let v1275 = g_accept(p_t, "!");
if (v1275) {
let v1277 = g_expression(p_t, 7n);
let v1278 = v1277;
g_same(p_t, "Bool", v1278.m_kind);
let v1279 = g_cat("(!", v1278.m_code, ")");
let v1280 = g_Expr("Bool", v1279);
return v1280;
}
let v1281 = g_accept(p_t, "-");
if (v1281) {
let v1283 = g_expression(p_t, 7n);
let v1284 = v1283;
let v1285 = g_parsingTemplate(p_t);
let v1286 = v1285;
if (v1286) {
v1286 = rt_eq(v1284.m_kind, "Generic"); }
if (v1286) {
return v1284;
}
let v1288 = g_floating(v1284.m_kind);
if (v1288) {
let v1290 = g_cat("(-", v1284.m_code, ")");
let v1291 = g_Expr(v1284.m_kind, v1290);
return v1291;
}
g_same(p_t, "Int", v1284.m_kind);
let v1292 = g_cat("rt_neg(", v1284.m_code, ")");
let v1293 = g_storeTemp(p_t, "Int", v1292);
return v1293;
}
let v1294 = g_peek(p_t);
let v1295 = v1294;
let v1296 = rt_eq(v1295, "true");
if (!v1296) {
v1296 = rt_eq(v1295, "false"); }
if (v1296) {
let v1298 = g_take(p_t);
let v1299 = g_Expr("Bool", v1298);
return v1299;
}
let v1300 = rt_byteAt(v1295, 0n);
let v1301 = g_digit(v1300);
if (v1301) {
let v1303 = g_take(p_t);
let v1304 = g_key("floatKind", v1295);
let v1305 = rt_lookup(p_t, v1304);
let v1306 = v1305;
if (!rt_eq(v1306, "")) {
let v1308 = g_key("floatValue", v1295);
let v1309 = rt_lookup(p_t, v1308);
let v1310 = v1309;
if (rt_eq(v1306, "F32")) {
let v1312 = g_cat("rt_f32(", v1310, ")");
let v1313 = g_Expr(v1306, v1312);
return v1313;
}
let v1314 = g_Expr(v1306, v1310);
return v1314;
}
let v1315 = "Int";
let v1316 = v1295;
let v1317 = rt_bytes(v1295);
let v1318 = v1317;
let v1319 = rt_sub(v1318, 1n);
let v1320 = rt_byteAt(v1295, v1319);
if ((v1320==117n)) {
v1315 = "UInt";
let v1322 = rt_sub(v1318, 1n);
let v1323 = rt_cut(v1295, 0n, v1322);
v1316 = v1323;
}
else {
let v1324 = rt_sub(v1318, 2n);
let v1325 = rt_byteAt(v1295, v1324);
if ((v1325==117n)) {
v1315 = "Byte";
let v1327 = rt_sub(v1318, 2n);
let v1328 = rt_cut(v1295, 0n, v1327);
v1316 = v1328;
}
}
let v1329 = g_native(p_t);
if ((!v1329)) {
let v1331 = rt_concat(v1316, "n");
let v1332 = g_Expr(v1315, v1331);
return v1332;
}
if (rt_eq(v1315, "Int")) {
let v1334 = g_cat("INT64_C(", v1316, ")");
let v1335 = g_Expr(v1315, v1334);
return v1335;
}
let v1336 = g_cat("UINT64_C(", v1316, ")");
let v1337 = g_Expr(v1315, v1336);
return v1337;
}
let v1338 = rt_byteAt(v1295, 0n);
if ((v1338==34n)) {
let v1340 = g_take(p_t);
let v1341 = g_quoteToken(p_t, v1340);
let v1342 = g_Expr("Str", v1341);
return v1342;
}
let v1343 = rt_lookup(p_t, "pos");
let v1344 = v1343;
let v1345 = g_identifier(p_t);
let v1346 = v1345;
let v1347 = g_accept(p_t, "::");
if (v1347) {
let v1349 = g_identifier(p_t);
let v1350 = g_cat(v1346, "::", v1349);
v1346 = v1350;
}
let v1351 = g_accept(p_t, "(");
if (v1351) {
let v1353 = rt_lookup(p_t, "currentSpace");
let v1354 = rt_concat(v1353, v1346);
let v1355 = v1354;
let v1356 = g_key("fn", v1355);
let v1357 = rt_lookup(p_t, v1356);
if (!rt_eq(v1357, "")) {
v1346 = v1355;
}
let v1359 = g_Expr("", "");
let v1360 = g_call(p_t, v1346, v1359, v1344);
return v1360;
}
let v1361 = g_variable(p_t, v1346, v1344);
return v1361;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1366 = rt_eq(p_op, "==");
if (!v1366) {
v1366 = rt_eq(p_op, "!="); }
if (v1366) {
return 3n;
}
let v1368 = rt_eq(p_op, "<");
if (!v1368) {
v1368 = rt_eq(p_op, ">"); }
let v1369 = v1368;
if (!v1369) {
v1369 = rt_eq(p_op, "<="); }
let v1370 = v1369;
if (!v1370) {
v1370 = rt_eq(p_op, ">="); }
if (v1370) {
return 4n;
}
let v1372 = rt_eq(p_op, "+");
if (!v1372) {
v1372 = rt_eq(p_op, "-"); }
if (v1372) {
return 5n;
}
let v1374 = rt_eq(p_op, "*");
if (!v1374) {
v1374 = rt_eq(p_op, "/"); }
let v1375 = v1374;
if (!v1375) {
v1375 = rt_eq(p_op, "%"); }
if (v1375) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1379 = g_parsingTemplate(p_t);
let v1380 = v1379;
if (v1380) {
let v1381 = rt_eq(p_a.m_kind, "Generic");
if (!v1381) {
v1381 = rt_eq(p_b.m_kind, "Generic"); }
v1380 = v1381; }
if (v1380) {
let v1383 = g_Expr("Generic", "");
return v1383;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1384 = g_floating(p_a.m_kind);
if (v1384) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1387 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1388 = g_cat("(", v1387, ")");
let v1389 = v1388;
let v1390 = g_precedence(p_op);
if ((v1390<=4n)) {
let v1392 = g_Expr("Bool", v1389);
return v1392;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1394 = g_cat("rt_f32(", v1389, ")");
v1389 = v1394;
}
let v1395 = g_storeTemp(p_t, p_a.m_kind, v1389);
return v1395;
}
let v1396 = rt_eq(p_op, "==");
if (!v1396) {
v1396 = rt_eq(p_op, "!="); }
if (v1396) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1399 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1399 = "!rt_eq(";
}
let v1401 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1402 = g_cat(v1399, v1401, ")");
let v1403 = g_Expr("Bool", v1402);
return v1403;
}
let v1404 = g_scalarInt(p_a.m_kind);
let v1405 = (!v1404);
if (v1405) {
v1405 = !rt_eq(p_a.m_kind, "Bool"); }
if (v1405) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1408 = g_scalarInt(p_a.m_kind);
if ((!v1408)) {
g_error(p_t, "expected integer operands");
}
}
let v1410 = g_precedence(p_op);
if ((v1410<=4n)) {
let v1412 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1413 = g_cat("(", v1412, ")");
let v1414 = g_Expr("Bool", v1413);
return v1414;
}
let v1415 = "add";
if (rt_eq(p_op, "-")) {
v1415 = "sub";
}
if (rt_eq(p_op, "*")) {
v1415 = "mul";
}
if (rt_eq(p_op, "/")) {
v1415 = "div";
}
if (rt_eq(p_op, "%")) {
v1415 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1421 = g_cat(p_a.m_kind, "_", v1415);
v1415 = v1421;
}
let v1422 = g_cat("rt_", v1415, "(");
let v1423 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1424 = g_cat(v1422, v1423, ")");
let v1425 = g_storeTemp(p_t, p_a.m_kind, v1424);
return v1425;
}
function g_expression(p_t, p_minRank) {
let v1428 = g_atom(p_t);
let v1429 = v1428;
while (true) {
let v1430 = g_peek(p_t);
let v1431 = rt_eq(v1430, ".");
if (!v1431) {
let v1432 = g_peek(p_t);
v1431 = rt_eq(v1432, "["); }
if (!(v1431)) break;
let v1434 = g_accept(p_t, "[");
if (v1434) {
g_same(p_t, "Ints", v1429.m_kind);
let v1436 = g_expression(p_t, 1n);
let v1437 = v1436;
g_same(p_t, "Int", v1437.m_kind);
g_requireToken(p_t, "]");
let v1438 = g_cat(v1429.m_code, ", ", v1437.m_code);
let v1439 = g_cat("rt_index(", v1438, ")");
let v1440 = g_storeTemp(p_t, "Int", v1439);
v1429 = v1440;
}
else {
g_requireToken(p_t, ".");
let v1442 = rt_lookup(p_t, "pos");
let v1443 = v1442;
let v1444 = g_identifier(p_t);
let v1445 = v1444;
let v1446 = rt_eq(v1445, "await");
if (v1446) {
let v1447 = g_isTask(v1429.m_kind);
let v1448 = v1447;
if (!v1448) {
let v1449 = g_parsingTemplate(p_t);
v1448 = v1449; }
v1446 = v1448; }
if (v1446) {
let v1451 = g_suspend(p_t, v1429);
v1429 = v1451;
}
else {
let v1452 = g_accept(p_t, "(");
if (v1452) {
let v1454 = g_cat(v1429.m_kind, "::", v1445);
let v1455 = g_call(p_t, v1454, v1429, v1443);
v1429 = v1455;
}
else {
let v1456 = g_parsingTemplate(p_t);
if (v1456) {
let v1458 = g_Expr("Generic", "");
v1429 = v1458;
}
else {
let v1460 = g_key("field", v1429.m_kind);
let v1461 = g_key(v1460, v1445);
let v1462 = rt_lookup(p_t, v1461);
let v1463 = v1462;
if (rt_eq(v1463, "")) {
let v1465 = rt_concat("unknown field ", v1445);
g_errorAt(p_t, v1443, v1465);
}
let v1466 = g_cat(v1429.m_code, ".m_", v1445);
let v1467 = g_Expr(v1463, v1466);
v1429 = v1467;
}
}
}
}
}
while (true) {
let v1468 = g_peek(p_t);
let v1469 = g_precedence(v1468);
if (!((v1469>=p_minRank))) break;
let v1471 = g_take(p_t);
let v1472 = v1471;
let v1473 = g_precedence(v1472);
let v1474 = v1473;
if ((v1474<=2n)) {
g_same(p_t, "Bool", v1429.m_kind);
let v1476 = g_storeTemp(p_t, "Bool", v1429.m_code);
let v1477 = v1476;
let v1478 = v1477.m_code;
if (rt_eq(v1472, "||")) {
let v1480 = rt_concat("!", v1478);
v1478 = v1480;
}
let v1481 = g_cat("if (", v1478, ") {");
g_emit(p_t, v1481);
let v1482 = g_saveRoots(p_t);
let v1483 = v1482;
let v1484 = rt_add(v1474, 1n);
let v1485 = g_expression(p_t, v1484);
let v1486 = v1485;
g_same(p_t, "Bool", v1486.m_kind);
let v1487 = g_native(p_t);
if (v1487) {
let v1489 = rt_concat(v1486.m_code, ";");
let v1490 = g_cat(v1477.m_code, " = ", v1489);
g_emit(p_t, v1490);
g_restoreRoots(p_t, v1483);
g_emit(p_t, "}");
}
else {
let v1492 = rt_concat(v1486.m_code, "; }");
let v1493 = g_cat(v1477.m_code, " = ", v1492);
g_emit(p_t, v1493);
}
v1429 = v1477;
}
else {
let v1495 = rt_add(v1474, 1n);
let v1496 = g_expression(p_t, v1495);
let v1497 = v1496;
let v1498 = g_combine(p_t, v1472, v1429, v1497);
v1429 = v1498;
}
}
return v1429;
}
function g_conditional(p_t) {
let v1501 = g_expression(p_t, 1n);
let v1502 = v1501;
g_same(p_t, "Bool", v1502.m_kind);
let v1503 = g_cat("if (", v1502.m_code, ") {");
g_emit(p_t, v1503);
let v1504 = g_block(p_t);
let v1505 = v1504;
g_emit(p_t, "}");
let v1506 = g_accept(p_t, "else");
if ((!v1506)) {
return false;
}
g_emit(p_t, "else {");
let v1508 = false;
let v1509 = g_accept(p_t, "if");
if (v1509) {
let v1511 = g_conditional(p_t);
v1508 = v1511;
}
else {
let v1513 = g_block(p_t);
v1508 = v1513;
}
g_emit(p_t, "}");
let v1514 = v1505;
if (v1514) {
v1514 = v1508; }
return v1514;
}
function g_matchArms(p_t) {
let v1517 = g_expression(p_t, 1n);
let v1518 = v1517;
let v1519 = g_storeTemp(p_t, v1518.m_kind, v1518.m_code);
let v1520 = v1519;
g_requireToken(p_t, "{");
let v1521 = rt_dictionary();
let v1522 = v1521;
let v1523 = true;
let v1524 = false;
let v1525 = true;
while (true) {
let v1526 = g_peek(p_t);
if (!(!rt_eq(v1526, "}"))) break;
if (v1524) {
g_error(p_t, "unreachable match arm");
}
let v1529 = "";
if ((!v1523)) {
v1529 = "else ";
}
let v1531 = rt_lookup(p_t, "scope");
let v1532 = v1531;
let v1533 = g_key("payload", v1520.m_kind);
let v1534 = rt_lookup(p_t, v1533);
let v1535 = v1534;
let v1536 = g_accept(p_t, "_");
if (v1536) {
v1524 = true;
let v1538 = rt_concat(v1529, "{");
g_emit(p_t, v1538);
}
else {
let v1539 = !rt_eq(v1535, "");
if (!v1539) {
let v1540 = g_parsingTemplate(p_t);
let v1541 = v1540;
if (v1541) {
let v1542 = g_peek(p_t);
let v1543 = rt_eq(v1542, "Ok");
if (!v1543) {
let v1544 = g_peek(p_t);
v1543 = rt_eq(v1544, "Err"); }
v1541 = v1543; }
v1539 = v1541; }
if (v1539) {
let v1546 = g_take(p_t);
let v1547 = v1546;
let v1548 = !rt_eq(v1547, "Ok");
if (v1548) {
v1548 = !rt_eq(v1547, "Err"); }
if (v1548) {
g_error(p_t, "expected Ok or Err");
}
let v1550 = rt_lookup(v1522, v1547);
if (!rt_eq(v1550, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1522, v1547, "yes");
g_requireToken(p_t, "(");
let v1552 = g_identifier(p_t);
let v1553 = v1552;
g_requireToken(p_t, ")");
let v1554 = g_fresh(p_t);
let v1555 = v1554;
let v1556 = g_key("parent", v1555);
rt_put(p_t, v1556, v1532);
rt_put(p_t, "scope", v1555);
let v1557 = rt_concat(v1520.m_code, ".ok");
let v1558 = v1557;
if (rt_eq(v1547, "Err")) {
let v1560 = rt_concat("!", v1558);
v1558 = v1560;
}
if (v1523) {
let v1562 = g_cat("if (", v1558, ") {");
g_emit(p_t, v1562);
}
else {
g_emit(p_t, "else {");
v1524 = true;
}
let v1564 = g_parsingTemplate(p_t);
if (v1564) {
let v1566 = g_fresh(p_t);
g_bind(p_t, v1553, "Generic", v1566, false);
}
else {
if (rt_eq(v1547, "Ok")) {
let v1568 = rt_concat(v1520.m_code, ".val");
g_bind(p_t, v1553, v1535, v1568, false);
}
else {
let v1570 = rt_concat(v1520.m_code, ".err");
g_bind(p_t, v1553, "Str", v1570, false);
}
}
}
else {
let v1572 = g_accept(p_t, "-");
let v1573 = v1572;
let v1574 = g_peek(p_t);
let v1575 = v1574;
let v1576 = rt_byteAt(v1575, 0n);
let v1577 = g_digit(v1576);
let v1578 = (!v1577);
if (v1578) {
let v1579 = rt_byteAt(v1575, 0n);
v1578 = (v1579!=34n); }
let v1580 = v1578;
if (v1580) {
v1580 = !rt_eq(v1575, "true"); }
let v1581 = v1580;
if (v1581) {
v1581 = !rt_eq(v1575, "false"); }
if (v1581) {
g_error(p_t, "expected literal or _");
}
let v1583 = g_key("floatKind", v1575);
let v1584 = rt_lookup(p_t, v1583);
if (!rt_eq(v1584, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v1586 = g_atom(p_t);
let v1587 = v1586;
let v1588 = v1575;
if (v1573) {
g_same(p_t, "Int", v1587.m_kind);
let v1590 = rt_concat("-", v1587.m_code);
let v1591 = g_Expr("Int", v1590);
v1587 = v1591;
if (!rt_eq(v1575, "0")) {
let v1593 = rt_concat("-", v1575);
v1588 = v1593;
}
}
let v1594 = rt_lookup(v1522, v1588);
if (!rt_eq(v1594, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1522, v1588, "yes");
let v1596 = g_combine(p_t, "==", v1520, v1587);
let v1597 = v1596;
let v1598 = rt_lookup(v1522, "true");
let v1599 = !rt_eq(v1598, "");
if (v1599) {
let v1600 = rt_lookup(v1522, "false");
v1599 = !rt_eq(v1600, ""); }
if (v1599) {
v1524 = true;
g_emit(p_t, "else {");
}
else {
let v1603 = rt_concat(v1529, "if (");
let v1604 = g_cat(v1603, v1597.m_code, ") {");
g_emit(p_t, v1604);
}
}
}
g_requireToken(p_t, "=>");
let v1605 = g_block(p_t);
if ((!v1605)) {
v1525 = false;
}
rt_put(p_t, "scope", v1532);
g_emit(p_t, "}");
v1523 = false;
let v1607 = g_peek(p_t);
if (!rt_eq(v1607, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1524)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v1610 = g_take(p_t);
return v1525;
}
function g_returnValue(p_t, p_value) {
let v1613 = g_inFrame(p_t);
if (v1613) {
if (!rt_eq(p_value, "")) {
let v1616 = rt_lookup(p_t, "return");
let v1617 = g_typename(v1616);
let v1618 = g_cat("*(", v1617, " *)self->value = ");
let v1619 = g_cat(v1618, p_value, ";");
g_emit(p_t, v1619);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v1623 = g_cat("return ", p_value, ";");
g_emit(p_t, v1623);
}
}
}
function g_statement(p_t) {
let v1626 = "";
let v1627 = g_peek(p_t);
if (!rt_eq(v1627, "return")) {
let v1629 = g_saveRoots(p_t);
v1626 = v1629;
}
let v1630 = g_accept(p_t, "match");
if (v1630) {
let v1632 = g_matchArms(p_t);
let v1633 = v1632;
g_restoreRoots(p_t, v1626);
return v1633;
}
let v1634 = g_accept(p_t, "if");
if (v1634) {
let v1636 = g_conditional(p_t);
let v1637 = v1636;
g_restoreRoots(p_t, v1626);
return v1637;
}
let v1638 = g_accept(p_t, "while");
if (v1638) {
g_emit(p_t, "while (true) {");
let v1640 = g_native(p_t);
if (v1640) {
g_emit(p_t, "rt_collect();");
}
let v1642 = g_expression(p_t, 1n);
let v1643 = v1642;
g_same(p_t, "Bool", v1643.m_kind);
g_restoreRoots(p_t, v1626);
let v1644 = g_cat("if (!(", v1643.m_code, ")) break;");
g_emit(p_t, v1644);
let v1645 = g_block(p_t);
g_restoreRoots(p_t, v1626);
g_emit(p_t, "}");
return false;
}
let v1646 = g_accept(p_t, "return");
if (v1646) {
let v1648 = rt_lookup(p_t, "return");
let v1649 = v1648;
let v1650 = g_peek(p_t);
if (rt_eq(v1650, ";")) {
g_same(p_t, v1649, "Unit");
g_returnValue(p_t, "");
}
else {
let v1653 = g_expression(p_t, 1n);
let v1654 = v1653;
if (rt_eq(v1654.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v1649, v1654.m_kind);
g_returnValue(p_t, v1654.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v1656 = g_peek(p_t);
let v1657 = rt_eq(v1656, "var");
if (!v1657) {
let v1658 = g_peek(p_t);
v1657 = rt_eq(v1658, "let"); }
if (v1657) {
let v1660 = g_take(p_t);
let v1661 = rt_eq(v1660, "var");
let v1662 = g_identifier(p_t);
let v1663 = v1662;
let v1664 = "";
let v1665 = g_accept(p_t, ":");
if (v1665) {
let v1667 = g_kindOf(p_t);
v1664 = v1667;
}
g_requireToken(p_t, "=");
let v1668 = g_expression(p_t, 1n);
let v1669 = v1668;
let v1670 = g_accept(p_t, "?");
if (v1670) {
let v1672 = rt_lookup(p_t, "return");
let v1673 = v1672;
let v1674 = g_key("payload", v1669.m_kind);
let v1675 = rt_lookup(p_t, v1674);
let v1676 = v1675;
let v1677 = g_parsingTemplate(p_t);
if (v1677) {
let v1679 = g_Expr("Generic", "");
v1669 = v1679;
}
else {
let v1681 = rt_eq(v1676, "");
if (!v1681) {
let v1682 = g_key("payload", v1673);
let v1683 = rt_lookup(p_t, v1682);
v1681 = rt_eq(v1683, ""); }
if (v1681) {
g_error(p_t, "? needs a Result value and return type");
}
let v1685 = rt_concat(v1669.m_code, ".err");
let v1686 = g_variant(p_t, v1673, false, v1685);
let v1687 = v1686;
let v1688 = g_cat("if (!", v1669.m_code, ".ok) {");
g_emit(p_t, v1688);
g_returnValue(p_t, v1687);
g_emit(p_t, "}");
let v1689 = rt_concat(v1669.m_code, ".val");
let v1690 = g_Expr(v1676, v1689);
v1669 = v1690;
}
}
if (!rt_eq(v1664, "")) {
g_same(p_t, v1664, v1669.m_kind);
}
let v1692 = g_fresh(p_t);
let v1693 = g_localSlot(p_t, v1669.m_kind, v1692);
let v1694 = v1693;
g_bind(p_t, v1663, v1669.m_kind, v1694, v1661);
let v1695 = g_declaration(p_t, v1669.m_kind, v1694);
let v1696 = rt_concat(v1669.m_code, ";");
let v1697 = g_cat(v1695, " = ", v1696);
g_emit(p_t, v1697);
g_restoreRoots(p_t, v1626);
g_root(p_t, v1669.m_kind, v1694);
}
else {
let v1699 = rt_lookup(p_t, "pos");
let v1700 = rt_number(v1699);
let v1701 = rt_add(v1700, 1n);
let v1702 = rt_digits(v1701);
let v1703 = rt_lookup(p_t, v1702);
let v1704 = v1703;
let v1705 = rt_eq(v1704, "=");
if (!v1705) {
v1705 = rt_eq(v1704, "+="); }
let v1706 = v1705;
if (!v1706) {
v1706 = rt_eq(v1704, "-="); }
let v1707 = v1706;
if (!v1707) {
v1707 = rt_eq(v1704, "*="); }
if (v1707) {
let v1709 = rt_lookup(p_t, "pos");
let v1710 = v1709;
let v1711 = g_identifier(p_t);
let v1712 = g_variable(p_t, v1711, v1710);
let v1713 = v1712;
let v1714 = g_key("mut", v1713.m_code);
let v1715 = rt_lookup(p_t, v1714);
if (rt_eq(v1715, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v1717 = g_take(p_t);
let v1718 = v1717;
let v1719 = g_expression(p_t, 1n);
let v1720 = v1719;
g_same(p_t, v1713.m_kind, v1720.m_kind);
if (!rt_eq(v1718, "=")) {
let v1722 = rt_cut(v1718, 0n, 1n);
let v1723 = g_combine(p_t, v1722, v1713, v1720);
v1720 = v1723;
}
let v1724 = rt_concat(v1720.m_code, ";");
let v1725 = g_cat(v1713.m_code, " = ", v1724);
g_emit(p_t, v1725);
}
else {
let v1727 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v1626);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v1730 = rt_lookup(p_t, "scope");
let v1731 = v1730;
let v1732 = g_fresh(p_t);
let v1733 = v1732;
let v1734 = g_key("parent", v1733);
rt_put(p_t, v1734, v1731);
rt_put(p_t, "scope", v1733);
let v1735 = false;
while (true) {
let v1736 = g_peek(p_t);
if (!(!rt_eq(v1736, "}"))) break;
if (v1735) {
g_error(p_t, "unreachable statement");
}
let v1739 = g_statement(p_t);
v1735 = v1739;
}
let v1740 = g_take(p_t);
rt_put(p_t, "scope", v1731);
return v1735;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v1743 = rt_lookup(p_t, "return");
let v1744 = v1743;
let v1745 = "0";
let v1746 = "NULL";
if (!rt_eq(v1744, "Unit")) {
let v1748 = g_typename(v1744);
let v1749 = g_cat("sizeof(", v1748, ")");
v1745 = v1749;
let v1750 = g_managed(v1744);
if (v1750) {
let v1752 = g_typename(v1744);
let v1753 = rt_concat("rt_trace_", v1752);
v1746 = v1753;
}
}
let v1754 = rt_lookup(p_t, "slots");
let v1755 = g_cat("typedef struct { ", v1754, "} ");
let v1756 = g_cat(v1755, p_frameType, ";");
g_declareType(p_t, v1756);
let v1757 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v1758 = v1757;
let v1759 = rt_lookup(p_t, "traces");
let v1760 = g_cat(p_frameType, " *v = p; (void)v; ", v1759);
let v1761 = v1760;
let v1762 = g_cat(v1758, v1761, "}");
g_declareType(p_t, v1762);
let v1763 = g_key("header", p_name);
let v1764 = rt_lookup(p_t, v1763);
let v1765 = rt_concat(v1764, " {");
g_emit(p_t, v1765);
let v1766 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v1767 = v1766;
let v1768 = g_cat("sizeof(", p_frameType, "), trace_");
let v1769 = g_cat(v1768, p_frameType, ", ");
let v1770 = v1769;
let v1771 = rt_concat(v1746, ");");
let v1772 = g_cat(v1745, ", ", v1771);
let v1773 = g_cat(v1767, v1770, v1772);
g_emit(p_t, v1773);
let v1774 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v1774);
let v1775 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v1775);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
let v1778 = g_key("body", p_name);
let v1779 = rt_lookup(p_t, v1778);
rt_put(p_t, "pos", v1779);
let v1780 = g_key("space", p_name);
let v1781 = rt_lookup(p_t, v1780);
rt_put(p_t, "currentSpace", v1781);
let v1782 = g_key("generic", p_name);
let v1783 = rt_lookup(p_t, v1782);
let v1784 = v1783;
if (!rt_eq(v1784, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v1784);
rt_put(p_t, "concrete", "Generic");
}
else {
let v1787 = g_key("substitution", p_name);
let v1788 = rt_lookup(p_t, v1787);
rt_put(p_t, "typeVar", v1788);
let v1789 = g_key("actual", p_name);
let v1790 = rt_lookup(p_t, v1789);
rt_put(p_t, "concrete", v1790);
}
let v1791 = g_key("fn", p_name);
let v1792 = rt_lookup(p_t, v1791);
let v1793 = v1792;
rt_put(p_t, "return", v1793);
let v1794 = g_fresh(p_t);
rt_put(p_t, "scope", v1794);
let v1795 = 0n;
let v1796 = g_key("param", p_name);
let v1797 = v1796;
let v1798 = g_key("async", p_name);
let v1799 = rt_lookup(p_t, v1798);
let v1800 = v1799;
rt_put(p_t, "suspends", v1800);
let v1801 = g_key("symbol", p_name);
let v1802 = rt_lookup(p_t, v1801);
let v1803 = rt_concat("Frame_", v1802);
let v1804 = v1803;
let v1805 = g_key("symbol", p_name);
let v1806 = rt_lookup(p_t, v1805);
let v1807 = rt_concat("resume_", v1806);
let v1808 = v1807;
let v1809 = g_inFrame(p_t);
if (v1809) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v1811 = g_cat("static void ", v1808, "(Future self) {");
g_emit(p_t, v1811);
let v1812 = rt_concat(v1804, " *f = self->frame; (void)f;");
g_emit(p_t, v1812);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v1814 = g_key("header", p_name);
let v1815 = rt_lookup(p_t, v1814);
let v1816 = rt_concat(v1815, " {");
g_emit(p_t, v1816);
if (!rt_eq(v1800, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v1818 = g_native(p_t);
if (v1818) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v1820 = rt_digits(v1795);
let v1821 = g_key(v1797, v1820);
let v1822 = rt_lookup(p_t, v1821);
if (!(!rt_eq(v1822, ""))) break;
let v1824 = rt_digits(v1795);
let v1825 = g_key(v1797, v1824);
let v1826 = rt_lookup(p_t, v1825);
let v1827 = v1826;
let v1828 = g_parameterKind(p_t, p_name, v1795);
let v1829 = v1828;
let v1830 = rt_concat("p_", v1827);
let v1831 = v1830;
let v1832 = g_localSlot(p_t, v1829, v1831);
let v1833 = v1832;
let v1834 = g_inFrame(p_t);
if (v1834) {
let v1836 = rt_lookup(p_t, "initSlots");
let v1837 = g_cat(v1833, " = ", v1831);
let v1838 = g_cat(v1836, v1837, "; ");
rt_put(p_t, "initSlots", v1838);
}
g_bind(p_t, v1827, v1829, v1833, false);
g_root(p_t, v1829, v1833);
let v1839 = rt_add(v1795, 1n);
v1795 = v1839;
}
let v1840 = g_native(p_t);
if (v1840) {
g_emit(p_t, "rt_collect();");
}
let v1842 = g_block(p_t);
let v1843 = v1842;
let v1844 = !rt_eq(v1793, "Unit");
if (v1844) {
v1844 = (!v1843); }
if (v1844) {
let v1846 = rt_concat("missing return in ", p_name);
g_error(p_t, v1846);
}
if ((!v1843)) {
let v1848 = g_inFrame(p_t);
if (v1848) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v1851 = g_inFrame(p_t);
if (v1851) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v1800, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v1854 = g_inFrame(p_t);
let v1855 = v1854;
if (v1855) {
let v1856 = g_parsingTemplate(p_t);
v1855 = (!v1856); }
if (v1855) {
g_taskConstructor(p_t, p_name, v1804, v1808);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v1860 = rt_concat(p_name, "Host");
let v1861 = rt_lookup(p_t, v1860);
if (rt_eq(v1861, "")) {
return "";
}
let v1863 = g_cat("selfhost/", p_name, p_suffix);
let v1864 = rt_resource(v1863);
let v1865 = rt_concat("\n", v1864);
return v1865;
}
function g_extensions(p_t, p_suffix) {
let v1868 = g_extension(p_t, "streams", p_suffix);
let v1869 = g_extension(p_t, "sqlite", p_suffix);
let v1870 = g_extension(p_t, "network", p_suffix);
let v1871 = g_cat(v1868, v1869, v1870);
let v1872 = v1871;
let v1873 = g_extension(p_t, "server", p_suffix);
let v1874 = v1873;
if (!rt_eq(v1874, "")) {
let v1876 = rt_concat("selfhost/channels", p_suffix);
let v1877 = rt_resource(v1876);
let v1878 = g_cat(v1874, "\n", v1877);
v1874 = v1878;
}
let v1879 = g_extension(p_t, "download", p_suffix);
let v1880 = rt_concat(v1872, v1879);
let v1881 = g_extension(p_t, "scheduler", p_suffix);
let v1882 = g_cat(v1880, v1874, v1881);
return v1882;
}
function g_compile(p_file, p_mode, p_css) {
let v1885 = rt_dictionary();
let v1886 = v1885;
rt_put(v1886, "counter", "0");
let v1887 = rt_eq(p_mode, "--web");
let v1888 = rt_eq(p_mode, "--c");
if (!v1888) {
v1888 = rt_eq(p_mode, "--native"); }
let v1889 = v1888;
if (v1889) {
rt_put(v1886, "native", "yes");
}
if (v1887) {
rt_put(v1886, "web", "yes");
}
rt_put(v1886, "nextToken", "5");
let v1892 = rt_readText(p_file);
g_lex(v1886, p_file, v1892);
let v1893 = g_peek(v1886);
let v1894 = v1893;
let v1895 = !rt_eq(v1894, "");
if (v1895) {
v1895 = !rt_eq(v1894, "async"); }
let v1896 = v1895;
if (v1896) {
v1896 = !rt_eq(v1894, "fn"); }
let v1897 = v1896;
if (v1897) {
v1897 = !rt_eq(v1894, "mod"); }
let v1898 = v1897;
if (v1898) {
v1898 = !rt_eq(v1894, "struct"); }
let v1899 = v1898;
if (v1899) {
v1899 = !rt_eq(v1894, "interface"); }
let v1900 = v1899;
if (v1900) {
v1900 = !rt_eq(v1894, "impl"); }
if (v1900) {
rt_put(v1886, "0", "fn");
rt_put(v1886, "1", "main");
rt_put(v1886, "2", "(");
rt_put(v1886, "3", ")");
rt_put(v1886, "4", "{");
let v1902 = rt_lookup(v1886, "nextToken");
let v1903 = v1902;
let v1904 = rt_number(v1903);
let v1905 = rt_sub(v1904, 1n);
let v1906 = rt_digits(v1905);
let v1907 = v1906;
rt_put(v1886, v1907, "}");
let v1908 = rt_concat("@", v1903);
let v1909 = rt_concat("@", v1907);
let v1910 = rt_lookup(v1886, v1909);
rt_put(v1886, v1908, v1910);
let v1911 = rt_number(v1903);
let v1912 = rt_add(v1911, 1n);
let v1913 = rt_digits(v1912);
rt_put(v1886, "nextToken", v1913);
rt_put(v1886, "pos", "0");
}
g_library(v1886);
let v1914 = g_scan(v1886, p_file, "", 0n, false);
let v1915 = v1914;
let v1916 = g_standardLibrary(v1886, v1915);
let v1917 = v1916;
let v1918 = rt_lookup(v1886, "fn:main");
let v1919 = !rt_eq(v1918, "Unit");
if (!v1919) {
let v1920 = rt_lookup(v1886, "params:main");
v1919 = !rt_eq(v1920, ""); }
if (v1919) {
g_error(v1886, "expected fn main()");
}
let v1922 = 0n;
let v1923 = rt_digits(v1917);
rt_put(v1886, "count", v1923);
while (true) {
let v1924 = rt_lookup(v1886, "count");
let v1925 = rt_number(v1924);
if (!((v1922<v1925))) break;
let v1927 = rt_digits(v1922);
let v1928 = g_key("function", v1927);
let v1929 = rt_lookup(v1886, v1928);
let v1930 = v1929;
g_body(v1886, v1930);
let v1931 = rt_add(v1922, 1n);
v1922 = v1931;
}
let v1932 = "g_main();";
let v1933 = rt_lookup(v1886, "schedulerHost");
if (!rt_eq(v1933, "")) {
let v1935 = rt_concat(v1932, " rt_dispatch();");
v1932 = v1935;
}
if (v1889) {
let v1937 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v1932, " return 0; }");
g_emit(v1886, v1937);
let v1938 = rt_lookup(v1886, "types");
let v1939 = rt_lookup(v1886, "prototypes");
let v1940 = rt_concat(v1938, v1939);
let v1941 = v1940;
let v1942 = rt_resource("selfhost/runtime.c");
let v1943 = v1942;
let v1944 = rt_lookup(v1886, "io");
if (rt_eq(v1944, "yes")) {
let v1946 = rt_resource("selfhost/io.c");
let v1947 = g_cat(v1943, "\n", v1946);
v1943 = v1947;
}
let v1948 = rt_lookup(v1886, "serverHost");
if (!rt_eq(v1948, "")) {
let v1950 = rt_concat("#define GRAN_SERVER 1\n", v1943);
v1943 = v1950;
}
let v1951 = g_extensions(v1886, ".c");
let v1952 = rt_concat(v1943, v1951);
let v1953 = rt_finish(v1886);
let v1954 = rt_concat(v1941, v1953);
let v1955 = g_cat(v1952, "\n", v1954);
return v1955;
}
let v1956 = rt_resource("granlang/core.js");
let v1957 = rt_resource("selfhost/values.js");
let v1958 = g_cat(v1956, "\n", v1957);
let v1959 = v1958;
if (v1887) {
let v1961 = "";
if (!rt_eq(p_css, "")) {
let v1963 = rt_readText(p_css);
v1961 = v1963;
}
let v1964 = rt_lookup(v1886, "fn:update");
let v1965 = !rt_eq(v1964, "Unit");
if (!v1965) {
let v1966 = rt_lookup(v1886, "params:update");
v1965 = !rt_eq(v1966, "Str:Str:"); }
if (v1965) {
g_error(v1886, "web target requires fn update(action: String, value: String)");
}
let v1968 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v1969 = g_cat(v1968, v1961, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v1970 = v1969;
let v1971 = rt_resource("granlang/browser.js");
let v1972 = g_cat(v1959, "\n", v1971);
let v1973 = v1972;
let v1974 = g_cat(v1970, v1973, "\n");
let v1975 = rt_finish(v1886);
let v1976 = g_cat(v1974, v1975, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v1976;
}
let v1977 = rt_concat("reset(); ", v1932);
g_emit(v1886, v1977);
let v1978 = rt_resource("selfhost/node.js");
let v1979 = v1978;
let v1980 = rt_lookup(v1886, "io");
if (rt_eq(v1980, "yes")) {
let v1982 = rt_resource("selfhost/io.js");
let v1983 = g_cat(v1979, "\n", v1982);
v1979 = v1983;
}
let v1984 = g_cat("\"use strict\";\n", v1959, "\n");
let v1985 = g_extensions(v1886, ".js");
let v1986 = rt_concat(v1979, v1985);
let v1987 = rt_finish(v1886);
let v1988 = rt_concat("\n", v1987);
let v1989 = g_cat(v1984, v1986, v1988);
return v1989;
}
function g_main() {
let v1992 = rt_argument(1n);
let v1993 = v1992;
if (rt_eq(v1993, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v1995 = rt_eq(v1993, "--help");
if (!v1995) {
v1995 = rt_eq(v1993, ""); }
if (v1995) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v1997 = !rt_eq(v1993, "build");
if (v1997) {
v1997 = !rt_eq(v1993, "check"); }
let v1998 = v1997;
if (v1998) {
v1998 = !rt_eq(v1993, "run"); }
if (v1998) {
rt_fail("expected build, check or run (use --help)");
}
let v2000 = "--js";
let v2001 = "";
let v2002 = "";
let v2003 = "";
let v2004 = 2n;
while (true) {
let v2005 = rt_argument(v2004);
if (!(!rt_eq(v2005, ""))) break;
let v2007 = rt_argument(v2004);
let v2008 = v2007;
let v2009 = rt_eq(v2008, "--web");
if (!v2009) {
v2009 = rt_eq(v2008, "--js"); }
let v2010 = v2009;
if (!v2010) {
v2010 = rt_eq(v2008, "--native"); }
let v2011 = v2010;
if (!v2011) {
v2011 = rt_eq(v2008, "--c"); }
if (v2011) {
v2000 = v2008;
}
else {
if (rt_eq(v2008, "-o")) {
let v2014 = rt_add(v2004, 1n);
v2004 = v2014;
let v2015 = rt_argument(v2004);
v2002 = v2015;
if (rt_eq(v2002, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2008, "--css")) {
let v2018 = rt_add(v2004, 1n);
v2004 = v2018;
let v2019 = rt_argument(v2004);
v2003 = v2019;
if (rt_eq(v2003, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2021 = rt_eq(v2001, "");
if (v2021) {
let v2022 = rt_byteAt(v2008, 0n);
v2021 = (v2022!=45n); }
if (v2021) {
v2001 = v2008;
}
else {
let v2025 = rt_concat("unexpected argument ", v2008);
rt_fail(v2025);
}
}
}
}
let v2026 = rt_add(v2004, 1n);
v2004 = v2026;
}
if (rt_eq(v2001, "")) {
rt_fail("missing source path");
}
let v2028 = !rt_eq(v2003, "");
if (v2028) {
v2028 = !rt_eq(v2000, "--web"); }
if (v2028) {
rt_fail("--css needs --web");
}
let v2030 = rt_eq(v1993, "build");
if (v2030) {
v2030 = rt_eq(v2002, ""); }
if (v2030) {
rt_fail("build requires -o OUTPUT");
}
let v2032 = !rt_eq(v1993, "build");
if (v2032) {
v2032 = !rt_eq(v2002, ""); }
if (v2032) {
rt_fail("-o requires build");
}
let v2034 = rt_eq(v1993, "run");
if (v2034) {
v2034 = !rt_eq(v2000, "--js"); }
if (v2034) {
rt_fail("run uses JS, use build for other targets");
}
let v2036 = g_compile(v2001, v2000, v2003);
let v2037 = v2036;
if (rt_eq(v1993, "check")) {
return;
}
if (rt_eq(v1993, "run")) {
rt_executeJS(v2037);
return;
}
if (rt_eq(v2000, "--native")) {
rt_linkNative(v2002, v2037);
}
else {
rt_saveText(v2002, v2037);
}
}
reset(); g_main();
