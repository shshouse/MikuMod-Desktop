import path from 'path'
import fs from 'fs'
import fsPromises from 'fs/promises'
import { SKIPPED_INSTALL_FILENAMES } from './constants'
import {
  sanitizeSegment, createId, createStableHash,
  pathExists, ensureDir, removePath, removeFileIfExists,
  copyFileSafe, copyDirectoryContents, listFilesRecursive,
  hashFile, extractArchive, resolveContentRoot, resolveDownloadedContentRoot,
  deepClone,
} from './utils'
import { getGameDirs, loadState, saveState, withStateLock } from './state'
import { buildManifest, writeManifest, getManifestIndexByModId } from './manifest'
import {
  resolveMiNameByGameName,
  getMiModsDirFromFrameworksRoot,
  getMiDirFromFrameworksRoot,
  type XxmiRuntimeName,
} from '../launcher/launcher-types'
import { importXxmiPackage, resolveFrameworksRootDir } from '../launcher/xxmi-launcher'
import type {
  ModRecord,
  ModState,
  ModSummary,
  ManifestIndex,
  ImportInput,
  InstallInput,
  UninstallInput,
  ToggleEnabledInput,
  DeleteInput,
  ListInput,
  GameDirs,
} from './types'

const XXMI_DISABLED_PREFIX = 'DISABLED_'

// --- 冲突检测 ---

function shouldSkipInstallFile(relativePath: string) {
  const fileName = String(relativePath || '').split('/').pop()?.toLowerCase() || ''
  return SKIPPED_INSTALL_FILENAMES.has(fileName)
}

function listModRecords(state: ModState): ModRecord[] {
  return Object.values(state.mods || {})
}

function toSummary(modRecord: ModRecord, conflicts: string[]): ModSummary {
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

async function computeConflictPaths(state: ModState, modRecord: ModRecord, cache: Map<string, ManifestIndex>) {
  const indexedManifest = await getManifestIndexByModId(state, modRecord.id, cache)
  const conflicts: string[] = []

  for (const file of indexedManifest.manifest.files || []) {
    if (shouldSkipInstallFile(file.relativePath)) continue
    const key = String(file.relativePath || '').toLowerCase()
    const record = state.files[key]
    if (!record || !Array.isArray(record.owners) || record.owners.length === 0) continue
    const otherOwners = record.owners.filter(id => id !== modRecord.id)
    if (otherOwners.length === 0) continue
    const topOwnerId = otherOwners[otherOwners.length - 1]
    const topManifest = await getManifestIndexByModId(state, topOwnerId, cache)
    const topFile = topManifest.filesByKey.get(key)
    if (!topFile || topFile.sha256 !== file.sha256) conflicts.push(file.relativePath)
  }

  return conflicts.sort((a, b) => a.localeCompare(b))
}

// --- 路径安全 ---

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
  const installedMods = Object.values(state.mods || {}).filter(m => m.installed && m.lastGamePath)
  const mismatch = installedMods.find(m => path.resolve(m.lastGamePath!) !== normalized)
  if (mismatch) {
    throw new Error('检测到当前游戏目录与已记录的安装目录不一致。为避免错误恢复文件，请先切回原目录后再安装或卸载。')
  }
}

async function ensureUniqueFolder(gameDir: string, preferredName: string) {
  const baseName = sanitizeSegment(preferredName)
  let candidate = baseName
  let counter = 2
  while (await pathExists(path.join(gameDir, candidate))) {
    candidate = `${baseName}-${counter}`
    counter += 1
  }
  return candidate
}

// --- 文件校验与事务快照回滚 ---

