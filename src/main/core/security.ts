import path from 'path'
import fs from 'fs'
import { app } from 'electron'
import { getDesktopPaths } from './paths'

const ALLOWED_EXTERNAL_DOMAINS = new Set([
  'mikumod.com', 'www.mikumod.com',
  'github.com',
])

const ALLOWED_HTTP_DOMAINS = new Set([
  'mikumod.com', 'www.mikumod.com',
])

const ALLOWED_LOGIN_DOMAINS = new Set([
  'mikumod.com', 'www.mikumod.com',
])

const BLOCKED_WRITE_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.ps1', '.vbs', '.vbe',
  '.js', '.jse', '.cjs', '.mjs', '.wsf', '.wsh', '.msi',
  '.msp', '.scr', '.com', '.pif', '.lnk', '.hta', '.reg', '.sys',
])

function isLocalDevHttpAllowed(parsed: URL) {
  if (app?.isPackaged) return false
  const host = parsed.hostname.toLowerCase()
  return parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')
}

function matchesDomainSet(
  url: string,
  domainSet: Set<string>,
  options?: { httpsOnly?: boolean; extraCheck?: (host: string) => boolean },
) {
  try {
    const parsed = new URL(url)
    if (options?.httpsOnly) {
      if (parsed.protocol !== 'https:') {
        return isLocalDevHttpAllowed(parsed)
      }
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    if (options?.extraCheck?.(host)) return true
    for (const domain of domainSet) {
      if (host === domain || host.endsWith('.' + domain)) return true
    }
    return false
  } catch { return false }
}

export function isAllowedExternalUrl(url: string) {
  return matchesDomainSet(url, ALLOWED_EXTERNAL_DOMAINS)
}

export function isAllowedLoginUrl(url: string) {
  return matchesDomainSet(url, ALLOWED_LOGIN_DOMAINS, { httpsOnly: true })
}

export function isAllowedHttpDomain(url: string) {
  return matchesDomainSet(url, ALLOWED_HTTP_DOMAINS, {
    httpsOnly: true,
    extraCheck: (host) => host.endsWith('.supabase.co') || host.endsWith('.supabase.in'),
  })
}
const authorizedBaseDirs = new Set<string>()
const authorizedFiles = new Set<string>()

const BLOCKED_SYSTEM_DIR_PREFIXES = [
  'C:\\Windows',
  'C:\\ProgramData',
  'C:\\$Recycle.Bin',
  'C:\\System Volume Information',
]

export function isBlockedSystemDir(dirPath: string): boolean {
  const normalized = normalizeBaseDir(dirPath)
  if (!normalized) return true
  const lower = normalized.toLowerCase()
  return BLOCKED_SYSTEM_DIR_PREFIXES.some((prefix) => {
    const p = prefix.toLowerCase()
    return lower === p || lower.startsWith(p + path.sep)
  })
}

function getAuthorizedBaseDirsPath() {
  return path.join(getDesktopPaths().dataDir, 'authorized-base-dirs.json')
}

function getPersistedDesktopConfigPath() {
  return path.join(getDesktopPaths().dataDir, 'config.json')
}

export function normalizeBaseDir(dirPath: string) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return null
  const normalized = path.normalize(path.resolve(dirPath))
  if (normalized === path.parse(normalized).root) return null
  return normalized
}

export function loadAuthorizedBaseDirs() {
  try {
    const content = fs.readFileSync(getAuthorizedBaseDirsPath(), 'utf-8')
    const entries = JSON.parse(content)
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        const normalized = normalizeBaseDir(entry)
        if (normalized && !isBlockedSystemDir(normalized)) authorizedBaseDirs.add(normalized)
      }
    }
  } catch {}

  // 兼容旧版保存在 config.json 中的游戏目录与下载目录（仅主进程启动时读取既有落盘配置）
  try {
    const rawConfig = fs.readFileSync(getPersistedDesktopConfigPath(), 'utf-8')
    const configObj = JSON.parse(rawConfig) as Record<string, string>
    if (configObj && typeof configObj === 'object') {
      if (typeof configObj.mikumod_local_paths === 'string') {
        const pathsMap = JSON.parse(configObj.mikumod_local_paths) as Record<string, unknown>
        for (const p of Object.values(pathsMap || {})) {
          if (typeof p === 'string') {
            const normalized = normalizeBaseDir(p)
            if (normalized && !isBlockedSystemDir(normalized)) authorizedBaseDirs.add(normalized)
          }
        }
      }
      if (typeof configObj.mikumod_desktop_settings === 'string') {
        const settings = JSON.parse(configObj.mikumod_desktop_settings) as { downloadDirectory?: unknown }
        if (typeof settings?.downloadDirectory === 'string' && settings.downloadDirectory.trim()) {
          const normalized = normalizeBaseDir(settings.downloadDirectory)
          if (normalized && !isBlockedSystemDir(normalized)) authorizedBaseDirs.add(normalized)
        }
      }
    }
  } catch {}
}

