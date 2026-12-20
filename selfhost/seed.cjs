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
let v571 = g_standard(p_t, "async_io", p_start, true);
let v572 = v571;
let v573 = g_standard(p_t, "ws", v572, true);
v572 = v573;
let v574 = g_standard(p_t, "http_stream", v572, true);
v572 = v574;
let v575 = g_standard(p_t, "server", v572, true);
v572 = v575;
let v576 = g_standard(p_t, "network", v572, true);
v572 = v576;
let v577 = g_standard(p_t, "sqlite", v572, true);
v572 = v577;
let v578 = g_standard(p_t, "streams", v572, true);
v572 = v578;
let v579 = g_standard(p_t, "json", v572, false);
v572 = v579;
let v580 = g_standard(p_t, "csv", v572, false);
v572 = v580;
let v581 = g_standard(p_t, "http", v572, true);
v572 = v581;
let v582 = g_standard(p_t, "files", v572, true);
v572 = v582;
let v583 = g_standard(p_t, "console", v572, true);
v572 = v583;
let v584 = g_standard(p_t, "lists", v572, false);
v572 = v584;
let v585 = g_standard(p_t, "numbers", v572, false);
v572 = v585;
let v586 = g_standard(p_t, "algorithms", v572, false);
v572 = v586;
let v587 = g_standard(p_t, "structures", v572, false);
v572 = v587;
let v588 = g_standard(p_t, "graphs", v572, false);
v572 = v588;
let v589 = g_standard(p_t, "strings", v572, false);
return v589;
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
let v592 = rt_lookup(p_t, "web");
if (rt_eq(v592, "yes")) {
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
function g_typeNameAvailable(p_t, p_name) {
let v597 = g_key("struct", p_name);
let v598 = rt_lookup(p_t, v597);
let v599 = !rt_eq(v598, "");
if (!v599) {
let v600 = g_key("enum", p_name);
let v601 = rt_lookup(p_t, v600);
v599 = !rt_eq(v601, ""); }
let v602 = v599;
if (!v602) {
let v603 = g_key("module", p_name);
let v604 = rt_lookup(p_t, v603);
v602 = !rt_eq(v604, ""); }
if (v602) {
g_error(p_t, "duplicate type name");
}
let v606 = rt_eq(p_name, "Option");
if (!v606) {
v606 = rt_eq(p_name, "IntFn"); }
let v607 = v606;
if (!v607) {
v607 = rt_eq(p_name, "Some"); }
let v608 = v607;
if (!v608) {
v608 = rt_eq(p_name, "None"); }
let v609 = v608;
if (!v609) {
let v610 = rt_bytes(p_name);
let v611 = (v610>=4n);
if (v611) {
let v612 = rt_cut(p_name, 0n, 4n);
let v613 = rt_eq(v612, "Vec_");
if (!v613) {
let v614 = rt_cut(p_name, 0n, 4n);
v613 = rt_eq(v614, "Opt_"); }
v611 = v613; }
v609 = v611; }
if (v609) {
g_error(p_t, "reserved type name");
}
let v616 = rt_eq(p_name, "Task");
if (!v616) {
let v617 = g_isTask(p_name);
v616 = v617; }
let v618 = v616;
if (!v618) {
v618 = rt_eq(p_name, "Generic"); }
let v619 = v618;
if (!v619) {
v619 = rt_eq(p_name, "Result"); }
let v620 = v619;
if (!v620) {
v620 = rt_eq(p_name, "Ok"); }
let v621 = v620;
if (!v621) {
v621 = rt_eq(p_name, "Err"); }
let v622 = v621;
if (!v622) {
let v623 = rt_bytes(p_name);
let v624 = (v623>=4n);
if (v624) {
let v625 = rt_cut(p_name, 0n, 4n);
v624 = rt_eq(v625, "Res_"); }
v622 = v624; }
let v626 = v622;
if (!v626) {
let v627 = g_floating(p_name);
v626 = v627; }
let v628 = v626;
if (!v628) {
v628 = rt_eq(p_name, "Float"); }
let v629 = v628;
if (!v629) {
let v630 = g_scalarInt(p_name);
v629 = v630; }
let v631 = v629;
if (!v631) {
v631 = rt_eq(p_name, "Ints"); }
let v632 = v631;
if (!v632) {
v632 = rt_eq(p_name, "List"); }
let v633 = v632;
if (!v633) {
v633 = rt_eq(p_name, "Str"); }
let v634 = v633;
if (!v634) {
v634 = rt_eq(p_name, "Bool"); }
let v635 = v634;
if (!v635) {
v635 = rt_eq(p_name, "Table"); }
let v636 = v635;
if (!v636) {
v636 = rt_eq(p_name, "Text"); }
let v637 = v636;
if (!v637) {
v637 = rt_eq(p_name, "String"); }
let v638 = v637;
if (!v638) {
v638 = rt_eq(p_name, "Unit"); }
if (v638) {
g_error(p_t, "reserved type name");
}
}
function g_enumeration(p_t) {
let v642 = g_identifier(p_t);
let v643 = v642;
g_typeNameAvailable(p_t, v643);
g_requireToken(p_t, "{");
let v644 = 0n;
let v645 = true;
while (true) {
let v646 = v645;
if (v646) {
let v647 = g_peek(p_t);
v646 = !rt_eq(v647, "}"); }
if (!(v646)) break;
let v649 = g_identifier(p_t);
let v650 = g_cat(v643, "::", v649);
let v651 = g_key("case", v650);
let v652 = v651;
let v653 = rt_hasKey(p_t, v652);
if (v653) {
g_error(p_t, "duplicate enum variant");
}
let v655 = rt_digits(v644);
rt_put(p_t, v652, v655);
let v656 = rt_add(v644, 1n);
v644 = v656;
let v657 = g_accept(p_t, ",");
v645 = v657;
}
g_requireToken(p_t, "}");
if ((v644==0n)) {
g_error(p_t, "empty enum");
}
let v659 = g_key("enum", v643);
let v660 = rt_digits(v644);
rt_put(p_t, v659, v660);
let v661 = g_native(p_t);
if (v661) {
let v663 = g_typename(v643);
let v664 = g_cat("typedef Int ", v663, ";");
g_declareType(p_t, v664);
g_tracer(p_t, v643, "");
}
}
function g_record(p_t) {
let v667 = g_identifier(p_t);
let v668 = v667;
g_typeNameAvailable(p_t, v668);
g_requireToken(p_t, "{");
let v669 = "";
let v670 = "";
let v671 = "";
let v672 = "";
let v673 = true;
while (true) {
let v674 = v673;
if (v674) {
let v675 = g_peek(p_t);
v674 = !rt_eq(v675, "}"); }
if (!(v674)) break;
let v677 = g_identifier(p_t);
let v678 = v677;
g_requireToken(p_t, ":");
let v679 = g_kindOf(p_t);
let v680 = v679;
let v681 = g_key("field", v668);
let v682 = g_key(v681, v678);
let v683 = v682;
let v684 = rt_lookup(p_t, v683);
if (!rt_eq(v684, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v683, v680);
let v686 = g_cat(v669, v680, ":");
v669 = v686;
let v687 = rt_concat("m_", v678);
let v688 = g_declaration(p_t, v680, v687);
let v689 = g_cat(v670, v688, "; ");
v670 = v689;
let v690 = g_native(p_t);
if (v690) {
let v692 = rt_concat("m_", v678);
let v693 = g_traceField(v680, v692);
let v694 = rt_concat(v671, v693);
v671 = v694;
}
if (!rt_eq(v672, "")) {
let v696 = rt_concat(v672, ",");
v672 = v696;
}
let v697 = g_cat(v672, "m_", v678);
v672 = v697;
let v698 = g_accept(p_t, ",");
v673 = v698;
}
g_requireToken(p_t, "}");
if (rt_eq(v669, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v668, v668, v669);
let v700 = g_key("struct", v668);
rt_put(p_t, v700, "yes");
let v701 = g_native(p_t);
if (v701) {
let v703 = g_cat("typedef struct { ", v670, "} R_");
let v704 = g_cat(v703, v668, ";");
g_declareType(p_t, v704);
g_tracer(p_t, v668, v671);
}
else {
let v706 = g_cat("function g_", v668, "(");
let v707 = g_cat("){return {", v672, "};}");
let v708 = g_cat(v706, v672, v707);
g_emit(p_t, v708);
}
}
function g_signature(p_t, p_name) {
let v711 = g_key("fn", p_name);
let v712 = rt_lookup(p_t, v711);
if (!rt_eq(v712, "")) {
let v714 = rt_concat("duplicate function ", p_name);
g_error(p_t, v714);
}
g_requireToken(p_t, "(");
let v715 = "";
let v716 = "";
let v717 = 0n;
let v718 = g_accept(p_t, ")");
if ((!v718)) {
let v720 = true;
while (true) {
if (!(v720)) break;
let v722 = g_identifier(p_t);
let v723 = v722;
let v724 = g_key("parameter", p_name);
let v725 = g_key(v724, v723);
let v726 = v725;
let v727 = rt_lookup(p_t, v726);
if (!rt_eq(v727, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v729 = g_kindOf(p_t);
let v730 = v729;
rt_put(p_t, v726, v730);
let v731 = g_key("param", p_name);
let v732 = rt_digits(v717);
let v733 = g_key(v731, v732);
rt_put(p_t, v733, v723);
let v734 = rt_add(v717, 1n);
v717 = v734;
let v735 = g_cat(v715, v730, ":");
v715 = v735;
if (!rt_eq(v716, "")) {
let v737 = rt_concat(v716, ", ");
v716 = v737;
}
let v738 = g_native(p_t);
if (v738) {
let v740 = g_typename(v730);
let v741 = g_cat(v716, v740, " ");
v716 = v741;
}
let v742 = g_cat(v716, "p_", v723);
v716 = v742;
let v743 = g_accept(p_t, ",");
v720 = v743;
}
g_requireToken(p_t, ")");
}
let v744 = "Unit";
let v745 = g_accept(p_t, "->");
if (v745) {
let v747 = g_kindOf(p_t);
v744 = v747;
}
g_registerFn(p_t, p_name, v744, v715);
let v748 = g_key("arity", p_name);
let v749 = rt_digits(v717);
rt_put(p_t, v748, v749);
let v750 = "function";
let v751 = g_native(p_t);
if (v751) {
let v753 = g_typename(v744);
v750 = v753;
let v754 = g_key("async", p_name);
let v755 = rt_lookup(p_t, v754);
if (!rt_eq(v755, "")) {
v750 = "Future";
}
if (rt_eq(v716, "")) {
v716 = "void";
}
}
let v758 = g_key("symbol", p_name);
let v759 = rt_lookup(p_t, v758);
let v760 = g_cat(v750, " ", v759);
let v761 = rt_concat(v716, ")");
let v762 = g_cat(v760, "(", v761);
return v762;
}
function g_sibling(p_file, p_name) {
let v765 = rt_bytes(p_file);
let v766 = v765;
while (true) {
let v767 = (v766>0n);
if (v767) {
let v768 = rt_sub(v766, 1n);
let v769 = rt_byteAt(p_file, v768);
v767 = (v769!=47n); }
let v770 = v767;
if (v770) {
let v771 = rt_sub(v766, 1n);
let v772 = rt_byteAt(p_file, v771);
v770 = (v772!=92n); }
if (!(v770)) break;
let v774 = rt_sub(v766, 1n);
v766 = v774;
}
let v775 = rt_cut(p_file, 0n, v766);
let v776 = g_cat(v775, p_name, ".gran");
return v776;
}
function g_interfaceDecl(p_t) {
let v779 = g_identifier(p_t);
let v780 = v779;
let v781 = g_key("interface", v780);
let v782 = v781;
let v783 = rt_lookup(p_t, v782);
if (!rt_eq(v783, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v785 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v786 = g_accept(p_t, "}");
if (!((!v786))) break;
g_requireToken(p_t, "fn");
let v788 = g_identifier(p_t);
let v789 = v788;
let v790 = g_key(v782, v789);
let v791 = v790;
let v792 = g_signature(p_t, v791);
let v793 = g_key("param", v791);
let v794 = g_key(v793, "0");
let v795 = rt_lookup(p_t, v794);
let v796 = !rt_eq(v795, "self");
if (!v796) {
let v797 = g_key("parameter", v791);
let v798 = g_key(v797, "self");
let v799 = rt_lookup(p_t, v798);
v796 = !rt_eq(v799, "Generic"); }
if (v796) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v801 = rt_digits(v785);
let v802 = g_key(v782, v801);
rt_put(p_t, v802, v789);
let v803 = rt_add(v785, 1n);
v785 = v803;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v785==0n)) {
g_error(p_t, "empty interface");
}
let v805 = rt_digits(v785);
rt_put(p_t, v782, v805);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v811 = g_key("param", p_name);
let v812 = rt_digits(p_i);
let v813 = g_key(v811, v812);
let v814 = rt_lookup(p_t, v813);
let v815 = v814;
let v816 = g_key("parameter", p_name);
let v817 = g_key(v816, v815);
let v818 = rt_lookup(p_t, v817);
return v818;
}
function g_implementation(p_t, p_file, p_index) {
let v821 = g_identifier(p_t);
let v822 = v821;
let v823 = g_key("interface", v822);
let v824 = v823;
let v825 = rt_lookup(p_t, v824);
if (rt_eq(v825, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v827 = g_identifier(p_t);
let v828 = v827;
let v829 = g_key("struct", v828);
let v830 = rt_lookup(p_t, v829);
if (rt_eq(v830, "")) {
g_error(p_t, "impl requires a record");
}
let v832 = g_key("impl", v822);
let v833 = g_key(v832, v828);
let v834 = v833;
let v835 = rt_lookup(p_t, v834);
if (!rt_eq(v835, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v837 = rt_concat(v828, "::");
let v838 = v837;
g_requireToken(p_t, "{");
let v839 = g_scan(p_t, p_file, v838, p_index, true);
let v840 = v839;
g_requireToken(p_t, "}");
let v841 = rt_lookup(p_t, v824);
let v842 = rt_number(v841);
let v843 = v842;
let v844 = rt_sub(v840, p_index);
if ((v844!=v843)) {
g_error(p_t, "wrong method count");
}
let v846 = rt_dictionary();
let v847 = v846;
let v848 = p_index;
while (true) {
if (!((v848<v840))) break;
let v850 = rt_digits(v848);
let v851 = g_key("function", v850);
let v852 = rt_lookup(p_t, v851);
let v853 = v852;
rt_put(v847, v853, "yes");
let v854 = rt_add(v848, 1n);
v848 = v854;
}
let v855 = 0n;
while (true) {
if (!((v855<v843))) break;
let v857 = rt_digits(v855);
let v858 = g_key(v824, v857);
let v859 = rt_lookup(p_t, v858);
let v860 = v859;
let v861 = g_key(v824, v860);
let v862 = v861;
let v863 = rt_concat(v838, v860);
let v864 = v863;
let v865 = rt_lookup(v847, v864);
if (rt_eq(v865, "")) {
let v867 = rt_concat("missing interface method ", v864);
g_error(p_t, v867);
}
let v868 = g_key("generic", v864);
let v869 = rt_lookup(p_t, v868);
if (!rt_eq(v869, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v871 = g_key("arity", v862);
let v872 = rt_lookup(p_t, v871);
let v873 = v872;
let v874 = g_key("arity", v864);
let v875 = rt_lookup(p_t, v874);
if (!rt_eq(v875, v873)) {
let v877 = rt_concat("wrong parameter count for ", v864);
g_error(p_t, v877);
}
let v878 = 0n;
while (true) {
let v879 = rt_number(v873);
if (!((v878<v879))) break;
let v881 = g_parameterKind(p_t, v862, v878);
let v882 = g_concreteSelf(v881, v828);
let v883 = g_parameterKind(p_t, v864, v878);
g_same(p_t, v882, v883);
let v884 = rt_add(v878, 1n);
v878 = v884;
}
let v885 = g_key("fn", v862);
let v886 = rt_lookup(p_t, v885);
let v887 = g_concreteSelf(v886, v828);
let v888 = g_key("fn", v864);
let v889 = rt_lookup(p_t, v888);
g_same(p_t, v887, v889);
let v890 = rt_add(v855, 1n);
v855 = v890;
}
rt_put(p_t, v834, "yes");
return v840;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v893 = p_index;
while (true) {
let v894 = g_peek(p_t);
let v895 = !rt_eq(v894, "");
if (v895) {
let v896 = p_inlineBody;
if (v896) {
let v897 = g_peek(p_t);
v896 = rt_eq(v897, "}"); }
v895 = (!v896); }
if (!(v895)) break;
let v899 = rt_eq(p_space, "");
if (v899) {
let v900 = g_accept(p_t, "interface");
v899 = v900; }
if (v899) {
g_interfaceDecl(p_t);
}
else {
let v902 = rt_eq(p_space, "");
if (v902) {
let v903 = g_accept(p_t, "impl");
v902 = v903; }
if (v902) {
let v905 = g_implementation(p_t, p_file, v893);
v893 = v905;
}
else {
let v906 = g_accept(p_t, "mod");
if (v906) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v909 = g_identifier(p_t);
let v910 = v909;
let v911 = g_key("module", v910);
let v912 = rt_lookup(p_t, v911);
if (!rt_eq(v912, "")) {
g_error(p_t, "duplicate module");
}
let v914 = g_key("module", v910);
rt_put(p_t, v914, "yes");
let v915 = rt_concat(v910, "::");
let v916 = v915;
let v917 = g_accept(p_t, ";");
if (v917) {
let v919 = rt_lookup(p_t, "pos");
let v920 = v919;
let v921 = g_sibling(p_file, v910);
let v922 = v921;
if (rt_eq(p_file, v922)) {
g_error(p_t, "cannot import current file");
}
let v924 = rt_readText(v922);
g_lex(p_t, v922, v924);
let v925 = g_scan(p_t, v922, v916, v893, false);
v893 = v925;
rt_put(p_t, "pos", v920);
}
else {
g_requireToken(p_t, "{");
let v927 = g_scan(p_t, p_file, v916, v893, true);
v893 = v927;
g_requireToken(p_t, "}");
}
}
else {
let v928 = rt_eq(p_space, "");
if (v928) {
let v929 = g_accept(p_t, "enum");
v928 = v929; }
if (v928) {
g_enumeration(p_t);
}
else {
let v931 = g_accept(p_t, "struct");
if (v931) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
let v935 = g_accept(p_t, "async");
let v936 = v935;
g_requireToken(p_t, "fn");
let v937 = g_identifier(p_t);
let v938 = rt_concat(p_space, v937);
let v939 = v938;
if (v936) {
let v941 = rt_lookup(p_t, "web");
if (rt_eq(v941, "yes")) {
g_error(p_t, "async fn requires a native or Node target");
}
let v943 = g_key("async", v939);
rt_put(p_t, v943, "yes");
rt_put(p_t, "schedulerHost", "yes");
}
let v944 = rt_eq(v939, "Some");
if (!v944) {
v944 = rt_eq(v939, "None"); }
let v945 = v944;
if (!v945) {
v945 = rt_eq(v939, "print"); }
let v946 = v945;
if (!v946) {
v946 = rt_eq(v939, "Ok"); }
let v947 = v946;
if (!v947) {
v947 = rt_eq(v939, "Err"); }
if (v947) {
g_error(p_t, "reserved function name");
}
let v949 = rt_digits(v893);
let v950 = rt_concat("module_fn_", v949);
let v951 = v950;
if (rt_eq(p_space, "")) {
let v953 = rt_concat("g_", v939);
v951 = v953;
}
let v954 = g_key("symbol", v939);
rt_put(p_t, v954, v951);
let v955 = g_key("space", v939);
rt_put(p_t, v955, p_space);
let v956 = g_accept(p_t, "<");
let v957 = v956;
if (v957) {
let v959 = g_identifier(p_t);
let v960 = v959;
rt_put(p_t, "typeVar", v960);
rt_put(p_t, "concrete", "Generic");
let v961 = g_key("generic", v939);
rt_put(p_t, v961, v960);
let v962 = g_accept(p_t, ":");
if (v962) {
let v964 = g_identifier(p_t);
let v965 = v964;
let v966 = g_key("interface", v965);
let v967 = rt_lookup(p_t, v966);
if (rt_eq(v967, "")) {
g_error(p_t, "unknown interface bound");
}
let v969 = g_key("constraint", v939);
rt_put(p_t, v969, v965);
}
g_requireToken(p_t, ">");
let v970 = g_key("template", v939);
let v971 = rt_lookup(p_t, "pos");
rt_put(p_t, v970, v971);
}
let v972 = g_signature(p_t, v939);
let v973 = v972;
rt_put(p_t, "typeVar", "");
if (v957) {
let v975 = g_key("param", v939);
let v976 = g_key(v975, "0");
let v977 = rt_lookup(p_t, v976);
let v978 = v977;
let v979 = g_key("parameter", v939);
let v980 = g_key(v979, v978);
let v981 = rt_lookup(p_t, v980);
if (!rt_eq(v981, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v983 = rt_digits(v893);
let v984 = g_key("function", v983);
rt_put(p_t, v984, v939);
let v985 = g_key("header", v939);
rt_put(p_t, v985, v973);
let v986 = g_key("body", v939);
let v987 = rt_lookup(p_t, "pos");
rt_put(p_t, v986, v987);
let v988 = g_native(p_t);
let v989 = v988;
if (v989) {
v989 = (!v957); }
if (v989) {
let v991 = rt_lookup(p_t, "prototypes");
let v992 = g_cat(v991, v973, ";\n");
rt_put(p_t, "prototypes", v992);
}
let v993 = rt_add(v893, 1n);
v893 = v993;
g_requireToken(p_t, "{");
let v994 = 1n;
while (true) {
if (!((v994>0n))) break;
let v996 = g_take(p_t);
let v997 = v996;
if (rt_eq(v997, "{")) {
let v999 = rt_add(v994, 1n);
v994 = v999;
}
if (rt_eq(v997, "}")) {
let v1001 = rt_sub(v994, 1n);
v994 = v1001;
}
}
}
}
}
}
}
}
return v893;
}
function g_fresh(p_t) {
let v1004 = rt_lookup(p_t, "counter");
let v1005 = rt_number(v1004);
let v1006 = rt_add(v1005, 1n);
let v1007 = rt_digits(v1006);
let v1008 = v1007;
rt_put(p_t, "counter", v1008);
let v1009 = rt_concat("v", v1008);
return v1009;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v1012 = rt_lookup(p_t, "scope");
let v1013 = g_key(v1012, p_name);
let v1014 = v1013;
let v1015 = rt_lookup(p_t, v1014);
if (!rt_eq(v1015, "")) {
let v1017 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v1017);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v1014, p_code);
let v1019 = g_key("kind", p_code);
rt_put(p_t, v1019, p_k);
if (p_mutable) {
let v1021 = g_key("mut", p_code);
rt_put(p_t, v1021, "yes");
}
}
function g_findBinding(p_t, p_name) {
let v1024 = rt_lookup(p_t, "scope");
let v1025 = v1024;
while (true) {
if (!(!rt_eq(v1025, ""))) break;
let v1027 = g_key(v1025, p_name);
let v1028 = rt_lookup(p_t, v1027);
let v1029 = v1028;
if (!rt_eq(v1029, "")) {
return v1029;
}
let v1031 = g_key("parent", v1025);
let v1032 = rt_lookup(p_t, v1031);
v1025 = v1032;
}
return "";
}
function g_variable(p_t, p_name, p_token) {
let v1035 = g_findBinding(p_t, p_name);
let v1036 = v1035;
if (rt_eq(v1036, "")) {
let v1038 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v1038);
}
let v1039 = g_key("kind", v1036);
let v1040 = rt_lookup(p_t, v1039);
let v1041 = v1040;
let v1042 = rt_lookup(p_t, "lambda");
let v1043 = !rt_eq(v1042, "");
if (v1043) {
v1043 = !rt_eq(v1036, "arg"); }
if (v1043) {
g_same(p_t, "Int", v1041);
let v1045 = rt_lookup(p_t, "captureCount");
let v1046 = v1045;
let v1047 = rt_lookup(p_t, "captures");
let v1048 = g_cat(v1047, ",", v1036);
rt_put(p_t, "captures", v1048);
let v1049 = rt_number(v1046);
let v1050 = rt_add(v1049, 1n);
let v1051 = rt_digits(v1050);
rt_put(p_t, "captureCount", v1051);
let v1052 = g_cat("env[", v1046, "]");
let v1053 = g_Expr(v1041, v1052);
return v1053;
}
let v1054 = g_Expr(v1041, v1036);
return v1054;
}
function g_storeTemp(p_t, p_k, p_code) {
let v1057 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1057, "")) {
let v1059 = g_Expr(p_k, p_code);
return v1059;
}
if (rt_eq(p_k, "Unit")) {
let v1061 = rt_concat(p_code, ";");
g_emit(p_t, v1061);
let v1062 = g_Expr("Unit", "");
return v1062;
}
let v1063 = g_fresh(p_t);
let v1064 = g_localSlot(p_t, p_k, v1063);
let v1065 = v1064;
let v1066 = g_declaration(p_t, p_k, v1065);
let v1067 = rt_concat(p_code, ";");
let v1068 = g_cat(v1066, " = ", v1067);
g_emit(p_t, v1068);
g_root(p_t, p_k, v1065);
let v1069 = g_Expr(p_k, v1065);
return v1069;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v1072 = g_native(p_t);
if (v1072) {
let v1074 = g_typename(p_k);
let v1075 = g_cat("(", v1074, "){");
let v1076 = v1075;
if (p_ok) {
let v1078 = rt_concat(v1076, ".ok=true,.val=");
let v1079 = g_cat(v1078, p_value, "}");
return v1079;
}
let v1080 = rt_concat(v1076, ".ok=false,.err=");
let v1081 = g_cat(v1080, p_value, "}");
return v1081;
}
if (p_ok) {
let v1083 = g_cat("({ok:true,val:", p_value, "})");
return v1083;
}
let v1084 = g_cat("({ok:false,err:", p_value, "})");
return v1084;
}
function g_specialize(p_t, p_name, p_k) {
let v1087 = g_key("generic", p_name);
let v1088 = rt_lookup(p_t, v1087);
let v1089 = v1088;
if (rt_eq(v1089, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v1092 = g_key("constraint", p_name);
let v1093 = rt_lookup(p_t, v1092);
let v1094 = v1093;
let v1095 = !rt_eq(v1094, "");
if (v1095) {
let v1096 = g_key("impl", v1094);
let v1097 = g_key(v1096, p_k);
let v1098 = rt_lookup(p_t, v1097);
v1095 = rt_eq(v1098, ""); }
if (v1095) {
let v1100 = g_cat(p_k, " does not implement ", v1094);
g_error(p_t, v1100);
}
let v1101 = g_key(p_name, p_k);
let v1102 = v1101;
let v1103 = g_key("fn", v1102);
let v1104 = rt_lookup(p_t, v1103);
if (!rt_eq(v1104, "")) {
return v1102;
}
let v1106 = rt_lookup(p_t, "count");
let v1107 = v1106;
let v1108 = rt_lookup(p_t, "pos");
let v1109 = v1108;
let v1110 = rt_lookup(p_t, "typeVar");
let v1111 = v1110;
let v1112 = rt_lookup(p_t, "concrete");
let v1113 = v1112;
rt_put(p_t, "typeVar", v1089);
rt_put(p_t, "concrete", p_k);
let v1114 = g_key("template", p_name);
let v1115 = rt_lookup(p_t, v1114);
rt_put(p_t, "pos", v1115);
let v1116 = g_key("symbol", v1102);
let v1117 = rt_concat("instance_", v1107);
rt_put(p_t, v1116, v1117);
let v1118 = g_key("async", v1102);
let v1119 = g_key("async", p_name);
let v1120 = rt_lookup(p_t, v1119);
rt_put(p_t, v1118, v1120);
let v1121 = g_signature(p_t, v1102);
let v1122 = v1121;
let v1123 = g_key("function", v1107);
rt_put(p_t, v1123, v1102);
let v1124 = g_key("header", v1102);
rt_put(p_t, v1124, v1122);
let v1125 = g_key("body", v1102);
let v1126 = rt_lookup(p_t, "pos");
rt_put(p_t, v1125, v1126);
let v1127 = g_key("space", v1102);
let v1128 = g_key("space", p_name);
let v1129 = rt_lookup(p_t, v1128);
rt_put(p_t, v1127, v1129);
let v1130 = g_key("substitution", v1102);
rt_put(p_t, v1130, v1089);
let v1131 = g_key("actual", v1102);
rt_put(p_t, v1131, p_k);
let v1132 = rt_number(v1107);
let v1133 = rt_add(v1132, 1n);
let v1134 = rt_digits(v1133);
rt_put(p_t, "count", v1134);
let v1135 = g_native(p_t);
if (v1135) {
let v1137 = rt_lookup(p_t, "prototypes");
let v1138 = g_cat(v1137, v1122, ";\n");
rt_put(p_t, "prototypes", v1138);
}
rt_put(p_t, "typeVar", v1111);
rt_put(p_t, "concrete", v1113);
rt_put(p_t, "pos", v1109);
return v1102;
}
function g_showTypes(p_types) {
let v1141 = rt_dictionary();
let v1142 = v1141;
let v1143 = 0n;
let v1144 = 0n;
while (true) {
let v1145 = rt_bytes(p_types);
if (!((v1144<v1145))) break;
let v1147 = rt_byteAt(p_types, v1144);
if ((v1147==58n)) {
if ((v1143!=0n)) {
rt_pushText(v1142, ", ");
}
let v1150 = rt_cut(p_types, v1143, v1144);
rt_pushText(v1142, v1150);
let v1151 = rt_add(v1144, 1n);
v1143 = v1151;
}
let v1152 = rt_add(v1144, 1n);
v1144 = v1152;
}
let v1153 = rt_finish(v1142);
let v1154 = g_cat("(", v1153, ")");
return v1154;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v1157 = "";
let v1158 = "";
let v1159 = p_receiver.m_kind;
if (!rt_eq(v1159, "")) {
let v1161 = rt_concat(v1159, ":");
v1157 = v1161;
v1158 = p_receiver.m_code;
}
let v1162 = "";
let v1163 = g_accept(p_t, ")");
if ((!v1163)) {
let v1165 = true;
while (true) {
if (!(v1165)) break;
let v1167 = g_expression(p_t, 1n);
let v1168 = v1167;
if (!rt_eq(v1159, "")) {
v1162 = v1168.m_code;
}
if (rt_eq(v1168.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v1159, "")) {
v1159 = v1168.m_kind;
}
if (!rt_eq(v1158, "")) {
let v1173 = rt_concat(v1158, ", ");
v1158 = v1173;
}
let v1174 = rt_concat(v1158, v1168.m_code);
v1158 = v1174;
let v1175 = g_cat(v1157, v1168.m_kind, ":");
v1157 = v1175;
let v1176 = g_accept(p_t, ",");
v1165 = v1176;
}
g_requireToken(p_t, ")");
}
let v1177 = g_parsingTemplate(p_t);
if (v1177) {
let v1179 = g_Expr("Generic", "");
return v1179;
}
let v1180 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1180, "")) {
g_error(p_t, "integer closures allow arithmetic only");
}
let v1182 = g_findBinding(p_t, p_original);
let v1183 = v1182;
let v1184 = !rt_eq(v1183, "");
if (v1184) {
let v1185 = g_key("kind", v1183);
let v1186 = rt_lookup(p_t, v1185);
v1184 = rt_eq(v1186, "IntFn"); }
if (v1184) {
g_same(p_t, "Int:", v1157);
let v1188 = g_cat("rt_apply(", v1183, ", ");
let v1189 = g_cat(v1188, v1158, ")");
let v1190 = g_storeTemp(p_t, "Int", v1189);
return v1190;
}
if (rt_eq(p_original, "Some")) {
let v1192 = rt_eq(v1159, "");
if (!v1192) {
let v1193 = rt_concat(v1159, ":");
v1192 = !rt_eq(v1157, v1193); }
if (v1192) {
g_error(p_t, "Some expects one value");
}
let v1195 = g_optionKind(p_t, v1159);
let v1196 = v1195;
let v1197 = g_variant(p_t, v1196, true, v1158);
let v1198 = g_storeTemp(p_t, v1196, v1197);
return v1198;
}
let v1199 = g_key("element", v1159);
let v1200 = rt_lookup(p_t, v1199);
let v1201 = v1200;
let v1202 = !rt_eq(v1201, "");
if (v1202) {
let v1203 = rt_eq(p_original, "len");
if (!v1203) {
v1203 = rt_eq(p_original, "append"); }
let v1204 = v1203;
if (!v1204) {
v1204 = rt_eq(p_original, "index"); }
v1202 = v1204; }
if (v1202) {
if (rt_eq(p_original, "len")) {
let v1207 = rt_concat(v1159, ":");
g_same(p_t, v1207, v1157);
let v1208 = g_native(p_t);
if (v1208) {
let v1210 = rt_concat(v1158, ".size");
let v1211 = g_Expr("Int", v1210);
return v1211;
}
let v1212 = g_cat("rt_len(", v1158, ")");
let v1213 = g_storeTemp(p_t, "Int", v1212);
return v1213;
}
if (rt_eq(p_original, "index")) {
let v1215 = rt_concat(v1159, ":Int:");
g_same(p_t, v1215, v1157);
let v1216 = g_vectorIndex(p_t, v1201, v1158);
return v1216;
}
let v1217 = rt_concat(v1201, ":");
let v1218 = g_cat(v1159, ":", v1217);
g_same(p_t, v1218, v1157);
let v1219 = g_native(p_t);
if ((!v1219)) {
let v1221 = g_cat("rt_append(", v1158, ")");
let v1222 = g_storeTemp(p_t, v1159, v1221);
return v1222;
}
let v1223 = rt_bytes(v1158);
let v1224 = rt_bytes(v1162);
let v1225 = rt_sub(v1223, v1224);
let v1226 = rt_sub(v1225, 2n);
let v1227 = rt_cut(v1158, 0n, v1226);
let v1228 = v1227;
let v1229 = g_typename(v1201);
let v1230 = g_cat("(", v1229, "[]){");
let v1231 = v1230;
let v1232 = g_cat("rt_extend(", v1228, ", ");
let v1233 = rt_concat(v1162, "})");
let v1234 = g_cat(v1232, v1231, v1233);
let v1235 = g_storeTemp(p_t, v1159, v1234);
return v1235;
}
let v1236 = g_specialize(p_t, p_original, v1159);
let v1237 = v1236;
let v1238 = rt_eq(v1237, "Ok");
if (!v1238) {
v1238 = rt_eq(v1237, "Err"); }
if (v1238) {
let v1240 = rt_lookup(p_t, "return");
let v1241 = v1240;
let v1242 = g_key("payload", v1241);
let v1243 = rt_lookup(p_t, v1242);
let v1244 = v1243;
if (rt_eq(v1244, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v1237, "Ok")) {
let v1247 = rt_concat(v1244, ":");
g_same(p_t, v1247, v1157);
}
else {
g_same(p_t, "Str:", v1157);
}
let v1249 = g_variant(p_t, v1241, rt_eq(v1237, "Ok"), v1158);
let v1250 = g_storeTemp(p_t, v1241, v1249);
return v1250;
}
if (rt_eq(v1237, "print")) {
let v1252 = !rt_eq(v1157, "F32:");
if (v1252) {
v1252 = !rt_eq(v1157, "F64:"); }
let v1253 = v1252;
if (v1253) {
v1253 = !rt_eq(v1157, "Int:"); }
let v1254 = v1253;
if (v1254) {
v1254 = !rt_eq(v1157, "UInt:"); }
let v1255 = v1254;
if (v1255) {
v1255 = !rt_eq(v1157, "Byte:"); }
let v1256 = v1255;
if (v1256) {
v1256 = !rt_eq(v1157, "Str:"); }
let v1257 = v1256;
if (v1257) {
v1257 = !rt_eq(v1157, "Bool:"); }
if (v1257) {
g_error(p_t, "print expects one scalar");
}
let v1259 = "rt_printStr";
if (rt_eq(v1157, "Int:")) {
v1259 = "rt_printInt";
}
let v1261 = rt_eq(v1157, "UInt:");
if (!v1261) {
v1261 = rt_eq(v1157, "Byte:"); }
if (v1261) {
v1259 = "rt_printUInt";
}
if (rt_eq(v1157, "Bool:")) {
v1259 = "rt_printBool";
}
if (rt_eq(v1157, "F32:")) {
v1259 = "rt_printF32";
}
if (rt_eq(v1157, "F64:")) {
v1259 = "rt_printF64";
}
let v1266 = rt_concat(v1158, ")");
let v1267 = g_cat(v1259, "(", v1266);
let v1268 = g_storeTemp(p_t, "Unit", v1267);
return v1268;
}
let v1269 = rt_lookup(p_t, "module:tasks");
if (rt_eq(v1269, "")) {
let v1271 = rt_eq(v1237, "tasks::sleep");
if (!v1271) {
v1271 = rt_eq(v1237, "tasks::yield_now"); }
if (v1271) {
let v1273 = "rt_taskYield";
if (rt_eq(v1237, "tasks::sleep")) {
g_same(p_t, "Int:", v1157);
v1273 = "rt_taskSleep";
}
else {
g_same(p_t, "", v1157);
}
let v1276 = g_taskKind(p_t, "Unit");
let v1277 = rt_concat(v1158, ")");
let v1278 = g_cat(v1273, "(", v1277);
let v1279 = g_storeTemp(p_t, v1276, v1278);
return v1279;
}
if (rt_eq(v1237, "tasks::ready")) {
let v1281 = g_isTask(v1159);
let v1282 = (!v1281);
if (!v1282) {
let v1283 = rt_concat(v1159, ":");
v1282 = !rt_eq(v1157, v1283); }
if (v1282) {
g_errorAt(p_t, p_token, "ready expects one Task");
}
let v1285 = g_cat("rt_taskReady(", v1158, ")");
let v1286 = g_storeTemp(p_t, "Bool", v1285);
return v1286;
}
}
let v1287 = g_key("fn", v1237);
let v1288 = rt_lookup(p_t, v1287);
let v1289 = v1288;
if (rt_eq(v1289, "")) {
let v1291 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1291);
}
let v1292 = g_key("async", v1237);
let v1293 = rt_lookup(p_t, v1292);
if (!rt_eq(v1293, "")) {
let v1295 = g_taskKind(p_t, v1289);
v1289 = v1295;
}
let v1296 = g_key("params", v1237);
let v1297 = rt_lookup(p_t, v1296);
let v1298 = v1297;
if (!rt_eq(v1298, v1157)) {
let v1300 = g_showTypes(v1298);
let v1301 = rt_concat("expected ", v1300);
let v1302 = g_showTypes(v1157);
let v1303 = g_cat(v1301, ", got ", v1302);
g_errorAt(p_t, p_token, v1303);
}
let v1304 = g_key("symbol", v1237);
let v1305 = rt_lookup(p_t, v1304);
let v1306 = v1305;
if (rt_eq(v1306, "")) {
let v1308 = rt_concat("g_", v1237);
v1306 = v1308;
}
let v1309 = g_key("builtin", v1237);
let v1310 = rt_lookup(p_t, v1309);
if (!rt_eq(v1310, "")) {
let v1312 = rt_bytes(v1237);
let v1313 = (v1312>=4n);
if (v1313) {
let v1314 = rt_cut(v1237, 0n, 4n);
v1313 = rt_eq(v1314, "host"); }
if (v1313) {
rt_put(p_t, "io", "yes");
let v1316 = rt_eq(v1237, "hostListen");
if (!v1316) {
v1316 = rt_eq(v1237, "hostPoll"); }
let v1317 = v1316;
if (!v1317) {
v1317 = rt_eq(v1237, "hostReply"); }
let v1318 = v1317;
if (!v1318) {
v1318 = rt_eq(v1237, "hostStop"); }
let v1319 = v1318;
if (!v1319) {
v1319 = rt_eq(v1237, "hostChannel"); }
if (v1319) {
rt_put(p_t, "serverHost", "yes");
}
let v1321 = rt_eq(v1237, "hostLaunch");
if (!v1321) {
v1321 = rt_eq(v1237, "hostJob"); }
let v1322 = v1321;
if (!v1322) {
v1322 = rt_eq(v1237, "hostSleep"); }
if (v1322) {
rt_put(p_t, "networkHost", "yes");
}
let v1324 = rt_eq(v1237, "hostDownload");
if (!v1324) {
v1324 = rt_eq(v1237, "hostReceive"); }
if (v1324) {
rt_put(p_t, "downloadHost", "yes");
}
if (rt_eq(v1237, "hostDatabase")) {
rt_put(p_t, "sqliteHost", "yes");
}
let v1327 = rt_eq(v1237, "hostStream");
if (!v1327) {
v1327 = rt_eq(v1237, "hostChunk"); }
let v1328 = v1327;
if (!v1328) {
v1328 = rt_eq(v1237, "hostSend"); }
if (v1328) {
rt_put(p_t, "streamsHost", "yes");
}
}
let v1330 = rt_concat("rt_", v1237);
v1306 = v1330;
let v1331 = rt_bytes(v1237);
let v1332 = (v1331>4n);
if (v1332) {
let v1333 = rt_cut(v1237, 0n, 4n);
v1332 = rt_eq(v1333, "ui::"); }
if (v1332) {
let v1335 = rt_bytes(v1237);
let v1336 = rt_cut(v1237, 4n, v1335);
let v1337 = rt_concat("ui.", v1336);
v1306 = v1337;
}
}
let v1338 = g_native(p_t);
let v1339 = v1338;
if (v1339) {
let v1340 = g_key("struct", v1237);
let v1341 = rt_lookup(p_t, v1340);
v1339 = !rt_eq(v1341, ""); }
if (v1339) {
let v1343 = g_cat("(R_", v1237, "){");
let v1344 = g_cat(v1343, v1158, "}");
let v1345 = g_storeTemp(p_t, v1289, v1344);
return v1345;
}
let v1346 = rt_concat(v1158, ")");
let v1347 = g_cat(v1306, "(", v1346);
let v1348 = g_storeTemp(p_t, v1289, v1347);
return v1348;
}
function g_vectorIndex(p_t, p_elem, p_values) {
let v1351 = g_native(p_t);
if ((!v1351)) {
let v1353 = g_cat("rt_index(", p_values, ")");
let v1354 = g_storeTemp(p_t, p_elem, v1353);
return v1354;
}
let v1355 = g_typename(p_elem);
let v1356 = g_cat("*(", v1355, " *)rt_element(");
let v1357 = g_cat(v1356, p_values, ")");
let v1358 = g_storeTemp(p_t, p_elem, v1357);
return v1358;
}
function g_listLiteral(p_t) {
let v1361 = rt_lookup(p_t, "hint");
let v1362 = g_key("element", v1361);
let v1363 = rt_lookup(p_t, v1362);
let v1364 = v1363;
rt_put(p_t, "hint", "");
let v1365 = "";
let v1366 = 0n;
let v1367 = true;
while (true) {
let v1368 = v1367;
if (v1368) {
let v1369 = g_peek(p_t);
v1368 = !rt_eq(v1369, "]"); }
if (!(v1368)) break;
let v1371 = g_expression(p_t, 1n);
let v1372 = v1371;
if (rt_eq(v1364, "")) {
v1364 = v1372.m_kind;
}
g_same(p_t, v1364, v1372.m_kind);
if ((v1366>0n)) {
let v1375 = rt_concat(v1365, ", ");
v1365 = v1375;
}
let v1376 = rt_concat(v1365, v1372.m_code);
v1365 = v1376;
let v1377 = rt_add(v1366, 1n);
v1366 = v1377;
let v1378 = g_accept(p_t, ",");
v1367 = v1378;
}
g_requireToken(p_t, "]");
if (rt_eq(v1364, "")) {
v1364 = "Int";
}
let v1380 = g_listKind(p_t, v1364);
let v1381 = v1380;
let v1382 = g_native(p_t);
if ((!v1382)) {
let v1384 = g_cat("[", v1365, "]");
let v1385 = g_storeTemp(p_t, v1381, v1384);
return v1385;
}
if (!rt_eq(v1364, "Int")) {
let v1387 = "NULL";
let v1388 = g_managed(v1364);
if (v1388) {
let v1390 = g_typename(v1364);
let v1391 = rt_concat("rt_trace_", v1390);
v1387 = v1391;
}
let v1392 = "NULL";
if ((v1366>0n)) {
let v1394 = g_typename(v1364);
let v1395 = g_cat("(", v1394, "[]){");
let v1396 = g_cat(v1395, v1365, "}");
v1392 = v1396;
}
let v1397 = g_typename(v1364);
let v1398 = g_cat("sizeof(", v1397, "), ");
let v1399 = v1398;
let v1400 = rt_digits(v1366);
let v1401 = g_cat(v1400, ", ", v1399);
let v1402 = g_cat(v1392, ", ", v1401);
let v1403 = v1402;
let v1404 = rt_concat(v1387, ")");
let v1405 = g_cat("rt_vector(", v1403, v1404);
let v1406 = g_storeTemp(p_t, v1381, v1405);
return v1406;
}
if ((v1366==0n)) {
let v1408 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1408;
}
let v1409 = g_cat("rt_list((Int[]){", v1365, "}, ");
let v1410 = v1409;
let v1411 = rt_digits(v1366);
let v1412 = g_cat(v1410, v1411, ")");
let v1413 = g_storeTemp(p_t, "Ints", v1412);
return v1413;
}
function g_quoteToken(p_t, p_word) {
let v1416 = g_native(p_t);
let v1417 = v1416;
let v1418 = rt_lookup(p_t, "web");
let v1419 = rt_eq(v1418, "yes");
let v1420 = (!v1417);
if (v1420) {
v1420 = (!v1419); }
if (v1420) {
return p_word;
}
let v1422 = rt_dictionary();
let v1423 = v1422;
let v1424 = 0n;
let v1425 = 0n;
while (true) {
let v1426 = rt_bytes(p_word);
if (!((v1425<v1426))) break;
let v1428 = rt_byteAt(p_word, v1425);
let v1429 = v1428;
let v1430 = v1417;
if (v1430) {
v1430 = (v1429==63n); }
let v1431 = v1430;
if (!v1431) {
let v1432 = v1419;
if (v1432) {
v1432 = (v1429==60n); }
v1431 = v1432; }
if (v1431) {
let v1434 = rt_cut(p_word, v1424, v1425);
rt_pushText(v1423, v1434);
if (v1417) {
rt_pushText(v1423, "\\?");
}
else {
rt_pushText(v1423, "\\x3c");
}
let v1437 = rt_add(v1425, 1n);
v1424 = v1437;
}
let v1438 = rt_add(v1425, 1n);
v1425 = v1438;
}
let v1439 = rt_cut(p_word, v1424, v1425);
rt_pushText(v1423, v1439);
let v1440 = rt_finish(v1423);
return v1440;
}
function g_suspend(p_t, p_job) {
let v1443 = rt_lookup(p_t, "suspends");
if (rt_eq(v1443, "")) {
g_error(p_t, "await requires async fn");
}
let v1445 = g_parsingTemplate(p_t);
if (v1445) {
let v1447 = g_Expr("Generic", "");
return v1447;
}
let v1448 = g_key("joined", p_job.m_kind);
let v1449 = rt_lookup(p_t, v1448);
let v1450 = v1449;
if (rt_eq(v1450, "")) {
g_error(p_t, "await expects a Task");
}
let v1452 = g_native(p_t);
if ((!v1452)) {
let v1454 = g_cat("(yield ", p_job.m_code, ")");
let v1455 = g_storeTemp(p_t, v1450, v1454);
return v1455;
}
let v1456 = rt_lookup(p_t, "counter");
let v1457 = rt_number(v1456);
let v1458 = rt_add(v1457, 1n);
let v1459 = rt_digits(v1458);
let v1460 = v1459;
rt_put(p_t, "counter", v1460);
let v1461 = g_cat("self->wait = ", p_job.m_code, ";");
g_emit(p_t, v1461);
let v1462 = g_cat("self->pc = ", v1460, "; return; case ");
let v1463 = g_cat(v1462, v1460, ":;");
g_emit(p_t, v1463);
let v1464 = g_Expr("Unit", "");
let v1465 = v1464;
if (!rt_eq(v1450, "Unit")) {
let v1467 = g_typename(v1450);
let v1468 = g_cat("*(", v1467, " *)self->wait->value");
let v1469 = g_storeTemp(p_t, v1450, v1468);
v1465 = v1469;
}
g_emit(p_t, "self->wait = NULL;");
return v1465;
}
function g_closure(p_t) {
let v1472 = rt_lookup(p_t, "lambda");
if (!rt_eq(v1472, "")) {
g_error(p_t, "nested closure");
}
let v1474 = g_identifier(p_t);
let v1475 = v1474;
g_requireToken(p_t, ":");
g_requireToken(p_t, "Int");
g_requireToken(p_t, "|");
let v1476 = g_fresh(p_t);
let v1477 = v1476;
let v1478 = rt_lookup(p_t, "scope");
let v1479 = v1478;
let v1480 = g_key("parent", v1477);
rt_put(p_t, v1480, v1479);
rt_put(p_t, "scope", v1477);
g_bind(p_t, v1475, "Int", "arg", false);
rt_put(p_t, "lambda", v1477);
rt_put(p_t, "captures", "0");
rt_put(p_t, "captureCount", "1");
let v1481 = g_expression(p_t, 1n);
let v1482 = v1481;
g_same(p_t, "Int", v1482.m_kind);
rt_put(p_t, "lambda", "");
rt_put(p_t, "scope", v1479);
let v1483 = rt_lookup(p_t, "captures");
let v1484 = v1483;
let v1485 = g_native(p_t);
if ((!v1485)) {
let v1487 = g_cat("((env)=>arg=>", v1482.m_code, ")([");
let v1488 = v1487;
let v1489 = g_cat(v1488, v1484, "])");
let v1490 = g_storeTemp(p_t, "IntFn", v1489);
return v1490;
}
let v1491 = rt_concat("lambda_", v1477);
let v1492 = v1491;
let v1493 = g_cat("static Int ", v1492, "(Int arg, const Int *env) { (void)env; return ");
let v1494 = v1493;
let v1495 = g_cat(v1494, v1482.m_code, "; }");
g_declareType(p_t, v1495);
let v1496 = g_cat("rt_closure(", v1492, ",(Int[]){");
let v1497 = g_cat(v1496, v1484, "},sizeof(Int)*");
let v1498 = v1497;
let v1499 = rt_lookup(p_t, "captureCount");
let v1500 = g_cat(v1498, v1499, ")");
let v1501 = g_storeTemp(p_t, "IntFn", v1500);
return v1501;
}
function g_interpolate(p_t, p_raw) {
let v1504 = 1n;
let v1505 = v1504;
let v1506 = "\"\"";
while (true) {
let v1507 = rt_bytes(p_raw);
let v1508 = rt_sub(v1507, 1n);
if (!((v1504<v1508))) break;
let v1510 = rt_byteAt(p_raw, v1504);
if ((v1510==123n)) {
let v1512 = rt_cut(p_raw, v1505, v1504);
let v1513 = g_cat("\"", v1512, "\"");
let v1514 = g_quoteToken(p_t, v1513);
let v1515 = v1514;
let v1516 = g_cat("rt_concat(", v1506, ",");
let v1517 = g_cat(v1516, v1515, ")");
v1506 = v1517;
let v1518 = rt_add(v1504, 1n);
v1504 = v1518;
let v1519 = v1504;
while (true) {
let v1520 = rt_bytes(p_raw);
let v1521 = rt_sub(v1520, 1n);
let v1522 = (v1504<v1521);
if (v1522) {
let v1523 = rt_byteAt(p_raw, v1504);
v1522 = (v1523!=125n); }
if (!(v1522)) break;
let v1525 = rt_add(v1504, 1n);
v1504 = v1525;
}
let v1526 = rt_bytes(p_raw);
let v1527 = rt_sub(v1526, 1n);
if ((v1504==v1527)) {
g_error(p_t, "unclosed interpolation");
}
let v1529 = rt_cut(p_raw, v1519, v1504);
let v1530 = rt_lookup(p_t, "pos");
let v1531 = g_variable(p_t, v1529, v1530);
let v1532 = v1531;
let v1533 = v1532.m_code;
if (rt_eq(v1532.m_kind, "Int")) {
let v1535 = g_cat("rt_digits(", v1533, ")");
v1533 = v1535;
}
else {
if (rt_eq(v1532.m_kind, "Bool")) {
let v1537 = g_cat("(", v1533, " ? \"true\" : \"false\")");
v1533 = v1537;
}
else {
g_same(p_t, "Str", v1532.m_kind);
}
}
let v1539 = g_cat("rt_concat(", v1506, ",");
let v1540 = g_cat(v1539, v1533, ")");
v1506 = v1540;
let v1541 = rt_add(v1504, 1n);
v1505 = v1541;
}
let v1542 = rt_add(v1504, 1n);
v1504 = v1542;
}
let v1543 = rt_cut(p_raw, v1505, v1504);
let v1544 = g_cat("\"", v1543, "\"");
let v1545 = g_quoteToken(p_t, v1544);
let v1546 = v1545;
let v1547 = g_cat("rt_concat(", v1506, ",");
let v1548 = g_cat(v1547, v1546, ")");
let v1549 = g_storeTemp(p_t, "Str", v1548);
return v1549;
}
function g_atom(p_t) {
let v1552 = rt_lookup(p_t, "lambda");
let v1553 = !rt_eq(v1552, "");
if (v1553) {
let v1554 = g_peek(p_t);
let v1555 = rt_byteAt(v1554, 0n);
let v1556 = g_letter(v1555);
v1553 = (!v1556); }
let v1557 = v1553;
if (v1557) {
let v1558 = g_peek(p_t);
let v1559 = rt_byteAt(v1558, 0n);
let v1560 = g_digit(v1559);
v1557 = (!v1560); }
let v1561 = v1557;
if (v1561) {
let v1562 = g_peek(p_t);
v1561 = !rt_eq(v1562, "("); }
let v1563 = v1561;
if (v1563) {
let v1564 = g_peek(p_t);
v1563 = !rt_eq(v1564, "-"); }
if (v1563) {
g_error(p_t, "expected integer closure operand");
}
let v1566 = g_accept(p_t, "|");
if (v1566) {
let v1568 = g_closure(p_t);
return v1568;
}
let v1569 = g_peek(p_t);
let v1570 = rt_eq(v1569, "f");
if (v1570) {
let v1571 = rt_lookup(p_t, "pos");
let v1572 = rt_number(v1571);
let v1573 = rt_add(v1572, 1n);
let v1574 = rt_digits(v1573);
let v1575 = rt_lookup(p_t, v1574);
let v1576 = rt_byteAt(v1575, 0n);
v1570 = (v1576==34n); }
if (v1570) {
let v1578 = g_take(p_t);
let v1579 = g_take(p_t);
let v1580 = g_interpolate(p_t, v1579);
return v1580;
}
let v1581 = g_accept(p_t, "None");
if (v1581) {
let v1583 = rt_lookup(p_t, "hint");
let v1584 = v1583;
let v1585 = g_key("optional", v1584);
let v1586 = rt_lookup(p_t, v1585);
if (rt_eq(v1586, "")) {
g_error(p_t, "None requires Option type");
}
let v1588 = g_native(p_t);
if (v1588) {
let v1590 = g_typename(v1584);
let v1591 = g_cat("(", v1590, "){0}");
let v1592 = g_storeTemp(p_t, v1584, v1591);
return v1592;
}
let v1593 = g_storeTemp(p_t, v1584, "({ok:false})");
return v1593;
}
let v1594 = g_accept(p_t, "await");
if (v1594) {
let v1596 = g_expression(p_t, 7n);
let v1597 = g_suspend(p_t, v1596);
return v1597;
}
let v1598 = g_accept(p_t, "[");
if (v1598) {
let v1600 = g_listLiteral(p_t);
return v1600;
}
let v1601 = g_accept(p_t, "(");
if (v1601) {
let v1603 = g_expression(p_t, 1n);
let v1604 = v1603;
g_requireToken(p_t, ")");
return v1604;
}
let v1605 = g_accept(p_t, "!");
if (v1605) {
let v1607 = g_expression(p_t, 7n);
let v1608 = v1607;
g_same(p_t, "Bool", v1608.m_kind);
let v1609 = g_cat("(!", v1608.m_code, ")");
let v1610 = g_Expr("Bool", v1609);
return v1610;
}
let v1611 = g_accept(p_t, "-");
if (v1611) {
let v1613 = g_expression(p_t, 7n);
let v1614 = v1613;
let v1615 = g_parsingTemplate(p_t);
let v1616 = v1615;
if (v1616) {
v1616 = rt_eq(v1614.m_kind, "Generic"); }
if (v1616) {
return v1614;
}
let v1618 = g_floating(v1614.m_kind);
if (v1618) {
let v1620 = g_cat("(-", v1614.m_code, ")");
let v1621 = g_Expr(v1614.m_kind, v1620);
return v1621;
}
g_same(p_t, "Int", v1614.m_kind);
let v1622 = g_cat("rt_neg(", v1614.m_code, ")");
let v1623 = g_storeTemp(p_t, "Int", v1622);
return v1623;
}
let v1624 = g_peek(p_t);
let v1625 = v1624;
let v1626 = rt_eq(v1625, "true");
if (!v1626) {
v1626 = rt_eq(v1625, "false"); }
if (v1626) {
let v1628 = g_take(p_t);
let v1629 = g_Expr("Bool", v1628);
return v1629;
}
let v1630 = rt_byteAt(v1625, 0n);
let v1631 = g_digit(v1630);
if (v1631) {
let v1633 = g_take(p_t);
let v1634 = g_key("floatKind", v1625);
let v1635 = rt_lookup(p_t, v1634);
let v1636 = v1635;
if (!rt_eq(v1636, "")) {
let v1638 = g_key("floatValue", v1625);
let v1639 = rt_lookup(p_t, v1638);
let v1640 = v1639;
if (rt_eq(v1636, "F32")) {
let v1642 = g_cat("rt_f32(", v1640, ")");
let v1643 = g_Expr(v1636, v1642);
return v1643;
}
let v1644 = g_Expr(v1636, v1640);
return v1644;
}
let v1645 = "Int";
let v1646 = v1625;
let v1647 = rt_bytes(v1625);
let v1648 = v1647;
let v1649 = rt_sub(v1648, 1n);
let v1650 = rt_byteAt(v1625, v1649);
if ((v1650==117n)) {
v1645 = "UInt";
let v1652 = rt_sub(v1648, 1n);
let v1653 = rt_cut(v1625, 0n, v1652);
v1646 = v1653;
}
else {
let v1654 = rt_sub(v1648, 2n);
let v1655 = rt_byteAt(v1625, v1654);
if ((v1655==117n)) {
v1645 = "Byte";
let v1657 = rt_sub(v1648, 2n);
let v1658 = rt_cut(v1625, 0n, v1657);
v1646 = v1658;
}
}
let v1659 = g_native(p_t);
if ((!v1659)) {
let v1661 = rt_concat(v1646, "n");
let v1662 = g_Expr(v1645, v1661);
return v1662;
}
if (rt_eq(v1645, "Int")) {
let v1664 = g_cat("INT64_C(", v1646, ")");
let v1665 = g_Expr(v1645, v1664);
return v1665;
}
let v1666 = g_cat("UINT64_C(", v1646, ")");
let v1667 = g_Expr(v1645, v1666);
return v1667;
}
let v1668 = rt_byteAt(v1625, 0n);
if ((v1668==34n)) {
let v1670 = g_take(p_t);
let v1671 = g_quoteToken(p_t, v1670);
let v1672 = g_Expr("Str", v1671);
return v1672;
}
let v1673 = rt_lookup(p_t, "pos");
let v1674 = v1673;
let v1675 = g_identifier(p_t);
let v1676 = v1675;
let v1677 = g_accept(p_t, "::");
if (v1677) {
let v1679 = v1676;
let v1680 = g_identifier(p_t);
let v1681 = g_cat(v1676, "::", v1680);
v1676 = v1681;
let v1682 = g_key("enum", v1679);
let v1683 = rt_lookup(p_t, v1682);
if (!rt_eq(v1683, "")) {
let v1685 = g_key("case", v1676);
let v1686 = rt_lookup(p_t, v1685);
let v1687 = v1686;
if (rt_eq(v1687, "")) {
g_errorAt(p_t, v1674, "unknown enum variant");
}
let v1689 = g_native(p_t);
if (v1689) {
let v1691 = g_Expr(v1679, v1687);
return v1691;
}
let v1692 = rt_concat(v1687, "n");
let v1693 = g_Expr(v1679, v1692);
return v1693;
}
}
let v1694 = g_accept(p_t, "(");
if (v1694) {
let v1696 = rt_lookup(p_t, "currentSpace");
let v1697 = rt_concat(v1696, v1676);
let v1698 = v1697;
let v1699 = g_key("fn", v1698);
let v1700 = rt_lookup(p_t, v1699);
if (!rt_eq(v1700, "")) {
v1676 = v1698;
}
let v1702 = g_Expr("", "");
let v1703 = g_call(p_t, v1676, v1702, v1674);
return v1703;
}
let v1704 = g_variable(p_t, v1676, v1674);
return v1704;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1709 = rt_eq(p_op, "==");
if (!v1709) {
v1709 = rt_eq(p_op, "!="); }
if (v1709) {
return 3n;
}
let v1711 = rt_eq(p_op, "<");
if (!v1711) {
v1711 = rt_eq(p_op, ">"); }
let v1712 = v1711;
if (!v1712) {
v1712 = rt_eq(p_op, "<="); }
let v1713 = v1712;
if (!v1713) {
v1713 = rt_eq(p_op, ">="); }
if (v1713) {
return 4n;
}
let v1715 = rt_eq(p_op, "+");
if (!v1715) {
v1715 = rt_eq(p_op, "-"); }
if (v1715) {
return 5n;
}
let v1717 = rt_eq(p_op, "*");
if (!v1717) {
v1717 = rt_eq(p_op, "/"); }
let v1718 = v1717;
if (!v1718) {
v1718 = rt_eq(p_op, "%"); }
if (v1718) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1722 = g_parsingTemplate(p_t);
let v1723 = v1722;
if (v1723) {
let v1724 = rt_eq(p_a.m_kind, "Generic");
if (!v1724) {
v1724 = rt_eq(p_b.m_kind, "Generic"); }
v1723 = v1724; }
if (v1723) {
let v1726 = g_Expr("Generic", "");
return v1726;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1727 = g_floating(p_a.m_kind);
if (v1727) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1730 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1731 = g_cat("(", v1730, ")");
let v1732 = v1731;
let v1733 = g_precedence(p_op);
if ((v1733<=4n)) {
let v1735 = g_Expr("Bool", v1732);
return v1735;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1737 = g_cat("rt_f32(", v1732, ")");
v1732 = v1737;
}
let v1738 = g_storeTemp(p_t, p_a.m_kind, v1732);
return v1738;
}
let v1739 = rt_eq(p_op, "==");
if (!v1739) {
v1739 = rt_eq(p_op, "!="); }
if (v1739) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1742 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1742 = "!rt_eq(";
}
let v1744 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1745 = g_cat(v1742, v1744, ")");
let v1746 = g_Expr("Bool", v1745);
return v1746;
}
let v1747 = g_scalarInt(p_a.m_kind);
let v1748 = (!v1747);
if (v1748) {
v1748 = !rt_eq(p_a.m_kind, "Bool"); }
let v1749 = v1748;
if (v1749) {
let v1750 = g_key("enum", p_a.m_kind);
let v1751 = rt_lookup(p_t, v1750);
v1749 = rt_eq(v1751, ""); }
if (v1749) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1754 = g_scalarInt(p_a.m_kind);
if ((!v1754)) {
g_error(p_t, "expected integer operands");
}
}
let v1756 = g_precedence(p_op);
if ((v1756<=4n)) {
let v1758 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1759 = g_cat("(", v1758, ")");
let v1760 = g_Expr("Bool", v1759);
return v1760;
}
let v1761 = "add";
if (rt_eq(p_op, "-")) {
v1761 = "sub";
}
if (rt_eq(p_op, "*")) {
v1761 = "mul";
}
if (rt_eq(p_op, "/")) {
v1761 = "div";
}
if (rt_eq(p_op, "%")) {
v1761 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1767 = g_cat(p_a.m_kind, "_", v1761);
v1761 = v1767;
}
let v1768 = g_cat("rt_", v1761, "(");
let v1769 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1770 = g_cat(v1768, v1769, ")");
let v1771 = g_storeTemp(p_t, p_a.m_kind, v1770);
return v1771;
}
function g_expression(p_t, p_minRank) {
let v1774 = g_atom(p_t);
let v1775 = v1774;
while (true) {
let v1776 = g_peek(p_t);
let v1777 = rt_eq(v1776, ".");
if (!v1777) {
let v1778 = g_peek(p_t);
v1777 = rt_eq(v1778, "["); }
if (!(v1777)) break;
let v1780 = g_accept(p_t, "[");
if (v1780) {
let v1782 = g_key("element", v1775.m_kind);
let v1783 = rt_lookup(p_t, v1782);
let v1784 = v1783;
if (rt_eq(v1784, "")) {
g_same(p_t, "Ints", v1775.m_kind);
}
let v1786 = g_expression(p_t, 1n);
let v1787 = v1786;
g_same(p_t, "Int", v1787.m_kind);
g_requireToken(p_t, "]");
if (rt_eq(v1784, "")) {
let v1789 = g_cat(v1775.m_code, ", ", v1787.m_code);
let v1790 = g_cat("rt_index(", v1789, ")");
let v1791 = g_storeTemp(p_t, "Int", v1790);
v1775 = v1791;
}
else {
let v1793 = g_cat(v1775.m_code, ", ", v1787.m_code);
let v1794 = g_vectorIndex(p_t, v1784, v1793);
v1775 = v1794;
}
}
else {
g_requireToken(p_t, ".");
let v1796 = rt_lookup(p_t, "pos");
let v1797 = v1796;
let v1798 = g_identifier(p_t);
let v1799 = v1798;
let v1800 = rt_eq(v1799, "await");
if (v1800) {
let v1801 = g_isTask(v1775.m_kind);
let v1802 = v1801;
if (!v1802) {
let v1803 = g_parsingTemplate(p_t);
v1802 = v1803; }
v1800 = v1802; }
if (v1800) {
let v1805 = g_suspend(p_t, v1775);
v1775 = v1805;
}
else {
let v1806 = g_accept(p_t, "(");
if (v1806) {
let v1808 = g_cat(v1775.m_kind, "::", v1799);
let v1809 = g_call(p_t, v1808, v1775, v1797);
v1775 = v1809;
}
else {
let v1810 = g_parsingTemplate(p_t);
if (v1810) {
let v1812 = g_Expr("Generic", "");
v1775 = v1812;
}
else {
let v1814 = g_key("field", v1775.m_kind);
let v1815 = g_key(v1814, v1799);
let v1816 = rt_lookup(p_t, v1815);
let v1817 = v1816;
if (rt_eq(v1817, "")) {
let v1819 = rt_concat("unknown field ", v1799);
g_errorAt(p_t, v1797, v1819);
}
let v1820 = g_cat(v1775.m_code, ".m_", v1799);
let v1821 = g_Expr(v1817, v1820);
v1775 = v1821;
}
}
}
}
}
while (true) {
let v1822 = g_peek(p_t);
let v1823 = g_precedence(v1822);
if (!((v1823>=p_minRank))) break;
let v1825 = g_take(p_t);
let v1826 = v1825;
let v1827 = rt_lookup(p_t, "lambda");
let v1828 = !rt_eq(v1827, "");
if (v1828) {
let v1829 = g_precedence(v1826);
v1828 = (v1829<5n); }
if (v1828) {
g_error(p_t, "expected integer arithmetic in closure");
}
let v1831 = g_precedence(v1826);
let v1832 = v1831;
if ((v1832<=2n)) {
g_same(p_t, "Bool", v1775.m_kind);
let v1834 = g_storeTemp(p_t, "Bool", v1775.m_code);
let v1835 = v1834;
let v1836 = v1835.m_code;
if (rt_eq(v1826, "||")) {
let v1838 = rt_concat("!", v1836);
v1836 = v1838;
}
let v1839 = g_cat("if (", v1836, ") {");
g_emit(p_t, v1839);
let v1840 = g_saveRoots(p_t);
let v1841 = v1840;
let v1842 = rt_add(v1832, 1n);
let v1843 = g_expression(p_t, v1842);
let v1844 = v1843;
g_same(p_t, "Bool", v1844.m_kind);
let v1845 = g_native(p_t);
if (v1845) {
let v1847 = rt_concat(v1844.m_code, ";");
let v1848 = g_cat(v1835.m_code, " = ", v1847);
g_emit(p_t, v1848);
g_restoreRoots(p_t, v1841);
g_emit(p_t, "}");
}
else {
let v1850 = rt_concat(v1844.m_code, "; }");
let v1851 = g_cat(v1835.m_code, " = ", v1850);
g_emit(p_t, v1851);
}
v1775 = v1835;
}
else {
let v1853 = rt_add(v1832, 1n);
let v1854 = g_expression(p_t, v1853);
let v1855 = v1854;
let v1856 = g_combine(p_t, v1826, v1775, v1855);
v1775 = v1856;
}
}
return v1775;
}
function g_conditional(p_t) {
let v1859 = g_expression(p_t, 1n);
let v1860 = v1859;
g_same(p_t, "Bool", v1860.m_kind);
let v1861 = g_cat("if (", v1860.m_code, ") {");
g_emit(p_t, v1861);
let v1862 = g_block(p_t);
let v1863 = v1862;
g_emit(p_t, "}");
let v1864 = g_accept(p_t, "else");
if ((!v1864)) {
return false;
}
g_emit(p_t, "else {");
let v1866 = false;
let v1867 = g_accept(p_t, "if");
if (v1867) {
let v1869 = g_conditional(p_t);
v1866 = v1869;
}
else {
let v1871 = g_block(p_t);
v1866 = v1871;
}
g_emit(p_t, "}");
let v1872 = v1863;
if (v1872) {
v1872 = v1866; }
return v1872;
}
function g_matchArms(p_t) {
let v1875 = g_expression(p_t, 1n);
let v1876 = v1875;
let v1877 = g_storeTemp(p_t, v1876.m_kind, v1876.m_code);
let v1878 = v1877;
g_requireToken(p_t, "{");
let v1879 = rt_dictionary();
let v1880 = v1879;
let v1881 = true;
let v1882 = false;
let v1883 = true;
while (true) {
let v1884 = g_peek(p_t);
if (!(!rt_eq(v1884, "}"))) break;
if (v1882) {
g_error(p_t, "unreachable match arm");
}
let v1887 = "";
if ((!v1881)) {
v1887 = "else ";
}
let v1889 = rt_lookup(p_t, "scope");
let v1890 = v1889;
let v1891 = g_key("payload", v1878.m_kind);
let v1892 = rt_lookup(p_t, v1891);
let v1893 = v1892;
let v1894 = g_accept(p_t, "_");
if (v1894) {
v1882 = true;
let v1896 = rt_concat(v1887, "{");
g_emit(p_t, v1896);
}
else {
let v1897 = g_key("enum", v1878.m_kind);
let v1898 = rt_lookup(p_t, v1897);
if (!rt_eq(v1898, "")) {
let v1900 = g_peek(p_t);
let v1901 = !rt_eq(v1900, v1878.m_kind);
if (!v1901) {
let v1902 = rt_lookup(p_t, "pos");
let v1903 = rt_number(v1902);
let v1904 = rt_add(v1903, 1n);
let v1905 = rt_digits(v1904);
let v1906 = rt_lookup(p_t, v1905);
v1901 = !rt_eq(v1906, "::"); }
if (v1901) {
g_error(p_t, "expected qualified enum variant");
}
let v1908 = g_atom(p_t);
let v1909 = v1908;
g_same(p_t, v1878.m_kind, v1909.m_kind);
let v1910 = rt_hasKey(v1880, v1909.m_code);
if (v1910) {
g_error(p_t, "duplicate enum arm");
}
rt_put(v1880, v1909.m_code, "yes");
let v1912 = 1n;
let v1913 = rt_hasKey(v1880, "count");
if (v1913) {
let v1915 = rt_lookup(v1880, "count");
let v1916 = rt_number(v1915);
let v1917 = rt_add(v1916, 1n);
v1912 = v1917;
}
let v1918 = rt_digits(v1912);
rt_put(v1880, "count", v1918);
let v1919 = rt_digits(v1912);
let v1920 = g_key("enum", v1878.m_kind);
let v1921 = rt_lookup(p_t, v1920);
v1882 = rt_eq(v1919, v1921);
if (v1882) {
let v1923 = rt_concat(v1887, "{");
g_emit(p_t, v1923);
}
else {
let v1925 = rt_concat(v1887, "if (");
let v1926 = g_cat(v1878.m_code, "==", v1909.m_code);
let v1927 = g_cat(v1925, v1926, ") {");
g_emit(p_t, v1927);
}
}
else {
let v1928 = g_key("optional", v1878.m_kind);
let v1929 = rt_lookup(p_t, v1928);
if (!rt_eq(v1929, "")) {
let v1931 = g_take(p_t);
let v1932 = v1931;
let v1933 = !rt_eq(v1932, "Some");
if (v1933) {
v1933 = !rt_eq(v1932, "None"); }
if (v1933) {
g_error(p_t, "expected Some or None");
}
let v1935 = rt_hasKey(v1880, v1932);
if (v1935) {
g_error(p_t, "duplicate Option arm");
}
rt_put(v1880, v1932, "yes");
let v1937 = rt_concat(v1878.m_code, ".ok");
let v1938 = v1937;
if (rt_eq(v1932, "Some")) {
g_requireToken(p_t, "(");
let v1940 = g_identifier(p_t);
let v1941 = v1940;
g_requireToken(p_t, ")");
let v1942 = g_fresh(p_t);
let v1943 = v1942;
let v1944 = g_key("parent", v1943);
rt_put(p_t, v1944, v1890);
rt_put(p_t, "scope", v1943);
let v1945 = g_key("optional", v1878.m_kind);
let v1946 = rt_lookup(p_t, v1945);
let v1947 = rt_concat(v1878.m_code, ".val");
g_bind(p_t, v1941, v1946, v1947, false);
}
else {
let v1949 = rt_concat("!", v1938);
v1938 = v1949;
}
if (v1881) {
let v1951 = g_cat("if (", v1938, ") {");
g_emit(p_t, v1951);
}
else {
g_emit(p_t, "else {");
v1882 = true;
}
}
else {
let v1953 = !rt_eq(v1893, "");
if (!v1953) {
let v1954 = g_parsingTemplate(p_t);
let v1955 = v1954;
if (v1955) {
let v1956 = g_peek(p_t);
let v1957 = rt_eq(v1956, "Ok");
if (!v1957) {
let v1958 = g_peek(p_t);
v1957 = rt_eq(v1958, "Err"); }
v1955 = v1957; }
v1953 = v1955; }
if (v1953) {
let v1960 = g_take(p_t);
let v1961 = v1960;
let v1962 = !rt_eq(v1961, "Ok");
if (v1962) {
v1962 = !rt_eq(v1961, "Err"); }
if (v1962) {
g_error(p_t, "expected Ok or Err");
}
let v1964 = rt_lookup(v1880, v1961);
if (!rt_eq(v1964, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1880, v1961, "yes");
g_requireToken(p_t, "(");
let v1966 = g_identifier(p_t);
let v1967 = v1966;
g_requireToken(p_t, ")");
let v1968 = g_fresh(p_t);
let v1969 = v1968;
let v1970 = g_key("parent", v1969);
rt_put(p_t, v1970, v1890);
rt_put(p_t, "scope", v1969);
let v1971 = rt_concat(v1878.m_code, ".ok");
let v1972 = v1971;
if (rt_eq(v1961, "Err")) {
let v1974 = rt_concat("!", v1972);
v1972 = v1974;
}
if (v1881) {
let v1976 = g_cat("if (", v1972, ") {");
g_emit(p_t, v1976);
}
else {
g_emit(p_t, "else {");
v1882 = true;
}
let v1978 = g_parsingTemplate(p_t);
if (v1978) {
let v1980 = g_fresh(p_t);
g_bind(p_t, v1967, "Generic", v1980, false);
}
else {
if (rt_eq(v1961, "Ok")) {
let v1982 = rt_concat(v1878.m_code, ".val");
g_bind(p_t, v1967, v1893, v1982, false);
}
else {
let v1984 = rt_concat(v1878.m_code, ".err");
g_bind(p_t, v1967, "Str", v1984, false);
}
}
}
else {
let v1986 = g_accept(p_t, "-");
let v1987 = v1986;
let v1988 = g_peek(p_t);
let v1989 = v1988;
let v1990 = rt_byteAt(v1989, 0n);
let v1991 = g_digit(v1990);
let v1992 = (!v1991);
if (v1992) {
let v1993 = rt_byteAt(v1989, 0n);
v1992 = (v1993!=34n); }
let v1994 = v1992;
if (v1994) {
v1994 = !rt_eq(v1989, "true"); }
let v1995 = v1994;
if (v1995) {
v1995 = !rt_eq(v1989, "false"); }
if (v1995) {
g_error(p_t, "expected literal or _");
}
let v1997 = g_key("floatKind", v1989);
let v1998 = rt_lookup(p_t, v1997);
if (!rt_eq(v1998, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v2000 = g_atom(p_t);
let v2001 = v2000;
let v2002 = v1989;
if (v1987) {
g_same(p_t, "Int", v2001.m_kind);
let v2004 = rt_concat("-", v2001.m_code);
let v2005 = g_Expr("Int", v2004);
v2001 = v2005;
if (!rt_eq(v1989, "0")) {
let v2007 = rt_concat("-", v1989);
v2002 = v2007;
}
}
let v2008 = rt_lookup(v1880, v2002);
if (!rt_eq(v2008, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1880, v2002, "yes");
let v2010 = g_combine(p_t, "==", v1878, v2001);
let v2011 = v2010;
let v2012 = rt_lookup(v1880, "true");
let v2013 = !rt_eq(v2012, "");
if (v2013) {
let v2014 = rt_lookup(v1880, "false");
v2013 = !rt_eq(v2014, ""); }
if (v2013) {
v1882 = true;
g_emit(p_t, "else {");
}
else {
let v2017 = rt_concat(v1887, "if (");
let v2018 = g_cat(v2017, v2011.m_code, ") {");
g_emit(p_t, v2018);
}
}
}
}
}
g_requireToken(p_t, "=>");
let v2019 = g_block(p_t);
if ((!v2019)) {
v1883 = false;
}
rt_put(p_t, "scope", v1890);
g_emit(p_t, "}");
v1881 = false;
let v2021 = g_peek(p_t);
if (!rt_eq(v2021, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1882)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v2024 = g_take(p_t);
return v1883;
}
function g_returnValue(p_t, p_value) {
let v2027 = g_inFrame(p_t);
if (v2027) {
if (!rt_eq(p_value, "")) {
let v2030 = rt_lookup(p_t, "return");
let v2031 = g_typename(v2030);
let v2032 = g_cat("*(", v2031, " *)self->value = ");
let v2033 = g_cat(v2032, p_value, ";");
g_emit(p_t, v2033);
}
g_emit(p_t, "rt_complete(self); return;");
}
else {
g_restoreRoots(p_t, "frame");
if (rt_eq(p_value, "")) {
g_emit(p_t, "return;");
}
else {
let v2037 = g_cat("return ", p_value, ";");
g_emit(p_t, v2037);
}
}
}
function g_statement(p_t) {
let v2040 = "";
let v2041 = g_peek(p_t);
if (!rt_eq(v2041, "return")) {
let v2043 = g_saveRoots(p_t);
v2040 = v2043;
}
let v2044 = g_accept(p_t, "match");
if (v2044) {
let v2046 = g_matchArms(p_t);
let v2047 = v2046;
g_restoreRoots(p_t, v2040);
return v2047;
}
let v2048 = g_accept(p_t, "if");
if (v2048) {
let v2050 = g_conditional(p_t);
let v2051 = v2050;
g_restoreRoots(p_t, v2040);
return v2051;
}
let v2052 = g_accept(p_t, "while");
if (v2052) {
g_emit(p_t, "while (true) {");
let v2054 = g_native(p_t);
if (v2054) {
g_emit(p_t, "rt_collect();");
}
let v2056 = g_expression(p_t, 1n);
let v2057 = v2056;
g_same(p_t, "Bool", v2057.m_kind);
g_restoreRoots(p_t, v2040);
let v2058 = g_cat("if (!(", v2057.m_code, ")) break;");
g_emit(p_t, v2058);
let v2059 = g_block(p_t);
g_restoreRoots(p_t, v2040);
g_emit(p_t, "}");
return false;
}
let v2060 = g_accept(p_t, "return");
if (v2060) {
let v2062 = rt_lookup(p_t, "return");
let v2063 = v2062;
let v2064 = g_peek(p_t);
if (rt_eq(v2064, ";")) {
g_same(p_t, v2063, "Unit");
g_returnValue(p_t, "");
}
else {
rt_put(p_t, "hint", v2063);
let v2067 = g_expression(p_t, 1n);
let v2068 = v2067;
rt_put(p_t, "hint", "");
if (rt_eq(v2068.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v2063, v2068.m_kind);
g_returnValue(p_t, v2068.m_code);
}
g_requireToken(p_t, ";");
return true;
}
let v2070 = g_peek(p_t);
let v2071 = rt_eq(v2070, "var");
if (!v2071) {
let v2072 = g_peek(p_t);
v2071 = rt_eq(v2072, "let"); }
if (v2071) {
let v2074 = g_take(p_t);
let v2075 = rt_eq(v2074, "var");
let v2076 = g_identifier(p_t);
let v2077 = v2076;
let v2078 = "";
let v2079 = g_accept(p_t, ":");
if (v2079) {
let v2081 = g_kindOf(p_t);
v2078 = v2081;
}
g_requireToken(p_t, "=");
rt_put(p_t, "hint", v2078);
let v2082 = g_expression(p_t, 1n);
let v2083 = v2082;
rt_put(p_t, "hint", "");
let v2084 = g_accept(p_t, "?");
if (v2084) {
let v2086 = rt_lookup(p_t, "return");
let v2087 = v2086;
let v2088 = g_key("payload", v2083.m_kind);
let v2089 = rt_lookup(p_t, v2088);
let v2090 = v2089;
let v2091 = g_parsingTemplate(p_t);
if (v2091) {
let v2093 = g_Expr("Generic", "");
v2083 = v2093;
}
else {
let v2095 = rt_eq(v2090, "");
if (!v2095) {
let v2096 = g_key("payload", v2087);
let v2097 = rt_lookup(p_t, v2096);
v2095 = rt_eq(v2097, ""); }
if (v2095) {
g_error(p_t, "? needs a Result value and return type");
}
let v2099 = rt_concat(v2083.m_code, ".err");
let v2100 = g_variant(p_t, v2087, false, v2099);
let v2101 = v2100;
let v2102 = g_cat("if (!", v2083.m_code, ".ok) {");
g_emit(p_t, v2102);
g_returnValue(p_t, v2101);
g_emit(p_t, "}");
let v2103 = rt_concat(v2083.m_code, ".val");
let v2104 = g_Expr(v2090, v2103);
v2083 = v2104;
}
}
if (!rt_eq(v2078, "")) {
g_same(p_t, v2078, v2083.m_kind);
}
let v2106 = g_fresh(p_t);
let v2107 = g_localSlot(p_t, v2083.m_kind, v2106);
let v2108 = v2107;
g_bind(p_t, v2077, v2083.m_kind, v2108, v2075);
let v2109 = g_declaration(p_t, v2083.m_kind, v2108);
let v2110 = rt_concat(v2083.m_code, ";");
let v2111 = g_cat(v2109, " = ", v2110);
g_emit(p_t, v2111);
g_restoreRoots(p_t, v2040);
g_root(p_t, v2083.m_kind, v2108);
}
else {
let v2113 = rt_lookup(p_t, "pos");
let v2114 = rt_number(v2113);
let v2115 = rt_add(v2114, 1n);
let v2116 = rt_digits(v2115);
let v2117 = rt_lookup(p_t, v2116);
let v2118 = v2117;
let v2119 = rt_eq(v2118, "=");
if (!v2119) {
v2119 = rt_eq(v2118, "+="); }
let v2120 = v2119;
if (!v2120) {
v2120 = rt_eq(v2118, "-="); }
let v2121 = v2120;
if (!v2121) {
v2121 = rt_eq(v2118, "*="); }
if (v2121) {
let v2123 = rt_lookup(p_t, "pos");
let v2124 = v2123;
let v2125 = g_identifier(p_t);
let v2126 = g_variable(p_t, v2125, v2124);
let v2127 = v2126;
let v2128 = g_key("mut", v2127.m_code);
let v2129 = rt_lookup(p_t, v2128);
if (rt_eq(v2129, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v2131 = g_take(p_t);
let v2132 = v2131;
let v2133 = g_expression(p_t, 1n);
let v2134 = v2133;
g_same(p_t, v2127.m_kind, v2134.m_kind);
if (!rt_eq(v2132, "=")) {
let v2136 = rt_cut(v2132, 0n, 1n);
let v2137 = g_combine(p_t, v2136, v2127, v2134);
v2134 = v2137;
}
let v2138 = rt_concat(v2134.m_code, ";");
let v2139 = g_cat(v2127.m_code, " = ", v2138);
g_emit(p_t, v2139);
}
else {
let v2141 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v2040);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v2144 = rt_lookup(p_t, "scope");
let v2145 = v2144;
let v2146 = g_fresh(p_t);
let v2147 = v2146;
let v2148 = g_key("parent", v2147);
rt_put(p_t, v2148, v2145);
rt_put(p_t, "scope", v2147);
let v2149 = false;
while (true) {
let v2150 = g_peek(p_t);
if (!(!rt_eq(v2150, "}"))) break;
if (v2149) {
g_error(p_t, "unreachable statement");
}
let v2153 = g_statement(p_t);
v2149 = v2153;
}
let v2154 = g_take(p_t);
rt_put(p_t, "scope", v2145);
return v2149;
}
function g_taskConstructor(p_t, p_name, p_frameType, p_step) {
let v2157 = rt_lookup(p_t, "return");
let v2158 = v2157;
let v2159 = "0";
let v2160 = "NULL";
if (!rt_eq(v2158, "Unit")) {
let v2162 = g_typename(v2158);
let v2163 = g_cat("sizeof(", v2162, ")");
v2159 = v2163;
let v2164 = g_managed(v2158);
if (v2164) {
let v2166 = g_typename(v2158);
let v2167 = rt_concat("rt_trace_", v2166);
v2160 = v2167;
}
}
let v2168 = rt_lookup(p_t, "slots");
let v2169 = g_cat("typedef struct { ", v2168, "} ");
let v2170 = g_cat(v2169, p_frameType, ";");
g_declareType(p_t, v2170);
let v2171 = g_cat("static void trace_", p_frameType, "(void *p) { ");
let v2172 = v2171;
let v2173 = rt_lookup(p_t, "traces");
let v2174 = g_cat(p_frameType, " *v = p; (void)v; ", v2173);
let v2175 = v2174;
let v2176 = g_cat(v2172, v2175, "}");
g_declareType(p_t, v2176);
let v2177 = g_key("header", p_name);
let v2178 = rt_lookup(p_t, v2177);
let v2179 = rt_concat(v2178, " {");
g_emit(p_t, v2179);
let v2180 = g_cat("Future task = rt_spawnTask(", p_step, ", ");
let v2181 = v2180;
let v2182 = g_cat("sizeof(", p_frameType, "), trace_");
let v2183 = g_cat(v2182, p_frameType, ", ");
let v2184 = v2183;
let v2185 = rt_concat(v2160, ");");
let v2186 = g_cat(v2159, ", ", v2185);
let v2187 = g_cat(v2181, v2184, v2186);
g_emit(p_t, v2187);
let v2188 = rt_concat(p_frameType, " *f = task->frame; (void)f;");
g_emit(p_t, v2188);
let v2189 = rt_lookup(p_t, "initSlots");
g_emit(p_t, v2189);
g_emit(p_t, "return task; }");
}
function g_body(p_t, p_name) {
let v2192 = g_key("body", p_name);
let v2193 = rt_lookup(p_t, v2192);
rt_put(p_t, "pos", v2193);
let v2194 = g_key("space", p_name);
let v2195 = rt_lookup(p_t, v2194);
rt_put(p_t, "currentSpace", v2195);
let v2196 = g_key("generic", p_name);
let v2197 = rt_lookup(p_t, v2196);
let v2198 = v2197;
if (!rt_eq(v2198, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v2198);
rt_put(p_t, "concrete", "Generic");
}
else {
let v2201 = g_key("substitution", p_name);
let v2202 = rt_lookup(p_t, v2201);
rt_put(p_t, "typeVar", v2202);
let v2203 = g_key("actual", p_name);
let v2204 = rt_lookup(p_t, v2203);
rt_put(p_t, "concrete", v2204);
}
let v2205 = g_key("fn", p_name);
let v2206 = rt_lookup(p_t, v2205);
let v2207 = v2206;
rt_put(p_t, "return", v2207);
let v2208 = g_fresh(p_t);
rt_put(p_t, "scope", v2208);
let v2209 = 0n;
let v2210 = g_key("param", p_name);
let v2211 = v2210;
let v2212 = g_key("async", p_name);
let v2213 = rt_lookup(p_t, v2212);
let v2214 = v2213;
rt_put(p_t, "suspends", v2214);
let v2215 = g_key("symbol", p_name);
let v2216 = rt_lookup(p_t, v2215);
let v2217 = rt_concat("Frame_", v2216);
let v2218 = v2217;
let v2219 = g_key("symbol", p_name);
let v2220 = rt_lookup(p_t, v2219);
let v2221 = rt_concat("resume_", v2220);
let v2222 = v2221;
let v2223 = g_inFrame(p_t);
if (v2223) {
rt_put(p_t, "slots", "char reserved; ");
rt_put(p_t, "traces", "");
rt_put(p_t, "initSlots", "");
let v2225 = g_cat("static void ", v2222, "(Future self) {");
g_emit(p_t, v2225);
let v2226 = rt_concat(v2218, " *f = self->frame; (void)f;");
g_emit(p_t, v2226);
g_emit(p_t, "switch (self->pc) { case 0:;");
}
else {
let v2228 = g_key("header", p_name);
let v2229 = rt_lookup(p_t, v2228);
let v2230 = rt_concat(v2229, " {");
g_emit(p_t, v2230);
if (!rt_eq(v2214, "")) {
g_emit(p_t, "return rt_spawnTask((function*() {");
}
let v2232 = g_native(p_t);
if (v2232) {
g_emit(p_t, "size_t frame = rt_depth;");
}
}
while (true) {
let v2234 = rt_digits(v2209);
let v2235 = g_key(v2211, v2234);
let v2236 = rt_lookup(p_t, v2235);
if (!(!rt_eq(v2236, ""))) break;
let v2238 = rt_digits(v2209);
let v2239 = g_key(v2211, v2238);
let v2240 = rt_lookup(p_t, v2239);
let v2241 = v2240;
let v2242 = g_parameterKind(p_t, p_name, v2209);
let v2243 = v2242;
let v2244 = rt_concat("p_", v2241);
let v2245 = v2244;
let v2246 = g_localSlot(p_t, v2243, v2245);
let v2247 = v2246;
let v2248 = g_inFrame(p_t);
if (v2248) {
let v2250 = rt_lookup(p_t, "initSlots");
let v2251 = g_cat(v2247, " = ", v2245);
let v2252 = g_cat(v2250, v2251, "; ");
rt_put(p_t, "initSlots", v2252);
}
g_bind(p_t, v2241, v2243, v2247, false);
g_root(p_t, v2243, v2247);
let v2253 = rt_add(v2209, 1n);
v2209 = v2253;
}
let v2254 = g_native(p_t);
if (v2254) {
g_emit(p_t, "rt_collect();");
}
let v2256 = g_block(p_t);
let v2257 = v2256;
let v2258 = !rt_eq(v2207, "Unit");
if (v2258) {
v2258 = (!v2257); }
if (v2258) {
let v2260 = rt_concat("missing return in ", p_name);
g_error(p_t, v2260);
}
if ((!v2257)) {
let v2262 = g_inFrame(p_t);
if (v2262) {
g_returnValue(p_t, "");
}
else {
g_restoreRoots(p_t, "frame");
}
}
let v2265 = g_inFrame(p_t);
if (v2265) {
g_emit(p_t, "}");
}
else {
if (!rt_eq(v2214, "")) {
g_emit(p_t, "})());");
}
}
g_emit(p_t, "}");
let v2268 = g_inFrame(p_t);
let v2269 = v2268;
if (v2269) {
let v2270 = g_parsingTemplate(p_t);
v2269 = (!v2270); }
if (v2269) {
g_taskConstructor(p_t, p_name, v2218, v2222);
}
rt_put(p_t, "suspends", "");
rt_put(p_t, "parsingTemplate", "");
}
function g_extension(p_t, p_name, p_suffix) {
let v2274 = rt_concat(p_name, "Host");
let v2275 = rt_lookup(p_t, v2274);
if (rt_eq(v2275, "")) {
return "";
}
let v2277 = g_cat("selfhost/", p_name, p_suffix);
let v2278 = rt_resource(v2277);
let v2279 = rt_concat("\n", v2278);
return v2279;
}
function g_extensions(p_t, p_suffix) {
let v2282 = g_extension(p_t, "streams", p_suffix);
let v2283 = g_extension(p_t, "sqlite", p_suffix);
let v2284 = g_extension(p_t, "network", p_suffix);
let v2285 = g_cat(v2282, v2283, v2284);
let v2286 = v2285;
let v2287 = g_extension(p_t, "server", p_suffix);
let v2288 = v2287;
if (!rt_eq(v2288, "")) {
let v2290 = rt_concat("selfhost/channels", p_suffix);
let v2291 = rt_resource(v2290);
let v2292 = g_cat(v2288, "\n", v2291);
v2288 = v2292;
}
let v2293 = g_extension(p_t, "download", p_suffix);
let v2294 = rt_concat(v2286, v2293);
let v2295 = g_extension(p_t, "scheduler", p_suffix);
let v2296 = g_cat(v2294, v2288, v2295);
return v2296;
}
function g_compile(p_file, p_mode, p_css) {
let v2299 = rt_dictionary();
let v2300 = v2299;
rt_put(v2300, "counter", "0");
let v2301 = rt_eq(p_mode, "--web");
let v2302 = rt_eq(p_mode, "--c");
if (!v2302) {
v2302 = rt_eq(p_mode, "--native"); }
let v2303 = v2302;
if (v2303) {
rt_put(v2300, "native", "yes");
}
if (v2301) {
rt_put(v2300, "web", "yes");
}
rt_put(v2300, "nextToken", "5");
let v2306 = rt_readText(p_file);
g_lex(v2300, p_file, v2306);
let v2307 = g_peek(v2300);
let v2308 = v2307;
let v2309 = !rt_eq(v2308, "");
if (v2309) {
v2309 = !rt_eq(v2308, "enum"); }
let v2310 = v2309;
if (v2310) {
v2310 = !rt_eq(v2308, "async"); }
let v2311 = v2310;
if (v2311) {
v2311 = !rt_eq(v2308, "fn"); }
let v2312 = v2311;
if (v2312) {
v2312 = !rt_eq(v2308, "mod"); }
let v2313 = v2312;
if (v2313) {
v2313 = !rt_eq(v2308, "struct"); }
let v2314 = v2313;
if (v2314) {
v2314 = !rt_eq(v2308, "interface"); }
let v2315 = v2314;
if (v2315) {
v2315 = !rt_eq(v2308, "impl"); }
if (v2315) {
rt_put(v2300, "0", "fn");
rt_put(v2300, "1", "main");
rt_put(v2300, "2", "(");
rt_put(v2300, "3", ")");
rt_put(v2300, "4", "{");
let v2317 = rt_lookup(v2300, "nextToken");
let v2318 = v2317;
let v2319 = rt_number(v2318);
let v2320 = rt_sub(v2319, 1n);
let v2321 = rt_digits(v2320);
let v2322 = v2321;
rt_put(v2300, v2322, "}");
let v2323 = rt_concat("@", v2318);
let v2324 = rt_concat("@", v2322);
let v2325 = rt_lookup(v2300, v2324);
rt_put(v2300, v2323, v2325);
let v2326 = rt_number(v2318);
let v2327 = rt_add(v2326, 1n);
let v2328 = rt_digits(v2327);
rt_put(v2300, "nextToken", v2328);
rt_put(v2300, "pos", "0");
}
g_library(v2300);
let v2329 = g_scan(v2300, p_file, "", 0n, false);
let v2330 = v2329;
let v2331 = g_standardLibrary(v2300, v2330);
let v2332 = v2331;
let v2333 = rt_lookup(v2300, "fn:main");
let v2334 = !rt_eq(v2333, "Unit");
if (!v2334) {
let v2335 = rt_lookup(v2300, "params:main");
v2334 = !rt_eq(v2335, ""); }
if (v2334) {
g_error(v2300, "expected fn main()");
}
let v2337 = 0n;
let v2338 = rt_digits(v2332);
rt_put(v2300, "count", v2338);
while (true) {
let v2339 = rt_lookup(v2300, "count");
let v2340 = rt_number(v2339);
if (!((v2337<v2340))) break;
let v2342 = rt_digits(v2337);
let v2343 = g_key("function", v2342);
let v2344 = rt_lookup(v2300, v2343);
let v2345 = v2344;
g_body(v2300, v2345);
let v2346 = rt_add(v2337, 1n);
v2337 = v2346;
}
let v2347 = "g_main();";
let v2348 = rt_lookup(v2300, "schedulerHost");
if (!rt_eq(v2348, "")) {
let v2350 = rt_concat(v2347, " rt_dispatch();");
v2347 = v2350;
}
if (v2303) {
let v2352 = g_cat("int main(int argc, char **argv) { rt_init(argc, argv); ", v2347, " return 0; }");
g_emit(v2300, v2352);
let v2353 = rt_lookup(v2300, "types");
let v2354 = rt_lookup(v2300, "prototypes");
let v2355 = rt_concat(v2353, v2354);
let v2356 = v2355;
let v2357 = rt_resource("selfhost/runtime.c");
let v2358 = v2357;
let v2359 = rt_lookup(v2300, "io");
if (rt_eq(v2359, "yes")) {
let v2361 = rt_resource("selfhost/io.c");
let v2362 = g_cat(v2358, "\n", v2361);
v2358 = v2362;
}
let v2363 = rt_lookup(v2300, "serverHost");
if (!rt_eq(v2363, "")) {
let v2365 = rt_concat("#define GRAN_SERVER 1\n", v2358);
v2358 = v2365;
}
let v2366 = g_extensions(v2300, ".c");
let v2367 = rt_concat(v2358, v2366);
let v2368 = rt_finish(v2300);
let v2369 = rt_concat(v2356, v2368);
let v2370 = g_cat(v2367, "\n", v2369);
return v2370;
}
let v2371 = rt_resource("granlang/core.js");
let v2372 = rt_resource("selfhost/values.js");
let v2373 = g_cat(v2371, "\n", v2372);
let v2374 = v2373;
if (v2301) {
let v2376 = "";
if (!rt_eq(p_css, "")) {
let v2378 = rt_readText(p_css);
v2376 = v2378;
}
let v2379 = rt_lookup(v2300, "fn:update");
let v2380 = !rt_eq(v2379, "Unit");
if (!v2380) {
let v2381 = rt_lookup(v2300, "params:update");
v2380 = !rt_eq(v2381, "Str:Str:"); }
if (v2380) {
g_error(v2300, "web target requires fn update(action: String, value: String)");
}
let v2383 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v2384 = g_cat(v2383, v2376, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v2385 = v2384;
let v2386 = rt_resource("granlang/browser.js");
let v2387 = g_cat(v2374, "\n", v2386);
let v2388 = v2387;
let v2389 = g_cat(v2385, v2388, "\n");
let v2390 = rt_finish(v2300);
let v2391 = g_cat(v2389, v2390, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v2391;
}
let v2392 = rt_concat("reset(); ", v2347);
g_emit(v2300, v2392);
let v2393 = rt_resource("selfhost/node.js");
let v2394 = v2393;
let v2395 = rt_lookup(v2300, "io");
if (rt_eq(v2395, "yes")) {
let v2397 = rt_resource("selfhost/io.js");
let v2398 = g_cat(v2394, "\n", v2397);
v2394 = v2398;
}
let v2399 = g_cat("\"use strict\";\n", v2374, "\n");
let v2400 = g_extensions(v2300, ".js");
let v2401 = rt_concat(v2394, v2400);
let v2402 = rt_finish(v2300);
let v2403 = rt_concat("\n", v2402);
let v2404 = g_cat(v2399, v2401, v2403);
return v2404;
}
function g_main() {
let v2407 = rt_argument(1n);
let v2408 = v2407;
if (rt_eq(v2408, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v2410 = rt_eq(v2408, "--help");
if (!v2410) {
v2410 = rt_eq(v2408, ""); }
if (v2410) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v2412 = !rt_eq(v2408, "build");
if (v2412) {
v2412 = !rt_eq(v2408, "check"); }
let v2413 = v2412;
if (v2413) {
v2413 = !rt_eq(v2408, "run"); }
if (v2413) {
rt_fail("expected build, check or run (use --help)");
}
let v2415 = "--js";
let v2416 = "";
let v2417 = "";
let v2418 = "";
let v2419 = 2n;
while (true) {
let v2420 = rt_argument(v2419);
if (!(!rt_eq(v2420, ""))) break;
let v2422 = rt_argument(v2419);
let v2423 = v2422;
let v2424 = rt_eq(v2423, "--web");
if (!v2424) {
v2424 = rt_eq(v2423, "--js"); }
let v2425 = v2424;
if (!v2425) {
v2425 = rt_eq(v2423, "--native"); }
let v2426 = v2425;
if (!v2426) {
v2426 = rt_eq(v2423, "--c"); }
if (v2426) {
v2415 = v2423;
}
else {
if (rt_eq(v2423, "-o")) {
let v2429 = rt_add(v2419, 1n);
v2419 = v2429;
let v2430 = rt_argument(v2419);
v2417 = v2430;
if (rt_eq(v2417, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v2423, "--css")) {
let v2433 = rt_add(v2419, 1n);
v2419 = v2433;
let v2434 = rt_argument(v2419);
v2418 = v2434;
if (rt_eq(v2418, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v2436 = rt_eq(v2416, "");
if (v2436) {
let v2437 = rt_byteAt(v2423, 0n);
v2436 = (v2437!=45n); }
if (v2436) {
v2416 = v2423;
}
else {
let v2440 = rt_concat("unexpected argument ", v2423);
rt_fail(v2440);
}
}
}
}
let v2441 = rt_add(v2419, 1n);
v2419 = v2441;
}
if (rt_eq(v2416, "")) {
rt_fail("missing source path");
}
let v2443 = !rt_eq(v2418, "");
if (v2443) {
v2443 = !rt_eq(v2415, "--web"); }
if (v2443) {
rt_fail("--css needs --web");
}
let v2445 = rt_eq(v2408, "build");
if (v2445) {
v2445 = rt_eq(v2417, ""); }
if (v2445) {
rt_fail("build requires -o OUTPUT");
}
let v2447 = !rt_eq(v2408, "build");
if (v2447) {
v2447 = !rt_eq(v2417, ""); }
if (v2447) {
rt_fail("-o requires build");
}
let v2449 = rt_eq(v2408, "run");
if (v2449) {
v2449 = !rt_eq(v2415, "--js"); }
if (v2449) {
rt_fail("run uses JS, use build for other targets");
}
let v2451 = g_compile(v2416, v2415, v2418);
let v2452 = v2451;
if (rt_eq(v2408, "check")) {
return;
}
if (rt_eq(v2408, "run")) {
rt_executeJS(v2452);
return;
}
if (rt_eq(v2415, "--native")) {
rt_linkNative(v2417, v2452);
}
else {
rt_saveText(v2417, v2452);
}
}
reset(); g_main();
