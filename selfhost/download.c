// A nonblocking pipe gives curl backpressure without buffering a whole body.
typedef struct { Int id; Transfer job; int fd; } Download;
static Download downloads[16];
static Int downloadId;
#ifdef _WIN32
#define closeDownload _close
#else
#define closeDownload close
#endif
static void stopDownload(Download *d,int mode,Table result) {
    int code=rt_endTransfer(d->job,mode);
    if (mode==1 && code<0) rt_put(result,"error",transferError);
    closeDownload(d->fd);
    *d=(Download){0};
}
static void stopDownloads(void) {
    for (int i=0;i<16;i++) if (downloads[i].id) stopDownload(&downloads[i],2,NULL);
}
static Table rt_hostDownload(Str url,Int seconds) {
    Table r=rt_dictionary();
    int i=0;
    while (i<16 && downloads[i].id) i++;
    if (i==16 || !rt_httpUrl(url,seconds)) {
        rt_put(r,"error","invalid request or too many downloads"); return r;
    }
    char *curl=(char *)rt_curl();
    if (!curl) { rt_put(r,"error","cannot locate curl"); return r; }
    char *args[]={curl,"-q","--silent","--globoff","--proto","=http,https","--max-time",
        (char *)rt_digits(seconds),"--fail","--no-buffer","--url",(char *)url,NULL};
    int fds[2];
#ifdef _WIN32
    if (_pipe(fds,16384,_O_BINARY|_O_NOINHERIT)) { rt_put(r,"error","cannot create download pipe"); return r; }
    FILE *out=_fdopen(fds[1],"wb");
#else
    if (pipe(fds)) { rt_put(r,"error","cannot create download pipe"); return r; }
    FILE *out=NULL;
    if (!fcntl(fds[0],F_SETFD,FD_CLOEXEC) && !fcntl(fds[1],F_SETFD,FD_CLOEXEC) &&
        !fcntl(fds[0],F_SETFL,O_NONBLOCK)) out=fdopen(fds[1],"wb");
#endif
    FILE *in=rt_tempStream();
    Transfer job=in && out ? rt_startTransfer(in,out,args) : -1;
    if (out) fclose(out); else closeDownload(fds[1]);
    if (in) fclose(in);
    if (job==-1) {
        closeDownload(fds[0]); rt_put(r,"error",transferError); return r;
    }
    if (!downloadId) atexit(stopDownloads);
    downloads[i]=(Download){++downloadId,job,fds[0]};
    rt_put(r,"id",rt_digits(downloadId));
    return r;
}
static Ints rt_hostReceive(Table r,Int id,Bool cancel) {
    int i=0;
    while (i<16 && downloads[i].id!=id) i++;
    if (!id || i==16) { rt_put(r,"error","closed download"); return (Ints){0}; }
    Download *d=&downloads[i];
    if (cancel) { stopDownload(d,2,r); return (Ints){0}; }
    unsigned char data[16384];
    int n=0;
#ifdef _WIN32
    DWORD available=0;
    HANDLE pipe=(HANDLE)_get_osfhandle(d->fd);
    if (PeekNamedPipe(pipe,NULL,0,NULL,&available,NULL)) {
        if (!available) { rt_put(r,"pending","1"); return (Ints){0}; }
        n=_read(d->fd,data,available<sizeof(data)?available:sizeof(data));
    } else if (GetLastError()!=ERROR_BROKEN_PIPE) n=-1;
#else
    n=(int)read(d->fd,data,sizeof(data));
    if (n<0 && (errno==EINTR || errno==EAGAIN || errno==EWOULDBLOCK)) {
        rt_put(r,"pending","1"); return (Ints){0};
    }
#endif
    if (n<=0) {
        if (n<0) rt_put(r,"error","download read failed");
        stopDownload(d,n<0 ? 2 : 1,r);
        return (Ints){0};
    }
    Buffer *b=rt_buffer(n);
    for (int j=0;j<n;j++) b->data[j]=data[j];
    b->used=n;
    return (Ints){b,n};
}
