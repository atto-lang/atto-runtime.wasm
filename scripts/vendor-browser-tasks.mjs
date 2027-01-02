/** Vendor the playground's task scheduler and timers from a clean checkout of
 *  atto-lang.github.io: node scripts/vendor-browser-tasks.mjs /path/to/checkout */
import {writeFile,realpath} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
if(process.argv.length!==3)throw Error('usage: node scripts/vendor-browser-tasks.mjs /path/to/atto-lang.github.io');
const source=await realpath(process.argv[2]);
const git=(...args)=>execFileSync('git',['-C',source,...args]);
const text=(...args)=>git(...args).toString().trim();
if(!/github\.com[:/]atto-lang\/atto-lang\.github\.io(?:\.git)?$/.test(text('remote','get-url','origin')))throw Error('unexpected origin');
if(text('status','--porcelain'))throw Error('checkout must be clean');
const files={};
for(const name of ['scheduler','reactor']){
  const source_path=`play/src/ores-${name}.js`,path=`src/browser-task-${name}.mjs`,bytes=git('show','HEAD:'+source_path);
  await writeFile(new URL('../'+path,import.meta.url),bytes);
  files[path]={source_path,sha256:createHash('sha256').update(bytes).digest('hex')};
}
const receipt={schema:'atto.browser.task-runtime.vendor.v1',source_repository:'atto-lang/atto-lang.github.io',
  source_head:text('rev-parse','HEAD'),source_tree:text('rev-parse','HEAD^{tree}'),files};
await writeFile(new URL('../test-support/browser-tasks.receipt.json',import.meta.url),JSON.stringify(receipt,null,2)+'\n');
console.log(receipt);
