import { parentPort, workerData } from 'node:worker_threads';

// Only the compiled module and a scalar identity enter this isolate.
// No host admission token, caller buffer or imported memory crosses it.
const {module, generation} = workerData;
const guest = new WebAssembly.Instance(module).exports;
parentPort.once('message', ({mail, owner}) => {
  if (generation !== owner || typeof mail !== 'bigint') throw Error('E_STALE');
  parentPort.postMessage({generation, reply: guest.receive(mail)});
  parentPort.close();
});
parentPort.postMessage({generation, ready:true});
