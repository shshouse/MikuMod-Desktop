import type { AcceleratorProxyMode } from "@shared/electron-api"
import { Check, CheckCircle2, Loader2, Minus, RefreshCw, Shield, XCircle, Zap, ZapOff } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { AnimatedNumber } from "@/components/ui/motion-primitives"
import { DEFAULT_DOMAINS } from "@/lib/accelerate-domains"
import { cn, staggerStyle } from "@/lib/utils"

interface AccelerateDomain {
  id: string
  group_name: string
  group_icon: string | null
  name: string
  match_domain: string
  forward_ip: string | null
  sni_value: string | null
  enabled: boolean
  sort_order: number
  parent_id: string | null
}

interface ResolvedMap {
  [domain: string]: string
}

const CHECKED_STORAGE_KEY = "mmd_accelerator_checked"
const CHECKED_STORAGE_VERSION_KEY = "mmd_accelerator_checked_version"
const CHECKED_STORAGE_VERSION = "5"
const DEFAULT_SAFE_ACCELERATOR_DOMAINS = new Set([
  "steamcdn-a.akamaihd.net",
  "cdn.akamai.steamstatic.com",
  "steamcommunity-a.akamaihd.net",
  "media.steampowered.com",
  "steamcommunity.com",
  "store.steampowered.com",
  "api.steampowered.com",
  "login.steampowered.com",
  "help.steampowered.com",
])

const getRootItems = (domains: AccelerateDomain[]) => domains.filter((d) => !d.parent_id)
const getChildren = (parentId: string, domains: AccelerateDomain[]) => domains.filter((d) => d.parent_id === parentId)

const readSavedCheckedItems = () => {
  try {
    const cache = localStorage.getItem(CHECKED_STORAGE_KEY)
    const cacheVersion = localStorage.getItem(CHECKED_STORAGE_VERSION_KEY)
    if (!cache || cacheVersion !== CHECKED_STORAGE_VERSION) return null
    const parsed = JSON.parse(cache)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || Object.keys(parsed).length === 0) return null
    return parsed as Record<string, boolean>
  } catch {
    return null
  }
}

const writeSavedCheckedItems = (checked: Record<string, boolean>) => {
  try {
    localStorage.setItem(CHECKED_STORAGE_KEY, JSON.stringify(checked))
    localStorage.setItem(CHECKED_STORAGE_VERSION_KEY, CHECKED_STORAGE_VERSION)
  } catch {
    return
  }
}

const buildCheckedItems = (domainList: AccelerateDomain[]) => {
  const nextChecked: Record<string, boolean> = {}
  domainList.forEach((domain) => {
    nextChecked[domain.id] = Boolean(domain.enabled)
  })
  return nextChecked
}

const buildDefaultCheckedItems = (domainList: AccelerateDomain[]) => {
  const nextChecked: Record<string, boolean> = {}
  domainList.forEach((domain) => {
    nextChecked[domain.id] = DEFAULT_SAFE_ACCELERATOR_DOMAINS.has(domain.match_domain)
  })
  return nextChecked
}

const isEveryDomainChecked = (checked: Record<string, boolean>, domainList: AccelerateDomain[]) =>
  domainList.length > 0 && domainList.every((domain) => checked[domain.id] === true)

