"""Windows x64. Run from the repository root with a trusted GRAN compiler."""
import ctypes as ct
import hashlib
import json
import os
import platform
from pathlib import Path
from statistics import median
import subprocess as sp
import sys
import tempfile
import time
import winreg

if ct.sizeof(ct.c_void_p) != 8:
    raise RuntimeError("use x64 Python")
kernel = ct.WinDLL("kernel32", use_last_error=True)
kernel.CreateJobObjectW.restype = ct.c_void_p
kernel.AssignProcessToJobObject.argtypes = [ct.c_void_p, ct.c_void_p]
kernel.QueryInformationJobObject.argtypes = [ct.c_void_p, ct.c_int, ct.c_void_p, ct.c_uint, ct.c_void_p]
kernel.CloseHandle.argtypes = [ct.c_void_p]


def measure(args, expected=None):
    # Windows x64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, PeakJobMemoryUsed.
    # Job counters retain the peak after exit, including compiler children.
    job = kernel.CreateJobObjectW(None, None)
    if not job:
        raise ct.WinError(ct.get_last_error())
    try:
        start = time.perf_counter_ns()
        with sp.Popen(args, stdout=sp.PIPE) as p:
            if not kernel.AssignProcessToJobObject(job, int(p._handle)):
                raise ct.WinError(ct.get_last_error())
            out, _ = p.communicate(timeout=120)
            elapsed = (time.perf_counter_ns() - start) / 1e6
            if p.returncode:
                raise RuntimeError((args, p.returncode, out))
            if expected is not None and out.strip() != str(expected).encode():
                raise AssertionError((args, out, expected))
            info = (ct.c_uint64 * 18)()
            if not kernel.QueryInformationJobObject(job, 9, info, ct.sizeof(info), None):
                raise ct.WinError(ct.get_last_error())
            if not info[17]:
                raise RuntimeError("missing peak job commit")
            return [round(elapsed, 3), round(info[17]/1048576, 3)]
    finally:
        kernel.CloseHandle(job)


def cases(folder):
    modulus = 2147483647
    seed = 17
    xs = []
    for _ in range(150000):
        seed = seed*48271 % modulus
        xs.append(seed)
    checksum = sum(i*x for i, x in enumerate(sorted(xs), 1)) % modulus
    total = 0
    path = folder / "sales.csv"
    with path.open("wb") as f:
        for i in range(500000):
            price, qty = (i*7919 % 100000)+1, (i % 19)+1
            total += price*qty
            f.write(f"{price},{qty}\n".encode())
    return {"compute": ("10000000", 17*pow(48271, 10000000, modulus) % modulus),
            "sales": (str(path), total), "sort": ("150000", checksum)}


def version(*args):
    return sp.check_output(args, text=True).splitlines()[0]


gran = Path(sys.argv[1]).resolve()
src = Path(__file__).resolve().parent
with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as key:
    cpu = winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
results = dict(cpu=cpu, os=platform.platform(), python=platform.python_version(),
               compiler_sha256=hashlib.sha256(gran.read_bytes()).hexdigest(),
               versions={"GRAN": version(gran, "--version"), "Rust": version("rustc", "-V"),
                         "C++": version("g++", "--version")}, units=["ms", "peak job commit MiB"])
with tempfile.TemporaryDirectory(dir="target") as tmp:
    base = Path(tmp).resolve()
    commands = {
        "GRAN": [gran, "build", "--standalone", src/"app.gran"],
        "Rust": ["rustc", "--target", "x86_64-pc-windows-gnu", "-C", "opt-level=3",
                 "-C", "strip=symbols", src/"app.rs"],
        "C++": ["g++", "-std=c++17", "-O3", "-static", "-s", src/"app.cpp"]}
    library = "--library-sort" in sys.argv[2:]
    if library:
        commands["Rust"].extend(["--cfg", "library_sort"])
        commands["C++"].append("-DLIBRARY_SORT")
    results["sort_mode"] = "stable library copies" if library else "original applications"
    workloads = cases(base)
    results["expected"] = {k:v for k, (_, v) in workloads.items()}
    results["bytes"] = {}
    binaries = {}
    for task in ["build", *workloads]:
        samples = {k:[] for k in commands}
        names = list(commands)
        for i in range(8):
            order = names[i%3:]+names[:i%3]
            for lang in order:
                if task == "build":
                    binary = base/f"{lang}{i}.exe"
                    pair = measure([*commands[lang], "-o", binary])
                    binaries[lang] = binary
                    results["bytes"][lang] = binary.stat().st_size
                else:
                    arg, expected = workloads[task]
                    pair = measure([binaries[lang], task, arg], expected)
                if i:
                    samples[lang].append(pair)
        results[task] = samples
        for lang, data in samples.items():
            print(task, lang, [median(col) for col in zip(*data)], flush=True)
    report = "library-results.json" if library else "native-results.json"
    (base.parent/report).write_text(json.dumps(results, indent=2)+"\n", encoding="utf8")
