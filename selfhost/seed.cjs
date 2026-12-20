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
let v571 = g_standard(p_t, "redis", p_start, true);
let v572 = v571;
let v573 = g_standard(p_t, "channel", v572, true);
v572 = v573;
let v574 = g_standard(p_t, "parallel", v572, true);
v572 = v574;
let v575 = g_standard(p_t, "desktop", v572, true);
v572 = v575;
let v576 = g_standard(p_t, "async_io", v572, true);
v572 = v576;
let v577 = g_standard(p_t, "ws", v572, true);
v572 = v577;
let v578 = g_standard(p_t, "http_stream", v572, true);
v572 = v578;
let v579 = g_standard(p_t, "server", v572, true);
v572 = v579;
let v580 = g_standard(p_t, "network", v572, true);
v572 = v580;
let v581 = g_standard(p_t, "sqlite", v572, true);
v572 = v581;
let v582 = g_standard(p_t, "streams", v572, true);
v572 = v582;
let v583 = g_standard(p_t, "json", v572, false);
v572 = v583;
let v584 = g_standard(p_t, "csv", v572, false);
v572 = v584;
let v585 = g_standard(p_t, "http", v572, true);
v572 = v585;
let v586 = g_standard(p_t, "files", v572, true);
v572 = v586;
let v587 = g_standard(p_t, "console", v572, true);
v572 = v587;
let v588 = g_standard(p_t, "lists", v572, false);
v572 = v588;
let v589 = g_standard(p_t, "numbers", v572, false);
v572 = v589;
let v590 = g_standard(p_t, "algorithms", v572, false);
v572 = v590;
let v591 = g_standard(p_t, "structures", v572, false);
v572 = v591;
let v592 = g_standard(p_t, "graphs", v572, false);
v572 = v592;
let v593 = g_standard(p_t, "strings", v572, false);
return v593;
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
let v596 = rt_lookup(p_t, "web");
if (rt_eq(v596, "yes")) {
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
let v601 = g_key("struct", p_name);
let v602 = rt_lookup(p_t, v601);
let v603 = !rt_eq(v602, "");
if (!v603) {
let v604 = g_key("enum", p_name);
let v605 = rt_lookup(p_t, v604);
v603 = !rt_eq(v605, ""); }
let v606 = v603;
if (!v606) {
let v607 = g_key("module", p_name);
let v608 = rt_lookup(p_t, v607);
v606 = !rt_eq(v608, ""); }
if (v606) {
g_error(p_t, "duplicate type name");
}
let v610 = rt_eq(p_name, "Option");
if (!v610) {
v610 = rt_eq(p_name, "IntFn"); }
let v611 = v610;
if (!v611) {
v611 = rt_eq(p_name, "Some"); }
let v612 = v611;
if (!v612) {
v612 = rt_eq(p_name, "None"); }
let v613 = v612;
if (!v613) {
let v614 = rt_bytes(p_name);
let v615 = (v614>=4n);
if (v615) {
let v616 = rt_cut(p_name, 0n, 4n);
let v617 = rt_eq(v616, "Vec_");
if (!v617) {
let v618 = rt_cut(p_name, 0n, 4n);
v617 = rt_eq(v618, "Opt_"); }
v615 = v617; }
v613 = v615; }
if (v613) {
g_error(p_t, "reserved type name");
}
let v620 = rt_eq(p_name, "Task");
if (!v620) {
let v621 = g_isTask(p_name);
v620 = v621; }
let v622 = v620;
if (!v622) {
v622 = rt_eq(p_name, "Generic"); }
let v623 = v622;
if (!v623) {
v623 = rt_eq(p_name, "Result"); }
let v624 = v623;
if (!v624) {
v624 = rt_eq(p_name, "Ok"); }
let v625 = v624;
if (!v625) {
v625 = rt_eq(p_name, "Err"); }
let v626 = v625;
if (!v626) {
let v627 = rt_bytes(p_name);
let v628 = (v627>=4n);
if (v628) {
let v629 = rt_cut(p_name, 0n, 4n);
v628 = rt_eq(v629, "Res_"); }
v626 = v628; }
let v630 = v626;
if (!v630) {
let v631 = g_floating(p_name);
v630 = v631; }
let v632 = v630;
if (!v632) {
v632 = rt_eq(p_name, "Float"); }
let v633 = v632;
if (!v633) {
let v634 = g_scalarInt(p_name);
v633 = v634; }
let v635 = v633;
if (!v635) {
v635 = rt_eq(p_name, "Ints"); }
let v636 = v635;
if (!v636) {
v636 = rt_eq(p_name, "List"); }
let v637 = v636;
if (!v637) {
v637 = rt_eq(p_name, "Str"); }
let v638 = v637;
if (!v638) {
v638 = rt_eq(p_name, "Bool"); }
let v639 = v638;
if (!v639) {
v639 = rt_eq(p_name, "Table"); }
let v640 = v639;
if (!v640) {
v640 = rt_eq(p_name, "Text"); }
let v641 = v640;
if (!v641) {
v641 = rt_eq(p_name, "String"); }
let v642 = v641;
if (!v642) {
v642 = rt_eq(p_name, "Unit"); }
if (v642) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v646 = g_identifier(p_t);
let v647 = v646;
g_typeNameAvailable(p_t, v647);
g_requireToken(p_t, "{");
let v648 = 0n;
let v649 = true;
while (true) {
let v650 = v649;
if (v650) {
let v651 = g_peek(p_t);
v650 = !rt_eq(v651, "}"); }
if (!(v650)) break;
let v653 = g_identifier(p_t);
let v654 = g_cat(v647, "::", v653);
let v655 = g_key("case", v654);
let v656 = v655;
let v657 = rt_hasKey(p_t, v656);
if (v657) {
g_error(p_t, "duplicate enum variant");
}
let v659 = rt_digits(v648);
rt_put(p_t, v656, v659);
let v660 = rt_add(v648, 1n);
v648 = v660;
let v661 = g_accept(p_t, ",");
v649 = v661;
}
g_requireToken(p_t, "}");
if ((v648==0n)) {
g_error(p_t, "empty enum");
}
let v663 = g_key("enum", v647);
let v664 = rt_digits(v648);
rt_put(p_t, v663, v664);
let v665 = g_native(p_t);
if (v665) {
let v667 = g_typename(v647);
let v668 = g_cat("typedef Int ", v667, ";");
g_declareType(p_t, v668);
g_tracer(p_t, v647, "");
}
}
function g_record(p_t) {
let v671 = g_identifier(p_t);
let v672 = v671;
g_typeNameAvailable(p_t, v672);
g_requireToken(p_t, "{");
let v673 = "";
let v674 = "";
let v675 = "";
let v676 = "";
let v677 = true;
while (true) {
let v678 = v677;
if (v678) {
let v679 = g_peek(p_t);
v678 = !rt_eq(v679, "}"); }
if (!(v678)) break;
let v681 = g_identifier(p_t);
let v682 = v681;
g_requireToken(p_t, ":");
let v683 = g_kindOf(p_t);
let v684 = v683;
let v685 = g_key("field", v672);
let v686 = g_key(v685, v682);
let v687 = v686;
let v688 = rt_lookup(p_t, v687);
if (!rt_eq(v688, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v687, v684);
let v690 = g_cat(v673, v684, ":");
v673 = v690;
let v691 = rt_concat("m_", v682);
let v692 = g_declaration(p_t, v684, v691);
let v693 = g_cat(v674, v692, "; ");
v674 = v693;
let v694 = g_native(p_t);
if (v694) {
let v696 = rt_concat("m_", v682);
let v697 = g_traceField(v684, v696);
let v698 = rt_concat(v675, v697);
v675 = v698;
}
if (!rt_eq(v676, "")) {
let v700 = rt_concat(v676, ",");
v676 = v700;
}
let v701 = g_cat(v676, "m_", v682);
v676 = v701;
let v702 = g_accept(p_t, ",");
v677 = v702;
}
g_requireToken(p_t, "}");
if (rt_eq(v673, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v672, v672, v673);
let v704 = g_key("struct", v672);
rt_put(p_t, v704, "yes");
let v705 = g_native(p_t);
if (v705) {
let v707 = g_cat("typedef struct { ", v674, "} R_");
let v708 = g_cat(v707, v672, ";");
g_declareType(p_t, v708);
g_tracer(p_t, v672, v675);
}
else {
let v710 = g_cat("function g_", v672, "(");
let v711 = g_cat("){return {", v676, "};}");
let v712 = g_cat(v710, v676, v711);
g_emit(p_t, v712);
}
}
function g_signature(p_t, p_name) {
let v715 = g_key("fn", p_name);
let v716 = rt_lookup(p_t, v715);
if (!rt_eq(v716, "")) {
let v718 = rt_concat("duplicate function ", p_name);
g_error(p_t, v718);
}
g_requireToken(p_t, "(");
let v719 = "";
let v720 = "";
let v721 = 0n;
let v722 = g_accept(p_t, ")");
if ((!v722)) {
let v724 = true;
while (true) {
if (!(v724)) break;
let v726 = g_identifier(p_t);
let v727 = v726;
let v728 = g_key("parameter", p_name);
let v729 = g_key(v728, v727);
let v730 = v729;
let v731 = rt_lookup(p_t, v730);
if (!rt_eq(v731, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v733 = g_kindOf(p_t);
let v734 = v733;
rt_put(p_t, v730, v734);
let v735 = g_key("param", p_name);
let v736 = rt_digits(v721);
let v737 = g_key(v735, v736);
rt_put(p_t, v737, v727);
let v738 = rt_add(v721, 1n);
v721 = v738;
let v739 = g_cat(v719, v734, ":");
v719 = v739;
if (!rt_eq(v720, "")) {
let v741 = rt_concat(v720, ", ");
v720 = v741;
}
let v742 = g_native(p_t);
if (v742) {
let v744 = g_typename(v734);
let v745 = g_cat(v720, v744, " ");
v720 = v745;
}
let v746 = g_cat(v720, "p_", v727);
v720 = v746;
let v747 = g_accept(p_t, ",");
v724 = v747;
}
g_requireToken(p_t, ")");
}
let v748 = "Unit";
let v749 = g_accept(p_t, "->");
if (v749) {
let v751 = g_kindOf(p_t);
v748 = v751;
}
g_registerFn(p_t, p_name, v748, v719);
let v752 = g_key("arity", p_name);
let v753 = rt_digits(v721);
rt_put(p_t, v752, v753);
let v754 = "function";
let v755 = g_native(p_t);
if (v755) {
let v757 = g_typename(v748);
v754 = v757;
let v758 = g_key("async", p_name);
let v759 = rt_lookup(p_t, v758);
if (!rt_eq(v759, "")) {
v754 = "Future";
}
if (rt_eq(v720, "")) {
v720 = "void";
}
}
let v762 = g_key("symbol", p_name);
let v763 = rt_lookup(p_t, v762);
let v764 = g_cat(v754, " ", v763);
let v765 = rt_concat(v720, ")");
let v766 = g_cat(v764, "(", v765);
return v766;
}
function g_sibling(p_file, p_name) {
let v769 = rt_bytes(p_file);
let v770 = v769;
while (true) {
let v771 = (v770>0n);
if (v771) {
let v772 = rt_sub(v770, 1n);
let v773 = rt_byteAt(p_file, v772);
v771 = (v773!=47n); }
let v774 = v771;
if (v774) {
let v775 = rt_sub(v770, 1n);
let v776 = rt_byteAt(p_file, v775);
v774 = (v776!=92n); }
if (!(v774)) break;
let v778 = rt_sub(v770, 1n);
v770 = v778;
}
let v779 = rt_cut(p_file, 0n, v770);
let v780 = g_cat(v779, p_name, ".gran");
return v780;
}
function g_interfaceDecl(p_t) {
let v783 = g_identifier(p_t);
let v784 = v783;
let v785 = g_key("interface", v784);
let v786 = v785;
let v787 = rt_lookup(p_t, v786);
if (!rt_eq(v787, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v789 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v790 = g_accept(p_t, "}");
if (!((!v790))) break;
g_requireToken(p_t, "fn");
let v792 = g_identifier(p_t);
let v793 = v792;
let v794 = g_key(v786, v793);
let v795 = v794;
let v796 = g_signature(p_t, v795);
let v797 = g_key("param", v795);
let v798 = g_key(v797, "0");
let v799 = rt_lookup(p_t, v798);
let v800 = !rt_eq(v799, "self");
if (!v800) {
let v801 = g_key("parameter", v795);
let v802 = g_key(v801, "self");
let v803 = rt_lookup(p_t, v802);
v800 = !rt_eq(v803, "Generic"); }
if (v800) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v805 = rt_digits(v789);
let v806 = g_key(v786, v805);
rt_put(p_t, v806, v793);
let v807 = rt_add(v789, 1n);
v789 = v807;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v789==0n)) {
g_error(p_t, "empty interface");
}
let v809 = rt_digits(v789);
rt_put(p_t, v786, v809);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v815 = g_key("param", p_name);
let v816 = rt_digits(p_i);
let v817 = g_key(v815, v816);
let v818 = rt_lookup(p_t, v817);
let v819 = v818;
let v820 = g_key("parameter", p_name);
let v821 = g_key(v820, v819);
let v822 = rt_lookup(p_t, v821);
return v822;
}
function g_implementation(p_t, p_file, p_index) {
let v825 = g_identifier(p_t);
let v826 = v825;
let v827 = g_key("interface", v826);
let v828 = v827;
let v829 = rt_lookup(p_t, v828);
if (rt_eq(v829, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v831 = g_identifier(p_t);
let v832 = v831;
let v833 = g_key("struct", v832);
let v834 = rt_lookup(p_t, v833);
if (rt_eq(v834, "")) {
g_error(p_t, "impl requires a record");
}
let v836 = g_key("impl", v826);
let v837 = g_key(v836, v832);
let v838 = v837;
let v839 = rt_lookup(p_t, v838);
if (!rt_eq(v839, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v841 = rt_concat(v832, "::");
let v842 = v841;
g_requireToken(p_t, "{");
let v843 = g_scan(p_t, p_file, v842, p_index, true);
let v844 = v843;
g_requireToken(p_t, "}");
let v845 = rt_lookup(p_t, v828);
let v846 = rt_number(v845);
let v847 = v846;
let v848 = rt_sub(v844, p_index);
if ((v848!=v847)) {
g_error(p_t, "wrong method count");
}
let v850 = rt_dictionary();
let v851 = v850;
let v852 = p_index;
while (true) {
if (!((v852<v844))) break;
let v854 = rt_digits(v852);
let v855 = g_key("function", v854);
let v856 = rt_lookup(p_t, v855);
let v857 = v856;
rt_put(v851, v857, "yes");
let v858 = rt_add(v852, 1n);
v852 = v858;
}
let v859 = 0n;
while (true) {
if (!((v859<v847))) break;
let v861 = rt_digits(v859);
let v862 = g_key(v828, v861);
let v863 = rt_lookup(p_t, v862);
let v864 = v863;
let v865 = g_key(v828, v864);
let v866 = v865;
let v867 = rt_concat(v842, v864);
let v868 = v867;
let v869 = rt_lookup(v851, v868);
if (rt_eq(v869, "")) {
let v871 = rt_concat("missing interface method ", v868);
g_error(p_t, v871);
}
let v872 = g_key("generic", v868);
let v873 = rt_lookup(p_t, v872);
if (!rt_eq(v873, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v875 = g_key("arity", v866);
let v876 = rt_lookup(p_t, v875);
let v877 = v876;
let v878 = g_key("arity", v868);
let v879 = rt_lookup(p_t, v878);
if (!rt_eq(v879, v877)) {
let v881 = rt_concat("wrong parameter count for ", v868);
g_error(p_t, v881);
}
let v882 = 0n;
while (true) {
let v883 = rt_number(v877);
if (!((v882<v883))) break;
let v885 = g_parameterKind(p_t, v866, v882);
let v886 = g_concreteSelf(v885, v832);
let v887 = g_parameterKind(p_t, v868, v882);
g_same(p_t, v886, v887);
let v888 = rt_add(v882, 1n);
v882 = v888;
}
let v889 = g_key("fn", v866);
let v890 = rt_lookup(p_t, v889);
let v891 = g_concreteSelf(v890, v832);
let v892 = g_key("fn", v868);
let v893 = rt_lookup(p_t, v892);
g_same(p_t, v891, v893);
let v894 = rt_add(v859, 1n);
v859 = v894;
}
rt_put(p_t, v838, "yes");
return v844;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v897 = p_index;
while (true) {
let v898 = g_peek(p_t);
let v899 = !rt_eq(v898, "");
if (v899) {
let v900 = p_inlineBody;
if (v900) {
let v901 = g_peek(p_t);
v900 = rt_eq(v901, "}"); }
v899 = (!v900); }
if (!(v899)) break;
let v903 = rt_eq(p_space, "");
if (v903) {
let v904 = g_accept(p_t, "interface");
v903 = v904; }
if (v903) {
g_interfaceDecl(p_t);
}
else {
let v906 = rt_eq(p_space, "");
if (v906) {
let v907 = g_accept(p_t, "impl");
v906 = v907; }
if (v906) {
let v909 = g_implementation(p_t, p_file, v897);
v897 = v909;
}
else {
let v910 = g_accept(p_t, "mod");
if (v910) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v913 = g_identifier(p_t);
let v914 = v913;
let v915 = g_key("module", v914);
let v916 = rt_lookup(p_t, v915);
if (!rt_eq(v916, "")) {
g_error(p_t, "duplicate module");
}
let v918 = g_key("module", v914);
rt_put(p_t, v918, "yes");
let v919 = rt_concat(v914, "::");
let v920 = v919;
let v921 = g_accept(p_t, ";");
if (v921) {
let v923 = rt_lookup(p_t, "pos");
let v924 = v923;
let v925 = g_sibling(p_file, v914);
let v926 = v925;
if (rt_eq(p_file, v926)) {
g_error(p_t, "cannot import current file");
}
let v928 = rt_readText(v926);
g_lex(p_t, v926, v928);
let v929 = g_scan(p_t, v926, v920, v897, false);
v897 = v929;
rt_put(p_t, "pos", v924);
}
else {
g_requireToken(p_t, "{");
let v931 = g_scan(p_t, p_file, v920, v897, true);
v897 = v931;
g_requireToken(p_t, "}");
}
}
else {
let v932 = rt_eq(p_space, "");
if (v932) {
let v933 = g_accept(p_t, "enum");
v932 = v933; }
if (v932) {
g_enumeration(p_t);
}
else {
let v935 = g_accept(p_t, "struct");
if (v935) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v939 = g_accept(p_t, "async");
let v940 = v939;
g_requireToken(p_t, "fn");
let v941 = g_identifier(p_t);
let v942 = rt_concat(p_space, v941);
let v943 = v942;
if (v940) {
let v945 = rt_lookup(p_t, "web");
if (rt_eq(v945, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v947 = g_key("async", v943);
rt_put(p_t, v947, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v948 = rt_eq(v943, "Some");
if (!v948) {
v948 = rt_eq(v943, "None"); }
let v949 = v948;
if (!v949) {
v949 = rt_eq(v943, "print"); }
let v950 = v949;
if (!v950) {
v950 = rt_eq(v943, "Ok"); }
let v951 = v950;
if (!v951) {
v951 = rt_eq(v943, "Err"); }
if (v951) {
g_error(p_t, "reserved function name");
}
let v953 = rt_digits(v897);
let v954 = rt_concat("module_fn_", v953);
let v955 = v954;
if (rt_eq(p_space, "")) {
let v957 = rt_concat("g_", v943);
v955 = v957;
}
let v958 = g_key("symbol", v943);
rt_put(p_t, v958, v955);
let v959 = g_key("space", v943);
rt_put(p_t, v959, p_space);
let v960 = g_accept(p_t, "<");
let v961 = v960;
if (v961) {
let v963 = g_identifier(p_t);
let v964 = v963;
rt_put(p_t, "typeVar", v964);
rt_put(p_t, "concrete", "Generic");
let v965 = g_key("generic", v943);
rt_put(p_t, v965, v964);
let v966 = g_accept(p_t, ":");
if (v966) {
let v968 = g_identifier(p_t);
let v969 = v968;
let v970 = g_key("interface", v969);
let v971 = rt_lookup(p_t, v970);
if (rt_eq(v971, "")) {
g_error(p_t, "unknown interface bound");
}
let v973 = g_key("constraint", v943);
rt_put(p_t, v973, v969);
}
g_requireToken(p_t, ">");
let v974 = g_key("template", v943);
let v975 = rt_lookup(p_t, "pos");
rt_put(p_t, v974, v975);
}
let v976 = g_signature(p_t, v943);
let v977 = v976;
rt_put(p_t, "typeVar", "");
if (v961) {
let v979 = g_key("param", v943);
let v980 = g_key(v979, "0");
let v981 = rt_lookup(p_t, v980);
let v982 = v981;
let v983 = g_key("parameter", v943);
let v984 = g_key(v983, v982);
let v985 = rt_lookup(p_t, v984);
if (!rt_eq(v985, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v987 = rt_digits(v897);
let v988 = g_key("function", v987);
rt_put(p_t, v988, v943);
let v989 = g_key("header", v943);
rt_put(p_t, v989, v977);
let v990 = g_key("body", v943);
let v991 = rt_lookup(p_t, "pos");
rt_put(p_t, v990, v991);
let v992 = g_native(p_t);
let v993 = v992;
if (v993) {
v993 = (!v961); }
if (v993) {
let v995 = rt_lookup(p_t, "prototypes");
let v996 = g_cat(v995, v977, ";\n");
rt_put(p_t, "prototypes", v996);
}
let v997 = rt_add(v897, 1n);
v897 = v997;
g_requireToken(p_t, "{");
let v998 = 1n;
while (true) {
if (!((v998>0n))) break;
let v1000 = g_take(p_t);
let v1001 = v1000;
if (rt_eq(v1001, "{")) {
let v1003 = rt_add(v998, 1n);
v998 = v1003;
}
if (rt_eq(v1001, "}")) {
let v1005 = rt_sub(v998, 1n);
v998 = v1005;
}
}
}
}
}
}
}
}
return v897;
}
function g_fresh(p_t) {
let v1008 = rt_lookup(p_t, "counter");
let v1009 = rt_number(v1008);
let v1010 = rt_add(v1009, 1n);
let v1011 = rt_digits(v1010);
let v1012 = v1011;
rt_put(p_t, "counter", v1012);
let v1013 = rt_concat("v", v1012);
return v1013;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1016 = rt_lookup(p_t, "scope");
let v1017 = g_key(v1016, p_name);
let v1018 = v1017;
let v1019 = rt_lookup(p_t, v1018);
if (!rt_eq(v1019, "")) {
let v1021 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1021);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1018, p_code);
let v1023 = g_key("kind", p_code);
rt_put(p_t, v1023, p_k);
if (p_mutable) {
let v1025 = g_key("mut", p_code);
rt_put(p_t, v1025, "yes");
}
}
function g_findBinding(p_t, p_name) {
let v1028 = rt_lookup(p_t, "scope");
let v1029 = v1028;
while (true) {
if (!(!rt_eq(v1029, ""))) break;
let v1031 = g_key(v1029, p_name);
let v1032 = rt_lookup(p_t, v1031);
let v1033 = v1032;
if (!rt_eq(v1033, "")) {
return v1033;
}
let v1035 = g_key("parent", v1029);
let v1036 = rt_lookup(p_t, v1035);
v1029 = v1036;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v1039 = g_findBinding(p_t, p_name);
let v1040 = v1039;
if (rt_eq(v1040, "")) {
let v1042 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v1042);
}
let v1043 = g_key("kind", v1040);
let v1044 = rt_lookup(p_t, v1043);
let v1045 = v1044;
let v1046 = rt_lookup(p_t, "lambda");
let v1047 = !rt_eq(v1046, "");
if (v1047) {
v1047 = !rt_eq(v1040, "arg"); }
if (v1047) {
g_same(p_t, "Int", v1045);
let v1049 = rt_lookup(p_t, "captureCount");
let v1050 = v1049;
let v1051 = rt_lookup(p_t, "captures");
let v1052 = g_cat(v1051, ",", v1040);
rt_put(p_t, "captures", v1052);
let v1053 = rt_number(v1050);
let v1054 = rt_add(v1053, 1n);
let v1055 = rt_digits(v1054);
rt_put(p_t, "captureCount", v1055);
let v1056 = g_cat("env[", v1050, "]");
let v1057 = g_Expr(v1045, v1056);
return v1057;
}
let v1058 = g_Expr(v1045, v1040);
return v1058;
}
function g_storeTemp(p_t, p_k, p_code) {
let v1061 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1061, "")) {
let v1063 = g_Expr(p_k, p_code);
return v1063;
}
if (rt_eq(p_k, "Unit")) {
let v1065 = rt_concat(p_code, ";");
g_emit(p_t, v1065);
let v1066 = g_Expr("Unit", "");
return v1066;
}
let v1067 = g_fresh(p_t);
let v1068 = g_localSlot(p_t, p_k, v1067);
let v1069 = v1068;
let v1070 = g_declaration(p_t, p_k, v1069);
let v1071 = rt_concat(p_code, ";");
let v1072 = g_cat(v1070, " = ", v1071);
g_emit(p_t, v1072);
g_root(p_t, p_k, v1069);
let v1073 = g_Expr(p_k, v1069);
return v1073;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v1076 = g_native(p_t);
if (v1076) {
let v1078 = g_typename(p_k);
let v1079 = g_cat("(", v1078, "){");
let v1080 = v1079;
if (p_ok) {
let v1082 = rt_concat(v1080, ".ok=true,.val=");
let v1083 = g_cat(v1082, p_value, "}");
return v1083;
}
let v1084 = rt_concat(v1080, ".ok=false,.err=");
let v1085 = g_cat(v1084, p_value, "}");
return v1085;
}
if (p_ok) {
let v1087 = g_cat("({ok:true,val:", p_value, "})");
return v1087;
}
let v1088 = g_cat("({ok:false,err:", p_value, "})");
return v1088;
}
function g_specialize(p_t, p_name, p_k) {
let v1091 = g_key("generic", p_name);
let v1092 = rt_lookup(p_t, v1091);
let v1093 = v1092;
if (rt_eq(v1093, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v1096 = g_key("constraint", p_name);
let v1097 = rt_lookup(p_t, v1096);
let v1098 = v1097;
let v1099 = !rt_eq(v1098, "");
if (v1099) {
let v1100 = g_key("impl", v1098);
let v1101 = g_key(v1100, p_k);
let v1102 = rt_lookup(p_t, v1101);
v1099 = rt_eq(v1102, ""); }
if (v1099) {
let v1104 = g_cat(p_k, " does not implement ", v1098);
g_error(p_t, v1104);
}
let v1105 = g_key(p_name, p_k);
let v1106 = v1105;
let v1107 = g_key("fn", v1106);
let v1108 = rt_lookup(p_t, v1107);
if (!rt_eq(v1108, "")) {
return v1106;
}
let v1110 = rt_lookup(p_t, "count");
let v1111 = v1110;
let v1112 = rt_lookup(p_t, "pos");
let v1113 = v1112;
let v1114 = rt_lookup(p_t, "typeVar");
let v1115 = v1114;
let v1116 = rt_lookup(p_t, "concrete");
let v1117 = v1116;
rt_put(p_t, "typeVar", v1093);
rt_put(p_t, "concrete", p_k);
let v1118 = g_key("template", p_name);
let v1119 = rt_lookup(p_t, v1118);
rt_put(p_t, "pos", v1119);
let v1120 = g_key("symbol", v1106);
let v1121 = rt_concat("instance_", v1111);
rt_put(p_t, v1120, v1121);
let v1122 = g_key("async", v1106);
let v1123 = g_key("async", p_name);
let v1124 = rt_lookup(p_t, v1123);
rt_put(p_t, v1122, v1124);
let v1125 = g_signature(p_t, v1106);
let v1126 = v1125;
let v1127 = g_key("function", v1111);
rt_put(p_t, v1127, v1106);
let v1128 = g_key("header", v1106);
rt_put(p_t, v1128, v1126);
let v1129 = g_key("body", v1106);
let v1130 = rt_lookup(p_t, "pos");
rt_put(p_t, v1129, v1130);
let v1131 = g_key("space", v1106);
let v1132 = g_key("space", p_name);
let v1133 = rt_lookup(p_t, v1132);
rt_put(p_t, v1131, v1133);
let v1134 = g_key("substitution", v1106);
rt_put(p_t, v1134, v1093);
let v1135 = g_key("actual", v1106);
rt_put(p_t, v1135, p_k);
let v1136 = rt_number(v1111);
let v1137 = rt_add(v1136, 1n);
let v1138 = rt_digits(v1137);
rt_put(p_t, "count", v1138);
let v1139 = g_native(p_t);
if (v1139) {
let v1141 = rt_lookup(p_t, "prototypes");
let v1142 = g_cat(v1141, v1126, ";\n");
rt_put(p_t, "prototypes", v1142);
}
rt_put(p_t, "typeVar", v1115);
rt_put(p_t, "concrete", v1117);
rt_put(p_t, "pos", v1113);
return v1106;
}
function g_showTypes(p_types) {
let v1145 = rt_dictionary();
let v1146 = v1145;
let v1147 = 0n;
let v1148 = 0n;
while (true) {
let v1149 = rt_bytes(p_types);
if (!((v1148<v1149))) break;
let v1151 = rt_byteAt(p_types, v1148);
if ((v1151==58n)) {
if ((v1147!=0n)) {
rt_pushText(v1146, ", ");
}
let v1154 = rt_cut(p_types, v1147, v1148);
rt_pushText(v1146, v1154);
let v1155 = rt_add(v1148, 1n);
v1147 = v1155;
}
let v1156 = rt_add(v1148, 1n);
v1148 = v1156;
}
let v1157 = rt_finish(v1146);
let v1158 = g_cat("(", v1157, ")");
return v1158;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1161 = "";
let v1162 = "";
let v1163 = p_receiver.m_kind;
if (!rt_eq(v1163, "")) {
let v1165 = rt_concat(v1163, ":");
v1161 = v1165;
v1162 = p_receiver.m_code;
}
let v1166 = "";
let v1167 = g_accept(p_t, ")");
if ((!v1167)) {
let v1169 = true;
while (true) {
if (!(v1169)) break;
let v1171 = g_expression(p_t, 1n);
let v1172 = v1171;
if (!rt_eq(v1163, "")) {
v1166 = v1172.m_code;
}
if (rt_eq(v1172.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1163, "")) {
v1163 = v1172.m_kind;
}
if (!rt_eq(v1162, "")) {
let v1177 = rt_concat(v1162, ", ");
v1162 = v1177;
}
let v1178 = rt_concat(v1162, v1172.m_code);
v1162 = v1178;
let v1179 = g_cat(v1161, v1172.m_kind, ":");
v1161 = v1179;
let v1180 = g_accept(p_t, ",");
v1169 = v1180;
}
g_requireToken(p_t, ")");
}
let v1181 = g_parsingTemplate(p_t);
if (v1181) {
let v1183 = g_Expr("Generic", "");
return v1183;
}
let v1184 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1184, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v1186 = g_findBinding(p_t, p_original);
let v1187 = v1186;
let v1188 = !rt_eq(v1187, "");
if (v1188) {
let v1189 = g_key("kind", v1187);
let v1190 = rt_lookup(p_t, v1189);
v1188 = rt_eq(v1190, "IntFn"); }
if (v1188) {
g_same(p_t, "Int:", v1161);
let v1192 = g_cat("rt_apply(", v1187, ", ");
let v1193 = g_cat(v1192, v1162, ")");
let v1194 = g_storeTemp(p_t, "Int", v1193);
return v1194;
}
if (rt_eq(p_original, "Some")) {
let v1196 = rt_eq(v1163, "");
if (!v1196) {
let v1197 = rt_concat(v1163, ":");
v1196 = !rt_eq(v1161, v1197); }
if (v1196) {
g_error(p_t, "Some expects one value");
}
let v1199 = g_optionKind(p_t, v1163);
let v1200 = v1199;
let v1201 = g_variant(p_t, v1200, true, v1162);
let v1202 = g_storeTemp(p_t, v1200, v1201);
return v1202;
}
let v1203 = g_key("element", v1163);
let v1204 = rt_lookup(p_t, v1203);
let v1205 = v1204;
let v1206 = !rt_eq(v1205, "");
if (v1206) {
let v1207 = rt_eq(p_original, "len");
if (!v1207) {
v1207 = rt_eq(p_original, "append"); }
let v1208 = v1207;
if (!v1208) {
v1208 = rt_eq(p_original, "index"); }
v1206 = v1208; }
if (v1206) {
if (rt_eq(p_original, "len")) {
let v1211 = rt_concat(v1163, ":");
g_same(p_t, v1211, v1161);
let v1212 = g_native(p_t);
if (v1212) {
let v1214 = rt_concat(v1162, ".size");
let v1215 = g_Expr("Int", v1214);
return v1215;
}
let v1216 = g_cat("rt_len(", v1162, ")");
let v1217 = g_storeTemp(p_t, "Int", v1216);
return v1217;
}
if (rt_eq(p_original, "index")) {
let v1219 = rt_concat(v1163, ":Int:");
g_same(p_t, v1219, v1161);
let v1220 = g_vectorIndex(p_t, v1205, v1162);
return v1220;
}
let v1221 = rt_concat(v1205, ":");
let v1222 = g_cat(v1163, ":", v1221);
g_same(p_t, v1222, v1161);
let v1223 = g_native(p_t);
if ((!v1223)) {
let v1225 = g_cat("rt_append(", v1162, ")");
let v1226 = g_storeTemp(p_t, v1163, v1225);
return v1226;
}
let v1227 = rt_bytes(v1162);
let v1228 = rt_bytes(v1166);
let v1229 = rt_sub(v1227, v1228);
let v1230 = rt_sub(v1229, 2n);
let v1231 = rt_cut(v1162, 0n, v1230);
let v1232 = v1231;
let v1233 = g_typename(v1205);
let v1234 = g_cat("(", v1233, "[]){");
let v1235 = v1234;
let v1236 = g_cat("rt_extend(", v1232, ", ");
let v1237 = rt_concat(v1166, "})");
let v1238 = g_cat(v1236, v1235, v1237);
let v1239 = g_storeTemp(p_t, v1163, v1238);
return v1239;
}
let v1240 = g_specialize(p_t, p_original, v1163);
let v1241 = v1240;
let v1242 = rt_eq(v1241, "Ok");
if (!v1242) {
v1242 = rt_eq(v1241, "Err"); }
if (v1242) {
let v1244 = rt_lookup(p_t, "return");
let v1245 = v1244;
let v1246 = g_key("payload", v1245);
let v1247 = rt_lookup(p_t, v1246);
let v1248 = v1247;
if (rt_eq(v1248, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1241, "Ok")) {
let v1251 = rt_concat(v1248, ":");
g_same(p_t, v1251, v1161);
}
else {
g_same(p_t, "Str:", v1161);
}
let v1253 = g_variant(p_t, v1245, rt_eq(v1241, "Ok"), v1162);
let v1254 = g_storeTemp(p_t, v1245, v1253);
return v1254;
}
if (rt_eq(v1241, "print")) {
let v1256 = !rt_eq(v1161, "F32:");
if (v1256) {
v1256 = !rt_eq(v1161, "F64:"); }
let v1257 = v1256;
if (v1257) {
v1257 = !rt_eq(v1161, "Int:"); }
let v1258 = v1257;
if (v1258) {
v1258 = !rt_eq(v1161, "UInt:"); }
let v1259 = v1258;
if (v1259) {
v1259 = !rt_eq(v1161, "Byte:"); }
let v1260 = v1259;
if (v1260) {
v1260 = !rt_eq(v1161, "Str:"); }
let v1261 = v1260;
if (v1261) {
v1261 = !rt_eq(v1161, "Bool:"); }
if (v1261) {
g_error(p_t, "print expects one scalar");
}
let v1263 = "rt_printStr";
if (rt_eq(v1161, "Int:")) {
v1263 = "rt_printInt";
}
let v1265 = rt_eq(v1161, "UInt:");
if (!v1265) {
v1265 = rt_eq(v1161, "Byte:"); }
if (v1265) {
v1263 = "rt_printUInt";
}
if (rt_eq(v1161, "Bool:")) {
v1263 = "rt_printBool";
}
if (rt_eq(v1161, "F32:")) {
v1263 = "rt_printF32";
}
if (rt_eq(v1161, "F64:")) {
v1263 = "rt_printF64";
}
let v1270 = rt_concat(v1162, ")");
let v1271 = g_cat(v1263, "(", v1270);
let v1272 = g_storeTemp(p_t, "Unit", v1271);
return v1272;
}
let v1273 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1273, "")) {
let v1275 = rt_eq(v1241, "tasks::sleep");
if (!v1275) {
v1275 = rt_eq(v1241, "tasks::yield_now"); }
if (v1275) {
let v1277 = "rt_taskYield";
if (rt_eq(v1241, "tasks::sleep")) {
g_same(p_t, "Int:", v1161);
v1277 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1161);
}
let v1280 = g_taskKind(p_t, "Unit");
let v1281 = rt_concat(v1162, ")");
let v1282 = g_cat(v1277, "(", v1281);
let v1283 = g_storeTemp(p_t, v1280, v1282);
return v1283;
}
let v1284 = rt_eq(v1241, "tasks::cancel");
if (!v1284) {
v1284 = rt_eq(v1241, "tasks::cancelled"); }
if (v1284) {
g_same(p_t, "Task_Unit:", v1161);
if (rt_eq(v1241, "tasks::cancel")) {
let v1287 = g_cat("rt_taskCancel(", v1162, ")");
let v1288 = g_storeTemp(p_t, "Bool", v1287);
return v1288;
}
let v1289 = g_cat("rt_taskCancelled(", v1162, ")");
let v1290 = g_storeTemp(p_t, "Bool", v1289);
return v1290;
}
if (rt_eq(v1241, "tasks::ready")) {
let v1292 = g_isTask(v1163);
let v1293 = (!v1292);
if (!v1293) {
let v1294 = rt_concat(v1163, ":");
v1293 = !rt_eq(v1161, v1294); }
if (v1293) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1296 = g_cat("rt_taskReady(", v1162, ")");
let v1297 = g_storeTemp(p_t, "Bool", v1296);
return v1297;
}
}
let v1298 = g_key("fn", v1241);
let v1299 = rt_lookup(p_t, v1298);
let v1300 = v1299;
if (rt_eq(v1300, "")) {
let v1302 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1302);
}
let v1303 = g_key("async", v1241);
let v1304 = rt_lookup(p_t, v1303);
if (!rt_eq(v1304, "")) {
let v1306 = g_taskKind(p_t, v1300);
v1300 = v1306;
}
let v1307 = g_key("params", v1241);
let v1308 = rt_lookup(p_t, v1307);
let v1309 = v1308;
if (!rt_eq(v1309, v1161)) {
let v1311 = g_showTypes(v1309);
let v1312 = rt_concat("expected ", v1311);
let v1313 = g_showTypes(v1161);
let v1314 = g_cat(v1312, ", got ", v1313);
g_errorAt(p_t, p_token, v1314);
}
let v1315 = g_key("symbol", v1241);
let v1316 = rt_lookup(p_t, v1315);
let v1317 = v1316;
if (rt_eq(v1317, "")) {
let v1319 = rt_concat("g_", v1241);
v1317 = v1319;
}
let v1320 = g_key("builtin", v1241);
let v1321 = rt_lookup(p_t, v1320);
if (!rt_eq(v1321, "")) {
let v1323 = rt_bytes(v1241);
let v1324 = (v1323>=4n);
if (v1324) {
let v1325 = rt_cut(v1241, 0n, 4n);
v1324 = rt_eq(v1325, "host"); }
if (v1324) {
rt_put(p_t, "io", "yes");
let v1327 = rt_eq(v1241, "hostListen");
if (!v1327) {
v1327 = rt_eq(v1241, "hostPoll"); }
let v1328 = v1327;
if (!v1328) {
v1328 = rt_eq(v1241, "hostReply"); }
let v1329 = v1328;
if (!v1329) {
v1329 = rt_eq(v1241, "hostStop"); }
let v1330 = v1329;
if (!v1330) {
v1330 = rt_eq(v1241, "hostChannel"); }
if (v1330) {
rt_put(p_t, "serverHost", "yes");
}
let v1332 = rt_eq(v1241, "hostLaunch");
if (!v1332) {
v1332 = rt_eq(v1241, "hostJob"); }
let v1333 = v1332;
if (!v1333) {
v1333 = rt_eq(v1241, "hostSleep"); }
if (v1333) {
rt_put(p_t, "networkHost", "yes");
}
if (rt_eq(v1241, "hostRedis")) {
rt_put(p_t, "redisHost", "yes");
}
if (rt_eq(v1241, "hostParallel")) {
rt_put(p_t, "parallelHost", "yes");
}
let v1337 = rt_eq(v1241, "hostDownload");
if (!v1337) {
v1337 = rt_eq(v1241, "hostReceive"); }
if (v1337) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1241, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1340 = rt_eq(v1241, "hostStream");
if (!v1340) {
v1340 = rt_eq(v1241, "hostChunk"); }
let v1341 = v1340;
if (!v1341) {
v1341 = rt_eq(v1241, "hostSend"); }
if (v1341) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1343 = rt_concat("rt_", v1241);
v1317 = v1343;
let v1344 = rt_bytes(v1241);
let v1345 = (v1344>4n);
if (v1345) {
let v1346 = rt_cut(v1241, 0n, 4n);
v1345 = rt_eq(v1346, "ui::"); }
if (v1345) {
let v1348 = rt_bytes(v1241);
let v1349 = rt_cut(v1241, 4n, v1348);
let v1350 = rt_concat("ui.", v1349);
v1317 = v1350;
}
}
let v1351 = g_native(p_t);
let v1352 = v1351;
if (v1352) {
let v1353 = g_key("struct", v1241);
let v1354 = rt_lookup(p_t, v1353);
v1352 = !rt_eq(v1354, ""); }
if (v1352) {
let v1356 = g_cat("(R_", v1241, "){");
let v1357 = g_cat(v1356, v1162, "}");
let v1358 = g_storeTemp(p_t, v1300, v1357);
return v1358;
}
let v1359 = rt_concat(v1162, ")");
let v1360 = g_cat(v1317, "(", v1359);
let v1361 = g_storeTemp(p_t, v1300, v1360);
return v1361;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v1364 = g_native(p_t);
if ((!v1364)) {
let v1366 = g_cat("rt_index(", p_values, ")");
let v1367 = g_storeTemp(p_t, p_elem, v1366);
return v1367;
}
let v1368 = g_typename(p_elem);
let v1369 = g_cat("*(", v1368, " *)rt_element(");
let v1370 = g_cat(v1369, p_values, ")");
let v1371 = g_storeTemp(p_t, p_elem, v1370);
return v1371;
}
function g_listLiteral(p_t) {
let v1374 = rt_lookup(p_t, "hint");
let v1375 = g_key("element", v1374);
let v1376 = rt_lookup(p_t, v1375);
let v1377 = v1376;
rt_put(p_t, "hint", "");
let v1378 = "";
let v1379 = 0n;
let v1380 = true;
while (true) {
let v1381 = v1380;
if (v1381) {
let v1382 = g_peek(p_t);
v1381 = !rt_eq(v1382, "]"); }
if (!(v1381)) break;
let v1384 = g_expression(p_t, 1n);
let v1385 = v1384;
if (rt_eq(v1377, "")) {
v1377 = v1385.m_kind;
}
g_same(p_t, v1377, v1385.m_kind);
if ((v1379>0n)) {
let v1388 = rt_concat(v1378, ", ");
v1378 = v1388;
}
let v1389 = rt_concat(v1378, v1385.m_code);
v1378 = v1389;
let v1390 = rt_add(v1379, 1n);
v1379 = v1390;
let v1391 = g_accept(p_t, ",");
v1380 = v1391;
}
g_requireToken(p_t, "]");
if (rt_eq(v1377, "")) {
v1377 = "Int";
}
let v1393 = g_listKind(p_t, v1377);
let v1394 = v1393;
let v1395 = g_native(p_t);
if ((!v1395)) {
let v1397 = g_cat("[", v1378, "]");
let v1398 = g_storeTemp(p_t, v1394, v1397);
return v1398;
}
if (!rt_eq(v1377, "Int")) {
let v1400 = "NULL";
let v1401 = g_managed(v1377);
if (v1401) {
let v1403 = g_typename(v1377);
let v1404 = rt_concat("rt_trace_", v1403);
v1400 = v1404;
}
let v1405 = "NULL";
if ((v1379>0n)) {
let v1407 = g_typename(v1377);
let v1408 = g_cat("(", v1407, "[]){");
let v1409 = g_cat(v1408, v1378, "}");
v1405 = v1409;
}
let v1410 = g_typename(v1377);
let v1411 = g_cat("sizeof(", v1410, "), ");
let v1412 = v1411;
let v1413 = rt_digits(v1379);
let v1414 = g_cat(v1413, ", ", v1412);
let v1415 = g_cat(v1405, ", ", v1414);
let v1416 = v1415;
let v1417 = rt_concat(v1400, ")");
let v1418 = g_cat("rt_vector(", v1416, v1417);
let v1419 = g_storeTemp(p_t, v1394, v1418);
return v1419;
}
if ((v1379==0n)) {
let v1421 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1421;
}
let v1422 = g_cat("rt_list((Int[]){", v1378, "}, ");
let v1423 = v1422;
let v1424 = rt_digits(v1379);
let v1425 = g_cat(v1423, v1424, ")");
let v1426 = g_storeTemp(p_t, "Ints", v1425);
return v1426;
}
function g_quoteToken(p_t, p_word) {
let v1429 = g_native(p_t);
let v1430 = v1429;
let v1431 = rt_lookup(p_t, "web");
let v1432 = rt_eq(v1431, "yes");
let v1433 = (!v1430);
if (v1433) {
v1433 = (!v1432); }
if (v1433) {
return p_word;
}
let v1435 = rt_dictionary();
let v1436 = v1435;
let v1437 = 0n;
let v1438 = 0n;
while (true) {
let v1439 = rt_bytes(p_word);
if (!((v1438<v1439))) break;
let v1441 = rt_byteAt(p_word, v1438);
let v1442 = v1441;
let v1443 = v1430;
if (v1443) {
v1443 = (v1442==63n); }
let v1444 = v1443;
if (!v1444) {
let v1445 = v1432;
if (v1445) {
v1445 = (v1442==60n); }
v1444 = v1445; }
if (v1444) {
let v1447 = rt_cut(p_word, v1437, v1438);
rt_pushText(v1436, v1447);
if (v1430) {
rt_pushText(v1436, "\\?");
}
else {
rt_pushText(v1436, "\\x3c");
}
let v1450 = rt_add(v1438, 1n);
v1437 = v1450;
}
let v1451 = rt_add(v1438, 1n);
v1438 = v1451;
}
let v1452 = rt_cut(p_word, v1437, v1438);
rt_pushText(v1436, v1452);
let v1453 = rt_finish(v1436);
return v1453;
}
function g_suspend(p_t, p_job) {
let v1456 = rt_lookup(p_t, "suspends");
if (rt_eq(v1456, "")) {
g_error(p_t, "await requires async fn");
}
let v1458 = g_parsingTemplate(p_t);
if (v1458) {
let v1460 = g_Expr("Generic", "");
return v1460;
}
let v1461 = g_key("joined", p_job.m_kind);
let v1462 = rt_lookup(p_t, v1461);
let v1463 = v1462;
if (rt_eq(v1463, "")) {
g_error(p_t, "await expects a Task");
}
let v1465 = g_native(p_t);
if ((!v1465)) {
let v1467 = g_cat("(yield ", p_job.m_code, ")");
let v1468 = g_storeTemp(p_t, v1463, v1467);
return v1468;
}
let v1469 = rt_lookup(p_t, "counter");
let v1470 = rt_number(v1469);
let v1471 = rt_add(v1470, 1n);
let v1472 = rt_digits(v1471);
let v1473 = v1472;
rt_put(p_t, "counter", v1473);
let v1474 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1474);
let v1475 = g_cat("self->pc = ", v1473, "; return; case ");
let v1476 = g_cat(v1475, v1473, ":;");
g_emit(p_t, v1476);
let v1477 = g_Expr("Unit", "");
let v1478 = v1477;
if (!rt_eq(v1463, "Unit")) {
let v1480 = g_typename(v1463);
let v1481 = g_cat("*(", v1480, " *)self->wait->value");
let v1482 = g_storeTemp(p_t, v1463, v1481);
v1478 = v1482;
}
g_emit(p_t, "self->wait = NULL;");
return v1478;
}
function g_closure(p_t) {
let v1485 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1485, "")) {
g_error(p_t, "nested closure");
}
let v1487 = g_identifier(p_t);
let v1488 = v1487;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v1489 = g_fresh(p_t);
let v1490 = v1489;
let v1491 = rt_lookup(p_t, "scope");
let v1492 = v1491;
let v1493 = g_key("parent", v1490);
rt_put(p_t, v1493, v1492);
rt_put(p_t, "scope", v1490);
g_bind(p_t, v1488, "Int", "arg", false);
rt_put(p_t, "lambda", v1490);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v1494 = g_expression(p_t, 1n);
let v1495 = v1494;
g_same(p_t, "Int", v1495.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v1492);
let v1496 = rt_lookup(p_t, "captures");
let v1497 = v1496;
let v1498 = g_native(p_t);
if ((!v1498)) {
let v1500 = g_cat("((env)=>arg=>", v1495.m_code, ")([");
let v1501 = v1500;
let v1502 = g_cat(v1501, v1497, "])");
let v1503 = g_storeTemp(p_t, "IntFn", v1502);
return v1503;
}
let v1504 = rt_concat("lambda_", v1490);
let v1505 = v1504;
let v1506 = g_cat("static Int ", v1505, "(Int arg, const Int *env) { (void)env; return ");
let v1507 = v1506;
let v1508 = g_cat(v1507, v1495.m_code, "; }");
g_declareType(p_t, v1508);
let v1509 = g_cat("rt_closure(", v1505, ",(Int[]){");
let v1510 = g_cat(v1509, v1497, "},sizeof(Int)*");
let v1511 = v1510;
let v1512 = rt_lookup(p_t, "captureCount");
let v1513 = g_cat(v1511, v1512, ")");
let v1514 = g_storeTemp(p_t, "IntFn", v1513);
return v1514;
}
function g_interpolate(p_t, p_raw) {
let v1517 = 1n;
let v1518 = v1517;
let v1519 = "\"\"";
while (true) {
let v1520 = rt_bytes(p_raw);
let v1521 = rt_sub(v1520, 1n);
if (!((v1517<v1521))) break;
let v1523 = rt_byteAt(p_raw, v1517);
if ((v1523==123n)) {
let v1525 = rt_cut(p_raw, v1518, v1517);
let v1526 = g_cat("\"", v1525, "\"");
let v1527 = g_quoteToken(p_t, v1526);
let v1528 = v1527;
let v1529 = g_cat("rt_concat(", v1519, ",");
let v1530 = g_cat(v1529, v1528, ")");
v1519 = v1530;
let v1531 = rt_add(v1517, 1n);
v1517 = v1531;
let v1532 = v1517;
while (true) {
let v1533 = rt_bytes(p_raw);
let v1534 = rt_sub(v1533, 1n);
let v1535 = (v1517<v1534);
if (v1535) {
let v1536 = rt_byteAt(p_raw, v1517);
v1535 = (v1536!=125n); }
if (!(v1535)) break;
let v1538 = rt_add(v1517, 1n);
v1517 = v1538;
}
let v1539 = rt_bytes(p_raw);
let v1540 = rt_sub(v1539, 1n);
if ((v1517==v1540)) {
g_error(p_t, "unclosed interpolation");
}
let v1542 = rt_cut(p_raw, v1532, v1517);
let v1543 = rt_lookup(p_t, "pos");
let v1544 = g_variable(p_t, v1542, v1543);
let v1545 = v1544;
let v1546 = v1545.m_code;
if (rt_eq(v1545.m_kind, "Int")) {
let v1548 = g_cat("rt_digits(", v1546, ")");
v1546 = v1548;
}
else {
if (rt_eq(v1545.m_kind, "Bool")) {
let v1550 = g_cat("(", v1546, " ? \"true\" : \"false\")");
v1546 = v1550;
}
else {
g_same(p_t, "Str", v1545.m_kind);
}
}
let v1552 = g_cat("rt_concat(", v1519, ",");
let v1553 = g_cat(v1552, v1546, ")");
v1519 = v1553;
let v1554 = rt_add(v1517, 1n);
v1518 = v1554;
}
let v1555 = rt_add(v1517, 1n);
v1517 = v1555;
}
let v1556 = rt_cut(p_raw, v1518, v1517);
let v1557 = g_cat("\"", v1556, "\"");
let v1558 = g_quoteToken(p_t, v1557);
let v1559 = v1558;
let v1560 = g_cat("rt_concat(", v1519, ",");
let v1561 = g_cat(v1560, v1559, ")");
let v1562 = g_storeTemp(p_t, "Str", v1561);
return v1562;
}
function g_atom(p_t) {
let v1565 = rt_lookup(p_t, "lambda");
let v1566 = !rt_eq(v1565, "");
if (v1566) {
let v1567 = g_peek(p_t);
let v1568 = rt_byteAt(v1567, 0n);
let v1569 = g_letter(v1568);
v1566 = (!v1569); }
let v1570 = v1566;
if (v1570) {
let v1571 = g_peek(p_t);
let v1572 = rt_byteAt(v1571, 0n);
let v1573 = g_digit(v1572);
v1570 = (!v1573); }
let v1574 = v1570;
if (v1574) {
let v1575 = g_peek(p_t);
v1574 = !rt_eq(v1575, "("); }
let v1576 = v1574;
if (v1576) {
let v1577 = g_peek(p_t);
v1576 = !rt_eq(v1577, "-"); }
if (v1576) {
g_error(p_t, "expected integer closure operand");
}
let v1579 = g_accept(p_t, "|");
if (v1579) {
let v1581 = g_closure(p_t);
return v1581;
}
let v1582 = g_peek(p_t);
let v1583 = rt_eq(v1582, "f");
if (v1583) {
let v1584 = rt_lookup(p_t, "pos");
let v1585 = rt_number(v1584);
let v1586 = rt_add(v1585, 1n);
let v1587 = rt_digits(v1586);
let v1588 = rt_lookup(p_t, v1587);
let v1589 = rt_byteAt(v1588, 0n);
v1583 = (v1589==34n); }
if (v1583) {
let v1591 = g_take(p_t);
let v1592 = g_take(p_t);
let v1593 = g_interpolate(p_t, v1592);
return v1593;
}
let v1594 = g_accept(p_t, "None");
if (v1594) {
let v1596 = rt_lookup(p_t, "hint");
let v1597 = v1596;
let v1598 = g_key("optional", v1597);
let v1599 = rt_lookup(p_t, v1598);
if (rt_eq(v1599, "")) {
g_error(p_t, "None requires Option type");
}
let v1601 = g_native(p_t);
if (v1601) {
let v1603 = g_typename(v1597);
let v1604 = g_cat("(", v1603, "){0}");
let v1605 = g_storeTemp(p_t, v1597, v1604);
return v1605;
}
let v1606 = g_storeTemp(p_t, v1597, "({ok:false})");
return v1606;
}
let v1607 = g_accept(p_t, "await");
if (v1607) {
let v1609 = g_expression(p_t, 7n);
let v1610 = g_suspend(p_t, v1609);
return v1610;
}
let v1611 = g_accept(p_t, "[");
if (v1611) {
let v1613 = g_listLiteral(p_t);
return v1613;
}
let v1614 = g_accept(p_t, "(");
if (v1614) {
let v1616 = g_expression(p_t, 1n);
let v1617 = v1616;
g_requireToken(p_t, ")");
return v1617;
}
let v1618 = g_accept(p_t, "!");
if (v1618) {
let v1620 = g_expression(p_t, 7n);
let v1621 = v1620;
g_same(p_t, "Bool", v1621.m_kind);
let v1622 = g_cat("(!", v1621.m_code, ")");
let v1623 = g_Expr("Bool", v1622);
return v1623;
}
let v1624 = g_accept(p_t, "-");
if (v1624) {
let v1626 = g_expression(p_t, 7n);
let v1627 = v1626;
let v1628 = g_parsingTemplate(p_t);
let v1629 = v1628;
if (v1629) {
v1629 = rt_eq(v1627.m_kind, "Generic"); }
if (v1629) {
return v1627;
}
let v1631 = g_floating(v1627.m_kind);
if (v1631) {
let v1633 = g_cat("(-", v1627.m_code, ")");
let v1634 = g_Expr(v1627.m_kind, v1633);
return v1634;
}
g_same(p_t, "Int", v1627.m_kind);
let v1635 = g_cat("rt_neg(", v1627.m_code, ")");
let v1636 = g_storeTemp(p_t, "Int", v1635);
return v1636;
}
let v1637 = g_peek(p_t);
let v1638 = v1637;
let v1639 = rt_eq(v1638, "true");
if (!v1639) {
v1639 = rt_eq(v1638, "false"); }
if (v1639) {
let v1641 = g_take(p_t);
let v1642 = g_Expr("Bool", v1641);
return v1642;
}
let v1643 = rt_byteAt(v1638, 0n);
let v1644 = g_digit(v1643);
if (v1644) {
let v1646 = g_take(p_t);
let v1647 = g_key("floatKind", v1638);
let v1648 = rt_lookup(p_t, v1647);
let v1649 = v1648;
if (!rt_eq(v1649, "")) {
let v1651 = g_key("floatValue", v1638);
let v1652 = rt_lookup(p_t, v1651);
let v1653 = v1652;
if (rt_eq(v1649, "F32")) {
let v1655 = g_cat("rt_f32(", v1653, ")");
let v1656 = g_Expr(v1649, v1655);
return v1656;
}
let v1657 = g_Expr(v1649, v1653);
return v1657;
}
let v1658 = "Int";
let v1659 = v1638;
let v1660 = rt_bytes(v1638);
let v1661 = v1660;
let v1662 = rt_sub(v1661, 1n);
let v1663 = rt_byteAt(v1638, v1662);
if ((v1663==117n)) {
v1658 = "UInt";
let v1665 = rt_sub(v1661, 1n);
let v1666 = rt_cut(v1638, 0n, v1665);
v1659 = v1666;
}
else {
let v1667 = rt_sub(v1661, 2n);
let v1668 = rt_byteAt(v1638, v1667);
if ((v1668==117n)) {
v1658 = "Byte";
let v1670 = rt_sub(v1661, 2n);
let v1671 = rt_cut(v1638, 0n, v1670);
v1659 = v1671;
}
}
let v1672 = g_native(p_t);
if ((!v1672)) {
let v1674 = rt_concat(v1659, "n");
let v1675 = g_Expr(v1658, v1674);
return v1675;
}
if (rt_eq(v1658, "Int")) {
let v1677 = g_cat("INT64_C(", v1659, ")");
let v1678 = g_Expr(v1658, v1677);
return v1678;
}
let v1679 = g_cat("UINT64_C(", v1659, ")");
let v1680 = g_Expr(v1658, v1679);
return v1680;
}
let v1681 = rt_byteAt(v1638, 0n);
if ((v1681==34n)) {
let v1683 = g_take(p_t);
let v1684 = g_quoteToken(p_t, v1683);
let v1685 = g_Expr("Str", v1684);
return v1685;
}
let v1686 = rt_lookup(p_t, "pos");
let v1687 = v1686;
let v1688 = g_identifier(p_t);
let v1689 = v1688;
let v1690 = g_accept(p_t, "::");
if (v1690) {
let v1692 = v1689;
let v1693 = g_identifier(p_t);
let v1694 = g_cat(v1689, "::", v1693);
v1689 = v1694;
let v1695 = g_key("enum", v1692);
let v1696 = rt_lookup(p_t, v1695);
if (!rt_eq(v1696, "")) {
let v1698 = g_key("case", v1689);
let v1699 = rt_lookup(p_t, v1698);
let v1700 = v1699;
if (rt_eq(v1700, "")) {
g_errorAt(p_t, v1687, "unknown enum variant");
}
let v1702 = g_native(p_t);
if (v1702) {
let v1704 = g_Expr(v1692, v1700);
return v1704;
}
let v1705 = rt_concat(v1700, "n");
let v1706 = g_Expr(v1692, v1705);
return v1706;
}
}
let v1707 = g_accept(p_t, "(");
if (v1707) {
let v1709 = rt_lookup(p_t, "currentSpace");
let v1710 = rt_concat(v1709, v1689);
let v1711 = v1710;
let v1712 = g_key("fn", v1711);
let v1713 = rt_lookup(p_t, v1712);
if (!rt_eq(v1713, "")) {
v1689 = v1711;
}
let v1715 = g_Expr("", "");
let v1716 = g_call(p_t, v1689, v1715, v1687);
return v1716;
}
let v1717 = g_variable(p_t, v1689, v1687);
return v1717;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1722 = rt_eq(p_op, "==");
if (!v1722) {
v1722 = rt_eq(p_op, "!="); }
if (v1722) {
return 3n;
}
let v1724 = rt_eq(p_op, "<");
if (!v1724) {
v1724 = rt_eq(p_op, ">"); }
let v1725 = v1724;
if (!v1725) {
v1725 = rt_eq(p_op, "<="); }
let v1726 = v1725;
if (!v1726) {
v1726 = rt_eq(p_op, ">="); }
if (v1726) {
return 4n;
}
let v1728 = rt_eq(p_op, "+");
if (!v1728) {
v1728 = rt_eq(p_op, "-"); }
if (v1728) {
return 5n;
}
let v1730 = rt_eq(p_op, "*");
if (!v1730) {
v1730 = rt_eq(p_op, "/"); }
let v1731 = v1730;
if (!v1731) {
v1731 = rt_eq(p_op, "%"); }
if (v1731) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1735 = g_parsingTemplate(p_t);
let v1736 = v1735;
if (v1736) {
let v1737 = rt_eq(p_a.m_kind, "Generic");
if (!v1737) {
v1737 = rt_eq(p_b.m_kind, "Generic"); }
v1736 = v1737; }
if (v1736) {
let v1739 = g_Expr("Generic", "");
return v1739;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1740 = g_floating(p_a.m_kind);
if (v1740) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1743 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1744 = g_cat("(", v1743, ")");
let v1745 = v1744;
let v1746 = g_precedence(p_op);
if ((v1746<=4n)) {
let v1748 = g_Expr("Bool", v1745);
return v1748;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1750 = g_cat("rt_f32(", v1745, ")");
v1745 = v1750;
}
let v1751 = g_storeTemp(p_t, p_a.m_kind, v1745);
return v1751;
}
let v1752 = rt_eq(p_op, "==");
if (!v1752) {
v1752 = rt_eq(p_op, "!="); }
if (v1752) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1755 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1755 = "!rt_eq(";
}
let v1757 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1758 = g_cat(v1755, v1757, ")");
let v1759 = g_Expr("Bool", v1758);
return v1759;
}
let v1760 = g_scalarInt(p_a.m_kind);
let v1761 = (!v1760);
if (v1761) {
v1761 = !rt_eq(p_a.m_kind, "Bool"); }
let v1762 = v1761;
if (v1762) {
let v1763 = g_key("enum", p_a.m_kind);
let v1764 = rt_lookup(p_t, v1763);
v1762 = rt_eq(v1764, ""); }
if (v1762) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1767 = g_scalarInt(p_a.m_kind);
if ((!v1767)) {
g_error(p_t, "expected integer operands");
}
}
let v1769 = g_precedence(p_op);
if ((v1769<=4n)) {
let v1771 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1772 = g_cat("(", v1771, ")");
let v1773 = g_Expr("Bool", v1772);
return v1773;
}
let v1774 = "add";
if (rt_eq(p_op, "-")) {
v1774 = "sub";
}
if (rt_eq(p_op, "*")) {
v1774 = "mul";
}
if (rt_eq(p_op, "/")) {
v1774 = "div";
}
if (rt_eq(p_op, "%")) {
v1774 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1780 = g_cat(p_a.m_kind, "_", v1774);
v1774 = v1780;
}
let v1781 = g_cat("rt_", v1774, "(");
let v1782 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1783 = g_cat(v1781, v1782, ")");
let v1784 = g_storeTemp(p_t, p_a.m_kind, v1783);
return v1784;
}
function g_expression(p_t, p_minRank) {
let v1787 = g_atom(p_t);
let v1788 = v1787;
while (true) {
let v1789 = g_peek(p_t);
let v1790 = rt_eq(v1789, ".");
if (!v1790) {
let v1791 = g_peek(p_t);
v1790 = rt_eq(v1791, "["); }
if (!(v1790)) break;
let v1793 = g_accept(p_t, "[");
if (v1793) {
let v1795 = g_key("element", v1788.m_kind);
let v1796 = rt_lookup(p_t, v1795);
let v1797 = v1796;
if (rt_eq(v1797, "")) {
g_same(p_t, "Ints", v1788.m_kind);
}
let v1799 = g_expression(p_t, 1n);
let v1800 = v1799;
g_same(p_t, "Int", v1800.m_kind);
g_requireToken(p_t, "]");
if (rt_eq(v1797, "")) {
let v1802 = g_cat(v1788.m_code, ", ", v1800.m_code);
let v1803 = g_cat("rt_index(", v1802, ")");
let v1804 = g_storeTemp(p_t, "Int", v1803);
v1788 = v1804;
}
else {
let v1806 = g_cat(v1788.m_code, ", ", v1800.m_code);
let v1807 = g_vectorIndex(p_t, v1797, v1806);
v1788 = v1807;
}
}
else {
g_requireToken(p_t, ".");
let v1809 = rt_lookup(p_t, "pos");
let v1810 = v1809;
let v1811 = g_identifier(p_t);
let v1812 = v1811;
let v1813 = rt_eq(v1812, "await");
if (v1813) {
let v1814 = g_isTask(v1788.m_kind);
let v1815 = v1814;
if (!v1815) {
let v1816 = g_parsingTemplate(p_t);
v1815 = v1816; }
v1813 = v1815; }
if (v1813) {
let v1818 = g_suspend(p_t, v1788);
v1788 = v1818;
}
else {
let v1819 = g_accept(p_t, "(");
if (v1819) {
let v1821 = g_cat(v1788.m_kind, "::", v1812);
let v1822 = g_call(p_t, v1821, v1788, v1810);
v1788 = v1822;
}
else {
let v1823 = g_parsingTemplate(p_t);
if (v1823) {
let v1825 = g_Expr("Generic", "");
v1788 = v1825;
}
else {
let v1827 = g_key("field", v1788.m_kind);
let v1828 = g_key(v1827, v1812);
let v1829 = rt_lookup(p_t, v1828);
let v1830 = v1829;
if (rt_eq(v1830, "")) {
let v1832 = rt_concat("unknown field ", v1812);
g_errorAt(p_t, v1810, v1832);
}
let v1833 = g_cat(v1788.m_code, ".m_", v1812);
let v1834 = g_Expr(v1830, v1833);
v1788 = v1834;
}
}
}
}
}
while (true) {
let v1835 = g_peek(p_t);
let v1836 = g_precedence(v1835);
if (!((v1836>=p_minRank))) break;
let v1838 = g_take(p_t);
let v1839 = v1838;
let v1840 = rt_lookup(p_t, "lambda");
let v1841 = !rt_eq(v1840, "");
if (v1841) {
let v1842 = g_precedence(v1839);
v1841 = (v1842<5n); }
if (v1841) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v1844 = g_precedence(v1839);
let v1845 = v1844;
if ((v1845<=2n)) {
g_same(p_t, "Bool", v1788.m_kind);
let v1847 = g_storeTemp(p_t, "Bool", v1788.m_code);
let v1848 = v1847;
let v1849 = v1848.m_code;
if (rt_eq(v1839, "||")) {
let v1851 = rt_concat("!", v1849);
v1849 = v1851;
}
let v1852 = g_cat("if (", v1849, ") {");
g_emit(p_t, v1852);
let v1853 = g_saveRoots(p_t);
let v1854 = v1853;
let v1855 = rt_add(v1845, 1n);
let v1856 = g_expression(p_t, v1855);
let v1857 = v1856;
g_same(p_t, "Bool", v1857.m_kind);
let v1858 = g_native(p_t);
if (v1858) {
let v1860 = rt_concat(v1857.m_code, ";");
let v1861 = g_cat(v1848.m_code, " = ", v1860);
g_emit(p_t, v1861);
g_restoreRoots(p_t, v1854);
g_emit(p_t, "}");
}
else {
let v1863 = rt_concat(v1857.m_code, "; }");
let v1864 = g_cat(v1848.m_code, " = ", v1863);
g_emit(p_t, v1864);
}
v1788 = v1848;
}
else {
let v1866 = rt_add(v1845, 1n);
let v1867 = g_expression(p_t, v1866);
let v1868 = v1867;
let v1869 = g_combine(p_t, v1839, v1788, v1868);
v1788 = v1869;
}
}
return v1788;
}
function g_conditional(p_t) {
let v1872 = g_expression(p_t, 1n);
let v1873 = v1872;
g_same(p_t, "Bool", v1873.m_kind);
let v1874 = g_cat("if (", v1873.m_code, ") {");
g_emit(p_t, v1874);
let v1875 = g_block(p_t);
let v1876 = v1875;
g_emit(p_t, "}");
let v1877 = g_accept(p_t, "else");
if ((!v1877)) {
return false;
}
g_emit(p_t, "else {");
let v1879 = false;
let v1880 = g_accept(p_t, "if");
if (v1880) {
let v1882 = g_conditional(p_t);
v1879 = v1882;
}
else {
let v1884 = g_block(p_t);
v1879 = v1884;
}
g_emit(p_t, "}");
let v1885 = v1876;
if (v1885) {
v1885 = v1879; }
return v1885;
}
function g_matchArms(p_t) {
let v1888 = g_expression(p_t, 1n);
let v1889 = v1888;
let v1890 = g_storeTemp(p_t, v1889.m_kind, v1889.m_code);
let v1891 = v1890;
g_requireToken(p_t, "{");
let v1892 = rt_dictionary();
let v1893 = v1892;
let v1894 = true;
let v1895 = false;
let v1896 = true;
while (true) {
let v1897 = g_peek(p_t);
if (!(!rt_eq(v1897, "}"))) break;
if (v1895) {
g_error(p_t, "unreachable match arm");
}
let v1900 = "";
if ((!v1894)) {
v1900 = "else ";
}
let v1902 = rt_lookup(p_t, "scope");
let v1903 = v1902;
let v1904 = g_key("payload", v1891.m_kind);
let v1905 = rt_lookup(p_t, v1904);
let v1906 = v1905;
let v1907 = g_accept(p_t, "_");
if (v1907) {
v1895 = true;
let v1909 = rt_concat(v1900, "{");
g_emit(p_t, v1909);
}
else {
let v1910 = g_key("enum", v1891.m_kind);
let v1911 = rt_lookup(p_t, v1910);
if (!rt_eq(v1911, "")) {
let v1913 = g_peek(p_t);
let v1914 = !rt_eq(v1913, v1891.m_kind);
if (!v1914) {
let v1915 = rt_lookup(p_t, "pos");
let v1916 = rt_number(v1915);
let v1917 = rt_add(v1916, 1n);
let v1918 = rt_digits(v1917);
let v1919 = rt_lookup(p_t, v1918);
v1914 = !rt_eq(v1919, "::"); }
if (v1914) {
g_error(p_t, "expected qualified enum variant");
}
let v1921 = g_atom(p_t);
let v1922 = v1921;
g_same(p_t, v1891.m_kind, v1922.m_kind);
let v1923 = rt_hasKey(v1893, v1922.m_code);
if (v1923) {
g_error(p_t, "duplicate enum arm");
}
rt_put(v1893, v1922.m_code, "yes");
let v1925 = 1n;
let v1926 = rt_hasKey(v1893, "count");
if (v1926) {
let v1928 = rt_lookup(v1893, "count");
let v1929 = rt_number(v1928);
let v1930 = rt_add(v1929, 1n);
v1925 = v1930;
}
let v1931 = rt_digits(v1925);
rt_put(v1893, "count", v1931);
let v1932 = rt_digits(v1925);
let v1933 = g_key("enum", v1891.m_kind);
let v1934 = rt_lookup(p_t, v1933);
v1895 = rt_eq(v1932, v1934);
if (v1895) {
let v1936 = rt_concat(v1900, "{");
g_emit(p_t, v1936);
}
else {
let v1938 = rt_concat(v1900, "if (");
let v1939 = g_cat(v1891.m_code, "==", v1922.m_code);
let v1940 = g_cat(v1938, v1939, ") {");
g_emit(p_t, v1940);
}
}
else {
let v1941 = g_key("optional", v1891.m_kind);
let v1942 = rt_lookup(p_t, v1941);
if (!rt_eq(v1942, "")) {
let v1944 = g_take(p_t);
let v1945 = v1944;
let v1946 = !rt_eq(v1945, "Some");
if (v1946) {
v1946 = !rt_eq(v1945, "None"); }
if (v1946) {
g_error(p_t, "expected Some or None");
}
let v1948 = rt_hasKey(v1893, v1945);
if (v1948) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v1893, v1945, "yes");
let v1950 = rt_concat(v1891.m_code, ".ok");
let v1951 = v1950;
if (rt_eq(v1945, "Some")) {
g_requireToken(p_t, "(");
let v1953 = g_identifier(p_t);
let v1954 = v1953;
g_requireToken(p_t, ")");
let v1955 = g_fresh(p_t);
let v1956 = v1955;
let v1957 = g_key("parent", v1956);
rt_put(p_t, v1957, v1903);
rt_put(p_t, "scope", v1956);
let v1958 = g_key("optional", v1891.m_kind);
let v1959 = rt_lookup(p_t, v1958);
let v1960 = rt_concat(v1891.m_code, ".val");
g_bind(p_t, v1954, v1959, v1960, false);
}
else {
let v1962 = rt_concat("!", v1951);
v1951 = v1962;
}
if (v1894) {
let v1964 = g_cat("if (", v1951, ") {");
g_emit(p_t, v1964);
}
else {
g_emit(p_t, "else {");
v1895 = true;
}
}
else {
let v1966 = !rt_eq(v1906, "");
if (!v1966) {
let v1967 = g_parsingTemplate(p_t);
let v1968 = v1967;
if (v1968) {
let v1969 = g_peek(p_t);
let v1970 = rt_eq(v1969, "Ok");
if (!v1970) {
let v1971 = g_peek(p_t);
v1970 = rt_eq(v1971, "Err"); }
v1968 = v1970; }
v1966 = v1968; }
if (v1966) {
let v1973 = g_take(p_t);
let v1974 = v1973;
let v1975 = !rt_eq(v1974, "Ok");
if (v1975) {
v1975 = !rt_eq(v1974, "Err"); }
if (v1975) {
g_error(p_t, "expected Ok or Err");
}
let v1977 = rt_lookup(v1893, v1974);
if (!rt_eq(v1977, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1893, v1974, "yes");
g_requireToken(p_t, "(");
let v1979 = g_identifier(p_t);
let v1980 = v1979;
g_requireToken(p_t, ")");
let v1981 = g_fresh(p_t);
let v1982 = v1981;
let v1983 = g_key("parent", v1982);
rt_put(p_t, v1983, v1903);
rt_put(p_t, "scope", v1982);
let v1984 = rt_concat(v1891.m_code, ".ok");
let v1985 = v1984;
if (rt_eq(v1974, "Err")) {
let v1987 = rt_concat("!", v1985);
v1985 = v1987;
}
if (v1894) {
let v1989 = g_cat("if (", v1985, ") {");
g_emit(p_t, v1989);
}
else {
g_emit(p_t, "else {");
v1895 = true;
}
let v1991 = g_parsingTemplate(p_t);
if (v1991) {
let v1993 = g_fresh(p_t);
g_bind(p_t, v1980, "Generic", v1993, false);
}
else {
if (rt_eq(v1974, "Ok")) {
let v1995 = rt_concat(v1891.m_code, ".val");
g_bind(p_t, v1980, v1906, v1995, false);
}
else {
let v1997 = rt_concat(v1891.m_code, ".err");
g_bind(p_t, v1980, "Str", v1997, false);
}
}
}
else {
let v1999 = g_accept(p_t, "-");
let v2000 = v1999;
let v2001 = g_peek(p_t);
let v2002 = v2001;
let v2003 = rt_byteAt(v2002, 0n);
let v2004 = g_digit(v2003);
let v2005 = (!v2004);
if (v2005) {
let v2006 = rt_byteAt(v2002, 0n);
v2005 = (v2006!=34n); }
let v2007 = v2005;
if (v2007) {
v2007 = !rt_eq(v2002, "true"); }
let v2008 = v2007;
if (v2008) {
v2008 = !rt_eq(v2002, "false"); }
if (v2008) {
g_error(p_t, "expected literal or _");
}
let v2010 = g_key("floatKind", v2002);
let v2011 = rt_lookup(p_t, v2010);
if (!rt_eq(v2011, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v2013 = g_atom(p_t);
let v2014 = v2013;
let v2015 = v2002;
if (v2000) {
g_same(p_t, "Int", v2014.m_kind);
let v2017 = rt_concat("-", v2014.m_code);
let v2018 = g_Expr("Int", v2017);
v2014 = v2018;
if (!rt_eq(v2002, "0")) {
let v2020 = rt_concat("-", v2002);
v2015 = v2020;
}
}
let v2021 = rt_lookup(v1893, v2015);
if (!rt_eq(v2021, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1893, v2015, "yes");
let v2023 = g_combine(p_t, "==", v1891, v2014);
let v2024 = v2023;
let v2025 = rt_lookup(v1893, "true");
let v2026 = !rt_eq(v2025, "");
if (v2026) {
let v2027 = rt_lookup(v1893, "false");
v2026 = !rt_eq(v2027, ""); }
if (v2026) {
v1895 = true;
g_emit(p_t, "else {");
}
else {
let v2030 = rt_concat(v1900, "if (");
let v2031 = g_cat(v2030, v2024.m_code, ") {");
g_emit(p_t, v2031);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v2032 = g_block(p_t);
if ((!v2032)) {
v1896 = false;
}
rt_put(p_t, "scope", v1903);
g_emit(p_t, "}");
v1894 = false;
let v2034 = g_peek(p_t);
if (!rt_eq(v2034, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1895)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v2037 = g_take(p_t);
return v1896;
}
function g_returnValue(p_t, p_value) {
let v2040 = g_inFrame(p_t);
if (v2040) {
if (!rt_eq(p_value, "")) {
let v2043 = rt_lookup(p_t, "return");
let v2044 = g_typename(v2043);
let v2045 = g_cat("*(", v2044, " *)self->value = ");
let v2046 = g_cat(v2045, p_value, ";");
g_emit(p_t, v2046);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v2050 = g_cat("return ", p_value, ";");
g_emit(p_t, v2050);
}
}
}
function g_statement(p_t) {
let v2053 = "";
let v2054 = g_peek(p_t);
if (!rt_eq(v2054, "return")) {
let v2056 = g_saveRoots(p_t);
v2053 = v2056;
}
let v2057 = g_accept(p_t, "match");
if (v2057) {
let v2059 = g_matchArms(p_t);
let v2060 = v2059;
g_restoreRoots(p_t, v2053);
return v2060;
}
let v2061 = g_accept(p_t, "if");
if (v2061) {
let v2063 = g_conditional(p_t);
let v2064 = v2063;
g_restoreRoots(p_t, v2053);
return v2064;
}
let v2065 = g_accept(p_t, "while");
if (v2065) {
g_emit(p_t, "while (true) {");
let v2067 = g_native(p_t);
if (v2067) {
g_emit(p_t, "rt_collect();");
}
let v2069 = g_expression(p_t, 1n);
let v2070 = v2069;
g_same(p_t, "Bool", v2070.m_kind);
g_restoreRoots(p_t, v2053);
let v2071 = g_cat("if (!(", v2070.m_code, ")) break;");
g_emit(p_t, v2071);
let v2072 = g_block(p_t);
g_restoreRoots(p_t, v2053);
g_emit(p_t, "}");
return false;
}
let v2073 = g_accept(p_t, "return");
if (v2073) {
let v2075 = rt_lookup(p_t, "return");
let v2076 = v2075;
let v2077 = g_peek(p_t);
if (rt_eq(v2077, ";")) {
g_same(p_t, v2076, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v2076);
let v2080 = g_expression(p_t, 1n);
let v2081 = v2080;
rt_put(p_t, "hint", "");
if (rt_eq(v2081.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v2076, v2081.m_kind);
g_returnValue(p_t, v2081.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v2083 = g_peek(p_t);
let v2084 = rt_eq(v2083, "var");
if (!v2084) {
let v2085 = g_peek(p_t);
v2084 = rt_eq(v2085, "let"); }
if (v2084) {
let v2087 = g_take(p_t);
let v2088 = rt_eq(v2087, "var");
let v2089 = g_identifier(p_t);
let v2090 = v2089;
let v2091 = "";
let v2092 = g_accept(p_t, ":");
if (v2092) {
let v2094 = g_kindOf(p_t);
v2091 = v2094;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v2091);
let v2095 = g_expression(p_t, 1n);
let v2096 = v2095;
rt_put(p_t, "hint", "");
let v2097 = g_accept(p_t, "?");
if (v2097) {
let v2099 = rt_lookup(p_t, "return");
let v2100 = v2099;
let v2101 = g_key("payload", v2096.m_kind);
let v2102 = rt_lookup(p_t, v2101);
let v2103 = v2102;
let v2104 = g_parsingTemplate(p_t);
if (v2104) {
let v2106 = g_Expr("Generic", "");
v2096 = v2106;
}
else {
let v2108 = rt_eq(v2103, "");
if (!v2108) {
let v2109 = g_key("payload", v2100);
let v2110 = rt_lookup(p_t, v2109);
v2108 = rt_eq(v2110, ""); }
if (v2108) {
g_error(p_t, "? needs a Result value and return type");
}
let v2112 = rt_concat(v2096.m_code, ".err");
let v2113 = g_variant(p_t, v2100, false, v2112);
let v2114 = v2113;
let v2115 = g_cat("if (!", v2096.m_code, ".ok) {");
g_emit(p_t, v2115);
g_returnValue(p_t, v2114);
g_emit(p_t, "}");
let v2116 = rt_concat(v2096.m_code, ".val");
let v2117 = g_Expr(v2103, v2116);
v2096 = v2117;
}
}
if (!rt_eq(v2091, "")) {
g_same(p_t, v2091, v2096.m_kind);
}
let v2119 = g_fresh(p_t);
let v2120 = g_localSlot(p_t, v2096.m_kind, v2119);
let v2121 = v2120;
g_bind(p_t, v2090, v2096.m_kind, v2121, v2088);
let v2122 = g_declaration(p_t, v2096.m_kind, v2121);
let v2123 = rt_concat(v2096.m_code, ";");
let v2124 = g_cat(v2122, " = ", v2123);
g_emit(p_t, v2124);
g_restoreRoots(p_t, v2053);
g_root(p_t, v2096.m_kind, v2121);
}
else {
let v2126 = rt_lookup(p_t, "pos");
let v2127 = rt_number(v2126);
let v2128 = rt_add(v2127, 1n);
let v2129 = rt_digits(v2128);
let v2130 = rt_lookup(p_t, v2129);
let v2131 = v2130;
let v2132 = rt_eq(v2131, "=");
if (!v2132) {
v2132 = rt_eq(v2131, "+="); }
let v2133 = v2132;
if (!v2133) {
v2133 = rt_eq(v2131, "-="); }
let v2134 = v2133;
if (!v2134) {
v2134 = rt_eq(v2131, "*="); }
if (v2134) {
let v2136 = rt_lookup(p_t, "pos");
let v2137 = v2136;
let v2138 = g_identifier(p_t);
let v2139 = g_variable(p_t, v2138, v2137);
let v2140 = v2139;
let v2141 = g_key("mut", v2140.m_code);
let v2142 = rt_lookup(p_t, v2141);
if (rt_eq(v2142, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v2144 = g_take(p_t);
let v2145 = v2144;
let v2146 = g_expression(p_t, 1n);
let v2147 = v2146;
g_same(p_t, v2140.m_kind, v2147.m_kind);
if (!rt_eq(v2145, "=")) {
let v2149 = rt_cut(v2145, 0n, 1n);
let v2150 = g_combine(p_t, v2149, v2140, v2147);
v2147 = v2150;
}
let v2151 = rt_concat(v2147.m_code, ";");
let v2152 = g_cat(v2140.m_code, " = ", v2151);
g_emit(p_t, v2152);
}
else {
let v2154 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v2053);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v2157 = rt_lookup(p_t, "scope");
let v2158 = v2157;
let v2159 = g_fresh(p_t);
let v2160 = v2159;
let v2161 = g_key("parent", v2160);
rt_put(p_t, v2161, v2158);
rt_put(p_t, "scope", v2160);
let v2162 = false;
while (true) {
let v2163 = g_peek(p_t);
if (!(!rt_eq(v2163, "}"))) break;
if (v2162) {
g_error(p_t, "unreachable statement");
}
let v2166 = g_statement(p_t);
v2162 = v2166;
}
let v2167 = g_take(p_t);
rt_put(p_t, "scope", v2158);
return v2162;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v2170 = rt_lookup(p_t, "return");
let v2171 = v2170;
let v2172 = "0";
let v2173 = "NULL";
if (!rt_eq(v2171, "Unit")) {
let v2175 = g_typename(v2171);
let v2176 = g_cat("sizeof(", v2175, ")");
v2172 = v2176;
let v2177 = g_managed(v2171);
if (v2177) {
let v2179 = g_typename(v2171);
let v2180 = rt_concat("rt_trace_", v2179);
v2173 = v2180;
}
}
let v2181 = rt_lookup(p_t, "slots");
let v2182 = g_cat("typedef struct { ", v2181, "} ");
let v2183 = g_cat(v2182, p_frameType, ";");
g_declareType(p_t, v2183);
let v2184 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v2185 = v2184;
let v2186 = rt_lookup(p_t, "traces");
let v2187 = g_cat(p_frameType, " *v = p; (void)v; ", v2186);
let v2188 = v2187;
let v2189 = g_cat(v2185, v2188, "}");
g_declareType(p_t, v2189);
let v2190 = g_key("header", p_name);
let v2191 = rt_lookup(p_t, v2190);
let v2192 = rt_concat(v2191, " {");
g_emit(p_t, v2192);
let v2193 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v2194 = v2193;
let v2195 = g_cat("sizeof(", p_frameType, "), trace_");
let v2196 = g_cat(v2195, p_frameType, ", ");
let v2197 = v2196;
let v2198 = rt_concat(v2173, ");");
let v2199 = g_cat(v2172, ", ", v2198);
let v2200 = g_cat(v2194, v2197, v2199);
g_emit(p_t, v2200);
let v2201 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v2201);
let v2202 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v2202);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
let v2205 = g_key("body", p_name);
let v2206 = rt_lookup(p_t, v2205);
rt_put(p_t, "pos", v2206);
let v2207 = g_key("space", p_name);
let v2208 = rt_lookup(p_t, v2207);
rt_put(p_t, "currentSpace", v2208);
let v2209 = g_key("generic", p_name);
let v2210 = rt_lookup(p_t, v2209);
let v2211 = v2210;
if (!rt_eq(v2211, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v2211);
rt_put(p_t, "concrete", "Generic");
}
else {
let v2214 = g_key("substitution", p_name);
let v2215 = rt_lookup(p_t, v2214);
rt_put(p_t, "typeVar", v2215);
let v2216 = g_key("actual", p_name);
let v2217 = rt_lookup(p_t, v2216);
rt_put(p_t, "concrete", v2217);
}
let v2218 = g_key("fn", p_name);
let v2219 = rt_lookup(p_t, v2218);
let v2220 = v2219;
rt_put(p_t, "return", v2220);
let v2221 = g_fresh(p_t);
rt_put(p_t, "scope", v2221);
let v2222 = 0n;
let v2223 = g_key("param", p_name);
let v2224 = v2223;
let v2225 = g_key("async", p_name);
let v2226 = rt_lookup(p_t, v2225);
let v2227 = v2226;
rt_put(p_t, "suspends", v2227);
let v2228 = g_key("symbol", p_name);
let v2229 = rt_lookup(p_t, v2228);
let v2230 = rt_concat("Frame_", v2229);
let v2231 = v2230;
let v2232 = g_key("symbol", p_name);
let v2233 = rt_lookup(p_t, v2232);
let v2234 = rt_concat("resume_", v2233);
let v2235 = v2234;
let v2236 = g_inFrame(p_t);
if (v2236) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v2238 = g_cat("static void ", v2235, "(Future self) {");
g_emit(p_t, v2238);
let v2239 = rt_concat(v2231, " *f = self->frame; (void)f;");
g_emit(p_t, v2239);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v2241 = g_key("header", p_name);
let v2242 = rt_lookup(p_t, v2241);
let v2243 = rt_concat(v2242, " {");
g_emit(p_t, v2243);
if (!rt_eq(v2227, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v2245 = g_native(p_t);
if (v2245) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v2247 = rt_digits(v2222);
let v2248 = g_key(v2224, v2247);
let v2249 = rt_lookup(p_t, v2248);
if (!(!rt_eq(v2249, ""))) break;
let v2251 = rt_digits(v2222);
let v2252 = g_key(v2224, v2251);
let v2253 = rt_lookup(p_t, v2252);
let v2254 = v2253;
let v2255 = g_parameterKind(p_t, p_name, v2222);
let v2256 = v2255;
let v2257 = rt_concat("p_", v2254);
let v2258 = v2257;
let v2259 = g_localSlot(p_t, v2256, v2258);
let v2260 = v2259;
let v2261 = g_inFrame(p_t);
if (v2261) {
let v2263 = rt_lookup(p_t, "initSlots");
let v2264 = g_cat(v2260, " = ", v2258);
let v2265 = g_cat(v2263, v2264, "; ");
rt_put(p_t, "initSlots", v2265);
}
g_bind(p_t, v2254, v2256, v2260, false);
g_root(p_t, v2256, v2260);
let v2266 = rt_add(v2222, 1n);
v2222 = v2266;
}
let v2267 = g_native(p_t);
if (v2267) {
g_emit(p_t, "rt_collect();");
}
let v2269 = g_block(p_t);
let v2270 = v2269;
let v2271 = !rt_eq(v2220, "Unit");
if (v2271) {
v2271 = (!v2270); }
if (v2271) {
let v2273 = rt_concat("missing return in ", p_name);
g_error(p_t, v2273);
}
if ((!v2270)) {
let v2275 = g_inFrame(p_t);
if (v2275) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v2278 = g_inFrame(p_t);
if (v2278) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v2227, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v2281 = g_inFrame(p_t);
let v2282 = v2281;
if (v2282) {
let v2283 = g_parsingTemplate(p_t);
v2282 = (!v2283); }
if (v2282) {
g_taskConstructor(p_t, p_name, v2231, v2235);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v2287 = rt_concat(p_name, "Host");
let v2288 = rt_lookup(p_t, v2287);
if (rt_eq(v2288, "")) {
return "";
}
let v2290 = g_cat("selfhost/", p_name, p_suffix);
let v2291 = rt_resource(v2290);
let v2292 = rt_concat("\n", v2291);
return v2292;
}
function g_extensions(p_t, p_suffix) {
let v2295 = g_extension(p_t, "streams", p_suffix);
let v2296 = g_extension(p_t, "sqlite", p_suffix);
let v2297 = g_extension(p_t, "network", p_suffix);
let v2298 = g_cat(v2295, v2296, v2297);
let v2299 = v2298;
let v2300 = g_extension(p_t, "server", p_suffix);
let v2301 = v2300;
if (!rt_eq(v2301, "")) {
let v2303 = rt_concat("selfhost/channels", p_suffix);
let v2304 = rt_resource(v2303);
let v2305 = g_cat(v2301, "\n", v2304);
v2301 = v2305;
}
let v2306 = g_extension(p_t, "parallel", p_suffix);
let v2307 = g_extension(p_t, "redis", p_suffix);
let v2308 = rt_concat(v2306, v2307);
let v2309 = v2308;
let v2310 = g_extension(p_t, "download", p_suffix);
let v2311 = g_cat(v2299, v2309, v2310);
let v2312 = g_extension(p_t, "scheduler", p_suffix);
let v2313 = g_cat(v2311, v2301, v2312);
return v2313;
}
function g_compile(p_file, p_mode, p_css) {
let v2316 = rt_dictionary();
let v2317 = v2316;
rt_put(v2317, "counter", "0");
let v2318 = rt_eq(p_mode, "--web");
let v2319 = rt_eq(p_mode, "--c");
if (!v2319) {
v2319 = rt_eq(p_mode, "--native"); }
let v2320 = v2319;
if (v2320) {
rt_put(v2317, "native", "yes");
}
if (v2318) {
rt_put(v2317, "web", "yes");
}
rt_put(v2317, "nextToken", "5");
let v2323 = rt_readText(p_file);
g_lex(v2317, p_file, v2323);
let v2324 = g_peek(v2317);
let v2325 = v2324;
let v2326 = !rt_eq(v2325, "");
if (v2326) {
v2326 = !rt_eq(v2325, "enum"); }
let v2327 = v2326;
if (v2327) {
v2327 = !rt_eq(v2325, "async"); }
let v2328 = v2327;
if (v2328) {
v2328 = !rt_eq(v2325, "fn"); }
let v2329 = v2328;
if (v2329) {
v2329 = !rt_eq(v2325, "mod"); }
let v2330 = v2329;
if (v2330) {
v2330 = !rt_eq(v2325, "struct"); }
let v2331 = v2330;
if (v2331) {
v2331 = !rt_eq(v2325, "interface"); }
let v2332 = v2331;
if (v2332) {
v2332 = !rt_eq(v2325, "impl"); }
if (v2332) {
rt_put(v2317, "0", "fn");
rt_put(v2317, "1", "main");
rt_put(v2317, "2", "(");
rt_put(v2317, "3", ")");
rt_put(v2317, "4", "{");
let v2334 = rt_lookup(v2317, "nextToken");
let v2335 = v2334;
let v2336 = rt_number(v2335);
let v2337 = rt_sub(v2336, 1n);
let v2338 = rt_digits(v2337);
let v2339 = v2338;
rt_put(v2317, v2339, "}");
let v2340 = rt_concat("@", v2335);
let v2341 = rt_concat("@", v2339);
let v2342 = rt_lookup(v2317, v2341);
rt_put(v2317, v2340, v2342);
let v2343 = rt_number(v2335);
let v2344 = rt_add(v2343, 1n);
let v2345 = rt_digits(v2344);
rt_put(v2317, "nextToken", v2345);
rt_put(v2317, "pos", "0");
}
g_library(v2317);
let v2346 = g_scan(v2317, p_file, "", 0n, false);
let v2347 = v2346;
let v2348 = g_standardLibrary(v2317, v2347);
let v2349 = v2348;
let v2350 = rt_lookup(v2317, "fn:main");
let v2351 = !rt_eq(v2350, "Unit");
if (!v2351) {
let v2352 = rt_lookup(v2317, "params:main");
v2351 = !rt_eq(v2352, ""); }
if (v2351) {
g_error(v2317, "expected fn main()");
}
let v2354 = 0n;
let v2355 = rt_digits(v2349);
rt_put(v2317, "count", v2355);
while (true) {
let v2356 = rt_lookup(v2317, "count");
let v2357 = rt_number(v2356);
if (!((v2354<v2357))) break;
let v2359 = rt_digits(v2354);
let v2360 = g_key("function", v2359);
let v2361 = rt_lookup(v2317, v2360);
let v2362 = v2361;
g_body(v2317, v2362);
let v2363 = rt_add(v2354, 1n);
v2354 = v2363;
}
let v2364 = "g_main();";
let v2365 = rt_lookup(v2317, "schedulerHost");
if (!rt_eq(v2365, "")) {
let v2367 = rt_concat(v2364, " rt_dispatch();");
v2364 = v2367;
}
if (v2320) {
let v2369 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v2364, " return 0; }");
g_emit(v2317, v2369);
let v2370 = rt_lookup(v2317, "types");
let v2371 = rt_lookup(v2317, "prototypes");
let v2372 = rt_concat(v2370, v2371);
let v2373 = v2372;
let v2374 = rt_resource("selfhost/runtime.c");
let v2375 = v2374;
let v2376 = rt_lookup(v2317, "io");
if (rt_eq(v2376, "yes")) {
let v2378 = rt_resource("selfhost/io.c");
let v2379 = g_cat(v2375, "\n", v2378);
v2375 = v2379;
}
let v2380 = rt_lookup(v2317, "serverHost");
let v2381 = !rt_eq(v2380, "");
if (!v2381) {
let v2382 = rt_lookup(v2317, "redisHost");
v2381 = !rt_eq(v2382, ""); }
if (v2381) {
let v2384 = rt_concat("#define GRAN_SERVER 1\n", v2375);
v2375 = v2384;
}
let v2385 = g_extensions(v2317, ".c");
let v2386 = rt_concat(v2375, v2385);
let v2387 = rt_finish(v2317);
let v2388 = rt_concat(v2373, v2387);
let v2389 = g_cat(v2386, "\n", v2388);
return v2389;
}
let v2390 = rt_resource("granlang/core.js");
let v2391 = rt_resource("selfhost/values.js");
let v2392 = g_cat(v2390, "\n", v2391);
let v2393 = v2392;
if (v2318) {
let v2395 = "";
if (!rt_eq(p_css, "")) {
let v2397 = rt_readText(p_css);
v2395 = v2397;
}
let v2398 = rt_lookup(v2317, "fn:update");
let v2399 = !rt_eq(v2398, "Unit");
if (!v2399) {
let v2400 = rt_lookup(v2317, "params:update");
v2399 = !rt_eq(v2400, "Str:Str:"); }
if (v2399) {
g_error(v2317, "web target requires fn update(action: String, value: String)");
}
let v2402 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v2403 = g_cat(v2402, v2395, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v2404 = v2403;
let v2405 = rt_resource("granlang/browser.js");
let v2406 = g_cat(v2393, "\n", v2405);
let v2407 = v2406;
let v2408 = g_cat(v2404, v2407, "\n");
let v2409 = rt_finish(v2317);
let v2410 = g_cat(v2408, v2409, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v2410;
}
let v2411 = rt_concat("reset(); ", v2364);
g_emit(v2317, v2411);
let v2412 = rt_resource("selfhost/node.js");
let v2413 = v2412;
let v2414 = rt_lookup(v2317, "io");
if (rt_eq(v2414, "yes")) {
let v2416 = rt_resource("selfhost/io.js");
let v2417 = g_cat(v2413, "\n", v2416);
v2413 = v2417;
}
let v2418 = g_cat("\"use strict\";\n", v2393, "\n");
let v2419 = g_extensions(v2317, ".js");
let v2420 = rt_concat(v2413, v2419);
let v2421 = rt_finish(v2317);
let v2422 = rt_concat("\n", v2421);
let v2423 = g_cat(v2418, v2420, v2422);
return v2423;
}
function g_main() {
let v2426 = rt_argument(1n);
let v2427 = v2426;
if (rt_eq(v2427, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v2429 = rt_eq(v2427, "--help");
if (!v2429) {
v2429 = rt_eq(v2427, ""); }
if (v2429) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v2431 = !rt_eq(v2427, "build");
if (v2431) {
v2431 = !rt_eq(v2427, "check"); }
let v2432 = v2431;
if (v2432) {
v2432 = !rt_eq(v2427, "run"); }
if (v2432) {
rt_fail("expected build, check or run (use --help)");
}
let v2434 = "--js";
let v2435 = "";
let v2436 = "";
let v2437 = "";
let v2438 = 2n;
while (true) {
let v2439 = rt_argument(v2438);
if (!(!rt_eq(v2439, ""))) break;
let v2441 = rt_argument(v2438);
let v2442 = v2441;
let v2443 = rt_eq(v2442, "--web");
if (!v2443) {
v2443 = rt_eq(v2442, "--js"); }
let v2444 = v2443;
if (!v2444) {
v2444 = rt_eq(v2442, "--native"); }
let v2445 = v2444;
if (!v2445) {
v2445 = rt_eq(v2442, "--c"); }
if (v2445) {
v2434 = v2442;
}
else {
if (rt_eq(v2442, "-o")) {
let v2448 = rt_add(v2438, 1n);
v2438 = v2448;
let v2449 = rt_argument(v2438);
v2436 = v2449;
if (rt_eq(v2436, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2442, "--css")) {
let v2452 = rt_add(v2438, 1n);
v2438 = v2452;
let v2453 = rt_argument(v2438);
v2437 = v2453;
if (rt_eq(v2437, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2455 = rt_eq(v2435, "");
if (v2455) {
let v2456 = rt_byteAt(v2442, 0n);
v2455 = (v2456!=45n); }
if (v2455) {
v2435 = v2442;
}
else {
let v2459 = rt_concat("unexpected argument ", v2442);
rt_fail(v2459);
}
}
}
}
let v2460 = rt_add(v2438, 1n);
v2438 = v2460;
}
if (rt_eq(v2435, "")) {
rt_fail("missing source path");
}
let v2462 = !rt_eq(v2437, "");
if (v2462) {
v2462 = !rt_eq(v2434, "--web"); }
if (v2462) {
rt_fail("--css needs --web");
}
let v2464 = rt_eq(v2427, "build");
if (v2464) {
v2464 = rt_eq(v2436, ""); }
if (v2464) {
rt_fail("build requires -o OUTPUT");
}
let v2466 = !rt_eq(v2427, "build");
if (v2466) {
v2466 = !rt_eq(v2436, ""); }
if (v2466) {
rt_fail("-o requires build");
}
let v2468 = rt_eq(v2427, "run");
if (v2468) {
v2468 = !rt_eq(v2434, "--js"); }
if (v2468) {
rt_fail("run uses JS, use build for other targets");
}
let v2470 = g_compile(v2435, v2434, v2437);
let v2471 = v2470;
if (rt_eq(v2427, "check")) {
return;
}
if (rt_eq(v2427, "run")) {
rt_executeJS(v2471);
return;
}
if (rt_eq(v2434, "--native")) {
rt_linkNative(v2436, v2471);
}
else {
rt_saveText(v2436, v2471);
}
}
reset(); g_main();
