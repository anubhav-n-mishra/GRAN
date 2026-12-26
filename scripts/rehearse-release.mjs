// Local rehearsal only. This key never leaves memory and cannot identify a publisher.
import {generateKeyPairSync,createHash,sign} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdirSync,readFileSync,writeFileSync,readdirSync} from "node:fs";
import {resolve,join} from "node:path";

const [output,...inputs]=process.argv.slice(2);
if(!output || inputs.length!==4) throw Error("Expected OUTPUT WINDOWS_FULL WINDOWS_STANDALONE LINUX_FULL LINUX_STANDALONE");
const root=resolve(output);
mkdirSync(root);
const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const pub=join(root,"rehearsal.pem");
writeFileSync(pub,publicKey.export({format:"pem",type:"spki"}));
writeFileSync(join(root,"README.txt"),"GRAN beta.4-dev local rehearsal only. This disposable signature does not establish publisher identity. Do not distribute.\n");
const sha=data=>createHash("sha256").update(data).digest("hex");
const signFile=file=>{
    const data=readFileSync(file);
    writeFileSync(file+".sig",sign(null,data,privateKey),{flag:"wx"});
    execFileSync(process.execPath,["scripts/verify-archive.mjs",file,file+".sig",pub]);
};
let sums="";
for(const [i,source] of inputs.entries()) {
    const win=i<2;
    const folder=win?"GRAN-windows-x64":"GRAN-linux-x64";
    const outputName=folder+(win?".zip":".tar.gz");
    const sub=(i%2?"standalone":"full")+"/"+(win?"windows":"linux");
    const dir=join(root,sub);
    mkdirSync(dir,{recursive:true});
    const file=join(dir,outputName);
    const executable=join(source,win?"gran.exe":"gran");
    const hash=sha(readFileSync(executable));
    execFileSync(process.env.PYTHON||"python",["-c",`
import sys,tarfile,zipfile,hashlib
from pathlib import Path
src,dest,folder,exe,digest=sys.argv[1:]
src=Path(src)
entries=[]
for p in sorted(src.rglob("*")):
    if p.is_symlink(): raise ValueError(p)
    if p.is_file(): entries.append((p,folder+"/kit/"+p.relative_to(src).as_posix()))
name=folder+"/kit/"+exe
if dest.endswith(".zip"):
    with zipfile.ZipFile(dest,"x",zipfile.ZIP_DEFLATED) as z:
        for p,n in entries: z.write(p,n)
    with zipfile.ZipFile(dest) as z:
        assert z.testzip() is None
        binary=z.read(name)
else:
    with tarfile.open(dest,"x:gz") as t:
        for p,n in entries:
            info=t.gettarinfo(str(p),arcname=n)
            info.mode=0o755 if n==name else 0o644
            info.uid=info.gid=0
            info.uname=info.gname=""
            with p.open("rb") as f: t.addfile(info,f)
    with tarfile.open(dest) as t:
        assert t.getmember(name).mode==0o755
        binary=t.extractfile(name).read()
assert hashlib.sha256(binary).hexdigest()==digest
`,source,file,folder,win?"gran.exe":"gran",hash]);
    execFileSync(process.execPath,["scripts/offline-installer.mjs",file]);
    for(const name of readdirSync(dir).sort()) {
        const path=join(dir,name);
        signFile(path);
        sums+=sha(readFileSync(path))+"  "+sub+"/"+name+"\n";
    }
    console.log(sub,"compiler",hash);
}
const manifest=join(root,"SHA256SUMS");
writeFileSync(manifest,sums);
signFile(manifest);
console.log("Rehearsal public key SHA-256",sha(readFileSync(pub)));
