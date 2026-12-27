// Standalone CLI host. Results outlive this call through compiler-generated
// roots. No collector runs while a stream or a child process is active.
#ifdef _WIN32
#include <fcntl.h>
static wchar_t *rt_wide(Str s) {
    int n = MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,-1,NULL,0);
    if (!n) return NULL;
    wchar_t *out = rt_alloc((size_t)n*sizeof(wchar_t));
    return MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,-1,out,n) ? out : NULL;
}
static FILE *rt_open(Str path, Str mode) {
    wchar_t *file = rt_wide(path);
    return file ? _wfopen(file,rt_wide(mode)) : NULL;
}
#else
#include <dirent.h>
static FILE *rt_open(Str path, Str mode) { return fopen(path,mode); }
#endif

static Int rt_hostArgc(void) { return rt_argc; }
static void rt_hostError(Str message) { fprintf(stderr,"%s\n",message); }
static Str rt_streamText(Table status, FILE *f, Str label, size_t limit) {
    Table out = rt_dictionary();
    char buf[8193];
    size_t n;
    while ((n=fread(buf,1,sizeof(buf)-1,f))) {
        if (n > limit-out->used) { rt_put(status,"error","response too large"); return ""; }
        if (memchr(buf,0,n)) { rt_put(status,"error","invalid UTF-8 or NUL in text"); return ""; }
        buf[n] = 0;
        rt_pushText(out,buf);
    }
    if (ferror(f)) { rt_put(status,"error",rt_concat("cannot read ",label)); return ""; }
    Str value = rt_finish(out);
    if (!rt_validText(value)) { rt_put(status,"error","invalid UTF-8 or NUL in text"); return ""; }
    return value;
}
static Str rt_hostRead(Table status, Str path, Bool input) {
    FILE *f = input ? stdin : rt_open(path,"rb");
    if (!f) { rt_put(status,"error",rt_concat("cannot read ",path)); return ""; }
#ifdef _WIN32
    int mode = input ? _setmode(_fileno(f),_O_BINARY) : -1;
#endif
    Str text = rt_streamText(status,f,path,SIZE_MAX);
#ifdef _WIN32
    if (mode != -1) _setmode(_fileno(f),mode);
#endif
    if (!input && fclose(f)) rt_put(status,"error",rt_concat("cannot read ",path));
    return text;
}
static Ints rt_hostReadBytes(Table status, Str path) {
    FILE *f = rt_open(path,"rb");
    Ints xs = {0};
    if (!f) { rt_put(status,"error",rt_concat("cannot read ",path)); return xs; }
    unsigned char buf[8192];
    size_t n;
    while ((n=fread(buf,1,sizeof(buf),f)))
        for (size_t i=0; i<n; i++) xs = rt_append(xs,buf[i]);
    int failed = ferror(f);
    if (fclose(f) || failed) rt_put(status,"error",rt_concat("cannot read ",path));
    return xs;
}
static Str rt_writeData(Str path, const void *data, size_t n, Bool append) {
    FILE *f = rt_open(path,append ? "ab" : "wb");
    if (!f) return rt_concat("cannot write ",path);
    size_t wrote = fwrite(data,1,n,f);
    return fclose(f) || wrote!=n ? rt_concat("cannot write ",path) : "";
}
static Str rt_hostWrite(Str path, Str text, Bool append) {
    return rt_writeData(path,text,strlen(text),append);
}
static Str rt_hostWriteBytes(Str path, Ints xs, Bool append) {
    unsigned char *data = rt_alloc((size_t)xs.size+1);
    for (Int i=0; i<xs.size; i++) {
        Int v = xs.buf->data[i];
        if (v < 0 || v > 255) return "byte outside 0..255";
        data[i] = (unsigned char)v;
    }
    return rt_writeData(path,data,(size_t)xs.size,append);
}
static int rt_cmpName(const void *a, const void *b) {
    return strcmp(*(Str const *)a,*(Str const *)b);
}
typedef struct { Str *names; size_t count, capacity; } Directory;
static void rt_addName(Directory *d, Str name) {
    if (!strcmp(name,".") || !strcmp(name,"..")) return;
    if (d->count == d->capacity) {
        if (d->capacity > SIZE_MAX/2/sizeof(Str)) rt_fail("directory too large");
        d->capacity = d->capacity ? d->capacity*2 : 16;
        Str *next = rt_alloc(d->capacity*sizeof(Str));
        if (d->count) memcpy(next,d->names,d->count*sizeof(Str));
        d->names = next;
    }
    d->names[d->count++] = rt_concat(name,"");
}
static Str rt_hostEntries(Table items, Str dir) {
    if (!*dir) return "cannot list ";
    Str error = rt_concat("cannot list ",dir);
    Directory d = {0};
    char last = dir[strlen(dir)-1];
    Str prefix = last=='/' ? dir : rt_concat(dir,"/");
#ifdef _WIN32
    if (last=='\\') prefix = dir;
    wchar_t *pattern = rt_wide(rt_concat(prefix,"*"));
    WIN32_FIND_DATAW entry;
    if (!pattern) return error;
    HANDLE h = FindFirstFileW(pattern,&entry);
    if (h == INVALID_HANDLE_VALUE) return error;
    do {
        char name[4096];
        if (!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,entry.cFileName,-1,name,sizeof(name),NULL,NULL)) {
            FindClose(h);
            return error;
        }
        rt_addName(&d,name);
    } while (FindNextFileW(h,&entry));
    DWORD code = GetLastError();
    if (!FindClose(h) || code != ERROR_NO_MORE_FILES) return error;
