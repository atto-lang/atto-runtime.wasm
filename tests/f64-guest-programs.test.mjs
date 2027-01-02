import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createCompiler,verifyCompilerBytes} from '../src/canonical-browser-compiler.mjs';

// Atto programs with decimals, compiled by the real Rust compiler and run as
// Wasm. Results are compared bit by bit: == cannot see a lost sign of zero.
// Rules: atto-spec language/numeric-semantics-v1.md (binary floating point) and
// cross-backend-semantics-reconciliation-v1.md (int / int gives a double).
const required=process.env.ATTO_F64_GUEST_REQUIRED==='1';
const file=process.env.ATTO_BROWSER_COMPILER;

const bits=x=>{
  const view=new DataView(new ArrayBuffer(8));
  view.setFloat64(0,x);
  return view.getBigUint64(0);
};
const show=x=>Object.is(x,-0)?'-0':String(x);

function run(wasm){
  const module=new WebAssembly.Module(wasm), floats=[], bools=[];
  const host={print_f64:x=>{floats.push(x)},print_bool:x=>{bools.push(Number(x)===1)},print_newline:()=>{}};
  const imports={};
  for(const {module:space,name,kind} of WebAssembly.Module.imports(module)){
    assert.equal(kind,'function');
    assert.ok(Object.hasOwn(host,name),'unexpected import '+name);
    (imports[space]??={})[name]=host[name];
  }
  const {exports}=new WebAssembly.Instance(module,imports);
  const result=exports.main();
  assert.equal(exports.panic_code.value,0);
  return {result,floats,bools};
}

// Function arguments keep the compiler from working the answer out itself.
const helpers=`
pub fnc add(float a, float b): float { return a + b; }
pub fnc sub(float a, float b): float { return a - b; }
pub fnc mul(float a, float b): float { return a * b; }
pub fnc div(float a, float b): float { return a / b; }
pub fnc neg(float a): float { return -a; }
pub fnc int_div(int a, int b): float { return a / b; }
pub fnc less(float a, float b): bool { return a < b; }
pub fnc less_or_equal(float a, float b): bool { return a <= b; }
pub fnc greater(float a, float b): bool { return a > b; }
pub fnc greater_or_equal(float a, float b): bool { return a >= b; }
pub fnc equal(float a, float b): bool { return a == b; }
pub fnc different(float a, float b): bool { return a != b; }
`;

const values=[
  ['add(1.5, 2.25)',3.75],
  ['add(0.1, 0.2)',0.1+0.2],
  ['add(add(0.1, 0.2), 0.3)',(0.1+0.2)+0.3],
  ['add(0.1, add(0.2, 0.3))',0.1+(0.2+0.3)],
  ['sub(0.3, 0.1)',0.3-0.1],
  ['sub(mul(0.1, 10.0), 1.0)',0],
  ['mul(1.5, 2.5)',3.75],
  ['div(1.0, 3.0)',1/3],
  ['int_div(7, 2)',3.5],
  ['int_div(-5, 2)',-2.5],
  ['int_div(4, 2)',2],
  ['7 / 2',3.5],
  ['neg(0.0)',-0],
  ['add(neg(0.0), 0.0)',0],
  ['mul(neg(1.0), 0.0)',-0],
  ['div(1.0, 0.0)',Infinity],
  ['div(1.0, neg(0.0))',-Infinity],
  ['mul(9007199254740992.0, 9007199254740992.0)',2**106],
  ['add(9007199254740992.0, 1.0)',2**53],
  ['div(0.0, 0.0)',NaN],
  ['sub(div(1.0, 0.0), div(1.0, 0.0))',NaN]
];
const nan='div(0.0, 0.0)', infinity='div(1.0, 0.0)';
const comparisons=[
  ['less(1.5, 2.5)',true],['less(2.5, 1.5)',false],
  ['greater(2.5, 1.5)',true],['less_or_equal(1.5, 1.5)',true],
  ['greater_or_equal(1.5, 2.5)',false],
  ['equal(add(0.1, 0.2), 0.3)',false],
  ['equal(0.0, neg(0.0))',true],['different(0.0, neg(0.0))',false],
  ['less(neg(0.0), 0.0)',false],
  [`less(1.0, ${infinity})`,true],[`equal(${infinity}, ${infinity})`,true],
  [`equal(${infinity}, neg(${infinity}))`,false],
  [`less(${nan}, 1.0)`,false],[`less_or_equal(${nan}, 1.0)`,false],
  [`greater(${nan}, 1.0)`,false],[`greater_or_equal(${nan}, 1.0)`,false],
  [`equal(${nan}, ${nan})`,false],[`different(${nan}, ${nan})`,true]
];
// A float must never silently become an int.
const refused=[
  ['a float kept as an int','pub fnc main(): int { val int n = 2.5; return n; }'],
  ['int / int kept as an int','pub fnc main(): int { val int n = 4 / 2; return n; }'],
  ['a float returned as an int','pub fnc main(): int { return 1.5 + 2.5; }']
];

test('decimal programs compile and run as Wasm',{skip:!required},async()=>{
  assert.ok(file,'the real compiler is required');
  const bytes=await readFile(file), digest=process.env.ATTO_BROWSER_COMPILER_SHA256;
  assert.match(digest??'',/^[a-f0-9]{64}$/);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  await verifyCompilerBytes(bytes,digest,bytes.length);
  const compiler=await createCompiler(bytes);
  const compiled=source=>{
    const result=compiler.compile(source,'wasm');
    assert.equal(result.ok,true,source+'\n'+JSON.stringify(result.diagnostics));
    return run(result.wasm);
  };

  for(const [expression,want] of values){
    const {result,floats}=compiled(`${helpers}pub fnc main(): int { stdio.println(${expression}); return 42; }`);
    assert.equal(result,42n);
    assert.equal(floats.length,1,expression);
    if(Number.isNaN(want))assert.ok(Number.isNaN(floats[0]),`${expression} gave ${show(floats[0])}`);
    else assert.equal(bits(floats[0]),bits(want),`${expression} gave ${show(floats[0])}, not ${show(want)}`);
  }
  for(const [expression,want] of comparisons){
    const {result}=compiled(`${helpers}pub fnc main(): int { if (${expression}) { return 1; } return 0; }`);
    assert.equal(result,want?1n:0n,expression);
  }
  for(const [name,source] of refused){
    const result=compiler.compile(source,'wasm');
    assert.equal(result.ok,false,name+' was accepted');
    assert.match(result.diagnostics[0]?.message??'',/^E_TYPE: .*type float/,name);
  }
  console.log(`F64_GUEST_PASS values=${values.length} comparisons=${comparisons.length} refused=${refused.length}`);
});
