import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createCompiler,verifyCompilerBytes} from '../src/canonical-browser-compiler.mjs';
import {admit_browser_guest} from '../src/browser-tenant-guest-admission.mjs';
import {double_text,run_browser_guest,run_browser_guest_turns,tenant_guest} from '../src/browser-tenant-guest.mjs';
const bytes=await readFile(new URL('../test-support/play-compiler.wasm',import.meta.url));
const receipt=JSON.parse(await readFile(new URL('../test-support/play-compiler.receipt.json',import.meta.url)));
await verifyCompilerBytes(bytes,receipt.compiler_sha256,receipt.compiler_bytes);
const compiler=await createCompiler(bytes);
const build=source=>{
  const r=compiler.compile(source);
  assert.equal(r.ok,true,JSON.stringify(r.diagnostics));
  return admit_browser_guest(r.wasm);
};
const main=body=>build('pub fnc main(): int {\n'+body+'\n}');

test('doubles print as the other backends print them',()=>{
  const r=run_browser_guest(main('stdio.println(1.5); stdio.println(0.1 + 0.2); stdio.println(12345678.0); stdio.println(0.0001); return 0;'));
  assert.deepEqual([r.ok,r.stdout],[true,'1.5\n0.30000000000000004\n1.2345678E7\n1.0E-4\n']);
  for(const [x,text]of [[0,'0.0'],[-0,'-0.0'],[3,'3.0'],[-2.5,'-2.5'],[1e-3,'0.001'],[1e7,'1.0E7'],[9999999,'9999999.0'],
    [5e-324,'5.0E-324'],[NaN,'NaN'],[Infinity,'Infinity'],[-Infinity,'-Infinity']])assert.equal(double_text(x),text);
});
test('an array index out of range is named, and output before it is kept',()=>{
  const r=run_browser_guest(main('stdio.println(7); val a = [1, 2]; val i = 5; return a[i];'));
  assert.deepEqual([r.ok,r.message,r.stdout],[false,'E_PANIC: array index out of range','7\n']);
});
test('an error nobody catches is named, and a caught one is not reported',()=>{
  const r=run_browser_guest(main('throw new Error("x");'));
  assert.deepEqual([r.ok,r.message],[false,'E_UNCAUGHT: an error was thrown and nothing caught it']);
  const caught=run_browser_guest(main('try { throw new Error("x"); } catch (Error e) { stdio.println("caught"); } return 3;'));
  assert.deepEqual([caught.ok,caught.value,caught.stdout],[true,'3','caught\n']);
});
test('overflow and endless recursion keep their messages',()=>{
  assert.equal(run_browser_guest(main('return 9223372036854775807 + 1;')).message,'E_PANIC: integer overflow');
  const deep=run_browser_guest(build('fnc f(int n): int { return f(n + 1) + 1; }\npub fnc main(): int { return f(0); }'));
  assert.match(deep.message,/^E_PANIC: stack exhausted/);
});
test('actors run through the adapter and a stopped actor is named',async()=>{
  const actor=body=>build(`define actor Counter as
  let int total = 0;
  receive(ActorMail<int> mail): void {
    self.handle_state(critical-write |s| -> { ${body} });
    stdio.println(self.handle_state(critical-read |s| -> s.total));
    return;
  }
end
pub fnc main(): int {
  val a = spawn Counter(); val b = spawn Counter();
  a.send(40); a.send(2); b.send(7); return 0;
}`);
  const good=actor('s.total = s.total + mail.value;');
  const now=run_browser_guest(good),turns=await run_browser_guest_turns(good);
  assert.deepEqual([now.ok,now.stdout,now.actors,now.turns],[true,'40\n7\n42\n',2,3]);
  assert.deepEqual(turns,now);
  const bad=run_browser_guest(actor('s.total = 9223372036854775807 + mail.value;'));
  assert.deepEqual([bad.ok,bad.message],[false,'E_PANIC: integer overflow in actor Counter#0']);
});
test('doubles stay under the output limit, and host errors are not renamed',()=>{
  const long=run_browser_guest(main('let i = 0; while (i < 30000) { stdio.println(1.5); set i <- i + 1; } return 0;'));
  assert.deepEqual([long.ok,long.truncated,long.stdout.length],[true,true,65536]);
  const {exports}=tenant_guest(main('stdio.println(1.5); return 0;')).instantiate({
    print_i64(){throw Error('E_HOST: refused');},print_newline(){}});
  assert.throws(()=>exports.main(),{message:'E_HOST: refused'});
  assert.throws(()=>tenant_guest({module:{},actor_names:[]}),/E_ABI/);
});
