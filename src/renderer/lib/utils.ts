import type * as React from "react"
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function staggerStyle(index: number): React.CSSProperties {
  return { "--stagger": Math.min(index, 14) } as React.CSSProperties
}
