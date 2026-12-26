# How GRAN learned to build itself

Created by [Anubhav Mishra](https://github.com/anubhav-n-mishra). Follow one question through the project history. What has to be installed for a GRAN program to run?

## The LLVM 19 experiment

[The first implementation](https://github.com/anubhav-n-mishra/GRAN/tree/379ef13) read a source file, produced tokens, built a syntax tree and generated LLVM IR. MCJIT executed that IR in the compiler process with a C runtime. The [original code](../legacy) remains available under its original license.

## A compiler that could ship applications

[The 0.4 preview](https://github.com/anubhav-n-mishra/GRAN/commit/f66a8d5) used Rust and Cargo for compilation. [PR 4](https://github.com/anubhav-n-mishra/GRAN/pull/4) added algorithms and editor tooling. This generation still has its own syntax and tests. Its version numbers belong to a different release line.

## Defining a smaller language

[PR 6](https://github.com/anubhav-n-mishra/GRAN/pull/6) introduced a reference implementation and data formats. [Core 2](specification/core2.md) added direct native output, collections and records. [Core 3](specification/core3.md) extended types and error handling. The next applications tested services, browser components, shared client and server code, desktop packaging and editor support. See [the milestone record](../ROADMAP.md).

## Moving the compiler into GRAN

[PR 16](https://github.com/anubhav-n-mishra/GRAN/pull/16) introduced the self-hosted compiler. A checked-in JavaScript seed lets a new contributor start from source. The compiler reads its own GRAN files and generates another compiler. Rebuilding again tests whether the output stabilizes. Identical generations demonstrate reproducibility, while independent review addresses trust.

[Correctness](https://github.com/anubhav-n-mishra/GRAN/pull/17), [memory management](https://github.com/anubhav-n-mishra/GRAN/pull/18), [libraries](portable-library.md), [services](portable-services.md) and [tasks](portable-async.md) followed. [Phases 17–24](portable-development.md) connected those features to projects, tools and distribution.

## Writing native executables directly

[PR 24](https://github.com/anubhav-n-mishra/GRAN/pull/24) added direct Windows and Linux x64 output. The [first public beta](https://github.com/anubhav-n-mishra/GRAN/releases/tag/v0.1.0-beta.1) distributed prepared runtime kits and a terminal package.

The current [freestanding backend](internals/freestanding.md) compiles runtime sources written in GRAN, resolves symbols and writes PE or ELF files. An installed freestanding compiler can rebuild without Cargo, Node, a C compiler or an external linker. OS services and optional libraries still matter. The portable compiler uses Node. The Rust and hosted backends remain available for comparison.

## 1.0.0.0-testing

The [benchmark report](../benchmarks/native/README.md) tracks the impact of register allocation, smaller stack commitment, heap reuse, text validation and integer sorting. [Testing packages](install.md) cover the portable CLI and Linux x64. Native Windows distribution and [independent reviews](stability.md) remain open. The [change log](../CHANGELOG.md) records individual releases.

## Documentation changes

Removed the obsolete `docs/standard-library-roadmap.md`. Its server and streaming gaps were outdated. Use the [library guide](portable-library.md), [native services](native-services.md) and [roadmap](../ROADMAP.md) for current coverage. The Rust preview examples remain in their own section of the [syntax guide](../LANGUAGE_SYNTAX.md).
