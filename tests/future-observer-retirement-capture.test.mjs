import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {flattenFuture} from '../src/wrapper-flatten-host.mjs';

async function cancelObserver(producer,early){
  const controller=new AbortController();
  const reason=new Error('observer only');
  const weakSignal=new WeakRef(controller.signal);
  const weakReason=new WeakRef(reason);
  if(early)controller.abort(reason);
  const observer=flattenFuture(producer,{signal:controller.signal});
  if(!early)controller.abort(reason);
  await assert.rejects(observer,e=>e===reason);
  return {weakSignal,weakReason};
}
async function collected(refs){
  for(let i=0;i<64;i++){
    await new Promise(resolve=>setImmediate(resolve));
    global.gc();
    if(refs.every(ref=>ref.deref()===undefined))return true;
  }
  return false;
}
if(process.env.ATTO_CAPTURE_CHILD==='1'){
  for(const early of [false,true]){
    let reject;
    const producer=new Promise((_,r)=>{reject=r;});
    const {weakSignal,weakReason}=await cancelObserver(producer,early);
    assert(await collected([weakSignal,weakReason]),'pending producer retained cancelled observer');
    const next=flattenFuture(producer);
    const failure=new Error('late producer failure');
    reject(failure);
    await assert.rejects(next,e=>e===failure);
  }
  console.log('OBSERVER_CAPTURE_RETIREMENT_PASS histories=2');
}else{
  test('pending shared producer does not retain retired observer',()=>{
    const child=spawnSync(process.execPath,['--expose-gc',fileURLToPath(import.meta.url)],{
      env:{...process.env,ATTO_CAPTURE_CHILD:'1'},encoding:'utf8',timeout:30000});
    assert.equal(child.status,0,child.stderr);
    assert.match(child.stdout,/OBSERVER_CAPTURE_RETIREMENT_PASS histories=2/);
  });
}
