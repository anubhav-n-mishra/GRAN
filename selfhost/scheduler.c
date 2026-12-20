// Cooperative, single-threaded scheduler. Only a suspension or completion
// returns control to the dispatcher. A turn visits each current task once.
#include <time.h>
typedef struct GranTask *Future;
struct GranTask {
    void (*step)(Future);
    void (*traceFrame)(void *), (*traceValue)(void *);
    void *frame, *value;
    Future wait;
    Int wake;
    unsigned pc;
    Bool done,cancelled;
};
enum { TASK_LIMIT=1024 };
static Future scheduled[TASK_LIMIT];
static size_t activeTasks;

static void rt_trace_Future(void *slot) {
    Future task=*(Future *)slot;
    if (!rt_mark(task)) return;
    if (rt_mark(task->frame)) task->traceFrame(task->frame);
    if (rt_mark(task->value) && task->traceValue) task->traceValue(task->value);
    // Unfinished dependencies are themselves scheduler roots.
    if (task->wait && task->wait->done) rt_trace_Future(&task->wait);
}
static void traceSchedule(void) {
    for (size_t i=0;i<activeTasks;i++) rt_trace_Future(&scheduled[i]);
}
static Int taskClock(void) {
#ifdef _WIN32
    return (Int)GetTickCount64();
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC,&t);
    return (Int)t.tv_sec*1000+t.tv_nsec/1000000;
#endif
}
static Future rt_spawnTask(void (*step)(Future), size_t frame, void (*trace)(void *),
                           size_t size, void (*result)(void *)) {
    if (activeTasks==TASK_LIMIT) rt_fail("too many active tasks");
    Future task=rt_alloc(sizeof(*task));
    task->step=step;
    if (frame) task->frame=rt_alloc(frame);
    task->traceFrame=trace;
    if (size) task->value=rt_alloc(size);
    task->traceValue=result;
    scheduled[activeTasks++]=task;
    rt_trace_tasks=traceSchedule;
    return task;
}
static Future rt_taskSleep(Int ms) {
    if (ms<0 || ms>86400000) rt_fail("task delay must be 0..86400000 ms");
    Future task=rt_spawnTask(NULL,0,NULL,0,NULL);
    task->wake=taskClock()+ms;
    return task;
}
static Future rt_taskYield(void) { return rt_taskSleep(0); }
static Bool rt_taskReady(Future task) { return task->done; }
static void rt_complete(Future task) {
    task->done=true;
    task->frame=NULL;
    task->wait=NULL;
}
static Bool rt_taskCancel(Future task) {
    if (task->done) return false;
    task->cancelled=true;
    rt_complete(task);
    return true;
}
static Bool rt_taskCancelled(Future task) { return task->cancelled; }
static void rt_dispatch(void) {
    while (activeTasks) {
        Int now=taskClock(), delay=86400001;
        Bool ran=false;
        size_t count=activeTasks;
        for (size_t i=0;i<count;i++) {
            Future task=scheduled[i];
            if (task->done) { ran=true; continue; }
            if (task->wait && !task->wait->done) continue;
            if (task->wake>now) {
                if (task->wake-now<delay) delay=task->wake-now;
                continue;
            }
            ran=true;
            if (task->step) task->step(task);
            else rt_complete(task);
        }
        size_t n=0;
        for (size_t i=0;i<activeTasks;i++)
            if (!scheduled[i]->done) scheduled[n++]=scheduled[i];
        activeTasks=n;
        rt_collect();
        if (!ran) {
            if (delay>86400000) rt_fail("task dependency cycle");
            fflush(stdout);
#ifdef _WIN32
            Sleep((DWORD)delay);
#else
            struct timespec pause={delay/1000,delay%1000*1000000};
            while (nanosleep(&pause,&pause)<0 && errno==EINTR) {}
#endif
        }
    }
}
