import { formatDistanceToNow } from "date-fns"
import { zhCN } from "date-fns/locale"
import { ArrowLeft, Heart, Loader2, MessageSquare, Send, User } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { SmoothImage } from "@/components/ui/motion-primitives"
import {
  fetchPostDetail,
  fetchPostLikeStatus,
  fetchPostReplies,
  submitPostReply,
  togglePostLike,
} from "@/lib/api"
import type { PostDetailSummary, PostLikeStatus, PostReplySummary } from "@/lib/api"
import { useDesktopAuth } from "@/lib/auth"
import { getErrorMessage } from "@/lib/error"
import { showToast } from "@/lib/toast"
import { cn, staggerStyle } from "@/lib/utils"

interface PostDetailPageProps {
  postId: string
  onNavigate: (tab: string) => void
  onBack: () => void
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

export function PostDetailPage({ postId, onNavigate, onBack }: PostDetailPageProps) {
  const [post, setPost] = useState<PostDetailSummary | null>(null)
  const [replies, setReplies] = useState<PostReplySummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")

  const [likeCount, setLikeCount] = useState(0)
  const [liked, setLiked] = useState(false)
  const [likeLoading, setLikeLoading] = useState(false)
  const [likeAnimTick, setLikeAnimTick] = useState(0)

  const [replyContent, setReplyContent] = useState("")
  const [replyTo, setReplyTo] = useState<{ id: string | number; username: string } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [replyNotice, setReplyNotice] = useState("")
  const { user: currentUser } = useDesktopAuth()

  useEffect(() => {
    let isActive = true

    void Promise.all([
      fetchPostDetail(postId).catch(() => null),
      fetchPostReplies(postId).catch(() => [] as PostReplySummary[]),
      fetchPostLikeStatus(postId).catch((): PostLikeStatus => ({ count: 0, liked: false })),
    ])
      .then(([postData, repliesData, likeData]) => {
        if (!isActive) return
        if (!postData) {
          setError("帖子不存在或已被删除")
          return
        }
        setPost(postData)
        setReplies(repliesData)
        setLikeCount(likeData.count || 0)
        setLiked(likeData.liked || false)
      })
      .finally(() => {
        if (!isActive) return
        setIsLoading(false)
      })

    return () => {
      isActive = false
    }
  }, [postId])

  const handleLike = async () => {
    if (!currentUser || likeLoading) return
    setLikeLoading(true)
    try {
      const result = await togglePostLike(postId)
      setLiked(result.liked)
      setLikeCount(result.count)
      setLikeAnimTick((n) => n + 1)
    } catch (error) {
      console.error("Failed to toggle post like:", error)
    } finally {
      setLikeLoading(false)
    }
  }

  const handleSubmitReply = async () => {
    if (!replyContent.trim() || submitting) return
    setSubmitting(true)
    try {
      const result = await submitPostReply(postId, replyContent, replyTo?.id)
      setReplyContent("")
      setReplyTo(null)
      if (result._needsReview) {
        setReplyNotice(
          result._reviewReason ? `回复已提交审核：${result._reviewReason}` : "回复已提交审核，通过后将自动展示",
        )
        return
      }
      setReplyNotice("")
      const refreshed = await fetchPostReplies(postId).catch(() => [])
      setReplies(refreshed)
      showToast({ message: "回复已发送", type: "success" })
    } catch (submitError) {
      showToast({ message: `回复失败：${getErrorMessage(submitError)}`, type: "error" })
    } finally {
      setSubmitting(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <p className="text-sm">正在加载帖子...</p>
      </div>
    )
  }

  if (error || !post) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-muted-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-card">
          <MessageSquare className="h-5 w-5 text-subtle" />
        </div>
        <p className="text-sm text-foreground">{error || "帖子不存在"}</p>
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          返回
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-6 px-6 py-6">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="mb-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-secondary hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回社区
          </button>

          <div className="mb-2.5 flex items-center gap-2">
            <span
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs font-medium",
                resolveCategoryBadgeClass(post.category),
              )}
            >
              {post.category || "讨论"}
            </span>
            {post.game?.name ? (
              <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
                {post.game.name}
              </span>
            ) : null}
          </div>

          <h1 className="text-xl font-semibold text-foreground">{post.title}</h1>

