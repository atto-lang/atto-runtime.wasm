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

function reservationCertificateTest(message){
  const scope='f5a5c89b9dc480de4742fc69e22dbebd441ffe8548da5c73d8cff2af2ce03a61',keys=[1,2,3,4,5].map(i=>createPublicKey(key(i)));
  function certify(s,id,read,decision,proof){
    if(!/^[0-9a-f]{64}$/.test(s)||!Number.isInteger(id)||id<0||id>1||!Number.isInteger(read)||read<1||read>3||!['commit','abort'].includes(decision)||proof.length<3||proof.length>5)return false;
    const m=message(s,id,read,decision),seen=new Set();
    for(const {i,sig} of proof){if(!Number.isInteger(i)||i<1||i>5||seen.has(i)||sig.length!==64||!verify(null,m,keys[i-1],sig))return false;seen.add(i)}
    return true;
  }
  const votes=keys.map((_,j)=>({i:j+1,sig:sign(null,message(scope,0,3,'commit'),key(j+1))}));
  assert.equal(votes[0].sig.toString('hex'),'3cd0f806079bfe410edfc9f80325e50bd2f34c29498022067edd017ac4bb73ce8c41620ad6d1ed899f23cd827d8edf1bf5dc7a7fa37669d33bdebc25342b2703');
  for(let mask=0;mask<32;mask++){const proof=votes.filter((_,j)=>mask&(1<<j));assert.equal(certify(scope,0,3,'commit',proof),proof.length>=3)}
  const good=votes.slice(0,3);
  for(const args of [['0'.repeat(64),0,3,'commit'],[scope,1,3,'commit'],[scope,0,2,'commit'],[scope,0,3,'abort']])assert(!certify(...args,good));
  assert(!certify(scope,0,3,'commit',[good[0],good[0],good[2]]));
  for(let bit=0;bit<512;bit++){const sig=Buffer.from(good[1].sig);sig[bit>>3]^=1<<(bit&7);assert(!certify(scope,0,3,'commit',[good[0],{i:2,sig},good[2]]))}
  const abort=good.map(({i})=>({i,sig:sign(null,message(scope,0,3,'abort'),key(i))}));
  assert(certify(scope,0,3,'abort',abort));assert(!certify(scope,0,3,'commit',abort));assert(certify(scope,0,3,'commit',good));
  console.log('RESERVATION_INSTANCE_CERTIFICATE_PASS subsets=32 bitflips=512 cross_scope=4 abort=1 guest_atto=0');
}

reservationCertificateTest((s,id,read,decision)=>{
  Buffer.from(s).copy(input);const n=w.reservation_message(id,read,decision==='abort'?1:0);
  const expected=Buffer.from('atto-reservation-reference-v2/'+s+'/'+id+'/'+read+'/'+decision);
  assert.equal(n,expected.length);const actual=Buffer.from(output.subarray(0,n));assert.deepEqual(actual,expected);return actual;
});
Buffer.from('f5a5c89b9dc480de4742fc69e22dbebd441ffe8548da5c73d8cff2af2ce03a61').copy(input);
assert.equal(w.reservation_message(2,3,0),0);assert.equal(w.reservation_message(0,0,0),0);
assert.equal(w.reservation_message(0,4,0),0);assert.equal(w.reservation_message(0,3,2),0);
input[0]=65;assert.equal(w.reservation_message(0,3,0),0);
