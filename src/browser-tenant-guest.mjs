/** Runs an admitted browser guest (see browser-tenant-guest-admission.mjs) on
 *  the vendored tenant scheduler.
 *
 *  browser-tenant-runtime.mjs is checked byte for byte against its receipt, so
 *  what it lacks for guests of the current Rust compiler is added here:
 *  printing a double, and the cause of a stopped program. */
import {runCanonicalGuest,runTenantGuest} from './browser-tenant-runtime.mjs';

/** Guest `panic_code` values, as the Rust compiler's other browser hosts read them. */
const PANICS=Object.freeze({
  1:'integer overflow',2:'division by zero',3:'object heap exhausted',
  4:'invalid generator handle/state',5:'generator dispatch budget exhausted',
  6:'stack exhausted (recursion too deep)',7:'invalid task handle/state',
  8:'shift distance outside 0 to 63',9:'an expected value was missing',
  10:'array index out of range'
});

/** Text of a double as Java's Double.toString and the other backends print it. */
export function double_text(x){
  if(Number.isNaN(x))return 'NaN';
  if(x===Infinity)return 'Infinity';
  if(x===-Infinity)return '-Infinity';
  if(x===0)return Object.is(x,-0)?'-0.0':'0.0';
  const size=Math.abs(x);
  if(size>=1e-3&&size<1e7){const s=String(x);return s.includes('.')?s:s+'.0';}
  const [digits,exponent]=x.toExponential().split('e');
  return (digits.includes('.')?digits:digits+'.0')+'E'+exponent.replace('+','');
}

/** The error to report for a guest call that failed. Host errors are unchanged. */
export function explained(error,exports){
  // The guest's tag for thrown errors is private, so the value cannot be read.
  if(typeof WebAssembly.Exception==='function'&&error instanceof WebAssembly.Exception)
    return Error('E_UNCAUGHT: an error was thrown and nothing caught it');
  if(!(error instanceof WebAssembly.RuntimeError))return error;
  const panic=PANICS[exports.panic_code?.value];
  return panic?Error('E_PANIC: '+panic,{cause:error}):error;
}

/** The scheduler's guest record for the result of admit_browser_guest(). */
export function tenant_guest(admitted){
  if(!(admitted?.module instanceof WebAssembly.Module)||!Array.isArray(admitted.actor_names))
    throw new TypeError('E_ABI: admitted browser guest required');
  const {module,actor_names}=admitted;
  return {actorNames:actor_names,instantiate(atto){
    // The scheduler's print_i64 writes the text of its argument. Going through
    // it keeps doubles under the same output limit and closed-run check.
    const host={...atto,print_f64:x=>atto.print_i64(double_text(x))};
    const {exports}=new WebAssembly.Instance(module,{atto:host});
    const view={memory:exports.memory,panic_code:exports.panic_code};
    for(const name of ['main','actor_init','actor_receive']){
      const call=exports[name];
      if(typeof call!=='function')continue;
      view[name]=(...args)=>{try{return call(...args);}catch(error){throw explained(error,exports);}};
    }
    return {exports:view};
  }};
}

/** Runs the whole program in one synchronous call. */
export const run_browser_guest=admitted=>runCanonicalGuest(tenant_guest(admitted));
/** Gives the event loop a turn between actor messages. */
export const run_browser_guest_turns=async admitted=>runTenantGuest(tenant_guest(admitted));
