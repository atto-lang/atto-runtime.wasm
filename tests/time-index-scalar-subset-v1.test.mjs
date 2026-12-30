// Full Atto only: supplemental 13-case scalar lane. Never qualifies the
// complete 32-case canonical fixture or ADT match lowering.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compileOresToWasm} from '../scripts/compile-ores.mjs';
import {cleanupRealCompilerWorkspace} from '../scripts/cleanup-real-compiler.mjs';
import {readAtomicRelease} from '../scripts/atomic-release.mjs';
import {runIsolatedCoreGuest} from '../src/isolated-runner.mjs';
const dir=new URL('./fixtures/time-index-scalar-subset-v1/',import.meta.url);
const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
async function source(){
 const k=await readFile(new URL('kernels.atto',dir)),s=await readFile(new URL('main-suffix.atto',dir));
 assert.equal(blob(k),'7bacc0c0bfa3667dde8c073067cd9400cbb340c8');
 assert.equal(blob(s),'dcd95c1032fc3fe54feb5d5e618af100411bf989');
 // Extract exact source regions without rewriting the canonical arithmetic.
 const text=k.toString('utf8');
 const functions=['regular_extent_valid','window_valid','window_contains','time_intervals_overlap'];
 const selected=functions.map(name=>{
  const re=new RegExp('^pub fnc '+name+'\\([^]*?^}', 'm');
  const m=text.match(re);assert.ok(m,name);return m[0];
 });
 const cases=s.toString('utf8').split('\n').filter(l=>/then return (?:[1-9]|1[0-3]); fi$/.test(l));
 assert.equal(cases.length,13);
 for(let i=0;i<13;i++)assert.ok(cases[i].endsWith('return '+(i+1)+'; fi'));
 return selected.join('\n')+'\npub fnc main() -> int {\n'+cases.join('\n')+'\nreturn 42;\n}\n';
}
test('exact canonical source regions and 13 scalar case identities',async()=>{assert.match(await source(),/return 42;/)});
test('required real LLVM-to-Wasm scalar temporal subset', {skip:process.env.ATTO_TEMPORAL_WASM_REQUIRED!=='1',timeout:180000},async()=>{
 const compiler=process.env.ORESLANG_LLVM_COMPILER,digest=process.env.ORESLANG_LLVM_COMPILER_SHA256;
 assert.ok(compiler);assert.match(digest||'',/^[a-f0-9]{64}$/);
 const work=await mkdtemp(join(tmpdir(),'atto-temporal-wasm-'));
 try {
  const input=join(work,'main.atto'),output=join(work,'main.wasm');
  await writeFile(input,await source(),{flag:'wx'});
  const receipt=await compileOresToWasm({compiler,compilerSha256:digest,source:input,output,environment:'browser',publication:'atomic'});
  const release=await readAtomicRelease(output);
  assert.equal(receipt.compilerSha256,digest);
  const result=await runIsolatedCoreGuest(release.wasm,{expectedSha256:receipt.wasmSha256,timeoutMs:5000});
  assert.equal(result.value,42n);assert.equal(result.admission.imports,0);assert.equal(result.admission.hostCapabilities,0);
  console.log('ATTO_TEMPORAL_WASM_SCALAR_SUBSET_PASS cases=13; full ADT fixture NOT_EXECUTED');
 } finally {await cleanupRealCompilerWorkspace(work)}
});
