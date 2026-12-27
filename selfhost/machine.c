// Runtime ABI for the SysV AMD64 backend. Compile once, link with GRAN
// assembly. Traced objects are never exposed as untyped integer roots.
#ifdef _WIN32
#define GRAN_SERVER 1
#define GRAN_ABI __attribute__((sysv_abi))
#else
#define GRAN_STATIC_LINUX 1
#define GRAN_ABI
#endif
#include "runtime.c"
#include "io.c"
#include "streams.c"
#include "network.c"
#include "download.c"
#include "server.c"
#include "channels.c"
#include "redis.c"
#include "scheduler.c"
#include "parallel.c"
#if defined(GRAN_STATIC_SQLITE) || defined(_WIN32)
#include "sqlite.c"
#endif

typedef uintptr_t Word;
typedef struct { Ints values; char tag; } Seq;
typedef struct { Str tags; Word fields[]; } Record;
static void trace_slot(void *p, char tag) {
    void *obj;
    memcpy(&obj,p,sizeof obj);
    if (!obj) return;
    if (tag=='s') rt_mark(obj);
    if (tag=='f') { Future job=obj; rt_trace_Future(&job); }
    if (tag=='t') {
        Table table=obj;
        rt_trace_Table(&table);
    }
    if (tag=='l' && rt_mark(obj)) {
        Seq *xs=obj;
        rt_trace_Ints(&xs->values);
        if (xs->tag!='i') for (Int i=0;i<xs->values.size;i++)
            trace_slot(&xs->values.buf->data[i],xs->tag);
    }
    if (tag=='r' && rt_mark(obj)) {
        Record *r=obj;
        for (size_t i=0;r->tags[i];i++) trace_slot(&r->fields[i],r->tags[i]);
    }
}
static void task_root(void *p) { trace_slot(p,'f'); }
static void text_root(void *p) { trace_slot(p,'s'); }
static void table_root(void *p) { trace_slot(p,'t'); }
static void list_root(void *p) { trace_slot(p,'l'); }
static void record_root(void *p) { trace_slot(p,'r'); }

size_t gran_enter(Word *bp, Str tags, size_t args) {
    size_t saved=rt_depth;
    for (size_t i=0;tags[i];i++) {
        Word *slot=bp-2-i;
        if (i>=args) *slot=0;
        switch (tags[i]) {
            case 'f': rt_root(slot,task_root); break;
            case 's': rt_root(slot,text_root); break;
            case 't': rt_root(slot,table_root); break;
            case 'l': rt_root(slot,list_root); break;
            case 'r': rt_root(slot,record_root); break;
            case 'i': break;
            default: rt_fail("invalid frame descriptor");
        }
    }
    rt_collect();
    return saved;
}
void gran_leave(size_t saved) { rt_depth=saved; }
void gran_collect(void) { rt_collect(); }
Record *gran_record(Str tags) {
    Record *r=rt_alloc(sizeof(Record)+strlen(tags)*sizeof(Word));
    r->tags=tags;
    return r;
}
Bool gran_not(Bool x) { return !x; }
static Seq *box(Ints xs,char tag) { Seq *r=rt_alloc(sizeof(Seq)); *r=(Seq){xs,tag}; return r; }
Seq *gran_empty(Int tag) { return box(rt_list(NULL,0),(char)tag); }
Seq *gran_append(Seq *xs, Int x) { return box(rt_append(xs->values,x),xs->tag); }
Int gran_index(Seq *xs, Int i) { return rt_index(xs->values,i); }
Int gran_len(Seq *xs) { return rt_len(xs->values); }
void gran_saveBinary(Str file, Seq *xs) { rt_saveBinary(file,xs->values); }
Seq *gran_hostReadBytes(Table status,Str file) { return box(rt_hostReadBytes(status,file),'i'); }
Str gran_hostWriteBytes(Str file,Seq *xs,Bool append) { return rt_hostWriteBytes(file,xs->values,append); }
Str gran_boolText(Bool flag) { return flag?"true":"false"; }

