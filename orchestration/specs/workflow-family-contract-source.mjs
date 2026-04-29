import path from 'node:path'
import {
  externalManagedProviderKinds,
  networkIngressKinds,
} from '../runtime/network-ingress-contract.mjs'

import {
  loadVerificationClaimSpecs,
  loadVerificationPackSpecs,
  loadVerificationProbeSpecs,
  parseSpecFrontmatter,
} from './verification-surface-catalog-source.mjs'
import { validateWorkflowFamilyContract } from '../../evidence/ledgers/ledger-contracts.mjs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'

async function listMarkdownFiles(directoryPath) {
  let entries
  try {
    entries = await readdir(directoryPath, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return []
    }
    throw error
  }

  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => path.join(directoryPath, entry.name))
    .sort()
}

async function loadFrontmatterFile(filePath) {
  const content = await readFile(filePath, 'utf8')
  return {
    filePath,
    frontmatter: parseSpecFrontmatter(content, filePath),
  }
}

function expectString(value, fieldName, filePath) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Expected ${fieldName} to be a non-empty string in ${filePath}`)
  }
  return value.trim()
}

function expectStringArray(value, fieldName, filePath) {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)) {
    throw new Error(`Expected ${fieldName} to be a string array in ${filePath}`)
  }
  return value.map((entry) => entry.trim())
}

function expectObject(value, fieldName, filePath) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Expected ${fieldName} to be an object in ${filePath}`)
  }
  return value
}

function expectBoolean(value, fieldName, filePath) {
  if (typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true') {
      return true
    }
    if (normalized === 'false') {
      return false
    }
  }
  throw new Error(`Expected ${fieldName} to be a boolean in ${filePath}`)
}

function expectEnum(value, allowedValues, fieldName, filePath) {
  const normalized = expectString(value, fieldName, filePath)
  if (!allowedValues.includes(normalized)) {
    throw new Error(`Expected ${fieldName} to be one of ${allowedValues.join(', ')} in ${filePath}`)
  }
  return normalized
}

function expectOptionalStringArray(value, fieldName, filePath) {
  if (value == null) {
    return undefined
  }
  if (typeof value === 'string' && value.trim() === '[]') {
    return []
  }
  return expectStringArray(value, fieldName, filePath)
}

function unique(values = []) {
  return [...new Set(values)]
}

function normalizeExternalManagedProviderHints(value, filePath) {
  if (typeof value === 'string' && value.trim() === '{}') {
    return {}
  }
  const providerKinds = expectOptionalStringArray(
    value.provider_kinds,
    'external_managed_provider_hints.provider_kinds',
    filePath,
  )
  if (!providerKinds || providerKinds.length === 0) {
    return {}
  }
  return {
    provider_kinds: providerKinds.map((entry) => (
      expectEnum(
        entry,
        externalManagedProviderKinds,
        'external_managed_provider_hints.provider_kinds',
        filePath,
      )
    )),
  }
}

function assertIngressDeclarations({
  acceptedIngressFamilies,
  preferredIngressFamily,
  externalManagedProviderHints,
  filePath,
}) {
  if (!acceptedIngressFamilies.includes(preferredIngressFamily)) {
    throw new Error(
      `preferred_ingress_family "${preferredIngressFamily}" must be included in accepted_ingress_families in ${filePath}`,
    )
  }
  if (
    Array.isArray(externalManagedProviderHints.provider_kinds)
    && externalManagedProviderHints.provider_kinds.length > 0
    && !acceptedIngressFamilies.includes('external_managed_ingress')
  ) {
    throw new Error(
      `external_managed_provider_hints requires accepted_ingress_families to include external_managed_ingress in ${filePath}`,
    )
  }
}

function assertKnownClaims(requiredClaimIds, claims, filePath) {
  for (const claimId of requiredClaimIds) {
    if (!claims.has(claimId)) {
      throw new Error(`Missing claim spec "${claimId}" referenced by ${filePath}`)
    }
  }
}

function assertKnownProbes(probeIds, probes, filePath) {
  for (const probeId of probeIds) {
    if (!probes.has(probeId)) {
      throw new Error(`Missing probe spec "${probeId}" referenced by ${filePath}`)
    }
  }
}

function assertConditionSetsDoNotConflict({
  stopConditions,
  finalizeConditions,
  deferredConditions,
  filePath,
}) {
  const seen = new Map()
  for (const [group, entries] of [
    ['stop_conditions', stopConditions],
    ['finalize_conditions', finalizeConditions],
    ['deferred_conditions', deferredConditions],
  ]) {
    for (const entry of entries) {
      if (seen.has(entry)) {
        throw new Error(
          `Conflicting workflow family condition "${entry}" appears in both ${seen.get(entry)} and ${group} in ${filePath}`,
        )
      }
      seen.set(entry, group)
    }
  }
}

