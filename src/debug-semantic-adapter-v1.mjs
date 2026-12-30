// AttoLang WASM backend semantic debug adapter (atto.debug.semantic.v1).
//
// Exposes Core Semantic inspection (allocations, ownership graph, actor heaps,
// TenantVM topology, and mutation-rejection explanations) with fail-closed
// TenantVM authorization and default read-only attach semantics.
//
// Anti-fake-parity rule: the WASM backend does NOT expose physical raw memory
// or native instruction stepping; requesting those capabilities explicitly
// returns `UNSUPPORTED_CAPABILITY` instead of fabricating linear-memory bytes.

export const WASM_SEMANTIC_PROTOCOL_VERSION = 'atto.debug.semantic.v1';
export const MAX_IDENTIFIER_LEN = 128;
export const MAX_PROBE_EVENTS = 1024;

export const WASM_DEBUG_CAPABILITY_MANIFEST = Object.freeze({
  backend: 'wasm',
  protocol_version: WASM_SEMANTIC_PROTOCOL_VERSION,
  core_semantic: Object.freeze([
    'semantic_inspection',
    'ownership_graph',
    'actor_heap_tree',
    'tenant_vm_topology'
  ]),
  optional_native: Object.freeze([])
});

const IDENTIFIER_RE = /^[A-Za-z0-9._:-]+$/;

function validateIdentifier(value, fieldName) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_IDENTIFIER_LEN || !IDENTIFIER_RE.test(value)) {
    throw new TypeError(`Invalid ${fieldName}: expected bounded ASCII identifier`);
  }
  return value;
}

function errorResponse(error_code, message) {
  return Object.freeze({ ok: false, error_code, message });
}

function okResponse(data) {
  return Object.freeze({ ok: true, data });
}

/**
 * Create a bounded, fail-closed WASM semantic debugger adapter for one TenantVM.
 */
