import test from 'node:test';
import assert from 'node:assert/strict';
import { stateRegionProvenance, stateRegionReleaseRecord, stateRegionAuthorizesRelease } from '../src/state-region-provenance.mjs';

// Host metadata predicate only: matching records are not authenticated capabilities.
const fields = ['regionId', 'regionGeneration', 'runtimeDomain', 'executionId',
  'executionSlot', 'executionGeneration', 'loanId'];
function record(mask) {
  const r = {contractVersion: '1.0', place: mask & 128 ? 'state.y' : 'state.x',
    kind: mask & 256 ? 'write' : 'read', action: 'borrow'};
  for (let i = 0; i < fields.length; ++i) r[fields[i]] = mask & (1 << i) ? Number.MAX_SAFE_INTEGER : 1;
  return stateRegionProvenance(r);
}
test('all pairs of seven identities, place and access kind agree with an independent index oracle', () => {
  const borrows = Array.from({length: 512}, (_, i) => record(i));
  const releases = borrows.map(stateRegionReleaseRecord);
  let accepts = 0, rejects = 0;
  for (let i = 0; i < borrows.length; ++i) {
    for (let j = 0; j < releases.length; ++j) {
      const actual = stateRegionAuthorizesRelease(borrows[i], releases[j]);
      assert.equal(actual, i === j, `borrow ${i} release ${j}`);
      if (actual) ++accepts; else ++rejects;
    }
  }
  assert.equal(accepts, 512);
  assert.equal(rejects, 261632);
  console.log(`STATE_REGION_REUSE_MATRIX HOST_ONLY accepts=${accepts} rejects=${rejects}`);
});
test('unsafe integer successor, both action mismatches, and mutable originals fail closed', () => {
  const b = record(511), release = stateRegionReleaseRecord(b);
  for (const field of fields) {
    assert.throws(() => stateRegionAuthorizesRelease(b, {...release, [field]: Number.MAX_SAFE_INTEGER + 1}), /positive safe integer/);
  }
  assert.equal(stateRegionAuthorizesRelease(b, b), false);
  assert.equal(stateRegionAuthorizesRelease(release, release), false);
  assert.equal(stateRegionAuthorizesRelease(release, b), false);
  const original = {...b};
  const frozen = stateRegionReleaseRecord(original);
  original.loanId = 1;
  assert.equal(stateRegionAuthorizesRelease(original, frozen), false);
  assert.equal(stateRegionAuthorizesRelease(b, frozen), true);
});
