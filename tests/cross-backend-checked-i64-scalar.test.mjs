import test from "node:test";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {createReadStream} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {compileOresToWasm} from "../scripts/compile-ores.mjs";

const compiler=process.env.ORESLANG_LLVM_COMPILER;
const parityRequired=process.env.ORESLANG_SCALAR_PARITY_REQUIRED==="1";
async function verifyCompilerSha256(path,expected){
  assert.match(expected??"",/^[0-9a-f]{64}$/,
    "strict wasm32 scalar parity requires a lowercase 64-byte-hex SHA-256 pin");
  const actual=createHash("sha256");
  for await(const chunk of createReadStream(resolve(path)))actual.update(chunk);
  assert.equal(actual.digest("hex"),expected,
    "LLVM compiler executable changed without reviewed source identity");
}
async function requirePinnedCompilerInParityMode(){
  if(!parityRequired)return;
  assert(compiler,"strict scalar parity requires an actual LLVM compiler");
  await verifyCompilerSha256(compiler,process.env.ORESLANG_LLVM_COMPILER_SHA256);
}

function unavailable(t){
  if(compiler)return false;
  if(parityRequired)assert.fail("real LLVM-to-Wasm compiler required for scalar parity; skipping forbidden");
  t.skip("not executed: ORESLANG_LLVM_COMPILER is not configured");
  return true;
}
const header="// oreslang:checked-i64-v1\n";
const waveSourceSha256={
  "34": "2d186d0c400c23c6fcdf1df963580351eacea82250097a1cd083a1cc308b40f5",
  "35": "73e5fc703df0b0d3af6898c156ff105ec28e8dfc639f2a02ccca0f1cd3c69dd8",
  "36": "2ca62fbe11d05cb219a4be255669842994c279e0e0a5208fbc3d3a0e4c047d29",
  "37": "efb740b31d72bfdc1eecc8a7eb87a7b84c8961f444fbbcc08a142ca54cf7c97b",
  "38": "391467d7baf7b84b339a63e55be2395d9a8a4d92b5719f249df428b34bac7ccd",
  "39": "d1fa2dc614cd61c442ab1bfa5683fac50cc9d72139e0dcdf0a67b3610d427bd6",
  "40": "0322dc2a7d48fed12d917aaaf2a50c025b77402a2b21fdbb87224fece59b44b0",
  "41": "3483cb15d4b2f2c24f90ba65e55e886b59eaea2190aa9c18f8ed10badba04e76",
  "50": "939b28fccd280d8a3690ebd4d874f263a9ddfe0c87d420d93b9bd684ffe34074",
  "51": "873112bfda242442d29a8b2ba9f74bc494db44e4e66ac51484ad886786bb525b",
  "52": "2ee8ae2204d348d177a995e1086543fbc9fcff3d66c80827d40468f2953a9157",
  "53": "171928949cd43a61f2072f311f94e27f697968848d07b1b90affc9e061d3c41e",
  "54": "61cf977237ae559e2a759efde340e31b62f95a244702b94f8641ff24931ebecf",
  "55": "a1da8a0e27b1a72a6371447868cd75d192f3b0da18122c53ac48cfc848f2320f",
  "56": "ea84b5d71bbb8a7356fe87b70c04a0518da28c53fb2e271d2b6429bbe6a44581",
  "57": "ba3cd5f0d90f7b6f9c4776561f5b7149dfd2c7d420492fe98df3f249a3fb9922"
};


async function compileMain(t,expression,name){
  if(unavailable(t))return null;
  await requirePinnedCompilerInParityMode();
  const dir=await mkdtemp(join(tmpdir(),"oreslang-wasm-parity-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const source=join(dir,"main.ores"), output=join(dir,"main.wasm");
  const waveNames=[
    "grouped precedence","double negation","left associative subtraction",
    "signed multiplication","negative multiplication chain","i64 max minus large",
    "i64 min plus max","nested grouping",
    "left associative product","paired negative differences","grouped zero difference",
    "six times seven","parenthesized negative product","max self cancellation",
    "min self cancellation","unit multiplication group"
  ];
  const caseIds=["34","35","36","37","38","39","40","41","50","51","52","53","54","55","56","57"];
  const waveIndex=name?.startsWith("wave/")?waveNames.indexOf(name.slice(5)):-1;
  if(name?.startsWith("wave/"))assert(waveIndex>=0,"unrecognized shared Oreslang parity case");
  const waveId=waveIndex<0?null:caseIds[waveIndex];
  const guestSource=waveId&&Object.hasOwn(waveSourceSha256,waveId)
    ? "// "+waveId+": candidate source-identical checked-i64 scalar program.\n"
      + "// Expected integer result 42; guest execution on each backend is unverified.\n"
      + "pub fnc main(): int { return "+expression+"; }\n"
    : header+"pub fnc main(): int { return "+expression+"; }\n";
  if(waveId){
    assert.equal(createHash("sha256").update(guestSource,"utf8").digest("hex"),
      waveSourceSha256[waveId],"Wasm guest source bytes differ from shared Oreslang corpus");
  }
  await writeFile(source,guestSource);
  await compileOresToWasm({compiler:resolve(compiler),source,output});
  const bytes=await readFile(output);
  // Scalar guests must be self-contained; an import cannot stand in for
  // the Oreslang main implementation or a hidden host arithmetic oracle.
  const module=new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module),[],"unexpected host import in scalar guest");
  const instance=await WebAssembly.instantiate(module,{});
  assert.equal(typeof instance.exports.main,"function");
  return instance.exports.main;
}

