import { parentPort, workerData } from 'node:worker_threads';

// Only the compiled module and a scalar identity enter this isolate.
// No host admission token, caller buffer or imported memory crosses it.
const {module, generation} = workerData;
const guest = new WebAssembly.Instance(module).exports;
parentPort.on('message', ({mail, owner, last, index}) => {
  if (generation !== owner || typeof mail !== 'bigint') throw Error('E_STALE');
  parentPort.postMessage({generation, index, reply: guest.receive(mail)});
  if (last) parentPort.close();
});
parentPort.postMessage({generation, ready:true});
