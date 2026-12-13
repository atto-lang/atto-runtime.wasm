/* Freestanding bounded host reference; not Atto source lowering.
 * Adjacent pair sums in binary64 with odd node promotion. */
#include <wasm_simd128.h>
#define CAPACITY 1024u
static double input[CAPACITY];
static double scratch[CAPACITY];
double *reduction_input(void) { return input; }
double fixed_tree_sum(unsigned rows) {
    if (rows > CAPACITY) __builtin_trap();
    if (rows == 0) return 0.0;
    for (unsigned i=0;i<rows;++i) scratch[i]=input[i];
    unsigned n=rows;
    while(n>1) {
        unsigned pairs=n/2, i=0;
        for (; pairs-i>=2; i+=2) {
            v128_t a=wasm_v128_load(scratch+2*i);
            v128_t b=wasm_v128_load(scratch+2*i+2);
            v128_t even=wasm_i64x2_shuffle(a,b,0,2);
            v128_t odd=wasm_i64x2_shuffle(a,b,1,3);
            wasm_v128_store(scratch+i,wasm_f64x2_add(even,odd));
        }
        for (;i<pairs;++i) scratch[i]=scratch[2*i]+scratch[2*i+1];
        if(n%2) scratch[pairs]=scratch[n-1];
        n=pairs+n%2;
    }
    return scratch[0];
}
