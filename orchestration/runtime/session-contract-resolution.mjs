import {
  compileVerificationSurfaceCatalog,
  loadVerificationPackSpecs,
} from '../specs/verification-surface-catalog-source.mjs'
import { compileWorkflowFamilyContract } from '../specs/workflow-family-contract-source.mjs'
import { readTargetKnowledgeSummary } from '../../evidence/readers/target-knowledge-reader.mjs'
import {
  externalManagedProviderKinds,
  networkIngressKinds,
} from './network-ingress-contract.mjs'

const defaultAllowedLanes = ['uia', 'cua']
const snapshotRefs = {
  pack: 'checkpoints/pack-contract.snapshot.json',
  verification_surface_catalog: 'checkpoints/verification-surface-catalog.snapshot.json',
  workflow_family: 'checkpoints/workflow-family-contract.snapshot.json',
  knowledge: 'checkpoints/knowledge-snapshot.json',
}

function deriveTargetIdentity(runContract = {}) {
  const targetWindow = runContract.target_window ?? {}
  const targetHint = runContract.target_hint ?? {}
  return runContract.knowledge_ref?.target_identity
    ?? runContract.target_ref?.target_identity
    ?? runContract.target_identity
    ?? runContract.target_id
    ?? runContract.target_process
    ?? runContract.process_name
    ?? targetHint.process_name
    ?? targetWindow.process_name
    ?? runContract.window_title
    ?? targetHint.window_title
    ?? targetWindow.title
    ?? targetHint.target_description
    ?? 'unknown-target'
}

function deriveTargetVersion(runContract = {}) {
  return runContract.knowledge_ref?.target_version
    ?? runContract.target_ref?.target_version
    ?? runContract.target_version
    ?? 'unknown'
}

function deriveTargetClass(runContract = {}) {
  return runContract.knowledge_ref?.target_class
    ?? runContract.target_ref?.target_class
    ?? 'target-agnostic-windows-app'
}

function deriveTargetHint(runContract = {}) {
  if (runContract.target_hint) {
    return runContract.target_hint
  }
  const targetWindow = runContract.target_window ?? {}
  const targetHint = {}
  if (runContract.process_name ?? runContract.target_process ?? targetWindow.process_name) {
    targetHint.process_name = runContract.process_name ?? runContract.target_process ?? targetWindow.process_name
  }
  if (runContract.window_title ?? targetWindow.title) {
    targetHint.window_title = runContract.window_title ?? targetWindow.title
  }
  if (runContract.target_id) {
    targetHint.target_description = runContract.target_id
  }
  return Object.keys(targetHint).length > 0 ? targetHint : null
}

function deriveObjectiveSketch(runContract = {}) {
  return runContract.objective_sketch ?? {
    objective_family: 'initial_mapping',
    summary: 'Map the initial target surface and identify the first bounded probes.',
  }
}

function deriveBudget(runContract = {}) {
  if (runContract.budget) {
    return runContract.budget
  }
  const maxSteps = runContract.max_steps ?? null
  const maxIdleRevisits = runContract.max_idle_revisits ?? null
  if (maxSteps == null && maxIdleRevisits == null) {
    return null
  }
  return {
    max_steps: maxSteps,
    max_idle_revisits: maxIdleRevisits,
  }
}

function normalizeIngressFamily(value, fieldName) {
  if (typeof value !== 'string' || !networkIngressKinds.includes(value)) {
    throw new Error(`${fieldName} must be one of ${networkIngressKinds.join(', ')}`)
  }
  return value
}

function normalizeAcceptedIngressFamilies(value, fallback = undefined) {
  const source = value ?? fallback
  if (source == null) {
    return null
  }
  if (!Array.isArray(source) || source.length === 0) {
    throw new Error('accepted_ingress_families must be a non-empty array')
  }
  return [...new Set(source.map((entry) => normalizeIngressFamily(entry, 'accepted_ingress_families')))]
}

function normalizeExternalManagedProviderHints(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('external_managed_provider_hints must be an object')
  }
  const providerKinds = value.provider_kinds
  if (providerKinds == null) {
    return {}
  }
  if (!Array.isArray(providerKinds)) {
    throw new Error('external_managed_provider_hints.provider_kinds must be an array when present')
  }
  return {
    provider_kinds: [...new Set(providerKinds.map((entry) => {
      if (typeof entry !== 'string' || !externalManagedProviderKinds.includes(entry)) {
        throw new Error(
          `external_managed_provider_hints.provider_kinds must use ${externalManagedProviderKinds.join(', ')}`,
        )
      }
      return entry
    }))],
  }
}

