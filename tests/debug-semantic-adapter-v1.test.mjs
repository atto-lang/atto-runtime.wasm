import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WASM_DEBUG_CAPABILITY_MANIFEST,
  createWasmSemanticDebugAdapter
} from '../src/debug-semantic-adapter-v1.mjs';

test('WASM capability manifest advertises core semantic tiers and omits PhysicalRawMemoryRead', () => {
  assert.equal(WASM_DEBUG_CAPABILITY_MANIFEST.backend, 'wasm');
  assert.ok(WASM_DEBUG_CAPABILITY_MANIFEST.core_semantic.includes('semantic_inspection'));
  assert.ok(WASM_DEBUG_CAPABILITY_MANIFEST.core_semantic.includes('ownership_graph'));
  assert.ok(WASM_DEBUG_CAPABILITY_MANIFEST.core_semantic.includes('actor_heap_tree'));
  assert.ok(WASM_DEBUG_CAPABILITY_MANIFEST.core_semantic.includes('tenant_vm_topology'));
  assert.deepEqual(WASM_DEBUG_CAPABILITY_MANIFEST.optional_native, []);
});

test('handles all five canonical atto/* semantic requests with honest unsupported raw memory', () => {
  const adapter = createWasmSemanticDebugAdapter({
    tenantVmId: 'tenant-wasm-1',
    allocations: [
      {
        allocation_id: 'alloc-1',
        owner_actor_id: 'actor-main',
        type_name: 'LedgerBuffer',
        size_bytes: 512,
        region: 'actor_heap',
        mutable: false
      }
    ],
    actors: [
      {
        actor_id: 'actor-main',
        state: 'safepoint',
        allocated_bytes: 512,
        allocation_count: 1,
        mailbox_depth: 0
      }
    ],
    ownershipGraph: {
      nodes: [
        { id: 'n1', label: 'actor-main', kind: 'actor' },
        { id: 'n2', label: 'ledger_buf', kind: 'owner' }
      ],
      edges: [{ from: 'n1', to: 'n2', relation: 'owns' }]
    }
  });

  const allocResp = adapter.handleRequest('atto/inspectAllocation', {
    tenantVmId: 'tenant-wasm-1',
    allocationId: 'alloc-1'
  });
  assert.equal(allocResp.ok, true);
  assert.equal(allocResp.data.allocations.length, 1);
  assert.equal(allocResp.data.physical_memory.status, 'unsupported_capability');

  const ownResp = adapter.handleRequest('atto/inspectOwnership', {
    tenantVmId: 'tenant-wasm-1',
    symbol: 'ledger_buf'
  });
  assert.equal(ownResp.ok, true);
  assert.equal(ownResp.data.root_symbol, 'ledger_buf');
  assert.equal(ownResp.data.edges.length, 1);

  const heapResp = adapter.handleRequest('atto/inspectActorHeap', {
    tenantVmId: 'tenant-wasm-1',
    actorId: 'actor-main'
  });
  assert.equal(heapResp.ok, true);
  assert.equal(heapResp.data.actors[0].allocated_bytes, 512);

  const tenantResp = adapter.handleRequest('atto/inspectTenantVm', {
    tenantVmId: 'tenant-wasm-1'
  });
  assert.equal(tenantResp.ok, true);
  assert.equal(tenantResp.data.tenants[0].read_only_attached, true);
  assert.equal(tenantResp.data.tenants[0].total_allocated_bytes, 512);

  const explainResp = adapter.handleRequest('atto/explainMutationRejection', {
    tenantVmId: 'tenant-wasm-1',
    operation: 'write_field'
  });
  assert.equal(explainResp.ok, true);
  assert.equal(explainResp.data.error_code, 'READ_ONLY_SESSION');
});

test('fails closed on cross-tenant access, read-only mutations, and raw physical memory', () => {
  const adapter = createWasmSemanticDebugAdapter({ tenantVmId: 'tenant-a' });

  const denied = adapter.handleRequest('atto/inspectTenantVm', { tenantVmId: 'tenant-b' });
  assert.equal(denied.ok, false);
  assert.equal(denied.error_code, 'PERMISSION_DENIED');

  const ro = adapter.handleRequest('atto/mutateValue', { tenantVmId: 'tenant-a' });
  assert.equal(ro.ok, false);
  assert.equal(ro.error_code, 'READ_ONLY_SESSION');

  const rawMem = adapter.handleRequest('atto/readPhysicalMemory', { tenantVmId: 'tenant-a' });
  assert.equal(rawMem.ok, false);
  assert.equal(rawMem.error_code, 'UNSUPPORTED_CAPABILITY');
});

test('enforces bounded ring buffer on ingested probe events', () => {
  const adapter = createWasmSemanticDebugAdapter({ tenantVmId: 'tenant-a', maxEvents: 2 });
  adapter.ingestProbeEvent({ site: 0, kind: 1, bits: 1n });
  adapter.ingestProbeEvent({ site: 1, kind: 1, bits: 2n });
  adapter.ingestProbeEvent({ site: 2, kind: 1, bits: 3n });
  const events = adapter.probeEvents();
  assert.equal(events.length, 2);
  assert.equal(events[0].site, 1);
  assert.equal(events[1].site, 2);
});
