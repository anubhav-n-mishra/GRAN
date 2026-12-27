// Synchronous CLI host. No file or network operation runs during checking.
const rt_hostArgc = () => BigInt(process.argv.length - 1);
const rt_hostError = text => console.error(text);
function rt_hostExchange(frame) {
    if (/[\n\r]/.test(frame)) rt_fail("invalid desktop frame");
    fs.writeFileSync(1,frame+"\n");
    const buf=Buffer.allocUnsafe(1048577);
    for (let i=0;i<buf.length;i++) {
        if (!fs.readSync(0,buf,i,1,null)) return "";
        if (buf[i]===10) return hostText(buf.subarray(0,i)).replace(/\r$/,"");
    }
    rt_fail("invalid desktop event");
}
function hostText(data) {
    if (data.includes(0)) throw Error("NUL in text");
    return decoder.decode(data);
}
function rt_hostRead(status, file, stdin) {
    try { return hostText(fs.readFileSync(stdin ? 0 : file)); }
    catch (e) {
        rt_put(status,"error",e.code && e.code !== "ERR_ENCODING_INVALID_ENCODED_DATA"
            ? "cannot read "+file : "invalid UTF-8 or NUL in text");
        return "";
    }
}
function rt_hostReadBytes(status, file) {
    try { return Array.from(fs.readFileSync(file), BigInt); }
    catch { rt_put(status,"error","cannot read "+file); return []; }
}
function rt_hostWrite(file, value, append) {
    try { fs.writeFileSync(file, value, {flag: append ? "a" : "w"}); return ""; }
    catch { return "cannot write "+file; }
}
function rt_hostWriteBytes(file, values, append) {
    if (values.some(n=>n<0n || n>255n)) return "byte outside 0..255";
    return rt_hostWrite(file, Buffer.from(values.map(Number)), append);
}
function rt_hostEntries(items, dir) {
    try {
        const names = fs.readdirSync(dir, {encoding:"buffer"}).sort(Buffer.compare);
        const prefix = dir.endsWith("/") || dir.endsWith(path.sep) ? dir : dir+"/";
        names.forEach((name,i)=>rt_put(items,String(i),prefix+hostText(name)));
        rt_put(items,"length",String(names.length));
        return "";
    } catch { return "cannot list "+dir; }
}
function rt_hostHttp(method,url,body,seconds) {
    const result = rt_dictionary();
    function error(message) { rt_put(result,"error",message); return result; }
    if (!["GET","POST","PUT","PATCH","DELETE"].includes(method) ||
        seconds < 1n || seconds > 120n || !/^https?:\/\//.test(url) ||
        /[\x00-\x20\x7f"\\]/.test(url)) return error("invalid HTTP request");
    const args = ["-q","--silent","--globoff","--proto","=http,https","--max-time",String(seconds),
        "--max-filesize","8388608","--write-out","%{http_code}","--request",method];
    if (["POST","PUT","PATCH"].includes(method))
        args.push("--header","Content-Type:application/json","--data-binary","@-");
    args.push("--url",url);
    const curl = process.platform === "win32"
        ? path.join(process.env.SystemRoot, "System32", "curl.exe") : "curl";
    const child = spawnSync(curl,args,{input:body,maxBuffer:8388611,windowsHide:true});
    if (child.error || child.status !== 0) return error("HTTP transfer failed (check curl, URL, timeout and size)");
    try {
        const text = hostText(child.stdout);
        if (!/[1-5][0-9]{2}$/.test(text)) return error("invalid HTTP status");
        rt_put(result,"status",text.slice(-3));
        rt_put(result,"body",text.slice(0,-3));
        return result;
    } catch { return error("invalid UTF-8 or NUL in text"); }
}

function rt_hostKind(file) {
    const s=fs.lstatSync(file,{throwIfNoEntry:false});
    return !s ? "" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other";
}
function rt_hostMkdir(dir) { fs.mkdirSync(dir,{mode:0o700}); return ""; }
function rt_hostEnter(dir) { process.chdir(dir); return ""; }
function rt_hostReal(dir) { return fs.realpathSync(dir).split(path.sep).join("/"); }
function rt_hostReadSmall(file) {
    if (fs.statSync(file).size>1048576) rt_fail("oversized file "+file);
    return hostText(fs.readFileSync(file));
}
function rt_hostReplace(file,text) {
    const tmp=file+".tmp."+require("node:crypto").randomUUID();
    fs.writeFileSync(tmp,text,{flag:"wx",mode:0o600});
    try { fs.renameSync(tmp,file); } finally { fs.rmSync(tmp,{force:true}); }
    return "";
}
function rt_hostPageHash(hex) {
    if(hex.length%2 || /[^0-9a-f]/.test(hex)) rt_fail("invalid page data");
    return require("node:crypto").createHash("sha256").update(Buffer.from(hex,"hex")).digest("hex");
}
function rt_hostSha256(text) {
    return require("node:crypto").createHash("sha256").update(text).digest("hex");
}

// The compiler owns test discovery and reporting. This host only executes
// one generated program and returns its exit status.
function rt_hostRunTest(code,mode) {
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"gran-case-"));
    const file=path.join(dir,mode==="--js"?"test.cjs":process.platform==="win32"?"test.exe":"test");
    try {
        if (mode==="--js") rt_saveText(file,code);
        else if (mode==="--native") rt_linkNative(file,code);
        else rt_fail("unsupported test target");
        const [cmd,...args]=mode==="--js"?[process.execPath,file]:[file];
        const result=spawnSync(cmd,args,{stdio:"inherit",timeout:30000,windowsHide:true});
        if (result.error) throw result.error;
        return BigInt(result.status??1);
    } finally { fs.rmSync(dir,{force:true,recursive:true}); }
}
// Bridge synchronous GRAN to Node's HTTPS transport. The URL is data, never
// part of the program. Keep the 1 MiB bound even without Content-Length.
function rt_hostFetch(url) {
    async function request() {
        const response=await fetch(process.argv[1],{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(15000)});
        if (response.status!==200) throw Error("HTTP "+response.status);
        let length=0;
        for await (const chunk of response.body) {
            length+=chunk.length;
            if (length>1048576) throw Error("oversized package");
            process.stdout.write(chunk);
        }
    }
    const result=rt_dictionary();
    const code="("+request.toString()+")().catch(e=>{console.error(e.message);process.exitCode=1})";
    const child=spawnSync(process.execPath,["-e",code,"--",url],{timeout:20000,maxBuffer:1048576,windowsHide:true});
    if (child.error || child.status!==0) rt_put(result,"error",child.stderr?.toString().trim()||"HTTPS transfer failed");
    else {
        rt_put(result,"status","200");
        rt_put(result,"body",hostText(child.stdout));
    }
    return result;
}
