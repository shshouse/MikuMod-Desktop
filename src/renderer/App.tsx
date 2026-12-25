import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Sidebar } from "@/components/layout/sidebar"
import { TopBar } from "@/components/layout/top-bar"
import { WindowControls } from "@/components/layout/window-controls"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ToastViewport } from "@/components/ui/toast-viewport"
import { fetchGames } from "@/lib/api"
import { getCustomGames, getLocalGamePaths, initDesktopConfig, saveLocalGamePaths } from "@/lib/desktop-config"
import type { CustomGameEntry } from "@/lib/desktop-config"
import { showToast } from "@/lib/toast"
import { AcceleratorPage } from "@/pages/accelerator"
import { CommunityFeed } from "@/pages/community-feed"
import { DownloadsPage } from "@/pages/downloads"
import { GameModManagerPage } from "@/pages/game-mod-manager"
import { GamesPage } from "@/pages/games"
import { ModDetailPage } from "@/pages/mod-detail"
import { ModsPage } from "@/pages/mods"
import { NotificationsPage } from "@/pages/notifications"
import { PostDetailPage } from "@/pages/post-detail"
import { SettingsPage } from "@/pages/settings"
import { UserProfilePage } from "@/pages/user-profile"

const MOD_PRESELECT_VERSION_KEY = "mikumod_mod_preselect_version"

interface PlatformGameEntry {
  id: string
  name: string
  images?: string[]
}

