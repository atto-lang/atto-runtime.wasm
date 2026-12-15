// HOST_ONLY: shared-memory Wasm metadata batches, trusted facade/slots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
const MAX=(1n<<64n)-1n,N=2,ROUNDS=5000;
const empty=()=>Array(8).fill(0n);
const initial=()=>[1n,0n,2n,MAX,3n,0n,4n,MAX];
function valid(t){
  if(!Array.isArray(t)||t.length!==8)return false;
  let prev=0n,ended=false;
  for(let i=0;i<8;i+=2){
    const k=t[i],v=t[i+1];
    if(typeof k!=='bigint'||typeof v!=='bigint'||k<0n||k>MAX||v<0n||v>MAX)return false;
    if(k===0n){if(v!==0n)return false;ended=true;}else if(ended||k<=prev)return false;else prev=k;
  }return true;
}
// Capture each input word once before validating; never call caller-owned
// slice/iterator methods or run caller accessors under the writer gate.
function copyTable(t){
  try{
    if(!Array.isArray(t)||t.length!==8)return null;
    const copy=[];
    for(let i=0;i<8;i++)copy[i]=t[i];
    return valid(copy)?copy:null;
  }catch{return null;}
}
function nextTable(v,id){
  assert(valid(v.table));const t=v.table.slice();
  assert.equal(t[3],MAX^t[1]);assert.equal(t[7],MAX^t[5]);
  const k=id*4+1;t[k]++;t[k+2]=MAX^t[k];return t;
}
async function checks(make){
  const a=await make(0n,empty()),b=await make(0n,empty()),t=a.read(0);
  assert.equal(b.publish(t,initial()),'foreign');assert.equal(a.publish({...t},initial()),'foreign');
  for(const bad of [[1n,1n,1n,2n,0n,0n,0n,0n],[2n,1n,1n,2n,0n,0n,0n,0n],[0n,1n,0n,0n,0n,0n,0n,0n],[0n,0n,1n,1n,0n,0n,0n,0n],[]]){
    assert.equal(a.publish(t,bad),'invalid');assert.deepEqual(a.read(0).table,empty());
  }
  const input=initial();assert.equal(a.publish(t,input),'published');input.fill(0n);
  const f=a.read(0);assert.deepEqual(f.table,initial());assert.throws(()=>{f.table[0]=99n;},TypeError);
  assert.equal(a.publish(f,empty()),'repair_pending');assert.equal(a.step(),'repaired');
  assert.equal(a.publish(f,empty()),'published');assert.equal(a.step(),'repaired');assert.equal(a.publish(t,initial()),'stale');
  const bounded=await make(0n,empty());
  assert.equal(bounded.publish(bounded.read(0),initial()),'published');
  for(const bad of [-1,NaN,Infinity,1.5,2**53,2n,{valueOf(){throw Error('coercion');}}]){
    assert.throws(()=>bounded.stepBudgeted(bad),RangeError);
  }
  assert.equal(bounded.stepBudgeted(0),'pending');
  assert.equal(bounded.stepBudgeted(1),'pending');
  assert.equal(bounded.publish(bounded.read(0),empty()),'repair_pending');
  assert.equal(bounded.stepBudgeted(1),'repaired');
  assert.equal(bounded.stepBudgeted(0),'idle');
  assert.deepEqual(bounded.read(0),{revision:1n,table:initial()});
  const e=await make(MAX,empty());assert.equal(e.publish(e.read(0),initial()),'exhausted');
  // Caller-controlled copying must not substitute a different batch after validation.
  const h=await make(0n,empty()),h0=h.read(0),input2=initial();
  input2.slice=()=>[0n,1n,0n,0n,0n,0n,0n,0n];
  input2[Symbol.iterator]=function*(){yield 1n;yield MAX+2n;yield* [2n,MAX,3n,0n,4n,MAX];};
  assert.equal(h.publish(h0,input2),'published');
  assert.deepEqual(h.read(0),{revision:1n,table:initial()});assert.equal(h.step(),'repaired');
  let accesses=0;const changing=initial();
  Object.defineProperty(changing,'1',{get(){return ++accesses===1?7n:MAX+1n;}});
  assert.equal(h.publish(h.read(0),changing),'published');
  assert.equal(accesses,1);const expected=initial();expected[1]=7n;
  assert.deepEqual(h.read(0),{revision:2n,table:expected});assert.equal(h.step(),'repaired');
  const throwing=initial();Object.defineProperty(throwing,'1',{get(){throw Error('caller getter');}});
  assert.equal(h.publish(h.read(0),throwing),'invalid');
  const revoked=Proxy.revocable(initial(),{});revoked.revoke();
  assert.equal(h.publish(h.read(0),revoked.proxy),'invalid');
  assert.deepEqual(h.read(0),{revision:2n,table:expected});assert.equal(h.step(),'idle');
  // Reentrant caller accessors run before the gate. A nested successful
  // publication must invalidate the outer token, not be silently overwritten.
  const r=await make(0n,empty()),r0=r.read(0),outer=initial();
  let calls=0,nested,repair;
  Object.defineProperty(outer,'1',{get(){
    calls++;nested=r.publish(r0,initial());repair=r.step();return 99n;
  }});
  assert.equal(r.publish(r0,outer),'stale');
  assert.equal(calls,1);assert.equal(nested,'published');assert.equal(repair,'repaired');
  assert.deepEqual(r.read(0),{revision:1n,table:initial()});assert.equal(r.step(),'idle');
  // A thrown accessor rejects only the outer operation, not a previously
  // committed nested operation. Foreign tokens must not invoke any getter.
  const r1=r.read(0),badOuter=initial();let effects=0,innerResult;
  Object.defineProperty(badOuter,'1',{get(){
    effects++;innerResult=r.publish(r1,empty());throw Error('after nested commit');
  }});
  assert.equal(r.publish(t,badOuter),'foreign');assert.equal(effects,0);
  assert.equal(r.publish(r1,badOuter),'invalid');assert.equal(effects,1);
  assert.equal(innerResult,'published');assert.deepEqual(r.read(0),{revision:2n,table:empty()});
  assert.equal(r.step(),'repaired');
  const terminal=await make(MAX-1n,empty()),last=terminal.read(0),proposal=initial();
  let lastNested;
  Object.defineProperty(proposal,'1',{get(){lastNested=terminal.publish(last,empty());return 99n;}});
  assert.equal(terminal.publish(last,proposal),'stale');assert.equal(lastNested,'published');
  const lastRead=terminal.read(0);
  assert.deepEqual(lastRead,{revision:MAX,table:empty()});
  assert.equal(terminal.publish(lastRead,initial()),'exhausted');assert.equal(terminal.step(),'repaired');
  assert.equal(terminal.publish(lastRead,initial()),'exhausted');assert.deepEqual(terminal.read(0),lastRead);
  console.log('REENTRANT_METADATA_PASS cases=3');
}

