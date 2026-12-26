# GRAN performance measurements

See the [current native comparison](native/README.md) for GRAN, Rust and C++ workloads, raw data and reproduction commands.

## Stabilization baseline · 0.4.1 preview

Run `node scripts/measure.mjs /absolute/path/to/gran` at the repository root with Node, Rust and the wasm32-wasip1 target. The [driver](../scripts/measure.mjs) checks target labels and sample counts. The [workload](workload.gran) asserts that each 10,000-iteration split and count loop finds 30,000 occurrences of tea.

| Target | Loop median | Loop p95 | Process median | Process p95 | Bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Native | 11.784 ms | 11.987 ms | 243.94 ms | 274.18 ms | 466,704 |
| WASI | 10.731 ms | 11.113 ms | 314.13 ms | 339.12 ms | 103,393 |

Compiler snapshot c4c2692, Alpine x86-64 under WSL, Rust 1.100.1, Node 26.15.1. Loop statistics discard the first sample and use the next 20. Process statistics use 10 timed runs after one warmup. Each process runs all 21 loops. The process p95 is the slowest observation in this small sample. WASI had a lower inner-loop median and a higher total process median here. The latter includes Node and module initialization. Neither includes compilation. Rerun on the intended host before evaluating a regression.

## Native performance measurements · GRAN 0.4

From an installed native checkout run `gran run benchmarks/measure.gran --release`. The [GRAN benchmark](measure.gran) invokes `gran` on PATH. To supply an absolute compiler path instead, append `-- /path/to/gran`. The command replaces [results.json](results.json) after validating the workload and HTTP results.

Measured 19 December 2026 on x86-64 Alpine Linux under WSL 2 with Rust 1.100.1 and the checkout mounted on a Windows drive.

| Measurement | Samples | Median | 95th percentile |
| --- | ---: | ---: | ---: |
| Launch compiler, translate the site, collect generated Rust | 50 | 10.999 ms | 11.822 ms |
| Split eight fields and count frequencies 10,000 times | 20 | 11.073 ms | 11.194 ms |
| Launch the compiled console word counter and exit | 20 | 4.765 ms | 5.155 ms |
| POST a three-word form and read the HTML response | 300 | 0.275 ms | 0.450 ms |

The HTTP measurement averaged **12,540 requests per second** on loopback with four clients and four native handler workers. Each request opened a fresh connection. The harness checked HTTP status and the returned word count. It excluded 20 warmup requests. The other workloads excluded one warmup. The release console binary was 482,176 bytes.

The compiler measurement includes starting the process, loading library sources and writing output. It excludes Cargo compilation. The [split workload](workload.gran) measures the inner loop with `Instant`. The console benchmark measures wall time with a polling deadline, which can add scheduling overhead. These single-machine observations cannot be compared directly to the earlier Windows WASI measurements. They do not establish a speed advantage over other languages or capacity under production traffic.
