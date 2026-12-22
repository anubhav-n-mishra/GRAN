# GRAN compatibility and release checks

GRAN 0.4.1 is a preview. The release candidate identifier is the full commit plus toolchain and target. The version string alone cannot distinguish the Phase 7 and Phase 8 builds. Phase numbers do not set package versions.

## Compatibility policy

| Surface | Contract |
| --- | --- |
| Preview projects | Keep existing commands, argument meaning, default native target and documented program behavior across patch releases. Report rejected programs, changed output and new platform prerequisites in the changelog. Provide a migration example for intentional changes in a minor preview. |
| Machine output | Keep required field names, types and meanings for schema 1. Consumers should ignore extra fields. Changing a required field needs a new schema. Prefer diagnostic codes and spans over exact wording. |
| Experimental Core 3 | Opt in explicitly. The [Core specification](specification/core3.md) defines the tested subset. IR, dumps, debug protocol, JS output and native ABI are experimental. Preserve prior file interpretation or require explicit migration. |
| 1.x proposal | Freeze the documented language edition and supported CLI contracts at 1.0. Additive changes can ship in minor releases. Deprecate publicly for a minor release before removal in a major release. Document urgent security restrictions and their migration steps separately. |

These are maintenance rules. The preview offers no LTS branch, binary compatibility promise or guaranteed interoperability with every Rust or Node release. [Security reports](../SECURITY.md) go directly to the maintainer.

## Direct native candidates

Build and verify each [platform kit](independent.md#prepare-a-local-candidate-from-source) separately. Capture the source revision, runtime and compiler digests, toolchain, static library inputs and test results. Verify redistribution notices for every linked runtime and library and authenticate the distributed archives. Exercise a clean extraction and rollback on each supported platform. Include the direct compiler trials alongside the existing compatibility matrix.

## Archive authentication

Use a trusted copy of [the archive verifier](../scripts/verify-archive.mjs) outside the download. The proposed format is a detached binary Ed25519 signature over the exact compressed file. Obtain the maintainer's PEM public key and the intended release identifier through an independent, authenticated channel. Never accept a replacement key from an unverified archive.

~~~sh
node scripts/verify-archive.mjs GRAN-linux-x64.tar.gz GRAN-linux-x64.tar.gz.sig maintainer.pem
node scripts/verify-archive.mjs GRAN-windows-x64.zip GRAN-windows-x64.zip.sig maintainer.pem
~~~

Stop on any error. Compare the printed digest to the intended version's approved digest before extraction. A valid signature with an old digest could identify a previous build. Extract into a new empty directory, verify the complete inventory with the matching trusted checkout, then run the functional checks in the native guide. Verify before adding files or changing the extraction. Record the exact digest for upgrade and rollback trials.

The [signature tests](../tests/archive.mjs) use temporary in-memory keys only. No trusted publisher key has been established by this change. The included manifest, local digests and test signatures cannot authenticate a public release.

## Proposed 1.0 scope for review

The scope below needs maintainer and independent approval. A passing subset cannot establish compatibility for a different target.

| Surface | Proposed commitment | Remaining decision or evidence |
| --- | --- | --- |
| Native kits | Windows and Linux x86-64, matching prepared runtime, single-file and module builds, checks and execution | Freeze CLI flags, exit codes, numeric behavior, UTF-8 rules, resource lookup and supported OS versions. Verify the exact distributed hosts and SQLite selection. |
| Runtime and services | Documented operations covered by the [library](portable-library.md), [services](portable-services.md) and [async](portable-async.md) tests | Review allocator and task lifetimes, C ABI, size limits, required system libraries and loopback-only services. Record direct-target performance separately from the preview. |
| Tooling | Node-based projects, pinned dependencies, editor integrations and debugging are separately versioned | Test mixed installations, workspace trust and migration with real applications. Agree on minimum versions, support duration and the treatment of the Rust preview. |
| Experimental targets | WASI preview, Core inspection, runtime descriptors, emitted assembly, browser and full-stack experiments | Identify which, if any, will join the stable contract. A direct macOS or ARM compiler is outside the tested native kit matrix. |

For each candidate retain a release record containing the source commit, clean build logs, archive digests, toolchain records, exact dependency versions and notices, signature verification, CI URLs, compatibility findings, performance comparisons, reviewer decisions, [external trial reports](trial.md) and restore evidence. Keep unresolved items visible. Rebuild and repeat the affected checks if any input changes.

## Candidate checks

Work in a clean checkout without credentials, on a trusted, reviewed commit. Record the exact revision, tool versions, OS, architecture and test logs. Run the commands in [status](status.md) and the editor suite. Review the CI matrix on Linux, macOS and Windows. A failed or missing required job blocks promotion.

- Compare reference execution, JavaScript, the selected native or WASI preview and, on supported x86-64 hosts, independent Core native code. [Conformance tests](../tests/conformance.rs) compare 42 signed operand pairs against independent values for division, remainder, precedence and branching. Invalid builds must preserve an existing JavaScript artifact. Broader syntax, browser behavior and API tests remain separate.
- Run `node scripts/audit-docs.mjs` from the repository root. It checks inline local Markdown paths against repository names including case. It cannot verify remote destinations, anchors, claims or completeness. Run executable examples and review the manual against the release diff.
- Run `node scripts/measure.mjs /absolute/path/to/gran` with Node and the wasm32-wasip1 target installed. Compare against [the baseline](../benchmarks/README.md) on the same idle machine. Repeat unexpected slowdowns three times with the same compiler flags. Investigate reproducible regressions and record any accepted tradeoff.
- Review dependency and permission changes, compiler outputs, host access, editor workspace trust and handling of invalid input. Record unresolved risks and mitigations. Obtain independent review for runtime or dependency changes before release.
- Run `cargo package --locked` and verify the archive builds. Run repository integration tests separately. The package omits the repository test harness. Rehearse upgrade and restore using trusted Git archives.

### Linux rollback rehearsal

```sh
mkdir -p target
git archive 46221ac010aa560104500c903240893399cd729b -o target/previous.tar
git archive HEAD -o target/candidate.tar
sh scripts/rollback.sh target/previous.tar target/candidate.tar
```

The [drill](../scripts/rollback.sh) builds separate locked binaries, switches one private command using an atomic rename, verifies its bytes and checks the same program in reference and native execution at each step. It refuses identical compiler binaries. The historic baseline exercises two distinct builds. For a real rollout also rehearse against the last distributed artifact. Keep that artifact and its verified digest until the candidate passes smoke tests. If rollout fails, stop distribution, restore the previous known-good executable, repeat the checks and publish an incident note through the approved release process. Never assume restoring the compiler will undo user data migrations.

## Independent trial required

Give an external developer [the trial sheet](trial.md) and a clean machine. Record redacted results against the exact candidate. Repeat after blocking fixes. Maintainer runs and automated tests cannot substitute for independent reports.

Before 1.0, require successful independent trials, reviewed stable semantics and support matrix, documented compatibility and migration evidence, reviewed security and performance findings, green candidate checks and a successful restore of the distributed artifacts. This document and CI do not authorize publishing or tagging a release.
