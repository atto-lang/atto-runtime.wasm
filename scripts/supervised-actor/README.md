# Supervised integer actors on Node Workers

Run `node scripts/supervised-actor/run.mjs scripts/supervised-actor/siblings.atto`
or pass the executable run.mjs as the adapter to the platform conformance
supervised-actor-v1 check.sh. Run `node --test tests/supervised-actor-lifecycle.test.mjs`
for the resource and compiler controls. Node 22 or later is required.

This opt-in compiler emits an import-free WebAssembly module. The main
instance supplies the input, mode and child count. Each of up to eight
children instantiates the compiled receive function in a separate Worker.
Only a scalar generation and copied integer mail cross the boundary.
The workers supervisor reserves logical credits before Worker startup,
holds the receive and mailbox obligations until exit, and refunds on
initialization failure, cancellation and output failure. The only permitted
owner is the explicit workers binding. The trusted host orders the stages
and forwards by value. Positive receives use checked signed i64 addition.

Both modes have one message per actor. The test does not measure overlap,
charge V8 process memory, qualify browser Workers, or implement distributed
supervision. The existing LLVM scalar bridge remains unchanged.
