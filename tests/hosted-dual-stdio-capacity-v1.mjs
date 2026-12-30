// Compile real guest modules using the explicitly supplied attoc executable.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {runHostedDualStdioV1} from '../src/hosted-dual-stdio-v1.mjs';
import {runHostedDualStdioV1 as runtime} from '../runtime/hosted-dual-stdio-v1.mjs';
assert.equal(process.argv.length,3,'exactly one attoc executable required');
const compiler=resolve(process.argv[2]);const dir=mkdtempSync(join(tmpdir(),'atto-capacity-'));let seq=0;
function compile(records,success=true){
 const prefix=join(dir,String(seq++)),src=prefix+'.atto',out=prefix+'.wasm';
 writeFileSync(src,'pub fnc main(): int {\n'+records.map(([fd,s])=>'stdio.'+fd+'.write_line('+JSON.stringify(s)+');\n').join('')+'return 1;\n}\n');
 const r=spawnSync(compiler,['--hosted-dual-stdio-v1',src,'-o',out],{timeout:10000});
 assert.ifError(r.error);assert.equal(r.signal,null);
 if(!success){assert.equal(r.status,1);assert.match(r.stderr.toString(),/\bE_HOSTED_DUAL_STDIO\b/);assert.equal(existsSync(out),false);return;}
 assert.equal(r.status,0,r.stderr.toString());return new WebAssembly.Module(readFileSync(out));
}
try{
 const cases=[...['out','err','mixed'].map(mode=>Array.from({length:1024},(_,i)=>[mode==='mixed'?(i%2?'err':'out'):mode,String(i).padStart(4,'0')+'abcdefghijk'])),
  [['out','\uFEFF'+'a'.repeat(252)],['err','😀'+'b'.repeat(251)]]];
 for(const [caseIndex,records] of cases.entries()){
  const sizes=records.map(([,s])=>Buffer.byteLength(s+'\n','utf8'));
  if(caseIndex<3){assert.equal(records.length,1024);assert.equal(sizes.reduce((a,b)=>a+b,0),16384);}
  else assert.deepEqual(sizes,[256,256]);
  const module=compile(records);
  for(const run of [runHostedDualStdioV1,runtime]){
   const got=[[],[]];let flushes=0;
   const sink=i=>({write:async s=>got[i].push(s),flush:async()=>{flushes++;}});
   const r=await run(module,sink(0),sink(1),10000);
   assert.equal(r.exitCode,1);assert.equal(r.admissionFailure,null);assert.equal(r.guestFailure,null);
   assert.equal(r.stdout.ok,true);assert.equal(r.stderr.ok,true);assert.equal(flushes,2);
   await r.quiescence;
   for(const [i,fd] of ['out','err'].entries())assert.deepEqual(got[i],records.filter(x=>x[0]===fd).map(x=>x[1]+'\n'));
  }
 }
 compile(Array.from({length:1025},()=>['out','']),false);
 compile(Array.from({length:65},()=>['err','x'.repeat(255)]),false);
 compile([['out','x'.repeat(256)]],false);
 console.log('WASM_HOSTED_CAPACITY_PASS guest_executions=8 exact_limit_records=1024 exact_limit_bytes=16384 negatives=3');
}finally{rmSync(dir,{recursive:true,force:true});}
