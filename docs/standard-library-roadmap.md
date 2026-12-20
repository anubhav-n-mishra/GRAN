# GRAN language and library coverage

The self-hosted compiler now has a [portable standard library](portable-library.md). Its eleven modules include JSON, CSV, UTF-8 and binary file operations and an HTTP client. Broader Unicode case mapping, streaming, arbitrary callbacks and server support remain open.

## Rust-backed preview

GRAN has scripts, functions, classes, interfaces, modules, contracts and tests. Rust supplies type checking, ownership, iterators and crate interoperability. The bundled library covers collections, algorithms, text, numerics, console and file I/O, HTTP serving and desktop UI.

The current increment adds inline namespaces, binary file I/O and slice transformations without new dependencies. See the [language reference](../LANGUAGE_SYNTAX.md) and [transformation example](../examples/transform.gran).

## Remaining priorities

1. **Structured data.** [JSON and CSV](../LANGUAGE_SYNTAX.md#json-and-csv) now support in-memory parsing and writing. Streaming large inputs remains open.
2. **Streaming I/O.** Add buffered APIs for large data. The file conveniences read whole files. Rust I/O is available for applications that need streaming.
3. **Application libraries.** Add portable time and randomness APIs, then cover HTTP clients and process management where the host supports them.
4. **Language tooling.** Add compiler-backed editor diagnostics and navigation. The VS Code extension supplies syntax highlighting and snippets. Async syntax uses Rust semantics and requires an external executor.
