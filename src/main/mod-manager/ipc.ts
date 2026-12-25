import { app, ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { resolveMiNameByGameName } from '@shared/xxmi'
import type { DesktopPaths } from '../core/paths'
import { isPathAllowed } from '../core/security'
import {
  deleteManagedMod,
  importDownloadedArchive,
  importExternalMod,
  installManagedMod,
  listManagedMods,
  toggleManagedModEnabled,
  uninstallManagedMod,
} from './operations'
import { getGameDirs, resetCorruptedState } from './state'

export function registerModManagerIPC(desktopPaths: DesktopPaths) {
  ipcMain.handle(IpcChannels.modManager.list, async (_e, input) => {
    try {
      return await listManagedMods(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-list error:', error)
      throw new Error(error.message || '获取模组列表失败')
    }
  })

  ipcMain.handle(IpcChannels.modManager.importExternal, async (_e, input) => {
    try {
      if (!isPathAllowed(input?.sourcePath)) throw new Error('导入源不在允许列表中')
      return await importExternalMod(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-import-external error:', error)
      throw new Error(error.message || '导入模组失败')
    }
  })

  ipcMain.handle(IpcChannels.modManager.importDownload, async (_e, input) => {
    try {
      if (!isPathAllowed(input?.sourcePath)) throw new Error('下载文件不在允许列表中')
      return await importDownloadedArchive(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-import-download error:', error)
      throw new Error(error.message || '导入下载模组失败')
    }
  })

  ipcMain.handle(IpcChannels.modManager.install, async (_e, input) => {
    try {
      const isXxmiGame = typeof input?.gameName === 'string' && resolveMiNameByGameName(input.gameName) !== null
      if ((!isXxmiGame || input?.gamePath) && !isPathAllowed(input?.gamePath)) {
        throw new Error('游戏目录不在允许列表中')
      }
      return await installManagedMod(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-install error:', error)
      return { ok: false, error: error.message || '安装失败', conflicts: [], installedPaths: 0 }
    }
  })

  ipcMain.handle(IpcChannels.modManager.uninstall, async (_e, input) => {
    try {
      const isXxmiGame = typeof input?.gameName === 'string' && resolveMiNameByGameName(input.gameName) !== null
      if ((!isXxmiGame || input?.gamePath) && !isPathAllowed(input?.gamePath)) {
        throw new Error('游戏目录不在允许列表中')
      }
      return await uninstallManagedMod(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-uninstall error:', error)
      return { ok: false, error: error.message || '卸载失败', restoredPaths: 0 }
    }
  })

  ipcMain.handle(IpcChannels.modManager.toggleEnabled, async (_e, input) => {
    try {
      return await toggleManagedModEnabled(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-toggle-enabled error:', error)
      return { ok: false, error: error.message || '切换模组状态失败' }
    }
  })

  ipcMain.handle(IpcChannels.modManager.delete, async (_e, input) => {
    try {
      return await deleteManagedMod(app, input, desktopPaths.modsDir, desktopPaths.backupsDir)
    } catch (error: any) {
      console.error('managed-mods-delete error:', error)
      return { ok: false, error: error.message || '删除失败' }
    }
  })

  // 损坏状态文件改名留存而不直接删除，便于排查意外断电导致的 JSON 截断
  ipcMain.handle(IpcChannels.modManager.resetState, async (_e, input: { gameId: string; gameName: string }) => {
    try {
      const dirs = getGameDirs(app, input.gameName, desktopPaths.modsDir, desktopPaths.backupsDir)
      const result = await resetCorruptedState(dirs, input.gameId, input.gameName)
      return { ok: true, moved: result.moved }
    } catch (error: any) {
      console.error('managed-mods-reset-state error:', error)
      return { ok: false, error: error.message || '重置状态失败' }
    }
  })
}
