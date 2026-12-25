import type { ElectronAPI, XxmiFrameworkInfo } from "@shared/electron-api"
import { XXMI_MI_GAME_MAP } from "@shared/xxmi"
import { Download, ExternalLink, FolderOpen, Loader2, LogOut, Play, RefreshCcw, Sparkles, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { useDownloadStore } from "@/download/download-store"
import { signOutDesktop } from "@/lib/auth"
import { showToast } from "@/lib/toast"
import { staggerStyle } from "@/lib/utils"

interface SettingsPageProps {
  onNavigate: (tab: string) => void
}

export function SettingsPage({ onNavigate }: SettingsPageProps) {
  const [savedMessage, setSavedMessage] = useState("")

  const [appVersion, setAppVersion] = useState("")
  const [updateStatus, setUpdateStatus] = useState<
    "idle" | "checking" | "available" | "downloading" | "ready" | "not-available" | "error"
  >("idle")
  const [updateInfo, setUpdateInfo] = useState<Awaited<ReturnType<ElectronAPI["updaterCheck"]>>["info"] | null>(null)
  const [updateProgress, setUpdateProgress] = useState(0)
  const [updateError, setUpdateError] = useState("")

  const [xxmiInfo, setXxmiInfo] = useState<XxmiFrameworkInfo | null>(null)
  const [xxmiLoading, setXxmiLoading] = useState(false)
  const [xxmiUninstallConfirm, setXxmiUninstallConfirm] = useState(false)

  const refreshXxmiInfo = useCallback(async () => {
    if (!window.electronAPI?.xxmiGetFrameworkInfo) return
    setXxmiLoading(true)
    try {
      const info = await window.electronAPI.xxmiGetFrameworkInfo()
      setXxmiInfo(info)
    } catch (e) {
      console.error("Failed to get XXMI info:", e)
    } finally {
      setXxmiLoading(false)
    }
  }, [])

  useEffect(() => {
    window.electronAPI
      ?.getAppVersion?.()
      .then((v) => setAppVersion(v || "dev"))
      .catch(() => setAppVersion("dev"))

    void refreshXxmiInfo()

    const unsubscribe = window.electronAPI?.onUpdaterEvent?.((data) => {
      switch (data.type) {
        case "update-available":
          setUpdateStatus("available")
          setUpdateInfo(data.info)
          break
        case "update-not-available":
          setUpdateStatus("not-available")
          break
        case "download-progress":
          setUpdateStatus("downloading")
          setUpdateProgress(data.progress?.percent || 0)
          break
        case "update-downloaded":
          setUpdateStatus("ready")
          break
        case "error":
          setUpdateStatus("error")
          setUpdateError(data.error || "未知错误")
          break
      }
    })
    return () => {
      unsubscribe?.()
    }
  }, [refreshXxmiInfo])

  const clearLocalCache = () => {
    useDownloadStore.getState().reset()
    window.localStorage.removeItem("mikumod_local_paths")
    window.localStorage.removeItem("mikumod_desktop_custom_games")
    setSavedMessage("本地缓存已清理")
    showToast({ message: "本地缓存已清理", type: "success" })
    window.setTimeout(() => setSavedMessage(""), 1800)
  }

  const logout = async () => {
    await signOutDesktop()
    showToast({ message: "已退出登录", type: "success" })
    onNavigate("mods")
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-5 p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-foreground">偏好设置</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">客户端版本更新、加载器框架管理与本地缓存维护</p>
          </div>
          {savedMessage ? (
            <span className="motion-pop rounded-full border border-success-line bg-success-soft px-3 py-1 text-xs font-medium text-success">
              {savedMessage}
            </span>
          ) : null}
        </div>

        <div className="surface-panel motion-stagger overflow-hidden" style={staggerStyle(0)}>
          <div className="flex items-center gap-2.5 border-b border-border px-5 py-3.5">
            <Sparkles className="h-4 w-4 text-foreground" />
            <h3 className="text-sm font-semibold text-foreground">应用更新</h3>
          </div>
          <div className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-foreground">当前版本</p>
                <p className="tabular mt-0.5 font-mono text-xs text-muted-foreground">v{appVersion || "..."}</p>
              </div>

              {updateStatus === "idle" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    setUpdateStatus("checking")
                    setUpdateError("")
                    const result = await window.electronAPI?.updaterCheck?.()
                    if (result && !result.available && result.reason !== undefined) {
                      if (result.reason === "updater-not-available") {
                        setUpdateStatus("not-available")
                      } else {
                        setUpdateStatus("error")
                        setUpdateError(result.reason || "检查失败")
                      }
                    }
                  }}
                >
                  <RefreshCcw className="h-3.5 w-3.5" />
                  检查更新
                </Button>
              ) : null}

              {updateStatus === "checking" ? (
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在检查...
                </span>
              ) : null}

              {updateStatus === "not-available" ? (
                <span className="rounded-full border border-success-line bg-success-soft px-2.5 py-0.5 text-xs font-medium text-success">
                  已是最新版本
                </span>
              ) : null}

              {updateStatus === "available" ? (
                <Button
                  size="sm"
                  onClick={async () => {
                    setUpdateStatus("downloading")
                    await window.electronAPI?.updaterDownload?.()
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  下载更新 {updateInfo?.version ? `v${updateInfo.version}` : ""}
                </Button>
              ) : null}

              {updateStatus === "downloading" ? (
                <div className="flex items-center gap-3">
                  <div className="relative h-2 w-36 overflow-hidden rounded-full bg-surface-well">
                    <div
                      className="relative h-full w-full origin-left overflow-hidden rounded-full bg-brand transition-transform duration-200 ease-(--ease-out)"
                      style={{ transform: `scaleX(${Math.max(0, Math.min(100, updateProgress)) / 100})` }}
                    >
                      <div className="motion-sheen absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent" />
                    </div>
                  </div>
                  <span className="tabular text-xs text-muted-foreground">{Math.round(updateProgress)}%</span>
                </div>
              ) : null}

              {updateStatus === "ready" ? (
                <Button size="sm" onClick={() => window.electronAPI?.updaterInstall?.()}>
                  <Sparkles className="h-3.5 w-3.5" />
                  立即重启安装
                </Button>
              ) : null}

              {updateStatus === "error" ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-destructive">{updateError}</span>
                  <Button variant="outline" size="sm" onClick={() => setUpdateStatus("idle")}>
                    重试
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="surface-panel motion-stagger overflow-hidden" style={staggerStyle(1)}>
          <div className="flex items-center gap-2.5 border-b border-border px-5 py-3.5">
            <Play className="h-4 w-4 text-foreground" />
            <h3 className="text-sm font-semibold text-foreground">XXMI 加载器框架</h3>
            {xxmiInfo?.version ? (
              <span className="tabular rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-xs text-muted-foreground">
                v{xxmiInfo.version}
              </span>
            ) : null}
          </div>
          <div className="space-y-4 p-5">
            {xxmiLoading ? (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : null}

            {!xxmiLoading && !xxmiInfo?.installed ? (
              <div className="py-4 text-center">
                <p className="mb-3 text-sm text-muted-foreground">尚未导入 XXMI 便携加载器包</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    const zipPath = await window.electronAPI?.selectModFile?.()
                    if (!zipPath) return
                    setXxmiLoading(true)
                    try {
                      const result = await window.electronAPI?.xxmiImportPackage?.(zipPath)
                      if (result?.success) {
                        showToast({ message: `XXMI ${result.version ?? ""} 导入成功`, type: "success" })
                        await refreshXxmiInfo()
                      } else {
                        showToast({ message: result?.error || "导入失败", type: "error" })
                      }
                    } catch (e: any) {
                      showToast({ message: e.message || "导入失败", type: "error" })
                    } finally {
                      setXxmiLoading(false)
                    }
                  }}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  导入 XXMI 便携包
                </Button>
              </div>
            ) : null}

            {!xxmiLoading && xxmiInfo?.installed ? (
              <>
                <div className="space-y-2">
                  {xxmiInfo.miStatuses
                    .filter((mi) => mi.installed)
                    .map((mi) => (
                      <div
                        key={mi.runtimeName}
                        className="flex items-center justify-between rounded-xl border border-border bg-background/60 p-3.5"
                      >
                        <div>
                          <p className="text-sm font-medium text-foreground">
                            {XXMI_MI_GAME_MAP[mi.runtimeName] || mi.gameName}
                          </p>
                          <p className="tabular mt-0.5 text-xs text-muted-foreground">
                            {mi.runtimeName} · {mi.modsCount} 个模组
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7.5 text-xs"
                            onClick={async () => {
                              const gameFolder = await window.electronAPI?.xxmiGetGameFolder?.(mi.gameName)
                              if (!gameFolder) {
                                showToast({ message: "请先在游戏管理中设置游戏路径", type: "info" })
                                return
                              }
                              const result = await window.electronAPI?.xxmiCreateShortcut?.(
                                mi.gameName,
                                mi.runtimeName,
                                gameFolder,
                              )
                              if (result?.success) {
                                showToast({ message: "桌面快捷方式已创建", type: "success" })
                              } else {
                                showToast({ message: result?.error || "创建失败", type: "error" })
                              }
                            }}
                          >
                            <ExternalLink className="h-3 w-3" />
                            快捷方式
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="h-7.5 text-xs"
                            onClick={async () => {
                              const gameFolder = await window.electronAPI?.xxmiGetGameFolder?.(mi.gameName)
                              if (!gameFolder) {
                                showToast({ message: "请先在游戏管理中设置游戏路径", type: "info" })
                                return
                              }
                              const result = await window.electronAPI?.xxmiLaunchGame?.(mi.gameName, gameFolder)
                              if (result?.success) {
                                showToast({ message: "游戏已启动", type: "success" })
                              } else {
                                showToast({ message: result?.error || "启动失败", type: "error" })
                              }
                            }}
                          >
                            <Play className="h-3 w-3" />
                            启动
                          </Button>
                        </div>
                      </div>
                    ))}
                </div>
                <div className="border-t border-border pt-3">
                  <Button
                    variant={xxmiUninstallConfirm ? "destructive" : "outline"}
                    size="sm"
                    onClick={async () => {
                      if (!xxmiUninstallConfirm) {
                        setXxmiUninstallConfirm(true)
                        return
                      }
                      setXxmiLoading(true)
                      try {
                        await window.electronAPI?.xxmiUninstall?.()
                        showToast({ message: "XXMI 已卸载", type: "success" })
                        setXxmiUninstallConfirm(false)
                        await refreshXxmiInfo()
                      } catch (e: any) {
                        showToast({ message: e.message || "卸载失败", type: "error" })
                      } finally {
                        setXxmiLoading(false)
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {xxmiUninstallConfirm ? "确认卸载框架" : "卸载 XXMI"}
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        </div>

        <div
          className="motion-stagger overflow-hidden rounded-2xl border border-destructive-line bg-destructive-soft/35"
          style={staggerStyle(2)}
        >
          <div className="border-b border-destructive-line/60 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-destructive">危险操作</h3>
          </div>
          <div className="divide-y divide-destructive-line/50">
            <div className="flex items-center justify-between gap-4 p-5">
              <div>
                <p className="text-sm font-medium text-foreground">清理本地缓存</p>
                <p className="mt-0.5 text-xs text-muted-foreground">清空下载队列记录、本地路径记忆与手动添加的游戏条目</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 border-destructive-line text-destructive hover:bg-destructive-soft hover:text-destructive"
                onClick={clearLocalCache}
              >
                <RefreshCcw className="h-3.5 w-3.5" />
                清理缓存
              </Button>
            </div>

            <div className="flex items-center justify-between gap-4 p-5">
              <div>
                <p className="text-sm font-medium text-foreground">退出登录</p>
                <p className="mt-0.5 text-xs text-muted-foreground">断开当前账号与桌面端的登录会话</p>
              </div>
              <Button variant="destructive" size="sm" className="shrink-0" onClick={() => void logout()}>
                <LogOut className="h-3.5 w-3.5" />
                退出账号
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