interface DiskSnapshotEntry {
  targetPath: string
  existed: boolean
  snapshotPath: string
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

async function ensureRecordMatchesActiveFile(record: any, state: ModState, cache: Map<string, ManifestIndex>, gamePath: string) {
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

// --- 导入 ---

function resolveImportName(input: ImportInput) {
  if (input.modName && String(input.modName).trim()) return String(input.modName).trim()
  const baseName = path.basename(input.sourcePath)
  const ext = path.extname(baseName)
  return ext ? baseName.slice(0, -ext.length) : baseName
}

function resolveVersionFolder(versionString?: string): string {
  const v = sanitizeSegment(versionString)
  return v && v !== 'Unknown' ? v : 'unknown'
}

function resolveArchiveFileName(input: ImportInput): string | null {
  if (input.archiveFileName) return sanitizeSegment(input.archiveFileName)
  if (input.sourcePath) {
    const base = path.basename(input.sourcePath)
    if (base) return sanitizeSegment(base)
  }
  return null
}

export async function importExternalMod(app: Electron.App, input: ImportInput, modsRootDir: string, backupsRootDir?: string): Promise<ModSummary> {
  const isXxmiPackage = String(input.modNumber) === '9'
  const effectiveGameName = isXxmiPackage ? 'XXMI' : input.gameName
  const dirs = getGameDirs(app, effectiveGameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, effectiveGameName)
    const isArchive = input.sourceType === 'archive' || input.sourceType === 'download'

    if (!(await pathExists(input.sourcePath))) throw new Error('导入源不存在')

    const existingForPlatform = (input.sourceType === 'download' && input.platformModId)
      ? listModRecords(state).find(m => m.sourceType === 'download' && m.platformModId === input.platformModId)
      : null

    if (existingForPlatform && input.platformVersionId && existingForPlatform.platformVersionId === input.platformVersionId) {
      const cache = new Map<string, ManifestIndex>()
      const conflicts = await computeConflictPaths(state, existingForPlatform, cache)
      return toSummary(existingForPlatform, conflicts)
    }

    if (existingForPlatform && existingForPlatform.installed) throw new Error('请先卸载当前版本后再升级')

    const tempRoot = path.join(dirs.tempDir, createId('import'))
    const tempSourceDir = path.join(tempRoot, 'source')
    const tempExtractDir = path.join(tempRoot, 'extract')

    try {
      await ensureDir(tempRoot)

      if (isArchive) {
        await extractArchive(input.sourcePath, tempExtractDir)
        const contentRoot = input.sourceType === 'download'
          ? await resolveDownloadedContentRoot(tempExtractDir, input)
          : await resolveContentRoot(tempExtractDir)
        await copyDirectoryContents(contentRoot, tempSourceDir)
      } else {
        await copyDirectoryContents(input.sourcePath, tempSourceDir)
      }

      const importedFiles = await listFilesRecursive(tempSourceDir)
      if (importedFiles.length === 0) throw new Error('导入源中未找到可安装文件')

      let modRecord: ModRecord
      let modDir: string
      let sourceDir: string

      if (existingForPlatform) {
        modRecord = existingForPlatform
        modDir = existingForPlatform.libraryPath
        sourceDir = path.join(modDir, 'source')
        await removePath(sourceDir)
        await removeFileIfExists(path.join(modDir, 'manifest.json')).catch(() => {})
        const entries = await fsPromises.readdir(modDir, { withFileTypes: true }).catch(() => [])
        for (const entry of entries) {
          if (entry.isFile() && (entry.name.startsWith('original.') || entry.name === 'manifest.json')) {
            await removeFileIfExists(path.join(modDir, entry.name))
          }
        }
      } else if (isXxmiPackage) {
        modDir = dirs.gameDir
        await ensureDir(modDir)
        sourceDir = path.join(modDir, 'source')
        const folderName = path.basename(modDir)
        modRecord = {
          id: createId('mod'),
          name: resolveImportName(input),
          gameId: input.gameId,
          gameName: input.gameName,
          sourceType: input.sourceType,
          importedAt: new Date().toISOString(),
          installed: false,
          installedAt: null,
          fileCount: 0,
          libraryPath: modDir,
          folderName,
          platformModId: input.platformModId || null,
          platformVersionId: input.platformVersionId || null,
          modNumber: input.modNumber || null,
          versionString: input.versionString || null,
          enabled: false,
          lastGamePath: null,
          miTargetDir: null,
        }
      } else {
        const hasFixedPlatformFolder = input.sourceType === 'download' && input.modNumber && input.gameName !== 'USER'
        if (hasFixedPlatformFolder) {
          const versionFolder = resolveVersionFolder(input.versionString)
          const modFolder = path.join(String(input.modNumber), versionFolder)
          modDir = path.join(dirs.gameDir, modFolder)
          await ensureDir(modDir)
        } else {
          const preferredName = resolveImportName(input)
          const folderName = await ensureUniqueFolder(dirs.gameDir, preferredName)
          modDir = path.join(dirs.gameDir, folderName)
          await ensureDir(modDir)
        }
        sourceDir = path.join(modDir, 'source')
        await ensureDir(sourceDir)
        const folderName = hasFixedPlatformFolder ? sanitizeSegment(resolveImportName(input)) : path.basename(modDir)
        modRecord = {
          id: createId('mod'),
          name: resolveImportName(input),
          gameId: input.gameId,
          gameName: input.gameName,
          sourceType: input.sourceType,
          importedAt: new Date().toISOString(),
          installed: false,
          installedAt: null,
          fileCount: 0,
          libraryPath: modDir,
          folderName,
          platformModId: input.platformModId || null,
          platformVersionId: input.platformVersionId || null,
          modNumber: input.modNumber || null,
          versionString: input.versionString || null,
          enabled: false,
          lastGamePath: null,
          miTargetDir: null,
        }
      }

      try {
        await fsPromises.rename(tempSourceDir, sourceDir)
      } catch (renameErr: any) {
        if (renameErr.code === 'EPERM' || renameErr.code === 'EACCES' || renameErr.code === 'EXDEV') {
          await copyDirectoryContents(tempSourceDir, sourceDir)
        } else { throw renameErr }
      }

      if (isArchive) {
        const archiveName = isXxmiPackage
          ? `original${(path.extname(input.sourcePath) || '.zip').toLowerCase()}`
          : resolveArchiveFileName(input)
        if (archiveName) {
          const archivePath = path.join(modDir, archiveName)
          if (path.resolve(input.sourcePath) !== path.resolve(archivePath)) {
            await copyFileSafe(input.sourcePath, archivePath)
          }
          if (isXxmiPackage) {
            const xxmiResult = await importXxmiPackage(app, archivePath)
            if (!xxmiResult.success) {
              throw new Error(`XXMI 框架部署失败: ${xxmiResult.error || '未知错误'}`)
            }
            modRecord.installed = true
            modRecord.installedAt = new Date().toISOString()
            modRecord.enabled = true
            await removePath(sourceDir).catch(() => {})
          }
        }
      }

      if (existingForPlatform) {
        modRecord.name = resolveImportName(input) || modRecord.name
        modRecord.platformVersionId = input.platformVersionId || null
        modRecord.modNumber = input.modNumber || modRecord.modNumber || null
        modRecord.versionString = input.versionString || modRecord.versionString || null
        modRecord.importedAt = new Date().toISOString()
      }

      if (!isXxmiPackage) {
        const manifest = await buildManifest(modRecord)
        modRecord.fileCount = manifest.fileCount
        await writeManifest(modDir, manifest)
      } else {
        modRecord.fileCount = 0
      }

      state.mods[modRecord.id] = modRecord
      await saveState(dirs, state)

      if (isXxmiPackage) {
        return toSummary(modRecord, [])
      }

      const cache = new Map<string, ManifestIndex>()
      const conflicts = await computeConflictPaths(state, modRecord, cache)
      return toSummary(modRecord, conflicts)
    } finally {
      await removePath(tempRoot)
    }
  })
}

