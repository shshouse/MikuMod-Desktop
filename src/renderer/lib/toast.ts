export type ToastType = "info" | "success" | "error"

export interface ToastPayload {
  message: string
  type?: ToastType
  duration?: number
}

type ToastListener = (payload: ToastPayload) => void

const listeners = new Set<ToastListener>()

export function showToast(payload: ToastPayload) {
  for (const listener of listeners) {
    listener(payload)
  }
}

export function onToast(listener: ToastListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
