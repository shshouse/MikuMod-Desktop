import { Minus, Square, X } from "lucide-react"

export function WindowControls() {
  const handleMinimize = () => window.electronAPI?.minimize()
  const handleMaximize = () => window.electronAPI?.maximize()
  const handleClose = () => window.electronAPI?.close()

  return (
    <div className="no-drag fixed top-0 right-0 z-50 flex h-14 items-center">
      <button
        type="button"
        aria-label="最小化"
        onClick={handleMinimize}
        className="flex h-full w-12 cursor-pointer items-center justify-center text-muted-foreground transition-colors duration-150 hover:bg-raised hover:text-foreground"
      >
        <Minus className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label="最大化"
        onClick={handleMaximize}
        className="flex h-full w-12 cursor-pointer items-center justify-center text-muted-foreground transition-colors duration-150 hover:bg-raised hover:text-foreground"
      >
        <Square className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label="关闭窗口"
        onClick={handleClose}
        className="flex h-full w-12 cursor-pointer items-center justify-center text-muted-foreground transition-colors duration-150 hover:bg-destructive hover:text-destructive-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
