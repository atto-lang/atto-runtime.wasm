// Trusted closed compiler-output echo runner. No ambient capabilities.
// Each guest turn returns before the host awaits a read or write admission.
// Payload is retained by the descriptor until dispatch, then transferred
// once into the bounded output queue; output delivery is a separate receipt.
import {StdinStreamContinuation} from './stdin-descriptor-broker.mjs';
export async function runHostedStdinEchoV1(guest,source,host,recordLimit=65536,chunkLimit=65536,deadline=5000){
  if(!guest||typeof guest.begin!=="function"||typeof guest.resumeRead!=="function"||typeof guest.resumeWrite!=="function"||
     !host||typeof host.shutdown!=="function"||typeof host.stdout?.tryAdmitImmediate!=="function"||typeof host.stdout?.admit!=="function")throw new TypeError("trusted guest and output host required");
  if(!Number.isSafeInteger(deadline)||deadline<1||deadline>60000)throw new RangeError("invalid deadline");
  const gate=new StdinStreamContinuation(source,recordLimit,chunkLimit);
  let exitCode=74,outcome=null,admissionFailure=null,retirement;
  try{
    if(guest.begin()!==1)throw Error("invalid read request");
    const read=gate.beginRead();if(!read.ok)throw Error("input reservation failed");
    if(!gate.retire(read.token)||!await read.wake||gate.wakeToken!==read.token)throw Error("invalid read wake");
    const d=gate.dispatch(read.token);if(d.state!=="ready")throw Error("invalid dispatch");
    const result=await d.result;
    outcome=result.ok?(result.value===null?"eof":"record"):"error";
    const tag=outcome==="record"?0:outcome==="eof"?1:2;
    const command=guest.resumeRead(tag,tag===0?result.value:null);
    if(tag===0){
      if(typeof command?.write!=="string"||command.write!==result.value)throw Error("invalid echo command");
      let admission=host.stdout.tryAdmitImmediate(command.write);
      if(admission===null)admission=await host.stdout.admit(command.write).admitted;
      admissionFailure=admission.ok?null:admission.code;
      exitCode=guest.resumeWrite(admission.ok?0:1);
    }else exitCode=command?.exitCode;
    if(!Number.isInteger(exitCode)||exitCode<0||exitCode>255)throw Error("invalid status");
  }catch(e){
    // Drain accepted prefix and retire input on internal guest failure.
    await Promise.all([gate.revoke(),host.shutdown(74,deadline)]);throw e;
  }
  const closing=gate.revoke();
  const output=await host.shutdown(exitCode,deadline);
  retirement=await closing;
  return Object.freeze({...output,exitCode:!retirement.ok&&output.exitCode===0?74:output.exitCode,outcome,admissionFailure,retirement});
}

// Trusted compiler-output only, no arbitrary-module admission guarantee.
export function runHostedStdinEchoWasmV1(module,source,host,recordLimit=65536,chunkLimit=65536,deadline=5000){
  if(!(module instanceof WebAssembly.Module)||WebAssembly.Module.imports(module).length!==0||
    WebAssembly.Module.exports(module).map(x=>x.kind+":"+x.name).sort().join(",")!=="function:begin,function:resume_read,function:resume_write,memory:memory")
    throw new TypeError("wrong hosted stdin echo ABI");
  const g=new WebAssembly.Instance(module).exports;
  if(g.memory.buffer.byteLength!==65536)throw new TypeError("wrong payload capacity");
  const memory=new Uint8Array(g.memory.buffer);
  const guest={
    begin:()=>g.begin(),
    resumeRead(tag,payload){
      const bytes=tag===0?new TextEncoder().encode(payload):new Uint8Array();
      if(bytes.length>memory.length)throw RangeError("payload quota");
      try{
        memory.set(bytes);
        const command=g.resume_read(tag,bytes.length);
        if(tag===0){
          if(command!==-1)throw Error("invalid write command");
          return {write:new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(memory.subarray(0,bytes.length))};
        }
        return {exitCode:command};
      }finally{
        // Release guest transfer bytes before waiting for output admission.
        memory.fill(0);bytes.fill(0);
      }
    },
    resumeWrite:tag=>g.resume_write(tag)
  };
  return runHostedStdinEchoV1(guest,source,host,recordLimit,chunkLimit,deadline);
}
