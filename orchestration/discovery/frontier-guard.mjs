function makeScrollKey(frontierItem) {
  return frontierItem.metadata?.scroll_scope ?? `${frontierItem.origin}:${frontierItem.target_ref}`
}

export function createFrontierGuard(options = {}) {
  const maxScrollPerTarget = options.maxScrollPerTarget ?? 2
  const scrollCounts = new Map()

  return {
    evaluate({ frontierItem }) {
      if (frontierItem.action_kind !== 'scroll') {
        return {
          allow: true,
          reason: 'allowed',
          updatedRuntime: { scroll_counts: Object.fromEntries(scrollCounts) },
        }
      }

      const key = makeScrollKey(frontierItem)
      const currentCount = scrollCounts.get(key) ?? 0
      if (currentCount >= maxScrollPerTarget) {
        return {
          allow: false,
          reason: 'scroll-limit-reached',
          updatedRuntime: { scroll_counts: Object.fromEntries(scrollCounts) },
        }
      }

      scrollCounts.set(key, currentCount + 1)
      return {
        allow: true,
        reason: 'allowed',
        updatedRuntime: { scroll_counts: Object.fromEntries(scrollCounts) },
      }
    },
  }
}
