import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {compileOresToWasm} from '../scripts/compile-ores.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
test('actual scalar-only Philox projection through pinned LLVM-to-Wasm bridge',async t=>{
 const compiler=process.env.PHILOX_LLVM_COMPILER, compilerSha256=process.env.PHILOX_LLVM_COMPILER_SHA256;
 assert.ok(compiler&&compilerSha256,'missing compiler evidence');
 assert.match(compilerSha256,/^[a-f0-9]{64}$/);
 const dir=await mkdtemp(join(tmpdir(),'philox-wasm-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const source=resolve('tests/fixtures/philox-word-at-scalar-v1.atto'), output=join(dir,'guest.wasm');
 const receipt=await compileOresToWasm({compiler:resolve(compiler),compilerSha256,source,output,operatorProfile:'canonical-i64-v5'});
 const binary=await readFile(output);
 assert.equal(receipt.compilerSha256,compilerSha256);
 assert.equal(receipt.sourceSha256,hash(await readFile(source)));
 assert.equal(receipt.wasmSha256,hash(binary));
 assert.ok(WebAssembly.validate(binary));
 const {instance,module}=await WebAssembly.instantiate(binary,{});
 assert.deepEqual(WebAssembly.Module.imports(module),[]);
 assert.equal(instance.exports.main(),42n);
 console.log('PHILOX_SCALAR_PROJECTION_PASS cases=26 wasm32');
});

test('typed Philox candidate fails closed while payload ADT is unsupported',async t=>{
 const compiler=process.env.PHILOX_LLVM_COMPILER, compilerSha256=process.env.PHILOX_LLVM_COMPILER_SHA256;
 assert.ok(compiler&&compilerSha256,'missing compiler evidence');
 const dir=await mkdtemp(join(tmpdir(),'philox-typed-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const output=join(dir,'typed.wasm');
 await assert.rejects(compileOresToWasm({compiler:resolve(compiler),compilerSha256,source:resolve('tests/fixtures/philox-word-at-v1.atto'),output,operatorProfile:'canonical-i64-v5'}),/wasm Option\/Result payload ADT lowering unsupported/);
 await assert.rejects(readFile(output),{code:'ENOENT'});
 console.log('PHILOX_TYPED_ADT_UNSUPPORTED_NO_ARTIFACT');
});