Record *gran_wrap(Word value,Int tag,Bool present) {
    Str tags=tag=='t'?"it":tag=='s'?"is":tag=='r'?"ir":tag=='l'?"il":tag=='f'?"if":"ii";
    Record *v=gran_record(tags);
    v->fields[0]=present;
    v->fields[1]=value;
    return v;
}
Bool gran_present(Record *v) { return v->fields[0]!=0; }
Word gran_value(Record *v) { return v->fields[1]; }
Record *gran_closure(Word function,Seq *captures) {
    Record *v=gran_record("il");
    v->fields[0]=function;
    v->fields[1]=(Word)captures;
    return v;
}
Int gran_apply(Record *v,Int arg) {
    typedef Int (GRAN_ABI *Callback)(Int,Seq *);
    Callback callback=(Callback)v->fields[0];
    return callback(arg,(Seq *)v->fields[1]);
}

// Keep all argument registers in the integer ABI. Narrow to binary32 after
// each F32 operation, storing its exact double representation in a word.
static Word bits(F64 value) { Word n; memcpy(&n,&value,8); return n; }
static F64 real(Word n) { F64 v; memcpy(&v,&n,8); return v; }
Word gran_asFloat(Int n) { return bits(rt_asFloat(n)); }
Word gran_decimalValue(Str s) { return bits(rt_decimalValue(s)); }
Word gran_single(Str s) { return bits((F32)rt_decimalValue(s)); }
Word gran_fneg(Word n) { return bits(-real(n)); }
void gran_printF32(Word n) { rt_printF32((F32)real(n)); }
void gran_printF64(Word n) { rt_printF64(real(n)); }
Word gran_floatOp(Word left,Word right,Str op,Bool single) {
    F64 a=real(left),b=real(right),result;
    if (rt_eq(op,"==")) return a==b;
    if (rt_eq(op,"!=")) return a!=b;
    if (rt_eq(op,"<")) return a<b;
    if (rt_eq(op,"<=")) return a<=b;
    if (rt_eq(op,">")) return a>b;
    if (rt_eq(op,">=")) return a>=b;
    if (rt_eq(op,"+")) result=a+b;
    else if (rt_eq(op,"-")) result=a-b;
    else if (rt_eq(op,"*")) result=a*b;
    else if (rt_eq(op,"/")) result=a/b;
    else rt_fail("invalid floating operator");
    return bits(single?(F32)result:result);
}

// Export the same scalar and host primitives used by the C backend.
#define EXPORT(n) extern __typeof__(rt_##n) gran_##n __attribute__((alias("rt_" #n)))
EXPORT(add); EXPORT(sub); EXPORT(mul); EXPORT(div); EXPORT(rem); EXPORT(neg);
#define OPS(T) EXPORT(T##_add); EXPORT(T##_sub); EXPORT(T##_mul); EXPORT(T##_div); EXPORT(T##_rem)
OPS(Byte); OPS(UInt);
EXPORT(eq); EXPORT(fail); EXPORT(printInt); EXPORT(printUInt); EXPORT(printStr);
EXPORT(printBool); EXPORT(argument); EXPORT(integerLiteral); EXPORT(finiteLiteral);
EXPORT(digits); EXPORT(number); EXPORT(bytes); EXPORT(byteAt); EXPORT(cut);
EXPORT(concat); EXPORT(dictionary); EXPORT(put); EXPORT(lookup); EXPORT(hasKey);
EXPORT(pushText); EXPORT(finish); EXPORT(magnitude); EXPORT(scalarText); EXPORT(compareText);
EXPORT(independent); EXPORT(machineTarget); EXPORT(runImage);
EXPORT(saveHex); EXPORT(saveText); EXPORT(resource); EXPORT(readText); EXPORT(linkNative); EXPORT(executeJS);
EXPORT(hostRead); EXPORT(hostWrite); EXPORT(hostError); EXPORT(hostArgc); EXPORT(hostEntries);
EXPORT(hostKind); EXPORT(hostMkdir); EXPORT(hostEnter); EXPORT(hostReal); EXPORT(hostSha256); EXPORT(hostPageHash); EXPORT(hostReplace); EXPORT(hostReadSmall); EXPORT(hostRunTest); EXPORT(hostFetch);