          <div className="mt-3.5 flex items-center gap-3">
            <button
              type="button"
              className="flex cursor-pointer items-center gap-2.5 hover:underline"
              onClick={() => post.user?.user_number && onNavigate(`user:${post.user.user_number}`)}
            >
              <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
                {post.user?.avatar_url ? (
                  <SmoothImage src={post.user.avatar_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <User className="h-3.5 w-3.5 text-muted-foreground" />
                )}
              </div>
              <span className="text-sm font-medium text-foreground">{post.user?.username || "匿名用户"}</span>
            </button>
            <span className="text-xs text-subtle">
              {formatDistanceToNow(new Date(post.created_at), { locale: zhCN, addSuffix: true })}
            </span>
          </div>
        </div>

        <div className="surface-panel p-6">
          <div className="text-sm leading-7 whitespace-pre-wrap text-foreground/90">{post.content}</div>

          {Array.isArray(post.image_urls) && post.image_urls.length > 0 ? (
            <div className="mt-5 flex flex-wrap gap-3">
              {post.image_urls.map((url, i) => (
                <div
                  key={i}
                  className="max-h-64 overflow-hidden rounded-2xl border border-border bg-surface-well"
                >
                  <SmoothImage src={url} alt="" className="max-h-64 object-cover" />
                </div>
              ))}
            </div>
          ) : null}

          <div className="mt-6 flex items-center gap-3 border-t border-border pt-4">
            <button
              type="button"
              onClick={() => void handleLike()}
              disabled={likeLoading || !currentUser}
              aria-pressed={liked}
              className={cn(
                "tabular inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-[transform,background-color,border-color,color] duration-150 ease-(--ease-spring) active:scale-95 disabled:pointer-events-none disabled:opacity-50",
                liked
                  ? "border-brand-line bg-brand-soft text-brand"
                  : "border-border bg-secondary text-muted-foreground hover:border-border-hover hover:text-foreground",
              )}
            >
              <Heart
                key={likeAnimTick}
                className={cn("h-3.5 w-3.5", liked && "motion-pop fill-current")}
              />
              {likeCount}
            </button>
            <span className="tabular inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1 text-xs text-muted-foreground">
              <MessageSquare className="h-3.5 w-3.5" />
              {replies.length} 回复
            </span>
          </div>
        </div>

        {currentUser ? (
          <div className="surface-panel space-y-3 p-4">
            {replyNotice ? (
              <div className="rounded-xl border border-warning-line bg-warning-soft px-3.5 py-2 text-xs text-warning">
                {replyNotice}
              </div>
            ) : null}
            {replyTo ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>回复 @{replyTo.username}</span>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="cursor-pointer text-destructive hover:underline"
                >
                  取消
                </button>
              </div>
            ) : null}
            <div className="flex gap-3">
              <textarea
                value={replyContent}
                onChange={(e) => setReplyContent(e.target.value)}
                placeholder="写下你的回复..."
                className="surface-well h-20 flex-1 resize-none px-3.5 py-2.5 text-sm text-foreground placeholder:text-subtle focus:border-border-hover focus:outline-none"
              />
              <Button
                size="sm"
                onClick={() => void handleSubmitReply()}
                disabled={submitting || !replyContent.trim()}
                className="self-end"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                发送
              </Button>
            </div>
          </div>
        ) : null}

        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">全部回复</h3>
            {replies.length > 0 ? (
              <span className="tabular rounded-full border border-border bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                {replies.length}
              </span>
            ) : null}
          </div>
          {replies.map((reply, idx) => (
            <div
              key={reply.id}
              style={staggerStyle(idx)}
              className="surface-panel motion-stagger p-4"
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  className="flex cursor-pointer items-center gap-2 hover:underline"
                  onClick={() => reply.user?.user_number && onNavigate(`user:${reply.user.user_number}`)}
                >
                  <div className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
                    {reply.user?.avatar_url ? (
                      <SmoothImage src={reply.user.avatar_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <User className="h-3 w-3 text-muted-foreground" />
                    )}
                  </div>
                  <span className="text-xs font-medium text-foreground">{reply.user?.username || "匿名"}</span>
                </button>
                <span className="text-xs text-subtle">
                  {formatDistanceToNow(new Date(reply.created_at), { locale: zhCN, addSuffix: true })}
                </span>
              </div>
              {reply.parent_reply_id && reply.reply_to_user ? (
                <p className="mt-1.5 text-xs text-subtle">回复 @{reply.reply_to_user?.username}</p>
              ) : null}
              <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-foreground/85">{reply.content}</p>
              {currentUser ? (
                <button
                  type="button"
                  onClick={() => setReplyTo({ id: reply.id, username: reply.user?.username || "用户" })}
                  className="mt-2.5 cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  回复
                </button>
              ) : null}
            </div>
          ))}
          {replies.length === 0 ? (
            <div className="surface-panel py-12 text-center text-sm text-muted-foreground">暂无回复</div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
