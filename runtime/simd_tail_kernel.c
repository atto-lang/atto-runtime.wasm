/* Bounded wasm32 SIMD host primitive, not Atto source lowering.
 * Fixed buffers make this qualification independent of allocator ownership. */
#include <wasm_simd128.h>
#define CAPACITY 1024u
static unsigned source[CAPACITY + 4];
static unsigned target[CAPACITY + 4];
unsigned *source_buffer(void) { return source; }
unsigned *target_buffer(void) { return target; }
void add_rows(unsigned rows) {
    if (rows > CAPACITY) __builtin_trap();
    unsigned i = 0;
    for (; rows - i >= 4; i += 4) {
        v128_t a = wasm_v128_load(source + i);
        v128_t b = wasm_v128_load(target + i);
        wasm_v128_store(target + i, wasm_i32x4_add(a, b));
    }
    for (; i < rows; ++i) target[i] += source[i];
}
