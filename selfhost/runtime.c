// Portable GRAN host for C11 with GCC/Clang. Single-threaded tracing heap.
#ifdef __APPLE__
#define _DARWIN_C_SOURCE 1
#include <mach-o/dyld.h>
#endif
#define _POSIX_C_SOURCE 200809L
#ifndef _WIN32
#define _XOPEN_SOURCE 700
#endif
#include <stddef.h>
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
#include <fcntl.h>
#include <process.h>
#ifdef GRAN_SERVER
#include <winsock2.h>
#include <ws2tcpip.h>
#endif
#include <windows.h>
#else
#include <unistd.h>
#include <sys/wait.h>
#include <sys/stat.h>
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
typedef struct { size_t used, capacity; Int data[]; } Buffer;
typedef struct { Buffer *buf; Int size; } Ints;
typedef bool Bool;
static F64 rt_asFloat(Int n) { return (F64)n; }
static F64 rt_decimalValue(const char *s) { return strtod(s,NULL); }
static UInt rt_magnitude(Int n) { return n < 0 ? 0-(UInt)n : (UInt)n; }
static Bool rt_finiteLiteral(const char *s, Bool single) {
    char *end;
    F64 value = strtod(s, &end);
    if (end == s || *end || !isfinite(value)) return false;
    return !single || isfinite(rt_f32(value));
}
typedef const char *Str;
typedef struct Entry { Str key, value; struct Entry *next; } Entry;
typedef struct Dict {
    Entry **bucket;
    size_t slots, count;
    Bool shared;
    char *data;
    size_t used, capacity;
} *Table;

