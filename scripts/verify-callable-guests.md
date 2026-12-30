# Scalar callable guest qualification

Build the isolated ABI artifacts with the Callable scalar guest parity job
in atto-lang/atto-source.rs#2320. Verify the downloaded callable-guests ZIP
digest against the upload receipt. Extract into a fresh directory. Use the
registry from atto-lang/atto-platform-conformance#2395.

```sh
node scripts/verify-callable-guests.mjs /path/to/cases.tsv /path/to/guests
```

The runner requires the pinned registry, all 77 positive modules and no extra
files. It compares each isolated worker result with the registered i64 value.
The input digest passed to the worker protects the copied bytes. It cannot
authenticate artifact origin. The 25 compile-negative cases remain compiler
checks. Browser-default exports do not satisfy the isolated scalar ABI.
No runtime admission rules change.

For the extended 91-module archive, supply the second pinned registry too.

```sh
node scripts/verify-callable-guests.mjs /path/to/cases.tsv /path/to/guests /path/to/refs.tsv
```

The extension adds 14 executable cases and 13 compiler rejections.

For the full archive from atto-lang/atto-source.rs#2320 extract every Wasm file
and pass all three registries in order. The verifier requires exactly 98
successful modules, including the seven intrinsic controls. The compiler checks
the other 62 programs for rejection.

```sh
node scripts/verify-callable-guests.mjs cases.tsv guests refs.tsv intrinsics.tsv
```
