/* Fixed five-voter prepare selection. Private synchronous host owns memory
 * and authenticates exact record bytes. No durable state or Raft in guest. */
typedef unsigned char u8;
typedef unsigned int u32;
static u8 records[5*65], ballot[8], fallback[32], selected[32];
u8 *vote_records(void){return records;}
u8 *vote_ballot(void){return ballot;}
u8 *vote_fallback(void){return fallback;}
u8 *vote_selected(void){return selected;}
static int cmp(const u8 *a,const u8 *b,u32 n){for(u32 i=0;i<n;i++)if(a[i]!=b[i])return a[i]<b[i]?-1:1;return 0;}
static int nonzero(const u8 *a,u32 n){for(u32 i=0;i<n;i++)if(a[i])return 1;return 0;}
static void copy(u8 *a,const u8 *b,u32 n){for(u32 i=0;i<n;i++)a[i]=b[i];}
int vote_select(u32 n){
  for(u32 i=0;i<32;i++)selected[i]=0;
  if(n<3||n>5||!nonzero(ballot,8))return 0;
  u32 seen=0;const u8 *best=0;
  for(u32 i=0;i<n;i++){
    const u8 *r=records+i*65;u32 id=r[0];
    if(id<1||id>5||cmp(r+16,ballot,8)||r[24]>1)return 0;
    for(u32 j=1;j<16;j++)if(r[j]!=id)return 0;
    if(seen&(1u<<id))return 0;
    seen|=1u<<id;
    if(!r[24]){if(nonzero(r+25,40))return 0;continue;}
    if(!nonzero(r+25,8)||cmp(r+25,ballot,8)>0)return 0;
    for(u32 j=0;j<i;j++){
      const u8 *p=records+j*65;
      if(p[24]&&!cmp(r+25,p+25,8)&&cmp(r+33,p+33,32))return 0;
    }
    if(!best||cmp(r+25,best+25,8)>0)best=r;
  }
  copy(selected,best?best+33:fallback,32);return 1;
}
