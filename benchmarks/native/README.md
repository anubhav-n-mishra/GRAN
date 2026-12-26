# Native application comparison

This run compares one small command-line program implemented in [GRAN](app.gran), [Rust](app.rs) and [C++](app.cpp). All three programs produced the same three answers on every timed and warm-up run. The application builds once and selects a workload by command-line argument.

## Results on Windows x64

Each cell shows median wall time in milliseconds and median peak committed memory in MiB. Lower is better for both. The [raw measurements](windows-x64.json) include all seven measured pairs per cell and the compiler digest.

| Work | GRAN | Rust | C++ |
| --- | ---: | ---: | ---: |
| Build and link | 424.13 / 83.14 | 447.33 / 129.16 | 726.32 / 77.27 |
| Integer recurrence | 518.10 / 16.51 | 37.17 / 0.84 | 61.36 / 0.88 |
| Sales file aggregation | 138.15 / 32.48 | 13.26 / 4.78 | 14.28 / 4.93 |
| Merge sort and checksum | 446.94 / 32.23 | 48.24 / 8.36 | 55.97 / 9.61 |

| Executable | GRAN | Rust | C++ |
| --- | ---: | ---: | ---: |
| Bytes on disk | 127,488 | 880,640 | 1,072,640 |

GRAN had the smallest executable. Its median build was about 5% shorter than Rust’s, with overlapping ranges of 373–457 ms and 432–481 ms. C++ took 710–927 ms to build. Rust was fastest and used the least peak committed memory for all three runtime workloads. GRAN took approximately 9–14 times as long as Rust and 8–10 times as long as C++ on these inputs. The sort varied most for GRAN, from 415 to 719 ms. Candidate optimization targets are arithmetic code generation, byte traversal and allocation during list growth. Profiling is needed to attribute the differences.

## Workload definitions

* **Compute** starts at 17 and iterates `x = x * 48271 % 2147483647` ten million times. The independent reference uses modular exponentiation. Expected output is `151227966`.
* **Sales** reads a generated file of 500,000 decimal price and quantity pairs and sums their products in signed 64-bit integers. Expected output is `250005354300`. This is a fixed two-column ASCII format with LF endings. It excludes quoting, headers and malformed rows. GRAN reads validated text while Rust and C++ read bytes.
* **Sort** generates 150,000 values from the same recurrence, recursively merge-sorts them with separate growing output lists and computes an order-sensitive weighted checksum. The reference uses Python’s built-in sort. Expected output is `1840480527`.

## Reproduction

Run from the repository root in 64-bit Windows Python with the Rust GNU target and MinGW-w64 GCC on PATH. Supply a trusted local full compiler. The harness writes `target/native-results.json` and uses a temporary directory under `target`.

~~~powershell
python benchmarks/native/measure.py target/freestanding/gran.exe
~~~

The test machine used an Intel Core i7-11800H, Windows 11 build 26300, x64 Python 3.14.7. GRAN 0.1.0-beta.4-dev used `build --standalone`. Rust 1.100.1 used `rustc --target x86_64-pc-windows-gnu -C opt-level=3 -C strip=symbols`. GCC 16.1.0 used `g++ -std=c++17 -O3 -static -s`. The local MSVC installation lacked Windows SDK link libraries, so Rust used its GNU target. The timings include the compiler driver and linker, without Cargo, a build system or an incremental project cache.

[The harness](measure.py) rotates language order, discards one warm-up and records seven fresh processes per case. Each build writes a new output. Runtime trials reuse the last build. Timing includes launch, job assignment, work, output and exit. Input generation and reference calculations are outside the timer. Memory uses the Windows job peak commit counter including child processes after assignment. This can miss very early allocations and differs from resident memory. Each process runs with normal system protections. No cache flushing, CPU pinning or power controls were applied.

These are single-machine observations. Overflow checks, runtime libraries, compiler optimizations, text validation and allocation strategies differ. The programs stay within range on the measured inputs. Results cannot predict network latency, GUI responsiveness, database throughput or performance on another system. Repeat on the same machine before drawing conclusions about regressions.
