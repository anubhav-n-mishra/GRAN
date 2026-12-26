// Ephemeral self-signed test identity. Never install it in system trust.
// Construct only the X.509 fields used by the localhost and IP fixtures.
const {generateKeyPairSync,sign,randomBytes}=require("node:crypto");
const {writeFileSync}=require("node:fs");
const {join}=require("node:path");
function der(tag,...fields) {
    const body=Buffer.concat(fields), n=body.length;
    const size=n<128?[n]:n<256?[129,n]:[130,n>>8,n&255];
    return Buffer.concat([Buffer.from([tag,...size]),body]);
}
const sequence=(...args)=>der(48,...args);
const hex=s=>Buffer.from(s,"hex");
function time(ms) {
    const utc=new Date(ms).toISOString().slice(0,19).replace(/[-T:]/g,"")+"Z";
    return der(24,Buffer.from(utc));
}
module.exports=function identity(dir,name="cert",san="IP:127.0.0.1",keyName="key",expiry=86400000,{ec=false,clientOnly=false}={}) {
    const {privateKey,publicKey}=ec?generateKeyPairSync("ec",{namedCurve:"prime256v1"}):generateKeyPairSync("rsa",{modulusLength:2048});
    const signature=ec?hex("300a06082a8648ce3d040302"):hex("300d06092a864886f70d01010b0500");
    const subject=sequence(der(49,sequence(hex("0603550403"),der(12,Buffer.from("fixture.invalid")))));
    const address=san.startsWith("DNS:")?der(130,Buffer.from(san.slice(4))):
        der(135,Buffer.from(san.slice(3).split(".").map(Number)));
    const fields=[sequence(hex("0603551d11"),der(4,sequence(address)))];
    if(clientOnly) fields.push(sequence(hex("0603551d25"),der(4,sequence(hex("06082b06010505070302")))));
    const extensions=der(163,sequence(...fields));
    const now=Date.now();
    const tbs=sequence(hex("a003020102"),der(2,hex("01"),randomBytes(15)),signature,subject,
        sequence(time(now-3600000),time(now+expiry)),subject,
        publicKey.export({type:"spki",format:"der"}),extensions);
    const data=sequence(tbs,signature,der(3,hex("00"),sign("sha256",tbs,privateKey)));
    const cert="-----BEGIN CERTIFICATE-----\n"+data.toString("base64").match(/.{1,64}/g).join("\n")+
        "\n-----END CERTIFICATE-----\n";
    const key=privateKey.export({type:"pkcs8",format:"pem"});
    writeFileSync(join(dir,name+".pem"),cert);
    writeFileSync(join(dir,keyName+".pem"),key,{mode:0o600});
    return {cert,key};
};

// A private three-level hierarchy for path and extension policy tests.
// Certificates use ECDSA P-384 on the intermediate and RSA on the leaf.
module.exports.chain=function chain(dir,name,variant="valid",origin="") {
    const rsa=()=>generateKeyPairSync("rsa",{modulusLength:2048});
    const rootKey=rsa(), issuerKey=generateKeyPairSync("ec",{namedCurve:"secp384r1"}),leafKey=rsa();
    const dn=text=>sequence(der(49,sequence(hex("0603550403"),der(12,Buffer.from(text)))));
    const root=dn("test anchor"),issuer=dn("issuer"),leaf=dn("service");
    const pem=data=>"-----BEGIN CERTIFICATE-----\n"+data.toString("base64").match(/.{1,64}/g).join("\n")+
        "\n-----END CERTIFICATE-----\n";
    const extension=(id,value,critical=true)=>sequence(der(6,Buffer.from([85,29,id])),
        critical?hex("0101ff"):Buffer.alloc(0),der(4,value));
    const bc=limit=>extension(19,sequence(hex("0101ff"),der(2,Buffer.from([limit]))));
    const signCA=extension(15,hex("03020106"));
    const distribution=path=>extension(31,sequence(sequence(
        der(160,der(160,der(134,Buffer.from(origin+path)))))),false);
    const serials=new Map();
    function issue(subject,key,parent,signer,fields,broken=false) {
        const ec=signer.privateKey.asymmetricKeyType==="ec";
        const alg=ec?hex("300a06082a8648ce3d040303"):hex("300d06092a864886f70d01010b0500");
        const serial=der(2,hex("01"),randomBytes(15));
        serials.set(subject,serial);
        const tbs=sequence(hex("a003020102"),serial,alg,parent,
            sequence(time(Date.now()-3600000),time(Date.now()+86400000)),subject,
            key.publicKey.export({type:"spki",format:"der"}),der(163,sequence(...fields)));
        const signature=sign(ec?"sha384":"sha256",tbs,signer.privateKey);
        if(broken) signature[signature.length-1]^=1;
        return pem(sequence(tbs,alg,der(3,hex("00"),signature)));
    }
    const anchor=issue(root,rootKey,root,rootKey,[bc(variant==="depth"?0:1),signCA]);
    const issuerFields=variant==="notCA"?[]:[bc(0)];
    issuerFields.push(variant==="wrongKU"?extension(15,hex("03020780")):signCA);
    if(variant==="constraints") issuerFields.push(extension(30,sequence()));
    if(origin) issuerFields.push(distribution("/root.crl"));
    const intermediate=issue(issuer,issuerKey,root,rootKey,issuerFields);
    const fields=[extension(17,sequence(der(135,hex("7f000001"))),false),extension(15,hex("03020780"))];
    if(origin) fields.push(distribution("/issuer.crl"));
    if(variant==="unknown") fields.push(extension(99,hex("0500")));
    const cert=issue(leaf,leafKey,issuer,issuerKey,fields,variant==="signature");
    // Trust the local issuer key even when a longer, cross-signed path
    // through an unavailable root accompanies the intermediate.
    let trust=anchor;
    if(variant==="cross" || variant==="sameName") {
        const signer=variant==="cross"?issuerKey:generateKeyPairSync("ec",{namedCurve:"secp384r1"});
        trust=issue(issuer,signer,issuer,signer,[bc(0),signCA]);
    }
    if(variant==="valid") {
        function list(signer,subject,revoked,mode) {
            const ec=signer===issuerKey;
            const alg=ec?hex("300a06082a8648ce3d040303"):hex("300d06092a864886f70d01010b0500");
            const now=Date.now();
            const entries=revoked?sequence(sequence(serials.get(revoked),time(now-5000))):Buffer.alloc(0);
            const extensions=der(160,sequence(extension(mode==="delta"?27:20,hex("020101"),false)));
            const tbs=sequence(hex("020101"),alg,subject,time(now-3600000),
                time(now+(mode==="stale"?-60000:86400000)),entries,extensions);
            const sig=sign(ec?"sha384":"sha256",tbs,signer.privateKey);
            if(mode==="tampered") sig[0]^=1;
            return pem(sequence(tbs,alg,der(3,hex("00"),sig))).replaceAll("CERTIFICATE","X509 CRL");
        }
        for(const mode of ["clean","leaf","issuer","stale","delta","tampered","partial","duplicate"]) {
            const first=list(issuerKey,issuer,mode==="leaf"?leaf:null,mode);
            const second=list(rootKey,root,mode==="issuer"?issuer:null);
            writeFileSync(join(dir,mode+".crl"),first+(mode==="partial"?"":second)+(mode==="duplicate"?first:""));
        }
    }
    writeFileSync(join(dir,name+".pem"),trust);
    return {cert:cert+(variant==="missing"?"":intermediate),key:leafKey.privateKey.export({type:"pkcs8",format:"pem"})};
};
