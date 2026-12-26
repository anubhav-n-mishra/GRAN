# GRAN for coding agents

For current self-hosted projects, start with the [syntax guide](../LANGUAGE_SYNTAX.md) and [contributor checks](../CONTRIBUTING.md). The following guide targets the Rust preview.

Write application code in `.gran`. A normal application has `main.gran`, a library has `lib.gran`, and a standalone script may have any `.gran` filename. Work in those files and the Cargo manifest. The compiler replaces generated files under `.gran/`. Install with `cargo install --path . --locked` and invoke `gran`. To test an uninstalled source change use `cargo run --release --locked -- check examples/site`. Library paths from `gran api` are relative to the checkout because the installed compiler embeds these sources.

## Find, change, check

1. Run `gran outline path --json`. Inspect the files and signatures for the relevant declarations, including contracts and existing tests.
2. Search `gran api split --json` or `gran api Window --json`. The search is case-insensitive and the query can be omitted. The `requires` field lists optional project settings such as `web`, `desktop`, `async`, `sqlite` or `web + async`. See the [service guide](services.md) for native dependencies.
3. Add or update a named `test "behavior" { ... }`. Prefer `Result` or `Option` for expected failures. Keep caller mistakes separate from internal invariants.
4. Run `gran check path --json`, fix the earliest actionable error at the reported source location and rerun. Then run `gran test path`. For an existing locked project, use `--locked`. Exercise the release path if code depends on arithmetic, contracts or optimizations.
5. Inspect `gran emit path` for lowering problems. Generated code and macros can have diagnostics without source locations. Verify the target that users will actually run.

## Machine output

`api` and `outline` return one JSON object with `schema: 1` and `symbols`. Each symbol includes `kind`, `name`, `signature`, `path` and one-based `line`. The index covers declarations in the supported grammar. It does not enumerate Rust extension methods, macro expansions or external dependencies.

`check --json` returns one JSON object on stdout for an accepted invocation. `ok` indicates success. Each diagnostic has `level`, `code` and `message`. Mapped diagnostics also have `path`, `line` and `column`. Locations count Unicode code points starting at one. Optional `label` and `help` provide context. Rust codes such as `E0308` identify backend errors. GRAN supplies `GRAN_SYNTAX` for source errors and `GRAN` for driver errors. Keep stderr for Cargo and environment details. A failed check exits nonzero. Argument usage errors are plain text.

`bench --json` for a terminating console program reports elapsed milliseconds, the target and artifact size. It runs the program repeatedly with stdin closed. Choose a workload that can safely repeat.

## Common pitfalls

- `let` is immutable. `var` is mutable. `self` and `mut self` in methods borrow the receiver. Use `&str` for reading text and `Text` for owning it.
- `split(value, delimiter)` returns a list. `value.split(delimiter)` is a Rust iterator. Use `join(&parts, ", ")` to combine strings.
- For interpolated output, write `print(f"Hello {name}");`. A plain string prints literally.
- Inside Rust macros, use Rust syntax. Compute a GRAN expression in a local variable before using it in `assert_eq!`.
- A passing type check does not execute contracts, validate HTTP behavior or test GUI events. Build and run only trusted projects.