export async function importDownloadedArchive(app: Electron.App, input: any, modsRootDir: string, backupsRootDir?: string) {
  return importExternalMod(app, {
    gameId: input.gameId,
    gameName: input.gameName,
    sourcePath: input.sourcePath,
    sourceType: 'download',
    modName: input.modName,
    platformModId: input.platformModId,
    platformVersionId: input.platformVersionId,
    modNumber: input.modNumber,
    archiveFileName: input.archiveFileName,
    versionString: input.versionString,
  }, modsRootDir, backupsRootDir)
}

// --- 列表 ---

export async function listManagedMods(app: Electron.App, input: ListInput, modsRootDir: string, backupsRootDir?: string) {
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

// --- 二游 XXMI 安装 / 卸载 / 启停 ---

async function findAvailableMiFolderName(modsDir: string, baseFolderName: string, disabled: boolean): Promise<string> {
  const cleanBase = baseFolderName.startsWith(XXMI_DISABLED_PREFIX)
    ? baseFolderName.slice(XXMI_DISABLED_PREFIX.length) || 'Mod'
    : baseFolderName || 'Mod'
  const formatCandidate = (suffix?: number) => {
    const core = suffix ? `${cleanBase}_${suffix}` : cleanBase
    return disabled ? `${XXMI_DISABLED_PREFIX}${core}` : core
  }
  const siblingOccupied = async (suffix?: number) => {
    const core = suffix ? `${cleanBase}_${suffix}` : cleanBase
    return (await pathExists(path.join(modsDir, core))) ||
      (await pathExists(path.join(modsDir, `${XXMI_DISABLED_PREFIX}${core}`)))
  }
  if (!(await siblingOccupied())) {
    return formatCandidate()
  }
  let counter = 1
  while (await siblingOccupied(counter)) {
    counter += 1
  }
  return formatCandidate(counter)
}

async function installToMiMods(
  app: Electron.App,
  modRecord: ModRecord,
  miName: XxmiRuntimeName,
  state: ModState,
  dirs: GameDirs,
): Promise<{ ok: boolean; error?: string; mod?: ModSummary }> {
  const frameworksRoot = resolveFrameworksRootDir(app)
  const miDir = getMiDirFromFrameworksRoot(frameworksRoot, miName)
  const hasDll = fs.existsSync(path.join(miDir, 'd3d11.dll'))
  const hasCore = fs.existsSync(path.join(miDir, 'Core', miName))
  if (!hasDll && !hasCore) {
    return { ok: false, error: `XXMI ${miName} 未安装，请先导入 XXMI 便携包` }
  }

  const modsDir = getMiModsDirFromFrameworksRoot(frameworksRoot, miName)
  await ensureDir(modsDir)

  if (modRecord.miTargetDir) {
    await removePath(modRecord.miTargetDir).catch(() => {})
  }

  const targetName = await findAvailableMiFolderName(modsDir, modRecord.folderName, false)
  const targetDir = path.join(modsDir, targetName)

  await copyDirectoryContents(path.join(modRecord.libraryPath, 'source'), targetDir)

  modRecord.installed = true
  modRecord.enabled = true
  modRecord.installedAt = new Date().toISOString()
  modRecord.miTargetDir = targetDir
  state.mods[modRecord.id] = modRecord
  await saveState(dirs, state)

  return { ok: true, mod: toSummary(modRecord, []) }
}

async function uninstallFromMiMods(
  modRecord: ModRecord,
  state: ModState,
  dirs: GameDirs,
): Promise<{ ok: boolean; error?: string; mod?: ModSummary }> {
  if (modRecord.miTargetDir) {
    try {
      await removePath(modRecord.miTargetDir)
    } catch (error: any) {
      return {
        ok: false,
        error: `删除 MI 目录失败，模组仍标记为已安装：${error?.message ?? '未知错误'}`,
      }
    }
  }
  modRecord.installed = false
  modRecord.enabled = false
  modRecord.installedAt = null
  modRecord.miTargetDir = null
  state.mods[modRecord.id] = modRecord
  await saveState(dirs, state)

  return { ok: true, mod: toSummary(modRecord, []) }
}

export async function toggleManagedModEnabled(
  app: Electron.App,
  input: ToggleEnabledInput,
  modsRootDir: string,
  backupsRootDir?: string,
): Promise<{ ok: boolean; error?: string; mod?: ModSummary }> {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, input.gameName)
    const modRecord = state.mods[input.modId]
    if (!modRecord) return { ok: false, error: '模组不存在' }
    if (!modRecord.installed) return { ok: false, error: '模组尚未安装' }

    const miName = resolveMiNameByGameName(input.gameName)
    if (!miName) {
      return { ok: false, error: '当前游戏使用覆盖式安装，请直接使用安装/卸载切换' }
    }

    const currentEnabled = modRecord.enabled !== false
    if (currentEnabled === input.enabled) {
      return { ok: true, mod: toSummary(modRecord, []) }
    }

    const currentDir = modRecord.miTargetDir
    if (!currentDir || !(await pathExists(currentDir))) {
      return { ok: false, error: '未找到已安装的 XXMI 模组目录，请重新安装该模组' }
    }

    const parentDir = path.dirname(currentDir)
    const currentBase = path.basename(currentDir)
    const strippedBase = currentBase.startsWith(XXMI_DISABLED_PREFIX)
      ? currentBase.slice(XXMI_DISABLED_PREFIX.length) || modRecord.folderName
      : currentBase

    const desiredName = input.enabled ? strippedBase : `${XXMI_DISABLED_PREFIX}${strippedBase}`
    let nextDir = path.join(parentDir, desiredName)
    if (path.resolve(nextDir) !== path.resolve(currentDir) && (await pathExists(nextDir))) {
      const uniqueName = await findAvailableMiFolderName(parentDir, strippedBase, !input.enabled)
      nextDir = path.join(parentDir, uniqueName)
    }

    await fsPromises.rename(currentDir, nextDir)
    modRecord.miTargetDir = nextDir
    modRecord.enabled = input.enabled
    state.mods[modRecord.id] = modRecord
    await saveState(dirs, state)

    return { ok: true, mod: toSummary(modRecord, []) }
  })
}

