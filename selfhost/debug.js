// Only emitted for 'gran debug'. No evaluation of user-supplied expressions.
const breakpoints=new Set();
let stepping=true;
function rt_debug(fn,line,locals) {
    if (!stepping && !breakpoints.has(line)) return;
    const show=text=>fs.writeSync(2,text+"\n");
    show(fn+" line "+line);
    for (;;) {
        fs.writeSync(2,"gran> ");
        const ch=Buffer.alloc(1);
        let input="";
        while (fs.readSync(0,ch,0,1,null)) {
            if (ch[0]===10) break;
            if (input.length<256) input+=String.fromCharCode(ch[0]);
        }
        if (ch[0]!==10) process.exit(0);
        const [cmd,arg]=input.trim().split(/\s+/);
        if (cmd==="s" || cmd==="step") {stepping=true; return;}
        if (cmd==="c" || cmd==="continue") {stepping=false; return;}
        if (cmd==="q" || cmd==="quit") process.exit(0);
        if (cmd==="b" && /^[1-9]\d*$/.test(arg)) {breakpoints.add(Number(arg)); continue;}
        if (cmd==="clear") {breakpoints.clear(); continue;}
        if (cmd==="p" || cmd==="locals") {
            const value=cmd==="locals"?locals:locals[arg];
            show(require("node:util").inspect(value,{depth:2,maxArrayLength:20,customInspect:false}));
        } else show("step | b LINE | continue | clear | p NAME | locals | quit");
    }
}
