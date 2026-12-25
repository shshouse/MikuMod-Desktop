import { logger } from "@/lib/logger"
import { XXMI_GAME_ID, XXMI_IMPORT_MARKER, type DownloadTask } from "./download-types"

type TaskUpdater = (id: string, updates: Partial<DownloadTask>) => void

export async function importDownloadedTaskToAppMods(
  task: DownloadTask,
  updateTask: TaskUpdater,
): Promise<boolean> {
  if (!task.savePath || task.status !== "done") return false
  try {
    const exists = await window.electronAPI?.fileExists(task.savePath)
    if (!exists) {
      updateTask(task.id, { status: "error", installing: false, error: "下载文件不存在" })
      return false
    }
    updateTask(task.id, { installing: true, error: undefined })
    const imported = await window.electronAPI.importDownloadedMod({
      gameId: task.gameId || XXMI_GAME_ID,
      gameName: task.game,
      sourcePath: task.savePath,
      sourceType: "download",
      modName: task.name,
      platformModId: task.platformModId,
      platformVersionId: task.platformVersionId,
      modNumber: task.modNumber,
      archiveFileName: task.archiveFileName,
      versionString: task.versionString,
    })
    updateTask(task.id, {
      installing: false,
      imported: true,
      managedModId: imported.id,
      installed: true,
      installedPath: undefined,
      error: undefined,
    })
    return true
  } catch (err) {
    logger.error("importToAppMods failed", { download_id: task.id }, err)
    updateTask(task.id, { installing: false, error: err instanceof Error ? err.message : "导入失败" })
    return false
  }
}

export async function installDownloadedTaskToGame(
  task: DownloadTask,
  gamePath: string,
  updateTask: TaskUpdater,
): Promise<boolean> {
  if (!task.savePath || task.status !== "done") return false

  if (gamePath === XXMI_IMPORT_MARKER) {
    return importDownloadedTaskToAppMods(task, updateTask)
  }

  try {
    const exists = await window.electronAPI?.fileExists(task.savePath)
    if (!exists) {
      updateTask(task.id, { status: "error", installing: false, error: "下载文件不存在" })
      return false
    }

    const gameId = task.gameId || `custom:${task.game}`
    updateTask(task.id, { installing: true, error: undefined })

    let shouldInstall = true
    if (!task.managedModId && task.platformModId) {
      const managed = await window.electronAPI.listManagedMods({ gameId, gameName: task.game })
      const prior = managed.find((m) => m.platformModId === task.platformModId)
      if (prior) {
        if (prior.platformVersionId === task.platformVersionId) {
          shouldInstall = !prior.installed
        } else if (prior.installed) {
          const uninstallResult = await window.electronAPI.uninstallManagedMod({
            gameId,
            gameName: task.game,
            modId: prior.id,
            gamePath,
          })
          if (!uninstallResult.ok) {
            updateTask(task.id, { installing: false, error: uninstallResult.error || "旧版本卸载失败" })
            return false
          }
        }
      }
    }

    const imported = task.managedModId
      ? { id: task.managedModId }
      : await window.electronAPI.importDownloadedMod({
          gameId,
          gameName: task.game,
          sourcePath: task.savePath,
          sourceType: "download",
          modName: task.name,
          platformModId: task.platformModId,
          platformVersionId: task.platformVersionId,
          modNumber: task.modNumber,
          archiveFileName: task.archiveFileName,
          versionString: task.versionString,
        })

    if (!shouldInstall) {
      updateTask(task.id, {
        installing: false,
        imported: true,
        managedModId: imported.id,
        installed: true,
        installedPath: gamePath,
        error: undefined,
      })
      return true
    }

    const result = await window.electronAPI.installManagedMod({
      gameId,
      gameName: task.game,
      modId: imported.id,
      gamePath,
    })

    if (!result.ok) {
      updateTask(task.id, { installing: false, error: result.error || "安装失败" })
      return false
    }

    updateTask(task.id, {
      installing: false,
      imported: true,
      managedModId: imported.id,
      installed: true,
      installedPath: gamePath,
      conflicts: result.conflicts,
      error: undefined,
    })
    return true
  } catch (err) {
    logger.error(
      "installToGame failed",
      {
        code: "DL-1001",
        download_id: task.id,
        game_id: task.gameId || `custom:${task.game}`,
        game_name: task.game,
        game_path: gamePath,
        save_path: task.savePath,
      },
      err,
    )
    updateTask(task.id, { installing: false, error: err instanceof Error ? err.message : "安装失败" })
    return false
  }
}
