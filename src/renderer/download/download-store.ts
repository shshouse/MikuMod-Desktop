import { useSyncExternalStore } from "react"
import type { DownloadResumeData } from "@shared/electron-api"
import { getDownloadToken } from "@/lib/api"
import { logger } from "@/lib/logger"
import {
  computeDownloadSpeed,
  isSignedDownloadUrlExpired,
  persistTasks,
  recoverTasks,
  resolveDownloadSaveDir,
} from "./download-persistence"
import { importDownloadedTaskToAppMods, installDownloadedTaskToGame } from "./download-post-install"
import { XXMI_GAME_ID, XXMI_IMPORT_MARKER, type DownloadTask } from "./download-types"

export { XXMI_GAME_ID, XXMI_IMPORT_MARKER, type DownloadTask }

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
          speed:
            data.status === "downloading"
              ? computeDownloadSpeed(this.lastProgressMap, data.id, data.receivedBytes)
              : undefined,
          resumeData: data.status === "done" ? undefined : (data.resumeData ?? previous?.resumeData),
          manuallyPaused: data.status === "paused" ? previous?.manuallyPaused === true : undefined,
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

  private isAutoInstallReady(task: DownloadTask) {
    if (!task.autoInstallGamePath || task.status !== "done" || task.installed || task.installing) return false
    return (task.autoInstallAfterTaskIds || []).every(
      (id) => this.tasks.find((t) => t.id === id)?.installed === true,
    )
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
    const existing = this.tasks.find(
      (t) => t.status !== "error" && (t.url === task.url || this.isSameModTask(t, task)),
    )
    if (existing) {
      const merged = {
        autoInstallGamePath: task.autoInstallGamePath || existing.autoInstallGamePath,
        autoInstallAfterTaskIds: [
          ...new Set([...(existing.autoInstallAfterTaskIds || []), ...(task.autoInstallAfterTaskIds || [])]),
        ].filter(Boolean) as string[] | undefined,
        platformModId: task.platformModId || existing.platformModId,
        platformVersionId: task.platformVersionId || existing.platformVersionId,
        modNumber: task.modNumber || existing.modNumber,
        archiveFileName: task.archiveFileName || existing.archiveFileName,
      }
      if (merged.autoInstallAfterTaskIds && merged.autoInstallAfterTaskIds.length === 0) {
        merged.autoInstallAfterTaskIds = undefined
      }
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
      const saveDir = await resolveDownloadSaveDir(task)
      void window.electronAPI.startDownload(task.url, task.id, task.fileName, saveDir, task.fileHash)
    }
    return { added: true as const, taskId: task.id }
  }

  updateTask = (id: string, updates: Partial<DownloadTask>) => {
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
    if (!task) return false
    return importDownloadedTaskToAppMods(task, this.updateTask)
  }

  async installToGame(id: string, gamePath: string) {
    const task = this.tasks.find((item) => item.id === id)
    if (!task) return false
    return installDownloadedTaskToGame(task, gamePath, this.updateTask)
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