static int rt_argc;
static char **rt_argv;
static void rt_shutdown(void);
static void rt_init(int argc, char **argv) {
    rt_argc = argc;
    rt_argv = argv;
#ifdef _WIN32
    // Preserve embedded CRLF in serialized data instead of doubling CR.
    _setmode(_fileno(stdout),_O_BINARY);
#endif
    if (atexit(rt_shutdown)) { fputs("cannot register cleanup\n",stderr); exit(1); }
}
static Str rt_argument(Int n) { return n >= 0 && n < rt_argc ? rt_argv[n] : ""; }
static void rt_printInt(Int x) { printf("%" PRId64 "\n", x); }
static void rt_printUInt(UInt x) { printf("%" PRIu64 "\n", x); }
static void rt_printStr(Str s) { puts(s); }
static void rt_printBool(Bool x) { puts(x ? "true" : "false"); }
static _Thread_local Bool rt_in_worker;
static _Noreturn void rt_fail(Str s) {
    fprintf(stderr,"%s\n",s);
    // Running the main thread's atexit collectors from a failed worker would
    // free buffers still in use by peers.
    if (rt_in_worker) { fflush(stderr); _Exit(1); }
    exit(1);
}
// Every root is an address of a live, typed C local. Only generated code
// collects, never an allocator or a host primitive holding unrooted values.
// The index distinguishes managed buffers from literals and argv strings.
typedef union Block Block;
union Block {
    // Keep the mark bit in the size word. Managed values need pointer,
    // size_t and Int alignment, including the flexible list payload.
    struct {
        Block *next;
        size_t bytes : sizeof(size_t)*CHAR_BIT - 1;
        size_t marked : 1;
    } gc;
    Int alignment;
};
typedef struct { void *slot; void (*trace)(void *); } Root;
static Root *rt_roots;
static size_t rt_depth, rt_reserved;
static Block **rt_heap;
static size_t rt_slots, rt_blocks, rt_bytes_used, rt_threshold = 65536;
static Str rt_cached;
static void rt_shutdown(void) {
    for (size_t i=0; i<rt_slots; i++) {
        Block *b = rt_heap[i];
        while (b) {
            Block *next = b->gc.next;
            free(b);
            b = next;
        }
    }
    free(rt_heap);
    free(rt_roots);
}
static size_t rt_hash(const void *p, size_t slots) {
    uintptr_t x = (uintptr_t)p >> 3;
    return (x ^ (x >> 16)) & (slots - 1);
}
static void rt_resize(size_t slots) {
    if (!slots || slots > SIZE_MAX / sizeof(Block *)) rt_fail("heap too large");
    Block **index = calloc(slots, sizeof(Block *));
    if (!index) rt_fail("out of memory");
    for (size_t i=0; i<rt_slots; i++) {
        Block *b = rt_heap[i];
        while (b) {
            Block *next = b->gc.next;
            size_t h = rt_hash(b+1, slots);
            b->gc.next = index[h];
            index[h] = b;
            b = next;
        }
    }
    free(rt_heap);
    rt_heap = index;
    rt_slots = slots;
}
static void *rt_alloc(size_t n) {
    if (n > SIZE_MAX/2 - sizeof(Block) || rt_bytes_used > SIZE_MAX - sizeof(Block) - n)
        rt_fail("allocation too large");
    if (rt_blocks == rt_slots) rt_resize(rt_slots ? rt_slots*2 : 256);
    size_t bytes = sizeof(Block) + n;
    Block *b = calloc(1, bytes);
    if (!b) rt_fail("out of memory");
    size_t i = rt_hash(b+1, rt_slots);
    b->gc.bytes = bytes;
    b->gc.next = rt_heap[i];
    rt_heap[i] = b;
    rt_blocks++;
    rt_bytes_used += bytes;
    return b+1;
}
static Bool rt_mark(const void *p) {
    if (!p || !rt_slots) return false;
    for (Block *b=rt_heap[rt_hash(p,rt_slots)]; b; b=b->gc.next) {
        if (p != b+1) continue;
        if (b->gc.marked) return false;
        b->gc.marked = true;
        return true;
    }
    return false;
}
static void rt_trace_Str(void *p) { rt_mark(*(Str *)p); }
static void rt_trace_Ints(void *p) { rt_mark(((Ints *)p)->buf); }
static void rt_trace_Table(void *p) {
    Table t = *(Table *)p;
    if (!rt_mark(t)) return;
    rt_mark(t->data);
    rt_mark(t->bucket);
    for (size_t i=0; i<t->slots; i++) {
        for (Entry *e=t->bucket[i]; e; e=e->next) {
            rt_mark(e);
            rt_mark(e->key);
            rt_mark(e->value);
        }
    }
}
static void rt_root(void *slot, void (*trace)(void *)) {
    if (rt_depth == rt_reserved) {
        if (rt_reserved > SIZE_MAX / sizeof(Root) / 2) rt_fail("too many roots");
        size_t n = rt_reserved ? rt_reserved*2 : 64;
        Root *roots = realloc(rt_roots, n*sizeof(Root));
        if (!roots) rt_fail("out of memory");
        rt_roots = roots;
        rt_reserved = n;
    }
    rt_roots[rt_depth++] = (Root){slot,trace};
}
static void (*rt_trace_tasks)(void);
static void rt_sweep(void) {
    if (rt_trace_tasks) rt_trace_tasks();
    rt_cached = NULL; // A recycled address must never hit the byte-length cache.
    for (size_t i=0; i<rt_depth; i++) rt_roots[i].trace(rt_roots[i].slot);
    for (size_t i=0; i<rt_slots; i++) {
        Block **link = &rt_heap[i];
        while (*link) {
            Block *b = *link;
            if (b->gc.marked) {
                b->gc.marked = false;
                link = &b->gc.next;
            } else {
                *link = b->gc.next;
                rt_bytes_used -= b->gc.bytes;
                rt_blocks--;
                free(b);
            }
        }
    }
    size_t slots = rt_slots;
    while (slots > 256 && rt_blocks < slots/8) slots /= 2;
    if (slots != rt_slots) rt_resize(slots);
    size_t slack = rt_bytes_used / 4;
    if (slack < 65536) slack = 65536;
    rt_threshold = rt_bytes_used > SIZE_MAX-slack ? SIZE_MAX : rt_bytes_used+slack;
}
static inline void rt_collect(void) {
#ifdef GRAN_GC_STRESS
    rt_sweep();
#else
    if (rt_bytes_used >= rt_threshold) rt_sweep();
#endif
}
// Check straight-line code too, e.g. a sequence of large file reads.
static size_t rt_checkpoint(void) {
    rt_collect();
    return rt_depth;
}
static Buffer *rt_buffer(size_t capacity) {
    if (capacity > (SIZE_MAX-sizeof(Buffer))/sizeof(Int)) rt_fail("list too large");
    Buffer *buf = rt_alloc(sizeof(Buffer)+capacity*sizeof(Int));
    buf->capacity = capacity;
    return buf;
}
static Ints rt_list(const Int *values, Int n) {
    if (!n) return (Ints){NULL,0};
    if (n < 0 || (UInt)n > SIZE_MAX) rt_fail("list too large");
    Buffer *buf = rt_buffer((size_t)n);
    memcpy(buf->data, values, n*sizeof(Int));
    buf->used = n;
    return (Ints){buf,n};
}
// Non-integer lists share a descriptor. Elements are copied by value and
// the compiler supplies their tracer, including records with managed fields.
typedef struct {
    void *data;
    Int size;
    size_t width;
    void (*trace)(void *);
} Vector;
static void rt_trace_Vector(void *slot) {
    Vector *v=slot;
    if (!rt_mark(v->data) || !v->trace) return;
    for (Int i=0;i<v->size;i++) v->trace((char *)v->data+i*v->width);
}
static Vector rt_vector(const void *data,Int n,size_t width,void (*trace)(void *)) {
    if (n<0 || (UInt)n>SIZE_MAX/width) rt_fail("list too large");
    Vector v={n ? rt_alloc(n*width) : NULL,n,width,trace};
    if (data && n) memcpy(v.data,data,n*width);
    return v;
}
static void *rt_element(Vector v,Int i) {
    if (i<0 || i>=v.size) rt_fail("index out of bounds");
    return (char *)v.data+i*v.width;
}
static Vector rt_extend(Vector v,const void *item) {
    Vector next=rt_vector(NULL,v.size+1,v.width,v.trace);
    if (v.size) memcpy(next.data,v.data,v.size*v.width);
    memcpy(rt_element(next,v.size),item,v.width);
    return next;
}
typedef struct { Int (*call)(Int,const Int *); Int *env; } IntFn;
static void rt_trace_IntFn(void *slot) { rt_mark(((IntFn *)slot)->env); }
static IntFn rt_closure(Int (*call)(Int,const Int *),const Int *captures,size_t size) {
    Int *env=rt_alloc(size);
    memcpy(env,captures,size);
    return (IntFn){call,env};
}
static Int rt_apply(IntFn f,Int x) { return f.call(x,f.env); }
static Int rt_len(Ints xs) { return xs.size; }
static Int rt_index(Ints xs, Int i) {
    if (i<0 || i>=xs.size) rt_fail("index out of bounds");
    return xs.buf->data[i];
}
static Ints rt_append(Ints xs, Int n) {
    // Published prefixes never change. Only the longest version can extend
    // the unused tail. Branching from an older prefix requires a fresh buffer.
    Buffer *buf = xs.buf;
    size_t size = (size_t)xs.size;
    if (!buf || size != buf->used || size == buf->capacity) {
        if (size > (SIZE_MAX-sizeof(Buffer))/sizeof(Int)/2) rt_fail("list too large");
        Buffer *next = rt_buffer(size < 4 ? 8 : size*2);
        if (size) memcpy(next->data,buf->data,size*sizeof(Int));
        buf = next;
    }
    buf->data[size] = n;
    buf->used = size+1;
    return (Ints){buf,xs.size+1};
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
    if (m >= SIZE_MAX-n) rt_fail("text too long");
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
    static Int size;
    if (s != rt_cached) { rt_cached = s; size = (Int)strlen(s); }
    return size;
}
static Int rt_byteAt(Str s, Int i) {
    return i < 0 || i >= rt_bytes(s) ? -1 : (unsigned char)s[i];
}
static Str rt_cut(Str s, Int a, Int b) {
    if (a < 0 || b < a || b > rt_bytes(s) ||
        (s[a] & 0xc0) == 0x80 || (s[b] & 0xc0) == 0x80) rt_fail("invalid byte range");
    if (a == b) return "";
    if (!a && b == rt_bytes(s)) return s;
    char *part = rt_alloc((size_t)(b-a)+1);
    memcpy(part, s+a, (size_t)(b-a));
    return part;
}
static Table rt_dictionary(void) { return rt_alloc(sizeof(struct Dict)); }
static size_t rt_bucket(Str key, size_t slots) {
    uint32_t hash = 5381;
    for (Str c=key; *c; c++) hash = hash*33u + (unsigned char)*c;
    return hash % slots;
}
static void rt_grow(Table t) {
    if (t->slots > SIZE_MAX / sizeof(Entry *) / 2) rt_fail("table too large");
    size_t slots = t->slots ? 2*t->slots : 16;
    Entry **bucket = rt_alloc(slots*sizeof(Entry *));
    for (size_t i=0; i<t->slots; i++) {
        Entry *e = t->bucket[i];
        while (e) {
            Entry *next = e->next;
            size_t h = rt_bucket(e->key,slots);
            e->next = bucket[h];
            bucket[h] = e;
            e = next;
        }
    }
    t->slots = slots;
    t->bucket = bucket;
}
static Entry *rt_entry(Table t, Str key) {
    if (!t->slots) return NULL;
    Entry *e = t->bucket[rt_bucket(key,t->slots)];
    while (e && !rt_eq(e->key,key)) e = e->next;
    return e;
}
static Bool rt_hasKey(Table t, Str key) { return rt_entry(t,key) != NULL; }
static Int rt_compareText(Str a, Str b) {
    int cmp = strcmp(a,b);
    return (cmp > 0) - (cmp < 0);
}
static Str rt_scalarText(Int n) {
    if (n<1 || n>0x10ffff || (n>=0xd800 && n<=0xdfff)) rt_fail("invalid or NUL Unicode scalar");
    unsigned char *s = rt_alloc(5);
    if (n < 128) s[0] = (unsigned char)n;
    else {
        int count = n<2048 ? 2 : n<65536 ? 3 : 4;
        for (int i=count-1; i>0; i--) { s[i] = 128 | (n & 63); n >>= 6; }
        s[0] = (count==2 ? 192 : count==3 ? 224 : 240) | n;
    }
    return (Str)s;
}
static Str rt_lookup(Table t, Str key) {
    Entry *e = rt_entry(t,key);
    return e ? e->value : "";
}
static void rt_put(Table t, Str key, Str value) {
    Entry *e = rt_entry(t,key);
    if (!e) {
        if (t->count == t->slots) rt_grow(t);
        size_t h = rt_bucket(key,t->slots);
        e = rt_alloc(sizeof(Entry));
        e->next = t->bucket[h];
        t->bucket[h] = e;
        e->key = key;
        t->count++;
    }
    e->value = value;
}
static void rt_pushText(Table t, Str value) {
    size_t n = strlen(value);
    if (!n) return;
    if (n >= SIZE_MAX - t->used) rt_fail("text too long");
    size_t required = t->used + n + 1;
    if (t->shared || required > t->capacity) {
        if (required > t->capacity)
            t->capacity = required > SIZE_MAX/2 ? required : 2*required;
        char *buf = rt_alloc(t->capacity);
        if (t->used) memcpy(buf,t->data,t->used);
        t->data = buf;
        t->shared = false;
    }
    memcpy(t->data+t->used,value,n+1);
    t->used += n;
}
// Publish an immutable snapshot. Detach on the next write, even if the
// caller feeds the snapshot back into this same builder.
static Str rt_finish(Table t) {
    t->shared = true;
    return t->data ? t->data : "";
}
static Bool rt_validText(Str text) {
    const unsigned char *s = (const unsigned char *)text;
    while (*s) {
        unsigned c = *s++;
        if (c < 128) continue;
        if (c < 194 || c > 244) return false;
        if ((c == 224 && *s < 160) || (c == 237 && *s >= 160) ||
            (c == 240 && *s < 144) || (c == 244 && *s >= 144)) return false;
        int need = c < 224 ? 1 : c < 240 ? 2 : 3;
        while (need--) if ((*s++ & 192) != 128) return false;
    }
    return true;
}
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
    Bool error = ferror(f);
    if (fclose(f) || error) rt_fail("read failed");
    Str value = rt_finish(t);
    if (!rt_validText(value)) rt_fail(rt_concat("invalid UTF-8 in ",file));
    return value;
}
static Str rt_machineTarget(void) {
#ifdef GRAN_NATIVE_HOST
    return "--native";
#elif defined(_WIN32) && (defined(__x86_64__) || defined(_M_X64))
    return "--windows-x64";
#elif defined(__linux__) && defined(__x86_64__)
    return "--linux-x64";
#else
    return "";
#endif
}
static Bool rt_runtimeFree(void) { return false; }
static Bool rt_independent(void) {
#if defined(GRAN_NATIVE_HOST) || defined(GRAN_STATIC_LINUX) || defined(GRAN_STATIC_WINDOWS)
    return true;
#else
    return false;
#endif
}
#if defined(GRAN_NATIVE_HOST) || defined(GRAN_STATIC_WINDOWS) || defined(GRAN_STATIC_LINUX)
static Str rt_driverRoot(void) {
    char path[4096];
#ifdef _WIN32
    DWORD n=GetModuleFileNameA(NULL,path,sizeof(path));
    if (!n || n>=sizeof(path)) rt_fail("cannot locate compiler, set GRAN_HOME");
    for (DWORD i=0;i<n;i++) if (path[i]=='\\') path[i]='/';
#elif defined(__APPLE__)
    char raw[4096];
    uint32_t capacity=sizeof(raw);
    if (_NSGetExecutablePath(raw,&capacity) || !realpath(raw,path))
        rt_fail("cannot locate compiler, set GRAN_HOME");
#else
    ssize_t n=readlink("/proc/self/exe",path,sizeof(path)-1);
    if (n<=0 || (size_t)n>=sizeof(path)-1) rt_fail("cannot locate compiler, set GRAN_HOME");
    path[n]=0;
#endif
    char *slash=strrchr(path,'/');
    if (!slash) rt_fail("cannot locate compiler, set GRAN_HOME");
    *slash=0;
    // Developer builds live under target/portable. A kit has its
    // compiler at its root. Only infer the former for the build name.
    const char suffix[]="/target/portable";
    size_t len=strlen(path), tail=sizeof(suffix)-1;
    if (len>=tail && !strcmp(path+len-tail,suffix) &&
        (!strcmp(slash+1,"gran-x64") || !strcmp(slash+1,"gran-x64.exe")))
        path[len-tail]=0;
    return rt_concat(path,"");
}
#endif
static Str rt_resource(Str file) {
    Str root = getenv("GRAN_HOME");
#if defined(GRAN_NATIVE_HOST) || defined(GRAN_STATIC_WINDOWS) || defined(GRAN_STATIC_LINUX)
    if (!root || !*root) root=rt_driverRoot();
#endif
    Str s = rt_readText(root ? rt_concat(rt_concat(root,"/"),file) : file);
    if (!strstr(s,"\r\n")) return s;
    char *out = rt_alloc(strlen(s)+1), *p = out;
    for (; *s; s++) if (*s != '\r' || s[1] != '\n') *p++ = *s;
    return out;
}
static void rt_saveBinary(Str file, Ints data) {
    FILE *f = fopen(file,"wbx");
    if (!f) rt_fail(rt_concat("cannot create new output ",file));
    bool ok = true;
    for (Int i=0; i<data.size && ok; ++i) {
        Int b=rt_index(data,i);
        ok = b>=0 && b<=255 && fputc((unsigned char)b,f)!=EOF;
    }
#ifndef _WIN32
    if (ok && fchmod(fileno(f),0700)) ok=false;
#endif
    if (fclose(f) || !ok) { remove(file); rt_fail("binary write failed"); }
}
static unsigned rt_hexDigit(unsigned char ch) {
    if (ch>='0' && ch<='9') return ch-'0';
    if (ch>='a' && ch<='f') return ch-'a'+10;
    return 16;
}
static void rt_saveHex(Str file, Str hex) {
    // Validate before creating the destination. Stream the decoded image
    // instead of allocating a word-sized list for every byte of code.
    size_t len=strlen(hex);
    if (len%2 || strspn(hex,"0123456789abcdef")!=len) rt_fail("invalid binary image");
    FILE *f=fopen(file,"wbx");
    if (!f) rt_fail(rt_concat("cannot create new output ",file));
    unsigned char chunk[8192];
    Bool ok=true;
    for (size_t pos=0;pos<len && ok;) {
        size_t count=(len-pos)/2;
        if (count>sizeof(chunk)) count=sizeof(chunk);
        for (size_t i=0;i<count;i++,pos+=2)
            chunk[i]=(unsigned char)(rt_hexDigit(hex[pos])*16+rt_hexDigit(hex[pos+1]));
        ok=fwrite(chunk,1,count,f)==count;
    }
#ifndef _WIN32
    if (ok && fchmod(fileno(f),0700)) ok=false;
#endif
    if (fclose(f) || !ok) { remove(file); rt_fail("binary write failed"); }
}
static void rt_saveText(Str file, Str text) {
    FILE *f = fopen(file,"wbx");
    if (!f) rt_fail(rt_concat("cannot create new output ",file));
    int result = fputs(text,f);
    if (fclose(f) || result == EOF) { remove(file); rt_fail("write failed"); }
}