// --- 通用与分流安装 ---

export async function installManagedMod(app: Electron.App, input: InstallInput, modsRootDir: string, backupsRootDir?: string) {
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

    assertManagedGamePath(state, input.gamePath)

    const manifestIndex = await getManifestIndexByModId(state, input.modId, new Map())
    if (!manifestIndex.manifest.files?.length) return { ok: false, error: '模组文件清单为空', conflicts: [], installedPaths: 0 }

    const cache = new Map<string, ManifestIndex>([[input.modId, manifestIndex]])
    const stagedRecords: [string, any][] = []
    const stagedWrites: { sourcePath: string; targetPath: string; backupNeeded?: { targetPath: string; backupPath: string } }[] = []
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
  })
}

// --- 卸载 ---

export async function uninstallManagedMod(app: Electron.App, input: UninstallInput, modsRootDir: string, backupsRootDir?: string) {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, input.gameName)
    const modRecord = state.mods[input.modId]

    if (!modRecord) return { ok: false, error: '模组不存在', restoredPaths: 0 }

    const miName = resolveMiNameByGameName(input.gameName)
    if (miName) {
      const result = await uninstallFromMiMods(modRecord, state, dirs)
      if (!result.ok) return { ok: false, error: result.error, restoredPaths: 0 }
      return { ok: true, restoredPaths: 1, mod: result.mod }
    }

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
        // 强制卸载且无其他模组共同持有：保留游戏更新后的新原文件，不拿旧备份倒退覆盖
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
  })
}

// --- 删除 ---

export async function deleteManagedMod(app: Electron.App, input: DeleteInput, modsRootDir: string, backupsRootDir?: string): Promise<{ ok: boolean; error?: string }> {
  const dirs = getGameDirs(app, input.gameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, input.gameName)
    const modRecord = state.mods[input.modId]

    if (!modRecord) return { ok: false, error: '模组不存在' }
    if (modRecord.installed) return { ok: false, error: '请先卸载后再删除' }

    for (const key of Object.keys(state.files)) {
      const record = state.files[key]
      if (record && Array.isArray(record.owners)) {
        record.owners = record.owners.filter(id => id !== input.modId)
        if (record.owners.length === 0) delete state.files[key]
      }
    }

    await removePath(modRecord.libraryPath)

    delete state.mods[input.modId]
    await saveState(dirs, state)

    return { ok: true }
  })
}
