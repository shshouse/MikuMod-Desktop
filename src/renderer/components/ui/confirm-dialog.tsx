import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { onConfirm, resolveConfirm, type ConfirmOptions } from "@/lib/confirm"

export function ConfirmDialog() {
  const [rendered, setRendered] = useState<ConfirmOptions | null>(null)
  const [closing, setClosing] = useState(false)
  const closeTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return onConfirm((next) => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
      if (next) {
        setClosing(false)
        setRendered(next)
      } else {
        setClosing(true)
        closeTimerRef.current = window.setTimeout(() => {
          setRendered(null)
          setClosing(false)
        }, 150)
      }
    })
  }, [])

  const handleDecision = useCallback((accepted: boolean) => {
    resolveConfirm(accepted)
  }, [])

  useEffect(() => {
    if (!rendered || closing) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        handleDecision(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [rendered, closing, handleDecision])

  if (!rendered) return null

  return (
    <div
      className={`fixed inset-0 z-[200] flex items-center justify-center bg-black/68 p-4 ${
        closing ? "motion-backdrop-out" : "motion-backdrop-in"
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleDecision(false)
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`w-full max-w-md rounded-2xl border border-border-hover bg-popover p-6 ${
          closing ? "motion-dialog-out" : "motion-dialog-in"
        }`}
        style={{ boxShadow: "var(--shadow-overlay)" }}
      >
        {rendered.title ? <h3 className="mb-2 text-base font-semibold text-foreground">{rendered.title}</h3> : null}
        <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">{rendered.message}</p>
        <div className="mt-6 flex justify-end gap-2.5">
          <Button variant="outline" size="sm" onClick={() => handleDecision(false)}>
            {rendered.cancelText || "取消"}
          </Button>
          <Button size="sm" onClick={() => handleDecision(true)}>
            {rendered.confirmText || "确定"}
          </Button>
        </div>
      </div>
    </div>
  )
}
