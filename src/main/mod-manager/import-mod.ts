import path from 'path'
import fsPromises from 'fs/promises'
import { XXMI_GAME_NAME, XXMI_MOD_NUMBER } from '@shared/xxmi'
import { importXxmiPackage } from '../launcher/xxmi-launcher'
import { buildManifest, writeManifest } from './manifest'
import { getGameDirs, loadState, saveState, withStateLock } from './state'
import { computeConflictPaths, listModRecords, toSummary } from './summary'
import type { ImportInput, ManifestIndex, ModRecord, ModSummary } from './types'
import {
  assertSubpathInside,
  copyDirectoryContents,
  copyFileSafe,
  createId,
  ensureDir,
  extractArchive,
  listFilesRecursive,
  pathExists,
  removeFileIfExists,
  removePath,
  resolveContentRoot,
  resolveDownloadedContentRoot,
  sanitizeSegment,
} from './utils'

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

export async function importExternalMod(
  app: Electron.App,
  input: ImportInput,
  modsRootDir: string,
  backupsRootDir?: string,
): Promise<ModSummary> {
  const isXxmiPackage = String(input.modNumber) === XXMI_MOD_NUMBER
  const effectiveGameName = isXxmiPackage ? XXMI_GAME_NAME : input.gameName
  const dirs = getGameDirs(app, effectiveGameName, modsRootDir, backupsRootDir)

  return withStateLock(dirs, async () => {
    const state = await loadState(dirs, input.gameId, effectiveGameName)
    const isArchive = input.sourceType === 'archive' || input.sourceType === 'download'

    if (!(await pathExists(input.sourcePath))) throw new Error('导入源不存在')

    const existingForPlatform =
      input.sourceType === 'download' && input.platformModId
        ? listModRecords(state).find((m) => m.sourceType === 'download' && m.platformModId === input.platformModId)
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
        const contentRoot =
          input.sourceType === 'download'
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
          const safeModNumber = sanitizeSegment(String(input.modNumber))
          const versionFolder = resolveVersionFolder(input.versionString)
          const modFolder = path.join(safeModNumber, versionFolder)
          modDir = path.join(dirs.gameDir, modFolder)
          assertSubpathInside(dirs.gameDir, modDir, '模组存储目录')
          await ensureDir(modDir)
        } else {
          const preferredName = resolveImportName(input)
          const folderName = await ensureUniqueFolder(dirs.gameDir, preferredName)
          modDir = path.join(dirs.gameDir, folderName)
          assertSubpathInside(dirs.gameDir, modDir, '模组存储目录')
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
        } else {
          throw renameErr
        }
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

export async function importDownloadedArchive(
  app: Electron.App,
  input: any,
  modsRootDir: string,
  backupsRootDir?: string,
) {
  return importExternalMod(
    app,
    {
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
    },
    modsRootDir,
    backupsRootDir,
  )
}
