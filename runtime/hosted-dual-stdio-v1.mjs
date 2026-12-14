// Explicit trusted compiler-output profile. Not a sandbox for arbitrary modules:
// the synchronous guest must be bounded and must not loop or call unknown code.
import {DualStdioShutdown,TripleStdioShutdown} from './dual-stdio-shutdown.mjs';
export function runHostedDualStdioV1(module,stdout,stderr,deadline=5000){return runProfile(module,stdout,stderr,null,deadline,false);}
export function runHostedTripleStdioV1(module,stdout,stderr,stdmeta=null,deadline=5000){return runProfile(module,stdout,stderr,stdmeta,deadline,true);}
async function runProfile(module,stdout,stderr,stdmeta,deadline,triple){
  if(!(module instanceof WebAssembly.Module))throw new TypeError('compiled hosted module required');
  if(!Number.isSafeInteger(deadline)||deadline<1||deadline>60000)throw new RangeError('invalid shutdown deadline');
  const namespace=triple?'atto.hosted.triple-stdio.v1':'atto.hosted.stdio.v1';
  const expected=['stderr_record','stdout_record','shutdown'];if(triple)expected.push('stdmeta_record');expected.sort();
  const imports=WebAssembly.Module.imports(module);
  if(imports.length!==expected.length||imports.some(x=>x.module!==namespace||x.kind!=='function')||
     imports.map(x=>x.name).sort().join(',')!==expected.join(','))throw new TypeError('wrong hosted stdio ABI');
  const host=triple?new TripleStdioShutdown(stdout,stderr,stdmeta,[1024,16384,1,1]):new DualStdioShutdown(stdout,stderr,[1024,16384,1,1]);
  let instance,called=false,intended=null,bytes=0,records=0,admissionFailure=null;
  function admit(fd,p,n){
    if(called||!instance)throw new Error('admission outside guest turn');
    if(admissionFailure!==null)return 1;
    const mem=instance.exports.memory;
    if(!Number.isInteger(p)||!Number.isInteger(n)||p<0||n<1||n>256||
       p>mem.buffer.byteLength-n||bytes+n>16384||records>=1024){admissionFailure='RECORD_BOUNDS';return 1;}
    let text;
    try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(new Uint8Array(mem.buffer,p,n));}
    catch{admissionFailure='INVALID_UTF8';return 1;}
    if(!text.endsWith('\n')){admissionFailure='INVALID_LINE';return 1;}
    const result=host[fd].tryAdmitImmediate(text);
    if(!result?.ok){admissionFailure=result?.code??'UNEXPECTED_PRESSURE';return 1;}
    bytes+=n;records++;return 0;
  }
  instance=new WebAssembly.Instance(module,{[namespace]:{
    stdout_record:(p,n)=>admit('stdout',p,n),stderr_record:(p,n)=>admit('stderr',p,n),
    ...(triple?{stdmeta_record:(p,n)=>admit('stdmeta',p,n)}:{}),
    shutdown:status=>{
      if(!instance||called||!Number.isInteger(status)||status<0||status>255||
         (admissionFailure!==null&&status!==74))throw new Error('invalid shutdown handoff');
      called=true;intended=status;
      // The real asynchronous shutdown is performed by the host after the
      // bounded synchronous Wasm turn returns. This is not its final receipt.
      return status;
    }
  }});
  if(!(instance.exports.memory instanceof WebAssembly.Memory)||instance.exports.memory.buffer.byteLength!==65536||
     typeof instance.exports.main!=='function')throw new TypeError('wrong hosted stdio exports');
  let guestFailure=null;
  try{const result=instance.exports.main();if(!called||result!==intended)throw new Error('missing or inconsistent shutdown handoff');}
  catch{guestFailure='GUEST_EXECUTION_FAILURE';intended=74;}
  const outcome=await host.shutdown(intended,deadline);
  return Object.freeze({...outcome,admissionFailure,guestFailure,quiescence:host.quiescence});
}