#else
    DIR *handle = opendir(dir);
    if (!handle) return error;
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(handle);
        if (!entry) break;
        if (!rt_validText(entry->d_name)) { closedir(handle); return error; }
        rt_addName(&d,entry->d_name);
    }
    int code = errno;
    if (closedir(handle) || code) return error;
#endif
    if (d.count) qsort(d.names,d.count,sizeof(Str),rt_cmpName);
    for (size_t i=0; i<d.count; i++) rt_put(items,rt_digits(i),rt_concat(prefix,d.names[i]));
    rt_put(items,"length",rt_digits(d.count));
    return "";
}

// Use an argument vector and anonymous streams. curl never receives the
// request body on the command line, and the URL is always a single value.
#ifdef _WIN32
static FILE *rt_tempStream(void) {
    wchar_t path[MAX_PATH+1], file[MAX_PATH+1];
    DWORD n = GetTempPathW(MAX_PATH,path);
    if (!n || n>=MAX_PATH || !GetTempFileNameW(path,L"grn",0,file)) return NULL;
    FILE *f = _wfopen(file,L"w+bD");
    if (!f) DeleteFileW(file);
    return f;
}
typedef intptr_t Transfer;
static Transfer rt_startTransfer(FILE *in, FILE *out, char **args) {
    int savedIn = _dup(0), savedOut = _dup(1);
    Transfer job = -1;
    if (savedIn>=0 && savedOut>=0) {
        fflush(stdout);
        if (!_dup2(_fileno(in),0) && !_dup2(_fileno(out),1))
            job = _spawnvp(_P_NOWAIT,args[0],(const char *const *)args);
        if (_dup2(savedIn,0) || _dup2(savedOut,1)) rt_fail("cannot restore streams");
    }
    if (savedIn>=0) _close(savedIn);
    if (savedOut>=0) _close(savedOut);
    return job;
}
static int rt_endTransfer(Transfer job, int mode) {
    HANDLE h=(HANDLE)job;
    if (mode==2) TerminateProcess(h,1);
    DWORD code=1;
    DWORD state=WaitForSingleObject(h,mode ? INFINITE : 0);
    if (state==WAIT_TIMEOUT) return 0;
    if (state==WAIT_OBJECT_0) GetExitCodeProcess(h,&code);
    CloseHandle(h);
    return code ? -1 : 1;
}
#else
#include <signal.h>
#include <fcntl.h>
typedef pid_t Transfer;
static FILE *rt_tempStream(void) {
    FILE *f=tmpfile();
    if (f) fcntl(fileno(f),F_SETFD,FD_CLOEXEC);
    return f;
}
static Transfer rt_startTransfer(FILE *in, FILE *out, char **args) {
    pid_t pid = fork();
    if (pid == 0) {
        if (dup2(fileno(in),0)<0 || dup2(fileno(out),1)<0) _exit(127);
        execvp(args[0],args);
        _exit(127);
    }
    return pid;
}
static int rt_endTransfer(Transfer job, int mode) {
    if (mode==2) kill(job,SIGKILL);
    int status;
    pid_t done;
    do { done=waitpid(job,&status,mode ? 0 : WNOHANG); } while (done<0 && errno==EINTR);
    if (!done) return 0;
    return done>0 && WIFEXITED(status) && WEXITSTATUS(status)==0 ? 1 : -1;
}
#endif
typedef struct { Int id; FILE *in, *out; Transfer job; } HttpJob;
// One escaped UTF-8 frame per interaction with the Tk host.
static Str rt_hostExchange(Str frame) {
    if (strchr(frame,'\n') || strchr(frame,'\r')) rt_fail("invalid desktop frame");
    if (puts(frame)==EOF || fflush(stdout)) rt_fail("desktop write failed");
    size_t len=0,cap=256;
    char *data=malloc(cap);
    if (!data) rt_fail("out of memory");
    for (;;) {
        int ch=fgetc(stdin);
        if (ch==EOF) { free(data); return ""; }
        if (ch=='\n') break;
        if (!ch || len>=1048576) rt_fail("invalid desktop event");
        if (len+1>=cap) {
            cap*=2;
            data=realloc(data,cap);
            if (!data) rt_fail("out of memory");
        }
        data[len++]=(char)ch;
    }
    if (len && data[len-1]=='\r') len--;
    data[len]=0;
    if (!rt_validText(data)) rt_fail("invalid desktop event");
    Str result=rt_concat("",data);
    free(data);
    return result;
}
static const char *transferError="HTTP transfer failed (check curl, URL, timeout and size)";
static Bool rt_httpUrl(Str url, Int seconds) {
    if (seconds<1 || seconds>120 || (strncmp(url,"http://",7) && strncmp(url,"https://",8))) return false;
    for (Str s=url; *s; s++) if ((unsigned char)*s<=32 || *s==127 || *s=='"' || *s=='\\') return false;
    return true;
}
static Str rt_curl(void) {
#ifdef _WIN32
    char path[MAX_PATH+1];
    UINT n=GetSystemDirectoryA(path,MAX_PATH);
    if (!n || n>MAX_PATH-10) return NULL;
    return rt_concat(path,"\\curl.exe");
#else
    return "curl";
#endif
}
static Table rt_startHttp(HttpJob *j, Str method, Str url, Str body, Int seconds) {
    Table result = rt_dictionary();
    Bool payload = rt_eq(method,"POST") || rt_eq(method,"PUT") || rt_eq(method,"PATCH");
    Bool valid = (payload || rt_eq(method,"GET") || rt_eq(method,"DELETE")) && rt_httpUrl(url,seconds);
    if (!valid) { rt_put(result,"error","invalid HTTP request"); return result; }
    char *curl=(char *)rt_curl();
    if (!curl) { rt_put(result,"error","cannot locate curl"); return result; }
    char *args[24] = {curl,"-q","--silent","--globoff","--proto","=http,https","--max-time",
        (char *)rt_digits(seconds),"--max-filesize","8388608","--write-out","%{http_code}",
        "--request",(char *)method};
    int i=14;
    if (payload) {
        args[i++]="--header"; args[i++]="Content-Type:application/json";
        args[i++]="--data-binary"; args[i++]="@-";
    }
    args[i++]="--url"; args[i++]=(char *)url;
    FILE *in=rt_tempStream(), *out=rt_tempStream();
    size_t n=strlen(body);
    if (!in || !out || fwrite(body,1,n,in)!=n || fseek(in,0,SEEK_SET) ||
        (j->job=rt_startTransfer(in,out,args)) == -1) {
        if (in) fclose(in);
        if (out) fclose(out);
        rt_put(result,"error",transferError);
    } else { j->in=in; j->out=out; }
    return result;
}
static Table rt_finishHttp(HttpJob *j, int mode) {
    Table result=rt_dictionary();
    int done=rt_endTransfer(j->job,mode);
    if (!done) return result;
    FILE *out=j->out;
    if (mode!=2 && (done<0 || fseek(out,0,SEEK_SET))) {
        rt_put(result,"error",transferError);
    } else if (mode!=2) {
        Str text=rt_streamText(result,out,"curl",8388611);
        size_t len=strlen(text);
        if (!rt_hasKey(result,"error")) {
            if (len<3 || text[len-3]<'1' || text[len-3]>'5' || !rt_decimal(text+len-3))
                rt_put(result,"error","invalid HTTP status");
            else {
                rt_put(result,"status",rt_cut(text,len-3,len));
                rt_put(result,"body",rt_cut(text,0,len-3));
            }
        }
    }
    fclose(j->in);
    fclose(out);
    *j=(HttpJob){0};
    return result;
}
static Table rt_hostHttp(Str method, Str url, Str body, Int seconds) {
    HttpJob job={0};
    Table r=rt_startHttp(&job,method,url,body,seconds);
    return job.in ? rt_finishHttp(&job,1) : r;
}

