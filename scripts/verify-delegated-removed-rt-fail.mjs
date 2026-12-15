#!/usr/bin/env node
// Actual delegated browser compiler admission, not an independent Wasm compiler.
// The caller must build the exact reviewed Rust source and supply its artifact hash.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const [path,expectedHash,fixtures]=process.argv.slice(2);
assert.equal(process.argv.length,5);
assert.match(expectedHash,/^[a-f0-9]{64}$/);
const digest=(b,alg='sha256')=>createHash(alg).update(b).digest('hex');
const bytes=readFileSync(path);
assert.ok(bytes.length>=8&&bytes.length<=64*1024*1024);
assert.equal(digest(bytes),expectedHash);
const mod=new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(mod),[]);
const api=new WebAssembly.Instance(mod,{}).exports;
assert.equal(api.abi_version(),2);
const manifestBytes=readFileSync(join(fixtures,'manifest.json'));
const gitBlob=b=>digest(Buffer.concat([Buffer.from('blob '+b.length+'\0'),b]),'sha1');
assert.equal(gitBlob(manifestBytes),'d32809bf4b3ea3c5dd56189b99cd6916227154cf');
const manifest=JSON.parse(manifestBytes);
assert.equal(manifest.schema,'atto.removed-rt-fail.v1');
assert.equal(manifest.cases.length,8);
const decoder=new TextDecoder('utf-8',{fatal:true});
function input(b){
 const ptr=api.input_ptr(), cap=api.input_capacity();
 assert.ok(b.length>0&&b.length<=Math.min(cap,262144));
 const memory=new Uint8Array(api.memory.buffer);
 assert.ok(ptr>=0&&ptr+b.length<=memory.length);
 memory.set(b,ptr);
}
function diagnostic(){
 const mem=new Uint8Array(api.memory.buffer), ptr=api.error_ptr();
 assert.ok(ptr>=0&&ptr<mem.length);
 let end=ptr;while(end<mem.length&&end-ptr<4096&&mem[end]!==0)end++;
 assert.ok(end>ptr&&end<mem.length&&mem[end]===0);
 return decoder.decode(mem.subarray(ptr,end));
}
const runner=fileURLToPath(new URL('./run-bounded-exception-bang-guest.mjs',import.meta.url));
let rejects=0,guests=0;
const fixturesById=new Map(manifest.cases.map(x=>[x.id,x]));
const order=['plain','comment-control','tab','newline','block-trivia','line-comment-control','line-trivia','unreachable'];
assert.equal(fixturesById.size,order.length);
for(const id of order){
 const c=fixturesById.get(id);assert.ok(c);
 assert.equal(c.path,id+'.atto');
 const b=readFileSync(join(fixtures,c.path));
 assert.equal(gitBlob(b),c.git_blob_sha1,id);
 if(c.expected.kind==='compile_rejection'){
  for(const entry of ['compile','compile_strict_i64','compile_js']){
   input(b);assert.equal(api[entry](b.length),1,id+' '+entry);
   assert.equal(api.result_length(),0,'stale result '+id+' '+entry);
   assert.match(diagnostic(),/E_REMOVED_RT_FAIL/,id+' '+entry);rejects++;
  }
 }else{
  assert.equal(c.expected.kind,'return_i64');
  input(b);assert.equal(api.compile(b.length),0,id);
  const ptr=api.result_ptr(),len=api.result_length(),mem=new Uint8Array(api.memory.buffer);
  assert.ok(len>=8&&len<=1024*1024&&ptr>=0&&ptr+len<=mem.length);
  const guest=Buffer.from(mem.slice(ptr,ptr+len));
  const child=spawnSync(process.execPath,['--max-old-space-size=128',runner],{input:guest,encoding:'utf8',timeout:5000,maxBuffer:65536,env:{PATH:process.env.PATH??'',NODE_OPTIONS:''}});
  assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
  const receipt=JSON.parse(child.stdout);
  assert.equal(receipt.scope,'ISOLATED_COMPILED_GUEST');
  assert.equal(receipt.value,c.expected.value);assert.equal(receipt.stdout,'');guests++;
 }
}
assert.equal(rejects,18);assert.equal(guests,2);
console.log('WASM_DELEGATED_REMOVED_RT_FAIL_PASS rejects=18 guests=2 compiler_sha256='+expectedHash);
