# Contributing to GRAN

## Self-hosted compiler

Use Node.js 24 or newer. Start on a branch from `master`. Keep a small regression test beside each fix. Edit the GRAN sources in `selfhost`. Regenerate the seed with `node scripts/bootstrap.mjs --js-only --refresh` after compiler changes and review the source diff alongside it.

~~~sh
node scripts/bootstrap.mjs --js-only --verify-only
node tests/portable.cjs --js-only
node scripts/audit-docs.mjs
~~~

For native changes on Linux x64, use a fresh output directory and run `node scripts/freestanding.mjs target/review`, `node tests/freestanding.mjs target/review` and `node tests/doc-examples.mjs target/review`. Include the OS, compiler version and any omitted checks in the PR. See the [benchmark procedure](benchmarks/native/README.md) before making performance claims.

## Rust preview

Install Rust 1.89 or newer along with Node.js 24 for JavaScript comparisons and a native linker. On Windows, use the Visual Studio C++ build tools for the MSVC target. Run these checks from the repository root.

```sh
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked --release
cargo install --path . --locked
gran bootstrap
```

See the [verification guide](docs/verification.md) for WASI and desktop checks. When changing syntax or behavior, update the [language reference](LANGUAGE_SYNTAX.md) and include a minimal reproducer or regression test in the pull request. State which platforms and targets you tested and describe compatibility changes.

Use GitHub Issues for bugs and feature requests. Include `gran --version`, your OS, the command, and expected and actual behavior. For vulnerabilities, follow the [security policy](SECURITY.md).