for(const [name,expression,expected] of [
  ["precedence","2 + 3 * 4",14n],
  ["parentheses","(2 + 3) * 4",20n],
  ["negative","-7 + 3",-4n],
  ["max","9223372036854775807",9223372036854775807n],
  ["min","-9223372036854775808",-9223372036854775808n],
  ["zero","0",0n],
  ["signed multiplication","-7 * -6",42n],
  ["wave/grouped precedence","(2 + 3) * 8 + 2",42n],
  ["wave/double negation","-(-42)",42n],
  ["wave/left associative subtraction","(100 - 16) - 42",42n],
  ["wave/signed multiplication","-7 * -6",42n],
  ["wave/negative multiplication chain","(7 - 14) * -6",42n],
  ["wave/i64 max minus large","9223372036854775807 - 9223372036854775765",42n],
  ["wave/i64 min plus max","-9223372036854775808 + 9223372036854775807 + 43",42n],
  ["wave/nested grouping","2 * (3 + 4) * 3",42n],
  ["wave/left associative product","2 * 3 * 7",42n],
  ["wave/paired negative differences","(0 - 7) * (0 - 6)",42n],
  ["wave/grouped zero difference","(21 + 21) + (0 - 0)",42n],
  ["wave/six times seven","6 * 7",42n],
  ["wave/parenthesized negative product","(-7) * (-6)",42n],
  ["wave/max self cancellation","9223372036854775807 - 9223372036854775807 + 42",42n],
  ["wave/min self cancellation","-9223372036854775808 - (-9223372036854775808) + 42",42n],
  ["wave/unit multiplication group","(100 - 58) * (0 + 1)",42n],
]){
  test("checked-i64 cross-backend scalar: "+name,async t=>{
    const main=await compileMain(t,expression,name); if(!main)return;
    assert.equal(main(),expected);
  });
}

for(const [name,expression] of [
  ["add overflow","9223372036854775807 + 1"],
  ["subtract overflow","-9223372036854775808 - 1"],
  ["multiply overflow","9223372036854775807 * 2"],
  ["unary negate minimum","-(-9223372036854775808)"],
]){
  test("checked-i64 cross-backend overflow traps: "+name,async t=>{
    const main=await compileMain(t,expression); if(!main)return;
    assert.throws(()=>main(),WebAssembly.RuntimeError);
  });
}

// `/` on two ints gives a double. Integer.div_trunc truncates toward zero.
// Exercise actual guests rather than accepting obsolete frontend denial.
for(const [expression,expected] of [
  ["Integer.div_trunc(7, 2)",3n],["Integer.div_trunc(-7, 2)",-3n],["Integer.div_trunc(7, -2)",-3n],["Integer.div_trunc(-7, -2)",3n],
  ["Integer.div_trunc(1, 2)",0n],["Integer.div_trunc(-1, 2)",0n],["Integer.div_trunc(-9223372036854775808, 2)",-4611686018427387904n]
]){
  test("signed integer quotient wasm32 guest: "+expression,async t=>{
    const main=await compileMain(t,expression);
    if(main)assert.equal(main(),expected);
  });
}

// Explicit boundary probes, including checked runtime failure and strict compiler rejection.
// All skip when LLVM compiler is absent; a skipped test is never evidence of parity.
for(const [name,expression] of [
  ["overflowing literal","9223372036854775808"],
  ["removed xor operator","5 ^ 3"],
]){
  test("five-backend scalar rejection: "+name,async t=>{
    if(unavailable(t))return;
    await requirePinnedCompilerInParityMode();
    const dir=await mkdtemp(join(tmpdir(),"oreslang-wasm-reject-"));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const source=join(dir,"negative.ores"),output=join(dir,"negative.wasm");
    await writeFile(source,header+"pub fnc main(): int { return "+expression+"; }\n");
    await assert.rejects(()=>compileOresToWasm({compiler:resolve(compiler),source,output}));
    await assert.rejects(()=>readFile(output),"rejected compiler must not publish Wasm");
  });
}

