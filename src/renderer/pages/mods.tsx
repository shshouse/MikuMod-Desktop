import { Clock, Loader2, SlidersHorizontal, Star, TrendingUp } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { ModCard } from "@/components/mod-card"
import { Button } from "@/components/ui/button"
import {
  AnimatedNumber,
  SlidingSegmented,
  type SegmentedOption,
} from "@/components/ui/motion-primitives"
import { staggerStyle } from "@/lib/utils"
import { queueOneClickInstallByModNumber, showOneClickInstallError } from "@/download/mod-install"
import { fetchMods } from "@/lib/api"
import type { SearchModSummary } from "@/lib/api"
import { getDesktopSettings } from "@/lib/desktop-config"

type ModCategory = "全部" | "热门" | "最新" | "推荐"

const categoryOptions: readonly SegmentedOption<ModCategory>[] = [
  { value: "全部", label: "全部" },
  { value: "热门", label: "热门" },
  { value: "最新", label: "最新" },
  { value: "推荐", label: "推荐" },
]

interface ModsPageProps {
  searchQuery: string
  localPaths: Record<string, string>
  onSetPath: (gameId: string) => Promise<string | null | undefined>
  onNavigate?: (tab: string) => void
}

export function ModsPage({ searchQuery, localPaths, onSetPath, onNavigate }: ModsPageProps) {
  const [activeCategory, setActiveCategory] = useState<ModCategory>("全部")
  const [mods, setMods] = useState<SearchModSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const PAGE_SIZE = 24

  const loadMods = useCallback(
    async (p: number) => {
      if (p === 0) setIsLoading(true)
      else setLoadingMore(true)
      try {
        const data = await fetchMods({ q: searchQuery || undefined, page: p, limit: PAGE_SIZE })
        if (p === 0) {
          setMods(data.mods || [])
        } else {
          setMods((prev) => [...prev, ...(data.mods || [])])
        }
        setTotal(data.total || 0)
        setPage(p)
      } catch (error) {
        console.error("Failed to fetch mods:", error)
        if (p === 0) setMods([])
      } finally {
        setIsLoading(false)
        setLoadingMore(false)
      }
    },
    [PAGE_SIZE, searchQuery],
  )

  useEffect(() => {
    setPage(0)
    setMods([])
    void loadMods(0)
  }, [loadMods])

  const filteredMods = useMemo(() => {
    switch (activeCategory) {
      case "热门":
        return [...mods].sort((a, b) => (b.download_count || 0) - (a.download_count || 0))
      case "最新":
        return [...mods].sort((a, b) => +new Date(b.created_at || 0) - +new Date(a.created_at || 0))
      case "推荐":
        return mods.filter((mod) => (mod.tags || []).includes("精选") || (mod.tags || []).includes("推荐"))
      default:
        return mods
    }
  }, [activeCategory, mods])

  const featuredCount = useMemo(
    () => mods.filter((mod) => (mod.tags || []).includes("精选")).length,
    [mods],
  )

  const startInstall = async (mod: SearchModSummary) => {
    if (!mod.mod_number) {
      openModDetail(mod.mod_number || mod.id)
      return
    }
    setInstallingId(mod.id)
    try {
      await queueOneClickInstallByModNumber({
        modNumber: mod.mod_number,
        resolveGamePath: async (gameId) => localPaths[gameId] || (await onSetPath(gameId)),
      })
    } catch (error) {
      showOneClickInstallError(error)
    } finally {
      setInstallingId(null)
    }
  }

  const openModDetail = (modNumber: string) => {
    if (onNavigate) {
      onNavigate(`mod:${modNumber}`)
    } else {
      const settings = getDesktopSettings()
      void window.electronAPI?.openExternal(`${settings.webBaseUrl}/mods/${modNumber}`)
    }
  }

  const hasMore = (page + 1) * PAGE_SIZE < total

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">模组库</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">浏览、搜索并一键部署模组到本地游戏目录</p>
          </div>
          <div className="flex items-center gap-2">
            <SlidingSegmented
              options={categoryOptions}
              value={activeCategory}
              onValueChange={setActiveCategory}
              size="sm"
            />
            {activeCategory !== "全部" ? (
              <Button variant="outline" size="sm" className="rounded-full" onClick={() => setActiveCategory("全部")}>
                <SlidersHorizontal className="h-3.5 w-3.5" />
                重置
              </Button>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="surface-panel motion-stagger flex items-center gap-3.5 px-4 py-3.5" style={staggerStyle(0)}>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary">
              <TrendingUp className="h-4 w-4 text-foreground" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">当前展示</p>
              <p className="text-base font-semibold text-foreground">
                <AnimatedNumber value={filteredMods.length || null} />
              </p>
            </div>
          </div>

          <div className="surface-panel motion-stagger flex items-center gap-3.5 px-4 py-3.5" style={staggerStyle(1)}>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary">
              <Clock className="h-4 w-4 text-foreground" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">最新上架</p>
              <p className="tabular text-base font-semibold text-foreground">
                {filteredMods[0]?.created_at ? new Date(filteredMods[0].created_at).toLocaleDateString() : "-"}
              </p>
            </div>
          </div>

          <div className="surface-panel motion-stagger flex items-center gap-3.5 px-4 py-3.5" style={staggerStyle(2)}>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary">
              <Star className="h-4 w-4 text-foreground" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">精选推荐</p>
              <p className="text-base font-semibold text-foreground">
                <AnimatedNumber value={featuredCount || null} />
              </p>
            </div>
          </div>
        </div>

        <div className="surface-panel p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">模组列表</h3>
            <span className="tabular rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              <AnimatedNumber value={total} /> 个模组
            </span>
          </div>

          {isLoading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              <p className="text-sm">正在加载模组...</p>
            </div>
          ) : filteredMods.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-muted-foreground">
              <p className="text-sm text-foreground">没有符合条件的模组</p>
              <p className="text-xs text-subtle">尝试调整关键词或切换顶部筛选条件</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredMods.map((mod, idx) => (
                  <ModCard
                    key={mod.id}
                    mod={mod}
                    className="motion-stagger"
                    style={staggerStyle(idx)}
                    onDetail={() => openModDetail(mod.mod_number || mod.id)}
                    onInstall={() => void startInstall(mod)}
                    installing={installingId === mod.id}
                  />
                ))}
              </div>
              {hasMore ? (
                <div className="pt-6 text-center">
                  <Button
                    variant="outline"
                    size="pill"
                    onClick={() => void loadMods(page + 1)}
                    disabled={loadingMore}
                  >
                    {loadingMore ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      `加载更多 (${mods.length}/${total})`
                    )}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
