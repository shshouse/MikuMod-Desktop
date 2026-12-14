export type ManagedModSourceType = "archive" | "folder" | "download"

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
  sourceType: Exclude<ManagedModSourceType, "download">
  modName?: string
  platformModId?: string
  platformVersionId?: string
  modNumber?: string
}

export interface ImportDownloadedModInput {
  gameId: string
  gameName: string
  sourcePath: string
  sourceType: "download"
  modName?: string
  platformModId?: string
  platformVersionId?: string
  modNumber?: string
  downloadId?: string
  fileName?: string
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

export interface UninstallManagedModResult {
  ok: boolean
  error?: string
  restoredPaths: number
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

export async function listManagedMods(gameId: string, gameName: string) {
  return window.electronAPI.listManagedMods({ gameId, gameName })
}

export async function importExternalMod(input: ImportExternalModInput) {
  return window.electronAPI.importExternalMod(input)
}

export async function importDownloadedMod(input: ImportDownloadedModInput) {
  return window.electronAPI.importDownloadedMod(input)
}

export async function installManagedMod(input: InstallManagedModInput) {
  return window.electronAPI.installManagedMod(input)
}

export async function uninstallManagedMod(input: UninstallManagedModInput) {
  return window.electronAPI.uninstallManagedMod(input)
}

export async function toggleManagedModEnabled(input: ToggleManagedModEnabledInput) {
  return window.electronAPI.toggleManagedModEnabled(input)
}

export async function deleteManagedMod(input: DeleteManagedModInput) {
  return window.electronAPI.deleteManagedMod(input)
}

export interface ResetManagedModStateResult {
  ok: boolean
  moved?: string[]
  error?: string
}

/** 状态文件损坏时使用：把损坏文件改名保留，再创建空状态 */
export async function resetManagedModState(gameId: string, gameName: string): Promise<ResetManagedModStateResult> {
  return window.electronAPI.resetManagedModState({ gameId, gameName })
}
