#!/usr/bin/env bash
set -euo pipefail
test "$(git hash-object tests/fixtures/philox-cursor-normal.atto)" = 9bf50a2d7f3c00c40798e2e6a31a0f6ae8511030
test "$(git hash-object tests/fixtures/philox-cursor-carry.atto)" = 74af538bdd9d2342464ccabeaa3fead344d7c9ff
test "$(git hash-object tests/fixtures/philox-cursor-terminal.atto)" = baf9c9c824afd52496316d9b3366ef4ec2ea3eb1
export GIT_TERMINAL_PROMPT=0
work="$(mktemp -d "$RUNNER_TEMP/philox.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
git init "$work/llvm"
git -C "$work/llvm" -c credential.helper= -c http.extraHeader= fetch --no-tags --depth=1 https://github.com/atto-lang/atto-source.llvm.git 6e5fa3c4dfb7aa3c59c735a8012eccbdc910037c
git -C "$work/llvm" checkout --detach FETCH_HEAD
test "$(git -C "$work/llvm" rev-parse HEAD)" = 6e5fa3c4dfb7aa3c59c735a8012eccbdc910037c
test "$(git -C "$work/llvm" rev-parse 'HEAD^{tree}')" = 78e62fb95f0dec906f1c4a2ea950a5b74598dc2b
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends clang clang-18 libclang-rt-18-dev-wasm32 llvm-dev lld cmake ninja-build
cmake -G Ninja -S "$work/llvm" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=ON -DLLVM_DIR="$(llvm-config --cmakedir)"
cmake --build "$work/build" --target oreslang-llvmc --parallel 2
git -C "$work/llvm" diff --exit-code HEAD --
export PHILOX_LLVM_COMPILER="$work/build/oreslang-llvmc"
export PHILOX_LLVM_COMPILER_SHA256="$(sha256sum "$PHILOX_LLVM_COMPILER" | cut -d' ' -f1)"
mapfile -t builtin_candidates < <(dpkg -L libclang-rt-18-dev-wasm32 | grep -E '/libclang_rt[.]builtins-wasm32[.]a$')
test "${#builtin_candidates[@]}" = 1
export PHILOX_WASM_BUILTINS="$(realpath -e "${builtin_candidates[0]}")"
printf 'COMPILER_RT_ARCHIVE %s\n' "$PHILOX_WASM_BUILTINS"
dpkg-query -W libclang-rt-18-dev-wasm32
test -f "$PHILOX_WASM_BUILTINS"
export PHILOX_WASM_BUILTINS_SHA256="$(sha256sum "$PHILOX_WASM_BUILTINS" | cut -d' ' -f1)"
node --test tests/philox-scalar-cursor.test.mjs | tee "$work/receipt"
for scenario in normal carry terminal; do grep -Fx "# PHILOX_SCALAR_CURSOR_PASS scenario=$scenario" "$work/receipt"; done
grep -Fx '# pass 3' "$work/receipt"
grep -Fx '# fail 0' "$work/receipt"
grep -Fx '# skipped 0' "$work/receipt"
git diff --exit-code HEAD --
echo PHILOX_SCALAR_CURSOR_ALL_PASS words=23 sequences=3
