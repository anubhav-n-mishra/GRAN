# Contributing to GRAN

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
