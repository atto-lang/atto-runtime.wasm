/* HOST_ONLY shared-memory Wasm, fixed trusted slots and store-local revisions.
 * Init only before workers start; each caller exclusively owns its output slot.
 */
typedef unsigned long long U64;
#define N 2
#define MAX (~0ULL)
#define LOAD(p) __atomic_load_n((p),__ATOMIC_SEQ_CST)
#define STORE(p,v) __atomic_store_n((p),(v),__ATOMIC_SEQ_CST)
static U64 tickets[N], cells[2][2], outputs[N][2];
static unsigned gate, active, pending, old, cursor, watching;
static U64 observed;
static int enter(void) {return !__atomic_exchange_n(&gate,1,__ATOMIC_SEQ_CST);}
static void leave(void) {STORE(&gate,0);}
void init(U64 rev,U64 value) {
    for(unsigned i=0;i<N;i++) STORE(&tickets[i],0);
    for(unsigned i=0;i<2;i++){STORE(&cells[i][0],rev);STORE(&cells[i][1],value);}
    STORE(&active,0);STORE(&gate,0);pending=0;
}
unsigned read_snapshot(unsigned id) {
    if(id>=N)return 0;
    U64 t=LOAD(&tickets[id]);
    if((t&1)||t>=MAX-1||!__atomic_compare_exchange_n(&tickets[id],&t,t+1,0,__ATOMIC_SEQ_CST,__ATOMIC_SEQ_CST))return 0;
    unsigned a=LOAD(&active);
    outputs[id][0]=LOAD(&cells[a][0]);outputs[id][1]=LOAD(&cells[a][1]);
    STORE(&tickets[id],t+2);return 1;
}
U64 read_revision(unsigned id){return id<N?outputs[id][0]:0;}
U64 read_value(unsigned id){return id<N?outputs[id][1]:0;}
/* published=1, stale=2, exhausted=3, repair_pending=4, busy=5 */
unsigned publish(U64 expected,U64 value) {
    if(!enter())return 5;
    unsigned a=LOAD(&active),result;
    U64 revision=LOAD(&cells[a][0]);
    if(expected!=revision)result=2;
    else if(revision==MAX)result=3;
    else if(pending)result=4;
    else {
        old=a;cursor=0;watching=0;
        STORE(&cells[1-a][0],revision+1);STORE(&cells[1-a][1],value);
        pending=1;STORE(&active,1-a);result=1;
    }
    leave();return result;
}
/* idle=0, waiting=1, repaired=2, busy=3 */
unsigned step(void) {
    if(!enter())return 3;
    if(!pending){leave();return 0;}
    while(cursor<N){
        if(!watching){observed=LOAD(&tickets[cursor]);watching=1;}
        if((observed&1)&&LOAD(&tickets[cursor])==observed){leave();return 1;}
        cursor++;watching=0;
    }
    STORE(&cells[old][0],LOAD(&cells[1-old][0]));STORE(&cells[old][1],LOAD(&cells[1-old][1]));
    pending=0;leave();return 2;
}
