# Core 2 · experimental native profile

Apply the following extensions to [Core 1](core.md). The reference machine and x86-64 backend use the same parser, checker and verified MIR. The wider 0.4 preview keeps its separate language rules and build commands.

## Run the example

Install from the checkout with `cargo install --path . --locked`. On Linux x86-64 install GCC with libc headers and binutils. On Windows x64 put MinGW-w64 GCC on PATH. Reference checking and execution need only the installed compiler. Run these commands from the checkout.

~~~sh
gran check --reference examples/core_native.gran --json
gran run --reference examples/core_native.gran
gran inspect asm examples/core_native.gran
gran run --core examples/core_native.gran
gran build --core examples/core_native.gran -o report
./report
~~~

On Windows use `-o report.exe` and run `.\report.exe`. Choose a new path each time. The compiler refuses to overwrite an existing file. Missing GCC, assembly errors and linker errors fail the command. The binary uses the host C runtime and runs without Cargo, Rust, GRAN or GCC installed. Cross-compilation is unavailable. Use trusted toolchains and source files.

The [example](../../examples/core_native.gran) constructs a Report and calls stats::total with a new list containing 2, 3, 5 and 7. This prints Doubled total, 34, 4, 3 and 255 on separate lines. The 3 proves that append preserved the original list.

## Grammar additions

~~~ebnf
program = { function | record | module } ;
module = "mod", name, "{", { function }, "}" ;
record = "struct", name, "{", [ param, { ",", param } ], "}" ;
type = "Int" | "UInt" | "Byte" | "Bool" | "String" | "Unit"
     | ( "List" | "Set" ), "<", "Int", ">" | record-name ;
integer = digit, { digit }, [ "u" | "u8" ] ;
prefix = ( "!" | "-" ), prefix | atom, { ".", name | "[", expr, "]" } ;
atom = integer | string | "true" | "false" | "(", expr, ")"
     | "[", [ arguments ], "]" | name | [ name, "::" ], name, "(", [ arguments ], ")" ;
arguments = expr, { ",", expr } ;
~~~

A file still needs a single root main. Top-level struct names and functions share the constructor namespace. Record fields are positional at construction and named on access. For example, `struct Point { x: Int, y: Int }` defines the constructor `Point(2, 3)`. Read with `p.x`. Records are nominal, so equally shaped declarations remain different types. A field may itself be a record or collection. Replace a whole var binding to change its value. No field mutation or structural equality.

An inline module groups functions in a namespace. All functions are visible by module::function within the file. Unqualified calls inside a module resolve locally before falling back to root functions. Forward references and recursion work. No nested modules, filesystem imports, privacy or package search. The keywords mod, struct, UInt, Byte, List and Set and collection function names may require renaming identifiers from the experimental Core 1 profile.

## Primitive values

A decimal literal with suffix u is an unsigned 64-bit UInt. Suffix u8 gives a Byte from 0 through 255. Arithmetic and ordering require equal types. Addition, subtraction, multiplication, division and remainder trap on overflow, underflow or division by zero. Unary minus requires signed Int. No widening, wrapping or implicit casts. Print emits unsigned decimal for both new types. Floats and other integer widths remain outside this profile.

## Immutable collections

| Expression | Result and errors | Cost |
|---|---|---|
| [1, 2] or [] | List<Int>, rejects non-Int members | Linear construction |
| xs[i] or index(xs, i) | Int, zero based, traps on negative or past-end index | Constant |
| append(xs, i) | New List<Int> with i last | Linear copy |
| len(xs) | Int size of a list or set | Constant |
| set(xs) | Set<Int> with duplicates removed from a list | Sort then linear scan |
| contains(s, i) | Bool membership in a set | Logarithmic search |
| insert(s, i) | New Set<Int>, duplicate leaves size unchanged | Linear copy |

For example, `let s: Set<Int> = set([4, -2, 4]); print(contains(insert(s, 3), 3));` prints true. Collections and records cannot be compared or printed directly. Read a field, element or size first.

## Resource contract

Both paths retain the source, output, call and instruction limits in the [walkthrough](../internals/core.md). They additionally charge 1,048,576 aggregate words per execution. A record or list costs one header plus its fields or elements. Set conversion uses the length of its input before deduplication. Insert reserves space for one extra element even for duplicates. Repeated append or insert can exhaust this cumulative budget. Native traps write a short error to stderr and exit 1. Use the reference machine for located diagnostics. See [the backend decision](../architecture/native.md) and [cross-backend tests](../../tests/core_native.rs).
