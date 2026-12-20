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
function child(program, args, input) {
    const result = spawnSync(program, args, {input, stdio:["pipe","inherit","inherit"]});
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
function rt_executeJS(code) { child(process.execPath, ["-"], code); }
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
let v216 = rt_digits(v45);
let v217 = rt_cut(p_source, v59, v53);
rt_put(p_t, v216, v217);
let v218 = rt_digits(v45);
let v219 = rt_concat("@", v218);
rt_put(p_t, v219, v76);
let v220 = rt_add(v45, 1n);
v45 = v220;
}
}
}
}
let v221 = rt_digits(v45);
let v222 = rt_concat("@", v221);
let v223 = rt_sub(v53, v52);
let v224 = rt_add(v223, 1n);
let v225 = g_location(p_file, v51, v224);
rt_put(p_t, v222, v225);
let v226 = rt_digits(v50);
rt_put(p_t, "pos", v226);
let v227 = rt_add(v45, 1n);
let v228 = rt_digits(v227);
rt_put(p_t, "nextToken", v228);
}
function g_peek(p_t) {
let v231 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v231, "")) {
return "=";
}
let v233 = rt_lookup(p_t, "pos");
let v234 = rt_lookup(p_t, v233);
return v234;
}
function g_errorAt(p_t, p_token, p_message) {
let v237 = rt_concat("@", p_token);
let v238 = rt_lookup(p_t, v237);
let v239 = v238;
let v240 = rt_lookup(p_t, p_token);
let v241 = v240;
if (rt_eq(v241, "")) {
v241 = "end of file";
}
let v243 = g_cat(v239, ": ", p_message);
let v244 = g_cat(v243, ", found ", v241);
rt_fail(v244);
}
function g_error(p_t, p_message) {
let v247 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v247, "")) {
let v249 = rt_lookup(p_t, "pendingEquals");
let v250 = g_cat(v249, ": ", p_message);
rt_fail(v250);
}
let v251 = rt_lookup(p_t, "pos");
g_errorAt(p_t, v251, p_message);
}
function g_take(p_t) {
let v254 = rt_lookup(p_t, "pendingEquals");
if (!rt_eq(v254, "")) {
rt_put(p_t, "pendingEquals", "");
return "=";
}
let v256 = g_peek(p_t);
let v257 = v256;
if (rt_eq(v257, "")) {
g_error(p_t, "unexpected end of file");
}
let v259 = rt_lookup(p_t, "pos");
let v260 = rt_number(v259);
let v261 = rt_add(v260, 1n);
let v262 = rt_digits(v261);
rt_put(p_t, "pos", v262);
return v257;
}
function g_accept(p_t, p_word) {
let v265 = g_peek(p_t);
if (rt_eq(v265, p_word)) {
let v267 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v270 = g_accept(p_t, p_word);
if ((!v270)) {
let v272 = rt_concat("expected ", p_word);
g_error(p_t, v272);
}
}
function g_identifier(p_t) {
let v275 = g_peek(p_t);
let v276 = v275;
let v277 = rt_byteAt(v276, 0n);
let v278 = g_letter(v277);
let v279 = (!v278);
if (!v279) {
v279 = rt_eq(v276, "true"); }
let v280 = v279;
if (!v280) {
v280 = rt_eq(v276, "false"); }
let v281 = v280;
if (!v281) {
v281 = rt_eq(v276, "if"); }
let v282 = v281;
if (!v282) {
v282 = rt_eq(v276, "while"); }
let v283 = v282;
if (!v283) {
v283 = rt_eq(v276, "else"); }
let v284 = v283;
if (!v284) {
v284 = rt_eq(v276, "let"); }
let v285 = v284;
if (!v285) {
v285 = rt_eq(v276, "var"); }
let v286 = v285;
if (!v286) {
v286 = rt_eq(v276, "return"); }
let v287 = v286;
if (!v287) {
v287 = rt_eq(v276, "struct"); }
let v288 = v287;
if (!v288) {
v288 = rt_eq(v276, "fn"); }
let v289 = v288;
if (!v289) {
v289 = rt_eq(v276, "match"); }
if (v289) {
g_error(p_t, "expected identifier");
}
let v291 = g_take(p_t);
return v291;
}
function g_scalarInt(p_k) {
let v294 = rt_eq(p_k, "Int");
if (!v294) {
v294 = rt_eq(p_k, "UInt"); }
let v295 = v294;
if (!v295) {
v295 = rt_eq(p_k, "Byte"); }
return v295;
}
function g_floating(p_k) {
let v298 = rt_eq(p_k, "F32");
if (!v298) {
v298 = rt_eq(p_k, "F64"); }
return v298;
}
function g_closeType(p_t) {
let v301 = g_peek(p_t);
if (rt_eq(v301, ">=")) {
let v303 = rt_lookup(p_t, "pos");
let v304 = rt_concat("@", v303);
let v305 = rt_lookup(p_t, v304);
let v306 = v305;
let v307 = g_take(p_t);
rt_put(p_t, "pendingEquals", v306);
}
else {
g_requireToken(p_t, ">");
}
}
function g_kindOf(p_t) {
let v311 = g_identifier(p_t);
let v312 = v311;
let v313 = rt_lookup(p_t, "typeVar");
if (rt_eq(v312, v313)) {
let v315 = rt_lookup(p_t, "concrete");
return v315;
}
let v316 = rt_eq(v312, "String");
if (!v316) {
v316 = rt_eq(v312, "Text"); }
if (v316) {
return "Str";
}
if (rt_eq(v312, "Float")) {
return "F64";
}
let v319 = g_floating(v312);
if (v319) {
return v312;
}
if (rt_eq(v312, "Result")) {
g_requireToken(p_t, "<");
let v322 = g_kindOf(p_t);
let v323 = v322;
let v324 = rt_eq(v323, "Generic");
if (!v324) {
let v325 = g_key("payload", v323);
let v326 = rt_lookup(p_t, v325);
v324 = !rt_eq(v326, ""); }
if (v324) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v328 = g_kindOf(p_t);
g_same(p_t, "Str", v328);
g_closeType(p_t);
let v329 = rt_concat("Res_", v323);
let v330 = v329;
let v331 = g_key("payload", v330);
let v332 = rt_lookup(p_t, v331);
if (rt_eq(v332, "")) {
let v334 = g_key("payload", v330);
rt_put(p_t, v334, v323);
let v335 = g_native(p_t);
if (v335) {
let v337 = g_typename(v323);
let v338 = g_cat("typedef struct { Bool ok; ", v337, " val; Str err; } ");
let v339 = v338;
let v340 = g_typename(v330);
let v341 = rt_concat(v340, ";");
let v342 = rt_concat(v339, v341);
g_declareType(p_t, v342);
let v343 = g_traceField(v323, "val");
let v344 = v343;
let v345 = g_cat("if (v->ok) { ", v344, "} else { rt_trace_Str(&v->err); }");
g_tracer(p_t, v330, v345);
}
}
return v330;
}
if (rt_eq(v312, "List")) {
g_requireToken(p_t, "<");
g_requireToken(p_t, "Int");
g_closeType(p_t);
return "Ints";
}
let v347 = g_scalarInt(v312);
let v348 = (!v347);
if (v348) {
v348 = !rt_eq(v312, "Bool"); }
let v349 = v348;
if (v349) {
v349 = !rt_eq(v312, "Str"); }
let v350 = v349;
if (v350) {
v350 = !rt_eq(v312, "Table"); }
let v351 = v350;
if (v351) {
let v352 = g_key("struct", v312);
let v353 = rt_lookup(p_t, v352);
v351 = rt_eq(v353, ""); }
if (v351) {
let v355 = rt_concat("unknown type ", v312);
g_error(p_t, v355);
}
return v312;
}
function g_parsingTemplate(p_t) {
let v358 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v358, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v361 = g_parsingTemplate(p_t);
let v362 = v361;
if (v362) {
let v363 = rt_eq(p_expected, "Generic");
if (!v363) {
v363 = rt_eq(p_actual, "Generic"); }
v362 = v363; }
if (v362) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v366 = rt_concat("expected ", p_expected);
let v367 = g_cat(v366, ", got ", p_actual);
g_error(p_t, v367);
}
}
function g_native(p_t) {
let v370 = rt_lookup(p_t, "native");
return rt_eq(v370, "yes");
}
function g_typename(p_k) {
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v374 = g_scalarInt(p_k);
let v375 = v374;
if (!v375) {
let v376 = g_floating(p_k);
v375 = v376; }
let v377 = v375;
if (!v377) {
v377 = rt_eq(p_k, "Ints"); }
let v378 = v377;
if (!v378) {
v378 = rt_eq(p_k, "Bool"); }
let v379 = v378;
if (!v379) {
v379 = rt_eq(p_k, "Str"); }
let v380 = v379;
if (!v380) {
v380 = rt_eq(p_k, "Table"); }
if (v380) {
return p_k;
}
let v382 = rt_concat("R_", p_k);
return v382;
}
function g_declaration(p_t, p_k, p_id) {
let v385 = g_native(p_t);
if (v385) {
let v387 = g_typename(p_k);
let v388 = g_cat(v387, " ", p_id);
return v388;
}
let v389 = rt_concat("let ", p_id);
return v389;
}
function g_emit(p_t, p_line) {
let v392 = g_parsingTemplate(p_t);
if ((!v392)) {
let v394 = rt_concat(p_line, "\n");
rt_pushText(p_t, v394);
}
}
function g_managed(p_k) {
let v397 = !rt_eq(p_k, "Unit");
if (v397) {
let v398 = g_scalarInt(p_k);
v397 = (!v398); }
let v399 = v397;
if (v399) {
let v400 = g_floating(p_k);
v399 = (!v400); }
let v401 = v399;
if (v401) {
v401 = !rt_eq(p_k, "Bool"); }
return v401;
}
function g_traceField(p_k, p_field) {
let v404 = g_managed(p_k);
if ((!v404)) {
return "";
}
let v406 = g_typename(p_k);
let v407 = g_cat("rt_trace_", v406, "(&v->");
let v408 = g_cat(v407, p_field, "); ");
return v408;
}
function g_tracer(p_t, p_k, p_fields) {
let v411 = g_typename(p_k);
let v412 = v411;
let v413 = g_cat("static void rt_trace_", v412, "(void *p) { ");
let v414 = v413;
let v415 = g_cat(v414, v412, " *v = p; (void)v; ");
let v416 = g_cat(v415, p_fields, "}");
g_declareType(p_t, v416);
}
function g_root(p_t, p_k, p_id) {
let v419 = g_native(p_t);
let v420 = v419;
if (v420) {
let v421 = g_managed(p_k);
v420 = v421; }
if (v420) {
let v423 = g_cat("rt_root(&", p_id, ", rt_trace_");
let v424 = g_typename(p_k);
let v425 = g_cat(v423, v424, ");");
g_emit(p_t, v425);
}
}
function g_saveRoots(p_t) {
let v428 = g_native(p_t);
if ((!v428)) {
return "";
}
let v430 = g_fresh(p_t);
let v431 = v430;
let v432 = g_cat("size_t ", v431, " = rt_checkpoint();");
g_emit(p_t, v432);
return v431;
}
function g_restoreRoots(p_t, p_id) {
let v435 = g_native(p_t);
if (v435) {
let v437 = g_cat("rt_depth = ", p_id, ";");
g_emit(p_t, v437);
}
}
function g_declareType(p_t, p_definition) {
let v440 = rt_lookup(p_t, "types");
let v441 = g_cat(v440, p_definition, "\n");
rt_put(p_t, "types", v441);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v444 = g_key("fn", p_name);
let v445 = rt_lookup(p_t, v444);
if (!rt_eq(v445, "")) {
let v447 = rt_concat("duplicate function ", p_name);
g_error(p_t, v447);
}
let v448 = g_key("fn", p_name);
rt_put(p_t, v448, p_result);
let v449 = g_key("params", p_name);
rt_put(p_t, v449, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v452 = g_key("builtin", p_name);
rt_put(p_t, v452, "yes");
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
g_builtin(p_t, "fail", "Unit", "Str:");
let v455 = rt_lookup(p_t, "web");
if (rt_eq(v455, "yes")) {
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
g_builtin(p_t, "readText", "Str", "Str:");
g_builtin(p_t, "saveText", "Unit", "Str:Str:");
g_builtin(p_t, "argument", "Str", "Int:");
g_builtin(p_t, "resource", "Str", "Str:");
g_builtin(p_t, "linkNative", "Unit", "Str:Str:");
g_builtin(p_t, "executeJS", "Unit", "Str:");
}
}
function g_record(p_t) {
let v460 = g_identifier(p_t);
let v461 = v460;
let v462 = rt_eq(v461, "Generic");
if (!v462) {
v462 = rt_eq(v461, "Result"); }
let v463 = v462;
if (!v463) {
v463 = rt_eq(v461, "Ok"); }
let v464 = v463;
if (!v464) {
v464 = rt_eq(v461, "Err"); }
let v465 = v464;
if (!v465) {
let v466 = rt_bytes(v461);
let v467 = (v466>=4n);
if (v467) {
let v468 = rt_cut(v461, 0n, 4n);
v467 = rt_eq(v468, "Res_"); }
v465 = v467; }
let v469 = v465;
if (!v469) {
let v470 = g_floating(v461);
v469 = v470; }
let v471 = v469;
if (!v471) {
v471 = rt_eq(v461, "Float"); }
let v472 = v471;
if (!v472) {
let v473 = g_scalarInt(v461);
v472 = v473; }
let v474 = v472;
if (!v474) {
v474 = rt_eq(v461, "Ints"); }
let v475 = v474;
if (!v475) {
v475 = rt_eq(v461, "List"); }
let v476 = v475;
if (!v476) {
v476 = rt_eq(v461, "Str"); }
let v477 = v476;
if (!v477) {
v477 = rt_eq(v461, "Bool"); }
let v478 = v477;
if (!v478) {
v478 = rt_eq(v461, "Table"); }
let v479 = v478;
if (!v479) {
v479 = rt_eq(v461, "Text"); }
let v480 = v479;
if (!v480) {
v480 = rt_eq(v461, "String"); }
let v481 = v480;
if (!v481) {
v481 = rt_eq(v461, "Unit"); }
if (v481) {
g_error(p_t, "reserved type name");
}
g_requireToken(p_t, "{");
let v483 = "";
let v484 = "";
let v485 = "";
let v486 = "";
let v487 = true;
while (true) {
let v488 = v487;
if (v488) {
let v489 = g_peek(p_t);
v488 = !rt_eq(v489, "}"); }
if (!(v488)) break;
let v491 = g_identifier(p_t);
let v492 = v491;
g_requireToken(p_t, ":");
let v493 = g_kindOf(p_t);
let v494 = v493;
let v495 = g_key("field", v461);
let v496 = g_key(v495, v492);
let v497 = v496;
let v498 = rt_lookup(p_t, v497);
if (!rt_eq(v498, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v497, v494);
let v500 = g_cat(v483, v494, ":");
v483 = v500;
let v501 = rt_concat("m_", v492);
let v502 = g_declaration(p_t, v494, v501);
let v503 = g_cat(v484, v502, "; ");
v484 = v503;
let v504 = g_native(p_t);
if (v504) {
let v506 = rt_concat("m_", v492);
let v507 = g_traceField(v494, v506);
let v508 = rt_concat(v485, v507);
v485 = v508;
}
if (!rt_eq(v486, "")) {
let v510 = rt_concat(v486, ",");
v486 = v510;
}
let v511 = g_cat(v486, "m_", v492);
v486 = v511;
let v512 = g_accept(p_t, ",");
v487 = v512;
}
g_requireToken(p_t, "}");
if (rt_eq(v483, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v461, v461, v483);
let v514 = g_key("struct", v461);
rt_put(p_t, v514, "yes");
let v515 = g_native(p_t);
if (v515) {
let v517 = g_cat("typedef struct { ", v484, "} R_");
let v518 = g_cat(v517, v461, ";");
g_declareType(p_t, v518);
g_tracer(p_t, v461, v485);
}
else {
let v520 = g_cat("function g_", v461, "(");
let v521 = g_cat("){return {", v486, "};}");
let v522 = g_cat(v520, v486, v521);
g_emit(p_t, v522);
}
}
function g_signature(p_t, p_name) {
let v525 = g_key("fn", p_name);
let v526 = rt_lookup(p_t, v525);
if (!rt_eq(v526, "")) {
let v528 = rt_concat("duplicate function ", p_name);
g_error(p_t, v528);
}
g_requireToken(p_t, "(");
let v529 = "";
let v530 = "";
let v531 = 0n;
let v532 = g_accept(p_t, ")");
if ((!v532)) {
let v534 = true;
while (true) {
if (!(v534)) break;
let v536 = g_identifier(p_t);
let v537 = v536;
let v538 = g_key("parameter", p_name);
let v539 = g_key(v538, v537);
let v540 = v539;
let v541 = rt_lookup(p_t, v540);
if (!rt_eq(v541, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v543 = g_kindOf(p_t);
let v544 = v543;
rt_put(p_t, v540, v544);
let v545 = g_key("param", p_name);
let v546 = rt_digits(v531);
let v547 = g_key(v545, v546);
rt_put(p_t, v547, v537);
let v548 = rt_add(v531, 1n);
v531 = v548;
let v549 = g_cat(v529, v544, ":");
v529 = v549;
if (!rt_eq(v530, "")) {
let v551 = rt_concat(v530, ", ");
v530 = v551;
}
let v552 = g_native(p_t);
if (v552) {
let v554 = g_typename(v544);
let v555 = g_cat(v530, v554, " ");
v530 = v555;
}
let v556 = g_cat(v530, "p_", v537);
v530 = v556;
let v557 = g_accept(p_t, ",");
v534 = v557;
}
g_requireToken(p_t, ")");
}
let v558 = "Unit";
let v559 = g_accept(p_t, "->");
if (v559) {
let v561 = g_kindOf(p_t);
v558 = v561;
}
g_registerFn(p_t, p_name, v558, v529);
let v562 = g_key("arity", p_name);
let v563 = rt_digits(v531);
rt_put(p_t, v562, v563);
let v564 = "function";
let v565 = g_native(p_t);
if (v565) {
let v567 = g_typename(v558);
v564 = v567;
if (rt_eq(v530, "")) {
v530 = "void";
}
}
let v569 = g_key("symbol", p_name);
let v570 = rt_lookup(p_t, v569);
let v571 = g_cat(v564, " ", v570);
let v572 = rt_concat(v530, ")");
let v573 = g_cat(v571, "(", v572);
return v573;
}
function g_sibling(p_file, p_name) {
let v576 = rt_bytes(p_file);
let v577 = v576;
while (true) {
let v578 = (v577>0n);
if (v578) {
let v579 = rt_sub(v577, 1n);
let v580 = rt_byteAt(p_file, v579);
v578 = (v580!=47n); }
let v581 = v578;
if (v581) {
let v582 = rt_sub(v577, 1n);
let v583 = rt_byteAt(p_file, v582);
v581 = (v583!=92n); }
if (!(v581)) break;
let v585 = rt_sub(v577, 1n);
v577 = v585;
}
let v586 = rt_cut(p_file, 0n, v577);
let v587 = g_cat(v586, p_name, ".gran");
return v587;
}
function g_interfaceDecl(p_t) {
let v590 = g_identifier(p_t);
let v591 = v590;
let v592 = g_key("interface", v591);
let v593 = v592;
let v594 = rt_lookup(p_t, v593);
if (!rt_eq(v594, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v596 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v597 = g_accept(p_t, "}");
if (!((!v597))) break;
g_requireToken(p_t, "fn");
let v599 = g_identifier(p_t);
let v600 = v599;
let v601 = g_key(v593, v600);
let v602 = v601;
let v603 = g_signature(p_t, v602);
let v604 = g_key("param", v602);
let v605 = g_key(v604, "0");
let v606 = rt_lookup(p_t, v605);
let v607 = !rt_eq(v606, "self");
if (!v607) {
let v608 = g_key("parameter", v602);
let v609 = g_key(v608, "self");
let v610 = rt_lookup(p_t, v609);
v607 = !rt_eq(v610, "Generic"); }
if (v607) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v612 = rt_digits(v596);
let v613 = g_key(v593, v612);
rt_put(p_t, v613, v600);
let v614 = rt_add(v596, 1n);
v596 = v614;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v596==0n)) {
g_error(p_t, "empty interface");
}
let v616 = rt_digits(v596);
rt_put(p_t, v593, v616);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v622 = g_key("param", p_name);
let v623 = rt_digits(p_i);
let v624 = g_key(v622, v623);
let v625 = rt_lookup(p_t, v624);
let v626 = v625;
let v627 = g_key("parameter", p_name);
let v628 = g_key(v627, v626);
let v629 = rt_lookup(p_t, v628);
return v629;
}
function g_implementation(p_t, p_file, p_index) {
let v632 = g_identifier(p_t);
let v633 = v632;
let v634 = g_key("interface", v633);
let v635 = v634;
let v636 = rt_lookup(p_t, v635);
if (rt_eq(v636, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v638 = g_identifier(p_t);
let v639 = v638;
let v640 = g_key("struct", v639);
let v641 = rt_lookup(p_t, v640);
if (rt_eq(v641, "")) {
g_error(p_t, "impl requires a record");
}
let v643 = g_key("impl", v633);
let v644 = g_key(v643, v639);
let v645 = v644;
let v646 = rt_lookup(p_t, v645);
if (!rt_eq(v646, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v648 = rt_concat(v639, "::");
let v649 = v648;
g_requireToken(p_t, "{");
let v650 = g_scan(p_t, p_file, v649, p_index, true);
let v651 = v650;
g_requireToken(p_t, "}");
let v652 = rt_lookup(p_t, v635);
let v653 = rt_number(v652);
let v654 = v653;
let v655 = rt_sub(v651, p_index);
if ((v655!=v654)) {
g_error(p_t, "wrong method count");
}
let v657 = rt_dictionary();
let v658 = v657;
let v659 = p_index;
while (true) {
if (!((v659<v651))) break;
let v661 = rt_digits(v659);
let v662 = g_key("function", v661);
let v663 = rt_lookup(p_t, v662);
let v664 = v663;
rt_put(v658, v664, "yes");
let v665 = rt_add(v659, 1n);
v659 = v665;
}
let v666 = 0n;
while (true) {
if (!((v666<v654))) break;
let v668 = rt_digits(v666);
let v669 = g_key(v635, v668);
let v670 = rt_lookup(p_t, v669);
let v671 = v670;
let v672 = g_key(v635, v671);
let v673 = v672;
let v674 = rt_concat(v649, v671);
let v675 = v674;
let v676 = rt_lookup(v658, v675);
if (rt_eq(v676, "")) {
let v678 = rt_concat("missing interface method ", v675);
g_error(p_t, v678);
}
let v679 = g_key("generic", v675);
let v680 = rt_lookup(p_t, v679);
if (!rt_eq(v680, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v682 = g_key("arity", v673);
let v683 = rt_lookup(p_t, v682);
let v684 = v683;
let v685 = g_key("arity", v675);
let v686 = rt_lookup(p_t, v685);
if (!rt_eq(v686, v684)) {
let v688 = rt_concat("wrong parameter count for ", v675);
g_error(p_t, v688);
}
let v689 = 0n;
while (true) {
let v690 = rt_number(v684);
if (!((v689<v690))) break;
let v692 = g_parameterKind(p_t, v673, v689);
let v693 = g_concreteSelf(v692, v639);
let v694 = g_parameterKind(p_t, v675, v689);
g_same(p_t, v693, v694);
let v695 = rt_add(v689, 1n);
v689 = v695;
}
let v696 = g_key("fn", v673);
let v697 = rt_lookup(p_t, v696);
let v698 = g_concreteSelf(v697, v639);
let v699 = g_key("fn", v675);
let v700 = rt_lookup(p_t, v699);
g_same(p_t, v698, v700);
let v701 = rt_add(v666, 1n);
v666 = v701;
}
rt_put(p_t, v645, "yes");
return v651;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v704 = p_index;
while (true) {
let v705 = g_peek(p_t);
let v706 = !rt_eq(v705, "");
if (v706) {
let v707 = p_inlineBody;
if (v707) {
let v708 = g_peek(p_t);
v707 = rt_eq(v708, "}"); }
v706 = (!v707); }
if (!(v706)) break;
let v710 = rt_eq(p_space, "");
if (v710) {
let v711 = g_accept(p_t, "interface");
v710 = v711; }
if (v710) {
g_interfaceDecl(p_t);
}
else {
let v713 = rt_eq(p_space, "");
if (v713) {
let v714 = g_accept(p_t, "impl");
v713 = v714; }
if (v713) {
let v716 = g_implementation(p_t, p_file, v704);
v704 = v716;
}
else {
let v717 = g_accept(p_t, "mod");
if (v717) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v720 = g_identifier(p_t);
let v721 = v720;
let v722 = g_key("module", v721);
let v723 = rt_lookup(p_t, v722);
if (!rt_eq(v723, "")) {
g_error(p_t, "duplicate module");
}
let v725 = g_key("module", v721);
rt_put(p_t, v725, "yes");
let v726 = rt_concat(v721, "::");
let v727 = v726;
let v728 = g_accept(p_t, ";");
if (v728) {
let v730 = rt_lookup(p_t, "pos");
let v731 = v730;
let v732 = g_sibling(p_file, v721);
let v733 = v732;
if (rt_eq(p_file, v733)) {
g_error(p_t, "cannot import current file");
}
let v735 = rt_readText(v733);
g_lex(p_t, v733, v735);
let v736 = g_scan(p_t, v733, v727, v704, false);
v704 = v736;
rt_put(p_t, "pos", v731);
}
else {
g_requireToken(p_t, "{");
let v738 = g_scan(p_t, p_file, v727, v704, true);
v704 = v738;
g_requireToken(p_t, "}");
}
}
else {
let v739 = g_accept(p_t, "struct");
if (v739) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
g_requireToken(p_t, "fn");
let v743 = g_identifier(p_t);
let v744 = rt_concat(p_space, v743);
let v745 = v744;
let v746 = rt_eq(v745, "print");
if (!v746) {
v746 = rt_eq(v745, "Ok"); }
let v747 = v746;
if (!v747) {
v747 = rt_eq(v745, "Err"); }
if (v747) {
g_error(p_t, "reserved function name");
}
let v749 = rt_digits(v704);
let v750 = rt_concat("module_fn_", v749);
let v751 = v750;
if (rt_eq(p_space, "")) {
let v753 = rt_concat("g_", v745);
v751 = v753;
}
let v754 = g_key("symbol", v745);
rt_put(p_t, v754, v751);
let v755 = g_key("space", v745);
rt_put(p_t, v755, p_space);
let v756 = g_accept(p_t, "<");
let v757 = v756;
if (v757) {
let v759 = g_identifier(p_t);
let v760 = v759;
rt_put(p_t, "typeVar", v760);
rt_put(p_t, "concrete", "Generic");
let v761 = g_key("generic", v745);
rt_put(p_t, v761, v760);
let v762 = g_accept(p_t, ":");
if (v762) {
let v764 = g_identifier(p_t);
let v765 = v764;
let v766 = g_key("interface", v765);
let v767 = rt_lookup(p_t, v766);
if (rt_eq(v767, "")) {
g_error(p_t, "unknown interface bound");
}
let v769 = g_key("constraint", v745);
rt_put(p_t, v769, v765);
}
g_requireToken(p_t, ">");
let v770 = g_key("template", v745);
let v771 = rt_lookup(p_t, "pos");
rt_put(p_t, v770, v771);
}
let v772 = g_signature(p_t, v745);
let v773 = v772;
rt_put(p_t, "typeVar", "");
if (v757) {
let v775 = g_key("param", v745);
let v776 = g_key(v775, "0");
let v777 = rt_lookup(p_t, v776);
let v778 = v777;
let v779 = g_key("parameter", v745);
let v780 = g_key(v779, v778);
let v781 = rt_lookup(p_t, v780);
if (!rt_eq(v781, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v783 = rt_digits(v704);
let v784 = g_key("function", v783);
rt_put(p_t, v784, v745);
let v785 = g_key("header", v745);
rt_put(p_t, v785, v773);
let v786 = g_key("body", v745);
let v787 = rt_lookup(p_t, "pos");
rt_put(p_t, v786, v787);
let v788 = g_native(p_t);
let v789 = v788;
if (v789) {
v789 = (!v757); }
if (v789) {
let v791 = rt_lookup(p_t, "prototypes");
let v792 = g_cat(v791, v773, ";\n");
rt_put(p_t, "prototypes", v792);
}
let v793 = rt_add(v704, 1n);
v704 = v793;
g_requireToken(p_t, "{");
let v794 = 1n;
while (true) {
if (!((v794>0n))) break;
let v796 = g_take(p_t);
let v797 = v796;
if (rt_eq(v797, "{")) {
let v799 = rt_add(v794, 1n);
v794 = v799;
}
if (rt_eq(v797, "}")) {
let v801 = rt_sub(v794, 1n);
v794 = v801;
}
}
}
}
}
}
}
return v704;
}
function g_fresh(p_t) {
let v804 = rt_lookup(p_t, "counter");
let v805 = rt_number(v804);
let v806 = rt_add(v805, 1n);
let v807 = rt_digits(v806);
let v808 = v807;
rt_put(p_t, "counter", v808);
let v809 = rt_concat("v", v808);
return v809;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v812 = rt_lookup(p_t, "scope");
let v813 = g_key(v812, p_name);
let v814 = v813;
let v815 = rt_lookup(p_t, v814);
if (!rt_eq(v815, "")) {
let v817 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v817);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v814, p_code);
let v819 = g_key("kind", p_code);
rt_put(p_t, v819, p_k);
if (p_mutable) {
let v821 = g_key("mut", p_code);
rt_put(p_t, v821, "yes");
}
}
function g_variable(p_t, p_name, p_token) {
let v824 = rt_lookup(p_t, "scope");
let v825 = v824;
while (true) {
if (!(!rt_eq(v825, ""))) break;
let v827 = g_key(v825, p_name);
let v828 = rt_lookup(p_t, v827);
let v829 = v828;
if (!rt_eq(v829, "")) {
let v831 = g_key("kind", v829);
let v832 = rt_lookup(p_t, v831);
let v833 = g_Expr(v832, v829);
return v833;
}
let v834 = g_key("parent", v825);
let v835 = rt_lookup(p_t, v834);
v825 = v835;
}
let v836 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v836);
let v837 = g_Expr("Unit", "");
return v837;
}
function g_storeTemp(p_t, p_k, p_code) {
if (rt_eq(p_k, "Unit")) {
let v841 = rt_concat(p_code, ";");
g_emit(p_t, v841);
let v842 = g_Expr("Unit", "");
return v842;
}
let v843 = g_fresh(p_t);
let v844 = v843;
let v845 = g_declaration(p_t, p_k, v844);
let v846 = rt_concat(p_code, ";");
let v847 = g_cat(v845, " = ", v846);
g_emit(p_t, v847);
g_root(p_t, p_k, v844);
let v848 = g_Expr(p_k, v844);
return v848;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v851 = g_native(p_t);
if (v851) {
let v853 = g_typename(p_k);
let v854 = g_cat("(", v853, "){");
let v855 = v854;
if (p_ok) {
let v857 = rt_concat(v855, ".ok=true,.val=");
let v858 = g_cat(v857, p_value, "}");
return v858;
}
let v859 = rt_concat(v855, ".ok=false,.err=");
let v860 = g_cat(v859, p_value, "}");
return v860;
}
if (p_ok) {
let v862 = g_cat("({ok:true,val:", p_value, "})");
return v862;
}
let v863 = g_cat("({ok:false,err:", p_value, "})");
return v863;
}
function g_specialize(p_t, p_name, p_k) {
let v866 = g_key("generic", p_name);
let v867 = rt_lookup(p_t, v866);
let v868 = v867;
if (rt_eq(v868, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v871 = g_key("constraint", p_name);
let v872 = rt_lookup(p_t, v871);
let v873 = v872;
let v874 = !rt_eq(v873, "");
if (v874) {
let v875 = g_key("impl", v873);
let v876 = g_key(v875, p_k);
let v877 = rt_lookup(p_t, v876);
v874 = rt_eq(v877, ""); }
if (v874) {
let v879 = g_cat(p_k, " does not implement ", v873);
g_error(p_t, v879);
}
let v880 = g_key(p_name, p_k);
let v881 = v880;
let v882 = g_key("fn", v881);
let v883 = rt_lookup(p_t, v882);
if (!rt_eq(v883, "")) {
return v881;
}
let v885 = rt_lookup(p_t, "count");
let v886 = v885;
let v887 = rt_lookup(p_t, "pos");
let v888 = v887;
let v889 = rt_lookup(p_t, "typeVar");
let v890 = v889;
let v891 = rt_lookup(p_t, "concrete");
let v892 = v891;
rt_put(p_t, "typeVar", v868);
rt_put(p_t, "concrete", p_k);
let v893 = g_key("template", p_name);
let v894 = rt_lookup(p_t, v893);
rt_put(p_t, "pos", v894);
let v895 = g_key("symbol", v881);
let v896 = rt_concat("instance_", v886);
rt_put(p_t, v895, v896);
let v897 = g_signature(p_t, v881);
let v898 = v897;
let v899 = g_key("function", v886);
rt_put(p_t, v899, v881);
let v900 = g_key("header", v881);
rt_put(p_t, v900, v898);
let v901 = g_key("body", v881);
let v902 = rt_lookup(p_t, "pos");
rt_put(p_t, v901, v902);
let v903 = g_key("space", v881);
let v904 = g_key("space", p_name);
let v905 = rt_lookup(p_t, v904);
rt_put(p_t, v903, v905);
let v906 = g_key("substitution", v881);
rt_put(p_t, v906, v868);
let v907 = g_key("actual", v881);
rt_put(p_t, v907, p_k);
let v908 = rt_number(v886);
let v909 = rt_add(v908, 1n);
let v910 = rt_digits(v909);
rt_put(p_t, "count", v910);
let v911 = g_native(p_t);
if (v911) {
let v913 = rt_lookup(p_t, "prototypes");
let v914 = g_cat(v913, v898, ";\n");
rt_put(p_t, "prototypes", v914);
}
rt_put(p_t, "typeVar", v890);
rt_put(p_t, "concrete", v892);
rt_put(p_t, "pos", v888);
return v881;
}
function g_showTypes(p_types) {
let v917 = rt_dictionary();
let v918 = v917;
let v919 = 0n;
let v920 = 0n;
while (true) {
let v921 = rt_bytes(p_types);
if (!((v920<v921))) break;
let v923 = rt_byteAt(p_types, v920);
if ((v923==58n)) {
if ((v919!=0n)) {
rt_pushText(v918, ", ");
}
let v926 = rt_cut(p_types, v919, v920);
rt_pushText(v918, v926);
let v927 = rt_add(v920, 1n);
v919 = v927;
}
let v928 = rt_add(v920, 1n);
v920 = v928;
}
let v929 = rt_finish(v918);
let v930 = g_cat("(", v929, ")");
return v930;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v933 = "";
let v934 = "";
let v935 = p_receiver.m_kind;
if (!rt_eq(v935, "")) {
let v937 = rt_concat(v935, ":");
v933 = v937;
v934 = p_receiver.m_code;
}
let v938 = g_accept(p_t, ")");
if ((!v938)) {
let v940 = true;
while (true) {
if (!(v940)) break;
let v942 = g_expression(p_t, 1n);
let v943 = v942;
if (rt_eq(v943.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v935, "")) {
v935 = v943.m_kind;
}
if (!rt_eq(v934, "")) {
let v947 = rt_concat(v934, ", ");
v934 = v947;
}
let v948 = rt_concat(v934, v943.m_code);
v934 = v948;
let v949 = g_cat(v933, v943.m_kind, ":");
v933 = v949;
let v950 = g_accept(p_t, ",");
v940 = v950;
}
g_requireToken(p_t, ")");
}
let v951 = g_parsingTemplate(p_t);
if (v951) {
let v953 = g_Expr("Generic", "");
return v953;
}
let v954 = g_specialize(p_t, p_original, v935);
let v955 = v954;
let v956 = rt_eq(v955, "Ok");
if (!v956) {
v956 = rt_eq(v955, "Err"); }
if (v956) {
let v958 = rt_lookup(p_t, "return");
let v959 = v958;
let v960 = g_key("payload", v959);
let v961 = rt_lookup(p_t, v960);
let v962 = v961;
if (rt_eq(v962, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v955, "Ok")) {
let v965 = rt_concat(v962, ":");
g_same(p_t, v965, v933);
}
else {
g_same(p_t, "Str:", v933);
}
let v967 = g_variant(p_t, v959, rt_eq(v955, "Ok"), v934);
let v968 = g_storeTemp(p_t, v959, v967);
return v968;
}
if (rt_eq(v955, "print")) {
let v970 = !rt_eq(v933, "F32:");
if (v970) {
v970 = !rt_eq(v933, "F64:"); }
let v971 = v970;
if (v971) {
v971 = !rt_eq(v933, "Int:"); }
let v972 = v971;
if (v972) {
v972 = !rt_eq(v933, "UInt:"); }
let v973 = v972;
if (v973) {
v973 = !rt_eq(v933, "Byte:"); }
let v974 = v973;
if (v974) {
v974 = !rt_eq(v933, "Str:"); }
let v975 = v974;
if (v975) {
v975 = !rt_eq(v933, "Bool:"); }
if (v975) {
g_error(p_t, "print expects one scalar");
}
let v977 = "rt_printStr";
if (rt_eq(v933, "Int:")) {
v977 = "rt_printInt";
}
let v979 = rt_eq(v933, "UInt:");
if (!v979) {
v979 = rt_eq(v933, "Byte:"); }
if (v979) {
v977 = "rt_printUInt";
}
if (rt_eq(v933, "Bool:")) {
v977 = "rt_printBool";
}
if (rt_eq(v933, "F32:")) {
v977 = "rt_printF32";
}
if (rt_eq(v933, "F64:")) {
v977 = "rt_printF64";
}
let v984 = rt_concat(v934, ")");
let v985 = g_cat(v977, "(", v984);
let v986 = g_storeTemp(p_t, "Unit", v985);
return v986;
}
let v987 = g_key("fn", v955);
let v988 = rt_lookup(p_t, v987);
let v989 = v988;
if (rt_eq(v989, "")) {
let v991 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v991);
}
let v992 = g_key("params", v955);
let v993 = rt_lookup(p_t, v992);
let v994 = v993;
if (!rt_eq(v994, v933)) {
let v996 = g_showTypes(v994);
let v997 = rt_concat("expected ", v996);
let v998 = g_showTypes(v933);
let v999 = g_cat(v997, ", got ", v998);
g_errorAt(p_t, p_token, v999);
}
let v1000 = g_key("symbol", v955);
let v1001 = rt_lookup(p_t, v1000);
let v1002 = v1001;
if (rt_eq(v1002, "")) {
let v1004 = rt_concat("g_", v955);
v1002 = v1004;
}
let v1005 = g_key("builtin", v955);
let v1006 = rt_lookup(p_t, v1005);
if (!rt_eq(v1006, "")) {
let v1008 = rt_concat("rt_", v955);
v1002 = v1008;
let v1009 = rt_bytes(v955);
let v1010 = (v1009>4n);
if (v1010) {
let v1011 = rt_cut(v955, 0n, 4n);
v1010 = rt_eq(v1011, "ui::"); }
if (v1010) {
let v1013 = rt_bytes(v955);
let v1014 = rt_cut(v955, 4n, v1013);
let v1015 = rt_concat("ui.", v1014);
v1002 = v1015;
}
}
let v1016 = g_native(p_t);
let v1017 = v1016;
if (v1017) {
let v1018 = g_key("struct", v955);
let v1019 = rt_lookup(p_t, v1018);
v1017 = !rt_eq(v1019, ""); }
if (v1017) {
let v1021 = g_cat("(R_", v955, "){");
let v1022 = g_cat(v1021, v934, "}");
let v1023 = g_storeTemp(p_t, v989, v1022);
return v1023;
}
let v1024 = rt_concat(v934, ")");
let v1025 = g_cat(v1002, "(", v1024);
let v1026 = g_storeTemp(p_t, v989, v1025);
return v1026;
}
function g_listLiteral(p_t) {
let v1029 = "";
let v1030 = 0n;
let v1031 = true;
while (true) {
let v1032 = v1031;
if (v1032) {
let v1033 = g_peek(p_t);
v1032 = !rt_eq(v1033, "]"); }
if (!(v1032)) break;
let v1035 = g_expression(p_t, 1n);
let v1036 = v1035;
g_same(p_t, "Int", v1036.m_kind);
if ((v1030>0n)) {
let v1038 = rt_concat(v1029, ", ");
v1029 = v1038;
}
let v1039 = rt_concat(v1029, v1036.m_code);
v1029 = v1039;
let v1040 = rt_add(v1030, 1n);
v1030 = v1040;
let v1041 = g_accept(p_t, ",");
v1031 = v1041;
}
g_requireToken(p_t, "]");
let v1042 = g_native(p_t);
if ((!v1042)) {
let v1044 = g_cat("[", v1029, "]");
let v1045 = g_storeTemp(p_t, "Ints", v1044);
return v1045;
}
if ((v1030==0n)) {
let v1047 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v1047;
}
let v1048 = g_cat("rt_list((Int[]){", v1029, "}, ");
let v1049 = v1048;
let v1050 = rt_digits(v1030);
let v1051 = g_cat(v1049, v1050, ")");
let v1052 = g_storeTemp(p_t, "Ints", v1051);
return v1052;
}
function g_quoteToken(p_t, p_word) {
let v1055 = g_native(p_t);
let v1056 = v1055;
let v1057 = rt_lookup(p_t, "web");
let v1058 = rt_eq(v1057, "yes");
let v1059 = (!v1056);
if (v1059) {
v1059 = (!v1058); }
if (v1059) {
return p_word;
}
let v1061 = rt_dictionary();
let v1062 = v1061;
let v1063 = 0n;
let v1064 = 0n;
while (true) {
let v1065 = rt_bytes(p_word);
if (!((v1064<v1065))) break;
let v1067 = rt_byteAt(p_word, v1064);
let v1068 = v1067;
let v1069 = v1056;
if (v1069) {
v1069 = (v1068==63n); }
let v1070 = v1069;
if (!v1070) {
let v1071 = v1058;
if (v1071) {
v1071 = (v1068==60n); }
v1070 = v1071; }
if (v1070) {
let v1073 = rt_cut(p_word, v1063, v1064);
rt_pushText(v1062, v1073);
if (v1056) {
rt_pushText(v1062, "\\?");
}
else {
rt_pushText(v1062, "\\x3c");
}
let v1076 = rt_add(v1064, 1n);
v1063 = v1076;
}
let v1077 = rt_add(v1064, 1n);
v1064 = v1077;
}
let v1078 = rt_cut(p_word, v1063, v1064);
rt_pushText(v1062, v1078);
let v1079 = rt_finish(v1062);
return v1079;
}
function g_atom(p_t) {
let v1082 = g_accept(p_t, "[");
if (v1082) {
let v1084 = g_listLiteral(p_t);
return v1084;
}
let v1085 = g_accept(p_t, "(");
if (v1085) {
let v1087 = g_expression(p_t, 1n);
let v1088 = v1087;
g_requireToken(p_t, ")");
return v1088;
}
let v1089 = g_accept(p_t, "!");
if (v1089) {
let v1091 = g_expression(p_t, 7n);
let v1092 = v1091;
g_same(p_t, "Bool", v1092.m_kind);
let v1093 = g_cat("(!", v1092.m_code, ")");
let v1094 = g_Expr("Bool", v1093);
return v1094;
}
let v1095 = g_accept(p_t, "-");
if (v1095) {
let v1097 = g_expression(p_t, 7n);
let v1098 = v1097;
let v1099 = g_parsingTemplate(p_t);
let v1100 = v1099;
if (v1100) {
v1100 = rt_eq(v1098.m_kind, "Generic"); }
if (v1100) {
return v1098;
}
let v1102 = g_floating(v1098.m_kind);
if (v1102) {
let v1104 = g_cat("(-", v1098.m_code, ")");
let v1105 = g_Expr(v1098.m_kind, v1104);
return v1105;
}
g_same(p_t, "Int", v1098.m_kind);
let v1106 = g_cat("rt_neg(", v1098.m_code, ")");
let v1107 = g_storeTemp(p_t, "Int", v1106);
return v1107;
}
let v1108 = g_peek(p_t);
let v1109 = v1108;
let v1110 = rt_eq(v1109, "true");
if (!v1110) {
v1110 = rt_eq(v1109, "false"); }
if (v1110) {
let v1112 = g_take(p_t);
let v1113 = g_Expr("Bool", v1112);
return v1113;
}
let v1114 = rt_byteAt(v1109, 0n);
let v1115 = g_digit(v1114);
if (v1115) {
let v1117 = g_take(p_t);
let v1118 = g_key("floatKind", v1109);
let v1119 = rt_lookup(p_t, v1118);
let v1120 = v1119;
if (!rt_eq(v1120, "")) {
let v1122 = g_key("floatValue", v1109);
let v1123 = rt_lookup(p_t, v1122);
let v1124 = v1123;
if (rt_eq(v1120, "F32")) {
let v1126 = g_cat("rt_f32(", v1124, ")");
let v1127 = g_Expr(v1120, v1126);
return v1127;
}
let v1128 = g_Expr(v1120, v1124);
return v1128;
}
let v1129 = "Int";
let v1130 = v1109;
let v1131 = rt_bytes(v1109);
let v1132 = v1131;
let v1133 = rt_sub(v1132, 1n);
let v1134 = rt_byteAt(v1109, v1133);
if ((v1134==117n)) {
v1129 = "UInt";
let v1136 = rt_sub(v1132, 1n);
let v1137 = rt_cut(v1109, 0n, v1136);
v1130 = v1137;
}
else {
let v1138 = rt_sub(v1132, 2n);
let v1139 = rt_byteAt(v1109, v1138);
if ((v1139==117n)) {
v1129 = "Byte";
let v1141 = rt_sub(v1132, 2n);
let v1142 = rt_cut(v1109, 0n, v1141);
v1130 = v1142;
}
}
let v1143 = g_native(p_t);
if ((!v1143)) {
let v1145 = rt_concat(v1130, "n");
let v1146 = g_Expr(v1129, v1145);
return v1146;
}
if (rt_eq(v1129, "Int")) {
let v1148 = g_cat("INT64_C(", v1130, ")");
let v1149 = g_Expr(v1129, v1148);
return v1149;
}
let v1150 = g_cat("UINT64_C(", v1130, ")");
let v1151 = g_Expr(v1129, v1150);
return v1151;
}
let v1152 = rt_byteAt(v1109, 0n);
if ((v1152==34n)) {
let v1154 = g_take(p_t);
let v1155 = g_quoteToken(p_t, v1154);
let v1156 = g_Expr("Str", v1155);
return v1156;
}
let v1157 = rt_lookup(p_t, "pos");
let v1158 = v1157;
let v1159 = g_identifier(p_t);
let v1160 = v1159;
let v1161 = g_accept(p_t, "::");
if (v1161) {
let v1163 = g_identifier(p_t);
let v1164 = g_cat(v1160, "::", v1163);
v1160 = v1164;
}
let v1165 = g_accept(p_t, "(");
if (v1165) {
let v1167 = rt_lookup(p_t, "currentSpace");
let v1168 = rt_concat(v1167, v1160);
let v1169 = v1168;
let v1170 = g_key("fn", v1169);
let v1171 = rt_lookup(p_t, v1170);
if (!rt_eq(v1171, "")) {
v1160 = v1169;
}
let v1173 = g_Expr("", "");
let v1174 = g_call(p_t, v1160, v1173, v1158);
return v1174;
}
let v1175 = g_variable(p_t, v1160, v1158);
return v1175;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1180 = rt_eq(p_op, "==");
if (!v1180) {
v1180 = rt_eq(p_op, "!="); }
if (v1180) {
return 3n;
}
let v1182 = rt_eq(p_op, "<");
if (!v1182) {
v1182 = rt_eq(p_op, ">"); }
let v1183 = v1182;
if (!v1183) {
v1183 = rt_eq(p_op, "<="); }
let v1184 = v1183;
if (!v1184) {
v1184 = rt_eq(p_op, ">="); }
if (v1184) {
return 4n;
}
let v1186 = rt_eq(p_op, "+");
if (!v1186) {
v1186 = rt_eq(p_op, "-"); }
if (v1186) {
return 5n;
}
let v1188 = rt_eq(p_op, "*");
if (!v1188) {
v1188 = rt_eq(p_op, "/"); }
let v1189 = v1188;
if (!v1189) {
v1189 = rt_eq(p_op, "%"); }
if (v1189) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1193 = g_parsingTemplate(p_t);
let v1194 = v1193;
if (v1194) {
let v1195 = rt_eq(p_a.m_kind, "Generic");
if (!v1195) {
v1195 = rt_eq(p_b.m_kind, "Generic"); }
v1194 = v1195; }
if (v1194) {
let v1197 = g_Expr("Generic", "");
return v1197;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1198 = g_floating(p_a.m_kind);
if (v1198) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1201 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1202 = g_cat("(", v1201, ")");
let v1203 = v1202;
let v1204 = g_precedence(p_op);
if ((v1204<=4n)) {
let v1206 = g_Expr("Bool", v1203);
return v1206;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1208 = g_cat("rt_f32(", v1203, ")");
v1203 = v1208;
}
let v1209 = g_storeTemp(p_t, p_a.m_kind, v1203);
return v1209;
}
let v1210 = rt_eq(p_op, "==");
if (!v1210) {
v1210 = rt_eq(p_op, "!="); }
if (v1210) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1213 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1213 = "!rt_eq(";
}
let v1215 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1216 = g_cat(v1213, v1215, ")");
let v1217 = g_Expr("Bool", v1216);
return v1217;
}
let v1218 = g_scalarInt(p_a.m_kind);
let v1219 = (!v1218);
if (v1219) {
v1219 = !rt_eq(p_a.m_kind, "Bool"); }
if (v1219) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1222 = g_scalarInt(p_a.m_kind);
if ((!v1222)) {
g_error(p_t, "expected integer operands");
}
}
let v1224 = g_precedence(p_op);
if ((v1224<=4n)) {
let v1226 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1227 = g_cat("(", v1226, ")");
let v1228 = g_Expr("Bool", v1227);
return v1228;
}
let v1229 = "add";
if (rt_eq(p_op, "-")) {
v1229 = "sub";
}
if (rt_eq(p_op, "*")) {
v1229 = "mul";
}
if (rt_eq(p_op, "/")) {
v1229 = "div";
}
if (rt_eq(p_op, "%")) {
v1229 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1235 = g_cat(p_a.m_kind, "_", v1229);
v1229 = v1235;
}
let v1236 = g_cat("rt_", v1229, "(");
let v1237 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1238 = g_cat(v1236, v1237, ")");
let v1239 = g_storeTemp(p_t, p_a.m_kind, v1238);
return v1239;
}
function g_expression(p_t, p_minRank) {
let v1242 = g_atom(p_t);
let v1243 = v1242;
while (true) {
let v1244 = g_peek(p_t);
let v1245 = rt_eq(v1244, ".");
if (!v1245) {
let v1246 = g_peek(p_t);
v1245 = rt_eq(v1246, "["); }
if (!(v1245)) break;
let v1248 = g_accept(p_t, "[");
if (v1248) {
g_same(p_t, "Ints", v1243.m_kind);
let v1250 = g_expression(p_t, 1n);
let v1251 = v1250;
g_same(p_t, "Int", v1251.m_kind);
g_requireToken(p_t, "]");
let v1252 = g_cat(v1243.m_code, ", ", v1251.m_code);
let v1253 = g_cat("rt_index(", v1252, ")");
let v1254 = g_storeTemp(p_t, "Int", v1253);
v1243 = v1254;
}
else {
g_requireToken(p_t, ".");
let v1256 = rt_lookup(p_t, "pos");
let v1257 = v1256;
let v1258 = g_identifier(p_t);
let v1259 = v1258;
let v1260 = g_accept(p_t, "(");
if (v1260) {
let v1262 = g_cat(v1243.m_kind, "::", v1259);
let v1263 = g_call(p_t, v1262, v1243, v1257);
v1243 = v1263;
}
else {
let v1264 = g_parsingTemplate(p_t);
if (v1264) {
let v1266 = g_Expr("Generic", "");
v1243 = v1266;
}
else {
let v1268 = g_key("field", v1243.m_kind);
let v1269 = g_key(v1268, v1259);
let v1270 = rt_lookup(p_t, v1269);
let v1271 = v1270;
if (rt_eq(v1271, "")) {
let v1273 = rt_concat("unknown field ", v1259);
g_errorAt(p_t, v1257, v1273);
}
let v1274 = g_cat(v1243.m_code, ".m_", v1259);
let v1275 = g_Expr(v1271, v1274);
v1243 = v1275;
}
}
}
}
while (true) {
let v1276 = g_peek(p_t);
let v1277 = g_precedence(v1276);
if (!((v1277>=p_minRank))) break;
let v1279 = g_take(p_t);
let v1280 = v1279;
let v1281 = g_precedence(v1280);
let v1282 = v1281;
if ((v1282<=2n)) {
g_same(p_t, "Bool", v1243.m_kind);
let v1284 = g_storeTemp(p_t, "Bool", v1243.m_code);
let v1285 = v1284;
let v1286 = v1285.m_code;
if (rt_eq(v1280, "||")) {
let v1288 = rt_concat("!", v1286);
v1286 = v1288;
}
let v1289 = g_cat("if (", v1286, ") {");
g_emit(p_t, v1289);
let v1290 = g_saveRoots(p_t);
let v1291 = v1290;
let v1292 = rt_add(v1282, 1n);
let v1293 = g_expression(p_t, v1292);
let v1294 = v1293;
g_same(p_t, "Bool", v1294.m_kind);
let v1295 = g_native(p_t);
if (v1295) {
let v1297 = rt_concat(v1294.m_code, ";");
let v1298 = g_cat(v1285.m_code, " = ", v1297);
g_emit(p_t, v1298);
g_restoreRoots(p_t, v1291);
g_emit(p_t, "}");
}
else {
let v1300 = rt_concat(v1294.m_code, "; }");
let v1301 = g_cat(v1285.m_code, " = ", v1300);
g_emit(p_t, v1301);
}
v1243 = v1285;
}
else {
let v1303 = rt_add(v1282, 1n);
let v1304 = g_expression(p_t, v1303);
let v1305 = v1304;
let v1306 = g_combine(p_t, v1280, v1243, v1305);
v1243 = v1306;
}
}
return v1243;
}
function g_conditional(p_t) {
let v1309 = g_expression(p_t, 1n);
let v1310 = v1309;
g_same(p_t, "Bool", v1310.m_kind);
let v1311 = g_cat("if (", v1310.m_code, ") {");
g_emit(p_t, v1311);
let v1312 = g_block(p_t);
let v1313 = v1312;
g_emit(p_t, "}");
let v1314 = g_accept(p_t, "else");
if ((!v1314)) {
return false;
}
g_emit(p_t, "else {");
let v1316 = false;
let v1317 = g_accept(p_t, "if");
if (v1317) {
let v1319 = g_conditional(p_t);
v1316 = v1319;
}
else {
let v1321 = g_block(p_t);
v1316 = v1321;
}
g_emit(p_t, "}");
let v1322 = v1313;
if (v1322) {
v1322 = v1316; }
return v1322;
}
function g_matchArms(p_t) {
let v1325 = g_expression(p_t, 1n);
let v1326 = v1325;
let v1327 = g_storeTemp(p_t, v1326.m_kind, v1326.m_code);
let v1328 = v1327;
g_requireToken(p_t, "{");
let v1329 = rt_dictionary();
let v1330 = v1329;
let v1331 = true;
let v1332 = false;
let v1333 = true;
while (true) {
let v1334 = g_peek(p_t);
if (!(!rt_eq(v1334, "}"))) break;
if (v1332) {
g_error(p_t, "unreachable match arm");
}
let v1337 = "";
if ((!v1331)) {
v1337 = "else ";
}
let v1339 = rt_lookup(p_t, "scope");
let v1340 = v1339;
let v1341 = g_key("payload", v1328.m_kind);
let v1342 = rt_lookup(p_t, v1341);
let v1343 = v1342;
let v1344 = g_accept(p_t, "_");
if (v1344) {
v1332 = true;
let v1346 = rt_concat(v1337, "{");
g_emit(p_t, v1346);
}
else {
let v1347 = !rt_eq(v1343, "");
if (!v1347) {
let v1348 = g_parsingTemplate(p_t);
let v1349 = v1348;
if (v1349) {
let v1350 = g_peek(p_t);
let v1351 = rt_eq(v1350, "Ok");
if (!v1351) {
let v1352 = g_peek(p_t);
v1351 = rt_eq(v1352, "Err"); }
v1349 = v1351; }
v1347 = v1349; }
if (v1347) {
let v1354 = g_take(p_t);
let v1355 = v1354;
let v1356 = !rt_eq(v1355, "Ok");
if (v1356) {
v1356 = !rt_eq(v1355, "Err"); }
if (v1356) {
g_error(p_t, "expected Ok or Err");
}
let v1358 = rt_lookup(v1330, v1355);
if (!rt_eq(v1358, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1330, v1355, "yes");
g_requireToken(p_t, "(");
let v1360 = g_identifier(p_t);
let v1361 = v1360;
g_requireToken(p_t, ")");
let v1362 = g_fresh(p_t);
let v1363 = v1362;
let v1364 = g_key("parent", v1363);
rt_put(p_t, v1364, v1340);
rt_put(p_t, "scope", v1363);
let v1365 = rt_concat(v1328.m_code, ".ok");
let v1366 = v1365;
if (rt_eq(v1355, "Err")) {
let v1368 = rt_concat("!", v1366);
v1366 = v1368;
}
if (v1331) {
let v1370 = g_cat("if (", v1366, ") {");
g_emit(p_t, v1370);
}
else {
g_emit(p_t, "else {");
v1332 = true;
}
let v1372 = g_parsingTemplate(p_t);
if (v1372) {
let v1374 = g_fresh(p_t);
g_bind(p_t, v1361, "Generic", v1374, false);
}
else {
if (rt_eq(v1355, "Ok")) {
let v1376 = rt_concat(v1328.m_code, ".val");
g_bind(p_t, v1361, v1343, v1376, false);
}
else {
let v1378 = rt_concat(v1328.m_code, ".err");
g_bind(p_t, v1361, "Str", v1378, false);
}
}
}
else {
let v1380 = g_accept(p_t, "-");
let v1381 = v1380;
let v1382 = g_peek(p_t);
let v1383 = v1382;
let v1384 = rt_byteAt(v1383, 0n);
let v1385 = g_digit(v1384);
let v1386 = (!v1385);
if (v1386) {
let v1387 = rt_byteAt(v1383, 0n);
v1386 = (v1387!=34n); }
let v1388 = v1386;
if (v1388) {
v1388 = !rt_eq(v1383, "true"); }
let v1389 = v1388;
if (v1389) {
v1389 = !rt_eq(v1383, "false"); }
if (v1389) {
g_error(p_t, "expected literal or _");
}
let v1391 = g_key("floatKind", v1383);
let v1392 = rt_lookup(p_t, v1391);
if (!rt_eq(v1392, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v1394 = g_atom(p_t);
let v1395 = v1394;
let v1396 = v1383;
if (v1381) {
g_same(p_t, "Int", v1395.m_kind);
let v1398 = rt_concat("-", v1395.m_code);
let v1399 = g_Expr("Int", v1398);
v1395 = v1399;
if (!rt_eq(v1383, "0")) {
let v1401 = rt_concat("-", v1383);
v1396 = v1401;
}
}
let v1402 = rt_lookup(v1330, v1396);
if (!rt_eq(v1402, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1330, v1396, "yes");
let v1404 = g_combine(p_t, "==", v1328, v1395);
let v1405 = v1404;
let v1406 = rt_lookup(v1330, "true");
let v1407 = !rt_eq(v1406, "");
if (v1407) {
let v1408 = rt_lookup(v1330, "false");
v1407 = !rt_eq(v1408, ""); }
if (v1407) {
v1332 = true;
g_emit(p_t, "else {");
}
else {
let v1411 = rt_concat(v1337, "if (");
let v1412 = g_cat(v1411, v1405.m_code, ") {");
g_emit(p_t, v1412);
}
}
}
g_requireToken(p_t, "=>");
let v1413 = g_block(p_t);
if ((!v1413)) {
v1333 = false;
}
rt_put(p_t, "scope", v1340);
g_emit(p_t, "}");
v1331 = false;
let v1415 = g_peek(p_t);
if (!rt_eq(v1415, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1332)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v1418 = g_take(p_t);
return v1333;
}
function g_statement(p_t) {
let v1421 = "";
let v1422 = g_peek(p_t);
if (!rt_eq(v1422, "return")) {
let v1424 = g_saveRoots(p_t);
v1421 = v1424;
}
let v1425 = g_accept(p_t, "match");
if (v1425) {
let v1427 = g_matchArms(p_t);
let v1428 = v1427;
g_restoreRoots(p_t, v1421);
return v1428;
}
let v1429 = g_accept(p_t, "if");
if (v1429) {
let v1431 = g_conditional(p_t);
let v1432 = v1431;
g_restoreRoots(p_t, v1421);
return v1432;
}
let v1433 = g_accept(p_t, "while");
if (v1433) {
g_emit(p_t, "while (true) {");
let v1435 = g_native(p_t);
if (v1435) {
g_emit(p_t, "rt_collect();");
}
let v1437 = g_expression(p_t, 1n);
let v1438 = v1437;
g_same(p_t, "Bool", v1438.m_kind);
g_restoreRoots(p_t, v1421);
let v1439 = g_cat("if (!(", v1438.m_code, ")) break;");
g_emit(p_t, v1439);
let v1440 = g_block(p_t);
g_restoreRoots(p_t, v1421);
g_emit(p_t, "}");
return false;
}
let v1441 = g_accept(p_t, "return");
if (v1441) {
let v1443 = rt_lookup(p_t, "return");
let v1444 = v1443;
let v1445 = g_peek(p_t);
if (rt_eq(v1445, ";")) {
g_same(p_t, v1444, "Unit");
g_restoreRoots(p_t, "frame");
g_emit(p_t, "return;");
}
else {
let v1448 = g_expression(p_t, 1n);
let v1449 = v1448;
if (rt_eq(v1449.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v1444, v1449.m_kind);
g_restoreRoots(p_t, "frame");
let v1451 = g_cat("return ", v1449.m_code, ";");
g_emit(p_t, v1451);
}
g_requireToken(p_t, ";");
return true;
}
let v1452 = g_peek(p_t);
let v1453 = rt_eq(v1452, "var");
if (!v1453) {
let v1454 = g_peek(p_t);
v1453 = rt_eq(v1454, "let"); }
if (v1453) {
let v1456 = g_take(p_t);
let v1457 = rt_eq(v1456, "var");
let v1458 = g_identifier(p_t);
let v1459 = v1458;
let v1460 = "";
let v1461 = g_accept(p_t, ":");
if (v1461) {
let v1463 = g_kindOf(p_t);
v1460 = v1463;
}
g_requireToken(p_t, "=");
let v1464 = g_expression(p_t, 1n);
let v1465 = v1464;
let v1466 = g_accept(p_t, "?");
if (v1466) {
let v1468 = rt_lookup(p_t, "return");
let v1469 = v1468;
let v1470 = g_key("payload", v1465.m_kind);
let v1471 = rt_lookup(p_t, v1470);
let v1472 = v1471;
let v1473 = g_parsingTemplate(p_t);
if (v1473) {
let v1475 = g_Expr("Generic", "");
v1465 = v1475;
}
else {
let v1477 = rt_eq(v1472, "");
if (!v1477) {
let v1478 = g_key("payload", v1469);
let v1479 = rt_lookup(p_t, v1478);
v1477 = rt_eq(v1479, ""); }
if (v1477) {
g_error(p_t, "? needs a Result value and return type");
}
let v1481 = rt_concat(v1465.m_code, ".err");
let v1482 = g_variant(p_t, v1469, false, v1481);
let v1483 = v1482;
let v1484 = g_native(p_t);
if (v1484) {
let v1486 = g_cat("if (!", v1465.m_code, ".ok) {");
g_emit(p_t, v1486);
g_restoreRoots(p_t, "frame");
let v1487 = g_cat("return ", v1483, "; }");
g_emit(p_t, v1487);
}
else {
let v1489 = g_cat("if (!", v1465.m_code, ".ok) return ");
let v1490 = g_cat(v1489, v1483, ";");
g_emit(p_t, v1490);
}
let v1491 = rt_concat(v1465.m_code, ".val");
let v1492 = g_Expr(v1472, v1491);
v1465 = v1492;
}
}
if (!rt_eq(v1460, "")) {
g_same(p_t, v1460, v1465.m_kind);
}
let v1494 = g_fresh(p_t);
let v1495 = v1494;
g_bind(p_t, v1459, v1465.m_kind, v1495, v1457);
let v1496 = g_declaration(p_t, v1465.m_kind, v1495);
let v1497 = rt_concat(v1465.m_code, ";");
let v1498 = g_cat(v1496, " = ", v1497);
g_emit(p_t, v1498);
g_restoreRoots(p_t, v1421);
g_root(p_t, v1465.m_kind, v1495);
}
else {
let v1500 = rt_lookup(p_t, "pos");
let v1501 = rt_number(v1500);
let v1502 = rt_add(v1501, 1n);
let v1503 = rt_digits(v1502);
let v1504 = rt_lookup(p_t, v1503);
let v1505 = v1504;
let v1506 = rt_eq(v1505, "=");
if (!v1506) {
v1506 = rt_eq(v1505, "+="); }
let v1507 = v1506;
if (!v1507) {
v1507 = rt_eq(v1505, "-="); }
let v1508 = v1507;
if (!v1508) {
v1508 = rt_eq(v1505, "*="); }
if (v1508) {
let v1510 = rt_lookup(p_t, "pos");
let v1511 = v1510;
let v1512 = g_identifier(p_t);
let v1513 = g_variable(p_t, v1512, v1511);
let v1514 = v1513;
let v1515 = g_key("mut", v1514.m_code);
let v1516 = rt_lookup(p_t, v1515);
if (rt_eq(v1516, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v1518 = g_take(p_t);
let v1519 = v1518;
let v1520 = g_expression(p_t, 1n);
let v1521 = v1520;
g_same(p_t, v1514.m_kind, v1521.m_kind);
if (!rt_eq(v1519, "=")) {
let v1523 = rt_cut(v1519, 0n, 1n);
let v1524 = g_combine(p_t, v1523, v1514, v1521);
v1521 = v1524;
}
let v1525 = rt_concat(v1521.m_code, ";");
let v1526 = g_cat(v1514.m_code, " = ", v1525);
g_emit(p_t, v1526);
}
else {
let v1528 = g_expression(p_t, 1n);
}
g_restoreRoots(p_t, v1421);
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v1531 = rt_lookup(p_t, "scope");
let v1532 = v1531;
let v1533 = g_fresh(p_t);
let v1534 = v1533;
let v1535 = g_key("parent", v1534);
rt_put(p_t, v1535, v1532);
rt_put(p_t, "scope", v1534);
let v1536 = false;
while (true) {
let v1537 = g_peek(p_t);
if (!(!rt_eq(v1537, "}"))) break;
if (v1536) {
g_error(p_t, "unreachable statement");
}
let v1540 = g_statement(p_t);
v1536 = v1540;
}
let v1541 = g_take(p_t);
rt_put(p_t, "scope", v1532);
return v1536;
}
function g_body(p_t, p_name) {
let v1544 = g_key("body", p_name);
let v1545 = rt_lookup(p_t, v1544);
rt_put(p_t, "pos", v1545);
let v1546 = g_key("space", p_name);
let v1547 = rt_lookup(p_t, v1546);
rt_put(p_t, "currentSpace", v1547);
let v1548 = g_key("generic", p_name);
let v1549 = rt_lookup(p_t, v1548);
let v1550 = v1549;
if (!rt_eq(v1550, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v1550);
rt_put(p_t, "concrete", "Generic");
}
else {
let v1553 = g_key("substitution", p_name);
let v1554 = rt_lookup(p_t, v1553);
rt_put(p_t, "typeVar", v1554);
let v1555 = g_key("actual", p_name);
let v1556 = rt_lookup(p_t, v1555);
rt_put(p_t, "concrete", v1556);
}
let v1557 = g_key("fn", p_name);
let v1558 = rt_lookup(p_t, v1557);
let v1559 = v1558;
rt_put(p_t, "return", v1559);
let v1560 = g_fresh(p_t);
rt_put(p_t, "scope", v1560);
let v1561 = 0n;
let v1562 = g_key("param", p_name);
let v1563 = v1562;
let v1564 = g_key("header", p_name);
let v1565 = rt_lookup(p_t, v1564);
let v1566 = rt_concat(v1565, " {");
g_emit(p_t, v1566);
let v1567 = g_native(p_t);
if (v1567) {
g_emit(p_t, "size_t frame = rt_depth;");
}
while (true) {
let v1569 = rt_digits(v1561);
let v1570 = g_key(v1563, v1569);
let v1571 = rt_lookup(p_t, v1570);
if (!(!rt_eq(v1571, ""))) break;
let v1573 = rt_digits(v1561);
let v1574 = g_key(v1563, v1573);
let v1575 = rt_lookup(p_t, v1574);
let v1576 = v1575;
let v1577 = g_parameterKind(p_t, p_name, v1561);
let v1578 = v1577;
let v1579 = rt_concat("p_", v1576);
g_bind(p_t, v1576, v1578, v1579, false);
let v1580 = rt_concat("p_", v1576);
g_root(p_t, v1578, v1580);
let v1581 = rt_add(v1561, 1n);
v1561 = v1581;
}
let v1582 = g_native(p_t);
if (v1582) {
g_emit(p_t, "rt_collect();");
}
let v1584 = g_block(p_t);
let v1585 = v1584;
let v1586 = !rt_eq(v1559, "Unit");
if (v1586) {
v1586 = (!v1585); }
if (v1586) {
let v1588 = rt_concat("missing return in ", p_name);
g_error(p_t, v1588);
}
if ((!v1585)) {
g_restoreRoots(p_t, "frame");
}
g_emit(p_t, "}");
rt_put(p_t, "parsingTemplate", "");
}
function g_compile(p_file, p_mode, p_css) {
let v1592 = rt_dictionary();
let v1593 = v1592;
rt_put(v1593, "counter", "0");
let v1594 = rt_eq(p_mode, "--web");
let v1595 = rt_eq(p_mode, "--c");
if (!v1595) {
v1595 = rt_eq(p_mode, "--native"); }
let v1596 = v1595;
if (v1596) {
rt_put(v1593, "native", "yes");
}
if (v1594) {
rt_put(v1593, "web", "yes");
}
rt_put(v1593, "nextToken", "5");
let v1599 = rt_readText(p_file);
g_lex(v1593, p_file, v1599);
let v1600 = g_peek(v1593);
let v1601 = v1600;
let v1602 = !rt_eq(v1601, "");
if (v1602) {
v1602 = !rt_eq(v1601, "fn"); }
let v1603 = v1602;
if (v1603) {
v1603 = !rt_eq(v1601, "mod"); }
let v1604 = v1603;
if (v1604) {
v1604 = !rt_eq(v1601, "struct"); }
let v1605 = v1604;
if (v1605) {
v1605 = !rt_eq(v1601, "interface"); }
let v1606 = v1605;
if (v1606) {
v1606 = !rt_eq(v1601, "impl"); }
if (v1606) {
rt_put(v1593, "0", "fn");
rt_put(v1593, "1", "main");
rt_put(v1593, "2", "(");
rt_put(v1593, "3", ")");
rt_put(v1593, "4", "{");
let v1608 = rt_lookup(v1593, "nextToken");
let v1609 = v1608;
let v1610 = rt_number(v1609);
let v1611 = rt_sub(v1610, 1n);
let v1612 = rt_digits(v1611);
let v1613 = v1612;
rt_put(v1593, v1613, "}");
let v1614 = rt_concat("@", v1609);
let v1615 = rt_concat("@", v1613);
let v1616 = rt_lookup(v1593, v1615);
rt_put(v1593, v1614, v1616);
let v1617 = rt_number(v1609);
let v1618 = rt_add(v1617, 1n);
let v1619 = rt_digits(v1618);
rt_put(v1593, "nextToken", v1619);
rt_put(v1593, "pos", "0");
}
g_library(v1593);
let v1620 = g_scan(v1593, p_file, "", 0n, false);
let v1621 = v1620;
let v1622 = rt_lookup(v1593, "fn:main");
let v1623 = !rt_eq(v1622, "Unit");
if (!v1623) {
let v1624 = rt_lookup(v1593, "params:main");
v1623 = !rt_eq(v1624, ""); }
if (v1623) {
g_error(v1593, "expected fn main()");
}
let v1626 = 0n;
let v1627 = rt_digits(v1621);
rt_put(v1593, "count", v1627);
while (true) {
let v1628 = rt_lookup(v1593, "count");
let v1629 = rt_number(v1628);
if (!((v1626<v1629))) break;
let v1631 = rt_digits(v1626);
let v1632 = g_key("function", v1631);
let v1633 = rt_lookup(v1593, v1632);
let v1634 = v1633;
g_body(v1593, v1634);
let v1635 = rt_add(v1626, 1n);
v1626 = v1635;
}
if (v1596) {
g_emit(v1593, "int main(int argc, char **argv) { rt_init(argc, argv); g_main(); return 0; }");
let v1637 = rt_lookup(v1593, "types");
let v1638 = rt_lookup(v1593, "prototypes");
let v1639 = rt_concat(v1637, v1638);
let v1640 = v1639;
let v1641 = rt_resource("selfhost/runtime.c");
let v1642 = rt_finish(v1593);
let v1643 = rt_concat(v1640, v1642);
let v1644 = g_cat(v1641, "\n", v1643);
return v1644;
}
let v1645 = rt_resource("granlang/core.js");
let v1646 = rt_resource("selfhost/values.js");
let v1647 = g_cat(v1645, "\n", v1646);
let v1648 = v1647;
if (v1594) {
let v1650 = "";
if (!rt_eq(p_css, "")) {
let v1652 = rt_readText(p_css);
v1650 = v1652;
}
let v1653 = rt_lookup(v1593, "fn:update");
let v1654 = !rt_eq(v1653, "Unit");
if (!v1654) {
let v1655 = rt_lookup(v1593, "params:update");
v1654 = !rt_eq(v1655, "Str:Str:"); }
if (v1654) {
g_error(v1593, "web target requires fn update(action: String, value: String)");
}
let v1657 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v1658 = g_cat(v1657, v1650, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v1659 = v1658;
let v1660 = rt_resource("granlang/browser.js");
let v1661 = g_cat(v1648, "\n", v1660);
let v1662 = v1661;
let v1663 = g_cat(v1659, v1662, "\n");
let v1664 = rt_finish(v1593);
let v1665 = g_cat(v1663, v1664, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v1665;
}
g_emit(v1593, "reset(); g_main();");
let v1666 = g_cat("\"use strict\";\n", v1648, "\n");
let v1667 = rt_resource("selfhost/node.js");
let v1668 = rt_finish(v1593);
let v1669 = rt_concat("\n", v1668);
let v1670 = g_cat(v1666, v1667, v1669);
return v1670;
}
function g_main() {
let v1673 = rt_argument(1n);
let v1674 = v1673;
if (rt_eq(v1674, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v1676 = rt_eq(v1674, "--help");
if (!v1676) {
v1676 = rt_eq(v1674, ""); }
if (v1676) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v1678 = !rt_eq(v1674, "build");
if (v1678) {
v1678 = !rt_eq(v1674, "check"); }
let v1679 = v1678;
if (v1679) {
v1679 = !rt_eq(v1674, "run"); }
if (v1679) {
rt_fail("expected build, check or run (use --help)");
}
let v1681 = "--js";
let v1682 = "";
let v1683 = "";
let v1684 = "";
let v1685 = 2n;
while (true) {
let v1686 = rt_argument(v1685);
if (!(!rt_eq(v1686, ""))) break;
let v1688 = rt_argument(v1685);
let v1689 = v1688;
let v1690 = rt_eq(v1689, "--web");
if (!v1690) {
v1690 = rt_eq(v1689, "--js"); }
let v1691 = v1690;
if (!v1691) {
v1691 = rt_eq(v1689, "--native"); }
let v1692 = v1691;
if (!v1692) {
v1692 = rt_eq(v1689, "--c"); }
if (v1692) {
v1681 = v1689;
}
else {
if (rt_eq(v1689, "-o")) {
let v1695 = rt_add(v1685, 1n);
v1685 = v1695;
let v1696 = rt_argument(v1685);
v1683 = v1696;
if (rt_eq(v1683, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v1689, "--css")) {
let v1699 = rt_add(v1685, 1n);
v1685 = v1699;
let v1700 = rt_argument(v1685);
v1684 = v1700;
if (rt_eq(v1684, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v1702 = rt_eq(v1682, "");
if (v1702) {
let v1703 = rt_byteAt(v1689, 0n);
v1702 = (v1703!=45n); }
if (v1702) {
v1682 = v1689;
}
else {
let v1706 = rt_concat("unexpected argument ", v1689);
rt_fail(v1706);
}
}
}
}
let v1707 = rt_add(v1685, 1n);
v1685 = v1707;
}
if (rt_eq(v1682, "")) {
rt_fail("missing source path");
}
let v1709 = !rt_eq(v1684, "");
if (v1709) {
v1709 = !rt_eq(v1681, "--web"); }
if (v1709) {
rt_fail("--css needs --web");
}
let v1711 = rt_eq(v1674, "build");
if (v1711) {
v1711 = rt_eq(v1683, ""); }
if (v1711) {
rt_fail("build requires -o OUTPUT");
}
let v1713 = !rt_eq(v1674, "build");
if (v1713) {
v1713 = !rt_eq(v1683, ""); }
if (v1713) {
rt_fail("-o requires build");
}
let v1715 = rt_eq(v1674, "run");
if (v1715) {
v1715 = !rt_eq(v1681, "--js"); }
if (v1715) {
rt_fail("run uses JS, use build for other targets");
}
let v1717 = g_compile(v1682, v1681, v1684);
let v1718 = v1717;
if (rt_eq(v1674, "check")) {
return;
}
if (rt_eq(v1674, "run")) {
rt_executeJS(v1718);
return;
}
if (rt_eq(v1681, "--native")) {
rt_linkNative(v1683, v1718);
}
else {
rt_saveText(v1683, v1718);
}
}
reset(); g_main();
