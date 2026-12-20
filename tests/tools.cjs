const assert=require("node:assert/strict"),{spawnSync}=require("node:child_process");
const path=require("node:path");
const cli=path.resolve(__dirname,"../selfhost/cli.cjs");
function run(args,input) {
    return spawnSync(process.execPath,[cli,...args],{input,encoding:"utf8",timeout:20000,windowsHide:true});
}
const uri=require("node:url").pathToFileURL(path.resolve("gran-tools.gran")).href;
const text='fn main(){\nlet n=41;\nprint(n+1);\n}';
const bad='fn main(){print("🍵");print(missing);}';
const file=run(["check","--portable","--json","--stdin","draft.gran"],bad);
assert.equal(file.status,1);
assert.equal(JSON.parse(file.stdout).diagnostics[0].column,Array.from(bad.split("missing")[0]).length+1);
const request=[
    {id:0,method:"initialize"},
    {method:"textDocument/didOpen",params:{textDocument:{uri,text:bad,version:1}}},
    {method:"textDocument/didChange",params:{textDocument:{uri,version:2},contentChanges:[{text}]}},
    {id:1,method:"textDocument/completion",params:{textDocument:{uri}}},
    {id:2,method:"textDocument/definition",params:{textDocument:{uri},position:{line:2,character:6}}},
    {id:3,method:"textDocument/formatting",params:{textDocument:{uri},options:{insertSpaces:true,tabSize:4}}},
    {id:4,method:"shutdown"},{method:"exit"}
].map(x=>JSON.stringify({jsonrpc:"2.0",...x})).map(s=>"Content-Length: "+Buffer.byteLength(s)+"\r\n\r\n"+s).join("");
const out=run(["lsp"],request);
assert.equal(out.status,0,out.stderr);
const replies=out.stdout.split(/Content-Length: \d+\r\n\r\n/).slice(1).map(s=>JSON.parse(s));
assert.equal(replies[1].params.diagnostics[0].range.start.character,bad.indexOf("missing"));
assert.deepEqual(replies[2].params.diagnostics,[]);
assert.ok(replies[3].result.some(item=>item.label==="n"));
assert.equal(replies[4].result.range.start.line,1);
assert.match(replies[5].result[0].newText,/    let n = 41/);
const debug=run(["debug",path.resolve(__dirname,"../examples/portable_language.gran")],"b 24\ncontinue\np issue\ncontinue\n");
assert.equal(debug.status,0,debug.stderr);
assert.match(debug.stderr,/42n/);
assert.equal(debug.stdout.trim(),"GRAN #42");
console.log("LSP synchronization, UTF-16 diagnostics, completion, navigation, formatting and debugger passed");