const u=x=>BigInt.asUintN(64,x);
async function instance(module,memory){
  const e=(await WebAssembly.instantiate(module,{env:{memory}})).exports,tokens=new WeakMap();
  const api={e,read(id){return api.tryReadDetailed(id).snapshot??null;},tryReadDetailed(id){
    if(!Number.isInteger(id)||id<0||id>=N)return {status:'invalid_slot'};
    const token=u(e.read_begin(id));
    if(!(token&1n)){
      const status=token===0n?'invalid_slot':token===2n?'busy':token===4n?'exhausted':null;
      if(!status)throw Error('unexpected reader admission status');
      return {status};
    }
    try{
      const s=Object.freeze({revision:u(e.read_revision(id)),table:Object.freeze(Array.from({length:8},(_,k)=>u(e.read_value(id,k))))});
      tokens.set(s,s.revision);return {status:'read',snapshot:s};
    }finally{if(!e.read_end(id,token))throw Error('output lease retirement failed');}
  },publish(s,t){
    if(!tokens.has(s))return 'foreign';const copy=copyTable(t);if(!copy)return 'invalid';
    return ['invalid','published','stale','exhausted','repair_pending','busy'][e.publish(tokens.get(s),copy[0],copy[1],copy[2],copy[3],copy[4],copy[5],copy[6],copy[7])];
  },step(){return ['idle','waiting','repaired','busy'][e.step()];},
  stepBudgeted(maxSlots){
    if(!Number.isSafeInteger(maxSlots)||maxSlots<0)throw new RangeError('repair budget');
    // Clamp to the fixed slot count before the Wasm i32 ABI conversion.
    return ['idle','waiting','repaired','busy','pending'][e.step_budgeted(Math.min(maxSlots,N))];
  }};
  return api;
}
async function fresh(module,r,t){
  const memory=new WebAssembly.Memory({initial:4,maximum:4,shared:true}),s=await instance(module,memory);
  assert(s.e.__stack_pointer.value<=131072);s.e.init(r,...t);return {s,memory};
}
if(!isMainThread){
  const {module,memory,id,barrier}=workerData,s=await instance(module,memory),b=new Int32Array(barrier);
  s.e.__stack_pointer.value=196608+65536*id;
  Atomics.add(b,0,1);Atomics.wait(b,1,0);
  for(let i=0;i<ROUNDS;i++){for(;;){const v=s.read(id);assert(v);
    const p=s.publish(v,nextTable(v,id));if(p==='published')break;
    assert(['stale','repair_pending','busy'].includes(p));s.stepBudgeted(1);
  }s.stepBudgeted(1);}parentPort.postMessage(ROUNDS);
}else{
  const module=await WebAssembly.compile(fs.readFileSync(process.argv[2]));
  await checks(async(r,t)=>(await fresh(module,r,t)).s);
  const leaseFixture=await fresh(module,0n,empty()),owner=leaseFixture.s;
  const peer=await instance(module,leaseFixture.memory);
  for(const id of [-1,2,1.5,NaN,0n,'0'])assert.deepEqual(peer.tryReadDetailed(id),{status:'invalid_slot'});
  assert.equal(u(owner.e.read_begin(2)),0n);
  const base=owner.read(1),lease=u(owner.e.read_begin(0));
  assert.equal(lease&1n,1n);
  assert.deepEqual(peer.tryReadDetailed(0),{status:'busy'});assert.equal(peer.read(0),null);
  assert.equal(owner.publish(base,initial()),'published');
  assert.equal(peer.stepBudgeted(1),'waiting');
  assert.equal(u(owner.e.read_revision(0)),0n);
  assert.equal(u(owner.e.read_value(0,0)),0n);
  assert.equal(owner.e.read_end(0,lease),1);
  const later=u(peer.e.read_begin(0));assert.equal(later,lease+2n);
  assert.equal(owner.e.read_end(0,lease),0);
  assert.deepEqual(owner.tryReadDetailed(0),{status:'busy'});
  assert.equal(peer.e.read_end(0,later),1);
  assert.equal(peer.stepBudgeted(1),'pending');assert.equal(peer.stepBudgeted(1),'repaired');
  assert.deepEqual(owner.tryReadDetailed(0),{status:'read',snapshot:{revision:1n,table:initial()}});
  assert.equal(owner.e.read_end(0,0n),0);assert.equal(owner.e.read_end(0,MAX),0);
  assert.equal(owner.e.read_snapshot(0),1);assert.equal(u(owner.e.read_revision(0)),1n);
  console.log('WASM_OUTPUT_LEASE_PASS');
  const huge=(await fresh(module,0n,empty())).s;
  assert.equal(huge.publish(huge.read(0),initial()),'published');
  assert.equal(huge.stepBudgeted(2**32),'repaired'); // must not wrap to zero
  const {s,memory}=await fresh(module,0n,initial()),barrier=new SharedArrayBuffer(8),g=new Int32Array(barrier);
  const workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{module,memory,id,barrier}}));
  const results=workers.map(w=>new Promise((resolve,reject)=>{let n;w.on('message',m=>n=m);w.once('error',reject);w.once('exit',c=>c===0&&n===ROUNDS?resolve():reject(Error('worker failed')));}));
  try{
    const deadline=Date.now()+10000;while(Atomics.load(g,0)!==N)if(Date.now()>deadline)throw Error('startup deadline');
    Atomics.store(g,1,1);Atomics.notify(g,1);
    await Promise.all(results);s.step();assert.deepEqual(s.read(0),{revision:10000n,table:[1n,5000n,2n,MAX^5000n,3n,5000n,4n,MAX^5000n]});
    console.log('WASM_BUDGET_REPAIR_PASS publications=10000');
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
