import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createCompiler,verifyCompilerBytes} from '../src/canonical-browser-compiler.mjs';
import {admit_browser_guest} from '../src/browser-tenant-guest-admission.mjs';
import {admit_task_guest,run_task_guest} from '../src/browser-task-guest.mjs';
import {createVirtualClock} from '../src/browser-task-reactor.mjs';
const local=path=>readFile(new URL('../'+path,import.meta.url));
const bytes=await local('test-support/play-compiler.wasm');
const receipt=JSON.parse(await local('test-support/play-compiler.receipt.json'));
await verifyCompilerBytes(bytes,receipt.compiler_sha256,receipt.compiler_bytes);
const compiler=await createCompiler(bytes);
const compile=source=>{const r=compiler.compile(source);assert.equal(r.ok,true,JSON.stringify(r.diagnostics));return r.wasm;};
// Time jumps to the next timer, so sleeps cost no waiting and the order is fixed.
const run=(source,options)=>run_task_guest(admit_task_guest(compile(source)),{clock:createVirtualClock(),...options});
const main=body=>`pub susp fnc main(): int {\n${body}\n}`;

test('tasks overlap: the shortest sleep prints first',async()=>{
  const r=await run(`susp fnc square(int n, int milliseconds): int {
  await sleeper(milliseconds);
  stdio.println(n);
  return n * n;
}
${main(`  val slow = task { return await square(1, 410); };
  val medium = task { return await square(2, 210); };
  val fast = task { return await square(3, 10); };
  return await slow + await medium + await fast;`)}`);
  assert.deepEqual([r.ok,r.value,r.stdout],[true,'14','3\n2\n1\n']);
});
test('a detached task finishes before the program ends',async()=>{
  const r=await run(main('do task { await sleeper(50ms); stdio.println(1.5); }; stdio.println("main"); return 7;'));
  assert.deepEqual([r.ok,r.value,r.stdout],[true,'7','main\n1.5\n']);
});
test('a real timer wakes the program',async()=>{
  const r=await run(main('await sleeper(20ms); return 42;'),{clock:undefined});
  assert.deepEqual([r.ok,r.value],[true,'42']);
});
test('a stopped program names its cause and keeps its output',async()=>{
  const overflow=await run(main('stdio.println(1); val t = task { return 9223372036854775807 + 1; }; return await t;'));
  assert.deepEqual([overflow.ok,overflow.message,overflow.stdout],[false,'E_PANIC: integer overflow','1\n']);
  const long=await run(main('await sleeper(60001); return 0;'));
  assert.match(long.message,/^E_TIMER: /);
});
test('a program can be stopped while it sleeps or loops',async()=>{
  for(const body of ['await sleeper(60s); return 1;','let i = 0; while (true) { set i <- i + 1; await 0; } return i;']){
    const control=new AbortController();
    const running=run(main(body),{clock:undefined,signal:control.signal});
    setTimeout(()=>control.abort(),20);
    assert.equal((await running).message,'E_STOPPED: the program was stopped');
  }
  assert.equal((await run(main('return 1;'),{signal:AbortSignal.abort()})).ok,false);
});
test('each admission takes only its own kind of guest',()=>{
  const task=compile(main('return 1;')),plain=compile('pub fnc main(): int { return 1; }');
  assert.throws(()=>admit_browser_guest(task),/E_WASM_MAIN/);
  assert.throws(()=>admit_task_guest(plain),/E_TASK_ABI: marker/);
  // A module whose task exports are not the exact set.
  const extra=Buffer.from(task),name=extra.indexOf('atto_task_close');
  assert.ok(name>0);extra.write('atto_task_clofe',name);
  assert.throws(()=>admit_task_guest(extra),/E_TASK_ABI: export atto_task_clofe/);
});
test('the scheduler and timers are the files the playground uses',async()=>{
  const vendored=JSON.parse(await local('test-support/browser-tasks.receipt.json'));
  assert.equal(vendored.source_repository,'atto-lang/atto-lang.github.io');
  assert.match(vendored.source_head,/^[a-f0-9]{40}$/);
  assert.deepEqual(Object.keys(vendored.files).sort(),['src/browser-task-reactor.mjs','src/browser-task-scheduler.mjs']);
  for(const [path,{sha256}] of Object.entries(vendored.files))
    assert.equal(createHash('sha256').update(await local(path)).digest('hex'),sha256,path);
});
