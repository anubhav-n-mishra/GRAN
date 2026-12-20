#include <time.h>
static HttpJob jobs[16];
static Int jobId;
static void jobsShutdown(void) {
    for (int i=0;i<16;i++) if (jobs[i].id) {
        rt_endTransfer(jobs[i].job,2);
        fclose(jobs[i].in);
        fclose(jobs[i].out);
    }
}
static Table rt_hostLaunch(Str method, Str url, Str body, Int seconds) {
    for (int i=0;i<16;i++) if (!jobs[i].id) {
        Table r=rt_startHttp(&jobs[i],method,url,body,seconds);
        if (jobs[i].in) {
            if (!jobId) atexit(jobsShutdown);
            jobs[i].id=++jobId;
            rt_put(r,"id",rt_digits(jobId));
        }
        return r;
    }
    Table r=rt_dictionary();
    rt_put(r,"error","too many HTTP jobs");
    return r;
}
static Table rt_hostJob(Int id, Int mode) {
    for (int i=0;i<16;i++) if (id && jobs[i].id==id) return rt_finishHttp(&jobs[i],(int)mode);
    Table r=rt_dictionary();
    rt_put(r,"error","unknown HTTP job");
    return r;
}
static void rt_hostSleep(Int ms) {
    if (ms<1 || ms>60000) return;
#ifdef _WIN32
    Sleep((DWORD)ms);
#else
    struct timespec t={ms/1000,(ms%1000)*1000000};
    while (nanosleep(&t,&t)<0 && errno==EINTR) {}
#endif
}
