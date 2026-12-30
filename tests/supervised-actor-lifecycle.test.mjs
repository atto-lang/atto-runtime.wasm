import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile} from '../scripts/supervised-actor/compile.mjs';
import {run, quota} from '../scripts/supervised-actor/run.mjs';
const source = name => readFileSync(new URL('../scripts/supervised-actor/'+name+'.atto',import.meta.url),'utf8');
const ordinary = source('ordinary'), serial = source('serial'), pair = source('siblings');
const zero = [0n,0n,0n,0n];

test('closed Wasm module has no imports and guards the i64 addition', () => {
  for (const delta of [0n, 1n, 63n, 64n, 8192n, (1n<<63n)-1n]) {
    const module = new WebAssembly.Module(compile(ordinary.replace('41','0').replace('+ 1','+ '+delta)));
    assert.deepEqual(WebAssembly.Module.imports(module),[]);
    const guest = new WebAssembly.Instance(module).exports;
    assert.equal(guest.receive(guest.input()),delta);
    if (delta) assert.throws(()=>guest.receive((1n<<63n)-1n),WebAssembly.RuntimeError);
  }
});

test('supervised Worker lifecycle, terminal ordering and complete refund', async () => {
  for (const [program, mode, n, expected] of [
    [ordinary,'Concurrent',1,'42'],[serial,'Serial',1,'42'],[pair,'Concurrent',2,'42'],
    [pair.replace('define actor','define serial actor').replace('+ 7','+ 9'),'Serial',2,'46']
  ]) {
    const gate = quota(n), events = [];
    await run(program, s=>{
      assert.equal(s,expected);
      assert.equal(gate.usage[3],BigInt(n));
    }, e=>events.push(e),gate);
    assert.deepEqual(events,[...Array(n).fill('ready '+mode),...Array(n).fill('sent'),'output',...Array(n).fill('done')]);
    assert.deepEqual(gate.usage,zero);
  }
});

test('denial after first child, cancellation and output failure leave no debt',async()=>{
  for (const phase of ['denied','sent','output']) {
    const gate=quota(phase==='denied'?1:2), events=[], controller=new AbortController();
    await assert.rejects(run(pair,()=>{throw Error('bad sink');}, e=>{
      events.push(e);
      if (phase==='sent' && e==='sent') controller.abort(Error('cancel'));
    },gate,controller.signal), phase==='denied'?/E_SPAWN_QUOTA/:phase==='sent'?/cancel/:/bad sink/);
    assert.deepEqual(gate.usage,zero);
    assert(!events.includes('done'));
  }
});

test('no fallback for orphaned, malformed, unbound or overflowing stages', () => {
  for (const bad of [
    ordinary.replace(' under workers',''), serial.replace('workers','other'),
    ordinary.replace('under workers','under workers under workers'),
    ordinary.replace('41','4 1'), ordinary.replace('41','9223372036854775808'),
    ordinary.replace('ActorMail<int>','ActorMail<bool>'),ordinary.replace('self.end();',''),
    ordinary.replaceAll(/\bworker\b/g,'gpu'),ordinary+' garbage',
    pair.replace('intermediate.value','result.value'),pair.replace('28','9223372036854775800')
  ]) assert.throws(()=>compile(bad),/E_/);
});
