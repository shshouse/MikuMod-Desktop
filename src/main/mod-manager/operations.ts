import { XXMI_GAME_NAME, XXMI_MOD_NUMBER, resolveMiNameByGameName } from '@shared/xxmi'
import { installOverlayMod, uninstallOverlayMod } from './game-files-tx'
import { importDownloadedArchive, importExternalMod } from './import-mod'
import { getGameDirs, loadState, saveState, withStateLock } from './state'
import { computeConflictPaths, listModRecords, toSummary } from './summary'
import type { DeleteInput, InstallInput, ListInput, ManifestIndex, ModSummary, UninstallInput } from './types'
import { assertSubpathInside, removePath } from './utils'
import { installToMiMods, toggleManagedModEnabled, uninstallFromMiMods } from './xxmi-mods'

export { importDownloadedArchive, importExternalMod, toggleManagedModEnabled }

export async function listManagedMods(
  app: Electron.App,
  input: ListInput,
  modsRootDir: string,
  backupsRootDir?: string,
) {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)
  const state = await loadState(dirs, input.gameId, input.gameName)
  const cache = new Map<string, ManifestIndex>()
  const summaries: ModSummary[] = []

  for (const modRecord of listModRecords(state)) {
    try {
      const conflicts = await computeConflictPaths(state, modRecord, cache)
      summaries.push(toSummary(modRecord, conflicts))
    } catch {
      summaries.push(toSummary(modRecord, []))
    }
  }

  return summaries.sort((a, b) => {
    if (a.installed !== b.installed) return a.installed ? -1 : 1
    return b.importedAt.localeCompare(a.importedAt)
  })
}

export async function installManagedMod(
  app: Electron.App,
  input: InstallInput,
  modsRootDir: string,
  backupsRootDir?: string,
) {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, input.gameName)
    const modRecord = state.mods[input.modId]

    if (!modRecord) return { ok: false, error: '模组不存在', conflicts: [], installedPaths: 0 }

    const miName = resolveMiNameByGameName(input.gameName)
    if (miName) {
      const result = await installToMiMods(app, modRecord, miName, state, dirs)
      if (!result.ok) return { ok: false, error: result.error, conflicts: [], installedPaths: 0 }
      return { ok: true, conflicts: [], installedPaths: 1, mod: result.mod }
    }

    return installOverlayMod(input, modRecord, state, dirs)
  })
}

export async function uninstallManagedMod(
  app: Electron.App,
  input: UninstallInput,
  modsRootDir: string,
  backupsRootDir?: string,
) {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, input.gameName)
    const modRecord = state.mods[input.modId]

    if (!modRecord) return { ok: false, error: '模组不存在', restoredPaths: 0 }

    const miName = resolveMiNameByGameName(input.gameName)
    if (miName) {
      const result = await uninstallFromMiMods(app, miName, modRecord, state, dirs)
      if (!result.ok) return { ok: false, error: result.error, restoredPaths: 0 }
      return { ok: true, restoredPaths: 1, mod: result.mod }
    }

    return uninstallOverlayMod(input, modRecord, state, dirs)
  })
}

export async function deleteManagedMod(
  app: Electron.App,
  input: DeleteInput,
  modsRootDir: string,
  backupsRootDir?: string,
): Promise<{ ok: boolean; error?: string }> {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, input.gameName)
    const modRecord = state.mods[input.modId]

    if (!modRecord) return { ok: false, error: '模组不存在' }
    if (modRecord.installed) return { ok: false, error: '请先卸载后再删除' }

    for (const key of Object.keys(state.files)) {
      const record = state.files[key]
      if (record && Array.isArray(record.owners)) {
        record.owners = record.owners.filter((id) => id !== input.modId)
        if (record.owners.length === 0) delete state.files[key]
      }
    }

    const isXxmiMod = String(modRecord.modNumber) === XXMI_MOD_NUMBER || input.gameName === XXMI_GAME_NAME
    assertSubpathInside(dirs.gameDir, modRecord.libraryPath, '模组库目录', { allowEqual: isXxmiMod })
    await removePath(modRecord.libraryPath)

    delete state.mods[input.modId]
    await saveState(dirs, state)

    return { ok: true }
  })
}
