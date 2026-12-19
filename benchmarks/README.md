# Native performance measurements · GRAN 0.4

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
