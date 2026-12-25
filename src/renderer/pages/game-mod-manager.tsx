import type { ManagedModSummary } from "@shared/electron-api"
import { isXxmiManagedGameName } from "@shared/xxmi"
import {
  AlertTriangle,
  Archive,
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  FolderDown,
  FolderOpen,
  Gamepad2,
  Loader2,
  Package,
  Play,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  TrendingUp,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { AnimatedNumber, SmoothImage } from "@/components/ui/motion-primitives"
import { useDownloadStore } from "@/download/download-store"
import { queueOneClickInstallByModNumber, showOneClickInstallError } from "@/download/mod-install"
import { fetchModsByGame } from "@/lib/api"
import { showConfirm } from "@/lib/confirm"
import { getErrorMessage } from "@/lib/error"
import { cn, staggerStyle } from "@/lib/utils"

interface GameModManagerPageProps {
  gameId: string
  gameName: string
  coverImage?: string
  localPath: string | undefined
  onSetPath: (gameId: string) => Promise<string | null | undefined>
  onNavigate: (tab: string) => void
}

interface PlatformLibraryMod {
  id: string
  title: string
  mod_number?: string | number
  game?: {
    id?: string
  } | null
  game_id?: string
  author?: {
    username?: string | null
  } | null
  media?: {
    thumbnail_url?: string | null
  } | null
  download_count?: number
  latest_version?: string | null
  latest_version_id?: string | null
  tags?: string[] | null
}

type NoticeTone = "default" | "success" | "error"
const PLATFORM_MOD_PAGE_SIZE = 100

function formatDate(value?: string | null) {
  if (!value) return "-"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

export function GameModManagerPage({
  gameId,
  gameName,
  coverImage,
  localPath,
  onSetPath,
  onNavigate,
}: GameModManagerPageProps) {
  const [mods, setMods] = useState<PlatformLibraryMod[]>([])
  const [managedMods, setManagedMods] = useState<ManagedModSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isManagedLoading, setIsManagedLoading] = useState(true)
  const [managedStateCorrupted, setManagedStateCorrupted] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null)
  const downloadTasks = useDownloadStore.useStore()

  const loadManagedMods = useCallback(async () => {
    setIsManagedLoading(true)
    try {
      const items = await window.electronAPI.listManagedMods({ gameId, gameName })
      setManagedMods(items)
      setManagedStateCorrupted(false)
    } catch (error) {
      console.error("Failed to load managed mods:", error)
      setManagedMods([])
      const message = getErrorMessage(error, "加载本地模组失败")
      setManagedStateCorrupted(message.includes("状态文件损坏"))
      setNotice({ tone: "error", text: message })
    } finally {
      setIsManagedLoading(false)
    }
  }, [gameId, gameName])

  const resetManagedState = useCallback(async () => {
    const confirmed = await showConfirm({
      title: "重置模组状态",
      message:
        "当前状态文件已损坏。重置会把损坏文件改名保留（不会删除），再创建一个空的状态记录。\n重置后，记录已丢失的已安装模组将无法通过本工具卸载，需要手动处理游戏目录。",
      confirmText: "重置状态",
      cancelText: "取消",
    })
    if (!confirmed) return
    const result = await window.electronAPI.resetManagedModState({ gameId, gameName })
    if (!result.ok) {
      setNotice({ tone: "error", text: result.error || "重置状态失败" })
      return
    }
    setNotice({ tone: "success", text: "状态已重置，损坏文件已保留" })
    await loadManagedMods()
  }, [gameId, gameName, loadManagedMods])

  useEffect(() => {
    let isActive = true

    if (gameId.startsWith("custom:")) {
      setMods([])
      setIsLoading(false)
      return () => {
        isActive = false
      }
    }

    setIsLoading(true)
    fetchModsByGame(gameId, { page: 1, limit: PLATFORM_MOD_PAGE_SIZE })
      .then((res) => {
        if (!isActive) return
        setMods(res.mods as PlatformLibraryMod[])
      })
      .catch((error) => {
        if (!isActive) return
        console.error("Failed to fetch mods:", error)
        setMods([])
      })
      .finally(() => {
        if (isActive) setIsLoading(false)
      })

    return () => {
      isActive = false
    }
  }, [gameId])

  useEffect(() => {
    void loadManagedMods()
  }, [loadManagedMods])

  const isXxmiGame = useMemo(() => isXxmiManagedGameName(gameName), [gameName])
  const platformById = useMemo(() => new Map(mods.map((m) => [m.id, m])), [mods])
  const platformByNumber = useMemo(
    () =>
      new Map(
        mods
          .filter((m) => m.mod_number !== undefined && m.mod_number !== null)
          .map((m) => [String(m.mod_number), m]),
      ),
    [mods],
  )
  const installedManagedMods = useMemo(() => managedMods.filter((item) => item.installed), [managedMods])
  const availableManagedMods = useMemo(() => managedMods.filter((item) => !item.installed), [managedMods])
  const managedByPlatformId = useMemo(
    () => new Map(managedMods.filter((item) => item.platformModId).map((item) => [item.platformModId!, item])),
    [managedMods],
  )
  const managedByModNumber = useMemo(
    () => new Map(managedMods.filter((item) => item.modNumber).map((item) => [String(item.modNumber), item])),
    [managedMods],
  )

  const getRemotePlatformMod = useCallback(
    (localMod: ManagedModSummary): PlatformLibraryMod | undefined => {
      if (localMod.platformModId && platformById.has(localMod.platformModId)) {
        return platformById.get(localMod.platformModId)
      }
      if (localMod.modNumber && platformByNumber.has(String(localMod.modNumber))) {
        return platformByNumber.get(String(localMod.modNumber))
      }
      return undefined
    },
    [platformById, platformByNumber],
  )

  const hasAvailableUpdate = useCallback((localMod: ManagedModSummary, remote?: PlatformLibraryMod): boolean => {
    if (!remote) return false
    if (remote.latest_version_id && localMod.platformVersionId) {
      return remote.latest_version_id !== localMod.platformVersionId
    }
    if (remote.latest_version && localMod.versionString) {
      return remote.latest_version !== localMod.versionString
    }
    return false
  }, [])

  const installedTaskSignature = useMemo(
    () =>
      downloadTasks
        .filter((task) => task.installed && ((task.gameId && task.gameId === gameId) || task.game === gameName))
        .map((task) => `${task.id}:${task.managedModId || ""}:${task.platformModId || ""}:${task.platformVersionId || ""}`)
        .join("|"),
    [downloadTasks, gameId, gameName],
  )

  useEffect(() => {
    if (!installedTaskSignature) return
    void loadManagedMods()
  }, [installedTaskSignature, loadManagedMods])

  const getLocalPlatformMod = (mod: PlatformLibraryMod) => {
    return managedByPlatformId.get(mod.id) || (mod.mod_number ? managedByModNumber.get(String(mod.mod_number)) : undefined)
  }

  const openModDetail = (modNumber: string | number) => {
    onNavigate(`mod:${modNumber}`)
  }

  const openGameFolder = async () => {
    if (localPath) {
      await window.electronAPI?.openDirectory(localPath)
      return
    }
    await onSetPath(gameId)
  }

  const localPaths: Record<string, string> = localPath ? { [gameId]: localPath } : {}

  const queueInstall = async (mod: PlatformLibraryMod) => {
    if (!mod.mod_number) {
      openModDetail(mod.mod_number || mod.id)
      return
    }
    try {
      await queueOneClickInstallByModNumber({
        modNumber: mod.mod_number,
        resolveGamePath: async (gid) => localPaths[gid] || localPath || (await onSetPath(gid)),
      })
    } catch (error) {
      showOneClickInstallError(error)
    }
  }

  const handleImportArchive = async () => {
    const sourcePath = await window.electronAPI?.selectModFile()
    if (!sourcePath) return

    setBusyAction("import-archive")
    try {
      await window.electronAPI.importExternalMod({
        gameId,
        gameName,
        sourcePath,
        sourceType: "archive",
      })
      await loadManagedMods()
      setNotice({ tone: "success", text: "压缩包模组已导入" })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "导入压缩包失败") })
    } finally {
      setBusyAction(null)
    }
  }

  const handleImportFolder = async () => {
    const sourcePath = await window.electronAPI?.selectDirectory()
    if (!sourcePath) return

    setBusyAction("import-folder")
    try {
      await window.electronAPI.importExternalMod({
        gameId,
        gameName,
        sourcePath,
        sourceType: "folder",
      })
      await loadManagedMods()
      setNotice({ tone: "success", text: "文件夹模组已导入" })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "导入文件夹失败") })
    } finally {
      setBusyAction(null)
    }
  }

  const handleInstallManaged = async (modId: string) => {
    if (!localPath && !isXxmiGame) {
      await onSetPath(gameId)
      setNotice({ tone: "default", text: "请先设置游戏目录后再安装模组" })
      return
    }

    setBusyAction(`install:${modId}`)
    try {
      const result = await window.electronAPI.installManagedMod({
        gameId,
        gameName,
        modId,
        gamePath: localPath || "",
      })

      if (!result.ok) {
        setNotice({ tone: "error", text: result.error || "安装失败" })
        return
      }

      await loadManagedMods()
      setNotice({
        tone: result.conflicts.length > 0 ? "default" : "success",
        text:
          result.conflicts.length > 0
            ? `安装完成，检测到 ${result.conflicts.length} 个冲突文件，已按后安装优先覆盖`
            : `安装完成，共部署 ${result.installedPaths} 个文件`,
      })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "安装失败") })
    } finally {
      setBusyAction(null)
    }
  }

  const handleUninstallManaged = async (modId: string, force = false) => {
    if (!localPath && !isXxmiGame) {
      await onSetPath(gameId)
      setNotice({ tone: "default", text: "请先设置游戏目录后再卸载模组" })
      return
    }

    setBusyAction(`uninstall:${modId}`)
    try {
      const result = await window.electronAPI.uninstallManagedMod({
        gameId,
        gameName,
        modId,
        gamePath: localPath || "",
        force,
      })

      if (!result.ok) {
        const errText = result.error || "卸载失败"
        const canForceRecover =
          !force &&
          (errText.includes("已被外部修改") || errText.includes("已丢失") || errText.includes("恢复源文件缺失"))
        if (canForceRecover) {
          setBusyAction(null)
          const confirmed = await showConfirm({
            title: "检测到游戏文件变更",
            message: `${errText}\n\n这通常是因为游戏官方更新覆盖了模组文件。是否强制解除该模组记录并保留已被游戏更新的文件？`,
            confirmText: "强制清理并卸载",
            cancelText: "取消",
          })
          if (confirmed) {
            await handleUninstallManaged(modId, true)
          }
          return
        }
        setNotice({ tone: "error", text: errText })
        return
      }

      await loadManagedMods()
      setNotice({ tone: "success", text: `卸载完成，已恢复 ${result.restoredPaths} 个路径` })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "卸载失败") })
    } finally {
      setBusyAction(null)
    }
  }

  const handleToggleEnabled = async (mod: ManagedModSummary) => {
    const nextEnabled = mod.enabled === false
    setBusyAction(`toggle:${mod.id}`)
    try {
      const result = await window.electronAPI.toggleManagedModEnabled({
        gameId,
        gameName,
        modId: mod.id,
        enabled: nextEnabled,
      })
      if (!result.ok) {
        setNotice({ tone: "error", text: result.error || "切换模组状态失败" })
        return
      }
      await loadManagedMods()
      setNotice({ tone: "success", text: nextEnabled ? `已启用「${mod.name}」` : `已临时禁用「${mod.name}」` })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "切换模组状态失败") })
    } finally {
      setBusyAction(null)
    }
  }

  const handleDeleteManaged = async (modId: string) => {
    const mod = managedMods.find((m) => m.id === modId)
    const confirmed = await showConfirm({
      title: "删除本地模组",
      message: `确定要删除「${mod?.name || modId}」吗？\n这会同时删除本地库目录和模组记录，不可恢复。`,
      confirmText: "删除",
      cancelText: "取消",
    })
    if (!confirmed) return

    setBusyAction(`delete:${modId}`)
    try {
      const result = await window.electronAPI.deleteManagedMod({ gameId, gameName, modId })
      if (!result.ok) {
        setNotice({ tone: "error", text: result.error || "删除失败" })
        return
      }
      await loadManagedMods()
      setNotice({ tone: "success", text: "已删除本地模组记录及文件" })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "删除失败") })
    } finally {
      setBusyAction(null)
    }
  }

  const handleLaunchGame = async () => {
    setBusyAction("launch")
    try {
      if (!localPath) {
        setNotice({ tone: "default", text: "请先设置游戏目录" })
        return
      }
      const result = await window.electronAPI?.xxmiLaunchGame?.(gameName, localPath)
      if (!result?.success) {
        setNotice({ tone: "error", text: result?.error || "启动失败" })
        return
      }
      setNotice({ tone: "success", text: "游戏已启动（XXMI 模式）" })
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error, "启动失败") })
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="relative h-[280px] w-full shrink-0 overflow-hidden bg-surface-well">
        <SmoothImage
          src={coverImage}
          alt={gameName}
          className="h-full w-full object-cover"
          fallback={
            <div className="absolute inset-0 flex items-center justify-center bg-card">
              <Gamepad2 className="h-16 w-16 text-subtle opacity-30" />
            </div>
          }
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-background/70 to-background" />
        <div className="absolute right-0 bottom-0 left-0 px-8 pb-6">
          <div className="mx-auto max-w-[1200px]">
            <h1 className="mb-4 text-2xl font-semibold text-foreground">{gameName}</h1>
            <div className="flex flex-wrap items-center gap-3.5">
              <Button
                size="lg"
                className="rounded-xl px-6"
                onClick={() => void handleLaunchGame()}
                disabled={busyAction === "launch"}
              >
                {busyAction === "launch" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                启动游戏
              </Button>
              {localPath ? (
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card/85 px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border-hover hover:text-foreground"
                  onClick={() => void openGameFolder()}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-success" />
                  <span className="max-w-[360px] truncate" title={localPath}>
                    {localPath}
                  </span>
                </button>
              ) : (
                <Button variant="outline" onClick={() => void onSetPath(gameId)}>
                  <FolderOpen className="h-4 w-4" />
                  设置游戏目录
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="sticky top-0 z-10 border-y border-border bg-background/95 px-6 py-3">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-foreground">本地模组库</span>
            <span className="tabular rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              已装 <AnimatedNumber value={installedManagedMods.length} /> / 待装{" "}
              <AnimatedNumber value={availableManagedMods.length} />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {managedStateCorrupted ? (
              <Button
                size="sm"
                variant="outline"
                className="border-destructive-line text-destructive hover:bg-destructive-soft"
                onClick={() => void resetManagedState()}
                disabled={isManagedLoading}
              >
                重置状态
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => void loadManagedMods()} disabled={isManagedLoading}>
              <RefreshCw className={cn("h-3.5 w-3.5", isManagedLoading && "animate-spin")} />
              刷新
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleImportArchive()}
              disabled={busyAction === "import-archive"}
            >
              {busyAction === "import-archive" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              导入压缩包
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleImportFolder()}
              disabled={busyAction === "import-folder"}
            >
              {busyAction === "import-folder" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FolderDown className="h-3.5 w-3.5" />
              )}
              导入文件夹
            </Button>
            <Button size="sm" variant="outline" onClick={() => onNavigate("mods")}>
              <Plus className="h-3.5 w-3.5" />
              去模组库
            </Button>
            {localPath ? (
              <Button size="sm" variant="outline" onClick={() => void openGameFolder()}>
                <FolderOpen className="h-3.5 w-3.5" />
                打开目录
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex-1 px-6 pb-8">
        <div className="mx-auto max-w-[1200px] space-y-6 pt-6">
          {notice ? (
            <div
              className={cn(
                "motion-toast-in flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs",
                notice.tone === "error"
                  ? "border-destructive-line bg-destructive-soft text-destructive"
                  : notice.tone === "success"
                    ? "border-success-line bg-success-soft text-success"
                    : "border-brand-line bg-brand-soft text-brand",
              )}
            >
              {notice.tone === "error" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{notice.text}</span>
            </div>
          ) : null}

          <section className="space-y-4">
            {isManagedLoading ? (
              <div className="surface-panel flex flex-col items-center justify-center gap-3 p-10 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="text-sm">正在加载本地模组库...</p>
              </div>
            ) : managedMods.length === 0 ? (
              <div className="surface-panel flex flex-col items-center justify-center gap-3 p-10 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-secondary">
                  <Package className="h-5 w-5 text-subtle" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">还没有导入任何本地模组</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    可导入本地压缩包、文件夹，或从下方模组库一键部署
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
                {managedMods.map((mod, idx) => {
                  const isInstalling = busyAction === `install:${mod.id}`
                  const isUninstalling = busyAction === `uninstall:${mod.id}`
                  const isToggling = busyAction === `toggle:${mod.id}`
                  const isDeleting = busyAction === `delete:${mod.id}`
                  const isBusy = isInstalling || isUninstalling || isToggling || isDeleting
                  const remoteMod = getRemotePlatformMod(mod)
                  const updateReady = hasAvailableUpdate(mod, remoteMod)
                  const isEnabled = mod.installed && mod.enabled !== false

                  return (
                    <div
                      key={mod.id}
                      style={staggerStyle(idx)}
                      className="surface-card-interactive motion-stagger space-y-3.5 rounded-2xl p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="truncate text-sm font-semibold text-foreground">{mod.name}</h4>
                            {mod.versionString ? (
                              <span className="tabular rounded-full border border-border bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                                v{mod.versionString}
                              </span>
                            ) : null}
                            {updateReady && remoteMod?.latest_version ? (
                              <span className="motion-pop tabular rounded-full border border-brand-line bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                                可更新至 v{remoteMod.latest_version}
                              </span>
                            ) : null}
                          </div>
                          <p className="tabular mt-1 text-xs text-muted-foreground">
                            来源 {mod.sourceType === "archive" ? "压缩包" : mod.sourceType === "folder" ? "文件夹" : "平台下载"}
                            <span className="mx-2 text-subtle">/</span>
                            文件 {mod.fileCount}
                            <span className="mx-2 text-subtle">/</span>
                            导入于 {formatDate(mod.importedAt)}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium",
                            !mod.installed
                              ? "border-border bg-secondary text-muted-foreground"
                              : isEnabled
                                ? "border-success-line bg-success-soft text-success"
                                : "border-warning-line bg-warning-soft text-warning",
                          )}
                        >
                          {!mod.installed ? "未安装" : isEnabled ? "已启用" : "已禁用"}
                        </span>
                      </div>

                      {mod.conflictCount > 0 ? (
                        <div className="space-y-1 rounded-xl border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning">
                          <div className="flex items-center gap-1.5 font-medium">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>检测到 {mod.conflictCount} 个冲突文件</span>
                          </div>
                          <div className="line-clamp-2 opacity-85">{mod.conflicts.slice(0, 4).join("，")}</div>
                        </div>
                      ) : null}

                      <div className="flex items-center justify-between gap-3 text-xs text-subtle">
                        <span className="truncate font-mono" title={mod.libraryPath}>
                          {mod.libraryPath}
                        </span>
                        {updateReady && remoteMod ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 border-brand-line px-2.5 text-xs text-brand hover:bg-brand-soft"
                            onClick={() => void queueInstall(remoteMod)}
                            disabled={isBusy}
                          >
                            <ArrowUpCircle className="h-3.5 w-3.5" />
                            一键更新
                          </Button>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void window.electronAPI?.openDirectory(mod.libraryPath)}
                          disabled={isDeleting}
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          库目录
                        </Button>
                        {mod.installed && isXxmiGame ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleToggleEnabled(mod)}
                            disabled={isBusy}
                          >
                            {isToggling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
                            {isEnabled ? "临时禁用" : "启用"}
                          </Button>
                        ) : mod.installed ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleInstallManaged(mod.id)}
                            disabled={(!localPath && !isXxmiGame) || isBusy}
                          >
                            {isInstalling ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            重装
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => void handleInstallManaged(mod.id)}
                            disabled={(!localPath && !isXxmiGame) || isBusy}
                          >
                            {isInstalling ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            安装
                          </Button>
                        )}
                        {mod.installed ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-destructive hover:border-destructive-line hover:bg-destructive-soft hover:text-destructive"
                            onClick={() => void handleUninstallManaged(mod.id)}
                            disabled={(!localPath && !isXxmiGame) || isBusy}
                          >
                            {isUninstalling ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                            卸载
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-destructive hover:border-destructive-line hover:bg-destructive-soft hover:text-destructive"
                            onClick={() => void handleDeleteManaged(mod.id)}
                            disabled={isBusy}
                          >
                            {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            删除
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-foreground">平台推荐模组</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">一键部署到当前游戏目录，自动解析前置依赖</p>
              </div>
              <span className="tabular rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
                已匹配 <AnimatedNumber value={mods.length} /> 个
              </span>
            </div>

            {isLoading ? (
              <div className="surface-panel flex flex-col items-center justify-center gap-3 p-10 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="text-sm">正在加载模组...</p>
              </div>
            ) : mods.length === 0 ? (
              <div className="surface-panel flex flex-col items-center justify-center gap-4 p-10 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-secondary">
                  <Package className="h-5 w-5 text-subtle" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">暂无该游戏的平台模组</p>
                  <p className="mt-1 text-xs text-muted-foreground">前往模组库探索更多游戏模组</p>
                </div>
                <Button size="pill" onClick={() => onNavigate("mods")}>
                  <Plus className="h-4 w-4" />
                  去模组库浏览
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
                {mods.map((mod, idx) => {
                  const localMod = getLocalPlatformMod(mod)

                  return (
                    <div
                      key={mod.id}
                      style={staggerStyle(idx)}
                      className="surface-card-interactive motion-stagger group flex flex-col overflow-hidden rounded-2xl"
                    >
                      <button
                        type="button"
                        className="w-full cursor-pointer text-left"
                        onClick={() => openModDetail(mod.mod_number || mod.id)}
                      >
                        <div className="relative aspect-video overflow-hidden bg-surface-well">
                          <SmoothImage
                            src={mod.media?.thumbnail_url || undefined}
                            alt={mod.title}
                            className="h-full w-full object-cover transition-transform duration-350 ease-(--ease-spring) group-hover:scale-[1.035]"
                            fallback={
                              <div className="absolute inset-0 flex items-center justify-center text-subtle">
                                <Package className="h-7 w-7 opacity-40" />
                              </div>
                            }
                          />
                          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
                        </div>
                      </button>

                      <div className="flex flex-1 flex-col space-y-2.5 p-4">
                        <button
                          type="button"
                          className="w-full cursor-pointer text-left"
                          onClick={() => openModDetail(mod.mod_number || mod.id)}
                        >
                          <h3 className="line-clamp-1 text-sm font-semibold text-foreground transition-colors group-hover:text-white">
                            {mod.title}
                          </h3>
                        </button>
                        <div className="tabular flex items-center justify-between text-xs text-muted-foreground">
                          <span className="truncate">{mod.author?.username || "匿名作者"}</span>
                          <span className="flex shrink-0 items-center gap-1">
                            <TrendingUp className="h-3 w-3" />
                            {(mod.download_count || 0).toLocaleString()}
                          </span>
                        </div>
                        {(mod.tags || []).length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {(mod.tags || []).slice(0, 3).map((tag: string) => (
                              <span
                                key={tag}
                                className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <div className="mt-auto grid grid-cols-2 gap-2 pt-2">
                          <Button variant="outline" size="sm" onClick={() => openModDetail(mod.mod_number || mod.id)}>
                            <ExternalLink className="h-3.5 w-3.5" />
                            详情
                          </Button>
                          <Button
                            size="sm"
                            onClick={() =>
                              localMod && !localMod.installed
                                ? void handleInstallManaged(localMod.id)
                                : void queueInstall(mod)
                            }
                            disabled={localMod?.installed}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {localMod?.installed ? "已安装" : localMod ? "安装" : "一键安装"}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
