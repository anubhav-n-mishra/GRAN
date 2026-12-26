// Optional Node launcher for editor, migration and desktop tools.
const path=require("node:path");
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
module.exports={run,driver,home,seed,executable};