export function AcceleratorPage() {
  const [domains, setDomains] = useState<AccelerateDomain[]>([])
  const [resolved, setResolved] = useState<ResolvedMap>({})
  const [running, setRunning] = useState(false)
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [repairing, setRepairing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({})
  const [latencies, setLatencies] = useState<Record<string, { before: number | null; after: number | null } | null>>({})
  const [hasResidual, setHasResidual] = useState(false)
  const [proxyMode, setProxyMode] = useState<AcceleratorProxyMode>(null)

  const fetchDomains = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = DEFAULT_DOMAINS as AccelerateDomain[]
      const rawSavedChecked = readSavedCheckedItems()
      const shouldResetSavedChecked = rawSavedChecked && isEveryDomainChecked(rawSavedChecked, data)
      const savedChecked = shouldResetSavedChecked ? buildDefaultCheckedItems(data) : rawSavedChecked
      const mergedDomains = data.map((domain) => {
        const savedEnabled =
          savedChecked && typeof savedChecked[domain.id] === "boolean" ? savedChecked[domain.id] : undefined
        return {
          ...domain,
          enabled: savedEnabled ?? DEFAULT_SAFE_ACCELERATOR_DOMAINS.has(domain.match_domain),
        }
      })
      const nextChecked = buildCheckedItems(mergedDomains)
      setDomains(mergedDomains)
      setCheckedItems(nextChecked)
      writeSavedCheckedItems(nextChecked)
      await window.electronAPI?.acceleratorSetDomains(mergedDomains)
    } catch (e) {
      setError("配置初始化失败：" + (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchDomains()
    const checkStatus = async () => {
      try {
        const has = await window.electronAPI?.acceleratorCheckHosts()
        if (has !== undefined) {
          setHasResidual(has)
          if (has) setRunning(true)
        }
        const s = await window.electronAPI?.acceleratorStatus()
        if (s) {
          setRunning(s.running)
          setResolved(s.resolved || {})
          setProxyMode(s.mode || null)
        }
      } catch {
        console.error("无法获取加速器状态")
      }
    }
    void checkStatus()
  }, [fetchDomains])

  const updateCheckedItems = useCallback(
    (next: Record<string, boolean>) => {
      const nextDomains = domains.map((domain) => ({
        ...domain,
        enabled: Boolean(next[domain.id]),
      }))
      setDomains(nextDomains)
      setCheckedItems(next)
      writeSavedCheckedItems(next)
      void window.electronAPI?.acceleratorSetDomains(nextDomains)
    },
    [domains],
  )

  const toggleSelectAll = useCallback(() => {
    const allChecked = domains.every((d) => checkedItems[d.id])
    const next: Record<string, boolean> = {}
    domains.forEach((d) => {
      next[d.id] = !allChecked
    })
    updateCheckedItems(next)
  }, [domains, checkedItems, updateCheckedItems])

  const toggleItem = useCallback(
    (item: AccelerateDomain) => {
      const next = { ...checkedItems }
      const newVal = !next[item.id]
      next[item.id] = newVal

      const children = getChildren(item.id, domains)
      children.forEach((c) => {
        next[c.id] = newVal
      })

      if (item.parent_id) {
        const siblings = getChildren(item.parent_id, domains)
        const allSiblingsChecked = siblings.every((s) => (s.id === item.id ? newVal : next[s.id]))
        next[item.parent_id] = allSiblingsChecked
      }

      updateCheckedItems(next)
    },
    [checkedItems, domains, updateCheckedItems],
  )

  const getEnabledDomains = useCallback(
    () => domains.filter((d) => checkedItems[d.id] && !d.match_domain.includes("/")),
    [domains, checkedItems],
  )

  const resolveAll = async () => {
    setResolving(true)
    try {
      const enabledDomains = getEnabledDomains()
      const result = await window.electronAPI?.acceleratorResolveAll(enabledDomains)
      if (result) {
        setResolved((prev) => ({ ...prev, ...result }))
        const pingPromises = Object.entries(result).map(async ([domain, ip]) => {
          try {
            const both = await window.electronAPI?.acceleratorPingBoth(domain, ip)
            setLatencies((prev) => ({ ...prev, [domain]: { before: both?.before ?? -1, after: both?.after ?? -1 } }))
          } catch {
            setLatencies((prev) => ({ ...prev, [domain]: { before: -1, after: -1 } }))
          }
        })
        await Promise.allSettled(pingPromises)
      }
    } catch (e) {
      setError("测速遇到意外异常：" + (e as Error).message)
    } finally {
      setResolving(false)
    }
  }

  const startAccelerator = async () => {
    setStarting(true)
    setError(null)
    setNotice(null)
    const enabledDomains = getEnabledDomains()
    if (enabledDomains.length === 0) {
      setError("请至少选择一个加速项目")
      setStarting(false)
      return
    }
    try {
      const result = await window.electronAPI?.acceleratorStart(enabledDomains)
      if (result?.success) {
        setRunning(true)
        setHasResidual(true)
        setProxyMode(result.mode || null)
        if (result.hostsMap) setResolved((prev) => ({ ...prev, ...result.hostsMap }))
        setNotice(result.warning || null)
      } else {
        setError(result?.error || "启动失败")
      }
    } catch (e) {
      setError("启动加速组件出错：" + (e as Error).message)
    } finally {
      setStarting(false)
    }
  }

  const stopAccelerator = async () => {
    setStarting(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.electronAPI?.acceleratorStop()
      if (result?.success) {
        setRunning(false)
        setHasResidual(false)
        setResolved({})
        setProxyMode(null)
        setNotice(result.warning || null)
      } else {
        setError(result?.error || "停止失败")
      }
    } catch (e) {
      setError("停止加速组件出错：" + (e as Error).message)
    } finally {
      setStarting(false)
    }
  }

  const repairAccelerator = async () => {
    setRepairing(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.electronAPI?.acceleratorRepair()
      if (result?.success) {
        setRunning(false)
        setHasResidual(false)
        setResolved({})
        setProxyMode(null)
        setNotice(result.warning || null)
      } else {
        setError(result?.error || "网络修复失败")
      }
    } catch (e) {
      setError("网络修复出错：" + (e as Error).message)
    } finally {
      setRepairing(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const rootItems = getRootItems(domains)
  const isCleanupMode = hasResidual && !running
  const proxyModeLabel =
    proxyMode === "system" ? "系统 PAC 代理" : proxyMode === "hosts" ? "hosts 兜底模式" : null
  const rootCheckedCount = rootItems.filter((d) => checkedItems[d.id]).length
  const rootTotal = rootItems.length
  const resolvedCount = Object.keys(resolved).length

  const renderLatencyBadge = (domainKey: string, ip: string) => {
    const lat = latencies[domainKey]
    return (
      <div className="flex shrink-0 items-center gap-2" onClick={(e) => e.stopPropagation()}>
        {lat ? (
          <div className="tabular mr-1 flex items-center gap-1.5 text-xs">
            <span className="text-subtle">
              {lat.before === -1 ? "超时" : `${lat.before}ms`}
            </span>
            <span className="text-subtle">→</span>
            <span
              className={cn(
                "font-medium",
                lat.after === -1
                  ? "text-destructive"
                  : (lat.after ?? 999) < 100
                    ? "text-success"
                    : "text-warning",
              )}
            >
              {lat.after === -1 ? "超时" : `${lat.after}ms`}
            </span>
          </div>
        ) : null}
        <span
          data-selectable="true"
          className="tabular rounded-lg border border-border bg-surface-well px-2 py-0.5 font-mono text-xs text-muted-foreground"
        >
          {ip}
        </span>
        <CheckCircle2 className="h-3.5 w-3.5 text-success" />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="space-y-5 p-6">
        <div
          className={cn(
            "surface-panel p-5 transition-colors duration-200",
            running && "border-success-line",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={cn(
                  "relative flex h-11 w-11 items-center justify-center rounded-2xl border transition-colors duration-200",
                  running
                    ? "border-success-line bg-success-soft text-success"
                    : "border-border bg-secondary text-muted-foreground",
                )}
              >
                {running ? (
                  <>
                    <span className="motion-pulse-ring pointer-events-none absolute inset-0 rounded-2xl border border-success" />
                    <Zap className="h-5 w-5" />
                  </>
                ) : (
                  <ZapOff className="h-5 w-5" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold text-foreground">
                    {running ? "Steam 加速运行中" : "Steam 加速"}
                  </h2>
                  {running && proxyModeLabel ? (
                    <span className="motion-pop rounded-full border border-success-line bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success">
                      {proxyModeLabel}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {running ? (
                    <>
                      已加速 <AnimatedNumber value={resolvedCount} className="font-semibold text-foreground" /> 个域名节点
                    </>
                  ) : (
                    "本地 SNI 反向代理加速 Steam 社区、商店与静态资源"
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void resolveAll()}
                disabled={resolving || running || repairing}
              >
                <RefreshCw className={cn("h-3.5 w-3.5", resolving && "animate-spin")} />
                节点测速
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void repairAccelerator()}
                disabled={starting || repairing}
              >
                {repairing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Shield className="h-3.5 w-3.5" />}
                网络修复
              </Button>
              <Button
                variant={running ? "destructive" : "default"}
                size="default"
                className="rounded-xl px-5"
                onClick={() => void (running || isCleanupMode ? stopAccelerator() : startAccelerator())}
                disabled={starting || repairing}
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : running || isCleanupMode ? (
                  <ZapOff className="h-4 w-4" />
                ) : (
                  <Zap className="h-4 w-4" />
                )}
                {starting ? "处理中..." : running ? "停止加速" : isCleanupMode ? "清理残留" : "一键加速"}
              </Button>
            </div>
          </div>

          {error ? (
            <div className="motion-toast-in mt-4 flex items-center gap-2 rounded-xl border border-destructive-line bg-destructive-soft px-3.5 py-2.5 text-xs text-destructive">
              <XCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {notice ? (
            <div className="motion-toast-in mt-4 flex items-center gap-2 rounded-xl border border-border bg-secondary px-3.5 py-2.5 text-xs text-muted-foreground">
              <Shield className="h-3.5 w-3.5 shrink-0 text-foreground" />
              <span>{notice}</span>
            </div>
          ) : null}

          {hasResidual && !running ? (
            <div className="motion-toast-in mt-4 flex items-center gap-2 rounded-xl border border-warning-line bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span>检测到系统残留加速条目，建议点击「清理残留」或「网络修复」恢复默认网络</span>
            </div>
          ) : null}
        </div>

        <div className="surface-panel p-5">
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
              disabled={running}
              onClick={toggleSelectAll}
              className="inline-flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-secondary px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:border-border-hover hover:bg-raised disabled:pointer-events-none disabled:opacity-50"
            >
              <span
                className={cn(
                  "flex h-4.5 w-4.5 items-center justify-center rounded-md border transition-colors",
                  rootCheckedCount > 0 ? "border-foreground bg-foreground text-background" : "border-input bg-surface-well",
                )}
              >
                {rootCheckedCount === rootTotal ? (
                  <Check className="motion-pop h-3 w-3" />
                ) : rootCheckedCount > 0 ? (
                  <Minus className="motion-pop h-3 w-3" />
                ) : null}
              </span>
              <span>{rootCheckedCount === rootTotal ? "取消全选" : "全选 Steam 服务"}</span>
            </button>
            <span className="tabular text-xs text-muted-foreground">
              已选 {rootCheckedCount} / {rootTotal} 组
            </span>
          </div>

          <div className="space-y-1.5">
            {rootItems.map((item, idx) => {
              const children = getChildren(item.id, domains)
              const isChecked = Boolean(checkedItems[item.id])
              const ip = item.forward_ip || resolved[item.match_domain]
              const hasChildren = children.length > 0

              return (
                <div
                  key={item.id}
                  style={staggerStyle(idx)}
                  className="motion-stagger overflow-hidden rounded-2xl border border-border bg-background/50"
                >
                  <div
                    onClick={() => {
                      if (!running) toggleItem(item)
                    }}
                    className={cn(
                      "flex items-center gap-3 px-4 py-3 transition-colors",
                      !running && "cursor-pointer hover:bg-raised/60",
                      hasChildren && "border-b border-border/60 bg-secondary/40",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition-colors",
                        isChecked ? "border-foreground bg-foreground text-background" : "border-input bg-surface-well",
                        running && "opacity-50",
                      )}
                    >
                      {isChecked ? <Check className="motion-pop h-3 w-3" /> : null}
                    </span>

                    <span className={cn("flex-1 text-sm", hasChildren ? "font-medium text-foreground" : "text-foreground/90")}>
                      {item.name}
                    </span>

                    {ip && !hasChildren ? renderLatencyBadge(item.match_domain, ip) : null}
                  </div>

                  {hasChildren ? (
                    <div className="divide-y divide-border/50">
                      {children.map((child) => {
                        const childChecked = Boolean(checkedItems[child.id])
                        const childIp = child.forward_ip || resolved[child.match_domain]
                        return (
                          <div
                            key={child.id}
                            onClick={() => {
                              if (!running) toggleItem(child)
                            }}
                            className={cn(
                              "flex items-center gap-3 py-2.5 pr-4 pl-10 transition-colors",
                              !running && "cursor-pointer hover:bg-raised/50",
                            )}
                          >
                            <span
                              className={cn(
                                "flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition-colors",
                                childChecked
                                  ? "border-foreground bg-foreground text-background"
                                  : "border-input bg-surface-well",
                                running && "opacity-50",
                              )}
                            >
                              {childChecked ? <Check className="motion-pop h-2.5 w-2.5" /> : null}
                            </span>
                            <span className="flex-1 text-xs text-muted-foreground">{child.name}</span>
                            {childIp ? renderLatencyBadge(child.match_domain, childIp) : null}
                          </div>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
