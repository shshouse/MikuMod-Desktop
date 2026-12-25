import { resolveMiNameByGameName } from "@shared/xxmi"
import { FolderOpen, Gamepad2, Loader2, MoreHorizontal, Plus, Radar, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { SmoothImage } from "@/components/ui/motion-primitives"
import { staggerStyle } from "@/lib/utils"
import { fetchGames } from "@/lib/api"
import type { GameSummary } from "@/lib/api"
import { saveCustomGames, saveLocalGamePaths } from "@/lib/desktop-config"
import type { CustomGameEntry } from "@/lib/desktop-config"

interface DisplayGame extends GameSummary {
  source: "platform" | "local"
}

interface GamesPageProps {
  searchQuery: string
  sharedLocalPaths?: Record<string, string>
  onPathsChange?: (paths: Record<string, string>) => void
  sharedCustomGames?: CustomGameEntry[]
  onCustomGamesChange?: (games: CustomGameEntry[]) => void
}

export function GamesPage({
  searchQuery,
  sharedLocalPaths,
  onPathsChange,
  sharedCustomGames,
  onCustomGamesChange,
}: GamesPageProps) {
  const [games, setGames] = useState<GameSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isScanning, setIsScanning] = useState(false)
  const [scanResult, setScanResult] = useState<string | null>(null)

  const [localLocalPaths, setLocalLocalPaths] = useState<Record<string, string>>({})
  const [localCustomGames, setLocalCustomGames] = useState<CustomGameEntry[]>([])

  const localPaths = sharedLocalPaths ?? localLocalPaths
  const customGames = sharedCustomGames ?? localCustomGames

  useEffect(() => {
    async function loadGames() {
      setIsLoading(true)
      try {
        const data = await fetchGames()
        setGames(data || [])
      } catch (error) {
        console.error("Failed to fetch games:", error)
        setGames([])
      } finally {
        setIsLoading(false)
      }
    }
    void loadGames()
  }, [])

  const mergedGames = useMemo(() => {
    const platformGames: DisplayGame[] = games.map((game) => ({ ...game, source: "platform" }))
    const localOnlyGames: DisplayGame[] = customGames.map((game) => ({
      id: game.id,
      name: game.name,
      images: [],
      mod_count: 0,
      source: "local",
    }))
    const allGames = [...platformGames, ...localOnlyGames]
    if (!searchQuery.trim()) return allGames
    const normalized = searchQuery.trim().toLowerCase()
    return allGames.filter((game) => String(game.name || "").toLowerCase().includes(normalized))
  }, [customGames, games, searchQuery])

  const persistPaths = (nextPaths: Record<string, string>) => {
    if (onPathsChange) {
      onPathsChange(nextPaths)
    } else {
      setLocalLocalPaths(nextPaths)
    }
    saveLocalGamePaths(nextPaths)
  }

  const persistCustomGames = (nextGames: CustomGameEntry[]) => {
    if (onCustomGamesChange) {
      onCustomGamesChange(nextGames)
    } else {
      setLocalCustomGames(nextGames)
    }
    saveCustomGames(nextGames)
  }

  const handleSetPath = async (gameId: string) => {
    const selectedPath = await window.electronAPI?.selectDirectory()
    if (!selectedPath) return
    persistPaths({ ...localPaths, [gameId]: selectedPath })
    const game = games.find((g) => g.id === gameId) || customGames.find((g) => g.id === gameId)
    if (game && resolveMiNameByGameName(game.name)) {
      try {
        await window.electronAPI?.xxmiWriteGameFolder?.(game.name, selectedPath)
      } catch {}
    }
  }

  const handleManualAdd = async () => {
    const selectedPath = await window.electronAPI?.selectDirectory()
    if (!selectedPath) return
    const gameName = window.prompt("请输入游戏名称", "")
    if (!gameName?.trim()) return
    const id = `custom-${Date.now()}`
    const nextCustomGames = [
      ...customGames,
      { id, name: gameName.trim(), localPath: selectedPath, addedAt: new Date().toISOString() },
    ]
    persistCustomGames(nextCustomGames)
    persistPaths({ ...localPaths, [id]: selectedPath })
  }

  const handleAutoDetect = async () => {
    if (!window.electronAPI?.scanSteamGames) return
    setIsScanning(true)
    setScanResult(null)
    try {
      const nextPaths = { ...localPaths }
      const matched: string[] = []

      const steamGames = await window.electronAPI.scanSteamGames()
      if (steamGames?.length) {
        const steamMap = new Map<string, string>()
        for (const sg of steamGames) steamMap.set(sg.appId, sg.installPath)
        for (const game of games) {
          if (!game.steam_app_id || nextPaths[game.id]) continue
          const installPath = steamMap.get(game.steam_app_id)
          if (installPath) {
            nextPaths[game.id] = installPath
            matched.push(game.name)
          }
        }
      }

      if (window.electronAPI?.detectEndfield) {
        const endfield = await window.electronAPI.detectEndfield()
        if (endfield?.length) {
          for (const game of games) {
            if (nextPaths[game.id]) continue
            if (resolveMiNameByGameName(game.name) !== "EFMI") continue
            nextPaths[game.id] = endfield[0].installPath
            matched.push(game.name)
            break
          }
        }
      }

      if (matched.length > 0) {
        persistPaths(nextPaths)
        setScanResult(`已检测到 ${matched.length} 个游戏：${matched.join("、")}`)

        for (const game of games) {
          const detectedPath = nextPaths[game.id]
          if (!detectedPath || !resolveMiNameByGameName(game.name)) continue
          try {
            await window.electronAPI?.xxmiWriteGameFolder?.(game.name, detectedPath)
          } catch {}
        }
      } else {
        setScanResult("未检测到任何已安装的支持游戏")
      }
    } catch (err) {
      console.error("Auto-detect failed:", err)
      setScanResult("检测失败，请重试")
    } finally {
      setIsScanning(false)
      setTimeout(() => setScanResult(null), 6000)
    }
  }

  const openGameFolder = async (gameId: string) => {
    const localPath = localPaths[gameId]
    if (!localPath) {
      await handleSetPath(gameId)
      return
    }
    await window.electronAPI?.openDirectory(localPath)
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-foreground">游戏管理</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">绑定本地游戏安装路径以开启一键模组部署</p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void handleAutoDetect()} disabled={isScanning}>
              {isScanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radar className="h-4 w-4" />}
              {isScanning ? "扫描中..." : "自动检测"}
            </Button>
            <Button size="sm" onClick={() => void handleManualAdd()}>
              <Plus className="h-4 w-4" />
              手动添加
            </Button>
          </div>
        </div>

        {scanResult ? (
          <div className="motion-toast-in flex items-center gap-2.5 rounded-2xl border border-brand-line bg-brand-soft px-4 py-3 text-xs text-brand">
            <Radar className="h-4 w-4 shrink-0" />
            <span>{scanResult}</span>
            <button
              type="button"
              aria-label="关闭提示"
              className="ml-auto cursor-pointer rounded-full p-1 text-brand/70 transition-colors hover:bg-brand-soft hover:text-brand"
              onClick={() => setScanResult(null)}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <div className="surface-panel p-5">
          {isLoading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              <p className="text-sm">正在加载支持的游戏...</p>
            </div>
          ) : mergedGames.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
              <Gamepad2 className="h-10 w-10 text-subtle" />
              <p className="text-sm text-foreground">没有匹配的游戏</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {mergedGames.map((game, idx) => {
                const localPath = localPaths[game.id]
                const coverImage = game.images?.[0]
                return (
                  <div
                    key={game.id}
                    style={staggerStyle(idx)}
                    className="surface-card-interactive motion-stagger group flex flex-col overflow-hidden rounded-2xl bg-background/60"
                  >
                    <div className="relative flex h-28 items-center justify-center overflow-hidden bg-surface-well">
                      <SmoothImage
                        src={coverImage}
                        alt={game.name}
                        className="h-full w-full object-cover transition-transform duration-350 ease-(--ease-spring) group-hover:scale-[1.04]"
                        fallback={<Gamepad2 className="h-8 w-8 text-subtle" />}
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                      {localPath ? (
                        <span className="absolute top-2.5 right-2.5 rounded-full border border-success-line bg-black/70 px-2.5 py-0.5 text-[11px] font-medium text-success">
                          已配置
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-1 flex-col p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="line-clamp-1 text-sm font-semibold text-foreground transition-colors group-hover:text-white">
                            {game.name}
                          </h3>
                          <p className="mt-0.5 text-xs text-subtle">
                            {game.source === "local" ? "本地手动添加" : "平台支持游戏"}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="-mt-1 -mr-1.5 h-7 w-7 shrink-0"
                          onClick={() => void openGameFolder(game.id)}
                          aria-label="打开游戏目录"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </div>

                      <div className="mt-2.5 text-xs">
                        {localPath ? (
                          <button
                            type="button"
                            className="flex max-w-full cursor-pointer items-center gap-1.5 text-success transition-opacity hover:opacity-85"
                            onClick={() => void openGameFolder(game.id)}
                          >
                            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate" title={localPath}>
                              {localPath}
                            </span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 text-subtle">
                            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                            <span>尚未设置游戏路径</span>
                          </div>
                        )}
                      </div>

                      <div className="mt-auto flex items-center justify-between pt-3.5">
                        <span className="tabular rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          模组 {game.mod_count || 0}
                        </span>
                        <Button
                          size="sm"
                          variant={localPath ? "outline" : "default"}
                          className="h-7.5 rounded-lg px-3 text-xs"
                          onClick={() => void (localPath ? openGameFolder(game.id) : handleSetPath(game.id))}
                        >
                          {localPath ? "打开目录" : "设置路径"}
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
