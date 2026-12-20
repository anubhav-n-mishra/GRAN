// Migration is read-only by default. Comparing output explicitly runs both programs.
const {driver,home}=require("./project.cjs");
const {spawnSync}=require("node:child_process");
const path=require("node:path");
function invoke([bin,...args]) {
    const r=spawnSync(bin,args,{encoding:"utf8",timeout:30000,windowsHide:true,
        env:{...process.env,GRAN_HOME:home},stdio:["ignore","pipe","pipe"]});
    if (r.error) throw r.error;
    return {exit:r.status,out:r.stdout.replaceAll("\r\n","\n"),error:r.stderr.trim()};
}
module.exports=function migrate(args) {
    const compare=args[0]==="--compare";
    const preview=compare?args[1]:null;
    const files=args.slice(compare?2:0);
    if (!files.length || files.some(f=>f.startsWith("-")||!f.endsWith(".gran")))
        throw Error("usage: gran migrate [--compare PREVIEW_EXECUTABLE] FILE.gran ...");
    const results=files.map(file=>{
        const input=path.resolve(file);
        const check=invoke([...driver,"check",input]);
        if (check.exit!==0) return {file,ok:false,reason:check.error||"portable check failed"};
        if (!compare) return {file,ok:true};
        const before=invoke([preview,"run","--reference",input]);
        const after=invoke([...driver,"run",input]);
        if (before.exit!==0||after.exit!==0||before.out!==after.out)
            return {file,ok:false,reason:"execution or output mismatch",before,after};
        return {file,ok:true};
    });
    console.log(JSON.stringify({format:1,comparison:compare,results},null,2));
    if (results.some(item=>!item.ok)) process.exitCode=1;
};
