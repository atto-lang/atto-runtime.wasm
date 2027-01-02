// The checked-recursion actor tests need a compiler option that is not on
// atto-source.llvm main yet (atto-source.llvm#699). They start running by
// themselves once the compiler under test accepts it.
import {spawnSync} from 'node:child_process';

const OPTION='--experimental-wasm-actor-recursion-v1';
export const CHECKED_RECURSION_SKIP=
  `compiler has no ${OPTION} (waiting for atto-source.llvm#699)`;

export function lacksCheckedRecursion(compiler){
  const probe=spawnSync(compiler,['--target=wasm32',OPTION],
    {encoding:'utf8',timeout:30000,env:{PATH:process.env.PATH||''}});
  // Only this exact refusal counts; any other failure lets the test run and fail.
  return !probe.error&&probe.status===2&&
    probe.stderr.trim()===`unrecognized or duplicate option: ${OPTION}`;
}
