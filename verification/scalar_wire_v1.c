/* HOST_ONLY executable Wasm reference. No Atto compiler or production ABI claim. */
#include <stdint.h>
uint64_t normalize(uint64_t x) {
    return (x & UINT64_C(0x7ff0000000000000)) == UINT64_C(0x7ff0000000000000)
        && (x & UINT64_C(0x000fffffffffffff)) != 0
        ? UINT64_C(0x7ff8000000000000) : x;
}
int32_t admitted(uint64_t x) { return normalize(x) == x; }
int32_t bool_tag(uint32_t x) { return x <= 1 ? (int32_t)x : -1; }
uint32_t wire_byte(uint64_t x, uint32_t index) {
    if(index >= 8) return 256;
    return (uint32_t)((normalize(x) >> (index * 8)) & UINT64_C(255));
}
