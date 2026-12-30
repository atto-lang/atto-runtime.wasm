// Full Atto only. Exact scalar validation subset; NOT tagged endpoint parity.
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
const dir=new URL('./fixtures/time-index-segment-endpoint-scalar-v1/',import.meta.url);
const pins=["ac42f42d1634beb4285401be496049d517d64285","dcd0675dff714755c487e1c3ef970014c69c8a92","3d1faa940a5dd869e105dae1cdea8e63271d2794"];
async function source(){
 const parts=await Promise.all(['kernels.atto','main-suffix.atto','vectors.json'].map(n=>readFile(new URL(n,dir))));
 for(let i=0;i<3;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
 const kernel=parts[0].toString('utf8').match(/^pub fnc time_segment_range_valid\([^]*?^}/m);
 assert.ok(kernel);
 const rows=JSON.parse(parts[2]);
 assert.equal(rows.length,21);
 const lines=parts[1].toString('utf8').split('\n').filter(l=>l.startsWith('  if time_segment_range_valid('));
 assert.equal(lines.length,21);
 for(let i=0;i<21;i++){
  const v=rows[i];
  assert.equal(lines[i],'  if time_segment_range_valid('+v.args.join(', ')+') != '+v.valid+' then return '+(3*i+1)+'; fi');
 }
 return kernel[0]+'\npub fnc main() -> int {\n'+lines.join('\n')+'\nreturn 100;\n}\n';
}
test('exact scalar region and 21 case identities',async()=>{assert.match(await source(),/return 100;/)});
test('required native LLVM-to-Wasm segment validation subset',{skip:process.env.ATTO_TEMPORAL_WASM_REQUIRED!=='1',timeout:180000},async()=>{
 const compiler=process.env.ORESLANG_LLVM_COMPILER,digest=process.env.ORESLANG_LLVM_COMPILER_SHA256;
 assert.ok(compiler);assert.match(digest||'',/^[a-f0-9]{64}$/);
 const work=await mkdtemp(join(tmpdir(),'atto-segment-wasm-'));
 try {
  const input=join(work,'main.atto'),output=join(work,'main.wasm');
  await writeFile(input,await source(),{flag:'wx'});
  const receipt=await compileOresToWasm({compiler,compilerSha256:digest,source:input,output,environment:'browser',publication:'atomic'});
  const release=await readAtomicRelease(output);
  assert.equal(receipt.compilerSha256,digest);
  const result=await runIsolatedCoreGuest(release.wasm,{expectedSha256:receipt.wasmSha256,timeoutMs:5000});
  assert.equal(result.value,100n);assert.equal(result.admission.imports,0);assert.equal(result.admission.hostCapabilities,0);
  console.log('ATTO_SEGMENT_VALIDATION_WASM_PASS cases=21; tagged endpoints NOT_EXECUTED');
 } finally {await cleanupRealCompilerWorkspace(work)}
});
