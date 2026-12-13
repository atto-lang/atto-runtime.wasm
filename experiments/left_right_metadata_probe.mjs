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
  const e=await make(MAX,empty());assert.equal(e.publish(e.read(0),initial()),'exhausted');
}

const u=x=>BigInt.asUintN(64,x);
async function instance(module,memory){
  const e=(await WebAssembly.instantiate(module,{env:{memory}})).exports,tokens=new WeakMap();
  return {e,read(id){
    if(!Number.isInteger(id)||id<0||id>=N||!e.read_snapshot(id))return null;
    const s=Object.freeze({revision:u(e.read_revision(id)),table:Object.freeze(Array.from({length:8},(_,k)=>u(e.read_value(id,k))))});
    tokens.set(s,s.revision);return s;
  },publish(s,t){
    if(!tokens.has(s))return 'foreign';if(!valid(t))return 'invalid';
    return ['invalid','published','stale','exhausted','repair_pending','busy'][e.publish(tokens.get(s),...t)];
  },step(){return ['idle','waiting','repaired','busy'][e.step()];}};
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
    assert(['stale','repair_pending','busy'].includes(p));s.step();
  }s.step();}parentPort.postMessage(ROUNDS);
}else{
  const module=await WebAssembly.compile(fs.readFileSync(process.argv[2]));
  await checks(async(r,t)=>(await fresh(module,r,t)).s);
  const {s,memory}=await fresh(module,0n,initial()),barrier=new SharedArrayBuffer(8),g=new Int32Array(barrier);
  const workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{module,memory,id,barrier}}));
  const results=workers.map(w=>new Promise((resolve,reject)=>{let n;w.on('message',m=>n=m);w.once('error',reject);w.once('exit',c=>c===0&&n===ROUNDS?resolve():reject(Error('worker failed')));}));
  try{
    const deadline=Date.now()+10000;while(Atomics.load(g,0)!==N)if(Date.now()>deadline)throw Error('startup deadline');
    Atomics.store(g,1,1);Atomics.notify(g,1);
    await Promise.all(results);s.step();assert.deepEqual(s.read(0),{revision:10000n,table:[1n,5000n,2n,MAX^5000n,3n,5000n,4n,MAX^5000n]});
    console.log('PASS: Wasm metadata batch, detached input, malformed tables and 10000 updates');
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
