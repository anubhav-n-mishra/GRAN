# GRAN 1.0 language specification

**Edition 1, candidate contract.** This document defines the source compatibility boundary for the self-hosted compiler on Windows and Linux x86-64. Release approval is tracked in [stability](../stability.md). The compiler still identifies itself as a development build. The [older Core experiments](core3.md), Rust preview, browser backend, debugger protocol, native ABI, memory layout and undocumented host intrinsics are outside this contract.

## Source and program structure

Source is UTF-8. Identifiers are case-sensitive ASCII letters or underscore followed by letters, digits or underscores. Outside literals, spaces, tabs, CR and LF separate tokens. `//` comments extend to the next line. Diagnostics count lines and UTF-8 byte columns from one. Diagnostic prose may change.

A script executes its statements in source order. A declaration-based executable provides one zero-argument `fn main()` or `async fn main()`. The caller supplies arguments beginning at `argument(1)`. A normal return from main succeeds. `fail(message)` terminates with a diagnostic and a nonzero status.

The following grammar gives the common forms. Quoted characters are literal tokens. Brackets indicate an optional part and braces indicate repetition outside quotes. The sections below constrain types and add specialized forms.

~~~text
program     = statement { statement } | declaration { declaration }
declaration = function | record | enumeration | interface | implementation | module
function    = [ "async" ] "fn" name [ generic ] "(" [ params ] ")" [ "->" type ] block
generic     = "<" name [ ":" name ] ">"
params      = name ":" type { "," name ":" type }
record      = "struct" name "{" params "}"
enumeration = "enum" name "{" name { "," name } "}"
block       = "{" { statement } "}"
binding     = ( "let" | "var" ) name [ ":" type ] "=" expression [ "?" ] ";"
assignment  = name ( "=" | "+=" | "-=" ) expression ";"
statement   = binding | assignment | expression ";" | "return" [ expression ] ";"
            | "if" expression block [ "else" ( block | conditional ) ]
            | "while" expression block | match
conditional = "if" expression block [ "else" ( block | conditional ) ]
match       = "match" expression "{" arm { "," arm } "}"
arm         = pattern "=>" block
~~~

## Values and expressions

| Type | Meaning |
| --- | --- |
| `Int` | Signed 64-bit integer. Decimal integer literals default to this type. |
| `UInt`, `Byte` | Unsigned 64-bit and 8-bit integers, written `42u` and `42u8`. |
| `F32`, `F64` | Binary32 and binary64. `Float` means `F64`. Decimal fractions and exponents default to F64. Use `1.5f32` or `1.5f64` for explicit width. |
| `Bool` | `true` or `false`. Conditions require a Boolean. |
| `String`, `Str`, `Text` | Aliases for immutable UTF-8 text. Use double quotes and escapes `\n`, `\r`, `\t`, `\\` and `\"`. |
| `List<T>` | Homogeneous sequence. Annotate empty lists when inference has no element. |
| `Table` | Shared mutable string dictionary with a separate text builder. |
| `Option<T>` | `Some(value)` or `None`. |
| `Result<T,String>` | Success `Ok(value)` or failure `Err(message)`. |
| `IntFn` | One integer parameter and integer result. Captured integer values are snapshots at closure creation. |

Function arguments, assignments and returns must match their declared types. Arithmetic requires matching numeric types. Integer overflow, zero division and invalid list indexes terminate execution. Integer division truncates toward zero. The remainder follows the dividend. Floating remainder is invalid. The edition makes no promise about NaN payloads or bitwise reproducibility of floating output across backends.

Use parentheses to group expressions. Calls, field selection and indexing bind before binary operators. Prefix `!` negates a Boolean and unary `-` negates a signed number. Binary operators associate left, with these groups in descending precedence.

1. `* / %`
2. `+ -`
3. `< <= > >=`
4. `== !=`
5. `&&`
6. `||`

`&&` skips the right operand on false and `||` skips it on true. Numeric values support ordering. Equality also accepts strings, Boolean values and members of the same enum. Use `concat` for strings. `f"{name} #{issue}"` interpolates named locals. `bytes` and `byteAt` use byte units. A `cut` must respect character boundaries. Use binary streams for arbitrary bytes.

## Binding and ownership

A binding belongs to its lexical block. `let` prohibits rebinding. `var` permits reassignment within the declared type. Neither grants unique ownership. Lists use zero-based indexes. `append(xs,x)` returns a longer list while the original retains its elements and length. Aliasing a table shares later mutations, including through a `let` binding. `lookup` returns empty text on absence. Use `hasKey` when empty text is a valid value. `finish` returns an immutable snapshot of the builder. Collection timing is unspecified. Close files, connections and databases explicitly.

## Functions, modules and types

A function with no result annotation returns no value. Calls are positional. Recursive functions are allowed. A generic function has one type parameter inferred from its first argument. Each used specialization must type-check. `fn identity<T>(x: T) -> T { return x; }` preserves its input type.

Declare a record before using it in signatures. Construct it positionally in field order and read fields with a dot. Fieldless enum values are qualified as `Stage::Draft`. An `interface Name { ... }` contains method signatures ending in semicolons. An `impl Name for Record { ... }` supplies the matching methods with `Self` resolved to that record. Dispatch is static. A bound such as `<T: Measured>` requires a complete implementation. See [the interface example](../../examples/core_shapes.gran).

A qualified call `name::function(...)` resolves a declared module, sibling `name.gran` or library. Declare file modules with `mod name;`. Avoid collisions with automatic standard library imports. Nested imports are outside the contract. Dependency identity, versions and locking follow the [project guide](../portable-development.md).

## Control flow and errors

`if` selects one branch. `while` retests its condition before every iteration. `return` exits the current function. `match` evaluates its subject once and executes the matching arm without fallthrough. Payload names are local to an arm. Cover every variant when matching enums, options and results. Literal matches use a final `_` for remaining cases. In a result-returning function, `let x = call()?;` binds the success payload or immediately propagates the error. Nested results and generic result payloads are outside this edition.

~~~gran
fn total(xs: List<Int>) -> Result<Int,String> {
    if len(xs)==0 { return Err("empty"); }
    var i=0;
    var n=0;
    while i<len(xs) { n+=xs[i]; i+=1; }
    return Ok(n);
}
fn main() {
    let original=[2,3];
    let extended=append(original,4);
    if len(original)!=2 { fail("list changed"); }
    match total(extended) {
        Ok(n)=>{ print(n); },
        Err(e)=>{ fail(e); }
    }
}
~~~

The example prints `9`. [Language checks](../../tests/language.gran) cover captures, indexing, options, records and enums. [Portable checks](../../tests/portable.cjs) contain executable and rejected programs.

## Tasks and libraries

An `async fn` may suspend at `await`. Tasks cooperate with the scheduler. A CPU loop without a yield can delay another task. Scheduling order, timer precision and parallel worker count are unspecified. See [async contracts](../portable-async.md), [library operations](../portable-library.md) and [service limits](../native-services.md). Standalone mode excludes online clients and system SQLite. It retains numeric HTTP clients, local listeners, GRAN SQL and offline imports. Host access uses the caller’s privileges.

## Compatibility

Within 1.x, compatible additions may ship in minor releases. Preserve documented source behavior, command arguments, status conventions and required schema-1 output fields. Deprecate a supported feature for at least one minor release before removal at a major version. Document any urgent security restriction and its migration steps. Rebuild binaries for each target. No binary ABI, allocator, build hash across versions or guaranteed performance is specified.
