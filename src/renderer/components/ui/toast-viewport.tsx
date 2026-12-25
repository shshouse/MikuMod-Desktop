import { CheckCircle2, Info, XCircle } from "lucide-react"
import { useEffect, useState } from "react"
import { onToast, type ToastPayload, type ToastType } from "@/lib/toast"
import { cn } from "@/lib/utils"

interface ToastItem extends Required<ToastPayload> {
  id: number
  exiting?: boolean
}

const iconByType: Record<ToastType, typeof Info> = {
  info: Info,
  success: CheckCircle2,
  error: XCircle,
}

const styleByType: Record<ToastType, { border: string; icon: string; bar: string }> = {
  info: {
    border: "border-border-hover bg-popover text-foreground",
    icon: "text-brand",
    bar: "bg-brand/70",
  },
  success: {
    border: "border-success-line bg-popover text-foreground",
    icon: "text-success",
    bar: "bg-success/75",
  },
  error: {
    border: "border-destructive-line bg-popover text-foreground",
    icon: "text-destructive",
    bar: "bg-destructive/75",
  },
}

export function ToastViewport() {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  useEffect(() => {
    return onToast((payload) => {
      const id = Date.now() + Math.random()
      const duration = payload.duration ?? 2400
      const toast: ToastItem = {
        id,
        message: payload.message,
        type: payload.type || "info",
        duration,
      }

      setToasts((current) => [...current.filter((t) => !t.exiting).slice(-2), toast])

      window.setTimeout(() => {
        setToasts((current) => current.map((item) => (item.id === id ? { ...item, exiting: true } : item)))
        window.setTimeout(() => {
          setToasts((current) => current.filter((item) => item.id !== id))
        }, 170)
      }, duration)
    })
  }, [])

  return (
    <div className="pointer-events-none fixed top-5 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2.5">
      {toasts.map((toast) => {
        const Icon = iconByType[toast.type]
        const palette = styleByType[toast.type]
        return (
          <div
            key={toast.id}
            className={cn(
              "relative flex min-w-64 max-w-[520px] items-center gap-2.5 overflow-hidden rounded-2xl border px-4 py-3 text-sm font-medium",
              palette.border,
              toast.exiting ? "motion-toast-out" : "motion-toast-in",
            )}
            style={{ boxShadow: "var(--shadow-overlay)" }}
          >
            <Icon className={cn("h-4 w-4 shrink-0", palette.icon)} />
            <span className="truncate">{toast.message}</span>
            <span
              aria-hidden="true"
              className={cn("absolute right-0 bottom-0 left-0 h-[2px] origin-left", palette.bar)}
              style={{
                animation: `mmd-toast-bar ${toast.duration}ms linear forwards`,
              }}
            />
          </div>
        )
      })}
    </div>
  )
}
