import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { getMainWindow, openLoginWindow } from '../core/window'

export function registerWindowIPC() {
  ipcMain.handle(IpcChannels.window.minimize, () => {
    try {
      getMainWindow()?.minimize()
    } catch {}
  })

  ipcMain.handle(IpcChannels.window.maximize, () => {
    try {
      const win = getMainWindow()
      if (win?.isMaximized()) win.unmaximize()
      else win?.maximize()
    } catch {}
  })

  ipcMain.handle(IpcChannels.window.close, () => {
    try {
      getMainWindow()?.close()
    } catch {}
  })

  ipcMain.handle(IpcChannels.window.isMaximized, () => {
    try {
      return getMainWindow()?.isMaximized() || false
    } catch {
      return false
    }
  })

  ipcMain.handle(IpcChannels.login.open, async (_e, loginUrl: string) => {
    openLoginWindow(loginUrl)
  })
}
