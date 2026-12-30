// Host-only reference semantics for future/option wrappers; not Oreslang guest lowering.
const optionBrand = new WeakSet();
const none = Object.freeze({tag: 'none'});
optionBrand.add(none);

export const None = none;
export function Some(value) {
  const option = Object.freeze({tag: 'some', value});
  optionBrand.add(option);
  return option;
}
export function flattenOption(value) {
  if (!optionBrand.has(value)) throw new TypeError('Option required');
  let result = value;
  const seen = new Set();
  while (result.tag === 'some' && optionBrand.has(result.value)) {
    if (seen.has(result)) throw new TypeError('cyclic Option');
    seen.add(result);
    result = result.value;
  }
  return result;
}
// Javascript Promise resolution intrinsically assimilates nested promises;
// this observer adds revocation, but never cancels a shared producer.
// Pending producer reactions retain only this small state, not the observer's
// AbortSignal, rejection reason or Promise resolver after retirement.
function finishObserver(state, ok, value) {
  if (state.settled) return;
  state.settled = true;
  const {signal,onAbort,resolve,reject}=state;
  state.signal=state.onAbort=state.resolve=state.reject=null;
  signal?.removeEventListener('abort',onAbort);
  (ok?resolve:reject)(value);
}
function observeProducer(source,state) {
  source.then(value=>finishObserver(state,true,value),
              error=>finishObserver(state,false,error));
}
export function flattenFuture(source, {signal} = {}) {
  if (!(source instanceof Promise)) throw new TypeError('Promise required');
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new TypeError('AbortSignal required');
  }
  return new Promise((resolve,reject)=>{
    const state={settled:false,signal,onAbort:null,resolve,reject};
    state.onAbort=()=>{
      if(state.settled||!state.signal.aborted)return;
      finishObserver(state,false,state.signal.reason);
    };
    if(signal?.aborted)state.onAbort();
    else signal?.addEventListener('abort',state.onAbort);
    // Even an already cancelled observer must drain later producer failure.
    try { observeProducer(source,state); }
    catch(error){ finishObserver(state,false,error); }
  });
}
