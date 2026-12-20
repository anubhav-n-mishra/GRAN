// The same turn order and join semantics as the native dispatcher.
let scheduled=[];
function rt_spawnTask(iterator,wake=0) {
    if (scheduled.length>=1024) rt_fail("too many active tasks");
    const task={iterator,wake,done:false};
    scheduled.push(task);
    return task;
}
function taskClock() { return Math.floor(performance.now()); }
function rt_taskSleep(ms) {
    if (ms<0n || ms>86400000n) rt_fail("task delay must be 0..86400000 ms");
    return rt_spawnTask(null,taskClock()+Number(ms));
}
function rt_taskYield() { return rt_taskSleep(0n); }
function rt_taskReady(task) { return task.done; }
function rt_taskCancel(task) {
    if (task.done) return false;
    task.cancelled=task.done=true;
    task.iterator=task.wait=null;
    return true;
}
function rt_taskCancelled(task) { return !!task.cancelled; }
function rt_dispatch() {
    // Periodically return control to Node to drain stdout and worker exits.
    for (let turn=0;scheduled.length;turn++) {
        if (turn===64) { setImmediate(rt_dispatch); return; }
        const now=taskClock(), count=scheduled.length;
        let delay=Infinity, ran=false;
        for (let i=0;i<count;i++) {
            const task=scheduled[i];
            if (task.done) { ran=true; continue; }
            if (task.wait && !task.wait.done) continue;
            if (task.wake>now) { delay=Math.min(delay,task.wake-now); continue; }
            ran=true;
            const step=task.iterator?.next(task.wait?.value);
            if (!step || step.done) {
                task.value=step?.value;
                task.iterator=task.wait=null;
                task.done=true;
            } else task.wait=step.value;
        }
        scheduled=scheduled.filter(task=>!task.done);
        if (!ran) {
            if (!Number.isFinite(delay)) rt_fail("task dependency cycle");
            setTimeout(rt_dispatch,delay);
            return;
        }
    }
}
