import { formatDistanceToNow } from "date-fns"
import { zhCN } from "date-fns/locale"
import {
  Bell,
  BellOff,
  CheckCheck,
  Loader2,
  MessageSquare,
  Package,
  RefreshCw,
  Shield,
  Star,
  type LucideIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { fetchNotifications, markNotificationsRead } from "@/lib/api"
import type { NotificationSummary } from "@/lib/api"
import { useDesktopAuth } from "@/lib/auth"
import { cn, staggerStyle } from "@/lib/utils"

interface NotificationsPageProps {
  onNavigate: (tab: string) => void
}

const typeIcons: Record<string, LucideIcon> = {
  mod_approved: Package,
  mod_rejected: Package,
  mod_update: RefreshCw,
  review: MessageSquare,
  reply: MessageSquare,
  review_reply: MessageSquare,
  modder_approved: Shield,
  modder_rejected: Shield,
  new_review: Star,
  new_reply: MessageSquare,
  new_follower: Bell,
  system: Bell,
}

const typeLabels: Record<string, string> = {
  mod_approved: "模组已通过",
  mod_rejected: "模组被拒绝",
  mod_update: "模组更新",
  review: "新评测",
  reply: "新回复",
  review_reply: "评测回复",
  modder_approved: "创作者申请通过",
  modder_rejected: "创作者申请被拒",
  new_review: "新评测",
  new_reply: "新回复",
  new_follower: "新关注者",
  system: "系统通知",
}

export function NotificationsPage({ onNavigate }: NotificationsPageProps) {
  const [notifications, setNotifications] = useState<NotificationSummary[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const { user, ready: authReady } = useDesktopAuth()
  const isLoggedIn = !!user

  const loadNotifications = async (offset = 0) => {
    if (offset === 0) setIsLoading(true)
    else setLoadingMore(true)
    try {
      const data = await fetchNotifications({ limit: 20, offset })
      if (offset === 0) {
        setNotifications(data.notifications || [])
      } else {
        setNotifications((prev) => [...prev, ...(data.notifications || [])])
      }
      setUnreadCount(data.unread_count || 0)
      setHasMore(data.has_more || false)
    } catch (err) {
      console.error("Failed to load notifications:", err)
    } finally {
      setIsLoading(false)
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    if (!authReady) return
    if (user) {
      void loadNotifications(0)
    } else {
      setNotifications([])
      setUnreadCount(0)
      setHasMore(false)
      setIsLoading(false)
    }
  }, [authReady, user?.id])

  const handleReadAll = async () => {
    try {
      await markNotificationsRead()
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))
      setUnreadCount(0)
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error)
    }
  }

  const handleReadOne = async (id: string) => {
    try {
      await markNotificationsRead([id])
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)))
      setUnreadCount((c) => Math.max(0, c - 1))
    } catch (error) {
      console.error("Failed to mark notification as read:", error)
    }
  }

  const getNotificationLink = (n: NotificationSummary): string | null => {
    if (n.related_type === "mod" && n.related_mod_number) return `mod:${n.related_mod_number}`
    if (n.related_type === "post" && n.related_id) return `post:${n.related_id}`
    return null
  }

  if (!isLoggedIn) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-card">
          <BellOff className="h-5 w-5 text-subtle" />
        </div>
        <p className="text-sm text-foreground">请先登录以查看通知</p>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <p className="text-sm">正在加载通知...</p>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-5 p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-foreground">通知中心</h2>
            <p className="tabular mt-0.5 text-xs text-muted-foreground">
              {unreadCount > 0 ? `${unreadCount} 条未读消息` : "所有通知已读"}
            </p>
          </div>
          {unreadCount > 0 ? (
            <Button variant="outline" size="sm" onClick={() => void handleReadAll()}>
              <CheckCheck className="h-3.5 w-3.5" />
              全部标为已读
            </Button>
          ) : null}
        </div>

        <div className="surface-panel space-y-2.5 p-5">
          {notifications.map((n, idx) => {
            const Icon = typeIcons[n.type] || Bell
            const link = getNotificationLink(n)

            return (
              <div
                key={n.id}
                style={staggerStyle(idx)}
                className={cn(
                  "surface-card-interactive motion-stagger rounded-2xl p-4",
                  n.is_read ? "bg-background/60" : "border-brand-line bg-brand-soft/40",
                )}
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                      n.is_read
                        ? "border-border bg-secondary text-muted-foreground"
                        : "border-brand-line bg-brand-soft text-brand",
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {typeLabels[n.type] || n.type}
                      </span>
                      {!n.is_read ? <span className="motion-pop h-1.5 w-1.5 rounded-full bg-brand" /> : null}
                    </div>
                    <p className="mt-1 text-sm text-foreground">{n.message || n.title}</p>
                    <div className="mt-2.5 flex items-center gap-3 text-xs">
                      <span className="text-subtle">
                        {formatDistanceToNow(new Date(n.created_at), { locale: zhCN, addSuffix: true })}
                      </span>
                      {link ? (
                        <button
                          type="button"
                          className="cursor-pointer font-medium text-brand hover:underline"
                          onClick={() => {
                            if (!n.is_read) void handleReadOne(n.id)
                            onNavigate(link)
                          }}
                        >
                          查看详情
                        </button>
                      ) : null}
                      {!n.is_read ? (
                        <button
                          type="button"
                          className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => void handleReadOne(n.id)}
                        >
                          标为已读
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}

          {hasMore ? (
            <div className="pt-4 text-center">
              <Button
                variant="outline"
                size="pill"
                onClick={() => void loadNotifications(notifications.length)}
                disabled={loadingMore}
              >
                {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : "加载更多"}
              </Button>
            </div>
          ) : null}

          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-secondary">
                <Bell className="h-5 w-5 text-subtle" />
              </div>
              <p className="text-sm font-medium text-foreground">暂无通知</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
