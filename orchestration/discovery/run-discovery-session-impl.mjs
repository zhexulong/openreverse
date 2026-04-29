import { runProposalDrivenDiscoverySessionCompat } from './discovery-session-compat.mjs'

export async function runDiscoverySession(input = {}) {
  return runProposalDrivenDiscoverySessionCompat(input)
}