export async function loadWorkflowFamilySpecs({ specsRoot }) {
  const files = await listMarkdownFiles(path.join(specsRoot, 'workflow-families'))
  const families = new Map()

  for (const filePath of files) {
    const { frontmatter } = await loadFrontmatterFile(filePath)
    const reviewTriggerPolicy = expectObject(frontmatter.review_trigger_policy, 'review_trigger_policy', filePath)
    const networkPrerequisites = expectObject(frontmatter.network_prerequisites, 'network_prerequisites', filePath)
    const externalManagedProviderHints = expectObject(
      frontmatter.external_managed_provider_hints,
      'external_managed_provider_hints',
      filePath,
    )
    const acceptedIngressFamilies = unique(expectStringArray(
      frontmatter.accepted_ingress_families,
      'accepted_ingress_families',
      filePath,
    ).map((entry) => expectEnum(entry, networkIngressKinds, 'accepted_ingress_families', filePath)))
    const preferredIngressFamily = expectEnum(
      frontmatter.preferred_ingress_family,
      networkIngressKinds,
      'preferred_ingress_family',
      filePath,
    )
    const workflowFamily = {
      workflow_family_id: expectString(frontmatter.workflow_family_id, 'workflow_family_id', filePath),
      entry_lane: expectString(frontmatter.entry_lane, 'entry_lane', filePath),
      allowed_lanes: expectStringArray(frontmatter.allowed_lanes, 'allowed_lanes', filePath),
      default_probe_ids: expectStringArray(frontmatter.default_probe_ids, 'default_probe_ids', filePath),
      required_claim_ids: expectStringArray(frontmatter.required_claim_ids, 'required_claim_ids', filePath),
      high_priority_finding_kinds: expectStringArray(frontmatter.high_priority_finding_kinds, 'high_priority_finding_kinds', filePath),
      review_trigger_policy: {
        trigger_on_blast_radius: expectString(reviewTriggerPolicy.trigger_on_blast_radius, 'review_trigger_policy.trigger_on_blast_radius', filePath),
        trigger_on_status: expectStringArray(reviewTriggerPolicy.trigger_on_status, 'review_trigger_policy.trigger_on_status', filePath),
      },
      stop_conditions: expectStringArray(frontmatter.stop_conditions, 'stop_conditions', filePath),
      finalize_conditions: expectStringArray(frontmatter.finalize_conditions, 'finalize_conditions', filePath),
      deferred_conditions: expectStringArray(frontmatter.deferred_conditions, 'deferred_conditions', filePath),
      network_prerequisites: {
        requires_proxy_request_send_surface: expectBoolean(
          networkPrerequisites.requires_proxy_request_send_surface,
          'network_prerequisites.requires_proxy_request_send_surface',
          filePath,
        ),
      },
      accepted_ingress_families: acceptedIngressFamilies,
      preferred_ingress_family: preferredIngressFamily,
      external_managed_provider_hints: normalizeExternalManagedProviderHints(externalManagedProviderHints, filePath),
      file_path: filePath,
    }
    assertIngressDeclarations({
      acceptedIngressFamilies: workflowFamily.accepted_ingress_families,
      preferredIngressFamily: workflowFamily.preferred_ingress_family,
      externalManagedProviderHints: workflowFamily.external_managed_provider_hints,
      filePath,
    })

    if (families.has(workflowFamily.workflow_family_id)) {
      throw new Error(`Duplicate workflow_family_id "${workflowFamily.workflow_family_id}" in ${filePath}`)
    }
    families.set(workflowFamily.workflow_family_id, workflowFamily)
  }

  return families
}

export async function compileWorkflowFamilyContract({ specsRoot, packId }) {
  const [claims, probes, packs, families] = await Promise.all([
    loadVerificationClaimSpecs({ specsRoot }),
    loadVerificationProbeSpecs({ specsRoot }),
    loadVerificationPackSpecs({ specsRoot }),
    loadWorkflowFamilySpecs({ specsRoot }),
  ])

  const pack = packs.get(packId)
  if (!pack) {
    throw new Error(`Unknown workflow family pack: ${packId}`)
  }

  const family = families.get(pack.workflow_family)
  if (!family) {
    throw new Error(`Missing workflow family spec "${pack.workflow_family}" for pack ${packId}`)
  }

  if (!family.allowed_lanes.includes(family.entry_lane)) {
    throw new Error(`workflow family ${family.workflow_family_id} entry_lane must be included in allowed_lanes`)
  }

  const defaultProbeIds = unique([...family.default_probe_ids, ...pack.probe_ids])
  const requiredClaimIds = [...family.required_claim_ids]

  assertKnownProbes(defaultProbeIds, probes, family.file_path)
  assertKnownClaims(requiredClaimIds, claims, family.file_path)
  assertConditionSetsDoNotConflict({
    stopConditions: family.stop_conditions,
    finalizeConditions: family.finalize_conditions,
    deferredConditions: family.deferred_conditions,
    filePath: family.file_path,
  })

  return validateWorkflowFamilyContract({
    workflow_family_id: family.workflow_family_id,
    pack_id: pack.pack_id,
    target_class: pack.target_class,
    target_process_names: [...pack.target_process_names],
    entry_lane: family.entry_lane,
    allowed_lanes: [...family.allowed_lanes],
    default_probe_ids: defaultProbeIds,
    required_claim_ids: requiredClaimIds,
    high_priority_finding_kinds: [...family.high_priority_finding_kinds],
    review_trigger_policy: family.review_trigger_policy,
    stop_conditions: [...family.stop_conditions],
    finalize_conditions: [...family.finalize_conditions],
    deferred_conditions: [...family.deferred_conditions],
    network_prerequisites: family.network_prerequisites,
    accepted_ingress_families: [...family.accepted_ingress_families],
    preferred_ingress_family: family.preferred_ingress_family,
    external_managed_provider_hints: { ...family.external_managed_provider_hints },
    source_refs: {
      workflow_family_spec: family.file_path,
      pack_spec: pack.file_path,
    },
  })
}

export async function compileAllWorkflowFamilyContracts({ specsRoot }) {
  const packs = await loadVerificationPackSpecs({ specsRoot })
  const packIds = [...packs.keys()].sort()
  return Promise.all(packIds.map((packId) => compileWorkflowFamilyContract({ specsRoot, packId })))
}

export async function writeWorkflowFamilyContract({ specsRoot, packId, outputPath }) {
  const contract = await compileWorkflowFamilyContract({ specsRoot, packId })
  await mkdir(path.dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${JSON.stringify(contract, null, 2)}\n`, 'utf8')
  return contract
}
