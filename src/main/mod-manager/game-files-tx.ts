import path from 'path'
import { getManifestIndexByModId } from './manifest'
import { saveState } from './state'
import { computeConflictPaths, shouldSkipInstallFile, toSummary } from './summary'
import type { GameDirs, InstallInput, ManifestIndex, ModRecord, ModState, UninstallInput } from './types'
import {
  copyFileSafe,
  createId,
  createStableHash,
  deepClone,
  ensureDir,
  hashFile,
  pathExists,
  removeFileIfExists,
  removePath,
} from './utils'

interface DiskSnapshotEntry {
  targetPath: string
  existed: boolean
  snapshotPath: string
}

function resolveGamePathTarget(gamePath: string, relativePath: string) {
  const absoluteGamePath = path.resolve(gamePath)
  const targetPath = path.resolve(absoluteGamePath, ...relativePath.split('/'))
  if (targetPath !== absoluteGamePath && !targetPath.startsWith(`${absoluteGamePath}${path.sep}`)) {
    throw new Error(`非法目标路径: ${relativePath}`)
  }
  return targetPath
}

function assertManagedGamePath(state: ModState, gamePath: string) {
  const normalized = path.resolve(gamePath)
  const installedMods = Object.values(state.mods || {}).filter((m) => m.installed && m.lastGamePath)
  const mismatch = installedMods.find((m) => path.resolve(m.lastGamePath!) !== normalized)
  if (mismatch) {
    throw new Error('检测到当前游戏目录与已记录的安装目录不一致。为避免错误恢复文件，请先切回原目录后再安装或卸载。')
  }
}

async function createTargetSnapshot(txDir: string, index: number, targetPath: string): Promise<DiskSnapshotEntry> {
  const existed = await pathExists(targetPath)
  const snapshotPath = path.join(txDir, `snap-${index}`)
  if (existed) {
    await copyFileSafe(targetPath, snapshotPath)
  }
  return { targetPath, existed, snapshotPath }
}

async function rollbackSnapshots(applied: DiskSnapshotEntry[]) {
  for (let i = applied.length - 1; i >= 0; i -= 1) {
    const entry = applied[i]
    try {
      if (entry.existed) {
        await copyFileSafe(entry.snapshotPath, entry.targetPath)
      } else {
        await removeFileIfExists(entry.targetPath)
      }
    } catch (rollbackErr) {
      console.error('Failed to rollback file during mod transaction:', entry.targetPath, rollbackErr)
    }
  }
}

async function checkActiveFileMatch(
  record: any,
  state: ModState,
  cache: Map<string, ManifestIndex>,
  gamePath: string,
): Promise<{ matched: true } | { matched: false; reason: string }> {
  if (!record || !Array.isArray(record.owners) || record.owners.length === 0) return { matched: true }
  const activeModId = record.owners[record.owners.length - 1]
  const manifestIndex = await getManifestIndexByModId(state, activeModId, cache)
  const expectedFile = manifestIndex.filesByKey.get(String(record.relativePath || '').toLowerCase())
  if (!expectedFile) return { matched: true }
  const targetPath = resolveGamePathTarget(gamePath, record.relativePath)
  if (!(await pathExists(targetPath))) {
    return { matched: false, reason: `检测到游戏文件已丢失: ${record.relativePath}` }
  }
  const currentHash = await hashFile(targetPath)
  if (currentHash !== expectedFile.sha256) {
    return { matched: false, reason: `检测到游戏文件已被外部修改: ${record.relativePath}` }
  }
  return { matched: true }
}

async function ensureRecordMatchesActiveFile(
  record: any,
  state: ModState,
  cache: Map<string, ManifestIndex>,
  gamePath: string,
) {
  const check = await checkActiveFileMatch(record, state, cache, gamePath)
  if (!check.matched) throw new Error(check.reason)
}

function resolveRestoreSource(
  record: any,
  state: ModState,
  dirs: GameDirs,
): { action: 'copy'; sourcePath: string } | { action: 'delete' } | { action: 'noop' } {
  if (Array.isArray(record.owners) && record.owners.length > 0) {
    const activeModId = record.owners[record.owners.length - 1]
    const activeMod = state.mods[activeModId]
    if (!activeMod) throw new Error(`缺少模组记录: ${activeModId}`)
    const sourcePath = path.join(activeMod.libraryPath, 'source', ...record.relativePath.split('/'))
    return { action: 'copy', sourcePath }
  }
  if (record.original?.type === 'file' && record.original.backupRelativePath) {
    const backupPath = path.join(dirs.backupsDir, record.original.backupRelativePath)
    return { action: 'copy', sourcePath: backupPath }
  }
  if (record.original?.type === 'absent') {
    return { action: 'delete' }
  }
  return { action: 'noop' }
}

