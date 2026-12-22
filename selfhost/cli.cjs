const {run,project,driver}=require("./project.cjs");
const [command,...args]=process.argv.slice(2);
try {
    if (command==="fetch") require("./project.cjs").fetchProject(args[0]).catch(e=>{console.error(e.message); process.exitCode=1;});
    else if (command==="lsp") require("./tools.cjs").lsp();
    else if (command==="migrate") require("./migrate.cjs")(args);
    else if (command==="check" && args.includes("--json")) require("./tools.cjs").json(args);
    else if (command==="gateway") require("./gateway.cjs").launch(args);
    else if (command==="desktop") require("./desktop.cjs")(args[0]);
    else if (["init","lock","test"].includes(command)) project(command,args[0]&&!args[0].startsWith("-")?args.shift():".",args);
    else if (["build","run","check"].includes(command) && require("node:fs").statSync(args[0]||".",{throwIfNoEntry:false})?.isDirectory())
        project(command,args.shift()||".",args);
    else {
        if (!command || command==="--help") console.log("gran init|fetch|lock|test [DIR] [--native]\ngran build|run|check DIR [options]\ngran desktop|debug FILE.gran\ngran lsp\ngran gateway ORIGIN_PORT TLS_PORT CERT KEY");
        if (!command || command==="--help") console.log("gran migrate [--compare PREVIEW_EXECUTABLE] FILE.gran ...");
        run([...driver,...process.argv.slice(2)]);
    }
} catch (e) { console.error(e.message); process.exitCode=1; }
