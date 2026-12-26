// Test-only JSSE peer and JCA certificate/CRL checks. No global trust changes.
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.security.cert.*;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.*;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.*;
import static java.nio.charset.StandardCharsets.US_ASCII;

class TlsInterop {
    static CertificateFactory factory;
    static final String host="127.0.0.1";

    static void require(boolean ok,String message) {
        if(!ok) throw new AssertionError(message);
    }
    static X509Certificate certificate(String file) throws Exception {
        try(var in=Files.newInputStream(Path.of(file))) {
            return (X509Certificate)factory.generateCertificate(in);
        }
    }
    static void checkLists() throws Exception {
        var root=certificate("root.pem");
        var issuer=certificate("issuer.pem");
        var leaf=certificate("leaf.pem");
        issuer.verify(root.getPublicKey());
        leaf.verify(issuer.getPublicKey());
        for(String mode:List.of("clean","leaf","issuer","tampered","stale")) {
            try(var in=Files.newInputStream(Path.of(mode+".crl"))) {
                var lists=factory.generateCRLs(in).iterator();
                var first=(X509CRL)lists.next();
                var second=(X509CRL)lists.next();
                require(!lists.hasNext(),"extra CRL");
                if(mode.equals("tampered")) {
                    try {
                        first.verify(issuer.getPublicKey());
                        throw new AssertionError("accepted a modified signature");
                    } catch(SignatureException expected) { continue; }
                }
                first.verify(issuer.getPublicKey());
                second.verify(root.getPublicKey());
                require(first.getNextUpdate().before(new Date())==mode.equals("stale"),mode);
                require(first.isRevoked(leaf)==mode.equals("leaf"),mode);
                require(second.isRevoked(issuer)==mode.equals("issuer"),mode);
            }
        }
        System.out.println("JCA confirmed issuer signatures, CRL signatures, expiry and serial outcomes");
    }
    static SSLContext context() throws Exception {
        var store=KeyStore.getInstance("PKCS12");
        store.load(null,null);
        var cert=certificate("cert.pem");
        var pem=Files.readString(Path.of("key.pem")).replaceAll("-----[^-]+-----","").trim();
        var spec=new PKCS8EncodedKeySpec(Base64.getMimeDecoder().decode(pem));
        var key=KeyFactory.getInstance("RSA").generatePrivate(spec);
        var pass=new char[0];
        store.setKeyEntry("server",key,pass,new X509Certificate[]{cert});
        store.setCertificateEntry("trust",cert);
        var keys=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        keys.init(store,pass);
        var trust=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(store);
        var ctx=SSLContext.getInstance("TLS");
        ctx.init(keys.getKeyManagers(),trust.getTrustManagers(),null);
        return ctx;
    }
    static void handshake(SSLSocket socket,String version) throws Exception {
        socket.setSoTimeout(8000);
        var params=socket.getSSLParameters();
        params.setProtocols(new String[]{version});
        params.setApplicationProtocols(new String[]{"http/1.1"});
        if(socket.getUseClientMode()) params.setEndpointIdentificationAlgorithm("HTTPS");
        socket.setSSLParameters(params);
        socket.startHandshake();
        require(version.equals(socket.getSession().getProtocol()),version);
        require("http/1.1".equals(socket.getApplicationProtocol()),"ALPN");
    }
    static void receive(SSLContext ctx,String protocol,int port) throws Exception {
        try(var socket=(SSLSocket)ctx.getSocketFactory().createSocket(host,port)) {
            handshake(socket,protocol);
            socket.getOutputStream().write(("GET / HTTP/1.1\r\nHost: "+host+"\r\nConnection: close\r\n\r\n").getBytes(US_ASCII));
            var text=new String(socket.getInputStream().readAllBytes(),US_ASCII);
            require(text.startsWith("HTTP/1.1 200") && text.endsWith("GRAN over "+protocol.replace("v","")),text);
        }
    }
    static void serve(SSLContext ctx,String protocol,String client) throws Exception {
        try(var listener=(SSLServerSocket)ctx.getServerSocketFactory().createServerSocket(0,1,InetAddress.getByName(host))) {
            listener.setSoTimeout(8000);
            var job=new ProcessBuilder(client,"https://"+host+":"+listener.getLocalPort()+"/test")
                .redirectError(ProcessBuilder.Redirect.INHERIT).start();
            try {
                try(var socket=(SSLSocket)listener.accept()) {
                    handshake(socket,protocol);
                    var r=new BufferedReader(new InputStreamReader(socket.getInputStream(),US_ASCII));
                    require("GET /test HTTP/1.1".equals(r.readLine()),"request");
                    while(!r.readLine().isEmpty()) {}
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\njava".getBytes(US_ASCII));
                }
                require(job.waitFor(10,TimeUnit.SECONDS) && job.exitValue()==0,"client failed");
                require(new String(job.getInputStream().readAllBytes(),US_ASCII).trim().equals("200\njava"),"response");
            } finally { if(job.isAlive()) job.destroyForcibly(); }
        }
    }
    public static void main(String[] args) throws Exception {
        factory=CertificateFactory.getInstance("X.509");
        checkLists();
        var ctx=context();
        for(String protocol:List.of("TLSv1.3","TLSv1.2")) {
            receive(ctx,protocol,Integer.parseInt(args[0]));
            serve(ctx,protocol,args[1]);
            System.out.println(ctx.getProvider().getName()+" "+protocol+" passed in both directions");
        }
    }
}