test("LLVM binary pin rejects altered bytes and absent or malformed digests",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"oreslang-wasm-compiler-pin-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const binary=join(dir,"compiler.bin");
  await writeFile(binary,"reviewed-compiler-v1");
  const reviewed=createHash("sha256").update("reviewed-compiler-v1").digest("hex");
  await verifyCompilerSha256(binary,reviewed);
  await writeFile(binary,"modified-compiler-v2");
  await assert.rejects(()=>verifyCompilerSha256(binary,reviewed),/changed without reviewed/);
  await assert.rejects(()=>verifyCompilerSha256(binary,""),/lowercase 64-byte-hex/);
  await assert.rejects(()=>verifyCompilerSha256(binary,"A".repeat(64)),/lowercase 64-byte-hex/);
});


// Oreslana's arithmetic-only S0 admission. This crosses the real LLVM
// compiler -> wasm32 artifact -> no-import WebAssembly guest boundary.
// The unchanged Array/Option/class ledger is NOT supported by this host.
for (const [name, expression, expected] of [
  ["capacity-zero", "(4096 - 64) + (32 * 2) - 4096", 0n],
  ["nonzero-execution", "73", 73n],
  ["i64-upper-bound", "(9223372036854775807 - 9223372036854775800) * 6", 42n],
]) {
  test("Oreslana compiled Wasm scalar guest: "+name, async t=>{
    const main=await compileMain(t, expression);
    if(!main)return;
    assert.equal(main(),expected,"real wasm32 guest numeric mismatch");
  });
}
test("Oreslana checked overflow cannot be hidden by multiplication by zero",async t=>{
  const main=await compileMain(t,"(9223372036854775807 + 1) * 0");
  if(!main)return;
  assert.throws(()=>main(),WebAssembly.RuntimeError);
});

// Orestra-inspired scalar capacity arithmetic: this does NOT execute the
// Orestra scheduler, CAS admission, actor authority, or network transport.
// Pin a real LLVM compiler and observe the no-import wasm32 guest result.
for (const [name, expression, expected] of [
  ["reservation-capacity-zero", "(1000 - 600) - 400", 0n],
  ["reservation-capacity-boundary", "(9223372036854775807 - 9223372036854775700) - 65", 42n],
  ["runtime-nonzero-canary", "73", 73n],
]) {
  test("Orestra-inspired native wasm32 scalar gate: "+name, async t=>{
    const main=await compileMain(t, expression);
    if(!main)return;
    assert.equal(main(),expected,"actual wasm32 guest result, not host arithmetic");
  });
}
test("Orestra-inspired receiver-bound overflow must not wrap",async t=>{
  const main=await compileMain(t,"(9223372036854775807 + 1) - 1");
  if(!main)return;
  assert.throws(()=>main(),WebAssembly.RuntimeError);
});


// Canonical four-backend corpus. LLVM-to-Wasm is target qualification,
// not an independent source compiler. Do not rewrite the shared fixture.
const tupleBytes=await readFile(new URL("./fixtures/net-native-tuple-corpus-v1.json",import.meta.url));
assert.equal(createHash("sha1").update("blob "+tupleBytes.length+"\0").update(tupleBytes).digest("hex"),
  "d9c3aa4bdb6df10b0a97d384fc5a0d9e7ab09aec");
