import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../runtime/simd_tail_kernel.c',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'atto-wasm-simd-'));
try {
  for(const opt of ['-O0','-O2']) {
    const flags=['--target=wasm32','-msimd128','-ffreestanding','-nostdlib',opt,'-fno-vectorize','-fno-slp-vectorize','-Wall','-Wextra','-Werror'];
    const out=join(dir,'kernel.wasm'), asm=join(dir,'kernel.s');
    const clang=process.env.CLANG||'clang';
    execFileSync(clang,[...flags,'-S',source,'-o',asm],{stdio:'inherit'});
    for(const opcode of ['v128.load','v128.store','i32x4.add']) assert.ok(readFileSync(asm,'utf8').includes(opcode),`missing ${opcode}`);
    execFileSync(clang,[...flags,'-Wl,--no-entry','-Wl,--export=source_buffer','-Wl,--export=target_buffer','-Wl,--export=add_rows',source,'-o',out],{stdio:'inherit'});
    const {instance}=await WebAssembly.instantiate(readFileSync(out));
    const e=instance.exports;
    const a=new Uint32Array(e.memory.buffer,e.source_buffer(),1028);
    const b=new Uint32Array(e.memory.buffer,e.target_buffer(),1028);
    assert.ok(a.byteOffset + a.byteLength <= b.byteOffset || b.byteOffset + b.byteLength <= a.byteOffset, "buffers overlap");
    let updates=0, padding=0;
    for(let n=0;n<=1024;n++) {
      a.fill(0xdeadbeef);b.fill(0xa5a5a5a5);
      for(let i=0;i<n;i++){a[i]=(0xffffffff-i*17)>>>0;b[i]=(i*31+5)>>>0;}
      const before=a.slice(), expected=b.slice();
      for(let i=0;i<n;i++)expected[i]=(expected[i]+before[i])>>>0;
      e.add_rows(n);
      assert.deepEqual(a,before);assert.deepEqual(b,expected);
      updates+=n;padding+=1028-n;
    }
    // A rejected call must not modify any buffer, even if it traps later.
    const oldA=a.slice(), oldB=b.slice();
    for(const invalid of [1025,0x7fffffff,0x80000000,-1]) {
      assert.throws(()=>e.add_rows(invalid),WebAssembly.RuntimeError);
      assert.deepEqual(a,oldA);assert.deepEqual(b,oldB);
    }
    // A valid call after rejection remains independent of previous invocations.
    const again=oldB.slice();
    again[0]=(again[0]+oldA[0])>>>0;
    e.add_rows(1);assert.deepEqual(a,oldA);assert.deepEqual(b,again);
    assert.equal(updates,524800);assert.equal(padding,528900);
    console.log(`WASM_SIMD_TAIL_PASS ${opt} cases=1025 updates=${updates} inactive=${padding}`);
  }
} finally {rmSync(dir,{recursive:true,force:true});}
