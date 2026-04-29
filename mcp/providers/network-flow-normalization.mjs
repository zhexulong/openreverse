function normalizeProtocolFamily(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
  return normalized || 'unknown'
}

function inferTransport(protocolFamily) {
  if (protocolFamily === 'udp') {
    return 'udp'
  }

  if (['http', 'https', 'websocket', 'ws', 'wss', 'tcp', 'tls', 'ssh'].includes(protocolFamily)) {
    return 'tcp'
  }

  return null
}

function normalizePort(value) {
  const numeric = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

function normalizeFlowEndpoint(flow = {}) {
  const host = flow.endpoint?.host ?? flow.host ?? null
  const port = normalizePort(flow.endpoint?.port ?? flow.port)
  if (host == null && port == null) {
    return null
  }

  return {
    host: host ?? null,
    port,
  }
}

function normalizeFlowTiming(flow = {}) {
  return {
    started_at: flow.timing?.started_at ?? flow.started_at ?? flow.first_seen_at ?? null,
    finished_at: flow.timing?.finished_at ?? flow.finished_at ?? flow.last_seen_at ?? null,
  }
}

function normalizeFlowFacets(flow = {}, protocolFamily) {
  const facets = typeof flow.facets === 'object' && flow.facets !== null && !Array.isArray(flow.facets)
    ? { ...flow.facets }
    : {}

  if (
    protocolFamily === 'http'
    || flow.request_id != null
    || flow.request_ref != null
  ) {
    const httpFacet = {
      ...(typeof facets.http === 'object' && facets.http !== null && !Array.isArray(facets.http) ? facets.http : {}),
    }
    if (flow.request_id != null) {
      httpFacet.request_id = flow.request_id
    }
    if (flow.request_ref != null) {
      httpFacet.request_ref = flow.request_ref
    }
    if (Object.keys(httpFacet).length > 0) {
      facets.http = httpFacet
    }
  }

  if (flow.tls && typeof flow.tls === 'object' && !Array.isArray(flow.tls)) {
    facets.tls = {
      ...(typeof facets.tls === 'object' && facets.tls !== null && !Array.isArray(facets.tls) ? facets.tls : {}),
      ...flow.tls,
    }
  }

  return Object.keys(facets).length > 0 ? facets : null
}

export function normalizeFlowSummaryEntry(flow = {}) {
  // This is a compatibility-preserving projection layer:
  // canonical fields win when both shapes are present; legacy aliases remain
  // in the projected object only so older persisted artifacts and transitional
  // callers still deserialize during the migration window.
  const protocolFamily = normalizeProtocolFamily(flow.protocol_family ?? flow.protocol)
  const endpoint = normalizeFlowEndpoint(flow)
  const transport = String(flow.transport ?? '').trim().toLowerCase() || inferTransport(protocolFamily)
  const timing = normalizeFlowTiming(flow)
  const facets = normalizeFlowFacets(flow, protocolFamily)

  return {
    ...flow,
    protocol_family: protocolFamily,
    transport,
    endpoint: endpoint ?? flow.endpoint ?? null,
    host: flow.host ?? endpoint?.host ?? null,
    port: flow.port ?? endpoint?.port ?? null,
    started_at: timing.started_at,
    finished_at: timing.finished_at,
    ...(facets ? { facets } : {}),
  }
}

export function normalizeFlowDetail(flow = {}) {
  const normalized = normalizeFlowSummaryEntry(flow)
  return {
    ...normalized,
    timing: {
      started_at: normalized.started_at,
      finished_at: normalized.finished_at,
      ...(typeof flow.timing === 'object' && flow.timing !== null && !Array.isArray(flow.timing) ? flow.timing : {}),
    },
  }
}

function incrementBucket(buckets, key, count = 1) {
  if (!key || !Number.isFinite(count) || count <= 0) {
    return
  }

  buckets[key] = (buckets[key] ?? 0) + count
}

function deriveTransportBucketsFromProtocolBuckets(protocolBuckets = {}) {
  const transportBuckets = {}

  for (const [protocol, count] of Object.entries(protocolBuckets)) {
    const transport = inferTransport(normalizeProtocolFamily(protocol))
    incrementBucket(transportBuckets, transport, Number(count))
  }

  return transportBuckets
}

export function normalizeFlowSummaryView(flowSummary = {}) {
  const protocolBuckets = typeof flowSummary.protocol_buckets === 'object' && flowSummary.protocol_buckets !== null
    ? { ...flowSummary.protocol_buckets }
    : {}
  const protocolFamilyBuckets = typeof flowSummary.protocol_family_buckets === 'object' && flowSummary.protocol_family_buckets !== null
    ? { ...flowSummary.protocol_family_buckets }
    : { ...protocolBuckets }
  const transportBuckets = typeof flowSummary.transport_buckets === 'object' && flowSummary.transport_buckets !== null
    ? { ...flowSummary.transport_buckets }
    : deriveTransportBucketsFromProtocolBuckets(protocolFamilyBuckets)

  return {
    ...flowSummary,
    protocol_buckets: protocolBuckets,
    protocol_family_buckets: protocolFamilyBuckets,
    transport_buckets: transportBuckets,
    started_at: flowSummary.started_at ?? flowSummary.first_seen_at ?? null,
    finished_at: flowSummary.finished_at ?? flowSummary.last_seen_at ?? null,
  }
}
