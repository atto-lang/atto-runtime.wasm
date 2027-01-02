import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {getEventListeners} from 'node:events';
import {Worker} from 'node:worker_threads';
import {run_actor_api_guest, runIsolatedCoreGuest} from '../src/isolated-runner.mjs';

// Tiny executable modules for host boundary tests. Compiler-backed .atto
// evidence comes from the separate shared actor-api-v1 corpus.
const pin = bytes => createHash('sha256').update(bytes).digest('hex');
const run = (bytes, options) => run_actor_api_guest(bytes, {expectedSha256: pin(bytes), ...options});
const text = word => [word.length, ...Buffer.from(word)];
const section = (id, payload) => [id, payload.length, ...payload];
function guest(ops, {clock, clock_type = 0, main = clock ? 1 : 0, memory = [1,1,2]} = {}) {
  const body = [0,...ops,0x0b];
  const bytes = Uint8Array.from([
    0,97,115,109,1,0,0,0,
    ...section(1, [2,0x60,0,1,0x7e,0x60,0,1,0x7f]),
    ...clock ? section(2, [1,...text('atto'),...text(clock),0,clock_type]) : [],
    ...section(3, [1,0]),
    ...section(5, [1,...memory]),
    ...section(7, [2,...text('main'),0,main,...text('memory'),2,0]),
    ...section(10, [1,body.length,...body])
  ]);
  assert.ok(WebAssembly.validate(bytes), 'boundary test must use valid Wasm');
  return bytes;
}
const answer = guest([0x42,42]);
const endless = guest([0x03,0x40,0x0c,0,0x0b,0x42,0]);
const copied = guest([
  0x41,0,0x41,0,0x2d,0,0,0x41,1,0x6a,0x3a,0,0, // memory[0] += 1
  0x41,1,0x41,0,0x41,1,0xfc,10,0,0,             // memory.copy(1,0,1)
  0x41,1,0x31,0,0                               // i64.load8_u(1)
]);

test('separate guest memories start clean, even across concurrent runs and reuse', async () => {
  const input = copied.slice();
  const runs = Array.from({length: 4}, () => run(input));
  input.fill(0);
  for (const {value, admission} of await Promise.all(runs)) {
    assert.equal(value, 1n);
    assert.equal(admission.sha256, pin(copied));
    assert.equal(admission.hostCapabilities, 0);
  }
  assert.equal((await run(copied)).value, 1n);
  await assert.rejects(runIsolatedCoreGuest(copied), /extended instruction forbidden/);
});

test('only an exact monotonic clock import is permitted and main must be local', async () => {
  const clock = 'monotonic_ns';
  const timed = guest([0x10,0], {clock, memory:[1,1,0x80,0x20]});
  const {value, admission} = await run(timed);
  assert.ok(value > 0n);
  assert.equal(admission.memoryMaximumPages, 4096);
  assert.equal(admission.imports, 1);
  assert.equal(admission.hostCapabilities, 1);
  await assert.rejects(runIsolatedCoreGuest(timed), /host imports denied/);
  await assert.rejects(runIsolatedCoreGuest(answer, {maxMemoryPages: 4096}), /invalid maximum memory/);
  await assert.rejects(run(guest([0x42,42], {clock:'unix_ms'})), /unexpected clock import/);
  await assert.rejects(run(guest([0x42,42], {clock, clock_type:1})), /expected atto.monotonic_ns/);
  await assert.rejects(run(guest([0x42,42], {clock, main:0})), /defined in Wasm/);
});

test('pins and hard budgets cannot be relaxed by guest options or Wasm limits', async () => {
  await assert.rejects(run_actor_api_guest(answer), /invalid pinned/);
  await assert.rejects(run(answer, {expectedSha256: pin(copied)}), /SHA-256 mismatch/);
  await assert.rejects(run(answer, {maxMemoryPages: 4097}), /unsupported/);
  await assert.rejects(run(answer, {timeoutMs: 0}), /timeoutMs/);
  await assert.rejects(run(new Uint8Array((1 << 20) + 1)), /maximum byte size/);
  await assert.rejects(run(new Uint8Array(new SharedArrayBuffer(64))), /shared/i);
  for (const [memory, diagnostic] of [
    [[3,1,2], /shared/], [[0,1], /maximum/], [[1,17,17], /initial actor/],
    [[1,1,0x81,0x20], /linear memory exceeds/]
  ]) await assert.rejects(run(guest([0x42,42], {memory})), diagnostic);
});

test('deadline interrupts looping Wasm, trap and pre-cancellation leave capacity reusable', async () => {
  await assert.rejects(run(endless, {timeoutMs: 250}), /deadline exceeded/);
  await assert.rejects(run(guest([0])), /wasm runtime trap/);
  await assert.rejects(run(answer, {signal: AbortSignal.abort()}), {code:'ABORT_ERR'});
  const results = await Promise.all(Array.from({length:4}, () => run(answer)));
  assert.deepEqual(results.map(r => r.value), [42n,42n,42n,42n]);
});

test('successful execution wins against a late abort and duplicate completion', async t => {
  const controller = new AbortController();
  const stop = Worker.prototype.terminate;
  const retire = t.mock.method(Worker.prototype, 'terminate', function () {
    controller.abort();
    this.emit('message', {ok:false, error:'duplicate completion'});
    return stop.call(this);
  });
  const {value} = await run(answer, {signal:controller.signal});
  assert.equal(value, 42n);
  assert.equal(retire.mock.callCount(), 1);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('overload and cancellation hold all credits until physical exit despite duplicate events', async t => {
  const stop = Worker.prototype.terminate;
  const release = Promise.withResolvers();
  const retiring = Promise.withResolvers();
  const workers = [];
  // Delay only the physical stop. All four guests are real Workers.
  t.mock.method(Worker.prototype, 'terminate', function () {
    workers.push(this);
    if (workers.length === 4) retiring.resolve();
    return release.promise.then(() => stop.call(this));
  });
  const controller = new AbortController();
  const {signal} = controller;
  const settled = Promise.allSettled(Array.from({length:4}, () => run(endless, {signal})));
  try {
    await assert.rejects(run(answer), /concurrency quota/);
    await assert.rejects(runIsolatedCoreGuest(answer), /concurrency quota/);
    controller.abort();
    await retiring.promise;
    assert.equal(getEventListeners(signal, 'abort').length, 0);
    for (const worker of workers) {
      assert.notEqual(worker.threadId, -1);
      worker.emit('message', {ok:false, error:'late failure'});
      worker.emit('message', {ok:false, error:'duplicate failure'});
    }
    await assert.rejects(run(answer), /concurrency quota/);
  } finally {
    release.resolve();
  }
  for (const outcome of await settled) {
    assert.equal(outcome.status, 'rejected');
    assert.equal(outcome.reason.code, 'ABORT_ERR');
  }
  assert.equal(workers.length, 4);
  assert.ok(workers.every(worker => worker.threadId === -1));
  const next = Array.from({length:4}, () => run(answer));
  workers[0].emit('message', {ok:true, result:999n});
  await assert.rejects(run(answer), /concurrency quota/);
  assert.deepEqual((await Promise.all(next)).map(r => r.value), [42n,42n,42n,42n]);
  assert.equal(workers.length, 8);
});
