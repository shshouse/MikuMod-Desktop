import { formatDistanceToNow } from "date-fns"
import { zhCN } from "date-fns/locale"
import { Clock, ExternalLink, Loader2, MessageSquare, ThumbsUp, User } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { SmoothImage } from "@/components/ui/motion-primitives"
import { fetchPosts } from "@/lib/api"
import type { CommunityPostSummary } from "@/lib/api"
import { getDesktopSettings } from "@/lib/desktop-config"
import { cn, staggerStyle } from "@/lib/utils"

interface CommunityFeedProps {
  searchQuery: string
  onNavigate?: (tab: string) => void
}

function resolveCategoryBadgeClass(category?: string | null) {
  switch (category) {
    case "公告":
      return "border-brand-line bg-brand-soft text-brand"
    case "教程":
      return "border-success-line bg-success-soft text-success"
    case "求助":
    case "feedback":
      return "border-warning-line bg-warning-soft text-warning"
    default:
      return "border-border bg-secondary text-muted-foreground"
  }
}

export function CommunityFeed({ searchQuery, onNavigate }: CommunityFeedProps) {
  const [posts, setPosts] = useState<CommunityPostSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const PAGE_SIZE = 20

  useEffect(() => {
    void loadPosts(1)
  }, [])

  async function loadPosts(p: number) {
    if (p === 1) setIsLoading(true)
    else setLoadingMore(true)
    try {
      const data = await fetchPosts({ limit: PAGE_SIZE, page: p })
      const items = data.data || []
      if (p === 1) {
        setPosts(items)
      } else {
        setPosts((prev) => [...prev, ...items])
      }
      setTotal(data.total || 0)
      setPage(p)
    } catch (error) {
      console.error("Failed to fetch posts:", error)
      if (p === 1) setPosts([])
    } finally {
      setIsLoading(false)
      setLoadingMore(false)
    }
  }

  const filteredPosts = useMemo(() => {
    if (!searchQuery.trim()) {
      return posts
    }

    const normalized = searchQuery.trim().toLowerCase()
    return posts.filter((post) => {
      const title = String(post.title || "").toLowerCase()
      const authorName = String(post.user?.username || post.author?.username || "").toLowerCase()
      return title.includes(normalized) || authorName.includes(normalized)
    })
  }, [posts, searchQuery])

  const openPost = (postId: string | number) => {
    if (postId === "new") {
      const settings = getDesktopSettings()
      void window.electronAPI?.openExternal(`${settings.webBaseUrl}/forum/new`)
      return
    }
    if (onNavigate) {
      onNavigate(`post:${postId}`)
    } else {
      const settings = getDesktopSettings()
      void window.electronAPI?.openExternal(`${settings.webBaseUrl}/forum/${postId}`)
    }
  }

  const hasMore = page * PAGE_SIZE < total

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-5 p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-foreground">社区动态</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">模组交流、制作教程与问题求助</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => openPost("new")}>
            <ExternalLink className="h-3.5 w-3.5" />
            去网页发帖
          </Button>
        </div>

        <div className="surface-panel p-5">
          {isLoading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              <p className="text-sm">正在加载帖子...</p>
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-muted-foreground">
              <p className="text-sm text-foreground">没有匹配的帖子</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredPosts.map((post, idx) => {
                const author = post.user || post.author
                const coverImage = Array.isArray(post.image_urls) && post.image_urls.length > 0 ? post.image_urls[0] : null
                const dateStr = post.created_at
                  ? formatDistanceToNow(new Date(post.created_at), { addSuffix: true, locale: zhCN })
                  : "未知时间"

                return (
                  <div
                    key={post.id}
                    style={staggerStyle(idx)}
                    onClick={() => openPost(post.id)}
                    className="surface-card-interactive motion-stagger group flex cursor-pointer items-start gap-4 rounded-2xl bg-background/60 p-4"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
                      {author?.avatar_url ? (
                        <SmoothImage src={author.avatar_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <User className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                            resolveCategoryBadgeClass(post.category),
                          )}
                        >
                          {post.category || "讨论"}
                        </span>
                        <h3 className="truncate text-sm font-semibold text-foreground transition-colors group-hover:text-white">
                          {post.title}
                        </h3>
                      </div>

                      <div className="tabular flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground/85">{author?.username || "匿名用户"}</span>
                        <span className="flex items-center gap-1.5 text-subtle">
                          <Clock className="h-3 w-3" />
                          {dateStr}
                        </span>
                        <span className="flex items-center gap-1.5 text-subtle">
                          <MessageSquare className="h-3 w-3" />
                          {post.reply_count || 0}
                        </span>
                        <span className="flex items-center gap-1.5 text-subtle">
                          <ThumbsUp className="h-3 w-3" />
                          {post.like_count || 0}
                        </span>
                      </div>

                      {coverImage ? (
                        <div className="mt-2.5 h-28 w-full max-w-xs overflow-hidden rounded-xl border border-border bg-surface-well">
                          <SmoothImage
                            src={coverImage}
                            alt={post.title || ""}
                            className="h-full w-full object-cover transition-transform duration-350 ease-(--ease-spring) group-hover:scale-[1.03]"
                          />
                        </div>
                      ) : null}
                    </div>

                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      onClick={(e) => {
                        e.stopPropagation()
                        openPost(post.id)
                      }}
                    >
                      查看
                    </Button>
                  </div>
                )
              })}

              {hasMore ? (
                <div className="pt-4 text-center">
                  <Button
                    variant="outline"
                    size="pill"
                    onClick={() => void loadPosts(page + 1)}
                    disabled={loadingMore}
                  >
                    {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : `加载更多 (${posts.length}/${total})`}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
