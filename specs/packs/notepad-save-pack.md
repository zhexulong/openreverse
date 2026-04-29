---
title: Notepad Save Verification Pack
status: draft
version: 0.1.0
pack_id: notepad-save
target_class: text-editor
target_process_names:
  - notepad.exe
default_sandbox_root: E:\projects\desktop-discovery-lab-temp
workflow_family: save-document
probe_ids:
  - usable-session-surface
  - dialog-appearance
  - sandbox-path-entry
  - filesystem-side-effect
  - overwrite-confirmation-dialog
  - reset-to-blank-document
claim_bindings:
  - claim_id: session-entry
    required_evidence_shape: ui.session_entry_surface
    required_lanes:
      - uia
    default_applicability: workflow:save-document
    required_probe_ids:
      - usable-session-surface
  - claim_id: file-persistence
    required_evidence_shape: filesystem.persistence_side_effect
    required_lanes:
      - uia
      - filesystem
    default_applicability: workflow:save-document
    required_probe_ids:
      - sandbox-path-entry
      - filesystem-side-effect
  - claim_id: overwrite-confirmation
    required_evidence_shape: document.overwrite_confirmation_branch
    required_lanes:
      - uia
      - filesystem
    default_applicability: branch:overwrite-confirmation
    required_probe_ids:
      - overwrite-confirmation-dialog
      - filesystem-side-effect
  - claim_id: close-without-save
    required_evidence_shape: document.close_without_save_reset
    required_lanes:
      - uia
    default_applicability: branch:close-without-save
    required_probe_ids:
      - reset-to-blank-document
---

# Notepad Save Verification Pack

## Purpose

This is the first concrete OpenReverse pilot pack.

It is derived from the real historical Notepad file-lifecycle lane in `desktop-discovery-modeling`, especially the Stage 11 sandboxed file lifecycle slice and the transitional `save-document` profile goal.

## Contract

- `session-entry`
- `file-persistence`

## Probes

- `usable-session-surface`
- `dialog-appearance`
- `sandbox-path-entry`
- `filesystem-side-effect`

Optional branch probes:

- `overwrite-confirmation-dialog`
- `reset-to-blank-document`

## Target

- process: `notepad.exe`
- workflow family: `save-document`
- bounded root: `E:\projects\desktop-discovery-lab-temp`

## Intended Flow

1. enter the editable Notepad document surface
2. seed editor content
3. initiate save from an untitled Notepad document
4. provide a sandboxed file path
5. confirm save
6. verify file-system side effect
7. if necessary, verify overwrite branch
8. optionally verify close-without-save branch after post-save editing

## Required Evidence

- screenshots before and after the save path
- action trace for the bounded sequence
- save-surface evidence around untitled-document save initiation
- filesystem evidence under the sandbox root

## Branches

### overwrite-confirmation

Use when the target file already exists and Notepad triggers an overwrite confirmation branch.

### close-without-save

Use when the session intentionally tests the post-save close-without-save branch after reseeding unsaved edits.

## Notes

This pack should stay sandbox-bounded. It is intentionally not a free-form document-save exploration pack.
