// The HTTP listener owns all descriptors. Queued writes copy their bytes,
// so a task may suspend or return as soon as a chunk has been accepted.
static Bool queueParts(int i,const void *head,size_t hn,const void *data,size_t n,Str tail) {
    Peer *p=peers[i];
    size_t left=p->total-p->sent, total=left+hn+n+strlen(tail);
    if (total>REPLY_LIMIT) return false;
    char *buf=malloc(total);
    if (!buf) return false;
    if (left) memcpy(buf,p->output+p->sent,left);
    free(p->output);
    memcpy(buf+left,head,hn);
    if (n) memcpy(buf+left+hn,data,n);
    memcpy(buf+left+hn+n,tail,strlen(tail));
    p->output=buf;
    p->total=total;
    p->sent=0;
    p->expires=serverMillis()+60000;
    writePeer(i);
    return true;
}
static Str httpStream(int i,Str op,Int code,Str value) {
    Peer *p=peers[i];
    char head[512];
    Bool ok=false;
    if (rt_eq(op,"begin")) {
        if (p->output || p->stream || p->socket || p->upgrade || !p->http11 || rt_eq(p->method,"HEAD") ||
            code<200 || code>599 || code==204 || code==205 || code==304 || !*value || strlen(value)>128)
            return "invalid streaming response";
        for (Str c=value; *c; c++) if (*c<32 || *c>126) return "invalid content type";
        int len=snprintf(head,sizeof(head),"HTTP/1.1 %d OK\r\nContent-Type: %s\r\n"
            "Transfer-Encoding: chunked\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n\r\n",
            (int)code,value);
        p->stream=true;
        ok=queueParts(i,head,(size_t)len,NULL,0,"");
    } else if (!p->stream) return "stream is not open";
    else if (rt_eq(op,"chunk")) {
        size_t n=strlen(value);
        if (!n || n>BODY_LIMIT) return "chunk must contain 1..65536 bytes";
        int len=snprintf(head,sizeof(head),"%zx\r\n",n);
        ok=queueParts(i,head,(size_t)len,value,n,"\r\n");
    } else if (rt_eq(op,"end")) {
        p->stream=false;
        ok=queueParts(i,"0\r\n\r\n",5,NULL,0,"");
    } else return "unknown stream operation";
    if (!ok) { dropPeer(i); return "stream output limit exceeded"; }
    return "";
}

