# Native application comparison

This run compares one small command-line program implemented in [GRAN](app.gran), [Rust](app.rs) and [C++](app.cpp). All three programs produced the same three answers on every timed and warm-up run. The application builds once and selects a workload by command-line argument.

## Results on Windows x64

Each timing cell gives **median milliseconds / median peak committed MiB** across seven fresh processes. Lower is better. The measurements used the beta.4-dev binary identified in the samples before the testing version bump. The library comparison is the primary result because all three implementations preserve the input and call their own stable sorting library on a copy. The underlying algorithms differ.

### Stable library sorts

| Work | GRAN | Rust | C++ |
| --- | ---: | ---: | ---: |
| Build and link | 192.60 / 17.574 | 616.78 / 130.660 | 1060.89 / 89.086 |
| 10 million integer steps | 36.48 / 0.555 | 38.87 / 0.828 | 63.78 / 0.879 |
| Aggregate 500,000 rows | 17.95 / 4.625 | 13.98 / 4.766 | 14.31 / 4.918 |
| Sort 150,000 integers and checksum | 17.99 / 5.457 | 13.38 / 6.086 | 20.41 / 5.617 |
| Executable bytes | 102,400 | 885,248 | 1,079,808 |

[Library run samples](windows-x64-library.json) include the compiler digest. GRAN uses `lists::sorted`, Rust uses `to_vec` and `sort`, and C++ uses a vector copy and `std::stable_sort`. The compiler and runtime changes are described in [native internals](../../docs/internals/freestanding.md#memory-and-safe-points).

### Original application comparison

| Work | GRAN | Rust | C++ |
| --- | ---: | ---: | ---: |
| Build and link | 199.25 / 17.574 | 485.40 / 129.023 | 775.01 / 77.227 |
| 10 million integer steps | 36.37 / 0.555 | 38.51 / 0.828 | 64.51 / 0.875 |
| Aggregate 500,000 rows | 18.10 / 4.625 | 14.05 / 4.773 | 14.37 / 4.914 |
| Sort 150,000 integers and checksum | 17.93 / 5.457 | 49.76 / 8.840 | 58.62 / 9.590 |
| Executable bytes | 102,400 | 880,640 | 1,072,640 |

[Original workload samples](windows-x64-optimized.json) use the same inputs and original source behavior as the [earlier baseline](windows-x64.json). Rust and C++ still recursively merge into growing vectors. GRAN calls the same `lists::sorted` API as before, whose implementation has changed. This comparison includes the algorithm change. Use the library run above to compare normal library usage.

| GRAN workload | Earlier ms / MiB | Current ms / MiB |
| --- | ---: | ---: |
| Build | 424.13 / 83.137 | 199.25 / 17.574 |
| Compute | 518.10 / 16.508 | 36.37 / 0.555 |
| Sales | 138.15 / 32.477 | 18.10 / 4.625 |
| Sort | 446.94 / 32.227 | 17.93 / 5.457 |

## Workload definitions

* **Compute** starts at 17 and iterates `x = x * 48271 % 2147483647` ten million times. The independent reference uses modular exponentiation. Expected output is `151227966`.
* **Sales** reads a generated file of 500,000 decimal price and quantity pairs and sums their products in signed 64-bit integers. Expected output is `250005354300`. This is a fixed two-column ASCII format with LF endings. It excludes quoting, headers and malformed rows. GRAN reads validated text while Rust and C++ read bytes.
* **Sort** generates 150,000 values from the same recurrence, sorts a copy and computes an order-sensitive weighted checksum. The reference uses Python’s built-in sort. Expected output is `1840480527`.

## Explore the recorded runs

Run `node benchmarks/native/explorer.mjs` from the repository root. Open `GRAN-benchmarks.html` locally and choose a comparison, workload and metric. Expand the samples to inspect variation. This view embeds the three checked-in reports and needs no network connection. To generate new data, follow the measurements below.

## Reproduction

Run from the repository root in 64-bit Windows Python with the Rust GNU target and MinGW-w64 GCC on PATH. Supply a trusted local full compiler. The harness writes `target/native-results.json` or `target/library-results.json` and uses a temporary directory under `target`.

~~~powershell
python benchmarks/native/measure.py target/freestanding/gran.exe
python benchmarks/native/measure.py target/freestanding/gran.exe --library-sort
~~~

The test machine used an Intel Core i7-11800H, Windows 11 build 26300, x64 Python 3.14.7. GRAN 0.1.0-beta.4-dev used `build --standalone`. Rust 1.100.1 used `rustc --target x86_64-pc-windows-gnu -C opt-level=3 -C strip=symbols`. GCC 16.1.0 used `g++ -std=c++17 -O3 -static -s`. The library variant adds `--cfg library_sort` for Rust and `-DLIBRARY_SORT` for C++. The local MSVC installation lacked Windows SDK link libraries, so Rust used its GNU target. The timings include the compiler driver and linker, without Cargo, a build system or an incremental project cache.

[The harness](measure.py) rotates language order, discards one warm-up and records seven fresh processes per case. Each build writes a new output. Runtime trials reuse the last build. Timing includes launch, job assignment, work, output and exit. Input generation and reference calculations are outside the timer. Memory uses the Windows job peak commit counter including child processes after assignment. This can miss very early allocations and differs from resident memory. Each process runs with normal system protections. No cache flushing, CPU pinning or power controls were applied.

These are single-machine observations. Overflow checks, runtime libraries, compiler optimizations, text validation and allocation strategies differ. The programs stay within range on the measured inputs. Results cannot predict network latency, GUI responsiveness, database throughput or performance on another system. Repeat on the same machine before drawing conclusions about regressions.
