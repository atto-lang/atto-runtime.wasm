/* Freestanding quota geometry, not an allocator or guest permission.
 * Raw wasm ABI: extent/quota unsigned i64; alignment/profile unsigned i32.
 * 0 = occupied, 1 = aligned reservation. Invalid metadata traps. */
unsigned layout_quota_admits(unsigned long long extent,
        unsigned alignment, unsigned long long quota, unsigned profile) {
    if (alignment == 0 || alignment > 4096 || (alignment & (alignment - 1)) || profile > 1)
        __builtin_trap();
    if (profile == 0) return extent <= quota;
    /* Round the budget down, avoiding an overflowing rounded extent. */
    return extent <= quota - quota % alignment;
}
