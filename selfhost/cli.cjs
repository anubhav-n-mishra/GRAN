const {run,project,driver}=require("./project.cjs");
const [command,...args]=process.argv.slice(2);
try {
    if (command==="gateway") require("./gateway.cjs").launch(args);
    else if (command==="desktop") require("./desktop.cjs")(args[0]);
    else if (["init","lock","test"].includes(command)) project(command,args[0]&&!args[0].startsWith("-")?args.shift():".",args);
    else if (["build","run","check"].includes(command) && require("node:fs").statSync(args[0]||".",{throwIfNoEntry:false})?.isDirectory())
        project(command,args.shift()||".",args);
    else {
        if (!command || command==="--help") console.log("gran init|lock|test [DIR] [--native]\ngran build|run|check DIR [options]");
        run([...driver,...process.argv.slice(2)]);
    }
} catch (e) { console.error(e.message); process.exitCode=1; }