// RFC 6455 uses a fixed SHA-1 handshake. Delegate the digest to the host.
#ifdef _WIN32
#include <wincrypt.h>
#elif defined(__APPLE__)
#include <CommonCrypto/CommonDigest.h>
#else
#include <dlfcn.h>
#endif
static Bool socketDigest(Str s,unsigned char out[20]) {
#ifdef _WIN32
    HCRYPTPROV provider=0;
    HCRYPTHASH hash=0;
    DWORD size=20;
    if (!CryptAcquireContextW(&provider,NULL,NULL,PROV_RSA_FULL,CRYPT_VERIFYCONTEXT)) return false;
    Bool ok=CryptCreateHash(provider,CALG_SHA1,0,0,&hash) &&
        CryptHashData(hash,(const BYTE *)s,(DWORD)strlen(s),0) &&
        CryptGetHashParam(hash,HP_HASHVAL,out,&size,0);
    if (hash) CryptDestroyHash(hash);
    CryptReleaseContext(provider,0);
    return ok;
#elif defined(__APPLE__)
    return CC_SHA1(s,(CC_LONG)strlen(s),out)!=NULL;
#elif defined(GRAN_STATIC_LINUX)
    // Static musl applications cannot dlopen libcrypto. Request the standard
    // WebSocket opening digest from Linux's AF_ALG hash provider instead.
    struct {
        unsigned short family;
        unsigned char type[14];
        uint32_t feature, mask;
        unsigned char name[64];
    } address={AF_ALG,"hash",0,0,"sha1"};
    int provider=socket(AF_ALG,SOCK_SEQPACKET,0);
    if (provider<0) return false;
    int op=-1;
    if (!bind(provider,(struct sockaddr *)&address,sizeof(address)))
        op=accept(provider,NULL,NULL);
    close(provider);
    if (op<0) return false;
    size_t n=strlen(s);
    Bool ok=send(op,s,n,0)==(ssize_t)n && recv(op,out,20,0)==20;
    close(op);
    return ok;
#else
    typedef unsigned char *(*Hash)(const unsigned char *,size_t,unsigned char *);
    static Hash digest;
    static void *lib;
    if (!lib) {
        lib=dlopen("libcrypto.so.3",RTLD_NOW);
        if (!lib) return false;
        digest=(Hash)dlsym(lib,"SHA1");
    }
    return digest && digest((const unsigned char *)s,strlen(s),out);
#endif
}
static const char alphabet64[]="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static Bool validSocketKey(Str key) {
    if (!key || strlen(key)!=24 || strcmp(key+22,"==")) return false;
    for (int i=0;i<22;i++) if (!strchr(alphabet64,key[i])) return false;
    return strchr("AQgw",key[21])!=NULL;
}
static Str acceptSocket(int i) {
    Peer *p=peers[i];
    if (p->output || p->socket || !p->upgrade) return "expected WebSocket upgrade";
    unsigned char hash[21]={0};
    char source[64],accept[29],head[256];
    snprintf(source,sizeof(source),"%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11",p->wsKey);
    if (!socketDigest(source,hash)) return "WebSocket handshake digest unavailable";
    for (int j=0;j<7;j++) {
        unsigned word=(hash[3*j]<<16)|(hash[3*j+1]<<8)|hash[3*j+2];
        for (int k=0;k<4;k++) accept[4*j+k]=alphabet64[(word>>(18-6*k))&63];
    }
    accept[27]='='; accept[28]=0;
    int n=snprintf(head,sizeof(head),"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
        "Connection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n",accept);
    p->route=malloc(strlen(p->path)+1);
    p->message=malloc(BODY_LIMIT+1);
    if (!p->route || !p->message) { dropPeer(i); return "WebSocket allocation failed"; }
    strcpy(p->route,p->path);
    p->socket=true;
    p->used=p->messageSize=0;
    if (!queueParts(i,head,(size_t)n,NULL,0,"")) { dropPeer(i); return "WebSocket write failed"; }
    return "";
}
static Bool socketFrame(int i,unsigned opcode,const void *data,size_t n) {
    unsigned char header[10]={128|opcode};
    size_t size=2;
    if (n<126) header[1]=(unsigned char)n;
    else {
        size=n<=65535 ? 4 : 10;
        header[1]=size==4 ? 126 : 127;
        for (size_t j=2;j<size;j++) header[j]=(unsigned char)((uint64_t)n>>(8*(size-1-j)));
    }
    if (opcode==8) peers[i]->socket=false;
    if (!queueParts(i,header,size,data,n,"")) { dropPeer(i); return false; }
    return true;
}
static Bool closeSocketCode(int i,int code) {
    unsigned char bytes[2]={code>>8,code&255};
    return socketFrame(i,8,bytes,2);
}
static void socketEvent(Peer *p,Table r,Str event) {
    rt_put(r,"id",rt_digits(p->id));
    rt_put(r,"path",rt_concat("",p->route));
    rt_put(r,"event",event);
}
static Bool socketEnded(int i,Table r) {
    socketEvent(peers[i],r,"close");
    dropPeer(i);
    return true;
}
static Bool socketError(int i,Table r,int code) {
    socketEvent(peers[i],r,"close");
    closeSocketCode(i,code);
    return true;
}
static Bool socketInput(int i,Table r,Bool receive) {
    Peer *p=peers[i];
    unsigned char *b=(unsigned char *)p->input;
    if (receive) {
        int got=recv(p->fd,p->input+p->used,(int)(sizeof(p->input)-p->used),0);
        if (got<0 && wouldBlock()) return false;
        if (got<=0) return socketEnded(i,r);
        p->used+=(size_t)got;
        p->expires=serverMillis()+60000;
    }
    while (p->used>=2) {
        unsigned op=b[0]&15;
        Bool fin=(b[0]&128)!=0;
        if ((b[0]&112) || !(b[1]&128) || (op>=8 && !fin)) return socketError(i,r,1002);
        uint64_t len=b[1]&127;
        size_t h=len<126 ? 2 : len==126 ? 4 : 10;
        if (op>=8 && h!=2) return socketError(i,r,1002);
        if (p->used<h+4) return false;
        if (h>2) {
            len=0;
            for (size_t j=2;j<h;j++) len=(len<<8)|b[j];
            if (len<126 || (h==10 && (len<65536 || (b[2]&128)))) return socketError(i,r,1002);
        }
        if (len>BODY_LIMIT) return socketError(i,r,1009);
        size_t n=(size_t)len, used=h+4+n;
        if (p->used<used) return false;
        unsigned char *data=b+h+4;
        for (size_t j=0;j<n;j++) data[j]^=b[h+j%4];
        Bool ready=false;
        if (op==8) {
            if (n==1) return socketError(i,r,1002);
            if (n>=2) {
                unsigned code=256*data[0]+data[1];
                if (code<1000 || code>=5000 || (code>=1015 && code<3000) ||
                    code==1004 || code==1005 || code==1006) return socketError(i,r,1002);
                char reason[124]={0};
                memcpy(reason,data+2,n-2);
                if (memchr(reason,0,n-2) || !rt_validText(reason)) return socketError(i,r,1007);
            }
            socketEvent(p,r,"close");
            socketFrame(i,8,data,n);
            return true;
        } else if (op==9) {
            if (!socketFrame(i,10,data,n) || !peers[i]) return false;
        } else if (op!=10) {
            if (op==2) return socketError(i,r,1003);
            if (op!=(p->fragmented ? 0u : 1u)) return socketError(i,r,1002);
            if (p->messageSize+n>BODY_LIMIT) return socketError(i,r,1009);
            memcpy(p->message+p->messageSize,data,n);
            p->messageSize+=n;
            p->fragmented=!fin;
            if (fin) {
                p->message[p->messageSize]=0;
                if (memchr(p->message,0,p->messageSize) || !rt_validText(p->message))
                    return socketError(i,r,1007);
                socketEvent(p,r,"text");
                rt_put(r,"body",rt_concat("",p->message));
                p->messageSize=0;
                ready=true;
            }
        }
        p->used-=used;
        memmove(b,b+used,p->used);
        if (ready) return true;
    }
    return false;
}
static Str rt_hostChannel(Str op,Int id,Int status,Str value) {
    for (int i=0;i<CLIENTS;i++) {
        Peer *p=peers[i];
        if (!p || id<=0 || p->id!=id) continue;
        if (rt_eq(op,"accept")) return acceptSocket(i);
        if (rt_eq(op,"send") || rt_eq(op,"close")) {
            if (!p->socket) return "WebSocket is not open";
            if (rt_eq(op,"close")) return closeSocketCode(i,1000) ? "" : "WebSocket close failed";
            if (strlen(value)>BODY_LIMIT) return "message exceeds 65536 bytes";
            return socketFrame(i,1,value,strlen(value)) ? "" : "WebSocket write failed";
        }
        return httpStream(i,op,status,value);
    }
    return "unknown or completed request";
}