// Small OS primitives for native project management. Policy and resolution
// live in project.gran. Never classify a directory link as a cache directory.
#ifdef _WIN32
#include <wincrypt.h>
#else
#include <fcntl.h>
#ifdef __APPLE__
#include <CommonCrypto/CommonDigest.h>
#else
#include <sys/socket.h>
#endif
#endif
static Str rt_hostKind(Str file) {
#ifdef _WIN32
    DWORD a=GetFileAttributesW(rt_wide(file));
    if (a==INVALID_FILE_ATTRIBUTES) {
        DWORD e=GetLastError();
        return e==ERROR_FILE_NOT_FOUND || e==ERROR_PATH_NOT_FOUND ? "" : "other";
    }
    if (a&FILE_ATTRIBUTE_REPARSE_POINT) return "other";
    return a&FILE_ATTRIBUTE_DIRECTORY ? "dir" : "file";
#else
    struct stat st;
    if (lstat(file,&st)) return errno==ENOENT ? "" : "other";
    return S_ISREG(st.st_mode) ? "file" : S_ISDIR(st.st_mode) ? "dir" : "other";
#endif
}
static Str rt_hostMkdir(Str dir) {
#ifdef _WIN32
    if (CreateDirectoryW(rt_wide(dir),NULL)) return "";
#else
    if (!mkdir(dir,0700)) return "";
#endif
    return rt_concat("cannot create directory ",dir);
}
static Str rt_hostEnter(Str dir) {
#ifdef _WIN32
    if (SetCurrentDirectoryW(rt_wide(dir))) return "";
#else
    if (!chdir(dir)) return "";
#endif
    return rt_concat("cannot enter directory ",dir);
}
static Str rt_hostReal(Str dir) {
#ifdef _WIN32
    wchar_t path[32768];
    DWORD n=GetFullPathNameW(rt_wide(dir),32768,path,NULL);
    if (!n || n>=32768) rt_fail("invalid directory path");
    char *out=rt_alloc(4*n+1);
    if (!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,path,-1,out,4*n+1,NULL,NULL))
        rt_fail("invalid path encoding");
    for (char *p=out;*p;p++) if (*p=='\\') *p='/';
    return out;
