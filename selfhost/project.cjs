// Resolve a flat snapshot offline. Only the explicit fetch command uses HTTPS.
const {pin,cached,download}=require("./packages.cjs");
const fs=require("node:fs"), path=require("node:path");
const {createHash}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const home=path.resolve(__dirname,"..");
const seed=path.join(home,"selfhost/seed.cjs");
const executable=process.platform==="win32" ? ".exe" : "";
const driver=process.env.GRAN_DRIVER ? [path.resolve(process.env.GRAN_DRIVER)] : [process.execPath,seed];
function run([bin,...args],options={}) {
    const r=spawnSync(bin,args,{stdio:"inherit",env:{...process.env,GRAN_HOME:home},...options});
    if (r.error) throw r.error;
    if (r.status!==0) throw Error(bin+" exited with "+(r.signal||r.status));
}
function resolveProject(root,update=false,fetches=null) {
    const graph=new Map(),visiting=new Set();
    function visit(dir,expected) {
        const real=fs.realpathSync(dir);
        if (visiting.has(real)) throw Error("dependency cycle at "+real);
        const file=path.join(real,"gran.json");
        const raw=fs.readFileSync(file,"utf8");
        const {name,dependencies={}}=JSON.parse(raw);
        if (typeof name!=="string" || !/^[a-zA-Z_]\w*$/.test(name) ||
            expected && expected!==name) throw Error("invalid or mismatched package name in "+file);
        if (!dependencies || typeof dependencies!=="object" || Array.isArray(dependencies))
            throw Error("expected dependency map in "+file);
        if (graph.has(name)) {
            if (graph.get(name).real!==real) throw Error("conflicting package "+name);
            return;
        }
        visiting.add(real);
        const files=new Map();
        const sources=fs.readdirSync(real,{withFileTypes:true}).filter(f=>f.isFile() && f.name.endsWith(".gran")).map(f=>f.name).sort();
        if (!sources.includes(expected ? "lib.gran":"main.gran")) throw Error("missing entry in "+real);
        for (const f of sources) files.set(f,fs.readFileSync(path.join(real,f)));
        const digest=createHash("sha256").update(raw);
        if (expected) for (const [f,bytes] of files) digest.update(JSON.stringify([f,bytes.length])).update(bytes);
        graph.set(name,{name,real,files,hash:digest.digest("hex"),dependencies});
        for (const key of Object.keys(dependencies).sort()) {
            const value=dependencies[key];
            if (!/^[a-zA-Z_]\w*$/.test(key) || key==="main") throw Error("invalid library name "+key);
            if (typeof value==="string") {
                if (!value || path.isAbsolute(value)) throw Error("expected relative directory for "+key);
                visit(path.resolve(real,value),key);
            } else {
                const ref=pin(root,key,value);
                const id=JSON.stringify([ref.url.href,ref.version,ref.hash]);
                const prev=graph.get(key);
                if (prev && prev.real!==id) throw Error("conflicting package "+key);
                if (prev) continue;
                const files=new Map();
                if (fetches) fetches.push(ref);
                else files.set("lib.gran",cached(ref));
                graph.set(key,{name:key,real:id,files,hash:ref.hash});
            }
        }
        visiting.delete(real);
    }
    visit(root);
    if (fetches) return;
    const [main,...libs]=graph.values();
    const lock=path.join(root,"gran.lock");
    const data=JSON.stringify({format:1,packages:Object.fromEntries([...graph].map(([id,v])=>[id,v.hash]))},null,2)+"\n";
    if (update) {
        const tmp=lock+"."+process.pid+".tmp";
        fs.writeFileSync(tmp,data,{flag:"wx"});
        fs.renameSync(tmp,lock);
    } else if (!fs.existsSync(lock)||fs.readFileSync(lock,"utf8")!==data) {
        throw Error("missing or stale gran.lock, inspect dependencies and run gran lock");
    }
    return {main,libs};
}
async function fetchProject(dir=".") {
    const refs=[];
    resolveProject(path.resolve(dir),false,refs);
    for (const ref of refs) {
        await download(ref);
        console.log("verified",ref.name+"@"+ref.version,ref.hash);
    }
}
function init(root) {
    if (fs.existsSync(root) && fs.readdirSync(root).length) throw Error("init needs an empty directory");
    fs.mkdirSync(path.join(root,"tests"),{recursive:true});
    const name="pkg_"+path.basename(root).replace(/\W/g,"_");
    fs.writeFileSync(path.join(root,"gran.json"),JSON.stringify({name,dependencies:{}},null,2)+"\n",{flag:"wx"});
    fs.writeFileSync(path.join(root,"main.gran"),'mod math;\nfn main() { print(math::double(21)); }\n',{flag:"wx"});
    fs.writeFileSync(path.join(root,"math.gran"),'fn double(n: Int) -> Int { return n*2; }\n',{flag:"wx"});
    fs.writeFileSync(path.join(root,"tests/math.gran"),'mod math;\nfn main() { if math::double(21) != 42 { fail("double"); } }\n',{flag:"wx"});
    resolveProject(root,true);
}
function project(command,root,args) {
    root=path.resolve(root);
    if (command==="init") return init(root);
    const {main,libs}=resolveProject(root,command==="lock");
    if (command==="lock") return;
    const temp=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran-project-"));
    try {
        const write=(name,data)=>fs.writeFileSync(path.join(temp,name),data,{flag:"wx"});
        for (const [file,data] of main.files) if (file!=="main.gran") write(file,data);
        for (const lib of libs) {
            if (lib.name==="main") throw Error("library name main conflicts with application entry");
            write(lib.name+".gran",lib.files.get("lib.gran"));
        }
        const entry=path.join(temp,"main.gran");
        // All modules are scanned before function bodies, even when appended
        // after main. This keeps original diagnostic line numbers intact.
        const modules=libs.map(lib=>"mod "+lib.name+";").join("\n");
        function stage(data) {
            // Keep invalid source bytes intact for the compiler diagnostic.
            fs.writeFileSync(entry,Buffer.concat([data,Buffer.from("\n"+modules+"\n")]));
        }
        if (command!=="test") {
            stage(main.files.get("main.gran"));
            run([...driver,command,...args,entry]);
            return;
        }
        const dir=path.join(root,"tests");
        const cases=fs.readdirSync(dir).filter(f=>f.endsWith(".gran")).sort();
        if (!cases.length) throw Error("no GRAN test programs");
        let failed=0;
        for (const [i,file] of cases.entries()) {
            const isNative=args.includes("--native");
            const dest=path.join(temp,"case"+i+(isNative?executable:".cjs"));
            stage(fs.readFileSync(path.join(dir,file)));
            try {
                run([...driver,"build",isNative?"--native":"--js",entry,"-o",dest]);
                run(isNative?[dest]:[process.execPath,dest],{cwd:root,timeout:30000});
                console.log("PASS",file);
            } catch(e) { failed++; console.error("FAIL",file,e.message); }
        }
        if (failed) throw Error(failed+" of "+cases.length+" failed");
    } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}
module.exports={run,project,fetchProject,driver,home,seed,executable};