static void rt_linkNative(Str dest, Str code);
#ifdef _WIN32
static int rt_launchImage(Str hex, Bool test) {
    char path[MAX_PATH],name[80];
    DWORD n=GetTempPathA(sizeof(path),path);
    if (!n || n>=sizeof(path)) rt_fail("missing temporary directory");
    snprintf(name,sizeof(name),"gran-%lu-%llu",GetCurrentProcessId(),(unsigned long long)GetTickCount64());
    Str dir=rt_concat(path,name);
    if (!CreateDirectoryA(dir,NULL)) rt_fail("cannot create run directory");
    Str out=rt_concat(dir,"\\program.exe");
#ifdef GRAN_NATIVE_HOST
    rt_linkNative(out,hex);
#else
    rt_saveHex(out,hex);
#endif
    Str arg=rt_concat(rt_concat("\"",out),"\"");
    intptr_t status=_spawnl(test ? _P_NOWAIT : _P_WAIT,out,arg,NULL);
    if (test && status!=-1) {
        HANDLE child=(HANDLE)status;
        DWORD code=1;
        if (WaitForSingleObject(child,30000)==WAIT_OBJECT_0) GetExitCodeProcess(child,&code);
        else { TerminateProcess(child,1); WaitForSingleObject(child,5000); }
        CloseHandle(child);
        status=code;
    }
    remove(out);
    RemoveDirectoryA(dir);
    return status<0?1:(int)status;
}
#endif
#ifndef _WIN32
#include <signal.h>
#include <time.h>
static int rt_spawn(char *const args[]) {
    pid_t pid = fork();
    if (pid == 0) { execvp(args[0], args); perror(args[0]); _exit(127); }
    if (pid < 0) rt_fail("cannot start child process");
    int status;
    while (waitpid(pid,&status,0) < 0) if (errno != EINTR) rt_fail("wait failed");
    return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
static int rt_launchImage(Str hex, Bool test) {
#if defined(GRAN_NATIVE_HOST) || (defined(__linux__) && defined(__x86_64__))
    char tmp[]="/tmp/gran-native.XXXXXX";
    if (!mkdtemp(tmp)) rt_fail("cannot create run directory");
    Str file=rt_concat(tmp,"/app");
#ifdef GRAN_NATIVE_HOST
    rt_linkNative(file,hex);
#else
    rt_saveHex(file,hex);
#endif
    char *args[]={(char *)file,NULL};
    int status=1;
    if (!test) status=rt_spawn(args);
    else {
        pid_t pid=fork();
        if (!pid) { execv(file,args); _exit(127); }
        if (pid>0) {
            for (int i=0; ; i++) {
                int code;
                pid_t done=waitpid(pid,&code,WNOHANG);
                if (done==pid) { status=WIFEXITED(code) ? WEXITSTATUS(code) : 1; break; }
                if (done<0 && errno!=EINTR) break;
                if (i>=3000) {
                    kill(pid,SIGKILL);
                    while (waitpid(pid,&code,0)<0 && errno==EINTR) {}
                    break;
                }
                nanosleep(&(struct timespec){0,10000000},NULL);
            }
        }
    }
    remove(file);
    rmdir(tmp);
    return status;
#else
    (void)hex; (void)test;
    rt_fail("running a Linux image requires Linux x86-64");
#endif
}
static void rt_linkNative(Str dest, Str code) {
    char *tmp = (char *)rt_concat(dest,".XXXXXX");
    if (!mkdtemp(tmp)) rt_fail("cannot create build directory");
    Str src = rt_concat(tmp,"/unit.c"), exe = rt_concat(tmp,"/out");
    rt_saveText(src,code);
    char *args[] = {
#ifdef GRAN_NATIVE_HOST
        (char *)rt_concat(rt_driverRoot(),"/backend/zig"),"cc",
#ifdef __linux__
        "-target","aarch64-linux-gnu",
#elif defined(__aarch64__)
        "-target","aarch64-macos",
#else
        "-target","x86_64-macos",
#endif
#else
        getenv("CC") && *getenv("CC") ? getenv("CC") : "cc",
#endif
        "-std=c11","-O2","-o",(char *)exe,(char *)src,
                     "-lm","-pthread",
#ifdef __linux__
                     "-ldl",
#endif
                     NULL};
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
    const char *libs = !strncmp(code,"#define GRAN_SERVER 1\n",22) ? "-lws2_32" : NULL;
    intptr_t status;
    if (!dest) status=_spawnlp(_P_WAIT,"node","node",src,NULL);
    else {
#ifdef GRAN_NATIVE_HOST
        Str cc=rt_concat(rt_driverRoot(),"/backend/zig.exe");
        Str quoted=rt_concat(rt_concat("\"",cc),"\"");
        status=_spawnl(_P_WAIT,cc,quoted,"cc","-target","aarch64-windows-gnu","-std=c11","-O2",
                       "-o",out,src,"-ladvapi32",libs,NULL);
#else
        Str cc=getenv("CC");
        if (!cc || !*cc) cc="gcc";
        status=_spawnlp(_P_WAIT,cc,cc,"-std=c11","-O2","-o",out,src,"-ladvapi32",libs,NULL);
#endif
    }
    if (dest && status == 0 && !MoveFileA(out,dest)) status = 1;
    remove(src); remove(out); RemoveDirectoryA(name);
    if (status) rt_fail("child command failed or output exists");
}
static void rt_linkNative(Str dest, Str code) { rt_windowsBuild(dest,code); }
static void rt_executeJS(Str code) { rt_windowsBuild(NULL,code); }
#endif

static void rt_runImage(Str hex) {
    int status=rt_launchImage(hex,false);
    if (status) exit(status);
}