#else
    char *path=realpath(dir,NULL);
    if (!path) rt_fail(rt_concat("cannot resolve ",dir));
    Str out=rt_concat(path,"");
    free(path);
    return out;
#endif
}
static Str rt_hostReadSmall(Str path) {
    FILE *f=rt_open(path,"rb");
    if (!f) rt_fail(rt_concat("cannot read ",path));
    Table status=rt_dictionary();
    Str text=rt_streamText(status,f,path,1048576);
    if (fclose(f) || rt_hasKey(status,"error")) rt_fail(rt_concat("invalid or oversized file ",path));
    return text;
}
// Publish a complete replacement in the same directory. Never truncate the
// old file or follow a pre-existing temporary file.
static Str rt_hostReplace(Str path,Str text) {
    Str error=rt_concat("cannot replace ",path);
#ifdef _WIN32
    Str tmp=rt_concat(rt_concat(path,".tmp."),rt_digits(GetCurrentProcessId()));
    FILE *f=rt_open(tmp,"wbx");
#else
    char *tmp=(char *)rt_concat(path,".tmp.XXXXXX");
    int fd=mkstemp(tmp);
    if (fd<0) return error;
    FILE *f=fdopen(fd,"wb");
    if (!f) { close(fd); unlink(tmp); return error; }
#endif
    if (!f) return error;
    int result=fputs(text,f);
    Bool ok=!fclose(f) && result!=EOF;
#ifdef _WIN32
    if (ok && MoveFileExW(rt_wide(tmp),rt_wide(path),MOVEFILE_REPLACE_EXISTING)) return "";
    DeleteFileW(rt_wide(tmp));
#else
    if (ok && !rename(tmp,path)) return "";
    unlink(tmp);
#endif
    return error;
}
static Str rt_digestBytes(Str text,size_t len) {
    unsigned char digest[32];
    Bool ok=false;
#ifdef _WIN32
    HCRYPTPROV provider=0;
    HCRYPTHASH hash=0;
    DWORD size=32;
    if (len<=UINT32_MAX && CryptAcquireContextW(&provider,NULL,NULL,PROV_RSA_AES,CRYPT_VERIFYCONTEXT)) {
        ok=CryptCreateHash(provider,CALG_SHA_256,0,0,&hash) &&
            CryptHashData(hash,(const BYTE *)text,(DWORD)len,0) &&
            CryptGetHashParam(hash,HP_HASHVAL,digest,&size,0) && size==32;
        if (hash) CryptDestroyHash(hash);
        CryptReleaseContext(provider,0);
    }
#elif defined(__APPLE__)
    ok=len<=UINT32_MAX && CC_SHA256(text,(CC_LONG)len,digest)!=NULL;
#elif defined(__linux__)
    struct {
        unsigned short family;
        unsigned char type[14];
        uint32_t feature,mask;
        unsigned char name[64];
    } addr={AF_ALG,"hash",0,0,"sha256"};
    int provider=socket(AF_ALG,SOCK_SEQPACKET,0);
    if (provider>=0) {
        int op=-1;
        if (!bind(provider,(struct sockaddr *)&addr,sizeof(addr))) op=accept(provider,NULL,NULL);
        close(provider);
        if (op>=0) {
            ok=send(op,text,len,0)==(ssize_t)len && recv(op,digest,32,0)==32;
            close(op);
        }
    }
#endif
    if (!ok) rt_fail("system SHA-256 unavailable");
    char *out=rt_alloc(65);
    for (int i=0;i<32;i++) snprintf(out+2*i,3,"%02x",digest[i]);
    return out;
}

static Str rt_hostSha256(Str text) { return rt_digestBytes(text,strlen(text)); }
static Str rt_hostPageHash(Str hex) {
    size_t n=strlen(hex);
    if (n%2 || strspn(hex,"0123456789abcdef")!=n) rt_fail("invalid page data");
    char *data=rt_alloc(n/2+1);
    for(size_t i=0;i<n;i+=2) {
        char v[3]={hex[i],hex[i+1],0};
        data[i/2]=(char)strtoul(v,NULL,16);
    }
    return rt_digestBytes(data,n/2);
}

static Int rt_hostRunTest(Str code,Str mode) {
    if (rt_eq(mode,rt_machineTarget()) && *mode) return rt_launchImage(code,true);
    if (rt_eq(mode,"--js")) { rt_executeJS(code); return 0; }
    rt_fail("use the direct compiler for native project tests");
    return 1;
}
static Table rt_hostFetch(Str url) {
    return rt_hostHttp("GET",url,"",15);
}
