// Run this from a trusted checkout, before extracting the downloaded file.
import {createHash,createPublicKey,verify} from "node:crypto";
import {readFileSync} from "node:fs";

try {
    const [file,signature,key,...extra]=process.argv.slice(2);
    if (!file || !signature || !key || extra.length)
        throw Error("usage: node scripts/verify-archive.mjs ARCHIVE SIGNATURE TRUSTED_PUBLIC_KEY.pem");
    const publicKey=createPublicKey(readFileSync(key));
    if (publicKey.asymmetricKeyType!=="ed25519") throw Error("expected Ed25519 public key");
    const bytes=readFileSync(file);
    if (!verify(null,bytes,publicKey,readFileSync(signature))) throw Error("invalid archive signature");
    console.log("Verified archive signature. SHA-256",createHash("sha256").update(bytes).digest("hex"));
} catch (error) {
    console.error(error.message);
    process.exitCode=1;
}
