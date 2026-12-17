// Host authenticates; actual freestanding Wasm constructs canonical bytes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const mod=new WebAssembly.Module(readFileSync(process.argv[2]));assert.deepEqual(WebAssembly.Module.imports(mod),[]);
const w=new WebAssembly.Instance(mod).exports, input=Buffer.from(w.memory.buffer,w.roster_input(),185),out=Buffer.from(w.memory.buffer,w.roster_output(),224);
const h=b=>createHash('sha256').update(b).digest(),key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),type:'pkcs8',format:'der'});
const pub=i=>createPublicKey(key(i)),raw=i=>pub(i).export({type:'spki',format:'der'}).subarray(12),u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b};
const scope=h('fixture tenant/group/topic generation'),tag=Buffer.from('atto-fixture-roster-v1\0'),ackTag=Buffer.from('atto-fixture-roster-ack-v1\0');
const entry=(id,epoch,seed)=>Buffer.concat([Buffer.alloc(16,id),u64(epoch),raw(seed)]);
const a=entry(1,1n,2),b=entry(2,1n,3),a2=entry(1,9007199254740993n,4);
function manifest(seq,body,x,y){const payload=Buffer.concat([scope,u64(seq),h(body),Buffer.from([2]),x,y]);payload.copy(input);const n=w.manifest();if(!n)return null;assert.equal(n,tag.length+185);const m=Buffer.from(out.subarray(0,n));assert.deepEqual(m,Buffer.concat([tag,payload]));return m}
function ackMessage(m,member){const bytes=Buffer.concat([h(m),member]);bytes.copy(input);const n=w.ack();assert.equal(n,ackTag.length+88);const result=Buffer.from(out.subarray(0,n));assert.deepEqual(result,Buffer.concat([ackTag,bytes]));return result}
function accept(m,sig,member,receipt){if(!verify(null,m,pub(1),sig))return false;const start=tag.length+73;if(!member.equals(m.subarray(start,start+56))&&!member.equals(m.subarray(start+56,start+112)))return false;const k=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),member.subarray(24)]),type:'spki',format:'der'});return verify(null,ackMessage(m,member),k,receipt)}
const old=manifest(1n,'old event',a,b),fresh=manifest(2n,'new event',a2,b),os=sign(null,old,key(1)),fs=sign(null,fresh,key(1)),as=sign(null,ackMessage(old,a),key(2)),ns=sign(null,ackMessage(fresh,a2),key(4));
assert.equal(h(old).toString('hex'),'0b4230cc5769643424087bf3c04de39f0b0385b676ae4534188f9a293365f93d');
assert(accept(old,os,a,as)&&accept(fresh,fs,a2,ns));assert(!accept(old,os,a2,ns)&&!accept(old,os,a,ns)&&!accept(fresh,fs,a,as));
for(const [x,y] of [[b,a],[a,a],[entry(1,0n,2),b],[a,entry(2,1n,2)]])assert.equal(manifest(1n,'old event',x,y),null);
for(let bit=0;bit<512;bit++){const bad=Buffer.from(os);bad[bit>>3]^=1<<(bit&7);assert(!accept(old,bad,a,as));const receipt=Buffer.from(as);receipt[bit>>3]^=1<<(bit&7);assert(!accept(old,os,a,receipt))}
console.log('WASM_HISTORICAL_ROSTER_PASS golden=1 bitflips=1024 malformed_rosters=4 imports=0 host_crypto=1 guest_atto=0');
