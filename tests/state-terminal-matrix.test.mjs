import test from 'node:test';
import assert from 'node:assert/strict';
import {createStateRuntime,runScalarStateTurn} from '../src/browser-scalar-state-runtime.mjs';

test('terminal matrix: close while shared readers or exclusive writer are live', () => {
  for (const mode of [0, 1]) for (const terminal of ['complete', 'abort']) {
    const events = [];
    const rt = createStateRuntime({onEvent: e => events.push(e.kind)});
    const {state_register: reg, state_enter: enter, state_leave: leave} = rt.imports;
    reg(0); reg(8);
    const tickets = [enter(0, mode), enter(8, 1)];
    if (mode === 0) tickets.push(enter(0, 0));
    rt.beginRetire(0); rt.beginRetire(0);
    assert.equal(rt.quiescent(0), false);
    assert.throws(() => enter(0, 0), /retired/);
    assert.throws(() => rt.complete(), /unreleased/);
    assert.equal(rt.snapshot().active, tickets.length);
    if (terminal === 'complete') for (const ticket of tickets) leave(ticket);
    rt[terminal](); rt[terminal]();
    if (terminal === 'abort') assert.throws(() => rt.complete(), /aborted/);
    else rt.abort();
    for (const ticket of tickets) assert.throws(() => leave(ticket), /replayed/);
    for (const ptr of [0, 8]) {
      assert.equal(rt.quiescent(ptr), true);
      assert.throws(() => enter(ptr, 0), /retired/);
      rt.beginRetire(ptr);
    }
    assert.throws(() => reg(16), /retirement/);
    assert.equal(rt.snapshot().active, 0);
    assert.equal(events.filter(e => e === 'retire').length, 1);
    assert.equal(events.filter(e => e === terminal).length, 1);
    assert.equal(events.filter(e => e === (terminal === 'complete' ? 'abort' : 'complete')).length, 0);
    assert.equal(events.filter(e => e === 'leave').length, terminal === 'complete' ? tickets.length : 0);
  }
});

test('throwing terminal observer cannot change final outcome or notify twice', () => {
  for (const terminal of ['complete', 'abort']) {
    const events = [];
    const rt = createStateRuntime({onEvent: e => {
      events.push(e.kind);
      if (e.kind === terminal) throw new Error('observer failed');
    }});
    rt.imports.state_register(0);
    rt[terminal](); rt[terminal]();
    if (terminal === 'abort') assert.throws(() => rt.complete(), /aborted/);
    else rt.abort();
    assert.equal(rt.observerFailureCount(), 1);
    assert.deepEqual(events, ['register', terminal]);
    assert.equal(rt.quiescent(0), true);
  }
});

test('physical turn boundary aborts every failed return and preserves original error', () => {
  for (const failure of ['start', 'main', 'unreleased', 'non-i64']) {
    const events = [];
    const rt = createStateRuntime({onEvent:e=>events.push(e.kind)});
    let ticket, unwound = false;
    const original = new Error('guest ' + failure);
    let caught;
    try {
      runScalarStateTurn(rt, () => {
        try {
          rt.imports.state_register(0);
          ticket = rt.imports.state_enter(0,1);
          if (failure === 'start' || failure === 'main') throw original;
          if (failure === 'non-i64') return 42;
          return 42n; // missing leave must fail terminal validation
        } finally {
          assert.equal(rt.snapshot().active,1);
          assert.equal(rt.snapshot().retired,false);
          unwound = true;
        }
      });
    } catch(e) { caught = e; }
    assert.equal(unwound,true);
    assert.equal(rt.snapshot().quiescent,true);
    assert.equal(rt.snapshot().active,0);
    assert.deepEqual(events,['register','enter','abort']);
    if (failure === 'start' || failure === 'main') assert.equal(caught,original);
    else assert.equal(String(caught).includes(failure === 'unreleased' ? 'unreleased' : 'i64'),true);
    assert.throws(()=>rt.imports.state_leave(ticket),/replayed/);
    assert.throws(()=>rt.complete(),/aborted/);
  }
});

