// Workers read immutable captures and write disjoint slots. The dispatcher
// joins them all before returning to a collection point.
#ifdef _WIN32
typedef HANDLE Worker;
#define RUN_WORKER unsigned __stdcall
#else
#include <pthread.h>
typedef pthread_t Worker;
#define RUN_WORKER void *
#endif
typedef struct {
    IntFn fn;
    const Int *input;
    Int *output;
    Int start,end;
} Slice;
static RUN_WORKER mapSlice(void *arg) {
    rt_in_worker=true;
    Slice *s=arg;
    for (Int i=s->start;i<s->end;i++) s->output[i]=rt_apply(s->fn,s->input[i]);
    return 0;
}
static Ints rt_hostParallel(Ints xs,IntFn fn,Int workers) {
    if (workers<1 || workers>32) rt_fail("workers must be 1..32");
    if (!xs.size) return xs;
    if (workers>xs.size) workers=xs.size;
    Worker pool[32];
    Slice parts[32];
    Buffer *out=rt_buffer(xs.size);
    out->used=xs.size;
    int started=0;
    for (int i=0;i<workers;i++) {
        parts[i]=(Slice){fn,xs.buf->data,out->data,i*xs.size/workers,(i+1)*xs.size/workers};
#ifdef _WIN32
        pool[i]=(HANDLE)_beginthreadex(NULL,0,mapSlice,&parts[i],0,NULL);
        if (!pool[i]) break;
#else
        if (pthread_create(&pool[i],NULL,mapSlice,&parts[i])) break;
#endif
        started++;
    }
    for (int i=0;i<started;i++) {
#ifdef _WIN32
        if (WaitForSingleObject(pool[i],INFINITE)!=WAIT_OBJECT_0) rt_fail("worker join failed");
        CloseHandle(pool[i]);
#else
        if (pthread_join(pool[i],NULL)) rt_fail("worker join failed");
#endif
    }
    if (started!=workers) rt_fail("cannot start worker");
    return (Ints){out,xs.size};
}
