import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const source = process.argv[2] || fileURLToPath(new URL('../runtime/ontology_ground4_v1.c', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'atto-ontology-graphs-'));
const pop = n => {let k=0;for(;n;n>>>=1)k+=n&1;return k;};
const pack = steps => steps.reduce((n,id,i)=>n|(id<<(6*i)),0)>>>0;
const edges = [];
for(let u=0;u<4;u++)for(let v=0;v<4;v++)if(u!==v)edges.push([u,v]);
try {
  for(const opt of ['-O0','-O2']){
    const out=join(dir,'ground.wasm');
    execFileSync(process.env.CLANG||'clang',['--target=wasm32','-ffreestanding','-nostdlib',opt,'-Wall','-Wextra','-Wconversion','-Wpedantic','-Werror','-Wl,--no-entry','-Wl,--export=verify_ground4',source,'-o',out],{stdio:'inherit'});
    const module=await WebAssembly.compile(readFileSync(out));
    assert.deepEqual(WebAssembly.Module.imports(module),[]);
    const {exports:{verify_ground4:raw}}=await WebAssembly.instantiate(module);
    let cases=0, valid=0, mutants=0, budgets=0;
    for(let mask=0;mask<4096;mask++){
      const rules=[0,0,0,0], reach=[1,2,4,8], graph=[];
      for(let i=0;i<edges.length;i++)if(mask&(1<<i)){
        const [u,v]=edges[i];rules[v]|=1<<(1<<u);reach[u]|=1<<v;graph.push([u,v]);
      }
      // Independent transitive closure; no certificate enumeration in the oracle.
      for(let k=0;k<4;k++)for(let u=0;u<4;u++)if(reach[u]&(1<<k))reach[u]|=reach[k];
      for(let initial=0;initial<16;initial++){
        let goal=0;
        for(let i=0;i<4;i++)if(initial&(1<<i))goal|=reach[i];
        const work=3*pop(mask)+2*pop(goal);
        const verify=(t,f=4096,w=1000000)=>raw(...rules,initial,pack(t),t.length,f,w)>>>0;
        const expect=(2|(goal<<2)|(work<<6))>>>0;
        // Enumerate every productive certificate order, not just one witness.
        const visit=(known, trace)=>{
          if(known===goal){
            assert.equal(verify(trace,pop(goal),work),expect);valid++;budgets++;
            if(work){assert.equal(verify(trace,4096,work-1),1);budgets++;}
            if(goal){assert.equal(verify(trace,pop(goal)-1),1);budgets++;}
            if(trace.length){
              assert.equal(verify(trace.slice(0,-1)),0);mutants++;
              // A second use of the last productive rule cannot add a fact.
              assert.equal(verify([...trace,trace.at(-1)]),0);mutants++;
            }
            return;
          }
          let branches=0;
          for(const [u,v] of graph)if((known&(1<<u))&&!(known&(1<<v))){
            branches++;visit(known|(1<<v),[...trace,16*v+(1<<u)]);
          }
          assert.ok(branches>0);
        };
        visit(initial,[]);cases++;
      }
    }
    assert.equal(cases,65536);
    console.log(`WASM_ONTOLOGY_GRAPH4_PASS ${opt} programs=${cases} valid_traces=${valid} rejected_mutations=${mutants} budget_controls=${budgets}`);
  }
} finally {rmSync(dir,{recursive:true,force:true});}
