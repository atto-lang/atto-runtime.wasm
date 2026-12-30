import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const [compiler,...runners]=process.argv.slice(2);
const fixture='pub suspends fnc main(): int using io, suspend { return match readch stdio.in over on Ok(Some(_)) -> 7, on Ok(None) -> 11, on Err(_) -> 14 end; }';
const dir=mkdtempSync(join(tmpdir(),'atto-stdin-match-'));let seq=0;
function compile(s,expected=0){
 const input=join(dir,'guest'+seq+'.atto'),output=join(dir,'guest'+seq+++'.wasm');
 writeFileSync(input,s);const args=process.env.FULL_ATTOC==='1'?['--hosted-stdin-match-v1',input,'-o',output]:[input,output];
 const p=spawnSync(resolve(compiler),args,{timeout:10000});assert.ifError(p.error);assert.equal(p.status,expected,p.stderr.toString());
 return expected===0?output:null;
}
try{
 const file=compile(fixture),mod=new WebAssembly.Module(readFileSync(file));
 assert.deepEqual(readFileSync(file),readFileSync(compile(fixture.replace('stdio.in','process.stdin').replace('suspends','susp'))));
 for(const bad of [fixture.replace('suspends ',''),
  fixture.replace('using io, suspend ',''),
  fixture.replace('stdio.in','stdio.out'),fixture.replace('stdio.in','process.stdout'),
  fixture.replace('on Err(_) -> 14','on Ok(None) -> 14'),
  fixture.replace('Some(_)','Some(item)'),fixture.replace('-> 7','-> 256'),
  fixture+' pub fnc other():int{return 0;}'])compile(bad,1);
 const g=new WebAssembly.Instance(mod).exports;assert.throws(()=>g.resume(0));assert.equal(g.begin(),1);assert.throws(()=>g.begin());
 for(const invalid of [-1,3,2147483647])assert.throws(()=>g.resume(invalid));
 assert.equal(g.resume(0),7);assert.throws(()=>g.resume(1));
 // Exercise signed LEB boundary values, not only the default small statuses.
 for(const [v,tag] of [[63,0],[64,1],[127,2],[128,0],[255,2]]){
   const all=fixture.replace('-> 7','-> '+v).replace('-> 11','-> '+v).replace('-> 14','-> '+v);
   const x=new WebAssembly.Instance(new WebAssembly.Module(readFileSync(compile(all)))).exports;
   assert.equal(x.begin(),1);assert.equal(x.resume(tag),v);
 }
 for(const path of runners){
   const url=pathToFileURL(resolve(path)).href;
   const {runHostedStdinMatchWasmV1:run}=await import(url);
   for(const [bytes,code] of [[Buffer.from(''),11],[Buffer.from('\n'),7],[Buffer.from('😀\r\n'),7],[Buffer.from('x\r'),7],[Buffer.from([0,10]),7],[Buffer.from([255,10]),14],[Buffer.from('123456789\n'),14]]){
     const p=spawnSync(process.execPath,['--input-type=module','-e',
       'import {readFileSync} from "node:fs";import {runHostedStdinMatchWasmV1 as run} from '+JSON.stringify(url)+';const r=await run(new WebAssembly.Module(readFileSync('+JSON.stringify(file)+')),process.stdin,8,65536);if(!r.retirement.ok)throw Error("retirement");process.exitCode=r.exitCode;'],{input:bytes,timeout:5000});
     assert.ifError(p.error);assert.equal(p.status,code,p.stderr.toString());assert.equal(p.stdout.length,0);
   }
   let entered,release;const pending=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
   const source={ [Symbol.asyncIterator](){return this;},async next(){entered();await blocked;return {done:false,value:Uint8Array.of(10)};},async return(){return {done:true};}};
   let settled=false;const execution=run(mod,source,8,8).then(x=>{settled=true;return x;});
   await pending;await new Promise(r=>setImmediate(r));assert.equal(settled,false);release();assert.deepEqual(await execution,{exitCode:7,outcome:'record',retirement:{ok:true}});
 }
 console.log('PASS compiled Wasm checked stdin: actual OS pipes, terminal outcomes, negative grammar, phase and event-loop progress');
}finally{rmSync(dir,{recursive:true,force:true});}
