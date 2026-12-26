// Known answers in an isolated copy of the private runtime. No debug ABI
// or test-only host functions are linked into the distributed compiler.
import assert from "node:assert/strict";
import {createHash,createCipheriv,createECDH} from "node:crypto";
import {cpSync,readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
const win=process.platform==="win32";
const suffix=win?".exe":"";
const tmp=mkdtempSync(join(tmpdir(),"GRAN primitive checks "));
const raw=buf=>'hexBytes(ptr("'+buf.toString('hex')+'"))';
let checks="fn cryptoTests() {\n";
function expect(expression,message) {
    checks+='    if !('+expression+') { rt_fail(ptr("'+message+'")); }\n';
}
try {
    cpSync("selfhost",join(tmp,"selfhost"),{recursive:true});
    const module=join(tmp,"selfhost/bare/tls_server.gran");
    checks+='    let sha1=text(20);\n';
    for(const n of [0,3,55,56,64,111,112,128,257]) {
        const data=n===3?Buffer.from("abc"):Buffer.from(Array.from({length:n},(_,i)=>i));
        const digest=id=>raw(createHash(id).update(data).digest());
        expect('handshakeHash('+raw(data)+',sha1) && sameBytes(sha1,'+digest("sha1")+')','SHA-1 '+n);
        for(const size of [32,48,64])
            expect('sameBytes(sha2('+raw(data)+','+size+'),'+digest('sha'+size*8)+')','SHA-'+size*8+' '+n);
    }
    const key=Buffer.from("000102030405060708090a0b0c0d0e0f","hex");
    const iv=Buffer.from("000102030405060708090a0b","hex");
    checks+='    let key='+raw(key)+'; let iv='+raw(iv)+';\n';
    checks+='    let block=text(16);\n';
    checks+='    aesBlock(roundKeys(key),hexBytes(ptr("00112233445566778899aabbccddeeff")),block);\n';
    expect('sameBytes(block,hexBytes(ptr("69c4e0d86a7b0430d8cdb78070b4c55a")))','FIPS 197 AES-128');
    for(const n of [1,15,16,17,255,512]) {
        const clear=Buffer.alloc(n,0xa3);
        const header=Buffer.from([23,3,3,(n+16)>>8,(n+16)&255]);
        const cipher=createCipheriv("aes-128-gcm",key,iv);
        cipher.setAAD(header);
        const sealed=Buffer.concat([cipher.update(clear),cipher.final(),cipher.getAuthTag()]);
        const call='tlsGcm(key,iv,'+raw(header)+',';
        expect('sameBytes('+call+raw(clear)+',true),'+raw(sealed)+')','GCM encryption '+n);
        expect('sameBytes('+call+raw(sealed)+',false),'+raw(clear)+')','GCM decryption '+n);
        sealed[sealed.length-1]^=1;
        expect(call+raw(sealed)+',false)==0','GCM modified tag '+n);
    }
    // TLS 1.2 uses the sequence, type, version and size as 13-byte AAD.
    for(const n of [0,1,16,31,1024]) {
        const clear=Buffer.alloc(n,0xe1);
        const aad=Buffer.from([0,0,0,0,0,0,0,7,23,3,3,n>>8,n&255]);
        const cipher=createCipheriv("aes-128-gcm",key,iv);
        cipher.setAAD(aad);
        const sealed=Buffer.concat([cipher.update(clear),cipher.final(),cipher.getAuthTag()]);
        expect("sameBytes(gcmAad(key,iv,"+raw(aad)+","+raw(clear)+",true,13),"+raw(sealed)+")","TLS 1.2 record "+n);
        aad[7]^=1;
        expect("gcmAad(key,iv,"+raw(aad)+","+raw(sealed)+",false,13)==0","modified sequence "+n);
    }
    for(const [size,curve] of [[32,"prime256v1"],[48,"secp384r1"]]) {
        const peer=createECDH(curve);
        const scalar=Buffer.alloc(size,0x35);
        peer.setPrivateKey(scalar);
        const point=peer.getPublicKey();
        const v="v"+size;
        checks+='    let '+v+'=curveParams('+size+'); let f'+size+'=modulus(load('+v+'));\n';
        const f='f'+size;
        checks+='    let p'+size+'=affine('+f+',scalarPoint('+f+',generator('+f+','+v+'),'+raw(scalar)+'));\n';
        for(const i of [0,1])
            expect('sameBytes(coordinate('+f+',load(p'+size+'+'+8*i+')),'+raw(point.subarray(1+i*size,1+(i+1)*size))+')',curve+' coordinate '+i);
        point[1]^=1;
        expect('readPoint('+f+','+v+','+raw(point)+')==0',curve+' invalid point');
    }
    checks+='    line(1,ptr("primitive checks passed")); terminate(0);\n}\n';
    const signature="fn rt_hostTLSListen(port: Int,cert: Int,key: Int) -> Int {";
    const source=readFileSync(module,"utf8");
    assert.ok(source.includes(signature));
    writeFileSync(module,source.replace(signature,signature+"\n    cryptoTests();")+"\n"+checks);
    for (const software of [false,true]) {
        if (software) {
            const aes=join(tmp,"selfhost/bare/aes.gran");
            const original=readFileSync(aes,"utf8");
            const patched=original.replace(/fn cryptoCPU\(\) -> Bool \{[^}]+\}/,"fn cryptoCPU() -> Bool { return false; }");
            assert.notEqual(original,patched);
            writeFileSync(aes,patched);
        }
        const out=join(tmp,(software?"software":"checks")+suffix);
        execFileSync(process.execPath,[resolve("selfhost/seed.cjs"),"build","--freestanding",win?"--windows-x64":"--linux-x64",
            resolve("examples/portable_secure.gran"),"-o",out],{cwd:tmp,env:{...process.env,GRAN_HOME:tmp},timeout:90000});
        assert.equal(execFileSync(out,[],{encoding:"utf8",timeout:15000}).trim(),"primitive checks passed");
    }
    if(process.argv.includes("--interop")) {
        // Rebuild without the primitive test hook. Keep the forced software
        // dispatch in this private copy for both the client and listener.
        writeFileSync(module,source);
        for(const name of ["core.js","browser.js"])
            cpSync(join("granlang",name),join(tmp,"granlang",name));
        execFileSync(process.execPath,[resolve("selfhost/seed.cjs"),"rebuild","-o",join(tmp,"gran"+suffix)],
            {cwd:tmp,env:{...process.env,GRAN_HOME:tmp},timeout:120000,stdio:"inherit"});
        for(const suite of ["https","tls-server"])
            execFileSync(process.execPath,[resolve("tests/"+suite+".mjs"),tmp],{timeout:180000,stdio:"inherit"});
    }
    console.log("CPU dispatch and forced software SHA padding boundaries, AES block, GCM tags and P-256/P-384 coordinates passed");
} finally {rmSync(tmp,{recursive:true,force:true});}
