// The disposable key exists only in this process. It is never a release key.
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const dir=mkdtempSync(join(tmpdir(),"gran archive "));
const script=fileURLToPath(new URL("../scripts/verify-archive.mjs",import.meta.url));
const run=()=>spawnSync(process.execPath,[script,"kit","kit.sig","trusted.pem"],
    {cwd:dir,encoding:"utf8",timeout:10000});
const write=(name,data)=>writeFileSync(join(dir,name),data);
const trust=key=>write("trusted.pem",key.export({type:"spki",format:"pem"}));
try {
    const {publicKey,privateKey}=generateKeyPairSync("ed25519");
    const bytes=Buffer.from([0,1,13,10,255]);
    write("kit",bytes);
    trust(publicKey);
    assert.equal(run().status,1);
    write("kit.sig",sign(null,bytes,privateKey));
    const good=run();
    assert.equal(good.status,0,good.stderr);
    assert.match(good.stdout,/SHA-256 [a-f0-9]{64}/);
    write("kit",Buffer.concat([bytes,Buffer.of(0)]));
    assert.equal(run().status,1);
    write("kit",bytes);
    trust(generateKeyPairSync("ed25519").publicKey);
    assert.equal(run().status,1);
    trust(generateKeyPairSync("ec",{namedCurve:"prime256v1"}).publicKey);
    assert.match(run().stderr,/expected Ed25519/);
    console.log("Archive signature, modified bytes, missing signature and wrong keys passed");
} finally { rmSync(dir,{recursive:true,force:true}); }
