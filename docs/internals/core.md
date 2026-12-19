# Follow a Core 1 program

From the checkout with Rust 1.89+ and a native linker, install privately to avoid changing an existing GRAN installation.

~~~sh
cargo install --path . --locked --root target/core-tools
target/core-tools/bin/gran check --reference examples/core_trace.gran --json
target/core-tools/bin/gran run --reference examples/core_trace.gran
~~~

On Windows use target/core-tools/bin/gran.exe. Alternatively use cargo run --release --locked -- in place of gran. The reference path reads the entry file and its declared sibling modules and ignores project manifests. It never launches Cargo to execute the application. A normal build still uses [the preview compiler](../architecture.md).

## Worked trace

Open [core_trace.gran](../../examples/core_trace.gran). The body binds n to 2 + 3 * 4 and prints n. Replace STAGE in `gran inspect STAGE examples/core_trace.gran` with each stage below. Dumps use Rust debug formatting for development. Offsets below assume LF line endings.

1. **tokens**. [syntax.gran](../../compiler/syntax.gran) reads fn at bytes [0,2) and main at [3,7). A stack groups parentheses and braces, preserving inner token byte ranges. [coreparse.gran](../../compiler/coreparse.gran) joins adjacent compound operators specific to this grammar. The shared scanner accepts extra preview tokens. Successful tokenization alone does not establish Core validity.
2. **ast**. Parser::block recognizes an immutable Bind with no annotation at byte 16. Parser::expr gives multiplication higher precedence than addition. The result is Op(+, 2, Op(*, 3, 4)). Increasing the minimum precedence by one on the right makes subtraction left-associative. The following call still refers to n by name.
3. **Resolution and checking**. [corecheck.gran](../../compiler/corecheck.gran) indexes main as function 0. Checker::expr visits the operands before the operator. Both arithmetic signatures take two Int values and return Int. The initializer therefore gives n slot 0 of type Int. Lookup searches innermost scope first. A use before binding fails. Locals have unique indices even after leaving a block.
4. **hir**. Node carries a source byte offset, type and operation. A value-producing operation pushes one operand. Statement operations have Unit metadata and consume their inputs. Print pushes a real Unit for the expression statement to discard. Branch and Loop contain structured child sequences. A Unit fallthrough gets an explicit return.
5. **mir**. [corevm.gran](../../compiler/corevm.gran) lowers the structured HIR into indexed instructions. In this straight-line case instructions 0–2 push 2, 3 and 4. Instruction 3 replaces 3 and 4 with 12. Instruction 4 leaves 14. Store at 5 consumes it. Load at 6 retrieves it. Print at 7 writes 14 and LF. Discard, Constant(Unit) and Return finish the call. This verified instruction stream is the reference target code.
6. **Execution**. The machine advances a program counter per frame. A call transfers argument values into fresh local slots and saves the caller's next instruction. Return removes the frame, leaving a single result on the shared operand stack. Run [core.gran](../../examples/core.gran) to see loop back edges, conditional jumps and recursion. The last line is 720. Run gran emit examples/core.gran separately to compare the preview path's generated Rust.

## Invariants and limits

Lowering patches forward jumps after their destinations become known. Verification simulates stack types, validates slots, calls, return types, operators and empty-stack jump destinations relative to the current frame. A worklist over successors rejects reachable fallthrough. A dead jump after two returning branches is legal. The verifier trusts compiler-created signatures and lexical initialization. MIR has no external loader. Analysis and lowering are linear in instruction count for bounded nesting, apart from name lookup, type comparisons and string processing. Avoid optimization in the oracle so every operation remains visible for differential testing.

The current limits are 64 KiB of source, 128 delimiter groups deep, block depth 32 starting at zero, expression parser depth 48 including enclosing blocks, 32 chained operators per precedence parser invocation and expression tree height 64. Execution permits 128 active frames, one million instructions and 1 MiB of printed bytes. Fuel is charged per instruction, so even empty loops eventually fail. These limits do not provide process isolation.

## Debugging

Use `gran check --reference FILE.gran --json` for schema 1, ok and diagnostics. Errors exit 1. Located diagnostics use a path, one-based line and Unicode scalar column. Text mode shows the line and a caret. Check verifies every function before any print can execute.

| Code | Action |
|---|---|
| G1000 | Check the path, UTF-8 encoding and input size. |
| G1001 | Match delimiters and terminate strings and comments. |
| G1002 | Check [grammar](../specification/core.md), escapes and statement separators. Recovery resumes at the next top-level fn. |
| G1003 | Inspect names, annotations, argument types, mutability and returns. |
| G1004 | Inspect the failing operation or execution limit. Earlier output is retained. |

Independent parse and body errors are capped at 16 per stage, one per function. A broken signature table or lexical failure stops analysis early. If MIR verification fails, record the compiler version, minimal source and HIR. Reduce the input to one failing branch and add a verifier regression before editing lowering.

To extend arithmetic, first specify overflow and precedence. Update Parser::expr, corecheck::operator and corevm::calc together. Add successful and mismatched operand cases in [reference.rs](../../tests/reference.rs). For a new instruction, define the stack effect, implement verification and execution, then test malformed MIR directly. Run the bootstrap and both target suites in [status](../status.md).
