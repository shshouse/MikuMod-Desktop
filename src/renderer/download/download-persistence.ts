import type { DownloadResumeData, MultiDownloadSegment } from "@shared/electron-api"
import { getDesktopSettings, persistKey } from "@/lib/desktop-config"
import { XXMI_GAME_ID, XXMI_MOD_NUMBER, type DownloadTask } from "./download-types"

export const TASKS_STORAGE_KEY = "mikumod_desktop_download_tasks"
const MOD_STORAGE_ID_PATTERN = /^[A-Za-z0-9]{12}$/
const ARCHIVE_EXTENSION_PATTERN = /\.(zip|rar|7z)$/i

export function sanitizeDownloadSegment(value: unknown, fallback = "Unknown") {
  const normalized = String(value || "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 80)

  return normalized || fallback
}

function normalizeModStorageId(value: unknown) {
  const raw = String(value || "").trim()
  const stem = raw.replace(ARCHIVE_EXTENSION_PATTERN, "")
  return MOD_STORAGE_ID_PATTERN.test(stem) ? stem : undefined
}

function extractModFolderFromPath(pathname: string) {
  let normalizedPath = pathname
  try {
    normalizedPath = decodeURIComponent(pathname)
  } catch {
    normalizedPath = pathname
  }

  const segments = normalizedPath.replace(/^\/+/, "").split("/").filter(Boolean)
  const modsIndex = segments.findIndex((segment) => segment === "mods")
  if (modsIndex === -1) return undefined
  return normalizeModStorageId(segments[modsIndex + 1])
}

function extractModFolderFromUrl(value: unknown) {
  if (typeof value !== "string" || !value) return undefined
  try {
    return extractModFolderFromPath(new URL(value).pathname)
  } catch {
    return extractModFolderFromPath(value)
  }
}

export function resolveDownloadModFolder(task: Partial<DownloadTask> & { url: string }) {
  if (task.modNumber) return sanitizeDownloadSegment(task.modNumber)
  return (
    extractModFolderFromUrl(task.url) ||
    normalizeModStorageId(task.modStorageId) ||
    sanitizeDownloadSegment(task.name || task.platformModId)
  )
}

export async function resolveDownloadSaveDir(task: Partial<DownloadTask> & { url: string }): Promise<string> {
  const gameName = sanitizeDownloadSegment(task.game)
  const modFolder = resolveDownloadModFolder(task)
  const versionFolder = task.versionString ? sanitizeDownloadSegment(task.versionString) : undefined
  const versionPath = versionFolder && versionFolder !== "Unknown" ? `${modFolder}\\${versionFolder}` : modFolder
  const settings = getDesktopSettings()
  const isXxmiDownload = String(task.modNumber) === XXMI_MOD_NUMBER || task.gameId === XXMI_GAME_ID

  try {
    if (settings.downloadDirectory) {
      return isXxmiDownload
        ? `${settings.downloadDirectory}\\mods\\XXMI`
        : `${settings.downloadDirectory}\\mods\\${gameName}\\${versionPath}`
    }
    const modsDir = await window.electronAPI.getAppModsDir()
    return isXxmiDownload ? `${modsDir}\\XXMI` : `${modsDir}\\${gameName}\\${versionPath}`
  } catch {
    const baseDir = settings.downloadDirectory || "downloads"
    return isXxmiDownload ? `${baseDir}\\mods\\XXMI` : `${baseDir}\\mods\\${gameName}\\${versionPath}`
  }
}

export function normalizeResumeData(value: unknown): DownloadResumeData | undefined {
  if (!value || typeof value !== "object") {
    return undefined
  }

  const candidate = value as Partial<DownloadResumeData>
  if (
    candidate.version !== 2 ||
    typeof candidate.path !== "string" ||
    typeof candidate.partPath !== "string" ||
    typeof candidate.url !== "string" ||
    typeof candidate.totalLength !== "number" ||
    !Array.isArray(candidate.segments)
  ) {
    return undefined
  }

  const segments = candidate.segments.filter(
    (s): s is MultiDownloadSegment =>
      !!s &&
      typeof s.start === "number" &&
      typeof s.end === "number" &&
      typeof s.received === "number",
  )
  if (segments.length === 0) {
    return undefined
  }

  return {
    version: 2,
    path: candidate.path,
    partPath: candidate.partPath,
    url: candidate.url,
    totalLength: candidate.totalLength,
    expectedSha256: typeof candidate.expectedSha256 === "string" ? candidate.expectedSha256 : null,
    segments,
  }
}

export function isSignedDownloadUrlExpired(url: string, expiresAt?: number, nowMs = Date.now()): boolean {
  const safetyBufferMs = 60_000
  if (typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > 0) {
    return expiresAt * 1000 <= nowMs + safetyBufferMs
  }
  try {
    const parsed = new URL(url)
    const t = Number(parsed.searchParams.get("t"))
    if (Number.isFinite(t) && t > 0) {
      return t * 1000 <= nowMs + safetyBufferMs
    }
  } catch {}
  return false
}

export function normalizePersistedTask(task: Partial<DownloadTask>): DownloadTask {
  const resumeData = normalizeResumeData(task.resumeData)
  const manuallyPaused = task.manuallyPaused === true
  const interrupted = task.status === "downloading" || task.status === "paused" || task.installing === true
  const recoverable = interrupted && !!resumeData
  return {
    id: task.id || "",
    name: task.name || "Unknown",
    gameId: task.gameId,
    game: task.game || "Unknown",
    url: task.url || "",
    fileName: task.fileName,
    archiveFileName: task.archiveFileName,
    size: task.size || "Unknown",
    status: recoverable
      ? "paused"
      : interrupted
        ? "error"
        : task.status === "done" || task.status === "error"
          ? task.status
          : "error",
    progress: typeof task.progress === "number" ? task.progress : 0,
    speed: interrupted ? undefined : task.speed,
    savePath: typeof task.savePath === "string" ? task.savePath : resumeData?.path,
    error: recoverable
      ? undefined
      : interrupted
        ? task.error || "应用已重启，任务未自动恢复，请重新开始下载"
        : task.error,
    imported: task.imported,
    managedModId: task.managedModId,
    installed: task.installed,
    installedPath: task.installedPath,
    platformModId: task.platformModId,
    platformVersionId: task.platformVersionId,
    modNumber: task.modNumber,
    modStorageId: task.modStorageId,
    autoInstallGamePath: task.autoInstallGamePath,
    autoInstallAfterTaskIds: Array.isArray(task.autoInstallAfterTaskIds)
      ? task.autoInstallAfterTaskIds.filter((v): v is string => typeof v === "string" && v.length > 0)
      : undefined,
    conflicts: Array.isArray(task.conflicts)
      ? task.conflicts.filter((item): item is string => typeof item === "string")
      : undefined,
    installing: false,
    resumeData,
    manuallyPaused: recoverable && manuallyPaused ? true : undefined,
    versionString: typeof task.versionString === "string" ? task.versionString : undefined,
    fileHash: typeof task.fileHash === "string" ? task.fileHash : (resumeData?.expectedSha256 ?? undefined),
    expiresAt: typeof task.expiresAt === "number" ? task.expiresAt : undefined,
  }
}

export function persistTasks(tasks: DownloadTask[]) {
  if (typeof window === "undefined") {
    return
  }

  if (tasks.length === 0) {
    window.localStorage.removeItem(TASKS_STORAGE_KEY)
    persistKey(TASKS_STORAGE_KEY, "[]")
    return
  }

  const json = JSON.stringify(tasks)
  window.localStorage.setItem(TASKS_STORAGE_KEY, json)
  persistKey(TASKS_STORAGE_KEY, json)
}

export function recoverTasks(): DownloadTask[] {
  if (typeof window === "undefined") {
    return []
  }

  const storedTasks = window.localStorage.getItem(TASKS_STORAGE_KEY)
  if (!storedTasks) return []
  try {
    const parsed = JSON.parse(storedTasks)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .map((item) => normalizePersistedTask(item as Partial<DownloadTask>))
      .filter((item) => Boolean(item.id && item.url))
  } catch {
    return []
  }
}

export function computeDownloadSpeed(
  lastProgressMap: Map<string, { bytes: number; time: number }>,
  id: string,
  receivedBytes?: number,
) {
  if (!receivedBytes) {
    return undefined
  }

  const now = Date.now()
  const previous = lastProgressMap.get(id)
  lastProgressMap.set(id, { bytes: receivedBytes, time: now })

  if (!previous || now <= previous.time) {
    return undefined
  }

  const diffBytes = receivedBytes - previous.bytes
  const diffSeconds = (now - previous.time) / 1000
  if (diffBytes <= 0 || diffSeconds <= 0) {
    return undefined
  }

  const speedKb = diffBytes / diffSeconds / 1024
  return speedKb >= 1024 ? `${(speedKb / 1024).toFixed(2)} MB/s` : `${speedKb.toFixed(0)} KB/s`
}
