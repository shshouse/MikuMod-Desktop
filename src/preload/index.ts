import { contextBridge, ipcRenderer } from 'electron'
import type { DownloadEvent, ElectronAPI, UpdaterEventPayload } from '@shared/electron-api'
import { IpcChannels } from '@shared/ipc-channels'

const deepLinkListeners = new Set<(url: string) => void>()
const pendingDeepLinks: string[] = []
let deepLinkFlushScheduled = false

function dispatchDeepLink(url: string) {
  for (const listener of deepLinkListeners) {
    listener(url)
  }
}

function schedulePendingDeepLinkFlush() {
  if (deepLinkFlushScheduled) return
  deepLinkFlushScheduled = true
  setTimeout(() => {
    deepLinkFlushScheduled = false
    const links = pendingDeepLinks.splice(0)
    for (const url of links) {
      dispatchDeepLink(url)
    }
  }, 0)
}

ipcRenderer.on(IpcChannels.deepLink, (_e, url: string) => {
  if (deepLinkListeners.size === 0) {
    pendingDeepLinks.push(url)
    return
  }
  dispatchDeepLink(url)
})

const electronAPI: ElectronAPI = {
  getAppDir: () => ipcRenderer.invoke(IpcChannels.filesystem.getAppDir),
  getAppDataDir: () => ipcRenderer.invoke(IpcChannels.filesystem.getAppDataDir),
  getAppModsDir: () => ipcRenderer.invoke(IpcChannels.filesystem.getAppModsDir),
  getAppBackupsDir: () => ipcRenderer.invoke(IpcChannels.filesystem.getAppBackupsDir),
  selectDirectory: () => ipcRenderer.invoke(IpcChannels.filesystem.selectDirectory),
  selectModFile: () => ipcRenderer.invoke(IpcChannels.filesystem.selectModFile),
  openDirectory: (path) => ipcRenderer.invoke(IpcChannels.filesystem.openDirectory, path),
  openExternal: (url) => ipcRenderer.invoke(IpcChannels.filesystem.openExternal, url),
  httpRequest: (url, options) => ipcRenderer.invoke(IpcChannels.http.request, url, options),
  fileExists: (path) => ipcRenderer.invoke(IpcChannels.filesystem.fileExists, path),
  readFile: (path) => ipcRenderer.invoke(IpcChannels.filesystem.readFile, path),
  writeFile: (path, content) => ipcRenderer.invoke(IpcChannels.filesystem.writeFile, path, content),
  scanDirectory: (path) => ipcRenderer.invoke(IpcChannels.filesystem.scanDirectory, path),
  deleteFile: (path) => ipcRenderer.invoke(IpcChannels.filesystem.deleteFile, path),
  scanSteamGames: () => ipcRenderer.invoke(IpcChannels.steam.scan),
  detectEndfield: () => ipcRenderer.invoke(IpcChannels.gameDetect.endfield),

  openLoginWindow: (url) => ipcRenderer.invoke(IpcChannels.login.open, url),

  updaterCheck: () => ipcRenderer.invoke(IpcChannels.updater.check),
  updaterDownload: () => ipcRenderer.invoke(IpcChannels.updater.download),
  updaterInstall: () => { void ipcRenderer.invoke(IpcChannels.updater.install) },
  getAppVersion: () => ipcRenderer.invoke(IpcChannels.appVersion),
  onUpdaterEvent: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, data: UpdaterEventPayload) => callback(data)
    ipcRenderer.on(IpcChannels.updater.event, listener)
    return () => {
      ipcRenderer.removeListener(IpcChannels.updater.event, listener)
    }
  },

  minimize: () => ipcRenderer.invoke(IpcChannels.window.minimize),
  maximize: () => ipcRenderer.invoke(IpcChannels.window.maximize),
  close: () => ipcRenderer.invoke(IpcChannels.window.close),
  isMaximized: () => ipcRenderer.invoke(IpcChannels.window.isMaximized),

  onDeepLink: (callback) => {
    deepLinkListeners.add(callback)
    if (pendingDeepLinks.length > 0) {
      schedulePendingDeepLinkFlush()
    }
    return () => {
      deepLinkListeners.delete(callback)
    }
  },

  onDownloadEvent: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, data: DownloadEvent) => callback(data)
    ipcRenderer.on(IpcChannels.download.event, listener)
    return () => {
      ipcRenderer.removeListener(IpcChannels.download.event, listener)
    }
  },
  startDownload: (url, downloadId, fileName, saveDir, expectedSha256) =>
    ipcRenderer.invoke(IpcChannels.download.start, url, downloadId, fileName, saveDir, expectedSha256),
  pauseDownload: (id) => ipcRenderer.invoke(IpcChannels.download.pause, id),
  resumeDownload: (id, resumeData) => ipcRenderer.invoke(IpcChannels.download.resume, id, resumeData),
  cancelDownload: (id) => ipcRenderer.invoke(IpcChannels.download.cancel, id),
  listManagedMods: (input) => ipcRenderer.invoke(IpcChannels.modManager.list, input),
  importExternalMod: (input) => ipcRenderer.invoke(IpcChannels.modManager.importExternal, input),
  importDownloadedMod: (input) => ipcRenderer.invoke(IpcChannels.modManager.importDownload, input),
  installManagedMod: (input) => ipcRenderer.invoke(IpcChannels.modManager.install, input),
  uninstallManagedMod: (input) => ipcRenderer.invoke(IpcChannels.modManager.uninstall, input),
  toggleManagedModEnabled: (input) => ipcRenderer.invoke(IpcChannels.modManager.toggleEnabled, input),
  deleteManagedMod: (input) => ipcRenderer.invoke(IpcChannels.modManager.delete, input),
  resetManagedModState: (input) => ipcRenderer.invoke(IpcChannels.modManager.resetState, input),

  xxmiImportPackage: (zipPath) => ipcRenderer.invoke(IpcChannels.xxmi.importPackage, zipPath),
  xxmiGetFrameworkInfo: () => ipcRenderer.invoke(IpcChannels.xxmi.getFrameworkInfo),
  xxmiWriteGameFolder: (gameName, gameFolderPath) => ipcRenderer.invoke(IpcChannels.xxmi.writeGameFolder, gameName, gameFolderPath),
  xxmiGetGameFolder: (gameName) => ipcRenderer.invoke(IpcChannels.xxmi.getGameFolder, gameName),
  xxmiLaunchGame: (gameName, gameExePath) => ipcRenderer.invoke(IpcChannels.xxmi.launchGame, gameName, gameExePath),
  xxmiGetModsDir: (miName) => ipcRenderer.invoke(IpcChannels.xxmi.getModsDir, miName),
  xxmiGetAllModsDirs: () => ipcRenderer.invoke(IpcChannels.xxmi.getAllModsDirs),
  xxmiUninstall: () => ipcRenderer.invoke(IpcChannels.xxmi.uninstall),
  xxmiCreateShortcut: (gameName, miName, gameExePath) => ipcRenderer.invoke(IpcChannels.xxmi.createShortcut, gameName, miName, gameExePath),

  acceleratorStatus: () => ipcRenderer.invoke(IpcChannels.accelerator.status),
  acceleratorSetDomains: (domains) => ipcRenderer.invoke(IpcChannels.accelerator.setDomains, domains),
  acceleratorGetDomains: () => ipcRenderer.invoke(IpcChannels.accelerator.getDomains),
  acceleratorResolve: (domain) => ipcRenderer.invoke(IpcChannels.accelerator.resolve, domain),
  acceleratorResolveAll: (domains) => ipcRenderer.invoke(IpcChannels.accelerator.resolveAll, domains),
  acceleratorStart: (enabledDomains) => ipcRenderer.invoke(IpcChannels.accelerator.start, enabledDomains),
  acceleratorStop: () => ipcRenderer.invoke(IpcChannels.accelerator.stop),
  acceleratorRepair: () => ipcRenderer.invoke(IpcChannels.accelerator.repair),
  acceleratorCheckHosts: () => ipcRenderer.invoke(IpcChannels.accelerator.checkHosts),
  acceleratorPing: (ip) => ipcRenderer.invoke(IpcChannels.accelerator.ping, ip),
  acceleratorPingBoth: (domain, ip) => ipcRenderer.invoke(IpcChannels.accelerator.pingBoth, domain, ip),
}

contextBridge.exposeInMainWorld('electronAPI', electronAPI)
