#!/usr/bin/env node
// Isolated executor for the compiler's memory-free, pure scalar fixture ABI.
// The compiler documents that memory is exported only for strings/classes/actors.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const bytes=readFileSync(0);
assert.ok(bytes.length>=8&&bytes.length<=1024*1024);
const mod=new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(mod),[]);
assert.deepEqual(WebAssembly.Module.exports(mod).map(x=>x.name+':'+x.kind).sort(),['main:function','panic_code:global']);
const api=new WebAssembly.Instance(mod,{}).exports;
assert.equal(BigInt(api.panic_code.value),0n);
const value=api.main();
assert.equal(typeof value,'bigint');
assert.equal(BigInt(api.panic_code.value),0n);
process.stdout.write(JSON.stringify({scope:'ISOLATED_COMPILED_GUEST',value:String(value),stdout:'',panic_code:'0'})+'\n');
