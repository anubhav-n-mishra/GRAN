# Core 1 draft

Scope is one UTF-8 file under --reference or inspect. This draft defines the shared learning and conformance surface. [Preview syntax](../../LANGUAGE_SYNTAX.md) remains available through normal builds.

~~~ebnf
program = function, { function } ;
function = "fn", name, "(", [ param, { ",", param } ], ")", [ "->", type ], block ;
param = name, ":", type ;
type = "Int" | "Bool" | "String" | "Unit" ;
block = "{", { statement }, "}" ;
statement = ( ("let" | "var"), name, [ ":", type ], "=", expr
            | name, ("=" | "+="), expr | "return", [expr] | expr ), end
          | "if", expr, block, [ "else", block ]
          | "while", expr, block ;
end = ";" | lookahead-closing-brace ;
expr = comparison, { ("==" | "!="), comparison } ;
comparison = sum, { ("<" | ">" | "<=" | ">="), sum } ;
sum = product, { ("+" | "-"), product } ;
product = prefix, { ("*" | "/" | "%"), prefix } ;
prefix = ("!" | "-"), prefix | atom ;
atom = integer | string | "true" | "false" | "(", expr, ")" | name, [ "(", [expr, {",", expr}], ")" ] ;
integer = digit, {digit} ;
string = '"', { scalar-except-quote-or-backslash | '\', ('"' | '\' | 't' | 'r' | 'n') }, '"' ;
name = (alphabetic | "_"), {alphanumeric | "_"} ;
~~~

Names use Rust char Unicode predicates, case sensitive without normalization. Reserve grammar keywords and print. Digits are ASCII decimal. Ignore Unicode whitespace, // through newline and nested /* */ comments between tokens. Longest adjacent operator wins. Newlines are spaces. Omitting a final semicolon supports the proposal's hello world while keeping statement boundaries deterministic. Final expressions discard their value. Use explicit return. Expression bodies, interpolation, constants, for, closures and conditional values are deferred. Future a..b excludes b and a..=b includes it.

Resolve functions globally before bodies, allowing forward calls and recursion. Require exactly one parameterless main returning Unit (default result). Functions and locals have separate namespaces. Parameters are immutable in the outer body. Reject duplicates within a scope. Nested blocks can shadow. Evaluate initializers before introducing bindings. Only var permits assignment. Infer from the initializer or require exact annotation agreement. Evaluate arguments and operands once left to right, by value. Calls require exact arity and types. print accepts one Int, Bool or String, writes its display plus LF and yields Unit.

Int is signed 64-bit with checked operations. Positive literal magnitude is at most 9223372036854775807. Construct the minimum as -9223372036854775807 - 1. Division truncates toward zero. Remainder follows the dividend. Zero divisors and MIN / -1 or MIN % -1 trap. Arithmetic, +=, ordering and unary minus require Int. ! and conditions require Bool. Equality compares same-type values, strings by exact UTF-8 bytes and Unit equal to itself. No conversions or truthiness. Both branches must return to establish definite return. A while may run zero times. Reject statements following definite return. Traps terminate execution without rolling back prior output.

Reserved design space, unavailable in Core 1: UInt is 64-bit, I/U widths 8,16,32,64, Byte aliases U8, Char is a Unicode scalar, Never has no values. Float aliases IEEE binary64 and F32 uses binary32, nearest ties-to-even, signed zeros equal, NaN unequal even to itself. Exclude floats from hash keys by default. Equal keys must hash equally within a map, with no stable cross-process hash. Require checked explicit conversions. Future optionals and Result use tagged variants with exhaustive matching and no implicit null. Infer local expressions while keeping public signatures explicit and checking generic operations against declared interface bounds.
