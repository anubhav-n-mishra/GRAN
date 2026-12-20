// Portable GRAN host for C11 with GCC/Clang. Text and table values live
// until process exit. The native compiler is a one-shot command.
#define _POSIX_C_SOURCE 200809L
#include <stdint.h>
#include <inttypes.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <limits.h>
#include <math.h>
#ifdef _WIN32
#include <io.h>
#include <process.h>
#include <windows.h>
#else
#include <unistd.h>
#include <sys/wait.h>
#endif

typedef double F64;
typedef float F32;
static F32 rt_f32(F64 x) { return (F32)x; }
static void rt_float(F64 n, int digits) {
    if (isnan(n)) { puts("NaN"); return; }
    char buf[64];
    snprintf(buf, sizeof(buf), "%.*g", digits, n);
    char *e = strchr(buf, 'e');
    if (e) {
        int exp = atoi(e+1);
        snprintf(e+1, sizeof(buf)-(size_t)(e+1-buf), "%d", exp);
    }
    puts(buf);
}
static void rt_printF32(F32 n) { rt_float(n,9); }
static void rt_printF64(F64 n) { rt_float(n,17); }
typedef int64_t Int;
typedef uint64_t UInt;
typedef uint8_t Byte;
typedef struct { Int *data; Int size; } Ints;
typedef bool Bool;
static Bool rt_finiteLiteral(const char *s, Bool single) {
    char *end;
    F64 value = strtod(s, &end);
    if (end == s || *end || !isfinite(value)) return false;
    return !single || isfinite(rt_f32(value));
}
typedef const char *Str;
typedef struct Entry { Str key, value; struct Entry *next; } Entry;
typedef struct Dict {
    Entry *bucket[257];
    char *data;
    size_t used, capacity;
} *Table;

