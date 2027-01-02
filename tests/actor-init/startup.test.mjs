import test from 'node:test';
import assert from 'node:assert/strict';
import {admit_browser_guest} from '../../src/browser-tenant-guest-admission.mjs';
import {runTenantGuest} from '../../src/browser-tenant-runtime.mjs';

// startup.wat assembled with wasmtime.wat2wasm, fixed for dependency-free Node tests.
const bytes=Buffer.from('0061736d01000000011b0560037f7e7e017f60027f7e0060017e006000017e60037f7e7e00023c03046174746f106163746f725f737061776e5f696e69740000046174746f0a6163746f725f73656e640001046174746f097072696e745f69363400020304030304040504010101010606017e0142000b072e04066d656d6f72790200046d61696e00030a6163746f725f696e697400040d6163746f725f7265636569766500050a2f031c004100422c42021000420010014100423a420910004200100142000b0900200120027d24000b0600230010020b00140b6174746f2e6163746f72730106576f726b65720026046e616d650115030005737061776e010473656e6402057072696e7407080100057374617465','hex');
test('startup copies values into private instances before DATA',async()=>{
  const {module,actor_names}=admit_browser_guest(bytes);
  const r=await runTenantGuest({actorNames:actor_names,instantiate:atto=>new WebAssembly.Instance(module,{atto})});
  assert.equal(r.ok,true,r.message);
  assert.equal(r.stdout,'4249');
  assert.equal(r.privateMemories,3);
});
test('ordinary spawn cannot call a parameterized startup',()=>{
  const other=Buffer.from('0061736d01000000011b0560037f7e7e017f60027f7e0060017e006000017e60037f7e7e00023703046174746f0b6163746f725f737061776e0000046174746f0a6163746f725f73656e640001046174746f097072696e745f69363400020304030304040504010101010606017e0142000b072e04066d656d6f72790200046d61696e00030a6163746f725f696e697400040d6163746f725f7265636569766500050a2f031c004100422c42021000420010014100423a420910004200100142000b0900200120027d24000b0600230010020b00140b6174746f2e6163746f72730106576f726b65720026046e616d650115030005737061776e010473656e6402057072696e7407080100057374617465','hex');
  assert.throws(()=>admit_browser_guest(other),/E_WASM_ACTOR_SIGNATURE/);
});

test('recovery preserves queued DATA and rejects a recycled memory',async()=>{
  for(const reuse of [false,true]){
    let first;
    const sequences=[];
    const result=await runTenantGuest({
      actorNames:['Worker'],restartLimit:1,
      instantiate(atto){
        const total=new WebAssembly.Global({value:'i64',mutable:true},0n);
        const memory=new WebAssembly.Memory({initial:1,maximum:1});
        const panic_code={value:0};
        return {exports:{
          atto_checkpoint_v1_0:total,memory:reuse&&first?first:memory,panic_code,
          main(){
            const ref=atto.actor_spawn_init(0,44n,2n);
            for(const value of [4n,0n,2n])atto.actor_send(ref,value);
            return 0n;
          },
          actor_init(type,seed,step){first??=memory;total.value=seed-step;},
          actor_receive(type,value,seq){
            sequences.push(seq);
            if(value===0n){total.value=999n;panic_code.value=1;throw new WebAssembly.RuntimeError('fault');}
            total.value+=value;atto.print_i64(total.value);
          }
        }};
      }
    });
    if(reuse){assert.equal(result.ok,false);assert.match(result.message,/E_MEMORY/);continue;}
    assert.equal(result.ok,true,result.message);
    assert.deepEqual(sequences,[0n,1n,0n]);
    assert.equal(result.stdout,'4648');
    assert.equal(result.privateMemories,2);
    assert.equal(result.tenantMemoryBytes,2*65536);
    assert.equal(result.peakSnapshotBytes,24);
    assert.equal(result.snapshotBytes,0);
  }
});
