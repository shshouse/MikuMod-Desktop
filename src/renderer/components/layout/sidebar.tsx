import { Download, Gamepad2, MessageSquare, Search, Zap } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import logoImg from "@/assets/logo.png"
import { useDownloadStore } from "@/download/download-store"
import { cn } from "@/lib/utils"

interface InstalledGame {
  id: string
  name: string
}

interface SidebarProps {
  activeTab: string
  onTabChange: (tab: string) => void
  installedGames?: InstalledGame[]
}

const topNavItems = [
  { id: "mods", label: "模组", icon: Search },
  { id: "community", label: "社区", icon: MessageSquare },
  { id: "games", label: "游戏", icon: Gamepad2 },
  { id: "downloads", label: "下载", icon: Download },
  { id: "accelerator", label: "Steam", icon: Zap },
]

export function Sidebar({ activeTab, onTabChange, installedGames = [] }: SidebarProps) {
  const downloadTasks = useDownloadStore.useStore()
  const activeDownloadCount = downloadTasks.filter((t) => t.status === "downloading").length
  const totalDownloadCount = downloadTasks.length

  const resolvedNavKey = activeTab.startsWith("game:")
    ? installedGames.some((g) => `game:${g.id}` === activeTab)
      ? activeTab
      : "games"
    : topNavItems.some((i) => i.id === activeTab)
      ? activeTab
      : ""

  const navRef = useRef<HTMLElement>(null)
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const [pill, setPill] = useState<{ y: number; height: number; visible: boolean }>({
    y: 0,
    height: 36,
    visible: false,
  })

  const measurePill = useCallback(() => {
    const navEl = navRef.current
    const activeBtn = resolvedNavKey ? itemRefs.current.get(resolvedNavKey) : undefined
    if (!navEl || !activeBtn) {
      setPill((prev) => (prev.visible ? { ...prev, visible: false } : prev))
      return
    }
    setPill({
      y: activeBtn.offsetTop,
      height: activeBtn.offsetHeight,
      visible: true,
    })
  }, [resolvedNavKey])

  useLayoutEffect(() => {
    measurePill()
  }, [measurePill, installedGames.length])

  useEffect(() => {
    const navEl = navRef.current
    if (!navEl || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measurePill())
    observer.observe(navEl)
    return () => observer.disconnect()
  }, [measurePill])

  return (
    <aside className="flex h-full w-52 shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="drag-region flex h-14 shrink-0 items-center border-b border-sidebar-border px-5">
        <img src={logoImg} alt="MikuMod" className="no-drag h-6 invert brightness-200" />
      </div>

      <nav ref={navRef} className="relative flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-3">
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute right-3 left-3 rounded-xl border border-border-hover bg-sidebar-accent",
            pill.visible ? "opacity-100" : "opacity-0",
          )}
          style={{
            height: `${pill.height}px`,
            transform: `translate3d(0, ${pill.y}px, 0)`,
            transition:
              "transform 230ms var(--ease-spring), height 200ms var(--ease-spring), opacity 150ms var(--ease-std)",
          }}
        />

        {topNavItems.map((item) => {
          const Icon = item.icon
          const isActive = resolvedNavKey === item.id
          return (
            <button
              key={item.id}
              ref={(el) => {
                if (el) itemRefs.current.set(item.id, el)
                else itemRefs.current.delete(item.id)
              }}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={cn(
                "group relative z-10 flex h-9 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left transition-colors duration-150",
                isActive
                  ? "text-sidebar-accent-foreground"
                  : "text-sidebar-foreground hover:bg-white/[0.03] hover:text-foreground",
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-[transform,color] duration-200 ease-(--ease-spring)",
                  isActive
                    ? "scale-105 text-foreground"
                    : "text-muted-foreground group-hover:scale-105 group-hover:text-foreground",
                )}
              />
              <span className={cn("text-sm", isActive ? "font-medium" : "font-normal")}>{item.label}</span>
              {item.id === "downloads" && totalDownloadCount > 0 ? (
                <span
                  className={cn(
                    "motion-pop tabular ml-auto inline-flex min-w-5 items-center justify-center rounded-full border px-1.5 py-0.5 text-[11px] font-medium",
                    activeDownloadCount > 0
                      ? "border-brand-line bg-brand-soft text-brand"
                      : "border-border bg-raised text-muted-foreground",
                  )}
                >
                  {totalDownloadCount}
                </span>
              ) : null}
            </button>
          )
        })}

        {installedGames.length > 0 ? (
          <>
            <div className="mx-2 my-2.5 h-px bg-sidebar-border" />
            <div className="mb-1 px-3">
              <span className="text-xs font-medium text-subtle">已配置游戏</span>
            </div>
            {installedGames.map((game) => {
              const tabId = `game:${game.id}`
              const isActive = resolvedNavKey === tabId
              return (
                <button
                  key={game.id}
                  ref={(el) => {
                    if (el) itemRefs.current.set(tabId, el)
                    else itemRefs.current.delete(tabId)
                  }}
                  type="button"
                  onClick={() => onTabChange(tabId)}
                  title={game.name}
                  className={cn(
                    "group relative z-10 flex h-8.5 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left transition-colors duration-150",
                    isActive
                      ? "text-sidebar-accent-foreground"
                      : "text-sidebar-foreground hover:bg-white/[0.03] hover:text-foreground",
                  )}
                >
                  <Gamepad2
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 transition-[transform,color] duration-200 ease-(--ease-spring)",
                      isActive ? "scale-105 text-foreground" : "text-subtle group-hover:text-foreground",
                    )}
                  />
                  <span className={cn("truncate text-xs", isActive ? "font-medium" : "font-normal")}>
                    {game.name}
                  </span>
                </button>
              )
            })}
          </>
        ) : null}
      </nav>
    </aside>
  )
}