static int rt_argc;
static char **rt_argv;
static void rt_init(int argc, char **argv) { rt_argc = argc; rt_argv = argv; }
static Str rt_argument(Int n) { return n >= 0 && n < rt_argc ? rt_argv[n] : ""; }
static void rt_printInt(Int x) { printf("%" PRId64 "\n", x); }
static void rt_printUInt(UInt x) { printf("%" PRIu64 "\n", x); }
static void rt_printStr(Str s) { puts(s); }
static void rt_printBool(Bool x) { puts(x ? "true" : "false"); }
static _Noreturn void rt_fail(Str s) { fprintf(stderr, "%s\n", s); exit(1); }
static void *rt_alloc(size_t n) {
    void *p = calloc(1, n);
    if (!p) rt_fail("out of memory");
    return p;
}
static Ints rt_list(const Int *values, Int n) {
    if ((UInt)n > SIZE_MAX/sizeof(Int)) rt_fail("list too large");
    Int *data = n ? rt_alloc(n*sizeof(Int)) : NULL;
    if (n) memcpy(data, values, n*sizeof(Int));
    return (Ints){data,n};
}
static Int rt_len(Ints xs) { return xs.size; }
static Int rt_index(Ints xs, Int i) {
    if (i<0 || i>=xs.size) rt_fail("index out of bounds");
    return xs.data[i];
}
static Ints rt_append(Ints xs, Int n) {
    if ((UInt)xs.size >= SIZE_MAX/sizeof(Int)) rt_fail("list too large");
    Int *data = rt_alloc((xs.size+1)*sizeof(Int));
    if (xs.size) memcpy(data, xs.data, xs.size*sizeof(Int));
    data[xs.size] = n;
    return (Ints){data,xs.size+1};
}
#define UNSIGNED_OPS(T) \
static T rt_##T##_add(T a,T b){ T v; if (__builtin_add_overflow(a,b,&v)) rt_fail("unsigned overflow"); return v; } \
static T rt_##T##_sub(T a,T b){ T v; if (__builtin_sub_overflow(a,b,&v)) rt_fail("unsigned overflow"); return v; } \
static T rt_##T##_mul(T a,T b){ T v; if (__builtin_mul_overflow(a,b,&v)) rt_fail("unsigned overflow"); return v; } \
static T rt_##T##_div(T a,T b){ if(!b) rt_fail("division by zero"); return a/b; } \
static T rt_##T##_rem(T a,T b){ if(!b) rt_fail("division by zero"); return a%b; }
UNSIGNED_OPS(UInt)
UNSIGNED_OPS(Byte)
static Int rt_add(Int a, Int b) {
    Int n;
    if (__builtin_add_overflow(a, b, &n)) rt_fail("Int overflow");
    return n;
}
static Int rt_sub(Int a, Int b) {
    Int n;
    if (__builtin_sub_overflow(a, b, &n)) rt_fail("Int overflow");
    return n;
}
static Int rt_mul(Int a, Int b) {
    Int n;
    if (__builtin_mul_overflow(a, b, &n)) rt_fail("Int overflow");
    return n;
}
static Int rt_neg(Int a) { return rt_sub(0, a); }
static Int rt_div(Int a, Int b) {
    if (!b) rt_fail("division by zero");
    if (a == INT64_MIN && b == -1) rt_fail("Int overflow");
    return a / b;
}
static Int rt_rem(Int a, Int b) { (void)rt_div(a, b); return a % b; }
static Bool rt_eq(Str a, Str b) { return strcmp(a,b) == 0; }
static Str rt_concat(Str a, Str b) {
    size_t m = strlen(a), n = strlen(b);
    char *s = rt_alloc(m + n + 1);
    memcpy(s, a, m);
    memcpy(s+m, b, n);
    return s;
}
static Str rt_digits(Int x) {
    char *s = rt_alloc(24);
    snprintf(s, 24, "%" PRId64, x);
    return s;
}
static Bool rt_decimal(Str s) {
    if (!*s || (s[0] == '0' && s[1])) return false;
    for (; *s; s++) if (*s < '0' || *s > '9') return false;
    return true;
}
static Bool rt_integerLiteral(Str s) {
    if (!rt_decimal(s)) return false;
    errno = 0;
    intmax_t n = strtoimax(s, NULL, 10);
    return errno == 0 && n <= INT64_MAX;
}
static Int rt_number(Str s) {
    if (!rt_decimal(s + (*s == '-')) || rt_eq(s, "-0")) rt_fail("expected decimal integer");
    errno = 0;
    intmax_t n = strtoimax(s, NULL, 10);
    if (errno || n > INT64_MAX || n < INT64_MIN) rt_fail("Int overflow");
    return n;
}
static Int rt_bytes(Str s) {
    static Str last;
    static Int size;
    if (s != last) { last = s; size = (Int)strlen(s); }
    return size;
}
static Int rt_byteAt(Str s, Int i) {
    return i < 0 || i >= rt_bytes(s) ? -1 : (unsigned char)s[i];
}
static Str rt_cut(Str s, Int a, Int b) {
    if (a < 0 || b < a || b > rt_bytes(s) ||
        (s[a] & 0xc0) == 0x80 || (s[b] & 0xc0) == 0x80) rt_fail("invalid byte range");
    char *part = rt_alloc((size_t)(b-a)+1);
    memcpy(part, s+a, (size_t)(b-a));
    return part;
}
static Table rt_dictionary(void) { return rt_alloc(sizeof(struct Dict)); }
static Entry **rt_entry(Table t, Str key) {
    uint32_t hash = 5381;
    for (Str c=key; *c; c++) hash = hash*33u + (unsigned char)*c;
    Entry **slot = &t->bucket[hash%257];
    while (*slot && !rt_eq((*slot)->key, key)) slot = &(*slot)->next;
    return slot;
}
static Str rt_lookup(Table t, Str key) {
    Entry *e = *rt_entry(t,key);
    return e ? e->value : "";
}
static void rt_put(Table t, Str key, Str value) {
    Entry **slot = rt_entry(t,key);
    if (!*slot) {
        *slot = rt_alloc(sizeof(Entry));
        (*slot)->key = key;
    }
    (*slot)->value = value;
}
static void rt_pushText(Table t, Str value) {
    size_t n = strlen(value);
    if (n >= SIZE_MAX - t->used) rt_fail("text too long");
    size_t required = t->used + n + 1;
    if (required > t->capacity) {
        t->capacity = required > SIZE_MAX/2 ? required : 2*required;
        t->data = realloc(t->data, t->capacity);
        if (!t->data) rt_fail("out of memory");
    }
    memcpy(t->data+t->used,value,n+1);
    t->used += n;
}
static Str rt_finish(Table t) { return t->data ? rt_concat(t->data,"") : ""; }
static Str rt_readText(Str file) {
    FILE *f = fopen(file,"rb");
    if (!f) rt_fail(rt_concat("cannot read ",file));
    Table t = rt_dictionary();
    char buf[8193];
    size_t n;
    while ((n=fread(buf,1,sizeof(buf)-1,f)) > 0) {
        if (memchr(buf,0,n)) rt_fail(rt_concat("NUL in ",file));
        buf[n] = 0;
        rt_pushText(t,buf);
    }
    if (ferror(f) || fclose(f)) rt_fail("read failed");
    return rt_finish(t);
}
static Str rt_resource(Str file) {
    Str root = getenv("GRAN_HOME");
    Str s = rt_readText(root ? rt_concat(rt_concat(root,"/"),file) : file);
    if (!strstr(s,"\r\n")) return s;
    char *out = rt_alloc(strlen(s)+1), *p = out;
    for (; *s; s++) if (*s != '\r' || s[1] != '\n') *p++ = *s;
    return out;
}
static void rt_saveText(Str file, Str text) {
    FILE *f = fopen(file,"wbx");
    if (!f) rt_fail(rt_concat("cannot create new output ",file));
    int result = fputs(text,f);
    if (fclose(f) || result == EOF) { remove(file); rt_fail("write failed"); }
}