function App() {
  const [activeTab, setActiveTab] = useState("mods")
  const [searchQuery, setSearchQuery] = useState("")
  const [history, setHistory] = useState<string[]>(["mods"])
  const [historyIndex, setHistoryIndex] = useState(0)

  const [platformGames, setPlatformGames] = useState<PlatformGameEntry[]>([])
  const [localPaths, setLocalPaths] = useState<Record<string, string>>(getLocalGamePaths())
  const [customGames, setCustomGames] = useState<CustomGameEntry[]>(getCustomGames())

  useEffect(() => {
    initDesktopConfig().then(() => {
      setLocalPaths(getLocalGamePaths())
      setCustomGames(getCustomGames())
    })
    fetchGames()
      .then((data) => setPlatformGames((data as PlatformGameEntry[]) || []))
      .catch(() => setPlatformGames([]))
  }, [])

  const persistPaths = useCallback((nextPaths: Record<string, string>) => {
    setLocalPaths(nextPaths)
    saveLocalGamePaths(nextPaths)
  }, [])

  const handleSetPath = useCallback(
    async (gameId: string) => {
      const selectedPath = await window.electronAPI?.selectDirectory()
      if (!selectedPath) return null
      persistPaths({ ...localPaths, [gameId]: selectedPath })
      return selectedPath
    },
    [localPaths, persistPaths],
  )

  const installedGames = useMemo(() => {
    const allGames = [
      ...platformGames.map((g) => ({ id: g.id, name: g.name })),
      ...customGames.map((g) => ({ id: g.id, name: g.name })),
    ]
    return allGames.filter((g) => !!localPaths[g.id])
  }, [platformGames, customGames, localPaths])

  const canGoBack = historyIndex > 0
  const canGoForward = historyIndex < history.length - 1

  const navigateTo = useCallback(
    (tab: string) => {
      setActiveTab((currentTab) => {
        if (currentTab === tab) return currentTab
        setHistory((currentHistory) => {
          const trimmedHistory = currentHistory.slice(0, Math.min(historyIndex + 1, currentHistory.length))
          const nextHistory = [...trimmedHistory, tab]
          setHistoryIndex(nextHistory.length - 1)
          return nextHistory
        })
        return tab
      })
    },
    [historyIndex],
  )

  useEffect(() => {
    let unmounted = false

    const handler = (url: string) => {
      if (unmounted || !url.startsWith("mikumod://")) return

      try {
        const parsed = new URL(url)

        if (parsed.hostname === "mods") {
          const modNumber = parsed.pathname.replace(/^\/+/, "").split("/")[0]
          if (!modNumber) return
          const versionId = parsed.searchParams.get("version")
          if (versionId) {
            window.sessionStorage.setItem(`${MOD_PRESELECT_VERSION_KEY}:${modNumber}`, versionId)
          }
          navigateTo(`mod:${modNumber}`)
          return
        }

        if (parsed.hostname === "install") {
          showToast({
            message: "网页端协议已升级，请刷新网页后重试",
            type: "info",
            duration: 3500,
          })
        }
      } catch {
        showToast({ message: "无法识别的链接", type: "error" })
      }
    }

    const unsubscribe = window.electronAPI?.onDeepLink?.(handler)

    return () => {
      unmounted = true
      unsubscribe?.()
    }
  }, [navigateTo])

  const handleBack = useCallback(() => {
    if (!canGoBack) return
    const nextIndex = historyIndex - 1
    setHistoryIndex(nextIndex)
    setActiveTab(history[nextIndex])
  }, [canGoBack, history, historyIndex])

  const handleForward = useCallback(() => {
    if (!canGoForward) return
    const nextIndex = historyIndex + 1
    setHistoryIndex(nextIndex)
    setActiveTab(history[nextIndex])
  }, [canGoForward, history, historyIndex])

  const handleBackRef = useRef(handleBack)
  const handleForwardRef = useRef(handleForward)

  useEffect(() => {
    handleBackRef.current = handleBack
  }, [handleBack])

  useEffect(() => {
    handleForwardRef.current = handleForward
  }, [handleForward])

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault()
        handleBackRef.current()
      } else if (e.button === 4) {
        e.preventDefault()
        handleForwardRef.current()
      }
    }
    document.addEventListener("mousedown", onMouseDown)
    return () => document.removeEventListener("mousedown", onMouseDown)
  }, [])

  const currentPage = useMemo(() => {
    if (activeTab.startsWith("mod:")) {
      const modNumber = activeTab.slice(4)
      return (
        <ModDetailPage
          key={modNumber}
          modNumber={modNumber}
          localPaths={localPaths}
          onSetPath={handleSetPath}
          onNavigate={navigateTo}
          onBack={handleBack}
          onNavigateToSettings={() => navigateTo("settings")}
        />
      )
    }

    if (activeTab.startsWith("post:")) {
      const postId = activeTab.slice(5)
      return <PostDetailPage key={postId} postId={postId} onNavigate={navigateTo} onBack={handleBack} />
    }

    if (activeTab.startsWith("user:")) {
      const userNumber = activeTab.slice(5)
      return <UserProfilePage key={userNumber} userNumber={userNumber} onNavigate={navigateTo} />
    }

    if (activeTab.startsWith("game:")) {
      const gameId = activeTab.slice(5)
      const game = platformGames.find((g) => g.id === gameId) || customGames.find((g) => g.id === gameId)
      return (
        <GameModManagerPage
          gameId={gameId}
          gameName={game?.name ?? gameId}
          coverImage={(game as PlatformGameEntry | undefined)?.images?.[0]}
          localPath={localPaths[gameId]}
          onSetPath={handleSetPath}
          onNavigate={navigateTo}
        />
      )
    }

    switch (activeTab) {
      case "mods":
        return (
          <ModsPage
            searchQuery={searchQuery}
            localPaths={localPaths}
            onSetPath={handleSetPath}
            onNavigate={navigateTo}
          />
        )
      case "community":
        return <CommunityFeed searchQuery={searchQuery} onNavigate={navigateTo} />
      case "games":
        return (
          <GamesPage
            searchQuery={searchQuery}
            sharedLocalPaths={localPaths}
            onPathsChange={persistPaths}
            sharedCustomGames={customGames}
            onCustomGamesChange={setCustomGames}
          />
        )
      case "downloads":
        return <DownloadsPage />
      case "accelerator":
        return <AcceleratorPage />
      case "notifications":
        return <NotificationsPage onNavigate={navigateTo} />
      case "settings":
        return <SettingsPage onNavigate={navigateTo} />
      default:
        return (
          <ModsPage
            searchQuery={searchQuery}
            localPaths={localPaths}
            onSetPath={handleSetPath}
            onNavigate={navigateTo}
          />
        )
    }
  }, [activeTab, searchQuery, localPaths, customGames, platformGames, persistPaths, handleSetPath, navigateTo, handleBack])

  return (
    <div className="dark flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <Sidebar activeTab={activeTab} onTabChange={navigateTo} installedGames={installedGames} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <TopBar
          activeTab={activeTab}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onBack={handleBack}
          onForward={handleForward}
          onNavigate={navigateTo}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <main className="relative flex-1 overflow-hidden">
          <div key={activeTab} className="motion-page h-full w-full overflow-hidden">
            {currentPage}
          </div>
        </main>
      </div>
      <WindowControls />
      <ToastViewport />
      <ConfirmDialog />
    </div>
  )
}

export default App
