import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../runtime/layout_quota.c',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'atto-layout-quota-'));
const max=(1n<<64n)-1n;
try {
  for(const opt of ['-O0','-O2']) {
    const out=join(dir,'quota.wasm');
    execFileSync(process.env.CLANG||'clang',['--target=wasm32','-nostdlib',opt,'-Wall','-Wextra','-Werror','-Wl,--no-entry','-Wl,--export=layout_quota_admits',source,'-o',out],{stdio:'inherit'});
    const {instance}=await WebAssembly.instantiate(readFileSync(out));
    const admit=instance.exports.layout_quota_admits;
    let checks=0;
    for(let alignment=1;alignment<=4096;alignment*=2){
      const a=BigInt(alignment);
      const values=[0n,1n,a-1n,a,a+1n,2n*a-1n,2n*a,2n*a+1n,max/2n,max-a,max-a+1n,max-1n,max];
      for(const extent of values)for(const quota of [...values,extent,extent===0n?0n:extent-1n])for(const profile of [0,1]){
        const rounded=(extent+a-1n)/a*a;
        const expected=(profile===0?extent:rounded)<=quota;
        assert.equal(admit(extent,alignment,quota,profile),Number(expected));checks++;
      }
    }
    for(const a of [0,3,4095,4097,0xffffffff])assert.throws(()=>admit(0n,a,0n,0),WebAssembly.RuntimeError);
    for(const p of [2,3,0xffffffff])assert.throws(()=>admit(0n,1,0n,p),WebAssembly.RuntimeError);
    assert.equal(checks,5070);
    console.log(`WASM_QUOTA_PASS ${opt} decisions=${checks}`);
  }
} finally {rmSync(dir,{recursive:true,force:true});}
