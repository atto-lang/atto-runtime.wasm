/* HOST WITNESS: Wasm encodes bounded historical manifest and ACK bytes. */
typedef unsigned char u8;
typedef unsigned int u32;
static u8 in[185],out[224];
static void copy(u8 *d,const u8 *s,u32 n){for(u32 i=0;i<n;i++)d[i]=s[i];}
u8 *roster_input(void){return in;}
u8 *roster_output(void){return out;}
u32 manifest(void){
    static const u8 tag[]="atto-fixture-roster-v1";
    u32 n=sizeof tag;
    /* scope32, sequence8, digest32, count1, two entries of 56 bytes */
    if(in[72]!=2)return 0;
    for(u32 i=0;i<2;i++){
        u32 start=73+i*56;u8 nonzero=0;
        for(u32 j=0;j<16;j++)if(in[start+j]!=i+1)return 0;
        for(u32 j=16;j<24;j++)nonzero|=in[start+j];
        if(!nonzero)return 0;
    }
    u8 diff=0;for(u32 j=0;j<32;j++)diff|=in[97+j]^in[153+j];if(!diff)return 0;
    copy(out,tag,n);copy(out+n,in,185);return n+185;
}
u32 ack(void){
    static const u8 tag[]="atto-fixture-roster-ack-v1";
    u32 n=sizeof tag;copy(out,tag,n);copy(out+n,in,88);return n+88;
}
