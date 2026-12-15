/* Freestanding Wasm canonical fixture messages. Host authenticates signatures. */
typedef unsigned char u8;
typedef unsigned int u32;
static u8 input[128],out[160];
static void copy(u8 *d,const u8 *s,u32 n){for(u32 i=0;i<n;i++)d[i]=s[i];}
u8 *settled_input(void){return input;}
u8 *settled_output(void){return out;}
u32 settlement(u32 id){
  static const u8 tag[]="atto-fixture-settled-v1";
  static const u8 epoch[]={0,32,0,0,0,0,0,1};
  if(id<1||id>3)return 0;
  u32 n=sizeof tag;copy(out,tag,n);copy(out+n,input,96);n+=96;
  for(u32 i=0;i<16;i++)out[n++]=(u8)id;
  copy(out+n,epoch,8);return n+8;
}
u32 publication(void){
  static const u8 tag[]="atto-fixture-publication-v1";
  u32 n=sizeof tag;copy(out,tag,n);copy(out+n,input,128);return n+128;
}
