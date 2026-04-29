---
title: Artifact Layout Contract
status: draft
version: 0.1.0
---

# Artifact Layout Contract

## Purpose

Define the minimum artifact layout produced by a verification session.

## Recommended Layout

```text
artifacts/<session>/
├── evidence/
├── claims/
├── reviews/
├── final/
│   ├── disposition.json
│   ├── summary.md
│   └── bundle.json
└── index.json
```

## Required Files

- one artifact index
- one final disposition file
- one human-readable summary

## Rule

Do not hide essential verification meaning only inside prose summaries. The structured artifacts are canonical.
