export interface ConfirmOptions {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
}

interface PendingConfirm {
  options: ConfirmOptions
  resolve: (confirmed: boolean) => void
}

type ConfirmListener = (options: ConfirmOptions | null) => void

const queue: PendingConfirm[] = []
let activeListener: ConfirmListener | null = null

function notifyActive() {
  activeListener?.(queue[0]?.options ?? null)
}

export function showConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue.push({ options, resolve })
    if (queue.length === 1) {
      notifyActive()
    }
  })
}

export function resolveConfirm(confirmed: boolean) {
  const current = queue.shift()
  if (!current) return
  notifyActive()
  current.resolve(confirmed)
}

export function onConfirm(listener: ConfirmListener) {
  activeListener = listener
  notifyActive()
  return () => {
    if (activeListener === listener) {
      activeListener = null
    }
  }
}
