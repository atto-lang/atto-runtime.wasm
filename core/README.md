# Files in `core`

`error.atto`, `types.atto` and `perf_policy.atto` are pinned copies from
[atto-common-source](https://github.com/atto-lang/atto-common-source/tree/main/stdlib/core).
Change them there, then update the pin in `vendor/atto-stdlib/lock.json`.

`option.atto` and `result.atto` are local. See [OPTION_RESULT_STATUS.md](OPTION_RESULT_STATUS.md).

`slice`, `iter` and `cmp` are not in this repository. Guest programs get them
from the compiler: `import module cmp from "atto.core/cmp";`. The browser
compiler comes from `atto-source.rs`, which pins the shared files.
