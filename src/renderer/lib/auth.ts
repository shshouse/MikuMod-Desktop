import { useSyncExternalStore } from "react"
import type { Session, User } from "@supabase/supabase-js"
import { signOutSupabaseLocal, supabase } from "./supabase"

export interface DesktopAuthSnapshot {
  user: User | null
  session: Session | null
  ready: boolean
}

let snapshot: DesktopAuthSnapshot = {
  user: null,
  session: null,
  ready: false,
}

const listeners = new Set<() => void>()
let initialized = false

function emit(next: DesktopAuthSnapshot) {
  snapshot = next
  for (const listener of listeners) {
    listener()
  }
}

function ensureInitialized() {
  if (initialized) return
  initialized = true

  void supabase.auth.getSession().then(({ data: { session } }) => {
    emit({
      session,
      user: session?.user ?? null,
      ready: true,
    })
  })

  supabase.auth.onAuthStateChange((_event, session) => {
    emit({
      session,
      user: session?.user ?? null,
      ready: true,
    })
  })
}

export function useDesktopAuth(): DesktopAuthSnapshot {
  ensureInitialized()
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => snapshot,
  )
}

export async function applyDesktopAuthSession(tokens: {
  access_token: string
  refresh_token: string
}) {
  ensureInitialized()
  return supabase.auth.setSession(tokens)
}

export async function signOutDesktop() {
  ensureInitialized()
  try {
    await signOutSupabaseLocal()
  } finally {
    emit({
      user: null,
      session: null,
      ready: true,
    })
  }
}
