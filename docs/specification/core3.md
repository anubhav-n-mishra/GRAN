# Core 3 · language extensions

These rules extend [Core 2](core2.md) for reference execution and direct x86-64 builds. The default [preview](../../LANGUAGE_SYNTAX.md) continues to use Rust-backed compilation. Core remains experimental. In particular, interface, impl, match, Result, Float, F32 and F64 now have special meanings, and Ok and Err are reserved constructors.

## Try the examples

From the checkout, install the updated compiler with `cargo install --path . --locked --root target/core-tools`. Use target/core-tools/bin/gran in place of gran below if an older version is on PATH.

~~~sh
gran check --reference examples/core_shapes.gran --json
gran inspect hir examples/core_shapes.gran
gran run --reference examples/core_shapes.gran
gran run --reference examples/core_results.gran
gran run --core examples/core_results.gran
gran build --core examples/core_shapes.gran -o shapes
~~~

Reference commands need only the installed compiler. Direct native commands require Linux or Windows x86-64 with GCC. Choose a new output path and use shapes.exe on Windows.

[Shapes](../../examples/core_shapes.gran) prints 10, 1.75 and done on separate lines. [Percentages](../../examples/core_results.gran) imports [the ratio function](../../examples/core_rates.gran) and prints 25, under half and count must be nonzero. Both programs run unchanged on either execution path.

## Floating-point values

Float aliases F64 (IEEE binary64). F32 uses binary32. A decimal fraction or exponent defaults to F64. Use a lowercase suffix for explicit width, including on integer-shaped literals. Examples include 1.25, 2f32 and 3.25e+1f64. Decimal points require digits on both sides. Signs on the exponent are optional. Out-of-range infinite literals are rejected. Use unary minus for negative literals.

Arithmetic supports unary minus and binary +, -, * and / on like widths. There is no implicit promotion. Each operation rounds at its declared width. Comparisons use IEEE ordered comparisons with signed zeros equal, NaN unequal even to itself, and all ordering comparisons involving NaN false. Division by zero follows IEEE rules, producing infinity or NaN. Guard zero explicitly when a domain needs a recoverable error.

Print uses up to 9 significant decimal digits for F32 and 17 for F64. It trims fractional trailing zeros, preserves negative zero, and prints inf, -inf and NaN. Expect 0.1 + 0.2 to print 0.30000000000000004. No remainder or float pattern literals.

## Generics and interfaces

~~~gran
interface Measured {
    fn area(self: Self) -> Float;
}

struct Square { side: Float }

impl Measured for Square {
    fn area(self: Square) -> Float { return self.side * self.side; }
}

fn measure<T: Measured>(item: T) -> Float { return item.area(); }
fn main() { print(measure(Square(3.0))); }
~~~

A generic function declares one type parameter and an optional interface bound. Infer it from a parameter of type T or Result<T, String>. Every occurrence must resolve consistently. An ordinary generic function can also return T, bind a local of type T, or produce Result<T, String>. Generic bodies are parsed even when unused. Body type checking occurs for each requested concrete specialization. A direct Result type argument, multiple parameters, explicit type arguments and generic structs are outside this version.

Declare interfaces and implementations in the root file. Each interface must declare at least one method. The first argument must have type Self. Implement each method for a declared struct with the corresponding concrete type, matching all argument and return types. Parameter names may differ. The compiler rejects incomplete implementations, unknown methods and duplicate qualified names. Dot calls pass the receiver as the first argument. Square::area(s) also works. Calls use static dispatch. A bound requires a declared implementation. There are no interface objects, default methods or runtime downcasts.

## File modules

Write `mod rates;` in the entry file to load rates.gran beside it. Call `rates::ratio(...)` from the entry file. Inside rates.gran use normal function declarations without an enclosing module. All functions are visible through the module name. Earlier [inline module rules](core2.md) still apply. Argument and result types can refer to root structs.

File modules can reference other namespaces declared by the entry file. They cannot load further modules. The loader rejects missing files, repeated imports, self-imports and canonical paths outside the entry directory. The shared 64 KiB source limit includes separator bytes. Inspect and check use the same resolver. Errors in imported code report the imported path and one-based line and column. Use trusted projects.

## Pattern matching

Match is a statement. The subject is evaluated once. Arms run in source order without fallthrough. Write a block after each arrow and separate arms with commas. The last comma is optional.

~~~gran
fn describe(n: Int) -> String {
    match n {
        -1 => { return "missing"; },
        0 => { return "empty"; },
        _ => { return "other"; }
    }
}
fn main() { print(describe(0)); }
~~~

Use integer, byte, unsigned, boolean or string literals of the subject type. A final wildcard covers remaining values. Both boolean values or both Result variants also establish exhaustiveness. Duplicate cases, arms following full coverage and missing cases fail checking. A match proves a return only if all arms return. At most 16 arms are accepted. There are no guards, ranges or destructuring beyond Result payloads.

## Recoverable errors

Result<S, String> holds either Ok(success) or Err(message). S can be a primitive, Unit, collection, struct or a generic parameter. Nested results are unsupported. Ok infers its payload. Err requires a Result return context or an explicitly typed binding or assignment. An expression statement cannot silently discard a Result.

~~~gran
fn checked(n: Int) -> Result<Int, String> {
    if n < 0 { return Err("negative count"); }
    return Ok(n);
}
fn twice(n: Int) -> Result<Int, String> {
    let value = checked(n)?;
    return Ok(value * 2);
}
fn main() {
    match twice(-1) {
        Ok(n) => { print(n); },
        Err(message) => { print(message); }
    }
}
~~~

The postfix question mark is available at the end of a let or var initializer in a Result-returning function. On success it binds the payload. On error it immediately returns the same message, even if the enclosing success type differs. Match bindings are immutable and local to their arm. Use Ok(_) or Err(_) to ignore a payload. Each constructed or propagated Result consumes two aggregate words. Arithmetic traps, bounds errors and execution limits remain terminal.

## Grammar additions

~~~ebnf
module = "mod", name, ( ";" | "{", { function }, "}" ) ;
function = "fn", name, [ "<", name, [ ":", name ], ">" ], signature, block ;
signature = "(", [ param, { ",", param } ], ")", [ "->", type ] ;
interface = "interface", name, "{", method, { method }, "}" ;
method = "fn", name, signature, ";" ;
implementation = "impl", name, "for", name, "{", implementation-method, { implementation-method }, "}" ;
implementation-method = "fn", name, signature, block ;
extended-type = "Float" | "F32" | "F64" | type-parameter | "Self"
              | "Result", "<", non-result-type, ",", "String", ">" ;
binding = ("let" | "var"), name, [":", type], "=", expr, ["?"], end ;
match-statement = "match", expr, "{", arm, { ",", arm }, [ "," ], "}" ;
arm = pattern, "=>", block ;
pattern = "_" | scalar-pattern | ( "Ok" | "Err" ), "(", name, ")" ;
method-call-suffix = ".", name, "(", [ arguments ], ")" ;
digits = digit, { digit } ;
exponent = ("e" | "E"), ["+" | "-"], digits ;
float = digits, ( ".", digits, [exponent], [width] | exponent, [width] | width ) ;
width = "f32" | "f64" ;
~~~

See the [implementation notes](../architecture/core3.md) and [executable tests](../../tests/core_native.rs).
