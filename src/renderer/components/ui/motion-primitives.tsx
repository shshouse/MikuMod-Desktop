import * as React from "react"
import { cn } from "@/lib/utils"

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  count?: number
  icon?: React.ComponentType<{ className?: string }>
}

interface SlidingSegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[]
  value: T
  onValueChange: (next: T) => void
  className?: string
  size?: "sm" | "default"
}

export function SlidingSegmented<T extends string>({
  options,
  value,
  onValueChange,
  className,
  size = "default",
}: SlidingSegmentedProps<T>) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const itemRefs = React.useRef<Map<T, HTMLButtonElement>>(new Map())
  const [indicator, setIndicator] = React.useState<{ x: number; width: number; ready: boolean }>({
    x: 0,
    width: 0,
    ready: false,
  })

  const measure = React.useCallback(() => {
    const container = containerRef.current
    const activeBtn = itemRefs.current.get(value)
    if (!container || !activeBtn) return
    const cRect = container.getBoundingClientRect()
    const bRect = activeBtn.getBoundingClientRect()
    setIndicator({
      x: bRect.left - cRect.left,
      width: bRect.width,
      ready: true,
    })
  }, [value])

  React.useLayoutEffect(() => {
    measure()
  }, [measure, options])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measure())
    observer.observe(container)
    return () => observer.disconnect()
  }, [measure])

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={cn(
        "relative inline-flex items-center rounded-full border border-border bg-surface-well p-1",
        size === "sm" ? "h-8" : "h-9",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1 bottom-1 left-0 rounded-full border border-border-hover bg-raised",
          indicator.ready ? "opacity-100" : "opacity-0",
        )}
        style={{
          width: `${indicator.width}px`,
          transform: `translate3d(${indicator.x}px, 0, 0)`,
          transition: indicator.ready
            ? "transform 220ms var(--ease-spring), width 220ms var(--ease-spring), opacity 140ms var(--ease-std)"
            : "none",
        }}
      />
      {options.map((opt) => {
        const active = opt.value === value
        const Icon = opt.icon
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) itemRefs.current.set(opt.value, el)
              else itemRefs.current.delete(opt.value)
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              "relative z-10 inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-medium whitespace-nowrap transition-colors duration-150",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" /> : null}
            <span>{opt.label}</span>
            {typeof opt.count === "number" && opt.count > 0 ? (
              <span className="tabular rounded-full bg-background/70 px-1.5 py-0.2 text-[11px] text-muted-foreground">
                {opt.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

interface SlidingUnderlineTabsProps<T extends string> {
  options: readonly SegmentedOption<T>[]
  value: T
  onValueChange: (next: T) => void
  className?: string
}

export function SlidingUnderlineTabs<T extends string>({
  options,
  value,
  onValueChange,
  className,
}: SlidingUnderlineTabsProps<T>) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const itemRefs = React.useRef<Map<T, HTMLButtonElement>>(new Map())
  const [bar, setBar] = React.useState<{ x: number; width: number; ready: boolean }>({
    x: 0,
    width: 0,
    ready: false,
  })

  const measure = React.useCallback(() => {
    const container = containerRef.current
    const activeBtn = itemRefs.current.get(value)
    if (!container || !activeBtn) return
    const cRect = container.getBoundingClientRect()
    const bRect = activeBtn.getBoundingClientRect()
    setBar({
      x: bRect.left - cRect.left + 12,
      width: Math.max(16, bRect.width - 24),
      ready: true,
    })
  }, [value])

  React.useLayoutEffect(() => {
    measure()
  }, [measure, options])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measure())
    observer.observe(container)
    return () => observer.disconnect()
  }, [measure])

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={cn("relative flex items-center gap-1 overflow-x-auto border-b border-border", className)}
    >
      {options.map((opt) => {
        const active = opt.value === value
        const Icon = opt.icon
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) itemRefs.current.set(opt.value, el)
              else itemRefs.current.delete(opt.value)
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              "relative inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-150",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? (
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-transform duration-200",
                  active && "scale-105 text-foreground",
                )}
              />
            ) : null}
            <span>{opt.label}</span>
            {typeof opt.count === "number" && opt.count > 0 ? (
              <span
                className={cn(
                  "tabular rounded-full px-1.5 py-0.5 text-xs",
                  active ? "bg-raised text-foreground" : "bg-secondary text-muted-foreground",
                )}
              >
                {opt.count}
              </span>
            ) : null}
          </button>
        )
      })}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-foreground",
          bar.ready ? "opacity-100" : "opacity-0",
        )}
        style={{
          width: `${bar.width}px`,
          transform: `translate3d(${bar.x}px, 0, 0)`,
          transition: bar.ready
            ? "transform 220ms var(--ease-spring), width 220ms var(--ease-spring), opacity 140ms var(--ease-std)"
            : "none",
        }}
      />
    </div>
  )
}

interface AnimatedNumberProps {
  value: number | null | undefined
  fallback?: string
  formatter?: (n: number) => string
  className?: string
}

export function AnimatedNumber({
  value,
  fallback = "-",
  formatter = (n) => n.toLocaleString(),
  className,
}: AnimatedNumberProps) {
  const [display, setDisplay] = React.useState<number>(typeof value === "number" ? value : 0)
  const previousRef = React.useRef<number>(typeof value === "number" ? value : 0)

  React.useEffect(() => {
    if (typeof value !== "number" || !Number.isFinite(value)) return
    const from = previousRef.current
    const to = value
    previousRef.current = to

    const reducedMotion =
      typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
    const duration = from === to || reducedMotion ? 0 : 320
    const start = performance.now()
    let rafId = 0

    const tick = (now: number) => {
      const elapsed = duration === 0 ? 1 : Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - elapsed, 3)
      setDisplay(Math.round(from + (to - from) * eased))
      if (elapsed < 1) {
        rafId = requestAnimationFrame(tick)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [value])

  if (typeof value !== "number" || !Number.isFinite(value)) {
    return <span className={cn("tabular", className)}>{fallback}</span>
  }

  return <span className={cn("tabular", className)}>{formatter(display)}</span>
}

interface SmoothImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  fallback?: React.ReactNode
  wrapperClassName?: string
}

export function SmoothImage({
  src,
  alt = "",
  className,
  wrapperClassName,
  fallback,
  onError,
  onLoad,
  ...rest
}: SmoothImageProps) {
  const [loadedSrc, setLoadedSrc] = React.useState<string | null>(null)
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null)

  const loaded = Boolean(src && loadedSrc === src)
  const failed = Boolean(src && failedSrc === src)

  if (!src || failed) {
    return fallback ? <>{fallback}</> : null
  }

  return (
    <div className={cn("relative h-full w-full overflow-hidden", wrapperClassName)}>
      <img
        src={src}
        alt={alt}
        onLoad={(e) => {
          setLoadedSrc(src)
          onLoad?.(e)
        }}
        onError={(e) => {
          setFailedSrc(src)
          onError?.(e)
        }}
        className={cn(
          "transition-[opacity,transform] duration-300 ease-(--ease-out)",
          loaded ? "opacity-100 scale-100" : "opacity-0 scale-[1.02]",
          className,
        )}
        {...rest}
      />
    </div>
  )
}
