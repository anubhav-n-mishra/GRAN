const {run,driver}=require("./project.cjs");
const [command,...args]=process.argv.slice(2);
try {
    if (command==="lsp") require("./tools.cjs").lsp();
    else if (command==="migrate") require("./migrate.cjs")(args);
    else if (command==="check" && args.includes("--json")) require("./tools.cjs").json(args);
    else if (command==="gateway") require("./gateway.cjs").launch(args);
    else if (command==="desktop") require("./desktop.cjs")(args[0]);
    else {
        if (command==="test" && args[0]==="--native") args.unshift(".");
        if (["build","run","check"].includes(command) && !args.length) args.push(".");
        if (!command || command==="--help") console.log("gran desktop|debug FILE.gran\ngran lsp\ngran gateway ORIGIN_PORT TLS_PORT CERT KEY\ngran migrate [--compare PREVIEW_EXECUTABLE] FILE.gran ...");
        run([...driver,...(command?[command,...args]:[])]);
    }
} catch (e) { console.error(e.message); process.exitCode=1; }
