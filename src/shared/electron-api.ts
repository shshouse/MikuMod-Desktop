import type { XxmiRuntimeName } from './xxmi'

export interface MultiDownloadSegment {
  start: number
  end: number
  received: number
}

export type DownloadErrorCode = 'URL_EXPIRED' | 'HASH_MISMATCH'

export interface DownloadResumeData {
  version: 2
  path: string
  partPath: string
  url: string
  totalLength: number
  expectedSha256?: string | null
  segments: MultiDownloadSegment[]
}

export interface DownloadEvent {
  id: string
  status: 'downloading' | 'paused' | 'done' | 'error'
  receivedBytes?: number
  totalBytes?: number
  percent?: number
  savePath?: string
  error?: string
  errorCode?: DownloadErrorCode
  resumeData?: DownloadResumeData
}

export type AcceleratorProxyMode = 'system' | 'hosts' | null

export interface UpdaterInfo {
  version?: string
  releaseName?: string
  releaseNotes?: string | string[]
  [key: string]: unknown
}

export interface UpdaterProgress {
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  [key: string]: unknown
}

export interface UpdaterEventPayload {
  type: string
  info?: UpdaterInfo
  progress?: UpdaterProgress
  error?: string
}

export interface SteamGame {
  appId: string
  name: string
  installPath: string
}

export interface DetectedGameEntry {
  gameId: string
  name: string
  installPath: string
  exePath: string
}

export type ManagedModSourceType = 'archive' | 'folder' | 'download'

export interface ManagedModSummary {
  id: string
  name: string
  gameId: string
  gameName: string
  sourceType: ManagedModSourceType
  importedAt: string
  installed: boolean
  installedAt?: string | null
  fileCount: number
  conflictCount: number
  conflicts: string[]
  libraryPath: string
  folderName: string
  platformModId?: string | null
  platformVersionId?: string | null
  modNumber?: string | null
  versionString?: string | null
  enabled?: boolean
}

export interface ImportExternalModInput {
  gameId: string
  gameName: string
  sourcePath: string
  sourceType: Exclude<ManagedModSourceType, 'download'>
  modName?: string
  platformModId?: string
  platformVersionId?: string
  modNumber?: string
}

export interface ImportDownloadedModInput {
  gameId: string
  gameName: string
  sourcePath: string
  sourceType: 'download'
  modName?: string
  platformModId?: string
  platformVersionId?: string
  modNumber?: string
  archiveFileName?: string
  versionString?: string
}

export interface InstallManagedModInput {
  gameId: string
  gameName: string
  modId: string
  gamePath: string
}

export interface InstallManagedModResult {
  ok: boolean
  error?: string
  conflicts: string[]
  installedPaths: number
  mod?: ManagedModSummary
}

export interface UninstallManagedModInput {
  gameId: string
  gameName: string
  modId: string
  gamePath: string
  force?: boolean
}

export interface UninstallManagedModResult {
  ok: boolean
  error?: string
  restoredPaths: number
  mod?: ManagedModSummary
}

export interface ToggleManagedModEnabledInput {
  gameId: string
  gameName: string
  modId: string
  enabled: boolean
}

export interface ToggleManagedModEnabledResult {
  ok: boolean
  error?: string
  mod?: ManagedModSummary
}

export interface DeleteManagedModInput {
  gameId: string
  gameName: string
  modId: string
}

export interface DeleteManagedModResult {
  ok: boolean
  error?: string
}

export interface ResetManagedModStateResult {
  ok: boolean
  moved?: string[]
  error?: string
}

export interface XxmiMiStatus {
  runtimeName: XxmiRuntimeName
  gameName: string
  installed: boolean
  modsCount: number
  modsDir: string | null
}

export interface XxmiFrameworkInfo {
  installed: boolean
  version: string | null
  launcherExe: string | null
  frameworksDir: string
  miStatuses: XxmiMiStatus[]
}

export interface ElectronAPI {
  getAppDir: () => Promise<string>
  getAppDataDir: () => Promise<string>
  getAppModsDir: () => Promise<string>
  getAppBackupsDir: () => Promise<string>
  selectDirectory: () => Promise<string | null>
  selectModFile: () => Promise<string | null>
  openDirectory: (path: string) => Promise<void>
  openExternal: (url: string) => Promise<void>
  httpRequest: (url: string, options?: RequestInit & { timeoutMs?: number }) => Promise<{ ok: boolean; status: number; text: string; headers?: Record<string, string> }>
  fileExists: (path: string) => Promise<boolean>
  readFile: (path: string) => Promise<string | null>
  writeFile: (path: string, content: string) => Promise<boolean>
  scanDirectory: (path: string) => Promise<string[]>
  deleteFile: (path: string) => Promise<boolean>
  scanSteamGames: () => Promise<SteamGame[]>
  detectEndfield: () => Promise<DetectedGameEntry[]>
  openLoginWindow: (url: string) => Promise<void>

