// JSON bridge shared by VS Code and the stdio language server.
const fs=require("node:fs"),path=require("node:path");
const {fileURLToPath}=require("node:url");
const {spawnSync}=require("node:child_process");
const {home,driver}=require("./project.cjs");
const {analyze,format}=require("../editors/vscode/language.cjs");
function check(file,text,web=false) {
    const [bin,...args]=driver;
    const r=spawnSync(bin,[...args,"check","--stdin",...(web?["--web"]:[]),file],{
        input:text,encoding:"utf8",timeout:15000,maxBuffer:1048576,windowsHide:true,env:{...process.env,GRAN_HOME:home}
    });
    if (r.status===0) return {ok:true,diagnostics:[]};
    const msg=(r.stderr||r.error?.message||"compiler failed").trim();
    const match=msg.match(/^(.+?):(\d+):(\d+): (.*)$/m);
    const line=Number(match?.[2]||1);
    const row=text.split("\n")[line-1]||"";
    const prefix=Buffer.from(row).subarray(0,Number(match?.[3]||1)-1).toString();
    return {ok:false,diagnostics:[{level:"error",path:match?.[1]||file,line,
        column:Array.from(prefix).length+1,message:match?.[4]||msg,code:"GRAN"}]};
}
function json(args) {
    const file=args.find(a=>!a.startsWith("--"));
    if (!file) throw Error("check needs a source path");
    const result=check(file,fs.readFileSync(args.includes("--stdin")?0:file,"utf8"),args.includes("--web"));
    process.stdout.write(JSON.stringify(result)+"\n");
    if (!result.ok) process.exitCode=1;
}
function lsp() {
    const docs=new Map();
    let input=Buffer.alloc(0),shutdown=false;
    function send(packet) {
        const data=JSON.stringify({jsonrpc:"2.0",...packet});
        process.stdout.write("Content-Length: "+Buffer.byteLength(data)+"\r\n\r\n"+data);
    }
    function handle({method,params,id}) {
        const reply=result=>send({id,result});
        if (method==="initialize") return reply({capabilities:{textDocumentSync:1,documentFormattingProvider:true,
            completionProvider:{triggerCharacters:[":"]},definitionProvider:true}});
        if (method==="shutdown") {shutdown=true;return reply(null);}
        if (method==="exit") { process.exitCode=shutdown?0:1; process.stdin.pause();return; }
        const doc=params?.textDocument, uri=doc?.uri;
        if (method==="textDocument/didClose") {
            docs.delete(uri);
            return send({method:"textDocument/publishDiagnostics",params:{uri,diagnostics:[]}});
        }
        if (method==="textDocument/didOpen" || method==="textDocument/didChange") {
            const text=doc.text??params.contentChanges.at(-1).text;
            docs.set(uri,text);
            const file=uri.startsWith("file:")?fileURLToPath(uri):"buffer.gran";
            const lines=text.split("\n");
            const diagnostics=check(file,text,/\bui::/.test(analyze(text).code)).diagnostics.map(d=>{
                const local=path.resolve(file)===path.resolve(d.path);
                const line=local?Math.min(lines.length-1,d.line-1):0;
                const character=local?Array.from(lines[line]).slice(0,d.column-1).join("").length:0;
                return {source:"GRAN",severity:1,message:local?d.message:d.path+" "+d.message,
                    range:{start:{line,character},end:{line,character:Math.min(lines[line].length,character+1)}}};
            });
            return send({method:"textDocument/publishDiagnostics",params:{uri,version:doc.version,diagnostics}});
        }
        if (id===undefined) return;
        const text=docs.get(uri)||"",lines=text.split("\n");
        if (method==="textDocument/formatting") {
            const options=params.options;
            const tab=options.insertSpaces?" ".repeat(Math.min(16,options.tabSize)):"\t";
            return reply([{range:{start:{line:0,character:0},end:{line:lines.length-1,character:lines.at(-1).length}},newText:format(text,tab)}]);
        }
        const {symbols,code}=analyze(text);
        if (method==="textDocument/completion") {
            const names=new Set([...symbols.keys(),"async","await","match","Some","None","Option","Result","List","IntFn","tasks","channel","parallel","desktop","redis","server"]);
            return reply(Array.from(names,label=>({label,detail:symbols.get(label)||"GRAN"})));
        }
        if (method==="textDocument/definition") {
            const {line,character}=params.position,row=lines[line]||"";
            const name=(row.slice(0,character).match(/\w+$/)?.[0]||"")+(row.slice(character).match(/^\w+/)?.[0]||"");
            if (!name) return reply(null);
            const decl=new RegExp("\\b(?:fn|struct|enum|mod|let|var|interface)\\s+("+name+")\\b").exec(code);
            if (!decl) return reply(null);
            const before=code.slice(0,decl.index+decl[0].length-name.length).split("\n");
            const start={line:before.length-1,character:before.at(-1).length};
            return reply({uri,range:{start,end:{...start,character:start.character+name.length}}});
        }
        send({id,error:{code:-32601,message:"method not found"}});
    }
    process.stdin.on("data",chunk=>{
        input=Buffer.concat([input,chunk]);
        for (;;) {
            const i=input.indexOf("\r\n\r\n");
            if (i<0) {if (input.length>8192) throw Error("invalid LSP header"); return;}
            const n=Number(input.toString("ascii",0,i).match(/Content-Length:\s*(\d+)/i)?.[1]);
            if (!Number.isInteger(n)||n>8388608) throw Error("invalid LSP length");
            if (input.length<i+4+n) return;
            const body=input.toString("utf8",i+4,i+4+n);
            input=input.subarray(i+4+n);
            let packet;
            try {packet=JSON.parse(body);handle(packet);}
            catch(e) {send({id:packet?.id??null,error:{code:-32602,message:e.message}});}
        }
    });
}
module.exports={json,lsp};
