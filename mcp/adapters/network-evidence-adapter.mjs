function makeEvidence(id, kind, summary, details = {}) {
  return { id, kind, summary, details }
}

export function adaptNetworkEventsToEvidence(events) {
  const hostCounts = new Map()
  const protocolCounts = new Map()

  for (const event of events) {
    if (event.host) hostCounts.set(event.host, (hostCounts.get(event.host) ?? 0) + 1)
    if (event.protocol) protocolCounts.set(event.protocol, (protocolCounts.get(event.protocol) ?? 0) + 1)
  }

  return {
    evidence: events.map((event, index) =>
      makeEvidence(`ev-network-${index + 1}`, 'network-event', event.summary ?? 'Observed network event', event),
    ),
    summary: {
      eventCount: events.length,
      hosts: Object.fromEntries(hostCounts.entries()),
      protocols: Object.fromEntries(protocolCounts.entries()),
    },
  }
}