function resolveIngressDeclarations({
  runContract = {},
  workflowFamily = null,
}) {
  const acceptedIngressFamilies = normalizeAcceptedIngressFamilies(
    runContract.accepted_ingress_families,
    workflowFamily?.accepted_ingress_families,
  )
  const preferredIngressFamilySource = runContract.preferred_ingress_family
    ?? workflowFamily?.preferred_ingress_family
    ?? null
  const preferredIngressFamily = preferredIngressFamilySource == null
    ? null
    : normalizeIngressFamily(preferredIngressFamilySource, 'preferred_ingress_family')
  const externalManagedProviderHintsSource = runContract.external_managed_provider_hints
    ?? workflowFamily?.external_managed_provider_hints
    ?? null
  const externalManagedProviderHints = externalManagedProviderHintsSource == null
    ? null
    : normalizeExternalManagedProviderHints(externalManagedProviderHintsSource)

  if (acceptedIngressFamilies && preferredIngressFamily && !acceptedIngressFamilies.includes(preferredIngressFamily)) {
    throw new Error('preferred_ingress_family must be included in accepted_ingress_families')
  }
  if (
    externalManagedProviderHints
    && Array.isArray(externalManagedProviderHints.provider_kinds)
    && externalManagedProviderHints.provider_kinds.length > 0
    && (!acceptedIngressFamilies || !acceptedIngressFamilies.includes('external_managed_ingress'))
  ) {
    throw new Error(
      'external_managed_provider_hints requires accepted_ingress_families to include external_managed_ingress',
    )
  }
  const declarations = {}
  if (acceptedIngressFamilies) {
    declarations.accepted_ingress_families = acceptedIngressFamilies
  }
  if (preferredIngressFamily) {
    declarations.preferred_ingress_family = preferredIngressFamily
  }
  if (externalManagedProviderHints) {
    declarations.external_managed_provider_hints = externalManagedProviderHints
  }
  return declarations
}

function buildPackSnapshot(pack) {
  return {
    pack_id: pack.pack_id,
    version: pack.version,
    target_class: pack.target_class,
    target_process_names: [...pack.target_process_names],
    workflow_family: pack.workflow_family,
    probe_ids: [...pack.probe_ids],
    claim_bindings: pack.claim_bindings.map((entry) => ({
      ...entry,
      required_lanes: [...entry.required_lanes],
      required_probe_ids: [...entry.required_probe_ids],
    })),
    source_ref: pack.file_path,
  }
}

function buildCatalogSnapshot(catalog) {
  return {
    catalog_id: catalog.catalog_id,
    target_class: catalog.target_class,
    entry_count: catalog.entries.length,
    claim_ids: [...new Set(catalog.entries.map((entry) => entry.claim_id))].sort(),
    capability_ids: [...new Set(catalog.entries.map((entry) => entry.capability_id))].sort(),
  }
}

function buildWorkflowFamilySnapshot(contract) {
  return {
    workflow_family_id: contract.workflow_family_id,
    pack_id: contract.pack_id,
    target_class: contract.target_class,
    entry_lane: contract.entry_lane,
    allowed_lanes: [...contract.allowed_lanes],
    default_probe_ids: [...contract.default_probe_ids],
    required_claim_ids: [...contract.required_claim_ids],
    high_priority_finding_kinds: [...contract.high_priority_finding_kinds],
    review_trigger_policy: {
      ...contract.review_trigger_policy,
      trigger_on_status: [...contract.review_trigger_policy.trigger_on_status],
    },
    stop_conditions: [...contract.stop_conditions],
    finalize_conditions: [...contract.finalize_conditions],
    deferred_conditions: [...contract.deferred_conditions],
    network_prerequisites: {
      requires_proxy_request_send_surface: contract.network_prerequisites.requires_proxy_request_send_surface,
    },
    accepted_ingress_families: [...contract.accepted_ingress_families],
    preferred_ingress_family: contract.preferred_ingress_family,
    external_managed_provider_hints: { ...contract.external_managed_provider_hints },
    source_refs: { ...contract.source_refs },
  }
}

function buildAbsentPackSnapshot(runContract = {}) {
  return {
    status: 'absent',
    pack_id: runContract.pack_id ?? null,
    reason: 'target_agnostic_start',
  }
}

function buildAbsentCatalogSnapshot(runContract = {}) {
  return {
    status: 'absent',
    catalog_id: runContract.catalog_id ?? null,
    reason: 'target_agnostic_start',
    entry_count: 0,
    claim_ids: [],
    capability_ids: [],
  }
}

