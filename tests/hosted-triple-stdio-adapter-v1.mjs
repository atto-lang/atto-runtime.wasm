import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import * as src from '../src/hosted-dual-stdio-v1.mjs';
import * as runtime from '../runtime/hosted-dual-stdio-v1.mjs';
assert.equal(process.argv.length,3);const compiler=resolve(process.argv[2]);
const dir=mkdtempSync(join(tmpdir(),'atto-wasm-meta-'));let seq=0;
function compile(body,profile='--hosted-triple-stdio-v1'){
 const stem=join(dir,String(seq++));writeFileSync(stem+'.atto','pub fnc main(): int { '+body+' }');
 const r=spawnSync(compiler,[profile,stem+'.atto','-o',stem+'.wasm'],{timeout:10000});
 assert.ifError(r.error);assert.equal(r.status,0,r.stderr.toString());return new WebAssembly.Module(readFileSync(stem+'.wasm'));
}
const mk=()=>{const got=[[],[],[]],flushed=[0,0,0];return {got,flushed,ends:got.map((a,i)=>({write:async s=>a.push(s),flush:async()=>{flushed[i]++;}}))};};
try{
 const body='stdio.out.write_line("out"); stdio.meta.write_line("é"); process.stderr.write_line("err"); process.stdmeta.write_line("😀"); return 7;';
 const mod=compile(body),zero=compile(body.replace('return 7','return 0')),dual=compile('stdio.out.write_line("old"); return 0;','--hosted-dual-stdio-v1');
 for(const m of [src,runtime]){
  const run=m.runHostedTripleStdioV1;
  {const {got,flushed,ends}=mk();const r=await run(mod,...ends);await r.quiescence;
   assert.equal(r.exitCode,7);assert.equal(r.guestFailure,null);assert.equal(r.admissionFailure,null);
   assert.deepEqual(got,[['out\n'],['err\n'],['é\n','😀\n']]);assert.deepEqual(flushed,[1,1,1]);}
  {const {got,ends}=mk();const r=await run(mod,ends[0],ends[1]);await r.quiescence;
   assert.equal(r.exitCode,7);assert.equal(r.guestFailure,null);assert.equal(r.admissionFailure,null);assert.deepEqual(got,[['out\n'],['é\n','err\n','😀\n'],[]]);assert.strictEqual(r.stderr,r.stdmeta);}
  for(const [guest,status] of [[mod,7],[zero,74]])for(const phase of ['write','flush']){
   const {got,ends}=mk();const bad={write:async()=>{if(phase==='write')throw Error('write');},flush:async()=>{if(phase==='flush')throw Error('flush');}};
   const r=await run(guest,ends[0],ends[1],bad);await r.quiescence;assert.equal(r.exitCode,status);assert.equal(r.stdmeta.code,phase==='write'?'SINK_FAILURE':'FLUSH_FAILURE');assert.deepEqual(got.slice(0,2),[['out\n'],['err\n']]);
  }
  {const {ends}=mk();await assert.rejects(()=>run(dual,...ends),/wrong hosted stdio ABI/);await assert.rejects(()=>m.runHostedDualStdioV1(mod,ends[0],ends[1]),/wrong hosted stdio ABI/);}
  {const {got,ends}=mk();const r=await m.runHostedDualStdioV1(dual,ends[0],ends[1]);await r.quiescence;assert.equal(r.exitCode,0);assert.deepEqual(got,[['old\n'],[],[]]);}
 }
 console.log('WASM_HOSTED_TRIPLE_STDIO_ADAPTER_PASS');
}finally{rmSync(dir,{recursive:true,force:true});}
