import path from 'path'
import { app, BrowserWindow } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { cleanupOnExit, registerAcceleratorIPC } from './accelerator/ipc'
import { writeStructuredLog } from './core/logger'
import { initializeDesktopPaths } from './core/paths'
import { loadAuthorizedBaseDirs } from './core/security'
import {
  consumeAuthState,
  createMainWindow,
  getMainWindow,
  isAuthCallbackUrl,
  redactDeepLinkForLog,
} from './core/window'
import { registerDownloadIPC } from './download/ipc'
import { registerFilesystemIPC } from './ipc/filesystem'
import { registerGameDetectIPC } from './ipc/game-detect'
import { registerHttpRequestIPC } from './ipc/http'
import { registerSteamIPC } from './ipc/steam'
import { initAutoUpdater, registerUpdaterIPC } from './ipc/updater'
import { registerWindowIPC } from './ipc/window'
import { registerXxmiIPC } from './launcher/ipc'
import { registerModManagerIPC } from './mod-manager/ipc'

const desktopPaths = initializeDesktopPaths()
loadAuthorizedBaseDirs()

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

function dispatchDeepLink(win: BrowserWindow, deepLinkUrl: string, source: 'startup' | 'second-instance') {
  if (isAuthCallbackUrl(deepLinkUrl)) {
    if (!consumeAuthState(deepLinkUrl)) {
      writeStructuredLog('warn', `${source} auth-callback rejected: invalid state`, {
        target: redactDeepLinkForLog(deepLinkUrl),
      })
      win.webContents.send(IpcChannels.deepLink, 'mikumod://auth-error?reason=invalid_state')
      return
    }
  }
  win.webContents.send(IpcChannels.deepLink, deepLinkUrl)
}

app.whenReady().then(() => {
  try {
    registerAcceleratorIPC()
  } catch (err) {
    console.error('accelerator fallback:', err)
  }
  initAutoUpdater()
  registerWindowIPC()
  registerHttpRequestIPC()
  registerFilesystemIPC()
  registerDownloadIPC()
  registerSteamIPC()
  registerGameDetectIPC()
  registerUpdaterIPC()
  registerModManagerIPC(desktopPaths)
  registerXxmiIPC()

  const win = createMainWindow()

  const deepLinkArg = process.argv.find((arg) => arg.startsWith('mikumod://'))
  if (deepLinkArg && win) {
    win.webContents.once('did-finish-load', () => {
      dispatchDeepLink(win, deepLinkArg, 'startup')
    })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('second-instance', (_event, argv) => {
  const win = getMainWindow()
  if (!win) return
  try {
    if (win.isMinimized()) win.restore()
    win.focus()
    const deepLinkUrl = argv.find((arg) => arg.startsWith('mikumod://'))
    if (deepLinkUrl) {
      dispatchDeepLink(win, deepLinkUrl, 'second-instance')
    }
  } catch {}
})

app.on('window-all-closed', async () => {
  try {
    await cleanupOnExit()
  } catch {}
  if (process.platform !== 'darwin') app.quit()
})

try {
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('mikumod', process.execPath, [path.resolve(process.argv[1])])
    }
  } else {
    app.setAsDefaultProtocolClient('mikumod')
  }
} catch (error) {
  console.error('Default protocol registration error:', error)
}