function buildAbsentWorkflowFamilySnapshot(runContract = {}) {
  return {
    status: 'absent',
    workflow_family_id: runContract.workflow_family_id ?? null,
    pack_id: runContract.pack_id ?? null,
    target_class: deriveTargetClass(runContract),
    entry_lane: runContract.entry_lane ?? null,
    allowed_lanes: [...defaultAllowedLanes],
    default_probe_ids: [],
    required_claim_ids: [],
    high_priority_finding_kinds: [],
    review_trigger_policy: {
      trigger_on_status: [],
    },
    stop_conditions: [],
    finalize_conditions: [],
    deferred_conditions: [],
    network_prerequisites: {
      requires_proxy_request_send_surface: false,
    },
    source_refs: {},
    reason: 'target_agnostic_start',
  }
}

async function resolveKnowledgeSnapshot({ artifactsRoot, knowledgeRef }) {
  try {
    const summary = await readTargetKnowledgeSummary({
      artifactsRoot,
      targetClass: knowledgeRef.target_class,
      targetIdentity: knowledgeRef.target_identity,
      targetVersion: knowledgeRef.target_version,
    })
    return {
      status: 'loaded',
      target_ref: knowledgeRef,
      ...summary.contents,
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw error
    }
    return {
      status: 'missing',
      target_ref: knowledgeRef,
      target_class: knowledgeRef.target_class,
      target_identity: knowledgeRef.target_identity,
      target_version: knowledgeRef.target_version,
      target_id: knowledgeRef.target_identity,
      version: knowledgeRef.target_version,
      finding_count: 0,
      workflow_count: 0,
      design_hypothesis_count: 0,
      status_counts: {
        observed: 0,
        reproduced: 0,
        verified: 0,
        contradicted: 0,
        needs_followup: 0,
      },
      critical_findings: [],
      recurring_findings: [],
    }
  }
}

