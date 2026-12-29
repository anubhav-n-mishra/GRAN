import {readFileSync} from "node:fs";

export const version="1.0.0-testing.0";

// All source entries below are UTF-8 text. Git checkout line endings
// must not change their identity on another build host.
export function sourceText(path) {
    const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    return decoder.decode(readFileSync(path)).replaceAll("\r\n","\n");
}

// Keep the REST routes identical across both storage providers. The
// standalone kit gets its own filename and never opens the SQLite default.
export function standaloneTasks() {
    const source=sourceText(new URL("../examples/portable_tasks.gran",import.meta.url));
    const local=source.replaceAll("sqlite::","sql::").replaceAll("db: Int","db: Table")
        .replace("portable-tasks.sqlite3","portable-tasks.gsql");
    if(!local.includes("sql::open(") || !local.includes("portable-tasks.gsql") || local.includes("sqlite3"))
        throw Error("Review the standalone task database adapter");
    return local;
}

// Keep the required inventory independent of the archive's manifest.
export const sourceFiles = [
    "LICENSE","NOTICE","legacy/LICENSE","gran.sh","gran.cmd","docs/selfhost.md","docs/portable-library.md",
    "scripts/runtime-record.mjs","scripts/verify-archive.mjs","tests/kit.mjs","tests/archive.mjs",
    "scripts/install.ps1","scripts/install.sh","scripts/offline-installer.mjs","tests/install.mjs","examples/pricebook.gran","examples/prices.csv",
    "docs/stability.md","docs/trial.md","docs/install.md","SECURITY.md",
    "selfhost/freestanding.gran","scripts/freestanding.mjs","tests/freestanding.mjs","tests/native-services.gran","docs/freestanding.md","docs/native-services.md","docs/internals/freestanding.md",
    ...["core","numeric","tasks","http","wire_http","connections","channels","redis","database","streams","windows_async","linux_async","offline","windows_fetch","linux_fetch","linux_transport","tls","hashes","aes","limbs","curves","rsa","x509","tls_client","tls_sign","tls_server","plain","darwin","darwin_socket","darwin_net","linux","windows","linux_socket","windows_socket"]
        .map(name=>"selfhost/bare/"+name+".gran"),
    "selfhost/compiler.gran","selfhost/project.gran","selfhost/elf.gran","selfhost/seed.cjs","selfhost/runtime.c",
    "selfhost/machine.c","selfhost/macho.gran","selfhost/arm.gran","selfhost/wasm.gran","selfhost/machine.gran","selfhost/image.gran","selfhost/wire.js",
    "scripts/native-host.sh","scripts/windows-host.mjs","scripts/prepare-runtime.mjs","scripts/granc.sh",
    "scripts/independent.mjs","tests/independent.gran","tests/packages.cjs","docs/independent.md",
    ...["client.gran","shared.gran","portable.gran","client.css"].map(file=>"examples/pressroom/"+file),
    "docs/portable-development.md","granlang/desktop.tcl","editors/vscode/language.cjs",
    "selfhost/debug.js","scripts/verify-kit.mjs","scripts/kit-files.mjs","tests/language.gran","tests/portable-window.tcl",
    ...["cli","desktop","project","tools","gateway","migrate"].map(name=>"selfhost/"+name+".cjs"),
    ...["desktop","language","workers","redis","elf"].map(name=>"examples/portable_"+name+".gran"),
    ...["projects","tools","gateway","redis","evolution"].map(name=>"tests/"+name+".cjs"),
    "selfhost/values.js","selfhost/node.js","selfhost/io.js","selfhost/io.c",
    "docs/portable-services.md","tests/services.gran","tests/services.cjs",
    "examples/portable_counter.gran","examples/portable_tasks.gran","examples/portable_parallel.gran",
    "scripts/windows-review.ps1","docs/windows-investigation.md","docs/gran-sql.md","tests/native-imports.mjs","tests/https.mjs","tests/crypto.mjs","docs/specification/gran-1.md","docs/migration-1.md","docs/first-app.md","tests/doc-examples.mjs","tests/candidate-apps.mjs","tests/jsse.mjs","tests/TlsInterop.java","tests/tls-fixture.cjs","tests/tls-server.mjs","examples/portable_secure.gran","tests/async-network.mjs","tests/async-network.gran","tests/async-redis.gran","tests/sql.gran","examples/portable_ledger.gran","examples/portable_orders.gran","examples/portable_https.gran","examples/portable_async_client.gran",
    "docs/portable-async.md","tests/async.gran","tests/async.cjs","examples/portable_live.gran",
    ...["server","network","sqlite","streams","scheduler","channels","download","parallel","redis"]
        .flatMap(name=>["selfhost/"+name+".js","selfhost/"+name+".c"]),
    ...["strings","numbers","lists","algorithms","structures","graphs","files","console","json","csv","http",
        "https","server","network","sql","kv","sqlite","streams","async_io","async_redis","http_stream","ws","parallel","channel","desktop","redis"]
        .map(name=>"selfhost/std/"+name+".gran"),
    "granlang/core.js","granlang/browser.js",
    "tests/standard.gran","tests/standard.cjs",
    "examples/portable_std.gran","examples/portable_data.gran","examples/portable_web.gran",
    "examples/portable_files.gran","examples/portable_http.gran",
    "scripts/bootstrap.mjs","tests/portable.cjs","tests/relay.cjs","tests/memory.gran",
    "examples/core.gran","examples/core_native.gran","examples/core_trace.gran",
    "examples/core_shapes.gran","examples/core_rates.gran","examples/core_results.gran",
    "examples/core_daymark.gran","examples/core_daymark.css","examples/hello_world.gran",
    "examples/relay/main.gran","examples/relay/style.css"
];

export function kitFiles(platform) {
    const names = [...sourceFiles,"target/portable/gran.cjs","Relay.html"];
    if (platform !== undefined) {
        if (!["linux-x64","windows-x64"].includes(platform)) throw Error("invalid kit platform");
        names.push(platform==="windows-x64"?"gran.exe":"gran","target/portable/"+platform+".grt",
            "target/portable/"+platform+".grt.json");
    }
    return names.sort();
}
