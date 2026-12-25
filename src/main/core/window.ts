import path from 'path'
import crypto from 'crypto'
import { pathToFileURL } from 'url'
import { BrowserWindow, shell } from 'electron'
import { writeMainLog } from './logger'
import { isAllowedExternalUrl, isAllowedLoginUrl } from './security'
import { IpcChannels } from '@shared/ipc-channels'

let mainWindow: BrowserWindow | null = null
let loginWindow: BrowserWindow | null = null

const AUTH_STATE_TTL_MS = 15 * 60 * 1000
const pendingAuthStates = new Map<string, number>()

export function getMainWindow() { return mainWindow }

export function registerPendingAuthState(state: string, now = Date.now()) {
  for (const [key, expiresAt] of pendingAuthStates) {
    if (expiresAt <= now) pendingAuthStates.delete(key)
  }
  pendingAuthStates.set(state, now + AUTH_STATE_TTL_MS)
}

export function isAuthCallbackUrl(url: string): boolean {
  try {
    const urlObj = new URL(url)
    if (urlObj.protocol !== 'mikumod:') return false
    const host = urlObj.hostname.toLowerCase()
    const cleanPath = urlObj.pathname.replace(/^\/+/, '').toLowerCase()
    return host === 'auth-callback' || cleanPath === 'auth-callback' || cleanPath.startsWith('auth-callback/')
  } catch {
    return false
  }
}

export function redactDeepLinkForLog(url: string): string {
  try {
    const urlObj = new URL(url)
    return `${urlObj.protocol}//${urlObj.hostname}${urlObj.pathname}`
  } catch {
    return 'mikumod://<invalid>'
  }
}

export function consumeAuthState(url: string, now = Date.now()): boolean {
  try {
    if (!isAuthCallbackUrl(url)) return false
    const urlObj = new URL(url)
    const state = urlObj.searchParams.get('state')
    if (!state) return false
    const expiresAt = pendingAuthStates.get(state)
    pendingAuthStates.delete(state)
    if (!expiresAt || expiresAt <= now) return false
    return true
  } catch { return false }
}

function attachWindowDiagnostics(win: BrowserWindow) {
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    writeMainLog(`[Window] did-fail-load code=${errorCode} description=${errorDescription} url=${validatedURL} mainFrame=${isMainFrame}`)
  })
  win.webContents.on('did-fail-provisional-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    writeMainLog(`[Window] did-fail-provisional-load code=${errorCode} description=${errorDescription} url=${validatedURL} mainFrame=${isMainFrame}`)
  })
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    writeMainLog(`[Window] preload-error path=${preloadPath} error=${(error as any)?.stack || (error as any)?.message || error}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    writeMainLog(`[Window] render-process-gone reason=${details?.reason} exitCode=${details?.exitCode}`)
  })
  win.webContents.on('console-message', (event) => {
    const { level, message, lineNumber, sourceId } = event
    writeMainLog(`[Renderer] level=${level} ${sourceId || ''}:${lineNumber || 0} ${message || ''}`)
  })
}

export function isAllowedMainWindowNavigation(targetUrl: string, allowedEntryUrl: string): boolean {
  try {
    const target = new URL(targetUrl)
    const entry = new URL(allowedEntryUrl)
    if (entry.protocol === 'file:') {
      return target.protocol === 'file:' && target.pathname.toLowerCase() === entry.pathname.toLowerCase()
    }
    return target.origin === entry.origin
  } catch {
    return false
  }
}

export function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    icon: path.join(__dirname, '../../public/icon/favicon.ico'),
    backgroundColor: '#09090b',
    show: false,
  })

  attachWindowDiagnostics(mainWindow)

  // electron-vite 注入的是 ELECTRON_RENDERER_URL；VITE_DEV_SERVER_URL 兼容旧配置
  const devServerUrl = process.env.ELECTRON_RENDERER_URL || process.env.VITE_DEV_SERVER_URL
  const indexPath = path.join(__dirname, '../../dist/index.html')
  const allowedEntryUrl = devServerUrl || pathToFileURL(indexPath).toString()

  if (devServerUrl) {
    writeMainLog(`[Window] loading dev server ${devServerUrl}`)
    mainWindow.loadURL(devServerUrl).catch((err) => {
      writeMainLog(`[Window] loadURL failed: ${err?.stack || err?.message || err}`)
    })
  } else {
    writeMainLog(`[Window] loading ${indexPath}`)
    mainWindow.loadFile(indexPath).catch((err) => {
      writeMainLog(`[Window] loadFile failed: ${err?.stack || err?.message || err}`)
    })
  }

  mainWindow.once('ready-to-show', () => { mainWindow!.show() })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) shell.openExternal(url).catch(() => {})
    else console.warn(`setWindowOpenHandler blocked: ${url}`)
    return { action: 'deny' }
  })

  const blockExternalNavigation = (event: Electron.Event, url: string) => {
    if (isAllowedMainWindowNavigation(url, allowedEntryUrl)) return
    event.preventDefault()
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch(() => {})
    } else {
      writeMainLog(`[Window] will-navigate blocked: ${redactDeepLinkForLog(url)}`)
    }
  }
  mainWindow.webContents.on('will-navigate', blockExternalNavigation)
  mainWindow.webContents.on('will-redirect', blockExternalNavigation)

  return mainWindow
}

export function openLoginWindow(loginUrl: string) {
  if (loginWindow && !loginWindow.isDestroyed()) { loginWindow.focus(); return }
  if (!isAllowedLoginUrl(loginUrl)) {
    writeMainLog(`[Window] openLoginWindow blocked: ${loginUrl}`)
    return
  }

  const state = crypto.randomBytes(16).toString('hex')
  registerPendingAuthState(state)
  const urlWithState = new URL(loginUrl)
  urlWithState.searchParams.set('desktop_state', state)
  const finalUrl = urlWithState.toString()

  loginWindow = new BrowserWindow({
    width: 480, height: 680,
    parent: mainWindow!,
    modal: true,
    resizable: false, minimizable: false, maximizable: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: 'login-ephemeral',
    },
    backgroundColor: '#09090b',
    title: 'MikuMod 登录',
    autoHideMenuBar: true,
  })

  loginWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) shell.openExternal(url).catch(() => {})
    else console.warn(`setWindowOpenHandler blocked: ${url}`)
    return { action: 'deny' }
  })

  loginWindow.loadURL(finalUrl)

  const handleAuthRedirect = (event: Electron.Event, url: string) => {
    if (isAuthCallbackUrl(url)) {
      event.preventDefault()
      if (consumeAuthState(url) && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IpcChannels.deepLink, url)
      } else {
        writeMainLog(`[Window] auth-callback rejected: invalid or missing state (${redactDeepLinkForLog(url)})`)
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IpcChannels.deepLink, 'mikumod://auth-error?reason=invalid_state')
        }
      }
      loginWindow!.close()
    }
  }

  loginWindow.webContents.on('will-navigate', handleAuthRedirect)
  loginWindow.webContents.on('will-redirect', handleAuthRedirect)
  loginWindow.on('closed', () => { loginWindow = null })
}