export async function resolveSessionContract({
  runContract,
  specsRoot,
  artifactsRoot,
}) {
  const targetHint = deriveTargetHint(runContract)
  const objectiveSketch = deriveObjectiveSketch(runContract)
  const budget = deriveBudget(runContract)
  const targetClass = deriveTargetClass(runContract)
  const knowledgeRef = {
    target_class: targetClass,
    target_identity: deriveTargetIdentity(runContract),
    target_version: deriveTargetVersion(runContract),
  }
  const targetRef = runContract.target_ref ?? knowledgeRef
  const knowledgeSnapshot = await resolveKnowledgeSnapshot({
    artifactsRoot,
    knowledgeRef,
  })

  if (!runContract.pack_id) {
    const packSnapshot = buildAbsentPackSnapshot(runContract)
    const catalogSnapshot = buildAbsentCatalogSnapshot(runContract)
    const workflowFamilySnapshot = buildAbsentWorkflowFamilySnapshot(runContract)
    const ingressDeclarations = resolveIngressDeclarations({
      runContract,
    })
    return {
      normalizedRunContract: {
        ...runContract,
        pack_id: null,
        catalog_id: runContract.catalog_id ?? null,
        workflow_family_id: runContract.workflow_family_id ?? null,
        entry_lane: runContract.entry_lane ?? null,
        session_mode: runContract.session_mode ?? 'new_exploration',
        target_hint: targetHint,
        objective_sketch: objectiveSketch,
        budget,
        network_prerequisites: {
          requires_proxy_request_send_surface: runContract.network_prerequisites?.requires_proxy_request_send_surface ?? false,
        },
        ...ingressDeclarations,
        guidance_overlay_refs: runContract.guidance_overlay_refs ?? [],
        knowledge_ref: knowledgeRef,
        target_ref: targetRef,
        pack_snapshot_ref: snapshotRefs.pack,
        catalog_snapshot_ref: snapshotRefs.verification_surface_catalog,
        workflow_family_snapshot_ref: snapshotRefs.workflow_family,
        knowledge_snapshot_ref: snapshotRefs.knowledge,
        contract_snapshot_refs: {
          pack: snapshotRefs.pack,
          verification_surface_catalog: snapshotRefs.verification_surface_catalog,
          workflow_family: snapshotRefs.workflow_family,
          knowledge: snapshotRefs.knowledge,
        },
        contract_snapshots: {
          pack: packSnapshot,
          verification_surface_catalog: catalogSnapshot,
          workflow_family: workflowFamilySnapshot,
          knowledge: knowledgeSnapshot,
        },
      },
      snapshotArtifacts: {
        pack: packSnapshot,
        verification_surface_catalog: catalogSnapshot,
        workflow_family: workflowFamilySnapshot,
        knowledge: knowledgeSnapshot,
      },
    }
  }

  const packs = await loadVerificationPackSpecs({ specsRoot })
  const pack = packs.get(runContract.pack_id)
  if (!pack) {
    throw new Error(`Unknown verification pack: ${runContract.pack_id}`)
  }

  const catalog = await compileVerificationSurfaceCatalog({
    specsRoot,
    packId: pack.pack_id,
  })
  const workflowFamily = await compileWorkflowFamilyContract({
    specsRoot,
    packId: pack.pack_id,
  })

  if (runContract.catalog_id && runContract.catalog_id !== catalog.catalog_id) {
    throw new Error(`catalog_id mismatch for pack ${pack.pack_id}: expected ${catalog.catalog_id}, received ${runContract.catalog_id}`)
  }
  if (
    runContract.workflow_family_id
    && runContract.workflow_family_id !== workflowFamily.workflow_family_id
  ) {
    throw new Error(
      `workflow_family_id mismatch for pack ${pack.pack_id}: expected ${workflowFamily.workflow_family_id}, received ${runContract.workflow_family_id}`,
    )
  }
  if (
    runContract.entry_lane
    && runContract.entry_lane !== workflowFamily.entry_lane
  ) {
    throw new Error(
      `entry_lane mismatch for pack ${pack.pack_id}: expected ${workflowFamily.entry_lane}, received ${runContract.entry_lane}`,
    )
  }
  if (
    runContract.knowledge_ref?.target_class
    && runContract.knowledge_ref.target_class !== pack.target_class
  ) {
    throw new Error(
      `knowledge_ref.target_class mismatch for pack ${pack.pack_id}: expected ${pack.target_class}, received ${runContract.knowledge_ref.target_class}`,
    )
  }

  const packedKnowledgeRef = {
    target_class: pack.target_class,
    target_identity: deriveTargetIdentity(runContract),
    target_version: deriveTargetVersion(runContract),
  }
  const packedTargetRef = runContract.target_ref ?? packedKnowledgeRef
  const packedKnowledgeSnapshot = await resolveKnowledgeSnapshot({
    artifactsRoot,
    knowledgeRef: packedKnowledgeRef,
  })
  const effectiveNetworkPrerequisites = {
    requires_proxy_request_send_surface:
      runContract.network_prerequisites?.requires_proxy_request_send_surface
      ?? workflowFamily.network_prerequisites.requires_proxy_request_send_surface,
  }
  const ingressDeclarations = resolveIngressDeclarations({
    runContract,
    workflowFamily,
  })

  return {
    normalizedRunContract: {
      ...runContract,
      pack_id: pack.pack_id,
      catalog_id: catalog.catalog_id,
      workflow_family_id: workflowFamily.workflow_family_id,
      entry_lane: workflowFamily.entry_lane,
      session_mode: runContract.session_mode ?? 'new_exploration',
      target_hint: targetHint,
      objective_sketch: objectiveSketch,
      budget,
      network_prerequisites: effectiveNetworkPrerequisites,
      ...ingressDeclarations,
      guidance_overlay_refs: runContract.guidance_overlay_refs ?? [],
      knowledge_ref: packedKnowledgeRef,
      target_ref: packedTargetRef,
      pack_snapshot_ref: snapshotRefs.pack,
      catalog_snapshot_ref: snapshotRefs.verification_surface_catalog,
      workflow_family_snapshot_ref: snapshotRefs.workflow_family,
      knowledge_snapshot_ref: snapshotRefs.knowledge,
      contract_snapshot_refs: {
        pack: snapshotRefs.pack,
        verification_surface_catalog: snapshotRefs.verification_surface_catalog,
        workflow_family: snapshotRefs.workflow_family,
        knowledge: snapshotRefs.knowledge,
      },
      contract_snapshots: {
        pack: buildPackSnapshot(pack),
        verification_surface_catalog: buildCatalogSnapshot(catalog),
        workflow_family: buildWorkflowFamilySnapshot(workflowFamily),
        knowledge: packedKnowledgeSnapshot,
      },
    },
    snapshotArtifacts: {
      pack: buildPackSnapshot(pack),
      verification_surface_catalog: catalog,
      workflow_family: workflowFamily,
      knowledge: packedKnowledgeSnapshot,
    },
  }
}