EXPORT(hostExchange); EXPORT(hostRedis); EXPORT(hostHttp);
EXPORT(hostStream); EXPORT(hostListen); EXPORT(hostPoll); EXPORT(hostReply);
EXPORT(hostChannel); EXPORT(hostStop); EXPORT(hostLaunch); EXPORT(hostJob);
EXPORT(hostSleep); EXPORT(hostDownload);
EXPORT(taskSleep); EXPORT(taskReady); EXPORT(taskYield); EXPORT(taskCancel); EXPORT(taskCancelled);
#if defined(GRAN_STATIC_SQLITE) || defined(_WIN32)
EXPORT(hostDatabase);
#endif
Seq *gran_hostChunk(Table status,Int id,Int size) { return box(rt_hostChunk(status,id,size),'i'); }
Str gran_hostSend(Int id,Seq *data) { return rt_hostSend(id,data->values); }
Seq *gran_hostReceive(Table status,Int id,Bool cancel) { return box(rt_hostReceive(status,id,cancel),'i'); }
static Int parallel_call(Int x,const Int *env) { return gran_apply((Record *)env,x); }
Seq *gran_hostParallel(Seq *input,Record *fn,Int n) {
    return box(rt_hostParallel(input->values,(IntFn){parallel_call,(Int *)fn},n),'i');
}

// Cooperative tasks save only typed frame slots. No stack pointers survive
// a yield. A task always resumes in a fresh invocation of its step function.
typedef void (GRAN_ABI *Step)(Future);
typedef struct { Str tags; Word continuation; Step step; Word slots[]; } Saved;
static void resume_task(Future f) { ((Saved *)f->frame)->step(f); }
typedef struct { char tag; Word value; } Answer;
static Future current;
static void trace_saved(void *ptr) {
    Saved *f=ptr;
    for (size_t i=0;f->tags[i];i++) trace_slot(&f->slots[i],f->tags[i]);
}
static void trace_answer(void *ptr) {
    Answer *a=ptr;
    trace_slot(&a->value,a->tag);
}
Future gran_spawn(Word *bp,Str tags,size_t count,Step step,Int tag) {
    Future f=rt_spawnTask(resume_task,sizeof(Saved)+strlen(tags)*sizeof(Word),trace_saved,sizeof(Answer),trace_answer);
    Saved *s=f->frame;
    s->tags=tags;
    s->step=step;
    for (size_t i=0;i<count;i++) s->slots[i]=bp[-2-(Int)i];
    ((Answer *)f->value)->tag=(char)tag;
    return f;
}
Word gran_resume(Future job,Word *bp) {
    current=job;
    Saved *s=job->frame;
    size_t count=strlen(s->tags);
    for (size_t i=0;i<count;i++) bp[-2-(Int)i]=s->slots[i];
    bp[-1]=gran_enter(bp,s->tags,count);
    return s->continuation;
}
void gran_pause(Future dep,Word resume,Word *bp) {
    Saved *s=current->frame;
    for (size_t i=0;s->tags[i];i++) s->slots[i]=bp[-2-(Int)i];
    s->continuation=resume;
    current->wait=dep;
    current=NULL;
}
Word gran_answer(void) {
    Answer *a=current->wait->value;
    current->wait=NULL;
    return a?a->value:0;
}
void gran_finishTask(Word result) {
    ((Answer *)current->value)->value=result;
    rt_complete(current);
    current=NULL;
}

extern void GRAN_ABI g_main(void);
int main(int argc,char **argv) {
    rt_init(argc,argv);
    g_main();
    rt_dispatch();
    return 0;
}
