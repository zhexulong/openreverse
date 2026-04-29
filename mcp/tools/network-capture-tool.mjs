import { createNetworkEvidenceProvider } from '../providers/network-evidence-provider.mjs'
import { adaptNetworkEventsToEvidence } from '../adapters/network-evidence-adapter.mjs'

export function createNetworkCaptureTool(options = {}) {
  const provider = createNetworkEvidenceProvider(options)

  return {
    name: 'capture_network_evidence',
    description: 'Capture normalized outbound network evidence for a target process and return supporting evidence summaries.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'processName'],
      properties: {
        sessionId: { type: 'string' },
        processName: { type: 'string' },
      },
    },
    async execute(input) {
      const events = await provider.capture({
        sessionId: input.sessionId,
        targetWindow: { process_name: input.processName },
      })
      const adapted = adaptNetworkEventsToEvidence(events)
      return {
        eventCount: events.length,
        evidence: adapted.evidence,
        summary: adapted.summary,
      }
    },
  }
}
