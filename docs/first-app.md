# Build and test your first standalone GRAN app

Make a command-line tool that calculates how many cartons a shipment needs. Each carton holds 12 items. The tool should use whole numbers, reject invalid quantities and run without the GRAN compiler installed.

Use a trusted [freestanding compiler](freestanding.md). Run the following from a new writable workspace. The commands assume `gran --version` ends with `(freestanding)`. The [installation guide](install.md) explains how to put the compiler on PATH.

## Start with a passing project

~~~sh
gran init packing
gran test packing
gran run packing
~~~

The starter prints `42`. Keep `gran.json`, `gran.lock`, `math.gran` and the generated test. The manifest names the project and lists dependencies. The lock records the resolved project and library hashes. The following steps add a module, change the entry point and add a second test.

## Put the business rule in a module

Create `packing/cartons.gran`.

~~~gran
fn required(items: Int) -> Result<Int, String> {
    if items < 1 || items > 1000000 {
        return Err("quantity must be 1 to 1000000");
    }
    return Ok((items + 11) / 12);
}

fn parseCount(text: Str) -> Result<Int, String> {
    let items = numbers::integer(text)?;
    return required(items);
}
~~~

Integer division discards the remainder. Adding 11 first rounds a positive quantity up to the next carton. The upper bound also keeps the addition inside the range of `Int`. `Result` carries either a carton count or an error message. The `?` operator returns a failed conversion to the caller.

## Connect the command line

Replace the generated `packing/main.gran`.

~~~gran
mod cartons;

fn main() {
    if hostArgc() != 2 { fail("usage: packing QUANTITY"); }
    match cartons::parseCount(argument(1)) {
        Ok(count) => { print(count); },
        Err(message) => { fail(message); }
    }
}
~~~

`mod cartons;` loads the sibling file. Argument zero identifies the program. Argument one is the first value the user typed. A successful run prints just the integer, so another program can read it. `fail` reports the message and exits with a failure status.

## Test boundaries and errors

Create `packing/tests/cartons.gran`.

~~~gran
mod cartons;

fn expectCount(items: Int, expected: Int) {
    match cartons::required(items) {
        Ok(count) => { if count != expected { fail("incorrect carton count"); } },
        Err(message) => { fail(message); }
    }
}

fn main() {
    expectCount(1, 1);
    expectCount(12, 1);
    expectCount(13, 2);
    expectCount(1000000, 83334);
    match cartons::required(0) {
        Ok(count) => { fail("accepted zero"); },
        Err(message) => { }
    }
    match cartons::parseCount("a dozen") {
        Ok(count) => { fail("accepted text"); },
        Err(message) => { }
    }
}
~~~

Each test file has its own `main`. Review your project edits, refresh the lock and inspect the resulting change. A stale lock after editing source is expected. If an unexpected dependency changed, investigate it before accepting the new lock.

~~~sh
gran lock packing
gran check packing
gran test packing
~~~

Both `tests/cartons.gran` and `tests/math.gran` should pass. For a deliberate failure, change `expectCount(13, 2)` to `expectCount(13, 1)`, rerun the tests and look for `incorrect carton count`. Restore the expected value before shipping.

## Build and run

On Linux use the following commands.

~~~sh
gran build packing -o cartons
./cartons 25
./cartons 0
~~~

On Windows use PowerShell.

~~~powershell
gran build packing -o cartons.exe
.\cartons.exe 25
.\cartons.exe 0
~~~

Expect `3` for 25 items. The second invocation deliberately exits with an error and prints `quantity must be 1 to 1000000`. Choose a new output name when rebuilding. Copy the executable to another directory on a matching OS and architecture. It needs no project files. Keep the applicable license and notices with distributions.

For a tool that includes its own data, see [Pricebook and its CSV catalog](independent.md#include-data-in-the-executable). For a browser interface served by one native executable, see [Pressroom](independent.md#build-a-full-stack-app).
