function mergeSummaryRefs(existing = [], incoming = []) {
  return [...new Set([...existing, ...incoming])]
}

export function createStateRegistry() {
  const records = new Map()

  return {
    observe(input) {
      const observedAt = input.observed_at ?? new Date().toISOString()
      const existing = records.get(input.state_hash)
      if (!existing) {
        const record = {
          state_hash: input.state_hash,
          modality: input.modality,
          structural_hash: input.structural_hash ?? null,
          visual_hash: input.visual_hash ?? null,
          frontier_extracted: Boolean(input.frontier_extracted),
          first_seen_at: observedAt,
          last_seen_at: observedAt,
          visit_count: 1,
          summary_refs: mergeSummaryRefs([], input.summary_refs ?? []),
        }
        records.set(input.state_hash, record)
        return { isNewState: true, record }
      }

      existing.last_seen_at = observedAt
      existing.visit_count += 1
      existing.summary_refs = mergeSummaryRefs(existing.summary_refs, input.summary_refs ?? [])
      if (input.frontier_extracted !== undefined) {
        existing.frontier_extracted = input.frontier_extracted
      }
      return { isNewState: false, record: existing }
    },
    markFrontierExtracted(stateHash) {
      const existing = records.get(stateHash)
      if (existing) {
        existing.frontier_extracted = true
      }
      return existing
    },
    has(stateHash) {
      return records.has(stateHash)
    },
    get(stateHash) {
      return records.get(stateHash)
    },
    size() {
      return records.size
    },
    list() {
      return [...records.values()].map((record) => ({ ...record }))
    },
  }
}
