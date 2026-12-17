// Trusted host authenticates immutable receipt snapshots before Wasm selection.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const mod=new WebAssembly.Module(readFileSync(process.argv[2]));
assert.deepEqual(WebAssembly.Module.imports(mod),[]);
const e=new WebAssembly.Instance(mod).exports;
const at=(p,n)=>Buffer.from(e.memory.buffer,p,n);
const rec=at(e.vote_records(),325),ballot=at(e.vote_ballot(),8),fallback=at(e.vote_fallback(),32),selected=at(e.vote_selected(),32);
const fill=(n,i)=>Buffer.alloc(n,i),id=i=>fill(16,i),ids=[1,2,3,4,5],domain=id(7);
const keys=ids.map(i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),fill(32,i)]),format:'der',type:'pkcs8'}));
const pubs=keys.map(k=>createPublicKey(k)),raw=pubs.map(k=>k.export({format:'der',type:'spki'}).subarray(-32));
const roster=createHash('sha256').update(Buffer.concat([Buffer.from('atto-reference-roster-v1'),domain,Buffer.of(5),...ids.flatMap(i=>[id(i),raw[i-1]])])).digest();
assert.equal(roster.toString('hex'),'94a82823d4e500a409bc33691f09328b0ff5bcfd5340d509aee51ecf5e4fa01e');
const u64=x=>{let b=Buffer.alloc(8);b.writeBigUInt64BE(x);return b};
const max=(1n<<64n)-1n,A=fill(32,8),B=fill(32,9);
const message=r=>Buffer.concat([Buffer.from('atto-reference-vote-v1'),Buffer.of(1),domain,roster,r.subarray(0,r[24]?65:25)]);
function make(i,b,p=0n,v=Buffer.alloc(32)){
  const r=Buffer.concat([id(i),u64(b),Buffer.of(p?1:0),u64(p),v]);
  return {r,sig:sign(null,message(r),keys[i-1])};
}
assert.equal(make(1,1n).sig.toString('hex'),'d519066fe39757c329c6dcdc0bfa8adec98e669fe321cb2102d6902acd3abf2c324fbe30cf0bddd14be7accd6cafbc59dc8ad73654c5052a0c1500da86873a00');
assert.equal(make(3,max,1n,A).sig.toString('hex'),'0ad3946e266215ee482d27b2e9d9380cf149395cab3f626cd8df68e7c600666fe395a573e95e05d6d75b692b2342de75d7012af28fc772208eb598e4ceefe608');
function select(b,v,proof){
  // Private buffers: clear on every attempt, including early host rejection.
  rec.fill(0);ballot.fill(0);fallback.fill(0);selected.fill(0);
  if(typeof b!=='bigint'||b<=0n||b>max||!Buffer.isBuffer(v)||v.length!==32||
     !Array.isArray(proof)||proof.length<3||proof.length>5)return null;
  // Check size before copying. No partial copy, truncation or stale fallback.
  for(const x of proof)if(!x||!Buffer.isBuffer(x.r)||x.r.length!==65||
      !Buffer.isBuffer(x.sig)||x.sig.length!==64)return null;
  const copy=proof.map(x=>({r:Buffer.from(x.r),sig:Buffer.from(x.sig)}));
  for(const {r,sig} of copy){
    const key=pubs[r[0]-1];
    if(!key||!verify(null,message(r),key,sig))return null;
  }
  u64(b).copy(ballot);v.copy(fallback);
  copy.forEach(({r},i)=>r.copy(rec,i*65));
  return e.vote_select(copy.length)?Buffer.from(selected):null;
}
const first=ids.map(i=>make(i,1n));
const next=ids.map(i=>make(i,max,i===3?1n:0n,i===3?A:Buffer.alloc(32)));
for(let mask=0;mask<32;mask++){
  const subset=first.filter((_,i)=>mask&(1<<i)),later=next.filter((_,i)=>mask&(1<<i));
  assert.deepEqual(select(1n,B,subset),subset.length>=3?B:null);
  assert.deepEqual(select(max,B,later),later.length>=3?(mask&4?A:B):null);
}
assert.deepEqual(select(max,B,[next[4],next[2],next[3]]),A);
assert.equal(select(max,B,[next[2],next[2],next[3]]),null);
assert.equal(select(max,B,[next[2],make(4,max,1n,B),next[4]]),null);
assert.equal(select(max,B,[make(1,max,2n,A),make(2,max,1n,A),make(3,max,1n,B)]),null);
assert.equal(select(1n,B,[make(1,1n,2n,A),first[1],first[2]]),null);
assert.equal(select(max,B,[first[0],next[2],next[3]]),null);
const bad=next.slice(2);for(let bit=0;bit<512;bit++){const sig=Buffer.from(bad[0].sig);sig[bit>>3]^=1<<(bit&7);assert.equal(select(max,B,[{...bad[0],sig},bad[1],bad[2]]),null)}
const absent=make(4,max);absent.r[64]=1;assert.equal(select(max,B,[next[2],absent,next[4]]),null);
assert.deepEqual(selected,Buffer.alloc(32));
console.log('WASM_VOTER_SELECTION_PASS subsets=64 bitflips=512 goldens=2 guest_atto=0');

const valid=[next[2],next[3],next[4]];
const malformed=[
  [max,Buffer.alloc(31),valid],[max,Buffer.alloc(33),valid],
  [0n,B,valid],[-1n,B,valid],[max+1n,B,valid],[1,B,valid],
  [max,B,null],[max,B,[valid[0],valid[1],null]],
  [max,B,[{...valid[0],r:Buffer.alloc(64)},valid[1],valid[2]]],
  [max,B,[{...valid[0],r:Buffer.alloc(1<<20)},valid[1],valid[2]]],
  [max,B,[{...valid[0],sig:Buffer.alloc(63)},valid[1],valid[2]]],
  [max,B,[{...valid[0],sig:Buffer.alloc(65)},valid[1],valid[2]]],
  [max,B,[{...valid[0],sig:Buffer.alloc(64)},valid[1],valid[2]]],
  [max,B,[valid[0],valid[1]]],
];
for(const args of malformed){
  assert.deepEqual(select(max,B,valid),A);
  assert.equal(select(...args),null);
  assert.deepEqual(selected,Buffer.alloc(32));
  assert.deepEqual(fallback,Buffer.alloc(32));
  assert.deepEqual(rec,Buffer.alloc(325));
}
assert.deepEqual(select(max,B,valid),A);
console.log('WASM_VOTER_BOUNDARY_PASS malformed=14 stale_output=0 guest_atto=0');
