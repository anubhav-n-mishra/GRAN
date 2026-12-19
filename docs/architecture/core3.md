# Core Phase 3 design

Keep one verified MIR and the existing preview path. Gate changes on reference and x86-64 agreement, negative source tests, diagnostics that identify imported files and two matching compiler generations.

* Use IEEE binary32 and binary64 values. Generate scalar SSE instructions and keep the existing one-word calling convention. Require explicit width agreement.
* Resolve sibling file modules before parsing. Preserve per-file positions in a bounded source map. Reject paths outside the source directory and repeated or recursive imports.
* Specialize generic functions at compile time using the concrete types inferred from arguments. Static interfaces check the method signatures of concrete implementations before execution. This avoids runtime dispatch tables and keeps values unboxed.
* Lower exhaustive statement matches into branches. Evaluate the subject once. Represent recoverable errors with tagged Result values and explicit propagation. Keep resource traps separate from ordinary errors.
* Maintain the experimental boundary. No implicit conversion between preview and Core programs.

## Trace a specialization

Run `gran inspect hir examples/core_shapes.gran`. The signature pass indexes Measured::area as a requirement and Rectangle::area as an implementation. Replacing Self with Rectangle must give identical parameter and return types. The requirement has no executable body. A method call inserts its receiver as argument zero.

[The checker](../../compiler/corecheck.gran) starts a queue with concrete declarations in source order. Visiting measure(Rectangle(...)) discovers T from the argument type and checks the Measured bound. A pair of declaration index and concrete type identifies a specialization. Registering the pair before checking its body allows recursive calls to reuse the same index. The queue holds at most 4,096 entries. Lookups currently scan it linearly. Many distinct types can increase compile time and binary size.

HIR references use queue indices. AST declaration indices include interface requirements and generic templates, so using them directly can select the wrong constructor. If a field fails MIR verification, compare its constructor index to the position in the HIR dump. Uncalled generic bodies get syntax checks but no concrete type checking.

## Trace a recoverable failure

Run `gran inspect mir examples/core_results.gran`. The ratio function wraps a message with a false tag on zero input. The percent function stores the call result in a temporary slot, tests its tag and branches. The success edge extracts a float. The failure edge extracts the message, wraps it for the enclosing return type and returns immediately. The report function evaluates percent once and chooses a match arm.

The [reference machine](../../compiler/corevm.gran) uses a shared immutable payload. The [native runtime](../../granlang/core_runtime.c) stores a tag and one payload word. Both check the tag before extraction. The verifier checks individual stack effects. The checker enforces exhaustiveness and lexical arm bindings. The last arm needs no additional comparison after earlier alternatives fail. A wildcard can intentionally ignore a failure.

## Source mapping and floating point

[Module loading](../../compiler/coreparse.gran) groups a sibling's tokens at the corresponding mod declaration and shifts byte positions into a combined buffer. A sorted list of file starts maps offsets back to individual paths for diagnostics. The loader is single-level and uses host filesystem paths. Canonicalization checks containment. Concurrent filesystem changes still require a trusted working directory.

[The x86-64 emitter](../../compiler/corex64.gran) moves bit patterns between stack words and XMM registers. Single and double operations use separate instructions. After an unordered comparison, the parity flag suppresses ordered relations and equality, and forces inequality for NaN. Compare reference and native output with `cargo test --release --locked --test core_native`. This suite includes each program in the [Core 3 guide](../specification/core3.md).