function saveAuthorizedBaseDirs() {
  try { fs.writeFileSync(getAuthorizedBaseDirsPath(), JSON.stringify([...authorizedBaseDirs].sort(), null, 2), 'utf-8') } catch {}
}

export function authorizeBaseDir(dirPath: string) {
  const normalized = normalizeBaseDir(dirPath)
  if (!normalized || isBlockedSystemDir(normalized)) return null
  const paths = getDesktopPaths()
  if (normalizeExactFileKey(normalized) === normalizeExactFileKey(paths.appDir)) return null
  if (isInside(paths.certsDir, normalized)) return null
  authorizedBaseDirs.add(normalized)
  saveAuthorizedBaseDirs()
  return normalized
}

function normalizeExactFileKey(filePath: string) {
  const resolved = path.normalize(path.resolve(filePath))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function authorizeFile(filePath: string) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null
  const normalized = path.normalize(path.resolve(filePath))
  if (normalized === path.parse(normalized).root) return null
  const paths = getDesktopPaths()
  if (isInside(paths.certsDir, normalized)) return null
  const lower = normalized.toLowerCase()
  const blocked = BLOCKED_SYSTEM_DIR_PREFIXES.some((prefix) => {
    const p = prefix.toLowerCase()
    return lower === p || lower.startsWith(p + path.sep)
  })
  if (blocked) return null
  authorizedFiles.add(normalizeExactFileKey(normalized))
  return normalized
}

function getSafeBaseDirs() {
  const paths = getDesktopPaths()
  return [
    path.normalize(paths.dataDir),
    path.normalize(paths.modsDir),
    path.normalize(paths.backupsDir),
    ...(paths.frameworksDir ? [path.normalize(paths.frameworksDir)] : []),
    path.normalize(app.getPath('userData')),
    path.normalize(app.getPath('downloads')),
    path.normalize(app.getPath('temp')),
    ...authorizedBaseDirs,
  ]
}

function isInside(base: string, target: string) {
  const normalizeForCompare = (p: string) => {
    const resolved = path.normalize(path.resolve(p))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const normalizedBase = normalizeForCompare(base)
  const normalizedTarget = normalizeForCompare(target)
  const prefix = normalizedBase.endsWith(path.sep) ? normalizedBase : normalizedBase + path.sep
  return normalizedTarget === normalizedBase || normalizedTarget.startsWith(prefix)
}

export function isPathAllowed(targetPath: string | undefined) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return false
  const paths = getDesktopPaths()
  // 运行时现算：initializeDesktopPaths 会重设 dataDir，模块顶层求值会指向错误的默认目录
  const protectedDirs = [paths.certsDir]
  if (protectedDirs.some(dir => isInside(dir, targetPath))) return false
  if (authorizedFiles.has(normalizeExactFileKey(targetPath))) return true
  const baseDirs = getSafeBaseDirs()
  return baseDirs.some(base => isInside(base, targetPath))
}

export function isDataFilePathAllowed(targetPath: string | undefined, options?: { forWrite?: boolean }) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return false
  const paths = getDesktopPaths()
  // 非便携回退时 mods/backups/frameworks 挂在 dataDir 下，通用配置读写 IPC 必须排除这些子树以防覆写框架可执行文件
  const excludedSubtrees = [
    paths.certsDir,
    paths.modsDir,
    paths.backupsDir,
    ...(paths.frameworksDir ? [paths.frameworksDir] : []),
  ]
  if (excludedSubtrees.some(dir => isInside(dir, targetPath))) return false

  const dataRoots = [path.normalize(paths.dataDir), path.normalize(app.getPath('userData'))]
  const insideData = dataRoots.some(root => {
    const normalizedRoot = normalizeExactFileKey(root)
    const normalizedTarget = normalizeExactFileKey(targetPath)
    return normalizedTarget !== normalizedRoot && isInside(root, targetPath)
  })
  if (!insideData) return false

  if (options?.forWrite) {
    const ext = path.extname(targetPath).toLowerCase()
    if (BLOCKED_WRITE_EXTENSIONS.has(ext)) return false
  }
  return true
}
