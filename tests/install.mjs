// Exercise the actual native installers without changing the user's profile.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {cpSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const win=process.platform==="win32";
const temp=mkdtempSync(join(tmpdir(),"gran install "));
const prefix=join(temp,"local tools"), pathFile=join(temp,"profile");
const folder=win?"GRAN-windows-x64":"GRAN-linux-x64";
const archive=join(temp,folder+(win?".zip":".tar.gz"));
const script=fileURLToPath(new URL("../scripts/install."+(win?"ps1":"sh"),import.meta.url));
const exe=win?join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"):"sh";
const args=win?["-NoProfile","-NonInteractive","-File",script,"-Prefix",prefix,"-PathFile",pathFile]:
    [script,"--prefix",prefix,"--profile",pathFile];
const install=(...flags)=>execFileSync(exe,[...args,...flags],{cwd:temp,stdio:"pipe",timeout:120000,encoding:"utf8"});
const read=file=>readFileSync(file,"utf8");
const old=win?"C:\\tools;%USERPROFILE%\\custom":"export EXISTING=preserved\n";
const asset=(sum)=>win?["-Archive",archive,"-Sha256",sum]:["--archive",archive,"--sha256",sum];
const active=join(prefix,"current","kit");
const bin=join(active,win?"gran.exe":"gran");
const original=resolve(process.argv[2]);
const empty={PATH:join(temp,"no-tools")};
if (win) Object.assign(empty,{SystemRoot:process.env.SystemRoot,TEMP:temp,TMP:temp});
const run=(program,...params)=>execFileSync(program,params,{cwd:temp,env:empty,encoding:"utf8",timeout:30000}).trim();
try {
    writeFileSync(pathFile,old);
    cpSync(original,join(temp,folder,"kit"),{recursive:true});
    if(win) execFileSync(exe,["-NoProfile","-NonInteractive","-Command",
        "Compress-Archive -LiteralPath GRAN-windows-x64 -DestinationPath GRAN-windows-x64.zip"],{cwd:temp});
    else execFileSync("tar",["-czf",archive,folder],{cwd:temp});
    const hash=createHash("sha256").update(readFileSync(archive)).digest("hex");
    const reject=()=>assert.throws(()=>install(...asset("0".repeat(64))),/checksum mismatch/);
    reject();
    assert.equal(read(pathFile),old);
    // Verify the user-facing offline pair from an unrelated directory.
    execFileSync(process.execPath,[fileURLToPath(new URL("../scripts/offline-installer.mjs",import.meta.url)),archive]);
    const pinned=args.slice();
    pinned[win?3:0]=join(temp,win?"Install-GRAN.ps1":"install-gran.sh");
    execFileSync(exe,pinned,{cwd:original,stdio:"pipe",encoding:"utf8",timeout:120000});
    const first=read(pathFile);
    reject();
    assert.match(run(bin,"--version"),/^GRAN self-hosted /);
    install(...asset(hash));
    assert.equal(read(pathFile),first);
    if(process.argv[3]) {
        // Upgrade across two distinct kits, reject corruption, then restore
        // by reinstalling the first trusted archive into the same prefix.
        const other=resolve(process.argv[3]);
        const otherDir=join(temp,"upgrade");
        cpSync(other,join(otherDir,folder,"kit"),{recursive:true});
        const next=join(otherDir,win?"upgrade.zip":"upgrade.tar.gz");
        if(win) execFileSync(exe,["-NoProfile","-NonInteractive","-Command",
            "Compress-Archive -LiteralPath GRAN-windows-x64 -DestinationPath upgrade.zip"],{cwd:otherDir});
        else execFileSync("tar",["-czf",next,folder],{cwd:otherDir});
        const nextHash=createHash("sha256").update(readFileSync(next)).digest("hex");
        const before=readFileSync(bin);
        const after=readFileSync(join(other,win?"gran.exe":"gran"));
        assert.ok(!before.equals(after),"upgrade must exercise a distinct compiler");
        const flags=asset(nextHash);
        flags[1]=next;
        install(...flags);
        assert.ok(after.equals(readFileSync(bin)));
        assert.equal(read(pathFile),first);
        reject();
        assert.ok(after.equals(readFileSync(bin)));
        install(...asset(hash));
        assert.ok(before.equals(readFileSync(bin)));
        assert.equal(read(pathFile),first);
        console.log("Distinct-kit upgrade, rejected replacement and byte-identical rollback passed");
    }
    if (win) {
        // CI may expose TEMP through an 8.3 alias that PowerShell expands.
        // Compare directory identity while preserving the entire prior PATH.
        const separator=first.indexOf(";");
        assert.ok(separator>0);
        assert.equal(realpathSync.native(first.slice(0,separator)),realpathSync.native(active));
        assert.equal(first.slice(separator+1),old);
        const result=execFileSync(exe,["-NoProfile","-Command","gran --version"],
            {cwd:temp,env:{...empty,PATH:first,PATHEXT:".EXE;.CMD",USERPROFILE:temp,LOCALAPPDATA:temp},encoding:"utf8"});
        assert.equal(result.trim(),run(bin,"--version"));
    } else {
        const cmd='. ./profile; . ./profile; test "$EXISTING" = preserved; command -v gran';
        assert.equal(execFileSync("sh",["-ec",cmd],{cwd:temp,encoding:"utf8"}).trim(),bin);
    }
    // For native self-reproduction keep only GRAN source, the running
    // compiler and its platform runtime. No JS seed or C sources available.
    const stripped=join(temp,"native only");
    cpSync(active,stripped,{recursive:true,filter:file=>!/[.](?:c|js|cjs|mjs|cmd|sh|tcl)$/.test(file)});
    const minimal=join(stripped,win?"gran.exe":"gran");
    const rebuilt=join(temp,win?"rebuilt.exe":"rebuilt");
    if (/\((?:freestanding|standalone)\)$/.test(run(minimal,"--version"))) run(minimal,"rebuild","-o",rebuilt);
    else run(minimal,"build",join(stripped,"selfhost/compiler.gran"),"-o",rebuilt);
    assert.ok(readFileSync(minimal).equals(readFileSync(rebuilt)));
    run(bin,"init","my app");
    assert.match(run(bin,"test","my app"),/PASS/);
    const output=join(temp,win?"app.exe":"app");
    run(bin,"build","my app","-o",output);
    const catalog=join(temp,"catalog.csv");
    const price=join(temp,win?"price.exe":"price");
    cpSync(join(active,"examples/prices.csv"),catalog);
    run(bin,"build",join(active,"examples/pricebook.gran"),"--embed","catalog",catalog,"-o",price);
    rmSync(catalog);
    writeFileSync(join(temp,"print.gran"),"print(assets::text());");
    const payload='quote " ; fail("bad"); // \\ \t\r\nCafé 🍵';
    writeFileSync(catalog,payload);
    assert.equal(run(bin,"run","print.gran","--embed","text",catalog),payload);
    for(const name of ["x;","text()","2bad"]) {
        const result=spawnSync(bin,["check","print.gran","--embed",name,catalog],{cwd:temp,env:empty});
        assert.equal(result.status,1);
    }
    const standalone=run(bin,"--version").includes("(standalone)");
    const ledger=join(temp,win?"ledger.exe":"ledger");
    if(standalone) {
        run(bin,"build",join(active,"examples/portable_ledger.gran"),"-o",ledger);
        run(bin,"check",join(active,"examples/portable_gran_tasks.gran"));
        assert.equal(run(ledger,"stock.gsql","Coffee","4"),"Coffee 4");
    }
    install(win?"-Uninstall":"--uninstall");
    assert.equal(read(pathFile),old);
    if(!win) {
        for(const original of ["","export EXISTING=preserved","export EXISTING=preserved\n\n"]) {
            writeFileSync(pathFile,original);
            install(...asset(hash));
            const once=read(pathFile);
            install(...asset(hash));
            assert.equal(read(pathFile),once);
            install("--uninstall");
            assert.equal(read(pathFile),original,"profile bytes changed");
        }
        writeFileSync(pathFile,"export BEFORE=1");
        install(...asset(hash));
        writeFileSync(pathFile,read(pathFile)+"export AFTER=1\n");
        install("--uninstall");
        assert.equal(read(pathFile),"export BEFORE=1\nexport AFTER=1\n");
    }
    rmSync(prefix,{recursive:true});
    rmSync(stripped,{recursive:true});
    rmSync(rebuilt);
    rmSync(join(temp,"my app"),{recursive:true});
    assert.equal(run(output),"42");
    if(standalone) assert.equal(run(ledger,"stock.gsql","Tea","-1").replaceAll("\r",""),"Tea -1\nCoffee 4");
    assert.equal(run(price,"coffee","1"),"Café blend  $4.05");
    assert.throws(()=>run(price,"tea","0"),/quantity/);
    console.log("Verified checksum rejection, PATH, upgrade, offline projects, removal and detached apps");
} finally { rmSync(temp,{recursive:true,force:true}); }
