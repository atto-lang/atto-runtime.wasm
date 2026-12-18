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

/* input[0..64): lowercase hex instance scope; decision 0 commit, 1 abort. */
u32 reservation_message(u32 id,u32 read,u32 decision){
  static const u8 tag[]="atto-reservation-reference-v2/";
  static const u8 commit[]="commit",abort[]="abort";
  if(id>1||read<1||read>3||decision>1)return 0;
  for(u32 i=0;i<64;i++)if(!((input[i]>='0'&&input[i]<='9')||(input[i]>='a'&&input[i]<='f')))return 0;
  u32 n=sizeof tag-1;copy(out,tag,n);copy(out+n,input,64);n+=64;
  out[n++]='/';out[n++]=(u8)('0'+id);out[n++]='/';out[n++]=(u8)('0'+read);out[n++]='/';
  if(decision){copy(out+n,abort,sizeof abort-1);return n+sizeof abort-1;}
  copy(out+n,commit,sizeof commit-1);return n+sizeof commit-1;
}
