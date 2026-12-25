import { SKIPPED_INSTALL_FILENAMES } from './constants'
import { getManifestIndexByModId } from './manifest'
import type { ManifestIndex, ModRecord, ModState, ModSummary } from './types'

export function shouldSkipInstallFile(relativePath: string) {
  const fileName = String(relativePath || '').split('/').pop()?.toLowerCase() || ''
  return SKIPPED_INSTALL_FILENAMES.has(fileName)
}

export function listModRecords(state: ModState): ModRecord[] {
  return Object.values(state.mods || {})
}

export function toSummary(modRecord: ModRecord, conflicts: string[]): ModSummary {
  const installed = Boolean(modRecord.installed)
  return {
    id: modRecord.id,
    name: modRecord.name,
    gameId: modRecord.gameId,
    gameName: modRecord.gameName,
    sourceType: modRecord.sourceType,
    importedAt: modRecord.importedAt,
    installed,
    installedAt: modRecord.installedAt || null,
    fileCount: Number(modRecord.fileCount || 0),
    conflictCount: conflicts.length,
    conflicts,
    libraryPath: modRecord.libraryPath,
    folderName: modRecord.folderName,
    platformModId: modRecord.platformModId || null,
    platformVersionId: modRecord.platformVersionId || null,
    modNumber: modRecord.modNumber || null,
    versionString: modRecord.versionString || null,
    enabled: installed ? modRecord.enabled !== false : false,
  }
}

export async function computeConflictPaths(
  state: ModState,
  modRecord: ModRecord,
  cache: Map<string, ManifestIndex>,
) {
  const indexedManifest = await getManifestIndexByModId(state, modRecord.id, cache)
  const conflicts: string[] = []

  for (const file of indexedManifest.manifest.files || []) {
    if (shouldSkipInstallFile(file.relativePath)) continue
    const key = String(file.relativePath || '').toLowerCase()
    const record = state.files[key]
    if (!record || !Array.isArray(record.owners) || record.owners.length === 0) continue
    const otherOwners = record.owners.filter((id) => id !== modRecord.id)
    if (otherOwners.length === 0) continue
    const topOwnerId = otherOwners[otherOwners.length - 1]
    const topManifest = await getManifestIndexByModId(state, topOwnerId, cache)
    const topFile = topManifest.filesByKey.get(key)
    if (!topFile || topFile.sha256 !== file.sha256) conflicts.push(file.relativePath)
  }

  return conflicts.sort((a, b) => a.localeCompare(b))
}
