import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {runIsolatedCoreGuest} from '../src/isolated-runner.mjs';

const [registry,directory,refRegistry,intrinsicRegistry]=process.argv.slice(2);
const hash=data=>createHash('sha256').update(data).digest('hex');
const data=readFileSync(registry);
assert.equal(hash(data),'7d772745fec8af8e1830cf9ddd66a1d62684a30029e1924dc399cfdf798557ef');
const refs=refRegistry?readFileSync(refRegistry):null;
if(refs)assert.equal(hash(refs),'c8e6d8a445d65283cf2b8aa624d9ca48863bd436334e2e995bb359f30a574ca6');
const intrinsic=intrinsicRegistry?readFileSync(intrinsicRegistry):null;
if(intrinsic){
  assert(refs,'reference registry required');
  assert.equal(hash(intrinsic),'97eab069e189c7f576e970e04195866b47ebc1c89e5987bc513759e7b511bbfc');
}
const rows=Buffer.concat([data,refs,intrinsic].filter(Boolean));
const files=new Set(readdirSync(directory));
let passed=0;
for(const line of rows.toString('utf8').trimEnd().split('\n')){
  const [id,value]=line.split('\t');
  if(value==='reject')continue;
  const name=(id.startsWith('intrinsic_')?'intrinsic-':'guest-')+id+'.wasm';
  assert(files.delete(name),name);
  const bytes=readFileSync(join(directory,name));
  const guest=await runIsolatedCoreGuest(bytes,{entry:'main',expectedSha256:hash(bytes)});
  assert.equal(guest.value,BigInt(value),id);
  passed++;
}
assert.equal(files.size,0);
assert.equal(passed,intrinsic?98:refs?91:77);
console.log('isolated scalar guest results verified:',passed);
