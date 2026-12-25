import { XXMI_MOD_NUMBER } from "@shared/xxmi"
import { formatDistanceToNow } from "date-fns"
import { zhCN } from "date-fns/locale"
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  GitBranch,
  Loader2,
  MessageSquare,
  Package,
  ThumbsUp,
  Trash2,
  User,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  AnimatedNumber,
  SlidingUnderlineTabs,
  SmoothImage,
  type SegmentedOption,
} from "@/components/ui/motion-primitives"
import { useDownloadStore, XXMI_GAME_ID } from "@/download/download-store"
import { queueOneClickInstall, queueXxmiInstall, showOneClickInstallError } from "@/download/mod-install"
import { fetchModDetail, submitModReview } from "@/lib/api"
import type { ModDetailResponse, ModReviewSummary, ModVersionSummary } from "@/lib/api"
import { useDesktopAuth } from "@/lib/auth"
import { getErrorMessage } from "@/lib/error"
import { showToast } from "@/lib/toast"
import { cn, staggerStyle } from "@/lib/utils"

const MOD_PRESELECT_VERSION_KEY = "mikumod_mod_preselect_version"

type ActiveTab = "description" | "versions" | "dependencies" | "reviews"

interface ModDetailPageProps {
  modNumber: string
  localPaths: Record<string, string>
  onSetPath: (gameId: string) => Promise<string | null | undefined>
  onNavigate: (tab: string) => void
  onBack: () => void
  onNavigateToSettings?: () => void
}

