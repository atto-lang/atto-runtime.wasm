#!/usr/bin/env node
import {open} from 'node:fs/promises';
import {ACTOR_API_BYTES} from './inspect-core-memory.mjs';
import {run_actor_api_guest} from '../src/isolated-runner.mjs';

const [path, expectedSha256] = process.argv.slice(2);
if (process.argv.length !== 4 || !/^[a-f0-9]{64}$/.test(expectedSha256))
  throw Error('usage: node scripts/run-actor-api-worker-v1.mjs PROGRAM.wasm SHA256');
const file = await open(path, 'r');
const bytes = Buffer.alloc(ACTOR_API_BYTES + 1);
let length = 0;
try {
  if (!(await file.stat()).isFile()) throw Error('expected a regular Wasm file');
  while (length < bytes.length) {
    const {bytesRead} = await file.read(bytes, length, bytes.length - length);
    if (!bytesRead) break;
    length += bytesRead;
  }
} finally {
  await file.close();
}
const {value, admission} = await run_actor_api_guest(bytes.subarray(0, length), {expectedSha256});
console.log(JSON.stringify({value: String(value), admission}));
