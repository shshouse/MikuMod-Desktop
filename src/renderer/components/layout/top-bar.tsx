import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Globe,
  LogOut,
  Search,
  Settings,
  User,
  X,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { SmoothImage } from "@/components/ui/motion-primitives"
import { fetchMyProfile, fetchUnreadNotifications } from "@/lib/api"
import { applyDesktopAuthSession, signOutDesktop, useDesktopAuth } from "@/lib/auth"
import { getDesktopSettings } from "@/lib/desktop-config"
import { showToast } from "@/lib/toast"
import { cn } from "@/lib/utils"

interface TopBarProps {
  activeTab: string
  canGoBack: boolean
  canGoForward: boolean
  onBack: () => void
  onForward: () => void
  onNavigate: (tab: string) => void
  searchQuery: string
  onSearchChange: (value: string) => void
}

export function TopBar({
  activeTab,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onNavigate,
  searchQuery,
  onSearchChange,
}: TopBarProps) {
  const [userProfile, setUserProfile] = useState<{ username: string; avatar_url: string | null } | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [showUserMenu, setShowUserMenu] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)

  const loadNotifications = useCallback(async (isUnmounted = false) => {
    try {
      const count = await fetchUnreadNotifications()
      if (!isUnmounted) setUnreadCount(count || 0)
    } catch (error) {
      console.error(error)
    }
  }, [])

  const { user: authUser } = useDesktopAuth()
  const authUserId = authUser?.id ?? null

  useEffect(() => {
    let unmounted = false

    if (!authUserId) {
      setUserProfile(null)
      setUnreadCount(0)
      setShowUserMenu(false)
      return () => {
        unmounted = true
      }
    }

    setUserProfile(null)
    void (async () => {
      try {
        const profile = await fetchMyProfile(authUserId)
        if (!unmounted) setUserProfile(profile)
      } catch (error) {
        console.error(error)
      }
      await loadNotifications(unmounted)
    })()

    return () => {
      unmounted = true
    }
  }, [authUserId, loadNotifications])

  useEffect(() => {
    let unmounted = false

    const handler = async (url: string) => {
      if (unmounted) return

      if (url.startsWith("mikumod://auth-error")) {
        showToast({ message: "登录状态校验失败，请重新点击登录", type: "error" })
        return
      }

      if (!url.startsWith("mikumod://auth-callback")) return

      try {
        const urlObj = new URL(url)
        const accessToken = urlObj.searchParams.get("access_token")
        const refreshToken = urlObj.searchParams.get("refresh_token")
        if (accessToken && refreshToken) {
          const { error } = await applyDesktopAuthSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          })
          if (error) {
            showToast({ message: `登录恢复失败：${error.message}`, type: "error" })
            return
          }
          showToast({ message: "登录成功", type: "success" })
        }
      } catch (error) {
        console.error("Auth callback error:", error)
        showToast({ message: "登录回调解析失败，请重试", type: "error" })
      }
    }

    const unsubscribe = window.electronAPI?.onDeepLink?.(handler)

    return () => {
      unmounted = true
      unsubscribe?.()
    }
  }, [])

  const handleLogin = async () => {
    const settings = getDesktopSettings()
    const loginUrl = `${settings.webBaseUrl}/login?redirect=desktop`
    if (window.electronAPI?.openLoginWindow) {
      await window.electronAPI.openLoginWindow(loginUrl)
    } else {
      await window.electronAPI?.openExternal(loginUrl)
    }
  }

  const handleLogout = async () => {
    setShowUserMenu(false)
    setUserProfile(null)
    setUnreadCount(0)
    await signOutDesktop()
    showToast({ message: "已退出登录", type: "success" })
  }

  useEffect(() => {
    if (!showUserMenu) return
    const onClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowUserMenu(false)
    }
    document.addEventListener("mousedown", onClickOutside)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onClickOutside)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [showUserMenu])

  const openWebPath = async (path: string) => {
    const settings = getDesktopSettings()
    await window.electronAPI?.openExternal(`${settings.webBaseUrl}${path}`)
  }

  const placeholder =
    activeTab === "community" ? "搜索帖子标题..." : activeTab === "games" ? "搜索游戏..." : "搜索模组..."

  return (
    <header className="drag-region flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-background/95 pr-[144px] pl-4">
      <div className="no-drag flex items-center gap-1.5">
        <button
          type="button"
          onClick={onBack}
          disabled={!canGoBack}
          aria-label="后退"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[transform,background-color,color,border-color] duration-150 ease-(--ease-spring) hover:border-border hover:bg-raised hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onForward}
          disabled={!canGoForward}
          aria-label="前进"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[transform,background-color,color,border-color] duration-150 ease-(--ease-spring) hover:border-border hover:bg-raised hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronRight className="h-4 w-4" />
        </button>

        <div className="group relative ml-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-subtle transition-colors duration-150 group-focus-within:text-foreground" />
          <input
            type="text"
            placeholder={placeholder}
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            className="h-8.5 w-64 rounded-full border border-border bg-surface-well pr-8 pl-8.5 text-xs text-foreground placeholder:text-subtle transition-[border-color,background-color,box-shadow] duration-200 ease-(--ease-std) hover:border-border-hover focus:border-border-hover focus:bg-card focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => onSearchChange("")}
              className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-subtle transition-colors hover:bg-raised hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex-1" />

      <div className="no-drag flex items-center gap-1">
        <button
          type="button"
          onClick={() => onNavigate("notifications")}
          aria-label="通知中心"
          title="通知中心"
          className={cn(
            "relative flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 ease-(--ease-spring) active:scale-95",
            activeTab === "notifications"
              ? "bg-raised text-foreground"
              : "text-muted-foreground hover:bg-raised hover:text-foreground",
          )}
        >
          <Bell className="h-4 w-4" />
          {unreadCount > 0 ? (
            <span className="motion-pop tabular absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full border border-background bg-brand px-1 text-[10px] font-semibold text-primary-foreground">
              {Math.min(unreadCount, 99)}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => void openWebPath("/forum")}
          aria-label="打开网页社区"
          title="打开网页社区"
          className="flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[transform,background-color,color] duration-150 ease-(--ease-spring) hover:bg-raised hover:text-foreground active:scale-95"
        >
          <Globe className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("settings")}
          aria-label="偏好设置"
          title="偏好设置"
          className={cn(
            "flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 ease-(--ease-spring) active:scale-95",
            activeTab === "settings"
              ? "bg-raised text-foreground"
              : "text-muted-foreground hover:bg-raised hover:text-foreground",
          )}
        >
          <Settings className="h-4 w-4" />
        </button>

        <div className="mx-1.5 h-4 w-px bg-border" />

        <div className="relative" ref={userMenuRef}>
          <button
            type="button"
            onClick={() => {
              if (!userProfile) {
                void handleLogin()
                return
              }
              setShowUserMenu((v) => !v)
            }}
            className="flex cursor-pointer items-center gap-2 rounded-full border border-transparent py-1 pr-3 pl-1.5 transition-[transform,background-color,border-color] duration-150 ease-(--ease-spring) hover:border-border hover:bg-raised active:scale-[0.98]"
          >
            <div className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
              {userProfile?.avatar_url ? (
                <SmoothImage src={userProfile.avatar_url} alt={userProfile.username} className="h-full w-full object-cover" />
              ) : (
                <User className="h-3.5 w-3.5 text-muted-foreground" />
              )}
            </div>
            <span className="max-w-[104px] truncate text-xs font-medium text-foreground">
              {userProfile?.username || "登录账号"}
            </span>
          </button>

          {showUserMenu && userProfile ? (
            <div
              className="motion-dialog-in absolute top-full right-0 z-50 mt-1.5 w-36 overflow-hidden rounded-xl border border-border-hover bg-popover p-1"
              style={{ boxShadow: "var(--shadow-overlay)" }}
            >
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-destructive transition-colors hover:bg-destructive-soft"
              >
                <LogOut className="h-3.5 w-3.5" />
                退出登录
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  )
}
