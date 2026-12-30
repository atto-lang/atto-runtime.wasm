// HOST_ONLY Clang-emitted Wasm atomics; not Atto guest compiler lowering.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Worker,isMainThread,workerData,parentPort } from 'node:worker_threads';
const N=2,ROUNDS=10000,MAX=(1n<<64n)-1n;
const u=x=>BigInt.asUintN(64,x);
async function instantiate(module,memory){return (await WebAssembly.instantiate(module,{env:{memory}})).exports;}
function read(e,id){return e.read_snapshot(id)?[u(e.read_revision(id)),u(e.read_value(id))]:null;}
if(!isMainThread){
    const {module,memory,id,barrier}=workerData,e=await instantiate(module,memory),b=new Int32Array(barrier);
    e.__stack_pointer.value=196608+65536*id;
    Atomics.add(b,0,1);Atomics.wait(b,1,0);
    for(let i=0;i<ROUNDS;i++){
        for(;;){
            const [rev,value]=read(e,id);assert.equal(rev,value);
            const r=e.publish(rev,value+1n);if(r===1)break;
            assert.notEqual(r,3);e.step();
        }
        e.step();
    }
    parentPort.postMessage(ROUNDS);
}else{
    const module=await WebAssembly.compile(fs.readFileSync(process.argv[2]));
    const memory=new WebAssembly.Memory({initial:4,maximum:4,shared:true});
    const e=await instantiate(module,memory);assert(e.__stack_pointer.value<=131072);e.init(0n,0n);
    assert.deepEqual(read(e,0),[0n,0n]);assert.equal(read(e,N),null);
    assert.equal(e.publish(0n,1n),1);assert.equal(e.publish(1n,2n),4);
    assert.equal(e.publish(0n,99n),2);assert.equal(e.step(),2);
    assert.equal(e.publish(1n,0n),1);assert.equal(e.step(),2);
    assert.equal(e.publish(0n,99n),2);assert.deepEqual(read(e,0),[2n,0n]);
    e.init(MAX-1n,7n);assert.equal(e.publish(MAX-1n,8n),1);assert.equal(e.step(),2);
    assert.equal(e.publish(MAX,9n),3);assert.deepEqual(read(e,0),[MAX,8n]);
    // New test lifetime; no workers or live read tickets at reset.
    e.init(0n,0n);const barrier=new SharedArrayBuffer(8),b=new Int32Array(barrier);
    const workers=Array.from({length:N},(_,id)=>new Worker(new URL(import.meta.url),{workerData:{module,memory,id,barrier}}));
    const results=workers.map(w=>new Promise((resolve,reject)=>{let count;w.on('message',m=>count=m);w.once('error',reject);w.once('exit',c=>c===0&&count===ROUNDS?resolve():reject(Error('worker failed')));}));
    try {
        const deadline=Date.now()+10000;
        while(Atomics.load(b,0)!==N)if(Date.now()>deadline)throw Error('startup deadline');
        Atomics.store(b,1,1);Atomics.notify(b,1);
        await Promise.all(results);e.step();assert.deepEqual(read(e,0),[20000n,20000n]);
        console.log('PASS: Wasm shared-memory revision checks, ABA, repair, exhaustion, 20000 competing increments');
    }finally{await Promise.all(workers.map(w=>w.terminate()));}
}
