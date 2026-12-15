/* HOST_ONLY shared-memory Wasm, fixed trusted slots and store-local revisions.
 * Init only before workers start; each caller exclusively owns its output slot.
 */
typedef unsigned long long U64;
#define N 2
#define MAX (~0ULL)
#define LOAD(p) __atomic_load_n((p),__ATOMIC_SEQ_CST)
#define STORE(p,v) __atomic_store_n((p),(v),__ATOMIC_SEQ_CST)
static U64 tickets[N], cells[2][9], outputs[N][9];
static unsigned gate, active, pending, old, cursor, watching;
static U64 observed;
static int enter(void) {return !__atomic_exchange_n(&gate,1,__ATOMIC_SEQ_CST);}
static void leave(void) {STORE(&gate,0);}
void init(U64 rev,U64 k0,U64 v0,U64 k1,U64 v1,U64 k2,U64 v2,U64 k3,U64 v3) {
    for(unsigned i=0;i<N;i++) STORE(&tickets[i],0);
    U64 data[9]={rev,k0,v0,k1,v1,k2,v2,k3,v3};
    for(unsigned i=0;i<2;i++)for(unsigned j=0;j<9;j++)STORE(&cells[i][j],data[j]);
    STORE(&active,0);STORE(&gate,0);pending=0;
}
unsigned read_snapshot(unsigned id) {
    if(id>=N)return 0;
    U64 t=LOAD(&tickets[id]);
    if((t&1)||t>=MAX-1||!__atomic_compare_exchange_n(&tickets[id],&t,t+1,0,__ATOMIC_SEQ_CST,__ATOMIC_SEQ_CST))return 0;
    unsigned a=LOAD(&active);
    for(unsigned j=0;j<9;j++)outputs[id][j]=LOAD(&cells[a][j]);
    STORE(&tickets[id],t+2);return 1;
}
U64 read_revision(unsigned id){return id<N?outputs[id][0]:0;}
U64 read_value(unsigned id,unsigned index){return id<N&&index<8?outputs[id][index+1]:0;}
/* published=1, stale=2, exhausted=3, repair_pending=4, busy=5 */
unsigned publish(U64 expected,U64 k0,U64 v0,U64 k1,U64 v1,U64 k2,U64 v2,U64 k3,U64 v3) {
    U64 data[8]={k0,v0,k1,v1,k2,v2,k3,v3},prev=0;unsigned ended=0;
    for(unsigned i=0;i<8;i+=2){U64 k=data[i],v=data[i+1];if(!k){if(v)return 0;ended=1;}else if(ended||k<=prev)return 0;else prev=k;}
    if(!enter())return 5;
    unsigned a=LOAD(&active),result;
    U64 revision=LOAD(&cells[a][0]);
    if(expected!=revision)result=2;
    else if(revision==MAX)result=3;
    else if(pending)result=4;
    else {
        old=a;cursor=0;watching=0;
        STORE(&cells[1-a][0],revision+1);for(unsigned j=0;j<8;j++)STORE(&cells[1-a][j+1],data[j]);
        pending=1;STORE(&active,1-a);result=1;
    }
    leave();return result;
}
/* idle=0, waiting=1, repaired=2, busy=3, pending=4 */
unsigned step_budgeted(unsigned max_slots) {
    if(!enter())return 3;
    if(!pending){leave();return 0;}
    if(!max_slots){leave();return 4;}
    unsigned scanned=0;
    while(cursor<N&&scanned<max_slots){
        scanned++;
        if(!watching){observed=LOAD(&tickets[cursor]);watching=1;}
        if((observed&1)&&LOAD(&tickets[cursor])==observed){leave();return 1;}
        cursor++;watching=0;
    }
    if(cursor<N){leave();return 4;}
    for(unsigned j=0;j<9;j++)STORE(&cells[old][j],LOAD(&cells[1-old][j]));
    pending=0;leave();return 2;
}
unsigned step(void){return step_budgeted(N);}
