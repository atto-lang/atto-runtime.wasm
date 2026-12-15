// Host fixture authentication; Wasm only constructs canonical signed bytes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const module=new WebAssembly.Module(readFileSync(process.argv[2]));assert.deepEqual(WebAssembly.Module.imports(module),[]);
const w=new WebAssembly.Instance(module).exports;
const input=Buffer.from(w.memory.buffer,w.settled_input(),128),output=Buffer.from(w.memory.buffer,w.settled_output(),160);
const hash=b=>createHash('sha256').update(b).digest(),key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const plan=hash('fixture committed plan'),event=hash(Buffer.concat([Buffer.from('atto-fixture-event-v1\0'),plan])),digest=hash('committed transfer');
const scope=Buffer.concat([plan,event,digest]);scope.copy(input);
const ids=[1,2,3],pubs=[...ids,9].map(i=>createPublicKey(key(i)));
const settlement=i=>{const n=w.settlement(i);assert.equal(n,144);return Buffer.from(output.subarray(0,n))};
const publication=proof=>{hash(proof).copy(input,96);const n=w.publication();assert.equal(n,156);return Buffer.from(output.subarray(0,n))};
assert.equal(w.settlement(0),0);assert.equal(w.settlement(4),0);
const proof=Buffer.concat(ids.map(i=>sign(null,settlement(i),key(i)))),signature=sign(null,publication(proof),key(9));
assert.equal(hash(Buffer.concat([proof,signature])).toString('hex'),'cb846483173fb41f6477f93d9555a0776927dd60a21460c5ccdc6ec70c4447cb');
function admit(p,s){if(p.length!==192||s.length!==64)return false;return ids.every((i,j)=>verify(null,settlement(i),pubs[j],p.subarray(j*64,(j+1)*64)))&&verify(null,publication(p),pubs[3],s)}
assert(admit(proof,signature));
for(let bit=0;bit<512;bit++){
  const s=Buffer.from(signature);s[bit>>3]^=1<<(bit&7);assert(!admit(proof,s));
  for(let part=0;part<3;part++){
    const p=Buffer.from(proof);p[part*64+(bit>>3)]^=1<<(bit&7);assert(!admit(p,sign(null,publication(p),key(9))));
  }
}
assert(!admit(proof,sign(null,publication(proof),key(1))));assert(!admit(proof.subarray(0,128),signature));
const duplicate=Buffer.from(proof);proof.copy(duplicate,64,0,64);assert(!admit(duplicate,sign(null,publication(duplicate),key(9))));
for(const offset of [0,32,64]){
  input[offset]^=1;assert(!admit(proof,sign(null,publication(proof),key(9))));input[offset]^=1;
}
assert(admit(proof,signature));
console.log('WASM_SETTLED_PUBLICATION_PASS golden=1 bitflips=2048 scope=3 imports=0 guest_atto=0 host_crypto=1');
