// Stage the portable GitHub release asset. npm pack handles the tarball
// and command shims. No registry publication or postinstall code.
import {execFileSync} from "node:child_process";
import {copyFileSync,mkdirSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {version} from "./kit-files.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const dir=resolve(process.argv[2]??"target/terminal");
mkdirSync(resolve(dir,".."),{recursive:true});
mkdirSync(dir);
const kit=join(dir,"kit");
for (const script of ["bundle","verify-kit"]) {
    execFileSync(process.execPath,[join(root,"scripts",script+".mjs"),kit],{stdio:"inherit",cwd:root});
}
const pkg={
    name:"@anubhav-n-mishra/gran",version,private:true,
    description:"GRAN self-hosted compiler and project commands",
    repository:"https://github.com/anubhav-n-mishra/GRAN",
    license:"Apache-2.0",engines:{node:">=24"},
    bin:{gran:"bin/gran.cjs"},files:["bin","kit","NOTICE"]
};
mkdirSync(join(dir,"bin"));
writeFileSync(join(dir,"bin/gran.cjs"),
    '#!/usr/bin/env node\nrequire("../kit/selfhost/cli.cjs");\n',{mode:0o755});
writeFileSync(join(dir,"package.json"),JSON.stringify(pkg,null,2)+"\n");
for (const file of ["LICENSE","NOTICE"]) copyFileSync(join(kit,file),join(dir,file));
copyFileSync(join(kit,"docs/install.md"),join(dir,"README.md"));
console.log("Ready for npm pack",dir);
