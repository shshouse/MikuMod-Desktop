import { useSyncExternalStore } from "react"
import type { DownloadResumeData, MultiDownloadSegment } from "@/types/electron"
import { getDownloadToken } from "@/lib/api"
import { getDesktopSettings, persistKey } from "@/lib/desktop-config"
import { importDownloadedMod, installManagedMod, listManagedMods, uninstallManagedMod } from "@/lib/mod-manager"
import { logger } from "@/lib/logger"

export const XXMI_IMPORT_MARKER = "__xxmi_import__"
export const XXMI_GAME_ID = "__xxmi__"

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
  // 用于版本分层目录
  versionString?: string
  fileHash?: string
  expiresAt?: number
}

const TASKS_STORAGE_KEY = "mikumod_desktop_download_tasks"
const MOD_STORAGE_ID_PATTERN = /^[A-Za-z0-9]{12}$/
const ARCHIVE_EXTENSION_PATTERN = /\.(zip|rar|7z)$/i

function sanitizeSegment(value: unknown, fallback = "Unknown") {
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
  try { return extractModFolderFromPath(new URL(value).pathname) } catch { return extractModFolderFromPath(value) }
}

function resolveDownloadModFolder(task: Partial<DownloadTask> & { url: string }) {
  if (task.modNumber) return sanitizeSegment(task.modNumber)
  return extractModFolderFromUrl(task.url)
    || normalizeModStorageId(task.modStorageId)
    || sanitizeSegment(task.name || task.platformModId)
}

