import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
assert.equal(process.argv.length,3);
const module = await WebAssembly.compile(readFileSync(process.argv[2]));
assert.deepEqual(WebAssembly.Module.imports(module),[]);
const {exports:e}=await WebAssembly.instantiate(module);
const canon=0x7ff8000000000000n, mask=(1n<<64n)-1n, scale=1n<<52n;
const records=createHash('sha256'), outcomes=createHash('sha256');
let count=0,rejected=0;
for(let x=0;x<256;x++)assert.equal(e.bool_tag(x),x<=1?x:-1);
for(let sign=0n;sign<2n;sign++)for(let exp=0n;exp<2048n;exp++)for(const frac of [0n,1n,2n,(1n<<51n)-1n,1n<<51n,(1n<<51n)+1n,scale-1n]){
 const bits=sign*(1n<<63n)+exp*scale+frac, want=exp===2047n&&frac!==0n?canon:bits;
 assert.equal(e.normalize(bits)&mask,want);
 assert.equal(e.admitted(bits),Number(bits===want));
 const actual=Buffer.from(Array.from({length:8},(_,i)=>e.wire_byte(bits,i)));
 const expected=Buffer.alloc(8);expected.writeBigUInt64LE(want);
 assert.deepEqual(actual,expected);
 assert.equal(e.wire_byte(bits,8),256);
 records.update(actual);outcomes.update(Buffer.from([Number(bits===want)]));
 rejected+=Number(bits!==want);count++;
}
assert.equal(count,28672);assert.equal(rejected,11);
assert.equal(records.digest('hex'),'c2b2bed4a2e63ec3104d692b0d70c2748f1e214b93ee9185f2410ec192d3e620');
assert.equal(outcomes.digest('hex'),'4355f5af26932c61650c3a4cfb5efa0a1b6d2980f99463c566b4bfa95b46259f');
console.log('WASM_SCALAR_WIRE_REFERENCE_PASS bool=256 f64=28672 noncanonical=11');
