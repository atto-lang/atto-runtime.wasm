// HOST_ONLY: facade-local tokens over real Wasm shared-memory scalar snapshots.
// The trusted host owns memory, initialization, slot allocation and lifetime.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
const MAX=(1n<<64n)-1n,N=2,ROUNDS=10000;
const u=x=>BigInt.asUintN(64,x);
async function instance(module,memory){
  const e=(await WebAssembly.instantiate(module,{env:{memory}})).exports;
  const tokens=new WeakMap();
  return {
    e,
    read(id){
      if(!Number.isInteger(id)||id<0||id>=N||!e.read_snapshot(id))return null;
      const s=Object.freeze({revision:u(e.read_revision(id)),value:u(e.read_value(id))});
      tokens.set(s,s.revision);return s;
    },
    publish(s,value){
      if(!tokens.has(s))return 'foreign';
      if(typeof value!=='bigint'||value<0n||value>MAX)return 'invalid';
      return ['invalid','published','stale','exhausted','repair_pending','busy'][e.publish(tokens.get(s),value)];
    },
    step(){return ['idle','waiting','repaired','busy'][e.step()];}
  };
}
async function fresh(module,revision=0n,value=0n){
  const memory=new WebAssembly.Memory({initial:4,maximum:4,shared:true});
  const s=await instance(module,memory);assert(s.e.__stack_pointer.value<=131072);s.e.init(revision,value);return {s,memory};
}
if(!isMainThread){
  const {module,memory,id,barrier}=workerData,s=await instance(module,memory),b=new Int32Array(barrier);
  s.e.__stack_pointer.value=196608+65536*id;
  Atomics.add(b,0,1);Atomics.wait(b,1,0);
  for(let i=0;i<ROUNDS;i++){
    for(;;){
      const v=s.read(id);assert(v);assert.equal(v.revision,v.value);
      const p=s.publish(v,v.value+1n);if(p==='published')break;
      assert(['stale','repair_pending','busy'].includes(p));s.step();
    }s.step();
  }parentPort.postMessage(ROUNDS);
}else{
  const module=await WebAssembly.compile(fs.readFileSync(process.argv[2]));
  const {s:a,memory:am}=await fresh(module),{s:b}=await fresh(module),t=a.read(0);
  assert.equal(b.publish(t,99n),'foreign');assert.equal(a.publish({...t},99n),'foreign');
  const sibling=await instance(module,am);assert.equal(sibling.publish(t,99n),'foreign');
  assert.equal(a.publish(t,-1n),'invalid');assert.equal(a.publish(t,1n),'published');
  assert.equal(a.publish(t,2n),'stale');const f=a.read(0);
  assert.equal(a.publish(f,0n),'repair_pending');assert.equal(a.step(),'repaired');
  assert.equal(a.publish(f,0n),'published');assert.equal(a.step(),'repaired');assert.equal(a.publish(t,9n),'stale');
  const retired=(await fresh(module)).s.read(0);assert.equal((await fresh(module)).s.publish(retired,8n),'foreign');
  const {s:e}=await fresh(module,MAX-1n,7n);assert.equal(e.publish(e.read(0),8n),'published');
  assert.equal(e.step(),'repaired');assert.equal(e.publish(e.read(0),9n),'exhausted');assert.equal(e.read(0).value,8n);
  const {s,memory}=await fresh(module),barrier=new SharedArrayBuffer(8),g=new Int32Array(barrier);
  const workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{module,memory,id,barrier}}));
  const results=workers.map(w=>new Promise((resolve,reject)=>{let n;w.on('message',m=>n=m);w.once('error',reject);w.once('exit',c=>c===0&&n===ROUNDS?resolve():reject(Error('worker failed')));}));
  try{
    const deadline=Date.now()+10000;while(Atomics.load(g,0)!==N)if(Date.now()>deadline)throw Error('startup deadline');
    Atomics.store(g,1,1);Atomics.notify(g,1);
    await Promise.all(results);s.step();assert.deepEqual(s.read(0),{revision:20000n,value:20000n});assert.equal(s.read(N),null);
    console.log('PASS: Wasm facade-owned tokens, foreign/forged rejection, exhaustion and 20000 increments');
  }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
