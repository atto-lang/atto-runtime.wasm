import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,open,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import {NodeWorkerStopHost} from '../src/node-worker-stop-lifecycle.mjs';

const mod=await WebAssembly.compile(readFileSync(process.argv[2]));
assert.deepEqual(WebAssembly.Module.imports(mod),[]);
const instance=await WebAssembly.instantiate(mod);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const finishStop=(ledger,child)=>{
  const t=ledger.reserve_stop(child);
  ledger.claim_host_invocation(t);
  ledger.mark_applied(t);
  ledger.acknowledge_applied(t);
  return t;
};

test('worker exit does not release capacity before registered FileHandle closes; peer can retire', {timeout:15000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),'atto-worker-retirement-'));
  const fd=await open(join(dir,'resource'),'w+');
  const gate=deferred(),entered=deferred();
  const workers=[];
  const spawn=()=>{const w=new Worker('setInterval(()=>{},1000)',{eval:true});workers.push(w);return w;};
  const host=new NodeWorkerStopHost({supervisor:'root',group:'workers',capacity:2,terminalDrainInstance:instance});
  let draining;
  try{
    const a=spawn(),b=spawn();
    const childA=host.register_worker({actorId:'a',incarnation:1,worker:a,resources:[{
      close_async:async()=>{entered.resolve();await gate.promise;await fd.close();},
      verify_closed:()=>fd.fd===-1
    }]});
    const childB=host.register_worker({actorId:'b',incarnation:1,worker:b});
    draining=host.drain_and_finalize(childA,{cancel_pending:async()=>{}});
    // Avoid an unhandled rejection and ensure unexpected early failure rejects the test.
    await Promise.race([entered.promise,draining.then(()=>{throw Error('premature finalization');})]);
    assert.equal(a.threadId,-1);
    assert(fd.fd>=0);
    assert.equal(host.ledger.terminal_drain_phase(childA),3);
    assert.throws(()=>host.ledger.reserve_stop(childA),/physically finalized/);
    await assert.rejects(host.drain_and_finalize(childA,{cancel_pending:async()=>{}}),/already claimed/);
    assert.throws(()=>host.ledger.register({actorId:'overflow',incarnation:1}),/capacity/);
    await host.drain_and_finalize(childB,{cancel_pending:async()=>{}});
    const oldTicket=finishStop(host.ledger,childB);
    assert.equal(host.ledger.snapshot(childB).phase,'stopped');
    const successor=spawn();
    const nextB=host.register_worker({actorId:'b',incarnation:2,worker:successor});
    assert.equal(host.ledger.snapshot(nextB).incarnation,2);
    assert.throws(()=>host.ledger.acknowledge_applied(oldTicket),/foreign|stale|replayed/);
    assert.throws(()=>host.ledger.reserve_stop(childA),/physically finalized/);
    assert.throws(()=>host.ledger.register({actorId:'overflow',incarnation:2}),/capacity/);
    gate.resolve();
    await draining;
    assert.equal(fd.fd,-1);
    assert.equal(host.ledger.snapshot(childA).phase,'finalized');
    finishStop(host.ledger,childA);
    await host.drain_and_finalize(nextB,{cancel_pending:async()=>{}});
    finishStop(host.ledger,nextB);
    assert.equal(host.ledger.snapshot(nextB).phase,'stopped');
    console.log('WORKER_RESOURCE_DEBT_PASS actual_file_handle=1 peer_restart=1');
  }finally{
    gate.resolve();
    if(draining)await draining.catch(()=>{});
    if(fd.fd!==-1)await fd.close();
    await Promise.all(workers.map(w=>w.terminate()));
    await rm(dir,{recursive:true,force:true});
  }
});