const tupleCorpus=JSON.parse(tupleBytes);
assert.equal(tupleCorpus.schema,"atto.net.scalar-tuple-guest.v1");
assert.deepEqual(["positive","negative","overflow"].map(k=>tupleCorpus[k].length),[13,8,2]);
const tupleIds=["positive","negative","overflow"].flatMap(k=>tupleCorpus[k].map(row=>row.id));
assert.equal(new Set(tupleIds).size,23);
const sourceDigest=source=>createHash("sha256").update(source,"utf8").digest("hex");
async function compileTupleGuest(t,sourceText,expectedDiagnostic){
  if(unavailable(t))return null;
  // Always require a binary pin for these new guest execution claims, even
  // when other legacy scalar tests are run outside strict parity mode.
  const pin=process.env.ORESLANG_LLVM_COMPILER_SHA256;
  await verifyCompilerSha256(compiler,pin);
  const dir=await mkdtemp(join(tmpdir(),"atto-wasm-tuple-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const source=join(dir,"main.atto"),output=join(dir,"main.wasm");
  await writeFile(source,sourceText);
  const options={compiler:resolve(compiler),compilerSha256:pin,source,output};
  if(expectedDiagnostic){
    let artifact;
    await assert.rejects(()=>compileOresToWasm(options),error=>{
      assert.match(error.message,/^command failed \([^)]*compiler-exact\):/,"rejection must come from native compiler");
      assert.ok([1,2].includes(error.status) && error.signal===null && !error.code,
        "compiler must reject normally, not fail to launch or crash");
      assert.equal(error.stdout,"","rejected source must not emit partial IR");
      assert.ok(error.stderr?.includes(expectedDiagnostic),"native diagnostic absent");
      artifact=createHash("sha256").update(error.stderr,"utf8").digest("hex");
      assert.ok(String(error.message).includes(expectedDiagnostic),
        "wrong rejection reason: "+error.message);
      return true;
    });
    await assert.rejects(()=>readFile(output),{code:"ENOENT"});
    assert.equal(await readFile(source,"utf8"),sourceText);
    assert.match(artifact??"",/^[a-f0-9]{64}$/);
    return {artifact};
  }
  await compileOresToWasm(options);
  assert.equal(await readFile(source,"utf8"),sourceText);
  const bytes=await readFile(output);
  const module=new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module),[]);
  const instance=await WebAssembly.instantiate(module,{});
  assert.equal(typeof instance.exports.main,"function");
  return {main:instance.exports.main,artifact:createHash("sha256").update(bytes).digest("hex")};
}
for(const fixture of tupleCorpus.positive){
  test("canonical shared tuple wasm32 guest: "+fixture.id,async t=>{
    const result=await compileTupleGuest(t,fixture.source);
    if(result){assert.equal(result.main(),BigInt(fixture.expected));t.diagnostic("SHARED_TUPLE_PASS positive "+fixture.id+" "+sourceDigest(fixture.source)+" "+result.artifact);}
  });
}
// Expected LLVM parser diagnostics are derived from current Parser.cpp,
// not inferred from arbitrary failures of the bridge or clang.
const negativeDiagnostics=[
  "NATIVE_TUPLE_PATTERN_DUPLICATE_BINDING",
  "NATIVE_TUPLE_PATTERN_ARITY",
  "NATIVE_TUPLE_PATTERN_SINGLETON",
  "NATIVE_TUPLE_PATTERN_BODY",
  "NATIVE_TUPLE_PATTERN_TYPE",
  "NATIVE_TUPLE_PATTERN_BODY",
  "NATIVE_TUPLE_PATTERN_TYPED_DISCARD",
  "native tuple literal unsupported"
];
for(const [i,fixture] of tupleCorpus.negative.entries()){
  test("canonical shared tuple wasm32 rejection: "+fixture.id,async t=>{
    const result=await compileTupleGuest(t,fixture.source,negativeDiagnostics[i]);
    if(result)t.diagnostic("SHARED_TUPLE_PASS negative "+fixture.id+" "+sourceDigest(fixture.source)+" "+result.artifact);
  });
}
for(const fixture of tupleCorpus.overflow){
  test("canonical shared tuple wasm32 discarded overflow: "+fixture.id,async t=>{
    const result=await compileTupleGuest(t,fixture.source);
    if(result){assert.throws(()=>result.main(),WebAssembly.RuntimeError);t.diagnostic("SHARED_TUPLE_PASS overflow "+fixture.id+" "+sourceDigest(fixture.source)+" "+result.artifact);}
  });
}
// Retain the two earlier capability regressions outside the canonical corpus.
for(const [name,expression,diagnostic] of [
  ["scalar","1 |> |(a,b)| -> a+b","NATIVE_INLINE_LAMBDA_UNSUPPORTED"],
  ["tuple escape","(1,2)","native tuple literal unsupported"]
]){
  test("additional tuple wasm32 compiler rejection: "+name,async t=>{
    await compileTupleGuest(t,"pub fnc main(): int { return "+expression+"; }\n",diagnostic);
  });
}
for(const [name,expression] of [
  ["first","(9223372036854775807+1,8) |> |(_,b)| -> b"],
  ["last","(5,9223372036854775807+1) |> |(a,_)| -> a"]
]){
  test("shared tuple wasm32 discarded overflow: "+name,async t=>{
    const result=await compileTupleGuest(t,"pub fnc main(): int { return "+expression+"; }\n");
    if(result)assert.throws(()=>result.main(),WebAssembly.RuntimeError);
  });
}
