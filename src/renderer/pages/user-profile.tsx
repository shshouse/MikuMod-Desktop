import { formatDistanceToNow } from "date-fns"
import { zhCN } from "date-fns/locale"
import { Calendar, FileText, Loader2, MessageSquare, Package, Star, User } from "lucide-react"
import { useEffect, useState } from "react"
import { AnimatedNumber, SmoothImage } from "@/components/ui/motion-primitives"
import { fetchUserProfile } from "@/lib/api"
import type {
  UserProfileModSummary,
  UserProfilePostSummary,
  UserProfileResponse,
  UserProfileReviewSummary,
} from "@/lib/api"
import { getErrorMessage } from "@/lib/error"
import { staggerStyle } from "@/lib/utils"

interface UserProfilePageProps {
  userNumber: string
  onNavigate: (tab: string) => void
}

export function UserProfilePage({ userNumber, onNavigate }: UserProfilePageProps) {
  const [data, setData] = useState<UserProfileResponse | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    let isActive = true
    fetchUserProfile(userNumber)
      .then((result) => {
        if (!isActive) return
        setData(result)
      })
      .catch((err) => {
        if (!isActive) return
        setError(getErrorMessage(err, "加载用户资料失败"))
      })
      .finally(() => {
        if (!isActive) return
        setIsLoading(false)
      })

    return () => {
      isActive = false
    }
  }, [userNumber])

  if (isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <p className="text-sm">正在加载用户资料...</p>
      </div>
    )
  }

  if (error || !data?.profile) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-card">
          <User className="h-5 w-5 text-subtle" />
        </div>
        <p className="text-sm text-foreground">{error || "用户不存在"}</p>
      </div>
    )
  }

  const { profile, stats, recentPosts = [], recentReviews = [], recentMods = [] } = data

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-6 px-6 py-6">
        <div className="surface-panel motion-stagger p-6" style={staggerStyle(0)}>
          <div className="flex items-center gap-5">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border-hover bg-secondary">
              {profile.avatar_url ? (
                <SmoothImage src={profile.avatar_url} alt={profile.username} className="h-full w-full object-cover" />
              ) : (
                <User className="h-8 w-8 text-muted-foreground" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold text-foreground">{profile.username}</h1>
              <p className="tabular mt-1 text-xs text-muted-foreground">
                #{profile.user_number} · 加入于{" "}
                {formatDistanceToNow(new Date(profile.created_at), { locale: zhCN, addSuffix: true })}
              </p>
              {profile.bio ? <p className="mt-2 text-sm text-foreground/80">{profile.bio}</p> : null}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-4 gap-4 border-t border-border pt-5">
            {[
              { label: "发帖", value: stats.posts, icon: FileText },
              { label: "回复", value: stats.replies, icon: MessageSquare },
              { label: "评测", value: stats.reviews, icon: Star },
              { label: "模组", value: stats.mods, icon: Package },
            ].map((s) => (
              <div key={s.label} className="text-center">
                <div className="mb-1 flex items-center justify-center gap-1 text-subtle">
                  <s.icon className="h-3.5 w-3.5" />
                  <span className="text-xs">{s.label}</span>
                </div>
                <p className="text-lg font-semibold text-foreground">
                  <AnimatedNumber value={s.value} />
                </p>
              </div>
            ))}
          </div>
        </div>

        {recentMods?.length > 0 ? (
          <div>
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
              <Package className="h-4 w-4 text-muted-foreground" />
              发布的模组
            </h3>
            <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-3">
              {recentMods.map((mod: UserProfileModSummary, idx) => (
                <button
                  key={mod.id}
                  type="button"
                  style={staggerStyle(idx)}
                  className="surface-card-interactive motion-stagger group cursor-pointer overflow-hidden rounded-2xl text-left"
                  onClick={() => onNavigate(`mod:${mod.mod_number}`)}
                >
                  <div className="aspect-video overflow-hidden bg-surface-well">
                    <SmoothImage
                      src={mod.media?.thumbnail_url || undefined}
                      alt={mod.title}
                      className="h-full w-full object-cover transition-transform duration-350 ease-(--ease-spring) group-hover:scale-[1.035]"
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-subtle">
                          <Package className="h-6 w-6 opacity-40" />
                        </div>
                      }
                    />
                  </div>
                  <div className="p-3.5">
                    <h4 className="line-clamp-1 text-sm font-semibold text-foreground transition-colors group-hover:text-white">
                      {mod.title}
                    </h4>
                    <p className="tabular mt-1 text-xs text-muted-foreground">
                      {mod.game?.name ? `${mod.game.name} · ` : ""}
                      {new Date(mod.created_at).toLocaleDateString()}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {recentPosts?.length > 0 ? (
          <div>
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
              <FileText className="h-4 w-4 text-muted-foreground" />
              最近帖子
            </h3>
            <div className="space-y-2.5">
              {recentPosts.map((post: UserProfilePostSummary, idx) => (
                <button
                  key={post.id}
                  type="button"
                  style={staggerStyle(idx)}
                  className="surface-card-interactive motion-stagger flex w-full cursor-pointer items-center justify-between rounded-2xl p-3.5 text-left"
                  onClick={() => onNavigate(`post:${post.id}`)}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="shrink-0 rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                      {post.category}
                    </span>
                    <span className="truncate text-sm font-medium text-foreground">{post.title}</span>
                  </div>
                  <span className="tabular ml-3 flex shrink-0 items-center gap-1 text-xs text-subtle">
                    <Calendar className="h-3 w-3" />
                    {new Date(post.created_at).toLocaleDateString()}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {recentReviews?.length > 0 ? (
          <div>
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
              <Star className="h-4 w-4 text-muted-foreground" />
              最近评测
            </h3>
            <div className="space-y-2.5">
              {recentReviews.map((review: UserProfileReviewSummary, idx) => (
                <button
                  key={review.id}
                  type="button"
                  style={staggerStyle(idx)}
                  className="surface-card-interactive motion-stagger w-full cursor-pointer rounded-2xl p-4 text-left"
                  onClick={() => review.mod?.mod_number && onNavigate(`mod:${review.mod.mod_number}`)}
                >
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">{review.mod?.title}</span>
                  </div>
                  <p className="line-clamp-2 text-sm text-foreground/85">{review.content}</p>
                  <p className="mt-2 text-xs text-subtle">
                    {formatDistanceToNow(new Date(review.created_at), { locale: zhCN, addSuffix: true })}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
