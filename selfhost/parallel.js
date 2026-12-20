// The Node fallback keeps the ordered map semantics without parallel execution.
function rt_hostParallel(xs,fn,workers) {
    if (workers<1n || workers>32n) rt_fail("workers must be 1..32");
    return xs.map(fn);
}
