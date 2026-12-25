import path from 'path'
import type { XxmiFrameworkInfo, XxmiMiStatus } from '@shared/electron-api'
import {
  XXMI_MI_GAME_MAP,
  XXMI_MI_RUNTIME_NAMES,
  isXxmiManagedGameName,
  resolveMiNameByGameName,
  type XxmiRuntimeName,
} from '@shared/xxmi'

export {
  XXMI_MI_GAME_MAP,
  XXMI_MI_RUNTIME_NAMES,
  isXxmiManagedGameName,
  resolveMiNameByGameName,
  type XxmiRuntimeName,
}

export const XXMI_LAUNCHER_EXE = 'XXMI Launcher.exe'
export const XXMI_PLATFORM_ID = 'xxmi'
export const XXMI_FRAMEWORKS_DIR = 'frameworks'
export const XXMI_FRAMEWORK_DIR = 'xxmi'

export function getMiModsDirFromFrameworksRoot(frameworksRootDir: string, miName: XxmiRuntimeName): string {
  return path.join(frameworksRootDir, XXMI_FRAMEWORK_DIR, miName, 'Mods')
}

export function getMiDirFromFrameworksRoot(frameworksRootDir: string, miName: XxmiRuntimeName): string {
  return path.join(frameworksRootDir, XXMI_FRAMEWORK_DIR, miName)
}

export function getMiModsDirFromBase(appBaseDir: string, miName: XxmiRuntimeName): string {
  return getMiModsDirFromFrameworksRoot(path.join(appBaseDir, XXMI_FRAMEWORKS_DIR), miName)
}

export function getMiDirFromBase(appBaseDir: string, miName: XxmiRuntimeName): string {
  return getMiDirFromFrameworksRoot(path.join(appBaseDir, XXMI_FRAMEWORKS_DIR), miName)
}

export type { XxmiFrameworkInfo, XxmiMiStatus }

export interface XxmiImportResult {
  success: boolean
  launcherPath: string | null
  version: string | null
  importedMiNames: string[]
  error?: string
}

export interface XxmiLaunchResult {
  success: boolean
  error?: string
}

export interface XxmiShortcutResult {
  success: boolean
  shortcutPath: string | null
  error?: string
}
