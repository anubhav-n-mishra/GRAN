# Experimental WebAssembly target

This source checkout can build a single GRAN solution directly to WebAssembly. It can also build a browser compiler that accepts GRAN and returns a second WebAssembly module. The released 1.0.0.0-testing installers predate this experiment.

## Try it

From the repository root with Node 24, choose a fresh output filename. On Windows use `gran.cmd` in place of `sh gran.sh`.

```sh
node scripts/wasm.mjs
sh gran.sh check --wasm examples/wasm.gran
sh gran.sh build --wasm examples/wasm.gran -o target/demo.wasm
node tests/wasm.mjs
```

Use `--wasm` with `build` or `check` only. `gran run --wasm` exits with status 1 before reading the program. Use the worker host below for untrusted source. Combining `--wasm` with a desktop or JS target, `--embed`, `--fullstack`, `--freestanding` or `--standalone` is an error. Unsupported type annotations are rejected even on unused fields and parameters.

The [example](../examples/wasm.gran) uses recursion, a loop and an integer list to find a greatest common divisor. Run the trusted prebuilt example with Node from the repo root.

```sh
node --input-type=module -e 'import {readFileSync} from "node:fs"; import {run} from "./wasm/runtime.mjs"; console.log(run(await WebAssembly.compile(readFileSync("target/demo.wasm"))))'
```

A native compiler rebuilt from this checkout accepts the same build flag. To verify the browser compiler with that producer, set `GRAN_DRIVER` to its absolute path before running the build script. The launcher defaults to the checked JS seed. The [build script](../scripts/wasm.mjs) assembles a single GRAN entry, inlines compiler modules, omits desktop CLI and linker dependencies, and replaces unavailable resource reads with errors. Update that assembly when moving source boundaries. Both build paths use GRAN's own emitter.

## Browser and AlgoTrail integration

Keep the existing JS runner available during evaluation. Copy the four assets listed in the generated `target/wasm/manifest.json` together, verify their SHA-256 digests against the trusted build and serve the directory as static files. Use the application/wasm MIME type, module workers and a policy that permits WebAssembly compilation. Inside a browser module, compile the trusted compiler once.

```js
import {solve} from "./wasm/index.mjs";
const compiler = await WebAssembly.compileStreaming(fetch("./wasm/compiler.wasm"));
const result = await solve(compiler, "print(number(argument(1)) * 2);", {
    args: ["21"], timeout: 2000
});
console.log(result.stdout); // "42\n"
```

Each call starts a fresh worker and returns stdout, the emitted Uint8Array in `bytes`, and three millisecond durations. `emitMs` covers compiler instantiation, frontend, emission, hex decoding and validation. `validateAndCompileMs` measures the engine's WebAssembly.compile call. `runMs` includes solution instantiation. Measure end-to-end latency separately for startup and message transfer. Worker failures reject the promise. Display errors and stdout as plain text. The first argument is index one. Missing arguments return an empty string. There is no stdin or judge protocol in this milestone.

Use `solve` for untrusted source. Treat the compiler and host files as trusted code. Never accept arbitrary modules or invoke the synchronous runtime on a UI thread for user programs. The worker has a default two-second deadline, a 64 KiB UTF-8 source cap, up to 256 arguments totaling 65,536 UTF-16 units, and a 64 KiB stdout cap. The host charges cumulative allocation estimates of 128 MiB for compilation and 8 MiB for execution, with no handle reclamation until the instance is discarded. These counters do not bound total process memory or guarantee a particular number of steps. Keep server-side judging isolated separately.

## Contract and limits

The [frontend](../selfhost/compiler.gran) resolves and checks types before each operation. The [emitter](../selfhost/wasm.gran) maps typed slots to i64 locals, writes structured branches and calls, and assigns function indices on first reference. It emits signed Int arithmetic with overflow traps, signed division, remainder, comparisons and short-circuit logic. Unit returns no value. Both modules export `main() -> ()` and a fixed-size memory containing concatenated UTF-8 literal bytes from offset zero. The `gran.literal` import takes an offset and length. All imports use the `gran` namespace. The [host](../wasm/runtime.mjs) provides UTF-8 string operations, immutable lists, table operations, scalar conversions, arguments, errors and captured output. Booleans use 0 or 1. Managed values use per-instance i64 handles. Records are ordered lists of fields. No desktop ABI, WASI preopens, process environment, networking or arbitrary execution imports are available.

The tested subset includes Int, Bool, Str, tables, lists, records, functions, generic identity, if/else, while and recursion. Standard modules, file imports, host services, async, floats, UInt, Byte, interpolation, closures, match and wrapped values are outside this milestone. Engine trap wording and recursion limits vary. This browser compiler has a specialized entry and has not been shown to rebuild itself inside the worker. The older [WASI runner](../granlang/runner.mjs) expects a different ABI.

## Verification

Run `node scripts/bootstrap.mjs` with the hosted toolchain, then `node tests/portable.cjs`. For isolated native generations use `node scripts/freestanding.mjs target/freestanding` with a fresh directory and `node tests/freestanding.mjs target/freestanding`. With Playwright available, run `node tests/wasm-browser.cjs` after the commands above. Set CHROMIUM to override its browser executable.

Linux x64, Node 24.22.3 and Chromium 156.0.8078.79 produced a 100,582-byte compiler (SHA-256 `cc886451d9ef7867283dccd9f7b74d89eca83d76831c827c3cfa374122c8e73a`). The GCD module was 802 bytes (SHA-256 `2e2f7104c265728138b4a9332243d8774ed4da00ff4505f96ad7262dd7e839a9`) and printed 42. Six fresh Chromium workers with the compiler already loaded took 155.1 ms first and 79.4 ms median for the next five, including worker startup. This small smoke test establishes no performance advantage over JS.

The native matrix below records the initial implementation at 2746de6, before the CLI and type diagnostic changes. For each target below, building the same GCD source with `--freestanding --TARGET` produced identical bytes on master 65de3f4 and this change. Times are single wall-clock CLI samples including Node startup. Rebuilding selfhost/compiler.gran for each target with the JS seed and the Linux freestanding driver also gave identical bytes between those two producers.

| Target | GCD bytes | Base / changed ms | Changed compiler bytes | Ran locally |
| --- | ---: | ---: | ---: | --- |
| linux-x64 | 70580 | 435 / 347 | 1258092 | yes |
| linux-arm64 | 91384 | 387 / 401 | 1475748 | no |
| windows-x64 | 81408 | 427 / 349 | 1214464 | no |
| windows-arm64 | 97792 | 419 / 418 | 1392128 | no |
| macos-x64 | 99524 | 415 / 343 | 1321412 | no |
| macos-arm64 | 116004 | 471 / 427 | 1552548 | no |

The JS program also matched master (9,019 bytes, 74 / 70 ms) and ran locally. Cross-platform executions, broader conformance, fuzzing, memory profiling and a real workload comparison remain release gates.
