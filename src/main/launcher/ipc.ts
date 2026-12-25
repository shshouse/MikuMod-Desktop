import { app, ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { isPathAllowed } from '../core/security'
import type { XxmiRuntimeName } from './launcher-types'
import {
  createGameShortcut,
  getAllXxmiMiModsDirs,
  getGameFolderFromConfig,
  getXxmiFrameworkInfo,
  getXxmiMiModsDir,
  importXxmiPackage,
  launchGameWithXxmi,
  uninstallXxmiFramework,
  writeGameFolderToConfig,
} from './xxmi-launcher'

export function registerXxmiIPC() {
  ipcMain.handle(IpcChannels.xxmi.importPackage, async (_e, zipPath: string) => {
    try {
      if (!isPathAllowed(zipPath)) throw new Error('压缩包路径不在允许列表中')
      return await importXxmiPackage(app, zipPath)
    } catch (error: any) {
      console.error('xxmi-import-package error:', error)
      throw new Error(error.message || '导入 XXMI 失败')
    }
  })

  ipcMain.handle(IpcChannels.xxmi.getFrameworkInfo, async () => {
    try {
      return await getXxmiFrameworkInfo(app)
    } catch (error: any) {
      console.error('xxmi-get-framework-info error:', error)
      throw new Error(error.message || '获取框架信息失败')
    }
  })

  ipcMain.handle(IpcChannels.xxmi.writeGameFolder, async (_e, gameName: string, gameFolderPath: string) => {
    try {
      if (!isPathAllowed(gameFolderPath)) {
        return { success: false, error: '游戏目录不在允许列表中，请先通过目录选择框选定游戏路径' }
      }
      return await writeGameFolderToConfig(app, gameName, gameFolderPath)
    } catch (error: any) {
      console.error('xxmi-write-game-folder error:', error)
      return { success: false, error: error.message || '写入游戏路径失败' }
    }
  })

  ipcMain.handle(IpcChannels.xxmi.getGameFolder, async (_e, gameName: string) => {
    try {
      return await getGameFolderFromConfig(app, gameName)
    } catch (error: any) {
      console.error('xxmi-get-game-folder error:', error)
      return null
    }
  })

  ipcMain.handle(IpcChannels.xxmi.launchGame, async (_e, gameName: string, gameExePath?: string) => {
    try {
      if (gameExePath && !isPathAllowed(gameExePath)) {
        return { success: false, error: '游戏路径不在允许列表中' }
      }
      return await launchGameWithXxmi(app, gameName, gameExePath)
    } catch (error: any) {
      console.error('xxmi-launch-game error:', error)
      throw new Error(error.message || '启动失败')
    }
  })

  ipcMain.handle(IpcChannels.xxmi.getModsDir, async (_e, miName: string) => {
    try {
      return await getXxmiMiModsDir(app, miName as XxmiRuntimeName)
    } catch (error: any) {
      console.error('xxmi-get-mods-dir error:', error)
      throw new Error(error.message || '获取 Mods 目录失败')
    }
  })

  ipcMain.handle(IpcChannels.xxmi.getAllModsDirs, async () => {
    try {
      return await getAllXxmiMiModsDirs(app)
    } catch (error: any) {
      console.error('xxmi-get-all-mods-dirs error:', error)
      throw new Error(error.message || '获取 Mods 目录列表失败')
    }
  })

  ipcMain.handle(IpcChannels.xxmi.uninstall, async () => {
    try {
      await uninstallXxmiFramework(app)
      return { ok: true }
    } catch (error: any) {
      console.error('xxmi-uninstall error:', error)
      throw new Error(error.message || '卸载失败')
    }
  })

  ipcMain.handle(IpcChannels.xxmi.createShortcut, async (_e, gameName: string, miName: string, gameExePath: string) => {
    try {
      if (!gameExePath || !isPathAllowed(gameExePath)) {
        return { success: false, shortcutPath: null, error: '游戏路径不在允许列表中' }
      }
      return await createGameShortcut(app, gameName, miName as XxmiRuntimeName, gameExePath)
    } catch (error: any) {
      console.error('xxmi-create-shortcut error:', error)
      throw new Error(error.message || '创建快捷方式失败')
    }
  })
}
