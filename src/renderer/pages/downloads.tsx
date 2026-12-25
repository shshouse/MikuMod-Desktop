import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  Pause,
  Play,
  Trash2,
  XCircle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useDownloadStore } from "@/download/download-store"
import { cn, staggerStyle } from "@/lib/utils"

const statusConfig = {
  downloading: {
    icon: Loader2,
    label: "下载中",
    iconClass: "animate-spin text-brand",
    badgeClass: "border-brand-line bg-brand-soft text-brand",
  },
  paused: {
    icon: Pause,
    label: "已暂停",
    iconClass: "text-warning",
    badgeClass: "border-warning-line bg-warning-soft text-warning",
  },
  done: {
    icon: CheckCircle2,
    label: "已完成",
    iconClass: "text-success",
    badgeClass: "border-success-line bg-success-soft text-success",
  },
  error: {
    icon: XCircle,
    label: "失败",
    iconClass: "text-destructive",
    badgeClass: "border-destructive-line bg-destructive-soft text-destructive",
  },
} as const

export function DownloadsPage() {
  const downloads = useDownloadStore.useStore()
  const store = useDownloadStore.getState()
  const hasDownloading = downloads.some((item) => item.status === "downloading")

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">下载队列</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">多线程断点续传与下载完成后自动安装</p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={downloads.length === 0}
              onClick={() => store.toggleAll(hasDownloading)}
            >
              {hasDownloading ? "全部暂停" : "全部继续"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!downloads.some((d) => d.status === "done")}
              onClick={() => store.clearDone()}
            >
              清空已完成
            </Button>
          </div>
        </div>

        <div className="surface-panel space-y-2.5 p-5">
          {downloads.map((download, idx) => {
            const cfg = statusConfig[download.status]
            const Icon = cfg.icon
            const progressRatio = Math.max(0, Math.min(100, download.progress)) / 100

            return (
              <div
                key={download.id}
                style={staggerStyle(idx)}
                className="surface-card-interactive motion-stagger group flex flex-col gap-3 rounded-2xl bg-background/60 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary">
                      <Icon className={cn("h-4.5 w-4.5", cfg.iconClass)} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-foreground">{download.name}</h3>
                      <p className="tabular mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[11px]">
                          {download.game}
                        </span>
                        <span>大小 {download.size}</span>
                        {download.speed ? <span className="text-brand">{download.speed}</span> : null}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", cfg.badgeClass)}>
                      {cfg.label}
                    </span>

                    {download.installing ? (
                      <span className="rounded-full border border-brand-line bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand">
                        安装中
                      </span>
                    ) : null}

                    {download.installed ? (
                      <span className="rounded-full border border-success-line bg-success-soft px-2.5 py-0.5 text-xs font-medium text-success">
                        已安装
                      </span>
                    ) : null}

                    <div className="flex items-center gap-1">
                      {download.status === "done" && download.savePath && !download.installed ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 hover:text-success"
                          title="安装到游戏目录"
                          onClick={async () => {
                            const gamePath = await window.electronAPI?.selectDirectory()
                            if (gamePath) void store.installToGame(download.id, gamePath)
                          }}
                        >
                          <HardDriveDownload className="h-4 w-4" />
                        </Button>
                      ) : null}
                      {download.status === "done" && download.savePath ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title="打开所在文件夹"
                          onClick={() => void store.openFolder(download.id)}
                        >
                          <FolderOpen className="h-4 w-4" />
                        </Button>
                      ) : null}
                      {download.status === "downloading" ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title="暂停下载"
                          onClick={() => store.pause(download.id)}
                        >
                          <Pause className="h-4 w-4" />
                        </Button>
                      ) : null}
                      {download.status === "paused" || (download.status === "error" && Boolean(download.resumeData)) ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title="继续下载"
                          onClick={() => store.resume(download.id)}
                        >
                          <Play className="h-4 w-4" />
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 hover:text-destructive"
                        title="移除任务"
                        onClick={() => store.cancel(download.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>

                {download.status !== "done" ? (
                  <div className="relative h-2 overflow-hidden rounded-full bg-surface-well">
                    <div
                      className="relative h-full w-full origin-left overflow-hidden rounded-full bg-brand transition-transform duration-200 ease-(--ease-out)"
                      style={{ transform: `scaleX(${progressRatio})` }}
                    >
                      {download.status === "downloading" ? (
                        <div className="motion-sheen absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent" />
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {download.error ? <p className="text-xs text-destructive">{download.error}</p> : null}
                {download.installed && download.conflicts && download.conflicts.length > 0 ? (
                  <p className="text-xs text-warning">
                    安装完成，存在 {download.conflicts.length} 个冲突文件，已按后安装优先覆盖
                  </p>
                ) : null}
              </div>
            )
          })}

          {downloads.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-secondary">
                <Download className="h-5 w-5 text-subtle" />
              </div>
              <p className="text-sm font-medium text-foreground">当前没有下载任务</p>
              <p className="mt-1 text-xs text-muted-foreground">前往模组库选择模组即可开始高速下载</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
