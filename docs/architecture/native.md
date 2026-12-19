# ADR 005 · Core native experiment

The design target is one verified MIR shared with reference execution. Emit x86-64 GNU assembly directly, starting on Linux and Windows. The local toolchains include GCC on both hosts. This keeps the initial backend inspectable, avoids a second dependency graph and lets us compare execution without Rust application code generation. Revisit Cranelift for register allocation, additional architectures and debug metadata. Keep the preview backend unchanged.

Use static numeric labels, direct calls, conditional jumps and checked integer instructions. A small C support library implements I/O, aggregate storage, exceptional arithmetic and traps. Link with the host GCC driver. Avoid embedding source identifiers or text as executable assembly. Encode literal data numerically. Validate via native and reference comparisons, malformed-input cases, arithmetic and indexing traps, standalone execution and bootstrap.

The [Core 2 grammar](../specification/core2.md) adds unsigned integers, bytes, immutable integer lists and sets, positional record construction and inline function modules. Preserve opt-in selection so existing projects retain their compiler.

## Calling convention

[corex64.gran](../../compiler/corex64.gran) assigns each function an integer label and each MIR instruction a local label. A branch becomes a direct jump. A function call uses the hardware call stack for return addresses. A separate value stack holds one 64-bit word per scalar or pointer. Its bound is 128 times the maximum of local count plus instruction count plus one across functions. Each instruction can add at most one word. Arguments already occupy the first callee slots.

R12 points to the next free word, R13 to the current frame, R14 counts remaining instructions and R15 counts active calls. Each return replaces arguments and locals with one result. The entry wrapper preserves host registers. Helper calls use System V RDI and RSI on Linux, or RCX and RDX with 32 bytes of home space on Windows. The emitter keeps 16-byte stack alignment before calls.

A signed multiply uses imul with an overflow branch. Unsigned multiply uses mul with a carry branch. Byte arithmetic also checks 255. Division checks zero and signed minimum divided by negative one before using div or idiv. Compare signed and unsigned branch conditions when debugging boundary failures.

## Runtime and verification

[core_runtime.c](../../granlang/core_runtime.c) handles printing, traps and aggregate operations. A string begins with a byte count followed by raw UTF-8 bytes. No source text is interpolated into assembly directives. Records and collections have a word count followed by contiguous elements. Fields use a checked layout index resolved at compile time. Set conversion sorts signed elements and compacts duplicates. Search uses binary search. The reference implementation uses Rust-owned immutable slices. The executable reserves a fixed 8 MiB aggregate arena for its single invocation and releases it on process exit. This design favors bounded short-lived programs. It cannot reclaim individual objects.

For a mismatch compare gran inspect mir and gran inspect asm on the same input. Match instruction N in function F to .LF_N with decimal indices substituted. Reproduce with cargo test --release --locked --test core_native. The emitter has no register allocator, source-level debugger metadata, exception unwinding or independent object writer. The assembler, C compiler, linker and system libraries remain trusted dependencies.
