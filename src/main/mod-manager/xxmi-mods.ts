import path from 'path'
import fs from 'fs'
import fsPromises from 'fs/promises'
import {
  getMiDirFromFrameworksRoot,
  getMiModsDirFromFrameworksRoot,
  resolveMiNameByGameName,
  type XxmiRuntimeName,
} from '../launcher/launcher-types'
import { resolveFrameworksRootDir } from '../launcher/xxmi-launcher'
import { getGameDirs, loadState, saveState, withStateLock } from './state'
import { toSummary } from './summary'
import type { GameDirs, ModRecord, ModState, ModSummary, ToggleEnabledInput } from './types'
import { assertSubpathInside, copyDirectoryContents, ensureDir, pathExists, removePath } from './utils'

const XXMI_DISABLED_PREFIX = 'DISABLED_'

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
    return (
      (await pathExists(path.join(modsDir, core))) ||
      (await pathExists(path.join(modsDir, `${XXMI_DISABLED_PREFIX}${core}`)))
    )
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

export async function installToMiMods(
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
    assertSubpathInside(modsDir, modRecord.miTargetDir, 'XXMI 模组目录')
    await removePath(modRecord.miTargetDir).catch(() => {})
  }

  const targetName = await findAvailableMiFolderName(modsDir, modRecord.folderName, false)
  const targetDir = path.join(modsDir, targetName)
  assertSubpathInside(modsDir, targetDir, 'XXMI 模组目录')

  await copyDirectoryContents(path.join(modRecord.libraryPath, 'source'), targetDir)

  modRecord.installed = true
  modRecord.enabled = true
  modRecord.installedAt = new Date().toISOString()
  modRecord.miTargetDir = targetDir
  state.mods[modRecord.id] = modRecord
  await saveState(dirs, state)

  return { ok: true, mod: toSummary(modRecord, []) }
}

export async function uninstallFromMiMods(
  app: Electron.App,
  miName: XxmiRuntimeName,
  modRecord: ModRecord,
  state: ModState,
  dirs: GameDirs,
): Promise<{ ok: boolean; error?: string; mod?: ModSummary }> {
  if (modRecord.miTargetDir) {
    try {
      const modsDir = getMiModsDirFromFrameworksRoot(resolveFrameworksRootDir(app), miName)
      assertSubpathInside(modsDir, modRecord.miTargetDir, 'XXMI 模组目录')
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

    const modsDir = getMiModsDirFromFrameworksRoot(resolveFrameworksRootDir(app), miName)
    assertSubpathInside(modsDir, currentDir, 'XXMI 模组目录')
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
