export function normalizeRequestedPlatforms(options = {}) {
  if (options.target) {
    if (options.target === 'all') {
      return ['codex', 'claude', 'opencode']
    }
    return [options.target]
  }

  if (Array.isArray(options.platforms) && options.platforms.length > 0) {
    return [...new Set(options.platforms)]
  }

  return ['codex', 'claude', 'opencode']
}
