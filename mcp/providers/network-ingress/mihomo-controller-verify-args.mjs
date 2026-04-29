export function buildMihomoVerifyArgs({
  scopeTarget = null,
  providerInstanceIdentity = null,
  controllerTransport = null,
  controllerSocketPath = null,
  controllerEndpoint = null,
  restorePath = null,
} = {}) {
  const args = [
    '--provider', 'mihomo',
    '--ingress-family', 'external_managed_ingress',
    '--scope-mode', 'process_name',
  ]
  if (scopeTarget) {
    args.push('--scope-target', scopeTarget)
  }
  if (providerInstanceIdentity) {
    args.push('--provider-instance-identity', providerInstanceIdentity)
  }
  if (controllerTransport) {
    args.push('--controller-transport', controllerTransport)
  }
  if (controllerSocketPath) {
    args.push('--controller-socket-path', controllerSocketPath)
  }
  if (controllerEndpoint) {
    args.push('--controller-endpoint', controllerEndpoint)
  }
  if (restorePath) {
    args.push('--restore-path', restorePath)
  }
  return args
}
