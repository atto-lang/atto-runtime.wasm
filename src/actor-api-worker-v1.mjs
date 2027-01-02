import {createHash} from 'node:crypto';
import {parentPort, workerData} from 'node:worker_threads';
import {assertCoreI64Entry} from '../scripts/core-i64-abi.mjs';
import {inspect_actor_api_bytes} from '../scripts/inspect-core-memory.mjs';
import {assertVisibilityProfileEntry} from './visibility-profile.mjs';

// All Wasm preflight, compilation and execution happen under the Worker's
// deadline. The only host operation available to the program is a clock.
function execute() {
  if (Object.keys(process.env).length !== 0) throw Error('actor Worker inherited host environment');
  const sha256 = createHash('sha256').update(workerData.bytes).digest('hex');
  if (sha256 !== workerData.options.expectedSha256) throw Error('guest artifact SHA-256 mismatch');
  const {bytes, memoryCount, memoryInitial, memoryMaximum} = inspect_actor_api_bytes(workerData.bytes);
  if (memoryCount !== 1) throw Error('one bounded private actor memory required');
  assertCoreI64Entry(bytes, 'main', true);
  const module = new WebAssembly.Module(bytes);
  assertVisibilityProfileEntry(module, 'main');
  const imports = WebAssembly.Module.imports(module);
  const exports = WebAssembly.Module.exports(module);
  if (exports.length !== 2 || !exports.some(e => e.kind === 'memory' && e.name === 'memory'))
    throw Error('expected only main and memory exports');
  const host = imports.length ? {atto: {monotonic_ns: () => process.hrtime.bigint()}} : {};
  const instance = new WebAssembly.Instance(module, host);
  const result = instance.exports.main();
  if (typeof result !== 'bigint') throw Error('actor main did not return i64');
  const admission = {
    schemaVersion: 1, profile: 'atto.actor-api-worker-v1', entry: 'main',
    sha256, bytes: bytes.byteLength, imports: imports.length, hostCapabilities: imports.length,
    memoryInitialPages: memoryInitial, memoryMaximumPages: memoryMaximum
  };
  return {ok: true, result, admission};
}

try {
  parentPort.postMessage(execute());
} catch (error) {
  const prefix = error instanceof WebAssembly.RuntimeError ? 'wasm runtime trap: ' : '';
  parentPort.postMessage({ok: false, error: prefix + String(error.message).slice(0, 450)});
}
