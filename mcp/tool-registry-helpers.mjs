export function createToolRegistry(tools) {
  const stableTools = Array.isArray(tools) ? tools : []

  return {
    tools: stableTools,
    listTools() {
      return stableTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
    },
    async callTool(name, input = {}) {
      const tool = stableTools.find((candidate) => candidate.name === name)
      if (!tool) {
        throw new Error(`Unknown OpenReverse MCP tool: ${name}`)
      }
      return tool.execute(input)
    },
  }
}

export function composeToolRegistries(...registries) {
  return createToolRegistry(
    registries.flatMap((registry) => {
      if (!registry) return []
      return Array.isArray(registry.tools) ? registry.tools : []
    }),
  )
}