test('physical turn boundary completes balanced execution once', () => {
  const events=[];
  const rt=createStateRuntime({onEvent:e=>events.push(e.kind)});
  const value=runScalarStateTurn(rt,()=>{
    rt.imports.state_register(0);
    const ticket=rt.imports.state_enter(0,0);
    rt.imports.state_leave(ticket);
    return 42n;
  });
  assert.equal(value,42n);
  assert.deepEqual(events,['register','enter','leave','complete']);
  assert.equal(rt.snapshot().quiescent,true);
  rt.abort();
  assert.deepEqual(events,['register','enter','leave','complete']);
});
test('deterministic multi-container contention, retirement and replay differential', () => {
  let seed = 12345;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  let operations = 0, denials = 0;
  for (let batch = 0; batch < 32; batch++) {
    const rt = createStateRuntime({maxContainers: 4, maxTickets: 8});
    const model = Array.from({length: 4}, () => ({retired: false, tickets: []}));
    for (let k = 0; k < 4; k++) rt.imports.state_register(k * 8);
    const active = () => model.reduce((sum, m) => sum + m.tickets.length, 0);
    for (let n = 0; n < 256; n++) {
      const k = (rand() >>> 24) % 4, m = model[k], op = (rand() >>> 16) % 8;
      if (op <= 3) {
        const mode = op % 2;
        const allow = !m.retired && active() < 8 &&
          !m.tickets.some(t => t.mode === 1) && !(mode === 1 && m.tickets.length);
        if (allow) m.tickets.push({ticket: rt.imports.state_enter(k * 8, mode), mode});
        else {
          assert.throws(() => rt.imports.state_enter(k * 8, mode), /E_STATE_RUNTIME/);
          denials++;
        }
      } else if (op <= 5 && m.tickets.length) {
        const t = m.tickets.pop();
        rt.imports.state_leave(t.ticket);
        assert.throws(() => rt.imports.state_leave(t.ticket), /replayed/);
        denials++;
      } else if (op === 6 && n > 180) {
        rt.beginRetire(k * 8);
        m.retired = true;
      } else {
        assert.equal(rt.quiescent(k * 8), m.retired && m.tickets.length === 0);
      }
      assert.equal(rt.snapshot().active, active());
      operations++;
    }
    if (batch % 2) {
      rt.abort();
      assert.throws(() => rt.complete(), /aborted/);
    } else {
      for (const m of model) for (const t of m.tickets) rt.imports.state_leave(t.ticket);
      rt.complete();
    }
    assert.equal(rt.snapshot().quiescent, true);
    assert.equal(rt.snapshot().active, 0);
    for (let k = 0; k < 4; k++) assert.equal(rt.quiescent(k * 8), true);
  }
  assert.equal(operations, 8192);
  assert.equal(denials > 0, true);
});

test('capacity exhaustion and retirement preserve ticket authority across incarnations', () => {
  for (const terminal of ['complete', 'abort']) {
    const events = [];
    const rt = createStateRuntime({maxContainers:2,maxTickets:2,onEvent:e=>events.push(e.kind)});
    const other = createStateRuntime({maxContainers:1,maxTickets:1});
    const {state_register:reg,state_enter:enter,state_leave:leave}=rt.imports;
    reg(0); reg(8); other.imports.state_register(0);
    const a=enter(0,0), b=enter(8,1), foreign=other.imports.state_enter(0,1);
    const before=rt.snapshot(), eventCount=events.length;
    assert.throws(()=>reg(16),/container admission capacity/);
    assert.throws(()=>enter(0,0),/admission capacity/);
    assert.throws(()=>leave(foreign),/replayed/);
    assert.throws(()=>other.imports.state_leave(a),/replayed/);
    assert.throws(()=>rt.complete(),/unreleased/);
    assert.deepEqual(rt.snapshot(),before);
    assert.equal(events.length,eventCount);
    leave(a);
    rt.beginRetire(8);
    assert.throws(()=>enter(8,0),/retired/);
    const next=enter(0,1);
    assert.equal(next,b+1n); // rejected admissions do not mint tickets
    assert.throws(()=>leave(a),/replayed/);
    assert.equal(rt.quiescent(8),false);
    if(terminal==='complete'){leave(b);leave(next);}
    rt[terminal]();
    assert.equal(rt.snapshot().active,0);
    assert.equal(rt.quiescent(0),true);
    assert.equal(rt.quiescent(8),true);
    assert.equal(other.snapshot().active,1);
    other.imports.state_leave(foreign);
    other.complete();
    assert.equal(other.snapshot().quiescent,true);
  }
});