export async function installOverlayMod(
  input: InstallInput,
  modRecord: ModRecord,
  state: ModState,
  dirs: GameDirs,
) {
  assertManagedGamePath(state, input.gamePath)

  const manifestIndex = await getManifestIndexByModId(state, input.modId, new Map())
  if (!manifestIndex.manifest.files?.length) {
    return { ok: false, error: '模组文件清单为空', conflicts: [], installedPaths: 0 }
  }

  const cache = new Map<string, ManifestIndex>([[input.modId, manifestIndex]])
  const stagedRecords: [string, any][] = []
  const stagedWrites: {
    sourcePath: string
    targetPath: string
    backupNeeded?: { targetPath: string; backupPath: string }
  }[] = []
  const conflicts: string[] = []

  for (const file of manifestIndex.manifest.files) {
    if (shouldSkipInstallFile(file.relativePath)) continue
    const key = String(file.relativePath || '').toLowerCase()
    const targetPath = resolveGamePathTarget(input.gamePath, file.relativePath)
    const sourcePath = path.join(modRecord.libraryPath, 'source', ...file.relativePath.split('/'))
    if (!(await pathExists(sourcePath))) {
      return { ok: false, error: `模组库源文件缺失: ${file.relativePath}`, conflicts: [], installedPaths: 0 }
    }

    const currentRecord = state.files[key]
      ? deepClone(state.files[key])
      : { relativePath: file.relativePath, owners: [], original: null }

    let backupNeeded: { targetPath: string; backupPath: string } | undefined
    if (currentRecord.owners.length > 0) {
      await ensureRecordMatchesActiveFile(currentRecord, state, cache, input.gamePath)
      const previousOwnerId = currentRecord.owners[currentRecord.owners.length - 1]
      if (previousOwnerId !== input.modId) {
        const previousManifest = await getManifestIndexByModId(state, previousOwnerId, cache)
        const previousFile = previousManifest.filesByKey.get(key)
        if (!previousFile || previousFile.sha256 !== file.sha256) conflicts.push(file.relativePath)
      }
    } else {
      const targetExists = await pathExists(targetPath)
      if (targetExists) {
        const backupRelativePath = `${createStableHash(file.relativePath)}${path.extname(file.relativePath)}`
        const backupPath = path.join(dirs.backupsDir, backupRelativePath)
        if (!(await pathExists(backupPath))) {
          backupNeeded = { targetPath, backupPath }
        }
        currentRecord.original = { type: 'file', backupRelativePath }
      } else {
        currentRecord.original = { type: 'absent' }
      }
    }

    currentRecord.owners = currentRecord.owners.filter((id: string) => id !== input.modId)
    currentRecord.owners.push(input.modId)
    stagedRecords.push([key, currentRecord])
    stagedWrites.push({ sourcePath, targetPath, backupNeeded })
  }

  const txDir = path.join(dirs.tempDir, createId('install-tx'))
  const appliedSnapshots: DiskSnapshotEntry[] = []
  try {
    await ensureDir(txDir)
    for (const item of stagedWrites) {
      if (item.backupNeeded && !(await pathExists(item.backupNeeded.backupPath))) {
        await copyFileSafe(item.backupNeeded.targetPath, item.backupNeeded.backupPath)
      }
    }
    for (let i = 0; i < stagedWrites.length; i += 1) {
      const item = stagedWrites[i]
      const snap = await createTargetSnapshot(txDir, i, item.targetPath)
      await copyFileSafe(item.sourcePath, item.targetPath)
      appliedSnapshots.push(snap)
    }
  } catch (writeErr: any) {
    await rollbackSnapshots(appliedSnapshots)
    return {
      ok: false,
      error: `安装中途失败，已自动回滚游戏目录：${writeErr?.message || '文件写入失败'}`,
      conflicts: [],
      installedPaths: 0,
    }
  } finally {
    await removePath(txDir).catch(() => {})
  }

  for (const [key, record] of stagedRecords) state.files[key] = record

  modRecord.installed = true
  modRecord.enabled = true
  modRecord.installedAt = new Date().toISOString()
  modRecord.lastGamePath = input.gamePath
  state.mods[input.modId] = modRecord
  await saveState(dirs, state)

  return {
    ok: true,
    conflicts: conflicts.sort((a, b) => a.localeCompare(b)),
    installedPaths: stagedWrites.length,
    mod: toSummary(modRecord, conflicts),
  }
}