#ifndef _WIN32
static int rt_spawn(char *const args[]) {
    pid_t pid = fork();
    if (pid == 0) { execvp(args[0], args); perror(args[0]); _exit(127); }
    if (pid < 0) rt_fail("cannot start child process");
    int status;
    while (waitpid(pid,&status,0) < 0) if (errno != EINTR) rt_fail("wait failed");
    return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
static void rt_linkNative(Str dest, Str code) {
    char *tmp = (char *)rt_concat(dest,".XXXXXX");
    if (!mkdtemp(tmp)) rt_fail("cannot create build directory");
    Str src = rt_concat(tmp,"/unit.c"), exe = rt_concat(tmp,"/out");
    rt_saveText(src,code);
    char *cc = getenv("CC");
    char *args[] = {cc ? cc : "gcc","-std=c11","-O2","-o",(char *)exe,(char *)src,NULL};
    int status = rt_spawn(args);
    int saved = status == 0 && link(exe,dest) == 0;
    remove(src); remove(exe); rmdir(tmp);
    if (!saved) rt_fail("native build failed or output exists");
}
static void rt_executeJS(Str code) {
    char tmp[] = "/tmp/gran.XXXXXX";
    if (!mkdtemp(tmp)) rt_fail("cannot create run directory");
    Str src = rt_concat(tmp,"/run.cjs");
    rt_saveText(src,code);
    char *args[] = {"node",(char *)src,NULL};
    int status = rt_spawn(args);
    remove(src); rmdir(tmp);
    if (status) exit(status);
}
#else
// Use a private generated basename and invoke the tool directly, without cmd.
static void rt_windowsBuild(Str dest, Str code) {
    char name[96];
    snprintf(name,sizeof(name),".gran-%lu-%llu",GetCurrentProcessId(),(unsigned long long)GetTickCount64());
    if (!CreateDirectoryA(name,NULL)) rt_fail("cannot create build directory");
    Str src = rt_concat(name,dest ? "/unit.c" : "/run.cjs");
    Str out = rt_concat(name,"/out.exe");
    rt_saveText(src,code);
    Str cc = getenv("CC");
    if (!cc) cc = "gcc";
    intptr_t status = dest ? _spawnlp(_P_WAIT,cc,cc,"-std=c11","-O2","-o",out,src,NULL)
                           : _spawnlp(_P_WAIT,"node","node",src,NULL);
    if (dest && status == 0 && !MoveFileA(out,dest)) status = 1;
    remove(src); remove(out); RemoveDirectoryA(name);
    if (status) rt_fail("child command failed or output exists");
}
static void rt_linkNative(Str dest, Str code) { rt_windowsBuild(dest,code); }
static void rt_executeJS(Str code) { rt_windowsBuild(NULL,code); }
#endif
