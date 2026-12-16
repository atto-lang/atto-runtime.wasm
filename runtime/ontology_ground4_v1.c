#include <stdint.h>

/* Host/runtime primitive: four zero-arity atoms, 64 distinct positive rules.
 * Rule id = head*16 + body-mask. Trace ids packed low-first in six-bit slots.
 * Result low 2 bits: 0 invalid, 1 indeterminate, 2 complete. Only COMPLETE
 * returns known mask (bits 2..5) and logical work (bits 6..31).
 * No imports, allocation, pointers, memory access to caller input, or authority.
 * A typed wire decoder and Atto guest lowering are deliberately outside scope. */
static uint32_t pop(uint32_t x) {
    uint32_t n = 0;
    while (x != 0u) { n += x & 1u; x >>= 1u; }
    return n;
}
static int charge(uint32_t *work, uint32_t max_work) {
    if (*work >= max_work) return 0;
    ++*work;
    return 1;
}
uint32_t verify_ground4(uint32_t r0, uint32_t r1, uint32_t r2, uint32_t r3,
                       uint32_t initial, uint32_t trace, uint32_t steps,
                       uint32_t max_facts, uint32_t max_work) {
    if ((r0 | r1 | r2 | r3) > 65535u || initial > 15u || steps > 4u ||
        max_facts > 4096u || max_work > 1000000u ||
        (trace >> (steps * 6u)) != 0u) return 0u;
    const uint32_t rules[4] = {r0, r1, r2, r3};
    uint32_t work = 0, known = initial, count = pop(initial);
    for (uint32_t i = 0; i < count; ++i) {
        if (!charge(&work, max_work) || i >= max_facts) return 1u;
    }
    for (uint32_t h = 0; h < 4u; ++h) {
        for (uint32_t b = 0; b < 16u; ++b) {
            if ((rules[h] & (1u << b)) && !charge(&work, max_work)) return 1u;
        }
    }
    for (uint32_t i = 0; i < steps; ++i) {
        if (!charge(&work, max_work)) return 1u;
        const uint32_t id = trace & 63u, h = id >> 4u, b = id & 15u;
        trace >>= 6u;
        const uint32_t head = 1u << h;
        if (!(rules[h] & (1u << b)) || (known & b) != b || (known & head)) return 0u;
        if (count >= max_facts) return 1u;
        known |= head;
        ++count;
    }
    for (uint32_t h = 0; h < 4u; ++h) {
        for (uint32_t b = 0; b < 16u; ++b) {
            if (!(rules[h] & (1u << b))) continue;
            if (!charge(&work, max_work) || !charge(&work, max_work)) return 1u;
            if ((known & b) == b && !(known & (1u << h))) return 0u;
        }
    }
    for (uint32_t i = 0; i < count; ++i) if (!charge(&work, max_work)) return 1u;
    return 2u | (known << 2u) | (work << 6u);
}
