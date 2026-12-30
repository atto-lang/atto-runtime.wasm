// Run only locally compiled, trusted fixture modules. No remote artifact loading.
import { readFileSync } from 'node:fs';
import { admit_browser_guest } from '../../src/browser-tenant-guest-admission.mjs';
import { runTenantGuest } from '../../src/browser-tenant-runtime.mjs';

const admitted = admit_browser_guest(readFileSync(process.argv[2]));
const instantiate = (atto) => new WebAssembly.Instance(admitted.module, { atto });
if (process.argv[3] !== '--supervised') {
  const result = await runTenantGuest({ actorNames: admitted.actor_names, instantiate });
  if (!result.ok) throw Error(result.message);
  if (result.privateMemories !== 1 + result.actors || result.turns !== result.actors)
    throw Error('incorrect incarnation or DATA count');
  process.stdout.write(result.stdout);
} else {
  // External supervisor for a single linked child. Recreate the entire
  // instance after a guest division fault. Never retry the failed DATA.
  function spawn() {
    const e = instantiate({
      print_i64: (n) => process.stdout.write(String(n)),
      print_newline: () => process.stdout.write('\n'),
      actor_spawn() {
        throw Error('unexpected nested spawn');
      },
    }).exports;
    e.actor_init(0);
    return e;
  }
  let child = spawn(),
    seq = 0n;
  for (const line of readFileSync(0, 'utf8').trim().split(/\s+/).filter(Boolean)) {
    const n = BigInt(line);
    if (n !== BigInt.asIntN(64, n)) throw Error('invalid i64');
    try {
      child.actor_receive(0, n, seq++);
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError) || child.panic_code.value !== 2) throw error;
      const old = child;
      child = spawn();
      seq = 0n;
      if (child.memory.buffer === old.memory.buffer) throw Error('stale memory');
    }
  }
}
