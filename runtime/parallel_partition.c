/* Freestanding wasm32 geometry primitive, not guest lowering or loan authority.
 * ABI: rows is an unsigned i64 bit pattern; workers and index are unsigned i32.
 * The inclusive boundary index may equal workers. Invalid inputs trap. */
unsigned long long partition_boundary(unsigned long long rows,
        unsigned workers, unsigned index) {
    if (workers == 0 || index > workers) __builtin_trap();
    const unsigned long long q = rows / workers, r = rows % workers;
    return q * index + (r * index) / workers;
}