function normalizeResumeData(value: unknown): DownloadResumeData | undefined {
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
      typeof s.received === "number"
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

function isSignedDownloadUrlExpired(url: string, expiresAt?: number, nowMs = Date.now()): boolean {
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

function normalizePersistedTask(task: Partial<DownloadTask>): DownloadTask {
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
    status: recoverable ? "paused" : (interrupted ? "error" : (task.status === "done" || task.status === "error" ? task.status : "error")),
    progress: typeof task.progress === "number" ? task.progress : 0,
    speed: interrupted ? undefined : task.speed,
    savePath: typeof task.savePath === "string" ? task.savePath : resumeData?.path,
    error: recoverable ? undefined : (interrupted ? (task.error || "应用已重启，任务未自动恢复，请重新开始下载") : task.error),
    imported: task.imported,
    managedModId: task.managedModId,
    installed: task.installed,
    installedPath: task.installedPath,
    platformModId: task.platformModId,
    platformVersionId: task.platformVersionId,
    modNumber: task.modNumber,
    modStorageId: task.modStorageId,
    autoInstallGamePath: task.autoInstallGamePath,
    autoInstallAfterTaskIds: Array.isArray(task.autoInstallAfterTaskIds) ? task.autoInstallAfterTaskIds.filter((v): v is string => typeof v === "string" && v.length > 0) : undefined,
    conflicts: Array.isArray(task.conflicts) ? task.conflicts.filter((item): item is string => typeof item === "string") : undefined,
    installing: false,
    resumeData,
    manuallyPaused: recoverable && manuallyPaused ? true : undefined,
    versionString: typeof task.versionString === "string" ? task.versionString : undefined,
    fileHash: typeof task.fileHash === "string" ? task.fileHash : (resumeData?.expectedSha256 ?? undefined),
    expiresAt: typeof task.expiresAt === "number" ? task.expiresAt : undefined,
  }
}

function persistTasks(tasks: DownloadTask[]) {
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

function recoverTasks(): DownloadTask[] {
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

class DownloadStore {
  private tasks: DownloadTask[] = recoverTasks()
  private listeners = new Set<() => void>()
  private lastProgressMap = new Map<string, { bytes: number; time: number }>()
  private lastUrlRefreshMap = new Map<string, number>()
  private autoInstallQueueRunning = false

  private async resumeWithFreshUrl(id: string, fallbackResumeData?: DownloadResumeData) {
    if (typeof window === "undefined" || !window.electronAPI) return
    const task = this.tasks.find((item) => item.id === id)
    const resumeData = fallbackResumeData ?? task?.resumeData
    if (!task || !resumeData) return

    let nextResumeData: DownloadResumeData = {
      ...resumeData,
      expectedSha256: task.fileHash || resumeData.expectedSha256 || null,
    }

    if (task.platformModId && isSignedDownloadUrlExpired(nextResumeData.url, task.expiresAt)) {
      try {
        const fresh = await getDownloadToken(task.platformModId, task.platformVersionId)
        const nextHash = task.fileHash || fresh.fileHash || nextResumeData.expectedSha256 || undefined
        nextResumeData = {
          ...nextResumeData,
          url: fresh.url,
          expectedSha256: nextHash ?? null,
        }
        this.lastUrlRefreshMap.set(id, Date.now())
        this.updateTask(id, {
          url: fresh.url,
          expiresAt: fresh.expiresAt,
          fileHash: nextHash,
          resumeData: nextResumeData,
        })
      } catch (err) {
        logger.warn("Failed to refresh expired download URL before resume", { download_id: id }, err)
      }
    }

    await window.electronAPI.resumeDownload(id, nextResumeData)
  }

  private autoResumeRecoverableTasks() {
    if (typeof window === "undefined" || !window.electronAPI) {
      return
    }

    for (const task of this.tasks) {
      if (task.status === "paused" && task.resumeData && task.manuallyPaused !== true) {
        void this.resumeWithFreshUrl(task.id, task.resumeData)
      }
    }
  }

  constructor() {
    if (typeof window !== "undefined" && window.electronAPI) {
      window.electronAPI.onDownloadEvent((data) => {
        const previous = this.tasks.find((item) => item.id === data.id)
        if (data.status !== "downloading") {
          this.lastProgressMap.delete(data.id)
        }

        if (
          data.status === "error" &&
          data.errorCode === "URL_EXPIRED" &&
          data.resumeData &&
          previous?.platformModId
        ) {
          const lastRefresh = this.lastUrlRefreshMap.get(data.id) ?? 0
          if (Date.now() - lastRefresh > 30_000) {
            this.lastUrlRefreshMap.set(data.id, Date.now())
            void (async () => {
              try {
                const fresh = await getDownloadToken(previous.platformModId!, previous.platformVersionId)
                const nextHash = previous.fileHash || fresh.fileHash || data.resumeData?.expectedSha256 || undefined
                const nextResumeData: DownloadResumeData = {
                  ...data.resumeData!,
                  url: fresh.url,
                  expectedSha256: nextHash ?? null,
                }
                this.updateTask(data.id, {
                  status: "downloading",
                  error: undefined,
                  url: fresh.url,
                  expiresAt: fresh.expiresAt,
                  fileHash: nextHash,
                  resumeData: nextResumeData,
                })
                await window.electronAPI?.resumeDownload(data.id, nextResumeData)
                return
              } catch (err) {
                logger.error("Auto refresh expired download URL failed", { download_id: data.id }, err)
                this.updateTask(data.id, {
                  status: "error",
                  error: "下载链接已过期且自动续签失败，请点击继续重试",
                  resumeData: data.resumeData,
                })
              }
            })()
            return
          }
        }

        this.updateTask(data.id, {
          status: data.status,
          progress: typeof data.percent === "number" ? data.percent : (previous?.progress || 0),
          savePath: data.savePath ?? previous?.savePath,
          error: data.status === "error" ? data.error : undefined,
          speed: data.status === "downloading" ? this.computeSpeed(data.id, data.receivedBytes) : undefined,
          resumeData: data.status === "done" ? undefined : (data.resumeData ?? previous?.resumeData),
          manuallyPaused: data.status === "paused"
            ? previous?.manuallyPaused === true
            : undefined,
        })

        if (data.status === "done") {
          this.runAutoInstallQueue()
        }
      })

      this.autoResumeRecoverableTasks()
    }
  }

  getSnapshot = () => this.tasks

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit() {
    this.tasks = [...this.tasks]
    persistTasks(this.tasks)
    this.listeners.forEach((listener) => listener())
  }

  private computeSpeed(id: string, receivedBytes?: number) {
    if (!receivedBytes) {
      return undefined
    }

    const now = Date.now()
    const previous = this.lastProgressMap.get(id)
    this.lastProgressMap.set(id, { bytes: receivedBytes, time: now })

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

  private isAutoInstallReady(task: DownloadTask) {
    if (!task.autoInstallGamePath || task.status !== "done" || task.installed || task.installing) return false
    return (task.autoInstallAfterTaskIds || []).every((id) => this.tasks.find((t) => t.id === id)?.installed === true)
  }

  private runAutoInstallQueue() {
    if (this.autoInstallQueueRunning) return
    this.autoInstallQueueRunning = true
    void (async () => {
      try {
        let progressed = false
        do {
          progressed = false
          for (const task of [...this.tasks]) {
            if (!this.isAutoInstallReady(task)) continue
            const ok = await this.installToGame(task.id, task.autoInstallGamePath!)
            if (!ok) this.updateTask(task.id, { autoInstallGamePath: undefined })
            progressed = ok || progressed
          }
        } while (progressed)
      } finally {
        this.autoInstallQueueRunning = false
        if (this.tasks.some((t) => this.isAutoInstallReady(t))) this.runAutoInstallQueue()
      }
    })()
  }

  private isSameModTask(a: DownloadTask, b: Partial<DownloadTask>) {
    if (!a.platformModId || !b.platformModId || a.platformModId !== b.platformModId) return false
    return !b.platformVersionId || a.platformVersionId === b.platformVersionId
  }

  async addDownload(task: Partial<DownloadTask> & { id: string; url: string }) {
    const existing = this.tasks.find((t) => t.status !== "error" && (t.url === task.url || this.isSameModTask(t, task)))
    if (existing) {
      const merged = {
        autoInstallGamePath: task.autoInstallGamePath || existing.autoInstallGamePath,
        autoInstallAfterTaskIds: [...new Set([...(existing.autoInstallAfterTaskIds || []), ...(task.autoInstallAfterTaskIds || [])])].filter(Boolean) as string[] | undefined,
        platformModId: task.platformModId || existing.platformModId,
        platformVersionId: task.platformVersionId || existing.platformVersionId,
        modNumber: task.modNumber || existing.modNumber,
        archiveFileName: task.archiveFileName || existing.archiveFileName,
      }
      if (merged.autoInstallAfterTaskIds && merged.autoInstallAfterTaskIds.length === 0) merged.autoInstallAfterTaskIds = undefined
      this.updateTask(existing.id, merged)
      this.runAutoInstallQueue()
      return { added: false as const, taskId: existing.id }
    }

    const newTask: DownloadTask = {
      id: task.id,
      name: task.name || "Unknown",
      gameId: task.gameId,
      game: task.game || "Unknown",
      url: task.url,
      fileName: task.fileName,
      size: task.size || "Unknown",
      status: "downloading",
      progress: 0,
      platformModId: task.platformModId,
      platformVersionId: task.platformVersionId,
      modNumber: task.modNumber,
      archiveFileName: task.archiveFileName,
      modStorageId: task.modStorageId,
      autoInstallGamePath: task.autoInstallGamePath,
      autoInstallAfterTaskIds: task.autoInstallAfterTaskIds,
      resumeData: task.resumeData,
      manuallyPaused: task.manuallyPaused,
      versionString: task.versionString,
      fileHash: task.fileHash,
      expiresAt: task.expiresAt,
    }
    this.tasks.push(newTask)
    this.emit()

    if (typeof window !== "undefined" && window.electronAPI) {
      const gameName = sanitizeSegment(task.game)
      const modFolder = resolveDownloadModFolder(task)
      // 版本分层 mods/<game>/<modFolder>/<versionString>/
      const versionFolder = task.versionString ? sanitizeSegment(task.versionString) : undefined
      const versionPath = versionFolder && versionFolder !== "Unknown" ? `${modFolder}\\${versionFolder}` : modFolder
      let saveDir: string
      const settings = getDesktopSettings()
      const isXxmiDownload = String(task.modNumber) === "9" || task.gameId === XXMI_GAME_ID
      try {
        if (settings.downloadDirectory) {
          saveDir = isXxmiDownload
            ? `${settings.downloadDirectory}\\mods\\XXMI`
            : `${settings.downloadDirectory}\\mods\\${gameName}\\${versionPath}`
        } else {
          const modsDir = await window.electronAPI.getAppModsDir()
          if (isXxmiDownload) {
            // XXMI: 直接存 mods/XXMI/, 不做版本分层, 不保留原压缩包名
            saveDir = `${modsDir}\\XXMI`
          } else {
            saveDir = `${modsDir}\\${gameName}\\${versionPath}`
          }
        }
      } catch {
        saveDir = isXxmiDownload
          ? `${settings.downloadDirectory || "downloads"}\\mods\\XXMI`
          : `${settings.downloadDirectory || "downloads"}\\mods\\${gameName}\\${versionPath}`
      }
      void window.electronAPI.startDownload(task.url, task.id, task.fileName, saveDir, task.fileHash)
    }
    return { added: true as const, taskId: task.id }
  }

  updateTask(id: string, updates: Partial<DownloadTask>) {
    const index = this.tasks.findIndex((item) => item.id === id)
    if (index === -1) {
      return
    }

    this.tasks[index] = { ...this.tasks[index], ...updates }
    this.emit()
  }

  pause(id: string) {
    this.lastProgressMap.delete(id)
    this.updateTask(id, { status: "paused", speed: undefined, manuallyPaused: true })
    void window.electronAPI?.pauseDownload(id)
  }

  resume(id: string) {
    const task = this.tasks.find((item) => item.id === id)
    this.updateTask(id, { status: "downloading", error: undefined, manuallyPaused: undefined })
    void this.resumeWithFreshUrl(id, task?.resumeData)
  }

  cancel(id: string) {
    void window.electronAPI?.cancelDownload(id)
    this.lastProgressMap.delete(id)
    this.tasks = this.tasks.filter((item) => item.id !== id)
    this.emit()
  }

  clearDone() {
    for (const task of this.tasks) {
      if (task.status === "done") {
        this.lastProgressMap.delete(task.id)
      }
    }

    this.tasks = this.tasks.filter((item) => item.status !== "done")
    this.emit()
  }

  toggleAll(pause: boolean) {
    for (const task of this.tasks) {
      if (pause && task.status === "downloading") {
        this.pause(task.id)
      }
      if (!pause && task.status === "paused") {
        this.resume(task.id)
      }
    }
  }

  async openFolder(id: string) {
    const task = this.tasks.find((item) => item.id === id)
    if (!task?.savePath) {
      return
    }

    const folderPath = task.savePath.replace(/[\\/][^\\/]+$/, "")
    await window.electronAPI?.openDirectory(folderPath)
  }

  async importToAppMods(id: string) {
    const task = this.tasks.find((item) => item.id === id)
    if (!task?.savePath || task.status !== "done") return false
    try {
      const exists = await window.electronAPI?.fileExists(task.savePath)
      if (!exists) {
        this.updateTask(id, { status: "error", installing: false, error: "下载文件不存在" })
        return false
      }
      this.updateTask(id, { installing: true, error: undefined })
      const imported = await importDownloadedMod({
        gameId: task.gameId || XXMI_GAME_ID,
        gameName: task.game,
        sourcePath: task.savePath,
        sourceType: "download",
        modName: task.name,
        platformModId: task.platformModId,
        platformVersionId: task.platformVersionId,
        modNumber: task.modNumber,
        downloadId: task.id,
        fileName: task.fileName,
        archiveFileName: task.archiveFileName,
        versionString: task.versionString,
      })
      this.updateTask(id, {
        installing: false,
        imported: true,
        managedModId: imported.id,
        installed: true,
        installedPath: undefined,
        error: undefined,
      })
      this.emit()
      return true
    } catch (err) {
      logger.error("importToAppMods failed", { download_id: id }, err)
      this.updateTask(id, { installing: false, error: err instanceof Error ? err.message : "导入失败" })
      return false
    }
  }

  async installToGame(id: string, gamePath: string) {
    const task = this.tasks.find((item) => item.id === id)
    if (!task?.savePath || task.status !== "done") return false

    if (gamePath === XXMI_IMPORT_MARKER) {
      return this.importToAppMods(id)
    }

    try {
      const exists = await window.electronAPI?.fileExists(task.savePath)
      if (!exists) {
        this.updateTask(id, { status: "error", installing: false, error: "下载文件不存在" })
        return false
      }

      const gameId = task.gameId || `custom:${task.game}`
      this.updateTask(id, { installing: true, error: undefined })

      let shouldInstall = true
      if (!task.managedModId && task.platformModId) {
        const managed = await listManagedMods(gameId, task.game)
        const prior = managed.find((m) => m.platformModId === task.platformModId)
        if (prior) {
          if (prior.platformVersionId === task.platformVersionId) {
            shouldInstall = !prior.installed
          } else if (prior.installed) {
            const uninstallResult = await uninstallManagedMod({ gameId, gameName: task.game, modId: prior.id, gamePath })
            if (!uninstallResult.ok) {
              this.updateTask(id, { installing: false, error: uninstallResult.error || "旧版本卸载失败" })
              return false
            }
          }
        }
      }

      const imported = task.managedModId
        ? { id: task.managedModId }
        : await importDownloadedMod({
            gameId,
            gameName: task.game,
            sourcePath: task.savePath,
            sourceType: "download",
            modName: task.name,
            platformModId: task.platformModId,
            platformVersionId: task.platformVersionId,
            modNumber: task.modNumber,
            downloadId: task.id,
            fileName: task.fileName,
            archiveFileName: task.archiveFileName,
            versionString: task.versionString,
          })

      if (!shouldInstall) {
        this.updateTask(id, { installing: false, imported: true, managedModId: imported.id, installed: true, installedPath: gamePath, error: undefined })
        this.emit()
        return true
      }

      const result = await installManagedMod({
        gameId,
        gameName: task.game,
        modId: imported.id,
        gamePath,
      })

      if (!result.ok) {
        this.updateTask(id, { installing: false, error: result.error || "安装失败" })
        return false
      }

      this.updateTask(id, {
        installing: false,
        imported: true,
        managedModId: imported.id,
        installed: true,
        installedPath: gamePath,
        conflicts: result.conflicts,
        error: undefined,
      })
      this.emit()
      return true
    } catch (err) {
      logger.error("installToGame failed", {
        code: "DL-1001",
        download_id: id,
        game_id: task.gameId || `custom:${task.game}`,
        game_name: task.game,
        game_path: gamePath,
        save_path: task.savePath,
      }, err)
      this.updateTask(id, { installing: false, error: err instanceof Error ? err.message : "安装失败" })
      return false
    }
  }

  reset() {
    this.tasks = []
    this.lastProgressMap.clear()
    this.emit()
  }
}

const store = new DownloadStore()

export const useDownloadStore = {
  getState: () => store,
  useStore: () => useSyncExternalStore(store.subscribe, store.getSnapshot),
}
