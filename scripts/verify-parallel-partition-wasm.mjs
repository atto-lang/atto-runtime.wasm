import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('../runtime/parallel_partition.c', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'atto-wasm-partition-'));
const max = (1n << 64n) - 1n;
try {
  for (const opt of ['-O0','-O2']) {
    const out = join(dir, 'partition.wasm');
    execFileSync(process.env.CLANG || 'clang', ['--target=wasm32','-nostdlib',opt,
      '-Wall','-Wextra','-Werror','-Wl,--no-entry','-Wl,--export=partition_boundary',source,'-o',out], {stdio:'inherit'});
    const {instance} = await WebAssembly.instantiate(readFileSync(out));
    const boundary = (n,p,i) => BigInt.asUintN(64, instance.exports.partition_boundary(n,p,i));
    let checks = 0;
    for (const n of [0n,1n,2n,3n,7n,8n,9n,63n,64n,max/2n,max-1n,max]) {
      for (let p=1;p<=256;p++) {
        let previous=0n;
        for(let i=0;i<p;i++) {
          const begin=boundary(n,p,i),end=boundary(n,p,i+1);
          assert.equal(begin,previous);
          assert.equal(begin,n*BigInt(i)/BigInt(p));
          assert.equal(end,n*BigInt(i+1)/BigInt(p));
          assert.ok(begin<=end&&end<=n);
          previous=end; checks++;
        }
        assert.equal(previous,n);
        assert.throws(()=>boundary(n,p,p+1),WebAssembly.RuntimeError);
      }
      for(const p of [0xfffffffe,0xffffffff])for(const i of [0,1,Math.floor(p/2),p-2,p-1]) {
        assert.equal(boundary(n,p,i),n*BigInt(i)/BigInt(p));
        assert.equal(boundary(n,p,i+1),n*BigInt(i+1)/BigInt(p));checks++;
      }
      assert.throws(()=>boundary(n,0,0),WebAssembly.RuntimeError);
    }
    assert.equal(checks,394872);
    console.log(`WASM_PARTITION_PASS ${opt} ranges=${checks}`);
  }
} finally {rmSync(dir,{recursive:true,force:true});}
