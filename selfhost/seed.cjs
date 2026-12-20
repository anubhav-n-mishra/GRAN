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
        const run = spawnSync(process.env.CC || "gcc", ["-x","c","-std=c11","-O2","-o",out,"-"],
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
let v484 = g_standard(p_t, "json", p_start, false);
let v485 = v484;
let v486 = g_standard(p_t, "csv", v485, false);
v485 = v486;
let v487 = g_standard(p_t, "http", v485, true);
v485 = v487;
let v488 = g_standard(p_t, "files", v485, true);
v485 = v488;
let v489 = g_standard(p_t, "console", v485, true);
v485 = v489;
let v490 = g_standard(p_t, "lists", v485, false);
v485 = v490;
let v491 = g_standard(p_t, "numbers", v485, false);
v485 = v491;
let v492 = g_standard(p_t, "algorithms", v485, false);
v485 = v492;
let v493 = g_standard(p_t, "structures", v485, false);
v485 = v493;
let v494 = g_standard(p_t, "graphs", v485, false);
v485 = v494;
let v495 = g_standard(p_t, "strings", v485, false);
return v495;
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
let v498 = rt_lookup(p_t, "web");
if (rt_eq(v498, "yes")) {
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
let v503 = g_identifier(p_t);
let v504 = v503;
let v505 = rt_eq(v504, "Generic");
if (!v505) {
v505 = rt_eq(v504, "Result"); }
let v506 = v505;
if (!v506) {
v506 = rt_eq(v504, "Ok"); }
let v507 = v506;
if (!v507) {
v507 = rt_eq(v504, "Err"); }
let v508 = v507;
if (!v508) {
let v509 = rt_bytes(v504);
let v510 = (v509>=4n);
if (v510) {
let v511 = rt_cut(v504, 0n, 4n);
v510 = rt_eq(v511, "Res_"); }
v508 = v510; }
let v512 = v508;
if (!v512) {
let v513 = g_floating(v504);
v512 = v513; }
let v514 = v512;
if (!v514) {
v514 = rt_eq(v504, "Float"); }
let v515 = v514;
if (!v515) {
let v516 = g_scalarInt(v504);
v515 = v516; }
let v517 = v515;
if (!v517) {
v517 = rt_eq(v504, "Ints"); }
let v518 = v517;
if (!v518) {
v518 = rt_eq(v504, "List"); }
let v519 = v518;
if (!v519) {
v519 = rt_eq(v504, "Str"); }
let v520 = v519;
if (!v520) {
v520 = rt_eq(v504, "Bool"); }
let v521 = v520;
if (!v521) {
v521 = rt_eq(v504, "Table"); }
let v522 = v521;
if (!v522) {
v522 = rt_eq(v504, "Text"); }
let v523 = v522;
if (!v523) {
v523 = rt_eq(v504, "String"); }
let v524 = v523;
if (!v524) {
v524 = rt_eq(v504, "Unit"); }
if (v524) {
g_error(p_t, "reserved type name");
}
g_requireToken(p_t, "{");
let v526 = "";
let v527 = "";
let v528 = "";
let v529 = "";
let v530 = true;
while (true) {
let v531 = v530;
if (v531) {
let v532 = g_peek(p_t);
v531 = !rt_eq(v532, "}"); }
if (!(v531)) break;
let v534 = g_identifier(p_t);
let v535 = v534;
g_requireToken(p_t, ":");
let v536 = g_kindOf(p_t);
let v537 = v536;
let v538 = g_key("field", v504);
let v539 = g_key(v538, v535);
let v540 = v539;
let v541 = rt_lookup(p_t, v540);
if (!rt_eq(v541, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v540, v537);
let v543 = g_cat(v526, v537, ":");
v526 = v543;
let v544 = rt_concat("m_", v535);
let v545 = g_declaration(p_t, v537, v544);
let v546 = g_cat(v527, v545, "; ");
v527 = v546;
let v547 = g_native(p_t);
if (v547) {
let v549 = rt_concat("m_", v535);
let v550 = g_traceField(v537, v549);
let v551 = rt_concat(v528, v550);
v528 = v551;
}
if (!rt_eq(v529, "")) {
let v553 = rt_concat(v529, ",");
v529 = v553;
}
let v554 = g_cat(v529, "m_", v535);
v529 = v554;
let v555 = g_accept(p_t, ",");
v530 = v555;
}
g_requireToken(p_t, "}");
if (rt_eq(v526, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v504, v504, v526);
let v557 = g_key("struct", v504);
rt_put(p_t, v557, "yes");
let v558 = g_native(p_t);
if (v558) {
let v560 = g_cat("typedef struct { ", v527, "} R_");
let v561 = g_cat(v560, v504, ";");
g_declareType(p_t, v561);
g_tracer(p_t, v504, v528);
}
else {
let v563 = g_cat("function g_", v504, "(");
let v564 = g_cat("){return {", v529, "};}");
let v565 = g_cat(v563, v529, v564);
g_emit(p_t, v565);
}
}
function g_signature(p_t, p_name) {
let v568 = g_key("fn", p_name);
let v569 = rt_lookup(p_t, v568);
if (!rt_eq(v569, "")) {
let v571 = rt_concat("duplicate function ", p_name);
g_error(p_t, v571);
}
g_requireToken(p_t, "(");
let v572 = "";
let v573 = "";
let v574 = 0n;
let v575 = g_accept(p_t, ")");
if ((!v575)) {
let v577 = true;
while (true) {
if (!(v577)) break;
let v579 = g_identifier(p_t);
let v580 = v579;
let v581 = g_key("parameter", p_name);
let v582 = g_key(v581, v580);
let v583 = v582;
let v584 = rt_lookup(p_t, v583);
if (!rt_eq(v584, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v586 = g_kindOf(p_t);
let v587 = v586;
rt_put(p_t, v583, v587);
let v588 = g_key("param", p_name);
let v589 = rt_digits(v574);
let v590 = g_key(v588, v589);
rt_put(p_t, v590, v580);
let v591 = rt_add(v574, 1n);
v574 = v591;
let v592 = g_cat(v572, v587, ":");
v572 = v592;
if (!rt_eq(v573, "")) {
let v594 = rt_concat(v573, ", ");
v573 = v594;
}
let v595 = g_native(p_t);
if (v595) {
let v597 = g_typename(v587);
let v598 = g_cat(v573, v597, " ");
v573 = v598;
}
let v599 = g_cat(v573, "p_", v580);
v573 = v599;
let v600 = g_accept(p_t, ",");
v577 = v600;
}
g_requireToken(p_t, ")");
}
let v601 = "Unit";
let v602 = g_accept(p_t, "->");
if (v602) {
let v604 = g_kindOf(p_t);
v601 = v604;
}
g_registerFn(p_t, p_name, v601, v572);
let v605 = g_key("arity", p_name);
let v606 = rt_digits(v574);
rt_put(p_t, v605, v606);
let v607 = "function";
let v608 = g_native(p_t);
if (v608) {
let v610 = g_typename(v601);
v607 = v610;
if (rt_eq(v573, "")) {
v573 = "void";
}
}
let v612 = g_key("symbol", p_name);
let v613 = rt_lookup(p_t, v612);
let v614 = g_cat(v607, " ", v613);
let v615 = rt_concat(v573, ")");
let v616 = g_cat(v614, "(", v615);
return v616;
}
function g_sibling(p_file, p_name) {
let v619 = rt_bytes(p_file);
let v620 = v619;
while (true) {
let v621 = (v620>0n);
if (v621) {
let v622 = rt_sub(v620, 1n);
let v623 = rt_byteAt(p_file, v622);
v621 = (v623!=47n); }
let v624 = v621;
if (v624) {
let v625 = rt_sub(v620, 1n);
let v626 = rt_byteAt(p_file, v625);
v624 = (v626!=92n); }
if (!(v624)) break;
let v628 = rt_sub(v620, 1n);
v620 = v628;
}
let v629 = rt_cut(p_file, 0n, v620);
let v630 = g_cat(v629, p_name, ".gran");
return v630;
}
function g_interfaceDecl(p_t) {
let v633 = g_identifier(p_t);
let v634 = v633;
let v635 = g_key("interface", v634);
let v636 = v635;
let v637 = rt_lookup(p_t, v636);
if (!rt_eq(v637, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v639 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v640 = g_accept(p_t, "}");
if (!((!v640))) break;
g_requireToken(p_t, "fn");
let v642 = g_identifier(p_t);
let v643 = v642;
let v644 = g_key(v636, v643);
let v645 = v644;
let v646 = g_signature(p_t, v645);
let v647 = g_key("param", v645);
let v648 = g_key(v647, "0");
let v649 = rt_lookup(p_t, v648);
let v650 = !rt_eq(v649, "self");
if (!v650) {
let v651 = g_key("parameter", v645);
let v652 = g_key(v651, "self");
let v653 = rt_lookup(p_t, v652);
v650 = !rt_eq(v653, "Generic"); }
if (v650) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v655 = rt_digits(v639);
let v656 = g_key(v636, v655);
rt_put(p_t, v656, v643);
let v657 = rt_add(v639, 1n);
v639 = v657;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v639==0n)) {
g_error(p_t, "empty interface");
}
let v659 = rt_digits(v639);
rt_put(p_t, v636, v659);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v665 = g_key("param", p_name);
let v666 = rt_digits(p_i);
let v667 = g_key(v665, v666);
let v668 = rt_lookup(p_t, v667);
let v669 = v668;
let v670 = g_key("parameter", p_name);
let v671 = g_key(v670, v669);
let v672 = rt_lookup(p_t, v671);
return v672;
}
function g_implementation(p_t, p_file, p_index) {
let v675 = g_identifier(p_t);
let v676 = v675;
let v677 = g_key("interface", v676);
let v678 = v677;
let v679 = rt_lookup(p_t, v678);
if (rt_eq(v679, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v681 = g_identifier(p_t);
let v682 = v681;
let v683 = g_key("struct", v682);
let v684 = rt_lookup(p_t, v683);
if (rt_eq(v684, "")) {
g_error(p_t, "impl requires a record");
}
let v686 = g_key("impl", v676);
let v687 = g_key(v686, v682);
let v688 = v687;
let v689 = rt_lookup(p_t, v688);
if (!rt_eq(v689, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v691 = rt_concat(v682, "::");
let v692 = v691;
g_requireToken(p_t, "{");
let v693 = g_scan(p_t, p_file, v692, p_index, true);
let v694 = v693;
g_requireToken(p_t, "}");
let v695 = rt_lookup(p_t, v678);
let v696 = rt_number(v695);
let v697 = v696;
let v698 = rt_sub(v694, p_index);
if ((v698!=v697)) {
g_error(p_t, "wrong method count");
}
let v700 = rt_dictionary();
let v701 = v700;
let v702 = p_index;
while (true) {
if (!((v702<v694))) break;
let v704 = rt_digits(v702);
let v705 = g_key("function", v704);
let v706 = rt_lookup(p_t, v705);
let v707 = v706;
rt_put(v701, v707, "yes");
let v708 = rt_add(v702, 1n);
v702 = v708;
}
let v709 = 0n;
while (true) {
if (!((v709<v697))) break;
let v711 = rt_digits(v709);
let v712 = g_key(v678, v711);
let v713 = rt_lookup(p_t, v712);
let v714 = v713;
let v715 = g_key(v678, v714);
let v716 = v715;
let v717 = rt_concat(v692, v714);
let v718 = v717;
let v719 = rt_lookup(v701, v718);
if (rt_eq(v719, "")) {
let v721 = rt_concat("missing interface method ", v718);
g_error(p_t, v721);
}
let v722 = g_key("generic", v718);
let v723 = rt_lookup(p_t, v722);
if (!rt_eq(v723, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v725 = g_key("arity", v716);
let v726 = rt_lookup(p_t, v725);
let v727 = v726;
let v728 = g_key("arity", v718);
let v729 = rt_lookup(p_t, v728);
if (!rt_eq(v729, v727)) {
let v731 = rt_concat("wrong parameter count for ", v718);
g_error(p_t, v731);
}
let v732 = 0n;
while (true) {
let v733 = rt_number(v727);
if (!((v732<v733))) break;
let v735 = g_parameterKind(p_t, v716, v732);
let v736 = g_concreteSelf(v735, v682);
let v737 = g_parameterKind(p_t, v718, v732);
g_same(p_t, v736, v737);
let v738 = rt_add(v732, 1n);
v732 = v738;
}
let v739 = g_key("fn", v716);
let v740 = rt_lookup(p_t, v739);
let v741 = g_concreteSelf(v740, v682);
let v742 = g_key("fn", v718);
let v743 = rt_lookup(p_t, v742);
g_same(p_t, v741, v743);
let v744 = rt_add(v709, 1n);
v709 = v744;
}
rt_put(p_t, v688, "yes");
return v694;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v747 = p_index;
while (true) {
let v748 = g_peek(p_t);
let v749 = !rt_eq(v748, "");
if (v749) {
let v750 = p_inlineBody;
if (v750) {
let v751 = g_peek(p_t);
v750 = rt_eq(v751, "}"); }
v749 = (!v750); }
if (!(v749)) break;
let v753 = rt_eq(p_space, "");
if (v753) {
let v754 = g_accept(p_t, "interface");
v753 = v754; }
if (v753) {
g_interfaceDecl(p_t);
}
else {
let v756 = rt_eq(p_space, "");
if (v756) {
let v757 = g_accept(p_t, "impl");
v756 = v757; }
if (v756) {
let v759 = g_implementation(p_t, p_file, v747);
v747 = v759;
}
else {
let v760 = g_accept(p_t, "mod");
if (v760) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v763 = g_identifier(p_t);
let v764 = v763;
let v765 = g_key("module", v764);
let v766 = rt_lookup(p_t, v765);
if (!rt_eq(v766, "")) {
g_error(p_t, "duplicate module");
}
let v768 = g_key("module", v764);
rt_put(p_t, v768, "yes");
let v769 = rt_concat(v764, "::");
let v770 = v769;
let v771 = g_accept(p_t, ";");
if (v771) {
let v773 = rt_lookup(p_t, "pos");
let v774 = v773;
let v775 = g_sibling(p_file, v764);
let v776 = v775;
if (rt_eq(p_file, v776)) {
g_error(p_t, "cannot import current file");
}
let v778 = rt_readText(v776);
g_lex(p_t, v776, v778);
let v779 = g_scan(p_t, v776, v770, v747, false);
v747 = v779;
rt_put(p_t, "pos", v774);
}
else {
g_requireToken(p_t, "{");
let v781 = g_scan(p_t, p_file, v770, v747, true);
v747 = v781;
g_requireToken(p_t, "}");
}
}
else {
let v782 = g_accept(p_t, "struct");
if (v782) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
g_requireToken(p_t, "fn");
let v786 = g_identifier(p_t);
let v787 = rt_concat(p_space, v786);
let v788 = v787;
let v789 = rt_eq(v788, "print");
if (!v789) {
v789 = rt_eq(v788, "Ok"); }
let v790 = v789;
if (!v790) {
v790 = rt_eq(v788, "Err"); }
if (v790) {
g_error(p_t, "reserved function name");
}
let v792 = rt_digits(v747);
let v793 = rt_concat("module_fn_", v792);
let v794 = v793;
if (rt_eq(p_space, "")) {
let v796 = rt_concat("g_", v788);
v794 = v796;
}
let v797 = g_key("symbol", v788);
rt_put(p_t, v797, v794);
let v798 = g_key("space", v788);
rt_put(p_t, v798, p_space);
let v799 = g_accept(p_t, "<");
let v800 = v799;
if (v800) {
let v802 = g_identifier(p_t);
let v803 = v802;
rt_put(p_t, "typeVar", v803);
rt_put(p_t, "concrete", "Generic");
let v804 = g_key("generic", v788);
rt_put(p_t, v804, v803);
let v805 = g_accept(p_t, ":");
if (v805) {
let v807 = g_identifier(p_t);
let v808 = v807;
let v809 = g_key("interface", v808);
let v810 = rt_lookup(p_t, v809);
if (rt_eq(v810, "")) {
g_error(p_t, "unknown interface bound");
}
let v812 = g_key("constraint", v788);
rt_put(p_t, v812, v808);
}
g_requireToken(p_t, ">");
let v813 = g_key("template", v788);
let v814 = rt_lookup(p_t, "pos");
rt_put(p_t, v813, v814);
}
let v815 = g_signature(p_t, v788);
let v816 = v815;
rt_put(p_t, "typeVar", "");
if (v800) {
let v818 = g_key("param", v788);
let v819 = g_key(v818, "0");
let v820 = rt_lookup(p_t, v819);
let v821 = v820;
let v822 = g_key("parameter", v788);
let v823 = g_key(v822, v821);
let v824 = rt_lookup(p_t, v823);
if (!rt_eq(v824, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v826 = rt_digits(v747);
let v827 = g_key("function", v826);
rt_put(p_t, v827, v788);
let v828 = g_key("header", v788);
rt_put(p_t, v828, v816);
let v829 = g_key("body", v788);
let v830 = rt_lookup(p_t, "pos");
rt_put(p_t, v829, v830);
let v831 = g_native(p_t);
let v832 = v831;
if (v832) {
v832 = (!v800); }
if (v832) {
let v834 = rt_lookup(p_t, "prototypes");
let v835 = g_cat(v834, v816, ";\n");
rt_put(p_t, "prototypes", v835);
}
let v836 = rt_add(v747, 1n);
v747 = v836;
g_requireToken(p_t, "{");
let v837 = 1n;
while (true) {
if (!((v837>0n))) break;
let v839 = g_take(p_t);
let v840 = v839;
if (rt_eq(v840, "{")) {
let v842 = rt_add(v837, 1n);
v837 = v842;
}
if (rt_eq(v840, "}")) {
let v844 = rt_sub(v837, 1n);
v837 = v844;
}
}
}
}
}
}
}
return v747;
}
function g_fresh(p_t) {
let v847 = rt_lookup(p_t, "counter");
let v848 = rt_number(v847);
let v849 = rt_add(v848, 1n);
let v850 = rt_digits(v849);
let v851 = v850;
rt_put(p_t, "counter", v851);
let v852 = rt_concat("v", v851);
return v852;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v855 = rt_lookup(p_t, "scope");
let v856 = g_key(v855, p_name);
let v857 = v856;
let v858 = rt_lookup(p_t, v857);
if (!rt_eq(v858, "")) {
let v860 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v860);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v857, p_code);
let v862 = g_key("kind", p_code);
rt_put(p_t, v862, p_k);
if (p_mutable) {
let v864 = g_key("mut", p_code);
rt_put(p_t, v864, "yes");
}
}
function g_variable(p_t, p_name, p_token) {
let v867 = rt_lookup(p_t, "scope");
let v868 = v867;
while (true) {
if (!(!rt_eq(v868, ""))) break;
let v870 = g_key(v868, p_name);
let v871 = rt_lookup(p_t, v870);
let v872 = v871;
if (!rt_eq(v872, "")) {
let v874 = g_key("kind", v872);
let v875 = rt_lookup(p_t, v874);
let v876 = g_Expr(v875, v872);
return v876;
}
let v877 = g_key("parent", v868);
let v878 = rt_lookup(p_t, v877);
v868 = v878;
}
let v879 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v879);
let v880 = g_Expr("Unit", "");
return v880;
}
function g_storeTemp(p_t, p_k, p_code) {
if (rt_eq(p_k, "Unit")) {
let v884 = rt_concat(p_code, ";");
g_emit(p_t, v884);
let v885 = g_Expr("Unit", "");
return v885;
}
let v886 = g_fresh(p_t);
let v887 = v886;
let v888 = g_declaration(p_t, p_k, v887);
let v889 = rt_concat(p_code, ";");
let v890 = g_cat(v888, " = ", v889);
g_emit(p_t, v890);
g_root(p_t, p_k, v887);
let v891 = g_Expr(p_k, v887);
return v891;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v894 = g_native(p_t);
if (v894) {
let v896 = g_typename(p_k);
let v897 = g_cat("(", v896, "){");
let v898 = v897;
if (p_ok) {
let v900 = rt_concat(v898, ".ok=true,.val=");
let v901 = g_cat(v900, p_value, "}");
return v901;
}
let v902 = rt_concat(v898, ".ok=false,.err=");
let v903 = g_cat(v902, p_value, "}");
return v903;
}
if (p_ok) {
let v905 = g_cat("({ok:true,val:", p_value, "})");
return v905;
}
let v906 = g_cat("({ok:false,err:", p_value, "})");
return v906;
}
function g_specialize(p_t, p_name, p_k) {
let v909 = g_key("generic", p_name);
let v910 = rt_lookup(p_t, v909);
let v911 = v910;
if (rt_eq(v911, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v914 = g_key("constraint", p_name);
let v915 = rt_lookup(p_t, v914);
let v916 = v915;
let v917 = !rt_eq(v916, "");
if (v917) {
let v918 = g_key("impl", v916);
let v919 = g_key(v918, p_k);
let v920 = rt_lookup(p_t, v919);
v917 = rt_eq(v920, ""); }
if (v917) {
let v922 = g_cat(p_k, " does not implement ", v916);
g_error(p_t, v922);
}
let v923 = g_key(p_name, p_k);
let v924 = v923;
let v925 = g_key("fn", v924);
let v926 = rt_lookup(p_t, v925);
if (!rt_eq(v926, "")) {
return v924;
}
let v928 = rt_lookup(p_t, "count");
let v929 = v928;
let v930 = rt_lookup(p_t, "pos");
let v931 = v930;
let v932 = rt_lookup(p_t, "typeVar");
let v933 = v932;
let v934 = rt_lookup(p_t, "concrete");
let v935 = v934;
rt_put(p_t, "typeVar", v911);
rt_put(p_t, "concrete", p_k);
let v936 = g_key("template", p_name);
let v937 = rt_lookup(p_t, v936);
rt_put(p_t, "pos", v937);
let v938 = g_key("symbol", v924);
let v939 = rt_concat("instance_", v929);
rt_put(p_t, v938, v939);
let v940 = g_signature(p_t, v924);
let v941 = v940;
let v942 = g_key("function", v929);
rt_put(p_t, v942, v924);
let v943 = g_key("header", v924);
rt_put(p_t, v943, v941);
let v944 = g_key("body", v924);
let v945 = rt_lookup(p_t, "pos");
rt_put(p_t, v944, v945);
let v946 = g_key("space", v924);
let v947 = g_key("space", p_name);
let v948 = rt_lookup(p_t, v947);
rt_put(p_t, v946, v948);
let v949 = g_key("substitution", v924);
rt_put(p_t, v949, v911);
let v950 = g_key("actual", v924);
rt_put(p_t, v950, p_k);
let v951 = rt_number(v929);
let v952 = rt_add(v951, 1n);
let v953 = rt_digits(v952);
rt_put(p_t, "count", v953);
let v954 = g_native(p_t);
if (v954) {
let v956 = rt_lookup(p_t, "prototypes");
let v957 = g_cat(v956, v941, ";\n");
rt_put(p_t, "prototypes", v957);
}
rt_put(p_t, "typeVar", v933);
rt_put(p_t, "concrete", v935);
rt_put(p_t, "pos", v931);
return v924;
}
function g_showTypes(p_types) {
let v960 = rt_dictionary();
let v961 = v960;
let v962 = 0n;
let v963 = 0n;
while (true) {
let v964 = rt_bytes(p_types);
if (!((v963<v964))) break;
let v966 = rt_byteAt(p_types, v963);
if ((v966==58n)) {
if ((v962!=0n)) {
rt_pushText(v961, ", ");
}
let v969 = rt_cut(p_types, v962, v963);
rt_pushText(v961, v969);
let v970 = rt_add(v963, 1n);
v962 = v970;
}
let v971 = rt_add(v963, 1n);
v963 = v971;
}
let v972 = rt_finish(v961);
let v973 = g_cat("(", v972, ")");
return v973;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v976 = "";
let v977 = "";
let v978 = p_receiver.m_kind;
if (!rt_eq(v978, "")) {
let v980 = rt_concat(v978, ":");
v976 = v980;
v977 = p_receiver.m_code;
}
let v981 = g_accept(p_t, ")");
if ((!v981)) {
let v983 = true;
while (true) {
if (!(v983)) break;
let v985 = g_expression(p_t, 1n);
let v986 = v985;
if (rt_eq(v986.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v978, "")) {
v978 = v986.m_kind;
}
if (!rt_eq(v977, "")) {
let v990 = rt_concat(v977, ", ");
v977 = v990;
}
let v991 = rt_concat(v977, v986.m_code);
v977 = v991;
let v992 = g_cat(v976, v986.m_kind, ":");
v976 = v992;
let v993 = g_accept(p_t, ",");
v983 = v993;
}
g_requireToken(p_t, ")");
}
let v994 = g_parsingTemplate(p_t);
if (v994) {
let v996 = g_Expr("Generic", "");
return v996;
}
let v997 = g_specialize(p_t, p_original, v978);
let v998 = v997;
let v999 = rt_eq(v998, "Ok");
if (!v999) {
v999 = rt_eq(v998, "Err"); }
if (v999) {
let v1001 = rt_lookup(p_t, "return");
let v1002 = v1001;
let v1003 = g_key("payload", v1002);
let v1004 = rt_lookup(p_t, v1003);
let v1005 = v1004;
if (rt_eq(v1005, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v998, "Ok")) {
let v1008 = rt_concat(v1005, ":");
g_same(p_t, v1008, v976);
}
else {
g_same(p_t, "Str:", v976);
}
let v1010 = g_variant(p_t, v1002, rt_eq(v998, "Ok"), v977);
let v1011 = g_storeTemp(p_t, v1002, v1010);
return v1011;
}
if (rt_eq(v998, "print")) {
let v1013 = !rt_eq(v976, "F32:");
if (v1013) {
v1013 = !rt_eq(v976, "F64:"); }
let v1014 = v1013;
if (v1014) {
v1014 = !rt_eq(v976, "Int:"); }
let v1015 = v1014;
if (v1015) {
v1015 = !rt_eq(v976, "UInt:"); }
let v1016 = v1015;
if (v1016) {
v1016 = !rt_eq(v976, "Byte:"); }
let v1017 = v1016;
if (v1017) {
v1017 = !rt_eq(v976, "Str:"); }
let v1018 = v1017;
if (v1018) {
v1018 = !rt_eq(v976, "Bool:"); }
if (v1018) {
g_error(p_t, "print expects one scalar");
}
let v1020 = "rt_printStr";
if (rt_eq(v976, "Int:")) {
v1020 = "rt_printInt";
}
let v1022 = rt_eq(v976, "UInt:");
if (!v1022) {
v1022 = rt_eq(v976, "Byte:"); }
if (v1022) {
v1020 = "rt_printUInt";
}
if (rt_eq(v976, "Bool:")) {
v1020 = "rt_printBool";
}
if (rt_eq(v976, "F32:")) {
v1020 = "rt_printF32";
}
if (rt_eq(v976, "F64:")) {
v1020 = "rt_printF64";
}
let v1027 = rt_concat(v977, ")");
let v1028 = g_cat(v1020, "(", v1027);
let v1029 = g_storeTemp(p_t, "Unit", v1028);
return v1029;
}
let v1030 = g_key("fn", v998);
let v1031 = rt_lookup(p_t, v1030);
let v1032 = v1031;
if (rt_eq(v1032, "")) {
let v1034 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v1034);
}
let v1035 = g_key("params", v998);
let v1036 = rt_lookup(p_t, v1035);
let v1037 = v1036;
if (!rt_eq(v1037, v976)) {
let v1039 = g_showTypes(v1037);
let v1040 = rt_concat("expected ", v1039);
let v1041 = g_showTypes(v976);
let v1042 = g_cat(v1040, ", got ", v1041);
g_errorAt(p_t, p_token, v1042);
}
let v1043 = g_key("symbol", v998);
let v1044 = rt_lookup(p_t, v1043);
let v1045 = v1044;
if (rt_eq(v1045, "")) {
let v1047 = rt_concat("g_", v998);
v1045 = v1047;
}
let v1048 = g_key("builtin", v998);
let v1049 = rt_lookup(p_t, v1048);
if (!rt_eq(v1049, "")) {
let v1051 = rt_bytes(v998);
let v1052 = (v1051>=4n);
if (v1052) {
let v1053 = rt_cut(v998, 0n, 4n);
v1052 = rt_eq(v1053, "host"); }
if (v1052) {
rt_put(p_t, "io", "yes");
}
let v1055 = rt_concat("rt_", v998);
v1045 = v1055;
let v1056 = rt_bytes(v998);
let v1057 = (v1056>4n);
if (v1057) {
let v1058 = rt_cut(v998, 0n, 4n);
v1057 = rt_eq(v1058, "ui::"); }
if (v1057) {
let v1060 = rt_bytes(v998);
let v1061 = rt_cut(v998, 4n, v1060);
let v1062 = rt_concat("ui.", v1061);
v1045 = v1062;
}
}
let v1063 = g_native(p_t);
let v1064 = v1063;
if (v1064) {
let v1065 = g_key("struct", v998);
let v1066 = rt_lookup(p_t, v1065);
v1064 = !rt_eq(v1066, ""); }
if (v1064) {
let v1068 = g_cat("(R_", v998, "){");
let v1069 = g_cat(v1068, v977, "}");
let v1070 = g_storeTemp(p_t, v1032, v1069);
return v1070;
}
let v1071 = rt_concat(v977, ")");
let v1072 = g_cat(v1045, "(", v1071);
let v1073 = g_storeTemp(p_t, v1032, v1072);
return v1073;
}
function g_listLiteral(p_t) {
let v1076 = "";
let v1077 = 0n;
let v1078 = true;
while (true) {
let v1079 = v1078;
if (v1079) {
let v1080 = g_peek(p_t);
v1079 = !rt_eq(v1080, "]"); }
if (!(v1079)) break;
let v1082 = g_expression(p_t, 1n);
let v1083 = v1082;
g_same(p_t, "Int", v1083.m_kind);
if ((v1077>0n)) {
let v1085 = rt_concat(v1076, ", ");
v1076 = v1085;
}
let v1086 = rt_concat(v1076, v1083.m_code);
v1076 = v1086;
let v1087 = rt_add(v1077, 1n);
v1077 = v1087;
let v1088 = g_accept(p_t, ",");
v1078 = v1088;
}
g_requireToken(p_t, "]");
let v1089 = g_native(p_t);
if ((!v1089)) {
let v1091 = g_cat("[", v1076, "]");
let v1092 = g_storeTemp(p_t, "Ints", v1091);
return v1092;
}
if ((v1077==0n)) {
let v1094 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1094;
}
let v1095 = g_cat("rt_list((Int[]){", v1076, "}, ");
let v1096 = v1095;
let v1097 = rt_digits(v1077);
let v1098 = g_cat(v1096, v1097, ")");
let v1099 = g_storeTemp(p_t, "Ints", v1098);
return v1099;
}
function g_quoteToken(p_t, p_word) {
let v1102 = g_native(p_t);
let v1103 = v1102;
let v1104 = rt_lookup(p_t, "web");
let v1105 = rt_eq(v1104, "yes");
let v1106 = (!v1103);
if (v1106) {
v1106 = (!v1105); }
if (v1106) {
return p_word;
}
let v1108 = rt_dictionary();
let v1109 = v1108;
let v1110 = 0n;
let v1111 = 0n;
while (true) {
let v1112 = rt_bytes(p_word);
if (!((v1111<v1112))) break;
let v1114 = rt_byteAt(p_word, v1111);
let v1115 = v1114;
let v1116 = v1103;
if (v1116) {
v1116 = (v1115==63n); }
let v1117 = v1116;
if (!v1117) {
let v1118 = v1105;
if (v1118) {
v1118 = (v1115==60n); }
v1117 = v1118; }
if (v1117) {
let v1120 = rt_cut(p_word, v1110, v1111);
rt_pushText(v1109, v1120);
if (v1103) {
rt_pushText(v1109, "\\?");
}
else {
rt_pushText(v1109, "\\x3c");
}
let v1123 = rt_add(v1111, 1n);
v1110 = v1123;
}
let v1124 = rt_add(v1111, 1n);
v1111 = v1124;
}
let v1125 = rt_cut(p_word, v1110, v1111);
rt_pushText(v1109, v1125);
let v1126 = rt_finish(v1109);
return v1126;
}
function g_atom(p_t) {
let v1129 = g_accept(p_t, "[");
if (v1129) {
let v1131 = g_listLiteral(p_t);
return v1131;
}
let v1132 = g_accept(p_t, "(");
if (v1132) {
let v1134 = g_expression(p_t, 1n);
let v1135 = v1134;
g_requireToken(p_t, ")");
return v1135;
}
let v1136 = g_accept(p_t, "!");
if (v1136) {
let v1138 = g_expression(p_t, 7n);
let v1139 = v1138;
g_same(p_t, "Bool", v1139.m_kind);
let v1140 = g_cat("(!", v1139.m_code, ")");
let v1141 = g_Expr("Bool", v1140);
return v1141;
}
let v1142 = g_accept(p_t, "-");
if (v1142) {
let v1144 = g_expression(p_t, 7n);
let v1145 = v1144;
let v1146 = g_parsingTemplate(p_t);
let v1147 = v1146;
if (v1147) {
v1147 = rt_eq(v1145.m_kind, "Generic"); }
if (v1147) {
return v1145;
}
let v1149 = g_floating(v1145.m_kind);
if (v1149) {
let v1151 = g_cat("(-", v1145.m_code, ")");
let v1152 = g_Expr(v1145.m_kind, v1151);
return v1152;
}
g_same(p_t, "Int", v1145.m_kind);
let v1153 = g_cat("rt_neg(", v1145.m_code, ")");
let v1154 = g_storeTemp(p_t, "Int", v1153);
return v1154;
}
let v1155 = g_peek(p_t);
let v1156 = v1155;
let v1157 = rt_eq(v1156, "true");
if (!v1157) {
v1157 = rt_eq(v1156, "false"); }
if (v1157) {
let v1159 = g_take(p_t);
let v1160 = g_Expr("Bool", v1159);
return v1160;
}
let v1161 = rt_byteAt(v1156, 0n);
let v1162 = g_digit(v1161);
if (v1162) {
let v1164 = g_take(p_t);
let v1165 = g_key("floatKind", v1156);
let v1166 = rt_lookup(p_t, v1165);
let v1167 = v1166;
if (!rt_eq(v1167, "")) {
let v1169 = g_key("floatValue", v1156);
let v1170 = rt_lookup(p_t, v1169);
let v1171 = v1170;
if (rt_eq(v1167, "F32")) {
let v1173 = g_cat("rt_f32(", v1171, ")");
let v1174 = g_Expr(v1167, v1173);
return v1174;
}
let v1175 = g_Expr(v1167, v1171);
return v1175;
}
let v1176 = "Int";
let v1177 = v1156;
let v1178 = rt_bytes(v1156);
let v1179 = v1178;
let v1180 = rt_sub(v1179, 1n);
let v1181 = rt_byteAt(v1156, v1180);
if ((v1181==117n)) {
v1176 = "UInt";
let v1183 = rt_sub(v1179, 1n);
let v1184 = rt_cut(v1156, 0n, v1183);
v1177 = v1184;
}
else {
let v1185 = rt_sub(v1179, 2n);
let v1186 = rt_byteAt(v1156, v1185);
if ((v1186==117n)) {
v1176 = "Byte";
let v1188 = rt_sub(v1179, 2n);
let v1189 = rt_cut(v1156, 0n, v1188);
v1177 = v1189;
}
}
let v1190 = g_native(p_t);
if ((!v1190)) {
let v1192 = rt_concat(v1177, "n");
let v1193 = g_Expr(v1176, v1192);
return v1193;
}
if (rt_eq(v1176, "Int")) {
let v1195 = g_cat("INT64_C(", v1177, ")");
let v1196 = g_Expr(v1176, v1195);
return v1196;
}
let v1197 = g_cat("UINT64_C(", v1177, ")");
let v1198 = g_Expr(v1176, v1197);
return v1198;
}
let v1199 = rt_byteAt(v1156, 0n);
if ((v1199==34n)) {
let v1201 = g_take(p_t);
let v1202 = g_quoteToken(p_t, v1201);
let v1203 = g_Expr("Str", v1202);
return v1203;
}
let v1204 = rt_lookup(p_t, "pos");
let v1205 = v1204;
let v1206 = g_identifier(p_t);
let v1207 = v1206;
let v1208 = g_accept(p_t, "::");
if (v1208) {
let v1210 = g_identifier(p_t);
let v1211 = g_cat(v1207, "::", v1210);
v1207 = v1211;
}
let v1212 = g_accept(p_t, "(");
if (v1212) {
let v1214 = rt_lookup(p_t, "currentSpace");
let v1215 = rt_concat(v1214, v1207);
let v1216 = v1215;
let v1217 = g_key("fn", v1216);
let v1218 = rt_lookup(p_t, v1217);
if (!rt_eq(v1218, "")) {
v1207 = v1216;
}
let v1220 = g_Expr("", "");
let v1221 = g_call(p_t, v1207, v1220, v1205);
return v1221;
}
let v1222 = g_variable(p_t, v1207, v1205);
return v1222;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1227 = rt_eq(p_op, "==");
if (!v1227) {
v1227 = rt_eq(p_op, "!="); }
if (v1227) {
return 3n;
}
let v1229 = rt_eq(p_op, "<");
if (!v1229) {
v1229 = rt_eq(p_op, ">"); }
let v1230 = v1229;
if (!v1230) {
v1230 = rt_eq(p_op, "<="); }
let v1231 = v1230;
if (!v1231) {
v1231 = rt_eq(p_op, ">="); }
if (v1231) {
return 4n;
}
let v1233 = rt_eq(p_op, "+");
if (!v1233) {
v1233 = rt_eq(p_op, "-"); }
if (v1233) {
return 5n;
}
let v1235 = rt_eq(p_op, "*");
if (!v1235) {
v1235 = rt_eq(p_op, "/"); }
let v1236 = v1235;
if (!v1236) {
v1236 = rt_eq(p_op, "%"); }
if (v1236) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1240 = g_parsingTemplate(p_t);
let v1241 = v1240;
if (v1241) {
let v1242 = rt_eq(p_a.m_kind, "Generic");
if (!v1242) {
v1242 = rt_eq(p_b.m_kind, "Generic"); }
v1241 = v1242; }
if (v1241) {
let v1244 = g_Expr("Generic", "");
return v1244;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1245 = g_floating(p_a.m_kind);
if (v1245) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1248 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1249 = g_cat("(", v1248, ")");
let v1250 = v1249;
let v1251 = g_precedence(p_op);
if ((v1251<=4n)) {
let v1253 = g_Expr("Bool", v1250);
return v1253;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1255 = g_cat("rt_f32(", v1250, ")");
v1250 = v1255;
}
let v1256 = g_storeTemp(p_t, p_a.m_kind, v1250);
return v1256;
}
let v1257 = rt_eq(p_op, "==");
if (!v1257) {
v1257 = rt_eq(p_op, "!="); }
if (v1257) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1260 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1260 = "!rt_eq(";
}
let v1262 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1263 = g_cat(v1260, v1262, ")");
let v1264 = g_Expr("Bool", v1263);
return v1264;
}
let v1265 = g_scalarInt(p_a.m_kind);
let v1266 = (!v1265);
if (v1266) {
v1266 = !rt_eq(p_a.m_kind, "Bool"); }
if (v1266) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1269 = g_scalarInt(p_a.m_kind);
if ((!v1269)) {
g_error(p_t, "expected integer operands");
}
}
let v1271 = g_precedence(p_op);
if ((v1271<=4n)) {
let v1273 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1274 = g_cat("(", v1273, ")");
let v1275 = g_Expr("Bool", v1274);
return v1275;
}
let v1276 = "add";
if (rt_eq(p_op, "-")) {
v1276 = "sub";
}
if (rt_eq(p_op, "*")) {
v1276 = "mul";
}
if (rt_eq(p_op, "/")) {
v1276 = "div";
}
if (rt_eq(p_op, "%")) {
v1276 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1282 = g_cat(p_a.m_kind, "_", v1276);
v1276 = v1282;
}
let v1283 = g_cat("rt_", v1276, "(");
let v1284 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1285 = g_cat(v1283, v1284, ")");
let v1286 = g_storeTemp(p_t, p_a.m_kind, v1285);
return v1286;
}
function g_expression(p_t, p_minRank) {
let v1289 = g_atom(p_t);
let v1290 = v1289;
while (true) {
let v1291 = g_peek(p_t);
let v1292 = rt_eq(v1291, ".");
if (!v1292) {
let v1293 = g_peek(p_t);
v1292 = rt_eq(v1293, "["); }
if (!(v1292)) break;
let v1295 = g_accept(p_t, "[");
if (v1295) {
g_same(p_t, "Ints", v1290.m_kind);
let v1297 = g_expression(p_t, 1n);
let v1298 = v1297;
g_same(p_t, "Int", v1298.m_kind);
g_requireToken(p_t, "]");
let v1299 = g_cat(v1290.m_code, ", ", v1298.m_code);
let v1300 = g_cat("rt_index(", v1299, ")");
let v1301 = g_storeTemp(p_t, "Int", v1300);
v1290 = v1301;
}
else {
g_requireToken(p_t, ".");
let v1303 = rt_lookup(p_t, "pos");
let v1304 = v1303;
let v1305 = g_identifier(p_t);
let v1306 = v1305;
let v1307 = g_accept(p_t, "(");
if (v1307) {
let v1309 = g_cat(v1290.m_kind, "::", v1306);
let v1310 = g_call(p_t, v1309, v1290, v1304);
v1290 = v1310;
}
else {
let v1311 = g_parsingTemplate(p_t);
if (v1311) {
let v1313 = g_Expr("Generic", "");
v1290 = v1313;
}
else {
let v1315 = g_key("field", v1290.m_kind);
let v1316 = g_key(v1315, v1306);
let v1317 = rt_lookup(p_t, v1316);
let v1318 = v1317;
if (rt_eq(v1318, "")) {
let v1320 = rt_concat("unknown field ", v1306);
g_errorAt(p_t, v1304, v1320);
}
let v1321 = g_cat(v1290.m_code, ".m_", v1306);
let v1322 = g_Expr(v1318, v1321);
v1290 = v1322;
}
}
}
}
while (true) {
let v1323 = g_peek(p_t);
let v1324 = g_precedence(v1323);
if (!((v1324>=p_minRank))) break;
let v1326 = g_take(p_t);
let v1327 = v1326;
let v1328 = g_precedence(v1327);
let v1329 = v1328;
if ((v1329<=2n)) {
g_same(p_t, "Bool", v1290.m_kind);
let v1331 = g_storeTemp(p_t, "Bool", v1290.m_code);
let v1332 = v1331;
let v1333 = v1332.m_code;
if (rt_eq(v1327, "||")) {
let v1335 = rt_concat("!", v1333);
v1333 = v1335;
}
let v1336 = g_cat("if (", v1333, ") {");
g_emit(p_t, v1336);
let v1337 = g_saveRoots(p_t);
let v1338 = v1337;
let v1339 = rt_add(v1329, 1n);
let v1340 = g_expression(p_t, v1339);
let v1341 = v1340;
g_same(p_t, "Bool", v1341.m_kind);
let v1342 = g_native(p_t);
if (v1342) {
let v1344 = rt_concat(v1341.m_code, ";");
let v1345 = g_cat(v1332.m_code, " = ", v1344);
g_emit(p_t, v1345);
g_restoreRoots(p_t, v1338);
g_emit(p_t, "}");
}
else {
let v1347 = rt_concat(v1341.m_code, "; }");
let v1348 = g_cat(v1332.m_code, " = ", v1347);
g_emit(p_t, v1348);
}
v1290 = v1332;
}
else {
let v1350 = rt_add(v1329, 1n);
let v1351 = g_expression(p_t, v1350);
let v1352 = v1351;
let v1353 = g_combine(p_t, v1327, v1290, v1352);
v1290 = v1353;
}
}
return v1290;
}
function g_conditional(p_t) {
let v1356 = g_expression(p_t, 1n);
let v1357 = v1356;
g_same(p_t, "Bool", v1357.m_kind);
let v1358 = g_cat("if (", v1357.m_code, ") {");
g_emit(p_t, v1358);
let v1359 = g_block(p_t);
let v1360 = v1359;
g_emit(p_t, "}");
let v1361 = g_accept(p_t, "else");
if ((!v1361)) {
return false;
}
g_emit(p_t, "else {");
let v1363 = false;
let v1364 = g_accept(p_t, "if");
if (v1364) {
let v1366 = g_conditional(p_t);
v1363 = v1366;
}
else {
let v1368 = g_block(p_t);
v1363 = v1368;
}
g_emit(p_t, "}");
let v1369 = v1360;
if (v1369) {
v1369 = v1363; }
return v1369;
}
function g_matchArms(p_t) {
let v1372 = g_expression(p_t, 1n);
let v1373 = v1372;
let v1374 = g_storeTemp(p_t, v1373.m_kind, v1373.m_code);
let v1375 = v1374;
g_requireToken(p_t, "{");
let v1376 = rt_dictionary();
let v1377 = v1376;
let v1378 = true;
let v1379 = false;
let v1380 = true;
while (true) {
let v1381 = g_peek(p_t);
if (!(!rt_eq(v1381, "}"))) break;
if (v1379) {
g_error(p_t, "unreachable match arm");
}
let v1384 = "";
if ((!v1378)) {
v1384 = "else ";
}
let v1386 = rt_lookup(p_t, "scope");
let v1387 = v1386;
let v1388 = g_key("payload", v1375.m_kind);
let v1389 = rt_lookup(p_t, v1388);
let v1390 = v1389;
let v1391 = g_accept(p_t, "_");
if (v1391) {
v1379 = true;
let v1393 = rt_concat(v1384, "{");
g_emit(p_t, v1393);
}
else {
let v1394 = !rt_eq(v1390, "");
if (!v1394) {
let v1395 = g_parsingTemplate(p_t);
let v1396 = v1395;
if (v1396) {
let v1397 = g_peek(p_t);
let v1398 = rt_eq(v1397, "Ok");
if (!v1398) {
let v1399 = g_peek(p_t);
v1398 = rt_eq(v1399, "Err"); }
v1396 = v1398; }
v1394 = v1396; }
if (v1394) {
let v1401 = g_take(p_t);
let v1402 = v1401;
let v1403 = !rt_eq(v1402, "Ok");
if (v1403) {
v1403 = !rt_eq(v1402, "Err"); }
if (v1403) {
g_error(p_t, "expected Ok or Err");
}
let v1405 = rt_lookup(v1377, v1402);
if (!rt_eq(v1405, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1377, v1402, "yes");
g_requireToken(p_t, "(");
let v1407 = g_identifier(p_t);
let v1408 = v1407;
g_requireToken(p_t, ")");
let v1409 = g_fresh(p_t);
let v1410 = v1409;
let v1411 = g_key("parent", v1410);
rt_put(p_t, v1411, v1387);
rt_put(p_t, "scope", v1410);
let v1412 = rt_concat(v1375.m_code, ".ok");
let v1413 = v1412;
if (rt_eq(v1402, "Err")) {
let v1415 = rt_concat("!", v1413);
v1413 = v1415;
}
if (v1378) {
let v1417 = g_cat("if (", v1413, ") {");
g_emit(p_t, v1417);
}
else {
g_emit(p_t, "else {");
v1379 = true;
}
let v1419 = g_parsingTemplate(p_t);
if (v1419) {
let v1421 = g_fresh(p_t);
g_bind(p_t, v1408, "Generic", v1421, false);
}
else {
if (rt_eq(v1402, "Ok")) {
let v1423 = rt_concat(v1375.m_code, ".val");
g_bind(p_t, v1408, v1390, v1423, false);
}
else {
let v1425 = rt_concat(v1375.m_code, ".err");
g_bind(p_t, v1408, "Str", v1425, false);
}
}
}
else {
let v1427 = g_accept(p_t, "-");
let v1428 = v1427;
let v1429 = g_peek(p_t);
let v1430 = v1429;
let v1431 = rt_byteAt(v1430, 0n);
let v1432 = g_digit(v1431);
let v1433 = (!v1432);
if (v1433) {
let v1434 = rt_byteAt(v1430, 0n);
v1433 = (v1434!=34n); }
let v1435 = v1433;
if (v1435) {
v1435 = !rt_eq(v1430, "true"); }
let v1436 = v1435;
if (v1436) {
v1436 = !rt_eq(v1430, "false"); }
if (v1436) {
g_error(p_t, "expected literal or _");
}
let v1438 = g_key("floatKind", v1430);
let v1439 = rt_lookup(p_t, v1438);
if (!rt_eq(v1439, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v1441 = g_atom(p_t);
let v1442 = v1441;
let v1443 = v1430;
if (v1428) {
g_same(p_t, "Int", v1442.m_kind);
let v1445 = rt_concat("-", v1442.m_code);
let v1446 = g_Expr("Int", v1445);
v1442 = v1446;
if (!rt_eq(v1430, "0")) {
let v1448 = rt_concat("-", v1430);
v1443 = v1448;
}
}
let v1449 = rt_lookup(v1377, v1443);
if (!rt_eq(v1449, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1377, v1443, "yes");
let v1451 = g_combine(p_t, "==", v1375, v1442);
let v1452 = v1451;
let v1453 = rt_lookup(v1377, "true");
let v1454 = !rt_eq(v1453, "");
if (v1454) {
let v1455 = rt_lookup(v1377, "false");
v1454 = !rt_eq(v1455, ""); }
if (v1454) {
v1379 = true;
g_emit(p_t, "else {");
}
else {
let v1458 = rt_concat(v1384, "if (");
let v1459 = g_cat(v1458, v1452.m_code, ") {");
g_emit(p_t, v1459);
}
}
}
g_requireToken(p_t, "=>");
let v1460 = g_block(p_t);
if ((!v1460)) {
v1380 = false;
}
rt_put(p_t, "scope", v1387);
g_emit(p_t, "}");
v1378 = false;
let v1462 = g_peek(p_t);
if (!rt_eq(v1462, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1379)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v1465 = g_take(p_t);
return v1380;
}
function g_statement(p_t) {
let v1468 = "";
let v1469 = g_peek(p_t);
if (!rt_eq(v1469, "return")) {
let v1471 = g_saveRoots(p_t);
v1468 = v1471;
}
let v1472 = g_accept(p_t, "match");
if (v1472) {
let v1474 = g_matchArms(p_t);
let v1475 = v1474;
g_restoreRoots(p_t, v1468);
return v1475;
}
let v1476 = g_accept(p_t, "if");
if (v1476) {
let v1478 = g_conditional(p_t);
let v1479 = v1478;
g_restoreRoots(p_t, v1468);
return v1479;
}
let v1480 = g_accept(p_t, "while");
if (v1480) {
g_emit(p_t, "while (true) {");
let v1482 = g_native(p_t);
if (v1482) {
g_emit(p_t, "rt_collect();");
}
let v1484 = g_expression(p_t, 1n);
let v1485 = v1484;
g_same(p_t, "Bool", v1485.m_kind);
g_restoreRoots(p_t, v1468);
let v1486 = g_cat("if (!(", v1485.m_code, ")) break;");
g_emit(p_t, v1486);
let v1487 = g_block(p_t);
g_restoreRoots(p_t, v1468);
g_emit(p_t, "}");
return false;
}
let v1488 = g_accept(p_t, "return");
if (v1488) {
let v1490 = rt_lookup(p_t, "return");
let v1491 = v1490;
let v1492 = g_peek(p_t);
if (rt_eq(v1492, ";")) {
g_same(p_t, v1491, "Unit");
g_restoreRoots(p_t, "frame");
g_emit(p_t, "return;");
}
else {
let v1495 = g_expression(p_t, 1n);
let v1496 = v1495;
if (rt_eq(v1496.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v1491, v1496.m_kind);
g_restoreRoots(p_t, "frame");
let v1498 = g_cat("return ", v1496.m_code, ";");
g_emit(p_t, v1498);
}
g_requireToken(p_t, ";");
return true;
}
let v1499 = g_peek(p_t);
let v1500 = rt_eq(v1499, "var");
if (!v1500) {
let v1501 = g_peek(p_t);
v1500 = rt_eq(v1501, "let"); }
if (v1500) {
let v1503 = g_take(p_t);
let v1504 = rt_eq(v1503, "var");
let v1505 = g_identifier(p_t);
let v1506 = v1505;
let v1507 = "";
let v1508 = g_accept(p_t, ":");
if (v1508) {
let v1510 = g_kindOf(p_t);
v1507 = v1510;
}
g_requireToken(p_t, "=");
let v1511 = g_expression(p_t, 1n);
let v1512 = v1511;
let v1513 = g_accept(p_t, "?");
if (v1513) {
let v1515 = rt_lookup(p_t, "return");
let v1516 = v1515;
let v1517 = g_key("payload", v1512.m_kind);
let v1518 = rt_lookup(p_t, v1517);
let v1519 = v1518;
let v1520 = g_parsingTemplate(p_t);
if (v1520) {
let v1522 = g_Expr("Generic", "");
v1512 = v1522;
}
else {
let v1524 = rt_eq(v1519, "");
if (!v1524) {
let v1525 = g_key("payload", v1516);
let v1526 = rt_lookup(p_t, v1525);
v1524 = rt_eq(v1526, ""); }
if (v1524) {
g_error(p_t, "? needs a Result value and return type");
}
let v1528 = rt_concat(v1512.m_code, ".err");
let v1529 = g_variant(p_t, v1516, false, v1528);
let v1530 = v1529;
let v1531 = g_native(p_t);
if (v1531) {
let v1533 = g_cat("if (!", v1512.m_code, ".ok) {");
g_emit(p_t, v1533);
g_restoreRoots(p_t, "frame");
let v1534 = g_cat("return ", v1530, "; }");
g_emit(p_t, v1534);
}
else {
let v1536 = g_cat("if (!", v1512.m_code, ".ok) return ");
let v1537 = g_cat(v1536, v1530, ";");
g_emit(p_t, v1537);
}
let v1538 = rt_concat(v1512.m_code, ".val");
let v1539 = g_Expr(v1519, v1538);
v1512 = v1539;
}
}
if (!rt_eq(v1507, "")) {
g_same(p_t, v1507, v1512.m_kind);
}
let v1541 = g_fresh(p_t);
let v1542 = v1541;
g_bind(p_t, v1506, v1512.m_kind, v1542, v1504);
let v1543 = g_declaration(p_t, v1512.m_kind, v1542);
let v1544 = rt_concat(v1512.m_code, ";");
let v1545 = g_cat(v1543, " = ", v1544);
g_emit(p_t, v1545);
g_restoreRoots(p_t, v1468);
g_root(p_t, v1512.m_kind, v1542);
}
else {
let v1547 = rt_lookup(p_t, "pos");
let v1548 = rt_number(v1547);
let v1549 = rt_add(v1548, 1n);
let v1550 = rt_digits(v1549);
let v1551 = rt_lookup(p_t, v1550);
let v1552 = v1551;
let v1553 = rt_eq(v1552, "=");
if (!v1553) {
v1553 = rt_eq(v1552, "+="); }
let v1554 = v1553;
if (!v1554) {
v1554 = rt_eq(v1552, "-="); }
let v1555 = v1554;
if (!v1555) {
v1555 = rt_eq(v1552, "*="); }
if (v1555) {
let v1557 = rt_lookup(p_t, "pos");
let v1558 = v1557;
let v1559 = g_identifier(p_t);
let v1560 = g_variable(p_t, v1559, v1558);
let v1561 = v1560;
let v1562 = g_key("mut", v1561.m_code);
let v1563 = rt_lookup(p_t, v1562);
if (rt_eq(v1563, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v1565 = g_take(p_t);
let v1566 = v1565;
let v1567 = g_expression(p_t, 1n);
let v1568 = v1567;
g_same(p_t, v1561.m_kind, v1568.m_kind);
if (!rt_eq(v1566, "=")) {
let v1570 = rt_cut(v1566, 0n, 1n);
let v1571 = g_combine(p_t, v1570, v1561, v1568);
v1568 = v1571;
}
let v1572 = rt_concat(v1568.m_code, ";");
let v1573 = g_cat(v1561.m_code, " = ", v1572);
g_emit(p_t, v1573);
}
else {
let v1575 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v1468);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v1578 = rt_lookup(p_t, "scope");
let v1579 = v1578;
let v1580 = g_fresh(p_t);
let v1581 = v1580;
let v1582 = g_key("parent", v1581);
rt_put(p_t, v1582, v1579);
rt_put(p_t, "scope", v1581);
let v1583 = false;
while (true) {
let v1584 = g_peek(p_t);
if (!(!rt_eq(v1584, "}"))) break;
if (v1583) {
g_error(p_t, "unreachable statement");
}
let v1587 = g_statement(p_t);
v1583 = v1587;
}
let v1588 = g_take(p_t);
rt_put(p_t, "scope", v1579);
return v1583;
}
function g_body(p_t, p_name) {
let v1591 = g_key("body", p_name);
let v1592 = rt_lookup(p_t, v1591);
rt_put(p_t, "pos", v1592);
let v1593 = g_key("space", p_name);
let v1594 = rt_lookup(p_t, v1593);
rt_put(p_t, "currentSpace", v1594);
let v1595 = g_key("generic", p_name);
let v1596 = rt_lookup(p_t, v1595);
let v1597 = v1596;
if (!rt_eq(v1597, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v1597);
rt_put(p_t, "concrete", "Generic");
}
else {
let v1600 = g_key("substitution", p_name);
let v1601 = rt_lookup(p_t, v1600);
rt_put(p_t, "typeVar", v1601);
let v1602 = g_key("actual", p_name);
let v1603 = rt_lookup(p_t, v1602);
rt_put(p_t, "concrete", v1603);
}
let v1604 = g_key("fn", p_name);
let v1605 = rt_lookup(p_t, v1604);
let v1606 = v1605;
rt_put(p_t, "return", v1606);
let v1607 = g_fresh(p_t);
rt_put(p_t, "scope", v1607);
let v1608 = 0n;
let v1609 = g_key("param", p_name);
let v1610 = v1609;
let v1611 = g_key("header", p_name);
let v1612 = rt_lookup(p_t, v1611);
let v1613 = rt_concat(v1612, " {");
g_emit(p_t, v1613);
let v1614 = g_native(p_t);
if (v1614) {
g_emit(p_t, "size_t frame = rt_depth;");
}
while (true) {
let v1616 = rt_digits(v1608);
let v1617 = g_key(v1610, v1616);
let v1618 = rt_lookup(p_t, v1617);
if (!(!rt_eq(v1618, ""))) break;
let v1620 = rt_digits(v1608);
let v1621 = g_key(v1610, v1620);
let v1622 = rt_lookup(p_t, v1621);
let v1623 = v1622;
let v1624 = g_parameterKind(p_t, p_name, v1608);
let v1625 = v1624;
let v1626 = rt_concat("p_", v1623);
g_bind(p_t, v1623, v1625, v1626, false);
let v1627 = rt_concat("p_", v1623);
g_root(p_t, v1625, v1627);
let v1628 = rt_add(v1608, 1n);
v1608 = v1628;
}
let v1629 = g_native(p_t);
if (v1629) {
g_emit(p_t, "rt_collect();");
}
let v1631 = g_block(p_t);
let v1632 = v1631;
let v1633 = !rt_eq(v1606, "Unit");
if (v1633) {
v1633 = (!v1632); }
if (v1633) {
let v1635 = rt_concat("missing return in ", p_name);
g_error(p_t, v1635);
}
if ((!v1632)) {
g_restoreRoots(p_t, "frame");
}
g_emit(p_t, "}");
rt_put(p_t, "parsingTemplate", "");
}
function g_compile(p_file, p_mode, p_css) {
let v1639 = rt_dictionary();
let v1640 = v1639;
rt_put(v1640, "counter", "0");
let v1641 = rt_eq(p_mode, "--web");
let v1642 = rt_eq(p_mode, "--c");
if (!v1642) {
v1642 = rt_eq(p_mode, "--native"); }
let v1643 = v1642;
if (v1643) {
rt_put(v1640, "native", "yes");
}
if (v1641) {
rt_put(v1640, "web", "yes");
}
rt_put(v1640, "nextToken", "5");
let v1646 = rt_readText(p_file);
g_lex(v1640, p_file, v1646);
let v1647 = g_peek(v1640);
let v1648 = v1647;
let v1649 = !rt_eq(v1648, "");
if (v1649) {
v1649 = !rt_eq(v1648, "fn"); }
let v1650 = v1649;
if (v1650) {
v1650 = !rt_eq(v1648, "mod"); }
let v1651 = v1650;
if (v1651) {
v1651 = !rt_eq(v1648, "struct"); }
let v1652 = v1651;
if (v1652) {
v1652 = !rt_eq(v1648, "interface"); }
let v1653 = v1652;
if (v1653) {
v1653 = !rt_eq(v1648, "impl"); }
if (v1653) {
rt_put(v1640, "0", "fn");
rt_put(v1640, "1", "main");
rt_put(v1640, "2", "(");
rt_put(v1640, "3", ")");
rt_put(v1640, "4", "{");
let v1655 = rt_lookup(v1640, "nextToken");
let v1656 = v1655;
let v1657 = rt_number(v1656);
let v1658 = rt_sub(v1657, 1n);
let v1659 = rt_digits(v1658);
let v1660 = v1659;
rt_put(v1640, v1660, "}");
let v1661 = rt_concat("@", v1656);
let v1662 = rt_concat("@", v1660);
let v1663 = rt_lookup(v1640, v1662);
rt_put(v1640, v1661, v1663);
let v1664 = rt_number(v1656);
let v1665 = rt_add(v1664, 1n);
let v1666 = rt_digits(v1665);
rt_put(v1640, "nextToken", v1666);
rt_put(v1640, "pos", "0");
}
g_library(v1640);
let v1667 = g_scan(v1640, p_file, "", 0n, false);
let v1668 = v1667;
let v1669 = g_standardLibrary(v1640, v1668);
let v1670 = v1669;
let v1671 = rt_lookup(v1640, "fn:main");
let v1672 = !rt_eq(v1671, "Unit");
if (!v1672) {
let v1673 = rt_lookup(v1640, "params:main");
v1672 = !rt_eq(v1673, ""); }
if (v1672) {
g_error(v1640, "expected fn main()");
}
let v1675 = 0n;
let v1676 = rt_digits(v1670);
rt_put(v1640, "count", v1676);
while (true) {
let v1677 = rt_lookup(v1640, "count");
let v1678 = rt_number(v1677);
if (!((v1675<v1678))) break;
let v1680 = rt_digits(v1675);
let v1681 = g_key("function", v1680);
let v1682 = rt_lookup(v1640, v1681);
let v1683 = v1682;
g_body(v1640, v1683);
let v1684 = rt_add(v1675, 1n);
v1675 = v1684;
}
if (v1643) {
g_emit(v1640, "int main(int argc, char **argv) { rt_init(argc, argv); g_main(); return 0; }");
let v1686 = rt_lookup(v1640, "types");
let v1687 = rt_lookup(v1640, "prototypes");
let v1688 = rt_concat(v1686, v1687);
let v1689 = v1688;
let v1690 = rt_resource("selfhost/runtime.c");
let v1691 = v1690;
let v1692 = rt_lookup(v1640, "io");
if (rt_eq(v1692, "yes")) {
let v1694 = rt_resource("selfhost/io.c");
let v1695 = g_cat(v1691, "\n", v1694);
v1691 = v1695;
}
let v1696 = rt_finish(v1640);
let v1697 = rt_concat(v1689, v1696);
let v1698 = g_cat(v1691, "\n", v1697);
return v1698;
}
let v1699 = rt_resource("granlang/core.js");
let v1700 = rt_resource("selfhost/values.js");
let v1701 = g_cat(v1699, "\n", v1700);
let v1702 = v1701;
if (v1641) {
let v1704 = "";
if (!rt_eq(p_css, "")) {
let v1706 = rt_readText(p_css);
v1704 = v1706;
}
let v1707 = rt_lookup(v1640, "fn:update");
let v1708 = !rt_eq(v1707, "Unit");
if (!v1708) {
let v1709 = rt_lookup(v1640, "params:update");
v1708 = !rt_eq(v1709, "Str:Str:"); }
if (v1708) {
g_error(v1640, "web target requires fn update(action: String, value: String)");
}
let v1711 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v1712 = g_cat(v1711, v1704, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v1713 = v1712;
let v1714 = rt_resource("granlang/browser.js");
let v1715 = g_cat(v1702, "\n", v1714);
let v1716 = v1715;
let v1717 = g_cat(v1713, v1716, "\n");
let v1718 = rt_finish(v1640);
let v1719 = g_cat(v1717, v1718, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v1719;
}
g_emit(v1640, "reset(); g_main();");
let v1720 = rt_resource("selfhost/node.js");
let v1721 = v1720;
let v1722 = rt_lookup(v1640, "io");
if (rt_eq(v1722, "yes")) {
let v1724 = rt_resource("selfhost/io.js");
let v1725 = g_cat(v1721, "\n", v1724);
v1721 = v1725;
}
let v1726 = g_cat("\"use strict\";\n", v1702, "\n");
let v1727 = rt_finish(v1640);
let v1728 = rt_concat("\n", v1727);
let v1729 = g_cat(v1726, v1721, v1728);
return v1729;
}
function g_main() {
let v1732 = rt_argument(1n);
let v1733 = v1732;
if (rt_eq(v1733, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v1735 = rt_eq(v1733, "--help");
if (!v1735) {
v1735 = rt_eq(v1733, ""); }
if (v1735) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v1737 = !rt_eq(v1733, "build");
if (v1737) {
v1737 = !rt_eq(v1733, "check"); }
let v1738 = v1737;
if (v1738) {
v1738 = !rt_eq(v1733, "run"); }
if (v1738) {
rt_fail("expected build, check or run (use --help)");
}
let v1740 = "--js";
let v1741 = "";
let v1742 = "";
let v1743 = "";
let v1744 = 2n;
while (true) {
let v1745 = rt_argument(v1744);
if (!(!rt_eq(v1745, ""))) break;
let v1747 = rt_argument(v1744);
let v1748 = v1747;
let v1749 = rt_eq(v1748, "--web");
if (!v1749) {
v1749 = rt_eq(v1748, "--js"); }
let v1750 = v1749;
if (!v1750) {
v1750 = rt_eq(v1748, "--native"); }
let v1751 = v1750;
if (!v1751) {
v1751 = rt_eq(v1748, "--c"); }
if (v1751) {
v1740 = v1748;
}
else {
if (rt_eq(v1748, "-o")) {
let v1754 = rt_add(v1744, 1n);
v1744 = v1754;
let v1755 = rt_argument(v1744);
v1742 = v1755;
if (rt_eq(v1742, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v1748, "--css")) {
let v1758 = rt_add(v1744, 1n);
v1744 = v1758;
let v1759 = rt_argument(v1744);
v1743 = v1759;
if (rt_eq(v1743, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v1761 = rt_eq(v1741, "");
if (v1761) {
let v1762 = rt_byteAt(v1748, 0n);
v1761 = (v1762!=45n); }
if (v1761) {
v1741 = v1748;
}
else {
let v1765 = rt_concat("unexpected argument ", v1748);
rt_fail(v1765);
}
}
}
}
let v1766 = rt_add(v1744, 1n);
v1744 = v1766;
}
if (rt_eq(v1741, "")) {
rt_fail("missing source path");
}
let v1768 = !rt_eq(v1743, "");
if (v1768) {
v1768 = !rt_eq(v1740, "--web"); }
if (v1768) {
rt_fail("--css needs --web");
}
let v1770 = rt_eq(v1733, "build");
if (v1770) {
v1770 = rt_eq(v1742, ""); }
if (v1770) {
rt_fail("build requires -o OUTPUT");
}
let v1772 = !rt_eq(v1733, "build");
if (v1772) {
v1772 = !rt_eq(v1742, ""); }
if (v1772) {
rt_fail("-o requires build");
}
let v1774 = rt_eq(v1733, "run");
if (v1774) {
v1774 = !rt_eq(v1740, "--js"); }
if (v1774) {
rt_fail("run uses JS, use build for other targets");
}
let v1776 = g_compile(v1741, v1740, v1743);
let v1777 = v1776;
if (rt_eq(v1733, "check")) {
return;
}
if (rt_eq(v1733, "run")) {
rt_executeJS(v1777);
return;
}
if (rt_eq(v1740, "--native")) {
rt_linkNative(v1742, v1777);
}
else {
rt_saveText(v1742, v1777);
}
}
reset(); g_main();
