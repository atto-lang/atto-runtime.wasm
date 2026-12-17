import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runHostedDualStdioV1} from '../src/hosted-dual-stdio-v1.mjs';
import {runHostedDualStdioV1 as runtime} from '../runtime/hosted-dual-stdio-v1.mjs';
const [fixture,zero,mixed]=process.argv.slice(2).map(p=>new WebAssembly.Module(readFileSync(p)));
for(const run of [runHostedDualStdioV1,runtime]){
 for(const [mod,exit,expectedOut,expectedErr] of [[fixture,1,'Hello\n','Diagnostic\n'],[zero,0,'Hello\n','Diagnostic\n'],[mixed,1,'A\n\n','é\n']]){
  const out=[],err=[];let flush=0;
  const r=await run(mod,{write:async s=>out.push(s),flush:async()=>{flush++;}},{write:async s=>err.push(s),flush:async()=>{flush++;}});
  assert.equal(r.exitCode,exit);assert.equal(r.admissionFailure,null);assert.equal(r.guestFailure,null);
  assert.equal(out.join(''),expectedOut);assert.equal(err.join(''),expectedErr);assert.equal(flush,2);await r.quiescence;
 }
 for(const [mod,exit] of [[fixture,1],[zero,74]]){
  const err=[];const r=await run(mod,{write:async()=>{throw Error('host write');},flush:async()=>{throw Error('unexpected flush');}},
   {write:async s=>err.push(s),flush:async()=>{}});
  assert.equal(r.exitCode,exit);assert.equal(r.stdout.code,'SINK_FAILURE');assert.equal(r.stderr.ok,true);
  assert.deepEqual(err,['Diagnostic\n']);await r.quiescence;
 }
 let entered,release;const started=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
 const out=[],err=[];
 const pending=run(zero,{write:async s=>{entered();await blocked;out.push(s);},flush:async()=>{}},{write:async s=>err.push(s),flush:async()=>{}},200);
 try{await started;const r=await pending;assert.equal(r.exitCode,74);assert.equal(r.stdout.code,'SHUTDOWN_TIMEOUT');assert.equal(r.stderr.ok,true);
  assert.deepEqual(err,['Diagnostic\n']);let retired=false;r.quiescence.then(()=>retired=true);await Promise.resolve();assert.equal(retired,false);
  release();await r.quiescence;assert.equal(r.stdout.code,'SHUTDOWN_TIMEOUT');assert.deepEqual(out,['Hello\n']);
 }finally{release();}
 await assert.rejects(()=>run(new WebAssembly.Module(Uint8Array.of(0,97,115,109,1,0,0,0)),{},{}),/wrong hosted stdio ABI/);
}
console.log('WASM_HOSTED_DUAL_STDIO_ADAPTER_PASS guest_executions=12');
