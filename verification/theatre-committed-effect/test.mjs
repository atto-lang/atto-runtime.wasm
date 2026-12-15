// Fixed public fixture keys; not production Raft evidence or guest execution.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const m=new WebAssembly.Module(readFileSync(process.argv[2]));assert.deepEqual(WebAssembly.Module.imports(m),[]);
const w=new WebAssembly.Instance(m).exports;
const input=Buffer.from(w.memory.buffer,w.effect_input(),5),output=Buffer.from(w.memory.buffer,w.effect_message(),115);
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const keys=[1,2,3,4,5].map(i=>createPublicKey(key(i)));
const scope=createHash('sha256').update('atto-theatre-raft-settlement-test-fixture-v1').digest();
const u64=v=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(v);return b};
const message=(r,e,d,k,i)=>Buffer.concat([Buffer.from('atto-committed-effect-fixture-v1\0'),Buffer.alloc(16,7),scope,Buffer.alloc(16,r),u64(e),u64(BigInt.asUintN(64,d)),Buffer.from([k,i])]);
function admit(r,e,d,p){
 input.fill(0);output.fill(0);
 try{
 if(!Number.isInteger(r)||r<1||r>3||e!==1n||d!==[-7n,7n,0n][r-1]||!Array.isArray(p)||p.length<3||p.length>5)return false;
 let trusted=0;
 for(const [i,v] of p.entries()){
  if(!v||!Number.isInteger(v.id)||v.id<1||v.id>5||!Buffer.isBuffer(v.sig)||v.sig.length!==64)return false;
  if(w.effect_encode(r,v.id)!==115)return false;
  assert.deepEqual(output,message(r,e,d,1,v.id));
  if(!verify(null,Buffer.from(output),keys[v.id-1],v.sig))return false;
  input[i]=v.id;trusted|=1<<i;
 }return w.effect_gate(p.length,trusted)===1;
 }finally{input.fill(0);output.fill(0)}
}
for(let resource=1;resource<=3;resource++){const delta=[-7n,7n,0n][resource-1];
const all=keys.map((_,i)=>({id:i+1,sig:sign(null,message(resource,1n,delta,1,i+1),key(i+1))}));
assert.equal(message(resource,1n,delta,1,1).length,115);
if(resource===1)assert.equal(all[0].sig.toString('hex'),'68006438130ef21b608ea4d859988705f497e47520a09e9ba811063d490cfb1f90d1bb2e39d4d6b40416b3d47504fe008bdff254a89b021f5effafd5c2481006');
for(let m=0;m<32;m++){const p=all.filter((_,i)=>m&(1<<i));assert.equal(admit(resource,1n,delta,p),p.length>=3)}
const p=all.slice(0,3);
const other=resource===1?2:1;assert(!admit(other,1n,[-7n,7n,0n][other-1],p));assert(!admit(resource,2n,delta,p));assert(!admit(resource,1n,delta+1n,p));
assert(!admit(resource,1n,delta,[p[0],p[0],p[2]]));
for(let bit=0;bit<512;bit++){const sig=Buffer.from(p[1].sig);sig[bit>>3]^=1<<(bit&7);assert(!admit(resource,1n,delta,[p[0],{id:2,sig},p[2]]))}
for(const bad of [null,{id:0,sig:p[1].sig},{id:6,sig:p[1].sig},{id:2,sig:Buffer.alloc(63)},{id:2,sig:Buffer.alloc(65)},{id:2,sig:sign(null,message(resource,1n,delta,2,2),key(2))}])assert(!admit(resource,1n,delta,[p[0],bad,p[2]]));
assert(admit(resource,1n,delta,p));assert(input.every(b=>b===0)&&output.every(b=>b===0));
const badProof=[p[0],{id:2,sig:Buffer.alloc(64)},p[2]];assert(!admit(resource,1n,delta,badProof));assert(input.every(b=>b===0)&&output.every(b=>b===0));
}
input.set([1,2,3,0,0]);assert.equal(w.effect_gate(3,3),0);assert.equal(w.effect_gate(3,7),1);assert.equal(w.effect_gate(3,15),0);input[2]=1;assert.equal(w.effect_gate(3,7),0);
console.log('WASM_COMMITTED_EFFECT_PROOF_PASS resources=3 subsets=96 bitflips=1536 malformed=18 cleanup=6 golden=1 guest_atto=0');
