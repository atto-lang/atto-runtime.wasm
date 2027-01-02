#!/usr/bin/env node
import { Worker } from 'node:worker_threads';
import { constants, writeSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { compilePlan } from './compile.mjs';
import { ActorSpawnQuotaGate } from '../../src/actor-spawn-quota-gate.mjs';
import { RetirementMailbox } from '../../src/actor-retirement-mailbox-v1.mjs';
import { encode } from '../../src/actor-adt-data-wire-v1.mjs';

// Logical units: one owned scalar, one frame credit, one wire record, one slot.
// Worker engine overhead is separately bounded by the fixed worker count.
const charge = [8n,1n,15n,1n];
export function quota(count) {
  return new ActorSpawnQuotaGate(charge.map(n => n * BigInt(count)), count, 1);
}

function start(module, permit, signal) {
  const worker = new Worker(new URL('./child.mjs', import.meta.url),
    {workerData:{module, generation:permit.generation}, execArgv:[]});
  let failure, waiter;
  const fail = error => {
    failure ??= error;
    if (waiter) waiter(null);
  };
  worker.on('error', fail);
  const abort = () => fail(Error('E_CANCELLED'));
  signal?.addEventListener('abort', abort, {once:true});
  const exited = new Promise(resolve => worker.once('exit', status => {
    signal?.removeEventListener('abort', abort);
    if (waiter || status !== 0) fail(Error('E_WORKER_EXIT'));
    resolve(status);
  }));
  worker.on('message', event => {
    if (!waiter || event?.generation !== permit.generation) fail(Error('E_STALE'));
    else waiter(event);
  });
  function next(timeoutMs = 10000) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(Error('E_TIMEOUT')), timeoutMs);
      waiter = event => {
        clearTimeout(timer);
        waiter = undefined;
        if (failure) reject(failure);
        else resolve(event);
      };
    });
  }
  return {worker, exited, next};
}

async function retire(child, gate) {
  const {permit, box, thread, handler, receive, init} = child;
  gate.retire(permit);
  if (thread) {
    await thread.worker.terminate();
    await thread.exited;
  }
  if (init) gate.completeInit(init, false);
  if (handler) box.finishHandler(handler);
  if (receive) gate.finishReceive(receive);
  box.abort();
  if (!box.tryRetire()) throw Error('E_LIVE_MAILBOX');
  gate.releaseAfterQuiescence(permit);
}

// One statically selected workers scope. Every reservation enters the
// cleanup list before constructing the corresponding Worker.
export async function run(source, write, trace, gate = quota(8), signal, maxChildren = 8) {
  const {bytes, inputs} = compilePlan(source);
  const module = new WebAssembly.Module(bytes);
  const main = new WebAssembly.Instance(module).exports;
  // Validate the whole plan before creating Workers or issuing init leases.
  if (!Number.isInteger(maxChildren) || maxChildren < 1 || maxChildren > 8) throw Error('E_SPAWN_POLICY');
  if (main.count() > BigInt(maxChildren)) throw Error('E_SPAWN_QUOTA');
  const mode = main.serial() ? 'Serial' : 'Concurrent';
  const children = [];
  try {
    for (let i = 0; i < Number(main.count()); ++i) {
      signal?.throwIfAborted();
      const child = {box:new RetirementMailbox(1,15,1), permit:gate.reserve(charge)};
      children.push(child);
      child.init = gate.beginInit(child.permit);
      child.thread = start(module, child.permit, signal);
      if ((await child.thread.next(60000)).ready !== true) throw Error('E_READY');
      const ready = gate.completeInit(child.init,true);
      child.init = null;
      if (!ready) throw Error('E_FENCED');
      trace('ready ' + mode);
    }
    let value = main.input();
    const turns = inputs?.length ?? children.length;
    for (let index = 0; index < turns; ++index) {
      const child = children[inputs ? 0 : index];
      const last = !inputs || index === turns - 1;
      if (inputs) value = inputs[index];
      signal?.throwIfAborted();
      const {box, thread, permit} = child;
      box.commit(box.reserve(encode({kind:'ok', value})));
      if (last) box.close();
      trace('sent');
      child.receive = gate.tryEnterReceive(permit);
      if (!child.receive) throw Error('E_FENCED');
      const event = box.dispatch();
      if (event.kind !== 'message') throw Error('E_MAILBOX');
      child.handler = event.handler;
      signal?.throwIfAborted();
      thread.worker.postMessage({last, index, owner:permit.generation, mail:event.value.value});
      const result = await thread.next();
      if (result.index !== index || typeof result.reply !== 'bigint' || (last && await thread.exited !== 0)) throw Error('E_REPLY');
      value = result.reply;
      if (inputs || index === turns - 1) {
        signal?.throwIfAborted();
        await write(String(value));
        trace('output');
        signal?.throwIfAborted();
      }
      box.finishHandler(child.handler);
      child.handler = null;
      gate.finishReceive(child.receive);
      child.receive = null;
    }
  } finally {
    const results = await Promise.allSettled(children.map(child => retire(child, gate)));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  for (const child of children) trace('done');
}

async function readSource(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 65536) throw Error('E_SOURCE');
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const {bytesRead} = await file.read(data,offset,data.length-offset,null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw Error('E_SOURCE');
    return new TextDecoder('utf8',{fatal:true}).decode(data.subarray(0,offset));
  } finally { await file.close(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 3) throw Error('expected one actor source');
    const raw = process.env.ATTO_WORKERS_MAX_CHILDREN ?? '8';
    if (raw.length !== 1 || raw < '1' || raw > '8') throw Error('E_SPAWN_POLICY');
    const limit = Number(raw);
    const gate = quota(limit);
    await run(await readSource(process.argv[2]), value => {
      if (writeSync(1, value) !== value.length) throw Error('E_OUTPUT');
    }, console.error, gate, undefined, limit);
    if (gate.usage.some(Boolean)) throw Error('E_RESOURCE_IMBALANCE');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
