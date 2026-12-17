import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const source = process.argv[2] || fileURLToPath(new URL('../runtime/ontology_ground4_v1.c', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'atto-ontology-ground4-'));
const pop = n => {let k=0;for(;n;n>>>=1)k+=n&1;return k;};
const ids = [0,1,2,3,16,17,18,19];
const pack = steps => steps.reduce((n,id,i)=>n|(id<<(6*i)),0)>>>0;
const complete = (known,work) => (2|(known<<2)|(work<<6))>>>0;
const least = (rules, initial) => {
  let result=15;
  for(let model=0;model<16;model++){
    if((model&initial)!==initial)continue;
    let closed=true;
    for(let h=0;h<4;h++)for(let b=0;b<16;b++)
      if((rules[h]&(1<<b))&&(model&b)===b&&!(model&(1<<h)))closed=false;
    if(closed)result&=model;
  }
  return result;
};
const witness = (rules,initial) => {
  const trace=[];let known=initial;
  for(;;){const prior=known;for(let h=0;h<4;h++)for(let b=0;b<16;b++)
    if((rules[h]&(1<<b))&&(prior&b)===b&&!(known&(1<<h))){known|=1<<h;trace.push(16*h+b);}
    if(prior===known)return trace;
  }
};
try {
  for(const opt of ['-O0','-O2']){
    const out=join(dir,'ground.wasm');
    execFileSync(process.env.CLANG||'clang',['--target=wasm32','-ffreestanding','-nostdlib',opt,'-Wall','-Wextra','-Wconversion','-Wpedantic','-Werror','-Wl,--no-entry','-Wl,--export=verify_ground4',source,'-o',out],{stdio:'inherit'});
    const module=await WebAssembly.compile(readFileSync(out));
    assert.deepEqual(WebAssembly.Module.imports(module),[]);
    const {exports:{verify_ground4:raw}}=await WebAssembly.instantiate(module);
    const verify=(rules,initial,t,f=4096,w=1000000)=>raw(...rules,initial,pack(t),t.length,f,w)>>>0;
    let cases=0, accepted=0,rejected=0,boundaries=0,wide=0;
    const candidates=[[],...ids.map(i=>[i]),...ids.flatMap(i=>ids.map(j=>[i,j]))];
    for(let p=0;p<256;p++)for(let initial=0;initial<4;initial++){
      const rules=[p&15,p>>>4,0,0],goal=least(rules,initial);
      for(const t of candidates){
        let known=initial,valid=true;
        for(const id of t){const h=id>>>4,b=id&15;
          if(!(rules[h]&(1<<b))||(known&b)!==b||(known&(1<<h))){valid=false;break;}
          known|=1<<h;
        }
        valid&&=known===goal;
        const actual=verify(rules,initial,t);
        if(valid){
          const work=pop(initial)+3*rules.reduce((sum,r)=>sum+pop(r),0)+t.length+pop(goal);
          assert.equal(actual,complete(goal,work));accepted++;
          assert.equal(verify(rules,initial,t,pop(goal),work),actual);boundaries++;
          if(work){assert.equal(verify(rules,initial,t,4096,work-1),1);boundaries++;}
          if(goal){assert.equal(verify(rules,initial,t,pop(goal)-1),1);boundaries++;}
        } else {assert.equal(actual,0);rejected++;}
        cases++;
      }
    }
    let seed=0x134276a9;
    const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>16;};
    for(let p=0;p<128;p++){
      const rules=Array.from({length:4},()=>next() & (p%2?0x8421:0xffff));
      for(let initial=0;initial<16;initial++){
        const goal=least(rules,initial),t=witness(rules,initial);
        const work=pop(initial)+3*rules.reduce((sum,r)=>sum+pop(r),0)+t.length+pop(goal);
        assert.ok(t.length<=4-pop(initial));
        assert.equal(verify(rules,initial,t,pop(goal),work),complete(goal,work));
        if(work)assert.equal(verify(rules,initial,t,4096,work-1),1);
        if(t.length)assert.equal(verify(rules,initial,t.slice(0,-1)),0);
        wide++;
      }
    }
    for(const args of [
      [65536,0,0,0,0,0,0,4096,1000000], [0,0,0,0,16,0,0,4096,1000000],
      [0,0,0,0,0,0,5,4096,1000000], [0,0,0,0,0,1,0,4096,1000000],
      [0,0,0,0,0,64,1,4096,1000000], [0,0,0,0,0,0,0,4097,1000000],
      [0,0,0,0,0,0,0,4096,1000001], [-1,0,0,0,0,0,0,4096,1000000]
    ])assert.equal(raw(...args),0);
    assert.equal(cases,74752);assert.equal(wide,2048);assert.equal(accepted+rejected,cases);
    console.log("WASM_ONTOLOGY_GROUND4_HOST_PRIMITIVE "+opt+" cases="+cases+" accepted="+accepted+" rejected="+rejected+" boundaries="+boundaries+" four_atom="+wide+" malformed=8");
  }
} finally {rmSync(dir,{recursive:true,force:true});}