export async function uninstallOverlayMod(
  input: UninstallInput,
  modRecord: ModRecord,
  state: ModState,
  dirs: GameDirs,
) {
  assertManagedGamePath(state, input.gamePath)

  const manifestIndex = await getManifestIndexByModId(state, input.modId, new Map())
  if (!manifestIndex.manifest.files?.length) {
    modRecord.installed = false
    modRecord.enabled = false
    modRecord.installedAt = null
    state.mods[input.modId] = modRecord
    await saveState(dirs, state)
    return { ok: true, restoredPaths: 0, mod: toSummary(modRecord, []) }
  }

  const cache = new Map<string, ManifestIndex>([[input.modId, manifestIndex]])
  const stagedPlan: {
    key: string
    record: any
    targetPath: string
    restoreAction: { action: 'copy'; sourcePath: string } | { action: 'delete' } | { action: 'noop' }
  }[] = []

  for (const file of manifestIndex.manifest.files) {
    const key = String(file.relativePath || '').toLowerCase()
    const record = state.files[key]
    if (!record) continue

    const matchCheck = await checkActiveFileMatch(record, state, cache, input.gamePath)
    if (!matchCheck.matched && !input.force) {
      throw new Error(matchCheck.reason)
    }

    const nextRecord = deepClone(record)
    nextRecord.owners = Array.isArray(nextRecord.owners)
      ? nextRecord.owners.filter((id: string) => id !== input.modId)
      : []

    const targetPath = resolveGamePathTarget(input.gamePath, nextRecord.relativePath)
    let restoreAction: { action: 'copy'; sourcePath: string } | { action: 'delete' } | { action: 'noop' }

    if (!matchCheck.matched && input.force && nextRecord.owners.length === 0) {
      // 游戏补丁已覆盖该文件且无其他模组共同持有，保留游戏新文件不回退旧备份
      restoreAction = { action: 'noop' }
    } else {
      restoreAction = resolveRestoreSource(nextRecord, state, dirs)
      if (restoreAction.action === 'copy' && !(await pathExists(restoreAction.sourcePath))) {
        if (input.force) {
          restoreAction = { action: 'noop' }
        } else {
          throw new Error(`恢复源文件缺失: ${nextRecord.relativePath}`)
        }
      }
    }

    stagedPlan.push({ key, record: nextRecord, targetPath, restoreAction })
  }

  const txDir = path.join(dirs.tempDir, createId('uninstall-tx'))
  const appliedSnapshots: DiskSnapshotEntry[] = []
  let restoredPaths = 0
  try {
    await ensureDir(txDir)
    for (let i = 0; i < stagedPlan.length; i += 1) {
      const item = stagedPlan[i]
      if (item.restoreAction.action === 'noop') continue
      const snap = await createTargetSnapshot(txDir, i, item.targetPath)
      if (item.restoreAction.action === 'copy') {
        await copyFileSafe(item.restoreAction.sourcePath, item.targetPath)
      } else if (item.restoreAction.action === 'delete') {
        await removeFileIfExists(item.targetPath)
      }
      appliedSnapshots.push(snap)
      restoredPaths += 1
    }
  } catch (restoreErr: any) {
    await rollbackSnapshots(appliedSnapshots)
    return {
      ok: false,
      error: `卸载中途失败，已自动回滚游戏目录：${restoreErr?.message || '文件恢复失败'}`,
      restoredPaths: 0,
    }
  } finally {
    await removePath(txDir).catch(() => {})
  }

  for (const item of stagedPlan) {
    if (item.record.owners.length === 0) delete state.files[item.key]
    else state.files[item.key] = item.record
  }

  modRecord.installed = false
  modRecord.enabled = false
  modRecord.installedAt = null
  modRecord.lastGamePath = input.gamePath
  state.mods[input.modId] = modRecord
  await saveState(dirs, state)

  const finalConflicts = await computeConflictPaths(state, modRecord, cache).catch(() => [] as string[])
  return { ok: true, restoredPaths, mod: toSummary(modRecord, finalConflicts) }
}
