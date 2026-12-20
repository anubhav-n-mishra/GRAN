const {spawn}=require("node:child_process");
const {mkdtempSync,rmSync}=require("node:fs");
const path=require("node:path");
const {run,home,driver,executable}=require("./project.cjs");
module.exports=function desktop(source) {
    const dir=mkdtempSync(path.join(require("node:os").tmpdir(),"gran-window-"));
    const bin=path.join(dir,"application"+executable);
    process.on("exit",()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
    run([...driver,"build","--native",source,"-o",bin]);
    const options={stdio:["pipe","pipe","inherit"],windowsHide:true};
    const host=spawn(process.env.GRAN_WISH||"wish",[path.join(home,"granlang/desktop.tcl")],options);
    const app=spawn(bin,[],options);
    for (const [child,other] of [[host,app],[app,host]]) {
        child.once("error",e=>{ console.error(e.message); process.exitCode=1; other.kill(); });
        child.once("exit",code=>{ if (code) process.exitCode=1; other.stdin.end(); });
        child.stdin.on("error",e=>{ if (e.code!=="EPIPE") throw e; });
        child.stdout.pipe(other.stdin);
    }
};