function formatCompact(num: number): string {
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`
  return num.toLocaleString()
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  })
}

export function ModDetailPage({
  modNumber,
  localPaths,
  onSetPath,
  onNavigate,
  onBack,
  onNavigateToSettings,
}: ModDetailPageProps) {
  const [data, setData] = useState<ModDetailResponse | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")
  const [activeTab, setActiveTab] = useState<ActiveTab>("description")
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [currentImageIndex, setCurrentImageIndex] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [showAllVersions, setShowAllVersions] = useState(false)

  const [reviewContent, setReviewContent] = useState("")
  const [reviewSubmitting, setReviewSubmitting] = useState(false)
  const { user: currentUser } = useDesktopAuth()

  const [installed, setInstalled] = useState(false)
  const [uninstalling, setUninstalling] = useState(false)

  const downloadTasks = useDownloadStore.useStore()

  const isXxmi = String(modNumber) === XXMI_MOD_NUMBER

  useEffect(() => {
    let isActive = true

    void fetchModDetail(modNumber)
      .then((result) => {
        if (!isActive) return
        if (!result) {
          setError("模组不存在或未通过审核")
          return
        }
        setData(result)
        if (result.versions.length > 0) {
          const preselectKey = `${MOD_PRESELECT_VERSION_KEY}:${modNumber}`
          const preselect = window.sessionStorage.getItem(preselectKey)
          window.sessionStorage.removeItem(preselectKey)
          const matched = preselect && result.versions.find((v) => v.id === preselect)
          setSelectedVersionId(matched ? matched.id : result.versions[0].id)
        }
      })
      .catch((fetchError) => {
        if (!isActive) return
        setError(getErrorMessage(fetchError))
      })
      .finally(() => {
        if (!isActive) return
        setIsLoading(false)
      })

    return () => {
      isActive = false
    }
  }, [modNumber])

  const mod = data?.mod
  const versions: ModVersionSummary[] = data?.versions || []
  const reviews: ModReviewSummary[] = data?.reviews || []
  const dependencies = mod?.dependencies || []
  const taskInstalled = mod ? downloadTasks.some((t) => t.platformModId === mod.id && t.installed) : false

  useEffect(() => {
    if (!mod) return
    const targetGameId = isXxmi ? XXMI_GAME_ID : mod.game?.id || mod.game_id
    const targetGameName = isXxmi ? "XXMI" : mod.game?.name || "未知游戏"
    if (!targetGameId) return
    let active = true
    void (async () => {
      try {
        const managed = await window.electronAPI.listManagedMods({ gameId: targetGameId, gameName: targetGameName })
        const local = managed.find((m) => m.platformModId === mod.id)
        if (active) setInstalled(local?.installed ?? false)
      } catch {}
    })()
    return () => {
      active = false
    }
  }, [mod, isXxmi, taskInstalled])

  const screenshots = useMemo(() => {
    if (!mod) return []
    return Array.from(
      new Set([mod.media?.thumbnail_url, ...(mod.media?.image_urls || [])].filter((url): url is string => !!url)),
    )
  }, [mod])

  const displayedVersions = showAllVersions ? versions : versions.slice(0, 3)

  const startInstall = async () => {
    if (!mod || !data) return
    setDownloading(true)
    try {
      if (isXxmi) {
        await queueXxmiInstall({ detail: data, selectedVersionId })
      } else {
        await queueOneClickInstall({
          detail: data,
          selectedVersionId,
          resolveGamePath: async (gameId) => localPaths[gameId] || (await onSetPath(gameId)),
        })
      }
    } catch (err) {
      showOneClickInstallError(err)
    } finally {
      setDownloading(false)
    }
  }

  const handleUninstall = async () => {
    if (!mod) return
    const gameId = mod.game?.id || mod.game_id
    if (!gameId) return
    const gameName = mod.game?.name || "未知游戏"
    const gamePath = localPaths[gameId]
    if (!gamePath) return
    setUninstalling(true)
    try {
      const managed = await window.electronAPI.listManagedMods({ gameId, gameName })
      const local = managed.find((m) => m.platformModId === mod.id)
      if (!local) return
      const result = await window.electronAPI.uninstallManagedMod({ gameId, gameName, modId: local.id, gamePath })
      if (result.ok) {
        setInstalled(false)
      }
    } catch {} finally {
      setUninstalling(false)
    }
  }

  const handleSubmitReview = async () => {
    if (!reviewContent.trim() || !mod || reviewSubmitting) return
    setReviewSubmitting(true)
    try {
      await submitModReview(mod.id, reviewContent)
      const refreshed = await fetchModDetail(modNumber)
      if (refreshed) setData(refreshed)
      setReviewContent("")
      showToast({ message: "评论已发布", type: "success" })
    } catch (submitError) {
      showToast({ message: `评论提交失败：${getErrorMessage(submitError)}`, type: "error" })
    } finally {
      setReviewSubmitting(false)
    }
  }

  const tabOptions: readonly SegmentedOption<ActiveTab>[] = [
    { value: "description", label: "详情描述", icon: FileText },
    { value: "versions", label: "版本历史", icon: GitBranch, count: versions.length },
    { value: "dependencies", label: "前置依赖", icon: Package, count: dependencies.length },
    { value: "reviews", label: "社区评论", icon: MessageSquare, count: reviews.length },
  ]

  if (isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <p className="text-sm">正在加载模组详情...</p>
      </div>
    )
  }

  if (error || !mod) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-muted-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-card">
          <Package className="h-5 w-5 text-subtle" />
        </div>
        <p className="text-sm text-foreground">{error || "模组不存在"}</p>
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          返回
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full overflow-hidden">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="p-6 pb-0">
          <div className="surface-panel overflow-hidden">
            <div className="relative aspect-video overflow-hidden bg-surface-well">
              {screenshots.length > 0 ? (
                screenshots.map((url, idx) => (
                  <img
                    key={`${url}-${idx}`}
                    src={url}
                    alt={mod.title}
                    className={cn(
                      "absolute inset-0 h-full w-full object-contain transition-[opacity,transform] duration-350 ease-(--ease-out)",
                      idx === currentImageIndex
                        ? "opacity-100 scale-100"
                        : "pointer-events-none opacity-0 scale-[1.015]",
                    )}
                  />
                ))
              ) : (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Package className="h-10 w-10 text-subtle" />
                </div>
              )}
            </div>

            {screenshots.length > 1 ? (
              <div className="flex gap-2.5 overflow-x-auto border-t border-border p-3">
                {screenshots.map((url, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setCurrentImageIndex(i)}
                    className={cn(
                      "relative h-14 w-22 shrink-0 cursor-pointer overflow-hidden rounded-xl border transition-[transform,opacity,border-color] duration-150 ease-(--ease-spring) active:scale-95",
                      i === currentImageIndex
                        ? "border-foreground opacity-100"
                        : "border-border opacity-60 hover:border-border-hover hover:opacity-100",
                    )}
                  >
                    <SmoothImage src={url} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div className="px-6 py-5">
          <SlidingUnderlineTabs
            options={tabOptions}
            value={activeTab}
            onValueChange={setActiveTab}
            className="mb-5"
          />

          <div key={activeTab} className="surface-panel motion-page p-6">
            {activeTab === "description" ? (
              <div className="max-w-none">
                {mod.description ? (
                  <div className="text-sm leading-7 whitespace-pre-wrap text-foreground/90">{mod.description}</div>
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">暂无详细描述</p>
                )}
              </div>
            ) : null}

            {activeTab === "versions" ? (
              <div className="space-y-3">
                {versions.length > 0 ? (
                  <>
                    {displayedVersions.map((version, idx) => {
                      const selected = version.id === selectedVersionId
                      return (
                        <div
                          key={version.id}
                          style={staggerStyle(idx)}
                          onClick={() => setSelectedVersionId(version.id)}
                          className={cn(
                            "surface-card-interactive motion-stagger cursor-pointer rounded-2xl p-4",
                            selected ? "border-foreground/50 bg-elevated" : "bg-background/60",
                          )}
                        >
                          <div className="mb-2 flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="tabular text-sm font-semibold text-foreground">v{version.version}</span>
                              {idx === 0 ? (
                                <span className="rounded-full border border-success-line bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                                  最新
                                </span>
                              ) : null}
                              {selected ? (
                                <span className="rounded-full border border-border-hover bg-raised px-2 py-0.5 text-[11px] text-foreground">
                                  已选定
                                </span>
                              ) : null}
                            </div>
                            <span className="tabular flex items-center gap-1 text-xs text-subtle">
                              <Calendar className="h-3.5 w-3.5" />
                              {formatDate(version.created_at)}
                            </span>
                          </div>

                          {version.changelog ? (
                            <p className="mb-3 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                              {version.changelog}
                            </p>
                          ) : null}

                          {version.file_size ? (
                            <div className="tabular text-xs text-subtle">
                              包体大小 {(version.file_size / (1024 * 1024)).toFixed(2)} MB
                            </div>
                          ) : null}
                        </div>
                      )
                    })}

                    {versions.length > 3 ? (
                      <div className="pt-2 text-center">
                        <Button variant="ghost" size="sm" onClick={() => setShowAllVersions(!showAllVersions)}>
                          {showAllVersions ? "收起版本列表" : `查看全部 ${versions.length} 个版本`}
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">暂无版本记录</p>
                )}
              </div>
            ) : null}

            {activeTab === "dependencies" ? (
              <div className="space-y-2.5">
                {dependencies.length > 0 ? (
                  dependencies.map((dep, idx) => (
                    <div
                      key={dep.mod_id}
                      style={staggerStyle(idx)}
                      onClick={() => dep.mod_number && onNavigate(`mod:${dep.mod_number}`)}
                      className="surface-card-interactive motion-stagger flex cursor-pointer items-center gap-4 rounded-2xl bg-background/60 p-3.5"
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-secondary">
                        <SmoothImage
                          src={dep.thumbnail_url || undefined}
                          alt=""
                          className="h-full w-full object-cover"
                          fallback={<Package className="h-5 w-5 text-subtle" />}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-foreground">
                          {dep.title || "未知前置模组"}
                        </div>
                        {dep.version_constraint ? (
                          <div className="tabular mt-0.5 text-xs text-muted-foreground">
                            版本要求 {dep.version_constraint}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">该模组无需额外前置依赖</p>
                )}
              </div>
            ) : null}

            {activeTab === "reviews" ? (
              <div className="space-y-4">
                {currentUser ? (
                  <div className="rounded-2xl border border-border bg-background/50 p-4">
                    <div className="mb-2.5 text-xs font-medium text-muted-foreground">发表评论</div>
                    <textarea
                      value={reviewContent}
                      onChange={(e) => setReviewContent(e.target.value)}
                      placeholder="分享使用体验或安装反馈..."
                      className="surface-well w-full resize-none px-3.5 py-2.5 text-sm text-foreground placeholder:text-subtle focus:border-border-hover focus:outline-none"
                      rows={3}
                    />
                    <div className="mt-3 flex justify-end">
                      <Button
                        size="sm"
                        onClick={() => void handleSubmitReview()}
                        disabled={reviewSubmitting || !reviewContent.trim()}
                      >
                        {reviewSubmitting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <MessageSquare className="h-4 w-4" />
                        )}
                        发布评论
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-border bg-background/50 p-4 text-center text-xs text-muted-foreground">
                    登录后即可参与模组讨论
                  </div>
                )}

                {reviews.length > 0 ? (
                  reviews.map((review, idx) => (
                    <div
                      key={review.id}
                      style={staggerStyle(idx)}
                      className="motion-stagger rounded-2xl border border-border bg-background/50 p-4"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
                          {review.user?.avatar_url ? (
                            <SmoothImage src={review.user.avatar_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <User className="h-4 w-4 text-muted-foreground" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex items-center gap-2">
                            <button
                              type="button"
                              className="cursor-pointer text-sm font-medium text-foreground hover:underline"
                              onClick={() => review.user?.user_number && onNavigate(`user:${review.user.user_number}`)}
                            >
                              {review.user?.username || "匿名用户"}
                            </button>
                            <span className="text-xs text-subtle">
                              {formatDistanceToNow(new Date(review.created_at), { locale: zhCN, addSuffix: true })}
                            </span>
                          </div>
                          <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground/85">
                            {review.content}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">暂无评论</p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <aside className="flex w-80 shrink-0 justify-center overflow-y-auto p-6 pl-0">
        <div className="w-full">
          <div className="surface-panel space-y-5 p-5">
            <div>
              <button
                type="button"
                className="mb-2.5 inline-flex cursor-pointer items-center rounded-full border border-border bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-border-hover hover:text-foreground"
                onClick={() => {
                  const gid = mod.game?.id || mod.game_id
                  if (gid) onNavigate(`game:${gid}`)
                }}
              >
                {mod.game?.name || "未知游戏"}
              </button>
              <h1 className="text-lg font-semibold leading-snug text-foreground">{mod.title}</h1>
            </div>

            <div className="grid grid-cols-3 gap-2 border-y border-border py-4">
              <div className="text-center">
                <div className="flex items-center justify-center gap-1 text-sm font-semibold text-foreground">
                  <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  <AnimatedNumber value={mod.download_count ?? 0} formatter={formatCompact} />
                </div>
                <div className="mt-0.5 text-xs text-subtle">下载</div>
              </div>
              <div className="text-center">
                <div className="flex items-center justify-center gap-1 text-sm font-semibold text-foreground">
                  <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                  <AnimatedNumber value={mod.view_count ?? 0} formatter={formatCompact} />
                </div>
                <div className="mt-0.5 text-xs text-subtle">浏览</div>
              </div>
              <div className="text-center">
                <div className="flex items-center justify-center gap-1 text-sm font-semibold text-foreground">
                  <ThumbsUp className="h-3.5 w-3.5 text-muted-foreground" />
                  <AnimatedNumber value={mod.like_count ?? 0} formatter={formatCompact} />
                </div>
                <div className="mt-0.5 text-xs text-subtle">点赞</div>
              </div>
            </div>

            {(() => {
              const hasActiveDownload = downloadTasks.some(
                (t) => t.platformModId === mod.id && (t.status === "downloading" || t.status === "paused"),
              )
              const isBusy = downloading || hasActiveDownload

              if (installed) {
                if (isXxmi) {
                  return (
                    <Button className="w-full rounded-xl" size="lg" onClick={() => onNavigateToSettings?.()}>
                      <Package className="h-4 w-4" />
                      前往 XXMI 设置
                    </Button>
                  )
                }
                return (
                  <Button
                    className="w-full rounded-xl"
                    size="lg"
                    variant="destructive"
                    onClick={() => void handleUninstall()}
                    disabled={uninstalling}
                  >
                    {uninstalling ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    {uninstalling ? "卸载中..." : "卸载模组"}
                  </Button>
                )
              }

              return (
                <Button
                  className="w-full rounded-xl"
                  size="lg"
                  onClick={() => {
                    if (!mod || !data || isBusy) return
                    void startInstall()
                  }}
                  disabled={isBusy || versions.length === 0}
                >
                  {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {hasActiveDownload ? "下载队列中..." : downloading ? "准备中..." : "一键安装"}
                </Button>
              )
            })()}

            {mod.author ? (
              <div className="border-t border-border pt-4">
                <div className="mb-2 text-xs text-subtle">创作者</div>
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-transparent p-2 text-left transition-colors hover:border-border hover:bg-secondary"
                  onClick={() => mod.author?.user_number && onNavigate(`user:${mod.author.user_number}`)}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
                    {mod.author.avatar_url ? (
                      <SmoothImage src={mod.author.avatar_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <User className="h-4 w-4 text-muted-foreground" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">
                      {mod.author.username || "匿名"}
                    </div>
                    {mod.author.bio ? (
                      <div className="line-clamp-1 text-xs text-muted-foreground">{mod.author.bio}</div>
                    ) : null}
                  </div>
                </button>
              </div>
            ) : null}

            {mod.tags && mod.tags.length > 0 ? (
              <div className="border-t border-border pt-4">
                <div className="mb-2 text-xs text-subtle">标签</div>
                <div className="flex flex-wrap gap-1.5">
                  {mod.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="tabular flex justify-between border-t border-border pt-4 text-xs text-subtle">
              <span>发布时间</span>
              <span>{formatDate(mod.created_at)}</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  )
}
