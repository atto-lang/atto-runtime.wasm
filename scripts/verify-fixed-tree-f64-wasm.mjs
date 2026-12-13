import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../runtime/fixed_tree_f64.c',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'atto-wasm-f64-tree-'));
function reference(v,lo=0,hi=v.length){
  const n=hi-lo;if(n===0)return 0;if(n===1)return v[lo];
  let cut=1;while(cut*2<n)cut*=2;
  return reference(v,lo,lo+cut)+reference(v,lo+cut,hi);
}
try {
  const pool=[0,-0,1,-1,1e16,-1e16,Number.MIN_VALUE,-Number.MIN_VALUE,Number.MAX_VALUE,-Number.MAX_VALUE,Infinity,-Infinity,NaN,0.1,-0.1];
  for(const opt of ['-O0','-O2']){
    const flags=['--target=wasm32','-msimd128','-ffreestanding','-nostdlib',opt,'-fno-fast-math','-ffp-contract=off','-fno-vectorize','-fno-slp-vectorize','-Wall','-Wextra','-Werror'];
    const asm=join(dir,'sum.s'), out=join(dir,'sum.wasm'), clang=process.env.CLANG||'clang';
    execFileSync(clang,[...flags,'-S',source,'-o',asm],{stdio:'inherit'});
    const code=readFileSync(asm,'utf8');
    for(const op of ['v128.load','v128.store','f64x2.add'])assert.ok(code.includes(op),`missing ${op}`);
    execFileSync(clang,[...flags,'-Wl,--no-entry','-Wl,--export=reduction_input','-Wl,--export=fixed_tree_sum',source,'-o',out],{stdio:'inherit'});
    const {instance}=await WebAssembly.instantiate(readFileSync(out));const e=instance.exports;
    const input=new Float64Array(e.memory.buffer,e.reduction_input(),1024);
    let checks=0;
    for(let n=0;n<=1024;n++)for(let seed=0;seed<12;seed++){
      input.fill(-123.5);
      for(let i=0;i<n;i++)input[i]=pool[(i*i+3*i+seed*7)%pool.length];
      const before=new Uint8Array(input.buffer,input.byteOffset,input.byteLength).slice();
      assert.ok(Object.is(e.fixed_tree_sum(n),reference(input.subarray(0,n))));
      assert.deepEqual(new Uint8Array(input.buffer,input.byteOffset,input.byteLength),before);checks++;
    }
    const before=input.slice();
    for(const invalid of [1025,0x7fffffff,0x80000000,-1]){assert.throws(()=>e.fixed_tree_sum(invalid),WebAssembly.RuntimeError);assert.deepEqual(input,before);}
    input.set([-0,-0]);assert.ok(Object.is(e.fixed_tree_sum(2),-0));
    input.set([1e16,1,-1e16,1]);assert.equal(e.fixed_tree_sum(4),0);
    assert.equal(checks,12300);
    console.log(`WASM_FIXED_TREE_PASS ${opt} checks=${checks}`);
  }
} finally {rmSync(dir,{recursive:true,force:true});}
