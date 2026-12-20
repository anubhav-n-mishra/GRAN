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
let v344 = g_scalarInt(v312);
let v345 = (!v344);
if (v345) {
v345 = !rt_eq(v312, "Bool"); }
let v346 = v345;
if (v346) {
v346 = !rt_eq(v312, "Str"); }
let v347 = v346;
if (v347) {
v347 = !rt_eq(v312, "Table"); }
let v348 = v347;
if (v348) {
let v349 = g_key("struct", v312);
let v350 = rt_lookup(p_t, v349);
v348 = rt_eq(v350, ""); }
if (v348) {
let v352 = rt_concat("unknown type ", v312);
g_error(p_t, v352);
}
return v312;
}
function g_parsingTemplate(p_t) {
let v355 = rt_lookup(p_t, "parsingTemplate");
return rt_eq(v355, "yes");
}
function g_same(p_t, p_expected, p_actual) {
let v358 = g_parsingTemplate(p_t);
let v359 = v358;
if (v359) {
let v360 = rt_eq(p_expected, "Generic");
if (!v360) {
v360 = rt_eq(p_actual, "Generic"); }
v359 = v360; }
if (v359) {
return;
}
if (!rt_eq(p_expected, p_actual)) {
let v363 = rt_concat("expected ", p_expected);
let v364 = g_cat(v363, ", got ", p_actual);
g_error(p_t, v364);
}
}
function g_native(p_t) {
let v367 = rt_lookup(p_t, "native");
return rt_eq(v367, "yes");
}
function g_typename(p_k) {
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v371 = g_scalarInt(p_k);
let v372 = v371;
if (!v372) {
let v373 = g_floating(p_k);
v372 = v373; }
let v374 = v372;
if (!v374) {
v374 = rt_eq(p_k, "Ints"); }
let v375 = v374;
if (!v375) {
v375 = rt_eq(p_k, "Bool"); }
let v376 = v375;
if (!v376) {
v376 = rt_eq(p_k, "Str"); }
let v377 = v376;
if (!v377) {
v377 = rt_eq(p_k, "Table"); }
if (v377) {
return p_k;
}
let v379 = rt_concat("R_", p_k);
return v379;
}
function g_declaration(p_t, p_k, p_id) {
let v382 = g_native(p_t);
if (v382) {
let v384 = g_typename(p_k);
let v385 = g_cat(v384, " ", p_id);
return v385;
}
let v386 = rt_concat("let ", p_id);
return v386;
}
function g_emit(p_t, p_line) {
let v389 = g_parsingTemplate(p_t);
if ((!v389)) {
let v391 = rt_concat(p_line, "\n");
rt_pushText(p_t, v391);
}
}
function g_declareType(p_t, p_definition) {
let v394 = rt_lookup(p_t, "types");
let v395 = g_cat(v394, p_definition, "\n");
rt_put(p_t, "types", v395);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v398 = g_key("fn", p_name);
let v399 = rt_lookup(p_t, v398);
if (!rt_eq(v399, "")) {
let v401 = rt_concat("duplicate function ", p_name);
g_error(p_t, v401);
}
let v402 = g_key("fn", p_name);
rt_put(p_t, v402, p_result);
let v403 = g_key("params", p_name);
rt_put(p_t, v403, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v406 = g_key("builtin", p_name);
rt_put(p_t, v406, "yes");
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
let v409 = rt_lookup(p_t, "web");
if (rt_eq(v409, "yes")) {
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
let v414 = g_identifier(p_t);
let v415 = v414;
let v416 = rt_eq(v415, "Generic");
if (!v416) {
v416 = rt_eq(v415, "Result"); }
let v417 = v416;
if (!v417) {
v417 = rt_eq(v415, "Ok"); }
let v418 = v417;
if (!v418) {
v418 = rt_eq(v415, "Err"); }
let v419 = v418;
if (!v419) {
let v420 = rt_bytes(v415);
let v421 = (v420>=4n);
if (v421) {
let v422 = rt_cut(v415, 0n, 4n);
v421 = rt_eq(v422, "Res_"); }
v419 = v421; }
let v423 = v419;
if (!v423) {
let v424 = g_floating(v415);
v423 = v424; }
let v425 = v423;
if (!v425) {
v425 = rt_eq(v415, "Float"); }
let v426 = v425;
if (!v426) {
let v427 = g_scalarInt(v415);
v426 = v427; }
let v428 = v426;
if (!v428) {
v428 = rt_eq(v415, "Ints"); }
let v429 = v428;
if (!v429) {
v429 = rt_eq(v415, "List"); }
let v430 = v429;
if (!v430) {
v430 = rt_eq(v415, "Str"); }
let v431 = v430;
if (!v431) {
v431 = rt_eq(v415, "Bool"); }
let v432 = v431;
if (!v432) {
v432 = rt_eq(v415, "Table"); }
let v433 = v432;
if (!v433) {
v433 = rt_eq(v415, "Text"); }
let v434 = v433;
if (!v434) {
v434 = rt_eq(v415, "String"); }
let v435 = v434;
if (!v435) {
v435 = rt_eq(v415, "Unit"); }
if (v435) {
g_error(p_t, "reserved type name");
}
g_requireToken(p_t, "{");
let v437 = "";
let v438 = "";
let v439 = "";
let v440 = true;
while (true) {
let v441 = v440;
if (v441) {
let v442 = g_peek(p_t);
v441 = !rt_eq(v442, "}"); }
if (!(v441)) break;
let v444 = g_identifier(p_t);
let v445 = v444;
g_requireToken(p_t, ":");
let v446 = g_kindOf(p_t);
let v447 = v446;
let v448 = g_key("field", v415);
let v449 = g_key(v448, v445);
let v450 = v449;
let v451 = rt_lookup(p_t, v450);
if (!rt_eq(v451, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v450, v447);
let v453 = g_cat(v437, v447, ":");
v437 = v453;
let v454 = rt_concat("m_", v445);
let v455 = g_declaration(p_t, v447, v454);
let v456 = g_cat(v438, v455, "; ");
v438 = v456;
if (!rt_eq(v439, "")) {
let v458 = rt_concat(v439, ",");
v439 = v458;
}
let v459 = g_cat(v439, "m_", v445);
v439 = v459;
let v460 = g_accept(p_t, ",");
v440 = v460;
}
g_requireToken(p_t, "}");
if (rt_eq(v437, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v415, v415, v437);
let v462 = g_key("struct", v415);
rt_put(p_t, v462, "yes");
let v463 = g_native(p_t);
if (v463) {
let v465 = g_cat("typedef struct { ", v438, "} R_");
let v466 = g_cat(v465, v415, ";");
g_declareType(p_t, v466);
}
else {
let v468 = g_cat("function g_", v415, "(");
let v469 = g_cat("){return {", v439, "};}");
let v470 = g_cat(v468, v439, v469);
g_emit(p_t, v470);
}
}
function g_signature(p_t, p_name) {
let v473 = g_key("fn", p_name);
let v474 = rt_lookup(p_t, v473);
if (!rt_eq(v474, "")) {
let v476 = rt_concat("duplicate function ", p_name);
g_error(p_t, v476);
}
g_requireToken(p_t, "(");
let v477 = "";
let v478 = "";
let v479 = 0n;
let v480 = g_accept(p_t, ")");
if ((!v480)) {
let v482 = true;
while (true) {
if (!(v482)) break;
let v484 = g_identifier(p_t);
let v485 = v484;
let v486 = g_key("parameter", p_name);
let v487 = g_key(v486, v485);
let v488 = v487;
let v489 = rt_lookup(p_t, v488);
if (!rt_eq(v489, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v491 = g_kindOf(p_t);
let v492 = v491;
rt_put(p_t, v488, v492);
let v493 = g_key("param", p_name);
let v494 = rt_digits(v479);
let v495 = g_key(v493, v494);
rt_put(p_t, v495, v485);
let v496 = rt_add(v479, 1n);
v479 = v496;
let v497 = g_cat(v477, v492, ":");
v477 = v497;
if (!rt_eq(v478, "")) {
let v499 = rt_concat(v478, ", ");
v478 = v499;
}
let v500 = g_native(p_t);
if (v500) {
let v502 = g_typename(v492);
let v503 = g_cat(v478, v502, " ");
v478 = v503;
}
let v504 = g_cat(v478, "p_", v485);
v478 = v504;
let v505 = g_accept(p_t, ",");
v482 = v505;
}
g_requireToken(p_t, ")");
}
let v506 = "Unit";
let v507 = g_accept(p_t, "->");
if (v507) {
let v509 = g_kindOf(p_t);
v506 = v509;
}
g_registerFn(p_t, p_name, v506, v477);
let v510 = g_key("arity", p_name);
let v511 = rt_digits(v479);
rt_put(p_t, v510, v511);
let v512 = "function";
let v513 = g_native(p_t);
if (v513) {
let v515 = g_typename(v506);
v512 = v515;
if (rt_eq(v478, "")) {
v478 = "void";
}
}
let v517 = g_key("symbol", p_name);
let v518 = rt_lookup(p_t, v517);
let v519 = g_cat(v512, " ", v518);
let v520 = rt_concat(v478, ")");
let v521 = g_cat(v519, "(", v520);
return v521;
}
function g_sibling(p_file, p_name) {
let v524 = rt_bytes(p_file);
let v525 = v524;
while (true) {
let v526 = (v525>0n);
if (v526) {
let v527 = rt_sub(v525, 1n);
let v528 = rt_byteAt(p_file, v527);
v526 = (v528!=47n); }
let v529 = v526;
if (v529) {
let v530 = rt_sub(v525, 1n);
let v531 = rt_byteAt(p_file, v530);
v529 = (v531!=92n); }
if (!(v529)) break;
let v533 = rt_sub(v525, 1n);
v525 = v533;
}
let v534 = rt_cut(p_file, 0n, v525);
let v535 = g_cat(v534, p_name, ".gran");
return v535;
}
function g_interfaceDecl(p_t) {
let v538 = g_identifier(p_t);
let v539 = v538;
let v540 = g_key("interface", v539);
let v541 = v540;
let v542 = rt_lookup(p_t, v541);
if (!rt_eq(v542, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v544 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v545 = g_accept(p_t, "}");
if (!((!v545))) break;
g_requireToken(p_t, "fn");
let v547 = g_identifier(p_t);
let v548 = v547;
let v549 = g_key(v541, v548);
let v550 = v549;
let v551 = g_signature(p_t, v550);
let v552 = g_key("param", v550);
let v553 = g_key(v552, "0");
let v554 = rt_lookup(p_t, v553);
let v555 = !rt_eq(v554, "self");
if (!v555) {
let v556 = g_key("parameter", v550);
let v557 = g_key(v556, "self");
let v558 = rt_lookup(p_t, v557);
v555 = !rt_eq(v558, "Generic"); }
if (v555) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v560 = rt_digits(v544);
let v561 = g_key(v541, v560);
rt_put(p_t, v561, v548);
let v562 = rt_add(v544, 1n);
v544 = v562;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v544==0n)) {
g_error(p_t, "empty interface");
}
let v564 = rt_digits(v544);
rt_put(p_t, v541, v564);
}
function g_concreteSelf(p_k, p_owner) {
if (rt_eq(p_k, "Generic")) {
return p_owner;
}
return p_k;
}
function g_parameterKind(p_t, p_name, p_i) {
let v570 = g_key("param", p_name);
let v571 = rt_digits(p_i);
let v572 = g_key(v570, v571);
let v573 = rt_lookup(p_t, v572);
let v574 = v573;
let v575 = g_key("parameter", p_name);
let v576 = g_key(v575, v574);
let v577 = rt_lookup(p_t, v576);
return v577;
}
function g_implementation(p_t, p_file, p_index) {
let v580 = g_identifier(p_t);
let v581 = v580;
let v582 = g_key("interface", v581);
let v583 = v582;
let v584 = rt_lookup(p_t, v583);
if (rt_eq(v584, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v586 = g_identifier(p_t);
let v587 = v586;
let v588 = g_key("struct", v587);
let v589 = rt_lookup(p_t, v588);
if (rt_eq(v589, "")) {
g_error(p_t, "impl requires a record");
}
let v591 = g_key("impl", v581);
let v592 = g_key(v591, v587);
let v593 = v592;
let v594 = rt_lookup(p_t, v593);
if (!rt_eq(v594, "")) {
g_error(p_t, "duplicate interface implementation");
}
let v596 = rt_concat(v587, "::");
let v597 = v596;
g_requireToken(p_t, "{");
let v598 = g_scan(p_t, p_file, v597, p_index, true);
let v599 = v598;
g_requireToken(p_t, "}");
let v600 = rt_lookup(p_t, v583);
let v601 = rt_number(v600);
let v602 = v601;
let v603 = rt_sub(v599, p_index);
if ((v603!=v602)) {
g_error(p_t, "wrong method count");
}
let v605 = rt_dictionary();
let v606 = v605;
let v607 = p_index;
while (true) {
if (!((v607<v599))) break;
let v609 = rt_digits(v607);
let v610 = g_key("function", v609);
let v611 = rt_lookup(p_t, v610);
let v612 = v611;
rt_put(v606, v612, "yes");
let v613 = rt_add(v607, 1n);
v607 = v613;
}
let v614 = 0n;
while (true) {
if (!((v614<v602))) break;
let v616 = rt_digits(v614);
let v617 = g_key(v583, v616);
let v618 = rt_lookup(p_t, v617);
let v619 = v618;
let v620 = g_key(v583, v619);
let v621 = v620;
let v622 = rt_concat(v597, v619);
let v623 = v622;
let v624 = rt_lookup(v606, v623);
if (rt_eq(v624, "")) {
let v626 = rt_concat("missing interface method ", v623);
g_error(p_t, v626);
}
let v627 = g_key("generic", v623);
let v628 = rt_lookup(p_t, v627);
if (!rt_eq(v628, "")) {
g_error(p_t, "generic interface methods are unsupported");
}
let v630 = g_key("arity", v621);
let v631 = rt_lookup(p_t, v630);
let v632 = v631;
let v633 = g_key("arity", v623);
let v634 = rt_lookup(p_t, v633);
if (!rt_eq(v634, v632)) {
let v636 = rt_concat("wrong parameter count for ", v623);
g_error(p_t, v636);
}
let v637 = 0n;
while (true) {
let v638 = rt_number(v632);
if (!((v637<v638))) break;
let v640 = g_parameterKind(p_t, v621, v637);
let v641 = g_concreteSelf(v640, v587);
let v642 = g_parameterKind(p_t, v623, v637);
g_same(p_t, v641, v642);
let v643 = rt_add(v637, 1n);
v637 = v643;
}
let v644 = g_key("fn", v621);
let v645 = rt_lookup(p_t, v644);
let v646 = g_concreteSelf(v645, v587);
let v647 = g_key("fn", v623);
let v648 = rt_lookup(p_t, v647);
g_same(p_t, v646, v648);
let v649 = rt_add(v614, 1n);
v614 = v649;
}
rt_put(p_t, v593, "yes");
return v599;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v652 = p_index;
while (true) {
let v653 = g_peek(p_t);
let v654 = !rt_eq(v653, "");
if (v654) {
let v655 = p_inlineBody;
if (v655) {
let v656 = g_peek(p_t);
v655 = rt_eq(v656, "}"); }
v654 = (!v655); }
if (!(v654)) break;
let v658 = rt_eq(p_space, "");
if (v658) {
let v659 = g_accept(p_t, "interface");
v658 = v659; }
if (v658) {
g_interfaceDecl(p_t);
}
else {
let v661 = rt_eq(p_space, "");
if (v661) {
let v662 = g_accept(p_t, "impl");
v661 = v662; }
if (v661) {
let v664 = g_implementation(p_t, p_file, v652);
v652 = v664;
}
else {
let v665 = g_accept(p_t, "mod");
if (v665) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v668 = g_identifier(p_t);
let v669 = v668;
let v670 = g_key("module", v669);
let v671 = rt_lookup(p_t, v670);
if (!rt_eq(v671, "")) {
g_error(p_t, "duplicate module");
}
let v673 = g_key("module", v669);
rt_put(p_t, v673, "yes");
let v674 = rt_concat(v669, "::");
let v675 = v674;
let v676 = g_accept(p_t, ";");
if (v676) {
let v678 = rt_lookup(p_t, "pos");
let v679 = v678;
let v680 = g_sibling(p_file, v669);
let v681 = v680;
if (rt_eq(p_file, v681)) {
g_error(p_t, "cannot import current file");
}
let v683 = rt_readText(v681);
g_lex(p_t, v681, v683);
let v684 = g_scan(p_t, v681, v675, v652, false);
v652 = v684;
rt_put(p_t, "pos", v679);
}
else {
g_requireToken(p_t, "{");
let v686 = g_scan(p_t, p_file, v675, v652, true);
v652 = v686;
g_requireToken(p_t, "}");
}
}
else {
let v687 = g_accept(p_t, "struct");
if (v687) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
g_requireToken(p_t, "fn");
let v691 = g_identifier(p_t);
let v692 = rt_concat(p_space, v691);
let v693 = v692;
let v694 = rt_eq(v693, "print");
if (!v694) {
v694 = rt_eq(v693, "Ok"); }
let v695 = v694;
if (!v695) {
v695 = rt_eq(v693, "Err"); }
if (v695) {
g_error(p_t, "reserved function name");
}
let v697 = rt_digits(v652);
let v698 = rt_concat("module_fn_", v697);
let v699 = v698;
if (rt_eq(p_space, "")) {
let v701 = rt_concat("g_", v693);
v699 = v701;
}
let v702 = g_key("symbol", v693);
rt_put(p_t, v702, v699);
let v703 = g_key("space", v693);
rt_put(p_t, v703, p_space);
let v704 = g_accept(p_t, "<");
let v705 = v704;
if (v705) {
let v707 = g_identifier(p_t);
let v708 = v707;
rt_put(p_t, "typeVar", v708);
rt_put(p_t, "concrete", "Generic");
let v709 = g_key("generic", v693);
rt_put(p_t, v709, v708);
let v710 = g_accept(p_t, ":");
if (v710) {
let v712 = g_identifier(p_t);
let v713 = v712;
let v714 = g_key("interface", v713);
let v715 = rt_lookup(p_t, v714);
if (rt_eq(v715, "")) {
g_error(p_t, "unknown interface bound");
}
let v717 = g_key("constraint", v693);
rt_put(p_t, v717, v713);
}
g_requireToken(p_t, ">");
let v718 = g_key("template", v693);
let v719 = rt_lookup(p_t, "pos");
rt_put(p_t, v718, v719);
}
let v720 = g_signature(p_t, v693);
let v721 = v720;
rt_put(p_t, "typeVar", "");
if (v705) {
let v723 = g_key("param", v693);
let v724 = g_key(v723, "0");
let v725 = rt_lookup(p_t, v724);
let v726 = v725;
let v727 = g_key("parameter", v693);
let v728 = g_key(v727, v726);
let v729 = rt_lookup(p_t, v728);
if (!rt_eq(v729, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v731 = rt_digits(v652);
let v732 = g_key("function", v731);
rt_put(p_t, v732, v693);
let v733 = g_key("header", v693);
rt_put(p_t, v733, v721);
let v734 = g_key("body", v693);
let v735 = rt_lookup(p_t, "pos");
rt_put(p_t, v734, v735);
let v736 = g_native(p_t);
let v737 = v736;
if (v737) {
v737 = (!v705); }
if (v737) {
let v739 = rt_lookup(p_t, "prototypes");
let v740 = g_cat(v739, v721, ";\n");
rt_put(p_t, "prototypes", v740);
}
let v741 = rt_add(v652, 1n);
v652 = v741;
g_requireToken(p_t, "{");
let v742 = 1n;
while (true) {
if (!((v742>0n))) break;
let v744 = g_take(p_t);
let v745 = v744;
if (rt_eq(v745, "{")) {
let v747 = rt_add(v742, 1n);
v742 = v747;
}
if (rt_eq(v745, "}")) {
let v749 = rt_sub(v742, 1n);
v742 = v749;
}
}
}
}
}
}
}
return v652;
}
function g_fresh(p_t) {
let v752 = rt_lookup(p_t, "counter");
let v753 = rt_number(v752);
let v754 = rt_add(v753, 1n);
let v755 = rt_digits(v754);
let v756 = v755;
rt_put(p_t, "counter", v756);
let v757 = rt_concat("v", v756);
return v757;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v760 = rt_lookup(p_t, "scope");
let v761 = g_key(v760, p_name);
let v762 = v761;
let v763 = rt_lookup(p_t, v762);
if (!rt_eq(v763, "")) {
let v765 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v765);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v762, p_code);
let v767 = g_key("kind", p_code);
rt_put(p_t, v767, p_k);
if (p_mutable) {
let v769 = g_key("mut", p_code);
rt_put(p_t, v769, "yes");
}
}
function g_variable(p_t, p_name, p_token) {
let v772 = rt_lookup(p_t, "scope");
let v773 = v772;
while (true) {
if (!(!rt_eq(v773, ""))) break;
let v775 = g_key(v773, p_name);
let v776 = rt_lookup(p_t, v775);
let v777 = v776;
if (!rt_eq(v777, "")) {
let v779 = g_key("kind", v777);
let v780 = rt_lookup(p_t, v779);
let v781 = g_Expr(v780, v777);
return v781;
}
let v782 = g_key("parent", v773);
let v783 = rt_lookup(p_t, v782);
v773 = v783;
}
let v784 = rt_concat("unknown variable ", p_name);
g_errorAt(p_t, p_token, v784);
let v785 = g_Expr("Unit", "");
return v785;
}
function g_storeTemp(p_t, p_k, p_code) {
if (rt_eq(p_k, "Unit")) {
let v789 = rt_concat(p_code, ";");
g_emit(p_t, v789);
let v790 = g_Expr("Unit", "");
return v790;
}
let v791 = g_fresh(p_t);
let v792 = v791;
let v793 = g_declaration(p_t, p_k, v792);
let v794 = rt_concat(p_code, ";");
let v795 = g_cat(v793, " = ", v794);
g_emit(p_t, v795);
let v796 = g_Expr(p_k, v792);
return v796;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v799 = g_native(p_t);
if (v799) {
let v801 = g_typename(p_k);
let v802 = g_cat("(", v801, "){");
let v803 = v802;
if (p_ok) {
let v805 = rt_concat(v803, ".ok=true,.val=");
let v806 = g_cat(v805, p_value, "}");
return v806;
}
let v807 = rt_concat(v803, ".ok=false,.err=");
let v808 = g_cat(v807, p_value, "}");
return v808;
}
if (p_ok) {
let v810 = g_cat("({ok:true,val:", p_value, "})");
return v810;
}
let v811 = g_cat("({ok:false,err:", p_value, "})");
return v811;
}
function g_specialize(p_t, p_name, p_k) {
let v814 = g_key("generic", p_name);
let v815 = rt_lookup(p_t, v814);
let v816 = v815;
if (rt_eq(v816, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v819 = g_key("constraint", p_name);
let v820 = rt_lookup(p_t, v819);
let v821 = v820;
let v822 = !rt_eq(v821, "");
if (v822) {
let v823 = g_key("impl", v821);
let v824 = g_key(v823, p_k);
let v825 = rt_lookup(p_t, v824);
v822 = rt_eq(v825, ""); }
if (v822) {
let v827 = g_cat(p_k, " does not implement ", v821);
g_error(p_t, v827);
}
let v828 = g_key(p_name, p_k);
let v829 = v828;
let v830 = g_key("fn", v829);
let v831 = rt_lookup(p_t, v830);
if (!rt_eq(v831, "")) {
return v829;
}
let v833 = rt_lookup(p_t, "count");
let v834 = v833;
let v835 = rt_lookup(p_t, "pos");
let v836 = v835;
let v837 = rt_lookup(p_t, "typeVar");
let v838 = v837;
let v839 = rt_lookup(p_t, "concrete");
let v840 = v839;
rt_put(p_t, "typeVar", v816);
rt_put(p_t, "concrete", p_k);
let v841 = g_key("template", p_name);
let v842 = rt_lookup(p_t, v841);
rt_put(p_t, "pos", v842);
let v843 = g_key("symbol", v829);
let v844 = rt_concat("instance_", v834);
rt_put(p_t, v843, v844);
let v845 = g_signature(p_t, v829);
let v846 = v845;
let v847 = g_key("function", v834);
rt_put(p_t, v847, v829);
let v848 = g_key("header", v829);
rt_put(p_t, v848, v846);
let v849 = g_key("body", v829);
let v850 = rt_lookup(p_t, "pos");
rt_put(p_t, v849, v850);
let v851 = g_key("space", v829);
let v852 = g_key("space", p_name);
let v853 = rt_lookup(p_t, v852);
rt_put(p_t, v851, v853);
let v854 = g_key("substitution", v829);
rt_put(p_t, v854, v816);
let v855 = g_key("actual", v829);
rt_put(p_t, v855, p_k);
let v856 = rt_number(v834);
let v857 = rt_add(v856, 1n);
let v858 = rt_digits(v857);
rt_put(p_t, "count", v858);
let v859 = g_native(p_t);
if (v859) {
let v861 = rt_lookup(p_t, "prototypes");
let v862 = g_cat(v861, v846, ";\n");
rt_put(p_t, "prototypes", v862);
}
rt_put(p_t, "typeVar", v838);
rt_put(p_t, "concrete", v840);
rt_put(p_t, "pos", v836);
return v829;
}
function g_showTypes(p_types) {
let v865 = rt_dictionary();
let v866 = v865;
let v867 = 0n;
let v868 = 0n;
while (true) {
let v869 = rt_bytes(p_types);
if (!((v868<v869))) break;
let v871 = rt_byteAt(p_types, v868);
if ((v871==58n)) {
if ((v867!=0n)) {
rt_pushText(v866, ", ");
}
let v874 = rt_cut(p_types, v867, v868);
rt_pushText(v866, v874);
let v875 = rt_add(v868, 1n);
v867 = v875;
}
let v876 = rt_add(v868, 1n);
v868 = v876;
}
let v877 = rt_finish(v866);
let v878 = g_cat("(", v877, ")");
return v878;
}
function g_call(p_t, p_original, p_receiver, p_token) {
let v881 = "";
let v882 = "";
let v883 = p_receiver.m_kind;
if (!rt_eq(v883, "")) {
let v885 = rt_concat(v883, ":");
v881 = v885;
v882 = p_receiver.m_code;
}
let v886 = g_accept(p_t, ")");
if ((!v886)) {
let v888 = true;
while (true) {
if (!(v888)) break;
let v890 = g_expression(p_t, 1n);
let v891 = v890;
if (rt_eq(v891.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v883, "")) {
v883 = v891.m_kind;
}
if (!rt_eq(v882, "")) {
let v895 = rt_concat(v882, ", ");
v882 = v895;
}
let v896 = rt_concat(v882, v891.m_code);
v882 = v896;
let v897 = g_cat(v881, v891.m_kind, ":");
v881 = v897;
let v898 = g_accept(p_t, ",");
v888 = v898;
}
g_requireToken(p_t, ")");
}
let v899 = g_parsingTemplate(p_t);
if (v899) {
let v901 = g_Expr("Generic", "");
return v901;
}
let v902 = g_specialize(p_t, p_original, v883);
let v903 = v902;
let v904 = rt_eq(v903, "Ok");
if (!v904) {
v904 = rt_eq(v903, "Err"); }
if (v904) {
let v906 = rt_lookup(p_t, "return");
let v907 = v906;
let v908 = g_key("payload", v907);
let v909 = rt_lookup(p_t, v908);
let v910 = v909;
if (rt_eq(v910, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v903, "Ok")) {
let v913 = rt_concat(v910, ":");
g_same(p_t, v913, v881);
}
else {
g_same(p_t, "Str:", v881);
}
let v915 = g_variant(p_t, v907, rt_eq(v903, "Ok"), v882);
let v916 = g_storeTemp(p_t, v907, v915);
return v916;
}
if (rt_eq(v903, "print")) {
let v918 = !rt_eq(v881, "F32:");
if (v918) {
v918 = !rt_eq(v881, "F64:"); }
let v919 = v918;
if (v919) {
v919 = !rt_eq(v881, "Int:"); }
let v920 = v919;
if (v920) {
v920 = !rt_eq(v881, "UInt:"); }
let v921 = v920;
if (v921) {
v921 = !rt_eq(v881, "Byte:"); }
let v922 = v921;
if (v922) {
v922 = !rt_eq(v881, "Str:"); }
let v923 = v922;
if (v923) {
v923 = !rt_eq(v881, "Bool:"); }
if (v923) {
g_error(p_t, "print expects one scalar");
}
let v925 = "rt_printStr";
if (rt_eq(v881, "Int:")) {
v925 = "rt_printInt";
}
let v927 = rt_eq(v881, "UInt:");
if (!v927) {
v927 = rt_eq(v881, "Byte:"); }
if (v927) {
v925 = "rt_printUInt";
}
if (rt_eq(v881, "Bool:")) {
v925 = "rt_printBool";
}
if (rt_eq(v881, "F32:")) {
v925 = "rt_printF32";
}
if (rt_eq(v881, "F64:")) {
v925 = "rt_printF64";
}
let v932 = rt_concat(v882, ")");
let v933 = g_cat(v925, "(", v932);
let v934 = g_storeTemp(p_t, "Unit", v933);
return v934;
}
let v935 = g_key("fn", v903);
let v936 = rt_lookup(p_t, v935);
let v937 = v936;
if (rt_eq(v937, "")) {
let v939 = rt_concat("unknown function ", p_original);
g_errorAt(p_t, p_token, v939);
}
let v940 = g_key("params", v903);
let v941 = rt_lookup(p_t, v940);
let v942 = v941;
if (!rt_eq(v942, v881)) {
let v944 = g_showTypes(v942);
let v945 = rt_concat("expected ", v944);
let v946 = g_showTypes(v881);
let v947 = g_cat(v945, ", got ", v946);
g_errorAt(p_t, p_token, v947);
}
let v948 = g_key("symbol", v903);
let v949 = rt_lookup(p_t, v948);
let v950 = v949;
if (rt_eq(v950, "")) {
let v952 = rt_concat("g_", v903);
v950 = v952;
}
let v953 = g_key("builtin", v903);
let v954 = rt_lookup(p_t, v953);
if (!rt_eq(v954, "")) {
let v956 = rt_concat("rt_", v903);
v950 = v956;
let v957 = rt_bytes(v903);
let v958 = (v957>4n);
if (v958) {
let v959 = rt_cut(v903, 0n, 4n);
v958 = rt_eq(v959, "ui::"); }
if (v958) {
let v961 = rt_bytes(v903);
let v962 = rt_cut(v903, 4n, v961);
let v963 = rt_concat("ui.", v962);
v950 = v963;
}
}
let v964 = g_native(p_t);
let v965 = v964;
if (v965) {
let v966 = g_key("struct", v903);
let v967 = rt_lookup(p_t, v966);
v965 = !rt_eq(v967, ""); }
if (v965) {
let v969 = g_cat("(R_", v903, "){");
let v970 = g_cat(v969, v882, "}");
let v971 = g_storeTemp(p_t, v937, v970);
return v971;
}
let v972 = rt_concat(v882, ")");
let v973 = g_cat(v950, "(", v972);
let v974 = g_storeTemp(p_t, v937, v973);
return v974;
}
function g_listLiteral(p_t) {
let v977 = "";
let v978 = 0n;
let v979 = true;
while (true) {
let v980 = v979;
if (v980) {
let v981 = g_peek(p_t);
v980 = !rt_eq(v981, "]"); }
if (!(v980)) break;
let v983 = g_expression(p_t, 1n);
let v984 = v983;
g_same(p_t, "Int", v984.m_kind);
if ((v978>0n)) {
let v986 = rt_concat(v977, ", ");
v977 = v986;
}
let v987 = rt_concat(v977, v984.m_code);
v977 = v987;
let v988 = rt_add(v978, 1n);
v978 = v988;
let v989 = g_accept(p_t, ",");
v979 = v989;
}
g_requireToken(p_t, "]");
let v990 = g_native(p_t);
if ((!v990)) {
let v992 = g_cat("[", v977, "]");
let v993 = g_storeTemp(p_t, "Ints", v992);
return v993;
}
if ((v978==0n)) {
let v995 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v995;
}
let v996 = g_cat("rt_list((Int[]){", v977, "}, ");
let v997 = v996;
let v998 = rt_digits(v978);
let v999 = g_cat(v997, v998, ")");
let v1000 = g_storeTemp(p_t, "Ints", v999);
return v1000;
}
function g_quoteToken(p_t, p_word) {
let v1003 = g_native(p_t);
let v1004 = v1003;
let v1005 = rt_lookup(p_t, "web");
let v1006 = rt_eq(v1005, "yes");
let v1007 = (!v1004);
if (v1007) {
v1007 = (!v1006); }
if (v1007) {
return p_word;
}
let v1009 = rt_dictionary();
let v1010 = v1009;
let v1011 = 0n;
let v1012 = 0n;
while (true) {
let v1013 = rt_bytes(p_word);
if (!((v1012<v1013))) break;
let v1015 = rt_byteAt(p_word, v1012);
let v1016 = v1015;
let v1017 = v1004;
if (v1017) {
v1017 = (v1016==63n); }
let v1018 = v1017;
if (!v1018) {
let v1019 = v1006;
if (v1019) {
v1019 = (v1016==60n); }
v1018 = v1019; }
if (v1018) {
let v1021 = rt_cut(p_word, v1011, v1012);
rt_pushText(v1010, v1021);
if (v1004) {
rt_pushText(v1010, "\\?");
}
else {
rt_pushText(v1010, "\\x3c");
}
let v1024 = rt_add(v1012, 1n);
v1011 = v1024;
}
let v1025 = rt_add(v1012, 1n);
v1012 = v1025;
}
let v1026 = rt_cut(p_word, v1011, v1012);
rt_pushText(v1010, v1026);
let v1027 = rt_finish(v1010);
return v1027;
}
function g_atom(p_t) {
let v1030 = g_accept(p_t, "[");
if (v1030) {
let v1032 = g_listLiteral(p_t);
return v1032;
}
let v1033 = g_accept(p_t, "(");
if (v1033) {
let v1035 = g_expression(p_t, 1n);
let v1036 = v1035;
g_requireToken(p_t, ")");
return v1036;
}
let v1037 = g_accept(p_t, "!");
if (v1037) {
let v1039 = g_expression(p_t, 7n);
let v1040 = v1039;
g_same(p_t, "Bool", v1040.m_kind);
let v1041 = g_cat("(!", v1040.m_code, ")");
let v1042 = g_Expr("Bool", v1041);
return v1042;
}
let v1043 = g_accept(p_t, "-");
if (v1043) {
let v1045 = g_expression(p_t, 7n);
let v1046 = v1045;
let v1047 = g_parsingTemplate(p_t);
let v1048 = v1047;
if (v1048) {
v1048 = rt_eq(v1046.m_kind, "Generic"); }
if (v1048) {
return v1046;
}
let v1050 = g_floating(v1046.m_kind);
if (v1050) {
let v1052 = g_cat("(-", v1046.m_code, ")");
let v1053 = g_Expr(v1046.m_kind, v1052);
return v1053;
}
g_same(p_t, "Int", v1046.m_kind);
let v1054 = g_cat("rt_neg(", v1046.m_code, ")");
let v1055 = g_storeTemp(p_t, "Int", v1054);
return v1055;
}
let v1056 = g_peek(p_t);
let v1057 = v1056;
let v1058 = rt_eq(v1057, "true");
if (!v1058) {
v1058 = rt_eq(v1057, "false"); }
if (v1058) {
let v1060 = g_take(p_t);
let v1061 = g_Expr("Bool", v1060);
return v1061;
}
let v1062 = rt_byteAt(v1057, 0n);
let v1063 = g_digit(v1062);
if (v1063) {
let v1065 = g_take(p_t);
let v1066 = g_key("floatKind", v1057);
let v1067 = rt_lookup(p_t, v1066);
let v1068 = v1067;
if (!rt_eq(v1068, "")) {
let v1070 = g_key("floatValue", v1057);
let v1071 = rt_lookup(p_t, v1070);
let v1072 = v1071;
if (rt_eq(v1068, "F32")) {
let v1074 = g_cat("rt_f32(", v1072, ")");
let v1075 = g_Expr(v1068, v1074);
return v1075;
}
let v1076 = g_Expr(v1068, v1072);
return v1076;
}
let v1077 = "Int";
let v1078 = v1057;
let v1079 = rt_bytes(v1057);
let v1080 = v1079;
let v1081 = rt_sub(v1080, 1n);
let v1082 = rt_byteAt(v1057, v1081);
if ((v1082==117n)) {
v1077 = "UInt";
let v1084 = rt_sub(v1080, 1n);
let v1085 = rt_cut(v1057, 0n, v1084);
v1078 = v1085;
}
else {
let v1086 = rt_sub(v1080, 2n);
let v1087 = rt_byteAt(v1057, v1086);
if ((v1087==117n)) {
v1077 = "Byte";
let v1089 = rt_sub(v1080, 2n);
let v1090 = rt_cut(v1057, 0n, v1089);
v1078 = v1090;
}
}
let v1091 = g_native(p_t);
if ((!v1091)) {
let v1093 = rt_concat(v1078, "n");
let v1094 = g_Expr(v1077, v1093);
return v1094;
}
if (rt_eq(v1077, "Int")) {
let v1096 = g_cat("INT64_C(", v1078, ")");
let v1097 = g_Expr(v1077, v1096);
return v1097;
}
let v1098 = g_cat("UINT64_C(", v1078, ")");
let v1099 = g_Expr(v1077, v1098);
return v1099;
}
let v1100 = rt_byteAt(v1057, 0n);
if ((v1100==34n)) {
let v1102 = g_take(p_t);
let v1103 = g_quoteToken(p_t, v1102);
let v1104 = g_Expr("Str", v1103);
return v1104;
}
let v1105 = rt_lookup(p_t, "pos");
let v1106 = v1105;
let v1107 = g_identifier(p_t);
let v1108 = v1107;
let v1109 = g_accept(p_t, "::");
if (v1109) {
let v1111 = g_identifier(p_t);
let v1112 = g_cat(v1108, "::", v1111);
v1108 = v1112;
}
let v1113 = g_accept(p_t, "(");
if (v1113) {
let v1115 = rt_lookup(p_t, "currentSpace");
let v1116 = rt_concat(v1115, v1108);
let v1117 = v1116;
let v1118 = g_key("fn", v1117);
let v1119 = rt_lookup(p_t, v1118);
if (!rt_eq(v1119, "")) {
v1108 = v1117;
}
let v1121 = g_Expr("", "");
let v1122 = g_call(p_t, v1108, v1121, v1106);
return v1122;
}
let v1123 = g_variable(p_t, v1108, v1106);
return v1123;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1128 = rt_eq(p_op, "==");
if (!v1128) {
v1128 = rt_eq(p_op, "!="); }
if (v1128) {
return 3n;
}
let v1130 = rt_eq(p_op, "<");
if (!v1130) {
v1130 = rt_eq(p_op, ">"); }
let v1131 = v1130;
if (!v1131) {
v1131 = rt_eq(p_op, "<="); }
let v1132 = v1131;
if (!v1132) {
v1132 = rt_eq(p_op, ">="); }
if (v1132) {
return 4n;
}
let v1134 = rt_eq(p_op, "+");
if (!v1134) {
v1134 = rt_eq(p_op, "-"); }
if (v1134) {
return 5n;
}
let v1136 = rt_eq(p_op, "*");
if (!v1136) {
v1136 = rt_eq(p_op, "/"); }
let v1137 = v1136;
if (!v1137) {
v1137 = rt_eq(p_op, "%"); }
if (v1137) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
let v1141 = g_parsingTemplate(p_t);
let v1142 = v1141;
if (v1142) {
let v1143 = rt_eq(p_a.m_kind, "Generic");
if (!v1143) {
v1143 = rt_eq(p_b.m_kind, "Generic"); }
v1142 = v1143; }
if (v1142) {
let v1145 = g_Expr("Generic", "");
return v1145;
}
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1146 = g_floating(p_a.m_kind);
if (v1146) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1149 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1150 = g_cat("(", v1149, ")");
let v1151 = v1150;
let v1152 = g_precedence(p_op);
if ((v1152<=4n)) {
let v1154 = g_Expr("Bool", v1151);
return v1154;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1156 = g_cat("rt_f32(", v1151, ")");
v1151 = v1156;
}
let v1157 = g_storeTemp(p_t, p_a.m_kind, v1151);
return v1157;
}
let v1158 = rt_eq(p_op, "==");
if (!v1158) {
v1158 = rt_eq(p_op, "!="); }
if (v1158) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1161 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1161 = "!rt_eq(";
}
let v1163 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1164 = g_cat(v1161, v1163, ")");
let v1165 = g_Expr("Bool", v1164);
return v1165;
}
let v1166 = g_scalarInt(p_a.m_kind);
let v1167 = (!v1166);
if (v1167) {
v1167 = !rt_eq(p_a.m_kind, "Bool"); }
if (v1167) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1170 = g_scalarInt(p_a.m_kind);
if ((!v1170)) {
g_error(p_t, "expected integer operands");
}
}
let v1172 = g_precedence(p_op);
if ((v1172<=4n)) {
let v1174 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1175 = g_cat("(", v1174, ")");
let v1176 = g_Expr("Bool", v1175);
return v1176;
}
let v1177 = "add";
if (rt_eq(p_op, "-")) {
v1177 = "sub";
}
if (rt_eq(p_op, "*")) {
v1177 = "mul";
}
if (rt_eq(p_op, "/")) {
v1177 = "div";
}
if (rt_eq(p_op, "%")) {
v1177 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1183 = g_cat(p_a.m_kind, "_", v1177);
v1177 = v1183;
}
let v1184 = g_cat("rt_", v1177, "(");
let v1185 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1186 = g_cat(v1184, v1185, ")");
let v1187 = g_storeTemp(p_t, p_a.m_kind, v1186);
return v1187;
}
function g_expression(p_t, p_minRank) {
let v1190 = g_atom(p_t);
let v1191 = v1190;
while (true) {
let v1192 = g_peek(p_t);
let v1193 = rt_eq(v1192, ".");
if (!v1193) {
let v1194 = g_peek(p_t);
v1193 = rt_eq(v1194, "["); }
if (!(v1193)) break;
let v1196 = g_accept(p_t, "[");
if (v1196) {
g_same(p_t, "Ints", v1191.m_kind);
let v1198 = g_expression(p_t, 1n);
let v1199 = v1198;
g_same(p_t, "Int", v1199.m_kind);
g_requireToken(p_t, "]");
let v1200 = g_cat(v1191.m_code, ", ", v1199.m_code);
let v1201 = g_cat("rt_index(", v1200, ")");
let v1202 = g_storeTemp(p_t, "Int", v1201);
v1191 = v1202;
}
else {
g_requireToken(p_t, ".");
let v1204 = rt_lookup(p_t, "pos");
let v1205 = v1204;
let v1206 = g_identifier(p_t);
let v1207 = v1206;
let v1208 = g_accept(p_t, "(");
if (v1208) {
let v1210 = g_cat(v1191.m_kind, "::", v1207);
let v1211 = g_call(p_t, v1210, v1191, v1205);
v1191 = v1211;
}
else {
let v1212 = g_parsingTemplate(p_t);
if (v1212) {
let v1214 = g_Expr("Generic", "");
v1191 = v1214;
}
else {
let v1216 = g_key("field", v1191.m_kind);
let v1217 = g_key(v1216, v1207);
let v1218 = rt_lookup(p_t, v1217);
let v1219 = v1218;
if (rt_eq(v1219, "")) {
let v1221 = rt_concat("unknown field ", v1207);
g_errorAt(p_t, v1205, v1221);
}
let v1222 = g_cat(v1191.m_code, ".m_", v1207);
let v1223 = g_Expr(v1219, v1222);
v1191 = v1223;
}
}
}
}
while (true) {
let v1224 = g_peek(p_t);
let v1225 = g_precedence(v1224);
if (!((v1225>=p_minRank))) break;
let v1227 = g_take(p_t);
let v1228 = v1227;
let v1229 = g_precedence(v1228);
let v1230 = v1229;
if ((v1230<=2n)) {
g_same(p_t, "Bool", v1191.m_kind);
let v1232 = g_storeTemp(p_t, "Bool", v1191.m_code);
let v1233 = v1232;
let v1234 = v1233.m_code;
if (rt_eq(v1228, "||")) {
let v1236 = rt_concat("!", v1234);
v1234 = v1236;
}
let v1237 = g_cat("if (", v1234, ") {");
g_emit(p_t, v1237);
let v1238 = rt_add(v1230, 1n);
let v1239 = g_expression(p_t, v1238);
let v1240 = v1239;
g_same(p_t, "Bool", v1240.m_kind);
let v1241 = rt_concat(v1240.m_code, "; }");
let v1242 = g_cat(v1233.m_code, " = ", v1241);
g_emit(p_t, v1242);
v1191 = v1233;
}
else {
let v1244 = rt_add(v1230, 1n);
let v1245 = g_expression(p_t, v1244);
let v1246 = v1245;
let v1247 = g_combine(p_t, v1228, v1191, v1246);
v1191 = v1247;
}
}
return v1191;
}
function g_conditional(p_t) {
let v1250 = g_expression(p_t, 1n);
let v1251 = v1250;
g_same(p_t, "Bool", v1251.m_kind);
let v1252 = g_cat("if (", v1251.m_code, ") {");
g_emit(p_t, v1252);
let v1253 = g_block(p_t);
let v1254 = v1253;
g_emit(p_t, "}");
let v1255 = g_accept(p_t, "else");
if ((!v1255)) {
return false;
}
g_emit(p_t, "else {");
let v1257 = false;
let v1258 = g_accept(p_t, "if");
if (v1258) {
let v1260 = g_conditional(p_t);
v1257 = v1260;
}
else {
let v1262 = g_block(p_t);
v1257 = v1262;
}
g_emit(p_t, "}");
let v1263 = v1254;
if (v1263) {
v1263 = v1257; }
return v1263;
}
function g_matchArms(p_t) {
let v1266 = g_expression(p_t, 1n);
let v1267 = v1266;
let v1268 = g_storeTemp(p_t, v1267.m_kind, v1267.m_code);
let v1269 = v1268;
g_requireToken(p_t, "{");
let v1270 = rt_dictionary();
let v1271 = v1270;
let v1272 = true;
let v1273 = false;
let v1274 = true;
while (true) {
let v1275 = g_peek(p_t);
if (!(!rt_eq(v1275, "}"))) break;
if (v1273) {
g_error(p_t, "unreachable match arm");
}
let v1278 = "";
if ((!v1272)) {
v1278 = "else ";
}
let v1280 = rt_lookup(p_t, "scope");
let v1281 = v1280;
let v1282 = g_key("payload", v1269.m_kind);
let v1283 = rt_lookup(p_t, v1282);
let v1284 = v1283;
let v1285 = g_accept(p_t, "_");
if (v1285) {
v1273 = true;
let v1287 = rt_concat(v1278, "{");
g_emit(p_t, v1287);
}
else {
let v1288 = !rt_eq(v1284, "");
if (!v1288) {
let v1289 = g_parsingTemplate(p_t);
let v1290 = v1289;
if (v1290) {
let v1291 = g_peek(p_t);
let v1292 = rt_eq(v1291, "Ok");
if (!v1292) {
let v1293 = g_peek(p_t);
v1292 = rt_eq(v1293, "Err"); }
v1290 = v1292; }
v1288 = v1290; }
if (v1288) {
let v1295 = g_take(p_t);
let v1296 = v1295;
let v1297 = !rt_eq(v1296, "Ok");
if (v1297) {
v1297 = !rt_eq(v1296, "Err"); }
if (v1297) {
g_error(p_t, "expected Ok or Err");
}
let v1299 = rt_lookup(v1271, v1296);
if (!rt_eq(v1299, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1271, v1296, "yes");
g_requireToken(p_t, "(");
let v1301 = g_identifier(p_t);
let v1302 = v1301;
g_requireToken(p_t, ")");
let v1303 = g_fresh(p_t);
let v1304 = v1303;
let v1305 = g_key("parent", v1304);
rt_put(p_t, v1305, v1281);
rt_put(p_t, "scope", v1304);
let v1306 = rt_concat(v1269.m_code, ".ok");
let v1307 = v1306;
if (rt_eq(v1296, "Err")) {
let v1309 = rt_concat("!", v1307);
v1307 = v1309;
}
if (v1272) {
let v1311 = g_cat("if (", v1307, ") {");
g_emit(p_t, v1311);
}
else {
g_emit(p_t, "else {");
v1273 = true;
}
let v1313 = g_parsingTemplate(p_t);
if (v1313) {
let v1315 = g_fresh(p_t);
g_bind(p_t, v1302, "Generic", v1315, false);
}
else {
if (rt_eq(v1296, "Ok")) {
let v1317 = rt_concat(v1269.m_code, ".val");
g_bind(p_t, v1302, v1284, v1317, false);
}
else {
let v1319 = rt_concat(v1269.m_code, ".err");
g_bind(p_t, v1302, "Str", v1319, false);
}
}
}
else {
let v1321 = g_accept(p_t, "-");
let v1322 = v1321;
let v1323 = g_peek(p_t);
let v1324 = v1323;
let v1325 = rt_byteAt(v1324, 0n);
let v1326 = g_digit(v1325);
let v1327 = (!v1326);
if (v1327) {
let v1328 = rt_byteAt(v1324, 0n);
v1327 = (v1328!=34n); }
let v1329 = v1327;
if (v1329) {
v1329 = !rt_eq(v1324, "true"); }
let v1330 = v1329;
if (v1330) {
v1330 = !rt_eq(v1324, "false"); }
if (v1330) {
g_error(p_t, "expected literal or _");
}
let v1332 = g_key("floatKind", v1324);
let v1333 = rt_lookup(p_t, v1332);
if (!rt_eq(v1333, "")) {
g_error(p_t, "floating-point patterns are unsupported");
}
let v1335 = g_atom(p_t);
let v1336 = v1335;
let v1337 = v1324;
if (v1322) {
g_same(p_t, "Int", v1336.m_kind);
let v1339 = rt_concat("-", v1336.m_code);
let v1340 = g_Expr("Int", v1339);
v1336 = v1340;
if (!rt_eq(v1324, "0")) {
let v1342 = rt_concat("-", v1324);
v1337 = v1342;
}
}
let v1343 = rt_lookup(v1271, v1337);
if (!rt_eq(v1343, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1271, v1337, "yes");
let v1345 = g_combine(p_t, "==", v1269, v1336);
let v1346 = v1345;
let v1347 = rt_lookup(v1271, "true");
let v1348 = !rt_eq(v1347, "");
if (v1348) {
let v1349 = rt_lookup(v1271, "false");
v1348 = !rt_eq(v1349, ""); }
if (v1348) {
v1273 = true;
g_emit(p_t, "else {");
}
else {
let v1352 = rt_concat(v1278, "if (");
let v1353 = g_cat(v1352, v1346.m_code, ") {");
g_emit(p_t, v1353);
}
}
}
g_requireToken(p_t, "=>");
let v1354 = g_block(p_t);
if ((!v1354)) {
v1274 = false;
}
rt_put(p_t, "scope", v1281);
g_emit(p_t, "}");
v1272 = false;
let v1356 = g_peek(p_t);
if (!rt_eq(v1356, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1273)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v1359 = g_take(p_t);
return v1274;
}
function g_statement(p_t) {
let v1362 = g_accept(p_t, "match");
if (v1362) {
let v1364 = g_matchArms(p_t);
return v1364;
}
let v1365 = g_accept(p_t, "if");
if (v1365) {
let v1367 = g_conditional(p_t);
return v1367;
}
let v1368 = g_accept(p_t, "while");
if (v1368) {
g_emit(p_t, "while (true) {");
let v1370 = g_expression(p_t, 1n);
let v1371 = v1370;
g_same(p_t, "Bool", v1371.m_kind);
let v1372 = g_cat("if (!(", v1371.m_code, ")) break;");
g_emit(p_t, v1372);
let v1373 = g_block(p_t);
g_emit(p_t, "}");
return false;
}
let v1374 = g_accept(p_t, "return");
if (v1374) {
let v1376 = rt_lookup(p_t, "return");
let v1377 = v1376;
let v1378 = g_peek(p_t);
if (rt_eq(v1378, ";")) {
g_same(p_t, v1377, "Unit");
g_emit(p_t, "return;");
}
else {
let v1381 = g_expression(p_t, 1n);
let v1382 = v1381;
if (rt_eq(v1382.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v1377, v1382.m_kind);
let v1384 = g_cat("return ", v1382.m_code, ";");
g_emit(p_t, v1384);
}
g_requireToken(p_t, ";");
return true;
}
let v1385 = g_peek(p_t);
let v1386 = rt_eq(v1385, "var");
if (!v1386) {
let v1387 = g_peek(p_t);
v1386 = rt_eq(v1387, "let"); }
if (v1386) {
let v1389 = g_take(p_t);
let v1390 = rt_eq(v1389, "var");
let v1391 = g_identifier(p_t);
let v1392 = v1391;
let v1393 = "";
let v1394 = g_accept(p_t, ":");
if (v1394) {
let v1396 = g_kindOf(p_t);
v1393 = v1396;
}
g_requireToken(p_t, "=");
let v1397 = g_expression(p_t, 1n);
let v1398 = v1397;
let v1399 = g_accept(p_t, "?");
if (v1399) {
let v1401 = rt_lookup(p_t, "return");
let v1402 = v1401;
let v1403 = g_key("payload", v1398.m_kind);
let v1404 = rt_lookup(p_t, v1403);
let v1405 = v1404;
let v1406 = g_parsingTemplate(p_t);
if (v1406) {
let v1408 = g_Expr("Generic", "");
v1398 = v1408;
}
else {
let v1410 = rt_eq(v1405, "");
if (!v1410) {
let v1411 = g_key("payload", v1402);
let v1412 = rt_lookup(p_t, v1411);
v1410 = rt_eq(v1412, ""); }
if (v1410) {
g_error(p_t, "? needs a Result value and return type");
}
let v1414 = rt_concat(v1398.m_code, ".err");
let v1415 = g_variant(p_t, v1402, false, v1414);
let v1416 = v1415;
let v1417 = g_cat("if (!", v1398.m_code, ".ok) return ");
let v1418 = g_cat(v1417, v1416, ";");
g_emit(p_t, v1418);
let v1419 = rt_concat(v1398.m_code, ".val");
let v1420 = g_Expr(v1405, v1419);
v1398 = v1420;
}
}
if (!rt_eq(v1393, "")) {
g_same(p_t, v1393, v1398.m_kind);
}
let v1422 = g_fresh(p_t);
let v1423 = v1422;
g_bind(p_t, v1392, v1398.m_kind, v1423, v1390);
let v1424 = g_declaration(p_t, v1398.m_kind, v1423);
let v1425 = rt_concat(v1398.m_code, ";");
let v1426 = g_cat(v1424, " = ", v1425);
g_emit(p_t, v1426);
}
else {
let v1428 = rt_lookup(p_t, "pos");
let v1429 = rt_number(v1428);
let v1430 = rt_add(v1429, 1n);
let v1431 = rt_digits(v1430);
let v1432 = rt_lookup(p_t, v1431);
let v1433 = v1432;
let v1434 = rt_eq(v1433, "=");
if (!v1434) {
v1434 = rt_eq(v1433, "+="); }
let v1435 = v1434;
if (!v1435) {
v1435 = rt_eq(v1433, "-="); }
let v1436 = v1435;
if (!v1436) {
v1436 = rt_eq(v1433, "*="); }
if (v1436) {
let v1438 = rt_lookup(p_t, "pos");
let v1439 = v1438;
let v1440 = g_identifier(p_t);
let v1441 = g_variable(p_t, v1440, v1439);
let v1442 = v1441;
let v1443 = g_key("mut", v1442.m_code);
let v1444 = rt_lookup(p_t, v1443);
if (rt_eq(v1444, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v1446 = g_take(p_t);
let v1447 = v1446;
let v1448 = g_expression(p_t, 1n);
let v1449 = v1448;
g_same(p_t, v1442.m_kind, v1449.m_kind);
if (!rt_eq(v1447, "=")) {
let v1451 = rt_cut(v1447, 0n, 1n);
let v1452 = g_combine(p_t, v1451, v1442, v1449);
v1449 = v1452;
}
let v1453 = rt_concat(v1449.m_code, ";");
let v1454 = g_cat(v1442.m_code, " = ", v1453);
g_emit(p_t, v1454);
}
else {
let v1456 = g_expression(p_t, 1n);
}
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v1459 = rt_lookup(p_t, "scope");
let v1460 = v1459;
let v1461 = g_fresh(p_t);
let v1462 = v1461;
let v1463 = g_key("parent", v1462);
rt_put(p_t, v1463, v1460);
rt_put(p_t, "scope", v1462);
let v1464 = false;
while (true) {
let v1465 = g_peek(p_t);
if (!(!rt_eq(v1465, "}"))) break;
if (v1464) {
g_error(p_t, "unreachable statement");
}
let v1468 = g_statement(p_t);
v1464 = v1468;
}
let v1469 = g_take(p_t);
rt_put(p_t, "scope", v1460);
return v1464;
}
function g_body(p_t, p_name) {
let v1472 = g_key("body", p_name);
let v1473 = rt_lookup(p_t, v1472);
rt_put(p_t, "pos", v1473);
let v1474 = g_key("space", p_name);
let v1475 = rt_lookup(p_t, v1474);
rt_put(p_t, "currentSpace", v1475);
let v1476 = g_key("generic", p_name);
let v1477 = rt_lookup(p_t, v1476);
let v1478 = v1477;
if (!rt_eq(v1478, "")) {
rt_put(p_t, "parsingTemplate", "yes");
rt_put(p_t, "typeVar", v1478);
rt_put(p_t, "concrete", "Generic");
}
else {
let v1481 = g_key("substitution", p_name);
let v1482 = rt_lookup(p_t, v1481);
rt_put(p_t, "typeVar", v1482);
let v1483 = g_key("actual", p_name);
let v1484 = rt_lookup(p_t, v1483);
rt_put(p_t, "concrete", v1484);
}
let v1485 = g_key("fn", p_name);
let v1486 = rt_lookup(p_t, v1485);
let v1487 = v1486;
rt_put(p_t, "return", v1487);
let v1488 = g_fresh(p_t);
rt_put(p_t, "scope", v1488);
let v1489 = 0n;
let v1490 = g_key("param", p_name);
let v1491 = v1490;
while (true) {
let v1492 = rt_digits(v1489);
let v1493 = g_key(v1491, v1492);
let v1494 = rt_lookup(p_t, v1493);
if (!(!rt_eq(v1494, ""))) break;
let v1496 = rt_digits(v1489);
let v1497 = g_key(v1491, v1496);
let v1498 = rt_lookup(p_t, v1497);
let v1499 = v1498;
let v1500 = g_key("parameter", p_name);
let v1501 = g_key(v1500, v1499);
let v1502 = rt_lookup(p_t, v1501);
let v1503 = rt_concat("p_", v1499);
g_bind(p_t, v1499, v1502, v1503, false);
let v1504 = rt_add(v1489, 1n);
v1489 = v1504;
}
let v1505 = g_key("header", p_name);
let v1506 = rt_lookup(p_t, v1505);
let v1507 = rt_concat(v1506, " {");
g_emit(p_t, v1507);
let v1508 = g_block(p_t);
let v1509 = v1508;
let v1510 = !rt_eq(v1487, "Unit");
if (v1510) {
v1510 = (!v1509); }
if (v1510) {
let v1512 = rt_concat("missing return in ", p_name);
g_error(p_t, v1512);
}
g_emit(p_t, "}");
rt_put(p_t, "parsingTemplate", "");
}
function g_compile(p_file, p_mode, p_css) {
let v1515 = rt_dictionary();
let v1516 = v1515;
rt_put(v1516, "counter", "0");
let v1517 = rt_eq(p_mode, "--web");
let v1518 = rt_eq(p_mode, "--c");
if (!v1518) {
v1518 = rt_eq(p_mode, "--native"); }
let v1519 = v1518;
if (v1519) {
rt_put(v1516, "native", "yes");
}
if (v1517) {
rt_put(v1516, "web", "yes");
}
rt_put(v1516, "nextToken", "5");
let v1522 = rt_readText(p_file);
g_lex(v1516, p_file, v1522);
let v1523 = g_peek(v1516);
let v1524 = v1523;
let v1525 = !rt_eq(v1524, "");
if (v1525) {
v1525 = !rt_eq(v1524, "fn"); }
let v1526 = v1525;
if (v1526) {
v1526 = !rt_eq(v1524, "mod"); }
let v1527 = v1526;
if (v1527) {
v1527 = !rt_eq(v1524, "struct"); }
let v1528 = v1527;
if (v1528) {
v1528 = !rt_eq(v1524, "interface"); }
let v1529 = v1528;
if (v1529) {
v1529 = !rt_eq(v1524, "impl"); }
if (v1529) {
rt_put(v1516, "0", "fn");
rt_put(v1516, "1", "main");
rt_put(v1516, "2", "(");
rt_put(v1516, "3", ")");
rt_put(v1516, "4", "{");
let v1531 = rt_lookup(v1516, "nextToken");
let v1532 = v1531;
let v1533 = rt_number(v1532);
let v1534 = rt_sub(v1533, 1n);
let v1535 = rt_digits(v1534);
let v1536 = v1535;
rt_put(v1516, v1536, "}");
let v1537 = rt_concat("@", v1532);
let v1538 = rt_concat("@", v1536);
let v1539 = rt_lookup(v1516, v1538);
rt_put(v1516, v1537, v1539);
let v1540 = rt_number(v1532);
let v1541 = rt_add(v1540, 1n);
let v1542 = rt_digits(v1541);
rt_put(v1516, "nextToken", v1542);
rt_put(v1516, "pos", "0");
}
g_library(v1516);
let v1543 = g_scan(v1516, p_file, "", 0n, false);
let v1544 = v1543;
let v1545 = rt_lookup(v1516, "fn:main");
let v1546 = !rt_eq(v1545, "Unit");
if (!v1546) {
let v1547 = rt_lookup(v1516, "params:main");
v1546 = !rt_eq(v1547, ""); }
if (v1546) {
g_error(v1516, "expected fn main()");
}
let v1549 = 0n;
let v1550 = rt_digits(v1544);
rt_put(v1516, "count", v1550);
while (true) {
let v1551 = rt_lookup(v1516, "count");
let v1552 = rt_number(v1551);
if (!((v1549<v1552))) break;
let v1554 = rt_digits(v1549);
let v1555 = g_key("function", v1554);
let v1556 = rt_lookup(v1516, v1555);
let v1557 = v1556;
g_body(v1516, v1557);
let v1558 = rt_add(v1549, 1n);
v1549 = v1558;
}
if (v1519) {
g_emit(v1516, "int main(int argc, char **argv) { rt_init(argc, argv); g_main(); return 0; }");
let v1560 = rt_lookup(v1516, "types");
let v1561 = rt_lookup(v1516, "prototypes");
let v1562 = rt_concat(v1560, v1561);
let v1563 = v1562;
let v1564 = rt_resource("selfhost/runtime.c");
let v1565 = rt_finish(v1516);
let v1566 = rt_concat(v1563, v1565);
let v1567 = g_cat(v1564, "\n", v1566);
return v1567;
}
let v1568 = rt_resource("granlang/core.js");
let v1569 = rt_resource("selfhost/values.js");
let v1570 = g_cat(v1568, "\n", v1569);
let v1571 = v1570;
if (v1517) {
let v1573 = "";
if (!rt_eq(p_css, "")) {
let v1575 = rt_readText(p_css);
v1573 = v1575;
}
let v1576 = rt_lookup(v1516, "fn:update");
let v1577 = !rt_eq(v1576, "Unit");
if (!v1577) {
let v1578 = rt_lookup(v1516, "params:update");
v1577 = !rt_eq(v1578, "Str:Str:"); }
if (v1577) {
g_error(v1516, "web target requires fn update(action: String, value: String)");
}
let v1580 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v1581 = g_cat(v1580, v1573, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v1582 = v1581;
let v1583 = rt_resource("granlang/browser.js");
let v1584 = g_cat(v1571, "\n", v1583);
let v1585 = v1584;
let v1586 = g_cat(v1582, v1585, "\n");
let v1587 = rt_finish(v1516);
let v1588 = g_cat(v1586, v1587, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v1588;
}
g_emit(v1516, "reset(); g_main();");
let v1589 = g_cat("\"use strict\";\n", v1571, "\n");
let v1590 = rt_resource("selfhost/node.js");
let v1591 = rt_finish(v1516);
let v1592 = rt_concat("\n", v1591);
let v1593 = g_cat(v1589, v1590, v1592);
return v1593;
}
function g_main() {
let v1596 = rt_argument(1n);
let v1597 = v1596;
if (rt_eq(v1597, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v1599 = rt_eq(v1597, "--help");
if (!v1599) {
v1599 = rt_eq(v1597, ""); }
if (v1599) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v1601 = !rt_eq(v1597, "build");
if (v1601) {
v1601 = !rt_eq(v1597, "check"); }
let v1602 = v1601;
if (v1602) {
v1602 = !rt_eq(v1597, "run"); }
if (v1602) {
rt_fail("expected build, check or run (use --help)");
}
let v1604 = "--js";
let v1605 = "";
let v1606 = "";
let v1607 = "";
let v1608 = 2n;
while (true) {
let v1609 = rt_argument(v1608);
if (!(!rt_eq(v1609, ""))) break;
let v1611 = rt_argument(v1608);
let v1612 = v1611;
let v1613 = rt_eq(v1612, "--web");
if (!v1613) {
v1613 = rt_eq(v1612, "--js"); }
let v1614 = v1613;
if (!v1614) {
v1614 = rt_eq(v1612, "--native"); }
let v1615 = v1614;
if (!v1615) {
v1615 = rt_eq(v1612, "--c"); }
if (v1615) {
v1604 = v1612;
}
else {
if (rt_eq(v1612, "-o")) {
let v1618 = rt_add(v1608, 1n);
v1608 = v1618;
let v1619 = rt_argument(v1608);
v1606 = v1619;
if (rt_eq(v1606, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v1612, "--css")) {
let v1622 = rt_add(v1608, 1n);
v1608 = v1622;
let v1623 = rt_argument(v1608);
v1607 = v1623;
if (rt_eq(v1607, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v1625 = rt_eq(v1605, "");
if (v1625) {
let v1626 = rt_byteAt(v1612, 0n);
v1625 = (v1626!=45n); }
if (v1625) {
v1605 = v1612;
}
else {
let v1629 = rt_concat("unexpected argument ", v1612);
rt_fail(v1629);
}
}
}
}
let v1630 = rt_add(v1608, 1n);
v1608 = v1630;
}
if (rt_eq(v1605, "")) {
rt_fail("missing source path");
}
let v1632 = !rt_eq(v1607, "");
if (v1632) {
v1632 = !rt_eq(v1604, "--web"); }
if (v1632) {
rt_fail("--css needs --web");
}
let v1634 = rt_eq(v1597, "build");
if (v1634) {
v1634 = rt_eq(v1606, ""); }
if (v1634) {
rt_fail("build requires -o OUTPUT");
}
let v1636 = !rt_eq(v1597, "build");
if (v1636) {
v1636 = !rt_eq(v1606, ""); }
if (v1636) {
rt_fail("-o requires build");
}
let v1638 = rt_eq(v1597, "run");
if (v1638) {
v1638 = !rt_eq(v1604, "--js"); }
if (v1638) {
rt_fail("run uses JS, use build for other targets");
}
let v1640 = g_compile(v1605, v1604, v1607);
let v1641 = v1640;
if (rt_eq(v1597, "check")) {
return;
}
if (rt_eq(v1597, "run")) {
rt_executeJS(v1641);
return;
}
if (rt_eq(v1604, "--native")) {
rt_linkNative(v1606, v1641);
}
else {
rt_saveText(v1606, v1641);
}
}
reset(); g_main();
