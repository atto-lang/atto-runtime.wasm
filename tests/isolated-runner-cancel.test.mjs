import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {runIsolatedCoreGuest} from '../src/isolated-runner.mjs';

// Hand-written modules: () -> i64 "main" plus one memory of 1 to 2 pages.
const guest=body=>Uint8Array.from([0,97,115,109,1,0,0,0, 1,5,1,0x60,0,1,0x7e, 3,2,1,0, 5,4,1,1,1,2,
  7,17,2,4,109,97,105,110,0,0,6,109,101,109,111,114,121,2,0, 10,body.length+2,1,body.length,...body]);
const answer=guest([0,0x42,42,0x0b]);
const endless=guest([0,0x03,0x40,0x0c,0,0x0b,0x42,0,0x0b]);
const cancelled={name:'AbortError',code:'ABORT_ERR',message:'guest execution cancelled'};
const listeners=signal=>getEventListeners(signal,'abort').length;
const sleep=ms=>new Promise(done=>setTimeout(done,ms));

test('cancelling stops an endless guest long before its deadline',async()=>{
  const controller=new AbortController();
  const started=performance.now();
  const run=runIsolatedCoreGuest(endless,{signal:controller.signal,timeoutMs:30000});
  setTimeout(()=>controller.abort(new Error('private reason')),200);
  await assert.rejects(run,error=>{
    assert.equal(error.name,cancelled.name);
    assert.equal(error.code,cancelled.code);
    assert.equal(error.message,cancelled.message);
    assert.equal(error.cause,undefined);
    return true;
  });
  assert.ok(performance.now()-started<20000);
  assert.equal(listeners(controller.signal),0);
});

test('a signal that is already aborted starts nothing',async()=>{
  await assert.rejects(runIsolatedCoreGuest(answer,{signal:AbortSignal.abort()}),cancelled);
  // Cancelled before the bytes are even looked at.
  await assert.rejects(runIsolatedCoreGuest(new Uint8Array(0),{signal:AbortSignal.abort()}),cancelled);
});

test('a run that is not cancelled gives its result and leaves no listener',async()=>{
  const controller=new AbortController();
  assert.equal((await runIsolatedCoreGuest(answer,{signal:controller.signal})).value,42n);
  assert.equal(listeners(controller.signal),0);
  controller.abort();
  await assert.rejects(runIsolatedCoreGuest(endless,{signal:new AbortController().signal,timeoutMs:200}),
    /deadline exceeded/);
});

test('cancelled runs give all four worker slots back',async()=>{
  for(let round=0;round<2;round++){
    const controller=new AbortController();
    const runs=Array.from({length:4},()=>runIsolatedCoreGuest(endless,{signal:controller.signal,timeoutMs:30000}));
    const settled=Promise.allSettled(runs);
    await assert.rejects(runIsolatedCoreGuest(answer),/concurrency quota exceeded/);
    controller.abort();
    for(const {status,reason} of await settled){
      assert.equal(status,'rejected');
      assert.equal(reason.name,'AbortError');
    }
    assert.equal(listeners(controller.signal),0);
  }
  assert.equal((await runIsolatedCoreGuest(answer)).value,42n);
});

test('cancelling one guest leaves another one running',async()=>{
  const controller=new AbortController();
  const stopped=assert.rejects(
    runIsolatedCoreGuest(endless,{signal:controller.signal,timeoutMs:30000}),cancelled);
  const healthy=runIsolatedCoreGuest(answer,{signal:new AbortController().signal});
  controller.abort();
  await stopped;
  assert.equal((await healthy).value,42n);
});

test('cancelling while a guest finishes settles exactly once and frees the slot',async()=>{
  // Spread the cancel over the time a run takes, so both orders happen.
  let results=0,cancels=0;
  const start=performance.now();
  await runIsolatedCoreGuest(answer);
  const usual=performance.now()-start;
  for(let i=0;i<24;i++){
    const controller=new AbortController();
    const run=runIsolatedCoreGuest(answer,{signal:controller.signal,timeoutMs:30000});
    const aborting=sleep(usual*i/12).then(()=>controller.abort());
    try{
      assert.equal((await run).value,42n);
      results++;
    }catch(error){
      assert.equal(error.name,'AbortError',error.message);
      cancels++;
    }
    assert.equal(listeners(controller.signal),0);
    await aborting;
  }
  assert.equal(results+cancels,24);
  assert.ok(cancels>0,'no run was cancelled');
  const four=await Promise.all(Array.from({length:4},()=>runIsolatedCoreGuest(answer)));
  assert.ok(four.every(({value})=>value===42n));
});

test('only a real AbortSignal is accepted, and none of its own code runs',async()=>{
  let calls=0;
  const trap=()=>{calls++;throw new Error('caller code ran')};
  const handler=Object.fromEntries(['get','has','getPrototypeOf','getOwnPropertyDescriptor'].map(name=>[name,trap]));
  for(const signal of [null,true,{aborted:false,addEventListener:trap},Object.create(AbortSignal.prototype),
      new EventTarget(),new Proxy(new AbortController().signal,handler)])
    await assert.rejects(runIsolatedCoreGuest(answer,{signal}),/signal must be an AbortSignal/);
  const {signal}=new AbortController();
  Object.defineProperties(signal,{aborted:{get:trap},addEventListener:{value:trap},removeEventListener:{value:trap}});
  assert.equal((await runIsolatedCoreGuest(answer,{signal})).value,42n);
  assert.equal(calls,0);
});

test('a hand-made abort event does not cancel the run',async()=>{
  const {signal}=new AbortController();
  const run=runIsolatedCoreGuest(answer,{signal});
  signal.dispatchEvent(new Event('abort'));
  assert.equal((await run).value,42n);
});
