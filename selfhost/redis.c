// RESP2 text adapter. The only remote address is the local IPv4 loopback.
#ifndef _WIN32
#include <sys/socket.h>
#include <sys/time.h>
#include <netinet/in.h>
typedef int RedisFd;
#else
typedef SOCKET RedisFd;
#endif
static Bool redisRead(RedisFd fd,char *out,size_t count) {
    while (count) {
        int n=recv(fd,out,(int)count,0);
        if (n<=0) return false;
        count-=n;
        out+=n;
    }
    return true;
}
static Bool redisExchange(RedisFd fd,Table result,Str op,Str key,Str value) {
    Str fields[]={op,key,value};
    int count=rt_eq(op,"SET") ? 3 : 2;
    Table buf=rt_dictionary();
    rt_pushText(buf,count==3?"*3\r\n":"*2\r\n");
    for (int i=0;i<count;i++) {
        rt_pushText(buf,"$");
        rt_pushText(buf,rt_digits(strlen(fields[i])));
        rt_pushText(buf,"\r\n");
        rt_pushText(buf,fields[i]);
        rt_pushText(buf,"\r\n");
    }
    Str src=rt_finish(buf);
    size_t left=strlen(src);
    while (left) {
        int n=send(fd,src,(int)left,0);
        if (n<=0) return false;
        left-=n;
        src+=n;
    }
    char line[512];
    int len=0;
    while (len<511) {
        if (!redisRead(fd,line+len,1) || !line[len]) return false;
        len++;
        if (len>=2 && line[len-2]=='\r' && line[len-1]=='\n') break;
    }
    if (len<3 || line[len-2]!='\r' || line[len-1]!='\n') return false;
    line[len-2]=0;
    if (line[0]=='-') return false;
    if (rt_eq(op,"SET")) return rt_eq(line,"+OK");
    if (rt_eq(op,"DEL")) {
        if (!rt_eq(line,":0") && !rt_eq(line,":1")) return false;
        rt_put(result,"value",rt_concat("",line+1));
        return true;
    }
    if (rt_eq(line,"$-1")) { rt_put(result,"nil","1"); return true; }
    if (line[0]!='$' || !rt_decimal(line+1) || strlen(line+1)>7) return false;
    size_t size=(size_t)rt_number(line+1);
    if (size>1048576) return false;
    char *body=rt_alloc(size+2);
    if (!redisRead(fd,body,size+2) || body[size]!='\r' || body[size+1]!='\n') return false;
    body[size]=0;
    if (memchr(body,0,size) || !rt_validText(body)) return false;
    rt_put(result,"value",body);
    return true;
}
static Table rt_hostRedis(Int port,Str op,Str key,Str value) {
    Table r=rt_dictionary();
    if (port<1 || port>65535 || strlen(key)>4096 || strlen(value)>1048576 ||
        !(rt_eq(op,"GET") || rt_eq(op,"SET") || rt_eq(op,"DEL"))) {
        rt_put(r,"error","invalid Redis request"); return r;
    }
#ifdef _WIN32
    WSADATA w;
    if (WSAStartup(MAKEWORD(2,2),&w)) { rt_put(r,"error","Winsock unavailable"); return r; }
    DWORD timeout=3000;
#else
    signal(SIGPIPE,SIG_IGN);
    struct timeval timeout={3,0};
#endif
    RedisFd fd=socket(AF_INET,SOCK_STREAM,0);
    Bool ok=false;
    if (fd!=(RedisFd)-1) {
        struct sockaddr_in addr={0};
        addr.sin_family=AF_INET;
        addr.sin_port=htons((unsigned short)port);
        addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
        if (!setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,(const char *)&timeout,sizeof(timeout)) &&
            !setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,(const char *)&timeout,sizeof(timeout)) &&
            !connect(fd,(struct sockaddr *)&addr,sizeof(addr))) ok=redisExchange(fd,r,op,key,value);
#ifdef _WIN32
        closesocket(fd);
    }
    WSACleanup();
#else
        close(fd);
    }
#endif
    if (!ok) rt_put(r,"error","Redis exchange failed");
    return r;
}
