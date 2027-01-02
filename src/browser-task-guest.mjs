/** Admits and runs guests whose main may wait: `pub susp fnc main`. The
 *  compiler gives them the task ABI `atto.task.v1` instead of a `main` export
 *  (atto-source.rs docs/TASK_ABI_V1.md). admit_browser_guest() refuses them, so
 *  a host that only calls `main` never receives one.
 *
 *  Not admitted here: task guests with actors, and the checked-wake profile. */
import {coreFunctionSignature} from '../scripts/core-i64-abi.mjs';
import {actor_names} from './wasm-profile.mjs';
import {admitted_module} from './browser-tenant-guest-admission.mjs';
import {double_text,explained} from './browser-tenant-guest.mjs';
import {createScheduler} from './browser-task-scheduler.mjs';
import {createReactor,realClock} from './browser-task-reactor.mjs';

export const TASK_SECTION='atto.task.v1';
const OUTPUT_LIMIT=65536;
const I32=0x7f,I64=0x7e;
const SIGNATURES=Object.freeze({
  atto_task_main:[[],[I64]],atto_task_resume:[[I64,I64],[I32]],atto_task_request:[[I64],[I64]],
  atto_task_result:[[I64],[I64]],atto_task_close:[[I64],[]]
});
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);

export function admit_task_guest(input){
  const {bytes,module,imports,pages}=admitted_module(input);
  const sections=WebAssembly.Module.customSections(module,TASK_SECTION);
  if(sections.length!==1||sections[0].byteLength!==1||new Uint8Array(sections[0])[0]!==1)throw Error('E_TASK_ABI: marker');
  if(actor_names(module).length||imports.some(x=>x.name.startsWith('actor_')))throw Error('E_TASK_ABI: actors are not admitted');
  const allowed={...Object.fromEntries(Object.keys(SIGNATURES).map(name=>[name,'function'])),panic_code:'global',memory:'memory'};
  const exports=WebAssembly.Module.exports(module);
  for(const {name,kind} of exports)if(!Object.hasOwn(allowed,name)||allowed[name]!==kind)throw Error('E_TASK_ABI: export '+name);
  if(!pages||!exports.some(x=>x.name==='memory'))throw Error('E_TASK_ABI: memory');
  for(const [name,[params,results]] of Object.entries(SIGNATURES)){
    const found=exports.some(x=>x.name===name)&&coreFunctionSignature(bytes,name);
    if(!found||!same(found.params,params)||!same(found.results,results))throw Error('E_TASK_ABI: signature of '+name);
  }
  return {bytes,module,imports:imports.map(x=>x.module+'.'+x.name),memory_pages:pages};
}

/** Runs the program until main and every task it started have finished. The
 *  result has the fields of run_browser_guest(), plus the number of tasks.
 *  As there, whoever owns the Worker owns the deadline. `signal` stops a
 *  program between turns. */
export async function run_task_guest(admitted,{clock=realClock(),signal=null}={}){
  if(!(admitted?.module instanceof WebAssembly.Module))throw new TypeError('E_ABI: admitted task guest required');
  let stdout='',truncated=false,exports=null;
  const write=text=>{
    if(truncated)return;
    const room=OUTPUT_LIMIT-stdout.length;
    if(text.length<=room){stdout+=text;return;}
    let cut=room;if(cut>0&&/[\uD800-\uDBFF]/.test(text[cut-1]))cut--;
    stdout+=text.slice(0,cut);truncated=true;
  };
  const atto={
    print_i64:x=>write(String(x)),print_bool:x=>write(x?'true':'false'),print_f64:x=>write(double_text(x)),
    print_newline:()=>write('\n'),
    print_str:(at,length)=>{
      if(at<0||length<0||at+length>exports.memory.buffer.byteLength)throw Error('E_MEMORY: invalid print span');
      write(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(exports.memory.buffer,at,length)));
    }
  };
  const reactor=createReactor({clock});
  let scheduler=null;
  const stopped=()=>{if(signal?.aborted)throw Error('E_STOPPED: the program was stopped');};
  const report=result=>({...result,stdout,truncated,actors:0,privateMemories:1,
    tenantMemoryBytes:admitted.memory_pages*65536,turns:scheduler?.turns??0});
  // Ends a wait for a timer; the loop then sees that it has been stopped.
  const wake=()=>reactor.close();
  try{
    ({exports}=new WebAssembly.Instance(admitted.module,{atto}));
    scheduler=createScheduler({reactor,guest:{
      main:()=>exports.atto_task_main(),
      resume:(handle,value)=>{stopped();return exports.atto_task_resume(handle,value);},
      request:handle=>exports.atto_task_request(handle),
      result:handle=>exports.atto_task_result(handle),
      close:handle=>exports.atto_task_close(handle)
    }});
    signal?.addEventListener('abort',wake,{once:true});
    stopped();
    const {value,tasks}=await scheduler.run();
    return report({ok:true,value:value.toString(),tasks});
  }catch(error){
    const message=signal?.aborted?'E_STOPPED: the program was stopped':
      error instanceof RangeError?'E_PANIC: stack exhausted (recursion too deep)':String(explained(error,exports??{}).message);
    return report({ok:false,message});
  }finally{signal?.removeEventListener('abort',wake);scheduler?.close();reactor.close();}
}
