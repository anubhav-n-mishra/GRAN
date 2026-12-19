# Changelog

## 0.4.0

- Replaced the LLVM JIT toolchain with a Rust bootstrap and a self-hosted GRAN compiler that emits Rust. The original implementation is available in `legacy/`.
- Added native builds, optional WASI execution, and templates for console, web, desktop, and library projects.
- Added project checks, named tests, JSON diagnostics, library search, source outlines, and a bootstrap verification command.
- Updated the current toolchain to Apache License 2.0. The original LLVM implementation retains its MIT license.

The compiler and language are experimental. Code written for the original LLVM implementation may need changes. See the [language reference](LANGUAGE_SYNTAX.md) for the current syntax.
