// Embed only the recorded measurements. No server or external assets.
import {readFileSync,writeFileSync} from "node:fs";
const read=name=>readFileSync(new URL(name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const data=["-library","-optimized",""].map(suffix=>JSON.parse(read("windows-x64"+suffix+".json")));
const embedded=JSON.stringify(data).replaceAll("<","\\u003c");
writeFileSync(process.argv[2]||"GRAN-benchmarks.html",read("explorer.html.in").replace("DATASETS",()=>embedded),{flag:"wx"});
