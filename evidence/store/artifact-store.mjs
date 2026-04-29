import { access, appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export async function createArtifactStore({ artifactsRoot, sessionId }) {
  const resolvedArtifactsRoot = path.resolve(artifactsRoot)
  const sessionRoot = path.resolve(resolvedArtifactsRoot, sessionId)
  const dirs = {
    root: sessionRoot,
    evidence: path.join(sessionRoot, 'evidence'),
    claims: path.join(sessionRoot, 'claims'),
    reviews: path.join(sessionRoot, 'reviews'),
    analysis: path.join(sessionRoot, 'analysis'),
    final: path.join(sessionRoot, 'final'),
    checkpoints: path.join(sessionRoot, 'checkpoints'),
  }
  await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })))

  const artifacts = []

  function upsertArtifact(entry) {
    const existingIndex = artifacts.findIndex((artifact) => artifact.path === entry.path)
    if (existingIndex >= 0) {
      artifacts[existingIndex] = {
        ...artifacts[existingIndex],
        ...entry,
      }
      return
    }
    artifacts.push(entry)
  }

  function inferArtifactKind(relativePath) {
    if (relativePath.endsWith('.jsonl')) return 'jsonl'
    if (relativePath.endsWith('.json')) return 'json'
    return 'text'
  }

  async function pathExists(filePath) {
    try {
      await access(filePath)
      return true
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return false
      }
      throw error
    }
  }

  async function listRelativeFiles(relativeDir = '.') {
    const rootPath = path.join(sessionRoot, relativeDir)
    const entries = await readdir(rootPath, { withFileTypes: true })
    const files = []

    for (const entry of entries) {
      const nextRelativePath = path.join(relativeDir, entry.name)
      if (entry.isDirectory()) {
        files.push(...await listRelativeFiles(nextRelativePath))
        continue
      }
      if (!entry.isFile()) {
        continue
      }
      files.push(nextRelativePath === '.' ? entry.name : nextRelativePath)
    }

    return files.map((filePath) => filePath.replace(/\\/g, '/'))
  }

  async function refreshArtifacts() {
    const filePaths = await listRelativeFiles('.')
    for (const relativePath of filePaths) {
      upsertArtifact({
        kind: inferArtifactKind(relativePath),
        path: relativePath,
      })
    }
  }

  async function writeJson(relativePath, value, description = '') {
    const filePath = path.join(sessionRoot, relativePath)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    upsertArtifact({ kind: 'json', path: relativePath, description })
    return filePath
  }

  async function writeJsonBatchAtomic(entries = []) {
    const normalizedEntries = entries.map((entry) => ({
      relativePath: entry.relativePath,
      description: entry.description ?? '',
      serialized: `${JSON.stringify(entry.value, null, 2)}\n`,
    }))

    const stagingRoot = await mkdtemp(path.join(sessionRoot, '.json-batch-'))
    const stagedEntries = []
    const backups = []
    const committedFinalPaths = []

    try {
      for (const entry of normalizedEntries) {
        const stagedPath = path.join(stagingRoot, 'next', entry.relativePath)
        await mkdir(path.dirname(stagedPath), { recursive: true })
        await writeFile(stagedPath, entry.serialized, 'utf8')
        stagedEntries.push({
          ...entry,
          stagedPath,
          finalPath: path.join(sessionRoot, entry.relativePath),
        })
      }

      for (let index = 0; index < stagedEntries.length; index += 1) {
        const entry = stagedEntries[index]
        await mkdir(path.dirname(entry.finalPath), { recursive: true })
        if (await pathExists(entry.finalPath)) {
          const backupPath = path.join(stagingRoot, 'backup', String(index), path.basename(entry.finalPath))
          await mkdir(path.dirname(backupPath), { recursive: true })
          await rename(entry.finalPath, backupPath)
          backups.push({ finalPath: entry.finalPath, backupPath })
          continue
        }
        backups.push({ finalPath: entry.finalPath, backupPath: null })
      }

      for (const entry of stagedEntries) {
        await rename(entry.stagedPath, entry.finalPath)
        committedFinalPaths.push(entry.finalPath)
      }

      for (const entry of normalizedEntries) {
        upsertArtifact({ kind: 'json', path: entry.relativePath, description: entry.description })
      }

      return stagedEntries.map((entry) => entry.finalPath)
    } catch (error) {
      for (let index = committedFinalPaths.length - 1; index >= 0; index -= 1) {
        const finalPath = committedFinalPaths[index]
        const backup = backups.find((entry) => entry.finalPath === finalPath)
        try {
          if (backup?.backupPath) {
            await rm(finalPath, { force: true })
            await rename(backup.backupPath, finalPath)
          } else {
            await rm(finalPath, { force: true })
          }
        } catch {}
      }

      for (let index = backups.length - 1; index >= 0; index -= 1) {
        const backup = backups[index]
        if (!backup.backupPath) {
          continue
        }
        try {
          if (await pathExists(backup.backupPath)) {
            await mkdir(path.dirname(backup.finalPath), { recursive: true })
            await rename(backup.backupPath, backup.finalPath)
          }
        } catch {}
      }

      throw error
    } finally {
      await rm(stagingRoot, { recursive: true, force: true })
    }
  }

  async function writeText(relativePath, value, description = '') {
    const filePath = path.join(sessionRoot, relativePath)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, value, 'utf8')
    upsertArtifact({ kind: 'text', path: relativePath, description })
    return filePath
  }

  async function appendJsonl(relativePath, value, description = '') {
    const filePath = path.join(sessionRoot, relativePath)
    await mkdir(path.dirname(filePath), { recursive: true })
    await appendFile(filePath, `${JSON.stringify(value)}\n`, 'utf8')
    upsertArtifact({ kind: 'jsonl', path: relativePath, description })
    return filePath
  }

  async function readJson(relativePath) {
    const filePath = path.join(sessionRoot, relativePath)
    try {
      return JSON.parse(await readFile(filePath, 'utf8'))
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  }

  async function readText(relativePath) {
    const filePath = path.join(sessionRoot, relativePath)
    try {
      return await readFile(filePath, 'utf8')
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  }

  async function writeGlobalJson(relativePath, value) {
    const filePath = path.join(resolvedArtifactsRoot, relativePath)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    return filePath
  }

  async function readGlobalJson(relativePath) {
    const filePath = path.join(resolvedArtifactsRoot, relativePath)
    try {
      return JSON.parse(await readFile(filePath, 'utf8'))
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  }

  await refreshArtifacts()

  return {
    artifactsRoot: resolvedArtifactsRoot,
    sessionId,
    sessionRoot,
    dirs,
    writeJson,
    writeJsonBatchAtomic,
    writeText,
    appendJsonl,
    readJson,
    readText,
    writeGlobalJson,
    readGlobalJson,
    listRelativeFiles,
    refreshArtifacts,
    listArtifacts() {
      return [...artifacts]
    },
  }
}