export function createWasmSemanticDebugAdapter(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Adapter options must be an object');
  }

  const authorizedTenantVmId = validateIdentifier(options.tenantVmId, 'tenantVmId');
  const readOnly = options.readOnly === undefined ? true : options.readOnly;
  if (typeof readOnly !== 'boolean') {
    throw new TypeError('readOnly must be a boolean');
  }

  const maxEvents = options.maxEvents === undefined ? 256 : options.maxEvents;
  if (!Number.isInteger(maxEvents) || maxEvents < 1 || maxEvents > MAX_PROBE_EVENTS) {
    throw new TypeError(`maxEvents must be an integer between 1 and ${MAX_PROBE_EVENTS}`);
  }

  const allocations = new Map();
  const actors = new Map();
  const ownershipNodes = new Map();
  const ownershipEdges = [];
  const probeRing = [];

  if (Array.isArray(options.allocations)) {
    for (const item of options.allocations) {
      const allocation_id = validateIdentifier(item.allocation_id, 'allocation_id');
      const owner_actor_id = validateIdentifier(item.owner_actor_id, 'owner_actor_id');
      allocations.set(allocation_id, Object.freeze({
        allocation_id,
        owner_actor_id,
        type_name: String(item.type_name || 'Unknown'),
        size_bytes: Number.isFinite(item.size_bytes) && item.size_bytes >= 0 ? Math.trunc(item.size_bytes) : 0,
        region: String(item.region || 'actor_heap'),
        mutable: Boolean(item.mutable)
      }));
    }
  }

  if (Array.isArray(options.actors)) {
    for (const actor of options.actors) {
      const actor_id = validateIdentifier(actor.actor_id, 'actor_id');
      actors.set(actor_id, Object.freeze({
        actor_id,
        state: String(actor.state || 'running'),
        allocated_bytes: Number.isFinite(actor.allocated_bytes) && actor.allocated_bytes >= 0 ? Math.trunc(actor.allocated_bytes) : 0,
        allocation_count: Number.isFinite(actor.allocation_count) && actor.allocation_count >= 0 ? Math.trunc(actor.allocation_count) : 0,
        mailbox_depth: Number.isFinite(actor.mailbox_depth) && actor.mailbox_depth >= 0 ? Math.trunc(actor.mailbox_depth) : 0
      }));
    }
  }

  if (options.ownershipGraph && typeof options.ownershipGraph === 'object') {
    if (Array.isArray(options.ownershipGraph.nodes)) {
      for (const node of options.ownershipGraph.nodes) {
        const id = validateIdentifier(node.id, 'ownership node id');
        ownershipNodes.set(id, Object.freeze({
          id,
          label: String(node.label || id),
          kind: String(node.kind || 'owner')
        }));
      }
    }
    if (Array.isArray(options.ownershipGraph.edges)) {
      for (const edge of options.ownershipGraph.edges) {
        ownershipEdges.push(Object.freeze({
          from: validateIdentifier(edge.from, 'edge.from'),
          to: validateIdentifier(edge.to, 'edge.to'),
          relation: String(edge.relation || 'owns')
        }));
      }
    }
  }

  function authorizeTenant(requestedTenantVmId) {
    if (requestedTenantVmId === undefined) return null;
    if (typeof requestedTenantVmId !== 'string' || !IDENTIFIER_RE.test(requestedTenantVmId)) {
      return errorResponse('INVALID_IDENTIFIER', 'tenantVmId is malformed');
    }
    if (requestedTenantVmId !== authorizedTenantVmId) {
      return errorResponse(
        'PERMISSION_DENIED',
        `Cross-tenant access denied: session is scoped to ${authorizedTenantVmId}`
      );
    }
    return null;
  }

  function ingestProbeEvent(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new TypeError('Probe event must be an object');
    }
    if (probeRing.length >= maxEvents) {
      probeRing.shift();
    }
    const frozen = Object.freeze({ ...event });
    probeRing.push(frozen);
    return frozen;
  }

  function handleRequest(command, rawArgs = {}) {
    if (typeof command !== 'string' || command.length === 0) {
      return errorResponse('UNSUPPORTED_COMMAND', 'Command must be a non-empty string');
    }
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return errorResponse('INVALID_ARGUMENTS', 'Request arguments must be an object');
    }

    const authError = authorizeTenant(rawArgs.tenantVmId);
    if (authError) return authError;

    switch (command) {
      case 'atto/inspectAllocation': {
        const allocId = rawArgs.allocationId;
        if (typeof allocId !== 'string' || !IDENTIFIER_RE.test(allocId)) {
          return errorResponse('INVALID_IDENTIFIER', 'allocationId is required');
        }
        const entry = allocations.get(allocId);
        return okResponse({
          tenant_vm_id: authorizedTenantVmId,
          allocations: entry ? [entry] : [],
          physical_memory: {
            status: 'unsupported_capability',
            reason: 'WASM backend does not expose PhysicalRawMemoryRead'
          }
        });
      }

      case 'atto/inspectOwnership': {
        const root = rawArgs.symbol || rawArgs.allocationId;
        if (typeof root !== 'string' || root.length === 0 || root.length > MAX_IDENTIFIER_LEN) {
          return errorResponse('INVALID_IDENTIFIER', 'symbol or allocationId is required');
        }
        return okResponse({
          root_symbol: root,
          nodes: Array.from(ownershipNodes.values()),
          edges: [...ownershipEdges]
        });
      }

      case 'atto/inspectActorHeap': {
        const actorId = rawArgs.actorId;
        if (actorId !== undefined && (typeof actorId !== 'string' || !IDENTIFIER_RE.test(actorId))) {
          return errorResponse('INVALID_IDENTIFIER', 'actorId is malformed');
        }
        const matched = actorId !== undefined
          ? (actors.has(actorId) ? [actors.get(actorId)] : [])
          : Array.from(actors.values());
        return okResponse({
          tenant_vm_id: authorizedTenantVmId,
          actors: matched
        });
      }

      case 'atto/inspectTenantVm': {
        const allActors = Array.from(actors.values());
        const totalBytes = allActors.reduce((sum, a) => sum + a.allocated_bytes, 0);
        return okResponse({
          tenants: [
            {
              tenant_vm_id: authorizedTenantVmId,
              actor_count: allActors.length,
              total_allocated_bytes: totalBytes,
              read_only_attached: readOnly
            }
          ]
        });
      }

      case 'atto/explainMutationRejection': {
        const operation = typeof rawArgs.operation === 'string' && rawArgs.operation.trim().length > 0
          ? rawArgs.operation.trim()
          : 'mutate';
        if (readOnly) {
          return okResponse({
            operation,
            error_code: 'READ_ONLY_SESSION',
            reason: 'Live WASM debug sessions default to read-only inspection'
          });
        }
        return okResponse({
          operation,
          error_code: 'UNSUPPORTED_CAPABILITY',
          reason: 'WASM backend does not allow raw memory mutation'
        });
      }

      case 'atto/readPhysicalMemory':
      case 'atto/stepInstruction':
        return errorResponse(
          'UNSUPPORTED_CAPABILITY',
          `WASM backend does not support ${command}`
        );

      case 'atto/mutateValue':
      case 'atto/writeMemory':
        if (readOnly) {
          return errorResponse(
            'READ_ONLY_SESSION',
            `Mutation "${command}" rejected because session is read-only`
          );
        }
        return errorResponse(
          'UNSUPPORTED_CAPABILITY',
          `WASM backend does not support ${command}`
        );

      default:
        return errorResponse('UNSUPPORTED_COMMAND', `Unsupported semantic debug command: ${command}`);
    }
  }

  return Object.freeze({
    capabilities: WASM_DEBUG_CAPABILITY_MANIFEST,
    tenantVmId: authorizedTenantVmId,
    readOnly,
    ingestProbeEvent,
    probeEvents: () => Object.freeze([...probeRing]),
    handleRequest
  });
}
