import type { DownloadResumeData } from "@shared/electron-api"
import { XXMI_GAME_ID, XXMI_GAME_NAME, XXMI_IMPORT_MARKER, XXMI_MOD_NUMBER } from "@shared/xxmi"

export { XXMI_GAME_ID, XXMI_GAME_NAME, XXMI_IMPORT_MARKER, XXMI_MOD_NUMBER }

export interface DownloadTask {
  id: string
  name: string
  gameId?: string
  game: string
  url: string
  fileName?: string
  archiveFileName?: string
  size: string
  status: "downloading" | "paused" | "done" | "error"
  progress: number
  speed?: string
  savePath?: string
  error?: string
  imported?: boolean
  managedModId?: string
  installed?: boolean
  installedPath?: string
  platformModId?: string
  platformVersionId?: string
  modNumber?: string
  modStorageId?: string
  autoInstallGamePath?: string
  autoInstallAfterTaskIds?: string[]
  conflicts?: string[]
  installing?: boolean
  resumeData?: DownloadResumeData
  manuallyPaused?: boolean
  versionString?: string
  fileHash?: string
  expiresAt?: number
}
