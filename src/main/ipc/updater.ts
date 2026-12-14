import { ipcMain, app } from 'electron'
import electronUpdater from 'electron-updater'
import { getMainWindow } from '../core/window'
import { IpcChannels } from '@shared/ipc-channels'

const { autoUpdater } = electronUpdater

export function initAutoUpdater() {
  if (!autoUpdater) return
  // 当前阶段 Windows 安装包无 OV/EV 代码签名证书：关闭签名发布者强制比对，依赖 latest.yml 的 SHA-512 强校验保障更新包完整性
  ;(autoUpdater as unknown as { verifyUpdateCodeSignature?: () => Promise<string | null> }).verifyUpdateCodeSignature = () => Promise.resolve(null)
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false
  autoUpdater.disableDifferentialDownload = true

  const sendEvent = (payload: any) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IpcChannels.updater.event, payload)
  }

  autoUpdater.on('update-available', (info: any) => sendEvent({ type: 'update-available', info }))
  autoUpdater.on('update-not-available', () => sendEvent({ type: 'update-not-available' }))
  autoUpdater.on('download-progress', (progress: any) => sendEvent({ type: 'download-progress', progress }))
  autoUpdater.on('update-downloaded', (info: any) => sendEvent({ type: 'update-downloaded', info }))
  autoUpdater.on('error', (err: any) => sendEvent({ type: 'error', error: err?.message || String(err) }))
}

export function registerUpdaterIPC() {
  ipcMain.handle(IpcChannels.updater.check, async () => {
    if (!autoUpdater || !app.isPackaged) return { available: false, reason: 'updater-not-available' }
    try {
      const result = await autoUpdater.checkForUpdates()
      if (!result) return { available: false, reason: 'updater-not-available' }
      const isAvailable = Boolean((result as { isUpdateAvailable?: boolean }).isUpdateAvailable ?? (result.updateInfo?.version && result.updateInfo.version !== app.getVersion()))
      return { available: isAvailable, info: result.updateInfo }
    } catch (err: any) { return { available: false, reason: err?.message || String(err) } }
  })

  ipcMain.handle(IpcChannels.updater.download, async () => {
    if (!autoUpdater) return false
    try {
      await autoUpdater.downloadUpdate()
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle(IpcChannels.updater.install, () => {
    if (!autoUpdater) return
    autoUpdater.quitAndInstall(false, true)
  })

  ipcMain.handle(IpcChannels.appVersion, () => app.getVersion())
}
