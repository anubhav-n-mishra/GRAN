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
let v149 = rt_cut(p_source, v59, v53);
let v150 = v149;
let v151 = g_key("floatKind", v150);
rt_put(p_t, v151, v136);
let v152 = g_key("floatValue", v150);
rt_put(p_t, v152, v133);
}
else {
if ((v95==117n)) {
let v154 = rt_add(v53, 1n);
v53 = v154;
let v155 = rt_byteAt(p_source, v53);
if ((v155==56n)) {
let v157 = rt_add(v53, 1n);
v53 = v157;
let v158 = g_withinLimit(v93, "255");
if ((!v158)) {
let v160 = rt_concat(v76, ": invalid Byte literal");
rt_fail(v160);
}
}
else {
let v161 = g_withinLimit(v93, "18446744073709551615");
if ((!v161)) {
let v163 = rt_concat(v76, ": invalid UInt literal");
rt_fail(v163);
}
}
}
else {
let v164 = rt_integerLiteral(v93);
if ((!v164)) {
let v166 = rt_concat(v76, ": invalid or out-of-range Int literal");
rt_fail(v166);
}
}
}
}
else {
if ((v58==34n)) {
while (true) {
let v168 = (v53<v55);
if (v168) {
let v169 = rt_byteAt(p_source, v53);
v168 = (v169!=34n); }
if (!(v168)) break;
let v171 = rt_byteAt(p_source, v53);
let v172 = v171;
if ((v172<32n)) {
let v174 = rt_concat(v76, ": control character or newline in string");
rt_fail(v174);
}
if ((v172==92n)) {
let v176 = rt_add(v53, 1n);
v53 = v176;
let v177 = rt_byteAt(p_source, v53);
let v178 = v177;
let v179 = (v178!=92n);
if (v179) {
v179 = (v178!=34n); }
let v180 = v179;
if (v180) {
v180 = (v178!=110n); }
let v181 = v180;
if (v181) {
v181 = (v178!=114n); }
let v182 = v181;
if (v182) {
v182 = (v178!=116n); }
if (v182) {
let v184 = rt_concat(v76, ": unsupported escape");
rt_fail(v184);
}
}
let v185 = rt_add(v53, 1n);
v53 = v185;
}
if ((v53==v55)) {
let v187 = rt_concat(v76, ": unterminated string");
rt_fail(v187);
}
let v188 = rt_add(v53, 1n);
v53 = v188;
}
else {
let v190 = (v58>127n);
if (!v190) {
v190 = (v58==0n); }
if (v190) {
let v192 = rt_concat(v76, ": invalid character outside string");
rt_fail(v192);
}
let v193 = (v53<v55);
if (v193) {
let v194 = rt_byteAt(p_source, v53);
v193 = (v194<128n); }
if (v193) {
let v196 = rt_add(v53, 1n);
let v197 = rt_cut(p_source, v59, v196);
let v198 = v197;
let v199 = rt_eq(v198, "==");
if (!v199) {
v199 = rt_eq(v198, "!="); }
let v200 = v199;
if (!v200) {
v200 = rt_eq(v198, "<="); }
let v201 = v200;
if (!v201) {
v201 = rt_eq(v198, ">="); }
let v202 = v201;
if (!v202) {
v202 = rt_eq(v198, "->"); }
let v203 = v202;
if (!v203) {
v203 = rt_eq(v198, "=>"); }
let v204 = v203;
if (!v204) {
v204 = rt_eq(v198, "::"); }
let v205 = v204;
if (!v205) {
v205 = rt_eq(v198, "+="); }
let v206 = v205;
if (!v206) {
v206 = rt_eq(v198, "-="); }
let v207 = v206;
if (!v207) {
v207 = rt_eq(v198, "*="); }
let v208 = v207;
if (!v208) {
v208 = rt_eq(v198, "&&"); }
let v209 = v208;
if (!v209) {
v209 = rt_eq(v198, "||"); }
if (v209) {
let v211 = rt_add(v53, 1n);
v53 = v211;
}
}
}
}
}
let v212 = rt_digits(v45);
let v213 = rt_cut(p_source, v59, v53);
rt_put(p_t, v212, v213);
let v214 = rt_digits(v45);
let v215 = rt_concat("@", v214);
rt_put(p_t, v215, v76);
let v216 = rt_add(v45, 1n);
v45 = v216;
}
}
}
}
let v217 = rt_digits(v45);
let v218 = rt_concat("@", v217);
let v219 = rt_sub(v53, v52);
let v220 = rt_add(v219, 1n);
let v221 = g_location(p_file, v51, v220);
rt_put(p_t, v218, v221);
let v222 = rt_digits(v50);
rt_put(p_t, "pos", v222);
let v223 = rt_add(v45, 1n);
let v224 = rt_digits(v223);
rt_put(p_t, "nextToken", v224);
}
function g_peek(p_t) {
let v227 = rt_lookup(p_t, "pos");
let v228 = rt_lookup(p_t, v227);
return v228;
}
function g_error(p_t, p_message) {
let v231 = rt_lookup(p_t, "pos");
let v232 = rt_concat("@", v231);
let v233 = rt_lookup(p_t, v232);
let v234 = v233;
let v235 = g_peek(p_t);
let v236 = v235;
if (rt_eq(v236, "")) {
v236 = "end of file";
}
let v238 = g_cat(v234, ": ", p_message);
let v239 = g_cat(v238, ", found ", v236);
rt_fail(v239);
}
function g_take(p_t) {
let v242 = g_peek(p_t);
let v243 = v242;
if (rt_eq(v243, "")) {
g_error(p_t, "unexpected end of file");
}
let v245 = rt_lookup(p_t, "pos");
let v246 = rt_number(v245);
let v247 = rt_add(v246, 1n);
let v248 = rt_digits(v247);
rt_put(p_t, "pos", v248);
return v243;
}
function g_accept(p_t, p_word) {
let v251 = g_peek(p_t);
if (rt_eq(v251, p_word)) {
let v253 = g_take(p_t);
return true;
}
return false;
}
function g_requireToken(p_t, p_word) {
let v256 = g_accept(p_t, p_word);
if ((!v256)) {
let v258 = rt_concat("expected ", p_word);
g_error(p_t, v258);
}
}
function g_identifier(p_t) {
let v261 = g_peek(p_t);
let v262 = v261;
let v263 = rt_byteAt(v262, 0n);
let v264 = g_letter(v263);
let v265 = (!v264);
if (!v265) {
v265 = rt_eq(v262, "true"); }
let v266 = v265;
if (!v266) {
v266 = rt_eq(v262, "false"); }
let v267 = v266;
if (!v267) {
v267 = rt_eq(v262, "if"); }
let v268 = v267;
if (!v268) {
v268 = rt_eq(v262, "while"); }
let v269 = v268;
if (!v269) {
v269 = rt_eq(v262, "else"); }
let v270 = v269;
if (!v270) {
v270 = rt_eq(v262, "let"); }
let v271 = v270;
if (!v271) {
v271 = rt_eq(v262, "var"); }
let v272 = v271;
if (!v272) {
v272 = rt_eq(v262, "return"); }
let v273 = v272;
if (!v273) {
v273 = rt_eq(v262, "struct"); }
let v274 = v273;
if (!v274) {
v274 = rt_eq(v262, "fn"); }
let v275 = v274;
if (!v275) {
v275 = rt_eq(v262, "match"); }
if (v275) {
g_error(p_t, "expected identifier");
}
let v277 = g_take(p_t);
return v277;
}
function g_scalarInt(p_k) {
let v280 = rt_eq(p_k, "Int");
if (!v280) {
v280 = rt_eq(p_k, "UInt"); }
let v281 = v280;
if (!v281) {
v281 = rt_eq(p_k, "Byte"); }
return v281;
}
function g_floating(p_k) {
let v284 = rt_eq(p_k, "F32");
if (!v284) {
v284 = rt_eq(p_k, "F64"); }
return v284;
}
function g_kindOf(p_t) {
let v287 = g_identifier(p_t);
let v288 = v287;
let v289 = rt_lookup(p_t, "typeVar");
if (rt_eq(v288, v289)) {
let v291 = rt_lookup(p_t, "concrete");
return v291;
}
let v292 = rt_eq(v288, "String");
if (!v292) {
v292 = rt_eq(v288, "Text"); }
if (v292) {
return "Str";
}
if (rt_eq(v288, "Float")) {
return "F64";
}
let v295 = g_floating(v288);
if (v295) {
return v288;
}
if (rt_eq(v288, "Result")) {
g_requireToken(p_t, "<");
let v298 = g_kindOf(p_t);
let v299 = v298;
let v300 = rt_eq(v299, "Generic");
if (!v300) {
let v301 = g_key("payload", v299);
let v302 = rt_lookup(p_t, v301);
v300 = !rt_eq(v302, ""); }
if (v300) {
g_error(p_t, "nested or generic Result");
}
g_requireToken(p_t, ",");
let v304 = g_kindOf(p_t);
g_same(p_t, "Str", v304);
g_requireToken(p_t, ">");
let v305 = rt_concat("Res_", v299);
let v306 = v305;
let v307 = g_key("payload", v306);
let v308 = rt_lookup(p_t, v307);
if (rt_eq(v308, "")) {
let v310 = g_key("payload", v306);
rt_put(p_t, v310, v299);
let v311 = g_native(p_t);
if (v311) {
let v313 = g_typename(v299);
let v314 = g_cat("typedef struct { Bool ok; ", v313, " val; Str err; } ");
let v315 = v314;
let v316 = rt_lookup(p_t, "results");
let v317 = g_typename(v306);
let v318 = rt_concat(v317, ";\n");
let v319 = g_cat(v316, v315, v318);
rt_put(p_t, "results", v319);
}
}
return v306;
}
if (rt_eq(v288, "List")) {
g_requireToken(p_t, "<");
g_requireToken(p_t, "Int");
g_requireToken(p_t, ">");
return "Ints";
}
let v321 = g_scalarInt(v288);
let v322 = (!v321);
if (v322) {
v322 = !rt_eq(v288, "Bool"); }
let v323 = v322;
if (v323) {
v323 = !rt_eq(v288, "Str"); }
let v324 = v323;
if (v324) {
v324 = !rt_eq(v288, "Table"); }
let v325 = v324;
if (v325) {
let v326 = g_key("struct", v288);
let v327 = rt_lookup(p_t, v326);
v325 = rt_eq(v327, ""); }
if (v325) {
let v329 = rt_concat("unknown type ", v288);
g_error(p_t, v329);
}
return v288;
}
function g_same(p_t, p_expected, p_actual) {
if (!rt_eq(p_expected, p_actual)) {
let v333 = rt_concat("expected ", p_expected);
let v334 = g_cat(v333, ", got ", p_actual);
g_error(p_t, v334);
}
}
function g_native(p_t) {
let v337 = rt_lookup(p_t, "native");
return rt_eq(v337, "yes");
}
function g_typename(p_k) {
if (rt_eq(p_k, "Unit")) {
return "void";
}
let v341 = g_scalarInt(p_k);
let v342 = v341;
if (!v342) {
let v343 = g_floating(p_k);
v342 = v343; }
let v344 = v342;
if (!v344) {
v344 = rt_eq(p_k, "Ints"); }
let v345 = v344;
if (!v345) {
v345 = rt_eq(p_k, "Bool"); }
let v346 = v345;
if (!v346) {
v346 = rt_eq(p_k, "Str"); }
let v347 = v346;
if (!v347) {
v347 = rt_eq(p_k, "Table"); }
if (v347) {
return p_k;
}
let v349 = rt_concat("R_", p_k);
return v349;
}
function g_declaration(p_t, p_k, p_id) {
let v352 = g_native(p_t);
if (v352) {
let v354 = g_typename(p_k);
let v355 = g_cat(v354, " ", p_id);
return v355;
}
let v356 = rt_concat("let ", p_id);
return v356;
}
function g_emit(p_t, p_line) {
let v359 = rt_concat(p_line, "\n");
rt_pushText(p_t, v359);
}
function g_registerFn(p_t, p_name, p_result, p_params) {
let v362 = g_key("fn", p_name);
let v363 = rt_lookup(p_t, v362);
if (!rt_eq(v363, "")) {
let v365 = rt_concat("duplicate function ", p_name);
g_error(p_t, v365);
}
let v366 = g_key("fn", p_name);
rt_put(p_t, v366, p_result);
let v367 = g_key("params", p_name);
rt_put(p_t, v367, p_params);
}
function g_builtin(p_t, p_name, p_result, p_params) {
g_registerFn(p_t, p_name, p_result, p_params);
let v370 = g_key("builtin", p_name);
rt_put(p_t, v370, "yes");
}
function g_library(p_t) {
g_builtin(p_t, "concat", "Str", "Str:Str:");
g_builtin(p_t, "digits", "Str", "Int:");
g_builtin(p_t, "number", "Int", "Str:");
g_builtin(p_t, "integerLiteral", "Bool", "Str:");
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
let v373 = rt_lookup(p_t, "web");
if (rt_eq(v373, "yes")) {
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
let v378 = g_identifier(p_t);
let v379 = v378;
let v380 = rt_eq(v379, "Generic");
if (!v380) {
v380 = rt_eq(v379, "Result"); }
let v381 = v380;
if (!v381) {
v381 = rt_eq(v379, "Ok"); }
let v382 = v381;
if (!v382) {
v382 = rt_eq(v379, "Err"); }
let v383 = v382;
if (!v383) {
let v384 = rt_bytes(v379);
let v385 = (v384>=4n);
if (v385) {
let v386 = rt_cut(v379, 0n, 4n);
v385 = rt_eq(v386, "Res_"); }
v383 = v385; }
let v387 = v383;
if (!v387) {
let v388 = g_floating(v379);
v387 = v388; }
let v389 = v387;
if (!v389) {
v389 = rt_eq(v379, "Float"); }
let v390 = v389;
if (!v390) {
let v391 = g_scalarInt(v379);
v390 = v391; }
let v392 = v390;
if (!v392) {
v392 = rt_eq(v379, "Ints"); }
let v393 = v392;
if (!v393) {
v393 = rt_eq(v379, "List"); }
let v394 = v393;
if (!v394) {
v394 = rt_eq(v379, "Str"); }
let v395 = v394;
if (!v395) {
v395 = rt_eq(v379, "Bool"); }
let v396 = v395;
if (!v396) {
v396 = rt_eq(v379, "Table"); }
let v397 = v396;
if (!v397) {
v397 = rt_eq(v379, "Text"); }
let v398 = v397;
if (!v398) {
v398 = rt_eq(v379, "String"); }
let v399 = v398;
if (!v399) {
v399 = rt_eq(v379, "Unit"); }
if (v399) {
g_error(p_t, "reserved type name");
}
g_requireToken(p_t, "{");
let v401 = "";
let v402 = "";
let v403 = "";
let v404 = true;
while (true) {
let v405 = v404;
if (v405) {
let v406 = g_peek(p_t);
v405 = !rt_eq(v406, "}"); }
if (!(v405)) break;
let v408 = g_identifier(p_t);
let v409 = v408;
g_requireToken(p_t, ":");
let v410 = g_kindOf(p_t);
let v411 = v410;
let v412 = g_key("field", v379);
let v413 = g_key(v412, v409);
let v414 = v413;
let v415 = rt_lookup(p_t, v414);
if (!rt_eq(v415, "")) {
g_error(p_t, "duplicate field");
}
rt_put(p_t, v414, v411);
let v417 = g_cat(v401, v411, ":");
v401 = v417;
let v418 = rt_concat("m_", v409);
let v419 = g_declaration(p_t, v411, v418);
let v420 = g_cat(v402, v419, "; ");
v402 = v420;
if (!rt_eq(v403, "")) {
let v422 = rt_concat(v403, ",");
v403 = v422;
}
let v423 = g_cat(v403, "m_", v409);
v403 = v423;
let v424 = g_accept(p_t, ",");
v404 = v424;
}
g_requireToken(p_t, "}");
if (rt_eq(v401, "")) {
g_error(p_t, "record requires fields");
}
g_registerFn(p_t, v379, v379, v401);
let v426 = g_key("struct", v379);
rt_put(p_t, v426, "yes");
let v427 = g_native(p_t);
if (v427) {
let v429 = g_cat("typedef struct { ", v402, "} R_");
let v430 = g_cat(v429, v379, ";");
g_emit(p_t, v430);
}
else {
let v432 = g_cat("function g_", v379, "(");
let v433 = g_cat("){return {", v403, "};}");
let v434 = g_cat(v432, v403, v433);
g_emit(p_t, v434);
}
}
function g_signature(p_t, p_name) {
g_requireToken(p_t, "(");
let v437 = "";
let v438 = "";
let v439 = 0n;
let v440 = g_accept(p_t, ")");
if ((!v440)) {
let v442 = true;
while (true) {
if (!(v442)) break;
let v444 = g_identifier(p_t);
let v445 = v444;
let v446 = g_key("parameter", p_name);
let v447 = g_key(v446, v445);
let v448 = v447;
let v449 = rt_lookup(p_t, v448);
if (!rt_eq(v449, "")) {
g_error(p_t, "duplicate parameter");
}
g_requireToken(p_t, ":");
let v451 = g_kindOf(p_t);
let v452 = v451;
rt_put(p_t, v448, v452);
let v453 = g_key("param", p_name);
let v454 = rt_digits(v439);
let v455 = g_key(v453, v454);
rt_put(p_t, v455, v445);
let v456 = rt_add(v439, 1n);
v439 = v456;
let v457 = g_cat(v437, v452, ":");
v437 = v457;
if (!rt_eq(v438, "")) {
let v459 = rt_concat(v438, ", ");
v438 = v459;
}
let v460 = g_native(p_t);
if (v460) {
let v462 = g_typename(v452);
let v463 = g_cat(v438, v462, " ");
v438 = v463;
}
let v464 = g_cat(v438, "p_", v445);
v438 = v464;
let v465 = g_accept(p_t, ",");
v442 = v465;
}
g_requireToken(p_t, ")");
}
let v466 = "Unit";
let v467 = g_accept(p_t, "->");
if (v467) {
let v469 = g_kindOf(p_t);
v466 = v469;
}
g_registerFn(p_t, p_name, v466, v437);
let v470 = "function";
let v471 = g_native(p_t);
if (v471) {
let v473 = g_typename(v466);
v470 = v473;
if (rt_eq(v438, "")) {
v438 = "void";
}
}
let v475 = g_key("symbol", p_name);
let v476 = rt_lookup(p_t, v475);
let v477 = g_cat(v470, " ", v476);
let v478 = rt_concat(v438, ")");
let v479 = g_cat(v477, "(", v478);
return v479;
}
function g_sibling(p_file, p_name) {
let v482 = rt_bytes(p_file);
let v483 = v482;
while (true) {
let v484 = (v483>0n);
if (v484) {
let v485 = rt_sub(v483, 1n);
let v486 = rt_byteAt(p_file, v485);
v484 = (v486!=47n); }
let v487 = v484;
if (v487) {
let v488 = rt_sub(v483, 1n);
let v489 = rt_byteAt(p_file, v488);
v487 = (v489!=92n); }
if (!(v487)) break;
let v491 = rt_sub(v483, 1n);
v483 = v491;
}
let v492 = rt_cut(p_file, 0n, v483);
let v493 = g_cat(v492, p_name, ".gran");
return v493;
}
function g_interfaceDecl(p_t) {
let v496 = g_identifier(p_t);
let v497 = v496;
let v498 = g_key("interface", v497);
let v499 = v498;
let v500 = rt_lookup(p_t, v499);
if (!rt_eq(v500, "")) {
g_error(p_t, "duplicate interface");
}
g_requireToken(p_t, "{");
let v502 = 0n;
rt_put(p_t, "typeVar", "Self");
rt_put(p_t, "concrete", "Generic");
while (true) {
let v503 = g_accept(p_t, "}");
if (!((!v503))) break;
g_requireToken(p_t, "fn");
let v505 = g_identifier(p_t);
let v506 = v505;
let v507 = g_key(v499, v506);
let v508 = v507;
let v509 = g_signature(p_t, v508);
let v510 = g_key("param", v508);
let v511 = g_key(v510, "0");
let v512 = rt_lookup(p_t, v511);
let v513 = !rt_eq(v512, "self");
if (!v513) {
let v514 = g_key("parameter", v508);
let v515 = g_key(v514, "self");
let v516 = rt_lookup(p_t, v515);
v513 = !rt_eq(v516, "Generic"); }
if (v513) {
g_error(p_t, "first interface parameter must be self: Self");
}
let v518 = rt_digits(v502);
let v519 = g_key(v499, v518);
rt_put(p_t, v519, v506);
let v520 = rt_add(v502, 1n);
v502 = v520;
g_requireToken(p_t, ";");
}
rt_put(p_t, "typeVar", "");
if ((v502==0n)) {
g_error(p_t, "empty interface");
}
let v522 = rt_digits(v502);
rt_put(p_t, v499, v522);
}
function g_implementation(p_t, p_file, p_index) {
let v525 = g_identifier(p_t);
let v526 = v525;
let v527 = g_key("interface", v526);
let v528 = v527;
let v529 = rt_lookup(p_t, v528);
if (rt_eq(v529, "")) {
g_error(p_t, "unknown interface");
}
g_requireToken(p_t, "for");
let v531 = g_identifier(p_t);
let v532 = v531;
let v533 = g_key("struct", v532);
let v534 = rt_lookup(p_t, v533);
if (rt_eq(v534, "")) {
g_error(p_t, "impl requires a record");
}
let v536 = rt_concat(v532, "::");
let v537 = v536;
g_requireToken(p_t, "{");
let v538 = g_scan(p_t, p_file, v537, p_index, true);
let v539 = v538;
g_requireToken(p_t, "}");
let v540 = rt_lookup(p_t, v528);
let v541 = rt_number(v540);
let v542 = v541;
let v543 = rt_sub(v539, p_index);
if ((v543!=v542)) {
g_error(p_t, "wrong method count");
}
let v545 = 0n;
while (true) {
if (!((v545<v542))) break;
let v547 = rt_digits(v545);
let v548 = g_key(v528, v547);
let v549 = rt_lookup(p_t, v548);
let v550 = v549;
let v551 = g_key(v528, v550);
let v552 = v551;
let v553 = rt_concat(v537, v550);
let v554 = v553;
let v555 = g_key("params", v552);
let v556 = rt_lookup(p_t, v555);
let v557 = v556;
let v558 = rt_bytes(v557);
let v559 = rt_cut(v557, 7n, v558);
let v560 = rt_concat(v532, v559);
let v561 = v560;
let v562 = g_key("params", v554);
let v563 = rt_lookup(p_t, v562);
g_same(p_t, v561, v563);
let v564 = g_key("fn", v552);
let v565 = rt_lookup(p_t, v564);
let v566 = g_key("fn", v554);
let v567 = rt_lookup(p_t, v566);
g_same(p_t, v565, v567);
let v568 = rt_add(v545, 1n);
v545 = v568;
}
let v569 = g_key("impl", v526);
let v570 = g_key(v569, v532);
rt_put(p_t, v570, "yes");
return v539;
}
function g_scan(p_t, p_file, p_space, p_index, p_inlineBody) {
let v573 = p_index;
while (true) {
let v574 = g_peek(p_t);
let v575 = !rt_eq(v574, "");
if (v575) {
let v576 = p_inlineBody;
if (v576) {
let v577 = g_peek(p_t);
v576 = rt_eq(v577, "}"); }
v575 = (!v576); }
if (!(v575)) break;
let v579 = rt_eq(p_space, "");
if (v579) {
let v580 = g_accept(p_t, "interface");
v579 = v580; }
if (v579) {
g_interfaceDecl(p_t);
}
else {
let v582 = rt_eq(p_space, "");
if (v582) {
let v583 = g_accept(p_t, "impl");
v582 = v583; }
if (v582) {
let v585 = g_implementation(p_t, p_file, v573);
v573 = v585;
}
else {
let v586 = g_accept(p_t, "mod");
if (v586) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "nested module");
}
let v589 = g_identifier(p_t);
let v590 = v589;
let v591 = g_key("module", v590);
let v592 = rt_lookup(p_t, v591);
if (!rt_eq(v592, "")) {
g_error(p_t, "duplicate module");
}
let v594 = g_key("module", v590);
rt_put(p_t, v594, "yes");
let v595 = rt_concat(v590, "::");
let v596 = v595;
let v597 = g_accept(p_t, ";");
if (v597) {
let v599 = rt_lookup(p_t, "pos");
let v600 = v599;
let v601 = g_sibling(p_file, v590);
let v602 = v601;
if (rt_eq(p_file, v602)) {
g_error(p_t, "cannot import current file");
}
let v604 = rt_readText(v602);
g_lex(p_t, v602, v604);
let v605 = g_scan(p_t, v602, v596, v573, false);
v573 = v605;
rt_put(p_t, "pos", v600);
}
else {
g_requireToken(p_t, "{");
let v607 = g_scan(p_t, p_file, v596, v573, true);
v573 = v607;
g_requireToken(p_t, "}");
}
}
else {
let v608 = g_accept(p_t, "struct");
if (v608) {
if (!rt_eq(p_space, "")) {
g_error(p_t, "declare records in the entry file");
}
g_record(p_t);
}
else {
g_requireToken(p_t, "fn");
let v612 = g_identifier(p_t);
let v613 = rt_concat(p_space, v612);
let v614 = v613;
let v615 = rt_eq(v614, "print");
if (!v615) {
v615 = rt_eq(v614, "Ok"); }
let v616 = v615;
if (!v616) {
v616 = rt_eq(v614, "Err"); }
if (v616) {
g_error(p_t, "reserved function name");
}
let v618 = rt_digits(v573);
let v619 = rt_concat("module_fn_", v618);
let v620 = v619;
if (rt_eq(p_space, "")) {
let v622 = rt_concat("g_", v614);
v620 = v622;
}
let v623 = g_key("symbol", v614);
rt_put(p_t, v623, v620);
let v624 = g_key("space", v614);
rt_put(p_t, v624, p_space);
let v625 = g_accept(p_t, "<");
let v626 = v625;
if (v626) {
let v628 = g_identifier(p_t);
let v629 = v628;
rt_put(p_t, "typeVar", v629);
rt_put(p_t, "concrete", "Generic");
let v630 = g_key("generic", v614);
rt_put(p_t, v630, v629);
let v631 = g_accept(p_t, ":");
if (v631) {
let v633 = g_identifier(p_t);
let v634 = v633;
let v635 = g_key("interface", v634);
let v636 = rt_lookup(p_t, v635);
if (rt_eq(v636, "")) {
g_error(p_t, "unknown interface bound");
}
let v638 = g_key("constraint", v614);
rt_put(p_t, v638, v634);
}
g_requireToken(p_t, ">");
let v639 = g_key("template", v614);
let v640 = rt_lookup(p_t, "pos");
rt_put(p_t, v639, v640);
}
let v641 = g_signature(p_t, v614);
let v642 = v641;
rt_put(p_t, "typeVar", "");
if (v626) {
let v644 = g_key("param", v614);
let v645 = g_key(v644, "0");
let v646 = rt_lookup(p_t, v645);
let v647 = v646;
let v648 = g_key("parameter", v614);
let v649 = g_key(v648, v647);
let v650 = rt_lookup(p_t, v649);
if (!rt_eq(v650, "Generic")) {
g_error(p_t, "generic function must take its type parameter first");
}
}
let v652 = rt_digits(v573);
let v653 = g_key("function", v652);
rt_put(p_t, v653, v614);
let v654 = g_key("header", v614);
rt_put(p_t, v654, v642);
let v655 = g_key("body", v614);
let v656 = rt_lookup(p_t, "pos");
rt_put(p_t, v655, v656);
let v657 = g_native(p_t);
let v658 = v657;
if (v658) {
v658 = (!v626); }
if (v658) {
let v660 = rt_lookup(p_t, "prototypes");
let v661 = g_cat(v660, v642, ";\n");
rt_put(p_t, "prototypes", v661);
}
let v662 = rt_add(v573, 1n);
v573 = v662;
g_requireToken(p_t, "{");
let v663 = 1n;
while (true) {
if (!((v663>0n))) break;
let v665 = g_take(p_t);
let v666 = v665;
if (rt_eq(v666, "{")) {
let v668 = rt_add(v663, 1n);
v663 = v668;
}
if (rt_eq(v666, "}")) {
let v670 = rt_sub(v663, 1n);
v663 = v670;
}
}
}
}
}
}
}
return v573;
}
function g_fresh(p_t) {
let v673 = rt_lookup(p_t, "counter");
let v674 = rt_number(v673);
let v675 = rt_add(v674, 1n);
let v676 = rt_digits(v675);
let v677 = v676;
rt_put(p_t, "counter", v677);
let v678 = rt_concat("v", v677);
return v678;
}
function g_bind(p_t, p_name, p_k, p_code, p_mutable) {
let v681 = rt_lookup(p_t, "scope");
let v682 = g_key(v681, p_name);
let v683 = v682;
let v684 = rt_lookup(p_t, v683);
if (!rt_eq(v684, "")) {
let v686 = rt_concat("duplicate binding ", p_name);
g_error(p_t, v686);
}
if (rt_eq(p_k, "Unit")) {
g_error(p_t, "cannot bind a void call");
}
rt_put(p_t, v683, p_code);
let v688 = g_key("kind", p_code);
rt_put(p_t, v688, p_k);
if (p_mutable) {
let v690 = g_key("mut", p_code);
rt_put(p_t, v690, "yes");
}
}
function g_variable(p_t, p_name) {
let v693 = rt_lookup(p_t, "scope");
let v694 = v693;
while (true) {
if (!(!rt_eq(v694, ""))) break;
let v696 = g_key(v694, p_name);
let v697 = rt_lookup(p_t, v696);
let v698 = v697;
if (!rt_eq(v698, "")) {
let v700 = g_key("kind", v698);
let v701 = rt_lookup(p_t, v700);
let v702 = g_Expr(v701, v698);
return v702;
}
let v703 = g_key("parent", v694);
let v704 = rt_lookup(p_t, v703);
v694 = v704;
}
let v705 = rt_concat("unknown variable ", p_name);
g_error(p_t, v705);
let v706 = g_Expr("Unit", "");
return v706;
}
function g_storeTemp(p_t, p_k, p_code) {
if (rt_eq(p_k, "Unit")) {
let v710 = rt_concat(p_code, ";");
g_emit(p_t, v710);
let v711 = g_Expr("Unit", "");
return v711;
}
let v712 = g_fresh(p_t);
let v713 = v712;
let v714 = g_declaration(p_t, p_k, v713);
let v715 = rt_concat(p_code, ";");
let v716 = g_cat(v714, " = ", v715);
g_emit(p_t, v716);
let v717 = g_Expr(p_k, v713);
return v717;
}
function g_variant(p_t, p_k, p_ok, p_value) {
let v720 = g_native(p_t);
if (v720) {
let v722 = g_typename(p_k);
let v723 = g_cat("(", v722, "){");
let v724 = v723;
if (p_ok) {
let v726 = rt_concat(v724, ".ok=true,.val=");
let v727 = g_cat(v726, p_value, "}");
return v727;
}
let v728 = rt_concat(v724, ".ok=false,.err=");
let v729 = g_cat(v728, p_value, "}");
return v729;
}
if (p_ok) {
let v731 = g_cat("({ok:true,val:", p_value, "})");
return v731;
}
let v732 = g_cat("({ok:false,err:", p_value, "})");
return v732;
}
function g_specialize(p_t, p_name, p_k) {
let v735 = g_key("generic", p_name);
let v736 = rt_lookup(p_t, v735);
let v737 = v736;
if (rt_eq(v737, "")) {
return p_name;
}
if (rt_eq(p_k, "")) {
g_error(p_t, "missing type argument");
}
let v740 = g_key("constraint", p_name);
let v741 = rt_lookup(p_t, v740);
let v742 = v741;
let v743 = !rt_eq(v742, "");
if (v743) {
let v744 = g_key("impl", v742);
let v745 = g_key(v744, p_k);
let v746 = rt_lookup(p_t, v745);
v743 = rt_eq(v746, ""); }
if (v743) {
let v748 = g_cat(p_k, " does not implement ", v742);
g_error(p_t, v748);
}
let v749 = g_key(p_name, p_k);
let v750 = v749;
let v751 = g_key("fn", v750);
let v752 = rt_lookup(p_t, v751);
if (!rt_eq(v752, "")) {
return v750;
}
let v754 = rt_lookup(p_t, "count");
let v755 = v754;
let v756 = rt_lookup(p_t, "pos");
let v757 = v756;
let v758 = rt_lookup(p_t, "typeVar");
let v759 = v758;
let v760 = rt_lookup(p_t, "concrete");
let v761 = v760;
rt_put(p_t, "typeVar", v737);
rt_put(p_t, "concrete", p_k);
let v762 = g_key("template", p_name);
let v763 = rt_lookup(p_t, v762);
rt_put(p_t, "pos", v763);
let v764 = g_key("symbol", v750);
let v765 = rt_concat("instance_", v755);
rt_put(p_t, v764, v765);
let v766 = g_signature(p_t, v750);
let v767 = v766;
let v768 = g_key("function", v755);
rt_put(p_t, v768, v750);
let v769 = g_key("header", v750);
rt_put(p_t, v769, v767);
let v770 = g_key("body", v750);
let v771 = rt_lookup(p_t, "pos");
rt_put(p_t, v770, v771);
let v772 = g_key("space", v750);
let v773 = g_key("space", p_name);
let v774 = rt_lookup(p_t, v773);
rt_put(p_t, v772, v774);
let v775 = g_key("substitution", v750);
rt_put(p_t, v775, v737);
let v776 = g_key("actual", v750);
rt_put(p_t, v776, p_k);
let v777 = rt_number(v755);
let v778 = rt_add(v777, 1n);
let v779 = rt_digits(v778);
rt_put(p_t, "count", v779);
let v780 = g_native(p_t);
if (v780) {
let v782 = rt_lookup(p_t, "prototypes");
let v783 = g_cat(v782, v767, ";\n");
rt_put(p_t, "prototypes", v783);
}
rt_put(p_t, "typeVar", v759);
rt_put(p_t, "concrete", v761);
rt_put(p_t, "pos", v757);
return v750;
}
function g_call(p_t, p_original, p_receiver) {
let v786 = "";
let v787 = "";
let v788 = p_receiver.m_kind;
if (!rt_eq(v788, "")) {
let v790 = rt_concat(v788, ":");
v786 = v790;
v787 = p_receiver.m_code;
}
let v791 = g_accept(p_t, ")");
if ((!v791)) {
let v793 = true;
while (true) {
if (!(v793)) break;
let v795 = g_expression(p_t, 1n);
let v796 = v795;
if (rt_eq(v796.m_kind, "Unit")) {
g_error(p_t, "cannot pass a void call");
}
if (rt_eq(v788, "")) {
v788 = v796.m_kind;
}
if (!rt_eq(v787, "")) {
let v800 = rt_concat(v787, ", ");
v787 = v800;
}
let v801 = rt_concat(v787, v796.m_code);
v787 = v801;
let v802 = g_cat(v786, v796.m_kind, ":");
v786 = v802;
let v803 = g_accept(p_t, ",");
v793 = v803;
}
g_requireToken(p_t, ")");
}
let v804 = g_specialize(p_t, p_original, v788);
let v805 = v804;
let v806 = rt_eq(v805, "Ok");
if (!v806) {
v806 = rt_eq(v805, "Err"); }
if (v806) {
let v808 = rt_lookup(p_t, "return");
let v809 = v808;
let v810 = g_key("payload", v809);
let v811 = rt_lookup(p_t, v810);
let v812 = v811;
if (rt_eq(v812, "")) {
g_error(p_t, "Result constructor requires Result return type");
}
if (rt_eq(v805, "Ok")) {
let v815 = rt_concat(v812, ":");
g_same(p_t, v815, v786);
}
else {
g_same(p_t, "Str:", v786);
}
let v817 = g_variant(p_t, v809, rt_eq(v805, "Ok"), v787);
let v818 = g_storeTemp(p_t, v809, v817);
return v818;
}
if (rt_eq(v805, "print")) {
let v820 = !rt_eq(v786, "F32:");
if (v820) {
v820 = !rt_eq(v786, "F64:"); }
let v821 = v820;
if (v821) {
v821 = !rt_eq(v786, "Int:"); }
let v822 = v821;
if (v822) {
v822 = !rt_eq(v786, "UInt:"); }
let v823 = v822;
if (v823) {
v823 = !rt_eq(v786, "Byte:"); }
let v824 = v823;
if (v824) {
v824 = !rt_eq(v786, "Str:"); }
let v825 = v824;
if (v825) {
v825 = !rt_eq(v786, "Bool:"); }
if (v825) {
g_error(p_t, "print expects one scalar");
}
let v827 = "rt_printStr";
if (rt_eq(v786, "Int:")) {
v827 = "rt_printInt";
}
let v829 = rt_eq(v786, "UInt:");
if (!v829) {
v829 = rt_eq(v786, "Byte:"); }
if (v829) {
v827 = "rt_printUInt";
}
if (rt_eq(v786, "Bool:")) {
v827 = "rt_printBool";
}
if (rt_eq(v786, "F32:")) {
v827 = "rt_printF32";
}
if (rt_eq(v786, "F64:")) {
v827 = "rt_printF64";
}
let v834 = rt_concat(v787, ")");
let v835 = g_cat(v827, "(", v834);
let v836 = g_storeTemp(p_t, "Unit", v835);
return v836;
}
let v837 = g_key("fn", v805);
let v838 = rt_lookup(p_t, v837);
let v839 = v838;
if (rt_eq(v839, "")) {
let v841 = rt_concat("unknown function ", v805);
g_error(p_t, v841);
}
let v842 = g_key("params", v805);
let v843 = rt_lookup(p_t, v842);
g_same(p_t, v843, v786);
let v844 = g_key("symbol", v805);
let v845 = rt_lookup(p_t, v844);
let v846 = v845;
if (rt_eq(v846, "")) {
let v848 = rt_concat("g_", v805);
v846 = v848;
}
let v849 = g_key("builtin", v805);
let v850 = rt_lookup(p_t, v849);
if (!rt_eq(v850, "")) {
let v852 = rt_concat("rt_", v805);
v846 = v852;
let v853 = rt_bytes(v805);
let v854 = (v853>4n);
if (v854) {
let v855 = rt_cut(v805, 0n, 4n);
v854 = rt_eq(v855, "ui::"); }
if (v854) {
let v857 = rt_bytes(v805);
let v858 = rt_cut(v805, 4n, v857);
let v859 = rt_concat("ui.", v858);
v846 = v859;
}
}
let v860 = g_native(p_t);
let v861 = v860;
if (v861) {
let v862 = g_key("struct", v805);
let v863 = rt_lookup(p_t, v862);
v861 = !rt_eq(v863, ""); }
if (v861) {
let v865 = g_cat("(R_", v805, "){");
let v866 = g_cat(v865, v787, "}");
let v867 = g_storeTemp(p_t, v839, v866);
return v867;
}
let v868 = rt_concat(v787, ")");
let v869 = g_cat(v846, "(", v868);
let v870 = g_storeTemp(p_t, v839, v869);
return v870;
}
function g_listLiteral(p_t) {
let v873 = "";
let v874 = 0n;
let v875 = true;
while (true) {
let v876 = v875;
if (v876) {
let v877 = g_peek(p_t);
v876 = !rt_eq(v877, "]"); }
if (!(v876)) break;
let v879 = g_expression(p_t, 1n);
let v880 = v879;
g_same(p_t, "Int", v880.m_kind);
if ((v874>0n)) {
let v882 = rt_concat(v873, ", ");
v873 = v882;
}
let v883 = rt_concat(v873, v880.m_code);
v873 = v883;
let v884 = rt_add(v874, 1n);
v874 = v884;
let v885 = g_accept(p_t, ",");
v875 = v885;
}
g_requireToken(p_t, "]");
let v886 = g_native(p_t);
if ((!v886)) {
let v888 = g_cat("[", v873, "]");
let v889 = g_storeTemp(p_t, "Ints", v888);
return v889;
}
if ((v874==0n)) {
let v891 = g_storeTemp(p_t, "Ints", "rt_list(NULL, 0)");
return v891;
}
let v892 = g_cat("rt_list((Int[]){", v873, "}, ");
let v893 = v892;
let v894 = rt_digits(v874);
let v895 = g_cat(v893, v894, ")");
let v896 = g_storeTemp(p_t, "Ints", v895);
return v896;
}
function g_quoteToken(p_t, p_word) {
let v899 = g_native(p_t);
let v900 = v899;
let v901 = rt_lookup(p_t, "web");
let v902 = rt_eq(v901, "yes");
let v903 = (!v900);
if (v903) {
v903 = (!v902); }
if (v903) {
return p_word;
}
let v905 = rt_dictionary();
let v906 = v905;
let v907 = 0n;
let v908 = 0n;
while (true) {
let v909 = rt_bytes(p_word);
if (!((v908<v909))) break;
let v911 = rt_byteAt(p_word, v908);
let v912 = v911;
let v913 = v900;
if (v913) {
v913 = (v912==63n); }
let v914 = v913;
if (!v914) {
let v915 = v902;
if (v915) {
v915 = (v912==60n); }
v914 = v915; }
if (v914) {
let v917 = rt_cut(p_word, v907, v908);
rt_pushText(v906, v917);
if (v900) {
rt_pushText(v906, "\\?");
}
else {
rt_pushText(v906, "\\x3c");
}
let v920 = rt_add(v908, 1n);
v907 = v920;
}
let v921 = rt_add(v908, 1n);
v908 = v921;
}
let v922 = rt_cut(p_word, v907, v908);
rt_pushText(v906, v922);
let v923 = rt_finish(v906);
return v923;
}
function g_atom(p_t) {
let v926 = g_accept(p_t, "[");
if (v926) {
let v928 = g_listLiteral(p_t);
return v928;
}
let v929 = g_accept(p_t, "(");
if (v929) {
let v931 = g_expression(p_t, 1n);
let v932 = v931;
g_requireToken(p_t, ")");
return v932;
}
let v933 = g_accept(p_t, "!");
if (v933) {
let v935 = g_expression(p_t, 7n);
let v936 = v935;
g_same(p_t, "Bool", v936.m_kind);
let v937 = g_cat("(!", v936.m_code, ")");
let v938 = g_Expr("Bool", v937);
return v938;
}
let v939 = g_accept(p_t, "-");
if (v939) {
let v941 = g_expression(p_t, 7n);
let v942 = v941;
let v943 = g_floating(v942.m_kind);
if (v943) {
let v945 = g_cat("(-", v942.m_code, ")");
let v946 = g_Expr(v942.m_kind, v945);
return v946;
}
g_same(p_t, "Int", v942.m_kind);
let v947 = g_cat("rt_neg(", v942.m_code, ")");
let v948 = g_storeTemp(p_t, "Int", v947);
return v948;
}
let v949 = g_peek(p_t);
let v950 = v949;
let v951 = rt_eq(v950, "true");
if (!v951) {
v951 = rt_eq(v950, "false"); }
if (v951) {
let v953 = g_take(p_t);
let v954 = g_Expr("Bool", v953);
return v954;
}
let v955 = rt_byteAt(v950, 0n);
let v956 = g_digit(v955);
if (v956) {
let v958 = g_take(p_t);
let v959 = g_key("floatKind", v950);
let v960 = rt_lookup(p_t, v959);
let v961 = v960;
if (!rt_eq(v961, "")) {
let v963 = g_key("floatValue", v950);
let v964 = rt_lookup(p_t, v963);
let v965 = v964;
if (rt_eq(v961, "F32")) {
let v967 = g_cat("rt_f32(", v965, ")");
let v968 = g_Expr(v961, v967);
return v968;
}
let v969 = g_Expr(v961, v965);
return v969;
}
let v970 = "Int";
let v971 = v950;
let v972 = rt_bytes(v950);
let v973 = v972;
let v974 = rt_sub(v973, 1n);
let v975 = rt_byteAt(v950, v974);
if ((v975==117n)) {
v970 = "UInt";
let v977 = rt_sub(v973, 1n);
let v978 = rt_cut(v950, 0n, v977);
v971 = v978;
}
else {
let v979 = rt_sub(v973, 2n);
let v980 = rt_byteAt(v950, v979);
if ((v980==117n)) {
v970 = "Byte";
let v982 = rt_sub(v973, 2n);
let v983 = rt_cut(v950, 0n, v982);
v971 = v983;
}
}
let v984 = g_native(p_t);
if ((!v984)) {
let v986 = rt_concat(v971, "n");
let v987 = g_Expr(v970, v986);
return v987;
}
if (rt_eq(v970, "Int")) {
let v989 = g_cat("INT64_C(", v971, ")");
let v990 = g_Expr(v970, v989);
return v990;
}
let v991 = g_cat("UINT64_C(", v971, ")");
let v992 = g_Expr(v970, v991);
return v992;
}
let v993 = rt_byteAt(v950, 0n);
if ((v993==34n)) {
let v995 = g_take(p_t);
let v996 = g_quoteToken(p_t, v995);
let v997 = g_Expr("Str", v996);
return v997;
}
let v998 = g_identifier(p_t);
let v999 = v998;
let v1000 = g_accept(p_t, "::");
if (v1000) {
let v1002 = g_identifier(p_t);
let v1003 = g_cat(v999, "::", v1002);
v999 = v1003;
}
let v1004 = g_accept(p_t, "(");
if (v1004) {
let v1006 = rt_lookup(p_t, "currentSpace");
let v1007 = rt_concat(v1006, v999);
let v1008 = v1007;
let v1009 = g_key("fn", v1008);
let v1010 = rt_lookup(p_t, v1009);
if (!rt_eq(v1010, "")) {
v999 = v1008;
}
let v1012 = g_Expr("", "");
let v1013 = g_call(p_t, v999, v1012);
return v1013;
}
let v1014 = g_variable(p_t, v999);
return v1014;
}
function g_precedence(p_op) {
if (rt_eq(p_op, "||")) {
return 1n;
}
if (rt_eq(p_op, "&&")) {
return 2n;
}
let v1019 = rt_eq(p_op, "==");
if (!v1019) {
v1019 = rt_eq(p_op, "!="); }
if (v1019) {
return 3n;
}
let v1021 = rt_eq(p_op, "<");
if (!v1021) {
v1021 = rt_eq(p_op, ">"); }
let v1022 = v1021;
if (!v1022) {
v1022 = rt_eq(p_op, "<="); }
let v1023 = v1022;
if (!v1023) {
v1023 = rt_eq(p_op, ">="); }
if (v1023) {
return 4n;
}
let v1025 = rt_eq(p_op, "+");
if (!v1025) {
v1025 = rt_eq(p_op, "-"); }
if (v1025) {
return 5n;
}
let v1027 = rt_eq(p_op, "*");
if (!v1027) {
v1027 = rt_eq(p_op, "/"); }
let v1028 = v1027;
if (!v1028) {
v1028 = rt_eq(p_op, "%"); }
if (v1028) {
return 6n;
}
return 0n;
}
function g_combine(p_t, p_op, p_a, p_b) {
g_same(p_t, p_a.m_kind, p_b.m_kind);
let v1032 = g_floating(p_a.m_kind);
if (v1032) {
if (rt_eq(p_op, "%")) {
g_error(p_t, "no floating remainder");
}
let v1035 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1036 = g_cat("(", v1035, ")");
let v1037 = v1036;
let v1038 = g_precedence(p_op);
if ((v1038<=4n)) {
let v1040 = g_Expr("Bool", v1037);
return v1040;
}
if (rt_eq(p_a.m_kind, "F32")) {
let v1042 = g_cat("rt_f32(", v1037, ")");
v1037 = v1042;
}
let v1043 = g_storeTemp(p_t, p_a.m_kind, v1037);
return v1043;
}
let v1044 = rt_eq(p_op, "==");
if (!v1044) {
v1044 = rt_eq(p_op, "!="); }
if (v1044) {
if (rt_eq(p_a.m_kind, "Str")) {
let v1047 = "rt_eq(";
if (rt_eq(p_op, "!=")) {
v1047 = "!rt_eq(";
}
let v1049 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1050 = g_cat(v1047, v1049, ")");
let v1051 = g_Expr("Bool", v1050);
return v1051;
}
let v1052 = g_scalarInt(p_a.m_kind);
let v1053 = (!v1052);
if (v1053) {
v1053 = !rt_eq(p_a.m_kind, "Bool"); }
if (v1053) {
g_error(p_t, "expected comparable scalars");
}
}
else {
let v1056 = g_scalarInt(p_a.m_kind);
if ((!v1056)) {
g_error(p_t, "expected integer operands");
}
}
let v1058 = g_precedence(p_op);
if ((v1058<=4n)) {
let v1060 = g_cat(p_a.m_code, p_op, p_b.m_code);
let v1061 = g_cat("(", v1060, ")");
let v1062 = g_Expr("Bool", v1061);
return v1062;
}
let v1063 = "add";
if (rt_eq(p_op, "-")) {
v1063 = "sub";
}
if (rt_eq(p_op, "*")) {
v1063 = "mul";
}
if (rt_eq(p_op, "/")) {
v1063 = "div";
}
if (rt_eq(p_op, "%")) {
v1063 = "rem";
}
if (!rt_eq(p_a.m_kind, "Int")) {
let v1069 = g_cat(p_a.m_kind, "_", v1063);
v1063 = v1069;
}
let v1070 = g_cat("rt_", v1063, "(");
let v1071 = g_cat(p_a.m_code, ", ", p_b.m_code);
let v1072 = g_cat(v1070, v1071, ")");
let v1073 = g_storeTemp(p_t, p_a.m_kind, v1072);
return v1073;
}
function g_expression(p_t, p_minRank) {
let v1076 = g_atom(p_t);
let v1077 = v1076;
while (true) {
let v1078 = g_peek(p_t);
let v1079 = rt_eq(v1078, ".");
if (!v1079) {
let v1080 = g_peek(p_t);
v1079 = rt_eq(v1080, "["); }
if (!(v1079)) break;
let v1082 = g_accept(p_t, "[");
if (v1082) {
g_same(p_t, "Ints", v1077.m_kind);
let v1084 = g_expression(p_t, 1n);
let v1085 = v1084;
g_same(p_t, "Int", v1085.m_kind);
g_requireToken(p_t, "]");
let v1086 = g_cat(v1077.m_code, ", ", v1085.m_code);
let v1087 = g_cat("rt_index(", v1086, ")");
let v1088 = g_storeTemp(p_t, "Int", v1087);
v1077 = v1088;
}
else {
g_requireToken(p_t, ".");
let v1090 = g_identifier(p_t);
let v1091 = v1090;
let v1092 = g_accept(p_t, "(");
if (v1092) {
let v1094 = g_cat(v1077.m_kind, "::", v1091);
let v1095 = g_call(p_t, v1094, v1077);
v1077 = v1095;
}
else {
let v1097 = g_key("field", v1077.m_kind);
let v1098 = g_key(v1097, v1091);
let v1099 = rt_lookup(p_t, v1098);
let v1100 = v1099;
if (rt_eq(v1100, "")) {
let v1102 = rt_concat("unknown field ", v1091);
g_error(p_t, v1102);
}
let v1103 = g_cat(v1077.m_code, ".m_", v1091);
let v1104 = g_Expr(v1100, v1103);
v1077 = v1104;
}
}
}
while (true) {
let v1105 = g_peek(p_t);
let v1106 = g_precedence(v1105);
if (!((v1106>=p_minRank))) break;
let v1108 = g_take(p_t);
let v1109 = v1108;
let v1110 = g_precedence(v1109);
let v1111 = v1110;
if ((v1111<=2n)) {
g_same(p_t, "Bool", v1077.m_kind);
let v1113 = g_storeTemp(p_t, "Bool", v1077.m_code);
let v1114 = v1113;
let v1115 = v1114.m_code;
if (rt_eq(v1109, "||")) {
let v1117 = rt_concat("!", v1115);
v1115 = v1117;
}
let v1118 = g_cat("if (", v1115, ") {");
g_emit(p_t, v1118);
let v1119 = rt_add(v1111, 1n);
let v1120 = g_expression(p_t, v1119);
let v1121 = v1120;
g_same(p_t, "Bool", v1121.m_kind);
let v1122 = rt_concat(v1121.m_code, "; }");
let v1123 = g_cat(v1114.m_code, " = ", v1122);
g_emit(p_t, v1123);
v1077 = v1114;
}
else {
let v1125 = rt_add(v1111, 1n);
let v1126 = g_expression(p_t, v1125);
let v1127 = v1126;
let v1128 = g_combine(p_t, v1109, v1077, v1127);
v1077 = v1128;
}
}
return v1077;
}
function g_conditional(p_t) {
let v1131 = g_expression(p_t, 1n);
let v1132 = v1131;
g_same(p_t, "Bool", v1132.m_kind);
let v1133 = g_cat("if (", v1132.m_code, ") {");
g_emit(p_t, v1133);
let v1134 = g_block(p_t);
let v1135 = v1134;
g_emit(p_t, "}");
let v1136 = g_accept(p_t, "else");
if ((!v1136)) {
return false;
}
g_emit(p_t, "else {");
let v1138 = false;
let v1139 = g_accept(p_t, "if");
if (v1139) {
let v1141 = g_conditional(p_t);
v1138 = v1141;
}
else {
let v1143 = g_block(p_t);
v1138 = v1143;
}
g_emit(p_t, "}");
let v1144 = v1135;
if (v1144) {
v1144 = v1138; }
return v1144;
}
function g_matchArms(p_t) {
let v1147 = g_expression(p_t, 1n);
let v1148 = v1147;
let v1149 = g_storeTemp(p_t, v1148.m_kind, v1148.m_code);
let v1150 = v1149;
g_requireToken(p_t, "{");
let v1151 = rt_dictionary();
let v1152 = v1151;
let v1153 = true;
let v1154 = false;
let v1155 = true;
while (true) {
let v1156 = g_peek(p_t);
if (!(!rt_eq(v1156, "}"))) break;
if (v1154) {
g_error(p_t, "unreachable match arm");
}
let v1159 = "";
if ((!v1153)) {
v1159 = "else ";
}
let v1161 = rt_lookup(p_t, "scope");
let v1162 = v1161;
let v1163 = g_key("payload", v1150.m_kind);
let v1164 = rt_lookup(p_t, v1163);
let v1165 = v1164;
let v1166 = g_accept(p_t, "_");
if (v1166) {
v1154 = true;
let v1168 = rt_concat(v1159, "{");
g_emit(p_t, v1168);
}
else {
if (!rt_eq(v1165, "")) {
let v1170 = g_take(p_t);
let v1171 = v1170;
let v1172 = !rt_eq(v1171, "Ok");
if (v1172) {
v1172 = !rt_eq(v1171, "Err"); }
if (v1172) {
g_error(p_t, "expected Ok or Err");
}
let v1174 = rt_lookup(v1152, v1171);
if (!rt_eq(v1174, "")) {
g_error(p_t, "duplicate Result arm");
}
rt_put(v1152, v1171, "yes");
g_requireToken(p_t, "(");
let v1176 = g_identifier(p_t);
let v1177 = v1176;
g_requireToken(p_t, ")");
let v1178 = g_fresh(p_t);
let v1179 = v1178;
let v1180 = g_key("parent", v1179);
rt_put(p_t, v1180, v1162);
rt_put(p_t, "scope", v1179);
let v1181 = rt_concat(v1150.m_code, ".ok");
let v1182 = v1181;
if (rt_eq(v1171, "Err")) {
let v1184 = rt_concat("!", v1182);
v1182 = v1184;
}
if (v1153) {
let v1186 = g_cat("if (", v1182, ") {");
g_emit(p_t, v1186);
}
else {
g_emit(p_t, "else {");
v1154 = true;
}
if (rt_eq(v1171, "Ok")) {
let v1189 = rt_concat(v1150.m_code, ".val");
g_bind(p_t, v1177, v1165, v1189, false);
}
else {
let v1191 = rt_concat(v1150.m_code, ".err");
g_bind(p_t, v1177, "Str", v1191, false);
}
}
else {
let v1193 = g_accept(p_t, "-");
let v1194 = v1193;
let v1195 = g_peek(p_t);
let v1196 = v1195;
let v1197 = rt_byteAt(v1196, 0n);
let v1198 = g_digit(v1197);
let v1199 = (!v1198);
if (v1199) {
let v1200 = rt_byteAt(v1196, 0n);
v1199 = (v1200!=34n); }
let v1201 = v1199;
if (v1201) {
v1201 = !rt_eq(v1196, "true"); }
let v1202 = v1201;
if (v1202) {
v1202 = !rt_eq(v1196, "false"); }
if (v1202) {
g_error(p_t, "expected literal or _");
}
let v1204 = g_atom(p_t);
let v1205 = v1204;
let v1206 = v1196;
if (v1194) {
g_same(p_t, "Int", v1205.m_kind);
let v1208 = rt_concat("-", v1205.m_code);
let v1209 = g_Expr("Int", v1208);
v1205 = v1209;
if (!rt_eq(v1196, "0")) {
let v1211 = rt_concat("-", v1196);
v1206 = v1211;
}
}
let v1212 = rt_lookup(v1152, v1206);
if (!rt_eq(v1212, "")) {
g_error(p_t, "duplicate pattern");
}
rt_put(v1152, v1206, "yes");
let v1214 = g_combine(p_t, "==", v1150, v1205);
let v1215 = v1214;
let v1216 = rt_lookup(v1152, "true");
let v1217 = !rt_eq(v1216, "");
if (v1217) {
let v1218 = rt_lookup(v1152, "false");
v1217 = !rt_eq(v1218, ""); }
if (v1217) {
v1154 = true;
g_emit(p_t, "else {");
}
else {
let v1221 = rt_concat(v1159, "if (");
let v1222 = g_cat(v1221, v1215.m_code, ") {");
g_emit(p_t, v1222);
}
}
}
g_requireToken(p_t, "=>");
let v1223 = g_block(p_t);
if ((!v1223)) {
v1155 = false;
}
rt_put(p_t, "scope", v1162);
g_emit(p_t, "}");
v1153 = false;
let v1225 = g_peek(p_t);
if (!rt_eq(v1225, "}")) {
g_requireToken(p_t, ",");
}
}
if ((!v1154)) {
g_error(p_t, "non-exhaustive match, add _");
}
let v1228 = g_take(p_t);
return v1155;
}
function g_statement(p_t) {
let v1231 = g_accept(p_t, "match");
if (v1231) {
let v1233 = g_matchArms(p_t);
return v1233;
}
let v1234 = g_accept(p_t, "if");
if (v1234) {
let v1236 = g_conditional(p_t);
return v1236;
}
let v1237 = g_accept(p_t, "while");
if (v1237) {
g_emit(p_t, "while (true) {");
let v1239 = g_expression(p_t, 1n);
let v1240 = v1239;
g_same(p_t, "Bool", v1240.m_kind);
let v1241 = g_cat("if (!(", v1240.m_code, ")) break;");
g_emit(p_t, v1241);
let v1242 = g_block(p_t);
g_emit(p_t, "}");
return false;
}
let v1243 = g_accept(p_t, "return");
if (v1243) {
let v1245 = rt_lookup(p_t, "return");
let v1246 = v1245;
let v1247 = g_peek(p_t);
if (rt_eq(v1247, ";")) {
g_same(p_t, v1246, "Unit");
g_emit(p_t, "return;");
}
else {
let v1250 = g_expression(p_t, 1n);
let v1251 = v1250;
if (rt_eq(v1251.m_kind, "Unit")) {
g_error(p_t, "cannot return a void expression");
}
g_same(p_t, v1246, v1251.m_kind);
let v1253 = g_cat("return ", v1251.m_code, ";");
g_emit(p_t, v1253);
}
g_requireToken(p_t, ";");
return true;
}
let v1254 = g_peek(p_t);
let v1255 = rt_eq(v1254, "var");
if (!v1255) {
let v1256 = g_peek(p_t);
v1255 = rt_eq(v1256, "let"); }
if (v1255) {
let v1258 = g_take(p_t);
let v1259 = rt_eq(v1258, "var");
let v1260 = g_identifier(p_t);
let v1261 = v1260;
let v1262 = "";
let v1263 = g_accept(p_t, ":");
if (v1263) {
let v1265 = g_kindOf(p_t);
v1262 = v1265;
}
g_requireToken(p_t, "=");
let v1266 = g_expression(p_t, 1n);
let v1267 = v1266;
let v1268 = g_accept(p_t, "?");
if (v1268) {
let v1270 = rt_lookup(p_t, "return");
let v1271 = v1270;
let v1272 = g_key("payload", v1267.m_kind);
let v1273 = rt_lookup(p_t, v1272);
let v1274 = v1273;
let v1275 = rt_eq(v1274, "");
if (!v1275) {
let v1276 = g_key("payload", v1271);
let v1277 = rt_lookup(p_t, v1276);
v1275 = rt_eq(v1277, ""); }
if (v1275) {
g_error(p_t, "? needs a Result value and return type");
}
let v1279 = rt_concat(v1267.m_code, ".err");
let v1280 = g_variant(p_t, v1271, false, v1279);
let v1281 = v1280;
let v1282 = g_cat("if (!", v1267.m_code, ".ok) return ");
let v1283 = g_cat(v1282, v1281, ";");
g_emit(p_t, v1283);
let v1284 = rt_concat(v1267.m_code, ".val");
let v1285 = g_Expr(v1274, v1284);
v1267 = v1285;
}
if (!rt_eq(v1262, "")) {
g_same(p_t, v1262, v1267.m_kind);
}
let v1287 = g_fresh(p_t);
let v1288 = v1287;
g_bind(p_t, v1261, v1267.m_kind, v1288, v1259);
let v1289 = g_declaration(p_t, v1267.m_kind, v1288);
let v1290 = rt_concat(v1267.m_code, ";");
let v1291 = g_cat(v1289, " = ", v1290);
g_emit(p_t, v1291);
}
else {
let v1293 = rt_lookup(p_t, "pos");
let v1294 = rt_number(v1293);
let v1295 = rt_add(v1294, 1n);
let v1296 = rt_digits(v1295);
let v1297 = rt_lookup(p_t, v1296);
let v1298 = v1297;
let v1299 = rt_eq(v1298, "=");
if (!v1299) {
v1299 = rt_eq(v1298, "+="); }
let v1300 = v1299;
if (!v1300) {
v1300 = rt_eq(v1298, "-="); }
let v1301 = v1300;
if (!v1301) {
v1301 = rt_eq(v1298, "*="); }
if (v1301) {
let v1303 = g_identifier(p_t);
let v1304 = g_variable(p_t, v1303);
let v1305 = v1304;
let v1306 = g_key("mut", v1305.m_code);
let v1307 = rt_lookup(p_t, v1306);
if (rt_eq(v1307, "")) {
g_error(p_t, "cannot assign to immutable binding");
}
let v1309 = g_take(p_t);
let v1310 = v1309;
let v1311 = g_expression(p_t, 1n);
let v1312 = v1311;
g_same(p_t, v1305.m_kind, v1312.m_kind);
if (!rt_eq(v1310, "=")) {
let v1314 = rt_cut(v1310, 0n, 1n);
let v1315 = g_combine(p_t, v1314, v1305, v1312);
v1312 = v1315;
}
let v1316 = rt_concat(v1312.m_code, ";");
let v1317 = g_cat(v1305.m_code, " = ", v1316);
g_emit(p_t, v1317);
}
else {
let v1319 = g_expression(p_t, 1n);
}
}
g_requireToken(p_t, ";");
return false;
}
function g_block(p_t) {
g_requireToken(p_t, "{");
let v1322 = rt_lookup(p_t, "scope");
let v1323 = v1322;
let v1324 = g_fresh(p_t);
let v1325 = v1324;
let v1326 = g_key("parent", v1325);
rt_put(p_t, v1326, v1323);
rt_put(p_t, "scope", v1325);
let v1327 = false;
while (true) {
let v1328 = g_peek(p_t);
if (!(!rt_eq(v1328, "}"))) break;
if (v1327) {
g_error(p_t, "unreachable statement");
}
let v1331 = g_statement(p_t);
v1327 = v1331;
}
let v1332 = g_take(p_t);
rt_put(p_t, "scope", v1323);
return v1327;
}
function g_body(p_t, p_name) {
let v1335 = g_key("body", p_name);
let v1336 = rt_lookup(p_t, v1335);
rt_put(p_t, "pos", v1336);
let v1337 = g_key("space", p_name);
let v1338 = rt_lookup(p_t, v1337);
rt_put(p_t, "currentSpace", v1338);
let v1339 = g_key("substitution", p_name);
let v1340 = rt_lookup(p_t, v1339);
rt_put(p_t, "typeVar", v1340);
let v1341 = g_key("actual", p_name);
let v1342 = rt_lookup(p_t, v1341);
rt_put(p_t, "concrete", v1342);
let v1343 = g_key("fn", p_name);
let v1344 = rt_lookup(p_t, v1343);
let v1345 = v1344;
rt_put(p_t, "return", v1345);
let v1346 = g_fresh(p_t);
rt_put(p_t, "scope", v1346);
let v1347 = 0n;
let v1348 = g_key("param", p_name);
let v1349 = v1348;
while (true) {
let v1350 = rt_digits(v1347);
let v1351 = g_key(v1349, v1350);
let v1352 = rt_lookup(p_t, v1351);
if (!(!rt_eq(v1352, ""))) break;
let v1354 = rt_digits(v1347);
let v1355 = g_key(v1349, v1354);
let v1356 = rt_lookup(p_t, v1355);
let v1357 = v1356;
let v1358 = g_key("parameter", p_name);
let v1359 = g_key(v1358, v1357);
let v1360 = rt_lookup(p_t, v1359);
let v1361 = rt_concat("p_", v1357);
g_bind(p_t, v1357, v1360, v1361, false);
let v1362 = rt_add(v1347, 1n);
v1347 = v1362;
}
let v1363 = g_key("header", p_name);
let v1364 = rt_lookup(p_t, v1363);
let v1365 = rt_concat(v1364, " {");
g_emit(p_t, v1365);
let v1366 = g_block(p_t);
let v1367 = v1366;
let v1368 = !rt_eq(v1345, "Unit");
if (v1368) {
v1368 = (!v1367); }
if (v1368) {
let v1370 = rt_concat("missing return in ", p_name);
g_error(p_t, v1370);
}
g_emit(p_t, "}");
}
function g_compile(p_file, p_mode, p_css) {
let v1373 = rt_dictionary();
let v1374 = v1373;
rt_put(v1374, "counter", "0");
let v1375 = rt_eq(p_mode, "--web");
let v1376 = rt_eq(p_mode, "--c");
if (!v1376) {
v1376 = rt_eq(p_mode, "--native"); }
let v1377 = v1376;
if (v1377) {
rt_put(v1374, "native", "yes");
}
if (v1375) {
rt_put(v1374, "web", "yes");
}
let v1380 = rt_readText(p_file);
let v1381 = v1380;
g_lex(v1374, p_file, v1381);
let v1382 = g_peek(v1374);
let v1383 = v1382;
let v1384 = !rt_eq(v1383, "");
if (v1384) {
v1384 = !rt_eq(v1383, "fn"); }
let v1385 = v1384;
if (v1385) {
v1385 = !rt_eq(v1383, "mod"); }
let v1386 = v1385;
if (v1386) {
v1386 = !rt_eq(v1383, "struct"); }
let v1387 = v1386;
if (v1387) {
v1387 = !rt_eq(v1383, "interface"); }
let v1388 = v1387;
if (v1388) {
v1388 = !rt_eq(v1383, "impl"); }
if (v1388) {
let v1390 = g_cat("fn main() { ", v1381, "\n}");
g_lex(v1374, p_file, v1390);
}
g_library(v1374);
let v1391 = g_scan(v1374, p_file, "", 0n, false);
let v1392 = v1391;
let v1393 = rt_lookup(v1374, "fn:main");
let v1394 = !rt_eq(v1393, "Unit");
if (!v1394) {
let v1395 = rt_lookup(v1374, "params:main");
v1394 = !rt_eq(v1395, ""); }
if (v1394) {
g_error(v1374, "expected fn main()");
}
let v1397 = rt_finish(v1374);
let v1398 = v1397;
let v1399 = 0n;
let v1400 = rt_digits(v1392);
rt_put(v1374, "count", v1400);
while (true) {
let v1401 = rt_lookup(v1374, "count");
let v1402 = rt_number(v1401);
if (!((v1399<v1402))) break;
let v1404 = rt_digits(v1399);
let v1405 = g_key("function", v1404);
let v1406 = rt_lookup(v1374, v1405);
let v1407 = v1406;
let v1408 = g_key("generic", v1407);
let v1409 = rt_lookup(v1374, v1408);
if (rt_eq(v1409, "")) {
g_body(v1374, v1407);
}
let v1411 = rt_add(v1399, 1n);
v1399 = v1411;
}
if (v1377) {
g_emit(v1374, "int main(int argc, char **argv) { rt_init(argc, argv); g_main(); return 0; }");
let v1413 = rt_finish(v1374);
let v1414 = v1413;
let v1415 = rt_lookup(v1374, "results");
let v1416 = rt_lookup(v1374, "prototypes");
let v1417 = g_cat(v1398, v1415, v1416);
let v1418 = v1417;
let v1419 = rt_resource("selfhost/runtime.c");
let v1420 = rt_bytes(v1398);
let v1421 = rt_bytes(v1414);
let v1422 = rt_cut(v1414, v1420, v1421);
let v1423 = rt_concat(v1418, v1422);
let v1424 = g_cat(v1419, "\n", v1423);
return v1424;
}
let v1425 = rt_resource("granlang/core.js");
let v1426 = rt_resource("selfhost/values.js");
let v1427 = g_cat(v1425, "\n", v1426);
let v1428 = v1427;
if (v1375) {
let v1430 = "";
if (!rt_eq(p_css, "")) {
let v1432 = rt_readText(p_css);
v1430 = v1432;
}
let v1433 = rt_lookup(v1374, "fn:update");
let v1434 = !rt_eq(v1433, "Unit");
if (!v1434) {
let v1435 = rt_lookup(v1374, "params:update");
v1434 = !rt_eq(v1435, "Str:Str:"); }
if (v1434) {
g_error(v1374, "web target requires fn update(action: String, value: String)");
}
let v1437 = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>GRAN</title><style>";
let v1438 = g_cat(v1437, v1430, "</style></head><body><script>\n\"use strict\";\nlet ui;\n");
let v1439 = v1438;
let v1440 = rt_resource("granlang/browser.js");
let v1441 = g_cat(v1428, "\n", v1440);
let v1442 = v1441;
let v1443 = g_cat(v1439, v1442, "\n");
let v1444 = rt_finish(v1374);
let v1445 = g_cat(v1443, v1444, "\nmount(g_main, g_update);\n</script></body></html>\n");
return v1445;
}
g_emit(v1374, "reset(); g_main();");
let v1446 = g_cat("\"use strict\";\n", v1428, "\n");
let v1447 = rt_resource("selfhost/node.js");
let v1448 = rt_finish(v1374);
let v1449 = rt_concat("\n", v1448);
let v1450 = g_cat(v1446, v1447, v1449);
return v1450;
}
function g_main() {
let v1453 = rt_argument(1n);
let v1454 = v1453;
if (rt_eq(v1454, "--version")) {
rt_printStr("GRAN self-hosted 0.1 experimental");
return;
}
let v1456 = rt_eq(v1454, "--help");
if (!v1456) {
v1456 = rt_eq(v1454, ""); }
if (v1456) {
rt_printStr("gran check|run FILE.gran");
rt_printStr("gran build [--js|--web|--c|--native] FILE.gran -o OUTPUT [--css FILE]");
return;
}
let v1458 = !rt_eq(v1454, "build");
if (v1458) {
v1458 = !rt_eq(v1454, "check"); }
let v1459 = v1458;
if (v1459) {
v1459 = !rt_eq(v1454, "run"); }
if (v1459) {
rt_fail("expected build, check or run (use --help)");
}
let v1461 = "--js";
let v1462 = "";
let v1463 = "";
let v1464 = "";
let v1465 = 2n;
while (true) {
let v1466 = rt_argument(v1465);
if (!(!rt_eq(v1466, ""))) break;
let v1468 = rt_argument(v1465);
let v1469 = v1468;
let v1470 = rt_eq(v1469, "--web");
if (!v1470) {
v1470 = rt_eq(v1469, "--js"); }
let v1471 = v1470;
if (!v1471) {
v1471 = rt_eq(v1469, "--native"); }
let v1472 = v1471;
if (!v1472) {
v1472 = rt_eq(v1469, "--c"); }
if (v1472) {
v1461 = v1469;
}
else {
if (rt_eq(v1469, "-o")) {
let v1475 = rt_add(v1465, 1n);
v1465 = v1475;
let v1476 = rt_argument(v1465);
v1463 = v1476;
if (rt_eq(v1463, "")) {
rt_fail("missing output path");
}
}
else {
if (rt_eq(v1469, "--css")) {
let v1479 = rt_add(v1465, 1n);
v1465 = v1479;
let v1480 = rt_argument(v1465);
v1464 = v1480;
if (rt_eq(v1464, "")) {
rt_fail("missing stylesheet path");
}
}
else {
let v1482 = rt_eq(v1462, "");
if (v1482) {
let v1483 = rt_byteAt(v1469, 0n);
v1482 = (v1483!=45n); }
if (v1482) {
v1462 = v1469;
}
else {
let v1486 = rt_concat("unexpected argument ", v1469);
rt_fail(v1486);
}
}
}
}
let v1487 = rt_add(v1465, 1n);
v1465 = v1487;
}
if (rt_eq(v1462, "")) {
rt_fail("missing source path");
}
let v1489 = !rt_eq(v1464, "");
if (v1489) {
v1489 = !rt_eq(v1461, "--web"); }
if (v1489) {
rt_fail("--css needs --web");
}
let v1491 = rt_eq(v1454, "build");
if (v1491) {
v1491 = rt_eq(v1463, ""); }
if (v1491) {
rt_fail("build requires -o OUTPUT");
}
let v1493 = !rt_eq(v1454, "build");
if (v1493) {
v1493 = !rt_eq(v1463, ""); }
if (v1493) {
rt_fail("-o requires build");
}
let v1495 = rt_eq(v1454, "run");
if (v1495) {
v1495 = !rt_eq(v1461, "--js"); }
if (v1495) {
rt_fail("run uses JS, use build for other targets");
}
let v1497 = g_compile(v1462, v1461, v1464);
let v1498 = v1497;
if (rt_eq(v1454, "check")) {
return;
}
if (rt_eq(v1454, "run")) {
rt_executeJS(v1498);
return;
}
if (rt_eq(v1461, "--native")) {
rt_linkNative(v1463, v1498);
}
else {
rt_saveText(v1463, v1498);
}
}
reset(); g_main();