  updaterCheck: () => Promise<{ available: boolean; info?: UpdaterInfo; reason?: string }>
  updaterDownload: () => Promise<boolean>
  updaterInstall: () => void
  getAppVersion: () => Promise<string>
  onUpdaterEvent: (callback: (data: UpdaterEventPayload) => void) => () => void

  minimize: () => Promise<void>
  maximize: () => Promise<void>
  close: () => Promise<void>
  isMaximized: () => Promise<boolean>
  onDeepLink: (callback: (url: string) => void) => () => void
  onDownloadEvent: (callback: (data: DownloadEvent) => void) => () => void
  startDownload: (url: string, downloadId: string, fileName?: string, saveDir?: string, expectedSha256?: string | null) => Promise<void>
  pauseDownload: (id: string) => Promise<void>
  resumeDownload: (id: string, resumeData?: DownloadResumeData) => Promise<void>
  cancelDownload: (id: string) => Promise<void>

  listManagedMods: (input: { gameId: string; gameName: string }) => Promise<ManagedModSummary[]>
  importExternalMod: (input: ImportExternalModInput) => Promise<ManagedModSummary>
  importDownloadedMod: (input: ImportDownloadedModInput) => Promise<ManagedModSummary>
  installManagedMod: (input: InstallManagedModInput) => Promise<InstallManagedModResult>
  uninstallManagedMod: (input: UninstallManagedModInput) => Promise<UninstallManagedModResult>
  toggleManagedModEnabled: (input: ToggleManagedModEnabledInput) => Promise<ToggleManagedModEnabledResult>
  deleteManagedMod: (input: DeleteManagedModInput) => Promise<DeleteManagedModResult>
  resetManagedModState: (input: { gameId: string; gameName: string }) => Promise<ResetManagedModStateResult>

  acceleratorStatus: () => Promise<{ running: boolean; resolved: Record<string, string>; activeDomains?: string[]; mode?: AcceleratorProxyMode; pacUrl?: string | null }>
  acceleratorSetDomains: (domains: unknown[]) => Promise<{ success: boolean }>
  acceleratorGetDomains: () => Promise<unknown[]>
  acceleratorResolve: (domain: string) => Promise<string | null>
  acceleratorResolveAll: (domains: unknown[]) => Promise<Record<string, string>>
  acceleratorStart: (enabledDomains: unknown[]) => Promise<{ success: boolean; error?: string; warning?: string; hostsMap?: Record<string, string>; mode?: AcceleratorProxyMode; pacUrl?: string }>
  acceleratorStop: () => Promise<{ success: boolean; error?: string; warning?: string }>
  acceleratorRepair: () => Promise<{ success: boolean; error?: string; warning?: string }>
  acceleratorCheckHosts: () => Promise<boolean>
  acceleratorPing: (ip: string) => Promise<number | null>
  acceleratorPingBoth: (domain: string, ip: string) => Promise<{ before: number | null; after: number | null }>

  xxmiImportPackage: (zipPath: string) => Promise<{ success: boolean; launcherPath: string | null; version: string | null; importedMiNames: string[]; error?: string }>
  xxmiGetFrameworkInfo: () => Promise<XxmiFrameworkInfo>
  xxmiWriteGameFolder: (gameName: string, gameFolderPath: string) => Promise<{ success: boolean; error?: string }>
  xxmiGetGameFolder: (gameName: string) => Promise<string | null>
  xxmiLaunchGame: (gameName: string, gameExePath?: string) => Promise<{ success: boolean; error?: string }>
  xxmiGetModsDir: (miName: string) => Promise<string | null>
  xxmiGetAllModsDirs: () => Promise<Record<string, string | null>>
  xxmiUninstall: () => Promise<{ ok: boolean }>
  xxmiCreateShortcut: (gameName: string, miName: string, gameExePath: string) => Promise<{ success: boolean; shortcutPath: string | null; error?: string }>
}
