import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {compileOresToWasm} from '../scripts/compile-ores.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
test('actual compact bitwise scalar Philox projection through pinned LLVM-to-Wasm bridge',async t=>{
 const compiler=process.env.PHILOX_LLVM_COMPILER, compilerSha256=process.env.PHILOX_LLVM_COMPILER_SHA256;
 if(!compiler&&!compilerSha256&&!process.env.PHILOX_WASM_REQUIRED)return t.skip('real native compiler opt-in required');
 assert.ok(compiler&&compilerSha256,'missing compiler evidence');
 assert.match(compilerSha256,/^[a-f0-9]{64}$/);
 const dir=await mkdtemp(join(tmpdir(),'philox-wasm-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const source=resolve('tests/fixtures/philox-word-at-compact-bitwise.atto'), output=join(dir,'guest.wasm');
 const compilerBuiltins=process.env.PHILOX_WASM_BUILTINS, compilerBuiltinsSha256=process.env.PHILOX_WASM_BUILTINS_SHA256;
 assert.ok(compilerBuiltins&&compilerBuiltinsSha256,'missing pinned compiler-rt archive');
 const args={compiler:resolve(compiler),compilerSha256,source,output,clang:'clang-18',operatorProfile:'canonical-i64-v5',compilerBuiltins,compilerBuiltinsSha256};
 await assert.rejects(compileOresToWasm({...args,compilerBuiltinsSha256:'0'.repeat(64)}),/compiler builtins SHA-256 does not match/);
 await assert.rejects(readFile(output),{code:'ENOENT'});
 await assert.rejects(compileOresToWasm({...args,environment:'browser'}),/legacy provenance-only/);
 await assert.rejects(readFile(output),{code:'ENOENT'});
 const receipt=await compileOresToWasm(args);
 assert.equal(receipt.compilerBuiltinsSha256,compilerBuiltinsSha256);
 const provenance=JSON.parse(await readFile(output+'.provenance.json','utf8'));
 assert.equal(provenance.compilerBuiltinsSha256,compilerBuiltinsSha256);
 const binary=await readFile(output);
 assert.equal(receipt.compilerSha256,compilerSha256);
 assert.equal(receipt.sourceSha256,hash(await readFile(source)));
 assert.equal(receipt.wasmSha256,hash(binary));
 assert.ok(WebAssembly.validate(binary));
 const {instance,module}=await WebAssembly.instantiate(binary,{});
 assert.deepEqual(WebAssembly.Module.imports(module),[]);
 assert.equal(instance.exports.main(),42n);
 console.log('PHILOX_COMPACT_BITWISE_SCALAR_PASS cases=26 wasm32');
});


test('checked multiply remains fail-closed at signed i64 boundaries with pinned runtime',async t=>{
 const compiler=process.env.PHILOX_LLVM_COMPILER,compilerSha256=process.env.PHILOX_LLVM_COMPILER_SHA256;
 if(!compiler&&!compilerSha256&&!process.env.PHILOX_WASM_REQUIRED)return t.skip('real native compiler opt-in required');
 const dir=await mkdtemp(join(tmpdir(),'philox-overflow-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const compilerBuiltins=process.env.PHILOX_WASM_BUILTINS,compilerBuiltinsSha256=process.env.PHILOX_WASM_BUILTINS_SHA256;
 for(const [i,a,b,expected] of [[0,'9223372036854775807','2',null],[1,'(-9223372036854775807-1)','-1',null],[2,'(-9223372036854775807-1)','1',-(1n<<63n)],[3,'9223372036854775807','0',0n],[4,'-7','6',-42n]]){
  const source=join(dir,'case-'+i+'.atto'),output=join(dir,'case-'+i+'.wasm');
  await writeFile(source,'fnc product(int a, int b): int { return a*b; } pub fnc main(): int { return product('+a+','+b+'); }');
  await compileOresToWasm({compiler,compilerSha256,compilerBuiltins,compilerBuiltinsSha256,source,output,clang:'clang-18',operatorProfile:'canonical-i64-v5'});
  const {instance,module}=await WebAssembly.instantiate(await readFile(output),{});
  assert.deepEqual(WebAssembly.Module.imports(module),[]);
  if(expected===null)assert.throws(()=>instance.exports.main(),WebAssembly.RuntimeError);
  else assert.equal(instance.exports.main(),expected);
 }
 console.log('CHECKED_MULTIPLY_BOUNDARY_PASS cases=5');
});
