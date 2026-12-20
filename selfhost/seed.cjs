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
let v571 = g_standard(p_t, "desktop", p_start, true);
let v572 = v571;
let v573 = g_standard(p_t, "async_io", v572, true);
v572 = v573;
let v574 = g_standard(p_t, "ws", v572, true);
v572 = v574;
let v575 = g_standard(p_t, "http_stream", v572, true);
v572 = v575;
let v576 = g_standard(p_t, "server", v572, true);
v572 = v576;
let v577 = g_standard(p_t, "network", v572, true);
v572 = v577;
let v578 = g_standard(p_t, "sqlite", v572, true);
v572 = v578;
let v579 = g_standard(p_t, "streams", v572, true);
v572 = v579;
let v580 = g_standard(p_t, "json", v572, false);
v572 = v580;
let v581 = g_standard(p_t, "csv", v572, false);
v572 = v581;
let v582 = g_standard(p_t, "http", v572, true);
v572 = v582;
let v583 = g_standard(p_t, "files", v572, true);
v572 = v583;
let v584 = g_standard(p_t, "console", v572, true);
v572 = v584;
let v585 = g_standard(p_t, "lists", v572, false);
v572 = v585;
let v586 = g_standard(p_t, "numbers", v572, false);
v572 = v586;
let v587 = g_standard(p_t, "algorithms", v572, false);
v572 = v587;
let v588 = g_standard(p_t, "structures", v572, false);
v572 = v588;
let v589 = g_standard(p_t, "graphs", v572, false);
v572 = v589;
let v590 = g_standard(p_t, "strings", v572, false);
return v590;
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
let v593 = rt_lookup(p_t, "web");
if (rt_eq(v593, "yes")) {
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
let v598 = g_key("struct", p_name);
let v599 = rt_lookup(p_t, v598);
let v600 = !rt_eq(v599, "");
if (!v600) {
let v601 = g_key("enum", p_name);
let v602 = rt_lookup(p_t, v601);
v600 = !rt_eq(v602, ""); }
let v603 = v600;
if (!v603) {
let v604 = g_key("module", p_name);
let v605 = rt_lookup(p_t, v604);
v603 = !rt_eq(v605, ""); }
if (v603) {
g_error(p_t, "duplicate type name");
}
let v607 = rt_eq(p_name, "Option");
if (!v607) {
v607 = rt_eq(p_name, "IntFn"); }
let v608 = v607;
if (!v608) {
v608 = rt_eq(p_name, "Some"); }
let v609 = v608;
if (!v609) {
v609 = rt_eq(p_name, "None"); }
let v610 = v609;
if (!v610) {
let v611 = rt_bytes(p_name);
let v612 = (v611>=4n);
if (v612) {
let v613 = rt_cut(p_name, 0n, 4n);
let v614 = rt_eq(v613, "Vec_");
if (!v614) {
let v615 = rt_cut(p_name, 0n, 4n);
v614 = rt_eq(v615, "Opt_"); }
v612 = v614; }
v610 = v612; }
if (v610) {
g_error(p_t, "reserved type name");
}
let v617 = rt_eq(p_name, "Task");
if (!v617) {
let v618 = g_isTask(p_name);
v617 = v618; }
let v619 = v617;
if (!v619) {
v619 = rt_eq(p_name, "Generic"); }
let v620 = v619;
if (!v620) {
v620 = rt_eq(p_name, "Result"); }
let v621 = v620;
if (!v621) {
v621 = rt_eq(p_name, "Ok"); }
let v622 = v621;
if (!v622) {
v622 = rt_eq(p_name, "Err"); }
let v623 = v622;
if (!v623) {
let v624 = rt_bytes(p_name);
let v625 = (v624>=4n);
if (v625) {
let v626 = rt_cut(p_name, 0n, 4n);
v625 = rt_eq(v626, "Res_"); }
v623 = v625; }
let v627 = v623;
if (!v627) {
let v628 = g_floating(p_name);
v627 = v628; }
let v629 = v627;
if (!v629) {
v629 = rt_eq(p_name, "Float"); }
let v630 = v629;
if (!v630) {
let v631 = g_scalarInt(p_name);
v630 = v631; }
let v632 = v630;
if (!v632) {
v632 = rt_eq(p_name, "Ints"); }
let v633 = v632;
if (!v633) {
v633 = rt_eq(p_name, "List"); }
let v634 = v633;
if (!v634) {
v634 = rt_eq(p_name, "Str"); }
let v635 = v634;
if (!v635) {
v635 = rt_eq(p_name, "Bool"); }
let v636 = v635;
if (!v636) {
v636 = rt_eq(p_name, "Table"); }
let v637 = v636;
if (!v637) {
v637 = rt_eq(p_name, "Text"); }
let v638 = v637;
if (!v638) {
v638 = rt_eq(p_name, "String"); }
let v639 = v638;
if (!v639) {
v639 = rt_eq(p_name, "Unit"); }
if (v639) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v643 = g_identifier(p_t);
let v644 = v643;
g_typeNameAvailable(p_t, v644);
g_requireToken(p_t, "{");
let v645 = 0n;
let v646 = true;
while (true) {
let v647 = v646;
if (v647) {
let v648 = g_peek(p_t);
v647 = !rt_eq(v648, "}"); }
if (!(v647)) break;
let v650 = g_identifier(p_t);
let v651 = g_cat(v644, "::", v650);
let v652 = g_key("case", v651);
let v653 = v652;
let v654 = rt_hasKey(p_t, v653);
if (v654) {
g_error(p_t, "duplicate enum variant");
}
let v656 = rt_digits(v645);
rt_put(p_t, v653, v656);
let v657 = rt_add(v645, 1n);
v645 = v657;
let v658 = g_accept(p_t, ",");
v646 = v658;
}
g_requireToken(p_t, "}");
if ((v645==0n)) {
g_error(p_t, "empty enum");
}
let v660 = g_key("enum", v644);
let v661 = rt_digits(v645);
rt_put(p_t, v660, v661);
let v662 = g_native(p_t);
if (v662) {
let v664 = g_typename(v644);
let v665 = g_cat("typedef Int ", v664, ";");
g_declareType(p_t, v665);
g_tracer(p_t, v644, "");
}
}
function g_record(p_t) {
let v668 = g_identifier(p_t);
let v669 = v668;
g_typeNameAvailable(p_t, v669);
g_requireToken(p_t, "{");
let v670 = "";
let v671 = "";
let v672 = "";
let v673 = "";
let v674 = true;
while (true) {
let v675 = v674;
if (v675) {
let v676 = g_peek(p_t);
v675 = !rt_eq(v676, "}"); }
if (!(v675)) break;
let v678 = g_identifier(p_t);
let v679 = v678;
g_requireToken(p_t, ":");
let v680 = g_kindOf(p_t);
let v681 = v680;
let v682 = g_key("field", v669);
let v683 = g_key(v682, v679);
let v684 = v683;
let v685 = rt_lookup(p_t, v684);
if (!rt_eq(v685, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v684, v681);
let v687 = g_cat(v670, v681, ":");
v670 = v687;
let v688 = rt_concat("m_", v679);
let v689 = g_declaration(p_t, v681, v688);
let v690 = g_cat(v671, v689, "; ");
v671 = v690;
let v691 = g_native(p_t);
if (v691) {
let v693 = rt_concat("m_", v679);
let v694 = g_traceField(v681, v693);
let v695 = rt_concat(v672, v694);
v672 = v695;
}
if (!rt_eq(v673, "")) {
let v697 = rt_concat(v673, ",");
v673 = v697;
}
let v698 = g_cat(v673, "m_", v679);
v673 = v698;
let v699 = g_accept(p_t, ",");
v674 = v699;
}
g_requireToken(p_t, "}");
if (rt_eq(v670, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v669, v669, v670);
let v701 = g_key("struct", v669);
rt_put(p_t, v701, "yes");
let v702 = g_native(p_t);
if (v702) {
let v704 = g_cat("typedef struct { ", v671, "} R_");
let v705 = g_cat(v704, v669, ";");
g_declareType(p_t, v705);
g_tracer(p_t, v669, v672);
}
else {
let v707 = g_cat("function g_", v669, "(");
let v708 = g_cat("){return {", v673, "};}");
let v709 = g_cat(v707, v673, v708);
g_emit(p_t, v709);
}
}
function g_signature(p_t, p_name) {
let v712 = g_key("fn", p_name);
let v713 = rt_lookup(p_t, v712);
if (!rt_eq(v713, "")) {
let v715 = rt_concat("duplicate function ", p_name);
g_error(p_t, v715);
}
g_requireToken(p_t, "(");
let v716 = "";
let v717 = "";
let v718 = 0n;
let v719 = g_accept(p_t, ")");
if ((!v719)) {
let v721 = true;
while (true) {
if (!(v721)) break;
let v723 = g_identifier(p_t);
let v724 = v723;
let v725 = g_key("parameter", p_name);
let v726 = g_key(v725, v724);
let v727 = v726;
let v728 = rt_lookup(p_t, v727);
if (!rt_eq(v728, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v730 = g_kindOf(p_t);
let v731 = v730;
rt_put(p_t, v727, v731);
let v732 = g_key("param", p_name);
let v733 = rt_digits(v718);
let v734 = g_key(v732, v733);
rt_put(p_t, v734, v724);
let v735 = rt_add(v718, 1n);
v718 = v735;
let v736 = g_cat(v716, v731, ":");
v716 = v736;
if (!rt_eq(v717, "")) {
let v738 = rt_concat(v717, ", ");
v717 = v738;
}
let v739 = g_native(p_t);
if (v739) {
let v741 = g_typename(v731);
let v742 = g_cat(v717, v741, " ");
v717 = v742;
}
let v743 = g_cat(v717, "p_", v724);
v717 = v743;
let v744 = g_accept(p_t, ",");
v721 = v744;
}
g_requireToken(p_t, ")");
}
let v745 = "Unit";
let v746 = g_accept(p_t, "->");
if (v746) {
let v748 = g_kindOf(p_t);
v745 = v748;
}
g_registerFn(p_t, p_name, v745, v716);
let v749 = g_key("arity", p_name);
let v750 = rt_digits(v718);
rt_put(p_t, v749, v750);
let v751 = "function";
let v752 = g_native(p_t);
if (v752) {
let v754 = g_typename(v745);
v751 = v754;
let v755 = g_key("async", p_name);
let v756 = rt_lookup(p_t, v755);
if (!rt_eq(v756, "")) {
v751 = "Future";
}
if (rt_eq(v717, "")) {
v717 = "void";
}
}
let v759 = g_key("symbol", p_name);
let v760 = rt_lookup(p_t, v759);
let v761 = g_cat(v751, " ", v760);
let v762 = rt_concat(v717, ")");
let v763 = g_cat(v761, "(", v762);
return v763;
}
function g_sibling(p_file, p_name) {
let v766 = rt_bytes(p_file);
let v767 = v766;
while (true) {
let v768 = (v767>0n);
if (v768) {
let v769 = rt_sub(v767, 1n);
let v770 = rt_byteAt(p_file, v769);
v768 = (v770!=47n); }
let v771 = v768;
if (v771) {
let v772 = rt_sub(v767, 1n);
let v773 = rt_byteAt(p_file, v772);
v771 = (v773!=92n); }
if (!(v771)) break;
let v775 = rt_sub(v767, 1n);
v767 = v775;
}
let v776 = rt_cut(p_file, 0n, v767);
let v777 = g_cat(v776, p_name, ".gran");
return v777;
}
function g_interfaceDecl(p_t) {
let v780 = g_identifier(p_t);
let v781 = v780;
let v782 = g_key("interface", v781);
let v783 = v782;
let v784 = rt_lookup(p_t, v783);
if (!rt_eq(v784, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v786 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v787 = g_accept(p_t, "}");
if (!((!v787))) break;
g_requireToken(p_t, "fn");
let v789 = g_identifier(p_t);
let v790 = v789;
let v791 = g_key(v783, v790);
let v792 = v791;
let v793 = g_signature(p_t, v792);
let v794 = g_key("param", v792);
let v795 = g_key(v794, "0");
let v796 = rt_lookup(p_t, v795);
let v797 = !rt_eq(v796, "self");
if (!v797) {
let v798 = g_key("parameter", v792);
let v799 = g_key(v798, "self");
let v800 = rt_lookup(p_t, v799);
v797 = !rt_eq(v800, "Generic"); }
if (v797) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v802 = rt_digits(v786);
let v803 = g_key(v783, v802);
rt_put(p_t, v803, v790);
let v804 = rt_add(v786, 1n);
v786 = v804;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v786==0n)) {
g_error(p_t, "empty interface");
}
let v806 = rt_digits(v786);
rt_put(p_t, v783, v806);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v812 = g_key("param", p_name);
let v813 = rt_digits(p_i);
let v814 = g_key(v812, v813);
let v815 = rt_lookup(p_t, v814);
let v816 = v815;
let v817 = g_key("parameter", p_name);
let v818 = g_key(v817, v816);
let v819 = rt_lookup(p_t, v818);
return v819;
}
function g_implementation(p_t, p_file, p_index) {
let v822 = g_identifier(p_t);
let v823 = v822;
let v824 = g_key("interface", v823);
let v825 = v824;
let v826 = rt_lookup(p_t, v825);
if (rt_eq(v826, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v828 = g_identifier(p_t);
let v829 = v828;
let v830 = g_key("struct", v829);
let v831 = rt_lookup(p_t, v830);
if (rt_eq(v831, "")) {
g_error(p_t, "impl requires a record");
}
let v833 = g_key("impl", v823);
let v834 = g_key(v833, v829);
let v835 = v834;
let v836 = rt_lookup(p_t, v835);
if (!rt_eq(v836, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v838 = rt_concat(v829, "::");
let v839 = v838;
g_requireToken(p_t, "{");
let v840 = g_scan(p_t, p_file, v839, p_index, true);
let v841 = v840;
g_requireToken(p_t, "}");
let v842 = rt_lookup(p_t, v825);
let v843 = rt_number(v842);
let v844 = v843;
let v845 = rt_sub(v841, p_index);
if ((v845!=v844)) {
g_error(p_t, "wrong method count");
}
let v847 = rt_dictionary();
let v848 = v847;
let v849 = p_index;
while (true) {
if (!((v849<v841))) break;
let v851 = rt_digits(v849);
let v852 = g_key("function", v851);
let v853 = rt_lookup(p_t, v852);
let v854 = v853;
rt_put(v848, v854, "yes");
let v855 = rt_add(v849, 1n);
v849 = v855;
}
let v856 = 0n;
while (true) {
if (!((v856<v844))) break;
let v858 = rt_digits(v856);
let v859 = g_key(v825, v858);
let v860 = rt_lookup(p_t, v859);
let v861 = v860;
let v862 = g_key(v825, v861);
let v863 = v862;
let v864 = rt_concat(v839, v861);
let v865 = v864;
let v866 = rt_lookup(v848, v865);
if (rt_eq(v866, "")) {
let v868 = rt_concat("missing interface method ", v865);
g_error(p_t, v868);
}
let v869 = g_key("generic", v865);
let v870 = rt_lookup(p_t, v869);
if (!rt_eq(v870, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v872 = g_key("arity", v863);
let v873 = rt_lookup(p_t, v872);
let v874 = v873;
let v875 = g_key("arity", v865);
let v876 = rt_lookup(p_t, v875);
if (!rt_eq(v876, v874)) {
let v878 = rt_concat("wrong parameter count for ", v865);
g_error(p_t, v878);
}
let v879 = 0n;
while (true) {
let v880 = rt_number(v874);
if (!((v879<v880))) break;
let v882 = g_parameterKind(p_t, v863, v879);
let v883 = g_concreteSelf(v882, v829);
let v884 = g_parameterKind(p_t, v865, v879);
g_same(p_t, v883, v884);
let v885 = rt_add(v879, 1n);
v879 = v885;
}
let v886 = g_key("fn", v863);
let v887 = rt_lookup(p_t, v886);
let v888 = g_concreteSelf(v887, v829);
let v889 = g_key("fn", v865);
let v890 = rt_lookup(p_t, v889);
g_same(p_t, v888, v890);
let v891 = rt_add(v856, 1n);
v856 = v891;
}
rt_put(p_t, v835, "yes");
return v841;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v894 = p_index;
while (true) {
let v895 = g_peek(p_t);
let v896 = !rt_eq(v895, "");
if (v896) {
let v897 = p_inlineBody;
if (v897) {
let v898 = g_peek(p_t);
v897 = rt_eq(v898, "}"); }
v896 = (!v897); }
if (!(v896)) break;
let v900 = rt_eq(p_space, "");
if (v900) {
let v901 = g_accept(p_t, "interface");
v900 = v901; }
if (v900) {
g_interfaceDecl(p_t);
}
else {
let v903 = rt_eq(p_space, "");
if (v903) {
let v904 = g_accept(p_t, "impl");
v903 = v904; }
if (v903) {
let v906 = g_implementation(p_t, p_file, v894);
v894 = v906;
}
else {
let v907 = g_accept(p_t, "mod");
if (v907) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v910 = g_identifier(p_t);
let v911 = v910;
let v912 = g_key("module", v911);
let v913 = rt_lookup(p_t, v912);
if (!rt_eq(v913, "")) {
g_error(p_t, "duplicate module");
}
let v915 = g_key("module", v911);
rt_put(p_t, v915, "yes");
let v916 = rt_concat(v911, "::");
let v917 = v916;
let v918 = g_accept(p_t, ";");
if (v918) {
let v920 = rt_lookup(p_t, "pos");
let v921 = v920;
let v922 = g_sibling(p_file, v911);
let v923 = v922;
if (rt_eq(p_file, v923)) {
g_error(p_t, "cannot import current file");
}
let v925 = rt_readText(v923);
g_lex(p_t, v923, v925);
let v926 = g_scan(p_t, v923, v917, v894, false);
v894 = v926;
rt_put(p_t, "pos", v921);
}
else {
g_requireToken(p_t, "{");
let v928 = g_scan(p_t, p_file, v917, v894, true);
v894 = v928;
g_requireToken(p_t, "}");
}
}
else {
let v929 = rt_eq(p_space, "");
if (v929) {
let v930 = g_accept(p_t, "enum");
v929 = v930; }
if (v929) {
g_enumeration(p_t);
}
else {
let v932 = g_accept(p_t, "struct");
if (v932) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v936 = g_accept(p_t, "async");
let v937 = v936;
g_requireToken(p_t, "fn");
let v938 = g_identifier(p_t);
let v939 = rt_concat(p_space, v938);
let v940 = v939;
if (v937) {
let v942 = rt_lookup(p_t, "web");
if (rt_eq(v942, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v944 = g_key("async", v940);
rt_put(p_t, v944, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v945 = rt_eq(v940, "Some");
if (!v945) {
v945 = rt_eq(v940, "None"); }
let v946 = v945;
if (!v946) {
v946 = rt_eq(v940, "print"); }
let v947 = v946;
if (!v947) {
v947 = rt_eq(v940, "Ok"); }
let v948 = v947;
if (!v948) {
v948 = rt_eq(v940, "Err"); }
if (v948) {
g_error(p_t, "reserved function name");
}
let v950 = rt_digits(v894);
let v951 = rt_concat("module_fn_", v950);
let v952 = v951;
if (rt_eq(p_space, "")) {
let v954 = rt_concat("g_", v940);
v952 = v954;
}
let v955 = g_key("symbol", v940);
rt_put(p_t, v955, v952);
let v956 = g_key("space", v940);
rt_put(p_t, v956, p_space);
let v957 = g_accept(p_t, "<");
let v958 = v957;
if (v958) {
let v960 = g_identifier(p_t);
let v961 = v960;
rt_put(p_t, "typeVar", v961);
rt_put(p_t, "concrete", "Generic");
let v962 = g_key("generic", v940);
rt_put(p_t, v962, v961);
let v963 = g_accept(p_t, ":");
if (v963) {
let v965 = g_identifier(p_t);
let v966 = v965;
let v967 = g_key("interface", v966);
let v968 = rt_lookup(p_t, v967);
if (rt_eq(v968, "")) {
g_error(p_t, "unknown interface bound");
}
let v970 = g_key("constraint", v940);
rt_put(p_t, v970, v966);
}
g_requireToken(p_t, ">");
let v971 = g_key("template", v940);
let v972 = rt_lookup(p_t, "pos");
rt_put(p_t, v971, v972);
}
let v973 = g_signature(p_t, v940);
let v974 = v973;
rt_put(p_t, "typeVar", "");
if (v958) {
let v976 = g_key("param", v940);
let v977 = g_key(v976, "0");
let v978 = rt_lookup(p_t, v977);
let v979 = v978;
let v980 = g_key("parameter", v940);
let v981 = g_key(v980, v979);
let v982 = rt_lookup(p_t, v981);
if (!rt_eq(v982, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v984 = rt_digits(v894);
let v985 = g_key("function", v984);
rt_put(p_t, v985, v940);
let v986 = g_key("header", v940);
rt_put(p_t, v986, v974);
let v987 = g_key("body", v940);
let v988 = rt_lookup(p_t, "pos");
rt_put(p_t, v987, v988);
let v989 = g_native(p_t);
let v990 = v989;
if (v990) {
v990 = (!v958); }
if (v990) {
let v992 = rt_lookup(p_t, "prototypes");
let v993 = g_cat(v992, v974, ";\n");
rt_put(p_t, "prototypes", v993);
}
let v994 = rt_add(v894, 1n);
v894 = v994;
g_requireToken(p_t, "{");
let v995 = 1n;
while (true) {
if (!((v995>0n))) break;
let v997 = g_take(p_t);
let v998 = v997;
if (rt_eq(v998, "{")) {
let v1000 = rt_add(v995, 1n);
v995 = v1000;
}
if (rt_eq(v998, "}")) {
let v1002 = rt_sub(v995, 1n);
v995 = v1002;
}
}
}
}
}
}
}
}
return v894;
}
function g_fresh(p_t) {
let v1005 = rt_lookup(p_t, "counter");
let v1006 = rt_number(v1005);
let v1007 = rt_add(v1006, 1n);
let v1008 = rt_digits(v1007);
let v1009 = v1008;
rt_put(p_t, "counter", v1009);
let v1010 = rt_concat("v", v1009);
return v1010;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1013 = rt_lookup(p_t, "scope");
let v1014 = g_key(v1013, p_name);
let v1015 = v1014;
let v1016 = rt_lookup(p_t, v1015);
if (!rt_eq(v1016, "")) {
let v1018 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1018);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1015, p_code);
let v1020 = g_key("kind", p_code);
rt_put(p_t, v1020, p_k);
if (p_mutable) {
let v1022 = g_key("mut", p_code);
rt_put(p_t, v1022, "yes");
}
}
function g_findBinding(p_t, p_name) {
let v1025 = rt_lookup(p_t, "scope");
let v1026 = v1025;
while (true) {
if (!(!rt_eq(v1026, ""))) break;
let v1028 = g_key(v1026, p_name);
let v1029 = rt_lookup(p_t, v1028);
let v1030 = v1029;
if (!rt_eq(v1030, "")) {
return v1030;
}
let v1032 = g_key("parent", v1026);
let v1033 = rt_lookup(p_t, v1032);
v1026 = v1033;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v1036 = g_findBinding(p_t, p_name);
let v1037 = v1036;
if (rt_eq(v1037, "")) {
let v1039 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v1039);
}
let v1040 = g_key("kind", v1037);
let v1041 = rt_lookup(p_t, v1040);
let v1042 = v1041;
let v1043 = rt_lookup(p_t, "lambda");
let v1044 = !rt_eq(v1043, "");
if (v1044) {
v1044 = !rt_eq(v1037, "arg"); }
if (v1044) {
g_same(p_t, "Int", v1042);
let v1046 = rt_lookup(p_t, "captureCount");
let v1047 = v1046;
let v1048 = rt_lookup(p_t, "captures");
let v1049 = g_cat(v1048, ",", v1037);
rt_put(p_t, "captures", v1049);
let v1050 = rt_number(v1047);
let v1051 = rt_add(v1050, 1n);
let v1052 = rt_digits(v1051);
rt_put(p_t, "captureCount", v1052);
let v1053 = g_cat("env[", v1047, "]");
let v1054 = g_Expr(v1042, v1053);
return v1054;
}
let v1055 = g_Expr(v1042, v1037);
return v1055;
}
function g_storeTemp(p_t, p_k, p_code) {
let v1058 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1058, "")) {
let v1060 = g_Expr(p_k, p_code);
return v1060;
}
if (rt_eq(p_k, "Unit")) {
let v1062 = rt_concat(p_code, ";");
g_emit(p_t, v1062);
let v1063 = g_Expr("Unit", "");
return v1063;
}
let v1064 = g_fresh(p_t);
let v1065 = g_localSlot(p_t, p_k, v1064);
let v1066 = v1065;
let v1067 = g_declaration(p_t, p_k, v1066);
let v1068 = rt_concat(p_code, ";");
let v1069 = g_cat(v1067, " = ", v1068);
g_emit(p_t, v1069);
g_root(p_t, p_k, v1066);
let v1070 = g_Expr(p_k, v1066);
return v1070;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v1073 = g_native(p_t);
if (v1073) {
let v1075 = g_typename(p_k);
let v1076 = g_cat("(", v1075, "){");
let v1077 = v1076;
if (p_ok) {
let v1079 = rt_concat(v1077, ".ok=true,.val=");
let v1080 = g_cat(v1079, p_value, "}");
return v1080;
}
let v1081 = rt_concat(v1077, ".ok=false,.err=");
let v1082 = g_cat(v1081, p_value, "}");
return v1082;
}
if (p_ok) {
let v1084 = g_cat("({ok:true,val:", p_value, "})");
return v1084;
}
let v1085 = g_cat("({ok:false,err:", p_value, "})");
return v1085;
}
function g_specialize(p_t, p_name, p_k) {
let v1088 = g_key("generic", p_name);
let v1089 = rt_lookup(p_t, v1088);
let v1090 = v1089;
if (rt_eq(v1090, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v1093 = g_key("constraint", p_name);
let v1094 = rt_lookup(p_t, v1093);
let v1095 = v1094;
let v1096 = !rt_eq(v1095, "");
if (v1096) {
let v1097 = g_key("impl", v1095);
let v1098 = g_key(v1097, p_k);
let v1099 = rt_lookup(p_t, v1098);
v1096 = rt_eq(v1099, ""); }
if (v1096) {
let v1101 = g_cat(p_k, " does not implement ", v1095);
g_error(p_t, v1101);
}
let v1102 = g_key(p_name, p_k);
let v1103 = v1102;
let v1104 = g_key("fn", v1103);
let v1105 = rt_lookup(p_t, v1104);
if (!rt_eq(v1105, "")) {
return v1103;
}
let v1107 = rt_lookup(p_t, "count");
let v1108 = v1107;
let v1109 = rt_lookup(p_t, "pos");
let v1110 = v1109;
let v1111 = rt_lookup(p_t, "typeVar");
let v1112 = v1111;
let v1113 = rt_lookup(p_t, "concrete");
let v1114 = v1113;
rt_put(p_t, "typeVar", v1090);
rt_put(p_t, "concrete", p_k);
let v1115 = g_key("template", p_name);
let v1116 = rt_lookup(p_t, v1115);
rt_put(p_t, "pos", v1116);
let v1117 = g_key("symbol", v1103);
let v1118 = rt_concat("instance_", v1108);
rt_put(p_t, v1117, v1118);
let v1119 = g_key("async", v1103);
let v1120 = g_key("async", p_name);
let v1121 = rt_lookup(p_t, v1120);
rt_put(p_t, v1119, v1121);
let v1122 = g_signature(p_t, v1103);
let v1123 = v1122;
let v1124 = g_key("function", v1108);
rt_put(p_t, v1124, v1103);
let v1125 = g_key("header", v1103);
rt_put(p_t, v1125, v1123);
let v1126 = g_key("body", v1103);
let v1127 = rt_lookup(p_t, "pos");
rt_put(p_t, v1126, v1127);
let v1128 = g_key("space", v1103);
let v1129 = g_key("space", p_name);
let v1130 = rt_lookup(p_t, v1129);
rt_put(p_t, v1128, v1130);
let v1131 = g_key("substitution", v1103);
rt_put(p_t, v1131, v1090);
let v1132 = g_key("actual", v1103);
rt_put(p_t, v1132, p_k);
let v1133 = rt_number(v1108);
let v1134 = rt_add(v1133, 1n);
let v1135 = rt_digits(v1134);
rt_put(p_t, "count", v1135);
let v1136 = g_native(p_t);
if (v1136) {
let v1138 = rt_lookup(p_t, "prototypes");
let v1139 = g_cat(v1138, v1123, ";\n");
rt_put(p_t, "prototypes", v1139);
}
rt_put(p_t, "typeVar", v1112);
rt_put(p_t, "concrete", v1114);
rt_put(p_t, "pos", v1110);
return v1103;
}
function g_showTypes(p_types) {
let v1142 = rt_dictionary();
let v1143 = v1142;
let v1144 = 0n;
let v1145 = 0n;
while (true) {
let v1146 = rt_bytes(p_types);
if (!((v1145<v1146))) break;
let v1148 = rt_byteAt(p_types, v1145);
if ((v1148==58n)) {
if ((v1144!=0n)) {
rt_pushText(v1143, ", ");
}
let v1151 = rt_cut(p_types, v1144, v1145);
rt_pushText(v1143, v1151);
let v1152 = rt_add(v1145, 1n);
v1144 = v1152;
}
let v1153 = rt_add(v1145, 1n);
v1145 = v1153;
}
let v1154 = rt_finish(v1143);
let v1155 = g_cat("(", v1154, ")");
return v1155;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1158 = "";
let v1159 = "";
let v1160 = p_receiver.m_kind;
if (!rt_eq(v1160, "")) {
let v1162 = rt_concat(v1160, ":");
v1158 = v1162;
v1159 = p_receiver.m_code;
}
let v1163 = "";
let v1164 = g_accept(p_t, ")");
if ((!v1164)) {
let v1166 = true;
while (true) {
if (!(v1166)) break;
let v1168 = g_expression(p_t, 1n);
let v1169 = v1168;
if (!rt_eq(v1160, "")) {
v1163 = v1169.m_code;
}
if (rt_eq(v1169.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1160, "")) {
v1160 = v1169.m_kind;
}
if (!rt_eq(v1159, "")) {
let v1174 = rt_concat(v1159, ", ");
v1159 = v1174;
}
let v1175 = rt_concat(v1159, v1169.m_code);
v1159 = v1175;
let v1176 = g_cat(v1158, v1169.m_kind, ":");
v1158 = v1176;
let v1177 = g_accept(p_t, ",");
v1166 = v1177;
}
g_requireToken(p_t, ")");
}
let v1178 = g_parsingTemplate(p_t);
if (v1178) {
let v1180 = g_Expr("Generic", "");
return v1180;
}
let v1181 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1181, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v1183 = g_findBinding(p_t, p_original);
let v1184 = v1183;
let v1185 = !rt_eq(v1184, "");
if (v1185) {
let v1186 = g_key("kind", v1184);
let v1187 = rt_lookup(p_t, v1186);
v1185 = rt_eq(v1187, "IntFn"); }
if (v1185) {
g_same(p_t, "Int:", v1158);
let v1189 = g_cat("rt_apply(", v1184, ", ");
let v1190 = g_cat(v1189, v1159, ")");
let v1191 = g_storeTemp(p_t, "Int", v1190);
return v1191;
}
if (rt_eq(p_original, "Some")) {
let v1193 = rt_eq(v1160, "");
if (!v1193) {
let v1194 = rt_concat(v1160, ":");
v1193 = !rt_eq(v1158, v1194); }
if (v1193) {
g_error(p_t, "Some expects one value");
}
let v1196 = g_optionKind(p_t, v1160);
let v1197 = v1196;
let v1198 = g_variant(p_t, v1197, true, v1159);
let v1199 = g_storeTemp(p_t, v1197, v1198);
return v1199;
}
let v1200 = g_key("element", v1160);
let v1201 = rt_lookup(p_t, v1200);
let v1202 = v1201;
let v1203 = !rt_eq(v1202, "");
if (v1203) {
let v1204 = rt_eq(p_original, "len");
if (!v1204) {
v1204 = rt_eq(p_original, "append"); }
let v1205 = v1204;
if (!v1205) {
v1205 = rt_eq(p_original, "index"); }
v1203 = v1205; }
if (v1203) {
if (rt_eq(p_original, "len")) {
let v1208 = rt_concat(v1160, ":");
g_same(p_t, v1208, v1158);
let v1209 = g_native(p_t);
if (v1209) {
let v1211 = rt_concat(v1159, ".size");
let v1212 = g_Expr("Int", v1211);
return v1212;
}
let v1213 = g_cat("rt_len(", v1159, ")");
let v1214 = g_storeTemp(p_t, "Int", v1213);
return v1214;
}
if (rt_eq(p_original, "index")) {
let v1216 = rt_concat(v1160, ":Int:");
g_same(p_t, v1216, v1158);
let v1217 = g_vectorIndex(p_t, v1202, v1159);
return v1217;
}
let v1218 = rt_concat(v1202, ":");
let v1219 = g_cat(v1160, ":", v1218);
g_same(p_t, v1219, v1158);
let v1220 = g_native(p_t);
if ((!v1220)) {
let v1222 = g_cat("rt_append(", v1159, ")");
let v1223 = g_storeTemp(p_t, v1160, v1222);
return v1223;
}
let v1224 = rt_bytes(v1159);
let v1225 = rt_bytes(v1163);
let v1226 = rt_sub(v1224, v1225);
let v1227 = rt_sub(v1226, 2n);
let v1228 = rt_cut(v1159, 0n, v1227);
let v1229 = v1228;
let v1230 = g_typename(v1202);
let v1231 = g_cat("(", v1230, "[]){");
let v1232 = v1231;
let v1233 = g_cat("rt_extend(", v1229, ", ");
let v1234 = rt_concat(v1163, "})");
let v1235 = g_cat(v1233, v1232, v1234);
let v1236 = g_storeTemp(p_t, v1160, v1235);
return v1236;
}
let v1237 = g_specialize(p_t, p_original, v1160);
let v1238 = v1237;
let v1239 = rt_eq(v1238, "Ok");
if (!v1239) {
v1239 = rt_eq(v1238, "Err"); }
if (v1239) {
let v1241 = rt_lookup(p_t, "return");
let v1242 = v1241;
let v1243 = g_key("payload", v1242);
let v1244 = rt_lookup(p_t, v1243);
let v1245 = v1244;
if (rt_eq(v1245, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1238, "Ok")) {
let v1248 = rt_concat(v1245, ":");
g_same(p_t, v1248, v1158);
}
else {
g_same(p_t, "Str:", v1158);
}
let v1250 = g_variant(p_t, v1242, rt_eq(v1238, "Ok"), v1159);
let v1251 = g_storeTemp(p_t, v1242, v1250);
return v1251;
}
if (rt_eq(v1238, "print")) {
let v1253 = !rt_eq(v1158, "F32:");
if (v1253) {
v1253 = !rt_eq(v1158, "F64:"); }
let v1254 = v1253;
if (v1254) {
v1254 = !rt_eq(v1158, "Int:"); }
let v1255 = v1254;
if (v1255) {
v1255 = !rt_eq(v1158, "UInt:"); }
let v1256 = v1255;
if (v1256) {
v1256 = !rt_eq(v1158, "Byte:"); }
let v1257 = v1256;
if (v1257) {
v1257 = !rt_eq(v1158, "Str:"); }
let v1258 = v1257;
if (v1258) {
v1258 = !rt_eq(v1158, "Bool:"); }
if (v1258) {
g_error(p_t, "print expects one scalar");
}
let v1260 = "rt_printStr";
if (rt_eq(v1158, "Int:")) {
v1260 = "rt_printInt";
}
let v1262 = rt_eq(v1158, "UInt:");
if (!v1262) {
v1262 = rt_eq(v1158, "Byte:"); }
if (v1262) {
v1260 = "rt_printUInt";
}
if (rt_eq(v1158, "Bool:")) {
v1260 = "rt_printBool";
}
if (rt_eq(v1158, "F32:")) {
v1260 = "rt_printF32";
}
if (rt_eq(v1158, "F64:")) {
v1260 = "rt_printF64";
}
let v1267 = rt_concat(v1159, ")");
let v1268 = g_cat(v1260, "(", v1267);
let v1269 = g_storeTemp(p_t, "Unit", v1268);
return v1269;
}
let v1270 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1270, "")) {
let v1272 = rt_eq(v1238, "tasks::sleep");
if (!v1272) {
v1272 = rt_eq(v1238, "tasks::yield_now"); }
if (v1272) {
let v1274 = "rt_taskYield";
if (rt_eq(v1238, "tasks::sleep")) {
g_same(p_t, "Int:", v1158);
v1274 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1158);
}
let v1277 = g_taskKind(p_t, "Unit");
let v1278 = rt_concat(v1159, ")");
let v1279 = g_cat(v1274, "(", v1278);
let v1280 = g_storeTemp(p_t, v1277, v1279);
return v1280;
}
if (rt_eq(v1238, "tasks::ready")) {
let v1282 = g_isTask(v1160);
let v1283 = (!v1282);
if (!v1283) {
let v1284 = rt_concat(v1160, ":");
v1283 = !rt_eq(v1158, v1284); }
if (v1283) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1286 = g_cat("rt_taskReady(", v1159, ")");
let v1287 = g_storeTemp(p_t, "Bool", v1286);
return v1287;
}
}
let v1288 = g_key("fn", v1238);
let v1289 = rt_lookup(p_t, v1288);
let v1290 = v1289;
if (rt_eq(v1290, "")) {
let v1292 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1292);
}
let v1293 = g_key("async", v1238);
let v1294 = rt_lookup(p_t, v1293);
if (!rt_eq(v1294, "")) {
let v1296 = g_taskKind(p_t, v1290);
v1290 = v1296;
}
let v1297 = g_key("params", v1238);
let v1298 = rt_lookup(p_t, v1297);
let v1299 = v1298;
if (!rt_eq(v1299, v1158)) {
let v1301 = g_showTypes(v1299);
let v1302 = rt_concat("expected ", v1301);
let v1303 = g_showTypes(v1158);
let v1304 = g_cat(v1302, ", got ", v1303);
g_errorAt(p_t, p_token, v1304);
}
let v1305 = g_key("symbol", v1238);
let v1306 = rt_lookup(p_t, v1305);
let v1307 = v1306;
if (rt_eq(v1307, "")) {
let v1309 = rt_concat("g_", v1238);
v1307 = v1309;
}
let v1310 = g_key("builtin", v1238);
let v1311 = rt_lookup(p_t, v1310);
if (!rt_eq(v1311, "")) {
let v1313 = rt_bytes(v1238);
let v1314 = (v1313>=4n);
if (v1314) {
let v1315 = rt_cut(v1238, 0n, 4n);
v1314 = rt_eq(v1315, "host"); }
if (v1314) {
rt_put(p_t, "io", "yes");
let v1317 = rt_eq(v1238, "hostListen");
if (!v1317) {
v1317 = rt_eq(v1238, "hostPoll"); }
let v1318 = v1317;
if (!v1318) {
v1318 = rt_eq(v1238, "hostReply"); }
let v1319 = v1318;
if (!v1319) {
v1319 = rt_eq(v1238, "hostStop"); }
let v1320 = v1319;
if (!v1320) {
v1320 = rt_eq(v1238, "hostChannel"); }
if (v1320) {
rt_put(p_t, "serverHost", "yes");
}
let v1322 = rt_eq(v1238, "hostLaunch");
if (!v1322) {
v1322 = rt_eq(v1238, "hostJob"); }
let v1323 = v1322;
if (!v1323) {
v1323 = rt_eq(v1238, "hostSleep"); }
if (v1323) {
rt_put(p_t, "networkHost", "yes");
}
let v1325 = rt_eq(v1238, "hostDownload");
if (!v1325) {
v1325 = rt_eq(v1238, "hostReceive"); }
if (v1325) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1238, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1328 = rt_eq(v1238, "hostStream");
if (!v1328) {
v1328 = rt_eq(v1238, "hostChunk"); }
let v1329 = v1328;
if (!v1329) {
v1329 = rt_eq(v1238, "hostSend"); }
if (v1329) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1331 = rt_concat("rt_", v1238);
v1307 = v1331;
let v1332 = rt_bytes(v1238);
let v1333 = (v1332>4n);
if (v1333) {
let v1334 = rt_cut(v1238, 0n, 4n);
v1333 = rt_eq(v1334, "ui::"); }
if (v1333) {
let v1336 = rt_bytes(v1238);
let v1337 = rt_cut(v1238, 4n, v1336);
let v1338 = rt_concat("ui.", v1337);
v1307 = v1338;
}
}
let v1339 = g_native(p_t);
let v1340 = v1339;
if (v1340) {
let v1341 = g_key("struct", v1238);
let v1342 = rt_lookup(p_t, v1341);
v1340 = !rt_eq(v1342, ""); }
if (v1340) {
let v1344 = g_cat("(R_", v1238, "){");
let v1345 = g_cat(v1344, v1159, "}");
let v1346 = g_storeTemp(p_t, v1290, v1345);
return v1346;
}
let v1347 = rt_concat(v1159, ")");
let v1348 = g_cat(v1307, "(", v1347);
let v1349 = g_storeTemp(p_t, v1290, v1348);
return v1349;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v1352 = g_native(p_t);
if ((!v1352)) {
let v1354 = g_cat("rt_index(", p_values, ")");
let v1355 = g_storeTemp(p_t, p_elem, v1354);
return v1355;
}
let v1356 = g_typename(p_elem);
let v1357 = g_cat("*(", v1356, " *)rt_element(");
let v1358 = g_cat(v1357, p_values, ")");
let v1359 = g_storeTemp(p_t, p_elem, v1358);
return v1359;
}
function g_listLiteral(p_t) {
let v1362 = rt_lookup(p_t, "hint");
let v1363 = g_key("element", v1362);
let v1364 = rt_lookup(p_t, v1363);
let v1365 = v1364;
rt_put(p_t, "hint", "");
let v1366 = "";
let v1367 = 0n;
let v1368 = true;
while (true) {
let v1369 = v1368;
if (v1369) {
let v1370 = g_peek(p_t);
v1369 = !rt_eq(v1370, "]"); }
if (!(v1369)) break;
let v1372 = g_expression(p_t, 1n);
let v1373 = v1372;
if (rt_eq(v1365, "")) {
v1365 = v1373.m_kind;
}
g_same(p_t, v1365, v1373.m_kind);
if ((v1367>0n)) {
let v1376 = rt_concat(v1366, ", ");
v1366 = v1376;
}
let v1377 = rt_concat(v1366, v1373.m_code);
v1366 = v1377;
let v1378 = rt_add(v1367, 1n);
v1367 = v1378;
let v1379 = g_accept(p_t, ",");
v1368 = v1379;
}
g_requireToken(p_t, "]");
if (rt_eq(v1365, "")) {
v1365 = "Int";
}
let v1381 = g_listKind(p_t, v1365);
let v1382 = v1381;
let v1383 = g_native(p_t);
if ((!v1383)) {
let v1385 = g_cat("[", v1366, "]");
let v1386 = g_storeTemp(p_t, v1382, v1385);
return v1386;
}
if (!rt_eq(v1365, "Int")) {
let v1388 = "NULL";
let v1389 = g_managed(v1365);
if (v1389) {
let v1391 = g_typename(v1365);
let v1392 = rt_concat("rt_trace_", v1391);
v1388 = v1392;
}
let v1393 = "NULL";
if ((v1367>0n)) {
let v1395 = g_typename(v1365);
let v1396 = g_cat("(", v1395, "[]){");
let v1397 = g_cat(v1396, v1366, "}");
v1393 = v1397;
}
let v1398 = g_typename(v1365);
let v1399 = g_cat("sizeof(", v1398, "), ");
let v1400 = v1399;
let v1401 = rt_digits(v1367);
let v1402 = g_cat(v1401, ", ", v1400);
let v1403 = g_cat(v1393, ", ", v1402);
let v1404 = v1403;
let v1405 = rt_concat(v1388, ")");
let v1406 = g_cat("rt_vector(", v1404, v1405);
let v1407 = g_storeTemp(p_t, v1382, v1406);
return v1407;
}
if ((v1367==0n)) {
let v1409 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1409;
}
let v1410 = g_cat("rt_list((Int[]){", v1366, "}, ");
let v1411 = v1410;
let v1412 = rt_digits(v1367);
let v1413 = g_cat(v1411, v1412, ")");
let v1414 = g_storeTemp(p_t, "Ints", v1413);
return v1414;
}
function g_quoteToken(p_t, p_word) {
let v1417 = g_native(p_t);
let v1418 = v1417;
let v1419 = rt_lookup(p_t, "web");
let v1420 = rt_eq(v1419, "yes");
let v1421 = (!v1418);
if (v1421) {
v1421 = (!v1420); }
if (v1421) {
return p_word;
}
let v1423 = rt_dictionary();
let v1424 = v1423;
let v1425 = 0n;
let v1426 = 0n;
while (true) {
let v1427 = rt_bytes(p_word);
if (!((v1426<v1427))) break;
let v1429 = rt_byteAt(p_word, v1426);
let v1430 = v1429;
let v1431 = v1418;
if (v1431) {
v1431 = (v1430==63n); }
let v1432 = v1431;
if (!v1432) {
let v1433 = v1420;
if (v1433) {
v1433 = (v1430==60n); }
v1432 = v1433; }
if (v1432) {
let v1435 = rt_cut(p_word, v1425, v1426);
rt_pushText(v1424, v1435);
if (v1418) {
rt_pushText(v1424, "\\?");
}
else {
rt_pushText(v1424, "\\x3c");
}
let v1438 = rt_add(v1426, 1n);
v1425 = v1438;
}
let v1439 = rt_add(v1426, 1n);
v1426 = v1439;
}
let v1440 = rt_cut(p_word, v1425, v1426);
rt_pushText(v1424, v1440);
let v1441 = rt_finish(v1424);
return v1441;
}
function g_suspend(p_t, p_job) {
let v1444 = rt_lookup(p_t, "suspends");
if (rt_eq(v1444, "")) {
g_error(p_t, "await requires async fn");
}
let v1446 = g_parsingTemplate(p_t);
if (v1446) {
let v1448 = g_Expr("Generic", "");
return v1448;
}
let v1449 = g_key("joined", p_job.m_kind);
let v1450 = rt_lookup(p_t, v1449);
let v1451 = v1450;
if (rt_eq(v1451, "")) {
g_error(p_t, "await expects a Task");
}
let v1453 = g_native(p_t);
if ((!v1453)) {
let v1455 = g_cat("(yield ", p_job.m_code, ")");
let v1456 = g_storeTemp(p_t, v1451, v1455);
return v1456;
}
let v1457 = rt_lookup(p_t, "counter");
let v1458 = rt_number(v1457);
let v1459 = rt_add(v1458, 1n);
let v1460 = rt_digits(v1459);
let v1461 = v1460;
rt_put(p_t, "counter", v1461);
let v1462 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1462);
let v1463 = g_cat("self->pc = ", v1461, "; return; case ");
let v1464 = g_cat(v1463, v1461, ":;");
g_emit(p_t, v1464);
let v1465 = g_Expr("Unit", "");
let v1466 = v1465;
if (!rt_eq(v1451, "Unit")) {
let v1468 = g_typename(v1451);
let v1469 = g_cat("*(", v1468, " *)self->wait->value");
let v1470 = g_storeTemp(p_t, v1451, v1469);
v1466 = v1470;
}
g_emit(p_t, "self->wait = NULL;");
return v1466;
}
function g_closure(p_t) {
let v1473 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1473, "")) {
g_error(p_t, "nested closure");
}
let v1475 = g_identifier(p_t);
let v1476 = v1475;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v1477 = g_fresh(p_t);
let v1478 = v1477;
let v1479 = rt_lookup(p_t, "scope");
let v1480 = v1479;
let v1481 = g_key("parent", v1478);
rt_put(p_t, v1481, v1480);
rt_put(p_t, "scope", v1478);
g_bind(p_t, v1476, "Int", "arg", false);
rt_put(p_t, "lambda", v1478);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v1482 = g_expression(p_t, 1n);
let v1483 = v1482;
g_same(p_t, "Int", v1483.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v1480);
let v1484 = rt_lookup(p_t, "captures");
let v1485 = v1484;
let v1486 = g_native(p_t);
if ((!v1486)) {
let v1488 = g_cat("((env)=>arg=>", v1483.m_code, ")([");
let v1489 = v1488;
let v1490 = g_cat(v1489, v1485, "])");
let v1491 = g_storeTemp(p_t, "IntFn", v1490);
return v1491;
}
let v1492 = rt_concat("lambda_", v1478);
let v1493 = v1492;
let v1494 = g_cat("static Int ", v1493, "(Int arg, const Int *env) { (void)env; return ");
let v1495 = v1494;
let v1496 = g_cat(v1495, v1483.m_code, "; }");
g_declareType(p_t, v1496);
let v1497 = g_cat("rt_closure(", v1493, ",(Int[]){");
let v1498 = g_cat(v1497, v1485, "},sizeof(Int)*");
let v1499 = v1498;
let v1500 = rt_lookup(p_t, "captureCount");
let v1501 = g_cat(v1499, v1500, ")");
let v1502 = g_storeTemp(p_t, "IntFn", v1501);
return v1502;
}
function g_interpolate(p_t, p_raw) {
let v1505 = 1n;
let v1506 = v1505;
let v1507 = "\"\"";
while (true) {
let v1508 = rt_bytes(p_raw);
let v1509 = rt_sub(v1508, 1n);
if (!((v1505<v1509))) break;
let v1511 = rt_byteAt(p_raw, v1505);
if ((v1511==123n)) {
let v1513 = rt_cut(p_raw, v1506, v1505);
let v1514 = g_cat("\"", v1513, "\"");
let v1515 = g_quoteToken(p_t, v1514);
let v1516 = v1515;
let v1517 = g_cat("rt_concat(", v1507, ",");
let v1518 = g_cat(v1517, v1516, ")");
v1507 = v1518;
let v1519 = rt_add(v1505, 1n);
v1505 = v1519;
let v1520 = v1505;
while (true) {
let v1521 = rt_bytes(p_raw);
let v1522 = rt_sub(v1521, 1n);
let v1523 = (v1505<v1522);
if (v1523) {
let v1524 = rt_byteAt(p_raw, v1505);
v1523 = (v1524!=125n); }
if (!(v1523)) break;
let v1526 = rt_add(v1505, 1n);
v1505 = v1526;
}
let v1527 = rt_bytes(p_raw);
let v1528 = rt_sub(v1527, 1n);
if ((v1505==v1528)) {
g_error(p_t, "unclosed interpolation");
}
let v1530 = rt_cut(p_raw, v1520, v1505);
let v1531 = rt_lookup(p_t, "pos");
let v1532 = g_variable(p_t, v1530, v1531);
let v1533 = v1532;
let v1534 = v1533.m_code;
if (rt_eq(v1533.m_kind, "Int")) {
let v1536 = g_cat("rt_digits(", v1534, ")");
v1534 = v1536;
}
else {
if (rt_eq(v1533.m_kind, "Bool")) {
let v1538 = g_cat("(", v1534, " ? \"true\" : \"false\")");
v1534 = v1538;
}
else {
g_same(p_t, "Str", v1533.m_kind);
}
}
let v1540 = g_cat("rt_concat(", v1507, ",");
let v1541 = g_cat(v1540, v1534, ")");
v1507 = v1541;
let v1542 = rt_add(v1505, 1n);
v1506 = v1542;
}
let v1543 = rt_add(v1505, 1n);
v1505 = v1543;
}
let v1544 = rt_cut(p_raw, v1506, v1505);
let v1545 = g_cat("\"", v1544, "\"");
let v1546 = g_quoteToken(p_t, v1545);
let v1547 = v1546;
let v1548 = g_cat("rt_concat(", v1507, ",");
let v1549 = g_cat(v1548, v1547, ")");
let v1550 = g_storeTemp(p_t, "Str", v1549);
return v1550;
}
function g_atom(p_t) {
let v1553 = rt_lookup(p_t, "lambda");
let v1554 = !rt_eq(v1553, "");
if (v1554) {
let v1555 = g_peek(p_t);
let v1556 = rt_byteAt(v1555, 0n);
let v1557 = g_letter(v1556);
v1554 = (!v1557); }
let v1558 = v1554;
if (v1558) {
let v1559 = g_peek(p_t);
let v1560 = rt_byteAt(v1559, 0n);
let v1561 = g_digit(v1560);
v1558 = (!v1561); }
let v1562 = v1558;
if (v1562) {
let v1563 = g_peek(p_t);
v1562 = !rt_eq(v1563, "("); }
let v1564 = v1562;
if (v1564) {
let v1565 = g_peek(p_t);
v1564 = !rt_eq(v1565, "-"); }
if (v1564) {
g_error(p_t, "expected integer closure operand");
}
let v1567 = g_accept(p_t, "|");
if (v1567) {
let v1569 = g_closure(p_t);
return v1569;
}
let v1570 = g_peek(p_t);
let v1571 = rt_eq(v1570, "f");
if (v1571) {
let v1572 = rt_lookup(p_t, "pos");
let v1573 = rt_number(v1572);
let v1574 = rt_add(v1573, 1n);
let v1575 = rt_digits(v1574);
let v1576 = rt_lookup(p_t, v1575);
let v1577 = rt_byteAt(v1576, 0n);
v1571 = (v1577==34n); }
if (v1571) {
let v1579 = g_take(p_t);
let v1580 = g_take(p_t);
let v1581 = g_interpolate(p_t, v1580);
return v1581;
}
let v1582 = g_accept(p_t, "None");
if (v1582) {
let v1584 = rt_lookup(p_t, "hint");
let v1585 = v1584;
let v1586 = g_key("optional", v1585);
let v1587 = rt_lookup(p_t, v1586);
if (rt_eq(v1587, "")) {
g_error(p_t, "None requires Option type");
}
let v1589 = g_native(p_t);
if (v1589) {
let v1591 = g_typename(v1585);
let v1592 = g_cat("(", v1591, "){0}");
let v1593 = g_storeTemp(p_t, v1585, v1592);
return v1593;
}
let v1594 = g_storeTemp(p_t, v1585, "({ok:false})");
return v1594;
}
let v1595 = g_accept(p_t, "await");
if (v1595) {
let v1597 = g_expression(p_t, 7n);
let v1598 = g_suspend(p_t, v1597);
return v1598;
}
let v1599 = g_accept(p_t, "[");
if (v1599) {
let v1601 = g_listLiteral(p_t);
return v1601;
}
let v1602 = g_accept(p_t, "(");
if (v1602) {
let v1604 = g_expression(p_t, 1n);
let v1605 = v1604;
g_requireToken(p_t, ")");
return v1605;
}
let v1606 = g_accept(p_t, "!");
if (v1606) {
let v1608 = g_expression(p_t, 7n);
let v1609 = v1608;
g_same(p_t, "Bool", v1609.m_kind);
let v1610 = g_cat("(!", v1609.m_code, ")");
let v1611 = g_Expr("Bool", v1610);
return v1611;
}
let v1612 = g_accept(p_t, "-");
if (v1612) {
let v1614 = g_expression(p_t, 7n);
let v1615 = v1614;
let v1616 = g_parsingTemplate(p_t);
let v1617 = v1616;
if (v1617) {
v1617 = rt_eq(v1615.m_kind, "Generic"); }
if (v1617) {
return v1615;
}
let v1619 = g_floating(v1615.m_kind);
if (v1619) {
let v1621 = g_cat("(-", v1615.m_code, ")");
let v1622 = g_Expr(v1615.m_kind, v1621);
return v1622;
}
g_same(p_t, "Int", v1615.m_kind);
let v1623 = g_cat("rt_neg(", v1615.m_code, ")");
let v1624 = g_storeTemp(p_t, "Int", v1623);
return v1624;
}
let v1625 = g_peek(p_t);
let v1626 = v1625;
let v1627 = rt_eq(v1626, "true");
if (!v1627) {
v1627 = rt_eq(v1626, "false"); }
if (v1627) {
let v1629 = g_take(p_t);
let v1630 = g_Expr("Bool", v1629);
return v1630;
}
let v1631 = rt_byteAt(v1626, 0n);
let v1632 = g_digit(v1631);
if (v1632) {
let v1634 = g_take(p_t);
let v1635 = g_key("floatKind", v1626);
let v1636 = rt_lookup(p_t, v1635);
let v1637 = v1636;
if (!rt_eq(v1637, "")) {
let v1639 = g_key("floatValue", v1626);
let v1640 = rt_lookup(p_t, v1639);
let v1641 = v1640;
if (rt_eq(v1637, "F32")) {
let v1643 = g_cat("rt_f32(", v1641, ")");
let v1644 = g_Expr(v1637, v1643);
return v1644;
}
let v1645 = g_Expr(v1637, v1641);
return v1645;
}
let v1646 = "Int";
let v1647 = v1626;
let v1648 = rt_bytes(v1626);
let v1649 = v1648;
let v1650 = rt_sub(v1649, 1n);
let v1651 = rt_byteAt(v1626, v1650);
if ((v1651==117n)) {
v1646 = "UInt";
let v1653 = rt_sub(v1649, 1n);
let v1654 = rt_cut(v1626, 0n, v1653);
v1647 = v1654;
}
else {
let v1655 = rt_sub(v1649, 2n);
let v1656 = rt_byteAt(v1626, v1655);
if ((v1656==117n)) {
v1646 = "Byte";
let v1658 = rt_sub(v1649, 2n);
let v1659 = rt_cut(v1626, 0n, v1658);
v1647 = v1659;
}
}
let v1660 = g_native(p_t);
if ((!v1660)) {
let v1662 = rt_concat(v1647, "n");
let v1663 = g_Expr(v1646, v1662);
return v1663;
}
if (rt_eq(v1646, "Int")) {
let v1665 = g_cat("INT64_C(", v1647, ")");
let v1666 = g_Expr(v1646, v1665);
return v1666;
}
let v1667 = g_cat("UINT64_C(", v1647, ")");
let v1668 = g_Expr(v1646, v1667);
return v1668;
}
let v1669 = rt_byteAt(v1626, 0n);
if ((v1669==34n)) {
let v1671 = g_take(p_t);
let v1672 = g_quoteToken(p_t, v1671);
let v1673 = g_Expr("Str", v1672);
return v1673;
}
let v1674 = rt_lookup(p_t, "pos");
let v1675 = v1674;
let v1676 = g_identifier(p_t);
let v1677 = v1676;
let v1678 = g_accept(p_t, "::");
if (v1678) {
let v1680 = v1677;
let v1681 = g_identifier(p_t);
let v1682 = g_cat(v1677, "::", v1681);
v1677 = v1682;
let v1683 = g_key("enum", v1680);
let v1684 = rt_lookup(p_t, v1683);
if (!rt_eq(v1684, "")) {
let v1686 = g_key("case", v1677);
let v1687 = rt_lookup(p_t, v1686);
let v1688 = v1687;
if (rt_eq(v1688, "")) {
g_errorAt(p_t, v1675, "unknown enum variant");
}
let v1690 = g_native(p_t);
if (v1690) {
let v1692 = g_Expr(v1680, v1688);
return v1692;
}
let v1693 = rt_concat(v1688, "n");
let v1694 = g_Expr(v1680, v1693);
return v1694;
}
}
let v1695 = g_accept(p_t, "(");
if (v1695) {
let v1697 = rt_lookup(p_t, "currentSpace");
let v1698 = rt_concat(v1697, v1677);
let v1699 = v1698;
let v1700 = g_key("fn", v1699);
let v1701 = rt_lookup(p_t, v1700);
if (!rt_eq(v1701, "")) {
v1677 = v1699;
}
let v1703 = g_Expr("", "");
let v1704 = g_call(p_t, v1677, v1703, v1675);
return v1704;
}
let v1705 = g_variable(p_t, v1677, v1675);
return v1705;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1710 = rt_eq(p_op, "==");
if (!v1710) {
v1710 = rt_eq(p_op, "!="); }
if (v1710) {
return 3n;
}
let v1712 = rt_eq(p_op, "<");
if (!v1712) {
v1712 = rt_eq(p_op, ">"); }
let v1713 = v1712;
if (!v1713) {
v1713 = rt_eq(p_op, "<="); }
let v1714 = v1713;
if (!v1714) {
v1714 = rt_eq(p_op, ">="); }
if (v1714) {
return 4n;
}
let v1716 = rt_eq(p_op, "+");
if (!v1716) {
v1716 = rt_eq(p_op, "-"); }
if (v1716) {
return 5n;
}
let v1718 = rt_eq(p_op, "*");
if (!v1718) {
v1718 = rt_eq(p_op, "/"); }
let v1719 = v1718;
if (!v1719) {
v1719 = rt_eq(p_op, "%"); }
if (v1719) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1723 = g_parsingTemplate(p_t);
let v1724 = v1723;
if (v1724) {
let v1725 = rt_eq(p_a.m_kind, "Generic");
if (!v1725) {
v1725 = rt_eq(p_b.m_kind, "Generic"); }
v1724 = v1725; }
if (v1724) {
let v1727 = g_Expr("Generic", "");
return v1727;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1728 = g_floating(p_a.m_kind);
if (v1728) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1731 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1732 = g_cat("(", v1731, ")");
let v1733 = v1732;
let v1734 = g_precedence(p_op);
if ((v1734<=4n)) {
let v1736 = g_Expr("Bool", v1733);
return v1736;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1738 = g_cat("rt_f32(", v1733, ")");
v1733 = v1738;
}
let v1739 = g_storeTemp(p_t, p_a.m_kind, v1733);
return v1739;
}
let v1740 = rt_eq(p_op, "==");
if (!v1740) {
v1740 = rt_eq(p_op, "!="); }
if (v1740) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1743 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1743 = "!rt_eq(";
}
let v1745 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1746 = g_cat(v1743, v1745, ")");
let v1747 = g_Expr("Bool", v1746);
return v1747;
}
let v1748 = g_scalarInt(p_a.m_kind);
let v1749 = (!v1748);
if (v1749) {
v1749 = !rt_eq(p_a.m_kind, "Bool"); }
let v1750 = v1749;
if (v1750) {
let v1751 = g_key("enum", p_a.m_kind);
let v1752 = rt_lookup(p_t, v1751);
v1750 = rt_eq(v1752, ""); }
if (v1750) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1755 = g_scalarInt(p_a.m_kind);
if ((!v1755)) {
g_error(p_t, "expected integer operands");
}
}
let v1757 = g_precedence(p_op);
if ((v1757<=4n)) {
let v1759 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1760 = g_cat("(", v1759, ")");
let v1761 = g_Expr("Bool", v1760);
return v1761;
}
let v1762 = "add";
if (rt_eq(p_op, "-")) {
v1762 = "sub";
}
if (rt_eq(p_op, "*")) {
v1762 = "mul";
}
if (rt_eq(p_op, "/")) {
v1762 = "div";
}
if (rt_eq(p_op, "%")) {
v1762 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1768 = g_cat(p_a.m_kind, "_", v1762);
v1762 = v1768;
}
let v1769 = g_cat("rt_", v1762, "(");
let v1770 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1771 = g_cat(v1769, v1770, ")");
let v1772 = g_storeTemp(p_t, p_a.m_kind, v1771);
return v1772;
}
function g_expression(p_t, p_minRank) {
let v1775 = g_atom(p_t);
let v1776 = v1775;
while (true) {
let v1777 = g_peek(p_t);
let v1778 = rt_eq(v1777, ".");
if (!v1778) {
let v1779 = g_peek(p_t);
v1778 = rt_eq(v1779, "["); }
if (!(v1778)) break;
let v1781 = g_accept(p_t, "[");
if (v1781) {
let v1783 = g_key("element", v1776.m_kind);
let v1784 = rt_lookup(p_t, v1783);
let v1785 = v1784;
if (rt_eq(v1785, "")) {
g_same(p_t, "Ints", v1776.m_kind);
}
let v1787 = g_expression(p_t, 1n);
let v1788 = v1787;
g_same(p_t, "Int", v1788.m_kind);
g_requireToken(p_t, "]");
if (rt_eq(v1785, "")) {
let v1790 = g_cat(v1776.m_code, ", ", v1788.m_code);
let v1791 = g_cat("rt_index(", v1790, ")");
let v1792 = g_storeTemp(p_t, "Int", v1791);
v1776 = v1792;
}
else {
let v1794 = g_cat(v1776.m_code, ", ", v1788.m_code);
let v1795 = g_vectorIndex(p_t, v1785, v1794);
v1776 = v1795;
}
}
else {
g_requireToken(p_t, ".");
let v1797 = rt_lookup(p_t, "pos");
let v1798 = v1797;
let v1799 = g_identifier(p_t);
let v1800 = v1799;
let v1801 = rt_eq(v1800, "await");
if (v1801) {
let v1802 = g_isTask(v1776.m_kind);
let v1803 = v1802;
if (!v1803) {
let v1804 = g_parsingTemplate(p_t);
v1803 = v1804; }
v1801 = v1803; }
if (v1801) {
let v1806 = g_suspend(p_t, v1776);
v1776 = v1806;
}
else {
let v1807 = g_accept(p_t, "(");
if (v1807) {
let v1809 = g_cat(v1776.m_kind, "::", v1800);
let v1810 = g_call(p_t, v1809, v1776, v1798);
v1776 = v1810;
}
else {
let v1811 = g_parsingTemplate(p_t);
if (v1811) {
let v1813 = g_Expr("Generic", "");
v1776 = v1813;
}
else {
let v1815 = g_key("field", v1776.m_kind);
let v1816 = g_key(v1815, v1800);
let v1817 = rt_lookup(p_t, v1816);
let v1818 = v1817;
if (rt_eq(v1818, "")) {
let v1820 = rt_concat("unknown field ", v1800);
g_errorAt(p_t, v1798, v1820);
}
let v1821 = g_cat(v1776.m_code, ".m_", v1800);
let v1822 = g_Expr(v1818, v1821);
v1776 = v1822;
}
}
}
}
}
while (true) {
let v1823 = g_peek(p_t);
let v1824 = g_precedence(v1823);
if (!((v1824>=p_minRank))) break;
let v1826 = g_take(p_t);
let v1827 = v1826;
let v1828 = rt_lookup(p_t, "lambda");
let v1829 = !rt_eq(v1828, "");
if (v1829) {
let v1830 = g_precedence(v1827);
v1829 = (v1830<5n); }
if (v1829) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v1832 = g_precedence(v1827);
let v1833 = v1832;
if ((v1833<=2n)) {
g_same(p_t, "Bool", v1776.m_kind);
let v1835 = g_storeTemp(p_t, "Bool", v1776.m_code);
let v1836 = v1835;
let v1837 = v1836.m_code;
if (rt_eq(v1827, "||")) {
let v1839 = rt_concat("!", v1837);
v1837 = v1839;
}
let v1840 = g_cat("if (", v1837, ") {");
g_emit(p_t, v1840);
let v1841 = g_saveRoots(p_t);
let v1842 = v1841;
let v1843 = rt_add(v1833, 1n);
let v1844 = g_expression(p_t, v1843);
let v1845 = v1844;
g_same(p_t, "Bool", v1845.m_kind);
let v1846 = g_native(p_t);
if (v1846) {
let v1848 = rt_concat(v1845.m_code, ";");
let v1849 = g_cat(v1836.m_code, " = ", v1848);
g_emit(p_t, v1849);
g_restoreRoots(p_t, v1842);
g_emit(p_t, "}");
}
else {
let v1851 = rt_concat(v1845.m_code, "; }");
let v1852 = g_cat(v1836.m_code, " = ", v1851);
g_emit(p_t, v1852);
}
v1776 = v1836;
}
else {
let v1854 = rt_add(v1833, 1n);
let v1855 = g_expression(p_t, v1854);
let v1856 = v1855;
let v1857 = g_combine(p_t, v1827, v1776, v1856);
v1776 = v1857;
}
}
return v1776;
}
function g_conditional(p_t) {
let v1860 = g_expression(p_t, 1n);
let v1861 = v1860;
g_same(p_t, "Bool", v1861.m_kind);
let v1862 = g_cat("if (", v1861.m_code, ") {");
g_emit(p_t, v1862);
let v1863 = g_block(p_t);
let v1864 = v1863;
g_emit(p_t, "}");
let v1865 = g_accept(p_t, "else");
if ((!v1865)) {
return false;
}
g_emit(p_t, "else {");
let v1867 = false;
let v1868 = g_accept(p_t, "if");
if (v1868) {
let v1870 = g_conditional(p_t);
v1867 = v1870;
}
else {
let v1872 = g_block(p_t);
v1867 = v1872;
}
g_emit(p_t, "}");
let v1873 = v1864;
if (v1873) {
v1873 = v1867; }
return v1873;
}
function g_matchArms(p_t) {
let v1876 = g_expression(p_t, 1n);
let v1877 = v1876;
let v1878 = g_storeTemp(p_t, v1877.m_kind, v1877.m_code);
let v1879 = v1878;
g_requireToken(p_t, "{");
let v1880 = rt_dictionary();
let v1881 = v1880;
let v1882 = true;
let v1883 = false;
let v1884 = true;
while (true) {
let v1885 = g_peek(p_t);
if (!(!rt_eq(v1885, "}"))) break;
if (v1883) {
g_error(p_t, "unreachable match arm");
}
let v1888 = "";
if ((!v1882)) {
v1888 = "else ";
}
let v1890 = rt_lookup(p_t, "scope");
let v1891 = v1890;
let v1892 = g_key("payload", v1879.m_kind);
let v1893 = rt_lookup(p_t, v1892);
let v1894 = v1893;
let v1895 = g_accept(p_t, "_");
if (v1895) {
v1883 = true;
let v1897 = rt_concat(v1888, "{");
g_emit(p_t, v1897);
}
else {
let v1898 = g_key("enum", v1879.m_kind);
let v1899 = rt_lookup(p_t, v1898);
if (!rt_eq(v1899, "")) {
let v1901 = g_peek(p_t);
let v1902 = !rt_eq(v1901, v1879.m_kind);
if (!v1902) {
let v1903 = rt_lookup(p_t, "pos");
let v1904 = rt_number(v1903);
let v1905 = rt_add(v1904, 1n);
let v1906 = rt_digits(v1905);
let v1907 = rt_lookup(p_t, v1906);
v1902 = !rt_eq(v1907, "::"); }
if (v1902) {
g_error(p_t, "expected qualified enum variant");
}
let v1909 = g_atom(p_t);
let v1910 = v1909;
g_same(p_t, v1879.m_kind, v1910.m_kind);
let v1911 = rt_hasKey(v1881, v1910.m_code);
if (v1911) {
g_error(p_t, "duplicate enum arm");
}
rt_put(v1881, v1910.m_code, "yes");
let v1913 = 1n;
let v1914 = rt_hasKey(v1881, "count");
if (v1914) {
let v1916 = rt_lookup(v1881, "count");
let v1917 = rt_number(v1916);
let v1918 = rt_add(v1917, 1n);
v1913 = v1918;
}
let v1919 = rt_digits(v1913);
rt_put(v1881, "count", v1919);
let v1920 = rt_digits(v1913);
let v1921 = g_key("enum", v1879.m_kind);
let v1922 = rt_lookup(p_t, v1921);
v1883 = rt_eq(v1920, v1922);
if (v1883) {
let v1924 = rt_concat(v1888, "{");
g_emit(p_t, v1924);
}
else {
let v1926 = rt_concat(v1888, "if (");
let v1927 = g_cat(v1879.m_code, "==", v1910.m_code);
let v1928 = g_cat(v1926, v1927, ") {");
g_emit(p_t, v1928);
}
}
else {
let v1929 = g_key("optional", v1879.m_kind);
let v1930 = rt_lookup(p_t, v1929);
if (!rt_eq(v1930, "")) {
let v1932 = g_take(p_t);
let v1933 = v1932;
let v1934 = !rt_eq(v1933, "Some");
if (v1934) {
v1934 = !rt_eq(v1933, "None"); }
if (v1934) {
g_error(p_t, "expected Some or None");
}
let v1936 = rt_hasKey(v1881, v1933);
if (v1936) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v1881, v1933, "yes");
let v1938 = rt_concat(v1879.m_code, ".ok");
let v1939 = v1938;
if (rt_eq(v1933, "Some")) {
g_requireToken(p_t, "(");
let v1941 = g_identifier(p_t);
let v1942 = v1941;
g_requireToken(p_t, ")");
let v1943 = g_fresh(p_t);
let v1944 = v1943;
let v1945 = g_key("parent", v1944);
rt_put(p_t, v1945, v1891);
rt_put(p_t, "scope", v1944);
let v1946 = g_key("optional", v1879.m_kind);
let v1947 = rt_lookup(p_t, v1946);
let v1948 = rt_concat(v1879.m_code, ".val");
g_bind(p_t, v1942, v1947, v1948, false);
}
else {
let v1950 = rt_concat("!", v1939);
v1939 = v1950;
}
if (v1882) {
let v1952 = g_cat("if (", v1939, ") {");
g_emit(p_t, v1952);
}
else {
g_emit(p_t, "else {");
v1883 = true;
}
}
else {
let v1954 = !rt_eq(v1894, "");
if (!v1954) {
let v1955 = g_parsingTemplate(p_t);
let v1956 = v1955;
if (v1956) {
let v1957 = g_peek(p_t);
let v1958 = rt_eq(v1957, "Ok");
if (!v1958) {
let v1959 = g_peek(p_t);
v1958 = rt_eq(v1959, "Err"); }
v1956 = v1958; }
v1954 = v1956; }
if (v1954) {
let v1961 = g_take(p_t);
let v1962 = v1961;
let v1963 = !rt_eq(v1962, "Ok");
if (v1963) {
v1963 = !rt_eq(v1962, "Err"); }
if (v1963) {
g_error(p_t, "expected Ok or Err");
}
let v1965 = rt_lookup(v1881, v1962);
if (!rt_eq(v1965, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1881, v1962, "yes");
g_requireToken(p_t, "(");
let v1967 = g_identifier(p_t);
let v1968 = v1967;
g_requireToken(p_t, ")");
let v1969 = g_fresh(p_t);
let v1970 = v1969;
let v1971 = g_key("parent", v1970);
rt_put(p_t, v1971, v1891);
rt_put(p_t, "scope", v1970);
let v1972 = rt_concat(v1879.m_code, ".ok");
let v1973 = v1972;
if (rt_eq(v1962, "Err")) {
let v1975 = rt_concat("!", v1973);
v1973 = v1975;
}
if (v1882) {
let v1977 = g_cat("if (", v1973, ") {");
g_emit(p_t, v1977);
}
else {
g_emit(p_t, "else {");
v1883 = true;
}
let v1979 = g_parsingTemplate(p_t);
if (v1979) {
let v1981 = g_fresh(p_t);
g_bind(p_t, v1968, "Generic", v1981, false);
}
else {
if (rt_eq(v1962, "Ok")) {
let v1983 = rt_concat(v1879.m_code, ".val");
g_bind(p_t, v1968, v1894, v1983, false);
}
else {
let v1985 = rt_concat(v1879.m_code, ".err");
g_bind(p_t, v1968, "Str", v1985, false);
}
}
}
else {
let v1987 = g_accept(p_t, "-");
let v1988 = v1987;
let v1989 = g_peek(p_t);
let v1990 = v1989;
let v1991 = rt_byteAt(v1990, 0n);
let v1992 = g_digit(v1991);
let v1993 = (!v1992);
if (v1993) {
let v1994 = rt_byteAt(v1990, 0n);
v1993 = (v1994!=34n); }
let v1995 = v1993;
if (v1995) {
v1995 = !rt_eq(v1990, "true"); }
let v1996 = v1995;
if (v1996) {
v1996 = !rt_eq(v1990, "false"); }
if (v1996) {
g_error(p_t, "expected literal or _");
}
let v1998 = g_key("floatKind", v1990);
let v1999 = rt_lookup(p_t, v1998);
if (!rt_eq(v1999, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v2001 = g_atom(p_t);
let v2002 = v2001;
let v2003 = v1990;
if (v1988) {
g_same(p_t, "Int", v2002.m_kind);
let v2005 = rt_concat("-", v2002.m_code);
let v2006 = g_Expr("Int", v2005);
v2002 = v2006;
if (!rt_eq(v1990, "0")) {
let v2008 = rt_concat("-", v1990);
v2003 = v2008;
}
}
let v2009 = rt_lookup(v1881, v2003);
if (!rt_eq(v2009, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1881, v2003, "yes");
let v2011 = g_combine(p_t, "==", v1879, v2002);
let v2012 = v2011;
let v2013 = rt_lookup(v1881, "true");
let v2014 = !rt_eq(v2013, "");
if (v2014) {
let v2015 = rt_lookup(v1881, "false");
v2014 = !rt_eq(v2015, ""); }
if (v2014) {
v1883 = true;
g_emit(p_t, "else {");
}
else {
let v2018 = rt_concat(v1888, "if (");
let v2019 = g_cat(v2018, v2012.m_code, ") {");
g_emit(p_t, v2019);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v2020 = g_block(p_t);
if ((!v2020)) {
v1884 = false;
}
rt_put(p_t, "scope", v1891);
g_emit(p_t, "}");
v1882 = false;
let v2022 = g_peek(p_t);
if (!rt_eq(v2022, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1883)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v2025 = g_take(p_t);
return v1884;
}
function g_returnValue(p_t, p_value) {
let v2028 = g_inFrame(p_t);
if (v2028) {
if (!rt_eq(p_value, "")) {
let v2031 = rt_lookup(p_t, "return");
let v2032 = g_typename(v2031);
let v2033 = g_cat("*(", v2032, " *)self->value = ");
let v2034 = g_cat(v2033, p_value, ";");
g_emit(p_t, v2034);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v2038 = g_cat("return ", p_value, ";");
g_emit(p_t, v2038);
}
}
}
function g_statement(p_t) {
let v2041 = "";
let v2042 = g_peek(p_t);
if (!rt_eq(v2042, "return")) {
let v2044 = g_saveRoots(p_t);
v2041 = v2044;
}
let v2045 = g_accept(p_t, "match");
if (v2045) {
let v2047 = g_matchArms(p_t);
let v2048 = v2047;
g_restoreRoots(p_t, v2041);
return v2048;
}
let v2049 = g_accept(p_t, "if");
if (v2049) {
let v2051 = g_conditional(p_t);
let v2052 = v2051;
g_restoreRoots(p_t, v2041);
return v2052;
}
let v2053 = g_accept(p_t, "while");
if (v2053) {
g_emit(p_t, "while (true) {");
let v2055 = g_native(p_t);
if (v2055) {
g_emit(p_t, "rt_collect();");
}
let v2057 = g_expression(p_t, 1n);
let v2058 = v2057;
g_same(p_t, "Bool", v2058.m_kind);
g_restoreRoots(p_t, v2041);
let v2059 = g_cat("if (!(", v2058.m_code, ")) break;");
g_emit(p_t, v2059);
let v2060 = g_block(p_t);
g_restoreRoots(p_t, v2041);
g_emit(p_t, "}");
return false;
}
let v2061 = g_accept(p_t, "return");
if (v2061) {
let v2063 = rt_lookup(p_t, "return");
let v2064 = v2063;
let v2065 = g_peek(p_t);
if (rt_eq(v2065, ";")) {
g_same(p_t, v2064, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v2064);
let v2068 = g_expression(p_t, 1n);
let v2069 = v2068;
rt_put(p_t, "hint", "");
if (rt_eq(v2069.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v2064, v2069.m_kind);
g_returnValue(p_t, v2069.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v2071 = g_peek(p_t);
let v2072 = rt_eq(v2071, "var");
if (!v2072) {
let v2073 = g_peek(p_t);
v2072 = rt_eq(v2073, "let"); }
if (v2072) {
let v2075 = g_take(p_t);
let v2076 = rt_eq(v2075, "var");
let v2077 = g_identifier(p_t);
let v2078 = v2077;
let v2079 = "";
let v2080 = g_accept(p_t, ":");
if (v2080) {
let v2082 = g_kindOf(p_t);
v2079 = v2082;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v2079);
let v2083 = g_expression(p_t, 1n);
let v2084 = v2083;
rt_put(p_t, "hint", "");
let v2085 = g_accept(p_t, "?");
if (v2085) {
let v2087 = rt_lookup(p_t, "return");
let v2088 = v2087;
let v2089 = g_key("payload", v2084.m_kind);
let v2090 = rt_lookup(p_t, v2089);
let v2091 = v2090;
let v2092 = g_parsingTemplate(p_t);
if (v2092) {
let v2094 = g_Expr("Generic", "");
v2084 = v2094;
}
else {
let v2096 = rt_eq(v2091, "");
if (!v2096) {
let v2097 = g_key("payload", v2088);
let v2098 = rt_lookup(p_t, v2097);
v2096 = rt_eq(v2098, ""); }
if (v2096) {
g_error(p_t, "? needs a Result value and return type");
}
let v2100 = rt_concat(v2084.m_code, ".err");
let v2101 = g_variant(p_t, v2088, false, v2100);
let v2102 = v2101;
let v2103 = g_cat("if (!", v2084.m_code, ".ok) {");
g_emit(p_t, v2103);
g_returnValue(p_t, v2102);
g_emit(p_t, "}");
let v2104 = rt_concat(v2084.m_code, ".val");
let v2105 = g_Expr(v2091, v2104);
v2084 = v2105;
}
}
if (!rt_eq(v2079, "")) {
g_same(p_t, v2079, v2084.m_kind);
}
let v2107 = g_fresh(p_t);
let v2108 = g_localSlot(p_t, v2084.m_kind, v2107);
let v2109 = v2108;
g_bind(p_t, v2078, v2084.m_kind, v2109, v2076);
let v2110 = g_declaration(p_t, v2084.m_kind, v2109);
let v2111 = rt_concat(v2084.m_code, ";");
let v2112 = g_cat(v2110, " = ", v2111);
g_emit(p_t, v2112);
g_restoreRoots(p_t, v2041);
g_root(p_t, v2084.m_kind, v2109);
}
else {
let v2114 = rt_lookup(p_t, "pos");
let v2115 = rt_number(v2114);
let v2116 = rt_add(v2115, 1n);
let v2117 = rt_digits(v2116);
let v2118 = rt_lookup(p_t, v2117);
let v2119 = v2118;
let v2120 = rt_eq(v2119, "=");
if (!v2120) {
v2120 = rt_eq(v2119, "+="); }
let v2121 = v2120;
if (!v2121) {
v2121 = rt_eq(v2119, "-="); }
let v2122 = v2121;
if (!v2122) {
v2122 = rt_eq(v2119, "*="); }
if (v2122) {
let v2124 = rt_lookup(p_t, "pos");
let v2125 = v2124;
let v2126 = g_identifier(p_t);
let v2127 = g_variable(p_t, v2126, v2125);
let v2128 = v2127;
let v2129 = g_key("mut", v2128.m_code);
let v2130 = rt_lookup(p_t, v2129);
if (rt_eq(v2130, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v2132 = g_take(p_t);
let v2133 = v2132;
let v2134 = g_expression(p_t, 1n);
let v2135 = v2134;
g_same(p_t, v2128.m_kind, v2135.m_kind);
if (!rt_eq(v2133, "=")) {
let v2137 = rt_cut(v2133, 0n, 1n);
let v2138 = g_combine(p_t, v2137, v2128, v2135);
v2135 = v2138;
}
let v2139 = rt_concat(v2135.m_code, ";");
let v2140 = g_cat(v2128.m_code, " = ", v2139);
g_emit(p_t, v2140);
}
else {
let v2142 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v2041);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v2145 = rt_lookup(p_t, "scope");
let v2146 = v2145;
let v2147 = g_fresh(p_t);
let v2148 = v2147;
let v2149 = g_key("parent", v2148);
rt_put(p_t, v2149, v2146);
rt_put(p_t, "scope", v2148);
let v2150 = false;
while (true) {
let v2151 = g_peek(p_t);
if (!(!rt_eq(v2151, "}"))) break;
if (v2150) {
g_error(p_t, "unreachable statement");
}
let v2154 = g_statement(p_t);
v2150 = v2154;
}
let v2155 = g_take(p_t);
rt_put(p_t, "scope", v2146);
return v2150;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v2158 = rt_lookup(p_t, "return");
let v2159 = v2158;
let v2160 = "0";
let v2161 = "NULL";
if (!rt_eq(v2159, "Unit")) {
let v2163 = g_typename(v2159);
let v2164 = g_cat("sizeof(", v2163, ")");
v2160 = v2164;
let v2165 = g_managed(v2159);
if (v2165) {
let v2167 = g_typename(v2159);
let v2168 = rt_concat("rt_trace_", v2167);
v2161 = v2168;
}
}
let v2169 = rt_lookup(p_t, "slots");
let v2170 = g_cat("typedef struct { ", v2169, "} ");
let v2171 = g_cat(v2170, p_frameType, ";");
g_declareType(p_t, v2171);
let v2172 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v2173 = v2172;
let v2174 = rt_lookup(p_t, "traces");
let v2175 = g_cat(p_frameType, " *v = p; (void)v; ", v2174);
let v2176 = v2175;
let v2177 = g_cat(v2173, v2176, "}");
g_declareType(p_t, v2177);
let v2178 = g_key("header", p_name);
let v2179 = rt_lookup(p_t, v2178);
let v2180 = rt_concat(v2179, " {");
g_emit(p_t, v2180);
let v2181 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v2182 = v2181;
let v2183 = g_cat("sizeof(", p_frameType, "), trace_");
let v2184 = g_cat(v2183, p_frameType, ", ");
let v2185 = v2184;
let v2186 = rt_concat(v2161, ");");
let v2187 = g_cat(v2160, ", ", v2186);
let v2188 = g_cat(v2182, v2185, v2187);
g_emit(p_t, v2188);
let v2189 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v2189);
let v2190 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v2190);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
let v2193 = g_key("body", p_name);
let v2194 = rt_lookup(p_t, v2193);
rt_put(p_t, "pos", v2194);
let v2195 = g_key("space", p_name);
let v2196 = rt_lookup(p_t, v2195);
rt_put(p_t, "currentSpace", v2196);
let v2197 = g_key("generic", p_name);
let v2198 = rt_lookup(p_t, v2197);
let v2199 = v2198;
if (!rt_eq(v2199, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v2199);
rt_put(p_t, "concrete", "Generic");
}
else {
let v2202 = g_key("substitution", p_name);
let v2203 = rt_lookup(p_t, v2202);
rt_put(p_t, "typeVar", v2203);
let v2204 = g_key("actual", p_name);
let v2205 = rt_lookup(p_t, v2204);
rt_put(p_t, "concrete", v2205);
}
let v2206 = g_key("fn", p_name);
let v2207 = rt_lookup(p_t, v2206);
let v2208 = v2207;
rt_put(p_t, "return", v2208);
let v2209 = g_fresh(p_t);
rt_put(p_t, "scope", v2209);
let v2210 = 0n;
let v2211 = g_key("param", p_name);
let v2212 = v2211;
let v2213 = g_key("async", p_name);
let v2214 = rt_lookup(p_t, v2213);
let v2215 = v2214;
rt_put(p_t, "suspends", v2215);
let v2216 = g_key("symbol", p_name);
let v2217 = rt_lookup(p_t, v2216);
let v2218 = rt_concat("Frame_", v2217);
let v2219 = v2218;
let v2220 = g_key("symbol", p_name);
let v2221 = rt_lookup(p_t, v2220);
let v2222 = rt_concat("resume_", v2221);
let v2223 = v2222;
let v2224 = g_inFrame(p_t);
if (v2224) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v2226 = g_cat("static void ", v2223, "(Future self) {");
g_emit(p_t, v2226);
let v2227 = rt_concat(v2219, " *f = self->frame; (void)f;");
g_emit(p_t, v2227);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v2229 = g_key("header", p_name);
let v2230 = rt_lookup(p_t, v2229);
let v2231 = rt_concat(v2230, " {");
g_emit(p_t, v2231);
if (!rt_eq(v2215, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v2233 = g_native(p_t);
if (v2233) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v2235 = rt_digits(v2210);
let v2236 = g_key(v2212, v2235);
let v2237 = rt_lookup(p_t, v2236);
if (!(!rt_eq(v2237, ""))) break;
let v2239 = rt_digits(v2210);
let v2240 = g_key(v2212, v2239);
let v2241 = rt_lookup(p_t, v2240);
let v2242 = v2241;
let v2243 = g_parameterKind(p_t, p_name, v2210);
let v2244 = v2243;
let v2245 = rt_concat("p_", v2242);
let v2246 = v2245;
let v2247 = g_localSlot(p_t, v2244, v2246);
let v2248 = v2247;
let v2249 = g_inFrame(p_t);
if (v2249) {
let v2251 = rt_lookup(p_t, "initSlots");
let v2252 = g_cat(v2248, " = ", v2246);
let v2253 = g_cat(v2251, v2252, "; ");
rt_put(p_t, "initSlots", v2253);
}
g_bind(p_t, v2242, v2244, v2248, false);
g_root(p_t, v2244, v2248);
let v2254 = rt_add(v2210, 1n);
v2210 = v2254;
}
let v2255 = g_native(p_t);
if (v2255) {
g_emit(p_t, "rt_collect();");
}
let v2257 = g_block(p_t);
let v2258 = v2257;
let v2259 = !rt_eq(v2208, "Unit");
if (v2259) {
v2259 = (!v2258); }
if (v2259) {
let v2261 = rt_concat("missing return in ", p_name);
g_error(p_t, v2261);
}
if ((!v2258)) {
let v2263 = g_inFrame(p_t);
if (v2263) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v2266 = g_inFrame(p_t);
if (v2266) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v2215, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v2269 = g_inFrame(p_t);
let v2270 = v2269;
if (v2270) {
let v2271 = g_parsingTemplate(p_t);
v2270 = (!v2271); }
if (v2270) {
g_taskConstructor(p_t, p_name, v2219, v2223);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v2275 = rt_concat(p_name, "Host");
let v2276 = rt_lookup(p_t, v2275);
if (rt_eq(v2276, "")) {
return "";
}
let v2278 = g_cat("selfhost/", p_name, p_suffix);
let v2279 = rt_resource(v2278);
let v2280 = rt_concat("\n", v2279);
return v2280;
}
function g_extensions(p_t, p_suffix) {
let v2283 = g_extension(p_t, "streams", p_suffix);
let v2284 = g_extension(p_t, "sqlite", p_suffix);
let v2285 = g_extension(p_t, "network", p_suffix);
let v2286 = g_cat(v2283, v2284, v2285);
let v2287 = v2286;
let v2288 = g_extension(p_t, "server", p_suffix);
let v2289 = v2288;
if (!rt_eq(v2289, "")) {
let v2291 = rt_concat("selfhost/channels", p_suffix);
let v2292 = rt_resource(v2291);
let v2293 = g_cat(v2289, "\n", v2292);
v2289 = v2293;
}
let v2294 = g_extension(p_t, "download", p_suffix);
let v2295 = rt_concat(v2287, v2294);
let v2296 = g_extension(p_t, "scheduler", p_suffix);
let v2297 = g_cat(v2295, v2289, v2296);
return v2297;
}
function g_compile(p_file, p_mode, p_css) {
let v2300 = rt_dictionary();
let v2301 = v2300;
rt_put(v2301, "counter", "0");
let v2302 = rt_eq(p_mode, "--web");
let v2303 = rt_eq(p_mode, "--c");
if (!v2303) {
v2303 = rt_eq(p_mode, "--native"); }
let v2304 = v2303;
if (v2304) {
rt_put(v2301, "native", "yes");
}
if (v2302) {
rt_put(v2301, "web", "yes");
}
rt_put(v2301, "nextToken", "5");
let v2307 = rt_readText(p_file);
g_lex(v2301, p_file, v2307);
let v2308 = g_peek(v2301);
let v2309 = v2308;
let v2310 = !rt_eq(v2309, "");
if (v2310) {
v2310 = !rt_eq(v2309, "enum"); }
let v2311 = v2310;
if (v2311) {
v2311 = !rt_eq(v2309, "async"); }
let v2312 = v2311;
if (v2312) {
v2312 = !rt_eq(v2309, "fn"); }
let v2313 = v2312;
if (v2313) {
v2313 = !rt_eq(v2309, "mod"); }
let v2314 = v2313;
if (v2314) {
v2314 = !rt_eq(v2309, "struct"); }
let v2315 = v2314;
if (v2315) {
v2315 = !rt_eq(v2309, "interface"); }
let v2316 = v2315;
if (v2316) {
v2316 = !rt_eq(v2309, "impl"); }
if (v2316) {
rt_put(v2301, "0", "fn");
rt_put(v2301, "1", "main");
rt_put(v2301, "2", "(");
rt_put(v2301, "3", ")");
rt_put(v2301, "4", "{");
let v2318 = rt_lookup(v2301, "nextToken");
let v2319 = v2318;
let v2320 = rt_number(v2319);
let v2321 = rt_sub(v2320, 1n);
let v2322 = rt_digits(v2321);
let v2323 = v2322;
rt_put(v2301, v2323, "}");
let v2324 = rt_concat("@", v2319);
let v2325 = rt_concat("@", v2323);
let v2326 = rt_lookup(v2301, v2325);
rt_put(v2301, v2324, v2326);
let v2327 = rt_number(v2319);
let v2328 = rt_add(v2327, 1n);
let v2329 = rt_digits(v2328);
rt_put(v2301, "nextToken", v2329);
rt_put(v2301, "pos", "0");
}
g_library(v2301);
let v2330 = g_scan(v2301, p_file, "", 0n, false);
let v2331 = v2330;
let v2332 = g_standardLibrary(v2301, v2331);
let v2333 = v2332;
let v2334 = rt_lookup(v2301, "fn:main");
let v2335 = !rt_eq(v2334, "Unit");
if (!v2335) {
let v2336 = rt_lookup(v2301, "params:main");
v2335 = !rt_eq(v2336, ""); }
if (v2335) {
g_error(v2301, "expected fn main()");
}
let v2338 = 0n;
let v2339 = rt_digits(v2333);
rt_put(v2301, "count", v2339);
while (true) {
let v2340 = rt_lookup(v2301, "count");
let v2341 = rt_number(v2340);
if (!((v2338<v2341))) break;
let v2343 = rt_digits(v2338);
let v2344 = g_key("function", v2343);
let v2345 = rt_lookup(v2301, v2344);
let v2346 = v2345;
g_body(v2301, v2346);
let v2347 = rt_add(v2338, 1n);
v2338 = v2347;
}
let v2348 = "g_main();";
let v2349 = rt_lookup(v2301, "schedulerHost");
if (!rt_eq(v2349, "")) {
let v2351 = rt_concat(v2348, " rt_dispatch();");
v2348 = v2351;
}
if (v2304) {
let v2353 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v2348, " return 0; }");
g_emit(v2301, v2353);
let v2354 = rt_lookup(v2301, "types");
let v2355 = rt_lookup(v2301, "prototypes");
let v2356 = rt_concat(v2354, v2355);
let v2357 = v2356;
let v2358 = rt_resource("selfhost/runtime.c");
let v2359 = v2358;
let v2360 = rt_lookup(v2301, "io");
if (rt_eq(v2360, "yes")) {
let v2362 = rt_resource("selfhost/io.c");
let v2363 = g_cat(v2359, "\n", v2362);
v2359 = v2363;
}
let v2364 = rt_lookup(v2301, "serverHost");
if (!rt_eq(v2364, "")) {
let v2366 = rt_concat("#define GRAN_SERVER 1\n", v2359);
v2359 = v2366;
}
let v2367 = g_extensions(v2301, ".c");
let v2368 = rt_concat(v2359, v2367);
let v2369 = rt_finish(v2301);
let v2370 = rt_concat(v2357, v2369);
let v2371 = g_cat(v2368, "\n", v2370);
return v2371;
}
let v2372 = rt_resource("granlang/core.js");
let v2373 = rt_resource("selfhost/values.js");
let v2374 = g_cat(v2372, "\n", v2373);
let v2375 = v2374;
if (v2302) {
let v2377 = "";
if (!rt_eq(p_css, "")) {
let v2379 = rt_readText(p_css);
v2377 = v2379;
}
let v2380 = rt_lookup(v2301, "fn:update");
let v2381 = !rt_eq(v2380, "Unit");
if (!v2381) {
let v2382 = rt_lookup(v2301, "params:update");
v2381 = !rt_eq(v2382, "Str:Str:"); }
if (v2381) {
g_error(v2301, "web target requires fn update(action: String, value: String)");
}
let v2384 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v2385 = g_cat(v2384, v2377, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v2386 = v2385;
let v2387 = rt_resource("granlang/browser.js");
let v2388 = g_cat(v2375, "\n", v2387);
let v2389 = v2388;
let v2390 = g_cat(v2386, v2389, "\n");
let v2391 = rt_finish(v2301);
let v2392 = g_cat(v2390, v2391, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v2392;
}
let v2393 = rt_concat("reset(); ", v2348);
g_emit(v2301, v2393);
let v2394 = rt_resource("selfhost/node.js");
let v2395 = v2394;
let v2396 = rt_lookup(v2301, "io");
if (rt_eq(v2396, "yes")) {
let v2398 = rt_resource("selfhost/io.js");
let v2399 = g_cat(v2395, "\n", v2398);
v2395 = v2399;
}
let v2400 = g_cat("\"use strict\";\n", v2375, "\n");
let v2401 = g_extensions(v2301, ".js");
let v2402 = rt_concat(v2395, v2401);
let v2403 = rt_finish(v2301);
let v2404 = rt_concat("\n", v2403);
let v2405 = g_cat(v2400, v2402, v2404);
return v2405;
}
function g_main() {
let v2408 = rt_argument(1n);
let v2409 = v2408;
if (rt_eq(v2409, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v2411 = rt_eq(v2409, "--help");
if (!v2411) {
v2411 = rt_eq(v2409, ""); }
if (v2411) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v2413 = !rt_eq(v2409, "build");
if (v2413) {
v2413 = !rt_eq(v2409, "check"); }
let v2414 = v2413;
if (v2414) {
v2414 = !rt_eq(v2409, "run"); }
if (v2414) {
rt_fail("expected build, check or run (use --help)");
}
let v2416 = "--js";
let v2417 = "";
let v2418 = "";
let v2419 = "";
let v2420 = 2n;
while (true) {
let v2421 = rt_argument(v2420);
if (!(!rt_eq(v2421, ""))) break;
let v2423 = rt_argument(v2420);
let v2424 = v2423;
let v2425 = rt_eq(v2424, "--web");
if (!v2425) {
v2425 = rt_eq(v2424, "--js"); }
let v2426 = v2425;
if (!v2426) {
v2426 = rt_eq(v2424, "--native"); }
let v2427 = v2426;
if (!v2427) {
v2427 = rt_eq(v2424, "--c"); }
if (v2427) {
v2416 = v2424;
}
else {
if (rt_eq(v2424, "-o")) {
let v2430 = rt_add(v2420, 1n);
v2420 = v2430;
let v2431 = rt_argument(v2420);
v2418 = v2431;
if (rt_eq(v2418, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2424, "--css")) {
let v2434 = rt_add(v2420, 1n);
v2420 = v2434;
let v2435 = rt_argument(v2420);
v2419 = v2435;
if (rt_eq(v2419, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2437 = rt_eq(v2417, "");
if (v2437) {
let v2438 = rt_byteAt(v2424, 0n);
v2437 = (v2438!=45n); }
if (v2437) {
v2417 = v2424;
}
else {
let v2441 = rt_concat("unexpected argument ", v2424);
rt_fail(v2441);
}
}
}
}
let v2442 = rt_add(v2420, 1n);
v2420 = v2442;
}
if (rt_eq(v2417, "")) {
rt_fail("missing source path");
}
let v2444 = !rt_eq(v2419, "");
if (v2444) {
v2444 = !rt_eq(v2416, "--web"); }
if (v2444) {
rt_fail("--css needs --web");
}
let v2446 = rt_eq(v2409, "build");
if (v2446) {
v2446 = rt_eq(v2418, ""); }
if (v2446) {
rt_fail("build requires -o OUTPUT");
}
let v2448 = !rt_eq(v2409, "build");
if (v2448) {
v2448 = !rt_eq(v2418, ""); }
if (v2448) {
rt_fail("-o requires build");
}
let v2450 = rt_eq(v2409, "run");
if (v2450) {
v2450 = !rt_eq(v2416, "--js"); }
if (v2450) {
rt_fail("run uses JS, use build for other targets");
}
let v2452 = g_compile(v2417, v2416, v2419);
let v2453 = v2452;
if (rt_eq(v2409, "check")) {
return;
}
if (rt_eq(v2409, "run")) {
rt_executeJS(v2453);
return;
}
if (rt_eq(v2416, "--native")) {
rt_linkNative(v2418, v2453);
}
else {
rt_saveText(v2418, v2453);
}
}
reset(); g_main();
