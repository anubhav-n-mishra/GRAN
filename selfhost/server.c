// Nonblocking loopback HTTP/1.x. One request per connection, fixed limits.
// Socket buffers outlive GRAN statements, so they own their bytes directly.
#include <time.h>
#ifdef _WIN32
typedef SOCKET ServerFd;
#define BAD_FD INVALID_SOCKET
#define closeSocket closesocket
#define sameHeader(a,b) (_stricmp(a,b)==0)
static Bool wouldBlock(void) { return WSAGetLastError()==WSAEWOULDBLOCK; }
static Bool nonblocking(ServerFd fd) {
    u_long one=1;
    SetHandleInformation((HANDLE)fd,HANDLE_FLAG_INHERIT,0);
    return ioctlsocket(fd,FIONBIO,&one)==0;
}
static Int serverMillis(void) { return (Int)GetTickCount64(); }
#else
#include <sys/select.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <strings.h>
typedef int ServerFd;
#define BAD_FD (-1)
#define closeSocket close
#define sameHeader(a,b) (strcasecmp(a,b)==0)
static Bool wouldBlock(void) { return errno==EAGAIN || errno==EWOULDBLOCK || errno==EINTR; }
static Bool nonblocking(ServerFd fd) {
    return fd<FD_SETSIZE && fcntl(fd,F_SETFD,FD_CLOEXEC)==0 &&
        fcntl(fd,F_SETFL,fcntl(fd,F_GETFL)|O_NONBLOCK)==0;
}
static Int serverMillis(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC,&t);
    return (Int)t.tv_sec*1000+t.tv_nsec/1000000;
}
#endif
enum { CLIENTS=32, HEAD_LIMIT=8192, BODY_LIMIT=65536, REPLY_LIMIT=1048576 };
typedef struct {
    ServerFd fd;
    Int id,expires;
    size_t used,header,body,sent,total;
    char *output, *method, *path, *type;
    Bool http11,upgrade,connection,version,stream,socket,fragmented;
    char *wsKey,*route,*message;
    size_t messageSize;
    char input[HEAD_LIMIT+BODY_LIMIT+1];
} Peer;
static Peer *peers[CLIENTS];
static ServerFd listener=BAD_FD;
static Int requestId;
static int peerCursor;
static void dropPeer(int i) {
    Peer *p=peers[i];
    if (!p) return;
    closeSocket(p->fd);
    free(p->output);
    free(p->route);
    free(p->message);
    free(p);
    peers[i]=NULL;
}
static void rt_hostStop(void) {
    if (listener==BAD_FD) return;
    closeSocket(listener);
    listener=BAD_FD;
    for (int i=0;i<CLIENTS;i++) dropPeer(i);
#ifdef _WIN32
    WSACleanup();
#endif
}
static Table rt_hostListen(Int port) {
    Table r=rt_dictionary();
    if (port<0 || port>65535 || listener!=BAD_FD) {
        rt_put(r,"error","invalid port or server already listening");
        return r;
    }
#ifdef _WIN32
    WSADATA data;
    if (WSAStartup(MAKEWORD(2,2),&data)) { rt_put(r,"error","Winsock startup failed"); return r; }
    int len=sizeof(struct sockaddr_in);
#else
    socklen_t len=sizeof(struct sockaddr_in);
    signal(SIGPIPE,SIG_IGN);
#endif
    struct sockaddr_in address={0};
    address.sin_family=AF_INET;
    address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    address.sin_port=htons((unsigned short)port);
    listener=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);
    if (listener==BAD_FD || !nonblocking(listener) ||
        bind(listener,(struct sockaddr *)&address,len) || listen(listener,CLIENTS) ||
        getsockname(listener,(struct sockaddr *)&address,&len)) {
        if (listener!=BAD_FD) closeSocket(listener);
        listener=BAD_FD;
#ifdef _WIN32
        WSACleanup();
#endif
        rt_put(r,"error","cannot bind loopback server");
        return r;
    }
    static Bool registered;
    if (!registered) { atexit(rt_hostStop); registered=true; }
    rt_put(r,"port",rt_digits(ntohs(address.sin_port)));
    return r;
}
static void writePeer(int i) {
    Peer *p=peers[i];
    int n=send(p->fd,p->output+p->sent,(int)(p->total-p->sent),0);
    if (n>0) p->sent+=(size_t)n;
    if (!n || (n<0 && !wouldBlock())) { dropPeer(i); return; }
    if (p->sent==p->total) {
        if (!p->stream && !p->socket) { dropPeer(i); return; }
        free(p->output);
        p->output=NULL;
        p->sent=p->total=0;
    }
}
static void replyPeer(int i, Int code, Str type, Str body) {
    Peer *p=peers[i];
    size_t n=strlen(body);
    char head[512], length[64]="";
    if (code!=204 && code!=304) snprintf(length,sizeof(length),"Content-Length: %zu\r\n",n);
    if (p->method && rt_eq(p->method,"HEAD")) n=0;
    int size=snprintf(head,sizeof(head),
        "HTTP/1.1 %d %s\r\nContent-Type: %s\r\n%s"
        "Connection: close\r\nX-Content-Type-Options: nosniff\r\n\r\n",
        (int)code,code<400?"OK":"Error",type,length);
    if (size<0 || (size_t)size>=sizeof(head)) { dropPeer(i); return; }
    p->total=(size_t)size+n;
    p->output=malloc(p->total);
    if (!p->output) { dropPeer(i); return; }
    memcpy(p->output,head,(size_t)size);
    memcpy(p->output+size,body,n);
    p->expires=serverMillis()+10000;
    writePeer(i);
}
static Str rt_hostReply(Int id, Int code, Str type, Str body) {
    if (code<200 || code>599 || ((code==204 || code==304) && *body) || !*type || strlen(type)>128 ||
        strlen(body)>REPLY_LIMIT) return "invalid HTTP response";
    for (Str c=type; *c; c++) if (*c<32 || *c>126) return "invalid content type";
    for (int i=0;i<CLIENTS;i++) {
        Peer *p=peers[i];
        if (id>0 && p && p->id==id && !p->output && !p->stream && !p->socket) {
            replyPeer(i,code,type,body);
            return "";
        }
    }
    return "unknown or completed request";
}
// Parse once, after a complete header is present. Only Content-Length
// framing is accepted. Never reuse a connection for another request.
static Bool connectionUpgrade(char *s) {
    while (*s) {
        char *next=strchr(s,',');
        if (next) *next++=0;
        while (*s==' ' || *s=='\t') s++;
        char *end=s+strlen(s);
        while (end>s && (end[-1]==' ' || end[-1]=='\t')) *--end=0;
        if (sameHeader(s,"upgrade")) return true;
        if (!next) break;
        s=next;
    }
    return false;
}
static Bool validSocketKey(Str key);
static Bool socketInput(int i,Table event,Bool receive);
static Bool socketEnded(int i,Table event);
static int parseHeader(Peer *p) {
    char *line=p->input, *end=strstr(line,"\r\n");
    if (!end) return 400;
    *end=0;
    p->method=line;
    char *url=strchr(line,' ');
    if (!url || url==line) return 400;
    *url++=0;
    for (char *c=line; *c; c++) if (*c<'A'||*c>'Z') return 400;
    char *version=strchr(url,' ');
    if (*url!='/' || !version) return 400;
    *version++=0;
    if (strcmp(version,"HTTP/1.1") && strcmp(version,"HTTP/1.0")) return 400;
    for (char *c=url; *c; c++) if (*c<33 || *c>126) return 400;
    p->http11=rt_eq(version,"HTTP/1.1");
    p->path=url;
    p->type="";
    Bool length=false,host=false;
    line=end+2;
    while ((end=strstr(line,"\r\n"))!=NULL && end!=line) {
        char *next=end+2;
        *end=0;
        char *v=strchr(line,':');
        if (!v || v==line) return 400;
        *v++=0;
        for (char *c=line; *c; c++) if (*c<=32 || *c>126) return 400;
        while (*v==' ' || *v=='\t') v++;
        while (end>v && (end[-1]==' ' || end[-1]=='\t')) *--end=0;
        for (char *c=v; *c; c++) if (*c<32 || *c>126) return 400;
        if (sameHeader(line,"Content-Length")) {
            if (length || !*v) return 400;
            length=true;
            for (;*v;v++) {
                if (*v<'0'||*v>'9') return 400;
                p->body=p->body*10+(size_t)(*v-'0');
                if (p->body>BODY_LIMIT) return 413;
            }
        } else if (sameHeader(line,"Transfer-Encoding")) return 400;
        else if (sameHeader(line,"Expect")) return 417;
        else if (sameHeader(line,"Content-Type")) p->type=v;
        else if (sameHeader(line,"Upgrade")) p->upgrade=sameHeader(v,"websocket");
        else if (sameHeader(line,"Connection")) p->connection=connectionUpgrade(v);
        else if (sameHeader(line,"Sec-WebSocket-Version")) p->version=rt_eq(v,"13");
        else if (sameHeader(line,"Sec-WebSocket-Key")) {
            if (p->wsKey) return 400;
            p->wsKey=v;
        } else if (sameHeader(line,"Host")) {
            if (host || !*v) return 400;
            host=true;
        }
        line=next;
    }
    if (p->upgrade && (!p->http11 || !rt_eq(p->method,"GET") || !p->connection ||
        !p->version || p->body || !validSocketKey(p->wsKey))) return 400;
    return !host && p->http11 ? 400 : 0;
}
static Bool readPeer(int i, Table r) {
    Peer *p=peers[i];
    size_t room=sizeof(p->input)-1-p->used;
    int n=recv(p->fd,p->input+p->used,(int)room,0);
    if (n<=0) {
        if (!n || !wouldBlock()) dropPeer(i);
        return false;
    }
    if (memchr(p->input+p->used,0,(size_t)n)) {
        replyPeer(i,400,"text/plain","invalid request"); return false;
    }
    p->used+=(size_t)n;
    p->input[p->used]=0;
    if (!p->header) {
        char *end=strstr(p->input,"\r\n\r\n");
        if (!end && p->used<HEAD_LIMIT) return false;
        if (!end || (p->header=(size_t)(end-p->input)+4)>HEAD_LIMIT) {
            replyPeer(i,431,"text/plain","headers too large"); return false;
        }
        int status=parseHeader(p);
        if (status) { replyPeer(i,status,"text/plain","invalid request"); return false; }
    }
    if (p->used<p->header+p->body) return false;
    if (p->used!=p->header+p->body || !rt_validText(p->input+p->header)) {
        replyPeer(i,400,"text/plain","invalid request body"); return false;
    }
    p->id=++requestId;
    p->expires=serverMillis()+30000;
    rt_put(r,"id",rt_digits(p->id));
    if (p->upgrade) rt_put(r,"event","upgrade");
    rt_put(r,"method",rt_concat("",p->method));
    rt_put(r,"path",rt_concat("",p->path));
    rt_put(r,"type",rt_concat("",p->type));
    rt_put(r,"body",rt_concat("",p->input+p->header));
    return true;
}
static Table rt_hostPoll(Int ms) {
    Table r=rt_dictionary();
    if (ms<0 || ms>60000 || listener==BAD_FD) { rt_put(r,"error","invalid server poll"); return r; }
    fflush(stdout);
    Int deadline=serverMillis()+ms;
    do {
        fd_set reads,writes;
        FD_ZERO(&reads); FD_ZERO(&writes);
        FD_SET(listener,&reads);
        ServerFd high=listener;
        Int now=serverMillis(), wake=deadline;
        for (int k=0;k<CLIENTS;k++) {
            int i=(peerCursor+k)%CLIENTS;
            Peer *p=peers[i];
            if (!p) continue;
            if (now>=p->expires) {
                if (p->socket) { socketEnded(i,r); return r; }
                dropPeer(i);
                continue;
            }
            if (p->socket && p->used && socketInput(i,r,false)) { peerCursor=(i+1)%CLIENTS; return r; }
            if (!peers[i]) continue;
            if (p->expires<wake) wake=p->expires;
            if (p->output) FD_SET(p->fd,&writes);
            if (!p->id || p->socket) FD_SET(p->fd,&reads);
            if (p->fd>high) high=p->fd;
        }
        Int delay=wake>now?wake-now:0;
        struct timeval tv={(long)(delay/1000),(long)((delay%1000)*1000)};
        int rc=select((int)high+1,&reads,&writes,NULL,&tv);
        if (rc<0 && !wouldBlock()) { rt_put(r,"error","server poll failed"); return r; }
        if (rc<=0) continue;
        if (FD_ISSET(listener,&reads)) {
            ServerFd fd=accept(listener,NULL,NULL);
            if (fd!=BAD_FD) {
                int i=0;
                while (i<CLIENTS && peers[i]) i++;
                if (i==CLIENTS || !nonblocking(fd) || !(peers[i]=calloc(1,sizeof(Peer)))) closeSocket(fd);
                else { peers[i]->fd=fd; peers[i]->expires=serverMillis()+10000; }
            }
        }
        for (int k=0;k<CLIENTS;k++) {
            int i=(peerCursor+k)%CLIENTS;
            Peer *p=peers[i];
            if (!p) continue;
            if (p->output && FD_ISSET(p->fd,&writes)) writePeer(i);
            if (peers[i] && FD_ISSET(p->fd,&reads) &&
                (p->socket ? socketInput(i,r,true) : !p->id && readPeer(i,r))) {
                peerCursor=(i+1)%CLIENTS;
                return r;
            }
        }
    } while (serverMillis()<deadline);
    return r;
}
