const assert = require("node:assert/strict");
const fs = require("node:fs");
const oniguruma = require("vscode-oniguruma");
const textmate = require("vscode-textmate");
const manifest = require("./package.json");

async function test() {
    const { languages, grammars, snippets } = manifest.contributes;
    assert(languages[0].extensions.includes(".gran"));
    assert.equal(languages[0].id, grammars[0].language);
    assert.equal(snippets[0].language, languages[0].id);
    assert(require(snippets[0].path)["Named test"]);
    assert.equal(require(languages[0].configuration).comments.lineComment, "//");

    await oniguruma.loadWASM(fs.readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm")));
    const registry = new textmate.Registry({
        onigLib: Promise.resolve(oniguruma),
        loadGrammar: async () => require(grammars[0].path),
    });
    const grammar = await registry.loadGrammar(grammars[0].scopeName);
    let state = textmate.INITIAL;
    function check(line, expected) {
        const result = grammar.tokenizeLine(line, state);
        state = result.ruleStack;
        for (const [word, scope] of Object.entries(expected)) {
            const start = line.indexOf(word);
            const token = result.tokens.find(t => t.startIndex <= start && t.endIndex > start);
            assert(token?.scopes.includes(scope + ".gran"), JSON.stringify({ word, token }));
        }
    }

    check("class Box<T: Ord>(value: Int) {", {
        class: "storage.type", Box: "entity.name.type", Int: "support.type"
    });
    check("fn add(mut self, n: Int) requires(n > 0) {", {
        add: "entity.name.function", mut: "storage.modifier", requires: "keyword.control",
        "0": "constant.numeric"
    });
    check('print(f"count {n}"); // hello', {
        print: "support.function", "{n}": "variable.other.interpolation", hello: "comment.line.double-slash"
    });
    check('let raw = r##"// print"##;', { print: "string.quoted.double.raw" });
    check("/* outer /* nested */", { nested: "comment.block" });
    check("still */ var x = 42;", { still: "comment.block", var: "storage.type", "42": "constant.numeric" });
    check("let amount: F32 = 1.5e-2f32;", { F32: "support.type", "1.5e-2f32": "constant.numeric" });
    check("let n: UInt = 3u;", { UInt: "support.type", "3u": "constant.numeric" });
    registry.dispose();
}

test().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
