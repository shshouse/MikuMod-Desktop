import path from 'path'
import fs from 'fs'
import { app } from 'electron'

export interface DesktopPaths {
  appDir: string
  dataDir: string
  logsDir: string
  modsDir: string
  backupsDir: string
  certsDir: string
  frameworksDir: string
}

export type PathAppAdapter = Pick<Electron.App, 'isPackaged' | 'getPath'>
export type InitPathAppAdapter = PathAppAdapter & Pick<Electron.App, 'setPath'>

export function resolveAppBaseDir(targetApp: PathAppAdapter = app) {
  return targetApp.isPackaged ? path.dirname(targetApp.getPath('exe')) : path.resolve(__dirname, '../..')
}

function canWriteDirectory(dirPath: string) {
  try {
    fs.mkdirSync(dirPath, { recursive: true })
    const testPath = path.join(dirPath, `.write-test-${process.pid}`)
    fs.writeFileSync(testPath, 'ok')
    fs.unlinkSync(testPath)
    return true
  } catch { return false }
}

let _paths: DesktopPaths | null = null

export function buildDesktopPaths(targetApp: PathAppAdapter): DesktopPaths {
  const appDir = resolveAppBaseDir(targetApp)
  const fallbackDataDir = targetApp.getPath('userData')

  // 开发态律走系统 userData，避免把会话与模组缓存写进仓库或 out/ 构建产物目录
  const usePortableDirs = targetApp.isPackaged
  const preferredDataDir = path.join(appDir, 'data')
  const dataDir = usePortableDirs && canWriteDirectory(preferredDataDir) ? preferredDataDir : fallbackDataDir
  const logsDir = path.join(dataDir, 'logs')
  const certsDir = path.join(dataDir, 'certs')

  const preferredModsDir = path.join(appDir, 'mods')
  const modsDir = usePortableDirs && canWriteDirectory(preferredModsDir) ? preferredModsDir : path.join(dataDir, 'mods')
  const preferredBackupsDir = path.join(appDir, 'backups')
  const backupsDir = usePortableDirs && canWriteDirectory(preferredBackupsDir) ? preferredBackupsDir : path.join(dataDir, 'backups')
  const preferredFrameworksDir = path.join(appDir, 'frameworks')
  const frameworksDir = usePortableDirs && canWriteDirectory(preferredFrameworksDir) ? preferredFrameworksDir : path.join(dataDir, 'frameworks')

  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(logsDir, { recursive: true })
  fs.mkdirSync(modsDir, { recursive: true })
  fs.mkdirSync(backupsDir, { recursive: true })
  fs.mkdirSync(frameworksDir, { recursive: true })

  return { appDir, dataDir, logsDir, modsDir, backupsDir, certsDir, frameworksDir }
}

export function initializeDesktopPaths(targetApp: InitPathAppAdapter = app): DesktopPaths {
  if (_paths) return _paths
  const resolved = buildDesktopPaths(targetApp)
  targetApp.setPath('userData', resolved.dataDir)
  targetApp.setPath('logs', resolved.logsDir)
  _paths = resolved
  return _paths
}

export function getDesktopPaths() {
  if (!_paths) throw new Error('DesktopPaths not initialized')
  return _paths
}
